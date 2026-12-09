/*
 * Shelf — Fix Episodes Cut Too Early… (⚙ menu). Before 2.12.1 a split could cut at a pause before the next cartoon's
 * title card, so the end of one episode played at the start of the next. This finds those among the episodes Shelf split
 * (desktop/recut.js measures where each later piece's own card starts) and puts them right, here and on the server.
 */
(function () {
  'use strict';
  var native = window.shelfNative || {};
  if (!native.recutScan || !document.getElementById('recutSheet')) return;

  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function shelf() { return window.Shelf || null; }
  function toast(t) { if (shelf() && shelf().toast) shelf().toast(t); }
  function plain(e) { return String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^\w*Error:\s*/, '').replace(/^\[[A-Z_]+\]\s*/, '') || 'Something went wrong.'; }
  function bare(name) { return String(name || '').replace(/\.[^.]+$/, '').replace(/^.* - (S\d+E\d+)/, '$1'); }
  function secs(s) { return (s >= 10 ? Math.round(s) : Math.round(s * 10) / 10) + ' s'; }

  var running = false;
  function open() {
    if (running) return;
    running = true;
    var job = shelf().busy('Looking for episodes cut too early…', false, function () { native.recutStop(); job.set('Stopping…'); });
    var unlisten = native.onRecut(function (p) {
      if (p.kind === 'scan') job.set('Checking the episodes Shelf split: ' + (p.index + 1) + ' of ' + p.of + ' (' + bare(p.file) + ')…');
      if (p.kind === 'server') job.set('Checking which of them are on your Plex server…');
    });
    native.recutScan().then(function (res) {
      unlisten(); job.done(); running = false;
      show(res);
    }, function (e) { unlisten(); job.done(); running = false; toast('Couldn’t check the episodes: ' + plain(e)); });
  }

  function show(res) {
    var d = $('recutSheet'), list = $('rcList'), off = {};
    var found = res.found || [], unread = res.unread || [];
    var picked = function () { return found.filter(function (x) { return !off[x.n]; }); };
    var sync = function () {
      var p = picked();
      $('rcGo').hidden = !found.length;
      $('rcGo').disabled = !p.length;
      $('rcGo').textContent = p.length ? 'Fix ' + p.length + (p.length === 1 ? ' Pair' : ' Pairs') + (p.some(function (x) { return x.onServer; }) ? ' Here and on the Server' : '') : 'Fix';
    };
    $('rcLead').textContent = found.length
      ? 'Of the ' + res.checked + (res.checked === 1 ? ' episode' : ' episodes') + ' Shelf split, ' + found.length + (found.length === 1 ? ' has' : ' have') + ' the end of one episode playing at the start of the next.' +
        (res.serverSetUp && !res.server ? ' (Your Plex server couldn’t be checked: only the copies on this PC will be put right.)' : '')
      : res.stopped ? 'Stopped. Nothing was changed.'
        : res.checked ? (res.checked === 1 ? 'The episode Shelf split starts on its title card.' : 'All ' + res.checked + ' episodes Shelf split start on their title card.') + ' Nothing to fix.' : 'Shelf hasn’t split any episodes that are still where it put them. Nothing to fix.';
    var rows = found.map(function (x) {
      var box = el('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Fix ' + bare(x.before) + ' and ' + bare(x.after) });
      box.checked = true;
      box.addEventListener('change', function () { off[x.n] = !box.checked; sync(); });
      return el('label', { class: 'row dp-file' }, [
        el('span', { class: 'dp-text' }, [
          el('span', { class: 'dp-name', text: bare(x.before) + ' → ' + bare(x.after), title: x.before + '\n' + x.after }),
          el('small', { class: 'muted', text: 'The last ' + secs(x.at) + ' of the first play at the start of the second' + (x.onServer ? ' · also on your Plex server' : '') })
        ]),
        box
      ]);
    });
    if (unread.length) rows.push(el('p', { class: 'row-help flush', text: unread.length + (unread.length === 1 ? ' episode' : ' episodes') + ' couldn’t be checked (the title card couldn’t be read): ' +
      unread.slice(0, 6).map(function (u) { return bare(u.after); }).join(', ') + (unread.length > 6 ? '…' : '') + '. Inspect… shows where each starts.' }));
    list.replaceChildren(el('div', { class: 'group' }, rows));
    $('rcHelp').hidden = !found.length;
    sync();
    $('rcGo').onclick = function () {
      if (running) return;
      running = true;
      var picks = picked().map(function (x) { return x.n; });
      d.close();
      var job = shelf().busy('Putting ' + picks.length + ' pairs right…', false, function () { native.recutStop(); job.set('Stopping after this one…'); });
      var unlisten = native.onRecut(function (p) {
        if (p.kind === 'fix') job.set('Putting pair ' + (p.index + 1) + ' of ' + p.of + ' right (' + bare(p.file) + ')…');
        if (p.kind === 'send') job.set('Sending pair ' + (p.index + 1) + ' of ' + p.of + ' to your Plex server and checking it…');
      });
      native.recutFix(picks).then(function (r) {
        unlisten(); job.done(); running = false;
        var ok = r.results.filter(function (x) { return x.ok; }), bad = r.results.filter(function (x) { return x.error; });
        var sent = ok.filter(function (x) { return x.server === 'replaced'; }), notSent = ok.filter(function (x) { return x.server === 'failed'; });
        toast(ok.length
          ? 'Put ' + ok.length + (ok.length === 1 ? ' pair' : ' pairs') + ' right: each episode now ends where it should and the next starts on its title card. The old files are in the Recycle Bin.' +
            (sent.length ? ' ' + sent.length + ' replaced on your Plex server (the old ones set aside: Free Up Space deletes them).' + (r.rescanned ? ' Plex is rescanning.' : '') : '') +
            (notSent.length ? ' ' + notSent.length + ' couldn’t be sent to the server (' + notSent[0].serverError + ').' : '') +
            (bad.length ? ' ' + bad.length + ' didn’t work (' + bad[0].error + ').' : '')
          : r.stopped ? 'Stopped. Nothing was changed.' : bad.length ? 'Couldn’t put them right: ' + bad[0].error : 'Nothing was changed.');
        if (shelf() && shelf().refresh) shelf().refresh();
      }, function (e) { unlisten(); job.done(); running = false; toast('Couldn’t put them right: ' + plain(e)); });
    };
    d.showModal();
  }

  var btn = $('recutBtn');
  if (btn) { btn.hidden = false; btn.addEventListener('click', open); }
  window.ShelfRecutUI = { open: open };
})();
