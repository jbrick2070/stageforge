import { DETROIT_CONCERT_ACTS, DETROIT_CONCERT_AUDIO_DIR, DETROIT_CONCERT_ID, parseConcertUrlParams } from '../data/concertSetlist';
import type { ParsedConcertParams } from '../data/concertSetlist';
import { CONCERT_MEDIA_CACHE_NAME } from '../pwa/swLogic';

export const OFFLINE_SIGNAL_TOWER_NOTICE = "You're offline, so here is Signal Tower. Detroit needs a connection the first time.";

/** True when the address names a show (`?show=`, `?concert=`) or a visitor's own stage (`?walk=`). */
export function addressNamesShow(search: string): boolean {
  const params = new URLSearchParams(search);
  return (params.get('show') ?? '').trim() !== '' || (params.get('concert') ?? '').trim() !== '' || params.has('walk');
}

/**
 * Which show the headset page opens. A named show or a visitor's own stage behaves as before.
 * A plain address opens Detroit, at the act in `?act=` or Act 1.
 */
export function resolveFrontDoor(search: string, isCustom: boolean): ParsedConcertParams & { readonly plain: boolean } {
  const plain = !isCustom && !addressNamesShow(search);
  if (!plain) return { ...parseConcertUrlParams(search), plain: false };
  const params = new URLSearchParams(search);
  params.set('concert', 'detroit');
  return { ...parseConcertUrlParams(params.toString()), plain: true };
}

/** A plain address with no connection and no saved Act 1 music opens Signal Tower instead. */
export function needsOfflineFallback(plain: boolean, online: boolean, act1Saved: boolean): boolean {
  return plain && !online && !act1Saved;
}

/** Cheap check of the saved concert music for Act 1. Only call it when offline. The desktop app carries the music. */
export async function isDetroitAct1Saved(baseUrl: string, baseHref: string): Promise<boolean> {
  try {
    if (new URL(baseHref).protocol === 'stageforge:') return true;
    if (typeof caches === 'undefined') return false;
    const url = new URL(`${DETROIT_CONCERT_AUDIO_DIR}${DETROIT_CONCERT_ACTS[0].file}`, new URL(baseUrl, baseHref)).href;
    return Boolean(await caches.match(url, { cacheName: CONCERT_MEDIA_CACHE_NAME }));
  } catch {
    return false;
  }
}

/** True when this show gets house lights: Detroit Act 1 only. */
export function hasHouseLights(isCustom: boolean, showId: string, actIndex: number): boolean {
  return !isCustom && showId === DETROIT_CONCERT_ID && actIndex === 0;
}
