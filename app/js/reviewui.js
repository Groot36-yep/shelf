/*
 * Shelf — Check All: every episode of a show at a glance, with how Shelf knows it.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfReview = function (app) {
  'use strict';
  var $ = app.$, P = app.P, canLook = app.canLook, cardFrame = app.cardFrame, cardsForCached = app.cardsForCached,
    current = app.current, el = app.el, epCode = app.epCode, episodeRows = app.episodeRows, fmtClock = app.fmtClock,
    inRow = app.inRow, issueFor = app.issueFor, itemById = app.itemById, listFor = app.listFor,
    needsReview = app.needsReview, on = app.on, openEditor = app.openEditor, pieceNames = app.pieceNames,
    plexFor = app.plexFor, readCardsOf = app.readCardsOf, reasonFor = app.reasonFor, remember = app.remember,
    render = app.render, resolveShow = app.resolveShow, scheduleRender = app.scheduleRender, shelves = app.shelves,
    showIdKey = app.showIdKey, splitOf = app.splitOf, toast = app.toast, work = app.work, workErr = app.workErr;

  // ---------- Check All: every episode of a show at a glance, with how Shelf knows it ----------
  // Each file gets a card: the title card Shelf read (its picture), or the words it heard (the quote, the telling
  // words marked), or a plain "known by its file name"; the name it will get; and for a split, the moment of each
  // cut (the last frame before and the first after), which you can move earlier or later. "Right" settles a file,
  // "Fix…" opens Check Episodes, "Mark All Right" settles every one that can be. All keyboard-friendly.
  var rv = { ids: [], filter: 'all', lists: {}, focus: null };
  function rvVideos(showKey) {
    var vids = app.items.filter(function (i) { return i.kind === 'episode' && !i.linkTo && i.parsed.isVideo && current(i) && ['done', 'skipped'].indexOf(i.status) < 0; });
    if (showKey) vids = vids.filter(function (i) { return showIdKey(current(i)) === showKey; });
    var seen = shelves(app.items).reduce(function (a, sh) { return a.concat(sh.items); }, []);
    return vids.sort(function (a, b) { return seen.indexOf(a) - seen.indexOf(b); });
  }
  function openReview(showKey) {
    var vids = rvVideos(showKey);
    if (!vids.length) { toast('No TV episodes to check.'); return; }
    rv.ids = vids.map(function (v) { return v.id; }); rv.show = showKey || null; rv.filter = vids.some(needsReview) && vids.filter(needsReview).length < vids.length ? rv.filter : 'all';
    var shows = {}; vids.forEach(function (v) { var c = current(v); shows[showIdKey(c)] = c; });
    work('Getting the episodes ready…', function () {
      return Promise.all(Object.keys(shows).map(function (k) { return listFor(shows[k]).then(function (l) { rv.lists[k] = l; }, function () { rv.lists[k] = []; }); }));
    }).then(function () {
      var c0 = current(vids[0]);
      $('rvTitle').textContent = 'Check All';
      $('rvTitle').textContent = Object.keys(shows).length === 1 ? 'Check All: ' + c0.title : 'Check All';
      $('rvSub').textContent = 'Each episode with how Shelf knows it: the title card it read, what it heard, or just the file name. Anything wrong? Inspect… plays it so you can change it.';
      renderReview();
      var d = $('reviewSheet'); if (!d.open) d.showModal();
      setTimeout(function () { var first = $('rvBody').querySelector('.rv-card.is-need') || $('rvBody').querySelector('.rv-card'); if (first) first.focus(); }, 60);
    });
  }
  function rvList(v) { var c = current(v); return (c && rv.lists[showIdKey(c)]) || []; }
  // A picture from the video (only for videos on this computer that Shelf may look inside).
  function rvFrame(v, t, w, alt) {
    var img = el('img', { class: 'rv-img', alt: alt || '', loading: 'lazy' });
    var box = el('div', { class: 'rv-pic' }, [img]);
    if (!v.fullPath) { box.classList.add('is-none'); return box; }
    cardFrame(v, t, w).then(function (u) { if (u) { img.src = u; box.classList.add('is-in'); } else box.classList.add('is-none'); });
    return box;
  }
  function rvQuote(text, words) {
    var out = el('blockquote', { class: 'rv-quote' });
    var ws = (words || []).filter(Boolean);
    String(text || '').split(/(\s+)/).forEach(function (tok) {
      var w = P.heardWords(tok)[0];
      out.appendChild(w && ws.indexOf(w) >= 0 ? el('mark', { text: tok }) : document.createTextNode(tok));
    });
    return out;
  }
  // A picture from the video with what it is on it ("Title card · 1:08", "Heard at 0:31", "From the video · 1:00").
  function rvShot(v, t, label, alt) {
    return el('figure', { class: 'rv-proof is-card' }, [rvFrame(v, t, 480, alt), el('figcaption', { text: label + ' · ' + fmtClock(t) })]);
  }
  // Where to take a picture of an episode Shelf didn't see a title card of: where a card was read in this video if
  // any, else about a minute into its part of the video (where most cartoons' cards are), so there's always
  // something to recognise it by.
  function rvGuessT(v, e) {
    var es = (v.episode && v.episode.entries) || [], k = Math.max(0, es.findIndex(function (x) { return x.season === e.season && x.number === e.number; }));
    var secs = v.minutes ? v.minutes * 60 : 0, from = secs && es.length > 1 ? (secs * k) / es.length : 0;
    var read = (v.cards || []).filter(function (c) { return c.part === k && c.t != null && !c.heard; })[0];
    if (read) return read.t;
    return Math.round(from + (secs ? Math.min(60, (secs / Math.max(1, es.length)) * 0.15) : 60));
  }
  // How Shelf knows one episode of this file: → a picture from the video (never none, so you can always see which
  // episode it is) and what it read, heard or went by.
  function rvProof(v, e, proofs) {
    var p = proofs.filter(function (x) { return x.key === e.season + 'x' + e.number; })[0];
    if (p && p.heard) return el('div', { class: 'rv-proof-stack' }, [rvShot(v, p.t, 'Heard at', 'The moment this was said'), rvQuote(p.text, p.words)]);
    if (p) return rvShot(v, p.t, p.manual ? 'Title card you marked' : 'Title card', 'Title card of ' + e.name);
    var how = v.episode ? v.episode.how : '';
    var said = how === 'manual' ? 'You chose this episode.' : how === 'title' ? 'Matched by the episode title in its file name.' : how === 'date' ? 'Matched by the air date in its file name.'
      : how === 'card' || how === 'heard' ? 'Goes with the episode Shelf recognised next to it.' : 'Known only by its file name. Read Title Cards can check it.';
    if (!v.fullPath) return el('figure', { class: 'rv-proof is-none' }, [el('div', { class: 'rv-noproof', text: said })]);
    return el('div', { class: 'rv-proof-stack' }, [rvShot(v, rvGuessT(v, e), 'From the video', 'A moment from ' + e.name), el('div', { class: 'rv-noproof', text: said })]);
  }
  function rvNames(v) { return (splitOf(v) ? pieceNames(v) : [plexFor(v)]).filter(Boolean).map(function (p) { return p.file; }); }
  // A split's cut: the last frame before it and the first after, and buttons to move it.
  function rvCut(v, k) {
    var pcs = v.split.pieces, at = pcs[k].end;
    var move = function (d) {
      remember('moving cut ' + (k + 1) + ' of “' + v.name + '”', 'cut:' + v.id + ':' + k);
      var lo = pcs[k].start + 30, hi = pcs[k + 1].end - 30, t = Math.max(lo, Math.min(hi, pcs[k].end + d));
      pcs[k].end = t; pcs[k + 1].start = t; v.confirmed = true; renderReview(v.id); scheduleRender();
    };
    return el('div', { class: 'rv-cut' }, [
      el('div', { class: 'rv-cut-pics' }, [rvFrame(v, Math.max(0, at - 1), 320, 'Just before the cut'), rvFrame(v, at + 1, 320, 'Just after the cut')]),
      el('div', { class: 'rv-cut-row' }, [
        el('span', { class: 'rv-cut-at', text: 'Cut ' + (k + 1) + ' at ' + fmtClock(at) }),
        el('span', { class: 'flex' }),
        el('button', { type: 'button', class: 'pill small-pill', text: '◂ 2 s', title: 'Move the cut 2 seconds earlier', onclick: function () { move(-2); } }),
        el('button', { type: 'button', class: 'pill small-pill', text: '◂ ½ s', title: 'Move the cut half a second earlier', onclick: function () { move(-0.5); } }),
        el('button', { type: 'button', class: 'pill small-pill', text: '½ s ▸', title: 'Move the cut half a second later', onclick: function () { move(0.5); } }),
        el('button', { type: 'button', class: 'pill small-pill', text: '2 s ▸', title: 'Move the cut 2 seconds later', onclick: function () { move(2); } })
      ])
    ]);
  }
  // Settles one file as it's shown. → true when it changed something that needs the show worked out again.
  // Whether "Right" can settle it: not when Shelf has no episode for it, or it must be split first.
  function rvCanRight(v) { return !!(v.episode && !(v.episode.needsSplit && !v.split) && !v.showAmbiguous); }
  function rvRight(v) {
    var ep = v.episode;
    if (!rvCanRight(v)) return false;
    v.checked = true;
    if (!needsReview(v)) return false;
    if (ep && v.epBlock && !v.split) {
      var es = ep.entries && ep.entries.length ? ep.entries : [{ season: ep.season, number: ep.number, name: ep.name }];
      var last = es[es.length - 1];
      v.manualEp = { season: es[0].season, number: es[0].number, end: inRow(es) && last.number > es[0].number ? last.number : null, name: P.joinNames(es), entries: es.map(function (e) { return { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: e.card != null ? e.card : null }; }) };
    }
    v.confirmed = true;
    return true;
  }
  function rvSettle(vs) {
    remember(vs.length === 1 ? 'checking “' + vs[0].name + '”' : 'marking ' + vs.length + ' files right');
    var shows = {}, again = false;
    vs.forEach(function (v) { if (rvRight(v)) { again = true; var c = current(v); if (c) shows[showIdKey(c)] = c; } });
    var p = again ? Promise.all(Object.keys(shows).map(function (k) { return resolveShow(shows[k]); })) : Promise.resolve();
    return p.then(function () { render(); renderReview(); });
  }
  function rvCard(v) {
    var proofs = cardsForCached(v, rvList(v));
    var rows = episodeRows(v), need = needsReview(v), iss = issueFor(v);
    var names = rvNames(v);
    var eps = el('div', { class: 'rv-eps' }, rows.map(function (e) {
      return el('div', { class: 'rv-ep' }, [el('code', { text: epCode(e) }), el('b', { text: e.name || '' })]);
    }));
    var info = [eps,
      el('div', { class: 'rv-new', title: names.join('\n') + '\n\nNow: ' + v.name }, names.map(function (n) { return el('div', { text: n }); })),
      el('div', { class: 'rv-was', title: v.name, text: 'Now: ' + v.name })];
    if (need) info.push(el('p', { class: 'rv-why', text: !v.episode ? 'Shelf couldn’t tell which episode this is. Inspect… plays it so you can pick.' : v.epProblem || v.error || reasonFor(v) }));
    if (v.split) v.split.pieces.slice(0, -1).forEach(function (pc, k) { info.push(rvCut(v, k)); });
    var acts = [];
    if (iss && iss.kind === 'apart' && !v.split) iss.actions.forEach(function (a) {
      acts.push(el('button', { type: 'button', class: 'pill small-pill' + (acts.length ? '' : ' pill-primary'), text: a.label, onclick: function () { Promise.resolve(a.run()).then(function () { renderReview(v.id); }); } }));
    });
    else if (rvCanRight(v)) acts.push(el('button', { type: 'button', class: 'pill small-pill rv-right' + (need ? ' pill-primary' : ''), 'aria-pressed': !need && v.checked ? 'true' : 'false',
      text: !need && v.checked ? '✓ Checked' : need ? 'It’s Right' : 'Looks Right', title: 'This is right (Enter)', onclick: function () { rvSettle([v]).then(function () { renderReview(v.id); rvNext(v.id); }); } }));
    if (canLook(v)) acts.push(el('button', { type: 'button', class: 'pill small-pill rv-fix' + (acts.length ? '' : ' pill-primary'), text: 'Inspect…', title: 'Play it to see which episode it is, and change it (F)', onclick: function () { rvFix(v); } }));
    var proofsBox = el('div', { class: 'rv-proofs' + (rows.length > 1 ? ' is-many' : '') }, rows.map(function (e) { return rvProof(v, e, proofs); }));
    return el('article', { class: 'rv-card' + (need ? ' is-need' : ' is-ok') + (!need && v.checked ? ' is-checked' : '') + (rows.length > 1 || v.split ? ' is-wide' : ''), tabindex: '0', 'data-id': v.id, 'aria-label': rows.map(function (e) { return epCode(e) + ' ' + e.name; }).join(', ') + (need ? ', needs you' : ', ready') }, [
      proofsBox, el('div', { class: 'rv-info' }, info), el('div', { class: 'rv-acts' }, acts)
    ]);
  }
  function renderReview(onlyId) {
    var vids = rv.ids.map(itemById).filter(function (v) { return v && v.status !== 'done' && v.status !== 'skipped'; });
    var body = $('rvBody'), need = vids.filter(needsReview);
    $('rvAll').textContent = vids.length; $('rvNeed').textContent = need.length;
    document.querySelectorAll('#rvFilter [data-rv]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.rv === rv.filter ? 'true' : 'false'); });
    var settleable = vids.filter(function (v) { return needsReview(v) && rvCanRight(v); });
    // Episodes known only by their file name can be checked from here: Read Title Cards reads just those.
    var unread = rvUnread(vids);
    $('rvRead').hidden = !unread.length || app.scanning;
    $('rvRead').textContent = 'Read Title Cards (' + unread.length + ')';
    $('rvAllRight').textContent = 'Mark All Right (' + settleable.length + ')';
    $('rvAllRight').hidden = !settleable.length;
    // Only worth filtering when some need you and some don't.
    $('rvFilter').hidden = !need.length || need.length === vids.length;
    if ($('rvFilter').hidden) rv.filter = 'all';
    $('rvProgress').textContent = app.scanning ? 'Reading title cards…' : need.length ? need.length + (need.length === 1 ? ' needs you' : ' need you') : '✓ All ' + vids.length + ' ready';
    $('rvProgress').classList.toggle('is-busy', app.scanning);
    $('rvProgress').classList.toggle('is-need', !app.scanning && !!need.length);
    if (onlyId != null) {
      var old = body.querySelector('[data-id="' + onlyId + '"]'), v1 = itemById(onlyId);
      if (old && v1) { var fresh = rvCard(v1); old.replaceWith(fresh); return; }
    }
    var shown = rv.filter === 'need' ? need : vids;
    var keep = document.activeElement && document.activeElement.closest && document.activeElement.closest('.rv-card');
    var keepId = keep ? keep.dataset.id : null, top = body.scrollTop;
    body.replaceChildren.apply(body, shown.length ? shown.map(rvCard) : [el('p', { class: 'rv-empty', text: 'Nothing needs you here. ✓' })]);
    body.scrollTop = top;
    if (keepId) { var again = body.querySelector('[data-id="' + keepId + '"]'); if (again) again.focus({ preventScroll: true }); }
  }
  function rvNext(id) {
    var cards = Array.prototype.slice.call($('rvBody').querySelectorAll('.rv-card'));
    var k = cards.findIndex(function (c) { return c.dataset.id === String(id); });
    var next = cards.slice(k + 1).filter(function (c) { return c.classList.contains('is-need'); })[0] || cards[k + 1];
    if (next) { next.focus(); next.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  function rvFix(v) { $('reviewSheet').close(); openEditor(v); }
  function rvUnread(vids) { return vids.filter(function (v) { return !v.cards && canLook(v) && v.parsed.isVideo; }); }
  on('rvRead', 'click', function () {
    var vids = rvUnread(rv.ids.map(itemById).filter(Boolean));
    if (!vids.length || app.scanning) return;
    $('rvRead').hidden = true;
    var p = readCardsOf(vids, false);
    renderReview();
    p.then(function () { if ($('reviewSheet').open) renderReview(); });
  });
  on('rvDone', 'click', function () { $('reviewSheet').close(); });
  on('rvAllRight', 'click', function () {
    var vids = rv.ids.map(itemById).filter(function (v) { return v && needsReview(v) && rvCanRight(v); });
    rvSettle(vids).then(function () { toast('Marked ' + vids.length + ' right.'); });
  });
  document.querySelectorAll('#rvFilter [data-rv]').forEach(function (b) { b.addEventListener('click', function () { rv.filter = b.dataset.rv; renderReview(); }); });
  $('rvBody').addEventListener('keydown', function (e) {
    var card = e.target.closest && e.target.closest('.rv-card');
    if (!card || e.target !== card) return;
    var cards = Array.prototype.slice.call($('rvBody').querySelectorAll('.rv-card')), k = cards.indexOf(card);
    var go = function (n) { var c = cards[Math.max(0, Math.min(cards.length - 1, n))]; if (c) { c.focus(); c.scrollIntoView({ block: 'nearest' }); } };
    // Across a row of the grid with ← →, down a column with ↑ ↓.
    var cols = Math.max(1, Math.round($('rvBody').clientWidth / (card.offsetWidth + 14)));
    if (e.key === 'ArrowRight' || e.key === 'j') { e.preventDefault(); go(k + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'k') { e.preventDefault(); go(k - 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); go(k + cols); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(k - cols); }
    else if (e.key === 'Enter' || e.key === 'y') { e.preventDefault(); var b = card.querySelector('.rv-right, .rv-acts .pill-primary'); if (b) b.click(); }
    else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); var v = itemById(card.dataset.id); if (v && canLook(v)) rvFix(v); }
  });
  function setNumbering(c, mode) { app.numbering[showIdKey(c)] = mode; work('Working out the episodes…', function () { return resolveShow(c); }).then(render, workErr); }

  return { rv: rv, openReview: openReview, renderReview: renderReview, setNumbering: setNumbering };
};
