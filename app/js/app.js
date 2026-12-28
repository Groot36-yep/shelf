/* Shelf — the app window's logic. Files are renamed by the app itself (desktop/fileops.js). */
(function () {
  'use strict';

  var P = window.ShelfParser;
  var S = window.ShelfSources;
  var plainError = window.ShelfUtil.plain, countOf = window.ShelfUtil.count;

  // The bridge to the app (see desktop/preload.js): the only way this window can touch files.
  var native = window.shelfNative;
  document.documentElement.classList.add('native', 'os-' + native.platform);

  // ---------- Preferences (nothing about your files is ever stored) ----------
  function load(key, fallback) {
    try { var v = localStorage.getItem('shelf.' + key); return v === null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem('shelf.' + key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }
  var settings = {
    movieIds: load('movieIds', false),
    showYear: load('showYear', false),
    quality: load('quality', false),
    order: load('order', 'tmdb'),      // which episode order Plex uses: tmdb | tvdb | tvdbdvd
    showIds: load('showIds', true),    // {tmdb-387} in show folders
    cardScan: true, // Read Title Cards is always offered (and always asks first)
    theme: load('theme', 'studio'),    // the look: studio | seventies (set before drawing by theme-boot.js)
    tvdbKey: '', tvdbPin: '',
    posters: load('posters', true),
    mode: load('mode', 'move'),
    // Music: the cover picture (embed | folder | both | none), the year in album folders, genres, which editions to prefer.
    musicCover: load('musicCover', 'both'), musicYear: load('musicYear', true), musicGenres: load('musicGenres', false),
    musicCountry: load('musicCountry', ''), musicFormat: load('musicFormat', ''),
    // Lossless songs made smaller in Rename Now (off until you switch it on there), and into what.
    // Sound tracks: your language, and what Rename Now does when a video has others too (first | only | leave).
    audioLang: load('audioLang', 'eng'), audioRule: load('audioRule', 'first'), soundOn: load('soundOn', true),
    quietStarts: load('quietStarts', true), musicShrink: load('musicShrink', false), videoSmaller: load('videoSmaller', false), smallerLevel: load('smallerLevel', 'close'), smallerCodec: load('smallerCodec', 'hevc'), smallerHeight: load('smallerHeight', 0), smallerContainer: load('smallerContainer', ''), musicShrinkFormat: load('musicShrinkFormat', 'vorbis'),
    autoSplit: load('autoSplit', true), // split files whose cartoons' title cards were all read clearly, by itself
    splitEvery: load('splitEvery', false), // ...and files of neighbouring episodes too (one file per episode)
    autoDeep: load('autoDeep', true),   // after Read Title Cards, deep scan the videos it didn't recognise
    appIcon: load('appIcon', 'auto'), // the app icon's style: auto (matches the look) or one of ICON_STYLES
    tmdbKey: '' // loaded from the encrypted store at start-up
  };

  // What the lookups need: the keys and the chosen order.
  function keys() { return { tmdb: settings.tmdbKey, tvdb: settings.tvdbKey, tvdbPin: settings.tvdbPin, order: settings.order }; }
  // Which service TV lookups actually go to right now (TVmaze when the chosen one has no key).
  function tvService() {
    if (settings.order === 'tmdb' && settings.tmdbKey) return 'TMDB';
    if (settings.order !== 'tmdb' && settings.tvdbKey) return 'TheTVDB';
    return 'TVmaze';
  }

  function saveKey(key, name) {
    setTimeout(settingsUi.syncKeyStates, 0);
    name = name || 'tmdb';
    if (name === 'tmdb') settings.tmdbKey = key; else if (name === 'tvdb') settings.tvdbKey = key; else if (name === 'acoustid') settings.acoustKey = key; else settings.tvdbPin = key;
    native.setKey(name, key).then(function (stored) {
      if (!stored && key) toast('Your computer’s secure storage isn’t available, so the key is kept only until you close Shelf.');
    });
  }

  // ---------- State ----------
  var items = [];          // see makeItem()
  var selectedId = null;
  var filter = 'all';
  var nextId = 1;
  // Songs and albums (musicui.js). It calls back into this window for what it shares with videos.
  var music = window.ShelfMusicUI.create({
    native: native, settings: settings,
    el: function () { return el.apply(null, arguments); }, $: function (id) { return $(id); },
    items: function () { return items; }, itemById: function (id) { return itemById(id); },
    render: function () { render(); }, scheduleRender: function () { scheduleRender(); },
    toast: function (m) { toast(m); }, select: function (id) { select(id); openDrawer(); }
  });

  var SAMPLES = [
    'charade.1963.1080p.bluray.x264-GRP.mkv',
    'Night_of_the_Living_Dead.HD.mov',
    'nosferatu_restored.avi',
    'His Girl Friday 1940 DVDRip.m4v',
    'bonanza.s01e01.a.rose.for.lotta.mkv',
    'bonanza.s01e01.a.rose.for.lotta.en.srt',
    'The.Twilight.Zone.S01E08.720p.mkv'
  ];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // ---------- DOM helpers ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k === 'style') n.style.cssText = attrs[k];
      else if (k.indexOf('on') === 0) n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function initials(s) {
    var w = (s || '?').replace(/^(the|a|an)\s+/i, '').split(/\s+/).filter(Boolean);
    return ((w[0] || '?')[0] + (w[1] ? w[1][0] : '')).toUpperCase();
  }
  var TINTS = ['#8FB9D1', '#9FC7B6', '#DCC884', '#C9ABCD', '#E3A897', '#ABB8E2', '#BCC994'];
  function tintFor(s) { var h = 0; for (var i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return TINTS[Math.abs(h) % TINTS.length]; }
  var shownPosters = {};
  function posterNode(cls, url, label) {
    var box = el('div', { class: cls });
    if (url && settings.posters) {
      var img = el('img', { alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
      // A poster fades in the first time it arrives (motion.css); after that it's simply there.
      if (shownPosters[url]) img.className = 'is-loaded';
      else img.addEventListener('load', function () { shownPosters[url] = 1; img.classList.add('is-loaded'); });
      // No poster after all (offline, or gone): the show's initials instead of a broken picture.
      img.addEventListener('error', function () { plainPoster(box, label); });
      img.src = url;
      box.appendChild(img);
    } else plainPoster(box, label);
    return box;
  }
  function plainPoster(box, label) { box.textContent = ''; box.style.background = tintFor(label); box.textContent = initials(label); }
  function fmtSize(b) {
    if (!b) return '';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return (i >= 3 ? b.toFixed(1) : Math.round(b)) + ' ' + u[i];
  }
  var toastTimer;
  // Up long enough to read (about 15 characters a second), and for as long as the mouse is on it.
  function toast(msg, ms) {
    var t = $('toast'), was = !t.hidden && !t.classList.contains('is-out');
    t.textContent = msg; t.hidden = false;
    t.classList.remove('is-out');
    if (!was) { t.classList.remove('is-in'); void t.offsetWidth; t.classList.add('is-in'); } // replay the entrance
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function go() {
      if (t.matches(':hover')) { toastTimer = setTimeout(go, 800); return; }
      t.classList.remove('is-in'); t.classList.add('is-out');
      toastTimer = setTimeout(function () { t.hidden = true; t.classList.remove('is-out'); }, 170);
    }, ms || Math.min(12000, Math.max(3200, String(msg).length * 65)));
  }
  // ---------- "Working…": whatever Shelf is busy with, shown in the top bar (never a silent freeze) ----------
  var jobs = [], lookups = '';
  function syncActivity() {
    var top = jobs.filter(function (j) { return j.shown; }).pop();
    var label = top ? top.label : lookups;
    var a = $('activity');
    a.hidden = !label;
    if (label && $('activityText').textContent !== label) $('activityText').textContent = label;
    $('activityStop').hidden = !(top && top.stop);
    document.body.classList.toggle('is-busy', !!label);
  }
  // Start a job; it shows at once (or after a moment for quick ones), and .done() takes it away.
  function busy(label, quiet, stop) {
    var job = { label: label, shown: !quiet, stop: stop || null };
    jobs.push(job);
    if (quiet) job.timer = setTimeout(function () { job.shown = true; syncActivity(); }, 180);
    syncActivity();
    return {
      set: function (l) { job.label = l; syncActivity(); },
      done: function () { clearTimeout(job.timer); var i = jobs.indexOf(job); if (i >= 0) jobs.splice(i, 1); syncActivity(); }
    };
  }
  on('activityStop', 'click', function () { var top = jobs.filter(function (j) { return j.shown; }).pop(); if (top && top.stop) { top.stop(); top.stop = null; syncActivity(); } });
  // Heavier work: show what's happening first (it gets painted), then do it.
  function workErr(e) { toast('Something went wrong: ' + ((e && e.message) || e)); }
  function work(label, fn) {
    var job = busy(label);
    return new Promise(function (resolve, reject) {
      requestAnimationFrame(function () { setTimeout(function () {
        Promise.resolve().then(fn).then(
          function (v) { job.done(); resolve(v); },
          function (e) { job.done(); reject(e); }
        );
      }, 0); });
    });
  }

  // ---------- Items ----------
  var discUi; // (made below, with the other parts of the window)
  function makeItem(name, relPath, size, fullPath, parents) {
    var folders = Array.isArray(parents) ? parents.map(String) : String(relPath || '').split('/').slice(0, -1);
    var parsed = P.parsePath(name, folders);
    var music = parsed.isAudio || parsed.isLyrics; // songs (and their lyrics): see musicui.js
    var ok = parsed.isVideo || parsed.isSubtitle || music;
    return {
      id: nextId++, name: name, relPath: relPath || name, size: size || 0, parsed: parsed, fullPath: fullPath || null,
      kind: music ? 'track' : parsed.kind === 'episode' ? 'episode' : 'movie',
      status: ok ? 'pending' : 'skipped',
      error: ok ? '' : 'Not a video, song or subtitle file',
      candidates: [], choice: 0, confirmed: false, episode: null,
      disc: parsed.kind !== 'episode' && window.ShelfDisc.isDiscName(name) // named by the disc it was copied from: says nothing (discui.js)
    };
  }

  function current(item) {
    var movie = item.extraOf ? discUi.mainOf(item) : null; // (trailers go with their movie)
    return movie ? current(movie) : item.candidates[item.choice] || null;
  }

  function matchFor(item) {
    var c = current(item);
    if (!c) return null;
    if (item.kind === 'movie') return { type: 'movie', title: c.title, year: c.year, id: c.id };
    var ep = item.episode;
    var season = ep && ep.season != null ? ep.season : item.parsed.season != null ? item.parsed.season : 1;
    var idTag = !settings.showIds ? '' : c.source === 'TMDB' ? 'tmdb-' + c.id : c.source === 'TheTVDB' ? 'tvdb-' + c.id : c.tvdbId ? 'tvdb-' + c.tvdbId : '';
    return {
      type: 'episode', show: c.title, showYear: c.year, id: c.id, idTag: idTag,
      season: season, episode: ep && ep.number != null ? ep.number : item.parsed.episode || 1,
      episodeEnd: ep ? ep.end : item.parsed.episodeEnd,
      episodeTitle: ep ? ep.name : item.parsed.episodeTitle,
      // One episode cut into files that play one after the other (see partsOf): "pt1", "pt2".
      part: ep && ep.part ? ep.part : undefined,
      // Two shows share this name (The Office 2001 / 2005): put the year in the folder so Plex can tell.
      needsYear: !!c.keepYear || item.candidates.some(function (o) { return o !== c && o.id !== c.id && P.titleSimilarity(o.title, c.title) >= 0.99 && o.year !== c.year; })
    };
  }

  // A subtitle uses its video's quality, so the two names still line up for Plex.
  function qualityFor(item) {
    if (!settings.quality) return '';
    var v = linkedVideo(item);
    return P.qualityLabel(v ? v.parsed : item.parsed);
  }

  function plexFor(item) {
    if (item.kind === 'track') return music.plexName(item);
    if (item.extraOf) { var movie = discUi.mainOf(item); return movie ? discUi.plexFor(item, plexFor(movie)) : null; }
    var m = matchFor(item);
    if (!m) return null;
    return P.plexName(item.parsed, m, { movieIds: settings.movieIds, showYear: settings.showYear || m.needsYear, quality: qualityFor(item) });
  }

  // Two files that would get the same name: neither is renamed until you settle it (before, the second was
  // silently skipped at Rename Now). Worked out once per redraw.
  var dupeIds = {};
  function targetsOf(item) {
    var pieces = splitOf(item) ? pieceNames(item) : null;
    var names = pieces && pieces.length ? pieces : [plexFor(item)];
    return names.filter(Boolean).map(function (p) { return (item.remote ? 'server:' : '') + p.folder.concat(p.file).join('/').toLowerCase(); });
  }
  function refreshDupes() {
    var seen = {}, out = {};
    items.forEach(function (i) {
      if (i.status === 'done' || !readyBase(i)) return;
      targetsOf(i).forEach(function (k) {
        if (seen[k] && seen[k] !== i.id) { out[i.id] = 1; out[seen[k]] = 1; } else seen[k] = i.id;
      });
    });
    dupeIds = out;
  }
  function isReady(item) { return readyBase(item) && !dupeIds[item.id]; }
  function readyBase(item) {
    if (item.extraOf) { var movie = discUi.mainOf(item); return item.status === 'matched' && !!movie && movie.kind === 'movie' && (movie.status === 'done' || readyBase(movie)); }
    if (item.split && (item.status === 'matched' || item.status === 'review')) return true; // you chose how to split it
    var v = item.linkTo && linkedVideo(item);
    if (v && v.split) return item.status !== 'done' && subSplittable(item) && readyBase(v); // cut along with its video
    return !item.epBlock && (item.status === 'matched' || (item.status === 'review' && item.confirmed));
  }
  // Text subtitles (SRT, WebVTT, ASS/SSA) can be cut along with their video; picture ones (IDX/SUB) can't.
  var SUB_SPLIT = ['srt', 'vtt', 'ass', 'ssa'];
  function subSplittable(item) { return item.parsed.isSubtitle && SUB_SPLIT.indexOf(String(item.parsed.ext).toLowerCase()) >= 0; }
  // The split that applies to this file: its own, or (for a subtitle) its video's.
  function splitOf(item) {
    if (item.split) return item.split;
    var v = item.parsed.isSubtitle && item.linkTo && linkedVideo(item);
    return v && v.split && subSplittable(item) ? v.split : null;
  }
  // The names each piece of a split video (or its subtitle) will get.
  function pieceNames(item) {
    var m = matchFor(item);
    var sp = splitOf(item);
    if (!m || !sp) return [];
    return sp.pieces.map(function (pc) {
      var mm = Object.assign({}, m, { season: pc.entry.season, episode: pc.entry.number, episodeEnd: null, episodeTitle: pc.entry.name, part: '' });
      return P.plexName(item.parsed, mm, { movieIds: settings.movieIds, showYear: settings.showYear || m.needsYear, quality: qualityFor(item) });
    });
  }
  function needsReview(item) {
    var v = item.linkTo && linkedVideo(item);
    if (dupeIds[item.id]) return true;
    if (v && v.split) return false; // goes with its video (split along, or explained in the rename summary)
    return !splitOf(item) && (item.status === 'review' && (!item.confirmed || item.epBlock) || item.status === 'nomatch' || item.status === 'error');
  }

  function addFiles(list) {
    var added = 0, before = items.length;
    list.forEach(function (f) {
      if (/^\./.test(f.name) || /^(thumbs\.db|desktop\.ini)$/i.test(f.name)) return; // hidden/system files
      var keyOf = f.fullPath || f.remote || f.relPath;
      if (items.some(function (i) { return (i.fullPath || i.remote || i.relPath) === keyOf; })) return;
      var it = makeItem(f.name, f.relPath, f.size, f.fullPath, f.parents);
      // A file already on your Plex server (Fix My Plex Library): renamed there, never copied here.
      if (f.remote) {
        it.remote = f.remote; it.plexState = f.plex || '';
        // Plex shows it as another episode than its name says (and the show's key in Plex, to fix its order).
        if (f.says && f.says.season != null) { it.plexSays = { season: +f.says.season, number: +f.says.number, title: String(f.says.title || '') }; it.plexShow = String(f.plexShow || ''); }
      }
      if (it.status === 'skipped' && !/\.(nfo|txt|jpg|jpeg|png|url)$/i.test(f.name)) { items.push(it); added++; return; }
      if (it.status === 'skipped') return; // quietly ignore artwork / nfo files
      items.push(it); added++;
    });
    if (!selectedId && items.length) selectedId = items[0].id;
    render();
    matchAll();
    music.add(items.slice(before));
    if (added) toast('Added ' + added + ' file' + (added === 1 ? '' : 's'));
  }

  // ---------- Matching ----------
  var networkWarned = false;
  // A subtitle next to a video with the same name ("Film.mkv" + "Film.en.srt") just follows that video's match.
  function stemKey(item) {
    var dir = item.relPath.indexOf('/') >= 0 ? item.relPath.slice(0, item.relPath.lastIndexOf('/')) : '';
    var base = item.name.replace(/\.[^.]+$/, '');
    if (item.parsed.isSubtitle) base = P.subtitleStem(base);
    return (dir + '/' + base).toLowerCase();
  }
  var subsOf = {}; // video id → its subtitles
  function linkSubtitles() {
    var videos = {};
    subsOf = {};
    items.forEach(function (i) { if (i.parsed.isVideo) videos[stemKey(i)] = i; });
    items.forEach(function (i) {
      if (!i.parsed.isSubtitle || i.unlinked) return;
      var v = videos[stemKey(i)];
      i.linkTo = v ? v.id : null;
      if (v) (subsOf[v.id] = subsOf[v.id] || []).push(i);
    });
  }
  // Fast lookup by id (rebuilt only when the list changes), so big folders stay quick.
  var index = {}, indexOf = null, indexLen = -1;
  function itemById(id) {
    if (indexOf !== items || indexLen !== items.length) {
      index = {}; items.forEach(function (i) { index[i.id] = i; }); indexOf = items; indexLen = items.length;
    }
    return index[id] || null;
  }
  function linkedVideo(item) {
    return item.linkTo ? itemById(item.linkTo) : null;
  }
  function followVideo(video) {
    (subsOf[video.id] || []).forEach(function (sub) {
      if (sub.linkTo !== video.id || sub.status === 'done') return;
      sub.kind = video.kind;
      sub.candidates = video.candidates;
      sub.choice = video.choice;
      sub.episode = video.episode;
      sub.epNote = video.epNote; sub.epBlock = video.epBlock; sub.segmented = video.segmented; sub.showKeyId = video.showKeyId;
      sub.status = video.status === 'pending' ? 'matching' : video.status;
      sub.confirmed = video.confirmed;
      sub.error = video.error;
      sub.needsKey = video.needsKey;
      sub.sent = null;
    });
  }

  function matchAll() {
    linkSubtitles();
    // (Songs are looked up a whole album at a time: musicui.js.)
    items.filter(function (i) { return i.status === 'pending' && !linkedVideo(i) && i.kind !== 'track'; }).forEach(function (i) { matchItem(i); });
    items.filter(function (i) { return linkedVideo(i) && i.kind !== 'track'; }).forEach(function (i) { followVideo(linkedVideo(i)); });
  }

  // "SpongeBob SquarePants - Reef Blower" (no episode number): is it an episode of that show?
  // Only if the show really has an episode with that title; otherwise it's matched as a movie.
  function tryAsEpisode(alt) {
    return S.searchShowsFor(alt.show, keys()).then(function (cands) {
      var ranked = P.rankCandidates({ title: alt.show, year: null, country: alt.country }, cands);
      var top = ranked[0];
      if (!top || top._sim < 0.9) return null;
      return listFor(top).then(function (list) {
        var m = P.matchByTitle(alt.episodeTitle, list, null);
        return m && m.coverage >= 0.7 ? m : null;
      });
    }).catch(function () { return null; });
  }

  // Looked up by the id in its name; if that can't be done (or finds nothing), searched as usual.
  function byIdOr(direct, ids, search) {
    return direct.then(function (list) {
      if (!list.length) return search();
      // The folder had the year in its name ("The Office (2005) {tmdb-2316}"): keep it there.
      list.forEach(function (c) { if (ids.year && c.year === ids.year) c.keepYear = true; });
      return list;
    }, search);
  }
  // A search that found the show the folder names: that's the one.
  function pinId(cands, ids) {
    return cands.map(function (c) {
      var same = c.source === 'TMDB' ? ids.tmdb && c.id === ids.tmdb : c.source === 'TheTVDB' ? ids.tvdb && c.id === ids.tvdb : ids.tvdb && c.tvdbId === ids.tvdb;
      return same ? Object.assign({}, c, { byId: true }) : c;
    });
  }

  function matchItem(item, query) {
    item.status = 'matching'; item.error = ''; item.confirmed = false;
    scheduleRender();
    var parsed = item.parsed;
    if (query) { item.handSearched = true; item.extraOf = item.reel = null; }
    var onDisc = query ? null : discUi.match(item);
    if (onDisc) return onDisc;
    if (!query && item.kind === 'movie' && parsed.altTv && !item.triedTv) {
      item.triedTv = true;
      var alt = parsed.altTv;
      return tryAsEpisode(alt).then(function (m) {
        if (m) {
          var last = m.entries[m.entries.length - 1];
          item.kind = 'episode';
          item.parsed = Object.assign({}, parsed, {
            kind: 'episode', title: alt.show, country: alt.country, year: null, episodeTitle: alt.episodeTitle,
            season: m.season, episode: m.entries[0].number, episodeEnd: last.number > m.entries[0].number ? last.number : null,
            numberFromTitle: true // not evidence of how this show's files are numbered
          });
        }
        return matchItem(item);
      });
    }
    var title = query || parsed.title;
    var year = query ? null : parsed.year;
    if (!title) {
      item.status = 'nomatch';
      item.error = item.kind === 'episode'
        ? 'Couldn’t tell which show this is from its name or folder. Type the show name below.'
        : 'Couldn’t read a title from this name. Type it below.';
      scheduleRender();
      return Promise.resolve();
    }
    item.sent = { to: item.kind === 'movie' ? 'TMDB' : tvService(), text: title + (item.kind === 'movie' && year ? ' · ' + year : '') };
    item.epBlock = false; item.epNote = ''; item.episode = null; item.candidates = []; item.choice = 0;
    var lookup;
    var ids = !query && parsed.ids; // "Lost {tvdb-73739}": the folder already says which show it is
    if (item.kind === 'movie') {
      lookup = ids && (ids.tmdb || ids.imdb) ? byIdOr(ids.tmdb ? S.movieById(ids.tmdb, settings.tmdbKey) : S.movieByImdb(ids.imdb, settings.tmdbKey), ids, function () { return S.searchMovies(title, year, settings.tmdbKey); })
        : S.searchMovies(title, year, settings.tmdbKey);
    } else {
      lookup = ids ? byIdOr(S.showByIdFor(ids, keys()), ids, function () { return S.searchShowsFor(title, keys()).then(function (c) { return pinId(c, ids); }); })
        : S.searchShowsFor(title, keys());
    }
    return lookup.then(function (cands) {
      var ranked = P.rankCandidates(query ? { title: query, year: null } : parsed, cands);
      var named = ranked.findIndex(function (r) { return r.byId; });
      if (named >= 0) { ranked.unshift(ranked.splice(named, 1)[0]); ranked.ambiguous = false; }
      // Already picked this show for another episode? Use the same one.
      var known = !query && item.kind === 'episode' && showChoices[showKey(parsed)];
      if (known && known.source !== (ranked[0] && ranked[0].source)) known = null; // order changed since
      if (known) {
        var at = ranked.findIndex(function (r) { return r.id === known.id; });
        if (at < 0) { ranked.unshift(known); at = 0; }
        else ranked.unshift(ranked.splice(at, 1)[0]);
        ranked.ambiguous = false;
        item.confirmed = true;
      }
      item.candidates = ranked.slice(0, 6);
      item.choice = 0;
      if (!ranked.length) {
        item.status = 'nomatch';
        item.error = 'Nothing found for "' + title + '". Try searching by title below.';
        return;
      }
      var top = ranked[0];
      var status = known ? 'review' : (top.byId || top.score >= 78) && !ranked.ambiguous ? 'matched' : 'review';
      var error = ranked.ambiguous ? 'A few titles look alike. Pick the right one below.'
        : status === 'review' ? 'Not sure about this one. Check it below.' : '';
      if (query) { status = 'review'; error = ''; }
      item.showStatus = status; item.showError = error; item.showAmbiguous = !!(ranked.ambiguous && !known);
      // A TV file only counts as matched once its episode is worked out too.
      if (item.kind === 'episode') return loadEpisode(item).then(function () { if (item.status === 'matching') { item.status = 'review'; applyStatus(item); } });
      item.status = status; item.error = error;
    }).catch(function (err) {
      item.status = 'error';
      item.error = err.message || 'Lookup failed';
      if (err.code === 'nokey' || err.code === 'auth') item.needsKey = true;
      if (err.code === 'network' && !networkWarned) { networkWarned = true; toast(err.message); }
    }).then(function () {
      followVideo(item); scheduleRender();
    });
  }

  // ---------- Episodes ----------
  // Each show's full episode list is fetched once (in the order Plex uses), then every file of
  // that show is worked out together: titles first, then numbers — read as single cartoons or
  // as half-hours, depending on how this show's files are numbered.
  var episodeLists = {};   // "TMDB:387:tmdb" → Promise<list>
  var numbering = {};      // "TMDB:387" → 'segments' | 'halfhours', when you've chosen
  var refreshed = {};      // remembered episode lists asked for again this session
  var notTitles = {};      // "TMDB:387" → words on screen in many of the show's videos, never a title (its credits)
  function notTitleOf(c) { return (c && notTitles[showIdKey(c)]) || null; }
  function showIdKey(c) { return c.source + ':' + c.id; }
  function listFor(c, fresh) {
    var k = showIdKey(c) + ':' + settings.order;
    if (!episodeLists[k] || fresh) {
      episodeLists[k] = S.getEpisodeList(c, keys(), { fresh: !!fresh });
      episodeLists[k].catch(function () { delete episodeLists[k]; });
    }
    return episodeLists[k];
  }

  function loadEpisode(item) {
    var c = current(item);
    if (!c) return Promise.resolve();
    return listFor(c).then(function () { return resolveShow(c); }, function (err) {
      item.episode = null; item.epBlock = false;
      item.epNote = 'Couldn’t load the episode list (' + (err.message || 'error') + '). The numbers from the file name are used.';
      applyStatus(item);
    });
  }

  function applyStatus(item) {
    if (['error', 'nomatch', 'skipped', 'done', 'pending'].indexOf(item.status) >= 0) return;
    // (A file Plex shows wrongly only waits for you when Plex's order is to blame; a rename fixes the rest.)
    var problem = item.epProblem || (episodeUi.plexOrderIsWrong(linkedVideo(item) || item) ? episodeUi.plexDiffers(item) : '');
    if (item.showAmbiguous && !item.confirmed) { item.status = 'review'; item.error = item.showError; return; }
    if (item.confirmed) { item.status = 'review'; item.error = item.epBlock ? problem : ''; return; }
    item.status = item.showStatus === 'matched' && !problem ? 'matched' : 'review';
    item.error = item.showStatus !== 'matched' && item.showError ? item.showError : problem;
  }

  // What you chose by hand. Episodes that aren't next to each other still have to be split.
  function manualResult(m) {
    var es = m.entries || [m];
    var together = es.every(function (e, k) { return k === 0 || (e.season === es[k - 1].season && e.number === es[k - 1].number + 1); });
    if (together) return { season: m.season, number: m.number, end: m.end || null, name: m.name, how: 'manual', sure: true, note: 'You chose this episode.', entries: es };
    return { season: es[0].season, number: es[0].number, end: null, name: es[0].name, how: 'manual', sure: false, needsSplit: true, entries: es,
      note: 'You chose episodes that aren’t next to each other, so Plex needs a separate file for each.' };
  }
  // Every file of a show is worked out together, so when many of its files ask at once (a big
  // list), they share one pass that runs once the list is there and sees all of them.
  var resolving = {}; // show id → the pass that hasn't started yet
  function resolveShow(c) {
    var id = showIdKey(c);
    if (resolving[id]) return resolving[id];
    var pass = resolving[id] = listFor(c).then(function (list) {
      if (resolving[id] === pass) delete resolving[id];
      return resolveShowWith(c, id, list);
    }, function (err) { if (resolving[id] === pass) delete resolving[id]; throw err; });
    return pass;
  }
  // The file's split (made from these cards, every cut at a gap Shelf found) holds exactly these episodes, in this order.
  function splitMatches(v, es) {
    var ps = v.split && v.split.found ? v.split.pieces : null;
    return !!(ps && es && ps.length === es.length && ps.every(function (p, k) { return p.entry && p.entry.season === es[k].season && p.entry.number === es[k].number; }));
  }

  function heardSig(c) {
    return c && c.heard && c.heard.key ? c.heard.key + '|' + (c.heard.words || []).slice().sort().join(' ') : '';
  }

  function resolveShowWith(c, id, list) {
    var mine = items.filter(function (i) {
      var cc = current(i);
      return i.kind === 'episode' && !i.linkTo && cc && showIdKey(cc) === id && i.status !== 'done' && i.status !== 'skipped';
    });
    var bySeason = {};
    mine.forEach(function (i) { var sn = i.parsed.season != null ? i.parsed.season : 1; (bySeason[sn] = bySeason[sn] || []).push(i); });
    // The same words heard as the same episode in multiple files at the opening theme are the show's own song or
    // catchphrase, not that episode ("Who lives in a pineapple under the sea?" heard as "20,000 Patties Under the Sea"
    // in three season 5 files). Never drop high-confidence or mid-video (part > 0 / t >= 75 s) matches just because two
    // files in a folder legitimately contain the same episode (e.g. a compilation + a standalone rip, or an encoded copy).
    var heardIn = {};
    mine.forEach(function (i) {
      var seen = {};
      (i.cards || []).forEach(function (c) {
        var k = heardSig(c);
        if (!k || seen[k]) return;
        if (c.part > 0 && c.t >= 75) return;
        if (c.heard && c.heard.score >= 25 && c.heard.margin >= 2.5) return;
        seen[k] = 1; heardIn[k] = (heardIn[k] || 0) + 1;
      });
    });
    var ownSong = function (c) {
      var k = heardSig(c);
      if (!k || !(heardIn[k] >= 2)) return false;
      if (c.part > 0 && c.t >= 75) return false;
      if (c.heard && c.heard.score >= 25 && c.heard.margin >= 2.5) return false;
      return true;
    };
    Object.keys(bySeason).forEach(function (sn) {
      var group = bySeason[sn];
      var det = P.detectNumbering(group.map(function (i) { return i.parsed; }), list, +sn);
      var chosen = numbering[id];
      var ctx = chosen ? { mode: chosen, sure: true, segmented: det.segmented } : det;
      var fileCtxOf = function (i, extra) {
        var allCards = (i.cards || []).filter(function (c) { return !ownSong(c); }).concat(markCards(i));
        return Object.assign({}, ctx, extra || {}, { show: c.title, notTitle: notTitleOf(c), file: { minutes: i.minutes || null, cards: allCards.length ? allCards : null, parts: i.cardParts || null } });
      };
      // This season's file names numbered another way than the list (a release's own order): most of the files whose title
      // cards were read hold other episodes than their names say. Then a name alone settles nothing: guesses from it are
      // asked about (SpongeBob's season 5 files "S05E29E30" held The Inmates of Summer and To Save a Squirrel; with only
      // the first card read, Shelf named the other "The Two Faces of Squidward" from the name, without asking).
      var first = group.map(function (i) { return i.manualEp ? null : P.resolveEpisode(i.parsed, list, fileCtxOf(i)); });
      // A video with one card read and room for another: Shelf's guess for the other never names an episode whose title card
      // another video here read (or that you picked for one).
      var heldBy = {};
      group.forEach(function (i, gi) {
        var es = i.manualEp ? (manualResult(i.manualEp) || {}).entries : first[gi] && first[gi].entries;
        (es || []).forEach(function (e) { if (i.manualEp || e.card != null) heldBy[e.season + 'x' + e.number] = i; });
      });
      var heldFor = function (i) { var h = {}; Object.keys(heldBy).forEach(function (k) { if (heldBy[k] !== i) h[k] = 1; }); return h; };
      first = first.map(function (r, gi) {
        var i = group[gi];
        var guessed = r && !r.sure && (r.how === 'card' || r.how === 'heard') && r.entries && r.entries.some(function (e) { return e.card == null; });
        if (!r || (!guessed && !/long enough for \d+ episodes/.test(r.note || '')) || !Object.keys(heldFor(i)).length) return r;
        return P.resolveEpisode(i.parsed, list, fileCtxOf(i, { held: heldFor(i) }));
      });
      var read = first.filter(function (r) { return r && (r.how === 'card' || r.how === 'heard'); }), off = read.filter(P.nameWasOff).length;
      var namesOff = off >= 3 && off >= read.length * 0.5;
      var results = group.map(function (i, gi) {
        return i.manualEp ? manualResult(i.manualEp) : namesOff ? P.resolveEpisode(i.parsed, list, fileCtxOf(i, { namesOff: true, held: heldFor(i) })) : first[gi];
      });
      // One special cut into two files: the half without the title card, and "pt1" and "pt2" for the two of them.
      // (Videos only, each with its own length: a subtitle goes by its video's.)
      var asFiles = function () { return group.map(function (i, gi) { return { parsed: i.parsed, minutes: i.parsed.isVideo ? i.minutes || null : null, looked: Array.isArray(i.cards), split: !!i.split, r: results[gi] }; }); };
      P.doubtNames(asFiles(), list).forEach(function (r, gi) { if (!group[gi].manualEp) results[gi] = r; });
      P.findOtherHalves(asFiles(), list).forEach(function (h, gi) { if (h && !group[gi].manualEp && !group[gi].split) results[gi] = h; });
      var partOf = P.partsOf(asFiles(), list);
      group.forEach(function (i, gi) {
        var r = results[gi];
        var s = i.parsed.season != null ? i.parsed.season : 1, e = i.parsed.episode || 1;
        i.showKeyId = id;
        i.segmented = !!ctx.segmented;
        i.numberMode = i.minutes && ctx.segmented ? (i.minutes <= 15 ? 'segments' : 'halfhours') : ctx.mode;
        i.numberSure = !!(i.minutes && ctx.segmented) || ctx.sure !== false && !!(chosen || det.sure);
        i.episode = r ? { season: r.season, number: r.number, end: r.end, name: r.name, how: r.how, entries: r.entries || null, needsSplit: !!r.needsSplit, part: partOf[gi] || '' } : null;
        // Cartoons that aren't next to each other, each title card read clearly, and the file already split at a black,
        // silent moment before each card: the split settles it, nothing left to ask.
        var settled = !!(r && r.needsSplit && r.clear && !i.manualEp && splitMatches(i, r.entries));
        i.epNote = r && (r.sure || settled) ? (settled ? '' : r.note) : '';
        i.epBlock = !!(r && !r.sure && !settled);
        i.epProblem = !r ? (i.parsed.episode == null && !i.parsed.airdate ? 'The name only says season ' + s + '. Read Title Cards can find out which episodes are in it, or click the file and pick them.'
          : (i.parsed.airdate ? 'No episode aired on ' + i.parsed.airdate : 'Season ' + s + ', episode ' + e + ' isn\'t listed') + ' for ' + c.title + ' on ' + c.source + '.')
          : !r.sure && !settled ? r.note : '';
        applyStatus(i);
        followVideo(i);
        // Get the title cards ready for Check Episodes while nothing else is going on.
        if (i.cards && window.requestIdleCallback) requestIdleCallback(function () { cardsForCached(i, list); }, { timeout: 4000 });
      });
    });
    // An episode missing from a list remembered from an earlier day may simply be newer than
    // the list: ask the service again, once, and work the show out again with the fresh list.
    var lk = id + ':' + settings.order;
    if (list.rememberedAt && !refreshed[lk] && mine.some(function (i) { return !i.manualEp && !i.episode; })) {
      refreshed[lk] = true;
      return listFor(c, true).then(function () { return resolveShow(c); }, function () { scheduleRender(); /* keep what we have */ });
    }
    scheduleRender();
  }

  function retryFailed() {
    networkWarned = false;
    items.forEach(function (i) { if (i.status === 'error' && !i.needsKey && i.kind !== 'track') i.status = 'pending'; });
    music.retry();
    matchAll();
  }

  // Episodes of one show share a key, so picking the show once fixes every episode.
  var showChoices = {};
  function showKey(parsed) {
    return [String(parsed.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), parsed.year || '', parsed.country || ''].join('|');
  }

  function choose(item, index) {
    undo.remember('your pick for “' + item.name + '”');
    if (item.linkTo) { item.linkTo = null; item.unlinked = true; } // picking for a subtitle on its own
    item.choice = index;
    item.confirmed = true;
    item.status = 'review';
    item.error = '';
    if (item.kind === 'episode') {
      var picked = item.candidates[index];
      var key = showKey(item.parsed);
      if (picked && item.parsed.title) showChoices[key] = picked;
      // Every other episode of the same show (not picked by hand) follows.
      var siblings = items.filter(function (o) {
        return o !== item && o.kind === 'episode' && !o.linkTo && !o.handPicked && o.status !== 'done' && o.status !== 'skipped' &&
          o.parsed.title && showKey(o.parsed) === key;
      });
      item.handPicked = true;
      [item].concat(siblings).forEach(function (o) {
        if (o !== item) {
          var at = o.candidates.findIndex(function (cd) { return cd.id === picked.id; });
          if (at < 0) { o.candidates = [picked].concat(o.candidates).slice(0, 6); at = 0; }
          o.choice = at; o.confirmed = true; o.status = 'review'; o.error = '';
        }
        o.showAmbiguous = false;
        o.episode = null;
      });
      render();
      loadEpisode(item).then(function () {
        if (siblings.length) toast('Used ' + picked.title + (picked.year ? ' (' + picked.year + ')' : '') + ' for ' + (siblings.length + 1) + ' episodes');
        render();
      });
    } else {
      followVideo(item);
      render();
    }
  }

  // ---------- Rendering ----------
  function svgIcon(d, cls) {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
    [].concat(d).forEach(function (one) { var p = document.createElementNS(ns, 'path'); p.setAttribute('d', one); s.appendChild(p); });
    return s;
  }
  function cardScanMissed(v) {
    if (!v || v.kind !== 'episode' || !Array.isArray(v.cards) || v.confirmed || v.manualEp || v.split) return false;
    var how = v.episode ? v.episode.how : '';
    return how !== 'card' && how !== 'heard' && how !== 'manual' && how !== 'split';
  }
  // "Known by": how Shelf knows what a file is, in a word or two, or what it's doing with it right now.
  // Only a file that needs you stands out; everything else stays quiet.
  function knownFor(item) {
    var k = function (cls, kids, title) { return el('span', { class: 'known ' + cls, title: title || '' }, [el('i')].concat(kids)); };
    var v = videoOf(item);
    if (item.scan === 'queued') return k('queued', ['Waiting to read']);
    if (item.scan === 'reading') {
      var pct = Math.round((item.scanFrac || 0) * 100);
      var ring = el('span', { class: 'ring', 'aria-hidden': 'true' }); ring.style.setProperty('--p', pct);
      return k('scan', [ring, 'Reading ' + pct + '%'], 'Reading the title cards inside this video');
    }
    if (item.scan === 'done') {
      var doneHow = v.episode ? v.episode.how : '';
      var ok = doneHow === 'card' || doneHow === 'heard';
      return k(ok ? 'card' : 'attn', [el('span', { class: 'check-pop', text: doneHow === 'card' ? 'Title card' : doneHow === 'heard' ? 'Heard' : 'No card found' })]);
    }
    var disc = item.status !== 'done' && discUi.known(item);
    if (disc) return k(disc[0], [disc[1]], disc[2]);
    if (dupeIds[item.id] && item.status !== 'done') return k('attn', ['Same name'], 'Another file would get this name too');
    switch (item.status) {
      case 'pending': case 'matching': return el('span', { class: 'known wait' }, [el('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Looking up']);
      case 'nomatch': return k('attn', ['Not found']);
      case 'skipped': return el('span', { class: 'known wait', text: 'Not a video' });
      case 'error':
        if (item.kind === 'track' && !music.readable(item)) return k('err', ['Can’t open'], item.error);
        return k(item.needsKey ? 'attn' : 'err', [item.needsKey ? 'Needs a key' : 'Couldn’t look up']);
      case 'done':
        return item.sendState === 'sent' ? k('done', ['On Plex'], 'Renamed and sent to your Plex server')
          : item.sendState === 'sending' ? el('span', { class: 'known scan' }, [el('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Sending'])
          : item.sendState === 'queued' ? k('queued', ['Waiting to send'])
          : item.sendState === 'failed' ? k('err', ['Not sent'], 'Renamed, but not sent to Plex. Click Send to Plex to try again.')
          : item.sendState === 'skipped' ? k('attn', ['On server already'], 'A different file with this name is already on your Plex server')
          : k('done', ['Renamed']);
    }
    if (needsReview(item)) return k('attn', ['Needs you']);
    if (item.kind === 'track') {
      if (item.parsed.isLyrics) return k('', ['Its song'], 'Named to go with its song');
      var mk = music.known(item);
      return k(mk === 'You chose' ? 'you' : mk === 'MusicBrainz id' ? 'card' : '', [mk || 'Tags'], { 'MusicBrainz id': 'The MusicBrainz id in its tags names this exact recording', 'Tags': 'From its tags (title, track number) and its length', 'Song title': 'Found by its title and artist', 'Sound': 'Recognised by its sound (AcoustID)' }[mk] || '');
    }
    if (splitOf(item)) return k('you', ['You split it']);
    if (item.parsed.isSubtitle && item.linkTo) return k('', ['Its video'], 'Named to go with its video');
    var how = v.kind === 'episode' ? (v.episode ? v.episode.how : '') : '';
    if (how === 'card') {
      // A tiny picture of the title card it was read from (videos on this computer).
      var ce = v.episode && (v.episode.entries || []).filter(function (e) { return e.card != null; })[0];
      var kc = k('card', ['Title card'], 'Read from the title cards inside the video');
      if (ce && v.fullPath && native.cardFrame) {
        var kt = el('span', { class: 'kthumb', 'aria-hidden': 'true' });
        kc.replaceChild(kt, kc.firstChild);
        episodeUi.cardFrame(v, ce.card, 240).then(function (url) { if (url) kt.appendChild(el('img', { src: url, alt: '' })); });
      }
      return kc;
    }
    if (how === 'heard') return k('card', ['Heard'], 'Recognised from what’s said at the start of the video');
    if (how === 'manual' || item.handPicked || (v.kind === 'movie' && item.confirmed)) return k('you', ['You chose']);
    if (how === 'date') return k('', ['Air date'], 'From the air date in the file name');
    if (how === 'length') return k('', ['Length'], 'From the video’s length: the only episode this long near its season (its title card couldn’t be read)');
    if (how === 'half') return k('', ['Other half'], 'No title card in this video; the file next to it has it, and only part of the episode');
    if (cardScanMissed(v)) {
      if (how === 'title') return k('quiet', ['File name · no card'], 'Matched from the file name — Read Title Cards couldn’t find a readable title card or match dialogue in this video');
      return k('missed', ['No card found'], 'Read Title Cards couldn’t identify this video (falling back to the file name) — click to inspect or run Deep Scan');
    }
    var c = current(v);
    return k('quiet', ['File name'], c ? 'From the file name (' + c.score + '% sure)' : 'From the file name');
  }

  // ---------- Shelves: the list, one shelf per show (and one for movies) ----------
  // A subtitle sits with its video; episodes in episode order.
  function videoOf(item) { return (item.linkTo && linkedVideo(item)) || item; }
  function shelfKey(item) {
    if (item.kind === 'track') return music.shelfKey(item); // one shelf per album
    var v = videoOf(item), c = current(v);
    return v.kind === 'episode' ? 'tv:' + (c ? showIdKey(c) : showKey(v.parsed)) : 'movies';
  }
  function isAlbum(key) { return key.indexOf('album:') === 0; }
  function epSort(item) {
    var v = videoOf(item), ep = v.episode;
    var sn = ep && ep.season != null ? ep.season : v.parsed.season != null ? v.parsed.season : 1;
    var no = ep && ep.number != null ? ep.number : v.parsed.episode || 0;
    return [sn, no, v.name.replace(/\d+/g, function (d) { return ('00000000' + d).slice(-8); }), item.parsed.isSubtitle ? 1 : 0]; // "(2)" before "(10)"
  }
  function cmp(a, b) { for (var i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; }
  function shelves(list) {
    var map = {}, order = [];
    list.forEach(function (i) { var k = shelfKey(i); if (!map[k]) { map[k] = []; order.push(k); } map[k].push(i); });
    // Shows first, then movies, then albums (by artist).
    var rank = function (k) { return k === 'movies' ? 1 : isAlbum(k) ? 2 : 0; };
    var artistOf = function (k) { return !isAlbum(k) ? '' : k.indexOf('album:?') === 0 ? '￿' + k : (music.shelfSub(k) + ' ' + music.shelfTitle(k)).toLowerCase(); }; // (unreadable / still reading: last)
    order.sort(function (a, b) { return rank(a) - rank(b) || (rank(a) === 2 ? artistOf(a).localeCompare(artistOf(b)) : 0); });
    return order.map(function (k) {
      var its = map[k];
      if (k === 'movies') its.sort(function (a, b) { var ca = current(videoOf(a)), cb = current(videoOf(b)); return cmp([ca ? ca.title : a.parsed.title || a.name, a.parsed.isSubtitle ? 1 : 0], [cb ? cb.title : b.parsed.title || b.name, b.parsed.isSubtitle ? 1 : 0]); });
      else if (isAlbum(k)) its.sort(function (a, b) { return cmp(music.sortKey(a), music.sortKey(b)); });
      else its.sort(function (a, b) { return cmp(epSort(a), epSort(b)); });
      return { key: k, items: its };
    });
  }
  // What the list shows: the filter (All / Needs you), the show picked on the left, and what you typed in Find.
  var findText = '';
  function findHay(i) {
    if (i.kind === 'track') return (i.name + ' ' + i.relPath + ' ' + music.hay(i)).toLowerCase();
    var v = videoOf(i), c = current(v), ep = v.episode;
    return [i.name, i.relPath, c && c.title, ep && ep.name, ep && epCodeOf(ep)].filter(Boolean).join(' ').toLowerCase();
  }
  function shownItems() {
    return items.filter(function (i) {
      if (filter !== 'all' && !needsReview(i)) return false;
      if (strip.picked !== 'all' && shelfKey(i) !== strip.picked) return false;
      return !findText || findHay(i).indexOf(findText) >= 0;
    });
  }
  // The order you see (and move through with the arrow keys).
  function displayOrder() { return shelves(shownItems()).reduce(function (a, sh) { return a.concat(sh.items); }, []); }
  function epCodeOf(ep) { return 'S' + pad2(ep.season) + 'E' + pad2(ep.number) + (ep.end && ep.end > ep.number ? '–E' + pad2(ep.end) : ''); }
  // What the file is, in a few words: the episode, or the movie.
  function rowMain(item) {
    var v = videoOf(item), c = current(v);
    if (v.kind === 'episode') {
      var sp = splitOf(item);
      if (sp) return { code: '✂', text: sp.pieces.map(function (p) { return epCodeOf(p.entry); }).join(' + ') + ' (' + sp.pieces.length + ' files)' };
      var ep = v.episode;
      if (ep) return { code: epCodeOf(ep), text: ep.name || '' };
      if (v.parsed.episode != null) return { code: epCodeOf({ season: v.parsed.season != null ? v.parsed.season : 1, number: v.parsed.episode }), text: v.parsed.episodeTitle || '' };
      return { code: '', text: v.parsed.title || item.name };
    }
    return { code: '', text: c ? c.title + (c.year ? ' (' + c.year + ')' : '') : v.parsed.title || item.name };
  }
  // The row's first two columns: the episode (or year), and what it becomes.
  function rowParts(item) {
    if (item.kind === 'track') return music.rowParts(item);
    var v = videoOf(item), c = current(v), m = rowMain(item);
    if (item.parsed.isSubtitle) {
      var flags = (item.parsed.subFlags || []).join(' ');
      return { code: '↳ ' + (item.parsed.lang ? item.parsed.lang.toUpperCase() : 'Subtitles') + (flags ? ' · ' + flags : ''), name: m.text || (c ? c.title : item.parsed.title || item.name), sub: true };
    }
    if (v.kind === 'episode') {
      if (m.code === '✂') return { code: '✂ Split', name: m.text };
      if (m.code) return { code: m.code, name: m.text || (c ? c.title : '') };
      // Not known yet which episode: the file's own name tells these rows apart (the show is in the heading).
      return { code: v.parsed.season != null ? 'S' + pad2(v.parsed.season) + ' · ?' : '?', name: item.name, quiet: true };
    }
    if (item.extraOf && c) return { code: '↳ Extras', name: 'Trailers, with ' + c.title, sub: true };
    if (item.disc && !c) return { code: '', name: item.name, quiet: true };
    var year = c && c.year ? c.year : v.parsed.year;
    return { code: year ? String(year) : '', name: c ? c.title : v.parsed.title || item.name, quiet: true };
  }
  // Why a file needs you, in plain words (empty when it doesn't).
  function reasonFor(item) {
    if (item.kind === 'track') return dupeIds[item.id] ? 'Another file would get the same name.' : music.reasonFor(item);
    if (item.status === 'error') return item.needsKey ? 'Movies need a free TMDB key: add one in Settings.' : 'Couldn’t look this up. Try Again in the top bar.';
    if (item.status === 'nomatch' && item.disc && item.error) return item.error;
    if (item.status === 'nomatch') return 'Couldn’t find it. Open it to search by name.';
    if (dupeIds[item.id]) return 'Another file would get the same name.';
    if (!needsReview(item)) return '';
    var iss = item.kind === 'episode' && current(item) && episodeUi.issueFor(item);
    var v = videoOf(item);
    if (iss && iss.kind === 'apart') return 'Holds ' + ((v.episode && v.episode.entries) || []).length + ' episodes that aren’t next to each other.';
    if (iss && iss.kind === 'single') return 'One title card found. One long episode, or two?';
    if (iss && iss.kind === 'half') return 'No title card. The other half of the file next to it?';
    if (iss && iss.kind === 'more') return 'One title card found, in a video long enough for more. Both?';
    if (v.segmented && !v.numberSure) return 'One cartoon or a half-hour? Answer above.';
    if (iss) return (String(iss.text || '').split(/(?<=\.)\s/)[0] || iss.title).slice(0, 110);
    if (item.showAmbiguous) return 'A few ' + (item.kind === 'movie' ? 'movies' : 'shows') + ' have this name. Which one?';
    return 'Shelf isn’t sure about this one.';
  }
  function shelfTitle(sh) {
    if (isAlbum(sh.key)) return music.shelfTitle(sh.key);
    var v = videoOf(sh.items[0]), c = current(v);
    return sh.key === 'movies' ? 'Movies' : c ? c.title : v.parsed.title || 'TV show';
  }
  function shelfPoster(sh, cls) {
    if (isAlbum(sh.key)) return music.shelfCover(sh.key, cls);
    var v = videoOf(sh.items[0]), c = current(v);
    return sh.key === 'movies' ? el('div', { class: cls + ' movies', 'aria-hidden': 'true' }) : posterNode(cls, c && c.poster, shelfTitle(sh));
  }
  // An album's heading: its cover, the artist, year, how many of its songs you have, the edition; and
  // ways to pick another edition or search.
  function albumHead(sh) {
    var h = music.shelfHead(sh.key, sh.items), check = sh.items.filter(needsReview).length;
    var meta = el('span', { class: 'shelf-meta' }, [h.bits.join(' · ')].concat(check ? [' · ', el('b', { text: check + (check === 1 ? ' needs you' : ' need you') })] : []));
    var acts = el('div', { class: 'shelf-acts' }, h.actions.map(function (a) {
      return el('button', { type: 'button', class: a.primary ? 'pill small-pill pill-primary' : 'link-btn', text: a.label, title: a.title || '', onclick: a.run });
    }));
    return el('div', { class: 'shelf-head album-head' }, [shelfPoster(sh, 'shelf-poster'), el('div', { class: 'shelf-titles' }, [el('h3', { text: shelfTitle(sh) }), meta, acts])]);
  }
  function shelfHead(sh) {
    if (isAlbum(sh.key)) return albumHead(sh);
    var first = sh.items[0], v = videoOf(first), c = current(v), tv = sh.key !== 'movies';
    var title = shelfTitle(sh);
    var n = sh.items.length, check = sh.items.filter(needsReview).length;
    var busy = sh.items.filter(function (i) { return i.status === 'matching' || i.status === 'pending'; }).length;
    var cards = tv ? sh.items.filter(function (i) { return !i.linkTo && i.episode && i.episode.how === 'card'; }).length : 0;
    var heard = tv ? sh.items.filter(function (i) { return !i.linkTo && i.episode && i.episode.how === 'heard'; }).length : 0;
    var bits = [tv && c && c.year, n + (n === 1 ? ' file' : ' files'), cards ? cards + ' read from title cards' : '', heard ? heard + ' recognised by listening' : '', busy ? 'looking up ' + busy + '…' : ''].filter(Boolean);
    var meta = el('span', { class: 'shelf-meta' }, [bits.join(' · ')].concat(check ? [' · ', el('b', { text: check + (check === 1 ? ' needs you' : ' need you') })] : busy ? [] : [' · all ready']));
    // How this show's files are numbered (cartoon shows only): asked once, here, and always yours to change.
    var ask = null;
    if (tv && c && v.segmented) {
      var mode = v.numberSure ? v.numberMode : '';
      ask = el('div', { class: 'shelf-ask' + (v.numberSure ? '' : ' unsure') }, [
        el('span', { text: v.numberSure ? 'Each file is' : 'Each file is…?' }),
        el('div', { class: 'segmented small', role: 'group', 'aria-label': 'Each file of ' + title + ' is' }, [['segments', 'One cartoon'], ['halfhours', 'A half-hour']].map(function (m) {
          return el('button', { type: 'button', 'aria-pressed': mode === m[0] ? 'true' : 'false', text: m[1], onclick: function () { review.setNumbering(c, m[0]); } });
        }))
      ]);
    }
    // Split All: every file of this show that holds more than one episode gets one file per episode.
    var toSplit = tv ? sh.items.filter(function (i) { return !i.linkTo && fixUi.splittable(i); }) : [];
    var splitBtn = toSplit.length > 1 ? el('button', { type: 'button', class: 'link-btn shelf-split', text: 'Split All (' + toSplit.length + ')', disabled: scanning ? 'disabled' : null,
      title: 'Give every episode in these ' + toSplit.length + ' files its own file. Shelf finds the gaps; nothing is cut until Rename Now.', onclick: function () { fixUi.splitAll(toSplit); } }) : null;
    // Check All: every episode of this show with how Shelf knows it, on one page.
    var checkBtn = tv && c && !busy ? el('button', { type: 'button', class: 'link-btn shelf-check', text: 'Check All' + (check ? ' (' + check + ')' : ''),
      title: 'See every episode of ' + title + ' with its title card or what was heard, and say they’re right', onclick: function () { review.openReview(showIdKey(c)); } }) : null;
    // Missing Episodes (missingui.js): which episodes of this show you don't have, here or on your server.
    var missBtn = tv && c && !busy && window.ShelfMissingUI ? el('button', { type: 'button', class: 'link-btn shelf-check shelf-missing', text: 'Missing Episodes',
      title: 'See which episodes of ' + title + ' you don’t have yet (in this list and on your Plex server)', onclick: function () { window.ShelfMissingUI.open(showIdKey(c)); } }) : null;
    return el('div', { class: 'shelf-head' }, [shelfPoster(sh, 'shelf-poster'), el('div', { class: 'shelf-titles' }, [el('h3', { text: title }), meta, el('div', { class: 'shelf-links' }, [checkBtn, missBtn, splitBtn])]), ask]);
  }
  // ---------- Check All (js/reviewui.js) ----------
  var review = window.ShelfReview({
    $: $, P: P, canLook: canLook, cardFrame: function () { return episodeUi.cardFrame.apply(null, arguments); }, cardsForCached: cardsForCached, current: current, el: el,
    epCode: epCode, episodeRows: function () { return episodeUi.episodeRows.apply(null, arguments); }, fmtClock: fmtClock, inRow: function () { return episodeUi.inRow.apply(null, arguments); }, issueFor: function () { return episodeUi.issueFor.apply(null, arguments); }, itemById: itemById,
    listFor: listFor, needsReview: needsReview, on: on, openEditor: function () { return fixUi.openEditor.apply(null, arguments); }, pieceNames: pieceNames, plexFor: plexFor,
    readCardsOf: readCardsOf, reasonFor: reasonFor, remember: function (what) { undo.remember(what); }, render: render, resolveShow: resolveShow,
    scheduleRender: scheduleRender, shelves: shelves, showIdKey: showIdKey, splitOf: splitOf, toast: toast, work: work,
    workErr: workErr, get items() { return items; }, get numbering() { return numbering; },
    get scanning() { return scanning; }
  });

  // ---------- The shelf at the top (js/stripui.js) ----------
  var strip = window.ShelfStrip({
    $: $, current: current, el: el, entrance: entrance, isAlbum: isAlbum, music: music, needsReview: needsReview, render: render,
    settings: settings, shelfPoster: shelfPoster, shelfTitle: shelfTitle, shelves: shelves, svgIcon: svgIcon, videoOf: videoOf,
    get items() { return items; }
  });

  // ---------- Motion (see css/motion.css) ----------
  // One-shot animations with the Web Animations API: they keep running when the list re-places a row on
  // its next redraw (a CSS animation would start over). Only opacity and transform move; nothing loops;
  // nothing moves at all when Windows is set to show fewer animations.
  var calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var EASE_OUT = 'cubic-bezier(0.2, 0.9, 0.25, 1)', SPRING = 'cubic-bezier(0.34, 1.45, 0.64, 1)', EASE_IN = 'cubic-bezier(0.5, 0, 0.75, 0)';
  function move(node, frames, opts) { return !calm.matches && node && node.animate ? node.animate(frames, opts) : null; }
  var seenRows = {}, newThisRender = 0, doneThisRender = 0;
  function motionRow(item, row, reason) {
    if (!seenRows[item.id]) { // arrives: slides up into place, a few at a time
      seenRows[item.id] = 1;
      if (newThisRender < 24) move(row, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: newThisRender * 24, easing: EASE_OUT, fill: 'backwards' });
      newThisRender++;
    }
    var known = row.querySelector('.known'), knownText = known ? known.textContent : '';
    if (known && item._knownText && item._knownText !== knownText) move(known, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE_OUT, fill: 'backwards' });
    item._knownText = knownText;
    if (reason && !item._flagged && known) { // needs you: one gentle nudge, never a blink
      move(known, [{ transform: 'none' }, { transform: 'translateX(3px)', offset: 0.25 }, { transform: 'translateX(-2px)', offset: 0.55 }, { transform: 'none' }], { duration: 600, delay: 200, easing: EASE_OUT });
    }
    item._flagged = !!reason;
    if (item._justDone) { // renamed: a soft sweep across the row, as if it slid onto its shelf
      item._justDone = false;
      row.classList.add('just-done');
      var d = Math.min(20, doneThisRender++) * 30;
      move(row, [{ transform: 'translateX(-100%)' }, { transform: 'translateX(100%)' }], { duration: 900, delay: d, easing: EASE_OUT, pseudoElement: '::after' });
      if (known) move(known, [{ opacity: 0, transform: 'scale(0.85)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: d + 140, easing: SPRING, fill: 'backwards' });
    }
  }
  // The list changes as a whole (another show, the filter, Find): its rows come in again, top first.
  function entrance() {
    var rows = [].slice.call(document.querySelectorAll('#list .shelf-head, #list .row-item'), 0, 22);
    rows.forEach(function (r, i) { move(r, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: i * 18, easing: EASE_OUT, fill: 'backwards' }); });
  }
  // A number that changed (the Rename button, the counts) gives a small hop so you notice it.
  function hop(node) { move(node, [{ transform: 'scale(1)' }, { transform: 'scale(1.06)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 320, easing: EASE_OUT }); }

  function renderList() {
    newThisRender = 0; doneThisRender = 0;
    var list = $('list');
    var shown = shownItems();
    // The first column: episodes, tracks, or both.
    var songs = shown.filter(function (i) { return i.kind === 'track'; }).length;
    $('listHeadFirst').textContent = !songs ? 'Episode' : songs === shown.length ? 'Track' : 'Episode / Track';
    var keep = {};
    var groups = shelves(shown).map(function (sh) {
      var rows = sh.items.map(function (item) { keep[item.id] = 1; return rowNode(item); });
      return el('div', { class: 'shelf', role: 'group', 'aria-label': shelfTitle(sh) }, [shelfHead(sh)].concat(rows));
    });
    Object.keys(rowCache).forEach(function (id) { if (!keep[id] && !itemById(+id)) delete rowCache[id]; });
    if (!shown.length && items.length) {
      groups.push(findText ? el('div', { class: 'all-clear' }, [el('b', { text: 'Nothing matches “' + $('findInput').value.trim() + '”' }), el('span', { text: 'Try part of the file name, the show, or an episode title.' })])
        : el('div', { class: 'all-clear' }, [el('span', { class: 'check' }, [svgIcon('M5 12.5l4.5 4.5L19 7.5')]), el('b', { text: 'Nothing needs you' }), el('span', { text: 'Every file here is ready to rename.' })]));
    }
    needsUi.lift(); // (the question stands in the list, on its file: out of the way while the rows are placed again)
    list.replaceChildren.apply(list, groups);
  }
  function rowNode(item) {
    var c = current(item);
    var plex = plexFor(item);
    var pieces = splitOf(item) ? pieceNames(item) : null;
    var parts = rowParts(item), reason = reasonFor(item);
    // Rows that haven't changed are reused, not rebuilt: keeps long lists smooth.
    var sig = [pieces ? pieces.map(function (x) { return x.file; }).join('+') : '', item.status, item.sendState || '', item.confirmed, item.needsKey, item.handPicked, item.scan || '', Math.round((item.scanFrac || 0) * 50), c ? c.id + ':' + c.score : '', plex ? plex.folder.join('/') + '/' + plex.file : '', item.parsed.title, parts.code, parts.name, reason, dupeIds[item.id] ? 1 : 0, (videoOf(item).episode || {}).how || ''].join('|');
    var cached = rowCache[item.id];
    if (cached && cached.sig === sig) {
      var on = item.id === selectedId;
      cached.node.classList.toggle('is-selected', on);
      cached.node.setAttribute('aria-selected', on ? 'true' : 'false');
      return cached.node;
    }
    var newName = pieces && pieces.length ? pieces.map(function (x) { return x.file; }).join('  +  ') : plex ? plex.folder.concat(plex.file).join(' / ') : '';
    var sel = item.id === selectedId;
    var name = parts.name || (item.status === 'matching' || item.status === 'pending' ? 'Looking up “' + (item.parsed.title || item.name) + '”…' : item.status === 'skipped' ? item.name : '—');
    var row = el('button', {
      type: 'button', class: 'row-item' + (sel ? ' is-selected' : '') + (reason ? ' has-reason' : '') + (parts.sub ? ' is-sub' : ''), role: 'option', 'aria-selected': sel ? 'true' : 'false',
      'data-id': item.id, title: newName ? 'Becomes ' + newName : '', onclick: function () { select(item.id); openDrawer(); }
    }, [
      el('span', { class: 'r-code' + (parts.quiet ? ' muted-code' : ''), text: parts.code }),
      el('span', { class: 'r-name' }, [parts.code === '✂ Split' ? el('span', { class: 'r-split', text: name }) : name]),
      knownFor(item),
      reason && name !== item.name ? el('span', { class: 'r-file r-two', title: item.relPath }, [el('span', { class: 'r-fname', text: item.name }), el('span', { class: 'r-file reason', text: reason })])
        : reason ? el('span', { class: 'r-file reason', text: reason, title: item.relPath }) : el('span', { class: 'r-file', text: item.name, title: item.relPath + (item.size ? ' · ' + fmtSize(item.size) : '') })
    ]);
    motionRow(item, row, reason);
    if (item.scan === 'reading') row.classList.add('is-scanning');
    if (item.scan === 'queued') row.classList.add('is-queued');
    if (item.scan === 'done') row.classList.add('scan-flash');
    rowCache[item.id] = { sig: sig, node: row };
    return row;
  }

  // ---------- Needs you: the one thing to settle (js/needsui.js) ----------
  var needsUi = window.ShelfNeeds({
    $: $, EASE_IN: EASE_IN, EASE_OUT: EASE_OUT, P: P, canLook: canLook, choose: choose, current: current,
    discUi: function () { return discUi; }, displayOrder: displayOrder, el: el, epCode: epCode, itemById: itemById, listFor: listFor, move: move, music: music,
    needsReview: needsReview, openDrawer: openDrawer, pad2: pad2, retryFailed: retryFailed, review: review,
    rowParts: rowParts, select: select, settings: settings, svgIcon: svgIcon, targetsOf: targetsOf, videoOf: videoOf,
    get items() { return items; }, get selectedId() { return selectedId; }, get dupeIds() { return dupeIds; },
    get scanning() { return scanning; }, get episodeUi() { return episodeUi; }, get fixUi() { return fixUi; },
    get settingsUi() { return settingsUi; }
  });

  // ---------- Details: a drawer that slides in over the files ----------
  var drawerOpen = false;
  function openDrawer() {
    if (!itemById(selectedId)) return;
    var ins = $('inspector'), was = drawerOpen && !ins.hidden;
    drawerOpen = true;
    renderInspector();
    if (!was) move(ins, [{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: EASE_OUT });
  }
  function closeDrawer() {
    if (!drawerOpen) return;
    drawerOpen = false;
    var ins = $('inspector');
    var a = move(ins, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(24px)' }], { duration: 170, easing: EASE_IN });
    if (a) a.onfinish = function () { if (!drawerOpen) ins.hidden = true; }; else ins.hidden = true;
    $('list').focus({ preventScroll: true });
  }
  on('inspClose', 'click', closeDrawer);

  // A fold in the drawer: open when it's needed, and left as you put it while you're on the same file.
  function foldFor(id, item, needed) {
    var fold = $(id), now = item.id + (needed ? '!' : '');
    if (fold.dataset.state === now) return;
    fold.dataset.state = now; fold.open = needed;
  }

  function renderInspector() {
    var item = itemById(selectedId);
    if (!item) drawerOpen = false;
    $('inspector').hidden = !item || !drawerOpen;
    if (!item || !drawerOpen) return;
    var isTrack = item.kind === 'track';
    $('inspMusic').hidden = !isTrack; $('searchFold').hidden = isTrack;
    if (isTrack) { renderTrackInspector(item); return; }
    var c = current(item);
    var title = c ? c.title : item.disc ? item.name : (item.parsed.title || item.name);

    var poster = $('inspPoster');
    poster.textContent = ''; poster.removeAttribute('style');
    if (c && c.poster && settings.posters) { var pimg = el('img', { src: c.poster, alt: 'Poster for ' + c.title, referrerpolicy: 'no-referrer' }); pimg.addEventListener('error', function () { plainPoster(poster, title); }); poster.appendChild(pimg); }
    else plainPoster(poster, title);

    $('inspTitle').textContent = title;
    var meta = [];
    if (item.kind === 'episode') {
      // The show; the episode card below says which episode(s).
      if (c) meta.push(['TV show', c.year, c.network].filter(Boolean).join(' · '));
    } else if (c && c.year) meta.push(String(c.year));
    $('inspMeta').textContent = meta.join(' · ');

    var errBox = $('inspError');
    var src1 = linkedVideo(item) || item;
    // Episode questions are explained in the episode card; don't say them twice.
    errBox.hidden = !item.error || !!src1.split || !!(src1.episode && (src1.episode.needsSplit || item.epBlock)) || item.status === 'done' || !!(item.kind === 'episode' && current(item) && episodeUi.issueFor(item));
    errBox.textContent = item.error;
    if (item.status === 'error' && !item.needsKey) {
      errBox.appendChild(document.createTextNode(' '));
      errBox.appendChild(el('button', { type: 'button', class: 'link-btn', style: 'padding:0', text: 'Try Again', onclick: retryFailed }));
    }
    if (item.needsKey) {
      errBox.appendChild(document.createTextNode(' '));
      errBox.appendChild(el('button', { type: 'button', class: 'link-btn', style: 'padding:0', text: 'Add a Key…', onclick: function () { settingsUi.openSettings('keys', 'keyInput'); } }));
    }

    var note = $('inspNote');
    note.hidden = !item.epNote || item.epNote === item.error;
    note.textContent = item.epNote || '';

    // What Shelf thinks this file is, how it knows, and ways to check or change it.
    var epWrap = $('inspEpWrap');
    var showEp = item.kind === 'episode' && !!current(item);
    epWrap.hidden = !showEp;
    var src0 = linkedVideo(item) || item;
    if (showEp) {
      var list0 = $('inspEpList'); list0.textContent = '';
      var rowsEp = episodeUi.episodeRows(src0, item);
      var how = src0.split ? 'split' : src0.episode ? src0.episode.how : '';
      var sure = !item.epBlock && (item.status === 'matched' || item.confirmed);
      var many = rowsEp.length > 1 || !!src0.split;
      document.querySelectorAll('#epCount button').forEach(function (b) { b.setAttribute('aria-pressed', (b.dataset.count === 'more') === many ? 'true' : 'false'); b.disabled = item.status === 'done'; });
      $('epAdd').hidden = !many || !!src0.split || item.status === 'done';
      rowsEp.forEach(function (e, i) {
        var thumb = null;
        if (e.card != null && src0.fullPath) {
          thumb = el('button', { type: 'button', class: 'ep-thumb', title: 'The title card Shelf read (' + fmtClock(e.card) + '). Click to inspect it.', onclick: function () { fixUi.openEditor(item); } });
          episodeUi.cardFrame(src0, e.card, 240).then(function (url) { if (url) thumb.appendChild(el('img', { src: url, alt: 'Title card' })); });
        }
        var row = el('div', { class: 'ep-card-row' + (thumb ? ' has-thumb' : ''), 'data-part': src0.split || rowsEp.length > 1 ? i % 2 : '' }, [
          thumb,
          el('span', { class: 'ep-card-txt' }, [
            el('span', { class: 'ep-card-code', text: 'S' + pad2(e.season) + 'E' + pad2(e.number) }),
            el('span', { class: 'ep-card-name', text: e.name || '(no title listed)', title: e.name || '' })
          ]),
          src0.split ? null : el('button', { type: 'button', class: 'ep-change', 'data-opens-browser': '1', id: i === 0 ? 'changeEp' : null, text: 'Change…', title: 'Pick a different episode from the show’s list', onclick: function (ev) { fixUi.changeEntry(src0, i, ev.currentTarget); } }),
          !src0.split && rowsEp.length > 1 ? el('button', { type: 'button', class: 'ep-remove', 'aria-label': 'Remove ' + (e.name || 'this episode'), title: 'Not in this file: remove it', text: '✕', onclick: function () { fixUi.removeEntry(src0, i); } }) : null
        ]);
        list0.appendChild(row);
      });
      $('inspEpLabel').textContent = src0.split ? 'Will be split into ' + rowsEp.length + ' files' : rowsEp.length > 1 ? 'Episodes in this file' : 'Episode';
      var why = {
        split: '✂ You chose to split it. Each part gets its own name.',
        manual: '✓ You chose this.',
        card: '✓ Read from the title cards in the video.',
        heard: '✓ Recognised from what’s said at the start of the video.',
        title: '✓ Matched by the episode title in the file name.',
        date: '✓ Matched by the air date in the file name.',
        halfhour: 'From the half-hour number in the file name' + (src0.minutes ? ' and the video’s length.' : '.'),
        number: 'From the episode number in the file name.'
      }[how] || 'From the file name.';
      var iss = episodeUi.issueFor(item);
      var scanMissed = cardScanMissed(src0);
      fixUi.paintQuickPicks(item, src0, rowsEp);
      $('inspEpWhy').textContent = scanMissed
        ? (how === 'title' ? why + ' Read Title Cards couldn’t find a readable title card or match dialogue here.'
          : how === 'half' ? 'No title card in this video. The file next to it has it, and only part of the episode: this is most likely the other half.'
          : how === 'length' ? 'Read Title Cards couldn’t identify a title card or dialogue here — suggested by the video’s length. Try Deep Scan or Inspect… to check.'
          : 'Read Title Cards couldn’t identify a title card or dialogue here — falling back to the file name. Try Deep Scan or Inspect… to check the video.')
        : why + (iss || sure || how === 'split' || how === 'manual' || how === 'card' || how === 'heard' ? '' : src0.segmented ? ' To be sure, use Read Title Cards or Deep Scan.' : ' Not sure? Inspect… shows you the video.');
      $('inspEpWhy').className = 'ep-why' + (!scanMissed && /^✓|^✂/.test(why) ? ' is-sure' : '');
      var badge = $('inspEpBadge');
      badge.textContent = iss ? 'Needs a look' : src0.split ? 'Split' : scanMissed && how !== 'title' && how !== 'half' ? 'No card found' : /^✓/.test(why) ? 'Sure' : 'Probably';
      badge.className = 'ep-badge ' + (iss || (scanMissed && how !== 'title') ? 'warn' : /^✓|^✂/.test(why) ? 'ok' : 'maybe');
      foldFor('epFix', item, !/^✓|^✂/.test(why) || !!iss || scanMissed);
      $('checkEps').hidden = !canLook(src0) || !src0.parsed.isVideo;
      $('checkEps').textContent = src0.split ? 'Edit Split…' : 'Inspect…';
      $('checkEps').disabled = scanning;
      $('clearSplit').hidden = !src0.split;
      var canSplit = fixUi.splittable(item);
      $('splitRow').hidden = !canSplit;
      if (canSplit) { $('splitNow').textContent = 'Split into ' + rowsEp.length + ' Files'; $('splitNow').disabled = scanning; }
      // Deep Scan: always there for a TV video (you decide when it's worth it).
      $('deepScan').hidden = !episodeUi.canDeep(item);
      $('deepScan').disabled = scanning || item.status === 'done';
    }
    // The problem card.
    var iss1 = showEp ? episodeUi.issueFor(item) : discUi.issue(item), issBox = $('inspIssue');
    if (dupeIds[item.id]) {
      var twin = items.filter(function (o) { return o !== item && dupeIds[o.id] && targetsOf(o).some(function (k) { return targetsOf(item).indexOf(k) >= 0; }); })[0];
      iss1 = { kind: 'same', title: 'Two files would get this name',
        text: (twin ? '“' + twin.name + '” would be named the same. ' : '') + 'Pick a different match for one of them, or take one off the list. Nothing is renamed until it’s settled.',
        actions: [{ label: 'Take This One Off the List', run: function () { $('removeBtn').click(); } }].concat(twin ? [{ label: 'Show the Other One', link: true, run: function () { select(twin.id); } }] : []) };
    }
    issBox.hidden = !iss1;
    if (iss1) {
      issBox.className = 'insp-issue ' + iss1.kind;
      $('issueTitle').textContent = iss1.title;
      $('issueText').textContent = iss1.text;
      var acts = $('issueActions'); acts.textContent = '';
      iss1.actions.forEach(function (a, k) { acts.appendChild(el('button', { type: 'button', class: a.link ? 'link-btn' : 'pill small-pill' + (k === 0 ? ' pill-primary' : ''), text: a.label, title: a.title || '', onclick: a.run })); });
    }

    var facts = $('inspFacts');
    facts.textContent = '';
    function fact(k, v) { facts.appendChild(el('div', { class: 'fact' }, [el('span', { text: k }), typeof v === 'string' ? el('span', { text: v }) : v])); }
    fact('Type', item.parsed.isSubtitle ? 'Subtitle' : item.kind === 'episode' ? 'TV Episode' : item.extraOf ? 'Trailers' : 'Movie');
    if (c) {
      var link = c.url ? el('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', text: c.source }) : el('span', { text: c.source });
      fact('Source', el('span', {}, [link]));
      var col = c.score >= 78 ? 'var(--green)' : 'var(--orange)';
      fact('Confidence', el('span', {}, [el('span', { class: 'bar' }, [el('i', { style: 'width:' + c.score + '%;background:' + col })]), c.score + '%']));
    }
    var src = linkedVideo(item) || item;
    if (src.minutes) fact('Length', Math.round(src.minutes) + ' min');
    if (src.plexSays) fact('In Plex', 'Shown as ' + episodeUi.plexSaysCode(src) + (src.plexSays.title ? ' “' + src.plexSays.title + '”' : '') + (src.plexFixed ? ' (order changed)' : ''));
    if (src.cards) {
      var ep1 = src.episode;
      var readNames = ep1 && ep1.how === 'card' ? (ep1.entries && ep1.entries.length ? ep1.entries.filter(function (e) { return e.card != null; }).map(function (e) { return e.name; }).join(', ') || ep1.name : ep1.name) : '';
      var heardOnes = src.cards.filter(function (c) { return c.heard; });
      if (!heardOnes.length || readNames) fact('Title cards', readNames ? 'Read: ' + readNames : 'None identified (tried visual scan & audio)');
      heardOnes.forEach(function (c) { fact('Heard at ' + fmtClock(c.t), '“' + c.heard.quote + '”'); });
    }
    var ql = P.qualityLabel(linkedVideo(item) ? linkedVideo(item).parsed : item.parsed);
    if (ql) fact('Quality', ql);
    if (item.sent) fact('Shared with ' + item.sent.to, '“' + item.sent.text + '”');
    if (linkedVideo(item)) fact('Match', 'Follows its video');
    fact('Original', el('span', { style: 'font-family:var(--mono);font-size:11px;overflow-wrap:anywhere', text: item.relPath }));

    var candWrap = $('inspCandWrap'), cands = $('inspCands');
    cands.textContent = '';
    candWrap.hidden = item.candidates.length < 2;
    // (These are shows or movies Shelf found for the name, not episodes.)
    $('inspCandLabel').textContent = item.kind === 'movie' ? 'Which movie is this?' : item.kind === 'track' ? 'Which album is this?' : 'Which show is this?';
    // When the chosen one is clearly right (well ahead of the rest), the others wait behind "Not this show?" instead
    // of filling half the panel; when it's close, or you've opened them, they're all shown.
    var chosen = item.candidates[item.choice], others = item.candidates.filter(function (o, i) { return i !== item.choice; });
    var clear = chosen && (chosen.score || 0) >= 85 && others.every(function (o) { return (o.score || 0) <= (chosen.score || 0) - 20; });
    var folded = clear && !item.showAllCands && others.length > 0;
    item.candidates.forEach(function (cd, idx) {
      var on = idx === item.choice;
      if (folded && !on) return;
      cands.appendChild(el('button', {
        type: 'button', class: 'cand' + (on ? ' is-on' : ''), role: 'radio', 'aria-checked': on ? 'true' : 'false',
        onclick: function () { choose(item, idx); }
      }, [
        el('span', { class: 'radio', 'aria-hidden': 'true' }),
        posterNode('cand-thumb', cd.poster, cd.title),
        el('span', { class: 'cand-text' }, [
          el('b', { text: cd.title + (cd.year ? ' (' + cd.year + ')' : '') }),
          el('span', { text: [cd.network, cd.country === 'GB' ? 'UK' : cd.country, cd.score + '% match'].filter(Boolean).join(' · ') })
        ])
      ]));
    });
    if (folded) cands.appendChild(el('button', { type: 'button', class: 'cand-more', text: 'Not this ' + (item.kind === 'movie' ? 'movie' : 'show') + '? ' + others.length + (others.length === 1 ? ' other…' : ' others…'),
      title: 'Show the other ' + (item.kind === 'movie' ? 'movies' : 'shows') + ' Shelf found for this name', onclick: function () { item.showAllCands = true; renderInspector(); } }));

    var plex = plexFor(item);
    var crumbs = $('inspCrumbs');
    crumbs.textContent = '';
    if (plex) {
      plex.folder.forEach(function (f, i) {
        if (i) crumbs.appendChild(el('span', { class: 'chev', text: '›' }));
        crumbs.appendChild(el('span', { class: 'folder', text: f }));
      });
    }
    $('inspFile').textContent = splitOf(item) ? pieceNames(item).map(function (x) { return x.file; }).join('\n') : plex ? plex.file : 'Pick a match to see the new name.';
    // Its loud start (a channel's logo), and what Rename Now does about it.
    var qv = linkedVideo(item) || item, lq = qv.loudStart;
    $('inspQuiet').hidden = !lq || item.status === 'done' || !!qv.remote;
    if (lq) $('inspQuiet').textContent = quietFor(qv)
      ? '🔉 The loud start (' + fmtClock(lq.start) + '–' + fmtClock(lq.end) + ') will be turned down ' + Math.abs(lq.gain) + ' dB to match the show.'
      : '🔊 Loud start at ' + fmtClock(lq.start) + '–' + fmtClock(lq.end) + ' (' + Math.round(lq.loud - lq.body) + ' dB louder than the show). ' + (settings.mode === 'link' ? 'Not turned down with Hard Link.' : 'Turn on “Turn down the loud start” in Rename Now to fix it.');

    episodeUi.renderSound(item);

    $('searchKind').value = item.kind;
    $('searchFoldLabel').textContent = !c ? 'Search by name' : 'Wrong ' + (item.kind === 'movie' ? 'movie' : 'show') + '? Search by name';
    foldFor('searchFold', item, !c || item.status === 'review' && !showEp);
    var si = $('searchInput');
    if (document.activeElement !== si) si.value = '';
    si.placeholder = item.parsed.title ? 'e.g. ' + item.parsed.title : 'Movie or show name';
  }

  // A song (or its lyrics): the album it's on, its tags now → after, and its new name.
  function renderTrackInspector(item) {
    var s = item.parsed.isLyrics && linkedVideo(item) || item, info = music.facts(s);
    var poster = $('inspPoster');
    poster.textContent = ''; poster.removeAttribute('style');
    poster.appendChild(music.shelfCover(shelfKey(s), 'insp-cover'));
    $('inspTitle').textContent = info.title;
    $('inspMeta').textContent = info.meta;
    var errBox = $('inspError');
    errBox.hidden = !(item.status === 'error' || item.status === 'nomatch') || !item.error;
    errBox.textContent = item.error || '';
    if (item.status === 'error' && s.music && s.music.tags && s.music.tags.ok) {
      errBox.appendChild(document.createTextNode(' '));
      errBox.appendChild(el('button', { type: 'button', class: 'link-btn', style: 'padding:0', text: 'Try Again', onclick: retryFailed }));
    }
    $('inspNote').hidden = true; $('inspEpWrap').hidden = true; $('inspCandWrap').hidden = true;
    var issBox = $('inspIssue');
    issBox.hidden = !dupeIds[item.id];
    if (dupeIds[item.id]) {
      issBox.className = 'insp-issue same';
      $('issueTitle').textContent = 'Two files would get this name';
      $('issueText').textContent = 'Another song would be named the same (the same track twice, maybe in two formats). Take one off the list, or pick another edition for the album.';
      $('issueActions').replaceChildren(el('button', { type: 'button', class: 'pill small-pill pill-primary', text: 'Take This One Off the List', onclick: function () { $('removeBtn').click(); } }));
    }
    music.inspector(item, $('inspMusic'));
    var facts = $('inspFacts');
    facts.textContent = '';
    info.facts.forEach(function (f) { facts.appendChild(el('div', { class: 'fact' }, [el('span', { text: f[0] }), typeof f[1] === 'string' ? el('span', { text: f[1] }) : f[1]])); });
    facts.appendChild(el('div', { class: 'fact' }, [el('span', { text: 'Original' }), el('span', { style: 'font-family:var(--mono);font-size:11px;overflow-wrap:anywhere', text: item.relPath })]));
    var plex = plexFor(item), crumbs = $('inspCrumbs');
    crumbs.textContent = '';
    if (plex) plex.folder.forEach(function (f, i) { if (i) crumbs.appendChild(el('span', { class: 'chev', text: '›' })); crumbs.appendChild(el('span', { class: 'folder', text: f })); });
    $('inspFile').textContent = plex ? plex.file : item.status === 'matching' ? 'Looking it up…' : 'Pick an edition of the album to see the new name.';
  }

  var renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    // At most ~8 redraws a second while lots of lookups finish at once (fewer for very long lists, where
    // each redraw costs more and nobody reads a list that fast).
    setTimeout(function () { renderQueued = false; render(); }, items.length > 600 ? 350 : 120);
  }

  var lastReady = -1;
  function render() {
    refreshDupes();
    episodeUi.wantSound(items);
    var has = items.length > 0;
    $('dropZone').hidden = has;
    $('listWrap').hidden = !has;
    $('filterSeg').hidden = !has;
    $('findBox').hidden = !has;
    $('addBtn').hidden = !has;
    $('clearBtn').hidden = !has;
    // With an empty list the bar stays only to offer Undo (after a change on your server, say).
    $('actionbar').hidden = !has && $('undoBar').hidden;
    $('actionbar').classList.toggle('only-undo', !has);
    var ready = items.filter(isReady).length;
    var review = items.filter(needsReview).length;
    var rb = $('renameBtn');
    rb.disabled = ready === 0;
    rb.textContent = ready ? 'Rename ' + ready.toLocaleString() : 'Rename';
    rb.title = ready ? 'Rename ' + ready + (ready === 1 ? ' file' : ' files') + ' (Ctrl+Enter)' : 'Nothing is ready to rename yet';
    if (ready !== lastReady && lastReady >= 0 && ready) hop(rb);
    lastReady = ready;
    // Reading title cards: in the top bar whenever there are TV videos (not only when Shelf thinks it's needed).
    var tvVids = tvVideos(), discs = discUi.toRead();
    $('autoMode').hidden = !tvVids.length && !discs.length;
    $('autoMode').disabled = scanning;
    $('autoMode').querySelector('.lbl').textContent = scanning ? 'Reading…' : 'Read Title Cards';
    $('autoMode').title = scanning ? 'Shelf is reading title cards right now' : !tvVids.length ? 'Read the title on the screen of ' + discs.length + (discs.length === 1 ? ' video' : ' videos') + ' named by a disc, and look it up. Shelf asks first.' : 'Look at the title card inside each of your ' + tvVids.length + ' TV video' + (tvVids.length === 1 ? '' : 's') + ' to see which episodes it really holds. Shelf asks first.';
    $('retryBtn').hidden = !items.some(function (i) { return i.status === 'error' && !i.needsKey && (i.kind !== 'track' || music.readable(i)); });
    $('allCount').textContent = items.length.toLocaleString();
    $('reviewCount').textContent = review.toLocaleString();
    $('reviewCount').classList.toggle('attn', review > 0);
    var looking = items.filter(function (i) { return i.status === 'matching' || i.status === 'pending'; }).length;
    var done = items.filter(function (i) { return i.status !== 'skipped'; }).length - looking;
    var total = items.filter(function (i) { return i.status !== 'skipped'; }).length;
    lookups = looking ? 'Looking up ' + done + ' of ' + total + '…' : ''; syncActivity();
    var stx = $('statusText'); stx.textContent = '';
    if (has) {
      stx.appendChild(el('b', { text: ready.toLocaleString() }));
      stx.appendChild(document.createTextNode(' ready'));
      if (review) { stx.appendChild(document.createTextNode(' · ')); stx.appendChild(el('button', { type: 'button', class: 'attn', title: 'Go to the next one (N)', onclick: nextToCheck, text: review.toLocaleString() + (review === 1 ? ' needs you' : ' need you') })); }
    }
    document.querySelectorAll('#filterSeg button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.filter === filter ? 'true' : 'false'); });
    paintDest();

    if (has) { strip.render(); renderList(); needsUi.renderNeeds(); renderInspector(); }
    else { drawerOpen = false; $('inspector').hidden = true; $('shows').hidden = true; $('needs').hidden = true; strip.picked = 'all'; strip.render(); }
    if (window.ShelfSend) window.ShelfSend.paint();
  }

  // Where renamed files go, along the bottom: "Move into D:\Plex". Click it to change.
  var libPath;
  function paintDest() {
    if (libPath === undefined) { libPath = null; native.getLibrary().then(function (l) { libPath = l || ''; paintDest(); }, function () { libPath = ''; }); }
    var onServer = items.length > 0 && items.every(function (i) { return i.remote; });
    var verb = { move: 'Move into', copy: 'Copy into', link: 'Hard link into' }[settings.mode] || 'Move into';
    var span = $('destText');
    span.textContent = '';
    if (onServer) span.textContent = 'Renamed where they are, on your Plex server';
    else if (libPath) { span.appendChild(document.createTextNode(verb + ' ')); span.appendChild(el('b', { text: libPath })); }
    else span.textContent = 'Choose your Plex library folder…';
    $('destBtn').classList.toggle('need', !onServer && !libPath);
  }
  on('destBtn', 'click', function () { renameUi.openSheet('rename'); });

  var rowCache = {};
  function select(id) {
    // Just move the highlight, and refresh the question and the drawer; the list itself doesn't change.
    var old = document.querySelector('.row-item.is-selected');
    if (old) { old.classList.remove('is-selected'); old.setAttribute('aria-selected', 'false'); }
    var changed = selectedId !== id;
    selectedId = id;
    var now = document.querySelector('.row-item[data-id="' + id + '"]');
    if (now) { now.classList.add('is-selected'); now.setAttribute('aria-selected', 'true'); }
    if (changed && drawerOpen) {
      var ins = $('inspector'); ins.classList.remove('is-swapping'); void ins.offsetWidth; ins.classList.add('is-swapping');
    }
    renderInspector();
    needsUi.renderNeeds();
    if (now && now.scrollIntoView) now.scrollIntoView({ block: 'nearest' });
  }

  // ---------- Files in ----------
  // The drop itself is read by the app bridge (see preload.js); here we only stop the browser
  // from opening the file, and show what happened.
  function handleDrop(e) {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
  }
  native.onDropFiles(function (r) {
    if (r.state === 'start') { toast('Adding ' + (r.count === 1 ? 'what you dropped' : r.count + ' items') + '…'); return; }
    if (r.state === 'error') { toast('Couldn’t add those: ' + r.message); return; }
    var list = Array.isArray(r.list) ? r.list : [];
    if (!list.length) { toast(r.found ? 'No videos or subtitles in what you dropped.' : 'Couldn’t read where those files are. Try Choose Files… instead.'); return; }
    addFiles(list);
  });

  // ---------- Rename Now: what it will do, and its choices (js/renameui.js) ----------
  var renameUi = window.ShelfRename({
    $: $, fmtSize: fmtSize, isReady: isReady, linkedVideo: linkedVideo, music: music, native: native,
    needsReview: needsReview, refreshDupes: refreshDupes, save: save, settings: settings, splitOf: splitOf,
    syncGpu: syncGpu, syncOrderHelp: syncOrderHelp, get items() { return items; }, get episodeUi() { return episodeUi; },
    get settingsUi() { return settingsUi; }
  });

  // ---------- Events ----------
  function on(id, ev, fn) { $(id).addEventListener(ev, fn); }

  // The system's own file pickers hand Shelf the real file locations.
  function pickFiles() { native.pickFiles().then(addFiles); }
  function pickFolder() { native.pickFolder().then(addFiles); }
  on('chooseFiles', 'click', pickFiles);
  on('chooseFolder', 'click', pickFolder);
  {
    on('pickLib', 'click', function () {
      native.pickLibrary().then(function (lib) { if (lib) { $('libPath').textContent = lib; $('libPath').classList.remove('is-empty'); $('openLib').hidden = false; $('renameNow').disabled = !renameUi.readyItems().length; libPath = lib; paintDest(); } });
    });
    // (Videos just read may still be having their loudness measured: a second or two.)
    on('renameNow', 'click', function () {
      var b = $('renameNow');
      b.disabled = true;
      (native.loudDone ? native.loudDone() : Promise.resolve()).then(function () { b.disabled = false; renameNow(); });
    });
    function renameNow() {
      var ready = renameUi.readyItems();
      var real = ready.filter(function (i) { return i.fullPath && !i.remote; });
      var onServer = ready.filter(function (i) { return i.remote; });
      if (!real.length && !onServer.length) { toast('Sample files are just examples. Choose your own files to rename them.'); return; }
      if (onServer.length) {
        var sbtn = $('renameNow');
        sbtn.disabled = true; sbtn.textContent = 'Renaming on your server…';
        renameOnServer(onServer).then(function () {
          if (real.length) return;
          $('renameSheet').close(); sbtn.disabled = false; renameUi.prepareRename();
        });
        if (!real.length) return;
      }
      var byPath = {};
      var ops = real.map(function (i) {
        byPath[i.fullPath] = i;
        if (splitOf(i)) {
          var names = pieceNames(i);
          var sop = { source: i.fullPath, split: splitOf(i).pieces.map(function (pc, k) { return { start: pc.start, end: pc.end, folder: names[k].folder, file: names[k].file }; }) };
          if (quietFor(i)) sop.quiet = quietFor(i); // its loud start turned down (in the first piece)
          return sop;
        }
        var p = plexFor(i), op = { source: i.fullPath, folder: p.folder, file: p.file };
        if (i.kind === 'track') { var mx = music.renameExtra(i); if (mx) op.music = mx; } // its new tags and cover
        if (quietFor(i)) op.quiet = quietFor(i); // its loud start turned down
        if (episodeUi.soundFor(i)) op.tracks = episodeUi.soundFor(i); // its sound tracks changed
        if (renameUi.smallerFor(i)) { // made smaller: an .mp4 stays .mp4, anything else becomes .mkv
          op.smaller = renameUi.smallerFor(i);
          var ext = op.smaller.container || (/\.mp4$/i.test(i.fullPath) ? 'mp4' : 'mkv');
          op.file = op.file.replace(/\.[^.]+$/, '.' + ext);
        }
        return op;
      });
      var btn = $('renameNow');
      btn.disabled = true;
      var stop = native.onProgress(function (p) {
        btn.textContent = p.smaller != null ? 'Making ' + (p.done + 1) + ' of ' + p.total + ' smaller: ' + Math.round(p.smaller * 100) + '%…'
          : p.copying != null ? 'Copying ' + (p.done + 1) + ' of ' + p.total + ': ' + Math.round(p.copying * 100) + '%…' : 'Renaming ' + p.done + ' of ' + p.total + '…';
      });
      var sendAfter = !$('renameSendRow').hidden && $('renameSend').checked && window.ShelfSend && window.ShelfSend.ready();
      native.rename(ops, settings.mode).then(function (results) {
        var ok = 0, skipped = 0, failed = 0, newPaths = [];
        results.forEach(function (r) {
          var item = byPath[r.source];
          if (!item) return;
          if (r.ok && r.to) item.batch = r.batch || null; // which Rename Now this was, for Undo
          if (r.ok && r.split) { ok++; item._justDone = true; item.status = 'done'; item.error = (r.subtitle ? 'Subtitles split into ' + r.pieces.length + ' file' + (r.pieces.length === 1 ? '' : 's') + ' to match the video.' : 'Split into ' + r.pieces.length + ' files.') + (r.quieted ? ' Its loud start was turned down ' + Math.abs(r.quieted) + ' dB.' : '') + ' Your original was kept where it was.'; item.newPath = r.to; item.sendPaths = r.pieces.slice(); item.sendState = ''; newPaths = newPaths.concat(r.pieces); }
          else if (r.ok && r.to) { ok++; item._justDone = true; item.status = 'done'; item.error = r.note || ((r.smaller || r.notSmaller) ? renameUi.smallerWords(item, r) : r.quieted || r.retracked ? [r.quieted ? 'Its loud start was turned down ' + Math.abs(r.quieted) + ' dB.' : '', r.retracked ? episodeUi.soundWords(item, episodeUi.soundFor(item)) + '.' : '', r.trashed ? 'The original is in the Recycle Bin.' : ''].filter(Boolean).join(' ') : r.converted ? 'Made smaller (' + (r.converted === 'opus' ? 'Opus' : 'Ogg Vorbis') + ').' + (r.trashed ? ' The original is in the Recycle Bin.' : '') : ''); item.trashedOriginal = !!r.trashed; item.origPath = item.fullPath; if (settings.mode === 'move') item.fullPath = r.to; item.newPath = r.to; item.sendPaths = [r.to]; item.sendState = ''; newPaths.push(r.to); }
          else if (r.ok || r.skipped) { skipped++; item.error = r.skipped || ''; }
          else { failed++; item.error = 'Couldn’t rename: ' + r.error; }
        });
        $('renameSheet').close();
        $('undoBar').hidden = !ok;
        if (ok) { lastOnServer = false; undo.pushStep({ kind: 'rename' }); }
        render();
        toast('Renamed ' + ok + ' file' + (ok === 1 ? '' : 's') + (skipped ? ', skipped ' + skipped : '') + (failed ? ', ' + failed + ' failed (see details)' : '') + '.' + (sendAfter && newPaths.length ? ' Sending to Plex…' : ''));
        if (sendAfter && newPaths.length) window.ShelfSend.afterRename(newPaths);
      }).catch(function (err) {
        toast(plainError(err, 'Renaming failed.'));
      }).then(function () { stop(); btn.disabled = false; renameUi.prepareRename(); });
    }
    // Files on your Plex server: renamed there in one go, then Plex rescans.
    function renameOnServer(list) {
      var byRemote = {};
      var ofSplit = function (i) { var lv = i.parsed.isSubtitle && linkedVideo(i); return !!(lv && lv.split); };
      var subsLeft = list.filter(ofSplit).length; // subtitles of a video split on the server stay as they are
      list = list.filter(function (i) { return !ofSplit(i); });
      var ops = list.map(function (i) {
        byRemote[i.remote] = i;
        if (splitOf(i)) {
          var names = pieceNames(i);
          return { remote: i.remote, split: splitOf(i).pieces.map(function (pc, k) { return { start: pc.start, end: pc.end, folder: names[k].folder, file: names[k].file }; }) };
        }
        var p = plexFor(i); return { remote: i.remote, folder: p.folder, file: p.file };
      });
      return native.plexLibraryFix(ops).then(function (res) {
        var ok = 0, skipped = 0, failed = 0;
        res.results.forEach(function (r) {
          var item = byRemote[r.remote];
          if (!item) return;
          if (r.ok && r.split) { ok++; item._justDone = true; item.status = 'done'; item.origRemote = item.remote; item.remote = r.to; item.newPath = r.to; item.error = 'Split into ' + r.pieces.length + ' files on your server. The original is kept there as “' + r.kept.split('/').pop() + '” (Plex ignores it), and Undo puts it back.'; }
          else if (r.ok && r.to) { ok++; item._justDone = true; item.status = 'done'; item.error = ''; item.origRemote = item.remote; item.remote = r.to; item.newPath = r.to; }
          else if (r.ok || r.skipped) { skipped++; item.error = r.skipped || ''; }
          else { failed++; item.error = 'Couldn’t rename on the server: ' + r.error; }
        });
        lastOnServer = ok > 0;
        $('undoBar').hidden = !ok;
        if (ok) undo.pushStep({ kind: 'rename' });
        render();
        toast('Renamed ' + ok + ' file' + (ok === 1 ? '' : 's') + ' on your Plex server' + (skipped ? ', skipped ' + skipped : '') + (failed ? ', ' + failed + ' failed (see details)' : '') + '.' + (subsLeft ? ' Left ' + subsLeft + ' subtitle file' + (subsLeft === 1 ? '' : 's') + ' of split videos as they were.' : '') + (res.rescanned ? ' Plex is rescanning.' : ''));
      }, function (err) { toast(plainError(err, 'Renaming on the server failed.')); });
    }
    var lastOnServer = false;
    function undoLast() {
      if (lastOnServer || !native.canUndo) return undoServer();
      native.canUndo().then(function (yes) { if (yes) undoLocal(); else undoServer(); });
    }
    function undoServer() {
      native.plexLibraryUndo().then(function (r) {
        $('undoBar').hidden = true; lastOnServer = false;
        if (r.nothing) { toast('Nothing to undo.'); return; }
        items.forEach(function (i) { if (i.status === 'done' && i.origRemote) { i.status = 'matched'; i.remote = i.origRemote; i.origRemote = null; i.newPath = null; } });
        $('renameSheet').close();
        toast('Put back ' + r.undone + ' file' + (r.undone === 1 ? '' : 's') + ' on your server' + (r.kept ? '. Left ' + r.kept + ' alone that had changed since.' : '.'));
        render();
      }, function (err) { toast(plainError(err, 'Undo failed.')); });
    }
    function undoLocal() {
      native.undo().then(function (r) {
        $('undoBar').hidden = !r.more; // earlier renames can be put back too, one at a time
        if (r.nothing) { toast('Nothing to undo.'); return; }
        items.forEach(function (i) {
          if (i.status === 'done' && !i.origRemote && (!r.batch || i.batch === r.batch) && i.trashedOriginal) { i.status = 'skipped'; i.error = 'The smaller copy was removed. The original is in the Recycle Bin: put it back from there.'; i.trashedOriginal = false; return; }
          if (i.status === 'done' && !i.origRemote && (!r.batch || i.batch === r.batch)) { i.status = 'matched'; i.fullPath = i.origPath || i.fullPath; i.newPath = null; if (window.ShelfSend) window.ShelfSend.forgetPaths(i.sendPaths); i.sendPaths = null; i.sendState = ''; }
        });
        $('renameSheet').close();
        toast('Put back ' + r.undone + ' file' + (r.undone === 1 ? '' : 's') + (r.kept ? '. Left ' + r.kept + ' alone that had changed since.' : '.') + (r.inTrash ? ' ' + r.inTrash + ' original song' + (r.inTrash === 1 ? ' is' : 's are') + ' in the Recycle Bin: put ' + (r.inTrash === 1 ? 'it' : 'them') + ' back from there.' : ''));
        render();
      });
    }
    on('undoNow', 'click', undoLast);
    on('undoBar', 'click', undoLast);
    renameUi.canUndoAny().then(function (yes) { $('undoBar').hidden = !yes; });
    // Closed in the middle of a rename last time (a crash, a power cut): say where that left things.
    if (native.recovered) native.recovered().then(function (r) {
      if (!r.done && !r.left) return;
      var many = function (n) { return n + ' file' + (n === 1 ? '' : 's'); };
      toast('Shelf was closed in the middle of a rename. ' + (r.done ? many(r.done) + (r.done === 1 ? ' was' : ' were') + ' done, and Undo Rename can put ' + (r.done === 1 ? 'it' : 'them') + ' back. ' : '') +
        (r.left ? many(r.left) + (r.left === 1 ? ' is' : ' are') + ' still where ' + (r.left === 1 ? 'it was: add it' : 'they were: add them') + ' again to finish.' : ''), 12000);
    }, function () { /* only a note */ });
    on('openLib', 'click', function () { native.showLibrary(); });
  }

  on('sampleBtn', 'click', function () {
    addFiles(SAMPLES.map(function (n) { return { name: n, relPath: n, size: 0 }; }));
    if (!settings.tmdbKey) toast('Movies need a free TMDB key — add it in Settings. TV works right away.');
  });
  on('addBtn', 'click', pickFiles);
  on('retryBtn', 'click', retryFailed);
  // Title-card pictures from your videos are kept only while the video is in the list.
  function dropFrames(list) {
    list.forEach(function (v) {
      Object.keys(v._frames || {}).forEach(function (k) { v._frames[k].then(function (url) { if (url) URL.revokeObjectURL(url); }); });
      v._frames = null;
    });
  }
  on('clearBtn', 'click', function () { dropFrames(items); items = []; undo.steps = []; music.clear(); showChoices = {}; selectedId = null; filter = 'all'; findText = ''; $('findInput').value = ''; drawerOpen = false; render(); });
  on('renameBtn', 'click', function () { renameUi.openSheet('rename'); });
  // ---------- Undo, Ctrl+Z (js/undoui.js) ----------
  var undo = window.ShelfUndo({
    $: $, closeDrawer: closeDrawer, current: current, displayOrder: displayOrder, dropFrames: dropFrames,
    entrance: entrance, music: music, on: on, openSheet: renameUi.openSheet, render: render, resolveShow: resolveShow,
    select: select, showIdKey: showIdKey, toast: toast, work: work, workErr: workErr, get items() { return items; },
    get selectedId() { return selectedId; }, set selectedId(v) { selectedId = v; },
    get filter() { return filter; }, set filter(v) { filter = v; },
    get showChoices() { return showChoices; }, set showChoices(v) { showChoices = v; },
    get findText() { return findText; }, set findText(v) { findText = v; }
  });

  // ---------- The Tools menu, and the ⚙ menu (settings, updates, privacy, about) ----------
  function makeMenu(menu, btn) {
    function menuItems() { return [].slice.call(menu.querySelectorAll('button')).filter(function (b) { return !b.hidden && !b.disabled; }); }
    function open() {
      var r = btn.getBoundingClientRect();
      menu.style.top = Math.round(r.bottom + 6) + 'px';
      menu.style.right = Math.max(8, Math.round(innerWidth - r.right)) + 'px';
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      move(menu, [{ opacity: 0, transform: 'translateY(-6px) scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: EASE_OUT });
      if (menuItems()[0]) menuItems()[0].focus();
    }
    function close(back) {
      if (menu.hidden) return;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (back) btn.focus();
    }
    btn.addEventListener('click', function () { if (menu.hidden) open(); else close(); });
    menu.addEventListener('click', function (e) { if (e.target.closest('button')) close(); });
    menu.addEventListener('keydown', function (e) {
      var its = menuItems(), at = its.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); its[(at + (e.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); its[e.key === 'Home' ? 0 : its.length - 1].focus(); }
      else if (e.key === 'Tab') close();
    });
    document.addEventListener('mousedown', function (e) { if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) close(); });
    window.addEventListener('resize', function () { close(); });
    window.addEventListener('blur', function () { close(); });
    return { isOpen: function () { return !menu.hidden; }, close: close };
  }
  var menuBtn = $('menuBtn'), menus = [makeMenu($('mainMenu'), menuBtn), makeMenu($('toolsMenu'), $('toolsBtn'))];
  document.querySelectorAll('#modeSeg button').forEach(function (b) {
    b.addEventListener('click', function () { settings.mode = b.dataset.mode; save('mode', settings.mode); if ($('renameSheet').open) renameUi.prepareRename(); else renameUi.syncMode(); });
  });
  on('searchForm', 'submit', function (e) {
    e.preventDefault();
    var item = itemById(selectedId);
    var q = $('searchInput').value.trim();
    if (!item || !q) return;
    undo.remember('your search for “' + item.name + '”');
    item.kind = $('searchKind').value;
    item.needsKey = false;
    if (item.linkTo) { item.linkTo = null; item.unlinked = true; }
    matchItem(item, q);
  });

  on('keyInput', 'change', function (e) {
    saveKey(e.target.value.trim()); render();
  });
  on('testKey', 'click', function () {
    var key = $('keyInput').value.trim();
    var status = $('keyStatus');
    if (!key) { status.textContent = 'Paste your key first.'; return; }
    status.textContent = 'Checking…';
    S.testTmdbKey(key).then(function () {
      status.textContent = 'It works! Movies will now be matched.';
      saveKey(key); render();
    }).catch(function () { status.textContent = 'TMDB didn\'t accept that key. Copy it again from themoviedb.org → Settings → API.'; });
  });
  on('optPosters', 'change', function (e) { settings.posters = e.target.checked; save('posters', settings.posters); render(); });
  // Graphics card for reading title cards (kept by the app itself, not in this window).
  var GPU_NAME = { cuda: 'NVIDIA (CUDA)', d3d11va: 'your graphics card (Direct3D 11)' };
  function syncGpu(m) {
    if (!native || !native.gpuDecode) { $('optGpu').closest('.group').hidden = true; return; }
    native.gpuDecode(m).then(function (s) {
      $('optGpu').value = s.mode;
      var help = 'Most TV files (H.264, up to 1080p) read faster on the processor. HEVC and 4K read up to twice as fast on the graphics card.';
      if (!s.available.length) help = s.broken.length ? 'Your graphics card didn’t work for this, so the processor does it all.' : 'No graphics card Shelf can use was found, so the processor does it all.';
      else if (s.mode !== 'off') help += ' Using ' + (GPU_NAME[s.used || s.available[0]] || s.available[0]) + '.';
      $('gpuHelp').textContent = help;
    }).catch(function () {});
  }
  on('optGpu', 'change', function (e) { syncGpu(e.target.value); });
  on('forgetKey', 'click', function () {
    saveKey(''); $('keyInput').value = ''; $('keyStatus').textContent = 'Key removed from this computer.'; render();
  });
  on('forgetLookups', 'click', function () {
    Promise.all([S.forgetRemembered(), native.musicForget()]).then(function () {
      episodeLists = {}; refreshed = {};
      toast('Forgot every remembered lookup. Shows, movies and music will be looked up afresh.');
    });
  });
  on('eraseAll', 'click', function () {
    S.forgetRemembered();
    refreshed = {};
    native.eraseAll().then(function () { if (window.ShelfSend) window.ShelfSend.refresh(); });
    dropFrames(items); items = []; selectedId = null; filter = 'all';
    settings.tmdbKey = ''; settings.movieIds = false; settings.showYear = false; settings.quality = false; settings.posters = true;
    settings.tvdbKey = ''; settings.tvdbPin = ''; settings.acoustKey = ''; settings.order = 'tmdb'; settings.showIds = true; numbering = {}; episodeLists = {}; settings.mode = 'move';
    $('privacySheet').close();
    render();
    toast('Erased. Shelf has nothing stored on this computer.');
  });
  on('optIds', 'change', function (e) { settings.movieIds = e.target.checked; save('movieIds', settings.movieIds); render(); });
  on('optShowYear', 'change', function (e) { settings.showYear = e.target.checked; save('showYear', settings.showYear); render(); });
  on('optCover', 'change', function (e) { settings.musicCover = e.target.value; save('musicCover', settings.musicCover); render(); });
  on('optMusicYear', 'change', function (e) { settings.musicYear = e.target.checked; save('musicYear', settings.musicYear); render(); });
  on('acoustInput', 'change', function (e) {
    var k = e.target.value.trim(); saveKey(k, 'acoustid');
    $('acoustStatus').textContent = k ? 'Saved. Songs Shelf can’t find by name are recognised by their sound.' : 'Key removed from this computer.';
  });
  on('forgetAcoust', 'click', function () {
    saveKey('', 'acoustid'); $('acoustInput').value = ''; $('acoustStatus').textContent = 'Key removed from this computer.';
  });
  on('optShrinkFormat', 'change', function (e) { settings.musicShrinkFormat = e.target.value === 'opus' ? 'opus' : 'vorbis'; save('musicShrinkFormat', settings.musicShrinkFormat); render(); });
  on('renameQuiet', 'change', function (e) { settings.quietStarts = e.target.checked; save('quietStarts', settings.quietStarts); renameUi.prepareRename(); });
  on('renameShrink', 'change', function (e) { settings.musicShrink = e.target.checked; save('musicShrink', settings.musicShrink); render(); renameUi.prepareRename(); });
  on('optGenres', 'change', function (e) { settings.musicGenres = e.target.checked; save('musicGenres', settings.musicGenres); render(); });
  on('optQuality', 'change', function (e) { settings.quality = e.target.checked; save('quality', settings.quality); render(); });
  on('optShowIds', 'change', function (e) { settings.showIds = e.target.checked; save('showIds', settings.showIds); render(); });
  on('optAutoSplit', 'change', function (e) { settings.autoSplit = e.target.checked; save('autoSplit', settings.autoSplit); });
  on('optSplitEvery', 'change', function (e) { settings.splitEvery = e.target.checked; save('splitEvery', settings.splitEvery); });
  on('optAudioLang', 'change', function (e) { settings.audioLang = e.target.value; save('audioLang', settings.audioLang); render(); });
  on('optAudioRule', 'change', function (e) { settings.audioRule = e.target.value; save('audioRule', settings.audioRule); render(); });
  on('renameSmaller', 'change', function (e) { settings.videoSmaller = e.target.checked; save('videoSmaller', settings.videoSmaller); renameUi.prepareRename(); });
  [['smQuality', 'smallerLevel', ['same', 'close', 'small'], 'close'], ['smCodec', 'smallerCodec', ['hevc', 'h264', 'av1'], 'hevc'],
    ['smHeight', 'smallerHeight', ['0', '2160', '1440', '1080', '720', '576', '480', '360'], '0'], ['smContainer', 'smallerContainer', ['', 'mkv', 'mp4'], '']].forEach(function (c) {
    on(c[0], 'change', function (e) {
      var v = c[2].indexOf(e.target.value) >= 0 ? e.target.value : c[3];
      settings[c[1]] = c[1] === 'smallerHeight' ? Number(v) : v; save(c[1], settings[c[1]]); renameUi.smallerNote();
    });
  });
  on('renameSound', 'change', function (e) { settings.soundOn = e.target.checked; save('soundOn', settings.soundOn); renameUi.prepareRename(); });
  on('optAutoDeep', 'change', function (e) { settings.autoDeep = e.target.checked; save('autoDeep', settings.autoDeep); });

  // ---------- Looking inside videos (only when you click, and Shelf's own prompt asks first) ----------
  var scanning = false;
  // Title cards can be read in videos on this PC, and in ones on your Plex server (Fix My Plex Library).
  function canLook(i) { return !!(i.fullPath || i.remote); }
  // Every TV video in the list that can still be renamed (what Read Title Cards reads).
  function tvVideos() { return items.filter(function (i) { return i.kind === 'episode' && !i.linkTo && canLook(i) && i.parsed.isVideo && current(i) && ['done', 'skipped'].indexOf(i.status) < 0; }); }
  var scanJob = null;
  function setScanStatus(text) { if (scanJob) scanJob.set(text); }
  // The bar at the bottom while Shelf reads videos.
  function scanBar(text, frac) {
    var bar = $('scanBar');
    bar.hidden = text == null;
    $('dropHint').hidden = text != null;
    if (text == null) return;
    $('scanBarText').textContent = text;
    $('scanBarFill').style.width = Math.round(Math.max(0, Math.min(1, frac || 0)) * 100) + '%';
  }
  // While Shelf reads, the list follows the file it's on (unless you're scrolling it yourself).
  var lastUserScroll = 0;
  ['wheel', 'touchmove', 'mousedown', 'keydown'].forEach(function (ev) { $('list').addEventListener(ev, function () { lastUserScroll = Date.now(); }, { passive: true }); });
  function followRow(id) {
    if (Date.now() - lastUserScroll < 5000) return;
    var r = document.querySelector('.row-item[data-id="' + id + '"]');
    if (r) r.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  }
  function itemByPath(p) { return items.filter(function (i) { return i.fullPath ? i.fullPath === p : i.remote === p; })[0] || null; }

  // How loud a video starts comes a little after its title cards.
  if (native.onLoudStart) native.onLoudStart(function (p, q) { var it = itemByPath(p); if (it) it.loudStart = q; });

  // ---------- The live reader (js/readerui.js) ----------
  var readerUi = window.ShelfReader({
    $: $, el: el
  });

  on('deepScan', 'click', function () { var item = itemById(selectedId); if (item) deepScan(item); });
  // Deep Scan: one video, much more thorough (for title cards the quick read missed).
  function deepScan(item) {
    var v = linkedVideo(item) || item;
    if (scanning || !canLook(v)) return;
    readCardsOf([v], true);
  }
  // Read Title Cards: every TV video not read yet (or all of them again, if they all have been).
  function autoMode() {
    if (scanning) return null;
    // Videos named by a disc first: they're a question of their own (which movie, not which episode).
    var discs = discUi.toRead();
    if (discs.length) return discUi.read(discs).then(function (ok) { if (ok && tvVideos().some(function (i) { return !i.cards; })) autoMode(); });
    var all = tvVideos(), unread = all.filter(function (i) { return !i.cards; });
    return readCardsOf(unread.length ? unread : all, false);
  }
  on('autoMode', 'click', autoMode);
  // A video the read didn't recognise: no episode at all, or only the number in its name to go by, or one that still
  // needs you (and that you haven't settled). Episodes matched by the title in the name are left as they are.
  function needsCloserLook(v) {
    if (!v.fullPath || !canLook(v) || v.manualEp || v.confirmed || v.split || v.status === 'done') return false;
    var how = v.episode ? v.episode.how : '';
    if (how === 'title' || how === 'date' || how === 'manual' || how === 'half') return false; // (the half of a special without the title card: nothing more to find)
    if (how === 'heard') {
      if (v.episode.sure || !needsReview(v)) return false;
      var hs = v.episode.entries || [];
      if (hs.length && (!v.cardParts || hs.length >= v.cardParts)) return false;
      return true;
    }
    if (how === 'card') {
      if (v.episode.sure || !needsReview(v)) return false;
      // Never skip Deep Scan on an unclear split (needsSplit with !clear means at least one card was read weakly).
      if (v.episode.needsSplit) return true;
      var es = v.episode.entries || [];
      // Every part already has a card read (only asking due to season mismatch, e.g. release numbered S08 vs TMDB S07).
      if (es.length && es.every(function (e) { return e.card != null; }) && (!v.cardParts || es.length >= v.cardParts || v.episode.season !== v.parsed.season)) return false;
      return true;
    }
    return true;
  }
  function readCardsOf(files, deepNext, opt) {
    opt = opt || {};
    if (!files.length) return Promise.resolve();
    // Top to bottom, in the order you see them (the rest of the list after, in its order).
    var seenOrder = shelves(items).reduce(function (a, sh) { return a.concat(sh.items); }, []);
    var rank = function (i) { var k = seenOrder.indexOf(i); return k < 0 ? 1e9 : k; };
    files = files.slice().sort(function (a, b) { return rank(a) - rank(b); });
    // The shows these videos belong to (each is worked out again as its videos are read).
    var shows = [], seenShow = {};
    files.forEach(function (i) { var c0 = current(i); if (c0 && !seenShow[showIdKey(c0)]) { seenShow[showIdKey(c0)] = 1; shows.push(c0); } });
    if (!shows.length) return Promise.resolve();
    scanning = true; scanJob = busy('Waiting for your OK…'); render();
    var read = 0, titlesFound = 0, missedCount = 0, foundPaths = {}, failed = [], wasStopped = false;
    // The answer can arrive before the last progress messages do, so keep listening until "end" (or a few seconds).
    var ended, endedP = new Promise(function (res) { ended = res; });
    var stop = native.onCardProgress(function (p) {
      var it = p.path ? itemByPath(p.path) : null;
      if (p.kind === 'queue') { p.paths.forEach(function (fp) { var q = itemByPath(fp); if (q) { q.scan = 'queued'; q.scanFrac = 0; } }); readerUi.reader.start(p.total, deepNext); }
      if (p.kind === 'start' && it) { it.scan = 'reading'; it.scanFrac = 0; }
      if (p.kind === 'start') { readerUi.reader.file(p.file || (it && it.name) || '', p.index, p.total); if (it) setTimeout(function () { followRow(it.id); }, 160); }
      if (p.kind === 'step' && it) it.scanFrac = p.frac;
      if (p.kind === 'read') { readerUi.reader.read(p, it && it.name); return; }
      if (p.kind === 'card') { readerUi.reader.card(p, it); return; }
      if (p.kind === 'peek') { readerUi.reader.peek(p); return; }
      if (p.kind === 'found') { titlesFound++; if (p.path) foundPaths[p.path] = 1; readerUi.reader.found(p); return; }
      if (p.kind === 'listen') { readerUi.reader.listen(p); return; }
      if (p.kind === 'start' || p.kind === 'step') {
        readerUi.reader.progress((p.index + (p.kind === 'step' ? p.frac : 0)) / p.total);
        setScanStatus((deepNext ? 'Deep scan' : 'Reading') + ' ' + (p.index + 1) + ' of ' + p.total + '…');
      }
      if (p.kind === 'file' && it) {
        var r = p.result || {};
        if (r.secs) it.minutes = r.secs / 60;
        if (r.texts) { it.cards = r.texts; it.cardParts = r.parts; read++; }
        // The show's usual words on screen, as learned so far (the latest know the most): all its videos' readings are
        // judged again without them, so a credit read as a title earlier in this scan doesn't come back.
        if (Array.isArray(r.notTitle) && current(it)) notTitles[showIdKey(current(it))] = r.notTitle.filter(function (w) { return typeof w === 'string'; }).slice(0, 200);
        // A video that couldn't be read is said at the end (before, it was passed over without a word).
        if (r.error) failed.push(it.name + ' (' + r.error + ')');
        else if (r.texts && !p.stopped && p.path && !foundPaths[p.path]) { missedCount++; readerUi.reader.missed(it.name); }
        it.scan = p.stopped && !r.texts ? null : 'done'; it.scanFrac = 1;
        // Show this episode's answer straight away, then settle back to the normal tag.
        var cIt = current(it);
        (cIt ? resolveShow(cIt) : Promise.resolve()).then(function () {
          scheduleRender();
          if ($('reviewSheet').open && review.rv.ids.indexOf(it.id) >= 0) review.renderReview(it.id);
          setTimeout(function () { if (it.scan === 'done') { it.scan = null; scheduleRender(); } }, 1800);
        });
      }
      if (p.kind === 'end') {
        if (p.stopped) wasStopped = true;
        items.forEach(function (i) { if (i.scan === 'queued' || i.scan === 'reading') i.scan = null; });
        var nTitles = titlesFound + ' episode' + (titlesFound === 1 ? '' : 's');
        var notRead = failed.length ? ' Couldn’t read ' + (failed.length === 1 ? failed[0] : failed.length + ' videos: ' + failed.slice(0, 3).join('; ') + (failed.length > 3 ? '…' : '')) + '.' : '';
        var summary = titlesFound
          ? ('Recognised ' + nTitles + (missedCount ? '. Couldn’t identify ' + missedCount + (missedCount === 1 ? ' video (marked “No card found”).' : ' videos (marked “No card found”).') : '. Check All shows what each was known by.'))
          : 'Couldn’t identify any episodes — marked “No card found” in the list. Shelf will go by file name, or click a row to Deep Scan or Inspect.';
        readerUi.reader.end(summary + notRead, p.stopped ? 'Stopped' : 'Finished reading', read + ' of ' + p.total + ' video' + (p.total === 1 ? '' : 's'), missedCount || !titlesFound ? 5500 : 2600);
        ended();
      }
      scheduleRender();
    });
    return Promise.all(shows.map(listFor)).then(function (lists) {
      var listOf = function (i) { var ci = current(i); return lists[shows.findIndex(function (c0) { return ci && showIdKey(c0) === showIdKey(ci); })] || []; };
      // Episodes the file's name points near: a slightly weaker reading is enough for these.
      var nearFor = function (i, list) {
        var es = i.episode ? (i.episode.entries && i.episode.entries.length ? i.episode.entries : [i.episode]) : [];
        return list.filter(function (e) { return e.number != null && es.some(function (x) { return x.season === e.season && Math.abs(x.number - e.number) <= 6; }); }).map(function (e) { return e.name; });
      };
      return native.readCards(files.map(function (i) {
        var list = listOf(i);
        var named = list.filter(function (e) { return e.number != null && e.name; });
        // Each title's length too: once a card names an episode that fills the whole video (a double-length
        // special like "SpongeBob's Last Stand"), Shelf stops looking for a second one.
        var job = { titles: named.map(function (e) { return e.name; }), runtimes: named.map(function (e) { return e.runtime || 0; }), near: nearFor(i, list), show: (current(i) || {}).title || '',
          // For listening: what each episode is about, and where it is in the list.
          abouts: named.map(function (e) { return e.about || ''; }), keys: named.map(function (e) { return e.season + 'x' + e.number; }),
          // The season its title cards are judged by (others must be read almost perfectly): the one Shelf found it in by
          // its title, a card or your pick, else the name's. ("S00E01 - Christmas Who" is S02E09: its card, read as well
          // as any, was held to season 0's bar before.)
          season: i.episode && i.episode.season != null && /^(title|card|heard|manual|split)$/.test(i.episode.how || '') ? i.episode.season : i.parsed.season != null ? i.parsed.season : null };
        // The episode the file's name gives by its title (one only): when it's a special as long as the video, only the
        // video's start is looked at for its card (see main.js).
        var byName = i.episode && i.episode.how === 'title' && !(i.episode.entries && i.episode.entries.length > 1) ? i.episode : null;
        if (byName && byName.season != null && byName.number != null) job.named = byName.season + 'x' + byName.number;
        if (i.fullPath) job.path = i.fullPath; else job.remote = i.remote;
        return job;
      }), { deep: !!deepNext, followUp: !!opt.followUp });
    }).then(function (res) {
      if (!res) return res;
      return Promise.race([endedP, new Promise(function (r) { setTimeout(r, 4000); })]).then(function () { return res; });
    }).then(function (res) {
      if (!res) { wasStopped = true; readerUi.reader.hide(); toast('Cancelled. No videos were read.'); return; } // (no closer look either)
      setScanStatus('Working out the episodes…');
      return Promise.all(shows.map(resolveShow)).then(function () { return opt.noAutoSplit ? null : splitClearOnes(files); });
    }).catch(function (e) { if (opt.raise) throw e; toast('Couldn’t read the title cards: ' + e.message); })
      .then(function () { stop(); scanning = false; if (scanJob) { scanJob.done(); scanJob = null; } render(); },
        function (e) { stop(); scanning = false; if (scanJob) { scanJob.done(); scanJob = null; } render(); throw e; })
      .then(function () {
        // The videos this read didn't recognise get a Deep Scan straight away, by itself: no need to
        // click it on each. Not after you stopped the read, nor from the editor or a closer look already.
        if (deepNext || wasStopped || opt.raise || opt.noFollowUp || settings.autoDeep === false) return;
        var unknown = files.filter(needsCloserLook);
        if (unknown.length) return readCardsOf(unknown, true, { followUp: true });
      });
  }
  // A file whose cartoons' title cards were all read clearly, but which aren't next to each other in the list (so
  // Plex needs a file each): split straight away, at the black, silent moment before each card. Nothing is cut
  // until Rename Now, and Check All shows each cut to check (and move).
  // With "Split two-episode files too", the same for a file of neighbouring episodes (S01E01-E02), which Plex could
  // keep as one file: one file per episode instead.
  // (Videos on this computer only: one on your Plex server would need another OK to read around each gap.)
  function splitClearOnes(files) {
    if (!settings.autoSplit && !settings.splitEvery) return null;
    var todo = files.filter(function (v) {
      var ep = v.episode, es = ep && ep.entries;
      if (!(ep && !v.split && !v.manualEp && v.fullPath && es && es.length > 1 && es.every(function (e) { return e.card != null && !e.unplaced; }))) return false;
      return ep.needsSplit ? settings.autoSplit !== false : !!settings.splitEvery;
    });
    if (!todo.length) return null;
    var done = 0, failed = 0;
    setScanStatus('Finding where to split ' + todo.length + (todo.length === 1 ? ' video…' : ' videos…'));
    return window.ShelfUtil.pool(todo, 4, function (v) {
      return fixUi.autoSplit(v, v.episode.entries, true).then(function (ok) { if (ok) done++; }, function () { failed++; });
    }).then(function () {
      var couldnt = failed ? ' Couldn’t find where to split ' + countOf(failed, 'other video') + '.' : '';
      if (done) toast('Split ' + done + (done === 1 ? ' video' : ' videos') + ' into one file per episode (their title cards were read clearly). Check All shows each cut.' + couldnt);
      else if (failed) toast('Couldn’t find where to split ' + countOf(failed, 'video') + '. Try Split by Hand… in its details.');
    });
  }
  on('scanBarStop', 'click', function () { native.cancelCards(); scanBar('Stopping after this video…', 1); });
  on('readerStop', 'click', function () { native.cancelCards(); readerUi.reader.stopping(); setScanStatus('Stopping…'); });
  function syncOrderHelp() {
    // (A missing key is said in the box below it; see syncKeyStates.)
    $('orderHelp').textContent = (settings.order === 'tmdb'
      ? 'Plex uses The Movie Database unless you change it in Plex (open the show → Edit → Advanced → Episode ordering).'
      : 'In Plex, set the show (or the library, under Advanced) to Episode ordering → ' + (settings.order === 'tvdbdvd' ? 'TheTVDB (DVD)' : 'TheTVDB (Aired)') + '.');
  }
  // Changing the order or a TV key re-matches every TV show that isn't renamed yet.
  function rematchTv() {
    episodeLists = {}; showChoices = {};
    items.forEach(function (i) {
      if (i.kind === 'episode' && !i.linkTo && ['done', 'skipped'].indexOf(i.status) < 0 && !i.handPickedQuery) {
        i.status = 'pending'; i.candidates = []; i.choice = 0; i.confirmed = false; i.handPicked = false; i.needsKey = false;
      }
    });
    matchAll();
  }
  on('optOrder', 'change', function (e) { settings.order = e.target.value; save('order', settings.order); syncOrderHelp(); tvDirty = true; });
  on('tvdbInput', 'change', function (e) { saveKey(e.target.value.trim(), 'tvdb'); syncOrderHelp(); tvDirty = true; render(); });
  on('tvdbPinInput', 'change', function (e) { saveKey(e.target.value.trim(), 'tvdbPin'); tvDirty = true; });
  on('testTvdb', 'click', function () {
    var key = $('tvdbInput').value.trim(), pin = $('tvdbPinInput').value.trim();
    var st = $('tvdbStatusText');
    if (!key) { st.textContent = 'Paste your key first.'; return; }
    st.textContent = 'Checking…';
    S.testTvdbKey(key, pin).then(function () {
      st.textContent = 'It works! TV shows can now use TheTVDB.';
      saveKey(key, 'tvdb'); saveKey(pin, 'tvdbPin'); syncOrderHelp(); tvDirty = true; render();
    }).catch(function (err) { st.textContent = err.code === 'network' ? err.message : 'TheTVDB didn’t accept that key. Copy it again from thetvdb.com → Dashboard → API Keys.'; });
  });
  on('forgetTvdb', 'click', function () {
    saveKey('', 'tvdb'); saveKey('', 'tvdbPin'); $('tvdbInput').value = ''; $('tvdbPinInput').value = '';
    $('tvdbStatusText').textContent = 'Key removed from this computer.'; syncOrderHelp(); tvDirty = true; render();
  });
  var tvDirty = false;
  on('settingsSheet', 'close', function () {
    if (tvDirty) { tvDirty = false; rematchTv(); }
    // Retry anything that failed for lack of a key.
    if (!settings.tmdbKey && !settings.tvdbKey) return;
    items.forEach(function (i) { if (i.needsKey) { i.needsKey = false; i.status = 'pending'; } });
    matchAll();
  });

  // Drag and drop anywhere
  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) { dragDepth++; document.body.classList.add('dragging'); } });
  window.addEventListener('dragleave', function () { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
  window.addEventListener('dragover', function (e) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragend', function () { dragDepth = 0; document.body.classList.remove('dragging'); });
  window.addEventListener('drop', function (e) { dragDepth = 0; handleDrop(e); });

  // Keyboard shortcuts
  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    var sheetOpen = !!document.querySelector('dialog[open]');
    var k = e.key.toLowerCase();
    if (mod && k === 'o') { e.preventDefault(); if (e.shiftKey) pickFolder(); else pickFiles(); return; }
    if (mod && k === ',') { e.preventDefault(); if (!sheetOpen) renameUi.openSheet('settings'); return; }
    if (mod && k === 'enter' && !sheetOpen) { e.preventDefault(); if (!$('renameBtn').disabled) renameUi.openSheet('rename'); return; }
    if (mod && k === 'z' && !e.shiftKey && !typing && !sheetOpen) { e.preventDefault(); if (!undo.undoStep()) toast('Nothing to undo.'); return; }
    if ((mod && k === 'f') || (!mod && e.key === '/' && !typing && !sheetOpen)) { if (items.length) { e.preventDefault(); $('findInput').focus(); $('findInput').select(); } return; }
    if (sheetOpen || mod || e.altKey) return;
    if (e.key === 'Escape') {
      var openMenu = menus.find(function (m) { return m.isOpen(); });
      if (openMenu) { e.preventDefault(); openMenu.close(true); return; }
      if (drawerOpen && $('epBrowser').hidden) { e.preventDefault(); closeDrawer(); }
      return;
    }
    if (typing) return;
    if (k === 'n' && items.some(needsReview)) { e.preventDefault(); nextToCheck(); return; }
    if (/^[1-9]$/.test(e.key)) {
      var n = Number(e.key) - 1, sel = itemById(selectedId);
      // With the details open, the keys pick from its "Or is it…" answers; otherwise they answer the Needs-you card.
      if (drawerOpen && sel && !$('epQuick').hidden && $('epFix').open && $('epBrowser').hidden && fixUi.usePick(sel, n)) { e.preventDefault(); return; }
      if (needsUi.answerNeeds(n)) e.preventDefault();
      return;
    }
    if (k === 'e') {
      var ask = drawerOpen ? itemById(selectedId) : itemById(needsUi.needsShownId) || itemById(selectedId);
      var av = ask && (linkedVideo(ask) || ask);
      if (av && canLook(av) && av.parsed.isVideo && av.kind === 'episode' && !scanning) { e.preventDefault(); select(ask.id); fixUi.openEditor(ask); }
      return;
    }
    if (e.key === 'Enter' && selectedId && (document.activeElement === document.body || document.activeElement === $('list'))) { e.preventDefault(); openDrawer(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) { e.preventDefault(); $('removeBtn').click(); }
  });
  // Next: the next file that needs you, in the order you see them (wraps around).
  function nextToCheck() {
    var all = needsUi.needsList();
    if (!all.length) all = shelves(items).reduce(function (a, sh) { return a.concat(sh.items); }, []).filter(needsReview);
    if (!all.length) return;
    var at = all.findIndex(function (i) { return i.id === (needsUi.needsShownId || selectedId); });
    var nx = all[(at + 1) % all.length];
    needsUi.needsShownId = nx.id;
    select(nx.id);
  }
  // Arrow keys move through the list
  document.addEventListener('keydown', function (e) {
    if (!items.length || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || document.querySelector('dialog[open]')) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var shown = displayOrder();
    var idx = shown.findIndex(function (i) { return i.id === selectedId; });
    var next = shown[Math.max(0, Math.min(shown.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) { e.preventDefault(); select(next.id); }
  });

  window.addEventListener('error', function (e) { toast('Something went wrong: ' + (e.message || 'unknown error')); });
  window.addEventListener('unhandledrejection', function (e) { toast('Something went wrong: ' + ((e.reason && e.reason.message) || 'unknown error')); });

  native.getKey('tmdb').then(function (k) { settings.tmdbKey = k || ''; render(); });
  native.getKey('tvdb').then(function (k) { settings.tvdbKey = k || ''; render(); });
  native.getKey('tvdbPin').then(function (k) { settings.tvdbPin = k || ''; });
  native.getKey('acoustid').then(function (k) { settings.acoustKey = k || ''; });
  native.version().then(function (v) { $('appVersion').textContent = 'Version ' + v; });
  // ---------- Updates (js/updatesui.js) ----------
  window.ShelfUpdates({
    $: $, el: el, menuBtn: menuBtn, native: native, on: on, plainError: plainError
  });

  // ---------- Check Episodes window ----------
  // Title cards Shelf read in this video, for the window to show (and jump to).
  // Title cards you marked yourself (for ones Shelf couldn't read), in the form the matcher reads:
  // which part of the video each is in, and the episode it is.
  function markCards(v) {
    var secs = v.secs || (v.minutes || 22) * 60;
    var parts = v.cardParts || Math.max(1, Math.min(4, Math.round(secs / 660)));
    return (v.marks || []).map(function (m) {
      return { part: Math.min(parts - 1, Math.floor(m.t / (secs / parts))), t: m.t, texts: [], mark: { season: m.season, number: m.number } };
    });
  }
  // The same answer is kept until the readings, your marks or the list change (opening the window stays quick).
  function cardsForCached(v, list) {
    var k = v._cardsFor, peers = peerSig(v);
    if (k && k.cards === v.cards && k.marks === v.marks && k.list === list && k.nt === notTitleOf(current(v)) && k.peers === peers) return k.out;
    var out = cardsFor(v, list);
    v._cardsFor = { cards: v.cards, marks: v.marks, list: list, nt: notTitleOf(current(v)), peers: peers, out: out };
    return out;
  }
  // This show's other files, with where their title cards were read (an unread card's place is estimated from them).
  function showPeers(v) {
    var c = current(v), id = c && showIdKey(c);
    return id ? items.filter(function (o) { return o !== v && o.kind === 'episode' && o.episode && o.episode.entries && current(o) && showIdKey(current(o)) === id; }) : [];
  }
  function peerSig(v) { return showPeers(v).map(function (o) { return (o.episode.entries || []).map(function (e) { return e.card; }).join(','); }).join(';'); }
  function cardsFor(v, list) {
    var out = {};
    (v.marks || []).forEach(function (m) {
      var k = m.season + 'x' + m.number;
      out[k] = { t: m.t, start: m.t, key: k, name: m.name, season: m.season, number: m.number, text: '', score: 1, manual: true };
    });
    var show = (current(v) || {}).title, notTitle = notTitleOf(current(v));
    // A rougher reading counts for the episodes Shelf settled on and those around them (as when it worked them out).
    var rows = episodeUi.episodeRows(v);
    var near = list.filter(function (e) { return e.number != null && rows.some(function (x) { return x.season === e.season && Math.abs(x.number - e.number) <= 6; }); });
    // A card from a season far from the file's name needs to be read almost perfectly (as when it was read).
    var inSeason = v.parsed && v.parsed.season != null ? list.filter(function (e) { return e.number != null && Math.abs(e.season - v.parsed.season) <= 1; }) : null;
    (v.cards || []).forEach(function (r) {
      if (r.heard) {
        var hk = String(r.heard.key || '').split('x'), he = list.filter(function (e) { return e.season === +hk[0] && e.number === +hk[1]; })[0];
        var kk = he && he.season + 'x' + he.number;
        // Only an episode this file holds (a hearing of anything else was outvoted: the theme song "sounding like"
        // Plankton! isn't a title card). Its card is where Shelf looked for it in that part, not where it was heard.
        if (!he || !rows.some(function (x) { return x.season === he.season && x.number === he.number; })) return;
        var bnd = r.part >= 1 ? P.boundarySpot(v.cards, r.part) : null;
        if (!(out[kk] && out[kk].manual) && !out[kk]) {
          if (bnd) {
            out[kk] = { t: bnd.t, start: bnd.start, heardT: r.t, key: kk, name: he.name, text: r.heard.quote, score: 1, heard: true, boundary: true, words: r.heard.words || [] };
          } else {
            var secsH = v.secs || (v.minutes ? v.minutes * 60 : 0);
            var estH = r.part >= 1 && secsH ? Math.round((secsH * r.part) / Math.max(2, rows.length)) : null;
            var spot = estH != null ? estH : (r.part >= 1 ? P.cardSpot(v.cards, r.part) : null);
            out[kk] = { t: spot != null ? spot : r.t, start: spot != null ? spot : r.start != null ? r.start : r.t, heardT: r.t, key: kk, name: he.name, text: r.heard.quote, score: 1, heard: true, unplaced: r.part >= 1, words: r.heard.words || [] };
          }
        }
        return;
      }
      var m = P.matchCardText(r.texts, list, near, show, inSeason, notTitle);
      if (!m) return;
      // A reading of an episode this file doesn't hold is shown only when it's clear, and from the file's own season:
      // a rough one is what Shelf set aside when it named the file (the Nickelodeon logo "read" as "Plankton!"), and
      // showing it as a title card would only mislead.
      var mine = rows.some(function (x) { return x.season === m.entry.season && x.number === m.entry.number; });
      var fileSeason = v.parsed && v.parsed.season != null ? v.parsed.season : m.entry.season;
      if (rows.length && !mine && (m.score < P.CLEAR_READ || m.entry.season !== fileSeason)) return;
      var k = m.entry.season + 'x' + m.entry.number;
      // Show the clearest of the readings (the one closest to the title on its own).
      var best = r.texts.map(function (t) { var one = P.matchCardText([t], [m.entry]); return { t: t, s: one ? one.score : 0 }; })
        .sort(function (a, b) { return b.s - a.s || a.t.length - b.t.length; })[0];
      if (out[k] && out[k].manual) return;
      if ((v.marks || []).some(function (mk) { return Math.abs(mk.t - r.t) < 120; })) return; // near a card you marked: yours wins
      if (!out[k] || m.score > out[k].score) out[k] = { t: r.t, start: r.start != null ? r.start : r.t, key: k, name: m.entry.name, text: best && best.s > 0 ? best.t : '', score: m.score }; // (no reading on its own like the title: none shown, the picture says it)
    });
    // An episode of this file whose title card couldn't be read (bubbly or wobbly lettering): about where it is, from
    // where this show's other files with as many episodes have theirs (SpongeBob's first card is at 0:52 in each), and
    // where Shelf looked in this one. Shown as an estimate, never as a card that was read.
    if (!v.split) {
      var peers = showPeers(v).filter(function (o) { return o.episode.entries.length === rows.length; });
      var secs = v.secs || (v.minutes ? v.minutes * 60 : 0);
      rows.forEach(function (e, idx) {
        var k = e.season + 'x' + e.number;
        if (out[k]) return;
        var ts = peers.map(function (o) { return o.episode.entries[idx] && o.episode.entries[idx].card; }).filter(function (t) { return t != null; }).sort(function (a, b) { return a - b; });
        // When the cartoon before it in this file has its card read, and the list says how long that one is, its card is
        // about where that one ends (a 4-minute "Boat Smarts" read at 11:57 puts "Good Ol' Whatshisname" near 15:57, not at
        // 11:46 where other files' second cards were, on top of Boat Smarts').
        var pe = idx > 0 ? rows[idx - 1] : null, pc = pe && out[pe.season + 'x' + pe.number];
        var ends = pc && !pc.guess && pe.runtime ? pc.t + (pe.runtime % 15 === 0 ? pe.runtime * 0.75 : pe.runtime) * 60 : null;
        if (ts.length < 2 && ends == null) return;
        var usual = ends != null && (ts.length < 2 || Math.abs(ends - ts[ts.length >> 1]) > 90) ? ends : ts[ts.length >> 1];
        var looked = (v.cards || []).filter(function (r) { return !r.heard && r.t != null && r.part === idx && Math.abs(r.t - usual) <= 30; })
          .sort(function (a, b) { return Math.abs(a.t - usual) - Math.abs(b.t - usual); })[0];
        var t = looked ? looked.t : usual;
        if (secs && t >= secs) return;
        out[k] = { t: t, start: t, key: k, name: e.name, text: '', score: 0, guess: true };
      });
    }
    return Object.keys(out).map(function (k) { return out[k]; });
  }
  function nameFor(v, entries) {
    var m = matchFor(v);
    if (!m || !entries.length) return '';
    var srt = byNumber(entries), first = srt[0], last = srt[srt.length - 1];
    var mm = Object.assign({}, m, { season: first.season, episode: first.number, episodeEnd: last.number > first.number ? last.number : null, episodeTitle: P.joinNames(entries) });
    if (mm.part && (first.season !== v.episode.season || first.number !== v.episode.number || first !== last)) mm.part = '';
    return P.plexName(v.parsed, mm, { movieIds: settings.movieIds, showYear: settings.showYear || m.needsYear, quality: qualityFor(v) }).file;
  }
  // Files of the same show, in episode order (for "Save & Next").
  function showRun(v) {
    var c = current(v); if (!c) return [];
    var id = showIdKey(c);
    return items.filter(function (i) {
      var cc = current(i);
      return i.kind === 'episode' && !i.linkTo && canLook(i) && i.parsed.isVideo && cc && showIdKey(cc) === id && i.status !== 'done';
    }).sort(function (a, b) {
      var sa = a.parsed.season != null ? a.parsed.season : 1, sb = b.parsed.season != null ? b.parsed.season : 1;
      return sa - sb || (a.parsed.episode || 0) - (b.parsed.episode || 0) || a.name.localeCompare(b.name, undefined, { numeric: true });
    });
  }
  // ---------- Episodes in a file: rows, title-card frames, problems, fixing them ----------
  function epCode(e) { return 'S' + pad2(e.season) + 'E' + pad2(e.number); }
  function fmtClock(t) { t = Math.max(0, t || 0); var m = Math.floor(t / 60), sec = Math.floor(t % 60); return m + ':' + (sec < 10 ? '0' : '') + sec; }
  // A video's loud start to turn down when it's renamed (see desktop/loudstart.js), or null.
  function quietFor(i) {
    var q = i.loudStart;
    return q && settings.quietStarts !== false && settings.mode !== 'link' && !i.remote && i.fullPath ? { start: q.start, end: q.end, gain: q.gain } : null;
  }
  function byNumber(es) { return es.slice().sort(function (a, b) { return a.season - b.season || a.number - b.number; }); }

  // ---------- Sound tracks, and the episodes in a file (js/episodeui.js) ----------
  var episodeUi = window.ShelfEpisodes({
    $: $, applyStatus: applyStatus, canLook: canLook, current: current, el: el, epCode: epCode, itemById: itemById,
    linkedVideo: linkedVideo, native: native, pad2: pad2, plainError: plainError, prepareRename: renameUi.prepareRename,
    render: render, settings: settings, toast: toast, tvService: tvService, undo: undo, work: work, workErr: workErr,
    get items() { return items; }, get selectedId() { return selectedId; }, get fixUi() { return fixUi; }
  });

  // ---------- Videos named by the disc they came from (js/discui.js) ----------
  discUi = window.ShelfDiscUi({
    S: S, busy: busy, followVideo: followVideo, itemById: itemById, native: native, plainError: plainError, reader: readerUi.reader, render: render,
    scheduleRender: scheduleRender, settings: settings, toast: toast, undo: undo,
    get items() { return items; }, get scanning() { return scanning; }, set scanning(v) { scanning = v; }
  });

  // ---------- Quick picks, fixing a file by hand, and splitting (js/fixui.js) ----------
  var fixUi = window.ShelfFix({
    $: $, P: P, busy: busy, byNumber: byNumber, canLook: canLook, cardsForCached: cardsForCached, countOf: countOf,
    current: current, el: el, epCode: epCode, episodeRows: episodeUi.episodeRows, fmtClock: fmtClock, inRow: episodeUi.inRow,
    itemById: itemById, linkedVideo: linkedVideo, listFor: listFor, nameFor: nameFor, native: native,
    needsReview: needsReview, nextToCheck: nextToCheck, notTitleOf: notTitleOf, on: on, pad2: pad2,
    readCardsOf: readCardsOf, render: render, resolveShow: resolveShow, select: select, showRun: showRun, toast: toast,
    undo: undo, work: work, workErr: workErr, get items() { return items; }, get selectedId() { return selectedId; },
    get scanning() { return scanning; }
  });

  // ---------- Settings, looks and the app icon (js/settingsui.js) ----------
  var settingsUi = window.ShelfSettings({
    $: $, P: P, el: el, load: load, native: native, on: on, openSheet: renameUi.openSheet, save: save, settings: settings
  });

  // ---------- Windows: the window's buttons blend into whatever is under them ----------
  // (They're drawn by Windows on a flat colour; Shelf tells it which colour, including the dimming
  // behind an open window, so they never sit on a mismatched box.)
  function parseRGBA(c) { var m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; var p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
  function bgUnder(node) {
    for (var n = node; n && n.nodeType === 1; n = n.parentElement) { var c = parseRGBA(getComputedStyle(n).backgroundColor); if (c && c.a > 0.5) return c; }
    return parseRGBA(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  }
  var lastBar = '', barSink = native.platform === 'win32' && native.titleBar ? native.titleBar : null;
  function syncTitleBar() {
    if (!barSink) return;
    var x = innerWidth - 60, y = 12;
    var dlg = document.querySelector('dialog[open]');
    var under = document.elementFromPoint(x, y);
    if (dlg && under === dlg) { var r = dlg.getBoundingClientRect(); if (x < r.left || x > r.right || y < r.top || y > r.bottom) under = null; }
    var base = bgUnder(under && under !== dlg ? under : dlg ? document.querySelector('.app') : under);
    if (dlg && !(under && dlg.contains(under) && under !== dlg)) {
      // Blend in the dim layer behind the open window.
      var bd = parseRGBA(getComputedStyle(dlg, '::backdrop').backgroundColor);
      if (bd && bd.a) base = { r: base.r * (1 - bd.a) + bd.r * bd.a, g: base.g * (1 - bd.a) + bd.g * bd.a, b: base.b * (1 - bd.a) + bd.b * bd.a };
    }
    if (document.body.classList.contains('is-asking')) base = { r: base.r * 0.68 + 15 * 0.32, g: base.g * 0.68 + 15 * 0.32, b: base.b * 0.68 + 22 * 0.32 };
    var hex = '#' + [base.r, base.g, base.b].map(function (v) { return ('0' + Math.round(v).toString(16)).slice(-2); }).join('');
    var lum = (0.299 * base.r + 0.587 * base.g + 0.114 * base.b) / 255;
    var key = hex + (lum > 0.55 ? 'd' : 'l');
    if (key === lastBar) return;
    lastBar = key;
    // (See-through in the slate look: the picked poster's colour runs behind them. Living Room's bar is one flat colour.)
    barSink(document.documentElement.dataset.theme === 'seventies' ? hex : '#00000000', lum > 0.55 ? '#1d1d1f' : '#f2f2f7');
  }
  var barQueued = false;
  function queueTitleBar() { if (barQueued) return; barQueued = true; requestAnimationFrame(function () { barQueued = false; syncTitleBar(); setTimeout(syncTitleBar, 380); }); }
  function watchTitleBar() {
    // Only what can change the colour under the buttons: a window opening, a panel showing or
    // hiding, the page stepping back. (Not every class change: the video window changes those all the time.)
    new MutationObserver(queueTitleBar).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'hidden'], childList: false });
    new MutationObserver(queueTitleBar).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    new MutationObserver(queueTitleBar).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    window.addEventListener('resize', queueTitleBar);
    if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', queueTitleBar);
    queueTitleBar();
  }
  if (barSink) watchTitleBar();
  // For screenshots on other systems: pretend to be Windows, sending the colour to a stand-in.
  function fakeWindows(sink) { document.documentElement.classList.add('os-win32'); barSink = sink; watchTitleBar(); }

  // Handy for testing: work every show's episodes out again (after test code fills in title cards).
  function resolveAll() { var seen = {}; return Promise.all(items.map(current).filter(function (c) { if (!c) return false; var k = showIdKey(c); if (seen[k]) return false; return (seen[k] = true); }).map(resolveShow)).then(render); }
  // Something changed on your Plex server outside the list (duplicates set aside): Undo now undoes that, and those
  // files leave the list.
  function serverChanged(remotes) {
    var gone = {}; (remotes || []).forEach(function (r) { gone[r] = 1; });
    items = items.filter(function (i) { return !(i.remote && gone[i.remote]); });
    if (selectedId && !itemById(selectedId)) selectedId = null;
    lastOnServer = true; $('undoBar').hidden = false;
    undo.pushStep({ kind: 'rename' });
    render();
  }
  // After set-aside files were deleted, Undo may have nothing left to undo.
  function checkUndo() { renameUi.canUndoAny().then(function (yes) { $('undoBar').hidden = !yes; render(); }); }
  // For Missing Episodes (missingui.js): the shows in the list with their files, and the shows' episode lists.
  var tvShows = {
    inList: function () {
      var map = {}, out = [];
      items.forEach(function (i) {
        var c = i.kind === 'episode' && !i.linkTo && i.parsed.isVideo ? current(i) : null;
        if (!c) return;
        var k = showIdKey(c);
        if (!map[k]) { map[k] = { key: k, show: c, items: [] }; out.push(map[k]); }
        map[k].items.push(i);
      });
      // (Files still being looked up belong to no show yet: counted for the sheet to say so.)
      out.busy = items.filter(function (i) { return i.kind === 'episode' && (i.status === 'pending' || i.status === 'matching'); }).length;
      return out;
    },
    key: showIdKey,
    episodes: function (c) { return listFor(c); },
    byId: function (ids) { return S.showByIdFor(ids, keys()); },
    search: function (title) { return S.searchShowsFor(title, keys()); },
    service: tvService,
    order: function () { return settings.order; }
  };
  // A video converted in place of the original (Convert Videos): the list follows it to its new file.
  function swapFile(from, to, size) {
    var it = items.find(function (i) { return i.fullPath === from; });
    if (!it) return false;
    var name = String(to).split(/[\\/]/).pop();
    it.fullPath = to;
    if (it.relPath) it.relPath = it.relPath.slice(0, it.relPath.length - it.name.length) + name;
    it.name = name;
    if (it.parsed) it.parsed.ext = (/\.([a-z0-9]{2,6})$/i.exec(name) || [])[1] ? /\.([a-z0-9]{2,6})$/i.exec(name)[1].toLowerCase() : it.parsed.ext; // (Rename Now names it with its new file type)
    if (size) it.size = size;
    scheduleRender();
    return true;
  }
  window.Shelf = { tv: tvShows, busy: busy, addFiles: addFiles, items: function () { return items; }, selected: function () { return itemById(selectedId); }, swapFile: swapFile, setTheme: settingsUi.setTheme, fakeWindows: fakeWindows, _resolveAll: resolveAll, _work: work, _fixPlexOrder: episodeUi.fixPlexOrder, toast: toast, refresh: scheduleRender, serverChanged: serverChanged, checkUndo: checkUndo, music: music };
})();
