// Dependency & packaging security regression checks.
// Run with: node tests/deps.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const U = require('../desktop/updates.js');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));

function atLeast(have, min) {
  return have === min || U.newer(have, min);
}

// GHSA-jr5w-w6x2-84p9: Electron < 44.12.2 ships without the eMudhra intermediate CA mitigation.
const pkgElectron = String((pkg.devDependencies && pkg.devDependencies.electron) || '').replace(/^[~^]/, '');
const lockElectron = String((lock.packages && lock.packages['node_modules/electron'] && lock.packages['node_modules/electron'].version) || '');
assert.ok(atLeast(pkgElectron, '44.12.2'), 'package.json electron must be >= 44.12.2 (got ' + pkgElectron + ')');
assert.ok(atLeast(lockElectron, '44.12.2'), 'package-lock.json electron must be >= 44.12.2 (got ' + lockElectron + ')');

// Shipped Electron fuses stay locked down.
const fuses = (pkg.build && pkg.build.electronFuses) || {};
assert.strictEqual(fuses.runAsNode, false, 'runAsNode must stay false');
assert.strictEqual(fuses.enableNodeOptionsEnvironmentVariable, false, 'NODE_OPTIONS must stay disabled');
assert.strictEqual(fuses.enableNodeCliInspectArguments, false, 'CLI inspect args must stay disabled');
assert.strictEqual(fuses.enableEmbeddedAsarIntegrityValidation, true, 'ASAR integrity validation must stay enabled');
assert.strictEqual(fuses.onlyLoadAppFromAsar, true, 'onlyLoadAppFromAsar must stay enabled');
assert.strictEqual(fuses.grantFileProtocolExtraPrivileges, false, 'file:// extra privileges must stay disabled');

console.log('2 dependency security checks passed');
