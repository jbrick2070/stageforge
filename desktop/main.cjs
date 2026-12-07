const { app, BrowserWindow, dialog, ipcMain, Menu, net, powerMonitor, protocol, session, shell, systemPreferences, webContents } = require('electron');
const { open: openFileHandle } = require('node:fs/promises');
const path = require('node:path');
const { isAppPage, isEditorPage, createRendererHandler, serialDeviceKey, selectVisibleSerialPorts } = require('./protocol.cjs');
const { createArtNetRxMux } = require('./artnet-rx.cjs');
const { createArtNetInput } = require('./artnet-input.cjs');
const { createPsnInput } = require('./psn-input.cjs');
const { decodePsnPacket, PSN_MAX_PACKET_BYTES } = require('./psn-protocol.cjs');
const { createMvrXchange } = require('./mvr-xchange.cjs');
const mvrXchangeProtocol = require('./mvr-xchange-protocol.cjs');
const { createQuitDrain } = require('./quit-drain.cjs');
const { createDmxController } = require('./dmx-sender.cjs');
const { createDmxIpcHandlers, isAuthorizedDmxSender } = require('./dmx-ipc.cjs');
const { createShowControlService } = require('./show-control-service.cjs');
const { createShowControlIpcHandlers } = require('./show-control-ipc.cjs');
const { createViewerModeTracker, createViewerIpcHandler } = require('./viewer-ipc.cjs');
const { createOutputInterlock, sameAuthority } = require('./output-interlock.cjs');
const { createAiBridgeService } = require('./ai-bridge-service.cjs');
const { createAiBridgeIpcHandlers } = require('./ai-bridge-ipc.cjs');
const { formatShowSchemaRange } = require('./schema-registry.cjs');

const startUrl = 'stageforge://app/';
const rendererRoot = path.join(__dirname, 'renderer');
const isMac = process.platform === 'darwin';
const MAX_TEXT_BYTES = 32 * 1024 * 1024;
const MAX_BINARY_BYTES = 512 * 1024 * 1024;
const showSchemaRange = formatShowSchemaRange();
const rigFilters = [{ name: 'StageForge rig', extensions: ['json'] }];
const showFilters = [{ name: `StageForge show JSON (${showSchemaRange})`, extensions: ['json'] }];
const bundleFilters = [{ name: 'StageForge show bundle', extensions: ['zip'] }];
const openFilters = [{ name: `StageForge shows (${showSchemaRange}), bundles, rigs and MVR scenes`, extensions: ['json', 'zip', 'mvr'] }];
const viewerOpenFilters = [{ name: `StageForge shows (${showSchemaRange}) and bundles`, extensions: ['json', 'zip'] }];
const exportsBySuffix = [
  ['.stageforge.zip', 'Save show bundle', bundleFilters],
  ['.mvr', 'Export MVR scene', [{ name: 'MVR scene (DIN SPEC 15801)', extensions: ['mvr'] }]],
  ['.stageforge.show.json', 'Save show', showFilters],
  ['.stageforge.loose.json', 'Save loose show manifest', showFilters],
  ['.stageforge.json', 'Export rig', rigFilters],
  ['.dxf', 'Export CAD plan', [{ name: 'DXF drawing', extensions: ['dxf'] }]],
  ['.glb', 'Export 3D scene', [{ name: 'glTF binary', extensions: ['glb'] }]],
  ['.patch-sheet.csv', 'Export patch sheet', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.instrument-schedule.csv', 'Export instrument schedule', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.channel-hookup.csv', 'Export channel hookup', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.cue-sheet.csv', 'Export cue sheet', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.commissioning-record.csv', 'Export commissioning record', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.patch.csv', 'Export channel patch', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.equipment.csv', 'Export equipment list', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.rigging-power.csv', 'Export rigging and power report', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.point-loads.csv', 'Export support reactions', [{ name: 'CSV table', extensions: ['csv'] }]],
];

