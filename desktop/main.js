/*
 * Shelf desktop — main process.
 * Privacy & security: no telemetry, no automatic update checks (only when you click Check for Updates),
 * no spellcheck downloads,
 * no permissions (camera, mic, location, notifications...), no navigation away from the app,
 * and the window can only ask for the few file actions defined below.
 */
'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, session, safeStorage, Menu, nativeTheme, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const fileops = require('./fileops');
const appicon = require('./appicon');
const probe = require('./probe');
const { protocolArgs } = require('./ffproto');
const P = require('../app/js/parser.js');
// Title-card reading (and its text readers) is loaded the first time you use it.
let scanLoaded = null;
function scanner() { return scanLoaded || (scanLoaded = require('./scan')); }

const APP_ROOT = path.join(__dirname, '..', 'app');
const ORIGIN = 'app://shelf';
const SERVED = new Set(['index.html', 'consent.html', 'css', 'js', 'assets']); // the only things Shelf's windows can load

// A tiny local log of startup steps and errors (never file names or keys), so a launch that
// fails can be diagnosed: %APPDATA%\Shelf\startup.log. It is overwritten on every launch.
let logLines = [];
function log(msg) {
  logLines.push(new Date().toISOString() + ' ' + msg);
  try {
    const p = path.join(app.getPath('userData'), 'startup.log');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, logLines.slice(-200).join('\r\n') + '\r\n');
  } catch (e) { /* logging must never stop the app */ }
}
require('./note.js').to(log);
let started = false; // after the window is up, problems are logged, not shown as "couldn't start"
function fatal(where, err) {
  const text = (err && (err.stack || err.message)) || String(err);
  log('ERROR ' + where + ': ' + text);
  if (started) return;
  try {
    dialog.showErrorBox('Shelf couldn’t start', 'Something went wrong while opening Shelf (' + where + ').\n\n' +
      String((err && err.message) || err).slice(0, 400) + '\n\nDetails were saved to:\n' + path.join(app.getPath('userData'), 'startup.log'));
  } catch (e) { /* ignore */ }
}
process.on('uncaughtException', (e) => fatal('main', e));
process.on('unhandledRejection', (e) => fatal('main', e));
log('Starting Shelf ' + app.getVersion() + ' on ' + process.platform + ' ' + process.getSystemVersion() + ' (Electron ' + process.versions.electron + ')');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false } },
  // The split window's player: plays only the one video you opened it for (by a random token).
  { scheme: 'shelf-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: false } }
]);

// Only one copy of Shelf at a time. A second launch brings the first window to the front.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { log('Another copy is already running; asking it to come to the front.'); app.exit(0); }

let win = null;
const mediaTokens = new Map(); // token → video path, only while its split window is open
const allowedSources = new Set(); // files the user picked; nothing else can be touched
const prefsPath = () => path.join(app.getPath('userData'), 'shelf-prefs.json');
// Undo history: one record per Rename Now, newest last; Undo puts back the newest, then the one before.
// (Shelf 2.1 and earlier kept only last-rename.json; it's read as the oldest record.)
const HISTORY_MAX = 50;
const legacyJournal = () => path.join(app.getPath('userData'), 'last-rename.json');
const historyDir = () => path.join(app.getPath('userData'), 'history');
function historyFiles() {
  let names = [];
  try { names = fs.readdirSync(historyDir()).filter((n) => /^\d{13}-\d{1,6}\.json$/.test(n)).sort(); } catch (e) { /* none yet */ }
  const files = names.map((n) => path.join(historyDir(), n));
  return fs.existsSync(legacyJournal()) ? [legacyJournal()].concat(files) : files;
}
let batchSeq = 0;
function newJournalPath() {
  fs.mkdirSync(historyDir(), { recursive: true });
  const old = historyFiles();
  old.slice(0, Math.max(0, old.length - (HISTORY_MAX - 1))).forEach((f) => { fs.rmSync(f, { force: true }); fs.rmSync(f + '.plan', { force: true }); fs.rmSync(f + '.covers', { recursive: true, force: true }); });
  return path.join(historyDir(), Date.now() + '-' + (++batchSeq % 1e6) + '.json');
}
async function newestUndoable() {
  const files = historyFiles();
  for (let i = files.length - 1; i >= 0; i--) {
    const j = await fileops.readJournal(files[i]);
    if (j && j.done && j.done.length) return files[i];
    fs.rmSync(files[i], { force: true }); // empty or unreadable: nothing to put back
  }
  return null;
}
// Each key lives in its own encrypted file. Only these names exist.
const SECRETS = { tmdb: 'tmdb-key.bin', tvdb: 'tvdb-key.bin', tvdbPin: 'tvdb-pin.bin', acoustid: 'acoustid-key.bin' };
const secretPath = (name) => path.join(app.getPath('userData'), SECRETS[name] || SECRETS.tmdb);

