/*
 * Shelf desktop — what the window asks for about songs: tags and covers in the files, albums on MusicBrainz, and
 * recognising songs by their sound.
 * main: what it uses of main.js (listed there, where it starts).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const P = require('../app/js/parser.js');
const { app, nativeImage, net, safeStorage, shell } = require('electron');

module.exports = function musicWindow(main) {
  const { SECRETS, allowedSources, handle, readPrefs, secretPath } = main;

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

  return { mb };
};
