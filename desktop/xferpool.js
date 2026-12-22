/*
 * Shelf desktop — multi-worker encrypted SSH transfer pool.
 *
 * Keeps up to 4 warm worker_threads, each holding its own fingerprint-pinned SSH connection
 * (AES-256-GCM / ChaCha20-Poly1305, TCP_NODELAY) on its own CPU core:
 *  - Large files (>= 4 MiB): dynamic contiguous work-stealing blocks (1–4 MiB) across all lanes,
 *    with overlapped SHA-256 hashing and clean pause/resume (zero holes on download; safe backup window on upload).
 *  - Small/medium files (< 4 MiB): up to 4 files transferred concurrently across the warm workers.
 *  - Graceful degradation: if a server limits concurrent SSH sessions, uses however many lanes connected (even 1).
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const posix = path.posix;
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const S = require('./server');

const MAX_LANES = Math.min(4, Math.max(2, Math.floor((os.cpus() || []).length / 2) || 2));
const STRIPE_MIN = 4 * 1024 * 1024;
const WORKER_FILE = path.join(__dirname, 'xferworker.js');

/** Compute full SHA-256 hex of a local file using large 4 MiB buffers (overlaps well with network I/O). */
function sha256File(file, upTo) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const opts = { highWaterMark: 4 << 20 };
    if (typeof upTo === 'number' && upTo >= 0) {
      if (upTo === 0) return resolve(h.digest('hex'));
      opts.start = 0; opts.end = upTo - 1;
    }
    const rs = fs.createReadStream(file, opts);
    rs.on('data', (d) => h.update(d));
    rs.on('error', reject);
    rs.on('end', () => resolve(h.digest('hex')));
  });
}

function reviveError(err) {
  if (!err) return new Error('Transfer failed');
  if (err.shelf && err.code) return S.problem(err.code, err.message);
  const e = new Error(err.message || 'Transfer failed');
  if (err.code) e.code = err.code;
  return e;
}

class XferPool {
  constructor(opts) {
    opts = opts || {};
    this.maxLanes = Math.max(1, Math.min(8, Number(opts.lanes) || MAX_LANES));
    this.workers = []; // { w, pending, busy, alive, onProgress }
    this.nextId = 1;
    this.key = '';
    this.opening = null;
    this.idleTimer = null;
    this.execOk = null; // null = unknown, boolean once probed
  }

  _connKey(co) {
    return co ? [co.host, co.port || 22, co.username, co.pinned || ''].join('|') : '';
  }

