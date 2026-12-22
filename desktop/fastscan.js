'use strict';
/*
 * The first, fast look for a video's title cards. It reads from the start and stops as soon as a card is certain; that
 * episode's own length then says where the next one's card should come, until the video is full. Key frames first (there's
 * one wherever the picture changes, so nearly always one of the card), then a closer look at the likely moments, then the
 * rest of the video, and every second of it only when all that found nothing. What it can't settle is
 * left to the slower, closer search (scan.js) and to listening: it never guesses.
 */
const fs = require('fs');
const path = require('path');
const eye = require('./cardeye.js');
const J = require('./cardjudge.js');

const START = 150; // the first card nearly always comes in the first two and a half minutes
const AT_ONCE = 5, AT_ONCE_DISK = 2; // videos read side by side: from an SSD, and from a hard disk or over the network
const NEARLY = 0.8; // a card this likely (0.92 is certain) shows where to look for the next
const AFTER = 4;   // seconds read on past a card, to see it end and the credits begin

const isCredits = (f) => J.credits(f.lines);

/* Where a card that couldn't be read is most likely to be: the picture held just before the credits begin, and one the
   video opens with. → [{ t, start, secs }] */
function spots(frames, stills, from) {
  const out = [];
  let last = -99;
  for (const f of frames) {
    if (!isCredits(f)) continue;
    if (f.t - last > 3 && f.t - from > 2) out.push({ t: f.t - 1.7, start: Math.max(0, f.t - 3.4), secs: 2 });
    last = f.t;
  }
  if (from === 0) { const o = [...stills].find(([a, b]) => a <= 4 && b - a >= 1); if (o) out.push({ t: (o[0] + Math.min(o[1], o[0] + 3)) / 2, start: o[0], secs: Math.min(6, o[1] - o[0]) }); }
  return out.slice(0, 4);
}

/* The moments looked at eight ways (cardeye-worker.js, close). Certain only when two of the eight say the same title by
   themselves and none makes a good case for another: more ways to look are more chances of a jumble looking like a title.
   around: what was read there one way, for the credits that follow. → a card or null */
function settleClose(frames, around, P, named) {
  const by = new Map();
  for (const f of frames) {
    const after = around.filter((x) => x.t > f.t && x.t <= f.t + 9);
    const c = J.judge([Object.assign(f, { to: Math.max(f.t + 1, ...around.filter((x) => Math.abs(x.t - f.t) < 1.1).map((x) => x.to || x.t)) })].concat(after), P, named).find((x) => x.t === f.t);
    if (!c || c.score < 0.8) continue;
    const k = c.entry.name, was = by.get(k) || { best: c, sure: 0, n: 0 };
    was.n++; if (c.sure) was.sure++;
    if (c.score > was.best.score) was.best = c;
    by.set(k, was);
  }
  const list = [...by.values()].sort((x, y) => y.sure - x.sure || y.best.score - x.best.score), top = list[0], next = list[1];
  if (!top || top.sure < 2 || (next && (next.sure || next.n * 2 > top.n))) return null;
  return Object.assign(top.best, { sure: true });
}

/* One video being read: its cards so far, and the three ways to look for one in a stretch of it. */
class Reading {
  constructor(file, opts) {
    this.file = file; this.opts = opts; this.secs = opts.secs;
    this.P = opts.prepared || J.prepare(opts.entries, opts.show);
    this.named = J.namedIn(file, this.P);
    this.cards = []; this.maybe = []; this.seen = []; this.spots = [];
    this.done = []; // the stretches whose key frames have been read: [from, to]
    this.closed = []; // the moments looked at eight ways
    // Many lists leave an episode's length out: then it's what this show's episodes usually are. (Only in a long video, where
    // reading on for nothing takes long. A short one may well hold a second cartoon: that's looked for.)
    const known = opts.secs > 1800 ? this.P.list.map((t) => t.entry.runtime).filter((m) => m > 0).sort((a, b) => a - b) : [];
    this.usually = known.length >= 5 ? known[known.length >> 1] : 0;
  }

  minutes(entry) { return entry.runtime || this.usually; }

  // (The same title again a good while later isn't the same card: see found.)
  has(c) { return this.cards.some((x) => (x.entry === c.entry || x.readAs === c.entry) && !(c.t > x.t + 300 && J.nextHalf([x.entry], x.entry, this.P))); }
  off() { return !!(this.opts.cancelled && this.opts.cancelled()); }

