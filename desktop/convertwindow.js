/*
 * Shelf desktop — what the Convert Videos window asks for: picking videos and a folder, looking at one, trying qualities,
 * converting (see videoconvert.js).
 * main: what it uses of main.js (listed there, where it starts).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const P = require('../app/js/parser.js');
const { app, dialog, shell } = require('electron');

module.exports = function convertWindow(main) {
  const { allowedSources, handle } = main;

  // ---- Convert Videos: smaller, or another format or size, on the graphics card (see desktop/videoconvert.js) ----
  // Only videos you added to Shelf, or picked in the Convert window, can be converted; only a folder you picked there
  // can be written to (besides each video's own folder).
  const convertSources = new Set();
  let convertFolder = null;
  const vc = () => require('./videoconvert');
  const convertOk = (p) => typeof p === 'string' && (allowedSources.has(path.resolve(p)) || convertSources.has(path.resolve(p))) && P.VIDEO_EXT.includes(path.extname(p).slice(1).toLowerCase());
  const vcSend = (m) => { if (main.win && !main.win.isDestroyed()) main.win.webContents.send('shelf:vcProgress', m); };
  const vcCodec = (c) => (['h264', 'hevc', 'av1'].includes(c) ? c : 'hevc');
  handle('shelf:vcEncoders', () => vc().encoders());
  handle('shelf:vcPick', async () => {
    const r = await dialog.showOpenDialog(main.win, { title: 'Pick the videos to convert', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Videos', extensions: P.VIDEO_EXT }] });
    if (r.canceled) return [];
    return r.filePaths.map((f) => path.resolve(f)).filter((f) => P.VIDEO_EXT.includes(path.extname(f).slice(1).toLowerCase())).map((f) => {
      convertSources.add(f);
      let size = 0; try { size = fs.statSync(f).size; } catch (e) { /* gone */ }
      return { file: f, name: path.basename(f), size };
    });
  });
  handle('shelf:vcPickFolder', async () => {
    const r = await dialog.showOpenDialog(main.win, { title: 'Where should the converted videos go?', properties: ['openDirectory', 'createDirectory'] });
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
};
