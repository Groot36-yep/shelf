/*
 * Shelf desktop — worker thread for parallel encrypted SSH transfers (used by xferpool.js).
 * Each worker holds its own fingerprint-pinned SSH connection (S.connect with ALGORITHMS: AES-256-GCM first)
 * on its own OS thread, multiplying both AES-NI crypto throughput and SSH channel window size.
 */
'use strict';

const { parentPort } = require('worker_threads');
const fs = require('fs');
const fsp = fs.promises;
const S = require('./server');

let session = null;
let openFile = null; // { mode, local, remote, fh, rh }
let aborted = false;

function send(msg) {
  parentPort.postMessage(msg);
}

async function closeOpen() {
  const cur = openFile;
  openFile = null;
  if (!cur) return;
  if (cur.fh) await cur.fh.close().catch(() => {});
  if (cur.rh && session && !session.closed) {
    await session.p((cb) => session.sftp.close(cur.rh, cb)).catch(() => {});
  }
}

async function execUpBlock(fh, remote, start, end, stallMs, onProgress) {
  const READ = 2 * 1024 * 1024;
  const mb = Math.floor(start / (1 << 20));
  const cmd = 'dd of=' + S.quote(remote) + ' bs=1M seek=' + mb + ' conv=notrunc';
  return new Promise((resolve, reject) => {
    if (!session || session.closed) return reject(S.problem('LOST', 'The connection to the server dropped.'));
    session.conn.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let pos = start, failed = false, ended = false, code = null, moved = Date.now(), draining = false, reading = false;
      let nextBuf = null, nextEnd = 0, readPos = start;
      const watch = setInterval(() => {
        if (!ended && (aborted || Date.now() - moved > stallMs)) {
          fail(aborted ? S.problem('STOPPED', 'Stopped') : S.problem('LOST', 'The connection stopped moving.'));
        }
      }, Math.min(2000, Math.max(200, stallMs / 4)));
      const fail = (e) => {
        if (failed) return;
        failed = true; clearInterval(watch);
        try { stream.destroy(); } catch (_) { /* already closed */ }
        reject(e);
      };
      stream.stderr.on('data', () => {});
      stream.on('data', () => {});
      stream.on('exit', (c) => { code = c; });
      stream.on('error', fail);
      stream.on('close', () => {
        ended = true; clearInterval(watch);
        if (failed) return;
        if (aborted) return reject(S.problem('STOPPED', 'Stopped'));
        if (code !== null && code !== 0) return reject(S.problem('LOST', 'The server couldn’t finish writing the block.'));
        if (pos < end) return reject(S.problem('LOST', 'The connection to the server dropped.'));
        resolve();
      });
      const startRead = () => {
        if (reading || nextBuf || readPos >= end || failed) return;
        reading = true;
        const at = readPos, want = Math.min(READ, end - at);
        readPos += want;
        const b = Buffer.allocUnsafe(want);
        fh.read(b, 0, want, at).then(({ bytesRead }) => {
          reading = false;
          if (failed) return;
          if (!bytesRead) return fail(S.problem('LOST', 'This file got shorter while it was being sent.'));
          nextBuf = b; nextEnd = bytesRead;
          if (!draining) push();
        }, fail);
      };
      const push = () => {
        if (failed || draining) return;
        if (aborted) return fail(S.problem('STOPPED', 'Stopped'));
        while (pos < end) {
          if (!nextBuf) { startRead(); return; }
          const b = nextEnd === nextBuf.length ? nextBuf : nextBuf.subarray(0, nextEnd);
          nextBuf = null; nextEnd = 0;
          pos += b.length;
          moved = Date.now();
          const ok = stream.write(b);
          onProgress(b.length);
          startRead();
          if (!ok) { draining = true; return; }
        }
        stream.end();
      };
      stream.on('drain', () => { draining = false; moved = Date.now(); push(); });
      startRead();
    });
  });
}

