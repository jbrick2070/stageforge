import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build, createServer } from 'vite';
import { generateKillSwitchWorker } from '../scripts/xr2-pwa.mjs';

const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
test.after(() => loader.close());
const {
  concertMediaCacheName, scopedPwaCacheName, scopedPwaCachePrefix, sliceAudioRange,
} = await loader.ssrLoadModule('/src/pwa/swLogic.ts');
const { LEGACY_CONCERT_MEDIA_CACHE_NAME, purgeLegacyScopeEntries } = await loader.ssrLoadModule('/src/pwa/swLegacy.ts');

const ORIGIN = 'https://stageforge.example';
const A = `${ORIGIN}/a/`;
const B = `${ORIGIN}/b/`;
const NESTED = `${ORIGIN}/a/b/`;
const HASH = 'f'.repeat(64);
const TRACK = 'demo/detroit/01-intro.mp3';

/** Minimal CacheStorage that keys entries by URL like the real one does for GET requests. */
function fakeCacheStorage() {
  const buckets = new Map();
  const bucket = (name) => {
    if (!buckets.has(name)) buckets.set(name, new Map());
    const entries = buckets.get(name);
    const url = (request) => (typeof request === 'string' ? request : request.url);
    return {
      async keys() { return [...entries.keys()].map((href) => new Request(href)); },
      async match(request) { return entries.get(url(request))?.clone(); },
      async put(request, response) { entries.set(url(request), response); },
      async delete(request) { return entries.delete(url(request)); },
    };
  };
  return {
    buckets,
    async keys() { return [...buckets.keys()]; },
    async has(name) { return buckets.has(name); },
    async open(name) { return bucket(name); },
    async delete(name) { return buckets.delete(name); },
    async match(request, options) { return options?.cacheName ? bucket(options.cacheName).match(request) : undefined; },
  };
}

async function seedLegacy(store) {
  const shell = await store.open(`stageforge-pwa-${HASH}`);
  const concert = await store.open(LEGACY_CONCERT_MEDIA_CACHE_NAME);
  for (const scope of [A, B, NESTED]) {
    await shell.put(scope + 'index.html', new Response('shell'));
    await shell.put(scope + 'assets/app.js', new Response('js'));
    await concert.put(scope + TRACK, new Response('audio'));
  }
}

test('W1 cache names are scoped to the normalized registration path', () => {
  assert.equal(scopedPwaCacheName(A, `stageforge-pwa-${HASH}`), scopedPwaCacheName(`${ORIGIN}/a`, `stageforge-pwa-${HASH}`));
  assert.notEqual(scopedPwaCacheName(A, 'stageforge-pwa-x'), scopedPwaCacheName(B, 'stageforge-pwa-x'));
  assert.notEqual(concertMediaCacheName(A), concertMediaCacheName(B));
  // A nested scope's names never start with the parent's prefix.
  assert.equal(scopedPwaCacheName(NESTED, 'stageforge-pwa-x').startsWith(scopedPwaCachePrefix(A)), false);
  assert.equal(concertMediaCacheName(NESTED).startsWith(concertMediaCacheName(A) + ':'), false);
});

test('W1 legacy purge migrates and removes only the matching scope', async () => {
  const store = fakeCacheStorage();
  await seedLegacy(store);
  await purgeLegacyScopeEntries(store, A, { migrate: true });

  const migrated = await store.open(concertMediaCacheName(A));
  assert.deepEqual((await migrated.keys()).map((request) => request.url), [A + TRACK]);
  const legacyConcert = await store.open(LEGACY_CONCERT_MEDIA_CACHE_NAME);
  assert.deepEqual((await legacyConcert.keys()).map((request) => request.url).sort(), [NESTED + TRACK, B + TRACK]);
  const legacyShell = await store.open(`stageforge-pwa-${HASH}`);
  // The nested deployment (/a/b/) has its own shell, so its index and assets survive its parent's purge.
  assert.deepEqual((await legacyShell.keys()).map((request) => request.url).sort(),
    [NESTED + 'assets/app.js', NESTED + 'index.html', B + 'assets/app.js', B + 'index.html']);

  await purgeLegacyScopeEntries(store, B, { migrate: false });
  await purgeLegacyScopeEntries(store, NESTED, { migrate: true });
  assert.equal(await store.has(`stageforge-pwa-${HASH}`), false, 'empty legacy cache is removed');
  assert.equal(await store.has(LEGACY_CONCERT_MEDIA_CACHE_NAME), false);
  assert.equal(await store.has(concertMediaCacheName(B)), false, 'reset never migrates');
  assert.ok(await store.has(concertMediaCacheName(NESTED)));
});

async function compiledWorker() {
  const result = await build({
    configFile: false, publicDir: false, logLevel: 'error',
    build: { write: false, target: 'es2022', minify: false, lib: { entry: 'src/pwa/sw.ts', formats: ['iife'], name: 'W' } },
  });
  return [result].flat().flatMap(({ output }) => output)[0].code;
}

