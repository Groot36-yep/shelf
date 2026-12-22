/*
 * Shelf desktop — Read Title Cards: the videos the window asks about, read several at a time (scan.js), listened to when
 * no card is found (listen.js), and what each one showed sent back as it comes.
 * main: what it uses of main.js (listed there, where it starts).
 */
'use strict';

const path = require('path');
const os = require('os');
const probe = require('./probe');
const P = require('../app/js/parser.js');
const { lost } = require('./note.js');

const cardeye = require('./cardeye.js');
const { fastReader } = require('./fastscan.js');
const hwaccel = require('./hwaccel');
const loudstart = require('./loudstart');
// The show's episodes, as the fast look wants them: not the ones a video this short couldn't be.
function fastList(f, secs, titlesFor, runtimesFor, keysFor, seasonFor) {
  const mins = runtimesFor.get(f) || [], keys = keysFor.get(f) || [];
  // (Its real season and number: a two-parter's half is told by the file's own number, and a far-off season is a doubt.)
  return titlesFor.get(f).map((name, n) => {
    const [season, number] = String(keys[n] || '').split('x').map(Number);
    return { name, season: Number.isFinite(season) ? season : 1, number: Number.isFinite(number) ? number : n + 1, runtime: mins[n] || null };
  }).filter((e) => !P.tooShortFor(e, secs / 60, seasonFor.get(f)));
}

// 1080p or more: decoding it is worth the graphics card (smaller video is quicker on the processor).
const bigPicture = (f) => hwaccel.videoInfo(f).then((v) => !!v && v.height >= 1000, () => false);
// What Shelf asks before it looks inside your videos.
function question(files, n, where, deep) {
  if (deep) return {
    kind: 'deep', ok: 'Deep Scan', title: n(files, 'Deep scan this video for its title cards?', 'Deep scan these # videos for their title cards?'),
    lead: 'Shelf takes a much closer look at every spot a title card could be, reading each one many ways.',
    points: where.concat([{ icon: 'clock', text: 'Takes a few minutes per video' }])
  };
  return {
    kind: 'cards', ok: 'Read Title Cards', title: n(files, 'Read this video’s title cards?', 'Read the title cards of # videos?'),
    lead: 'Shelf reads the words on a few still frames, and for shows that don’t show the episode’s name it listens to the first minutes, to find out which episodes ' + n(files, 'it holds.', 'they hold.'),
    points: where.concat([{ icon: 'clock', text: cardeye.available() ? 'A second or two per video, longer for the hard ones' : 'About 10–40 seconds per video' }])
  };
}

