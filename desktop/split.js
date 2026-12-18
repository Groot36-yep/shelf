/*
 * Shelf desktop — split one video into one file per cartoon, without re-encoding.
 *
 * Where to cut: each cartoon's title card was found earlier (its time is the hint). Just before
 * it there's almost always a moment of black and/or silence between cartoons; Shelf cuts there.
 * A lossless cut can only start a file on a keyframe, so Shelf picks the keyframe closest to
 * that gap (encoders usually put one right where the new picture starts).
 *
 * Every piece is checked (its length must be what was asked for) before it counts as done.
 * The original file is never changed or deleted.
 */
'use strict';

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { spawn } = require('child_process');
const probe = require('./probe');
const { protocolArgs } = require('./ffproto');

const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const ffmpegPath = () => unpacked(require('ffmpeg-static'));

function ffmpeg(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin'].concat(args), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Took too long')); }, timeoutMs || 600000);
    child.stderr.on('data', (d) => { err += d; if (err.length > 4e6) err = err.slice(-2e6); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(err) : reject(new Error(err.split('\n').filter(Boolean).pop() || 'ffmpeg failed')); });
  });
}

/** Black stretches, silent stretches and keyframes between `from` and `to` seconds (absolute times). */
async function quietAndKeys(file, from, to) {
  const len = Math.max(1, to - from);
  const out = await ffmpeg(['-loglevel', 'info', '-copyts', ...protocolArgs(file), '-ss', String(Math.max(0, from)), '-t', String(len), '-i', file,
    '-vf', 'blackdetect=d=0.06:pix_th=0.12', '-af', 'silencedetect=noise=-38dB:d=0.2', '-sn', '-dn', '-f', 'null', '-'], 300000);
  const black = [], silence = [];
  for (const m of out.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)) black.push({ a: +m[1], b: +m[2] });
  let sStart = null;
  for (const line of out.split('\n')) {
    let m = line.match(/silence_start:\s*([\d.]+)/); if (m) sStart = +m[1];
    m = line.match(/silence_end:\s*([\d.]+)/); if (m && sStart != null) { silence.push({ a: sStart, b: +m[1] }); sStart = null; }
  }
  return { black, silence, keys: await containerKeys(file, from, len) };
}

/**
 * The keyframes a copied piece can start at, between from and from + len: the frames the file itself marks as keyframes
 * (not every frame the decoder treats as one: an I-frame a file doesn't mark, like the one on "Breath of Fresh
 * Squidward"'s card at 28.128, makes a copy start 2.5 s later, at the next marked one).
 */
async function containerKeys(input, from, len) {
  const out = await ffmpeg(['-loglevel', 'debug', '-copyts', ...protocolArgs(input), '-ss', String(Math.max(0, from)), '-t', String(len), '-i', input,
    '-map', '0:v:0', '-c', 'copy', '-bsf:v', 'trace_headers', '-f', 'null', '-'], 300000);
  // The stream's time base ("1k tbn": milliseconds), for the packets' times.
  const tb = /Video:[^\n]*?([\d.]+)(k?) tbn/.exec(out);
  const per = tb ? Number(tb[1]) * (tb[2] ? 1000 : 1) : 1000;
  const keys = [];
  for (const m of out.matchAll(/Packet: \d+ bytes, key frame, pts (-?\d+)/g)) keys.push(+m[1] / per);
  return keys.filter((k) => k >= from - 5 && k <= from + len + 0.05).sort((x, y) => x - y);
}

/** The moments the picture changes completely (a cut to a new shot) between from and from + len. */
async function sceneCuts(file, from, len) {
  const out = await ffmpeg(['-loglevel', 'info', '-copyts', ...protocolArgs(file), '-ss', String(Math.max(0, from)), '-t', String(len), '-i', file,
    '-an', '-sn', '-dn', '-vf', "select='gt(scene,0.15)',showinfo", '-f', 'null', '-'], 120000);
  return [...out.matchAll(/pts_time:([\d.]+)/g)].map((m) => +m[1]).sort((x, y) => x - y);
}

/**
 * Where to cut before a cartoon whose title card shows at `cardT`.
 * Returns { at (seconds, on a keyframe), gapAt, why, off (seconds between keyframe and gap) }.
 */
