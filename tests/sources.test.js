// Tests lookup source auth & caching behavior in app/js/sources.js.
// Run with: node tests/sources.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

(async () => {
  const calls = [];
  const sandbox = {
    URL,
    Promise,
    Map,
    Set,
    Math,
    Date,
    setTimeout,
    clearTimeout,
    AbortController,
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    fetch: async (url, opts) => {
      const auth = (opts && opts.headers && opts.headers.Authorization) || '';
      calls.push({ url, auth });
      if (auth === 'Bearer eyJgood-token') {
        return { ok: true, status: 200, json: async () => ({ images: {} }) };
      }
      return { ok: false, status: 401, json: async () => ({ status_message: 'Invalid API key' }) };
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'sources.js'), 'utf8'), sandbox);
  const S = sandbox.ShelfSources;

  // Testing a working v4 Bearer token must not cause a subsequent broken Bearer token to pass from cache.
  assert.strictEqual(await S.testTmdbKey('eyJgood-token'), true);
  assert.strictEqual(calls.length, 1);
  await assert.rejects(S.testTmdbKey('eyJbroken-token'), (e) => e && e.code === 'auth');
  assert.strictEqual(calls.length, 2, 'broken Bearer token must hit TMDB instead of cached /configuration');

  // Re-testing the same good token also bypasses cache (e.g. if revoked server-side).
  assert.strictEqual(await S.testTmdbKey('eyJgood-token'), true);
  assert.strictEqual(calls.length, 3, 'testTmdbKey must always bypass cache');

  console.log('2 sources auth-caching checks passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
