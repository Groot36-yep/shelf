// SpongeBob season 5, as one release numbers it (its own order, not TMDB's), read from its title cards: real readings
// from those videos, matched against TMDB's list (seasons 4-7, with each episode's length and air date).
//  - signs and logos never pass for a title: the Krusty Krab's sign isn't "The Krusty Plate";
//  - specials: a card from the next season that's as long as the video is that special, not a question;
//    no card at all, but only one episode near the season as long as the video: suggested by its length;
//  - half-hours of three cartoons ("Spy Buddies", "Boat Smarts", "Good Ol' Whatshisname") stay three;
//  - a season whose names are numbered another way: a guess from the name is asked about, never taken;
//  - the show's usual card moment isn't pulled off by its specials.
// Run with: node tests/cards-s5.test.js
'use strict';
const assert = require('assert');
const P = require('../app/js/parser.js');
const scan = require('../desktop/scan.js');

const LIST = require('./fixtures/sb-tmdb-s4-s7.json').map(([season, number, name, runtime, aired]) => ({ season, number, name, runtime, aired }));
const SHOW = 'SpongeBob SquarePants';
const s5 = LIST.filter((e) => e.season === 5), inS5 = LIST.filter((e) => Math.abs(e.season - 5) <= 1);
const nearTo = (n, w) => s5.filter((e) => Math.abs(e.number - n) <= (w || 6));
const match = (texts, n) => P.matchCardText(texts, LIST, nearTo(n), SHOW, inS5);
const named = (texts, n) => { const m = match(texts, n); return m ? m.entry.name : null; };
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('  ✓ ' + name); }

check('the Krusty Krab sign, read in the middle of a cartoon, is no title card', () => {
  // "Krusty" is in 14 SpongeBob titles; "Plate" (what tells The Krusty Plate apart) wasn't read.
  assert.strictEqual(named(['THE KRYST;- RAB, O . 4 pol. | i ERA] nt Rg'], 24), null);
  assert.strictEqual(named(['THE KRYST;- RAB, O . 4 pol.', '~~ THE KRYST, Khag Nr er = = Kg %, § 3, [| | | 4'], 24), null);
  assert.strictEqual(named(['-— Ear ta 2% = ET', 'THE \\KRYST; = * i! if f - 8'], 22), null);
  assert.strictEqual(named(['THE KRUSTY KRAB'], 20), null);
  // ...while the card itself still reads as it.
  assert.strictEqual(named(['The KRUsTY PLaTe'], 20), 'The Krusty Plate');
});
check('the channel logo jumble is no "Night Light"', () => {
  assert.strictEqual(named(['BEETS PSS ee N R ¥ \\Y oF Y| 1 1b BBB | | mn FF SE pl wl! MN -h inh Li , hi in Il'], 15), null);
  assert.strictEqual(named(['NIGHT LiGHT'], 14), 'Night Light');
});
check('a title of short words is read only on its own, never out of a jumble', () => {
  assert.strictEqual(named(['i § gh wd mr ilo Th ne [= [ pan Pay 4 row ‘= pi oN - ~~'], 22), null);
  assert.strictEqual(named(['PAT NO PAY'], 22), 'Pat No Pay');
  assert.strictEqual(named(['Pat Ne Pay'], 22), 'Pat No Pay');
});
check('rough readings of real cards still count', () => {
  const real = [
    [['BuekeT Bucket’'], 11, 'Bucket Sweet Bucket'],
    [['& Y= aLiy @& AD NCiN GS', '7S LiMy INGE'], 17, 'Slimy Dancing'],
    [['Merma dman Spong:Rob'], 25, 'Mermaid Man vs SpongeBob'],
    [['The Bulle FR\'KN: ToTTolA'], 31, 'The Battle of Bikini Bottom'],
    [['Brean oF FrEchH Cau-DwARD'], 10, 'Breath of Fresh Squidward'],
    [['KriBe 3 La Mode'], 8, 'Krabs à la Mode'],
    [['(Bost StkrTs wi H X { Mr PuF 1'], 3, 'Boat Smarts'],
    [['RaNneD 1D BKiNi BoTTali'], 32, 'Banned in Bikini Bottom'],
    [['The Donut of Spam e', 'The D out of ‘epam e'], 19, 'The Donut of Shame']
  ];
  for (const [texts, n, want] of real) assert.strictEqual(named(texts, n), want, JSON.stringify(texts));
});

