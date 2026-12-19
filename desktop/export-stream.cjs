'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

/**
 * Wave E4b (`EL10`): Bounded positional-write streaming disk writer for Desktop offline video export.
 *
 * Security & durability invariants:
 * - Only `.mp4`, `.webm`, and `.wav` extensions are permitted.
 * - Target paths come exclusively from the native Save dialog (never renderer-supplied paths),
 *   except inside an explicit `STAGEFORGE_TEST_EXPORT_DIR` sandbox during automated Desktop E2E tests
 *   (which still enforces strict realpath containment and rejects traversal/symlinks/disallowed extensions).
 * - Writes go exclusively to an exclusive-create sibling temp file (`<target>.sfpart-<hex>`, mode 0o600),
 *   serialized per handle with bounded chunk size (<= 16 MiB) and bounded file offset+length (<= 16 GiB).
 * - `finalize()` flushes pending writes, calls `fsync`, closes the fd, and atomically renames over the target.
 * - `abort()`, errors, window close (`closed`), session end, and `before-quit` always close open fds and
 *   unlink partial `.sfpart-*` files so no orphaned partial files or leaked descriptors remain.
 */

const ALLOWED_EXTENSIONS = Object.freeze({
  mp4: { ext: '.mp4', label: 'MP4 Video' },
  webm: { ext: '.webm', label: 'WebM Video' },
  wav: { ext: '.wav', label: 'WAV Audio' },
});

const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB per positional write chunk
const MAX_QUEUED_BYTES_PER_STREAM = 64 * 1024 * 1024; // 64 MiB max queued in-flight bytes per stream (`L3`)
const MAX_EXPORT_FILE_BYTES = 16 * 1024 * 1024 * 1024; // 16 GiB safety cap
const EDITOR_FILE_KINDS = Object.freeze({
  png: { suffix: '.png', label: 'PNG image', ext: 'png', title: 'Save still image', maxBytes: 128 * 1024 * 1024 },
  'controller-preset': {
    suffix: '.stageforge-controller.json', label: 'StageForge controller preset', ext: 'json',
    title: 'Save controller preset', maxBytes: 4 * 1024 * 1024,
  },
});
const MAX_ACTIVE_STREAMS_PER_WINDOW = 2; // 1 video + optional 1 WAV sidecar

function sanitizeSuggestedName(raw, ext) {
  const base = String(raw || 'stageforge-export')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\.+$/g, '')
    .trim()
    .slice(0, 120) || 'stageforge-export';
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

function normalizeExtensionSpec(extension) {
  if (typeof extension !== 'string') return null;
  const clean = extension.trim().toLowerCase().replace(/^\./, '');
  return Object.hasOwn(ALLOWED_EXTENSIONS, clean) ? ALLOWED_EXTENSIONS[clean] : null;
}

function ensurePathHasAllowedExtension(filePath, expectedExt) {
  if (typeof filePath !== 'string' || !filePath || filePath.includes('\0')) return null;
  const resolved = path.resolve(filePath);
  const actualExt = path.extname(resolved).toLowerCase();
  if (actualExt !== expectedExt) return null;
  return resolved;
}

function resolveSandboxedTestPath(rawPath, sandboxDir, expectedExt) {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.includes('\0')) {
    throw new Error('Invalid test export path.');
  }
  if (!sandboxDir || typeof sandboxDir !== 'string') {
    throw new Error('Direct export paths are disabled outside test mode.');
  }
  const realSandbox = fs.realpathSync(sandboxDir);
  const candidate = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(realSandbox, rawPath);
  const parentDir = path.dirname(candidate);
  const realParent = fs.realpathSync(parentDir);
  const relParent = path.relative(realSandbox, realParent);
  if (relParent.startsWith('..') || path.isAbsolute(relParent)) {
    throw new Error('Export target escapes allowed test directory.');
  }
  const baseName = path.basename(candidate);
  if (!baseName || baseName === '.' || baseName === '..' || baseName.includes('/') || baseName.includes('\\')) {
    throw new Error('Invalid export file name.');
  }
  const checked = ensurePathHasAllowedExtension(path.join(realParent, baseName), expectedExt);
  if (!checked) {
    throw new Error(`Export target must end with "${expectedExt}".`);
  }
  // Reject replacing an existing symlink at the target path.
  try {
    const lst = fs.lstatSync(checked);
    if (lst.isSymbolicLink() || lst.isDirectory()) {
      throw new Error('Refusing to overwrite symlink or directory.');
    }
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  return checked;
}

