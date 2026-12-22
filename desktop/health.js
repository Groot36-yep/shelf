/*
 * Shelf desktop — the video health check: will this file play all the way through?
 *
 * Quick check (a second or two; only parts of the file are read, so it works over the network too):
 *   - is the file as long as its own header says (a download or copy that stopped part-way isn't)?
 *   - are there empty stretches in it (a copy cut off by a crash or a full drive can be the right size, full of zeros)?
 *   - does it open, with a picture and sound, and do a few moments spread through it, and its end, really decode?
 * Full check: every frame is decoded, so any damage anywhere is found, with the times. As slow as that sounds.
 *
 * Only reads; never changes a video. Videos on the server come through remoteread.js. A read that fails there (the
 * connection dropped) makes the answer "couldn't check", never "broken".
 *
 * A result: { status: 'ok' | 'warn' | 'bad' | 'unknown', problems: [{ code, text, at }], seconds, full }.
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { protocolArgs } = require('./ffproto');

const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const ffmpegPath = () => unpacked(require('ffmpeg-static'));
const VERSION = 1; // of the checks: results from older ones are looked at again

const BLOCK = 64 * 1024;
const SAMPLES = 32;       // places looked at for empty stretches
const SLACK = 4096;       // bytes a file may be short of what its header says before that counts
const GAP = 1.2;          // seconds without a new frame that count as missing, when there's damage too
const END_SLACK = 20;     // seconds the picture may stop before the file's end (credits' sound, a long subtitle track)

function clock(t) {
  t = Math.max(0, Math.floor(t || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + s : m + ':' + s;
}
const about = (s) => (s < 90 ? Math.max(1, Math.round(s)) + ' seconds' : Math.round(s / 60) + ' minutes');

async function readAt(fh, pos, len) {
  const buf = Buffer.alloc(len);
  const { bytesRead } = await fh.read(buf, 0, len, pos);
  return buf.subarray(0, bytesRead);
}

// ---- The container: does the file reach as far as it says it does? ----
/** → { kind, end } — end: where the file should end by its own header (null: it doesn't say). noIndex: an MP4 without its index. */
async function container(fh, size) {
  const head = await readAt(fh, 0, 4096);
  if (head.length < 16) return { kind: '', end: null };
  if (/^(ftyp|moov|mdat|free|wide|skip)$/.test(head.toString('latin1', 4, 8))) {
    let pos = 0, moov = false, end = 0;
    for (let n = 0; pos + 8 <= size && n < 5000; n++) {
      const h = await readAt(fh, pos, 16);
      if (h.length < 8 || !/^[ -~\xa9]{4}$/.test(h.toString('latin1', 4, 8))) break; // (padding after the last box)
      let len = h.readUInt32BE(0);
      if (h.toString('latin1', 4, 8) === 'moov') moov = true;
      if (len === 1 && h.length >= 16) len = Number(h.readBigUInt64BE(8));
      else if (len === 0) { end = size; break; } // "to the end of the file"
      if (len < 8) break;
      pos += len; end = pos;
    }
    return { kind: 'mp4', end: end || null, noIndex: !moov };
  }
  if (head.readUInt32BE(0) === 0x1a45dfa3) {
    const vint = (i, marker) => {
      const first = head[i]; if (!first) return null;
      let len = 1; while (!(first & (0x80 >> (len - 1)))) len++;
      if (i + len > head.length) return null;
      let v = BigInt(marker ? first : first & (0xff >> len)), ones = (first & (0xff >> len)) === (0xff >> len);
      for (let k = 1; k < len; k++) { v = (v << 8n) | BigInt(head[i + k]); if (head[i + k] !== 0xff) ones = false; }
      return { v: Number(v), len, unknown: ones };
    };
    const hSize = vint(4); if (!hSize) return { kind: 'mkv', end: null };
    const p = 4 + hSize.len + hSize.v;
    const id = vint(p, true), len = id && vint(p + id.len);
    if (!len || id.v !== 0x18538067 || len.unknown) return { kind: 'mkv', end: null };
    return { kind: 'mkv', end: p + id.len + len.len + len.v };
  }
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'AVI ') {
    const len = head.readUInt32LE(4);
    return { kind: 'avi', end: len ? len + 8 : null };
  }
  return { kind: '', end: null };
}