const cards = (...cs) => cs.map(([part, t, texts]) => ({ part, t, texts }));
const resolve = (file, minutes, cs, parts, extra) => {
  const parsed = P.parseFilename(file);
  const det = P.detectNumbering([parsed], LIST, parsed.season);
  return P.resolveEpisode(parsed, LIST, Object.assign({}, det, extra || {}, { show: SHOW, file: { minutes, cards: cs, parts: parts || 2 } }));
};
const code = (r) => (r.entries || [r]).map((e) => 'S' + e.season + 'E' + e.number).join(' ');

check('a special from the next season that fills the video: that special, without a question', () => {
  // "Pest of the West" is S06E08 on TMDB (24 minutes); the release named it S05E31E32.
  const r = resolve('SpongeBob SquarePants S05E31E32.mkv', 23.5, cards([0, 55.8, ['PEST C “ide (% WRST', 'oz oa “WEST']]));
  assert.strictEqual(code(r), 'S6E8'); assert.ok(r.sure, r.note);
  const w = resolve('SpongeBob SquarePants S05E35E36.mkv', 23.5, cards([0, 56.5, ['HRDDENGD T0 WHAT EVER SDONGEB08 on', 'HRDOENEDTD <7 WHATEVER =o']]));
  assert.strictEqual(code(w), 'S6E19'); assert.ok(w.sure, w.note);
  const f = resolve('SpongeBob SquarePants S05E01E02.mkv', 23.3, cards([0, 152, ['FRIED FOE', 'Lak FOF gy']]));
  assert.strictEqual(code(f), 'S5E1'); assert.ok(f.sure, f.note);
});
check('...but an ordinary cartoon from another season is still a question', () => {
  const r = resolve('SpongeBob SquarePants S05E07E08.mkv', 23.5, cards([0, 45, ['Goo Goo Gas']]));
  assert.ok(!r || !r.sure || !/S7E7/.test(code(r)));
});
check('no title card read in a 42-minute video named like two cartoons: the one special that long, asked', () => {
  const r = resolve('SpongeBob SquarePants S05E23E24.mkv', 42.4, null, 4);
  assert.strictEqual(r.how, 'length'); assert.strictEqual(code(r), 'S5E28'); assert.ok(!r.sure);
  assert.match(r.note, /Atlantis SquarePantis/);
  // An ordinary half-hour: nothing changes.
  assert.strictEqual(resolve('SpongeBob SquarePants S05E23E24.mkv', 23.3, null).how, 'number');
});
check('a half-hour of three cartoons, all three cards read: those three', () => {
  const r = resolve('SpongeBob SquarePants S05E07E08.mkv', 23.5, cards([0, 45.5, ['Spy BuDpiEs']], [1, 717.8, ['(Bost StkrTs wi H X { Mr PuF 1']], [2, 941.8, ['Good Ol’ Whatshisname']]), 3);
  assert.strictEqual(code(r), 'S5E2 S5E3 S5E4'); assert.ok(r.sure, r.note);
});
check('names numbered another way: the cartoon "it aired with" is asked about, not taken', () => {
  // The Inmates of Summer's card read; the name (S05E29E30) and the air date say the other is The Two Faces of
  // Squidward, but in this release it's To Save a Squirrel.
  const one = cards([0, 45.5, ['Twe INMATES oF SUMMER']]);
  const trusting = resolve('SpongeBob SquarePants S05E29E30.mkv', 23.5, one);
  assert.strictEqual(code(trusting), 'S5E29 S5E30'); assert.ok(trusting.sure);
  const off = resolve('SpongeBob SquarePants S05E29E30.mkv', 23.5, one, 2, { namesOff: true });
  assert.ok(!off.sure); assert.match(off.note, /numbered differently/);
  // A name alone, too.
  const bare = resolve('SpongeBob SquarePants S05E29E30.mkv', 23.5, null, 2, { namesOff: true });
  assert.ok(!bare.sure); assert.match(bare.note, /numbered differently/);
  // What tells: cards that name none of the name's episodes.
  assert.ok(P.nameWasOff(resolve('SpongeBob SquarePants S05E13E14.mkv', 23.5, cards([0, 45, ['To Love A PaTty']], [1, 697, ['Brean oF FrEchH Cau-DwARD']]))));
  assert.ok(!P.nameWasOff(resolve('SpongeBob SquarePants S05E29E30.mkv', 23.5, one)));
});
check('two files of a season misnamed: one with no card, known only by its name, is asked about', () => {
  const at = (n) => LIST.find((e) => e.season === 5 && e.number === n);
  const parsed = (n, title) => ({ season: 5, episode: n, episodeTitle: title });
  const read = (n, title, real) => ({ parsed: parsed(n, title), looked: true, r: { how: 'card', sure: true, nameOff: n !== real, entries: [at(real)] } });
  const bare = { parsed: parsed(29, at(29).name), looked: true, r: { how: 'title', sure: true, note: '', entries: [at(29)] } };
  const last = (files) => P.doubtNames(files, LIST).pop();
  assert.ok(!last([read(1, at(1).name, 7), read(2, at(2).name, 8), bare]).sure);
  assert.match(last([read(1, at(1).name, 7), read(2, at(2).name, 8), bare]).note, /only by its file name/);
  // One could be a slip; right titles with numbers of their own say nothing against titles; and not looked at yet is not doubted.
  assert.ok(last([read(1, at(1).name, 7), read(2, at(2).name, 2), bare]).sure);
  assert.ok(last([read(1, at(7).name, 7), read(2, at(8).name, 8), bare]).sure);
  assert.ok(last([read(1, at(1).name, 7), read(2, at(2).name, 8), Object.assign({}, bare, { looked: false })]).sure);
});
check('a special named by a release as season 0, with its exact title: that episode, even a short title', () => {
  // TMDB lists "Ugh" as S03E36 (24 minutes); the release named it "S00E04 - Ugh". The whole title, and no other episode
  // with it: a match strong enough to move seasons, however short.
  const s3 = [[3, 35, 'The Great Snail Race', 11], [3, 36, 'Ugh', 24], [3, 37, 'Krabby Land', 11], [0, 4, 'Behind the Scenes', 5]]
    .map(([season, number, name, runtime]) => ({ season, number, name, runtime })).concat(LIST);
  const parsed = P.parseFilename('SpongeBob SquarePants (1999) - S00E04 - Ugh [WEBDL-1080p][EAC3 2.0][h264]-RCVR.mkv');
  const ugh = P.resolveEpisode(parsed, s3, Object.assign({}, P.detectNumbering([parsed], s3, 0), { show: SHOW, file: { minutes: 23.3, cards: null, parts: 1 } }));
  assert.strictEqual(code(ugh), 'S3E36'); assert.strictEqual(ugh.how, 'title'); assert.ok(ugh.sure);
  // ...not a shorter title inside a longer one: "Ugh" isn't in season 4 or 5 at all, nor any title containing it.
  assert.strictEqual(P.matchByTitle('Ugh', LIST, 0), null);
  const snail = resolve('SpongeBob SquarePants (1999) - S00E06 - Have You Seen This Snail [WEBDL-1080p][AAC 2.0][x264]-AndreMor.mp4', 24.1, null, 1);
  assert.strictEqual(code(snail), 'S4E13');
});
check('specials a release named season 0: the card and the title agreeing settle it, whenever the card comes', () => {
  const sp = [[0, 1, 'Behind the Scenes', 5], [0, 2, 'Pilot', 11], [0, 7, 'You Wish', 2], [0, 8, 'Sea Stories', 5], [3, 19, 'Party Pooper Pants', 24],
    [3, 20, 'Chocolate with Nuts', 11], [3, 30, 'The Sponge Who Could Fly', 24], [3, 36, 'Ugh', 24], [3, 37, 'Krabby Land', 11]]
    .map(([season, number, name, runtime], k) => ({ season, number, name, runtime, aired: '2004-01-' + (10 + k) }))
    .concat(LIST); // (the show's ordinary 11-minute cartoons, so these specials stand out as long)
  const res = (file, secs, cs, parts) => {
    const p = P.parseFilename(file);
    return P.resolveEpisode(p, sp, Object.assign({}, P.detectNumbering([p], sp, p.season), { show: SHOW, file: { minutes: secs / 60, cards: cs, parts } }));
  };
  // The card after Patchy's long opening (2:56), found by a later look (part 2): the first cartoon's, listed once, not asked.
  const pooper = res('SpongeBob SquarePants (1999) - S00E02 - Party Pooper Pants [WEBDL-1080p].mp4', 1421, cards([2, 176.3, ['PRRTY POCPER PANTS']]), 3);
  assert.strictEqual(code(pooper), 'S3E19'); assert.ok(pooper.sure, pooper.note);
  // ...or at 7:46: it's the special the title names.
  const fly = res('SpongeBob SquarePants (1999) - S00E03 - The Sponge Who Could Fly [WEBDL-1080p].mp4', 1424, cards([2, 466, ['THE SPoNGE WHO CoULp FLY']]), 3);
  assert.strictEqual(code(fly), 'S3E30'); assert.ok(fly.sure, fly.note);
  // Ugh's card can't be read; jumbles that look a little like "You Wish" don't overrule the special its title names.
  const ugh = res('SpongeBob SquarePants (1999) - S00E04 - Ugh [WEBDL-1080p].mkv', 1395, cards([1, 712.8, ['EY Z', '/ ye P A (pa ki HA I Y &', '1) yoy wi SW A - Tey + allie', 'iY Ny i -( Sik A )']]), 2);
  assert.strictEqual(code(ugh), 'S3E36'); assert.ok(ugh.sure, ugh.note);
});
check('a one-word title one letter off, once, in a jumble is chance ("pater" isn\'t "The Paper")', () => {
  const l = [{ season: 1, number: 33, name: 'The Paper', runtime: 11 }, { season: 1, number: 34, name: 'Arrgh!', runtime: 11 }];
  const jumble = ['48s KX RE (5S Facer', '9% $e 2m PY LX SUA £1]', '(1) & faggot', '\\} 1) CET pater'];
  assert.strictEqual(P.matchCardText(jumble, l), null);
  assert.strictEqual((P.matchCardText(['THE PAPER'], l) || {}).entry, l[0], 'the card itself still names it');
});
check('the usual card moment is the commonest, not pulled off by specials', () => {
  // SpongeBob's first cards: mostly 45-46 s; Pest of the West's at 73 s, Atlantis SquarePantis' at 200 s.
  assert.strictEqual(scan.usualMoment([45.5, 55, 45.25, 45.25, 45.5, 55.75, 45.5, 56.2669, 45.5, 45.5, 73.2, 199.9], 2), 45.5);
  assert.strictEqual(scan.usualMoment([1, 0.9, 0.9, 1, 1, 1, 0.8, 10.3, 7.3, 0.8, 0.8, 4.5], 0.6), 0.9);
  assert.strictEqual(scan.usualMoment([], 2), null);
  // A show that moved its cards: the latest wins a tie.
  assert.strictEqual(scan.usualMoment([30, 30, 60, 60], 2), 60);
});
check('two adjacent cards in a much longer compilation must ask (never sure)', () => {
  const r = resolve('SpongeBob.SquarePants.S7 (10).mkv', 67.6, cards([0, 57.5, ['The Monster Who Came to Bikini Bottom']], [3, 3015, ['The Main Drain']]), 4);
  assert.strictEqual(r.sure, false, 'compilation covering only 23 of 68 min must ask');
  assert.match(r.note, /cover only part of it/);
});
check('weak non-adjacent cards in a video matching a lone special lose to that special', () => {
  const cs = [
    { part: 1, t: 685, texts: [], heard: { key: '4x38', score: 19.3, margin: 2.8, titled: true } },
    { part: 2, t: 1275.8, texts: ['Picture Day? maybe noise'] }, // weak / near-only
    { part: 3, t: 2193.7, texts: [], heard: { key: '4x31', score: 13.6, margin: 1.7, titled: false } }
  ];
  const r = resolve('SpongeBob SquarePants S05E23E24.mkv', 42.4, cs, 4);
  assert.strictEqual(r.how, 'length'); assert.strictEqual(code(r), 'S5E28'); assert.strictEqual(r.sure, false);
});
check('guessing a half-hour mate skips an episode already held by another video', () => {
  const cs = [
    { part: 0, t: 53, texts: ['Hide and Then What Happens?'] },
    { part: 1, t: 709, texts: [], boundary: true }
  ];
  const r = resolve('SpongeBob.SquarePants.S7 (5).mkv', 23.6, cs, 2, { held: { '7x30': 1, '7x32': 1, '7x33': 1, '7x34': 1 } });
  assert.strictEqual(code(r), 'S7E31 S7E35'); assert.strictEqual(r.sure, false);
});
check('a title of only everyday words does not match signage via wordScore', () => {
  const l = [{ season: 8, number: 39, name: 'For Here or to Go', runtime: 11 }];
  assert.strictEqual(P.matchCardText(['ORDER HERE', 'ORDER HERE GO NOW'], l), null);
  assert.strictEqual((P.matchCardText(['FOR HERE OR TO GO'], l) || {}).entry, l[0]);
});
console.log(passed + ' season 5 title-card checks passed');
