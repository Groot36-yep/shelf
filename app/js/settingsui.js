/*
 * Shelf — the Settings window: its pages and search, the looks (themes), and the app icon's style.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfSettings = function (app) {
  'use strict';
  var $ = app.$, P = app.P, el = app.el, load = app.load, native = app.native, on = app.on, openSheet = app.openSheet,
    save = app.save, settings = app.settings;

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

  return { setTheme: setTheme, get setPage() { return setPage; }, showSetPage: showSetPage, openSettings: openSettings,
    findSetting: findSetting, syncKeyStates: syncKeyStates, syncNames: syncNames, syncIconPicker: syncIconPicker };
};
