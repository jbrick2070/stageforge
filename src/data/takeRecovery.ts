import { isBundleDigest, sha256 } from './bundleAssets';
import type { TransportFrame } from './showClock';
import { defaultMediaPool, MAX_AUDIO_MEDIA_BYTES, MediaPool } from './mediaPool';

/**
 * Durable Studio take recovery store (`stageforge-take-recovery` v1).
 * Intentionally isolated from `stageforge-asset-cache` (v1) and `savedDesign.v1` so older SW-cached
 * tabs never hit IndexedDB `VersionError` and frozen design schemas stay untouched.
 */
export const TAKE_RECOVERY_DB_NAME = 'stageforge-take-recovery';
export const TAKE_RECOVERY_DB_VERSION = 1;
const RECOVERY_STORE = 'recovery';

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
  showJson: string;
  showSha256: string;
  base?: TransportFrame;
  savedAt: number;
  isDraft: boolean;
  mediaRefs: TakeRecoveryMediaRef[];
  missingMedia: string[];
}

export interface TakeRecoveryBackend {
  get(slot: TakeRecoverySlot): Promise<TakeRecoveryEnvelope | null>;
  put(envelope: TakeRecoveryEnvelope): Promise<void>;
  delete(slot: TakeRecoverySlot): Promise<void>;
}

export interface SaveTakeRecoveryInput {
  showJson: string;
  base?: TransportFrame;
  isDraft?: boolean;
  mediaFiles?: { kind: 'file' | 'image' | 'video'; file: File }[];
}

export type SaveTakeRecoveryResult =
  | { ok: true; envelope: TakeRecoveryEnvelope }
  | { ok: false; reason: 'too-large' | 'unavailable'; message: string };

const encoder = new TextEncoder();
const fileDigestCache = new WeakMap<File, { sha256: string; bytes: number; mime: string }>();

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
  };
}

export class TakeRecoveryStore {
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
    const pinId = 'recovery:current';
    const currentDigests = new Set<string>();

    for (const item of input.mediaFiles ?? []) {
      try {
        const cached = fileDigestCache.get(item.file);
        if (cached && await this.mediaPool.hasPinned(cached.sha256, pinId)) {
          currentDigests.add(cached.sha256);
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
        const putRes = await this.mediaPool.put({
          bytes: raw,
          name: item.file.name,
          mime: item.file.type || (item.kind === 'file' ? 'audio/mpeg' : 'application/octet-stream'),
          pin: pinId,
          maxFileBytes: item.kind === 'file' ? MAX_AUDIO_MEDIA_BYTES : undefined,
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

    try {
      // Preserve last committed (non-draft) take in `previous` before overwriting `current` with a draft.
      const existingCurrent = await this.backend.get('current');
      if (existingCurrent && !existingCurrent.isDraft && (isDraft || existingCurrent.showSha256 !== showSha256)) {
        const previousEnvelope: TakeRecoveryEnvelope = { ...existingCurrent, slot: 'previous' };
        await this.backend.put(previousEnvelope);
        const prevDigests = new Set(previousEnvelope.mediaRefs.map(ref => ref.sha256));
        await this.mediaPool.replacePins('recovery:previous', prevDigests);
      }

      const envelope: TakeRecoveryEnvelope = {
        slot: 'current',
        showJson: input.showJson,
        showSha256,
        base: sanitizedBase,
        savedAt: this.clock(),
        isDraft,
        mediaRefs,
        missingMedia,
      };
      await this.backend.put(envelope);
      await this.mediaPool.replacePins(pinId, currentDigests);
      return { ok: true, envelope };
    } catch {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Could not save take recovery checkpoint.',
      };
    }
  }

  public async read(slot: TakeRecoverySlot = 'current'): Promise<TakeRecoveryEnvelope | null> {
    const rec = await this.backend.get(slot);
    if (!rec) return null;
    const age = this.clock() - rec.savedAt;
    if (!Number.isFinite(rec.savedAt) || age > TAKE_RECOVERY_TTL_MS || age < -60_000) {
      await this.enqueue(async () => {
        const latest = await this.backend.get(slot);
        if (latest && latest.savedAt === rec.savedAt) {
          await this.backend.delete(slot);
          await this.mediaPool.replacePins(`recovery:${slot}`, new Set());
        }
      });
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

  public clear(): Promise<void> {
    return this.enqueue(async () => {
      await Promise.all([
        this.backend.delete('current'),
        this.backend.delete('previous'),
        this.mediaPool.replacePins('recovery:current', new Set()),
        this.mediaPool.replacePins('recovery:previous', new Set()),
      ]);
    });
  }

  /** Discard an aborted recording draft and promote `previous` back to `current` if present. */
  public discardDraft(): Promise<void> {
    return this.enqueue(async () => {
      const current = await this.backend.get('current');
      if (!current?.isDraft) return;
      const previous = await this.backend.get('previous');
      if (previous && !previous.isDraft) {
        const restored: TakeRecoveryEnvelope = { ...previous, slot: 'current' };
        await this.backend.put(restored);
        await this.backend.delete('previous');
        const digests = new Set(restored.mediaRefs.map(r => r.sha256));
        await this.mediaPool.replacePins('recovery:current', digests);
        await this.mediaPool.replacePins('recovery:previous', new Set());
      } else {
        await this.backend.delete('current');
        await this.mediaPool.replacePins('recovery:current', new Set());
      }
    });
  }
}

export const defaultTakeRecoveryStore = new TakeRecoveryStore();
