/*
 * Shelf — your shows, films and albums standing on the shelf at the top: pick one to see just its files. The room behind
 * takes its colour from the one you picked.
 * app: what it uses of js/app.js (listed there, where it starts).
 */
window.ShelfStrip = function (app) {
  'use strict';
  var $ = app.$, el = app.el, svgIcon = app.svgIcon, needsReview = app.needsReview, shelfTitle = app.shelfTitle;
  var picked = 'all', drawn = '', lit = '';

  function posterUrl(sh) {
    if (!app.settings.posters || sh.key === 'movies' || app.isAlbum(sh.key)) return '';
    var c = app.current(app.videoOf(sh.items[0]));
    return (c && c.poster) || '';
  }
  function subFor(its) {
    var a = its.filter(needsReview).length, busy = its.some(function (i) { return i.status === 'matching' || i.status === 'pending'; });
    return a ? a + (a === 1 ? ' needs you' : ' need you') : busy ? 'Looking up…' : its.length + (its.length === 1 ? ' file' : ' files');
  }
  function light(url) {
    if (url === lit) return;
    lit = url;
    var glow = $('roomGlow'), img = new Image();
    glow.classList.remove('on');
    if (!url) return;
    img.referrerPolicy = 'no-referrer';
    img.onload = function () {
      if (lit !== url) return;
      // The poster's middle, small and blurred, fading out downwards. (Stretched over the room it's as soft as a big blur.)
      var g = glow.getContext('2d'), W = glow.width, H = glow.height, h = W * img.naturalHeight / Math.max(1, img.naturalWidth);
      var light = parseFloat(getComputedStyle(glow).getPropertyValue('--room-light')) || 1;
      g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);
      g.filter = 'blur(9px) saturate(1.5) brightness(' + light + ')';
      g.drawImage(img, -W * 0.2, (H - h * 1.4) / 2, W * 1.4, h * 1.4);
      g.filter = 'none'; g.globalCompositeOperation = 'destination-in';
      var fade = g.createLinearGradient(0, H * 0.35, 0, H);
      fade.addColorStop(0, '#000'); fade.addColorStop(1, 'transparent');
      g.fillStyle = fade; g.fillRect(0, 0, W, H);
      glow.classList.add('on');
    };
    img.src = url;
  }
  // (It's drawn for a light room or a dark one: again when that changes.)
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { var url = lit; lit = ''; if (url) light(url); });
  function pick(key) {
    if (picked === key) return;
    picked = key; app.render(); app.entrance();
    var b = document.querySelector('.show-item[aria-current="true"]');
    if (b) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function tile(key, swatch, name, sub, attn) {
    return el('button', { type: 'button', class: 'show-item', 'aria-current': picked === key ? 'true' : 'false', 'data-show': key, title: name, onclick: function () { pick(key); } }, [
      swatch, el('span', { class: 'show-text' }, [el('span', { class: 'show-name', text: name }), el('span', { class: 'show-sub' + (attn ? ' attn' : ''), text: sub })]),
      attn ? el('span', { class: 'show-dot', 'aria-hidden': 'true' }) : null
    ]);
  }
  // Everything: the first four posters, together.
  function allSwatch(urls) {
    return el('span', { class: 'show-swatch all', 'aria-hidden': 'true' }, urls.length < 4 ? [svgIcon(['M4 7h16', 'M4 12h16', 'M4 17h10'])]
      : urls.slice(0, 4).map(function (u) { return el('img', { src: u, alt: '', referrerpolicy: 'no-referrer' }); }));
  }
  function render() {
    var nav = $('shows'), all = app.shelves(app.items);
    if (picked !== 'all' && !all.some(function (s) { return s.key === picked; })) picked = 'all';
    nav.hidden = all.length < 2;
    $('stage').classList.toggle('one-show', picked !== 'all' || all.length === 1);
    var urls = all.map(posterUrl), at = all.findIndex(function (s) { return s.key === picked; });
    light(at >= 0 ? urls[at] : urls.filter(Boolean)[0] || '');
    if (nav.hidden) { drawn = ''; return; }
    var info = all.map(function (s, i) { return [s.key, shelfTitle(s), subFor(s.items), s.items.filter(needsReview).length, urls[i], app.isAlbum(s.key) ? !!app.music.coverUrl(s.items[0]) : 0]; });
    // Only drawn again when something on it changed: the posters keep still while the files below are worked on.
    var sig = JSON.stringify([picked, app.settings.posters, app.items.length, info]);
    if (sig === drawn) return;
    drawn = sig;
    var had = nav.contains(document.activeElement) ? document.activeElement.getAttribute('data-show') : null;
    var attn = app.items.filter(needsReview).length;
    nav.classList.toggle('is-picked', picked !== 'all');
    nav.replaceChildren.apply(nav, [tile('all', allSwatch(urls.filter(Boolean)), 'All files', subFor(app.items), attn)].concat(all.map(function (s, i) {
      var sw = app.shelfPoster(s, 'show-swatch');
      // Its title stands in for the poster until that arrives (or for good, when there is none).
      if (s.key !== 'movies') { if (!sw.querySelector('img')) sw.textContent = ''; sw.prepend(el('span', { class: 'swatch-name', text: info[i][1] })); }
      return tile(s.key, sw, info[i][1], info[i][2], info[i][3]);
    })));
    edge();
    if (had != null) [].forEach.call(nav.children, function (b) { if (b.getAttribute('data-show') === had) b.focus({ preventScroll: true }); });
  }
  // More on the shelf than fits: its end fades out.
  function edge() { var n = $('shows'); n.classList.toggle('more-right', n.scrollWidth - n.clientWidth - n.scrollLeft > 8); }
  $('shows').addEventListener('scroll', edge, { passive: true });
  window.addEventListener('resize', edge);
  $('shows').addEventListener('wheel', function (e) { if (!e.deltaX && e.deltaY) { this.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  $('shows').addEventListener('keydown', function (e) {
    var to = e.key === 'ArrowRight' ? 'nextElementSibling' : e.key === 'ArrowLeft' ? 'previousElementSibling' : '';
    var b = to && document.activeElement[to];
    if (b) { e.preventDefault(); b.focus(); }
  });

  return { render: render, get picked() { return picked; }, set picked(k) { picked = k; } };
};