async function sftpUpBlock(fh, rh, start, end, stallMs, onProgress) {
  const { chunk: CHUNK, inFlight: MAX_IN_FLIGHT } = session.sftpTuning('write');
  const READ = 4 * 1024 * 1024;
  const sftp = session.sftp;
  return new Promise((resolve, reject) => {
    let pos = start, inFlight = 0, failed = false;
    let buf = null, bufPos = 0, bufEnd = 0;
    let nextBuf = null, nextEnd = 0, reading = false, readPos = start;
    let moved = Date.now();
    const watch = setInterval(() => {
      if (aborted) return fail(S.problem('STOPPED', 'Stopped'));
      if (inFlight && Date.now() - moved > stallMs) fail(S.problem('LOST', 'The connection stopped moving.'));
    }, Math.min(2000, Math.max(200, stallMs / 4)));
    const done = () => { if (!failed && pos >= end && inFlight === 0) { clearInterval(watch); resolve(); } };
    const fail = (e) => { if (!failed) { failed = true; clearInterval(watch); reject(e); } };
    const fill = () => {
      if (reading || nextBuf || readPos >= end || failed) return;
      reading = true;
      const at = readPos, want = Math.min(READ, end - at);
      readPos += want;
      const b = Buffer.allocUnsafe(want);
      fh.read(b, 0, want, at).then(({ bytesRead }) => {
        reading = false;
        if (failed) return;
        if (!bytesRead) return fail(S.problem('LOST', 'This file got shorter while it was being sent.'));
        nextBuf = b; nextEnd = bytesRead;
        pump();
      }, fail);
    };
    const pump = () => {
      if (failed) return;
      if (aborted) return fail(S.problem('STOPPED', 'Stopped'));
      while (inFlight < MAX_IN_FLIGHT && pos < end) {
        if (!buf || bufPos >= bufEnd) {
          if (nextBuf) {
            buf = nextBuf; bufPos = 0; bufEnd = nextEnd; nextBuf = null; nextEnd = 0;
            fill();
          } else {
            fill();
            return;
          }
        }
        const len = Math.min(CHUNK, bufEnd - bufPos);
        const at = pos, slice = buf, from = bufPos;
        pos += len; bufPos += len; inFlight++;
        sftp.write(rh, slice, from, len, at, (err) => {
          inFlight--; moved = Date.now();
          if (err) return fail(err);
          onProgress(len);
          if (pos < end) pump(); else done();
        });
      }
      done();
    };
    if (start >= end) { clearInterval(watch); return resolve(); }
    fill();
  });
}

async function execDownBlock(fh, remote, start, end, isTail, stallMs, onProgress) {
  const mb = Math.floor(start / (1 << 20));
  const len = end - start;
  const count = isTail ? '' : ' count=' + Math.floor(len / (1 << 20));
  const cmd = 'dd if=' + S.quote(remote) + ' bs=1M skip=' + mb + count;
  return new Promise((resolve, reject) => {
    if (!session || session.closed) return reject(S.problem('LOST', 'The connection to the server dropped.'));
    session.conn.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let writeAt = start, failed = false, ended = false, code = null, moved = Date.now(), writing = false;
      const q = [];
      let qBytes = 0;
      const watch = setInterval(() => {
        if (!ended && (aborted || Date.now() - moved > stallMs)) {
          fail(aborted ? S.problem('STOPPED', 'Stopped') : S.problem('LOST', 'The connection stopped moving.'));
        }
      }, Math.min(2000, Math.max(200, stallMs / 4)));
      const fail = (e) => {
        if (failed) return;
        failed = true; clearInterval(watch);
        try { stream.destroy(); } catch (_) { /* already closed */ }
        reject(e);
      };
      const maybeFinish = () => {
        if (failed || !ended || writing || q.length) return;
        clearInterval(watch);
        if (aborted) return reject(S.problem('STOPPED', 'Stopped'));
        if (code !== null && code !== 0) return reject(S.problem('LOST', 'The server couldn’t finish reading the block.'));
        if (writeAt !== end) return reject(S.problem('LOST', 'This file got shorter on the server while it was being copied.'));
        resolve();
      };
      const flush = () => {
        if (writing || failed || !q.length) return maybeFinish();
        const bufs = q.splice(0, q.length);
        const total = qBytes; qBytes = 0;
        const all = bufs.length === 1 ? bufs[0] : Buffer.concat(bufs, total);
        const need = Math.min(all.length, end - writeAt);
        const slice = need === all.length ? all : all.subarray(0, need);
        writing = true;
        fh.write(slice, 0, slice.length, writeAt).then(() => {
          writing = false;
          writeAt += slice.length;
          onProgress(slice.length, writeAt);
          if (qBytes < (4 << 20)) stream.resume();
          flush();
        }, fail);
      };
      stream.stderr.on('data', () => {});
      stream.on('data', (d) => {
        moved = Date.now();
        if (failed) return;
        if (aborted) return fail(S.problem('STOPPED', 'Stopped'));
        q.push(d); qBytes += d.length;
        if (qBytes >= (8 << 20)) stream.pause();
        flush();
      });
      stream.on('exit', (c) => { code = c; });
      stream.on('error', fail);
      stream.on('close', () => { ended = true; maybeFinish(); });
    });
  });
}

