/*
 * Shelf desktop — the only code that touches your files.
 *
 * Safety rules, enforced here (never trusted from the window):
 *  - Only files the user picked in a system dialog (or dropped) can be renamed.
 *  - Every new name is re-cleaned here, and must land inside the chosen library folder.
 *  - Nothing is ever overwritten.
 *  - What's about to happen is written down first (recover.js), and every change goes in an undo journal, so it can
 *    be put back even if Shelf is closed half-way.
 *  - A copy only gets its real name once it's been read back and found identical (safecopy.js).
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { safeName, VIDEO_EXT, SUB_EXT, AUDIO_EXT, LYRICS_EXT } = require('../app/js/parser.js');
const subs = require('./subs.js');
const tags = require('./tags.js');
const convert = require('./convert.js');
const { copyChecked, place } = require('./safecopy.js');
const recovery = require('./recover.js');
const space = require('./space.js');

const WANTED = new Set(VIDEO_EXT.concat(SUB_EXT, AUDIO_EXT, LYRICS_EXT));
const MAX_FILES = 20000;

function isWanted(name) {
  if (name.startsWith('.')) return false;
  const ext = path.extname(name).slice(1).toLowerCase();
  return WANTED.has(ext);
}

const WALK_PARALLEL = 16; // disk reads in flight at once while looking through folders

function skipped(name) { return name.startsWith('.') || /^(\$RECYCLE\.BIN|System Volume Information)$/i.test(name); }
function byName(a, b) { return a.localeCompare(b, undefined, { numeric: true }); }

// What's at a path, in the few words expand() needs: a folder (with its names, sorted), a file
// (with its size), or something to leave alone (a link, a missing path, a file we don't want).
function kindOf(st, full) {
  if (!st || st.isSymbolicLink()) return { kind: 'skip' }; // never follow links out of the chosen folder
  if (st.isDirectory()) return { kind: 'dir' };
  if (st.isFile() && isWanted(path.basename(full))) return { kind: 'file', size: st.size };
  return { kind: 'skip' };
}
async function lookNow(full) {
  const k = kindOf(await fsp.lstat(full).catch(() => null), full);
  if (k.kind === 'dir') k.names = await listNames(full);
  return k;
}
async function listNames(full, ents) {
  try { ents = ents || await fsp.readdir(full, { withFileTypes: true }); } catch (e) { return []; }
  return ents.map((e) => e.name).filter((n) => !skipped(n)).sort(byName);
}

function limiter(n) {
  let active = 0;
  const waiting = [];
  const next = () => { active--; if (waiting.length) waiting.shift()(); };
  return (fn) => new Promise((resolve, reject) => {
    const go = () => { active++; fn().then(resolve, reject).finally(next); };
    if (active < n) go(); else waiting.push(go);
  });
}

/** Expand picked files/folders into a flat list of video + subtitle files. */
async function expand(paths, max = MAX_FILES) {
  // 1) Look through every folder at once (a few disk reads at a time). The folder listing already
  //    says what's a folder and what's a plain file, so only the files we want are looked at
  //    one by one (for their size); anything unusual (links, junctions, cloud placeholders) gets
  //    the same careful look as before.
  const seen = new Map(); // full path → kindOf() + names
  const disk = limiter(WALK_PARALLEL);
  let found = 0;
  async function look(full, type) {
    if (found >= max) return; // enough: step 2 reads anything it still needs itself
    if (type === 'file' && !isWanted(path.basename(full))) { seen.set(full, { kind: 'skip' }); return; }
    let k;
    if (type === 'dir') k = { kind: 'dir' };
    else k = kindOf(await disk(() => fsp.lstat(full)).catch(() => null), full);
    if (k.kind === 'file') found++;
    if (k.kind !== 'dir') { seen.set(full, k); return; }
    const ents = await disk(() => fsp.readdir(full, { withFileTypes: true })).catch(() => null);
    k.names = ents ? await listNames(full, ents) : [];
    seen.set(full, k);
    const types = new Map((ents || []).map((e) => [e.name, e.isDirectory() ? 'dir' : e.isFile() ? 'file' : null]));
    await Promise.all(k.names.map((n) => look(path.join(full, n), types.get(n))));
  }
  const roots = paths.map((p) => path.resolve(p));
  await Promise.all(roots.map((r) => look(r)));

  // 2) Put the list together in exactly the same order, with the same 20,000-file limit, as a
  //    folder-by-folder walk would.
  const out = [];
  async function walk(full, base) {
    if (out.length >= max) return;
    const k = seen.get(full) || await lookNow(full);
    if (k.kind === 'dir') {
      for (const n of k.names) await walk(path.join(full, n), base);
    } else if (k.kind === 'file') {
      out.push({
        name: path.basename(full),
        relPath: path.relative(base, full).split(path.sep).join('/'),
        size: k.size,
        fullPath: full,
        // The three folders it sits in (names only), e.g. ["TV", "Lost", "Season 1"],
        // so "Season 1/E02.mkv" can still be matched to its show.
        parents: path.dirname(full).split(/[\\/]+/).filter(Boolean).slice(-3)
      });
    }
  }
  for (const full of roots) await walk(full, path.dirname(full));
  return out;
}

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function exists(p) {
  try { await fsp.lstat(p); return true; } catch (e) { return false; }
}

