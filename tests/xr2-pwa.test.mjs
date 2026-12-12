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
  NETWORK_NAVIGATION_TIMEOUT_MS, PWA_CACHE_PREFIX, htmlAssetReferences,
  isHtmlNavigation, networkFirstNavigation, sliceAudioRange,
} = await loader.ssrLoadModule('/src/pwa/swLogic.ts');
const { shouldRegisterPwa } = await loader.ssrLoadModule('/src/pwa/register.ts');
test.after(() => loader.close());

function workerEvents(source, self, caches) {
  const listeners = new Map();
  self.addEventListener = (event, listener) => listeners.set(event, listener);
  runInNewContext(source, { self, caches, Request, URL }, { filename: 'sw.js' });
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
    assert.equal(new Set(paths).size, paths.length);
    assert.ok(paths.every((path) => !/^\/|^[\w-]+:/.test(path)));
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

    let requests;
    let skipped = false;
    const dispatch = workerEvents(source, {
      registration: { scope },
      skipWaiting: async () => { skipped = true; },
    }, {
      async open(name) {
        assert.equal(name, settings.cacheName);
        return { addAll: async (entries) => { requests = Array.from(entries, (entry) => entry.url); } };
      },
    });
    await dispatch('install');
    assert.equal(skipped, true);
    assert.deepEqual(requests, paths.map((path) => scope + path));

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

    if (index === 0) {
      const repeat = await build({ base, logLevel: 'error', build: { write: false } });
      assert.equal(repeat.output.find((item) => item.fileName === 'sw.js').source, source);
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
  const names = [PWA_CACHE_PREFIX + 'a', PWA_CACHE_PREFIX + 'b', 'other-app'];
  const scope = 'https://stageforge.example/stageforge/';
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
  assert.deepEqual(calls, ['skip', ...names.slice(0, 2), 'unregister', 'stageforge-sw-killswitch']);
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

test('Android and conference demo docs stay coupled to shipped manifests, APC40 UI labels, and track.mp3 licence notice', async () => {
  const root = new URL('../', import.meta.url);
  const [
    studioRaw, xrRaw, androidDoc, demoDoc, assetsDoc, apcSource, useApcSource, topBarSource,
  ] = await Promise.all([
    readFile(new URL('public/studio.webmanifest', root), 'utf8'),
    readFile(new URL('public/manifest.webmanifest', root), 'utf8'),
    readFile(new URL('docs/android.md', root), 'utf8'),
    readFile(new URL('docs/conference-demo.md', root), 'utf8'),
    readFile(new URL('docs/assets.md', root), 'utf8'),
    readFile(new URL('src/components/ApcPerformance.tsx', root), 'utf8'),
    readFile(new URL('src/input/useApc40.ts', root), 'utf8'),
    readFile(new URL('src/components/TopBar.tsx', root), 'utf8'),
  ]);

  const studio = JSON.parse(studioRaw);
  const xr = JSON.parse(xrRaw);
  assert.equal(studio.id, './index.html');
  assert.equal(studio.start_url, './');
  assert.equal(studio.name, 'StageForge 3D');
  assert.equal(xr.id, './xr-show.html');
  assert.equal(xr.start_url, './xr-show.html');

  // Verify docs/android.md references real manifest entries and real APC40 / Chrome UI labels.
  for (const token of [
    'studio.webmanifest',
    'manifest.webmanifest',
    './index.html',
    './xr-show.html',
    'StageForge 3D',
    'StageForge XR',
    'Add to Home screen',
    'Offline Show Ready',
    'Show desk',
    'Connect now',
    'MIDI controller connection',
    'Enable MIDI access',
    'APC40 mkII connected',
    'Controller connected, no lights',
    'Last message',
    'USB-C',
    'Web MIDI',
    'powered USB-C hub',
  ]) {
    assert.ok(androidDoc.includes(token), `docs/android.md missing expected token: ${token}`);
  }
  for (const uiLabel of ['Connect now', 'MIDI controller connection', 'Enable MIDI access', 'APC40 mkII connected', 'Controller connected, no lights']) {
    assert.ok(apcSource.includes(uiLabel) || useApcSource.includes(uiLabel), `APC40 source missing documented label: ${uiLabel}`);
  }
  assert.ok(topBarSource.includes('Show desk') && apcSource.includes('Show desk'));

  // Verify docs/conference-demo.md covers offline install, demo playback, network/MIDI fallbacks, and faithful non-decisional track.mp3 licence status.
  assert.ok(assetsDoc.includes('`public/demo/track.mp3` is **not** covered by this repository\'s MIT licence'));
  assert.ok(assetsDoc.includes('pending owner decision'));
  for (const token of [
    'Offline Show Ready',
    'Airplane Mode',
    'Play Signal Tower',
    'Play synth demo',
    'NETWORK_NAVIGATION_TIMEOUT_MS = 3000',
    'Connect now',
    'public/demo/track.mp3',
    'not covered by this repository\'s MIT licence',
    'pending owner decision',
    'docs/assets.md',
  ]) {
    assert.ok(demoDoc.includes(token), `docs/conference-demo.md missing expected token: ${token}`);
  }
});