/** How much of the file is empty (all zeros), 0..1, from places spread through it. */
async function emptiness(fh, size, stopped) {
  if (size < BLOCK * 4) return 0;
  const places = Math.min(SAMPLES, Math.floor(size / BLOCK)), step = (size - BLOCK) / (places - 1);
  let empty = 0;
  for (let i = 0; i < places; i += 4) {
    if (stopped()) return 0;
    const some = [];
    for (let k = i; k < Math.min(places, i + 4); k++) some.push(readAt(fh, Math.floor(k * step), BLOCK));
    for (const b of await Promise.all(some)) if (b.length && !b.some((x) => x !== 0)) empty++;
  }
  return empty / places;
}

// ---- Decoding ----
// What ffmpeg says when a frame is really broken. (It says other things too, about files that play perfectly.)
const DAMAGE = /error while decoding|concealing \d+|corrupt|invalid nal unit size|missing picture in access unit|cabac decode|cabac_init_idc|top block unavailable|left block unavailable|ac-tex damaged|slice mismatch|marker does not match|mb_type|error submitting packet|invalid data found when processing|channel element .* is not allocated|prediction is not allowed|bitstream (damaged|error)|skip_data_stream|read_code_table|expected .* got|invalid level prefix|out of range|file ended prematurely|stream ends prematurely|packet too small|invalid frame/i;
// …and what it says after jumping into the middle of a good one: frames it needs from before that point.
const JUMP = /could not find ref with poc|co located pocs|mmco:|reference picture missing|number of reference frames|illegal short term|first slice .* missing|non-existing pps|pps id out of range|sps unavailable|error constructing the frame rps|duplicate poc|non[- ]monoton|undecodable nal|application provided invalid/i;

function ffmpeg(args, o) {
  o = o || {};
  return new Promise((resolve) => {
    let child;
    try { child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin'].concat(args), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: -1, err: '', failed: true }); }
    if (o.children) o.children.add(child);
    let err = '', rest = '', out = '', frames = 0, time = 0, late = false;
    const bad = [], gaps = [];
    let timer = null, tb = 0;
    // (No news for a long while means it's stuck; a full check of a long film is only slow.)
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => { late = true; child.kill(); }, o.quiet || 90000); };
    alive();
    child.stdout.on('data', (d) => {
      alive(); out += d;
      const lines = out.split('\n'); out = lines.pop();
      for (const l of lines) {
        if (o.each) { // one line a frame: "stream, dts, pts, …"
          const b = /^#tb 0: (\d+)\/(\d+)/.exec(l); if (b) { tb = +b[1] / +b[2]; continue; }
          const p = /^0,\s*-?\d+,\s*(-?\d+),/.exec(l); if (!p || !tb) continue;
          const t = +p[1] * tb;
          if (frames && t - time > GAP) gaps.push([time, t]);
          frames++; time = Math.max(time, t); continue;
        }
        const m = /^(frame|out_time_us)=\s*(-?\d+)/.exec(l); if (!m) continue;
        if (m[1] === 'frame') frames = +m[2]; else time = Math.max(0, +m[2] / 1e6);
      }
      if (o.onTime) o.onTime(time);
    });
    child.stderr.on('data', (d) => {
      alive();
      if (err.length < 60000) err += d;
      rest += d; const lines = rest.split(/\r?\n/); rest = lines.pop().slice(-2000);
      for (const l of lines) if (DAMAGE.test(l) && !JUMP.test(l)) { if (bad.length < 20000) bad.push(time); }
    });
    const end = (code) => { clearTimeout(timer); if (o.children) o.children.delete(child); if (DAMAGE.test(rest) && !JUMP.test(rest)) bad.push(time); resolve({ code, err, frames, time, bad, gaps, late }); };
    child.on('error', () => end(-1)); child.on('close', end);
  });
}

