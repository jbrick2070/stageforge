import { clampConcertActIndex, DETROIT_CONCERT_ACTS, DETROIT_CONCERT_AUDIO_DIR, DETROIT_CONCERT_ID, parseConcertUrlParams } from '../data/concertSetlist';
import type { ParsedConcertParams } from '../data/concertSetlist';
import { concertMediaCacheName } from '../pwa/swLogic';

export const OFFLINE_SIGNAL_TOWER_NOTICE = "You're offline, so here is Signal Tower. Detroit needs a connection the first time.";
export const UNREACHABLE_SIGNAL_TOWER_NOTICE = "Couldn't reach Detroit's music, so here is Signal Tower. Detroit needs a connection the first time.";
/** Limit waiting for the first response headers on an uncached plain front-door load (dead Wi-Fi / captive portal). */
export const FRONT_DOOR_RESPONSE_TIMEOUT_MS = 4000;

/** True when the address names a show (`?show=`, `?concert=`) or a visitor's own stage (`?walk=`, `?build=`). */
export function addressNamesShow(search: string): boolean {
  const params = new URLSearchParams(search);
  return (params.get('show') ?? '').trim() !== ''
    || (params.get('concert') ?? '').trim() !== ''
    || params.has('walk')
    || params.has('build');
}

/**
 * Which show the headset page opens. A named show or a visitor's own stage behaves as before.
 * A plain address opens Detroit, at the act in `?act=` or Act 1.
 */
export function resolveFrontDoor(search: string, isCustom: boolean): ParsedConcertParams & { readonly plain: boolean } {
  const params = new URLSearchParams(search);
  if (params.has('build')) {
    params.delete('show');
    params.delete('concert');
    params.delete('act');
    return { ...parseConcertUrlParams(params.toString()), plain: false };
  }
  const plain = !isCustom && !addressNamesShow(search);
  if (!plain) return { ...parseConcertUrlParams(search), plain: false };
  params.set('concert', 'detroit');
  return { ...parseConcertUrlParams(params.toString()), plain: true };
}

/** A plain address with no connection and no saved Act music opens Signal Tower instead. */
export function needsOfflineFallback(plain: boolean, online: boolean, actSaved: boolean): boolean {
  return plain && !online && !actSaved;
}

function detroitActAudioUrl(baseUrl: string, baseHref: string, actIndex: number): string {
  const act = DETROIT_CONCERT_ACTS[clampConcertActIndex(actIndex)] ?? DETROIT_CONCERT_ACTS[0];
  return new URL(`${DETROIT_CONCERT_AUDIO_DIR}${act.file}`, new URL(baseUrl, baseHref)).href;
}

/** Cheap check of the saved concert music for the requested act (default Act 1). The desktop app carries the music. */
export async function isDetroitAct1Saved(baseUrl: string, baseHref: string, actIndex = 0): Promise<boolean> {
  try {
    if (new URL(baseHref).protocol === 'stageforge:') return true;
    if (typeof caches === 'undefined') return false;
    const url = detroitActAudioUrl(baseUrl, baseHref, actIndex);
    return Boolean(await caches.match(url, { cacheName: concertMediaCacheName(new URL(baseUrl, baseHref).href) }));
  } catch {
    return false;
  }
}

export interface FrontDoorAudioFetch {
  readonly response: Response;
  /** Detach the abort forwarder once the response body has been consumed or cancelled. */
  readonly release: () => void;
}

/**
 * Starts the plain front-door audio fetch with a bounded wait for the first response headers.
 * Returns the live Response (keeping outer abort forwarding active for body reads until `release()`)
 * when reachable audio headers arrive in time, or null on timeout, network failure, or captive-portal HTML.
 */
export async function fetchFrontDoorAudioResponse(
  baseUrl: string,
  baseHref: string,
  actIndex: number,
  signal?: AbortSignal,
  timeoutMs = FRONT_DOOR_RESPONSE_TIMEOUT_MS,
): Promise<FrontDoorAudioFetch | null> {
  if (signal?.aborted) return null;
  const ctrl = new AbortController();
  const forwardAbort = () => ctrl.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });
  const release = () => { signal?.removeEventListener('abort', forwardAbort); };
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const url = detroitActAudioUrl(baseUrl, baseHref, actIndex);
    const res = await fetch(url, { method: 'GET', redirect: 'error', signal: ctrl.signal });
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!res.ok || contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      void res.body?.cancel().catch(() => {});
      release();
      return null;
    }
    return { response: res, release };
  } catch {
    release();
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/** True when this show gets house lights: Detroit Act 1 only. */
export function hasHouseLights(isCustom: boolean, showId: string, actIndex: number): boolean {
  return !isCustom && showId === DETROIT_CONCERT_ID && actIndex === 0;
}
