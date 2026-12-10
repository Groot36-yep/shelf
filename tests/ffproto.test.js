// Tests FFmpeg input protocol whitelisting: local inputs cannot trigger network requests;
// only remoteread.js's 32-hex-token loopback URLs allow http+tcp.
// Run with: node tests/ffproto.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { protocolArgs } = require('../desktop/ffproto.js');
const audiotracks = require('../desktop/audiotracks.js');
const hwaccel = require('../desktop/hwaccel.js');
const loudstart = require('../desktop/loudstart.js');
const split = require('../desktop/split.js');
const videoconvert = require('../desktop/videoconvert.js');

(async () => {
  // 1. Unit tests for protocolArgs()
  assert.deepStrictEqual(protocolArgs('C:\\Videos\\Show.mkv'), ['-protocol_whitelist', 'file']);
  assert.deepStrictEqual(protocolArgs('/mnt/media/Show.mkv'), ['-protocol_whitelist', 'file']);
  assert.deepStrictEqual(protocolArgs('http://example.com/a.mp4'), ['-protocol_whitelist', 'file']);
  assert.deepStrictEqual(protocolArgs('https://127.0.0.1:1234/0123456789abcdef0123456789abcdef'), ['-protocol_whitelist', 'file']);
  assert.deepStrictEqual(protocolArgs('http://127.0.0.1:1234/not-a-valid-token'), ['-protocol_whitelist', 'file']);
  assert.deepStrictEqual(protocolArgs('http://127.0.0.1:54321/0123456789abcdef0123456789abcdef'), ['-protocol_whitelist', 'file,http,tcp']);

  // 2. Live HTTP server: non-loopback-token URLs must never hit the network via Shelf's FFmpeg calls.
  let blockedHits = 0, allowedHits = 0;
  const token = '0123456789abcdef0123456789abcdef';
  const srv = http.createServer((req, res) => {
    if (req.url === '/' + token) allowedHits++;
    else blockedHits++;
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const evilUrl = 'http://127.0.0.1:' + port + '/ssrf.mp4';
    await audiotracks.list(evilUrl).catch(() => {});
    await videoconvert.info(evilUrl).catch(() => {});
    await hwaccel.thumbPlan(evilUrl, 1, 160, 90).catch(() => {});
    await loudstart.measure(evilUrl, 60).catch(() => {});
    await split.videoLen(evilUrl).catch(() => {});
    assert.strictEqual(blockedHits, 0, 'FFmpeg must not make HTTP requests for untrusted URLs (got ' + blockedHits + ')');

    // A remoteread.js loopback token URL is permitted for remote-capable callers (e.g. split.videoLen).
    await split.videoLen('http://127.0.0.1:' + port + '/' + token).catch(() => {});
    assert.ok(allowedHits >= 1, 'remoteread loopback token URL should be allowed');
  } finally {
    srv.close();
  }

  // 3. Static check: every desktop/*.js file that invokes ffmpeg with '-i' uses protocol_whitelist or protocolArgs.
  const desktopDir = path.join(__dirname, '..', 'desktop');
  for (const name of fs.readdirSync(desktopDir).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(desktopDir, name), 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!/'-i'/.test(lines[i])) continue;
      if (/'lavfi'/.test(lines[i])) continue; // synthetic testsrc probe in videoconvert.js
      const window = lines.slice(Math.max(0, i - 2), i + 1).join(' ');
      assert.ok(window.includes('-protocol_whitelist') || window.includes('protocolArgs('),
        name + ':' + (i + 1) + ' uses -i without -protocol_whitelist / protocolArgs');
    }
  }

  console.log('3 FFmpeg protocol whitelist checks passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