/**
 * Is `to` the very same file as `from` under another spelling? On Windows and macOS, names that differ
 * only in capital letters ("the matrix (1999).mkv" → "The Matrix (1999).mkv") are one file.
 */
async function sameFileOtherCase(from, to) {
  if (from === to || from.toLowerCase() !== to.toLowerCase()) return false;
  return sameInode(from, to);
}

/** Change only the capital letters of a name: through a temporary name, so every file system takes it. */
async function renameCase(from, to) {
  const tmp = path.join(path.dirname(to), '.shelf-case-' + process.pid + '-' + Date.now() + path.extname(to));
  await fsp.rename(from, tmp);
  try { await fsp.rename(tmp, to); } catch (e) { await fsp.rename(tmp, from).catch(() => {}); throw e; }
  // (If `to` was a second name for the same file, rename leaves the temporary name in place: tidy it.)
  if (await exists(tmp) && await sameInode(tmp, to)) await fsp.unlink(tmp);
}
async function sameInode(a, b) {
  const [x, y] = await Promise.all([fsp.stat(a, { bigint: true }).catch(() => null), fsp.stat(b, { bigint: true }).catch(() => null)]);
  return !!(x && y && x.ino !== 0n && x.ino === y.ino && x.dev === y.dev);
}

/**
 * The folder Shelf will write into must really be inside the library (links and junctions followed).
 * Checked before any folder is made, on the nearest part of the path that already exists (the rest would
 * be made inside it). A drive that can't say where its links lead (some network and RAM drives) keeps the
 * plain check on the name.
 */
async function checkInsideReal(dir, realLibrary) {
  if (!realLibrary) return;
  let d = dir;
  while (!(await exists(d))) { const up = path.dirname(d); if (up === d) return; d = up; }
  const real = await fsp.realpath(d).catch(() => null);
  if (real && real !== realLibrary && !inside(realLibrary, real)) throw new Error('Destination is outside your library');
}

