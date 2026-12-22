'use strict';
/*
 * The fast title-card reader, from the outside: look(file, { from, len }, onFrame) reads a stretch of a video one frame a
 * second and hands over what's written in each frame as it goes. onFrame can stop it (return true, or { want: a frame's
 * moment } to be given that frame's picture: → pic). The work is done in
 * its own process (cardeye-worker.js), so the window never waits for it and a graphics driver's trouble stays out of Shelf.
 */
const fs = require('fs');
const path = require('path');

let worker = null, ready = null, gpu = null, dead = null, next = 1, idle = null;
const waiting = new Map();

const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const ffmpegPath = () => unpacked(require('ffmpeg-static'));
// The two networks: next to app.asar in the built app, in their npm package when run from source. (Test runs can point elsewhere.)
function networks() {
  const dir = process.env.SHELF_READER || (/app\.asar([\\/]|$)/.test(__dirname) ? path.join(__dirname, '..', '..', 'reader') : null);
  if (dir) return [path.join(dir, 'find.onnx'), path.join(dir, 'read.onnx')];
  const from = path.join(path.dirname(require.resolve('paddle-ocr-onnx-models/package.json')), 'models');
  return [path.join(from, 'ch_PP-OCRv4_det_infer.onnx'), path.join(from, 'en_PP-OCRv4_rec.onnx')];
}
// → the engine and the networks, or null when they aren't in this build (Shelf then reads the older way)
function parts() {
  try {
    const [det, rec] = networks(), ort = process.env.SHELF_READER_ENGINE || unpacked(require.resolve('onnxruntime-node'));
    return fs.existsSync(det) && fs.existsSync(rec) ? { ort, det, rec } : null;
  } catch (e) { return null; }
}
const available = () => !dead && !!parts();

// → { postMessage, on('message'|'exit'), kill }, the same whether Shelf or a test starts it.
function launch() {
  const file = path.join(__dirname, 'cardeye-worker.js');
  if (process.versions.electron && process.type === 'browser') return require('electron').utilityProcess.fork(file, [], { serviceName: 'Shelf title-card reader', stdio: 'ignore' });
  const c = require('child_process').fork(file, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  c.unref(); c.channel.unref();
  return { postMessage: (m) => { if (c.connected) c.send(m); }, on: (k, fn) => c.on(k, fn), kill: () => c.kill(), busy: (on) => (on ? c.channel.ref() : c.channel.unref()) };
}
const hold = (on) => { if (worker && worker.busy) worker.busy(on); };

function start() {
  if (ready) return ready;
  const p = parts();
  if (dead || !p) return Promise.reject(new Error(dead || 'the fast reader isn’t in this build'));
  worker = launch();
  hold(true);
  const w = worker;
  ready = new Promise((resolve, reject) => {
    const gone = (why) => {
      if (worker !== w) return;
      worker = null; ready = null;
      for (const j of waiting.values()) j.reject(new Error(why));
      waiting.clear();
      reject(new Error(why));
    };
    w.on('message', (m) => {
      if (m.kind === 'ready') { gpu = m.gpu; if (!waiting.size) hold(false); return resolve(m); }
      if (m.kind === 'gpu') { gpu = m.gpu; return undefined; }
      if (m.kind === 'dead') { dead = m.error; gone(m.error); return w.kill(); }
      const j = waiting.get(m.id);
      if (!j) return undefined;
      if (m.kind === 'read') { for (const f of m.frames) if (!j.off) { const r = j.onFrame(f); if (r) { j.off = true; w.postMessage({ kind: 'stop', id: m.id, want: r.want == null ? null : r.want }); } } }
      else if (m.kind === 'still') { if (!j.off && j.onStill) j.onStill(m.from, m.to); }
      else if (m.kind === 'done') { waiting.delete(m.id); if (m.error && !j.off) j.reject(new Error(m.error)); else j.resolve({ frames: m.frames, read: m.read, stopped: j.off, pic: m.pic }); rest(); }
      return undefined;
    });
    w.on('exit', () => gone('the reader stopped'));
  });
  ready.catch(() => {});
  w.postMessage(Object.assign({ kind: 'open', ffmpeg: ffmpegPath(), cpu: process.env.SHELF_READER_CPU === '1' }, p));
  return ready;
}
// The networks take some memory: let go a minute after the last video.
function rest() {
  clearTimeout(idle);
  if (!waiting.size) { hold(false); idle = setTimeout(() => { if (!waiting.size) stop(); }, 60000); idle.unref(); }
}
function stop() { const w = worker; if (w) { worker = null; ready = null; w.kill(); } }

// opts: { from, len, fps, keys (only the key frames), times (these moments, each looked at eight ways), big (1080p or more:
// decoded on the graphics card), onStill, onStart(cancel) }
async function look(file, opts, onFrame) {
  await start();
  clearTimeout(idle);
  const id = next++;
  return new Promise((resolve, reject) => {
    const j = { onFrame, onStill: opts.onStill, resolve, reject, off: false };
    waiting.set(id, j);
    hold(true);
    if (opts.onStart) opts.onStart(() => { if (!j.off) { j.off = true; if (worker) worker.postMessage({ kind: 'stop', id }); } });
    if (opts.times) worker.postMessage({ kind: 'close', id, file, times: opts.times });
    else worker.postMessage({ kind: 'look', id, file, from: Math.max(0, opts.from || 0), len: opts.len, fps: opts.fps || 1, keys: !!opts.keys, gpuDecode: !!opts.big, show: !!opts.show });
  });
}

module.exports = { available, look, start, stop, onGpu: () => gpu };
