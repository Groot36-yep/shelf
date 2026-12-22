/*
 * Shelf — small helpers every window script uses (window.ShelfUtil): finding and making elements, plain words for
 * problems, sizes and times.
 */
(function (root) {
  'use strict';

  function $(id) { return document.getElementById(id); }

  /** Make an element: el('button', { class: 'pill', text: 'Go', onclick: fn }, [children]). Text only ever goes in as text. */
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

  /** Problems from the app arrive as "Error invoking remote method 'x': Error: [CODE] Plain words" → { code, text }. */
  function why(e) {
    var m = String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^\w*Error:\s*/, '');
    var c = /^\[([A-Z_]+)\]\s*/.exec(m);
    return { code: c ? c[1] : 'OTHER', text: c ? m.slice(c[0].length) : m };
  }
  function plain(e, fallback) { return why(e).text || fallback || 'Something went wrong.'; }

  function eta(secs) {
    if (!(secs > 0) || !isFinite(secs)) return '';
    if (secs < 50) return 'a few seconds left';
    if (secs < 90) return 'about a minute left';
    if (secs < 3600) return 'about ' + Math.round(secs / 60) + ' min left';
    var h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
    if (m === 60) { h++; m = 0; }
    return 'about ' + h + ' h' + (m ? ' ' + m + ' min' : '') + ' left';
  }
  function base(p) { return String(p || '').split(/[\\/]/).pop(); }
  /** 0:07, 21:33, 1:02:09 */
  function clock(t) {
    t = Math.max(0, Math.floor(t || 0));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, '0');
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + s : m + ':' + s;
  }
  function count(n, one, many) { return Number(n).toLocaleString() + ' ' + (n === 1 ? one : many || one + 's'); }

  /** The main window's own actions (its list, toast…), once app.js has run. */
  function shelf() { return root.Shelf || null; }
  function toast(m, ms) { if (shelf() && shelf().toast) shelf().toast(m, ms); }

  /** fn(item, its place) for each of a list, a few (n) at a time; done when all are. (fn takes care of its own failures.) */
  function pool(list, n, fn) {
    var k = 0, lane = function () { var i = k++; return i < list.length ? Promise.resolve(fn(list[i], i)).then(lane) : null; };
    return Promise.all(Array.from({ length: Math.min(n, list.length) }, function () { return Promise.resolve().then(lane); }));
  }

  root.ShelfUtil = { $: $, el: el, why: why, plain: plain, eta: eta, base: base, clock: clock, count: count, shelf: shelf, toast: toast, pool: pool };
})(typeof window !== 'undefined' ? window : globalThis);