/** Move without ever overwriting. Same drive: instant. Other drive: a checked copy (safecopy.js), then remove. */
async function moveNoOverwrite(from, to, onFrac) {
  let linked = false;
  try {
    await fsp.link(from, to); // atomic: fails if `to` exists
    linked = true;
    await fsp.unlink(from);
    return;
  } catch (e) {
    if (linked) {
      await fsp.unlink(to).catch(() => {});
      throw e;
    }
    if (e.code === 'EEXIST') throw e;
    // Links not supported here (e.g. FAT/exFAT drives, some network shares): fall through.
  }
  if (await exists(to)) { const err = new Error('exists'); err.code = 'EEXIST'; throw err; }
  try {
    await fsp.rename(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await copyChecked(from, to, onFrac);
    // The original can't be removed (open in another app): the copy goes, so the file isn't in two places.
    await fsp.unlink(from).catch(async (x) => { await fsp.unlink(to).catch(() => {}); throw x; });
  }
}

/**
 * Do the renames.
 * ops: [{ source: fullPath, folder: [segments], file }]
 * opts: { library, mode: 'move'|'copy'|'link', allowed: Set<fullPath>, journalPath, onProgress }
 */
async function run(ops, opts) {
  const library = path.resolve(opts.library);
  const mode = ['move', 'copy', 'link'].includes(opts.mode) ? opts.mode : 'move';
  const results = new Array(ops.length);
  const journal = { when: new Date().toISOString(), mode, library, done: [] };
  const realLibrary = await fsp.realpath(library).catch(() => null);
  let doneCount = 0;

  // Coalesce frequent journal writes on large batches while guaranteeing every completed op is flushed before return.
  let journalDirty = false, journalChain = Promise.resolve(), lastJournalAt = 0;
  const flushJournal = (force) => {
    if (!opts.journalPath) return Promise.resolve();
    journalDirty = true;
    const now = Date.now();
    if (!force && now - lastJournalAt < 250) return Promise.resolve();
    lastJournalAt = now;
    journalChain = journalChain.then(async () => {
      if (!journalDirty) return;
      journalDirty = false;
      await writeJournal(opts.journalPath, journal);
    });
    return journalChain;
  };

  // What's about to happen, written down before the first file is touched (see recover.js), and whether it fits.
  const plan = await planBatch(ops, mode, library, opts);
  const free = opts.free || space.freeAt; // (tests stand in for a full drive)
  await space.need(library, plan.files.reduce((n, p) => n + (p.copies && !p.existed ? p.size : 0), 0), free);
  if (opts.journalPath) await recovery.writePlan(opts.journalPath, { when: journal.when, mode, library, files: plan.files });

  // Reserve destination paths up front so concurrent plain copy/move ops never race on the same filename.
  const reserved = new Set();
  const keyOf = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

  async function execOne(op, idx) {
    const res = { source: op.source, ok: false };
    results[idx] = res;
    let reservedKey = '';
    try {
      const from = path.resolve(String(op.source));
      if (!opts.allowed || !opts.allowed.has(from)) throw new Error('Not a file you picked');
      if (Array.isArray(op.split)) { await runSplit(op, from, library, opts, res, journal); if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length }); return; }
      if (!Array.isArray(op.folder) || !op.folder.length || op.folder.length > 4) throw new Error('Bad destination');
      const dir = path.join(library, ...op.folder.map(safeName));
      const wantExt = path.extname(String(op.file));
      // A lossless song made smaller (FLAC → Ogg) is the only file whose type may change.
      const shrink = op.music && convert.FORMATS[op.music.convert] && mode !== 'link' && convert.LOSSLESS_EXT.concat(['m4a']).includes(path.extname(from).slice(1).toLowerCase()) ? op.music.convert : null;
      // A video made smaller (op.smaller): .mkv or .mp4 as picked (by default an .mp4 stays .mp4, anything else is .mkv).
      const smaller = !shrink && op.smaller && mode !== 'link' && opts.makeSmaller && VIDEO_EXT.includes(path.extname(from).slice(1).toLowerCase()) ? checkSmaller(op.smaller) : null;
      const okExt = shrink ? '.' + convert.FORMATS[shrink].ext : smaller ? smallerExt(from, smaller) : path.extname(from).toLowerCase();
      if (!/^\.[A-Za-z0-9]{2,6}$/.test(wantExt) || wantExt.toLowerCase() !== okExt) throw new Error('File type would change');
      const fileName = safeName(String(op.file).slice(0, -wantExt.length)) + wantExt;
      const to = path.join(dir, fileName);
      if (!inside(library, to)) throw new Error('Destination is outside your library');
      if (path.resolve(to) === from) { res.ok = true; res.skipped = 'Already has this name'; if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length }); return; }
      const dk = keyOf(to);
      if (reserved.has(dk)) { res.skipped = 'A file with this name already exists'; if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length }); return; }
      reserved.add(dk); reservedKey = dk;
      if (!(await exists(from))) throw new Error('File not found (was it moved?)');
      // Only the capital letters change: on Windows and macOS that's the same file, not a clash.
      const caseOnly = await sameFileOtherCase(from, path.resolve(to));
      if (caseOnly && mode !== 'move') { res.ok = true; res.skipped = 'Already in your library'; if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length }); return; }
      if (!caseOnly && await exists(to)) { res.skipped = 'A file with this name already exists'; if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length }); return; }
      await checkInsideReal(dir, realLibrary);
      await fsp.mkdir(dir, { recursive: true });
      const onCopy = (f) => { if (opts.onProgress) opts.onProgress({ done: doneCount, total: ops.length, copying: Math.max(0, Math.min(1, f)) }); };
      // (Each file again as its turn comes: another app may have filled the drive since. A copy is never bigger than its original.)
      const mine = plan.at[idx];
      if (mine && (mine.copies || mine.kind === 'made')) await space.need(dir, mine.size, free);
      // A song with new tags (and cover): see runTagged.
      if (shrink) {
        await runShrink(op, from, to, dir, shrink, mode, opts, res, journal);
        if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length });
        return;
      }
      if (op.music && op.music.tags && mode !== 'link' && AUDIO_EXT.includes(path.extname(from).slice(1).toLowerCase())) {
        await runTagged(op, from, to, dir, caseOnly, mode, opts, res, journal);
        if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length });
        return;
      }
      // A video made smaller (with its loud start turned down and sound tracks changed first, if asked).
      if (smaller && !caseOnly) {
        const onFrac = (f) => { if (opts.onProgress) opts.onProgress({ done: doneCount, total: ops.length, smaller: Math.max(0, Math.min(1, f)) }); };
        await runSmaller(op, from, to, dir, smaller, mode, opts, res, journal, onFrac);
        if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length });
        return;
      }
      // A video with a loud start (a channel's logo) turned down: a new copy, like a song made smaller.
      if ((op.quiet || op.tracks) && mode !== 'link' && !caseOnly && (op.quiet ? opts.quieten : opts.retrack)) {
        await runQuiet(op, from, to, mode, opts, res, journal);
        if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length });
        return;
      }
      if (caseOnly) await renameCase(from, to);
      else if (mode === 'move') await moveNoOverwrite(from, to, onCopy);
      else if (mode === 'copy') await copyChecked(from, to, onCopy);
      else await fsp.link(from, to);
      res.ok = true;
      res.to = to;
      if (op.music && mode === 'link') res.note = 'Hard-linked: the link and your original are one file, so its tags were left as they are.';
      journal.done.push(caseOnly ? { from, to, caseOnly: true } : { from, to });
      await flushJournal(false);
    } catch (e) {
      res.error = e.code === 'EEXIST' ? 'A file with this name already exists' : e.code === 'EXDEV' ? 'Hard links only work on the same drive' : (e.message || String(e));
    } finally {
      if (reservedKey && !res.ok) reserved.delete(reservedKey);
    }
    if (opts.onProgress) opts.onProgress({ done: ++doneCount, total: ops.length });
  }

  // Run ops sequentially so OS copyFile/rename keeps sequential disk I/O without NTFS/HDD thrashing,
  // while coalesced journal writes avoid rewriting journal.json on every file in large batches.
  for (let i = 0; i < ops.length; i++) await execOne(ops[i], i);
  if (journal.done.length) await flushJournal(true);
  await journalChain;
  if (opts.journalPath) await recovery.dropPlan(opts.journalPath);
  return { results, journal };
}

