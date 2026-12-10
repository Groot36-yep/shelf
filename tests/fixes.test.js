// Tests for the 2.2 fixes: editions and split movies, subtitle languages, anime numbering, IMDb ids,
// renames that only change capital letters, links out of the library, and undo of those.
// Run with: node tests/fixes.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../app/js/parser.js');
const F = require('../desktop/fileops.js');

let pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log('FAIL', m); } }
function eq(a, b, m) { ok(JSON.stringify(a) === JSON.stringify(b), m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); }

// ---- Editions ----
const movie = (title, year, id) => ({ type: 'movie', title, year, id });
let r = P.parseFilename('Blade.Runner.1982.The.Final.Cut.2160p.UHD.BluRay.mkv');
eq([r.title, r.year, r.edition], ['Blade Runner', 1982, 'Final Cut'], 'edition after the year');
eq(P.plexName(r, movie('Blade Runner', 1982, 78), {}).file, 'Blade Runner (1982) {edition-Final Cut}.mkv', 'edition in the file name');
eq(P.plexName(r, movie('Blade Runner', 1982, 78), {}).folder, ['Movies', 'Blade Runner (1982) {edition-Final Cut}'], 'edition in the folder');
eq(P.plexName(P.parseFilename('Blade.Runner.1982.2160p.mkv'), movie('Blade Runner', 1982, 78), {}).file, 'Blade Runner (1982).mkv', 'no edition: plain name (the two versions no longer collide)');
r = P.parseFilename('Aliens.Directors.Cut.1986.1080p.mkv');
eq([r.title, r.year, r.edition], ['Aliens', 1986, "Director's Cut"], 'edition before the year');
eq(P.parseFilename('Blade Runner (1982) {edition-Final Cut}.mkv').edition, 'Final Cut', 'edition already in Plex form');
eq(P.parseFilename('The.Lord.of.the.Rings.2001.Extended.Edition.1080p.mkv').edition, 'Extended Edition', 'extended edition');
eq([P.parseFilename('The.Final.Cut.2004.mkv').title, P.parseFilename('The.Final.Cut.2004.mkv').edition], ['The Final Cut', null], '"The Final Cut" (2004) is a title, not an edition');
eq([P.parseFilename('Uncut.Gems.2019.mkv').title, P.parseFilename('Uncut.Gems.2019.mkv').edition], ['Uncut Gems', null], '"Uncut Gems" is a title');
eq(P.parseFilename('Heat.1995.REMASTERED.1080p.mkv').edition, null, 'remastered is not an edition');
r = P.parseFilename('Blade.Runner.1982.The.Final.Cut.en.forced.srt');
eq(P.plexName(r, movie('Blade Runner', 1982, 78), {}).file, 'Blade Runner (1982) {edition-Final Cut}.en.forced.srt', 'subtitle follows the edition');

// ---- Split movies ----
r = P.parseFilename('Kill.Bill.Vol.1.2003.cd2.avi');
eq([r.year, r.part], [2003, 'cd2'], 'cd2');
eq(P.plexName(r, movie('Kill Bill: Vol. 1', 2003, 24), { quality: '1080p' }).file, 'Kill Bill - Vol. 1 (2003) - cd2.avi', 'part ends the name (quality left out)');
eq(P.parseFilename('Movie.Name.2010.part2.mkv').part, 'pt2', 'part2 after the year');
r = P.parseFilename('Harry.Potter.and.the.Deathly.Hallows.Part.1.2010.mkv');
ok(!r.part && /Part/.test(r.title), '"Part 1" before the year stays in the title (' + r.title + ')');

// ---- Subtitle languages ----
r = P.parseFilename('Show.S01E01.pt-BR.srt');
eq([r.lang, r.episodeTitle], ['pt', ''], 'pt-BR is Portuguese and no longer becomes the episode title');
eq(P.parseFilename('Show.S01E01.chs.ass').lang, 'zh', 'chs is Chinese');
eq(P.parseFilename('Movie.2019.zh-Hans.forced.srt').lang, 'zh', 'zh-Hans + forced');
eq(P.parseFilename('Movie.2019.pt_br.srt').lang, 'pt', 'pt_br');
eq(P.parseFilename('Movie.2019.tur.srt').lang, 'tr', 'Turkish');
eq(P.parseFilename('Movie.2019.en.hi.srt').subFlags, ['sdh'], '"hi" still means hearing impaired');
eq(P.parseFilename('Movie.What.It.Is.srt').lang, null, '"Is" at the end of a title is not Icelandic');
eq(P.subtitleStem('Film.2019.pt-BR.forced'), 'Film.2019', 'subtitle stem (links it to its video)');
eq(P.plexName(P.parseFilename('Show.S01E01.pt-BR.srt'), { type: 'episode', show: 'Show', season: 1, episode: 1, episodeTitle: 'Pilot' }, {}).file, 'Show - S01E01 - Pilot.pt.srt', 'subtitle named with the language Plex reads');

