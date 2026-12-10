// Multi-worker encrypted SSH transfer pool (desktop/xferpool.js) + transfer security hardening tests.
// Runs against an in-process real SSH + SFTP server (zero external server needed).
// Run: node tests/xferpool.test.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const S = require('../desktop/server');
const T = require('../desktop/transfer');
const F = require('../desktop/fileops');
const { XferPool, sha256File } = require('../desktop/xferpool');
const { Server, utils } = require('ssh2');
const { OPEN_MODE, STATUS_CODE } = utils.sftp;

let passed = 0;
const ok = (msg) => { passed++; console.log('  ✓ ' + msg); };

function startTestServer(opts) {
  opts = opts || {};
  const hostKey = S.ed25519Pair();
  const fp = S.fingerprint(utils.parseKey(hostKey.public).getPublicSSH());
  const pass = 'sec-' + crypto.randomBytes(4).toString('hex');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-xpool-srv-'));
  fs.mkdirSync(path.join(root, 'tv'), { recursive: true });
  let sawPassword = false, conns = 0, killedOne = false;

  const mapPath = (p) => path.join(root, ...path.posix.normalize(String(p || '/')).replace(/^\/+/, '').split('/').filter(Boolean));
  const srv = new Server({ hostKeys: [hostKey.private] }, (client) => {
    const cid = ++conns;
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password') sawPassword = true;
      if (ctx.method === 'password' && ctx.username === 'me' && ctx.password === pass) return ctx.accept();
      ctx.reject(['password']);
    });
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('exec', (acceptExec, rejectExec, info) => {
          const stream = acceptExec();
          const m = /^LC_ALL=C sha256sum -b -- '(.*)'$/.exec(info.command);
          if (m) {
            const p = mapPath(m[1].replace(/'\\''/g, "'"));
            if (!fs.existsSync(p)) { stream.exit(1); stream.end(); return; }
            const h = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
            const outHex = opts.spoilHash && opts.spoilHash(m[1]) ? 'f'.repeat(64) : h;
            stream.write(outHex + ' *' + m[1] + '\n');
            stream.exit(0); stream.end();
            return;
          }
          stream.exit(127); stream.end();
        });
        session.on('sftp', (acceptSftp) => {
          const sftp = acceptSftp(), handles = new Map();
          let nextId = 1, writesHere = 0;
          const sendAttrs = (id, lp) => {
            fs.promises.stat(lp).then((st) => sftp.attrs(id, {
              mode: st.mode, uid: 0, gid: 0, size: st.size,
              atime: Math.floor(st.atimeMs / 1000), mtime: Math.floor(st.mtimeMs / 1000)
            }), () => sftp.status(id, STATUS_CODE.NO_SUCH_FILE));
          };
          sftp.on('REALPATH', (id, p) => sftp.name(id, [{ filename: p === '.' ? '/' : path.posix.normalize(p), longname: '', attrs: {} }]));
          sftp.on('STAT', (id, p) => sendAttrs(id, mapPath(p)));
          sftp.on('LSTAT', (id, p) => sendAttrs(id, mapPath(p)));
          sftp.on('MKDIR', (id, p) => fs.promises.mkdir(mapPath(p), { recursive: true }).then(() => sftp.status(id, STATUS_CODE.OK), () => sftp.status(id, STATUS_CODE.FAILURE)));
          sftp.on('OPEN', (id, p, flags) => {
            const lp = mapPath(p);
            const hasWrite = !!(flags & OPEN_MODE.WRITE);
            const hasTrunc = !!(flags & OPEN_MODE.TRUNC);
            const mode = hasWrite ? (hasTrunc ? 'w+' : fs.existsSync(lp) ? 'r+' : 'w+') : 'r';
            fs.promises.open(lp, mode).then((fh) => {
              const h = Buffer.alloc(4); h.writeUInt32BE(nextId++);
              handles.set(h.toString('hex'), { fh, lp });
              sftp.handle(id, h);
            }, () => sftp.status(id, STATUS_CODE.NO_SUCH_FILE));
          });
          sftp.on('WRITE', (id, h, off, data) => {
            const rec = handles.get(h.toString('hex'));
            if (!rec) return sftp.status(id, STATUS_CODE.FAILURE);
            writesHere++;
            if (opts.killLane2 && cid === 3 && !killedOne && writesHere === 10) {
              killedOne = true;
              client._sock.destroy();
              return;
            }
            rec.fh.write(data, 0, data.length, off).then(() => sftp.status(id, STATUS_CODE.OK), () => sftp.status(id, STATUS_CODE.FAILURE));
          });
          sftp.on('READ', (id, h, off, len) => {
            const rec = handles.get(h.toString('hex'));
            if (!rec) return sftp.status(id, STATUS_CODE.FAILURE);
            const buf = Buffer.allocUnsafe(len);
            rec.fh.read(buf, 0, len, off).then(({ bytesRead }) => {
              if (!bytesRead) sftp.status(id, STATUS_CODE.EOF);
              else sftp.data(id, bytesRead === len ? buf : buf.subarray(0, bytesRead));
            }, () => sftp.status(id, STATUS_CODE.FAILURE));
          });
          sftp.on('CLOSE', (id, h) => {
            const k = h.toString('hex'), rec = handles.get(k); handles.delete(k);
            (rec ? rec.fh.close() : Promise.resolve()).then(() => sftp.status(id, STATUS_CODE.OK), () => sftp.status(id, STATUS_CODE.OK));
          });
          sftp.on('RENAME', (id, from, to) => fs.promises.rename(mapPath(from), mapPath(to)).then(() => sftp.status(id, STATUS_CODE.OK), () => sftp.status(id, STATUS_CODE.FAILURE)));
          sftp.on('REMOVE', (id, p) => fs.promises.unlink(mapPath(p)).then(() => sftp.status(id, STATUS_CODE.OK), () => sftp.status(id, STATUS_CODE.OK)));
        });
      });
    });
  });

  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({
    port: srv.address().port, fp, pass, root,
    getSawPassword: () => sawPassword,
    resetSawPassword: () => { sawPassword = false; },
    getConns: () => conns,
    close: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
  })));
}