async function atomicReplace(tempPath, targetPath) {
  try {
    await fsp.rename(tempPath, targetPath);
    return;
  } catch (err) {
    if (process.platform === 'win32' && err && (err.code === 'EPERM' || err.code === 'EEXIST' || err.code === 'EACCES')) {
      // Move existing target aside first so a failed rename can restore the user's prior file (`L4`).
      const backupPath = path.join(
        path.dirname(targetPath),
        `.${path.basename(targetPath)}.sfprev-${crypto.randomBytes(6).toString('hex')}`,
      );
      let backedUp = false;
      try {
        await fsp.rename(targetPath, backupPath);
        backedUp = true;
      } catch (backupErr) {
        if (!backupErr || backupErr.code !== 'ENOENT') throw err;
      }
      try {
        await fsp.rename(tempPath, targetPath);
      } catch (replaceErr) {
        if (backedUp) {
          await fsp.rename(backupPath, targetPath).catch(() => {});
        }
        throw replaceErr;
      }
      if (backedUp) {
        await fsp.unlink(backupPath).catch(() => {});
      }
      return;
    }
    throw err;
  }
}

async function writeFullBufferAt(fd, chunk, offset) {
  let written = 0;
  while (written < chunk.byteLength) {
    const res = await fd.write(chunk, written, chunk.byteLength - written, offset + written);
    if (!res || res.bytesWritten <= 0) {
      throw new Error('Short write while streaming export to disk.');
    }
    written += res.bytesWritten;
  }
}

