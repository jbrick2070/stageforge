import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const {
  NETWORK_NAVIGATION_TIMEOUT_MS, PWA_CACHE_PREFIX, htmlAssetReferences, scopedPwaCacheName,
  isHtmlNavigation, networkFirstNavigation, sliceAudioRange,
} = await loader.ssrLoadModule('/src/pwa/swLogic.ts');
const { shouldRegisterPwa } = await loader.ssrLoadModule('/src/pwa/register.ts');
test.after(() => loader.close());

function workerEvents(source, self, caches, extraGlobals = {}) {
  const listeners = new Map();
  self.addEventListener = (event, listener) => listeners.set(event, listener);
  runInNewContext(source, {
    self, caches, Request, URL, AbortController, Headers, Response, TransformStream, setTimeout, clearTimeout, ...extraGlobals,
  }, { filename: 'sw.js' });
  return (event) => new Promise((resolve) => listeners.get(event)({ waitUntil: resolve }));
}

test('production builds emit a relative manifest and scoped precache under /stageforge/, / and ./', async (t) => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  });
  const output = await mkdtemp(join(tmpdir(), 'stageforge-pwa-unit-'));
  t.after(() => rm(output, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const [index, base] of ['/stageforge/', '/', './'].entries()) {
    const outDir = join(output, String(index));
    await build({ base, logLevel: 'error', build: { outDir } });
    const xrManifest = JSON.parse(await readFile(join(outDir, 'manifest.webmanifest'), 'utf8'));
    assert.deepEqual(
      [xrManifest.id, xrManifest.start_url, xrManifest.scope, xrManifest.display, xrManifest.name, xrManifest.short_name],
      ['./xr-show.html', './xr-show.html', './', 'standalone', 'StageForge 3D · XR Show', 'StageForge XR'],
    );
    assert.deepEqual(xrManifest.icons.filter(({ type }) => type === 'image/png').map(({ sizes }) => sizes).sort(),
      ['192x192', '512x512']);

    const studioManifest = JSON.parse(await readFile(join(outDir, 'studio.webmanifest'), 'utf8'));
    assert.deepEqual(
      [studioManifest.id, studioManifest.start_url, studioManifest.scope, studioManifest.display, studioManifest.name, studioManifest.short_name],
      ['./index.html', './', './', 'standalone', 'StageForge 3D', 'StageForge'],
    );
    assert.notEqual(studioManifest.id, xrManifest.id);
    assert.notEqual(studioManifest.start_url, xrManifest.start_url);
    assert.deepEqual(studioManifest.icons, xrManifest.icons);

    const scope = new URL(base, 'https://stageforge.example/').href;
    const source = await readFile(join(outDir, 'sw.js'), 'utf8');
    const settings = JSON.parse(/^const STAGEFORGE_PWA = (.+);/m.exec(source)[1]);
    assert.match(settings.cacheName, /^stageforge-pwa-[0-9a-f]{64}$/);
    const paths = [...settings.xrPrecache, ...settings.editorPrecache];
    assert.ok(!settings.xrPrecache.some(path => /(?:^|\/)(?:models\/gear\/|gearModels-[^/]+\.js)/.test(path)));
    assert.ok(!settings.xrPrecache.some(path => /(?:^|\/)models\/humans\//.test(path)));
    assert.ok(!settings.xrPrecache.some(path => path.startsWith('kits/')), 'starter kit pictures stay out of headset precache');
    assert.ok(settings.xrPrecache.some(path => /(?:^|\/)stageDetail-[^/]+\.js$/.test(path)), 'stageDetail lazy chunk must be in xrPrecache');
    assert.ok(settings.xrPrecache.some(path => /(?:^|\/)easyShare-[^/]+\.js$/.test(path)), 'easyShare lazy chunk must be in xrPrecache');
    assert.ok(settings.xrPrecache.some(path => /(?:^|\/)xrStageBuild-[^/]+\.js$/.test(path)), 'xrStageBuild lazy chunk must be in xrPrecache');
    for (const kit of [
      'kits/club.webp', 'kits/festival.webp', 'kits/laser-dome.webp', 'kits/empty.webp',
      'kits/catwalk.webp', 'kits/towers.webp', 'kits/deep-sea.webp', 'kits/gate.webp', 'kits/detroit.webp',
      'kits/layout-celestial-harbor.webp', 'kits/layout-amber-room.webp', 'kits/layout-grid-tunnel.webp',
      'kits/layout-kelp-forest.webp', 'kits/layout-drum-cage.webp', 'kits/layout-prize-night.webp',
      'kits/layout-strings-in-the-round.webp', 'kits/layout-mirror-booths.webp', 'kits/layout-skyline.webp',
      'kits/layout-candlelight-ensemble.webp', 'kits/layout-theatre-in-three-parts.webp', 'kits/layout-runway-loop.webp',
    ]) {
      assert.ok(settings.editorPrecache.includes(kit), `editorPrecache must include ${kit}`);
    }
    assert.equal(new Set(paths).size, paths.length);
    assert.ok(paths.every((path) => !/^\/|^[\w-]+:/.test(path)));
    assert.ok(settings.editorPrecache.some((path) => /\/StageDesigner-/.test(path)), 'Studio-only authoring panel belongs in the editor precache');
    for (const path of paths) assert.ok((await stat(join(outDir, path))).isFile(), path);
    for (const file of [
      'xr-show.html', 'manifest.webmanifest', 'studio.webmanifest',
      'demo/track.json', 'demo/track.mp3', 'fonts/fonts.css', 'favicon.svg',
    ]) {
      assert.ok(settings.xrPrecache.includes(file), file);
    }
    for (const manifest of [xrManifest, studioManifest]) {
      for (const { src } of manifest.icons) {
        assert.ok(src.startsWith('./'));
        assert.ok(settings.xrPrecache.includes(src.slice(2)), src);
      }
    }

    const requests = [];
    let skipped = false;
    const dispatch = workerEvents(source, {
      registration: { scope },
      skipWaiting: async () => { skipped = true; },
    }, {
      async has() { return false; },
      async open(name) {
        assert.equal(name, scopedPwaCacheName(scope, settings.cacheName));
        return { put: async (request) => { requests.push(request.url); } };
      },
    }, {
      fetch: async () => ({ ok: true, status: 200, type: 'basic' }),
    });
    await dispatch('install');
    assert.equal(skipped, false);
    assert.deepEqual(requests.sort(), paths.map((path) => scope + path).sort());
    assert.ok(paths.every(path => !path.startsWith('demo/detroit/')));

    for (const [shell, expectedManifest, otherManifest] of [
      ['xr-show.html', 'manifest.webmanifest', 'studio.webmanifest'],
      ['index.html', 'studio.webmanifest', 'manifest.webmanifest'],
    ]) {
      const html = await readFile(join(outDir, shell), 'utf8');
      const references = htmlAssetReferences(html);
      const assets = references.filter((url) => url.startsWith(base + 'assets/'));
      assert.ok(assets.some((url) => url.endsWith('.js')));
      assert.ok(assets.some((url) => url.endsWith('.css')));
      assert.ok(references.includes(base + expectedManifest), `${shell} must link ${expectedManifest}`);
      assert.equal(references.includes(base + otherManifest), false, `${shell} must not link ${otherManifest}`);
      for (const ref of references) assert.ok(requests.includes(new URL(ref, scope).href), ref);
    }

    // XR startup diet + offline custom-walk guarantee:
    // 1) Static xr-show.html startup chunks must NOT carry JSON Schemas ($defs / show-v*.schema.json).
    const schemaMarkerRe = /(?:["']?\$defs["']?\s*:|show-v(?:1|20|21)\.schema\.json)/;
    const xrHtml = await readFile(join(outDir, 'xr-show.html'), 'utf8');
    const xrStaticJs = htmlAssetReferences(xrHtml)
      .map((url) => url.startsWith(base) ? url.slice(base.length) : url)
      .filter((rel) => rel.endsWith('.js'));
    assert.ok(xrStaticJs.length > 0);
    for (const rel of xrStaticJs) {
      const code = await readFile(join(outDir, rel), 'utf8');
      assert.equal(schemaMarkerRe.test(code), false, `XR static chunk unexpectedly bundles show schemas: ${rel}`);
    }
    // 2) Service worker xrPrecache MUST still include the deferred verifier + schema closure for offline custom walks.
    let precachesDeferredSchema = false;
    for (const rel of settings.xrPrecache.filter((file) => file.endsWith('.js'))) {
      const code = await readFile(join(outDir, rel), 'utf8');
      if (schemaMarkerRe.test(code)) {
        precachesDeferredSchema = true;
        break;
      }
    }
    assert.equal(precachesDeferredSchema, true, 'xrPrecache must retain the deferred custom-walk schema validator for offline custom walks');

    // 3) Custom user GLB parser & GLTFLoader MUST stay out of static startup HTML closures while remaining in xrPrecache for cold offline XR bundle walks!
    const glbParserMarkerRe = /SF_material_fallback/;
    const gltfLoaderMarkerRe = /THREE\.GLTFLoader/;
    for (const shellName of ['xr-show.html', 'index.html']) {
      const shellHtml = await readFile(join(outDir, shellName), 'utf8');
      const staticJs = htmlAssetReferences(shellHtml)
        .map((url) => url.startsWith(base) ? url.slice(base.length) : url)
        .filter((rel) => rel.endsWith('.js'));
      for (const rel of staticJs) {
        const code = await readFile(join(outDir, rel), 'utf8');
        assert.ok(!code.includes('Invalid gear housing mesh'), shellName + ' bundled the gear loader at startup');
        assert.equal(glbParserMarkerRe.test(code), false, `${shellName} static chunk unexpectedly bundles userGlbParse: ${rel}`);
        assert.equal(gltfLoaderMarkerRe.test(code), false, `${shellName} static chunk unexpectedly bundles GLTFLoader: ${rel}`);
      }
    }
    let precachesGlbParse = false;
    let precachesGltfLoader = false;
    for (const rel of settings.xrPrecache.filter((file) => file.endsWith('.js'))) {
      const code = await readFile(join(outDir, rel), 'utf8');
      assert.doesNotMatch(code, /models\/gear\/|Invalid gear housing mesh/);
      if (glbParserMarkerRe.test(code)) precachesGlbParse = true;
      if (gltfLoaderMarkerRe.test(code)) precachesGltfLoader = true;
    }
    assert.equal(precachesGlbParse, true, 'xrPrecache must retain userGlbParse for cold offline XR bundle walks');
    assert.equal(precachesGltfLoader, true, 'xrPrecache must retain GLTFLoader for cold offline XR bundle walks');

    if (index === 0) {
      const repeat = await build({ base, logLevel: 'error', build: { write: false } });
      assert.equal(repeat.output.find((item) => item.fileName === 'sw.js').source, source);

      // Verify bounded install concurrency (<= 5, strictly below Chromium's 6-socket HTTP/1.1 pool) and partial-cache deletion on failed fetch against fresh sw.js.
      let active = 0;
      let peak = 0;
      const stored = [];
      let deletedCache = null;
      let poolSkipped = false;
      const dispatchOk = workerEvents(
        source,
        { registration: { scope }, skipWaiting: async () => { poolSkipped = true; } },
        {
          async has() { return false; },
          async open(name) {
            assert.equal(name, scopedPwaCacheName(scope, settings.cacheName));
            return {
              put: async (req) => { stored.push(req.url); },
              addAll: async () => { assert.fail('Expected bounded cache.put pool when cache.put is available'); },
            };
          },
          async delete(name) { deletedCache = name; },
        },
        {
          fetch: async () => {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise((r) => setTimeout(r, 2));
            active -= 1;
            return { ok: true, status: 200, type: 'basic' };
          },
        },
      );
      await dispatchOk('install');
      assert.equal(poolSkipped, false, 'Ordinary updates must leave current clients on their active worker');
      assert.equal(deletedCache, null);
      assert.ok(peak <= 5, `Expected peak install fetch concurrency <= 5, got ${peak}`);
      assert.equal(stored.length, paths.length);

      // One dropped request, and one body cut off while it is being cached, are each retried.
      let droppedUrl = null;
      let cutUrl = null;
      const retried = [];
      let retryDeleted = null;
      const dispatchRetry = workerEvents(
        source,
        { registration: { scope }, skipWaiting: async () => {} },
        {
          async has() { return false; },
          async open() {
            return {
              put: async (req) => {
                if (cutUrl === null && req.url !== droppedUrl) {
                  cutUrl = req.url;
                  throw new TypeError('body stream reset');
                }
                retried.push(req.url);
              },
            };
          },
          async delete(name) { retryDeleted = name; },
        },
        {
          fetch: async (req) => {
            if (droppedUrl === null) { droppedUrl = req.url; throw new TypeError('connection reset'); }
            return { ok: true, status: 200, type: 'basic' };
          },
        },
      );
      await dispatchRetry('install');
      assert.equal(retryDeleted, null);
      assert.equal(retried.length, paths.length);
      assert.ok(droppedUrl && cutUrl, 'expected both failures to happen');

      let failDeleted = null;
      let failFetchCalls = 0;
      let failCachePuts = 0;
      let failUrl = null;
      const dispatchFail = workerEvents(
        source,
        { registration: { scope }, skipWaiting: async () => {} },
        {
          async has() { return false; },
          async open() { return { put: async () => { failCachePuts += 1; } }; },
          async delete(name) { failDeleted = name; },
        },
        {
          fetch: async (req) => {
            const callIndex = ++failFetchCalls;
            failUrl ??= req.url;
            if (req.url === failUrl) {
              return { ok: false, status: 503, type: 'basic' };
            }
            await new Promise((r) => setTimeout(r, 15));
            // A sibling that fails after the install is already lost must not retry.
            return callIndex === 3 ? { ok: false, status: 503, type: 'basic' } : { ok: true, status: 200, type: 'basic' };
          },
        },
      );
      await assert.rejects(() => dispatchFail('install'), /Precache failed/);
      assert.equal(failDeleted, scopedPwaCacheName(scope, settings.cacheName));
      assert.equal(failCachePuts, 0, `Expected first failed fetch to abort all sibling cache.put calls even after fetch settles, got ${failCachePuts}`);
      assert.equal(failFetchCalls, 6, `Expected 5 initial pool calls and 1 retry before siblings stop, got ${failFetchCalls}`);

      let cacheWriteSettled = false;
      const dispatchDelayedWrite = workerEvents(source, { registration: { scope } }, {
        async has() { return false; },
        async open() {
          return {
            async put() {
              await new Promise(resolve => setTimeout(resolve, 25));
              cacheWriteSettled = true;
            },
          };
        },
        async delete() { assert.ok(cacheWriteSettled, 'Delete only after in-flight cache writes finish'); },
      }, {
        async fetch(req) {
          if (req.url === failUrl) {
            await new Promise(resolve => setTimeout(resolve, 3));
            return { ok: false, status: 503 };
          }
          return { ok: true, status: 200 };
        },
      });
      await assert.rejects(() => dispatchDelayedWrite('install'), /Precache failed/);
      assert.ok(cacheWriteSettled);

      const trackPath = 'demo/track.mp3';
      const trackWorker = source.replace(/^const STAGEFORGE_PWA = .+;/m, `const STAGEFORGE_PWA = ${JSON.stringify({
        cacheName: settings.cacheName, xrPrecache: [trackPath], editorPrecache: [],
      })};`);
      for (const idleMs of [3000, 9000]) {
        let now = 0;
        const timers = new Map();
        let attempts = 0;
        let storedBytes = 0;
        const dispatchStream = workerEvents(trackWorker, { registration: { scope } }, {
          async has() { return false; },
          async open() {
            return { async put(_request, response) {
              assert.equal(response.headers.get('Content-Encoding'), null);
              assert.equal(response.headers.get('Content-Length'), null);
              assert.equal(response.headers.get('Content-Type'), 'audio/mpeg');
              storedBytes = (await response.arrayBuffer()).byteLength;
            } };
          },
          async delete() {},
        }, {
          setTimeout(callback, delay) {
            const timer = Symbol();
            timers.set(timer, { callback, deadline: now + delay });
            return timer;
          },
          clearTimeout(timer) { timers.delete(timer); },
          async fetch(_request, { signal }) {
            attempts++;
            let chunks = 4;
            return new Response(new ReadableStream({
              pull(controller) {
                if (!chunks--) {
                  controller.close();
                  return;
                }
                now += idleMs;
                for (const [timer, { deadline, callback }] of timers) {
                  if (now >= deadline) {
                    timers.delete(timer);
                    callback();
                  }
                }
                if (signal.aborted) controller.error(signal.reason);
                else controller.enqueue(new Uint8Array(1024));
              },
            }, { highWaterMark: 0 }), {
              headers: { 'Content-Encoding': 'gzip', 'Content-Length': '45', 'Content-Type': 'audio/mpeg' },
            });
          },
        });
        if (idleMs === 3000) {
          await dispatchStream('install');
          assert.equal(now, 12_000, 'A healthy download can exceed the idle timeout in total');
          assert.equal(storedBytes, 4096);
          assert.equal(attempts, 1);
        } else {
          await assert.rejects(() => dispatchStream('install'), /demo\/track\.mp3.*timed out without progress/);
          assert.equal(attempts, 2);
        }
        assert.equal(timers.size, 0);
      }

      let existingMatched = 0;
      let existingDeleted = false;
      const dispatchRollback = workerEvents(trackWorker, { registration: { scope } }, {
        async has() { return true; },
        async open() { return { async match() { return ++existingMatched === 1 ? new Response('old asset') : undefined; } }; },
        async delete() { existingDeleted = true; },
      }, { fetch: async () => ({ ok: false, status: 503 }) });
      await dispatchRollback('install');
      await assert.rejects(() => dispatchRollback('install'), /demo\/track\.mp3.*HTTP 503/);
      assert.equal(existingDeleted, false, 'Do not delete the active generation if its reinstall fails');
    }
  }
});

test('navigation prefers the live editor, bypasses HTTP caching and preserves online error responses', async () => {
  const request = new Request('https://stageforge.example/stageforge/', { headers: { Accept: 'text/html' } });
  assert.equal(isHtmlNavigation(request), true);
  assert.equal(isHtmlNavigation(new Request(request.url)), false);
  const versionB = new Response('Editor B');
  const staleEditor = () => assert.fail('Online navigation must not read the cached editor');
  assert.equal(await networkFirstNavigation(request, staleEditor, {
    fetch: async (received, options) => {
      assert.equal(received, request);
      assert.equal(options.cache, 'no-store');
      return versionB;
    },
  }), versionB);
  const unavailable = new Response('Service unavailable', { status: 503 });
  assert.equal(await networkFirstNavigation(request, staleEditor, { fetch: async () => unavailable }), unavailable);
});

test('navigation falls back on a failed fetch or a timed-out fetch that ignores cancellation', async () => {
  assert.equal(NETWORK_NAVIGATION_TIMEOUT_MS, 3000);
  const request = new Request('https://stageforge.example/stageforge/xr-show.html');
  const shell = new Response('Cached XR shell');
  const lookup = async () => shell;
  assert.equal(await networkFirstNavigation(request, lookup, {
    fetch: async () => { throw new TypeError('Network unavailable'); },
  }), shell);

  let signal;
  assert.equal(await networkFirstNavigation(request, lookup, {
    timeoutMs: 10,
    fetch: (_request, options) => {
      signal = options.signal;
      return new Promise(() => {});
    },
  }), shell);
  assert.equal(signal.aborted, true);
});

test('cached MP3 supports open, bounded, mid-stream, and suffix byte ranges', async () => {
  const track = Uint8Array.from({ length: 4096 }, (_, index) => index % 251);
  const response = new Response(track, { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': track.length } });
  for (const [range, start, end] of [
    ['bytes=0-', 0, 4095], ['bytes=0-1023', 0, 1023], ['bytes=2001-3002', 2001, 3002],
    ['bytes=3500-9000', 3500, 4095], ['bytes=-16', 4080, 4095],
  ]) {
    const partial = await sliceAudioRange(response.clone(), range);
    assert.equal(partial.status, 206, range);
    assert.equal(partial.headers.get('content-type'), 'audio/mpeg');
    assert.equal(partial.headers.get('accept-ranges'), 'bytes');
    assert.equal(partial.headers.get('content-range'), `bytes ${start}-${end}/4096`);
    assert.equal(partial.headers.get('content-length'), String(end - start + 1));
    assert.deepEqual(new Uint8Array(await partial.arrayBuffer()), track.slice(start, end + 1));
  }
  for (const range of ['bytes=4096-', 'bytes=8-2', 'bytes=-0', 'bytes=-', 'bytes=0-2,6-8', 'items=0-1']) {
    const invalid = await sliceAudioRange(response.clone(), range);
    assert.equal(invalid.status, 416, range);
    assert.equal(invalid.headers.get('content-range'), 'bytes */4096');
    assert.equal((await invalid.arrayBuffer()).byteLength, 0);
  }
});

test('kill-switch skips waiting, deletes the StageForge cache family, unregisters and notifies its scope', async () => {
  const scope = 'https://stageforge.example/stageforge/';
  const names = [
    scopedPwaCacheName(scope, PWA_CACHE_PREFIX + 'a'), scopedPwaCacheName(scope, PWA_CACHE_PREFIX + 'b'),
    scopedPwaCacheName('https://stageforge.example/other/', PWA_CACHE_PREFIX + 'a'), 'other-app',
  ];
  const calls = [];
  const dispatch = workerEvents(generateKillSwitchWorker(), {
    skipWaiting: async () => { calls.push('skip'); },
    registration: { scope, async unregister() { calls.push('unregister'); } },
    clients: { async matchAll() {
      return [
        { url: scope + 'xr-show.html', postMessage: (data) => calls.push(data.type) },
        { url: 'https://stageforge.example/another-app/', postMessage: () => assert.fail('Out-of-scope notification') },
      ];
    } },
  }, {
    async keys() { return names; },
    async delete(name) { calls.push(name); },
  });
  await dispatch('install');
  await dispatch('activate');
  assert.deepEqual(calls, ['skip', 'stageforge-sw-killswitch', ...names.slice(0, 2), 'unregister']);
});

test('PWA registration is restricted to production HTTPS or the two HTTP loopback hosts', () => {
  for (const url of ['https://stageforge.example/', 'http://localhost:4179/', 'http://127.0.0.1:4179/']) {
    assert.equal(shouldRegisterPwa(true, new URL(url)), true, url);
    assert.equal(shouldRegisterPwa(false, new URL(url)), false, url);
    for (const query of ['?no-sw', '?sw-reset=1']) {
      assert.equal(shouldRegisterPwa(true, new URL(query, url)), false, url + query);
    }
  }
  for (const url of ['stageforge://app/', 'file:///index.html', 'http://stageforge.example/', 'http://[::1]/']) {
    assert.equal(shouldRegisterPwa(true, new URL(url)), false, url);
  }
});

test('Android and conference demo docs stay coupled to shipped manifests, shortcuts, choreography, APC40 UI, and track.mp3 licence notice', async () => {
  const root = new URL('../', import.meta.url);
  const [
    studioRaw, xrRaw, androidDoc, demoDoc, assetsDoc, apcSource, useApcSource, topBarSource, xrShowSource, cssSource,
    { SHIFT_GATED_BUMP_CODES, SHORTCUT_SECTIONS, isInteractiveControlTarget },
    { APC_BUTTON_GROUPS },
    { DEMO_SHOW_PHRASES },
    { resolveRenderTier },
  ] = await Promise.all([
    readFile(new URL('public/studio.webmanifest', root), 'utf8'),
    readFile(new URL('public/manifest.webmanifest', root), 'utf8'),
    readFile(new URL('docs/android.md', root), 'utf8'),
    readFile(new URL('docs/conference-demo.md', root), 'utf8'),
    readFile(new URL('docs/assets.md', root), 'utf8'),
    readFile(new URL('src/components/ApcPerformance.tsx', root), 'utf8'),
    readFile(new URL('src/input/useApc40.ts', root), 'utf8'),
    readFile(new URL('src/components/TopBar.tsx', root), 'utf8'),
    readFile(new URL('src/xr/XrShowApp.tsx', root), 'utf8'),
    readFile(new URL('src/index.css', root), 'utf8'),
    loader.ssrLoadModule('/src/input/hotkeyPolicy.ts'),
    loader.ssrLoadModule('/src/input/apc40Pack.ts'),
    loader.ssrLoadModule('/src/data/demoLooks.ts'),
    loader.ssrLoadModule('/src/engine/hardwareMaterials.ts'),
  ]);

  const studio = JSON.parse(studioRaw);
  const xr = JSON.parse(xrRaw);
  assert.equal(studio.id, './index.html');
  assert.equal(studio.start_url, './');
  assert.equal(studio.name, 'StageForge 3D');
  assert.equal(xr.id, './xr-show.html');
  assert.equal(xr.start_url, './xr-show.html');

  // Verify docs/android.md references real manifest entries, CSS breakpoints, render-tier rules, and APC40 / Chrome UI labels.
  for (const token of [
    'studio.webmanifest',
    'manifest.webmanifest',
    './index.html',
    './xr-show.html',
    'StageForge 3D',
    'StageForge XR',
    'Add to Home screen',
    'Saved for offline use',
    'Show desk',
    'Connect now',
    'MIDI controller connection',
    'Enable MIDI access',
    'APC40 mkII connected',
    'Controller connected, no lights',
    'MIDI access was denied or is unavailable. Use the on-screen controls.',
    'APC40 mkII disconnected',
    'No controller connected',
    'Last message',
    'USB-C',
    'Web MIDI',
    'powered USB-C hub',
    '>= 1080 px',
    '<= 640 px',
    '<= 820 px',
  ]) {
    assert.ok(androidDoc.includes(token), `docs/android.md missing expected token: ${token}`);
  }
  assert.ok(cssSource.includes('@media (min-width: 1080px)') && cssSource.includes('.apc-desk .apc-layout-toggle'));
  assert.equal(resolveRenderTier({ width: 412, height: 915, coarsePointer: true }), 'low');
  assert.equal(resolveRenderTier({ width: 1024, height: 768, coarsePointer: true }), 'low');
  assert.equal(resolveRenderTier({ width: 1280, height: 900, coarsePointer: false }), 'high');

  for (const uiLabel of [
    'Connect now',
    'MIDI controller connection',
    'Enable MIDI access',
    'APC40 mkII connected',
    'Controller connected, no lights',
    'MIDI access was denied or is unavailable. Use the on-screen controls.',
    'APC40 mkII disconnected',
    'No controller connected',
  ]) {
    assert.ok(apcSource.includes(uiLabel) || useApcSource.includes(uiLabel), `APC40 source missing documented label: ${uiLabel}`);
  }
  assert.ok(topBarSource.includes('Show desk') && apcSource.includes('Show desk'));

  // Regression (H2): Shift-gated strobe/motor-drop hotkeys in docs/conference-demo.md must match hotkeyPolicy.ts.
  assert.equal(SHIFT_GATED_BUMP_CODES.has('KeyS'), true);
  assert.equal(SHIFT_GATED_BUMP_CODES.has('KeyD'), true);
  const fxShortcuts = SHORTCUT_SECTIONS.find((section) => section.id === 'fx');
  assert.ok(fxShortcuts?.entries.some((entry) => entry.keys.includes('Shift + S / Shift + D')));
  assert.ok(demoDoc.includes('Shift + S') && demoDoc.includes('Shift + D'));
  assert.equal(/`B`\s*\/\s*`S`/.test(demoDoc), false, 'Strobe requires Shift + S, not bare S');
  assert.equal(/`L`\s*\/\s*`D`/.test(demoDoc), false, 'Rig drop requires Shift + D, not bare D');

  // Regression (H1): Kick enters choreography in docs/conference-demo.md must match DEMO_SHOW_PHRASES.kick.
  assert.deepEqual(
    DEMO_SHOW_PHRASES.kick.map((phrase) => phrase.negativeSpace),
    ['floor_beam_solo', 'overhead_eight'],
  );
  for (const phrase of DEMO_SHOW_PHRASES.kick) {
    assert.deepEqual(phrase.led, [0, 0]);
    assert.deepEqual(phrase.laserLevel, [0, 0]);
    assert.equal(phrase.secondaryWalls, 'off');
  }
  assert.ok(demoDoc.includes('floor-beam solo') && demoDoc.includes('8-shaft overhead ACL beam solo'));

  // Regression (Pass 2 H1, H2, M3, M5, L6):
  // - Focused ordinary buttons own Space in hotkeyPolicy.ts, so conference-demo.md must warn about focused buttons & recommend Blackout / Stop All Clips.
  const fakeButton = { closest: (selector) => (selector.includes('button') ? { matches: () => false } : null) };
  assert.equal(isInteractiveControlTarget(fakeButton, 'Space', 'blackout'), true);
  assert.ok(demoDoc.includes('Stop All Clips') && demoDoc.includes('focus is not on an interactive `<button>`'));
  // - Local design storage only persists rig/stage layout (not cues/takes), so conference-demo.md must not advise "Save as local design" for cue shows.
  assert.equal(demoDoc.includes('Save as local design'), false);
  // - Walk in VR sets isCustom=true and renders "This page works offline." in XrShowApp.tsx, whereas default Signal Tower XR renders "Saved for offline use".
  assert.ok(xrShowSource.includes('This page works offline.') && xrShowSource.includes('Saved for offline use'));
  assert.ok(demoDoc.includes('This page works offline.') && demoDoc.includes('Saved for offline use'));
  // - APC40 More controls labels note 0x66 "Auto-LD" on screen (hardware "Session").
  const musicGroup = APC_BUTTON_GROUPS.find((group) => group.name === 'Music and tempo');
  assert.ok(musicGroup?.hardware.includes('Session'));
  assert.ok(musicGroup?.buttons.some((btn) => btn.label === 'Auto-LD'));

  // Regression (M7, M9 & Pass 2 M5): Bidirectional licence coupling to docs/assets.md.
  const provenanceStart = assetsDoc.indexOf('## Demo Track Provenance');
  assert.notEqual(provenanceStart, -1, 'docs/assets.md must have a Demo Track Provenance section');
  const provenanceSection = assetsDoc.slice(provenanceStart, assetsDoc.indexOf('\n## ', provenanceStart + 1));
  const assetsTrackNotMit = provenanceSection.includes('not** covered by this repository\'s MIT licence')
    || provenanceSection.includes('Not covered by repository MIT licence');
  const assetsTrackPending = /pending owner decision/i.test(provenanceSection);
  assert.equal(
    demoDoc.includes('not covered by this repository\'s MIT licence'),
    assetsTrackNotMit,
    'docs/conference-demo.md MIT-exclusion statement for public/demo/track.mp3 must stay in sync with docs/assets.md',
  );
  assert.equal(
    /pending owner decision/i.test(demoDoc),
    assetsTrackPending,
    'docs/conference-demo.md pending-licence statement for public/demo/track.mp3 must stay in sync with docs/assets.md',
  );
  if (assetsDoc.includes('GPL-3.0-or-later')) {
    assert.ok(demoDoc.includes('GPL-3.0-or-later') && !/\ball StageForge source code\b/i.test(demoDoc),
      'docs/conference-demo.md must preserve the assets-src/humans GPL-3.0-or-later distinction from docs/assets.md');
  }

  for (const token of [
    'Saved for offline use',
    'Airplane Mode',
    'Play Signal Tower',
    'Play synth demo',
    'Signal Tower · Synth Timeline',
    'NETWORK_NAVIGATION_TIMEOUT_MS = 3000',
    'Pro Tools & I/O → Auto-LD',
    'Walk in VR',
    'Connect now',
    'public/demo/track.mp3',
    'docs/assets.md',
  ]) {
    assert.ok(demoDoc.includes(token), `docs/conference-demo.md missing expected token: ${token}`);
  }
});
