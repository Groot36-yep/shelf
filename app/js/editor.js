/*
 * Shelf — the "Check Episodes" window: see which episodes a video holds, check where each starts,
 * and (only if you choose) split it into one file per episode. Plus the episode browser.
 *
 * The timeline playhead is a true scrubber: dragging anywhere moves the playhead, never a cut.
 * Cuts only change with the cut bar's buttons (or their keys), or by dragging a cut's own handle.
 */
(function (root) {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k === 'style') n.style.cssText = v;
      else if (k.indexOf('on') === 0 && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function fmt(t, precise) {
    t = Math.max(0, t || 0);
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t - h * 3600 - m * 60;
    var ss = precise === false ? String(Math.floor(s)).padStart(2, '0') : (s < 10 ? '0' : '') + s.toFixed(1);
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + ss;
  }
  function code(e) { return 'S' + String(e.season).padStart(2, '0') + 'E' + String(e.number).padStart(2, '0'); }
  function keyOf(e) { return e ? e.season + 'x' + e.number : ''; }
  function svg(path) {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(ns, 'path'); p.setAttribute('d', path); s.appendChild(p);
    return s;
  }
  // Brief "pressed" glow on a button, also when triggered by a key.
  // (Restarted a frame later rather than by forcing the page to lay itself out on the spot,
  // which on a big window costs a noticeable moment every time.)
  function replay(node, cls) {
    if (!node) return;
    node.classList.remove(cls);
    requestAnimationFrame(function () { requestAnimationFrame(function () { node.classList.add(cls); }); });
  }
  function hit(btn) { replay(btn, 'is-hit'); }
  // The status line under the timeline (eases in when it changes).
  function info(text) { var n = $('edInfo'); if (n.textContent === text) return; n.textContent = text; replay(n, 'swap'); }
  function scissors() {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>';
    return s;
  }
  // Where the episode's title sits in what Shelf read, so it can be highlighted.
  function marked(text, name) {
    var t = String(text || ''), lo = t.toLowerCase(), n = String(name || '').toLowerCase(), at = lo.indexOf(n), len = n.length;
    if (at < 0) {
      var words = n.split(/\s+/).filter(function (w) { return w.length >= 4; }).sort(function (a, b) { return b.length - a.length; });
      for (var i = 0; i < words.length && at < 0; i++) { at = lo.indexOf(words[i]); len = words[i].length; }
    }
    if (at < 0) return [document.createTextNode(t.length > 48 ? t.slice(0, 47) + '…' : t)];
    var a = Math.max(0, at - 14), z = Math.min(t.length, at + len + 14);
    return [document.createTextNode((a ? '…' : '') + t.slice(a, at)), el('mark', { text: t.slice(at, at + len) }), document.createTextNode(t.slice(at + len, z) + (z < t.length ? '…' : ''))];
  }

  // =====================================================================
  // Episode browser: seasons as tabs, search across all, clear current marks.
  // =====================================================================
  var eb = { onPick: null, list: [], season: null, sel: 0, rows: [], marked: {} };
  function browse(anchor, opts) {
    var box = $('epBrowser');
    var host = anchor.closest('dialog[open]') || document.body;
    if (box.parentNode !== host) host.appendChild(box);
    eb.list = (opts.list || []).filter(function (e) { return e.number != null; });
    eb.onPick = opts.onPick; eb.marked = {};
    // Suggestions first ({ e, why }): what's read on screen (opts.readAt, asked for now), title cards, the file's name,
    // the episodes either side. The first is chosen with Enter.
    var inList = function (e) { return e && eb.list.filter(function (x) { return keyOf(x) === keyOf(e); })[0]; };
    eb.suggest = []; eb.reading = false; eb.top = false;
    (opts.suggest || []).forEach(function (s) { var e = s && inList(s.e); if (e && !eb.suggest.some(function (x) { return keyOf(x.e) === keyOf(e); })) eb.suggest.push({ e: e, why: s.why }); });
    eb.suggest = eb.suggest.slice(0, 4);
    var ticket = eb.ticket = {};
    if (opts.readAt != null && st && st.o.readFrame) {
      eb.reading = true;
      st.o.readFrame(opts.readAt).then(function (m) {
        if (eb.ticket !== ticket || $('epBrowser').hidden) return;
        eb.reading = false;
        var e = m && inList(m.entry);
        if (e) { eb.suggest = [{ e: e, why: 'Read on screen at ' + fmt(opts.readAt, false) }].concat(eb.suggest.filter(function (x) { return keyOf(x.e) !== keyOf(e); })).slice(0, 4); eb.top = true; }
        ebRender();
      }, function () { if (eb.ticket === ticket) { eb.reading = false; ebRender(); } });
    }
    (opts.marked || []).forEach(function (e) { eb.marked[keyOf(e)] = 1; });
    var seasons = []; eb.list.forEach(function (e) { if (seasons.indexOf(e.season) < 0) seasons.push(e.season); });
    seasons.sort(function (a, b) { return (a === 0) - (b === 0) || a - b; });
    eb.season = opts.season != null && seasons.indexOf(opts.season) >= 0 ? opts.season : seasons[0];
    $('ebTitle').textContent = opts.title || 'Choose the episode';
    var tabs = $('ebSeasons'); tabs.textContent = '';
    seasons.forEach(function (sn) {
      tabs.appendChild(el('button', { type: 'button', 'data-season': sn, 'aria-pressed': sn === eb.season ? 'true' : 'false', text: sn === 0 ? 'Specials' : 'Season ' + sn,
        onclick: function () { eb.season = sn; $('ebSearch').value = ''; ebRender(); } }));
    });
    // Place it next to the button, inside the window it belongs to.
    var a = anchor.getBoundingClientRect(), h = host.getBoundingClientRect();
    var W = 420, H = 460;
    var hostW = host === document.body ? window.innerWidth : h.width, hostH = host === document.body ? window.innerHeight : h.height;
    var left = clamp(a.left - h.left + (host.scrollLeft || 0) - 40, 8, hostW - W - 8);
    var top = a.bottom - h.top + (host.scrollTop || 0) + 6;
    if (a.bottom + H + 12 > window.innerHeight) top = Math.max(8, a.top - h.top + (host.scrollTop || 0) - H - 6);
    box.style.left = left + 'px'; box.style.top = top + 'px';
    box.hidden = false;
    $('ebSearch').value = '';
    ebRender();
    setTimeout(function () { $('ebSearch').focus(); }, 0);
  }
  function ebClose() { $('epBrowser').hidden = true; eb.onPick = null; eb.ticket = null; }
  function ebRender() {
    var q = $('ebSearch').value.trim();
    var rows;
    var se = q.match(/^s?(\d{1,2})\s*[ex]\s*(\d{1,3})$/i);
    if (se) rows = eb.list.filter(function (e) { return e.season === +se[1] && e.number === +se[2]; });
    else if (/^\d{1,3}$/.test(q)) rows = eb.list.filter(function (e) { return e.number === +q && (e.season === eb.season); }).concat(eb.list.filter(function (e) { return e.number === +q && e.season !== eb.season; }));
    else if (q) {
      var ql = q.toLowerCase();
      var sim = root.ShelfParser && root.ShelfParser.titleSimilarity;
      rows = eb.list.map(function (e) {
        var nm = (e.name || '').toLowerCase();
        var s = nm.indexOf(ql) === 0 ? 3 : nm.indexOf(ql) > 0 ? 2 : sim ? sim(q, e.name) : 0;
        return { e: e, s: s };
      }).filter(function (x) { return x.s >= 0.55; }).sort(function (a, b) { return b.s - a.s; }).map(function (x) { return x.e; });
    } else rows = eb.list.filter(function (e) { return e.season === eb.season; });
    // Searching looks across every season; the tabs show where you are.
    document.querySelectorAll('#ebSeasons button').forEach(function (b) { b.setAttribute('aria-pressed', !q && +b.dataset.season === eb.season ? 'true' : 'false'); });
    // (Not while searching: then the matches are what you want.)
    var sugg = q ? [] : eb.suggest;
    eb.rows = sugg.map(function (s) { return s.e; }).concat(rows.slice(0, 300));
    eb.sel = eb.top && sugg.length ? 0 : Math.max(0, eb.rows.findIndex(function (e) { return eb.marked[keyOf(e)]; }));
    var list = $('ebList'); list.textContent = '';
    if (!q && (sugg.length || eb.reading)) {
      list.appendChild(el('div', { class: 'eb-group', text: 'Suggested' }));
      if (eb.reading) list.appendChild(el('div', { class: 'eb-reading' }, [el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: 'Reading the title on screen…' })]));
    }
    if (!eb.rows.length) { list.appendChild(el('p', { class: 'eb-empty', text: q ? 'No episode matches “' + q + '”. Try part of the title, or a number like S01E08.' : 'No episodes listed.' })); return; }
    eb.rows.forEach(function (e, i) {
      var on = eb.marked[keyOf(e)], why = i < sugg.length ? sugg[i].why : '';
      if (!q && sugg.length && i === sugg.length) list.appendChild(el('div', { class: 'eb-group', text: eb.season === 0 ? 'Specials' : 'Season ' + eb.season }));
      list.appendChild(el('button', { type: 'button', class: 'eb-row' + (i === eb.sel ? ' is-sel' : '') + (on ? ' is-marked' : '') + (why ? ' is-suggest' : ''), role: 'option', 'aria-selected': i === eb.sel ? 'true' : 'false',
        onclick: function () { ebPick(e); }, onmousemove: function () { if (eb.sel !== i) { eb.sel = i; ebMark(); } } }, [
        el('span', { class: 'eb-code', text: code(e) }),
        el('span', { class: 'eb-name', text: e.name || '(no title)' }),
        el('span', { class: 'eb-meta', text: why || [e.aired ? e.aired.slice(0, 4) : '', e.runtime ? e.runtime + ' min' : ''].filter(Boolean).join(' · ') }),
        on ? el('span', { class: 'eb-on', text: '✓' }) : el('span')
      ]));
    });
    ebMark(true);
  }
  function ebMark(scroll) {
    document.querySelectorAll('#ebList .eb-row').forEach(function (b, i) {
      b.classList.toggle('is-sel', i === eb.sel); b.setAttribute('aria-selected', i === eb.sel ? 'true' : 'false');
      if (scroll && i === eb.sel) b.scrollIntoView({ block: 'nearest' });
    });
  }
  function ebPick(e) { var fn = eb.onPick; ebClose(); if (fn) fn(e); }
  function ebWire() {
    $('ebSearch').addEventListener('input', ebRender);
    $('ebSearch').addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ebClose(); }
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); eb.sel = clamp(eb.sel + (ev.key === 'ArrowDown' ? 1 : -1), 0, eb.rows.length - 1); ebMark(true); }
      else if (ev.key === 'Enter') { ev.preventDefault(); if (eb.rows[eb.sel]) ebPick(eb.rows[eb.sel]); }
    });
    $('ebClose').addEventListener('click', ebClose);
    document.addEventListener('mousedown', function (ev) {
      var box = $('epBrowser');
      if (!box.hidden && !box.contains(ev.target) && !ev.target.closest('[data-opens-browser]')) ebClose();
    }, true);
  }

  // =====================================================================
  // The Check Episodes window
  // =====================================================================
  var st = null;
  // Still frames of title cards, fetched once per window (each one is a small job for the video
  // tool; redrawing the panel must never ask for them again).
  var frames = new Map();
  function frameImg(t, w, alt) {
    var key = st.token + '@' + t.toFixed(2) + '@' + w, img = el('img', { alt: alt || '', decoding: 'async' });
    if (!frames.has(key)) frames.set(key, st.o.native.mediaFrame(st.token, t, w).then(function (b) { return b ? URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })) : null; }).catch(function () { return null; }));
    frames.get(key).then(function (u) { if (u) img.src = u; });
    return img;
  }
  var stillUrl = null; // the picture shown at once while the player loads (freed when the window closes)
  function dropFrames() {
    frames.forEach(function (p) { p.then(function (u) { if (u) URL.revokeObjectURL(u); }); }); frames = new Map();
    if (stillUrl) { URL.revokeObjectURL(stillUrl); stillUrl = null; }
  }
  var ZOOMS = [0, 600, 180, 60, 20, 6]; // 0 = whole video
  var video, seeking = false, pendingSeek = null, rafId = 0, frameTimer = 0;

  function open(o) {
    st = {
      o: o, token: o.token, secs: o.secs || 1320, fps: o.fps || 24, list: o.list || [],
      mode: o.mode || 'one', cuts: [], parts: [], oneEntries: [], sel: 0, t: 0,
      cards: (o.cards || []).slice().sort(function (a, b) { return a.t - b.t; }),
      gaps: [], keys: [], zoom: 0, view: { a: 0, b: o.secs || 1320 }, playable: true, suggested: false, rate: 1
    };
    var ent = (o.entries || []).slice();
    st.oneEntries = ent.length ? ent : [];
    if (o.existing && o.existing.pieces) {
      st.mode = 'split';
      st.cuts = o.existing.pieces.slice(1).map(function (p) { return p.start; });
      st.parts = o.existing.pieces.map(function (p) { return { entry: p.entry }; });
      st.suggested = true;
    } else {
      st.parts = (ent.length ? ent : [null]).map(function (e) { return { entry: e }; });
    }
    $('edFile').textContent = o.name + (o.position ? '   ·   ' + o.position : '') + (o.remote ? '   ·   on your Plex server' : '');
    info('');
    $('edBusy').hidden = true; $('edUndo').disabled = $('edRedo').disabled = true;
    video = $('edVideo');
    video.hidden = false; $('edFrame').hidden = true; $('edQuick').hidden = true; $('edFallback').hidden = true;
    seeking = false; pendingSeek = null;
    $('edPlay').disabled = false; $('edAround').disabled = false; document.querySelectorAll('#edSpeed button').forEach(function (b) { b.disabled = false; b.setAttribute('aria-pressed', b.dataset.rate === '1' ? 'true' : 'false'); });
    video.playbackRate = 1;
    video.src = 'shelf-media://v/' + st.token;
    video.onerror = function () { useFrames('this video format can’t play inside Shelf'); };
    video.onloadedmetadata = function () {
      if (!st) return;
      if (video.videoWidth === 0) { useFrames('this video’s picture can’t play inside Shelf'); return; }
      seeking = false; pendingSeek = null; doSeek(st.t);
    };
    video.onseeked = function () {
      seeking = false;
      if (pendingSeek != null) { var t = pendingSeek; pendingSeek = null; doSeek(t); return; }
      // The real frame is on screen: take the quick preview picture (and any stand-in frame) away.
      if (st && st.playable && !st.dragging) { $('edQuick').hidden = true; if (Math.abs(video.currentTime - st.t) < 0.06) { clearTimeout(assistTimer); $('edFrame').hidden = true; } }
    };
    video.onplay = function () { clearTimeout(assistTimer); $('edFrame').hidden = true; $('edQuick').hidden = true; syncPlay(); };
    video.onpause = syncPlay;
    var whole = 'shelf-media://s/' + st.token + '?from=0&to=' + st.secs.toFixed(1) + '&n=48&w=96&key=1';
    $('edStripBase').src = whole; st.baseStrip = { url: whole, a: 0, b: st.secs, n: 48 };
    st.scrub = null; st.tlStrip = null; st.oldStrip = null;
    ['edStripImg', 'edStripOld'].forEach(function (id) { $(id).removeAttribute('src'); $(id).classList.add('is-off'); });
    $('edTotal').textContent = '/ ' + fmt(st.secs, false);
    lastHead = {}; syncPlay();
    $('editorSheet').showModal();
    setMode(st.mode, true);
    // Start on the first title card (the moment it was read, not its fade-in), or just before the first cut; with
    // neither, about a minute in (where most cartoons' cards are), never on the black first frame most videos start with.
    var startAt = st.cuts.length ? st.cuts[0] - 3 : st.cards.length ? (st.cards[0].t != null ? st.cards[0].t : st.cards[0].start) : Math.min(60, st.secs * 0.1);
    var look = o.lookFor; // looking for a title card Shelf couldn't read: start where it usually is
    if (look) startAt = look.part ? Math.max(0, st.secs * look.part / look.of - 20) : Math.min(40, st.secs * 0.04);
    setZoom(st.cuts.length || st.cards.length || look ? 3 : 0, startAt, true);
    seek(startAt);
    // A picture at once (the player can take a few seconds to show its first frame of a big video): the frame itself,
    // until the player has caught up (see onseeked).
    var tok0 = st.token;
    o.native.mediaFrame(st.token, clamp(startAt, 0, Math.max(0, st.secs - 0.04)), 960).then(function (b) {
      if (!b || !st || st.token !== tok0 || !st.playable || (!seeking && pendingSeek == null && video.readyState >= 2 && Math.abs(video.currentTime - st.t) < 0.06)) return;
      if (stillUrl) URL.revokeObjectURL(stillUrl);
      var f = $('edFrame'); f.src = stillUrl = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })); f.hidden = false;
    }).catch(function () {});
    if (look) setTimeout(function () { if (st) info('Find the title card for ' + (look.of > 1 ? 'part ' + (look.part + 1) : 'this video') + ' (play or scrub), then click Mark Title Card Here.'); }, 0);
    loop();
  }

  function close(keepBatch) {
    if (!st) return;
    cancelAnimationFrame(rafId); clearTimeout(frameTimer); clearTimeout(assistTimer); clearTimeout(stripTimer); clearTimeout(marksTimer);
    cancelAnimationFrame(soonRaf); soonRaf = 0; soonMoving = null; $('edKeys').hidden = true;
    var o = st.o, token = st.token, marks = st.pendingMarks;
    st = null; ebClose();
    video.pause();
    // The window goes away at once; letting go of the video and its pictures happens just after,
    // so closing never waits on them.
    if ($('editorSheet').open) $('editorSheet').close();
    if (marks) o.onMarks(marks.list, marks.secs);
    setTimeout(function () {
      if (st) return; // opened again meanwhile
      video.removeAttribute('src'); video.load();
      ['edStripBase', 'edStripImg', 'edStripOld'].forEach(function (id) { $(id).removeAttribute('src'); });
      dropFrames();
    }, 60);
    o.native.closeSplit(token, keepBatch === true ? false : true);
    if (o.onClose) o.onClose();
  }

  function useFrames(why) {
    if (!st || !st.playable) return;
    st.playable = false;
    video.hidden = true; $('edFrame').hidden = false; $('edQuick').hidden = false;
    $('edFallback').hidden = false; $('edFallback').textContent = 'Frame preview: ' + why;
    $('edPlay').disabled = true; $('edAround').disabled = true; $('edAround').title = 'Can’t play this video inside Shelf; scrub or step through it instead';
    document.querySelectorAll('#edSpeed button').forEach(function (b) { b.disabled = true; });
    seek(st.t);
  }

  // ---- Playhead ----
  // Ask the player to jump; only one jump at a time (the latest wins), and never before the video
  // has loaded (a jump then is silently ignored and would never report back).
  var seekStarted = 0;
  function doSeek(t) {
    if (video.readyState < 1) { pendingSeek = t; return; }
    seeking = true; seekStarted = Date.now();
    video.currentTime = t;
  }
  function seek(t, dragging) {
    if (!st || !isFinite(t)) return;
    t = clamp(t, 0, Math.max(0, st.secs - 0.04));
    st.t = t;
    // A jump that never reported back (rare) doesn't block the next one.
    if (seeking && Date.now() - seekStarted > 1500) seeking = false;
    if (st.playable) {
      // While dragging, a quick preview picture follows your hand at once; the player catches up
      // behind it, and the real frame replaces it the moment it's ready.
      if (dragging) proxy($('edQuick'), t);
      if (seeking || video.readyState < 1) pendingSeek = t; else doSeek(t);
      if (!dragging) assist(t);
    } else showFrame(t);
    if (!dragging) keepInView(t);
    drawHead();
  }
  // Some videos (many MKVs) make the player read through the file to reach a spot, so a jump can
  // take a while. If the player hasn't caught up shortly after you stop, show the exact frame
  // (fetched directly, which is fast) until it has.
  var assistTimer = 0;
  function assist(t) {
    clearTimeout(assistTimer);
    assistTimer = setTimeout(function () {
      if (!st || !st.playable || st.dragging || !video.paused || Math.abs(st.t - t) > 0.001) return;
      if (!seeking && pendingSeek == null && Math.abs(video.currentTime - t) < 0.06) return;
      var img = new Image();
      img.onload = function () {
        if (!st || Math.abs(st.t - t) > 0.001 || st.dragging) return;
        if (!seeking && pendingSeek == null && Math.abs(video.currentTime - t) < 0.06) return; // caught up meanwhile
        var f = $('edFrame'); f.src = img.src; f.hidden = false; $('edQuick').hidden = true;
      };
      img.src = 'shelf-media://f/' + st.token + '?t=' + t.toFixed(3) + '&w=1280&slot=exact';
    }, 120);
  }
  // The best quick picture for a moment: the dense one for this view, else the whole-video one.
  function proxyFor(t) {
    var list = [st.scrub, st.tlStrip, st.baseStrip];
    for (var k = 0; k < list.length; k++) { var x = list[k]; if (x && x.n && t >= x.a && t <= x.b) return x; }
    return null;
  }
  function proxy(node, t) {
    var tl = proxyFor(t);
    if (!tl) return false;
    var i = clamp(Math.round((t - tl.a) / (tl.b - tl.a) * tl.n - 0.5), 0, tl.n - 1);
    node.style.backgroundImage = 'url("' + tl.url + '")';
    node.style.backgroundSize = (tl.n * 100) + '% 100%';
    node.style.backgroundPosition = (tl.n > 1 ? i / (tl.n - 1) * 100 : 0) + '% 0';
    node.hidden = false;
    return true;
  }
  // Without the player: show the nearest strip frame at once, then the exact frame when you pause.
  function showFrame(t) {
    proxy($('edQuick'), t);
    clearTimeout(frameTimer);
    frameTimer = setTimeout(function () {
      if (!st) return;
      var img = new Image();
      img.onload = function () { if (st && Math.abs(st.t - t) < 0.01) { $('edFrame').src = img.src; } };
      img.src = 'shelf-media://f/' + st.token + '?t=' + t.toFixed(3) + '&w=960&slot=exact';
    }, 110);
  }
  function now() { return st ? (st.playable && !seeking && pendingSeek == null ? video.currentTime : st.t) : 0; }
  function loop() {
    if (!st) return;
    if (st.playable && !video.paused) {
      st.t = video.currentTime;
      if (st.stopAt != null && st.t >= st.stopAt) { video.pause(); st.stopAt = null; }
      keepInView(st.t, true);
      drawHead();
    }
    rafId = requestAnimationFrame(loop);
  }
  var PLAY = 'M8 5.5v13l10.5-6.5z', PAUSE = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';
  function syncPlay() {
    var playing = st && st.playable && !video.paused, b = $('edPlay');
    b.setAttribute('aria-pressed', playing ? 'true' : 'false');
    b.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    b.querySelector('path').setAttribute('d', playing ? PAUSE : PLAY);
  }
  function play(from, to) {
    if (!st || !st.playable) return;
    if (from != null) seek(from);
    st.stopAt = to != null ? to : null;
    video.play();
  }
  // A soft flash on the picture, so a jump is felt.
  function flash() { replay($('edFlash'), 'go'); }

  // ---- Which part the playhead is in ----
  function bounds() { return [0].concat(st.mode === 'split' ? st.cuts : [], [st.secs]); }
  function partAt(t) { var b = bounds(); for (var i = 0; i < b.length - 1; i++) if (t < b[i + 1]) return i; return b.length - 2; }
  function cardStart(c) { return c.start != null ? c.start : c.t; }
  // The title card the big button jumps to: the one you're at, else the next one (else the last).
  function cardTarget() {
    var t = st.t, at = st.cards.filter(function (c) { return Math.abs(cardStart(c) - t) < 0.6 || (t >= cardStart(c) && t <= c.t + 1); })[0];
    if (at) return { c: at, at: true };
    var nx = st.cards.filter(function (c) { return cardStart(c) > t; })[0];
    return { c: nx || st.cards[st.cards.length - 1], at: false };
  }
  var lastHead = {};
  function drawHead() {
    markBtn();
    if (!st) return;
    var t = st.t, txt = fmt(t);
    if (lastHead.clock !== txt) { $('edClock').textContent = txt; lastHead.clock = txt; }
    // (Slid along rather than placed: moving it never makes the page lay itself out again.)
    var v = st.view, pct = (t - v.a) / (v.b - v.a) * 100, head = $('edHead');
    head.style.transform = 'translateX(' + pct + '%)'; head.hidden = pct < 0 || pct > 100;

    // Which part / episode you're in: chip on the picture, highlighted in the lane and the panel.
    var i = partAt(t), split = st.mode === 'split', part = split ? st.parts[i] : null;
    var key = st.mode + ':' + i + ':' + (part && part.entry ? keyOf(part.entry) : '');
    if (lastHead.part !== key) {
      lastHead.part = key;
      var chip = $('edPartChip');
      if (split && part) {
        chip.hidden = false; chip.dataset.part = i % 2;
        chip.replaceChildren.apply(chip, [el('i', { text: String(i + 1) }), part.entry ? el('code', { text: code(part.entry) }) : null, el('span', { text: part.entry ? part.entry.name : 'No episode chosen yet' })].filter(Boolean));
      } else chip.hidden = true;
      document.querySelectorAll('#edParts .ed-seg').forEach(function (n, k) { n.classList.toggle('is-cur', split && k === i); });
      document.querySelectorAll('#edPanel .ed-part').forEach(function (n, k) { n.classList.toggle('is-cur', split && k === i); });
    }
    // The title-card button on the picture.
    var nav = $('edCardNav');
    nav.hidden = !st.cards.length;
    if (st.cards.length) {
      var tg = cardTarget(), ck = (tg.at ? 'at:' : 'to:') + tg.c.key;
      if (lastHead.card !== ck) {
        lastHead.card = ck;
        $('edCardVerb').textContent = tg.at ? 'Title card' : 'Jump to';
        $('edCardName').textContent = '“' + tg.c.name + '”';
        $('edCardTime').textContent = fmt(tg.c.t, false);
        $('edCardJump').classList.toggle('is-at', tg.at);
        $('edCardJump').title = tg.at ? 'You’re at the title card Shelf read for “' + tg.c.name + '”' : 'Jump to the title card “' + tg.c.name + '” (' + fmt(tg.c.t) + ')';
        document.querySelectorAll('#edCardList .ed-chip').forEach(function (n) { n.classList.toggle('is-at', tg.at && n.dataset.key === tg.c.key); });
      }
    }
  }

  // ---- Zoom + timeline ----
  var zoomAnim = 0;
  function setZoom(z, center, instant) {
    if (!st) return;
    st.zoom = clamp(z, 0, ZOOMS.length - 1);
    var span = Math.min(ZOOMS[st.zoom] || st.secs, st.secs);
    var c = center != null ? center : st.t;
    var a = clamp(c - span / 2, 0, Math.max(0, st.secs - span));
    $('edZoomLabel').textContent = st.zoom === 0 ? 'Whole video' : (span >= 60 ? Math.round(span / 60) + ' min' : Math.round(span) + ' sec') + ' view';
    $('edZoomOut').disabled = $('edZoomFit').disabled = st.zoom === 0; $('edZoomIn').disabled = st.zoom === ZOOMS.length - 1;
    animateView({ a: a, b: a + span }, instant);
  }
  // Glide the visible stretch to its new place (zooming feels continuous, not a jump).
  function animateView(to, instant) {
    cancelAnimationFrame(zoomAnim);
    var from = st.view, t0 = performance.now(), dur = 220;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (instant || reduce || (Math.abs(from.a - to.a) < 1e-3 && Math.abs(from.b - to.b) < 1e-3)) { st.view = to; drawTimeline(); return; }
    // Interpolate in log-space for the width, so zooming in and out feel even.
    var w0 = Math.log(from.b - from.a), w1 = Math.log(to.b - to.a);
    var c0 = (from.a + from.b) / 2, c1 = (to.a + to.b) / 2;
    (function stepAnim() {
      if (!st) return;
      var k = Math.min(1, (performance.now() - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      var w = Math.exp(w0 + (w1 - w0) * e), c = c0 + (c1 - c0) * e;
      st.view = k < 1 ? { a: c - w / 2, b: c + w / 2 } : to;
      drawTimeline(k < 1);
      if (k < 1) zoomAnim = requestAnimationFrame(stepAnim);
    })();
  }
  function keepInView(t, follow) {
    var v = st.view, span = v.b - v.a;
    if (t < v.a || t > v.b) {
      var a = clamp(follow ? t - span * 0.1 : t - span / 2, 0, Math.max(0, st.secs - span));
      if (follow) { st.view = { a: a, b: a + span }; soon(); } else animateView({ a: a, b: a + span });
    }
  }
  // Mouse wheels and drags can ask for a redraw many times between two frames on screen: draw once, on the next.
  var soonRaf = 0, soonMoving = null;
  function soon(moving) {
    soonMoving = soonMoving === null ? !!moving : soonMoving && !!moving;
    if (soonRaf) return;
    soonRaf = requestAnimationFrame(function () { var m = soonMoving; soonRaf = 0; soonMoving = null; drawTimeline(m); });
  }
  // Put a strip picture where its stretch of video is, in the current view.
  function placeStrip(img, s0) {
    if (!s0) return;
    var v = st.view, span = v.b - v.a;
    img.style.left = ((s0.a - v.a) / span * 100) + '%';
    img.style.width = ((s0.b - s0.a) / span * 100) + '%';
  }
  var stripTimer = 0;
  function drawTimeline(moving) {
    if (!st) return;
    var v = st.view, span = v.b - v.a, X = function (t) { return (t - v.a) / span * 100; };
    // Ruler: labelled ticks, with small ones in between (only redrawn when the view moved).
    var ticks = $('edTicks'), tkKey = v.a.toFixed(3) + ':' + v.b.toFixed(3);
    if (ticks.dataset.view !== tkKey) {
      ticks.dataset.view = tkKey;
      var tk = [], steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
      var step = steps.filter(function (s2) { return span / s2 <= 10; })[0] || 600;
      var minor = step / (step >= 60 ? 4 : step >= 10 ? 5 : step >= 2 ? 4 : 5);
      for (var m = Math.ceil(v.a / minor) * minor; m <= v.b; m += minor) {
        var major = Math.abs(m / step - Math.round(m / step)) < 1e-6;
        tk.push(el('span', { class: 'ed-tick' + (major ? '' : ' minor'), style: 'left:' + X(m) + '%' }, major ? [el('i', { text: fmt(m, step < 1 ? undefined : false) })] : null));
      }
      ticks.replaceChildren.apply(ticks, tk);
    }
    // The episode lane, and the parts on the overview.
    var b = bounds(), split = st.mode === 'split', lane = [], ov = [], cur = partAt(st.t);
    for (var i = 0; i < b.length - 1; i++) {
      var e = split ? st.parts[i] && st.parts[i].entry : null;
      var label = split
        ? (e ? [el('code', { text: code(e) }), el('span', { text: e.name })] : [el('span', { text: 'Part ' + (i + 1) + ': choose an episode' })])
        : (st.oneEntries.length ? [el('code', { text: st.oneEntries.map(code).join(' + ') }), el('span', { text: st.oneEntries.map(function (x) { return x.name; }).join(' & ') })] : [el('span', { text: 'Choose which episode this is' })]);
      lane.push(el('div', { class: 'ed-seg' + ((split ? !e : !st.oneEntries.length) ? ' is-empty' : '') + (split && i === cur ? ' is-cur' : ''), 'data-part': i % 2,
        style: 'left:' + X(b[i]) + '%;width:' + ((b[i + 1] - b[i]) / span * 100) + '%' }, [el('div', {}, label)]));
    }
    $('edParts').replaceChildren.apply($('edParts'), lane);
    // Marks: quiet gaps, title cards, cuts
    var mk = [], om = [];
    st.gaps.forEach(function (g) {
      if (g.b < v.a || g.a > v.b) return;
      mk.push(el('div', { class: 'ed-gap ' + g.kind, title: (g.kind === 'black' ? 'Black screen ' : 'Silence ') + fmt(g.a) + ' – ' + fmt(g.b), style: 'left:' + X(g.a) + '%;width:' + Math.max(0.2, (g.b - g.a) / span * 100) + '%' }));
    });
    st.cards.forEach(function (c) {
      if (c.t < v.a || c.t > v.b) return;
      mk.push(el('div', { class: 'ed-card' + (c.manual ? ' is-manual' : ''), style: 'left:' + X(c.t) + '%' }, [el('button', { type: 'button', 'data-card': c.key, title: 'Title card “' + c.name + '”, ' + (c.manual ? 'marked by you at ' : c.guess ? 'about ' : c.heard ? 'about (heard) ' : 'read at ') + fmt(c.t) + '. Click to go there.', text: (c.guess ? '≈ ' : '') + c.name })]));
    });
    if (split) st.cuts.forEach(function (c, k) {
      if (c < v.a || c > v.b) return;
      mk.push(el('div', { class: 'ed-cut' + (k === st.sel ? ' is-sel' : '') + (k === st.justSet ? ' is-new' : '') + (st.dragCut === k ? ' is-drag' : ''), 'data-cut': k, style: 'left:' + X(c) + '%',
        title: 'Split point ' + (k + 1) + ' at ' + fmt(c) + '. Drag this handle to move it (it snaps to the black gap); click to go there.' }, [el('span', { class: 'ed-cut-grip' }, [scissors(), String(k + 1)])]));
    });
    st.justSet = null;
    $('edMarks').replaceChildren.apply($('edMarks'), mk);
    lastHead.part = null;
    drawHead();
    // Pictures: the whole-video strip underneath (always there), the last detailed strip stretched
    // into place straight away, and a sharp one for this view swapped in when it's ready.
    placeStrip($('edStripBase'), st.baseStrip);
    placeStrip($('edStripImg'), st.tlStrip);
    placeStrip($('edStripOld'), st.oldStrip);
    clearTimeout(stripTimer);
    if (moving) return;
    stripTimer = setTimeout(loadStrip, 120);
  }
  function loadStrip() {
    if (!st) return;
    var v = st.view, span = v.b - v.a;
    var box = $('edStrip'), w = box.clientWidth || 600, h = box.clientHeight || 62;
    var n = clamp(Math.round(w / (h * 16 / 9)), 4, 24);
    var key = span > 150 ? 1 : 0;
    var url = 'shelf-media://s/' + st.token + '?from=' + v.a.toFixed(2) + '&to=' + v.b.toFixed(2) + '&n=' + n + '&w=192&key=' + key + '&slot=view';
    if (st.tlStrip && st.tlStrip.url === url) return;
    var want = { url: url, a: v.a, b: v.b, n: n };
    st.wantStrip = url;
    var img = new Image();
    img.onload = function () {
      if (!st || st.wantStrip !== url) return;
      // Keep the old picture underneath while the new one fades in.
      var cur = $('edStripImg'), old = $('edStripOld');
      if (st.tlStrip) { old.src = st.tlStrip.url; st.oldStrip = st.tlStrip; placeStrip(old, st.oldStrip); old.classList.remove('is-off'); }
      cur.classList.add('is-off'); cur.src = url; st.tlStrip = want; placeStrip(cur, want);
      requestAnimationFrame(function () { cur.classList.remove('is-off'); });
      box.classList.remove('is-loading');
    };
    box.classList.add('is-loading');
    img.src = url;
    // Quick pictures for this view (up to 2 a second): what you see instantly while scrubbing
    // and skimming, before the exact frame arrives.
    {
      var dn = clamp(Math.round(span * 2), 8, 160), dkey = span > 120 ? 1 : 0;
      var durl = 'shelf-media://s/' + st.token + '?from=' + v.a.toFixed(2) + '&to=' + v.b.toFixed(2) + '&n=' + dn + '&w=192&key=' + dkey + '&slot=dense';
      if (!st.scrub || st.scrub.url !== durl) {
        var dimg = new Image();
        dimg.onload = function () { if (st) { st.scrub = { url: durl, a: v.a, b: v.b, n: dn }; if (!st.playable) showFrame(st.t); } };
        dimg.src = durl;
      }
    }
  }

  // ---- Modes: one file vs split ----
  function showMode() {
    document.querySelectorAll('#edMode button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.mode === st.mode ? 'true' : 'false'); });
    $('editorSheet').classList.toggle('is-split', st.mode === 'split');
  }
  function setMode(m, first) {
    if (!st) return;
    st.mode = m;
    showMode();
    if (m === 'split') {
      if (st.parts.length < 2) {
        // Splitting something we thought was one episode: start with two parts, the second being the next episode.
        var e0 = st.parts[0] && st.parts[0].entry;
        st.parts = [{ entry: e0 }, { entry: e0 ? next(e0) : null }];
      }
      if (!st.suggested) suggest();
    }
    drawAll();
    if (first && m === 'one') info('Scrub or play to check which episode this is. Holds more than one? Use + Add Another Episode, or Split Into Files to give each its own file.');
    if (!first) info(m === 'split'
      ? 'Split view: each part becomes its own file. Move the playhead to where a part starts, then Move Cut to Playhead.'
      : 'One file: it keeps one name, listing the episodes in it.');
  }
  function next(e) {
    var l = st.list.filter(function (x) { return x.number != null; });
    var i = l.findIndex(function (x) { return keyOf(x) === keyOf(e); });
    return i >= 0 && l[i + 1] ? l[i + 1] : null;
  }
  function prev(e) {
    var l = st.list.filter(function (x) { return x.number != null; });
    var i = l.findIndex(function (x) { return keyOf(x) === keyOf(e); });
    return i > 0 ? l[i - 1] : null;
  }
  function byKey(k) { return st.list.filter(function (x) { return x.number != null && keyOf(x) === k; })[0] || null; }
  // The episode a title card names, as a part's episode.
  function entryOf(c) {
    var e = byKey(c.key), sn = String(c.key).split('x');
    return { season: e ? e.season : +sn[0], number: e ? e.number : +sn[1], name: e ? e.name : c.name, runtime: (e && e.runtime) || null, how: c.manual ? 'manual' : 'card' };
  }
  // A part's likeliest episodes, for one-click answers: a title card read inside it, the episode after the
  // part before it (and before the part after it), and what the file's name said. Never one another part has.
  function likely(i) {
    var used = {}, out = [], b = bounds();
    st.parts.forEach(function (p, j) { if (j !== i && p.entry) used[keyOf(p.entry)] = 1; });
    var add = function (e, why) { if (e && e.number != null && !used[keyOf(e)] && !out.some(function (x) { return keyOf(x.e) === keyOf(e); })) out.push({ e: e, why: why }); };
    st.cards.forEach(function (c) { var t = cardStart(c); if (t >= b[i] - 1 && t < b[i + 1]) add(entryOf(c), 'Its title card is in this part'); });
    var pv = st.parts[i - 1] && st.parts[i - 1].entry, nx = st.parts[i + 1] && st.parts[i + 1].entry;
    if (pv) add(next(pv), 'Comes after part ' + i + '’s episode');
    if (nx) add(prev(nx), 'Comes before part ' + (i + 2) + '’s episode');
    (st.o.entries || []).forEach(function (e) { add(byKey(keyOf(e)) || e, 'What the file’s name says'); });
    return out.slice(0, 3);
  }
  // Guesses for the episode at t (one-file mode, or a mark): title cards read near it, what the file's name says, and
  // the episodes either side of the one chosen now. (Its own "read on screen" comes first when it's found.)
  function suggestAt(t, cur) {
    var out = [], add = function (e, why) { if (e && e.number != null && !(cur && keyOf(cur) === keyOf(e)) && !out.some(function (x) { return keyOf(x.e) === keyOf(e); })) out.push({ e: e, why: why }); };
    st.cards.filter(function (c) { return !c.manual && Math.abs(cardStart(c) - t) < 120; }).forEach(function (c) { add(entryOf(c), 'Title card at ' + fmt(c.t, false)); });
    (st.o.entries || []).forEach(function (e) { add(byKey(keyOf(e)) || e, 'What the file’s name says'); });
    if (cur) { add(next(cur), 'The next episode'); add(prev(cur), 'The episode before'); }
    return out.slice(0, 3);
  }
  // An episode swapped for another (Change…) or taken out (Remove): its title card on the timeline goes with it. The
  // card stays where it is under the new episode's name when that one has none of its own (it's the same card, read
  // or guessed wrong); otherwise it's dropped. Only once the old episode is nowhere in this file any more.
  function cardFollows(old, pick) {
    if (!old || (pick && keyOf(old) === keyOf(pick))) return;
    var ok = keyOf(old), ents = st.mode === 'split' ? st.parts.map(function (p) { return p.entry; }) : st.oneEntries;
    if (ents.some(function (e) { return e && keyOf(e) === ok; })) return;
    var nk = pick ? keyOf(pick) : null, has = nk && st.cards.some(function (c) { return c.key === nk; }), moved = false, mine = false;
    st.cards = st.cards.reduce(function (out, c) {
      if (c.key !== ok) { out.push(c); return out; }
      if (c.manual) mine = true;
      if (pick && !has && !moved) { moved = true; out.push(Object.assign({}, c, { key: nk, name: pick.name, season: pick.season, number: pick.number, text: '' })); }
      return out;
    }, []);
    if (mine) marksChanged();
  }
  function setPart(i, x, how) {
    var pick = { season: x.season, number: x.number, name: x.name, runtime: x.runtime || null, how: how || 'manual' };
    var old = st.parts[i].entry;
    st.parts.forEach(function (p, j) { if (j !== i && p.entry && keyOf(p.entry) === keyOf(pick)) p.entry = null; });
    st.parts[i].entry = pick; st.newKey = keyOf(pick);
    cardFollows(old, pick);
    drawAll();
    info('Part ' + (i + 1) + ' is ' + code(pick) + ' “' + pick.name + '”.');
  }
  // Read Title Cards from inside this window (this video only), then fill in what they show.
  function readCardsHere() {
    if (!st || st.reading || !st.o.readCards) return;
    var tok = st.token;
    st.reading = true; drawCards();
    info('Reading the title cards in this video… This takes about a minute.');
    st.o.readCards().then(function (r) {
      if (!st || st.token !== tok) return;
      st.reading = false;
      var got = (r && r.cards) || [];
      var mine = st.cards.filter(function (c) { return c.manual; });
      st.cards = mine.concat(got.filter(function (c) { return !c.manual && !mine.some(function (m) { return m.key === c.key; }); })).sort(function (a, b) { return a.t - b.t; });
      var read = st.cards.filter(function (c) { return !c.manual; });
      if (!read.length) { drawAll(); info('No title card could be read in this video. Find one yourself (play or scrub) and click Mark Title Card Here.'); return; }
      var names = read.map(function (c) { return '“' + c.name + '”'; }).join(', ');
      if (st.mode === 'split') {
        var b = bounds();
        st.parts.forEach(function (p, i) {
          if (p.entry && p.entry.how === 'manual') return;
          var c = st.cards.filter(function (x) { var t = cardStart(x); return t >= b[i] - 1 && t < b[i + 1]; })[0];
          if (c) p.entry = entryOf(c);
        });
      } else {
        var ents = read.map(entryOf).sort(function (p, q) { return p.season - q.season || p.number - q.number; });
        var apart = ents.length > 1 && !ents.every(function (y, j) { return j === 0 || (y.season === ents[j - 1].season && y.number === ents[j - 1].number + 1); });
        if (apart) {
          // Not next to each other in the list: they need a file each. Split, in the order they play.
          st.parts = read.map(function (c) { return { entry: entryOf(c) }; }); st.suggested = false;
          setMode('split');
          info('Read ' + names + '. They aren’t next to each other in the episode list, so each needs its own file. Shelf is finding where to cut.');
          return;
        }
        st.oneEntries = ents;
      }
      drawAll();
      info('Read ' + read.length + ' title card' + (read.length === 1 ? '' : 's') + ': ' + names + '.');
    }, function (e) { if (st && st.token === tok) { st.reading = false; drawCards(); info('Couldn’t read the title cards: ' + e.message); } });
  }
  // First guesses for cuts: before each part's title card, else from the episodes' lengths.
  function suggest() {
    st.suggested = true;
    st.settling = (st.settling || 0) + 1; // (the cuts aren't settled until the gaps are found: one step for Undo)
    var n = st.parts.length, total = 0, acc = 0;
    st.parts.forEach(function (p) { total += (p.entry && p.entry.runtime) || 11; });
    var hints = [];
    for (var i = 1; i < n; i++) {
      acc += (st.parts[i - 1].entry && st.parts[i - 1].entry.runtime) || 11;
      var e = st.parts[i].entry, card = e && st.cards.filter(function (c) { return c.key === keyOf(e); })[0];
      var hasCard = card && !card.guess && !card.unplaced && (!card.heard || card.boundary);
      if (hasCard) {
        hints.push({ card: card.start != null ? card.start : card.t });
      } else {
        var pe = st.parts[i - 1].entry, pc = pe && st.cards.filter(function (c) { return c.key === keyOf(pe); })[0];
        var pLen = pe && pe.runtime ? (pe.runtime % 15 === 0 ? pe.runtime * 0.75 : pe.runtime) * 60 : null;
        var est = pc && !pc.guess && !pc.unplaced && (!pc.heard || pc.boundary) && pLen && pc.t + pLen < st.secs - 45 ? pc.t + pLen : st.secs * acc / total;
        hints.push({ est: est });
      }
    }
    st.cuts = hints.map(function (h) { return h.card != null ? Math.max(1, h.card - 2) : h.est; });
    st.cuts.sort(function (a, b) { return a - b; });
    $('edBusy').hidden = false; $('edSave').disabled = true;
    info('Looking for the black, silent moment between the episodes…');
    var tok = st.token;
    st.o.native.splitSuggest(tok, hints).then(function (res) {
      if (!st || st.token !== tok) return;
      var why = [];
      res.forEach(function (g, i) {
        if (!g) return;
        st.cuts[i] = g.at;
        var wh = g.why === 'black + silence' ? 'a black, silent moment' : g.why === 'black' ? 'a black screen' : g.why === 'silence' ? 'a silent moment' : g.from === 'card' ? 'just before the title card' : 'from the episodes’ lengths';
        why.push('Cut ' + (i + 1) + ' at ' + fmt(g.at) + ' (' + wh + ')');
      });
      st.cuts.sort(function (a, b) { return a - b; });
      info('Shelf’s suggestion: ' + why.join('; ') + '. Check the frames either side of it below, or Preview Cut.');
      return around(st.cuts[0]);
    }).catch(function (e) { if (st) info('Couldn’t find a gap (' + e.message + '). Move the playhead to where the next episode starts, then Move Cut to Playhead.'); })
      .then(function () { if (!st || st.token !== tok) return; st.settling = Math.max(0, st.settling - 1); $('edBusy').hidden = true; drawAll(); seek(st.cuts[st.sel] - 3); });
  }
  function around(t) {
    return st.o.native.splitAround(st.token, t).then(function (q) {
      if (!st) return;
      st.keys = st.keys.concat(q.keys).filter(function (k, i, a) { return a.indexOf(k) === i; }).sort(function (a, b) { return a - b; });
      q.black.forEach(function (g) { addGap('black', g); }); q.silence.forEach(function (g) { addGap('silence', g); });
    });
  }
  function addGap(kind, g) { if (!st.gaps.some(function (x) { return x.kind === kind && Math.abs(x.a - g.a) < 0.2; })) st.gaps.push({ kind: kind, a: g.a, b: g.b }); }

  // ---- Cuts (only these buttons move them) ----
  function minPart() { return Math.min(30, st.secs / 8); }
  function setCutHere() {
    if (!st || st.mode !== 'split') return;
    var t = st.t, i = st.sel;
    if (!st.cuts.length) { addCut(); return; }
    var lo = (i ? st.cuts[i - 1] : 0) + minPart(), hi = (i < st.cuts.length - 1 ? st.cuts[i + 1] : st.secs) - minPart();
    if (t < lo || t > hi) { info('Cut ' + (i + 1) + ' has to stay between ' + fmt(lo) + ' and ' + fmt(hi) + '. Pick another cut with ‹ ›, or move the playhead.'); return; }
    snapAndSet(i, t);
  }
  function snapAndSet(i, t) {
    info('Setting cut ' + (i + 1) + '…');
    st.settling = (st.settling || 0) + 1;
    var tok = st.token, settled = function () { if (st && st.token === tok) st.settling = Math.max(0, st.settling - 1); return st && st.token === tok; };
    around(t).then(function () {
      if (!settled()) return;
      var k = st.keys.slice().sort(function (a, b) { return Math.abs(a - t) - Math.abs(b - t); })[0];
      var at = k != null && Math.abs(k - t) < 6 ? k : t;
      st.cuts[i] = at;
      info('Cut ' + (i + 1) + ' set at ' + fmt(at) + (Math.abs(at - t) > 0.05
        ? ' — ' + Math.abs(at - t).toFixed(1) + ' s from the playhead, at the nearest keyframe, so the cut doesn’t re-encode the video.'
        : ' (on a keyframe: a clean, lossless cut).'));
      st.justSet = i;
      drawAll(); seek(at);
    }, function () { if (settled()) { st.cuts[i] = t; drawAll(); } });
  }
  function addCut() {
    if (!st || st.mode !== 'split') return;
    var t = st.t, b = bounds();
    var i = partAt(t);
    if (t - b[i] < minPart() || b[i + 1] - t < minPart()) { info('Too close to another cut or the end. Move the playhead further into the part you want to split.'); return; }
    st.cuts.splice(i, 0, t);
    var prev = st.parts[i].entry;
    st.parts.splice(i + 1, 0, { entry: prev ? next(prev) : null });
    st.sel = i;
    snapAndSet(i, t);
  }
  function removeCut() {
    if (!st || st.mode !== 'split' || !st.cuts.length) return;
    var i = st.sel;
    st.cuts.splice(i, 1);
    st.parts.splice(i + 1, 1);
    st.sel = clamp(i - 1, 0, Math.max(0, st.cuts.length - 1));
    if (!st.cuts.length) { setMode('one'); return; }
    info('Cut deleted: those two parts are one now.');
    drawAll();
  }
  // Pick which cut the cut bar works on, and go to it.
  function selectCut(dir) {
    if (!st || st.mode !== 'split' || st.cuts.length < 2) return;
    st.sel = (st.sel + dir + st.cuts.length) % st.cuts.length;
    if (st.playable) video.pause();
    drawAll(); keepInView(st.cuts[st.sel]); seek(st.cuts[st.sel]); flash();
    info('Cut ' + (st.sel + 1) + ' of ' + st.cuts.length + ', at ' + fmt(st.cuts[st.sel]) + '.');
  }
  // Move the cut to the clean cutting point (keyframe) just before or after it: the finest a lossless cut can move.
  function nudgeCut(dir) {
    if (!st || st.mode !== 'split' || !st.cuts.length) return;
    var i = st.sel, c = st.cuts[i];
    var lo = (i ? st.cuts[i - 1] : 0) + minPart(), hi = (i < st.cuts.length - 1 ? st.cuts[i + 1] : st.secs) - minPart();
    around(c + dir * 10).then(function () {
      if (!st || st.cuts[i] !== c) return;
      var k = st.keys.filter(function (x) { return dir < 0 ? x < c - 0.02 : x > c + 0.02; }).sort(function (a, b) { return dir < 0 ? b - a : a - b; })[0];
      if (k == null || k < lo || k > hi) { info('There’s no other clean cutting point close by ' + (dir < 0 ? 'before' : 'after') + ' cut ' + (i + 1) + '.'); return; }
      st.cuts[i] = k; st.justSet = i;
      info('Cut ' + (i + 1) + ' moved to ' + fmt(k) + ', the clean cutting point ' + (dir < 0 ? 'before' : 'after') + ' (' + Math.abs(k - c).toFixed(1) + ' s ' + (dir < 0 ? 'earlier' : 'later') + ').');
      drawAll(); seek(k);
    });
  }
  function previewCut() {
    if (!st) return;
    var c = st.mode === 'split' && st.cuts.length ? st.cuts[st.sel] : st.t;
    if (st.playable) play(c - 4, c + 4); else seek(c);
  }

  // ---- Title cards ----
  function jumpCard(dir) {
    if (!st || !st.cards.length) return;
    var t = st.t, c = dir > 0 ? st.cards.filter(function (x) { return cardStart(x) > t + 0.5; })[0] : st.cards.filter(function (x) { return cardStart(x) < t - 0.5; }).pop();
    if (!c) c = dir > 0 ? st.cards[0] : st.cards[st.cards.length - 1];
    goCard(c);
  }
  // Go to a title card: where it starts on screen, zoomed in enough to see it.
  function goCard(c) {
    if (!st || !c) return;
    if (st.playable) video.pause();
    if (st.zoom < 3) setZoom(3, c.t); else keepInView(c.t);
    seek(cardStart(c)); flash();
    info(c.manual ? 'Title card “' + c.name + '”: you marked it at ' + fmt(c.t) + '.' : c.guess ? 'Title card “' + c.name + '”: about here (its lettering couldn’t be read). Step with ← → to find it, then Mark Title Card Here.' : 'Title card “' + c.name + '”: Shelf read it at ' + fmt(c.t) + '. Step with ← → to see exactly where it starts.');
  }

  // ---- Marking a title card yourself (for cards Shelf couldn't read) ----
  function markedHere() { return st.cards.filter(function (c) { return c.manual && Math.abs(c.t - st.t) < 1; })[0] || null; }
  function markBtn() {
    var m = st && markedHere(), b = $('edMarkCard');
    var want = m ? 'Remove Mark' : 'Mark Title Card Here';
    if (b.lastChild.textContent !== want) { b.lastChild.textContent = want; b.classList.toggle('is-remove', !!m); b.title = m ? 'Remove the title card you marked here (“' + m.name + '”)' : 'The title card is on screen right now: say which episode it is  (M)'; }
  }
  // Your marks are passed on a moment after the last change (so marking and unmarking quickly
  // doesn't make Shelf work the episodes out again each time), and at the latest when you close.
  var marksTimer = 0;
  function marksChanged() {
    if (!st.o.onMarks) return;
    st.pendingMarks = { list: st.cards.filter(function (c) { return c.manual; }).map(function (c) { return { t: c.t, season: c.season, number: c.number, name: c.name }; }), secs: st.secs };
    clearTimeout(marksTimer);
    marksTimer = setTimeout(function () { if (!st || !st.pendingMarks) return; var m = st.pendingMarks; st.pendingMarks = null; st.o.onMarks(m.list, m.secs); }, 600);
  }
  function markCard() {
    if (!st) return;
    if (st.playable) video.pause();
    var t = st.t, here = markedHere();
    if (here) {
      st.cards.splice(st.cards.indexOf(here), 1);
      drawAll(); marksChanged();
      info('Removed the mark for “' + here.name + '”.');
      return;
    }
    var guess = st.mode === 'split' ? st.parts[partAt(t)] && st.parts[partAt(t)].entry : st.oneEntries[t > st.secs / 2 ? st.oneEntries.length - 1 : 0];
    browse($('edMarkCard'), {
      list: st.list, marked: guess ? [guess] : [], season: guess ? guess.season : null,
      title: 'Whose title card is at ' + fmt(t, false) + '?', readAt: t, suggest: suggestAt(t, guess),
      onPick: function (x) { if (st) addMark(t, x); }
    });
  }
  function addMark(t, x) {
    var pick = { season: x.season, number: x.number, name: x.name, runtime: x.runtime || null, how: 'card' }, k = keyOf(pick);
    // The mark replaces any other card for this episode, and any reading near it (cards are ~11 min apart).
    st.cards = st.cards.filter(function (c) { return c.key !== k && (c.manual || Math.abs(c.t - t) >= 120); });
    st.cards.push({ t: t, start: t, key: k, name: x.name, season: x.season, number: x.number, manual: true, score: 1, text: '' });
    st.cards.sort(function (a, b) { return a.t - b.t; });
    var cardT = function (e) { var c = e && st.cards.filter(function (y) { return y.key === keyOf(e); })[0]; return c ? c.t : null; };
    if (st.mode === 'split') {
      var i = partAt(t);
      st.parts.forEach(function (p, j) { if (j !== i && p.entry && keyOf(p.entry) === k) p.entry = null; });
      st.parts[i].entry = pick;
    } else if (!st.oneEntries.some(function (e) { return keyOf(e) === k; })) {
      // Put it in place of an episode no title card backs up (the one nearest where you marked), or add it.
      var loose = st.oneEntries.map(function (e, j) { return j; }).filter(function (j) { return cardT(st.oneEntries[j]) == null; });
      if (loose.length) st.oneEntries[t > st.secs / 2 ? loose[loose.length - 1] : loose[0]] = pick;
      else st.oneEntries.push(pick);
      if (!st.ordered) st.oneEntries.sort(function (p, q) { return p.season - q.season || p.number - q.number; });
      var en = st.oneEntries;
      var apart = en.length > 1 && !en.every(function (y, j) { return j === 0 || (y.season === en[j - 1].season && y.number === en[j - 1].number + 1); });
      if (apart) {
        // Not next to each other: they need a file each. Order the parts the way they play.
        st.parts = en.slice().sort(function (p, q) { var a = cardT(p), b = cardT(q); return (a == null ? 1e9 : a) - (b == null ? 1e9 : b); }).map(function (e) { return { entry: e }; });
        st.suggested = false; st.newKey = k;
        marksChanged();
        setMode('split');
        return;
      }
    }
    st.newKey = k;
    drawAll(); marksChanged();
    info('Marked: the title card at ' + fmt(t) + ' is ' + code(pick) + ' “' + pick.name + '”.');
  }

  // ---- The parts / episodes panel ----
  function drawAll() { drawTimeline(); drawPanel(); track(); }

  // ---- Undo (Ctrl+Z) and redo (Ctrl+Y): every change to the episodes, cuts and title-card marks in this window ----
  function copyOf(s) {
    var o = function (x) { return x ? Object.assign({}, x) : null; };
    return { mode: s.mode, cuts: s.cuts.slice(), sel: s.sel, ordered: !!s.ordered, suggested: !!s.suggested,
      parts: s.parts.map(function (p) { return { entry: o(p.entry) }; }), oneEntries: s.oneEntries.map(o), cards: s.cards.map(o) };
  }
  function sigOf(s) {
    var e = function (x) { return x ? keyOf(x) + ':' + x.name : '-'; };
    return JSON.stringify([s.mode, s.cuts, s.parts.map(function (p) { return e(p.entry); }), s.oneEntries.map(e), s.cards.map(function (c) { return [c.key, c.t, !!c.manual]; })]);
  }
  function marksSig() { return JSON.stringify(st.cards.filter(function (c) { return c.manual; }).map(function (c) { return [c.key, c.t]; })); }
  // Called after every change is drawn: a change becomes one step back. (Not while a cut is still settling on its
  // clean cutting point, or cuts are being suggested: those land as one step when they're done.)
  function track() {
    if (!st || st.settling) return;
    var s = copyOf(st), k = sigOf(s), h = st.hist;
    if (!h) { st.hist = { now: s, key: k, back: [], fwd: [] }; syncUndo(); return; }
    if (k === h.key) { h.now = s; return; } // (only which cut is picked changed)
    h.back.push(h.now);
    if (h.back.length > 200) h.back.shift();
    h.fwd = []; h.now = s; h.key = k;
    syncUndo();
  }
  function syncUndo() {
    var h = st && st.hist;
    $('edUndo').disabled = !h || !h.back.length;
    $('edRedo').disabled = !h || !h.fwd.length;
  }
  function undo(redo) {
    if (!st || !st.hist) return;
    if (st.settling) { info('One moment: Shelf is still placing a cut.'); return; }
    var h = st.hist, from = redo ? h.fwd : h.back, to = redo ? h.back : h.fwd;
    if (!from.length) { info(redo ? 'Nothing to redo.' : 'Nothing to undo.'); return; }
    var marks = marksSig(), s = from.pop();
    to.push(h.now);
    var c = copyOf(s);
    st.mode = c.mode; st.cuts = c.cuts; st.parts = c.parts; st.oneEntries = c.oneEntries; st.cards = c.cards;
    st.ordered = c.ordered; st.suggested = c.suggested; st.sel = clamp(c.sel, 0, Math.max(0, st.cuts.length - 1));
    st.newKey = null; st.justSet = null;
    h.now = s; h.key = sigOf(s);
    showMode(); drawAll(); syncUndo();
    if (marksSig() !== marks) marksChanged();
    info(redo ? 'Redone. Ctrl+Z undoes it again.' : 'Undone. Ctrl+Y puts it back.');
  }
  // The order of the episodes: in one file, the order they play in (and are named in); split, which part is which
  // (the cuts stay where they are; the episodes move between the parts).
  function moveItem(from, to) {
    var split = st.mode === 'split';
    var arr = split ? st.parts.map(function (p) { return p.entry; }) : st.oneEntries;
    if (to < 0 || to >= arr.length || from === to) return;
    var x = arr.splice(from, 1)[0];
    arr.splice(to, 0, x);
    if (split) st.parts.forEach(function (p, i) { p.entry = arr[i]; });
    st.ordered = true;
    drawAll();
    info((x ? code(x) + ' “' + x.name + '”' : 'That ' + (split ? 'part' : 'episode')) + ' is now ' + (split ? 'part ' : 'episode ') + (to + 1) + '.');
    var g = document.querySelectorAll('#edPanel .ed-grip')[to];
    if (g) g.focus();
  }
  // Press the grip and move: a line shows where it will go; let go to move it there. (Plain pointer events: the
  // browser's own drag and drop is unreliable here, and these work with a mouse, a pen or a finger.)
  function dragOrder(partEl, grip, i) {
    grip.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0) return;
      ev.preventDefault();
      var parts = [].slice.call(document.querySelectorAll('#edPanel .ed-part')), to = i, moved = false, y0 = ev.clientY;
      try { grip.setPointerCapture(ev.pointerId); } catch (x) { /* fine */ }
      var clear = function () { parts.forEach(function (n) { n.classList.remove('is-dragging', 'drop-before', 'drop-after'); }); };
      var where = function (y) {
        // The slot the pointer is over: before the first card whose middle is below it.
        var k = parts.findIndex(function (n) { var r = n.getBoundingClientRect(); return y < r.top + r.height / 2; });
        return k < 0 ? parts.length : k;
      };
      var move = function (e) {
        if (!moved && Math.abs(e.clientY - y0) < 4) return;
        moved = true;
        clear(); partEl.classList.add('is-dragging');
        var slot = where(e.clientY);
        to = slot > i ? slot - 1 : slot;
        if (to !== i) { if (slot < parts.length) parts[slot].classList.add('drop-before'); else parts[parts.length - 1].classList.add('drop-after'); }
      };
      var up = function () {
        grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
        clear();
        if (moved && to !== i) moveItem(i, to);
      };
      grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    });
  }
  // The row of title cards under the timeline: every card Shelf read, one click away.
  function drawCards() {
    var list = $('edCardList');
    var none = $('edCardsNone');
    none.hidden = !!st.cards.length && !st.reading;
    none.replaceChildren.apply(none, st.reading ? [el('span', { class: 'spinner' }), ' Reading this video’s title cards…']
      : st.o.readCards ? ['None read yet. ', el('button', { type: 'button', class: 'ed-btn small ed-readcards', text: 'Read Title Cards', title: 'Read the title cards in this video (about a minute)', onclick: readCardsHere }), ' or find one and mark it.']
      : ['None read yet. Find one in the video, then mark it.']);
    list.hidden = !st.cards.length;
    list.replaceChildren.apply(list, st.cards.map(function (c, i) {
      var part = st.mode === 'split' ? partAt(cardStart(c) + 0.5) : -1;
      return el('button', { type: 'button', class: 'ed-chip' + (c.manual ? ' is-manual' : ''), 'data-key': c.key, title: 'Go to the title card “' + c.name + '” (' + fmt(c.t) + ')' + (c.manual ? ', marked by you' : ''), onclick: function () { goCard(c); } }, [
        frameImg(c.t, 160, ''),
        el('span', { class: 'ed-chip-txt' }, [el('b', { text: c.name }), el('span', { text: (part >= 0 ? 'Part ' + (part + 1) + ' · ' : '') + (c.guess ? 'about ' : '') + fmt(c.t, false) }), c.manual ? el('i', { text: 'Marked by you' }) : c.guess ? el('i', { text: 'Couldn’t be read' }) : null])
      ]);
    }));
    lastHead.card = null;
  }
  // The cut bar (split view): which cut, the last frame before it and the first after it (so a cut can be
  // checked at a glance, without playing it), and what can be done with it.
  function drawCutBar() {
    var split = st.mode === 'split', n = st.cuts.length, i = st.sel, c = st.cuts[i];
    $('edCutTools').hidden = !split;
    if (!split) return;
    $('edCutLabel').replaceChildren.apply($('edCutLabel'), n ? ['Cut ' + (i + 1) + (n > 1 ? ' of ' + n : ''), el('small', { text: fmt(c) })] : ['No cut yet']);
    $('edPrevCut').disabled = $('edNextCut').disabled = n < 2;
    $('edNudgeBack').disabled = $('edNudgeOn').disabled = $('edRemoveCut').disabled = $('edAround').disabled = !n;
    if (!st.playable) $('edAround').disabled = true;
    $('edCutHere').replaceChildren(scissors(), document.createTextNode(n ? (n > 1 ? 'Move Cut ' + (i + 1) : 'Move Cut') + ' to Playhead' : 'Cut Here'));
    $('edCutHere').title = n ? 'Move cut ' + (i + 1) + ' to the playhead  (C)' : 'Cut the video at the playhead  (C)';
    var seam = $('edSeam');
    if (!n) { seam.replaceChildren(); return; }
    var go = function (t) { return function () { if (st.playable) video.pause(); keepInView(t); seek(t); flash(); }; };
    // A cut in the black gap between two cartoons would show two black frames, which tell you nothing. So when
    // the cut is in (or right next to) a black gap, show the last picture before the gap and the first after
    // it: the end of one cartoon and the start of the next. The gap's length sits between them.
    var gap = st.gaps.filter(function (g) { return g.kind === 'black' && c >= g.a - 0.6 && c <= g.b + 0.6 && g.b - g.a < 8; })[0];
    var before = gap ? Math.max(0, Math.min(gap.a, c) - 0.25) : Math.max(0, c - 1 / st.fps);
    var after = gap ? Math.min(st.secs - 0.04, Math.max(gap.b, c) + 0.25) : Math.min(st.secs - 0.04, c + 0.02);
    seam.replaceChildren(
      el('button', { type: 'button', class: 'ed-side-frame', 'data-part': i % 2, title: (gap ? 'The last picture of part ' + (i + 1) + ' before the black gap' : 'The last frame of part ' + (i + 1)) + ' (' + fmt(before) + '). Click to go there.', onclick: go(before) },
        [frameImg(before, 208, 'End of part ' + (i + 1)), el('span', { text: 'Part ' + (i + 1) + ' ends' })]),
      el('i', { 'aria-hidden': 'true', class: gap ? 'is-gap' : '', title: gap ? 'Black for ' + (gap.b - gap.a).toFixed(1) + ' s: the cut is in it' : '' }, gap ? [el('b', { text: (gap.b - gap.a).toFixed(1) + ' s' })] : []),
      el('button', { type: 'button', class: 'ed-side-frame', 'data-part': (i + 1) % 2, title: (gap ? 'The first picture of part ' + (i + 2) + ' after the black gap' : 'The first frame of part ' + (i + 2)) + ' (' + fmt(after) + '). Click to go there.', onclick: go(after) },
        [frameImg(after, 208, 'Start of part ' + (i + 2)), el('span', { text: 'Part ' + (i + 2) + ' starts' })])
    );
  }
  function drawPanel() {
    if (!st) return;
    drawCards();
    var box = $('edPanel'); box.textContent = '';
    var split = st.mode === 'split';
    $('edPanelTitle').replaceChildren.apply($('edPanelTitle'), split ? ['Parts', el('small', { text: 'Each part becomes its own file.' })] : ['Episodes in this file']);
    drawCutBar();
    $('edPrevCard').disabled = $('edNextCard').disabled = $('edCardJump').disabled = !st.cards.length;
    var b = bounds();
    var items = split ? st.parts.map(function (p, i) { return { entry: p.entry, i: i, a: b[i], z: b[i + 1] }; }) : st.oneEntries.map(function (e, i) { return { entry: e, i: i }; });
    items.forEach(function (it) {
      var e = it.entry, card = e && st.cards.filter(function (c) { return c.key === keyOf(e); })[0];
      // More than one: drag by the grip (or Alt+↑ / Alt+↓ on it) to put them in the order they play.
      var grip = items.length > 1 ? el('button', { type: 'button', class: 'ed-grip', title: 'Drag to change the order (or Alt+↑ / Alt+↓)',
        'aria-label': 'Move ' + (e ? code(e) + ' ' + (e.name || '') : (split ? 'part ' : 'episode ') + (it.i + 1)) + '. Alt+Up or Alt+Down moves it.',
        onkeydown: function (ev) { if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) { ev.preventDefault(); ev.stopPropagation(); moveItem(it.i, it.i + (ev.key === 'ArrowUp' ? -1 : 1)); } } },
        [svg('M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01')]) : null;
      var dot = el('span', { class: 'ed-dot', 'data-part': it.i % 2, text: String(it.i + 1) });
      var head = el('div', { class: 'ed-part-head' }, split ? [
        el('button', { type: 'button', class: 'ed-part-go', title: 'Go to where part ' + (it.i + 1) + ' starts (' + fmt(it.a) + ')',
          onclick: function () { if (st.playable) video.pause(); keepInView(it.a); seek(it.a + (it.a ? 0.05 : 0)); flash(); } },
        [dot, el('b', { text: 'Part ' + (it.i + 1) }), el('span', { class: 'ed-go', text: 'Go to start' })]),
        el('span', { class: 'ed-range', title: fmt(it.a) + ' – ' + fmt(it.z), text: fmt(it.z - it.a, false) + ' long' })
      ] : [dot, el('b', { class: 'ed-part-k', text: st.oneEntries.length > 1 ? 'Episode ' + (it.i + 1) + ' in this file' : 'This file' })]);
      if (grip) head.insertBefore(grip, head.firstChild);
      var epBox = e
        ? el('div', { class: 'ed-ep' + (st.newKey === keyOf(e) ? ' is-new' : '') }, [el('span', { class: 'ed-code', text: code(e) }), el('span', { class: 'ed-name', text: e.name || '(no title)' })])
        : el('div', { class: 'ed-ep is-empty' }, [el('span', { class: 'ed-name', text: split ? 'No episode chosen yet' : 'Choose which episode this is' })]);
      var change = el('button', { type: 'button', class: 'pill small-pill', 'data-opens-browser': '1', text: e ? 'Change…' : 'Choose…' });
      change.addEventListener('click', function () {
        var cardHere = e && st.cards.filter(function (c) { return c.key === keyOf(e); })[0];
        var readAt = split ? (st.t >= it.a && st.t < it.z ? st.t : cardHere ? cardHere.t : null) : (cardHere ? cardHere.t : st.t);
        browse(change, {
          list: st.list, marked: e ? [e] : [], season: e ? e.season : (st.parts[0] && st.parts[0].entry ? st.parts[0].entry.season : null),
          title: split ? 'Which episode is part ' + (it.i + 1) + '?' : 'Which episode is this?',
          readAt: readAt, suggest: split ? likely(it.i) : suggestAt(readAt != null ? readAt : st.t, e),
          onPick: function (x) {
            var pick = { season: x.season, number: x.number, name: x.name, runtime: x.runtime || null, how: 'manual' };
            if (split) { setPart(it.i, pick); return; }
            var old = st.oneEntries[it.i];
            st.oneEntries[it.i] = pick;
            cardFollows(old, pick);
            if (!split && !st.ordered) st.oneEntries.sort(function (p, q) { return p.season - q.season || p.number - q.number; });
            st.newKey = keyOf(pick);
            drawAll();
            info('Changed to ' + code(pick) + ' “' + pick.name + '”.');
          }
        });
      });
      // In split view, a picture from each part (its title card, else a moment into it), so you can see which it is.
      var pic = null;
      if (split && !card) {
        var pt =Math.round(Math.min(it.z - 1, it.a + Math.min(45, (it.z - it.a) * 0.15)) * 2) / 2;
        pic = el('button', { type: 'button', class: 'ed-part-pic', 'data-part': it.i % 2, title: 'Go to ' + fmt(pt) + ' in part ' + (it.i + 1),
          onclick: function () { if (st.playable) video.pause(); keepInView(pt); seek(pt); flash(); } }, [frameImg(pt, 160, 'Part ' + (it.i + 1))]);
      }
      var row = [head, el('div', { class: 'ed-ep-row' }, [pic, epBox, change].filter(Boolean))];
      if (split && !e) {
        var picks = likely(it.i);
        if (picks.length) row.push(el('div', { class: 'ed-picks' }, [el('span', { text: 'Likely:' })].concat(picks.map(function (p) {
          return el('button', { type: 'button', class: 'ed-pick', title: p.why, onclick: function () { setPart(it.i, p.e, p.why.indexOf('title card') >= 0 ? 'card' : 'manual'); } }, [el('code', { text: code(p.e) }), el('span', { text: p.e.name })]);
        }))));
      }
      // A part far shorter or longer than its share of the video (by the episodes' running times; listings
      // often give a whole half hour, so only the shares are compared) is worth a second look at its cuts.
      if (split && e && e.runtime && st.cuts.length && st.parts.every(function (p) { return p.entry && p.entry.runtime; })) {
        var all = st.parts.reduce(function (n, p) { return n + p.entry.runtime; }, 0), share = st.secs * e.runtime / all, len = it.z - it.a;
        if (Math.abs(len - share) > Math.max(120, share * 0.35))
          row.push(el('p', { class: 'ed-len', text: 'This part is ' + fmt(len, false) + ' long; for “' + e.name + '” about ' + fmt(share, false) + ' would be expected. Check the cut' + (st.cuts.length > 1 && it.i && it.i < st.cuts.length ? 's' : '') + ' next to it.' }));
      }
      if (!split && st.oneEntries.length > 1) row[0].appendChild(el('button', { type: 'button', class: 'ed-mini', title: 'Remove this episode from the name', text: 'Remove', onclick: function () { var gone = st.oneEntries.splice(it.i, 1)[0]; cardFollows(gone, null); drawAll(); } }));
      // How we know, and the frame Shelf read, so you can check it.
      if (card) {
        var sure = card.score >= 0.85 ? 'hi' : 'mid';
        if (card.manual) row.push(el('div', { class: 'ed-proof' }, [
          el('button', { type: 'button', class: 'ed-thumb', title: 'Go to this title card in the video', onclick: function () { goCard(card); } },
            [frameImg(card.t, 320, 'The title card you marked')]),
          el('div', { class: 'ed-proof-text' }, [
            el('span', { class: 'ed-sure hi', text: '✓ You marked this title card · ' + fmt(card.t, false) }),
            el('span', { text: 'Wrong spot? Go to it and click Remove Mark.' })
          ])
        ]));
        else if (card.guess) row.push(el('div', { class: 'ed-proof' }, [
          el('button', { type: 'button', class: 'ed-thumb', title: 'Go to where this episode’s title card should be', onclick: function () { goCard(card); } },
            [frameImg(card.t, 320, 'Where its title card should be')]),
          el('div', { class: 'ed-proof-text' }, [
            el('span', { class: 'ed-sure mid', text: '≈ Title card about here · ' + fmt(card.t, false) }),
            el('span', { text: 'Its lettering couldn’t be read; this is where this show’s title cards usually are. Found it? Go to it and click Mark Title Card Here.' })
          ])
        ]));
        else if (card.heard) row.push(el('div', { class: 'ed-proof' }, [
          el('button', { type: 'button', class: 'ed-thumb', title: 'Go to where this episode’s title card should be', onclick: function () { goCard(card); } },
            [frameImg(card.t, 320, 'Where its title card should be')]),
          el('div', { class: 'ed-proof-text' }, [
            el('span', { class: 'ed-sure mid', text: '♪ Heard at ' + fmt(card.heardT != null ? card.heardT : card.t, false) + (card.heardT != null && Math.abs(card.heardT - card.t) > 2 ? ' · card about ' + fmt(card.t, false) : '') }),
            card.text ? el('q', { title: 'What Shelf heard' }, marked(card.text, card.name)) : null,
            el('span', { text: 'The title card couldn’t be read. Wrong spot? Go to the card and click Mark Title Card Here.' })
          ])
        ]));
        else row.push(el('div', { class: 'ed-proof' }, [
          el('button', { type: 'button', class: 'ed-thumb', title: 'Go to this title card in the video', onclick: function () { goCard(card); } },
            [frameImg(card.t, 320, 'The frame Shelf read')]),
          el('div', { class: 'ed-proof-text' }, [
            el('span', { class: 'ed-sure ' + sure, text: (sure === 'hi' ? '✓ Title card matches' : '≈ Title card looks like it') + ' · ' + fmt(card.t, false) }),
            card.text ? el('q', { title: 'Everything Shelf read on that frame: ' + card.text }, marked(card.text, card.name)) : null,
            el('span', { text: 'Not this episode? Click Change…' })
          ])
        ]));
      } else if (e) {
        row.push(el('p', { class: 'ed-how' + (e.how === 'manual' ? ' manual' : ''), text: e.how === 'title' ? 'From the episode title in the file name.' : e.how === 'manual' ? 'You chose this.' : e.how === 'halfhour' ? 'Worked out from the half-hour number in the file name.' : e.how === 'half' ? 'The file next to it has this episode’s title card, and only part of the episode. Check it in the video.' : e.how === 'length' ? 'From the video’s length. Check it in the video.' : 'From the episode number in the file name. Check it in the video.' }));
      }
      var partEl = el('div', { class: 'ed-part' + (split && it.i === partAt(st.t) ? ' is-cur' : '') + (it.fresh ? ' is-new' : ''), 'data-part': it.i % 2 }, row);
      if (grip) dragOrder(partEl, grip, it.i);
      box.appendChild(partEl);
    });
    if (!split) {
      var add = el('button', { type: 'button', class: 'ed-add', 'data-opens-browser': '1', text: '+ Add Another Episode in This File' });
      add.addEventListener('click', function () {
        var last = st.oneEntries[st.oneEntries.length - 1];
        browse(add, { list: st.list, marked: st.oneEntries, season: last ? last.season : null, title: 'Add an episode that’s also in this file',
          readAt: st.t, suggest: [{ e: last && next(last), why: 'Comes after ' + (last ? code(last) : '') }].concat(suggestAt(st.t, null)), onPick: function (x) {
          if (st.oneEntries.some(function (y) { return keyOf(y) === keyOf(x); })) return;
          st.oneEntries.push({ season: x.season, number: x.number, name: x.name, runtime: x.runtime || null, how: 'manual' });
          if (!st.ordered) st.oneEntries.sort(function (p, q) { return p.season - q.season || p.number - q.number; });
          st.newKey = keyOf(x);
          drawAll();
        } });
      });
      box.appendChild(add);
    }
    // What you'll get, and whether it can be saved.
    var ok = true, warn = '';
    if (split) {
      if (st.parts.some(function (p) { return !p.entry; })) { ok = false; warn = 'Choose an episode for every part.'; }
      var seen = {};
      st.parts.forEach(function (p) { if (p.entry) { if (seen[keyOf(p.entry)]) { ok = false; warn = 'Two parts are the same episode.'; } seen[keyOf(p.entry)] = 1; } });
      if (!st.cuts.length) { ok = false; warn = 'Add a cut where the second episode starts.'; }
    } else {
      var en = st.oneEntries.slice().sort(function (p, q) { return p.season - q.season || p.number - q.number; });
      if (!en.length) { ok = false; warn = 'Choose at least one episode.'; }
      var together = en.every(function (x, i) { return i === 0 || (x.season === en[i - 1].season && x.number === en[i - 1].number + 1); });
      if (en.length > 1 && !together) { ok = false; warn = 'These episodes aren’t next to each other, so Plex can’t show one file as all of them. Split the file instead (top right), or choose episodes in a row.'; }
    }
    // "Still to do" goes quietly where the new names will be; only a real problem is a warning.
    var todo = /^(Choose|Add a cut)/.test(warn);
    $('edWarn').hidden = !warn || todo; $('edWarn').textContent = warn;
    var names = ok ? st.o.preview(split ? 'split' : 'one', split ? st.parts.map(function (p) { return p.entry; }) : st.oneEntries) : [];
    var nb = $('edNames'); nb.textContent = '';
    if (todo) nb.appendChild(el('p', { class: 'ed-names-todo', text: warn.replace(/\.$/, '') + ' to see the new file names.' }));
    names.forEach(function (n, i) { nb.appendChild(el('div', { class: 'ed-name-row', 'data-part': split ? i % 2 : 0 }, [el('span', { class: 'ed-dot' + (split ? '' : ' ok'), 'data-part': split ? i % 2 : 0, text: split ? String(i + 1) : '✓' }), el('span', { text: n })])); });
    st.newKey = null;
    $('edSave').disabled = !ok || !$('edBusy').hidden;
    $('edSaveNext').hidden = !st.o.onNext;
    $('edSaveNext').disabled = $('edSave').disabled;
    if (st.o.nextName) $('edSaveNext').title = 'Save, then open ' + st.o.nextName;
    $('edSave').textContent = split ? 'Use ' + st.parts.length + ' Files' : 'Use This Name';
    drawHead();
  }

  function save(goNext) {
    if (!st || $('edSave').disabled) return;
    var b = bounds(), r;
    if (st.mode === 'split') r = { mode: 'split', pieces: st.parts.map(function (p, i) { return { start: Math.round(b[i] * 1000) / 1000, end: Math.round(b[i + 1] * 1000) / 1000, entry: p.entry }; }) };
    else r = { mode: 'one', entries: st.oneEntries.slice() };
    var fn = st.o.onSave;
    var nextFn = goNext === true ? st.o.onNext : null;
    close(!!nextFn);
    if (fn) fn(r);
    if (nextFn) nextFn();
  }

  // ---- Wiring ----
  function wire() {
    ebWire();
    var tl = $('edTimeline');
    var drag = null; // { mode: 'scrub' | 'cut', k, x }
    function fracAt(ev) { var r = tl.getBoundingClientRect(); return clamp((ev.clientX - r.left) / r.width, 0, 1); }
    function tAt(ev) { return st.view.a + fracAt(ev) * (st.view.b - st.view.a); }
    // Snap a moving split point to the black gap or a title card when it's close (on screen).
    function snapCut(t) {
      var near = (st.view.b - st.view.a) * 0.012, best = t, bd = near;
      st.gaps.forEach(function (g) { if (g.kind !== 'black') return; [g.a, g.b, (g.a + g.b) / 2].forEach(function (x) { if (Math.abs(x - t) < bd) { bd = Math.abs(x - t); best = x; } }); });
      st.cards.forEach(function (c) { var x = cardStart(c) - 0.5; if (Math.abs(x - t) < bd) { bd = Math.abs(x - t); best = x; } });
      return best;
    }
    function moveTo(ev) {
      if (!drag) return;
      var t = tAt(ev);
      if (drag.mode === 'cut') {
        var k = drag.k, lo = (k ? st.cuts[k - 1] : 0) + minPart(), hi = (k < st.cuts.length - 1 ? st.cuts[k + 1] : st.secs) - minPart();
        t = clamp(snapCut(t), lo, hi);
        st.cuts[k] = t; soon(true);
      }
      seek(t, true);
    }
    // Near the left or right edge while dragging, the timeline glides along (it never jumps).
    var edgeRaf = 0;
    function edgeScroll() {
      if (!drag || !st) { edgeRaf = 0; return; }
      var f = drag.f, span = st.view.b - st.view.a, push = f < 0.04 ? (f - 0.04) / 0.04 : f > 0.96 ? (f - 0.96) / 0.04 : 0;
      if (push) {
        var a = clamp(st.view.a + push * span * 0.02, 0, Math.max(0, st.secs - span));
        if (a !== st.view.a) { st.view = { a: a, b: a + span }; drawTimeline(true); moveTo(drag.ev); }
      }
      edgeRaf = requestAnimationFrame(edgeScroll);
    }
    tl.addEventListener('pointerdown', function (ev) {
      if (!st || ev.button !== 0) return;
      if (ev.target.closest('.ed-card button')) return; // title-card flags are buttons (click to go)
      var cutEl = ev.target.closest('.ed-cut');
      ev.preventDefault();
      tl.setPointerCapture(ev.pointerId);
      st.wasPlaying = st.playable && !video.paused; video.pause();
      drag = { mode: cutEl && st.mode === 'split' ? 'cut' : 'scrub', k: cutEl ? +cutEl.dataset.cut : -1, x: ev.clientX, moved: false, ev: ev, f: fracAt(ev) };
      st.dragging = true;
      if (drag.mode === 'cut') { st.sel = drag.k; st.dragCut = drag.k; tl.classList.add('is-cutting'); seek(st.cuts[drag.k], true); drawPanel(); }
      else { tl.classList.add('is-scrubbing'); seek(tAt(ev), true); }
      $('edPeek').classList.remove('on');
      if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeScroll);
    });
    tl.addEventListener('pointermove', function (ev) {
      if (!st) return;
      if (drag) {
        drag.ev = ev; drag.f = fracAt(ev);
        if (Math.abs(ev.clientX - drag.x) > 2) drag.moved = true;
        if (drag.mode === 'scrub' || drag.moved) moveTo(ev);
        return;
      }
      // Skimming: a preview of the frame under the mouse, without moving anything.
      var t = tAt(ev), f = fracAt(ev), hov = $('edHover'), peek = $('edPeek');
      hov.style.transform = 'translateX(' + (f * 100) + '%)';
      if (proxy($('edPeekImg'), t)) {
        var w = tl.clientWidth, pw = 176;
        peek.style.left = clamp(f * w - pw / 2, 0, Math.max(0, w - pw)) + 'px';
        $('edPeekTime').textContent = fmt(t);
        peek.classList.add('on');
      }
    });
    tl.addEventListener('pointerleave', function () { if (!drag) { $('edHover').style.transform = ''; $('edPeek').classList.remove('on'); } });
    function endDrag() {
      if (!drag || !st) { drag = null; return; }
      var d = drag; drag = null; st.dragging = false;
      tl.classList.remove('is-scrubbing', 'is-cutting');
      if (d.mode === 'cut') {
        st.dragCut = null;
        if (d.moved) snapAndSet(d.k, st.cuts[d.k]); // settle on the nearest clean cutting point
        else { seek(st.cuts[d.k]); flash(); }
        drawAll();
      } else seek(st.t); // the exact frame (and the timeline follows if needed)
      if (st.wasPlaying) video.play();
    }
    tl.addEventListener('pointerup', endDrag); tl.addEventListener('pointercancel', endDrag);
    // Title-card flags on the timeline.
    tl.addEventListener('click', function (ev) {
      var b = ev.target.closest('.ed-card button');
      if (b && st) { var c = st.cards.filter(function (x) { return x.key === b.dataset.card; })[0]; if (c) goCard(c); }
    });
    // Scroll = move along. Ctrl/⌘ + scroll or a pinch = zoom around the mouse (smoothly, a step at a time).
    var zoomAcc = 0, zoomT = 0;
    tl.addEventListener('wheel', function (ev) {
      if (!st) return;
      ev.preventDefault();
      if (ev.ctrlKey || ev.metaKey) {
        zoomAcc += ev.deltaY;
        if (Date.now() - zoomT > 140 && Math.abs(zoomAcc) >= 24) {
          var z = st.zoom + (zoomAcc < 0 ? 1 : -1); zoomAcc = 0; zoomT = Date.now();
          if (z >= 0 && z < ZOOMS.length) {
            // Keep the moment under the mouse where it is.
            var f = fracAt(ev), t = tAt(ev), span = Math.min(ZOOMS[z] || st.secs, st.secs);
            setZoom(z, t + (0.5 - f) * span);
          }
        }
        return;
      }
      var span2 = st.view.b - st.view.a, d = (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY) / 800 * span2;
      var a = clamp(st.view.a + d, 0, Math.max(0, st.secs - span2));
      if (a !== st.view.a) { st.view = { a: a, b: a + span2 }; soon(); }
    }, { passive: false });
    // Buttons
    $('edPlay').addEventListener('click', function () { if (!st || !st.playable) return; if (video.paused) { st.stopAt = null; video.play(); } else video.pause(); });
    document.querySelectorAll('#editorSheet [data-step]').forEach(function (b) {
      var step = function () { if (!st) return; video.pause(); var d = b.dataset.step === 'frame' ? 1 / st.fps : b.dataset.step === '-frame' ? -1 / st.fps : Number(b.dataset.step); seek(st.t + d); };
      // Hold to repeat (handy for frame-by-frame).
      var timer = 0, rep = 0;
      b.addEventListener('pointerdown', function (ev) { if (ev.button !== 0) return; step(); timer = setTimeout(function () { rep = setInterval(step, b.dataset.step.indexOf('frame') >= 0 ? 60 : 180); }, 380); });
      var stop = function () { clearTimeout(timer); clearInterval(rep); };
      b.addEventListener('pointerup', stop); b.addEventListener('pointerleave', stop); b.addEventListener('pointercancel', stop);
      b.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); step(); hit(b); } });
    });
    document.querySelectorAll('#edSpeed button').forEach(function (b) {
      b.addEventListener('click', function () { if (!st) return; st.rate = Number(b.dataset.rate); video.playbackRate = st.rate; document.querySelectorAll('#edSpeed button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); });
    });
    $('edPrevCard').addEventListener('click', function () { jumpCard(-1); });
    $('edNextCard').addEventListener('click', function () { jumpCard(1); });
    $('edCardJump').addEventListener('click', function () { if (st && st.cards.length) goCard(cardTarget().c); });
    $('edAround').addEventListener('click', previewCut);
    $('edPrevCut').addEventListener('click', function () { selectCut(-1); });
    $('edNextCut').addEventListener('click', function () { selectCut(1); });
    $('edNudgeBack').addEventListener('click', function () { nudgeCut(-1); });
    $('edNudgeOn').addEventListener('click', function () { nudgeCut(1); });
    // Keyboard shortcuts: a small card, instead of a row of keys taking room all the time.
    var keysOpen = function (on) { $('edKeys').hidden = !on; $('edKeysBtn').setAttribute('aria-expanded', on ? 'true' : 'false'); };
    $('edKeysBtn').addEventListener('click', function () { keysOpen($('edKeys').hidden); });
    document.addEventListener('mousedown', function (ev) { if (!$('edKeys').hidden && !ev.target.closest('.ed-help')) keysOpen(false); }, true);
    $('edZoomIn').addEventListener('click', function () { if (st) setZoom(st.zoom + 1); });
    $('edZoomOut').addEventListener('click', function () { if (st) setZoom(st.zoom - 1); });
    $('edZoomFit').addEventListener('click', function () { if (st) setZoom(0); });
    $('edUndo').addEventListener('click', function () { undo(false); });
    $('edRedo').addEventListener('click', function () { undo(true); });
    $('edCutHere').addEventListener('click', setCutHere);
    $('edMarkCard').addEventListener('click', markCard);
    $('edAddCut').addEventListener('click', addCut);
    $('edRemoveCut').addEventListener('click', removeCut);
    document.querySelectorAll('#edMode button').forEach(function (b) { b.addEventListener('click', function () { if (st && st.mode !== b.dataset.mode) setMode(b.dataset.mode); }); });
    $('edCancel').addEventListener('click', close);
    $('edSave').addEventListener('click', function () { save(false); });
    $('edSaveNext').addEventListener('click', function () { save(true); });
    $('editorSheet').addEventListener('cancel', function (ev) { ev.preventDefault(); if (!$('edKeys').hidden) keysOpen(false); else if ($('epBrowser').hidden) close(); else ebClose(); });
    // Every button: a short pressed glow.
    $('editorSheet').addEventListener('pointerdown', function (ev) { var b = ev.target.closest('button'); if (b && !b.disabled) hit(b); });
    // Keys
    document.addEventListener('keydown', function (ev) {
      if (!st || !$('editorSheet').open || !$('epBrowser').hidden) return;
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      var k = ev.key, press = function (id) { ev.preventDefault(); hit($(id)); };
      if (ev.ctrlKey || ev.metaKey) {
        var lk = k.toLowerCase();
        if (lk === 'z' || lk === 'y') { var re = lk === 'y' || ev.shiftKey; press(re ? 'edRedo' : 'edUndo'); undo(re); return; }
      }
      if (k === ' ' || k === 'k' || k === 'K') { press('edPlay'); $('edPlay').click(); }
      else if (k === 'j' || k === 'J') { ev.preventDefault(); video.pause(); seek(st.t - 5); } // like video editors: J back, K pause, L play
      else if (k === 'l' || k === 'L') { ev.preventDefault(); if (st.playable) { if (video.paused) { st.stopAt = null; video.play(); } else { var r = Math.min(4, (video.playbackRate || 1) * 2); video.playbackRate = r; } } }
      else if (k === 'ArrowLeft' || k === 'ArrowRight') {
        ev.preventDefault(); video.pause();
        var d = (k === 'ArrowLeft' ? -1 : 1) * (ev.shiftKey ? 1 : ev.altKey ? 5 : 1 / st.fps);
        seek(st.t + d);
        hit(document.querySelector('#editorSheet [data-step="' + (ev.shiftKey ? (d < 0 ? '-1' : '1') : ev.altKey ? (d < 0 ? '-5' : '5') : (d < 0 ? '-frame' : 'frame')) + '"]'));
      }
      else if (k === '[') { press('edPrevCard'); jumpCard(-1); }
      else if (k === ']') { press('edNextCard'); jumpCard(1); }
      else if (k === 'm' || k === 'M') { press('edMarkCard'); markCard(); }
      else if (k === 'c' || k === 'C') { if (st.mode === 'split') { press('edCutHere'); setCutHere(); } }
      else if (k === ',' || k === '.') { if (st.mode === 'split' && st.cuts.length) { press(k === ',' ? 'edNudgeBack' : 'edNudgeOn'); nudgeCut(k === ',' ? -1 : 1); } }
      else if (k === 'p' || k === 'P') { if (st.mode === 'split' && st.cuts.length) { press('edAround'); previewCut(); } }
      else if (k === '?') { press('edKeysBtn'); keysOpen($('edKeys').hidden); }
      else if (k === '+' || k === '=') { press('edZoomIn'); setZoom(st.zoom + 1); }
      else if (k === '-' || k === '_') { press('edZoomOut'); setZoom(st.zoom - 1); }
      else if (k === '0') { press('edZoomFit'); setZoom(0); }
      else if (k === 'Home') { ev.preventDefault(); video.pause(); seek(0); flash(); }
      else if (k === 'End') { ev.preventDefault(); video.pause(); seek(st.secs); flash(); }
    });
    window.addEventListener('resize', function () { if (st) drawTimeline(); });
  }

  root.ShelfEditor = { open: open, close: close, browse: browse, isOpen: function () { return !!st; }, _state: function () { return st; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
})(this);