// ---- Anime: numbered from the first episode ----
r = P.parseFilename('[SubsPlease] One Piece - 1085 (1080p) [ABCD1234].mkv');
eq([r.kind, r.title, r.absolute, r.resolution], ['episode', 'One Piece', 1085, '1080p'], 'fansub absolute number');
r = P.parseFilename("Frieren - Beyond Journey's End - 05 [1080p].mkv");
eq([r.kind, r.absolute], ['episode', 5], '"Title - 05"');
eq(P.parseFilename('Mission.Impossible.-.Fallout.2018.mkv').kind, 'movie', 'a movie with a dash stays a movie');
eq(P.parseFilename('Show - 2019 [1080p].mkv').absolute, undefined, 'a year is never an episode number');
const list = [];
for (let s = 0; s <= 3; s++) for (let e = 1; e <= 10; e++) list.push({ season: s, number: e, name: 'E' + s + '.' + e });
const abs = P.resolveEpisode(P.parseFilename('[Grp] Show - 25 [1080p].mkv'), list, {});
eq([abs.season, abs.number, abs.how], [3, 5, 'absolute'], 'episode 25 = S03E05 (specials not counted)');
eq(P.resolveEpisode(P.parseFilename('[Grp] Show - 99 [1080p].mkv'), list, {}), null, 'past the end: no guess');

// ---- IMDb ids ----
eq(P.parsePath('The Matrix (1999) {imdb-tt0133093}.mkv', []).ids, { tmdb: null, tvdb: null, year: 1999, imdb: 'tt0133093' }, 'imdb id in the name');
eq(P.parsePath('x.mkv', ['Movies', 'The Matrix (1999) {imdb-tt0133093}']).ids.imdb, 'tt0133093', 'imdb id in the folder');

// ---- Two episodes written with "&" (real file names) ----
const sb2 = [[23, 'Pre-Hibernation Week'], [24, 'Life of Crime'], [25, 'The Secret Box']].map(([number, name]) => ({ season: 2, number, name, runtime: 11, aired: '2001-05-05' }));
const code = (x) => x && 'S' + x.season + 'E' + x.number + (x.end ? '-E' + x.end : '') + (x.sure ? '' : ' ?');
r = P.parseFilename('SpongeBob SquarePants - 2x23 & 2x24 - Prehibernation Week & Life of Crime.mkv');
eq([r.season, r.episode, r.episodeEnd], [2, 23, 24], '"2x23 & 2x24" is two episodes');
eq([P.parseFilename('Show S02E23 & S02E24.mkv').episodeEnd, P.parseFilename('Show.S02E23-S02E24.mkv').episodeEnd, P.parseFilename('Show 2x23 + 2x24.mkv').episodeEnd], [24, 24, 24], '"S02E23 & S02E24", "S02E23-S02E24", "2x23 + 2x24"');
eq(P.parseFilename('Show 1x02 2010.mkv').episodeEnd, null, 'a number after the episode is not a second episode');
eq(code(P.resolveEpisode(Object.assign(r, { episodeEnd: null }), sb2, {})), 'S2E23-E24', '"Prehibernation" matches "Pre-Hibernation" in a title naming two episodes');

