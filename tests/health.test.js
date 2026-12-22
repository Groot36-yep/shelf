// The video health check, on small videos made here and then broken in the ways real ones break.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const H = require('../desktop/health');
const ff = require('ffmpeg-static');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-health-test-'));
const at = (n) => path.join(dir, n);
const make = (name, secs, extra) => execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=' + secs, ...(extra && extra.silent ? [] : ['-f', 'lavfi', '-i', 'sine=d=' + secs]),
  '-c:v', (extra && extra.v) || 'libx264', '-preset', 'ultrafast', '-g', '48', '-b:v', '600k', '-c:a', 'aac', at(name)].filter((x, i, a) => !((extra && extra.v) && (x === '-preset' || a[i - 1] === '-preset'))));
// A copy of a file with something done to its bytes.
const broken = (from, name, fn) => { const b = Buffer.from(fs.readFileSync(at(from))); fs.writeFileSync(at(name), fn(b) || b); return { file: at(name) }; };
const codes = (r) => r.problems.map((p) => p.code).join(',');
let n = 0;
const ok = (what) => { n++; console.log('  ✓ ' + what); };

(async () => {
  make('good.mkv', 90); make('good.mp4', 90); make('good.avi', 90, { v: 'mpeg4' }); make('silent.mkv', 50, { silent: true }); make('short.mkv', 5);
  const T = [];
  const t = (what, fn) => T.push(fn().then(() => ok(what), (e) => { console.log('  ✗ ' + what); throw e; }));

  for (const f of ['good.mkv', 'good.mp4', 'good.avi', 'short.mkv']) {
    t(f + ': fine, quickly and in full', async () => {
      const q = await H.check({ file: at(f) }), full = await H.check({ file: at(f) }, { full: true });
      assert.strictEqual(q.status, 'ok', JSON.stringify(q)); assert.strictEqual(full.status, 'ok', JSON.stringify(full));
      assert.ok(Math.abs(q.seconds - (f === 'short.mkv' ? 5 : 90)) <= 1); assert.ok(full.full && !q.full);
    });
  }
  for (const f of ['good.mkv', 'good.avi']) t(f + ' cut off part-way (a download that stopped)', async () => {
    const r = await H.check(broken(f, 'cut-' + f, (b) => b.subarray(0, Math.floor(b.length * 0.6))));
    assert.strictEqual(r.status, 'bad'); assert.match(codes(r), /CUT_OFF/); assert.match(r.problems[0].text, /4\d% of the file is missing/);
    assert.ok(!/DAMAGED|GLITCH|ENDS_EARLY/.test(codes(r)), 'what’s missing isn’t called damaged too: ' + codes(r));
  });
  t('an .mp4 cut off before its index can’t be opened', async () => {
    const r = await H.check(broken('good.mp4', 'cut.mp4', (b) => b.subarray(0, Math.floor(b.length * 0.6))));
    assert.strictEqual(r.status, 'bad'); assert.match(codes(r), /UNREADABLE/);
  });
  t('the right size but empty from half-way (a crash during a copy)', async () => {
    const r = await H.check(broken('good.mkv', 'zeros.mkv', (b) => { b.fill(0, Math.floor(b.length / 2)); }));
    assert.strictEqual(r.status, 'bad'); assert.match(codes(r), /HOLES/); assert.match(r.problems.find((p) => p.code === 'HOLES').text, /(4\d|5\d)% of it is empty/);
  });
  t('nothing but zeros, an empty file, and a text file called .mkv', async () => {
    assert.strictEqual((await H.check(broken('good.mkv', 'allzero.mkv', (b) => b.fill(0)))).status, 'bad');
    fs.writeFileSync(at('empty.mkv'), ''); assert.strictEqual(codes(await H.check({ file: at('empty.mkv') })), 'EMPTY');
    fs.writeFileSync(at('text.mkv'), 'not a video at all\n'.repeat(5000)); assert.match(codes(await H.check({ file: at('text.mkv') })), /UNREADABLE/);
  });
  t('scrambled in one place: the full check finds it, with the time', async () => {
    const r = await H.check(broken('good.mkv', 'scrambled.mkv', (b) => { for (let i = Math.floor(b.length * 0.6); i < b.length * 0.64; i++) b[i] = (i * 7919) & 255; }), { full: true });
    assert.strictEqual(r.status, 'bad', JSON.stringify(r)); assert.match(codes(r), /DAMAGED/);
    const p = r.problems.find((x) => x.code === 'DAMAGED'); assert.ok(p.at > 45 && p.at < 62, 'at ' + p.at);
  });
  t('scrambled all over: the quick check finds it', async () => {
    const r = await H.check(broken('good.mkv', 'allover.mkv', (b) => { for (let i = 20000; i < b.length; i += 3000) for (let k = 0; k < 300 && i + k < b.length; k++) b[i + k] = (k * 131 + i) & 255; }));
    assert.strictEqual(r.status, 'bad', JSON.stringify(r));
  });
  t('no sound: worth saying, not broken', async () => { const r = await H.check({ file: at('silent.mkv') }); assert.strictEqual(r.status, 'warn'); assert.strictEqual(codes(r), 'NO_SOUND'); });
  t('a dropped connection is never called a broken video', async () => {
    const good = fs.readFileSync(at('good.mkv'));
    const src = { url: 'http://127.0.0.1:9/gone', size: good.length, failed: () => true, fh: { read: async (b, off, len, pos) => ({ bytesRead: good.copy(b, off, pos, pos + len) }) } };
    assert.strictEqual((await H.check(src)).status, 'unknown');
    src.fh = { read: async () => { throw new Error('Not connected'); } }; src.failed = () => false;
    assert.strictEqual((await H.check(src)).status, 'unknown');
    assert.strictEqual((await H.check({ file: at('nope.mkv') })).status, 'unknown');
  });
  t('Stop is quick, and gives no verdict', async () => {
    let stop = false; const kids = new Set(), began = Date.now();
    const p = H.check({ file: at('good.mkv') }, { full: true, stopped: () => stop, children: kids });
    setTimeout(() => { stop = true; kids.forEach((c) => c.kill()); }, 60);
    assert.strictEqual((await p).status, 'unknown'); assert.ok(Date.now() - began < 5000);
  });
  await Promise.all(T);

  // One much shorter than its season; double episodes and specials don't confuse it.
  const eps = [1, 2, 3, 4, 5].map((k) => ({ key: 'e' + k, folder: 's1', name: 'Show - S01E0' + k + '.mkv', seconds: k === 3 ? 240 : 1320 }));
  eps.push({ key: 'dbl', folder: 's1', name: 'Show - S01E06-E07.mkv', seconds: 2640 }, { key: 'half', folder: 's1', name: 'Show - S01E08-E09.mkv', seconds: 1000 }, { key: 'sp', folder: 's1', name: 'Show - S00E01.mkv', seconds: 60 });
  const short = H.shortOnes(eps);
  assert.deepStrictEqual([...short.keys()].sort(), ['e3', 'half']); assert.match(short.get('e3').text, /4:00, and they’re about 22:00/);
  ok('an episode much shorter than the rest of its season is pointed out');

  // Kept results: no names on disk; a changed file is checked again; "couldn't check" isn't kept.
  const f = at('health.json'), s = H.store(f), good = { status: 'ok', problems: [], seconds: 90, full: false };
  s.put('/tv/Secret Show/x.mkv', 10, 5, good); s.put('/tv/lost.mkv', 1, 1, { status: 'unknown', problems: [] }); s.flush();
  assert.ok(!/Secret/.test(fs.readFileSync(f, 'utf8')));
  const again = H.store(f);
  assert.strictEqual(again.get('/tv/Secret Show/x.mkv', 10, 5).status, 'ok');
  assert.strictEqual(again.get('/tv/Secret Show/x.mkv', 11, 5), null); assert.strictEqual(again.get('/tv/Secret Show/x.mkv', 10, 6), null);
  assert.strictEqual(again.get('/tv/Secret Show/x.mkv', 10, 5, true), null, 'a quick answer isn’t a full one');
  assert.strictEqual(again.get('/tv/lost.mkv', 1, 1), null);
  again.forget(); assert.ok(!fs.existsSync(f));
  ok('results are kept without names, and only for files that haven’t changed');
  console.log(n + ' health checks passed');
})().then(() => 0, (e) => { console.error(e); return 1; }).then((c) => { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); process.exit(c); });
