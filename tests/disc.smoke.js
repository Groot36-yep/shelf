// End-to-end in the real window: a folder copied off a DVD ("C1_t00.mkv", "A3_t01.mkv"). Nothing is looked up by those names;
// Read Title Cards asks, reads the screen, finds the movie on TMDB (mocked) and puts the reel of trailers with it.
// Rename Now and Undo. Run with: node tests/disc.smoke.js   (DISC_DIR=a folder with C1_t00.mkv and reels: real videos instead)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT || 'playwright');

const ROOT = path.join(__dirname, '..');
const H = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const TITLE = 'Sesame Street: Kid\'s Guide to Life: Learning to Share';
const NAME = 'Sesame Street - Kid\'s Guide to Life - Learning to Share (1996)';
const REAL = process.env.DISC_DIR;

// Screens drawn in the window itself → a video that shows each for some seconds: [[lines, secs], …]
async function film(win, tmp, file, screens) {
  const list = [];
  for (const [i, [lines, secs]] of screens.entries()) {
    const url = await win.evaluate((ls) => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 480;
      const g = c.getContext('2d'); g.fillStyle = ls.length ? '#14306e' : '#101010'; g.fillRect(0, 0, 640, 480);
      g.fillStyle = '#ffe04a'; g.textAlign = 'center'; g.font = 'bold 54px Arial';
      ls.forEach((l, k) => g.fillText(l, 320, 170 + k * 90));
      return c.toDataURL('image/png');
    }, lines);
    const png = path.join(tmp, path.basename(file) + '-' + i + '.png');
    fs.writeFileSync(png, Buffer.from(url.split(',')[1], 'base64'));
    list.push(`file '${png.replace(/\\/g, '/')}'\nduration ${secs}`);
  }
  const txt = path.join(tmp, path.basename(file) + '.txt');
  fs.writeFileSync(txt, list.join('\n') + '\n');
  execFileSync(require('ffmpeg-static'), ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', txt, '-vf', 'fps=5,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', file]);
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-disc-'));
  const videos = REAL || path.join(tmp, 'Downloads', 'my dvd'), lib = path.join(tmp, 'Plex'), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-profile-'));
  if (!REAL) fs.mkdirSync(videos, { recursive: true });
  fs.mkdirSync(lib);
  const errors = [], asked = [];
  const app = await electron.launch({ executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + profile, ROOT] });
  await app.evaluate(({ dialog }, dirs) => {
    const q = [...dirs]; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [q.shift()] });
    global.__prompts = []; global.__answers = [false, true, true];
    global.__shelfConsent = async (o) => { global.__prompts.push(o.title + ' | ' + o.points.map((p) => p.text).join(' | ') + ' | ' + o.files.join(', ')); return global.__answers.shift(); };
  }, [videos, lib]);
  const win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const json = (route, body) => route.fulfill({ status: 200, headers: H, body: JSON.stringify(body) });
  await win.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'api.themoviedb.org') return u.protocol === 'app:' || u.protocol === 'blob:' || u.protocol === 'data:' ? route.continue() : route.abort();
    if (u.pathname.endsWith('/movie/45311')) return json(route, { id: 45311, title: TITLE, runtime: REAL ? 45 : 2 });
    if (/\/movie\/\d+$/.test(u.pathname)) return json(route, { id: 7, title: 'Learning to Share', runtime: 91 });
    const q = u.searchParams.get('query') || ''; asked.push(q);
    return json(route, { results: /learning to share/i.test(q) ? [{ id: 7, title: 'Learning to Share', release_date: '2003-01-01', popularity: 9 }, { id: 45311, title: TITLE, release_date: '1996-01-01', popularity: 1 }]
      : /open/i.test(q) ? [{ id: 8, title: 'Open', release_date: '2010-01-01', popularity: 5 }] : [] });
  });
  await win.waitForLoadState();
  if (!REAL) {
    await film(win, tmp, path.join(videos, 'C1_t00.mkv'), [[[], 6], [['SESAME STREET', 'Kids Guide to Life'], 5], [['Learning to Share'], 5], [[], 20], [['OPEN'], 3], [[], 81]]);
    const titles = ['Elmopalooza', 'CinderElmo', 'Dance Along', 'Big Bird Gets Lost', 'Telling the Truth', 'Wild Wild West'];
    await film(win, tmp, path.join(videos, 'A3_t01.mkv'), titles.flatMap((t) => [[['SESAME STREET', t], 3], [[], 12]]));
  }
  await win.click('#chooseFolder');
  const items = () => win.evaluate(() => window.Shelf.items().map((i) => ({ n: i.name, s: i.status, err: i.error, extra: !!i.extraOf, c: i.candidates[i.choice] ? i.candidates[i.choice].title : '' })));
  const settled = async () => { for (let i = 0; i < 600; i++) { const l = await items(); if (l.length && l.every((x) => !['pending', 'matching'].includes(x.s)) && await win.evaluate(() => !document.querySelector('#autoMode').disabled)) return l; await sleep(150); } throw new Error('never settled: ' + JSON.stringify(await items())); };
  let l = await settled();
  assert.ok(l.every((x) => x.s === 'nomatch' && /comes from the disc/.test(x.err)), JSON.stringify(l));
  assert.deepStrictEqual(asked, [], 'TMDB is never asked for “C1 t00”');
  await win.waitForSelector('#needs:not([hidden]) .needs-q', { timeout: 8000 }).catch(() => {});
  assert.match(await win.textContent('#needs'), /What’s on “.*_t\d\d\.mkv”\?.*Read Title Cards/s);
  console.log('  ✓ names from a disc aren’t looked up; the list offers to read the videos');

  await win.click('#autoMode'); await win.waitForSelector('#toast:not([hidden])');
  assert.match(await win.textContent('#toast'), /Cancelled/);
  l = await settled();
  assert.ok(l.every((x) => x.s === 'nomatch') && !asked.length, 'nothing happens after Cancel');
  console.log('  ✓ Cancel: nothing read, nothing asked');

  // Without a key first: Shelf says so, and nothing is read a second time once there is one.
  const t0 = Date.now();
  await win.click('#autoMode'); await sleep(500);
  l = await settled();
  console.log('  read in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s:', JSON.stringify(l));
  assert.match(l.find((x) => x.n === 'C1_t00.mkv').err, /TMDB key/);
  await win.click('#menuBtn'); await win.click('#mainMenu [data-open=settings]');
  await win.click('#setTabs [data-page=keys]'); await win.fill('#keyInput', 'test-key'); await win.dispatchEvent('#keyInput', 'change');
  await win.keyboard.press('Escape'); await sleep(800);
  l = await settled();
  const movie = l.find((x) => x.n === 'C1_t00.mkv'), reels = l.filter((x) => x !== movie);
  assert.strictEqual(movie.s, 'matched', JSON.stringify(l)); assert.strictEqual(movie.c, TITLE);
  assert.ok(reels.length && reels.every((x) => x.s === 'matched' && x.extra), JSON.stringify(l));
  const prompts = await app.evaluate(() => global.__prompts);
  assert.strictEqual(prompts.length, 2); assert.match(prompts[1], /sent to TMDB/);
  console.log('  ✓ the movie is found (asked TMDB for: ' + asked.join('; ') + ') and the trailers go with it');

  const trailers = await win.$('.row-item:has-text("Trailers, with")');
  await trailers.click(); await sleep(400);
  assert.match(await win.textContent('#inspIssue'), /reel of trailers.*It’s Not Trailers/s);
  assert.match(await win.textContent('#inspCrumbs'), /Learning to Share.*Trailers/s);
  if (process.env.SHOT) await win.screenshot({ path: process.env.SHOT });
  await win.click('#issueActions button'); await settled();
  assert.ok((await items()).some((x) => x.n !== 'C1_t00.mkv' && !x.extra), 'taken at your word');
  await win.keyboard.press('Escape'); await win.keyboard.press('Control+z'); await sleep(500);
  assert.ok((await items()).filter((x) => x.n !== 'C1_t00.mkv').every((x) => x.extra), 'Undo: trailers again');
  console.log('  ✓ “It’s Not Trailers” and Undo');

  if (REAL) await win.evaluate(() => document.querySelector('[data-mode=link]') && document.querySelector('[data-mode=link]').click());
  await win.click('#renameBtn'); await win.click('#pickLib'); await sleep(500);
  await win.click('#renameNow');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(lib, path.join(d, e.name)).split(path.sep).join('/')])).sort();
  for (let i = 0; i < 100 && !(await items()).every((x) => x.s === 'done'); i++) await sleep(200);
  const named = walk(lib);
  console.log('  library:', named);
  assert.deepStrictEqual(named, reels.length === 1 ? [`Movies/${NAME}/${NAME}.mkv`, `Movies/${NAME}/Trailers/Trailers.mkv`]
    : [`Movies/${NAME}/${NAME}.mkv`].concat(reels.map((_, i) => `Movies/${NAME}/Trailers/Trailers ${i + 1}.mkv`)));
  console.log('  ✓ Rename Now: the movie, and its trailers in its Trailers folder');
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(profile, { recursive: true, force: true });
  assert.deepStrictEqual(errors, []);
  console.log('Disc test passed');
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1); });
