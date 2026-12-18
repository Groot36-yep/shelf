/*
 * Shelf desktop — read the title cards inside a video, entirely on this computer.
 *
 * How: around where each cartoon probably starts, the bundled ffmpeg makes tiny thumbnails
 * (two a second) to find moments where the picture holds still — title cards always do. Only
 * those moments are decoded at full size, in memory, and the bundled Tesseract OCR reads them
 * (plain, and with only the brightest pixels kept, since cartoon lettering sits on busy
 * backgrounds). Nothing is uploaded or downloaded: the OCR's English data ships inside Shelf,
 * and no pictures are written to disk.
 *
 * Only runs for files the user picked, after they confirmed a prompt naming those files.
 */
'use strict';

const path = require('path');
const os = require('os');
const fs = require('fs');
const fsp = fs.promises;
const { spawn } = require('child_process');
const hwaccel = require('./hwaccel');
const { protocolArgs } = require('./ffproto');

// Inside the packaged app these live in app.asar.unpacked (real files the OS can run).
const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

function ffmpegPath() { return unpacked(require('ffmpeg-static')); }

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Took too long')); }, timeoutMs);
    child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(err.split('\n').filter(Boolean).pop() || 'ffmpeg failed')); });
  });
}

function runCapture(cmd, args, timeoutMs, maxBytes) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = []; let size = 0; let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Took too long')); }, timeoutMs);
    child.stdout.on('data', (d) => { size += d.length; if (size <= maxBytes) chunks.push(d); });
    child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(err.split('\n').filter(Boolean).pop() || 'ffmpeg failed')); });
  });
}

// ---- 1. Find still moments: title cards hold still for a few seconds ----
const TW = 96, TH = 72, RATE = 2; // tiny grey thumbnails, 2 per second
// The thumbnails, on the graphics card when that's faster for this video (see hwaccel.js), else
// (or if the card fails) on the processor.
// (Every frame is decoded: skipping the ones no other frame is built from was 30-40% quicker, but lost the short still
// moment straight after a fade where Phineas and Ferb's "Voyage to the Bottom of Buford" card is.)
async function thumbnails(file, from, len) {
  const fast = len >= 60;
  const seek = ['-ss', String(Math.max(0, from)), '-t', String(len)];
  const run = (input, vf) => runCapture(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin'].concat(protocolArgs(file), input, seek, ['-i', file,
    '-an', '-sn', '-dn', '-vf', vf, '-f', 'rawvideo', '-']), 240000, TW * TH * RATE * 700);
  const plan = await hwaccel.thumbPlan(file, RATE, TW, TH, { fast }).catch(() => null);
  if (plan) {
    try {
      const buf = await run(plan.input, plan.vf);
      if (buf.length >= TW * TH) { hwaccel.worked(plan.method); return buf; }
    } catch (e) { /* the processor takes over */ }
    hwaccel.failed(plan.method);
  }
  // Skipping the deblocking filter decodes every frame (keeping all black fades and still runs intact)
  // while trimming H.264 CPU thumbnail decode time.
  return run(['-skip_loop_filter', 'all'], `fps=${RATE},scale=${TW}:${TH}:flags=fast_bilinear,format=gray`);
}
// Recent stills and silence lookups are kept in memory so a Deep Scan straight after a normal scan doesn't
// decode the same minutes of video all over again.
const stillsCache = new Map();
const quietCache = new Map();
async function fileStamp(file) {
  if (/^https?:\/\//i.test(file)) return file;
  const st = await fsp.stat(file).catch(() => null);
  return st ? `${file}|${st.size}|${st.mtimeMs}` : null;
}
function cachePut(map, k, v) {
  if (!k) return;
  map.delete(k); map.set(k, v);
  if (map.size > 64) map.delete(map.keys().next().value);
}
function cloneStills(runs) {
  const copy = runs.map((r) => ({ t: r.t, start: r.start, secs: r.secs }));
  copy.blacks = (runs.blacks || []).map((b) => ({ a: b.a, b: b.b }));
  return copy;
}
async function stills(file, from, len) {
  const stamp = await fileStamp(file);
  const key = stamp ? `${stamp}|${Math.round(from * 10)}|${Math.round(len * 10)}` : null;
  if (key && stillsCache.has(key)) return cloneStills(stillsCache.get(key));
  const buf = await thumbnails(file, from, len);
  const n = Math.floor(buf.length / (TW * TH));
  const frames = []; for (let i = 0; i < n; i++) frames.push(buf.subarray(i * TW * TH, (i + 1) * TW * TH));
  const diff = (a, b) => { let d = 0; for (let k = 0; k < a.length; k += 2) d += Math.abs(a[k] - b[k]); return d / (a.length / 2); };
  const spread = (a) => { let m = 0; for (let k = 0; k < a.length; k++) m += a[k]; m /= a.length; let v = 0; for (let k = 0; k < a.length; k++) v += (a[k] - m) * (a[k] - m); return Math.sqrt(v / a.length); };
  const mean = (a) => { let m = 0; for (let k = 0; k < a.length; k += 3) m += a[k]; return m / (a.length / 3); };
  const still = frames.map((f, i) => i > 0 && diff(frames[i - 1], f) < 6 && spread(f) > 10);
  // Black moments (between cartoons): runs of near-black thumbnails.
  const dark = frames.map((f) => mean(f) < 18 && spread(f) < 14);
  const blacks = [];
  for (let i = 0; i < n; i++) {
    if (!dark[i]) continue;
    let j = i; while (j + 1 < n && dark[j + 1]) j++;
    blacks.push({ a: from + i / RATE, b: from + (j + 1) / RATE });
    i = j;
  }
  // Runs of still frames → the middle of each run is a candidate.
  const runs = [];
  for (let i = 0; i < n; i++) {
    if (!still[i]) continue;
    let j = i; while (j + 1 < n && still[j + 1]) j++;
    runs.push({ t: from + ((i - 1 + j) / 2) / RATE, start: from + (i - 1) / RATE, secs: (j - i + 2) / RATE });
    i = j;
  }
  runs.blacks = blacks;
  if (key) cachePut(stillsCache, key, cloneStills(runs));
  return runs;
}

// ---- 1b. Quiet moments: the black gap before a cartoon is silent too ----
// Measured on 16 SpongeBob and Phineas and Ferb videos: every title card came the same moment after a silent gap
// as after the black fade (give or take 0.2 s). Finding the silences takes the sound alone, about a tenth of the
// time thumbnails take, so once a show's cards are known to come, say, 1.3 s after the gap, Shelf can look there
// straight away and needn't make thumbnails at all. → [{ a, b }] (seconds), none for a video without sound.
async function quietGaps(file, from, len) {
  const stamp = await fileStamp(file);
  const key = stamp ? `${stamp}|${Math.round(from * 10)}|${Math.round(len * 10)}` : null;
  if (key && quietCache.has(key)) return quietCache.get(key).map((g) => ({ a: g.a, b: g.b }));
  const res = await new Promise((resolve) => {
    let err = '', child;
    try {
      child = spawn(ffmpegPath(), ['-hide_banner', '-nostats', '-nostdin', ...protocolArgs(file), '-ss', String(Math.max(0, from)), '-t', String(len), '-i', file,
        '-vn', '-sn', '-dn', '-af', 'silencedetect=n=-45dB:d=0.4', '-f', 'null', '-'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) { return resolve([]); }
    const timer = setTimeout(() => child.kill(), 60000);
    child.stderr.on('data', (d) => { if (err.length < 200000) err += d; });
    child.on('error', () => { clearTimeout(timer); resolve([]); });
    child.on('close', () => {
      clearTimeout(timer);
      const out = []; let a = null;
      for (const line of err.split(/\r?\n/)) {
        let m;
        if ((m = /silence_start: (-?[\d.]+)/.exec(line))) a = Math.max(0, +m[1]);
        else if ((m = /silence_end: ([\d.]+)/.exec(line))) { out.push({ a: from + (a == null ? 0 : a), b: from + +m[1] }); a = null; }
      }
      resolve(out);
    });
  });
  if (key) cachePut(quietCache, key, res.map((g) => ({ a: g.a, b: g.b })));
  return res;
}
// The latest gap (black or silent) a moment before t: how long after it the card at t came, and how long the gap was.
function gapBefore(gaps, t) {
  const g = (gaps || []).filter((x) => x.b - x.a >= 0.4 && x.b <= t + 0.3 && t - x.b <= 12).pop();
  return g ? { after: Math.round((t - g.b) * 10) / 10, len: Math.round((g.b - g.a) * 10) / 10 } : null;
}

// Order still moments by how likely each is to be a title card: right after a black moment is
// best (a new cartoon starting), then closeness to where a card usually is, longer holds first.
function rankRuns(runs, likely, chapters) {
  const blacks = runs.blacks || [];
  // Ignore a brief black lead-in at the very start of the file (0..3 s) when marking "right after a black fade",
  // so encoded files with a 1 s fade-in don't steal top slots from the real title card.
  const realBlacks = blacks.filter((b) => !(b.a === 0 && b.b < 3));
  const realChaps = (chapters || []).filter((c) => c.start >= 5);
  const afterBlack = (r) => realBlacks.some((b) => r.start >= b.b - 0.6 && r.start - b.b <= 25);
  // Straight out of a black moment (within 1.5 s) or right after a DVD/BluRay chapter start: where a title card almost always sits.
  return runs.map((r) => {
    r.rightAfterBlack = realBlacks.some((b) => r.start >= b.b - 0.6 && r.start - b.b <= 1.5) ||
      realChaps.some((c) => r.start >= c.start - 0.5 && r.start - c.start <= 3.5);
    return r;
  })
    .map((r) => ({ r, score: Math.abs(r.t - likely) / 30 - (afterBlack(r) ? 3 : 0) - (r.rightAfterBlack ? 4 : 0) - Math.min(r.secs, 4) * 0.5 }))
    .sort((x, y) => x.score - y.score).map((x) => x.r);
}

// ---- 2. One full-size frame, prepared several ways for the text reader ----
// Whether a picture (as pgm makes it) is only black and white: a sample of its pixels, every 7th.
function onlyBlackAndWhite(img) {
  if (!Buffer.isBuffer(img) || img[0] !== 0x50 || img[1] !== 0x35) return false;
  let nl = 0, k = 0;
  while (k < img.length && nl < 3) if (img[k++] === 10) nl++;
  for (; k < img.length; k += 7) if (img[k] !== 0 && img[k] !== 255) return false;
  return true;
}
function pgm(w, h, data) { return Buffer.concat([Buffer.from(`P5\n${w} ${h}\n255\n`, 'latin1'), Buffer.from(data.buffer, data.byteOffset, data.length)]); }
// Black-on-white image of the brightest pixels (the lettering on most title cards).
function brightOnly(plane, keep) {
  const hist = new Uint32Array(256); for (let k = 0; k < plane.length; k++) hist[plane[k]]++;
  let acc = 0, cut = 255; const target = plane.length * (1 - keep);
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) { cut = v; break; } }
  cut = Math.max(cut, 120);
  const out = new Uint8Array(plane.length); for (let k = 0; k < plane.length; k++) out[k] = plane[k] > cut ? 0 : 255;
  return out;
}
// Black-on-white image of pixels at or below a darkness cut (black lettering with coloured outlines).
function darkOnly(plane, keep) {
  const hist = new Uint32Array(256); for (let k = 0; k < plane.length; k++) hist[plane[k]]++;
  let acc = 0, cut = 0; const target = plane.length * keep;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) { cut = v; break; } }
  cut = Math.min(cut, 110);
  const out = new Uint8Array(plane.length); for (let k = 0; k < plane.length; k++) out[k] = plane[k] <= cut ? 0 : 255;
  return out;
}
// Strongly coloured pixels (red, blue, green lettering) as black on white.
function colourful(r, g, b, keep) {
  const n = r.length, sat = new Uint8Array(n);
  for (let k = 0; k < n; k++) { const mx = Math.max(r[k], g[k], b[k]), mn = Math.min(r[k], g[k], b[k]); sat[k] = mx > 40 ? ((mx - mn) * 255 / mx) | 0 : 0; }
  return brightOnly(sat, keep);
}
// Each main colour of the frame on its own, as black on white: title lettering is usually one flat colour.
let clLab = new Uint8Array(0);
function colourLayers(r, g, b, K) {
  const n = r.length, step = Math.max(1, Math.floor(n / 6000));
  const cr = new Float64Array(K), cg = new Float64Array(K), cb = new Float64Array(K);
  for (let i = 0; i < K; i++) { const j = Math.floor((i + 0.5) / K * n); cr[i] = r[j]; cg[i] = g[j]; cb[i] = b[j]; }
  const sr = new Float64Array(K), sg = new Float64Array(K), sb = new Float64Array(K), sc = new Uint32Array(K);
  for (let it = 0; it < 8; it++) {
    sr.fill(0); sg.fill(0); sb.fill(0); sc.fill(0);
    for (let k = 0; k < n; k += step) {
      const rk = r[k], gk = g[k], bk = b[k];
      let bi = 0, bd = 1e9;
      for (let q = 0; q < K; q++) {
        const dr = rk - cr[q], dg = gk - cg[q], db = bk - cb[q];
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; bi = q; }
      }
      sr[bi] += rk; sg[bi] += gk; sb[bi] += bk; sc[bi]++;
    }
    for (let q = 0; q < K; q++) if (sc[q]) { cr[q] = sr[q] / sc[q]; cg[q] = sg[q] / sc[q]; cb[q] = sb[q] / sc[q]; }
  }
  if (clLab.length < n) clLab = new Uint8Array(n);
  const lab = clLab, count = new Uint32Array(K);
  for (let k = 0; k < n; k++) {
    const rk = r[k], gk = g[k], bk = b[k];
    let bi = 0, bd = 1e9;
    for (let q = 0; q < K; q++) {
      const dr = rk - cr[q], dg = gk - cg[q], db = bk - cb[q];
      const d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; bi = q; }
    }
    lab[k] = bi; count[bi]++;
  }
  const out = [];
  // Lettering covers a small-to-medium share of the frame; skip the background and specks.
  const order = Array.from({ length: K }, (_, q) => q).filter((q) => count[q] / n >= 0.03 && count[q] / n <= 0.5).sort((x, y) => count[x] - count[y]);
  for (const q of order) { const m = new Uint8Array(n); for (let k = 0; k < n; k++) m[k] = lab[k] === q ? 0 : 255; out.push(m); }
  return out;
}
// ---- The lettering on its own ----
// A title card's lettering is a handful of big blobs of one flat colour, away from the frame's edges. The
// background's pattern, bubbles and texture are specks, huge areas, or run off the edges. So each main colour
// of the frame is split into blobs (touching pixels) and only the letter-sized ones are kept: the reader
// then sees black lettering on plain white, and nothing else to trip over.

