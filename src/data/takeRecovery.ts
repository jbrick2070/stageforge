import { isBundleDigest, sha256 } from './bundleAssets';
import type { TransportFrame } from './showClock';
import { defaultMediaPool, MAX_AUDIO_MEDIA_BYTES, MediaPool } from './mediaPool';
import { readLiveRecoveryTabIds } from './sessionRecovery';

/**
 * Durable Studio take recovery store (`stageforge-take-recovery` v1).
 * Intentionally isolated from `stageforge-asset-cache` (v1) and `savedDesign.v1` so older SW-cached
 * tabs never hit IndexedDB `VersionError` and frozen design schemas stay untouched.
 */
export const TAKE_RECOVERY_DB_NAME = 'stageforge-take-recovery';
export const TAKE_RECOVERY_DB_VERSION = 1;
const RECOVERY_STORE = 'recovery';
const TAKE_LOCK_NAME = 'stageforge-take-recovery-v1';

export const MAX_RECOVERY_ENVELOPE_BYTES = 4 * 1024 * 1024; // 4 MiB UTF-8 per slot
export const TAKE_RECOVERY_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export type TakeRecoverySlot = 'current' | 'previous';

export interface TakeRecoveryMediaRef {
  kind: 'file' | 'image' | 'video';
  name: string;
  sha256: string;
  bytes: number;
  mime: string;
}

export interface TakeRecoveryEnvelope {
  slot: TakeRecoverySlot;
  ownerTabId?: string;
  documentId?: string;
  revision?: number;
  showJson: string;
  showSha256: string;
  base?: TransportFrame;
  savedAt: number;
  isDraft: boolean;
  mediaRefs: TakeRecoveryMediaRef[];
  missingMedia: string[];
}

export type TakeSlotMutation = TakeRecoveryEnvelope | 'keep' | null;

export type TakeTransactDecision<R> =
  | {
      readonly action: 'write';
      readonly current: TakeSlotMutation;
      readonly previous: TakeSlotMutation;
      readonly result: R;
    }
  | { readonly action: 'abort'; readonly result: R };

export interface TakeRecoveryBackend {
  get(slot: TakeRecoverySlot): Promise<TakeRecoveryEnvelope | null>;
  put(envelope: TakeRecoveryEnvelope): Promise<void>;
  delete(slot: TakeRecoverySlot): Promise<void>;
  transact?<R>(
    evaluate: (
      existing: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null },
      liveTabs: ReadonlySet<string> | null,
    ) => TakeTransactDecision<R>,
  ): Promise<R>;
}

export interface SaveTakeRecoveryInput {
  showJson: string;
  base?: TransportFrame;
  isDraft?: boolean;
  mediaFiles?: { kind: 'file' | 'image' | 'video'; file: File }[];
  ownerTabId?: string;
  documentId?: string;
  revision?: number;
  forceOverwrite?: boolean;
}

export type SaveTakeRecoveryResult =
  | { ok: true; envelope: TakeRecoveryEnvelope }
  | { ok: false; reason: 'too-large' | 'unavailable'; message: string }
  | { ok: false; reason: 'conflict'; remote: TakeRecoveryEnvelope; message: string };

export interface TakeAdoptedIdentity {
  readonly ownerTabId?: string;
  readonly documentId?: string;
  readonly revision?: number;
  readonly showSha256: string;
  readonly savedAt?: number;
}

export interface TakeOwnershipMatch {
  readonly ownerTabId: string;
  readonly documentId: string;
  readonly maxRevision?: number;
  readonly adopted?: TakeAdoptedIdentity | null;
}

export interface TakeClearPresentedInput {
  readonly requesterTabId?: string;
  readonly envelope: TakeAdoptedIdentity;
}

export interface TakeClearResult {
  readonly cleared: boolean;
  readonly liveOwner?: boolean;
}

export interface DiscardTakeDraftScope {
  readonly ownerTabId?: string;
  readonly documentId?: string;
}

