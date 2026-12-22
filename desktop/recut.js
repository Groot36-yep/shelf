/*
 * Shelf desktop — episodes split too early, put right.
 *
 * Before 2.12.1 a split cut at the black or silent moment nearest before the next cartoon's title card, however far back:
 * where a show cuts straight to its card, that was a pause in the dialogue, and the end of one episode (up to 49 s)
 * played at the start of the next ("To Love a Patty" lost its last 27 s to "Breath of Fresh Squidward").
 *
 * The pieces already hold everything: what's missing from the end of one is at the start of the next, before its
 * title card. measure() finds where the later piece's own title card starts; fix() moves what comes before it back onto
 * the end of the earlier piece (joined losslessly: both are copies of the same video, cut at a keyframe) and starts the
 * later piece at its card. Nothing is re-encoded unless the card has no keyframe (see split.js writePiece). The new
 * files are checked (lengths add up to what they were) before they count; the old ones are only replaced by the caller.
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { place, copyChecked } = require('./safecopy.js');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const probe = require('./probe');
const split = require('./split');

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

// How long the picture is (copied through, not decoded): a subtitle track can run on past it (1.3 s in one SpongeBob
// piece), and the container's length then says more than there is to see.
async function videoLen(file) {
  const log = await ffmpeg(['-loglevel', 'info', '-protocol_whitelist', 'file', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], 300000);
  const all = [...log.matchAll(/time=(\d+):(\d+):([\d.]+)/g)];
  const m = all[all.length - 1];
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : probe.duration(file);
}

// Overrun shorter than this is left alone (a fade, a black frame or two).
const MIN_OVERRUN = 1.0;
// The title card is looked for in the later piece's first LOOK seconds.
const LOOK = 75;

/** The episode title in a Plex name ("Show - S05E10 - Breath of Fresh Squidward.mkv"), or null. */
function titleOf(file) {
  const m = / - S\d+E\d+(?:-E\d+)? - (.+)\.[A-Za-z0-9]+$/.exec(path.basename(file));
  return m ? m[1].trim() : null;
}

/**
 * Where a later piece's own title card starts: { card (seconds the card was read at), at (where it starts, the cut),
 * exact } or { card: null } when it can't be read. read(file, t) → readings of the frame at t (scan.js readMany of
 * frameVariants); isTitle(readings) → true when they name this piece's title.
 */
async function measure(file, opts) {
  const o = opts || {};
  for (let t = 0; t <= LOOK; t += 1) {
    if (o.cancelled && o.cancelled()) return { card: null };
    const got = await o.read(file, t).catch(() => []);
    if (got.length && o.isTitle(got)) {
      const c = await split.cutBefore(file, t);
      return { card: t, at: Math.max(0, c.at), exact: !!c.exact };
    }
  }
  return { card: null };
}

/** Pairs to look at, from Shelf's split records: [{ source, pieces: [file, file, …] }] in the order they play. */
function pairsOf(records) {
  const out = [];
  for (const r of records) for (let k = 1; k < r.pieces.length; k++) out.push({ source: r.source, before: r.pieces[k - 1], after: r.pieces[k] });
  return out;
}

/**
 * Put one pair right: `before` gets the first `at` seconds of `after` added to its end; `after` starts at `at`. The new
 * files are written to beforeOut / afterOut (which must not exist). → { before: seconds, after: seconds }.
 */
