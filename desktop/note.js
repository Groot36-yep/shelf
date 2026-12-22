/*
 * Shelf desktop — problems that Shelf works around (a moment of a video that can't be read, a cover that won't load) are
 * noted in startup.log, once per kind with a count, instead of vanishing. Never file names, paths or anything typed: only
 * what Shelf was doing and the kind of error.
 */
'use strict';
let sink = null;
const seen = new Map();

/** Where notes go (main.js: its log). */
function to(fn) { sink = fn; }
/** The kind of problem, without any of its words that could name a file. */
const kind = (e) => String((e && (e.code || (/took too long/i.test(e.message || '') ? 'took too long' : e.name))) || 'unknown').slice(0, 40);
function note(what, e) {
  if (e && (e.code === 'STOPPED' || e.code === 'ABORT_ERR' || e.name === 'AbortError' || /^(stopped|cancelled)$/i.test(e.message || ''))) return; // asked to stop: no problem
  const key = what + ': ' + kind(e), n = (seen.get(key) || 0) + 1;
  seen.set(key, n);
  if (sink && (n === 1 || n === 10 || n === 100 || n % 1000 === 0)) sink('worked around: ' + key + (n > 1 ? ' (' + n + ' times)' : ''));
}
/** promise.catch(lost('reading a moment of a video')) → null, and noted. */
const lost = (what) => (e) => { note(what, e); return null; };

module.exports = { to, note, lost };
