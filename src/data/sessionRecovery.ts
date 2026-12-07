import {
  CROWD_CAST_STORAGE_KEY,
  loadCrowdCastMode,
  saveCrowdCastMode,
  type CrowdCastMode,
} from './crowdPlacement';

export { CROWD_CAST_STORAGE_KEY, loadCrowdCastMode, saveCrowdCastMode };
export type { CrowdCastMode };

export const SESSION_RECOVERY_FORMAT = 'stageforge.session.v1' as const;
export const SESSION_RECOVERY_DB_NAME = 'stageforge-session-recovery-v1';
export const SESSION_RECOVERY_STORE_NAME = 'snapshots';
export const MAX_SESSION_SNAPSHOT_BYTES = 4 * 1024 * 1024; // 4 MiB UTF-8 cap
const SESSION_LOCK_NAME = 'stageforge-session-recovery-v1';

export interface SessionRecoveryMediaMeta {
  readonly kind: 'file' | 'image' | 'video';
  readonly name: string;
  readonly byteLength?: number;
}

export interface SessionRecoveryEnvelope {
  readonly format: typeof SESSION_RECOVERY_FORMAT;
  readonly documentId: string;
  readonly ownerTabId?: string;
  readonly revision: number;
  readonly savedAt: number;
  readonly contentHash: string;
  readonly rigName: string;
  readonly cueCount: number;
  readonly showJson: string;
  readonly mediaMeta: readonly SessionRecoveryMediaMeta[];
}

export interface SessionSaveInput {
  readonly documentId: string;
  readonly ownerTabId?: string;
  readonly ownedDocumentIds?: ReadonlySet<string>;
  readonly expectedRevision: number;
  readonly nextRevision: number;
  readonly rigName: string;
  readonly cueCount: number;
  readonly showJson: string;
  readonly mediaMeta?: readonly SessionRecoveryMediaMeta[];
  readonly savedAt?: number;
  readonly forceOverwrite?: boolean;
}

export type SessionSaveResult =
  | { readonly ok: true; readonly envelope: SessionRecoveryEnvelope }
  | { readonly ok: false; readonly reason: 'too-large'; readonly byteLength: number; readonly message: string }
  | { readonly ok: false; readonly reason: 'conflict'; readonly remote: SessionRecoveryEnvelope; readonly message: string }
  | { readonly ok: false; readonly reason: 'incompatible'; readonly remoteFormat: string; readonly message: string }
  | { readonly ok: false; readonly reason: 'unavailable' | 'write-failed'; readonly message: string };

export interface SessionLoadResult {
  readonly current: SessionRecoveryEnvelope | null;
  readonly previous: SessionRecoveryEnvelope | null;
  readonly warning?: string;
}

export type SessionTransactDecision =
  | { readonly action: 'write'; readonly current: SessionRecoveryEnvelope; readonly previous: SessionRecoveryEnvelope | null; readonly result: SessionSaveResult }
  | { readonly action: 'abort'; readonly result: SessionSaveResult };

export interface SessionStorageBackend {
  readPair(): Promise<{ current: unknown; previous: unknown }>;
  /**
   * Atomically read `(current, previous)`, run `evaluate` synchronously inside the same
   * readwrite transaction (eliminating cross-tab TOCTOU races), and commit writes if approved.
   */
  transactSave(
    evaluate: (existing: { current: unknown; previous: unknown }) => SessionTransactDecision,
  ): Promise<SessionSaveResult>;
  clearAll(): Promise<void>;
}

export function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).byteLength;
  return text.length * 2;
}

/** Deterministic 64-bit-ish hex digest (two independent 32-bit FNV-1a lanes) for content comparison. */
export function computeSessionContentHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + ((i & 255) << 1)), 0x85ebca6b);
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0')) + ((h2 >>> 0).toString(16).padStart(8, '0'));
}

export function detectIncompatibleSessionFormat(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const fmt = (raw as Record<string, unknown>).format;
  if (typeof fmt === 'string' && fmt.length > 0 && fmt !== SESSION_RECOVERY_FORMAT) {
    return fmt;
  }
  return null;
}

