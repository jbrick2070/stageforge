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
            if (!dialogRes || dialogRes.canceled || !dialogRes.filePath) {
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

  async function abortWindow(wcId) {
    const targets = [];
    for (const entry of streams.values()) {
      if (entry.wcId === wcId) targets.push(entry);
    }
    await Promise.all(targets.map((entry) => cleanupEntry(entry, true)));
  }

  async function abortAll() {
    const targets = [...streams.values()];
    await Promise.all(targets.map((entry) => cleanupEntry(entry, true)));
  }

  function activeCount() {
    return streams.size;
  }

  return {
    handleCommand,
    abortWindow,
    abortAll,
    activeCount,
  };
}

module.exports = {
  ALLOWED_EXTENSIONS,
  MAX_CHUNK_BYTES,
  MAX_QUEUED_BYTES_PER_STREAM,
  MAX_EXPORT_FILE_BYTES,
  MAX_ACTIVE_STREAMS_PER_WINDOW,
  createExportStreamManager,
};
