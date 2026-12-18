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
const os = require('os');
const fs = require('fs');
const { pathToFileURL } = require('url');
const crypto = require('crypto');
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
  old.slice(0, Math.max(0, old.length - (HISTORY_MAX - 1))).forEach((f) => { fs.rmSync(f, { force: true }); fs.rmSync(f + '.covers', { recursive: true, force: true }); });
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
  return dark ? { color: '#12100E', symbolColor: '#F3EEE7', height: 52 } : { color: '#F4F1EC', symbolColor: '#1F1A15', height: 52 };
}
// The window's own buttons take the colour of whatever is under them (sent by the page).
let barColor = null;
function overlayNow() { return Object.assign(overlayColors(), barColor || {}); }
function windowColor() {
  const dark = nativeTheme.shouldUseDarkColors;
  return theme === 'seventies' ? (dark ? '#17100B' : '#E8DCC6') : (dark ? '#12100E' : '#F4F1EC');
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
      backgroundColor: theme === 'seventies' ? (dark ? '#261A13' : '#FBF5EA') : (dark ? '#2A2A2D' : '#FFFFFF'), roundedCorners: true,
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
        if (slot) queue.filter((q) => q.slot === slot).forEach((q) => { queue.splice(queue.indexOf(q), 1); q.resolve(Buffer.alloc(0)); });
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
  function stopJobs(owner) { const set = jobsFor.get(owner); if (set) set.forEach((c) => { try { c.kill(); } catch (e) {} }); jobsFor.delete(owner); }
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
        jpg = await stripLane(slot, () => open() ? stripJpeg(file, from, to, n, w, u.searchParams.get('key') === '1', tok) : Promise.resolve(Buffer.alloc(0)));
        if (jpg.length) {
          stripCache.set(ck, jpg); stripBytes += jpg.length;
          while (stripCache.size > 60 || stripBytes > 40e6) { const old = stripCache.keys().next().value; stripBytes -= stripCache.get(old).length; stripCache.delete(old); }
        }
      }
      return jpg.length ? new Response(jpg, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' } }) : new Response('', { status: 404 });
    }
    if (u.host === 'f') { // one still frame: shelf-media://f/<token>?t=12.5&w=320
      const t = Math.max(0, Number(u.searchParams.get('t')) || 0), w = Math.min(1280, Math.max(64, Number(u.searchParams.get('w')) || 320));
      const slot = /^[a-z]{1,8}$/.test(u.searchParams.get('slot') || '') ? u.pathname + ':' + u.searchParams.get('slot') : null;
      const jpg = await frameLane(slot, () => open() ? frameJpeg(file, t, Math.round(w / 2) * 2, tok) : Promise.resolve(Buffer.alloc(0)));
      return jpg.length ? new Response(jpg, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } }) : new Response('', { status: 404 });
    }
    if (u.host !== 'v') return new Response('Not found', { status: 404 });
    const remote = remoteOpen.get(tok);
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
    const hex = /^#[0-9a-f]{6}$/i;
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
    const batch = newJournalPath();
    const { results } = await fileops.run(ops.slice(0, 20000), {
      library, mode, allowed: allowedSources, journalPath: batch,
      writePiece: (from, start, end, to) => require('./split').writePiece(from, start, end, to),
      // A video's loud start turned down (a new copy; see loudstart.js).
      quieten: (from, to, cut, tracks) => require('./loudstart').apply(from, to, cut, soundPlan(tracks)),
      // Its sound tracks: which to keep, which plays first, one added from another file (see audiotracks.js).
      retrack: (from, to, tracks) => require('./audiotracks').apply(from, to, soundPlan(tracks)),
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
      coverFor: (ref, size) => mb().cover(ref.release, ref.group, size),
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

  handle('shelf:canUndo', async () => !!(await newestUndoable()));
  handle('shelf:undo', async () => {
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
    if (!lookApproved.has(p) && !approvedMedia.has(p)) {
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
    if (onServerVideo(p) && Array.isArray(hints)) return suggestRemote(p, hints);
    const files = pickedVideos([p]);
    if (!files.length || !Array.isArray(hints)) throw new Error('Not a video you picked');
    const f = files[0];
    if (!lookApproved.has(f) && !approvedMedia.has(f)) {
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
    const files = pickedVideos(list.filter((f) => !onServerVideo(f))).concat(list.filter(onServerVideo));
    const ask = files.filter((f) => !lookApproved.has(f) && !approvedMedia.has(f));
    if (!ask.length) return files.length > 0;
    const remote = ask.some(onServerVideo);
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
  // jobs: [{ path, titles: [episode titles of that show] }]. A video on your Plex server (listed by Fix My
  // Plex Library) comes as { remote: its path there, titles } and is read over the SSH connection (remoteread.js).
  handle('shelf:readCards', async (jobs, how) => {
    if (!Array.isArray(jobs)) return {};
    const deep = !!(how && how.deep);
    const onServer = new Set(); // keys of videos on the server (their path there, never resolved on this PC)
    const keyOf = (j) => {
      if (typeof j.path === 'string') return path.resolve(j.path);
      const r = String(j.remote);
      if (plexFix.isListed(r) && P.VIDEO_EXT.includes(path.posix.extname(r).slice(1).toLowerCase())) { onServer.add(r); return r; }
      return null;
    };
    jobs = jobs.filter((j) => j && (typeof j.path === 'string' || typeof j.remote === 'string')).map((j) => Object.assign({}, j, { key: keyOf(j) })).filter((j) => j.key);
    const titlesFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.titles) ? j.titles.map(String).slice(0, 3000) : []]));
    // Each title's description and its place in the list (season x number), for matching what's heard.
    const aboutsFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.abouts) ? j.abouts.slice(0, 3000).map((a) => String(a || '').slice(0, 600)) : []]));
    const keysFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.keys) ? j.keys.slice(0, 3000).map(String) : []]));
    const seasonFor = new Map(jobs.map((j) => [j.key, Number.isInteger(j.season) ? j.season : null]));
    const runtimesFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.runtimes) ? j.runtimes.slice(0, 3000).map((m) => Math.max(0, Math.min(600, Number(m) || 0))) : []]));
    const nearFor = new Map(jobs.map((j) => [j.key, new Set(Array.isArray(j.near) ? j.near.map(String).slice(0, 200) : [])]));
    const showFor = new Map(jobs.map((j) => [j.key, String(j.show || '').slice(0, 200)]));
    const namedFor = new Map(jobs.map((j) => [j.key, /^\d{1,4}x\d{1,5}$/.test(String(j.named || '')) ? String(j.named) : null]));
    const okHere = new Set(pickedVideos([...titlesFor.keys()].filter((k) => !onServer.has(k))));
    const files = [...titlesFor.keys()].filter((k) => onServer.has(k) || okHere.has(k)).slice(0, 2000); // in the order asked (the list's order)
    if (!files.length) return {};
    const someOnServer = files.some((f) => onServer.has(f));
    const where = someOnServer
      ? [{ icon: 'lock', text: 'Videos on your Plex server: only the minutes Shelf needs are read, over your SSH connection' }, { icon: 'trash', text: 'Nothing is saved, and nothing is installed on the server' }]
      : [{ icon: 'lock', text: 'Happens on this computer. Nothing is uploaded' }, { icon: 'trash', text: 'Frames and sound are deleted straight away' }];
    // The closer look Shelf takes by itself straight after a read you said yes to (for the videos that read didn't
    // recognise) isn't asked about again: you already said Shelf may look inside them. (Deep Scan, when you click
    // it, still asks.) Videos on your server are always asked about.
    const followUp = deep && !!(how && how.followUp) && files.every((f) => !onServer.has(f) && lookApproved.has(f));
    const yes = followUp ? true : deep
      ? await askFirst(files, {
        kind: 'deep', ok: 'Deep Scan', title: n(files, 'Deep scan this video for its title cards?', 'Deep scan these # videos for their title cards?'),
        lead: 'Shelf takes a much closer look at every spot a title card could be, reading each one many ways.',
        points: where.concat([{ icon: 'clock', text: 'Takes a few minutes per video' }])
      })
      : await askFirst(files, {
        kind: 'cards', ok: 'Read Title Cards', title: n(files, 'Read this video’s title cards?', 'Read the title cards of # videos?'),
        lead: 'Shelf reads the words on a few still frames, and for shows that don’t show the episode’s name it listens to the first minutes, to find out which episodes ' + n(files, 'it holds.', 'they hold.'),
        points: where.concat([{ icon: 'clock', text: 'About 10–40 seconds per video' }])
      });
    if (!yes) return null;
    files.forEach((f) => { if (!onServer.has(f)) lookApproved.add(f); }); // you said yes to Shelf looking inside these
    const scan = scanner(); // loaded only when you use it
    cardCancel = false;
    const send = (msg) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:cardProgress', msg); };
    const out = {};
    // What Shelf learns about each show as it goes: a show whose first videos have no readable title card but
    // whose episodes were recognised by listening is only listened to from then on (much quicker).
    // It starts from what earlier scans of the show learned (see learnedPath). (A show only listened to is still read
    // for cards once each scan, so a wrong early judgement isn't kept for ever.)
    const learned = readLearned(), keepLast = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'number' && isFinite(x)).slice(-12) : []);
    const showSeen = new Map(); // show → { files, cards, heard, ... }
    const seenFor = (show) => {
      if (showSeen.has(show)) return showSeen.get(show);
      const k = (show && learned[show]) || {}, num = (x) => Math.max(0, Math.min(1e6, Math.floor(Number(x) || 0)));
      const s = {
        files: followUp ? num(k.files) : Math.min(num(k.files), 1), cards: num(k.cards), heard: num(k.heard), seasons: [], listened: num(k.listened), needMore: 0,
        words: new Map(Array.isArray(k.words) ? k.words.filter((w) => Array.isArray(w) && typeof w[0] === 'string').map((w) => [w[0], num(w[1])]) : []),
        looked: num(k.looked), onScreen: new Map(Array.isArray(k.onScreen) ? k.onScreen.filter((w) => Array.isArray(w) && typeof w[0] === 'string' && /^[a-z]{4,20}$/.test(w[0])).slice(0, 300).map((w) => [w[0], num(w[1])]) : []),
        firstCard: keepLast(k.firstCard), afterBlack: keepLast(k.afterBlack), afterQuiet: keepLast(k.afterQuiet), quietLen: keepLast(k.quietLen), quickAll: !!k.quickAll
      };
      showSeen.set(show, s);
      return s;
    };
    // (Saved after each video, so a scan stopped part way still teaches the next one.)
    const rememberShow = (show, s) => {
      if (!show) return;
      const words = [...s.words].filter(([, n]) => n >= Math.max(2, s.listened * 0.3)).sort((a, b) => b[1] - a[1]).slice(0, 300);
      const onScreen = [...s.onScreen].filter(([, n]) => n >= Math.max(2, s.looked * 0.15)).sort((a, b) => b[1] - a[1]).slice(0, 300);
      learned[show] = { at: Date.now(), files: s.files, cards: s.cards, heard: s.heard, listened: s.listened, words, looked: s.looked, onScreen, quickAll: s.quickAll,
        firstCard: keepLast(s.firstCard), afterBlack: keepLast(s.afterBlack), afterQuiet: keepLast(s.afterQuiet), quietLen: keepLast(s.quietLen) };
      try { writeLearned(learned); } catch (e) { /* not kept: the next scan learns it again */ }
    };
    // Words on screen in a good share of the show's videos (at least three) that were never their title: its credits
    // ("Story By Jennifer Keene" read as "Imperfect Storm"), its logo. They don't count towards a title (see matchCardText).
    const usualOnScreen = (s) => (s.looked >= 3 ? [...s.onScreen].filter(([, n]) => n >= Math.max(3, s.looked * 0.25)).sort((a, b) => b[1] - a[1]).slice(0, 200).map(([w]) => w) : []);
    const canListen = listener().ready();
    // The stretches to listen to: the start of each part without a title card read. One episode as long as the
    // video (Mythbusters, Dora): just its start. Several cartoons in one video: the start of each.
    const runSecs = scan.runSecs, partsIn = scan.partsIn; // (see scan.js)
    // This show's usual moment for something (the commonest of the last dozen; see scan.js usualMoment).
    const usualAt = (a, tol) => scan.usualMoment(a, tol);
    const lastFew = (a) => usualAt(a, 0.6);
    // How long after a silence this show's cards usually come, commonest first (at most three). Some shows always
    // wait the same moment (SpongeBob: 1.1-1.4 s); Phineas and Ferb waits 1, 4.5 or 10 s, depending on the episode.
    const usualGaps = (a) => {
      const groups = [];
      a.slice(-12).forEach((v, k) => { const g = groups.find((x) => Math.abs(x.v - v) <= 0.6); if (g) { g.n++; g.k = k; } else groups.push({ v, n: 1, k }); });
      return groups.sort((x, y) => y.n - x.n || y.k - x.k).slice(0, 3).map((g) => g.v);
    };
    function listenPlan(secs, usualMins, parts, found) {
      const d = secs || 1320;
      const one = !parts || parts <= 1 || partsIn(d, usualMins) === 1;
      const n = one ? 1 : parts;
      const plan = [];
      for (let k = 0; k < n; k++) if (!found.has(k)) plan.push({ part: k, from: k ? Math.max(0, (d * k) / n - 20) : 0 });
      return { n, plan };
    }
    // Listen to the first two minutes (where a show says what's in this episode); not sure yet, the next two too
    // (up to six minutes). → the match, or null.
    // skipBefore (seconds into the video, or null): what's said before it is the show's opening, not this episode (on a show
    // with title cards, everything before where its first card usually is: SpongeBob's theme song, "...under the sea", was
    // "20,000 Patties Under the Sea" with "patty" said once in the first minutes).
    const subread = require('./subread');
    const parThreads = Math.max(2, Math.min(6, Math.floor((os.cpus() || []).length / 2) || 2));
    if (!followUp) { lastMissed.clear(); lastHeard.clear(); }
    async function hear(src, from, entries, limit, seasons, seen, skipBefore, opts) {
      opts = opts || {};
      let heard = { text: '', lines: [] }, m = null;
      // Words said in most of this show's episodes so far (its opening, its hosts' names) don't tell them apart.
      const ignore = {};
      if (seen && seen.listened >= 3) for (const [w, n] of seen.words) if (n >= seen.listened * 0.5) ignore[w] = 1;
      // Fast path (~0.3 s, zero Whisper CPU): if this local video has embedded text subtitles or a sidecar .srt/.vtt,
      // match the exact human-transcribed dialogue for this part first!
      if (!/^https?:\/\//i.test(String(src)) && opts.subStream !== false) {
        const subLines = await subread.readSubs(src, scan.ffmpegPath(), opts.subStream).catch(() => null);
        if (subLines && subLines.length) {
          const partStart = Math.max(from, skipBefore || 0);
          const partEnd = opts.partEnd || limit || Infinity;
          // Try early dialogue first (first 5 min of the part), then full part if needed.
          const windows = [Math.min(partEnd, partStart + 300)];
          if (partEnd > partStart + 360) windows.push(partEnd);
          let maxSubLines = 0;
          for (const endAt of windows) {
            const subSlice = subread.sliceSubs(subLines, partStart, endAt);
            if (subSlice.lines.length > maxSubLines) maxSubLines = subSlice.lines.length;
            if (subSlice.lines.length < 3) continue;
            const sm = P.matchHeard(subSlice, entries, { seasons, ignore });
            // Full subtitle scripts have 3–5× more words than a short Whisper clip, so require a cleaner margin (>= 1.7,
            // or >= 1.4 when the episode's own title was spoken) to prevent incidental word hits like "special treat" -> "Treats!".
            const subClear = sm && (sm.margin >= 1.7 || (sm.titled && sm.margin >= 1.4));
            if (subClear && (!opts.namedKey || sm.entry.key === opts.namedKey || sm.margin >= 2.0)) {
              m = sm;
              if (seen && subSlice.text) { seen.listened++; for (const w of new Set(P.heardWords(subSlice.text.slice(0, 2500)))) seen.words.set(w, (seen.words.get(w) || 0) + 1); }
              if (sm.margin >= 1.9 || (opts.namedKey && sm.entry.key === opts.namedKey)) return m;
            }
          }
          if (m) return m;
          // If complete English subtitles already covered this part (>= 25 dialogue lines) and didn't clearly match any
          // episode, don't waste 15-30 s running Whisper on a noisier subset of the exact same dialogue (which can
          // trigger false matches on incidental lines like "delicious treat" -> "Treats!").
          if (opts.subsOnly || maxSubLines >= 25) return null;
        } else if (opts.subsOnly) return null;
      } else if (opts.subsOnly) return null;
      if (!canListen) return null;
      // Start with 60 s at the start of an episode (fast on shows like MythBusters whose cold open names the myths);
      // use 120 s first for later cartoons (from > 0, where the first 20 s may still be the previous cartoon) or shows
      // whose opening theme fills the first minute (Dora).
      // (The first stretch, when it was listened to ahead of time, is used as it was taken: the show could have taught
      // Shelf to start with two minutes in the meantime, and the minute already heard was then heard again.)
      const preDur = opts.pre && opts.pre.from === from && from === 0 ? opts.pre.dur : 0;
      const fast60 = preDur ? preDur === 60 : from === 0 && !(seen && seen.listened >= 2 && seen.needMore >= 2);
      const chunks = fast60 ? [[0, 60], [60, 60], [120, 120], [240, 120]] : [[0, 120], [120, 120], [240, 120]];
      let usedIdx = 0;
      for (const [ci, [off, dur]] of chunks.entries()) {
        if (cardCancel) break;
        const at = from + off;
        if (limit && at >= limit - 30) break;
        usedIdx = ci;
        // (Listened to ahead of time, unless that was skipped, for a video with subtitles, or failed: then now.)
        const early = ci === 0 && opts.pre && opts.pre.from === at && opts.pre.dur === dur ? await opts.pre.p : null;
        const h0 = early && !early.notHeard ? early : await listener().listen(src, at, dur, opts.threads ? { threads: opts.threads } : undefined);
        const kept = skipBefore != null ? (h0.lines || []).filter((l) => l.t >= skipBefore) : null;
        const h = kept ? { text: kept.map((l) => l.text).join(' '), lines: kept } : h0;
        heard = { text: (heard.text + ' ' + h.text).trim(), lines: heard.lines.concat(h.lines) };
        // (An answer from the first minutes isn't lost when two more minutes bring another episode's words level with it:
        // the last answer found stands, unless a later one replaces it — except when the file's name already gives an
        // episode and listening longer makes a cold-open mismatch no longer clear, as in Dora's "Lost and Found".)
        const nextM = P.matchHeard(heard, entries, { seasons, ignore });
        m = nextM || (opts.namedKey && m && m.entry.key !== opts.namedKey ? null : m);
        // Stop early on a clear margin (or as soon as what's heard agrees with the episode named in the file's title).
        // When what's heard disagrees with an episode explicitly named in the file's title, listen through the full
        // window so a brief intro gag ("playing hide and seek" in "Lost and Found") can't overrule the real episode.
        if (m && ((!opts.namedKey && m.margin >= 2) || (opts.namedKey && m.entry.key === opts.namedKey))) break;
      }
      // Mid-episode Whisper rescue: if 0..6 min yielded no match on a longer single-episode video (e.g. long cold open
      // or musical intro), probe 90 s near the middle where the episode's core plot is always discussed.
      if (!m && !cardCancel && from === 0 && !opts.multiPart && limit && limit >= 900) {
        const midAt = Math.round(limit * 0.42);
        if (midAt > 360 && midAt + 90 < limit - 30) {
          const hm = await listener().listen(src, midAt, 90, opts.threads ? { threads: opts.threads } : undefined).catch(() => null);
          if (hm && hm.text) {
            heard = { text: (heard.text + ' ' + hm.text).trim(), lines: heard.lines.concat(hm.lines || []) };
            m = P.matchHeard(heard, entries, { seasons, ignore });
          }
        }
      }
      if (seen && fast60 && usedIdx > 0) seen.needMore++;
      if (seen && heard.text) { seen.listened++; for (const w of new Set(P.heardWords(heard.text.slice(0, 2500)))) seen.words.set(w, (seen.words.get(w) || 0) + 1); }
      return m;
    }
    // While one video's frames are being read, the next one's still moments are found (that part is mostly the
    // video tool decoding, and reading is mostly the text reader): about a third quicker for a folder of videos.
    // For audio-only shows (MythBusters, Dora), pre-listen to the next video's first chunk in parallel on half the cores.
    // (Videos on this computer only; one on the server is fetched over SSH and read only when it's its turn.)
    const ahead = new Map(); // file → { secs, stills, loud, preListen }
    // (Not for a show whose title cards the quick look found in its last video: its thumbnails are seldom needed.)
    function prepareAhead(f, audioOnly) {
      if (!f || onServer.has(f) || ahead.has(f) || deep) return;
      const sn = seenFor(showFor.get(f));
      const mins = (runtimesFor.get(f) || []).filter((m) => m > 0).sort((a, b) => a - b), usual = mins.length ? mins[mins.length >> 1] : 0;
      const p = probe.duration(f).then((secs) => {
        const loud = require('./loudstart').measure(f, secs).catch(() => null);
        const metaP = subread.probeMeta(f, scan.ffmpegPath()).catch(() => ({ chapters: [], subStream: null }));
        if (audioOnly && canListen) {
          const dur = sn && sn.listened >= 2 && sn.needMore >= 2 ? 120 : 60;
          const lp = metaP.then((meta) => (meta.subStream != null ? { text: '', lines: [], notHeard: true } : listener().listen(f, 0, dur, { threads: parThreads }).catch(() => ({ text: '', lines: [], notHeard: true }))));
          return { secs, n: 1, loud, metaP, stills: null, preListen: { from: 0, dur, p: lp } };
        }
        const n = partsFor(f, secs, usual);
        // Pre-warm silent gaps (cached by scan.js), chapters/subtitles meta, and loudstart for every local video;
        // only pre-decode full thumbnails when this show's last video needed them.
        const wins = scan.windowsFor(secs, n);
        const wantQuiet = !(sn && sn.cards >= 3 && !sn.afterQuiet.length);
        if (wantQuiet) wins.forEach((w) => scan.quietGaps(f, w.from, w.len).catch(() => {}));
        const needStills = sn && sn.files >= 1 && sn.cards > 0 && !sn.quickAll;
        return { secs, n, loud, metaP, stills: needStills ? scan.prepareStills(f, secs, n) : null, preListen: null };
      });
      p.catch(() => {});
      ahead.set(f, p);
    }
    // How many episodes the video holds, by the show's usual episode length (one: only its start has a title card). 0 when
    // the list gives no lengths: then by the video's length alone.
    // The file's name gives one episode by its title, a special as long as the video (clearly longer than the show's usual
    // one): it has one title card, at its start, so only the start is looked at (and listened to). Searching the rest of an
    // hour-long special for the cards of cartoons that aren't there took two minutes or more. (Not a Deep Scan: that looks
    // everywhere.)
    function partsFor(f, secs, usual) {
      const n = partsIn(secs, usual), named = namedFor.get(f), fk = keysFor.get(f) || [], k = named ? fk.indexOf(named) : -1;
      const m = k >= 0 ? (runtimesFor.get(f) || [])[k] : 0;
      return !deep && n > 1 && m && usual && m >= usual * 1.4 && runSecs(m) >= secs * 0.7 && runSecs(m) <= secs * 1.15 ? 1 : n;
    }
    // proxy: the reader for videos on the server (null when there are none, or the server couldn't be reached: why).
    async function readAll(proxy, why) {
      for (let i = 0; i < files.length && !cardCancel; i++) {
        await readOne(i, proxy, why);
      }
    }
    async function readOne(i, proxy, why) {
      {
        const f = files[i], remote = onServer.has(f);
        const mins = runtimesFor.get(f) || [];
        const entries = titlesFor.get(f).map((name, n) => ({ name, number: n + 1, season: 1, runtime: mins[n] || null }));
        const near = entries.filter((e) => nearFor.get(f).has(e.name));
        // The episodes of the season the file's name gives and those either side (a card from further away must be
        // read almost perfectly; see matchCardText). Season 0 (Specials) often holds real-season specials on disk,
        // so never constrain Season 0 files to Season 0/1 DVD extras.
        const sn0 = seasonFor.get(f), fk = keysFor.get(f) || [];
        const inSeason = sn0 == null || sn0 === 0 ? null : entries.filter((e, n) => Math.abs(+String(fk[n] || '').split('x')[0] - sn0) <= 1);
        // The show's usual episode length (the middle one of those listed), which a double-length episode stands out from.
        const known = mins.filter((m) => m > 0).sort((a, b) => a - b), usual = known.length ? known[known.length >> 1] : 0;
        let src = null, secs = null;
        try {
          if (remote) {
            if (!proxy) throw new Error(why || 'Couldn’t reach your Plex server.');
            src = await proxy.add(f).catch((e) => { throw new Error(require('./server').friendly(e, '').message); });
          }
          const pre = ahead.get(f); ahead.delete(f);
          var made = pre ? await pre.catch(() => null) : null;
          secs = made ? made.secs : src ? await probe.duration(f, src.fh) : await probe.duration(f);
        } catch (e) {
          out[f] = { secs, error: String(e.message || e).slice(0, 200) };
          send({ kind: 'file', path: f, index: i, total: files.length, result: out[f], stopped: cardCancel });
          return;
        }
        send({ kind: 'start', path: f, index: i, total: files.length, file: remote ? path.posix.basename(f) : path.basename(f) });
        let last = 0;
        const seen = seenFor(showFor.get(f));
        const foundParts = new Set(), foundSeasons = new Set(), foundNames = [];
        const notTitle = usualOnScreen(seen);
        // Two videos of this show in, no title card read, but listening worked: just listen.
        // (An automatic Deep Scan follow-up for such a show has nothing new to try: the normal pass already listened.)
        const skipCards = canListen && (!deep || followUp) && seen.files >= 2 && seen.cards === 0 && seen.heard > 0;
        if (skipCards && deep && followUp) return;
        try {
          // How many episodes the video holds, by the show's usual episode length (one: only its start has a title
          // card). 0 when the list gives no lengths: then by the video's length alone.
          const nParts = partsFor(f, secs, usual);
          // Never an episode this video can't be (see parser.js tooShortFor; this list numbers every episode as season 1).
          const realSeason = new Map(entries.map((e, n) => [e, +String(fk[n] || '').split('x')[0]]));
          const notShort = (e) => !P.tooShortFor({ runtime: e.runtime, season: realSeason.get(e) }, secs / 60, sn0);
          const cardList = entries.filter(notShort), cardNear = near.filter(notShort), cardIn = inSeason && inSeason.filter(notShort);
          // A loud start (see below), measured meanwhile during the normal pass (Deep Scan keeps the normal pass's result).
          const loud = src || deep ? Promise.resolve(undefined) : (made && made.loud) || require('./loudstart').measure(f, secs).catch(() => null);
          // The next video's still moments (or first audio chunk on audio-only shows), prepared meanwhile.
          const audioOnlyNext = skipCards || (seen.files >= 1 && seen.cards === 0 && seen.heard > 0);
          prepareAhead(files[i + 1], audioOnlyNext);
          const missedParts = deep && followUp ? lastMissed.get(f) || null : null;
          // Listening metadata prepared up front so scanFile can try listening for a missed later cartoon before
          // running the expensive 360 s "later" search and 66-frame sweep (reusing the result so we never listen twice).
          const titles = titlesFor.get(f), abouts = aboutsFor.get(f), keys = keysFor.get(f);
          const nearSet = nearFor.get(f), sn = seasonFor.get(f), allIdx = titles.map((x, k) => k);
          const share = (ks) => ks.filter((k) => abouts[k]).length / Math.max(1, ks.length);
          const seasonOf = (k) => +String(keys[k]).split('x')[0];
          const describedNow = () => {
            if (foundSeasons.size) return share(allIdx.filter((k) => foundSeasons.has(seasonOf(k))));
            if (nearSet.size) return share(allIdx.filter((k) => nearSet.has(titles[k])));
            if (sn != null) return Math.max(0, ...[sn - 1, sn, sn + 1].map((x) => allIdx.filter((k) => seasonOf(k) === x)).filter((ks) => ks.length).map(share));
            return share(allIdx);
          };
          // Container metadata (chapters + embedded text subtitle stream, ~40 ms cached, local files only).
          const meta = !src ? await ((made && made.metaP) || subread.probeMeta(f, scan.ffmpegPath())).catch(() => ({ chapters: [], subStream: null })) : { chapters: [], subStream: null };
          const canDialogue = canListen || meta.subStream != null;
          const hearList = canDialogue ? titles.map((name, k) => ({ name, about: abouts[k] || '', key: keys[k] || '', season: +String(keys[k] || '').split('x')[0] || 0, number: k + 1 })) : null;
          const triedListen = new Set(), earlyHeard = [];
          const tryListenPart = !canDialogue || deep || skipCards ? null : async (part, subsOnly) => {
            if (cardCancel || triedListen.has(part) || describedNow() < 0.3) return false;
            const winCount = scan.windowsFor(secs, nParts).length;
            if (winCount <= 1 || partsIn(secs, usual) === 1) return false;
            const from = Math.max(0, (secs * part) / winCount - 20);
            const partEnd = Math.min(secs || Infinity, (secs * (part + 1)) / winCount);
            if (!subsOnly) { triedListen.add(part); send({ kind: 'listen', path: f, index: i, total: files.length, part }); }
            const nearName = sn0 != null && sn0 > 0 ? seen.seasons.filter((n) => Math.abs(n - sn0) <= 1) : seen.seasons;
            const favour = sn0 != null && sn0 > 0 ? (seen.heard >= 2 ? nearName.concat(sn0) : [sn0]) : seen.heard >= 2 ? seen.seasons : null;
            let m = null;
            try { m = await hear(src ? src.url : f, from, hearList, secs, favour, seen, null, { namedKey: namedFor.get(f) || null, subStream: meta.subStream, partEnd, multiPart: true, subsOnly: !!subsOnly }); } catch (e) { return false; }
            if (!m && subsOnly) return false;
            triedListen.add(part);
            let hm = lastHeard.get(f); if (!hm) { hm = new Map(); lastHeard.set(f, hm); }
            if (!m) { hm.set(part, null); return false; }
            seen.heard++; seen.seasons.push(m.entry.season);
            const rec = { part, t: m.line ? m.line.t : Math.round(from), start: Math.round(from), texts: [], heard: { name: m.entry.name, key: m.entry.key, quote: m.line ? m.line.text : '', words: m.words, score: m.score, margin: m.margin, titled: !!m.titled, alts: m.alts || [] } };
            hm.set(part, rec);
            earlyHeard.push(rec);
            send({ kind: 'found', path: f, index: i, total: files.length, t: m.line ? m.line.t : from, part, title: m.entry.name, heard: true });
            // Only skip the expensive later/sweep scan when listening clearly identified a NEW in-season episode
            // (not the earlier cartoon still running past the midpoint, as in "Back to the Past").
            const inWinSeason = sn0 == null || sn0 === 0 || Math.abs(m.entry.season - sn0) <= 1;
            const isDup = foundNames.includes(m.entry.name);
            return !isDup && inWinSeason && (m.margin >= 2 || m.titled || (m.score >= 15 && m.margin >= 1.7));
          };
          const fcRecent = seen.firstCard.slice(-12);
          const fcTop = usualAt(fcRecent, 2);
          // A show has a fixed first-card timestamp (SpongeBob ~46 s, Phineas & Ferb ~55 s) when cards cluster tightly
          // within ±2 s. When 3+ recent cards are scattered across a variable cold open (e.g. 127–226 s, largest ±2 s
          // cluster < 40%), don't lock cardAt/budget onto one accidental timestamp; instead guide rankRuns with median.
          const fcCluster = fcTop != null ? fcRecent.filter((v) => Math.abs(v - fcTop) <= 2).length : 0;
          const cardAtLearned = fcTop != null && (fcRecent.length < 3 || fcCluster >= Math.ceil(fcRecent.length * 0.4)) ? fcTop : null;
          const fcSorted = !cardAtLearned && fcRecent.length >= 2 ? fcRecent.slice().sort((a, b) => a - b) : null;
          const cardLikelyLearned = fcSorted ? fcSorted[fcSorted.length >> 1] : null;
          const r = skipCards ? { texts: [], parts: 0 } : await scan.scanFile(src ? src.url : f, secs, {
            deep, followUp: !!followUp, missedParts, maxParts: nParts, stills: made && made.n === nParts ? made.stills : null,
            chapters: meta.chapters,
            // Where the first title card was in this show's other videos (the middle of the last few).
            cardAt: cardAtLearned, cardAtAlso: cardAtLearned != null ? scan.usualMoments(seen.firstCard, 2).slice(1) : [], cardLikely: cardLikelyLearned,
            // How long after a fade to black, and after a silence (and how long that was), this show's cards were.
            cardAfterBlack: lastFew(seen.afterBlack), cardAfterQuiet: usualGaps(seen.afterQuiet), cardQuietLen: lastFew(seen.quietLen),
            // The quick look a moment after the silences, unless this show's cards never come after one. (Not for a video
            // on your server: hearing the silences reads the same minutes of video the picture search then reads again,
            // so over SSH it nearly doubled what's fetched, more than the whole file.)
            quick: !src && !(seen.cards >= 3 && !seen.afterQuiet.length),
            // Skip late 4..9 min visual fallback on shows already known to have no readable cards (audio-only shows).
            skipLate: seen.files >= 2 && seen.cards === 0 && seen.heard > 0,
            isMatch: (texts) => P.matchCardText(texts, cardList, cardNear, showFor.get(f), cardIn, notTitle),
            // How long the list says an episode is (a shorter one than usual leaves room for another cartoon after it).
            minutesOf: (hit) => (hit && hit.entry && hit.entry.runtime) || null,
            // An episode as long as the video (give or take the credits), and clearly longer than the show's usual one:
            // it's the only one in there. Online lists get lengths wrong (TVmaze has 11-minute "Squid's Day Off" at
            // 30), so one listed as longer than the whole video, or a show listing every cartoon at the half-hour's
            // length, never stops the search early.
            fillsVideo: (hit) => {
              const m = hit && hit.entry && hit.entry.runtime;
              return !!(m && usual && m >= usual * 1.4 && runSecs(m) >= secs * 0.7 && runSecs(m) <= secs * 1.15);
            },
            tryListen: tryListenPart,
            cancelled: () => cardCancel,
            // What Shelf is looking at right now (a small picture, only sent to this window) and what it found.
            onPeek: (pk) => send({ kind: 'peek', path: f, index: i, total: files.length, t: pk.t, part: pk.part, image: { w: pk.image.w, h: pk.image.h, data: pk.image.data } }),
            onFound: (fd) => { foundParts.add(fd.part); foundNames.push(fd.hit.entry.name); if (fd.part === 0) seen.firstCard.push(fd.t); if (fd.afterBlack != null) seen.afterBlack.push(fd.afterBlack); if (fd.afterQuiet != null) { seen.afterQuiet.push(fd.afterQuiet); seen.quietLen.push(fd.quietLen); } const fk = String((keysFor.get(f) || [])[fd.hit.entry.number - 1] || '').split('x')[0]; if (fk) foundSeasons.add(+fk); send({ kind: 'found', path: f, index: i, total: files.length, t: fd.t, part: fd.part, title: fd.hit.entry.name }); },
            onProgress: (frac) => { const now = Date.now(); if (now - last > 150 || frac >= 1) { last = now; send({ kind: 'step', path: f, index: i, total: files.length, frac }); } }
          });
          if (earlyHeard.length) r.texts.push(...earlyHeard);
          let parts = r.parts || scan.windowsFor(secs, nParts).length;
          if (!deep && !skipCards) {
            const mp = new Set();
            for (let pi = 0; pi < parts; pi++) if (!foundParts.has(pi)) mp.add(pi);
            if (mp.size) lastMissed.set(f, mp); else lastMissed.delete(f);
          }
          seen.files++; if (foundParts.size) seen.cards++;
          // (Every card found in it was found by the quick look.)
          seen.quickAll = foundParts.size > 0 && (r.quickHits || 0) >= foundParts.size;
          // What else this video read on screen (each word once), towards the show's usual words. (Not a Deep Scan's: it
          // reads far more frames than a scan usually does, credits and all.)
          const readings = r.texts.flatMap((x) => x.texts || []);
          if (!deep && readings.length) {
            seen.looked++;
            for (const w of P.otherCardWords(readings, foundNames)) seen.onScreen.set(w, (seen.onScreen.get(w) || 0) + 1);
            // (Most of it is one-off jumble: only the commonest are kept once there are many.)
            if (seen.onScreen.size > 4000) seen.onScreen = new Map([...seen.onScreen].sort((a, b) => b[1] - a[1]).slice(0, 2000));
          }
          // Parts without a title card: listen to their start.
          // (Only when the list describes the episodes around this one: there's nothing to match words with otherwise,
          // as for SpongeBob's seventh season on TVmaze, and listening would only take time.)
          const described = describedNow();
          if (canDialogue && !cardCancel && described >= 0.3) {
            const lp = listenPlan(secs, usual, skipCards ? 1 : parts, foundParts);
            const prevHeard = deep && followUp ? lastHeard.get(f) : null;
            for (const p of lp.plan) {
              if (cardCancel) break;
              if (triedListen.has(p.part)) continue;
              if (prevHeard && prevHeard.has(p.part)) {
                const cached = prevHeard.get(p.part);
                if (cached) {
                  r.texts.push(cached);
                  send({ kind: 'found', path: f, index: i, total: files.length, t: cached.t, part: p.part, title: cached.heard.name, heard: true });
                }
                continue;
              }
              send({ kind: 'listen', path: f, index: i, total: files.length, part: p.part });
              // Once two of the show's files are recognised, the seasons they're in count a little extra.
              // (Stopped, or the sound couldn't be read: the cards already read in this video are kept.)
              let m = null;
              // (Its first part: skip a short opening theme song <= 65 s before the first title card; never discard
              // a 2–4 minute cold open where the episode's plot dialogue starts right at 0 s!)
              const rawOpening = p.part === 0 && !p.from && seen.cards >= 1 && seen.firstCard.length ? Math.min(...scan.usualMoments(seen.firstCard, 2)) - 2 : null;
              const opening = rawOpening != null && rawOpening <= 65 ? rawOpening : null;
              // The seasons to favour: those the show's other files were heard in, and the one the file's name gives, when it
              // gives one (then only the heard seasons next to it count). In a season 6 folder, three rough hearings of season 4
              // episodes once favoured season 4, and "Toy Store of Doom", heard clearly in S06E20, was passed over; but ten
              // MythBusters files heard in seasons 1 and 2 keep a plane-crash story in season 13 from drowning out season 1's.
              const nearName = sn0 != null && sn0 > 0 ? seen.seasons.filter((n) => Math.abs(n - sn0) <= 1) : seen.seasons;
              const favour = sn0 != null && sn0 > 0 ? (seen.heard >= 2 ? nearName.concat(sn0) : [sn0]) : seen.heard >= 2 ? seen.seasons : null;
              const partEnd = lp.n > 1 && secs ? Math.min(secs, (secs * (p.part + 1)) / lp.n) : secs;
              const hearOpts = {
                pre: p.part === 0 && made && made.preListen ? made.preListen : null,
                threads: audioOnlyNext && files[i + 1] && !onServer.has(files[i + 1]) ? parThreads : null,
                namedKey: namedFor.get(f) || null,
                subStream: meta.subStream,
                partEnd,
                multiPart: lp.n > 1
              };
              try { m = await hear(src ? src.url : f, p.from, hearList, secs, favour, seen, opening, hearOpts); } catch (e) { if (cardCancel) break; }
              let hm2 = !deep ? lastHeard.get(f) : null;
              if (!deep && !hm2) { hm2 = new Map(); lastHeard.set(f, hm2); }
              if (!m) { if (hm2) hm2.set(p.part, null); continue; }
              seen.heard++; seen.seasons.push(m.entry.season);
              const rec2 = { part: p.part, t: m.line ? m.line.t : Math.round(p.from), start: Math.round(p.from), texts: [], heard: { name: m.entry.name, key: m.entry.key, quote: m.line ? m.line.text : '', words: m.words, score: m.score, margin: m.margin, titled: !!m.titled, alts: m.alts || [] } };
              if (hm2) hm2.set(p.part, rec2);
              r.texts.push(rec2);
              send({ kind: 'found', path: f, index: i, total: files.length, t: m.line ? m.line.t : p.from, part: p.part, title: m.entry.name, heard: true });
            }
            if (lp.n === 1 && r.texts.some((x) => x.heard) && !foundParts.size) parts = 1; // one episode, heard
          }
          // (With the show's usual words, which the window leaves out when it judges these readings again.)
          out[f] = { secs, parts, texts: r.texts, notTitle: usualOnScreen(seen) };
          // A loud start (the Nickelodeon logo before a SpongeBob episode): where it is and how much to turn it down,
          // for Rename Now. (Videos on this computer; about a second each.)
          if (!src && !deep && !cardCancel) out[f].loudStart = await loud;
        } catch (e) {
          out[f] = { secs, error: String(e.message || e).slice(0, 200) };
        } finally {
          if (src) await src.done();
        }
        if (!deep) rememberShow(showFor.get(f), seen); // (Deep Scan reads everything anyway, and isn't how this show usually goes)
        send({ kind: 'file', path: f, index: i, total: files.length, result: out[f], stopped: cardCancel });
      }
    }
    send({ kind: 'queue', paths: files, total: files.length });
    try {
      if (!someOnServer) await readAll(null);
      else {
        let opened = false;
        try {
          // The reader lives only while this scan runs, on the connection Send to Plex uses.
          await plexSend.withSession(async (s) => {
            opened = true;
            const proxy = await require('./remoteread').open(s.sftp);
            try { await readAll(proxy); } finally { await proxy.close(); }
          });
        } catch (e) {
          if (opened) throw e;
          await readAll(null, require('./server').friendly(e, (plexSend.cfg() || {}).host || '').message); // this PC's videos still get read
        }
      }
    } finally {
      scan.stopOcrSoon(); // kept ready for a minute, in case you read more
      send({ kind: 'end', total: files.length, stopped: cardCancel });
    }
    return out;
  });

  // ---- Split window ----
  // also: other videos you'll step through with "Save & Next" — asked about together, once.
  const approvedMedia = new Set();
  // A video on your Plex server that Fix My Plex Library listed: played and pictured straight from the server
  // through the reader title cards use (over your SSH connection, into memory only; nothing is saved or
  // installed). The connection is held only while the window is open.
  const remoteOpen = new Map(); // token → { ext, release() }
  const onServerVideo = (p) => typeof p === 'string' && plexFix.isListed(p) && P.VIDEO_EXT.includes(path.posix.extname(p).slice(1).toLowerCase());
  async function openRemote(p, also) {
    if (!approvedMedia.has(p)) {
      const batch = [p].concat(Array.isArray(also) ? also.filter(onServerVideo).slice(0, 500) : []);
      const yes = await askFirst(batch, {
        kind: 'open', ok: 'Open Video', title: n(batch, 'Inspect this video?', 'Inspect these # videos?'),
        lead: 'Shelf plays the video from your Plex server in its own window, so you can see which episodes it holds and mark their title cards.',
        points: [{ icon: 'lock', text: 'Played over your SSH connection, only the parts you watch' }, { icon: 'trash', text: 'Nothing is saved, and nothing is installed on the server' }, { icon: 'keep', text: 'Nothing changes until you click Rename Now' }]
      });
      if (!yes) return null;
      batch.forEach((f) => approvedMedia.add(f));
    }
    let release = null;
    const src = await new Promise((resolve, reject) => {
      plexSend.withSession((s) => new Promise((done) => {
        require('./remoteread').open(s.sftp).then((proxy) => proxy.add(p).then((one) => {
          release = () => { Promise.resolve(one.done()).catch(() => {}).then(() => proxy.close()).catch(() => {}).then(done); };
          resolve(one);
        }, (e) => { proxy.close().catch(() => {}); done(); reject(e); }), (e) => { done(); reject(e); });
      })).catch(reject);
    }).catch((e) => { throw new Error(require('./server').friendly(e, (plexSend.cfg() || {}).host || '').message); });
    const token = crypto.randomBytes(16).toString('hex');
    mediaTokens.set(token, src.url);
    remoteOpen.set(token, { ext: path.posix.extname(p).slice(1).toLowerCase(), release });
    try {
      return { token, secs: await probe.duration(p, src.fh), fps: await frameRate(src.url), remote: true }; // (split points: splitSuggest reads it the same way)
    } catch (e) {
      // The window never gets this token, so nothing would close it: let go of the server connection now (holding it
      // would make every later server action wait until Shelf restarted).
      mediaTokens.delete(token); remoteOpen.delete(token);
      if (release) release();
      throw e;
    }
  }
  handle('shelf:openSplit', async (p, also) => {
    if (onServerVideo(p)) return openRemote(p, also);
    const files = pickedVideos([p]);
    if (!files.length) throw new Error('Not a video you picked');
    if (approvedMedia.has(files[0])) {
      const token0 = crypto.randomBytes(16).toString('hex');
      mediaTokens.set(token0, files[0]);
      return { token: token0, secs: await probe.duration(files[0]), fps: await frameRate(files[0]) };
    }
    const batch = pickedVideos([p].concat(Array.isArray(also) ? also.slice(0, 500) : []));
    const yes = await askFirst(batch, {
      kind: 'open', ok: 'Open Video', title: n(batch, 'Inspect this video?', 'Inspect these # videos?'),
      lead: 'Shelf plays the video in its own window, so you can see which episodes it holds, where each one starts, and split it if you want.',
      points: [{ icon: 'keep', text: 'Nothing changes until you click Rename Now' }, { icon: 'keep', text: 'Your original file is always kept' }, { icon: 'lock', text: 'Nothing leaves this computer' }]
    });
    if (!yes) return null;
    batch.forEach((f) => approvedMedia.add(f)); // "Save & Next" won't ask again for these
    const token = crypto.randomBytes(16).toString('hex');
    mediaTokens.set(token, files[0]);
    return { token, secs: await probe.duration(files[0]), fps: await frameRate(files[0]) };
  });
  // endBatch: you closed the window (not "Save & Next"), so the next video asks again.
  // A still frame of a video open in Check Episodes (fetched once, kept by that window).
  // The words on one frame of the video open in Inspect (to suggest whose title card it is). Read on this computer;
  // the frame isn't kept.
  handle('shelf:mediaRead', async (token, t) => {
    const f = mediaTokens.get(String(token));
    if (!f) return [];
    const scan = scanner(), at = Math.max(0, Number(t) || 0), out = [];
    try {
      for (const [full, w] of [[true, 480], [false, 960]]) {
        const imgs = await scan.frameVariants(f, at, full, w);
        for (const x of await scan.readMany(imgs)) if (x.replace(/[^A-Za-z]/g, '').length >= 3) out.push(x.slice(0, 300));
      }
    } catch (e) { /* nothing read */ }
    scan.stopOcrSoon();
    return out.slice(0, 40);
  });
  handle('shelf:mediaFrame', async (token, t, w) => {
    const f = mediaTokens.get(String(token));
    if (!f) return null;
    const jpg = await frameLane(null, () => mediaTokens.has(String(token)) ? frameJpeg(f, Math.max(0, Number(t) || 0), Math.min(640, Math.max(96, Math.round((Number(w) || 320) / 2) * 2)), String(token)) : Promise.resolve(Buffer.alloc(0)));
    return jpg && jpg.length ? new Uint8Array(jpg) : null;
  });
  handle('shelf:closeSplit', async (token, endBatch) => {
    const tok = String(token), remote = remoteOpen.get(tok);
    mediaTokens.delete(tok); stopJobs(tok);
    if (remote) { remoteOpen.delete(tok); remote.release(); } // lets go of the server connection
    if (endBatch !== false) approvedMedia.clear();
    return true;
  });
  // Suggested cuts. hints: [{ card: seconds } | { est: seconds }], one per cut.
  handle('shelf:splitSuggest', async (token, hints) => {
    const file = mediaTokens.get(String(token));
    if (!file || !Array.isArray(hints)) throw new Error('This split window has closed');
    const split = require('./split');
    const out = [];
    for (const h of hints.slice(0, 5)) {
      if (h && Number.isFinite(h.card)) out.push(Object.assign({ from: 'card' }, await split.cutBefore(file, h.card)));
      else if (h && Number.isFinite(h.est)) out.push(Object.assign({ from: 'estimate' }, await split.cutNear(file, h.est)));
      else out.push(null);
    }
    return out;
  });
  // Lossless cuts land on keyframes: the keyframes and quiet moments around a time.
  handle('shelf:splitAround', async (token, t) => {
    const file = mediaTokens.get(String(token));
    if (!file) throw new Error('This split window has closed');
    t = Number(t) || 0;
    return require('./split').quietAndKeys(file, Math.max(0, t - 20), t + 20);
  });

  // ---- A video's sound tracks (English, Hindi…): see audiotracks.js ----
  const videoOk = (p) => typeof p === 'string' && allowedSources.has(path.resolve(p)) && P.VIDEO_EXT.includes(path.extname(p).slice(1).toLowerCase());
  // Files you picked to take a sound track from (only these can be read for it).
  const soundSources = new Set();
  // A plan from the window, made safe: a track added from another file only from one you picked.
  function soundPlan(t) {
    if (!t) return null;
    if (t.add && !soundSources.has(path.resolve(String(t.add.file || '')))) throw new Error('Pick the file to take the sound track from again.');
    return t;
  }
  handle('shelf:audioTracks', async (file) => {
    if (!videoOk(file)) throw new Error('That file isn’t one you added.');
    const r = await require('./audiotracks').list(path.resolve(file));
    return { tracks: r.tracks, secs: r.secs };
  });
  // "Add a Sound Track from Another File…": you pick the file; its tracks come back (then alignAudio lines one up).
  handle('shelf:pickAudioSource', async (video) => {
    if (!videoOk(video)) throw new Error('That file isn’t one you added.');
    const r = await dialog.showOpenDialog(win, { title: 'Pick the same episode or movie with the sound track you want', defaultPath: path.dirname(video),
      properties: ['openFile'], filters: [{ name: 'Videos and sound', extensions: P.VIDEO_EXT.concat(['mka', 'm4a', 'aac', 'ac3', 'eac3', 'dts', 'flac', 'opus', 'ogg', 'mp3', 'wav']) }] });
    if (r.canceled || !r.filePaths.length) return null;
    const file = path.resolve(r.filePaths[0]);
    if (file === path.resolve(video)) throw new Error('That’s this video itself. Pick another copy of it, with the language you want.');
    soundSources.add(file);
    const l = await require('./audiotracks').list(file);
    return { file, name: path.basename(file), tracks: l.tracks, secs: l.secs };
  });
  handle('shelf:alignAudio', async (video, other, n) => {
    if (!videoOk(video) || !soundSources.has(path.resolve(String(other || '')))) throw new Error('Pick the file again.');
    return require('./audiotracks').align(path.resolve(video), path.resolve(other), Math.max(0, Math.min(63, Number(n) || 0)));
  });

  // ---- Convert Videos: smaller, or another format or size, on the graphics card (see desktop/videoconvert.js) ----
  // Only videos you added to Shelf, or picked in the Convert window, can be converted; only a folder you picked there
  // can be written to (besides each video's own folder).
  const convertSources = new Set();
  let convertFolder = null;
  const vc = () => require('./videoconvert');
  const convertOk = (p) => typeof p === 'string' && (allowedSources.has(path.resolve(p)) || convertSources.has(path.resolve(p))) && P.VIDEO_EXT.includes(path.extname(p).slice(1).toLowerCase());
  const vcSend = (m) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:vcProgress', m); };
  const vcCodec = (c) => (['h264', 'hevc', 'av1'].includes(c) ? c : 'hevc');
  handle('shelf:vcEncoders', () => vc().encoders());
  handle('shelf:vcPick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Pick the videos to convert', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Videos', extensions: P.VIDEO_EXT }] });
    if (r.canceled) return [];
    return r.filePaths.map((f) => path.resolve(f)).filter((f) => P.VIDEO_EXT.includes(path.extname(f).slice(1).toLowerCase())).map((f) => {
      convertSources.add(f);
      let size = 0; try { size = fs.statSync(f).size; } catch (e) { /* gone */ }
      return { file: f, name: path.basename(f), size };
    });
  });
  handle('shelf:vcPickFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Where should the converted videos go?', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths.length) return null;
    convertFolder = path.resolve(r.filePaths[0]);
    return convertFolder;
  });
  handle('shelf:vcInfo', async (file) => {
    if (!convertOk(file)) throw new Error('That file isn’t one you added.');
    return vc().info(path.resolve(file));
  });
  handle('shelf:vcEstimate', async (file, o) => {
    if (!convertOk(file)) throw new Error('That file isn’t one you added.');
    o = o || {};
    const f = path.resolve(file);
    const level = ['same', 'close', 'small'].includes(o.level) ? o.level : '';
    return vc().estimate(f, { codec: vcCodec(o.codec), height: Number(o.height) || 0, startQ: Number(o.startQ) || 0,
      pictures: o.pictures !== false, level, pace: o.pace !== false },
      (text, frac) => vcSend({ kind: 'estimate', file: f, text, frac }));
  });
  // where: 'beside' (a new file next to it), 'folder' (the folder picked), 'replace' (the new file takes the original's
  // place; the original goes to the Recycle Bin once the new one is checked).
  handle('shelf:vcConvert', async (file, o) => {
    if (!convertOk(file)) throw new Error('That file isn’t one you added.');
    o = o || {};
    const f = path.resolve(file);
    const where = ['beside', 'folder', 'replace'].includes(o.where) ? o.where : 'beside';
    if (where === 'folder' && !convertFolder) throw new Error('Pick the folder again.');
    const r = await vc().convert(f, { codec: vcCodec(o.codec), height: Number(o.height) || 0, q: Number(o.q) || 28, container: o.container === 'mp4' ? 'mp4' : 'mkv',
      folder: where === 'folder' ? convertFolder : null, mustShrink: o.mustShrink !== false },
    (frac, left) => vcSend({ kind: 'convert', file: f, frac, left }));
    r.replaced = false;
    if (where === 'replace') {
      // The original to the Recycle Bin, then the new one under its name (with the new file type).
      const want = path.join(path.dirname(f), path.basename(f, path.extname(f)) + path.extname(r.out));
      const t = !app.isPackaged && global.__shelfConvertTest; // (tests: a folder stands in for the Recycle Bin)
      try {
        if (t && t.trashDir) await fs.promises.rename(f, path.join(t.trashDir, path.basename(f))); else await shell.trashItem(f);
        r.trashed = f;
        if (!fs.existsSync(want)) { await fs.promises.rename(r.out, want); r.out = want; }
        r.replaced = true;
      } catch (e) {
        // (A network drive has no Recycle Bin, or the file is open somewhere: both are kept.)
        r.note = 'The original couldn’t go to the Recycle Bin (' + (e.message || 'it’s in use') + '), so both are kept.';
      }
    }
    convertSources.add(r.out);
    allowedSources.add(r.out);
    return r;
  });
  handle('shelf:vcCancel', () => { vc().cancel(); return true; });
  handle('shelf:vcDone', () => vc().cleanup());
  handle('shelf:vcReveal', (file) => { const f = path.resolve(String(file || '')); if (convertSources.has(f)) shell.showItemInFolder(f); return true; });
  app.on('before-quit', () => { try { const v = require.cache[require.resolve('./videoconvert')]; if (v) { v.exports.cancel(); v.exports.cleanup(); } } catch (e) { /* not loaded */ } });

  // ---- Music: tags in the files, and looking albums up on MusicBrainz (see app/js/music.js) ----
  const audioOk = (p) => typeof p === 'string' && allowedSources.has(path.resolve(p)) && P.AUDIO_EXT.includes(path.extname(p).slice(1).toLowerCase());
  // Tags are read on two background threads, so a big music folder never makes the window wait.
  const tagWorkers = []; let tagSeq = 0, tagIdle = null;
  function tagWorker(i) {
    if (!tagWorkers[i]) {
      const { Worker } = require('worker_threads');
      const w = new Worker(path.join(__dirname, 'tagworker.js'));
      w.waiting = new Map();
      w.on('message', (m) => { const r = w.waiting.get(m.id); if (r) { w.waiting.delete(m.id); r.resolve(m.covers || m.results); } });
      w.on('error', (e) => { w.waiting.forEach((r) => r.reject(e)); w.waiting.clear(); tagWorkers[i] = null; });
      tagWorkers[i] = w;
    }
    return tagWorkers[i];
  }
  async function readTags(files) {
    clearTimeout(tagIdle);
    const half = Math.ceil(files.length / 2), parts = [files.slice(0, half), files.slice(half)].filter((x) => x.length);
    const out = await Promise.all(parts.map((list, i) => new Promise((resolve, reject) => {
      const w = tagWorker(i), id = ++tagSeq;
      w.waiting.set(id, { resolve, reject });
      w.postMessage({ id, files: list });
    })));
    // Let the threads go once nothing has been read for a minute.
    tagIdle = setTimeout(() => { tagWorkers.forEach((w) => w && w.terminate()); tagWorkers.length = 0; }, 60000);
    return [].concat(...out);
  }
  handle('shelf:musicTags', async (paths) => {
    const list = (Array.isArray(paths) ? paths : []).slice(0, 1000).map(String);
    const ok = list.filter(audioOk);
    const read = ok.length ? await readTags(ok) : [];
    const by = new Map(ok.map((p, i) => [p, read[i]]));
    return list.map((p) => by.get(p) || { ok: false, error: 'Not a music file Shelf may read.' });
  });
  // Small pictures of the covers inside files (for the list): read on a background thread, shrunk here, so a
  // big library's covers show in moments without anything being downloaded.
  handle('shelf:musicThumbs', async (paths, size) => {
    const list = (Array.isArray(paths) ? paths : []).slice(0, 200).map(String);
    const ok = list.filter(audioOk);
    if (!ok.length) return list.map(() => null);
    clearTimeout(tagIdle);
    const pics = await new Promise((resolve, reject) => { const w = tagWorker(0), id = ++tagSeq; w.waiting.set(id, { resolve, reject }); w.postMessage({ id, covers: ok }); });
    tagIdle = setTimeout(() => { tagWorkers.forEach((w) => w && w.terminate()); tagWorkers.length = 0; }, 60000);
    const px = Math.max(48, Math.min(400, Number(size) || 160));
    const by = new Map(ok.map((p, i) => {
      const c = pics[i];
      if (!c || !c.data) return [p, null];
      const img = nativeImage.createFromBuffer(Buffer.from(c.data));
      if (img.isEmpty()) return [p, null];
      const sz = img.getSize(), small = sz.width > px ? img.resize({ width: px, quality: 'good' }) : img;
      return [p, small.toJPEG(82).toString('base64')];
    }));
    return list.map((p) => by.get(p) || null);
  });
  // The cover inside a file (to show what it has now).
  handle('shelf:musicFileCover', async (p) => {
    if (!audioOk(p)) return null;
    const c = require('./tags.js').cover(p);
    return c ? { mime: c.mime, data: c.data.toString('base64') } : null;
  });
  // MusicBrainz and the Cover Art Archive. (In tests, a pretend MusicBrainz on this computer.)
  let mbClient = null;
  const mb = () => mbClient || (mbClient = (() => {
    const t = (!app.isPackaged && global.__shelfMusicTest) || {};
    return require('./musicbrainz.js').create({
      fetch: t.fetch || net.fetch, userAgent: 'Shelf/' + app.getVersion() + ' ( https://github.com/Groot36-yep/shelf )',
      cacheDir: path.join(app.getPath('userData'), 'lookups', 'music'), base: t.base, coverBase: t.coverBase, gapMs: t.gapMs
    });
  })());
  const mbid = (s) => (/^[0-9a-f-]{36}$/i.test(String(s || '')) ? String(s) : '');
  const words = (s) => String(s || '').slice(0, 200);
  handle('shelf:mbRelease', async (id) => mb().release(mbid(id)));
  handle('shelf:mbSearch', async (s) => mb().searchReleases({ album: words(s && s.album), artist: words(s && s.artist) }));
  handle('shelf:mbGroup', async (id) => mb().groupReleases(mbid(id)));
  handle('shelf:mbGroups', async (s) => mb().searchGroups({ album: words(s && s.album), artist: words(s && s.artist), year: /^\d{4}$/.test(String(s && s.year)) ? String(s.year) : '' }));
  handle('shelf:mbRecordings', async (s) => mb().searchRecordings({ title: words(s && s.title), artist: words(s && s.artist) }));
  handle('shelf:mbCover', async (releaseId, groupId, size) => {
    const c = await mb().cover(mbid(releaseId), mbid(groupId), [250, 500, 1200].includes(size) ? size : 250);
    return c ? { mime: c.mime, data: c.data.toString('base64') } : null;
  });
  handle('shelf:musicForget', async () => { await mb().forget(); return true; });
  // Recognising songs by their sound: Chromaprint's fpcalc (shipped with Shelf) and your own AcoustID key.
  let acoustClient = null;
  const fpcalcPath = () => (app.isPackaged ? path.join(process.resourcesPath, 'bin', 'fpcalc.exe') : path.join(__dirname, '..', 'build', 'bin', process.platform === 'win32' ? 'fpcalc.exe' : 'fpcalc'));
  const secretNow = (name) => { try { const b = fs.readFileSync(secretPath(name)); return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : ''; } catch (e) { return ''; } };
  const acoust = () => acoustClient || (acoustClient = (() => {
    const t = (!app.isPackaged && global.__shelfMusicTest) || {};
    return require('./acoustid.js').create({ fpcalc: t.fpcalc || fpcalcPath(), fetch: t.fetch || net.fetch, base: t.acoustBase, key: () => (t.acoustKey != null ? t.acoustKey : secretNow('acoustid')) });
  })());
  handle('shelf:musicSound', async (paths) => {
    const list = (Array.isArray(paths) ? paths : []).slice(0, 200).map(String);
    const ok = list.map((p) => (audioOk(p) ? p : null));
    const heard = await acoust().recognise(ok.filter(Boolean));
    let k = 0;
    return ok.map((p) => (p ? heard[k++] : null));
  });
  handle('shelf:musicSoundReady', async () => fs.existsSync(((!app.isPackaged && global.__shelfMusicTest) || {}).fpcalc || fpcalcPath()));

  handle('shelf:showInFolder', async () => { const lib = readPrefs().library; if (lib) shell.openPath(lib); });

  // Keys (TMDB, TheTVDB) are encrypted with your Windows account (DPAPI) / macOS Keychain before they're saved.
  const keyName = (n) => (Object.prototype.hasOwnProperty.call(SECRETS, n) ? n : 'tmdb');
  handle('shelf:getKey', async (name) => {
    try {
      const buf = fs.readFileSync(secretPath(keyName(name)));
      return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : '';
    } catch (e) { return ''; }
  });
  handle('shelf:setKey', async (name, key) => {
    const file = secretPath(keyName(name));
    key = typeof key === 'string' ? key.trim().slice(0, 600) : '';
    if (!key) { fs.rmSync(file, { force: true }); return true; }
    if (!safeStorage.isEncryptionAvailable()) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, safeStorage.encryptString(key));
    return true;
  });
  // ---- Send to Plex (your own server, over SSH) ----
  const plexSend = require('./plexsend').setup({
    handle, app, safeStorage, shell, readPrefs, writePrefs, log,
    send: (msg) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:sendProgress', msg); },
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
  // ---- Episodes cut too early: the splits Shelf made before 2.12.1, put right here and on your server (see recut.js) ----
  // Which videos Shelf split, and into which pieces (in the order they play), from its rename history. Only files Shelf
  // made itself are ever looked at or changed; the window gets numbers to pick from, never paths to act on.
  let recutFound = [], recutStop = false;
  const Srv = require('./server');
  const recutSend = (m) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:recutProgress', m); };
  const splitRecords = () => {
    const bySource = new Map();
    let files = [];
    try { files = fs.readdirSync(historyDir()).filter((f) => /\.json$/.test(f)).sort(); } catch (e) { /* no history */ }
    for (const f of files) {
      let j; try { j = JSON.parse(fs.readFileSync(path.join(historyDir(), f), 'utf8')); } catch (e) { continue; }
      for (const d of (j && j.done) || []) {
        if (!d || !d.split || typeof d.from !== 'string' || typeof d.to !== 'string' || !P.VIDEO_EXT.includes(path.extname(d.to).slice(1).toLowerCase())) continue;
        const key = path.resolve(d.from) + '\n' + f;
        if (!bySource.has(key)) bySource.set(key, { source: d.from, pieces: [] });
        bySource.get(key).pieces.push(path.resolve(d.to));
      }
    }
    return [...bySource.values()].filter((r) => r.pieces.length > 1);
  };
  // Where a library file is on the server (null: not set up, or outside the library).
  const remoteOf = (file) => {
    const p = readPrefs(), c = p.server, lib = p.library;
    if (!c || !c.fingerprint || !lib) return null;
    const rel = path.relative(lib, file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return Srv.remoteFor(rel.split(path.sep).join('/'), { movies: c.movies, tv: c.tv, music: c.music });
  };
  handle('shelf:recutScan', async () => {
    recutStop = false;
    const recut = require('./recut'), scan = scanner();
    const pairs = recut.pairsOf(splitRecords()).filter((x) => fs.existsSync(x.before) && fs.existsSync(x.after));
    const found = [], unread = [];
    for (let i = 0; i < pairs.length && !recutStop; i++) {
      const x = pairs[i], title = recut.titleOf(x.after);
      recutSend({ kind: 'scan', index: i, of: pairs.length, file: path.basename(x.after) });
      if (!title) continue;
      const me = [{ season: 1, number: 1, name: title }];
      const m = await recut.measure(x.after, {
        cancelled: () => recutStop,
        read: async (f, t) => (await scan.readMany(await scan.frameVariants(f, t, false))).filter((s) => s.replace(/[^A-Za-z]/g, '').length >= 3),
        isTitle: (texts) => { const r = P.matchCardText(texts, me, me); return !!(r && r.score >= 0.6); }
      }).catch(() => ({ card: null }));
      if (m.card == null) { unread.push({ before: path.basename(x.before), after: path.basename(x.after) }); continue; }
      if (m.at >= recut.MIN_OVERRUN) found.push(Object.assign({}, x, { at: m.at }));
    }
    // Which of them are on your server too (the same file, by its size).
    const c = plexSend.cfg();
    let server = false;
    if (found.length && c && c.fingerprint) {
      recutSend({ kind: 'server' });
      await plexSend.withSession(async (s) => {
        for (const x of found) for (const side of ['before', 'after']) {
          const r = remoteOf(x[side]);
          const st = r ? await s.stat(r).catch(() => null) : null;
          x[side + 'Remote'] = st && st.isFile() && st.size === fs.statSync(x[side]).size ? r : null;
        }
      }).then(() => { server = true; }, (e) => log('Episodes cut too early: server not checked: ' + e.message));
    }
    recutFound = found;
    return {
      stopped: recutStop, checked: pairs.length, server, serverSetUp: !!(c && c.fingerprint), unread,
      found: found.map((x, n) => ({ n, before: path.basename(x.before), after: path.basename(x.after), at: Math.round(x.at * 10) / 10, onServer: !!(x.beforeRemote && x.afterRemote) }))
    };
  });
  handle('shelf:recutStop', () => { recutStop = true; return true; });
  // Put the picked ones right: new copies made and checked, the old files to the Recycle Bin, the new ones in their place;
  // on the server the old ones are set aside ("….shelf-original", which Plex ignores; Free Up Space deletes them) and the
  // new ones sent and checked (SHA-256). Plex rescans.
  handle('shelf:recutFix', async (picks) => {
    recutStop = false;
    const recut = require('./recut');
    const chosen = (Array.isArray(picks) ? picks : []).map((n) => recutFound[n]).filter(Boolean);
    const trash = (p) => { const t = !app.isPackaged && global.__shelfRecutTest; return t && t.trashDir ? fs.promises.rename(p, path.join(t.trashDir, path.basename(p))) : shell.trashItem(p); };
    const results = [], toSend = [];
    for (let i = 0; i < chosen.length && !recutStop; i++) {
      const x = chosen[i];
      recutSend({ kind: 'fix', index: i, of: chosen.length, file: path.basename(x.before) });
      const newB = recut.tempBeside(x.before), newA = recut.tempBeside(x.after);
      try {
        await recut.fix(x.before, x.after, x.at, newB, newA);
        await trash(x.before); await fs.promises.rename(newB, x.before);
        await trash(x.after); await fs.promises.rename(newA, x.after);
        allowedSources.add(path.resolve(x.before)); allowedSources.add(path.resolve(x.after));
        results.push({ before: path.basename(x.before), after: path.basename(x.after), ok: true, moved: Math.round(x.at * 10) / 10 });
        if (x.beforeRemote && x.afterRemote) toSend.push(x);
      } catch (e) {
        for (const f of [newB, newA]) await fs.promises.unlink(f).catch(() => {});
        results.push({ before: path.basename(x.before), after: path.basename(x.after), error: String(e.message || e).slice(0, 200) });
      }
    }
    let rescanned = 0;
    if (toSend.length) {
      const c = plexSend.cfg(), verify = !(c.options && c.options.verify === false);
      await plexSend.withSession(async (s) => {
        const dirs = new Set();
        for (let i = 0; i < toSend.length && !recutStop; i++) {
          const x = toSend[i], r = results.find((y) => y.before === path.basename(x.before));
          recutSend({ kind: 'send', index: i, of: toSend.length, file: path.basename(x.before) });
          try {
            const changed = await recut.replaceOnServer(s, ['before', 'after'].map((side) => ({ local: x[side], remote: x[side + 'Remote'] })), verify);
            changed.forEach((d) => dirs.add(d));
            r.server = 'replaced';
          } catch (e) { r.server = 'failed'; r.serverError = String(e.message || e).slice(0, 200); }
        }
        const token = plexSend.getSecret('plex');
        if (token && dirs.size) rescanned = await Srv.plexRefresh(s, token, c.libraries || [], [...dirs]).then(() => dirs.size, () => 0);
      }).catch((e) => results.forEach((r) => { if (r.ok && !r.server && toSend.some((x) => path.basename(x.before) === r.before)) { r.server = 'failed'; r.serverError = e.message; } }));
    }
    return { results, stopped: recutStop, rescanned };
  });

  // ---- Missing Episodes (which TV show folders the server has, and the files in one; names only) ----
  require('./showcheck').setup({ log }, plexSend);
  // ---- Server Files (copy between your Plex server and this PC, over the same SSH login) ----
  const xfer = require('./transfer').setup({ app, log, readPrefs, send: (msg) => { if (win && !win.isDestroyed()) win.webContents.send('shelf:xferProgress', msg); } }, plexSend);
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