export function parseSessionRecoveryEnvelope(raw: unknown): {
  envelope: SessionRecoveryEnvelope | null;
  warning?: string;
} {
  if (raw === null || raw === undefined) return { envelope: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { envelope: null, warning: 'Ignored corrupt local session checkpoint.' };
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.format === 'string' && rec.format !== SESSION_RECOVERY_FORMAT) {
    return { envelope: null, warning: `Ignored incompatible session format (${rec.format}).` };
  }
  if (
    rec.format !== SESSION_RECOVERY_FORMAT
    || typeof rec.documentId !== 'string' || !rec.documentId
    || (rec.ownerTabId !== undefined && (typeof rec.ownerTabId !== 'string' || !rec.ownerTabId))
    || typeof rec.revision !== 'number' || !Number.isSafeInteger(rec.revision) || rec.revision < 0
    || typeof rec.savedAt !== 'number' || !Number.isFinite(rec.savedAt)
    || typeof rec.contentHash !== 'string' || !rec.contentHash
    || typeof rec.rigName !== 'string'
    || typeof rec.cueCount !== 'number' || !Number.isSafeInteger(rec.cueCount) || rec.cueCount < 0
    || typeof rec.showJson !== 'string' || rec.showJson.length === 0
    || utf8ByteLength(rec.showJson) > MAX_SESSION_SNAPSHOT_BYTES
  ) {
    return { envelope: null, warning: 'Ignored corrupt local session checkpoint.' };
  }
  if (computeSessionContentHash(rec.showJson) !== rec.contentHash) {
    return { envelope: null, warning: 'Ignored local session checkpoint with mismatched digest.' };
  }
  const rawMeta = Array.isArray(rec.mediaMeta) ? rec.mediaMeta : [];
  const mediaMeta: SessionRecoveryMediaMeta[] = [];
  for (const item of rawMeta) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    if ((m.kind === 'file' || m.kind === 'image' || m.kind === 'video') && typeof m.name === 'string' && m.name) {
      mediaMeta.push({
        kind: m.kind,
        name: m.name,
        ...(typeof m.byteLength === 'number' && Number.isFinite(m.byteLength) && m.byteLength >= 0
          ? { byteLength: m.byteLength }
          : {}),
      });
    }
  }
  return {
    envelope: {
      format: SESSION_RECOVERY_FORMAT,
      documentId: rec.documentId,
      ...(typeof rec.ownerTabId === 'string' ? { ownerTabId: rec.ownerTabId } : {}),
      revision: rec.revision,
      savedAt: rec.savedAt,
      contentHash: rec.contentHash,
      rigName: rec.rigName,
      cueCount: rec.cueCount,
      showJson: rec.showJson,
      mediaMeta,
    },
  };
}

function withOptionalWebLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: { request: <R>(name: string, cb: () => Promise<R>) => Promise<R> } }).locks : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(SESSION_LOCK_NAME, fn);
  }
  return fn();
}

