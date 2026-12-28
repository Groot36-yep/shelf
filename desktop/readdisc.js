/*
 * Shelf desktop — the first minutes of videos copied off a disc ("title_t00.mkv"): everything written on the screen, one frame
 * a second, for the window to work out which movie it is (app/js/disc.js). Read-only, on this computer.
 * main: what it uses of main.js (listed there, where it starts).
 */
'use strict';
const path = require('path');
const cardeye = require('./cardeye.js');
const hwaccel = require('./hwaccel');
const probe = require('./probe');

const MINUTES = 10; // a title comes by then, and a reel of trailers has shown a dozen titles

module.exports = function readDisc(main) {
  const { askFirst, handle, lookApproved, n, pickedVideos } = main;
  handle('shelf:readDisc', async (paths) => {
    const files = pickedVideos(paths).slice(0, 200);
    if (!files.length) return {};
    if (!cardeye.available()) throw new Error('the fast reader can’t run on this PC. Search for the movie by name instead');
    cardeye.start().catch(() => {}); // ready by the time you've answered
    const yes = await askFirst(files, {
      kind: 'cards', ok: 'Read Title Cards', title: n(files, 'Find out what this video is?', 'Find out what these # videos are?'),
      lead: 'Their names come from the disc and say nothing. Shelf reads the words on the screen in the first ' + MINUTES + ' minutes, then looks the title up.',
      points: [{ icon: 'lock', text: 'Read on this computer. No pictures or sound are uploaded' }, { icon: 'eye', text: 'Words that look like a title are sent to TMDB to search for it' }, { icon: 'clock', text: 'About 10 seconds per video' }]
    });
    if (!yes) return null;
    files.forEach((f) => lookApproved.add(f));
    main.cardCancel = false;
    const send = (msg) => { if (main.win && !main.win.isDestroyed()) main.win.webContents.send('shelf:cardProgress', msg); };
    const out = {}, total = files.length;
    send({ kind: 'queue', paths: files, total });
    try {
      for (const [index, f] of files.entries()) {
        if (main.cardCancel) break;
        send({ kind: 'start', path: f, file: path.basename(f), index, total });
        const frames = [];
        let secs = null;
        try {
          secs = await probe.duration(f);
          const len = Math.min(MINUTES * 60, secs || MINUTES * 60);
          const big = await hwaccel.videoInfo(f).then((v) => !!v && v.height >= 1000, () => false);
          let told = 0;
          await cardeye.look(f, { from: 0, len, big, show: true }, (fr) => {
            frames.push({ t: fr.t, lines: fr.lines.map((l) => ({ text: l.text, conf: l.conf, y: l.y, h: l.h })) });
            if (fr.pic) send({ kind: 'read', path: f, t: fr.t, lines: fr.lines, image: fr.pic });
            if (Date.now() - told > 150) { told = Date.now(); send({ kind: 'step', path: f, index, total, frac: Math.min(1, fr.t / len) }); }
            return main.cardCancel;
          });
          // (Stopped half way: too little to judge by.)
          if (!main.cardCancel) out[f] = { secs, frames };
        } catch (e) { out[f] = { secs, error: String((e && e.message) || e).slice(0, 200) }; }
      }
    } finally { send({ kind: 'end', total, stopped: main.cardCancel }); }
    return out;
  });
};
