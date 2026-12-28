// Unit tests for renderer bug fixes (app.js, send.js, recutui.js, transfer.js) in a lightweight DOM sandbox.
// Run with: node tests/renderer-fixes.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../app/js/parser.js');

const ROOT = path.join(__dirname, '..');

function makeNode(tag, id) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const node = {
    tagName: String(tag || 'div').toUpperCase(),
    id: id || '',
    hidden: false,
    disabled: false,
    checked: false,
    indeterminate: false,
    value: '',
    textContent: '',
    innerHTML: '',
    title: '',
    open: false,
    scrollTop: 0,
    parentNode: { appendChild() {} },
    children: [],
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    classList: {
      add(...xs) { xs.forEach((x) => classes.add(x)); },
      remove(...xs) { xs.forEach((x) => classes.delete(x)); },
      toggle(x, on) { if (on === undefined) { if (classes.has(x)) classes.delete(x); else classes.add(x); } else if (on) classes.add(x); else classes.delete(x); },
      contains(x) { return classes.has(x); }
    },
    setAttribute(k, v) { attrs.set(k, String(v)); if (k.startsWith('data-')) node.dataset[k.slice(5)] = String(v); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild(c) { if (c) node.children.push(c); return c; },
    prepend(...xs) { node.children.unshift(...xs.filter(Boolean)); },
    replaceChildren(...xs) { node.children = xs.filter(Boolean); },
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
    removeEventListener(ev, fn) { if (listeners.has(ev)) listeners.get(ev).delete(fn); },
    dispatchEvent(ev) {
      const set = listeners.get(ev.type);
      if (set) [...set].forEach((fn) => fn.call(node, ev));
      if (typeof node['on' + ev.type] === 'function') node['on' + ev.type](ev);
    },
    click() { node.dispatchEvent({ type: 'click', target: node, preventDefault() {}, stopPropagation() {} }); },
    showModal() { node.open = true; },
    close() { if (!node.open) return; node.open = false; node.dispatchEvent({ type: 'close', target: node }); },
    focus() {},
    blur() {},
    select() {},
    closest() { return null; },
    querySelector() { return makeNode('div'); },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    getContext() { return null; }
  };
  return node;
}

