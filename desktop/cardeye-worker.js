'use strict';
/*
 * The fast title-card reader's own process: it takes a stretch of a video one frame a second, finds the writing in each
 * frame and reads it, and posts what it read as it goes, so whoever asked can stop it the moment the card is settled.
 * (Or only the key frames, those stored whole: there's one wherever the picture changes, and they're ten times as quick.)
 * Two small neural networks (one finds writing, one reads it) run on the graphics card, or on the processor without one.
 * (A process, not a thread: a graphics driver that crashes or won't let go takes only this down, never Shelf.)
 * Everything stays on this PC: frames are only ever in memory.
 */
const path = require('path');
const { spawn } = require('child_process');
const { Worker } = require('worker_threads');
const T = require('./cardeye-text.js');
const { patience, SLOW } = require('./cardeye-patience.js');

const W = 512, H = 384, BYTES = W * H * 3, BATCH = 8;
const SHORT = 1; // seconds
const AGAIN = Number(process.env.SHELF_READER_AGAIN) || 10000; // ms before a graphics card that fell behind is tried again (then twice that, and so on)
const READY = 12000; // ms a graphics card may take to get ready (two to four on a good one)
// Started by Shelf (Electron's utilityProcess) or by a test (Node's fork).
const port = process.parentPort;
const post = (m) => (port ? port.postMessage(m) : process.send(m));
let nets = null, setup = null, opened = null;

// A network in a thread of its own (cardeye-net.js) → { run(job), took, close }. run: { frames } → { boxes }, or { x, shape } →
// { data, dims }. took: how long a lot of empty frames took, in ms.
function net(file, shapes, ep) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'cardeye-net.js'), { workerData: { ort: setup.ort, file, shapes, ep } });
    const waiting = new Map();
    let next = 1, closing = false;
    const close = () => { closing = true; if (!waiting.size) w.postMessage({ close: true }); }; // (once it has answered what it was asked)
    const run = (job) => new Promise((ok, no) => { const id = next++; waiting.set(id, { resolve: ok, reject: no }); w.postMessage(Object.assign({ id }, job)); });
    const fail = (why) => { reject(new Error(why)); for (const p of waiting.values()) p.reject(new Error(why)); waiting.clear(); };
    w.on('error', (e) => fail(e.message));
    w.on('message', (m) => {
      if (m.dead) return fail(m.dead);
      if (m.ready) return resolve({ run, took: m.took, close });
      const p = waiting.get(m.id); waiting.delete(m.id);
      if (closing && !waiting.size) w.postMessage({ close: true });
      return m.error ? p.reject(new Error(m.error)) : p.resolve(m);
    });
  });
}

// The networks on the graphics card ('dml') or the processor ('cpu') → { find, read, gpu, lost, close }
async function make(ep) {
  const gpu = ep === 'dml';
  // (Two that find writing: getting pictures ready for the graphics card is work for a processor thread, and one alone kept
  // the card waiting half the time. Without a graphics card one already uses every core.)
  const all = await Promise.all([...Array.from({ length: gpu ? 2 : 1 }, () => net(setup.det, [[BATCH, 3, H, W]], ep)), net(setup.rec, T.SHAPES.map((g) => [g.n, 3, 48, g.w]), ep)]);
  const reader = all.pop(), load = all.map(() => 0), p = patience();
  // (lost: fails the moment the card is given up on, so whatever waits for it is asked of the processor instead.)
  let lose = null, watch = null;
  const lost = new Promise((_, no) => { lose = no; });
  lost.catch(() => {});
  const check = () => { const why = gpu && p.over(); if (why) { clearInterval(watch); lose(new Error(why)); } };
  if (gpu) { watch = setInterval(check, 1000); watch.unref(); }
  const ask = async (n, job) => { p.asked(); let ms = 0; try { const r = await n.run(job); ms = r.ms; return r; } finally { p.answered(ms); check(); } };
  return {
    gpu, lost, took: Math.max(...all.map((n) => n.took)),
    find: async (job) => { const i = load.indexOf(Math.min(...load)); load[i]++; try { return await ask(all[i], job); } finally { load[i]--; } },
    read: (job) => ask(reader, job),
    close: () => { clearInterval(watch); for (const n of [...all, reader]) n.close(); }
  };
}

