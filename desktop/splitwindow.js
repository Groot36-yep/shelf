/*
 * Shelf desktop — the Inspect / Split window: a video opened for it (on this PC or on your server), its pictures and
 * sound levels, and where Shelf would cut.
 * main: what it uses of main.js (listed there, where it starts).
 */
'use strict';

const path = require('path');
const crypto = require('crypto');
const probe = require('./probe');
const P = require('../app/js/parser.js');

module.exports = function splitWindow(main) {
  const { allowedSources, askFirst, frameJpeg, frameLane, frameRate, handle, mediaTokens, n, pickedVideos, scanner, stopJobs } = main;

  // ---- Split window ----
  // also: other videos you'll step through with "Save & Next" — asked about together, once.
  const approvedMedia = new Set();
  // A video on your Plex server that Fix My Plex Library listed: played and pictured straight from the server
  // through the reader title cards use (over your SSH connection, into memory only; nothing is saved or
  // installed). The connection is held only while the window is open.
  const remoteOpen = new Map(); // token → { ext, release() }
  const onServerVideo = (p) => typeof p === 'string' && main.plexFix.isListed(p) && P.VIDEO_EXT.includes(path.posix.extname(p).slice(1).toLowerCase());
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
      main.plexSend.withSession((s) => new Promise((done) => {
        require('./remoteread').open(s.sftp).then((proxy) => proxy.add(p).then((one) => {
          release = () => { Promise.resolve(one.done()).catch(() => {}).then(() => proxy.close()).catch(() => {}).then(done); };
          resolve(one);
        }, (e) => { proxy.close().catch(() => {}); done(); reject(e); }), (e) => { done(); reject(e); });
      })).catch(reject);
    }).catch((e) => { throw new Error(require('./server').friendly(e, (main.plexSend.cfg() || {}).host || '').message); });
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

  return { approvedMedia, remoteOpen, onServerVideo, videoOk, soundSources, soundPlan };
};
