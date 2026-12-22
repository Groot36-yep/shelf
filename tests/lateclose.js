// A dialog's "close" event comes with the next frame that's drawn: at once on a fast PC, late on a slow one or when
// the window is covered. This holds every one back a while, so a window that counts on it coming at once is caught.
'use strict';
module.exports = (win, ms) => win.evaluate((ms) => {
  window.addEventListener('close', (e) => {
    if (!e.isTrusted || !(e.target instanceof HTMLDialogElement)) return;
    e.stopImmediatePropagation();
    setTimeout(() => e.target.dispatchEvent(new Event('close')), ms);
  }, true);
}, ms || 1000);