async function fix(before, after, at, beforeOut, afterOut) {
  const [lenB, lenA] = await Promise.all([videoLen(before), videoLen(after)]);
  if (!lenB || !lenA) throw new Error('Couldn’t read how long the episodes are');
  if (!(at > 0 && at < lenA - 30)) throw new Error('Nothing to move');
  const ext = path.extname(after);
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'shelf-recut-'));
  try {
    // The start of the later piece, up to its card: its own piece (lossless when the card starts on a keyframe).
    const head = path.join(tmp, 'head' + ext);
    await split.writePiece(after, 0, at, head);
    // Joined onto the earlier one, copied as it is (the same video, cut at a keyframe: it plays straight on).
    const list = path.join(tmp, 'list.txt');
    const q = (f) => "file '" + f.replace(/\\/g, '/').replace(/'/g, "'\\''") + "'";
    // (Each as long as its picture: the second starts right where the first one's picture ends.)
    await fsp.writeFile(list, q(before) + '\nduration ' + lenB.toFixed(3) + '\n' + q(head) + '\n');
    const joined = path.join(tmp, 'joined' + ext);
    await ffmpeg(['-loglevel', 'error', '-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file', '-i', list, '-map', '0', '-c', 'copy', '-map_metadata', '0', joined], 900000);
    // The later piece from its card on.
    const rest = path.join(tmp, 'rest' + ext);
    await split.writePiece(after, at, lenA, rest);
    // Checked: as long as they should be, together as long as before.
    const [gotB, gotA] = await Promise.all([videoLen(joined), videoLen(rest)]);
    if (!gotB || Math.abs(gotB - (lenB + at)) > 1.5) throw new Error('The first episode came out the wrong length (' + Math.round(gotB || 0) + ' s instead of ' + Math.round(lenB + at) + ' s)');
    if (!gotA || Math.abs(gotA - (lenA - at)) > 1.5) throw new Error('The second episode came out the wrong length (' + Math.round(gotA || 0) + ' s instead of ' + Math.round(lenA - at) + ' s)');
    await move(joined, beforeOut);
    await move(rest, afterOut);
    return { before: gotB, after: gotA };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
// Into place, never over a file that's there (across drives too).
async function move(from, to) {
  if (fs.existsSync(to)) throw Object.assign(new Error('A file with this name already exists: ' + path.basename(to)), { code: 'EEXIST' });
  const [a, b] = await Promise.all([fsp.stat(from), fsp.stat(path.dirname(to))]);
  if (a.dev === b.dev) return place(from, to);
  await copyChecked(from, to); // (another drive: copied under a temporary name, read back, then named)
  await fsp.unlink(from).catch(() => {}); // (it's in a temporary folder that's deleted next anyway)
}
/**
 * The server's copies replaced with the put-right files: files [{ local, remote }] (a pair), over one SSH session `s`
 * (server.js Session: stat, upload, rename, unlink). All are sent and checked first, under names Plex ignores
 * ("….shelf-new"), so a failure there changes nothing on the server. Only then are the old ones set aside
 * ("….shelf-original": Plex ignores them, Free Up Space deletes them) and the new ones put in their place.
 * → the folders that changed (for Plex to rescan).
 */
async function replaceOnServer(s, files, verify) {
  const all = files.map((f) => ({ local: f.local, remote: f.remote, fresh: f.remote + '.shelf-new' }));
  try {
    for (const f of all) { await s.unlink(f.fresh).catch(() => {}); await s.upload(f.local, f.fresh, { verify }); }
  } catch (e) {
    for (const f of all) await s.unlink(f.fresh).catch(() => {});
    throw e;
  }
  const dirs = new Set();
  for (const f of all) {
    let aside = f.remote + '.shelf-original';
    for (let k = 2; await s.stat(aside).catch(() => null); k++) aside = f.remote.replace(/(\.[^./]+)$/, '.' + k + '$1') + '.shelf-original';
    await s.rename(f.remote, aside, false);
    await s.rename(f.fresh, f.remote, false);
    dirs.add(path.posix.dirname(f.remote));
  }
  return [...dirs];
}
/** A free temporary name next to `file` (".shelf-recut-xxxx.mkv"). */
function tempBeside(file) { return path.join(path.dirname(file), '.shelf-recut-' + crypto.randomBytes(4).toString('hex') + path.extname(file)); }

module.exports = { measure, fix, pairsOf, titleOf, tempBeside, videoLen, replaceOnServer, MIN_OVERRUN };
