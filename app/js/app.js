/* Shelf — the app window's logic. Files are renamed by the app itself (desktop/fileops.js). */
(function () {
  'use strict';

  var P = window.ShelfParser;
  var S = window.ShelfSources;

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
    setTimeout(syncKeyStates, 0);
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
  function svgArrow() {
    var ns = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'arrow'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(ns, 'path'); p.setAttribute('d', 'M5 12h14M13 6l6 6-6 6');
    s.appendChild(p);
    return s;
  }
  function initials(s) {
    var w = (s || '?').replace(/^(the|a|an)\s+/i, '').split(/\s+/).filter(Boolean);
    return ((w[0] || '?')[0] + (w[1] ? w[1][0] : '')).toUpperCase();
  }
  var TINTS = ['#F0C27E', '#E7A27C', '#D9C29C', '#C3C98F', '#E3B49A', '#D8B57E', '#B9C29A'];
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
  function toast(msg) {
    var t = $('toast'), was = !t.hidden && !t.classList.contains('is-out');
    t.textContent = msg; t.hidden = false;
    t.classList.remove('is-out');
    if (!was) { t.classList.remove('is-in'); void t.offsetWidth; t.classList.add('is-in'); } // replay the entrance
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.classList.remove('is-in'); t.classList.add('is-out');
      toastTimer = setTimeout(function () { t.hidden = true; t.classList.remove('is-out'); }, 170);
    }, 3200);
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
  var PLEX_STATE = { matched: 'On server · Plex matched it', unmatched: 'On server · Plex couldn’t match it', missing: 'On server · Plex hasn’t added it' };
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
      candidates: [], choice: 0, confirmed: false, episode: null
    };
  }

  function current(item) { return item.candidates[item.choice] || null; }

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
  var running = 0;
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
    running++; scheduleRender();
    var parsed = item.parsed;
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
        running--;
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
      running--; scheduleRender();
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
      running--; followVideo(item); scheduleRender();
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
    var problem = item.epProblem || (plexOrderIsWrong(linkedVideo(item) || item) ? plexDiffers(item) : '');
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
    remember('your pick for “' + item.name + '”');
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
        cardFrame(v, ce.card, 120).then(function (url) { if (url) kt.appendChild(el('img', { src: url, alt: '' })); });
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
  var showFilter = 'all', findText = '';
  function findHay(i) {
    if (i.kind === 'track') return (i.name + ' ' + i.relPath + ' ' + music.hay(i)).toLowerCase();
    var v = videoOf(i), c = current(v), ep = v.episode;
    return [i.name, i.relPath, c && c.title, ep && ep.name, ep && epCodeOf(ep)].filter(Boolean).join(' ').toLowerCase();
  }
  function shownItems() {
    return items.filter(function (i) {
      if (filter !== 'all' && !needsReview(i)) return false;
      if (showFilter !== 'all' && shelfKey(i) !== showFilter) return false;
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
    var year = c && c.year ? c.year : v.parsed.year;
    return { code: year ? String(year) : '', name: c ? c.title : v.parsed.title || item.name, quiet: true };
  }
  // Why a file needs you, in plain words (empty when it doesn't).
  function reasonFor(item) {
    if (item.kind === 'track') return dupeIds[item.id] ? 'Another file would get the same name.' : music.reasonFor(item);
    if (item.status === 'error') return item.needsKey ? 'Movies need a free TMDB key: add one in Settings.' : 'Couldn’t look this up. Try Again in the top bar.';
    if (item.status === 'nomatch') return 'Couldn’t find it. Open it to search by name.';
    if (dupeIds[item.id]) return 'Another file would get the same name.';
    if (!needsReview(item)) return '';
    var iss = item.kind === 'episode' && current(item) && issueFor(item);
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
          return el('button', { type: 'button', 'aria-pressed': mode === m[0] ? 'true' : 'false', text: m[1], onclick: function () { setNumbering(c, m[0]); } });
        }))
      ]);
    }
    // Split All: every file of this show that holds more than one episode gets one file per episode.
    var toSplit = tv ? sh.items.filter(function (i) { return !i.linkTo && splittable(i); }) : [];
    var splitBtn = toSplit.length > 1 ? el('button', { type: 'button', class: 'link-btn shelf-split', text: 'Split All (' + toSplit.length + ')', disabled: scanning ? 'disabled' : null,
      title: 'Give every episode in these ' + toSplit.length + ' files its own file. Shelf finds the gaps; nothing is cut until Rename Now.', onclick: function () { splitAll(toSplit); } }) : null;
    // Check All: every episode of this show with how Shelf knows it, on one page.
    var checkBtn = tv && c && !busy ? el('button', { type: 'button', class: 'link-btn shelf-check', text: 'Check All' + (check ? ' (' + check + ')' : ''),
      title: 'See every episode of ' + title + ' with its title card or what was heard, and say they’re right', onclick: function () { openReview(showIdKey(c)); } }) : null;
    // Missing Episodes (missingui.js): which episodes of this show you don't have, here or on your server.
    var missBtn = tv && c && !busy && window.ShelfMissingUI ? el('button', { type: 'button', class: 'link-btn shelf-check shelf-missing', text: 'Missing Episodes',
      title: 'See which episodes of ' + title + ' you don’t have yet (in this list and on your Plex server)', onclick: function () { window.ShelfMissingUI.open(showIdKey(c)); } }) : null;
    return el('div', { class: 'shelf-head' }, [shelfPoster(sh, 'shelf-poster'), el('div', { class: 'shelf-titles' }, [el('h3', { text: title }), meta, el('div', { class: 'shelf-links' }, [checkBtn, missBtn, splitBtn])]), ask]);
  }
  // ---------- Check All: every episode of a show at a glance, with how Shelf knows it ----------
  // Each file gets a card: the title card Shelf read (its picture), or the words it heard (the quote, the telling
  // words marked), or a plain "known by its file name"; the name it will get; and for a split, the moment of each
  // cut (the last frame before and the first after), which you can move earlier or later. "Right" settles a file,
  // "Fix…" opens Check Episodes, "Mark All Right" settles every one that can be. All keyboard-friendly.
  var rv = { ids: [], filter: 'all', lists: {}, focus: null };
  function rvVideos(showKey) {
    var vids = items.filter(function (i) { return i.kind === 'episode' && !i.linkTo && i.parsed.isVideo && current(i) && ['done', 'skipped'].indexOf(i.status) < 0; });
    if (showKey) vids = vids.filter(function (i) { return showIdKey(current(i)) === showKey; });
    var seen = shelves(items).reduce(function (a, sh) { return a.concat(sh.items); }, []);
    return vids.sort(function (a, b) { return seen.indexOf(a) - seen.indexOf(b); });
  }
  function openReview(showKey) {
    var vids = rvVideos(showKey);
    if (!vids.length) { toast('No TV episodes to check.'); return; }
    rv.ids = vids.map(function (v) { return v.id; }); rv.show = showKey || null; rv.filter = vids.some(needsReview) && vids.filter(needsReview).length < vids.length ? rv.filter : 'all';
    var shows = {}; vids.forEach(function (v) { var c = current(v); shows[showIdKey(c)] = c; });
    work('Getting the episodes ready…', function () {
      return Promise.all(Object.keys(shows).map(function (k) { return listFor(shows[k]).then(function (l) { rv.lists[k] = l; }, function () { rv.lists[k] = []; }); }));
    }).then(function () {
      var c0 = current(vids[0]);
      $('rvTitle').textContent = 'Check All';
      $('rvTitle').textContent = Object.keys(shows).length === 1 ? 'Check All: ' + c0.title : 'Check All';
      $('rvSub').textContent = 'Each episode with how Shelf knows it: the title card it read, what it heard, or just the file name. Anything wrong? Inspect… plays it so you can change it.';
      renderReview();
      var d = $('reviewSheet'); if (!d.open) d.showModal();
      setTimeout(function () { var first = $('rvBody').querySelector('.rv-card.is-need') || $('rvBody').querySelector('.rv-card'); if (first) first.focus(); }, 60);
    });
  }
  function rvList(v) { var c = current(v); return (c && rv.lists[showIdKey(c)]) || []; }
  // A picture from the video (only for videos on this computer that Shelf may look inside).
  function rvFrame(v, t, w, alt) {
    var img = el('img', { class: 'rv-img', alt: alt || '', loading: 'lazy' });
    var box = el('div', { class: 'rv-pic' }, [img]);
    if (!v.fullPath) { box.classList.add('is-none'); return box; }
    cardFrame(v, t, w).then(function (u) { if (u) { img.src = u; box.classList.add('is-in'); } else box.classList.add('is-none'); });
    return box;
  }
  function rvQuote(text, words) {
    var out = el('blockquote', { class: 'rv-quote' });
    var ws = (words || []).filter(Boolean);
    String(text || '').split(/(\s+)/).forEach(function (tok) {
      var w = P.heardWords(tok)[0];
      out.appendChild(w && ws.indexOf(w) >= 0 ? el('mark', { text: tok }) : document.createTextNode(tok));
    });
    return out;
  }
  // A picture from the video with what it is on it ("Title card · 1:08", "Heard at 0:31", "From the video · 1:00").
  function rvShot(v, t, label, alt) {
    return el('figure', { class: 'rv-proof is-card' }, [rvFrame(v, t, 480, alt), el('figcaption', { text: label + ' · ' + fmtClock(t) })]);
  }
  // Where to take a picture of an episode Shelf didn't see a title card of: where a card was read in this video if
  // any, else about a minute into its part of the video (where most cartoons' cards are), so there's always
  // something to recognise it by.
  function rvGuessT(v, e) {
    var es = (v.episode && v.episode.entries) || [], k = Math.max(0, es.findIndex(function (x) { return x.season === e.season && x.number === e.number; }));
    var secs = v.minutes ? v.minutes * 60 : 0, from = secs && es.length > 1 ? (secs * k) / es.length : 0;
    var read = (v.cards || []).filter(function (c) { return c.part === k && c.t != null && !c.heard; })[0];
    if (read) return read.t;
    return Math.round(from + (secs ? Math.min(60, (secs / Math.max(1, es.length)) * 0.15) : 60));
  }
  // How Shelf knows one episode of this file: → a picture from the video (never none, so you can always see which
  // episode it is) and what it read, heard or went by.
  function rvProof(v, e, proofs) {
    var p = proofs.filter(function (x) { return x.key === e.season + 'x' + e.number; })[0];
    if (p && p.heard) return el('div', { class: 'rv-proof-stack' }, [rvShot(v, p.t, 'Heard at', 'The moment this was said'), rvQuote(p.text, p.words)]);
    if (p) return rvShot(v, p.t, p.manual ? 'Title card you marked' : 'Title card', 'Title card of ' + e.name);
    var how = v.episode ? v.episode.how : '';
    var said = how === 'manual' ? 'You chose this episode.' : how === 'title' ? 'Matched by the episode title in its file name.' : how === 'date' ? 'Matched by the air date in its file name.'
      : how === 'card' || how === 'heard' ? 'Goes with the episode Shelf recognised next to it.' : 'Known only by its file name. Read Title Cards can check it.';
    if (!v.fullPath) return el('figure', { class: 'rv-proof is-none' }, [el('div', { class: 'rv-noproof', text: said })]);
    return el('div', { class: 'rv-proof-stack' }, [rvShot(v, rvGuessT(v, e), 'From the video', 'A moment from ' + e.name), el('div', { class: 'rv-noproof', text: said })]);
  }
  function rvNames(v) { return (splitOf(v) ? pieceNames(v) : [plexFor(v)]).filter(Boolean).map(function (p) { return p.file; }); }
  // A split's cut: the last frame before it and the first after, and buttons to move it.
  function rvCut(v, k) {
    var pcs = v.split.pieces, at = pcs[k].end;
    var move = function (d) {
      remember('moving cut ' + (k + 1) + ' of “' + v.name + '”', 'cut:' + v.id + ':' + k);
      var lo = pcs[k].start + 30, hi = pcs[k + 1].end - 30, t = Math.max(lo, Math.min(hi, pcs[k].end + d));
      pcs[k].end = t; pcs[k + 1].start = t; v.confirmed = true; renderReview(v.id); scheduleRender();
    };
    return el('div', { class: 'rv-cut' }, [
      el('div', { class: 'rv-cut-pics' }, [rvFrame(v, Math.max(0, at - 1), 320, 'Just before the cut'), rvFrame(v, at + 1, 320, 'Just after the cut')]),
      el('div', { class: 'rv-cut-row' }, [
        el('span', { class: 'rv-cut-at', text: 'Cut ' + (k + 1) + ' at ' + fmtClock(at) }),
        el('span', { class: 'flex' }),
        el('button', { type: 'button', class: 'pill small-pill', text: '◂ 2 s', title: 'Move the cut 2 seconds earlier', onclick: function () { move(-2); } }),
        el('button', { type: 'button', class: 'pill small-pill', text: '◂ ½ s', title: 'Move the cut half a second earlier', onclick: function () { move(-0.5); } }),
        el('button', { type: 'button', class: 'pill small-pill', text: '½ s ▸', title: 'Move the cut half a second later', onclick: function () { move(0.5); } }),
        el('button', { type: 'button', class: 'pill small-pill', text: '2 s ▸', title: 'Move the cut 2 seconds later', onclick: function () { move(2); } })
      ])
    ]);
  }
  // Settles one file as it's shown. → true when it changed something that needs the show worked out again.
  // Whether "Right" can settle it: not when Shelf has no episode for it, or it must be split first.
  function rvCanRight(v) { return !!(v.episode && !(v.episode.needsSplit && !v.split) && !v.showAmbiguous); }
  function rvRight(v) {
    var ep = v.episode;
    if (!rvCanRight(v)) return false;
    v.checked = true;
    if (!needsReview(v)) return false;
    if (ep && v.epBlock && !v.split) {
      var es = ep.entries && ep.entries.length ? ep.entries : [{ season: ep.season, number: ep.number, name: ep.name }];
      var last = es[es.length - 1];
      v.manualEp = { season: es[0].season, number: es[0].number, end: inRow(es) && last.number > es[0].number ? last.number : null, name: P.joinNames(es), entries: es.map(function (e) { return { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: e.card != null ? e.card : null }; }) };
    }
    v.confirmed = true;
    return true;
  }
  function rvSettle(vs) {
    remember(vs.length === 1 ? 'checking “' + vs[0].name + '”' : 'marking ' + vs.length + ' files right');
    var shows = {}, again = false;
    vs.forEach(function (v) { if (rvRight(v)) { again = true; var c = current(v); if (c) shows[showIdKey(c)] = c; } });
    var p = again ? Promise.all(Object.keys(shows).map(function (k) { return resolveShow(shows[k]); })) : Promise.resolve();
    return p.then(function () { render(); renderReview(); });
  }
  function rvCard(v) {
    var proofs = cardsForCached(v, rvList(v));
    var rows = episodeRows(v), need = needsReview(v), iss = issueFor(v);
    var names = rvNames(v);
    var eps = el('div', { class: 'rv-eps' }, rows.map(function (e) {
      return el('div', { class: 'rv-ep' }, [el('code', { text: epCode(e) }), el('b', { text: e.name || '' })]);
    }));
    var info = [eps,
      el('div', { class: 'rv-new', title: names.join('\n') + '\n\nNow: ' + v.name }, names.map(function (n) { return el('div', { text: n }); })),
      el('div', { class: 'rv-was', title: v.name, text: 'Now: ' + v.name })];
    if (need) info.push(el('p', { class: 'rv-why', text: !v.episode ? 'Shelf couldn’t tell which episode this is. Inspect… plays it so you can pick.' : v.epProblem || v.error || reasonFor(v) }));
    if (v.split) v.split.pieces.slice(0, -1).forEach(function (pc, k) { info.push(rvCut(v, k)); });
    var acts = [];
    if (iss && iss.kind === 'apart' && !v.split) iss.actions.forEach(function (a) {
      acts.push(el('button', { type: 'button', class: 'pill small-pill' + (acts.length ? '' : ' pill-primary'), text: a.label, onclick: function () { Promise.resolve(a.run()).then(function () { renderReview(v.id); }); } }));
    });
    else if (rvCanRight(v)) acts.push(el('button', { type: 'button', class: 'pill small-pill rv-right' + (need ? ' pill-primary' : ''), 'aria-pressed': !need && v.checked ? 'true' : 'false',
      text: !need && v.checked ? '✓ Checked' : need ? 'It’s Right' : 'Looks Right', title: 'This is right (Enter)', onclick: function () { rvSettle([v]).then(function () { renderReview(v.id); rvNext(v.id); }); } }));
    if (canLook(v)) acts.push(el('button', { type: 'button', class: 'pill small-pill rv-fix' + (acts.length ? '' : ' pill-primary'), text: 'Inspect…', title: 'Play it to see which episode it is, and change it (F)', onclick: function () { rvFix(v); } }));
    var proofsBox = el('div', { class: 'rv-proofs' + (rows.length > 1 ? ' is-many' : '') }, rows.map(function (e) { return rvProof(v, e, proofs); }));
    return el('article', { class: 'rv-card' + (need ? ' is-need' : ' is-ok') + (!need && v.checked ? ' is-checked' : '') + (rows.length > 1 || v.split ? ' is-wide' : ''), tabindex: '0', 'data-id': v.id, 'aria-label': rows.map(function (e) { return epCode(e) + ' ' + e.name; }).join(', ') + (need ? ', needs you' : ', ready') }, [
      proofsBox, el('div', { class: 'rv-info' }, info), el('div', { class: 'rv-acts' }, acts)
    ]);
  }
  function renderReview(onlyId) {
    var vids = rv.ids.map(itemById).filter(function (v) { return v && v.status !== 'done' && v.status !== 'skipped'; });
    var body = $('rvBody'), need = vids.filter(needsReview);
    $('rvAll').textContent = vids.length; $('rvNeed').textContent = need.length;
    document.querySelectorAll('#rvFilter [data-rv]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.rv === rv.filter ? 'true' : 'false'); });
    var settleable = vids.filter(function (v) { return needsReview(v) && rvCanRight(v); });
    // Episodes known only by their file name can be checked from here: Read Title Cards reads just those.
    var unread = rvUnread(vids);
    $('rvRead').hidden = !unread.length || scanning;
    $('rvRead').textContent = 'Read Title Cards (' + unread.length + ')';
    $('rvAllRight').textContent = 'Mark All Right (' + settleable.length + ')';
    $('rvAllRight').hidden = !settleable.length;
    // Only worth filtering when some need you and some don't.
    $('rvFilter').hidden = !need.length || need.length === vids.length;
    if ($('rvFilter').hidden) rv.filter = 'all';
    $('rvProgress').textContent = scanning ? 'Reading title cards…' : need.length ? need.length + (need.length === 1 ? ' needs you' : ' need you') : '✓ All ' + vids.length + ' ready';
    $('rvProgress').classList.toggle('is-busy', scanning);
    $('rvProgress').classList.toggle('is-need', !scanning && !!need.length);
    if (onlyId != null) {
      var old = body.querySelector('[data-id="' + onlyId + '"]'), v1 = itemById(onlyId);
      if (old && v1) { var fresh = rvCard(v1); old.replaceWith(fresh); return; }
    }
    var shown = rv.filter === 'need' ? need : vids;
    var keep = document.activeElement && document.activeElement.closest && document.activeElement.closest('.rv-card');
    var keepId = keep ? keep.dataset.id : null, top = body.scrollTop;
    body.replaceChildren.apply(body, shown.length ? shown.map(rvCard) : [el('p', { class: 'rv-empty', text: 'Nothing needs you here. ✓' })]);
    body.scrollTop = top;
    if (keepId) { var again = body.querySelector('[data-id="' + keepId + '"]'); if (again) again.focus({ preventScroll: true }); }
  }
  function rvNext(id) {
    var cards = Array.prototype.slice.call($('rvBody').querySelectorAll('.rv-card'));
    var k = cards.findIndex(function (c) { return c.dataset.id === String(id); });
    var next = cards.slice(k + 1).filter(function (c) { return c.classList.contains('is-need'); })[0] || cards[k + 1];
    if (next) { next.focus(); next.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  function rvFix(v) { $('reviewSheet').close(); openEditor(v); }
  function rvUnread(vids) { return vids.filter(function (v) { return !v.cards && canLook(v) && v.parsed.isVideo; }); }
  on('rvRead', 'click', function () {
    var vids = rvUnread(rv.ids.map(itemById).filter(Boolean));
    if (!vids.length || scanning) return;
    $('rvRead').hidden = true;
    var p = readCardsOf(vids, false);
    renderReview();
    p.then(function () { if ($('reviewSheet').open) renderReview(); });
  });
  on('rvDone', 'click', function () { $('reviewSheet').close(); });
  on('rvAllRight', 'click', function () {
    var vids = rv.ids.map(itemById).filter(function (v) { return v && needsReview(v) && rvCanRight(v); });
    rvSettle(vids).then(function () { toast('Marked ' + vids.length + ' right.'); });
  });
  document.querySelectorAll('#rvFilter [data-rv]').forEach(function (b) { b.addEventListener('click', function () { rv.filter = b.dataset.rv; renderReview(); }); });
  $('rvBody').addEventListener('keydown', function (e) {
    var card = e.target.closest && e.target.closest('.rv-card');
    if (!card || e.target !== card) return;
    var cards = Array.prototype.slice.call($('rvBody').querySelectorAll('.rv-card')), k = cards.indexOf(card);
    var go = function (n) { var c = cards[Math.max(0, Math.min(cards.length - 1, n))]; if (c) { c.focus(); c.scrollIntoView({ block: 'nearest' }); } };
    // Across a row of the grid with ← →, down a column with ↑ ↓.
    var cols = Math.max(1, Math.round($('rvBody').clientWidth / (card.offsetWidth + 14)));
    if (e.key === 'ArrowRight' || e.key === 'j') { e.preventDefault(); go(k + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'k') { e.preventDefault(); go(k - 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); go(k + cols); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(k - cols); }
    else if (e.key === 'Enter' || e.key === 'y') { e.preventDefault(); var b = card.querySelector('.rv-right, .rv-acts .pill-primary'); if (b) b.click(); }
    else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); var v = itemById(card.dataset.id); if (v && canLook(v)) rvFix(v); }
  });
  function setNumbering(c, mode) { numbering[showIdKey(c)] = mode; work('Working out the episodes…', function () { return resolveShow(c); }).then(render, workErr); }

  // ---------- Shows on the left: pick one to see just its files ----------
  function renderShows() {
    var nav = $('shows'), all = shelves(items);
    if (showFilter !== 'all' && !all.some(function (s) { return s.key === showFilter; })) showFilter = 'all';
    nav.hidden = all.length < 2;
    $('stage').classList.toggle('one-show', showFilter !== 'all' || all.length === 1);
    if (nav.hidden) return;
    var line = function (key, swatch, name, sub, count, attn) {
      var on = showFilter === key;
      return el('button', { type: 'button', class: 'show-item', 'aria-current': on ? 'true' : 'false', 'data-show': key, title: name,
        onclick: function () { if (showFilter === key) return; showFilter = key; render(); entrance(); } }, [
        swatch,
        el('span', { class: 'show-text' }, [el('span', { class: 'show-name', text: name }), el('span', { class: 'show-sub' + (attn ? ' attn' : ''), text: sub })]),
        attn ? el('span', { class: 'show-dot', 'aria-label': attn + ' need you' }) : el('span', { class: 'show-count', text: String(count) })
      ]);
    };
    var subFor = function (its) {
      var a = its.filter(needsReview).length, busy = its.some(function (i) { return i.status === 'matching' || i.status === 'pending'; });
      return a ? a + (a === 1 ? ' needs you' : ' need you') : busy ? 'Looking up…' : its.length + (its.length === 1 ? ' file' : ' files');
    };
    var attnAll = items.filter(needsReview).length;
    var hasMusic = all.some(function (s) { return isAlbum(s.key); });
    nav.replaceChildren.apply(nav, [el('span', { class: 'shows-k', text: hasMusic ? 'Your library' : 'Your shows' }),
      line('all', el('span', { class: 'show-swatch all', 'aria-hidden': 'true' }, [svgIcon(['M4 7h16', 'M4 12h16', 'M4 17h10'])]), 'All files', subFor(items), items.length, attnAll)]
      .concat(all.map(function (s) { return line(s.key, shelfPoster(s, 'show-swatch'), shelfTitle(s), subFor(s.items), s.items.length, s.items.filter(needsReview).length); })));
  }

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
      reason ? el('span', { class: 'r-file reason', text: reason, title: item.relPath }) : el('span', { class: 'r-file', text: item.name, title: item.relPath + (item.size ? ' · ' + fmtSize(item.size) : '') })
    ]);
    motionRow(item, row, reason);
    if (item.scan === 'reading') row.classList.add('is-scanning');
    if (item.scan === 'queued') row.classList.add('is-queued');
    if (item.scan === 'done') row.classList.add('scan-flash');
    rowCache[item.id] = { sig: sig, node: row };
    return row;
  }

  // ---------- Needs you: the one thing to settle, as a plain question with its answers ----------
  // It follows the file you've selected when that one needs you, else the first one in the list; keys 1–9
  // answer, N goes to the next one, E opens Check Episodes.
  var needsShownId = null, needsAnswers = [], needsOrder = [];
  function needsList() { return displayOrder().filter(function (i) { return needsReview(i) && !(i.parsed.isSubtitle && i.linkTo); }); }
  function questionFor(item) {
    if (item.kind === 'track' && !dupeIds[item.id]) return music.question(item);
    var v = videoOf(item), c = current(v), name = c ? c.title : item.parsed.title || item.name;
    var drawer = function (focusSearch) { return function () { select(item.id); openDrawer(); if (focusSearch) setTimeout(function () { $('searchInput').focus(); }, 60); }; };
    if (dupeIds[item.id]) {
      var twin = items.filter(function (o) { return o !== item && dupeIds[o.id] && targetsOf(o).some(function (k) { return targetsOf(item).indexOf(k) >= 0; }); })[0];
      return { title: 'Two files would get the same name', text: (twin ? '“' + twin.name + '” would be named the same. ' : '') + 'Pick a different match for one of them, or take one off the list. Nothing is renamed until it’s settled.',
        actions: [{ label: 'Take This One Off the List', run: function () { select(item.id); $('removeBtn').click(); } }].concat(twin ? [{ label: 'Show the Other One', link: true, run: function () { select(twin.id); } }] : []) };
    }
    if (item.status === 'error' && item.needsKey) return { title: 'Movies need a TMDB key', text: 'It’s free from themoviedb.org and takes a minute. Shelf keeps it encrypted on this PC and only ever sends it to TMDB.',
      actions: [{ label: 'Add a Key…', run: function () { openSettings('keys', 'keyInput'); } }] };
    if (item.status === 'error') return { title: 'Couldn’t look up “' + (item.parsed.title || item.name) + '”', text: 'Check that this PC is online, then try again.', actions: [{ label: 'Try Again', run: retryFailed }] };
    if (item.status === 'nomatch') return { title: 'Shelf couldn’t find “' + (item.parsed.title || item.name) + '”', text: 'Search for it by name. A typo or an extra word in the file name is the usual reason.',
      actions: [{ label: 'Search by Name…', run: drawer(true) }] };
    if (item.showAmbiguous && !item.confirmed) {
      return { title: 'Which ' + (item.kind === 'movie' ? 'movie' : 'show') + ' is this?', text: 'A few have this name. Pick the one this file is.',
        actions: item.candidates.slice(0, 3).map(function (cd, idx) { return { label: cd.title + (cd.year ? ' (' + cd.year + ')' : ''), run: function () { choose(item, idx); } }; })
          .concat([{ label: 'Something Else…', link: true, run: drawer(true) }]) };
    }
    if (v.kind === 'episode' && c && v.segmented && !v.numberSure) {
      return { title: 'Is each ' + c.title + ' file one cartoon, or a half-hour?', text: 'Cartoon shows air two or three short cartoons in each half-hour. Tell Shelf how your files are cut, and it numbers every one of them right.',
        actions: [{ label: 'One Cartoon', run: function () { setNumbering(c, 'segments'); } }, { label: 'A Half-Hour', run: function () { setNumbering(c, 'halfhours'); } }] };
    }
    var iss = v.kind === 'episode' && c ? issueFor(item) : null;
    if (iss) {
      var acts = iss.actions.filter(function (a) { return !/^Inspect/.test(a.label); }).map(function (a) { return { label: a.label, run: a.run, link: a.link, title: a.title }; });
      // "Which episodes are in this file?": what Shelf thinks comes first, to keep with one key.
      var mine = iss.kind === 'check' ? episodeRows(v, item) : [];
      if (mine.length) {
        acts.unshift({ label: epCode(mine[0]) + (mine.length > 1 ? '–E' + pad2(mine[mine.length - 1].number) : '') + ' ' + P.joinNames(mine), hint: 'Shelf’s pick',
          run: function () { useEntries(v, mine.map(function (e) { return Object.assign({}, e); }), 'Saved: ' + P.joinNames(mine) + '.'); } });
      }
      return { title: iss.kind === 'single' && v.episode ? v.episode.name + ': one long episode, or two?' : iss.title, text: iss.text, actions: acts, picks: iss.kind === 'check' };
    }
    var label = rowParts(item).code ? rowParts(item).code + ' ' + rowParts(item).name : name;
    return { title: 'Is this ' + label + '?', text: 'Shelf isn’t sure. ' + (item.kind === 'movie' ? 'If it’s right, say so; if not, search for the right one.' : 'Check the episode, and change it if it’s wrong.'),
      actions: [{ label: 'Yes, That’s Right', run: function () { choose(item, item.choice); } }, { label: 'Change…', run: drawer(item.kind === 'movie') }], picks: item.kind === 'episode' };
  }
  function renderNeeds() {
    var box = $('needs'), list = needsList();
    var old = document.querySelector('.row-item.is-asked');
    if (old) old.classList.remove('is-asked');
    if (!list.length) {
      needsAnswers = []; needsOrder = [];
      if (!box.hidden) { var a = move(box, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.98)' }], { duration: 180, easing: EASE_IN }); if (a) a.onfinish = function () { if (!needsList().length) box.hidden = true; }; else box.hidden = true; }
      needsShownId = null;
      return;
    }
    var sel = itemById(selectedId);
    var item = sel && list.indexOf(sel) >= 0 ? sel : list.filter(function (i) { return i.id === needsShownId; })[0];
    if (!item) { // the one it was asking about is settled: on to the one after it
      var was = needsOrder.indexOf(needsShownId);
      item = was < 0 ? list[0] : needsOrder.slice(was + 1).concat(needsOrder.slice(0, was)).map(itemById).filter(function (i) { return i && list.indexOf(i) >= 0; })[0] || list[0];
    }
    needsOrder = list.map(function (i) { return i.id; });
    var askedRow = document.querySelector('.row-item[data-id="' + item.id + '"]');
    if (askedRow) askedRow.classList.add('is-asked');
    var at = list.indexOf(item), q = questionFor(item), v = videoOf(item);
    var answers = q.actions.slice();
    var paint = function () {
      needsAnswers = answers.filter(function (a) { return !a.link; });
      var keyed = 0;
      var btns = answers.map(function (a) {
        var key = a.link ? '' : String(++keyed);
        return el('button', { type: 'button', class: 'answer' + (a.link ? ' link' : keyed === 1 && !a.link ? ' primary' : ''), title: a.title || (key ? 'Press ' + key : ''), onclick: function () { a.run(); } },
          [el('span', { text: a.label })].concat(a.hint ? [el('em', { class: 'hint', text: a.hint })] : [], key && keyed <= 9 ? [el('kbd', { text: key })] : []));
      });
      if (canLook(v) && v.parsed.isVideo && v.kind === 'episode' && !scanning) btns.push(el('button', { type: 'button', class: 'answer link', title: 'Play the video and see for yourself (E)', onclick: function () { select(item.id); openEditor(item); } }, [el('span', { text: 'Inspect…' }), el('kbd', { text: 'E' })]));
      actions.replaceChildren.apply(actions, btns);
      box.classList.toggle('is-wide', btns.length > 3 || answers.reduce(function (n, a) { return n + a.label.length; }, 0) > 34);
    };
    // (A small warning mark until there's a picture: the title card it's about, the album cover, or the poster.)
    var thumb = el('div', { class: 'needs-thumb is-icon', 'aria-hidden': 'true' }, [svgIcon(['M12 8v5', 'M12 16.5v.01', 'M10.3 3.9L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'])]);
    var showPic = function (img, poster) { thumb.classList.remove('is-icon'); thumb.classList.toggle('poster', !!poster); thumb.replaceChildren(img); };
    var card = v.episode && (v.episode.entries || []).filter(function (e) { return e.card != null; })[0];
    if (item.kind === 'track') { var mc = music.coverUrl(item); if (mc) mc.then(function (url) { if (url) showPic(el('img', { src: url, alt: '' }), true); }); }
    else if (card && v.fullPath) cardFrame(v, card.card, 240).then(function (url) { if (url) showPic(el('img', { src: url, alt: '' })); });
    else if (current(v) && current(v).poster && settings.posters) {
      var warn = thumb.firstChild, pimg = el('img', { src: current(v).poster, alt: '', referrerpolicy: 'no-referrer' });
      pimg.addEventListener('error', function () { thumb.classList.remove('poster'); thumb.classList.add('is-icon'); thumb.replaceChildren(warn); });
      showPic(pimg, true);
    }
    var actions = el('div', { class: 'needs-actions' });
    var go = function (d) { var nx = list[(at + d + list.length) % list.length]; needsShownId = nx.id; select(nx.id); };
    var nav = list.length < 2 ? null : el('span', { class: 'needs-nav', 'aria-label': 'Question ' + (at + 1) + ' of ' + list.length }, [
      el('button', { type: 'button', 'aria-label': 'Previous', title: 'Previous', onclick: function () { go(-1); } }, [svgIcon('M15 6l-6 6 6 6')]),
      el('span', { class: 'pos', text: (at + 1) + ' of ' + list.length }),
      el('button', { type: 'button', 'aria-label': 'Next (N)', title: 'Next (N)', onclick: function () { go(1); } }, [svgIcon('M9 6l6 6-6 6')])
    ]);
    var meta = [item.kind === 'track' ? item.relPath.split('/').slice(-2).join(' / ') : item.name, v.minutes ? Math.round(v.minutes) + ' min' : ''].filter(Boolean).join(' · ');
    var changed = needsShownId !== item.id || box.hidden;
    box.replaceChildren(thumb, el('div', { class: 'needs-body' }, [el('div', { class: 'needs-q', text: q.title }), el('div', { class: 'needs-text', text: q.text }),
      el('div', { class: 'needs-foot' }, [el('span', { class: 'needs-file', text: meta, title: item.relPath }), nav].filter(Boolean))]), actions);
    paint();
    // The likeliest answers from the show's own episode list, as one-key answers too.
    if (q.picks && current(v) && !v.split) {
      listFor(current(v)).then(function (eps) {
        if (needsShownId !== item.id) return;
        var picks = quickPicks(v, episodeRows(v, item), eps).slice(0, Math.max(0, 4 - answers.filter(function (a) { return !a.link; }).length));
        picks.forEach(function (p) { answers.splice(answers.length - (answers.length && answers[answers.length - 1].link ? 1 : 0), 0, { label: p.label, hint: p.hint, run: function () { usePickEntries(item, p); } }); });
        if (picks.length) paint();
      }, function () {});
    }
    var wasHidden = box.hidden;
    box.hidden = false;
    needsShownId = item.id;
    if (wasHidden) move(box, [{ opacity: 0, transform: 'translateY(-6px) scale(0.99)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: EASE_OUT });
    else if (changed) [].slice.call(box.children, 1).forEach(function (n, i) { move(n, [{ opacity: 0, transform: 'translateX(14px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: i * 30, easing: EASE_OUT, fill: 'backwards' }); });
  }
  function answerNeeds(k) {
    var a = needsAnswers[k];
    if (!a || $('needs').hidden) return false;
    a.run();
    return true;
  }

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

  function renderInspector() {
    var item = itemById(selectedId);
    if (!item) drawerOpen = false;
    $('inspector').hidden = !item || !drawerOpen;
    if (!item || !drawerOpen) return;
    var isTrack = item.kind === 'track';
    $('inspMusic').hidden = !isTrack; $('searchForm').hidden = isTrack;
    if (isTrack) { renderTrackInspector(item); return; }
    var c = current(item);
    var title = c ? c.title : (item.parsed.title || item.name);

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
    errBox.hidden = !item.error || !!src1.split || !!(src1.episode && (src1.episode.needsSplit || item.epBlock)) || item.status === 'done' || !!(item.kind === 'episode' && current(item) && issueFor(item));
    errBox.textContent = item.error;
    if (item.status === 'error' && !item.needsKey) {
      errBox.appendChild(document.createTextNode(' '));
      errBox.appendChild(el('button', { type: 'button', class: 'link-btn', style: 'padding:0', text: 'Try Again', onclick: retryFailed }));
    }
    if (item.needsKey) {
      errBox.appendChild(document.createTextNode(' '));
      errBox.appendChild(el('button', { type: 'button', class: 'link-btn', style: 'padding:0', text: 'Add a Key…', onclick: function () { openSettings('keys', 'keyInput'); } }));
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
      var rowsEp = episodeRows(src0, item);
      var how = src0.split ? 'split' : src0.episode ? src0.episode.how : '';
      var sure = !item.epBlock && (item.status === 'matched' || item.confirmed);
      var many = rowsEp.length > 1 || !!src0.split;
      document.querySelectorAll('#epCount button').forEach(function (b) { b.setAttribute('aria-pressed', (b.dataset.count === 'more') === many ? 'true' : 'false'); b.disabled = item.status === 'done'; });
      $('epAdd').hidden = !many || !!src0.split || item.status === 'done';
      rowsEp.forEach(function (e, i) {
        var thumb = null;
        if (e.card != null && src0.fullPath) {
          thumb = el('button', { type: 'button', class: 'ep-thumb', title: 'The title card Shelf read (' + fmtClock(e.card) + '). Click to inspect it.', onclick: function () { openEditor(item); } });
          cardFrame(src0, e.card, 240).then(function (url) { if (url) thumb.appendChild(el('img', { src: url, alt: 'Title card' })); });
        }
        var row = el('div', { class: 'ep-card-row' + (thumb ? ' has-thumb' : ''), 'data-part': src0.split || rowsEp.length > 1 ? i % 2 : '' }, [
          thumb,
          el('span', { class: 'ep-card-txt' }, [
            el('span', { class: 'ep-card-code', text: 'S' + pad2(e.season) + 'E' + pad2(e.number) }),
            el('span', { class: 'ep-card-name', text: e.name || '(no title listed)', title: e.name || '' })
          ]),
          src0.split ? null : el('button', { type: 'button', class: 'ep-change', 'data-opens-browser': '1', id: i === 0 ? 'changeEp' : null, text: 'Change…', title: 'Pick a different episode from the show’s list', onclick: function (ev) { changeEntry(src0, i, ev.currentTarget); } }),
          !src0.split && rowsEp.length > 1 ? el('button', { type: 'button', class: 'ep-remove', 'aria-label': 'Remove ' + (e.name || 'this episode'), title: 'Not in this file: remove it', text: '✕', onclick: function () { removeEntry(src0, i); } }) : null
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
      var iss = issueFor(item);
      var scanMissed = cardScanMissed(src0);
      paintQuickPicks(item, src0, rowsEp);
      $('inspEpWhy').textContent = scanMissed
        ? (how === 'title' ? why + ' Read Title Cards couldn’t find a readable title card or match dialogue here.'
          : how === 'half' ? 'No title card in this video. The file next to it has it, and only part of the episode: this is most likely the other half.'
          : how === 'length' ? 'Read Title Cards couldn’t identify a title card or dialogue here — suggested by the video’s length. Try Deep Scan or Inspect… to check.'
          : 'Read Title Cards couldn’t identify a title card or dialogue here — falling back to the file name. Try Deep Scan or Inspect… to check the video.')
        : why + (iss || sure || how === 'split' || how === 'manual' || how === 'card' || how === 'heard' ? '' : src0.segmented ? ' To be sure, use Read Title Cards or Deep Scan.' : ' Not sure? Check Episodes… shows you the video.');
      $('inspEpWhy').className = 'ep-why' + (!scanMissed && /^✓|^✂/.test(why) ? ' is-sure' : '');
      var badge = $('inspEpBadge');
      badge.textContent = iss ? 'Needs a look' : src0.split ? 'Split' : scanMissed && how !== 'title' && how !== 'half' ? 'No card found' : /^✓/.test(why) ? 'Sure' : 'Probably';
      badge.className = 'ep-badge ' + (iss || (scanMissed && how !== 'title') ? 'warn' : /^✓|^✂/.test(why) ? 'ok' : 'maybe');
      $('checkEps').hidden = !canLook(src0) || !src0.parsed.isVideo;
      $('checkEps').textContent = src0.split ? 'Edit Split…' : 'Inspect…';
      $('checkEps').disabled = scanning;
      $('clearSplit').hidden = !src0.split;
      var canSplit = splittable(item);
      $('splitRow').hidden = !canSplit;
      if (canSplit) { $('splitNow').textContent = 'Split into ' + rowsEp.length + ' Files'; $('splitNow').disabled = scanning; }
      // Deep Scan: always there for a TV video (you decide when it's worth it).
      $('deepScan').hidden = !canDeep(item);
      $('deepScan').disabled = scanning || item.status === 'done';
    }
    // The problem card.
    var iss1 = showEp ? issueFor(item) : null, issBox = $('inspIssue');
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
    fact('Type', item.parsed.isSubtitle ? 'Subtitle' : item.kind === 'episode' ? 'TV Episode' : 'Movie');
    if (c) {
      var link = c.url ? el('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', text: c.source }) : el('span', { text: c.source });
      fact('Source', el('span', {}, [link]));
      var col = c.score >= 78 ? 'var(--green)' : 'var(--orange)';
      fact('Confidence', el('span', {}, [el('span', { class: 'bar' }, [el('i', { style: 'width:' + c.score + '%;background:' + col })]), c.score + '%']));
    }
    var src = linkedVideo(item) || item;
    if (src.minutes) fact('Length', Math.round(src.minutes) + ' min');
    if (src.plexSays) fact('In Plex', 'Shown as ' + plexSaysCode(src) + (src.plexSays.title ? ' “' + src.plexSays.title + '”' : '') + (src.plexFixed ? ' (order changed)' : ''));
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

    renderSound(item);

    $('searchKind').value = item.kind;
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
    wantSound(items);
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
    var tvVids = tvVideos();
    $('autoMode').hidden = !tvVids.length;
    $('autoMode').disabled = scanning;
    $('autoMode').querySelector('.lbl').textContent = scanning ? 'Reading…' : 'Read Title Cards';
    $('autoMode').title = scanning ? 'Shelf is reading title cards right now' : 'Look at the title card inside each of your ' + tvVids.length + ' TV video' + (tvVids.length === 1 ? '' : 's') + ' to see which episodes it really holds. Shelf asks first.';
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
      if (review) { stx.appendChild(document.createTextNode(' · ')); stx.appendChild(el('span', { class: 'attn', text: review.toLocaleString() + (review === 1 ? ' needs you' : ' need you') })); }
    }
    document.querySelectorAll('#filterSeg button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.filter === filter ? 'true' : 'false'); });
    paintDest();

    if (has) { renderShows(); renderList(); renderNeeds(); renderInspector(); }
    else { drawerOpen = false; $('inspector').hidden = true; $('shows').hidden = true; $('needs').hidden = true; showFilter = 'all'; }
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
  on('destBtn', 'click', function () { openSheet('rename'); });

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
    renderNeeds();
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

  // ---------- Sheets ----------
  function openSheet(name) {
    var d = $(name + 'Sheet');
    if (name === 'rename') prepareRename();
    if (name === 'settings') {
      $('keyInput').value = settings.tmdbKey;
      $('optIds').checked = settings.movieIds;
      $('optShowYear').checked = settings.showYear;
      $('acoustInput').value = settings.acoustKey || '';
      $('optCover').value = settings.musicCover; $('optShrinkFormat').value = settings.musicShrinkFormat; $('optMusicYear').checked = settings.musicYear !== false; $('optGenres').checked = !!settings.musicGenres;
      $('optQuality').checked = settings.quality;
      $('optShowIds').checked = settings.showIds;
      $('optAutoSplit').checked = settings.autoSplit !== false;
      $('optSplitEvery').checked = !!settings.splitEvery;
      $('optAudioLang').value = settings.audioLang; $('optAudioRule').value = settings.audioRule;
      $('optAutoDeep').checked = settings.autoDeep !== false;
      $('optOrder').value = settings.order;
      $('tvdbInput').value = settings.tvdbKey;
      $('tvdbPinInput').value = settings.tvdbPin;
      syncOrderHelp();
      $('optPosters').checked = settings.posters;
      syncGpu();
      $('keyStatus').textContent = 'Only ever sent to TMDB.';
      $('setSearch').value = ''; findSetting('');
      showSetPage(setPage);
      syncKeyStates(); syncNames(); syncIconPicker();
    }
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  }

  var MODE_HELP = {
    move: 'Originals move into your library.',
    copy: 'Originals stay where they are; copies go into your library.',
    link: 'No extra disk space. Great for files you keep seeding. Library must be on the same drive.'
  };

  function readyItems() { return items.filter(isReady); }

  // Undo covers the last rename here or on your Plex server.
  function canUndoAny() {
    return Promise.all([native.canUndo(), native.plexLibraryCanUndo ? native.plexLibraryCanUndo() : false]).then(function (a) { return a[0] || a[1]; });
  }

  function prepareRename() {
    refreshDupes();
    var r = readyItems();
    var movies = r.filter(function (i) { return i.kind === 'movie'; }).length;
    var songs = r.filter(function (i) { return i.kind === 'track'; }).length;
    var eps = r.length - movies - songs;
    var waiting = items.filter(needsReview).length;
    $('renameTitle').textContent = 'Rename ' + r.length + ' file' + (r.length === 1 ? '' : 's') + '?';
    $('renameSummary').textContent =
      [movies ? movies + ' movie file' + (movies === 1 ? '' : 's') : '', eps ? eps + ' TV file' + (eps === 1 ? '' : 's') : '', songs ? songs + ' music file' + (songs === 1 ? '' : 's') : ''].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1') +
      ' will get Plex names.' + (waiting ? ' ' + waiting + ' still need' + (waiting === 1 ? 's' : '') + ' a look and will be left alone.' : '') +
      (function () {
        var sp = r.filter(function (i) { return i.split; }); // videos only (subtitles follow along)
        if (!sp.length) return '';
        var pieces = sp.reduce(function (t, i) { return t + i.split.pieces.length; }, 0);
        var subsOfSplit = items.filter(function (i) { return i.parsed.isSubtitle && i.linkTo && linkedVideo(i) && linkedVideo(i).split && isReady(linkedVideo(i)); });
        var cut = subsOfSplit.filter(isReady).length, left = subsOfSplit.length - cut;
        return ' ' + sp.length + ' video' + (sp.length === 1 ? '' : 's') + ' will be split into ' + pieces + ' files (no re-encoding; originals are kept).' +
          (cut ? ' ' + cut + ' subtitle file' + (cut === 1 ? '' : 's') + ' will be split to match.' : '') +
          (left ? ' ' + left + ' picture subtitle' + (left === 1 ? '' : 's') + ' (IDX/SUB) can’t be split and will be left alone.' : '');
      })();
    syncMode();
    var onServer = r.filter(function (i) { return i.remote; }).length, local = r.length - onServer;
    if (onServer) {
      var cutThere = r.filter(function (i) { return i.remote && i.split; }).length;
      $('renameSummary').textContent += ' ' + onServer + ' file' + (onServer === 1 ? ' is' : 's are') + ' on your Plex server and will be renamed there, then Plex rescans.' +
        (cutThere ? ' ' + cutThere + ' of them will be split there: each is read over SSH, cut on this PC (no re-encoding), and its pieces sent back and checked. The originals are kept on the server.' : ' Nothing is copied.');
    }
    // Videos with a loud start (a channel's logo): turned down, unless you say not to.
    var qs = r.filter(function (i) { return i.loudStart && !i.remote && i.fullPath; });
    $('renameQuietRow').hidden = !qs.length || settings.mode === 'link';
    if (qs.length) {
      $('renameQuiet').checked = settings.quietStarts !== false;
      $('renameQuietLabel').textContent = 'Turn down the loud start of ' + qs.length + ' video' + (qs.length === 1 ? '' : 's');
      $('renameQuietHelp').textContent = 'A logo before the episode much louder than the show (like Nickelodeon’s) is brought down to the show’s level. Only the sound changes. ' +
        (settings.mode === 'move' ? 'The originals go to the Recycle Bin.' : 'Your originals stay as they are.');
    }
    // Videos whose sound tracks change (your language first, others removed, one added).
    var sn = r.filter(function (i) { return soundPlanFor(i); });
    $('renameSoundRow').hidden = !sn.length;
    if (sn.length) {
      $('renameSound').checked = settings.soundOn !== false;
      var only = settings.audioRule === 'only', ln = langLabel(settings.audioLang);
      var mine = sn.filter(function (i) { return i.soundPick; }).length;
      $('renameSoundLabel').textContent = mine === sn.length ? 'Change the sound tracks you picked (' + sn.length + ' video' + (sn.length === 1 ? ')' : 's)')
        : (only ? 'Keep only ' + ln + ' sound' : ln + ' sound plays first') + ' in ' + sn.length + ' video' + (sn.length === 1 ? '' : 's');
      $('renameSoundHelp').textContent = 'A new copy with the sound tracks changed: nothing is re-encoded, so it’s quick and loses nothing. ' +
        (settings.mode === 'move' ? 'The originals go to the Recycle Bin.' : 'Your originals stay as they are.');
    }
    // Lossless songs: offer to make them smaller, with what it saves.
    var sh = music.shrinkable(r);
    $('renameShrinkRow').hidden = !sh.count;
    if (sh.count) {
      var fmt = settings.musicShrinkFormat === 'opus' ? 'Opus' : 'Ogg Vorbis';
      $('renameShrink').checked = !!settings.musicShrink;
      $('renameShrinkLabel').textContent = 'Make ' + sh.count + ' lossless song' + (sh.count === 1 ? '' : 's') + ' smaller (' + fmt + ')';
      $('renameShrinkHelp').textContent = 'About ' + fmtSize(sh.before) + ' → ' + fmtSize(sh.after) + '. Sounds the same. ' + (settings.mode === 'move' ? 'The originals go to the Recycle Bin.' : 'Your originals stay as they are.');
    }
    // Videos: offer to make them smaller, with the choices (quality, format, size, file type) under the switch.
    var vs = r.filter(canShrinkVideo);
    $('renameSmallerRow').hidden = !vs.length || settings.mode === 'link';
    $('renameSmallerOpts').hidden = $('renameSmallerRow').hidden || !settings.videoSmaller;
    if (vs.length) {
      $('renameSmaller').checked = !!settings.videoSmaller;
      $('smQuality').value = settings.smallerLevel; $('smCodec').value = settings.smallerCodec;
      $('smHeight').value = String(settings.smallerHeight); $('smContainer').value = settings.smallerContainer;
      var bytes = vs.reduce(function (t, i) { return t + (i.size || 0); }, 0);
      $('renameSmallerLabel').textContent = 'Make ' + vs.length + ' video' + (vs.length === 1 ? '' : 's') + ' smaller';
      $('renameSmallerHelp').textContent = (bytes ? fmtSize(bytes) + ' now. ' : '') + 'Re-made at the quality you pick (measured on moments of each video first), checked, and kept only if it comes out smaller. ' +
        (settings.mode === 'move' ? 'The originals go to the Recycle Bin.' : 'Your originals stay as they are.');
      smallerNote();
    }
    native.getLibrary().then(function (lib) { $('libPath').textContent = lib || (local ? 'Not chosen yet' : 'Not needed for files on your server'); $('libPath').classList.toggle('is-empty', !lib); $('openLib').hidden = !lib; $('renameNow').disabled = !r.length || (!lib && local > 0); });
    canUndoAny().then(function (yes) { $('undoNow').hidden = !yes; });
    $('renameNow').textContent = 'Rename ' + r.length + ' Now';
    if (window.ShelfSend) {
      $('renameSend').checked = window.ShelfSend.autoSend();
      $('renameSendHelp').textContent = window.ShelfSend.ready() ? 'Straight to your server, checked, in the right folders' : 'Finish setting up your Plex server first (pick its folders)';
      $('renameSend').disabled = !window.ShelfSend.ready();
    }
  }

  // Videos Rename Now can make smaller: on this PC, not split, not hard-linked.
  function canShrinkVideo(i) { return !!(i.fullPath && !i.remote && i.parsed && i.parsed.isVideo && !splitOf(i)); }
  function smallerFor(i) {
    return settings.videoSmaller && settings.mode !== 'link' && canShrinkVideo(i)
      ? { codec: settings.smallerCodec, level: settings.smallerLevel, height: Number(settings.smallerHeight) || 0, container: settings.smallerContainer } : null;
  }
  // What the choices mean on this PC: how long it takes, and AV1 only on cards that can make it.
  var smEnc = null;
  function smallerNote() {
    var paint = function (e) {
      if (e) smEnc = e;
      var known = smEnc || {};
      var av1 = $('smCodec').querySelector('option[value=av1]');
      av1.disabled = !known.av1; av1.textContent = known.av1 ? 'AV1' : 'AV1 (needs an RTX 40-series card)';
      if (smEnc && !known.av1 && settings.smallerCodec === 'av1') { settings.smallerCodec = 'hevc'; save('smallerCodec', 'hevc'); $('smCodec').value = 'hevc'; }
      var gpu = !!known[settings.smallerCodec];
      var bits = [];
      if (smEnc) bits.push(gpu ? 'Made on your graphics card' + (known.gpu ? ' (' + known.gpu + ')' : '') + ': about a minute or two per episode.' : 'No graphics card here can make this, so the processor does: slow (about as long as each video plays, or longer).');
      if (settings.smallerCodec === 'h264') bits.push('H.264 plays everywhere but needs more space than HEVC for the same look.');
      if (settings.smallerCodec === 'av1') bits.push('AV1 is the smallest, but older TVs and phones make Plex convert it as it plays.');
      if (Number(settings.smallerHeight)) bits.push('Only videos bigger than ' + settings.smallerHeight + 'p are made smaller in size; the rest keep theirs.');
      $('smNote').textContent = bits.join(' ');
    };
    paint(null);
    if (!smEnc) native.vcEncoders().then(paint).catch(function () {});
  }
  function smallerWords(item, r) {
    var w = [];
    if (r.smaller) w.push('Made smaller: ' + fmtSize(r.smaller.before) + ' → ' + fmtSize(r.smaller.after) + ' (' + Math.round((1 - r.smaller.after / r.smaller.before) * 100) + '% less).');
    else w.push('Not made smaller: it was already about as small as it can be at that quality, so it went in as it was.');
    if (r.quieted) w.push('Its loud start was turned down ' + Math.abs(r.quieted) + ' dB.');
    if (r.retracked) w.push(soundWords(item, soundFor(item)) + '.');
    if (r.trashed) w.push('The original is in the Recycle Bin.');
    return w.join(' ');
  }

  function syncMode() {
    document.querySelectorAll('#modeSeg button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.mode === settings.mode ? 'true' : 'false'); });
    $('modeHelp').textContent = MODE_HELP[settings.mode];
  }

  // ---------- Events ----------
  function on(id, ev, fn) { $(id).addEventListener(ev, fn); }

  // The system's own file pickers hand Shelf the real file locations.
  function pickFiles() { native.pickFiles().then(addFiles); }
  function pickFolder() { native.pickFolder().then(addFiles); }
  on('chooseFiles', 'click', pickFiles);
  on('chooseFolder', 'click', pickFolder);
  {
    on('pickLib', 'click', function () {
      native.pickLibrary().then(function (lib) { if (lib) { $('libPath').textContent = lib; $('libPath').classList.remove('is-empty'); $('openLib').hidden = false; $('renameNow').disabled = !readyItems().length; libPath = lib; paintDest(); } });
    });
    on('renameNow', 'click', function () {
      var ready = readyItems();
      var real = ready.filter(function (i) { return i.fullPath && !i.remote; });
      var onServer = ready.filter(function (i) { return i.remote; });
      if (!real.length && !onServer.length) { toast('Sample files are just examples. Choose your own files to rename them.'); return; }
      if (onServer.length) {
        var sbtn = $('renameNow');
        sbtn.disabled = true; sbtn.textContent = 'Renaming on your server…';
        renameOnServer(onServer).then(function () {
          if (real.length) return;
          $('renameSheet').close(); sbtn.disabled = false; prepareRename();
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
        if (soundFor(i)) op.tracks = soundFor(i); // its sound tracks changed
        if (smallerFor(i)) { // made smaller: an .mp4 stays .mp4, anything else becomes .mkv
          op.smaller = smallerFor(i);
          var ext = op.smaller.container || (/\.mp4$/i.test(i.fullPath) ? 'mp4' : 'mkv');
          op.file = op.file.replace(/\.[^.]+$/, '.' + ext);
        }
        return op;
      });
      var btn = $('renameNow');
      btn.disabled = true;
      var stop = native.onProgress(function (p) {
        btn.textContent = p.smaller != null ? 'Making ' + (p.done + 1) + ' of ' + p.total + ' smaller: ' + Math.round(p.smaller * 100) + '%…' : 'Renaming ' + p.done + ' of ' + p.total + '…';
      });
      var sendAfter = !$('renameSendRow').hidden && $('renameSend').checked && window.ShelfSend && window.ShelfSend.ready();
      native.rename(ops, settings.mode).then(function (results) {
        var ok = 0, skipped = 0, failed = 0, newPaths = [];
        results.forEach(function (r) {
          var item = byPath[r.source];
          if (!item) return;
          if (r.ok && r.to) item.batch = r.batch || null; // which Rename Now this was, for Undo
          if (r.ok && r.split) { ok++; item._justDone = true; item.status = 'done'; item.error = (r.subtitle ? 'Subtitles split into ' + r.pieces.length + ' file' + (r.pieces.length === 1 ? '' : 's') + ' to match the video.' : 'Split into ' + r.pieces.length + ' files.') + (r.quieted ? ' Its loud start was turned down ' + Math.abs(r.quieted) + ' dB.' : '') + ' Your original was kept where it was.'; item.newPath = r.to; item.sendPaths = r.pieces.slice(); item.sendState = ''; newPaths = newPaths.concat(r.pieces); }
          else if (r.ok && r.to) { ok++; item._justDone = true; item.status = 'done'; item.error = r.note || ((r.smaller || r.notSmaller) ? smallerWords(item, r) : r.quieted || r.retracked ? [r.quieted ? 'Its loud start was turned down ' + Math.abs(r.quieted) + ' dB.' : '', r.retracked ? soundWords(item, soundFor(item)) + '.' : '', r.trashed ? 'The original is in the Recycle Bin.' : ''].filter(Boolean).join(' ') : r.converted ? 'Made smaller (' + (r.converted === 'opus' ? 'Opus' : 'Ogg Vorbis') + ').' + (r.trashed ? ' The original is in the Recycle Bin.' : '') : ''); item.trashedOriginal = !!r.trashed; item.origPath = item.fullPath; if (settings.mode === 'move') item.fullPath = r.to; item.newPath = r.to; item.sendPaths = [r.to]; item.sendState = ''; newPaths.push(r.to); }
          else if (r.ok || r.skipped) { skipped++; item.error = r.skipped || ''; }
          else { failed++; item.error = 'Couldn’t rename: ' + r.error; }
        });
        $('renameSheet').close();
        $('undoBar').hidden = !ok;
        if (ok) { lastOnServer = false; pushStep({ kind: 'rename' }); }
        render();
        toast('Renamed ' + ok + ' file' + (ok === 1 ? '' : 's') + (skipped ? ', skipped ' + skipped : '') + (failed ? ', ' + failed + ' failed (see details)' : '') + '.' + (sendAfter && newPaths.length ? ' Sending to Plex…' : ''));
        if (sendAfter && newPaths.length) window.ShelfSend.afterRename(newPaths);
      }).catch(function (err) {
        toast(err.message || 'Renaming failed.');
      }).then(function () { stop(); btn.disabled = false; prepareRename(); });
    });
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
        if (ok) pushStep({ kind: 'rename' });
        render();
        toast('Renamed ' + ok + ' file' + (ok === 1 ? '' : 's') + ' on your Plex server' + (skipped ? ', skipped ' + skipped : '') + (failed ? ', ' + failed + ' failed (see details)' : '') + '.' + (subsLeft ? ' Left ' + subsLeft + ' subtitle file' + (subsLeft === 1 ? '' : 's') + ' of split videos as they were.' : '') + (res.rescanned ? ' Plex is rescanning.' : ''));
      }, function (err) { toast(String(err.message || 'Renaming on the server failed.').replace(/^Error invoking remote method '[^']*':\s*(\w*Error:\s*)?(\[[A-Z_]+\]\s*)?/, '')); });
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
      }, function (err) { toast(err.message || 'Undo failed.'); });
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
    canUndoAny().then(function (yes) { $('undoBar').hidden = !yes; });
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
  on('clearBtn', 'click', function () { dropFrames(items); items = []; steps = []; music.clear(); showChoices = {}; selectedId = null; filter = 'all'; findText = ''; $('findInput').value = ''; drawerOpen = false; render(); });
  on('renameBtn', 'click', function () { openSheet('rename'); });
  // ---------- Undo (Ctrl+Z) ----------
  // Newest first: files taken off the list, your picks (show, episodes, splits, checks, Inspect), and Rename Now
  // (which the Undo button puts back, as before). Older renames come after, one Ctrl+Z each.
  var steps = [];
  // What your picks change on a file. (Shelf works the names out again from these.)
  var PICKED = ['kind', 'choice', 'candidates', 'confirmed', 'handPicked', 'checked', 'status', 'error', 'showStatus', 'showError', 'showAmbiguous',
    'manualEp', 'split', 'wantSplit', 'marks', 'linkTo', 'unlinked', 'needsKey', 'soundPick'];
  function copyField(k, x) { return k === 'candidates' ? (x || []).slice() : x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x; }
  function fieldsOf(i) { var o = {}; PICKED.forEach(function (k) { o[k] = copyField(k, i[k]); }); return o; }
  function fieldsSig(f) { return JSON.stringify(PICKED.map(function (k) { return k === 'candidates' ? (f[k] || []).map(function (c) { return c && showIdKey(c); }) : f[k] === undefined ? null : f[k]; })); }
  function snapList() {
    var out = [];
    items.forEach(function (i) { if (i.kind !== 'track' && i.status !== 'done') out.push({ item: i, f: fieldsOf(i) }); });
    return { list: out, showChoices: Object.assign({}, showChoices) };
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
      if (items.indexOf(i) < 0 || i.status === 'done' || fieldsSig(fieldsOf(i)) === fieldsSig(r.f)) return;
      show(i);
      PICKED.forEach(function (k) { if (r.f[k] === undefined) delete i[k]; else i[k] = copyField(k, r.f[k]); });
      i._cardsFor = null;
      show(i);
      changed++;
    });
    if (!changed) return false;
    showChoices = Object.assign({}, step.snap.showChoices);
    var list = Object.keys(shows).map(function (k) { return shows[k]; });
    work('Putting it back…', function () { return Promise.all(list.map(resolveShow)); }).then(render, workErr);
    render();
    toast('Undone: ' + step.label + '.');
    return true;
  }
  function putBack(step) {
    if (items.indexOf(step.item) >= 0) return false;
    items.splice(Math.min(step.idx, items.length), 0, step.item);
    selectedId = step.item.id;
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
    var idx = items.findIndex(function (i) { return i.id === selectedId; });
    if (idx < 0) return;
    var gone = items.splice(idx, 1)[0];
    dropFrames([gone]); // (its pictures are made again if it comes back)
    pushStep({ kind: 'remove', item: gone, idx: idx });
    if (gone.kind === 'track') music.changed(gone);
    selectedId = items.length ? items[Math.min(idx, items.length - 1)].id : null;
    render();
    toast('Took “' + gone.name + '” off the list. Ctrl+Z puts it back.');
  });

  document.querySelectorAll('[data-open]').forEach(function (b) {
    b.addEventListener('click', function () { openSheet(b.dataset.open); });
  });
  document.querySelectorAll('#filterSeg button').forEach(function (b) {
    b.addEventListener('click', function () { if (filter === b.dataset.filter) return; filter = b.dataset.filter; render(); entrance(); });
  });
  // Find: narrows the list as you type (file name, show, episode title or code).
  var findTimer = 0;
  function setFind(text) {
    text = text.trim().toLowerCase();
    if (text === findText) return;
    findText = text; render(); entrance();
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

  // ---------- The ⚙ menu: Settings, updates, privacy, about ----------
  var menu = $('mainMenu'), menuBtn = $('menuBtn');
  function menuItems() { return [].slice.call(menu.querySelectorAll('button')).filter(function (b) { return !b.hidden && !b.disabled; }); }
  function openMenu() {
    var r = menuBtn.getBoundingClientRect();
    menu.style.top = Math.round(r.bottom + 6) + 'px';
    menu.style.right = Math.max(8, Math.round(innerWidth - r.right)) + 'px';
    menu.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    move(menu, [{ opacity: 0, transform: 'translateY(-6px) scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: EASE_OUT });
    if (menuItems()[0]) menuItems()[0].focus();
  }
  function closeMenu(back) {
    if (menu.hidden) return;
    menu.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
    if (back) menuBtn.focus();
  }
  on('menuBtn', 'click', function () { if (menu.hidden) openMenu(); else closeMenu(); });
  menu.addEventListener('click', function (e) { if (e.target.closest('button')) closeMenu(); });
  menu.addEventListener('keydown', function (e) {
    var its = menuItems(), at = its.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); its[(at + (e.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length].focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); its[e.key === 'Home' ? 0 : its.length - 1].focus(); }
    else if (e.key === 'Tab') closeMenu();
  });
  document.addEventListener('mousedown', function (e) { if (!menu.hidden && !menu.contains(e.target) && !menuBtn.contains(e.target)) closeMenu(); });
  window.addEventListener('resize', function () { closeMenu(); });
  window.addEventListener('blur', function () { closeMenu(); });
  document.querySelectorAll('#modeSeg button').forEach(function (b) {
    b.addEventListener('click', function () { settings.mode = b.dataset.mode; save('mode', settings.mode); if ($('renameSheet').open) prepareRename(); else syncMode(); });
  });
  on('searchForm', 'submit', function (e) {
    e.preventDefault();
    var item = itemById(selectedId);
    var q = $('searchInput').value.trim();
    if (!item || !q) return;
    remember('your search for “' + item.name + '”');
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
  on('renameQuiet', 'change', function (e) { settings.quietStarts = e.target.checked; save('quietStarts', settings.quietStarts); prepareRename(); });
  on('renameShrink', 'change', function (e) { settings.musicShrink = e.target.checked; save('musicShrink', settings.musicShrink); render(); prepareRename(); });
  on('optGenres', 'change', function (e) { settings.musicGenres = e.target.checked; save('musicGenres', settings.musicGenres); render(); });
  on('optQuality', 'change', function (e) { settings.quality = e.target.checked; save('quality', settings.quality); render(); });
  on('optShowIds', 'change', function (e) { settings.showIds = e.target.checked; save('showIds', settings.showIds); render(); });
  on('optAutoSplit', 'change', function (e) { settings.autoSplit = e.target.checked; save('autoSplit', settings.autoSplit); });
  on('optSplitEvery', 'change', function (e) { settings.splitEvery = e.target.checked; save('splitEvery', settings.splitEvery); });
  on('optAudioLang', 'change', function (e) { settings.audioLang = e.target.value; save('audioLang', settings.audioLang); render(); });
  on('optAudioRule', 'change', function (e) { settings.audioRule = e.target.value; save('audioRule', settings.audioRule); render(); });
  on('renameSmaller', 'change', function (e) { settings.videoSmaller = e.target.checked; save('videoSmaller', settings.videoSmaller); prepareRename(); });
  [['smQuality', 'smallerLevel', ['same', 'close', 'small'], 'close'], ['smCodec', 'smallerCodec', ['hevc', 'h264', 'av1'], 'hevc'],
    ['smHeight', 'smallerHeight', ['0', '2160', '1440', '1080', '720', '576', '480', '360'], '0'], ['smContainer', 'smallerContainer', ['', 'mkv', 'mp4'], '']].forEach(function (c) {
    on(c[0], 'change', function (e) {
      var v = c[2].indexOf(e.target.value) >= 0 ? e.target.value : c[3];
      settings[c[1]] = c[1] === 'smallerHeight' ? Number(v) : v; save(c[1], settings[c[1]]); smallerNote();
    });
  });
  on('renameSound', 'change', function (e) { settings.soundOn = e.target.checked; save('soundOn', settings.soundOn); prepareRename(); });
  on('optAutoDeep', 'change', function (e) { settings.autoDeep = e.target.checked; save('autoDeep', settings.autoDeep); });

  // ---------- Looking inside videos (only when you click, and Shelf's own prompt asks first) ----------
  var scanning = false;
  // Title cards can be read in videos on this PC, and in ones on your Plex server (Fix My Plex Library).
  function canLook(i) { return !!(i.fullPath || i.remote); }
  function showFiles(item) {
    var v = linkedVideo(item) || item;
    var c = current(v);
    if (!c) return [];
    var id = showIdKey(c);
    return items.filter(function (i) {
      var cc = current(i);
      return i.kind === 'episode' && !i.linkTo && canLook(i) && i.parsed.isVideo && cc && showIdKey(cc) === id && ['done', 'skipped'].indexOf(i.status) < 0;
    });
  }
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

  on('deepScan', 'click', function () { var item = itemById(selectedId); if (item) deepScan(item); });
  // Deep Scan: one video, much more thorough (for title cards the quick read missed).
  function deepScan(item) {
    var v = linkedVideo(item) || item;
    if (scanning || !canLook(v)) return;
    readCardsOf([v], true);
  }
  // Read Title Cards: every TV video not read yet (or all of them again, if they all have been).
  function autoMode() {
    if (scanning) return;
    var all = tvVideos(), unread = all.filter(function (i) { return !i.cards; });
    readCardsOf(unread.length ? unread : all, false);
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
      if (p.kind === 'queue') { p.paths.forEach(function (fp) { var q = itemByPath(fp); if (q) { q.scan = 'queued'; q.scanFrac = 0; } }); reader.start(p.total, deepNext); }
      if (p.kind === 'start' && it) { it.scan = 'reading'; it.scanFrac = 0; }
      if (p.kind === 'start') { reader.file(p.file || (it && it.name) || '', p.index, p.total); if (it) setTimeout(function () { followRow(it.id); }, 160); }
      if (p.kind === 'step' && it) it.scanFrac = p.frac;
      if (p.kind === 'peek') { reader.peek(p); return; }
      if (p.kind === 'found') { titlesFound++; if (p.path) foundPaths[p.path] = 1; reader.found(p); return; }
      if (p.kind === 'listen') { reader.listen(p); return; }
      if (p.kind === 'start' || p.kind === 'step') {
        reader.progress((p.index + (p.kind === 'step' ? p.frac : 0)) / p.total);
        setScanStatus((deepNext ? 'Deep scan' : 'Reading') + ' ' + (p.index + 1) + ' of ' + p.total + '…');
      }
      if (p.kind === 'file' && it) {
        var r = p.result || {};
        if (r.secs) it.minutes = r.secs / 60;
        if (r.texts) { it.cards = r.texts; it.cardParts = r.parts; read++; }
        if (r.texts && r.loudStart !== undefined) it.loudStart = r.loudStart || null;
        // The show's usual words on screen, as learned so far (the latest know the most): all its videos' readings are
        // judged again without them, so a credit read as a title earlier in this scan doesn't come back.
        if (Array.isArray(r.notTitle) && current(it)) notTitles[showIdKey(current(it))] = r.notTitle.filter(function (w) { return typeof w === 'string'; }).slice(0, 200);
        // A video that couldn't be read is said at the end (before, it was passed over without a word).
        if (r.error) failed.push(it.name + ' (' + r.error + ')');
        else if (r.texts && !p.stopped && p.path && !foundPaths[p.path]) { missedCount++; reader.missed(it.name); }
        it.scan = p.stopped && !r.texts ? null : 'done'; it.scanFrac = 1;
        // Show this episode's answer straight away, then settle back to the normal tag.
        var cIt = current(it);
        (cIt ? resolveShow(cIt) : Promise.resolve()).then(function () {
          scheduleRender();
          if ($('reviewSheet').open && rv.ids.indexOf(it.id) >= 0) renderReview(it.id);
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
        reader.end(summary + notRead, p.stopped ? 'Stopped' : 'Finished reading', read + ' of ' + p.total + ' video' + (p.total === 1 ? '' : 's'), missedCount || !titlesFound ? 5500 : 2600);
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
      if (!res) { wasStopped = true; reader.hide(); toast('Cancelled. No videos were read.'); return; } // (no closer look either)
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
    var done = 0;
    setScanStatus('Finding where to split ' + todo.length + (todo.length === 1 ? ' video…' : ' videos…'));
    return todo.reduce(function (p, v) {
      return p.then(function () { return autoSplit(v, v.episode.entries, true).then(function (ok) { if (ok) done++; }, function () {}); });
    }, Promise.resolve()).then(function () {
      if (done) toast('Split ' + done + (done === 1 ? ' video' : ' videos') + ' into one file per episode (their title cards were read clearly). Check All shows each cut.');
    });
  }
  on('scanBarStop', 'click', function () { native.cancelCards(); scanBar('Stopping after this video…', 1); });
  on('readerStop', 'click', function () { native.cancelCards(); reader.stopping(); setScanStatus('Stopping…'); });
  function syncOrderHelp() {
    var svc = tvService();
    var want = settings.order === 'tmdb' ? 'The Movie Database' : 'TheTVDB';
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
    if (mod && k === ',') { e.preventDefault(); if (!sheetOpen) openSheet('settings'); return; }
    if (mod && k === 'enter' && !sheetOpen) { e.preventDefault(); if (!$('renameBtn').disabled) openSheet('rename'); return; }
    if (mod && k === 'z' && !e.shiftKey && !typing && !sheetOpen) { e.preventDefault(); if (!undoStep()) toast('Nothing to undo.'); return; }
    if ((mod && k === 'f') || (!mod && e.key === '/' && !typing && !sheetOpen)) { if (items.length) { e.preventDefault(); $('findInput').focus(); $('findInput').select(); } return; }
    if (sheetOpen || mod || e.altKey) return;
    if (e.key === 'Escape') {
      if (!$('mainMenu').hidden) { e.preventDefault(); closeMenu(true); return; }
      if (drawerOpen && $('epBrowser').hidden) { e.preventDefault(); closeDrawer(); }
      return;
    }
    if (typing) return;
    if (k === 'n' && items.some(needsReview)) { e.preventDefault(); nextToCheck(); return; }
    if (/^[1-9]$/.test(e.key)) {
      var n = Number(e.key) - 1, sel = itemById(selectedId);
      // With the details open, the keys pick from its "Or is it…" answers; otherwise they answer the Needs-you card.
      if (drawerOpen && sel && !$('epQuick').hidden && $('epBrowser').hidden && usePick(sel, n)) { e.preventDefault(); return; }
      if (answerNeeds(n)) e.preventDefault();
      return;
    }
    if (k === 'e') {
      var ask = drawerOpen ? itemById(selectedId) : itemById(needsShownId) || itemById(selectedId);
      var av = ask && (linkedVideo(ask) || ask);
      if (av && canLook(av) && av.parsed.isVideo && av.kind === 'episode' && !scanning) { e.preventDefault(); select(ask.id); openEditor(ask); }
      return;
    }
    if (e.key === 'Enter' && selectedId && (document.activeElement === document.body || document.activeElement === $('list'))) { e.preventDefault(); openDrawer(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) { e.preventDefault(); $('removeBtn').click(); }
  });
  // Next: the next file that needs you, in the order you see them (wraps around).
  function nextToCheck() {
    var all = needsList();
    if (!all.length) all = shelves(items).reduce(function (a, sh) { return a.concat(sh.items); }, []).filter(needsReview);
    if (!all.length) return;
    var at = all.findIndex(function (i) { return i.id === (needsShownId || selectedId); });
    var nx = all[(at + 1) % all.length];
    needsShownId = nx.id;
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
  // ---------- Updates (only when you click; see desktop/updates.js) ----------
  var up = { state: 'idle', info: null };
  function fmtMB(b) { return b >= 1e6 ? Math.round(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  function fmtDate(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }); }
  // Release notes as tidy lines: "- x" become bullets, "## x" small headings. Plain text only.
  function notesInto(box, text) {
    box.textContent = '';
    var list = null;
    (text || '').split('\n').forEach(function (line) {
      var b = line.match(/^\s*[-•*]\s+(.*)$/), h = line.match(/^#+\s*(.*)$/);
      if (b) { if (!list) { list = el('ul'); box.appendChild(list); } list.appendChild(el('li', { text: b[1] })); return; }
      if (/^\s+\S/.test(line) && list && list.lastChild) { list.lastChild.textContent += ' ' + line.trim(); return; }
      list = null;
      if (h) box.appendChild(el('h4', { text: h[1] }));
      else if (line.trim()) box.appendChild(el('p', { text: line.trim() }));
    });
    if (!box.childNodes.length) box.appendChild(el('p', { class: 'muted', text: 'Fixes and improvements.' }));
  }
  function upShow(state, o) {
    o = o || {};
    up.state = state;
    var box = $('upBox'); box.dataset.state = state;
    $('upTitle').textContent = o.title || '';
    $('upSub').textContent = o.sub || '';
    $('upBadge').className = 'up-badge ' + (o.badge || '');
    $('upNotesBox').hidden = !o.notes;
    if (o.notes) notesInto($('upNotes'), o.notes);
    $('upProgressBox').hidden = state !== 'downloading' && state !== 'starting';
    $('upTrust').hidden = !o.trust;
    var p = $('upPrimary'), s2 = $('upSecondary');
    p.hidden = !o.primary; p.textContent = o.primary || ''; p.disabled = false;
    s2.textContent = o.secondary || 'Close'; s2.hidden = o.secondary === false;
  }
  function upProgress(got, total) {
    var f = total ? Math.min(1, got / total) : 0;
    $('upBar').style.width = (f * 100).toFixed(1) + '%';
    $('upProgressText').textContent = total ? 'Downloading ' + fmtMB(got) + ' of ' + fmtMB(total) : 'Downloading ' + fmtMB(got);
    $('upProgressPct').textContent = total ? Math.round(f * 100) + '%' : '';
  }
  native.onUpdateProgress(function (p) { if (up.state === 'downloading') upProgress(p.got, p.total); });
  function checkForUpdates() {
    var d = $('updateSheet');
    if (!d.open) d.showModal();
    if (up.state === 'downloading' || up.state === 'starting') return;
    upShow('checking', { title: 'Checking for updates…', sub: 'Asking Shelf’s GitHub page for the newest version.', badge: 'spin', secondary: 'Cancel' });
    native.checkUpdate().then(function (r) {
      if (up.state !== 'checking') return;
      up.info = r;
      $('updateDot').hidden = !r.newer;
      menuBtn.classList.toggle('has-update', !!r.newer);
      if (!r.newer) {
        upShow('current', { title: 'Shelf is up to date', sub: 'Version ' + r.current + ' is the newest version.', badge: 'ok', secondary: 'Done' });
        return;
      }
      var how = r.kind === 'portable' ? 'Download & Open' : r.kind === 'setup' ? 'Download & Install' : 'Open Download Page';
      upShow('available', {
        title: 'Shelf ' + r.version + ' is available',
        sub: 'You have ' + r.current + (r.date ? ' · Released ' + fmtDate(r.date) : '') + (r.size ? ' · ' + fmtMB(r.size) : ''),
        badge: 'new', notes: r.notes || ' ', trust: r.canInstall, primary: how, secondary: 'Later'
      });
      $('upTrustText').textContent = r.kind === 'portable'
        ? 'Saved next to this copy of Shelf, from Shelf’s GitHub page, and checked against its fingerprint before it opens.'
        : 'Downloaded from Shelf’s GitHub page and checked against its fingerprint before it runs. Your settings and keys are kept.';
    }).catch(function (e) {
      if (up.state !== 'checking') return;
      upShow('error', { title: 'Couldn’t check for updates', sub: (e && e.message ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Check your internet connection and try again.'), badge: 'warn', primary: 'Try Again', secondary: 'Close' });
    });
  }
  on('updatesNav', 'click', checkForUpdates);
  on('checkUpdates', 'click', function () { $('aboutSheet').close(); checkForUpdates(); });
  on('upPrimary', 'click', function () {
    if (up.state === 'error') { checkForUpdates(); return; }
    if (up.state !== 'available' || !up.info) return;
    if (!up.info.canInstall) { native.installUpdate(); $('updateSheet').close(); up.state = 'idle'; return; }
    var portable = up.info.kind === 'portable';
    upShow('downloading', { title: 'Downloading Shelf ' + up.info.version + '…', sub: portable ? 'The new copy will open when it’s ready.' : 'The installer will start when it’s ready. Shelf will close so it can update.', badge: 'spin', trust: true, secondary: 'Cancel' });
    upProgress(0, up.info.size);
    native.installUpdate().then(function (r) {
      upShow('starting', { title: portable ? 'Opening Shelf ' + up.info.version + '…' : 'Starting the installer…', sub: portable ? 'Saved as ' + r.file + ' next to this copy. This window will close.' : 'Follow the installer’s steps. Shelf will close now.', badge: 'ok', trust: true, secondary: false });
      $('upBar').style.width = '100%'; $('upProgressText').textContent = 'Downloaded and checked'; $('upProgressPct').textContent = '✓';
    }).catch(function (e) {
      var msg = e && e.message ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '';
      if (/Cancelled/.test(msg)) { upShow('available', { title: 'Shelf ' + up.info.version + ' is available', sub: 'Download cancelled. Nothing was changed.', badge: 'new', notes: up.info.notes || ' ', trust: true, primary: portable ? 'Download & Open' : 'Download & Install', secondary: 'Later' }); return; }
      upShow('error', { title: 'The update didn’t finish', sub: msg || 'Something went wrong. Nothing was changed.', badge: 'warn', primary: 'Try Again', secondary: 'Close' });
    });
  });
  on('upSecondary', 'click', function () {
    if (up.state === 'downloading') { native.cancelUpdate(); return; }
    if (up.state === 'checking') up.state = 'idle';
    $('updateSheet').close();
  });
  $('updateSheet').addEventListener('cancel', function (e) { if (up.state === 'downloading' || up.state === 'starting') e.preventDefault(); else if (up.state === 'checking') up.state = 'idle'; });
  // While Shelf's permission window is open, this window steps back.
  native.onModal(function (open) { document.body.classList.toggle('is-asking', open); });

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
    var rows = episodeRows(v);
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
      var sel = itemById(selectedId);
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
    remember('the sound tracks of “' + v.name + '”');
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
    if (v.soundPick) { var reset = el('button', { type: 'button', class: 'link-btn quiet', text: 'Undo My Changes' }); reset.addEventListener('click', function () { remember('the sound tracks of “' + v.name + '”'); v.soundPick = null; render(); }); acts.push(reset); }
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
    }, function (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']*':\s*(\w*Error:\s*)?/, '')); });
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
    var key = t.toFixed(2) + '@' + w;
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
      items.forEach(function (i) { if (i.plexShow === v.plexShow) { i.plexFixed = true; applyStatus(i); } });
      render();
      toast('Plex now uses ' + (r && r.label ? r.label : ORDER_NAMES[want]) + ' for ' + show + ', the order Shelf names its files in. Plex is refreshing it.');
    }, function (e) { toast('Couldn’t change it: ' + (e && e.message ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Plex didn’t answer') + '.'); });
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
    var look = canLook(v) ? [{ label: 'Inspect…', title: 'Play the video to see for yourself', run: function () { openEditor(item); } }] : [];
    if (ep.needsSplit) {
      var es = ep.entries || [];
      return { kind: 'apart', title: 'This file holds ' + es.length + ' separate episodes',
        text: joinAnd(names(es)) + ' aren’t next to each other in the episode list, so Plex needs a separate file for each. Shelf can split it for you, without re-encoding.',
        actions: (canLook(v) ? [{ label: 'Split into ' + es.length + ' Files', run: function () { return work('Finding where to split…', function () { return autoSplit(v, es); }).catch(workErr); } }] : []).concat(look) };
    }
    if (!item.epBlock) return null;
    var note = item.epProblem || '';
    if (ep.how === 'card' && /one long episode/.test(note)) {
      return { kind: 'single', title: 'One long episode?',
        text: 'Shelf read one title card (“' + ep.name + '”) and no second one. Is the whole file this episode, or are there two?',
        actions: [
          { label: 'One Episode', run: function () { setCount(item, 'one'); } },
          { label: 'Two Episodes', title: 'Add the episode that comes after it (change it if it’s a different one)', run: function () { setCount(item, 'more'); } }
        ].concat(canLook(v) ? [{ label: 'Find It in the Video…', link: true, title: 'Find the second title card in the video and say which episode it is', run: function () { openEditor(item, { part: 1, of: 2 }); } }] : []) };
    }
    // One card read in a video long enough for more: Shelf's guess for the rest, to keep, drop, or find in the video.
    var more = ep.how === 'card' && /long enough for (\d+) episodes/.exec(note);
    if (more) {
      var es3 = ep.entries || [];
      return { kind: 'more', title: (+more[1] === 2 ? 'Two' : more[1]) + ' episodes in this file?', text: note,
        actions: [
          { label: es3.length === 2 ? 'Yes, Both' : 'Yes, All ' + es3.length, title: 'Keep ' + joinAnd(names(es3)), run: function () { useEntries(v, episodeRows(v, item).map(function (e) { return Object.assign({}, e); }), 'Saved: ' + es3.length + ' episodes.'); } },
          { label: 'Just One Episode', title: 'The whole file is ' + epCode(es3[0] || ep) + ' “' + (es3[0] || ep).name + '”', run: function () { setCount(item, 'one'); } }
        ].concat(canLook(v) ? [{ label: 'Find It in the Video…', link: true, title: 'Find the next title card in the video and say which episode it is', run: function () { openEditor(item, { part: 1, of: Math.max(2, es3.length) }); } }] : []) };
    }
    if (ep.how === 'half') {
      return { kind: 'half', title: 'The other half of “' + ep.name + '”?', text: note,
        actions: [{ label: 'Yes, It Is', title: 'Keep ' + names(ep.entries || [ep])[0] + (ep.part ? ', part ' + ep.part.slice(2) : ''), run: function () { useEntries(v, (ep.entries || []).map(function (e) { return Object.assign({}, e); }), 'Saved: ' + ep.name + (ep.part ? ', part ' + ep.part.slice(2) : '') + '.'); } }].concat(look) };
    }
    return { kind: 'check', title: (ep.entries || []).length > 1 ? 'Which episodes are in this file?' : 'Which episode is this?', text: note || 'Shelf isn’t sure.', actions: look };
  }
  // Deep Scan works on any TV video you've added from your computer or listed from your Plex server.
  function canDeep(item) { var v = linkedVideo(item) || item; return !!(settings.cardScan && canLook(v) && v.parsed.isVideo && !v.split); }
  // ---------- Quick picks: fixing a file in one click (or one key) ----------
  // From the show's own episode list, the few answers that are likeliest when Shelf isn't sure: the whole
  // half-hour this cartoon aired in, one long episode (a double-length special), just the first cartoon,
  // the half-hours either side. Picking one moves on to the next file that needs you.
  var quickFor = { id: null, picks: [] };
  function samePick(a, b) { return a.length === b.length && a.every(function (e, k) { return e.season === b[k].season && e.number === b[k].number; }); }
  function quickPicks(v, rows, list) {
    // label: the episodes ("S01E04–E05 Bubblestand & Ripped Pants"); hint: why it's offered, in two or three words.
    var picks = [], add = function (label, es, hint) {
      if (!es || !es.length || samePick(es, rows) || picks.some(function (p) { return samePick(p.entries, es); })) return;
      picks.push({ label: label, hint: hint || '', entries: es });
    };
    var first = rows[0], season = first.season;
    var seasonList = list.filter(function (e) { return e.season === season && e.number != null; }).sort(function (a, b) { return a.number - b.number; });
    var at = seasonList.findIndex(function (e) { return e.number === first.number; });
    var code = function (es) { return epCode(es[0]) + (es.length > 1 ? '–E' + pad2(es[es.length - 1].number) : ''); };
    // Long next to the season's usual episode (a list that gives every cartoon the half-hour's length has none),
    // and aired on its own: one that shares its half-hour is just listed wrong (TVmaze has "Squid's Day Off" at 30).
    var lens = seasonList.map(function (e) { return e.runtime || 0; }).filter(Boolean).sort(function (a, b) { return a - b; });
    var usual = lens.length ? lens[lens.length >> 1] : 11;
    var groups = P.halfHourGroups(seasonList);
    var long = function (e) {
      return e && e.runtime && e.runtime >= Math.max(18, usual * 1.4) && groups.some(function (g) { return g.length === 1 && g[0] === e; });
    };
    if (v.segmented) {
      var gi = groups.findIndex(function (g) { return g.some(function (e) { return e.number === first.number; }); });
      // The file's own number, read as the Nth half-hour of the season (how most half-hour files are numbered).
      var n0 = v.parsed && v.parsed.episode, hh = n0 && groups[n0 - 1];
      var near = [first.number].concat(hh ? [hh[0].number] : []);
      var dist = function (e) { return Math.min.apply(null, near.map(function (x) { return Math.abs(e.number - x); })); };
      // The file holds one long episode (a double-length special): the nearest one, or any when the season has
      // only a few.
      var allLong = seasonList.filter(long);
      var longs = allLong.filter(function (e) { return dist(e) <= 12 || allLong.length <= 3; }).sort(function (a, b) { return dist(a) - dist(b); });
      var say = function (es) { return code(es) + ' ' + P.joinNames(es); };
      if (rows.length > 1 && long(rows[0])) add(say([rows[0]]), [rows[0]], 'one long episode');
      if (hh && hh !== groups[gi]) add(say(hh), hh, 'what the name says');
      if (gi >= 0) add(say(groups[gi]), groups[gi], 'aired together');
      if (longs[0]) add(say([longs[0]]), [longs[0]], 'one long episode');
      if (rows.length > 1 && !long(rows[0])) add(say([rows[0]]), [rows[0]], 'just the first');
      if (gi > 0) add(say(groups[gi - 1]), groups[gi - 1], 'half-hour before');
      if (gi >= 0 && groups[gi + 1]) add(say(groups[gi + 1]), groups[gi + 1], 'half-hour after');
    } else if (at >= 0) {
      if (rows.length > 1) add(epCode(rows[0]) + ' ' + rows[0].name, [rows[0]], 'just the first');
      else if (seasonList[at + 1] && (!v.minutes || v.minutes >= 36)) add(code([first, seasonList[at + 1]]) + ' ' + first.name + ' & ' + seasonList[at + 1].name, [seasonList[at], seasonList[at + 1]], 'two episodes');
      if (seasonList[at - 1]) add(epCode(seasonList[at - 1]) + ' ' + seasonList[at - 1].name, [seasonList[at - 1]], 'episode before');
      if (seasonList[at + 1]) add(epCode(seasonList[at + 1]) + ' ' + seasonList[at + 1].name, [seasonList[at + 1]], 'episode after');
    }
    return picks.slice(0, 4);
  }
  function paintQuickPicks(item, v, rows) {
    var box = $('epQuick'), out = $('epQuickList'), c = current(v);
    var wanted = item.status !== 'done' && !v.split && c && rows.length && (needsReview(item) || !item.confirmed && v.episode && v.episode.how !== 'card' && v.episode.how !== 'title');
    quickFor = { id: item.id, picks: [] };
    if (!wanted) { box.hidden = true; return; }
    listFor(c).then(function (list) {
      if (selectedId !== item.id) return;
      var picks = quickPicks(v, rows, list);
      quickFor = { id: item.id, picks: picks };
      box.hidden = !picks.length;
      out.replaceChildren.apply(out, picks.map(function (p, k) {
        return el('button', { type: 'button', class: 'ep-quick-btn', title: 'Press ' + (k + 1), onclick: function () { usePick(item, k); } },
          [el('kbd', { text: String(k + 1) }), el('span', { text: p.label })].concat(p.hint ? [el('em', { class: 'hint', text: p.hint })] : []));
      }));
    }, function () { box.hidden = true; });
  }
  function usePick(item, k) {
    var p = quickFor.id === item.id && quickFor.picks[k];
    if (!p) return false;
    var v = linkedVideo(item) || item;
    useEntries(v, p.entries, 'Saved: ' + p.label + '.').then(function () {
      // On to the next file that needs you, so a whole season can be settled from the keyboard.
      if (!needsReview(item) && items.some(needsReview)) nextToCheck();
    });
    return true;
  }
  // A pick from the Needs-you card (it has its own picks; the card moves on to the next file by itself).
  function usePickEntries(item, p) {
    useEntries(linkedVideo(item) || item, p.entries, 'Saved: ' + p.label + '.');
  }

  // You chose these episodes for one file.
  function useEntries(v, es, msg) {
    remember('the episodes for “' + v.name + '”');
    var clean = es.map(function (e) { return { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: e.card != null ? e.card : null }; });
    // (In the order they play, which can differ from the list's: the name's numbers are the run they make.)
    var srt = byNumber(clean), first = srt[0], last = srt[srt.length - 1];
    v.manualEp = { season: first.season, number: first.number, end: inRow(srt) && last.number > first.number ? last.number : null, name: P.joinNames(clean), entries: clean };
    v.split = null; v.confirmed = true;
    var c = current(v);
    return (c ? work('Updating the name…', function () { return resolveShow(c); }).then(render, workErr) : Promise.resolve()).then(function () { if (msg) toast(msg); });
  }
  // The episode listed after this one (for "Two Episodes").
  function nextEntry(list, e) {
    var l = list.filter(function (x) { return x.number != null; });
    var i = l.findIndex(function (x) { return x.season === e.season && x.number === e.number; });
    return i >= 0 && l[i + 1] ? l[i + 1] : null;
  }
  // One episode, or more than one: always yours to say.
  function setCount(item, count) {
    var v = linkedVideo(item) || item, c = current(v);
    if (!c) return;
    var rows = episodeRows(v, item).map(function (e) { return Object.assign({}, e); });
    if (count === 'one') { useEntries(v, [rows[0]], 'Saved: one episode.'); return; }
    if (rows.length > 1 && !v.split) return;
    listFor(c).then(function (list) {
      var nx = nextEntry(list, rows[rows.length - 1]);
      if (!nx) { toast('There’s no next episode in the list. Use Change… to pick one.'); return; }
      useEntries(v, rows.concat([{ season: nx.season, number: nx.number, name: nx.name, runtime: nx.runtime || null }]), 'Added ' + epCode(nx) + ' ' + nx.name + '. Wrong one? Click Change.');
    });
  }
  function removeEntry(v, i) {
    var rows = episodeRows(v).filter(function (e, k) { return k !== i; });
    if (rows.length) useEntries(v, rows, 'Removed.');
  }
  // "Change" on one episode row: pick it from the show's list.
  function changeEntry(v, i, anchor) {
    var c = current(v); if (!c) return;
    listFor(c).then(function (list) {
      var rows = episodeRows(v).map(function (e) { return Object.assign({}, e); });
      ShelfEditor.browse(anchor, {
        list: list, marked: [rows[i]], season: rows[i] ? rows[i].season : null, title: rows.length > 1 ? 'Which episode is part ' + (i + 1) + '?' : 'Which episode is this file?',
        onPick: function (x) {
          rows[i] = { season: x.season, number: x.number, name: x.name, runtime: x.runtime || null, card: rows[i] ? rows[i].card : null };
          useEntries(v, rows, 'Changed to ' + epCode(x) + ' ' + x.name);
        }
      });
    });
  }
  // "+ Add Another Episode": pick one from the show's list.
  function addEntry(v, anchor) {
    var c = current(v); if (!c) return;
    listFor(c).then(function (list) {
      var rows = episodeRows(v).map(function (e) { return Object.assign({}, e); });
      var last = rows[rows.length - 1];
      ShelfEditor.browse(anchor, {
        list: list, marked: rows, season: last ? last.season : null, title: 'Add an episode that’s also in this file',
        onPick: function (x) {
          if (rows.some(function (e) { return e.season === x.season && e.number === x.number; })) return;
          rows.push({ season: x.season, number: x.number, name: x.name, runtime: x.runtime || null });
          rows.sort(function (p, q) { return p.season - q.season || p.number - q.number; });
          useEntries(v, rows, 'Added ' + epCode(x) + ' ' + x.name);
        }
      });
    });
  }
  // A video (on this PC or your Plex server) that holds more than one episode and isn't split yet.
  function splittable(item) {
    var v = linkedVideo(item) || item;
    return !!(canLook(v) && v.parsed.isVideo && v.kind === 'episode' && !v.split && item.status !== 'done' && current(v) &&
      episodeRows(v, item).length > 1 && !(v.episode && v.episode.needsSplit)); // (that one already offers to split)
  }
  // Split All: every such video of a show, one file per episode. Asks once, then finds each gap.
  function splitAll(list) {
    if (scanning || !list.length) return;
    native.approveSplit(list.map(function (v) { return v.fullPath || v.remote; })).then(function (yes) {
      if (!yes) { toast('Cancelled. Nothing was split.'); return; }
      remember('Split All');
      var job = busy('Finding where to split: 1 of ' + list.length + '…'), done = 0, pieces = 0;
      return list.reduce(function (p, v, k) {
        return p.then(function () {
          job.set('Finding where to split: ' + (k + 1) + ' of ' + list.length + '…');
          return autoSplit(v, episodeRows(v), true).then(function (ok) { if (ok && v.split) { done++; pieces += v.split.pieces.length; } }, function () {});
        });
      }, Promise.resolve()).then(function () {
        job.done(); render();
        toast(done ? 'Will split ' + done + (done === 1 ? ' file' : ' files') + ' into ' + pieces + ' episodes when you rename. Check any of them with Edit Split…' : 'Nothing was split.');
      });
    });
  }
  // Split a video into one file per part, finding the gaps between them (no window needed).
  function autoSplit(v, parts, quiet) {
    if (!quiet) remember('splitting “' + v.name + '”');
    var c = current(v);
    var secs0 = (v.minutes || 22) * 60;
    var hints = parts.slice(1).map(function (e, k) {
      if (e.card != null && !e.unplaced) {
        var rd = (v.cards || []).filter(function (r) { return !r.heard && Math.abs(r.t - e.card) < 0.05; })[0];
        return { card: rd && rd.start != null ? rd.start : e.card };
      }
      var prev = parts[k];
      var prevLen = prev && prev.runtime ? (prev.runtime % 15 === 0 ? prev.runtime * 0.75 : prev.runtime) * 60 : null;
      // (From the cartoon before's title card, when one was read there: a cartoon known only by listening has the moment
      // its words were heard instead, anywhere in it. Phineas and Ferb's "Monster of Phineas-n-Ferbenstein" was heard at
      // 4:06, which put the break with "Oil on Candace" at 15:06, and it's at 11:36. Else by the listed lengths, as Edit
      // Split does.)
      var prevRead = prev && prev.card != null && !prev.unplaced && (v.cards || []).some(function (r) { return !r.heard && Math.abs(r.t - prev.card) < 0.05; });
      var allMins = parts.reduce(function (s, e) { return s + (e.runtime || 11); }, 0), uptoMins = parts.slice(0, k + 1).reduce(function (s, e) { return s + (e.runtime || 11); }, 0);
      var est = prevRead && prevLen && prev.card + prevLen < secs0 - 45 ? prev.card + prevLen : secs0 * uptoMins / allMins;
      return { est: est };
    });
    return native.suggestCuts(v.fullPath || v.remote, hints).then(function (res) {
      if (!res) { toast('Cancelled. Nothing was changed.'); return false; }
      var secs = res.secs || secs0;
      var cuts = res.cuts.map(function (g, k) { return g ? g.at : secs * (k + 1) / parts.length; });
      v.split = { pieces: parts.map(function (e, k) {
        return { start: k ? cuts[k - 1] : 0, end: k < parts.length - 1 ? cuts[k] : secs, entry: { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: e.card != null ? e.card : null } };
      }) };
      // (Every cut at a black or silent gap Shelf found, not an even guess.)
      v.split.found = res.cuts.length === parts.length - 1 && res.cuts.every(Boolean);
      v.manualEp = null;
      var g0 = res.cuts[0];
      if (!quiet) toast('Will split into ' + parts.length + ' files' + (g0 ? ' at ' + fmtClock(g0.at) + (g0.why === 'black + silence' ? ' (a black, silent moment)' : '') : '') + '. Check it any time with Edit Split…');
      return c ? resolveShow(c).then(function () { render(); return true; }) : true;
    });
  }

  function openEditor(item, lookFor) {
    var v = linkedVideo(item) || item;
    var c = current(v);
    if (!c || !canLook(v)) return;
    var btn = $('checkEps'); btn.disabled = true;
    var job = busy('Opening the video…');
    var run = showRun(v), at = run.indexOf(v), nextItem = at >= 0 ? run[at + 1] : null;
    var also = at >= 0 ? run.slice(at + 1).map(function (i) { return i.fullPath || i.remote; }) : [];
    listFor(c).then(function (list) {
      return native.openSplit(v.fullPath || v.remote, also).then(function (r) {
        if (!r) { toast('Cancelled. The video wasn’t opened.'); return; }
        var wantSplit = v.wantSplit; v.wantSplit = false;
        var before = snapList(), kept = false;
        var keep = function () { if (!kept) { kept = true; pushStep({ kind: 'list', label: 'your changes in Inspect for “' + v.name + '”', snap: before }); } };
        var how = v.episode ? v.episode.how : 'number';
        var entries = v.episode && v.episode.entries && v.episode.entries.length
          ? v.episode.entries.map(function (e) { return Object.assign({ how: how }, e); })
          : v.episode ? [{ season: v.episode.season, number: v.episode.number, name: v.episode.name, how: how }] : [];
        // Fill in runtimes from the list (used to estimate where episodes change).
        entries.forEach(function (e) { var f = list.filter(function (x) { return x.season === e.season && x.number === e.number; })[0]; if (f) { e.runtime = e.runtime || f.runtime; e.name = e.name || f.name; } });
        ShelfEditor.open({
          native: native, token: r.token, secs: r.secs, fps: r.fps, name: v.name, list: list, remote: !!r.remote,
          entries: entries, cards: cardsForCached(v, list), lookFor: lookFor || null,
          // Whose title card is on the frame at t: what's read there, matched against the show's list (or null).
          readFrame: native.mediaRead ? function (t) {
            return native.mediaRead(r.token, t).then(function (texts) {
              var inSeason = v.parsed && v.parsed.season != null ? list.filter(function (e) { return e.number != null && Math.abs(e.season - v.parsed.season) <= 1; }) : null;
              return texts.length ? P.matchCardText(texts, list, [], c.title, inSeason, notTitleOf(c)) : null;
            });
          } : null,
          readCards: function () {
            if (scanning) return Promise.reject(new Error('Shelf is already reading title cards. Try again when it’s done'));
            // (Read again more thoroughly if a quick read found nothing before.)
            return readCardsOf([v], !!v.cards, { noAutoSplit: true, raise: true }).then(function () {
              v._cardsFor = null;
              return { cards: cardsForCached(v, list) };
            });
          },
          onMarks: function (marks, secs) {
            // Your marks count like title cards Shelf read (and beat them). Shelf works the episodes out again.
            keep();
            v.marks = marks; v.secs = secs || v.secs; v.manualEp = null; v.split = null; v._cardsFor = null;
            // ...and teach Shelf where this show's cards are, for its other videos.
            if (v.fullPath && native.learnMarks && c) native.learnMarks(c.title, v.fullPath, (marks || []).map(function (m) { return m.t; })).catch(function () {});
            work('Updating the episodes…', function () { return resolveShow(c); }).then(render, workErr);
          },
          mode: v.split || wantSplit || (v.episode && v.episode.needsSplit) ? 'split' : 'one',
          existing: v.split ? { pieces: v.split.pieces } : null,
          position: run.length > 1 && at >= 0 ? 'File ' + (at + 1) + ' of ' + run.length + ' of this show' : '',
          nextName: nextItem ? nextItem.name : '',
          onNext: nextItem ? function () { select(nextItem.id); openEditor(nextItem); } : null,
          preview: function (mode, ents) { return mode === 'split' ? ents.map(function (e) { return nameFor(v, [e]); }) : [nameFor(v, ents)]; },
          onSave: function (res) {
            keep();
            if (res.mode === 'split') { v.split = { pieces: res.pieces }; toast('Will split into ' + res.pieces.length + ' files when you rename.'); }
            else {
              v.split = null;
              var es = res.entries, last = es[es.length - 1];
              v.manualEp = { season: es[0].season, number: es[0].number, end: last.number > es[0].number ? last.number : null, name: P.joinNames(es), entries: es };
              v.confirmed = true;
              toast('Saved: ' + nameFor(v, es));
            }
            work('Updating the name…', function () { return resolveShow(c); }).then(render, workErr);
          }
        });
      });
    }).catch(function (e) { toast('Couldn’t open the video: ' + e.message); })
      .then(function () { btn.disabled = false; job.done(); });
  }
  on('checkEps', 'click', function () { var item = itemById(selectedId); if (item) openEditor(item); });
  on('splitNow', 'click', function () {
    var item = itemById(selectedId); if (!item) return;
    var v = linkedVideo(item) || item;
    work('Finding where to split…', function () { return autoSplit(v, episodeRows(v, item)); }).catch(workErr);
  });
  on('splitByHand', 'click', function () {
    var item = itemById(selectedId); if (!item) return;
    (linkedVideo(item) || item).wantSplit = true;
    openEditor(item);
  });
  on('clearSplit', 'click', function () { var item = itemById(selectedId); var v = item && (linkedVideo(item) || item); if (v) { remember('clearing the split of “' + v.name + '”'); v.split = null; render(); } });
  document.querySelectorAll('#epCount button').forEach(function (b) {
    b.addEventListener('click', function () { var item = itemById(selectedId); if (item && b.getAttribute('aria-pressed') !== 'true') setCount(item, b.dataset.count); });
  });
  on('epAdd', 'click', function (ev) { var item = itemById(selectedId); if (item) addEntry(linkedVideo(item) || item, ev.currentTarget); });
  render();
  // ---------- Looks (themes) ----------
  var THEMES = ['studio', 'seventies'];
  function syncThemePicker() {
    document.querySelectorAll('[data-theme-pick]').forEach(function (b) { b.setAttribute('aria-checked', b.dataset.themePick === settings.theme ? 'true' : 'false'); });
  }
  // Switch the look. From a click, the new room sweeps in as a circle from where you clicked.
  function setTheme(name, instant, from) {
    if (THEMES.indexOf(name) < 0) name = 'studio';
    var changed = document.documentElement.dataset.theme !== name;
    settings.theme = name; save('theme', name); syncThemePicker();
    if (native.setTheme) native.setTheme(name);
    if (ICON_STYLES && settings.appIcon === 'auto') setAppIcon('auto', false);
    if (!changed) return;
    var apply = function () { document.documentElement.dataset.theme = name; };
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (instant || calm || !document.startViewTransition) { apply(); return; }
    var x = from ? from.x : innerWidth / 2, y = from ? from.y : innerHeight / 2;
    var r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    var root = document.documentElement;
    root.style.setProperty('--vt-x', x + 'px'); root.style.setProperty('--vt-y', y + 'px'); root.style.setProperty('--vt-r', Math.ceil(r) + 'px');
    root.classList.add('theme-moving');
    var vt = document.startViewTransition(apply);
    vt.finished.then(function () { root.classList.remove('theme-moving'); }, function () { root.classList.remove('theme-moving'); });
  }
  document.querySelectorAll('[data-theme-pick]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      var r = b.getBoundingClientRect();
      setTheme(b.dataset.themePick, false, { x: e.clientX || r.left + r.width / 2, y: e.clientY || r.top + r.height / 2 });
    });
  });
  $('themePicker').addEventListener('keydown', function (e) {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key) < 0) return;
    e.preventDefault();
    var i = THEMES.indexOf(settings.theme) + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1);
    var name = THEMES[(i + THEMES.length) % THEMES.length];
    setTheme(name); var b = document.querySelector('[data-theme-pick="' + name + '"]'); if (b) b.focus();
  });
  setTheme(settings.theme, true);

  // ---------- The Settings window: pages, search, and what each part says ----------
  var SET_PAGES = ['look', 'names', 'tv', 'music', 'keys', 'cards', 'privacy'];
  var setPage = load('settingsPage', 'look');
  if (SET_PAGES.indexOf(setPage) < 0) setPage = 'look';
  function showSetPage(name, focusId) {
    if (SET_PAGES.indexOf(name) < 0) name = 'look';
    if ($('setSearch').value) { $('setSearch').value = ''; findSetting(''); }
    setPage = name; save('settingsPage', name);
    document.querySelectorAll('#setTabs .set-tab').forEach(function (t) {
      var on = t.dataset.page === name;
      t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('#setBody .set-page').forEach(function (p) { p.hidden = p.dataset.page !== name; });
    $('setBody').scrollTop = 0;
    if (focusId) setTimeout(function () { var f = $(focusId); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); } }, 60);
  }
  function openSettings(page, focusId) { openSheet('settings'); showSetPage(page, focusId); }
  document.querySelectorAll('#setTabs .set-tab').forEach(function (t) {
    t.addEventListener('click', function () { showSetPage(t.dataset.page); });
  });
  $('setTabs').addEventListener('keydown', function (e) {
    var keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (!keys[e.key] && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    var i = e.key === 'Home' ? 0 : e.key === 'End' ? SET_PAGES.length - 1 : (SET_PAGES.indexOf(setPage) + keys[e.key] + SET_PAGES.length) % SET_PAGES.length;
    showSetPage(SET_PAGES[i]);
    document.querySelector('#setTabs [data-page="' + SET_PAGES[i] + '"]').focus();
  });
  $('settingsSheet').addEventListener('click', function (e) {
    var g = e.target.closest('[data-goto]');
    if (g) showSetPage(g.dataset.goto, g.dataset.focus || '');
  });
  // Search: every page at once, only the settings whose words match (all the words typed).
  function findSetting(q) {
    var words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    var box = $('setBox'), any = false;
    box.classList.toggle('is-finding', words.length > 0);
    document.querySelectorAll('#setBody .set-page').forEach(function (p) {
      var shown = 0;
      var has = function (hay) { hay = hay.toLowerCase(); return words.every(function (w) { return hay.indexOf(w) >= 0; }); };
      p.querySelectorAll('.set-item').forEach(function (it) {
        // A box of switches is searched switch by switch (each with its own words).
        var rows = it.querySelectorAll('.group > .row[data-find]'), ok;
        if (rows.length) {
          ok = false;
          rows.forEach(function (r) { var hit = has(r.dataset.find + ' ' + r.textContent); r.hidden = words.length > 0 && !hit; if (hit) ok = true; });
        } else ok = has((it.dataset.find || '') + ' ' + it.textContent);
        it.hidden = words.length > 0 && !ok;
        if (ok) shown++;
      });
      p.hidden = words.length ? !shown : p.dataset.page !== setPage;
      if (words.length && shown) any = true;
    });
    $('setNone').hidden = !words.length || any;
    $('setNoneQ').textContent = q;
    document.querySelectorAll('#setTabs .set-tab').forEach(function (t) {
      t.classList.toggle('is-hit', words.length > 0 && !$(t.getAttribute('aria-controls')).hidden);
    });
  }
  on('setSearch', 'input', function (e) { findSetting(e.target.value.trim()); $('setBody').scrollTop = 0; });
  on('setSearch', 'keydown', function (e) {
    if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; findSetting(''); }
  });
  // Which keys are added: on the Keys page, the dot on its tab, and where a key is needed.
  function syncKeyStates() {
    var st = function (id, has, extra) {
      var n = $(id); n.textContent = has ? 'Added' : extra || 'Not added';
      n.classList.toggle('is-on', !!has);
    };
    st('tmdbState', settings.tmdbKey, 'Not added: movies can’t be matched');
    st('tvdbState', settings.tvdbKey);
    st('acoustState', settings.acoustKey);
    $('keysDot').hidden = !!settings.tmdbKey;
    // Forget only shows when there's a key to forget.
    $('forgetKey').hidden = !settings.tmdbKey; $('forgetTvdb').hidden = !settings.tvdbKey; $('forgetAcoust').hidden = !settings.acoustKey;
    $('soundState').textContent = settings.acoustKey ? 'On: songs with no useful tags or names are recognised by their sound.' : 'For songs with no useful tags or names. Needs a free AcoustID key.';
    $('soundBtn').textContent = settings.acoustKey ? 'Change Key' : 'Set Up';
    var needTvdb = settings.order !== 'tmdb' && !settings.tvdbKey, needTmdb = settings.order === 'tmdb' && !settings.tmdbKey;
    $('orderNeed').hidden = !needTvdb && !needTmdb;
    $('orderNeedText').textContent = 'This order needs a ' + (needTvdb ? 'TheTVDB' : 'TMDB') + ' key. Until it’s added, shows are looked up on TVmaze (TheTVDB’s aired order).';
  }
  // How the switches change the names, shown as you flip them (the added parts are highlighted).
  function syncNames() {
    var esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    var show = function (id, p, extras) {
      var html = esc(p.folder.concat(p.file).join(' / '));
      extras.forEach(function (x) { if (x) html = html.split(esc(x)).join(' <mark>' + esc(x.trim()) + '</mark>'); });
      $(id).innerHTML = html;
    };
    var q = settings.quality;
    show('npMovie', P.plexName({ ext: 'mkv' }, { type: 'movie', title: 'Charade', year: 1963, id: 4808 }, { movieIds: settings.movieIds, quality: q ? '1080p BluRay' : '' }),
      [settings.movieIds && ' {tmdb-4808}', q && ' - 1080p BluRay']);
    show('npTv', P.plexName({ ext: 'mkv' }, { type: 'episode', show: 'Doctor Who', showYear: 2005, season: 1, episode: 1, episodeTitle: 'Rose', idTag: settings.showIds ? 'tmdb-57243' : '' }, { showYear: settings.showYear, quality: q ? '1080p' : '' }),
      [settings.showIds && ' {tmdb-57243}', settings.showYear && ' (2005)', q && ' [1080p]']);
    show('npSong', ShelfMusic.plexName({ title: 'Gold - Greatest Hits', artist: 'ABBA', year: 1992 }, { position: 1, title: 'Dancing Queen', discTotal: 1 }, 'flac', { year: settings.musicYear !== false, safeName: P.safeName }),
      [settings.musicYear !== false && ' (1992)']);
  }
  ['optIds', 'optQuality', 'optShowIds', 'optShowYear', 'optMusicYear'].forEach(function (id) { on(id, 'change', syncNames); });
  on('optOrder', 'change', syncKeyStates);
  // Privacy & Data: the full list lives in its own window.
  function toPrivacy(focusId) {
    $('settingsSheet').close(); openSheet('privacy');
    if (focusId) setTimeout(function () { $(focusId).focus(); }, 60);
  }
  on('setOpenPrivacy', 'click', function () { toPrivacy(); });
  on('setForgetLookups', 'click', function () { $('forgetLookups').click(); });
  on('setErase', 'click', function () { toPrivacy('eraseAll'); });

  // ---------- The app icon's style ----------
  // Drawn as SVGs here; Shelf's window, taskbar button and shortcuts get the same picture (see appicon.js).
  var ICON_STYLES = [
    { id: 'auto', name: 'Automatic', note: 'Matches the look' },
    { id: 'amber', name: 'Amber', src: 'assets/icon.svg' },
    { id: 'walnut', name: 'Walnut', src: 'assets/icon-70s.svg' },
    { id: 'sage', name: 'Sage', src: 'assets/icons/sage.svg' },
    { id: 'ocean', name: 'Ocean', src: 'assets/icons/ocean.svg' },
    { id: 'sunset', name: 'Sunset', src: 'assets/icons/sunset.svg' },
    { id: 'midnight', name: 'Midnight', src: 'assets/icons/midnight.svg' },
    { id: 'graphite', name: 'Graphite', src: 'assets/icons/graphite.svg' },
    { id: 'paper', name: 'Paper', src: 'assets/icons/paper.svg' }
  ];
  var ICON_SIZES = [16, 24, 32, 48, 64, 256];
  function iconStyle(id) { return ICON_STYLES.filter(function (x) { return x.id === id; })[0]; }
  if (!iconStyle(settings.appIcon)) settings.appIcon = 'auto';
  function iconUsed() { return settings.appIcon === 'auto' ? (settings.theme === 'seventies' ? 'walnut' : 'amber') : settings.appIcon; }
  (function buildIconPicker() {
    var box = $('iconPicker');
    ICON_STYLES.forEach(function (x) {
      var pic = x.id === 'auto'
        ? el('span', { class: 'ip-pic ip-auto', 'aria-hidden': 'true' }, [el('img', { src: 'assets/icon.svg', alt: '' }), el('img', { src: 'assets/icon-70s.svg', alt: '' })])
        : el('span', { class: 'ip-pic', 'aria-hidden': 'true' }, [el('img', { src: x.src, alt: '' })]);
      box.appendChild(el('button', { type: 'button', class: 'icon-pick', role: 'radio', 'data-icon-pick': x.id, 'aria-checked': 'false', title: x.note || '' },
        [pic, el('span', { class: 'ip-name', text: x.name })]));
    });
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-icon-pick]'); if (b) setAppIcon(b.dataset.iconPick, true); });
    box.addEventListener('keydown', function (e) {
      var d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      var ids = ICON_STYLES.map(function (x) { return x.id; });
      var next = ids[(ids.indexOf(settings.appIcon) + d + ids.length) % ids.length];
      setAppIcon(next, true); box.querySelector('[data-icon-pick="' + next + '"]').focus();
    });
  })();
  function syncIconPicker() {
    document.querySelectorAll('[data-icon-pick]').forEach(function (b) {
      var on = b.dataset.iconPick === settings.appIcon;
      b.setAttribute('aria-checked', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1;
    });
  }
  // The same picture as PNGs (for Windows), drawn from the SVG.
  function iconPngs(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        Promise.all(ICON_SIZES.map(function (n) {
          var c = document.createElement('canvas'); c.width = c.height = n;
          var g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, n, n);
          return new Promise(function (r) { c.toBlob(function (b) { b.arrayBuffer().then(function (ab) { r([n, new Uint8Array(ab)]); }); }, 'image/png'); });
        })).then(function (list) { var o = {}; list.forEach(function (x) { o[x[0]] = x[1]; }); resolve(o); }, reject);
      };
      img.onerror = function () { reject(new Error('Couldn’t draw the icon.')); };
      img.width = img.height = 256; img.src = src;
    });
  }
  var iconSent = load('appIconSent', 'amber'); // what Windows was last given (Amber is Shelf's own icon)
  function setAppIcon(id, fromUser) {
    if (!iconStyle(id)) id = 'auto';
    settings.appIcon = id; save('appIcon', id); syncIconPicker();
    var used = iconUsed();
    document.documentElement.dataset.icon = used;
    if (!native.setAppIcon || (used === iconSent && !fromUser)) return;
    var help = $('iconHelp');
    iconPngs(iconStyle(used).src).then(function (pngs) { return native.setAppIcon(id, used, pngs); }).then(function (r) {
      iconSent = used; save('appIconSent', used);
      if (fromUser) help.textContent = r && r.shortcuts ? 'Done: Shelf’s window, taskbar button and shortcuts use it now. (A pinned taskbar icon may update after you restart Windows.)'
        : r && r.canShortcuts ? 'Shown in Shelf’s window, on the taskbar and on Shelf’s desktop and Start menu shortcuts.'
          : 'Shown in Shelf’s window and on the taskbar while Shelf is open.';
    }).catch(function (e) { if (fromUser) help.textContent = 'Couldn’t change Windows’ icon: ' + e.message; });
  }
  setAppIcon(settings.appIcon, false);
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
    barSink(hex, lum > 0.55 ? '#1d1d1f' : '#f2f2f7');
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
    pushStep({ kind: 'rename' });
    render();
  }
  // After set-aside files were deleted, Undo may have nothing left to undo.
  function checkUndo() { canUndoAny().then(function (yes) { $('undoBar').hidden = !yes; render(); }); }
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
  window.Shelf = { tv: tvShows, busy: busy, addFiles: addFiles, items: function () { return items; }, selected: function () { return itemById(selectedId); }, swapFile: swapFile, setTheme: setTheme, fakeWindows: fakeWindows, _resolveAll: resolveAll, _work: work, _fixPlexOrder: fixPlexOrder, toast: toast, refresh: scheduleRender, serverChanged: serverChanged, checkUndo: checkUndo, music: music };
})();
