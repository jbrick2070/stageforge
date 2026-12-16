'use strict';

const { randomUUID } = require('node:crypto');
const { open: openFileHandle, readFile, realpath, rename, unlink, mkdir } = require('node:fs/promises');
const path = require('node:path');

const MAX_TEXT_BYTES = 32 * 1024 * 1024;
const MAX_BINARY_BYTES = 512 * 1024 * 1024;
const MAX_RECENT_FILES = 10;

// Suffixes accepted from OS argv / open-file events (strict: never hijack generic .zip or .json from OS!).
const OS_OPEN_SUFFIXES = Object.freeze([
  '.sfshow',
  '.stageforge.template.zip',
  '.stageforge.zip',
  '.stageforge.show.json',
  '.stageforge.loose.json',
  '.stageforge.json',
  '.mvr',
]);

function hasZipMagic(buf) {
  if (!buf || buf.byteLength < 4) return false;
  return (
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) ||
      (buf[2] === 0x05 && buf[3] === 0x06) ||
      (buf[2] === 0x07 && buf[3] === 0x08))
  );
}

function hasJsonObjectMagic(buf) {
  if (!buf || buf.byteLength === 0) return false;
  let i = 0;
  // Optional UTF-8 BOM (EF BB BF)
  if (buf.byteLength >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    i = 3;
  }
  while (i < buf.byteLength && (buf[i] === 0x20 || buf[i] === 0x09 || buf[i] === 0x0a || buf[i] === 0x0d)) {
    i += 1;
  }
  return i < buf.byteLength && buf[i] === 0x7b; // '{'
}

/**
 * Classify a StageForge document file by suffix (and optionally magic bytes).
 * Supports `.sfshow` bundle alias identically to `.stageforge.zip`.
 */
function classifyDocumentSuffix(filePath, { allowGenericDialogExt = false } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) return null;
  const lower = filePath.trim().toLowerCase();
  if (lower.endsWith('.sfshow')) {
    return { kind: 'sfshow', command: 'openBundle', binary: true, canDirectSave: true, saveFormat: 'sfshow' };
  }
  if (lower.endsWith('.stageforge.template.zip')) {
    // Production templates always instantiate an unsaved show and require Save As to a new path.
    return { kind: 'template', command: 'openBundle', binary: true, canDirectSave: false, saveFormat: null };
  }
  if (lower.endsWith('.stageforge.zip') || (allowGenericDialogExt && lower.endsWith('.zip'))) {
    return { kind: 'bundle', command: 'openBundle', binary: true, canDirectSave: true, saveFormat: 'bundle' };
  }
  if (lower.endsWith('.mvr')) {
    // DL15: Imported .mvr files ALWAYS require Save As (never overwrite source MVR on Save).
    return { kind: 'mvr', command: 'openMvr', binary: true, canDirectSave: false, saveFormat: null };
  }
  if (lower.endsWith('.stageforge.show.json')) {
    return { kind: 'show-json', command: 'open', binary: false, canDirectSave: true, saveFormat: 'show' };
  }
  if (lower.endsWith('.stageforge.loose.json')) {
    return { kind: 'loose-json', command: 'open', binary: false, canDirectSave: true, saveFormat: 'loose-show' };
  }
  if (lower.endsWith('.stageforge.json')) {
    // DL15: Rig-only JSON files require Save As when saving a full show.
    return { kind: 'rig-json', command: 'open', binary: false, canDirectSave: false, saveFormat: null };
  }
  if (allowGenericDialogExt && lower.endsWith('.json')) {
    return { kind: 'show-json', command: 'open', binary: false, canDirectSave: true, saveFormat: 'show' };
  }
  return null;
}

/**
 * Extract the first valid StageForge document path from startup or second-instance argv.
 * Strictly ignores executable paths, Electron/Chromium flags, and generic .zip/.json paths.
 */
function extractOpenPathFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  // Skip argv[0] (electron/app executable); in unpackaged dev mode argv[1] may be the app directory.
  for (let i = 1; i < argv.length; i += 1) {
    const raw = argv[i];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('-')) continue;
    const lower = trimmed.toLowerCase();
    if (OS_OPEN_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
      return path.resolve(trimmed);
    }
  }
  return null;
}

