// Only the editor document gets the privileged bridge. The XR show is a simulation page.
if (!/^\/(?:index\.html)?$/i.test(globalThis.location?.pathname ?? '')) return;

const { contextBridge, ipcRenderer } = require('electron');

const listeners = new Set();
const dmxStatusListeners = new Set();
const showControlEventListeners = new Set();
const showControlStatusListeners = new Set();
const aiBridgeStatusListeners = new Set();
const aiBridgeRequestListeners = new Set();
const dmxRevocationListeners = new Set();
const artNetInputStatusListeners = new Set();
const artNetInputBatchListeners = new Set();
const psnInputStatusListeners = new Set();
const psnInputBatchListeners = new Set();
const mvrXchangeListeners = new Set();
const saveDownloadDoneListeners = new Set();
const recentFilesListeners = new Set();
const DOWNLOAD_STATES = new Set(['completed', 'cancelled', 'interrupted']);
const pendingCommands = [];
let latestDmxStatus;
let latestShowControlStatus;
let latestAiBridgeStatus;
let latestRecentFiles;

// Realm-independent checks: IPC values are created in the preload's isolated world.
const isBytes = value => ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
const isBuffer = value => Object.prototype.toString.call(value) === '[object ArrayBuffer]';
const isUniverse = value => value === 1 || value === 2;
const isAuthority = value => value && typeof value.revision === 'string' && Number.isSafeInteger(value.generation);
const DMX_CONTROL_TYPES = new Set(['listInterfaces', 'getStatus', 'enable', 'disable', 'discover']);
const INPUT_TYPES = new Set(['listInterfaces', 'start', 'stop', 'document']);
const INPUT_PHASES = new Set(['starting', 'listening', 'stopping', 'off']);
// The sandboxed preload cannot import the shared protocol. Keep the IPC byte limit in sync with MAX_MVR_BYTES.
const MAX_MVR_IPC_BYTES = 32 * 1024 * 1024;
const MVR_TRANSFER_PHASES = new Set(['receiving', 'cancelled', 'failed', 'received']);
const SHOW_CONTROL_TYPES = new Set(['getStatus', 'configure', 'stop', 'send']);
const AI_BRIDGE_CONTROL_TYPES = new Set(['getStatus', 'enable', 'disable', 'quiesced']);
const OUTPUT_CLAIM_TYPES = new Set(['claim', 'release']);
const OUTPUT_CLAIM_KINDS = new Set(['armed', 'serial']);
const DOC_ACTION_TYPES = new Set([
  'getState',
  'openDialog',
  'openMvrDialog',
  'openRecent',
  'clearRecent',
  'ackOpen',
  'saveCurrent',
  'saveAs',
  'markUntitled',
]);
const DOC_SAVE_FORMATS = new Set(['sfshow', 'bundle', 'show', 'loose-show']);
const DIAGNOSTICS_TYPES = new Set(['copyReport', 'checkUpdates', 'updateRendererSnapshot']);
const EXPORT_STREAM_TYPES = new Set(['open', 'writeAt', 'finalize', 'abort']);
const EXPORT_STREAM_EXTS = new Set(['mp4', 'webm', 'wav']);
const MAX_EXPORT_CHUNK_BYTES = 16 * 1024 * 1024;
const MAX_SAVE_IPC_BYTES = 512 * 1024 * 1024;

function deliver(listener, args) {
  try {
    listener(...args);
  } catch {
    // Isolate throwing listeners so remaining subscribers still receive the command.
  }
}

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const textWithin = (value, max) => typeof value === 'string' && value.length <= max;
const isDocumentRevision = value => Number.isSafeInteger(value) && value >= 0;
const mvrUuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const tcpPort = value => Number.isInteger(value) && value >= 0 && value <= 65535;
const mvrBytes = value => isBytes(value) && value.byteLength > 0 && value.buffer.byteLength <= MAX_MVR_IPC_BYTES;
const mvrAuthority = value => exact(value, ['revision', 'generation']) && isAuthority(value) &&
  value.revision.length > 0 && value.revision.length <= 128 && value.generation >= 0;