  // keys: only the key frames, each lasting until the next (there's one at every cut); else a frame a second.
  // → { best: the certain card or null, all, frames, stills, pic }
  async pass(part, from, len, keys) {
    const frames = [], stills = new Map(), mem = new Map();
    let sure = null, checked = 0;
    const settle = () => {
      frames.forEach((f, i) => {
        if (stills.has(f.t)) f.to = stills.get(f.t);
        else if (keys && frames[i + 1]) f.to = Math.max(f.t, frames[i + 1].t - 0.1);
      });
      return J.judge(frames, this.P, this.named, mem).filter((c) => !this.has(c));
    };
    const span = Math.min(len, this.secs - from);
    const got = await eye.look(this.file, { show: this.opts.show, from, len: span, keys, big: this.opts.big && (!keys || span > 300), onStill: (a, b) => stills.set(a, b) }, (f) => {
      if (this.off()) return true;
      frames.push(f);
      if (this.opts.onFrame) this.opts.onFrame(part, f);
      if (!f.lines.length && !sure) return false;
      if (!sure || f.t - checked >= 2) { checked = f.t; const c = settle()[0]; sure = c && c.sure ? c : null; }
      // (One that wasn't read to the letter: a few seconds more, in case the real card is still to come.)
      return sure && f.t - sure.t >= (sure.have < 0.97 ? 8 : keys ? 1 : AFTER) ? { want: sure.t } : false;
    });
    const all = settle();
    this.seen.push(...frames);
    return { best: all[0] && all[0].sure ? all[0] : null, all, frames, stills, pic: got.pic };
  }

  // unexpected: found where no card was due. Signs in the story say titles too ("Jellyfishing"), so it only counts with the
  // credits right after it, or when it makes the whole video add up.
  found(part, best, pic, unexpected) {
    best = Object.assign({ readAs: best.entry }, best, J.whichHalf(best.entry, this.P, this.file));
    // The same title once more, minutes on: the story's next half.
    const half = J.nextHalf(this.cards.filter((c) => c.t < best.t - 60).map((c) => c.entry), best.entry, this.P);
    if (half) Object.assign(best, { entry: half, twins: false });
    if (unexpected && !best.creditsNext) {
      this.cards.push(best);
      const fits = this.full();
      this.cards.splice(this.cards.indexOf(best), 1);
      if (!fits) { this.maybe.push(Object.assign({ part }, best, { sure: false })); return null; }
    }
    this.cards.push(Object.assign({ part }, best));
    if (this.opts.onFound) this.opts.onFound(part, best, pic || null);
    return best;
  }

  // The likeliest moments of what was just read, eight ways: the pictures held just before the credits, and any writing that
  // was nearly a title. → the card or null
  async closer(part, from, r, unexpected) {
    const maybe = r.all.filter((c) => c.score >= 0.5), at = spots(r.frames, r.stills, from).concat(maybe.slice(0, 2).map((c) => ({ t: c.t + 0.2, start: c.t, secs: 1 })));
    const times = [], frames = [], pics = {};
    for (const s of at) if (times.length < 4 && !times.concat(this.closed).some((t) => Math.abs(t - s.t) < 0.8)) times.push(s.t);
    this.maybe.push(...maybe.slice(0, 4).map((x) => Object.assign({ part }, x)));
    this.spots[part] = (this.spots[part] || []).concat(at).slice(0, 4);
    if (!times.length || this.off()) return null;
    this.closed.push(...times);
    await eye.look(this.file, { times }, (f) => { frames.push(f); if (f.pic) pics[f.t] = f.pic; return this.off(); }).catch(() => null);
    const c = times.map((t) => settleClose(frames.filter((f) => f.t === t), r.frames, this.P, this.named)).filter((x) => x && !this.has(x)).sort((a, b) => b.score - a.score)[0];
    return c ? this.found(part, c, pics[c.t], unexpected) : null;
  }

