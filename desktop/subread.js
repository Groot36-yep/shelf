/*
 * Shelf desktop — fast container metadata (chapter markers) and embedded / sidecar text subtitle reading.
 *
 * Entirely local, read-only, zero uploads. Used to:
 *  1. Jump straight to DVD/BluRay chapter starts (where most TV rips place the title card after the cold open / theme).
 *  2. Read embedded text subtitles (SRT, ASS/SSA, WebVTT, mov_text) or sidecar .srt/.vtt/.ass in ~0.3 s instead of
 *     spending 15–40 s running Whisper when a part's title card couldn't be read visually.
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');
const { protocolArgs } = require('./ffproto');

const TEXT_SUB_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'tx3g']);
const metaCache = new Map();
const subCache = new Map();

function cachePut(map, k, v, max) {
  if (!k) return;
  map.delete(k); map.set(k, v);
  if (map.size > (max || 64)) map.delete(map.keys().next().value);
}

async function fileStamp(file) {
  if (!file || /^https?:\/\//i.test(String(file))) return null;
  const st = await fsp.stat(file).catch(() => null);
  return st ? `${file}|${st.size}|${st.mtimeMs}` : null;
}

/**
 * Parse ffmpeg -i stderr output for chapter start/end timestamps and the best English/default text subtitle stream.
 */
function parseFfmpegInfo(stderr) {
  const s = String(stderr || '');
  const chapters = [];
  const chapRe = /Chapter #\d+:\d+:\s*start\s+(-?[\d.]+),\s*end\s+(-?[\d.]+)/g;
  let cm;
  while ((cm = chapRe.exec(s))) {
    const start = Math.max(0, parseFloat(cm[1]) || 0);
    const end = Math.max(start, parseFloat(cm[2]) || 0);
    chapters.push({ start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 });
  }
  // Parse subtitle streams: "Stream #0:2(eng): Subtitle: subrip (default)" or "Stream #0:3: Subtitle: ass"
  const subs = [];
  const subRe = /Stream #0:(\d+)(?:\(([^)]+)\))?[^:\n]*:\s*Subtitle:\s*([a-z0-9_]+)(.*)/gi;
  let sm;
  while ((sm = subRe.exec(s))) {
    const streamIndex = parseInt(sm[1], 10);
    const lang = String(sm[2] || '').toLowerCase();
    const codec = String(sm[3] || '').toLowerCase();
    const rest = String(sm[4] || '').toLowerCase();
    if (!TEXT_SUB_CODECS.has(codec)) continue;
    const isEng = /^(en|eng|english)$/.test(lang);
    const isUnd = !lang || lang === 'und' || lang === 'unk';
    const isForced = /\bforced\b/.test(rest);
    const isDefault = /\bdefault\b/.test(rest);
    // Score: English normal > undetermined default > English forced > undetermined > other (skip non-English foreign subs)
    if (!isEng && !isUnd) continue;
    const rank = (isEng ? 10 : 4) + (isDefault ? 2 : 0) - (isForced ? 5 : 0);
    subs.push({ streamIndex, lang, codec, rank });
  }
  subs.sort((a, b) => b.rank - a.rank || a.streamIndex - b.streamIndex);
  return { chapters, subStream: subs.length ? subs[0].streamIndex : null };
}

/**
 * Fast (~40 ms) container header probe via `ffmpeg -i`: returns { chapters, subStream }.
 * Remote URLs skip probing to avoid extra network round-trips.
 */
async function probeMeta(file, ffmpeg) {
  const stamp = await fileStamp(file);
  if (!stamp) return { chapters: [], subStream: null };
  if (metaCache.has(stamp)) {
    const c = metaCache.get(stamp);
    return { chapters: c.chapters.map((x) => ({ start: x.start, end: x.end })), subStream: c.subStream };
  }
  const info = await new Promise((resolve) => {
    let err = '', child;
    try {
      child = spawn(ffmpeg, ['-hide_banner', '-nostdin', ...protocolArgs(file), '-i', file], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) { return resolve({ chapters: [], subStream: null }); }
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* it already ended */ } resolve({ chapters: [], subStream: null }); }, 8000);
    child.stderr.on('data', (d) => { if (err.length < 120000) err += d; });
    child.on('error', () => { clearTimeout(timer); resolve({ chapters: [], subStream: null }); });
    child.on('close', () => { clearTimeout(timer); resolve(parseFfmpegInfo(err)); });
  });
  cachePut(metaCache, stamp, info, 128);
  return { chapters: info.chapters.map((x) => ({ start: x.start, end: x.end })), subStream: info.subStream };
}