// ---- A season and no episode ("Show.S07 (3).mkv": copies Windows made of one name) ----
r = P.parseFilename('SpongeBob.SquarePants.S07 (3).mkv');
eq([r.kind, r.title, r.season, r.episode], ['episode', 'SpongeBob SquarePants', 7, null], 'season only: a TV episode, number unknown');
eq(P.parseFilename('Movie S1 (2019).mkv').kind, 'movie', 'a year in brackets is still a movie');
const sb7 = [[1, 'Tentacle-Vision'], [2, 'I Heart Dancing'], [3, 'Growth Spout'], [4, 'Stuck in the Wringer']].map(([number, name]) => ({ season: 7, number, name, runtime: 11, aired: number <= 2 ? '2009-01-01' : '2009-01-02' }));
eq(P.resolveEpisode(r, sb7, { segmented: true, file: { minutes: 23 } }), null, 'no number and no title card: no guess (never "episode 1")');
eq(code(P.resolveEpisode(r, sb7, { segmented: true, file: { minutes: 23, parts: 2, cards: [{ part: 0, texts: ['GROWTH SPOUT'] }, { part: 1, texts: ['STUCK IN THE WRINGER'] }] } })), 'S7E3-E4', 'its title cards say which episodes');
// Only the second cartoon's card read (and nothing aired with it on the list): the first is still unknown.
const lone = sb7.map((e) => Object.assign({}, e, { aired: '2009-01-0' + e.number }));
const later = P.resolveEpisode(r, lone, { segmented: true, file: { minutes: 23, parts: 2, cards: [{ part: 0, texts: ['x7 Q# ]'] }, { part: 1, texts: ['STUCK IN THE WRINGER'] }] } });
ok(code(later) === 'S7E4 ?' && /not the first/.test(later.note), 'only a later cartoon\'s card: checked, not "Ready" (' + (later && later.note) + ')');
// One card read in a video twice that episode's length: never one sure episode, even when a scene change further in was
// taken for another cartoon starting (S06E01: "House Fancy" read, "Krabby Road" not). Shelf's guess for the other one
// skips episodes whose cards other videos in the folder read.
{
  const sb6 = [[13, 'House Fancy'], [14, 'No Nose Knows'], [15, 'Patty Caper'], [16, 'Plankton\'s Regular']].map(([number, name]) => ({ season: 6, number, name, runtime: 11, aired: '2008-06-' + number }));
  const one = { minutes: 23.3, parts: 2, cards: [{ part: 0, t: 86.8, texts: ['House Fancy'] }, { part: 1, t: 700, texts: [], boundary: true }] };
  const guess = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S06E01.mkv'), sb6, { file: one });
  ok(code(guess) === 'S6E13-E14 ?' && /long enough for 2 episodes/.test(guess.note), 'one card, twice as long: asked, with the next one as the guess (' + code(guess) + ')');
  const skip = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S06E01.mkv'), sb6, { file: one, held: { '6x14': 1, '6x15': 1 } });
  eq(skip && skip.entries.map((e) => e.number), [13, 16], '…not one another video holds');
  ok(!skip.sure && /no other video here holds/.test(skip.note), '…and says so (' + (skip && skip.note) + ')');
}
// Half of a long special (S06E24, 23 minutes, the card "Truth or Square", 52): that special alone, not what the theme
// song or a scene later on sounded like.
{
  const list = [[5, 34, '20,000 Patties Under the Sea', 11], [6, 24, 'Krusty Krushers', 11], [7, 9, 'Truth or Square', 52], [7, 10, 'Pineapple Invasion', 11]]
    .map(([season, number, name, runtime]) => ({ season, number, name, runtime, aired: '2009-01-' + (number + 10) }));
  const half = { minutes: 23.35, parts: 2, cards: [{ part: 0, t: 47.3, texts: ['TRUTH SQULRE'] }, { part: 1, t: 657, texts: [], heard: { key: '5x34', name: '20,000 Patties Under the Sea', score: 3, margin: 2 } }] };
  const r = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S06E24.mkv'), list, { file: half });
  eq(r && (r.entries || [r]).map((e) => e.season + 'x' + e.number), ['7x9'], 'half of a long special: that special alone');
}
// A jumble on a frame after a fade, nothing in it beginning like the title, is no rough reading of a short title near the
// file's number ("1% rE wr Pgs" was 0.64 like "New Digs", and the search for Fungus Among Us's card stopped there).
{
  const s5 = [[5, 5, 'Friend or Foe', 22], [5, 7, 'New Digs', 11], [5, 8, 'Krabs a la Mode', 11], [5, 27, 'Fungus Among Us', 11]]
    .map(([season, number, name, runtime]) => ({ season, number, name, runtime }));
  eq(P.matchCardText(['1% rE wr Pgs'], s5, s5, 'SpongeBob SquarePants', s5), null, 'a jumble isn’t a rough "New Digs"');
  // (…nor when another reading of the same frame happens to hold a word beginning with "n".)
  eq(P.matchCardText(['NIE a 0555 \\S >” bes of', 'ee pg ad Bi w ATX', '1% rE wr Pgs', '- is <M re ka i A) of oi 20¢ oN 3 BS EAN) «8 sot ND% oN'], s5, s5, 'SpongeBob SquarePants', s5), null, 'nor among other readings');
  // (…while one word as long as a title, its first letter misread, still is that title: "CARNORM" is Earworm's card.)
  const s7 = [[7, 41, 'The Abrasive Side', 11], [7, 42, 'Earworm', 11], [7, 43, 'Hide and Seek', 11]].map(([season, number, name, runtime]) => ({ season, number, name, runtime }));
  const ear = P.matchCardText(['CARNORM', 'if) OR', '\\ iis', 'il |i 3'], s7, s7, 'SpongeBob SquarePants', s7);
  eq(ear && ear.entry.name, 'Earworm', 'one misread word is still the title');
  const m = P.matchCardText(['NeW DgS'], s5, s5, 'SpongeBob SquarePants', s5);
  eq(m && m.entry.name, 'New Digs', '…a rough reading that starts right still is');
}
// A half-hour file named S01E09 that really holds E6 and E7: the second card read only roughly ("P a kto") still
// counts, as it did while reading the video (it's the cartoon right after the one read clearly).
{
  const sb1 = require('./fixtures/cartoons.json').spongebob.map(([season, number, name, aired, runtime]) => ({ season, number, name, aired, runtime }));
  const two = P.resolveEpisode(P.parseFilename('SpongeBob.S01E09.mkv'), sb1, { segmented: true, file: { minutes: 22, parts: 2, cards: [{ part: 0, t: 64, texts: ['Jellyfishing'] }, { part: 1, t: 670, texts: ['P a kto'] }] } });
  eq(code(two), 'S1E6-E7', 'a rough reading of the cartoon after a clear one counts');
}