function runWorker(source, scope, store, extra = {}) {
  const listeners = new Map();
  const self = {
    registration: { scope, unregister: async () => {} },
    clients: { matchAll: async () => [], claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (type, fn) => listeners.set(type, fn),
  };
  runInNewContext(source, {
    self, caches: store, Request, URL, AbortController, Headers, Response, TransformStream, setTimeout, clearTimeout,
    console, ...extra,
  }, { filename: 'sw.js' });
  return (type) => new Promise((resolve, reject) => {
    const event = { waitUntil: (promise) => promise.then(resolve, reject) };
    listeners.get(type)(event);
  });
}

test('W1 two deployments on one origin: updating then resetting A leaves B offline-capable', async () => {
  const code = await compiledWorker();
  const worker = (build) => `const STAGEFORGE_PWA = ${JSON.stringify({ cacheName: `stageforge-pwa-${build}`, xrPrecache: ['xr-show.html'], editorPrecache: [] })};\n${code}`;
  const store = fakeCacheStorage();
  await seedLegacy(store);
  const fetchOk = async () => new Response('x', { status: 200 });

  for (const [scope, build] of [[A, '1'.repeat(64)], [B, '2'.repeat(64)]]) {
    const dispatch = runWorker(worker(build), scope, store, { fetch: fetchOk });
    await dispatch('install');
    await dispatch('activate');
  }
  assert.ok(await store.has(scopedPwaCacheName(A, 'stageforge-pwa-' + '1'.repeat(64))));
  assert.ok(await store.has(scopedPwaCacheName(B, 'stageforge-pwa-' + '2'.repeat(64))));
  assert.ok(await store.has(concertMediaCacheName(A)), 'A migrated its legacy track');
  assert.ok(await store.has(concertMediaCacheName(B)), 'B migrated its legacy track');
  assert.deepEqual((await (await store.open(`stageforge-pwa-${HASH}`)).keys()).map((request) => request.url).sort(),
    [NESTED + 'assets/app.js', NESTED + 'index.html'], 'only the nested deployment keeps legacy shell entries');

  // Update A: its old generation goes, B's cache stays.
  const update = runWorker(worker('3'.repeat(64)), A, store, { fetch: fetchOk });
  await update('install');
  await update('activate');
  assert.equal(await store.has(scopedPwaCacheName(A, 'stageforge-pwa-' + '1'.repeat(64))), false);
  assert.ok(await store.has(scopedPwaCacheName(B, 'stageforge-pwa-' + '2'.repeat(64))));

  // Retire A with the kill switch: B's shell and concert media still open offline.
  const kill = runWorker(generateKillSwitchWorker(), A, store);
  await kill('activate');
  assert.equal(await store.has(scopedPwaCacheName(A, 'stageforge-pwa-' + '3'.repeat(64))), false);
  assert.equal(await store.has(concertMediaCacheName(A)), false);
  const b = await store.match(B + 'xr-show.html', { cacheName: scopedPwaCacheName(B, 'stageforge-pwa-' + '2'.repeat(64)) });
  assert.equal(await b.text(), 'x');
  assert.equal((await store.match(B + TRACK, { cacheName: concertMediaCacheName(B) })).status, 200);
});

test('W1 kill switch removes only matching legacy entries', async () => {
  const store = fakeCacheStorage();
  await seedLegacy(store);
  await runWorker(generateKillSwitchWorker(), A, store)('activate');
  const urls = async (name) => (await (await store.open(name)).keys()).map((request) => request.url).sort();
  assert.deepEqual(await urls(`stageforge-pwa-${HASH}`), [NESTED + 'assets/app.js', NESTED + 'index.html', B + 'assets/app.js', B + 'index.html']);
  assert.deepEqual(await urls(LEGACY_CONCERT_MEDIA_CACHE_NAME), [NESTED + TRACK, B + TRACK]);
});

test('W2 range responses keep exact semantics through the blob path', async () => {
  const bytes = Uint8Array.from({ length: 4096 }, (_, index) => index % 251);
  const entry = () => new Response(bytes, { headers: { 'Content-Type': 'audio/mpeg', ETag: '"v1"', 'Content-Encoding': 'gzip' } });
  const slice = async (range) => {
    const response = await sliceAudioRange(entry(), range);
    return [response, new Uint8Array(await response.arrayBuffer())];
  };
  let [response, body] = await slice('bytes=10-19');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 10-19/4096');
  assert.equal(response.headers.get('content-length'), '10');
  assert.equal(response.headers.get('content-encoding'), null);
  assert.equal(response.headers.get('etag'), '"v1"');
  assert.deepEqual([...body], [...bytes.subarray(10, 20)]);
  [response, body] = await slice('bytes=-16');
  assert.equal(response.headers.get('content-range'), 'bytes 4080-4095/4096');
  assert.deepEqual([...body], [...bytes.subarray(4080)]);
  [response, body] = await slice('bytes=4090-99999');
  assert.equal(response.headers.get('content-range'), 'bytes 4090-4095/4096');
  [response, body] = await slice('bytes=4096-');
  assert.equal(response.status, 416);
  assert.equal(response.headers.get('content-range'), 'bytes */4096');
  assert.equal(body.byteLength, 0);
});

test('W2 small seeks never materialize the whole entry as an ArrayBuffer', async () => {
  const size = 64 * 1024 * 1024;
  const blob = new Blob([new Uint8Array(size)]);
  let slices = 0;
  const counting = new Proxy(blob, {
    get(target, key) {
      if (key === 'slice') return (...args) => { slices++; return target.slice(...args); };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  // Chromium returns a lazily backed blob from a cache hit; arrayBuffer() would copy the full entry.
  const entry = () => {
    const response = new Response(null, { headers: { 'Content-Type': 'audio/mpeg' } });
    Object.defineProperties(response, {
      blob: { value: async () => counting },
      arrayBuffer: { value: async () => assert.fail('full-entry arrayBuffer() must not be used for a range') },
    });
    return response;
  };
  for (let index = 0; index < 50; index++) {
    const start = (index * 7919) % (size - 4096);
    const response = await sliceAudioRange(entry(), `bytes=${start}-${start + 1023}`);
    assert.equal(response.status, 206);
    assert.equal((await response.arrayBuffer()).byteLength, 1024);
  }
  assert.equal(slices, 50);
});
