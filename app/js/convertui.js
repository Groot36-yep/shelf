/*
 * Shelf — Convert Videos (the window side): pick videos, a format, a size and how good it has to look; see how big
 * each would come out, its quality score and a moment of it next to the original, then convert them one after
 * another on the graphics card. Opened from the ⚙ menu (with the video picked in the list, if any). The measuring
 * and the making are in desktop/videoconvert.js.
 */
(function () {
  'use strict';
  var native = window.shelfNative || {};
  if (!native.vcEstimate || !document.getElementById('vcSheet')) return;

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
  function plain(e) {
    return String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^\w*Error:\s*/, '').replace(/^\[[A-Z_]+\]\s*/, '') || 'Something went wrong.';
  }
  function code(e) { var m = /\[([A-Z_]+)\]/.exec(String((e && e.message) || e || '')); return m ? m[1] : ''; }
  function mb(b) { b = Number(b) || 0; return b >= 1e9 ? (b / 1e9).toFixed(b >= 1e10 ? 1 : 2) + ' GB' : b >= 1e7 ? Math.round(b / 1e6) + ' MB' : (b / 1e6).toFixed(1) + ' MB'; }
  function dur(s) {
    s = Math.round(Number(s) || 0);
    if (s < 60) return s + ' s';
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? h + ' h ' + (m ? m + ' min' : '') : m + ' min' + (r && m < 10 ? ' ' + r + ' s' : '');
  }
  function base(p) { return String(p || '').split(/[\\/]/).pop(); }
  var CODEC = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1', mpeg4: 'MPEG-4 (Xvid/DivX)', mpeg2video: 'MPEG-2', vc1: 'VC-1', vp9: 'VP9', msmpeg4v3: 'DivX 3', wmv3: 'WMV' };
  var LEVELS = [
    { key: 'same', name: 'Looks the same' },
    { key: 'close', name: 'Very close' },
    { key: 'small', name: 'Smallest' }
  ];

  var st = {
    files: [], sel: -1, codec: 'hevc', height: 0, container: 'mkv', where: 'beside', folder: '', level: 'close',
    enc: null, cache: {}, estimating: null, running: false, stop: false, run: 0, urls: []
  };

  // ---- Pictures (data: URLs from the app become blob: URLs, which this page may show) ----
  function blobUrl(data) {
    if (!data) return '';
    var comma = data.indexOf(','), bin = atob(data.slice(comma + 1)), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    var u = URL.createObjectURL(new Blob([a], { type: 'image/png' }));
    st.urls.push(u);
    return u;
  }
  function pictures(est) {
    if (est.urls) return est.urls;
    est.urls = { original: blobUrl(est.original) };
    LEVELS.forEach(function (l) { est.urls[l.key] = blobUrl(est.levels[l.key].picture); est.levels[l.key].picture = null; });
    est.original = null;
    return est.urls;
  }

  // ---- The videos ----
  function heightFor(f) { return st.height && f.info && f.info.height > st.height + 8 ? st.height : 0; }
  function keyFor(f) { return f.file + '|' + st.codec + '|' + heightFor(f); }
  function addFiles(list) {
    var added = 0;
    list.forEach(function (x) {
      if (!x || !x.file || st.files.some(function (f) { return f.file === x.file; })) return;
      var f = { file: x.file, name: x.name || base(x.file), size: x.size || 0, info: null, status: '', note: '', frac: 0 };
      st.files.push(f); added++;
      native.vcInfo(f.file).then(function (i) { f.info = i; if (!f.size) f.size = i.bytes; drawFiles(); if (st.files[st.sel] === f) { drawHeights(); look(); } },
        function (e) { f.status = 'error'; f.note = plain(e); drawFiles(); });
    });
    if (st.sel < 0 && st.files.length) st.sel = 0;
    drawFiles(); drawGo();
    return added;
  }
  function select(i) {
    if (i === st.sel || i < 0 || i >= st.files.length) return;
    st.sel = i;
    drawFiles(); drawHeights(); look();
  }
  function remove(i) {
    if (st.running) return;
    st.files.splice(i, 1);
    if (st.sel >= st.files.length) st.sel = st.files.length - 1;
    drawFiles(); drawHeights(); look(); drawGo();
  }
  function infoLine(f) {
    var i = f.info;
    if (!i) return f.status === 'error' ? f.note : 'Reading…';
    var bits = [CODEC[i.codec] || i.codec.toUpperCase(), i.width + '×' + i.height];
    if (i.hdr) bits.push('HDR');
    if (i.duration) bits.push(dur(i.duration));
    bits.push(mb(i.bytes));
    return bits.join(' · ');
  }
  function drawFiles() {
    var box = $('vcFiles');
    box.replaceChildren();
    if (!st.files.length) {
      box.appendChild(el('p', { class: 'vc-empty', text: 'Add the videos you want to convert. They can be anywhere on this PC, in the list or not.' }));
      return;
    }
    st.files.forEach(function (f, i) {
      var cls = 'vc-file' + (i === st.sel ? ' is-on' : '') + (f.status ? ' ' + f.status : '');
      var row = el('div', { class: cls, role: 'option', 'aria-selected': i === st.sel ? 'true' : 'false', tabindex: i === st.sel ? '0' : '-1', title: f.file,
        onclick: function () { select(i); },
        onkeydown: function (e) {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); select(Math.max(0, Math.min(st.files.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); var on = $('vcFiles').querySelector('.is-on'); if (on) on.focus(); }
          if (e.key === 'Delete') { e.preventDefault(); remove(i); }
        } }, [
        el('div', { class: 'vc-file-text' }, [
          el('span', { class: 'vc-file-name', text: f.name }),
          el('span', { class: 'vc-file-info', text: f.status && f.note ? f.note : infoLine(f) })
        ]),
        f.status === 'working' ? el('span', { class: 'vc-bar' }, [el('i', { style: null })]) : null,
        !st.running ? el('button', { type: 'button', class: 'vc-x', title: 'Take it off', 'aria-label': 'Take ' + f.name + ' off', onclick: function (e) { e.stopPropagation(); remove(i); } }, ['×']) : null
      ]);
      if (f.status === 'working') row.querySelector('.vc-bar i').style.width = Math.round(f.frac * 100) + '%';
      if (f.out && f.status === 'done') row.appendChild(el('button', { type: 'button', class: 'link-btn vc-show', text: 'Show', title: 'Show the new file in File Explorer', onclick: function (e) { e.stopPropagation(); native.vcReveal(f.out); } }));
      box.appendChild(row);
    });
  }
  // Size choices: the selected video's own size, and smaller ones.
  function drawHeights() {
    var s = $('vcHeight'), f = st.files[st.sel], i = f && f.info;
    var hs = i ? i.heights : [1080, 720, 480];
    if (st.height && hs.indexOf(st.height) < 0) hs = hs.concat([st.height]).sort(function (a, b) { return b - a; });
    s.replaceChildren(el('option', { value: '0', text: i ? 'As it is (' + i.width + '×' + i.height + ')' : 'As it is' }));
    hs.forEach(function (h) { s.appendChild(el('option', { value: String(h), text: h + 'p' + (h >= 2160 ? ' (4K)' : h === 1080 ? ' (Full HD)' : h === 720 ? ' (HD)' : '') })); });
    s.value = String(st.height);
  }

  // ---- How it would come out, for the selected video ----
  var lookTimer = null;
  function look() {
    clearTimeout(lookTimer);
    var f = st.files[st.sel];
    drawLevels(null); showPicture(null);
    if (!f) { status(''); return; }
    if (!f.info) { status(f.status === 'error' ? f.note : 'Reading the video…'); return; }
    var est = st.cache[keyFor(f)];
    if (est) { drawLevels(est); return; }
    if (st.running) { status('Shelf will work out each video’s setting as it converts it.'); return; }
    if (f.status === 'done') { status(''); return; }
    status('Getting ready…', 0);
    lookTimer = setTimeout(function () { estimate(f); }, 250);
  }
  function estimate(f) {
    var key = keyFor(f), run = ++st.run;
    if (st.estimating) native.vcCancel();
    st.estimating = key;
    native.vcEstimate(f.file, { codec: st.codec, height: heightFor(f) }).then(function (est) {
      st.cache[key] = est;
      if (st.estimating === key) st.estimating = null;
      if (run === st.run && st.files[st.sel] === f && keyFor(f) === key) drawLevels(est);
    }, function (e) {
      if (st.estimating === key) st.estimating = null;
      if (run !== st.run || /Stopped/.test(String(e && e.message))) return;
      status(plain(e), null, true);
    });
  }
  function status(text, frac, bad) {
    var s = $('vcStatus');
    s.replaceChildren();
    s.classList.toggle('bad', !!bad);
    if (!text) return;
    s.appendChild(el('span', { text: text }));
    if (frac != null) { var b = el('span', { class: 'vc-bar' }, [el('i')]); b.firstChild.style.width = Math.round(frac * 100) + '%'; s.appendChild(b); }
  }
  function savesText(l) {
    var p = Math.round(l.saves * 100);
    if (p >= 1) return p + '% smaller';
    if (p <= -1) return -p + '% bigger';
    return 'about the same size';
  }
  function drawLevels(est) {
    var box = $('vcLevels');
    box.replaceChildren();
    $('vcLook').hidden = !est;
    if (!est) return;
    var f = st.files[st.sel];
    LEVELS.forEach(function (lv) {
      var l = est.levels[lv.key], on = st.level === lv.key;
      var bigger = l.saves < 0.02;
      var card = el('button', { type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false', class: 'vc-level' + (on ? ' is-on' : '') + (bigger ? ' no-gain' : ''),
        onclick: function () { st.level = lv.key; drawLevels(est); drawGo(); } }, [
        el('span', { class: 'vc-level-name', text: lv.name }),
        el('span', { class: 'vc-level-size' }, [el('b', { text: mb(l.bytes) }), ' ', el('span', { class: 'vc-delta', text: savesText(l) })]),
        el('span', { class: 'vc-score' }, [el('span', { class: 'vc-meter', 'aria-hidden': 'true' }, [el('i')]), el('span', { text: 'Score ' + l.vmaf.toFixed(1) })]),
        el('span', { class: 'vc-words', text: l.notMet ? (est.size.scaled ? 'Can’t look the same at ' + est.size.height + 'p: the smaller picture loses detail. Best it can do: ' : 'Can’t quite get there. Best it can do: ') + l.words.charAt(0).toLowerCase() + l.words.slice(1) : l.words })
      ]);
      // The meter: 80 → empty, 100 → full.
      card.querySelector('.vc-meter i').style.width = Math.max(4, Math.min(100, (l.vmaf - 80) * 5)) + '%';
      box.appendChild(card);
    });
    var l = est.levels[st.level];
    var where = est.gpu ? 'all on your graphics card' : est.enc.hw === 'nvenc' ? 'on your graphics card (your processor reads the video: this format can’t be read on the card)' : 'on your processor (no NVIDIA graphics card was found)';
    var bits = [];
    if (est.seconds) bits.push('Converting takes about ' + dur(est.seconds) + (est.speed ? ' (' + Math.round(est.speed) + '× faster than playing it)' : '') + ', ' + where + '.');
    if (l.saves < 0.02) bits.push('This video is already compact for how it looks' + (st.files.length > 1 ? '' : '') + (bestSaving(est) ? '; ' + bestSaving(est) : '.'));
    status(bits.join(' '));
    showPicture(est);
    drawGo();
    void f;
  }
  function bestSaving(est) {
    var ok = LEVELS.filter(function (lv) { return est.levels[lv.key].saves >= 0.05; });
    if (!ok.length) return 'converting it won’t save space.';
    var lv = ok[0];
    return '“' + lv.name + '” saves ' + Math.round(est.levels[lv.key].saves * 100) + '%.';
  }

  // ---- The picture: the original on the left of the line, the new version on the right ----
  var split = 0.5, zoom = null;
  function showPicture(est) {
    if (!est) { $('vcLook').hidden = true; return; }
    var u = pictures(est), l = est.levels[st.level];
    if (!u.original || !u[st.level]) { $('vcLook').hidden = true; return; }
    $('vcLook').hidden = false;
    var img = $('vcPicOrig');
    if (img.getAttribute('src') !== u.original) img.src = u.original;
    $('vcPicMade').src = u[st.level];
    img.onload = function () { if (img.naturalWidth) $('vcPic').style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight; };
    $('vcPicTag').textContent = LEVELS.filter(function (x) { return x.key === st.level; })[0].name + ' · ' + l.vmaf.toFixed(1);
    $('vcCaption').textContent = 'One of the hardest moments for this video. Drag the line to compare; click to look closer.';
    placeSplit();
  }
  function placeSplit() {
    $('vcOrigWrap').style.clipPath = 'inset(0 ' + ((1 - split) * 100).toFixed(2) + '% 0 0)';
    $('vcHandle').style.left = (split * 100).toFixed(2) + '%';
  }
  function placeZoom() {
    var t = zoom ? 'scale(2.5)' : 'none', o = zoom ? (zoom.x * 100).toFixed(1) + '% ' + (zoom.y * 100).toFixed(1) + '%' : '50% 50%';
    ['vcStageMade', 'vcStageOrig'].forEach(function (id) { $(id).style.transform = t; $(id).style.transformOrigin = o; });
    $('vcPic').classList.toggle('zoomed', !!zoom);
  }
  (function () {
    var pic = $('vcPic'), down = null;
    pic.addEventListener('pointerdown', function (e) {
      down = { x: e.clientX, y: e.clientY, moved: false };
      pic.setPointerCapture(e.pointerId);
    });
    pic.addEventListener('pointermove', function (e) {
      if (!down) return;
      if (Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > 4) down.moved = true;
      if (!down.moved) return;
      var r = pic.getBoundingClientRect();
      split = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      placeSplit();
    });
    pic.addEventListener('pointerup', function (e) {
      if (!down) return;
      var r = pic.getBoundingClientRect();
      if (!down.moved) { zoom = zoom ? null : { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; placeZoom(); }
      down = null;
    });
    pic.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); split = Math.max(0, Math.min(1, split + (e.key === 'ArrowRight' ? 0.05 : -0.05))); placeSplit(); }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zoom = zoom ? null : { x: split, y: 0.5 }; placeZoom(); }
    });
  })();

  // ---- The choices ----
  function segmented(id, key, after) {
    $(id).addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || b.disabled || st.running) return;
      st[key] = b.getAttribute('data-v');
      Array.prototype.forEach.call($(id).querySelectorAll('button'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      if (after) after();
    });
  }
  segmented('vcCodec', 'codec', look);
  segmented('vcContainer', 'container', drawGo);
  $('vcHeight').addEventListener('change', function () { st.height = Number(this.value) || 0; look(); });
  $('vcWhere').addEventListener('change', function () {
    var s = this;
    if (s.value !== 'folder') { st.where = s.value; drawGo(); return; }
    native.vcPickFolder().then(function (d) {
      if (d) { st.where = 'folder'; st.folder = d; s.options[2].textContent = 'In ' + base(d); s.title = d; } else s.value = st.where;
      drawGo();
    }, function () { s.value = st.where; });
  });

  function drawGo() {
    var go = $('vcGo'), todo = st.files.filter(function (f) { return f.status !== 'done' && f.status !== 'error'; }).length;
    go.disabled = st.running || !todo;
    go.textContent = todo > 1 ? 'Convert ' + todo + ' Videos' : 'Convert';
    go.hidden = st.running;
    $('vcStop').hidden = !st.running;
    $('vcClose').disabled = st.running;
    ['vcAdd', 'vcAddList', 'vcHeight', 'vcWhere', 'vcMustShrink'].forEach(function (id) { $(id).disabled = st.running; });
    Array.prototype.forEach.call(document.querySelectorAll('#vcCodec button, #vcContainer button'), function (b) {
      b.disabled = st.running || (b.getAttribute('data-v') === 'av1' && !(st.enc && st.enc.av1));
    });
  }

  // ---- Converting, one video after another ----
  async function go() {
    if (st.running) return;
    st.running = true; st.stop = false;
    if (st.estimating) { native.vcCancel(); st.estimating = null; }
    var saved = 0, made = 0, skipped = 0, failed = 0, lastQ = 0;
    drawGo(); drawFiles();
    for (var i = 0; i < st.files.length && !st.stop; i++) {
      var f = st.files[i];
      if (f.status === 'done' || f.status === 'error' || !f.info) continue;
      f.status = 'working'; f.frac = 0; f.note = 'Working out the setting…';
      select(i); drawFiles();
      try {
        var key = keyFor(f), est = st.cache[key];
        if (!est) {
          est = await native.vcEstimate(f.file, { codec: st.codec, height: heightFor(f), startQ: lastQ, pictures: false, level: st.level, pace: false });
        }
        if (st.stop) break;
        var l = est.levels[st.level];
        if ($('vcMustShrink').checked && l.saves < 0.02) {
          f.status = 'skipped'; f.note = 'Left as it is: it would come out ' + mb(l.bytes) + ', no smaller (it’s already compact).'; skipped++;
          drawFiles(); continue;
        }
        f.note = 'Converting…';
        drawFiles();
        var r = await native.vcConvert(f.file, { codec: st.codec, height: heightFor(f), q: l.q, container: st.container, where: st.where, mustShrink: $('vcMustShrink').checked });
        lastQ = l.q;
        f.status = 'done'; f.out = r.out; made++; saved += r.before - r.bytes;
        f.note = mb(r.before) + ' → ' + mb(r.bytes) + ' (' + savesText({ saves: 1 - r.bytes / r.before }) + ')' + (r.dropped && r.dropped.length ? '. Left out: ' + r.dropped.join(', ') : '') + (r.replaced ? '. The original is in the Recycle Bin.' : '') + (r.note ? '. ' + r.note : '');
        if (r.replaced && shelf() && shelf().swapFile) shelf().swapFile(f.file, r.out, r.bytes);
        f.file = r.replaced ? r.out : f.file;
      } catch (e) {
        if (st.stop || /Stopped/.test(String(e && e.message))) { f.status = ''; f.note = ''; break; }
        if (code(e) === 'BIGGER') { f.status = 'skipped'; skipped++; } else { f.status = 'error'; failed++; }
        f.note = plain(e);
      }
      drawFiles();
    }
    st.running = false;
    var bits = [];
    if (made) bits.push(made + (made === 1 ? ' video' : ' videos') + ' converted' + (saved > 0 ? ', ' + mb(saved) + ' saved' : saved < 0 ? ', ' + mb(-saved) + ' more space used' : ''));
    if (skipped) bits.push(skipped + ' left as ' + (skipped === 1 ? 'it was' : 'they were'));
    if (failed) bits.push(failed + ' couldn’t be converted');
    if (st.stop) bits.push('stopped');
    $('vcTotal').textContent = bits.length ? bits.join(' · ').replace(/^./, function (c) { return c.toUpperCase(); }) + '.' : '';
    if (made && shelf()) shelf().toast(bits[0] + '.');
    drawFiles(); drawGo(); look();
  }
  $('vcGo').addEventListener('click', go);
  $('vcStop').addEventListener('click', function () { st.stop = true; native.vcCancel(); });

  // Progress from the app: the estimate's steps, and how far a conversion has got.
  native.onVc(function (m) {
    var f = st.files[st.sel];
    if (m.kind === 'estimate') {
      if (!st.running && f && f.file === m.file) status(m.text, m.frac);
      return;
    }
    var g = st.files.filter(function (x) { return x.file === m.file && x.status === 'working'; })[0];
    if (!g) return;
    g.frac = m.frac;
    g.note = 'Converting… ' + Math.round(m.frac * 100) + '%' + (m.left != null ? ' · ' + dur(m.left) + ' left' : '');
    var row = $('vcFiles').children[st.files.indexOf(g)];
    if (row) {
      var bar = row.querySelector('.vc-bar i'); if (bar) bar.style.width = Math.round(m.frac * 100) + '%';
      var info = row.querySelector('.vc-file-info'); if (info) info.textContent = g.note;
    } else drawFiles();
  });

  // ---- Opening and closing ----
  function listVideos() {
    var s = shelf();
    if (!s || !s.items) return [];
    return s.items().filter(function (i) { return i.fullPath && !i.remote && i.parsed && i.parsed.isVideo; }).map(function (i) { return { file: i.fullPath, name: i.name, size: i.size }; });
  }
  function open(files) {
    var d = $('vcSheet');
    if (!files) {
      var sel = shelf() && shelf().selected && shelf().selected();
      files = sel && sel.fullPath && !sel.remote && sel.parsed && sel.parsed.isVideo ? [{ file: sel.fullPath, name: sel.name, size: sel.size }] : [];
    }
    addFiles(files);
    $('vcAddList').hidden = !listVideos().length;
    $('vcTotal').textContent = '';
    if (!d.open) d.showModal();
    native.vcEncoders().then(function (e) {
      st.enc = e;
      var card = e.hevc || e.h264;
      $('vcLead').textContent = card ? 'Make videos smaller, or into another format or size. ' + (e.gpu || 'Your graphics card') + ' does the work, so your processor stays free.'
        : 'Make videos smaller, or into another format or size. No NVIDIA graphics card was found, so your processor does the work (slower).';
      $('vcCardNote').textContent = card ? (e.gpu || 'Your card') + ' can make ' + ['h264', 'hevc', 'av1'].filter(function (c) { return e[c]; }).map(function (c) { return CODEC[c]; }).join(' and ') + '.' +
        (e.av1 ? '' : ' AV1 needs an NVIDIA RTX 40-series card or newer.') + ' It reads, resizes and makes the video, so your processor stays free.'
        : 'No NVIDIA graphics card was found, so your processor makes H.264 and HEVC (slower, and busy while it works). AV1 needs an NVIDIA RTX 40-series card or newer.';
      var av1 = $('vcCodec').querySelector('[data-v="av1"]');
      av1.title = e.av1 ? 'AV1: the newest and smallest (about a third smaller than HEVC), but older TVs and devices can’t play it.' : 'AV1 needs an NVIDIA RTX 40-series graphics card or newer to make.';
      drawGo();
    }, function () {});
    drawHeights(); drawGo(); look();
    setTimeout(function () { var on = $('vcFiles').querySelector('.is-on'); if (on) on.focus(); }, 50);
  }
  $('vcAdd').addEventListener('click', function () { native.vcPick().then(function (l) { if (addFiles(l) && st.sel >= 0) look(); }); });
  $('vcAddList').addEventListener('click', function () { var n = addFiles(listVideos()); if (!n && shelf()) shelf().toast('They’re all here already.'); look(); });
  $('vcSheet').addEventListener('cancel', function (e) { if (st.running) e.preventDefault(); });
  $('vcSheet').addEventListener('close', function () {
    if (st.running) { st.stop = true; native.vcCancel(); }
    if (st.estimating) { native.vcCancel(); st.estimating = null; }
    st.run++;
    st.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    st.urls = []; st.cache = {}; st.files = []; st.sel = -1; zoom = null; placeZoom();
    $('vcLevels').replaceChildren(); $('vcLook').hidden = true; status('');
    native.vcDone();
  });
  var btn = $('convertBtn');
  if (btn) { btn.hidden = false; btn.addEventListener('click', function () { open(null); }); }

  window.ShelfConvertUI = { open: open };
})();
