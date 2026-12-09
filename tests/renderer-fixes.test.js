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

  console.log('1 renderer fix check passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