// The frame's main colours (k-means, started from colours far apart, so a small one like the lettering
// gets a colour of its own).
function mainColours(r, g, b, K) {
  const n = r.length, step = Math.max(1, Math.floor(n / 8000));
  const mLen = Math.ceil(n / step);
  const idx = new Int32Array(mLen);
  for (let i = 0, k = 0; k < n; k += step, i++) idx[i] = k;
  const cr = new Float64Array(K), cg = new Float64Array(K), cb = new Float64Array(K);
  cr[0] = r[idx[0]]; cg[0] = g[idx[0]]; cb[0] = b[idx[0]];
  const near = new Float64Array(mLen).fill(Infinity);
  for (let nc = 1; nc < K; nc++) {
    const lr = cr[nc - 1], lg = cg[nc - 1], lb = cb[nc - 1];
    let far = 0, fd = -1;
    for (let i = 0; i < mLen; i++) {
      const k = idx[i], dr = r[k] - lr, dg = g[k] - lg, db = b[k] - lb;
      const d = dr * dr + dg * dg + db * db;
      if (d < near[i]) near[i] = d;
      if (near[i] > fd) { fd = near[i]; far = i; }
    }
    const fk = idx[far];
    cr[nc] = r[fk]; cg[nc] = g[fk]; cb[nc] = b[fk];
  }
  const sr = new Float64Array(K), sg = new Float64Array(K), sb = new Float64Array(K), sc = new Uint32Array(K);
  for (let it = 0; it < 6; it++) {
    sr.fill(0); sg.fill(0); sb.fill(0); sc.fill(0);
    for (let i = 0; i < mLen; i++) {
      const k = idx[i], rk = r[k], gk = g[k], bk = b[k];
      let bi = 0, bd = Infinity;
      for (let q = 0; q < K; q++) {
        const dr = rk - cr[q], dg = gk - cg[q], db = bk - cb[q];
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; bi = q; }
      }
      sr[bi] += rk; sg[bi] += gk; sb[bi] += bk; sc[bi]++;
    }
    for (let q = 0; q < K; q++) if (sc[q]) { cr[q] = sr[q] / sc[q]; cg[q] = sg[q] / sc[q]; cb[q] = sb[q] / sc[q]; }
  }
  const c = new Array(K);
  for (let q = 0; q < K; q++) c[q] = [cr[q], cg[q], cb[q]];
  return c;
}
// Of the pixels in `src` matching `val` (0 for a binary mask, or cluster id `q` for `lab`), only the blobs shaped like
// big letters (or a joined-up word), as black on white; null when there are none. Reuses scratch typed arrays to avoid
// per-cluster allocations and huge JS array growth on background blobs.
let lbSeen = new Uint8Array(0), lbStack = new Int32Array(0), lbPx = new Int32Array(0);
function letterBlobsEq(src, val, W, h) {
  const n = W * h;
  if (lbSeen.length < n) { lbSeen = new Uint8Array(n); lbStack = new Int32Array(n); lbPx = new Int32Array(n); }
  const seen = lbSeen, stack = lbStack, px = lbPx;
  seen.fill(0, 0, n);
  let out = null;
  let kept = 0, keptArea = 0, kx0 = W, kx1 = 0, ky0 = h, ky1 = 0;
  const small = [], boxes = [];
  const bhMax = h * 0.6, bwMax = W * 0.9, bhMin = h * 0.07, areaMin = n * 0.0015;
  const smBhMin = h * 0.025, smAreaMin = n * 0.0002;
  const wM1 = W - 1, wM2 = W - 2, hM1 = h - 1, hM2 = h - 2;
  for (let s = 0; s < n; s++) {
    if (src[s] !== val || seen[s]) continue;
    let top = 0, area = 0, x0 = W, x1 = 0, y0 = h, y1 = 0;
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const k = stack[--top], y = (k / W) | 0, x = k - y * W;
      px[area++] = k;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && src[k - 1] === val && !seen[k - 1]) { seen[k - 1] = 1; stack[top++] = k - 1; }
      if (x < wM1 && src[k + 1] === val && !seen[k + 1]) { seen[k + 1] = 1; stack[top++] = k + 1; }
      if (y > 0 && src[k - W] === val && !seen[k - W]) { seen[k - W] = 1; stack[top++] = k - W; }
      if (y < hM1 && src[k + W] === val && !seen[k + W]) { seen[k + W] = 1; stack[top++] = k + W; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, fill = area / (bw * bh);
    if (x0 <= 1 || y0 <= 1 || x1 >= wM2 || y1 >= hM2 || bh > bhMax || bw > bwMax) continue;
    // (Thin joined-up writing, "your Shoe's Untied" in rope, fills little of its box; a big letter never fills
    // all of it, though a dot does.)
    if (bh < bhMin || area < areaMin || fill < 0.06 || fill > 0.9) {
      if (bh >= smBhMin && bh < bhMin && area >= smAreaMin) small.push({ x0, x1, y0, y1, px: px.slice(0, area) });
      continue;
    }
    if (!out) out = new Uint8Array(n).fill(255);
    kept++; keptArea += area; boxes.push({ y: (y0 + y1) / 2, h: bh });
    if (x0 < kx0) kx0 = x0; if (x1 > kx1) kx1 = x1; if (y0 < ky0) ky0 = y0; if (y1 > ky1) ky1 = y1;
    for (let i = 0; i < area; i++) out[px[i]] = 0;
  }
  if (!kept) return null;
  // The small ones within (or just around) the big letters' area.
  const mx = W * 0.08, my = h * 0.08;
  for (let i = 0; i < small.length; i++) {
    const c = small[i];
    if (c.x0 >= kx0 - mx && c.x1 <= kx1 + mx && c.y0 >= ky0 - my && c.y1 <= ky1 + my) {
      const sp = c.px;
      for (let j = 0; j < sp.length; j++) out[sp[j]] = 0;
    }
  }
  // Letters sit in rows, side by side at about the same height; a background's shapes mostly don't.
  let rowed = 0;
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = 0; j < boxes.length; j++) {
      if (i === j) continue;
      const o = boxes[j], mh = a.h > o.h ? a.h : o.h, rat = a.h / o.h;
      if (Math.abs(a.y - o.y) < 0.4 * mh && rat > 0.6 && rat < 1.67) { rowed++; break; }
    }
  }
  return { data: out, share: keptArea / n, kept, rowed };
}
function letterBlobs(mask, W, h) { return letterBlobsEq(mask, 0, W, h); }
// Bouncing, scattered lettering set again in tidy rows: each letter of a black-on-white mask (a blob about as tall as
// the others), its row's letters side by side a little apart, all standing on one line. The text reader reads lines;
// "SHELL SHOCKED", each letter tilted, raised or lowered on its own and spaced wide, came out "H&L Y SnoCxED" and,
// set again, "SHELL SWOCKED". null when the mask has no row of at least three letter-sized blobs.
function retyped(mask, W, h, strict) {
  const n = W * h;
  let ink = 0;
  if (lbSeen.length < n) { lbSeen = new Uint8Array(n); lbStack = new Int32Array(n); lbPx = new Int32Array(n); }
  const seen = lbSeen, stack = lbStack, px = lbPx;
  seen.fill(0, 0, n);
  const hMin = h * 0.04, hMax = h * 0.45, wMax = W * 0.3;
  let comps = [];
  for (let s = 0; s < n; s++) {
    if (mask[s] !== 0 || seen[s]) continue;
    let top = 0, area = 0, x0 = W, x1 = 0, y0 = h, y1 = 0;
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const k = stack[--top], y = (k / W) | 0, x = k - y * W;
      px[area++] = k; ink++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      // (8 neighbours: a K's or an X's strokes meet only at a corner.)
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= W) continue;
          const q = yy * W + xx; if (mask[q] === 0 && !seen[q]) { seen[q] = 1; stack[top++] = q; }
        }
      }
      if (area > n * 0.2) break; // a background, not a letter
    }
    const bh = y1 - y0 + 1, bw = x1 - x0 + 1;
    if (bh < hMin || bh > hMax || bw > wMax || area < 20 || x0 === 0 || y0 === 0 || x1 === W - 1 || y1 === h - 1) continue;
    comps.push({ x0, x1, y0, y1, px: px.slice(0, area), fill: area / (bw * bh) });
    if (comps.length > 80) return null; // speckle, not lettering
  }
  if (comps.length < 3) return null;
  const hs = comps.map((c) => c.y1 - c.y0 + 1).sort((a, b) => a - b), mh = hs[hs.length >> 1];
  comps = comps.filter((c) => { const bh = c.y1 - c.y0 + 1; return bh >= mh * 0.45 && bh <= mh * 1.8; });
  if (comps.length < 3) return null;
  // Rows: by the letters' middles, a new row wherever the next letter is well below the last.
  comps.forEach((c) => { c.cy = (c.y0 + c.y1) / 2; });
  const byY = comps.slice().sort((a, b) => a.cy - b.cy), rows = [];
  let cur = [byY[0]];
  for (let k = 1; k < byY.length; k++) { if (byY[k].cy - byY[k - 1].cy > mh * 0.6) { rows.push(cur); cur = []; } cur.push(byY[k]); }
  rows.push(cur);
  const lines = [];
  for (const r of rows) {
    r.sort((a, b) => a.x0 - b.x0);
    // A letter in two pieces (a highlight across it), one above the other: one letter.
    const m = [];
    for (const c of r) {
      const p = m[m.length - 1];
      const ov = p ? Math.min(p.x1, c.x1) - Math.max(p.x0, c.x0) : -1;
      if (p && ov >= 0.6 * Math.min(p.x1 - p.x0 + 1, c.x1 - c.x0 + 1)) {
        const both = new Int32Array(p.px.length + c.px.length); both.set(p.px); both.set(c.px, p.px.length);
        m[m.length - 1] = { x0: Math.min(p.x0, c.x0), x1: Math.max(p.x1, c.x1), y0: Math.min(p.y0, c.y0), y1: Math.max(p.y1, c.y1), px: both };
      } else m.push(c);
    }
    if (m.length < 2 && r.length < 2) continue; // a lone blob isn't a row of letters
    const gaps = m.slice(1).map((c, k) => c.x0 - m[k].x1), gs = gaps.slice().sort((a, b) => a - b), mg = gs.length ? gs[gs.length >> 1] : 0;
    lines.push({ m, gaps, mg, hh: Math.max(...m.map((c) => c.y1 - c.y0 + 1)) });
  }
  if (!lines.length || lines.reduce((t, l) => t + l.m.length, 0) < 3) return null;
  // strict: only what looks like nothing but a title in letters (for a quick look at every frame, not just the likeliest):
  // a row of four letters or more, each about as tall as the next and not a solid block, together most of the ink.
  if (strict) {
    const best = lines.reduce((a, l) => (l.m.length > a.m.length ? l : a));
    const hh = best.m.map((c) => c.y1 - c.y0 + 1), ww = best.m.map((c) => c.x1 - c.x0 + 1);
    const avg = hh.reduce((a, b) => a + b, 0) / hh.length, sd = Math.sqrt(hh.reduce((a, b) => a + (b - avg) * (b - avg), 0) / hh.length);
    const inLetters = lines.reduce((t, l) => t + l.m.reduce((u, c) => u + c.px.length, 0), 0);
    if (best.m.length < 4 || sd > avg * 0.22 || ww.some((w) => w > avg * 1.6) || inLetters < ink * 0.6 ||
      best.m.some((c) => c.fill > 0.8 || c.fill < 0.15) || best.mg > avg * 1.5) return null;
  }
  const pad = Math.max(4, Math.round(mh * 0.25)), gap = Math.max(2, Math.round(mh * 0.12)), space = Math.round(mh * 0.55);
  let OW = 0, OH = pad;
  for (const l of lines) {
    let w = 0; l.pos = [];
    l.m.forEach((c, k) => { if (k) w += gap + (l.gaps[k - 1] > Math.max(mh * 0.5, l.mg * 2.2) ? space : 0); l.pos.push(w); w += c.x1 - c.x0 + 1; });
    OW = Math.max(OW, w + 2 * pad); OH += l.hh + pad;
  }
  const out = new Uint8Array(OW * OH).fill(255);
  let oy = pad;
  for (const l of lines) {
    l.m.forEach((c, k) => {
      const ox = pad + l.pos[k], base = oy + l.hh - (c.y1 - c.y0 + 1);
      for (let i = 0; i < c.px.length; i++) { const p = c.px[i], y = (p / W) | 0, x = p - y * W; out[(base + y - c.y0) * OW + ox + x - c.x0] = 0; }
    });
    oy += l.hh + pad;
  }
  return { w: OW, h: OH, data: out };
}
// Lettering set at a slant ("Life of Crime"), turned level: the angle at which the letters' rows line up best.
// null when it's level already.
function levelled(mask, W, h) {
  const xs = [], ys = [];
  for (let k = 0; k < mask.length; k++) if (!mask[k]) { xs.push(k % W); ys.push((k / W) | 0); }
  if (xs.length < 50) return null;
  const energy = (deg) => {
    const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), bins = new Float64Array(h * 2);
    for (let i = 0; i < xs.length; i++) { const y2 = Math.round(-sa * (xs[i] - W / 2) + ca * (ys[i] - h / 2) + h); if (y2 >= 0 && y2 < bins.length) bins[y2]++; }
    let e = 0; for (const v of bins) e += v * v; return e;
  };
  let best = 0, bestE = energy(0);
  for (let deg = -30; deg <= 30; deg += 2) { if (!deg) continue; const e = energy(deg); if (e > bestE) { bestE = e; best = deg; } }
  if (Math.abs(best) < 6 || bestE < energy(0) * 1.15) return null;
  return turned(mask, W, h, -best).data;
}
// The lettering, cleaned: the frame's main colours each reduced to their letter-sized blobs, the most
// lettering-like first (at most `max`). Also returns the cluster labels so extra colour layers can reuse
// them without running k-means a second time.
function letteringInfo(r, g, b, W, h, K, max) {
  const n = r.length, c = mainColours(r, g, b, K), lab = new Uint8Array(n), count = new Uint32Array(K);
  const cr = new Float64Array(K), cg = new Float64Array(K), cb = new Float64Array(K);
  for (let q = 0; q < K; q++) { cr[q] = c[q][0]; cg[q] = c[q][1]; cb[q] = c[q][2]; }
  for (let k = 0; k < n; k++) {
    let bi = 0, bd = Infinity;
    const rk = r[k], gk = g[k], bk = b[k];
    for (let q = 0; q < K; q++) {
      const dr = rk - cr[q], dg = gk - cg[q], db = bk - cb[q];
      const d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; bi = q; }
    }
    lab[k] = bi; count[bi]++;
  }
  const found = [];
  for (let q = 0; q < K; q++) {
    if (count[q] < n * 0.01 || count[q] > n * 0.45) continue;
    const L = letterBlobsEq(lab, q, W, h);
    // Most of this colour is in letter-sized blobs: that's lettering, not background. The more of them sit in
    // rows, the likelier (the share of the frame they cover only breaks ties).
    if (L && L.share >= count[q] / n * 0.35) found.push(Object.assign(L, { score: (0.25 + L.rowed / L.kept) * Math.min(L.rowed + 1, 9) + L.share }));
  }
  return { layers: found.sort((x, y) => y.score - x.score).slice(0, max).map((L) => L.data), lab, count, K };
}
function letteringLayers(r, g, b, W, h, K, max) {
  return letteringInfo(r, g, b, W, h, K, max).layers;
}

