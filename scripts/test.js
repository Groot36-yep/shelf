/*
 * Runs Shelf's tests, several at once, and says plainly which ran, which failed and which were skipped (and why).
 *   node scripts/test.js             every tests/*.test.js
 *   node scripts/test.js --window    every tests/*.smoke.js (real windows; needs "playwright", see PLAYWRIGHT)
 *   node scripts/test.js parser scan only the ones whose names contain these
 * A test that can't run here exits with 77 after saying why. SHELF_MUST_RUN=name,name: skipping one of those is a failure
 * (GitHub's Linux run sets it, so the real-server tests can never quietly stop running).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2), windows = args.includes('--window'), only = args.filter((a) => !a.startsWith('--'));
const END = windows ? '.smoke.js' : '.test.js';
const SKIP = 77, LIMIT = 15 * 60000;
const NOT_HERE = ['packaged-scan.test.js']; // needs the built app: the Windows build runs it
const must = (process.env.SHELF_MUST_RUN || '').split(',').map((x) => x.trim()).filter(Boolean);
const atOnce = Number(process.env.SHELF_TESTS_AT_ONCE) || (windows ? Math.max(1, Math.min(3, Math.floor(os.cpus().length / 4))) : Math.max(2, Math.min(5, Math.floor(os.cpus().length / 2))));
const gh = !!process.env.GITHUB_ACTIONS;

const files = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith(END) && !NOT_HERE.includes(f) && (!only.length || only.some((o) => f.includes(o)))).sort();
// (The longest first, so one of them isn't left running alone at the end.)
const LONG = ['split.smoke.js', 'mark.smoke.js', 'recut.smoke.js', 'splitall.smoke.js', 'audiotracks.test.js', 'loudstart.test.js', 'healthcheck.test.js', 'crash.test.js'];
const place = (f) => (LONG.includes(f) ? LONG.indexOf(f) : LONG.length);
files.sort((a, b) => place(a) - place(b));
if (!files.length) { console.error('No tests match.'); process.exit(1); }

function run(file) {
  return new Promise((resolve) => {
    const began = Date.now(), child = spawn(process.execPath, [path.join('tests', file)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', late = false;
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { late = true; child.kill(); }, LIMIT);
    child.on('error', (e) => { out += e.stack; });
    child.on('close', (code) => {
      clearTimeout(timer);
      const skipped = /^.*\bskipped\b.*(?:needs|run node|isn’t available|not set up|no ).*$/im.exec(out);
      resolve({ name: file.slice(0, -3), code, out, late, secs: (Date.now() - began) / 1000, skipped: code === SKIP, part: code === 0 && skipped ? skipped[0].trim() : '' });
    });
  });
}

(async () => {
  const began = Date.now(), done = [];
  let next = 0;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (next < files.length) {
      const r = await run(files[next++]);
      done.push(r);
      const missing = (r.skipped || r.part) && must.includes(r.name);
      r.bad = missing || (r.code !== 0 && !r.skipped);
      console.log((r.bad ? 'FAIL ' : r.skipped ? 'SKIP ' : r.part ? 'PART ' : 'ok   ') + r.name + '  ' + r.secs.toFixed(1) + ' s' + (r.late ? '  (took too long)' : ''));
      if (r.skipped || r.part) console.log('       ' + (r.part || r.out.trim().split('\n').pop()));
      if (r.bad) { console.log(r.out.trim().split('\n').slice(-60).map((l) => '       ' + l).join('\n')); if (gh) console.log('::error::' + r.name + (missing ? ' was skipped, but has to run here' : ' failed')); }
      else if (gh && (r.skipped || r.part)) console.log('::notice::' + r.name + (r.skipped ? ' was skipped' : ' was only partly run'));
    }
  }));
  const n = (f) => done.filter(f).length;
  console.log('\n' + n((r) => !r.bad && !r.skipped) + ' passed' + (n((r) => r.part) ? ' (' + n((r) => r.part) + ' only partly run)' : '') + ', ' + n((r) => r.bad) + ' failed, ' + n((r) => r.skipped && !r.bad) + ' skipped, in ' + Math.round((Date.now() - began) / 1000) + ' s');
  process.exit(n((r) => r.bad) ? 1 : 0);
})();