function readPrefs() { try { return JSON.parse(fs.readFileSync(prefsPath(), 'utf8')); } catch (e) { return {}; } }
function writePrefs(p) { fs.mkdirSync(path.dirname(prefsPath()), { recursive: true }); fs.writeFileSync(prefsPath(), JSON.stringify(p)); }
// What reading title cards taught Shelf about each show (when its cards come, whether it has any), kept between scans:
// the next folder of a show starts already knowing it, and it keeps getting better the more of the show is read.
// Only timings, counts and the show's usual words (said, and on screen), by the show's name; at most the 200 shows read last.
const learnedPath = () => path.join(app.getPath('userData'), 'learned-cards.json');
function readLearned() { try { const j = JSON.parse(fs.readFileSync(learnedPath(), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
function writeLearned(all) {
  const keep = Object.keys(all).sort((a, b) => (all[b].at || 0) - (all[a].at || 0)).slice(0, 200);
  const tmp = learnedPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(keep.map((k) => [k, all[k]]))));
  fs.renameSync(tmp, learnedPath());
}
// The app icon styles (see appicon.js). Shortcuts are changed only for installed Shelf (or a test's own).
function shortcutsOk() {
  if (process.platform !== 'win32') return false;
  if (!app.isPackaged) return !!(global.__shelfShortcutLinks);
  return !process.env.PORTABLE_EXECUTABLE_DIR;
}
let appIconsMade = null;
function appIcons() {
  return appIconsMade || (appIconsMade = appicon.create({
    shell, nativeImage, dir: app.getPath('userData'), exe: () => process.execPath, canShortcuts: shortcutsOk,
    links: () => (!app.isPackaged && global.__shelfShortcutLinks) || appicon.shortcutPaths(app)
  }));
}

// The look you chose (Studio or Living Room), remembered so the window opens in it.
let theme = 'studio';
try { theme = readPrefs().theme === 'seventies' ? 'seventies' : 'studio'; } catch (e) { /* default */ }
// On Windows the minimise / maximise / close buttons sit inside Shelf's own toolbar.
function overlayColors() {
  const dark = nativeTheme.shouldUseDarkColors;
  // Living Room: the buttons sit on the chocolate top bar.
  if (theme === 'seventies') return { color: '#2E1B11', symbolColor: '#F3E2BE', height: 52 };
  return dark ? { color: '#00000000', symbolColor: '#EAF0F4', height: 52 } : { color: '#00000000', symbolColor: '#151C22', height: 52 }; // (see-through: the picked poster's colour runs behind them)
}
// The window's own buttons take the colour of whatever is under them (sent by the page).
let barColor = null;
function overlayNow() { return Object.assign(overlayColors(), barColor || {}); }
function windowColor() {
  const dark = nativeTheme.shouldUseDarkColors;
  return theme === 'seventies' ? (dark ? '#17100B' : '#E8DCC6') : (dark ? '#1A2027' : '#D3DBE1');
}

function createWindow() {
  const isWin = process.platform === 'win32';
  win = new BrowserWindow({
    ...(isWin ? { titleBarStyle: 'hidden', titleBarOverlay: overlayColors() } : {}),
    width: 1320,
    height: 840,
    minWidth: 760,
    minHeight: 560,
    title: 'Shelf',
    backgroundColor: windowColor(),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  });
  // Show the window as soon as it's painted — and no matter what after 4 seconds,
  // so Shelf can never be running invisibly.
  const reveal = (why) => {
    if (win && !win.isDestroyed() && !win.isVisible()) { log('Showing window (' + why + ')'); win.show(); win.focus(); }
  };
  win.once('ready-to-show', () => reveal('ready'));
  setTimeout(() => reveal('timeout'), 4000);
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (isMain) { log('Page failed to load: ' + code + ' ' + desc); reveal('load failed'); }
  });
  // A crashed window is reloaded, but at most twice a minute: a window that crashes as it opens
  // gets an error message instead of a reload loop.
  const crashes = [];
  win.webContents.on('render-process-gone', (e, d) => {
    log('Window process stopped: ' + d.reason + ' (' + d.exitCode + ')');
    if (d.reason === 'clean-exit' || !win || win.isDestroyed()) return;
    const now = Date.now();
    while (crashes.length && now - crashes[0] > 60000) crashes.shift();
    crashes.push(now);
    if (crashes.length <= 2) { win.reload(); return; }
    dialog.showErrorBox('Shelf stopped working', 'Shelf’s window stopped (' + d.reason + ') several times in a row.\n\nDetails were saved to:\n' + path.join(app.getPath('userData'), 'startup.log'));
    app.quit();
  });
  win.webContents.on('did-finish-load', () => log('Page loaded'));
  if (isWin) nativeTheme.on('updated', () => { if (win && !win.isDestroyed()) win.setTitleBarOverlay(overlayNow()); });
  win.loadURL(ORIGIN + '/index.html').catch((e) => log('loadURL: ' + e.message));
  // The icon style you chose (Settings → Look): on the window, and on the shortcuts again in case an update reset them.
  try { const used = readPrefs().appIconUsed; if (used) appIcons().apply(used, win); } catch (e) { log('App icon: ' + e.message); }

  // Never navigate away; open approved web links in the normal browser instead.
  const OK_LINKS = /^https:\/\/(www\.)?(themoviedb\.org|tvmaze\.com|thetvdb\.com|creativecommons\.org|github\.com|support\.plex\.tv|musicbrainz\.org|acoustid\.org)\//;
  // (The About screen's "Check for Updates" opens the GitHub releases page here, in your browser.)
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/')) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (OK_LINKS.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function fromApp(event) {
  const url = (event.senderFrame && event.senderFrame.url) || '';
  return url.startsWith(ORIGIN + '/');
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    // Only the main window may ask (not the permission window, not anything else).
    if (!fromApp(event) || !win || win.isDestroyed() || event.sender !== win.webContents) throw new Error('Not allowed');
    return fn(...args);
  });
}

