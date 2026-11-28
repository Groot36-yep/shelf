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
check('the usual card moment is the commonest, not pulled off by specials', () => {
  // SpongeBob's first cards: mostly 45-46 s; Pest of the West's at 73 s, Atlantis SquarePantis' at 200 s.
  assert.strictEqual(scan.usualMoment([45.5, 55, 45.25, 45.25, 45.5, 55.75, 45.5, 56.2669, 45.5, 45.5, 73.2, 199.9], 2), 45.5);
  assert.strictEqual(scan.usualMoment([1, 0.9, 0.9, 1, 1, 1, 0.8, 10.3, 7.3, 0.8, 0.8, 4.5], 0.6), 0.9);
  assert.strictEqual(scan.usualMoment([], 2), null);
  // A show that moved its cards: the latest wins a tie.
  assert.strictEqual(scan.usualMoment([30, 30, 60, 60], 2), 60);
});
console.log(passed + ' season 5 title-card checks passed');
