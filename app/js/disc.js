/*
 * Videos copied off a disc come with the disc's own names ("title_t00.mkv", "A3_t01.mkv", "VTS_01_1.mkv"), which say nothing
 * about what they are. What's written on the screen does: this works out, from the words read in the first minutes, which
 * movie it is, or that it's a reel of trailers. Only decides; reading is desktop/readdisc.js, asking TMDB is discui.js.
 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.ShelfDisc = make(); })(this, function () {
  'use strict';

  // A name a disc copier makes up. (Not "T2" or "Track 29": those are films.)
  function isDiscName(name) {
    var b = String(name || '').replace(/\.[^.]+$/, '');
    return /^(?:[A-Z]\d{1,2}|title|titel|disc ?\d|dvd|bluray)[ _-]t(?:itle)?\d{2,3}$/i.test(b) || /^(?:title|titel)[ _-]?\d{2,3}$/i.test(b) ||
      /^VTS[ _]\d{2}[ _]\d{1,2}$/i.test(b) || (/^\d{5}$/.test(b) && /\.m2ts$/i.test(name));
  }

  function fold(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, ''); }
  function letters(s) { return fold(s).replace(/[^a-z]/g, ''); }
  // How many letters apart (stops counting past max).
  function apart(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var row = [], i, j;
    for (j = 0; j <= b.length; j++) row[j] = j;
    for (i = 1; i <= a.length; i++) {
      var was = row[0]; row[0] = i;
      for (j = 1; j <= b.length; j++) { var up = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, was + (a[i - 1] === b[j - 1] ? 0 : 1)); was = up; }
    }
    return row[b.length];
  }
  function alike(a, b) { return a === b || apart(a, b, Math.floor(Math.max(a.length, b.length) / 5)) <= Math.floor(Math.max(a.length, b.length) / 5); }

  // The reader runs words together ("LearningtoShare", "Guide toLife"): put the spaces back where a capital shows there was one.
  function spaced(line) {
    var s = String(line || '').replace(/[()[\]{}|]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 \u0001$2').replace(/([a-z])&/g, '$1 &');
    s = s.replace(/([A-Za-z]{3,})(of|the|to|and|in|on|for|with|a) \u0001/g, function (m, w, small) { return w + ' ' + small + ' \u0001'; });
    return s.replace(/\u0001/g, '').replace(/\s+/g, ' ').trim();
  }

  // …or with the gap in the wrong place ("Learningto Share"). A guess ("Esperanto Song" has none missing), so it's asked as well, not instead.
  function unstuck(s) { return s.replace(/([A-Za-z]{5,})(to|of|the) (?=[A-Z0-9])/g, '$1 $2 '); }

  var CREDIT = /\b(?:presents?|starring|directed|produce[dr]s?|producer|screenplay|written|written by|music by|edited|editor|casting|executive|photography|based on|copyright|warning|fbi|interpol|rights reserved|licensed|studios?|pictures)\b/i;
  function real(l) { return l && l.conf >= 0.65 && letters(l.text).length >= 3 && /[aeiouy]/i.test(l.text); }

  /* What was on the screen, one entry for as long as the same words stayed. frames: [{ t, lines: [{ text, conf, y, h }] }]
     → [{ t, to, lines: [text], text (squashed), h (its biggest letters) }] */
  function cards(frames) {
    var out = [];
    (frames || []).forEach(function (f) {
      var ls = (f.lines || []).filter(real);
      if (!ls.length) return;
      var c = { t: f.t, to: f.t, lines: ls.map(function (l) { return l.text; }), conf: ls.reduce(function (s, l) { return s + l.conf * letters(l.text).length; }, 0), h: Math.max.apply(null, ls.map(function (l) { return l.h; })) };
      c.text = fold(c.lines.join(''));
      var p = out[out.length - 1];
      // The same card still there (one more line faded in, or a letter read otherwise): the fullest reading is kept.
      if (p && f.t - p.to <= 6 && (alike(p.text, c.text) || c.text.indexOf(p.text) >= 0 || p.text.indexOf(c.text) >= 0)) {
        p.to = f.t;
        if (c.conf > p.conf) { p.lines = c.lines; p.text = c.text; p.conf = c.conf; p.h = Math.max(p.h, c.h); }
      } else out.push(c);
    });
    return out;
  }

  /* A reel of trailers: the maker's name over one new title after another ("SESAME STREET / Elmopalooza!", then "SESAME
     STREET / CinderElmo", half a minute apart), or "own it on DVD" again and again. (A channel's logo is there all the time,
     not now and then, so it doesn't count.) → { titles: how many } or null */
  function trailerReel(frames) {
    var all = cards(frames), heads = [], seen = (frames || []).length;
    if (!seen) return null;
    all.forEach(function (c) {
      if (c.lines.length < 2) return;
      var head = letters(c.lines[0]), rest = letters(c.lines.slice(1).join(''));
      if (head.length < 5 || rest.length < 5) return;
      var g = heads.filter(function (x) { return alike(x.head, head); })[0];
      if (!g) heads.push(g = { head: head, on: 0, rests: [] });
      g.on += c.to - c.t + 1;
      if (!g.rests.some(function (r) { return c.t - r.t < 12 || alike(r.rest, rest) || r.rest.indexOf(rest) >= 0 || rest.indexOf(r.rest) >= 0; })) g.rests.push({ t: c.t, rest: rest });
    });
    var span = frames[seen - 1].t - frames[0].t;
    var best = heads.filter(function (g) {
      return g.rests.length >= 5 && g.on < span * 0.35 && g.rests[g.rests.length - 1].t - g.rests[0].t >= span * 0.4;
    }).sort(function (a, b) { return b.rests.length - a.rests.length; })[0];
    if (best) return { titles: best.rests.length };
    var ads = [];
    all.forEach(function (c) {
      if (/(?:comingsoon|ownit|available(?:now|on)|now(?:available|on)|on(?:dvd|video|bluray)|intheat(?:er|re)s)/.test(c.text) && !ads.some(function (t) { return c.t - t < 15; })) ads.push(c.t);
    });
    return ads.length >= 3 ? { titles: ads.length } : null;
  }

  /* What to ask TMDB for: the biggest writing first (a title is set larger than the names around it), by itself and with
     what came just before it ("Sesame Street Kids' Guide to Life", then "Learning to Share"). */
  function queries(frames) {
    var all = cards(frames), out = [];
    var add = function (s) { var u = unstuck(s); if (u !== s) put(u); put(s); };
    var put = function (s) { s = s.slice(0, 90).trim(); if (letters(s).length >= 4 && !out.some(function (q) { return q.toLowerCase() === s.toLowerCase(); })) out.push(s); };
    var titles = all.filter(function (c) { return c.lines.length <= 5 && letters(c.text).length >= 4 && !CREDIT.test(spaced(c.lines.join(' '))); });
    var weight = function (c) { return c.h * Math.min(3, 1 + (c.to - c.t) / 2) * Math.min(1.5, 0.5 + letters(c.text).length / 12); };
    titles.slice().sort(function (a, b) { return weight(b) - weight(a) || a.t - b.t; }).slice(0, 7).forEach(function (c) {
      add(c.lines.map(spaced).join(' '));
      var before = titles.slice(0, titles.indexOf(c)).filter(function (b) { return letters(b.text).length >= 8; }).pop(); // (not a scrap of a card fading in)
      if (before && c.t - before.to <= 12) add(before.lines.concat(c.lines).map(spaced).join(' '));
    });
    return out.slice(0, 12);
  }

  var SMALL = { the: 1, a: 1, an: 1, of: 1, and: 1, to: 1, in: 1, on: 1, for: 1, with: 1, at: 1, s: 1 };
  function has(text, w) {
    if (text.indexOf(w) >= 0) return true;
    if (w.length < 6) return false;
    for (var i = 0; i + w.length <= text.length; i++) if (apart(text.substr(i, w.length), w, 1) <= 1) return true;
    return false;
  }
  /* How well a movie's title is what's on the screen, 0–1: all its words have to be there within a few seconds, and they
     should be most of what was written on those cards. minutes: the video's length, runtime: the movie's (0: not known). */
  function fit(title, frames, minutes, runtime) {
    var words = String(title || '').replace(/['’]/g, '').split(/[^A-Za-z0-9\u00c0-\u024f]+/).map(fold).filter(Boolean);
    var big = words.filter(function (w) { return !SMALL[w]; });
    if (!big.length) big = words;
    var total = big.reduce(function (n, w) { return n + w.length; }, 0), all = cards(frames), best = 0;
    if (!total) return { score: 0, sure: false };
    all.forEach(function (c, i) {
      var text = '', own = 0;
      for (var k = i; k < all.length && all[k].t - c.t <= 14; k++) {
        // (A line read before in these few seconds isn't written twice.)
        all[k].lines.forEach(function (l) { var f = fold(l); if (f.length >= 3 && text.indexOf(f) < 0) { text += f; own += f.length; } });
        var got = big.reduce(function (n, w) { return n + (has(text, w) ? w.length : 0); }, 0) / total;
        var smalls = words.reduce(function (n, w) { return n + (SMALL[w] ? w.length : 0); }, 0);
        best = Math.max(best, got * got * (0.55 + 0.45 * Math.min(1, (got * total + smalls) / Math.max(1, own))));
      }
    });
    var off = minutes && runtime ? Math.abs(minutes - runtime) : null, long = runtime ? Math.max(4, runtime * 0.1) : 0;
    var right = off != null && off <= long, wrong = off != null && off > Math.max(10, runtime * 0.25);
    var score = Math.max(0, Math.min(1, best + (right ? 0.05 : wrong ? -0.25 : 0)));
    // Sure on its own: every word, and little else on those cards. A short title needs its length to agree too.
    return { score: score, sure: !wrong && best >= 0.8 && (right || (big.length >= 3 && total >= 14)) };
  }

  /* cands: [{ id, title, altTitle, runtime }] → the same, best first, with fits (0–1) and sure on the first when it stands out. */
  function judge(cands, frames, minutes) {
    var list = cands.map(function (c) {
      var a = fit(c.title, frames, minutes, c.runtime), b = c.altTitle && c.altTitle !== c.title ? fit(c.altTitle, frames, minutes, c.runtime) : a;
      return { c: c, f: b.score > a.score ? b : a, n: fold(c.title).length };
    }).filter(function (x) { return x.f.score >= 0.5; })
      // (Nearly as good: the longer title says more: "…Guide to Life: Learning to Share" over "Learning to Share".)
      .sort(function (a, b) { return Math.abs(b.f.score - a.f.score) > 0.06 ? b.f.score - a.f.score : b.n - a.n || (b.c.popularity || 0) - (a.c.popularity || 0); });
    var twin = list[1] && fold(list[1].c.title) === fold(list[0].c.title) && list[1].f.sure;
    return list.map(function (x, i) { return Object.assign({}, x.c, { fits: x.f.score, score: Math.round(x.f.score * 100), sure: !i && x.f.sure && !twin }); });
  }

  return { isDiscName: isDiscName, spaced: spaced, cards: cards, trailerReel: trailerReel, queries: queries, fit: fit, judge: judge };
});
