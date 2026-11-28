/*
 * Shelf — Check Video Quality… (⚙ menu). How good each video looks, without the original to compare with
 * (desktop/quality.js): heavy compression, square blocks, fizz around outlines, a logo or watermark that never leaves
 * the screen (boxed in red on a moment of the video), a picture blown up from a smaller one.
 */
(function () {
  'use strict';
  var native = window.shelfNative || {};
  if (!native.qcCheck || !document.getElementById('qcSheet')) return;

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
  function plain(e) { return String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^\w*Error:\s*/, '').replace(/^\[[A-Z_]+\]\s*/, '') || 'Something went wrong.'; }
  // (The window's rules allow no data: pictures: a blob: one instead.)
  var urls = [];
  function pictureUrl(b64) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var u = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    urls.push(u);
    return u;
  }
  var GRADE = { good: 'Looks good', fair: 'Worth a look', poor: 'Poor quality' };

  // The videos in the list (on this PC), in the order you see them.
  function listVideos() {
    var s = shelf();
    if (!s || !s.items) return [];
    return s.items().filter(function (i) { return i.fullPath && !i.remote && i.parsed && i.parsed.isVideo; }).map(function (i) { return i.fullPath; });
  }
  function sync() {
    var n = listVideos().length;
    $('qcList').hidden = !n;
    $('qcList').textContent = 'Check the ' + n + ' Video' + (n === 1 ? '' : 's') + ' in the List';
  }

  function run(paths) {
    if (!paths.length) return;
    $('qcStart').hidden = true;
    var box = $('qcResults');
    box.replaceChildren(el('p', { class: 'row-help flush', id: 'qcNow', text: 'Checking…' }));
    var unlisten = native.onQc(function (p) {
      var now = $('qcNow');
      if (now) now.textContent = 'Checking ' + (p.index + 1) + ' of ' + p.of + ': ' + p.file + ' (' + Math.round(p.frac * 100) + '%)…';
    });
    native.qcCheck(paths).then(function (res) {
      unlisten();
      show(res);
    }, function (e) { unlisten(); box.replaceChildren(el('p', { class: 'row-help flush', text: 'Couldn’t check them: ' + plain(e) })); $('qcStart').hidden = false; });
  }

  function show(res) {
    var r = res.results || [];
    var order = { poor: 0, fair: 1, good: 2 };
    r.sort(function (a, b) { return (a.error ? -1 : order[a.grade]) - (b.error ? -1 : order[b.grade]) || a.name.localeCompare(b.name, undefined, { numeric: true }); });
    var count = function (g) { return r.filter(function (x) { return x.grade === g; }).length; };
    var head = el('p', { class: 'row-help flush', text: (res.stopped ? 'Stopped. ' : '') + r.length + ' checked: ' + count('good') + ' look good, ' + count('fair') + ' worth a look, ' + count('poor') + ' poor.' });
    var rows = r.map(function (x) {
      var kids = [
        el('div', { class: 'qc-top' }, [
          el('span', { class: 'qc-grade qc-' + (x.error ? 'error' : x.grade), text: x.error ? 'Couldn’t check' : GRADE[x.grade] }),
          el('span', { class: 'dp-name', text: x.name, title: x.file })
        ]),
        x.error ? el('small', { class: 'muted', text: x.error }) : el('small', { class: 'muted', text: (x.codec || '').toUpperCase() + ' · ' + x.width + '×' + x.height + ' · ' + x.kbps + ' kb/s' })
      ];
      if (x.notes && x.notes.length) kids.push(el('ul', { class: 'qc-notes' }, x.notes.map(function (t) { return el('li', { text: t }); })));
      // The moment shown: only when there's something to see in it (an overlay boxed, or a problem).
      if (x.picture && x.grade !== 'good') kids.push(el('img', { class: 'qc-pic', src: pictureUrl(x.picture), alt: 'A moment from ' + x.name + (x.notes.some(function (t) { return /overlay/.test(t); }) ? ', with what stays on screen boxed in red' : '') }));
      return el('div', { class: 'row qc-row' }, [el('div', { class: 'qc-text' }, kids)]);
    });
    $('qcResults').replaceChildren(head, el('div', { class: 'group' }, rows));
  }

  $('qcList').addEventListener('click', function () { run(listVideos()); });
  $('qcPickBtn').addEventListener('click', function () { native.qcPick().then(function (p) { if (p && p.length) run(p); }); });
  $('qcSheet').addEventListener('close', function () {
    native.qcStop();
    urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = [];
    $('qcResults').replaceChildren(); $('qcStart').hidden = false;
  });
  function open() { sync(); $('qcSheet').showModal(); }
  var btn = $('qcBtn');
  if (btn) { btn.hidden = false; btn.addEventListener('click', open); }
  window.ShelfQualityUI = { open: open };
})();
