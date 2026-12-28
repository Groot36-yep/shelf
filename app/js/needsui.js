/*
 * Shelf — "Needs you": the one thing to settle, as a plain question with its answers.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfNeeds = function (app) {
  'use strict';
  var $ = app.$, EASE_IN = app.EASE_IN, EASE_OUT = app.EASE_OUT, P = app.P, canLook = app.canLook, choose = app.choose,
    current = app.current, displayOrder = app.displayOrder, el = app.el, epCode = app.epCode, itemById = app.itemById,
    listFor = app.listFor, move = app.move, music = app.music, needsReview = app.needsReview, openDrawer = app.openDrawer,
    pad2 = app.pad2, retryFailed = app.retryFailed, review = app.review, rowParts = app.rowParts, select = app.select,
    settings = app.settings, svgIcon = app.svgIcon, targetsOf = app.targetsOf, videoOf = app.videoOf;

  // ---------- Needs you: the one thing to settle, as a plain question with its answers ----------
  // It follows the file you've selected when that one needs you, else the first one in the list; keys 1–9
  // answer, N goes to the next one, E opens Check Episodes.
  var needsShownId = null, needsAnswers = [], needsOrder = [];
  function needsList() { return displayOrder().filter(function (i) { return needsReview(i) && !(i.parsed.isSubtitle && i.linkTo); }); }
  function questionFor(item) {
    if (item.kind === 'track' && !app.dupeIds[item.id]) return music.question(item);
    var v = videoOf(item), c = current(v), name = c ? c.title : item.parsed.title || item.name;
    var drawer = function (focusSearch) { return function () { select(item.id); openDrawer(); if (focusSearch) setTimeout(function () { $('searchFold').open = true; $('searchInput').focus(); }, 60); }; };
    if (app.dupeIds[item.id]) {
      var twin = app.items.filter(function (o) { return o !== item && app.dupeIds[o.id] && targetsOf(o).some(function (k) { return targetsOf(item).indexOf(k) >= 0; }); })[0];
      return { title: 'Two files would get the same name', text: (twin ? '“' + twin.name + '” would be named the same. ' : '') + 'Pick a different match for one of them, or take one off the list. Nothing is renamed until it’s settled.',
        actions: [{ label: 'Take This One Off the List', run: function () { select(item.id); $('removeBtn').click(); } }].concat(twin ? [{ label: 'Show the Other One', link: true, run: function () { select(twin.id); } }] : []) };
    }
    if (item.status === 'error' && item.needsKey) return { title: 'Movies need a TMDB key', text: 'It’s free from themoviedb.org and takes a minute. Shelf keeps it encrypted on this PC and only ever sends it to TMDB.',
      actions: [{ label: 'Add a Key…', run: function () { app.settingsUi.openSettings('keys', 'keyInput'); } }] };
    if (item.status === 'error') return { title: 'Couldn’t look up “' + (item.parsed.title || item.name) + '”', text: 'Check that this PC is online, then try again.', actions: [{ label: 'Try Again', run: retryFailed }] };
    var disc = item.status === 'nomatch' ? app.discUi().question(item, drawer(true)) : null;
    if (disc) return disc;
    if (item.status === 'nomatch') return { title: 'Shelf couldn’t find “' + (item.parsed.title || item.name) + '”', text: 'Search for it by name. A typo or an extra word in the file name is the usual reason.',
      actions: [{ label: 'Search by Name…', run: drawer(true) }] };
    if (item.showAmbiguous && !item.confirmed) {
      return { title: 'Which ' + (item.kind === 'movie' ? 'movie' : 'show') + ' is this?', text: 'A few have this name. Pick the one this file is.',
        actions: item.candidates.slice(0, 3).map(function (cd, idx) { return { label: cd.title + (cd.year ? ' (' + cd.year + ')' : ''), run: function () { choose(item, idx); } }; })
          .concat([{ label: 'Something Else…', link: true, run: drawer(true) }]) };
    }
    if (v.kind === 'episode' && c && v.segmented && !v.numberSure) {
      return { title: 'Is each ' + c.title + ' file one cartoon, or a half-hour?', text: 'Cartoon shows air two or three short cartoons in each half-hour. Tell Shelf how your files are cut, and it numbers every one of them right.',
        actions: [{ label: 'One Cartoon', run: function () { review.setNumbering(c, 'segments'); } }, { label: 'A Half-Hour', run: function () { review.setNumbering(c, 'halfhours'); } }] };
    }
    var iss = v.kind === 'episode' && c ? app.episodeUi.issueFor(item) : null;
    if (iss) {
      var acts = iss.actions.filter(function (a) { return !/^Inspect/.test(a.label); }).map(function (a) { return { label: a.label, run: a.run, link: a.link, title: a.title }; });
      // "Which episodes are in this file?": what Shelf thinks comes first, to keep with one key.
      var mine = iss.kind === 'check' ? app.episodeUi.episodeRows(v, item) : [];
      if (mine.length) {
        acts.unshift({ label: epCode(mine[0]) + (mine.length > 1 ? '–E' + pad2(mine[mine.length - 1].number) : '') + ' ' + P.joinNames(mine), hint: 'Shelf’s pick',
          run: function () { app.fixUi.useEntries(v, mine.map(function (e) { return Object.assign({}, e); }), 'Saved: ' + P.joinNames(mine) + '.'); } });
      }
      return { title: iss.kind === 'single' && v.episode ? v.episode.name + ': one long episode, or two?' : iss.title, text: iss.text, actions: acts, picks: iss.kind === 'check' };
    }
    var label = rowParts(item).code ? rowParts(item).code + ' ' + rowParts(item).name : name;
    return { title: 'Is this ' + label + '?', text: 'Shelf isn’t sure. ' + (item.kind === 'movie' ? 'If it’s right, say so; if not, search for the right one.' : 'Check the episode, and change it if it’s wrong.'),
      actions: [{ label: 'Yes, That’s Right', run: function () { choose(item, item.choice); } }, { label: 'Change…', run: drawer(item.kind === 'movie') }], picks: item.kind === 'episode' };
  }
  function lift() { $('listWrap').insertBefore($('needs'), $('list').previousElementSibling); }
  function renderNeeds() {
    var box = $('needs'), list = needsList();
    var old = document.querySelector('.row-item.is-asked');
    if (old) old.classList.remove('is-asked');
    if (!list.length) {
      needsAnswers = []; needsOrder = [];
      if (!box.hidden) { var a = move(box, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.98)' }], { duration: 180, easing: EASE_IN }); if (a) a.onfinish = function () { if (!needsList().length) box.hidden = true; }; else box.hidden = true; }
      needsShownId = null;
      return;
    }
    var sel = itemById(app.selectedId);
    var item = sel && list.indexOf(sel) >= 0 ? sel : list.filter(function (i) { return i.id === needsShownId; })[0];
    if (!item) { // the one it was asking about is settled: on to the one after it
      var was = needsOrder.indexOf(needsShownId);
      item = was < 0 ? list[0] : needsOrder.slice(was + 1).concat(needsOrder.slice(0, was)).map(itemById).filter(function (i) { return i && list.indexOf(i) >= 0; })[0] || list[0];
    }
    needsOrder = list.map(function (i) { return i.id; });
    var askedRow = document.querySelector('.row-item[data-id="' + item.id + '"]');
    if (askedRow) { askedRow.classList.add('is-asked'); askedRow.after(box); }
    var at = list.indexOf(item), q = questionFor(item), v = videoOf(item);
    var answers = q.actions.slice();
    var paint = function () {
      needsAnswers = answers.filter(function (a) { return !a.link; });
      var keyed = 0;
      var btns = answers.map(function (a) {
        var key = a.link ? '' : String(++keyed);
        return el('button', { type: 'button', class: 'answer' + (a.link ? ' link' : keyed === 1 && !a.link ? ' primary' : ''), title: a.title || (key ? 'Press ' + key : ''), onclick: function () { a.run(); } },
          [el('span', { text: a.label })].concat(a.hint ? [el('em', { class: 'hint', text: a.hint })] : [], key && keyed <= 9 ? [el('kbd', { text: key })] : []));
      });
      if (canLook(v) && v.parsed.isVideo && v.kind === 'episode' && !app.scanning) btns.push(el('button', { type: 'button', class: 'answer link', title: 'Play the video and see for yourself (E)', onclick: function () { select(item.id); app.fixUi.openEditor(item); } }, [el('span', { text: 'Inspect…' }), el('kbd', { text: 'E' })]));
      actions.replaceChildren.apply(actions, btns);
      box.classList.toggle('is-wide', btns.length > 3 || answers.reduce(function (n, a) { return n + a.label.length; }, 0) > 34);
    };
    // (A small warning mark until there's a picture: the title card it's about, the album cover, or the poster.)
    var thumb = el('div', { class: 'needs-thumb is-icon', 'aria-hidden': 'true' }, [svgIcon(['M12 8v5', 'M12 16.5v.01', 'M10.3 3.9L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'])]);
    var showPic = function (img, poster) { thumb.classList.remove('is-icon'); thumb.classList.toggle('poster', !!poster); thumb.replaceChildren(img); };
    var card = v.episode && (v.episode.entries || []).filter(function (e) { return e.card != null; })[0];
    if (item.kind === 'track') { var mc = music.coverUrl(item); if (mc) mc.then(function (url) { if (url) showPic(el('img', { src: url, alt: '' }), true); }); }
    else if (card && v.fullPath) app.episodeUi.cardFrame(v, card.card, 240).then(function (url) { if (url) showPic(el('img', { src: url, alt: '' })); });
    else if (current(v) && current(v).poster && settings.posters) {
      var warn = thumb.firstChild, pimg = el('img', { src: current(v).poster, alt: '', referrerpolicy: 'no-referrer' });
      pimg.addEventListener('error', function () { thumb.classList.remove('poster'); thumb.classList.add('is-icon'); thumb.replaceChildren(warn); });
      showPic(pimg, true);
    }
    var actions = el('div', { class: 'needs-actions' });
    var go = function (d) { var nx = list[(at + d + list.length) % list.length]; needsShownId = nx.id; select(nx.id); };
    var nav = list.length < 2 ? null : el('span', { class: 'needs-nav', 'aria-label': 'Question ' + (at + 1) + ' of ' + list.length }, [
      el('button', { type: 'button', 'aria-label': 'Previous', title: 'Previous', onclick: function () { go(-1); } }, [svgIcon('M15 6l-6 6 6 6')]),
      el('span', { class: 'pos', text: (at + 1) + ' of ' + list.length }),
      el('button', { type: 'button', 'aria-label': 'Next (N)', title: 'Next (N)', onclick: function () { go(1); } }, [svgIcon('M9 6l6 6-6 6')])
    ]);
    var meta = [item.kind === 'track' ? item.relPath.split('/').slice(-2).join(' / ') : item.name, v.minutes ? Math.round(v.minutes) + ' min' : ''].filter(Boolean).join(', ');
    var changed = needsShownId !== item.id || box.hidden;
    box.replaceChildren(thumb, el('div', { class: 'needs-body' }, [el('div', { class: 'needs-q', text: q.title }), el('div', { class: 'needs-text', text: q.text }),
      el('div', { class: 'needs-foot' }, [el('span', { class: 'needs-file', text: meta, title: item.relPath }), nav].filter(Boolean))]), actions);
    paint();
    // The likeliest answers from the show's own episode list, as one-key answers too.
    if (q.picks && current(v) && !v.split) {
      listFor(current(v)).then(function (eps) {
        if (needsShownId !== item.id) return;
        var picks = app.fixUi.quickPicks(v, app.episodeUi.episodeRows(v, item), eps).slice(0, Math.max(0, 4 - answers.filter(function (a) { return !a.link; }).length));
        picks.forEach(function (p) { answers.splice(answers.length - (answers.length && answers[answers.length - 1].link ? 1 : 0), 0, { label: p.label, hint: p.hint, run: function () { app.fixUi.usePickEntries(item, p); } }); });
        if (picks.length) paint();
      }, function () {});
    }
    var wasHidden = box.hidden;
    box.hidden = false;
    needsShownId = item.id;
    if (wasHidden) move(box, [{ opacity: 0, transform: 'translateY(-6px) scale(0.99)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: EASE_OUT });
    else if (changed) [].slice.call(box.children, 1).forEach(function (n, i) { move(n, [{ opacity: 0, transform: 'translateX(14px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: i * 30, easing: EASE_OUT, fill: 'backwards' }); });
  }
  function answerNeeds(k) {
    var a = needsAnswers[k];
    if (!a || $('needs').hidden) return false;
    // Scrolled out of sight: show it first, so a key never answers a question you can't see.
    var r = $('needs').getBoundingClientRect(), l = $('list').getBoundingClientRect();
    if (r.bottom < l.top + 60 || r.top > l.bottom - 40) { $('needs').scrollIntoView({ block: 'center' }); return true; }
    a.run();
    return true;
  }

  return { get needsShownId() { return needsShownId; }, set needsShownId(v) { needsShownId = v; }, needsList: needsList, lift: lift,
    renderNeeds: renderNeeds, answerNeeds: answerNeeds };
};
