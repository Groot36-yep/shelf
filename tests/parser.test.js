// Run with: node tests/parser.test.js
const assert = require('assert');
const P = require('../app/js/parser.js');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; }
  catch (e) { fail++; console.log('FAIL', name, '\n  ', e.message); }
}
function parses(file, expect) {
  check(file, () => {
    const r = P.parseFilename(file);
    for (const k of Object.keys(expect)) {
      assert.deepStrictEqual(r[k], expect[k], `${k}: got ${JSON.stringify(r[k])}, want ${JSON.stringify(expect[k])}`);
    }
  });
}

// Movies
parses('charade.1963.1080p.bluray.x264-GRP.mkv', { kind: 'movie', title: 'Charade', year: 1963, resolution: '1080p', ext: 'mkv' });
parses('Night.of.the.Living.Dead.1968.REMASTERED.720p.mp4', { kind: 'movie', title: 'Night of the Living Dead', year: 1968, resolution: '720p' });
parses('nosferatu_restored.avi', { kind: 'movie', title: 'Nosferatu', year: null });
parses('His Girl Friday 1940 DVDRip.m4v', { kind: 'movie', title: 'His Girl Friday', year: 1940 });
parses('Night_of_the_Living_Dead.HD.mov', { kind: 'movie', title: 'Night of the Living Dead', year: null, ext: 'mov' });
parses('2001.A.Space.Odyssey.1968.2160p.UHD.mkv', { kind: 'movie', title: '2001 A Space Odyssey', year: 1968, resolution: '2160p' });
parses('1917 (2019).mkv', { kind: 'movie', title: '1917', year: 2019 });
parses('Blade Runner 2049 (2017) [1080p].mkv', { kind: 'movie', title: 'Blade Runner 2049', year: 2017 });
parses('Spider-Man.Into.the.Spider-Verse.2018.WEB-DL.mkv', { kind: 'movie', title: 'Spider-Man Into the Spider-Verse', year: 2018 });
parses('[YTS] The Matrix (1999) [720p].mp4', { kind: 'movie', title: 'The Matrix', year: 1999 });
parses('Metropolis.mkv', { kind: 'movie', title: 'Metropolis', year: null });

// TV
parses('bonanza.s01e01.a.rose.for.lotta.mkv', { kind: 'episode', title: 'Bonanza', season: 1, episode: 1, episodeTitle: 'A Rose for Lotta' });
parses('The.Office.US.S02E03.720p.HDTV.x264.mkv', { kind: 'episode', title: 'The Office', country: 'US', season: 2, episode: 3, episodeTitle: '', resolution: '720p', source: 'HDTV' });
parses('Doctor Who (2005) - 1x01 - Rose.avi', { kind: 'episode', title: 'Doctor Who', year: 2005, season: 1, episode: 1, episodeTitle: 'Rose' });
parses('Show Name Season 2 Episode 10.mp4', { kind: 'episode', title: 'Show Name', season: 2, episode: 10 });
parses('Breaking Bad - S05E14 - Ozymandias.mkv', { kind: 'episode', title: 'Breaking Bad', season: 5, episode: 14, episodeTitle: 'Ozymandias' });

// TV: harder cases
parses('This.Is.Us.S01E01.1080p.WEB-DL.mkv', { title: 'This Is Us', country: null, source: 'WEB-DL', resolution: '1080p' });
parses('Shameless (UK) - 1x01.mkv', { title: 'Shameless', country: 'GB', season: 1, episode: 1 });
parses('The.Dark.Web.S01E01.mkv', { title: 'The Dark Web', source: null });
parses('Breaking.Bad.Season.1.Episode.2.mkv', { kind: 'episode', title: 'Breaking Bad', season: 1, episode: 2 });
parses('Toy.Story.2.1999.1080p.DDP5.1.mkv', { kind: 'movie', title: 'Toy Story 2', year: 1999, resolution: '1080p' });
parses('Dune.Part.2.2024.2160p.WEB-DL.mkv', { kind: 'movie', title: 'Dune Part 2', year: 2024, resolution: '2160p', source: 'WEB-DL' });
parses('Spider-Man.mkv', { kind: 'movie', title: 'Spider-Man', year: null });
parses('X-Men.mkv', { kind: 'movie', title: 'X-Men', year: null });
parses('Wall-E.mkv', { kind: 'movie', title: 'Wall-E', year: null });
parses('Show.S01E01.Kick-Ass.mkv', { kind: 'episode', title: 'Show', season: 1, episode: 1, episodeTitle: 'Kick-Ass' });
parses('Show.S01E01.1080p.WEB-DL.H.264-NTb.mkv', { kind: 'episode', title: 'Show', season: 1, episode: 1, episodeTitle: '', resolution: '1080p', source: 'WEB-DL' });
parses('show.s01e01e02.1080p.bluray.x264.mkv', { episode: 1, episodeEnd: 2, source: 'BluRay' });
parses('Show.S03E09-E10.mkv', { episode: 9, episodeEnd: 10 });
parses('The.Daily.Show.2024.01.15.Guest.Night.720p.WEB.h264.mkv', { kind: 'episode', title: 'The Daily Show', airdate: '2024-01-15', episodeTitle: 'Guest Night', source: 'WEB' });
function inFolder(file, folders, expect) {
  check(folders.join('/') + '/' + file, () => {
    const r = P.parsePath(file, folders);
    for (const k of Object.keys(expect)) assert.deepStrictEqual(r[k], expect[k], `${k}: got ${JSON.stringify(r[k])}`);
  });
}
inFolder('E01.mkv', ['Breaking Bad (2008)', 'Season 1'], { kind: 'episode', title: 'Breaking Bad', year: 2008, season: 1, episode: 1 });
inFolder('01 - Pilot.mkv', ['TV', 'Breaking Bad', 'Season 01'], { title: 'Breaking Bad', season: 1, episode: 1, episodeTitle: 'Pilot' });
inFolder('Episode 5.mkv', ['The Office (US)', 'Season 2'], { title: 'The Office', country: 'US', season: 2, episode: 5 });
inFolder('S01E01.mkv', ['Ghosts (2021)'], { title: 'Ghosts', year: 2021 });
inFolder('ep03.mkv', ['Lost', 'Specials'], { title: 'Lost', season: 0, episode: 3 });
inFolder('The.Office.S02E01.mkv', ['The.Office.US.S02.1080p.WEB-DL'], { title: 'The Office', country: 'US' });
inFolder('charade.1963.mkv', ['Movies'], { kind: 'movie', title: 'Charade' });
// Ids in the name: which show or movie it is, without a search.
inFolder('Lost - S01E02 - Pilot (2).mkv', ['TV Shows', 'Lost (2004) {tvdb-73739}', 'Season 01'], { title: 'Lost', ids: { tmdb: null, tvdb: 73739, year: 2004 } });
inFolder('E05.mkv', ['Lost {tmdb-4607}', 'Specials'], { kind: 'episode', title: 'Lost', ids: { tmdb: 4607, tvdb: null, year: null } });
inFolder('The Matrix (1999) {tmdb-603}.mkv', ['Movies', 'Whatever'], { kind: 'movie', title: 'The Matrix', ids: { tmdb: 603, tvdb: null, year: 1999 } });
inFolder('The.Matrix.1999.mkv', ['The Matrix (1999) {TMDB-603}'], { ids: { tmdb: 603, tvdb: null, year: 1999 } });
inFolder('Lost.S01E01.mkv', ['Shows {tmdb-1}', 'Lost', 'Season 1'], { ids: undefined }); // only the show's own folder counts
inFolder('notes {tmdb-5}.txt', ['X'], { ids: undefined });

