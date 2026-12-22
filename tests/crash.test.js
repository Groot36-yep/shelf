// Shelf closed in the middle of a rename or a copy: nothing half-made keeps a good name, and Undo knows everything.
// Run with: node tests/crash.test.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const assert = require('assert');
const fileops = require('../desktop/fileops.js');
const { copyChecked } = require('../desktop/safecopy.js');
const space = require('../desktop/space.js');
const recovery = require('../desktop/recover.js');

const opsFor = (src, names) => names.map((n) => ({ source: path.join(src, n), folder: ['Movies', path.parse(n).name], file: n }));

if (process.argv[2] === 'child') { // the Shelf that gets killed
  const [, , , src, library, journalPath, mode] = process.argv;
  const names = fs.readdirSync(src).sort();
  fileops.run(opsFor(src, names), { library, mode, journalPath, allowed: new Set(names.map((n) => path.join(src, n))), onProgress: (p) => { if (p.copying == null) process.stdout.write('p'); } })
    .then(() => process.exit(0), () => process.exit(1));
} else (async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-crash-'));
  let pass = 0;
  const check = async (name, fn) => { await fn(); pass++; console.log('  ✓ ' + name); };
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const setUp = (name) => {
    const base = path.join(root, name), src = path.join(base, 'src'), lib = path.join(base, 'lib'), hist = path.join(base, 'history');
    [src, lib, hist].forEach((d) => fs.mkdirSync(d, { recursive: true }));
    return { src, lib, hist, journal: path.join(hist, '1700000000000-1.json') };
  };
  // Runs a batch in another process and kills it when `when` says so.
  const killed = (d, mode, when) => new Promise((resolve) => {
    const c = cp.spawn(process.execPath, [__filename, 'child', d.src, d.lib, d.journal, mode]);
    let n = 0;
    const timer = setInterval(() => { if (when(n)) c.kill('SIGKILL'); }, 2);
    c.stdout.on('data', (b) => { n += b.length; if (when(n)) c.kill('SIGKILL'); });
    c.on('close', () => { clearInterval(timer); resolve(n); });
  });

  try {
    for (const mode of ['move', 'copy', 'link']) {
      await check(mode + ': killed part-way, every finished file is in the undo record, and Undo puts everything back', async () => {
        for (const at of [15, 90, 170]) {
          const d = setUp(mode + at), N = 300;
          for (let i = 0; i < N; i++) fs.writeFileSync(path.join(d.src, 'm' + i + '.mkv'), 'video ' + i);
          await killed(d, mode, (n) => n >= at);
          const made = walk(d.lib).filter((f) => !path.basename(f).startsWith('.')).length;
          assert.ok(made >= at - 1 && made < N, 'stopped part-way: ' + made);
          const r = await fileops.recoverAll(d.hist);
          const j = JSON.parse(fs.readFileSync(d.journal, 'utf8'));
          const now = walk(d.lib);
          assert.ok(now.every((f) => !path.basename(f).startsWith('.')), 'no temporary files left');
          assert.strictEqual(j.done.length, now.length, 'every file in the library is in the undo record');
          assert.strictEqual(r.done, now.length);
          assert.deepStrictEqual(fs.readdirSync(d.hist), ['1700000000000-1.json'], 'the plan is gone');
          const u = await fileops.undo(d.journal);
          assert.strictEqual(u.kept, 0);
          assert.strictEqual(walk(d.lib).length, 0, 'the library is as it was');
          for (let i = 0; i < N; i++) assert.strictEqual(fs.readFileSync(path.join(d.src, 'm' + i + '.mkv'), 'utf8'), 'video ' + i);
        }
      });
    }

    await check('killed while copying a big file: no broken video under its real name, and trying again works', async () => {
      const d = setUp('big'), big = path.join(d.src, 'big.mkv'), block = crypto.randomBytes(1 << 24);
      const fd = fs.openSync(big, 'w'); for (let i = 0; i < 20; i++) fs.writeSync(fd, block); fs.closeSync(fd);
      const dir = path.join(d.lib, 'Movies', 'big'), to = path.join(dir, 'big.mkv');
      await killed(d, 'copy', () => { try { return fs.readdirSync(dir).some((n) => fs.statSync(path.join(dir, n)).size > 1e7); } catch (e) { return false; } });
      assert.ok(!fs.existsSync(to), 'nothing has the real name yet');
      assert.ok(fs.readdirSync(dir).length, 'it was stopped while copying');
      const r = await fileops.recoverAll(d.hist);
      assert.deepStrictEqual(r, { done: 0, left: 1 });
      assert.deepStrictEqual(fs.readdirSync(dir), []);
      const again = await fileops.run(opsFor(d.src, ['big.mkv']), { library: d.lib, mode: 'copy', journalPath: d.journal, allowed: new Set([big]) });
      assert.ok(again.results[0].ok, JSON.stringify(again.results[0]));
      assert.ok(fs.readFileSync(to).equals(fs.readFileSync(big)));
      assert.ok(Math.abs(fs.statSync(to).mtimeMs - fs.statSync(big).mtimeMs) < 2000, 'its date is kept');
    });

    await check('a file that was already in the library is never counted as Shelf’s, whatever happens', async () => {
      const d = setUp('there');
      fs.writeFileSync(path.join(d.src, 'a.mkv'), 'same'); fs.mkdirSync(path.join(d.lib, 'Movies', 'a'), { recursive: true });
      const theirs = path.join(d.lib, 'Movies', 'a', 'a.mkv');
      fs.copyFileSync(path.join(d.src, 'a.mkv'), theirs);
      const st = fs.statSync(path.join(d.src, 'a.mkv')); fs.utimesSync(theirs, st.atime, st.mtime);
      const file = { from: path.join(d.src, 'a.mkv'), to: theirs, kind: 'plain', size: st.size, mtime: st.mtimeMs, existed: true };
      for (const mode of ['copy', 'move']) {
        await recovery.writePlan(d.journal, { when: new Date().toISOString(), mode, library: d.lib, files: [file] });
        assert.deepStrictEqual(await recovery.recover(d.journal), { done: 0, left: 1 });
        assert.ok(fs.existsSync(theirs) && fs.existsSync(file.from));
      }
    });

    await check('a move caught with the file in both places keeps the original', async () => {
      const d = setUp('both'), from = path.join(d.src, 'a.mkv'), dir = path.join(d.lib, 'Movies', 'a'), to = path.join(dir, 'a.mkv');
      fs.writeFileSync(from, 'v'); fs.mkdirSync(dir, { recursive: true }); fs.linkSync(from, to);
      const st = fs.statSync(from);
      await recovery.writePlan(d.journal, { when: new Date().toISOString(), mode: 'move', library: d.lib, files: [{ from, to, kind: 'plain', size: st.size, mtime: st.mtimeMs, existed: false }] });
      assert.deepStrictEqual(await recovery.recover(d.journal), { done: 0, left: 1 });
      assert.ok(fs.existsSync(from) && !fs.existsSync(to));
    });

    await check('a rename of capital letters only, stopped between its two steps, is finished', async () => {
      const d = setUp('case'), dir = path.join(d.lib, 'Movies'); fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, '.shelf-case-1-2.mkv'), 'v');
      const st = fs.statSync(path.join(dir, '.shelf-case-1-2.mkv'));
      await recovery.writePlan(d.journal, { when: new Date().toISOString(), mode: 'move', library: d.lib, files: [{ from: path.join(dir, 'the film.mkv'), to: path.join(dir, 'The Film.mkv'), kind: 'case', size: st.size, mtime: st.mtimeMs }] });
      assert.strictEqual((await recovery.recover(d.journal)).done, 1);
      assert.deepStrictEqual(fs.readdirSync(dir), ['The Film.mkv']);
    });

    await check('a copy never goes over a file that’s there, and leaves no temporary file behind', async () => {
      const d = setUp('over'); fs.writeFileSync(path.join(d.src, 'a'), 'mine'); fs.writeFileSync(path.join(d.lib, 'a'), 'theirs');
      await assert.rejects(copyChecked(path.join(d.src, 'a'), path.join(d.lib, 'a')), { code: 'EEXIST' });
      assert.strictEqual(fs.readFileSync(path.join(d.lib, 'a'), 'utf8'), 'theirs');
      assert.deepStrictEqual(fs.readdirSync(d.lib), ['a']);
    });

    await check('an original the Recycle Bin won’t take stays put, and the undo record says so', async () => {
      const d = setUp('bin'), from = path.join(d.src, 'a.mkv'); fs.writeFileSync(from, 'v');
      let during = null;
      const r = await fileops.run([{ source: from, folder: ['Movies', 'a'], file: 'a.mkv', quiet: { start: 0, end: 5, gain: -6 } }], {
        library: d.lib, mode: 'move', journalPath: d.journal, allowed: new Set([from]),
        quieten: async (a, b) => fs.copyFileSync(a, b),
        trash: async () => { during = JSON.parse(fs.readFileSync(d.journal, 'utf8')); throw new Error('no bin on a network drive'); }
      });
      assert.ok(during.done.length === 1, 'written in the undo record before the original is touched');
      assert.ok(r.results[0].ok && !r.results[0].trashed && /still where it was/.test(r.results[0].note));
      assert.ok(fs.existsSync(from));
    });

    await check('no room: nothing is started, and it says how much is needed', async () => {
      const d = setUp('full'), from = path.join(d.src, 'a.mkv'); fs.writeFileSync(from, Buffer.alloc(2e6));
      const go = (mode, free) => fileops.run(opsFor(d.src, ['a.mkv']), { library: d.lib, mode, journalPath: d.journal, allowed: new Set([from]), free: async () => free });
      await assert.rejects(go('copy', space.SPARE + 1e6), /Not enough room on .*needs 1\.9 MB/);
      assert.deepStrictEqual(walk(d.lib), []);
      assert.deepStrictEqual(fs.readdirSync(d.hist), []);
      assert.ok((await go('move', 0)).results[0].ok, 'a move on the same drive needs no room');
      assert.ok(await space.freeAt(path.join(d.lib, 'not', 'made', 'yet')) > 0);
    });
    console.log(pass + ' crash checks passed');
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
