import { sha256 } from '../data/bundleAssets';
import { DETROIT_CONCERT_ACTS, DETROIT_CONCERT_AUDIO_DIR } from '../data/concertSetlist';
import { DETROIT_TRACK_INTEGRITY } from './detroitTrackIntegrity';
import { DETROIT_AUDIO_PATH_RE, concertMediaCacheName } from './swLogic';

export { concertMediaCacheName } from './swLogic';
export const MAX_CONCERT_TRACK_BYTES = 16 * 1024 * 1024;
export const MAX_CONCERT_TOTAL_BYTES = 48 * 1024 * 1024;
export const CONCERT_QUOTA_HEADROOM_BYTES = 8 * 1024 * 1024;

export interface DetroitOfflineTrackEntry {
  readonly actNumber: number;
  readonly actId: string;
  readonly title: string;
  readonly relativePath: string;
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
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
    const integrity = DETROIT_TRACK_INTEGRITY[act.file];
    if (!DETROIT_AUDIO_PATH_RE.test(relativePath) || !integrity) {
      throw new Error(`Unknown Detroit concert track: ${relativePath}`);
    }
    return {
      actNumber: act.actNumber,
      actId: act.id,
      title: act.title,
      relativePath,
      url: new URL(relativePath, scope).href,
      ...integrity,
    };
  });
}

function scopeOf(baseUrl: string, baseHref: string): string {
  return new URL(baseUrl, baseHref).href;
}

function defaultCacheStorage(): CacheStorage | undefined {
  return typeof caches !== 'undefined' ? caches : undefined;
}

function defaultStorageManager(): Pick<StorageManager, 'estimate' | 'persist'> | undefined {
  return typeof navigator !== 'undefined' ? navigator.storage : undefined;
}