// Quality / source
parses('Web.2013.1080p.WEBRip.mkv', { title: 'Web', year: 2013, source: 'WEBRip' });
parses('Cam.2018.1080p.NF.WEB-DL.mkv', { title: 'Cam', source: 'WEB-DL' });
parses('Movie.Title.2019.2160p.UHD.BluRay.REMUX.HDR.HEVC.mkv', { title: 'Movie Title', source: 'Remux', hdr: 'HDR', resolution: '2160p' });
parses('Dune.Part.Two.2024.2160p.WEB-DL.DV.mkv', { source: 'WEB-DL', hdr: 'DV' });
parses('His Girl Friday 1940 DVDRip.m4v', { source: 'DVD' });
check('quality label', () => assert.strictEqual(P.qualityLabel(P.parseFilename('charade.1963.1080p.bluray.x264-GRP.mkv')), '1080p BluRay'));

// Subtitles
parses('bonanza.s01e01.a.rose.for.lotta.en.srt', { kind: 'episode', isSubtitle: true, lang: 'en', title: 'Bonanza', episodeTitle: 'A Rose for Lotta' });
parses('Charade.1963.eng.forced.srt', { kind: 'movie', isSubtitle: true, lang: 'en', subFlags: ['forced'], title: 'Charade', year: 1963 });

// Ranking
check('rank prefers exact title + year', () => {
  const parsed = P.parseFilename('nosferatu.1922.mkv');
  const r = P.rankCandidates(parsed, [
    { title: 'Nosferatu', year: 2024, popularity: 80 },
    { title: 'Nosferatu', year: 1922, popularity: 20 },
    { title: 'Nosferatu the Vampyre', year: 1979, popularity: 15 }
  ]);
  assert.strictEqual(r[0].year, 1922);
  assert.ok(r[0].score >= 90, 'score ' + r[0].score);
  assert.strictEqual(r.ambiguous, false);
});
check('rank flags same-title remakes without a year', () => {
  const parsed = P.parseFilename('nosferatu_restored.avi');
  const r = P.rankCandidates(parsed, [
    { title: 'Nosferatu', year: 2024, popularity: 80 },
    { title: 'Nosferatu', year: 1922, popularity: 70 }
  ]);
  assert.strictEqual(r.ambiguous, true);
});

check('TV: far better-known show wins over an obscure namesake', () => {
  const r = P.rankCandidates(P.parseFilename('bonanza.s01e01.mkv'), [
    { type: 'episode', title: 'Bonanza', year: 1959, weight: 90, popularity: 100 },
    { type: 'episode', title: 'Bonanza', year: 2020, weight: 6, popularity: 16 }
  ]);
  assert.strictEqual(r[0].year, 1959); assert.strictEqual(r.ambiguous, false);
});
check('TV: close namesakes still ask', () => {
  const r = P.rankCandidates(P.parseFilename('the.office.s01e01.mkv'), [
    { type: 'episode', title: 'The Office', year: 2005, weight: 99, country: 'US' },
    { type: 'episode', title: 'The Office', year: 2001, weight: 95, country: 'GB' }
  ]);
  assert.strictEqual(r.ambiguous, true);
});
check('TV: country picks the right twin', () => {
  const r = P.rankCandidates(P.parseFilename('The.Office.UK.S01E01.mkv'), [
    { type: 'episode', title: 'The Office', year: 2005, weight: 99, country: 'US' },
    { type: 'episode', title: 'The Office', year: 2001, weight: 95, country: 'GB' }
  ]);
  assert.strictEqual(r[0].year, 2001); assert.strictEqual(r.ambiguous, false);
});

