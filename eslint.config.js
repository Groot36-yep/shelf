// What the linter looks for: real mistakes (names that don't exist, code that never runs, things nobody uses), errors
// swallowed without a word of why, and functions growing without end. Style is left alone.
'use strict';
const globals = require('globals');

const rules = {
  'no-undef': 'error', 'no-unreachable': 'error', 'no-dupe-keys': 'error', 'no-dupe-args': 'error', 'no-dupe-else-if': 'error', 'no-duplicate-case': 'error',
  'no-const-assign': 'error', 'no-self-assign': 'error', 'no-self-compare': 'error', 'no-func-assign': 'error', 'no-redeclare': 'error', 'no-unsafe-negation': 'error',
  'no-unsafe-finally': 'error', 'no-sparse-arrays': 'error', 'no-loss-of-precision': 'error', 'no-async-promise-executor': 'error', 'use-isnan': 'error', 'valid-typeof': 'error',
  'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error', 'no-debugger': 'error', 'no-throw-literal': 'error', 'getter-return': 'error',
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-empty': 'error', // an empty catch has to say why that's fine
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }]
};
// No file grows past what the biggest one is today: something new goes in a file of its own.
const SIZE = { 'max-lines': ['error', 2400], 'max-lines-per-function': ['error', { max: 250, IIFEs: false }] };

// Longer already: these may only shrink. (Most are one setup function holding many small ones; the truly long ones are
// scanFileNow in scan.js, the reading in readcards.js, resolveFrom in parser.js and matchCardTextNow in cardmatch.js.)
const LONG = { 'app/js/cardmatch.js': 1125, 'app/js/fixui.js': 308, 'app/js/musicui.js': 503, 'app/js/parser.js': 406, 'desktop/main.js': 606, 'desktop/plexfix.js': 425,
  'desktop/plexsend.js': 519, 'desktop/readcards.js': 488, 'desktop/scan.js': 894, 'desktop/transfer.js': 644 };

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'dist-test/**', 'build/**', 'docs/**'] },
  { files: ['desktop/**/*.js', 'app/js/**/*.js'], rules: SIZE },
  ...Object.keys(LONG).map((f) => ({ files: [f], rules: { 'max-lines-per-function': ['error', { max: LONG[f], IIFEs: false }] } })),
  { files: ['desktop/**/*.js', 'scripts/**/*.js', '*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: globals.node }, rules },
  { files: ['tests/**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: Object.assign({}, globals.node, globals.browser, { ShelfEditor: 'readonly' }) }, rules },
  { files: ['app/js/**/*.js'], languageOptions: { ecmaVersion: 2020, sourceType: 'script', globals: Object.assign({}, globals.browser, { module: 'readonly', globalThis: 'readonly', require: 'readonly', ShelfEditor: 'readonly', ShelfMusic: 'readonly' }) }, rules }
];
