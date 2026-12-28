/*
 * Shelf — Undo (Ctrl+Z) for what you did in the list: the last steps, and putting one back.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfUndo = function (app) {
  'use strict';
  var $ = app.$, closeDrawer = app.closeDrawer, current = app.current, displayOrder = app.displayOrder,
    dropFrames = app.dropFrames, entrance = app.entrance, music = app.music, on = app.on, openSheet = app.openSheet,
    render = app.render, resolveShow = app.resolveShow, select = app.select, showIdKey = app.showIdKey, toast = app.toast,
    work = app.work, workErr = app.workErr;

  // ---------- Undo (Ctrl+Z) ----------
  // Newest first: files taken off the list, your picks (show, episodes, splits, checks, Inspect), and Rename Now
  // (which the Undo button puts back, as before). Older renames come after, one Ctrl+Z each.
  var steps = [];
  // What your picks change on a file. (Shelf works the names out again from these.)
  var PICKED = ['kind', 'choice', 'candidates', 'confirmed', 'handPicked', 'checked', 'status', 'error', 'showStatus', 'showError', 'showAmbiguous',
    'manualEp', 'split', 'wantSplit', 'marks', 'linkTo', 'unlinked', 'needsKey', 'soundPick', 'extraOf', 'reel', 'notReel', 'handSearched'];
  function copyField(k, x) { return k === 'candidates' ? (x || []).slice() : x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x; }
  function fieldsOf(i) { var o = {}; PICKED.forEach(function (k) { o[k] = copyField(k, i[k]); }); return o; }
  function fieldsSig(f) { return JSON.stringify(PICKED.map(function (k) { return k === 'candidates' ? (f[k] || []).map(function (c) { return c && showIdKey(c); }) : f[k] === undefined ? null : f[k]; })); }
  function snapList() {
    var out = [];
    app.items.forEach(function (i) { if (i.kind !== 'track' && i.status !== 'done') out.push({ item: i, f: fieldsOf(i) }); });
    return { list: out, showChoices: Object.assign({}, app.showChoices) };
  }
  function pushStep(s) { s.at = Date.now(); steps.push(s); if (steps.length > 60) steps.shift(); }
  // Before a change: remember how things were. (A run of the same change, like nudging a cut, is one step.)
  function remember(label, tag) {
    var top = steps[steps.length - 1];
    if (tag && top && top.tag === tag && Date.now() - top.at < 5000) { top.at = Date.now(); return; }
    pushStep({ kind: 'list', label: label, tag: tag, snap: snapList() });
  }
  function restoreList(step) {
    var shows = {}, changed = 0;
    var show = function (i) { var c = i.kind === 'episode' && current(i); if (c) shows[showIdKey(c)] = c; };
    step.snap.list.forEach(function (r) {
      var i = r.item;
      if (app.items.indexOf(i) < 0 || i.status === 'done' || fieldsSig(fieldsOf(i)) === fieldsSig(r.f)) return;
      show(i);
      PICKED.forEach(function (k) { if (r.f[k] === undefined) delete i[k]; else i[k] = copyField(k, r.f[k]); });
      i._cardsFor = null;
      show(i);
      changed++;
    });
    if (!changed) return false;
    app.showChoices = Object.assign({}, step.snap.showChoices);
    var list = Object.keys(shows).map(function (k) { return shows[k]; });
    work('Putting it back…', function () { return Promise.all(list.map(resolveShow)); }).then(render, workErr);
    render();
    toast('Undone: ' + step.label + '.');
    return true;
  }
  function putBack(step) {
    if (app.items.indexOf(step.item) >= 0) return false;
    app.items.splice(Math.min(step.idx, app.items.length), 0, step.item);
    app.selectedId = step.item.id;
    if (step.item.kind === 'track') music.changed(step.item);
    render();
    toast('Put “' + step.item.name + '” back on the list.');
    return true;
  }
  function undoStep() {
    while (steps.length) {
      var s = steps.pop();
      if (s.kind === 'remove') { if (putBack(s)) return true; }
      else if (s.kind === 'rename') { if (!$('undoBar').hidden) { $('undoBar').click(); return true; } }
      else if (restoreList(s)) return true;
    }
    if (!$('undoBar').hidden) { $('undoBar').click(); return true; }
    return false;
  }
  // Taking a file off the list can be undone (Ctrl+Z): a stray Delete costs nothing.
  on('removeBtn', 'click', function () {
    var idx = app.items.findIndex(function (i) { return i.id === app.selectedId; });
    if (idx < 0) return;
    var gone = app.items.splice(idx, 1)[0];
    dropFrames([gone]); // (its pictures are made again if it comes back)
    pushStep({ kind: 'remove', item: gone, idx: idx });
    if (gone.kind === 'track') music.changed(gone);
    app.selectedId = app.items.length ? app.items[Math.min(idx, app.items.length - 1)].id : null;
    render();
    toast('Took “' + gone.name + '” off the list. Ctrl+Z puts it back.');
  });

  document.querySelectorAll('[data-open]').forEach(function (b) {
    b.addEventListener('click', function () { openSheet(b.dataset.open); });
  });
  document.querySelectorAll('#filterSeg button').forEach(function (b) {
    b.addEventListener('click', function () { if (app.filter === b.dataset.filter) return; app.filter = b.dataset.filter; render(); entrance(); });
  });
  // Find: narrows the list as you type (file name, show, episode title or code).
  var findTimer = 0;
  function setFind(text) {
    text = text.trim().toLowerCase();
    if (text === app.findText) return;
    app.findText = text; render(); entrance();
  }
  on('findInput', 'input', function (e) { clearTimeout(findTimer); findTimer = setTimeout(function () { setFind(e.target.value); }, 110); });
  on('findInput', 'keydown', function (e) {
    if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; setFind(''); }
    else if (e.key === 'Enter' || e.key === 'ArrowDown') { // on to the files it found
      e.preventDefault(); clearTimeout(findTimer); setFind(e.target.value);
      var first = displayOrder()[0];
      if (first) { select(first.id); $('list').focus({ preventScroll: true }); }
    }
  });
  // Clicking the empty part of the list puts the details away.
  on('list', 'click', function (e) { if (!e.target.closest('.row-item, button, a, input, select')) closeDrawer(); });

  return { get steps() { return steps; }, set steps(v) { steps = v; }, snapList: snapList, pushStep: pushStep, remember: remember,
    undoStep: undoStep };
};
