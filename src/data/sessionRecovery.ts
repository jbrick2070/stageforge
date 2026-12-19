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
export const RECOVERY_TAB_LOCK_PREFIX = 'stageforge-tab:';
const SESSION_LOCK_NAME = 'stageforge-session-recovery-v1';

interface WebLocksLike {
  request<R>(name: string, cb: () => Promise<R>): Promise<R>;
  query?(): Promise<{ held?: readonly { name?: string }[] }>;
}

function getWebLocks(): WebLocksLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { locks?: WebLocksLike }).locks;
}

const inProcessTabLeases = new Map<string, number>();

/**
 * Hold a lifetime lease for `tabId` across same-origin tabs (via Web Locks when available,
 * plus an in-process map for Node unit tests). When a tab closes, reloads, or crashes, the
 * browser releases its Web Lock automatically so surviving tabs can distinguish live vs dead owners.
 */
export function acquireRecoveryTabLease(tabId: string): () => void {
  if (!tabId) return () => {};
  inProcessTabLeases.set(tabId, (inProcessTabLeases.get(tabId) ?? 0) + 1);
  let released = false;
  let releaseWebLock: (() => void) | null = null;
  const locks = getWebLocks();
  if (locks && typeof locks.request === 'function') {
    void locks
      .request(`${RECOVERY_TAB_LOCK_PREFIX}${tabId}`, () => new Promise<void>((resolve) => {
        if (released) {
          resolve();
          return;
        }
        releaseWebLock = resolve;
      }))
      .catch(() => {});
  }
  return () => {
    if (released) return;
    released = true;
    const count = (inProcessTabLeases.get(tabId) ?? 1) - 1;
    if (count <= 0) inProcessTabLeases.delete(tabId);
    else inProcessTabLeases.set(tabId, count);
    releaseWebLock?.();
    releaseWebLock = null;
  };
}

/**
 * Snapshot currently live recovery tab IDs. Returns `null` only when neither Web Locks `query()`
 * nor any in-process tab lease is active (legacy single-store unit tests).
 */
export async function readLiveRecoveryTabIds(): Promise<ReadonlySet<string> | null> {
  const locks = getWebLocks();
  const hasWebQuery = Boolean(locks && typeof locks.query === 'function');
  if (!hasWebQuery && inProcessTabLeases.size === 0) return null;
  const live = new Set<string>(inProcessTabLeases.keys());
  if (hasWebQuery && locks?.query) {
    try {
      const state = await locks.query();
      for (const item of state.held ?? []) {
        if (typeof item.name === 'string' && item.name.startsWith(RECOVERY_TAB_LOCK_PREFIX)) {
          const id = item.name.slice(RECOVERY_TAB_LOCK_PREFIX.length);
          if (id) live.add(id);
        }
      }
    } catch {
      if (inProcessTabLeases.size === 0) return null;
    }
  }
  return live;
}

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

export interface SessionAdoptedIdentity {
  readonly ownerTabId?: string;
  readonly documentId: string;
  readonly revision: number;
  readonly contentHash: string;
}

export interface SessionOwnershipMatch {
  readonly ownerTabId: string;
  readonly documentId: string;
  readonly maxRevision: number;
  readonly adopted?: SessionAdoptedIdentity | null;
}

export interface SessionClearPresentedInput {
  readonly requesterTabId?: string;
  readonly envelope: SessionAdoptedIdentity;
}

export interface SessionClearResult {
  readonly cleared: boolean;
  readonly liveOwner?: boolean;
}