/** What's in the file: { seconds, video: { fps, codec }, audio } (seconds null: it doesn't say). */
async function look(input, o) {
  const r = await ffmpeg([...protocolArgs(input), '-i', input], o);
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.err);
  const lines = r.err.split(/\r?\n/).filter((l) => /^\s*Stream #0/.test(l));
  const v = lines.find((l) => /: Video:/.test(l) && !/attached pic/.test(l));
  const fps = v && (/([\d.]+)(k?) fps/.exec(v) || /([\d.]+)(k?) tbr/.exec(v));
  return {
    opened: /^Input #0/m.test(r.err), late: r.late, seconds: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : null,
    video: v ? { fps: fps ? +fps[1] * (fps[2] ? 1000 : 1) : 0, codec: (/: Video: (\w+)/.exec(v) || [])[1] || '' } : null,
    audio: lines.some((l) => /: Audio:/.test(l))
  };
}
const decodeArgs = (input, before, after) => [...before, ...protocolArgs(input), '-i', input, ...after, '-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn', '-f', 'null', '-progress', 'pipe:1', '-nostats', '-'];
// Every frame's own time comes out, so a stretch that's missing is known exactly.
const everyFrame = (input) => [...protocolArgs(input), '-i', input, '-map', '0:V:0', '-c:v', 'wrapped_avframe', '-fps_mode', 'passthrough', '-f', 'framecrc', '-flush_packets', '1', 'pipe:1', '-map', '0:a:0?', '-f', 'null', '-'];
const moment = (input, at, len, o) => ffmpeg(['-loglevel', 'error', '-threads', '2'].concat(decodeArgs(input, ['-ss', Math.max(0, at).toFixed(2)], ['-t', String(len)])), o);

/**
 * Check one video. src: { file } on this PC, or { url, fh, size, failed() } on the server (remoteread.js).
 * o: { full, stopped(), onFrac(0..1), children: a Set the running ffmpegs are kept in (kill them to stop) }.
 */
