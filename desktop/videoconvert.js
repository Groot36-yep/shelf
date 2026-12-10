/*
 * Shelf desktop — making a video smaller, or into another format or size, on the graphics card.
 *
 * The idea: "quality 20" or "high quality" means nothing on its own. A video that was already squeezed hard gets
 * BIGGER when re-made at a "high quality" setting (this is what usually happens with HandBrake). So Shelf decides by
 * measuring instead:
 *
 *   estimate(): a few short moments of the video (four 8-second samples, spread through it) are made at a few
 *     settings and each is compared with the original, frame by frame, using VMAF (Netflix's measure of how much a
 *     picture differs to a viewer: 100 is the same, 95 is hard to tell apart, under 90 you can see it). The lowest
 *     setting that still reaches the quality you picked is kept, and the samples' size says how big the whole video
 *     will come out. Takes seconds. It also hands back the same frame from the original and from the new version,
 *     so you can see the difference for yourself.
 *   convert(): the whole video at that setting. With an NVIDIA card the picture is read, resized and made on the
 *     card (the processor hardly works: measured 0.3 s of processor time for a minute of 720p, against 6 s when the
 *     processor reads it). Sound, subtitles, chapters and the cover are copied as they are. The copy is checked
 *     (its length and its tracks) before it counts, and it's thrown away if it came out bigger than the original
 *     when the point was to save space.
 *
 * Formats: H.264 (plays on everything), HEVC (also called H.265 or x265: about a third smaller than H.264 for the
 * same picture) and AV1 (smaller still, but only newer cards can make it: an RTX 40-series or newer). Without an
 * NVIDIA card the processor makes H.264 and HEVC (x264 / x265), more slowly.
 */
'use strict';

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
let ffmpegOverride = null;
const ffmpegPath = () => ffmpegOverride || unpacked(require('ffmpeg-static'));

// Everything running, so Cancel (and quitting) can stop it.
const live = new Set();
let cancelled = 0;

function ffmpeg(args, o) {
  o = o || {};
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin'].concat(args), { windowsHide: true, stdio: ['ignore', o.progress || o.stdout ? 'pipe' : 'ignore', 'pipe'] });
    live.add(child);
    const gen = cancelled;
    let err = '';
    const timer = setTimeout(() => { child.kill(); }, o.timeoutMs || 600000);
    const outBufs = [];
    if (o.stdout) child.stdout.on('data', (d) => outBufs.push(d));
    if (o.progress) {
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d;
        const m = buf.match(/out_time_us=(\d+)[\s\S]*?progress=(\w+)/g);
        if (m) { const last = /out_time_us=(\d+)/.exec(m[m.length - 1]); if (last) o.progress(Number(last[1]) / 1e6); buf = buf.slice(buf.lastIndexOf('progress=') + 9); }
        if (buf.length > 65536) buf = buf.slice(-4096);
      });
    }
    child.stderr.on('data', (d) => { err += d; if (err.length > 4e6) err = err.slice(-2e6); });
    child.on('error', (e) => { clearTimeout(timer); live.delete(child); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      live.delete(child);
      if (gen !== cancelled) return reject(Object.assign(new Error('Stopped'), { stopped: true }));
      if (code === 0 || o.anyExit) resolve(o.stdout ? { log: err, out: Buffer.concat(outBufs).toString('latin1') } : err);
      else reject(Object.assign(new Error(lastLine(err) || 'ffmpeg failed'), { log: err }));
    });
  });
}
function lastLine(log) {
  const lines = String(log || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) if (!/^(frame=|size=|video:|\[out|Conversion failed)/.test(lines[i])) return lines[i];
  return lines.pop() || '';
}
function cancel() { cancelled++; for (const c of live) { try { c.kill(); } catch (e) { /* gone */ } } }

// ---- What's in a video (pure) ----
function seconds(h, m, s) { return Number(h) * 3600 + Number(m) * 60 + Number(s); }
/**
 * From ffmpeg's description of a file. → { duration, kbps, video: { stream, codec, profile, pix, width, height,
 * sar, fps, bits, interlaced, hdr }, pics: [stream…] (cover pictures), audio: [{ stream, codec }], subs: [{ stream,
 * codec, text }], attachments, container } or null when there's no picture.
 */
function parseInfo(log) {
  const t = String(log || '');
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(t);
  const br = /Duration:[^\n]*bitrate: (\d+) kb\/s/.exec(t);
  const cont = /Input #0, ([^,\n]+)/.exec(t);
  const out = { duration: d ? seconds(d[1], d[2], d[3]) : 0, kbps: br ? Number(br[1]) : 0, video: null, pics: [], audio: [], subs: [], attachments: 0, container: cont ? cont[1].trim() : '' };
  const re = /Stream #0:(\d+)(?:\[[^\]]*\])?(?:\(([^)]*)\))?: (Video|Audio|Subtitle|Attachment|Data): ([^\n]*)/g;
  let m;
  while ((m = re.exec(t))) {
    const stream = Number(m[1]), kind = m[3], rest = m[4];
    const codec = (/^(\w+)/.exec(rest) || [])[1] || '';
    if (kind === 'Video') {
      if (/\(attached pic\)/.test(rest) || /^(mjpeg|png|bmp|gif)\b/.test(codec)) { out.pics.push(stream); continue; }
      if (out.video) continue;
      const size = /, (\d{2,5})x(\d{2,5})/.exec(rest);
      const sar = /SAR (\d+):(\d+)/.exec(rest);
      const fps = /([\d.]+) fps/.exec(rest) || /([\d.]+) tbr/.exec(rest);
      const pix = (/, (yuv\w+|nv12|p010\w*|gray\w*|rgb\w+|bgr\w+|pal8)/.exec(rest) || [])[1] || '';
      out.video = {
        stream, codec,
        profile: (/^\w+ \(([^)]*)\)/.exec(rest) || [])[1] || '',
        pix,
        width: size ? Number(size[1]) : 0,
        height: size ? Number(size[2]) : 0,
        sar: sar && Number(sar[2]) ? Number(sar[1]) / Number(sar[2]) : 1,
        fps: fps ? Number(fps[1]) : 0,
        bits: /1[02]le|p010|p016|10be|12be/.test(pix) ? (/12/.test(pix) ? 12 : 10) : 8,
        interlaced: /top first|bottom first|top coded first|bottom coded first|interlaced/.test(rest),
        fieldKnown: /progressive|top first|bottom first|top coded first|bottom coded first|interlaced/.test(rest),
        hdr: /smpte2084|arib-std-b67/.test(rest)
      };
    } else if (kind === 'Audio') out.audio.push({ stream, codec });
    else if (kind === 'Subtitle') out.subs.push({ stream, codec, text: /^(subrip|srt|ass|ssa|mov_text|webvtt|text)$/.test(codec) });
    else if (kind === 'Attachment') out.attachments++;
  }
  return out.video ? out : null;
}
// The picture's packets, from ffmpeg's framecrc listing ("0, dts, pts, duration, size, crc" per packet, "#tb 0: 1/1000").
// → { times: [seconds from the start…], sizes: [bytes…], total (bytes) }, in the order they're stored.
function parseFramecrc(text) {
  const t = String(text || '');
  const tb = /#tb 0: (\d+)\/(\d+)/.exec(t);
  const k = tb ? Number(tb[1]) / Number(tb[2]) : 0.001;
  const times = [], sizes = [];
  let total = 0, min = Infinity;
  const re = /^\s*0,\s*(-?\d+),\s*(-?\d+),\s*(\d+),\s*(\d+)/gm;
  let m;
  while ((m = re.exec(t))) {
    const pts = Number(m[2]) * k, size = Number(m[4]);
    times.push(pts); sizes.push(size); total += size;
    if (pts < min) min = pts;
  }
  if (min !== Infinity && min !== 0) for (let i = 0; i < times.length; i++) times[i] -= min;
  return { times, sizes, total };
}
// Bytes of the picture between two moments.
function bytesBetween(pk, from, to) {
  let b = 0;
  for (let i = 0; i < pk.times.length; i++) if (pk.times[i] >= from && pk.times[i] < to) b += pk.sizes[i];
  return b;
}