export interface SessionSaveInput {
  readonly documentId: string;
  readonly ownerTabId?: string;
  readonly ownedDocumentIds?: ReadonlySet<string>;
  readonly adopted?: SessionAdoptedIdentity | null;
  readonly expectedRevision: number;
  readonly nextRevision: number;
  readonly rigName: string;
  readonly cueCount: number;
  readonly showJson: string;
  readonly mediaMeta?: readonly SessionRecoveryMediaMeta[];
  readonly savedAt?: number;
  readonly forceOverwrite?: boolean;
  /**
   * The user moved on to a different document while an unclaimed recovery from a closed tab stayed on offer.
   * Checkpoint the new document into `current` and keep that offer in `previous` instead of reporting a conflict.
   */
  readonly retainForeignOffer?: boolean;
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

export type SessionSlotMutation = SessionRecoveryEnvelope | 'keep' | null;

export type SessionTransactDecision =
  | { readonly action: 'write'; readonly current: SessionSlotMutation; readonly previous: SessionSlotMutation; readonly result: SessionSaveResult }
  | { readonly action: 'abort'; readonly result: SessionSaveResult };

export interface SessionStorageBackend {
  readPair(): Promise<{ current: unknown; previous: unknown }>;
  /**
   * Atomically read `(current, previous)`, run `evaluate` synchronously inside the same
   * readwrite transaction (eliminating cross-tab TOCTOU races), and commit writes if approved.
   */
  transactSave(
    evaluate: (existing: { current: unknown; previous: unknown }, liveTabs: ReadonlySet<string> | null) => SessionTransactDecision,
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
  const locks = getWebLocks();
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
        const [db, liveTabs] = await Promise.all([openDb(), readLiveRecoveryTabIds()]);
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
            decision = evaluate({ current: curVal, previous: prevVal }, liveTabs);
            if (decision.action === 'write') {
              if (decision.current !== 'keep') {
                if (decision.current) store.put(decision.current, 'current');
                else store.delete('current');
              }
              if (decision.previous !== 'keep') {
                if (decision.previous) store.put(decision.previous, 'previous');
                else store.delete('previous');
              }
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
      const liveTabs = await readLiveRecoveryTabIds();
      const decision = evaluate(
        {
          current: structuredClone(current),
          previous: structuredClone(previous),
        },
        liveTabs,
      );
      if (decision.action === 'abort') return decision.result;
      if (failWrites) throw new Error('Simulated storage write failure');
      if (decision.current !== 'keep') {
        current = decision.current ? structuredClone(decision.current) : null;
      }
      if (decision.previous !== 'keep') {
        previous = decision.previous ? structuredClone(decision.previous) : null;
      }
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
  clearOwned(match: SessionOwnershipMatch): Promise<SessionClearResult>;
  clearPresented(input: SessionClearPresentedInput): Promise<SessionClearResult>;
  clear(): Promise<void>;
}

const DUMMY_ABORT_RESULT: SessionSaveResult = {
  ok: false,
  reason: 'unavailable',
  message: 'No matching session checkpoint to clear.',
};

function matchesAdoptedExact(env: SessionRecoveryEnvelope, adopted: SessionAdoptedIdentity): boolean {
  return (
    env.ownerTabId === adopted.ownerTabId
    && env.documentId === adopted.documentId
    && env.revision === adopted.revision
    && env.contentHash === adopted.contentHash
  );
}

function matchesDeadLineage(env: SessionRecoveryEnvelope, target: SessionAdoptedIdentity): boolean {
  return (
    env.ownerTabId === target.ownerTabId
    && env.documentId === target.documentId
    && env.revision <= target.revision
  );
}

function planSlotRemoval(
  existing: { current: unknown; previous: unknown },
  cur: SessionRecoveryEnvelope | null,
  prev: SessionRecoveryEnvelope | null,
  curMatched: boolean,
  prevMatched: boolean,
): { changed: false } | { changed: true; current: SessionSlotMutation; previous: SessionSlotMutation } {
  if (!curMatched && !prevMatched) return { changed: false };
  if (curMatched && prevMatched) {
    return { changed: true, current: null, previous: null };
  }
  if (curMatched) {
    // `prev` did not match: promote surviving valid `prev` into `current` (or preserve raw if corrupt/unknown).
    if (prev) return { changed: true, current: prev, previous: null };
    if (existing.previous !== null && detectIncompatibleSessionFormat(existing.previous)) {
      return { changed: true, current: null, previous: 'keep' };
    }
    return { changed: true, current: null, previous: null };
  }
  // Only `previous` matched: leave `current` completely untouched.
  return { changed: true, current: 'keep', previous: null };
}

/**
 * Transactional, serialized session recovery store (`stageforge.session.v1`):
 * - Reads, checks conflicts/format compatibility, and commits `current` + `previous`
 *   in ONE atomic `readwrite` transaction (plus Web Lock when available).
 * - Enforces <= 4 MiB UTF-8 cap without corrupting the previous valid checkpoint.
 * - Tracks per-tab ownership (`ownerTabId` / `ownedDocumentIds` / `adopted`) and live tab leases
 *   so two open tabs cannot delete or overwrite each other's `current` or `previous` recovery slots.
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
          return await backend.transactSave((existing, liveTabs): SessionTransactDecision => {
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
            const existingPrev = parseSessionRecoveryEnvelope(existing.previous).envelope;
            if (!input.forceOverwrite && remoteCurrent) {
              const foreignOwner = Boolean(
                input.ownerTabId && remoteCurrent.ownerTabId && remoteCurrent.ownerTabId !== input.ownerTabId,
              );
              const foreignLiveCurrent = Boolean(
                foreignOwner && remoteCurrent.ownerTabId && liveTabs?.has(remoteCurrent.ownerTabId),
              );
              const sameOwnerTab = Boolean(
                input.ownerTabId && remoteCurrent.ownerTabId && remoteCurrent.ownerTabId === input.ownerTabId,
              );
              const adoptedDeadMatch = Boolean(
                !foreignLiveCurrent
                && input.adopted
                && matchesAdoptedExact(remoteCurrent, input.adopted),
              );
              const ownedDocMatch = Boolean(
                !foreignOwner && input.ownedDocumentIds?.has(remoteCurrent.documentId),
              );
              const ownedByThisTab = sameOwnerTab || adoptedDeadMatch || ownedDocMatch;
              const differentDoc = remoteCurrent.documentId !== input.documentId;
              const newerRev = remoteCurrent.documentId === input.documentId && remoteCurrent.revision > input.expectedRevision;
              // If another open tab owns `current`, or a foreign tab owns `current` without adoption, block overwrite.
              const unownedForeignSameDoc = Boolean(foreignOwner && !adoptedDeadMatch);
              const retainsOffer = Boolean(input.retainForeignOffer && !foreignLiveCurrent && !ownedByThisTab && differentDoc);
              if (!retainsOffer && (foreignLiveCurrent || unownedForeignSameDoc || (!ownedByThisTab && differentDoc) || newerRev)) {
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
            const foreignLivePrev = Boolean(
              !input.forceOverwrite
              && input.ownerTabId
              && existingPrev?.ownerTabId
              && existingPrev.ownerTabId !== input.ownerTabId
              && liveTabs?.has(existingPrev.ownerTabId),
            );
            const currentIsOurs = Boolean(
              remoteCurrent
              && (remoteCurrent.ownerTabId === input.ownerTabId || input.ownedDocumentIds?.has(remoteCurrent.documentId)),
            );
            const previousIsRetainedOffer = Boolean(
              input.retainForeignOffer
              && existingPrev
              && existingPrev.ownerTabId !== input.ownerTabId
              && !input.ownedDocumentIds?.has(existingPrev.documentId)
              && !(existingPrev.ownerTabId && liveTabs?.has(existingPrev.ownerTabId)),
            );
            const nextPrevious = foreignLivePrev || (currentIsOurs && previousIsRetainedOffer)
              ? existingPrev
              : (remoteCurrent ?? existingPrev);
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

    clearOwned(match) {
      return runSerialized(async (): Promise<SessionClearResult> => {
        const backend = resolveBackend();
        if (!backend) return { cleared: false };
        let outcome: SessionClearResult = { cleared: false };
        try {
          await backend.transactSave((existing, liveTabs): SessionTransactDecision => {
            const cur = parseSessionRecoveryEnvelope(existing.current).envelope;
            const prev = parseSessionRecoveryEnvelope(existing.previous).envelope;
            const adoptedLiveForeign = Boolean(
              match.adopted?.ownerTabId
              && match.adopted.ownerTabId !== match.ownerTabId
              && liveTabs?.has(match.adopted.ownerTabId),
            );
            const matchesSlot = (env: SessionRecoveryEnvelope | null): boolean => {
              if (!env) return false;
              if (
                env.ownerTabId === match.ownerTabId
                && env.documentId === match.documentId
                && env.revision <= match.maxRevision
              ) {
                return true;
              }
              if (match.adopted && !adoptedLiveForeign) {
                if (matchesAdoptedExact(env, match.adopted) || matchesDeadLineage(env, match.adopted)) {
                  return true;
                }
              }
              return false;
            };
            const plan = planSlotRemoval(existing, cur, prev, matchesSlot(cur), matchesSlot(prev));
            if (!plan.changed) {
              outcome = { cleared: false, ...(adoptedLiveForeign ? { liveOwner: true } : {}) };
              return { action: 'abort', result: DUMMY_ABORT_RESULT };
            }
            outcome = { cleared: true };
            return {
              action: 'write',
              current: plan.current,
              previous: plan.previous,
              result: DUMMY_ABORT_RESULT,
            };
          });
        } catch {
          return { cleared: false };
        }
        return outcome;
      });
    },

    clearPresented(input) {
      return runSerialized(async (): Promise<SessionClearResult> => {
        const backend = resolveBackend();
        if (!backend) return { cleared: false };
        let outcome: SessionClearResult = { cleared: false };
        try {
          await backend.transactSave((existing, liveTabs): SessionTransactDecision => {
            const target = input.envelope;
            const liveForeignOwner = Boolean(
              target.ownerTabId
              && target.ownerTabId !== input.requesterTabId
              && liveTabs?.has(target.ownerTabId),
            );
            if (liveForeignOwner) {
              outcome = { cleared: false, liveOwner: true };
              return { action: 'abort', result: DUMMY_ABORT_RESULT };
            }
            const cur = parseSessionRecoveryEnvelope(existing.current).envelope;
            const prev = parseSessionRecoveryEnvelope(existing.previous).envelope;
            const curMatched = Boolean(cur && matchesAdoptedExact(cur, target));
            const prevMatched = Boolean(
              prev && (matchesAdoptedExact(prev, target) || matchesDeadLineage(prev, target)),
            );
            const plan = planSlotRemoval(existing, cur, prev, curMatched, prevMatched);
            if (!plan.changed) {
              outcome = { cleared: false };
              return { action: 'abort', result: DUMMY_ABORT_RESULT };
            }
            outcome = { cleared: true };
            return {
              action: 'write',
              current: plan.current,
              previous: plan.previous,
              result: DUMMY_ABORT_RESULT,
            };
          });
        } catch {
          return { cleared: false };
        }
        return outcome;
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