async function check(src, o) {
  o = o || {};
  const stopped = o.stopped || (() => false), problems = [];
  const input = src.file || src.url, run = { children: o.children, quiet: src.url ? 120000 : 60000 };
  let stuck = false; // a read or ffmpeg that got no answer for ages: a drive or network problem, not a verdict
  const tried = (r) => { if (r.late) stuck = true; return r; };
  const add = (code, text, at) => problems.push(at == null ? { code, text } : { code, text, at: Math.round(at) });
  const answer = (status, seconds) => {
    // The connection dropped (or you clicked Stop) somewhere in there: whatever it looked like doesn't count.
    if (stopped()) return { status: 'unknown', problems: [{ code: 'STOPPED', text: 'Stopped' }], seconds: null, full: false };
    if (src.failed && src.failed()) return { status: 'unknown', problems: [{ code: 'LOST', text: 'Couldn’t read it from the server' }], seconds: null, full: false };
    if (stuck) return { status: 'unknown', problems: [{ code: 'SLOW', text: 'It took too long to read' }], seconds: null, full: false };
    return { status, problems, seconds: seconds ? Math.round(seconds) : null, full: !!o.full };
  };
  let fh = src.fh, info, size, there = 1; // there: how much of the file there is (0..1)
  try {
    if (!fh) fh = await fsp.open(src.file, 'r');
    size = src.size != null ? src.size : (await fh.stat()).size;
    if (!size) { add('EMPTY', 'The file is empty'); return answer('bad'); }
    const c = await container(fh, size);
    // (AVI writers are sloppy about their size field: only a real chunk missing counts.)
    const short = c.end ? c.end - size : 0;
    if (short > (c.kind === 'avi' ? Math.max(1e6, size * 0.01) : SLACK)) add('CUT_OFF', 'Cut off: ' + Math.max(1, Math.round(100 * short / c.end)) + '% of the file is missing');
    if (problems.length) there = size / c.end;
    if (c.noIndex) { add('UNREADABLE', 'It can’t be opened: its index is missing, as when a download or a recording stopped before the end'); return answer('bad'); }
    const empty = await emptiness(fh, size, stopped);
    if (empty) add('HOLES', empty > 0.99 ? 'The file has nothing in it, only zeros' : 'About ' + Math.max(1, Math.round(empty * 100)) + '% of it is empty, as when a copy or download was interrupted');
    if (stopped()) return answer('unknown');
    info = tried(await look(input, run));
    if (stuck) return answer('unknown');
    if (!info.opened) { add('UNREADABLE', 'It can’t be opened: it’s damaged, or not really a video'); return answer('bad'); }
    if (!info.video) { add('NO_PICTURE', 'It has no picture'); return answer('bad'); }
    if (!info.audio) add('NO_SOUND', 'It has no sound');
  } catch (e) {
    if (src.url) return { status: 'unknown', problems: [{ code: 'LOST', text: 'Couldn’t read it from the server' }], seconds: null, full: false };
    add(e.code === 'ENOENT' ? 'GONE' : 'LOCKED', e.code === 'ENOENT' ? 'The file isn’t there any more' : e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES' ? 'Another program is using it, or you can’t open it' : 'This PC couldn’t read it (' + (e.code || 'error') + '): the drive itself may have a problem there');
    return answer(e.code === 'EIO' ? 'bad' : 'unknown');
  } finally { if (fh && !src.fh) await fh.close().catch(() => {}); }

  const D = info.seconds;
  if (o.full || !D || D < 40) await wholeWay(); else await fewMoments();
  const worst = problems.some((p) => /^(EMPTY|CUT_OFF|HOLES|UNREADABLE|NO_PICTURE|DAMAGED|ENDS_EARLY)$/.test(p.code)) ? 'bad' : problems.length ? 'warn' : 'ok';
  return answer(worst, D);

  // Every frame, from start to end.
  async function wholeWay() {
    const r = await ffmpeg(['-loglevel', 'error'].concat(everyFrame(input)), Object.assign({ each: true, onTime: (t) => { if (o.onFrac && D) o.onFrac(Math.min(1, t / D)); } }, run));
    if (stopped() || tried(r).late) return;
    if (!r.frames) { add('UNREADABLE', 'None of its picture can be played'); return; }
    // (A gap alone may be how it was made, a still picture held; with decoding errors, or no frames for ages, it's damage.)
    const gaps = r.gaps.filter((g) => r.bad.length || g[1] - g[0] > 30), lost = gaps.reduce((n, g) => n + g[1] - g[0], 0);
    const near = (t) => gaps.some((g) => t >= g[0] - 3 && t <= g[1] + 3);
    damaged([...new Set(gaps.map((g) => Math.floor(g[0])).concat(r.bad.filter((t) => !near(t)).map((t) => Math.floor(t))))].sort((a, b) => a - b), r.bad.length, lost);
    if (D && D - r.time > Math.max(END_SLACK, D * 0.01) && !problems.some((p) => p.code === 'CUT_OFF')) add('ENDS_EARLY', 'It stops at ' + clock(r.time) + ', though it says it’s ' + clock(D) + ' long', r.time);
  }
  function damaged(secs, lines, lost) {
    if (!secs.length) return;
    // (A slip or two is a flicker you may never see; more than that and it's a damaged file.)
    const few = secs.length < 3 && lines < 12 && !(lost > 2);
    add(few ? 'GLITCH' : 'DAMAGED', (few ? 'A small glitch at ' : 'Damaged at ') + secs.slice(0, 4).map(clock).join(', ') + (secs.length > 4 ? ' and ' + (secs.length - 4) + ' more places' : '') + (lost > 2 ? ' (' + about(lost) + ' missing)' : ''), secs[0]);
  }
  // A few moments through the video, then its end.
  async function fewMoments() {
    const LEN = 3, spots = [0.01, 0.25, 0.5, 0.75].filter((f) => there === 1 || D * f + LEN < D * there * 0.95).map((f) => D * f), hurt = []; // (what's cut off isn't tried)
    let lines = 0;
    for (let i = 0; i < spots.length && !stopped(); i++) {
      if (o.onFrac) o.onFrac(i / (spots.length + 1));
      const enough = (r, len) => r.frames > 0 && (!(info.video.fps > 0 && info.video.fps <= 120) || r.frames >= info.video.fps * len * 0.4);
      let r = tried(await moment(input, spots[i], LEN, run));
      if (stuck) return;
      if (!r.bad.length && enough(r, LEN)) continue;
      // Looked at again from further back: the frames after a jump can look broken when they aren't.
      const back = Math.min(8, spots[i]);
      r = tried(await moment(input, spots[i] - back, LEN + back, run));
      if (stuck) return;
      if (r.bad.length > 1 || !enough(r, LEN + back)) { hurt.push(spots[i]); lines += Math.max(r.bad.length, r.frames ? 0 : 12); }
    }
    if (stopped()) return;
    damaged(hurt.map(Math.floor), lines);
    if (problems.some((p) => p.code === 'CUT_OFF')) return; // its end is known to be missing
    // The end: the last seconds have a picture. If not, where does it really stop?
    let last = null;
    for (const before of [6, END_SLACK, 60, D * 0.1, D * 0.3, D * 0.6]) {
      if (stopped()) return;
      if (before >= D) break;
      const r = tried(await moment(input, D - before, 4, run));
      if (stuck) return;
      if (r.frames > 0) { last = before; break; }
    }
    if (last == null || last > END_SLACK) add('ENDS_EARLY', last == null ? 'Most of it won’t play' : 'The last ' + about(last) + ' won’t play', last == null ? 0 : D - last);
  }
}

// ---- One much shorter than the others in its folder ----
/** list: [{ key, folder, name, seconds }] → Map key → { code: 'SHORT', text }. Needs no lookup: a season's episodes are about as long as each other. */
function shortOnes(list) {
  const eps = (n) => { const m = /S\d+E(\d+)(?:\s*-\s*E?(\d+))?/i.exec(n); return m && m[2] && +m[2] > +m[1] && +m[2] - +m[1] < 12 ? +m[2] - +m[1] + 1 : 1; };
  const by = new Map(), out = new Map();
  for (const x of list) {
    if (!x.seconds || !/S\d+E\d+/i.test(x.name) || /S00E/i.test(x.name)) continue; // (specials are any length)
    if (!by.has(x.folder)) by.set(x.folder, []);
    by.get(x.folder).push({ x, each: x.seconds / eps(x.name) });
  }
  for (const g of by.values()) {
    if (g.length < 4) continue;
    const sorted = g.map((y) => y.each).sort((a, b) => a - b), mid = sorted[Math.floor(sorted.length / 2)];
    for (const y of g) if (y.each < mid * 0.5) out.set(y.x.key, { code: 'SHORT', text: 'Much shorter than the others in its folder: ' + clock(y.x.seconds) + ', and they’re about ' + clock(mid * (y.x.seconds / y.each)) });
  }
  return out;
}

// ---- Results are kept, so a video that hasn't changed isn't checked twice ----
/** file: where they're kept. Names aren't: each video is known by a hash of where it is. */
function store(file) {
  let all = null, timer = null;
  const load = () => {
    if (all) return all;
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); all = j && j.version === VERSION && j.videos && typeof j.videos === 'object' ? j.videos : {}; } catch (e) { all = {}; }
    return all;
  };
  const key = (where) => crypto.createHash('sha256').update(where).digest('hex').slice(0, 32);
  function flush() {
    clearTimeout(timer); timer = null;
    if (!all) return;
    const keys = Object.keys(all);
    if (keys.length > 60000) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 50000).forEach((k) => delete all[k]);
    const tmp = file + '.tmp';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ version: VERSION, videos: all }));
    fs.renameSync(tmp, file);
  }
  return {
    /** The kept answer, if the file is the same size and date (and was checked at least as well). */
    get(where, size, mtime, full) {
      const r = load()[key(where)];
      return r && r.size === size && r.mtime === (mtime || 0) && (r.full || !full) ? { status: r.status, problems: r.problems, seconds: r.seconds, full: r.full, kept: true } : null;
    },
    put(where, size, mtime, r) {
      if (r.status === 'unknown') return; // never remembered: looked at again next time
      load()[key(where)] = { size, mtime: mtime || 0, status: r.status, problems: r.problems, seconds: r.seconds, full: r.full, at: Date.now() };
      if (!timer) { timer = setTimeout(() => { try { flush(); } catch (e) { /* checked again next time */ } }, 3000); if (timer.unref) timer.unref(); }
    },
    flush,
    forget() { clearTimeout(timer); timer = null; all = {}; fs.rmSync(file, { force: true }); }
  };
}

module.exports = { check, shortOnes, store, container, clock, DAMAGE, JUMP };
