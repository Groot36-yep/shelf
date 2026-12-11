// Convert Videos (desktop/videoconvert.js): reading what's in a video, the choices (sizes, encoder settings, which
// tracks go along), finding the right setting from what was tried, and real conversions of small generated videos
// (on the graphics card when there is one). node tests/videoconvert.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const V = require('../desktop/videoconvert');

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };
const FF = require('ffmpeg-static');
const ff = (args) => execFileSync(FF, ['-loglevel', 'error', '-y'].concat(args));
const describe = (f) => spawnSync(FF, ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr;

const LOG_OTGW = [
  "Input #0, matroska,webm, from 'Over the Garden Wall S01E01.mkv':",
  '  Duration: 00:11:14.48, start: 0.000000, bitrate: 943 kb/s',
  '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1280x720, SAR 1:1 DAR 16:9, 23.98 fps, 23.98 tbr, 1k tbn (default)',
  '  Stream #0:1(eng): Audio: aac (LC), 48000 Hz, stereo, fltp',
  '  Stream #0:2(eng): Subtitle: subrip',
  '  Stream #0:3(eng): Subtitle: hdmv_pgs_subtitle, 1920x1080',
  '  Stream #0:4: Video: mjpeg (Progressive), yuvj444p(pc, bt470bg/unknown/unknown), 217x118, 90k tbr, 90k tbn (attached pic)',
  '  Stream #0:5: Attachment: ttf',
  "At least one output file must be specified"
].join('\n');
const LOG_PAL = [
  "Input #0, matroska,webm, from 'Mythbusters S01 E01.mkv':",
  '  Duration: 00:49:30.02, start: 0.000000, bitrate: 1164 kb/s',
  '  Stream #0:0: Video: h264 (Main), yuv420p(tv, smpte170m/bt470bg/bt709, top first), 720x576 [SAR 64:45 DAR 16:9], 25 fps, 25 tbr, 1k tbn (default)',
  '  Stream #0:1(eng): Audio: ac3, 48000 Hz, stereo, fltp (default)'
].join('\n');
const LOG_HDR = [
  "Input #0, matroska,webm, from 'Film.mkv':",
  '  Duration: 02:01:00.00, start: 0.000000, bitrate: 20000 kb/s',
  '  Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv, bt2020nc/bt2020/smpte2084), 3840x2160, 23.98 fps, 23.98 tbr, 1k tbn (default)',
  '  Stream #0:1(eng): Audio: truehd, 48000 Hz, 7.1, s32 (24 bit) (default)'
].join('\n');

(async () => {
  await check('reads the picture, sound, subtitles, cover and attachments', () => {
    const i = V.parseInfo(LOG_OTGW);
    assert.strictEqual(i.duration, 674.48);
    assert.strictEqual(i.kbps, 943);
    assert.deepStrictEqual([i.video.stream, i.video.codec, i.video.width, i.video.height, i.video.bits, i.video.interlaced, i.video.hdr], [0, 'h264', 1280, 720, 8, false, false]);
    assert.deepStrictEqual(i.pics, [4]);
    assert.deepStrictEqual(i.audio, [{ stream: 1, codec: 'aac' }]);
    assert.deepStrictEqual(i.subs.map((s) => [s.stream, s.text]), [[2, true], [3, false]]);
    assert.strictEqual(i.attachments, 1);
    const p = V.parseInfo(LOG_PAL);
    assert.ok(p.video.interlaced);
    assert.ok(Math.abs(p.video.sar - 64 / 45) < 1e-9);
    const h = V.parseInfo(LOG_HDR);
    assert.deepStrictEqual([h.video.bits, h.video.hdr, h.video.pix], [10, true, 'yuv420p10le']);
    assert.strictEqual(V.parseInfo('Input #0, wav\n  Stream #0:0: Audio: pcm_s16le'), null);
    assert.strictEqual(V.parseIdet('[Parsed_idet_0 @ 0] Multi frame detection: TFF:          280 BFF:            0 Progressive:           12 Undetermined:            8'), true);
    assert.strictEqual(V.parseIdet('[Parsed_idet_0 @ 0] Multi frame detection: TFF:            3 BFF:            0 Progressive:          290 Undetermined:            7'), false);
  });

  await check('offers only smaller sizes, keeping the shape (even numbers)', () => {
    const i = V.parseInfo(LOG_OTGW);
    assert.deepStrictEqual(V.heightChoices(i), [576, 480, 360]);
    assert.deepStrictEqual(V.outSize(i, 480), { width: 854, height: 480, scaled: true });
    assert.deepStrictEqual(V.outSize(i, 0), { width: 1280, height: 720, scaled: false });
    assert.deepStrictEqual(V.outSize(i, 1080), { width: 1280, height: 720, scaled: false }, 'never bigger than it is');
    // A stretched PAL picture keeps its stretch (the pixel shape is kept by ffmpeg).
    assert.deepStrictEqual(V.outSize(V.parseInfo(LOG_PAL), 480), { width: 600, height: 480, scaled: true });
  });

  await check('the card reads the usual kinds; others are read by the processor', () => {
    assert.ok(V.cardCanRead(V.parseInfo(LOG_OTGW)));
    assert.ok(V.cardCanRead(V.parseInfo(LOG_HDR)));
    const x = V.parseInfo(LOG_OTGW); x.video.codec = 'mpeg4';
    assert.ok(!V.cardCanRead(x), 'Xvid / DivX');
    const t = V.parseInfo(LOG_OTGW); t.video.pix = 'yuv420p10le'; t.video.bits = 10;
    assert.ok(!V.cardCanRead(t), '10-bit H.264');
  });

  await check('encoder settings: constant quality on the card, 10-bit HEVC, 8-bit H.264; deinterlaced, resized', () => {
    const hevc = V.videoArgs({ codec: 'hevc', hw: 'nvenc' }, 28).join(' ');
    assert.match(hevc, /-c:v hevc_nvenc .*-preset p5 -multipass qres .*-rc vbr -cq 28 -b:v 0/);
    assert.match(hevc, /-spatial_aq 1 -aq-strength 6/);
    assert.match(hevc, /-profile:v main10 -bf 3 -b_ref_mode middle/);
    assert.match(V.videoArgs({ codec: 'h264', hw: 'nvenc' }, 25).join(' '), /h264_nvenc .*-profile:v high/);
    assert.match(V.videoArgs({ codec: 'hevc', hw: 'cpu' }, 24).join(' '), /libx265 .*-crf 24/);
    const pal = V.parseInfo(LOG_PAL);
    const g = V.pictureArgs(pal, V.outSize(pal, 480), { codec: 'hevc', hw: 'nvenc' }, true);
    assert.deepStrictEqual(g.pre, ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda']);
    assert.strictEqual(g.vf, 'bwdif_cuda=mode=send_frame,setfield=prog,scale_cuda=600:480:interp_algo=lanczos:format=p010le');
    const c = V.pictureArgs(pal, V.outSize(pal, 0), { codec: 'h264', hw: 'nvenc' }, false);
    assert.strictEqual(c.vf, 'bwdif=mode=send_frame,setfield=prog,format=nv12');
  });

  await check('tracks: everything into .mkv (cover as an attachment); .mp4 drops picture subtitles and fonts, says so', () => {
    const i = V.parseInfo(LOG_OTGW);
    const mkv = V.streamArgs(i, 'mkv', [{ file: 'c.jpg', filename: 'cover.jpg', mimetype: 'image/jpeg' }]);
    assert.deepStrictEqual(mkv.dropped, []);
    const a = mkv.args.join(' ');
    assert.match(a, /-map 0:0 -map 0:1 -c:a:0 copy -map 0:2 -c:s:0 copy -map 0:3 -c:s:1 copy/);
    assert.match(a, /-map 0:t\? -c:t copy -attach c\.jpg -metadata:s:t:1 mimetype=image\/jpeg -metadata:s:t:1 filename=cover\.jpg/);
    assert.doesNotMatch(a, /0:4/, 'the cover is attached, not copied as a second picture');
    const mp4 = V.streamArgs(i, 'mp4');
    assert.match(mp4.args.join(' '), /-map 0:2 -c:s:0 mov_text/);
    assert.doesNotMatch(mp4.args.join(' '), /0:3/);
    assert.match(mp4.args.join(' '), /-map 0:4 -c:v:1 copy -disposition:v:1 attached_pic/);
    assert.match(mp4.args.join(' '), /\+faststart/);
    assert.deepStrictEqual(mp4.dropped, ['1 picture subtitle track (MP4 can’t hold them; .mkv can)', 'fonts for styled subtitles']);
    const h = V.streamArgs(V.parseInfo(LOG_HDR), 'mp4');
    assert.ok(h.audioRemade, 'TrueHD can’t go in .mp4: made into AAC');
    // An .mp4's own text subtitles can't be copied into .mkv (ffmpeg stopped: "Error while filtering: Function not
    // implemented"): they become SRT.
    const fromMp4 = { video: { stream: 0 }, audio: [{ stream: 1, codec: 'aac' }], subs: [{ stream: 2, codec: 'mov_text', text: true }], pics: [3], attachments: 0 };
    assert.match(V.streamArgs(fromMp4, 'mkv', []).args.join(' '), /-map 0:2 -c:s:0 srt/);
    assert.match(V.streamArgs(fromMp4, 'mp4').args.join(' '), /-map 0:2 -c:s:0 mov_text/);
  });

  await check('names: tagged next to the original, or the same name in another folder', () => {
    const src = path.join('D:', 'TV', 'Show S01E01.avi');
    assert.strictEqual(V.outputName(src, { codec: 'hevc', container: 'mkv' }), path.join('D:', 'TV', 'Show S01E01 (HEVC).mkv'));
    assert.strictEqual(V.outputName(src, { codec: 'h264', height: 480, container: 'mp4' }), path.join('D:', 'TV', 'Show S01E01 (H.264 480p).mp4'));
    assert.strictEqual(V.outputName(src, { codec: 'hevc', container: 'mkv', folder: path.join('E:', 'Out') }), path.join('E:', 'Out', 'Show S01E01.mkv'));
  });

  await check('picture sizes per moment, from ffmpeg’s packet listing', () => {
    const pk = V.parseFramecrc('#tb 0: 1/1000\n#media_type 0: video\n0, -42, 958, 42, 5000, 0x1\n0, 0, 1000, 42, 100, 0x2\n0, 42, 1042, 42, 200, 0x3\n0, 1958, 2958, 42, 300, 0x4\n');
    assert.strictEqual(pk.total, 5600);
    assert.deepStrictEqual(pk.times.map((t) => Math.round(t * 1000)), [0, 42, 84, 2000], 'from the first picture');
    assert.strictEqual(V.bytesBetween(pk, 0, 1), 5300);
    assert.strictEqual(V.bytesBetween(pk, 1, 3), 300);
  });

  await check('finds the smallest setting that reaches the quality, in a few tries', () => {
    const range = { lo: 14, hi: 42, start: 27 };
    // A made-up video: the score falls 0.6 a step from 99 at setting 20.
    const curve = (q) => ({ q, vmaf: 99 - (q - 20) * 0.6, worst: 99 - (q - 20) * 0.6 - 1.2 });
    for (const [name, t] of Object.entries(V.QUALITY)) {
      const pts = [];
      let n, guard = 0;
      while (!('pick' in (n = V.nextTry(pts, t, range))) && guard++ < 12) pts.push(curve(n.next));
      const best = [...Array(29).keys()].map((k) => k + 14).filter((q) => curve(q).vmaf >= t.vmaf && curve(q).worst >= t.worst).pop();
      assert.strictEqual(n.pick && n.pick.q, best, name);
      assert.ok(pts.length <= 5, name + ' took ' + pts.length + ' tries');
    }
    // Can't be reached (a smaller picture): stops once more bits stop helping, with nothing picked.
    const flat = (q) => ({ q, vmaf: 95.9 - Math.max(0, q - 20) * 0.1, worst: 94 });
    const pts = [];
    let n, guard = 0;
    while (!('pick' in (n = V.nextTry(pts, V.QUALITY.same, range))) && guard++ < 12) pts.push(flat(n.next));
    assert.strictEqual(n.pick, null);
    assert.ok(pts.length <= 4, 'gave up after ' + pts.length);
    // Worst-moment bound (average passes, one scene drops below target.worst): still finds the exact boundary.
    const worstBound = (q) => ({ q, vmaf: 98.5 - (q - 20) * 0.2, worst: 96 - (q - 20) * 0.5 });
    const wpts = [];
    let wn, wguard = 0;
    while (!('pick' in (wn = V.nextTry(wpts, V.QUALITY.close, range))) && wguard++ < 12) wpts.push(worstBound(wn.next));
    const wbest = [...Array(29).keys()].map((k) => k + 14).filter((q) => worstBound(q).vmaf >= V.QUALITY.close.vmaf && worstBound(q).worst >= V.QUALITY.close.worst).pop();
    assert.strictEqual(wn.pick && wn.pick.q, wbest, 'worst-moment bound');
    assert.ok(wpts.length <= 5, 'worst-moment bound took ' + wpts.length + ' tries');
  });

  await check('monotone curve fit picks the right settings from 3 probes without overshooting', () => {
    const range = { lo: 14, hi: 42, start: 27 };
    const pts = [
      { q: 23, vmaf: 98.6, worst: 97.7, video: 650e6 },
      { q: 30, vmaf: 96.2, worst: 95.2, video: 330e6 },
      { q: 37, vmaf: 89.2, worst: 85.3, video: 155e6 }
    ];
    // Monotone between probes (never rises as q increases).
    let prev = Infinity;
    for (let q = 23; q <= 37; q++) {
      const v = V.fitValue(pts.map((p) => ({ x: p.q, y: p.vmaf })), q);
      assert.ok(v <= prev + 1e-9, 'monotone at q=' + q);
      prev = v;
    }
    const same = V.pickFromCurve(pts, V.QUALITY.same, range);
    const close = V.pickFromCurve(pts, V.QUALITY.close, range);
    const small = V.pickFromCurve(pts, V.QUALITY.small, range);
    assert.ok(same && close && small && same.q < close.q && close.q < small.q);
    assert.ok(same.video > close.video && close.video > small.video);
    // Flat low curve (downscaled video that cannot reach "Looks the same") returns null.
    const flat = [
      { q: 23, vmaf: 91.4, worst: 89.8, video: 300e6 },
      { q: 30, vmaf: 91.0, worst: 89.5, video: 220e6 }
    ];
    assert.strictEqual(V.pickFromCurve(flat, V.QUALITY.same, range), null);
  });

  await check('describes a score in plain words', () => {
    assert.strictEqual(V.describe(98), 'Looks the same as the original');
    assert.match(V.describe(95.5), /paused, side by side/);
    assert.match(V.describe(90), /softer/);
    assert.strictEqual(V.describe(NaN), '');
  });

  // ---- Real conversions ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-vconvert-'));
  const enc = await V.encoders();
  console.log('    (graphics card: ' + (enc.gpu || 'none') + '; H.264 ' + enc.h264 + ', HEVC ' + enc.hevc + ', AV1 ' + enc.av1 + ')');
  // Interlaced Xvid in an .avi with MP3 sound: the card can't read it, so the processor does; .mp4 out.
  const avi = path.join(tmp, 'Old Show.avi');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=720x480:r=60000/1001:d=12', '-f', 'lavfi', '-i', 'sine=f=300:d=12', '-vf', 'tinterlace=interleave_top,fieldorder=tff',
    '-c:v', 'mpeg4', '-q:v', '2', '-flags', '+ildct+ilme', '-c:a', 'libmp3lame', '-b:a', '128k', avi]);
  await check('an interlaced Xvid .avi becomes a smaller HEVC .mp4 (read by the processor, deinterlaced), checked', async () => {
    const i = await V.info(avi);
    assert.strictEqual(i.codec, 'mpeg4');
    assert.strictEqual(i.interlaced, true, 'the .avi doesn’t say: found by looking at its frames');
    const est = await V.estimate(avi, { codec: 'hevc', height: 0, pictures: false });
    assert.strictEqual(est.gpu, false);
    assert.ok(est.levels.close.saves > 0.3, 'saves ' + est.levels.close.saves);
    const r = await V.convert(avi, { codec: 'hevc', q: est.levels.close.q, container: 'mp4', mustShrink: true });
    assert.strictEqual(r.out, path.join(tmp, 'Old Show (HEVC).mp4'));
    const d = describe(r.out);
    assert.match(d, /Video: hevc/);
    assert.match(d, /progressive/);
    assert.match(d, /Audio: mp3/);
    assert.match(d, /hvc1/, 'labelled for Apple devices');
    assert.match(d, /29.97 fps/);
    assert.ok(Math.abs(r.bytes - est.levels.close.bytes) / r.bytes < 0.25, 'estimate ' + est.levels.close.bytes + ' vs ' + r.bytes);
  });
  await check('a second conversion to the same name gets its own name (never over a file that’s there)', async () => {
    const r = await V.convert(avi, { codec: 'hevc', q: 30, container: 'mp4', mustShrink: false });
    assert.strictEqual(path.basename(r.out), 'Old Show (HEVC) 2.mp4');
  });
  await check('batch single-level estimate skips other levels, pictures and timing', async () => {
    const est = await V.estimate(avi, { codec: 'hevc', height: 0, pictures: false, level: 'close', pace: false });
    assert.deepStrictEqual(Object.keys(est.levels), ['close']);
    assert.strictEqual(est.original, null);
    assert.strictEqual(est.speed, null);
    assert.strictEqual(est.seconds, null);
    assert.ok(est.levels.close.q >= 14 && est.levels.close.q <= 42);
  });
  const big = path.join(tmp, 'Tiny.mkv');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=8', '-c:v', 'libx264', '-crf', '45', big]);
  await check('a copy that would come out bigger is thrown away; the original is untouched', async () => {
    const before = fs.statSync(big).size;
    await assert.rejects(V.convert(big, { codec: 'h264', q: 14, container: 'mkv', mustShrink: true }), /\[BIGGER\]/);
    assert.strictEqual(fs.statSync(big).size, before);
    assert.deepStrictEqual(fs.readdirSync(tmp).filter((f) => /converting/.test(f)), []);
  });
  await check('made smaller to 240p, into a folder of your choice', async () => {
    const out = path.join(tmp, 'Out');
    const r = await V.convert(big, { codec: 'h264', height: 240, q: 30, container: 'mkv', folder: out, mustShrink: false });
    assert.strictEqual(r.out, path.join(out, 'Tiny.mkv'));
    assert.match(describe(r.out), /Video: h264 .* 426x240/);
  });
  await check('Stop ends a conversion and leaves nothing behind', async () => {
    const long = path.join(tmp, 'Long.mkv');
    ff(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=120', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', long]);
    const p = V.convert(long, { codec: 'hevc', q: 28, container: 'mkv', mustShrink: false });
    setTimeout(V.cancel, 1500);
    await assert.rejects(p, /Stopped/);
    assert.deepStrictEqual(fs.readdirSync(tmp).filter((f) => /converting|Long \(/.test(f)), []);
  });
  await V.cleanup();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(passed + ' checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