// ---- The same episode in more than one file (Find Duplicate Episodes) ----
{
  const F = (rel, size) => ({ remote: '/srv/' + rel, name: rel.split('/').pop(), relPath: rel, size: size || 100 });
  const files = [
    F('TV Shows/SpongeBob SquarePants {tmdb-387}/Season 02/SpongeBob SquarePants - S02E01-E02 - Something Smells & Bossy Boots.mkv', 700),
    F('TV Shows/Spongebob/Season 2/SpongeBob.SquarePants.S02E01.Something.Smells.mkv', 350),
    F('TV Shows/Spongebob/Season 2/SpongeBob.SquarePants.S02E02.Bossy.Boots.mkv', 340),
    F('TV Shows/SpongeBob SquarePants {tmdb-387}/Season 02/SpongeBob SquarePants - S02E03-E04 - Your Shoe\'s Untied & Squid\'s Day Off.mkv', 700),
    F('TV Shows/SpongeBob SquarePants {tmdb-387}/Season 02/SpongeBob SquarePants - S02E05 - Big Pink Loser.mkv', 300),
    F('TV Shows/SpongeBob SquarePants {tmdb-387}/Season 02/SpongeBob SquarePants - S02E05 - Big Pink Loser (1).mkv', 320),
    F('TV Shows/SpongeBob SquarePants {tmdb-387}/Season 03/SpongeBob SquarePants - S03E01 - The Algae\'s Always Greener.mkv', 300),
    F('TV Shows/Good Show/Season 01/Good Show - S01E01 - Pilot.mkv'),
    F('TV Shows/SpongeBob SquarePants {tmdb-387}/Season 02/SpongeBob SquarePants - S02E01-E02 - Something Smells & Bossy Boots.en.srt', 1),
    F('Movies/Charade (1963)/Charade (1963).mkv')
  ];
  const g = P.findDuplicates(files);
  eq(g.map((x) => x.season + ':' + x.eps.join(',') + ':' + x.files.length), ['2:1,2:3', '2:5:2'], 'one file and separate files of the same episodes (in another folder), and two copies of one, are found; nothing else');
  const names = (rs) => rs.map((r) => r.split('/').pop());
  eq(names(P.keepFor(g[0], 'together')), ['SpongeBob SquarePants - S02E01-E02 - Something Smells & Bossy Boots.mkv'], 'keep two-part files: the one file');
  eq(names(P.keepFor(g[0], 'separate')), ['SpongeBob.SquarePants.S02E01.Something.Smells.mkv', 'SpongeBob.SquarePants.S02E02.Bossy.Boots.mkv'], 'keep one file per episode: the separate ones');
  eq(names(P.keepFor(g[1], 'together')), ['SpongeBob SquarePants - S02E05 - Big Pink Loser (1).mkv'], 'two copies: the bigger stays');
  // Overlapping two-part files (E1-E2, E2-E3) and singles: every episode once, no episode twice.
  const o = P.findDuplicates([F('TV Shows/X/Season 01/X - S01E01-E02.mkv'), F('TV Shows/X/Season 01/X - S01E02-E03.mkv'), F('TV Shows/X/Season 01/X - S01E03.mkv'), F('TV Shows/X/Season 01/X - S01E01.mkv')]);
  eq(o.length, 1, 'overlapping files are one group');
  const kept = P.keepFor(o[0], 'together'), seen = {};
  let twice = false;
  o[0].files.filter((f) => kept.indexOf(f.remote) >= 0).forEach((f) => f.eps.forEach((n) => { if (seen[n]) twice = true; seen[n] = 1; }));
  ok(!twice && [1, 2, 3].every((n) => seen[n]), 'every episode kept once: ' + names(kept).join(', '));
}

// ---- A title card from another season than the name says ----
{
  const mb = [{ season: 1, number: 9, name: 'Escape from Alcatraz', runtime: 47, aired: '2003-12-12' }, { season: 17, number: 6, name: 'San Francisco Drift', runtime: 47, aired: '2016-02-13' }];
  const far = P.resolveEpisode(P.parseFilename('Mythbusters S01 E09.mkv'), mb, { file: { minutes: 49, parts: 4, cards: [{ part: 0, texts: ['SAN FRANCISCO DRIFT'] }] } });
  ok(code(far) === 'S17E6 ?' && /name says S01E09/.test(far.note), 'a card from another season is a question, not an answer (' + (far && far.note) + ')');
  const unnamed = P.resolveEpisode(P.parseFilename('Mythbusters S01.mkv'), mb, { file: { minutes: 49, parts: 4, cards: [{ part: 0, texts: ['SAN FRANCISCO DRIFT'] }] } });
  eq(code(unnamed), 'S17E6', '…but with no episode in the name, the card decides');
}

