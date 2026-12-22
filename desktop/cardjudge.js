'use strict';
/*
 * Is this frame a title card, and whose? Judged only by what any title card is: the episode's title, big, with little else
 * written on the screen, held for a moment, often with the credits right after it. Nothing here knows any one show.
 */
// Letters that are easily taken for each other are one and the same here, in the titles and in what was read.
const SAME = { 0: 'o', q: 'o', 1: 'l', i: 'l', '|': 'l', '!': 'l', j: 'l', 5: 's', $: 's', 8: 'b', 2: 'z', 6: 'g', 9: 'g', 4: 'a', 3: 'e', v: 'u', y: 'u' };
const plain = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ');
const fold = (s) => plain(s).replace(/[^a-z0-9$|!]/g, '').replace(/[^a-z]|[qijvy]/g, (c) => SAME[c] || '');
// (Any of them may have lost a fancy first letter: "TORYBOARD by", "IRECTED by".)
const CREDIT = /\b(w?ritten|d?irected|d?irect(or|ion)s?|s?tory ?board(ed)?|p?roduc(er|ed)s?|c?reated|d?eveloped|e?xecutive|a?nimation|s?tarring|guest stars?|m?usic|based on|t?eleplay|s?tory|e?dited|e?ditor|s?creenplay)\b|(written|directed|produced|created|story|board|teleplay|music)\s*[.]?by\b/i;

/* Is this a page of credits? By its words, or, when those were misread ("IORYDOARD by"), by a line that ends in "by" with
   people's names around it. */
const NAME = /^[A-Z][A-Za-z'’.-]*( [A-Z]\.?)* [A-Z][A-Za-z'’-]{2,}$/;
const credits = (lines) => CREDIT.test(lines.map((l) => l.text).join(' ')) ||
  (lines.some((l) => /\bby\W*$/i.test(l.text)) && lines.filter((l) => l.conf >= 0.8 && NAME.test(l.text.trim())).length >= 2);

// The fewest changes that turn the word into some stretch of the text.
function inside(word, text) {
  const n = word.length, m = text.length;
  if (!n) return 0;
  if (text.includes(word)) return 0;
  let p = new Uint8Array(m + 1);
  for (let i = 1; i <= n; i++) {
    const c = new Uint8Array(m + 1); c[0] = i;
    for (let j = 1; j <= m; j++) c[j] = Math.min(p[j - 1] + (word[i - 1] === text[j - 1] ? 0 : 1), p[j] + 1, c[j - 1] + 1);
    p = c;
  }
  let best = n;
  for (let j = 0; j <= m; j++) if (p[j] < best) best = p[j];
  return best;
}

const LABEL = /^\W*(chapter|episode|ep|part|act|story|segment)\W*(\d+|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten)\W*$/i;
const SMALL = new Set(['a', 'an', 'the', 'of', 'and', 'in', 'on', 'to', 'for', 'at', 'is', 'it', 'or']);
const newShow = () => ({ scenery: [], videos: 0, firstAt: [], nextOff: [] });

/* The titles a file's own name has in it, whole. A second witness to a card that was read only in part, never one by itself:
   names are often wrong, and that is what Shelf is for. → a Set of the titles, folded */