  // A stretch where a card should be, by its key frames. (glance: only a look, as the whole stretch is read next.)
  // Some shows have their title as a caption that fades in over the story: no cut, so no key frame. Those take every second,
  // which is done here when the key frames showed nothing, and at once for a show known to be like that.
  async stretch(part, from, len, glance) {
    const known = this.P.known, fades = (known.faded || 0) > (known.cut || 0);
    const count = (kind, c) => { if (c) known[kind] = (known[kind] || 0) + 1; return c; };
    const r = await this.pass(part, from, len, !fades);
    if (r.best) return count(fades ? 'faded' : 'cut', this.found(part, r.best, r.pic));
    if (glance) return null;
    this.done.push([from, from + len]);
    // A caption that's there for two or three seconds, fading in and out: once more, at the half seconds in between.
    // (Not for a show whose cards come at a cut.)
    const again = async () => {
      if (this.off() || (known.faded || 0) * 3 < (known.cut || 0)) return null;
      const b = await this.pass(part, from + 0.5, len, false);
      return b.best ? count('faded', this.found(part, b.best, b.pic)) : null;
    };
    if (fades) return await this.closer(part, from, r) || again();
    // The credits come right after the card: every second just before them, where they were seen (the first few places).
    // ("Created by…" in the opening is one place, the writers' names after the card another, even seconds later.)
    const starts = [];
    let was = -99, upTo = from;
    for (const f of r.frames) if (isCredits(f)) { if (f.t - was > 3.5) starts.push(f.t); was = f.t; }
    for (const t of starts.slice(0, 4)) {
      const a = Math.max(upTo, t - 10); upTo = t + 3;
      if (t + 3 - a < 2) continue;
      const b = await this.pass(part, a, t + 3 - a, false);
      if (b.best) return count('cut', this.found(part, b.best, b.pic));
      const c = await this.closer(part, a, b);
      if (c) return count('cut', c);
    }
    const all = await this.pass(part, from, len, false);
    if (all.best) return count('faded', this.found(part, all.best, all.pic));
    const c = await this.closer(part, from, all) || await this.closer(part, from, r);
    return c || again();
  }

  // The key frames of everything not looked at yet: a card where nobody would expect one. (They cover a whole episode in a
  // second or two.) Every card found counts, not only the first.
  async rest() {
    const gaps = [];
    let at = 0;
    for (const [a, b] of this.done.concat(this.cards.map((c) => [c.t, c.t + 60])).sort((x, y) => x[0] - y[0])) { if (a - at > 3) gaps.push([at, a]); at = Math.max(at, b); }
    // (With no card at all yet, the first 25 minutes: an hour-long programme most likely has none.)
    const end = Math.min(this.secs - 60, this.cards.length ? Infinity : 1500);
    if (end - at > 3) gaps.push([at, end]);
    for (const [a, b] of gaps) {
      for (let from = a; b - from > 3 && !this.off();) {
        const r = await this.pass(0, from, b - from, true), c = r.best ? this.found(0, r.best, r.pic, true) : await this.closer(0, from, r, true);
        if ((!c && !r.best) || this.full()) break;
        from = c ? c.t + 60 : r.best.t + 10;
      }
      if (this.full()) return;
    }
  }

  // Do the cards account for the whole video? Each one's episode fills the time until the next card, the last one's until
  // the end (as long as listed, or shorter without its adverts).
  full() {
    const c = this.cards.sort((a, b) => a.t - b.t), room = (x, i) => (c[i + 1] ? c[i + 1].t : this.secs) - x.t;
    return c.length > 0 && c[0].t < Math.max(START, Math.min(START * 2.5, this.secs * 0.2)) && c.every((x, i) => this.minutes(x.entry) > 0 && room(x, i) < this.minutes(x.entry) * 60 * 1.4);
  }
}

/* opts: { entries, show, big, secs, cancelled(), onFrame(part, frame), onFound(part, card, its picture), show: send pictures along }
   → { cards: [{ entry, t, sure, … }], full: the cards account for the whole video, maybe: [cards seen but not certain],
   spots: per part, where to look closer } */
