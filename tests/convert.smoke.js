// End-to-end in the real window: Convert Videos. A one-minute video made far bigger than it needs to be (with
// sound and subtitles) is added in the Convert window; Shelf tries it and shows the three qualities (each with its
// size, score and a picture next to the original); "Very close" is converted next to the original, which comes
// out much smaller, as long, with its sound and subtitles, in HEVC. The original is never changed.
// Uses the NVIDIA card's encoder when there is one, the processor otherwise.
// Run with: node tests/convert.smoke.js   (needs the "playwright" package; SHOTS=dir saves screenshots)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT || 'playwright');

const ROOT = path.join(__dirname, '..');
const FF = require('ffmpeg-static');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const describe = (f) => spawnSync(FF, ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr;
const SHOTS = process.env.SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-convert-ui-'));
  const video = path.join(tmp, 'Home Movie.mkv'), srt = path.join(tmp, 'subs.srt');
  fs.writeFileSync(srt, '1\n00:00:01,000 --> 00:00:04,000\nHello there\n\n2\n00:00:30,000 --> 00:00:33,000\nStill here\n');
  // A moving test picture with fine detail, kept almost losslessly (CRF 8), so there is plenty to save.
  execFileSync(FF, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=60', '-f', 'lavfi', '-i', 'sine=f=440:d=60', '-i', srt,
    '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-c:s', 'srt',
    '-metadata:s:s:0', 'language=eng', video]);
  const before = fs.statSync(video).size;

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-profile-'));
  const app = await electron.launch({ executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + profile, ROOT] });
  // The system dialog: the video to convert. A folder stands in for the Recycle Bin.
  const trash = path.join(tmp, 'Recycle Bin');
  fs.mkdirSync(trash);
  await app.evaluate(({ dialog }, o) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [o.pick] });
    global.__shelfConvertTest = { trashDir: o.trash };
  }, { pick: video, trash });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForLoadState();
  await win.setViewportSize({ width: 1400, height: 900 }).catch(() => {});

  // ⚙ → Convert Videos… → Add Videos…
  await win.click('#toolsBtn');
  await win.click('#convertBtn');
  await win.waitForSelector('#vcSheet[open]');
  await win.click('#vcAdd');
  await win.waitForSelector('.vc-file');
  assert.match(await win.textContent('.vc-file-name'), /Home Movie\.mkv/);
  await win.waitForFunction(() => /H\.264 · 640×360/.test(document.querySelector('.vc-file-info').textContent), null, { timeout: 30000 });
  await win.waitForFunction(() => /does the work/.test(document.getElementById('vcLead').textContent));
  const lead = await win.textContent('#vcLead');
  console.log('  ' + lead);

  // The three qualities, each with a size, a score and words; a picture next to the original.
  await win.waitForSelector('.vc-level', { timeout: 240000 });
  const levels = await win.$$eval('.vc-level', (l) => l.map((x) => x.textContent));
  console.log('  ' + levels.join('\n  '));
  assert.strictEqual(levels.length, 3);
  assert.match(levels[0], /^Looks the same/);
  levels.forEach((t) => assert.match(t, /\d+(\.\d)? MB/) && assert.match(t, /Score \d\d\.\d/));
  assert.match(await win.getAttribute('.vc-level.is-on', 'aria-checked'), /true/);
  assert.match(await win.textContent('.vc-level.is-on'), /^Very close/);
  assert.match(await win.textContent('.vc-level.is-on'), /\d+% smaller/);
  await win.waitForFunction(() => { const a = document.getElementById('vcPicOrig'), b = document.getElementById('vcPicMade'); return a.complete && a.naturalWidth > 0 && b.complete && b.naturalWidth > 0 && !document.getElementById('vcLook').hidden; });
  assert.match(await win.textContent('#vcStatus'), /Converting takes about/);
  // Dragging the line moves it; a click looks closer, another goes back.
  const box = await (await win.$('#vcPic')).boundingBox();
  await win.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await win.mouse.down(); await win.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2, { steps: 5 }); await win.mouse.up();
  assert.match(await win.getAttribute('#vcHandle', 'style'), /left: 2[45](\.\d+)?%/);
  await win.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4);
  assert.ok(await win.$('#vcPic.zoomed'));
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await win.screenshot({ path: path.join(SHOTS, 'convert-look.png') }); }
  await win.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4);
  assert.ok(!(await win.$('#vcPic.zoomed')));
  // Switching quality changes the picture's label at once (nothing more to work out).
  await win.click('.vc-level >> nth=0');
  assert.match(await win.textContent('#vcPicTag'), /^Looks the same · \d\d\.\d/);
  await win.click('.vc-level >> nth=1');

  // Convert.
  await win.click('#vcGo');
  await win.waitForSelector('.vc-file.done, .vc-file.error, .vc-file.skipped', { timeout: 300000 });
  const note = await win.textContent('.vc-file-info');
  console.log('  ' + note);
  assert.ok(await win.$('.vc-file.done'), note);
  assert.match(note, /MB → .* MB \(\d+% smaller\)/);
  assert.match(await win.textContent('#vcTotal'), /^1 video converted, .* saved\.$/);
  if (SHOTS) await win.screenshot({ path: path.join(SHOTS, 'convert-done.png') });

  // The new file: next to the original, smaller, as long, HEVC, with its sound and subtitles. The original untouched.
  const out = path.join(tmp, 'Home Movie (HEVC).mkv');
  assert.ok(fs.existsSync(out), 'the new file is next to the original');
  const d = describe(out);
  assert.match(d, /Video: hevc/);
  assert.match(d, /Audio: aac/);
  assert.match(d, /Subtitle: subrip/);
  assert.match(d, /Duration: 00:01:00/);
  assert.ok(fs.statSync(out).size < before * 0.6, 'much smaller: ' + fs.statSync(out).size + ' from ' + before);
  assert.strictEqual(fs.statSync(video).size, before);
  assert.deepStrictEqual(fs.readdirSync(tmp).filter((f) => /shelf-converting/.test(f)), [], 'no temporary file left');

  // Again, as .mp4 in place of the original: the original goes to the Recycle Bin (a folder here) once the new one
  // is checked, and the new one takes its name.
  await win.click('#vcClose');
  await sleep(300);
  await win.click('#toolsBtn');
  await win.click('#convertBtn');
  await win.click('#vcAdd');
  await win.waitForSelector('.vc-level', { timeout: 240000 });
  await win.click('#vcContainer [data-v="mp4"]');
  await win.selectOption('#vcWhere', 'replace');
  await win.click('#vcGo');
  await win.waitForSelector('.vc-file.done, .vc-file.error, .vc-file.skipped', { timeout: 300000 });
  const note2 = await win.textContent('.vc-file-info');
  console.log('  ' + note2);
  assert.match(note2, /The original is in the Recycle Bin\./);
  const replaced = path.join(tmp, 'Home Movie.mp4');
  assert.ok(fs.existsSync(replaced) && !fs.existsSync(video), 'the new .mp4 has the original’s name; the original is gone');
  assert.ok(fs.existsSync(path.join(trash, 'Home Movie.mkv')), 'the original is in the Recycle Bin');
  const d2 = describe(replaced);
  assert.match(d2, /Video: hevc .*hvc1/);
  assert.match(d2, /Subtitle: mov_text/);

  // Closing tidies up the samples.
  await win.click('#vcClose');
  await sleep(500);
  assert.deepStrictEqual(errors, []);
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(profile, { recursive: true, force: true });
  console.log('convert smoke: ok');
})().catch((e) => { console.error(e); process.exit(1); });