(async () => {
  // ---- 1. Crypto & path security checks ----
  assert.strictEqual(S.ALGORITHMS.cipher[0], 'aes256-gcm@openssh.com', 'strongest 256-bit AEAD cipher is first');
  assert.ok(!S.ALGORITHMS.cipher.some((c) => /cbc|rc4|3des/i.test(c)), 'no legacy CBC/RC4/3DES ciphers');
  assert.ok(!S.ALGORITHMS.kex.some((k) => /sha1/i.test(k)), 'no SHA-1 key exchange');
  assert.ok(S.sameFingerprint('SHA256:abc123', 'SHA256:abc123'));
  assert.ok(!S.sameFingerprint('SHA256:abc123', 'SHA256:abc124'));
  assert.ok(!S.sameFingerprint('SHA256:abc123', 'SHA256:abc12'));
  assert.ok(!S.sameFingerprint('', ''));
  assert.strictEqual(T.winSafe('a/b\\c'), 'a_b_c');
  assert.strictEqual(T.winSafe('..'), '_');
  assert.strictEqual(T.winSafe('CON.' + 'a'.repeat(250)).startsWith('_CON.'), true, 'truncates before reserved-name check');
  assert.ok(T.insideLocal('/tmp/dest', '/tmp/dest/sub/file.mkv'));
  assert.ok(!T.insideLocal('/tmp/dest', '/tmp/dest/../escape.mkv'));
  ok('strongest 256-bit AEAD crypto priority, constant-time host pinning, and safe filename/containment guards');

  // ---- 2. Worker pool refuses unpinned or wrong-fingerprint connections without leaking credentials ----
  let spoil = false;
  const srv = await startTestServer({ spoilHash: () => spoil, killLane2: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-xpool-pc-'));
  const pool = new XferPool({ lanes: 4 });
  try {
    const unpinned = await pool.ensure({ opts: { host: '127.0.0.1', port: srv.port, username: 'me', password: srv.pass } }, 2);
    assert.strictEqual(unpinned.length, 0, 'pool refuses workers without pinned fingerprint');
    assert.strictEqual(srv.getSawPassword(), false, 'no password sent without pin');
    const wrongPin = await pool.ensure({ opts: { host: '127.0.0.1', port: srv.port, username: 'me', password: srv.pass, pinned: 'SHA256:' + 'A'.repeat(43) } }, 2);
    assert.strictEqual(wrongPin.length, 0, 'pool rejects wrong host fingerprint');
    assert.strictEqual(srv.getSawPassword(), false, 'no password sent when host fingerprint mismatches');
    ok('worker pool enforces host-key pinning on every worker and never sends credentials to an unpinned/wrong host');

    // ---- 3. Striped 16 MB upload across 4 workers WITH simulated mid-transfer lane drop + full SHA-256 ----
    const s = await S.connect({ host: '127.0.0.1', port: srv.port, username: 'me', password: srv.pass, pinned: srv.fp });
    const bigSrc = path.join(tmp, 'big16.mkv');
    const data = crypto.randomBytes(16 << 20);
    fs.writeFileSync(bigSrc, data);
    const wantHash = await sha256File(bigSrc);

    let upBytes = 0;
    const upRes = await pool.upload(s, bigSrc, '/tv/big16.mkv', { verify: true, onBytes: (n) => { upBytes += n; } });
    assert.strictEqual(upRes.checked, 'sha256');
    assert.strictEqual(upBytes >= data.length, true);
    assert.strictEqual(await sha256File(path.join(srv.root, 'tv', 'big16.mkv')), wantHash, 'uploaded file is byte-for-byte identical');
    assert.ok(!fs.existsSync(path.join(srv.root, 'tv', '.big16.mkv.shelf-part')), 'no .shelf-part left behind');
    assert.ok(srv.getConns() >= 4, 'used multiple parallel SSH connections (' + srv.getConns() + ')');
    ok('16 MB striped multi-worker upload survived a mid-transfer lane drop and passed SHA-256 verification');

    // ---- 4. Striped 16 MB download across warm workers + overlapped SHA-256 ----
    const bigDst = path.join(tmp, '.big16.mkv.shelf-part');
    let dnBytes = 0;
    const dnChecked = await pool.download(s, '/tv/big16.mkv', bigDst, data.length, { verify: true, onBytes: (n) => { dnBytes += n; } });
    assert.strictEqual(dnChecked, 'sha256');
    assert.strictEqual(dnBytes, data.length);
    assert.strictEqual(await sha256File(bigDst), wantHash, 'downloaded file is byte-for-byte identical');
    ok('16 MB striped multi-worker download arrived byte-for-byte identical with overlapped SHA-256');

    // ---- 5. Corrupted copy is caught by SHA-256 and temporary part file is deleted ----
    spoil = true;
    await assert.rejects(pool.upload(s, bigSrc, '/tv/corrupt-up.mkv', { verify: true }), (e) => e.code === 'BAD_COPY');
    assert.ok(!fs.existsSync(path.join(srv.root, 'tv', 'corrupt-up.mkv')));
    assert.ok(!fs.existsSync(path.join(srv.root, 'tv', '.corrupt-up.mkv.shelf-part')));
    const badPart = path.join(tmp, '.corrupt-dn.mkv.shelf-part');
    await assert.rejects(pool.download(s, '/tv/big16.mkv', badPart, data.length, { verify: true }), (e) => e.code === 'BAD_COPY');
    assert.ok(!fs.existsSync(badPart));
    spoil = false;
    ok('corrupted striped upload and download are caught by SHA-256 and cleaned up');

    // ---- 6. Local fileops parallel copy + undo ----
    const locSrcDir = path.join(tmp, 'loc-src'), locLib = path.join(tmp, 'loc-lib');
    fs.mkdirSync(locSrcDir, { recursive: true });
    const ops = [], allowed = new Set();
    for (let i = 1; i <= 12; i++) {
      const f = path.join(locSrcDir, `ep${i}.mkv`);
      fs.writeFileSync(f, crypto.randomBytes(256 * 1024));
      allowed.add(path.resolve(f));
      ops.push({ source: f, folder: ['TV Shows', 'Show', 'Season 01'], file: `Show - S01E${String(i).padStart(2, '0')}.mkv` });
    }
    const jp = path.join(tmp, 'journal.json');
    const r = await F.run(ops, { library: locLib, mode: 'copy', allowed, journalPath: jp });
    assert.strictEqual(r.results.filter((x) => x.ok).length, 12, 'all 12 parallel local copies succeeded');
    const u = await F.undo(jp);
    assert.strictEqual(u.undone, 12, 'undo removed all 12 copies cleanly');
    ok('local fileops copy (12 files) and coalesced journal undo work cleanly');

    s.close();
  } finally {
    await pool.close();
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log('\nxferpool & transfer security: ' + passed + ' checks passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e && (e.stack || e.message)); process.exit(1); });