// White lettering: bright, colourless pixels (painted signs, "CLUB SPONGEBOB").
function whiteOnly(r, g, b) {
  const n = r.length, out = new Uint8Array(n);
  for (let k = 0; k < n; k++) { const mn = Math.min(r[k], g[k], b[k]), mx = Math.max(r[k], g[k], b[k]); out[k] = mn >= 190 && mx - mn < 40 ? 0 : 255; }
  return out;
}
// The same size, turned by a few degrees (bilinear threshold keeps diagonal strokes smooth for OCR).
function turned(plane, W, h, deg) {
  const out = new Uint8Array(W * h).fill(255);
  const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), cx = W / 2, cy = h / 2;
  const wM1 = W - 1, hM1 = h - 1;
  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const dx = x - cx, sx = ca * dx + sa * dy + cx, sy = -sa * dx + ca * dy + cy;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      if (x0 >= 0 && x0 < wM1 && y0 >= 0 && y0 < hM1) {
        const fx = sx - x0, fy = sy - y0, k = y0 * W + x0;
        const v = (plane[k] * (1 - fx) + plane[k + 1] * fx) * (1 - fy) + (plane[k + W] * (1 - fx) + plane[k + W + 1] * fx) * fy;
        out[row + x] = v < 128 ? 0 : 255;
      }
    }
  }
  return { w: W, h, data: out };
}
// Vertical shear (straightens perspective/comic-book slanted lettering whose baseline slopes up or down).
function shearedY(plane, W, h, slope) {
  const out = new Uint8Array(W * h).fill(255);
  const cx = W / 2, hM1 = h - 1;
  for (let y = 0; y < h; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const sy = y + slope * (x - cx), y0 = Math.floor(sy);
      if (y0 >= 0 && y0 < hM1) {
        const fy = sy - y0;
        const v = plane[y0 * W + x] * (1 - fy) + plane[(y0 + 1) * W + x] * fy;
        out[row + x] = v < 128 ? 0 : 255;
      }
    }
  }
  return { w: W, h, data: out };
}
// A half-size copy turned by a few degrees (bouncy, tilted lettering reads better straightened).
function turnedHalf(plane, W, h, deg) {
  const w2 = W >> 1, h2 = h >> 1, out = new Uint8Array(w2 * h2).fill(255);
  const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), cx = w2 / 2, cy = h2 / 2;
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      const dx = x - cx, dy = y - cy;
      const sx = Math.round((ca * dx + sa * dy + cx) * 2), sy = Math.round((-sa * dx + ca * dy + cy) * 2);
      if (sx >= 0 && sx < W && sy >= 0 && sy < h) out[y * w2 + x] = plane[sy * W + sx];
    }
  }
  return { w: w2, h: h2, data: out };
}
// Skip binary masks that are virtually blank white or solid black (sending empty images to OCR just wastes time).
function maskUsable(mask) {
  let ink = 0;
  for (let k = 0; k < mask.length; k += 2) if (mask[k] === 0) ink++;
  const frac = ink / (mask.length / 2);
  return frac >= 0.0008 && frac <= 0.80;
}
function makeFrame(raw, W) {
  const plane = raw.length / 3, h = Math.round(plane / W);
  if (!h || plane * 3 !== raw.length) return null;
  const g = raw.subarray(0, plane), b = raw.subarray(plane, 2 * plane), r = raw.subarray(2 * plane, 3 * plane);
  const y = new Uint8Array(plane); for (let k = 0; k < plane; k++) y[k] = (r[k] * 77 + g[k] * 150 + b[k] * 29) >> 8;
  return { W, h, plane, r, g, b, y, preview: preview(W, h, r, g, b) };
}
async function decodeFrame(file, t, width) {
  const W = width || 480;
  const raw = await runCapture(ffmpegPath(), [
    '-hide_banner', '-loglevel', 'error', '-nostdin', ...protocolArgs(file), '-ss', String(Math.max(0, t)), '-i', file,
    '-frames:v', '1', '-an', '-sn', '-dn', '-vf', `scale=${W}:-2,format=gbrp`, '-f', 'rawvideo', '-'
  ], 60000, 40e6);
  return makeFrame(raw, W);
}
// Downscale an already-decoded frame in memory using area-weighted averaging (clean anti-aliased downscaling
// without jagged box-step artifacts at non-integer ratios like 960 -> 400).
function scaleFrame(fr, targetW) {
  if (!fr || fr.W === targetW) return fr;
  const tw = targetW, th = Math.max(2, Math.round(fr.h * tw / fr.W) & ~1), n = tw * th;
  const r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n), y = new Uint8Array(n);
  const fw = fr.W, fh = fr.h, sx = fw / tw, sy = fh / th;
  const frR = fr.r, frG = fr.g, frB = fr.b;
  for (let yy = 0; yy < th; yy++) {
    const fy0 = yy * sy, fy1 = Math.min(fh, (yy + 1) * sy);
    const iy0 = Math.floor(fy0), iy1 = Math.min(fh - 1, Math.floor(fy1 - 1e-6));
    const rowOut = yy * tw;
    for (let xx = 0; xx < tw; xx++) {
      const fx0 = xx * sx, fx1 = Math.min(fw, (xx + 1) * sx);
      const ix0 = Math.floor(fx0), ix1 = Math.min(fw - 1, Math.floor(fx1 - 1e-6));
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let py = iy0; py <= iy1; py++) {
        const wy = Math.min(py + 1, fy1) - Math.max(py, fy0);
        const rowIn = py * fw;
        for (let px = ix0; px <= ix1; px++) {
          const w = wy * (Math.min(px + 1, fx1) - Math.max(px, fx0));
          const k = rowIn + px;
          sr += frR[k] * w; sg += frG[k] * w; sb += frB[k] * w; sw += w;
        }
      }
      const o = rowOut + xx, inv = 1 / (sw || 1);
      const rv = (sr * inv + 0.5) | 0, gv = (sg * inv + 0.5) | 0, bv = (sb * inv + 0.5) | 0;
      r[o] = rv; g[o] = gv; b[o] = bv;
      y[o] = (rv * 77 + gv * 150 + bv * 29) >> 8;
    }
  }
  return { W: tw, h: th, plane: n, r, g, b, y, preview: fr.preview };
}
// Decode a stretch of 1-fps frames in one ffmpeg pass (for sweep: ~1 s instead of 65 separate ffmpeg spawns).
async function decodeRange(file, from, count, width) {
  const W = width || 480;
  const info = await hwaccel.videoInfo(file).catch(() => null);
  if (!info || !info.width || !info.height) return null;
  const H = Math.max(2, Math.round(W * info.height / info.width) & ~1);
  const frameBytes = W * H * 3;
  const raw = await runCapture(ffmpegPath(), [
    '-hide_banner', '-loglevel', 'error', '-nostdin', ...protocolArgs(file), '-ss', String(Math.max(0, from)), '-t', String(count), '-i', file,
    '-an', '-sn', '-dn', '-vf', `fps=1,scale=${W}:${H},format=gbrp`, '-f', 'rawvideo', '-'
  ], 120000, frameBytes * (count + 4)).catch(() => null);
  if (!raw || raw.length < frameBytes) return null;
  const n = Math.floor(raw.length / frameBytes), out = [];
  for (let i = 0; i < n; i++) out.push(makeFrame(raw.subarray(i * frameBytes, (i + 1) * frameBytes), W));
  return out;
}
// Stage 1 (fast): the 3-4 cleanest versions of an already-decoded frame. Keeps the colour clusters on `fr` so
// stage 2 can reuse them without running k-means again.
function fastVariants(fr) {
  if (!fr) return [];
  if (fr._fast) return fr._fast;
  const { W, h, r, g, b, y } = fr;
  const info = letteringInfo(r, g, b, W, h, 8, 2);
  fr._info = info;
  const letters = info.layers;
  const out = letters.slice(0, 1).map((m) => pgm(W, h, m)).concat([pgm(W, h, y)], letters.slice(1, 2).map((m) => pgm(W, h, m)));
  const dark = darkOnly(y, 0.2);
  if (maskUsable(dark)) out.push(pgm(W, h, dark));
  // Bouncing letters set again in a row, when the lettering is plainly nothing but a title (about 3 frames in 100).
  const neat = letters[0] && retyped(letters[0], W, h, true);
  if (neat) out.push(pgm(neat.w, neat.h, neat.data));
  out.lettering = letters.length ? out[0] : null;
  out.preview = fr.preview;
  fr._fast = out;
  return out;
}
// Mean luma difference between two decoded frames of the same size (detects identical static stills).
function frameDiff(a, b) {
  if (!a || !b || !a.y || !b.y || a.y.length !== b.y.length) return 99;
  const ay = a.y, by = b.y; let s = 0, cnt = 0;
  for (let k = 0; k < ay.length; k += 16) { s += Math.abs(ay[k] - by[k]); cnt++; }
  return s / (cnt || 1);
}
// Cool-over-warm lettering (blue/purple lettering on yellow/orange/sand, e.g. Karate Star / Atlantis SquarePantis).
// Only produced when the frame actually has meaningful blue-over-green contrast so ordinary frames don't pay an extra OCR.
function contrastMask(a, b, keep, minCut) {
  const n = a.length; let strong = 0;
  for (let k = 0; k < n; k += 4) if (a[k] - b[k] > 45) strong++;
  if (strong / (n / 4) < 0.015) return null;
  const diff = new Uint8Array(n);
  for (let k = 0; k < n; k++) { const v = a[k] - b[k]; diff[k] = v > 0 ? v : 0; }
  const hist = new Uint32Array(256); for (let k = 0; k < n; k++) hist[diff[k]]++;
  let acc = 0, cut = 255; const target = n * (1 - keep);
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) { cut = v; break; } }
  cut = Math.max(cut, minCut || 25);
  const out = new Uint8Array(n); for (let k = 0; k < n; k++) out[k] = diff[k] > cut ? 0 : 255;
  return out;
}
function oppThreshold(diff, keep, minCut, minFrac, strongThr) {
  const n = diff.length; let strong = 0;
  for (let k = 0; k < n; k += 4) if (diff[k] > strongThr) strong++;
  const frac = strong / (n / 4);
  if (frac < minFrac || frac > 0.65) return null;
  const hist = new Uint32Array(256); for (let k = 0; k < n; k++) hist[diff[k]]++;
  let acc = 0, cut = 255; const target = n * (1 - keep);
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) { cut = v; break; } }
  cut = Math.max(cut, minCut);
  const out = new Uint8Array(n);
  let ink = 0;
  for (let k = 0; k < n; k++) {
    if (diff[k] > cut) { out[k] = 0; ink++; } else out[k] = 255;
  }
  const inkFrac = ink / n;
  return inkFrac >= 0.002 && inkFrac <= 0.45 ? { data: out, inkFrac } : null;
}
// Universal opponent-colour masks: isolates vivid red, yellow, green, or blue lettering that has almost identical
// grayscale luminance to a complementary background (e.g. red on dark teal, yellow on blue, blue credits on pale water).
// Pixel-fraction gated so ordinary frames produce none and pay zero extra OCR cost.
function opponentMasks(fr) {
  if (!fr) return [];
  if (fr._opp) return fr._opp;
  const { plane: n, r, g, b } = fr;
  const dRed = new Uint8Array(n), dRedFace = new Uint8Array(n), dYel = new Uint8Array(n), dGrn = new Uint8Array(n), dBlu = new Uint8Array(n), dCoolFace = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const rk = r[k], gk = g[k], bk = b[k];
    const mGB = gk > bk ? gk : bk;
    const red = rk > mGB ? rk - mGB : 0;
    dRed[k] = red;
    dRedFace[k] = rk >= 165 ? red : 0; // bright letter face without dark-red 3D extrusion/shadow
    const mRG = rk < gk ? rk : gk;
    dYel[k] = mRG > bk ? mRG - bk : 0;
    const mRB = rk > bk ? rk : bk;
    dGrn[k] = gk > mRB ? gk - mRB : 0;
    const maxRG = rk > gk ? rk : gk;
    dBlu[k] = bk > maxRG ? bk - maxRG : 0;
    // Bright cool/silver/blue letter face without dark 3D shadow (stone/metallic/ice/comic block titles over warm skies).
    dCoolFace[k] = bk >= 150 && bk > rk ? bk - rk : 0;
  }
  const out = [];
  const add = (channel, m) => { if (m) out.push(Object.assign(m, { channel })); };
  const red = oppThreshold(dRed, 0.14, 45, 0.012, 45);
  const redFace = oppThreshold(dRedFace, 0.10, 60, 0.008, 60);
  add('red', red);
  // Only add redFace when it meaningfully trims shadow pixels from red (or when red itself was too wide).
  if (redFace && (!red || redFace.inkFrac < red.inkFrac * 0.8)) add('redFace', redFace);
  add('yellow', oppThreshold(dYel, 0.14, 45, 0.012, 45));
  add('green', oppThreshold(dGrn, 0.14, 40, 0.012, 45));
  const blue = oppThreshold(dBlu, 0.14, 45, 0.012, 50);
  add('blue', blue);
  const coolFace = oppThreshold(dCoolFace, 0.22, 25, 0.02, 25);
  if (coolFace && coolFace.inkFrac <= 0.30) add('coolFace', coolFace);
  fr._opp = out;
  return out;
}
// Bradley integral-image local adaptive contrast mask (< 2 ms at 480x270): isolates bright or dark lettering
// over uneven/gradient/live-action scenes where global luminance thresholds fail.
function localContrastMask(plane, W, h, rad, delta, darkText) {
  const n = W * h;
  const stride = W + 1;
  const sat = new Uint32Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rOff = y * W, sOff = (y + 1) * stride, pOff = y * stride;
    for (let x = 0; x < W; x++) {
      rowSum += plane[rOff + x];
      sat[sOff + x + 1] = sat[pOff + x + 1] + rowSum;
    }
  }
  const out = new Uint8Array(n);
  let ink = 0;
  for (let y = 0; y < h; y++) {
    const y0 = y > rad ? y - rad : 0, y1 = y + rad + 1 < h ? y + rad + 1 : h;
    const o0 = y0 * stride, o1 = y1 * stride, rOff = y * W;
    for (let x = 0; x < W; x++) {
      const x0 = x > rad ? x - rad : 0, x1 = x + rad + 1 < W ? x + rad + 1 : W;
      const area = (x1 - x0) * (y1 - y0);
      const mean = (sat[o1 + x1] - sat[o0 + x1] - sat[o1 + x0] + sat[o0 + x0]) / area;
      const v = plane[rOff + x];
      if (darkText ? (v < mean - delta) : (v > mean + delta)) { out[rOff + x] = 0; ink++; } else out[rOff + x] = 255;
    }
  }
  const frac = ink / n;
  return frac >= 0.003 && frac <= 0.42 ? out : null;
}
// 1px morphological erosion of ink (0): peels thick 3D drop shadows / dark outlines that fuse stylized letters together.
function erodeInk(mask, W, h) {
  const out = new Uint8Array(W * h).fill(255);
  let ink = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * W;
    for (let x = 1; x < W - 1; x++) {
      const k = row + x;
      if (mask[k] === 0 && mask[k - 1] === 0 && mask[k + 1] === 0 && mask[k - W] === 0 && mask[k + W] === 0) {
        out[k] = 0; ink++;
      }
    }
  }
  const frac = ink / (W * h);
  return frac >= 0.002 && frac <= 0.45 ? out : null;
}
// Union of active vivid opponent channels (captures multi-colour 2-line titles, e.g. yellow top line + red bottom line).
function opponentUnion(fr) {
  const opp = opponentMasks(fr);
  const picks = [];
  const redBest = opp.find((m) => m.channel === 'redFace') || opp.find((m) => m.channel === 'red');
  const yelBest = opp.find((m) => m.channel === 'yellow');
  const grnBest = opp.find((m) => m.channel === 'green');
  for (const m of [redBest, yelBest, grnBest]) if (m && m.inkFrac <= 0.25) picks.push(m);
  if (picks.length < 2) return null;
  const out = new Uint8Array(fr.plane).fill(255);
  let ink = 0;
  for (let k = 0; k < fr.plane; k++) {
    for (let j = 0; j < picks.length; j++) if (picks[j].data[k] === 0) { out[k] = 0; ink++; break; }
  }
  const frac = ink / fr.plane;
  return frac >= 0.004 && frac <= 0.40 ? out : null;
}
// Polar unwrap for circular / arched / emblem title cards ("SHELLBACK SHENANIGANS" around a life preserver,
// crest/seal logos): unwraps the top arc (-165°..-15°) and bottom arc (+165°..+15°) into two straight horizontal lines.
function polarUnwrap(src, W, h) {
  const cx = W / 2, cy = h / 2;
  const rMin = Math.round(h * 0.14), rMax = Math.round(h * 0.49);
  const outW = 360, outH = Math.max(20, rMax - rMin), gap = 24, totalH = outH * 2 + gap;
  const out = new Uint8Array(outW * totalH).fill(255);
  for (let row = 0; row < outH; row++) {
    const rTop = rMax - row, rBot = rMin + row;
    const topOff = row * outW, botOff = (outH + gap + row) * outW;
    for (let col = 0; col < outW; col++) {
      const frac = col / (outW - 1);
      const aTop = (-165 + frac * 150) * Math.PI / 180;
      const xt = Math.round(cx + rTop * Math.cos(aTop)), yt = Math.round(cy + rTop * Math.sin(aTop));
      if (xt >= 0 && xt < W && yt >= 0 && yt < h) out[topOff + col] = src[yt * W + xt];
      const aBot = (165 - frac * 150) * Math.PI / 180;
      const xb = Math.round(cx + rBot * Math.cos(aBot)), yb = Math.round(cy + rBot * Math.sin(aBot));
      if (xb >= 0 && xb < W && yb >= 0 && yb < h) out[botOff + col] = src[yb * W + xb];
    }
  }
  return { w: outW, h: totalH, data: out };
}
// Circular/arched unwrap variants (at most 2 PGMs: cleanest lettering layer + grayscale luma).
function polarVariants(fr) {
  if (!fr) return [];
  if (fr._polar) return fr._polar;
  if (!fr._info) fastVariants(fr);
  const { W, h, y } = fr;
  const out = [];
  const l0 = fr._info.layers && fr._info.layers[0];
  if (l0 && maskUsable(l0)) {
    const u0 = polarUnwrap(l0, W, h);
    if (maskUsable(u0.data)) out.push(pgm(u0.w, u0.h, u0.data));
  }
  const uy = polarUnwrap(y, W, h);
  out.push(pgm(uy.w, uy.h, uy.data));
  fr._polar = out;
  return out;
}
// Tilted & sheared copies of the frame's strongest lettering/opponent masks (only run when upright OCR misses).
function tiltVariants(fr, wide) {
  if (!fr) return [];
  const key = wide ? '_tiltWide' : '_tilt';
  if (fr[key]) return fr[key];
  if (!fr._info) fastVariants(fr);
  const { W, h } = fr;
  const srcs = [];
  // Keep Pass 1 compact (at most 3 sources = 6 fast B&W PGMs): cleanest blob-filtered lettering first,
  // then up to 2 distinct lettering-density opponent masks (preferring yellow & redFace/red & green).
  const letters = fr._info.layers || [];
  if (letters[0] && maskUsable(letters[0])) srcs.push(letters[0]);
  const opp = opponentMasks(fr);
  const redBest = opp.find((m) => m.channel === 'redFace') || opp.find((m) => m.channel === 'red');
  const yelBest = opp.find((m) => m.channel === 'yellow');
  const grnBest = opp.find((m) => m.channel === 'green');
  for (const om of [yelBest, redBest, grnBest]) {
    if (srcs.length >= 3) break;
    if (om && om.inkFrac >= 0.006 && om.inkFrac <= 0.24) srcs.push(om.data);
  }
  if (!srcs.length && fr._lcBright) srcs.push(fr._lcBright);
  const out = [];
  if (!wide) {
    for (const m of srcs) {
      for (const deg of [-18, 18]) { const t2 = turned(m, W, h, deg); if (maskUsable(t2.data)) out.push(pgm(t2.w, t2.h, t2.data)); }
    }
  } else {
    const extraSrcs = [];
    const union = opponentUnion(fr);
    if (union) { const er = erodeInk(union, W, h); if (er) extraSrcs.push(er); }
    if (redBest) { const erR = erodeInk(redBest.data, W, h); if (erR) extraSrcs.push(erR); }
    for (const m of extraSrcs) {
      for (const deg of [-18, 18]) { const t2 = turned(m, W, h, deg); if (maskUsable(t2.data)) out.push(pgm(t2.w, t2.h, t2.data)); }
    }
    for (const m of srcs.slice(0, 2)) {
      for (const deg of [-26, 26]) { const t2 = turned(m, W, h, deg); if (maskUsable(t2.data)) out.push(pgm(t2.w, t2.h, t2.data)); }
      for (const sl of [-0.28, 0.28]) { const s2 = shearedY(m, W, h, sl); if (maskUsable(s2.data)) out.push(pgm(s2.w, s2.h, s2.data)); }
    }
  }
  fr[key] = out;
  return out;
}
// Stage 2 (extra): heavier versions computed lazily from the same decoded frame only when stage 1 didn't match.
function extraVariants(fr) {
  if (!fr) return [];
  if (fr._extra) return fr._extra;
  if (!fr._info) fastVariants(fr);
  const { W, h, plane, r, g, b, y } = fr;
  const { layers: letters } = fr._info;
  const out = [];
  const pushMask = (m, mw, mh) => { if (m && maskUsable(m)) out.push(pgm(mw || W, mh || h, m)); };
  // First, the lettering (and the strongest colour of lettering, when it stands out from the rest) set again in tidy rows:
  // bouncing cartoon letters ("SHELL SHOCKED") read only that way, and once read, the rest of this frame's versions aren't.
  const opp0 = opponentMasks(fr).find((m) => m.inkFrac <= 0.3);
  for (const m of [letters[0], opp0 && opp0.data]) {
    const t2 = m && retyped(m, W, h);
    if (t2) out.push(pgm(t2.w, t2.h, t2.data));
  }
  // Slanted lettering turned level.
  const flat = letters[0] && levelled(letters[0], W, h);
  pushMask(flat);
  // Both lettering colours together (letters drawn in two shades, like bubbles).
  if (letters[1]) { const both = new Uint8Array(plane); for (let k = 0; k < plane; k++) both[k] = letters[0][k] & letters[1][k]; pushMask(both); }
  pushMask(brightOnly(g, 0.18));
  pushMask(contrastMask(b, g, 0.18, 25));
  for (const om of opponentMasks(fr)) {
    pushMask(om.data);
    // 1px erosion on bright cool/red 3D letter faces separates tightly-kerned shadowed block letters cleanly.
    if (om.channel === 'coolFace' && om.inkFrac >= 0.03) pushMask(erodeInk(om.data, W, h));
  }
  // Local adaptive contrast (bright text over uneven/live-action scenes and glowing/shadowed comic titles).
  const lcRad = Math.max(8, Math.round(W / 32));
  const lcBright = localContrastMask(y, W, h, lcRad, 28, false);
  fr._lcBright = lcBright;
  pushMask(lcBright);
  const white = whiteOnly(r, g, b);
  if (maskUsable(white)) {
    out.push(pgm(W, h, white));
    for (const deg of [5, -5]) { const t2 = W > 640 ? turnedHalf(white, W, h, deg) : turned(white, W, h, deg); out.push(pgm(t2.w, t2.h, t2.data)); }
  }
  pushMask(colourful(r, g, b, 0.2));
  // 5-colour clustering keeps shaded/gradient cartoon letters whole (unlike K=8 which splits them into pieces).
  for (const m of colourLayers(r, g, b, 5)) pushMask(m);
  out.push(pgm(W, h, g));
  pushMask(brightOnly(y, 0.18));
  pushMask(brightOnly(r, 0.18));
  fr._extra = out;
  return out;
}
/**
 * Versions of one frame for the text reader, most useful first. full: also the slower ones
 * (used only on the few frames most likely to be the title card).
 */