// The networks on the graphics card, or an error saying why not: not ready in time, or no quicker than `limit` (ms). If it's
// ready after all, it's let go.
async function card(limit) {
  let late = false, timer = null;
  const made = make('dml');
  made.then((n) => { if (late) n.close(); }, () => {});
  try {
    const n = await Promise.race([made, new Promise((_, no) => { timer = setTimeout(() => no(new Error('the graphics card took too long to get ready')), READY); })]);
    if (n.took > limit) { n.close(); throw new Error('the graphics card is too slow (' + n.took + ' ms)'); }
    return n;
  } catch (e) { late = true; throw e; } finally { clearTimeout(timer); }
}

async function open() {
  let why = null;
  if (!setup.cpu) { try { nets = await card(SLOW); } catch (e) { why = String(e && e.message || e); } }
  if (!nets) nets = await make('cpu');
  post({ kind: 'ready', gpu: nets.gpu, why });
}

// Asked of the graphics card; if it fails or falls behind, this and everything after goes to the processor, and the card is
// tried again after a while: often it was only busy for a moment.
let changing = null, again = AGAIN;
function change(n, why) {
  if (!changing) {
    changing = make('cpu').then((c) => {
      nets = c; changing = null; n.close();
      post({ kind: 'gpu', gpu: false, why: String(why && why.message || why) });
      back();
    });
  }
  return changing;
}
function back() {
  const wait = again;
  again = Math.min(again * 2, AGAIN * 16);
  setTimeout(() => card(SLOW / 2).then((n) => { const c = nets; nets = n; c.close(); post({ kind: 'gpu', gpu: true }); }, back), wait).unref();
}
async function ask(what, job) {
  const n = nets;
  if (!n.gpu) return n[what](job);
  try { return await Promise.race([n[what](job), n.lost]); } catch (e) {
    if (nets === n) await change(n, e);
    return nets === n || !nets.gpu ? nets[what](job) : ask(what, job);
  }
}

// known: this video's lines read lately. One that looks just the same, in the same place, needn't be read again: a page of
// credits or a channel's mark stays up for seconds.
async function readBatch(frames, known) {
  const { boxes } = await ask('find', { frames: frames.map((f) => f.px) });
  const jobs = [];
  frames.forEach((f, i) => { for (const b of boxes[i]) jobs.push(Object.assign(T.crop(f.px, W, H, b), { f: i, b })); });
  const fresh = [];
  for (const j of jobs) { j.same = known.find((k) => T.sameLine(k, j)); if (!j.same) { fresh.push(j); known.push(j); } }
  known.splice(0, Math.max(0, known.length - 40));
  await Promise.all(T.groups(fresh).map(async (g) => { const x = T.pack(g), r = await ask('read', { x, shape: g.shape }); T.decode(r.data, r.dims, g.jobs); }));
  for (const j of jobs) if (j.same) { j.text = j.same.text; j.conf = j.same.conf; }
  return frames.map((f, i) => ({ t: f.t, lines: T.lines(jobs.filter((j) => j.f === i)) }));
}

let shown = 0; // when a frame was last sent to be shown
const live = new Map(); // id → { stop() }