/**
 * Every file of a batch, where it goes, and what it is now: { files, at } (at: by its place in ops). Only a note for
 * recovering from a crash and for checking there's room: execOne does the real checking, op by op.
 */
async function planBatch(ops, mode, library, opts) {
  const take = limiter(WALK_PARALLEL), at = new Array(ops.length), files = [];
  const libDev = await nearestDev(library);
  await Promise.all(ops.map((op, i) => take(async () => {
    try {
      const from = path.resolve(String(op.source));
      if (!opts.allowed || !opts.allowed.has(from)) return;
      const st = await fsp.stat(from);
      const note = async (folder, file, kind, more) => {
        const ext = path.extname(String(file)), to = path.join(library, ...folder.map(safeName), safeName(String(file).slice(0, -ext.length)) + ext);
        if (!inside(library, to) || to === from) return null;
        const existed = kind !== 'case' && await exists(to);
        return Object.assign({ from, to, kind, size: st.size, mtime: st.mtimeMs, existed }, more);
      };
      if (Array.isArray(op.split)) {
        const pieces = [];
        for (const p of op.split) { const x = await note(p.folder, p.file, 'split', { copies: false }); if (x) pieces.push(x); }
        if (pieces.length) pieces[0].copies = true; // (together, about as big as the original)
        at[i] = pieces;
        return;
      }
      const made = mode !== 'link' && (op.smaller || op.quiet || op.tracks || (op.music && op.music.convert));
      const plain = await note(op.folder, op.file, made ? 'made' : op.music && op.music.tags && mode !== 'link' ? 'tagged' : 'plain');
      if (!plain) return;
      if (!made && await sameFileOtherCase(from, plain.to)) { plain.kind = 'case'; plain.existed = false; }
      plain.copies = !made && plain.kind !== 'case' && (mode === 'copy' || (mode === 'move' && libDev != null && st.dev !== libDev));
      at[i] = [plain];
      // Made smaller, unless it wouldn't be: then it goes in as it is, under its own type.
      const srcExt = path.extname(from), other = plain.to.slice(0, plain.to.length - path.extname(plain.to).length) + srcExt;
      if (op.smaller && other !== plain.to) at[i].push({ from, to: other, kind: 'plain', size: st.size, mtime: st.mtimeMs, existed: await exists(other), alt: true });
      if (at[i][1]) plain.other = other;
    } catch (e) { /* missing or not allowed: execOne says so */ }
  })));
  for (let i = 0; i < at.length; i++) if (at[i]) { files.push(...at[i]); at[i] = at[i][0]; }
  return { files, at };
}
async function nearestDev(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const st = await fsp.stat(d).catch(() => null);
    if (st) return st.dev;
    if (path.dirname(d) === d) return null;
  }
}

// Only these tag fields can come from the window (the cover never does: Shelf fetches it itself).
function cleanTags(v) {
  const out = {};
  for (const k of tags.FIELDS) {
    if (k === 'cover' || !(k in v)) continue;
    const x = v[k];
    if (Array.isArray(x)) out[k] = x.slice(0, 10).map((s) => String(s).slice(0, 300));
    else if (typeof x === 'number') out[k] = Math.max(0, Math.min(9999, Math.floor(x) || 0));
    else if (typeof x === 'boolean') out[k] = x;
    else out[k] = String(x == null ? '' : x).slice(0, 500);
  }
  return out;
}
// Old covers (for Undo) are kept once each, next to the journal, instead of inside it.
async function stashCover(journalPath, c) {
  if (!c || !c.data || !journalPath) return null;
  const buf = Buffer.from(c.data, 'base64'), id = require('crypto').createHash('sha1').update(buf).digest('hex');
  const dir = journalPath + '.covers';
  await fsp.mkdir(dir, { recursive: true });
  if (!(await exists(path.join(dir, id)))) await fsp.writeFile(path.join(dir, id), buf);
  return { mime: c.mime, ref: id };
}
/**
 * A song: renamed like any file, and given its new tags and cover.
 *  - copy: the copy is written with the new tags (your original is never touched).
 *  - move: moved, then its tags changed (through a checked copy); the old values go in the journal for Undo.
 * The album's cover picture can also be saved once as cover.jpg in the album folder.
 */