async function sftpDownBlock(fh, rh, start, end, stallMs, onProgress) {
  const { chunk: CHUNK, inFlight: MAX_IN_FLIGHT } = session.sftpTuning('read');
  const sftp = session.sftp;
  return new Promise((resolve, reject) => {
    let next = start, writeAt = start, inFlight = 0, failed = false, writing = false;
    const ready = new Map();
    let moved = Date.now();
    const watch = setInterval(() => {
      if (aborted) return fail(S.problem('STOPPED', 'Stopped'));
      if (inFlight && Date.now() - moved > stallMs) fail(S.problem('LOST', 'The connection stopped moving.'));
    }, Math.min(2000, Math.max(200, stallMs / 4)));
    const fail = (e) => { if (!failed) { failed = true; clearInterval(watch); reject(e); } };
    const flush = () => {
      if (writing || failed) return;
      if (writeAt >= end) { clearInterval(watch); failed = true; return resolve(); }
      const first = ready.get(writeAt);
      if (!first) return;
      const bufs = [first]; let len = first.length;
      ready.delete(writeAt);
      while (len < (4 << 20) && ready.has(writeAt + len)) {
        const b = ready.get(writeAt + len); ready.delete(writeAt + len); bufs.push(b); len += b.length;
      }
      const all = bufs.length === 1 ? first : Buffer.concat(bufs, len);
      writing = true;
      fh.write(all, 0, len, writeAt).then(() => {
        writing = false; writeAt += len;
        onProgress(len, writeAt);
        flush(); ask();
      }, fail);
    };
    const read = (at, len) => {
      const buf = Buffer.allocUnsafe(len);
      inFlight++;
      sftp.read(rh, buf, 0, len, at, (err, n) => {
        inFlight--; moved = Date.now();
        if (failed) return;
        if (err) return fail(err);
        if (!n) return fail(S.problem('LOST', 'This file got shorter on the server while it was being copied.'));
        ready.set(at, n === len ? buf : buf.subarray(0, n));
        if (n < len) read(at + n, len - n);
        flush(); ask();
      });
    };
    const ask = () => {
      if (failed) return;
      if (aborted) return fail(S.problem('STOPPED', 'Stopped'));
      while (inFlight < MAX_IN_FLIGHT && next < end && ready.size < MAX_IN_FLIGHT * 2) {
        const at = next, len = Math.min(CHUNK, end - at);
        next += len;
        read(at, len);
      }
    };
    if (start >= end) { clearInterval(watch); return resolve(); }
    ask();
  });
}

