/*
 * Shelf desktop — if Shelf is closed in the middle of a rename (a crash, a power cut), nothing is lost track of.
 *
 * Before the first file is touched, everything about to happen is written down and flushed to the drive
 * ("<record>.json.plan"). It's removed when the batch ends. A plan still there when Shelf opens means the last one
 * didn't finish: every file in it is looked at where it really is now, what was done goes into the undo record (so
 * Undo works), a file caught half-way is put straight, and temporary files are tidied.
 */
'use strict';

const fsp = require('fs').promises;
const path = require('path');
const { TEMP, exists } = require('./safecopy.js');

const planPath = (journal) => journal + '.plan';

/** Write the plan and make sure it's really on the drive. */
async function writePlan(journal, plan) {
  await fsp.mkdir(path.dirname(journal), { recursive: true });
  const fh = await fsp.open(planPath(journal), 'w');
  try { await fh.writeFile(JSON.stringify(plan)); await fh.sync(); } finally { await fh.close(); }
}
const dropPlan = (journal) => fsp.rm(planPath(journal), { force: true });

const near = (a, b) => Math.abs(Number(a) - Number(b)) < 2000;
const stat = (p) => fsp.stat(p, { bigint: true }).catch(() => null);
const same = (a, b) => !!(a && b && a.ino !== 0n && a.ino === b.ino && a.dev === b.dev);

// What became of one planned file: its undo record, or null (not done, or put back to not done).
async function outcome(p, mode) {
  if (p.existed) return null; // a file with that name was already there: never Shelf's
  if (p.kind === 'case') {
    const dir = path.dirname(p.to);
    const names = await fsp.readdir(dir).catch(() => []);
    if (names.includes(path.basename(p.to))) return { from: p.from, to: p.to, caseOnly: true };
    if (names.includes(path.basename(p.from))) return null;
    const mid = names.filter((n) => n.startsWith('.shelf-case-') && path.extname(n).toLowerCase() === path.extname(p.to).toLowerCase());
    for (const n of mid) {
      const st = await stat(path.join(dir, n));
      if (st && Number(st.size) === p.size && near(st.mtimeMs, p.mtime)) { await fsp.rename(path.join(dir, n), p.to); return { from: p.from, to: p.to, caseOnly: true }; }
    }
    return null;
  }
  const [a, b] = await Promise.all([stat(p.from), stat(p.to)]);
  if (!b) return null;
  // Made from the original (split, smaller, sound changed): these only ever get their name once they're checked.
  if (p.kind === 'split') return { from: p.from, to: p.to, split: true, size: Number(b.size) };
  if (p.kind === 'made') return { from: p.from, to: p.to, converted: 'recovered', size: Number(b.size), trashed: mode === 'move' && !a };
  if (p.kind === 'tagged' && mode === 'copy') return { from: p.from, to: p.to, tagged: 'copy', size: Number(b.size) };
  const twin = Number(b.size) === p.size && near(b.mtimeMs, p.mtime);
  if (mode === 'link') return same(a, b) ? { from: p.from, to: p.to } : null;
  if (mode === 'copy') return a && twin ? { from: p.from, to: p.to } : null;
  if (!a) return twin || p.kind === 'tagged' ? { from: p.from, to: p.to } : null;
  // A move stopped with the file in both places: the original is still there, so its second name (or checked copy) goes.
  if (same(a, b) || (twin && Number(a.size) === p.size)) await fsp.unlink(p.to);
  return null;
}

/** Finish the paperwork of a batch that was cut short. Returns { done, left } (files), or null if there's nothing to do. */
async function recover(journal) {
  let plan = null;
  try { plan = JSON.parse(await fsp.readFile(planPath(journal), 'utf8')); } catch (e) { /* unreadable: Shelf closed before anything was touched */ }
  if (!plan || !Array.isArray(plan.files)) { await dropPlan(journal); return null; }
  let j = null;
  try { j = JSON.parse(await fsp.readFile(journal, 'utf8')); } catch (e) { /* nothing recorded yet */ }
  if (!j || !Array.isArray(j.done)) j = { when: plan.when, mode: plan.mode, library: plan.library, done: [] };
  const known = new Set(j.done.map((d) => d.to)), dirs = new Set();
  let left = 0;
  for (const p of plan.files) {
    dirs.add(path.dirname(p.to));
    if (known.has(p.to)) continue;
    const rec = await outcome(p, plan.mode).catch(() => null);
    if (rec) { j.done.push(rec); known.add(p.to); }
  }
  for (const p of plan.files) if (p.kind !== 'split' && !p.alt && !known.has(p.to) && !(p.other && known.has(p.other)) && await exists(p.from)) left++;
  const began = Date.parse(plan.when) || 0;
  for (const d of dirs) {
    for (const n of await fsp.readdir(d).catch(() => [])) {
      if (!TEMP.test(n)) continue;
      const st = await fsp.stat(path.join(d, n)).catch(() => null);
      if (st && st.isFile() && Math.max(st.birthtimeMs, st.ctimeMs) >= began - 2000) await fsp.unlink(path.join(d, n)).catch(() => {});
    }
  }
  if (j.done.length) {
    const tmp = journal + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(j, null, 1));
    await fsp.rename(tmp, journal);
  }
  await dropPlan(journal);
  return { done: j.done.filter((d) => !d.made).length, left };
}

/** Every unfinished batch in the history folder. */
async function recoverAll(dir) {
  const out = { done: 0, left: 0 };
  for (const n of (await fsp.readdir(dir).catch(() => [])).filter((x) => /^\d{13}-\d{1,6}\.json\.plan$/.test(x)).sort()) {
    const r = await recover(path.join(dir, n.slice(0, -'.plan'.length))).catch(() => null);
    if (r) { out.done += r.done; out.left += r.left; }
  }
  return out;
}

module.exports = { writePlan, dropPlan, recover, recoverAll, planPath };
