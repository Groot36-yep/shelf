// Videos made smaller in Rename Now (desktop/fileops.js runSmaller), with a pretend converter (the real one is
// tested in videoconvert.test.js; the last check here runs it once, on a short made-up video).
// node tests/renamesmaller.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const fileops = require('../desktop/fileops');

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-smaller-'));
  const folder = ['TV Shows', 'Show', 'Season 01'];
  const fresh = (name, bytes) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.alloc(bytes, 7)); return f; };
  // Pretend converter: writes a file `size` bytes long at `to`, reporting progress; or refuses as too big.
  const seen = [];
  const maker = (size) => async (from, to, o, onFrac) => {
    seen.push({ from, to, o });
    onFrac(0.5);
    if (size === 'bigger') throw new Error('[BIGGER] It came out bigger.');
    fs.writeFileSync(to, Buffer.alloc(size, 1));
    return { out: to, bytes: size, before: fs.statSync(from).size };
  };
  const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  const trash = (p) => fs.promises.rename(p, path.join(bin, path.basename(p)));

  await check('copy: a smaller copy goes in under its new name, the original stays; Undo removes the copy', async () => {
    const lib = path.join(tmp, 'lib1');
    const src = fresh('a.mkv', 1000);
    const progress = [];
    const j = path.join(tmp, 'j1.json');
    const r = await fileops.run([{ source: src, folder, file: 'Show - S01E01.mkv', smaller: { codec: 'hevc', level: 'close' } }],
      { library: lib, mode: 'copy', allowed: new Set([path.resolve(src)]), makeSmaller: maker(400), journalPath: j, onProgress: (p) => progress.push(p) });
    const to = path.join(lib, ...folder, 'Show - S01E01.mkv'), res = r.results[0];
    assert.ok(res.ok && res.to === to && res.smaller.before === 1000 && res.smaller.after === 400, JSON.stringify(res));
    assert.strictEqual(fs.statSync(to).size, 400);
    assert.ok(fs.existsSync(src));
    assert.deepStrictEqual(seen[seen.length - 1].o, { codec: 'hevc', level: 'close', height: 0, container: '' });
    assert.ok(progress.some((p) => p.smaller === 0.5 && p.done === 0 && p.total === 1), JSON.stringify(progress));
    const u = await fileops.undo(j);
    assert.ok(u.undone === 1 && !fs.existsSync(to) && fs.existsSync(src));
  });
  await check('move: the original goes to the Recycle Bin only once the smaller copy is in', async () => {
    const lib = path.join(tmp, 'lib2');
    const src = fresh('b.mkv', 1000);
    const r = await fileops.run([{ source: src, folder, file: 'Show - S01E02.mkv', smaller: { codec: 'hevc', level: 'small' } }],
      { library: lib, mode: 'move', allowed: new Set([path.resolve(src)]), makeSmaller: maker(300), trash });
    assert.ok(r.results[0].ok && r.results[0].trashed && !fs.existsSync(src) && fs.existsSync(path.join(bin, 'b.mkv')));
  });
  await check('an .avi becomes .mkv; an .mp4 stays .mp4; any other type change is refused', async () => {
    const lib = path.join(tmp, 'lib3');
    const avi = fresh('c.avi', 1000), mp4 = fresh('d.mp4', 1000), mp4b = fresh('e.mp4', 1000);
    const r = await fileops.run([
      { source: avi, folder, file: 'Show - S01E03.mkv', smaller: { codec: 'hevc', level: 'close' } },
      { source: mp4, folder, file: 'Show - S01E04.mp4', smaller: { codec: 'hevc', level: 'close' } },
      { source: mp4b, folder, file: 'Show - S01E05.mkv', smaller: { codec: 'hevc', level: 'close' } }
    ], { library: lib, mode: 'copy', allowed: new Set([avi, mp4, mp4b].map((f) => path.resolve(f))), makeSmaller: maker(200) });
    assert.ok(r.results[0].ok && r.results[0].to.endsWith('S01E03.mkv'));
    assert.ok(r.results[1].ok && r.results[1].to.endsWith('S01E04.mp4'));
    assert.ok(!r.results[2].ok && /type would change/.test(r.results[2].error));
    // Without the switch (no op.smaller), an .avi can't become .mkv either.
    const r2 = await fileops.run([{ source: avi, folder, file: 'Show - S01E06.mkv' }], { library: lib, mode: 'copy', allowed: new Set([path.resolve(avi)]), makeSmaller: maker(200) });
    assert.ok(!r2.results[0].ok && /type would change/.test(r2.results[0].error));
  });
  await check('the size and file type picked are passed on; .mkv → .mp4 when MP4 is picked; bad values fall back', async () => {
    const lib = path.join(tmp, 'lib3b');
    const mkv = fresh('c2.mkv', 1000), mkv2 = fresh('c3.mkv', 1000);
    const r = await fileops.run([
      { source: mkv, folder, file: 'Show - S02E01.mp4', smaller: { codec: 'h264', level: 'small', height: 720, container: 'mp4' } },
      { source: mkv2, folder, file: 'Show - S02E02.mkv', smaller: { codec: 'vp9', level: 'huge', height: 999, container: 'avi' } }
    ], { library: lib, mode: 'copy', allowed: new Set([mkv, mkv2].map((f) => path.resolve(f))), makeSmaller: maker(200) });
    assert.ok(r.results[0].ok && r.results[0].to.endsWith('S02E01.mp4'), JSON.stringify(r.results[0]));
    assert.deepStrictEqual(seen[seen.length - 2].o, { codec: 'h264', level: 'small', height: 720, container: 'mp4' });
    assert.ok(r.results[1].ok);
    assert.deepStrictEqual(seen[seen.length - 1].o, { codec: 'hevc', level: 'close', height: 0, container: '' });
  });
  await check('not smaller: the video goes in as it is, under its own type', async () => {
    const lib = path.join(tmp, 'lib4');
    const avi = fresh('f.avi', 1000);
    const j = path.join(tmp, 'j4.json');
    const r = await fileops.run([{ source: avi, folder, file: 'Show - S01E07.mkv', smaller: { codec: 'hevc', level: 'close' } }],
      { library: lib, mode: 'copy', allowed: new Set([path.resolve(avi)]), makeSmaller: maker('bigger'), journalPath: j });
    const plain = path.join(lib, ...folder, 'Show - S01E07.avi');
    assert.ok(r.results[0].ok && r.results[0].notSmaller && r.results[0].to === plain && fs.statSync(plain).size === 1000, JSON.stringify(r.results[0]));
    assert.ok(!fs.existsSync(path.join(lib, ...folder, 'Show - S01E07.mkv')));
    assert.ok((await fileops.undo(j)).undone === 1 && !fs.existsSync(plain) && fs.existsSync(avi));
  });
  await check('with a loud start too: turned down first, then that copy made smaller; nothing temporary left', async () => {
    const lib = path.join(tmp, 'lib5');
    const src = fresh('g.mkv', 1000);
    const quieten = async (a, b) => { fs.copyFileSync(a, b); };
    const r = await fileops.run([{ source: src, folder, file: 'Show - S01E08.mkv', quiet: { start: 1, end: 5, gain: -9 }, smaller: { codec: 'hevc', level: 'close' } }],
      { library: lib, mode: 'copy', allowed: new Set([path.resolve(src)]), makeSmaller: maker(500), quieten });
    const res = r.results[0];
    assert.ok(res.ok && res.quieted === -9 && res.smaller.after === 500, JSON.stringify(res));
    assert.ok(/\.shelf-sound-/.test(path.basename(seen[seen.length - 1].from)), 'the turned-down copy was the one made smaller');
    assert.deepStrictEqual(fs.readdirSync(path.join(lib, ...folder)), ['Show - S01E08.mkv']);
  });
  await check('a failed conversion fails that file only, and leaves nothing behind', async () => {
    const lib = path.join(tmp, 'lib6');
    const src = fresh('h.mkv', 1000), other = fresh('i.mkv', 1000);
    const failing = async (from, to) => { if (from === path.resolve(src)) throw new Error('[CHECK] The new copy didn’t come out right'); return maker(100)(from, to, {}, () => {}); };
    const r = await fileops.run([
      { source: src, folder, file: 'Show - S01E09.mkv', smaller: { codec: 'hevc', level: 'close' } },
      { source: other, folder, file: 'Show - S01E10.mkv', smaller: { codec: 'hevc', level: 'close' } }
    ], { library: lib, mode: 'move', allowed: new Set([src, other].map((f) => path.resolve(f))), makeSmaller: failing, trash });
    assert.ok(!r.results[0].ok && /CHECK/.test(r.results[0].error) && fs.existsSync(src), 'original untouched');
    assert.ok(r.results[1].ok);
    assert.deepStrictEqual(fs.readdirSync(path.join(lib, ...folder)), ['Show - S01E10.mkv']);
  });
  await check('hard link and songs are never converted; a bad setting from the window is refused', async () => {
    const lib = path.join(tmp, 'lib7');
    const src = fresh('j.mkv', 1000);
    const r = await fileops.run([{ source: src, folder, file: 'Show - S01E11.mkv', smaller: { codec: 'hevc', level: 'close' } }],
      { library: lib, mode: 'link', allowed: new Set([path.resolve(src)]), makeSmaller: () => { throw new Error('not this'); } });
    assert.ok(r.results[0].ok && !r.results[0].smaller);
    const src2 = fresh('k.mkv', 1000);
    const r2 = await fileops.run([{ source: src2, folder, file: 'Show - S01E12.mkv', smaller: 'please' }],
      { library: lib, mode: 'copy', allowed: new Set([path.resolve(src2)]), makeSmaller: maker(100) });
    assert.ok(!r2.results[0].ok && /Bad smaller/.test(r2.results[0].error));
  });
  await check('the real converter: a short made-up video comes out smaller, playable, and as long', async () => {
    const V = require('../desktop/videoconvert');
    const FF = require('ffmpeg-static');
    const src = path.join(tmp, 'real.mkv');
    require('child_process').execFileSync(FF, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x480:r=24:d=20', '-f', 'lavfi', '-i', 'sine=f=440:d=20',
      '-c:v', 'libx264', '-crf', '8', '-preset', 'ultrafast', '-c:a', 'aac', src]);
    const lib = path.join(tmp, 'lib8');
    const makeSmaller = async (from, to, o, onFrac) => {
      try {
        const est = await V.estimate(from, { codec: o.codec, height: 0, pictures: false, level: o.level, pace: false });
        return await V.convert(from, { codec: o.codec, q: est.levels[o.level].q, container: 'mkv', out: to, mustShrink: true }, onFrac);
      } finally { await V.cleanup(from); }
    };
    const r = await fileops.run([{ source: src, folder, file: 'Show - S01E13.mkv', smaller: { codec: 'hevc', level: 'close' } }],
      { library: lib, mode: 'copy', allowed: new Set([path.resolve(src)]), makeSmaller });
    const res = r.results[0];
    assert.ok(res.ok && res.smaller && res.smaller.after < res.smaller.before, JSON.stringify(res));
    const got = await V.info(res.to);
    assert.ok(Math.abs(got.duration - 20) < 1 && got.audio === 1 && got.codec === 'hevc', JSON.stringify(got));
  });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(passed + ' rename-smaller checks passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