protocol.registerSchemesAsPrivileged([{
  scheme: 'stageforge',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

const serveRenderer = createRendererHandler({
  fetchFile: (fileUrl) => net.fetch(fileUrl),
  rendererRoot,
});

function parseTestPort(raw) {
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const port = Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : undefined;
}

function resolveTestPorts() {
  // Never honour test port overrides in packaged production builds.
  if (app.isPackaged) return null;
  const sacn = parseTestPort(process.env.STAGEFORGE_DMX_TEST_PORT);
  const artnet = parseTestPort(process.env.STAGEFORGE_DMX_TEST_ARTNET_PORT || process.env.STAGEFORGE_DMX_TEST_PORT);
  const artnetDiscovery = parseTestPort(process.env.STAGEFORGE_DMX_TEST_DISCOVERY_PORT);
  const artnetRx = parseTestPort(process.env.STAGEFORGE_ARTNET_RX_TEST_PORT);
  const sacnRx = parseTestPort(process.env.STAGEFORGE_SACN_RX_TEST_PORT);
  const artnetTcTx = parseTestPort(process.env.STAGEFORGE_ARTNET_TC_TX_TEST_PORT);
  if (!sacn && !artnet && !artnetDiscovery && !artnetRx && !sacnRx && !artnetTcTx) return null;
  return { sacn, artnet, artnetDiscovery, artnetRx, sacnRx, artnetTcTx };
}

let dmx = null;
let artnetRx = null;
let artnetInput = null;
let psnInput = null;
let mvrXchange = null;
let showControl = null;
let outputInterlock = null;
let aiBridge = null;
const viewerTracker = createViewerModeTracker();
// Serial device grants live only in memory for this session (never persisted across launches).
const grantedSerialDevices = new Map();
const extendedPatchWindows = new Set();
const dirtyWindows = new Set();
const confirmedCloseWindows = new Set();
const psnBlockedWindows = new Set();
const mvrBlockedWindows = new Set();

function confirmCloseWindowIfDirty(win) {
  if (!win || win.isDestroyed()) return true;
  const id = win.webContents?.id;
  if (typeof id !== 'number' || !dirtyWindows.has(id) || confirmedCloseWindows.has(id)) return true;
  const choice = dialog.showMessageBoxSync(win, {
    type: 'warning',
    buttons: ['Keep editing', 'Discard & close'],
    defaultId: 0,
    cancelId: 0,
    title: 'Unsaved show changes',
    message: 'You have unsaved show changes in StageForge.',
    detail: 'Save your show to disk first, or discard and close (local session recovery remains available).',
  });
  if (choice === 1) {
    confirmedCloseWindows.add(id);
    return true;
  }
  return false;
}

const isViewerUrl = (url) => URL.canParse(url) && new URL(url).searchParams.has('view');
const isSimulationPage = (url) => isAppPage(url) && !isEditorPage(url);

function isMvrRestricted(wcId) {
  if (mvrBlockedWindows.has(wcId) || viewerTracker.isViewerWindow(wcId)) return true;
  const contents = webContents.fromId(wcId);
  return !contents || contents.isDestroyed() || isViewerUrl(contents.getURL());
}

function notifyDmxAuthorityRevoked(wcId, authority, reason) {
  const contents = webContents.fromId(wcId);
  if (contents && !contents.isDestroyed() && isAppPage(contents.getURL())) {
    contents.send('stageforge:dmx-authority-revoked', authority, reason);
  }
}

function revokeDesktopInputsForLifecycle(reason) {
  outputInterlock?.invalidateAllDmxEligibility((wcId, authority) => notifyDmxAuthorityRevoked(wcId, authority, reason));
  void stopDesktopInputs();
}

function stopDesktopInputs(wcId, forget = false) {
  return Promise.allSettled([
    forget ? artnetInput?.forgetWindow(wcId) : artnetInput?.stopForWindow(wcId),
    forget ? psnInput?.forgetWindow(wcId) : psnInput?.stopForWindow(wcId),
    forget ? mvrXchange?.forgetWindow(wcId) : mvrXchange?.stopForWindow(wcId),
    dmx?.cancelDiscover(wcId),
  ]);
}

function syncMenuForWindow(win) {
  const menu = Menu.getApplicationMenu();
  if (!menu) return;
  const target = win && !win.isDestroyed()
    ? win
    : (BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null);
  const contents = target && !target.isDestroyed() ? target.webContents : null;
  const activeContents = contents && !contents.isDestroyed() ? contents : null;
  const restricted = Boolean(activeContents && viewerTracker.isViewerWindow(activeContents.id));
  viewerTracker.applyMenuRestrictions(menu, restricted);
  const fileMenu = menu.getMenuItemById('file-menu');
  if (fileMenu) fileMenu.enabled = !isSimulationPage(activeContents?.getURL());
  const rigExport = menu.getMenuItemById('file-export-rig');
  if (rigExport) {
    const extended = Boolean(activeContents && extendedPatchWindows.has(activeContents.id));
    rigExport.enabled = !restricted && !extended;
    rigExport.label = extended ? 'Export rig… (use Show JSON or Bundle)' : 'Export rig…';
  }
}

function restoreBackgroundThrottling(wcId) {
  if (typeof wcId !== 'number') return;
  const wc = webContents.fromId(wcId);
  if (wc && !wc.isDestroyed()) {
    try { wc.setBackgroundThrottling(true); } catch { /* ignore */ }
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 540, minHeight: 420,
    title: 'StageForge', backgroundColor: '#000000', icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  const wc = win.webContents;
  const wcId = wc.id;
  let replacingRenderer = false;
  wc.on('will-navigate', (event, url) => {
    if (!isAppPage(url)) event.preventDefault();
  });
  wc.on('did-start-navigation', (details) => {
    if (details?.isMainFrame && isViewerUrl(details.url)) void mvrXchange?.stopForWindow();
    if (details?.isMainFrame && details.isSameDocument && URL.canParse(details.url) &&
        new URL(details.url).searchParams.has('view')) void psnInput?.stopForWindow(wcId);
    if (details && details.isMainFrame && !details.isSameDocument) {
      replacingRenderer = true;
      mvrBlockedWindows.add(wcId);
      extendedPatchWindows.delete(wcId);
      dirtyWindows.delete(wcId);
      confirmedCloseWindows.delete(wcId);
      viewerTracker.clearWindow(wcId);
      syncMenuForWindow();
      // Keep a closing native serial claim until the old renderer releases it or is replaced.
      outputInterlock?.revokeWindowDmxEligibility(wcId,
        (owner, authority) => notifyDmxAuthorityRevoked(owner, authority, 'navigation'));
      void stopDesktopInputs(wcId, true);
      psnBlockedWindows.add(wcId);
      if (dmx && dmx.ownerId === wcId) void dmx.shutdown('navigation');
      if (showControl && showControl.ownerId === wcId) void showControl.shutdown();
      if (aiBridge && aiBridge.ownerId === wcId) void aiBridge.disable('navigation', { skipQuiesceWait: true });
    }
  });
  wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame && isViewerUrl(url)) void mvrXchange?.stopForWindow();
  });
  wc.on('did-finish-load', () => {
    syncMenuForWindow(win);
    if (!replacingRenderer) return;
    replacingRenderer = false;
    psnBlockedWindows.delete(wcId);
    mvrBlockedWindows.delete(wcId);
    outputInterlock?.clearWindowClaims(wcId);
  });
  wc.on('render-process-gone', () => {
    psnBlockedWindows.add(wcId);
    mvrBlockedWindows.add(wcId);
    extendedPatchWindows.delete(wcId);
    dirtyWindows.delete(wcId);
    confirmedCloseWindows.delete(wcId);
    viewerTracker.clearWindow(wcId);
    syncMenuForWindow();
    if (outputInterlock) outputInterlock.clearWindowClaims(wcId);
    void stopDesktopInputs(wcId, true);
    if (dmx && dmx.ownerId === wcId) void dmx.shutdown('renderer-crash');
    if (showControl && showControl.ownerId === wcId) void showControl.shutdown();
    if (aiBridge && aiBridge.ownerId === wcId) void aiBridge.disable('renderer-crash', { skipQuiesceWait: true });
  });
  win.on('unresponsive', () => {
    outputInterlock?.revokeWindowDmxEligibility(wcId,
      (owner, authority) => notifyDmxAuthorityRevoked(owner, authority, 'window unresponsive'));
    void stopDesktopInputs(wcId);
    if (dmx && dmx.ownerId === wcId && dmx.active) void dmx.shutdown('heartbeat-timeout');
  });
  wc.on('destroyed', () => {
    psnBlockedWindows.delete(wcId);
    mvrBlockedWindows.delete(wcId);
    extendedPatchWindows.delete(wcId);
    dirtyWindows.delete(wcId);
    confirmedCloseWindows.delete(wcId);
    viewerTracker.clearWindow(wcId);
    syncMenuForWindow();
    if (outputInterlock) outputInterlock.clearWindowClaims(wcId);
    void stopDesktopInputs(wcId, true);
    if (dmx && dmx.ownerId === wcId) void dmx.shutdown('window-destroyed');
    if (showControl && showControl.ownerId === wcId) void showControl.shutdown();
    if (aiBridge && aiBridge.ownerId === wcId) void aiBridge.disable('window-destroyed', { skipQuiesceWait: true });
  });
  win.on('close', (event) => {
    // Prompt before closing a dirty editor window and BEFORE blocking or stopping admissions (DL9).
    if (!confirmCloseWindowIfDirty(win)) {
      event.preventDefault();
      return;
    }
    mvrBlockedWindows.add(wcId);
    void stopDesktopInputs(wcId);
    psnBlockedWindows.add(wcId);
  });
  wc.on('will-prevent-unload', () => {
    // If close is prevented, restore blocked window admissions so the open session remains usable.
    mvrBlockedWindows.delete(wcId);
    psnBlockedWindows.delete(wcId);
    confirmedCloseWindows.delete(wcId);
  });
  win.on('closed', () => {
    dirtyWindows.delete(wcId);
    confirmedCloseWindows.delete(wcId);
    viewerTracker.clearWindow(wcId);
    syncMenuForWindow();
    if (outputInterlock) outputInterlock.clearWindowClaims(wcId);
    void stopDesktopInputs(wcId, true);
    if (dmx && dmx.ownerId === wcId) void dmx.shutdown('window-closed');
    if (showControl && showControl.ownerId === wcId) void showControl.shutdown();
    if (aiBridge && aiBridge.ownerId === wcId) void aiBridge.disable('window-closed', { skipQuiesceWait: true });
  });
  win.on('session-end', () => {
    psnInput?.closeAdmissions();
    mvrXchange?.closeAdmissions();
    revokeDesktopInputsForLifecycle('desktop session ended');
    if (dmx && dmx.active) void dmx.shutdown('session-end');
    if (showControl && showControl.active) void showControl.shutdown();
    if (aiBridge && aiBridge.active) void aiBridge.disable('session-end', { skipQuiesceWait: true });
  });
  wc.setWindowOpenHandler(({ url }) => {
    // The rig drawer links to the speaker manufacturer's product specifications,
    // and the show format / experimental DMX note link to this repository.
    if (URL.canParse(url) && (new URL(url).origin === 'https://www.l-acoustics.com' ||
        url === 'https://github.com/jbrick2070/stageforge' ||
        url === 'https://github.com/jbrick2070/stageforge/blob/main/docs/show-format.md')) {
      void shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  void win.loadURL(startUrl);
  return win;
}

async function readBoundedFile(filename, binary) {
  const fh = await openFileHandle(filename, 'r');
  try {
    const info = await fh.stat();
    if (!info.isFile()) throw new Error('Choose a regular file.');
    const limit = binary ? MAX_BINARY_BYTES : MAX_TEXT_BYTES;
    if (info.size > limit) {
      throw new Error(binary
        ? 'This show exceeds the 512 MiB in-memory bundle limit.'
        : 'This JSON file exceeds the 32 MiB limit.');
    }
    const buf = await fh.readFile();
    if (buf.byteLength > limit) {
      throw new Error(binary
        ? 'This show exceeds the 512 MiB in-memory bundle limit.'
        : 'This JSON file exceeds the 32 MiB limit.');
    }
    if (binary) {
      // View the Buffer's own bytes without making an extra copy before IPC structured clone.
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const text = buf.toString('utf8');
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } finally {
    await fh.close();
  }
}

async function runRigCommand(command) {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || createWindow();
  if (win.isDestroyed() || isSimulationPage(win.webContents.getURL())) return;
  const wcId = win.webContents.id;
  // Never dispatch mutating/export commands to a window currently in read-only pitch viewer mode.
  if (command !== 'openViewer' && viewerTracker.isViewerWindow(wcId)) return;
  let source;
  if (command === 'open' || command === 'openViewer') {
    const isViewer = command === 'openViewer';
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: isViewer ? 'Open show in pitch viewer' : 'Open show or rig',
      filters: isViewer ? viewerOpenFilters : openFilters,
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return;
    try {
      const filename = filePaths[0];
      const lower = filename.toLowerCase();
      if (isViewer) {
        if (lower.endsWith('.zip')) {
          source = await readBoundedFile(filename, true);
        } else if (lower.endsWith('.json')) {
          source = await readBoundedFile(filename, false);
        } else {
          throw new Error('Pitch viewer opens StageForge shows (.stageforge.show.json) and bundles (.stageforge.zip).');
        }
      } else if (lower.endsWith('.zip') || lower.endsWith('.mvr')) {
        source = await readBoundedFile(filename, true);
        command = lower.endsWith('.mvr') ? 'openMvr' : 'openBundle';
      } else {
        source = await readBoundedFile(filename, false);
      }
    } catch (error) {
      dialog.showErrorBox('Could not open file', error instanceof Error ? error.message : 'Could not read this file.');
      return;
    }
  }
  if (win.isDestroyed()) return;
  const contents = win.webContents;
  const send = () => {
    if (contents.isDestroyed() || !isEditorPage(contents.getURL())) return;
    if (command !== 'openViewer' && viewerTracker.isViewerWindow(contents.id)) return;
    contents.send('stageforge:rig-command', command, source);
  };
  if (contents.isLoadingMainFrame()) contents.once('did-finish-load', send);
  else send();
}

function registerDmxIpc() {
  const isRestricted = (wcId) => {
    const contents = webContents.fromId(wcId);
    return viewerTracker.isViewerWindow(wcId) ||
      Boolean(contents && !contents.isDestroyed() && isSimulationPage(contents.getURL()));
  };
  const { onFrame, onHeartbeat, onControl, onEligibility } = createDmxIpcHandlers(() => dmx, {
    isRestricted,
    interlock: outputInterlock,
    requireArmedClaim: true,
  });
  ipcMain.on('stageforge:dmx-frame', onFrame);
  ipcMain.on('stageforge:dmx-heartbeat', onHeartbeat);
  ipcMain.handle('stageforge:dmx-control', onControl);
  ipcMain.handle('stageforge:dmx-eligibility', onEligibility);
  ipcMain.handle('stageforge:artnet-input-control', artnetInput.onControl);
  ipcMain.on('stageforge:artnet-input-ack', artnetInput.onAck);
  ipcMain.handle('stageforge:psn-input-control', psnInput.onControl);
  ipcMain.on('stageforge:psn-input-ack', psnInput.onAck);
  ipcMain.handle('stageforge:mvr-xchange-control', mvrXchange.onControl);
  ipcMain.on('stageforge:rig-export-state', (event, hasExtendedPatch) => {
    if (!isAuthorizedDmxSender(event) || typeof hasExtendedPatch !== 'boolean') return;
    if (hasExtendedPatch) extendedPatchWindows.add(event.sender.id);
    else extendedPatchWindows.delete(event.sender.id);
    syncMenuForWindow();
  });
  ipcMain.on('stageforge:document-dirty', (event, dirty) => {
    if (!isAuthorizedDmxSender(event) || typeof dirty !== 'boolean') return;
    if (dirty) {
      dirtyWindows.add(event.sender.id);
      confirmedCloseWindows.delete(event.sender.id);
    } else {
      dirtyWindows.delete(event.sender.id);
      confirmedCloseWindows.delete(event.sender.id);
    }
  });
  const { onControl: onShowControl } = createShowControlIpcHandlers(() => showControl, {
    isRestricted,
    interlock: outputInterlock,
  });
  ipcMain.handle('stageforge:show-control', onShowControl);
  const { onControl: onAiBridgeControl, onReply: onAiBridgeReply, onOutputClaim } = createAiBridgeIpcHandlers(
    () => aiBridge,
    () => outputInterlock,
    { isRestricted },
  );
  ipcMain.handle('stageforge:ai-bridge-control', onAiBridgeControl);
  ipcMain.handle('stageforge:ai-bridge-reply', onAiBridgeReply);
  ipcMain.handle('stageforge:output-claim', onOutputClaim);
  const onSetViewerMode = createViewerIpcHandler({
    tracker: viewerTracker,
    onEnterViewer: async (wcId) => {
      // The renderer can still be draining the USB port after synchronous detach.
      // Restrict its authority now and leave that reservation for its scoped release.
      outputInterlock?.revokeWindowDmxEligibility(wcId,
        (owner, authority) => notifyDmxAuthorityRevoked(owner, authority, 'entered Pitch Viewer'));
      const shutdowns = [];
      shutdowns.push(mvrXchange?.stopForWindow());
      shutdowns.push(stopDesktopInputs(wcId));
      if (dmx && dmx.ownerId === wcId) shutdowns.push(dmx.shutdown('viewer-mode'));
      if (showControl && showControl.ownerId === wcId) shutdowns.push(showControl.shutdown());
      if (aiBridge && aiBridge.ownerId === wcId) shutdowns.push(aiBridge.disable('viewer-mode'));
      if (shutdowns.length) await Promise.all(shutdowns);
    },
    onStateChanged: () => {
      syncMenuForWindow();
    },
  });
  ipcMain.handle('stageforge:viewer-mode', onSetViewerMode);
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.on('before-quit', createQuitDrain({
    canProceed: () => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!confirmCloseWindowIfDirty(win)) {
          confirmedCloseWindows.clear();
          return false;
        }
      }
      return true;
    },
    closeAdmissions: () => {
      outputInterlock?.closeAdmissions();
      psnInput?.closeAdmissions();
      mvrXchange?.closeAdmissions();
    },
    hasWork: () => Boolean(artnetInput?.active || psnInput?.active || mvrXchange?.active ||
      dmx?.discovering || dmx?.active || showControl?.active || aiBridge?.active),
    drain: () => Promise.allSettled([
      stopDesktopInputs(),
      dmx?.active ? dmx.shutdown('quit') : undefined,
      showControl?.active ? showControl.shutdown() : undefined,
      aiBridge?.active ? aiBridge.disable('quit', { skipQuiesceWait: true }) : undefined,
      artnetRx?.closeAll(),
    ]),
    quit: () => app.quit(),
  }));

  app.whenReady().then(() => {
    protocol.handle('stageforge', serveRenderer);

    const testPorts = resolveTestPorts();
    artnetRx = createArtNetRxMux();
    dmx = createDmxController({
      userDataDir: app.getPath('userData'),
      testPorts,
      artnetRx,
      onStatus: (status, targetOwnerId) => {
        if (status.state === 'idle') {
          if (typeof targetOwnerId === 'number' && status.lastStopReason && status.authority) {
            outputInterlock?.invalidateDmxEligibility(targetOwnerId, status.authority);
          }
          restoreBackgroundThrottling(targetOwnerId);
        }
        if (typeof targetOwnerId === 'number') {
          const wc = webContents.fromId(targetOwnerId);
          if (wc && !wc.isDestroyed() && isAppPage(wc.getURL())) {
            wc.send('stageforge:dmx-status', status);
          }
        }
      },
    });
    showControl = createShowControlService({
      artnetRx,
      testPorts,
      allowZeroPort: !app.isPackaged,
      onEvent: (payload, targetOwnerId) => {
        if (typeof targetOwnerId === 'number') {
          const wc = webContents.fromId(targetOwnerId);
          if (wc && !wc.isDestroyed() && isAppPage(wc.getURL())) {
            wc.send('stageforge:show-control-event', payload);
          }
        }
      },
      onStatus: (status, targetOwnerId) => {
        if (typeof targetOwnerId === 'number') {
          const wc = webContents.fromId(targetOwnerId);
          if (wc && !wc.isDestroyed() && isAppPage(wc.getURL())) {
            wc.send('stageforge:show-control-status', status);
          }
        }
      },
    });
    outputInterlock = createOutputInterlock({
      isDmxActive: () => Boolean(dmx && dmx.active),
      requireDmxAuthority: true,
    });
    artnetInput = createArtNetInput({
      mux: artnetRx,
      interlock: outputInterlock,
      listInterfaces: () => dmx.listInterfaces(),
      port: testPorts?.artnetRx,
      sacnPort: testPorts?.sacnRx,
      isRestricted: (wcId) => viewerTracker.isViewerWindow(wcId),
      onDocumentChange: (wcId) => dmx.cancelDiscover(wcId),
    });
    psnInput = createPsnInput({
      decodePacket: decodePsnPacket,
      maxPacketBytes: PSN_MAX_PACKET_BYTES,
      listInterfaces: () => dmx.listInterfaces(),
      isRestricted: (wcId) => psnBlockedWindows.has(wcId) || viewerTracker.isViewerWindow(wcId),
    });
    mvrXchange = createMvrXchange({
      protocol: mvrXchangeProtocol,
      listInterfaces: () => dmx.listInterfaces(),
      isRestricted: isMvrRestricted,
    });
    aiBridge = createAiBridgeService({
      isPackaged: app.isPackaged,
      allowZeroPort: !app.isPackaged,
      interlock: outputInterlock,
      onStatus: (status, targetOwnerId) => {
        if (typeof targetOwnerId === 'number') {
          const wc = webContents.fromId(targetOwnerId);
          if (wc && !wc.isDestroyed() && isAppPage(wc.getURL())) {
            wc.send('stageforge:ai-bridge-status', status);
          }
        }
      },
      dispatchToRenderer: (payload, targetOwnerId) => {
        const wc = webContents.fromId(targetOwnerId);
        if (!wc || wc.isDestroyed() || !isAppPage(wc.getURL())) {
          throw new Error('StageForge window is no longer available.');
        }
        wc.send('stageforge:ai-bridge-request', payload);
      },
      onQuiesceWait: (targetOwnerId) => {
        const wc = webContents.fromId(targetOwnerId);
        return Boolean(wc && !wc.isDestroyed() && isAppPage(wc.getURL()));
      },
    });
    registerDmxIpc();

    powerMonitor.on('suspend', () => {
      revokeDesktopInputsForLifecycle('the computer suspended');
      if (dmx && dmx.active) void dmx.shutdown('suspend');
      if (showControl && showControl.active) void showControl.shutdown();
      if (aiBridge && aiBridge.active) void aiBridge.disable('suspend', { skipQuiesceWait: true });
    });
    powerMonitor.on('shutdown', () => {
      psnInput?.closeAdmissions();
      mvrXchange?.closeAdmissions();
      revokeDesktopInputsForLifecycle('the computer is shutting down');
      if (dmx && dmx.active) void dmx.shutdown('os-shutdown');
      if (showControl && showControl.active) void showControl.shutdown();
      if (aiBridge && aiBridge.active) void aiBridge.disable('os-shutdown', { skipQuiesceWait: true });
    });

    const ses = session.defaultSession;
    ses.on('will-download', (_event, item, contents) => {
      const choice = exportsBySuffix.find(([suffix]) => item.getFilename().endsWith(suffix));
      if (!contents || !isEditorPage(contents.getURL()) || viewerTracker.isViewerWindow(contents.id) || !choice) {
        item.cancel();
        return;
      }
      if (choice[0] === '.stageforge.json' && extendedPatchWindows.has(contents.id)) {
        item.cancel();
        return;
      }
      item.setSaveDialogOptions({
        title: choice[1], filters: choice[2],
        defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename())),
      });
      item.once('done', (_e, state) => {
        const filename = path.basename(item.getFilename());
        if (state === 'interrupted') {
          dialog.showErrorBox('Could not save file', `Saving ${filename} was interrupted.`);
        }
        if (!contents.isDestroyed() && isEditorPage(contents.getURL()) && !viewerTracker.isViewerWindow(contents.id)) {
          contents.send('stageforge:save-download-done', { filename, state });
        }
      });
    });

    ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
      if (!isAppPage(requestingOrigin) || (contents && !isEditorPage(contents.getURL()))) return false;
      if (details && details.isMainFrame === false) return false;
      if (contents && viewerTracker.isViewerWindow(contents.id)) return false;
      if (permission === 'media') {
        return !details?.mediaType || details.mediaType === 'audio';
      }
      if (permission === 'serial') {
        return Boolean(contents && !contents.isDestroyed() && outputInterlock?.currentSerialAuthority(contents.id));
      }
      if (permission === 'midi' || permission === 'midiSysex') {
        return true;
      }
      return false;
    });

    // The device callback has no WebContents. A cache hit needs the exact originating claim,
    // and the permission check above independently requires its authenticated renderer.
    ses.setDevicePermissionHandler((details) => {
      if (details.deviceType !== 'serial' || !isAppPage(details.origin)) return false;
      if (outputInterlock && outputInterlock.isBridgeHoldingAuthority()) return false;
      const key = serialDeviceKey(details.device);
      const grant = key && grantedSerialDevices.get(key);
      return Boolean(grant && sameAuthority(grant.authority, outputInterlock?.currentSerialAuthority(grant.wcId)));
    });

    ses.on('select-serial-port', (event, portList, contents, callback) => {
      event.preventDefault();
      const authority = contents && outputInterlock?.currentSerialAuthority(contents.id);
      if (
        !contents ||
        contents.isDestroyed() ||
        !isEditorPage(contents.getURL()) ||
        viewerTracker.isViewerWindow(contents.id) ||
        !authority || (outputInterlock && outputInterlock.isBridgeHoldingAuthority())
      ) {
        callback('');
        return;
      }
      const visible = selectVisibleSerialPorts(portList, 8);
      if (!visible.length) {
        callback('');
        return;
      }
      const win = BrowserWindow.fromWebContents(contents) || BrowserWindow.getFocusedWindow() || undefined;
      const labels = visible.map((port) => {
        const name = port.displayName || port.portName || port.portId;
        const serial = port.serialNumber ? ` (${port.serialNumber})` : '';
        return `${name}${serial}`;
      });
      // Always require explicit user confirmation; never auto-select a serial device.
      void dialog.showMessageBox(win, {
        type: 'question',
        title: 'Select DMX USB interface',
        message: 'Choose a serial port for Enttec DMX USB Pro output:',
        buttons: [...labels, 'Cancel'],
        cancelId: labels.length,
        defaultId: labels.length,
        noLink: true,
      }).then(({ response }) => {
        // Re-check viewer mode, window liveness, and AI bridge interlock after async chooser resolves.
        if (
          contents.isDestroyed() ||
          !isEditorPage(contents.getURL()) ||
          viewerTracker.isViewerWindow(contents.id) ||
          !sameAuthority(authority, outputInterlock?.currentSerialAuthority(contents.id)) ||
          (outputInterlock && outputInterlock.isBridgeHoldingAuthority())
        ) {
          callback('');
          return;
        }
        if (response >= 0 && response < visible.length) {
          const chosen = visible[response];
          const key = serialDeviceKey(chosen);
          if (key) grantedSerialDevices.set(key, { wcId: contents.id, authority });
          callback(chosen.portId);
        } else {
          callback('');
        }
      }).catch(() => {
        callback('');
      });
    });

    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
      if (!isEditorPage(contents.getURL())) return callback(false);
      if (details && details.isMainFrame === false) return callback(false);
      if (details?.requestingUrl && !isAppPage(details.requestingUrl)) return callback(false);
      if (viewerTracker.isViewerWindow(contents.id)) return callback(false);
      if (permission === 'midi' || permission === 'midiSysex') {
        return callback(true);
      }
      if (permission !== 'media' || !details.mediaTypes?.length ||
          !details.mediaTypes.every(type => type === 'audio')) return callback(false);
      if (isMac) {
        void systemPreferences.askForMediaAccess('microphone').then(callback, () => callback(false));
      } else callback(true);
    });

    const run = (cmd) => { void runRigCommand(cmd).catch(() => {}); };
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(isMac ? [{ role: 'appMenu' }] : []),
      { id: 'file-menu', label: 'File', submenu: [
        { id: 'file-open', label: 'Open show or rig…', accelerator: 'CmdOrCtrl+O', click: () => run('open') },
        { id: 'file-open-viewer', label: 'Open in viewer…', accelerator: 'CmdOrCtrl+Shift+O', click: () => run('openViewer') },
        { type: 'separator' },
        { id: 'file-save-show', label: 'Save show as…', accelerator: 'CmdOrCtrl+S', click: () => run('show') },
        { id: 'file-save-bundle', label: 'Save show bundle…', click: () => run('bundle') },
        { id: 'file-export-rig', label: 'Export rig…', accelerator: 'CmdOrCtrl+Shift+S', click: () => run('export') },
        { id: 'file-export-submenu', label: 'Export', submenu: [
          { id: 'file-export-mvr', label: 'MVR scene for consoles and visualizers…', click: () => run('mvr') },
          { id: 'file-export-dxf', label: 'CAD plan (DXF)…', click: () => run('dxf') },
          { id: 'file-export-glb', label: '3D scene (GLB)…', click: () => run('glb') },
          { id: 'file-export-csv', label: 'DMX channel patch (CSV)…', click: () => run('csv') },
        ] },
        { type: 'separator' }, { role: isMac ? 'close' : 'quit' },
      ] },
      { role: 'editMenu' },
      { label: 'View', submenu: [{ role: 'togglefullscreen' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
      { role: 'windowMenu' },
    ]));
    app.on('browser-window-focus', (_event, win) => syncMenuForWindow(win));
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });
}
