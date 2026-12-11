import { DETROIT_CONCERT_ACTS, DETROIT_CONCERT_AUDIO_DIR } from '../data/concertSetlist';
import { CONCERT_MEDIA_CACHE_NAME, DETROIT_AUDIO_PATH_RE } from './swLogic';

export { CONCERT_MEDIA_CACHE_NAME } from './swLogic';
export const MAX_CONCERT_TRACK_BYTES = 16 * 1024 * 1024;
export const MAX_CONCERT_TOTAL_BYTES = 48 * 1024 * 1024;
export const CONCERT_QUOTA_HEADROOM_BYTES = 8 * 1024 * 1024;
const ESTIMATED_BYTES_PER_TRACK = 5 * 1024 * 1024;

export interface DetroitOfflineTrackEntry {
  readonly actNumber: number;
  readonly actId: string;
  readonly title: string;
  readonly relativePath: string;
  readonly url: string;
}

export interface DetroitOfflineStatus {
  readonly supported: boolean;
  readonly cachedCount: number;
  readonly totalCount: number;
  readonly totalBytes: number;
  readonly ready: boolean;
}

export interface DetroitOfflineProgress {
  readonly cachedCount: number;
  readonly totalCount: number;
  readonly totalBytes: number;
  readonly currentActTitle: string;
}

export interface DetroitOfflineDownloadResult extends DetroitOfflineStatus {
  readonly status: 'ready' | 'cancelled' | 'error';
  readonly message?: string;
}

export interface DetroitOfflineDeps {
  readonly cacheStorage?: CacheStorage;
  readonly fetchFn?: typeof fetch;
  readonly storageManager?: Pick<StorageManager, 'estimate' | 'persist'>;
}

export function resolveDetroitOfflineTracks(baseUrl: string, baseHref: string): readonly DetroitOfflineTrackEntry[] {
  const scope = new URL(baseUrl, baseHref);
  return DETROIT_CONCERT_ACTS.map((act) => {
    const relativePath = `${DETROIT_CONCERT_AUDIO_DIR}${act.file}`;
    if (!DETROIT_AUDIO_PATH_RE.test(relativePath)) {
      throw new Error(`Invalid Detroit concert track path: ${relativePath}`);
    }
    return {
      actNumber: act.actNumber,
      actId: act.id,
      title: act.title,
      relativePath,
      url: new URL(relativePath, scope).href,
    };
  });
}

function defaultCacheStorage(): CacheStorage | undefined {
  return typeof caches !== 'undefined' ? caches : undefined;
}

function defaultStorageManager(): Pick<StorageManager, 'estimate' | 'persist'> | undefined {
  return typeof navigator !== 'undefined' && navigator.storage ? navigator.storage : undefined;
}

