// End-to-end in the real window: Fix Episodes Cut Too Early. A video was split the old way, at a pause 27 s before the
// second episode's title card, so the end of "Alpha" plays at the start of "Bravo". ⚙ → Fix Episodes Cut Too Early…
// finds it (from Shelf's rename history), and Fix puts it right: Alpha ends where it should, Bravo starts on its card,
// nothing re-encoded, the old files in the Recycle Bin (a folder here).
// Run with: node tests/recut.smoke.js   (needs the "playwright" package)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT || 'playwright');

const ROOT = path.join(__dirname, '..');
const FF = require('ffmpeg-static');
const FONT = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find((f) => fs.existsSync(f));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const videoLen = (f) => { const m = [...spawnSync(FF, ['-i', f, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop(); return +m[1] * 3600 + +m[2] * 60 + +m[3]; };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-recut-ui-'));
  const lib = path.join(tmp, 'Library'), season = path.join(lib, 'TV Shows', 'Show (2001)', 'Season 01');
  fs.mkdirSync(season, { recursive: true });
  // The original: "Alpha" until 67.5 s, then a hard cut to "Bravo"'s title card (4 s), then Bravo. A pause in Alpha's
  // sound at 40-40.6 s. Keyframes every 2 s and at the card, as a release has them.
  const src = path.join(tmp, 'Show S01E01-E02.mkv');
  const text = (t) => `drawtext=enable='between(t,67.5,71.5)':text='${t}':${FONT ? 'fontfile=' + FONT + ':' : ''}fontsize=56:fontcolor=yellow:borderw=4:bordercolor=0x5a2d0c:x=(w-tw)/2:y=(h-th)/2`;
  execFileSync(FF, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=480x270:r=24:d=140', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,40,40.6),0,0.2*sin(2*PI*440*t))':s=48000:d=140",
    '-vf', "drawbox=enable='between(t,67.5,71.5)':color=0x3d9be9:t=fill," + text('Bravo'), '-c:v', 'libx264', '-preset', 'veryfast', '-force_key_frames', 'expr:gte(t,n_forced*2)+eq(t,67.5)',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', src]);
  // Split the old way: at the pause (40.6 s), so Bravo's piece starts 27 s before its card.
  const alpha = path.join(season, 'Show (2001) - S01E01 - Alpha.mkv'), bravo = path.join(season, 'Show (2001) - S01E02 - Bravo.mkv');
  execFileSync(FF, ['-loglevel', 'error', '-y', '-i', src, '-map', '0', '-c', 'copy', '-f', 'segment', '-segment_format', 'matroska', '-reset_timestamps', '1', '-segment_times', '40.5', path.join(tmp, 'p%d.mkv')]);
  fs.renameSync(path.join(tmp, 'p0.mkv'), alpha); fs.renameSync(path.join(tmp, 'p1.mkv'), bravo);
  const lenA = videoLen(alpha), lenB = videoLen(bravo);
  assert.ok(lenA < 45 && lenB > 95, 'set up badly cut: ' + lenA + ' + ' + lenB);

  // Shelf's rename history says it split them.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-profile-'));
  fs.mkdirSync(path.join(profile, 'history'));
  fs.writeFileSync(path.join(profile, 'history', '1700000000000-1.json'), JSON.stringify({ when: '2026-11-27T00:00:00Z', mode: 'copy', library: lib,
    done: [{ from: src, to: alpha, split: true, size: fs.statSync(alpha).size }, { from: src, to: bravo, split: true, size: fs.statSync(bravo).size }] }));
  fs.writeFileSync(path.join(profile, 'shelf-prefs.json'), JSON.stringify({ library: lib }));
  const bin = path.join(tmp, 'Recycle Bin'); fs.mkdirSync(bin);

  const app = await electron.launch({ executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + profile, ROOT] });
  await app.evaluate((x, o) => { global.__shelfRecutTest = { trashDir: o.bin }; }, { bin });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForLoadState();

  // ⚙ → Fix Episodes Cut Too Early…: the pair, with how much of Alpha plays in Bravo.
  await win.click('#toolsBtn');
  await win.click('#recutBtn');
  await win.waitForSelector('#recutSheet[open]', { timeout: 240000 });
  const lead = await win.textContent('#rcLead');
  console.log('  ' + lead);
  assert.match(lead, /^Of the 1 episode Shelf split, 1 has the end of one episode playing at the start of the next.$/);
  const row = await win.textContent('#rcList .dp-file');
  console.log('  ' + row);
  assert.match(row, /S01E01 - Alpha → S01E02 - Bravo/);
  const moved = +/The last ([\d.]+) s/.exec(row)[1];
  assert.ok(Math.abs(moved - 27) <= 1.5, 'about 27 s: ' + moved);
  assert.match(await win.textContent('#rcGo'), /^Fix 1 Pair$/);

  // Fix: Alpha ends at the card, Bravo starts on it; the old files in the bin; nothing left over.
  await win.click('#rcGo');
  for (let i = 0; i < 600; i++) { await sleep(200); if (/Put 1 pair right/.test(await win.textContent('#toast').catch(() => ''))) break; }
  const note = await win.textContent('#toast');
  console.log('  ' + note);
  assert.match(note, /Put 1 pair right/);
  const a2 = videoLen(alpha), b2 = videoLen(bravo);
  console.log('  Alpha ' + lenA.toFixed(2) + ' → ' + a2.toFixed(2) + ' s, Bravo ' + lenB.toFixed(2) + ' → ' + b2.toFixed(2) + ' s');
  assert.ok(Math.abs(a2 - 67.5) <= 0.5, 'Alpha ends where Bravo\'s card starts');
  assert.ok(Math.abs(a2 + b2 - (lenA + lenB)) <= 0.5, 'nothing lost or doubled');
  const first = execFileSync(FF, ['-v', 'error', '-i', bravo, '-frames:v', '1', '-vf', 'crop=40:40:0:0,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.ok(Math.abs(first[0] - 0x3d) < 30 && Math.abs(first[1] - 0x9b) < 30 && Math.abs(first[2] - 0xe9) < 30, 'Bravo opens on its card: ' + [...first]);
  assert.deepStrictEqual(fs.readdirSync(bin).sort(), ['Show (2001) - S01E01 - Alpha.mkv', 'Show (2001) - S01E02 - Bravo.mkv']);
  assert.deepStrictEqual(fs.readdirSync(season).filter((f) => /shelf-recut/.test(f)), [], 'no temporary files left');

  // Again: nothing left to fix.
  await win.click('#recutSheet button[value=cancel]').catch(() => {});
  await sleep(300);
  await win.click('#toolsBtn');
  await win.click('#recutBtn');
  await win.waitForSelector('#recutSheet[open]', { timeout: 240000 });
  assert.match(await win.textContent('#rcLead'), /^The episode Shelf split starts on its title card\. Nothing to fix\.$/);
  assert.ok(await win.isHidden('#rcGo'));

  assert.deepStrictEqual(errors, []);
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(profile, { recursive: true, force: true });
  console.log('recut smoke: ok');
})().catch((e) => { console.error(e); process.exit(1); });
