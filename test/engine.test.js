'use strict';
// Local test: uses a plain folder instead of a NAS (NASTX_LOCAL_TEST=1). Touches nothing outside a temp folder.
process.env.NASTX_LOCAL_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { execFileSync } = require('child_process');
const T = require('../lib/transfer');

assert.deepStrictEqual(T.parseProgress('      1,234,567  45%  1.20MB/s    0:00:10'), { bytes: 1234567, pct: 45, speed: '1.20MB/s' });
assert.strictEqual(T.keepBothName('IMP/2021/scan.tif'), 'IMP/2021/scan (2).tif');
assert.strictEqual(T.keepBothName('IMP/2021/scan.tif', 3), 'IMP/2021/scan (3).tif');

// remote "stat" output parsing: the last existing file must be found (this was a real bug: it got a trailing newline in its name)
{
  const ssh = require('../lib/ssh');
  const one = ssh.parseStat('10|100|./one.txt\n');
  assert(one.has('one.txt') && one.size === 1, 'single existing file found');
  const two = ssh.parseStat('10|100|./a/one.txt\n20|200|./a/two.txt\n');
  assert(two.has('a/one.txt') && two.has('a/two.txt') && two.size === 2, 'two existing files found, none with a stray newline');
  const nl = ssh.parseStat('5|1|./a\nb.txt\n7|2|./c.txt\n');
  assert(nl.has('a\nb.txt') && nl.has('c.txt') && nl.size === 2, 'a name containing a line break still works');
  assert.strictEqual(ssh.parseStat('').size, 0);
}
const mk = (...p) => { const d = path.join(...p); fs.mkdirSync(d, { recursive: true }); return d; };
const w = (f, c) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, c); };
const r = (f) => fs.readFileSync(f, 'utf8');
const noop = () => {};

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nastx-test-'));
  const log = (m) => console.log('  ok -', m);

  // ---- basics: ask mode, keep both, junk excluded, nothing deleted ----
  {
    const src = path.join(root, 'IMP'), dst = mk(root, 'dst');
    w(path.join(src, 'new (1).txt'), 'hello'.repeat(1000));
    w(path.join(src, 'sub dir', 'clash.txt'), 'mac version longer');
    w(path.join(src, '.DS_Store'), 'junk'); w(path.join(src, '._junk'), 'junk');
    w(path.join(dst, 'IMP', 'sub dir', 'clash.txt'), 'nas');
    w(path.join(dst, 'IMP', 'only-on-nas.txt'), 'must survive');
    w(path.join(dst, 'IMP', 'sub dir', 'clash (2).txt'), 'UNRELATED FILE ALREADY CALLED (2)');
    const opts = { mode: 'ask', excludeJunk: true };
    const p = await T.plan({ sources: [src], destDir: dst, opts });
    assert(p.ok, JSON.stringify(p));
    assert.strictEqual(p.items.length, 2, 'two files to copy, junk excluded');
    assert.strictEqual(p.conflicts.length, 1);
    const events = [];
    const res = await T.run({ plan: p, decisions: [['IMP/sub dir/clash.txt', 'both']], destDir: dst, opts }, (t) => events.push(t));
    assert.strictEqual(res.failed, 0);
    assert.strictEqual(r(path.join(dst, 'IMP', 'sub dir', 'clash.txt')), 'nas', 'original kept');
    assert.strictEqual(r(path.join(dst, 'IMP', 'sub dir', 'clash (2).txt')), 'UNRELATED FILE ALREADY CALLED (2)', 'keep-both never overwrites an existing (2)');
    assert.strictEqual(r(path.join(dst, 'IMP', 'sub dir', 'clash (3).txt')), 'mac version longer', 'keep-both used the next free name');
    assert(fs.existsSync(path.join(dst, 'IMP', 'new (1).txt')));
    assert(!fs.existsSync(path.join(dst, 'IMP', '.DS_Store')) && !fs.existsSync(path.join(dst, 'IMP', '._junk')));
    assert.strictEqual(r(path.join(dst, 'IMP', 'only-on-nas.txt')), 'must survive', 'nothing deleted');
    assert(events.includes('progress') && events.includes('done'));
    const p2 = await T.plan({ sources: [src], destDir: dst, opts: { mode: 'skip', excludeJunk: true } });
    assert.strictEqual(p2.items.length, 0, 'skip-existing: nothing left to do');
    log('ask mode, keep both (free name), junk excluded, nothing deleted');
  }

  // ---- unusual names must be seen by the plan and must be asked about (was: silently overwritten) ----
  {
    const src = path.join(root, 'U'), dst = mk(root, 'dstU');
    const names = ['日本旅行.jpg', '😀.txt', '€.txt', 'café.txt', 'a\nb.txt', '__proto__', 'constructor'];
    for (const n of names) { w(path.join(src, n), 'MAC ' + n); w(path.join(dst, 'U', n), 'NAS ORIGINAL CONTENT, LONGER THAN THE MAC ONE'); }
    const opts = { mode: 'ask', excludeJunk: true };
    const p = await T.plan({ sources: [src], destDir: dst, opts });
    assert(p.ok); assert.strictEqual(p.conflicts.length, names.length, 'every unusual name appears as a clash');
    // user says Skip for everything: nothing may change
    await T.run({ plan: p, decisions: names.map(n => ['U/' + n, 'skip']), destDir: dst, opts }, noop);
    for (const n of names) assert.strictEqual(r(path.join(dst, 'U', n)), 'NAS ORIGINAL CONTENT, LONGER THAN THE MAC ONE', 'skipped: ' + JSON.stringify(n));
    // user says Overwrite for them all: all replaced
    const p2 = await T.plan({ sources: [src], destDir: dst, opts });
    const res = await T.run({ plan: p2, decisions: names.map(n => ['U/' + n, 'over']), destDir: dst, opts }, noop);
    assert.strictEqual(res.failed, 0);
    for (const n of names) assert.strictEqual(r(path.join(dst, 'U', n)), 'MAC ' + n, 'overwritten: ' + JSON.stringify(n));
    log('Japanese, emoji, euro sign, decomposed accent, line break, __proto__, constructor');
  }

  // ---- only the approved files are copied; new files never replace anything ----
  {
    const src = path.join(root, 'A'), dst = mk(root, 'dstA');
    w(path.join(src, 'keep.txt'), 'mac'); w(path.join(src, 'late.txt'), 'mac late');
    w(path.join(dst, 'A', 'keep.txt'), 'nas');
    const opts = { mode: 'ask', excludeJunk: true };
    const p = await T.plan({ sources: [src], destDir: dst, opts });
    w(path.join(src, 'appeared-after-plan.txt'), 'new since plan');
    w(path.join(dst, 'A', 'late.txt'), 'APPEARED ON NAS AFTER THE PLAN');
    await T.run({ plan: p, decisions: [['A/keep.txt', 'skip']], destDir: dst, opts }, noop);
    assert(!fs.existsSync(path.join(dst, 'A', 'appeared-after-plan.txt')), 'file not in the plan was not copied');
    assert.strictEqual(r(path.join(dst, 'A', 'late.txt')), 'APPEARED ON NAS AFTER THE PLAN', 'a file that appeared on the NAS after the plan was not overwritten');
    assert.strictEqual(r(path.join(dst, 'A', 'keep.txt')), 'nas');
    log('copy limited to the approved list');
  }

  // ---- skip / update modes ----
  {
    const src = path.join(root, 'M'), dst = mk(root, 'dstM');
    w(path.join(src, 'f.txt'), 'mac longer text'); w(path.join(dst, 'M', 'f.txt'), 'nas');
    const old = new Date(Date.now() - 86400e3 * 30); fs.utimesSync(path.join(dst, 'M', 'f.txt'), old, old);
    assert.strictEqual((await T.plan({ sources: [src], destDir: dst, opts: { mode: 'skip' } })).items.length, 0);
    assert.strictEqual((await T.plan({ sources: [src], destDir: dst, opts: { mode: 'newer' } })).items.length, 1, 'mac is newer: update');
    const fut = new Date(Date.now() + 86400e3); fs.utimesSync(path.join(dst, 'M', 'f.txt'), fut, fut);
    assert.strictEqual((await T.plan({ sources: [src], destDir: dst, opts: { mode: 'newer' } })).items.length, 0, 'NAS is newer: leave it');
    log('skip existing and update-if-newer');
  }

  // ---- cancel: a Stop during planning must also stop the copy ----
  {
    const src = path.join(root, 'C'), dst = mk(root, 'dstC');
    w(path.join(src, 'x.txt'), 'x');
    const opts = { mode: 'over', excludeJunk: true };
    const p = await T.plan({ sources: [src], destDir: dst, opts });
    T.stop(); // pressed between plan and run
    const res = await T.run({ plan: p, decisions: [], destDir: dst, opts }, noop);
    assert(res.cancelled); assert(!fs.existsSync(path.join(dst, 'C', 'x.txt')), 'nothing copied after Stop');
    log('Stop before the copy starts cancels it');
  }

  // ---- same-named sources, symlink source, unreadable file ----
  {
    const a = mk(root, 's1', 'IMP'), b = mk(root, 's2', 'IMP'), dst = mk(root, 'dstS');
    const dup = await T.plan({ sources: [a, b], destDir: dst, opts: { mode: 'ask' } });
    assert(!dup.ok && /both called/.test(dup.error), 'two folders with the same name are refused');
    const link = path.join(root, 'link'); fs.symlinkSync(a, link);
    const pl = await T.plan({ sources: [link], destDir: dst, opts: { mode: 'ask' } });
    assert(pl.ok && pl.problems.length === 1 && /shortcut/.test(pl.problems[0].error), 'a symlink source is reported, not silently ignored');
    const u = mk(root, 'unread'); w(path.join(u, 'good.txt'), 'good'); w(path.join(u, 'locked', 'secret.txt'), 's'); fs.chmodSync(path.join(u, 'locked'), 0);
    const pu = await T.plan({ sources: [u], destDir: dst, opts: { mode: 'over' } });
    fs.chmodSync(path.join(u, 'locked'), 0o755);
    if (process.getuid && process.getuid() !== 0) assert(pu.ok && pu.problems.length === 1 && pu.items.length === 1, 'one unreadable folder does not block the rest; it is reported');
    log('same names refused, symlink reported, unreadable folder reported');
  }

  // ---- interrupted copy: the half file must never take the final name ----
  {
    const src = path.join(root, 'P'), dst = mk(root, 'dstP');
    const big = path.join(src, 'big.bin'); fs.mkdirSync(src);
    execFileSync('dd', ['if=/dev/zero', 'of=' + big, 'bs=1m', 'count=40'], { stdio: 'ignore' });
    w(path.join(dst, 'P', 'big.bin'), 'OLD GOOD NAS COPY');
    const slow = path.join(root, 'slow-rsync.sh'); fs.writeFileSync(slow, '#!/bin/sh\nexec rsync --bwlimit=4000 "$@"\n', { mode: 0o755 });
    process.env.NASTX_RSYNC = slow; delete require.cache[require.resolve('../lib/transfer')];
    const T2 = require('../lib/transfer');
    const opts = { mode: 'over', excludeJunk: true };
    const p = await T2.plan({ sources: [src], destDir: dst, opts });
    const run = T2.run({ plan: p, decisions: [], destDir: dst, opts }, (t, d) => { if (t === 'progress' && d.done > 3e6) T2.stop(); });
    await run;
    assert.strictEqual(r(path.join(dst, 'P', 'big.bin')), 'OLD GOOD NAS COPY', 'interrupted overwrite left the old NAS copy intact');
    delete process.env.NASTX_RSYNC;
    log('interrupted overwrite keeps the old copy (half file goes to .nastx-partial)');
  }

  // ---- empty folders are created; the result is checked (missing / wrong size / same size but damaged) ----
  {
    const src = path.join(root, 'V'), dst = mk(root, 'dstV');
    w(path.join(src, 'a.txt'), 'alpha content'); w(path.join(src, 'sub', 'b.bin'), 'beta content 12345'); w(path.join(src, 'c.txt'), 'gamma');
    mk(src, 'empty one', 'inner empty');
    const opts = { mode: 'over', excludeJunk: true };
    const p = await T.plan({ sources: [src], destDir: dst, opts });
    assert.deepStrictEqual(p.emptyDirs, ['V/empty one/inner empty'], 'empty folder found by the plan');
    const res = await T.run({ plan: p, decisions: [], destDir: dst, opts }, noop);
    assert(fs.existsSync(path.join(dst, 'V', 'empty one', 'inner empty')), 'empty folder created');
    assert.strictEqual(res.copiedFiles.length, 3);
    const ok = await T.verify({ files: res.copiedFiles, destDir: dst, deep: true }, noop);
    assert(ok.ok && ok.passed === 3 && ok.deepChecked === 3, 'a good copy passes size and checksum');
    fs.writeFileSync(path.join(dst, 'V', 'a.txt'), 'alpha CONTENT');            // same size, different bytes
    fs.writeFileSync(path.join(dst, 'V', 'sub', 'b.bin'), 'short');            // wrong size
    fs.rmSync(path.join(dst, 'V', 'c.txt'));                                    // missing
    const bad = await T.verify({ files: res.copiedFiles, destDir: dst, deep: true }, noop);
    assert(!bad.ok);
    assert.deepStrictEqual(bad.missing, ['V/c.txt']);
    assert.strictEqual(bad.wrongSize.length, 1); assert.strictEqual(bad.wrongSize[0].rel, 'V/sub/b.bin');
    assert.deepStrictEqual(bad.mismatch, ['V/a.txt'], 'damage that keeps the same size is only caught by the checksum');
    assert.strictEqual(bad.localFiles.length, 3); assert.strictEqual(bad.nasFiles.length, 2, 'NAS count excludes the missing file');
    assert.strictEqual(bad.problems.length, 3); assert(bad.problems.every(x => x.reason && x.rel), 'every failure has a file and a reason');
    assert(bad.problems.find(x => x.rel === 'V/c.txt').reason.startsWith('Missing'));
    assert.strictEqual(bad.localBytes, res.copiedFiles.reduce((a, f) => a + f.size, 0)); assert(bad.nasBytes > 0 && bad.nasBytes <= bad.localBytes + 100);
    const quick = await T.verify({ files: res.copiedFiles, destDir: dst, deep: false }, noop);
    assert(quick.mismatch.length === 0 && quick.missing.length === 1, 'quick check sees missing and wrong size, not same-size damage');
    log('empty folders created; verify catches missing, wrong size and same-size damage');
  }

  // ---- macOS screenshot names contain U+202F before AM/PM: copy and check must find them ----
  {
    const src = path.join(root, 'U'), dst = mk(root, 'dstU');
    w(path.join(src, 'Screenshot 2026-05-26 at 6.05.07\u202fPM.png'), 'png bytes'); w(path.join(src, 'plain.txt'), 'x');
    const opts = { mode: 'over', excludeJunk: true };
    const p = await T.plan({ sources: [src], destDir: dst, opts });
    const res = await T.run({ plan: p, decisions: [], destDir: dst, opts }, noop);
    const v = await T.verify({ files: res.copiedFiles, destDir: dst, deep: true }, noop);
    assert(v.ok && v.nasFiles.length === 2, 'file names with U+202F are copied and found by the check');
    log('narrow no-break space in file names works');
  }

  console.log('ALL ENGINE TESTS PASSED');
  fs.rmSync(root, { recursive: true, force: true });
})().catch(e => { console.error('FAIL', e); process.exit(1); });