// ---- A video much longer than what it's matched to ----
const ww = [{ season: 11, number: 37, name: 'Whale Watching', runtime: 15, aired: '2018-08-06' }, { season: 11, number: 38, name: 'Krusty Kleaners', runtime: 15, aired: '2018-08-07' }];
r = P.parseFilename('SpongeBob SquarePants - S11E37 - Whale Watching 720p.mkv');
eq(code(P.resolveEpisode(r, ww, {})), 'S11E37', 'length not known: as the name says');
eq(code(P.resolveEpisode(r, ww, { file: { minutes: 15 } })), 'S11E37', 'right length: as the name says');
const doubt = P.resolveEpisode(r, ww, { file: { minutes: 23.7 } });
ok(code(doubt) === 'S11E37 ?' && /24 minutes long/.test(doubt.note), 'a 24-minute video named as one 15-minute episode is checked (' + (doubt && doubt.note) + ')');

// ---- Title cards that show only the part after a colon ("Legends of Bikini Bottom: The Main Drain") ----
const legends = ['Sponge-Cano', 'The Main Drain', 'The Curse of the Hex', 'Trenchbillies'].map((n, i) => ({ season: 8, number: 18 + i, name: 'Legends of Bikini Bottom: ' + n }))
  .concat([{ season: 7, number: 18, name: 'The Curse of Bikini Bottom' }, { season: 5, number: 34, name: 'The Battle of Bikini Bottom' }]);
const card = (texts) => { const m = P.matchCardText(texts, legends, []); return m && m.entry.name; };
eq(card(['THE MAIN DRAIN']), 'Legends of Bikini Bottom: The Main Drain', 'the part after the colon is enough');
eq(card(['THE CURSE OF THE HEX']), 'Legends of Bikini Bottom: The Curse of the Hex', '…and isn\'t mistaken for "The Curse of Bikini Bottom"');
eq(card(['THE CURSE OF BIKINI BOTTOM']), 'The Curse of Bikini Bottom', 'a title without a colon still wins on its own words');
eq(card(['THE LEGENDS OF BIKINI BOTTOM']), null, 'the book cover all the Legends share names none of them');
// Real misreadings from the Legends book cover: "BetTo" is "Bottom" misread, not "Battle".
eq(card(['-~ OF i) 1 LH of TIRE 3) ~1 Huu 2 p ae', 'A%) Liihos [i Bor Biking ]', 'nl I! 7 i 1 re OEM i i BetTo) Jt me', '\\ i | I 0 Lebihos Biking © [: BoTrom | —']), null,
  'when titles share words, the word that tells them apart must be read cleanly');
