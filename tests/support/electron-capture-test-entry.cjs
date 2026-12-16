'use strict';

// Test-only Electron entry wrapper for `tests/desktop/av-desktop-capture.spec.mjs`.
// Captures the real session permission & display-media handlers registered by
// `desktop/build/app/main.cjs` without adding any test hook to production `desktop/main.cjs`.

const path = require('node:path');
const { app, desktopCapturer, dialog, systemPreferences } = require('electron');

const hook = {
  session: null,
  permissionCheckHandler: null,
  permissionRequestHandler: null,
  displayMediaRequestHandler: null,
  displayMediaOpts: undefined,
  originals: {
    getSources: desktopCapturer.getSources.bind(desktopCapturer),
    showMessageBox: dialog.showMessageBox.bind(dialog),
    getMediaAccessStatus: typeof systemPreferences.getMediaAccessStatus === 'function'
      ? systemPreferences.getMediaAccessStatus.bind(systemPreferences)
      : null,
    askForMediaAccess: typeof systemPreferences.askForMediaAccess === 'function'
      ? systemPreferences.askForMediaAccess.bind(systemPreferences)
      : null,
  },
};

globalThis.__sfCaptureHook = hook;

app.on('session-created', (ses) => {
  if (hook.session) return;
  hook.session = ses;

  const origSetCheck = ses.setPermissionCheckHandler.bind(ses);
  ses.setPermissionCheckHandler = (handler) => {
    hook.permissionCheckHandler = handler;
    return origSetCheck(handler);
  };

  const origSetReq = ses.setPermissionRequestHandler.bind(ses);
  ses.setPermissionRequestHandler = (handler) => {
    hook.permissionRequestHandler = handler;
    return origSetReq(handler);
  };

  const origSetDisplay = ses.setDisplayMediaRequestHandler.bind(ses);
  ses.setDisplayMediaRequestHandler = (handler, opts) => {
    hook.displayMediaRequestHandler = handler;
    hook.displayMediaOpts = opts;
    return origSetDisplay(handler, opts);
  };
});

const appMain = process.env.SF_DESKTOP_APP_MAIN || path.resolve(__dirname, '..', '..', 'desktop', 'build', 'app', 'main.cjs');
require(appMain);