const encoder = new TextEncoder();
const fileDigestCache = new WeakMap<File, { sha256: string; bytes: number; mime: string }>();
let stagingPinSeq = 0;

function withTakeWebLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { locks?: { request: <R>(name: string, cb: () => Promise<R>) => Promise<R> } }).locks
    : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(TAKE_LOCK_NAME, fn);
  }
  return fn();
}

function sanitizeRecoveryBase(base: TransportFrame | undefined): TransportFrame | undefined {
  if (!base) return undefined;
  const copy = structuredClone(base);
  if (copy.look?.led?.customMediaUrl && copy.look.led.customMediaUrl.startsWith('blob:')) {
    copy.look.led.customMediaUrl = null;
  }
  return copy;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openRecoveryDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(TAKE_RECOVERY_DB_NAME, TAKE_RECOVERY_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RECOVERY_STORE)) {
          db.createObjectStore(RECOVERY_STORE, { keyPath: 'slot' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function createIndexedDbTakeRecoveryBackend(): TakeRecoveryBackend {
  return {
    async get(slot) {
      const db = await openRecoveryDb();
      if (!db) return null;
      try {
        return await new Promise<TakeRecoveryEnvelope | null>((resolve, reject) => {
          const tx = db.transaction(RECOVERY_STORE, 'readonly');
          const req = tx.objectStore(RECOVERY_STORE).get(slot);
          req.onsuccess = () => resolve((req.result as TakeRecoveryEnvelope | undefined) ?? null);
          req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
        });
      } catch {
        return null;
      } finally {
        db.close();
      }
    },
    async put(envelope) {
      const db = await openRecoveryDb();
      if (!db) throw new Error('IndexedDB unavailable');
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(RECOVERY_STORE, 'readwrite');
          tx.objectStore(RECOVERY_STORE).put(envelope);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put failed'));
          tx.onabort = () => reject(tx.error ?? new Error('IndexedDB put aborted'));
        });
      } finally {
        db.close();
      }
    },
    async delete(slot) {
      const db = await openRecoveryDb();
      if (!db) return;
      try {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(RECOVERY_STORE, 'readwrite');
          tx.objectStore(RECOVERY_STORE).delete(slot);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        });
      } finally {
        db.close();
      }
    },
    async transact<R>(
      evaluate: (
        existing: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null },
        liveTabs: ReadonlySet<string> | null,
      ) => TakeTransactDecision<R>,
    ): Promise<R> {
      const [db, liveTabs] = await Promise.all([openRecoveryDb(), readLiveRecoveryTabIds()]);
      if (!db) throw new Error('IndexedDB unavailable');
      try {
        return await new Promise<R>((resolve, reject) => {
          const tx = db.transaction(RECOVERY_STORE, 'readwrite');
          const store = tx.objectStore(RECOVERY_STORE);
          let curReady = false;
          let prevReady = false;
          let curVal: TakeRecoveryEnvelope | null = null;
          let prevVal: TakeRecoveryEnvelope | null = null;
          let decision: TakeTransactDecision<R> | null = null;

          const maybeCommit = () => {
            if (!curReady || !prevReady) return;
            decision = evaluate({ current: curVal, previous: prevVal }, liveTabs);
            if (decision.action === 'write') {
              if (decision.current !== 'keep') {
                if (decision.current) store.put({ ...decision.current, slot: 'current' });
                else store.delete('current');
              }
              if (decision.previous !== 'keep') {
                if (decision.previous) store.put({ ...decision.previous, slot: 'previous' });
                else store.delete('previous');
              }
            }
          };

          const curReq = store.get('current');
          curReq.onsuccess = () => {
            curVal = (curReq.result as TakeRecoveryEnvelope | undefined) ?? null;
            curReady = true;
            maybeCommit();
          };
          const prevReq = store.get('previous');
          prevReq.onsuccess = () => {
            prevVal = (prevReq.result as TakeRecoveryEnvelope | undefined) ?? null;
            prevReady = true;
            maybeCommit();
          };

          tx.oncomplete = () => {
            if (!decision) {
              reject(new Error('Take recovery transaction ended without decision'));
              return;
            }
            resolve(decision.result);
          };
          tx.onerror = () => reject(tx.error ?? new Error('IndexedDB take transaction failed'));
          tx.onabort = () => reject(tx.error ?? new Error('IndexedDB take transaction aborted'));
        });
      } finally {
        db.close();
      }
    },
  };
}