async function responseByteLength(response: Response): Promise<number> {
  const headerLen = response.headers.get('content-length');
  if (headerLen && /^\d+$/.test(headerLen.trim())) {
    const parsed = Number(headerLen.trim());
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  const buf = await response.clone().arrayBuffer();
  return buf.byteLength;
}

/**
 * Inspect how many of the 7 Detroit concert tracks are verified in `stageforge-concert-media-v1`.
 * Never creates an empty cache when none exists.
 */
export async function inspectDetroitOfflineCache(
  baseUrl: string,
  baseHref: string,
  deps?: DetroitOfflineDeps,
): Promise<DetroitOfflineStatus> {
  const tracks = resolveDetroitOfflineTracks(baseUrl, baseHref);
  const store = deps?.cacheStorage ?? defaultCacheStorage();
  if (!store) {
    return { supported: false, cachedCount: 0, totalCount: tracks.length, totalBytes: 0, ready: false };
  }
  try {
    const exists = await store.has(CONCERT_MEDIA_CACHE_NAME);
    if (!exists) {
      return { supported: true, cachedCount: 0, totalCount: tracks.length, totalBytes: 0, ready: false };
    }
    const cache = await store.open(CONCERT_MEDIA_CACHE_NAME);
    let cachedCount = 0;
    let totalBytes = 0;
    for (const track of tracks) {
      const matched = await cache.match(track.url);
      if (!matched || matched.status !== 200) continue;
      const bytes = await responseByteLength(matched);
      if (bytes <= 0 || bytes > MAX_CONCERT_TRACK_BYTES) continue;
      cachedCount++;
      totalBytes += bytes;
    }
    const ready = cachedCount === tracks.length && totalBytes <= MAX_CONCERT_TOTAL_BYTES;
    return { supported: true, cachedCount, totalCount: tracks.length, totalBytes, ready };
  } catch {
    return { supported: false, cachedCount: 0, totalCount: tracks.length, totalBytes: 0, ready: false };
  }
}

/**
 * Sequentially download and verify the 7 Detroit MP3 tracks into `stageforge-concert-media-v1`.
 * - Enforces same-origin non-redirected `200`, `<= 16 MiB/file`, `<= 48 MiB` aggregate.
 * - Checks `navigator.storage.estimate()` free `>= remaining + 8 MiB` when available.
 * - Calls best-effort `navigator.storage.persist()`.
 * - Preserves already-completed tracks on cancellation; reports `ready` only when all 7 are verified.
 */
export async function downloadDetroitOfflineCache(
  baseUrl: string,
  baseHref: string,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: DetroitOfflineProgress) => void;
    deps?: DetroitOfflineDeps;
  },
): Promise<DetroitOfflineDownloadResult> {
  const tracks = resolveDetroitOfflineTracks(baseUrl, baseHref);
  const store = options?.deps?.cacheStorage ?? defaultCacheStorage();
  const fetchFn = options?.deps?.fetchFn ?? fetch;
  const storageMgr = options?.deps?.storageManager ?? defaultStorageManager();
  const expectedOrigin = new URL(baseUrl, baseHref).origin;

  if (!store) {
    return {
      supported: false,
      cachedCount: 0,
      totalCount: tracks.length,
      totalBytes: 0,
      ready: false,
      status: 'error',
      message: 'Offline storage is unavailable in this browser.',
    };
  }

  try {
    await storageMgr?.persist?.().catch(() => false);
  } catch {
    // Persistence is best-effort.
  }

  const checkQuota = async (remainingTracks: number): Promise<string | null> => {
    if (!storageMgr?.estimate) return null;
    try {
      const est = await storageMgr.estimate();
      if (typeof est.quota === 'number' && typeof est.usage === 'number' && Number.isFinite(est.quota) && Number.isFinite(est.usage)) {
        const free = Math.max(0, est.quota - est.usage);
        const remainingBytes = remainingTracks * ESTIMATED_BYTES_PER_TRACK;
        const needed = remainingBytes + CONCERT_QUOTA_HEADROOM_BYTES;
        if (free < needed) {
          const remainingMiB = Math.max(1, Math.ceil(remainingBytes / (1024 * 1024)));
          return `Not enough free browser storage for offline Detroit audio (needs ~${remainingMiB} MiB + 8 MiB headroom).`;
        }
      }
    } catch {
      // Proceed if storage estimate is blocked.
    }
    return null;
  };

  let cache: Cache;
  try {
    cache = await store.open(CONCERT_MEDIA_CACHE_NAME);
  } catch {
    return {
      supported: false,
      cachedCount: 0,
      totalCount: tracks.length,
      totalBytes: 0,
      ready: false,
      status: 'error',
      message: 'Could not open offline concert cache.',
    };
  }

  let cachedCount = 0;
  let totalBytes = 0;
  const cachedByUrl = new Map<string, number>();

  for (const track of tracks) {
    const existing = await cache.match(track.url);
    if (existing && existing.status === 200) {
      const bytes = await responseByteLength(existing);
      if (bytes > 0 && bytes <= MAX_CONCERT_TRACK_BYTES) {
        cachedByUrl.set(track.url, bytes);
        cachedCount++;
        totalBytes += bytes;
      }
    }
  }

  if (cachedCount === tracks.length && totalBytes <= MAX_CONCERT_TOTAL_BYTES) {
    return { supported: true, cachedCount, totalCount: tracks.length, totalBytes, ready: true, status: 'ready' };
  }

  const quotaError = await checkQuota(tracks.length - cachedCount);
  if (quotaError) {
    return {
      supported: true,
      cachedCount,
      totalCount: tracks.length,
      totalBytes,
      ready: false,
      status: 'error',
      message: quotaError,
    };
  }

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    if (options?.signal?.aborted) {
      return {
        supported: true,
        cachedCount,
        totalCount: tracks.length,
        totalBytes,
        ready: false,
        status: 'cancelled',
      };
    }
    if (cachedByUrl.has(track.url)) continue;

    options?.onProgress?.({
      cachedCount,
      totalCount: tracks.length,
      totalBytes,
      currentActTitle: track.title,
    });

    try {
      const response = await fetchFn(track.url, {
        cache: 'no-store',
        redirect: 'error',
        signal: options?.signal,
      });
      if (options?.signal?.aborted) {
        return { supported: true, cachedCount, totalCount: tracks.length, totalBytes, ready: false, status: 'cancelled' };
      }
      if (response.status !== 200 || response.redirected) {
        return {
          supported: true,
          cachedCount,
          totalCount: tracks.length,
          totalBytes,
          ready: false,
          status: 'error',
          message: `Act ${track.actNumber} audio returned an unexpected response (${response.status}).`,
        };
      }
      const resolvedUrl = response.url ? new URL(response.url, track.url) : new URL(track.url);
      if (resolvedUrl.origin !== expectedOrigin) {
        return {
          supported: true,
          cachedCount,
          totalCount: tracks.length,
          totalBytes,
          ready: false,
          status: 'error',
          message: `Act ${track.actNumber} audio did not match same-origin policy.`,
        };
      }

      const data = await response.arrayBuffer();
      if (options?.signal?.aborted) {
        return { supported: true, cachedCount, totalCount: tracks.length, totalBytes, ready: false, status: 'cancelled' };
      }
      const size = data.byteLength;
      if (size <= 0 || size > MAX_CONCERT_TRACK_BYTES) {
        return {
          supported: true,
          cachedCount,
          totalCount: tracks.length,
          totalBytes,
          ready: false,
          status: 'error',
          message: `Act ${track.actNumber} audio exceeds the 16 MiB track limit.`,
        };
      }
      if (totalBytes + size > MAX_CONCERT_TOTAL_BYTES) {
        return {
          supported: true,
          cachedCount,
          totalCount: tracks.length,
          totalBytes,
          ready: false,
          status: 'error',
          message: 'Detroit offline concert audio exceeds the 48 MiB total cache limit.',
        };
      }

      const headers = new Headers();
      const ct = response.headers.get('content-type');
      headers.set('Content-Type', ct && /^audio\//i.test(ct) ? ct : 'audio/mpeg');
      headers.set('Content-Length', String(size));
      headers.set('Accept-Ranges', 'bytes');
      const etag = response.headers.get('etag');
      if (etag) headers.set('ETag', etag);
      const lastModified = response.headers.get('last-modified');
      if (lastModified) headers.set('Last-Modified', lastModified);

      await cache.put(track.url, new Response(data, { status: 200, headers }));
      cachedByUrl.set(track.url, size);
      cachedCount++;
      totalBytes += size;
      options?.onProgress?.({
        cachedCount,
        totalCount: tracks.length,
        totalBytes,
        currentActTitle: track.title,
      });
    } catch (error) {
      if (options?.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        return { supported: true, cachedCount, totalCount: tracks.length, totalBytes, ready: false, status: 'cancelled' };
      }
      return {
        supported: true,
        cachedCount,
        totalCount: tracks.length,
        totalBytes,
        ready: false,
        status: 'error',
        message: `Could not download Act ${track.actNumber} (${track.title}). Check your connection and try again.`,
      };
    }
  }

  const verified = await inspectDetroitOfflineCache(baseUrl, baseHref, options?.deps);
  return {
    ...verified,
    status: verified.ready ? 'ready' : 'error',
    ...(verified.ready ? {} : { message: 'Some Detroit offline tracks could not be verified.' }),
  };
}

/** Delete the opt-in Detroit concert media cache (`stageforge-concert-media-v1`). */
export async function removeDetroitOfflineCache(deps?: Pick<DetroitOfflineDeps, 'cacheStorage'>): Promise<boolean> {
  const store = deps?.cacheStorage ?? defaultCacheStorage();
  if (!store) return false;
  try {
    return await store.delete(CONCERT_MEDIA_CACHE_NAME);
  } catch {
    return false;
  }
}
