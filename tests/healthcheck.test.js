// Check Video Health on the Plex server (desktop/healthcheck.js), against the pretend server (tests/fakeplex.js):
// the broken ones are found among good ones without fetching whole files, a dropped connection picks up where it was
// and never calls a good video broken, unchanged videos aren't read again, and Stop stops.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const fake = require('./fakeplex');
const S = require('../desktop/server');
const ff = require('ffmpeg-static');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-healthcheck-'));
const DIR = '/srv/disk1/TV/Show X/Season 01/';
let n = 0;
const ok = (what) => { n++; console.log('  ✓ ' + what); };

(async () => {
  // Three minutes, made by playing one minute three times (long enough that the moments looked at are a small part of it).
  const minute = path.join(dir, 'minute.mkv'), good = path.join(dir, 'good.mkv');
  execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=60', '-f', 'lavfi', '-i', 'sine=d=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-b:v', '12M', '-minrate', '12M', '-maxrate', '12M', '-bufsize', '12M', '-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', minute]);
  execFileSync(ff, ['-v', 'error', '-y', '-stream_loop', '2', '-i', minute, '-c', 'copy', good]); fs.rmSync(minute);
  const bytes = fs.readFileSync(good), zeros = Buffer.from(bytes); zeros.fill(0, Math.floor(bytes.length / 2));
  const content = {};
  for (let i = 1; i <= 8; i++) content[DIR + 'Show X - S01E0' + i + '.mkv'] = i === 3 ? bytes.subarray(0, Math.floor(bytes.length * 0.7)) : i === 6 ? zeros : bytes;
  const srv = await fake.start({ keep: true, content });
  for (const f of [...srv.files.keys()]) if (!f.startsWith(DIR)) srv.files.delete(f); // (the pretend server's own files are all zeros)

  const handlers = {}, said = [], asked = [];
  let session = null, dials = 0;
  const cfg = () => ({ fingerprint: srv.fp, host: '127.0.0.1', tv: '/mnt/media/TV', libraries: [{ key: '2', kind: 'tv', title: 'TV', folders: ['/mnt/media/TV'] }] });
  const plexSend = {
    cfg, getSecret: () => null, handle: (name, fn) => { handlers[name] = fn; },
    withSession: async (fn) => {
      if (!session || session.closed) { dials++; session = await S.connect({ host: '127.0.0.1', port: srv.port, username: 'me', password: srv.pass, pinned: srv.fp }); }
      return fn(session);
    }
  };
  const app = { getPath: () => dir }, log = () => {};
  const plexFix = require('../desktop/plexfix').setup({ app, log, send: () => {} }, plexSend);
  let onMsg = () => {};
  const hc = require('../desktop/healthcheck').setup({
    handle: plexSend.handle, app, log, send: (m) => { said.push(m); onMsg(m); }, pickPaths: async () => [dir], expand: require('../desktop/fileops').expand,
    askFirst: async (files, req) => { asked.push(req.title); return true; }, listed: (p) => p, isVideo: (f) => /\.(mkv|mp4)$/i.test(f), reveal: () => {}
  }, plexSend, plexFix);
  const names = (r, s) => r.results.filter((x) => x.status === s).map((x) => /E\d\d/.exec(x.name)[0]).join(',');
  const scan = (o) => handlers['shelf:healthScan'](Object.assign({ where: 'server' }, o));

  // 1. Drop the connection once a few are done.
  let dropped = false;
  onMsg = (m) => { if (!dropped && m.done >= 2) { dropped = true; session.close(); } };
  let r = await scan();
  assert.ok(dropped && dials >= 2, 'reconnected (' + dials + ' connections)');
  assert.deepStrictEqual([r.total, r.checked, r.ok, r.bad, r.unknown], [8, 8, 6, 2, 0], JSON.stringify(r));
  assert.strictEqual(names(r, 'bad'), 'E03,E06');
  assert.match(r.results.find((x) => /E03/.test(x.name)).problems[0].text, /^Cut off: 30% of the file is missing$/);
  assert.match(r.results.find((x) => /E06/.test(x.name)).problems.map((p) => p.text).join(), /% of it is empty/);
  assert.deepStrictEqual(asked, ['Check the videos on your Plex server?'], 'asked once');
  ok('finds the cut-off and the half-empty video, right through a dropped connection');

  // 2. Again: nothing is read; one that changed is.
  onMsg = () => {};
  const before = srv.reads.bytes;
  r = await scan();
  assert.strictEqual(r.before, 8); assert.strictEqual(srv.reads.bytes, before); assert.strictEqual(names(r, 'bad'), 'E03,E06');
  srv.kept.set(DIR + 'Show X - S01E03.mkv', bytes); srv.files.set(DIR + 'Show X - S01E03.mkv', bytes.length); // a good copy put in its place
  r = await scan();
  const read = srv.reads.bytes - before;
  assert.strictEqual(r.before, 7); assert.strictEqual(names(r, 'bad'), 'E06');
  console.log('    one video checked by reading ' + Math.round(read / 1e6) + ' MB of ' + Math.round(bytes.length / 1e6));
  assert.ok(read < bytes.length * 0.5, 'not the whole video');
  ok('videos that haven’t changed aren’t read again; the one that was replaced is, and it’s fine now');

  // 3. Stop, half-way.
  let at = 0;
  onMsg = (m) => { if (m.done >= 1 && !at) { at = Date.now(); handlers['shelf:healthStop'](); } };
  r = await scan({ again: true });
  assert.ok(r.stopped && r.checked < 8 && Date.now() - at < 5000, JSON.stringify([r.stopped, r.checked, Date.now() - at]));
  onMsg = () => {};
  ok('Stop stops it, keeping what was checked');

  // 4. This PC: a picked folder, and a video held back before it's sent.
  const cut = path.join(dir, 'Show X - S01E09.mkv'); fs.writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length / 2)));
  await handlers['shelf:healthPick']('folder');
  r = await handlers['shelf:healthScan']({ where: 'picked' });
  assert.deepStrictEqual([r.total, r.ok, r.bad], [2, 1, 1]);
  assert.match(await hc.beforeSending(cut), /^Cut off: 50% of the file is missing/);
  assert.strictEqual(await hc.beforeSending(good), '');
  assert.strictEqual(await hc.beforeSending(path.join(dir, 'notes.txt')), '');
  assert.strictEqual(await hc.beforeSending(path.join(dir, 'gone.mkv')), '', 'couldn’t be checked: not held back');
  ok('a folder on this PC, and what Send to Plex holds back');

  hc.close(); hc.forget(); session.close(); srv.close();
  console.log(n + ' server health checks passed');
})().then(() => 0, (e) => { console.error(e); return 1; }).then((c) => { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); process.exit(c); });
