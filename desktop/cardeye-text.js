'use strict';
/*
 * The fast title-card reader's picture work, apart from the networks themselves: a frame made ready for the network that
 * finds writing, its answer turned into boxes, each box cut out level for the network that reads, and that one's answer
 * turned into text. Plain arithmetic on arrays, so it can be tested without a graphics card.
 */
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
const LEVEL = [0, 1, 2].map((k) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 - MEAN[k]) / STD[k]));

// A blue-green-red frame → three planes of x, from `at`.
function toPlanes(px, x, at, W, H) {
  const N = W * H;
  for (let k = 0; k < 3; k++) { const l = LEVEL[k], o = at + k * N; for (let j = 0, q = k; j < N; j++, q += 3) x[o + j] = l[px[q]]; }
}

// A 32×24 grey copy: enough to tell a still from a moving picture.
function thumb(px, W, H) {
  const t = new Uint8Array(32 * 24), sx = W / 32, sy = H / 24;
  for (let y = 0; y < 24; y++) for (let x = 0; x < 32; x++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += px[(((y * sy + (k * sy) / 4) | 0) * W + ((x * sx + (k * sx) / 4) | 0)) * 3 + 1];
    t[y * 32 + x] = s >> 2;
  }
  return t;
}
function thumbDiff(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }

// The map of "how likely is this writing" → boxes { cx, cy, w, h, a (tilt), s (how sure) }.
const ON = 0.3;
let seen = null, stack = null, pts = null; // (kept between frames)
function boxes(p, W, H) {
  if (!seen || seen.length !== W * H) { seen = new Uint8Array(W * H); stack = new Int32Array(W * H); pts = new Int32Array(W * H); } else seen.fill(0);
  const out = [];
  for (let i0 = 0; i0 < p.length; i0++) {
    if (p[i0] < ON || seen[i0]) continue;
    let n = 0, top = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sum = 0;
    const push = (i) => { if (!seen[i] && p[i] >= ON) { seen[i] = 1; stack[top++] = i; } };
    push(i0);
    while (top) {
      const i = stack[--top], x = i % W, y = (i / W) | 0;
      pts[n++] = i; sum += p[i]; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (x) push(i - 1);
      if (x < W - 1) push(i + 1);
      if (y) push(i - W);
      if (y < H - 1) push(i + W);
    }
    if (n < 30 || sum / n < 0.5) continue;
    const mx = sx / n, my = sy / n, lean = 0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my));
    let best = null;
    for (const a of [0, lean]) {
      const c = Math.cos(a), s = Math.sin(a);
      let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      for (let k = 0; k < n; k++) {
        const x = pts[k] % W - mx, y = ((pts[k] / W) | 0) - my, u = x * c + y * s, v = y * c - x * s;
        if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
      }
      const w = u1 - u0 + 1, h = v1 - v0 + 1, u = (u0 + u1) / 2, v = (v0 + v1) / 2;
      // Level unless the tilted box is clearly the tighter one.
      if (!best || w * h < best.w * best.h * 0.85) best = { a, w, h, cx: mx + u * c - v * s, cy: my + u * s + v * c };
    }
    if (Math.abs(best.a) > 1.2) continue;
    // The network marks the middle of the letters: grown back out to their edges.
    const d = (best.w * best.h * 1.6) / (best.w + best.h);
    best.w += d; best.h += d;
    if (best.h >= 9 && best.w >= 9) out.push(Object.assign(best, { s: sum / n }));
  }
  return out;
}

// One box, cut out level and 48 high → { w, x: three planes }.
function crop(px, W, H, b) {
  const w = Math.max(16, Math.min(640, Math.round((48 * b.w) / b.h))), x = new Float32Array(3 * 48 * w), c = Math.cos(b.a), s = Math.sin(b.a), P = 48 * w;
  for (let j = 0; j < 48; j++) for (let i = 0; i < w; i++) {
    const u = ((i + 0.5) / w - 0.5) * b.w, v = ((j + 0.5) / 48 - 0.5) * b.h;
    const fx = Math.max(0, Math.min(W - 1.001, b.cx + u * c - v * s)), fy = Math.max(0, Math.min(H - 1.001, b.cy + u * s + v * c));
    const x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0, o = (y0 * W + x0) * 3, o2 = o + W * 3;
    for (let k = 0; k < 3; k++) {
      x[k * P + j * w + i] = ((px[o + k] * (1 - ax) + px[o + 3 + k] * ax) * (1 - ay) + (px[o2 + k] * (1 - ax) + px[o2 + 3 + k] * ax) * ay) / 127.5 - 1;
    }
  }
  return { w, x };
}

