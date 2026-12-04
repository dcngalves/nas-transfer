'use strict';
// Plans and runs transfers with the Mac's rsync over the shared SSH connection.
// Safety rules baked in: there is no --delete anywhere, and nothing is changed during planning (-n).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ssh = require('./ssh');

const rsyncBin = process.env.NASTX_RSYNC || 'rsync';
const sshCmd = () => process.env.NASTX_LOCAL_TEST ? null : ssh.sshCommandForRsync();

function destSpec(destDir) {
  const d = destDir.replace(/\/+$/, '') + '/';
  return process.env.NASTX_LOCAL_TEST ? d : 'nas:' + ssh.remoteEsc(d);
}
function escPattern(p) { return p.replace(/([\\*?\[])/g, '\\$1'); }
function baseArgs(opts) {
  const a = [];
  if (opts.mode === 'skip') a.push('--ignore-existing');
  if (opts.mode === 'newer') a.push('-u');
  if (opts.excludeJunk) a.push('--exclude', '.DS_Store', '--exclude', '._*');
  const c = sshCmd(); if (c) a.push('-e', c);
  return a;
}
function parseItemize(line) {
  const m = line.match(/^[<>]f(\S+) (.+)$/);
  if (!m) return null;
  return { rel: m[2], isNew: /^\++$/.test(m[1]) };
}
function parseProgress(line) {
  const m = line.match(/^\s+([\d,]+)\s+(\d+)%\s+(\S+)/);
  if (!m) return null;
  return { bytes: +m[1].replace(/,/g, ''), pct: +m[2], speed: m[3] };
}
function keepBothName(rel) {
  const dir = path.posix.dirname(rel), ext = path.posix.extname(rel), base = path.posix.basename(rel, ext);
  const n = `${base} (2)${ext}`;
  return dir === '.' ? n : dir + '/' + n;
}
function runCapture(args) {
  return new Promise((resolve) => {
    const p = spawn(rsyncBin, args); let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.on('close', code => resolve({ code, out, err }));
  });
}

// Compare Mac and NAS. Returns the files that would be copied and which of them already exist.
async function plan({ sources, destDir, opts }) {
  const items = [];
  for (const src of sources) {
    const s = src.replace(/\/+$/, '');
    const r = await runCapture([opts.mode === 'ask' ? '-rtnI' : '-rtn', '-i', ...baseArgs(opts), s, destSpec(destDir)]);
    if (r.code !== 0) return { ok: false, error: (r.err || 'The comparison failed (rsync code ' + r.code + ').').trim() };
    for (const line of r.out.split('\n')) {
      const it = parseItemize(line); if (!it) continue;
      const local = path.join(path.dirname(s), it.rel);
      let st; try { st = fs.statSync(local); } catch (e) { continue; }
      items.push({ src: s, rel: it.rel, size: st.size, mtime: Math.floor(st.mtimeMs / 1000), isNew: it.isNew });
    }
  }
  const existing = items.filter(i => !i.isNew);
  let conflicts = existing;
  if (!process.env.NASTX_LOCAL_TEST && existing.length) {
    const remote = await ssh.statRemote(destDir, existing.map(i => i.rel));
    conflicts = existing.map(i => { const r = remote.get(i.rel) || null; return { ...i, remote: r, same: !!r && r.size === i.size && Math.abs(r.mtime - i.mtime) <= 1 }; });
    // Unless the user asked to be asked about everything, a file that is already identical is not a clash.
    if (opts.mode !== 'ask') { const same = new Set(conflicts.filter(c => c.same).map(c => c.rel)); for (let k = items.length - 1; k >= 0; k--) if (same.has(items[k].rel)) items.splice(k, 1); conflicts = conflicts.filter(c => !c.same); }
  }
  return { ok: true, items, conflicts, totalBytes: items.reduce((a, i) => a + i.size, 0), newCount: items.filter(i => i.isNew).length };
}

let current = null, cancelled = false;
function stop() { cancelled = true; if (current) current.kill('SIGTERM'); }

function runRsync(args, emit, state) {
  return new Promise((resolve) => {
    const p = spawn(rsyncBin, args); current = p;
    let buf = '', lastName = null, err = '';
    p.stderr.on('data', d => err += d);
    p.stdout.on('data', (d) => {
      buf += d.toString();
      const parts = buf.split(/[\r\n]+/); buf = parts.pop();
      for (const line of parts) {
        const pr = parseProgress(line);
        if (pr) {
          const cur = pr.pct >= 100 ? 0 : pr.bytes;
          if (pr.pct >= 100 && state.openFile) { state.done += pr.bytes; state.openFile = false; emit('file-done', { name: lastName }); }
          state.partial = cur; state.speed = pr.speed;
          emit('progress', { done: state.done + state.partial, total: state.total, speed: state.speed });
        } else if (line.trim() && !line.endsWith('/') && !/^(sending|building|sent |total |created |Number|rsync)/.test(line)) {
          lastName = line.trim(); state.openFile = true; state.partial = 0;
          emit('file', { name: lastName });
        }
      }
    });
    p.on('close', (code) => { current = null; resolve({ code, err }); });
    p.on('error', (e) => { current = null; resolve({ code: 127, err: String(e) }); });
  });
}

async function run({ plan: pl, decisions, destDir, opts }, emit) {
  cancelled = false;
  const skipSet = new Set(), bothList = [], overSet = new Set();
  for (const c of pl.conflicts) {
    let d = decisions[c.rel] || (opts.mode === 'ask' ? 'skip' : 'over');
    if (c.same && d === 'over') d = 'skip'; // identical file: nothing to send
    if (d === 'skip') skipSet.add(c.rel); else if (d === 'both') { skipSet.add(c.rel); bothList.push(c); } else overSet.add(c.rel);
  }
  const willCopy = pl.items.filter(i => !skipSet.has(i.rel) || bothList.some(b => b.rel === i.rel));
  const state = { done: 0, partial: 0, total: willCopy.reduce((a, i) => a + i.size, 0), openFile: false, speed: '' };
  emit('start', { total: state.total, files: willCopy.length });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nastx-ex-'));
  let failed = 0;
  try {
    // 1) main copy per source, skipping files the user chose to skip or keep-both
    for (const src of [...new Set(pl.items.map(i => i.src))]) {
      const ex = path.join(tmp, 'ex-' + Math.abs(hash(src)) + '.txt');
      fs.writeFileSync(ex, [...skipSet].filter(r => pl.items.some(i => i.src === src && i.rel === r)).map(r => '/' + escPattern(r)).join('\n') + '\n');
      let code = -1;
      for (let attempt = 1; attempt <= 20 && !cancelled; attempt++) {
        if (!process.env.NASTX_LOCAL_TEST) { const e = await ssh.ensure(); if (!e.ok) { emit('log', { text: 'Could not reconnect: ' + e.error + '. Trying again in 15 s.' }); await sleep(15000); continue; } }
        emit('log', { text: attempt === 1 ? 'Copying ' + path.basename(src) : 'Resuming (attempt ' + attempt + ')' });
        const r = await runRsync(['-rt', '--partial', '--timeout=120', '--progress', ...baseArgs(opts), '--exclude-from=' + ex, src.replace(/\/+$/, ''), destSpec(destDir)], emit, state);
        code = r.code;
        if (code === 0 || cancelled) break;
        emit('log', { text: 'Connection problem (rsync code ' + code + '). Partly copied files are kept. Retrying in 15 s.' });
        await sleep(15000);
      }
      if (code !== 0) failed++;
    }
    // 2) keep-both files go to a new name next to the original
    for (const b of bothList) {
      if (cancelled) break;
      const target = path.posix.join(destDir, keepBothName(b.rel));
      const local = path.join(path.dirname(b.src), b.rel);
      state.openFile = true;
      const r = await runRsync(['-t', '--partial', '--timeout=120', '--progress', ...(sshCmd() ? ['-e', sshCmd()] : []), local, process.env.NASTX_LOCAL_TEST ? target : 'nas:' + ssh.remoteEsc(target)], emit, state);
      emit('log', { text: r.code === 0 ? 'Kept both: ' + keepBothName(b.rel) : 'Failed to copy ' + b.rel });
      if (r.code !== 0) failed++;
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  emit('done', { cancelled, failed, copied: willCopy.length, skipped: skipSet.size - bothList.length });
  return { cancelled, failed, copied: willCopy.length, skipped: skipSet.size - bothList.length };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }

module.exports = { plan, run, stop, parseItemize, parseProgress, keepBothName };
