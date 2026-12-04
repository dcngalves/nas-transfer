'use strict';
// Talks to the NAS through the Mac's own ssh. One shared connection (ControlMaster) is opened with the
// password once; every listing and every rsync then reuses it. The password lives only in this process's
// memory and in the environment of the ssh child process while it logs in. It is never written to disk.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let dir = null, cfg = null, session = null; // session = { host, user, password }

function ensureDir() {
  if (!dir) dir = fs.mkdtempSync(path.join('/tmp', 'nastx-'));
  return dir;
}
function shq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
// Escape a path for the REMOTE shell that rsync starts (same idea as the backslash form in imp_copy.sh).
function remoteEsc(p) { return String(p).replace(/([^A-Za-z0-9_\-./~])/g, '\\$1'); }

function writeConfig({ host, user }) {
  const d = ensureDir();
  cfg = path.join(d, 'ssh_config');
  const sock = path.join(d, 'm');
  fs.writeFileSync(cfg, [
    'Host nas',
    `    HostName ${host}`,
    `    User "${user.replace(/"/g, '')}"`,
    '    ControlMaster auto',
    `    ControlPath ${sock}`,
    '    ControlPersist 30m',
    '    ServerAliveInterval 20',
    '    ServerAliveCountMax 6',
    '    TCPKeepAlive yes',
    '    ConnectTimeout 15',
    '    StrictHostKeyChecking accept-new',
    ''
  ].join('\n'), { mode: 0o600 });
  const helper = path.join(d, 'askpass.sh');
  fs.writeFileSync(helper, '#!/bin/sh\nprintf "%s\\n" "$NASTX_PW"\n', { mode: 0o700 });
  return helper;
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout || 60000, env: opts.env || process.env, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr: stderr || (err && err.killed ? 'timed out' : '') }));
  });
}

// Opens (or re-opens) the shared connection. Returns { ok, error? }.
async function connect({ host, user, password }) {
  // Only plain addresses and user names go into the ssh settings file (blocks injected settings or options).
  if (!/^[A-Za-z0-9]([A-Za-z0-9.\-]*[A-Za-z0-9])?$/.test(host) && !/^[0-9A-Fa-f:]+$/.test(host)) return { ok: false, error: 'That does not look like a valid NAS address.' };
  if (!user || /[\r\n"\\]/.test(user) || user.startsWith('-')) return { ok: false, error: 'That user name contains characters that are not allowed.' };
  const helper = writeConfig({ host, user });
  session = { host, user, password };
  const env = { ...process.env, SSH_ASKPASS: helper, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || ':0', NASTX_PW: password };
  const r = await run('ssh', ['-F', cfg, '-o', 'PreferredAuthentications=password,keyboard-interactive', '-o', 'PubkeyAuthentication=no',
    '-o', 'NumberOfPasswordPrompts=1', 'nas', 'echo nastx-ok'], { env, timeout: 40000 });
  if (r.stdout.includes('nastx-ok')) return { ok: true };
  const e = r.stderr || '';
  let error = 'Could not sign in.';
  if (/Permission denied/i.test(e)) error = 'Wrong username or password, or this account is not allowed to use SSH.';
  else if (/timed out|timeout/i.test(e)) error = 'The NAS did not answer in time.';
  else if (/refused/i.test(e)) error = 'The NAS refused the connection. Is SSH turned on in DSM?';
  else if (e.trim()) error = e.trim().split('\n').slice(-1)[0];
  return { ok: false, error };
}

// Make sure the shared connection is alive; reopen it with the remembered password if needed.
async function ensure() {
  if (!session) return { ok: false, error: 'Not signed in.' };
  const r = await run('ssh', ['-F', cfg, '-o', 'BatchMode=yes', 'nas', 'true'], { timeout: 30000 });
  if (r.code === 0) return { ok: true };
  return connect(session);
}

async function exec(remoteCmd, { timeout } = {}) {
  if (!cfg) return { code: 1, stdout: '', stderr: 'Not signed in yet.' };
  return run('ssh', ['-F', cfg, '-o', 'BatchMode=yes', 'nas', remoteCmd], { timeout: timeout || 60000 });
}

// Folders inside a NAS path. '/' lists the volumes.
async function listDirs(p) {
  const target = p === '/' ? '/' : p;
  const r = await exec(`ls -1Ap -- ${shq(target)}`);
  if (r.code !== 0) return { ok: false, error: (r.stderr || 'Could not read that folder.').trim() };
  let names = r.stdout.split('\n').filter(l => l.endsWith('/')).map(l => l.slice(0, -1));
  if (p === '/') names = names.filter(n => /^volume\d+/.test(n));
  names = names.filter(n => !n.startsWith('@') && !n.startsWith('#') && n !== '.');
  return { ok: true, dirs: names.sort((a, b) => a.localeCompare(b)) };
}

// Size and modified time (seconds) of files under a remote folder, given paths relative to it.
async function statRemote(destDir, relPaths) {
  const out = new Map();
  if (!relPaths.length) return out;
  return new Promise((resolve) => {
    const p = spawn('ssh', ['-F', cfg, '-o', 'BatchMode=yes', 'nas', `cd ${shq(destDir)} && xargs -0 stat -c '%s|%Y|%n'`]);
    let buf = '';
    p.stdout.on('data', d => buf += d);
    p.on('close', () => {
      for (const line of buf.split('\n')) {
        const m = line.match(/^(\d+)\|(\d+)\|(.*)$/);
        if (m) out.set(m[3], { size: +m[1], mtime: +m[2] });
      }
      resolve(out);
    });
    p.stdin.end(relPaths.join('\0') + '\0');
  });
}

function sshCommandForRsync() { return `ssh -F ${cfg}`; }
function configPath() { return cfg; }
function disconnect() {
  try { if (cfg) require('child_process').spawnSync('ssh', ['-F', cfg, '-O', 'exit', 'nas'], { timeout: 5000 }); } catch (e) {}
  session = null;
  try { if (dir) fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  dir = null; cfg = null;
}
function hasSession() { return !!session; }

module.exports = { connect, ensure, exec, listDirs, statRemote, sshCommandForRsync, configPath, disconnect, hasSession, remoteEsc, shq };