// Two-part cartoons (real TVmaze listings in tests/fixtures/cartoons.json)
const F = require('./fixtures/cartoons.json');
const L = (k) => F[k].map(([season, number, name, aired, runtime]) => ({ season, number, name, aired, runtime }));
const SB = L('spongebob'), FOP = L('fop');
function resolves(file, list, ctx, want) {
  check('resolve ' + file, () => {
    const r = P.resolveEpisode(P.parseFilename(file), list, ctx);
    const got = r && ('S' + r.season + 'E' + r.number + (r.end ? '-E' + r.end : '') + (r.sure ? '' : ' ?'));
    assert.strictEqual(got, want, file + ' → ' + JSON.stringify(r));
  });
}
resolves('SpongeBob.SquarePants.S01E02.Bubblestand.Ripped.Pants.1080p.WEB-DL.mkv', SB, {}, 'S1E4-E5');
resolves('SpongeBob SquarePants - S01E01 - Help Wanted - Reef Blower - Tea at the Treedome.mkv', SB, {}, 'S1E1-E3');
resolves('SpongeBob.S01E06.Jellyfishing.mkv', SB, {}, 'S1E6');
// Names from a real Amazon rip: a run of three, and a one-word title beside the one it aired with.
resolves('SpongeBob SquarePants S01E01-E02-E03 Help Wanted - Reef Blower-Tea The Threedome.mkv', SB, {}, 'S1E1-E3');
resolves('SpongeBob SquarePants S01E30E31 Sleepy Time - Suds.mkv', SB, { file: { minutes: 23 } }, 'S1E30-E31');
check('a short one-word title only counts next to another one', () => {
  assert.strictEqual(P.matchByTitle('Suds', SB, 1).entries[0].name, 'Suds'); // the whole title
  assert.strictEqual(P.matchByTitle('Sleepy Time and some suds', SB, 1).entries.length, 2);
  assert.strictEqual(P.matchByTitle('Pizza Delivery and some suds', SB, 1).entries.length, 1);
});
resolves('SpongeBob.S01E20.Hooky.Mermaid.Man.and.Barnacle.Boy.II.mkv', SB, {}, 'S1E40-E41');
resolves('SpongeBob.S01E12.Mermaid.Man.and.Barnacle.Boy.mkv', SB, {}, 'S1E12');
resolves('SpongeBob.S01E02.mkv', SB, { mode: 'halfhours', sure: true }, 'S1E4-E5');
resolves('SpongeBob.S02E09.mkv', SB, { mode: 'halfhours', sure: true }, 'S2E17-E18');
resolves('SpongeBob.S02E10.mkv', SB, { mode: 'halfhours', sure: true }, 'S2E19-E20'); // 4 cartoons aired that day: 2 half-hours
resolves('SpongeBob.S01E02.mkv', SB, { mode: 'segments', sure: false }, 'S1E2 ?');
resolves('SpongeBob.S01E02.mkv', SB, { mode: 'segments', sure: true }, 'S1E2');
resolves('The.Fairly.OddParents.S01E01.The.Big.Problem.Power.Mad.DVDRip.mkv', FOP, {}, 'S1E1-E2');
resolves('Fairly OddParents - 1x05 - Father Time - Apartnership.avi', FOP, {}, 'S1E7-E8');
resolves('Fairly OddParents S01E07 Christmas Everyday.mkv', FOP, {}, 'S1E13');
resolves('Fairly OddParents S02E01 Hex Games.mkv', FOP, { mode: 'halfhours', sure: true }, 'S2E1-E2');
check('daily show by date resolves', () => {
  const r = P.resolveEpisode(P.parseFilename('The.Daily.Show.2024.01.15.Guest.Night.mkv'), [{ season: 29, number: 6, name: 'Guest Night', aired: '2024-01-15' }], {});
  assert.strictEqual(r.season + 'x' + r.number, '29x6');
});
check('numbering: a full season of half-hour files', () => {
  const files = Array.from({ length: 20 }, (_, i) => P.parseFilename('SpongeBob.S01E' + String(i + 1).padStart(2, '0') + '.mkv'));
  assert.deepStrictEqual(P.detectNumbering(files, SB, 1), { mode: 'halfhours', sure: true, segmented: true });
  const all = Array.from({ length: 41 }, (_, i) => P.parseFilename('SpongeBob.S01E' + String(i + 1).padStart(2, '0') + '.mkv'));
  assert.strictEqual(P.detectNumbering(all, SB, 1).mode, 'segments');
  assert.strictEqual(P.detectNumbering(files.slice(0, 3), SB, 1).sure, false);
  const normal = [{ season: 1, number: 1, name: 'A', aired: '2020-01-01', runtime: 45 }, { season: 1, number: 2, name: 'B', aired: '2020-01-08', runtime: 45 }, { season: 1, number: 3, name: 'C', aired: '2020-01-15', runtime: 45 }, { season: 1, number: 4, name: 'D', aired: '2020-01-22', runtime: 45 }];
  assert.deepStrictEqual(P.detectNumbering(files.slice(0, 2), normal, 1), { mode: 'segments', sure: true, segmented: false });
});

