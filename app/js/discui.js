/*
 * Shelf — videos copied off a disc, whose names say nothing ("title_t00.mkv"): asks to read what's on the screen, looks the
 * title up, and puts reels of trailers with their movie. The deciding is in disc.js.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfDiscUi = function (app) {
  'use strict';
  var D = window.ShelfDisc, S = app.S, native = app.native;

  // Still going by the disc's own name: not looked up by name, nor picked by hand.
  function unnamed(item) { return !!(item.disc && item.kind === 'movie' && !item.linkTo && item.fullPath && item.parsed.isVideo && native.readDisc && !item.handSearched && !item.extraOf && item.status !== 'done'); }
  function toRead() { return app.items.filter(function (i) { return unnamed(i) && !i.discRead; }); }

  // ---------- Trailers: named after the movie they came with ----------
  function mainOf(item) { return item.extraOf ? app.itemById(item.extraOf) : null; }
  // Plex shows what's in a movie's "Trailers" folder as its extras.
  function plexFor(item, moviePlex) {
    if (!moviePlex || moviePlex.folder[0] !== 'Movies') return null;
    var all = app.items.filter(function (i) { return i.extraOf === item.extraOf; });
    return { folder: moviePlex.folder.concat('Trailers'), file: 'Trailers' + (all.length > 1 ? ' ' + (all.indexOf(item) + 1) : '') + '.' + item.parsed.ext };
  }
  function folderOf(i) { return String(i.fullPath).replace(/[\\/][^\\/]*$/, '').toLowerCase(); }
  function putWithMovie(item) {
    var movies = app.items.filter(function (i) { return i !== item && i.fullPath && i.kind === 'movie' && i.parsed.isVideo && !i.reel && folderOf(i) === folderOf(item); });
    movies.sort(function (a, b) { return (b.minutes || 0) - (a.minutes || 0) || b.size - a.size; });
    item.candidates = []; item.choice = 0;
    if (movies[0]) { item.extraOf = movies[0].id; item.status = 'matched'; item.error = ''; } else {
      item.status = 'nomatch'; item.error = 'A reel of trailers for other videos, with no movie beside it in the folder.';
    }
  }
  function notTrailers(item) {
    app.undo.remember('“' + item.name + '” isn’t trailers');
    item.reel = null; item.extraOf = null; item.notReel = true;
    identify(item).then(app.render);
  }

  // ---------- Which movie it is, from the words on its screen ----------
  function identify(item) {
    var frames = item.discRead, tries = D.queries(frames), found = {}, list = [];
    item.status = 'matching'; item.error = ''; item.needsKey = false; item.candidates = []; item.choice = 0; item.confirmed = false;
    app.scheduleRender();
    var judged = function () { return D.judge(Object.keys(found).map(function (k) { return found[k]; }), frames, item.minutes); };
    // How long the likeliest ones are: two films can share a title, and a short title alone proves little.
    var measure = function () {
      return Promise.all(judged().slice(0, 4).filter(function (c) { return c.runtime == null; }).map(function (c) {
        return S.movieRuntime(c.id, app.settings.tmdbKey).then(function (m) { found[c.id].runtime = m || 0; }, function () { found[c.id].runtime = 0; });
      }));
    };
    var next = function (i) {
      if (i >= tries.length || (list[0] && list[0].sure)) return Promise.resolve();
      item.sent = { to: 'TMDB', text: tries.slice(0, i + 1).join('”, “') };
      return S.searchMovies(tries[i], null, app.settings.tmdbKey).then(function (cands) {
        cands.forEach(function (c) { found[c.id] = found[c.id] || c; });
        return measure();
      }).then(function () { list = judged(); return next(i + 1); });
    };
    return next(0).then(function () {
      item.candidates = list.slice(0, 6);
      if (!list.length) { item.status = 'nomatch'; item.error = 'Shelf read the first minutes but found no movie title it knows. Search by name (for a TV episode, search for the show).'; return; }
      item.status = list[0].sure ? 'matched' : 'review';
      item.error = list[0].sure ? '' : 'These words were on the screen, but Shelf isn’t sure. Check it below.';
    }, function (err) {
      item.status = 'error'; item.error = err.message || 'Lookup failed';
      if (err.code === 'nokey' || err.code === 'auth') item.needsKey = true;
    }).then(function () { app.followVideo(item); app.scheduleRender(); });
  }
  // Instead of searching TMDB for "title t00". → true when it's been dealt with here
  function match(item) {
    if (!unnamed(item) || item.parsed.ids) return null;
    if (item.discRead) return identify(item);
    item.status = 'nomatch'; item.error = 'This name comes from the disc and says nothing about the video. Read Title Cards finds out what it is.';
    app.scheduleRender();
    return Promise.resolve();
  }

  function read(files) {
    if (app.scanning || !files.length) return Promise.resolve(false);
    var reader = app.reader, job = app.busy('Waiting for your OK…'), stopped = false;
    app.scanning = true; app.render();
    var done = function () { app.scanning = false; job.done(); files.forEach(function (i) { i.scan = null; }); app.render(); };
    var off = native.onCardProgress(function (p) {
      var it = files.filter(function (i) { return i.fullPath === p.path; })[0];
      if (p.kind === 'queue') { files.forEach(function (i) { i.scan = 'queued'; i.scanFrac = 0; }); reader.start(p.total); }
      if (p.kind === 'start') { files.forEach(function (i) { if (i.scan === 'reading') i.scan = null; }); if (it) it.scan = 'reading'; reader.file(p.file, p.index, p.total); job.set('Reading ' + (p.index + 1) + ' of ' + p.total + '…'); }
      if (p.kind === 'read') { reader.read(p, it && it.name); return; }
      if (p.kind === 'step') { if (it) it.scanFrac = p.frac; reader.progress((p.index + p.frac) / p.total); }
      if (p.kind === 'end') stopped = p.stopped;
      app.scheduleRender();
    });
    return native.readDisc(files.map(function (i) { return i.fullPath; })).then(function (res) {
      if (!res) { reader.hide(); app.toast('Cancelled. No videos were read.'); return false; }
      var got = files.filter(function (i) { var r = res[i.fullPath]; return r && r.frames; }), failed = files.filter(function (i) { return (res[i.fullPath] || {}).error; });
      got.forEach(function (i) {
        var r = res[i.fullPath];
        if (r.secs) i.minutes = r.secs / 60;
        i.discRead = r.frames; i.scan = null;
        i.reel = i.notReel ? null : D.trailerReel(r.frames);
      });
      job.set('Looking up the titles…');
      return got.filter(function (i) { return !i.reel; }).reduce(function (p, i) { return p.then(function () { return identify(i); }); }, Promise.resolve()).then(function () {
        var reels = got.filter(function (i) { return i.reel; });
        reels.forEach(putWithMovie);
        var known = got.filter(function (i) { return !i.reel && i.candidates.length; }).length;
        var says = [known ? 'Recognised ' + known + (known === 1 ? ' movie' : ' movies') : '', reels.length ? (known ? 'f' : 'F') + 'ound ' + reels.length + (reels.length === 1 ? ' reel' : ' reels') + ' of trailers' : ''].filter(Boolean).join(' and ');
        reader.end((says || 'No title Shelf knows was on the screen') + '.' + (failed.length ? ' Couldn’t read ' + failed.map(function (i) { return i.name + ' (' + res[i.fullPath].error + ')'; }).slice(0, 3).join('; ') + '.' : ''),
          stopped ? 'Stopped' : 'Finished reading', got.length + ' of ' + files.length + (files.length === 1 ? ' video' : ' videos'));
        return !stopped;
      });
    }).catch(function (e) { reader.hide(); app.toast('Couldn’t read the title cards: ' + app.plainError(e)); return false; })
      .then(function (ok) { off(); done(); return ok; });
  }

  // ---------- What the list and the details say about them ----------
  function known(item) {
    if (item.extraOf) return ['card', 'Trailers', 'One title after another: a reel of trailers. It goes in the movie’s Trailers folder'];
    if (item.reel) return ['attn', 'Trailers', item.error];
    if (item.status === 'nomatch' && unnamed(item) && !item.discRead) return ['attn', 'Not read yet', item.error];
    if (item.status === 'matched' && item.discRead && !item.handSearched && !item.confirmed) return ['card', 'Title card', 'Read from the title in the video'];
    return null;
  }
  function question(item, search) {
    if (item.reel) return { title: '“' + item.name + '” is a reel of trailers', text: 'It shows one title after another, and there’s no movie beside it in the folder to keep it with.',
      actions: [{ label: 'It’s Not Trailers', run: function () { notTrailers(item); } }] };
    if (!unnamed(item)) return null;
    if (!item.discRead) return { title: 'What’s on “' + item.name + '”?', text: 'The name comes from the disc and says nothing. Shelf can read the title in the video and look it up. It asks first.',
      actions: [{ label: 'Read Title Cards', run: function () { read(toRead()); } }, { label: 'Search by Name…', link: true, run: search }] };
    return { title: 'What’s on “' + item.name + '”?', text: item.error, actions: [{ label: 'Search by Name…', run: search }] };
  }
  function issue(item) {
    return item.extraOf ? { kind: 'check', title: 'A reel of trailers', text: 'This video shows one title after another, so it goes in the movie’s Trailers folder. Plex lists it under the movie’s extras.',
      actions: [{ label: 'It’s Not Trailers', link: true, run: function () { notTrailers(item); } }] } : null;
  }

  return { isDiscName: D.isDiscName, toRead: toRead, read: read, match: match, mainOf: mainOf, plexFor: plexFor, known: known, question: question, issue: issue };
};