// How far before a title card the gap between two cartoons can be. Further back is a pause inside the cartoon before
// it: "To Love a Patty" cuts straight to the "Breath of Fresh Squidward" card with no black or silence, and the closest
// pause before that card was 27.5 seconds earlier in the dialogue; the split put those 27.5 seconds in the wrong episode.
const GAP_WITHIN = 8;
async function cutBefore(file, cardT) {
  const from = Math.max(0, cardT - 50), to = cardT + 2;
  const q = await quietAndKeys(file, from, to);
  // The gap: black (best), else silence, closest before the card, and only one right before it.
  const before = (list) => list.filter((g) => g.a <= cardT + 0.5 && g.b >= cardT - GAP_WITHIN).sort((x, y) => (cardT - x.b) - (cardT - y.b))[0];
  const blk = before(q.black), sil = before(q.silence);
  let gap = null, why = 'title card';
  if (blk && sil && Math.abs(blk.a - sil.a) < 3) { gap = { a: Math.min(blk.a, sil.a), b: Math.max(blk.b, sil.b) }; why = 'black + silence'; }
  else if (blk) { gap = blk; why = 'black'; }
  else if (sil) { gap = sil; why = 'silence'; }
  const upTo = (t) => q.keys.filter((k) => k <= t + 0.05);
  // The title card's first frame is where the next cartoon starts: the last cut to a new picture before the card was
  // read (a card holds still for a few seconds). A black or silent moment a few seconds earlier is often still the last
  // cartoon: its last line ("A Flea in Her Dome", 2.6 s), its "THE END" card ("Banned in Bikini Bottom", 4.7 s). The
  // video has a keyframe there almost always (a new picture), so the cut is exact.
  // (A card that fades in, from black or through a dark frame (Night Light's), is no sharp change: the black moments
  // count too, and the latest of all of them before the card is where it starts.)
  const cuts = (await sceneCuts(file, Math.max(0, cardT - 8), 8.4).catch(() => []))
    .concat(...q.black.filter((b) => b.b >= cardT - 8).map((b) => [b.a, b.b]))
    // ...and the video's own keyframes: an encoder starts one where the picture changes, a gradual fade included.
    .concat(q.keys.filter((k) => k >= cardT - 8));
  const cardStart = cuts.filter((t) => t <= cardT + 0.2).sort((x, y) => x - y).pop();
  // A moment both black and silent just before the card (within 3 s) is the gap between the cartoons itself: the cut goes
  // there (anything between it and the card is the next cartoon's). Black alone or silence alone isn't enough (a "THE
  // END" card can read as black, a line's pause as silence).
  const bothGap = why === 'black + silence' && cardStart != null && gap.b >= cardStart - 3 && gap.a <= cardStart + 0.2;
  if (cardStart != null && cardT - cardStart <= 6 && !bothGap) {
    const onIt = q.keys.filter((k) => Math.abs(k - cardStart) <= 0.15)[0];
    // No keyframe there (rare: an encoder that doesn't start one at each new picture): the cut is still made at the card's
    // first frame, and the two pieces next to it are made again from that frame (see writePiece), never seconds off.
    const at = onIt != null ? onIt : cardStart;
    return { at: Math.round(at * 1000) / 1000, gapAt: Math.round(cardStart * 100) / 100, why: 'title card', off: 0, exact: onIt == null };
  }
  let at = null, target;
  if (gap) {
    target = gap.b;
    // A keyframe inside the gap (or right at its end) is perfect; else the nearest one before it, if it's close; else the
    // first one after the gap, up to the card (a moment of the gap in the next episode, never the last cartoon's end).
    const inGap = q.keys.filter((k) => k >= gap.a - 0.05 && k <= gap.b + 0.7);
    if (inGap.length) at = inGap[inGap.length - 1];
    else {
      const prior = upTo(target);
      if (prior.length && target - prior[prior.length - 1] <= 1.5) at = prior[prior.length - 1];
      else { const after = q.keys.filter((k) => k > target && k <= cardT + 0.05); if (after.length) at = after[0]; else if (prior.length) at = prior[prior.length - 1]; }
    }
  } else {
    // No gap: the show cuts straight to the card. The card's own first frame is a new picture, where the video almost
    // always has a keyframe: the last one at or before the card (11:35.90, the first frame of "Breath of Fresh
    // Squidward"'s card).
    const prior = upTo(cardT);
    target = prior.length ? prior[prior.length - 1] : cardT - 0.5;
    at = prior.length ? target : null;
  }
  if (at == null) at = q.keys[0] != null ? q.keys[0] : target;
  return { at: Math.round(at * 1000) / 1000, gapAt: Math.round(target * 100) / 100, why, off: Math.round(Math.abs(at - target) * 10) / 10 };
}