/**
 * Read a document file with bounded size checks and suffix + magic-byte validation (DL14-DL15).
 */
async function readValidatedDocumentFile(filePath, { viewerOnly = false, allowGenericDialogExt = true } = {}) {
  const lowerPath = typeof filePath === 'string' ? filePath.trim().toLowerCase() : '';
  if (lowerPath.endsWith('.glb')) {
    throw new Error(
      viewerOnly
        ? 'Pitch viewer opens StageForge shows (.sfshow, .stageforge.zip, .stageforge.show.json) and is read-only. Import 3D prop models (.glb) in the editor via Stage Designer → Import GLB 3D model.'
        : '3D prop models (.glb) are imported into a stage via Stage Designer → Import GLB 3D model, not opened as standalone shows.',
    );
  }
  const info = classifyDocumentSuffix(filePath, { allowGenericDialogExt });
  if (!info) {
    throw new Error(
      viewerOnly
        ? 'Pitch viewer opens StageForge shows (.sfshow, .stageforge.zip, .stageforge.show.json).'
        : 'Choose a StageForge show (.sfshow, .stageforge.zip, .stageforge.show.json), production template (.stageforge.template.zip), rig (.stageforge.json), or MVR scene (.mvr).',
    );
  }
  if (viewerOnly && (info.kind === 'mvr' || info.kind === 'rig-json' || info.kind === 'template')) {
    throw new Error('Pitch viewer opens StageForge shows (.sfshow, .stageforge.zip, .stageforge.show.json).');
  }

  const fh = await openFileHandle(filePath, 'r');
  try {
    const stat = await fh.stat();
    if (!stat.isFile()) throw new Error('Choose a regular file.');
    const limit = info.binary ? MAX_BINARY_BYTES : MAX_TEXT_BYTES;
    if (stat.size <= 0) {
      throw new Error('This file is empty.');
    }
    if (stat.size > limit) {
      throw new Error(
        info.binary
          ? 'This show exceeds the 512 MiB in-memory bundle limit.'
          : 'This JSON file exceeds the 32 MiB limit.',
      );
    }
    // Validate magic bytes on the first 64 bytes BEFORE allocating the full file buffer.
    const headLen = Math.min(64, stat.size);
    const head = Buffer.allocUnsafe(headLen);
    const { bytesRead } = await fh.read(head, 0, headLen, 0);
    const headSlice = head.subarray(0, bytesRead);
    if (info.binary) {
      if (!hasZipMagic(headSlice)) {
        throw new Error(
          info.kind === 'mvr'
            ? 'This .mvr file is not a valid ZIP archive.'
            : 'This StageForge bundle is not a valid ZIP archive.',
        );
      }
    } else if (!hasJsonObjectMagic(headSlice)) {
      throw new Error('This file is not a valid StageForge JSON document.');
    }

    const buf = await fh.readFile();
    if (buf.byteLength > limit) {
      throw new Error(
        info.binary
          ? 'This show exceeds the 512 MiB in-memory bundle limit.'
          : 'This JSON file exceeds the 32 MiB limit.',
      );
    }
    let source;
    if (info.binary) {
      source = new Uint8Array(buf);
    } else {
      const text = buf.toString('utf8');
      source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    }
    return {
      filePath: path.resolve(filePath),
      displayName: path.basename(filePath),
      command: viewerOnly ? 'openViewer' : info.command,
      kind: info.kind,
      canDirectSave: viewerOnly ? false : info.canDirectSave,
      saveFormat: viewerOnly ? null : info.saveFormat,
      source,
    };
  } finally {
    await fh.close();
  }
}

/**
 * Atomic same-directory file save: writes to a temp file in the target directory, fsyncs, and
 * atomically renames over `targetPath` so a crash or power loss never leaves a half-written show.
 */
