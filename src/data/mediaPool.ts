import { isBundleDigest, sha256 } from './bundleAssets';

/**
 * Shared origin-local media pool (`stageforge-media-cache` v1).
 * Intentionally a separate database from `stageforge-asset-cache` (v1) so SW-cached older tabs
 * never encounter IndexedDB `VersionError`. Consumed by both take recovery (C2) and XR takes (C4).
 */
export const MEDIA_POOL_DB_NAME = 'stageforge-media-cache';
export const MEDIA_POOL_DB_VERSION = 1;
const MEDIA_STORE = 'media';
const META_STORE = 'mediaMeta';

export const MAX_MEDIA_POOL_BYTES = 48 * 1024 * 1024; // 48 MiB aggregate pool
export const MAX_AUDIO_MEDIA_BYTES = 16 * 1024 * 1024; // 16 MiB per audio file

export interface MediaPoolMeta {
  sha256: string;
  name: string;
  mime: string;
  bytes: number;
  lastUsedAt: number;
  pins: string[];
}

export interface MediaPoolEntry {
  meta: MediaPoolMeta;
  bytes: Uint8Array;
}

export interface MediaPoolBackend {
  getAllMeta(): Promise<MediaPoolMeta[]>;
  getBytes(digest: string): Promise<Uint8Array | null>;
  putEntry(meta: MediaPoolMeta, bytes: Uint8Array): Promise<void>;
  putMeta(meta: MediaPoolMeta): Promise<void>;
  deleteEntry(digest: string): Promise<void>;
}

export type PutMediaResult =
  | { ok: true; meta: MediaPoolMeta }
  | { ok: false; reason: 'too-large' | 'quota' | 'unavailable'; message: string };

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(MEDIA_POOL_DB_NAME, MEDIA_POOL_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          db.createObjectStore(MEDIA_STORE, { keyPath: 'sha256' });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'sha256' });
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

function runTx<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result!: T;
    let settled = false;
    tx.oncomplete = () => { if (!settled) { settled = true; resolve(result); } };
    tx.onerror = () => { if (!settled) { settled = true; reject(tx.error ?? new Error('IndexedDB transaction failed')); } };
    tx.onabort = () => { if (!settled) { settled = true; reject(tx.error ?? new Error('IndexedDB transaction aborted')); } };
    fn(tx).then(val => { result = val; }, err => {
      if (!settled) {
        settled = true;
        try { tx.abort(); } catch { /* ignore */ }
        reject(err);
      }
    });
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export function createIndexedDbMediaPoolBackend(): MediaPoolBackend {
  return {
    async getAllMeta() {
      const db = await openMediaDb();
      if (!db) throw new Error('IndexedDB unavailable');
      try {
        return await runTx(db, [META_STORE], 'readonly', async tx => {
          const all = await reqPromise(tx.objectStore(META_STORE).getAll()) as MediaPoolMeta[];
          return all.filter(item => item && isBundleDigest(item.sha256));
        });
      } finally {
        db.close();
      }
    },
    async getBytes(digest: string) {
      if (!isBundleDigest(digest)) return null;
      const db = await openMediaDb();
      if (!db) return null;
      try {
        return await runTx(db, [MEDIA_STORE], 'readonly', async tx => {
          const rec = await reqPromise(tx.objectStore(MEDIA_STORE).get(digest)) as { sha256: string; bytes: Uint8Array | ArrayBuffer } | undefined;
          if (!rec?.bytes) return null;
          return rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
        });
      } finally {
        db.close();
      }
    },
    async putEntry(meta: MediaPoolMeta, bytes: Uint8Array) {
      const db = await openMediaDb();
      if (!db) throw new Error('IndexedDB unavailable');
      try {
        await runTx(db, [MEDIA_STORE, META_STORE], 'readwrite', async tx => {
          await reqPromise(tx.objectStore(MEDIA_STORE).put({ sha256: meta.sha256, bytes }));
          await reqPromise(tx.objectStore(META_STORE).put(meta));
        });
      } finally {
        db.close();
      }
    },
    async putMeta(meta: MediaPoolMeta) {
      const db = await openMediaDb();
      if (!db) throw new Error('IndexedDB unavailable');
      try {
        await runTx(db, [META_STORE], 'readwrite', async tx => {
          await reqPromise(tx.objectStore(META_STORE).put(meta));
        });
      } finally {
        db.close();
      }
    },
    async deleteEntry(digest: string) {
      const db = await openMediaDb();
      if (!db) return;
      try {
        await runTx(db, [MEDIA_STORE, META_STORE], 'readwrite', async tx => {
          await reqPromise(tx.objectStore(MEDIA_STORE).delete(digest));
          await reqPromise(tx.objectStore(META_STORE).delete(digest));
        });
      } finally {
        db.close();
      }
    },
  };
}

export function createMemoryMediaPoolBackend(): MediaPoolBackend {
  const bytesMap = new Map<string, Uint8Array>();
  const metaMap = new Map<string, MediaPoolMeta>();
  return {
    async getAllMeta() {
      return [...metaMap.values()].map(m => ({ ...m, pins: [...m.pins] }));
    },
    async getBytes(digest: string) {
      const b = bytesMap.get(digest);
      return b ? new Uint8Array(b) : null;
    },
    async putEntry(meta: MediaPoolMeta, bytes: Uint8Array) {
      bytesMap.set(meta.sha256, new Uint8Array(bytes));
      metaMap.set(meta.sha256, { ...meta, pins: [...meta.pins] });
    },
    async putMeta(meta: MediaPoolMeta) {
      metaMap.set(meta.sha256, { ...meta, pins: [...meta.pins] });
    },
    async deleteEntry(digest: string) {
      bytesMap.delete(digest);
      metaMap.delete(digest);
    },
  };
}