// ---- The choices (pure) ----
const CODECS = {
  h264: { name: 'H.264', also: 'AVC, x264', nvenc: 'h264_nvenc', cpu: 'libx264' },
  hevc: { name: 'HEVC', also: 'H.265, x265', nvenc: 'hevc_nvenc', cpu: 'libx265' },
  av1: { name: 'AV1', also: '', nvenc: 'av1_nvenc', cpu: null }
};
// What you ask for, as the quality score the result has to reach (VMAF, compared with the original).
const QUALITY = {
  same: { name: 'Looks the same', vmaf: 96.5, worst: 94.5 },
  close: { name: 'Very close', vmaf: 94.5, worst: 92 },
  small: { name: 'Smallest', vmaf: 91.5, worst: 88 }
};
// Plain words for a quality score.
function describe(vmaf) {
  const v = Number(vmaf);
  if (!(v >= 0)) return '';
  if (v >= 97) return 'Looks the same as the original';
  if (v >= 95) return 'You’d only spot a difference paused, side by side';
  if (v >= 92) return 'Busy scenes are a touch softer, if you look for it';
  if (v >= 88) return 'A little softer: noticeable on a big screen';
  if (v >= 80) return 'Clearly softer than the original';
  return 'Much worse than the original';
}
// Heights you can make it smaller to (never bigger than it is: that only makes the file larger).
const HEIGHTS = [2160, 1440, 1080, 720, 576, 480, 360];
function heightChoices(info) {
  const h = info && info.video ? info.video.height : 0;
  return HEIGHTS.filter((x) => x < h - 8);
}
// The picture's new size: the height asked for, the width to match (even numbers; the shape kept).
function outSize(info, height) {
  const v = info.video;
  if (!height || height >= v.height) return { width: v.width, height: v.height, scaled: false };
  const w = Math.max(2, Math.round((v.width * height) / v.height / 2) * 2);
  return { width: w, height: Math.round(height / 2) * 2, scaled: true };
}
// Which way the card can read this video (NVIDIA's decoder takes these; others are read by the processor).
function cardCanRead(info) {
  const v = info.video;
  if (/^(hevc|vp9|av1|mpeg2video|vc1)$/.test(v.codec)) return !/444|422/.test(v.pix);
  if (v.codec === 'h264') return v.bits === 8 && /^yuvj?420p$|^nv12$/.test(v.pix || 'yuv420p');
  return false;
}