function createIndexedDbBackend(): SessionStorageBackend | null {
  if (typeof indexedDB === 'undefined') return null;
  let dbPromise: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const req = indexedDB.open(SESSION_RECOVERY_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(SESSION_RECOVERY_STORE_NAME)) {
            db.createObjectStore(SESSION_RECOVERY_STORE_NAME);
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          dbPromise = null;
          reject(req.error ?? new Error('Failed to open session recovery database.'));
        };
        req.onblocked = () => {
          dbPromise = null;
          reject(new Error('Session recovery database upgrade blocked.'));
        };
      } catch (err) {
        dbPromise = null;
        reject(err);
      }
    });
    return dbPromise;
  };

  return {
    async readPair() {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(SESSION_RECOVERY_STORE_NAME, 'readonly');
        const store = tx.objectStore(SESSION_RECOVERY_STORE_NAME);
        const curReq = store.get('current');
        const prevReq = store.get('previous');
        tx.oncomplete = () => resolve({ current: curReq.result ?? null, previous: prevReq.result ?? null });
        tx.onerror = () => reject(tx.error ?? new Error('Failed to read session recovery store.'));
        tx.onabort = () => reject(tx.error ?? new Error('Session recovery read aborted.'));
      });
    },
    async transactSave(evaluate) {
      return await withOptionalWebLock(async () => {
        const db = await openDb();
        return await new Promise<SessionSaveResult>((resolve, reject) => {
          const tx = db.transaction(SESSION_RECOVERY_STORE_NAME, 'readwrite');
          const store = tx.objectStore(SESSION_RECOVERY_STORE_NAME);
          let curReady = false;
          let prevReady = false;
          let curVal: unknown = null;
          let prevVal: unknown = null;
          let decision: SessionTransactDecision | null = null;

          const maybeCommit = () => {
            if (!curReady || !prevReady) return;
            decision = evaluate({ current: curVal, previous: prevVal });
            if (decision.action === 'write') {
              store.put(decision.current, 'current');
              if (decision.previous) store.put(decision.previous, 'previous');
              else store.delete('previous');
            }
          };

          const curReq = store.get('current');
          curReq.onsuccess = () => {
            curVal = curReq.result ?? null;
            curReady = true;
            maybeCommit();
          };
          const prevReq = store.get('previous');
          prevReq.onsuccess = () => {
            prevVal = prevReq.result ?? null;
            prevReady = true;
            maybeCommit();
          };

          tx.oncomplete = () => {
            resolve(
              decision?.result ?? {
                ok: false,
                reason: 'write-failed',
                message: 'Could not complete local session checkpoint transaction.',
              },
            );
          };
          tx.onerror = () => reject(tx.error ?? new Error('Failed to write session recovery snapshot.'));
          tx.onabort = () => reject(tx.error ?? new Error('Session recovery transaction aborted.'));
        });
      });
    },
    async clearAll() {
      await withOptionalWebLock(async () => {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(SESSION_RECOVERY_STORE_NAME, 'readwrite');
          tx.objectStore(SESSION_RECOVERY_STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Failed to clear session recovery store.'));
          tx.onabort = () => reject(tx.error ?? new Error('Session recovery clear aborted.'));
        });
      });
    },
  };
}

export function createMemorySessionBackend(): SessionStorageBackend & {
  snapshot(): { current: unknown; previous: unknown };
  injectRaw(current: unknown, previous?: unknown): void;
  setFailWrites(fail: boolean): void;
} {
  let current: unknown = null;
  let previous: unknown = null;
  let failWrites = false;
  return {
    async readPair() {
      return { current: structuredClone(current), previous: structuredClone(previous) };
    },
    async transactSave(evaluate) {
      const decision = evaluate({
        current: structuredClone(current),
        previous: structuredClone(previous),
      });
      if (decision.action === 'abort') return decision.result;
      if (failWrites) throw new Error('Simulated storage write failure');
      current = structuredClone(decision.current);
      previous = decision.previous ? structuredClone(decision.previous) : null;
      return decision.result;
    },
    async clearAll() {
      current = null;
      previous = null;
    },
    snapshot() {
      return { current: structuredClone(current), previous: structuredClone(previous) };
    },
    injectRaw(cur, prev = null) {
      current = cur;
      previous = prev;
    },
    setFailWrites(fail: boolean) {
      failWrites = fail;
    },
  };
}

export interface SessionRecoveryStore {
  load(): Promise<SessionLoadResult>;
  save(input: SessionSaveInput): Promise<SessionSaveResult>;
  clear(): Promise<void>;
}

/**
 * Transactional, serialized session recovery store (`stageforge.session.v1`):
 * - Reads, checks conflicts/format compatibility, and commits `current` + `previous`
 *   in ONE atomic `readwrite` transaction (plus Web Lock when available).
 * - Enforces <= 4 MiB UTF-8 cap without corrupting the previous valid checkpoint.
 * - Tracks per-tab ownership (`ownerTabId` / `ownedDocumentIds`) so same-tab document switches
 *   never trigger false conflicts while genuine cross-tab conflicts and newer formats are protected.
 */
