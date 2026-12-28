// Videos named by the disc they came from: which movie, or a reel of trailers, from the words read on their screens
// (tests/fixtures/disc-readings.json: what the reader really read in a Sesame Street DVD's three videos). node tests/disc.test.js
'use strict';
const assert = require('assert');
const D = require('../app/js/disc.js');
const real = require('./fixtures/disc-readings.json');

let n = 0;
const ok = (name) => { n++; console.log('  ✓ ' + name); };
const frames = (list) => list.map(([t, ls]) => ({ t, lines: ls.map(([text, conf, y, h]) => ({ text, conf: conf == null ? 0.95 : conf, y: y || 190, h: h || 40 })) }));
const movies = (...list) => list.map(([title, runtime], id) => ({ id: id + 1, title, runtime }));

for (const x of ['title_t00.mkv', 'A3_t01.mkv', 'C1_t00.mkv', 'title00.mkv', 'title_01.mp4', 'VTS_01_1.mkv', '00800.m2ts']) assert.ok(D.isDiscName(x), x);
for (const x of ['T2.mkv', '1917.mkv', 'T-34.mkv', 'T34.mkv', 'Track 29.mkv', 'Movie 43.mkv', '00800.mkv', 'LEARNING_TO_SHARE_t00.mkv', 'Se7en.mkv', 'U-571.mkv', 'K19.mkv', 'S01E02.mkv', 'M3GAN.mkv']) assert.ok(!D.isDiscName(x), x);
ok('a disc’s own names are told from film names (T2, 1917, T-34, Track 29)');

assert.strictEqual(D.spaced('LearningtoShare'), 'Learning to Share');
assert.strictEqual(D.spaced('Guide toLife'), 'Guide to Life');
assert.strictEqual(D.spaced('Tomato Soup'), 'Tomato Soup');
assert.strictEqual(D.spaced('DIE HARD'), 'DIE HARD');
ok('words the reader ran together are put apart again');

const main = frames(real.movie), right = ['Sesame Street: Kid\'s Guide to Life: Learning to Share', 45];
assert.strictEqual(D.trailerReel(main), null);
assert.ok(D.queries(main).includes('Learning to Share') && D.queries(main).length <= 12, JSON.stringify(D.queries(main)));
const list = D.judge(movies(['Learning to Share', 30], right, ['Barney: Sharing Is Learning', 45], ['Open', 92], ['Sesame Street: Kids\' Guide to Life: Telling the Truth', 30]), main, 43.6);
assert.strictEqual(list[0].title, right[0]);
assert.ok(list[0].sure && !list.slice(1).some((c) => c.sure), JSON.stringify(list));
ok('Learning to Share: found, and sure, among look-alikes');

assert.ok(D.judge(movies([right[0], 0]), main, 43.6)[0].sure, 'its length isn’t listed: a long title read whole is enough');
assert.ok(!D.judge(movies([right[0], 110]), main, 43.6)[0].sure, 'far too long to be it');
assert.ok(!D.judge(movies(right, right), main, 43.6)[0].sure, 'two movies by that name: asked');
ok('a wrong length, or two films of one name, is asked about');

for (const k of ['reel1', 'reel2']) assert.ok(D.trailerReel(frames(real[k])).titles >= 8, k);
ok('both reels of trailers are recognised');

const logo = [];
for (let t = 0; t < 600; t += 2) logo.push([t, [['DISCOVERY', 0.95, 30, 20], ['Narrator says line ' + 'abcdefghijklmnopqrstuvwxyz'.slice(t % 20, t % 20 + 7), 0.9, 340, 20]]]);
assert.strictEqual(D.trailerReel(frames(logo)), null);
const documentary = Array.from({ length: 300 }, (_, i) => [i * 2, i % 40 === 0 ? [['Professor ' + ['Smith', 'Okafor', 'Lindqvist', 'Tanaka', 'Romero', 'Dubois', 'Novak', 'Haddad'][i / 40 | 0]], ['University of Somewhere']] : []]);
assert.strictEqual(D.trailerReel(frames(documentary)), null);
const ads = Array.from({ length: 100 }, (_, i) => [i * 2, i % 20 === 5 ? [['Own it on DVD today']] : []]);
assert.ok(D.trailerReel(frames(ads)));
ok('a channel’s logo over subtitles, and names in a documentary, aren’t trailers; “own it on DVD” again and again is');

const jaws = frames([[0, [['A UNIVERSAL PICTURE']]], [60, [['JAWS', 0.98, 190, 120]]], [62, [['JAWS', 0.98, 190, 120]]], [70, [['ROY SCHEIDER']]]]);
assert.strictEqual(D.queries(jaws)[0], 'JAWS');
assert.ok(D.judge(movies(['Jaws', 124], ['Jaws 2', 116]), jaws, 123.8)[0].sure);
assert.strictEqual(D.judge(movies(['Jaws', 124], ['Jaws 2', 116]), jaws, 123.8)[0].title, 'Jaws');
assert.ok(!D.judge(movies(['Jaws', 0]), jaws, 123.8)[0].sure, 'one short word alone isn’t proof');
assert.deepStrictEqual(D.queries([]), []);
assert.strictEqual(D.trailerReel([]), null);
ok('a one-word title counts when the length agrees too');
console.log(n + ' passed, 0 failed');