  _touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.workers.some((x) => x.busy)) this.close();
    }, 30000);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  _spawnOne(connectOpts, stallMs) {
    return new Promise((resolve, reject) => {
      const w = new Worker(WORKER_FILE);
      const slot = { w, pending: new Map(), busy: false, alive: true, onProgress: null };
      const killAll = (e) => {
        slot.alive = false;
        for (const p of slot.pending.values()) p.reject(e);
        slot.pending.clear();
      };
      w.on('message', (m) => {
        if (!m) return;
        if (m.kind === 'progress') {
          const p = slot.pending.get(m.id);
          if (p && p.onProgress) p.onProgress(m.bytes, m.end);
          return;
        }
        const p = slot.pending.get(m.id);
        if (!p) return;
        slot.pending.delete(m.id);
        if (m.ok) p.resolve(m); else p.reject(reviveError(m.error));
      });
      w.on('error', (e) => killAll(e));
      w.on('exit', () => killAll(S.problem('LOST', 'The connection to the server dropped.')));

      const timer = setTimeout(() => {
        killAll(S.problem('UNREACHABLE', 'Worker connect timed out.'));
        w.terminate().catch(() => {});
        reject(new Error('timeout'));
      }, 15000);

      this._call(slot, { op: 'connect', connectOpts, stallMs }).then(() => {
        clearTimeout(timer);
        resolve(slot);
      }, (e) => {
        clearTimeout(timer);
        w.terminate().catch(() => {});
        reject(e);
      });
    });
  }

  _call(slot, msg, onProgress) {
    if (!slot.alive) return Promise.reject(S.problem('LOST', 'The connection to the server dropped.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      slot.pending.set(id, { resolve, reject, onProgress });
      slot.w.postMessage(Object.assign({}, msg, { id }));
    });
  }

  /** Ensure warm, pinned SSH worker connections for `controlSession` (returns alive slots, 0 if unavailable). */
  async ensure(controlSession, wanted) {
    clearTimeout(this.idleTimer);
    const co = controlSession && controlSession.opts;
    if (!co || !co.pinned || !co.host) return [];
    // Only pass the minimal pinned connection options (never extraneous flags like probe).
    const safeCo = {
      host: co.host,
      port: co.port,
      username: co.username,
      password: co.privateKey ? undefined : co.password,
      privateKey: co.privateKey || undefined,
      pinned: co.pinned
    };
    const k = this._connKey(safeCo);
    if (this.key && this.key !== k) await this.close();
    this.key = k;
    this.workers = this.workers.filter((x) => x.alive);
    const target = Math.min(this.maxLanes, Math.max(1, wanted || this.maxLanes));
    if (this.workers.length >= target) return this.workers.slice(0, target);

    if (this.opening) {
      await this.opening;
      this.workers = this.workers.filter((x) => x.alive);
      return this.workers.slice(0, target);
    }

    const need = target - this.workers.length;
    this.opening = (async () => {
      const settled = await Promise.allSettled(
        Array.from({ length: need }, () => this._spawnOne(safeCo, controlSession.stallMs))
      );
      for (const r of settled) if (r.status === 'fulfilled') this.workers.push(r.value);
    })();
    try { await this.opening; } finally { this.opening = null; }
    this.workers = this.workers.filter((x) => x.alive);
    return this.workers.slice(0, target);
  }

  abortAll() {
    for (const slot of this.workers) {
      if (slot.alive) try { slot.w.postMessage({ op: 'abort' }); } catch (_) { /* that worker already stopped */ }
    }
  }

  async close() {
    clearTimeout(this.idleTimer);
    const ws = this.workers.splice(0, this.workers.length);
    this.key = '';
    this.execOk = null;
    await Promise.all(ws.map(async (slot) => {
      slot.alive = false;
      try { await Promise.race([this._call(slot, { op: 'close' }), new Promise((r) => setTimeout(r, 800))]); } catch (_) { /* that worker already stopped */ }
      try { await slot.w.terminate(); } catch (_) { /* that worker already stopped */ }
    }));
  }

  /**
   * Striped multi-worker upload (files >= 4 MiB) with overlapped local SHA-256 and atomic rename.
   * Falls back seamlessly to single-session controlSession.upload() for small files or if < 2 workers connect.
   * Returns the same { checked, resumed } or { finish, resumed } (when o.later) as Session.upload().
   */
  async upload(controlSession, local, remote, o) {
    o = o || {};
    const size = (await fsp.stat(local)).size;
    if (size < STRIPE_MIN || controlSession.tune || this.maxLanes < 2) {
      return controlSession.upload(local, remote, o);
    }
    const lanes = await this.ensure(controlSession, this.maxLanes);
    if (lanes.length < 2) return controlSession.upload(local, remote, o);

    const dir = posix.dirname(remote);
    const part = posix.join(dir, '.' + posix.basename(remote) + '.shelf-part');
    await controlSession.mkdirp(dir);
    const old = await controlSession.stat(part);

    // Contiguous sliding work-stealing blocks: 1 MiB for 4–32 MiB files, 4 MiB for larger files.
    const blockSize = size >= (32 << 20) ? (4 << 20) : (1 << 20);
    // Safe resume backup: back up past all blocks that could have been in flight across all lanes.
    const back = lanes.length * blockSize + blockSize;
    const offset = old && old.isFile() && old.size <= size
      ? Math.max(0, Math.floor((old.size - back) / blockSize) * blockSize)
      : 0;

    // Ensure the partial file exists on the server (fresh or preserved for resume).
    if (!offset) {
      const h0 = await controlSession.p((cb) => controlSession.sftp.open(part, 'w', cb));
      await controlSession.p((cb) => controlSession.sftp.close(h0, cb));
    }

    // Check once whether the server supports fast POSIX dd exec streaming (clean paths only).
    if (this.execOk === null) this.execOk = await controlSession.canExecStream();
    const useExec = !!(this.execOk && !/[\n\r\0]/.test(part) && (offset % (1 << 20) === 0));

    // Pre-allocate remote part file on fresh uploads when exec is available (avoids HDD fragmentation).
    if (!offset && useExec && size >= (16 << 20)) {
      await controlSession.exec('truncate -s ' + size + ' -- ' + S.quote(part), 256).catch(() => {});
    }

    if (offset && o.onBytes) o.onBytes(offset, true);

    // Compute local SHA-256 in parallel with the multi-worker upload (overlapped with OS page cache).
    const localHashP = o.verify === false ? Promise.resolve('') : sha256File(local);
    localHashP.catch(() => {});

    // Build contiguous ascending block queue from `offset` to `size`.
    const queue = [];
    for (let pos = offset; pos < size; pos += blockSize) {
      queue.push({ start: pos, end: Math.min(size, pos + blockSize) });
    }

    let failed = null;
    const activeSlots = [];
    const stopPoll = o.stopped ? setInterval(() => { if (o.stopped()) this.abortAll(); }, 60) : null;

    try {
      // Open file handle on each worker (only as many lanes as there are blocks).
      const useLanes = lanes.slice(0, Math.min(lanes.length, queue.length));
      const opened = await Promise.allSettled(useLanes.map(async (slot) => {
        slot.busy = true;
        await this._call(slot, { op: 'openStripe', mode: 'up', local, remote: part, useExec });
        activeSlots.push(slot);
        return slot;
      }));
      if (!activeSlots.length) {
        const firstErr = opened.find((x) => x.status === 'rejected');
        throw (firstErr && firstErr.reason) || S.problem('LOST', 'Could not open worker lanes.');
      }

      const runLane = async (slot) => {
        while (queue.length && !failed) {
          if (o.stopped && o.stopped()) { this.abortAll(); failed = S.problem('STOPPED', 'Stopped'); break; }
          const blk = queue.shift();
          try {
            await this._call(slot, {
              op: 'block', start: blk.start, end: blk.end, stallMs: controlSession.stallMs || 60000
            }, (n) => { if (o.onBytes) o.onBytes(n); });
          } catch (e) {
            const fe = S.friendly(e, '');
            if (fe.code === 'STOPPED' || (o.stopped && o.stopped())) {
              this.abortAll();
              failed = S.problem('STOPPED', 'Stopped');
              break;
            }
            // If another lane is still alive and this lane dropped, put the block back for surviving lanes.
            slot.alive = false;
            const survivors = activeSlots.filter((x) => x !== slot && x.alive);
            if (survivors.length) {
              queue.unshift(blk);
              break;
            }
            failed = e;
            this.abortAll();
            break;
          }
        }
      };

      await Promise.all(activeSlots.map(runLane));
      if (failed) throw failed;
      if (o.stopped && o.stopped()) throw S.problem('STOPPED', 'Stopped');
    } finally {
      if (stopPoll) clearInterval(stopPoll);
      await Promise.all(activeSlots.map(async (slot) => {
        try { if (slot.alive) await this._call(slot, { op: 'closeStripe' }); } catch (_) { /* that worker already stopped */ }
        slot.busy = false;
      }));
      this._touch();
    }

    const mine = await localHashP;
    const finish = () => controlSession._finish(part, remote, size, mine, o).then((checked) => ({ checked, resumed: offset }));
    if (o.later) return { finish, resumed: offset };
    if (o.stopped && o.stopped()) throw S.problem('STOPPED', 'Stopped');
    return finish();
  }

  /**
   * Striped multi-worker download (files >= 4 MiB) with overlapped remote SHA-256 and hole-free Pause/Resume.
   * On Pause/Stop/Drop, truncates local `.shelf-part` to `committedOffset` so Resume has zero holes.
   * Returns 'sha256' | 'size' (matching transfer.pull).
   */
  async download(controlSession, remote, part, size, o) {
    o = o || {};
    const { pull } = require('./transfer');
    if (size < STRIPE_MIN || controlSession.tune || this.maxLanes < 2) {
      return pull(controlSession, remote, part, size, o);
    }
    const lanes = await this.ensure(controlSession, this.maxLanes);
    if (lanes.length < 2) return pull(controlSession, remote, part, size, o);

    const old = await fsp.stat(part).catch(() => null);
    const offset = old && old.isFile() && old.size <= size ? old.size : 0;
    if (offset >= size) {
      // Already fully downloaded locally: just verify.
      if (offset && o.onBytes) o.onBytes(offset);
      return this._verifyDownload(controlSession, remote, part, size, null, o);
    }

    // Create/preserve partial file and pre-size to (size - 1) to avoid NTFS sparse zero-fill stalls during parallel
    // writes while ensuring a hard crash can never leave a partial file whose size looks complete.
    const fh0 = await fsp.open(part, offset ? 'r+' : 'w');
    try { if (size > 1) await fh0.truncate(Math.max(offset, size - 1)); } finally { await fh0.close().catch(() => {}); }
    if (offset && o.onBytes) o.onBytes(offset);

    if (this.execOk === null) this.execOk = await controlSession.canExecStream();
    // Use exec dd only when offset is 1 MiB aligned (always true for fresh downloads, offset=0).
    const useExec = !!(this.execOk && !/[\n\r\0]/.test(remote) && (offset % (1 << 20) === 0));

    // Start remote SHA-256 in parallel with downloading (0 ms added remote hash wait!).
    const remoteHashP = o.verify === false ? Promise.resolve(null) : controlSession.sha256(remote).catch(() => null);

    // Contiguous sliding blocks (1 MiB for <= 32 MiB so Pause granularity is fine; 4 MiB for larger files).
    const blockSize = size >= (32 << 20) ? (4 << 20) : (1 << 20);
    const queue = [];
    for (let pos = offset; pos < size; pos += blockSize) {
      const end = Math.min(size, pos + blockSize);
      queue.push({ start: pos, end, isTail: end === size });
    }

    // Track exact highest contiguous byte written so Pause/Drop truncates cleanly with zero holes!
    const doneBlocks = new Map(); // start -> end
    const partialEnd = new Map(); // start -> highest contiguous writeAt within that block
    let committed = offset;
    const markDone = (start, end) => {
      doneBlocks.set(start, end);
      while (doneBlocks.has(committed)) {
        const next = doneBlocks.get(committed);
        doneBlocks.delete(committed);
        committed = next;
      }
    };

    let failed = null;
    const activeSlots = [];
    const stopPoll = o.stopped ? setInterval(() => { if (o.stopped()) this.abortAll(); }, 60) : null;

    try {
      const useLanes = lanes.slice(0, Math.min(lanes.length, queue.length));
      const opened = await Promise.allSettled(useLanes.map(async (slot) => {
        slot.busy = true;
        await this._call(slot, { op: 'openStripe', mode: 'down', local: part, remote, useExec });
        activeSlots.push(slot);
        return slot;
      }));
      if (!activeSlots.length) {
        const firstErr = opened.find((x) => x.status === 'rejected');
        throw (firstErr && firstErr.reason) || S.problem('LOST', 'Could not open worker lanes.');
      }

      const runLane = async (slot) => {
        while (queue.length && !failed) {
          if (o.stopped && o.stopped()) { this.abortAll(); failed = S.problem('STOPPED', 'Stopped'); break; }
          const blk = queue.shift();
          try {
            await this._call(slot, {
              op: 'block', start: blk.start, end: blk.end, isTail: blk.isTail, stallMs: controlSession.stallMs || 60000
            }, (n, endAt) => {
              if (typeof endAt === 'number' && endAt > (partialEnd.get(blk.start) || blk.start)) partialEnd.set(blk.start, endAt);
              if (n && o.onBytes) o.onBytes(n);
            });
            markDone(blk.start, blk.end);
          } catch (e) {
            const fe = S.friendly(e, '');
            if (fe.code === 'STOPPED' || (o.stopped && o.stopped())) {
              this.abortAll();
              failed = S.problem('STOPPED', 'Stopped');
              break;
            }
            slot.alive = false;
            const survivors = activeSlots.filter((x) => x !== slot && x.alive);
            if (survivors.length) {
              queue.unshift(blk);
              break;
            }
            failed = e;
            this.abortAll();
            break;
          }
        }
      };

      await Promise.all(activeSlots.map(runLane));
    } finally {
      if (stopPoll) clearInterval(stopPoll);
      await Promise.all(activeSlots.map(async (slot) => {
        try { if (slot.alive) await this._call(slot, { op: 'closeStripe' }); } catch (_) { /* that worker already stopped */ }
        slot.busy = false;
      }));
      this._touch();
    }

    if (failed || (o.stopped && o.stopped())) {
      // Include any contiguous prefix written in the leading in-progress block, then truncate cleanly (zero holes).
      const leadEnd = partialEnd.get(committed);
      if (leadEnd && leadEnd > committed) committed = leadEnd;
      try {
        const fh = await fsp.open(part, 'r+');
        try { await fh.truncate(committed); } finally { await fh.close().catch(() => {}); }
      } catch (_) { await fsp.unlink(part).catch(() => {}); /* can't be cut back to what surely arrived: starting over is slower, but never leaves a hole */ }
      throw failed || S.problem('STOPPED', 'Stopped');
    }

    return this._verifyDownload(controlSession, remote, part, size, remoteHashP, o);
  }

  async _verifyDownload(controlSession, remote, part, size, remoteHashP, o) {
    if (o.stopped && o.stopped()) throw S.problem('STOPPED', 'Stopped');
    const got = await fsp.stat(part);
    if (got.size !== size) throw S.problem('LOST', 'The file didn’t arrive complete.');
    if (o.verify === false) return 'size';
    if (o.onCheck) o.onCheck();
    const [mine, theirs] = await Promise.all([
      sha256File(part),
      remoteHashP || controlSession.sha256(remote)
    ]);
    if (!theirs) return 'size';
    if (theirs !== mine) {
      await fsp.rm(part, { force: true }).catch(() => {});
      throw S.problem('BAD_COPY', 'The copy on this PC didn’t match the server’s. It was removed so it can be copied again.');
    }
    return 'sha256';
  }

  /**
   * Run a batch of small/medium files concurrently across up to `maxLanes` warm workers.
   * items: array of descriptors; fn(slot, item) runs on a dedicated worker slot.
   */
  async runConcurrent(controlSession, items, fn) {
    if (!items.length) return;
    const lanes = await this.ensure(controlSession, Math.min(this.maxLanes, items.length));
    if (!lanes.length) {
      for (const item of items) await fn(null, item);
      return;
    }
    let idx = 0;
    await Promise.all(lanes.map(async (slot) => {
      slot.busy = true;
      try {
        while (idx < items.length) {
          const item = items[idx++];
          await fn(slot, item);
        }
      } finally {
        slot.busy = false;
      }
    }));
    this._touch();
  }
}

module.exports = { XferPool, sha256File, MAX_LANES, STRIPE_MIN };
