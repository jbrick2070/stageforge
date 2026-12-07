'use strict';

// Keep Electron in before-quit until the same real shutdown has completed.
// If an optional `canProceed()` guard returns false (e.g. a canceled dirty-work close prompt),
// do not close admissions or drain so the session remains usable.
function createQuitDrain({ canProceed, closeAdmissions, hasWork, drain, quit }) {
  let pending = null;
  let complete = false;
  return (event) => {
    if (!complete && !pending && typeof canProceed === 'function' && !canProceed(event)) {
      event.preventDefault();
      return;
    }
    closeAdmissions();
    if (complete || (!pending && !hasWork())) return;
    event.preventDefault();
    if (pending) return;
    pending = Promise.resolve().then(drain).catch(() => {}).finally(() => {
      complete = true;
      quit();
    });
  };
}

module.exports = { createQuitDrain };
