/*
 * Shelf desktop — how good a video looks, without the original to compare with.
 *
 * check(file) samples frames from the whole video (24 moments, a little from each part) and judges:
 *  - compression: how many bits each pixel gets (by the codec: HEVC and AV1 need fewer than H.264, MPEG-2 and DivX more);
 *  - blockiness: the square blocks of old or starved encoders (ffmpeg's blockdetect);
 *  - fizz around outlines: speckles next to sharp edges ("mosquito noise", ringing), measured on the frames;
 *  - overlays and watermarks: anything with sharp edges in the same place in frames from all over the video (a channel
 *    logo, a website's mark, "SAMPLE"): scenes change, an overlay doesn't. Where it is, as a box;
 *  - upscaled: a picture with no more detail than one half its size ("1080p" made from 480p).
 * Pure functions (analyse…) are separate from reading the video, so they can be tested on made-up pictures.
 */
'use strict';

const { spawn } = require('child_process');

const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const ffmpegPath = () => unpacked(require('ffmpeg-static'));
function ffmpeg(args, o) {
  const opts = o || {};
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin'].concat(args), { windowsHide: true, stdio: ['ignore', opts.raw ? 'pipe' : 'ignore', 'pipe'] });
    const chunks = []; let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Took too long')); }, opts.timeoutMs || 120000);
    if (opts.raw) child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => { err += d; if (err.length > 4e6) err = err.slice(-2e6); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(opts.raw ? Buffer.concat(chunks) : err) : reject(new Error(err.split('\n').filter(Boolean).pop() || 'ffmpeg failed')); });
  });
}

// ---- Pure: judging frames (gray, W×H, one byte a pixel) ----

/** Sobel edge strength of one frame. → Float32Array */
function edges(px, W, H) {
  const out = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const gx = px[i - W + 1] + 2 * px[i + 1] + px[i + W + 1] - px[i - W - 1] - 2 * px[i - 1] - px[i + W - 1];
      const gy = px[i + W - 1] + 2 * px[i + W] + px[i + W + 1] - px[i - W - 1] - 2 * px[i - W] - px[i - W + 1];
      out[i] = Math.sqrt(gx * gx + gy * gy) / 4;
    }
  }
  return out;
}

/**
 * Overlays: sharp edges in the same place in (nearly) every frame, grouped into boxes. Frames from all over a video
 * share no picture but what's laid over it. Black bars' borders (lines right across the frame) are no overlay.
 * frames: [Uint8Array] (W×H gray). → [{ x, y, w, h, share }] (fractions of the frame; share: of the frames it's in).
 */
