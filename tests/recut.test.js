// Episodes split too early, put right (desktop/recut.js): the seconds before the later episode's title card go back to
// the end of the earlier one, losslessly; on the server, the copies are replaced only once both new ones are there and
// checked, and the old ones are set aside, never lost.
// Run with: node tests/recut.test.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const rc = require('../desktop/recut.js');
const FF = require('ffmpeg-static');

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log('  ✓ ' + name); }

(async () => {
  await check('pairs in the order they play, and the title from a Plex name', async () => {
    assert.deepStrictEqual(rc.pairsOf([{ source: 's', pieces: ['a', 'b', 'c'] }]).map((p) => p.before + p.after), ['ab', 'bc']);
    assert.strictEqual(rc.titleOf('C:/x/SpongeBob SquarePants - S05E10 - Breath of Fresh Squidward.mkv'), 'Breath of Fresh Squidward');
    assert.strictEqual(rc.titleOf('C:/x/random.mkv'), null);
  });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-recut-'));
  // A video split 27 s too early: the earlier piece ends at 40.5 s, the card (and so the later episode) starts at 67.5 s.
  const src = path.join(tmp, 'src.mkv');
  execFileSync(FF, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=140', '-f', 'lavfi', '-i', 'sine=f=440:d=140',
    '-vf', "drawbox=enable='between(t,67.5,71.5)':color=0x7030a0:t=fill", '-c:v', 'libx264', '-preset', 'veryfast',
    '-force_key_frames', 'expr:gte(t,n_forced*2)+eq(t,67.5)', '-c:a', 'aac', '-shortest', src]);
  execFileSync(FF, ['-loglevel', 'error', '-y', '-i', src, '-map', '0', '-c', 'copy', '-f', 'segment', '-segment_format', 'matroska', '-reset_timestamps', '1', '-segment_times', '40.5', path.join(tmp, 'p%d.mkv')]);
  const a = path.join(tmp, 'p0.mkv'), b = path.join(tmp, 'p1.mkv');
  const [lenA, lenB] = [await rc.videoLen(a), await rc.videoLen(b)];
  await check('put right: the earlier episode ends at the card, the later starts on it, nothing lost', async () => {
    const at = 67.5 - lenA;
    const outA = path.join(tmp, 'A.mkv'), outB = path.join(tmp, 'B.mkv');
    const r = await rc.fix(a, b, at, outA, outB);
    // (Within half a second: lengths read from the last frame's start differ by a frame or two between machines; what
    // this guards against is 18-49 s.)
    assert.ok(Math.abs(r.before - 67.5) <= 0.5, 'the earlier one: ' + r.before);
    assert.ok(Math.abs(r.before + r.after - (lenA + lenB)) <= 0.5, 'together as long as before: ' + r.before + ' + ' + r.after);
    const px = execFileSync(FF, ['-v', 'error', '-i', outB, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.ok(Math.abs(px[0] - 0x70) < 30 && Math.abs(px[2] - 0xa0) < 30, 'the later one opens on its card');
    // Never over a file that's there.
    await assert.rejects(rc.fix(a, b, at, outA, path.join(tmp, 'B2.mkv')), /already exists/);
  });

  // The server, as a stand-in: files by name; uploads can be made to fail.
  const fake = (files, failOn) => ({
    files,
    stat: async (f) => (f in files ? { isFile: () => true, size: files[f].length } : null),
    unlink: async (f) => { if (!(f in files)) throw new Error('no such file'); delete files[f]; },
    rename: async (from, to) => { if (to in files) throw Object.assign(new Error('exists'), { code: 'CONFLICT' }); files[to] = files[from]; delete files[from]; },
    upload: async (local, remote) => { if (failOn && remote.includes(failOn)) throw new Error('connection lost'); files[remote] = 'new:' + path.basename(local); }
  });
  await check('on the server: both sent and checked first, then the old ones set aside and the new ones in place', async () => {
    const s = fake({ '/tv/S/A.mkv': 'old A', '/tv/S/B.mkv': 'old B', '/tv/S/A.mkv.shelf-original': 'from before' });
    const dirs = await rc.replaceOnServer(s, [{ local: 'C:/A.mkv', remote: '/tv/S/A.mkv' }, { local: 'C:/B.mkv', remote: '/tv/S/B.mkv' }], true);
    assert.deepStrictEqual(dirs, ['/tv/S']);
    assert.strictEqual(s.files['/tv/S/A.mkv'], 'new:A.mkv'); assert.strictEqual(s.files['/tv/S/B.mkv'], 'new:B.mkv');
    assert.strictEqual(s.files['/tv/S/B.mkv.shelf-original'], 'old B');
    assert.strictEqual(s.files['/tv/S/A.2.mkv.shelf-original'], 'old A', 'a name already set aside is never written over');
    assert.strictEqual(s.files['/tv/S/A.mkv.shelf-original'], 'from before');
    assert.ok(!Object.keys(s.files).some((f) => /shelf-new/.test(f)));
  });
  await check('on the server: a send that fails part-way changes nothing there', async () => {
    const s = fake({ '/tv/S/A.mkv': 'old A', '/tv/S/B.mkv': 'old B' }, 'B.mkv');
    await assert.rejects(rc.replaceOnServer(s, [{ local: 'C:/A.mkv', remote: '/tv/S/A.mkv' }, { local: 'C:/B.mkv', remote: '/tv/S/B.mkv' }], true), /connection lost/);
    assert.deepStrictEqual(s.files, { '/tv/S/A.mkv': 'old A', '/tv/S/B.mkv': 'old B' });
  });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(passed + ' recut checks passed');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