function createExportStreamManager({ showSaveDialog, getWindowForWebContents, testSandboxDir } = {}) {
  /** @type {Map<string, any>} */
  const streams = new Map();
  /** @type {Map<number, number>} */
  const pendingOpensByWindow = new Map();
  /** Per-window generation; bumped on navigation, crash and close so in-flight opens cannot resurrect a stream (R3). */
  /** @type {Map<number, number>} */
  const generations = new Map();
  /** Finalize commits (fsync + rename) already in progress; quit must let them finish rather than unlink. */
  /** @type {Set<{ wcId: number, promise: Promise<unknown> }>} */
  const commits = new Set();

  function generationOf(wcId) {
    return generations.get(wcId) || 0;
  }

  function invalidateWindow(wcId) {
    generations.set(wcId, generationOf(wcId) + 1);
  }

  /** Drop a window's generation entry once nothing in flight can still compare against it. */
  function pruneGeneration(wcId) {
    if (!generations.has(wcId) || pendingOpensByWindow.has(wcId)) return;
    for (const entry of streams.values()) if (entry.wcId === wcId) return;
    for (const c of commits) if (c.wcId === wcId) return;
    generations.delete(wcId);
  }

  function countForWindow(wcId) {
    let count = pendingOpensByWindow.get(wcId) || 0;
    for (const entry of streams.values()) {
      if (entry.wcId === wcId && !entry.closed) count++;
    }
    return count;
  }

  async function cleanupEntry(entry, unlinkTemp) {
    if (entry.closed) return;
    entry.closed = true;
    streams.delete(entry.handleId);
    try {
      await entry.queue.catch(() => {});
    } catch {
      // ignore prior write failure during cleanup
    }
    if (entry.fd) {
      const fd = entry.fd;
      entry.fd = null;
      await fd.close().catch(() => {});
    }
    if (unlinkTemp && entry.tempPath) {
      await fsp.unlink(entry.tempPath).catch(() => {});
    }
  }

  async function handleCommand(wcId, command) {
    if (!command || typeof command !== 'object' || Array.isArray(command)) {
      throw new Error('Invalid export stream command.');
    }
    switch (command.type) {
      case 'open': {
        const extSpec = normalizeExtensionSpec(command.extension);
        if (!extSpec) {
          throw new Error('Unsupported export file extension. Allowed: mp4, webm, wav.');
        }
        if (countForWindow(wcId) >= MAX_ACTIVE_STREAMS_PER_WINDOW) {
          throw new Error('Too many concurrent export streams open for this window.');
        }
        // Reserve a slot synchronously before awaiting Save dialog / fs open to prevent concurrent races (`L2`).
        pendingOpensByWindow.set(wcId, (pendingOpensByWindow.get(wcId) || 0) + 1);
        const openGeneration = generationOf(wcId);
        const isStale = () => generationOf(wcId) !== openGeneration;
        try {
          const suggested = sanitizeSuggestedName(command.suggestedName, extSpec.ext);
          let targetPath = null;
          const activeSandbox = typeof testSandboxDir === 'function' ? testSandboxDir() : testSandboxDir;
          if (command.testTargetPath !== undefined) {
            targetPath = resolveSandboxedTestPath(command.testTargetPath, activeSandbox, extSpec.ext);
          } else {
            if (typeof showSaveDialog !== 'function') {
              throw new Error('Save dialog is unavailable.');
            }
            const win = typeof getWindowForWebContents === 'function' ? getWindowForWebContents(wcId) : undefined;
            const dialogRes = await showSaveDialog(win, {
              title: typeof command.title === 'string' && command.title.trim()
                ? command.title.trim().slice(0, 120)
                : `Export ${extSpec.label}`,
              defaultPath: suggested,
              filters: [{ name: extSpec.label, extensions: [extSpec.ext.slice(1)] }],
            });
            if (isStale() || !dialogRes || dialogRes.canceled || !dialogRes.filePath) {
              return { canceled: true };
            }
            const withExt = dialogRes.filePath.toLowerCase().endsWith(extSpec.ext)
              ? dialogRes.filePath
              : `${dialogRes.filePath}${extSpec.ext}`;
            targetPath = ensurePathHasAllowedExtension(withExt, extSpec.ext);
            if (!targetPath) {
              throw new Error('Selected export path has an invalid extension.');
            }
            try {
              const lst = fs.lstatSync(targetPath);
              if (lst.isSymbolicLink() || lst.isDirectory()) {
                throw new Error('Refusing to overwrite symlink or directory.');
              }
            } catch (err) {
              if (!err || err.code !== 'ENOENT') throw err;
            }
          }

          const dir = path.dirname(targetPath);
          const token = crypto.randomBytes(8).toString('hex');
          const tempPath = path.join(dir, `.${path.basename(targetPath)}.sfpart-${token}`);
          const fd = await fsp.open(tempPath, 'wx', 0o600);
          if (isStale()) {
            // The window navigated, crashed or closed while the file was opening: discard the new temp file.
            await fd.close().catch(() => {});
            await fsp.unlink(tempPath).catch(() => {});
            return { canceled: true };
          }
          const handleId = crypto.randomUUID();
          streams.set(handleId, {
            handleId,
            wcId,
            fd,
            targetPath,
            tempPath,
            bytesWritten: 0,
            maxEndOffset: 0,
            pendingBytes: 0,
            closed: false,
            writeError: null,
            queue: Promise.resolve(),
          });
          return {
            canceled: false,
            handleId,
            displayName: path.basename(targetPath),
          };
        } finally {
          const prev = (pendingOpensByWindow.get(wcId) || 1) - 1;
          if (prev <= 0) pendingOpensByWindow.delete(wcId);
          else pendingOpensByWindow.set(wcId, prev);
          if (prev <= 0) pruneGeneration(wcId);
        }
      }

      case 'writeAt': {
        const entry = typeof command.handleId === 'string' ? streams.get(command.handleId) : undefined;
        if (!entry || entry.wcId !== wcId || entry.closed) {
          throw new Error('Unknown or closed export stream handle.');
        }
        if (entry.writeError) {
          throw entry.writeError;
        }
        const offset = command.offset;
        if (!Number.isSafeInteger(offset) || offset < 0) {
          throw new Error('Export write offset must be a non-negative safe integer.');
        }
        const chunk = command.chunk;
        if (!(chunk instanceof Uint8Array) || chunk.byteLength === 0) {
          throw new Error('Export write chunk must be a non-empty Uint8Array.');
        }
        if (chunk.byteLength > MAX_CHUNK_BYTES) {
          throw new Error(`Export write chunk exceeds ${MAX_CHUNK_BYTES} byte limit.`);
        }
        const endOffset = offset + chunk.byteLength;
        if (!Number.isSafeInteger(endOffset) || endOffset > MAX_EXPORT_FILE_BYTES) {
          throw new Error('Export file exceeds maximum allowed size ceiling.');
        }
        if (entry.pendingBytes + chunk.byteLength > MAX_QUEUED_BYTES_PER_STREAM) {
          throw new Error('Export stream write queue is full; wait for pending writes to flush.');
        }
        // Single isolated copy before queueing so caller buffer reuse cannot corrupt pending disk writes (`L3`).
        const cloned = Buffer.from(chunk);
        entry.pendingBytes += cloned.byteLength;

        const task = entry.queue
          .then(async () => {
            if (entry.writeError) throw entry.writeError;
            if (entry.closed || !entry.fd) {
              throw new Error('Export stream closed before write completed.');
            }
            await writeFullBufferAt(entry.fd, cloned, offset);
            entry.bytesWritten += cloned.byteLength;
            if (endOffset > entry.maxEndOffset) entry.maxEndOffset = endOffset;
            return { ok: true, bytesWritten: cloned.byteLength };
          })
          .finally(() => {
            entry.pendingBytes = Math.max(0, entry.pendingBytes - cloned.byteLength);
          });
        // Keep queue alive for cleanup while latching the first write error so finalize can never commit partial data.
        entry.queue = task.catch((err) => {
          if (!entry.writeError) entry.writeError = err instanceof Error ? err : new Error(String(err));
        });
        return await task;
      }

      case 'finalize': {
        const entry = typeof command.handleId === 'string' ? streams.get(command.handleId) : undefined;
        if (!entry || entry.wcId !== wcId || entry.closed) {
          throw new Error('Unknown or closed export stream handle.');
        }
        entry.closed = true;
        streams.delete(entry.handleId);
        let settleCommit;
        const commit = { wcId, promise: new Promise((resolve) => { settleCommit = resolve; }) };
        commits.add(commit);
        try {
          await entry.queue;
          if (entry.writeError) throw entry.writeError;
          if (!entry.fd) throw new Error('Export file descriptor was already closed.');
          await entry.fd.sync();
          const fd = entry.fd;
          entry.fd = null;
          await fd.close();
          await atomicReplace(entry.tempPath, entry.targetPath);
          return {
            ok: true,
            displayName: path.basename(entry.targetPath),
            totalBytes: entry.maxEndOffset,
          };
        } catch (err) {
          if (entry.fd) {
            const fd = entry.fd;
            entry.fd = null;
            await fd.close().catch(() => {});
          }
          await fsp.unlink(entry.tempPath).catch(() => {});
          throw err;
        } finally {
          commits.delete(commit);
          settleCommit();
        }
      }

      case 'abort': {
        const entry = typeof command.handleId === 'string' ? streams.get(command.handleId) : undefined;
        if (!entry || entry.wcId !== wcId) {
          return { ok: true };
        }
        await cleanupEntry(entry, true);
        return { ok: true };
      }

      default:
        throw new Error('Unsupported export stream command.');
    }
  }

  /**
   * Narrow one-shot save for small editor blobs (still PNG, controller preset JSON).
   * The path always comes from the native Save dialog; bytes are written to an exclusive temp file and renamed.
   */
  async function saveEditorFile(wcId, command) {
    if (!command || typeof command !== 'object' || Array.isArray(command)) throw new Error('Invalid editor save command.');
    const spec = typeof command.kind === 'string' && Object.hasOwn(EDITOR_FILE_KINDS, command.kind)
      ? EDITOR_FILE_KINDS[command.kind] : null;
    if (!spec) throw new Error('Unsupported editor save kind.');
    const bytes = command.bytes;
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new Error('Editor save bytes must be a non-empty Uint8Array.');
    if (bytes.byteLength > spec.maxBytes) throw new Error(`Editor save exceeds ${spec.maxBytes} byte limit.`);
    if (typeof showSaveDialog !== 'function') throw new Error('Save dialog is unavailable.');
    if (countForWindow(wcId) >= MAX_ACTIVE_STREAMS_PER_WINDOW) throw new Error('Too many concurrent saves open for this window.');
    const raw = String(command.suggestedName || '');
    const suggested = sanitizeSuggestedName(
      raw.toLowerCase().endsWith(spec.suffix) ? raw.slice(0, raw.length - spec.suffix.length) : raw.replace(/\.[^.]*$/, ''),
      spec.suffix,
    );
    const copy = Buffer.from(bytes);
    pendingOpensByWindow.set(wcId, (pendingOpensByWindow.get(wcId) || 0) + 1);
    const gen = generationOf(wcId);
    try {
      const win = typeof getWindowForWebContents === 'function' ? getWindowForWebContents(wcId) : undefined;
      const res = await showSaveDialog(win, {
        title: spec.title,
        defaultPath: suggested,
        filters: [{ name: spec.label, extensions: [spec.ext] }],
      });
      if (generationOf(wcId) !== gen || !res || res.canceled || !res.filePath) return { canceled: true };
      const withExt = res.filePath.toLowerCase().endsWith(spec.suffix) ? res.filePath : `${res.filePath}${spec.suffix}`;
      const target = ensurePathHasAllowedExtension(withExt, `.${spec.ext}`);
      if (!target || !target.toLowerCase().endsWith(spec.suffix)) throw new Error('Selected path has an invalid extension.');
      try {
        const lst = fs.lstatSync(target);
        if (lst.isSymbolicLink() || lst.isDirectory()) throw new Error('Refusing to overwrite symlink or directory.');
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
      const tempPath = path.join(path.dirname(target), `.${path.basename(target)}.sfpart-${crypto.randomBytes(8).toString('hex')}`);
      const fd = await fsp.open(tempPath, 'wx', 0o600);
      try {
        await writeFullBufferAt(fd, copy, 0);
        await fd.sync();
        await fd.close();
        await atomicReplace(tempPath, target);
      } catch (err) {
        await fd.close().catch(() => {});
        await fsp.unlink(tempPath).catch(() => {});
        throw err;
      }
      return { canceled: false, displayName: path.basename(target), totalBytes: copy.byteLength };
    } finally {
      const left = (pendingOpensByWindow.get(wcId) || 1) - 1;
      if (left <= 0) pendingOpensByWindow.delete(wcId);
      else pendingOpensByWindow.set(wcId, left);
      if (left <= 0) pruneGeneration(wcId);
    }
  }

  async function abortWindow(wcId) {
    invalidateWindow(wcId);
    const targets = [];
    for (const entry of streams.values()) {
      if (entry.wcId === wcId) targets.push(entry);
    }
    await Promise.all(targets.map((entry) => cleanupEntry(entry, true)));
    // A commit already past the point of no return finishes on its own; wait for it so quit cannot cut it short.
    await Promise.all([...commits].filter((c) => c.wcId === wcId).map((c) => c.promise));
    pruneGeneration(wcId);
  }

  async function abortAll() {
    for (const wcId of new Set([...generations.keys(), ...pendingOpensByWindow.keys(), ...[...streams.values()].map((e) => e.wcId)])) {
      invalidateWindow(wcId);
    }
    const targets = [...streams.values()];
    await Promise.all(targets.map((entry) => cleanupEntry(entry, true)));
    await Promise.all([...commits].map((c) => c.promise));
    for (const wcId of [...generations.keys()]) pruneGeneration(wcId);
  }

  function activeCount() {
    let pending = 0;
    for (const n of pendingOpensByWindow.values()) pending += n;
    return streams.size + pending + commits.size;
  }

  return {
    handleCommand,
    saveEditorFile,
    invalidateWindow,
    abortWindow,
    abortAll,
    activeCount,
    /** Windows with a retained generation entry (diagnostics/tests; must not grow without bound). */
    trackedGenerationCount: () => generations.size,
  };
}

module.exports = {
  ALLOWED_EXTENSIONS,
  MAX_CHUNK_BYTES,
  MAX_QUEUED_BYTES_PER_STREAM,
  MAX_EXPORT_FILE_BYTES,
  MAX_ACTIVE_STREAMS_PER_WINDOW,
  EDITOR_FILE_KINDS,
  createExportStreamManager,
};