/**
 * The ffmpeg settings for the picture. enc: { codec ('h264'|'hevc'|'av1'), hw ('nvenc'|'cpu') }, q: the setting
 * (NVENC's constant quality, or x264/x265's CRF: lower is better and bigger). → [args…]
 */
function videoArgs(enc, q) {
  const qs = String(Math.round(q));
  if (enc.hw === 'nvenc') {
    const a = ['-c:v', CODECS[enc.codec].nvenc, '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', qs, '-b:v', '0',
      '-spatial_aq', '1', '-temporal_aq', '1', '-rc-lookahead', '32'];
    if (enc.codec === 'hevc') a.push('-profile:v', 'main10', '-bf', '3', '-b_ref_mode', 'middle');
    if (enc.codec === 'h264') a.push('-profile:v', 'high', '-bf', '3', '-b_ref_mode', 'middle');
    if (enc.codec === 'av1') a.push('-bf', '3');
    return a;
  }
  if (enc.codec === 'hevc') return ['-c:v', 'libx265', '-preset', 'medium', '-crf', qs, '-x265-params', 'log-level=error'];
  return ['-c:v', 'libx264', '-preset', 'slow', '-crf', qs];
}
// The pixel format each makes: 10-bit for HEVC and AV1 (smoother gradients, smaller files), 8-bit for H.264 (10-bit
// H.264 doesn't play on most TVs).
function pixFor(enc) { return enc.codec === 'h264' ? (enc.hw === 'nvenc' ? 'nv12' : 'yuv420p') : (enc.hw === 'nvenc' ? 'p010le' : 'yuv420p10le'); }
// Where the quality search starts and the range it can go (lower = better).
function qRange(enc) { return enc.hw === 'nvenc' ? { lo: 14, hi: 42, start: enc.codec === 'h264' ? 25 : 27 } : { lo: 12, hi: 38, start: enc.codec === 'h264' ? 21 : 24 }; }

/**
 * The input and filter part, for the card (gpu: decode, resize and convert on the card) or the processor.
 * → { pre: [args before -i], vf: 'filter chain' }
 */
