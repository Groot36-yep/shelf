// The fast title-card reader's judgement and picture arithmetic (desktop/cardjudge.js, cardeye-text.js, fastscan.js), with
// made-up readings: no video, no graphics card. node tests/cardjudge.test.js
'use strict';
const assert = require('assert');
const J = require('../desktop/cardjudge');
const T = require('../desktop/cardeye-text');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ✓ ' + name); };

const line = (text, y, o) => Object.assign({ text, conf: 0.95, x: 256, y, w: text.length * 18, h: 40, a: 0 }, o);
const frame = (t, lines, to) => ({ t, to: to || t + 1.5, lines });
const eps = (names) => names.map((name, i) => ({ name, season: 1, number: i + 1, runtime: 11 }));
const judge = (frames, names, show, named) => { const P = J.prepare(eps(names), show || 'Some Show'); return J.judge(frames, P, named && J.namedIn(named, P)); };
const sure = (r) => r.filter((c) => c.sure).map((c) => c.entry.name);

ok('a card read clearly is certain, whatever order its lines are in', () => {
  assert.deepStrictEqual(sure(judge([frame(10, [line('Thrice', 150), line('The', 100), line('Cream Man', 200)])], ['The Thrice Cream Man', 'Brain Grub'])), ['The Thrice Cream Man']);
});
ok('letters that look alike, and one or two misread, still match', () => {
  assert.deepStrictEqual(sure(judge([frame(10, [line('Gu11ible Pante', 150)]), frame(12, [line('written by', 100)])], ['Gullible Pants', 'Overbooked'])), ['Gullible Pants']);
});
ok('one word of a title is not the title', () => {
  assert.deepStrictEqual(sure(judge([frame(10, [line('CHUM BUCKET', 150)])], ['Bucket Sweet Bucket', 'Chum Fricassee'])), []);
});
ok('what one word was read from is not there for another', () => {
  assert.deepStrictEqual(sure(judge([frame(10, [line('SNAiL PARK', 150)])], ['Snail Mail', 'Overbooked'])), []);
});
ok('a sign in the story is not the card', () => {
  assert.deepStrictEqual(sure(judge([frame(300, [line('The Rusty', 60, { h: 14, x: 90 }), line('SALE', 300, { x: 420 }), line('OPEN LATE', 200, { h: 60 })], 300.2)], ['The Rusty Nail', 'Sale of the Century'])), []);
});
ok('the show’s own logo is not an episode', () => {
  assert.deepStrictEqual(sure(judge([frame(10, [line('Captain Longpants', 150)]), frame(12, [line('created by', 100)])], ['Captain Longpantz Returns', 'Captain Longshorts'], 'Captain Longpants')), []);
});
ok('a credits page that names people never names the episode', () => {
  assert.deepStrictEqual(sure(judge([frame(20, [line('Directed by', 100), line('Grace Field', 150)])], ['Grace Field', 'Overbooked'])), []);
});
ok('fancy first letters, drawn as pictures, may be missing', () => {
  assert.deepStrictEqual(sure(judge([frame(33, [line('URPLE', 150), line('URPLES', 200)]), frame(36, [line('TORY by', 100)])], ['Burple Nurples', 'Grubble Gum'])), ['Burple Nurples']);
});
ok('small print that is in every video of a show is scenery, and never gets in the way', () => {
  const small = () => [line('CLOTTED CREAM', 80, { x: 120, h: 34 }), line('CASSEROLE', 330, { x: 120, h: 34 })], P = J.prepare(eps(['Brain Grub', 'Sing Beans', 'Grubble Gum', 'The Vacation', 'Clotted Cream']), 'Some Show');
  ['Sing Beans', 'Grubble Gum', 'The Vacation'].forEach((t) => J.learn([frame(33, small().concat(line(t, 180, { x: 380 })))], P));
  const r = J.judge([frame(33, small().concat(line('Brain Grub', 180, { x: 380 }))), frame(36, [line('Directed by', 100)])], P);
  assert.deepStrictEqual(sure(r), ['Brain Grub']);
});
ok('the file’s own name backs up a card half read, and does nothing alone', () => {
  const half = [frame(53, [line('GraMMa', 120), line('SECRET', 190)])], names = ['Gramma’s Secret Recipe', 'The Secret Box'];
  assert.deepStrictEqual(sure(judge(half, names)), []);
  assert.deepStrictEqual(sure(judge(half, names, 'Some Show', 'C:\\tv\\S07E34 Gramma’s Secret Recipe.mkv')), ['Gramma’s Secret Recipe']);
  assert.deepStrictEqual(sure(judge([frame(53, [line('OPEN', 120)])], names, 'Some Show', 'Gramma’s Secret Recipe.mkv')), []);
  assert.deepStrictEqual(sure(judge([frame(53, [line('The Secret Box', 120)])], names, 'Some Show', 'Gramma’s Secret Recipe.mkv')), ['The Secret Box']); // a wrong name never wins
});
ok('numbers printed in the picture don’t count against a title', () => {
  const notes = ['$1,000,000', '000', '$1,000,00', '000', '$1,000,0'].map((t, i) => line(t, 60 + i * 60));
  const fr = [frame(712, [line('THE CENT', 150), line('MONEU', 200)].concat(notes)), frame(714.5, [line('storyboard directors', 100), line('written by', 140)])];
  assert.deepStrictEqual(sure(judge(fr, ['The Cent of Money', 'Karate Star'])), ['The Cent of Money']);
  assert.deepStrictEqual(sure(judge([frame(5, [line('13', 150)]), frame(7, [line('written by', 90)])], ['13', 'Overbooked'])), ['13']); // unless a title is one
});
ok('kept between looks, the answers are the same', () => {
  const fr = [frame(5, [line('Some Show', 100)]), frame(10, [line('Overbooked', 150)]), frame(12, [line('written by', 90)])], P = J.prepare(eps(['Overbooked', 'Brain Grub']), 'Some Show'), mem = new Map();
  let r; for (let i = 1; i <= fr.length; i++) r = J.judge(fr.slice(0, i), P, null, mem);
  const plain = J.judge(fr, P);
  assert.deepStrictEqual(r.map((c) => [c.entry.name, c.score, c.sure]), plain.map((c) => [c.entry.name, c.score, c.sure]));
});

