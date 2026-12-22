/*
 * Shelf desktop — is there room? Checked before anything big is written, so a job stops with a plain message
 * instead of filling the drive (often the one Windows runs from).
 */
'use strict';

const fsp = require('fs').promises;
const path = require('path');

const SPARE = 300 * 1024 * 1024; // always left free

function sizeText(n) {
  const u = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; n = Math.max(0, n);
  while (n >= 1000 && i < u.length - 1) { n /= 1024; i++; }
  return (i < 2 ? Math.round(n) : n.toFixed(n < 10 ? 1 : 0)) + ' ' + u[i];
}

/** Bytes free on the drive a folder is (or would be) on, or null when the drive can't say. */
async function freeAt(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    try { const s = await fsp.statfs(d); return Number(s.bavail) * Number(s.bsize); } catch (e) {
      if (e.code !== 'ENOENT' || path.dirname(d) === d) return null;
    }
  }
}

/** Throws (code NOSPACE) when `bytes` more wouldn't fit there. A drive that can't say is let through. */
async function need(dir, bytes, free = freeAt) {
  if (!(bytes > 0)) return;
  const have = await free(dir);
  if (have == null || have - SPARE >= bytes) return;
  const drive = path.parse(path.resolve(dir)).root.replace(/[\\/]+$/, '') || 'the drive';
  const e = new Error('Not enough room on ' + drive + ': this needs ' + sizeText(bytes) + ', and ' + sizeText(have) + ' is free.');
  e.code = 'NOSPACE';
  throw e;
}

module.exports = { freeAt, need, sizeText, SPARE };