export function createSessionRecoveryStore(backendOverride?: SessionStorageBackend | null): SessionRecoveryStore {
  let queue: Promise<unknown> = Promise.resolve();
  const resolveBackend = () => (backendOverride !== undefined ? backendOverride : createIndexedDbBackend());

  const runSerialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => {});
    return next;
  };

  return {
    load() {
      return runSerialized(async (): Promise<SessionLoadResult> => {
        const backend = resolveBackend();
        if (!backend) return { current: null, previous: null };
        try {
          const raw = await backend.readPair();
          const curParsed = parseSessionRecoveryEnvelope(raw.current);
          const prevParsed = parseSessionRecoveryEnvelope(raw.previous);
          const warning = curParsed.warning ?? prevParsed.warning;
          // If current is corrupt but previous is valid, surface previous cleanly so work isn't lost.
          if (!curParsed.envelope && prevParsed.envelope) {
            return { current: prevParsed.envelope, previous: null, warning };
          }
          return {
            current: curParsed.envelope,
            previous: prevParsed.envelope,
            ...(warning ? { warning } : {}),
          };
        } catch {
          return { current: null, previous: null, warning: 'Could not read local session recovery storage.' };
        }
      });
    },

    save(input) {
      return runSerialized(async (): Promise<SessionSaveResult> => {
        const bytes = utf8ByteLength(input.showJson);
        if (bytes > MAX_SESSION_SNAPSHOT_BYTES) {
          return {
            ok: false,
            reason: 'too-large',
            byteLength: bytes,
            message: `Session checkpoint skipped (${(bytes / (1024 * 1024)).toFixed(1)} MiB exceeds 4 MiB local limit). Save to disk to preserve your show.`,
          };
        }
        const backend = resolveBackend();
        if (!backend) {
          return { ok: false, reason: 'unavailable', message: 'Local session recovery is unavailable in this browser.' };
        }
        const nextEnvelope: SessionRecoveryEnvelope = {
          format: SESSION_RECOVERY_FORMAT,
          documentId: input.documentId,
          ...(input.ownerTabId ? { ownerTabId: input.ownerTabId } : {}),
          revision: input.nextRevision,
          savedAt: input.savedAt ?? Date.now(),
          contentHash: computeSessionContentHash(input.showJson),
          rigName: input.rigName,
          cueCount: input.cueCount,
          showJson: input.showJson,
          mediaMeta: input.mediaMeta ? [...input.mediaMeta] : [],
        };
        try {
          return await backend.transactSave((existing): SessionTransactDecision => {
            if (!input.forceOverwrite) {
              const foreignFormat = detectIncompatibleSessionFormat(existing.current);
              if (foreignFormat) {
                return {
                  action: 'abort',
                  result: {
                    ok: false,
                    reason: 'incompatible',
                    remoteFormat: foreignFormat,
                    message: `Local session recovery contains a newer/incompatible format (${foreignFormat}). Save to disk or overwrite checkpoint.`,
                  },
                };
              }
            }
            const remoteCurrent = parseSessionRecoveryEnvelope(existing.current).envelope;
            if (!input.forceOverwrite && remoteCurrent) {
              const ownedByThisTab = Boolean(
                (input.ownerTabId && remoteCurrent.ownerTabId && remoteCurrent.ownerTabId === input.ownerTabId)
                || input.ownedDocumentIds?.has(remoteCurrent.documentId),
              );
              const differentDoc = remoteCurrent.documentId !== input.documentId;
              const newerRev = remoteCurrent.documentId === input.documentId && remoteCurrent.revision > input.expectedRevision;
              if ((!ownedByThisTab && differentDoc) || newerRev) {
                return {
                  action: 'abort',
                  result: {
                    ok: false,
                    reason: 'conflict',
                    remote: remoteCurrent,
                    message: 'Another StageForge tab updated local session recovery. Save to file or overwrite checkpoint.',
                  },
                };
              }
            }
            const nextPrevious = remoteCurrent ?? parseSessionRecoveryEnvelope(existing.previous).envelope;
            return {
              action: 'write',
              current: nextEnvelope,
              previous: nextPrevious,
              result: { ok: true, envelope: nextEnvelope },
            };
          });
        } catch {
          return {
            ok: false,
            reason: 'write-failed',
            message: 'Could not write local session checkpoint. Your previous checkpoint is preserved — save to file to be safe.',
          };
        }
      });
    },

    clear() {
      return runSerialized(async () => {
        const backend = resolveBackend();
        if (!backend) return;
        try {
          await backend.clearAll();
        } catch {
          // Best-effort clear.
        }
      });
    },
  };
}

export const defaultSessionRecoveryStore = createSessionRecoveryStore();