/** Parse SRT / WebVTT text into timed dialogue lines [{ t, text }]. */
function parseSrtText(raw) {
  const lines = [];
  const textAll = String(raw || '').replace(/^\uFEFF/, '').replace(/\r/g, '');
  const blocks = textAll.split(/\n\n+/);
  for (const b of blocks) {
    const ls = b.split('\n');
    const ti = ls.findIndex((l) => /-->/.test(l));
    if (ti < 0) continue;
    const m = /(?:(\d+):)?(\d+):(\d+)[,.](\d+)/.exec(ls[ti]);
    if (!m) continue;
    const hrs = m[1] ? parseInt(m[1], 10) : 0;
    const mins = parseInt(m[2], 10), secs = parseInt(m[3], 10), ms = parseInt(m[4].slice(0, 3).padEnd(3, '0'), 10);
    const t = hrs * 3600 + mins * 60 + secs + ms / 1000;
    const body = ls.slice(ti + 1).join(' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\{\\[^}]*\}/g, ' ')
      .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
      .replace(/\\N|\\n/g, ' ')
      .replace(/♪[^♪]*♪/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (/[a-z]{2}/i.test(body)) lines.push({ t: Math.round(t * 10) / 10, text: body });
  }
  return lines;
}

/** Find a matching sidecar English/default .srt or .vtt next to a local video (0 ms headerless read). */
async function findSidecar(file) {
  if (!file || /^https?:\/\//i.test(String(file))) return null;
  const dir = path.dirname(file), base = path.basename(file, path.extname(file));
  for (const suffix of ['.en.srt', '.eng.srt', '.srt', '.en.vtt', '.vtt']) {
    const p = path.join(dir, base + suffix);
    const st = await fsp.stat(p).catch(() => null);
    if (st && st.isFile() && st.size > 20 && st.size < 5e6) return p;
  }
  return null;
}

/**
 * Extract all text dialogue cues [{ t, text }] from a sidecar .srt/.vtt or embedded text subtitle stream.
 * Cached per file so multi-episode files extract once (~250–400 ms) and slice instantaneously for every part.
 */
async function readSubs(file, ffmpeg, knownStream) {
  const stamp = await fileStamp(file);
  if (!stamp) return null;
  if (subCache.has(stamp)) return subCache.get(stamp);
  // 1. Instant sidecar .srt / .vtt next to the video (if present).
  const side = await findSidecar(file);
  if (side) {
    const raw = await fsp.readFile(side, 'utf8').catch(() => '');
    const lines = parseSrtText(raw);
    if (lines.length >= 5) {
      cachePut(subCache, stamp, lines, 32);
      return lines;
    }
  }
  // 2. Embedded text subtitle stream via ffmpeg.
  let streamIdx = knownStream;
  if (streamIdx === undefined) {
    const meta = await probeMeta(file, ffmpeg);
    streamIdx = meta.subStream;
  }
  if (streamIdx == null) { cachePut(subCache, stamp, null, 32); return null; }
  const srt = await new Promise((resolve) => {
    const chunks = []; let size = 0; let child;
    try {
      child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...protocolArgs(file), '-i', file,
        '-map', `0:${streamIdx}`, '-vn', '-an', '-f', 'srt', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) { return resolve(''); }
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* it already ended */ } resolve(''); }, 12000);
    child.stdout.on('data', (d) => { size += d.length; if (size <= 4e6) chunks.push(d); });
    child.on('error', () => { clearTimeout(timer); resolve(''); });
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? Buffer.concat(chunks).toString('utf8') : ''); });
  });
  const lines = parseSrtText(srt);
  const res = lines.length >= 5 ? lines : null;
  cachePut(subCache, stamp, res, 32);
  return res;
}

/** Slice cached subtitle cues for a time window [from, to] into the exact shape P.matchHeard expects. */
function sliceSubs(lines, from, to) {
  if (!lines || !lines.length) return { text: '', lines: [] };
  const kept = lines.filter((l) => l.t >= from && (to == null || l.t < to));
  return { text: kept.map((l) => l.text).join(' '), lines: kept };
}

module.exports = { probeMeta, readSubs, sliceSubs, parseSrtText, parseFfmpegInfo };