// Frames are read at 480 pixels wide by default: lettering that fills the screen reads much better
// at that size than at full size (and four times faster).
async function frameVariants(file, t, full, width) {
  const fr = await decodeFrame(file, t, width);
  if (!fr) return [];
  const fast = fastVariants(fr);
  if (!full) return fast;
  const out = fast.concat(extraVariants(fr));
  out.lettering = fast.lettering;
  out.preview = fr.preview;
  return out;
}
// A small colour copy of the frame (RGBA, 1/5 size), so the window can show what's being read. Kept in memory only.
function preview(W, h, r, g, b) {
  const f = Math.max(1, Math.round(W / 192)), pw = Math.floor(W / f), ph = Math.floor(h / f);
  const data = new Uint8Array(pw * ph * 4);
  for (let yy = 0; yy < ph; yy++) {
    for (let xx = 0; xx < pw; xx++) {
      // average a 2×2 patch from the middle of each 5×5 block: cheap, and smoother than picking one pixel
      const k0 = (yy * f + 2) * W + xx * f + 2, k1 = k0 + 1, k2 = k0 + W, k3 = k2 + 1, o = (yy * pw + xx) * 4;
      data[o] = (r[k0] + r[k1] + r[k2] + r[k3]) >> 2;
      data[o + 1] = (g[k0] + g[k1] + g[k2] + g[k3]) >> 2;
      data[o + 2] = (b[k0] + b[k1] + b[k2] + b[k3]) >> 2;
      data[o + 3] = 255;
    }
  }
  return { w: pw, h: ph, data };
}

// Reading text is most of a scan's time, and one reader uses one processor core. Several readers
// work side by side (one per spare core, at most 6), each on its own picture.
// One text reader per spare processor core, up to 6, but never more than free memory comfortably holds
// (each reader keeps its own copy of the OCR engine, roughly 100-150 MB): a busy 8 GB laptop gets fewer
// readers instead of being pushed into swapping.
const OCR_READER_MB = 160;
// (At most 10: a likely frame is 40-odd readings at once, and a 12-thread processor read one in 1.2 s with 6, less with 10.)
const OCR_READERS = Number(process.env.SHELF_OCR_READERS) || Math.max(1, Math.min(10, (os.cpus() || []).length - 2 || 1,
  Math.floor((os.freemem() / 1048576 - 1024) / OCR_READER_MB)));
let readers = [];      // [{ worker: Promise, psm, busy }]
const waiting = [];    // callers waiting for a free reader
function newReader() {
  const { createWorker } = require('tesseract.js');
  const eng = require('@tesseract.js-data/eng');
  const tessDir = path.dirname(require.resolve('tesseract.js/package.json'));
  const r = { psm: '11', busy: false };
  r.worker = createWorker('eng', 1, {
    langPath: unpacked(eng.langPath),          // bundled data: never fetched from the internet
    gzip: true,
    cacheMethod: 'none',                       // don't write a copy anywhere
    workerPath: unpacked(path.join(tessDir, 'src', 'worker-script', 'node', 'index.js')),
    logger: () => {}
  }).then(async (w) => {
    await w.setParameters({ tessedit_pageseg_mode: '11', user_defined_dpi: '150' }); // sparse text; skip DPI estimation
    return w;
  });
  r.worker.catch(() => { readers = readers.filter((x) => x !== r); });
  return r;
}
// Starting the readers takes about half a second, so after a batch they stay ready for a minute
// in case you read more title cards; then they're stopped. (Quitting or erasing stops them at once.)
const OCR_IDLE_MS = 60000;
let idleTimer = null;
function stopOcrSoon(ms) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { idleTimer = null; stopOcr(); }, ms == null ? OCR_IDLE_MS : ms);
  if (idleTimer.unref) idleTimer.unref(); // never what keeps the app (or a test) running
}
// A free reader (preferring one already set to the requested psm, to avoid setParameters churn), or wait for one.
function takeReader(psm) {
  clearTimeout(idleTimer); idleTimer = null; // in use again: keep them
  const free = readers.find((r) => !r.busy && r.psm === psm) || readers.find((r) => !r.busy);
  if (free) { free.busy = true; return Promise.resolve(free); }
  if (readers.length < OCR_READERS) { const r = newReader(); r.busy = true; readers.push(r); return Promise.resolve(r); }
  return new Promise((resolve) => waiting.push({ resolve, psm }));
}
function giveBack(r) {
  if (!readers.includes(r)) return; // stopped meanwhile
  if (waiting.length) {
    const idx = waiting.findIndex((w) => w.psm === r.psm);
    const next = waiting.splice(idx >= 0 ? idx : 0, 1)[0];
    next.resolve(r);
  } else r.busy = false;
}
async function stopOcr() {
  clearTimeout(idleTimer); idleTimer = null;
  const old = readers; readers = [];
  // Readings still waiting for a reader are turned away (none starts a new reader after this).
  waiting.splice(0).forEach((next) => next.resolve(null));
  for (const r of old) { try { (await r.worker).terminate(); } catch (e) { /* ignore */ } }
}
async function stopReader(r) {
  const was = readers.includes(r);
  readers = readers.filter((x) => x !== r);
  try { (await r.worker).terminate(); } catch (e) { /* ignore */ }
  if (!was) return; // all of them were stopped meanwhile: no new one
  const next = waiting.shift();
  if (next) takeReader(next.psm).then(next.resolve);
}

// psm '11' looks for words anywhere (most title cards); '6' reads the picture as one block of text,
// which suits big lettering that fills the screen.
// job (optional): { off }, set once its readings aren't needed any more: one still waiting for a reader then isn't read.
async function readText(png, psm, job) {
  psm = psm || '11';
  if (job && job.off) return '';
  const r = await takeReader(psm);
  if (!r) throw new Error('The text reader was stopped');
  if (job && job.off) { giveBack(r); return ''; }
  let timer;
  try {
    const w = await r.worker;
    if (psm !== r.psm) { await w.setParameters({ tessedit_pageseg_mode: psm }); r.psm = psm; }
    // The reader's second look at every line as light-on-dark costs about a third of its time, and only helps a picture
    // with shades in it: most versions read are already black lettering on white.
    const invert = onlyBlackAndWhite(png) ? '0' : '1';
    if (invert !== r.invert) { await w.setParameters({ tessedit_do_invert: invert }); r.invert = invert; }
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The text reader stopped responding')), 20000); });
    const { data } = await Promise.race([w.recognize(png), timeout]);
    clearTimeout(timer);
    giveBack(r);
    return String(data.text || '').replace(/\s+/g, ' ').trim();
  } catch (e) {
    clearTimeout(timer);
    await stopReader(r); // a fresh one next time
    throw e;
  }
}
// Several pictures read side by side; the texts come back in the same order.
function readMany(pngs, psm, job) { return Promise.all(pngs.map((img) => readText(img, psm, job))); }
// Read pictures side by side, judging results in deterministic order as each finishes and cancelling
// queued readings the instant `onEach` returns true.
async function readManyEarly(pngs, psm, job, onEach) {
  if (!pngs || !pngs.length) return [];
  const results = new Array(pngs.length);
  const done = new Array(pngs.length).fill(false);
  let next = 0, finished = false, resolveAll;
  const p = new Promise((r) => { resolveAll = r; });
  const advance = () => {
    while (next < pngs.length && done[next]) {
      const idx = next++;
      if (!finished && onEach && onEach(results[idx], idx) === true) {
        finished = true;
        if (job) job.off = true;
        resolveAll();
        return;
      }
    }
    if (next >= pngs.length && !finished) { finished = true; resolveAll(); }
  };
  pngs.forEach((img, idx) => {
    readText(img, psm, job).then((text) => { results[idx] = text; done[idx] = true; advance(); },
      () => { results[idx] = ''; done[idx] = true; advance(); });
  });
  await p;
  return results.slice(0, next);
}

// Leftovers from a scan that was interrupted (e.g. the computer shut down): remove them.
async function cleanStale() {
  try {
    const now = Date.now();
    for (const n of await fsp.readdir(os.tmpdir())) {
      if (!n.startsWith('shelf-scan-')) continue;
      const full = path.join(os.tmpdir(), n);
      const st = await fsp.stat(full).catch(() => null);
      if (st && now - st.mtimeMs > 10 * 60 * 1000) await fsp.rm(full, { recursive: true, force: true }).catch(() => {});
    }
  } catch (e) { /* ignore */ }
}

/**
 * Where to look: around where each cartoon in the video probably starts.
 * secs: running time (or null). Returns [{ from, len, likely }] — `likely` is where its
 * title card most often is (after the theme song for the first cartoon), tried first.
 */
// An episode's running time (seconds) from its listed length (minutes). Lists often give the TV slot instead: TVmaze
// has every 11-minute Phineas and Ferb cartoon at 15 minutes, and half-hour shows at 30. A whole quarter-hour is taken
// as about three quarters of it (11 of 15, 22 of 30, 44 of 60); other lengths as they are.
function runSecs(mins) { return (mins % 15 === 0 ? mins * 0.75 : mins) * 60; }
/**
 * A show's usual moment for something (where its first title card is, how long after a fade its cards come): the
 * commonest of the last dozen noted (moments within tol of each other count as one; the latest on a tie), or null.
 * (Not the middle of the last few: SpongeBob's specials, whose cards come after a long opening (Pest of the West at 73 s,
 * Atlantis SquarePantis at 200 s), pulled its usual 45 s to 56 s, where nothing is.)
 */
function usualMoment(a, tol) {
  const all = usualMoments(a, tol);
  return all.length ? all[0] : null;
}
// ...and every such moment, commonest first (SpongeBob's sixth season: 46 s in most videos, 87 s after House Fancy's longer
// opening; with only the one, a video read after House Fancy looked near 87 s alone and missed Spongicus at 46 s).
function usualMoments(a, tol) {
  const groups = [];
  (a || []).slice(-12).forEach((v, k) => {
    const g = groups.find((x) => Math.abs(x.mid - v) <= tol);
    if (g) { g.vs.push(v); g.k = k; g.mid = g.vs.slice().sort((x, y) => x - y)[g.vs.length >> 1]; } else groups.push({ vs: [v], k, mid: v });
  });
  groups.sort((x, y) => y.vs.length - x.vs.length || y.k - x.k);
  return groups.map((g) => g.mid);
}
// How many episodes a video of secs holds, by the show's usual episode length in minutes (0: not known).
// Supports multi-episode compilations / marathon rips up to 12 episodes.
function partsIn(secs, usualMins) {
  if (!secs || !usualMins) return 0;
  return Math.max(1, Math.min(12, Math.round(secs / runSecs(usualMins))));
}

