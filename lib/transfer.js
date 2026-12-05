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
const crypto = require('crypto');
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
  let kept = 0;
  for (const name of names.sort()) {
    if (opts.excludeJunk && isJunk(name)) continue;
    kept++;
    const a = path.join(abs, name), r = rel + '/' + name;
    let st; try { st = fs.lstatSync(a); } catch (e) { problems.push({ path: a, error: 'Cannot read: ' + e.message }); continue; }
    if (st.isSymbolicLink()) { stats.links++; continue; }
    if (st.isDirectory()) walk(a, r, out, problems, opts, stats);
    else if (st.isFile()) out.push({ abs: a, rel: r, size: st.size, mtime: Math.floor(st.mtimeMs / 1000) });
    else stats.special++;
  }
  if (kept === 0) stats.emptyDirs.push(rel); // a folder with nothing in it is still created on the NAS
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
  const problems = [], stats = { links: 0, special: 0, emptyDirs: [] }, files = [];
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
  return { ok: true, items, conflicts, problems, emptyDirs: stats.emptyDirs, skippedLinks: stats.links, skippedExisting, totalBytes: items.reduce((a, i) => a + i.size, 0), newCount: items.filter(i => i.isNew).length };
}

function runRsync(args, emit, state) {
  return new Promise((resolve) => {
    const p = spawn(rsyncBin, args); current = p;
    let buf = '', lastName = null, err = '';
    p.stderr.setEncoding('utf8'); p.stdout.setEncoding('utf8');
    p.stderr.on('data', d => err += d);
    p.stdout.on('data', (d) => {
      buf += d;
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
  let failed = 0, copied = 0; const okList = [], failedFiles = [];
  const FAILMSG = 'Copy failed: rsync could not finish this file (it may be partly on the NAS). Run the copy again.';
  const rec = (it, rel) => okList.push({ abs: it.abs, rel: rel || it.rel, size: it.size, mtime: it.mtime });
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
      if (res.ok) { copied += g.items.length; g.items.forEach(i => rec(i)); } else { failed += g.items.length; g.items.forEach(i => failedFiles.push({ rel: i.rel, reason: FAILMSG })); if (res.fatal) break; }
    }
    // 2) names with a line break cannot go in a list: copy those one by one
    for (const it of [...copyNew.map(i => [i, true]), ...copyOver.map(i => [i, false])].filter(([i]) => oddName(i.rel))) {
      if (cancelled) break;
      const [i, isNew] = it; const target = path.posix.join(destDir, i.rel);
      if (!LOCAL()) await ssh.exec(`mkdir -p -- ${ssh.shq(path.posix.dirname(target))}`);
      else fs.mkdirSync(path.dirname(target), { recursive: true });
      state.openFile = true;
      const res = await runWithRetry('Copying ' + JSON.stringify(i.rel), () => ['-t', PARTIAL, '--timeout=120', '--progress', ...(isNew ? ['--ignore-existing'] : []), ...sshArgs(), i.abs, remoteTarget(target)], emit, state);
      if (res.ok) { copied++; rec(i); } else { failed++; failedFiles.push({ rel: i.rel, reason: FAILMSG }); if (res.fatal) break; }
    }
    // 3) keep-both files go to the first free "name (n)" next to the original, never over an existing file
    for (const b of both) {
      if (cancelled) break;
      const free = await pickFreeName(destDir, b.rel);
      if (!free) { emit('log', { text: 'No free name found for ' + b.rel + '. Skipped.' }); failed++; failedFiles.push({ rel: b.rel, reason: 'No free "name (n)" was available for Keep both, so it was skipped.' }); continue; }
      const target = path.posix.join(destDir, free);
      state.openFile = true;
      const res = await runWithRetry('Copying ' + b.rel + ' as ' + path.posix.basename(free), () => ['-t', PARTIAL, '--timeout=120', '--progress', '--ignore-existing', ...sshArgs(), b.abs, remoteTarget(target)], emit, state);
      emit('log', { text: res.ok ? 'Kept both: ' + free : 'Failed to copy ' + b.rel });
      if (res.ok) { copied++; rec(b, free); } else { failed++; failedFiles.push({ rel: b.rel, reason: FAILMSG }); if (res.fatal) break; }
    }
    // 4) empty folders
    if (!cancelled && pl.emptyDirs && pl.emptyDirs.length) {
      for (let i = 0; i < pl.emptyDirs.length && !cancelled; i += 40) {
        const batch = pl.emptyDirs.slice(i, i + 40).map(d => path.posix.join(destDir, d));
        if (LOCAL()) batch.forEach(d => fs.mkdirSync(d, { recursive: true }));
        else { const r = await ssh.exec('mkdir -p -- ' + batch.map(ssh.shq).join(' ')); if (r.code !== 0) { failed++; failedFiles.push({ rel: '(empty folders)', reason: 'Could not create empty folders on the NAS: ' + (r.stderr || '').trim() }); emit('log', { text: 'Could not create empty folders: ' + (r.stderr || '').trim() }); } }
      }
      emit('log', { text: 'Created ' + pl.emptyDirs.length + ' empty folder' + (pl.emptyDirs.length === 1 ? '' : 's') });
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  emit('done', { cancelled, failed, copied, skipped });
  return { cancelled, failed, copied, skipped, copiedFiles: okList, failedFiles };
}

// ---- checking the result ----
function macHash(abs, alg) {
  return new Promise((resolve) => {
    const h = crypto.createHash(alg); let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    const s = fs.createReadStream(abs);
    s.on('data', (d) => { h.update(d); if (cancelled) s.destroy(); });
    s.on('error', () => fin(null));
    s.on('end', () => fin(h.digest('hex')));
    s.on('close', () => fin(null));
  });
}
async function remoteHashes(destDir, rels) {
  if (LOCAL()) {
    const hashes = new Map();
    for (const r of rels) hashes.set(r, await macHash(path.join(destDir, r), 'sha256') || '');
    return { alg: 'sha256', hashes };
  }
  return ssh.hashRemote(destDir, rels);
}
// Checks that every file in `files` ({abs, rel, size}) is on the NAS under destDir with the same size and, if deep,
// the same checksum (computed separately on the Mac and on the NAS). Changes nothing on the NAS unless cleanup is true,
// in which case it only removes this app's own leftover half-copies of files that passed.
async function verify({ files, destDir, deep, cleanup }, emit) {
  const res = { ok: false, checked: files.length, passed: 0, missing: [], wrongSize: [], changedOnMac: [], mismatch: [], unreadable: [], deep: !!deep, deepChecked: 0, deepNote: '', cancelled: false, error: '', localFiles: files.map(f => ({ rel: f.rel, size: f.size })), nasFiles: [], localBytes: files.reduce((a, f) => a + f.size, 0), nasBytes: 0, problems: [] };
  const prob = (rel, reason) => res.problems.push({ rel, reason });
  emit('verify-start', { files: files.length, deep: !!deep });
  const remote = await remoteStats(destDir, files.map(f => f.rel));
  if (cancelled) { res.cancelled = true; return res; }
  if (remote === null) { res.error = 'Could not read the file list from the NAS (the connection failed or it cannot report sizes). Nothing was changed.'; for (const f of files) prob(f.rel, 'Not checked: ' + res.error); return res; }
  const good = [];
  for (const f of files) {
    const r = remote.get(f.rel);
    let cur = null; try { cur = fs.statSync(f.abs); } catch (e) {}
    if (r) { res.nasFiles.push({ rel: f.rel, size: r.size }); res.nasBytes += r.size; }
    if (!r) { res.missing.push(f.rel); prob(f.rel, 'Missing: this file is not on the NAS'); }
    else if (r.size !== f.size) { res.wrongSize.push({ rel: f.rel, mac: f.size, nas: r.size }); prob(f.rel, `Wrong size: the Mac file is ${f.size} bytes, the NAS file is ${r.size} bytes (incomplete or damaged)`); }
    else if (cur && cur.size !== f.size) { res.changedOnMac.push(f.rel); prob(f.rel, 'The file on the Mac changed while it was being checked'); }
    else if (!cur) { res.unreadable.push(f.rel); prob(f.rel, 'Could not be read on the Mac'); }
    else good.push(f);
  }
  emit('verify-progress', { phase: 'sizes', checked: files.length, total: files.length });
  let passed = good;
  if (deep && good.length && !cancelled) {
    const bad = new Set(), total = good.length; let n = 0, alg = null, doneB = 0; const totalB = good.reduce((a, f) => a + f.size, 0);
    const batches = []; let cur = [], curBytes = 0;
    for (const f of good) { cur.push(f); curBytes += f.size; if (curBytes >= 1024 ** 3 || cur.length >= 100) { batches.push(cur); cur = []; curBytes = 0; } }
    if (cur.length) batches.push(cur);
    const seen = new Set(); // files whose checksum was really compared
    for (let bi = 0; bi < batches.length; bi++) {
      const b = batches[bi];
      if (cancelled) break;
      emit('verify-progress', { phase: 'deep', checked: n, total, bytes: doneB, totalBytes: totalB, name: b[0].rel });
      const rem = await remoteHashes(destDir, b.map(f => f.rel));
      if (cancelled) break;
      if (!rem) {
        res.deepNote = 'The NAS could not compute checksums (the connection dropped, or it has no sha256sum or md5sum). The files below were compared by size only.';
        for (const rest of batches.slice(bi)) for (const f of rest) { prob(f.rel, 'Checksum not compared (size matches)'); bad.add(f.rel); }
        break;
      }
      alg = rem.alg === 'md5' ? 'md5' : 'sha256';
      for (const f of b) {
        if (cancelled) break;
        const m = await macHash(f.abs, alg);
        const nh = rem.hashes.get(f.rel);
        if (m === null) { res.unreadable.push(f.rel); prob(f.rel, 'Could not be read on the Mac'); bad.add(f.rel); }
        else if (!nh) { res.unreadable.push(f.rel + ' (could not be read on the NAS)'); prob(f.rel, 'Could not be read on the NAS to compare its checksum'); bad.add(f.rel); }
        else if (nh.toLowerCase() !== m) { res.mismatch.push(f.rel); prob(f.rel, 'Damaged: same size but different content (checksum does not match)'); bad.add(f.rel); }
        seen.add(f.rel); res.deepChecked++; n++; doneB += f.size;
        emit('verify-progress', { phase: 'deep', checked: n, total, bytes: doneB, totalBytes: totalB });
      }
    }
    passed = good.filter(f => seen.has(f.rel) && !bad.has(f.rel)); // only files that really passed the checksum
    if (cancelled) res.cancelled = true;
  }
  res.passed = passed.length;
  res.ok = !res.cancelled && !res.error && !res.deepNote && passed.length === files.length;
  if (cleanup && !LOCAL() && !res.cancelled && passed.length) await ssh.cleanPartials(destDir, passed.map(f => f.rel));
  return res;
}

module.exports = { plan, run, verify, stop, parseProgress, keepBothName };
