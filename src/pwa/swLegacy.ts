import { concertMediaCacheName, isDetroitAudioAssetPath } from './swLogic';

/** Pre-scoping concert media cache, shared by every deployment on an origin. Only read to migrate. */
export const LEGACY_CONCERT_MEDIA_CACHE_NAME = 'stageforge-concert-media-v1';
/** Pre-scoping shell caches were `stageforge-pwa-<64 hex>` with no scope segment. */
export const LEGACY_PWA_CACHE_RE = /^stageforge-pwa-[0-9a-f]{64}$/;
const SHELL_ROOT_RE = /^(.+\/)(?:index|xr-show)\.html$/;

/**
 * Remove only this scope's entries from the shared legacy caches (kept out of `swLogic` so the XR startup closure
 * never loads it). A deployment nested below this scope owns its own shell (`<scope>b/index.html`), so every entry
 * under such a root is left alone. Detroit tracks that match the scope's exact track path are copied into the scoped
 * concert cache first when `migrate` is set.
 */
export async function purgeLegacyScopeEntries(
  store: CacheStorage,
  scopeHref: string,
  { migrate }: { migrate: boolean },
): Promise<void> {
  const scopePath = new URL(scopeHref).pathname;
  for (const name of await store.keys()) {
    const isConcert = name === LEGACY_CONCERT_MEDIA_CACHE_NAME;
    if (!isConcert && !LEGACY_PWA_CACHE_RE.test(name)) continue;
    const legacy = await store.open(name);
    const owned = (await legacy.keys()).filter((request) => request.url.startsWith(scopeHref));
    const relativeOf = (request: Request) => new URL(request.url).pathname.slice(scopePath.length);
    const nestedRoots = owned.map((request) => SHELL_ROOT_RE.exec(relativeOf(request))?.[1]).filter((root): root is string => !!root);
    for (const request of owned) {
      const relative = relativeOf(request);
      if (nestedRoots.some((root) => relative.startsWith(root))) continue;
      if (isConcert) {
        if (!isDetroitAudioAssetPath(relative)) continue;
        if (migrate) {
          const entry = await legacy.match(request);
          if (entry?.status === 200) await (await store.open(concertMediaCacheName(scopeHref))).put(request, entry);
        }
      }
      await legacy.delete(request);
    }
    if ((await legacy.keys()).length === 0) await store.delete(name);
  }
}