async function runTagged(op, from, to, dir, caseOnly, mode, opts, res, journal) {
  const values = cleanTags(op.music.tags);
  const want = op.music.cover && opts.coverFor ? op.music.cover : null;
  let embed = null;
  if (want && want.embed) embed = await opts.coverFor(want, 500).catch(() => null);
  if (embed) values.cover = embed;
  let rec;
  if (mode === 'copy' && !caseOnly) {
    await tags.writeTo(from, to, values);
    const st = await fsp.stat(to);
    rec = { from, to, tagged: 'copy', size: st.size };
  } else {
    if (caseOnly) await renameCase(from, to); else await moveNoOverwrite(from, to);
    rec = caseOnly ? { from, to, caseOnly: true } : { from, to };
    journal.done.push(rec);
    if (opts.journalPath) await writeJournal(opts.journalPath, journal);
    try {
      const old = await tags.writeTo(to, to, values);
      if (old.cover !== undefined) old.cover = old.cover ? await stashCover(opts.journalPath, old.cover) : null;
      rec.oldTags = old;
    } catch (e) {
      res.note = 'Renamed, but its tags couldn’t be changed (' + (e.message || e) + ').';
    }
  }
  if (!journal.done.includes(rec)) journal.done.push(rec);
  await folderCover(want, dir, opts, journal);
  if (opts.journalPath) await writeJournal(opts.journalPath, journal);
  res.ok = true; res.to = to; res.tagged = !res.note;
}

// The album's cover as a picture in its folder (once, never over one that's there; Undo removes it).
async function folderCover(want, dir, opts, journal) {
  if (!want || !want.folder || !opts.coverFor) return;
  const pic = path.join(dir, 'cover.jpg');
  if (await exists(pic)) return;
  const big = await opts.coverFor(want, 1200).catch(() => null);
  if (big && /jpe?g/i.test(big.mime)) {
    await fsp.writeFile(pic, big.data, { flag: 'wx' }).then(() => journal.done.push({ made: pic, size: big.data.length }), () => {});
  }
}

/**
 * A new copy was made in place of an original: written in the undo record first, and only then (Move) does the
 * original go to the Recycle Bin. A bin that won't take it (a network drive) leaves the original where it is.
 */
async function recordThenBin(rec, from, mode, opts, res, journal) {
  if (mode === 'move' && opts.trash) rec.trashed = true; else if (mode === 'move') rec.keptOriginal = true;
  journal.done.push(rec);
  if (opts.journalPath) await writeJournal(opts.journalPath, journal);
  if (!rec.trashed) return;
  try { await opts.trash(from); } catch (e) {
    rec.trashed = false; rec.keptOriginal = true;
    res.note = 'The original couldn’t go to the Recycle Bin, so it’s still where it was.';
    if (opts.journalPath) await writeJournal(opts.journalPath, journal);
  }
}

/**
 * A lossless song made smaller (convert.js): the smaller copy is made (with every tag and the cover), given its
 * new tags, and checked. Copy: your original stays. Move: your original goes to the Recycle Bin, only now.
 */
async function runShrink(op, from, to, dir, format, mode, opts, res, journal) {
  await convert.toSmaller(from, to, format);
  const rec = { from, to, converted: format };
  try {
    const values = op.music.tags ? cleanTags(op.music.tags) : {};
    const want = op.music.cover && opts.coverFor ? op.music.cover : null;
    if (want && want.embed) { const c = await opts.coverFor(want, 500).catch(() => null); if (c) values.cover = c; }
    if (Object.keys(values).length) await tags.writeTo(to, to, values);
  } catch (e) { res.note = 'Made smaller, but its new tags couldn’t be written (' + (e.message || e) + ').'; }
  rec.size = (await fsp.stat(to)).size;
  await recordThenBin(rec, from, mode, opts, res, journal);
  // (Its album's cover.jpg too, as for a song that's only renamed.)
  await folderCover(op.music.cover && opts.coverFor ? op.music.cover : null, dir, opts, journal);
  if (opts.journalPath) await writeJournal(opts.journalPath, journal);
  res.ok = true; res.to = to; res.converted = format; res.trashed = !!rec.trashed;
}

/**
 * A video whose loud start (op.quiet: { start, end, gain }) is turned down, and/or whose sound tracks change
 * (op.tracks: which to keep, which plays first, one added from another file): a new copy is written and checked
 * (loudstart.js, audiotracks.js). Copy: your original stays. Move: your original goes to the Recycle Bin, only now.
 * Undo removes the copy (as for a song made smaller).
 */
function checkQuiet(q) {
  const cut = { start: +q.start, end: +q.end, gain: +q.gain };
  if (!(cut.start >= 0 && cut.end > cut.start && cut.end <= 31 && cut.gain < 0 && cut.gain >= -24)) throw new Error('Bad loud start');
  return cut;
}
async function runQuiet(op, from, to, mode, opts, res, journal) {
  const cut = op.quiet ? checkQuiet(op.quiet) : null;
  const tracks = op.tracks || null;
  if (tracks && (typeof tracks !== 'object' || !Array.isArray(tracks.keep))) throw new Error('Bad sound tracks');
  if (cut) await opts.quieten(from, to, cut, tracks);
  else if (opts.retrack) await opts.retrack(from, to, tracks);
  else throw new Error('Sound tracks can’t be changed here');
  const rec = { from, to, converted: 'quiet', size: (await fsp.stat(to)).size };
  await recordThenBin(rec, from, mode, opts, res, journal);
  res.ok = true; res.to = to; res.quieted = cut ? cut.gain : null; res.retracked = !!tracks; res.trashed = !!rec.trashed;
}

