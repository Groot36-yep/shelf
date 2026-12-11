// End-to-end in the real window: Rename Now making a video smaller. An episode much bigger than it needs to be is
// added; Rename Now offers "Make 1 video smaller"; switched on, its choices show (quality, format, size, file type);
// picked H.264, 360p, MP4, the renamed copy is exactly that, smaller, as long, with its sound; the details say how
// much smaller; your original is untouched; Undo removes the copy.
// Run with: node tests/smaller.smoke.js   (needs the "playwright" package; SHOT=file.png saves a screenshot)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT || 'playwright');
const V = require('../desktop/videoconvert');

const ROOT = path.join(__dirname, '..');
const H = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FF = require('ffmpeg-static');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-smaller-ui-'));
  const dl = path.join(tmp, 'Downloads'), lib = path.join(tmp, 'Library');
  [dl, lib].forEach((d) => fs.mkdirSync(d));
  // 40 s of moving picture saved far bigger than it needs to be (an .avi, so it also becomes .mkv).
  const video = path.join(dl, 'Bonanza.S01E01.avi');
  execFileSync(FF, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=854x480:r=24:d=40', '-f', 'lavfi', '-i', 'sine=f=330:d=40',
    '-c:v', 'mpeg4', '-q:v', '2', '-c:a', 'mp3', '-b:a', '128k', video]);
  const before = fs.statSync(video).size;

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-profile-'));
  const app = await electron.launch({ executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + profile, ROOT] });
  await app.evaluate(({ dialog }, picks) => { const q = [...picks]; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [q.shift()] }); }, [dl, lib]);
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.route('**/*', (route) => {
    const u = route.request().url();
    if (u.includes('api.tvmaze.com/search')) return route.fulfill({ status: 200, headers: H, body: JSON.stringify([{ score: 1, show: { id: 1, name: 'Bonanza', premiered: '1959-09-12' } }]) });
    if (u.includes('api.tvmaze.com')) return route.fulfill({ status: 200, headers: H, body: JSON.stringify([{ season: 1, number: 1, name: 'A Rose for Lotta' }]) });
    return route.continue();
  });
  await win.waitForLoadState();
  await win.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
  await win.click('#chooseFolder');
  const item = () => win.evaluate(() => { const v = window.Shelf.items()[0]; return v && { status: v.status, error: v.error || '' }; });
  for (let i = 0; i < 100; i++) { const it = await item(); if (it && !['pending', 'matching'].includes(it.status)) break; await sleep(150); }

  // Rename Now, as a copy: the switch is offered (off until you switch it on), named for the quality in Settings.
  await win.click('#renameBtn');
  await win.click('#renameSheet [data-mode=copy]');
  await win.click('#pickLib'); await sleep(300);
  assert.ok(await win.isVisible('#renameSmallerRow'), 'offered');
  assert.strictEqual(await win.isChecked('#renameSmaller'), false, 'off until you switch it on');
  assert.match(await win.textContent('#renameSmallerLabel'), /^Make 1 video smaller$/);
  assert.ok(!(await win.isVisible('#renameSmallerOpts')), 'its choices show only once it’s on');
  assert.match(await win.textContent('#renameSmallerHelp'), /kept only if it comes out smaller.*Your originals stay as they are/);
  // Hard Link can't make a new file, so it isn't offered there.
  await win.click('#renameSheet [data-mode=link]'); await sleep(200);
  assert.ok(!(await win.isVisible('#renameSmallerRow')), 'not with Hard Link');
  await win.click('#renameSheet [data-mode=copy]'); await sleep(200);
  await win.click('#renameSmallerRow');
  assert.strictEqual(await win.isChecked('#renameSmaller'), true);
  assert.ok(await win.isVisible('#renameSmallerOpts'), 'its choices show');
  assert.deepStrictEqual(await win.$$eval('#renameSmallerOpts select', (s) => s.map((x) => x.value)), ['close', 'hevc', '0', ''], 'Very close, HEVC, as it is, MKV');
  const enc = await V.encoders();
  assert.strictEqual(await win.$eval('#smCodec option[value=av1]', (o) => o.disabled), !enc.av1, 'AV1 only on a card that can make it');
  await win.selectOption('#smCodec', 'h264');
  await win.selectOption('#smHeight', '360');
  await win.selectOption('#smContainer', 'mp4');
  assert.match(await win.textContent('#smNote'), /H\.264 plays everywhere.*Only videos bigger than 360p/);
  assert.match(await win.textContent('#smNote'), enc.h264 ? /^Made on your graphics card/ : /^No graphics card here can make this/, 'says where it’s made');
  if (process.env.SHOT) await win.screenshot({ path: process.env.SHOT });
  console.log('  ✓ Rename Now offers to make the video smaller (not with Hard Link), with its choices');

  const labels = new Set();
  await win.click('#renameNow');
  const out = path.join(lib, 'TV Shows', 'Bonanza', 'Season 01', 'Bonanza - S01E01 - A Rose for Lotta.mp4');
  for (let i = 0; i < 1200 && (await item()).status !== 'done'; i++) { labels.add(await win.textContent('#renameNow').catch(() => '')); await sleep(100); }
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  assert.ok(fs.existsSync(out), 'renamed: ' + walk(lib).join(' | '));
  assert.deepStrictEqual(walk(lib), [out], 'nothing temporary left');
  assert.ok([...labels].some((l) => /^Making 1 of 1 smaller: \d+%…$/.test(l)), 'progress shown: ' + [...labels].join(' | '));
  const got = await V.info(out);
  const after = fs.statSync(out).size;
  assert.ok(got.codec === 'h264' && got.height === 360 && got.width === 640 && Math.abs(got.duration - 40) < 1 && got.audio === 1, JSON.stringify(got));
  assert.ok(after < before, after + ' < ' + before);
  assert.strictEqual(fs.statSync(video).size, before, 'your original untouched');
  assert.match((await item()).error, /^Made smaller: .+ → .+ \(\d+% less\)\.$/);
  console.log('  ✓ Rename Now (Copy): an H.264 360p MP4 copy, ' + Math.round((1 - after / before) * 100) + '% smaller, as long, with its sound; the original as it was');

  await win.click('#undoBar');
  for (let i = 0; i < 50 && fs.existsSync(out); i++) await sleep(150);
  assert.ok(!fs.existsSync(out) && fs.existsSync(video), 'Undo removed the copy');
  console.log('  ✓ Undo removed the copy');

  assert.deepStrictEqual(errors, [], 'no errors in the window');
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Make smaller window test passed');
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