// ---- Asking you first: Shelf's own permission window ----
// It's a separate small window run by the app, not part of the main window: its answer is only
// accepted from it, so nothing in the main window can say yes for you. Tests can stand in for
// your click with global.__shelfConsent (only reachable from inside the app process).
const CONSENT_W = 460;
function askConsent(req) {
  req = Object.assign({}, req, { theme });
  if (!app.isPackaged && typeof global.__shelfConsent === 'function') return Promise.resolve(global.__shelfConsent(req)).then((r) => r === true);
  return new Promise((resolve) => {
    const parent = win && !win.isDestroyed() ? win : null;
    const dark = nativeTheme.shouldUseDarkColors;
    const cw = new BrowserWindow({
      parent, modal: !!parent, show: false, frame: false, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, width: CONSENT_W, height: 260, title: 'Shelf',
      backgroundColor: theme === 'seventies' ? (dark ? '#261A13' : '#FBF5EA') : (dark ? '#262E36' : '#FBFCFD'), roundedCorners: true,
      webPreferences: { preload: path.join(__dirname, 'consent-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: false }
    });
    let done = false;
    const mine = (e) => !cw.isDestroyed() && e.sender === cw.webContents;
    const onSize = (e, h) => {
      if (!mine(e)) return;
      h = Math.max(150, Math.min(680, Math.round(Number(h) || 0)));
      cw.setContentSize(CONSENT_W, h);
      if (!cw.isVisible()) {
        if (parent) {
          const b = parent.getBounds();
          cw.setPosition(Math.round(b.x + (b.width - CONSENT_W) / 2), Math.round(b.y + Math.max(56, (b.height - h) / 2.6)));
        } else cw.center();
        cw.show(); cw.focus();
      }
    };
    const finish = (yes) => {
      if (done) return; done = true;
      ipcMain.removeListener('consent:answer', onAnswer); ipcMain.removeListener('consent:size', onSize);
      if (!cw.isDestroyed()) cw.destroy();
      if (parent && !parent.isDestroyed()) { parent.webContents.send('shelf:modal', false); parent.focus(); }
      resolve(yes);
    };
    const onAnswer = (e, yes) => { if (mine(e)) finish(yes === true); };
    ipcMain.on('consent:answer', onAnswer); ipcMain.on('consent:size', onSize);
    cw.on('closed', () => finish(false));
    cw.webContents.on('will-navigate', (e) => e.preventDefault());
    cw.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    cw.webContents.once('did-finish-load', () => cw.webContents.send('consent:show', req));
    cw.webContents.on('did-fail-load', () => finish(false));
    if (parent) parent.webContents.send('shelf:modal', true);
    cw.loadURL(ORIGIN + '/consent.html').catch(() => finish(false));
  });
}

// A picture nobody waits for any more (a newer one took its place, or the video was closed) isn't a missing one.
const DROPPED = Buffer.alloc(0);
const noPicture = (jpg, open) => (jpg === DROPPED || !open ? new Response(null, { status: 204 }) : new Response('', { status: 404 }));
if (gotLock) app.whenReady().then(() => {
  log('Electron ready');
  Menu.setApplicationMenu(null);

  // Serve the app's own files, and only those.
  protocol.handle('app', (request) => {
    const u = new URL(request.url);
    let rel;
    try { rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html'; } catch (e) { return new Response('Not found', { status: 404 }); }
    const full = path.normalize(path.join(APP_ROOT, rel));
    const top = rel.split('/')[0];
    if (u.host !== 'shelf' || !SERVED.has(top) || !fileops.inside(APP_ROOT, full)) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(full).toString());
  });

  // ---- The split window's player: one video, by token, only after you said yes ----
  const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo', ts: 'video/mp2t', m2ts: 'video/mp2t', wmv: 'video/x-ms-wmv', mpg: 'video/mpeg', mpeg: 'video/mpeg' };
  // Picture jobs run a few at a time, in two lanes: single frames (what you're looking at right now)
  // never wait behind film strips. A newer request for the same kind of picture replaces an older one
  // that hasn't started yet (zooming quickly doesn't pile up strips for views you've already left).
  function lane(limit) {
    let running = 0; const queue = [];
    function next() { while (running < limit && queue.length) { const j = queue.shift(); running++; j.go(); } }
    return function run(slot, job) {
      return new Promise((resolve) => {
        if (slot) queue.filter((q) => q.slot === slot).forEach((q) => { queue.splice(queue.indexOf(q), 1); q.resolve(DROPPED); });
        queue.push({ slot, resolve, go: () => job().then(resolve, () => resolve(Buffer.alloc(0))).finally(() => { running--; next(); }) });
        next();
      });
    };
  }
  const frameLane = lane(2), stripLane = lane(2);
  // Picture jobs still running for a video open in Check Episodes: stopped when it closes, so a
  // closed window never leaves the computer busy.
  const jobsFor = new Map();
  function track(owner, c) {
    if (!owner) return;
    if (!jobsFor.has(owner)) jobsFor.set(owner, new Set());
    jobsFor.get(owner).add(c);
    c.on('close', () => { const set = jobsFor.get(owner); if (set) { set.delete(c); if (!set.size) jobsFor.delete(owner); } });
  }
  function stopJobs(owner) { const set = jobsFor.get(owner); if (set) set.forEach((c) => { try { c.kill(); } catch (e) { /* it already ended */ } }); jobsFor.delete(owner); }
  async function frameJpeg(file, t, w, owner) {
    try {
      const { spawn } = require('child_process');
      const ff = require('ffmpeg-static').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
      return await new Promise((resolve, reject) => {
        const c = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...protocolArgs(file), '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', '-an', '-sn',
          '-vf', 'scale=' + w + ':-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '5', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        track(owner, c);
        const chunks = []; c.stdout.on('data', (d) => chunks.push(d));
        const timer = setTimeout(() => c.kill(), 20000);
        c.on('error', reject); c.on('close', () => { clearTimeout(timer); resolve(Buffer.concat(chunks)); });
      });
    } finally { /* lanes handle the limits */ }
  }
  // How dark a JPEG is: its average brightness, 0-255 (on a small copy). null if it can't be read.
  function brightness(jpg) {
    try {
      const img = nativeImage.createFromBuffer(jpg);
      if (img.isEmpty()) return null;
      const bmp = img.resize({ width: 48 }).toBitmap(); // BGRA
      let sum = 0, n = 0;
      for (let k = 0; k + 2 < bmp.length; k += 4) { sum += bmp[k] * 0.11 + bmp[k + 1] * 0.59 + bmp[k + 2] * 0.3; n++; }
      return n ? sum / n : null;
    } catch (e) { return null; }
  }
  // A picture to recognise an episode by (Check All, the side panel): never the black of a fade. A title card is
  // often noted the moment it starts to fade in; a dark frame is passed over for the first one a little later that
  // shows something (or earlier, near the end). The editor asks for exact frames instead (frameJpeg).
  async function litFrameJpeg(file, t, w) {
    let first = null;
    for (const d of [0, 0.8, 1.8, 3.5, 6, -2]) {
      const at = Math.max(0, t + d);
      const jpg = await frameJpeg(file, at, w);
      if (!jpg || !jpg.length) continue;
      if (!first) first = jpg;
      const lum = brightness(jpg);
      if (lum == null || lum >= 22) return jpg;
    }
    return first;
  }
  // n evenly spaced frames from `from` to `to`, tiled in one row. key=true decodes only keyframes
  // (much faster for long stretches; each tile is then the nearest keyframe before its time).
  async function stripJpeg(file, from, to, n, w, keyOnly, owner) {
    // A strip of eight or more pictures is made in four pieces at once, then joined: the video tool mostly waits on
    // decoding one frame after another, and four of it at once take about 2 s instead of 5.5 for the whole-video strip
    // of an 11-minute 1080p HEVC video (the editor's minute-long views, every frame decoded, gain as much).
    if (n >= 8 && to - from >= 20) {
      const counts = [0, 1, 2, 3].map((k) => Math.floor(n / 4) + (k < n % 4 ? 1 : 0)), span = (to - from) / n;
      let at = from;
      const pieces = await Promise.all(counts.map((c) => { const a = at; at += c * span; return stripJpegOne(file, a, a + c * span, c, w, keyOnly, owner); }));
      const joined = joinStrips(pieces);
      if (joined) return joined;
    }
    return stripJpegOne(file, from, to, n, w, keyOnly, owner);
  }
  // Pictures of the same height side by side, as one JPEG (null if any is missing or they don't match).
  function joinStrips(jpgs) {
    try {
      const imgs = jpgs.map((j) => (j && j.length ? nativeImage.createFromBuffer(j) : null));
      if (imgs.some((im) => !im || im.isEmpty())) return null;
      const sizes = imgs.map((im) => im.getSize()), h = sizes[0].height;
      if (sizes.some((s) => s.height !== h)) return null;
      const W = sizes.reduce((t, s) => t + s.width, 0), out = Buffer.alloc(W * h * 4);
      let x0 = 0;
      imgs.forEach((im, k) => {
        const bw = sizes[k].width, bmp = im.toBitmap();
        for (let y = 0; y < h; y++) bmp.copy(out, (y * W + x0) * 4, y * bw * 4, (y + 1) * bw * 4);
        x0 += bw;
      });
      return nativeImage.createFromBitmap(out, { width: W, height: h }).toJPEG(80);
    } catch (e) { return null; }
  }
  async function stripJpegOne(file, from, to, n, w, keyOnly, owner) {
    try {
      const { spawn } = require('child_process');
      const ff = require('ffmpeg-static').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
      const fps = n / (to - from);
      const args = ['-hide_banner', '-nostdin', '-loglevel', 'error'].concat(protocolArgs(file), keyOnly ? ['-skip_frame', 'nokey'] : [],
        ['-ss', String(from), '-t', String(to - from), '-i', file, '-an', '-sn', '-dn',
          // After a seek on the input, timestamps start again at 0, so the frame grid starts at 0 too.
          '-vf', 'fps=' + fps.toFixed(6) + ':start_time=0,scale=' + w + ':-2,tile=' + n + 'x1', '-frames:v', '1',
          '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '6', '-']);
      return await new Promise((resolve, reject) => {
        const c = spawn(ff, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        track(owner, c);
        const chunks = []; c.stdout.on('data', (d) => chunks.push(d));
        const timer = setTimeout(() => c.kill(), 90000);
        c.on('error', reject); c.on('close', () => { clearTimeout(timer); resolve(Buffer.concat(chunks)); });
      });
    } finally { /* lanes handle the limits */ }
  }
  // Bytes start..end of a file, read only as fast as the player takes them. (After every jump the
  // player asks for "from here to the end" and soon lets go; reading ahead eagerly would pull the
  // whole rest of the file into memory each time and make every jump slow.)
  function fileStream(file, start, end) {
    let fh = null, pos = start;
    return new ReadableStream({
      type: 'bytes',
      async pull(ctrl) {
        try {
          if (!fh) fh = await fs.promises.open(file, 'r');
          const want = Math.min(256 * 1024, end - pos + 1);
          if (want <= 0) { await fh.close(); fh = null; ctrl.close(); return; }
          const buf = Buffer.alloc(want);
          const { bytesRead } = await fh.read(buf, 0, want, pos);
          if (!bytesRead) { await fh.close(); fh = null; ctrl.close(); return; }
          pos += bytesRead;
          ctrl.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, bytesRead));
        } catch (e) { if (fh) { fh.close().catch(() => {}); fh = null; } ctrl.error(e); }
      },
      cancel() { if (fh) { fh.close().catch(() => {}); fh = null; } }
    }, { highWaterMark: 0 });
  }
  const stripCache = new Map(); let stripBytes = 0; // the last film strips (at most 60, or 40 MB; in memory only)
  protocol.handle('shelf-media', async (request) => {
    const u = new URL(request.url);
    const tok = u.pathname.replace(/^\/+/, ''), file = mediaTokens.get(tok);
    if (!file) return new Response('Not found', { status: 404 });
    const open = () => mediaTokens.has(tok); // still open when the job's turn comes
    if (u.host === 's') { // a film strip: n frames side by side, shelf-media://s/<token>?from=0&to=60&n=12&w=160&key=0
      const from = Math.max(0, Number(u.searchParams.get('from')) || 0), to = Math.max(from + 0.5, Number(u.searchParams.get('to')) || from + 60);
      const n = Math.min(240, Math.max(1, Math.round(Number(u.searchParams.get('n')) || 12)));
      const w = Math.min(320, Math.max(48, Math.round((Number(u.searchParams.get('w')) || 160) / 2) * 2));
      const slot = /^[a-z]{1,8}$/.test(u.searchParams.get('slot') || '') ? u.pathname + ':' + u.searchParams.get('slot') : null;
      // (Kept for a while, by file and stretch: opening the same video again, or coming back to it, is instant.)
      const ck = [file, from.toFixed(2), to.toFixed(2), n, w, u.searchParams.get('key') === '1' ? 1 : 0].join('|');
      let jpg = stripCache.get(ck);
      if (jpg) { stripCache.delete(ck); stripCache.set(ck, jpg); } else {
        jpg = await stripLane(slot, () => open() ? stripJpeg(file, from, to, n, w, u.searchParams.get('key') === '1', tok) : Promise.resolve(DROPPED));
        if (jpg.length) {
          stripCache.set(ck, jpg); stripBytes += jpg.length;
          while (stripCache.size > 60 || stripBytes > 40e6) { const old = stripCache.keys().next().value; stripBytes -= stripCache.get(old).length; stripCache.delete(old); }
        }
      }
      return jpg.length ? new Response(jpg, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' } }) : noPicture(jpg, open());
    }
    if (u.host === 'f') { // one still frame: shelf-media://f/<token>?t=12.5&w=320
      const t = Math.max(0, Number(u.searchParams.get('t')) || 0), w = Math.min(1280, Math.max(64, Number(u.searchParams.get('w')) || 320));
      const slot = /^[a-z]{1,8}$/.test(u.searchParams.get('slot') || '') ? u.pathname + ':' + u.searchParams.get('slot') : null;
      const jpg = await frameLane(slot, () => open() ? frameJpeg(file, t, Math.round(w / 2) * 2, tok) : Promise.resolve(DROPPED));
      return jpg.length ? new Response(jpg, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } }) : noPicture(jpg, open());
    }
    if (u.host !== 'v') return new Response('Not found', { status: 404 });
    const remote = splitWin.remoteOpen.get(tok);
    if (remote) { // from your server, through its reader (which answers byte ranges the same way)
      const range = request.headers.get('range');
      const r = await fetch(file, { headers: range ? { range } : {} });
      const headers = { 'Content-Type': MIME[remote.ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
      ['content-length', 'content-range'].forEach((k) => { const v = r.headers.get(k); if (v) headers[k] = v; });
      return new Response(r.body, { status: r.status, headers });
    }
    const size = (await fs.promises.stat(file)).size;
    let start = 0, end = size - 1, status = 200;
    const m = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
    if (m) {
      status = 206;
      if (m[1] === '' && m[2] !== '') { start = Math.max(0, size - Number(m[2])); } else { start = Number(m[1]) || 0; if (m[2] !== '') end = Math.min(size - 1, Number(m[2])); }
      if (start > end || start >= size) return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    const headers = { 'Content-Type': MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' };
    if (status === 206) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    return new Response(fileStream(file, start, end), { status, headers });
  });

  // Deny every permission request (camera, microphone, location, notifications, ...).
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  handle('shelf:pickFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose videos', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Videos and subtitles', extensions: ['mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'mpg', 'mpeg', 'ts', 'm2ts', 'webm', 'srt', 'ass', 'ssa', 'sub', 'idx', 'vtt'] }, { name: 'All files', extensions: ['*'] }]
    });
    return r.canceled ? [] : remember(await fileops.expand(r.filePaths));
  });

  handle('shelf:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a folder of videos', properties: ['openDirectory'] });
    return r.canceled ? [] : remember(await fileops.expand(r.filePaths));
  });

  // Dropped files: the window only knows paths the system handed it for the drop.
  handle('shelf:expandDropped', async (paths) => {
    if (!Array.isArray(paths)) return [];
    return remember(await fileops.expand(paths.filter((p) => typeof p === 'string' && path.isAbsolute(p)).slice(0, 500)));
  });

  handle('shelf:version', async () => app.getVersion());
  // Decoding on the graphics card for title-card reading (see hwaccel.js).
  const hwaccel = require('./hwaccel');
  hwaccel.setMode(readPrefs().gpuDecode);
  handle('shelf:gpuDecode', async (m) => {
    if (typeof m === 'string' && hwaccel.MODES.includes(m)) { hwaccel.setMode(m); const p = readPrefs(); p.gpuDecode = m; writePrefs(p); }
    return hwaccel.status();
  });
  handle('shelf:setTheme', async (name) => {
    theme = name === 'seventies' ? 'seventies' : 'studio';
    try { const p = readPrefs(); if (p.theme !== theme) { p.theme = theme; writePrefs(p); } } catch (e) { /* not essential */ }
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(windowColor());
      barColor = null;
      if (process.platform === 'win32') win.setTitleBarOverlay(overlayNow());
    }
    return theme;
  });
  handle('shelf:titleBar', async (color, symbol) => {
    const hex = /^#([0-9a-f]{6}|00000000)$/i;
    if (!hex.test(String(color)) || !hex.test(String(symbol))) return false;
    barColor = { color: String(color), symbolColor: String(symbol) };
    if (win && !win.isDestroyed() && process.platform === 'win32') win.setTitleBarOverlay(overlayNow());
    return true;
  });

  // ---- Updates: only when you click Check for Updates ----
  // The release file to install is remembered here; the window can't hand Shelf a link to download.
  // Tests stand in for GitHub and for starting the installer with global.__shelfUpdateTest.
  const updates = require('./updates');
  let offered = null, updateAbort = null;
  const T = () => (!app.isPackaged && global.__shelfUpdateTest) || null;
  handle('shelf:checkUpdate', async () => {
    const kind = (T() && T().kind) || updates.installKind(process.platform, process.env);
    const r = await updates.check((T() && T().fetch) || net.fetch, app.getVersion(), kind);
    offered = r.newer ? r : null;
    return { current: r.current, version: r.version, newer: r.newer, date: r.date, notes: r.notes, kind: r.kind,
      size: r.asset ? r.asset.size : 0, canInstall: !!(r.newer && r.asset && r.kind !== 'page') };
  });
  handle('shelf:installUpdate', async () => {
    const r = offered;
    if (!r) throw new Error('Check for updates first');
    if (r.kind === 'page' || !r.asset) { shell.openExternal(updates.PAGE); return { opened: 'page' }; }
    // Installer: a private temporary folder. Portable: next to the copy of Shelf you're running.
    const dir = r.kind === 'portable'
      ? (process.env.PORTABLE_EXECUTABLE_DIR || app.getPath('downloads'))
      : fs.mkdtempSync(path.join(app.getPath('temp'), 'shelf-update-'));
    updateAbort = new AbortController();
    const send = (got, total) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:updateProgress', { got, total }); };
    let file;
    try {
      file = await updates.download((T() && T().fetch) || net.fetch, r.asset, (T() && T().dir) || dir, send, updateAbort.signal, !!T());
    } finally { updateAbort = null; }
    log('Update ' + r.version + ' downloaded and checked');
    const start = (T() && T().launch) || ((f) => { require('child_process').spawn(f, [], { detached: true, stdio: 'ignore' }).unref(); });
    await start(file, r.kind);
    if (!T()) setTimeout(() => app.quit(), 600); // the installer takes it from here
    return { started: true, kind: r.kind, file: path.basename(file) };
  });
  handle('shelf:cancelUpdate', async () => { if (updateAbort) updateAbort.abort(); return true; });
  handle('shelf:getLibrary', async () => readPrefs().library || '');
  handle('shelf:pickLibrary', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose your Plex library folder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    const p = readPrefs(); p.library = r.filePaths[0]; writePrefs(p);
    return p.library;
  });

  handle('shelf:rename', async (ops, mode) => {
    const library = readPrefs().library;
    if (!library || !fs.existsSync(library)) throw new Error('Choose your library folder first.');
    if (!Array.isArray(ops)) throw new Error('Nothing to rename.');
    await recovered;
    const batch = newJournalPath();
    const { results } = await fileops.run(ops.slice(0, 20000), {
      library, mode, allowed: allowedSources, journalPath: batch,
      writePiece: (from, start, end, to) => require('./split').writePiece(from, start, end, to),
      // A video's loud start turned down (a new copy; see loudstart.js).
      quieten: (from, to, cut, tracks) => require('./loudstart').apply(from, to, cut, splitWin.soundPlan(tracks)),
      // Its sound tracks: which to keep, which plays first, one added from another file (see audiotracks.js).
      retrack: (from, to, tracks) => require('./audiotracks').apply(from, to, splitWin.soundPlan(tracks)),
      // A video made smaller (Convert Videos' way: the setting for that quality is found on samples of it first,
      // then it's made on the graphics card when there is one, checked, and kept only if it came out smaller).
      makeSmaller: async (from, to, o, onFrac) => {
        const V = require('./videoconvert');
        try {
          onFrac(0);
          const est = await V.estimate(from, { codec: o.codec, height: o.height, pictures: false, level: o.level, pace: false });
          const lv = est.levels[o.level];
          return await V.convert(from, { codec: o.codec, height: o.height, q: lv.q, container: path.extname(to).toLowerCase() === '.mp4' ? 'mp4' : 'mkv', out: to, mustShrink: true }, (f) => onFrac(f));
        } finally { await V.cleanup(from).catch(() => {}); }
      },
      // Songs' covers come from the Cover Art Archive, through Shelf (never from the window).
      coverFor: (ref, size) => musicWin.mb().cover(ref.release, ref.group, size),
      // An original made smaller (Move): to the Recycle Bin, where it can be put back from.
      // (In tests: a pretend bin folder, never your real Recycle Bin.)
      trash: (p) => { const t = !app.isPackaged && global.__shelfMusicTest; return t && t.trashDir ? fs.promises.rename(p, path.join(t.trashDir, path.basename(p))) : shell.trashItem(p); },
      onProgress: (p) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:progress', p); }
    });
    // A moved file's old path is gone; its new path can be renamed again later.
    // (A split leaves the original where it was, so it stays allowed.)
    results.forEach((r) => { if (r.ok && r.to && mode === 'move' && !r.split) { allowedSources.delete(path.resolve(r.source)); allowedSources.add(r.to); } });
    const id = path.basename(batch, '.json');
    results.forEach((r) => { if (r.ok && r.to) r.batch = id; });
    return results;
  });

  // Was Shelf closed in the middle of a rename last time? What was done is put in the undo record first (recover.js).
  const recovered = fileops.recoverAll(historyDir()).then((r) => { if (r.done || r.left) log('Recovered an unfinished rename: ' + r.done + ' done, ' + r.left + ' left'); return r; })
    .catch((e) => { log('Couldn’t recover an unfinished rename: ' + (e.message || e)); return { done: 0, left: 0 }; });
  let toldRecovered = false;
  handle('shelf:recovered', async () => { const r = await recovered; const first = !toldRecovered; toldRecovered = true; return first ? r : { done: 0, left: 0 }; });
  handle('shelf:canUndo', async () => { await recovered; return !!(await newestUndoable()); });
  handle('shelf:undo', async () => {
    await recovered;
    const file = await newestUndoable();
    if (!file) return { undone: 0, kept: 0, nothing: true, batch: null, more: false };
    const r = await fileops.undo(file);
    (r.restored || []).forEach((p) => allowedSources.add(path.resolve(p))); // files put back can be renamed again
    return { undone: r.undone, kept: r.kept, nothing: !!r.nothing, inTrash: (r.inTrash || []).length, batch: path.basename(file, '.json'), more: !!(await newestUndoable()) };
  });
  // Frames per second (for frame-by-frame stepping), from ffmpeg's description of the file.
  async function frameRate(file) {
    try {
      const { spawn } = require('child_process');
      const ff = require('ffmpeg-static').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
      const err = await new Promise((resolve) => {
        const c = spawn(ff, ['-hide_banner', '-nostdin', ...protocolArgs(file), '-i', file], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        // (A stalled stream from the server never holds it up for long.)
        const timer = setTimeout(() => { try { c.kill(); } catch (x) { /* gone */ } }, 30000);
        let e = ''; c.stderr.on('data', (d) => { if (e.length < 20000) e += d; });
        c.on('close', () => { clearTimeout(timer); resolve(e); }); c.on('error', () => { clearTimeout(timer); resolve(''); });
      });
      const m = err.match(/,\s*([\d.]+)\s*fps/) || err.match(/,\s*([\d.]+)\s*tbr/);
      const f = m ? parseFloat(m[1]) : 0;
      return f > 5 && f < 121 ? f : 24;
    } catch (e) { return 24; }
  }

  // ---- Looking inside videos: only files you picked, only after you say yes in a system prompt ----
  function pickedVideos(paths) {
    if (!Array.isArray(paths)) return [];
    const seen = new Set();
    return paths.map((p) => (typeof p === 'string' ? path.resolve(p) : ''))
      .filter((p) => p && allowedSources.has(p) && P.VIDEO_EXT.includes(path.extname(p).slice(1).toLowerCase()) && !seen.has(p) && seen.add(p))
      .slice(0, 2000);
  }
  // req: { kind, title, lead, points: [{ icon, text }], ok }. The videos' names are shown too.
  function askFirst(files, req) {
    return askConsent(Object.assign({}, req, { files: files.map((f) => path.basename(f)) }));
  }
  const n = (files, one, many) => (files.length === 1 ? one : many.replace('#', files.length));
  // Videos you agreed Shelf may look inside (to read title cards), this session only. For these,
  // Shelf can also show you the frame of a title card it read, and find where to split.
  const lookApproved = new Set();
  // The frame of a title card Shelf read (a small JPEG, straight to this window; never saved).
  // Title cards you marked in Inspect teach Shelf this show: how long after the silent gap before a cartoon its
  // card comes (and, for the first cartoon, when). The next scan of the show looks there first (see learnedPath).
  // Only for a video you let Shelf look inside; at most a few marks; the show's name as the list knows it.
  handle('shelf:learnMarks', async (show, p, times) => {
    const f = path.resolve(String(p || '')), name = String(show || '').slice(0, 200);
    if (!name || !lookApproved.has(f) || !pickedVideos([f]).length || !Array.isArray(times)) return false;
    const scan = scanner(), all = readLearned(), k = all[name] || {};
    const keep = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'number' && isFinite(x)) : []);
    const after = keep(k.afterQuiet), lens = keep(k.quietLen), first = keep(k.firstCard);
    let taught = 0;
    for (const t of times.map(Number).filter((x) => isFinite(x) && x >= 0).slice(0, 6)) {
      const from = Math.max(0, t - 14);
      const gaps = await scan.quietGaps(f, from, t - from + 0.5).catch(() => []);
      const g = gaps.filter((x) => x.b - x.a >= 0.3 && x.b <= t + 0.3 && t - x.b <= 12).pop();
      if (g) { after.push(Math.round((t - g.b) * 10) / 10); lens.push(Math.round((g.b - g.a) * 10) / 10); taught++; }
      if (t < 240) first.push(Math.round(t * 10) / 10);
    }
    if (!taught && !first.length) return false;
    all[name] = Object.assign({}, k, { at: Date.now(), afterQuiet: after.slice(-12), quietLen: lens.slice(-12), firstCard: first.slice(-12) });
    try { writeLearned(all); } catch (e) { return false; }
    return true;
  });
  handle('shelf:cardFrame', async (p, t, w) => {
    const f = path.resolve(String(p));
    if (!lookApproved.has(f) || !pickedVideos([f]).length) return null;
    const jpg = await frameLane(null, () => litFrameJpeg(f, Math.max(0, Number(t) || 0), Math.min(640, Math.max(160, Math.round((Number(w) || 320) / 2) * 2))));
    return jpg && jpg.length ? new Uint8Array(jpg) : null;
  });
  // Where to split a video Shelf already looked inside (hints as in splitSuggest). Asks first otherwise.
  // Where to split a video on your server: the same search, reading only the minutes around each gap over SSH.
  async function suggestRemote(p, hints) {
    if (!lookApproved.has(p) && !splitWin.approvedMedia.has(p)) {
      const yes = await askFirst([p], {
        kind: 'split', ok: 'Find Split', title: 'Find where to split this video?',
        lead: 'Shelf looks for the black, silent moment between the episodes, reading the video on your Plex server.',
        points: [{ icon: 'lock', text: 'Only the minutes around each gap are read, over your SSH connection' }, { icon: 'keep', text: 'Nothing changes until you click Rename Now' }, { icon: 'keep', text: 'The original is kept on the server' }]
      });
      if (!yes) return null;
      lookApproved.add(p);
    }
    return plexSend.withSession(async (s) => {
      const proxy = await require('./remoteread').open(s.sftp);
      try {
        const src = await proxy.add(p);
        try {
          const split = require('./split'), out = [];
          for (const h of hints.slice(0, 5)) {
            if (h && Number.isFinite(h.card)) out.push(Object.assign({ from: 'card' }, await split.cutBefore(src.url, h.card)));
            else if (h && Number.isFinite(h.est)) out.push(Object.assign({ from: 'estimate' }, await split.cutNear(src.url, h.est)));
            else out.push(null);
          }
          return { cuts: out, secs: await probe.duration(p, src.fh) };
        } finally { await src.done(); }
      } finally { await proxy.close(); }
    });
  }
  handle('shelf:suggestCuts', async (p, hints) => {
    if (splitWin.onServerVideo(p) && Array.isArray(hints)) return suggestRemote(p, hints);
    const files = pickedVideos([p]);
    if (!files.length || !Array.isArray(hints)) throw new Error('Not a video you picked');
    const f = files[0];
    if (!lookApproved.has(f) && !splitWin.approvedMedia.has(f)) {
      const yes = await askFirst([f], {
        kind: 'split', ok: 'Find Split', title: 'Find where to split this video?',
        lead: 'Shelf looks for the black, silent moment between the episodes.',
        points: [{ icon: 'keep', text: 'Nothing changes until you click Rename Now' }, { icon: 'keep', text: 'Your original file is always kept' }, { icon: 'lock', text: 'Nothing leaves this computer' }]
      });
      if (!yes) return null;
      lookApproved.add(f);
    }
    const split = require('./split');
    const out = [];
    for (const h of hints.slice(0, 5)) {
      if (h && Number.isFinite(h.card)) out.push(Object.assign({ from: 'card' }, await split.cutBefore(f, h.card)));
      else if (h && Number.isFinite(h.est)) out.push(Object.assign({ from: 'estimate' }, await split.cutNear(f, h.est)));
      else out.push(null);
    }
    return { cuts: out, secs: await probe.duration(f) };
  });
  // Split All: one question for every video, instead of one each.
  handle('shelf:approveSplit', async (paths) => {
    const list = Array.isArray(paths) ? paths.slice(0, 2000) : [];
    const files = pickedVideos(list.filter((f) => !splitWin.onServerVideo(f))).concat(list.filter(splitWin.onServerVideo));
    const ask = files.filter((f) => !lookApproved.has(f) && !splitWin.approvedMedia.has(f));
    if (!ask.length) return files.length > 0;
    const remote = ask.some(splitWin.onServerVideo);
    const yes = await askFirst(ask, {
      kind: 'split', ok: 'Find Splits', title: n(ask, 'Find where to split this video?', 'Find where to split these # videos?'),
      lead: 'Shelf looks for the black, silent moment between the episodes in each one.',
      points: [{ icon: 'keep', text: 'Nothing changes until you click Rename Now' }, { icon: 'keep', text: 'Your originals are always kept' },
        remote ? { icon: 'lock', text: 'Videos on your Plex server: only the minutes around each gap are read, over SSH' } : { icon: 'lock', text: 'Nothing leaves this computer' }]
    });
    if (!yes) return false;
    ask.forEach((f) => lookApproved.add(f));
    return true;
  });
  let cardCancel = false;
  const lastMissed = new Map(); // file → Set(part indices missed by the last normal scan, for auto follow-up Deep Scan)
  const lastHeard = new Map(); // file → Map(part → heard card or null) from the last normal scan (avoid re-running Whisper on autoDeep)
  handle('shelf:cancelCards', async () => { cardCancel = true; if (listenerMade) listenerMade.stop(); return true; });
  // Listening to an episode (whisper.cpp, shipped with Shelf): for shows whose episodes don't show their name.
  let listenerMade = null;
  const whisperDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'bin', 'whisper') : (global.__shelfWhisperDir || path.join(__dirname, '..', 'build', 'bin', 'whisper')));
  const listener = () => listenerMade || (listenerMade = require('./listen').create({ whisperDir: whisperDir(), ffmpeg: scanner().ffmpegPath() }));
  handle('shelf:canListen', async () => listener().ready());
  // ---- What's on videos named by a disc (readdisc.js) ----
  require('./readdisc')({ askFirst, handle, lookApproved, n, pickedVideos, get win() { return win; }, get cardCancel() { return cardCancel; }, set cardCancel(v) { cardCancel = v; } });
  // ---- Read Title Cards (readcards.js) ----
  require('./readcards')({
    askFirst, handle, lastHeard, lastMissed, listener, lookApproved, n, pickedVideos, readLearned, scanner, writeLearned,
    get win() { return win; }, get cardCancel() { return cardCancel; }, set cardCancel(v) { cardCancel = v; },
    get plexSend() { return plexSend; }, get plexFix() { return plexFix; }
  });

  // ---- The Inspect / Split window (splitwindow.js) ----
  const splitWin = require('./splitwindow')({
    allowedSources, askFirst, frameJpeg, frameLane, frameRate, handle, mediaTokens, n, pickedVideos, scanner, stopJobs,
    get plexSend() { return plexSend; }, get plexFix() { return plexFix; }
  });

  handle('shelf:audioTracks', async (file) => {
    if (!splitWin.videoOk(file)) throw new Error('That file isn’t one you added.');
    const r = await require('./audiotracks').list(path.resolve(file));
    return { tracks: r.tracks, secs: r.secs };
  });
  // "Add a Sound Track from Another File…": you pick the file; its tracks come back (then alignAudio lines one up).
  handle('shelf:pickAudioSource', async (video) => {
    if (!splitWin.videoOk(video)) throw new Error('That file isn’t one you added.');
    const r = await dialog.showOpenDialog(win, { title: 'Pick the same episode or movie with the sound track you want', defaultPath: path.dirname(video),
      properties: ['openFile'], filters: [{ name: 'Videos and sound', extensions: P.VIDEO_EXT.concat(['mka', 'm4a', 'aac', 'ac3', 'eac3', 'dts', 'flac', 'opus', 'ogg', 'mp3', 'wav']) }] });
    if (r.canceled || !r.filePaths.length) return null;
    const file = path.resolve(r.filePaths[0]);
    if (file === path.resolve(video)) throw new Error('That’s this video itself. Pick another copy of it, with the language you want.');
    splitWin.soundSources.add(file);
    const l = await require('./audiotracks').list(file);
    return { file, name: path.basename(file), tracks: l.tracks, secs: l.secs };
  });
  handle('shelf:alignAudio', async (video, other, n) => {
    if (!splitWin.videoOk(video) || !splitWin.soundSources.has(path.resolve(String(other || '')))) throw new Error('Pick the file again.');
    return require('./audiotracks').align(path.resolve(video), path.resolve(other), Math.max(0, Math.min(63, Number(n) || 0)));
  });

  // ---- Convert Videos (convertwindow.js) ----
  require('./convertwindow')({
    allowedSources, handle, get win() { return win; }
  });

  // ---- Music (musicwindow.js) ----
  const musicWin = require('./musicwindow')({
    SECRETS, allowedSources, handle, readPrefs, secretPath
  });

  // ---- Send to Plex (your own server, over SSH) ----
  const plexSend = require('./plexsend').setup({
    handle, app, safeStorage, shell, readPrefs, writePrefs, log,
    send: (msg) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:sendProgress', msg); },
    beforeSending: (f) => healthCheck.beforeSending(f),
    tidyDirs: async (d) => { const lib = readPrefs().library; if (lib) await fileops.removeEmptyDirs(d, await fs.promises.realpath(lib)); }
  });
  app.on('before-quit', () => {
    plexSend.close(); if (scanLoaded) scanLoaded.stopOcr();
    // (On Windows, programs Shelf started keep running after it unless they're stopped.)
    if (listenerMade) { try { listenerMade.stop(); } catch (e) { /* not running */ } }
    [...jobsFor.keys()].forEach(stopJobs);
  });
  // ---- Fix My Plex Library (the files already on your server, over the same SSH connection) ----
  const plexFix = require('./plexfix').setup({ app, log, send: (msg) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:fixProgress', msg); } }, plexSend);
  // ---- Check Video Health (on this PC and on your server), and the same check before a video is sent ----
  const healthCheck = require('./healthcheck').setup({
    handle, app, log, askFirst, listed: pickedVideos, expand: (p) => fileops.expand(p), reveal: (f) => shell.showItemInFolder(f),
    isVideo: (f) => P.VIDEO_EXT.includes(path.extname(String(f)).slice(1).toLowerCase()),
    pickPaths: async (kind) => {
      const t = !app.isPackaged && global.__shelfHealthTest; // (tests: what the dialog would answer)
      if (t && t.pick) return t.pick;
      const r = await dialog.showOpenDialog(win, kind === 'folder' ? { title: 'Check the videos in which folder?', properties: ['openDirectory'] }
        : { title: 'Pick the videos to check', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Videos', extensions: P.VIDEO_EXT }] });
      return r.canceled ? [] : r.filePaths;
    },
    send: (msg) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:healthProgress', msg); }
  }, plexSend, plexFix);
  app.on('before-quit', () => healthCheck.close());
  // ---- Fix Episodes Cut Too Early (recutwindow.js) ----
  require('./recutwindow')({
    allowedSources, handle, historyDir, log, plexSend, readPrefs, scanner, get win() { return win; }
  });

  // ---- Missing Episodes (which TV show folders the server has, and the files in one; names only) ----
  require('./showcheck').setup({ log }, plexSend);
  // ---- Server Files (copy between your Plex server and this PC, over the same SSH login) ----
  const xfer = require('./transfer').setup({ app, log, readPrefs, beforeSending: (f) => healthCheck.beforeSending(f), send: (msg) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:xferProgress', msg); } }, plexSend);
  app.on('before-quit', () => xfer.close());

  // Settings → Look → App icon. choice: auto | a style; name: the style it comes to; pngs: { size: bytes }.
  handle('shelf:setAppIcon', async (choice, name, pngs) => {
    if (choice !== 'auto' && !appicon.STYLES.includes(choice)) throw new Error('Unknown icon style.');
    const used = appIcons().save(name, pngs);
    const p = readPrefs(); p.appIcon = choice; p.appIconUsed = used; writePrefs(p);
    return { shortcuts: appIcons().apply(used, win), canShortcuts: shortcutsOk() };
  });
  handle('shelf:eraseAll', async () => {
    try { appIcons().reset(); } catch (e) { /* nothing to put back */ }
    if (scanLoaded) await scanLoaded.stopOcr();
    plexSend.forgetAll();
    plexFix.forget();
    healthCheck.forget();
    xfer.forget();
    for (const p of Object.keys(SECRETS).map(secretPath).concat([prefsPath(), learnedPath(), legacyJournal(), path.join(app.getPath('userData'), 'startup.log')])) fs.rmSync(p, { force: true });
    fs.rmSync(historyDir(), { recursive: true, force: true });
    fs.rmSync(path.join(app.getPath('userData'), 'lookups'), { recursive: true, force: true });
    logLines = [];
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    return true;
  });

  createWindow();
  started = true;
  log('Window created');
}).catch((e) => fatal('startup', e));

function remember(list) {
  list.forEach((f) => allowedSources.add(path.resolve(f.fullPath)));
  return list;
}

app.on('second-instance', () => {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});
app.on('window-all-closed', () => app.quit());