export class MediaPool {
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly backend: MediaPoolBackend = createIndexedDbMediaPoolBackend(),
    private readonly maxBytes = MAX_MEDIA_POOL_BYTES,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn, fn);
    this.opQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  public async hasPinned(digest: string, pinId: string): Promise<boolean> {
    if (!isBundleDigest(digest)) return false;
    try {
      const allMeta = await this.backend.getAllMeta();
      const entry = allMeta.find(m => m.sha256 === digest);
      return Boolean(entry && entry.pins.includes(pinId));
    } catch {
      return false;
    }
  }

  public put(input: {
    bytes: Uint8Array;
    name: string;
    mime: string;
    pin?: string;
    maxFileBytes?: number;
  }): Promise<PutMediaResult> {
    return this.enqueue(() => this.putImpl(input));
  }

  public fileSizeLimit(mime: string, maxFileBytes?: number): number {
    return Math.min(this.maxBytes, maxFileBytes ?? (mime.startsWith('audio/') ? MAX_AUDIO_MEDIA_BYTES : this.maxBytes));
  }

  private async putImpl(input: {
    bytes: Uint8Array;
    name: string;
    mime: string;
    pin?: string;
    maxFileBytes?: number;
  }): Promise<PutMediaResult> {
    const size = input.bytes.byteLength;
    const fileCap = this.fileSizeLimit(input.mime, input.maxFileBytes);
    if (size > fileCap) {
      return {
        ok: false,
        reason: 'too-large',
        message: `“${input.name}” exceeds the ${Math.round(fileCap / (1024 * 1024))} MiB cache limit.`,
      };
    }

    const digest = await sha256(input.bytes);
    const now = this.clock();

    let allMeta: MediaPoolMeta[];
    try {
      allMeta = await this.backend.getAllMeta();
    } catch {
      return { ok: false, reason: 'unavailable', message: 'Local media cache is unavailable.' };
    }

    const existing = allMeta.find(m => m.sha256 === digest);
    if (existing) {
      const pins = input.pin && !existing.pins.includes(input.pin)
        ? [...existing.pins, input.pin]
        : existing.pins;
      const updated: MediaPoolMeta = {
        ...existing,
        name: input.name || existing.name,
        mime: input.mime || existing.mime,
        lastUsedAt: now,
        pins,
      };
      try {
        await this.backend.putMeta(updated);
        return { ok: true, meta: updated };
      } catch {
        return { ok: false, reason: 'unavailable', message: 'Could not update media cache metadata.' };
      }
    }

    let totalBytes = allMeta.reduce((sum, item) => sum + Math.max(0, item.bytes), 0);
    if (totalBytes + size > this.maxBytes) {
      // Evict unpinned entries oldest-first, deterministic SHA-256 tie-breaker.
      const candidates = allMeta
        .filter(item => item.pins.length === 0)
        .sort((a, b) => (a.lastUsedAt - b.lastUsedAt) || a.sha256.localeCompare(b.sha256));

      const toEvict: string[] = [];
      for (const candidate of candidates) {
        if (totalBytes + size <= this.maxBytes) break;
        totalBytes -= Math.max(0, candidate.bytes);
        toEvict.push(candidate.sha256);
      }

      if (totalBytes + size > this.maxBytes) {
        return {
          ok: false,
          reason: 'quota',
          message: `Not enough space in the ${Math.round(this.maxBytes / (1024 * 1024))} MiB media cache while active items are pinned.`,
        };
      }

      for (const victim of toEvict) {
        await this.backend.deleteEntry(victim);
      }
    }

    const meta: MediaPoolMeta = {
      sha256: digest,
      name: input.name,
      mime: input.mime || 'application/octet-stream',
      bytes: size,
      lastUsedAt: now,
      pins: input.pin ? [input.pin] : [],
    };
    try {
      await this.backend.putEntry(meta, input.bytes);
      return { ok: true, meta };
    } catch {
      return { ok: false, reason: 'quota', message: 'Browser storage rejected writing cached media.' };
    }
  }

  public async get(digest: string): Promise<MediaPoolEntry | null> {
    if (!isBundleDigest(digest)) return null;
    try {
      const [allMeta, bytes] = await Promise.all([
        this.backend.getAllMeta(),
        this.backend.getBytes(digest),
      ]);
      const meta = allMeta.find(item => item.sha256 === digest);
      if (!meta || !bytes) return null;
      const now = this.clock();
      void this.enqueue(async () => {
        const latestAll = await this.backend.getAllMeta();
        const latest = latestAll.find(item => item.sha256 === digest);
        if (latest) {
          await this.backend.putMeta({ ...latest, lastUsedAt: now });
        }
      }).catch(() => {});
      return { meta: { ...meta, lastUsedAt: now }, bytes };
    } catch {
      return null;
    }
  }

  /** Replace every occurrence of `pinId` across the pool so only `activeDigests` retain it. */
  public replacePins(pinId: string, activeDigests: ReadonlySet<string>): Promise<void> {
    return this.enqueue(async () => {
      try {
        const allMeta = await this.backend.getAllMeta();
        for (const meta of allMeta) {
          const hasPin = meta.pins.includes(pinId);
          const wantsPin = activeDigests.has(meta.sha256);
          if (hasPin === wantsPin) continue;
          const nextPins = wantsPin
            ? [...meta.pins, pinId]
            : meta.pins.filter(p => p !== pinId);
          await this.backend.putMeta({ ...meta, pins: nextPins });
        }
      } catch {
        // Non-fatal if IndexedDB is unavailable.
      }
    });
  }

  public async listMeta(): Promise<MediaPoolMeta[]> {
    try {
      return await this.backend.getAllMeta();
    } catch {
      return [];
    }
  }
}

export const defaultMediaPool = new MediaPool();
