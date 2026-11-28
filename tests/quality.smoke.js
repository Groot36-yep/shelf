// End-to-end in the real window: Check Video Quality. Two made-up 6-minute videos are picked: a clean one, and one with
// a channel logo in a corner the whole time and starved of bits. The clean one looks good; the other is poor, with the
// logo found where it is and boxed on a moment of the video.
// Run with: node tests/quality.smoke.js   (needs the "playwright" package)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT || 'playwright');

const ROOT = path.join(__dirname, '..');
const FF = require('ffmpeg-static');
const FONT = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find((f) => fs.existsSync(f));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-quality-ui-'));
  const clean = path.join(tmp, 'Clean.mkv'), logo = path.join(tmp, 'Logo.mkv');
  // A picture that changes all the time (scenes), so nothing but the logo stays put.
  const src = ['-f', 'lavfi', '-i', 'mandelbrot=s=640x360:r=12,hue=H=t*0.7', '-t', '360'];
  execFileSync(FF, ['-loglevel', 'error', '-y'].concat(src, ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', clean]));
  execFileSync(FF, ['-loglevel', 'error', '-y'].concat(src, ['-vf', `drawtext=text='TV9':${FONT ? 'fontfile=' + FONT + ':' : ''}fontsize=34:fontcolor=white@0.7:borderw=2:x=w-tw-24:y=24`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '35k', logo]));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-profile-'));
  const app = await electron.launch({ executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + profile, ROOT] });
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, [clean, logo]);
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForLoadState();

  await win.click('#menuBtn');
  await win.click('#qcBtn');
  await win.waitForSelector('#qcSheet[open]');
  assert.ok(await win.isHidden('#qcList'), 'nothing in the list: only Pick Videos…');
  await win.click('#qcPickBtn');
  await win.waitForSelector('.qc-row', { timeout: 300000 });
  const rows = await win.$$eval('.qc-row', (r) => r.map((x) => x.textContent));
  rows.forEach((t) => console.log('  ' + t));
  assert.strictEqual(rows.length, 2);
  // Worst first: the logo one is poor (starved of bits), with the logo in the top-right corner, boxed on a moment.
  assert.match(rows[0], /^Poor quality\s*Logo\.mkv/);
  assert.match(rows[0], /heavily compressed/);
  assert.match(rows[0], /stays on screen the whole time in the top-right corner/);
  assert.ok(await win.$('.qc-row img.qc-pic'), 'a moment of it shown');
  assert.match(rows[1], /^Looks good\s*Clean\.mkv/);
  assert.doesNotMatch(rows[1], /stays on screen/);
  assert.match(await win.textContent('#qcResults'), /2 checked: 1 look good, 0 worth a look, 1 poor\./);

  await win.click('#qcSheet button[value=cancel]');
  await sleep(300);
  assert.deepStrictEqual(errors, []);
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(profile, { recursive: true, force: true });
  console.log('quality smoke: ok');
})().catch((e) => { console.error(e); process.exit(1); });