eq(card(['The Battie of Bikini Bottom']), 'The Battle of Bikini Bottom', '…one slip in it is fine');
// A one-word title isn't found by running two words together, or inside a punctuation smudge.
const sold = [{ season: 10, number: 44, name: 'Sold!' }, { season: 2, number: 11, name: 'Wormy' }];
eq(P.matchCardText(['porters, + old'], sold, []), null, '"porters, + old" is not "Sold!"');
eq(P.matchCardText(['Nig «° \\) Sold $2 2%) oN'], sold, []), null, 'a punctuation smudge holding "Sold" is not "Sold!"');
eq((P.matchCardText(['SOLD!'], sold, []) || {}).entry, sold[0], '"SOLD!" on its own is');
// "(" read for "C" at the start of a word ("(ENT OF MONEY").
const cent = [{ season: 7, number: 27, name: 'The Cent of Money' }, { season: 7, number: 26, name: "Gramma's Secret Recipe" }];
eq(((P.matchCardText(['THE (ENT OF MONEY'], cent, []) || {}).entry || {}).name, 'The Cent of Money', '"(ENT" reads as "CENT"');
// Backticks and heart symbols in episode titles match plain file names.
const heartList = [{ season: 7, number: 2, name: 'I ♥ Dancing' }, { season: 7, number: 26, name: "Gramma's Secret Recipe" }];
eq(P.matchByTitle('I Heart Dancing', heartList, 7).entries[0].name, 'I ♥ Dancing', '"I Heart Dancing" matches "I ♥ Dancing"');
eq(P.matchByTitle('Gramma`s Secret Recipe', heartList, 7).entries[0].name, "Gramma's Secret Recipe", 'backtick matches apostrophe in title');
// Everyday words alone ("HAPPY BIRTHDAY" on a banner) aren't enough for a title with an unread distinctive word,
// and a crew surname from a credit line ("Story By ... Jon Colton Barry") isn't "Where's Perry?".
const pfCards = [
  { season: 2, number: 25, name: "Phineas and Ferb's Quantum Boogaloo", runtime: 30 },
  { season: 3, number: 5, name: "Phineas' Birthday Clip-O-Rama!", runtime: 30 },
  { season: 3, number: 25, name: 'Lotsa Latkes', runtime: 15, aired: '2011-11-18' },
  { season: 3, number: 26, name: 'Ferb Latin', runtime: 15, aired: '2011-11-25' },
  { season: 3, number: 55, name: "Where's Perry?", runtime: 30 },
  { season: 4, number: 19, name: 'Happy Birthday, Isabella', runtime: 15 }
];
eq(P.matchCardText(['HAPPY BIRTHDAY', 'HAPPY —— BIRTHORY'], pfCards, [], 'Phineas and Ferb'), null, '"HAPPY BIRTHDAY" alone is not "Happy Birthday, Isabella"');
eq(((P.matchCardText(['“Phinees’ Birthday Clip-O-Rama:”'], pfCards, [], 'Phineas and Ferb') || {}).entry || {}).name, "Phineas' Birthday Clip-O-Rama!", 'the real Birthday Clip-O-Rama card still matches');
eq(P.matchCardText(['Story By Jim Bernstein & Jon Colton Barry', 'Srory By Jon Colton Barry', 'dares perey'], pfCards, [], 'Phineas and Ferb'), null, 'credit surnames and "dares" do not match "Where\'s Perry?"');
eq(((P.matchCardText(["2% * 'Phineas and Ferb's. Quantum Boogaloo\" 1]"], pfCards, [], 'Phineas and Ferb') || {}).entry || {}).name, "Phineas and Ferb's Quantum Boogaloo", 'possessive show prefix is judged by the rest, not dropped as the logo');
// Reading only one 11-minute card in a 22-minute two-episode file asks instead of dropping the other half.
const halfDrop = P.resolveEpisode(P.parseFilename('Phineas and Ferb - S03E25-E26.mkv'), pfCards, {
  segmented: true, mode: 'segments', sure: true,
  file: { minutes: 22.5, parts: 2, cards: [{ part: 1, t: 700, texts: ['FERB LATIN'] }] }
});
ok(halfDrop && !halfDrop.sure && halfDrop.number === 26, 'one 11-min card read in a 22-min S03E25-E26 asks instead of dropping the other half');
// A full-length special in a segment-numbered season keeps its segment number instead of being read as a half-hour index.
const segSpecial = P.resolveEpisode(P.parseFilename('Phineas and Ferb - S03E05.mkv'), pfCards.concat([
  { season: 3, number: 1, name: 'The Great Indoors', runtime: 15 },
  { season: 3, number: 2, name: 'Canderemy', runtime: 15 },
  { season: 3, number: 3, name: 'Run, Candace, Run', runtime: 15 },
  { season: 3, number: 4, name: 'Last Train to Bustville', runtime: 15 },
  { season: 3, number: 6, name: 'The Belly of the Beast', runtime: 15 },
  { season: 3, number: 7, name: 'Moon Farm', runtime: 15 },
  { season: 3, number: 8, name: 'Ask a Foolish Question', runtime: 15 },
  { season: 3, number: 9, name: 'Misperceived Monotreme', runtime: 15 }
]), { segmented: true, mode: 'segments', sure: true, file: { minutes: 22.7 } });
eq(code(segSpecial), 'S3E5', 'a 22-min special in a segment-numbered season stays S03E05, not half-hour #5');
// A door sign, "SQUIDWARD'S BATHROOM - DO NOT ENTER - unless you are Squidward" (S06E12), read roughly: Squidward is in
// many titles, and "Clarinetland" got only the part credit of a few letters in the right order. Not that title.
const squids = ['Squidward in Clarinetland', 'Squidward\'s Suicide', 'Professor Squidward', 'Giant Squidward', 'Squidward the Unfriendly Ghost', 'Squidward\'s School for Grown-Ups']
  .map((name, i) => ({ season: 6 + (i % 2), number: 20 + i, name }));
eq(P.matchCardText(['SOUDWARD\'S D0 Nor ENTER', 'UAE TS So | 4 Loaliie A', '"suum MDS’ D0 NoT INTER', 'HAL AD | SOUIDWRRD\'S i | i ! t A = | A H |'], squids, [], 'SpongeBob SquarePants'), null,
  'a sign saying "Squidward" isn\'t "Squidward in Clarinetland"');
eq(((P.matchCardText(['SQUiDWARD in CLaRiNeTLAND'], squids, [], 'SpongeBob SquarePants') || {}).entry || {}).name, 'Squidward in Clarinetland', '…the card itself still is');
eq(((P.matchCardText(['SQUiDWARD', 'in', 'CLaRiNeTLANb'], squids, [], 'SpongeBob SquarePants') || {}).entry || {}).name, 'Squidward in Clarinetland', '…even with a slip');
// The show's own logo isn't an episode's title card.
const spare = [{ season: 4, number: 30, name: 'SpongeBob SpareParts' }, { season: 7, number: 1, name: 'Tentacle-Vision' }];
eq(P.matchCardText(['nickelodeon', 'SpongeBob SquarePants'], spare, [], 'SpongeBob SquarePants'), null, 'the "SpongeBob SquarePants" logo is not "SpongeBob SpareParts"');
eq((P.matchCardText(['SPONGEBOB SPAREPARTS'], spare, [], 'SpongeBob SquarePants') || {}).entry, spare[0], '…the episode\'s own card still is');

