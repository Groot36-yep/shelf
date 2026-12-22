/*
 * Shelf — Check Video Health (the window side; Tools menu): are the videos on this PC, or all of the ones on your Plex
 * server, whole and playable? Shows what's wrong with each one that isn't, and lets you set the broken ones on the
 * server aside. Also where the videos Send to Plex held back are explained. The checking is in desktop/health.js.
 */
(function () {
  'use strict';
  var native = window.shelfNative || {};
  var U = window.ShelfUtil, $ = U.$, el = U.el, count = U.count;
  if (!native.healthScan || !$('healthSheet')) return;

  var st = { where: 'server', full: false, server: null, running: false, picked: null, rows: [], aside: {}, held: null, summary: null };
  var sheet = $('healthSheet');

  function listed() { // the videos in Shelf's list that are on this PC
    var P = window.ShelfParser;
    return (U.shelf() ? U.shelf().items() : []).filter(function (i) { return i.fullPath && !i.remote && P.VIDEO_EXT.indexOf(String(i.fullPath).split('.').pop().toLowerCase()) >= 0; });
  }
  function serverReady() { var s = st.server; return !!(s && s.set && s.hasLogin && (s.movies || s.tv || ((s.plex && s.plex.libraries) || []).length)); }

  // ---------- Opening: what to check, and how thoroughly ----------
  function open() {
    if (st.running) { if (!sheet.open) sheet.showModal(); return; }
    st.held = null; st.rows = []; st.aside = {}; st.summary = null;
    var ready = native.server ? native.server().then(function (s) { st.server = s; }, function () { st.server = null; }) : Promise.resolve();
    ready.then(function () {
      if (!serverReady()) st.where = listed().length ? 'list' : 'picked';
      else if (st.where !== 'server' && !listed().length && !st.picked) st.where = 'server';
      view('setup'); paintSetup();
      if (!sheet.open) sheet.showModal();
    });
  }
  function view(name) {
    sheet.dataset.view = name;
    $('hcSetup').hidden = name !== 'setup';
    $('hcRun').hidden = name !== 'run';
    $('hcResults').hidden = name === 'setup';
    $('hcGo').hidden = name !== 'setup';
    $('hcStop').hidden = name !== 'run';
    $('hcAgain').hidden = name !== 'done' || !!st.held;
    $('hcClose').textContent = name === 'run' ? 'Hide' : name === 'done' ? 'Done' : 'Cancel';
    $('hcAside').hidden = $('hcSendAnyway').hidden = $('hcCopy').hidden = true;
  }
  function paintSetup() {
    $('hcTitle').textContent = 'Check video health';
    $('hcLead').textContent = 'Finds videos that are cut off, damaged or won’t play. Nothing is changed.';
    var n = listed().length;
    press('#hcWhere button', 'where', st.where);
    document.querySelector('#hcWhere [data-where=server]').disabled = !serverReady();
    var li = document.querySelector('#hcWhere [data-where=list]');
    li.hidden = !n; li.textContent = 'In My List (' + n.toLocaleString() + ')';
    $('hcPick').hidden = st.where !== 'picked';
    $('hcPicked').textContent = st.picked ? count(st.picked.files, 'video') + ' in ' + st.picked.name + (st.picked.more ? ' and ' + st.picked.more + ' more' : '') : 'Pick a folder or some videos.';
    $('hcWhereHelp').textContent = st.where === 'server' ? 'Every video in your Plex libraries on ' + st.server.host + ', old ones too.'
      : st.where === 'list' ? 'The videos on this PC that you added to Shelf.' : serverReady() ? '' : 'Set up your Plex server (top right) to check the videos on it too.';
    $('hcWhereHelp').hidden = !$('hcWhereHelp').textContent;
    press('#hcHow button', 'how', st.full ? 'full' : 'quick');
    $('hcHowHelp').textContent = st.full
      ? 'Plays every second of every video, so it finds even one damaged spot. Slow: about half a minute an episode' + (st.where === 'server' ? ', and each whole video crosses your network.' : '.')
      : 'About two seconds a video. Finds cut-off, empty and unreadable files, and tries a few moments of each, up to the end.';
    $('hcGo').disabled = st.where === 'picked' ? !(st.picked && st.picked.files) : st.where === 'list' ? !n : !serverReady();
  }
  function press(sel, key, value) { document.querySelectorAll(sel).forEach(function (b) { b.setAttribute('aria-pressed', b.dataset[key] === value ? 'true' : 'false'); }); }

  // ---------- Checking ----------
  function start() {
    st.running = true; st.rows = []; st.aside = {}; st.summary = null;
    view('run');
    $('hcTitle').textContent = 'Checking your videos';
    $('hcLead').textContent = 'You can hide this and carry on; Shelf tells you when it’s done.';
    $('hcFill').style.width = '0%'; $('hcNow').textContent = 'Starting…'; $('hcFile').textContent = ''; $('hcEta').textContent = '';
    $('hcStop').disabled = false; $('hcStop').textContent = 'Stop';
    paintRows();
    var where = st.where;
    native.healthScan({ where: where, full: st.full, again: $('hcFresh').checked, paths: where === 'list' ? listed().map(function (i) { return i.fullPath; }) : [] }).then(function (r) {
      st.running = false; badge();
      if (r.cancelled) { view('setup'); paintSetup(); return; }
      st.rows = r.results; st.summary = r;
      finished(r);
    }, function (e) {
      st.running = false; badge();
      view('setup'); paintSetup();
      $('hcWhereHelp').hidden = false; $('hcWhereHelp').textContent = 'Couldn’t check them: ' + U.plain(e);
      if (!sheet.open) U.toast('Couldn’t check your videos: ' + U.plain(e));
    });
  }
  native.onHealth(function (m) {
    if (!st.running) return;
    if (m.kind === 'note') { $('hcNow').textContent = m.text; return; }
    $('hcFill').style.width = Math.round(m.part * 1000) / 10 + '%';
    $('hcNow').textContent = m.done.toLocaleString() + ' of ' + m.total.toLocaleString() + ' checked' + (m.bad ? ' · ' + m.bad + ' broken' : '') + (m.warn ? ' · ' + m.warn + ' to look at' : '');
    $('hcFile').textContent = m.file; $('hcEta').textContent = U.eta(m.eta);
    badge(m.part);
    if (m.result) { st.rows.push(m.result); addRow(m.result); }
  });
  // While it's hidden, the Tools button shows it's still going.
  function badge(part) {
    var b = $('toolsBtn'); if (!b) return;
    b.classList.toggle('is-working', st.running);
    b.title = st.running ? 'Checking your videos: ' + Math.round((part || 0) * 100) + '%' : 'Tools for your videos and your Plex server';
  }
  function finished(r) {
    view('done');
    var parts = [];
    if (r.bad) parts.push(count(r.bad, 'video is', 'videos are') + ' broken');
    if (r.warn) parts.push(count(r.warn, 'is', 'are') + ' worth a look');
    var said = !r.total ? 'There are no videos there.'
      : (r.stopped ? 'Stopped after ' + r.checked.toLocaleString() + ' of ' + count(r.total, 'video') + '. ' : '') +
        (parts.length ? parts.join(' and ') + (r.stopped ? '.' : ', of ' + r.checked.toLocaleString() + ' checked.') : r.checked ? (r.checked === 1 ? 'The video is' : 'All ' + r.checked.toLocaleString() + ' are') + ' fine.' : '') +
        (r.unknown ? ' ' + count(r.unknown, 'video') + ' couldn’t be checked.' : '') +
        (r.before ? ' ' + r.before.toLocaleString() + (r.before === 1 ? ' hasn’t' : ' haven’t') + ' changed since an earlier check, so ' + (r.before === 1 ? 'it wasn’t' : 'they weren’t') + ' read again.' : '') +
        (r.unreadable ? ' ' + count(r.unreadable, 'folder') + ' on the server couldn’t be opened.' : '');
    $('hcTitle').textContent = r.bad ? 'Some videos are broken' : r.warn || r.unknown || !r.total ? 'Check finished' : r.stopped ? 'Stopped' : 'Your videos are healthy';
    $('hcLead').textContent = said;
    paintRows();
    if (!sheet.open) U.toast('Video health: ' + said, 9000);
  }

  // ---------- What was found ----------
  var WORD = { bad: 'Broken', warn: 'Look at it', unknown: 'Not checked' };
  function place(r) { // "Show / Season 01", from where the file is
    var segs = String(r.folder).split(/[\\/]/).filter(Boolean);
    return segs.slice(-2).join(' / ');
  }
  function rowNode(r) {
    var act = null;
    if (r.server && r.status === 'bad' && !st.running) {
      act = el('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Set aside ' + r.name });
      act.checked = !!st.aside[r.path];
      act.addEventListener('change', function () { st.aside[r.path] = act.checked; paintAside(); });
    } else if (!r.server && !st.held) act = el('button', { type: 'button', class: 'pill small-pill', text: 'Show', title: 'Show it in its folder', 'aria-label': 'Show ' + r.name + ' in its folder', onclick: function () { native.healthReveal(r.path); } });
    return el(act && act.type === 'checkbox' ? 'label' : 'div', { class: 'row hc-row', 'data-status': r.status }, [
      el('span', { class: 'hc-badge', text: WORD[r.status] || '' }),
      el('span', { class: 'dp-text' }, [el('span', { class: 'dp-name', text: r.name, title: r.path }),
        el('small', { class: 'hc-why', text: (r.problems || []).map(function (p) { return p.text; }).join('. ') + '.' }),
        r.folder ? el('small', { class: 'muted', text: place(r) }) : null]),
      act
    ]);
  }
  var SHOW = 300; // rows drawn at once
  function paintRows() {
    var list = $('hcList');
    list.replaceChildren.apply(list, st.rows.slice(0, SHOW).map(rowNode));
    if (st.rows.length > SHOW) list.appendChild(el('p', { class: 'row-help', text: 'And ' + (st.rows.length - SHOW).toLocaleString() + ' more. Copy List has them all.' }));
    list.hidden = !st.rows.length;
    paintAside();
  }
  function addRow(r) { if (st.rows.length <= SHOW) { $('hcList').hidden = false; $('hcList').appendChild(rowNode(r)); } }
  function paintAside() {
    if (st.running) return;
    var bad = st.rows.filter(function (r) { return r.server && r.status === 'bad'; }), n = bad.filter(function (r) { return st.aside[r.path]; }).length;
    $('hcAside').hidden = !bad.length;
    $('hcAside').disabled = !n; $('hcAside').textContent = n ? 'Set Aside ' + count(n, 'File') : 'Set Aside';
    $('hcAsideHelp').hidden = !bad.length;
    $('hcCopy').hidden = !st.rows.length || !!st.held;
  }
  // Broken ones on the server: renamed so Plex no longer lists them. Undo Rename puts them back.
  function setAside() {
    var paths = st.rows.filter(function (r) { return st.aside[r.path]; }).map(function (r) { return r.path; });
    if (!paths.length) return;
    $('hcAside').disabled = true; $('hcAside').textContent = 'Setting Aside…';
    native.plexSetAside(paths).then(function (res) {
      var ok = {}, bad = res.results.filter(function (x) { return !x.ok; });
      res.results.forEach(function (x) { if (x.ok) ok[x.remote] = 1; });
      st.rows = st.rows.filter(function (r) { return !ok[r.path]; }); st.aside = {};
      paintRows();
      if (U.shelf().serverChanged) U.shelf().serverChanged(Object.keys(ok));
      if (U.shelf().checkUndo) U.shelf().checkUndo();
      U.toast('Set aside ' + count(Object.keys(ok).length, 'file') + ' on your server' + (bad.length ? ', ' + bad.length + ' couldn’t be (' + (bad[0].error || bad[0].skipped) + ')' : '') + '. Plex won’t list them; Undo Rename puts them back.', 7000);
    }, function (e) { paintAside(); U.toast('Couldn’t set them aside: ' + U.plain(e)); });
  }
  function copyList() {
    var text = st.rows.map(function (r) { return (WORD[r.status] || '') + '\t' + r.path + '\t' + (r.problems || []).map(function (p) { return p.text; }).join('. '); }).join('\n');
    navigator.clipboard.writeText(text).then(function () { U.toast('Copied ' + count(st.rows.length, 'line') + '.'); }, function () { U.toast('Couldn’t copy the list.'); });
  }

  // ---------- Videos Send to Plex didn't send ----------
  /** list: [{ path, why }]; again(paths) sends them as they are. */
  function showHeld(list, again) {
    if (st.running) { U.toast('A check is still running. Open this again when it’s done.'); return; }
    st.held = { list: list, again: again }; st.aside = {};
    st.rows = list.map(function (x) { return { path: x.path, name: U.base(x.path), folder: String(x.path).replace(/[\\/][^\\/]*$/, ''), server: false, status: 'bad', problems: [{ text: x.why }] }; });
    view('done');
    $('hcTitle').textContent = count(list.length, 'video wasn’t', 'videos weren’t') + ' sent';
    $('hcLead').textContent = (list.length === 1 ? 'It looks' : 'They look') + ' broken, so Shelf kept ' + (list.length === 1 ? 'it' : 'them') + ' off your Plex server. Get a good copy if you can.';
    paintRows();
    $('hcSendAnyway').hidden = false;
    if (!sheet.open) sheet.showModal();
  }

  // ---------- Wiring ----------
  $('healthBtn').hidden = false;
  $('healthBtn').addEventListener('click', open);
  document.querySelectorAll('#hcWhere button').forEach(function (b) { b.addEventListener('click', function () { st.where = b.dataset.where; paintSetup(); }); });
  document.querySelectorAll('#hcHow button').forEach(function (b) { b.addEventListener('click', function () { st.full = b.dataset.how === 'full'; paintSetup(); }); });
  function pick(kind) { native.healthPick(kind).then(function (r) { if (r) { st.picked = r; st.where = 'picked'; } paintSetup(); }, function (e) { U.toast(U.plain(e)); }); }
  $('hcFolder').addEventListener('click', function () { pick('folder'); });
  $('hcFiles').addEventListener('click', function () { pick('files'); });
  $('hcGo').addEventListener('click', start);
  $('hcStop').addEventListener('click', function () { $('hcStop').disabled = true; $('hcStop').textContent = 'Stopping…'; native.healthStop(); });
  $('hcAgain').addEventListener('click', open);
  $('hcAside').addEventListener('click', setAside);
  $('hcCopy').addEventListener('click', copyList);
  $('hcSendAnyway').addEventListener('click', function () { var h = st.held; sheet.close(); h.again(h.list.map(function (x) { return x.path; })); });

  window.ShelfHealth = { open: open, showHeld: showHeld };
})();
