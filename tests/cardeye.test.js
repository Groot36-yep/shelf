// The fast title-card reader with a graphics card that's slow, stops answering or breaks (a pretend one, tests/fake-card.js):
// it carries on with the processor and still reads the card. No graphics card needed. node tests/cardeye.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');
const { patience, SLOW, DEBT, SILENT } = require('../desktop/cardeye-patience');

if (process.argv[2]) { // one pretend card, in a process of its own
  const eye = require('../desktop/cardeye');
  (async () => {
    assert.ok(eye.available(), 'the engine and its networks are installed');
    const lines = [];
    const r = await eye.look(path.join(__dirname, 'fixtures', 'fake-title-card.mkv'), { from: 0, len: 30 }, (f) => { lines.push(...f.lines.map((l) => l.text)); });
    console.log(JSON.stringify({ gpu: eye.onGpu(), read: r.read, card: lines.some((t) => /jellyfishing/i.test(t)) }));
    eye.stop(); process.exit(0);
  })().catch((e) => { console.error(e); process.exit(1); });
} else {
  let n = 0;
  const ok = (name) => { n++; console.log('  ✓ ' + name); };

  let now = 0;
  const p = patience(() => now);
  const answer = (ms) => { p.asked(); now += ms; p.answered(ms); };
  for (let i = 0; i < 500; i++) answer(40);
  assert.strictEqual(p.over(), null);
  answer(SLOW + DEBT - 500);
  assert.strictEqual(p.over(), null);
  ok('a healthy graphics card is kept, through one hiccup too');
  for (let i = 0; i < 5; i++) answer(SLOW * 2);
  assert.match(p.over(), /too slow/);
  const q = patience(() => now);
  now += SILENT * 3;
  assert.strictEqual(q.over(), null, 'nothing asked: nothing to wait for');
  q.asked(); now += SILENT + 1;
  assert.match(q.over(), /doesn’t answer/);
  ok('one that’s slow time after time, or never answers, is given up on');

  const env = { ...process.env, SHELF_READER_ENGINE: path.join(__dirname, 'fake-card.js') };
  delete env.SHELF_READER_CPU;
  const run = (mode) => new Promise((resolve) => {
    const c = spawn(process.execPath, [__filename, 'one'], { env: { ...env, FAKE_CARD: mode }, windowsHide: true });
    let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ mode, code, out: out.trim() }));
  });
  (async () => {
    for (const lot of [['good', 'breaks'], ['slow', 'slows'], ['silent']]) {
      for (const r of await Promise.all(lot.map(run))) {
        assert.strictEqual(r.code, 0, r.mode + ': ' + r.out);
        const x = JSON.parse(r.out.split('\n').pop());
        if (r.mode !== 'good') assert.strictEqual(x.gpu, false, r.mode + ': changed to the processor');
        assert.ok(x.card && x.read > 20, r.mode + ': ' + r.out);
        ok(r.mode === 'good' ? 'a card that works reads the title card' : 'a card that ' + { slow: 'is slow from the start', slows: 'becomes slow', silent: 'stops answering', breaks: 'breaks halfway' }[r.mode] + ': the processor takes over, and the title card is read');
      }
    }
    console.log(n + ' checks passed');
  })().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
}