function look(m) {
  let off = false, child = null, buf = null, have = 0, n = 0, last = null, stillFrom = null, err = '';
  const known = [], kept = []; // kept: the last frames with writing in them, in case one is the card
  let queue = [], busy = false, ended = false, read = 0;
  let want = null;
  const done = (error) => {
    const k = want == null ? null : kept.find((f) => Math.abs(f.t - want) < 0.01);
    if (live.delete(m.id)) post({ kind: 'done', id: m.id, frames: n, read, error: error || null, pic: k ? T.picture(k.px, W, H) : null });
  };
  // (Stopped: the answer goes back at once, without waiting for the video tool to close.)
  live.set(m.id, { stop: (t) => { off = true; want = t; if (child) child.kill(); if (!busy) done(); } });
  const pump = async () => {
    if (busy) return;
    busy = true;
    try {
      await opened;
      while (!off && queue.length && (queue.length >= BATCH || ended)) {
        const lot = queue.splice(0, BATCH), got = await readBatch(lot, known);
        got.forEach((g, i) => { if (g.lines.length) kept.push(lot[i]); });
        kept.splice(0, Math.max(0, kept.length - 24));
        // Now and then, the frame with the most writing goes along to be shown.
        if (m.show && !off && Date.now() - shown > 240) {
          const i = got.reduce((b, g, j) => (g.lines.length > (b < 0 ? 0 : got[b].lines.length) ? j : b), -1);
          if (i >= 0) { shown = Date.now(); got[i].pic = T.picture(lot[i].px, W, H); }
        }
        read += got.length;
        if (child && child.stdout.isPaused() && queue.length < BATCH * 3) child.stdout.resume();
        if (!off) post({ kind: 'read', id: m.id, frames: got });
      }
    } catch (e) { off = true; if (child) child.kill(); busy = false; return done(String(e && e.message || e)); }
    busy = false;
    if (off || (ended && !queue.length)) done();
  };
  // Key frames come at no fixed rate: the video tool says when each one is, on its other line out.
  const times = [], early = [];
  // One that's gone again within a second is no title card: nobody could read it. So each waits to see when the next one is.
  const pair = (last) => {
    while (early.length && times.length > (last ? 0 : 1)) {
      const px = early.shift(), t = times.shift();
      if (!times.length || times[0] - t >= SHORT) frame(px, m.from + t); else n++;
    }
  };
  const frame = (px, at) => {
    const t = at == null ? m.from + (n + 0.5) / m.fps : at; n++;
    const th = T.thumb(px, W, H);
    // The same picture as the last one read: it only makes that one a longer still, which is what title cards are.
    if (last && T.thumbDiff(last, th) < 1.2) { post({ kind: 'still', id: m.id, from: stillFrom, to: t }); return; }
    last = th; stillFrom = t;
    queue.push({ t, px });
  };
  // The graphics card's own scaling skips over pixels when it shrinks by more than half, which breaks thin lettering up.
  // Halved a step at a time, every pixel counts.
  const smaller = `scale_cuda=w='if(gt(iw,2600),iw/2,iw)':h='if(gt(iw,2600),ih/2,ih)':interp_algo=bilinear,scale_cuda=${W * 2}:${H * 2}:interp_algo=bilinear,scale_cuda=${W}:${H}:interp_algo=bilinear:format=nv12`;
  const start = (gpu) => {
    const when = m.keys ? 'showinfo=checksum=0' : `fps=${m.fps}`;
    const vf = gpu ? `${m.keys ? '' : when + ','}${smaller},hwdownload,format=nv12,${m.keys ? when + ',' : ''}format=bgr24` : `${when},scale=${W}:${H}:flags=bilinear,format=bgr24`;
    child = spawn(setup.ffmpeg, ['-hide_banner', '-nostats', '-loglevel', m.keys ? 'info' : 'error', '-nostdin', ...(gpu ? ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'] : ['-threads', '4']),
      // (A frame a second doesn't need the frames no other is made from, and leaving those out is much faster. Never 'bidir':
      // in many videos others are made from in-between frames too, and without them the picture falls apart.)
      '-skip_frame', m.keys ? 'nokey' : m.fps <= 2 ? 'noref' : 'default', '-protocol_whitelist', 'file', '-ss', String(m.from), '-t', String(m.len), '-i', m.file, '-map', '0:V:0', '-an', '-sn', '-dn', '-vf', vf, ...(m.keys ? ['-fps_mode', 'passthrough'] : []), '-f', 'rawvideo', '-'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let rest = '';
    child.stderr.on('data', (d) => {
      if (!m.keys) { if (err.length < 2000) err += d; return; }
      const rows = (rest + d).split('\n'); rest = rows.pop();
      for (const r of rows) { const x = /\bpts_time:\s*(-?[\d.]+)/.exec(r); if (x) times.push(+x[1]); }
      pair(); pump();
    });
    child.on('error', (e) => { err += e.message; });
    child.stdout.on('data', (d) => {
      for (let o = 0; o < d.length && !off;) {
        if (!buf) { buf = Buffer.allocUnsafe(BYTES); have = 0; }
        const k = Math.min(BYTES - have, d.length - o);
        d.copy(buf, have, o, o + k); have += k; o += k;
        if (have === BYTES) { if (m.keys) { early.push(buf); pair(); } else frame(buf); buf = null; }
      }
      if (queue.length >= BATCH * 6) child.stdout.pause();
      pump();
    });
    child.on('close', () => {
      if (gpu && !n && !off) { err = ''; return start(false); } // the card's decoder won't take this video
      if (m.keys) pair(true);
      ended = true;
      // (A stretch without a key frame in it is nothing wrong.)
      if (!n && !off) return done(m.keys ? null : err.trim().slice(0, 300) || 'no picture');
      pump();
    });
  };
  start(!!m.gpuDecode);
}

/* A few moments looked at closely: each frame eight ways at once. Fancy lettering that can't be read one way (dripping,
   leaning, the colour of what's behind it) nearly always can in another. */
const WAYS = ['null', 'negate', 'extractplanes=g', 'format=gray,normalize', `scale=360:270,pad=${W}:${H}:76:57:color=gray`,
  `scale=${W}:288,pad=${W}:${H}:0:48:color=gray`, 'shear=shx=0.3:fillcolor=gray', 'rotate=-0.2:fillcolor=gray'];
const CLOSE = `[0:V:0]scale=1024:768,format=rgb24,split=${WAYS.length}` + WAYS.map((_, i) => `[a${i}]`).join('') + ';' +
  WAYS.map((w, i) => `[a${i}]${w},scale=${W}:${H},format=bgr24[b${i}]`).join(';') + ';' + WAYS.map((_, i) => `[b${i}]`).join('') + `vstack=${WAYS.length}[o]`;
function close(m) {
  let off = false;
  const kids = new Set();
  live.set(m.id, { stop: () => { off = true; for (const k of kids) k.kill(); } });
  const one = (t) => new Promise((resolve) => {
    const kid = spawn(setup.ffmpeg, ['-loglevel', 'error', '-nostdin', '-threads', '2', '-protocol_whitelist', 'file', '-ss', String(Math.max(0, t)), '-i', m.file,
      '-filter_complex', CLOSE, '-map', '[o]', '-frames:v', '1', '-pix_fmt', 'bgr24', '-f', 'rawvideo', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const got = [];
    kids.add(kid);
    kid.stdout.on('data', (d) => got.push(d));
    kid.on('error', () => resolve());
    kid.on('close', async () => {
      kids.delete(kid);
      const all = Buffer.concat(got);
      if (off || all.length < BYTES * WAYS.length) return resolve();
      try {
        await opened;
        const lot = WAYS.map((_, i) => ({ t, px: all.subarray(i * BYTES, (i + 1) * BYTES) })), frames = await readBatch(lot, []);
        if (!off) post({ kind: 'read', id: m.id, frames: frames.map((f, i) => (i ? f : Object.assign(f, { pic: T.picture(lot[0].px, W, H) }))) });
      } catch (e) { /* that moment couldn't be read: the others still can */ }
      resolve();
    });
  });
  Promise.all(m.times.map(one)).then(() => { if (live.delete(m.id)) post({ kind: 'done', id: m.id, frames: m.times.length, read: m.times.length, error: null, pic: null }); });
}

function hear(m) {
  if (m.kind === 'open') { setup = m; opened = open(); opened.catch((e) => post({ kind: 'dead', error: String(e && e.message || e) })); }
  else if (m.kind === 'look') look(m);
  else if (m.kind === 'close') close(m);
  else if (m.kind === 'stop') { const l = live.get(m.id); if (l) l.stop(m.want); }
}
if (port) port.on('message', (e) => hear(e.data));
else { process.on('message', hear); process.on('disconnect', () => process.kill(process.pid)); }