function windowsFor(secs, maxParts) {
  const d = secs || 1320;
  // maxParts: how many episodes the video holds, worked out from the show's episode length (1 for a show whose
  // episodes are as long as the video; 3 for 7-minute shorts in a half-hour; up to 12 for compilations). 0 when that
  // isn't known: then one cartoon per 11 minutes.
  const parts = maxParts ? Math.min(maxParts, 12) : Math.max(1, Math.min(12, Math.round(d / 660)));
  const span = d / parts;
  const out = [];
  for (let i = 0; i < parts; i++) {
    const start = span * i;
    const pre = parts >= 3 ? Math.min(150, Math.round(span * 0.25)) : 150;
    const winLen = parts >= 3 ? Math.min(300, Math.round(span * 0.55)) : 300;
    out.push(i === 0
      ? { from: 0, len: Math.min(240, d), likely: Math.min(50, d / 4) }
      : { from: Math.max(0, start - pre), len: Math.min(winLen, d - Math.max(0, start - pre)), likely: start + 10 });
  }
  return out;
}

// Black fades most likely to be the gap between cartoons: longer ones first (a real gap is a second or
// more; a scene cut is a flicker), then the ones nearest to where a card is expected.
function fadeOrder(blacks, likely) {
  return (blacks || []).filter((b) => b.b - b.a >= 0.4)
    .map((b) => ({ b, score: -Math.min(b.b - b.a, 2) + Math.abs(b.b - likely) / 120 }))
    .sort((x, y) => x.score - y.score).map((x) => x.b);
}
// Words from a show's opening credits (including common OCR slips like "Srory By", "writtan by", "diractors").
const CREDITS = /\b(?:s[tr][o0er]r[a-z]*\s*b[yv]|brery\s*b[yv]|st[o0]r?y?\s*b[o0]ard|writt[aeo]n\s*b[yv]|written|teleplay\s*b[yv]|creat[a-z]*\s*b[yv]|direct[a-z]*\s*b[yv]|dir[aeo]ct[ao]rs?\b|music\s*b[yv]|produc[a-z]*\s*b[yv]|developed\s*b[yv]|art\s+direct|director|animation|supervising|producer|creative|starring\s+in)\b/i;
// Credits that commonly appear just BEFORE the title card (e.g. "CREATED BY ...", "STARRING IN").
const PRE_CREDITS = /\b(?:creat[a-z]*\s*b[yv]|starring\s+in|executive\s+produc)/i;

