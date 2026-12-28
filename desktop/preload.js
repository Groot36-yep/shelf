/*
 * Shelf desktop — the small, fixed list of things the window may ask for.
 * The window never gets direct access to your disk or to Node.
 */
/* global window */
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let dropListener = null, xferDropListener = null;
window.addEventListener('drop', (e) => {
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  if (!files.length) return;
  const paths = files.map((f) => { try { return webUtils.getPathForFile(f); } catch (err) { return ''; } }).filter(Boolean);
  // Dropped on the Server Files window: they're for it (copied to your server), not for Shelf's list.
  const into = e.target && e.target.closest ? e.target.closest('[data-shelf-drop]') : null;
  if (into) { if (xferDropListener) xferDropListener({ paths, where: String(into.getAttribute('data-shelf-drop') || '') }); return; }
  if (!dropListener) return;
  const fn = dropListener;
  fn({ state: 'start', count: files.length });
  ipcRenderer.invoke('shelf:expandDropped', paths)
    .then((list) => fn({ state: 'done', list, asked: files.length, found: paths.length }))
    .catch((err) => fn({ state: 'error', message: String((err && err.message) || err) }));
}, true);

// A live preview frame from the title-card reader: only a small RGBA picture of the right size is passed on.
function peekImage(im) {
  if (!im || typeof im !== 'object') return null;
  const w = Number(im.w) | 0, h = Number(im.h) | 0, d = im.data;
  if (w <= 0 || h <= 0 || w > 400 || h > 400 || !(d instanceof Uint8Array) || d.length !== w * h * 4) return null;
  return { w, h, data: new Uint8ClampedArray(d.buffer, d.byteOffset, d.length) };
}

// What was read in a frame, and where: fractions of the picture's width and height.
function readLines(ls) {
  const n = (v, by) => Math.max(0, Math.min(1, (Number(v) || 0) / by));
  return (Array.isArray(ls) ? ls : []).slice(0, 60).map((l) => ({ text: String((l && l.text) || '').slice(0, 120), x: n(l && l.x, 512), y: n(l && l.y, 384), w: n(l && l.w, 512), h: n(l && l.h, 384), a: Number(l && l.a) || 0 }));
}

