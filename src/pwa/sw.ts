/// <reference lib="webworker" />

import {
  EDITOR_SHELL_PATH, XR_SHELL_PATH, XR_TRACK_PATH,
  concertMediaCacheName, htmlAssetReferences, isDetroitAudioAssetPath, isHtmlNavigation, networkFirstNavigation,
  scopedPwaCacheName, scopedPwaCachePrefix, serveCachedAudioResponse,
} from './swLogic';
import { purgeLegacyScopeEntries } from './swLegacy';

declare const STAGEFORGE_PWA: {
  cacheName: string;
  xrPrecache: string[];
  editorPrecache: string[];
};

const worker = self as unknown as ServiceWorkerGlobalScope;
const scope = new URL(worker.registration.scope);
// Cache storage is shared by every deployment on this origin, so every name carries this registration's path.
const cacheName = scopedPwaCacheName(scope.href, STAGEFORGE_PWA.cacheName);
const cachePrefix = scopedPwaCachePrefix(scope.href);
const concertCacheName = concertMediaCacheName(scope.href);
const scopedUrl = (path: string) => new URL(path, scope).href;
const xrUrl = new URL(XR_SHELL_PATH, scope);
const xrShell = xrUrl.href;
const editorShell = scopedUrl(EDITOR_SHELL_PATH);
const track = scopedUrl(XR_TRACK_PATH);
const xrPrecache = STAGEFORGE_PWA.xrPrecache.map(scopedUrl);
const precache = new Set([...xrPrecache, ...STAGEFORGE_PWA.editorPrecache.map(scopedUrl)]);
const PRECACHE_IDLE_TIMEOUT_MS = 8000;

async function storePrecacheEntry(cache: Cache, request: Request, installSignal: AbortSignal) {
  installSignal.throwIfAborted();
  const attempt = new AbortController();
  const abort = () => attempt.abort(installSignal.reason);
  installSignal.addEventListener('abort', abort, { once: true });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const progress = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => attempt.abort(new Error('Precache request timed out without progress')), PRECACHE_IDLE_TIMEOUT_MS);
  };
  progress();
  try {
    const response = await fetch(request, { signal: attempt.signal });
    try {
      if (!response.ok || response.type === 'opaqueredirect') throw new Error(`HTTP ${response.status}`);
      attempt.signal.throwIfAborted();
      progress();
      if (!response.body) {
        await cache.put(request, response);
        return;
      }
      const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, stream) {
          if (chunk.byteLength) progress();
          stream.enqueue(chunk);
        },
      }));
      const headers = new Headers(response.headers);
      if (headers.has('content-encoding')) {
        // Fetch already decoded the stream before it reached the worker.
        headers.delete('content-encoding');
        headers.delete('content-length');
      }
      await cache.put(request, new Response(body, { headers, status: response.status, statusText: response.statusText }));
    } catch (error) {
      attempt.abort(error);
      if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
      throw error;
    }
  } finally {
    clearTimeout(timeout);
    installSignal.removeEventListener('abort', abort);
  }
}

async function installPrecache() {
  // A rollback can install the same generation that is still serving existing clients.
  const alreadyPresent = await caches.has(cacheName);
  try {
    const cache = await caches.open(cacheName);
    const requests = Array.from(precache, (url) => new Request(url, { cache: 'reload', redirect: 'error' }));
    const install = new AbortController();
    let cursor = 0;
    let failure: Error | undefined;
    // Keep one of Chromium's six HTTP/1.1 sockets free for foreground requests.
    await Promise.all(Array.from({ length: Math.min(5, requests.length) }, async () => {
      while (!failure && cursor < requests.length) {
        const request = requests[cursor++];
        try {
          if (alreadyPresent && await cache.match(request)) continue;
          await storePrecacheEntry(cache, request, install.signal).catch((error) => {
            if (failure) throw error;
            return storePrecacheEntry(cache, request, install.signal);
          });
        } catch (error) {
          if (!failure) {
            failure = new Error(`Precache failed for ${request.url}: ${error}`, { cause: error });
            install.abort();
          }
        }
      }
    }));
    if (failure) throw failure;
  } catch (error) {
    if (!alreadyPresent) await caches.delete(cacheName).catch(() => {});
    throw error;
  }
}

worker.addEventListener('install', (event) => {
  // The browser activates an initial worker automatically. Updates wait for the old clients to close.
  event.waitUntil(installPrecache().catch(async (error) => {
    console.error('[StageForge PWA] Install failed', error);
    try {
      const clients = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (client.url.startsWith(scope.href)) {
          client.postMessage({ type: 'stageforge-pwa-install-error', error: String(error) });
        }
      }
    } catch { /* Worker shutdown can prevent delivery to the page. */ }
    throw error;
  }));
});

worker.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter((name) => name.startsWith(cachePrefix) && name !== cacheName);
    await Promise.all(obsolete.map((name) => caches.delete(name)));
    // Legacy caches were origin-wide: take over only this scope's entries and leave other deployments intact.
    await purgeLegacyScopeEntries(caches, scope.href, { migrate: true })
      .catch((error) => console.warn('[StageForge PWA] Legacy cache migration failed', error));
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

async function versionedNavigation(request: Request, shell: string): Promise<Response> {
  const fallback = () => caches.match(shell, { cacheName });
  return networkFirstNavigation(request, fallback, {
    async fetch(input, options) {
      const response = await fetch(input, options);
      if (response.status !== 200 || response.redirected ||
          !response.headers.get('content-type')?.includes('text/html')) return response;
      // Keep new tabs on the controlling generation when the server publishes a different shell.
      const references = htmlAssetReferences(await response.clone().text());
      if (references.some((href) => !precache.has(new URL(href, shell).href))) {
        return await fallback() ?? response;
      }
      return response;
    },
  });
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
  const cached = await caches.match(canonicalUrl, { cacheName: concertCacheName });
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
    // Recovery must reach the deployed shell even when this generation is broken.
    if (url.searchParams.has('no-sw') || url.searchParams.get('sw-reset') === '1') return;
    const isXr = url.pathname === xrUrl.pathname;
    event.respondWith(versionedNavigation(request, isXr ? xrShell : editorShell));
    return;
  }

  const assetPath = url.pathname.slice(scope.pathname.length);
  if (isDetroitAudioAssetPath(assetPath)) {
    if (request.cache === 'reload') return; // The explicit downloader must be able to replace corrupt entries.
    event.respondWith(concertMediaCacheFirst(request, new URL(assetPath, scope).href));
    return;
  }
  if (precache.has(url.href) || /^assets\/.+-[\w-]{8,}\.[\w.]+$/.test(assetPath)) {
    event.respondWith(cacheFirst(request));
  }
});
