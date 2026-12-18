// Unit tests for fast chapter-marker probing and embedded / sidecar text subtitle reading (desktop/subread.js).
// Run with: node tests/subread.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const subread = require('../desktop/subread.js');
const { ffmpegPath } = require('../desktop/scan.js');

let passed = 0;
const ok = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };

(async () => {
  await ok('parseFfmpegInfo extracts chapters and picks best English non-forced text subtitle stream', () => {
    const sample = [
      'Input #0, matroska,webm, from \'show.mkv\':',
      '  Duration: 00:23:12.00, start: 0.000000, bitrate: 1500 kb/s',
      '  Chapters:',
      '    Chapter #0:0: start 0.000000, end 48.120000',
      '    Chapter #0:1: start 48.120000, end 710.500000',
      '    Chapter #0:2: start 710.500000, end 1392.000000',
      '  Stream #0:0: Video: h264, yuv420p, 1920x1080',
      '  Stream #0:1(eng): Audio: aac, 48000 Hz, stereo (default)',
      '  Stream #0:2(eng): Subtitle: hdmv_pgs_subtitle',
      '  Stream #0:3(spa): Subtitle: subrip (default)',
      '  Stream #0:4(eng): Subtitle: subrip (forced)',
      '  Stream #0:5(eng): Subtitle: ass (default)',
      '  Stream #0:6(und): Subtitle: subrip'
    ].join('\n');
    const info = subread.parseFfmpegInfo(sample);
    assert.deepStrictEqual(info.chapters, [
      { start: 0, end: 48.12 },
      { start: 48.12, end: 710.5 },
      { start: 710.5, end: 1392 }
    ]);
    assert.strictEqual(info.subStream, 5, 'prefers English non-forced ASS over bitmap PGS, Spanish, forced, and undetermined');
  });

  await ok('parseFfmpegInfo ignores bitmap-only and foreign-only subtitles', () => {
    const sample = [
      '  Stream #0:2(eng): Subtitle: dvd_subtitle',
      '  Stream #0:3(fra): Subtitle: subrip (default)'
    ].join('\n');
    const info = subread.parseFfmpegInfo(sample);
    assert.deepStrictEqual(info.chapters, []);
    assert.strictEqual(info.subStream, null);
  });

  await ok('parseSrtText and sliceSubs clean tags, formatting, lyrics, and slice by time window', () => {
    const raw = [
      '\uFEFF1',
      '00:00:12,500 --> 00:00:15,000',
      '<i>{\\an8}Welcome to [cheering] the Krusty Krab!</i>',
      '',
      '2',
      '00:00:20,000 --> 00:00:22,000',
      '♪ Theme song lyrics ♪',
      '',
      '3',
      '00:01:05,250 --> 00:01:08,000',
      'Gary, where is my snail shell?\\NLet us check the garage.'
    ].join('\r\n');
    const lines = subread.parseSrtText(raw);
    assert.strictEqual(lines.length, 2, 'drops music-only line');
    assert.strictEqual(lines[0].t, 12.5);
    assert.strictEqual(lines[0].text, 'Welcome to the Krusty Krab!');
    assert.strictEqual(lines[1].t, 65.3);
    assert.strictEqual(lines[1].text, 'Gary, where is my snail shell? Let us check the garage.');

    const win = subread.sliceSubs(lines, 30, 120);
    assert.strictEqual(win.lines.length, 1);
    assert.match(win.text, /snail shell/);
  });

  await ok('readSubs reads matching sidecar .en.srt without spawning ffmpeg', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-subread-side-'));
    try {
      const vid = path.join(dir, 'Episode 01.mkv');
      const srt = path.join(dir, 'Episode 01.en.srt');
      fs.writeFileSync(vid, 'dummy');
      const cues = Array.from({ length: 6 }, (_, i) => `${i + 1}\n00:00:${String(10 + i * 5).padStart(2, '0')},000 --> 00:00:${String(13 + i * 5).padStart(2, '0')},000\nDialogue line number ${i + 1} here.\n`).join('\n');
      fs.writeFileSync(srt, cues);
      const lines = await subread.readSubs(vid, 'nonexistent-ffmpeg');
      assert.ok(Array.isArray(lines) && lines.length === 6, 'read all 6 sidecar lines');
      assert.strictEqual(lines[0].t, 10);
      assert.strictEqual(lines[5].text, 'Dialogue line number 6 here.');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await ok('probeMeta and readSubs extract real embedded chapters and SRT from an MKV via bundled ffmpeg', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-subread-mkv-'));
    try {
      const ff = ffmpegPath();
      const srtPath = path.join(dir, 'in.srt');
      const metaPath = path.join(dir, 'chapters.txt');
      const mkvPath = path.join(dir, 'sample.mkv');
      const cues = Array.from({ length: 6 }, (_, i) => `${i + 1}\n00:00:${String(i * 2).padStart(2, '0')},500 --> 00:00:${String(i * 2 + 1).padStart(2, '0')},500\nEmbedded subtitle cue ${i + 1} for testing.\n`).join('\n');
      fs.writeFileSync(srtPath, cues);
      fs.writeFileSync(metaPath, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=12000\n');
      execFileSync(ff, [
        '-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'color=c=black:s=160x90:d=12',
        '-i', srtPath,
        '-i', metaPath,
        '-map', '0:v', '-map', '1:s', '-map_metadata', '2',
        '-c:v', 'mpeg4', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng',
        mkvPath
      ]);
      const meta = await subread.probeMeta(mkvPath, ff);
      assert.strictEqual(meta.chapters.length, 2, 'found both chapters');
      assert.ok(Math.abs(meta.chapters[1].start - 5) < 0.05, 'second chapter starts at 5 s');
      assert.strictEqual(meta.subStream, 1, 'detected embedded English SRT stream');

      const lines = await subread.readSubs(mkvPath, ff, meta.subStream);
      assert.ok(Array.isArray(lines) && lines.length === 6, 'extracted all 6 embedded SRT cues');
      assert.match(lines[2].text, /Embedded subtitle cue 3/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  console.log(passed + ' passed, 0 failed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
