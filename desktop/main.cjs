const {
  app,
  BrowserWindow,
  clipboard,
  crashReporter,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  net,
  powerMonitor,
  protocol,
  screen,
  session,
  shell,
  systemPreferences,
  webContents,
} = require('electron');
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
const { createCapturePermissionController } = require('./capture-permissions.cjs');
const { createOutputInterlock, sameAuthority } = require('./output-interlock.cjs');
const { createAiBridgeService } = require('./ai-bridge-service.cjs');
const { createAiBridgeIpcHandlers } = require('./ai-bridge-ipc.cjs');
const { createAiHelperIpcHandlers } = require('./ai-helper.cjs');
const { formatShowSchemaRange } = require('./schema-registry.cjs');
const {
  assertNotProtectedTemplatePath,
  createDocumentSaveQueue,
  createDocumentSessionManager,
  extractOpenPathFromArgv,
  MAX_BINARY_BYTES,
  MAX_TEXT_BYTES,
  normalizeSaveTargetPath,
  readValidatedDocumentFile,
} = require('./document-files.cjs');
const { loadWindowBounds, saveWindowBounds } = require('./window-state.cjs');
const { checkLatestGithubRelease, isAllowedReleaseUrl, RELEASES_PAGE_PREFIX } = require('./release-check.cjs');
const { createExportStreamManager } = require('./export-stream.cjs');

const startUrl = 'stageforge://app/';
const rendererRoot = path.join(__dirname, 'renderer');
const isMac = process.platform === 'darwin';
const showSchemaRange = formatShowSchemaRange();
const rigFilters = [{ name: 'StageForge rig', extensions: ['json'] }];
const showFilters = [{ name: `StageForge show JSON (${showSchemaRange})`, extensions: ['json'] }];
const bundleFilters = [{ name: 'StageForge show bundle', extensions: ['zip'] }];
const templateFilters = [{ name: 'StageForge production template (.stageforge.template.zip)', extensions: ['zip'] }];
const sfshowFilters = [
  { name: 'StageForge Show (.sfshow)', extensions: ['sfshow'] },
  { name: 'StageForge show bundle (.stageforge.zip)', extensions: ['zip'] },
];
const openFilters = [
  { name: `StageForge shows (${showSchemaRange}), bundles, templates, rigs and MVR scenes`, extensions: ['sfshow', 'json', 'zip', 'mvr'] },
];
const mvrOnlyFilters = [{ name: 'MVR scene (DIN SPEC 15801)', extensions: ['mvr'] }];
const viewerOpenFilters = [{ name: `StageForge shows (${showSchemaRange}) and bundles`, extensions: ['sfshow', 'json', 'zip'] }];
const exportsBySuffix = [
  ['.sfshow', 'Save show (.sfshow)', sfshowFilters],
  ['.stageforge.template.zip', 'Save production template', templateFilters],
  ['.stageforge.zip', 'Save show bundle', bundleFilters],
  ['.mvr', 'Export MVR scene', mvrOnlyFilters],
  ['.stageforge.show.json', 'Save show', showFilters],
  ['.stageforge.loose.json', 'Save loose show manifest', showFilters],
  ['.stageforge.json', 'Export rig', rigFilters],
  ['.dxf', 'Export CAD plan', [{ name: 'DXF drawing', extensions: ['dxf'] }]],
  ['.cable-diagrams.svg', 'Export cable diagrams', [{ name: 'SVG drawing', extensions: ['svg'] }]],
  ['.svg', 'Export stage plan', [{ name: 'SVG drawing', extensions: ['svg'] }]],
  ['.fields.csv', 'Export custom fields', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.glb', 'Export 3D scene', [{ name: 'glTF binary', extensions: ['glb'] }]],
  // Narrow anchor-download cases: stills and controller presets are small blobs the renderer saves itself.
  ['.stageforge-controller.json', 'Save controller preset', [{ name: 'StageForge controller preset', extensions: ['json'] }]],
  ['.png', 'Save still image', [{ name: 'PNG image', extensions: ['png'] }]],
  // Recordings are routed through stageforge:export-stream; these remain as the confirmed-completion fallback.
  ['.mp4', 'Save MP4 recording', [{ name: 'MP4 video', extensions: ['mp4'] }]],
  ['.webm', 'Save WebM recording', [{ name: 'WebM video', extensions: ['webm'] }]],
  ['.patch-sheet.csv', 'Export patch sheet', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.instrument-schedule.csv', 'Export instrument schedule', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.channel-hookup.csv', 'Export channel hookup', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.cue-sheet.csv', 'Export cue sheet', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.cable-schedule.csv', 'Export cable schedule', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.seating-inventory.csv', 'Export seating inventory', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.sightlines.csv', 'Export sightlines report', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.commissioning-record.csv', 'Export commissioning record', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.patch.csv', 'Export channel patch', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.equipment.csv', 'Export equipment list', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.rigging-power.csv', 'Export rigging and power report', [{ name: 'CSV table', extensions: ['csv'] }]],
  ['.point-loads.csv', 'Export support reactions', [{ name: 'CSV table', extensions: ['csv'] }]],
];

// DL17: Local-only crash reporter (never uploads telemetry or minidumps over the network).
try {
  crashReporter.start({
    productName: 'StageForge',
    companyName: 'StageForge',
    uploadToServer: false,
    compress: false,
  });
} catch {
  // Ignore crashReporter init errors in restricted CI sandboxes.
}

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
let aiHelper = null;
let docSession = null;
let exportStream = null;
let appReady = false;
const preReadyOpenPaths = [];
const rendererDiagnosticsByWindow = new Map();

const viewerTracker = createViewerModeTracker();
// Serial device grants live only in memory for this session (never persisted across launches).
const grantedSerialDevices = new Map();
const extendedPatchWindows = new Set();
const dirtyWindows = new Set();
const documentRevisions = new Map();
const documentSaves = createDocumentSaveQueue();
const confirmedCloseWindows = new Set();
const loadedWebContents = new Set();
const capturePermissions = createCapturePermissionController({
  dialog,
  desktopCapturer,
  systemPreferences,
  BrowserWindow,
  webContents,
  isAppPage,
  isEditorPage,
  isViewerWindow: (id) => viewerTracker.isViewerWindow(id),
  isLoadedWebContents: (id) => loadedWebContents.has(id),
});
const psnBlockedWindows = new Set();
const mvrBlockedWindows = new Set();

// DL15: Capture cold-start OS file path from process.argv and register macOS open-file BEFORE ready.
const startupArgvPath = extractOpenPathFromArgv(process.argv);
if (startupArgvPath) {
  preReadyOpenPaths.push({ filePath: startupArgvPath, origin: 'startup-argv' });
}

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (typeof filePath !== 'string' || !filePath.trim()) return;
  void enqueueAndDrainOpen(filePath, 'mac-open-file', { allowGenericDialogExt: false });
});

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