function overlays(frames, W, H) {
  if (frames.length < 8) return [];
  const n = frames.length, count = new Uint16Array(W * H);
  for (const f of frames) { const e = edges(f, W, H); for (let i = 0; i < e.length; i++) if (e[i] > 22) count[i]++; }
  // Cells of 8×8: a cell is part of an overlay when several of its pixels have an edge in over half the frames. (A
  // see-through logo nearly vanishes over a light picture, so it isn't in every frame; a scene's own edges are in the same
  // place in frames minutes apart far less often than that.)
  const C = 8, cw = Math.floor(W / C), ch = Math.floor(H / C), cell = new Uint8Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    let k = 0;
    // (Near the frame's edges, where channel logos and watermarks sit, over half the frames is enough; in the middle,
    // where a show keeps its characters scene after scene, it takes nearly all of them: "SAMPLE" across the picture.)
    const mx = (cx + 0.5) / cw, my = (cy + 0.5) / ch, edge = Math.min(mx, 1 - mx, my, 1 - my) < 0.22;
    const need = n * (edge ? 0.55 : 0.85);
    for (let y = cy * C; y < cy * C + C; y++) for (let x = cx * C; x < cx * C + C; x++) if (count[y * W + x] >= need) k++;
    if (k >= 4) cell[cy * cw + cx] = 1;
  }
  // Groups of touching cells (one cell apart counts as touching: a logo's letters).
  const seen = new Uint8Array(cw * ch), out = [];
  for (let i = 0; i < cell.length; i++) {
    if (!cell[i] || seen[i]) continue;
    const stack = [i]; seen[i] = 1;
    let x0 = cw, y0 = ch, x1 = 0, y1 = 0, cells = 0;
    while (stack.length) {
      const j = stack.pop(), x = j % cw, y = (j / cw) | 0;
      cells++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy, k = ny * cw + nx;
        if (nx >= 0 && ny >= 0 && nx < cw && ny < ch && cell[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
      }
    }
    const w = (x1 - x0 + 1) / cw, h = (y1 - y0 + 1) / ch;
    // (A line right across, or nearly: the edge of black bars, or the frame's own border. Too small: a speck.)
    if (w > 0.8 && h < 0.08) continue;
    if (h > 0.8 && w < 0.08) continue;
    // (A thin strip along the frame's edge: its border, or a line of noise a tape left there.)
    const ex = x0 / cw, ey = y0 / ch;
    if ((ey === 0 || ey + h >= 1) && h < 0.05) continue;
    if ((ex === 0 || ex + w >= 1) && w < 0.05) continue;
    if (cells < 3 || w * h > 0.35) continue;
    out.push({ x: x0 / cw, y: y0 / ch, w, h, cells });
  }
  // Boxes close together are one overlay ("SAMPLE"'s letters, a logo and its text).
  const merged = [];
  for (const b of out.sort((a, c) => c.cells - a.cells)) {
    const m = merged.find((o) => b.x < o.x + o.w + 0.04 && o.x < b.x + b.w + 0.04 && b.y < o.y + o.h + 0.04 && o.y < b.y + b.h + 0.04);
    if (!m) { merged.push(Object.assign({}, b)); continue; }
    const x1 = Math.max(m.x + m.w, b.x + b.w), y1 = Math.max(m.y + m.h, b.y + b.h);
    m.x = Math.min(m.x, b.x); m.y = Math.min(m.y, b.y); m.w = x1 - m.x; m.h = y1 - m.y; m.cells += b.cells;
  }
  return merged.slice(0, 3).map((b) => ({ x: round3(b.x), y: round3(b.y), w: round3(b.w), h: round3(b.h) }));
}
const round3 = (v) => Math.round(v * 1000) / 1000;

/**
 * Fizz around outlines ("mosquito noise", ringing): next to sharp edges, how much the picture flickers from pixel to pixel
 * where it should be smooth. Cartoons are flat colour with lines, so clean ones score low. → a number (about 0-10).
 */
function fizz(px, W, H) {
  const e = edges(px, W, H);
  let sum = 0, n = 0;
  for (let y = 3; y < H - 3; y++) {
    for (let x = 3; x < W - 3; x++) {
      const i = y * W + x;
      if (e[i] > 12) continue; // on a line itself
      // Near a strong edge (within 3 px), but not on one.
      let near = false;
      for (let d = 2; d <= 3 && !near; d++) if (e[i - d] > 60 || e[i + d] > 60 || e[i - d * W] > 60 || e[i + d * W] > 60) near = true;
      if (!near) continue;
      // How far this pixel is from its neighbours' average (a speckle).
      const avg = (px[i - 1] + px[i + 1] + px[i - W] + px[i + W]) / 4;
      sum += Math.abs(px[i] - avg); n++;
    }
  }
  return n ? sum / n : 0;
}

/**
 * Upscaled: how much detail the picture has beyond half its size. A frame shrunk to half and blown back up loses only
 * what's finer than that; a picture made bigger from a smaller one has none to lose. → 0..1 (share of fine detail).
 * full: the frame at its size; half: shrunk to half and back up, the same size.
 */
function fineDetail(full, half) {
  let diff = 0, total = 0;
  for (let i = 1; i < full.length; i++) {
    const d = full[i] - half[i]; diff += d * d;
    const g = full[i] - full[i - 1]; total += g * g;
  }
  return total ? Math.min(1, diff / total) : 0;
}

// The codec's bits-per-pixel worth, as H.264's (HEVC and AV1 do the same with about 60% of the bits).
const CODEC_WORTH = { h264: 1, hevc: 1.6, av1: 1.8, vp9: 1.5, mpeg2video: 0.45, mpeg4: 0.6, msmpeg4v3: 0.5, vc1: 0.8, wmv3: 0.7, mpeg1video: 0.35 };

