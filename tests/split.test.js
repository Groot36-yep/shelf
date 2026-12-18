// Where a video holding two cartoons is cut: at the second cartoon's title card, never at a pause inside the first.
// "To Love a Patty" cuts straight to the "Breath of Fresh Squidward" card (no black, no silence); the closest pause before
// the card was 27.5 s earlier, in the dialogue, and the split put those 27.5 s at the start of the next episode.
// Run with: node tests/split.test.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const split = require('../desktop/split.js');
const FF = require('ffmpeg-static');

let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log('  ✓ ' + name); }

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-split-'));
  // 130 s: a moving picture with sound (the first cartoon), a pause in its dialogue at 40-40.6 s, then a hard cut to a
  // purple title card at 67.5 s (4 s), then the second cartoon. Encoded the usual way (a keyframe at each new picture).
  const make = (name, extraVf) => {
    const f = path.join(tmp, name);
    execFileSync(FF, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=130',
      '-f', 'lavfi', '-i', "aevalsrc='if(between(t,40,40.6),0,0.3*sin(2*PI*440*t))':s=48000:d=130",
      '-vf', "drawbox=enable='between(t,67.5,71.5)':color=0x7030a0:t=fill" + (extraVf || ''),
      '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '64k', '-shortest', f]);
    return f;
  };
  const hard = make('hard.mkv');
  await check('a hard cut to the card: cut at the card\'s first frame, not at a pause half a minute earlier', async () => {
    const c = await split.cutBefore(hard, 69);
    assert.ok(Math.abs(c.at - 67.5) <= 0.1, JSON.stringify(c));
    assert.strictEqual(c.why, 'title card');
  });
  // The first cartoon fades to black for a second before the card: the cut is in the black (or at the card), never
  // before the first cartoon's last moments.
  const black = make('black.mkv', ",drawbox=enable='between(t,66.5,67.5)':color=black:t=fill");
  await check('a fade to black before the card: cut in the black', async () => {
    const c = await split.cutBefore(black, 69);
    assert.ok(c.at >= 66.45 && c.at <= 67.6, JSON.stringify(c));
  });
  // Planning a whole split: the pieces meet at the card.
  await check('planCuts: the second piece starts with its card', async () => {
    const plan = await split.planCuts(hard, [null, 69]);
    assert.strictEqual(plan.pieces.length, 2);
    assert.ok(Math.abs(plan.pieces[1].start - 67.5) <= 0.1, JSON.stringify(plan.pieces));
  });
  // Written: this video has no keyframe at the card (its encoder didn't start one there), so both pieces are made again
  // from exactly that frame. The second opens on the purple card; the first ends just before it, nothing of the card in it.
  await check('no keyframe at the card: the pieces are made again from exactly there', async () => {
    const plan = await split.planCuts(hard, [null, 69]);
    const one = path.join(tmp, 'one.mkv'), two = path.join(tmp, 'two.mkv');
    await split.writePiece(hard, plan.pieces[0].start, plan.pieces[0].end, one);
    await split.writePiece(hard, plan.pieces[1].start, plan.pieces[1].end, two);
    const rgb = (f, at) => { const b = execFileSync(FF, ['-v', 'error'].concat(at === 'end' ? ['-sseof', '-0.1'] : ['-ss', '0'], ['-i', f, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])); return [b[0], b[1], b[2]]; };
    const purple = (c) => Math.abs(c[0] - 0x70) < 30 && Math.abs(c[1] - 0x30) < 30 && Math.abs(c[2] - 0xa0) < 30;
    assert.ok(purple(rgb(two, 'start')), 'the second piece opens on its card: ' + rgb(two, 'start'));
    assert.ok(!purple(rgb(one, 'end')), 'the first piece has none of it: ' + rgb(one, 'end'));
    const len = (f) => Number(/Duration: (\d+):(\d+):([\d.]+)/.exec(require('child_process').spawnSync(FF, ['-i', f], { encoding: 'utf8' }).stderr).slice(1).reduce((t, x, i) => t + x * [3600, 60, 1][i], 0));
    assert.ok(Math.abs(len(one) - 67.5) < 0.2 && Math.abs(len(two) - 62.5) < 0.3, len(one) + ' + ' + len(two));
  });
  await check('paths containing % (e.g. 100% Wolf) split cleanly without breaking segment templates', async () => {
    const pctDir = path.join(tmp, '100% Wolf');
    fs.mkdirSync(pctDir, { recursive: true });
    // Video with keyframes every 2 s so writePiece uses the lossless segment muxer path.
    const kf = path.join(pctDir, 'src.mkv');
    execFileSync(FF, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=24:d=12',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-keyint_min', '48', '-sc_threshold', '0', kf]);
    const dest = path.join(pctDir, '100% Wolf - S01E01.mkv');
    await split.writePiece(kf, 0, 6, dest);
    assert.ok(fs.existsSync(dest), 'writePiece created file in % folder');
    const outDir = path.join(pctDir, 'out %s dir');
    fs.mkdirSync(outDir, { recursive: true });
    const pieces = await split.writePieces(kf, 12, [{ start: 0, end: 6 }, { start: 6, end: 12 }], outDir, 'mkv');
    assert.strictEqual(pieces.length, 2);
    assert.ok(pieces.every((p) => fs.existsSync(p)), 'writePieces created files in % folder');
  });
  await check('cutNear prefers a black break over a closer short silence pause', async () => {
    // `black` has a dialogue pause (silence) at 40..40.6 s (only 4.4 s from est=45) and a real black break at 66.5..67.5 s (22 s away).
    const c = await split.cutNear(black, 45);
    assert.strictEqual(c.why, 'black', 'picks real black break over closer silence: ' + JSON.stringify(c));
    assert.ok(c.at >= 66.4 && c.at <= 67.8, 'cut lands at the black break (~67.5 s), not the 40.6 s pause: ' + JSON.stringify(c));
  });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(passed + ' split checks passed');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