function confirmDiscardBeforeOpen(win, displayName) {
  return dialog.showMessageBoxSync(win, {
    type: 'warning',
    buttons: ['Keep editing', 'Discard & open'],
    defaultId: 0,
    cancelId: 0,
    title: 'Unsaved show changes',
    message: `Open "${displayName}" and discard unsaved changes?`,
    detail: 'Save your current show first, or discard unsaved edits to open the selected file.',
  }) === 1;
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

function broadcastRecentFiles(list) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    const wc = win.webContents;
    if (wc && !wc.isDestroyed() && isEditorPage(wc.getURL())) {
      wc.send('stageforge:recent-files', list);
    }
  }
  rebuildApplicationMenu();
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

function formatPassMs(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? `${value.toFixed(2)} ms` : 'n/a';
}

function formatDiagnosticsReport(wcId) {
  const rendererSnap = (typeof wcId === 'number' ? rendererDiagnosticsByWindow.get(wcId) : null) || {};
  const lines = [
    'StageForge 3D — Diagnostics Report',
    `App Version: ${app.getVersion()} (${app.isPackaged ? 'packaged' : 'development'})`,
    `Platform: ${process.platform} ${process.arch}`,
    `Electron: ${process.versions.electron} · Chromium: ${process.versions.chrome} · Node: ${process.versions.node}`,
    `Quality Preset: ${rendererSnap.qualityPreset || 'unknown'} (effective: ${rendererSnap.effectiveQualityPreset || 'unknown'}, tier: ${rendererSnap.renderTier || 'unknown'})`,
    `GPU Timer: ${rendererSnap.gpuTimerStatus || 'unknown'}${typeof rendererSnap.gpuMs === 'number' ? ` (${rendererSnap.gpuMs.toFixed(2)} ms)` : ''}`,
  ];
  const cin = rendererSnap.cinematic;
  if (cin && cin.active) {
    const rtMib = (Math.max(0, cin.estimatedRtBytes || 0) / (1024 * 1024)).toFixed(1);
    lines.push(
      `Cinematic Depth: active (depthFx=${cin.depthFxActive ? 'on' : 'off'}, contactAo=${cin.contactAoActive ? 'on' : 'off'}, heroShadows=${cin.heroShadowsActive ? 'on' : 'off'}) · RT Ledger: ${rtMib} MiB · FX Split: ${Math.max(0, Math.round(cin.fxObjectCount || 0))} meshes`,
    );
    const t = cin.passTimingsMs;
    if (t && t.source && t.source !== 'none') {
      lines.push(
        `Cinematic Passes (${t.source}): opaque=${formatPassMs(t.opaqueMs)}, depth/AO=${formatPassMs(t.depthAoMs)}, fx=${formatPassMs(t.fxMs)}, shadows=${formatPassMs(t.shadowsMs)}, post=${formatPassMs(t.postMs)}`,
      );
    }
  } else {
    lines.push('Cinematic Depth: off');
  }
  lines.push(
    `Native Services: DMX=${dmx?.active ? 'active' : 'off'}, ShowControl=${showControl?.active ? 'active' : 'off'}, ArtNetRx=${artnetInput?.active ? 'active' : 'off'}, PSN=${psnInput?.active ? 'active' : 'off'}, MVRx=${mvrXchange?.active ? 'active' : 'off'}, AIBridge=${aiBridge?.active ? 'active' : 'off'}`,
  );
  return lines.join('\n') + '\n';
}

