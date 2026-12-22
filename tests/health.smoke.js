// End-to-end in the real window: Check Video Health and the check before Send to Plex, against a pretend Plex server
// (tests/fakeplex.js), so it runs on Windows too. Tools → Check Video Health finds the cut-off video among the ones on
// the server and sets it aside; a folder on this PC; then Send to Plex sends the good video, keeps the broken one back,
// says why, and sends it anyway only when asked.
// Run with: node tests/health.smoke.js   (needs the "playwright" package; SHOTS=dir saves screenshots)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const { _electron: electron } = require(process.env.PLAYWRIGHT || 'playwright');
const fake = require('./fakeplex');
const FF = require('ffmpeg-static');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SEASON = '/srv/disk1/TV/Show X/Season 01/';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-health-ui-')), profile = path.join(tmp, 'profile'), lib = path.join(tmp, 'Library');
  const season = path.join(lib, 'TV Shows', 'Show X', 'Season 02');
  fs.mkdirSync(season, { recursive: true }); fs.mkdirSync(profile);
  const src = path.join(tmp, 'src.mkv');
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=60', '-f', 'lavfi', '-i', 'sine=d=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-b:v', '3M', '-c:a', 'aac', src]);
  const good = fs.readFileSync(src), cut = good.subarray(0, Math.floor(good.length * 0.6));
  fs.writeFileSync(path.join(season, 'Show X - S02E01 - Good.mkv'), good); fs.writeFileSync(path.join(season, 'Show X - S02E02 - Broken.mkv'), cut);
  const srv = await fake.start({ keep: true, content: { [SEASON + 'Show X - S01E01.mkv']: good, [SEASON + 'Show X - S01E02.mkv']: cut, [SEASON + 'Show X - S01E03.mkv']: good } });
  for (const f of [...srv.files.keys()]) if (!f.startsWith(SEASON)) srv.files.delete(f);

  const errors = [];
  const app = await electron.launch({ executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'), args: ['--no-sandbox', '--user-data-dir=' + profile, ROOT] });
  await app.evaluate(({ app: a, safeStorage }, s) => {
    const fsm = process.mainModule.require('fs'), pm = process.mainModule.require('path'), dir = a.getPath('userData');
    fsm.writeFileSync(pm.join(dir, 'shelf-prefs.json'), JSON.stringify({ library: s.lib, server: { host: '127.0.0.1', port: s.port, user: 'me', fingerprint: s.fp, keyType: 'ED25519', auth: 'password', home: '/home/me',
      movies: '/mnt/media/Movies', tv: '/mnt/media/TV', options: { verify: false, scan: false }, libraries: [{ key: '2', kind: 'tv', title: 'TV Shows', folders: ['/mnt/media/TV'] }] } }));
    fsm.writeFileSync(pm.join(dir, 'server-pass.bin'), safeStorage.encryptString(s.pass));
    global.__asked = []; global.__shelfConsent = (r) => { global.__asked.push(r.title); return true; };
    global.__shelfHealthTest = { pick: [pm.join(s.lib, 'TV Shows')] };
  }, { port: srv.port, fp: srv.fp, pass: srv.pass, lib });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForLoadState();
  const shot = async (name) => { if (process.env.SHOTS) await win.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }); };
  const rows = () => win.$$eval('#hcList .hc-row', (r) => r.map((x) => x.querySelector('.hc-badge').textContent + ': ' + x.querySelector('.dp-name').textContent + ': ' + x.querySelector('.hc-why').textContent));
  const done = () => win.waitForSelector('#healthSheet[data-view=done]', { timeout: 60000 });
  await win.evaluate(() => window.ShelfSend.refresh());

  // ---- The Tools menu, then every video on the server ----
  await win.click('#toolsBtn');
  assert.deepStrictEqual(await win.$$eval('#toolsMenu .menu-title', (t) => t.filter((x) => x.offsetParent).map((x) => x.textContent)), ['Your videos', 'Your Plex server']);
  await shot('1-tools');
  await win.click('#healthBtn');
  await win.waitForSelector('#healthSheet[open]');
  assert.strictEqual(await win.getAttribute('#hcWhere [data-where=server]', 'aria-pressed'), 'true');
  await sleep(300); await shot('2-setup');
  await win.click('#hcGo'); await done();
  assert.strictEqual(await win.textContent('#hcTitle'), 'Some videos are broken');
  assert.strictEqual(await win.textContent('#hcLead'), '1 video is broken, of 3 checked.');
  let r = await rows();
  assert.strictEqual(r.length, 1); assert.match(r[0], /^Broken: Show X - S01E02\.mkv: Cut off: 40% of the file is missing/);
  await shot('3-server-results');
  // …set aside, so Plex no longer lists it.
  assert.ok(await win.isDisabled('#hcAside'), 'nothing is picked for you');
  await win.click('#hcList .hc-row');
  assert.strictEqual(await win.textContent('#hcAside'), 'Set Aside 1 File');
  await win.click('#hcAside');
  await win.waitForFunction(() => /Set aside 1 file/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
  assert.ok(srv.files.has(SEASON + 'Show X - S01E02.mkv.shelf-duplicate') && !srv.files.has(SEASON + 'Show X - S01E02.mkv'));
  console.log('  ✓ finds the cut-off video on the server, and sets it aside');

  // ---- A folder on this PC, every second ----
  await win.click('#hcAgain');
  await win.waitForSelector('#healthSheet[data-view=setup]');
  await win.click('#hcWhere [data-where=picked]'); await win.click('#hcFolder');
  await win.waitForFunction(() => /2 videos in TV Shows/.test(document.getElementById('hcPicked').textContent));
  await win.click('#hcHow [data-how=full]');
  await win.click('#hcGo'); await done();
  r = await rows();
  assert.strictEqual(r.length, 1); assert.match(r[0], /^Broken: Show X - S02E02 - Broken\.mkv: Cut off: 40%/);
  await win.click('#hcClose');
  console.log('  ✓ a folder on this PC, played in full');

  // ---- Send to Plex keeps the broken one back ----
  const sent = (n) => srv.files.has('/srv/disk1/TV/Show X/Season 02/' + n);
  await win.evaluate(() => { document.getElementById('sendBtn').click(); });
  await win.waitForSelector('#sendSheet[open]');
  await win.waitForFunction(() => /^Send 2 Files$/.test(document.getElementById('sdGo').textContent), null, { timeout: 15000 });
  await win.click('#sdGo');
  await win.waitForSelector('#sendHeld:not([hidden])', { timeout: 60000 });
  assert.match(await win.textContent('#sendDetail'), /1 sent · 1 looks broken, not sent/);
  assert.ok(sent('Show X - S02E01 - Good.mkv') && !sent('Show X - S02E02 - Broken.mkv'));
  await sleep(300); await shot('4-held');
  await win.click('#sendHeld');
  await win.waitForSelector('#healthSheet[open]');
  assert.strictEqual(await win.textContent('#hcTitle'), '1 video wasn’t sent');
  assert.match((await rows())[0], /Broken\.mkv: Cut off: 40%/);
  await sleep(300); await shot('5-why');
  await win.click('#hcSendAnyway');
  for (let i = 0; i < 300 && !sent('Show X - S02E02 - Broken.mkv'); i++) await sleep(100);
  assert.ok(sent('Show X - S02E02 - Broken.mkv'), 'sent once you say so');
  console.log('  ✓ Send to Plex sends the good one, keeps the broken one back, and sends it only when asked');

  assert.deepStrictEqual(await app.evaluate(() => global.__asked), ['Check the videos on your Plex server?']);
  assert.deepStrictEqual(errors, []);
  await app.close(); srv.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  console.log('health smoke: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