const W = 512, H = 384;
const map = (list) => { const p = new Float32Array(W * H); for (const [x0, y0, x1, y1] of list) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) p[y * W + x] = 0.9; return p; };
ok('two patches of writing are two boxes, a speck is none', () => {
  const b = T.boxes(map([[100, 50, 300, 70], [50, 200, 120, 215], [400, 300, 403, 303]]), W, H);
  assert.strictEqual(b.length, 2);
  assert(Math.abs(b[0].cx - 199.5) < 1 && Math.abs(b[0].cy - 59.5) < 1 && b[0].w > 200 && b[0].h > 20 && Math.abs(b[0].a) < 0.02, JSON.stringify(b[0]));
});
ok('tilted writing is cut out level', () => {
  const p = new Float32Array(W * H);
  for (let u = -100; u < 100; u += 0.5) for (let v = -8; v < 8; v += 0.5) p[Math.round(200 + u * Math.sin(0.35) + v * Math.cos(0.35)) * W + Math.round(256 + u * Math.cos(0.35) - v * Math.sin(0.35))] = 0.9;
  const b = T.boxes(p, W, H);
  assert.strictEqual(b.length, 1);
  assert(Math.abs(b[0].a - 0.35) < 0.04, 'tilt ' + b[0].a);
});
ok('a still picture is told from a moving one', () => {
  const a = Buffer.alloc(W * H * 3, 90), b = Buffer.from(a), c = Buffer.alloc(W * H * 3, 140);
  b[5000] = 95;
  assert(T.thumbDiff(T.thumb(a, W, H), T.thumb(b, W, H)) < 1.2);
  assert(T.thumbDiff(T.thumb(a, W, H), T.thumb(c, W, H)) > 1.2);
});
ok('a line is only taken as read already when its letters are the same too', () => {
  const cut = (shade) => { const px = Buffer.alloc(W * H * 3, 20); for (let y = 90; y < 110; y++) for (let x = 100; x < 200; x++) if ((x >> shade) & 1) px.fill(240, (y * W + x) * 3, (y * W + x) * 3 + 3); const b = { cx: 150, cy: 100, w: 110, h: 28, a: 0 }; return Object.assign(T.crop(px, W, H, b), { b }); };
  assert(T.sameLine(cut(2), cut(2)));
  assert(!T.sameLine(cut(2), cut(3)));
  const moved = cut(2); moved.b = Object.assign({}, moved.b, { cy: 140 });
  assert(!T.sameLine(cut(2), moved));
});
ok('lines come out in reading order', () => {
  const at = (text, cx, cy) => ({ text, conf: 0.9, b: { cx, cy, w: 60, h: 30, a: 0 } });
  assert.deepStrictEqual(T.lines([at('two', 300, 102), at('three', 200, 160), at('one', 200, 98)]).map((l) => l.text), ['one', 'two', 'three']);
});
ok('a name in the story is not a one-word title that is nearly it, unless the credits follow', () => {
  const card = frame(96, [line('CANDACE', 150)], 99);
  assert.deepStrictEqual(sure(judge([card], ['Mandace', 'Overbooked'])), []);
  assert.deepStrictEqual(sure(judge([frame(96, [line('MANDACE', 150)], 99)], ['Mandace', 'Overbooked'])), ['Mandace']);
});
ok('a title that is nearly the show’s own name has to be read to the letter', () => {
  const names = ['Captain LongPants', 'Overbooked'];
  assert.deepStrictEqual(sure(judge([frame(40, [line('Captain oonpants', 150)], 43)], names, 'Captain SquarePants')), []);
  assert.deepStrictEqual(sure(judge([frame(40, [line('Captain LongPants', 150)], 43)], names, 'Captain SquarePants')), ['Captain LongPants']);
});
ok('credits are known by "by" and the names around it, when their words were misread', () => {
  const name = (text, y) => line(text, y);
  assert(J.credits([line('IORYDOARD by', 100), name('Alex Almaguer', 140), name('Mark Segurson', 180)]));
  assert(!J.credits([line('Stand by', 100), line('SALE', 140)]));
});
ok('which half of a two-parter it is comes from the file’s own number, or is left open', () => {
  const P = J.prepare(eps(['Overbooked', 'Lost Dog (1)', 'Lost Dog (2)']), 'Some Show'), [a, one, two] = P.list.map((t) => t.entry);
  assert.deepStrictEqual(J.whichHalf(one, P, 'C:/x/Some Show - S01E03 - Lost Dog.mkv'), { entry: two, twins: false });
  assert.deepStrictEqual(J.whichHalf(one, P, 'C:/x/1x02.mkv'), { entry: one, twins: false });
  assert.deepStrictEqual(J.whichHalf(one, P, 'C:/x/video 7.mkv'), { entry: one, twins: true });
  assert.deepStrictEqual(J.whichHalf(a, P, 'C:/x/S01E03.mkv'), { entry: a, twins: false });
});
ok('a disc’s own title just before the card is not the card', () => {
  const r = sure(judge([
    frame(52, [line('THE LEGENDS', 130), line('BIKINI BOTTOM', 180)], 54), frame(55, [line('ThE CURSE', 100), line('OFTHe', 150), line('HEX', 200)], 57.5),
    frame(58.5, [line('storyboard director', 100), line('Aaron Springer', 150)])
  ], ['The Legend of Boo-Kini Bottom', 'The Curse of the Hex']));
  assert.deepStrictEqual(r, ['The Curse of the Hex']);
});
ok('nearly a title from a season far from the file’s own is not enough', () => {
  const list = eps(['Overbooked']).concat({ name: 'The Legend of Boo-Kini Bottom', season: 11, number: 7, runtime: 22 }), P = J.prepare(list, 'Some Show');
  const r = (text, file) => sure(J.judge([frame(52, [line(text, 150)], 54)], P, J.namedIn(file, P)));
  assert.deepStrictEqual(r('THE LEGENDS BIKINI BOTTOM', 'C:/v/Show.S07 (14).mkv'), []);
  assert.deepStrictEqual(r('The Legend of Boo-Kini Bottom', 'C:/v/Show.S07 (14).mkv'), ['The Legend of Boo-Kini Bottom']);
  assert.strictEqual(J.namedIn('C:/v/Season 3/Show 12.mkv', P).season, 3);
  assert.strictEqual(J.namedIn('C:/v/Show - 4x07.mkv', P).season, 4);
  assert.strictEqual(J.namedIn('C:/v/Shows 7.mkv', P).season, 0);
});
ok('one word on the screen is not a title that says it three times', () => {
  assert.deepStrictEqual(sure(judge([frame(11, [line('LUBRICATION', 150)], 15)], ['Location, Location, Location', 'Overbooked'])), []);
});
ok('the same title a second time in one video is the next half of the story', () => {
  const L = [{ season: 2, number: 53, name: 'Hawaiian Vacation (1)' }, { season: 2, number: 54, name: 'Hawaiian Vacation (2)' }, { season: 2, number: 55, name: 'Bee Day' }], P = J.prepare(L, 'Some Show');
  assert.strictEqual(J.nextHalf([L[0]], L[0], P), L[1]);
  assert.strictEqual(J.nextHalf([], L[0], P), null);
  assert.strictEqual(J.nextHalf([L[1]], L[1], P), null);
  assert.strictEqual(J.nextHalf([L[2]], L[2], P), null);
});
console.log(n + ' checks passed');