/**
 * A video made smaller (op.smaller: { codec, level, height, container }): opts.makeSmaller(src, to, smaller, onFrac) re-encodes it
 * (videoconvert.js: the setting for that quality level is found on samples first) and checks the copy. If its loud
 * start is turned down or its sound tracks change too, that copy is made first (next to where it goes) and made
 * smaller in turn. Copy: your original stays. Move: your original goes to the Recycle Bin, only now. Undo removes
 * the smaller copy (as for a song made smaller). If it wouldn't come out smaller, the file is renamed as it is.
 */
function checkSmaller(o) {
  if (!o || typeof o !== 'object') throw new Error('Bad smaller');
  const codec = ['hevc', 'h264', 'av1'].includes(o.codec) ? o.codec : 'hevc';
  const level = ['same', 'close', 'small'].includes(o.level) ? o.level : 'close';
  const height = [2160, 1440, 1080, 720, 576, 480, 360].includes(Number(o.height)) ? Number(o.height) : 0; // 0: as it is
  const container = ['mkv', 'mp4'].includes(o.container) ? o.container : ''; // '': an .mp4 stays .mp4, else .mkv
  return { codec, level, height, container };
}
function smallerExt(from, o) { return o && o.container ? '.' + o.container : path.extname(from).toLowerCase() === '.mp4' ? '.mp4' : '.mkv'; }
async function runSmaller(op, from, to, dir, smaller, mode, opts, res, journal, onFrac) {
  const srcExt = path.extname(from);
  const sound = (op.quiet || op.tracks) && (op.quiet ? opts.quieten : opts.retrack);
  let src = from, soundCopy = null, made = null;
  try {
    if (sound) {
      soundCopy = path.join(dir, '.shelf-sound-' + require('crypto').randomBytes(4).toString('hex') + srcExt);
      const cut = op.quiet ? checkQuiet(op.quiet) : null;
      const tracks = op.tracks || null;
      if (tracks && (typeof tracks !== 'object' || !Array.isArray(tracks.keep))) throw new Error('Bad sound tracks');
      if (cut) await opts.quieten(from, soundCopy, cut, tracks); else await opts.retrack(from, soundCopy, tracks);
      src = soundCopy;
      res.quieted = cut ? cut.gain : null; res.retracked = !!tracks;
    }
    try {
      made = await opts.makeSmaller(src, to, smaller, onFrac);
    } catch (e) {
      if (!/\[BIGGER\]/.test(e.message || '')) throw e;
      made = null; // already about as small as it gets at that quality: renamed as it is
    }
    if (made) {
      const rec = { from, to: made.out || to, converted: 'video', size: (await fsp.stat(made.out || to)).size };
      await recordThenBin(rec, from, mode, opts, res, journal);
      res.ok = true; res.to = rec.to; res.trashed = !!rec.trashed;
      res.smaller = { before: made.before, after: made.bytes };
      return;
    }
    // Not smaller: the file goes in as it is (with its original type; the sound copy if one was made).
    const plain = to.slice(0, to.length - path.extname(to).length) + srcExt;
    if (path.resolve(plain) !== path.resolve(to) && await exists(plain)) { res.skipped = 'A file with this name already exists'; return; }
    if (soundCopy) {
      await place(soundCopy, plain); soundCopy = null;
      const rec = { from, to: plain, converted: 'quiet', size: (await fsp.stat(plain)).size };
      await recordThenBin(rec, from, mode, opts, res, journal);
      res.trashed = !!rec.trashed;
    } else {
      if (mode === 'move') await moveNoOverwrite(from, plain); else await copyChecked(from, plain);
      journal.done.push({ from, to: plain });
    }
    if (opts.journalPath) await writeJournal(opts.journalPath, journal);
    res.ok = true; res.to = plain; res.notSmaller = true;
  } finally {
    if (soundCopy) await fsp.unlink(soundCopy).catch(() => {});
  }
}

/**
 * One video → one file per cartoon (op.split: [{ start, end, folder, file }]).
 * Each piece is written under a temporary name next to where it goes, checked, then given its
 * name (never over an existing file). The original is left exactly where it is.
 */
