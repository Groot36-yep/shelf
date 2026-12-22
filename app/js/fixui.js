/*
 * Shelf — fixing which episodes a file holds: quick picks (one click or key), adding, changing and removing an episode,
 * splitting a video, and opening the Inspect window on it.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfFix = function (app) {
  'use strict';
  var $ = app.$, P = app.P, busy = app.busy, byNumber = app.byNumber, canLook = app.canLook,
    cardsForCached = app.cardsForCached, countOf = app.countOf, current = app.current, el = app.el, epCode = app.epCode,
    episodeRows = app.episodeRows, fmtClock = app.fmtClock, inRow = app.inRow, itemById = app.itemById,
    linkedVideo = app.linkedVideo, listFor = app.listFor, nameFor = app.nameFor, native = app.native,
    needsReview = app.needsReview, nextToCheck = app.nextToCheck, notTitleOf = app.notTitleOf, on = app.on,
    pad2 = app.pad2, readCardsOf = app.readCardsOf, render = app.render, resolveShow = app.resolveShow,
    select = app.select, showRun = app.showRun, toast = app.toast, undo = app.undo, work = app.work, workErr = app.workErr;

  // ---------- Quick picks: fixing a file in one click (or one key) ----------
  // From the show's own episode list, the few answers that are likeliest when Shelf isn't sure: the whole
  // half-hour this cartoon aired in, one long episode (a double-length special), just the first cartoon,
  // the half-hours either side. Picking one moves on to the next file that needs you.
  var quickFor = { id: null, picks: [] };
  function samePick(a, b) { return a.length === b.length && a.every(function (e, k) { return e.season === b[k].season && e.number === b[k].number; }); }
  function quickPicks(v, rows, list) {
    // label: the episodes ("S01E04–E05 Bubblestand & Ripped Pants"); hint: why it's offered, in two or three words.
    var picks = [], add = function (label, es, hint) {
      if (!es || !es.length || samePick(es, rows) || picks.some(function (p) { return samePick(p.entries, es); })) return;
      picks.push({ label: label, hint: hint || '', entries: es });
    };
    var first = rows[0], season = first.season;
    var seasonList = list.filter(function (e) { return e.season === season && e.number != null; }).sort(function (a, b) { return a.number - b.number; });
    var at = seasonList.findIndex(function (e) { return e.number === first.number; });
    var code = function (es) { return epCode(es[0]) + (es.length > 1 ? '–E' + pad2(es[es.length - 1].number) : ''); };
    // Long next to the season's usual episode (a list that gives every cartoon the half-hour's length has none),
    // and aired on its own: one that shares its half-hour is just listed wrong (TVmaze has "Squid's Day Off" at 30).
    var lens = seasonList.map(function (e) { return e.runtime || 0; }).filter(Boolean).sort(function (a, b) { return a - b; });
    var usual = lens.length ? lens[lens.length >> 1] : 11;
    var groups = P.halfHourGroups(seasonList);
    var long = function (e) {
      return e && e.runtime && e.runtime >= Math.max(18, usual * 1.4) && groups.some(function (g) { return g.length === 1 && g[0] === e; });
    };
    if (v.segmented) {
      var gi = groups.findIndex(function (g) { return g.some(function (e) { return e.number === first.number; }); });
      // The file's own number, read as the Nth half-hour of the season (how most half-hour files are numbered).
      var n0 = v.parsed && v.parsed.episode, hh = n0 && groups[n0 - 1];
      var near = [first.number].concat(hh ? [hh[0].number] : []);
      var dist = function (e) { return Math.min.apply(null, near.map(function (x) { return Math.abs(e.number - x); })); };
      // The file holds one long episode (a double-length special): the nearest one, or any when the season has
      // only a few.
      var allLong = seasonList.filter(long);
      var longs = allLong.filter(function (e) { return dist(e) <= 12 || allLong.length <= 3; }).sort(function (a, b) { return dist(a) - dist(b); });
      var say = function (es) { return code(es) + ' ' + P.joinNames(es); };
      if (rows.length > 1 && long(rows[0])) add(say([rows[0]]), [rows[0]], 'one long episode');
      if (hh && hh !== groups[gi]) add(say(hh), hh, 'what the name says');
      if (gi >= 0) add(say(groups[gi]), groups[gi], 'aired together');
      if (longs[0]) add(say([longs[0]]), [longs[0]], 'one long episode');
      if (rows.length > 1 && !long(rows[0])) add(say([rows[0]]), [rows[0]], 'just the first');
      if (gi > 0) add(say(groups[gi - 1]), groups[gi - 1], 'half-hour before');
      if (gi >= 0 && groups[gi + 1]) add(say(groups[gi + 1]), groups[gi + 1], 'half-hour after');
    } else if (at >= 0) {
      if (rows.length > 1) add(epCode(rows[0]) + ' ' + rows[0].name, [rows[0]], 'just the first');
      else if (seasonList[at + 1] && (!v.minutes || v.minutes >= 36)) add(code([first, seasonList[at + 1]]) + ' ' + first.name + ' & ' + seasonList[at + 1].name, [seasonList[at], seasonList[at + 1]], 'two episodes');
      if (seasonList[at - 1]) add(epCode(seasonList[at - 1]) + ' ' + seasonList[at - 1].name, [seasonList[at - 1]], 'episode before');
      if (seasonList[at + 1]) add(epCode(seasonList[at + 1]) + ' ' + seasonList[at + 1].name, [seasonList[at + 1]], 'episode after');
    }
    return picks.slice(0, 4);
  }
  function paintQuickPicks(item, v, rows) {
    var box = $('epQuick'), out = $('epQuickList'), c = current(v);
    var wanted = item.status !== 'done' && !v.split && c && rows.length && (needsReview(item) || !item.confirmed && v.episode && v.episode.how !== 'card' && v.episode.how !== 'title');
    quickFor = { id: item.id, picks: [] };
    if (!wanted) { box.hidden = true; return; }
    listFor(c).then(function (list) {
      if (app.selectedId !== item.id) return;
      var picks = quickPicks(v, rows, list);
      quickFor = { id: item.id, picks: picks };
      box.hidden = !picks.length;
      out.replaceChildren.apply(out, picks.map(function (p, k) {
        return el('button', { type: 'button', class: 'ep-quick-btn', title: 'Press ' + (k + 1), onclick: function () { usePick(item, k); } },
          [el('kbd', { text: String(k + 1) }), el('span', { text: p.label })].concat(p.hint ? [el('em', { class: 'hint', text: p.hint })] : []));
      }));
    }, function () { box.hidden = true; });
  }
  function usePick(item, k) {
    var p = quickFor.id === item.id && quickFor.picks[k];
    if (!p) return false;
    var v = linkedVideo(item) || item;
    useEntries(v, p.entries, 'Saved: ' + p.label + '.').then(function () {
      // On to the next file that needs you, so a whole season can be settled from the keyboard.
      if (!needsReview(item) && app.items.some(needsReview)) nextToCheck();
    });
    return true;
  }
  // A pick from the Needs-you card (it has its own picks; the card moves on to the next file by itself).
  function usePickEntries(item, p) {
    useEntries(linkedVideo(item) || item, p.entries, 'Saved: ' + p.label + '.');
  }

  // You chose these episodes for one file.
  function useEntries(v, es, msg) {
    undo.remember('the episodes for “' + v.name + '”');
    var clean = es.map(function (e) { return { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: e.card != null ? e.card : null }; });
    // (In the order they play, which can differ from the list's: the name's numbers are the run they make.)
    var srt = byNumber(clean), first = srt[0], last = srt[srt.length - 1];
    v.manualEp = { season: first.season, number: first.number, end: inRow(srt) && last.number > first.number ? last.number : null, name: P.joinNames(clean), entries: clean };
    v.split = null; v.confirmed = true;
    var c = current(v);
    return (c ? work('Updating the name…', function () { return resolveShow(c); }).then(render, workErr) : Promise.resolve()).then(function () { if (msg) toast(msg); });
  }
  // The episode listed after this one (for "Two Episodes").
  function nextEntry(list, e) {
    var l = list.filter(function (x) { return x.number != null; });
    var i = l.findIndex(function (x) { return x.season === e.season && x.number === e.number; });
    return i >= 0 && l[i + 1] ? l[i + 1] : null;
  }
  // One episode, or more than one: always yours to say.
  function setCount(item, count) {
    var v = linkedVideo(item) || item, c = current(v);
    if (!c) return;
    var rows = episodeRows(v, item).map(function (e) { return Object.assign({}, e); });
    if (count === 'one') { useEntries(v, [rows[0]], 'Saved: one episode.'); return; }
    if (rows.length > 1 && !v.split) return;
    listFor(c).then(function (list) {
      var nx = nextEntry(list, rows[rows.length - 1]);
      if (!nx) { toast('There’s no next episode in the list. Use Change… to pick one.'); return; }
      useEntries(v, rows.concat([{ season: nx.season, number: nx.number, name: nx.name, runtime: nx.runtime || null }]), 'Added ' + epCode(nx) + ' ' + nx.name + '. Wrong one? Click Change.');
    });
  }
  function removeEntry(v, i) {
    var rows = episodeRows(v).filter(function (e, k) { return k !== i; });
    if (rows.length) useEntries(v, rows, 'Removed.');
  }
  // "Change" on one episode row: pick it from the show's list.
  function changeEntry(v, i, anchor) {
    var c = current(v); if (!c) return;
    listFor(c).then(function (list) {
      var rows = episodeRows(v).map(function (e) { return Object.assign({}, e); });
      ShelfEditor.browse(anchor, {
        list: list, marked: [rows[i]], season: rows[i] ? rows[i].season : null, title: rows.length > 1 ? 'Which episode is part ' + (i + 1) + '?' : 'Which episode is this file?',
        onPick: function (x) {
          rows[i] = { season: x.season, number: x.number, name: x.name, runtime: x.runtime || null, card: rows[i] ? rows[i].card : null };
          useEntries(v, rows, 'Changed to ' + epCode(x) + ' ' + x.name);
        }
      });
    });
  }
  // "+ Add Another Episode": pick one from the show's list.
  function addEntry(v, anchor) {
    var c = current(v); if (!c) return;
    listFor(c).then(function (list) {
      var rows = episodeRows(v).map(function (e) { return Object.assign({}, e); });
      var last = rows[rows.length - 1];
      ShelfEditor.browse(anchor, {
        list: list, marked: rows, season: last ? last.season : null, title: 'Add an episode that’s also in this file',
        onPick: function (x) {
          if (rows.some(function (e) { return e.season === x.season && e.number === x.number; })) return;
          rows.push({ season: x.season, number: x.number, name: x.name, runtime: x.runtime || null });
          rows.sort(function (p, q) { return p.season - q.season || p.number - q.number; });
          useEntries(v, rows, 'Added ' + epCode(x) + ' ' + x.name);
        }
      });
    });
  }
  // A video (on this PC or your Plex server) that holds more than one episode and isn't split yet.
  function splittable(item) {
    var v = linkedVideo(item) || item;
    return !!(canLook(v) && v.parsed.isVideo && v.kind === 'episode' && !v.split && item.status !== 'done' && current(v) &&
      episodeRows(v, item).length > 1 && !(v.episode && v.episode.needsSplit)); // (that one already offers to split)
  }
  // Split All: every such video of a show, one file per episode. Asks once, then finds each gap.
  function splitAll(list) {
    if (app.scanning || !list.length) return;
    native.approveSplit(list.map(function (v) { return v.fullPath || v.remote; })).then(function (yes) {
      if (!yes) { toast('Cancelled. Nothing was split.'); return; }
      undo.remember('Split All');
      var job = busy('Finding where to split: 1 of ' + list.length + '…'), done = 0, pieces = 0, failed = 0;
      // (One at a time from the server: they share its one connection.)
      return window.ShelfUtil.pool(list, list.every(function (v) { return v.fullPath; }) ? 4 : 1, function (v, k) {
        job.set('Finding where to split: ' + (k + 1) + ' of ' + list.length + '…');
        return autoSplit(v, episodeRows(v), true).then(function (ok) { if (ok && v.split) { done++; pieces += v.split.pieces.length; } }, function () { failed++; });
      }).then(function () {
        job.done(); render();
        toast((done ? 'Will split ' + done + (done === 1 ? ' file' : ' files') + ' into ' + pieces + ' episodes when you rename. Check any of them with Edit Split…' : 'Nothing was split.') + (failed ? ' Couldn’t find where to split ' + countOf(failed, 'video') + '.' : ''));
      });
    });
  }
  // Split a video into one file per part, finding the gaps between them (no window needed).
  function autoSplit(v, parts, quiet) {
    if (!quiet) undo.remember('splitting “' + v.name + '”');
    var c = current(v);
    var secs0 = (v.minutes || 22) * 60;
    var hints = parts.slice(1).map(function (e, k) {
      if (e.card != null && !e.unplaced) {
        var rd = (v.cards || []).filter(function (r) { return !r.heard && Math.abs(r.t - e.card) < 0.05; })[0];
        return { card: rd && rd.start != null ? rd.start : e.card };
      }
      var prev = parts[k];
      var prevLen = prev && prev.runtime ? (prev.runtime % 15 === 0 ? prev.runtime * 0.75 : prev.runtime) * 60 : null;
      // (From the cartoon before's title card, when one was read there: a cartoon known only by listening has the moment
      // its words were heard instead, anywhere in it. Phineas and Ferb's "Monster of Phineas-n-Ferbenstein" was heard at
      // 4:06, which put the break with "Oil on Candace" at 15:06, and it's at 11:36. Else by the listed lengths, as Edit
      // Split does.)
      var prevRead = prev && prev.card != null && !prev.unplaced && (v.cards || []).some(function (r) { return !r.heard && Math.abs(r.t - prev.card) < 0.05; });
      var allMins = parts.reduce(function (s, e) { return s + (e.runtime || 11); }, 0), uptoMins = parts.slice(0, k + 1).reduce(function (s, e) { return s + (e.runtime || 11); }, 0);
      var est = prevRead && prevLen && prev.card + prevLen < secs0 - 45 ? prev.card + prevLen : secs0 * uptoMins / allMins;
      return { est: est };
    });
    return native.suggestCuts(v.fullPath || v.remote, hints).then(function (res) {
      if (!res) { toast('Cancelled. Nothing was changed.'); return false; }
      var secs = res.secs || secs0;
      var cuts = res.cuts.map(function (g, k) { return g ? g.at : secs * (k + 1) / parts.length; });
      v.split = { pieces: parts.map(function (e, k) {
        return { start: k ? cuts[k - 1] : 0, end: k < parts.length - 1 ? cuts[k] : secs, entry: { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: e.card != null ? e.card : null } };
      }) };
      // (Every cut at a black or silent gap Shelf found, not an even guess.)
      v.split.found = res.cuts.length === parts.length - 1 && res.cuts.every(Boolean);
      v.manualEp = null;
      var g0 = res.cuts[0];
      if (!quiet) toast('Will split into ' + parts.length + ' files' + (g0 ? ' at ' + fmtClock(g0.at) + (g0.why === 'black + silence' ? ' (a black, silent moment)' : '') : '') + '. Check it any time with Edit Split…');
      return c ? resolveShow(c).then(function () { render(); return true; }) : true;
    });
  }

  function openEditor(item, lookFor) {
    var v = linkedVideo(item) || item;
    var c = current(v);
    if (!c || !canLook(v)) return;
    var btn = $('checkEps'); btn.disabled = true;
    var job = busy('Opening the video…');
    var run = showRun(v), at = run.indexOf(v), nextItem = at >= 0 ? run[at + 1] : null;
    var also = at >= 0 ? run.slice(at + 1).map(function (i) { return i.fullPath || i.remote; }) : [];
    listFor(c).then(function (list) {
      return native.openSplit(v.fullPath || v.remote, also).then(function (r) {
        if (!r) { toast('Cancelled. The video wasn’t opened.'); return; }
        var wantSplit = v.wantSplit; v.wantSplit = false;
        var before = undo.snapList(), kept = false;
        var keep = function () { if (!kept) { kept = true; undo.pushStep({ kind: 'list', label: 'your changes in Inspect for “' + v.name + '”', snap: before }); } };
        var how = v.episode ? v.episode.how : 'number';
        var entries = v.episode && v.episode.entries && v.episode.entries.length
          ? v.episode.entries.map(function (e) { return Object.assign({ how: how }, e); })
          : v.episode ? [{ season: v.episode.season, number: v.episode.number, name: v.episode.name, how: how }] : [];
        // Fill in runtimes from the list (used to estimate where episodes change).
        entries.forEach(function (e) { var f = list.filter(function (x) { return x.season === e.season && x.number === e.number; })[0]; if (f) { e.runtime = e.runtime || f.runtime; e.name = e.name || f.name; } });
        ShelfEditor.open({
          native: native, token: r.token, secs: r.secs, fps: r.fps, name: v.name, list: list, remote: !!r.remote,
          entries: entries, cards: cardsForCached(v, list), lookFor: lookFor || null,
          // Whose title card is on the frame at t: what's read there, matched against the show's list (or null).
          readFrame: native.mediaRead ? function (t) {
            return native.mediaRead(r.token, t).then(function (texts) {
              var inSeason = v.parsed && v.parsed.season != null ? list.filter(function (e) { return e.number != null && Math.abs(e.season - v.parsed.season) <= 1; }) : null;
              return texts.length ? P.matchCardText(texts, list, [], c.title, inSeason, notTitleOf(c)) : null;
            });
          } : null,
          readCards: function () {
            if (app.scanning) return Promise.reject(new Error('Shelf is already reading title cards. Try again when it’s done'));
            // (Read again more thoroughly if a quick read found nothing before.)
            return readCardsOf([v], !!v.cards, { noAutoSplit: true, raise: true }).then(function () {
              v._cardsFor = null;
              return { cards: cardsForCached(v, list) };
            });
          },
          onMarks: function (marks, secs) {
            // Your marks count like title cards Shelf read (and beat them). Shelf works the episodes out again.
            keep();
            v.marks = marks; v.secs = secs || v.secs; v.manualEp = null; v.split = null; v._cardsFor = null;
            // ...and teach Shelf where this show's cards are, for its other videos.
            if (v.fullPath && native.learnMarks && c) native.learnMarks(c.title, v.fullPath, (marks || []).map(function (m) { return m.t; })).catch(function () {});
            work('Updating the episodes…', function () { return resolveShow(c); }).then(render, workErr);
          },
          mode: v.split || wantSplit || (v.episode && v.episode.needsSplit) ? 'split' : 'one',
          existing: v.split ? { pieces: v.split.pieces } : null,
          position: run.length > 1 && at >= 0 ? 'File ' + (at + 1) + ' of ' + run.length + ' of this show' : '',
          nextName: nextItem ? nextItem.name : '',
          onNext: nextItem ? function () { select(nextItem.id); openEditor(nextItem); } : null,
          preview: function (mode, ents) { return mode === 'split' ? ents.map(function (e) { return nameFor(v, [e]); }) : [nameFor(v, ents)]; },
          onSave: function (res) {
            keep();
            if (res.mode === 'split') { v.split = { pieces: res.pieces }; toast('Will split into ' + res.pieces.length + ' files when you rename.'); }
            else {
              v.split = null;
              var es = res.entries, last = es[es.length - 1];
              v.manualEp = { season: es[0].season, number: es[0].number, end: last.number > es[0].number ? last.number : null, name: P.joinNames(es), entries: es };
              v.confirmed = true;
              toast('Saved: ' + nameFor(v, es));
            }
            work('Updating the name…', function () { return resolveShow(c); }).then(render, workErr);
          }
        });
      });
    }).catch(function (e) { toast('Couldn’t open the video: ' + e.message); })
      .then(function () { btn.disabled = false; job.done(); });
  }
  on('checkEps', 'click', function () { var item = itemById(app.selectedId); if (item) openEditor(item); });
  on('splitNow', 'click', function () {
    var item = itemById(app.selectedId); if (!item) return;
    var v = linkedVideo(item) || item;
    work('Finding where to split…', function () { return autoSplit(v, episodeRows(v, item)); }).catch(workErr);
  });
  on('splitByHand', 'click', function () {
    var item = itemById(app.selectedId); if (!item) return;
    (linkedVideo(item) || item).wantSplit = true;
    openEditor(item);
  });
  on('clearSplit', 'click', function () { var item = itemById(app.selectedId); var v = item && (linkedVideo(item) || item); if (v) { undo.remember('clearing the split of “' + v.name + '”'); v.split = null; render(); } });
  document.querySelectorAll('#epCount button').forEach(function (b) {
    b.addEventListener('click', function () { var item = itemById(app.selectedId); if (item && b.getAttribute('aria-pressed') !== 'true') setCount(item, b.dataset.count); });
  });
  on('epAdd', 'click', function (ev) { var item = itemById(app.selectedId); if (item) addEntry(linkedVideo(item) || item, ev.currentTarget); });
  render();

  return { quickPicks: quickPicks, paintQuickPicks: paintQuickPicks, usePick: usePick, usePickEntries: usePickEntries,
    useEntries: useEntries, setCount: setCount, removeEntry: removeEntry, changeEntry: changeEntry, splittable: splittable,
    splitAll: splitAll, autoSplit: autoSplit, openEditor: openEditor };
};