module.exports = function readCards(main) {
  const { askFirst, handle, lastHeard, lastMissed, listener, lookApproved, n, pickedVideos, readLearned, scanner, writeLearned } = main;

  // jobs: [{ path, titles: [episode titles of that show] }]. A video on your Plex server (listed by Fix My
  // Plex Library) comes as { remote: its path there, titles } and is read over the SSH connection (remoteread.js).
  handle('shelf:loudDone', () => loudstart.done());
  handle('shelf:readCards', async (jobs, how) => {
    if (!Array.isArray(jobs)) return {};
    const deep = !!(how && how.deep);
    const onServer = new Set(); // keys of videos on the server (their path there, never resolved on this PC)
    const keyOf = (j) => {
      if (typeof j.path === 'string') return path.resolve(j.path);
      const r = String(j.remote);
      if (main.plexFix.isListed(r) && P.VIDEO_EXT.includes(path.posix.extname(r).slice(1).toLowerCase())) { onServer.add(r); return r; }
      return null;
    };
    jobs = jobs.filter((j) => j && (typeof j.path === 'string' || typeof j.remote === 'string')).map((j) => Object.assign({}, j, { key: keyOf(j) })).filter((j) => j.key);
    const titlesFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.titles) ? j.titles.map(String).slice(0, 3000) : []]));
    // Each title's description and its place in the list (season x number), for matching what's heard.
    const aboutsFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.abouts) ? j.abouts.slice(0, 3000).map((a) => String(a || '').slice(0, 600)) : []]));
    const keysFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.keys) ? j.keys.slice(0, 3000).map(String) : []]));
    const seasonFor = new Map(jobs.map((j) => [j.key, Number.isInteger(j.season) ? j.season : null]));
    const runtimesFor = new Map(jobs.map((j) => [j.key, Array.isArray(j.runtimes) ? j.runtimes.slice(0, 3000).map((m) => Math.max(0, Math.min(600, Number(m) || 0))) : []]));
    const nearFor = new Map(jobs.map((j) => [j.key, new Set(Array.isArray(j.near) ? j.near.map(String).slice(0, 200) : [])]));
    const showFor = new Map(jobs.map((j) => [j.key, String(j.show || '').slice(0, 200)]));
    const namedFor = new Map(jobs.map((j) => [j.key, /^\d{1,4}x\d{1,5}$/.test(String(j.named || '')) ? String(j.named) : null]));
    const okHere = new Set(pickedVideos([...titlesFor.keys()].filter((k) => !onServer.has(k))));
    const files = [...titlesFor.keys()].filter((k) => onServer.has(k) || okHere.has(k)).slice(0, 2000); // in the order asked (the list's order)
    if (!files.length) return {};
    const someOnServer = files.some((f) => onServer.has(f));
    const where = someOnServer
      ? [{ icon: 'lock', text: 'Videos on your Plex server: only the minutes Shelf needs are read, over your SSH connection' }, { icon: 'trash', text: 'Nothing is saved, and nothing is installed on the server' }]
      : [{ icon: 'lock', text: 'Happens on this computer. Nothing is uploaded' }, { icon: 'trash', text: 'Frames and sound are deleted straight away' }];
    // The closer look Shelf takes by itself straight after a read you said yes to (for the videos that read didn't
    // recognise) isn't asked about again: you already said Shelf may look inside them. (Deep Scan, when you click
    // it, still asks.) Videos on your server are always asked about.
    const canFast = (f) => !deep && !onServer.has(f) && cardeye.available();
    const followUp = deep && !!(how && how.followUp) && files.every((f) => !onServer.has(f) && lookApproved.has(f));
    if (files.some(canFast)) cardeye.start().catch(() => {}); // takes two seconds: ready by the time you've answered
    const yes = followUp || await askFirst(files, question(files, n, where, deep));
    if (!yes) return null;
    files.forEach((f) => { if (!onServer.has(f)) lookApproved.add(f); }); // you said yes to Shelf looking inside these
    const scan = scanner(); // loaded only when you use it
    main.cardCancel = false;
    const send = (msg) => { if (main.win && !main.win.isDestroyed()) main.win.webContents.send('shelf:cardProgress', msg); };
    const out = {};
    // What Shelf learns about each show as it goes: a show whose first videos have no readable title card but
    // whose episodes were recognised by listening is only listened to from then on (much quicker).
    // It starts from what earlier scans of the show learned (see learnedPath). (A show only listened to is still read
    // for cards once each scan, so a wrong early judgement isn't kept for ever.)
    const learned = readLearned(), keepLast = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'number' && isFinite(x)).slice(-12) : []);
    const showSeen = new Map(); // show → { files, cards, heard, ... }
    const seenFor = (show) => {
      if (showSeen.has(show)) return showSeen.get(show);
      const k = (show && learned[show]) || {}, num = (x) => Math.max(0, Math.min(1e6, Math.floor(Number(x) || 0)));
      const s = {
        files: followUp ? num(k.files) : Math.min(num(k.files), 1), cards: num(k.cards), heard: num(k.heard), seasons: [], listened: num(k.listened), needMore: 0,
        words: new Map(Array.isArray(k.words) ? k.words.filter((w) => Array.isArray(w) && typeof w[0] === 'string').map((w) => [w[0], num(w[1])]) : []),
        looked: num(k.looked), onScreen: new Map(Array.isArray(k.onScreen) ? k.onScreen.filter((w) => Array.isArray(w) && typeof w[0] === 'string' && /^[a-z]{4,20}$/.test(w[0])).slice(0, 300).map((w) => [w[0], num(w[1])]) : []),
        firstCard: keepLast(k.firstCard), afterBlack: keepLast(k.afterBlack), afterQuiet: keepLast(k.afterQuiet), quietLen: keepLast(k.quietLen), quickAll: !!k.quickAll
      };
      showSeen.set(show, s);
      return s;
    };
    // (Saved after each video, so a scan stopped part way still teaches the next one.)
    const rememberShow = (show, s) => {
      if (!show) return;
      const words = [...s.words].filter(([, n]) => n >= Math.max(2, s.listened * 0.3)).sort((a, b) => b[1] - a[1]).slice(0, 300);
      const onScreen = [...s.onScreen].filter(([, n]) => n >= Math.max(2, s.looked * 0.15)).sort((a, b) => b[1] - a[1]).slice(0, 300);
      learned[show] = { at: Date.now(), files: s.files, cards: s.cards, heard: s.heard, listened: s.listened, words, looked: s.looked, onScreen, quickAll: s.quickAll,
        firstCard: keepLast(s.firstCard), afterBlack: keepLast(s.afterBlack), afterQuiet: keepLast(s.afterQuiet), quietLen: keepLast(s.quietLen) };
      try { writeLearned(learned); } catch (e) { /* not kept: the next scan learns it again */ }
    };
    // Words on screen in a good share of the show's videos (at least three) that were never their title: its credits
    // ("Story By Jennifer Keene" read as "Imperfect Storm"), its logo. They don't count towards a title (see matchCardText).
    const usualOnScreen = (s) => (s.looked >= 3 ? [...s.onScreen].filter(([, n]) => n >= Math.max(3, s.looked * 0.25)).sort((a, b) => b[1] - a[1]).slice(0, 200).map(([w]) => w) : []);
    const canListen = listener().ready();
    // The stretches to listen to: the start of each part without a title card read. One episode as long as the
    // video (Mythbusters, Dora): just its start. Several cartoons in one video: the start of each.
    const runSecs = scan.runSecs, partsIn = scan.partsIn; // (see scan.js)
    // This show's usual moment for something (the commonest of the last dozen; see scan.js usualMoment).
    const usualAt = (a, tol) => scan.usualMoment(a, tol);
    const lastFew = (a) => usualAt(a, 0.6);
    // How long after a silence this show's cards usually come, commonest first (at most three). Some shows always
    // wait the same moment (SpongeBob: 1.1-1.4 s); Phineas and Ferb waits 1, 4.5 or 10 s, depending on the episode.
    const usualGaps = (a) => {
      const groups = [];
      a.slice(-12).forEach((v, k) => { const g = groups.find((x) => Math.abs(x.v - v) <= 0.6); if (g) { g.n++; g.k = k; } else groups.push({ v, n: 1, k }); });
      return groups.sort((x, y) => y.n - x.n || y.k - x.k).slice(0, 3).map((g) => g.v);
    };
    function listenPlan(secs, usualMins, parts, found) {
      const d = secs || 1320;
      const one = !parts || parts <= 1 || partsIn(d, usualMins) === 1;
      const n = one ? 1 : parts;
      const plan = [];
      for (let k = 0; k < n; k++) if (!found.has(k)) plan.push({ part: k, from: k ? Math.max(0, (d * k) / n - 20) : 0 });
      return { n, plan };
    }
    // Listen to the first two minutes (where a show says what's in this episode); not sure yet, the next two too
    // (up to six minutes). → the match, or null.
    // skipBefore (seconds into the video, or null): what's said before it is the show's opening, not this episode (on a show
    // with title cards, everything before where its first card usually is: SpongeBob's theme song, "...under the sea", was
    // "20,000 Patties Under the Sea" with "patty" said once in the first minutes).
    const subread = require('./subread');
    const parThreads = Math.max(2, Math.min(6, Math.floor((os.cpus() || []).length / 2) || 2));
    if (!followUp) { lastMissed.clear(); lastHeard.clear(); }
    async function hear(src, from, entries, limit, seasons, seen, skipBefore, opts) {
      opts = opts || {};
      let heard = { text: '', lines: [] }, m = null;
      // Words said in most of this show's episodes so far (its opening, its hosts' names) don't tell them apart.
      const ignore = {};
      if (seen && seen.listened >= 3) for (const [w, n] of seen.words) if (n >= seen.listened * 0.5) ignore[w] = 1;
      // Fast path (~0.3 s, zero Whisper CPU): if this local video has embedded text subtitles or a sidecar .srt/.vtt,
      // match the exact human-transcribed dialogue for this part first!
      if (!/^https?:\/\//i.test(String(src)) && opts.subStream !== false) {
        const subLines = await subread.readSubs(src, scan.ffmpegPath(), opts.subStream).catch(lost('reading subtitles'));
        if (subLines && subLines.length) {
          const partStart = Math.max(from, skipBefore || 0);
          const partEnd = opts.partEnd || limit || Infinity;
          // Try early dialogue first (first 5 min of the part), then full part if needed.
          const windows = [Math.min(partEnd, partStart + 300)];
          if (partEnd > partStart + 360) windows.push(partEnd);
          let maxSubLines = 0;
          for (const endAt of windows) {
            const subSlice = subread.sliceSubs(subLines, partStart, endAt);
            if (subSlice.lines.length > maxSubLines) maxSubLines = subSlice.lines.length;
            if (subSlice.lines.length < 3) continue;
            const sm = P.matchHeard(subSlice, entries, { seasons, ignore });
            // Full subtitle scripts have 3–5× more words than a short Whisper clip, so require a cleaner margin (>= 1.7,
            // or >= 1.4 when the episode's own title was spoken) to prevent incidental word hits like "special treat" -> "Treats!".
            const subClear = sm && (sm.margin >= 1.7 || (sm.titled && sm.margin >= 1.4));
            if (subClear && (!opts.namedKey || sm.entry.key === opts.namedKey || sm.margin >= 2.0)) {
              m = sm;
              if (seen && subSlice.text) { seen.listened++; for (const w of new Set(P.heardWords(subSlice.text.slice(0, 2500)))) seen.words.set(w, (seen.words.get(w) || 0) + 1); }
              if (sm.margin >= 1.9 || (opts.namedKey && sm.entry.key === opts.namedKey)) return m;
            }
          }
          if (m) return m;
          // If complete English subtitles already covered this part (>= 25 dialogue lines) and didn't clearly match any
          // episode, don't waste 15-30 s running Whisper on a noisier subset of the exact same dialogue (which can
          // trigger false matches on incidental lines like "delicious treat" -> "Treats!").
          if (opts.subsOnly || maxSubLines >= 25) return null;
        } else if (opts.subsOnly) return null;
      } else if (opts.subsOnly) return null;
      if (!canListen) return null;
      // Start with 60 s at the start of an episode (fast on shows like MythBusters whose cold open names the myths);
      // use 120 s first for later cartoons (from > 0, where the first 20 s may still be the previous cartoon) or shows
      // whose opening theme fills the first minute (Dora).
      // (The first stretch, when it was listened to ahead of time, is used as it was taken: the show could have taught
      // Shelf to start with two minutes in the meantime, and the minute already heard was then heard again.)
      const preDur = opts.pre && opts.pre.from === from && from === 0 ? opts.pre.dur : 0;
      const fast60 = preDur ? preDur === 60 : from === 0 && !(seen && seen.listened >= 2 && seen.needMore >= 2);
      const chunks = fast60 ? [[0, 60], [60, 60], [120, 120], [240, 120]] : [[0, 120], [120, 120], [240, 120]];
      let usedIdx = 0;
      for (const [ci, [off, dur]] of chunks.entries()) {
        if (main.cardCancel) break;
        const at = from + off;
        if (limit && at >= limit - 30) break;
        usedIdx = ci;
        // (Listened to ahead of time, unless that was skipped, for a video with subtitles, or failed: then now.)
        const early = ci === 0 && opts.pre && opts.pre.from === at && opts.pre.dur === dur ? await opts.pre.p : null;
        const h0 = early && !early.notHeard ? early : await listener().listen(src, at, dur, opts.threads ? { threads: opts.threads } : undefined);
        const kept = skipBefore != null ? (h0.lines || []).filter((l) => l.t >= skipBefore) : null;
        const h = kept ? { text: kept.map((l) => l.text).join(' '), lines: kept } : h0;
        heard = { text: (heard.text + ' ' + h.text).trim(), lines: heard.lines.concat(h.lines) };
        // (An answer from the first minutes isn't lost when two more minutes bring another episode's words level with it:
        // the last answer found stands, unless a later one replaces it — except when the file's name already gives an
        // episode and listening longer makes a cold-open mismatch no longer clear, as in Dora's "Lost and Found".)
        const nextM = P.matchHeard(heard, entries, { seasons, ignore });
        m = nextM || (opts.namedKey && m && m.entry.key !== opts.namedKey ? null : m);
        // Stop early on a clear margin (or as soon as what's heard agrees with the episode named in the file's title).
        // When what's heard disagrees with an episode explicitly named in the file's title, listen through the full
        // window so a brief intro gag ("playing hide and seek" in "Lost and Found") can't overrule the real episode.
        if (m && ((!opts.namedKey && m.margin >= 2) || (opts.namedKey && m.entry.key === opts.namedKey))) break;
      }
      // Mid-episode Whisper rescue: if 0..6 min yielded no match on a longer single-episode video (e.g. long cold open
      // or musical intro), probe 90 s near the middle where the episode's core plot is always discussed.
      if (!m && !main.cardCancel && from === 0 && !opts.multiPart && limit && limit >= 900) {
        const midAt = Math.round(limit * 0.42);
        if (midAt > 360 && midAt + 90 < limit - 30) {
          const hm = await listener().listen(src, midAt, 90, opts.threads ? { threads: opts.threads } : undefined).catch(lost('listening to a video'));
          if (hm && hm.text) {
            heard = { text: (heard.text + ' ' + hm.text).trim(), lines: heard.lines.concat(hm.lines || []) };
            m = P.matchHeard(heard, entries, { seasons, ignore });
          }
        }
      }
      if (seen && fast60 && usedIdx > 0) seen.needMore++;
      if (seen && heard.text) { seen.listened++; for (const w of new Set(P.heardWords(heard.text.slice(0, 2500)))) seen.words.set(w, (seen.words.get(w) || 0) + 1); }
      return m;
    }
    // While one video's frames are being read, the next one's still moments are found (that part is mostly the
    // video tool decoding, and reading is mostly the text reader): about a third quicker for a folder of videos.
    // For audio-only shows (MythBusters, Dora), pre-listen to the next video's first chunk in parallel on half the cores.
    // (Videos on this computer only; one on the server is fetched over SSH and read only when it's its turn.)
    const toMeasure = []; // videos whose loudness is measured once every card is read
    const ahead = new Map(); // file → { secs, stills, preListen }
    // (Not for a show whose title cards the quick look found in its last video: its thumbnails are seldom needed.)
    const look = fastReader({ can: canFast, show: (f) => showFor.get(f), big: bigPicture, cancelled: () => main.cardCancel, list: (f, secs) => fastList(f, secs, titlesFor, runtimesFor, keysFor, seasonFor),
      onRead: (f, secs, part, fr) => { if (fr.pic) send({ kind: 'read', path: f, part, t: fr.t, lines: fr.lines, image: fr.pic }); }, onCard: (f, part, c, pic) => send({ kind: 'card', path: f, part, t: c.t, title: c.entry.name, lines: c.box, image: pic }) });
    const fastRead = (f, secs) => { const p = look(f, secs); return p && p.catch(lost('the fast title-card reader')); };
    function prepareAhead(f, audioOnly) {
      if (!f || onServer.has(f) || ahead.has(f) || deep) return;
      const sn = seenFor(showFor.get(f));
      const mins = (runtimesFor.get(f) || []).filter((m) => m > 0).sort((a, b) => a - b), usual = mins.length ? mins[mins.length >> 1] : 0;
      const p = probe.duration(f).then((secs) => {
        const metaP = subread.probeMeta(f, scan.ffmpegPath()).catch(() => ({ chapters: [], subStream: null }));
        if (audioOnly && canListen) {
          const dur = sn && sn.listened >= 2 && sn.needMore >= 2 ? 120 : 60;
          const lp = metaP.then((meta) => (meta.subStream != null ? { text: '', lines: [], notHeard: true } : listener().listen(f, 0, dur, { threads: parThreads }).catch(() => ({ text: '', lines: [], notHeard: true }))));
          return { secs, n: 1, metaP, stills: null, preListen: { from: 0, dur, p: lp } };
        }
        const n = partsFor(f, secs, usual);
        if (canFast(f)) return { secs, n, metaP, stills: null, preListen: null, fast: fastRead(f, secs) };
        // Pre-warm silent gaps (cached by scan.js), and chapters/subtitles meta for every local video;
        // only pre-decode full thumbnails when this show's last video needed them.
        const wins = scan.windowsFor(secs, n);
        const wantQuiet = !(sn && sn.cards >= 3 && !sn.afterQuiet.length);
        if (wantQuiet) wins.forEach((w) => scan.quietGaps(f, w.from, w.len).catch(() => {}));
        const needStills = sn && sn.files >= 1 && sn.cards > 0 && !sn.quickAll;
        return { secs, n, metaP, stills: needStills ? scan.prepareStills(f, secs, n) : null, preListen: null };
      });
      p.catch(() => {});
      ahead.set(f, p);
    }
    // How many episodes the video holds, by the show's usual episode length (one: only its start has a title card). 0 when
    // the list gives no lengths: then by the video's length alone.
    // The file's name gives one episode by its title, a special as long as the video (clearly longer than the show's usual
    // one): it has one title card, at its start, so only the start is looked at (and listened to). Searching the rest of an
    // hour-long special for the cards of cartoons that aren't there took two minutes or more. (Not a Deep Scan: that looks
    // everywhere.)
    function partsFor(f, secs, usual) {
      const n = partsIn(secs, usual), named = namedFor.get(f), fk = keysFor.get(f) || [], k = named ? fk.indexOf(named) : -1;
      const m = k >= 0 ? (runtimesFor.get(f) || [])[k] : 0;
      return !deep && n > 1 && m && usual && m >= usual * 1.4 && runSecs(m) >= secs * 0.7 && runSecs(m) <= secs * 1.15 ? 1 : n;
    }
    // proxy: the reader for videos on the server (null when there are none, or the server couldn't be reached: why).
    async function readAll(proxy, why) {
      for (let i = 0; i < files.length && !main.cardCancel; i++) {
        await readOne(i, proxy, why);
      }
    }
    async function readOne(i, proxy, why) {
      {
        const f = files[i], remote = onServer.has(f);
        const mins = runtimesFor.get(f) || [];
        const entries = titlesFor.get(f).map((name, n) => ({ name, number: n + 1, season: 1, runtime: mins[n] || null }));
        const near = entries.filter((e) => nearFor.get(f).has(e.name));
        // The episodes of the season the file's name gives and those either side (a card from further away must be
        // read almost perfectly; see matchCardText). Season 0 (Specials) often holds real-season specials on disk,
        // so never constrain Season 0 files to Season 0/1 DVD extras.
        const sn0 = seasonFor.get(f), fk = keysFor.get(f) || [];
        const inSeason = sn0 == null || sn0 === 0 ? null : entries.filter((e, n) => Math.abs(+String(fk[n] || '').split('x')[0] - sn0) <= 1);
        // The show's usual episode length (the middle one of those listed), which a double-length episode stands out from.
        const known = mins.filter((m) => m > 0).sort((a, b) => a - b), usual = known.length ? known[known.length >> 1] : 0;
        let src = null, secs = null;
        try {
          if (remote) {
            if (!proxy) throw new Error(why || 'Couldn’t reach your Plex server.');
            src = await proxy.add(f).catch((e) => { throw new Error(require('./server').friendly(e, '').message); });
          }
          const pre = ahead.get(f); ahead.delete(f);
          var made = pre ? await pre.catch(() => null) : null;
          secs = made ? made.secs : src ? await probe.duration(f, src.fh) : await probe.duration(f);
        } catch (e) {
          out[f] = { secs, error: String(e.message || e).slice(0, 200) };
          send({ kind: 'file', path: f, index: i, total: files.length, result: out[f], stopped: main.cardCancel });
          return;
        }
        send({ kind: 'start', path: f, index: i, total: files.length, file: remote ? path.posix.basename(f) : path.basename(f) });
        let last = 0;
        const seen = seenFor(showFor.get(f));
        const foundParts = new Set(), foundSeasons = new Set(), foundNames = [];
        const notTitle = usualOnScreen(seen);
        // Two videos of this show in, no title card read, but listening worked: just listen.
        // (An automatic Deep Scan follow-up for such a show has nothing new to try: the normal pass already listened.)
        const skipCards = canListen && (!deep || followUp) && seen.files >= 2 && seen.cards === 0 && seen.heard > 0;
        if (skipCards && deep && followUp) return;
        try {
          // How many episodes the video holds, by the show's usual episode length (one: only its start has a title
          // card). 0 when the list gives no lengths: then by the video's length alone.
          const nParts = partsFor(f, secs, usual);
          // Never an episode this video can't be (see parser.js tooShortFor; this list numbers every episode as season 1).
          const realSeason = new Map(entries.map((e, n) => [e, +String(fk[n] || '').split('x')[0]]));
          const notShort = (e) => !P.tooShortFor({ runtime: e.runtime, season: realSeason.get(e) }, secs / 60, sn0);
          const cardList = entries.filter(notShort), cardNear = near.filter(notShort), cardIn = inSeason && inSeason.filter(notShort);
          // The next video's still moments (or first audio chunk on audio-only shows), prepared meanwhile.
          const audioOnlyNext = skipCards || (seen.files >= 1 && seen.cards === 0 && seen.heard > 0);
          // (The fast look goes well ahead: one video that takes longer never leaves it waiting.)
          for (let k = 1; k <= (canFast(f) && !audioOnlyNext ? 60 : 1); k++) prepareAhead(files[i + k], audioOnlyNext);
          const missedParts = deep && followUp ? lastMissed.get(f) || null : null;
          // Listening metadata prepared up front so scanFile can try listening for a missed later cartoon before
          // running the expensive 360 s "later" search and 66-frame sweep (reusing the result so we never listen twice).
          const titles = titlesFor.get(f), abouts = aboutsFor.get(f), keys = keysFor.get(f);
          const nearSet = nearFor.get(f), sn = seasonFor.get(f), allIdx = titles.map((x, k) => k);
          const share = (ks) => ks.filter((k) => abouts[k]).length / Math.max(1, ks.length);
          const seasonOf = (k) => +String(keys[k]).split('x')[0];
          const describedNow = () => {
            if (foundSeasons.size) return share(allIdx.filter((k) => foundSeasons.has(seasonOf(k))));
            if (nearSet.size) return share(allIdx.filter((k) => nearSet.has(titles[k])));
            if (sn != null) return Math.max(0, ...[sn - 1, sn, sn + 1].map((x) => allIdx.filter((k) => seasonOf(k) === x)).filter((ks) => ks.length).map(share));
            return share(allIdx);
          };
          // Container metadata (chapters + embedded text subtitle stream, ~40 ms cached, local files only).
          const meta = !src ? await ((made && made.metaP) || subread.probeMeta(f, scan.ffmpegPath())).catch(() => ({ chapters: [], subStream: null })) : { chapters: [], subStream: null };
          const canDialogue = canListen || meta.subStream != null;
          const hearList = canDialogue ? titles.map((name, k) => ({ name, about: abouts[k] || '', key: keys[k] || '', season: +String(keys[k] || '').split('x')[0] || 0, number: k + 1 })) : null;
          const triedListen = new Set(), earlyHeard = [];
          const tryListenPart = !canDialogue || deep || skipCards ? null : async (part, subsOnly, soon) => {
            if (main.cardCancel || triedListen.has(part) || describedNow() < 0.3) return false;
            const winCount = scan.windowsFor(secs, nParts).length;
            if (!soon && (winCount <= 1 || partsIn(secs, usual) === 1)) return false;
            const from = Math.max(0, (secs * part) / winCount - 20);
            const partEnd = Math.min(secs || Infinity, (secs * (part + 1)) / winCount);
            if (!subsOnly) { triedListen.add(part); send({ kind: 'listen', path: f, index: i, total: files.length, part }); }
            const nearName = sn0 != null && sn0 > 0 ? seen.seasons.filter((n) => Math.abs(n - sn0) <= 1) : seen.seasons;
            const favour = sn0 != null && sn0 > 0 ? (seen.heard >= 2 ? nearName.concat(sn0) : [sn0]) : seen.heard >= 2 ? seen.seasons : null;
            let m = null;
            try { m = await hear(src ? src.url : f, from, hearList, secs, favour, seen, null, { namedKey: namedFor.get(f) || null, subStream: meta.subStream, partEnd, multiPart: winCount > 1, subsOnly: !!subsOnly }); } catch (e) { return false; }
            if (!m && subsOnly) return false;
            triedListen.add(part);
            let hm = lastHeard.get(f); if (!hm) { hm = new Map(); lastHeard.set(f, hm); }
            if (!m) { hm.set(part, null); return false; }
            seen.heard++; seen.seasons.push(m.entry.season);
            const rec = { part, t: m.line ? m.line.t : Math.round(from), start: Math.round(from), texts: [], heard: { name: m.entry.name, key: m.entry.key, quote: m.line ? m.line.text : '', words: m.words, score: m.score, margin: m.margin, titled: !!m.titled, alts: m.alts || [] } };
            hm.set(part, rec);
            earlyHeard.push(rec);
            send({ kind: 'found', path: f, index: i, total: files.length, t: m.line ? m.line.t : from, part, title: m.entry.name, heard: true });
            // Only skip the expensive later/sweep scan when listening clearly identified a NEW in-season episode
            // (not the earlier cartoon still running past the midpoint, as in "Back to the Past").
            const inWinSeason = sn0 == null || sn0 === 0 || Math.abs(m.entry.season - sn0) <= 1;
            const isDup = foundNames.includes(m.entry.name);
            return !isDup && inWinSeason && (m.margin >= 2 || m.titled || (m.score >= 15 && m.margin >= 1.7));
          };
          const fcRecent = seen.firstCard.slice(-12);
          const fcTop = usualAt(fcRecent, 2);
          // A show has a fixed first-card timestamp (SpongeBob ~46 s, Phineas & Ferb ~55 s) when cards cluster tightly
          // within ±2 s. When 3+ recent cards are scattered across a variable cold open (e.g. 127–226 s, largest ±2 s
          // cluster < 40%), don't lock cardAt/budget onto one accidental timestamp; instead guide rankRuns with median.
          const fcCluster = fcTop != null ? fcRecent.filter((v) => Math.abs(v - fcTop) <= 2).length : 0;
          const cardAtLearned = fcTop != null && (fcRecent.length < 3 || fcCluster >= Math.ceil(fcRecent.length * 0.4)) ? fcTop : null;
          const fcSorted = !cardAtLearned && fcRecent.length >= 2 ? fcRecent.slice().sort((a, b) => a - b) : null;
          const cardLikelyLearned = fcSorted ? fcSorted[fcSorted.length >> 1] : null;
          const r = skipCards ? { texts: [], parts: 0 } : await scan.scanFile(src ? src.url : f, secs, {
            deep, followUp: !!followUp, missedParts, maxParts: nParts, stills: made && made.n === nParts ? made.stills : null,
            chapters: meta.chapters,
            // Where the first title card was in this show's other videos (the middle of the last few).
            cardAt: cardAtLearned, cardAtAlso: cardAtLearned != null ? scan.usualMoments(seen.firstCard, 2).slice(1) : [], cardLikely: cardLikelyLearned,
            // How long after a fade to black, and after a silence (and how long that was), this show's cards were.
            cardAfterBlack: lastFew(seen.afterBlack), cardAfterQuiet: usualGaps(seen.afterQuiet), cardQuietLen: lastFew(seen.quietLen),
            // The quick look a moment after the silences, unless this show's cards never come after one. (Not for a video
            // on your server: hearing the silences reads the same minutes of video the picture search then reads again,
            // so over SSH it nearly doubled what's fetched, more than the whole file.)
            quick: !src && !(seen.cards >= 3 && !seen.afterQuiet.length),
            // Skip late 4..9 min visual fallback on shows already known to have no readable cards (audio-only shows).
            skipLate: seen.files >= 2 && seen.cards === 0 && seen.heard > 0,
            isMatch: (texts) => P.matchCardText(texts, cardList, cardNear, showFor.get(f), cardIn, notTitle),
            // The fast look (fastscan.js), begun while the videos before this one were read.
            fast: skipCards ? null : made ? made.fast : fastRead(f, secs),
            // How long the list says an episode is (a shorter one than usual leaves room for another cartoon after it).
            minutesOf: (hit) => (hit && hit.entry && hit.entry.runtime) || null,
            // An episode as long as the video (give or take the credits), and clearly longer than the show's usual one:
            // it's the only one in there. Online lists get lengths wrong (TVmaze has 11-minute "Squid's Day Off" at
            // 30), so one listed as longer than the whole video, or a show listing every cartoon at the half-hour's
            // length, never stops the search early.
            fillsVideo: (hit) => {
              const m = hit && hit.entry && hit.entry.runtime;
              return !!(m && usual && m >= usual * 1.4 && runSecs(m) >= secs * 0.7 && runSecs(m) <= secs * 1.15);
            },
            tryListen: tryListenPart,
            cancelled: () => main.cardCancel,
            // What Shelf is looking at right now (a small picture, only sent to this window) and what it found.
            onPeek: (pk) => send({ kind: 'peek', path: f, index: i, total: files.length, t: pk.t, part: pk.part, image: { w: pk.image.w, h: pk.image.h, data: pk.image.data } }),
            onFound: (fd) => { foundParts.add(fd.part); foundNames.push(fd.hit.entry.name); if (fd.part === 0) seen.firstCard.push(fd.t); if (fd.afterBlack != null) seen.afterBlack.push(fd.afterBlack); if (fd.afterQuiet != null) { seen.afterQuiet.push(fd.afterQuiet); seen.quietLen.push(fd.quietLen); } const fk = String((keysFor.get(f) || [])[fd.hit.entry.number - 1] || '').split('x')[0]; if (fk) foundSeasons.add(+fk); send({ kind: 'found', path: f, index: i, total: files.length, t: fd.t, part: fd.part, title: fd.hit.entry.name }); },
            onProgress: (frac) => { const now = Date.now(); if (now - last > 150 || frac >= 1) { last = now; send({ kind: 'step', path: f, index: i, total: files.length, frac }); } }
          });
          if (earlyHeard.length) r.texts.push(...earlyHeard);
          let parts = r.parts || scan.windowsFor(secs, nParts).length;
          if (!deep && !skipCards) {
            const mp = new Set();
            for (let pi = 0; pi < parts; pi++) if (!foundParts.has(pi)) mp.add(pi);
            if (mp.size) lastMissed.set(f, mp); else lastMissed.delete(f);
          }
          seen.files++; if (foundParts.size) seen.cards++;
          // (Every card found in it was found by the quick look.)
          seen.quickAll = foundParts.size > 0 && (r.quickHits || 0) >= foundParts.size;
          // What else this video read on screen (each word once), towards the show's usual words. (Not a Deep Scan's: it
          // reads far more frames than a scan usually does, credits and all.)
          const readings = r.texts.flatMap((x) => x.texts || []);
          if (!deep && readings.length) {
            seen.looked++;
            for (const w of P.otherCardWords(readings, foundNames)) seen.onScreen.set(w, (seen.onScreen.get(w) || 0) + 1);
            // (Most of it is one-off jumble: only the commonest are kept once there are many.)
            if (seen.onScreen.size > 4000) seen.onScreen = new Map([...seen.onScreen].sort((a, b) => b[1] - a[1]).slice(0, 2000));
          }
          // Parts without a title card: listen to their start.
          // (Only when the list describes the episodes around this one: there's nothing to match words with otherwise,
          // as for SpongeBob's seventh season on TVmaze, and listening would only take time.)
          const described = describedNow();
          if (canDialogue && !main.cardCancel && described >= 0.3) {
            const lp = listenPlan(secs, usual, skipCards ? 1 : parts, foundParts);
            const prevHeard = deep && followUp ? lastHeard.get(f) : null;
            for (const p of lp.plan) {
              if (main.cardCancel) break;
              if (triedListen.has(p.part)) continue;
              if (prevHeard && prevHeard.has(p.part)) {
                const cached = prevHeard.get(p.part);
                if (cached) {
                  r.texts.push(cached);
                  send({ kind: 'found', path: f, index: i, total: files.length, t: cached.t, part: p.part, title: cached.heard.name, heard: true });
                }
                continue;
              }
              send({ kind: 'listen', path: f, index: i, total: files.length, part: p.part });
              // Once two of the show's files are recognised, the seasons they're in count a little extra.
              // (Stopped, or the sound couldn't be read: the cards already read in this video are kept.)
              let m = null;
              // (Its first part: skip a short opening theme song <= 65 s before the first title card; never discard
              // a 2–4 minute cold open where the episode's plot dialogue starts right at 0 s!)
              const rawOpening = p.part === 0 && !p.from && seen.cards >= 1 && seen.firstCard.length ? Math.min(...scan.usualMoments(seen.firstCard, 2)) - 2 : null;
              const opening = rawOpening != null && rawOpening <= 65 ? rawOpening : null;
              // The seasons to favour: those the show's other files were heard in, and the one the file's name gives, when it
              // gives one (then only the heard seasons next to it count). In a season 6 folder, three rough hearings of season 4
              // episodes once favoured season 4, and "Toy Store of Doom", heard clearly in S06E20, was passed over; but ten
              // MythBusters files heard in seasons 1 and 2 keep a plane-crash story in season 13 from drowning out season 1's.
              const nearName = sn0 != null && sn0 > 0 ? seen.seasons.filter((n) => Math.abs(n - sn0) <= 1) : seen.seasons;
              const favour = sn0 != null && sn0 > 0 ? (seen.heard >= 2 ? nearName.concat(sn0) : [sn0]) : seen.heard >= 2 ? seen.seasons : null;
              const partEnd = lp.n > 1 && secs ? Math.min(secs, (secs * (p.part + 1)) / lp.n) : secs;
              const hearOpts = {
                pre: p.part === 0 && made && made.preListen ? made.preListen : null,
                threads: audioOnlyNext && files[i + 1] && !onServer.has(files[i + 1]) ? parThreads : null,
                namedKey: namedFor.get(f) || null,
                subStream: meta.subStream,
                partEnd,
                multiPart: lp.n > 1
              };
              try { m = await hear(src ? src.url : f, p.from, hearList, secs, favour, seen, opening, hearOpts); } catch (e) { if (main.cardCancel) break; }
              let hm2 = !deep ? lastHeard.get(f) : null;
              if (!deep && !hm2) { hm2 = new Map(); lastHeard.set(f, hm2); }
              if (!m) { if (hm2) hm2.set(p.part, null); continue; }
              seen.heard++; seen.seasons.push(m.entry.season);
              const rec2 = { part: p.part, t: m.line ? m.line.t : Math.round(p.from), start: Math.round(p.from), texts: [], heard: { name: m.entry.name, key: m.entry.key, quote: m.line ? m.line.text : '', words: m.words, score: m.score, margin: m.margin, titled: !!m.titled, alts: m.alts || [] } };
              if (hm2) hm2.set(p.part, rec2);
              r.texts.push(rec2);
              send({ kind: 'found', path: f, index: i, total: files.length, t: m.line ? m.line.t : p.from, part: p.part, title: m.entry.name, heard: true });
            }
            if (lp.n === 1 && r.texts.some((x) => x.heard) && !foundParts.size) parts = 1; // one episode, heard
          }
          // (With the show's usual words, which the window leaves out when it judges these readings again.)
          out[f] = { secs, parts, texts: r.texts, notTitle: usualOnScreen(seen) };
          // A loud start (the Nickelodeon logo before a SpongeBob episode): where it is and how much to turn it down,
          // for Rename Now. (Videos on this computer; about a second each.)
          if (!src && !deep) toMeasure.push([f, secs]);
        } catch (e) {
          out[f] = { secs, error: String(e.message || e).slice(0, 200) };
        } finally {
          if (src) await src.done();
        }
        if (!deep) rememberShow(showFor.get(f), seen); // (Deep Scan reads everything anyway, and isn't how this show usually goes)
        send({ kind: 'file', path: f, index: i, total: files.length, result: out[f], stopped: main.cardCancel });
      }
    }
    send({ kind: 'queue', paths: files, total: files.length });
    if (canFast(files[0])) prepareAhead(files[0], false); // (first in line, before the ones after it)
    try {
      if (!someOnServer) await readAll(null);
      else {
        let opened = false;
        try {
          // The reader lives only while this scan runs, on the connection Send to Plex uses.
          await main.plexSend.withSession(async (s) => {
            opened = true;
            const proxy = await require('./remoteread').open(s.sftp);
            try { await readAll(proxy); } finally { await proxy.close(); }
          });
        } catch (e) {
          if (opened) throw e;
          await readAll(null, require('./server').friendly(e, (main.plexSend.cfg() || {}).host || '').message); // this PC's videos still get read
        }
      }
    } finally {
      if (!main.cardCancel) loudstart.later(toMeasure, (f, loudStart) => send({ kind: 'loud', path: f, loudStart }));
      scan.stopOcrSoon(); // kept ready for a minute, in case you read more
      send({ kind: 'end', total: files.length, stopped: main.cardCancel });
    }
    return out;
  });
};