async function fastScan(file, opts) {
  const R = new Reading(file, opts), { P, cards, maybe, secs } = R, known = P.known;
  // Where a show has put its cards twice already is looked at first: a dozen seconds of video instead of a minute.
  // (Some shows have two places: right at the start, or after the opening.)
  const usual = (list, near) => {
    const out = [];
    for (const t of [...list].reverse()) if (list.filter((x) => Math.abs(x - t) <= near).length >= 2 && !out.some((o) => Math.abs(o - t) <= near * 2)) out.push(t);
    return out.slice(0, 2);
  };
  let last = null;
  if ((known.faded || 0) > (known.cut || 0)) for (const t of usual(known.firstAt, 6)) if (!last) last = await R.stretch(0, Math.max(0, t - 9), 20, true);
  if (!last) last = await R.stretch(0, 0, START);
  if (last) known.firstAt.push(last.t);
  // Nearly certain: not enough to name it by, but enough to say where the next card should be. (Less will do when the
  // file's name has that title in it too: being wrong about it only costs a look in the wrong place.)
  const nearly = last ? null : maybe.filter((m) => m.part === 0 && m.score >= (R.named.has(J.fold(m.entry.name)) ? NEARLY - 0.15 : NEARLY)).sort((a, b) => b.score - a.score)[0] || null;
  last = last || nearly;
  for (let part = 1; part < 8 && last && !R.off(); part++) {
    const listed = (R.minutes(last.entry) || 0) * 60, left = secs - last.t;
    // What's left is one episode, as long as listed or without its adverts: the video is accounted for.
    if (!(listed > 0) || left < listed * 1.4) break;
    // The next card comes one episode on. A list often counts the adverts too, which aren't here: when the listed length
    // doesn't divide what's left, an equal share of it is the better guess, and is looked at first.
    const n = left / listed, share = left / Math.max(2, Math.round(n)), fits = Math.abs(n - Math.round(n)) < 0.12;
    const guesses = fits ? [listed, share] : [share, listed];
    const from = last.t;
    last = null;
    for (const g of Math.abs(share - listed) < 45 ? guesses.slice(0, 1) : guesses) {
      const at = from + g, off = usual(known.nextOff, 8)[0];
      if (off != null && at + off < secs - 60) last = await R.stretch(part, at + off - 10, 26, true);
      if (!last) last = at < secs - 60 ? await R.stretch(part, Math.max(from + 30, at - Math.max(50, g * 0.12)), Math.max(110, g * 0.24)) : null;
      if (last) { known.nextOff.push(last.t - at); break; }
    }
  }
  // Something's still missing: a card somewhere else.
  // (With no card at all, not for a show where that was tried twice and never showed one. With one, the video has more.)
  if (!R.full() && !R.off() && (cards.length || !(known.restMissed >= 2 && !known.restFound))) {
    const before = cards.length;
    await R.rest();
    if (cards.length > before) known.restFound = 1; else if (!before) known.restMissed = (known.restMissed || 0) + 1;
  }
  const full = R.full();
  known.cards = (known.cards || 0) + cards.length;
  // Which part each one is, now that all are known.
  cards.forEach((c, i) => { if (full) c.part = i; });
  // The next card is certain, and it's the very next episode: two halves of one file, so the first one is that too.
  const nextTo = (a, b) => a.season === b.season && b.number - a.number === 1;
  if (nearly && cards[0] && cards[0].t > nearly.t && nextTo(nearly.entry, cards[0].entry)) {
    cards.unshift(Object.assign(nearly, { sure: true })); maybe.splice(maybe.indexOf(nearly), 1); R.spots[0] = null;
    if (opts.onFound) opts.onFound(0, nearly, null);
  }
  J.learn(R.seen, P);
  return { cards, full, maybe, spots: R.spots };
}

/* The fast look (fastscan.js), put the way scan.js has it. A certain card's readings are what was read there
   and the title it was found to be: the app judges the readings again, and the words are often laid out in no order. */