parentPort.on('message', async (msg) => {
  if (!msg) return;
  if (msg.op === 'abort') { aborted = true; return; }
  const { id, op } = msg;
  try {
    if (op === 'connect') {
      aborted = false;
      await closeOpen();
      if (session) { session.close(); session = null; }
      if (!msg.connectOpts || !msg.connectOpts.pinned) {
        throw S.problem('HOST_UNKNOWN', 'Host fingerprint must be pinned before connecting.');
      }
      session = await S.connect(msg.connectOpts);
      if (msg.stallMs) session.stallMs = msg.stallMs;
      send({ id, ok: true });
      return;
    }
    if (op === 'close') {
      aborted = true;
      await closeOpen();
      if (session) { session.close(); session = null; }
      send({ id, ok: true });
      return;
    }
    if (!session || session.closed) throw S.problem('LOST', 'The connection to the server dropped.');

    if (op === 'openStripe') {
      aborted = false;
      await closeOpen();
      const fh = await fsp.open(msg.local, msg.mode === 'up' ? 'r' : 'r+');
      let rh = null;
      if (!msg.useExec) {
        try {
          rh = await session.p((cb) => session.sftp.open(msg.remote, msg.mode === 'up' ? 'r+' : 'r', cb));
        } catch (e) {
          await fh.close().catch(() => {});
          throw e;
        }
      }
      openFile = { mode: msg.mode, local: msg.local, remote: msg.remote, fh, rh, useExec: !!msg.useExec };
      send({ id, ok: true });
      return;
    }
    if (op === 'closeStripe') {
      await closeOpen();
      send({ id, ok: true });
      return;
    }
    if (op === 'block') {
      if (!openFile) throw S.problem('LOST', 'Worker file handle is not open.');
      let pendingBytes = 0, lastAt = Date.now(), lastEnd = msg.start;
      const report = (n, force, endAt) => {
        pendingBytes += n;
        if (typeof endAt === 'number' && endAt > lastEnd) lastEnd = endAt;
        const now = Date.now();
        if (force || pendingBytes >= (512 << 10) || now - lastAt >= 120) {
          if (pendingBytes || (force && lastEnd > msg.start)) send({ kind: 'progress', id, bytes: pendingBytes, end: lastEnd });
          pendingBytes = 0; lastAt = now;
        }
      };
      const stallMs = msg.stallMs || session.stallMs || 60000;
      try {
        if (openFile.mode === 'up') {
          if (openFile.useExec) await execUpBlock(openFile.fh, openFile.remote, msg.start, msg.end, stallMs, (n) => report(n, false));
          else await sftpUpBlock(openFile.fh, openFile.rh, msg.start, msg.end, stallMs, (n) => report(n, false));
        } else {
          if (openFile.useExec) await execDownBlock(openFile.fh, openFile.remote, msg.start, msg.end, !!msg.isTail, stallMs, (n, e) => report(n, false, e));
          else await sftpDownBlock(openFile.fh, openFile.rh, msg.start, msg.end, stallMs, (n, e) => report(n, false, e));
        }
      } finally {
        report(0, true);
      }
      send({ id, ok: true });
      return;
    }
    if (op === 'upFile') {
      aborted = false;
      let pendingBytes = 0, lastAt = Date.now();
      const report = (n, force) => {
        pendingBytes += n;
        const now = Date.now();
        if (force || pendingBytes >= (256 << 10) || now - lastAt >= 120) {
          if (pendingBytes) send({ kind: 'progress', id, bytes: pendingBytes });
          pendingBytes = 0; lastAt = now;
        }
      };
      const res = await session.upload(msg.local, msg.remote, {
        verify: msg.verify !== false,
        replace: !!msg.replace,
        stopped: () => aborted,
        onBytes: (n) => report(n, false)
      });
      if (msg.mtime) await session.p((cb) => session.sftp.utimes(msg.remote, msg.mtime, msg.mtime, cb)).catch(() => {});
      report(0, true);
      send({ id, ok: true, res });
      return;
    }
    if (op === 'downFile') {
      aborted = false;
      const { pull } = require('./transfer');
      let pendingBytes = 0, lastAt = Date.now();
      const report = (n, force) => {
        pendingBytes += n;
        const now = Date.now();
        if (force || pendingBytes >= (256 << 10) || now - lastAt >= 120) {
          if (pendingBytes) send({ kind: 'progress', id, bytes: pendingBytes });
          pendingBytes = 0; lastAt = now;
        }
      };
      const checked = await pull(session, msg.remote, msg.part, msg.size, {
        verify: msg.verify !== false,
        stopped: () => aborted,
        onBytes: (n) => report(n, false)
      });
      report(0, true);
      send({ id, ok: true, checked });
      return;
    }
    throw new Error('Unknown worker op: ' + op);
  } catch (e) {
    send({ id, ok: false, error: { code: (e && e.code) || '', message: (e && e.message) || String(e), shelf: !!(e && e.shelf) } });
  }
});