/**
 * Pure: the verdict from the measures. m: { codec, width, height, fps, kbps, block, fizz, fine, overlays }.
 * → { grade: 'good'|'fair'|'poor', notes: [{ kind, text }] }
 */
function judge(m) {
  const notes = [];
  const bpp = m.kbps && m.width && m.height && m.fps ? (m.kbps * 1000) / (m.width * m.height * m.fps) * (CODEC_WORTH[m.codec] || 1) : null;
  let poor = 0, fair = 0;
  if (bpp != null) {
    if (bpp < 0.014) { poor++; notes.push({ kind: 'compression', text: 'Very heavily compressed (' + Math.round(m.kbps) + ' kb/s for ' + m.width + '×' + m.height + '): expect smeared detail and blotchy colour.' }); }
    else if (bpp < 0.024) { fair++; notes.push({ kind: 'compression', text: 'Quite heavily compressed (' + Math.round(m.kbps) + ' kb/s for ' + m.width + '×' + m.height + '): fine detail may smear in busy scenes.' }); }
  }
  if (m.block != null) {
    if (m.block >= 6) { poor++; notes.push({ kind: 'blocks', text: 'Blocky: square blocks show in the picture (an old or starved encoder).' }); }
    else if (m.block >= 3.2) { fair++; notes.push({ kind: 'blocks', text: 'Some blockiness in busy or dark scenes.' }); }
  }
  if (m.fizz != null) {
    if (m.fizz >= 5) { poor++; notes.push({ kind: 'fizz', text: 'Fizzy outlines: speckles and ringing around edges (heavy compression).' }); }
    else if (m.fizz >= 3.8) { fair++; notes.push({ kind: 'fizz', text: 'A little fizz around outlines.' }); }
  }
  if (m.fine != null && m.height >= 700 && m.fine < 0.09) notes.push({ kind: 'upscaled', text: 'Looks upscaled: no more detail than a picture half its size (' + Math.round(m.height / 2) + 'p), though it’s ' + m.height + 'p.' });
  (m.overlays || []).forEach((o) => notes.push({ kind: 'overlay', box: o, text: 'Something stays on screen the whole time ' + where(o) + ': a logo, watermark or other overlay.' }));
  const grade = poor ? 'poor' : fair || (m.overlays || []).length ? 'fair' : 'good';
  return { grade, bpp: bpp == null ? null : Math.round(bpp * 1000) / 1000, notes };
}
function where(b) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const v = cy < 0.33 ? 'top' : cy > 0.67 ? 'bottom' : 'middle', h = cx < 0.33 ? 'left' : cx > 0.67 ? 'right' : 'centre';
  if (v === 'middle' && h === 'centre') return 'in the middle';
  if (v === 'middle') return 'on the ' + h + ' side';
  if (h === 'centre') return 'at the ' + v;
  return 'in the ' + v + '-' + h + ' corner';
}

// ---- Reading a video ----

const SAMPLES = 24; // moments, spread over the whole video (a little in from each end: no logos or credits)
const W = 480;      // frames are judged at this width (overlays, fizz)

async function infoOf(file) {
  // Copied through once (not decoded): the video's own size, so its bit rate (Matroska files don't state one).
  const log = await ffmpeg(['-loglevel', 'info', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], { timeoutMs: 600000 });
  const v = /Video: (\w+)[^\n]*?(\d{2,5})x(\d{2,5})/.exec(log), fps = /([\d.]+) fps/.exec(log);
  const kb = /video:\s*([\d.]+)\s*(k|M)i?B/i.exec(log), t = [...log.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop();
  const secs = t ? +t[1] * 3600 + +t[2] * 60 + +t[3] : 0, bytes = kb ? +kb[1] * (kb[2].toLowerCase() === 'm' ? 1048576 : 1024) : 0;
  if (!v || !secs) throw new Error('Couldn’t read this video.');
  return { codec: v[1], width: +v[2], height: +v[3], fps: fps ? +fps[1] : 0, secs, kbps: bytes ? (bytes * 8) / secs / 1000 : 0 };
}
const grab = (file, t, vf) => ffmpeg(['-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-an', '-sn', '-vf', vf + ',format=gray', '-f', 'rawvideo', '-'], { raw: true, timeoutMs: 60000 });
async function blockAt(file, t) {
  const out = await ffmpeg(['-loglevel', 'info', '-ss', String(t), '-i', file, '-frames:v', '1', '-an', '-sn', '-vf', 'blockdetect,metadata=print', '-f', 'null', '-'], { timeoutMs: 60000 });
  const m = /lavfi\.block=([\d.]+)/.exec(out);
  return m ? +m[1] : null;
}
// Three at a time (the processor has more to do than this).
async function mapLimit(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i).catch(() => null); } }));
  return out;
}
const median = (a) => { const s = a.filter((x) => x != null && isFinite(x)).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };

/**
 * How good a video looks. onStep(frac) as it goes. → { codec, width, height, kbps, block, fizz, fine, overlays,
 * grade, bpp, notes, picture (a PNG of a moment, with any overlay boxed: Buffer) }
 */
async function check(file, onStep) {
  const step = onStep || (() => {});
  const inf = await infoOf(file);
  step(0.1);
  const H = Math.max(2, Math.round((inf.height * W) / inf.width / 2) * 2);
  const times = Array.from({ length: SAMPLES }, (x, k) => inf.secs * (0.04 + (0.92 * k) / (SAMPLES - 1)));
  let done = 0;
  const tick = () => step(0.1 + 0.8 * (++done / (SAMPLES + 12 + 6)));
  const frames = (await mapLimit(times, 3, async (t) => { const px = await grab(file, t, 'scale=' + W + ':' + H); tick(); return px && px.length === W * H ? px : null; })).filter(Boolean);
  const blocks = await mapLimit(times.filter((x, k) => k % 2 === 1), 3, async (t) => { const b = await blockAt(file, t); tick(); return b; });
  // Fine detail at the video's own size (only worth asking of 700 lines or more).
  let fine = null;
  if (inf.height >= 700) {
    const fines = await mapLimit(times.filter((x, k) => k % 4 === 2), 2, async (t) => {
      const full = await grab(file, t, 'scale=' + inf.width + ':' + inf.height);
      const half = await grab(file, t, 'scale=iw/2:ih/2:flags=area,scale=' + inf.width + ':' + inf.height + ':flags=bicubic');
      tick();
      return full && half && full.length === half.length ? fineDetail(full, half) : null;
    });
    fine = median(fines);
  }
  const m = Object.assign({}, inf, {
    block: median(blocks), fizz: median(frames.map((px) => fizz(px, W, H))), fine,
    // (Only in a video of 5 minutes or more: frames from a short clip share its few scenes' backgrounds.)
    overlays: inf.secs >= 300 ? overlays(frames, W, H) : []
  });
  const verdict = judge(m);
  // A moment to look at: with the overlay boxed when there is one.
  const boxes = m.overlays.map((b) => "drawbox=x=iw*" + b.x + ':y=ih*' + b.y + ':w=iw*' + b.w + ':h=ih*' + b.h + ':color=0xff3b30:t=4').join(',');
  const picture = await ffmpeg(['-loglevel', 'error', '-ss', String(times[Math.floor(SAMPLES / 2)]), '-i', file, '-frames:v', '1', '-an', '-sn',
    '-vf', 'scale=640:-2' + (boxes ? ',' + boxes : ''), '-f', 'image2pipe', '-vcodec', 'png', '-'], { raw: true, timeoutMs: 60000 }).catch(() => null);
  step(1);
  return Object.assign(m, verdict, { kbps: Math.round(m.kbps), block: m.block == null ? null : Math.round(m.block * 100) / 100,
    fizz: m.fizz == null ? null : Math.round(m.fizz * 100) / 100, fine: m.fine == null ? null : Math.round(m.fine * 1000) / 1000, picture });
}

module.exports = { check, edges, overlays, fizz, fineDetail, judge, where, CODEC_WORTH, _ffmpeg: ffmpeg };