function isMvrXchangeCommand(command) {
  if (command?.type === 'listInterfaces') return exact(command, ['type']);
  if (!mvrAuthority(command?.authority)) return false;
  switch (command.type) {
    case 'start':
      return exact(command, ['type', 'authority', 'config']) && exact(command.config, ['address', 'port']) &&
        textWithin(command.config.address, 45) && tcpPort(command.config.port);
    case 'stop':
    case 'document':
      return exact(command, ['type', 'authority']);
    case 'connect':
      return exact(command, ['type', 'authority', 'host', 'port']) && textWithin(command.host, 253) &&
        tcpPort(command.port) && command.port > 0;
    case 'offer':
      return exact(command, ['type', 'authority', 'fileName', 'comment', 'bytes']) &&
        textWithin(command.fileName, 255) && textWithin(command.comment, 1024) && mvrBytes(command.bytes);
    case 'request':
    case 'cancel':
    case 'ack':
      return exact(command, ['type', 'authority', 'peerSessionId', 'commitUuid', 'transferId']) &&
        mvrUuid(command.peerSessionId) && mvrUuid(command.commitUuid) && mvrUuid(command.transferId);
    default:
      return false;
  }
}

function isMvrXchangeEvent(event) {
  if (!mvrAuthority(event?.authority)) return false;
  const base = ['type', 'authority'];
  if (event.type === 'status') {
    return exact(event, [...base, 'phase', 'port', 'error']) && INPUT_PHASES.has(event.phase) &&
      (event.port === null || tcpPort(event.port)) && (event.error === null || textWithin(event.error, 1024));
  }
  if (!mvrUuid(event.peerSessionId)) return false;
  const peer = [...base, 'peerSessionId'];
  if (event.type === 'peer') {
    return exact(event, [...peer, 'stationName', 'connected']) && textWithin(event.stationName, 128) &&
      typeof event.connected === 'boolean';
  }
  if (!mvrUuid(event.commitUuid)) return false;
  const commit = [...peer, 'commitUuid'];
  if (event.type === 'offer') {
    return exact(event, [...commit, 'stationName', 'fileName', 'comment', 'fileSize']) &&
      textWithin(event.stationName, 128) && textWithin(event.fileName, 255) && textWithin(event.comment, 1024) &&
      Number.isInteger(event.fileSize) && event.fileSize > 0 && event.fileSize <= MAX_MVR_IPC_BYTES;
  }
  if (event.type !== 'transfer' || !mvrUuid(event.transferId) || !MVR_TRANSFER_PHASES.has(event.phase) ||
      !(event.error === null || textWithin(event.error, 1024))) return false;
  const transfer = [...commit, 'transferId', 'phase', 'error'];
  if (event.phase === 'receiving' && Object.hasOwn(event, 'receivedBytes')) {
    return exact(event, [...transfer, 'receivedBytes']) && Number.isInteger(event.receivedBytes) &&
      event.receivedBytes > 0 && event.receivedBytes < MAX_MVR_IPC_BYTES;
  }
  if (event.phase !== 'received') return exact(event, transfer);
  return exact(event, [...transfer, 'bytes', 'digestSha256']) && mvrBytes(event.bytes) &&
    typeof event.digestSha256 === 'string' && /^[0-9a-f]{64}$/.test(event.digestSha256);
}

function sanitizeRecentEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (
    !textWithin(entry.id, 64) || !entry.id ||
    !textWithin(entry.displayName, 255) || !entry.displayName ||
    !textWithin(entry.title, 128) ||
    !textWithin(entry.kind, 32) ||
    !Number.isFinite(entry.updatedAt)
  ) return null;
  return {
    id: entry.id,
    displayName: entry.displayName,
    title: entry.title,
    kind: entry.kind,
    updatedAt: entry.updatedAt,
  };
}

function sanitizeOpenMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  if (
    !textWithin(meta.openToken, 64) || !meta.openToken ||
    !textWithin(meta.displayName, 255) || !meta.displayName ||
    !textWithin(meta.kind, 32) ||
    typeof meta.canDirectSave !== 'boolean' || !isDocumentRevision(meta.documentRevision)
  ) return null;
  return {
    openToken: meta.openToken,
    displayName: meta.displayName,
    kind: meta.kind,
    canDirectSave: meta.canDirectSave,
    saveFormat: typeof meta.saveFormat === 'string' && meta.saveFormat.length <= 32 ? meta.saveFormat : null,
    documentRevision: meta.documentRevision,
    ...(meta.discardConfirmed === true ? { discardConfirmed: true } : {}),
  };
}

