/// <reference lib="webworker" />

import {
  CONCERT_MEDIA_CACHE_NAME, EDITOR_SHELL_PATH, PWA_CACHE_PREFIX, XR_SHELL_PATH, XR_TRACK_PATH,
  htmlAssetReferences, isDetroitAudioAssetPath, isHtmlNavigation, networkFirstNavigation,
  serveCachedAudioResponse,
} from './swLogic';

declare const STAGEFORGE_PWA: {
  cacheName: string;
  xrPrecache: string[];
  editorPrecache: string[];
};

const worker = self as unknown as ServiceWorkerGlobalScope;
const scope = new URL(worker.registration.scope);
const cacheName = STAGEFORGE_PWA.cacheName;
const scopedUrl = (path: string) => new URL(path, scope).href;
const xrUrl = new URL(XR_SHELL_PATH, scope);
const xrShell = xrUrl.href;
const editorShell = scopedUrl(EDITOR_SHELL_PATH);
const track = scopedUrl(XR_TRACK_PATH);
const xrPrecache = STAGEFORGE_PWA.xrPrecache.map(scopedUrl);
const precache = new Set([...xrPrecache, ...STAGEFORGE_PWA.editorPrecache.map(scopedUrl)]);

worker.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const requests = Array.from(precache, (url) => new Request(url, { cache: 'reload', redirect: 'error' }));
    try {
      if (typeof cache.put === 'function') {
        let cursor = 0;
        let failed = false;
        // Keep background precache <= 5 sockets (< Chromium's 6-socket HTTP/1.1 pool) so a foreground socket stays free.
        const concurrency = Math.min(5, requests.length);
        // The body is still streaming when fetch resolves, so a retry has to cover the cache write too.
        const store = async (req: Request) => {
          const response = await fetch(req);
          if (!response.ok || response.type === 'opaqueredirect') {
            throw new Error(`Precache failed for ${req.url}: ${response.status}`);
          }
          if (!failed) await cache.put(req, response);
        };
        await Promise.all(Array.from({ length: concurrency }, async () => {
          while (!failed && cursor < requests.length) {
            const req = requests[cursor++];
            try {
              // One retry: a single dropped connection on a weak link must not cost the whole offline install.
              await store(req).catch((err) => {
                if (failed) throw err;
                return store(req);
              });
            } catch (err) {
              failed = true;
              throw err;
            }
          }
        }));
      } else {
        await cache.addAll(requests);
      }
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
    await worker.skipWaiting();
  })());
});

worker.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter((name) => name.startsWith(PWA_CACHE_PREFIX) && name !== cacheName);
    await Promise.all(obsolete.map((name) => caches.delete(name)));
    await worker.clients.claim();
  })());
});

worker.addEventListener('message', (event) => {
  const port = event.ports[0];
  if (!port || event.data?.type !== 'stageforge-pwa-status') return;
  event.waitUntil((async () => {
    const entries = await Promise.all(xrPrecache.map((url) => caches.match(url, { cacheName })));
    port.postMessage({ type: 'stageforge-pwa-status', ready: entries.every(Boolean) });
  })());
});

async function cacheXrShell(response: Response, cache: Promise<Cache | undefined>): Promise<void> {
  const active = await cache;
  if (!active) return;
  const html = await response.clone().text();
  const references = htmlAssetReferences(html);
  // A navigation can receive the next deployment before its worker finishes installing.
  if (!references.length || !references.every((href) => precache.has(new URL(href, xrShell).href))) return;
  await active.put(xrShell, response);
}

async function cacheFirst(request: Request): Promise<Response> {
  const cached = await caches.match(request, { cacheName });
  if (!cached) return fetch(request);
  if (request.url === track) {
    return serveCachedAudioResponse(cached, request);
  }
  return cached;
}

async function concertMediaCacheFirst(request: Request, canonicalUrl: string): Promise<Response> {
  const cached = await caches.match(canonicalUrl, { cacheName: CONCERT_MEDIA_CACHE_NAME });
  if (!cached) {
    // Strictly on-demand: never write-through unrequested tracks or cache 206 partial responses.
    return fetch(request);
  }
  return serveCachedAudioResponse(cached, request);
}

worker.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  if (isHtmlNavigation(request)) {
    if (url.searchParams.has('no-sw') && url.searchParams.get('sw-reset') !== '1') return;
    const isXr = url.pathname === xrUrl.pathname;
    // Hold the current cache handle before fetching so a late response cannot reopen a retired cache.
    const cache = isXr ? caches.has(cacheName)
      .then((present) => present ? caches.open(cacheName) : undefined)
      .catch(() => undefined) : undefined;
    let refresh: Promise<void> | undefined;
    const navigation = networkFirstNavigation(
      request,
      () => caches.match(isXr ? xrShell : editorShell, { cacheName }),
      {
        onFresh(response) {
          if (cache && response.status === 200 && !response.redirected &&
              response.headers.get('content-type')?.includes('text/html')) {
            refresh = cacheXrShell(response.clone(), cache).catch(() => {});
          }
        },
      },
    );
    event.respondWith(navigation);
    event.waitUntil(navigation.then(() => refresh));
    return;
  }

  const assetPath = url.pathname.slice(scope.pathname.length);
  if (isDetroitAudioAssetPath(assetPath)) {
    event.respondWith(concertMediaCacheFirst(request, new URL(assetPath, scope).href));
    return;
  }
  if (precache.has(url.href) || /^assets\/.+-[\w-]{8,}\.[\w.]+$/.test(assetPath)) {
    event.respondWith(cacheFirst(request));
  }
});