// One-word-plus-single-letter titles ("I ♥ Dancing" -> "i" + "dancing") must not match inside longer jumbles
// like "Y= aLiy @& RDaNCiNGE" on "Slimy Dancing", while the real "I ♥ Dancing" card ("DANCING") still matches.
const sbRound2 = [
  { season: 5, number: 5, name: 'The Krusty Sponge' },
  { season: 5, number: 17, name: 'Slimy Dancing' },
  { season: 5, number: 20, name: 'The Krusty Plate' },
  { season: 5, number: 29, name: 'The Inmates of Summer' },
  { season: 6, number: 13, name: 'House Fancy' },
  { season: 7, number: 2, name: 'I ♥ Dancing' },
  { season: 14, number: 4, name: 'UpWard' }
];
const sbIn5 = sbRound2.filter((e) => Math.abs(e.season - 5) <= 1);
const sbIn6 = sbRound2.filter((e) => Math.abs(e.season - 6) <= 1);
const sbIn7 = sbRound2.filter((e) => Math.abs(e.season - 7) <= 1);
eq(P.matchCardText(['Y= aLiy @& RDaNCiNGE'], sbRound2, [], 'SpongeBob SquarePants', sbIn5), null, '"Slimy Dancing" jumble does not match "I ♥ Dancing"');
eq(((P.matchCardText(['Y= aLiy @& RDaNCiNGE', 'Stimy DaNciNG'], sbRound2, [], 'SpongeBob SquarePants', sbIn5) || {}).entry || {}).name, 'Slimy Dancing', '"Slimy Dancing" still wins once its words are read');
eq(((P.matchCardText(['LX on \\CIkL', 'DANCING'], sbRound2, [], 'SpongeBob SquarePants', sbIn7) || {}).entry || {}).name, 'I ♥ Dancing', 'real "I ♥ Dancing" card (drawn heart icon) still matches');
// A single reading cloned by letterized() ("(U0" -> "CUO") must not count as two readings for a one-word title,
// and "UDWARD'S" must not fuzzily match "UpWard".
eq(P.matchCardText(["BATHROOM | UDWARD'S | b (U0 NOT ENTEX | D ub"], sbRound2, [], 'SpongeBob SquarePants', sbIn6), null, 'single reading with digit-letter clone does not match "UpWard"');
eq(((P.matchCardText(['UPWARD'], sbRound2, [], 'SpongeBob SquarePants') || {}).entry || {}).name, 'UpWard', 'real "UpWard" card still matches');
// Loose zero-word near-matches (< 0.65) where even the first real word's initial letter is absent are chance.
eq(P.matchCardText(['i bye NANCY NF Z'], sbRound2, [sbRound2[4]], 'SpongeBob SquarePants', sbIn6), null, '"i bye NANCY NF Z" does not match "House Fancy"');
eq(P.matchCardText(['Patchy the Pirate Presents'], sbRound2, [sbRound2[3]], 'SpongeBob SquarePants', sbIn5), null, '"Patchy the Pirate Presents" does not match "The Inmates of Summer"');
// A clear match isn't vetoed by a zero-word near rival that shares a common word ("The Krusty Plate" vs "The Krusty Sponge").
eq(((P.matchCardText(['THE KRUSTY SPONGc'], sbRound2, [sbRound2[2]], 'SpongeBob SquarePants', sbIn5) || {}).entry || {}).name, 'The Krusty Sponge', 'clear "The Krusty Sponge" isn\'t vetoed by zero-word near rival "The Krusty Plate"');
// Learned notTitle words unrelated to a frame do not disturb cached results, while a present credit word still filters.
const stormList = [{ season: 4, number: 35, name: 'Imperfect Storm' }];
eq(((P.matchCardText(['IMPERFECT STORY'], stormList, [], 'Phineas and Ferb', null, ['nickelodeon']) || {}).entry || {}).name, 'Imperfect Storm', 'unrelated notTitle keeps match');
eq(P.matchCardText(['IMPERFECT STORY'], stormList, [], 'Phineas and Ferb', null, ['story']), null, 'present notTitle word filters out credit slip');

// ---- The lettering on its own (desktop/scan.js) ----
{
  const S = require('../desktop/scan.js');
  const W = 200, H = 150, n = W * H, r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n);
  const paint = (x0, y0, w, h, c) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const k = y * W + x; r[k] = c[0]; g[k] = c[1]; b[k] = c[2]; } };
  paint(0, 0, W, H, [40, 40, 140]); // blue background…
  for (let x = 0; x < W; x += 30) paint(x, 0, 8, H, [200, 60, 60]); // …with red stripes running off the edges
  for (let i = 0; i < 6; i++) paint(4 + 31 * i + 12, 122, 3, 3, [240, 230, 40]); // yellow specks low down
  // Five yellow "letters" in a row (hollow, like an O: real letters never fill their box).
  for (let i = 0; i < 5; i++) { paint(30 + i * 30, 50, 14, 40, [240, 230, 40]); paint(34 + i * 30, 55, 6, 30, [40, 40, 140]); }
  paint(105, 40, 6, 6, [240, 230, 40]); // a dot among them (an "i")
  const layers = S.letteringLayers(r, g, b, W, H, 8, 2);
  const L = layers[0], at = (x, y) => L && L[y * W + x] === 0;
  ok(L && at(31, 70) && at(151, 70) && !at(37, 70), 'the letters are kept (and their holes stay open)');
  ok(L && at(107, 42), 'a small dot among the letters is kept');
  ok(L && !at(4, 75) && !at(17, 123), 'stripes off the edge and specks away from the letters are dropped');
  const tilt = new Uint8Array(n).fill(255);
  for (let i = 0; i < 6; i++) { const cx = 30 + i * 28, cy = Math.round(110 - i * 28 * Math.tan(20 * Math.PI / 180)); for (let y = cy - 14; y < cy + 14; y++) for (let x = cx - 6; x < cx + 6; x++) tilt[y * W + x] = 0; }
  ok(S.levelled(tilt, W, H) !== null, 'a row of letters on a slant is turned level');
  ok(!L || S.levelled(L, W, H) === null, 'a level row is left as it is');
}

