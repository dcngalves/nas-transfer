'use strict';
// Local test: uses a plain folder instead of a NAS (NASTX_LOCAL_TEST=1). Touches nothing outside a temp folder.
process.env.NASTX_LOCAL_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const T = require('../lib/transfer');

assert.deepStrictEqual(T.parseItemize('>f+++++++ IMP/a b.jpg'), { rel: 'IMP/a b.jpg', isNew: true });
assert.deepStrictEqual(T.parseItemize('>f.st..... IMP/x.jpg'), { rel: 'IMP/x.jpg', isNew: false });
assert.strictEqual(T.parseItemize('cd+++++++ IMP/'), null);
assert.deepStrictEqual(T.parseProgress('      1,234,567  45%  1.20MB/s    0:00:10'), { bytes: 1234567, pct: 45, speed: '1.20MB/s' });
assert.strictEqual(T.keepBothName('IMP/2021/scan.tif'), 'IMP/2021/scan (2).tif');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nastx-test-'));
  const src = path.join(root, 'IMP'), dst = path.join(root, 'dst');
  fs.mkdirSync(path.join(src, 'sub dir'), { recursive: true }); fs.mkdirSync(dst);
  fs.writeFileSync(path.join(src, 'new (1).txt'), 'hello'.repeat(1000));
  fs.writeFileSync(path.join(src, 'sub dir', 'clash.txt'), 'mac version longer');
  fs.writeFileSync(path.join(src, '.DS_Store'), 'junk'); fs.writeFileSync(path.join(src, '._junk'), 'junk');
  fs.mkdirSync(path.join(dst, 'IMP', 'sub dir'), { recursive: true });
  fs.writeFileSync(path.join(dst, 'IMP', 'sub dir', 'clash.txt'), 'nas');
  fs.writeFileSync(path.join(dst, 'IMP', 'only-on-nas.txt'), 'must survive');

  const opts = { mode: 'ask', excludeJunk: true };
  const p = await T.plan({ sources: [src], destDir: dst, opts });
  assert(p.ok, JSON.stringify(p));
  assert.strictEqual(p.items.length, 2, 'two files to copy, junk excluded');
  assert.strictEqual(p.conflicts.length, 1); assert.strictEqual(p.conflicts[0].rel, 'IMP/sub dir/clash.txt');

  const events = [];
  const res = await T.run({ plan: p, decisions: { 'IMP/sub dir/clash.txt': 'both' }, destDir: dst, opts }, (t, d) => events.push(t));
  assert.strictEqual(res.failed, 0);
  assert.strictEqual(fs.readFileSync(path.join(dst, 'IMP', 'sub dir', 'clash.txt'), 'utf8'), 'nas', 'original kept');
  assert.strictEqual(fs.readFileSync(path.join(dst, 'IMP', 'sub dir', 'clash (2).txt'), 'utf8'), 'mac version longer', 'keep both copy');
  assert(fs.existsSync(path.join(dst, 'IMP', 'new (1).txt')));
  assert(!fs.existsSync(path.join(dst, 'IMP', '.DS_Store')) && !fs.existsSync(path.join(dst, 'IMP', '._junk')));
  assert.strictEqual(fs.readFileSync(path.join(dst, 'IMP', 'only-on-nas.txt'), 'utf8'), 'must survive', 'nothing deleted');
  assert(events.includes('progress') && events.includes('done'));

  const p2 = await T.plan({ sources: [src], destDir: dst, opts: { mode: 'skip', excludeJunk: true } });
  assert.strictEqual(p2.items.length, 0, 'skip-existing: nothing left to do');
  console.log('ALL ENGINE TESTS PASSED');
  fs.rmSync(root, { recursive: true, force: true });
})().catch(e => { console.error('FAIL', e); process.exit(1); });
