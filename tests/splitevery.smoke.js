// End-to-end: Settings → TV → "Split two-episode files too". A video of two neighbouring cartoons ("Pizza Delivery",
// S01E10, then "Home Sweet Pineapple", S01E11) stays one file by default (Plex can hold both); with the switch on,
// Read Title Cards splits it by itself, at the black, silent gap between them.
// Run with: xvfb-run -a node tests/splitevery.smoke.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT || 'playwright');
const ROOT = path.join(__dirname, '..');
const H = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const F = require('./fixtures/cartoons.json');
// (On Windows, a font of its own; ffmpeg wants the drive's colon escaped.)
const FONT = ['/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf'].find((f) => fs.existsSync(f)).replace(/^([A-Za-z]):/, '$1\\:');
const card = (t, title, bg) => `drawbox=enable='between(t,${t},${t + 4})':color=${bg}:t=fill,drawtext=enable='between(t,${t},${t + 4})':text='${title}':fontfile='${FONT}':fontsize=48:fontcolor=yellow:borderw=4:bordercolor=0x5a2d0c:x=(w-tw)/2:y=(h-th)/2`;
function fake(file, vf, af) {
  execFileSync(process.env.FFMPEG || require('ffmpeg-static'), ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=480x270:r=12:d=1320', '-f', 'lavfi', '-i', 'sine=f=440:r=16000:d=1320',
    '-vf', vf].concat(af ? ['-af', af] : [], ['-c:v', 'libx264', '-preset', 'veryfast', '-bf', '3', '-g', '48', '-c:a', 'aac', '-b:a', '48k', file]));
}
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-splitevery-'));
  const dir = path.join(tmp, 'Downloads', 'SpongeBob', 'Season 1'); fs.mkdirSync(dir, { recursive: true });
  fake(path.join(dir, 'SpongeBob.S01E05.mp4'), `drawbox=enable='between(t,659.0,660.6)':color=black:t=fill,${card(62, 'Pizza Delivery', '0x3d9be9')},${card(663, 'Home Sweet Pineapple', '0xe95b3d')}`, "volume=enable='between(t,659.0,660.6)':volume=0");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-profile-'));
  const exe = process.env.PACKAGED ? path.join(ROOT, 'dist/linux-unpacked/shelf') : require('electron');
  const app = await electron.launch({ executablePath: exe, args: ['--no-sandbox', '--user-data-dir=' + profile].concat(process.env.PACKAGED ? [] : [ROOT]) });
  await app.evaluate(({ dialog }, d) => { global.__prompts = []; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); global.__shelfConsent = async (o) => { global.__prompts.push(o.title); return true; }; }, path.join(tmp, 'Downloads'));
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
  const errors = []; win.on('pageerror', (e) => errors.push(String(e)));
  await win.route('**/*', (route) => {
    const u = route.request().url();
    if (u.includes('api.tvmaze.com/search')) return route.fulfill({ status: 200, headers: H, body: JSON.stringify([{ score: 1, show: { id: 713, name: 'SpongeBob SquarePants', premiered: '1999-05-01', weight: 99 } }]) });
    if (u.includes('api.tvmaze.com/shows/713/episodes')) return route.fulfill({ status: 200, headers: H, body: JSON.stringify(F.spongebob.map(([season, number, name, airdate, runtime]) => ({ season, number, name, airdate, runtime }))) });
    return route.continue();
  });
  await win.waitForLoadState();
  const item = () => win.evaluate(() => { const v = window.Shelf.items().find((i) => i.name === 'SpongeBob.S01E05.mp4'); return { split: v.split && v.split.pieces.map((p) => [Math.round(p.start), Math.round(p.end), p.entry.number]), ep: v.episode && [v.episode.number, v.episode.end || null, v.episode.how] }; });

  // The switch: off at first, under "Split files by themselves"; turned on here.
  await win.click('#menuBtn'); await win.click('#mainMenu [data-open=settings]'); await win.click('#setTabs [data-page=tv]');
  assert.ok(await win.isChecked('#optAutoSplit'), 'splitting by itself is on');
  assert.ok(!(await win.isChecked('#optSplitEvery')), 'two-episode files are kept whole by default');
  await win.check('#optSplitEvery');
  await win.keyboard.press('Escape'); await sleep(200);
  assert.strictEqual(await win.evaluate(() => localStorage.getItem('shelf.splitEvery')), 'true', 'remembered');

  await win.click('#chooseFolder');
  for (let i = 0; i < 60; i++) { await sleep(100); if (await win.evaluate(() => window.Shelf.items().length === 1 && window.Shelf.items().every((x) => !['pending', 'matching'].includes(x.status)))) break; }
  await win.evaluate(() => { const it = window.Shelf.items()[0]; document.querySelector('[data-id="' + it.id + '"]').click(); });
  await sleep(200);
  await win.click('#autoMode');
  for (let i = 0; i < 900; i++) { await sleep(200); if (await win.evaluate(() => window.Shelf.items().some((v) => v.split))) break; }
  await sleep(500);
  const s = await item();
  console.log('split:', JSON.stringify(s));
  assert.ok(s.split && s.split.length === 2, 'split into two files by itself');
  assert.ok(Math.abs(s.split[0][1] - 660) <= 2, 'at the black gap');
  assert.deepStrictEqual([s.split[0][2], s.split[1][2]], [10, 11]);
  assert.deepStrictEqual(errors, []);
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Split-every test passed');
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
