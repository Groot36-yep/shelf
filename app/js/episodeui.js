/*
 * Shelf — what the details show about one video: its sound tracks (see desktop/audiotracks.js), the episodes in it, its
 * title-card pictures, and what's off about them.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfEpisodes = function (app) {
  'use strict';
  var $ = app.$, applyStatus = app.applyStatus, canLook = app.canLook, current = app.current, el = app.el,
    epCode = app.epCode, itemById = app.itemById, linkedVideo = app.linkedVideo, native = app.native, pad2 = app.pad2,
    plainError = app.plainError, prepareRename = app.prepareRename, render = app.render, settings = app.settings,
    toast = app.toast, tvService = app.tvService, undo = app.undo, work = app.work, workErr = app.workErr;

  // ---------- Sound tracks (English, Hindi…): see desktop/audiotracks.js ----------
  var LANG_NAMES = { eng: 'English', spa: 'Spanish', fre: 'French', ger: 'German', ita: 'Italian', por: 'Portuguese', jpn: 'Japanese', kor: 'Korean',
    chi: 'Chinese', hin: 'Hindi', tam: 'Tamil', tel: 'Telugu', rus: 'Russian', ara: 'Arabic', dut: 'Dutch', swe: 'Swedish', pol: 'Polish', tur: 'Turkish' };
  function langLabel(c) { return LANG_NAMES[c] || (c ? c.toUpperCase() : 'Unknown language'); }
  function trackLabel(t) { return t.lang ? (t.langName || langLabel(t.lang)) : 'Unknown language'; }
  // Which videos' tracks are known: read in the background, two at a time (a second or less each).
  var soundQueue = [], soundBusy = 0;
  function canSound(v) { return !!(v && native.audioTracks && v.parsed.isVideo && v.fullPath && !v.remote && (v.kind === 'episode' || v.kind === 'movie') && v.status !== 'done' && v.status !== 'skipped'); }
  function wantSound(list) {
    list.forEach(function (v) { if (!v.sound && !v._soundAsked && canSound(v)) { v._soundAsked = true; soundQueue.push(v); } });
    while (soundBusy < 2 && soundQueue.length) readSound(soundQueue.shift());
  }
  function readSound(v) {
    soundBusy++;
    native.audioTracks(v.fullPath).then(function (r) { v.sound = { tracks: r.tracks || [] }; }, function () { v.sound = { tracks: [], failed: true }; }).then(function () {
      soundBusy--;
      if (soundQueue.length) readSound(soundQueue.shift());
      var sel = itemById(app.selectedId);
      if (sel && (sel === v || linkedVideo(sel) === v)) renderSound(sel);
      if ($('renameSheet').open) prepareRename();
    });
  }
  function firstNow(ts) { var d = ts.filter(function (t) { return t.def; })[0]; return d ? d.n : ts.length ? ts[0].n : -1; }
  // What Rename Now does to a video's sound tracks: { keep, first, add } (see audiotracks.js checkPlan), or null.
  function soundPlanFor(v) {
    var ts = v && v.sound && v.sound.tracks;
    if (!ts || !ts.length || settings.mode === 'link' || v.remote || v.split || !v.fullPath || v.kind === 'track') return null;
    var plan;
    if (v.soundPick) plan = { keep: v.soundPick.keep.slice(), first: v.soundPick.first, add: v.soundPick.add || null };
    else {
      var want = settings.audioLang, rule = settings.audioRule;
      if (rule === 'leave' || !want) return null;
      var mine = ts.filter(function (t) { return t.lang === want; });
      if (!mine.length || !ts.some(function (t) { return t.lang && t.lang !== want; })) return null;
      var best = mine.filter(function (t) { return t.def; })[0] || mine[0];
      // (Keep only yours: tracks without a language label stay, as Shelf can't tell what they are.)
      plan = { keep: ts.filter(function (t) { return rule !== 'only' || t.lang === want || !t.lang; }).map(function (t) { return t.n; }), first: best.n, add: null };
    }
    var same = plan.keep.length === ts.length && !plan.add && plan.first === firstNow(ts) && ts.filter(function (t) { return t.def; }).length <= 1;
    return same ? null : plan;
  }
  // The plan Rename Now uses (unless you switched it off there).
  function soundFor(v) { return settings.soundOn !== false ? soundPlanFor(v) : null; }
  function soundWords(v, plan) {
    var ts = (v.sound && v.sound.tracks) || [];
    if (!plan) return 'Sound tracks left as they are';
    var name = function (x) { return x === 'add' ? langLabel(plan.add.lang) + ' (added)' : trackLabel(ts[x] || {}); };
    var gone = ts.filter(function (t) { return plan.keep.indexOf(t.n) < 0; }).map(trackLabel);
    return [name(plan.first) + ' plays first', gone.length ? gone.join(', ') + ' removed' : '', plan.add && plan.first !== 'add' ? langLabel(plan.add.lang) + ' added' : ''].filter(Boolean).join('; ');
  }
  // Your picks for this video, starting from what Rename Now would do now.
  function soundEdit(v, fn) {
    var ts = v.sound.tracks, cur = soundPlanFor(v) || { keep: ts.map(function (t) { return t.n; }), first: firstNow(ts), add: null };
    var p = { keep: cur.keep.slice(), first: cur.first, add: cur.add ? Object.assign({}, cur.add) : null };
    fn(p);
    if (!p.keep.length && !p.add) { toast('Keep at least one sound track.'); render(); return; }
    if (p.first !== 'add' && p.keep.indexOf(p.first) < 0) p.first = p.keep.length ? p.keep[0] : 'add';
    if (p.first === 'add' && !p.add) p.first = p.keep[0];
    undo.remember('the sound tracks of “' + v.name + '”');
    v.soundPick = p;
    render();
  }
  function renderSound(item) {
    var box = $('inspSound'), v = linkedVideo(item) || item;
    var ts = v.sound && v.sound.tracks;
    box.hidden = !canSound(v) || !ts || !ts.length || item.status === 'done';
    if (box.hidden) { box.textContent = ''; return; }
    var plan = soundPlanFor(v), link = settings.mode === 'link';
    var keep = plan ? plan.keep : ts.map(function (t) { return t.n; }), first = plan ? plan.first : firstNow(ts);
    var row = function (key, b, small, kept, extra) {
      var box1 = el('input', { type: 'checkbox', checked: kept, 'aria-label': 'Keep ' + b, disabled: link || (key === 'add'), style: key === 'add' ? 'visibility:hidden' : null });
      if (key !== 'add') box1.addEventListener('change', function () { soundEdit(v, function (p) { if (box1.checked) { if (p.keep.indexOf(key) < 0) p.keep.push(key); p.keep.sort(function (x, y) { return x - y; }); } else p.keep = p.keep.filter(function (n) { return n !== key; }); }); });
      var radio = el('input', { type: 'radio', name: 'sndFirst', checked: first === key, disabled: link || !kept });
      radio.addEventListener('change', function () { soundEdit(v, function (p) { p.first = key; }); });
      return el('div', { class: 'snd-row' + (kept ? '' : ' is-off') }, [box1, el('span', { class: 'snd-name' }, [el('b', { text: b }), small ? el('small', { text: small, title: small }) : null].concat(extra || [])),
        el('label', { class: 'snd-first', title: 'This one plays first (Plex and players pick it)' }, [radio, el('span', { text: 'Plays first' })])]);
    };
    var rows = ts.map(function (t) {
      return row(t.n, trackLabel(t), [t.codec ? t.codec.toUpperCase() : '', t.channels, t.title && t.title !== trackLabel(t) ? '“' + t.title + '”' : ''].filter(Boolean).join(' · '), keep.indexOf(t.n) >= 0);
    });
    if (plan && plan.add) {
      var a = plan.add, sel = el('select', { class: 'text', 'aria-label': 'Its language' }, [el('option', { value: '', text: 'Which language?' })].concat(Object.keys(LANG_NAMES).map(function (c) { return el('option', { value: c, text: LANG_NAMES[c] }); })));
      sel.value = a.lang || '';
      sel.addEventListener('change', function () { soundEdit(v, function (p) { p.add.lang = sel.value; }); });
      var rm = el('button', { type: 'button', class: 'link-btn quiet', text: 'Remove' });
      rm.addEventListener('click', function () { soundEdit(v, function (p) { p.add = null; if (p.first === 'add') p.first = firstNow(ts); }); });
      rows.push(row('add', '+ ' + (a.lang ? langLabel(a.lang) : 'Added track'), 'From “' + (a.name || a.file.split(/[\\/]/).pop()) + '” · lined up (' + (a.offset === 0 ? 'starts together' : Math.abs(a.offset).toFixed(2) + ' s ' + (a.offset < 0 ? 'earlier' : 'later')) + ')', true, [el('span', { class: 'snd-acts' }, [sel, rm])]));
    }
    var what = link ? 'Hard Link can’t change sound tracks (the link and your original are one file). Choose Move or Copy in Rename Now.'
      : plan ? 'Rename Now makes a copy: ' + soundWords(v, plan) + '. ' + (plan.add ? 'Only the added track is re-encoded (once, to line it up); the rest is copied as it is.' : 'Nothing is re-encoded.') + (v.soundPick ? '' : ' (Your setting for videos with more than one language.)')
      : ts.length > 1 ? 'Left as they are: ' + trackLabel(ts[firstNow(ts)] || ts[0]) + ' plays first.' : 'Left as it is.';
    var add = el('button', { type: 'button', class: 'pill small-pill', id: 'sndAdd', text: 'Add a Language from Another File…', disabled: link });
    add.addEventListener('click', function () { addSound(v); });
    var acts = [add];
    if (v.soundPick) { var reset = el('button', { type: 'button', class: 'link-btn quiet', text: 'Undo My Changes' }); reset.addEventListener('click', function () { undo.remember('the sound tracks of “' + v.name + '”'); v.soundPick = null; render(); }); acts.push(reset); }
    box.replaceChildren(el('span', { class: 'section-label', text: ts.length === 1 ? 'Sound track' : ts.length + ' sound tracks' }), el('div', { class: 'snd-list' }, rows),
      el('p', { class: 'snd-what', id: 'sndWhat', text: what }), el('div', { class: 'snd-acts' }, acts));
  }
  // Another copy of the same episode or movie (another release, in another language): one of its sound tracks,
  // lined up with this video's (or refused when it can't be: a different cut, or a European copy running 4% fast).
  function addSound(v) {
    native.pickAudioSource(v.fullPath).then(function (r) {
      if (!r) return null;
      var mineLangs = v.sound.tracks.map(function (t) { return t.lang; });
      var t = r.tracks.filter(function (x) { return x.lang && mineLangs.indexOf(x.lang) < 0; })[0] || r.tracks.filter(function (x) { return x.def; })[0] || r.tracks[0];
      if (!t) { toast('“' + r.name + '” has no sound track.'); return null; }
      return work('Lining up the sound of “' + r.name + '”…', function () { return native.alignAudio(v.fullPath, r.file, t.n); }).then(function (a) {
        if (!a || !a.ok) { toast('Couldn’t add it: ' + ((a && a.why) || 'its sound doesn’t line up with this video.')); return; }
        soundEdit(v, function (p) { p.add = { file: r.file, name: r.name, n: t.n, offset: a.offset, lang: t.lang || '' }; });
        toast('Added ' + (t.lang ? trackLabel(t) : 'its sound track') + ' from “' + r.name + '”: it lines up ' + (a.offset === 0 ? 'exactly' : Math.abs(a.offset).toFixed(2) + ' s ' + (a.offset < 0 ? 'earlier' : 'later')) + '. Rename Now puts it in the copy.');
      });
    }, function (e) { toast(plainError(e)); });
  }
  function inRow(es) { return es.every(function (e, k) { return k === 0 || (e.season === es[k - 1].season && e.number === es[k - 1].number + 1); }); }
  function joinAnd(xs) { return xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]; }
  // The episodes Shelf thinks a video holds, in the order they play (with where each title card was read).
  function episodeRows(v, item) {
    if (v.split) return v.split.pieces.map(function (p) { return p.entry; });
    var ep = v.episode;
    if (ep) return ep.entries && ep.entries.length ? ep.entries : [{ season: ep.season, number: ep.number, name: ep.name }];
    var it = item || v, s0 = it.parsed.season != null ? it.parsed.season : 1;
    return [{ season: s0, number: it.parsed.episode || 1, name: it.parsed.episodeTitle || '' }];
  }
  // A title card's frame (fetched only for videos you let Shelf look inside; kept in memory).
  function cardFrame(v, t, w) {
    v._frames = v._frames || {};
    var key = t.toFixed(2) + '@' + w, had = w <= 240 && (v._cardPics || []).filter(function (p) { return Math.abs(p.t - t) < 0.6; })[0];
    if (had) return Promise.resolve(had.url); // (the reader's own picture of it)
    if (!v._frames[key]) {
      v._frames[key] = (native.cardFrame ? native.cardFrame(v.fullPath, t, w) : Promise.resolve(null)).then(function (bytes) {
        return bytes ? URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) : null;
      }).catch(function () { return null; });
    }
    return v._frames[key];
  }
  // Plex shows a file (on your server) as another episode than its name says. Said in words, or '' when it doesn't
  // (or you've dealt with it). When Shelf agrees with the name, Plex is using a different episode order for the show.
  function plexSaysCode(v) { return 'S' + pad2(v.plexSays.season) + 'E' + pad2(v.plexSays.number); }
  function plexDiffers(item) {
    var v = linkedVideo(item) || item;
    if (!v.plexSays || v.plexFixed || !v.episode || v.confirmed) return '';
    var said = 'Plex shows this file as ' + plexSaysCode(v) + (v.plexSays.title ? ' “' + v.plexSays.title + '”' : '');
    return plexOrderIsWrong(v) ? said + ', but its name is right: Plex is using a different episode order for this show.'
      : said + '. Rename Now gives it the right name.';
  }
  function plexOrderIsWrong(v) {
    var ep = v.episode, p = v.parsed;
    return !!(ep && p && p.season === ep.season && p.episode === ep.number);
  }
  function plexOrderWanted() { return tvService() === 'TVmaze' ? 'tvdb' : settings.order; }
  var ORDER_NAMES = { tmdb: 'The Movie Database', tvdb: 'TheTVDB (Aired)', tvdbdvd: 'TheTVDB (DVD)' };
  function fixPlexOrder(v) {
    var want = plexOrderWanted(), show = (current(v) || {}).title || 'this show';
    return work('Changing ' + show + '’s episode order in Plex…', function () { return native.plexShowOrder(v.plexShow, want); }).then(function (r) {
      app.items.forEach(function (i) { if (i.plexShow === v.plexShow) { i.plexFixed = true; applyStatus(i); } });
      render();
      toast('Plex now uses ' + (r && r.label ? r.label : ORDER_NAMES[want]) + ' for ' + show + ', the order Shelf names its files in. Plex is refreshing it.');
    }, function (e) { toast('Couldn’t change it: ' + (plainError(e) || 'Plex didn’t answer') + '.'); });
  }

  // A problem with a file's episodes, in plain words, and what you can do about it.
  function issueFor(item) {
    var v = linkedVideo(item) || item, ep = v.episode;
    if (!ep || v.split || item.status === 'done' || item.kind !== 'episode') return null;
    if (plexDiffers(v) && plexOrderIsWrong(v) && v.plexShow && !item.epBlock) {
      var showName = (current(v) || {}).title || 'this show';
      return { kind: 'plexorder', title: 'Plex shows this as ' + plexSaysCode(v),
        text: 'Its name says ' + epCode(ep) + ' “' + ep.name + '”, which is right in ' + ORDER_NAMES[plexOrderWanted()] + '’s order. Plex is using another order for ' + showName +
          ', so its episodes come out shifted. Shelf can set ' + showName + ' to ' + ORDER_NAMES[plexOrderWanted()] + ' in Plex (its Edit → Advanced → Episode ordering).',
        actions: [{ label: 'Use ' + ORDER_NAMES[plexOrderWanted()] + ' in Plex', run: function () { return fixPlexOrder(v); } },
          { label: 'Leave Plex As It Is', link: true, run: function () { v.plexFixed = true; applyStatus(v); render(); } }] };
    }
    var names = function (es) { return es.map(function (e) { return epCode(e) + ' “' + e.name + '”'; }); };
    var look = canLook(v) ? [{ label: 'Inspect…', title: 'Play the video to see for yourself', run: function () { app.fixUi.openEditor(item); } }] : [];
    if (ep.needsSplit) {
      var es = ep.entries || [];
      return { kind: 'apart', title: 'This file holds ' + es.length + ' separate episodes',
        text: joinAnd(names(es)) + ' aren’t next to each other in the episode list, so Plex needs a separate file for each. Shelf can split it for you, without re-encoding.',
        actions: (canLook(v) ? [{ label: 'Split into ' + es.length + ' Files', run: function () { return work('Finding where to split…', function () { return app.fixUi.autoSplit(v, es); }).catch(workErr); } }] : []).concat(look) };
    }
    if (!item.epBlock) return null;
    var note = item.epProblem || '';
    if (ep.how === 'card' && /one long episode/.test(note)) {
      return { kind: 'single', title: 'One long episode?',
        text: 'Shelf read one title card (“' + ep.name + '”) and no second one. Is the whole file this episode, or are there two?',
        actions: [
          { label: 'One Episode', run: function () { app.fixUi.setCount(item, 'one'); } },
          { label: 'Two Episodes', title: 'Add the episode that comes after it (change it if it’s a different one)', run: function () { app.fixUi.setCount(item, 'more'); } }
        ].concat(canLook(v) ? [{ label: 'Find It in the Video…', link: true, title: 'Find the second title card in the video and say which episode it is', run: function () { app.fixUi.openEditor(item, { part: 1, of: 2 }); } }] : []) };
    }
    // One card read in a video long enough for more: Shelf's guess for the rest, to keep, drop, or find in the video.
    var more = ep.how === 'card' && /long enough for (\d+) episodes/.exec(note);
    if (more) {
      var es3 = ep.entries || [];
      return { kind: 'more', title: (+more[1] === 2 ? 'Two' : more[1]) + ' episodes in this file?', text: note,
        actions: [
          { label: es3.length === 2 ? 'Yes, Both' : 'Yes, All ' + es3.length, title: 'Keep ' + joinAnd(names(es3)), run: function () { app.fixUi.useEntries(v, episodeRows(v, item).map(function (e) { return Object.assign({}, e); }), 'Saved: ' + es3.length + ' episodes.'); } },
          { label: 'Just One Episode', title: 'The whole file is ' + epCode(es3[0] || ep) + ' “' + (es3[0] || ep).name + '”', run: function () { app.fixUi.setCount(item, 'one'); } }
        ].concat(canLook(v) ? [{ label: 'Find It in the Video…', link: true, title: 'Find the next title card in the video and say which episode it is', run: function () { app.fixUi.openEditor(item, { part: 1, of: Math.max(2, es3.length) }); } }] : []) };
    }
    if (ep.how === 'half') {
      return { kind: 'half', title: 'The other half of “' + ep.name + '”?', text: note,
        actions: [{ label: 'Yes, It Is', title: 'Keep ' + names(ep.entries || [ep])[0] + (ep.part ? ', part ' + ep.part.slice(2) : ''), run: function () { app.fixUi.useEntries(v, (ep.entries || []).map(function (e) { return Object.assign({}, e); }), 'Saved: ' + ep.name + (ep.part ? ', part ' + ep.part.slice(2) : '') + '.'); } }].concat(look) };
    }
    return { kind: 'check', title: (ep.entries || []).length > 1 ? 'Which episodes are in this file?' : 'Which episode is this?', text: note || 'Shelf isn’t sure.', actions: look };
  }
  // Deep Scan works on any TV video you've added from your computer or listed from your Plex server.
  function canDeep(item) { var v = linkedVideo(item) || item; return !!(settings.cardScan && canLook(v) && v.parsed.isVideo && !v.split); }

  return { langLabel: langLabel, wantSound: wantSound, soundPlanFor: soundPlanFor, soundFor: soundFor, soundWords: soundWords,
    renderSound: renderSound, inRow: inRow, episodeRows: episodeRows, cardFrame: cardFrame, plexSaysCode: plexSaysCode,
    plexDiffers: plexDiffers, plexOrderIsWrong: plexOrderIsWrong, fixPlexOrder: fixPlexOrder, issueFor: issueFor,
    canDeep: canDeep };
};