function isValidExportStreamCommand(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command) || !EXPORT_STREAM_TYPES.has(command.type)) {
    return false;
  }
  switch (command.type) {
    case 'open':
      return (
        typeof command.extension === 'string' && EXPORT_STREAM_EXTS.has(command.extension.trim().toLowerCase().replace(/^\./, '')) &&
        textWithin(command.suggestedName ?? '', 180) &&
        (command.title === undefined || textWithin(command.title, 120)) &&
        (command.testTargetPath === undefined || (typeof command.testTargetPath === 'string' && command.testTargetPath.length > 0 && command.testTargetPath.length <= 512))
      );
    case 'writeAt':
      return (
        typeof command.handleId === 'string' && command.handleId.length > 0 && command.handleId.length <= 64 &&
        Number.isSafeInteger(command.offset) && command.offset >= 0 &&
        isBytes(command.chunk) && command.chunk.byteLength > 0 && command.chunk.byteLength <= MAX_EXPORT_CHUNK_BYTES
      );
    case 'finalize':
    case 'abort':
      return typeof command.handleId === 'string' && command.handleId.length > 0 && command.handleId.length <= 64;
    default:
      return false;
  }
}

function isValidDocumentAction(command) {
  if (!command || typeof command !== 'object' || Array.isArray(command) || !DOC_ACTION_TYPES.has(command.type)) {
    return false;
  }
  switch (command.type) {
    case 'getState':
    case 'openDialog':
    case 'openMvrDialog':
    case 'clearRecent':
    case 'markUntitled':
      return exact(command, ['type']);
    case 'openRecent':
      return exact(command, ['type', 'recentId']) && textWithin(command.recentId, 64) && command.recentId.length > 0;
    case 'ackOpen':
      return (
        typeof command.openToken === 'string' && command.openToken.length > 0 && command.openToken.length <= 64 &&
        typeof command.ok === 'boolean' &&
        (command.title === undefined || textWithin(command.title, 128)) &&
        (command.restrictDirectSave === undefined || typeof command.restrictDirectSave === 'boolean') &&
        (command.resolvedSaveFormat === undefined || DOC_SAVE_FORMATS.has(command.resolvedSaveFormat))
      );
    case 'saveCurrent':
    case 'saveAs': {
      const isJson = command.format === 'show' || command.format === 'loose-show';
      const validData = isJson
        ? command.bytes === undefined && textWithin(command.text, 32 * 1024 * 1024) && command.text.length > 0
        : command.text === undefined && isBytes(command.bytes) && command.bytes.byteLength > 0 && command.bytes.byteLength <= MAX_SAVE_IPC_BYTES;
      return (
        validData &&
        isDocumentRevision(command.documentRevision) &&
        DOC_SAVE_FORMATS.has(command.format) &&
        textWithin(command.suggestedName, 255) &&
        (command.title === undefined || textWithin(command.title, 128)) &&
        (command.expectedDocGeneration === undefined || command.expectedDocGeneration === null || textWithin(command.expectedDocGeneration, 64))
      );
    }
    default:
      return false;
  }
}

ipcRenderer.on('stageforge:recent-files', (_event, list) => {
  if (!Array.isArray(list)) return;
  const clean = list.slice(0, 10).map(sanitizeRecentEntry).filter(Boolean);
  latestRecentFiles = clean;
  for (const listener of [...recentFilesListeners]) deliver(listener, [clean]);
});

ipcRenderer.on('stageforge:save-download-done', (_event, payload) => {
  if (
    !payload || typeof payload !== 'object' || Array.isArray(payload) ||
    typeof payload.filename !== 'string' || !DOWNLOAD_STATES.has(payload.state)
  ) return;
  const result = { filename: payload.filename, state: payload.state };
  if (Number.isSafeInteger(payload.id) && payload.id > 0) result.id = payload.id;
  saveDownloadDoneListeners.forEach(listener => deliver(listener, [result]));
});

ipcRenderer.on('stageforge:rig-command', (_event, command, rawSource, rawMeta) => {
  // Hand the renderer a Uint8Array: contextBridge copies typed arrays reliably.
  const binary = command === 'openBundle' || command === 'openMvr';
  const source = (binary || command === 'openViewer') && isBuffer(rawSource)
    ? new Uint8Array(rawSource)
    : rawSource;
  const opening =
    (command === 'open' && typeof source === 'string') ||
    (binary && isBytes(source)) ||
    (command === 'openViewer' && (typeof source === 'string' || isBytes(source)));
  if (!opening && !['newShow', 'save', 'sfshow', 'export', 'show', 'bundle', 'dxf', 'glb', 'csv', 'mvr'].includes(command)) return;
  const meta = opening ? sanitizeOpenMeta(rawMeta) : null;
  if (opening && command !== 'openViewer' && !meta) return;
  const args = opening ? (meta ? [command, source, meta] : [command, source]) : [command];
  if (!listeners.size) {
    if (pendingCommands.length >= 16) pendingCommands.shift();
    pendingCommands.push(args);
  } else {
    for (const listener of [...listeners]) deliver(listener, args);
  }
});

