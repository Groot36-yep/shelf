/*
 * Shelf desktop — Check Video Health: which videos to check, on this PC or on your Plex server, several at a time,
 * and the same check before a video is sent to your server. The checks themselves are in health.js.
 *
 * Only reads. On this PC: files you picked in Windows' own dialog, or added to the list (Shelf asks first). On the
 * server: the videos in your Plex libraries (Shelf asks first), read over the SSH connection, nothing installed there.
 * What was found is kept (without names) in health.json, so a video that hasn't changed isn't checked twice.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const health = require('./health');

const LANES = { pc: 3, server: 4, full: 2 };
const WAIT = [2, 5, 10, 20, 30, 60];

/** ctx: { handle, app, log, send(msg), pickPaths(kind) → paths, expand(paths) → files, askFirst(req), listed(paths) → paths,
 *  isVideo(name), reveal(path) }; plexSend: { withSession, cfg }; plexFix: { listVideos }. */
function setup(ctx, plexSend, plexFix) {
  const { handle, app, log } = ctx;
  const kept = health.store(path.join(app.getPath('userData'), 'health.json'));
  const children = new Set();   // the ffmpegs of a check that's running
  const picked = new Map();     // files picked for a check: path → folder it was picked from
  const shown = new Set();      // files in the last results on this PC (only these can be shown in their folder)
  let running = false, stop = false, serverOk = false;
  const allowed = new Set();    // videos in the list you said yes to, this session

  handle('shelf:healthPick', async (kind) => {
    const paths = await ctx.pickPaths(kind === 'folder' ? 'folder' : 'files');
    if (!paths.length) return null;
    picked.clear();
    for (const f of await ctx.expand(paths)) if (ctx.isVideo(f.fullPath)) picked.set(path.resolve(f.fullPath), f.relPath || path.basename(f.fullPath));
    return { files: picked.size, name: path.basename(paths[0]) || paths[0], more: paths.length - 1 };
  });

  /** o: { where: 'server' | 'picked' | 'list', paths (list), full, again } → { results, … }. Progress goes to ctx.send. */
  handle('shelf:healthScan', async (o) => {
    if (running) throw new Error('A check is already running.');
    o = o || {};
    running = true; stop = false;
    try { return o.where === 'server' ? await onServer(o) : await onPc(o); } finally { running = false; children.clear(); }
  });
  handle('shelf:healthStop', async () => { stop = true; children.forEach((c) => { try { c.kill(); } catch (e) { /* already gone */ } }); return true; });
  handle('shelf:healthReveal', async (p) => { const f = path.resolve(String(p || '')); if (shown.has(f)) ctx.reveal(f); return true; });

  // ---- Progress: how far, what was found so far, and how long it should still take ----
  function meter(total) {
    const began = Date.now(), now = new Map();
    let done = 0, fresh = 0, bad = 0, warn = 0, last = 0;
    const tell = (force, result) => {
      if (!force && Date.now() - last < 150) return;
      last = Date.now();
      let part = 0; now.forEach((x) => { part += x; });
      const secs = (Date.now() - began) / 1000, worked = fresh + part;
      ctx.send({ kind: 'progress', done, total, bad, warn, part: total ? Math.min(1, (done + part) / total) : 0, file: [...now.keys()].pop() || '', eta: worked >= 2 || part > 0.1 ? Math.round(secs / worked * (total - done - part)) : 0, result: result || null });
    };
    return {
      start: (name) => { now.set(name, 0); tell(); },
      part: (name, f) => { now.set(name, f); tell(); },
      end: (name, r, row) => { now.delete(name); done++; if (!r.kept) fresh++; if (r.status === 'bad') bad++; else if (r.status === 'warn') warn++; tell(row.status !== 'ok', row.status !== 'ok' ? row : null); },
      note: (text) => ctx.send({ kind: 'note', text })
    };
  }
  function finish(rows, total) {
    // One that plays, but is much shorter than the rest of its season: probably not the whole episode.
    const short = health.shortOnes(rows.map((r) => ({ key: r.path, folder: r.folder, name: r.name, seconds: r.seconds })));
    rows.forEach((r) => { const s = short.get(r.path); if (s) { r.problems = r.problems.concat([s]); if (r.status === 'ok') r.status = 'warn'; } });
    try { kept.flush(); } catch (e) { log('Health results couldn’t be kept (' + (e.code || e.message) + ')'); }
    const count = (s) => rows.filter((r) => r.status === s).length;
    return {
      stopped: stop, total, checked: rows.filter((r) => r.status !== 'unknown').length, ok: count('ok'), bad: count('bad'), warn: count('warn'), unknown: count('unknown'), before: rows.filter((r) => r.kept).length,
      results: rows.filter((r) => r.status !== 'ok').sort((a, b) => 'bad warn unknown'.indexOf(a.status) - 'bad warn unknown'.indexOf(b.status) || a.path.localeCompare(b.path, undefined, { numeric: true })).slice(0, 5000)
    };
  }
  const row = (f, r) => ({ path: f.path, name: f.name, folder: f.folder, size: f.size, server: !!f.server, status: r.status, problems: r.problems, seconds: r.seconds, kept: !!r.kept });

  // ---- On this PC ----
  async function onPc(o) {
    let files;
    if (o.where === 'list') {
      files = ctx.listed(o.paths);
      const ask = files.filter((f) => !allowed.has(f));
      if (ask.length && !(await ctx.askFirst(ask, {
        kind: 'deep', ok: 'Check Videos', title: ask.length === 1 ? 'Check this video?' : 'Check these ' + ask.length + ' videos?',
        lead: 'Shelf makes sure each one is all there and plays, from start to end.',
        points: [{ icon: 'lock', text: 'Nothing leaves this computer' }, { icon: 'keep', text: 'Only looks: no video is changed' }]
      }))) return { cancelled: true };
      ask.forEach((f) => allowed.add(f));
    } else files = [...picked.keys()];
    shown.clear();
    const list = files.map((f) => ({ path: f, name: path.basename(f), folder: path.dirname(f) })), m = meter(list.length), rows = [];
    let next = 0;
    const lane = async () => {
      while (next < list.length && !stop) {
        const f = list[next++];
        m.start(f.name);
        const r = await checkFile(f.path, { full: !!o.full, again: !!o.again, stopped: () => stop, onFrac: (x) => m.part(f.name, x), children, sizeTo: f });
        if (stop && r.status === 'unknown') break;
        const x = row(f, r); rows.push(x); shown.add(f.path); m.end(f.name, r, x);
      }
    };
    await Promise.all(Array.from({ length: o.full ? LANES.full : LANES.pc }, lane));
    return finish(rows, list.length);
  }
  async function checkFile(file, o) {
    const st = await fs.promises.stat(file).catch(() => null);
    const size = st ? st.size : 0, mtime = st ? Math.floor(st.mtimeMs) : 0;
    if (o.sizeTo) o.sizeTo.size = size;
    const before = st && !o.again ? kept.get(file, size, mtime, o.full) : null;
    if (before) return before;
    const r = await health.check({ file }, o);
    if (st) kept.put(file, size, mtime, r);
    return r;
  }

  // ---- On your Plex server ----
  async function onServer(o) {
    if (!serverOk) {
      const c = plexSend.cfg();
      if (!c || !c.fingerprint) throw new Error('[NO_SERVER] Set up your Plex server first.');
      const yes = await ctx.askFirst([], {
        kind: 'deep', ok: 'Check Videos', title: 'Check the videos on your Plex server?',
        lead: 'Shelf makes sure each video in your Plex libraries is all there and plays, from start to end.',
        points: [{ icon: 'lock', text: o.full ? 'Read over your SSH connection: every video in full, straight through this PC’s memory' : 'Read over your SSH connection: only a few moments of each video' },
          { icon: 'keep', text: 'Only looks: nothing on the server is changed or installed' }]
      });
      if (!yes) return { cancelled: true };
      serverOk = true;
    }
    ctx.send({ kind: 'note', text: 'Listing the videos on your server…' });
    const found = await plexFix.listVideos((n) => ctx.send({ kind: 'note', text: 'Listing the videos on your server: ' + n.toLocaleString() + ' so far…' }), () => stop);
    const list = found.files.map((f) => ({ path: f.path, name: path.posix.basename(f.path), folder: path.posix.dirname(f.path), size: f.size, mtime: f.mtime, server: true, tries: 0 }));
    const m = meter(list.length), rows = [];
    let todo = [];
    for (const f of list) {
      const before = o.again ? null : kept.get('server:' + f.path, f.size, f.mtime, !!o.full);
      if (before) { const x = row(f, before); rows.push(x); m.end(f.name, before, x); } else todo.push(f);
    }
    // A dropped connection is picked up again where it was (six times in a row without getting anywhere: that's it).
    let fails = 0;
    while (todo.length && !stop) {
      const at = rows.length;
      let lost = false;
      try {
        await plexSend.withSession(async (s) => {
          const proxy = await require('./remoteread').open(s.sftp);
          // (Once a connection has closed, a read asked for on it is never answered: nothing waits for one.)
          const LOST = { status: 'unknown', problems: [{ code: 'LOST', text: 'Couldn’t read it from the server' }], seconds: null };
          let over = false;
          const gone = new Promise((r) => { s.conn.once('close', () => { if (over) return; r(Object.assign({}, LOST)); children.forEach((x) => { try { x.kill(); } catch (e) { /* gone */ } }); }); });
          const lane = async () => {
            while (todo.length && !stop && !lost) {
              const f = todo.shift(); f.tries++;
              m.start(f.name);
              const r = await Promise.race([checkRemote(s, proxy, f, o, m), gone]);
              if (stop && r.status === 'unknown') break;
              if (r.status === 'unknown' && r.problems[0] && r.problems[0].code === 'LOST') {
                // Is it the connection, or this one file? (A drive that can't read a file any more fails the same way.)
                const there = await s.stat(f.path).then((x) => !!x, () => null);
                if (there == null) { lost = true; f.tries--; todo.unshift(f); break; }
                if (there && f.tries < 3 && !r.denied) { todo.push(f); continue; }
                Object.assign(r, !there ? { problems: [{ code: 'GONE', text: 'It isn’t there any more' }] } : r.denied ? { problems: [{ code: 'DENIED', text: 'Your account on the server isn’t allowed to read it' }] }
                  : { status: 'bad', problems: [{ code: 'UNREAD', text: 'The server couldn’t read all of it: the drive it’s on may be failing' }] });
              }
              const x = row(f, r); rows.push(x); m.end(f.name, r, x);
            }
          };
          try { await Promise.all(Array.from({ length: o.full ? LANES.full : LANES.server }, lane)); } finally { over = true; await Promise.race([proxy.close().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]); }
        });
      } catch (e) { if (/^(HOST_|AUTH|NO_LOGIN|NO_SERVER)/.test(e.code || '')) throw e; lost = true; }
      if (!lost || stop) break;
      fails = rows.length > at ? 0 : fails + 1;
      if (fails >= WAIT.length) { todo.forEach((f) => rows.push(row(f, { status: 'unknown', problems: [{ code: 'LOST', text: 'The connection to your server was lost' }], seconds: null }))); break; }
      m.note('Connection dropped. Trying again…');
      for (let t = WAIT[fails] * 4; t > 0 && !stop; t--) await new Promise((r) => setTimeout(r, 250));
    }
    log('Video health on the server: ' + rows.length + ' checked, ' + rows.filter((r) => r.status === 'bad').length + ' broken');
    return Object.assign(finish(rows, list.length), { unreadable: found.unreadable });
  }
  async function checkRemote(s, proxy, f, o, m) {
    let src;
    try { src = await proxy.add(f.path); } catch (e) { return { status: 'unknown', denied: /permission denied/i.test(e.message || ''), problems: [{ code: 'LOST', text: 'Couldn’t read it from the server' }], seconds: null }; }
    try {
      const r = await health.check(Object.assign({}, src, { failed: () => src.failed() || s.closed }), { full: !!o.full, stopped: () => stop, onFrac: (x) => m.part(f.name, x), children });
      kept.put('server:' + f.path, f.size, f.mtime, r);
      return r;
    } finally { if (!s.closed) await src.done(); }
  }

  // ---- Before a video goes to your server ----
  const ahead = new Map(); // path → the check that's running (asked for early, while the file before is being sent)
  /** → '' when it may go, else why it was held back. Never holds one back because it couldn't be checked. */
  function beforeSending(file) {
    if (!ctx.isVideo(file)) return Promise.resolve('');
    if (!ahead.has(file)) {
      const p = checkFile(file, {}).then((r) => (r.status === 'bad' ? r.problems.map((x) => x.text).join('. ') : ''), () => '');
      ahead.set(file, p);
      p.then(() => ahead.delete(file));
    }
    return ahead.get(file);
  }

  return { beforeSending, forget: () => { kept.forget(); picked.clear(); allowed.clear(); }, close: () => { stop = true; children.forEach((c) => { try { c.kill(); } catch (e) { /* gone */ } }); try { kept.flush(); } catch (e) { /* checked again */ } } };
}

module.exports = { setup };