async function runSplit(op, from, library, opts, res, journal) {
  if (!op.split.length || op.split.length > 6) throw new Error('Bad split');
  const ext = path.extname(from);
  const isSub = subs.CAN_SPLIT.includes(ext.slice(1).toLowerCase());
  if (!isSub && SUB_EXT.includes(ext.slice(1).toLowerCase())) throw new Error('This kind of subtitle can’t be split');
  if (!isSub && !opts.writePiece) throw new Error('Splitting isn’t available');
  if (!(await exists(from))) throw new Error('File not found (was it moved?)');
  // Work out and check every destination first, so nothing is written if any is wrong.
  const plan = op.split.map((p) => {
    if (!Array.isArray(p.folder) || !p.folder.length || p.folder.length > 4) throw new Error('Bad destination');
    const wantExt = path.extname(String(p.file));
    if (wantExt.toLowerCase() !== ext.toLowerCase()) throw new Error('File type would change');
    const dir = path.join(library, ...p.folder.map(safeName));
    const to = path.join(dir, safeName(String(p.file).slice(0, -wantExt.length)) + wantExt);
    if (!inside(library, to)) throw new Error('Destination is outside your library');
    const start = Number(p.start), end = Number(p.end);
    if (!(start >= 0 && end > start + 30)) throw new Error('Bad split points');
    return { dir, to, start, end };
  });
  if (new Set(plan.map((p) => p.to.toLowerCase())).size !== plan.length) throw new Error('Two pieces would get the same name');
  // A loud start (a channel's logo) is turned down in the piece it's in: the first, which starts where the video does.
  const cut = !isSub && op.quiet && opts.quieten ? checkQuiet(op.quiet) : null;
  const quietIn = cut ? plan.findIndex((p) => p.start <= 0.05 && cut.end < p.end) : -1;
  for (const p of plan) if (await exists(p.to)) { res.skipped = 'A file with this name already exists: ' + path.basename(p.to); return; }
  const realLibrary = await fsp.realpath(library).catch(() => null);
  for (const p of plan) await checkInsideReal(p.dir, realLibrary);
  if (!isSub) await space.need(library, (await fsp.stat(from)).size, opts.free || space.freeAt);
  // A text subtitle is cut in memory at the same points as its video (times moved to match each piece).
  let subParts = null;
  if (isSub) {
    const st = await fsp.stat(from);
    if (st.size > 20 * 1024 * 1024) throw new Error('Subtitle file is too big');
    subParts = subs.splitSubtitleBytes(await fsp.readFile(from), ext.slice(1), plan);
    if (!subParts) throw new Error('This subtitle’s text format can’t be split');
  }
  const made = [];
  try {
    for (let k = 0; k < plan.length; k++) {
      const p = plan[k];
      if (subParts && !subParts[k].cues) continue; // nothing is said in this part: no empty file
      await fsp.mkdir(p.dir, { recursive: true });
      if (subParts) {
        await fsp.writeFile(p.to, subParts[k].data, { flag: 'wx' }); // never over an existing file
        made.push(p.to);
        journal.done.push({ from, to: p.to, split: true, size: subParts[k].data.length });
        if (opts.journalPath) await writeJournal(opts.journalPath, journal);
        continue;
      }
      const tmp = path.join(p.dir, '.shelf-piece-' + process.pid + '-' + Date.now() + ext);
      await opts.writePiece(from, p.start, p.end, tmp);
      let piece = tmp;
      if (k === quietIn) {
        // (A second copy of the piece with only that stretch of sound turned down; checked before it's used.)
        piece = path.join(p.dir, '.shelf-piece-' + process.pid + '-' + Date.now() + '-q' + ext);
        try { await opts.quieten(tmp, piece, cut, null); } finally { await fsp.unlink(tmp).catch(() => {}); }
        res.quieted = cut.gain;
      }
      await moveNoOverwrite(piece, p.to).catch(async (e) => { await fsp.unlink(piece).catch(() => {}); throw e; });
      const st = await fsp.stat(p.to);
      made.push(p.to);
      journal.done.push({ from, to: p.to, split: true, size: st.size });
      if (opts.journalPath) await writeJournal(opts.journalPath, journal);
    }
  } catch (e) {
    // Don't leave half a split behind.
    for (const m of made) {
      await fsp.unlink(m).catch(() => {});
      journal.done = journal.done.filter((d) => d.to !== m);
      await removeEmptyDirs(path.dirname(m), library);
    }
    if (opts.journalPath) await writeJournal(opts.journalPath, journal);
    throw e;
  }
  if (!made.length) { res.skipped = 'No lines to split'; return; }
  res.ok = true; res.to = made[0]; res.pieces = made; res.split = true;
  if (isSub) res.subtitle = true;
}

async function writeJournal(p, journal) {
  await fsp.mkdir(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(journal, null, 1));
  await fsp.rename(tmp, p);
}

async function readJournal(p) {
  try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch (e) { return null; }
}