ipcRenderer.on('stageforge:dmx-status', (_event, status) => {
  if (!status || typeof status !== 'object') return;
  latestDmxStatus = status;
  for (const listener of [...dmxStatusListeners]) deliver(listener, [status]);
});

ipcRenderer.on('stageforge:dmx-authority-revoked', (_event, authority, reason) => {
  if (!isAuthority(authority) || typeof reason !== 'string') return;
  for (const listener of [...dmxRevocationListeners]) deliver(listener, [authority, reason]);
});

ipcRenderer.on('stageforge:artnet-input-status', (_event, status) => {
  if (!isAuthority(status?.authority) || !INPUT_PHASES.has(status.phase)) return;
  for (const listener of [...artNetInputStatusListeners]) deliver(listener, [status]);
});

ipcRenderer.on('stageforge:artnet-input-batch', (_event, batch) => {
  if (!isAuthority(batch?.authority) || !Number.isSafeInteger(batch.batchId) || batch.batchId < 1 ||
      !Array.isArray(batch.rows) || batch.rows.length > 16 || batch.rows.some(row => !isBytes(row?.data) || row.data.byteLength !== 512)) return;
  for (const listener of [...artNetInputBatchListeners]) deliver(listener, [batch]);
});

ipcRenderer.on('stageforge:psn-input-status', (_event, status) => {
  if (!isAuthority(status?.authority) || !INPUT_PHASES.has(status.phase) || !Number.isFinite(status.anchorMs)) return;
  for (const listener of [...psnInputStatusListeners]) deliver(listener, [status]);
});

ipcRenderer.on('stageforge:psn-input-batch', (_event, batch) => {
  if (!isAuthority(batch?.authority) || !Number.isSafeInteger(batch.batchId) || batch.batchId < 1 ||
      !Number.isFinite(batch.sentAtMs) || !Array.isArray(batch.packets) || batch.packets.length > 32 ||
      batch.packets.some(packet => !isBytes(packet?.data) || packet.data.byteLength > 1500 ||
        !Number.isFinite(packet.receivedAtMs))) return;
  for (const listener of [...psnInputBatchListeners]) deliver(listener, [batch]);
});

ipcRenderer.on('stageforge:mvr-xchange-event', (_event, payload) => {
  if (new URLSearchParams(globalThis.location?.search).has('view') || !isMvrXchangeEvent(payload)) return;
  for (const listener of [...mvrXchangeListeners]) deliver(listener, [payload]);
});

ipcRenderer.on('stageforge:show-control-event', (_event, payload) => {
  if (!payload || typeof payload !== 'object') return;
  if (payload.kind !== 'trigger' && payload.kind !== 'timecode') return;
  for (const listener of [...showControlEventListeners]) deliver(listener, [payload]);
});

ipcRenderer.on('stageforge:show-control-status', (_event, status) => {
  if (!status || typeof status !== 'object') return;
  latestShowControlStatus = status;
  for (const listener of [...showControlStatusListeners]) deliver(listener, [status]);
});

ipcRenderer.on('stageforge:ai-bridge-status', (_event, status) => {
  if (!status || typeof status !== 'object') return;
  latestAiBridgeStatus = status;
  for (const listener of [...aiBridgeStatusListeners]) deliver(listener, [status]);
});

ipcRenderer.on('stageforge:ai-bridge-request', (_event, request) => {
  if (!request || typeof request !== 'object') return;
  if (typeof request.requestId !== 'string' || typeof request.tool !== 'string') return;
  for (const listener of [...aiBridgeRequestListeners]) deliver(listener, [request]);
});