/** No title card to go by: the cleanest episode break nearest an estimated time (from episode lengths). */
async function cutNear(file, est) {
  const q = await quietAndKeys(file, Math.max(0, est - 75), est + 75);
  // Strongly prefer black + silence > black > long silence (>= 0.7 s) > short speech pause,
  // so a brief dialogue pause inside Part 1 never beats a real black screen break 20 s away.
  const gaps = [];
  const usedSil = new Set();
  for (const b of q.black) {
    const si = q.silence.findIndex((s) => s.a <= b.b + 2.5 && s.b >= b.a - 2.5);
    if (si >= 0) {
      usedSil.add(si);
      const s = q.silence[si];
      gaps.push({ kind: 'black + silence', tier: 0, a: Math.min(b.a, s.a), b: Math.max(b.b, s.b) });
    } else {
      gaps.push({ kind: 'black', tier: 1, a: b.a, b: b.b });
    }
  }
  q.silence.forEach((s, idx) => {
    if (usedSil.has(idx)) return;
    gaps.push({ kind: 'silence', tier: s.b - s.a >= 0.7 ? 2 : 3, a: s.a, b: s.b });
  });
  const rank = (g) => Math.abs((g.a + g.b) / 2 - est) - Math.min(g.b - g.a, 2) * 15;
  gaps.sort((x, y) => x.tier - y.tier || rank(x) - rank(y));
  const gap = gaps[0] || null;
  const target = gap ? gap.b : est;
  let at = null, exact = false;
  if (gap) {
    const inGap = q.keys.filter((k) => k >= gap.a - 0.05 && k <= gap.b + 0.7);
    if (inGap.length) at = inGap[inGap.length - 1];
  }
  if (at == null) {
    const near = q.keys.slice().sort((x, y) => Math.abs(x - target) - Math.abs(y - target))[0];
    if (near != null && Math.abs(near - target) <= 1.5) at = near;
    else { at = target; exact = true; }
  }
  return { at: Math.round(at * 1000) / 1000, gapAt: Math.round(target * 100) / 100, why: gap ? gap.kind : 'estimate', off: Math.round(Math.abs(at - target) * 10) / 10, exact };
}

/**
 * Work out all the cuts for one video.
 * cardTimes: when each cartoon's title card shows, in order (first may be null: starts at 0).
 * Returns [{ start, end }] covering the whole video, plus details for each cut.
 */
async function planCuts(file, cardTimes) {
  const secs = await probe.duration(file);
  if (!secs) throw new Error('Couldn’t read how long this video is');
  const cuts = [];
  for (let i = 1; i < cardTimes.length; i++) {
    if (cardTimes[i] == null) throw new Error('A title card is missing, so Shelf can’t tell where to cut');
    cuts.push(await cutBefore(file, cardTimes[i]));
  }
  const points = [0].concat(cuts.map((c) => c.at), [secs]);
  for (let i = 1; i < points.length; i++) {
    if (points[i] - points[i - 1] < 60) throw new Error('A piece would be under a minute long, so Shelf didn’t cut');
  }
  return { secs, cuts, pieces: points.slice(1).map((end, i) => ({ start: points[i], end })) };
}

/** Copy one piece of `file` (from start to end seconds) into `dest`, losslessly. */
// ffmpeg's name for each container (the piece keeps the original's).
const FORMAT = { mkv: 'matroska', mp4: 'mp4', m4v: 'mp4', mov: 'mov', avi: 'avi', ts: 'mpegts', m2ts: 'mpegts', webm: 'webm', mpg: 'mpeg', mpeg: 'mpeg', wmv: 'asf' };