function pictureArgs(info, size, enc, gpu) {
  const pix = pixFor(enc);
  const v = info.video;
  if (gpu) {
    const f = [];
    if (v.interlaced) f.push('bwdif_cuda=mode=send_frame', 'setfield=prog');
    f.push('scale_cuda=' + (size.scaled ? size.width + ':' + size.height + ':interp_algo=lanczos:' : '') + 'format=' + pix);
    return { pre: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'], vf: f.join(',') };
  }
  const f = [];
  if (v.interlaced) f.push('bwdif=mode=send_frame', 'setfield=prog');
  if (size.scaled) f.push('scale=' + size.width + ':' + size.height + ':flags=lanczos');
  f.push('format=' + pix);
  return { pre: [], vf: f.join(',') };
}

/**
 * Which tracks go along and how. container: 'mkv' | 'mp4'. Everything is copied into .mkv. Into .mp4: text subtitles
 * become MP4's own kind, picture subtitles (Blu-ray / DVD) can't go (said in `dropped`), and sound MP4 can't hold is
 * made into AAC. → { args: [...], dropped: ['2 picture subtitles'], audioRemade: bool }
 */
function streamArgs(info, container, covers, codec) {
  const a = ['-map', '0:' + info.video.stream];
  const dropped = [];
  let audioRemade = false;
  info.audio.forEach((s, i) => {
    a.push('-map', '0:' + s.stream);
    const mp4ok = /^(aac|ac3|eac3|mp3|opus|alac|flac)$/.test(s.codec);
    if (container === 'mp4' && !mp4ok) { a.push('-c:a:' + i, 'aac', '-b:a:' + i, '192k'); audioRemade = true; } else a.push('-c:a:' + i, 'copy');
  });
  let si = 0, pictureSubs = 0;
  info.subs.forEach((s) => {
    if (container === 'mp4' && !s.text) { pictureSubs++; return; }
    // (.mkv can't hold MP4's own kind of text subtitle, mov_text: copied as it is, ffmpeg stops with "Error while
    // filtering: Function not implemented". It becomes SRT, which .mkv holds; everything else is copied.)
    a.push('-map', '0:' + s.stream, '-c:s:' + si, container === 'mp4' ? 'mov_text' : /^(mov_text|tx3g|text)$/.test(s.codec) ? 'srt' : 'copy');
    si++;
  });
  if (pictureSubs) dropped.push(pictureSubs + (pictureSubs === 1 ? ' picture subtitle track' : ' picture subtitle tracks') + ' (MP4 can’t hold them; .mkv can)');
  // The cover picture, as a cover: in .mp4 a picture track marked as the cover; in .mkv an attachment again (saved
  // beforehand as `covers`: [{ file, filename, mimetype }]), or it would come out as a second video track.
  if (container === 'mp4') info.pics.forEach((p, i) => { a.push('-map', '0:' + p, '-c:v:' + (i + 1), 'copy', '-disposition:v:' + (i + 1), 'attached_pic'); });
  if (container === 'mkv') {
    if (info.attachments) a.push('-map', '0:t?', '-c:t', 'copy');
    (covers || []).forEach((c, k) => {
      const at = (info.attachments || 0) + k;
      a.push('-attach', c.file, '-metadata:s:t:' + at, 'mimetype=' + c.mimetype, '-metadata:s:t:' + at, 'filename=' + c.filename);
    });
  } else if (info.attachments) dropped.push('fonts for styled subtitles');
  a.push('-map_metadata', '0', '-map_chapters', '0');
  if (container === 'mp4') a.push('-movflags', '+faststart');
  // HEVC in .mp4 labelled the way Apple's devices (and the Plex apps on them) need, or they won't play it.
  if (container === 'mp4' && codec === 'hevc') a.push('-tag:v:0', 'hvc1');
  if (container === 'mp4' && codec === 'av1') a.push('-tag:v:0', 'av01');
  return { args: a, dropped, audioRemade };
}

// The new file's name: "Episode (HEVC 720p).mkv" next to the original, or the same name in another folder.
function outputName(src, o) {
  const ext = '.' + (o.container || 'mkv');
  const base = path.basename(src, path.extname(src));
  if (o.folder) return path.join(o.folder, base + ext);
  const tag = [CODECS[o.codec].name, o.height ? o.height + 'p' : ''].filter(Boolean).join(' ');
  return path.join(path.dirname(src), base + ' (' + tag + ')' + ext);
}

/**
 * Pure: from the settings tried (points: [{ q, vmaf, worst, kbps }]), the next one to try, or the answer.
 * Lower q is better. The answer is the highest q (smallest file) whose average and worst moment reach the target.
 * → { next: q } | { pick: point | null }
 */
function nextTry(points, target, range) {
  const ok = (p) => p.vmaf >= target.vmaf && p.worst >= target.worst;
  const good = points.filter(ok).sort((a, b) => b.q - a.q);
  const bad = points.filter((p) => !ok(p)).sort((a, b) => a.q - b.q);
  const hiGood = good[0], loBad = bad[0];
  if (!points.length) return { next: range.start };
  if (hiGood && loBad && loBad.q - hiGood.q <= 1) return { pick: hiGood };
  if (points.length >= 12) return { pick: hiGood || null };
  if (hiGood && loBad) {
    // Between the two, a step guessed from how fast the score falls.
    const span = loBad.q - hiGood.q;
    const need = hiGood.vmaf - target.vmaf, fall = hiGood.vmaf - loBad.vmaf;
    let step = fall > 0 ? Math.round((span * need) / fall) : Math.floor(span / 2);
    step = Math.max(1, Math.min(span - 1, step));
    return { next: hiGood.q + step };
  }
  if (hiGood) { // everything tried is good enough: try smaller
    if (hiGood.q >= range.hi) return { pick: hiGood };
    const gap = hiGood.vmaf - target.vmaf;
    return { next: Math.min(range.hi, hiGood.q + Math.max(2, Math.min(8, Math.round(gap * 1.6)))) };
  }
  // nothing good enough yet: try better, unless more bits have stopped helping (a smaller picture can't get back the
  // detail it lost, however good the setting)
  if (loBad.q <= range.lo) return { pick: null };
  if (bad.length >= 2) {
    const slope = (bad[0].vmaf - bad[1].vmaf) / (bad[1].q - bad[0].q);
    if (slope < 0.15 || (target.vmaf - bad[0].vmaf) / Math.max(slope, 1e-6) > bad[0].q - range.lo) return { pick: null };
  }
  const gap = target.vmaf - loBad.vmaf;
  return { next: Math.max(range.lo, loBad.q - Math.max(2, Math.min(8, Math.round(gap * 1.6)))) };
}

// ---- The card ----
let encodersSeen = null;
// Which of the card's encoders work here (a tiny test picture through each; remembered).
async function encoders() {
  if (encodersSeen) return encodersSeen;
  const out = { h264: false, hevc: false, av1: false, gpu: '' };
  await Promise.all(Object.keys(CODECS).map(async (c) => {
    const args = ['-f', 'lavfi', '-i', 'color=c=gray:s=320x240:d=0.2', '-c:v', CODECS[c].nvenc].concat(c === 'h264' ? [] : ['-pix_fmt', 'p010le']).concat(['-f', 'null', '-']);
    out[c] = await ffmpeg(args, { timeoutMs: 20000 }).then(() => true, () => false);
  }));
  if (out.h264 || out.hevc) {
    out.gpu = await new Promise((resolve) => {
      const c = spawn('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], { windowsHide: true });
      let s = '';
      c.stdout.on('data', (d) => { s += d; });
      c.on('error', () => resolve(''));
      c.on('close', () => resolve(s.split(/\r?\n/)[0].trim()));
    });
  }
  encodersSeen = out;
  return out;
}
// Which way to make it: on the card when it can, else the processor (not AV1: far too slow there).
async function pickEncoder(codec) {
  const e = await encoders();
  if (e[codec]) return { codec, hw: 'nvenc' };
  if (CODECS[codec].cpu) return { codec, hw: 'cpu' };
  return null;
}

// ---- Looking at a video ----
const infoCache = new Map();
async function info(file) {
  const st = await fsp.stat(file);
  const key = file + '|' + st.size + '|' + st.mtimeMs;
  if (infoCache.has(key)) return infoCache.get(key);
  const log = await ffmpeg(['-protocol_whitelist', 'file', '-i', file], { anyExit: true, timeoutMs: 60000 });
  const i = parseInfo(log);
  if (!i) throw new Error('[NO_VIDEO] This file has no picture Shelf can read.');
  // Interlaced or not, when the file doesn't say (AVI, MPEG, some TS): a few hundred frames looked at.
  if (!i.video.fieldKnown) i.video.interlaced = await looksInterlaced(file, i).catch(() => false);
  i.bytes = st.size;
  i.file = file;
  infoCache.set(key, i);
  return i;
}
// ffmpeg's interlace detector over ~300 frames from a tenth of the way in: "Multi frame detection: TFF: 280 BFF: 0
// Progressive: 12 Undetermined: 8".
async function looksInterlaced(file, inf) {
  const log = await ffmpeg(['-protocol_whitelist', 'file', '-ss', String(Math.round(inf.duration * 0.1)), '-i', file, '-map', '0:' + inf.video.stream, '-frames:v', '300', '-vf', 'idet', '-an', '-f', 'null', '-'], { timeoutMs: 60000 });
  return parseIdet(log);
}
function parseIdet(log) {
  // (The last report: ffmpeg can print an empty one first, when the filters are set up again.)
  const all = String(log || '').match(/Multi frame detection:\s*TFF:\s*\d+\s*BFF:\s*\d+\s*Progressive:\s*\d+/g);
  const m = all && /TFF:\s*(\d+)\s*BFF:\s*(\d+)\s*Progressive:\s*(\d+)/.exec(all[all.length - 1]);
  return !!m && Number(m[1]) + Number(m[2]) > Number(m[3]) * 2 && Number(m[1]) + Number(m[2]) >= 20;
}

// The picture's packets: how big it is, and how much each moment of it takes (the rest, sound and subtitles, is
// copied as it is). Reads the whole file once, without decoding anything.
async function packets(file, inf) {
  const r = await ffmpeg(['-protocol_whitelist', 'file', '-i', file, '-map', '0:' + inf.video.stream, '-c', 'copy', '-f', 'framecrc', '-'], { timeoutMs: 900000, stdout: true });
  const pk = parseFramecrc(r.out);
  return pk.total ? pk : null;
}

// Samples of the original, kept losslessly (exact frames) in a temporary folder for this video. Five 6-second
// moments spread through it. (Shorter ones mislead: each made sample starts with a whole picture, which costs a lot.)
const SAMPLE = 6, SAMPLES = 5;
function sampleTimes(duration) {
  if (duration <= SAMPLE * SAMPLES * 1.5) return [{ at: 0, len: Math.max(1, duration) }];
  const out = [];
  for (let i = 0; i < SAMPLES; i++) out.push({ at: Math.round(duration * (0.05 + (0.9 * (i + 0.5)) / SAMPLES) * 10) / 10, len: SAMPLE });
  return out;
}
const work = new Map();
async function workDir(file) {
  if (work.has(file)) return work.get(file);
  const d = path.join(os.tmpdir(), 'shelf-convert', crypto.createHash('sha1').update(file).digest('hex').slice(0, 12));
  await fsp.mkdir(d, { recursive: true });
  work.set(file, d);
  return d;
}
async function samples(file, inf) {
  const dir = await workDir(file);
  const times = sampleTimes(inf.duration);
  const v = inf.video;
  return Promise.all(times.map(async (t, i) => {
    const f = path.join(dir, 'ref' + i + '.mkv');
    if (!fs.existsSync(f)) {
      const tmp = f + '.part.mkv';
      const vf = v.interlaced ? ['-vf', 'bwdif=mode=send_frame,setfield=prog'] : [];
      await ffmpeg(['-y', '-protocol_whitelist', 'file', '-ss', String(t.at), '-t', String(t.len), '-i', file, '-map', '0:' + v.stream].concat(vf, ['-c:v', 'ffv1', '-an', '-sn', tmp]), { timeoutMs: 180000 });
      await fsp.rename(tmp, f);
    }
    return { file: f, len: t.len, at: t.at };
  }));
}
// One sample made at a setting, and how it compares. → { bytes, vmaf, file }
async function trySample(ref, inf, size, enc, q, keep) {
  const dir = path.dirname(ref.file);
  const out = path.join(dir, enc.codec + '-' + enc.hw + '-' + size.height + '-' + q + '-' + path.basename(ref.file));
  const deint = Object.assign({}, inf, { video: Object.assign({}, inf.video, { interlaced: false }) }); // samples are deinterlaced already
  const pic = pictureArgs(deint, size, enc, false);
  await ffmpeg(['-y', '-protocol_whitelist', 'file', '-i', ref.file, '-vf', pic.vf].concat(videoArgs(enc, q), ['-an', out]), { timeoutMs: 300000 });
  const bytes = (await fsp.stat(out)).size;
  const vmaf = await score(out, ref.file, inf, size);
  if (!keep) await fsp.unlink(out).catch(() => {});
  return { bytes, vmaf, file: out };
}
// Samples are tried three at a time (the card makes several at once; the comparing is shared out over the processor).
const AT_ONCE = 3;
async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
// VMAF of a made sample against the original sample (made smaller ones are scaled back up, so the loss of detail
// from a smaller picture counts too).
async function score(made, ref, inf, size) {
  const W = inf.video.width, H = inf.video.height;
  const up = size.scaled ? 'scale=' + W + ':' + H + ':flags=bicubic,' : '';
  const threads = Math.max(1, Math.min(4, Math.floor((os.cpus().length - 2) / AT_ONCE)));
  const log = await ffmpeg(['-protocol_whitelist', 'file', '-i', made, '-protocol_whitelist', 'file', '-i', ref, '-lavfi',
    '[0:v]' + up + 'setpts=PTS-STARTPTS,format=yuv420p[a];[1:v]setpts=PTS-STARTPTS,format=yuv420p[b];[a][b]libvmaf=n_threads=' + threads + ':n_subsample=2',
    '-f', 'null', '-'], { timeoutMs: 300000 });
  const m = /VMAF score: ([\d.]+)/.exec(log);
  if (!m) throw new Error('Couldn’t compare the sample with the original.');
  return Number(m[1]);
}
// One moment as a picture (a data: URL), shown at its real shape. made: a made sample (scaled up to the original's
// size, as a TV would), or null for the original.
async function frameOf(ref, made, inf, name) {
  const at = String(Math.max(0, Math.min(ref.len - 0.5, ref.len / 2)));
  const out = path.join(path.dirname(ref.file), name + '.png');
  const W = inf.video.width, H = inf.video.height;
  const sar = inf.video.sar && Math.abs(inf.video.sar - 1) > 0.01 ? ',scale=' + Math.round((W * inf.video.sar) / 2) * 2 + ':' + H + ':flags=bicubic,setsar=1' : '';
  await ffmpeg(['-y', '-protocol_whitelist', 'file', '-ss', at, '-i', made || ref.file, '-frames:v', '1', '-vf', (made ? 'scale=' + W + ':' + H + ':flags=bicubic,' : '') + 'format=rgb24' + sar, out], { timeoutMs: 60000 });
  const url = 'data:image/png;base64,' + (await fsp.readFile(out)).toString('base64');
  await fsp.unlink(out).catch(() => {});
  return url;
}

// How fast the whole video will go: 30 seconds from the middle made the real way (to nowhere), timed from ffmpeg's own
// progress so starting up doesn't count. Tries the card first; falls back to the processor reading it.
// → { speed (× real time) | null, gpu }
async function pace(file, inf, size, enc, q) {
  const len = Math.min(30, inf.duration);
  const at = Math.max(0, inf.duration / 2 - len / 2);
  const go = async (gpu) => {
    const pic = pictureArgs(inf, size, enc, gpu);
    let first = null, last = null;
    await ffmpeg(pic.pre.concat(['-protocol_whitelist', 'file', '-ss', String(at), '-t', String(len), '-i', file, '-map', '0:' + inf.video.stream, '-vf', pic.vf], videoArgs(enc, q),
      ['-an', '-progress', 'pipe:1', '-nostats', '-f', 'null', '-']), { timeoutMs: 300000, progress: (s) => {
      const now = Date.now();
      if (s > 0 && !first) first = { s, now }; else if (first) last = { s, now };
    } });
    return first && last && last.now > first.now ? (last.s - first.s) / ((last.now - first.now) / 1000) : null;
  };
  if (enc.hw === 'nvenc' && cardCanRead(inf)) {
    try { return { speed: await go(true), gpu: true }; } catch (e) { if (e.stopped) throw e; }
  }
  return { speed: await go(false).catch((e) => { if (e.stopped) throw e; return null; }), gpu: false };
}

/**
 * How it would come out, at each of the three qualities (they share the samples tried, so the three cost little more
 * than one). opts: { codec, height (0 = as it is), startQ (a setting to start from, e.g. the last episode's),
 * pictures (false: skip the comparison pictures) }. onStep(text, fraction) says what's happening. → {
 *   levels: { same|close|small: { q, vmaf, worst, words, bytes (the whole file, about), saves (fraction; negative =
 *     bigger), notMet (even the best setting doesn't reach it), picture (data: URL of the moment, made this way) } },
 *   original (data: URL of the same moment in the original), before (bytes now), tries: [{ q, vmaf, worst, bytes }],
 *   enc, size, gpu (the card does it all), seconds (about how long the whole video takes), speed, info }
 */
async function estimate(file, opts, onStep) {
  const step = onStep || (() => {});
  opts = opts || {};
  const inf = await info(file);
  const enc = await pickEncoder(opts.codec);
  if (!enc) throw new Error('[NO_ENCODER] ' + CODECS[opts.codec].name + ' needs a newer graphics card (an NVIDIA RTX 40-series or newer).');
  if (enc.codec === 'h264' && inf.video.hdr) throw new Error('[HDR] This video is HDR; H.264 can’t keep that. Pick HEVC or AV1.');
  const size = outSize(inf, Number(opts.height) || 0);
  const range = Object.assign({}, qRange(enc));
  if (opts.startQ >= range.lo && opts.startQ <= range.hi) range.start = Math.round(opts.startQ);
  step('Reading the video…', 0.02);
  const pkP = (inf.packets !== undefined ? Promise.resolve(inf.packets) : packets(file, inf).catch(() => null)).then((p) => { inf.packets = p; return p; });
  const refs = await samples(file, inf);
  const refSecs = refs.reduce((a, r) => a + r.len, 0);
  const pk = await pkP;
  // What the original spends on the same moments: the new size is the original picture's size times how much
  // smaller the samples came out (busy moments are big in both, so this holds far better than seconds × bitrate:
  // measured within 2% of the real thing, where seconds × bitrate was 15–30% out).
  const origSample = pk ? refs.reduce((a, r) => a + bytesBetween(pk, r.at, r.at + r.len), 0) : 0;
  const origVideo = pk ? pk.total : inf.bytes * 0.9;
  const rest = Math.max(0, inf.bytes - origVideo);
  const wholeVideo = (bytes) => (origSample > 0 ? (bytes / origSample) * origVideo : (bytes / refSecs) * inf.duration);
  // Settings tried, remembered for this video, format and size (so switching back and forth is instant).
  inf.tried = inf.tried || {};
  const key = enc.codec + enc.hw + size.height;
  const tries = inf.tried[key] = inf.tried[key] || [];
  const order = ['close', 'same', 'small'];
  for (const lv of order) {
    for (let k = 0; k < 5; k++) { // (at most five new tries for each quality)
      const n = nextTry(tries, QUALITY[lv], range);
      if ('pick' in n) break;
      if (tries.some((t) => t.q === n.next)) break;
      step('Trying setting ' + n.next + ' (' + (tries.length + 1) + ')…', Math.min(0.85, 0.08 + tries.length * 0.11));
      const rs = await mapLimit(refs, AT_ONCE, (r) => trySample(r, inf, size, enc, n.next, false));
      const bytes = rs.reduce((a, r) => a + r.bytes, 0);
      tries.push({ q: n.next, vmaf: avg(rs.map((r) => r.vmaf)), worst: Math.min.apply(null, rs.map((r) => r.vmaf)), video: wholeVideo(bytes), each: rs.map((r) => r.vmaf) });
    }
  }
  const levels = {};
  for (const lv of order) {
    let pick = nextTry(tries, QUALITY[lv], range).pick;
    const notMet = !pick;
    if (!pick) pick = tries.slice().sort((a, b) => a.q - b.q)[0];
    const bytes = Math.round(pick.video + rest);
    levels[lv] = { q: pick.q, vmaf: round1(pick.vmaf), worst: round1(pick.worst), words: describe(pick.vmaf), notMet, bytes, saves: 1 - bytes / inf.bytes, picture: null, each: pick.each };
  }
  // Pictures of one moment (the hardest one for "Very close": the sample that scored lowest), from the original and
  // made each way, to see the difference for yourself.
  let original = null;
  if (opts.pictures !== false) {
    step('Making pictures to compare…', 0.9);
    const e = levels.close.each, hard = e.indexOf(Math.min.apply(null, e));
    original = await frameOf(refs[hard], null, inf, 'look-original').catch(() => null);
    const qs = Array.from(new Set(order.map((lv) => levels[lv].q)));
    const pics = {};
    await mapLimit(qs, AT_ONCE, async (q) => {
      const made = await trySample(refs[hard], inf, size, enc, q, true).catch(() => null);
      if (!made) return;
      pics[q] = await frameOf(refs[hard], made.file, inf, 'look-' + q).catch(() => null);
      await fsp.unlink(made.file).catch(() => {});
    });
    for (const lv of order) levels[lv].picture = pics[levels[lv].q] || null;
  }
  for (const lv of order) delete levels[lv].each;
  // How long: half a minute of the real thing, made the way the whole video will be (this also finds out whether
  // the card can read this video).
  step('Timing it…', 0.97);
  const p = await pace(file, inf, size, enc, levels.close.q);
  return {
    levels, original, before: inf.bytes,
    tries: tries.slice().sort((a, b) => a.q - b.q).map((t) => ({ q: t.q, vmaf: round1(t.vmaf), worst: round1(t.worst), bytes: Math.round(t.video + rest) })),
    enc, size, gpu: p.gpu,
    seconds: p.speed ? Math.round(inf.duration / p.speed + 2) : null, speed: p.speed ? round1(p.speed) : null,
    info: summary(inf)
  };
}
function avg(a) { return a.reduce((x, y) => x + y, 0) / (a.length || 1); }
function round1(x) { return Math.round(x * 10) / 10; }
// What the window shows about the original.
function summary(inf) {
  const v = inf.video;
  return {
    codec: v.codec, width: v.width, height: v.height, fps: v.fps, bits: v.bits, hdr: v.hdr, interlaced: v.interlaced,
    duration: inf.duration, bytes: inf.bytes, kbps: inf.kbps, audio: inf.audio.length, subs: inf.subs.length,
    pictureSubs: inf.subs.filter((s) => !s.text).length, container: inf.container, heights: heightChoices(inf)
  };
}

/**
 * The whole video. opts: { codec, height, q (from estimate), container ('mkv'|'mp4'), out (where it goes),
 * mustShrink (throw the copy away if it isn't smaller) }. onProgress(fraction, secondsLeft).
 * → { out, bytes, before, dropped, gpu }
 */
async function convert(file, opts, onProgress) {
  const prog = onProgress || (() => {});
  const inf = await info(file);
  const enc = await pickEncoder(opts.codec);
  if (!enc) throw new Error('[NO_ENCODER] ' + CODECS[opts.codec].name + ' needs a newer graphics card (an NVIDIA RTX 40-series or newer).');
  const size = outSize(inf, Number(opts.height) || 0);
  const container = opts.container === 'mp4' ? 'mp4' : 'mkv';
  if (enc.codec === 'h264' && inf.video.hdr) throw new Error('[HDR] This video is HDR; H.264 can’t keep that. Pick HEVC or AV1.');
  let out = opts.out || outputName(file, { codec: opts.codec, height: size.scaled ? size.height : 0, folder: opts.folder, container });
  if (path.resolve(out).toLowerCase() === path.resolve(file).toLowerCase()) {
    if (!opts.folder) throw new Error('[SAME_FILE] The new file can’t replace the original while it’s being read. Pick another name or folder.');
    out = outputName(file, { codec: opts.codec, height: size.scaled ? size.height : 0, container }); // same folder picked: the tagged name
  }
  await fsp.mkdir(path.dirname(out), { recursive: true });
  out = await freeName(out);
  const tmp = path.join(path.dirname(out), '.shelf-converting-' + crypto.randomBytes(4).toString('hex') + path.extname(out));
  // A Matroska file's cover, saved so the copy can have it as a cover again.
  let coverDir = null, covers = [];
  if (container === 'mkv' && inf.pics.length) {
    const at = require('./audiotracks');
    coverDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'shelf-covers-'));
    covers = await at.list(file).then((l) => at.coversOf(file, l, coverDir)).catch(() => []);
  }
  const streams = streamArgs(inf, container, covers, enc.codec);
  const started = Date.now();
  const run = (gpu) => {
    const pic = pictureArgs(inf, size, enc, gpu);
    const args = ['-y'].concat(pic.pre, ['-protocol_whitelist', 'file', '-i', file], streams.args, ['-filter:v:0', pic.vf], videoArgs(enc, opts.q).map((a, i, arr) => (a === '-c:v' ? '-c:v:0' : a)),
      ['-max_muxing_queue_size', '4096', '-progress', 'pipe:1', '-nostats', tmp]);
    return ffmpeg(args, { timeoutMs: Math.max(3600e3, inf.duration * 20e3), progress: (s) => {
      const f = Math.min(1, s / (inf.duration || 1));
      const el = (Date.now() - started) / 1000;
      prog(f, f > 0.02 ? Math.round((el / f) * (1 - f)) : null);
    } });
  };
  let gpu = enc.hw === 'nvenc' && cardCanRead(inf);
  try {
    try {
      await run(gpu);
    } catch (e) {
      if (e.stopped || !gpu) throw e;
      gpu = false; // the card couldn't read it after all: the processor reads, the card still makes it
      await run(false);
    }
    // Checked before it counts: as long as the original, with the same tracks.
    infoCache.clear();
    const got = await info(tmp).catch(() => null);
    const wantAudio = inf.audio.length;
    if (!got || Math.abs(got.duration - inf.duration) > Math.max(2, inf.duration * 0.01) || got.audio.length !== wantAudio) {
      throw new Error('[CHECK] The new copy didn’t come out right (' + (!got ? 'it can’t be read' : got.audio.length !== wantAudio ? 'a sound track is missing' : 'it’s ' + Math.round(got.duration) + ' s long, not ' + Math.round(inf.duration) + ' s') + '), so it was removed. The original is untouched.');
    }
    const bytes = (await fsp.stat(tmp)).size;
    if (opts.mustShrink && bytes >= inf.bytes) {
      throw new Error('[BIGGER] It came out ' + mb(bytes) + ', not smaller than the original (' + mb(inf.bytes) + '), so it was thrown away. The original is untouched.');
    }
    // Never over a file that's there (one could have appeared while this ran).
    try { await fsp.link(tmp, out); } catch (e) {
      if (e.code === 'EEXIST') { out = await freeName(out); await fsp.link(tmp, out); } else await fsp.rename(tmp, out);
    }
    return { out, bytes, before: inf.bytes, dropped: streams.dropped, gpu, enc };
  } finally {
    await fsp.unlink(tmp).catch(() => {});
    if (coverDir) await fsp.rm(coverDir, { recursive: true, force: true }).catch(() => {});
  }
}
// "Name.mkv", or "Name 2.mkv" (3, 4…) when that's taken.
async function freeName(p) {
  const ext = path.extname(p), base = p.slice(0, p.length - ext.length);
  for (let n = 1; n < 1000; n++) {
    const c = n === 1 ? p : base + ' ' + n + ext;
    if (!(await fsp.stat(c).then(() => true, () => false))) return c;
  }
  throw new Error('No free name for ' + path.basename(p));
}
function mb(b) { return (b / 1e6 >= 1000 ? (b / 1e9).toFixed(2) + ' GB' : Math.round(b / 1e6) + ' MB'); }

// The temporary samples, removed (when the window closes, and when Shelf quits).
async function cleanup(file) {
  const dirs = file ? [work.get(file)].filter(Boolean) : Array.from(work.values());
  for (const d of dirs) await fsp.rm(d, { recursive: true, force: true }).catch(() => {});
  if (file) work.delete(file); else work.clear();
}

module.exports = {
  parseInfo, parseIdet, parseFramecrc, bytesBetween, describe, heightChoices, outSize, cardCanRead, videoArgs, pictureArgs, streamArgs, outputName, nextTry,
  sampleTimes, CODECS, QUALITY,
  encoders, info: (f) => info(f).then(summary), estimate, convert, cancel, cleanup,
  _setFfmpeg: (p) => { ffmpegOverride = p; }
};
