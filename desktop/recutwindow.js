/*
 * Shelf desktop — Fix Episodes Cut Too Early: which videos Shelf split, which of them were cut too soon, and putting them
 * right here and on your server (see recut.js).
 * main: what it uses of main.js (listed there, where it starts).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const P = require('../app/js/parser.js');
const { app, shell } = require('electron');

module.exports = function recutWindow(main) {
  const { allowedSources, handle, historyDir, log, plexSend, readPrefs, scanner } = main;

  // ---- Episodes cut too early: the splits Shelf made before 2.12.1, put right here and on your server (see recut.js) ----
  // Which videos Shelf split, and into which pieces (in the order they play), from its rename history. Only files Shelf
  // made itself are ever looked at or changed; the window gets numbers to pick from, never paths to act on.
  let recutFound = [], recutStop = false;
  const Srv = require('./server');
  const recutSend = (m) => { if (main.win && !main.win.isDestroyed()) main.win.webContents.send('shelf:recutProgress', m); };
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
};
