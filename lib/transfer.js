'use strict';
// Plans and runs transfers with the Mac's rsync over the shared SSH connection.
// Safety rules baked in:
//  - there is no --delete anywhere;
//  - the plan is built here (not read from rsync's text output), so every file name is seen exactly;
//  - rsync is only ever given the exact list of files the user approved (--files-from);
//  - a half-copied file lives in a hidden folder (.nastx-partial) and only gets its final name when complete,
//    so an interrupted copy can never replace a good file on the NAS with a broken one.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ssh = require('./ssh');

const rsyncBin = process.env.NASTX_RSYNC || 'rsync';
const LOCAL = () => !!process.env.NASTX_LOCAL_TEST;
const sshCmd = () => LOCAL() ? null : ssh.sshCommandForRsync();
const PARTIAL = '--partial-dir=.nastx-partial';
// rsync exit codes that mean "the connection broke, trying again makes sense"
const RETRY_CODES = new Set([10, 12, 30, 35, 255]);

function destSpec(destDir) {
  const d = destDir.replace(/\/+$/, '') + '/';
  return LOCAL() ? d : 'nas:' + ssh.remoteEsc(d);
}
function remoteTarget(p) { return LOCAL() ? p : 'nas:' + ssh.remoteEsc(p); }
function sshArgs() { const c = sshCmd(); return c ? ['-e', c] : []; }
function parseProgress(line) {
  const m = line.match(/^\s+([\d,]+)\s+(\d+)%\s+(\S+)/);
  if (!m) return null;
  return { bytes: +m[1].replace(/,/g, ''), pct: +m[2], speed: m[3] };
}
function keepBothName(rel, n = 2) {
  const dir = path.posix.dirname(rel), ext = path.posix.extname(rel), base = path.posix.basename(rel, ext);
  const name = `${base} (${n})${ext}`;
  return dir === '.' ? name : dir + '/' + name;
}
const oddName = (rel) => /[\r\n]/.test(rel); // cannot be put in a one-name-per-line list

let current = null, cancelled = false;
function stop() { cancelled = true; if (current) current.kill('SIGTERM'); ssh.killPending(); }
const sleep = async (ms) => { for (let t = 0; t < ms && !cancelled; t += 500) await new Promise(r => setTimeout(r, 500)); };

// ---- reading the Mac side (exact names, no symlinks followed) ----
function isJunk(name) { return name === '.DS_Store' || name.startsWith('._'); }
function walk(abs, rel, out, problems, opts, stats) {
  let names;
  try { names = fs.readdirSync(abs); } catch (e) { problems.push({ path: abs, error: 'Cannot read this folder: ' + e.message }); return; }
  for (const name of names.sort()) {
    if (opts.excludeJunk && isJunk(name)) continue;
    const a = path.join(abs, name), r = rel + '/' + name;
    let st; try { st = fs.lstatSync(a); } catch (e) { problems.push({ path: a, error: 'Cannot read: ' + e.message }); continue; }
    if (st.isSymbolicLink()) { stats.links++; continue; }
    if (st.isDirectory()) walk(a, r, out, problems, opts, stats);
    else if (st.isFile()) out.push({ abs: a, rel: r, size: st.size, mtime: Math.floor(st.mtimeMs / 1000) });
    else stats.special++;
  }
}

// Size and time of files that already exist in the destination: Map(rel -> {size, mtime})
async function remoteStats(destDir, rels) {
  const out = new Map();
  if (!rels.length) return out;
  if (LOCAL()) {
    for (const r of rels) { try { const st = fs.statSync(path.join(destDir, r)); if (st.isFile()) out.set(r, { size: st.size, mtime: Math.floor(st.mtimeMs / 1000) }); } catch (e) {} }
    return out;
  }
  return ssh.statRemote(destDir, rels);
}