async function verifyTrack(
  response: Response,
  track: DetroitOfflineTrackEntry,
  remainingBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const length = response.headers.get('content-length');
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  const maxBytes = Math.min(track.bytes, MAX_CONCERT_TRACK_BYTES, remainingBytes);
  const body = response.body;
  try {
    if (response.status !== 200 || response.redirected || (response.url && response.url !== track.url)) {
      throw new Error(`Unexpected audio response (HTTP ${response.status}).`);
    }
    if (type !== 'audio/mpeg' && type !== 'audio/mp3' && type !== 'application/octet-stream') {
      throw new Error('The server did not return MP3 audio.');
    }
    if (!body || track.bytes > maxBytes || (length !== null && Number(length) !== track.bytes)) {
      throw new Error('The audio byte size does not match the shipped track.');
    }
    signal?.throwIfAborted();
  } catch (error) {
    void body?.cancel().catch(() => {});
    throw error;
  }

  const data = new Uint8Array(track.bytes);
  const reader = body.getReader();
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  let offset = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      signal?.throwIfAborted();
      if (offset + chunk.value.byteLength > maxBytes) {
        throw new Error('The audio exceeds the shipped byte size.');
      }
      data.set(chunk.value, offset);
      offset += chunk.value.byteLength;
    }
    signal?.throwIfAborted();
    if (offset !== track.bytes) throw new Error('The audio download is truncated.');
    if (await sha256(data) !== track.sha256) throw new Error('The audio SHA-256 does not match the shipped track.');
    signal?.throwIfAborted();
    return data;
  } catch (error) {
    abort();
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

async function verifiedTracks(
  match: (url: string) => Promise<Response | undefined>,
  tracks: readonly DetroitOfflineTrackEntry[],
  signal?: AbortSignal,
) {
  const verified = new Set<string>();
  let totalBytes = 0;
  for (const track of tracks) {
    signal?.throwIfAborted();
    const response = await match(track.url);
    if (!response) continue;
    try {
      await verifyTrack(response, track, MAX_CONCERT_TOTAL_BYTES - totalBytes, signal);
      verified.add(track.url);
      totalBytes += track.bytes;
    } catch {
      signal?.throwIfAborted();
      // Re-download an unverified legacy entry on the next explicit save.
    }
  }
  return { verified, totalBytes };
}

/** Inspect the actual cached bytes without creating an empty cache. */
export async function inspectDetroitOfflineCache(
  baseUrl: string,
  baseHref: string,
  deps?: DetroitOfflineDeps,
): Promise<DetroitOfflineStatus> {
  const tracks = resolveDetroitOfflineTracks(baseUrl, baseHref);
  const store = deps?.cacheStorage ?? defaultCacheStorage();
  const empty = { supported: !!store, cachedCount: 0, totalCount: tracks.length, totalBytes: 0, ready: false };
  if (!store) return empty;
  try {
    const { verified, totalBytes } = await verifiedTracks((url) => store.match(url, { cacheName: concertMediaCacheName(scopeOf(baseUrl, baseHref)) }), tracks);
    return { ...empty, cachedCount: verified.size, totalBytes, ready: verified.size === tracks.length };
  } catch {
    return { ...empty, supported: false };
  }
}

/** Download verified, bounded copies while keeping completed tracks available on cancellation. */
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
  const storage = options?.deps?.storageManager ?? defaultStorageManager();
  const signal = options?.signal;
  let cachedCount = 0;
  let totalBytes = 0;
  const result = (status: DetroitOfflineDownloadResult['status'], message?: string): DetroitOfflineDownloadResult => ({
    supported: !!store, cachedCount, totalCount: tracks.length, totalBytes, ready: status === 'ready', status, message,
  });

  if (!store) return result('error', 'Offline storage is unavailable in this browser.');
  let activeTrack: DetroitOfflineTrackEntry | undefined;
  try {
    signal?.throwIfAborted();
    await storage?.persist?.().catch(() => false);
    signal?.throwIfAborted();
    const cache = await store.open(concertMediaCacheName(scopeOf(baseUrl, baseHref)));
    const existing = await verifiedTracks((url) => cache.match(url), tracks, signal);
    cachedCount = existing.verified.size;
    totalBytes = existing.totalBytes;
    const remaining = tracks.filter((track) => !existing.verified.has(track.url));
    const remainingBytes = remaining.reduce((total, track) => total + track.bytes, 0);
    if (totalBytes + remainingBytes > MAX_CONCERT_TOTAL_BYTES) {
      return result('error', 'Detroit offline concert audio exceeds the 48 MiB total cache limit.');
    }
    const estimate = remaining.length ? await storage?.estimate?.().catch(() => undefined) : undefined;
    const { quota, usage } = estimate ?? {};
    if (typeof quota === 'number' && typeof usage === 'number' &&
        Number.isFinite(quota) && Number.isFinite(usage) && quota - usage < remainingBytes + CONCERT_QUOTA_HEADROOM_BYTES) {
      return result('error', 'Not enough free browser storage for Detroit concert audio and 8 MiB headroom.');
    }

    for (const track of remaining) {
      signal?.throwIfAborted();
      activeTrack = track;
      options?.onProgress?.({ cachedCount, totalCount: tracks.length, totalBytes, currentActTitle: track.title });
      const response = await fetchFn(track.url, { cache: 'reload', redirect: 'error', signal });
      const data = await verifyTrack(response, track, MAX_CONCERT_TOTAL_BYTES - totalBytes, signal);
      signal?.throwIfAborted();
      const headers = new Headers({
        'Content-Type': 'audio/mpeg', 'Content-Length': String(data.byteLength), 'Accept-Ranges': 'bytes',
      });
      for (const name of ['ETag', 'Last-Modified']) {
        const value = response.headers.get(name);
        if (value) headers.set(name, value);
      }
      await cache.put(track.url, new Response(data, { status: 200, headers }));
      cachedCount++;
      totalBytes += data.byteLength;
    }

    signal?.throwIfAborted();
    const checked = await inspectDetroitOfflineCache(baseUrl, baseHref, options?.deps);
    signal?.throwIfAborted();
    return {
      ...checked,
      status: checked.ready ? 'ready' : 'error',
      message: checked.ready ? undefined : 'Some Detroit offline tracks could not be verified.',
    };
  } catch (error) {
    if (signal?.aborted) return result('cancelled');
    const detail = error instanceof Error ? error.message : String(error);
    return result('error', activeTrack ? `Act ${activeTrack.actNumber} (${activeTrack.title}): ${detail}` : detail);
  }
}

/** Delete the opt-in Detroit concert media cache. */
export async function removeDetroitOfflineCache(
  deps?: Pick<DetroitOfflineDeps, 'cacheStorage'>,
  scope: { baseUrl: string; baseHref: string } = { baseUrl: import.meta.env.BASE_URL, baseHref: globalThis.location?.href ?? 'http://localhost/' },
): Promise<boolean> {
  const store = deps?.cacheStorage ?? defaultCacheStorage();
  try {
    return await store?.delete(concertMediaCacheName(scopeOf(scope.baseUrl, scope.baseHref))) ?? false;
  } catch {
    return false;
  }
}