// Title cards: real OCR readings of SpongeBob title cards (tests/fixtures/spongebob-cards-ocr.json)
const OCR = require('./fixtures/spongebob-cards-ocr.json').cards;
check('title cards: right or not sure, never wrong', () => {
  let right = 0;
  for (const [title, texts] of Object.entries(OCR)) {
    const want = SB.find((e) => e.name === title);
    const season = SB.filter((e) => e.season === want.season);
    const m = P.matchCardText(texts, season, season.filter((e) => Math.abs(e.number - want.number) <= 6));
    if (m) { assert.strictEqual(m.entry.name, title, 'read ' + JSON.stringify(texts) + ' as ' + m.entry.name); right++; }
  }
  assert.ok(right >= 12, 'identified ' + right + ' of 16');
  assert.strictEqual(P.matchCardText(['00:01:09.000 828 -n. Bo# RR PEE 8'], SB), null, 'noise is not a title');
});
function withFile(file, f, want) {
  check('resolve ' + file + ' ' + JSON.stringify(Object.keys(f)), () => {
    const r = P.resolveEpisode(P.parseFilename(file), SB, { segmented: true, file: f });
    assert.strictEqual(r && ('S' + r.season + 'E' + r.number + (r.end ? '-E' + r.end : '') + (r.sure ? '' : ' ?')), want, JSON.stringify(r));
  });
}
const cards = (...names) => names.map((n, i) => ({ part: i, texts: OCR[n] }));
withFile('SpongeBob.S01E02.mkv', { minutes: 22 }, 'S1E4-E5');
withFile('SpongeBob.S01E02.mkv', { minutes: 11 }, 'S1E2');
withFile('SpongeBob.S01E02.mkv', { minutes: 44 }, 'S1E4-E7');
withFile('SpongeBob.S01E09.mkv', { minutes: 22, parts: 2, cards: cards('Jellyfishing', 'Plankton!') }, 'S1E6-E7');
withFile('SpongeBob.S01E01.mkv', { minutes: 22, parts: 2, cards: cards('Help Wanted', 'Tea at the Treedome') }, 'S1E1-E3');
// Second card unreadable: only the first one read, nothing further in → one episode, but Shelf asks.
// One card read in a 22-minute video of 11-minute cartoons: there's a second one in there (what aired with it), to check.
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: cards('Jellyfishing', 'Hall Monitor') }, 'S1E6-E7 ?');
withFile('SpongeBob.S01E07.mkv', { minutes: 22, parts: 2, cards: cards('Pickles', 'Hall Monitor') }, 'S1E12-E13 ?');
// Only the second card read: a cartoon starts mid-way, so there's one before it (what aired with it).
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: [{ part: 0, texts: ['x7 Q# ]'] }, { part: 1, texts: OCR['Plankton!'] }] }, 'S1E6-E7');
// Second card unreadable, but Shelf saw a cartoon start further in (black → card → black): two cartoons.
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: [{ part: 0, texts: OCR['Jellyfishing'] }, { part: 1, texts: ['x7 Q# ]'] }, { part: 1, t: 700, texts: [], boundary: true }] }, 'S1E6-E7');
check('a long special read from its one title card is one episode, for sure', () => {
  const list = [{ season: 7, number: 31, name: "The Play's the Thing", runtime: 11 }, { season: 7, number: 32, name: "SpongeBob's Last Stand", runtime: 22 }, { season: 7, number: 33, name: 'Enchanted Tiki Dreams', runtime: 11 }];
  const f = { minutes: 23.8, parts: 2, cards: [{ part: 0, t: 53, texts: ["~ os Gt aN ShONGERDE'S sTanD", 'a 3 (\\ CBOE LAST BL'] }, { part: 1, t: 800, texts: ['=n Ne PE BY Fy'] }] };
  const r = P.resolveEpisode(P.parseFilename('SpongeBob_SquarePants_S07E11_720p.mkv'), list, { segmented: true, file: f });
  assert.strictEqual(r.number + (r.end ? '-' + r.end : '') + (r.sure ? '' : '?'), '32');
  // The episode list wrongly says it's 11 minutes: the video looks long enough for two, so Shelf guesses the other one
  // (what aired with it) and asks. (Real lists give it 22 or 30; a missed second card is far more common.)
  list[1].runtime = 11;
  const r2 = P.resolveEpisode(P.parseFilename('SpongeBob_SquarePants_S07E11_720p.mkv'), list, { segmented: true, file: f });
  assert.strictEqual(r2.number + (r2.end ? '-' + r2.end : '') + (r2.sure ? '' : '?'), '31-32?');
  assert.match(r2.note, /long enough for 2 episodes/);
});
check('a name that says two cartoons ("E01aE01b") is never taken for one long episode', () => {
  const list = [{ season: 3, number: 1, name: 'The Algae’s Always Greener', runtime: 11 }, { season: 3, number: 2, name: 'SpongeGuard on Duty', runtime: 11 }, { season: 3, number: 3, name: 'Club SpongeBob', runtime: 11 }];
  const f = { minutes: 22, parts: 2, cards: [{ part: 0, t: 40, texts: ['The Algae’s Always Greener'] }, { part: 1, t: 700, texts: ['=n Ne PE BY Fy'] }] };
  const r = P.resolveEpisode(P.parseFilename('SpongeBob_SquarePants_S03E01aE01b_The_Algaes_Always_Greener___Sponge_Guard_on_Duty.mkv'), list, { segmented: true, mode: 'halfhours', file: f });
  assert.ok(!/one long episode/.test(r.note || ''), r.note);
  assert.strictEqual(r.number + '-' + r.end, '1-2');
});
withFile('SpongeBob.S01E05.mkv', { minutes: 22, parts: 2, cards: cards('Pizza Delivery', 'Pickles') }, 'S1E10 ?');
// A name that counts cartoons ("S01E04E05", "S01E04 Bubblestand") is read that way in a half-hour video: E04 isn't
// "the 4th half-hour" (E08–E09). Its one readable card agrees, so there's nothing to ask.
withFile('SpongeBob SquarePants S01E04E05 Bubblestand - Ripped Pants.mkv', { minutes: 24, parts: 2, cards: [{ part: 0, texts: ['x7 Q# ]'] }, { part: 1, texts: ['Ripped Pants'] }] }, 'S1E4-E5');
withFile('SpongeBob SquarePants S01E04E05 Bubblestand - Ripped Pants.mkv', { minutes: 24, parts: 2, cards: [{ part: 0, texts: ['Ripped Pants'] }] }, 'S1E4-E5');
withFile('SpongeBob SquarePants S01E04 Bubblestand.mkv', { minutes: 24, parts: 2, cards: [{ part: 0, texts: ['x7 Q# ]'] }, { part: 1, texts: ['Ripped Pants'] }] }, 'S1E4-E5');
withFile('SpongeBob SquarePants S01E04E05.mkv', { minutes: 24 }, 'S1E4-E5');
check('a name with titles that fit its numbers isn’t overruled by a rough reading (real season 1 files)', () => {
  // Read in a 20-file run: the bubbly "Suds" card as "Scaredy Pants" (0.67), and garbled credits as season 11's "The String" (0.86).
  const M = require('./fixtures/sb-s01-misreads.json'), list = SB.concat([{ season: 11, number: 53, name: 'The String', runtime: 11 }]);
  for (const [name, f] of Object.entries(M)) {
    const r = P.resolveEpisode(P.parseFilename(name), list, { mode: 'segments', sure: true, segmented: true, show: 'SpongeBob SquarePants', file: { minutes: f.minutes, parts: 2, cards: f.cards } });
    const want = name.match(/E(\d+)/g).map((x) => +x.slice(1));
    assert.ok(r && r.sure && r.number === want[0] && r.end === want[1], name + ' → ' + JSON.stringify(r && [r.number, r.end, r.sure, r.note]));
  }
  // A clear reading of another episode still counts: asked, not ignored.
  const clear = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S01E30E31 Sleepy Time - Suds.mkv'), SB, { segmented: true, file: { minutes: 24, parts: 2, cards: [{ part: 0, t: 52, texts: ['SlEcPy TiME'] }, { part: 1, t: 725, texts: ['Scaredy Pants'] }] } });
  assert.strictEqual(clear.sure, false);
});
check('a cartoon known by listening has its title card where Shelf looked, not where the word was heard', () => {
  // From a real file: the "Suds" card (bubble lettering) couldn't be read at 12:04; "suds" was heard at 14:22.
  const f = { minutes: 24.4, parts: 2, cards: [{ part: 0, t: 52, texts: ['SlEcPy TiME'] }, { part: 1, t: 725, texts: ['la) LAD d 2 1'] }, { part: 1, t: 724, texts: ['la) LAD d'] }, { part: 1, t: 744, texts: ['NN. & 1%)'] },
    { part: 1, t: 862, texts: [], heard: { key: '1x31', score: 12, margin: 4 } }] };
  const r = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S01E30E31 Sleepy Time - Suds.mkv'), SB, { segmented: true, file: f });
  assert.deepStrictEqual(r.entries.map((e) => e.name + '@' + e.card), ['Sleepy Time@52', 'Suds@724']);
  assert.strictEqual(P.cardSpot([{ part: 1, t: 700, texts: [], boundary: true }, { part: 1, t: 690, texts: ['x'] }], 1), 700);
});
// From a real file: listening to the theme song "heard" another episode (season 5's, or "Plankton!" next door). The name
// and the Ripped Pants card agree, so the hearing doesn't count (it once split the file in two).
withFile('SpongeBob SquarePants S01E04E05 Bubblestand - Ripped Pants.mkv', { minutes: 23.8, parts: 2, cards: [{ part: 0, t: 52, texts: ['SPARSE'] }, { part: 1, t: 720, texts: ["R'PPsD Pants"] }, { part: 0, t: 18, texts: [], heard: { key: '5x37', score: 14, margin: 3 } }] }, 'S1E4-E5');
withFile('SpongeBob SquarePants S01E04E05 Bubblestand - Ripped Pants.mkv', { minutes: 23.8, parts: 2, cards: [{ part: 1, t: 720, texts: ["R'PPsD Pants"] }, { part: 0, t: 3, texts: [], heard: { key: '1x7', score: 14, margin: 3 } }] }, 'S1E4-E5');
// Numbered by half-hour, and the card says otherwise: asked, in a few words.
check('a card that disagrees with the name says so briefly', () => {
  const r = P.resolveEpisode(P.parseFilename('SpongeBob.S01E04.mkv'), SB, { segmented: true, file: { minutes: 24, parts: 2, cards: [{ part: 1, texts: ['Ripped Pants'] }] } });
  assert.strictEqual(r.sure, false);
  assert.strictEqual(r.note, 'Title card: “Ripped Pants”, but the file’s name points to S01E08–E09.');
});
// Title cards you mark yourself (when Shelf couldn't read them) count, and beat what Shelf read.
const mark = (name, part, t) => { const e = SB.find((x) => x.name === name); return { part, t, texts: [], mark: { season: e.season, number: e.number } }; };
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: [{ part: 0, t: 53, texts: OCR['Jellyfishing'] }, { part: 1, t: 700, texts: ['x7 Q# ]'] }, mark('Plankton!', 1, 712)] }, 'S1E6-E7');
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: [mark('Jellyfishing', 0, 53), mark('Plankton!', 1, 712)] }, 'S1E6-E7');
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: [{ part: 0, t: 53, texts: OCR['Hall Monitor'] }, mark('Jellyfishing', 0, 53), mark('Plankton!', 1, 712)] }, 'S1E6-E7');
// A mark just before the middle doesn't push out the first card; a wrong reading near a mark gives way.
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: [{ part: 0, t: 53, texts: OCR['Jellyfishing'] }, mark('Plankton!', 0, 650)] }, 'S1E6-E7');
withFile('SpongeBob.S01E03.mkv', { minutes: 22, parts: 2, cards: [{ part: 0, t: 53, texts: OCR['Jellyfishing'] }, { part: 1, t: 700, texts: OCR['Hall Monitor'] }, mark('Plankton!', 0, 650)] }, 'S1E6-E7');
check('marked cards for episodes apart → split them, in the order marked', () => {
  const r = P.resolveEpisode(P.parseFilename('SpongeBob.S01E03.mkv'), SB, { segmented: true, file: { minutes: 22, parts: 2, cards: [mark('Hall Monitor', 1, 700), { part: 0, t: 53, texts: OCR['Jellyfishing'] }] } });
  assert.ok(r.needsSplit, JSON.stringify(r));
  assert.deepStrictEqual(r.entries.map((e) => e.name + '@' + e.card), ['Jellyfishing@53', 'Hall Monitor@700']);
});

