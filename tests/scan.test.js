// Checks the bundled ffmpeg + OCR read a (fake) title card on this machine. Run: node tests/scan.test.js
const path = require('path');
const assert = require('assert');
const scan = require('../desktop/scan.js');
const probe = require('../desktop/probe.js');
const P = require('../app/js/parser.js');

(async () => {
  const file = path.join(__dirname, 'fixtures', 'fake-title-card.mkv'); // 30 s, made by us: "Jellyfishing" at 10–14 s
  const secs = await probe.duration(file);
  assert.strictEqual(secs, 30, 'length from the header');
  const titles = ['Help Wanted', 'Jellyfishing', 'Plankton!', 'Jellyfish Jam'].map((name, i) => ({ name, number: i + 1, season: 1 }));
  const t0 = Date.now();
  const r = await scan.scanFile(file, secs, { isMatch: (texts) => !!P.matchCardText(texts, titles) });
  const cold = Date.now() - t0;
  // After a batch the readers stay ready (for a minute in the app), so the next batch starts at once.
  scan.stopOcrSoon();
  assert.ok(scan.readersRunning() > 0, 'readers kept ready after a batch');
  const t1 = Date.now();
  const r2 = await scan.scanFile(file, secs, { isMatch: (texts) => !!P.matchCardText(texts, titles) });
  const warm = Date.now() - t1;
  assert.deepStrictEqual(r2.texts, r.texts, 'same reading with ready readers');
  scan.stopOcrSoon(50);
  await new Promise((res) => setTimeout(res, 300));
  assert.strictEqual(scan.readersRunning(), 0, 'readers stop once the wait is over');
  const found = r.texts.map((t) => P.matchCardText(t.texts, titles)).filter(Boolean).map((m) => m.entry.name);
  console.log('read', r.frames, 'frames in', cold, 'ms (again with ready readers:', warm, 'ms):', JSON.stringify(r.texts.map((t) => t.texts)), '→', found);
  assert.deepStrictEqual(found, ['Jellyfishing']);
  // A part with no fade to black, once the show's card timing is known, used to stop the whole video with an error
  // (nothing read, not a word said).
  const two = await scan.scanFile(file, secs, { maxParts: 2, cardAfterBlack: 1, cardAt: 12, isMatch: (texts) => P.matchCardText(texts, titles) });
  assert.ok(two.texts.some((x) => x.texts.some((t) => /Jellyfishing/i.test(t))), 'still read with a learned card time and no fade');
  // The quick look: the same video with sound, silent from 7.5 to 9 s. A show whose cards come 3 s after a silence has
  // this card read straight away, from one frame, without thumbnails of the video.
  const fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
  const loud = path.join(os.tmpdir(), 'shelf-test-quiet-' + process.pid + '.mkv');
  execFileSync(scan.ffmpegPath(), ['-v', 'error', '-y', '-i', file, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30',
    '-af', "volume=enable='between(t,7.5,9)':volume=0", '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-shortest', loud]);
  try {
    const gaps = await scan.quietGaps(loud, 0, 30);
    assert.ok(gaps.some((g) => Math.abs(g.a - 7.5) < 0.3 && Math.abs(g.b - 9) < 0.3), 'the silence: ' + JSON.stringify(gaps));
    let fd = null;
    const q = await scan.scanFile(loud, secs, { cardAfterQuiet: [3], isMatch: (texts) => P.matchCardText(texts, titles), onFound: (x) => { fd = x; } });
    assert.ok(q.quickHits === 1 && q.frames === 1, 'read by the quick look, from one frame: ' + JSON.stringify(q));
    assert.ok(fd && Math.abs(fd.afterQuiet - 3) < 0.3, 'how long after the silence the card was: ' + JSON.stringify(fd && fd.afterQuiet));
    // Cached still/quiet lookups return fresh copies so callers mutating them cannot corrupt later passes.
    const s1 = await scan.stills(loud, 0, 30);
    s1[0].mutated = true;
    const s2 = await scan.stills(loud, 0, 30);
    assert.strictEqual(s2[0].mutated, undefined, 'stills cache clones entries');
    // Automatic Deep Scan follow-up (including with missedParts skipping normal pass) still reads the card cleanly.
    const df = await scan.scanFile(loud, secs, { deep: true, followUp: true, missedParts: new Set([0]), isMatch: (texts) => P.matchCardText(texts, titles) });
    assert.ok(df.texts.some((x) => x.texts.some((t) => /Jellyfishing/i.test(t))), 'follow-up deep scan with missedParts reads the card');
  } finally { fs.rmSync(loud, { force: true }); }
  // Universal opponent-colour masks: isolate iso-luminant red letters on dark teal, stay empty on neutral grey frames.
  {
    const W = 100, h = 60, n = W * h;
    const grey = { W, h, plane: n, r: new Uint8Array(n).fill(120), g: new Uint8Array(n).fill(120), b: new Uint8Array(n).fill(120) };
    assert.strictEqual(scan.opponentMasks(grey).length, 0, 'neutral grey frame produces zero opponent masks');
    const r = new Uint8Array(n).fill(20), g = new Uint8Array(n).fill(90), b = new Uint8Array(n).fill(80);
    // Paint a bright red block (10% of frame) with nearly identical grayscale luma to the dark teal background.
    for (let y = 20; y < 40; y++) for (let x = 20; x < 50; x++) { const k = y * W + x; r[k] = 215; g[k] = 15; b[k] = 15; }
    const opp = scan.opponentMasks({ W, h, plane: n, r, g, b });
    assert.ok(opp.some((m) => m.channel === 'red'), 'red lettering on dark teal produces a red opponent mask');
    const rm = opp.find((m) => m.channel === 'red').data;
    assert.strictEqual(rm[30 * W + 35], 0, 'red letter pixel becomes ink (0)');
    assert.strictEqual(rm[5 * W + 5], 255, 'teal background pixel stays paper (255)');
    const rot = scan.turned(rm, W, h, 18);
    assert.strictEqual(rot.data.length, n, 'bilinear rotation keeps dimensions');
    const sh = scan.shearedY(rm, W, h, 0.25);
    assert.strictEqual(sh.data.length, n, 'vertical shear keeps dimensions');
    // Local adaptive contrast isolates bright lettering over an uneven background gradient.
    const grad = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) grad[y * W + x] = Math.min(180, x * 2);
    for (let y = 24; y < 34; y++) for (let x = 30; x < 60; x++) grad[y * W + x] = Math.min(255, grad[y * W + x] + 80);
    const lc = scan.localContrastMask(grad, W, h, 8, 28, false);
    assert.ok(lc && lc[29 * W + 45] === 0 && lc[5 * W + 5] === 255, 'localContrastMask isolates bright letters on uneven gradient');
    // Morphological erosion trims thick shadow bridges while keeping core ink.
    const er = scan.erodeInk(rm, W, h);
    assert.ok(er && er[30 * W + 35] === 0 && er[20 * W + 20] === 255, 'erodeInk shrinks outer edge while preserving letter core');
    // Polar unwrap maps a circular ring into a straight horizontal band.
    const ring = new Uint8Array(n).fill(255);
    const cx = W / 2, cy = h / 2, R = 20;
    for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (Math.abs(dist - R) <= 3) ring[y * W + x] = 0;
    }
    const pol = scan.polarUnwrap(ring, W, h, 10, 28, -165, -15, false);
    assert.ok(pol && pol.w > 0 && pol.h > 0 && pol.data.some((v) => v === 0), 'polarUnwrap unwraps circular top arc into horizontal ink');
    // Bouncing letters, spaced wide and each raised or lowered on its own, are set again in tidy rows: two rows of
    // five and seven "letters" (hollow boxes, so not solid blocks) come back as two rows, all standing on one line.
    {
      const W2 = 480, h2 = 270, m = new Uint8Array(W2 * h2).fill(255);
      const box = (x, y) => { for (let yy = y; yy < y + 40; yy++) for (let xx = x; xx < x + 26; xx++) if (yy < y + 6 || yy >= y + 34 || xx < x + 6 || xx >= x + 20) m[yy * W2 + xx] = 0; };
      [0, 1, 2, 3, 4].forEach((k) => box(60 + k * 70, 40 + [0, 9, -6, 12, 3][k]));
      [0, 1, 2, 3, 4, 5, 6].forEach((k) => box(40 + k * 58, 160 + [5, -8, 10, 0, -5, 8, -3][k]));
      const t = scan.retyped(m, W2, h2, true);
      assert.ok(t && t.w < W2 && t.h < h2, 'retyped sets scattered letters in a smaller, tidy picture');
      // Every letter stands on its row's line: the bottom row of ink in each row of letters is shared by all of them.
      const inkRows = []; for (let y = 0; y < t.h; y++) { let c = 0; for (let x = 0; x < t.w; x++) if (!t.data[y * t.w + x]) c++; inkRows.push(c); }
      const full = inkRows.filter((c) => c >= 5 * 26).length;
      assert.ok(full >= 2 * 6, 'the letters of each row line up (their bottom strokes make one line): ' + full);
      // Plain noise and a blank picture aren't lettering.
      assert.strictEqual(scan.retyped(new Uint8Array(W2 * h2).fill(255), W2, h2, true), null);
      const noise = new Uint8Array(W2 * h2); for (let k = 0; k < noise.length; k++) noise[k] = (k * 2654435761 >>> 7) % 3 ? 255 : 0;
      assert.strictEqual(scan.retyped(noise, W2, h2, true), null, 'speckle is not a row of letters');
    }
    assert.ok(scan.CREDITS.test('DIRECTED BY BUTCH HARTMAN') && scan.CREDITS.test('MUSIC BY GUY MOON') && scan.CREDITS.test('CREATED BY SOMEONE'), 'CREDITS matches universal opening credits');
  }
  await scan.stopOcr(); // (the readers would keep this test running)
  console.log('scan test passed');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
