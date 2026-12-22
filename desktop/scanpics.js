/*
 * Shelf desktop — a video frame made easier to read: its lettering picked out by brightness, colour or contrast, set
 * straight when it's tilted or bent round a circle, as black-on-white pictures for the text reader (scan.js).
 * Pure functions over pixels: no files, no other programs.
 */
'use strict';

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

module.exports = {
  onlyBlackAndWhite, pgm, retyped, levelled, letteringLayers, turned, shearedY, maskUsable, makeFrame, scaleFrame,
  fastVariants, frameDiff, opponentMasks, localContrastMask, erodeInk, opponentUnion, polarUnwrap, polarVariants,
  tiltVariants, extraVariants
};