check('a noisy reading near the file is not a title just because a few letters line up', () => {
  const L = require('./fixtures/sb-titles-s3-s7.json').map(([season, number, name]) => ({ season, number, name }));
  const near = L.filter((e) => e.season === 3 && Math.abs(e.number - 8) <= 6);
  assert.strictEqual(P.matchCardText(['ae So ZENON ~¥) 0) TC — ar— £5 ?'], L, near), null); // not "As Seen on TV"
});
check('half-hours split in a/b parts are episodes: S03E01aE01b, S03E03bE03a, S01E05a', () => {
  const a = P.parseFilename('SpongeBob_SquarePants_S03E01aE01b_The_Algaes_Always_Greener___Sponge_Guard_on_Duty.mkv');
  assert.deepStrictEqual([a.kind, a.title, a.season, a.episode, a.episodeEnd || null, a.episodeTitle], ['episode', 'SpongeBob SquarePants', 3, 1, null, 'The Algaes Always Greener Sponge Guard on Duty']);
  const b = P.parseFilename('SpongeBob_SquarePants_S03E03bE03a_Just_One_Bite___The_Bully_720p_n.mkv');
  assert.deepStrictEqual([b.kind, b.season, b.episode, b.episodeTitle, b.resolution], ['episode', 3, 3, 'Just One Bite The Bully', '720p']);
  const c = P.parseFilename('Show.S01E05a.mkv');
  assert.deepStrictEqual([c.kind, c.season, c.episode], ['episode', 1, 5]);
  assert.strictEqual(P.parseFilename('Show.S01E05E06.mkv').episodeEnd, 6);
});
// Naming
check('movie name', () => {
  const p = P.parseFilename('charade.1963.1080p.mkv');
  const n = P.plexName(p, { type: 'movie', title: 'Charade', year: 1963, id: 4808 }, {});
  assert.deepStrictEqual(n, { folder: ['Movies', 'Charade (1963)'], file: 'Charade (1963).mkv' });
  const n2 = P.plexName(p, { type: 'movie', title: 'Charade', year: 1963, id: 4808 }, { movieIds: true });
  assert.strictEqual(n2.file, 'Charade (1963) {tmdb-4808}.mkv');
});
check('colon titles', () => {
  const p = P.parseFilename('star.wars.1977.mkv');
  const n = P.plexName(p, { type: 'movie', title: 'Star Wars: A New Hope', year: 1977 }, {});
  assert.strictEqual(n.file, 'Star Wars - A New Hope (1977).mkv');
});
check('quality in names', () => {
  const p = P.parseFilename('charade.1963.1080p.bluray.mkv');
  const n = P.plexName(p, { type: 'movie', title: 'Charade', year: 1963 }, { quality: '1080p BluRay' });
  assert.deepStrictEqual(n, { folder: ['Movies', 'Charade (1963)'], file: 'Charade (1963) - 1080p BluRay.mkv' });
  const e = P.plexName(P.parseFilename('x.s01e01e02.en.srt'), { type: 'episode', show: 'Lost', season: 1, episode: 1, episodeEnd: 2, episodeTitle: 'Pilot' }, { quality: '720p BluRay' });
  assert.strictEqual(e.file, 'Lost - S01E01-E02 - Pilot [720p BluRay].en.srt');
  const id = P.plexName(P.parseFilename('x.s01e01.mkv'), { type: 'episode', show: 'SpongeBob SquarePants', season: 1, episode: 1, idTag: 'tmdb-387' }, {});
  assert.deepStrictEqual(id.folder, ['TV Shows', 'SpongeBob SquarePants {tmdb-387}', 'Season 01']);
  assert.strictEqual(id.file, 'SpongeBob SquarePants - S01E01.mkv');
  const evil = P.plexName(P.parseFilename('x.s01e01.mkv'), { type: 'episode', show: 'X', season: 1, episode: 1, idTag: 'tmdb-1}/../x' }, {});
  assert.deepStrictEqual(evil.folder, ['TV Shows', 'X', 'Season 01']);
  const bad = P.plexName(p, { type: 'movie', title: 'Charade', year: 1963 }, { quality: '../x/{y}' });
  assert.ok(!/[\\/{}]/.test(bad.file), bad.file);
  assert.deepStrictEqual(P.plexName(P.parseFilename('a.s00e01.mkv'), { type: 'episode', show: 'Lost', season: 0, episode: 1 }, {}).folder, ['TV Shows', 'Lost', 'Specials']);
});
check('episode + subtitle name', () => {
  const p = P.parseFilename('bonanza.s01e01.a.rose.for.lotta.en.srt');
  const n = P.plexName(p, { type: 'episode', show: 'Bonanza', showYear: 1959, season: 1, episode: 1, episodeTitle: 'A Rose for Lotta' }, {});
  assert.deepStrictEqual(n, { folder: ['TV Shows', 'Bonanza', 'Season 01'], file: 'Bonanza - S01E01 - A Rose for Lotta.en.srt' });
});
check('safeName neutralizes Windows reserved device names including dotted and space-padded stems', () => {
  assert.strictEqual(P.safeName('CON'), '_CON');
  assert.strictEqual(P.safeName('CON.en'), '_CON.en');
  assert.strictEqual(P.safeName('CON .en'), '_CON .en');
  assert.strictEqual(P.safeName('NUL.1'), '_NUL.1');
  assert.strictEqual(P.safeName('COM¹.txt'), '_COM¹.txt');
  assert.strictEqual(P.safeName('Control'), 'Control');
});
check('Convert Videos trailing encoder tags like (HEVC) or (H.264 720p) still strip trailing -ReleaseGroup', () => {
  const a = P.parseFilename('SpongeBob SquarePants (1999) - S00E04 - Ugh [WEBDL-1080p][EAC3 2.0][h264]-RCVR (HEVC).mkv');
  assert.strictEqual(a.episodeTitle, 'Ugh');
  const b = P.parseFilename('SpongeBob SquarePants (1999) - S00E02 - Party Pooper Pants [WEBDL-1080p][AAC 2.0][x264]-AndreMor (HEVC).mkv');
  assert.strictEqual(b.episodeTitle, 'Party Pooper Pants');
  const c = P.parseFilename('Show - S01E03 - Pilot [1080p]-GRP (H.264 720p).mp4');
  assert.strictEqual(c.episodeTitle, 'Pilot');
});
check('2-3 character episode titles ("13", "Ugh", "Fly") match standalone tokens without substring false positives', () => {
  const eps = [
    { season: 1, number: 13, name: '13' },
    { season: 1, number: 14, name: 'Fright Night' },
    { season: 3, number: 10, name: 'Fly' },
    { season: 3, number: 36, name: 'Ugh' }
  ];
  assert.strictEqual(P.matchCardText(['13', '13'], eps).entry.name, '13');
  assert.strictEqual(P.matchCardText(['13'], eps).entry.name, '13');
  assert.strictEqual(P.matchCardText(['Ugh'], eps).entry.name, 'Ugh');
  assert.strictEqual(P.matchCardText(['Fly'], eps).entry.name, 'Fly');
  // Never match as substring inside longer words or numbers or noisy lines
  assert.strictEqual(P.matchCardText(['Episode 130 Preview'], eps), null);
  assert.strictEqual(P.matchCardText(['Laugh out loud'], eps), null);
  assert.strictEqual(P.matchCardText(['Butterfly garden'], eps), null);
});
check('OCR-joined adjacent title words ("GARAGESALE", "BITTERREUNIONS") still match', () => {
  const eps = [
    { season: 1, number: 4, name: 'Attack of the Killer Garage Sale' },
    { season: 1, number: 7, name: 'Bitter Reunions' },
    { season: 1, number: 8, name: 'Prisoners of Love' }
  ];
  assert.strictEqual(P.matchCardText(['ATTACK KILLER GARAGESALE'], eps).entry.name, 'Attack of the Killer Garage Sale');
  assert.strictEqual(P.matchCardText(['BITTERREUNIONS'], eps).entry.name, 'Bitter Reunions');
});
check('S00 (Specials) files do not constrain card or heard matches to Season 0/1 extras', () => {
  const list = [
    { season: 0, number: 4, name: 'Behind the Scenes Extra', runtime: 5 },
    { season: 5, number: 1, name: 'Friend or Foe', runtime: 22 }
  ];
  const parsed = P.parseFilename('SpongeBob SquarePants (1999) - S00E08 - Friend or Foe [WEBDL-1080p]-AndreMor (HEVC).mkv');
  const r = P.resolveEpisode(parsed, list, { show: 'SpongeBob SquarePants', file: { minutes: 22, parts: 1, cards: [{ part: 0, t: 155, texts: ['Friend or Foe'] }] } });
  assert.strictEqual(r.season, 5);
  assert.strictEqual(r.number, 1);
  assert.strictEqual(r.how, 'card');
  // Heard match for a Season 5 special inside an S00 file also resolves cleanly instead of being dropped by Season 0/1 filter.
  const r2 = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants (1999) - S00E08.mkv'), list, {
    show: 'SpongeBob SquarePants',
    file: { minutes: 22, parts: 1, cards: [{ part: 0, t: 30, texts: [], heard: { key: '5x1', score: 15, margin: 4 } }] }
  });
  assert.strictEqual(r2.season, 5);
  assert.strictEqual(r2.number, 1);
  assert.strictEqual(r2.how, 'heard');
});
check('boundarySpot returns only verified boundaries and unplaced marks heard episodes without one', () => {
  const cards = [
    { part: 0, t: 45, texts: ['Sleepy Time'] },
    { part: 1, t: 678, texts: ['random noise'] },
    { part: 1, t: 862, texts: [], heard: { key: '1x31', score: 15, margin: 4 } }
  ];
  assert.strictEqual(P.boundarySpot(cards, 1), null, 'random non-boundary OCR frame is not a verified boundary');
  const rUnplaced = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S01E30E31.mkv'), SB, { segmented: true, file: { minutes: 24, parts: 2, cards } });
  assert.strictEqual(rUnplaced.entries[1].unplaced, true, 'heard part 1 without boundary is marked unplaced');

  const withBnd = cards.concat([{ part: 1, t: 698.5, start: 697.5, texts: ['written by'], boundary: true }]);
  assert.deepStrictEqual(P.boundarySpot(withBnd, 1), { t: 698.5, start: 697.5 });
  const rPlaced = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S01E30E31.mkv'), SB, { segmented: true, file: { minutes: 24, parts: 2, cards: withBnd } });
  assert.strictEqual(rPlaced.entries[1].card, 698.5);
  assert.strictEqual(rPlaced.entries[1].unplaced, undefined, 'verified boundary clears unplaced');
});
check('single noisy symbol reading ("¥. 2 La gone") does not false-match 4-letter 1-word title "Gone"', () => {
  const eps = [{ season: 6, number: 3, name: 'Gone' }, { season: 5, number: 14, name: 'Night Light' }];
  assert.strictEqual(P.matchCardText(['J i [1] Wi', '¥. 2 La gone'], eps), null, 'symbol-heavy 1-off reading must not match 4-letter 1-word title');
  assert.strictEqual(P.matchCardText(['GONE'], eps).entry.name, 'Gone', 'clean standalone reading still matches');
  assert.strictEqual(P.matchCardText(['La gone', 'gone!'], eps).entry.name, 'Gone', '2+ distinct readings still match');
});
check('zero-word symbol soup does not match near episodes and impossible <3 min card collisions drop the weak phantom', () => {
  const eps = [
    { season: 5, number: 3, name: 'Boat Smarts', aired: '2007-07-23', runtime: 4 },
    { season: 5, number: 13, name: 'The Original Fry Cook', aired: '2007-07-30', runtime: 11 },
    { season: 5, number: 14, name: 'Night Light', aired: '2007-07-30', runtime: 11 }
  ];
  assert.strictEqual(P.matchCardText(['J 7 3g', 'boo. tr — T— Zr ——— a —'], eps, eps), null, 'symbol-soup zero-word text must not match Boat Smarts');
  // Even if two separate part slots produce detections 84 s apart (e.g. a real 11-min card at 707 s and a weak match at 791.6 s),
  // the impossible collision drops the weak phantom instead of creating a 1:23 fragment.
  const cards = [
    { part: 0, t: 46, texts: ['The Original Fry Cook'] },
    { part: 1, t: 791.6, texts: ['Boar Sma'] },
    { part: 2, t: 707, texts: ['NIGHT LIGHT'] }
  ];
  const r = P.resolveEpisode(P.parseFilename('SpongeBob SquarePants S05E03E04.mkv'), eps, { segmented: true, file: { minutes: 23.4, parts: 2, cards } });
  assert.deepStrictEqual(r.entries.map((e) => e.name), ['The Original Fry Cook', 'Night Light']);
  assert.strictEqual(r.needsSplit, undefined);
});