contextBridge.exposeInMainWorld('shelfNative', {
  platform: process.platform,
  version: () => ipcRenderer.invoke('shelf:version'),
  // Updates: only when you click (see desktop/updates.js).
  checkUpdate: () => ipcRenderer.invoke('shelf:checkUpdate'),
  installUpdate: () => ipcRenderer.invoke('shelf:installUpdate'),
  cancelUpdate: () => ipcRenderer.invoke('shelf:cancelUpdate'),
  onUpdateProgress: (fn) => {
    const listener = (e, p) => fn({ got: Number(p.got) || 0, total: Number(p.total) || 0 });
    ipcRenderer.on('shelf:updateProgress', listener);
    return () => ipcRenderer.removeListener('shelf:updateProgress', listener);
  },
  // The look you chose (so the window frame and permission window match).
  setTheme: (name) => ipcRenderer.invoke('shelf:setTheme', String(name || 'studio')),
  // Windows: the colour under the window's minimise / maximise / close buttons, so they blend in.
  titleBar: (color, symbol) => ipcRenderer.invoke('shelf:titleBar', String(color), String(symbol)),
  // Shelf's permission window is open (the main window dims behind it).
  onModal: (fn) => { ipcRenderer.on('shelf:modal', (e, open) => fn(open === true)); },
  // Graphics card for reading title cards: 'auto' | 'on' | 'off' (nothing passed: just ask).
  gpuDecode: (m) => ipcRenderer.invoke('shelf:gpuDecode', ['auto', 'on', 'off'].includes(m) ? m : null)
    .then((s) => ({ mode: String(s.mode), available: (s.available || []).map(String), broken: (s.broken || []).map(String), used: String(s.used || '') })),
  pickFiles: () => ipcRenderer.invoke('shelf:pickFiles'),
  pickFolder: () => ipcRenderer.invoke('shelf:pickFolder'),
  // Dropped files: their locations are read here, where the real File objects are (a File handed
  // across to the page loses its location). The page just gets told what was added.
  onDropFiles: (fn) => { dropListener = typeof fn === 'function' ? fn : null; },
  getLibrary: () => ipcRenderer.invoke('shelf:getLibrary'),
  pickLibrary: () => ipcRenderer.invoke('shelf:pickLibrary'),
  rename: (ops, mode) => ipcRenderer.invoke('shelf:rename', ops, mode),
  // A rename Shelf was closed in the middle of: { done, left } files (told once).
  recovered: () => ipcRenderer.invoke('shelf:recovered').then((r) => ({ done: Number(r && r.done) || 0, left: Number(r && r.left) || 0 })),
  canUndo: () => ipcRenderer.invoke('shelf:canUndo'),
  undo: () => ipcRenderer.invoke('shelf:undo'),
  showLibrary: () => ipcRenderer.invoke('shelf:showInFolder'),
  getKey: (name) => ipcRenderer.invoke('shelf:getKey', String(name || 'tmdb')),
  setKey: (name, k) => ipcRenderer.invoke('shelf:setKey', String(name || 'tmdb'), k),
  eraseAll: () => ipcRenderer.invoke('shelf:eraseAll'),
  // The app icon style: choice (auto or a style), the style it comes to, and its pictures { size: Uint8Array of a PNG }.
  setAppIcon: (choice, name, pngs) => ipcRenderer.invoke('shelf:setAppIcon', String(choice), String(name), pngs && typeof pngs === 'object' ? pngs : {}),
  openSplit: (p, also) => ipcRenderer.invoke('shelf:openSplit', p, also),
  mediaRead: (token, t) => ipcRenderer.invoke('shelf:mediaRead', String(token), Number(t) || 0).then((a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 40) : [])),
  mediaFrame: (token, t, w) => ipcRenderer.invoke('shelf:mediaFrame', token, t, w).then((b) => (b instanceof Uint8Array && b.length < 2e6 ? b : null)),
  closeSplit: (token, endBatch) => ipcRenderer.invoke('shelf:closeSplit', token, endBatch),
  splitSuggest: (token, hints) => ipcRenderer.invoke('shelf:splitSuggest', token, hints),
  splitAround: (token, t) => ipcRenderer.invoke('shelf:splitAround', token, t),
  // Music: the tags in files you added, and MusicBrainz / Cover Art Archive lookups (through Shelf, which says
  // who it is and keeps to MusicBrainz's one-request-a-second rule).
  musicTags: (paths) => ipcRenderer.invoke('shelf:musicTags', Array.isArray(paths) ? paths.map(String) : []),
  musicFileCover: (p) => ipcRenderer.invoke('shelf:musicFileCover', String(p || '')),
  musicThumbs: (paths, size) => ipcRenderer.invoke('shelf:musicThumbs', Array.isArray(paths) ? paths.map(String) : [], Number(size) || 160).then((l) => (Array.isArray(l) ? l.map((x) => (typeof x === 'string' ? x : null)) : [])),
  mbRelease: (id) => ipcRenderer.invoke('shelf:mbRelease', String(id || '')),
  mbSearch: (s) => ipcRenderer.invoke('shelf:mbSearch', { album: String((s && s.album) || ''), artist: String((s && s.artist) || '') }),
  mbGroup: (id) => ipcRenderer.invoke('shelf:mbGroup', String(id || '')),
  mbGroups: (s) => ipcRenderer.invoke('shelf:mbGroups', { album: String((s && s.album) || ''), artist: String((s && s.artist) || ''), year: Number(s && s.year) || 0 }),
  mbRecordings: (s) => ipcRenderer.invoke('shelf:mbRecordings', { title: String((s && s.title) || ''), artist: String((s && s.artist) || '') }),
  mbCover: (releaseId, groupId, size) => ipcRenderer.invoke('shelf:mbCover', String(releaseId || ''), String(groupId || ''), Number(size) || 250),
  musicForget: () => ipcRenderer.invoke('shelf:musicForget'),
  // Songs recognised by their sound: only fingerprints (codes made from the sound, on this PC) go to AcoustID.
  musicSound: (paths) => ipcRenderer.invoke('shelf:musicSound', Array.isArray(paths) ? paths.map(String) : []),
  musicSoundReady: () => ipcRenderer.invoke('shelf:musicSoundReady').then((x) => x === true),
  readCards: (jobs, how) => ipcRenderer.invoke('shelf:readCards', jobs, { deep: !!(how && how.deep), followUp: !!(how && how.followUp) }),
  // What's written on the screen in videos named by a disc (readdisc.js): → { path: { secs, frames } }, or null when you said no
  readDisc: (paths) => ipcRenderer.invoke('shelf:readDisc', Array.isArray(paths) ? paths.map(String) : []),
  canListen: () => ipcRenderer.invoke('shelf:canListen'),
  // A show's episode order in Plex (its key in Plex; 'tmdb' | 'tvdb' | 'tvdbdvd').
  plexShowOrder: (showKey, want) => ipcRenderer.invoke('shelf:plexShowOrder', String(showKey), String(want)),
  learnMarks: (show, p, times) => ipcRenderer.invoke('shelf:learnMarks', String(show || ''), String(p || ''), Array.isArray(times) ? times.slice(0, 6).map(Number) : []),
  cardFrame: (p, t, w) => ipcRenderer.invoke('shelf:cardFrame', p, t, w).then((b) => (b instanceof Uint8Array && b.length < 2e6 ? b : null)),
  suggestCuts: (p, hints) => ipcRenderer.invoke('shelf:suggestCuts', p, hints),
  approveSplit: (paths) => ipcRenderer.invoke('shelf:approveSplit', paths),
  cancelCards: () => ipcRenderer.invoke('shelf:cancelCards'),
  onCardProgress: (fn) => {
    const listener = (e, p) => fn({
      kind: String(p.kind || ''), path: String(p.path || ''), paths: Array.isArray(p.paths) ? p.paths.map(String) : [],
      index: Number(p.index) || 0, total: Number(p.total) || 0, frac: Number(p.frac) || 0,
      file: String(p.file || ''), stopped: !!p.stopped, result: p.result && typeof p.result === 'object' ? p.result : null,
      t: Number(p.t) || 0, part: Number(p.part) || 0, title: String(p.title || ''), image: peekImage(p.image), lines: readLines(p.lines)
    });
    ipcRenderer.on('shelf:cardProgress', listener);
    return () => ipcRenderer.removeListener('shelf:cardProgress', listener);
  },
  // How loud each video read starts (see loudstart.js), measured after the title cards; loudDone: when all are.
  onLoudStart: (fn) => ipcRenderer.on('shelf:cardProgress', (e, p) => { if (p.kind === 'loud') fn(String(p.path || ''), p.loudStart && typeof p.loudStart === 'object' ? p.loudStart : null); }),
  loudDone: () => ipcRenderer.invoke('shelf:loudDone'),
  // Send to Plex: your server over SSH. Passwords go in, never come back out.
  server: () => ipcRenderer.invoke('shelf:server'),
  serverFileZilla: () => ipcRenderer.invoke('shelf:serverFileZilla'),
  serverProbe: (host, port) => ipcRenderer.invoke('shelf:serverProbe', String(host || ''), Number(port) || 22),
  serverLogin: (a) => ipcRenderer.invoke('shelf:serverLogin', {
    user: String((a && a.user) || ''), password: String((a && a.password) || ''), trust: String((a && a.trust) || ''),
    fz: a && Number.isInteger(a.fz) ? a.fz : null, useKey: !(a && a.useKey === false)
  }),
  serverList: (where) => ipcRenderer.invoke('shelf:serverList', String(where || '')),
  serverMkdir: (where, name) => ipcRenderer.invoke('shelf:serverMkdir', String(where || ''), String(name || '')),
  serverFolder: (kind, where) => ipcRenderer.invoke('shelf:serverFolder', String(kind), String(where || '')),
  serverPlex: (token) => ipcRenderer.invoke('shelf:serverPlex', String(token || '')),
  serverForgetPlex: () => ipcRenderer.invoke('shelf:serverForgetPlex'),
  serverOptions: (o) => ipcRenderer.invoke('shelf:serverOptions', o && typeof o === 'object' ? {
    autoSend: typeof o.autoSend === 'boolean' ? o.autoSend : undefined, verify: typeof o.verify === 'boolean' ? o.verify : undefined,
    scan: typeof o.scan === 'boolean' ? o.scan : undefined, tidy: typeof o.tidy === 'boolean' ? o.tidy : undefined, check: typeof o.check === 'boolean' ? o.check : undefined
  } : {}),
  serverRetrust: (fp) => ipcRenderer.invoke('shelf:serverRetrust', String(fp || '')),
  serverForget: (removeKey) => ipcRenderer.invoke('shelf:serverForget', !!removeKey),
  sendPlan: (paths) => ipcRenderer.invoke('shelf:sendPlan', Array.isArray(paths) ? paths.map(String) : null),
  send: (paths, how) => ipcRenderer.invoke('shelf:send', Array.isArray(paths) ? paths.map(String) : null, { replace: !!(how && how.replace), unchecked: !!(how && how.unchecked) }),
  sendStop: () => ipcRenderer.invoke('shelf:sendStop'),
  // Check Video Health (desktop/healthcheck.js): on this PC (picked, or in the list) or all of your Plex libraries. Only looks.
  healthPick: (kind) => ipcRenderer.invoke('shelf:healthPick', kind === 'folder' ? 'folder' : 'files'),
  healthScan: (o) => ipcRenderer.invoke('shelf:healthScan', {
    where: ['server', 'picked', 'list'].includes(o && o.where) ? o.where : 'picked', paths: Array.isArray(o && o.paths) ? o.paths.map(String).slice(0, 5000) : [], full: !!(o && o.full), again: !!(o && o.again)
  }),
  healthStop: () => ipcRenderer.invoke('shelf:healthStop'),
  healthReveal: (p) => ipcRenderer.invoke('shelf:healthReveal', String(p || '')),
  onHealth: (fn) => {
    const listener = (e, m) => fn(m && typeof m === 'object' ? JSON.parse(JSON.stringify(m)) : {});
    ipcRenderer.on('shelf:healthProgress', listener);
    return () => ipcRenderer.removeListener('shelf:healthProgress', listener);
  },
  // Fix My Plex Library: the files already on your server (renamed there, nothing is copied).
  plexLibraryScan: (only) => ipcRenderer.invoke('shelf:plexLibraryScan', only === 'all' ? 'all' : 'problems'),
  plexLibraryFix: (ops) => ipcRenderer.invoke('shelf:plexLibraryFix', Array.isArray(ops) ? ops.map((o) => Object.assign({
    remote: String((o && o.remote) || ''), folder: Array.isArray(o && o.folder) ? o.folder.map(String) : [], file: String((o && o.file) || '')
  }, Array.isArray(o && o.split) ? { split: o.split.slice(0, 6).map((p) => ({ // a video split on the server: its pieces
    start: Number(p && p.start), end: Number(p && p.end), folder: Array.isArray(p && p.folder) ? p.folder.map(String) : [], file: String((p && p.file) || '')
  })) } : {})) : []),
  plexLibraryStop: () => ipcRenderer.invoke('shelf:plexLibraryStop'),
  plexSetAside: (paths) => ipcRenderer.invoke('shelf:plexSetAside', Array.isArray(paths) ? paths.map(String) : []),
  plexSpareList: () => ipcRenderer.invoke('shelf:plexSpareList'),
  plexSpareDelete: (paths) => ipcRenderer.invoke('shelf:plexSpareDelete', Array.isArray(paths) ? paths.map(String) : []),
  // Missing Episodes: the show folders in your TV libraries on the server, and the video files in some of them.
  showFolders: () => ipcRenderer.invoke('shelf:showFolders'),
  showFiles: (paths) => ipcRenderer.invoke('shelf:showFiles', Array.isArray(paths) ? paths.slice(0, 12).map(String) : []),
  // Make Music Smaller: lossless songs on the server → Ogg Vorbis / Opus next to them (originals kept aside).
  plexShrinkList: () => ipcRenderer.invoke('shelf:plexShrinkList'),
  plexShrink: (paths, format) => ipcRenderer.invoke('shelf:plexShrink', Array.isArray(paths) ? paths.map(String) : [], format === 'opus' ? 'opus' : 'vorbis'),
  plexShrinkStop: () => ipcRenderer.invoke('shelf:plexShrinkStop'),
  // What Fix My Plex Library is doing right now: { stage: 'connect' | 'plex' | 'walk' | 'done', … numbers }.
  onFixProgress: (fn) => {
    const listener = (e, m) => fn({
      stage: String((m && m.stage) || ''), lib: String((m && m.lib) || ''), index: Number(m && m.index) || 0, of: Number(m && m.of) || 0,
      done: Number(m && m.done) || 0, total: Number(m && m.total) || 0, folders: Number(m && m.folders) || 0, files: Number(m && m.files) || 0,
      picked: Number(m && m.picked) || 0, stopped: !!(m && m.stopped),
      step: String((m && m.step) || ''), frac: Number(m && m.frac) || 0, file: String((m && m.file) || '')
    });
    ipcRenderer.on('shelf:fixProgress', listener);
    return () => ipcRenderer.removeListener('shelf:fixProgress', listener);
  },
  // Server Files: browse your server and this PC side by side, and copy either way (desktop/transfer.js).
  // A video's sound tracks; picking another file to take one from, and lining it up (see desktop/audiotracks.js).
  audioTracks: (file) => ipcRenderer.invoke('shelf:audioTracks', String(file || '')),
  pickAudioSource: (video) => ipcRenderer.invoke('shelf:pickAudioSource', String(video || '')),
  alignAudio: (video, other, n) => ipcRenderer.invoke('shelf:alignAudio', String(video || ''), String(other || ''), Number(n) || 0),
  // Convert Videos: smaller, or another format or size, on the graphics card (see desktop/videoconvert.js).
  vcEncoders: () => ipcRenderer.invoke('shelf:vcEncoders'),
  vcPick: () => ipcRenderer.invoke('shelf:vcPick'),
  vcPickFolder: () => ipcRenderer.invoke('shelf:vcPickFolder'),
  vcInfo: (file) => ipcRenderer.invoke('shelf:vcInfo', String(file || '')),
  vcEstimate: (file, o) => ipcRenderer.invoke('shelf:vcEstimate', String(file || ''), {
    codec: String((o && o.codec) || ''), height: Number(o && o.height) || 0, startQ: Number(o && o.startQ) || 0,
    pictures: !(o && o.pictures === false), level: String((o && o.level) || ''), pace: !(o && o.pace === false)
  }),
  vcConvert: (file, o) => ipcRenderer.invoke('shelf:vcConvert', String(file || ''), {
    codec: String((o && o.codec) || ''), height: Number(o && o.height) || 0, q: Number(o && o.q) || 0, container: o && o.container === 'mp4' ? 'mp4' : 'mkv',
    where: String((o && o.where) || ''), mustShrink: !(o && o.mustShrink === false)
  }),
  // Episodes Shelf split too early, put right (desktop/recut.js). The window picks by number from the last scan.
  recutScan: () => ipcRenderer.invoke('shelf:recutScan'),
  recutFix: (picks) => ipcRenderer.invoke('shelf:recutFix', (Array.isArray(picks) ? picks : []).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 2000)),
  recutStop: () => ipcRenderer.invoke('shelf:recutStop'),
  onRecut: (fn) => {
    const listener = (e, m) => fn({ kind: String((m && m.kind) || ''), index: Number(m && m.index) || 0, of: Number(m && m.of) || 0, file: String((m && m.file) || '') });
    ipcRenderer.on('shelf:recutProgress', listener);
    return () => ipcRenderer.removeListener('shelf:recutProgress', listener);
  },
  vcCancel: () => ipcRenderer.invoke('shelf:vcCancel'),
  vcDone: () => ipcRenderer.invoke('shelf:vcDone'),
  vcReveal: (file) => ipcRenderer.invoke('shelf:vcReveal', String(file || '')),
  onVc: (fn) => {
    const listener = (e, m) => fn({ kind: String((m && m.kind) || ''), file: String((m && m.file) || ''), text: String((m && m.text) || ''),
      frac: Number(m && m.frac) || 0, left: m && m.left != null ? Number(m.left) : null });
    ipcRenderer.on('shelf:vcProgress', listener);
    return () => ipcRenderer.removeListener('shelf:vcProgress', listener);
  },
  xferStart: () => ipcRenderer.invoke('shelf:xferStart'),
  xferListServer: (where) => ipcRenderer.invoke('shelf:xferListServer', String(where || '')),
  xferListPC: (where) => ipcRenderer.invoke('shelf:xferListPC', String(where || '')),
  xferMkdir: (side, where, name) => ipcRenderer.invoke('shelf:xferMkdir', side === 'pc' ? 'pc' : 'server', String(where || ''), String(name || '')),
  xferRename: (where, from, to) => ipcRenderer.invoke('shelf:xferRename', String(where || ''), String(from || ''), String(to || '')),
  xferRmdir: (side, full) => ipcRenderer.invoke('shelf:xferRmdir', side === 'pc' ? 'pc' : 'server', String(full || '')),
  xferDelete: (paths) => ipcRenderer.invoke('shelf:xferDelete', Array.isArray(paths) ? paths.map(String) : []),
  xferPlan: (direction, sources, dest) => ipcRenderer.invoke('shelf:xferPlan', direction === 'up' ? 'up' : 'down', Array.isArray(sources) ? sources.map(String) : [], String(dest || '')),
  xferGo: (id, policy) => ipcRenderer.invoke('shelf:xferGo', Number(id) || 0, {
    same: policy && policy.same === 'ask' ? 'ask' : 'skip', other: policy && ['replace', 'both'].includes(policy.other) ? policy.other : 'skip'
  }),
  xferQueue: () => ipcRenderer.invoke('shelf:xferQueue'),
  xferAction: (id, what) => ipcRenderer.invoke('shelf:xferAction', Number(id) || 0, ['pause', 'resume', 'retry', 'cancel'].includes(what) ? what : ''),
  xferClear: () => ipcRenderer.invoke('shelf:xferClear'),
  xferPauseAll: (on) => ipcRenderer.invoke('shelf:xferPauseAll', !!on),
  onXfer: (fn) => {
    const listener = (e, m) => fn(m && typeof m === 'object' ? JSON.parse(JSON.stringify(m)) : {});
    ipcRenderer.on('shelf:xferProgress', listener);
    return () => ipcRenderer.removeListener('shelf:xferProgress', listener);
  },
  // Files dropped from File Explorer onto the Server Files window: { paths, where }.
  onXferDrop: (fn) => { xferDropListener = typeof fn === 'function' ? fn : null; },
  plexLibraryCanUndo: () => ipcRenderer.invoke('shelf:plexLibraryCanUndo'),
  plexLibraryUndo: () => ipcRenderer.invoke('shelf:plexLibraryUndo'),
  onSend: (fn) => {
    const listener = (e, m) => fn(m && typeof m === 'object' ? JSON.parse(JSON.stringify(m)) : {});
    ipcRenderer.on('shelf:sendProgress', listener);
    return () => ipcRenderer.removeListener('shelf:sendProgress', listener);
  },
  onProgress: (fn) => {
    const listener = (e, p) => fn({ done: Number(p.done) || 0, total: Number(p.total) || 0, smaller: typeof p.smaller === 'number' ? p.smaller : null, copying: typeof p.copying === 'number' ? p.copying : null });
    ipcRenderer.on('shelf:progress', listener);
    return () => ipcRenderer.removeListener('shelf:progress', listener);
  }
});