async function writeFileAtomic(targetPath, data, canReplace = () => true) {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  await mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.stageforge-tmp-${process.pid}-${randomUUID()}`);
  const fh = await openFileHandle(tmpPath, 'wx');
  let closed = false;
  let replaced = false;
  try {
    if (typeof data === 'string') {
      await fh.writeFile(data, 'utf8');
    } else if (ArrayBuffer.isView(data)) {
      await fh.writeFile(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    } else {
      throw new TypeError('Expected string or Uint8Array for atomic save.');
    }
    await fh.sync();
    await fh.close();
    closed = true;
    if (!canReplace()) return false;
    await rename(tmpPath, resolved);
    replaced = true;
    return true;
  } finally {
    if (!closed) {
      try { await fh.close(); } catch { /* ignore */ }
    }
    if (!replaced) {
      try { await unlink(tmpPath); } catch { /* ignore */ }
    }
  }
}

async function resolveSaveDirectory(directory) {
  try {
    return await realpath(directory);
  } catch (error) {
    const parent = path.dirname(directory);
    if (error?.code !== 'ENOENT' || parent === directory) throw error;
    return path.join(await resolveSaveDirectory(parent), path.basename(directory));
  }
}

function createDocumentSaveQueue() {
  let sequence = 0;
  const active = new Set();
  const latestByWindow = new Map();
  const destinations = new Map();

  function begin(wcId) {
    const order = ++sequence;
    active.add(order);
    if (wcId !== undefined) latestByWindow.set(wcId, order);
    const isLatest = () => wcId === undefined || latestByWindow.get(wcId) === order;

    async function write(targetPath, data, isCurrent) {
      // Atomic rename replaces a directory entry. Resolve parent aliases without following a leaf symlink.
      const directory = await resolveSaveDirectory(path.dirname(path.resolve(targetPath)));
      const destination = path.join(directory, path.basename(targetPath));
      const key = process.platform === 'win32' || process.platform === 'darwin'
        ? destination.toLowerCase()
        : destination;
      if (!isLatest() || !isCurrent()) return false;
      let lane = destinations.get(key);
      if (!lane) {
        lane = { latest: 0, tail: Promise.resolve() };
        destinations.set(key, lane);
      }
      if (order < lane.latest) return false;
      lane.latest = order;
      const canReplace = () => order === lane.latest && isLatest() && isCurrent();
      const written = lane.tail.then(() => canReplace() && writeFileAtomic(destination, data, canReplace));
      lane.tail = written.catch(() => {});
      return written;
    }

    function finish() {
      if (wcId !== undefined && isLatest()) latestByWindow.delete(wcId);
      active.delete(order);
      // Keep a completed destination's order while any older dialog may still choose it.
      const oldest = active.values().next().value ?? Infinity;
      for (const [key, lane] of destinations) {
        if (lane.latest < oldest) destinations.delete(key);
      }
    }

    return { isLatest, write, finish };
  }

  return { begin };
}

function sanitizeRecentEntries(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.filePath !== 'string' || !item.filePath.trim()) continue;
    const resolved = path.resolve(item.filePath);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    const classified = classifyDocumentSuffix(resolved, { allowGenericDialogExt: true });
    if (!classified) continue;
    seen.add(key);
    out.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : randomUUID(),
      filePath: resolved,
      displayName: path.basename(resolved),
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 80) : path.basename(resolved),
      kind: classified.kind,
      updatedAt: Number.isFinite(item.updatedAt) ? Math.floor(item.updatedAt) : 0,
    });
    if (out.length >= MAX_RECENT_FILES) break;
  }
  return out;
}

/**
 * Validate and normalize a Save As target path against the serialized payload format (M2).
 * Never lets a user accidentally write ZIP bytes into a `.json` or `.mvr` file or JSON into `.sfshow`.
 */
function normalizeSaveTargetPath(filePath, format) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Choose a destination filename.');
  }
  const trimmed = filePath.trim();
  const ext = path.extname(trimmed).toLowerCase();
  const lower = trimmed.toLowerCase();

  if (lower.endsWith('.stageforge.template.zip')) {
    throw new Error('Production templates are read-only sources. Save this show to a different filename.');
  }
  if (format === 'sfshow') {
    if (!ext) return path.resolve(trimmed + '.sfshow');
    if (lower.endsWith('.sfshow') || lower.endsWith('.stageforge.zip')) return path.resolve(trimmed);
    throw new Error('Save As (.sfshow) requires a .sfshow or .stageforge.zip filename.');
  }
  if (format === 'bundle') {
    if (!ext) return path.resolve(trimmed + '.stageforge.zip');
    if (lower.endsWith('.zip') || lower.endsWith('.sfshow')) return path.resolve(trimmed);
    throw new Error('Save show bundle requires a .stageforge.zip or .sfshow filename.');
  }
  if (format === 'loose-show') {
    if (!ext) return path.resolve(trimmed + '.stageforge.loose.json');
    if (lower.endsWith('.json')) return path.resolve(trimmed);
    throw new Error('Save loose show requires a .json filename.');
  }
  if (format === 'show') {
    if (!ext) return path.resolve(trimmed + '.stageforge.show.json');
    if (lower.endsWith('.json') && !lower.endsWith('.stageforge.json')) return path.resolve(trimmed);
    throw new Error('Save show JSON requires a .stageforge.show.json filename.');
  }
  throw new Error('Unsupported save format.');
}

async function assertNotProtectedTemplatePath(targetPath, protectedSourcePath) {
  if (!protectedSourcePath) return;
  const norm = (p) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
  const resolvedTarget = path.resolve(targetPath);
  const resolvedProtected = path.resolve(protectedSourcePath);
  if (norm(resolvedTarget) === norm(resolvedProtected)) {
    throw new Error('Production templates are read-only sources. Save this show to a different filename.');
  }
  const [realTarget, realProtected] = await Promise.all([
    realpath(resolvedTarget).catch(() => resolvedTarget),
    realpath(resolvedProtected).catch(() => resolvedProtected),
  ]);
  if (norm(realTarget) === norm(realProtected)) {
    throw new Error('Production templates are read-only sources. Save this show to a different filename.');
  }
}

/**
 * Single serialized document-file manager for Electron main process (DL14-DL15).
 * Owns real filesystem paths in main, exposes ONLY opaque IDs/tokens/generations to renderer,
 * updates Recent Files and current save path ONLY after renderer validation ack.
 */
function createDocumentSessionManager({ userDataDir, onRecentChanged } = {}) {
  const recentFilePath = userDataDir ? path.join(userDataDir, 'recent-files.json') : null;
  let recent = [];
  let loadedRecent = false;
  let tokenSeq = 0;
  let docGenSeq = 0;

  // Pending open tokens awaiting renderer validation ack: token -> { wcId, filePath, displayName, kind, canDirectSave, saveFormat }
  const pendingOpens = new Map();
  // Active validated document per window: wcId -> { docGeneration, filePath, displayName, kind, canDirectSave, saveFormat }
  const currentDocs = new Map();
  // Monotonic window epoch for document switches, path rebindings, and Viewer isolation.
  const windowEpochs = new Map();
  // Single serialized open queue: Array<{ request, resolve, reject }>
  const pendingQueue = [];
  let draining = false;

  function getWindowEpoch(wcId) {
    return windowEpochs.get(wcId) ?? 0;
  }

  function bumpWindowEpoch(wcId) {
    const next = getWindowEpoch(wcId) + 1;
    windowEpochs.set(wcId, next);
    return next;
  }

  async function loadRecent() {
    if (loadedRecent) return recent;
    loadedRecent = true;
    if (!recentFilePath) return recent;
    try {
      const text = await readFile(recentFilePath, 'utf8');
      recent = sanitizeRecentEntries(JSON.parse(text));
    } catch {
      recent = [];
    }
    return recent;
  }

  async function persistRecent() {
    if (!recentFilePath) return;
    try {
      await writeFileAtomic(recentFilePath, JSON.stringify(recent, null, 2) + '\n');
    } catch {
      // Non-fatal persistence failure.
    }
  }

  async function recordRecent(filePath, title) {
    await loadRecent();
    const resolved = path.resolve(filePath);
    const classified = classifyDocumentSuffix(resolved, { allowGenericDialogExt: true });
    if (!classified) return;
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const existing = recent.find((e) => (process.platform === 'win32' ? e.filePath.toLowerCase() : e.filePath) === key);
    const entry = {
      id: existing?.id ?? randomUUID(),
      filePath: resolved,
      displayName: path.basename(resolved),
      title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : path.basename(resolved),
      kind: classified.kind,
      updatedAt: Date.now(),
    };
    recent = [
      entry,
      ...recent.filter((e) => (process.platform === 'win32' ? e.filePath.toLowerCase() : e.filePath) !== key),
    ].slice(0, MAX_RECENT_FILES);
    await persistRecent();
    onRecentChanged?.(listPublicRecent());
  }

  function listPublicRecent() {
    // Renderer receives opaque IDs and basenames ONLY — never raw filesystem paths (DL15).
    return recent.map(({ id, displayName, title, kind, updatedAt }) => ({
      id,
      displayName,
      title,
      kind,
      updatedAt,
    }));
  }

  function resolveRecentPath(recentId) {
    if (typeof recentId !== 'string' || !recentId.trim()) return null;
    const hit = recent.find((e) => e.id === recentId);
    return hit ? hit.filePath : null;
  }

  async function clearRecent() {
    await loadRecent();
    recent = [];
    await persistRecent();
    onRecentChanged?.(listPublicRecent());
  }

  async function removeRecentById(recentId) {
    await loadRecent();
    recent = recent.filter((e) => e.id !== recentId);
    await persistRecent();
    onRecentChanged?.(listPublicRecent());
  }

  function issueOpenToken(wcId, doc) {
    // A dispatched open can already have installed in the renderer while its acknowledgement is in transit.
    if (pendingOpens.size >= 32) return null;
    const openToken = `doc-open-${++tokenSeq}`;
    pendingOpens.set(openToken, {
      wcId,
      order: tokenSeq,
      filePath: doc.filePath,
      displayName: doc.displayName,
      kind: doc.kind,
      canDirectSave: doc.canDirectSave,
      saveFormat: doc.saveFormat,
    });
    return openToken;
  }

  async function ackOpen(wcId, { openToken, ok, title, restrictDirectSave = false, resolvedSaveFormat }) {
    if (typeof openToken !== 'string') return { accepted: false };
    const pending = pendingOpens.get(openToken);
    if (!pending || pending.wcId !== wcId) return { accepted: false };
    pendingOpens.delete(openToken);
    if (!ok) {
      // Failed validation MUST NOT alter current document path or Recent Files (DL15).
      return { accepted: false };
    }
    for (const [olderToken, entry] of pendingOpens) {
      if (entry.wcId === wcId && entry.order < pending.order) pendingOpens.delete(olderToken);
    }
    const canDirectSave = restrictDirectSave ? false : pending.canDirectSave;
    // M5: If a loose-show manifest was opened from a generic `.json` or `.stageforge.show.json`, preserve `'loose-show'` format on Save.
    let saveFormat = canDirectSave ? pending.saveFormat : null;
    if (canDirectSave && resolvedSaveFormat === 'loose-show' && (pending.kind === 'show-json' || pending.kind === 'loose-json')) {
      saveFormat = 'loose-show';
    }
    const isTemplateSource =
      pending.kind === 'template' ||
      (restrictDirectSave && (pending.kind === 'bundle' || pending.kind === 'sfshow'));
    const docGeneration = `doc-gen-${++docGenSeq}`;
    bumpWindowEpoch(wcId);
    currentDocs.set(wcId, {
      docGeneration,
      filePath: pending.filePath,
      displayName: pending.displayName,
      kind: isTemplateSource ? 'template' : pending.kind,
      canDirectSave,
      saveFormat,
      ...(isTemplateSource ? { protectedSourcePath: path.resolve(pending.filePath) } : {}),
    });
    await recordRecent(pending.filePath, title || pending.displayName);
    return {
      accepted: true,
      docGeneration,
      displayName: pending.displayName,
      canDirectSave,
      saveFormat,
    };
  }

  async function commitSavedPath(wcId, { filePath, title, format, expectedWindowEpoch }) {
    const resolved = path.resolve(filePath);
    const classified = classifyDocumentSuffix(resolved, { allowGenericDialogExt: true });
    // M1 Round 2: Never hijack currentDocs if another show opened/detached or is pending while this save ran.
    const epochMismatch = expectedWindowEpoch !== undefined && getWindowEpoch(wcId) !== expectedWindowEpoch;
    if (epochMismatch || hasPendingOpens(wcId)) {
      if (classified && classified.canDirectSave) {
        await recordRecent(resolved, title || path.basename(resolved));
      }
      return {
        stale: true,
        docGeneration: null,
        displayName: path.basename(resolved),
        canDirectSave: false,
        saveFormat: null,
      };
    }
    if (!classified || !classified.canDirectSave) {
      // M2: Never leave an older file path attached if a save landed on a non-direct-saveable path.
      bumpWindowEpoch(wcId);
      currentDocs.delete(wcId);
      return null;
    }
    const saveFormat = format === 'loose-show' && (classified.kind === 'show-json' || classified.kind === 'loose-json')
      ? 'loose-show'
      : classified.saveFormat;
    const current = getCurrentDocument(wcId);
    const sameBinding = current?.filePath === resolved && current.saveFormat === saveFormat;
    const docGeneration = sameBinding ? current.docGeneration : `doc-gen-${++docGenSeq}`;
    if (!sameBinding) bumpWindowEpoch(wcId);
    const entry = {
      docGeneration,
      filePath: resolved,
      displayName: path.basename(resolved),
      kind: classified.kind,
      canDirectSave: true,
      saveFormat,
    };
    currentDocs.set(wcId, entry);
    await recordRecent(resolved, title || entry.displayName);
    return {
      stale: false,
      docGeneration,
      displayName: entry.displayName,
      canDirectSave: true,
      saveFormat: entry.saveFormat,
    };
  }

  function getCurrentDocument(wcId) {
    return currentDocs.get(wcId) ?? null;
  }

  function getPublicDocumentState(wcId) {
    const doc = currentDocs.get(wcId);
    if (!doc) {
      return { hasFile: false, docGeneration: null, displayName: null, canDirectSave: false, saveFormat: null };
    }
    return {
      hasFile: true,
      docGeneration: doc.docGeneration,
      displayName: doc.displayName,
      canDirectSave: doc.canDirectSave,
      saveFormat: doc.saveFormat,
    };
  }

  function invalidatePendingOpens(wcId) {
    bumpWindowEpoch(wcId);
    for (const [token, entry] of pendingOpens) {
      if (entry.wcId === wcId) pendingOpens.delete(token);
    }
  }

  function clearWindow(wcId) {
    invalidatePendingOpens(wcId);
    currentDocs.delete(wcId);
  }

  function enqueueOpenPath(filePath, origin = 'os', extraOptions = {}) {
    if (typeof filePath !== 'string' || !filePath.trim()) return Promise.resolve(false);
    return new Promise((resolve) => {
      pendingQueue.push({
        filePath: path.resolve(filePath.trim()),
        origin,
        viewerOnly: Boolean(extraOptions.viewerOnly),
        allowGenericDialogExt: extraOptions.allowGenericDialogExt ?? (origin === 'dialog' || origin === 'recent'),
        recentId: extraOptions.recentId,
        openStart: extraOptions.openStart,
        resolve,
      });
    });
  }

  async function drainOpenQueue(handler) {
    if (draining) return;
    draining = true;
    try {
      while (pendingQueue.length > 0) {
        const next = pendingQueue.shift();
        if (!next) continue;
        let result = false;
        try {
          result = Boolean(await handler(next));
        } catch {
          result = false;
        }
        next.resolve(result);
      }
    } finally {
      draining = false;
    }
  }

  function queuedCount() {
    return pendingQueue.length;
  }

  function hasPendingOpens(wcId) {
    for (const entry of pendingOpens.values()) {
      if (entry.wcId === wcId) return true;
    }
    return false;
  }

  return {
    loadRecent,
    listPublicRecent,
    resolveRecentPath,
    clearRecent,
    removeRecentById,
    issueOpenToken,
    ackOpen,
    commitSavedPath,
    getCurrentDocument,
    getPublicDocumentState,
    getWindowEpoch,
    clearWindow,
    invalidatePendingOpens,
    enqueueOpenPath,
    drainOpenQueue,
    queuedCount,
    hasPendingOpens,
  };
}

module.exports = {
  MAX_TEXT_BYTES,
  MAX_BINARY_BYTES,
  MAX_RECENT_FILES,
  OS_OPEN_SUFFIXES,
  hasZipMagic,
  hasJsonObjectMagic,
  classifyDocumentSuffix,
  extractOpenPathFromArgv,
  readValidatedDocumentFile,
  assertNotProtectedTemplatePath,
  writeFileAtomic,
  createDocumentSaveQueue,
  normalizeSaveTargetPath,
  createDocumentSessionManager,
};