// ---- One special cut into two files ("Truth or Square", 52 minutes, as S06E23 and S06E24) ----
{
  const list = [
    { season: 6, number: 22, name: 'Porous Pockets', runtime: 11 }, { season: 6, number: 23, name: 'Krusty Krushers', runtime: 11 },
    { season: 6, number: 24, name: 'The Card', runtime: 11 }, { season: 7, number: 9, name: 'Truth or Square', runtime: 52 }
  ];
  const card = { season: 7, number: 9, name: 'Truth or Square', how: 'card', sure: false, entries: [{ season: 7, number: 9, name: 'Truth or Square', card: 47.3 }] };
  const byName = (n) => ({ season: 6, number: n, name: 'x', how: 'number', sure: false, entries: [{ season: 6, number: n, name: 'x', card: null }] });
  const file = (n, minutes, r, more) => Object.assign({ parsed: { season: 6, episode: n, episodeEnd: null, episodeTitle: '' }, minutes, looked: true, r }, more);
  const halves = (files) => P.findOtherHalves(files, list).map((r) => (r ? r.name : null));
  const parts = (files) => P.partsOf(files, list);

  check('the half of a special without the title card is found next to the half with it, and asked about', () => {
    const r = P.findOtherHalves([file(22, 23.4, byName(22)), file(23, 24.03, byName(23)), file(24, 23.35, card)], list);
    assert.deepStrictEqual(r.map((x) => !!x), [false, true, false]);
    assert.strictEqual(r[1].season + 'x' + r[1].number, '7x9');
    assert.strictEqual(r[1].how, 'half');
    assert.strictEqual(r[1].sure, false);
    assert.ok(/first half/.test(r[1].note), r[1].note);
  });
  check('no other half is guessed when anything about it doesn’t fit', () => {
    const b = file(23, 24.03, byName(23)), a = file(24, 23.35, card);
    assert.deepStrictEqual(halves([file(21, 24.03, byName(21)), a]), [null, null], 'not next to it');
    assert.deepStrictEqual(halves([file(23, 11, byName(23)), a]), [null, null], 'too short to be the rest');
    assert.deepStrictEqual(halves([file(23, 50, byName(23)), a]), [null, null], 'too long to be the rest');
    assert.deepStrictEqual(halves([b, file(24, 47, card)]), [null, null], 'the special is whole already');
    assert.deepStrictEqual(halves([b, a, file(25, 24, byName(25))]), [null, null, null], 'either neighbour could be it');
    assert.deepStrictEqual(halves([file(23, 24.03, byName(23), { looked: false }), a]), [null, null], 'its title cards weren’t looked for');
    assert.deepStrictEqual(halves([file(23, 24.03, Object.assign(byName(23), { how: 'card' })), a]), [null, null], 'it has a card of its own');
    assert.deepStrictEqual(halves([file(23, 24.03, Object.assign(byName(23), { sure: true })), a]), [null, null], 'its name settled it');
    assert.deepStrictEqual(halves([b, a, file(30, 24, card)]), [null, null, null], 'another file is already part of it');
  });
  check('the two halves are pt1 and pt2; copies of one episode aren’t', () => {
    assert.deepStrictEqual(parts([file(24, 23.35, card), file(23, 24.03, card)]), ['pt2', 'pt1']);
    assert.deepStrictEqual(parts([file(23, 47, card), file(24, 47, card)]), ['', ''], 'two whole copies');
    assert.deepStrictEqual(parts([file(24, 24, card), file(24, 24, card)]), ['', ''], 'the same number twice');
    assert.deepStrictEqual(parts([file(23, 24, card), file(24, 23.4, card), file(25, 23.4, card)]), ['', '', ''], 'more than the whole episode');
    assert.deepStrictEqual(parts([file(23, 24, card, { split: true }), file(24, 23.4, card)]), ['', '']);
  });
  check('halves get different names, which read back as halves and never as duplicates', () => {
    const m = { type: 'episode', show: 'SpongeBob SquarePants', season: 7, episode: 9, episodeTitle: 'Truth or Square' };
    const p = P.parseFilename('SpongeBob SquarePants S06E23.mkv');
    const n1 = P.plexName(p, Object.assign({ part: 'pt1' }, m), { quality: '1080p' }).file, n2 = P.plexName(p, Object.assign({ part: 'pt2' }, m), {}).file;
    assert.strictEqual(n1, 'SpongeBob SquarePants - S07E09 - Truth or Square - pt1.mkv');
    assert.strictEqual(P.plexName(P.parseFilename('a S06E23.en.srt'), Object.assign({ part: 'pt1' }, m), {}).file, 'SpongeBob SquarePants - S07E09 - Truth or Square - pt1.en.srt');
    assert.strictEqual(P.parseFilename(n1).part, 'pt1');
    assert.strictEqual(P.plexName(P.parseFilename(n2), m, {}).file, n2, 'renaming it again keeps the part');
    const F = (n) => ({ remote: n, name: n, relPath: 'TV Shows/SpongeBob SquarePants/Season 07/' + n, size: 1 });
    assert.strictEqual(P.findDuplicates([F(n1), F(n2)]).length, 0);
    assert.strictEqual(P.findDuplicates([F(n1), F(n1.replace('.mkv', '.mp4'))]).length, 1, 'a half copied twice still is');
    assert.strictEqual(P.plexName(P.parseFilename('X - S01E01 - The Siege - pt1.mkv'), { type: 'episode', show: 'X', season: 1, episode: 1, episodeTitle: 'The Siege (1)' }, {}).file, 'X - S01E01 - The Siege (1).mkv');
  });
}

