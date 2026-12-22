/*
 * Shelf — which episode a title card shows (matchCardText, from the text reader's guesses at it), and which episode is
 * being spoken (matchHeard). Pure functions with no network or DOM access, like parser.js, which uses it.
 */
(function (root) {
  'use strict';

  function create(o) {
  var titleSimilarity = o.titleSimilarity;

  // --- Title cards read from the video (on this computer) ----------------------
  // OCR on cartoon lettering is messy ("JeliFistNg", "RipPap Pants"), but Shelf only has to
  // pick from the show's own episode titles, so a close-enough match is enough.
  var squashCache = new Map();
  function squash(s) {
    var str = String(s || '');
    var hit = squashCache.get(str);
    if (hit !== undefined) return hit;
    var out = str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
    if (squashCache.size > 50000) squashCache.clear();
    squashCache.set(str, out);
    return out;
  }
  // Letters cartoon lettering is often misread as each other ("HeRmbidyAn" for "MeRmaidMan"): mixing
  // these up counts as half a mistake.
  var LOOKALIKE = {};
  ['mnhr', 'aeocu', 'bhdp', 'il1tj', 'yvu', 's5z', 'gq9', 'o0', 'wv', 'kx'].forEach(function (g) {
    for (var x = 0; x < g.length; x++) for (var y = 0; y < g.length; y++) if (x !== y) LOOKALIKE[g[x] + g[y]] = 1;
  });
  // The same costs doubled as exact integers (0, 1, 2) so DP loops stay in Int32 without float conversions.
  var COST2 = new Uint8Array(128 * 128).fill(2);
  for (var ci = 0; ci < 128; ci++) COST2[ci * 128 + ci] = 0;
  Object.keys(LOOKALIKE).forEach(function (k) { COST2[k.charCodeAt(0) * 128 + k.charCodeAt(1)] = 1; });
  var codesCache = new Map();
  function codes(s) {
    var hit = codesCache.get(s);
    if (hit !== undefined) return hit;
    var a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); a[i] = c < 128 ? c : 127; }
    if (codesCache.size > 50000) codesCache.clear();
    codesCache.set(s, a);
    return a;
  }
  // Fewest edits to turn `t` into some stretch of `s` (approximate substring search).
  var fbPrev = new Int32Array(64), fbCur = new Int32Array(64);
  function fuzzyFindCodes(tc, s) {
    var n = tc.length;
    if (n + 1 > fbPrev.length) { fbPrev = new Int32Array(n + 1); fbCur = new Int32Array(n + 1); }
    var prev = fbPrev, cur = fbCur, best = n << 1;
    for (var i = 0; i <= n; i++) prev[i] = i << 1;
    var sLen = s.length;
    for (var j = 0; j < sLen; j++) {
      var sj = s.charCodeAt(j); if (sj > 127) sj = 127;
      var row = sj << 7;
      var left = 0, diag = 0;
      cur[0] = 0; // a match may start anywhere in s
      for (var k = 1; k <= n; k++) {
        var up = prev[k];
        var a = up + 2, b = left + 2, c = diag + COST2[row + tc[k - 1]];
        diag = up;
        left = a < b ? (a < c ? a : c) : (b < c ? b : c);
        cur[k] = left;
      }
      if (left < best) { best = left; if (best === 0) return 0; }
      var tmp = prev; prev = cur; cur = tmp;
    }
    return best * 0.5;
  }
  function fuzzyFind(t, s) { return fuzzyFindCodes(codes(t), s); }
  // Words of a title or a reading, lower-case, without accents or apostrophes ("SpongeBob's" → "spongebobs").
  var cwCache = new Map();
  function cardWordsRaw(s) {
    var str = String(s || '');
    var hit = cwCache.get(str);
    if (hit !== undefined) return hit;
    var out = str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/['’`]/g, '')
      .split(/[^a-z0-9]+/).filter(Boolean);
    if (cwCache.size > 50000) cwCache.clear();
    cwCache.set(str, out);
    return out;
  }
  function cardWords(s) { return cardWordsRaw(s).slice(); }
  var edPrev = new Int32Array(64), edCur = new Int32Array(64);
  function editDist(a, b, cap) {
    var al = a.length, bl = b.length;
    if (al > bl ? al - bl > cap : bl - al > cap) return cap + 1;
    if (a === b) return 0;
    if (bl + 1 > edPrev.length) { edPrev = new Int32Array(bl + 1); edCur = new Int32Array(bl + 1); }
    var prev = edPrev, cur = edCur, cap2 = cap * 2, out = -1;
    // Banded exact DP: any cell with |x - y| > cap has cost > cap (indels cost 1.0 = 2 in COST2).
    var initHi = Math.min(bl, cap);
    for (var i = 0; i <= initHi; i++) prev[i] = i << 1;
    for (var x = 1; x <= al; x++) {
      var y0 = x - cap; if (y0 < 1) y0 = 1;
      var y1 = x + cap; if (y1 > bl) y1 = bl;
      var low = 9999;
      var left = y0 === 1 ? (x << 1) : 9999;
      var diag = y0 === 1 ? ((x - 1) << 1) : prev[y0 - 1];
      if (y0 === 1) cur[0] = left;
      var ax = a.charCodeAt(x - 1); if (ax > 127) ax = 127;
      var row = ax << 7;
      var prevHi = Math.min(bl, (x - 1) + cap);
      for (var y = y0; y <= y1; y++) {
        var up = y <= prevHi ? prev[y] : 9999;
        var by = b.charCodeAt(y - 1); if (by > 127) by = 127;
        var p = up + 2, q = left + 2, r = diag + COST2[row + by];
        diag = up;
        left = p < q ? (p < r ? p : r) : (q < r ? q : r);
        cur[y] = left;
        if (left < low) low = left;
      }
      if (low > cap2) { out = cap + 1; break; }
      var tmp = prev; prev = cur; cur = tmp;
    }
    return out >= 0 ? out : prev[bl] * 0.5;
  }
  // (Also "it", "is", "do", "be": "WHAT should we do today?", sung in a Phineas and Ferb, isn't "What Do It Do?".)
  var CARD_STOP = { the: 1, a: 1, an: 1, of: 1, and: 1, in: 1, to: 1, for: 1, on: 1, at: 1, or: 1, not: 1, it: 1, is: 1, do: 1, be: 1 };
  // (...though "What Do It Do?" read letter for letter is still that title, not a one-word one.)
  var CARD_SHORT = { it: 1, is: 1, do: 1, be: 1 };
  var CARD_EVERYDAY = {}; ('what whats who whos how why where wheres when you your we me my all one two get got go out up no yes day time new ' +
    'big good best this that thats there theres here heres now let lets happy birthday').split(' ').forEach(function (w) { CARD_EVERYDAY[w] = 1; });
  // How much of a title's words appear in what was read (each word allowed a few OCR slips, more for long words).
  // Readings of the same frame are pooled: one version may catch "SPONGEBOB'S", another "LAST", another "STAND".
  // How a word of a title shows up in a set of words read: 1 = clearly, 0 < x < 1 = a near miss
  // of a long word, 'weak' = a 4-letter word with one wrong letter (only trusted next to another word).
  function wordHit(w, tokens, blob) {
    if (tokens.indexOf(w) >= 0) return 1;
    if (w.length <= 5 || CARD_EVERYDAY[w]) {
      // Short words (and everyday contractions like "where's"): exact, or (5+ letters) at most one wrong letter.
      var one = function (t) { return t.length === w.length && editDist(w, t, 1) <= 1; };
      if (w.length >= 5 && tokens.some(one)) return 1;
      if (w.length === 4 && tokens.some(one)) return 'weak';
      return 0;
    }
    var cap = w.length <= 8 ? 2 : 3, bestD = 99;
    tokens.forEach(function (t) { if (Math.abs(t.length - w.length) <= cap + 1) bestD = Math.min(bestD, editDist(w, t, cap + 1)); });
    // Words the reader ran together ("garyinlove"): look inside the joined text too.
    if (blob) bestD = Math.min(bestD, fuzzyFind(w, blob) + 1);
    // Long words: a near miss earns part of the credit ("ShONGERDE'S" ≈ "SpongeBob's").
    return bestD <= cap ? 1 : bestD <= Math.floor(w.length * 0.45) ? 1 - bestD / w.length : 0;
  }
  // Read cleanly: exactly, or (5+ letters) with a single slip. Every match needs one such word.
  function cleanHit(w, tokens) {
    if (tokens.indexOf(w) >= 0) return true;
    return w.length >= 5 && tokens.some(function (t) { return Math.abs(t.length - w.length) <= 1 && editDist(w, t, 1) <= 1; });
  }
  // A 4-letter title word (ws[i]) read with one wrong letter in reading rt counts only when another of the title's
  // words was read cleanly there too, in another word of that reading: "GARY iN LoVE" holds a likeness of "Wary" only
  // in its "GARY", which is the other word of Wary Gary itself — one word read, not two.
  function weakBacked(ws, i, rt) {
    var w = ws[i];
    if (wordHit(w, rt) !== 'weak') return false;
    for (var a = 0; a < rt.length; a++) {
      var t = rt[a];
      if (t.length !== w.length || editDist(w, t, 1) > 1) continue;
      var rest = rt.slice(0, a).concat(rt.slice(a + 1));
      if (ws.some(function (o, k) { return k !== i && !CARD_STOP[o] && o.length >= 4 && cleanHit(o, rest); })) return true;
    }
    return false;
  }
  // Two words read a letter apart (t, and u, already standing for a word of the title), each in some version of the
  // frame but never in the same one, are one word on screen read two ways ("GARY" in one version, "Gay" in another),
  // not two words, unless t is itself one of the title's words, letter for letter.
  function oneWordTwice(t, u, ws, perReading) {
    if (t === u || u.length < 4 || ws.indexOf(t) >= 0 || Math.abs(t.length - u.length) > 1 || editDist(t, u, 1) > 1) return false;
    var withT = false, withU = false;
    for (var r = 0; r < perReading.length; r++) {
      var hasT = perReading[r].indexOf(t) >= 0, hasU = perReading[r].indexOf(u) >= 0;
      if (hasT && hasU) return false;
      withT = withT || hasT; withU = withU || hasU;
    }
    return withT && withU;
  }
  /**
   * Which listed episode a title card's text shows. texts: OCR readings of one card (several
   * versions of the frame). Returns { entry, score } or null if nothing is clearly it.
   */
  // The answer never changes for the same readings and the same list, and working it out is the
  // slowest thing Shelf does on this computer's processor, so each answer is kept (by content).
  var listKeys = new WeakMap(), cardMemo = new Map();
  function listKey(arr) {
    if (!arr) return '';
    var k = listKeys.get(arr);
    if (k === undefined) { k = arr.map(function (e) { return e.season + 'x' + e.number + ':' + e.name; }).join('\u0001'); listKeys.set(arr, k); }
    return k;
  }
  // show: the show's own name, whose logo (at the end of the theme song) is no episode's title card.
  // ---------- What was said in an episode → which episode it is ----------
  // Listening to the start of an episode (desktop/listen.js) gives its words; each episode in the show's list
  // has a title and a description. Words that few episodes share count most (a word in every description,
  // like the show's own name, counts for almost nothing), whole titles and pairs of words ("exploding toilet")
  // count extra. An answer is given only when one episode clearly beats the rest.
  var HEARD_STOP = ('a an and are as at be been but by can could did do does for from get gets got had has have he her here him his how i if ' +
    'in into is it its just like me my no not now of off on one or our out over she so some than that the their them then there these they ' +
    'this those to too up us very was we were what when where which while who why will with would you your yeah okay oh hey well right gonna ' +
    'want going know think let lets see look come go yes all about after again also back because before being both each even first ' +
    'make many more most much new only other own same should still such take thing things through time two way also episode season show').split(' ');
  var heardStop = {}; HEARD_STOP.forEach(function (w) { heardStop[w] = 1; });
  // Everyday words, said in any conversation: they count for about a third as much as rarer ones. (A description
  // that has "absolutely", "nothing" and "doing" fits half of what any cartoon says; "roulette", "fossil", "Pisa" don't.)
  // (As heardWords leaves them: "nothing" → "noth", "everything" → "everyth".)
  var HEARD_COMMON = ('absolutely actually really noth someth anyth everyth doing doesn didn don isn wasn aren won ' +
    'best ever never always good great better worse little big day today tonight night morning people guy man woman ' +
    'kind sure maybe need try said say tell told give put keep call feel mean work real happy fun cool nice love thank ' +
    'please sorry stop wait start help ready done find found week year old last next whole every around away down place ' +
    'home life world everyone everybody anyone someone somebody friend mom dad family kid boy girl hand head live play ' +
    'run walk talk hear watch wanna gotta guess huh wow cause yet already ago long lot lots fine bad hard easy fast ' +
    'together whatever ever happen year minute hour second three four five idea part head left stuff course doesn ' +
    'lady gentlemen evening welcome hello might probably definitely totally kinda sort pretty').split(' ');
  var heardCommon = {}; HEARD_COMMON.forEach(function (w) { heardCommon[w] = 1; });
  function heardWords(s) {
    return String(s || '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').map(function (w) {
      if (w.length > 5 && /ing$/.test(w)) w = w.slice(0, -3);
      else if (w.length > 5 && /[^e]ed$/.test(w)) w = w.slice(0, -2);
      else if (w.length > 3 && /ies$/.test(w)) w = w.slice(0, -3) + 'y';
      else if (w.length > 4 && /(?:sh|ch|x|ss|z)es$/.test(w)) w = w.slice(0, -2);
      else if (w.length > 4 && /[^su]s$/.test(w)) w = w.slice(0, -1);
      return w;
    }).filter(function (w) { return w.length >= 3 && !heardStop[w] && !/^\d+$/.test(w); });
  }
  /**
   * heard: { text, lines: [{ t, text }] }; entries: the show's episodes [{ season, number, name, about }].
   * opts.seasons: seasons the show's other files turned out to be in (their episodes get a little extra).
   * opts.ignore: words said in most of the show's episodes (its opening: "who are the Mythbusters…"), left out.
   * → { entry, score, margin, words: [the telling words, best first], line: the sentence that shows it } or null.
   */
  function matchHeard(heard, entries, opts) {
    opts = opts || {};
    var rawSaid = heardWords(heard && heard.text);
    var said = opts.ignore ? rawSaid.filter(function (w) { return !opts.ignore[w]; }) : rawSaid;
    if (said.length < 8 || !entries || !entries.length) return null;
    var saidSet = {}, saidTf = {}, saidPairs = {}, at = {}, rawPairs = {};
    said.forEach(function (w, k) { saidSet[w] = 1; saidTf[w] = (saidTf[w] || 0) + 1; (at[w] = at[w] || []).push(k); if (k) saidPairs[said[k - 1] + ' ' + w] = 1; });
    rawSaid.forEach(function (w, k) { if (k) rawPairs[rawSaid[k - 1] + ' ' + w] = 1; });
    // Length-bucketed spoken words for fast 1-edit fuzzy matching of rare proper nouns (character/villain/place names).
    var saidByLen = {};
    Object.keys(saidTf).forEach(function (w) { if (w.length >= 5) (saidByLen[w.length] || (saidByLen[w.length] = [])).push(w); });
    // Two words of a title said close together (within a few words): the title itself, not chance.
    var close = function (a, b) { return (at[a] || []).some(function (i) { return (at[b] || []).some(function (j) { return i !== j && Math.abs(i - j) <= 4; }); }); };
    // A show-wide common word ("test" on MythBusters) is ignored on its own, but still counts when said
    // right next to another, non-ignored word of the same title ("drug test" for "Poppy-Seed Drug Test").
    var titleAdj = function (name, w) {
      for (var k = 0; k < name.length; k++) {
        if (name[k] !== w) continue;
        if (k > 0 && saidSet[name[k - 1]] && rawPairs[name[k - 1] + ' ' + w]) return true;
        if (k + 1 < name.length && saidSet[name[k + 1]] && rawPairs[w + ' ' + name[k + 1]]) return true;
      }
      return false;
    };
    var docs = entries.map(function (e) {
      var name = heardWords(e.name), about = heardWords(e.about), set = {}, pairs = {}, namePairs = {};
      about.forEach(function (w) { set[w] = Math.max(set[w] || 0, 1); });
      // A word of the title counts double when another word of the title is said with it (or it's the whole title).
      name.forEach(function (w, k) {
        var paired = name.some(function (x) { return x !== w && close(w, x); }) ||
          (k > 0 && rawPairs[name[k - 1] + ' ' + w] && (saidSet[name[k - 1]] || saidSet[w])) ||
          (k + 1 < name.length && rawPairs[w + ' ' + name[k + 1]] && (saidSet[name[k + 1]] || saidSet[w]));
        set[w] = name.length === 1 || paired ? 2 : Math.max(set[w] || 0, 1);
        if (k) namePairs[name[k - 1] + ' ' + w] = 1;
      });
      [name, about].forEach(function (ws) { ws.forEach(function (w, k) { if (k) pairs[ws[k - 1] + ' ' + w] = 1; }); });
      var aboutSet = {}; about.forEach(function (w) { aboutSet[w] = 1; });
      return { e: e, set: set, pairs: pairs, namePairs: namePairs, len: Object.keys(set).length, name: name, about: aboutSet };
    });
    var df = {};
    docs.forEach(function (d) { Object.keys(d.set).forEach(function (w) { df[w] = (df[w] || 0) + 1; }); });
    var N = docs.length, avg = docs.reduce(function (a, d) { return a + d.len; }, 0) / N || 1;
    // How telling a word is: words in many of the show's descriptions (its hosts, "test", "myth") count for
    // next to nothing, however often they're said.
    var floor = 0.35 * Math.log(N + 1);
    var ss = opts.seasons || [], agreed = ss.length >= 5 && Math.max.apply(null, ss) - Math.min.apply(null, ss) <= 1;
    var idf = function (w) { return Math.max(0, Math.log((N + 1) / ((df[w] || 0) + 0.5)) - floor) * (heardCommon[w] ? 0.35 : 1); };
    var rareCap = Math.max(4, N * 0.08), fuzzyCap = Math.max(3, N * 0.02);
    var scored = docs.map(function (d) {
      var sc = 0, hits = [], ab = 0;
      Object.keys(d.set).forEach(function (w) {
        var exact = !!saidSet[w] || !!(opts.ignore && opts.ignore[w] && titleAdj(d.name, w));
        var cnt = exact ? (saidTf[w] || 1) : 0;
        var fuzzy = false;
        // 1-edit fuzzy match ONLY for long rare proper nouns / coined words ("Skulker"/"Sculker", "Technus"/"Teknus"),
        // requiring same first letter and >= 7 chars so common 6-letter English words ("breath"/"breast") never collide.
        if (!exact && w.length >= 7 && !heardCommon[w] && (df[w] || 0) <= Math.min(2, fuzzyCap) && !(opts.ignore && opts.ignore[w])) {
          var w0 = w.charAt(0);
          for (var L = w.length - 1; L <= w.length + 1; L++) {
            var arr = saidByLen[L];
            if (!arr) continue;
            for (var ai = 0; ai < arr.length; ai++) {
              if (arr[ai].charAt(0) === w0 && editDist(w, arr[ai], 1) <= 1) { cnt += saidTf[arr[ai]]; fuzzy = true; }
            }
          }
        }
        if (!cnt) return;
        var v = idf(w); if (v <= 0.05) return;
        // Gentle sublinear TF boost ONLY for exact rare 5+ letter plot words (never common cast/setting words,
        // never 4-letter generic nouns like "pump", and never stacking on 1-word titles like "Treats!").
        var isRare = !fuzzy && w.length >= 5 && !heardCommon[w] && (df[w] || 0) <= rareCap;
        var isSingleTitle = d.name.length === 1 && d.name[0] === w;
        var tfBoost = isRare && !isSingleTitle && cnt > 1 ? Math.min(1.35, 1 + 0.18 * Math.log2(cnt)) : 1;
        var wv = v * tfBoost * (fuzzy ? 0.85 : 1);
        sc += wv * d.set[w]; hits.push({ w: w, v: wv * d.set[w] });
        if (d.about[w]) ab += wv;
      });
      Object.keys(d.pairs).forEach(function (p) {
        var ps = p.split(' ');
        var ok = saidPairs[p] || (d.namePairs[p] && rawPairs[p] && (saidSet[ps[0]] || saidSet[ps[1]]));
        if (ok) sc += 1.5 * (idf(ps[0]) + idf(ps[1])) / 2;
      });
      // Long descriptions share more words by chance (short ones aren't helped: an episode with only a title
      // would otherwise win on one or two common words).
      sc = sc / Math.max(1, 0.6 + 0.4 * d.len / avg);
      ab = ab / Math.max(1, 0.6 + 0.4 * d.len / avg);
      // The show's other files are in these seasons: this file very likely is too (or next to them).
      // (All the more when five or more of them agree on a season or two: season 13's "Flights of Fantasy" isn't in a folder
      // of MythBusters' first season, however much flying the airline-toilet myth has in it.)
      if (opts.seasons && opts.seasons.length) { var f = opts.seasons.some(function (n) { return Math.abs(n - d.e.season) <= 1; }) ? 1.3 : agreed ? 0.5 : 0.75; sc *= f; ab *= f; }
      return { d: d, score: sc, about: ab, hits: hits.sort(function (a, b) { return b.v - a.v; }) };
    }).sort(function (a, b) { return b.score - a.score; });
    // (opts.explain: the best few with their scores and words, for tuning.)
    if (opts.explain) return scored.slice(0, 4).map(function (x) { return { name: x.d.e.name, season: x.d.e.season, number: x.d.e.number, score: Math.round(x.score * 10) / 10, words: x.hits.slice(0, 8).map(function (h) { return h.w + ':' + h.v.toFixed(1); }) }; });
    var best = scored[0], second = scored[1] || { score: 0 };
    // Characters say ordinary words that happen to be in a title ("Good evening, ladies and gentlemen" isn't "Ladies and
    // Gentlemen, Meet Max Modem!"; "the best Cirque I've ever been to" isn't "The Best Lazy Day Ever"). So the answer
    // has to rest mostly on what the episode is about (two fifths of the evidence at least), unless most of its title
    // was heard.
    var heardTitle = function (d) {
      var tw = d.name.filter(function (w, k, a) { return a.indexOf(w) === k; });
      var saidW = function (w) { return !!saidSet[w] || !!(opts.ignore && opts.ignore[w] && titleAdj(d.name, w)); };
      if (tw.length && tw.filter(saidW).length >= Math.max(2, Math.ceil(tw.length * 0.75))) return true;
      // ...or one whole part of it said word for word, if that's no everyday phrase: Mythbusters' titles list their
      // myths ("Explosive Decompression, Frog Giggin', Rear Axle"), and "as we test the myth of explosive decompression"
      // names that episode even where the list has no description.
      var part = String(d.e.name).split(/[,;:&!?()]+|\s[-–]\s/).some(function (pt) {
        var pw = heardWords(pt);
        if (pw.length < 2 || pw.some(function (w) { return heardCommon[w]; })) return false;
        return (at[pw[0]] || []).some(function (i) { return pw.every(function (w, k) { return said[i + k] === w; }); });
      });
      // ...or two of its unusual words ("hic", "boom" for Dora's "Hic-Boom-Ohhh"): only everyday words of a title, said in
      // passing, need the description's backing.
      return part || tw.filter(function (w) { return saidW(w) && !heardCommon[w]; }).length >= 2;
    };
    var titleHeard = !!(best && heardTitle(best.d));
    // A clear winner: well ahead of the next (a little less far ahead will do when the evidence is strong, or when its
    // title was said and the next one's wasn't: "We came to visit the three little piggies" is 8.6 for "Three Little
    // Piggies", 6.1 for "ABC Animals" from "open", "came" and "animal").
    var lead = best && best.score >= 20 && best.hits.length >= 3 ? 1.4 : titleHeard && second.d && !heardTitle(second.d) ? 1.3 : 1.6;
    if (!best || best.score < 4 || best.hits.length < 2 || best.score < second.score * lead) return null;
    if (!titleHeard && best.about < best.score * 0.4) return null;
    var words = best.hits.slice(0, 8).map(function (h) { return h.w; });
    // The sentence that shows it best.
    var line = '', lineScore = 0;
    ((heard && heard.lines) || []).forEach(function (l) {
      var ws = heardWords(l.text), v = 0, seen = {};
      // (Each word once; a word of the title counts double.)
      ws.forEach(function (w) { if (best.d.set[w] && !seen[w]) { seen[w] = 1; v += idf(w) * best.d.set[w]; } });
      if (v > lineScore) { lineScore = v; line = l; }
    });
    return { entry: best.d.e, titled: titleHeard, score: Math.round(best.score * 10) / 10, margin: Math.round(best.score / Math.max(0.1, second.score) * 10) / 10, words: words, line: line ? { t: line.t, text: String(line.text).slice(0, 220) } : null,
      // The runners-up ("season x number" and score): a file whose name gives one of them keeps its name (see resolveEpisode).
      alts: scored.slice(1, 4).filter(function (x) { return x.score > 0; }).map(function (x) { return { key: x.d.e.key || x.d.e.season + 'x' + x.d.e.number, score: Math.round(x.score * 10) / 10 }; }) };
  }

  // inSeason: the episodes of the season the file's name gives and the seasons either side (lists don't agree on
  // where seasons start: TVmaze's SpongeBob season 8 is everyone else's 7). A card from further away counts only
  // when it's read almost perfectly: otherwise the best title of those seasons (when one is read well enough).
  var OTHER_SEASON = 0.85;
  // A reading this good is clear enough to overrule a file's name that gives matching titles and numbers (see resolveFrom).
  var CLEAR_READ = 0.85;
  // notTitle: words this show puts on screen in many of its videos that were never their title (its credits, "Story By
  // Jennifer Keene", learned while reading; see otherCardWords). They're left out of the readings, so "Story" can't
  // pass for "Storm" ("Imperfect Storm") — except where a title has that word itself ("Bee Story"), which still counts
  // for it once more of that title is read too.
  function matchCardText(texts, entries, near, show, inSeason, notTitle) {
    var nt = null;
    (Array.isArray(notTitle) ? notTitle : []).forEach(function (w) { if (typeof w === 'string' && w) (nt = nt || {})[w] = 1; });
    var res = matchCardTextAll(texts, entries, near, show, nt);
    if (!res || !inSeason || !inSeason.length || inSeason.indexOf(res.entry) >= 0 || res.score >= OTHER_SEASON) return res;
    return matchCardTextAll(texts, inSeason, near && near.filter(function (e) { return inSeason.indexOf(e) >= 0; }), show, nt);
  }
  function matchCardTextAll(texts, entries, near, show, nt) {
    // Only words from `nt` that actually occur in these readings can affect the match; keying the cache by those
    // avoids invalidating every earlier video's cached readings each time `notTitle` learns a new word.
    var activeNt = null, ntKey = '';
    if (nt) {
      var rawArr = Array.isArray(texts) ? texts : [texts];
      var present = {};
      for (var ti = 0; ti < rawArr.length; ti++) {
        var rw = cardWords(rawArr[ti]);
        for (var wi = 0; wi < rw.length; wi++) if (nt[rw[wi]]) present[rw[wi]] = 1;
        var lt = letterized(rawArr[ti]);
        if (lt) { var lw = cardWords(lt); for (var li = 0; li < lw.length; li++) if (nt[lw[li]]) present[lw[li]] = 1; }
      }
      var aks = Object.keys(present);
      if (aks.length) { aks.sort(); activeNt = present; ntKey = '\u0002' + aks.join(' '); }
    }
    var key = JSON.stringify(texts) + '\u0002' + listKey(entries || []) + '\u0002' + (near ? listKey(near) : '-') + '\u0002' + (show || '') + ntKey;
    if (cardMemo.has(key)) {
      var hit = cardMemo.get(key);
      return hit && { entry: entries[hit.i], score: hit.score, longer: hit.l >= 0 ? entries[hit.l] : null, lead: hit.lead, words: hit.words };
    }
    var res = matchCardTextNow(texts, entries, near, show, activeNt);
    // "SpongeBob SquarePants" on the logo is one letter-pair away from the episode "SpongeBob SpareParts": a
    // reading that fits the show's name at least as well as the title is the logo, not that episode's card.
    var fit = function (name) {
      var t = squash(name);
      return Math.min.apply(null, (Array.isArray(texts) ? texts : [texts]).map(function (x) { return fuzzyFind(t, squash(x)) / t.length; }).concat([1]));
    };
    if (res && show && !afterShowName(res.entry.name, show) && titleSimilarity(res.entry.name, show) >= 0.6) {
      if (fit(show) <= fit(res.entry.name)) res = null;
    }
    // ...and the same for one long word of the show's name, alone on the logo ("SpongeBob" is two letters from the
    // 1-minute "SpongeGod"): a reading that fits that word at least as well as a one-word title is the logo.
    // (Only a one-word title, and never one with that word in it: "SpongeBob's Last Stand" is no logo.)
    var own = res ? cardWords(res.entry.name).filter(function (w) { return !CARD_STOP[w]; }) : [];
    if (res && show && own.length === 1 && !afterShowName(res.entry.name, show)) {
      cardWords(show).filter(function (w) { return w.length >= 6 && !own.some(function (o) { return o.indexOf(w) === 0; }); }).forEach(function (w) {
        if (res && titleSimilarity(res.entry.name, w) >= 0.6 && fit(w) <= fit(res.entry.name)) res = null;
      });
    }
    // A title whose only real words are the show's own ("To SquarePants or Not to SquarePants") is on the logo at the end
    // of every opening: it's that title only when the whole of it is read, letter for letter, small words and all.
    if (res && show && own.length && own.every(function (w) { return cardWords(show).indexOf(w) >= 0; }) && fit(res.entry.name) > 0.15) res = null;
    if (cardMemo.size > 20000) cardMemo.clear();
    cardMemo.set(key, res && { i: entries.indexOf(res.entry), score: res.score, l: res.longer ? entries.indexOf(res.longer) : -1, lead: res.lead, words: res.words });
    return res;
  }
  // Opening credits ("Story by Jon Colton Barry", "Storyboards by …", "Created by …") are read on the frames around a
  // title card. Their words aren't part of any title, and "Story" or "Written" in them made titles like "Bee Story"
  // seem read: from the credit's first word to the end of its line is left out. (Slips: "Storvbsards By".)
  var CREDIT_LINE = /\b(?:s[tr][o0er]r[a-z]*|brery|writ[a-z]*|direct[a-z]*|creat[a-z]*|develop[a-z]*|produc[a-z]*|teleplay|music|animat[a-z]*|supervis[a-z]*|executive|starring|voices?)\b[^\n]{0,30}?\bb[yv]\b[^\n]*/gi;
  function dropCredits(x) { return String(x || '').replace(CREDIT_LINE, ' ').replace(/\bst[o0e]r[vyi]\s?b[o0a][a-z]{1,4}s?\b[^\n]*/gi, ' '); } // ("Storyboard directors Casey…": no "by", read as "Karate Star")
  // What one video read on screen besides its titles (credits that slip past the above, a logo, the channel's mark):
  // the words of its readings that aren't in the titles found in it, each once. Those read like this in many of a
  // show's videos are its usual words (matchCardText's notTitle). (Words of 4 letters or more: shorter ones are mostly
  // specks read as letters, "pry", "ree", in every jumble.)
  function otherCardWords(readings, titles) {
    var theirs = {}, out = {};
    (titles || []).forEach(function (n) { cardWords(n).forEach(function (w) { theirs[w] = 1; }); });
    (readings || []).forEach(function (x) { cardWords(x).forEach(function (w) { if (w.length >= 4 && w.length <= 20 && /^[a-z]+$/.test(w) && !CARD_STOP[w] && !theirs[w]) out[w] = 1; }); });
    return Object.keys(out);
  }
  // A title that starts with the show's name ("Phineas and Ferb Get Busted!", "Phineas and Ferb's Quantum Boogaloo"):
  // the words after it. The show's name is on its logo and on many of its titles, so only the rest tells them apart.
  function afterShowName(name, show) {
    var sw = cardWords(show), nw = cardWords(name);
    if (!sw.length || nw.length <= sw.length || sw.some(function (w, i) { return nw[i] !== w && !(i === sw.length - 1 && nw[i] === w + 's'); })) return null;
    var rest = nw.slice(sw.length).join(' ');
    return squash(rest).length >= 5 ? rest : null;
  }
  // A reading without the show's usual words (nt), except those of the title it's held against (own).
  function dropUsual(x, nt, own) {
    return x.split(/(\s+)/).map(function (c) { var ws = cardWords(c); return ws.length && ws.every(function (w) { return nt[w] && !own[w]; }) ? ' ' : c; }).join('');
  }
  // How many of a list's titles have each word (memoised per list).
  var wordCounts = new WeakMap();
  function titleWordCounts(entries) {
    var c = wordCounts.get(entries);
    if (c) return c;
    c = {};
    entries.forEach(function (e) { if (e.number != null) cardWords(e.name).filter(function (w, i, a) { return a.indexOf(w) === i; }).forEach(function (w) { c[w] = (c[w] || 0) + 1; }); });
    wordCounts.set(entries, c);
    return c;
  }
  // The word a rough reading has to show for a title to count (null: none needed). Words many of the show's titles
  // share ("Krusty" is in 14 SpongeBob titles, "Bikini Bottom" in 16) are on screen all the time too (the Krusty Krab's
  // sign), so they can't tell one title from another:
  //  - read only as a likeness letter for letter (none of its words read): the title's rarest word, when it's clearly
  //    rarer than another of its words (the logo's jumble is 0.6 like "Night Light", with no "Light" in it; "Bucket"
  //    and "Sweet" are about as common, so "BuekeT Bucket" is enough for "Bucket Sweet Bucket");
  //  - its words read, but only common ones: its rarest word, when that one isn't common.
  function wordNeeded(top, entries) {
    var c = titleWordCounts(entries || []), n = function (w) { return c[w] || 0; };
    // (A title that starts with the show's name is judged by the rest: see afterShowName.)
    var ws = cardWords(top.judged || top.entry.name).filter(function (w, i, a) { return a.indexOf(w) === i && !CARD_STOP[w] && w.length >= 4; });
    if (ws.length < 2) return null;
    var common = Math.max(6, Math.round((entries || []).length / 100));
    var rarest = ws.slice().sort(function (x, y) { return n(x) - n(y) || y.length - x.length; })[0];
    if (!top.ws) { var most = Math.max.apply(null, ws.map(n)); return most >= 3 && n(rarest) * 2 <= most ? rarest : null; }
    // (Read means read as a word: a long word's loose likeness somewhere in a jumble ("Clarinetland" in the readings of a
    // door sign saying "SQUIDWARD") doesn't count.)
    var read = ws.filter(function (w) { return wordHit(w, top.tokens || [], null) === 1; });
    if (n(rarest) < common && read.length && read.every(function (w) { return n(w) >= common; })) return rarest;
    // A title resting on a character's name, read roughly ("SOUIDWRRD'S" on that door sign), while its own word got only
    // the part credit of a few letters in the right order: that word has to be there after all.
    if (wordHit(rarest, top.tokens || [], top.blob) === 1) return null;
    var strong = ws.filter(function (w) { return w !== rarest && wordHit(w, top.tokens || [], top.blob) === 1; });
    // (Every word it rests on a common one: "THAT ... FEELING" read cleanly is That Sinking Feeling, "Sinking" unread.)
    var least = Math.min.apply(null, strong.map(n));
    return strong.length && least >= 3 && n(rarest) * 2 <= least ? rarest : null;
  }
  function shortTitleRead(top) {
    var ws = cardWords(top.judged || top.entry.name).filter(function (w) { return !CARD_STOP[w]; });
    if (!ws.length || ws.some(function (w) { return w.length > 3; })) return true;
    return (top.clean || []).some(function (x) {
      var rw = cardWords(x);
      if (rw.length > ws.length + 3) return false;
      // (Two thirds of its words, each exactly or one letter off ("Sp: Day"), and at least half of them exactly: the "vs."
      // of "vs. The Big One" may be too small to read.)
      var exact = ws.filter(function (w) { return rw.indexOf(w) >= 0; }).length;
      var found = ws.filter(function (w) { return rw.some(function (t) { return t === w || (t.length >= 2 && Math.abs(t.length - w.length) <= 1 && editDist(w, t, 1) <= 1); }); }).length;
      return exact * 2 >= ws.length && found * 3 >= ws.length * 2;
    });
  }
  // Was it read? As a word (see wordHit, without the loose likeness across readings), or letter for letter inside one
  // reading with at most a third of it wrong.
  function rarestRead(top, entries) {
    var w = wordNeeded(top, entries);
    if (!w || wordHit(w, top.tokens || [], null) === 1) return true;
    return (top.s || []).some(function (x) { return fuzzyFind(w, x) <= Math.floor(w.length / 3); });
  }
  // A title read letter for letter (one slip at most), from the start of one of a reading's words on.
  function startsAWord(name, clean) {
    var t = squash(name);
    return (clean || []).some(function (x) {
      var ws = cardWords(x);
      for (var k = 0; k < ws.length; k++) {
        var s = ws.slice(k).join('');
        for (var L = t.length - 1; L <= t.length + 1; L++) if (L > 0 && s.length >= L && editDist(t, s.slice(0, L), 1) <= 1) return true;
      }
      return false;
    });
  }
  // Lettering read with digits for letters ("G00 600 Eas" for "Goo Goo Gas"): the same reading with them as letters.
  // Only a reading that mixes them inside a word (a real number, "20,000", stays as it is), and only short numbers.
  var DIGIT_LETTER = { 0: 'o', 1: 'l', 5: 's', 6: 'g', 8: 'b' };
  function letterized(x) {
    var s = String(x || '');
    var y = s.replace(/(^|\s)\(([A-Za-z]{2,})/g, '$1C$2');
    if (/[a-z][0-9]|[0-9][a-z]/i.test(y)) {
      y = y.replace(/[A-Za-z0-9]+/g, function (tok) {
        return /[A-Za-z]/.test(tok) || tok.length <= 4 ? tok.replace(/[01568]/g, function (d) { return DIGIT_LETTER[d]; }) : tok;
      });
    }
    return y !== s ? y : null;
  }
  // Fast view-aware helpers used by matchCardTextNow .
  function cleanHitFast(w, view) {
    var cached = view.chCache.get(w);
    if (cached !== undefined) return cached;
    var res = view.tokenSet.has(w);
    if (!res && w.length >= 5) {
      var byLen = view.tokensByLen;
      outer: for (var L = w.length - 1; L <= w.length + 1; L++) {
        var arr = byLen[L];
        if (!arr) continue;
        for (var i = 0; i < arr.length; i++) if (editDist(w, arr[i], 1) <= 1) { res = true; break outer; }
      }
    }
    view.chCache.set(w, res);
    return res;
  }
  function wordHitFast(w, view) {
    var cached = view.whCache.get(w);
    if (cached !== undefined) return cached;
    var res = 0;
    if (view.tokenSet.has(w)) {
      res = 1;
    } else if (w.length <= 5 || CARD_EVERYDAY[w]) {
      var same = view.tokensByLen[w.length];
      if (same) {
        if (w.length >= 5) {
          for (var i = 0; i < same.length; i++) if (editDist(w, same[i], 1) <= 1) { res = 1; break; }
        } else if (w.length === 4) {
          for (var j = 0; j < same.length; j++) if (editDist(w, same[j], 1) <= 1) { res = 'weak'; break; }
        }
      }
    } else {
      var cap = w.length <= 8 ? 2 : 3, bestD = 99, byLen = view.tokensByLen;
      var lo = Math.max(1, w.length - cap - 1), hi = w.length + cap + 1;
      for (var L = lo; L <= hi; L++) {
        var arr = byLen[L];
        if (!arr) continue;
        for (var k = 0; k < arr.length; k++) {
          var d = editDist(w, arr[k], cap + 1);
          if (d < bestD) { bestD = d; if (bestD <= cap) break; }
        }
        if (bestD <= cap) break;
      }
      if (bestD > cap && view.blob) bestD = Math.min(bestD, fuzzyFindCodes(codes(w), view.blob) + 1);
      res = bestD <= cap ? 1 : bestD <= Math.floor(w.length * 0.45) ? 1 - bestD / w.length : 0;
    }
    view.whCache.set(w, res);
    return res;
  }
  // How much of a title's words appear in what was read. Readings of the same frame are pooled: one version may catch
  // "SPONGEBOB'S", another "LAST", another "STAND". A title of only everyday words never counts on those alone (signs say
  // "ORDER HERE"); a one-word title has to stand out: read on its own, or in at least two readings. found (optional): the
  // title's real words that were read are added to it, to compare two titles' evidence.
  function wordScoreFast(f, view, found) {
    var ws = f.wsUniq, realIdx = f.realIdx, realLen = realIdx.length;
    if (!f.totalWeight || !realLen || f.everydaySingle) return 0;
    var byLen = view.tokensByLen;
    if (realLen === 1) {
      var j1 = realIdx[0], w1 = ws[j1];
      if (w1.length < 4) {
        // Very short single-word/numeric titles ("13", "Ugh", "Fly"): require an exact standalone token match
        // (never fuzzy/substring) seen cleanly on its own or across 2+ distinct readings.
        if (!view.tokenSet.has(w1)) return 0;
        var sHomeSrc = {}, sHomeCount = 0, sAlone = false;
        var sPerR = view.perReading, sPerSrc = view.cleanSrc, sAlnumOk = view.cleanAlnumOk;
        for (var sri = 0; sri < sPerR.length; sri++) {
          var srt = sPerR[sri];
          if (srt.indexOf(w1) >= 0) {
            var ssk = sPerSrc ? sPerSrc[sri] : sri;
            if (!sHomeSrc[ssk]) { sHomeSrc[ssk] = 1; sHomeCount++; }
            if (!sAlone && srt.length <= 2 && sAlnumOk[sri]) sAlone = true;
          }
        }
        if (!sAlone && sHomeCount < 2) return 0;
        var sGot = w1.length;
        for (var ssi = 0; ssi < ws.length; ssi++) {
          if (ssi === j1) continue;
          var ssh = wordHitFast(ws[ssi], view);
          if (ssh > 0) sGot += ssh;
        }
        if (found) found.push(w1);
        return sGot / f.totalWeight;
      }
      if (w1.length <= 5) {
        var h5 = wordHitFast(w1, view);
        if (!h5 || h5 === 'weak') return 0;
      } else if (w1.length <= 8) {
        var close = false;
        outerC: for (var Lc = w1.length - 1; Lc <= w1.length + 1; Lc++) {
          var ac = byLen[Lc];
          if (!ac) continue;
          for (var ic = 0; ic < ac.length; ic++) if (editDist(w1, ac[ic], 1) <= 1) { close = true; break outerC; }
        }
        if (!close) {
          var toks = view.tokens;
          for (var it = 0; it < toks.length; it++) if (toks[it].length > w1.length && toks[it].indexOf(w1) >= 0) { close = true; break; }
        }
        if (!close) return 0;
      } else {
        var cap1 = Math.floor(w1.length / 4), ok9 = false;
        outer9: for (var L9 = w1.length - cap1; L9 <= w1.length + cap1; L9++) {
          var a9 = byLen[L9];
          if (!a9) continue;
          for (var i9 = 0; i9 < a9.length; i9++) if (editDist(w1, a9[i9], cap1) <= cap1) { ok9 = true; break outer9; }
        }
        if (!ok9) return 0;
      }
      var h1 = wordHitFast(w1, view);
      if (!(h1 >= 0.5)) return 0;
      if (!(h1 >= 1 && w1.length >= 4 && (cleanHitFast(w1, view) || ws.length === 1 || w1.length >= 9))) return 0;
      var homeSrc = {}, homeCount = 0, alone = false;
      var perR = view.perReading, perSrc = view.cleanSrc, alnumOk = view.cleanAlnumOk;
      for (var ri = 0; ri < perR.length; ri++) {
        var rt = perR[ri], hr = wordHit(w1, rt);
        if (hr === 1 || hr === 'weak' || hr >= 0.5) {
          var sk = perSrc ? perSrc[ri] : ri;
          if (!homeSrc[sk]) { homeSrc[sk] = 1; homeCount++; }
          if (!alone && rt.length <= (ws.length === 1 && w1.length <= 4 ? 1 : 3) && rt.indexOf(w1) >= 0 && alnumOk[ri]) alone = true;
        }
      }
      if (!alone && homeCount < 2) return 0;
      var got1 = h1 * w1.length;
      for (var si = 0; si < ws.length; si++) {
        if (si === j1) continue;
        var sh = wordHitFast(ws[si], view);
        if (sh > 0) got1 += sh;
      }
      if (found) found.push(w1);
      return got1 / f.totalWeight;
    }
    // 2+ real words: check if adjacent real words were read concatenated without a space ("GARAGESALE", "BITTERREUNIONS").
    var joinedHit = null;
    if (f.adjPairs && f.adjPairs.length) {
      for (var ji = 0; ji < f.adjPairs.length; ji++) {
        var jp = f.adjPairs[ji], cat = jp.cat, okJ = view.tokenSet.has(cat);
        if (!okJ && cat.length >= 8) {
          for (var Lj = cat.length - 1; Lj <= cat.length + 1 && !okJ; Lj++) {
            var aj = byLen[Lj];
            if (!aj) continue;
            for (var kj = 0; kj < aj.length; kj++) if (editDist(cat, aj[kj], 1) <= 1) { okJ = true; break; }
          }
        }
        if (okJ) { (joinedHit || (joinedHit = {}))[jp.a] = 1; joinedHit[jp.b] = 1; }
      }
    }
    // 2+ real words: unless a 9+ letter real word exists (or a joined pair matched), strong requires at least one 4+ letter real word with cleanHit.
    if (!f.hasLen9Real && !joinedHit) {
      var hasClean = false, rg4 = f.realGe4;
      for (var g = 0; g < rg4.length; g++) if (cleanHitFast(rg4[g], view)) { hasClean = true; break; }
      if (!hasClean) return 0;
    }
    var hit = new Array(ws.length);
    var hitsSoFar = 0, rem = realLen, hasWeak = false, ord = f.realCheckOrder;
    for (var oi = 0; oi < realLen; oi++) {
      var idx = ord[oi], hv = (joinedHit && joinedHit[idx]) ? 1 : wordHitFast(ws[idx], view);
      hit[idx] = hv;
      rem--;
      if (hv === 'weak') { hitsSoFar++; hasWeak = true; }
      else if (hv >= 0.5) hitsSoFar++;
      if (hitsSoFar + rem < 2) return 0;
    }
    if (hasWeak) {
      var perR2 = view.perReading;
      for (var wi = 0; wi < realLen; wi++) {
        var ridx = realIdx[wi];
        if (hit[ridx] !== 'weak') continue;
        var promoted = false;
        for (var rj = 0; rj < perR2.length && !promoted; rj++) promoted = weakBacked(ws, ridx, perR2[rj]);
        hit[ridx] = promoted ? 1 : 0;
      }
    }
    // Deduplicate tokens across real words (longest first).
    var used = {}, lenOrd = f.realLenOrder;
    for (var li = 0; li < lenOrd.length; li++) {
      var i2 = lenOrd[li];
      if (!(hit[i2] >= 0.5)) continue;
      var w2 = ws[i2], cap2 = w2.length <= 5 ? 1 : w2.length <= 8 ? 2 : 3;
      var lo2 = Math.max(1, w2.length - cap2), hi2 = w2.length + cap2;
      var anyMine = false, bestFree = null, bestFreeD = 99;
      for (var L2 = lo2; L2 <= hi2; L2++) {
        var a2 = byLen[L2];
        if (!a2) continue;
        for (var k2 = 0; k2 < a2.length; k2++) {
          var tk = a2[k2], d2 = editDist(w2, tk, cap2);
          if (d2 <= cap2) {
            anyMine = true;
            if (!used[tk] && d2 < bestFreeD) { bestFreeD = d2; bestFree = tk; }
          }
        }
      }
      if (!anyMine) continue;
      if (bestFree === null) { hit[i2] = 0; continue; }
      used[bestFree] = 1;
      for (var La = bestFree.length - 1; La <= bestFree.length + 1; La++) {
        var aa = byLen[La];
        if (aa) for (var ka = 0; ka < aa.length; ka++) if (!used[aa[ka]] && oneWordTwice(aa[ka], bestFree, ws, view.perReading)) used[aa[ka]] = 1;
      }
    }
    var got = 0, strong = false, hits = 0;
    for (var ri2 = 0; ri2 < realLen; ri2++) {
      var i3 = realIdx[ri2], w3 = ws[i3], cr = hit[i3];
      if (cr >= 1 && w3.length >= 4 && ((joinedHit && joinedHit[i3]) || cleanHitFast(w3, view) || w3.length >= 9)) strong = true;
      if (cr >= 0.5) hits++;
      if (cr > 0) got += cr * w3.length;
    }
    if (!strong || hits < 2) return 0;
    for (var si2 = 0; si2 < f.stopIdx.length; si2++) {
      var i4 = f.stopIdx[si2], sh2 = wordHitFast(ws[i4], view);
      if (sh2 > 0) got += sh2;
    }
    if (found) {
      for (var fi2 = 0; fi2 < realLen; fi2++) {
        var i5 = realIdx[fi2];
        if (hit[i5] >= 0.5) found.push(ws[i5]);
      }
    }
    return got / f.totalWeight;
  }
  // Precompute normalized title tables once per (entries, show) so matchCardTextNow doesn't re-normalize 600+ titles per frame.
  var prepCache = new WeakMap();
  function prepEntries(entries, show) {
    var byShow = prepCache.get(entries);
    if (!byShow) { byShow = {}; prepCache.set(entries, byShow); }
    var sk = show || '';
    if (byShow[sk]) return byShow[sk];
    var list = [], formCount = 0;
    (entries || []).forEach(function (e) {
      if (e.number == null) return;
      var names = [e.name], ci = e.name.indexOf(': ');
      if (ci > 0 && squash(e.name.slice(ci + 2)).length >= 8) names.push(e.name.slice(ci + 2));
      var rest = show && afterShowName(e.name, show);
      if (rest) names = [rest];
      var forms = [];
      names.forEach(function (name) {
        var t = squash(name);
        if (t.length < 2) return;
        var ws = cardWordsRaw(name);
        var wsUniq = ws.filter(function (w, i, a) { return a.indexOf(w) === i; });
        var realIdx = [], stopIdx = [], realGe4 = [], hasLen9Real = false, totalWeight = 0;
        for (var i = 0; i < wsUniq.length; i++) {
          var w = wsUniq[i];
          if (CARD_STOP[w]) { stopIdx.push(i); totalWeight += 1; }
          else {
            realIdx.push(i);
            totalWeight += w.length;
            if (w.length >= 4) realGe4.push(w);
            if (w.length >= 9) hasLen9Real = true;
          }
        }
        // Adjacent real words (both >= 4 chars) that OCR can fuse without a space ("GARAGESALE").
        var adjPairs = [];
        for (var ai = 0; ai + 1 < ws.length; ai++) {
          var wa = ws[ai], wb = ws[ai + 1];
          if (wa.length >= 4 && wb.length >= 4 && !CARD_STOP[wa] && !CARD_STOP[wb] && wa !== wb) {
            adjPairs.push({ a: wsUniq.indexOf(wa), b: wsUniq.indexOf(wb), cat: wa + wb });
          }
        }
        var everydaySingle = realIdx.length > 0 && realIdx.every(function (idx) { return !!CARD_EVERYDAY[wsUniq[idx]]; });
        // Check cheap short/everyday words before 6+ letter words (which may run fuzzyFind on blob).
        var realCheckOrder = realIdx.slice().sort(function (x, y) {
          var wx = wsUniq[x], wy = wsUniq[y];
          var cx = wx.length <= 5 || CARD_EVERYDAY[wx] ? 0 : 1;
          var cy = wy.length <= 5 || CARD_EVERYDAY[wy] ? 0 : 1;
          return cx - cy || wx.length - wy.length;
        });
        var realLenOrder = realIdx.slice().sort(function (x, y) { return wsUniq[y].length - wsUniq[x].length; });
        var oneWord = ws.filter(function (w) { return w.length >= 2 && (!CARD_STOP[w] || CARD_SHORT[w]); }).length <= 1;
        forms.push({
          fid: formCount++,
          name: name, t: t, tc: codes(t), ws: ws, wsUniq: wsUniq, realIdx: realIdx, stopIdx: stopIdx,
          realGe4: realGe4, hasLen9Real: hasLen9Real, everydaySingle: everydaySingle, totalWeight: totalWeight,
          adjPairs: adjPairs.length ? adjPairs : null,
          realCheckOrder: realCheckOrder, realLenOrder: realLenOrder,
          oneWord: oneWord, maxShort: t.length + Math.max(2, Math.round(t.length * 0.3)), ffCache: new Map()
        });
      });
      var eSq = squash(e.name);
      if (forms.length) list.push({ e: e, eSq: eSq, eSqLen: eSq.length, eWords: cardWordsRaw(e.name), forms: forms });
    });
    list.formCount = formCount;
    list.xHits = new Map();
    byShow[sk] = list;
    return list;
  }
  // For one squashed reading string `x`, find every form in `prepped` with sub >= 0.7 (memoised per prepped list).
  function getXHits(prepped, x) {
    var rec = prepped.xHits.get(x);
    if (rec !== undefined) return rec;
    var multi = null, single = null;
    for (var pi = 0; pi < prepped.length; pi++) {
      var forms = prepped[pi].forms;
      for (var fi = 0; fi < forms.length; fi++) {
        var f = forms[fi];
        if (f.oneWord && x.length > f.maxShort) continue;
        // Very short titles (2-3 chars, e.g. "13", "Ugh") only match via exact standalone wordScoreFast or whole-reading equality,
        // never as a loose substring inside a longer reading ("episode130" or "laugh").
        var tLen = f.t.length;
        var sc;
        if (tLen <= 3) {
          sc = x === f.t ? 1 : 0;
        } else {
          var d = fuzzyFindCodes(f.tc, x);
          sc = tLen <= 5 && d > 0 ? 0 : 1 - d / tLen;
        }
        if (sc >= 0.7) {
          var item = { fid: f.fid, sc: sc };
          if (f.oneWord) (single || (single = [])).push(item);
          else (multi || (multi = [])).push(item);
        }
      }
    }
    rec = { multi: multi, single: single };
    if (prepped.xHits.size > 20000) prepped.xHits.clear();
    prepped.xHits.set(x, rec);
    return rec;
  }
  function matchCardTextNow(texts, entries, near, show, nt) {
    var raw = Array.isArray(texts) ? texts : [texts];
    // If multiple readings of this frame contain an opening credit line ("Story By Jim Bernstein & Jon Colton Barry"),
    // collect the crew words from those credit lines so garbled readings of the same credit line in other variants
    // (where "Story By" itself was misread) don't turn a writer's surname ("Barry" -> "porry"/"perey") into a title.
    var creditHits = 0, creditBag = [];
    raw.forEach(function (x) {
      var ms = String(x || '').match(CREDIT_LINE);
      if (ms) {
        creditHits++;
        ms.forEach(function (m) {
          var names = m.replace(/^.*?\bb[yv]\b/i, '');
          cardWords(names).forEach(function (w) { if (w.length >= 4 && !CARD_STOP[w] && creditBag.indexOf(w) < 0) creditBag.push(w); });
        });
      }
    });
    var all = raw.map(dropCredits), allSrc = raw.map(function (_, i) { return i; });
    all.slice().forEach(function (x, i) { var lt = letterized(x); if (lt) { all.push(lt); allSrc.push(i); } });
    if (creditHits >= 2 && creditBag.length) {
      // Strip readings that are mostly the same garbled credit names (even when "By" was misread).
      var frameNt = nt ? Object.assign({}, nt) : {};
      all.forEach(function (x) {
        cardWords(x).forEach(function (w) {
          if (w.length >= 4 && creditBag.some(function (cw) { return Math.abs(cw.length - w.length) <= 1 && editDist(cw, w, 1) <= 1; })) frameNt[w] = 1;
        });
      });
      nt = frameNt;
    }
    // A title card reads as a few words. A busy picture reads as a long jumble, and the more
    // jumble there is, the easier it is for a title to "appear" by chance. So long readings only
    // count for long words read exactly; the looser comparisons use the short readings.
    // (Judged on all it read: leaving the show's usual words out mustn't make a jumble pass for a clean reading.)
    var noisy = all.map(function (x) { return cardWordsRaw(x).length > 14; });
    var readAs = function (own) {
      var some = nt ? all.map(function (x) { return dropUsual(x, nt, own); }) : all;
      var clean = [], cleanSrc = [], cleanAlnumOk = [];
      for (var ci2 = 0; ci2 < some.length; ci2++) if (!noisy[ci2]) {
        var rraw = some[ci2];
        clean.push(rraw); cleanSrc.push(allSrc[ci2]);
        if (!rraw) cleanAlnumOk.push(true);
        else {
          var nonSp = rraw.replace(/\s+/g, '').length, alnum = rraw.replace(/[^a-z0-9]/gi, '').length;
          cleanAlnumOk.push(cardWordsRaw(rraw).length <= 3 && (!nonSp || alnum >= nonSp * 0.65));
        }
      }
      var sRaw = clean.map(squash), s = [], seenS = {}, shortS = [], seenShort = {};
      for (var si3 = 0; si3 < sRaw.length; si3++) {
        var sv = sRaw[si3];
        if (sv.length >= 3 && !seenS[sv]) { seenS[sv] = 1; s.push(sv); }
        if (sv.length >= 2 && cardWordsRaw(clean[si3]).length <= 3 && !seenShort[sv]) { seenShort[sv] = 1; shortS.push(sv); }
      }
      var tokens = [], seenTok = {};
      var perReading = clean.map(function (x) { return cardWordsRaw(x).filter(function (w) { return w.length >= 2; }); });
      perReading.forEach(function (ws) { ws.forEach(function (w) { if (!seenTok[w]) { seenTok[w] = 1; tokens.push(w); } }); });
      some.filter(function (x, i) { return noisy[i]; }).forEach(function (x) { cardWordsRaw(x).forEach(function (w) { if (w.length >= 6 && !seenTok[w]) { seenTok[w] = 1; tokens.push(w); } }); });
      var tokenSet = new Set(tokens), tokensByLen = {};
      for (var ti2 = 0; ti2 < tokens.length; ti2++) {
        var tk2 = tokens[ti2], tl2 = tk2.length;
        (tokensByLen[tl2] || (tokensByLen[tl2] = [])).push(tk2);
      }
      return {
        clean: clean, cleanSrc: cleanSrc, cleanAlnumOk: cleanAlnumOk, s: s, shortS: shortS,
        tokens: tokens, tokenSet: tokenSet, tokensByLen: tokensByLen, perReading: perReading,
        blob: s.join(' '), whCache: new Map(), chCache: new Map()
      };
    };
    // Most titles have none of the show's usual words: they share one reading; the few that do get their own.
    var views = { '': readAs({}) };
    if (!nt && !views[''].s.length && !views[''].tokens.length) return null;
    var nearSet = near && near.length ? new Set(near) : null;
    var prepped = prepEntries(entries || [], show);
    var scored = [];
    var defaultView = views[''];
    // Pre-aggregate sparse sub >= 0.7 hits per form for a view (avoids scanning every form × every reading string).
    var getSubMap = function (view) {
      if (view.subMap !== undefined) return view.subMap;
      var m = new Map();
      var sArr = view.s, shArr = view.shortS;
      for (var si = 0; si < sArr.length; si++) {
        var x = sArr[si], hits = getXHits(prepped, x).multi;
        if (!hits) continue;
        for (var hi = 0; hi < hits.length; hi++) {
          var it = hits[hi], prev = m.get(it.fid);
          if (!prev || it.sc > prev.sc) m.set(it.fid, { sc: it.sc, len: x.length, from: x });
        }
      }
      for (var si2 = 0; si2 < shArr.length; si2++) {
        var x2 = shArr[si2], hits2 = getXHits(prepped, x2).single;
        if (!hits2) continue;
        for (var hi2 = 0; hi2 < hits2.length; hi2++) {
          var it2 = hits2[hi2], prev2 = m.get(it2.fid);
          if (!prev2 || it2.sc > prev2.sc) m.set(it2.fid, { sc: it2.sc, len: x2.length, from: x2 });
        }
      }
      view.subMap = m;
      return m;
    };
    var defaultSubMap = getSubMap(defaultView);
    for (var pi = 0; pi < prepped.length; pi++) {
      var pe = prepped[pi], e = pe.e;
      var view = defaultView, subMap = defaultSubMap, hasUsual = false, its = null;
      if (nt) {
        var ews = pe.eWords;
        for (var ui = 0; ui < ews.length; ui++) {
          if (nt[ews[ui]]) {
            if (!its) its = {};
            its[ews[ui]] = 1;
            hasUsual = true;
          }
        }
        if (hasUsual) {
          var vKey = '';
          for (var ui2 = 0; ui2 < ews.length; ui2++) if (its[ews[ui2]]) vKey = vKey ? vKey + ' ' + ews[ui2] : ews[ui2];
          view = views[vKey] || (views[vKey] = readAs(its));
          subMap = getSubMap(view);
        }
      }
      var clean = view.clean, s = view.s, shortS = view.shortS, tokens = view.tokens, blob = view.blob;
      var nearOne = !!(nearSet && nearSet.has(e));
      var top1 = null;
      for (var fi = 0; fi < pe.forms.length; fi++) {
        var f = pe.forms[fi], name = f.name, t = f.t, tc = f.tc, tLen = t.length;
        // Letters in a row, spaces ignored: only trusted when it's a near-perfect fit (long garbage can
        // otherwise look like a long title), else the word-by-word score decides.
        var sub = 0, subIn = 0, subFrom = null;
        if (nearOne) {
          var poolS = f.oneWord ? shortS : s;
          var ffCache = f.ffCache, oneW = f.oneWord, maxSh = f.maxShort;
          for (var si = 0; si < poolS.length; si++) {
            var x = poolS[si];
            if (oneW && x.length > maxSh) continue;
            var sc;
            if (tLen <= 3) {
              sc = x === t ? 1 : 0;
            } else {
              var d = ffCache.get(x);
              if (d === undefined) {
                d = fuzzyFindCodes(tc, x);
                if (ffCache.size > 12000) ffCache.clear();
                ffCache.set(x, d);
              }
              sc = 1 - d / tLen;
              if (tLen <= 5 && d > 0) sc = 0; // short titles ("Suds", "Texas") must be exact
            }
            if (sc > sub) { sub = sc; subIn = x.length; subFrom = x; }
          }
        } else {
          var sh = subMap.get(f.fid);
          if (sh) { sub = sh.sc; subIn = sh.len; subFrom = sh.from; }
        }
        // Titles near where this file should be are a small, likely pool: there the letters-in-a-row
        // score counts as before. Anywhere else the words themselves have to show up.
        var seenWords = null;
        var ws = wordScoreFast(f, view, null);
        // Two weaker signs together: some words show up, and the whole title is close letter for
        // letter ("MeR mid WAN BaRanclEboy TV" ≈ "Mermaid Man and Barnacle Boy IV").
        // Very short titles (2-3 chars, e.g. "13", "Ugh") must pass the strict exact-token wordScoreFast bar,
        // never a lone noisy substring hit.
        var best = tLen <= 3 ? ws : Math.max(sub >= 0.8 || nearOne || (ws > 0 && sub >= 0.7) ? sub : 0, ws);
        if (best <= 0) continue;
        // A title with one of the show's usual words in it ("Bee Story", where every video reads "Story By …") keeps that
        // word, but is only that title when more of it is read too: another of its words, or all of it letter for letter.
        // Else the credit that no longer passes for "Imperfect Storm" would pass for "Bee Story".
        if (hasUsual && sub < 0.8 && f.ws.some(function (w) { return its[w]; })) {
          var others = f.ws.filter(function (w) { return !CARD_STOP[w] && !its[w]; });
          if (!others.some(function (w) { return !!wordHitFast(w, view); })) best = 0;
        }
        if (best <= 0) continue;
        seenWords = [];
        if (ws > 0) wordScoreFast(f, view, seenWords);
        // (subIn: how long the reading was that the title's letters were found in, for the check below.)
        if (!top1 || best > top1.score) top1 = { entry: e, eSq: pe.eSq, eSqLen: pe.eSqLen, eWords: pe.eWords, score: best, ws: ws, scattered: subIn > tLen * 1.25, tokens: tokens, words: seenWords, s: s, blob: blob, clean: clean, judged: name, from: subFrom };
      }
      if (top1) scored.push(top1);
    }
    scored.sort(function (a, b) { return b.score - a.score || b.eSqLen - a.eSqLen; });
    var top = scored[0], next = scored[1];
    if (!top) return null;
    // A title inside a longer one ("Unfair Science Fair" in "Unfair Science Fair Redux (Another Story)"): when words
    // only the longer one has were read ("Redux"), and it fits about as well, it's the longer one.
    var longer = scored.filter(function (o) {
      return o !== top && o.score >= top.score - 0.15 && o.eSq.indexOf(top.eSq) >= 0 &&
        o.words.some(function (w) { return top.eWords.indexOf(w) < 0; });
    })[0];
    if (longer) { top = longer; next = scored.filter(function (o) { return o !== longer; })[0]; }
    // "Mermaid Man and Barnacle Boy" vs "... II": same words; prefer the one the text fits best,
    // but don't call it a win if a different title is about as good.
    var rival = next && top.eSq.indexOf(next.eSq) < 0 && next.eSq.indexOf(top.eSq) < 0 ? next : scored.filter(function (o) {
      return o !== top && top.eSq.indexOf(o.eSq) < 0 && o.eSq.indexOf(top.eSq) < 0;
    })[0];
    // Titles near where this file should be (by its number) need less; anywhere else, more.
    var isNear = near && near.indexOf(top.entry) >= 0;
    // (How long the part of the title that was judged is: "Phineas and Ferb Get Busted" is judged by "Get Busted" alone, a
    // short title, which a credits jumble near it, "Segey Bu Sayler", was 0.61 like.)
    var judged = squash(top.judged || top.entry.name);
    var long = judged.length >= 10;
    var need = isNear ? (long ? 0.5 : 0.62) : (long ? 0.6 : 0.7);
    var margin = isNear ? 0.08 : 0.15;
    // Only a loose letter-for-letter likeness, and not one of the title's words seen: needs more
    // ("ae So ZENON ~¥) 0) TC" is not "As Seen on TV").
    if (!top.ws && isNear) need = Math.max(need, 0.6);
    // A short title with none of its words read, its letters scattered through a longer smudge ("pd i to ps TY A rs" is
    // 0.67 like "Flop Starz"; "& 4 rg Jig A; ESLER we NL" is 0.64 like "Got Game?"), is chance: the likeness has to be
    // clearer. (A short rough reading that's little more than the title, "P a kto" for "Plankton!", is another matter.)
    if (!top.ws && top.scattered && judged.length <= 12) need = Math.max(need, 0.7);
    // ...and one found only by running the end of one word into the next ("amine) Wigs" holds "newigs", one letter from
    // "New Digs") is chance too: a short title has to be there nearly letter for letter, starting where a word starts.
    if (!top.ws && top.scattered && judged.length < 10 && !startsAWord(top.judged || top.entry.name, top.clean)) return null;
    // ...and a short title none of whose words were read, read only roughly, needs a word read that begins as it does: a
    // rough reading still starts right ("P a kto" for "Plankton!"), a jumble seldom does ("1% rE wr Pgs" is 0.64 like
    // "New Digs", a frame after a fade on Fungus Among Us's card).
    // (The reading its letters were found in: another reading of the frame with a word that happens to begin so doesn't count.
    // One word read as long as the title and mostly like it is a reading of it, first letter wrong or not: "CARNORM" is
    // Earworm's card.)
    var fromIt = (top.clean || []).filter(function (x) { return top.from && squash(x) === top.from; });
    var oneWordOf = fromIt.some(function (x) { return cardWords(x).length === 1 && Math.abs(squash(x).length - judged.length) <= 1; }) && top.score >= 0.7;
    // A zero-word loose match (< 0.72) from pure symbol soup (< 65% alphanumeric and no 4+ letter word,
    // e.g. "boo. tr — T— Zr ——— a —" looking 60% like "Boat Smarts") is noise, not a title card.
    if (!top.ws && !oneWordOf && top.score < 0.72 && fromIt.length && fromIt.every(function (x) {
      var nonSp = x.replace(/\s+/g, '').length, alnum = x.replace(/[^a-z0-9]/gi, '').length;
      return !/[A-Za-z]{4,}/.test(x) && nonSp > 0 && alnum < nonSp * 0.65;
    })) return null;
    if (!top.ws && !oneWordOf && judged.length < 10 && top.score < CLEAR_READ && !(fromIt.length ? fromIt : top.clean || []).some(function (x) {
      return cardWords(letterized(x) || x).concat(cardWords(x)).some(function (w) { return w.charAt(0) === judged.charAt(0); });
    })) return null;
    // A loose near-match with none of its words read (score < 0.65) where not even the first real word's starting
    // letter appears in the reading ("i bye NANCY NF Z" is 0.60 like "House Fancy"; "Patchy the Pirate Presents" is
    // 0.61 like "The Inmates of Summer") is chance — unless a long word of the title was read cleanly ("PiNeApple").
    var realWords = cardWords(top.judged || top.entry.name).filter(function (w) { return !CARD_STOP[w]; });
    var firstReal = realWords[0] || judged;
    var hasLongHit = realWords.some(function (w) { return w.length >= 6 && cleanHit(w, top.tokens || []); });
    if (!top.ws && !oneWordOf && !hasLongHit && top.score < 0.65 && !(fromIt.length ? fromIt : top.clean || []).some(function (x) {
      return cardWords(letterized(x) || x).concat(cardWords(x)).some(function (w) { return w.charAt(0) === firstReal.charAt(0); });
    })) return null;
    // ...and a title made of only a few different letters, repeated ("Choo Choo": c, h, o), all the more: those
    // turn up in any jumble ("oo… Coup… hg oot" is 0.63 like it). Without one of its words read, it has to be
    // close letter for letter.
    var letters = {}; squash(top.entry.name).split('').forEach(function (c) { letters[c] = 1; });
    if (!top.ws && Object.keys(letters).length <= 5) need = Math.max(need, 0.8);
    if (top.score < need) return null;
    // A title's words that many of the show's titles share ("Krusty" is in 14 SpongeBob titles, "Bikini Bottom" in 16)
    // are also on screen all the time (the Krusty Krab's sign). A rough reading has to show the word that tells this
    // title apart: "THE KRYST;- RAB" (the sign) looks like "The Krusty Plate" letter for letter, but has no "Plate".
    if (top.score < CLEAR_READ && !rarestRead(top, entries)) return null;
    // Reading only everyday words ("HAPPY BIRTHDAY" on a banner) isn't enough for a longer title that has a
    // distinctive word still unread ("Happy Birthday, Isabella").
    if (top.ws && top.score < CLEAR_READ && top.words.length && top.words.every(function (w) { return !!CARD_EVERYDAY[w]; })) {
      if (cardWords(top.judged || top.entry.name).some(function (w) { return !CARD_STOP[w] && !CARD_EVERYDAY[w]; })) return null;
    }
    // A title of only short words ("Pat No Pay") turns up by chance inside a jumble ("… [ pan Pay 4 row …" on Patchy the
    // Pirate's opening): it counts only read in a short reading that's little more than the title, every word in it.
    if (!shortTitleRead(top)) return null;
    // A rival whose every word read is also one of this title's, with more of this title's words read besides ("Bee
    // Story" from "Story", next to "...Science Fair Redux (Another Story)"), is no real alternative.
    if (rival && rival.words.length && top.words.length >= rival.words.length + 2 && rival.words.every(function (w) { return top.words.indexOf(w) >= 0; })) rival = null;
    // ...nor is one that only looks alike letter for letter, none of its words read, next to a title with three or more
    // of its words read ("Bee Story" in "...(Another Story)").
    if (rival && !rival.ws && top.words.length >= 3) rival = null;
    if (rival && top.score - rival.score < margin && top.score < 0.9) return null;
    // Another title shares most of the words ("The Battle of Bikini Bottom", "The Curse of Bikini Bottom"): the
    // word that tells them apart has to be read cleanly, not just guessed from a near miss ("BetTo").
    // (A near-only letter rival with zero words read, e.g. "The Krusty Plate" against a clear "The Krusty Sponge", isn't one.)
    if (rival && rival.score >= 0.5 && (rival.ws > 0 || top.score < CLEAR_READ)) {
      var theirs = cardWords(rival.entry.name), own = cardWords(top.entry.name).filter(function (w) { return !CARD_STOP[w] && theirs.indexOf(w) < 0; });
      if (own.length && own.length < cardWords(top.entry.name).filter(function (w) { return !CARD_STOP[w]; }).length &&
        !own.some(function (w) { return cleanHit(w, top.tokens); })) return null;
    }
    // A title that's the start of a longer one ("Unfair Science Fair", "Unfair Science Fair Redux (Another Story)"): the
    // rest may just not have been read yet (the scanner then looks again a moment later).
    var tq = top.eSq, longerE = null;
    for (var li2 = 0; li2 < prepped.length; li2++) {
      var pe2 = prepped[li2];
      if (pe2.e !== top.entry && pe2.eSqLen > tq.length + 3 && pe2.eSq.indexOf(tq) === 0) { longerE = pe2.e; break; }
    }
    return { entry: top.entry, score: Math.round(top.score * 100) / 100, longer: longerE,
      // How far ahead of the next-best title it is, and how many of its words were read.
      lead: Math.round((top.score - (rival ? rival.score : 0)) * 100) / 100, words: top.words.length };
  }

  return { CLEAR_READ: CLEAR_READ, heardWords: heardWords, matchCardText: matchCardText, matchHeard: matchHeard, otherCardWords: otherCardWords, squash: squash };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = create;
  else root.ShelfCardMatch = create;
})(this);
