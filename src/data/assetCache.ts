import { isBundleDigest, sha256 } from './bundleAssets';

const DB_NAME = 'stageforge-asset-cache';
const DB_VERSION = 1;
const ASSETS_STORE = 'assets';
const XR_HANDOFF_STORE = 'xrHandoff';

export interface CachedAssetRecord {
  sha256: string;
  bytes: Uint8Array;
  mime: string;
  name: string;
  storedAt: number;
}

export interface XrHandoffAudioAsset {
  name: string;
  sha256: string;
  bytes: number;
  mime: string;
}

export interface XrHandoffRecord {
  id: string;
  showJson: string;
  showSha256: string;
  assetDigests: string[];
  audioAssets?: XrHandoffAudioAsset[];
  warnings?: string[];
  createdAt: number;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ASSETS_STORE)) {
          db.createObjectStore(ASSETS_STORE, { keyPath: 'sha256' });
        }
        if (!db.objectStoreNames.contains(XR_HANDOFF_STORE)) {
          db.createObjectStore(XR_HANDOFF_STORE, { keyPath: 'id' });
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

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

/**
 * Store verified asset bytes keyed by lowercase 64-hex SHA-256 digest.
 * Always writes bytes BEFORE callers persist references to localStorage.
 */
export async function putCachedAsset(
  digest: string,
  bytes: Uint8Array,
  meta: { mime: string; name: string },
): Promise<boolean> {
  if (!isBundleDigest(digest)) return false;
  const computed = await sha256(bytes);
  if (computed !== digest) {
    throw new Error('Asset SHA-256 digest mismatch while caching.');
  }
  const db = await openCacheDb();
  if (!db) return false;
  try {
    const tx = db.transaction(ASSETS_STORE, 'readwrite');
    const record: CachedAssetRecord = {
      sha256: digest,
      bytes: new Uint8Array(bytes),
      mime: meta.mime,
      name: meta.name,
      storedAt: Date.now(),
    };
    tx.objectStore(ASSETS_STORE).put(record);
    await transactionDone(tx);
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/**
 * Read asset bytes by SHA-256 digest and re-verify integrity on read.
 * Returns null if missing, unavailable, or corrupt (deleting corrupt entries).
 */
export async function getCachedAsset(digest: string, skipVerify = false): Promise<CachedAssetRecord | null> {
  if (!isBundleDigest(digest)) return null;
  const db = await openCacheDb();
  if (!db) return null;
  try {
    const tx = db.transaction(ASSETS_STORE, 'readonly');
    const record = await requestResult<CachedAssetRecord | undefined>(tx.objectStore(ASSETS_STORE).get(digest));
    if (!record || !(record.bytes instanceof Uint8Array || ArrayBuffer.isView(record.bytes))) return null;
    const copy = new Uint8Array(record.bytes.buffer, record.bytes.byteOffset, record.bytes.byteLength);
    if (!skipVerify && await sha256(copy) !== digest) {
      // Corrupt entry — delete it and treat as missing.
      try {
        const delTx = db.transaction(ASSETS_STORE, 'readwrite');
        delTx.objectStore(ASSETS_STORE).delete(digest);
        await transactionDone(delTx);
      } catch {
        // Ignore cleanup failure.
      }
      return null;
    }
    return { ...record, bytes: copy };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/**
 * Store a same-origin XR walkthrough handoff payload (used by Sprint 4 `xr-show.html?walk=<id>`).
 */
export async function putXrHandoff(record: XrHandoffRecord): Promise<boolean> {
  const db = await openCacheDb();
  if (!db) return false;
  try {
    const tx = db.transaction(XR_HANDOFF_STORE, 'readwrite');
    tx.objectStore(XR_HANDOFF_STORE).put(record);
    await transactionDone(tx);
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/** Read a same-origin XR walkthrough handoff payload by id. */
export async function getXrHandoff(id: string): Promise<XrHandoffRecord | null> {
  if (!id || id.length > 128) return null;
  const db = await openCacheDb();
  if (!db) return null;
  try {
    const tx = db.transaction(XR_HANDOFF_STORE, 'readonly');
    const record = await requestResult<XrHandoffRecord | undefined>(tx.objectStore(XR_HANDOFF_STORE).get(id));
    return record ?? null;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

/** Delete a single XR handoff record (e.g., if corrupt on read). */
export async function deleteXrHandoff(id: string): Promise<void> {
  if (!id || id.length > 128) return;
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(XR_HANDOFF_STORE, 'readwrite');
    tx.objectStore(XR_HANDOFF_STORE).delete(id);
    await transactionDone(tx);
  } catch {
    // Ignore cleanup failure.
  } finally {
    db.close();
  }
}

/** Remove stale XR handoff records older than `maxAgeMs` so IndexedDB stays bounded. */
export async function pruneXrHandoffs(maxAgeMs = 24 * 60 * 60 * 1000): Promise<string[]> {
  const db = await openCacheDb();
  if (!db) return [];
  const cutoff = Date.now() - Math.max(0, maxAgeMs);
  const removedIds: string[] = [];
  try {
    const tx = db.transaction(XR_HANDOFF_STORE, 'readwrite');
    const store = tx.objectStore(XR_HANDOFF_STORE);
    const all = await requestResult<XrHandoffRecord[]>(store.getAll());
    for (const rec of all) {
      if (!rec || typeof rec.createdAt !== 'number' || rec.createdAt < cutoff) {
        if (rec?.id) {
          store.delete(rec.id);
          removedIds.push(rec.id);
        }
      }
    }
    await transactionDone(tx);
    return removedIds;
  } catch {
    return [];
  } finally {
    db.close();
  }
}