// Fast native blackdetect on a tight local window (catches short 0.06–0.4 s black flashes between episodes or
// between a title card and its opening credits that fall between stills()'s 2 fps samples).
function fineBlacks(file, from, len) {
  return new Promise((resolve) => {
    const args = ['-hide_banner', '-loglevel', 'info', '-nostdin', '-copyts', ...protocolArgs(file),
      '-ss', String(Math.max(0, from)), '-t', String(Math.max(1, len)), '-i', file,
      '-vf', 'blackdetect=d=0.06:pix_th=0.12', '-an', '-sn', '-dn', '-f', 'null', '-'];
    let err = '', child;
    try { child = spawn(ffmpegPath(), args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { return resolve([]); }
    const timer = setTimeout(() => { try { child.kill(); } catch (e) {} resolve([]); }, 30000);
    child.stderr.on('data', (d) => { if (err.length < 2e5) err += d; });
    child.on('error', () => { clearTimeout(timer); resolve([]); });
    child.on('close', () => {
      clearTimeout(timer);
      const out = [];
      for (const m of err.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)) out.push({ a: +m[1], b: +m[2] });
      resolve(out);
    });
  });
}

// Every part's thumbnails are made at once (each on its own core), so the later parts are
// usually ready by the time the first part's cards have been read.
function prepareStills(file, secs, maxParts) {
  const all = windowsFor(secs, maxParts).map((w) => stills(file, w.from, w.len));
  all.forEach((pr) => pr.catch(() => {})); // a part never reached (stopped) mustn't complain
  return all;
}

/**
 * Read the title cards of one video.
 * opts.isMatch(texts) → true once the readings match a known title (Shelf then stops for that part).
 * opts.cardAt / cardAfterBlack / cardAfterQuiet (one or a few, commonest first) / cardQuietLen: what was learned about
 * this show's cards in its other videos; opts.quick: false to skip the quick look (see below).
 * Returns { texts: [{ part, t, texts }], frames, parts, quickTried, quickHits }.
 */
// Frames still being taken from the video when the scan ends (made ahead, or a likely frame's later looks, no longer
// needed) are waited for: until then the video tool has the file open, and Rename Now straight after could fail.
async function scanFile(file, secs, opts) {
  const live = new Set();
  try { return await scanFileNow(file, secs, opts, live); } finally { await Promise.allSettled([...live]); }
}
async function scanFileNow(file, secs, opts, live) {
  const taking = (p) => { live.add(p); p.then(() => live.delete(p), () => live.delete(p)); return p; };
  opts = opts || {};
  await cleanStale();
  const texts = [];
  let frames = 0;
  // The part being read: its still moments (null until made), and its black fades and silences (to note how long
  // after one a card came).
  let runs = null, curBlacks = [], curQuiet = [];
  const wins = windowsFor(secs, opts.maxParts);
  let parts = wins.length; // fewer when the first card names an episode that fills the video
  // How far along this video is, 0..1 (each cartoon's part is an equal share).
  const report = (part, frac) => { if (opts.onProgress) opts.onProgress(Math.min(1, (part + frac) / wins.length)); };
  // The quick look (opts.quick, on unless the show's gaps never led to a card): a moment after the silent gaps, before
  // any thumbnails. Once this show's card timing is known, the quick look usually finds the card, so a part's
  // thumbnails are only made if it doesn't; until then they're made meanwhile, as before.
  const quick = opts.quick !== false;
  const afterQuiet = [].concat(opts.cardAfterQuiet == null ? [] : opts.cardAfterQuiet);
  const quietAll = quick ? wins.map((w) => quietGaps(file, w.from, w.len)) : [];
  let quickTried = 0, quickHits = 0;
  const cardHits = []; // every title card found: { t, hit }
  const heardAt = new Map(); // later cartoons heard clearly whose start was found: part → where it starts
  const creditsLooked = new Set(); // parts whose credits were stepped back from (see readFrameNow)
  // Only make full-window thumbnails lazily when quick look (or learned cardAt) misses, unless already made ahead.
  const allStills = opts.stills || (quick || opts.cardAt != null ? [] : prepareStills(file, secs, opts.maxParts));
  const stillsFor = (i) => allStills[i] || (allStills[i] = stills(file, wins[i].from, wins[i].len));
  // One still moment, read for part i. likely: one of the few likeliest (or straight after a black moment),
  // which get every version of the picture; the rest only the quick ones. strict: the title must also be
  // named by one reading on its own (not only by many noisy readings pooled); 2: by two readings on their own (of
  // all the versions read side by side). → the match, or null.
  // (A frame that can't be read — a moment the video tool can't seek to, say — is passed over: one bad frame never
  // costs the whole video what was already read in it.)
  // The next frame to be read is taken from the video (and its versions made) while this one is being read: that is mostly
  // the video tool and this process, reading mostly the text readers, so the two overlap. (A frame made ahead and then not
  // read, its part's card found first, is let go.)
  // Its first versions are read ahead too: most frames get only the four quick ones, which left most of the text readers
  // idle. (Judged only when its turn comes, in the same order as ever, so the answer is the same.)
  const ahead = new Map(); // "t|read" → { frame, reads, job }
  const dropAhead = () => { for (const a of ahead.values()) a.job.off = true; ahead.clear(); };
  const frameAt = (t, readFast) => {
    const k = t + '|' + !!readFast, a = ahead.get(k);
    if (a) { ahead.delete(k); return a; }
    // Also reuse a decoded frame even if readFast differs.
    const k2 = t + '|' + !readFast, a2 = ahead.get(k2);
    if (a2) { ahead.delete(k2); return a2; }
    return { frame: taking(decodeFrame(file, t)), reads: null };
  };
  // The next few frames made ahead (each a run and whether only its quick versions will be read): any made before and
  // not among them is let go.
  // (Not for a video read from the Plex server: there each frame is fetched over the connection, and one fetched
  // for nothing costs more than the overlap saves.)
  const remote = /^https?:\/\//i.test(String(file));
  const makeAhead = (list) => {
    list = remote ? [] : list.filter((x) => x && x.run && x.run.t != null);
    const keys = new Set(list.map((x) => x.run.t + '|' + !!x.readFast));
    for (const [k, a] of ahead) if (!keys.has(k)) { a.job.off = true; ahead.delete(k); }
    for (const { run, readFast } of list) {
      const k = run.t + '|' + !!readFast;
      if (ahead.has(k)) continue;
      const job = { off: false }, frame = taking(decodeFrame(file, run.t));
      // Only pre-read OCR for non-likely (4-variant) frames so we don't starve the current frame's readers.
      const reads = readFast ? frame.then((fr) => (fr && !job.off ? readMany(fastVariants(fr), '11', job) : [])) : null;
      frame.catch(() => {}); if (reads) reads.catch(() => {});
      ahead.set(k, { frame, reads, job });
    }
  };
  const AHEAD = 3;
  const readFrame = (run, i, likely, strict) => (run ? readFrameNow(run, i, likely, strict) : Promise.resolve(null)).catch(() => null);
  const readFrameNow = async (run, i, likely, strict) => {
    frames++;
    const read = [];
    const pre = run.frame ? { frame: Promise.resolve(run.frame), reads: null } : frameAt(run.t, !likely);
    const fr = await pre.frame;
    if (!fr) return null;
    const fast = fastVariants(fr);
    if (opts.onPeek && fr.preview) opts.onPeek({ part: i, t: run.t, image: fr.preview });
    let hit = null, confirmed = false;
    const after = [];
    const needSelf = strict === 2 ? 2 : strict ? 1 : 0;
    const hasReadableText = (s) => {
      const t = String(s || '');
      if (t.replace(/[^A-Za-z]/g, '').length >= 3) return true;
      return /^\s*[A-Za-z0-9]{2,3}\s*$/.test(t);
    };
    const names = (x, target) => {
      const m = hasReadableText(x) && opts.isMatch([x], i);
      return !!m && (!target.entry || m.entry === target.entry);
    };
    const isConfirmed = (h) => !needSelf || read.concat(strict === 2 ? after : []).filter((x) => names(x, h)).length >= needSelf;
    const seenRaw = new Set();
    const acceptText = (text) => {
      const s = String(text || '').slice(0, 300);
      const readable = hasReadableText(s);
      if (hit && strict === 2) {
        if (readable) after.push(s);
        if (isConfirmed(hit)) { confirmed = true; return true; }
        return false;
      }
      if (!readable) return false;
      read.push(s);
      // Skip re-running matchCardText only on 3rd+ exact identical string (1st and 2nd identical readings can still
      // raise homeCount from 1→2 for single-word titles like "13" or "Pickles").
      const dupKey = s.toLowerCase();
      const seenBefore = seenRaw.has(dupKey) ? (seenRaw.has(dupKey + '\0') ? 2 : 1) : 0;
      seenRaw.add(seenBefore ? dupKey + '\0' : dupKey);
      // (A title none of whose words was read cleanly, only pieced together from a jumble, isn't the end of the frame,
      // likely or not: "SKRAB| BLOND" in S06E01 was taken for season 3's "Krabby Land" after two quick versions, where
      // all of them read "KRABBY ROAD".)
      if (seenBefore < 2 && (!hit || !(hit.words > 0)) && opts.isMatch && read.length) {
        const m = opts.isMatch(read, i);
        if (m && (!run.minScore || m.score >= run.minScore)) {
          hit = m;
          if (isConfirmed(hit) && hit.words > 0) { confirmed = true; return true; }
        }
      }
      return false;
    };
    const tryList = async (list, psm, job) => {
      if (confirmed || !list || !list.length) return;
      await readManyEarly(list, psm || '11', job, (text) => acceptText(text));
    };
    const tryResolved = async (promise) => {
      if (confirmed || !promise) return;
      const got = await promise;
      for (let j = 0; j < got.length; j++) {
        if (acceptText(got[j])) break;
      }
    };
    // Wave 1: fast 3-4 variants only (skipped if caller already ran them, e.g. sweep's 2nd pass).
    // On most title cards this hits immediately and skips all heavy variants and extra ffmpeg spawns.
    const job1 = { off: false };
    if (run.preRead) {
      for (let j = 0; j < run.preRead.length; j++) if (acceptText(run.preRead[j])) break;
    } else if (pre.reads) await tryResolved(pre.reads);
    else await tryList(fast, '11', job1);
    job1.off = true;
    // Wave 2 (likely frames only, if Wave 1 didn't confirm):
    // First read this frame's extra variants (saturating all readers cleanly and cancelling the instant a match hits).
    // Only if that still misses, run lettering block (psm 6), 960px wide, and end-of-still in parallel (skipping
    // end-of-still when its pixels are practically identical to the middle frame already read).
    if (!confirmed && (likely || hit) && !(opts.cancelled && opts.cancelled())) {
      const job2 = { off: false };
      const extra = extraVariants(fr);
      await tryList(extra, '11', job2);
      job2.off = true;
      // Wave 2.5: if upright variants missed (and didn't already get a clear >= 0.85 read that tilting would distort),
      // try bilinear tilt (±18°) on high-probability card slots (chapter starts, post-fade, top 2 stills, or Deep Scan)
      // when Wave 1+2 actually saw text on screen. Saves 6–12 wasted rotated OCRs on ordinary cartoon freeze frames!
      const allowTilt = !!(run.fromChapter || run.rightAfterBlack || run.topStill || opts.deep);
      if (!confirmed && allowTilt && read.length > 0 && !(hit && hit.score >= 0.85) && !(opts.cancelled && opts.cancelled())) {
        const preTiltLen = read.length, preTiltHit = hit;
        const jobT = { off: false };
        await tryList(tiltVariants(fr, false), '11', jobT);
        // Circular/arched text unwrap (2 PGMs, ~50 ms): reads curved title cards around crests/emblems/rings
        // when upright & tilted passes missed on a top card slot.
        if (!confirmed && !(hit && hit.score >= 0.85) && !(opts.cancelled && opts.cancelled())) {
          await tryList(polarVariants(fr), '11', jobT);
        }
        jobT.off = true;
        // If tilted/polar warping didn't find a title match, discard its warped readings so distorted
        // non-title artwork (e.g. a circular character eye) can't pool hallucinated words with later frames.
        if (!confirmed && hit === preTiltHit) read.length = preTiltLen;
      }
      // Only spend 960px decode, psm 6, end-of-still, and steep tilt if Wave 1+2+tilt actually saw readable text
      // (or on a multi-second still that could still fade in later): skips wasted ffmpeg/OCR on blank action frames.
      const sawAnyText = read.length > 0 || run.secs >= 1.5;
      if (!confirmed && sawAnyText && !(opts.cancelled && opts.cancelled())) {
        const job3 = { off: false };
        const soon = (p) => { p.catch(() => {}); return p; };
        const blockList = (fast.lettering ? [fast.lettering] : []).concat(allowTilt ? opponentMasks(fr).slice(0, 1).map((om) => pgm(fr.W, fr.h, om.data)) : []);
        const blockP = blockList.length ? soon(readMany(blockList, '6', job3)) : null;
        // Skip 960px extra ffmpeg decode on blind sweep upgrades (run.onlyHit): 480px extraVariants + psm 6 already ran.
        // (A video on the Plex server: the wider frame and the end of the still are fetched only when their turn comes, each
        // over the connection, and not at all once the card is read.)
        const now = (mk) => (mk && !remote ? mk() : mk);
        const wideP = now(!run.onlyHit && read.length > 0 ? () => soon(taking(decodeFrame(file, run.t, 960)).then((wfr) => {
          if (!wfr || job3.off) return [];
          const wImgs = fastVariants(wfr).slice();
          // Include eroded 960px opponent masks on chapter starts / Deep Scan for dense 3D-outlined comic cards.
          if (run.fromChapter || opts.deep) {
            for (const om of opponentMasks(wfr).slice(0, 2)) {
              const er = erodeInk(om.data, wfr.W, wfr.h);
              if (er) wImgs.push(pgm(wfr.W, wfr.h, er));
            }
          }
          return readMany(wImgs, '11', job3);
        })) : null);
        const endP = now(run.secs >= 1.5 ? () => soon(taking(decodeFrame(file, run.start + run.secs - 0.4)).then((efr) => {
          if (!efr || job3.off || frameDiff(fr, efr) < 2.5) return [];
          return readMany(fastVariants(efr).concat(extraVariants(efr)), '11', job3);
        })) : null);
        const got = (p) => (typeof p === 'function' ? p() : p);
        if (!confirmed && blockP) await tryResolved(blockP);
        if (!confirmed && wideP) await tryResolved(got(wideP));
        if (!confirmed && endP) await tryResolved(got(endP));
        job3.off = true;
      }
      // Steep tilt (±26°) & comic-book shear (±0.28) only on chapter-start cards or Deep Scan when words were seen.
      if (!confirmed && (run.fromChapter || opts.deep) && !(hit && hit.score >= 0.85) && (opts.deep || read.some(hasRealWords)) && !(opts.cancelled && opts.cancelled())) {
        const preWideLen = read.length, preWideHit = hit;
        const jobW = { off: false };
        await tryList(tiltVariants(fr, true), '11', jobW);
        jobW.off = true;
        if (!confirmed && hit === preWideHit) read.length = preWideLen;
      }
    }
    // A show's opening credits come right around its title card (usually immediately after, or "Created By" right before).
    // When credits are read on any frame (likely or tail), step away from the credits to find the card even if it sits over
    // a moving background or outside the initial likely zone. Once per part.
    const creditText = read.join(' ');
    if (!hit && (run.start != null || run.t != null) && !creditsLooked.has(i) && CREDITS.test(creditText)) {
      creditsLooked.add(i);
      const tryCreditAt = async (tt) => {
        const cfr = await taking(decodeFrame(file, tt)).catch(() => null);
        if (!cfr) return 'none';
        const cfast = fastVariants(cfr);
        const cquick = await readMany(cfast, '11');
        if (CREDITS.test(cquick.join(' '))) return 'credit';
        // Evaluate each stepped frame with a fresh reading buffer so the previous frame's credits jumble
        // never pollutes the title card's own readings.
        const cRead = [];
        let cHit = null, cConf = false;
        const cAccept = (text) => {
          const s = String(text || '').slice(0, 300);
          if (!hasReadableText(s)) return false;
          cRead.push(s);
          if ((!cHit || !(cHit.words > 0)) && opts.isMatch) {
            const m = opts.isMatch(cRead, i);
            if (m && (!run.minScore || m.score >= run.minScore)) {
              cHit = m;
              if ((!needSelf || cRead.filter((x) => names(x, cHit)).length >= needSelf) && cHit.words > 0) { cConf = true; return true; }
            }
          }
          return false;
        };
        const cjob = { off: false };
        for (const text of cquick) if (cAccept(text)) break;
        if (!cConf) await readManyEarly(extraVariants(cfr), '11', cjob, cAccept);
        if (!cConf) await readManyEarly(tiltVariants(cfr, false), '11', cjob, cAccept);
        cjob.off = true;
        if (cHit) {
          hit = cHit; confirmed = cConf;
          read.length = 0; read.push(...cRead);
          run.t = tt;
        }
        return cHit ? 'hit' : 'miss';
      };
      let misses = 0;
      // For a still moment, step back from its start; for a probe (secs === 0), run.start is the earlier black/quiet gap,
      // so step back from run.t itself to avoid jumping over a card sitting between the gap and the credits.
      const base = run.secs ? run.start : run.t;
      for (let n = 0, t = base - 1; n < 12 && t > 0 && !hit; n++, t -= 1.2) {
        if (opts.cancelled && opts.cancelled()) break;
        const st = await tryCreditAt(t);
        if (st === 'hit' || (st === 'miss' && ++misses >= 2)) break;
      }
      // "CREATED BY ..." / "STARRING IN" often appears 1.5–4.5 s BEFORE the title card: step forward if step-back missed.
      if (!hit && PRE_CREDITS.test(creditText)) {
        const fwdBase = run.secs ? run.start + run.secs : run.t;
        for (const dt of [1.5, 3.0, 4.5]) {
          const t = fwdBase + dt;
          if ((opts.cancelled && opts.cancelled()) || (secs && t >= secs - 2)) break;
          const st = await tryCreditAt(t);
          if (st === 'hit') break;
        }
      }
    }
    if (hit && strict && !isConfirmed(hit)) { hit = null; run.unsure = true; }
    // A title that's the start of a longer one ("Unfair Science Fair" / "...Redux (Another Story)"): the rest may not have
    // been read yet. A second look a moment later settles it (the longer one if its own words show up then).
    if (hit && hit.longer && !(opts.cancelled && opts.cancelled())) {
      for (const d of [1.5, 3]) {
        const more = (await readMany(await frameVariants(file, run.t + d, false).catch(() => [])).catch(() => []))
          .filter(hasReadableText).map((x) => x.slice(0, 300));
        const m2 = more.length && opts.isMatch(read.concat(more), i);
        if (m2 && m2.entry === hit.longer) { hit = m2; read.push(...more); break; }
      }
    }
    // (Not the readings of a title turned down here: the window judges the readings again, more loosely, and would
    // bring it back.)
    // In a sweep's Wave 1 (likely=false), a zero-word fuzzy match (e.g. "SKRAB| BLOND" -> "Krabby Land" on the
    // "Krabby Road" card) is held back so sweep upgrades the frame with extraVariants before committing.
    if (hit && run.deferWeak && !(hit.words > 0)) { run.weakHit = hit; run.read = read; return null; }
    // Still no word of that title read on its own, every version of the picture tried, and only loosely like it: not a card to stop the search
    // at (S06E13's "A Life in a Day", pieced together from a jumble 40 seconds after "The Card"). Its readings are kept:
    // the window judges them again with the rest.
    if (hit && !(hit.words > 0) && !confirmed && !(hit.score >= 0.75)) hit = null;
    // In a blind 66-frame sweep, a zero-word fuzzy match under CLEAR_READ (e.g. "ORDER HERE" -> "For Here or to Go"
    // at 0.78) is almost always background signage; require either a matched word or a clear letter-for-letter read.
    if (hit && run.minScore && (!(hit.score >= run.minScore) || (!(hit.words > 0) && hit.score < 0.85))) hit = null;
    run.read = read;
    if (read.length && !run.unsure && (!run.onlyHit || hit)) texts.push({ part: i, t: Math.round(run.t * 10) / 10, start: Math.round(run.start * 10) / 10, secs: run.secs, texts: read });
    if (opts.onFrame) opts.onFrame();
    if (hit) cardHits.push({ part: i, t: run.t, hit });
    if (hit && opts.onFound) {
      // How long after the fade to black (and the silence) before it the card was (shows put their cards at the same
      // place each time), and how long that silence was. (Found before the thumbnails were made: the silence stands
      // in for the fade, which it matched within 0.2 s on every card measured.)
      const hush = gapBefore(curQuiet, run.t), fade = runs ? gapBefore(curBlacks, run.t) : hush;
      opts.onFound({ part: i, t: run.t, hit, afterBlack: fade ? fade.after : null, afterQuiet: hush ? hush.after : null, quietLen: hush ? hush.len : null });
    }
    return hit;
  };
  // A card that isn't a still moment and has no fade before it ("The Donut of Shame": two seconds, lightning flashing
  // behind it, its credits over moving water) is never among the moments read. When where it should be is known (the
  // cartoon before it, its card read, ends there by the list's length), read a frame a second around there, nearest
  // first, until a title is read clearly on its own. (A frame that names nothing is let go: only a found card is kept,
  // so the many frames read can't add rough readings for the window to misjudge.)
  const isDarkFrame = (fr) => {
    if (!fr || !fr.y) return false;
    const y = fr.y; let m = 0, cnt = 0;
    for (let k = 0; k < y.length; k += 64) { m += y[k]; cnt++; }
    m /= cnt || 1;
    if (m >= 18) return false;
    let v = 0; for (let k = 0; k < y.length; k += 64) v += (y[k] - m) * (y[k] - m);
    return Math.sqrt(v / (cnt || 1)) < 14;
  };
  const swept = []; // timestamps already swept in this scan (so minutesOf never re-sweeps the same spot)
  const hasRealWords = (x) => {
    const ws = (String(x || '').match(/[A-Za-z]{3,}/g) || []).filter((w) => !/(.)\1\1/i.test(w));
    return ws.length >= 2 && (ws.some((w) => w.length >= 4 && /[aeiouy]/i.test(w)) || ws.filter((w) => /[aeiouy]/i.test(w)).length >= 2);
  };
  const sweep = async (i, at) => {
    if (swept.some((x) => Math.abs(x - at) <= 25)) return null;
    swept.push(at);
    const from = Math.max(1, Math.floor(at - 45)), to = Math.min(Math.floor((secs || 1e9) - 2), Math.ceil(at + 20));
    const ts = [];
    for (let t = from; t <= to; t += 1) ts.push(t);
    ts.sort((a, b) => Math.abs(a - (at - 8)) - Math.abs(b - (at - 8)));
    // Decode the window in one ffmpeg pass (~0.6 s) instead of 65+ separate spawns.
    const batch = ts.length >= 6 ? await taking(decodeRange(file, from, to - from + 1, 480)) : null;
    // Drop dark frames and consecutive pixel-identical frames (still shots repeated across 2-4 s) before sorting
    // nearest-first so we never OCR the exact same static frame multiple times.
    let cands;
    if (batch) {
      const uniq = [];
      let prevFr = null;
      for (let t = from; t <= to; t += 1) {
        const fr = batch[t - from] || null;
        if (fr && isDarkFrame(fr)) { prevFr = null; continue; }
        if (fr && prevFr && frameDiff(prevFr, fr) < 2.5) continue;
        prevFr = fr;
        uniq.push({ t, fr });
      }
      uniq.sort((a, b) => Math.abs(a.t - (at - 8)) - Math.abs(b.t - (at - 8)));
      cands = uniq;
    } else {
      cands = ts.map((t) => ({ t, fr: null }));
    }
    // Read 3 frames at a time in parallel (12 fast OCRs saturating all readers), judging in nearest-first order.
    for (let q = 0; q < cands.length; q += 3) {
      if (opts.cancelled && opts.cancelled()) return null;
      const slice = cands.slice(q, q + 3);
      const runs3 = slice.map((c) => ({ t: c.t, start: c.t, secs: 0, probe: true, onlyHit: true, minScore: 0.75, deferWeak: true, frame: c.fr }));
      const hits3 = await Promise.all(runs3.map((r) => readFrame(r, i, false, true)));
      for (let k = 0; k < slice.length; k++) {
        if (hits3[k]) return { t: slice[k].t, hit: hits3[k] };
      }
      // Words on screen (or a zero-word fuzzy match), but no confirmed word-matched title yet: upgrade matching frames
      // in this slice in parallel (saturating readers) and pick the first hit in nearest-first order.
      const toUp = [];
      for (let k = 0; k < slice.length; k++) {
        if (runs3[k].weakHit || (runs3[k].read || []).some(hasRealWords)) toUp.push(k);
      }
      if (toUp.length && !(opts.cancelled && opts.cancelled())) {
        const upHits = await Promise.all(toUp.map((k) => readFrame(
          { t: slice[k].t, start: slice[k].t, secs: 0, probe: true, onlyHit: true, minScore: 0.75, frame: slice[k].fr, preRead: runs3[k].read },
          i, true, true
        )));
        for (let u = 0; u < toUp.length; u++) {
          if (upHits[u]) return { t: slice[toUp[u]].t, hit: upHits[u] };
        }
      }
    }
    return null;
  };
  // Where the next card should be: after the last card found before `before`, by that episode's length (null: not known).
  const nextCardAt = (before) => {
    if (!opts.minutesOf) return null;
    const prev = cardHits.filter((h) => h.t < before).sort((a, b) => b.t - a.t)[0];
    const m = prev && opts.minutesOf(prev.hit);
    return m > 0 ? prev.t + runSecs(m) : null;
  };
  for (let i = 0; i < wins.length; i++) {
    if (opts.cancelled && opts.cancelled()) break;
    report(i, 0.02);
    // Where this show's first title card was in the videos read before this one (most shows put it in the same
    // place every time).
    const seenAt = i === 0 && opts.cardAt != null && opts.cardAt >= wins[i].from && opts.cardAt <= wins[i].from + wins[i].len ? opts.cardAt : null;
    // Shows with variable cold opens (cards between 2–4 min) don't cluster within ±2 s, so use their learned median zone.
    const winLikely = seenAt != null ? seenAt : (i === 0 && opts.cardLikely != null && opts.cardLikely >= wins[i].from && opts.cardLikely <= wins[i].from + wins[i].len ? opts.cardLikely : wins[i].likely);
    // (And the other places it was, at most two: a look at each too.)
    // (Also where a first card is when nothing has been learned: after one video whose card came late, House Fancy's at 87 s,
    // the next one looked near 87 s alone and missed Penny Foolish at 46 s.)
    const alsoAt = [];
    if (seenAt != null) {
      (opts.cardAtAlso || []).slice(0, 2).concat(i === 0 ? [wins[i].likely] : []).forEach((t) => {
        if (t >= wins[i].from && t <= wins[i].from + wins[i].len && Math.abs(t - seenAt) > 6 && !alsoAt.some((o) => Math.abs(o - t) <= 6)) alsoAt.push(t);
      });
    }
    let k = 0, found = false, foundHit = null, heardEarly = false;
    runs = null; curBlacks = [];
    const tried = []; // moments a moment after a fade already read for this part
    // The quick look: the silent gap likeliest to be the one before this cartoon (a long one, near where its card is
    // expected, as long as this show's were; on Phineas and Ferb and SpongeBob it always was), and only the next 12
    // seconds of video made into thumbnails. Read first: the moment as long after the gap as this show's cards
    // usually came; then its still moments (cards hold still), the likeliest first (near when this show's cards came,
    // and long); then the other moments this show's cards came after a gap, and where the first card was in this
    // show's other videos. A title read at a moment that isn't a still one counts only when two of the frame's
    // versions each name it (a jumble on an ordinary frame once read as "Spa Day"); else the usual search follows.
    // Automatic Deep Scan follow-up on a part where the normal scan already searched and missed: skip repeating the
    // exact same quickLooks/tryRuns/later/sweep pass and go straight to cached stills + multi-size deep OCR.
    const skipNormal = !!(opts.deep && opts.followUp && opts.missedParts && opts.missedParts.has(i));
    curQuiet = !skipNormal && quick ? await quietAll[i] : [];
    // DVD/BluRay chapter markers inside this part's window (skipping t < 5 s file start): most TV DVD/BluRay rips
    // place Chapter 1 right at the title card after the cold open / theme song. Probing it first hits on frame 1!
    const winChaps = (opts.chapters || []).filter((c) => c.start >= Math.max(5, wins[i].from) && c.start <= wins[i].from + wins[i].len - 3);
    if (!skipNormal && ((quick && curQuiet.length) || seenAt != null || winChaps.length)) {
      const near = winLikely, len = opts.cardQuietLen;
      const gap = curQuiet.filter((q) => q.b - q.a >= 0.4 && q.b < wins[i].from + wins[i].len - 2)
        .map((q) => ({ q, score: -Math.min(q.b - q.a, 2) + Math.abs(q.b - near) / 120 + (len ? Math.abs(q.b - q.a - len) : 0) }))
        .sort((x, y) => x.score - y.score).map((x) => x.q)[0];
      const looks = [];
      let soon = null;
      if (gap) {
        soon = await stills(file, gap.b, 12).catch(() => null);
        const dist = (t) => (afterQuiet.length ? Math.min(...afterQuiet.map((d) => Math.abs(t - gap.b - d))) : 0);
        if (afterQuiet.length) looks.push({ t: gap.b + afterQuiet[0], start: gap.b, secs: 0 });
        (soon || []).filter((r) => r.secs >= 1).map((r) => ({ r, score: dist(r.t) / 2 - Math.min(r.secs, 4) }))
          .sort((x, y) => x.score - y.score).slice(0, 2).forEach((x) => looks.push({ t: x.r.t, start: x.r.start, secs: x.r.secs }));
        afterQuiet.slice(1).forEach((d) => looks.push({ t: gap.b + d, start: gap.b, secs: 0 }));
        if (!afterQuiet.length && !looks.length) looks.push({ t: gap.b + 1.2, start: gap.b, secs: 0 });
      }
      // Put chapter-start probes (+1.8 s) right at the front (before full-window thumbnails!).
      if (winChaps.length) {
        const bestChaps = winChaps.slice().sort((a, b) => Math.abs(a.start - near) - Math.abs(b.start - near)).slice(0, 2);
        bestChaps.reverse().forEach((c) => {
          const ct = c.start + 1.8;
          if (!looks.some((l) => Math.abs(l.t - ct) < 1.5)) looks.unshift({ t: ct, start: c.start, secs: 0, fromChapter: true });
        });
      }
      // Where this show's first card usually is, always among the three looks: second, after the look the gap gives (first
      // when no gap was found near it: a silence at the very start of the video was taken, and that look came 4th).
      if (seenAt != null) looks.splice(looks.length && Math.abs(looks[0].t - seenAt) <= 6 ? 1 : 0, 0, { t: seenAt, start: seenAt, secs: 0 });
      // (The other places come right after it, and count beyond the three.)
      const at = looks.findIndex((l) => l.t === seenAt);
      if (alsoAt.length) looks.splice(at + 1, 0, ...alsoAt.map((t) => ({ t, start: t, secs: 0 })));
      // A probe that sits inside one of `soon`'s still moments IS a still moment: keep its still span so it isn't held
      // to non-still strictness (`strict=2`) or discarded before the still moment is read.
      if (soon && soon.length) {
        for (const l of looks) {
          if (l.secs) continue;
          const st = soon.find((r) => r.secs >= 1 && l.t >= r.start - 0.5 && l.t <= r.start + r.secs + 0.5);
          if (st) { l.start = st.start; l.secs = st.secs; }
        }
      }
      const quickLooks = looks.filter((l, j) => !looks.slice(0, j).some((o) => Math.abs(o.t - l.t) < 1)).slice(0, 3 + alsoAt.length + (winChaps.length ? 1 : 0));
      for (const [q, look] of quickLooks.entries()) {
        if (opts.cancelled && opts.cancelled()) break;
        report(i, 0.1);
        quickTried++;
        const run = { t: look.t, start: look.start, secs: look.secs, probe: true, rightAfterBlack: true };
        // Chapter-start probes sit right on a known structural boundary (like a still after a fade): allow normal
        // variant pooling (handling 2-colour titles like yellow+red lines cleanly).
        const reading = readFrame(run, i, true, look.secs || look.fromChapter ? 0 : 2);
        makeAhead(quickLooks.slice(q + 1, q + 1 + AHEAD).map((r) => ({ run: r, readFast: false })));
        const hit = await reading;
        if (hit) { found = true; foundHit = hit; quickHits++; break; }
        // (Read just as the usual search reads it, which so needn't again; but a title read there and not confirmed
        // is judged again the usual way.)
        if (!run.unsure && !look.secs) tried.push(look.t);
      }
    }
    // The very start of the video (its first cartoon): one cut from a longer video, or one that begins with its cartoon,
    // has its card in the first seconds, after the silence there if there is one ("Unfair Science Fair Redux", split off
    // a half-hour, at 6-12 s over a moving shot, while this show's cards were otherwise about a minute in). A few looks,
    // only when the quick look found nothing.
    if (!skipNormal && !found && i === 0 && wins[0].from === 0 && !(opts.cancelled && opts.cancelled())) {
      // (Not the hush the file itself begins with.)
      const q0 = (curQuiet || []).filter((q) => q.a >= 0.5 && q.b <= 20 && q.b - q.a >= 0.3)[0];
      const offs = afterQuiet.length ? [afterQuiet[0], afterQuiet[0] + 2] : [1.2, 3.5];
      const early = (q0 ? offs.map((d) => q0.b + d) : [2, 5, 8])
        .filter((t) => t < (secs || 1e9) - 1 && !tried.some((x) => Math.abs(x - t) < 1));
      for (const t of early) {
        if (opts.cancelled && opts.cancelled()) break;
        const run = { t, start: q0 ? q0.b : 0, secs: 0, probe: true, rightAfterBlack: true };
        const hit = await readFrame(run, i, true, 2);
        if (hit) { found = true; foundHit = hit; break; }
        if (!run.unsure) tried.push(t);
      }
    }
    if (!found) {
      runs = await stillsFor(i);
      curBlacks = runs.blacks || [];
      report(i, 0.2);
      if (!skipNormal) {
      // Most likely spots first; at most 30 still moments per cartoon. Where this show's first title card was in
      // the videos read before this one comes first of all.
      const tryRuns = rankRuns(runs, winLikely, winChaps).slice(0, i ? 45 : 30);
      if (seenAt != null) {
        const near = tryRuns.findIndex((r) => Math.abs(r.t - seenAt) <= 3);
        if (near > 0) tryRuns.unshift(tryRuns.splice(near, 1)[0]);
        // ...and the still moment nearest each other place it was, right after (or a look there, when none is near).
        alsoAt.slice().reverse().forEach((t) => {
          // (The nearest within 8 s: the default spot, 50 s, is a guess; SpongeBob's cards are at 46 s.)
          let n2 = -1;
          tryRuns.forEach((r, j) => { if (j > 0 && Math.abs(r.t - t) <= 8 && (n2 < 0 || Math.abs(r.t - t) < Math.abs(tryRuns[n2].t - t))) n2 = j; });
          // ...and looks 4 s either side of it (a card zooming in, Penny Foolish's, has no still moment).
          const side = [t - 4, t, t + 4].filter((x) => x >= wins[i].from).map((x) => ({ t: x, start: x, secs: 0, probe: true, rightAfterBlack: true }));
          tryRuns.splice(1, 0, ...(n2 > 0 ? [tryRuns.splice(n2, 1)[0]] : []), ...side);
        });
      }
      // Title cards come after a black fade, often fading in, sometimes over a moving picture (Phineas and Ferb's, a few
      // seconds in, over a panning shot): besides the still moments, look a moment after the black fades nearest to
      // where a card is expected. Once this show's cards have been found, exactly as long after the fade as they were
      // (give or take a little), and before anything else: usually the first look finds it.
      const after = opts.cardAfterBlack;
      const probeBlacks = fadeOrder(runs.blacks, winLikely).slice(0, 2);
      const offsets = after != null ? [after, after + 0.8, after - 0.8].filter((d) => d >= 0.3) : [0.8, 1.6, 2.4, 3.2];
      const probes = [].concat(...probeBlacks.map((b) => offsets.map((d) => ({ t: b.b + d, start: b.b, secs: 0, probe: true, rightAfterBlack: true }))));
      // (The exact moment after the likeliest fade first; the rest after the likeliest still moments.)
      if (after != null && probes.length) tryRuns.unshift(probes.shift());
      if (tryRuns.length > 4) tryRuns.splice(after != null ? 5 : 4, 0, ...probes); else tryRuns.push(...probes);
      // Once this show's cards have been found in its other videos, at most 20 moments: of 57 cards found on
      // Phineas and Ferb and SpongeBob, 56 were among the first 6 read and one was the 18th, while a part whose card
      // can't be read went on through 36-51 (most of the time a folder took). Deep Scan still looks everywhere.
      let stillsRead = 0, budget = opts.cardAt != null || opts.cardAfterBlack != null || afterQuiet.length ? 20 : Infinity;
      const skip = (run) => !run || (run.probe && tried.some((t) => Math.abs(t - run.t) < 0.5));
      for (let q = 0; q < tryRuns.length; q++) {
        const run = tryRuns[q];
        if (opts.cancelled && opts.cancelled()) break;
        if (budget <= 0) break;
        report(i, 0.2 + 0.8 * (k++ / tryRuns.length));
        if (skip(run)) continue;
        const likelyNow = (!run.probe && stillsRead < 4) || run.rightAfterBlack;
        if (!run.probe && stillsRead < 2) run.topStill = true;
        if (!likelyNow) {
          // Tail of non-likely 4-variant frames: decode clustered still runs in one decodeRange pass when worthwhile
          // and read 3 frames in parallel per wave to saturate all OCR workers while judging in exact order.
          const tail = [];
          for (let q2 = q; q2 < tryRuns.length && tail.length < budget; q2++) {
            const r2 = tryRuns[q2];
            if (skip(r2)) continue;
            if (r2.rightAfterBlack) break; // shouldn't happen once stillsRead >= 4, but preserve order if it does
            tail.push({ q: q2, run: r2 });
          }
          if (tail.length >= 2) {
            dropAhead();
            // If >= 6 still runs sit within a <= 90 s stretch, decode them in one 1-fps ffmpeg pass (~0.6 s vs 15 spawns).
            const stillsTail = tail.filter((x) => x.run.secs >= 1);
            if (stillsTail.length >= 6) {
              const tMin = Math.floor(Math.min(...stillsTail.map((x) => x.run.t)));
              const tMax = Math.ceil(Math.max(...stillsTail.map((x) => x.run.t)));
              if (tMax - tMin <= 90) {
                const rng = await taking(decodeRange(file, tMin, tMax - tMin + 1, 480));
                if (rng) {
                  for (const x of stillsTail) {
                    const idx = Math.round(x.run.t) - tMin;
                    const tInt = tMin + idx;
                    if (idx >= 0 && idx < rng.length && rng[idx] && tInt >= x.run.start - 0.1 && tInt <= x.run.start + x.run.secs + 0.1) {
                      x.run.frame = rng[idx];
                    }
                  }
                }
              }
            }
            let tailUpgrades = 0;
            for (let b = 0; b < tail.length; b += 3) {
              if (opts.cancelled && opts.cancelled()) break;
              const wave = tail.slice(b, b + 3);
              budget -= wave.length;
              k += wave.length - 1;
              const hitsW = await Promise.all(wave.map((x) => readFrame(x.run, i, false)));
              for (let w = 0; w < wave.length; w++) {
                if (hitsW[w]) { found = true; foundHit = hitsW[w]; break; }
              }
              if (found) break;
              // On part 0 when the show's first-card timing isn't fixed (cold-open shows or specials with late intros),
              // upgrade tail frames that clearly show words on screen using strict=1 so mid-episode signs can't false-match.
              for (let w = 0; w < wave.length && !found && i === 0 && seenAt == null && tailUpgrades < 4; w++) {
                if (opts.cancelled && opts.cancelled()) break;
                const rW = wave[w].run;
                if ((rW.read || []).some(hasRealWords)) {
                  tailUpgrades++;
                  const up = await readFrame(Object.assign({}, rW, { preRead: rW.read }), i, true, true);
                  if (up) { found = true; foundHit = up; break; }
                }
              }
              if (found) break;
            }
            q = tail[tail.length - 1].q;
            if (found) break;
            continue;
          }
        }
        budget--;
        if (!run.probe) stillsRead++;
        const reading = readFrame(run, i, likelyNow);
        if (budget > 0) {
          // (Whether each will be one of the likeliest, as the loop below will count them.)
          let n = stillsRead;
          const next = tryRuns.slice(q + 1).filter((r) => !skip(r)).slice(0, Math.min(AHEAD, budget))
            .map((r) => ({ run: r, readFast: !((!r.probe && ++n <= 4) || !!r.rightAfterBlack) }));
          makeAhead(next);
        }
        const hit = await reading;
        if (hit) { found = true; foundHit = hit; break; } // found this cartoon's card
        if (likelyNow && !run.unsure && !run.secs) tried.push(run.t);
      }
      // Still no first title card: some anthology episodes show a 3-4 s series bumper right after the opening fade before
      // the episode's own title card (e.g. "Legends of Bikini Bottom" → "The Curse of the Hex"). Probe 4 s and 5.5 s after
      // the likeliest fade (only when the whole normal pass missed part 0).
      if (!found && i === 0 && probeBlacks.length && !(opts.cancelled && opts.cancelled())) {
        bumper: for (const b0 of probeBlacks) {
          if (b0.a === 0 && b0.b < 5) continue; // skip the file's leading black screen
          for (const dt of [4, 5.5]) {
            const tt = b0.b + dt;
            if (opts.cancelled && opts.cancelled()) break bumper;
            if (tried.some((x) => Math.abs(x - tt) < 0.8) || texts.some((x) => x.part === 0 && Math.abs(x.t - tt) < 0.8)) continue;
            const run = { t: tt, start: b0.b, secs: 0, probe: true, rightAfterBlack: true };
            const hit = await readFrame(run, i, true);
            if (hit) { found = true; foundHit = hit; break bumper; }
          }
        }
      }
      // Still no first title card on a longer video (6+ min): long cold opens / live-action intros (e.g. Patchy the
      // Pirate specials, prestige dramas) can push the title card past 4 minutes (up to ~9 minutes). Check only
      // post-black-fade stills and longest holds in 4..9 min with strict matching so mid-episode signs can't false-match.
      if (!found && i === 0 && (secs || 0) >= 360 && !opts.skipLate && !(opts.cancelled && opts.cancelled())) {
        const lateFrom = 240, lateLen = Math.min(300, Math.floor(secs - 60) - lateFrom);
        if (lateLen >= 30) {
          const late = await stills(file, lateFrom, lateLen).catch(() => null);
          if (late) {
            curBlacks = late.blacks || [];
            const rankedLate = rankRuns(late, lateFrom + 120);
            const lateCands = rankedLate.filter((r) => r.rightAfterBlack).slice(0, 4);
            rankedLate.filter((r) => !r.rightAfterBlack && r.secs >= 2.0)
              .sort((a, b) => b.secs - a.secs).slice(0, 2).forEach((r) => lateCands.push(r));
            fadeOrder(late.blacks, lateFrom + 120).filter((b) => b.b - b.a >= 0.6).slice(0, 2)
              .forEach((b) => {
                if (!lateCands.some((c) => Math.abs(c.t - (b.b + 1.2)) < 2)) {
                  lateCands.push({ t: b.b + 1.2, start: b.b, secs: 0, probe: true, rightAfterBlack: true });
                }
              });
            for (const run of lateCands) {
              if (opts.cancelled && opts.cancelled()) break;
              // Require a clear word-backed read (>= 0.85) in the 4..9 min late-intro window so mid-episode
              // signs/dialogue never false-match while real late title cards (e.g. 0.88+) still hit cleanly.
              const hit = await readFrame(Object.assign({}, run, { onlyHit: true, minScore: 0.85 }), i, true, true);
              if (hit) { found = true; foundHit = hit; break; }
            }
          }
        }
      }
      }
    }
    // If a later cartoon's card still wasn't read after the ranked moments, try listening before running the expensive
    // 360 s "later" search and 66-frame sweep: on unreadable cards (like "The Main Drain" or "Boating Buddies"'s mate),
    // listening identifies the episode in a few seconds and skips ~20-30 s of fruitless frame decoding and OCR.
    if (!skipNormal && !found && i > 0 && opts.tryListen && !(opts.cancelled && opts.cancelled())) {
      if (await opts.tryListen(i)) { found = true; heardEarly = true; }
    }
    // The second cartoon's card isn't where it usually is: a long first cartoon, or a show segment before it
    // (Patchy the Pirate's), pushes it later. Look further on, at the moments straight after a fade to black.
    // (Only in a half-hour holding two cartoons, and a title found there must be read clearly on its own.)
    if (!skipNormal && !found && i === 1 && wins.length === 2 && !(opts.cancelled && opts.cancelled())) {
      const from = wins[i].from + wins[i].len, len = Math.min(360, (secs || 1320) - 40 - from);
      const later = len >= 30 ? await stills(file, from, len).catch(() => null) : null;
      if (later) {
        curBlacks = later.blacks || [];
        const cands = rankRuns(later, from).filter((r) => r.rightAfterBlack).slice(0, 6);
        fadeOrder(later.blacks, from).filter((b) => b.b - b.a >= 0.8).slice(0, 3)
          .forEach((b) => cands.push({ t: b.b + 1, start: b.b, secs: 0, probe: true, rightAfterBlack: true }));
        for (const run of cands) {
          if (opts.cancelled && opts.cancelled()) break;
          const hit = await readFrame(run, i, true, true);
          if (hit) { found = true; foundHit = hit; break; }
        }
      }
    }
    // Still no card in a later cartoon: read around where the one before it should end (see sweep).
    if (!skipNormal && !found && i > 0 && !(opts.cancelled && opts.cancelled())) {
      const at = nextCardAt(wins[i].from + wins[i].len);
      if (at != null && at > wins[i].from - 200 && at < wins[i].from + wins[i].len + 200) {
        const got = await sweep(i, at);
        if (got) { found = true; foundHit = got.hit; }
      }
    }
    // Deep scan (only when you ask for it): the parts still without a card get many more tries:
    // more frames from each still moment, several sizes, both ways of reading.
    if (opts.deep && !found && !(opts.cancelled && opts.cancelled())) {
      // The likeliest still moments, and every one straight after a black moment.
      const ranked = rankRuns(runs, wins[i].likely);
      const cands = ranked.slice(0, 6).concat(ranked.slice(6).filter((r) => r.rightAfterBlack).slice(0, 4));
      fadeOrder(runs.blacks, wins[i].likely).slice(0, 3)
        .forEach((b) => cands.push({ start: b.b, probeTimes: [0.6, 1.0, 1.4, 1.8, 2.4].map((d) => b.b + d), probe: true }));
      let n = 0;
      deep: for (const run of cands) {
        // The middle and (cards fade in) near the end of the still moment.
        const times = run.probeTimes || (run.secs >= 1.5 ? [run.start + run.secs - 0.4, run.t] : [run.t]);
        const votes = {}; // title → the readings (one group per size, way of reading and moment) that found it
        let prevFr = null;
        for (const tt of times) {
          if (opts.cancelled && opts.cancelled()) break deep;
          // Decode once at 960px and downscale in memory to the other sizes (1 ffmpeg spawn instead of 5).
          const fr960 = await taking(decodeFrame(file, tt, 960)).catch(() => null);
          if (!fr960) continue;
          // If the middle of a still run is pixel-identical to its end that we just read every way, skip duplicating it
          // (unless frame 1 already got a candidate vote that a second frame can confirm).
          if (prevFr && !run.probeTimes && !Object.keys(votes).length && frameDiff(prevFr, fr960) < 2.5) continue;
          prevFr = fr960;
          n++; frames++;
          if (opts.onProgress) opts.onProgress(Math.min(1, (i + 0.2 + 0.8 * Math.min(1, n / (cands.length * 2))) / wins.length));
          const read = [];
          let hit = null, hitTexts = null;
          const tryWave = async (sizes) => {
            const job = { off: false };
            const made = await Promise.all(sizes.map(async (width) => {
              // 400px is a non-integer downscale of 960px (2.4x) where ffmpeg's bicubic filter preserves thin
              // cartoon strokes better than box downscaling (needed for hard cards like S06E12 "Choir Boys").
              const sfr = width === 960 ? fr960 : width === 400
                ? (await taking(decodeFrame(file, tt, 400)).catch(() => null)) || scaleFrame(fr960, 400)
                : scaleFrame(fr960, width);
              const imgs = width === 480
                ? fastVariants(sfr).concat(extraVariants(sfr), tiltVariants(sfr, false))
                : width === 400 ? fastVariants(sfr).concat(extraVariants(sfr)) : fastVariants(sfr);
              imgs.preview = fr960.preview;
              return imgs;
            }));
            const readsOf = made.map((imgs) => ['11', '6'].map((psm) => { const r = readMany(imgs, psm, job); r.catch(() => {}); return r; }));
            for (const [wi, width] of sizes.entries()) {
              if (opts.onPeek && made[wi].preview && width === 480) opts.onPeek({ part: i, t: tt, image: made[wi].preview, deep: true });
              for (const pi of [0, 1]) {
                const before = read.length;
                if (opts.cancelled && opts.cancelled()) { job.off = true; return 'cancel'; }
                for (const text of await readsOf[wi][pi]) {
                  if (text.replace(/[^A-Za-z]/g, '').length >= 3 || /^\s*[A-Za-z0-9]{2,3}\s*$/.test(text)) read.push(text.slice(0, 300));
                }
                const mine = read.slice(before);
                const m = opts.isMatch && mine.length ? opts.isMatch(mine, i) : null;
                if (m) {
                  const key = m.entry ? m.entry.name : String(m);
                  (votes[key] = votes[key] || []).push(mine);
                  if (votes[key].length >= 2) { hit = m; hitTexts = [].concat.apply([], votes[key]).slice(0, 90); break; }
                }
              }
              if (hit) break;
            }
            job.off = true;
            return hit ? 'hit' : 'miss';
          };
          // Try 480px first (both PSMs can already agree in 2 votes); then 400px; only read 360/640/960 if words were seen.
          if (await tryWave([480]) === 'cancel') break deep;
          if (!hit && await tryWave([400]) === 'cancel') break deep;
          if (!hit && /[A-Za-z]{3}/.test(read.join(' '))) {
            if (await tryWave([360, 640, 960]) === 'cancel') break deep;
          }
          // Only the readings that made the match are kept (see above).
          if (hit) texts.push({ part: i, t: Math.round(tt * 10) / 10, start: Math.round(run.start * 10) / 10, secs: run.secs, texts: hitTexts, deep: true });
          if (hit) { found = true; foundHit = hit; cardHits.push({ part: i, t: tt, hit }); if (opts.onFound) opts.onFound({ part: i, t: tt, hit }); break deep; }
        }
      }
    }
    // No card read for a later cartoon: is one starting here at all? A new cartoon shows its
    // credits ("storyboard directors", "written by") a few seconds after a black moment; one long
    // episode doesn't. Shelf notes what it sees so the file isn't wrongly called one episode.
    // The card names an episode as long as the whole video (a double-length special): there's no second
    // cartoon to look for, so stop here. (Before, Shelf searched the rest of the video for one, which was
    // slow and could turn up a false second episode.)
    if (found && opts.fillsVideo && opts.fillsVideo(foundHit)) { parts = i + 1; break; }
    if (i > 0 && (!found || heardEarly) && !(opts.cancelled && opts.cancelled())) {
      // No visual title card read for this later cartoon (either missed or identified only from dialogue/subtitles):
      // locate the real episode start (black→card→black sandwich, chapter start, or opening credits right around a
      // black fade) so splitting cuts at the exact episode boundary, never inside the previous episode.
      if (!runs) runs = await stillsFor(i).catch(() => null);
      const bndEst = nextCardAt(wins[i].from + wins[i].len) || wins[i].likely;
      // 1. A short still moment between two black fades (black → card → black) is a title card even when unreadable.
      const bl = (runs && runs.blacks) || [];
      const sandwiches = [];
      for (let j = 0; j + 1 < bl.length; j++) {
        const dur = bl[j + 1].a - bl[j].b;
        if (dur >= 1 && dur <= 5) sandwiches.push(bl[j]);
      }
      if (sandwiches.length) {
        sandwiches.sort((x, y) => Math.abs(x.b - bndEst) - Math.abs(y.b - bndEst));
        const s = sandwiches[0];
        texts.push({ part: i, t: Math.round((s.b + 0.5) * 10) / 10, start: Math.round(s.b * 10) / 10, texts: [], boundary: true });
      }
      // 2. A DVD/BluRay chapter start inside this part's window near the expected split.
      if (!texts.some((x) => x.part === i && x.boundary) && Array.isArray(opts.chapters) && opts.chapters.length) {
        const ch = opts.chapters
          .filter((c) => c.start >= Math.max(30, wins[i].from) && c.start <= wins[i].from + wins[i].len && Math.abs(c.start - bndEst) <= 90)
          .sort((a, b) => Math.abs(a.start - bndEst) - Math.abs(b.start - bndEst))[0];
        if (ch) texts.push({ part: i, t: Math.round((ch.start + 1.5) * 10) / 10, start: Math.round(ch.start * 10) / 10, texts: [], boundary: true });
      }
      // 3. Opening credits right after a black fade (checking both coarse 2 fps blacks and exact native blackdetect
      //    for short 0.06–0.4 s black flashes between title card and credits, e.g. card → 0.17 s black → slanted credits).
      if (!texts.some((x) => x.part === i && x.boundary) && !(opts.cancelled && opts.cancelled())) {
        let gaps = bl.filter((b) => b.b - b.a >= 0.3);
        if (!remote && !gaps.some((g) => Math.abs(g.b - bndEst) <= 60)) {
          const fb = await fineBlacks(file, Math.max(0, bndEst - 75), 150).catch(() => []);
          gaps = gaps.concat(fb);
        }
        gaps.sort((x, y) => (Math.abs(x.b - bndEst) - Math.min(x.b - x.a, 1.5) * 20) - (Math.abs(y.b - bndEst) - Math.min(y.b - y.a, 1.5) * 20));
        gaps = gaps.slice(0, 4);
        seek: for (const g of gaps) {
          for (const dt of [0.6, 3.5, 6, 9]) {
            if (opts.cancelled && opts.cancelled()) break seek;
            const cfr = await taking(decodeFrame(file, g.b + dt)).catch(() => null);
            if (!cfr) continue;
            const cfast = fastVariants(cfr);
            const probes = cfast.slice(0, 1);
            const l0 = cfr._info && cfr._info.layers && cfr._info.layers[0];
            const lv0 = l0 && levelled(l0, cfr.W, cfr.h);
            if (lv0 && maskUsable(lv0)) probes.push(pgm(cfr.W, cfr.h, lv0));
            const om0 = opponentMasks(cfr)[0];
            const lvo = om0 && levelled(om0.data, cfr.W, cfr.h);
            if (lvo && maskUsable(lvo)) probes.push(pgm(cfr.W, cfr.h, lvo));
            const readOut = probes.length ? await readMany(probes, '11').catch(() => []) : [];
            const hitTxt = readOut.find((t) => CREDITS.test(t));
            if (hitTxt) {
              // Pattern B: credits began immediately after a brief black flash (dt <= 1.5 s), and a 1–6.5 s still
              // ended right before that flash → that still IS the title card (cut starts at prevStill.start!).
              const prevStill = dt <= 1.5 && Array.isArray(runs)
                ? runs.filter((r) => r.secs >= 1 && r.secs <= 6.5 && r.start < g.a - 0.8 && (g.a - (r.start + r.secs)) >= -0.6 && (g.a - (r.start + r.secs)) <= 1.5)
                    .sort((a, b) => Math.abs((a.start + a.secs) - g.a) - Math.abs((b.start + b.secs) - g.a))[0]
                : null;
              if (prevStill) {
                texts.push({ part: i, t: Math.round(prevStill.t * 10) / 10, start: Math.round(prevStill.start * 10) / 10, texts: [hitTxt.slice(0, 300)], boundary: true });
              } else {
                const cardT = g.b + (dt <= 1.5 ? 0.6 : 1.5);
                texts.push({ part: i, t: Math.round(cardT * 10) / 10, start: Math.round(g.b * 10) / 10, texts: [hitTxt.slice(0, 300)], boundary: true });
              }
              break seek;
            }
          }
        }
      }
    }
    // (A later cartoon heard clearly, and where it starts found: a cartoon is known to start there; see below.)
    if (heardEarly) { const b = texts.find((x) => x.part === i && x.boundary); if (b) heardAt.set(i, b.t); }
  }
  // A cartoon listed as much shorter than the time from its card to the next card (or to the end of the video): another
  // one starts in between. SpongeBob's season 5 half-hours often hold three ("Spy Buddies", 11 minutes; "Boat Smarts", 4;
  // "Good Ol' Whatshisname", 7), and the search above looks for one card per 11 minutes, so the third one's was never
  // looked for (and Shelf's guess of where it was, 11:46, sat on top of Boat Smarts'). Its card is looked for where the
  // cartoon before it should end: straight after the black moments there, read clearly on its own.
  // opts.minutesOf(hit): how long the list says that episode is (null: not known).
  // (Automatic Deep Scan follow-up skips minutesOf: the normal scan already searched for extra cartoons.)
  if (opts.minutesOf && !(opts.deep && opts.followUp && opts.missedParts && opts.missedParts.size) && !(opts.cancelled && opts.cancelled())) {
    const d = secs || 0, hits = cardHits.slice().sort((a, b) => a.t - b.t);
    // (A cartoon heard clearly whose start was found ends the one before it as a card would: no third cartoon is looked
    // for in between unless there's room for one. S06E09's "Krabby Kronicle", heard from its subtitles, sat right where
    // "Gone"'s 11 minutes end, and the search for another cartoon there read 70-odd frames for 20 s, for nothing.)
    const heardStarts = [...heardAt.values()];
    let extra = 0;
    for (let j = 0; j < hits.length && extra < 8 && !(opts.cancelled && opts.cancelled()); j++) {
      const m = opts.minutesOf(hits[j].hit);
      if (!(m > 0)) continue;
      const nextCard = hits[j + 1] ? hits[j + 1].t : d - 40, heardNext = heardStarts.filter((t) => t > hits[j].t + 60 && t < nextCard);
      const len = runSecs(m), next = heardNext.length ? Math.min(...heardNext) : nextCard;
      if (!(next - hits[j].t >= len + 150)) continue;
      const ends = hits[j].t + len;
      if (swept.some((x) => Math.abs(x - ends) <= 25)) continue;
      const from = hits[j].t + len * 0.75, to = Math.min(next - 30, hits[j].t + len * 1.3 + 60);
      if (to - from < 20) continue;
      const later = await stills(file, from, to - from).catch(() => null);
      if (!later) continue;
      // If `ends` falls inside an earlier part's window that never got a visual card (e.g. it missed or only heard),
      // write into that part's own slot instead of inventing a phantom extra part alongside that part's rejected frames.
      const missedWin = wins.findIndex((w, wi) => wi > 0 && ends >= w.from && ends <= w.from + w.len && !cardHits.some((h) => h.part === wi) && !heardAt.has(wi));
      const i = missedWin >= 0 ? missedWin : parts + extra;
      runs = later; curBlacks = later.blacks || []; curQuiet = [];
      const seenAlready = (tt) => texts.some((x) => Math.abs(x.t - tt) < 1.2);
      const cands = rankRuns(later, ends).filter((r) => r.rightAfterBlack && !seenAlready(r.t)).slice(0, 6);
      fadeOrder(later.blacks, ends).slice(0, 3).forEach((b) => [0.9, 2].forEach((dt) => { if (!seenAlready(b.b + dt)) cands.push({ t: b.b + dt, start: b.b, secs: 0, probe: true, rightAfterBlack: true }); }));
      let got = null;
      for (const run of cands) {
        if (opts.cancelled && opts.cancelled()) break;
        const hit = await readFrame(run, i, true, true);
        if (hit) { got = { part: i, t: run.t, hit }; break; }
      }
      if (!got) {
        const sw = await sweep(i, ends);
        if (sw) got = { part: i, t: sw.t, hit: sw.hit };
      }
      if (got && !hits.some((h) => h.hit.entry === got.hit.entry)) { if (missedWin < 0) extra++; hits.splice(j + 1, 0, got); }
    }
    parts += extra;
  }
  dropAhead(); // (a frame read ahead that wasn't needed)
  report(wins.length, 0);
  return { texts, frames, parts, quickTried, quickHits };
}

module.exports = { retyped, scanFile, prepareStills, stopOcr, stopOcrSoon, readersRunning: () => readers.length, windowsFor, runSecs, partsIn, usualMoment, usualMoments, readText, readMany, ffmpegPath, stills, quietGaps, frameVariants, letteringLayers, levelled, opponentMasks, localContrastMask, erodeInk, opponentUnion, polarUnwrap, turned, shearedY, CREDITS, OCR_READERS };
