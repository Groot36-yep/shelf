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
    function later(fn) { clearTimeout(timer); timer = setTimeout(fn, Math.max(0, holdUntil - Date.now())); }
    return {
      start: function (total, deep) {
        clearTimeout(outTimer); box.hidden = false; box.classList.remove('is-out', 'has-frame', 'is-reading'); document.body.classList.add('has-reader');
        box.dataset.state = 'seek'; front = 0; holdUntil = 0; queued = null;
        cv.forEach(function (c) { c.classList.remove('on'); });
        $('readerFound').replaceChildren(); $('readerFill').style.width = '0%'; $('readerTime').textContent = '';
        $('readerTitle').textContent = deep ? 'Deep scan' : 'Reading title cards'; $('readerCount').textContent = deep ? 'a closer look' : total > 1 ? total + ' videos' : '';
        box.classList.toggle('is-deep', !!deep);
        $('readerFile').textContent = ''; $('readerStop').disabled = false; $('readerStop').hidden = false;
        step('Waiting for your OK…');
      },
      file: function (name, index, total) {
        var go = function () {
          $('readerFile').textContent = name;
          $('readerFound').replaceChildren(); // the titles found in this video
          box.classList.remove('has-frame'); cv.forEach(function (c) { c.classList.remove('on'); });
          $('readerCount').textContent = total > 1 ? 'Video ' + (index + 1) + ' of ' + total : '';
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
        var go = function () {
          box.classList.remove('has-frame', 'is-reading'); cv.forEach(function (c) { c.classList.remove('on'); });
          box.dataset.state = 'listen'; $('readerTime').textContent = '';
          step('No title card to read. Listening to the start…');
        };
        if (Date.now() < holdUntil) later(go); else go();
      },
      found: function (p) {
        queued = null;
        box.classList.remove('is-reading'); box.dataset.state = 'found';
        $('readerTime').textContent = clock(p.t);
        step(p.heard ? 'Recognised it from what’s said at ' + clock(p.t) : 'Found a title card at ' + clock(p.t));
        var chips = $('readerFound');
        chips.appendChild(el('span', { class: 'reader-chip', title: p.title }, [el('b', { text: '✓' }), p.title]));
        while (chips.children.length > 4) chips.removeChild(chips.firstChild);
        holdUntil = Date.now() + 1100; // let the find sink in before the next frame
      },
      missed: function (name) {
        queued = null;
        box.classList.remove('is-reading'); box.dataset.state = 'miss';
        step('Couldn’t identify this video — keeping file name');
        var chips = $('readerFound');
        chips.appendChild(el('span', { class: 'reader-chip is-miss', title: 'No title card or matching dialogue found in ' + name }, [el('b', { text: '–' }), 'No card found']));
        while (chips.children.length > 4) chips.removeChild(chips.firstChild);
        holdUntil = Date.now() + 750;
      },
      progress: function (frac) { $('readerFill').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%'; },
      stopping: function () { $('readerStop').disabled = true; step('Stopping after this video…'); },
      end: function (text, title, count, holdMs) {
        var finish = function () {
          box.classList.remove('is-reading'); box.dataset.state = 'done';
          $('readerTitle').textContent = title; $('readerCount').textContent = count;
          $('readerStop').hidden = true;
          $('readerFill').style.width = '100%'; step(text);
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
