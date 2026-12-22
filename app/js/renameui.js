/*
 * Shelf — the Rename Now window: what will be renamed, moved or copied, and made smaller on the way.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfRename = function (app) {
  'use strict';
  var $ = app.$, fmtSize = app.fmtSize, isReady = app.isReady, linkedVideo = app.linkedVideo, music = app.music,
    native = app.native, needsReview = app.needsReview, refreshDupes = app.refreshDupes, save = app.save,
    settings = app.settings, splitOf = app.splitOf, syncGpu = app.syncGpu, syncOrderHelp = app.syncOrderHelp;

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
      $('setSearch').value = ''; app.settingsUi.findSetting('');
      app.settingsUi.showSetPage(app.settingsUi.setPage);
      app.settingsUi.syncKeyStates(); app.settingsUi.syncNames(); app.settingsUi.syncIconPicker();
    }
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  }

  var MODE_HELP = {
    move: 'Originals move into your library.',
    copy: 'Originals stay where they are; copies go into your library.',
    link: 'No extra disk space. Great for files you keep seeding. Library must be on the same drive.'
  };

  function readyItems() { return app.items.filter(isReady); }

  // Undo covers the last rename here or on your Plex server.
  function canUndoAny() {
    return Promise.all([native.canUndo(), native.plexLibraryCanUndo ? native.plexLibraryCanUndo() : false]).then(function (a) { return a[0] || a[1]; });
  }

  // Videos with a loud start (a channel's logo): turned down, unless you say not to.
  function quietRow(r) {
    var qs = r.filter(function (i) { return i.loudStart && !i.remote && i.fullPath; });
    $('renameQuietRow').hidden = !qs.length || settings.mode === 'link';
    if (qs.length) {
      $('renameQuiet').checked = settings.quietStarts !== false;
      $('renameQuietLabel').textContent = 'Turn down the loud start of ' + qs.length + ' video' + (qs.length === 1 ? '' : 's');
      $('renameQuietHelp').textContent = 'A logo before the episode much louder than the show (like Nickelodeon’s) is brought down to the show’s level. Only the sound changes. ' +
        (settings.mode === 'move' ? 'The originals go to the Recycle Bin.' : 'Your originals stay as they are.');
    }
  }

  function prepareRename() {
    refreshDupes();
    var r = readyItems();
    var movies = r.filter(function (i) { return i.kind === 'movie'; }).length;
    var songs = r.filter(function (i) { return i.kind === 'track'; }).length;
    var eps = r.length - movies - songs;
    var waiting = app.items.filter(needsReview).length;
    $('renameTitle').textContent = 'Rename ' + r.length + ' file' + (r.length === 1 ? '' : 's') + '?';
    $('renameSummary').textContent =
      [movies ? movies + ' movie file' + (movies === 1 ? '' : 's') : '', eps ? eps + ' TV file' + (eps === 1 ? '' : 's') : '', songs ? songs + ' music file' + (songs === 1 ? '' : 's') : ''].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1') +
      ' will get Plex names.' + (waiting ? ' ' + waiting + ' still need' + (waiting === 1 ? 's' : '') + ' a look and will be left alone.' : '') +
      (function () {
        var sp = r.filter(function (i) { return i.split; }); // videos only (subtitles follow along)
        if (!sp.length) return '';
        var pieces = sp.reduce(function (t, i) { return t + i.split.pieces.length; }, 0);
        var subsOfSplit = app.items.filter(function (i) { return i.parsed.isSubtitle && i.linkTo && linkedVideo(i) && linkedVideo(i).split && isReady(linkedVideo(i)); });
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
    quietRow(r);
    if (native.loudDone) native.loudDone().then(function () { quietRow(r); });
    // Videos whose sound tracks change (your language first, others removed, one added).
    var sn = r.filter(function (i) { return app.episodeUi.soundPlanFor(i); });
    $('renameSoundRow').hidden = !sn.length;
    if (sn.length) {
      $('renameSound').checked = settings.soundOn !== false;
      var only = settings.audioRule === 'only', ln = app.episodeUi.langLabel(settings.audioLang);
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
    if (r.retracked) w.push(app.episodeUi.soundWords(item, app.episodeUi.soundFor(item)) + '.');
    if (r.trashed) w.push('The original is in the Recycle Bin.');
    return w.join(' ');
  }

  function syncMode() {
    document.querySelectorAll('#modeSeg button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.mode === settings.mode ? 'true' : 'false'); });
    $('modeHelp').textContent = MODE_HELP[settings.mode];
  }

  return { openSheet: openSheet, readyItems: readyItems, canUndoAny: canUndoAny, prepareRename: prepareRename,
    smallerFor: smallerFor, smallerNote: smallerNote, smallerWords: smallerWords, syncMode: syncMode };
};