// Compare Mac and NAS. Returns the files that would be copied and which of them already exist.
async function plan({ sources, destDir, opts }) {
  cancelled = false;
  const problems = [], stats = { links: 0, special: 0 }, files = [];
  const seenBase = new Set();
  for (const src of sources) {
    const s = src.replace(/\/+$/, '') || '/';
    const base = path.basename(s);
    if (seenBase.has(base)) return { ok: false, error: `Two things you chose are both called "${base}". Send them one at a time, so one cannot land on top of the other.` };
    seenBase.add(base);
    let st; try { st = fs.lstatSync(s); } catch (e) { return { ok: false, error: 'Cannot read ' + s + ': ' + e.message }; }
    if (st.isSymbolicLink()) { problems.push({ path: s, error: 'This is a shortcut (symbolic link). Choose the real file or folder instead.' }); continue; }
    if (st.isDirectory()) walk(s, base, files, problems, opts, stats);
    else if (st.isFile()) { if (!(opts.excludeJunk && isJunk(base))) files.push({ abs: s, rel: base, size: st.size, mtime: Math.floor(st.mtimeMs / 1000) }); }
    else problems.push({ path: s, error: 'This is not an ordinary file or folder.' });
    for (const f of files) f.src = f.src || s;
  }
  if (cancelled) return { ok: false, cancelled: true, error: 'Cancelled.' };
  const remote = await remoteStats(destDir, files.map(f => f.rel));
  if (cancelled) return { ok: false, cancelled: true, error: 'Cancelled.' };
  if (remote === null) return { ok: false, error: 'Could not compare with the NAS: the connection failed or the NAS cannot report file sizes. Nothing was changed.' };

  const items = [], conflicts = [];
  let skippedExisting = 0;
  for (const f of files) {
    const r = remote.get(f.rel) || null;
    if (!r) { items.push({ ...f, isNew: true }); continue; }
    const same = r.size === f.size && Math.abs(r.mtime - f.mtime) <= 1;
    const it = { ...f, isNew: false, remote: r, same };
    if (opts.mode === 'ask') { items.push(it); conflicts.push(it); }
    else if (opts.mode === 'skip' || same) skippedExisting++;
    else if (opts.mode === 'newer' && r.mtime > f.mtime) skippedExisting++;
    else { items.push(it); conflicts.push(it); }
  }
  return { ok: true, items, conflicts, problems, skippedLinks: stats.links, skippedExisting, totalBytes: items.reduce((a, i) => a + i.size, 0), newCount: items.filter(i => i.isNew).length };
}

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

// Run one rsync until it succeeds, retrying only when the connection broke. Returns { ok, fatal }.
async function runWithRetry(label, argsFn, emit, state) {
  for (let attempt = 1; attempt <= 20 && !cancelled; attempt++) {
    if (!LOCAL()) {
      const e = await ssh.ensure();
      if (!e.ok) {
        emit('log', { text: 'Could not reconnect: ' + e.error });
        if (e.fatal) return { ok: false, fatal: true };
        await sleep(15000); continue;
      }
    }
    emit('log', { text: attempt === 1 ? label : 'Resuming (attempt ' + attempt + ')' });
    const r = await runRsync(argsFn(), emit, state);
    if (r.code === 0) return { ok: true };
    if (cancelled) return { ok: false };
    const why = (r.err || '').trim().split('\n').filter(Boolean).slice(0, 3).join(' | ');
    if (!RETRY_CODES.has(r.code)) {
      emit('log', { text: `Problem (rsync code ${r.code}): ${why || 'no details from rsync'}. Not retrying.` });
      return { ok: false };
    }
    emit('log', { text: `Connection problem (rsync code ${r.code}${why ? ': ' + why : ''}). Partly copied files are kept. Retrying in 15 s.` });
    await sleep(15000);
  }
  return { ok: false };
}

async function pickFreeName(destDir, rel) {
  const cands = []; for (let n = 2; n <= 30; n++) cands.push(keepBothName(rel, n));
  const taken = await remoteStats(destDir, cands);
  return cands.find(c => !taken.has(c)) || null;
}