export function createMemoryTakeRecoveryBackend(): TakeRecoveryBackend {
  const store = new Map<TakeRecoverySlot, TakeRecoveryEnvelope>();
  return {
    async get(slot) {
      const val = store.get(slot);
      return val ? structuredClone(val) : null;
    },
    async put(envelope) {
      store.set(envelope.slot, structuredClone(envelope));
    },
    async delete(slot) {
      store.delete(slot);
    },
    async transact<R>(
      evaluate: (
        existing: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null },
        liveTabs: ReadonlySet<string> | null,
      ) => TakeTransactDecision<R>,
    ): Promise<R> {
      const liveTabs = await readLiveRecoveryTabIds();
      const cur = store.get('current');
      const prev = store.get('previous');
      const decision = evaluate(
        {
          current: cur ? structuredClone(cur) : null,
          previous: prev ? structuredClone(prev) : null,
        },
        liveTabs,
      );
      if (decision.action === 'write') {
        if (decision.current !== 'keep') {
          if (decision.current) store.set('current', { ...structuredClone(decision.current), slot: 'current' });
          else store.delete('current');
        }
        if (decision.previous !== 'keep') {
          if (decision.previous) store.set('previous', { ...structuredClone(decision.previous), slot: 'previous' });
          else store.delete('previous');
        }
      }
      return decision.result;
    },
  };
}

function matchesExactTake(env: TakeRecoveryEnvelope, target: TakeAdoptedIdentity): boolean {
  if (env.showSha256 !== target.showSha256) return false;
  if (env.ownerTabId !== target.ownerTabId) return false;
  if (env.documentId !== target.documentId) return false;
  if (target.revision !== undefined && env.revision !== target.revision) return false;
  if (target.savedAt !== undefined && env.savedAt !== target.savedAt) return false;
  return true;
}

function matchesTakeDeadLineage(env: TakeRecoveryEnvelope, target: TakeAdoptedIdentity): boolean {
  if (env.ownerTabId !== target.ownerTabId || env.documentId !== target.documentId) return false;
  if (!env.ownerTabId && !env.documentId) return env.showSha256 === target.showSha256;
  if (target.revision !== undefined && env.revision !== undefined) {
    return env.revision <= target.revision;
  }
  if (target.savedAt !== undefined) {
    return env.savedAt <= target.savedAt;
  }
  return env.showSha256 === target.showSha256;
}

function resolveSurvivingPair(
  existing: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null },
  curMutation: TakeSlotMutation,
  prevMutation: TakeSlotMutation,
): { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null } {
  const nextCur = curMutation === 'keep' ? existing.current : curMutation ? { ...curMutation, slot: 'current' as const } : null;
  const nextPrev = prevMutation === 'keep' ? existing.previous : prevMutation ? { ...prevMutation, slot: 'previous' as const } : null;
  return { current: nextCur, previous: nextPrev };
}

