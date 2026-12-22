/*
 * Shelf — the live reader: the small card that shows the frame Shelf is reading and the titles it finds.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfReader = function (app) {
  'use strict';
  var $ = app.$, el = app.el;

  // The live reader: a small card that shows the frame Shelf is reading and the titles it finds.
  var reader = (function () {
    var box = $('reader'), cv = [$('readerA'), $('readerB')], front = 0, holdUntil = 0, queued = null, timer = 0, outTimer = 0;
    function clock(t) { t = Math.max(0, t || 0); var m = Math.floor(t / 60), sec = Math.floor(t % 60); return m + ':' + (sec < 10 ? '0' : '') + sec; }
    function step(text) {
      var n = $('readerStep');
      if (n.textContent === text) return;
      n.textContent = text; n.classList.remove('swap'); requestAnimationFrame(function () { requestAnimationFrame(function () { n.classList.add('swap'); }); });
    }
    function draw(p) {
      if (!p.image) return;
      var c = cv[1 - front];
      if (c.width !== p.image.w || c.height !== p.image.h) { c.width = p.image.w; c.height = p.image.h; }
      try { c.getContext('2d').putImageData(new ImageData(p.image.data, p.image.w, p.image.h), 0, 0); } catch (e) { return; }
      c.classList.add('on'); cv[front].classList.remove('on'); front = 1 - front;
      box.classList.add('has-frame', 'is-reading'); box.dataset.state = 'read';
      $('readerTime').textContent = clock(p.t);
      step('Reading the words at ' + clock(p.t) + '…');
    }
    // The words it reads, where they are in the picture (x and y are their middles).
    function words(lines, title) {
      $('readerWords').replaceChildren.apply($('readerWords'), (lines || []).filter(function (l) { return l.w > 0.01 && l.h > 0.01; }).slice(0, 24).map(function (l) {
        var n = el('i', title ? { class: 'is-title' } : {}), pad = title ? 0.012 : 0.004;
        n.style.left = (l.x - l.w / 2 - pad) * 100 + '%'; n.style.top = (l.y - l.h / 2 - pad) * 100 + '%';
        n.style.width = (l.w + pad * 2) * 100 + '%'; n.style.height = (l.h + pad * 2) * 100 + '%';
        return n;
      }));
    }
    // A card it found joins the row along the bottom, newest first, with its picture when there is one.
    function keep(title, pic, heard) {
      var c = pic ? el('canvas', { width: 208, height: 112 }) : el('span', { class: 'no-pic', text: heard ? 'Heard' : 'Title card' });
      if (pic) c.getContext('2d').drawImage(pic, 0, 0, 208, 112);
      $('readerFound').prepend(el('div', { class: 'reader-card', title: title }, [c, el('span', { text: title })]));
      while ($('readerFound').children.length > 24) $('readerFound').lastChild.remove();
    }
    var cards = [], known = {}, fastAt = 0;
    // How far along: the videos done, or the ones whose card has been read ahead of their turn, if that's more.
    var of = 0, at = 0, part = 0, ahead = {};
    function along() {
      var n = Object.keys(ahead).length;
      $('readerCount').textContent = of > 1 ? Math.max(at, n) + ' of ' + of : '';
      $('readerFill').style.transform = 'scaleX(' + Math.round(Math.max(0, Math.min(1, Math.max(part, of ? (n / of) * 0.96 : 0))) * 1000) / 1000 + ')';
    }
    function next() {
      var c = cards.shift();
      if (!c) return;
      if (c.p.image) draw(c.p);
      words(c.p.image ? c.p.lines : null, true);
      box.classList.remove('is-reading'); box.dataset.state = 'found';
      $('readerBig').textContent = c.p.title; $('readerFile').textContent = c.name;
      step('Title card at ' + clock(c.p.t));
      keep(c.p.title, c.p.image ? cv[front] : null);
      holdUntil = Date.now() + (cards.length > 2 ? 260 : 800); // long enough to see it
      if (cards.length) later(next);
    }
    function later(fn) { clearTimeout(timer); timer = setTimeout(fn, Math.max(0, holdUntil - Date.now())); }
    return {
      // The fast reader: pictures with writing in them as it goes, then each title card it settles on.
      read: function (p, name) {
        fastAt = Date.now();
        if (fastAt < holdUntil || cards.length) return;
        draw(p); words(p.lines); $('readerBig').textContent = ''; $('readerFile').textContent = name || '';
      },
      card: function (p, it) {
        fastAt = Date.now(); known[p.path + '|' + p.title] = 1;
        ahead[p.path] = 1; along();
        cards.push({ p: p, name: it ? it.name : '' });
        if (cards.length === 1) { if (Date.now() < holdUntil) later(next); else next(); }
        if (!it || !p.image) return;
        var c = el('canvas', { width: p.image.w, height: p.image.h }), s = el('canvas', { width: 240, height: 135 });
        c.getContext('2d').putImageData(new ImageData(p.image.data, p.image.w, p.image.h), 0, 0);
        s.getContext('2d').drawImage(c, 0, 0, 240, 135);
        s.toBlob(function (b) { if (b) (it._cardPics = it._cardPics || []).push({ t: p.t, url: URL.createObjectURL(b) }); }, 'image/jpeg', 0.85);
      },
      start: function (total, deep) {
        clearTimeout(outTimer); box.hidden = false; box.classList.remove('is-out', 'has-frame', 'is-reading'); document.body.classList.add('has-reader');
        box.dataset.state = 'seek'; front = 0; holdUntil = 0; queued = null; cards = []; known = {}; fastAt = 0; of = total; at = 0; part = 0; ahead = {}; words(); $('readerBig').textContent = '';
        cv.forEach(function (c) { c.classList.remove('on'); });
        $('readerFound').replaceChildren(); $('readerFill').style.transform = 'scaleX(0)'; $('readerTime').textContent = '';
        $('readerTitle').textContent = deep ? 'Deep scan' : 'Reading title cards'; $('readerCount').textContent = deep ? 'a closer look' : total > 1 ? total + ' videos' : '';
        box.classList.toggle('is-deep', !!deep);
        $('readerFile').textContent = ''; $('readerStop').disabled = false; $('readerStop').hidden = false;
        step('Waiting for your OK…');
      },
      file: function (name, index, total) {
        of = total; at = index + 1; along();
        if (Date.now() - fastAt < 2500) return; // (the fast reader is showing its own pictures)
        var go = function () {
          $('readerFile').textContent = name; $('readerBig').textContent = ''; words();
          box.classList.remove('has-frame'); cv.forEach(function (c) { c.classList.remove('on'); });
          box.classList.remove('is-reading'); box.dataset.state = 'seek'; $('readerTime').textContent = '';
          step('Finding the quiet, still moments…');
        };
        if (Date.now() < holdUntil) later(go); else go();
      },
      peek: function (p) {
        if (Date.now() < holdUntil) { queued = p; later(function () { if (queued) { var q = queued; queued = null; draw(q); } }); return; }
        draw(p);
      },
      listen: function () {
        if (Date.now() - fastAt < 1200) return;
        var go = function () {
          words(); $('readerBig').textContent = '';
          box.classList.remove('has-frame', 'is-reading'); cv.forEach(function (c) { c.classList.remove('on'); });
          box.dataset.state = 'listen'; $('readerTime').textContent = '';
          step('No title card to read. Listening to the start…');
        };
        if (Date.now() < holdUntil) later(go); else go();
      },
      found: function (p) {
        if (known[p.path + '|' + p.title]) return; // (shown when it was read)
        queued = null;
        $('readerBig').textContent = p.title; keep(p.title, p.heard || !box.classList.contains('has-frame') ? null : cv[front], p.heard);
        box.classList.remove('is-reading'); box.dataset.state = 'found';
        $('readerTime').textContent = clock(p.t);
        step(p.heard ? 'Recognised it from what’s said at ' + clock(p.t) : 'Found a title card at ' + clock(p.t));
        holdUntil = Date.now() + 1100; // let the find sink in before the next frame
      },
      missed: function (name) {
        queued = null;
        box.classList.remove('is-reading'); box.dataset.state = 'miss';
        step('Couldn’t identify this video — keeping file name');
        holdUntil = Date.now() + 750;
      },
      progress: function (frac) { part = frac || 0; along(); },
      stopping: function () { $('readerStop').disabled = true; step('Stopping after this video…'); },
      end: function (text, title, count, holdMs) {
        var finish = function () {
          box.classList.remove('is-reading'); box.dataset.state = 'done';
          $('readerTitle').textContent = title; $('readerCount').textContent = count;
          $('readerStop').hidden = true;
          $('readerFill').style.transform = 'scaleX(1)'; step(text);
          outTimer = setTimeout(function () { box.classList.add('is-out'); outTimer = setTimeout(function () { box.hidden = true; document.body.classList.remove('has-reader'); }, 340); }, holdMs || 2600);
        };
        clearTimeout(timer);
        if (Date.now() < holdUntil) setTimeout(finish, holdUntil - Date.now()); else finish();
      },
      hide: function () { clearTimeout(timer); clearTimeout(outTimer); box.hidden = true; document.body.classList.remove('has-reader'); }
    };
  })();

  return { reader: reader };
};
