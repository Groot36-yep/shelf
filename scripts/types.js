/*
 * The type checker over the app's own side (desktop/, and what it uses of app/js). The code is plain JavaScript, so a few
 * habits the checker dislikes (adding a property to an error or an array) are listed in types-known.txt. Anything not
 * on that list fails. After looking a new one over:  node scripts/types.js --accept
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), KNOWN = path.join(__dirname, 'types-known.txt');

const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'jsconfig.json', '--pretty', 'false'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
const now = (r.stdout || '').split('\n').map((l) => /^(\S+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(l.trim())).filter(Boolean)
  .map((m) => ({ at: m[1] + ':' + m[2], text: m[3] + ' ' + m[4], key: m[1] + ' ' + m[3] + ' ' + m[4].replace(/import\("[^"]*"\)/g, 'import').slice(0, 160) }));
if (r.error || (r.status && !now.length)) { console.error(r.error || r.stdout || r.stderr); process.exit(1); }
if (process.argv.includes('--accept')) { fs.writeFileSync(KNOWN, now.map((x) => x.key).sort().join('\n') + '\n'); console.log(now.length + ' listed as known'); process.exit(0); }
const left = new Map();
fs.readFileSync(KNOWN, 'utf8').split(/\r?\n/).filter(Boolean).forEach((k) => left.set(k, (left.get(k) || 0) + 1));
const fresh = now.filter((x) => { const n = left.get(x.key) || 0; if (n) left.set(x.key, n - 1); return !n; });
fresh.forEach((x) => console.log(x.at + '  ' + x.text));
console.log(fresh.length ? '\n' + fresh.length + ' new type problem(s)' : 'No new type problems (' + now.length + ' known)');
process.exit(fresh.length ? 1 : 0);
