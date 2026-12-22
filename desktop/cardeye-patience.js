'use strict';
/*
 * When has a graphics card become too slow to read title cards with? One that's short of memory (another program, a game, a
 * small card) still answers, but fifty times later than it should, and one whose driver hangs never does. The processor
 * takes a third of a second for what a healthy card does in a thirtieth, so past SLOW the card is only in the way.
 */
const SLOW = 800; // ms for one lot of frames
const DEBT = 3000; // ms over that, added up (quick answers pay it back): a moment's hiccup is no reason to change
const SILENT = 8000; // ms with something asked and no answer at all

function patience(now = Date.now) {
  let debt = 0, waiting = 0, last = now();
  return {
    asked() { if (!waiting++) last = now(); },
    answered(ms) { waiting = Math.max(0, waiting - 1); last = now(); debt = Math.max(0, debt + ms - SLOW); },
    // → why it should be given up on, or null
    over() { return debt > DEBT ? 'the graphics card is too slow' : waiting && now() - last > SILENT ? 'the graphics card doesn’t answer' : null; }
  };
}
module.exports = { patience, SLOW, DEBT, SILENT };