// ---- File engine ----
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-fix-'));
  const lib = path.join(root, 'Plex');
  const dir = path.join(lib, 'Movies', 'The Matrix (1999)');
  fs.mkdirSync(dir, { recursive: true });

  // Only the capital letters change. On Windows and macOS both spellings already name the one file. Linux
  // tells them apart, so there a second name for the same file (a hard link) stands in, which is exactly
  // what those systems report.
  const lower = path.join(dir, 'the matrix (1999).mkv'), upper = path.join(dir, 'The Matrix (1999).mkv');
  fs.writeFileSync(lower, 'MATRIX');
  const caseBlind = fs.existsSync(upper);
  const bothNames = (a, b) => { if (!caseBlind) fs.linkSync(a, b); };
  const names = () => fs.readdirSync(dir);
  bothNames(lower, upper);
  ok(await F.sameFileOtherCase(lower, upper), 'same file under another spelling is recognised');
  ok(!(await F.sameFileOtherCase(lower, path.join(dir, 'Other.mkv'))), 'a different name is not');
  const journal = path.join(root, 'j1.json');
  let res = (await F.run([{ source: lower, folder: ['Movies', 'The Matrix (1999)'], file: 'The Matrix (1999).mkv' }],
    { library: lib, mode: 'move', allowed: new Set([lower]), journalPath: journal })).results[0];
  ok(res.ok && !res.skipped, 'case-only rename goes ahead (' + (res.skipped || res.error || 'ok') + ')');
  eq(names(), ['The Matrix (1999).mkv'], 'file now has the new capitals, and no temporary name is left behind');
  ok(fs.readFileSync(upper, 'utf8') === 'MATRIX', 'same contents');
  const j = JSON.parse(fs.readFileSync(journal, 'utf8'));
  ok(j.done[0].caseOnly === true, 'journal marks it as a capitals-only change');
  // Copy and hard link modes leave it alone: it's already there.
  bothNames(upper, lower);
  res = (await F.run([{ source: lower, folder: ['Movies', 'The Matrix (1999)'], file: 'The Matrix (1999).mkv' }],
    { library: lib, mode: 'copy', allowed: new Set([lower]), journalPath: path.join(root, 'j2.json') })).results[0];
  eq(res.skipped, 'Already in your library', 'copy of a file onto itself is skipped');
  if (!caseBlind) fs.unlinkSync(lower);
  // Undo a capitals-only change.
  bothNames(upper, lower);
  const u = await F.undo(journal);
  ok(u.undone === 1, 'undo puts the old capitals back');
  eq(names(), ['the matrix (1999).mkv'], 'only the old spelling is left');

  // A link inside the library that points outside it: nothing is written through it, not even a folder.
  // (A junction on Windows, which needs no special rights.)
  const outside = path.join(root, 'Elsewhere');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(lib, 'TV Shows'), process.platform === 'win32' ? 'junction' : 'dir');
  const src = path.join(root, 'show.s01e01.mkv');
  fs.writeFileSync(src, 'EP');
  res = (await F.run([{ source: src, folder: ['TV Shows', 'Show', 'Season 01'], file: 'Show - S01E01.mkv' }],
    { library: lib, mode: 'move', allowed: new Set([src]), journalPath: path.join(root, 'j3.json') })).results[0];
  ok(!res.ok && /outside your library/.test(res.error || ''), 'a link out of the library is refused (' + (res.error || 'ok') + ')');
  ok(fs.existsSync(src), 'file stayed where it was');
  eq(fs.readdirSync(outside), [], 'no folders were made outside the library');
  // A real folder inside the library is fine (and its new folders are made).
  res = (await F.run([{ source: src, folder: ['Movies', 'Show', 'Season 01'], file: 'Show - S01E01.mkv' }],
    { library: lib, mode: 'move', allowed: new Set([src]), journalPath: path.join(root, 'j4.json') })).results[0];
  ok(res.ok && fs.existsSync(path.join(lib, 'Movies', 'Show', 'Season 01', 'Show - S01E01.mkv')), 'a new folder inside the library is made (' + (res.error || 'ok') + ')');

  fs.rmSync(root, { recursive: true, force: true });
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