async function fastLook(opts, wins) {
  const partOf = (t) => Math.max(0, wins.findIndex((w, i) => t < (wins[i + 1] ? (w.from + w.len + wins[i + 1].from) / 2 : Infinity)));
  const r = await opts.fast;
  if (!r) return null;
  const used = new Set(), texts = [], hits = [];
  for (const c of r.cards) {
    let part = r.full ? hits.length : partOf(c.t);
    while (used.has(part)) part++;
    used.add(part);
    const hit = { entry: c.entry, score: Math.min(1, c.score), words: 2, fast: true };
    texts.push({ part, t: Math.round(c.t * 10) / 10, start: Math.round(Math.max(0, c.t - 0.5) * 10) / 10, secs: Math.max(1, (c.to || c.t) - c.t), texts: [c.read, c.twins ? c.entry.name.replace(/\s*[(,:-]*\s*(part\s*)?\(?\d\)?\s*$/i, '') : c.entry.name] });
    hits.push({ part, t: c.t, hit });
    if (opts.onFound) opts.onFound({ part, t: c.t, hit, afterBlack: null, afterQuiet: null, quietLen: null });
  }
  const spots = [];
  r.spots.forEach((list) => (list || []).forEach((s) => { const p = partOf(s.t); (spots[p] = spots[p] || []).push(s); }));
  return { texts, hits, spots, full: r.full && texts.length > 0 };
}

/* A part the fast look couldn't settle: every version of the picture where its card must be (held just before the
   credits), then listening. Both take seconds; the wide search through the whole part, which is next, takes far longer. */
async function afterFast(list, part, opts, readFrame) {
  for (const s of list || []) {
    if (opts.cancelled && opts.cancelled()) return null;
    const hit = await readFrame({ t: s.t, start: s.start, secs: s.secs, rightAfterBlack: true, topStill: true }, part, true, 1);
    if (hit) return { hit, heard: false };
  }
  return opts.tryListen && await opts.tryListen(part, false, true) ? { hit: null, heard: true } : null;
}

/* A hard disk has to move its head for every place it reads: five videos side by side take it longer than two. It's known by
   how long a few reads here and there in the video take (some milliseconds each; an SSD needs almost none). */
async function slowToSeek(file) {
  let h = null;
  try {
    h = await fs.promises.open(file, 'r');
    const { size } = await h.stat(), b = Buffer.alloc(4096), took = [];
    for (const at of [0.83, 0.21, 0.67, 0.38, 0.94]) {
      const t = performance.now();
      await h.read(b, 0, b.length, Math.floor((size * at) / 4096) * 4096);
      took.push(performance.now() - t);
    }
    return took.sort((x, y) => x - y)[2] > 2.5;
  } catch (e) { return false; /* it can't be opened: the reading itself says so */ } finally { if (h) await h.close().catch(() => {}); }
}

/* The fast look for a whole job of videos. Shows with the same name share what's been learned of their scenery.
   o: { can(f), list(f, secs) → the show's episodes, show(f), big(f), cancelled(), onRead(f, secs, part, frame), onCard(f, part, card, picture) } */
function fastReader(o) {
  const scenery = new Map(), line = [], disks = new Map();
  let busy = 0, most = AT_ONCE;
  // Several videos on the go at once: one's pictures are decoded while another's are read. The rest wait their turn.
  const turn = () => new Promise((resolve) => { line.push(resolve); next(); });
  const next = () => { while (busy < most && line.length) { busy++; line.shift()(); } };
  const done = () => { busy--; next(); };
  // A card found just as its stretch had been read through: its picture is gone by then, so that one is fetched (to be shown).
  const picture = async (f, t) => {
    let pic = null;
    await eye.look(f, { times: [t] }, (x) => { pic = pic || x.pic || null; return o.cancelled(); }).catch(() => null);
    return pic;
  };
  // (Asked once for each drive, before its first video.)
  const ask = (f) => {
    const drive = path.parse(f).root;
    if (!disks.has(drive)) disks.set(drive, slowToSeek(f).then((slow) => { if (slow) most = AT_ONCE_DISK; }));
    return disks.get(drive);
  };
  return (f, secs) => {
    if (!o.can(f)) return null;
    const show = o.show(f);
    if (!scenery.has(show)) scenery.set(show, J.newShow());
    const known = scenery.get(show), prepared = J.prepare(o.list(f, secs), show, known);
    const waiting = []; // pictures being fetched: a find is told with its own picture, before the video is done with
    // (Five videos of a show and not one card: it has none. Straight on to listening, then.)
    return ask(f).then(turn).then(() => (o.cancelled() || (known.videos >= 5 && !known.cards) ? null : o.big(f).then((big) => fastScan(f, { prepared, secs, big, show: true, cancelled: o.cancelled, onFound: (part, c, pic) => { if (pic) o.onCard(f, part, c, pic); else waiting.push(picture(f, c.t).then((p) => o.onCard(f, part, c, p))); }, onFrame: (part, fr) => { if (fr.lines.length) o.onRead(f, secs, part, fr); } })).then((r) => Promise.all(waiting).then(() => r)))).finally(done);
  };
}

module.exports = { slowToSeek, fastScan, fastLook, afterFast, fastReader };