// Is there a keyframe at t (a copied piece can only start or end there)? → boolean
async function keyAt(input, t) {
  return (await containerKeys(input, Math.max(0, t - 3), 4)).some((k) => Math.abs(k - t) <= 0.05);
}
// The picture made again, from exactly start to exactly end (sound, subtitles and the rest copied as they are): for a cut
// where the video has no keyframe. As close to the original as can be: the graphics card's encoder at a high quality
// when there is one (H.264 stays H.264, HEVC stays HEVC), else the processor's.
async function encodePiece(input, start, end, dest, fmt) {
  const probeOut = await ffmpeg(['-loglevel', 'info', ...protocolArgs(input), '-i', input, '-f', 'null', '-t', '0', '-'], 60000).catch((e) => String(e.message || ''));
  const codec = (/Video: (\w+)/.exec(probeOut) || [])[1] || 'h264';
  const tenBit = /Video: [^\n]*(p10|10le)/.test(probeOut);
  const hevc = codec === 'hevc';
  let card = { h264: false, hevc: false };
  try { card = await require('./videoconvert').encoders(); } catch (e) { /* the processor, then */ }
  const v = hevc
    ? (card.hevc ? ['-c:v:0', 'hevc_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '19', '-b:v', '0'].concat(tenBit ? ['-profile:v', 'main10'] : []) : ['-c:v:0', 'libx265', '-preset', 'medium', '-crf', '17', '-x265-params', 'log-level=error'])
    : (card.h264 ? ['-c:v:0', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '18', '-b:v', '0'] : ['-c:v:0', 'libx264', '-preset', 'medium', '-crf', '16']);
  // (Read from a little before, then from exactly start: seeking the input straight to start while the sound is copied
  // made ffmpeg ignore the length, and the piece ran to the end of the video.)
  const pre = Math.max(0, start - 10);
  const args = ['-loglevel', 'error', '-y', ...protocolArgs(input), '-ss', String(pre), '-i', input, '-ss', String(start - pre), '-t', String(end - start),
    '-map', '0:v?', '-map', '0:a?', '-map', '0:s?'].concat(fmt === 'matroska' ? ['-map', '0:t?'] : [], ['-c', 'copy'], v,
    ['-map_metadata', '0', '-map_chapters', '-1', '-f', fmt, dest]);
  await ffmpeg(args, 3600000);
}

async function writePiece(file, start, end, dest) {
  // ffmpeg's segment mode cuts a copied stream exactly at keyframes. (Simply trimming with -ss/-t
  // can drop the keyframe at the cut, because frames are stored in a slightly different order
  // than they're shown; the piece would then start seconds late and lose its title card.)
  const ext = path.extname(dest).slice(1).toLowerCase();
  const fmt = FORMAT[ext] || ext;
  const secs = await probe.duration(file);
  const times = [];
  if (start > 0.05) times.push(start);
  if (!secs || end < secs - 0.05) times.push(end);
  // A cut where the video has no keyframe (see cutBefore): this piece is made again from exactly there.
  const exactAt = async (t) => !(await keyAt(file, t).catch(() => true));
  if ((start > 0.05 && await exactAt(start)) || (secs && end < secs - 0.05 && await exactAt(end))) {
    await encodePiece(file, start, end, dest, fmt);
    return checkLength(dest, end - start);
  }
  const want = start > 0.05 ? 1 : 0; // which segment is this piece
  const pattern = dest.replace(/%/g, '%%') + '.part%d.' + ext;
  const made = (k) => dest + '.part' + k + '.' + ext;
  // (-copyts: the cut times are the video's own. Without it ffmpeg first shifts a video that starts at 0.058 s to 0, a
  // keyframe at 28.128 comes before the cut asked for at 28.108, and the cut slips to the next keyframe, 2.5 s on.)
  const args = ['-loglevel', 'error', '-y', '-copyts', ...protocolArgs(file), '-i', file,
    '-map', '0:v?', '-map', '0:a?', '-map', '0:s?'].concat(fmt === 'matroska' ? ['-map', '0:t?'] : [], [
    '-c', 'copy', '-map_metadata', '0', '-map_chapters', '-1',
    '-f', 'segment', '-segment_format', fmt, '-reset_timestamps', '1']);
  // Asked for a little before each keyframe (halfway back to the one before it, at most 0.4 s): the segment mode starts a
  // piece at the first keyframe at or after the time asked, and measures time a hair differently from the file (a cut
  // asked for 0.02 s before the keyframe at 28.128 of a piece starting at -0.021 s went to the next one, 2.5 s on).
  const ask = [];
  for (const t of times) {
    const near = await containerKeys(file, Math.max(0, t - 4), 4.1).catch(() => []);
    const prev = near.filter((k) => k < t - 0.05).pop();
    ask.push(Math.max(0, t - Math.min(0.4, prev != null ? (t - prev) / 2 : 0.4)));
  }
  if (ask.length) args.push('-segment_times', ask.map((t) => t.toFixed(3)).join(','));
  args.push(pattern);
  try {
    await ffmpeg(args, 900000);
    await fsp.rename(made(want), dest);
  } finally {
    for (let k = 0; k < 4; k++) if (k !== want || !(await fsp.stat(dest).catch(() => null))) await fsp.unlink(made(k)).catch(() => {});
  }
  // The picture as long as asked (within 0.3 s): else this piece is made again from exactly start to end. A cut a keyframe
  // off would put seconds of one episode in the next.
  const got = await videoLen(dest).catch(() => 0);
  if (Math.abs(got - (end - start)) > 0.3) {
    await fsp.unlink(dest).catch(() => {});
    await encodePiece(file, start, end, dest, fmt);
  }
  return checkLength(dest, end - start);
}
/** How long a file's picture is (copied through, not decoded; a subtitle track can run on past it). */
async function videoLen(file) {
  const log = await ffmpeg(['-loglevel', 'info', ...protocolArgs(file), '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], 300000);
  const all = [...log.matchAll(/time=(\d+):(\d+):([\d.]+)/g)];
  const m = all[all.length - 1];
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : probe.duration(file);
}
async function checkLength(dest, len) {
  const got = await probe.duration(dest);
  if (!got || Math.abs(got - len) > Math.max(3, len * 0.02)) {
    await fsp.unlink(dest).catch(() => {});
    throw new Error('A piece came out the wrong length (' + Math.round(got || 0) + ' s instead of ' + Math.round(len) + ' s), so it was removed');
  }
  return got;
}

/**
 * Several pieces of `input` in one pass, into `dir` (for a video on your server, `input` is its address on the
 * reader in remoteread.js, so it crosses the network once). secs: its length. pieces: [{ start, end }].
 * Returns the files, in the pieces' order. Each is checked for length, as in writePiece.
 */
async function writePieces(input, secs, pieces, dir, ext) {
  const fmt = FORMAT[ext] || ext;
  const bounds = [];
  pieces.forEach((p) => { if (p.start > 0.05) bounds.push(p.start); if (!secs || p.end < secs - 0.05) bounds.push(p.end); });
  const times = [...new Set(bounds.map((t) => +t.toFixed(3)))].sort((a, b) => a - b);
  const args = ['-loglevel', 'error', '-y', '-copyts', ...protocolArgs(input), '-i', input, // (-copyts: see writePiece)
    '-map', '0:v?', '-map', '0:a?', '-map', '0:s?'].concat(fmt === 'matroska' ? ['-map', '0:t?'] : [], [
    '-c', 'copy', '-map_metadata', '0', '-map_chapters', '-1',
    '-f', 'segment', '-segment_format', fmt, '-reset_timestamps', '1']);
  if (times.length) args.push('-segment_times', times.map((t) => Math.max(0, t - 0.02).toFixed(3)).join(','));
  args.push(path.join(dir.replace(/%/g, '%%'), 'part%d.' + ext));
  await ffmpeg(args, 3600000);
  const out = [];
  for (const p of pieces) {
    const file = path.join(dir, 'part' + times.filter((t) => t <= p.start + 0.01).length + '.' + ext);
    const got = await probe.duration(file);
    const len = p.end - p.start;
    if (!got || Math.abs(got - len) > Math.max(3, len * 0.02)) throw new Error('A piece came out the wrong length (' + Math.round(got || 0) + ' s instead of ' + Math.round(len) + ' s)');
    out.push(file);
  }
  return out;
}

module.exports = { planCuts, writePiece, writePieces, cutBefore, cutNear, quietAndKeys, sceneCuts, containerKeys, videoLen };