contextBridge.exposeInMainWorld('stageforgeDesktop', {
  setRigExportState(hasExtendedPatch) {
    if (typeof hasExtendedPatch === 'boolean') ipcRenderer.send('stageforge:rig-export-state', hasExtendedPatch);
  },
  setDmxEligibility(command) {
    return ipcRenderer.invoke('stageforge:dmx-eligibility', command);
  },
  onDmxAuthorityRevoked(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected an output revocation listener');
    dmxRevocationListeners.add(listener);
    return () => dmxRevocationListeners.delete(listener);
  },
  onRigCommand(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a rig command listener');
    listeners.add(listener);
    if (pendingCommands.length) {
      const queued = pendingCommands.splice(0);
      for (const args of queued) deliver(listener, args);
    }
    return () => listeners.delete(listener);
  },
  sendDmxFrame(universe, data, authority) {
    if (!isUniverse(universe) || !isBytes(data) || data.byteLength !== 512 || !isAuthority(authority)) return false;
    ipcRenderer.send('stageforge:dmx-frame', universe, data, authority);
    return true;
  },
  sendDmxHeartbeat(authority) {
    if (!isAuthority(authority)) return false;
    ipcRenderer.send('stageforge:dmx-heartbeat', authority);
    return true;
  },
  dmxControl(command) {
    if (!command || typeof command !== 'object' || Array.isArray(command) || !DMX_CONTROL_TYPES.has(command.type)) {
      return Promise.reject(new TypeError('Expected a valid DMX control command'));
    }
    return ipcRenderer.invoke('stageforge:dmx-control', command);
  },
  onDmxStatus(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a DMX status listener');
    dmxStatusListeners.add(listener);
    if (latestDmxStatus) deliver(listener, [latestDmxStatus]);
    return () => dmxStatusListeners.delete(listener);
  },
  artNetInput(command) {
    if (!command || typeof command !== 'object' || Array.isArray(command) || !INPUT_TYPES.has(command.type)) {
      return Promise.reject(new TypeError('Expected a valid Art-Net input command'));
    }
    return ipcRenderer.invoke('stageforge:artnet-input-control', command);
  },
  onArtNetInputStatus(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected an Art-Net input status listener');
    artNetInputStatusListeners.add(listener);
    return () => artNetInputStatusListeners.delete(listener);
  },
  onArtNetInputBatch(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected an Art-Net input batch listener');
    artNetInputBatchListeners.add(listener);
    return () => artNetInputBatchListeners.delete(listener);
  },
  ackArtNetInput(ack) {
    if (!isAuthority(ack?.authority) || !Number.isSafeInteger(ack.batchId) || ack.batchId < 1) return false;
    ipcRenderer.send('stageforge:artnet-input-ack', ack);
    return true;
  },
  psnInput(command) {
    if (!command || typeof command !== 'object' || Array.isArray(command) || !INPUT_TYPES.has(command.type)) {
      return Promise.reject(new TypeError('Expected a valid PSN input command'));
    }
    return ipcRenderer.invoke('stageforge:psn-input-control', command);
  },
  onPsnInputStatus(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a PSN input status listener');
    psnInputStatusListeners.add(listener);
    return () => psnInputStatusListeners.delete(listener);
  },
  onPsnInputBatch(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a PSN input batch listener');
    psnInputBatchListeners.add(listener);
    return () => psnInputBatchListeners.delete(listener);
  },
  ackPsnInput(ack) {
    if (!isAuthority(ack?.authority) || !Number.isSafeInteger(ack.batchId) || ack.batchId < 1) return false;
    ipcRenderer.send('stageforge:psn-input-ack', ack);
    return true;
  },
  mvrXchange(command) {
    if (!isMvrXchangeCommand(command)) return Promise.reject(new TypeError('Expected a valid MVR-xchange command'));
    return ipcRenderer.invoke('stageforge:mvr-xchange-control', command);
  },
  onMvrXchangeEvent(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected an MVR-xchange event listener');
    mvrXchangeListeners.add(listener);
    return () => mvrXchangeListeners.delete(listener);
  },
  showControl(command) {
    if (!command || typeof command !== 'object' || Array.isArray(command) || !SHOW_CONTROL_TYPES.has(command.type)) {
      return Promise.reject(new TypeError('Expected a valid show control command'));
    }
    return ipcRenderer.invoke('stageforge:show-control', command);
  },
  onShowControlEvent(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a show control event listener');
    showControlEventListeners.add(listener);
    return () => showControlEventListeners.delete(listener);
  },
  onShowControlStatus(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a show control status listener');
    showControlStatusListeners.add(listener);
    if (latestShowControlStatus) deliver(listener, [latestShowControlStatus]);
    return () => showControlStatusListeners.delete(listener);
  },
  setViewerMode(active) {
    if (typeof active !== 'boolean') {
      return Promise.reject(new TypeError('Expected a boolean viewer mode flag'));
    }
    return ipcRenderer.invoke('stageforge:viewer-mode', active);
  },
  aiBridgeControl(command) {
    if (!command || typeof command !== 'object' || Array.isArray(command) || !AI_BRIDGE_CONTROL_TYPES.has(command.type)) {
      return Promise.reject(new TypeError('Expected a valid AI bridge control command'));
    }
    return ipcRenderer.invoke('stageforge:ai-bridge-control', command);
  },
  onAiBridgeStatus(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected an AI bridge status listener');
    aiBridgeStatusListeners.add(listener);
    if (latestAiBridgeStatus) deliver(listener, [latestAiBridgeStatus]);
    return () => aiBridgeStatusListeners.delete(listener);
  },
  onAiBridgeRequest(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected an AI bridge request listener');
    aiBridgeRequestListeners.add(listener);
    return () => aiBridgeRequestListeners.delete(listener);
  },
  replyAiBridgeRequest(reply) {
    if (!reply || typeof reply !== 'object' || Array.isArray(reply) || typeof reply.requestId !== 'string') {
      return Promise.reject(new TypeError('Expected a valid AI bridge reply'));
    }
    return ipcRenderer.invoke('stageforge:ai-bridge-reply', reply);
  },
  outputClaim(command) {
    if (
      !command ||
      typeof command !== 'object' ||
      Array.isArray(command) ||
      !OUTPUT_CLAIM_TYPES.has(command.type) ||
      !OUTPUT_CLAIM_KINDS.has(command.kind)
    ) {
      return Promise.reject(new TypeError('Expected a valid output claim command'));
    }
    return ipcRenderer.invoke('stageforge:output-claim', command);
  },
  setDocumentDirty(dirty, revision) {
    if (typeof dirty !== 'boolean' || !isDocumentRevision(revision)) throw new TypeError('Expected document dirty state and revision');
    ipcRenderer.send('stageforge:document-dirty', dirty, revision);
  },
  onSaveDownloadDone(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a save download listener');
    saveDownloadDoneListeners.add(listener);
    return () => saveDownloadDoneListeners.delete(listener);
  },
  documentAction(command) {
    if (!isValidDocumentAction(command)) {
      return Promise.reject(new TypeError('Expected a valid document action'));
    }
    return ipcRenderer.invoke('stageforge:document-action', command);
  },
  onRecentFiles(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a recent files listener');
    recentFilesListeners.add(listener);
    if (latestRecentFiles) deliver(listener, [latestRecentFiles]);
    return () => recentFilesListeners.delete(listener);
  },
  desktopDiagnostics(command) {
    if (
      !command ||
      typeof command !== 'object' ||
      Array.isArray(command) ||
      !DIAGNOSTICS_TYPES.has(command.type)
    ) {
      return Promise.reject(new TypeError('Expected a valid desktop diagnostics command'));
    }
    return ipcRenderer.invoke('stageforge:desktop-diagnostics', command);
  },
  exportStream(command) {
    if (!isValidExportStreamCommand(command)) {
      return Promise.reject(new TypeError('Expected a valid export stream command'));
    }
    return ipcRenderer.invoke('stageforge:export-stream', command);
  },
  saveEditorFile(command) {
    if (
      !command || typeof command !== 'object' || Array.isArray(command) ||
      (command.kind !== 'png' && command.kind !== 'controller-preset') ||
      typeof command.suggestedName !== 'string' || command.suggestedName.length < 1 || command.suggestedName.length > 200 ||
      !isBytes(command.bytes) || command.bytes.byteLength < 1
    ) {
      return Promise.reject(new TypeError('Expected a valid editor save command'));
    }
    return ipcRenderer.invoke('stageforge:save-editor-file', {
      kind: command.kind,
      suggestedName: command.suggestedName,
      bytes: command.bytes,
    });
  },
  aiHelperFind() {
    return ipcRenderer.invoke('stageforge:ai-helper-find');
  },
  aiHelperRun(toolId, prompt) {
    if (toolId !== 'claude' || typeof prompt !== 'string' || prompt.length < 1 || prompt.length > 4000) {
      return Promise.reject(new TypeError('Expected a valid AI helper tool and prompt'));
    }
    return ipcRenderer.invoke('stageforge:ai-helper-run', toolId, prompt);
  },
  aiHelperCancel() {
    return ipcRenderer.invoke('stageforge:ai-helper-cancel');
  },
});