check('a piece of a special from the season next door, its card read clearly, is sure (S06E24, "Truth or Square")', () => {
  const list = [{ season: 6, number: 24, name: 'The Card', runtime: 11 }, { season: 6, number: 23, name: 'Krusty Krushers', runtime: 11 }, { season: 7, number: 9, name: 'Truth or Square', runtime: 52 }, { season: 7, number: 10, name: 'Model Sponge', runtime: 11 }];
  const p = P.parseFilename('SpongeBob SquarePants S06E24.mkv');
  const r = P.resolveEpisode(p, list, { mode: 'segments', sure: true, show: 'SpongeBob SquarePants', file: { minutes: 23.35, parts: 2, cards: [{ part: 0, t: 47.3, texts: ['TRUTH SQULRE'] }] } });
  assert.strictEqual(r.season + 'x' + r.number, '7x9');
  assert.strictEqual(r.sure, true, r.note);
  // ...not a rough reading, nor a card of an ordinary episode from another season
  const r2 = P.resolveEpisode(p, list, { mode: 'segments', sure: true, show: 'SpongeBob SquarePants', file: { minutes: 23.35, parts: 2, cards: [{ part: 0, t: 47.3, texts: ['MODEL SPONGE'] }] } });
  assert.strictEqual(r2.sure, false);
});

check('one word read two ways is not two words of a title ("GARY iN LoVE" + "Gay" is not "Wary Gary")', () => {
  const eps = [{ season: 7, number: 14, name: 'Gary in Love' }, { season: 15, number: 11, name: 'Wary Gary' }, { season: 5, number: 14, name: 'Night Light' }];
  // S07v2 "(9)": a new reading of the card ("Gay Lo\L") made the season-15 title sure, over the one on screen.
  assert.strictEqual(P.matchCardText(['GARY iN Lo\\E', 'Gay Lo\\L'], eps).entry.name, 'Gary in Love');
  assert.strictEqual(P.matchCardText(['GARY', 'GAY'], eps), null);
  assert.strictEqual(P.matchCardText(['GARY iN Lo\\E'], eps.slice(1)), null, '"GARY" stands for Gary, not also for "Wary"');
  // ...while the title read whole, or a word in each of two versions, still is
  assert.strictEqual(P.matchCardText(['WARY GARY'], eps).entry.name, 'Wary Gary');
  assert.strictEqual(P.matchCardText(['WARY', 'GARY'], eps).entry.name, 'Wary Gary');
  assert.strictEqual(P.matchCardText(['NIGHT', 'LIGHT'], eps).entry.name, 'Night Light');
});

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