export class TakeRecoveryStore {
  private readonly rejectedFileLimits = new WeakMap<File, number>();
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly backend: TakeRecoveryBackend = createIndexedDbTakeRecoveryBackend(),
    private readonly mediaPool: MediaPool = defaultMediaPool,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn, fn);
    this.opQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private async runBackendTransact<R>(
    evaluate: (
      existing: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null },
      liveTabs: ReadonlySet<string> | null,
    ) => TakeTransactDecision<R>,
  ): Promise<R> {
    if (typeof this.backend.transact === 'function') {
      return await this.backend.transact(evaluate);
    }
    const [current, previous, liveTabs] = await Promise.all([
      this.backend.get('current'),
      this.backend.get('previous'),
      readLiveRecoveryTabIds(),
    ]);
    const decision = evaluate({ current, previous }, liveTabs);
    if (decision.action === 'write') {
      if (decision.current !== 'keep') {
        if (decision.current) await this.backend.put({ ...decision.current, slot: 'current' });
        else await this.backend.delete('current');
      }
      if (decision.previous !== 'keep') {
        if (decision.previous) await this.backend.put({ ...decision.previous, slot: 'previous' });
        else await this.backend.delete('previous');
      }
    }
    return decision.result;
  }

  private async syncPinsForPair(pair: {
    current: TakeRecoveryEnvelope | null;
    previous: TakeRecoveryEnvelope | null;
  }): Promise<void> {
    const curDigests = new Set(pair.current?.mediaRefs.map(r => r.sha256) ?? []);
    const prevDigests = new Set(pair.previous?.mediaRefs.map(r => r.sha256) ?? []);
    await Promise.all([
      this.mediaPool.replacePins('recovery:current', curDigests),
      this.mediaPool.replacePins('recovery:previous', prevDigests),
    ]);
  }

  public save(input: SaveTakeRecoveryInput): Promise<SaveTakeRecoveryResult> {
    return this.enqueue(() => this.saveImpl(input));
  }

  private async saveImpl(input: SaveTakeRecoveryInput): Promise<SaveTakeRecoveryResult> {
    const sanitizedBase = sanitizeRecoveryBase(input.base);
    const showBytes = encoder.encode(input.showJson);
    const baseBytes = sanitizedBase ? encoder.encode(JSON.stringify(sanitizedBase)).byteLength : 0;
    if (showBytes.byteLength + baseBytes > MAX_RECOVERY_ENVELOPE_BYTES) {
      return {
        ok: false,
        reason: 'too-large',
        message: 'Recorded take exceeds the 4 MiB local recovery limit. Save Show JSON or a Show Bundle.',
      };
    }

    const showSha256 = await sha256(showBytes);
    const isDraft = Boolean(input.isDraft);
    const mediaRefs: TakeRecoveryMediaRef[] = [];
    const missingMedia: string[] = [];
    const stagingPin = `recovery:staging:${input.ownerTabId || 'anon'}:${++stagingPinSeq}`;
    const currentDigests = new Set<string>();
    let reusedExistingPin = false;
    let stagedPinUsed = false;

    try {
      for (const item of input.mediaFiles ?? []) {
        try {
          const mime = item.file.type || (item.kind === 'file' ? 'audio/mpeg' : 'application/octet-stream');
          const maxFileBytes = item.kind === 'file' ? MAX_AUDIO_MEDIA_BYTES : undefined;
          const limit = this.mediaPool.fileSizeLimit(mime, maxFileBytes);
          const rejectedLimit = this.rejectedFileLimits.get(item.file) ?? -1;
          if (rejectedLimit >= limit || item.file.size > limit) {
            if (rejectedLimit < limit) this.rejectedFileLimits.set(item.file, limit);
            missingMedia.push(item.file.name);
            continue;
          }
          const cached = fileDigestCache.get(item.file);
          if (
            cached
            && (await this.mediaPool.hasPinned(cached.sha256, 'recovery:current')
              || await this.mediaPool.hasPinned(cached.sha256, 'recovery:previous'))
          ) {
            currentDigests.add(cached.sha256);
            reusedExistingPin = true;
            mediaRefs.push({
              kind: item.kind,
              name: item.file.name,
              sha256: cached.sha256,
              bytes: cached.bytes,
              mime: cached.mime,
            });
            continue;
          }
          const raw = new Uint8Array(await item.file.arrayBuffer());
          stagedPinUsed = true;
          const putRes = await this.mediaPool.put({
            bytes: raw,
            name: item.file.name,
            mime,
            pin: stagingPin,
            maxFileBytes,
          });
          if (putRes.ok) {
            fileDigestCache.set(item.file, {
              sha256: putRes.meta.sha256,
              bytes: putRes.meta.bytes,
              mime: putRes.meta.mime,
            });
            currentDigests.add(putRes.meta.sha256);
            mediaRefs.push({
              kind: item.kind,
              name: item.file.name,
              sha256: putRes.meta.sha256,
              bytes: putRes.meta.bytes,
              mime: putRes.meta.mime,
            });
          } else {
            missingMedia.push(item.file.name);
          }
        } catch {
          missingMedia.push(item.file.name);
        }
      }

      if (reusedExistingPin && currentDigests.size > 0) {
        stagedPinUsed = true;
        await this.mediaPool.replacePins(stagingPin, currentDigests);
      }

      return await withTakeWebLock(async () => {
        const envelope: TakeRecoveryEnvelope = {
          slot: 'current',
          ...(input.ownerTabId ? { ownerTabId: input.ownerTabId } : {}),
          ...(input.documentId ? { documentId: input.documentId } : {}),
          ...(input.revision !== undefined ? { revision: input.revision } : {}),
          showJson: input.showJson,
          showSha256,
          base: sanitizedBase,
          savedAt: this.clock(),
          isDraft,
          mediaRefs,
          missingMedia,
        };

        const txOut = await this.runBackendTransact<{
          outcome: SaveTakeRecoveryResult;
          hadAnyMedia: boolean;
          surviving: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null } | null;
        }>((existing, liveTabs) => {
          const existingCurrent = existing.current;
          const existingPrevious = existing.previous;
          const hadAnyMedia = Boolean(
            mediaRefs.length > 0
            || existingCurrent?.mediaRefs.length
            || existingPrevious?.mediaRefs.length,
          );
          if (
            !input.forceOverwrite
            && input.ownerTabId
            && existingCurrent?.ownerTabId
            && existingCurrent.ownerTabId !== input.ownerTabId
            && liveTabs?.has(existingCurrent.ownerTabId)
          ) {
            return {
              action: 'abort',
              result: {
                outcome: {
                  ok: false,
                  reason: 'conflict',
                  remote: existingCurrent,
                  message: 'Another open StageForge tab owns local take recovery. Save a Show Bundle to preserve this take.',
                },
                hadAnyMedia,
                surviving: null,
              },
            };
          }

          let prevMutation: TakeSlotMutation = 'keep';
          if (existingCurrent && !existingCurrent.isDraft && (isDraft || existingCurrent.showSha256 !== showSha256)) {
            const foreignLivePrev = Boolean(
              !input.forceOverwrite
              && input.ownerTabId
              && existingPrevious?.ownerTabId
              && existingPrevious.ownerTabId !== input.ownerTabId
              && liveTabs?.has(existingPrevious.ownerTabId),
            );
            if (!foreignLivePrev) {
              prevMutation = { ...existingCurrent, slot: 'previous' };
            }
          }

          const surviving = resolveSurvivingPair(existing, envelope, prevMutation);
          return {
            action: 'write',
            current: envelope,
            previous: prevMutation,
            result: {
              outcome: { ok: true, envelope },
              hadAnyMedia,
              surviving,
            },
          };
        });

        if (txOut.surviving && txOut.hadAnyMedia) {
          await this.syncPinsForPair(txOut.surviving);
        }
        return txOut.outcome;
      });
    } catch {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Could not save take recovery checkpoint.',
      };
    } finally {
      if (stagedPinUsed) {
        await this.mediaPool.replacePins(stagingPin, new Set());
      }
    }
  }

  public async read(slot: TakeRecoverySlot = 'current'): Promise<TakeRecoveryEnvelope | null> {
    const rec = await this.backend.get(slot);
    if (!rec) return null;
    const age = this.clock() - rec.savedAt;
    if (!Number.isFinite(rec.savedAt) || age > TAKE_RECOVERY_TTL_MS || age < -60_000) {
      await this.enqueue(() => withTakeWebLock(async () => {
        const txOut = await this.runBackendTransact<{
          changed: boolean;
          surviving: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null };
        }>((existing) => {
          const latest = existing[slot];
          if (!latest || latest.savedAt !== rec.savedAt) {
            return { action: 'abort', result: { changed: false, surviving: existing } };
          }
          const curMut: TakeSlotMutation = slot === 'current' ? null : 'keep';
          const prevMut: TakeSlotMutation = slot === 'previous' ? null : 'keep';
          return {
            action: 'write',
            current: curMut,
            previous: prevMut,
            result: { changed: true, surviving: resolveSurvivingPair(existing, curMut, prevMut) },
          };
        });
        if (txOut.changed) await this.syncPinsForPair(txOut.surviving);
      })).catch(() => {});
      return null;
    }
    if (!isBundleDigest(rec.showSha256)) return null;
    const actualHash = await sha256(encoder.encode(rec.showJson));
    if (actualHash !== rec.showSha256) return null;
    return rec;
  }

  public async readLatest(): Promise<TakeRecoveryEnvelope | null> {
    return (await this.read('current')) ?? (await this.read('previous'));
  }

  public async hydrateMediaFiles(envelope: TakeRecoveryEnvelope): Promise<{
    files: { kind: 'file' | 'image' | 'video'; file: File }[];
    missing: string[];
  }> {
    const files: { kind: 'file' | 'image' | 'video'; file: File }[] = [];
    const missing = [...envelope.missingMedia];
    for (const ref of envelope.mediaRefs) {
      const entry = await this.mediaPool.get(ref.sha256);
      if (!entry) {
        if (!missing.includes(ref.name)) missing.push(ref.name);
        continue;
      }
      const copy = new Uint8Array(entry.bytes.byteLength);
      copy.set(entry.bytes);
      files.push({
        kind: ref.kind,
        file: new File([copy.buffer], ref.name, { type: ref.mime || 'application/octet-stream' }),
      });
    }
    return { files, missing };
  }

  public clearOwned(match: TakeOwnershipMatch): Promise<TakeClearResult> {
    return this.enqueue(() => withTakeWebLock(async (): Promise<TakeClearResult> => {
      try {
        const txOut = await this.runBackendTransact<{
          result: TakeClearResult;
          surviving: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null } | null;
        }>((existing, liveTabs) => {
          const adoptedLiveForeign = Boolean(
            match.adopted?.ownerTabId
            && match.adopted.ownerTabId !== match.ownerTabId
            && liveTabs?.has(match.adopted.ownerTabId),
          );
          const matchesSlot = (env: TakeRecoveryEnvelope | null): boolean => {
            if (!env) return false;
            if (
              env.ownerTabId === match.ownerTabId
              && env.documentId === match.documentId
              && (match.maxRevision === undefined || env.revision === undefined || env.revision <= match.maxRevision)
            ) {
              return true;
            }
            if (match.adopted && !adoptedLiveForeign) {
              if (matchesExactTake(env, match.adopted) || matchesTakeDeadLineage(env, match.adopted)) {
                return true;
              }
            }
            return false;
          };

          const curMatched = matchesSlot(existing.current);
          const prevMatched = matchesSlot(existing.previous);
          if (!curMatched && !prevMatched) {
            return {
              action: 'abort',
              result: {
                result: { cleared: false, ...(adoptedLiveForeign ? { liveOwner: true } : {}) },
                surviving: null,
              },
            };
          }
          let curMut: TakeSlotMutation = 'keep';
          let prevMut: TakeSlotMutation = 'keep';
          if (curMatched && prevMatched) {
            curMut = null;
            prevMut = null;
          } else if (curMatched) {
            curMut = existing.previous ? { ...existing.previous, slot: 'current' } : null;
            prevMut = null;
          } else {
            curMut = 'keep';
            prevMut = null;
          }
          const surviving = resolveSurvivingPair(existing, curMut, prevMut);
          return {
            action: 'write',
            current: curMut,
            previous: prevMut,
            result: { result: { cleared: true }, surviving },
          };
        });
        if (txOut.surviving) {
          await this.syncPinsForPair(txOut.surviving);
        }
        return txOut.result;
      } catch {
        return { cleared: false };
      }
    }));
  }

  public clearPresented(input: TakeClearPresentedInput): Promise<TakeClearResult> {
    return this.enqueue(() => withTakeWebLock(async (): Promise<TakeClearResult> => {
      try {
        const txOut = await this.runBackendTransact<{
          result: TakeClearResult;
          surviving: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null } | null;
        }>((existing, liveTabs) => {
          const target = input.envelope;
          const liveForeignOwner = Boolean(
            target.ownerTabId
            && target.ownerTabId !== input.requesterTabId
            && liveTabs?.has(target.ownerTabId),
          );
          if (liveForeignOwner) {
            return {
              action: 'abort',
              result: {
                result: { cleared: false, liveOwner: true },
                surviving: null,
              },
            };
          }
          const curMatched = Boolean(existing.current && matchesExactTake(existing.current, target));
          const prevMatched = Boolean(
            existing.previous && (matchesExactTake(existing.previous, target) || matchesTakeDeadLineage(existing.previous, target)),
          );
          if (!curMatched && !prevMatched) {
            return {
              action: 'abort',
              result: { result: { cleared: false }, surviving: null },
            };
          }
          let curMut: TakeSlotMutation = 'keep';
          let prevMut: TakeSlotMutation = 'keep';
          if (curMatched && prevMatched) {
            curMut = null;
            prevMut = null;
          } else if (curMatched) {
            curMut = existing.previous ? { ...existing.previous, slot: 'current' } : null;
            prevMut = null;
          } else {
            curMut = 'keep';
            prevMut = null;
          }
          const surviving = resolveSurvivingPair(existing, curMut, prevMut);
          return {
            action: 'write',
            current: curMut,
            previous: prevMut,
            result: { result: { cleared: true }, surviving },
          };
        });
        if (txOut.surviving) {
          await this.syncPinsForPair(txOut.surviving);
        }
        return txOut.result;
      } catch {
        return { cleared: false };
      }
    }));
  }

  public clear(): Promise<void> {
    return this.enqueue(() => withTakeWebLock(async () => {
      await this.runBackendTransact(() => ({
        action: 'write',
        current: null,
        previous: null,
        result: undefined,
      }));
      await this.syncPinsForPair({ current: null, previous: null });
    }));
  }

  /** Discard an aborted recording draft owned by this tab and promote `previous` back to `current` if present. */
  public discardDraft(scope?: DiscardTakeDraftScope): Promise<void> {
    return this.enqueue(() => withTakeWebLock(async () => {
      const txOut = await this.runBackendTransact<{
        changed: boolean;
        surviving: { current: TakeRecoveryEnvelope | null; previous: TakeRecoveryEnvelope | null } | null;
      }>((existing) => {
        const current = existing.current;
        if (!current?.isDraft) {
          return { action: 'abort', result: { changed: false, surviving: null } };
        }
        if (scope?.ownerTabId && current.ownerTabId && current.ownerTabId !== scope.ownerTabId) {
          return { action: 'abort', result: { changed: false, surviving: null } };
        }
        if (scope?.documentId && current.documentId && current.documentId !== scope.documentId) {
          return { action: 'abort', result: { changed: false, surviving: null } };
        }
        const previous = existing.previous;
        const curMut: TakeSlotMutation = previous && !previous.isDraft ? { ...previous, slot: 'current' } : null;
        const prevMut: TakeSlotMutation = previous && !previous.isDraft ? null : 'keep';
        const surviving = resolveSurvivingPair(existing, curMut, prevMut);
        return {
          action: 'write',
          current: curMut,
          previous: prevMut,
          result: { changed: true, surviving },
        };
      });
      if (txOut.changed && txOut.surviving) {
        await this.syncPinsForPair(txOut.surviving);
      }
    }));
  }
}

export const defaultTakeRecoveryStore = new TakeRecoveryStore();
