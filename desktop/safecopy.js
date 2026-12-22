/*
 * Shelf desktop — copying a file so that a finished-looking copy really is one.
 *
 * A copy arrives under a temporary name (".shelf-copy-….part", which Plex ignores), is flushed to the drive, read
 * back and compared with what was read from the original (SHA-256), given the original's dates, and only then given
 * its real name, never over a file that's there. Shelf closing, a power cut or a full drive part-way leaves at most
 * the temporary file (tidied the next time Shelf opens; see recover.js), never a broken video under a good name.
 */
'use strict';

const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const CHUNK = 4 * 1024 * 1024, FLUSH = 128 * 1024 * 1024;
const TEMP = /^\.shelf-(?:copy|piece|sound|convert|converting|remake|tags)-/; // what a stopped job can leave behind

async function exists(p) { try { await fsp.lstat(p); return true; } catch (e) { return false; } }

/** Give a finished temporary file its real name, never over one that's there. */
async function place(tmp, to) {
  try {
    await fsp.link(tmp, to); // atomic: fails if `to` exists
  } catch (e) {
    if (e.code === 'EEXIST') throw e;
    // Links not supported here (FAT/exFAT drives, some network shares).
    if (await exists(to)) { const err = new Error('exists'); err.code = 'EEXIST'; throw err; }
    await fsp.rename(tmp, to);
    return;
  }
  await fsp.unlink(tmp).catch(() => {}); // (the file has its real name; a leftover second name is tidied later)
}

// Reads one block while the last is being used: the reading and the writing drive are busy at the same time.
async function eachBlock(fh, size, use, onBytes) {
  let bufs = [Buffer.allocUnsafe(CHUNK), Buffer.allocUnsafe(CHUNK)], pos = 0;
  const read = (b, at) => { const p = fh.read(b, 0, CHUNK, at); p.catch(() => {}); return p; };
  let next = read(bufs[0], 0);
  for (;;) {
    const { bytesRead } = await next;
    if (!bytesRead) break;
    const now = bufs[0].subarray(0, bytesRead);
    pos += bytesRead;
    next = read(bufs[1], pos);
    await use(now, pos - bytesRead);
    bufs = [bufs[1], bufs[0]];
    if (onBytes) onBytes(pos);
  }
  return pos;
}

/** Copy from → to (see above). onFrac(0..1): the copying, then the checking. Throws, leaving nothing, on any problem. */
async function copyChecked(from, to, onFrac) {
  const tmp = path.join(path.dirname(to), '.shelf-copy-' + crypto.randomBytes(6).toString('hex') + '.part');
  let src = null, dst = null;
  try {
    src = await fsp.open(from, 'r');
    const st = await src.stat();
    dst = await fsp.open(tmp, 'wx+');
    const tell = (base, part) => (onFrac && st.size ? (n) => onFrac(Math.min(1, base + n / st.size * part)) : null);
    let flushed = 0;
    const want = crypto.createHash('sha256'), got = crypto.createHash('sha256');
    const n = await eachBlock(src, st.size, async (b, at) => {
      want.update(b);
      for (let off = 0; off < b.length;) off += (await dst.write(b, off, b.length - off, at + off)).bytesWritten;
      // (Flushed as it goes, so the progress shown is what's really on the drive, not one long wait at the end.)
      if (at + b.length - flushed >= FLUSH) { flushed = at + b.length; await dst.datasync(); }
    }, tell(0, 0.95));
    await dst.sync();
    const back = await eachBlock(dst, n, async (b) => { got.update(b); }, tell(0.95, 0.05));
    const now = await src.stat();
    if (n !== now.size || back !== n || want.digest('hex') !== got.digest('hex')) throw new Error('Copy check failed');
    // The file's own dates (Plex's "recently added", your folder's sort order, and how Undo knows its own copy).
    await dst.utimes(st.atime, st.mtime);
    await dst.close(); dst = null;
    await place(tmp, to);
  } catch (e) {
    if (dst) await dst.close().catch(() => {});
    await fsp.unlink(tmp).catch(() => {});
    if (e.code === 'ENOSPC') throw new Error('The drive filled up while copying, so the copy was removed. The original is untouched.', { cause: e });
    throw e;
  } finally {
    if (src) await src.close().catch(() => {});
  }
}

module.exports = { copyChecked, place, exists, TEMP };