async function run({ plan: pl, decisions, destDir, opts }, emit) {
  const dec = new Map(Array.isArray(decisions) ? decisions : Object.entries(decisions || {}));
  if (cancelled) { emit('done', { cancelled: true, failed: 0, copied: 0, skipped: 0 }); return { cancelled: true, failed: 0, copied: 0, skipped: 0 }; }
  const copyNew = [], copyOver = [], both = []; let skipped = 0;
  const conflictRels = new Set(pl.conflicts.map(c => c.rel));
  for (const it of pl.items) {
    if (!conflictRels.has(it.rel)) { copyNew.push(it); continue; }
    let d = dec.get(it.rel) || (opts.mode === 'ask' ? 'skip' : 'over');
    if (it.same && d === 'over') d = 'skip'; // identical file: nothing to send
    if (d === 'skip') skipped++; else if (d === 'both') both.push(it); else copyOver.push(it);
  }
  const all = [...copyNew, ...copyOver, ...both];
  const state = { done: 0, partial: 0, total: all.reduce((a, i) => a + i.size, 0), openFile: false, speed: '' };
  emit('start', { total: state.total, files: all.length });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nastx-ex-'));
  let failed = 0, copied = 0;
  try {
    // 1) normal names: one rsync per group, given exactly the approved list. New files never replace anything (--ignore-existing).
    const groups = new Map();
    for (const [list, isNew] of [[copyNew, true], [copyOver, false]]) {
      for (const it of list) {
        if (oddName(it.rel)) continue;
        const key = (isNew ? 'N' : 'O') + '\0' + path.dirname(it.src);
        if (!groups.has(key)) groups.set(key, { isNew, base: path.dirname(it.src), items: [] });
        groups.get(key).items.push(it);
      }
    }
    let gi = 0;
    for (const g of groups.values()) {
      if (cancelled) break;
      const listFile = path.join(tmp, 'list-' + (gi++) + '.txt');
      fs.writeFileSync(listFile, g.items.map(i => i.rel).join('\n') + '\n');
      const res = await runWithRetry('Copying ' + g.items.length + ' file' + (g.items.length === 1 ? '' : 's') + ' from ' + path.basename(g.base === '/' ? '/' : g.base),
        () => ['-t', PARTIAL, '--timeout=120', '--progress', ...(g.isNew ? ['--ignore-existing'] : []), ...sshArgs(), '--files-from=' + listFile, g.base.replace(/\/+$/, '') + '/', destSpec(destDir)], emit, state);
      if (res.ok) copied += g.items.length; else { failed += g.items.length; if (res.fatal) break; }
    }
    // 2) names with a line break cannot go in a list: copy those one by one
    for (const it of [...copyNew.map(i => [i, true]), ...copyOver.map(i => [i, false])].filter(([i]) => oddName(i.rel))) {
      if (cancelled) break;
      const [i, isNew] = it; const target = path.posix.join(destDir, i.rel);
      if (!LOCAL()) await ssh.exec(`mkdir -p -- ${ssh.shq(path.posix.dirname(target))}`);
      else fs.mkdirSync(path.dirname(target), { recursive: true });
      state.openFile = true;
      const res = await runWithRetry('Copying ' + JSON.stringify(i.rel), () => ['-t', PARTIAL, '--timeout=120', '--progress', ...(isNew ? ['--ignore-existing'] : []), ...sshArgs(), i.abs, remoteTarget(target)], emit, state);
      if (res.ok) copied++; else { failed++; if (res.fatal) break; }
    }
    // 3) keep-both files go to the first free "name (n)" next to the original, never over an existing file
    for (const b of both) {
      if (cancelled) break;
      const free = await pickFreeName(destDir, b.rel);
      if (!free) { emit('log', { text: 'No free name found for ' + b.rel + '. Skipped.' }); failed++; continue; }
      const target = path.posix.join(destDir, free);
      state.openFile = true;
      const res = await runWithRetry('Copying ' + b.rel + ' as ' + path.posix.basename(free), () => ['-t', PARTIAL, '--timeout=120', '--progress', '--ignore-existing', ...sshArgs(), b.abs, remoteTarget(target)], emit, state);
      emit('log', { text: res.ok ? 'Kept both: ' + free : 'Failed to copy ' + b.rel });
      if (res.ok) copied++; else { failed++; if (res.fatal) break; }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  emit('done', { cancelled, failed, copied, skipped });
  return { cancelled, failed, copied, skipped };
}

module.exports = { plan, run, stop, parseProgress, keepBothName };