async function handleCheckForUpdates(win) {
  const target = win && !win.isDestroyed() ? win : (BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || undefined);
  const result = await checkLatestGithubRelease({ currentVersion: app.getVersion() });
  if (result.status === 'update-available') {
    const { response } = await dialog.showMessageBox(target, {
      type: 'info',
      title: 'Update available',
      message: `${result.releaseName || `StageForge ${result.latestVersion}`} is available.`,
      detail: `You are currently running StageForge v${result.currentVersion}. Download the latest Windows or macOS installer from GitHub Releases.`,
      buttons: ['Open release page', 'Later'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0 && isAllowedReleaseUrl(result.releaseUrl)) {
      await shell.openExternal(result.releaseUrl).catch(() => {});
    }
    return result;
  }
  if (result.status === 'up-to-date') {
    await dialog.showMessageBox(target, {
      type: 'info',
      title: 'StageForge is up to date',
      message: `You are running StageForge v${result.currentVersion}.`,
      detail: result.note || `Latest published release: v${result.latestVersion}.`,
      buttons: ['OK'],
      defaultId: 0,
      noLink: true,
    });
    return result;
  }
  await dialog.showMessageBox(target, {
    type: 'warning',
    title: 'Could not check for updates',
    message: 'StageForge could not reach GitHub Releases.',
    detail: result.error || 'Check your internet connection and try again.',
    buttons: ['Open releases page', 'Close'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  }).then(async ({ response }) => {
    if (response === 0) {
      await shell.openExternal(RELEASES_PAGE_PREFIX).catch(() => {});
    }
  });
  return result;
}

function handleAboutDialog(win) {
  const target = win && !win.isDestroyed() ? win : (BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || undefined);
  void dialog.showMessageBox(target, {
    type: 'info',
    title: 'About StageForge',
    message: `StageForge 3D v${app.getVersion()}`,
    detail: [
      'Concert stage, lighting, laser & 360° VR show designer.',
      `Platform: ${process.platform} (${process.arch})`,
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}`,
      'Physical DMX/laser outputs default OFF on every launch.',
      '',
      'Product and company names are trademarks of their owners and are used only to identify real equipment. StageForge is not affiliated with or endorsed by them.',
    ].join('\n'),
    buttons: ['Copy Diagnostics', 'OK'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  }).then(({ response }) => {
    if (response === 0) {
      clipboard.writeText(formatDiagnosticsReport(target?.webContents?.id));
    }
  });
}

function getOrCreateEditorWindow() {
  const existing = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  if (existing && !existing.isDestroyed()) return existing;
  return createWindow();
}

function sendWhenLoaded(win, fn) {
  if (!win || win.isDestroyed()) return;
  const contents = win.webContents;
  if (loadedWebContents.has(contents.id) || !contents.isLoadingMainFrame()) {
    fn(contents);
  } else {
    contents.once('did-finish-load', () => {
      if (!win.isDestroyed() && !contents.isDestroyed()) fn(contents);
    });
  }
}

/**
 * DL15: Single queued `openPath` pipeline shared by File -> Open, startup argv,
 * second-instance argv, macOS open-file, and Recent files.
 */
function captureDesktopOpen(win) {
  const id = win.webContents.id;
  return { win, epoch: docSession.getWindowEpoch(id), revision: documentRevisions.get(id) ?? 0 };
}

async function openPathInWindow(filePath, { viewerOnly = false, allowGenericDialogExt = true, recentId, openStart } = {}) {
  const win = openStart?.win ?? getOrCreateEditorWindow();
  if (!win || win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.focus();

  const waitUrl = () => new Promise((resolve) => {
    sendWhenLoaded(win, (contents) => resolve(contents));
  });
  const contents = await waitUrl();
  if (!contents || contents.isDestroyed() || isSimulationPage(contents.getURL())) return false;
  if (!viewerOnly && viewerTracker.isViewerWindow(contents.id)) {
    dialog.showErrorBox('Pitch viewer active', 'Exit pitch viewer mode before opening a show in the editor.');
    return false;
  }

  const start = openStart ?? captureDesktopOpen(win);
  const isCurrent = () => docSession.getWindowEpoch(contents.id) === start.epoch &&
    (documentRevisions.get(contents.id) ?? 0) === start.revision;
  const reportChanged = () => {
    dialog.showErrorBox('File open cancelled', 'The current show changed while opening the file. Open it again when ready.');
    return false;
  };
  if (!viewerOnly && !isCurrent()) return reportChanged();
  const discardConfirmed = !viewerOnly && dirtyWindows.has(contents.id);
  if (discardConfirmed && !confirmDiscardBeforeOpen(win, path.basename(filePath))) return false;

  let doc;
  try {
    doc = await readValidatedDocumentFile(filePath, { viewerOnly, allowGenericDialogExt });
  } catch (error) {
    if (recentId && error && error.code === 'ENOENT') {
      await docSession?.removeRecentById(recentId);
    }
    dialog.showErrorBox('Could not open file', error instanceof Error ? error.message : 'Could not read this file.');
    return false;
  }

  if (win.isDestroyed() || contents.isDestroyed() || !isEditorPage(contents.getURL())) return false;
  if (!viewerOnly && viewerTracker.isViewerWindow(contents.id)) return false;

  if (viewerOnly) {
    contents.send('stageforge:rig-command', 'openViewer', doc.source);
    return true;
  }
  if (!isCurrent()) return reportChanged();

  const openToken = docSession.issueOpenToken(contents.id, doc);
  if (!openToken) {
    dialog.showErrorBox('Could not open file', 'Too many file opens are pending. Try again after they finish.');
    return false;
  }
  contents.send('stageforge:rig-command', doc.command, doc.source, {
    openToken,
    displayName: doc.displayName,
    kind: doc.kind,
    canDirectSave: doc.canDirectSave,
    saveFormat: doc.saveFormat,
    documentRevision: start.revision,
    ...(discardConfirmed ? { discardConfirmed: true } : {}),
  });
  return true;
}

async function drainQueuedOpens() {
  if (!docSession || !appReady) return;
  await docSession.drainOpenQueue((item) => openPathInWindow(item.filePath, item));
}

function enqueueAndDrainOpen(filePath, origin, extraOptions = {}) {
  if (!docSession || !appReady) {
    preReadyOpenPaths.push({ filePath, origin, ...extraOptions });
    return Promise.resolve(false);
  }
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const openStart = extraOptions.openStart ?? (!extraOptions.viewerOnly && win && !win.isDestroyed()
    ? captureDesktopOpen(win)
    : undefined);
  const promise = docSession.enqueueOpenPath(filePath, origin, { ...extraOptions, openStart });
  void drainQueuedOpens();
  return promise;
}

function createWindow(initialBounds) {
  const bounds = initialBounds || { width: 1440, height: 900, maximized: false };
  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(Number.isFinite(bounds.x) && Number.isFinite(bounds.y) ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 540,
    minHeight: 420,
    title: 'StageForge',
    backgroundColor: '#000000',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  if (bounds.maximized) {
    win.maximize();
  }

  let boundsSaveTimer = null;
  let lastNormalBounds = win.getNormalBounds();
  const persistCurrentBounds = () => {
    if (win.isDestroyed()) return;
    if (!win.isMinimized() && !win.isMaximized()) {
      lastNormalBounds = win.getNormalBounds();
    }
    const toSave = {
      ...lastNormalBounds,
      maximized: win.isMaximized(),
    };
    void saveWindowBounds(app.getPath('userData'), toSave);
  };
  const scheduleBoundsSave = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      boundsSaveTimer = null;
      persistCurrentBounds();
    }, 350);
  };
  win.on('resize', scheduleBoundsSave);
  win.on('move', scheduleBoundsSave);
  win.on('maximize', scheduleBoundsSave);
  win.on('unmaximize', scheduleBoundsSave);

  const wc = win.webContents;
  const wcId = wc.id;
  let replacingRenderer = false;
  let closeInFlight = false;
  let unloadPromptPending = false;
  let unloadConfirmedOnce = false;
  // will-prevent-unload carries no target URL and Electron raises no navigation event before beforeunload is
  // resolved, so the page records its own pending cross-document target (Navigation API) for us to re-issue.
  wc.on('dom-ready', () => {
    void wc.executeJavaScript(
      `(() => { if (!globalThis.navigation || globalThis.__sfNavHook) return; globalThis.__sfNavHook = true;
        globalThis.navigation.addEventListener('navigate', (e) => { if (!e.hashChange && e.destination.url !== location.href) globalThis.__sfNavTarget = e.destination.url; }); })()`,
    ).catch(() => {});
  });
  wc.on('will-navigate', (event, url) => {
    if (!isAppPage(url)) event.preventDefault();
  });
  wc.on('did-start-navigation', (details) => {
    if (details?.isMainFrame && isViewerUrl(details.url)) {
      capturePermissions.invalidateWindow(wcId);
      void aiHelper?.cancel(wcId);
      void mvrXchange?.stopForWindow();
    }
    if (details?.isMainFrame && details.isSameDocument && URL.canParse(details.url) &&
        new URL(details.url).searchParams.has('view')) void psnInput?.stopForWindow(wcId);
    if (details && details.isMainFrame && !details.isSameDocument) {
      replacingRenderer = true;
      closeInFlight = false;
      capturePermissions.invalidateWindow(wcId);
      void aiHelper?.cancel(wcId);
      loadedWebContents.delete(wcId);
      mvrBlockedWindows.add(wcId);
      extendedPatchWindows.delete(wcId);
      dirtyWindows.delete(wcId);
      documentRevisions.delete(wcId);
      confirmedCloseWindows.delete(wcId);
      docSession?.clearWindow(wcId);
      void exportStream?.abortWindow(wcId);
      rendererDiagnosticsByWindow.delete(wcId);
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
    if (isMainFrame && isViewerUrl(url)) {
      capturePermissions.invalidateWindow(wcId);
      void aiHelper?.cancel(wcId);
      void mvrXchange?.stopForWindow();
    }
  });
  wc.on('did-finish-load', () => {
    loadedWebContents.add(wcId);
    syncMenuForWindow(win);
    if (docSession && isEditorPage(wc.getURL())) {
      wc.send('stageforge:recent-files', docSession.listPublicRecent());
    }
    if (replacingRenderer) {
      replacingRenderer = false;
      psnBlockedWindows.delete(wcId);
      mvrBlockedWindows.delete(wcId);
      outputInterlock?.clearWindowClaims(wcId);
    }
    if (docSession && docSession.queuedCount() > 0 && isEditorPage(wc.getURL())) {
      setImmediate(() => { void drainQueuedOpens(); });
    }
  });
  wc.on('render-process-gone', (_event, details) => {
    // DL17: Run ALL physical output & native service safe-shutdowns STRICTLY BEFORE crash recovery dialog.
    capturePermissions.invalidateWindow(wcId);
    loadedWebContents.delete(wcId);
    psnBlockedWindows.add(wcId);
    mvrBlockedWindows.add(wcId);
    extendedPatchWindows.delete(wcId);
    dirtyWindows.delete(wcId);
    documentRevisions.delete(wcId);
    confirmedCloseWindows.delete(wcId);
    docSession?.clearWindow(wcId);
    rendererDiagnosticsByWindow.delete(wcId);
    viewerTracker.clearWindow(wcId);
    syncMenuForWindow();
    if (outputInterlock) outputInterlock.clearWindowClaims(wcId);
    const shutdowns = [
      stopDesktopInputs(wcId, true),
      aiHelper ? aiHelper.cancel(wcId) : Promise.resolve(),
      exportStream ? exportStream.abortWindow(wcId) : Promise.resolve(),
      dmx && dmx.ownerId === wcId ? dmx.shutdown('renderer-crash') : Promise.resolve(),
      showControl && showControl.ownerId === wcId ? showControl.shutdown() : Promise.resolve(),
      aiBridge && aiBridge.ownerId === wcId ? aiBridge.disable('renderer-crash', { skipQuiesceWait: true }) : Promise.resolve(),
    ];
    const reason = details?.reason || 'crashed';
    const unexpected = reason !== 'clean-exit' && reason !== 'killed';
    if (!unexpected) return;
    void Promise.allSettled(shutdowns).then(async () => {
      if (win.isDestroyed()) return;
      try {
        const { response } = await dialog.showMessageBox(win, {
          type: 'error',
          title: 'StageForge window recovered safely',
          message: 'The StageForge display process stopped unexpectedly.',
          detail: 'All live DMX and network outputs have been safely shut down and disarmed. Reload StageForge to continue (any local session checkpoint will be offered for recovery).',
          buttons: ['Reload StageForge', 'Close window'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        if (win.isDestroyed()) return;
        if (response === 0) {
          psnBlockedWindows.delete(wcId);
          mvrBlockedWindows.delete(wcId);
          void win.loadURL(startUrl);
        } else {
          win.destroy();
        }
      } catch {
        // Ignore dialog errors during shutdown.
      }
    });
  });
  win.on('unresponsive', () => {
    outputInterlock?.revokeWindowDmxEligibility(wcId,
      (owner, authority) => notifyDmxAuthorityRevoked(owner, authority, 'window unresponsive'));
    void stopDesktopInputs(wcId);
    if (dmx && dmx.ownerId === wcId && dmx.active) void dmx.shutdown('heartbeat-timeout');
  });
  wc.on('destroyed', () => {
    loadedWebContents.delete(wcId);
    if (boundsSaveTimer) {
      clearTimeout(boundsSaveTimer);
      boundsSaveTimer = null;
    }
    psnBlockedWindows.delete(wcId);
    mvrBlockedWindows.delete(wcId);
    extendedPatchWindows.delete(wcId);
    dirtyWindows.delete(wcId);
    documentRevisions.delete(wcId);
    confirmedCloseWindows.delete(wcId);
    docSession?.clearWindow(wcId);
    rendererDiagnosticsByWindow.delete(wcId);
    viewerTracker.clearWindow(wcId);
    syncMenuForWindow();
    if (outputInterlock) outputInterlock.clearWindowClaims(wcId);
    void stopDesktopInputs(wcId, true);
    void aiHelper?.cancel(wcId);
    void exportStream?.abortWindow(wcId);
    if (dmx && dmx.ownerId === wcId) void dmx.shutdown('window-destroyed');
    if (showControl && showControl.ownerId === wcId) void showControl.shutdown();
    if (aiBridge && aiBridge.ownerId === wcId) void aiBridge.disable('window-destroyed', { skipQuiesceWait: true });
  });
  win.on('close', (event) => {
    closeInFlight = true;
    // Prompt before closing a dirty editor window and BEFORE blocking or stopping admissions (DL9).
    if (!confirmCloseWindowIfDirty(win)) {
      closeInFlight = false;
      event.preventDefault();
      return;
    }
    if (boundsSaveTimer) {
      clearTimeout(boundsSaveTimer);
      boundsSaveTimer = null;
    }
    persistCurrentBounds();
    mvrBlockedWindows.add(wcId);
    void stopDesktopInputs(wcId);
    psnBlockedWindows.add(wcId);
  });
  wc.on('will-prevent-unload', (event) => {
    // The renderer arms beforeunload only while the desk has changes without a matching recovery checkpoint.
    // Electron stays on the page by default and never shows Chromium's prompt, so ask natively here.
    // preventDefault() means "ignore the handler and unload". A window already confirmed for closing (or for this
    // navigation) has had its discard prompt and must not be asked twice.
    if (confirmedCloseWindows.has(wcId) || unloadConfirmedOnce) {
      unloadConfirmedOnce = false;
      event.preventDefault();
      return;
    }
    // Veto now (default) and ask asynchronously: a synchronous box would freeze DMX, timecode and IPC.
    if (unloadPromptPending) return;
    unloadPromptPending = true;
    const closeRequested = closeInFlight;
    const targetRead = wc.executeJavaScript('(() => { const t = globalThis.__sfNavTarget ?? null; globalThis.__sfNavTarget = null; return t; })()')
      // undefined: nothing recorded (a reload, which raises no navigate event); null: a target the app does not own.
      .then((t) => (typeof t === 'string' ? (isAppPage(t) ? t : null) : undefined), () => null);
    void dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Stay in editor', 'Leave without saving'],
      defaultId: 0,
      cancelId: 0,
      title: 'Unsaved show changes',
      message: 'This show has changes that were not safely saved.',
      detail: 'Stay to keep editing, or leave and discard the changes that have no recovery checkpoint.',
    }).then(async ({ response }) => {
      unloadPromptPending = false;
      if (win.isDestroyed()) return;
      const navUrl = await targetRead;
      if (response === 1) {
        // Re-issue what the veto interrupted; the confirmation lets beforeunload through exactly once.
        if (closeRequested) {
          confirmedCloseWindows.add(wcId);
          win.close();
        } else if (navUrl) {
          unloadConfirmedOnce = true;
          void win.loadURL(navUrl);
        } else if (navUrl === undefined) {
          unloadConfirmedOnce = true;
          wc.reload();
        }
        return;
      }
      // Close or navigation refused: keep the open session usable.
      closeInFlight = false;
      mvrBlockedWindows.delete(wcId);
      psnBlockedWindows.delete(wcId);
      confirmedCloseWindows.delete(wcId);
    }).catch(() => {
      unloadPromptPending = false;
    });
  });
  wc.on('destroyed', () => {
    capturePermissions.invalidateWindow(wcId);
  });
  win.on('closed', () => {
    capturePermissions.invalidateWindow(wcId);
    void aiHelper?.cancel(wcId);
    loadedWebContents.delete(wcId);
    dirtyWindows.delete(wcId);
    confirmedCloseWindows.delete(wcId);
    docSession?.clearWindow(wcId);
    void exportStream?.abortWindow(wcId);
    rendererDiagnosticsByWindow.delete(wcId);
    viewerTracker.clearWindow(wcId);
    syncMenuForWindow();
    if (outputInterlock) outputInterlock.clearWindowClaims(wcId);
    void stopDesktopInputs(wcId, true);
    if (dmx && dmx.ownerId === wcId) void dmx.shutdown('window-closed');
    if (showControl && showControl.ownerId === wcId) void showControl.shutdown();
    if (aiBridge && aiBridge.ownerId === wcId) void aiBridge.disable('window-closed', { skipQuiesceWait: true });
  });
  win.on('session-end', () => {
    capturePermissions.invalidateAll();
    aiHelper?.closeAdmissions();
    psnInput?.closeAdmissions();
    mvrXchange?.closeAdmissions();
    revokeDesktopInputsForLifecycle('desktop session ended');
    void exportStream?.abortAll();
    if (dmx && dmx.active) void dmx.shutdown('session-end');
    if (showControl && showControl.active) void showControl.shutdown();
    if (aiBridge && aiBridge.active) void aiBridge.disable('session-end', { skipQuiesceWait: true });
  });
  wc.setWindowOpenHandler(({ url }) => {
    // The rig drawer links to the speaker manufacturer's product specifications,
    // and the show format / experimental DMX note / releases link to this repository.
    if (URL.canParse(url) && (new URL(url).origin === 'https://www.l-acoustics.com' ||
        url === 'https://github.com/jbrick2070/stageforge' ||
        url === 'https://github.com/jbrick2070/stageforge/blob/main/docs/show-format.md' ||
        isAllowedReleaseUrl(url))) {
      void shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  void win.loadURL(startUrl);
  return win;
}

async function runRigCommand(command, win = getOrCreateEditorWindow()) {
  if (win.isDestroyed() || isSimulationPage(win.webContents.getURL())) return;
  const wcId = win.webContents.id;
  // Never dispatch mutating/export commands to a window currently in read-only pitch viewer mode.
  if (command !== 'openViewer' && viewerTracker.isViewerWindow(wcId)) return;
  if (command === 'open' || command === 'openViewer' || command === 'openMvrDialog') {
    const isViewer = command === 'openViewer';
    const isMvrOnly = command === 'openMvrDialog';
    const openStart = isViewer ? undefined : captureDesktopOpen(win);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: isViewer ? 'Open show in pitch viewer' : isMvrOnly ? 'Import MVR scene' : 'Open show or rig',
      filters: isViewer ? viewerOpenFilters : isMvrOnly ? mvrOnlyFilters : openFilters,
      properties: ['openFile'],
    });
    if (canceled || !filePaths.length) return;
    await enqueueAndDrainOpen(filePaths[0], 'dialog', {
      viewerOnly: isViewer,
      allowGenericDialogExt: true,
      openStart,
    });
    return;
  }
  sendWhenLoaded(win, (contents) => {
    if (contents.isDestroyed() || !isEditorPage(contents.getURL())) return;
    if (command !== 'openViewer' && viewerTracker.isViewerWindow(contents.id)) return;
    contents.send('stageforge:rig-command', command);
  });
}

function buildSaveDialogConfig(format, suggestedName) {
  const safeBase = (typeof suggestedName === 'string' && suggestedName.trim()
    ? path.basename(suggestedName.trim())
    : 'stageforge-show');
  if (format === 'show') {
    const name = safeBase.toLowerCase().endsWith('.json') ? safeBase : `${safeBase}.stageforge.show.json`;
    return { title: 'Save show', defaultName: name, filters: showFilters };
  }
  if (format === 'loose-show') {
    const name = safeBase.toLowerCase().endsWith('.json') ? safeBase : `${safeBase}.stageforge.loose.json`;
    return { title: 'Save loose show manifest', defaultName: name, filters: showFilters };
  }
  if (format === 'bundle') {
    const name = safeBase.toLowerCase().endsWith('.zip') ? safeBase : `${safeBase}.stageforge.zip`;
    return { title: 'Save show bundle', defaultName: name, filters: bundleFilters };
  }
  // DL14: Desktop-native Save As default is `.sfshow`.
  const name = safeBase.toLowerCase().endsWith('.sfshow') ? safeBase : `${safeBase}.sfshow`;
  return { title: 'Save show', defaultName: name, filters: sfshowFilters };
}

function registerDesktopIpc() {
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
  ipcMain.on('stageforge:document-dirty', (event, dirty, revision) => {
    if (!isAuthorizedDmxSender(event) || typeof dirty !== 'boolean' ||
        !Number.isSafeInteger(revision) || revision < (documentRevisions.get(event.sender.id) ?? 0)) return;
    documentRevisions.set(event.sender.id, revision);
    if (dirty) {
      dirtyWindows.add(event.sender.id);
      confirmedCloseWindows.delete(event.sender.id);
    } else {
      dirtyWindows.delete(event.sender.id);
      confirmedCloseWindows.delete(event.sender.id);
    }
  });

  // DL14-DL15: Main-owned document session IPC (never accepts arbitrary paths from renderer).
  ipcMain.handle('stageforge:document-action', async (event, command) => {
    if (!isAuthorizedDmxSender(event)) throw new Error('Unauthorized document action.');
    const wcId = event.sender.id;
    if (isRestricted(wcId)) throw new Error('Document actions are disabled in viewer mode.');
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow();
    if (!command || typeof command !== 'object') throw new Error('Invalid document action.');

    switch (command.type) {
      case 'getState':
        return {
          ...docSession.getPublicDocumentState(wcId),
          hasPendingOpen: docSession.queuedCount() > 0 || docSession.hasPendingOpens(wcId),
          recent: docSession.listPublicRecent(),
        };
      case 'openDialog':
        await runRigCommand('open', win);
        return { ok: true };
      case 'openMvrDialog':
        await runRigCommand('openMvrDialog', win);
        return { ok: true };
      case 'openRecent': {
        const targetPath = docSession.resolveRecentPath(command.recentId);
        if (!targetPath) return { ok: false, error: 'That recent file is no longer listed.' };
        const opened = await enqueueAndDrainOpen(targetPath, 'recent', {
          viewerOnly: false,
          allowGenericDialogExt: true,
          recentId: command.recentId,
          openStart: captureDesktopOpen(win),
        });
        return { ok: opened };
      }
      case 'clearRecent':
        await docSession.clearRecent();
        return { ok: true };
      case 'markUntitled':
        docSession.clearWindow(wcId);
        return { ok: true };
      case 'ackOpen':
        return await docSession.ackOpen(wcId, {
          openToken: command.openToken,
          ok: Boolean(command.ok),
          title: typeof command.title === 'string' ? command.title : undefined,
          restrictDirectSave: command.restrictDirectSave === true,
          resolvedSaveFormat: typeof command.resolvedSaveFormat === 'string' ? command.resolvedSaveFormat : undefined,
        });
      case 'saveCurrent':
      case 'saveAs': {
        const saveCopy = command.type === 'saveAs' && command.format !== 'sfshow';
        const isJson = command.format === 'show' || command.format === 'loose-show';
        const payload = isJson ? command.text : command.bytes;
        if (isJson) {
          if (typeof payload !== 'string' || !payload) throw new Error('Expected show JSON.');
          if (Buffer.byteLength(payload, 'utf8') > MAX_TEXT_BYTES) throw new Error('This show exceeds the 32 MiB JSON limit.');
        } else if (!(payload instanceof Uint8Array) || !payload.byteLength || payload.byteLength > MAX_BINARY_BYTES) {
          throw new Error('Expected a show bundle within the 512 MiB limit.');
        }
        const stale = { saved: false, stale: true };
        const startWindowEpoch = docSession.getWindowEpoch(wcId);
        const revisionMatches = () => command.documentRevision === (documentRevisions.get(wcId) ?? 0);
        const current = docSession.getCurrentDocument(wcId);
        if (!revisionMatches() || docSession.hasPendingOpens(wcId) ||
            (command.type === 'saveCurrent' && (current?.canDirectSave ? current.docGeneration : null) !==
              command.expectedDocGeneration)) return stale;
        const transaction = documentSaves.begin(saveCopy ? undefined : wcId);
        try {
          const canBind = () => transaction.isLatest() && !event.sender.isDestroyed() && !isRestricted(wcId) &&
            docSession.getWindowEpoch(wcId) === startWindowEpoch && !docSession.hasPendingOpens(wcId);
          const isCurrent = () => canBind() && revisionMatches();
          let targetPath = command.type === 'saveCurrent' && command.expectedDocGeneration &&
            current?.canDirectSave && current.saveFormat === command.format ? current.filePath : null;
          if (!targetPath) {
            const cfg = buildSaveDialogConfig(command.format, command.suggestedName);
            const { canceled, filePath } = await dialog.showSaveDialog(win, {
              title: cfg.title,
              filters: cfg.filters,
              defaultPath: path.join(app.getPath(saveCopy ? 'downloads' : 'documents'), cfg.defaultName),
            });
            if (canceled || !filePath) return { saved: false, cancelled: true };
            if (!isCurrent()) return stale;
            targetPath = normalizeSaveTargetPath(filePath, command.format);
          }
          await assertNotProtectedTemplatePath(targetPath, current?.protectedSourcePath);
          if (!await transaction.write(targetPath, payload, isCurrent)) return stale;
          if (saveCopy) {
            return { saved: true, stale: !isCurrent(), displayName: path.basename(targetPath) };
          }
          const committed = canBind() ? await docSession.commitSavedPath(wcId, {
            filePath: targetPath,
            title: typeof command.title === 'string' ? command.title : undefined,
            format: command.format,
            expectedWindowEpoch: startWindowEpoch,
          }) : null;
          return {
            saved: true,
            stale: !committed || Boolean(committed.stale) || !transaction.isLatest() || !revisionMatches(),
            docGeneration: committed?.docGeneration ?? null,
            displayName: committed?.displayName ?? path.basename(targetPath),
            canDirectSave: Boolean(committed?.canDirectSave),
            saveFormat: committed?.saveFormat ?? null,
          };
        } finally {
          transaction.finish();
        }
      }
      default:
        throw new Error('Unsupported document action.');
    }
  });

  // Wave E4b (EL10): Bounded positional-write streaming disk IPC for offline video exports.
  exportStream = createExportStreamManager({
    showSaveDialog: (win, options) => (win && !win.isDestroyed() ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options)),
    getWindowForWebContents: (wcId) => {
      const contents = webContents.fromId(wcId);
      return contents && !contents.isDestroyed() ? BrowserWindow.fromWebContents(contents) : undefined;
    },
    testSandboxDir: () => (app.isPackaged ? undefined : (process.env.STAGEFORGE_TEST_EXPORT_DIR || undefined)),
  });
  ipcMain.handle('stageforge:export-stream', async (event, command) => {
    if (!isAuthorizedDmxSender(event)) throw new Error('Unauthorized export stream request.');
    const wcId = event.sender.id;
    if (isRestricted(wcId)) throw new Error('Video export is disabled in viewer mode.');
    return await exportStream.handleCommand(wcId, command);
  });

  ipcMain.handle('stageforge:save-editor-file', async (event, command) => {
    if (!isAuthorizedDmxSender(event)) throw new Error('Unauthorized editor save request.');
    const wcId = event.sender.id;
    if (isRestricted(wcId)) throw new Error('Saving files is disabled in viewer mode.');
    return await exportStream.saveEditorFile(wcId, command);
  });

  // DL17: Diagnostics snapshot, clipboard report, and manual release check.
  ipcMain.handle('stageforge:desktop-diagnostics', async (event, command) => {
    if (!isAuthorizedDmxSender(event)) throw new Error('Unauthorized diagnostics request.');
    const wcId = event.sender.id;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!command || typeof command !== 'object') throw new Error('Invalid diagnostics command.');
    if (command.type === 'updateRendererSnapshot') {
      const snap = command.snapshot && typeof command.snapshot === 'object' ? command.snapshot : {};
      const rawCin = snap.cinematic && typeof snap.cinematic === 'object' ? snap.cinematic : null;
      const safeNum = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e9 ? v : null);
      const rawTimings = rawCin && rawCin.passTimingsMs && typeof rawCin.passTimingsMs === 'object'
        ? rawCin.passTimingsMs
        : null;
      const safeSource = rawTimings && (rawTimings.source === 'gpu' || rawTimings.source === 'cpu')
        ? rawTimings.source
        : 'none';
      rendererDiagnosticsByWindow.set(wcId, {
        qualityPreset: typeof snap.qualityPreset === 'string' ? snap.qualityPreset.slice(0, 32) : 'unknown',
        effectiveQualityPreset: typeof snap.effectiveQualityPreset === 'string' ? snap.effectiveQualityPreset.slice(0, 32) : 'unknown',
        renderTier: typeof snap.renderTier === 'string' ? snap.renderTier.slice(0, 16) : 'unknown',
        gpuTimerStatus: typeof snap.gpuTimerStatus === 'string' ? snap.gpuTimerStatus.slice(0, 32) : 'unknown',
        gpuMs: typeof snap.gpuMs === 'number' && Number.isFinite(snap.gpuMs) ? snap.gpuMs : null,
        cinematic: rawCin ? {
          active: Boolean(rawCin.active),
          depthFxActive: Boolean(rawCin.depthFxActive),
          contactAoActive: Boolean(rawCin.contactAoActive),
          heroShadowsActive: Boolean(rawCin.heroShadowsActive),
          fxObjectCount: safeNum(rawCin.fxObjectCount) ?? 0,
          estimatedRtBytes: safeNum(rawCin.estimatedRtBytes) ?? 0,
          passTimingsMs: {
            opaqueMs: safeNum(rawTimings?.opaqueMs),
            depthAoMs: safeNum(rawTimings?.depthAoMs),
            fxMs: safeNum(rawTimings?.fxMs),
            shadowsMs: safeNum(rawTimings?.shadowsMs),
            postMs: safeNum(rawTimings?.postMs),
            source: safeSource,
          },
        } : null,
      });
      return { ok: true };
    }
    if (command.type === 'copyReport') {
      const report = formatDiagnosticsReport(wcId);
      clipboard.writeText(report);
      return { ok: true, report };
    }
    if (command.type === 'checkUpdates') {
      return await handleCheckForUpdates(win);
    }
    throw new Error('Unsupported diagnostics command.');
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
  aiHelper = createAiHelperIpcHandlers({ isRestricted });
  ipcMain.handle('stageforge:ai-helper-find', aiHelper.onFind);
  ipcMain.handle('stageforge:ai-helper-run', aiHelper.onRun);
  ipcMain.handle('stageforge:ai-helper-cancel', aiHelper.onCancel);
  const onSetViewerMode = createViewerIpcHandler({
    tracker: viewerTracker,
    onEnterViewer: async (wcId) => {
      capturePermissions.invalidateWindow(wcId);
      void aiHelper?.cancel(wcId);
      docSession.invalidatePendingOpens(wcId);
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

function rebuildApplicationMenu() {
  const run = (cmd) => { void runRigCommand(cmd).catch(() => {}); };
  const recentList = docSession ? docSession.listPublicRecent() : [];
  const recentSubmenu = recentList.length
    ? [
      ...recentList.map((item) => ({
        label: item.displayName,
        click: () => {
          const target = docSession.resolveRecentPath(item.id);
          if (target) {
            void enqueueAndDrainOpen(target, 'recent', {
              viewerOnly: false,
              allowGenericDialogExt: true,
              recentId: item.id,
            }).catch(() => {});
          }
        },
      })),
      { type: 'separator' },
      { label: 'Clear Recently Opened', click: () => { void docSession?.clearRecent(); } },
    ]
    : [{ label: 'No recent files', enabled: false }];

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { id: 'file-menu', label: 'File', submenu: [
      { id: 'file-new', label: 'New show', accelerator: 'CmdOrCtrl+N', click: () => run('newShow') },
      { id: 'file-open', label: 'Open show or rig…', accelerator: 'CmdOrCtrl+O', click: () => run('open') },
      { id: 'file-open-recent', label: 'Open Recent', submenu: recentSubmenu },
      { id: 'file-open-viewer', label: 'Open in viewer…', accelerator: 'CmdOrCtrl+Shift+O', click: () => run('openViewer') },
      { type: 'separator' },
      { id: 'file-save', label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => run('save') },
      { id: 'file-save-sfshow', label: 'Save As (.sfshow)…', accelerator: 'CmdOrCtrl+Shift+S', click: () => run('sfshow') },
      { id: 'file-save-show', label: 'Save show as…', click: () => run('show') },
      { id: 'file-save-bundle', label: 'Save show bundle…', click: () => run('bundle') },
      { id: 'file-export-rig', label: 'Export rig…', click: () => run('export') },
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
    {
      id: 'help-menu',
      label: 'Help',
      submenu: [
        { id: 'help-about', label: 'About StageForge', click: () => handleAboutDialog() },
        {
          id: 'help-copy-diagnostics',
          label: 'Copy Diagnostics Report',
          click: () => {
            const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
            clipboard.writeText(formatDiagnosticsReport(win?.webContents?.id));
          },
        },
        { type: 'separator' },
        { id: 'help-check-updates', label: 'Check for updates…', click: () => { void handleCheckForUpdates(); } },
      ],
    },
  ]));
  syncMenuForWindow();
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    const targetPath = extractOpenPathFromArgv(argv);
    if (targetPath) {
      // L2: Buffer pre-ready second-instance opens if docSession is not yet initialized.
      void enqueueAndDrainOpen(targetPath, 'second-instance', { allowGenericDialogExt: false });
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
      capturePermissions.invalidateAll();
      aiHelper?.closeAdmissions();
      outputInterlock?.closeAdmissions();
      psnInput?.closeAdmissions();
      mvrXchange?.closeAdmissions();
    },
    hasWork: () => Boolean(artnetInput?.active || psnInput?.active || mvrXchange?.active ||
      dmx?.discovering || dmx?.active || showControl?.active || aiBridge?.active || exportStream?.activeCount() || aiHelper?.hasWork()),
    drain: () => Promise.allSettled([
      stopDesktopInputs(),
      exportStream?.abortAll(),
      aiHelper?.drain(),
      dmx?.active ? dmx.shutdown('quit') : undefined,
      showControl?.active ? showControl.shutdown() : undefined,
      aiBridge?.active ? aiBridge.disable('quit', { skipQuiesceWait: true }) : undefined,
      artnetRx?.closeAll(),
    ]),
    quit: () => app.quit(),
  }));

  app.whenReady().then(async () => {
    protocol.handle('stageforge', serveRenderer);

    const userDataDir = app.getPath('userData');
    docSession = createDocumentSessionManager({
      userDataDir,
      onRecentChanged: (list) => broadcastRecentFiles(list),
    });
    await docSession.loadRecent();

    const testPorts = resolveTestPorts();
    artnetRx = createArtNetRxMux();
    dmx = createDmxController({
      userDataDir,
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
    registerDesktopIpc();

    powerMonitor.on('suspend', () => {
      capturePermissions.invalidateAll();
      revokeDesktopInputsForLifecycle('the computer suspended');
      if (dmx && dmx.active) void dmx.shutdown('suspend');
      if (showControl && showControl.active) void showControl.shutdown();
      if (aiBridge && aiBridge.active) void aiBridge.disable('suspend', { skipQuiesceWait: true });
    });
    powerMonitor.on('shutdown', () => {
      capturePermissions.invalidateAll();
      psnInput?.closeAdmissions();
      mvrXchange?.closeAdmissions();
      revokeDesktopInputsForLifecycle('the computer is shutting down');
      if (dmx && dmx.active) void dmx.shutdown('os-shutdown');
      if (showControl && showControl.active) void showControl.shutdown();
      if (aiBridge && aiBridge.active) void aiBridge.disable('os-shutdown', { skipQuiesceWait: true });
    });

    const ses = session.defaultSession;
    let nextDownloadId = 1;
    ses.on('will-download', (_event, item, contents) => {
      const rawName = item.getFilename();
      const choice = exportsBySuffix.find(([suffix]) => rawName.endsWith(suffix));
      const downloadId = nextDownloadId++;
      // Register completion first so every outcome, including denial, reaches the renderer with its own id.
      const notify = (state) => {
        if (contents && !contents.isDestroyed() && isEditorPage(contents.getURL()) && !viewerTracker.isViewerWindow(contents.id)) {
          contents.send('stageforge:save-download-done', { id: downloadId, filename: path.basename(rawName), state });
        }
      };
      let denied = false;
      item.once('done', (_e, state) => {
        const filename = path.basename(rawName);
        if (state === 'interrupted') {
          dialog.showErrorBox('Could not save file', `Saving ${filename} was interrupted.`);
        }
        // Only a confirmed 'completed' reports success; anything else is cancelled or interrupted.
        notify(denied ? 'cancelled' : state === 'completed' ? 'completed' : state === 'interrupted' ? 'interrupted' : 'cancelled');
      });
      if (!contents || !isEditorPage(contents.getURL()) || viewerTracker.isViewerWindow(contents.id) || !choice ||
          (choice[0] === '.stageforge.json' && extendedPatchWindows.has(contents.id))) {
        denied = true;
        item.cancel();
        return;
      }
      item.setSaveDialogOptions({
        title: choice[1], filters: choice[2],
        defaultPath: path.join(app.getPath('downloads'), path.basename(rawName)),
      });
    });

    ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
      if (!isAppPage(requestingOrigin) || (contents && (contents.isDestroyed() || !isEditorPage(contents.getURL())))) return false;
      if (details && details.isMainFrame === false) return false;
      if (contents && viewerTracker.isViewerWindow(contents.id)) return false;
      const mediaResult = capturePermissions.handleMediaPermissionCheck(contents, permission, requestingOrigin, details);
      if (mediaResult !== null) return mediaResult;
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
      if (!contents || contents.isDestroyed() || !isEditorPage(contents.getURL())) return callback(false);
      if (details && details.isMainFrame === false) return callback(false);
      if (details?.requestingUrl && !isAppPage(details.requestingUrl)) return callback(false);
      if (viewerTracker.isViewerWindow(contents.id)) return callback(false);
      if (permission === 'midi' || permission === 'midiSysex') {
        return callback(true);
      }
      if (capturePermissions.handleMediaPermissionRequest(contents, permission, callback, details)) {
        return;
      }
      callback(false);
    });

    // Sprint 82 (Card A3): explicit display-media handler consuming only the one-shot chooser selection.
    // Never enable `useSystemPicker`, which would bypass this handler.
    ses.setDisplayMediaRequestHandler((request, callback) => {
      capturePermissions.handleDisplayMediaRequest(request, callback);
    });

    // L1: Create initial window BEFORE marking appReady so pre-ready macOS open-file events never spawn a duplicate window.
    const initialBounds = await loadWindowBounds(userDataDir, screen.getAllDisplays());
    for (const item of preReadyOpenPaths.splice(0)) {
      void docSession.enqueueOpenPath(item.filePath, item.origin, item);
    }
    rebuildApplicationMenu();
    app.on('browser-window-focus', (_event, win) => syncMenuForWindow(win));
    createWindow(initialBounds);
    appReady = true;
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void loadWindowBounds(userDataDir, screen.getAllDisplays()).then((b) => createWindow(b));
      }
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });
}