function namedIn(file, P) {
  const text = '#' + String(file).replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{2,4}$/i, '').split(/[^A-Za-z0-9'’`]+/).map(fold).filter(Boolean).join('#') + '#';
  const got = /** @type {Set<string> & { season?: number }} */ (new Set(P.list.filter((t) => t.all.length >= 5 && text.includes('#' + t.words.map((x) => x.w).join('#') + '#')).map((t) => t.all)));
  // …and the season it says it's from (often one off, and wrong at times: only a doubt, see judge).
  const m = /(?:^|[^a-z0-9])s(?:eason ?)?(\d{1,2})(?=e\d|\D|$)|(?:^|\D)(\d{1,2})x\d{2,3}(?!\d)/i.exec(String(file).replace(/^.*[\\/]/, '')) || /[\\/]season (\d{1,2})[\\/][^\\/]*$/i.exec(String(file));
  got.season = m ? +(m[1] || m[2]) : 0;
  return got;
}
/* The halves of one story share its title, so the card is the same for each. The file's own number says which one it is;
   when that's no help either, nobody knows: { entry, twins: true }. */
function whichHalf(entry, P, file) {
  const own = P.list.find((t) => t.entry === entry), all = own ? P.list.filter((t) => t.all === own.all) : [];
  if (all.length < 2) return { entry, twins: false };
  const name = String(file).replace(/^.*[\\/]/, ''), m = /s(\d{1,2})[ ._-]*e(\d{1,3})(?!\d)|(?:^|\D)(\d{1,2})x(\d{1,3})(?!\d)/i.exec(name);
  const it = m && all.find((t) => t.entry.season === +(m[1] || m[3]) && t.entry.number === +(m[2] || m[4]));
  return it ? { entry: it.entry, twins: false } : { entry, twins: true };
}
/* A title already found earlier in the video (had), and here again: the half of the story that comes next, or null. */
function nextHalf(had, entry, P) {
  const own = P.list.find((t) => t.entry === entry), last = own && had.filter((e) => P.list.some((t) => t.entry === e && t.all === own.all)).pop();
  const next = last && P.list.find((t) => t.all === own.all && t.entry.season === last.season && t.entry.number === last.number + 1);
  return next ? next.entry : null;
}
// known: what's been learned of this show's scenery so far, shared by its videos (see learn).
function prepare(entries, show, known) {
  const showWords = new Set(plain(show || '').split(/[^a-z0-9]+/).filter((w) => w.length > 2).map(fold));
  const list = entries.map((entry) => {
    const raw = plain(String(entry.name || '').replace(/\s*[(,:-]*\s*(part\s*)?\(?\d\)?\s*$/i, (m) => (/[(]|part/i.test(m) ? '' : m))).replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
    const words = raw.map((w) => ({ w: fold(w), small: SMALL.has(w), show: showWords.has(fold(w)) })).filter((x) => x.w);
    return { entry, words, all: words.map((x) => x.w).join(''), whole: fold(raw.join('')) };
  }).filter((x) => x.all.length);
  // Titles that are nearly the show's own name ("SpongeBob LongPants"): its logo, misread, looks just like them.
  const logo = fold(plain(show || '').replace(/['’]/g, ''));
  for (const t of list) t.likeShow = logo.length > 5 && t.all.length > 5 && inside(t.all, logo) <= t.all.length * 0.4;
  return { list, showWords, known: known || newShow(), show: fold(plain(show || '').replace(/['’]/g, '')) };
}

// One frame against one title → { have: how much of the title was read, of: how much of the big writing is the title }.
function score(t, big) {
  const text = big.all;
  let got = inside(t.all, text) , order = 1 - got / t.all.length;
  // Word by word too: a card's words are often laid out so that no reading order is right.
  let sum = 0, weight = 0, hit = 0, worst = 1, rest = text;
  // (What one word was read from isn't there for another: "SNAIL PARK" is not "Snail Mail". The plainly read ones first.)
  const whole = t.words.filter((x) => x.w.length > 2 && text.includes(x.w)).sort((a, b) => b.w.length - a.w.length);
  const taken = new Set();
  for (const x of whole) if (rest.includes(x.w)) { rest = rest.replace(x.w, '#'); taken.add(x); }
  for (const x of t.words) {
    const k = x.small ? 0.35 : 1, len = x.w.length;
    let d = len <= 2 ? (big.words.includes(x.w) ? 0 : len) : taken.has(x) ? 0 : inside(x.w, rest);
    // A fancy first letter, drawn as a picture of its own, is often not read as a letter at all.
    if (d && len >= 3 && big.words.includes(x.w.slice(1))) d = Math.min(d, 0.4);
    const s = Math.max(0, 1 - (d / len) * 1.5);
    sum += s * len * k; weight += len * k; hit += s * len;
    if (!x.small && s < worst) worst = s;
  }
  const byWord = sum / weight, have = Math.min(Math.max(order, byWord), text.length / t.all.length + 0.15); // (no more of it was read than there are letters)
  const letters = Math.max(order >= byWord ? order * t.all.length : hit, 0);
  return { have, worst: Math.max(worst, order > 0.9 ? order : 0), of: Math.min(1, letters / Math.max(1, text.length)) };
}

/* Writing comes in blocks: lines near one another and about as tall. A title is one block; the small print on the facing
   page, a sign in the background or a channel's mark in the corner is another. */
function blocks(L) {
  const of = L.map((_, i) => i), root = (i) => { while (of[i] !== i) i = of[i]; return i; };
  for (let i = 0; i < L.length; i++) for (let j = 0; j < i; j++) {
    const a = L[i], b = L[j], h = Math.max(a.h, b.h);
    if (h > Math.min(a.h, b.h) * 2.6) continue;
    const gx = Math.abs(a.x - b.x) - (a.w + b.w) / 2, gy = Math.abs(a.y - b.y) - (a.h + b.h) / 2;
    if ((gx < h * 0.3 && gy < h * 1.3) || (gy < 0 && gx < h * 1.4)) of[root(i)] = root(j);
  }
  const by = new Map();
  L.forEach((l, i) => { const r = root(i); if (!by.has(r)) by.set(r, []); by.get(r).push(l); });
  return [...by.values()];
}
const textOf = (L) => L.map((l) => l.text).join(' ');
const tallest = (L) => Math.max(...L.map((l) => l.h));
const gather = (L, part) => ({ L, part, all: L.map((l) => fold(l.text)).join(''), words: L.flatMap((l) => l.text.split(/[^A-Za-z0-9]+/)).map(fold).filter(Boolean) });

/* Words in the same place in several videos of a show are its scenery (its logo, a sign, a page of small print behind the
   title), never an episode's title. learn(frames, prepared): what this video had where; once for each video.
   (In a good share of them: an episode someone has three copies of isn't scenery.) */
const sameSpot = (a, b) => Math.abs(a.x - b.x) <= 14 && Math.abs(a.y - b.y) <= 10 && Math.abs(a.h - b.h) <= Math.max(5, a.h * 0.35);
const sameText = (a, b) => a === b || (Math.abs(a.length - b.length) <= 2 && Math.min(a.length, b.length) >= 4 && Math.min(inside(a, b), inside(b, a)) <= Math.max(a.length, b.length) * 0.3);
function learn(frames, P) {
  const here = new Set();
  P.known.videos++;
  for (const f of frames) for (const l of f.lines) {
    const text = fold(l.text);
    if (text.length < 2) continue;
    let s = P.known.scenery.find((q) => sameSpot(q, l) && sameText(q.text, text));
    if (!s) { if (P.known.scenery.length > 3000) continue; s = { x: l.x, y: l.y, h: l.h, text, n: 0 }; P.known.scenery.push(s); }
    if (!here.has(s)) { here.add(s); s.n++; }
  }
}
const isScenery = (l, P) => { const text = fold(l.text); return P.known.scenery.some((q) => q.n >= Math.max(3, P.known.videos * 0.25) && sameSpot(q, l) && sameText(q.text, text)); };

/* One frame, as the judge sees it: its big writing as a whole, and each block of writing on its own. */
function look(frame, P) {
  const read = frame.lines.filter((l) => l.conf >= 0.5 && /[a-z0-9]/i.test(l.text) && !LABEL.test(l.text) && !isNumber(l, P));
  if (!read.length) return null;
  const credit = credits(read), L = read.filter((l) => !isScenery(l, P));
  if (!L.length) return { t: frame.t, to: frame.to || frame.t, L, credit, all: '', views: [] };
  const tall = tallest(L), big = L.filter((l) => l.h >= tall * 0.38), sets = blocks(L);
  let views;
  if (!credit) views = [gather(big, false)].concat(sets.length > 1 ? sets.map((b) => gather(b, true)) : []);
  else {
    // The title and the credits on one screen: only writing apart from the credits, and bigger, can be the title.
    const names = sets.filter(credits), h = Math.max(...names.map(tallest), 0);
    views = names.length ? sets.filter((b) => !names.includes(b) && tallest(b) > h * 1.25).map((b) => gather(b, true)) : [];
  }
  return { t: frame.t, to: frame.to || frame.t, L, credit, all: gather(big).all, views: views.filter((v) => v.all.length >= 2 && v.all.length <= 90) };
}

/* A number in the picture (a price, a clock, a house number), when no title of the show has that number in it. */
function isNumber(l, P) {
  const digits = l.text.replace(/\D/g, '').length, letters = l.text.replace(/[^a-z]/gi, '').length;
  return digits > 0 && digits >= letters && !P.list.some((t) => t.all.includes(fold(l.text)));
}

/* The titles one piece of writing could be, best first (null: none). */
function rank(v, P, named) {
  // The show's own name on the screen is its logo, unless an episode is called just that.
  if (P.show.length > 3 && v.all.length >= 4 && inside(v.all, P.show) <= Math.max(1, v.all.length * 0.25) && !P.list.some((t) => t.all === v.all)) return null;
  const ranked = [];
  for (const t of P.list) {
    if (t.all.length > v.all.length * 2.2 + 2 || t.all.length * 4 < v.all.length) continue;
    const s = score(t, v);
    if (named && named.has(t.all) && s.have >= 0.5 && s.of >= 0.6) ranked.push({ t, s, v: Math.min(s.have, 1) * 0.6 + s.of * 0.4, named: true });
    else if (s.have >= 0.6 && s.of >= 0.45) ranked.push({ t, s, v: Math.min(s.have, 1) * 0.6 + s.of * 0.4 });
  }
  if (!ranked.length) return null;
  ranked.sort((a, b) => b.v + (b.named ? 0.25 : 0) - a.v - (a.named ? 0.25 : 0));
  return ranked;
}

/* mem: a Map kept between calls while a video is still being read, so each frame is only compared with the titles once.
   judge(frames, prepared) → the title cards seen, best first: { entry, t, score, sure, … } */
function judge(frames, P, named, mem) {
  const seen = frames.map((f) => {
    let g = mem && mem.get(f);
    if (g === undefined) { g = look(f, P); if (g) g.ranks = g.views.map((v) => rank(v, P, named)); if (mem) mem.set(f, g); }
    if (g) g.to = f.to || f.t;
    return g;
  }).filter(Boolean), found = new Map();
  seen.forEach((f, i) => {
    const near = [seen[i + 1], seen[i - 1]].filter((n) => n && Math.abs(n.t - f.t) <= 2.2);
    const creditsNext = f.credit || seen.slice(i + 1, i + 6).some((n) => n.credit && n.t - f.to <= 6);
    for (const [k, v] of f.views.entries()) {
      const ranked = f.ranks[k];
      if (!ranked) continue;
      // (Two halves of one story share their title, and its card: they don't compete.)
      const a = ranked[0], b = ranked.find((r) => r.t.all !== a.t.all), lead = b ? a.v + (a.named ? 0.25 : 0) - b.v - (b.named ? 0.25 : 0) : 0.3;
      const held = f.to - f.t >= 0.9 || near.some((n) => inside(v.all, n.all) <= v.all.length * 0.25);
      let sc = a.v + (held ? 0.05 : -0.05) + (creditsNext ? 0.08 : 0) + Math.min(0.05, lead * 0.3) - (lead < 0.04 ? 0.15 : 0);
      // A main word that isn't there ("Chum Bucket" is not "Bucket Sweet Bucket"), or big writing the title doesn't explain.
      if (a.s.worst < 0.6) sc -= creditsNext && held ? 0.08 : 0.2;
      if (a.s.of < 0.8) sc -= creditsNext ? 0.03 : 0.1;
      // One block among others, with no credits to say this is the card: as likely a sign in the story.
      if (v.part && !creditsNext) sc -= 0.12;
      // Only the show's own name in it, or hardly any letters: not enough to go on by itself.
      if (a.t.words.every((x) => x.show || x.small)) sc -= 0.25;
      if (a.t.likeShow && a.s.have < 0.97) sc -= 0.25;
      // One word, nearly: a name in the story is as close to it ("CANDACE" to "Mandace").
      if (a.t.words.length === 1 && !creditsNext && a.s.have < 0.97) sc -= 0.2;
      if (a.t.all.length <= 4) sc -= a.s.have === 1 && a.s.of === 1 ? 0.05 : 0.4;
      if (a.named) sc += 0.25;
      // Nearly the title of an episode from another season altogether: "Legends of Bikini Bottom", a disc's name, is not
      // "The Legend of Boo-Kini Bottom", four seasons on.
      else if (named && named.season && a.t.entry.season && a.s.have < 0.97 && Math.abs(a.t.entry.season - named.season) > 1) sc -= 0.12;
      const was = found.get(a.t.entry), times = (was ? was.times : 0) + 1;
      if (!was || sc > was.score) found.set(a.t.entry, { entry: a.t.entry, t: f.t, to: f.to, score: sc, have: a.s.have, of: a.s.of, held, creditsNext, lead, read: textOf(v.L), box: v.L, times });
      else was.times = times;
    }
  });
  // Two titles one after the other: the one the credits follow is the card, what came before it a disc's or a series' name.
  const list = [...found.values()], before = list.filter((x) => list.some((y) => y.t > x.t && y.t - x.t <= 10 && y.creditsNext && y.score >= 0.8 && y.have >= x.have && fold(y.entry.name) !== fold(x.entry.name)));
  for (const x of before) x.score -= 0.3;
  return list.map((x) => Object.assign(x, { sure: x.score >= 0.92 })).sort((a, b) => b.score - a.score);
}

module.exports = { newShow, namedIn, whichHalf, nextHalf, prepare, judge, learn, fold, inside, credits };