/** Put the last batch back — but never delete or move anything Shelf didn't create. */
async function undo(journalPath) {
  const j = await readJournal(journalPath);
  if (!j || !Array.isArray(j.done) || !j.done.length) return { undone: 0, kept: 0, nothing: true, restored: [] };
  let undone = 0, kept = 0;
  const inTrash = []; // originals of songs made smaller (Move): in the Recycle Bin
  const restored = [];
  const remaining = []; // records whose undo failed transiently (e.g. locked file): kept so Undo can be retried
  for (const rec of j.done.slice().reverse()) {
    const { from, to } = rec;
    try {
      if (rec.tagsOnly && rec.oldTags) {
        // Only the song's old tags were left to put back (its name was already put back earlier).
        if (!(await exists(from))) { kept++; continue; }
        const old = Object.assign({}, rec.oldTags);
        if (old.cover && old.cover.ref) old.cover = { mime: old.cover.mime, data: await fsp.readFile(path.join(journalPath + '.covers', String(old.cover.ref).replace(/[^0-9a-f]/g, ''))).catch(() => null) };
        if (old.cover && !old.cover.data) delete old.cover;
        await tags.writeTo(from, from, old);
        undone++;
        continue;
      }
      if (rec.made) {
        // A cover picture Shelf saved in an album folder: removed if it's still what Shelf wrote.
        const st = inside(path.resolve(j.library), path.resolve(rec.made)) ? await fsp.stat(rec.made).catch(() => null) : null;
        if (st && st.size === rec.size) await fsp.unlink(rec.made);
        continue;
      }
      if (!inside(path.resolve(j.library), path.resolve(to))) { kept++; continue; }
      if (rec.converted) {
        // A smaller copy Shelf made: removed if it's still what Shelf wrote. The original was never changed (with
        // Move it went to the Recycle Bin, where it can be put back from).
        const st = await fsp.stat(to).catch(() => null);
        if (st && st.size === rec.size) { await fsp.unlink(to); undone++; if (rec.trashed) inTrash.push(from); } else kept++;
        await removeEmptyDirs(path.dirname(to), j.library);
        continue;
      }
      if (rec.tagged === 'copy') {
        // A tagged copy of a song: removed if it's still exactly what Shelf wrote. The original was never touched.
        const st = await fsp.stat(to).catch(() => null);
        if (st && st.size === rec.size) { await fsp.unlink(to); undone++; } else kept++;
        await removeEmptyDirs(path.dirname(to), j.library);
        continue;
      }
      let tagsFailed = false;
      if (rec.oldTags && (await exists(to))) {
        // A song whose tags Shelf changed: its old tags (and cover) go back first. If that fails, still
        // move the file back to its old name and keep just the tag restore for Undo to try again.
        try {
          const old = Object.assign({}, rec.oldTags);
          if (old.cover && old.cover.ref) old.cover = { mime: old.cover.mime, data: await fsp.readFile(path.join(journalPath + '.covers', String(old.cover.ref).replace(/[^0-9a-f]/g, ''))).catch(() => null) };
          if (old.cover && !old.cover.data) delete old.cover; // (its picture went missing: leave the cover as it is)
          await tags.writeTo(to, to, old);
        } catch (e) { tagsFailed = true; }
      }
      if (rec.split) {
        // A piece Shelf cut: remove it only if it's still exactly what Shelf wrote. The original was never touched.
        const st = await fsp.stat(to).catch(() => null);
        if (st && st.size === rec.size) { await fsp.unlink(to); undone++; } else kept++;
        await removeEmptyDirs(path.dirname(to), j.library);
        continue;
      }
      if (rec.caseOnly) {
        // Only the capital letters changed: change them back (if it's still the same file).
        if (await sameFileOtherCase(path.resolve(to), path.resolve(from))) {
          await renameCase(to, from); restored.push(from); undone++;
          if (tagsFailed) remaining.push({ from, to: from, tagsOnly: true, oldTags: rec.oldTags });
        } else kept++;
        continue;
      }
      if (j.mode === 'move') {
        if ((await exists(to)) && !(await exists(from))) {
          await fsp.mkdir(path.dirname(from), { recursive: true });
          await moveNoOverwrite(to, from);
          restored.push(from);
          undone++;
          if (tagsFailed) remaining.push({ from, to: from, tagsOnly: true, oldTags: rec.oldTags });
        } else kept++;
      } else {
        const [a, b] = await Promise.all([
          fsp.stat(from, { bigint: true }).catch(() => null),
          fsp.stat(to, { bigint: true }).catch(() => null)
        ]);
        if (!a || !b) { kept++; continue; }
        const same = j.mode === 'link'
          ? a.ino !== 0n && a.ino === b.ino && a.dev === b.dev
          : a.size === b.size && Math.abs(Number(a.mtimeMs - b.mtimeMs)) < 2000;
        if (same) { await fsp.unlink(to); undone++; } else kept++;
      }
      await removeEmptyDirs(path.dirname(to), j.library);
    } catch (e) { kept++; if (!e || e.code !== 'ENOENT') remaining.push(rec); }
  }
  if (remaining.length) {
    await writeJournal(journalPath, Object.assign({}, j, { done: remaining.reverse() }));
  } else {
    await fsp.unlink(journalPath).catch(() => {});
    await fsp.rm(journalPath + '.covers', { recursive: true, force: true }).catch(() => {});
  }
  return { undone, kept, restored, inTrash };
}

// Tidy up folders Shelf made that are now empty (never the library itself).
async function removeEmptyDirs(dir, library) {
  library = path.resolve(library);
  while (inside(library, dir)) {
    try { await fsp.rmdir(dir); } catch (e) { return; }
    dir = path.dirname(dir);
  }
}

module.exports = { expand, run, undo, recoverAll: recovery.recoverAll, readJournal, inside, removeEmptyDirs, sameFileOtherCase };