// What index.html loads before app.js.
const runUtil = (sandbox) => ['util', 'updatesui', 'readerui', 'stripui', 'settingsui', 'reviewui', 'undoui', 'needsui', 'renameui', 'episodeui', 'fixui', 'disc', 'discui'].forEach((f) => vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app', 'js', f + '.js'), 'utf8'), sandbox));
function makeSandbox(nativeOverrides) {
  const byId = new Map();
  const getEl = (id) => {
    if (!byId.has(id)) byId.set(id, makeNode('div', id));
    return byId.get(id);
  };
  const winListeners = new Map();
  const doc = {
    documentElement: makeNode('html'),
    body: makeNode('body'),
    activeElement: null,
    getElementById: getEl,
    createElement: (tag) => makeNode(tag),
    createDocumentFragment: () => makeNode('fragment'),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
    querySelector: () => makeNode('div'),
    querySelectorAll: () => [],
    elementFromPoint: () => null,
    elementsFromPoint: () => [],
    addEventListener() {},
    removeEventListener() {}
  };
  const noopAsync = () => Promise.resolve(null);
  const native = Object.assign({
    platform: 'win32',
    version: () => Promise.resolve('2.14.0'),
    getLibrary: () => Promise.resolve(''),
    canUndo: () => Promise.resolve(false),
    plexLibraryCanUndo: () => Promise.resolve(false),
    getKey: () => Promise.resolve(''),
    setKey: () => Promise.resolve(true),
    setTheme: () => Promise.resolve('studio'),
    titleBar: () => Promise.resolve(true),
    gpuDecode: () => Promise.resolve({ mode: 'auto', available: [], broken: [], used: '' }),
    canListen: () => Promise.resolve(false),
    musicSoundReady: () => Promise.resolve(false),
    onDropFiles: () => {},
    onProgress: () => () => {},
    onCardProgress: () => () => {},
    onUpdateProgress: () => () => {},
    onModal: () => {},
    onSend: () => () => {},
    onFixProgress: () => () => {},
    onXfer: () => () => {},
    onXferDrop: () => {},
    onRecut: () => () => {},
    server: () => Promise.resolve({ set: false }),
    plexShowOrder: noopAsync
  }, nativeOverrides || {});

  const store = new Map();
  const sandbox = {
    console,
    Promise,
    Map,
    Set,
    Math,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON,
    Error,
    TypeError,
    URL,
    Uint8Array,
    Blob: class {},
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    innerWidth: 1200,
    innerHeight: 800,
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    document: doc,
    shelfNative: native,
    ShelfParser: P,
    ShelfSources: {
      forgetRemembered: () => Promise.resolve(),
      safeUrl: (u) => u,
      searchMovies: noopAsync,
      searchShowsFor: noopAsync,
      episodesFor: noopAsync
    },
    ShelfMusicUI: {
      create: () => ({
        add() {}, clear() {}, count() { return 0; }, ready() { return []; }, needsYou() { return 0; },
        ops() { return []; }, paint() {}, renderDetail() {}, changed() {}, open: () => {}
      })
    },
    addEventListener(ev, fn) { if (!winListeners.has(ev)) winListeners.set(ev, new Set()); winListeners.get(ev).add(fn); },
    removeEventListener(ev, fn) { if (winListeners.has(ev)) winListeners.get(ev).delete(fn); }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  return { sandbox, getEl };
}

(async () => {
  // 1. app.js: work() propagates rejections so fixPlexOrder does NOT mark plexFixed=true on failure.
  {
    const { sandbox, getEl } = makeSandbox({
      plexShowOrder: () => Promise.reject(new Error('Plex unreachable'))
    });
    runUtil(sandbox);
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app', 'js', 'app.js'), 'utf8'), sandbox);
    const shelf = sandbox.Shelf;

    await assert.rejects(
      shelf._work('Failing job', () => Promise.reject(new Error('boom'))),
      /boom/,
      'work() must reject when fn rejects'
    );

    const item = { plexShow: '/library/metadata/42', plexFixed: false, candidates: [{ title: 'Bonanza' }], choice: 0 };
    await shelf._fixPlexOrder(item);
    assert.strictEqual(item.plexFixed, false, 'failed plexShowOrder must not mark item as plexFixed');
    assert.match(getEl('toast').textContent, /Couldn’t change it/, 'shows error toast instead of success toast');
  }

  // 2. send.js: pickSpace, pickDupes, and pickShrink hold the `fixing` lock until the async SSH job finishes.
  {
    let finishDelete = null, finishAside = null, finishShrink = null;
    let spareListCalls = 0, dupeScanCalls = 0, shrinkListCalls = 0;
    const { sandbox, getEl } = makeSandbox({
      server: () => Promise.resolve({ set: true, hasLogin: true, host: 'plex.local', movies: '/m', tv: '/t', music: '/mu', options: {} }),
      plexSpareList: () => { spareListCalls++; return Promise.resolve({ files: [{ path: '/m/a.mkv.shelf-original', size: 100, kind: 'original' }] }); },
      plexSpareDelete: () => new Promise((r) => { finishDelete = () => r({ results: [{ path: '/m/a.mkv.shelf-original', ok: true }] }); }),
      plexLibraryScan: () => {
        dupeScanCalls++;
        return Promise.resolve({
          total: 2,
          files: [
            { remote: '/t/Show/Season 01/Show - S01E01.mkv', relPath: 'TV Shows/Show/Season 01/Show - S01E01.mkv', name: 'Show - S01E01.mkv', size: 100 },
            { remote: '/t/Show/Season 01/Show - S01E01-E02.mkv', relPath: 'TV Shows/Show/Season 01/Show - S01E01-E02.mkv', name: 'Show - S01E01-E02.mkv', size: 200 }
          ]
        });
      },
      plexSetAside: () => new Promise((r) => { finishAside = () => r({ results: [{ remote: '/t/Show/Season 01/Show - S01E01.mkv', ok: true }] }); }),
      plexShrinkList: () => { shrinkListCalls++; return Promise.resolve({ files: [{ path: '/mu/A/01.flac', rel: 'A/01.flac', size: 1000 }] }); },
      plexShrink: () => new Promise((r) => { finishShrink = () => r({ results: [{ ok: true, before: 1000, after: 200 }] }); })
    });
    sandbox.Shelf = { busy: () => ({ set() {}, done() {} }), items: () => [], toast() {}, checkUndo() {}, serverChanged() {} };
    runUtil(sandbox);
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app', 'js', 'send.js'), 'utf8'), sandbox);
    const flush = () => new Promise((r) => setTimeout(r, 15));
    await flush(); // let initial server() populate `st`

    // Free Up Space
    getEl('spaceBtn').click();
    await flush();
    assert.strictEqual(spareListCalls, 1);
    getEl('spGo').click();
    await flush();
    getEl('spaceBtn').click(); // must be ignored while plexSpareDelete is still running
    await flush();
    assert.strictEqual(spareListCalls, 1, 'pickSpace must keep fixing lock while plexSpareDelete is in flight');
    finishDelete();
    await flush();

    // Find Duplicates
    getEl('dupesBtn').click();
    await flush();
    assert.strictEqual(dupeScanCalls, 1);
    getEl('dpGo').click();
    await flush();
    getEl('dupesBtn').click(); // must be ignored while plexSetAside is still running
    await flush();
    assert.strictEqual(dupeScanCalls, 1, 'pickDupes must keep fixing lock while plexSetAside is in flight');
    finishAside();
    await flush();

    // Make Music Smaller
    getEl('shrinkBtn').click();
    await flush();
    assert.strictEqual(shrinkListCalls, 1);
    getEl('shGo').click();
    await flush();
    getEl('shrinkBtn').click(); // must be ignored while plexShrink is still running
    await flush();
    assert.strictEqual(shrinkListCalls, 1, 'pickShrink must keep fixing lock while plexShrink is in flight');
    finishShrink();
    await flush();
    // Once finished, lock is released again.
    getEl('spaceBtn').click();
    await flush();
    assert.strictEqual(spareListCalls, 2, 'fixing lock is released after async job completes');
    getEl('spaceSheet').close();
  }

  // 3. recutui.js: holds `running` lock throughout recutFix so a second scan cannot start concurrently.
  {
    let scanCalls = 0, finishFix = null;
    const { sandbox, getEl } = makeSandbox({
      recutScan: () => {
        scanCalls++;
        return Promise.resolve({
          checked: 1, server: false, serverSetUp: false, unread: [],
          found: [{ n: 0, before: 'Show - S01E01.mkv', after: 'Show - S01E02.mkv', at: 5, onServer: false }]
        });
      },
      recutFix: () => new Promise((r) => { finishFix = () => r({ results: [{ ok: true }], stopped: false, rescanned: 0 }); })
    });
    sandbox.Shelf = { busy: () => ({ set() {}, done() {} }), toast() {}, refresh() {} };
    runUtil(sandbox);
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app', 'js', 'recutui.js'), 'utf8'), sandbox);
    const flush = () => new Promise((r) => setTimeout(r, 15));

    getEl('recutBtn').click();
    await flush();
    assert.strictEqual(scanCalls, 1);
    getEl('rcGo').click();
    await flush();
    getEl('recutBtn').click(); // must be blocked while recutFix is running
    await flush();
    assert.strictEqual(scanCalls, 1, 'recutui must hold running lock while recutFix is in flight');
    finishFix();
    await flush();
    getEl('recutBtn').click(); // allowed again once recutFix settles
    await flush();
    assert.strictEqual(scanCalls, 2, 'recutui releases running lock after recutFix completes');
  }

  // 4. transfer.js: stops after falling back to server.home instead of recursing infinitely when home fails to list.
  {
    const listCalls = [];
    const { sandbox } = makeSandbox({
      xferStart: () => Promise.resolve({
        host: 'plex.local',
        server: { start: '/mnt/media', home: '/home/me', places: [] },
        pc: { start: 'C:\\Videos', places: [] },
        queue: { jobs: [] }
      }),
      xferListServer: (where) => {
        listCalls.push(where);
        if (listCalls.length > 5) throw new Error('infinite recursion detected');
        return Promise.reject(new Error('[FOLDER] Permission denied'));
      },
      xferListPC: () => Promise.resolve({ path: 'C:\\Videos', parent: 'C:\\', entries: [] })
    });
    sandbox.Shelf = { busy: () => ({ set() {}, done() {} }), toast() {} };
    runUtil(sandbox);
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app', 'js', 'transfer.js'), 'utf8'), sandbox);
    await sandbox.ShelfFiles.open();
    await new Promise((r) => setTimeout(r, 30));
    assert.deepStrictEqual(listCalls, ['/mnt/media', '/home/me'], 'falls back to home once and stops on failure');
    assert.strictEqual(sandbox.ShelfFiles._panes.server.error, 'Permission denied', 'records error on server pane instead of looping');
  }

  console.log('4 renderer fix checks passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