// The same line of writing, still there: cut from the same place, and its letters lie the same.
function sameLine(a, b) {
  if (Math.abs(a.b.cx - b.b.cx) > 2 || Math.abs(a.b.cy - b.b.cy) > 2 || Math.abs(a.b.h - b.b.h) > 2 || Math.abs(a.w - b.w) > 6) return false;
  const w = Math.min(a.w, b.w);
  let s = 0, n = 0;
  for (let j = 2; j < 48; j += 4) for (let i = 1; i < w; i += 3) { s += Math.abs(a.x[(48 + j) * a.w + i] - b.x[(48 + j) * b.w + i]); n++; }
  return s / n < 0.06;
}

// Crops are read together, in one of two shapes only (see the worker): ordinary lines, and long ones.
const SHAPES = [{ n: 8, w: 320 }, { n: 4, w: 640 }];
function groups(jobs) {
  const out = [];
  SHAPES.forEach(({ n, w }, shape) => {
    const fit = jobs.filter((j) => j.w <= w && (!shape || j.w > SHAPES[shape - 1].w));
    for (let i = 0; i < fit.length; i += n) out.push({ shape, n, w, jobs: fit.slice(i, i + n) });
  });
  return out;
}
function pack(g) {
  const x = new Float32Array(g.n * 3 * 48 * g.w);
  g.jobs.forEach((q, f) => { for (let r = 0; r < 144; r++) x.set(q.x.subarray(r * q.w, (r + 1) * q.w), (f * 144 + r) * g.w); });
  return x;
}

// The reading network's letters, in its own order: 0–9 : ; < = > ? @ A–Z [ \ ] ^ _ ` a–z { | } ~ ! " # … / and a space.
let LETTERS = '';
for (let c = 48; c <= 126; c++) LETTERS += String.fromCharCode(c);
for (let c = 33; c <= 47; c++) LETTERS += String.fromCharCode(c);
LETTERS += '  ';
function decode(d, dims, jobs) {
  const [, steps, C] = dims;
  jobs.forEach((q, f) => {
    let last = 0, text = '', sum = 0, n = 0;
    for (let t = 0; t < steps; t++) {
      const o = (f * steps + t) * C;
      let bi = 0, bv = d[o];
      for (let c = 1; c < C; c++) if (d[o + c] > bv) { bv = d[o + c]; bi = c; }
      if (bi && bi !== last) { text += LETTERS[bi - 1]; sum += bv; n++; }
      last = bi;
    }
    q.text = text.trim(); q.conf = n ? sum / n : 0;
  });
}

// What was read in one frame, in reading order: line by line down the picture, left to right along each.
function lines(jobs) {
  const got = jobs.filter((j) => j.text && j.conf >= 0.4).map((j) => ({ text: j.text, conf: Math.round(j.conf * 100) / 100, x: Math.round(j.b.cx), y: Math.round(j.b.cy), w: Math.round(j.b.w), h: Math.round(j.b.h), a: Math.round(j.b.a * 100) / 100 }));
  const rows = [];
  for (const l of got.sort((a, b) => a.y - b.y)) {
    const r = rows.find((q) => Math.abs(q.y - l.y) < Math.min(q.h, l.h) * 0.5 && !q.a.some((o) => Math.abs(o.x - l.x) < (o.w + l.w) * 0.35));
    if (r) r.a.push(l); else rows.push({ y: l.y, h: l.h, a: [l] });
  }
  return rows.flatMap((r) => r.a.sort((a, b) => a.x - b.x));
}

// A frame for the window to show: three quarters of the size, red-green-blue-alpha.
const PIC = { w: 384, h: 288 };
function picture(px, W, H) {
  const { w, h } = PIC, d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const fy = ((y + 0.5) * H) / h - 0.5, y0 = Math.max(0, fy | 0), y1 = Math.min(H - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = ((x + 0.5) * W) / w - 0.5, x0 = Math.max(0, fx | 0), x1 = Math.min(W - 1, x0 + 1), ax = fx - x0, o = (y * w + x) * 4;
      const a = (y0 * W + x0) * 3, b = (y0 * W + x1) * 3, c = (y1 * W + x0) * 3, e = (y1 * W + x1) * 3;
      for (let k = 0; k < 3; k++) d[o + 2 - k] = (px[a + k] * (1 - ax) + px[b + k] * ax) * (1 - ay) + (px[c + k] * (1 - ax) + px[e + k] * ax) * ay;
      d[o + 3] = 255;
    }
  }
  return { w, h, data: d };
}

module.exports = { toPlanes, picture, thumb, thumbDiff, boxes, crop, sameLine, groups, pack, decode, lines, LETTERS, SHAPES };
