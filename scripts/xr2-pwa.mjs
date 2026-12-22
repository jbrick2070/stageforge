import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { XR_LAZY_PRECACHE_MODULES } from './xr-lazy-modules.mjs';

const CACHE_PREFIX = 'stageforge-pwa-';
const CONCERT_MEDIA_CACHE = 'stageforge-concert-media-v1';
const WORKER_ENTRY = fileURLToPath(new URL('../src/pwa/sw.ts', import.meta.url));
const PUBLIC_FILES = [
  'favicon.svg', 'manifest.webmanifest', 'studio.webmanifest', 'fonts/fonts.css',
  'demo/track.json', 'demo/track.mp3', 'ldi-vegas-backdrop.webp',
];

/**
 * Retirement worker for one registration path. Cache names and cleanup mirror src/pwa/swLogic.ts
 * (scopeCacheKey, scopedPwaCachePrefix, concertMediaCacheName, purgeLegacyScopeEntries in swLegacy.ts): another
 * deployment's caches on the same origin are never touched.
 */
export function generateKillSwitchWorker() {
  return `const CACHE_PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const LEGACY_CONCERT_CACHE = ${JSON.stringify(CONCERT_MEDIA_CACHE)};
const LEGACY_SHELL_CACHE = /^stageforge-pwa-[0-9a-f]{64}$/;
const DETROIT_AUDIO_PATH = /^demo\\/detroit\\/\\d{2}-[a-z-]+\\.mp3$/;
const SHELL_ROOT = /^(.+\\/)(?:index|xr-show)\\.html$/;
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const scopePath = new URL(scope).pathname;
    const key = encodeURIComponent(scopePath.endsWith('/') ? scopePath : scopePath + '/');
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if (client.url.startsWith(scope)) client.postMessage({ type: 'stageforge-sw-killswitch' });
      }
    } catch (error) {
      console.warn('[StageForge PWA] Kill switch notification failed', error);
    }
    const shellPrefix = CACHE_PREFIX + key + ':';
    const concertName = LEGACY_CONCERT_CACHE + ':' + key;
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(shellPrefix) || name === concertName).map((name) => caches.delete(name)));
    // Pre-scoping caches were shared by the whole origin: remove only this scope's entries.
    for (const name of names) {
      const concert = name === LEGACY_CONCERT_CACHE;
      if (!concert && !LEGACY_SHELL_CACHE.test(name)) continue;
      const legacy = await caches.open(name);
      const owned = (await legacy.keys()).filter((request) => request.url.startsWith(scope));
      const relativeOf = (request) => new URL(request.url).pathname.slice(scopePath.length);
      // A deployment nested below this scope owns its own shell (<scope>b/index.html): leave everything under it.
      const nestedRoots = owned.map((request) => SHELL_ROOT.exec(relativeOf(request))).filter(Boolean).map((match) => match[1]);
      for (const request of owned) {
        const relative = relativeOf(request);
        if (nestedRoots.some((root) => relative.startsWith(root))) continue;
        if (concert && !DETROIT_AUDIO_PATH.test(relative)) continue;
        await legacy.delete(request);
      }
      if ((await legacy.keys()).length === 0) await caches.delete(name);
    }
    await self.registration.unregister();
  })());
});
`;
}

function publicPaths(publicDir, dir) {
  const absolute = join(publicDir, dir);
  return readdirSync(absolute, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(publicDir, join(entry.parentPath, entry.name)).split(sep).join('/'));
}

function shellPaths(bundle, base, entry, htmlAssetReferences, { lazyModules = [], includeDynamic = false } = {}) {
  const scope = new URL(base, 'https://stageforge.invalid/');
  const shell = bundle[entry];
  if (shell?.type !== 'asset') throw new Error(`Missing emitted PWA shell: ${entry}`);

  const paths = new Set([entry]);
  function add(file) {
    if (paths.has(file) || !bundle[file]) return;
    paths.add(file);
    const chunk = bundle[file];
    if (chunk.type !== 'chunk') return;
    for (const dependency of chunk.imports) add(dependency);
    if (includeDynamic) for (const dependency of chunk.dynamicImports) add(dependency);
    for (const css of chunk.viteMetadata?.importedCss ?? []) add(css);
    for (const asset of chunk.viteMetadata?.importedAssets ?? []) add(asset);
  }

  for (const reference of htmlAssetReferences(String(shell.source))) {
    const url = new URL(reference, new URL(entry, scope));
    if (url.origin === scope.origin && url.pathname.startsWith(scope.pathname)) {
      add(url.pathname.slice(scope.pathname.length));
    }
  }
  for (const lazyModule of lazyModules) {
    const chunk = Object.values(bundle).find((item) =>
      item.type === 'chunk' && (
        item.facadeModuleId?.replace(/\\/g, '/').endsWith(lazyModule) ||
        item.moduleIds?.some((id) => id.replace(/\\/g, '/').endsWith(lazyModule))
      ));
    if (!chunk) throw new Error(`Missing emitted PWA lazy module chunk: ${lazyModule}`);
    add(chunk.fileName);
  }
  if (![...paths].some((file) => bundle[file]?.type === 'chunk')) {
    throw new Error(`Missing emitted JavaScript for PWA shell: ${entry}`);
  }
  return paths;
}

async function compileWorker() {
  // Bundle the shared TypeScript policy into a classic worker for browsers with differing module-worker support.
  const result = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      target: 'es2022',
      minify: false,
      lib: { entry: WORKER_ENTRY, formats: ['iife'], name: 'StageForgePwa' },
    },
  });
  const files = [result].flat().flatMap(({ output }) => output);
  if (files.length !== 1 || files[0].type !== 'chunk') throw new Error('Expected one self-contained PWA worker');
  return files[0].code;
}

/** Emit sw.js alongside the final Vite HTML and its static startup graph. */
export function stageForgePwa(htmlAssetReferences) {
  let config;
  return {
    name: 'stageforge-xr2-pwa',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        if (!config.isProduction) return;
        if (process.env.STAGEFORGE_SW_KILLSWITCH === '1') {
          this.emitFile({ type: 'asset', fileName: 'sw.js', source: generateKillSwitchWorker() });
          return;
        }

        // Lazy XR runtime modules (custom-walk handoff verifier, procedural optics, scenery) stay out of
        // Signal Tower's static startup closure, yet must be precached so offline XR sessions never fail.
        const xrPaths = shellPaths(bundle, config.base, 'xr-show.html', htmlAssetReferences, {
          lazyModules: [
            ...XR_LAZY_PRECACHE_MODULES.map((entry) => entry.facadeSuffix),
            '/src/pwa/registerWorker.ts',
            '/src/xr/DetroitOfflineAudio.tsx',
          ],
        });
        const schemaDir = fileURLToPath(new URL('../src/schemas', import.meta.url));
        const expectedSchemaCount = readdirSync(schemaDir).filter((name) => /^show-v\d+\.schema\.json$/.test(name)).length;
        const loaderChunk = Object.values(bundle).find((item) =>
          item.type === 'chunk' && item.facadeModuleId?.replace(/\\/g, '/').endsWith('/src/schemas/showSchemaLoaders.ts'));
        if (!loaderChunk || loaderChunk.type !== 'chunk') {
          throw new Error('Missing emitted PWA showSchemaLoaders chunk.');
        }
        const addDynamicClosure = (file) => {
          if (xrPaths.has(file) || !bundle[file]) return;
          xrPaths.add(file);
          const chunk = bundle[file];
          if (chunk.type !== 'chunk') return;
          for (const dep of chunk.imports) addDynamicClosure(dep);
          for (const dyn of chunk.dynamicImports) addDynamicClosure(dyn);
          for (const css of chunk.viteMetadata?.importedCss ?? []) addDynamicClosure(css);
          for (const asset of chunk.viteMetadata?.importedAssets ?? []) addDynamicClosure(asset);
        };
        addDynamicClosure(loaderChunk.fileName);
        const emittedSchemaChunks = [...xrPaths].filter((file) => /(?:^|\/)show-v\d+\.schema-[^/]+\.js$/.test(file));
        if (emittedSchemaChunks.length !== expectedSchemaCount) {
          throw new Error(
            `Expected ${expectedSchemaCount} per-version show schema chunks in xrPrecache, found ${emittedSchemaChunks.length}.`,
          );
        }
        for (const file of PUBLIC_FILES) xrPaths.add(file);
        for (const file of publicPaths(config.publicDir, 'fonts')) {
          if (/\.(?:woff2?|ttf|otf)$/i.test(file)) xrPaths.add(file);
        }
        for (const file of publicPaths(config.publicDir, 'icons')) xrPaths.add(file);
        const venueEditorTextures = [];
        for (const file of publicPaths(config.publicDir, 'textures/venue')) {
          if (/-albedo\.webp$/i.test(file)) xrPaths.add(file);
          else if (/\.webp$/i.test(file)) venueEditorTextures.push(file);
        }
        const kitEditorPictures = publicPaths(config.publicDir, 'kits')
          .filter((file) => /\.webp$/i.test(file));

        const xrPrecache = [...xrPaths].sort();
        // The complete editor chunk graph remains available when a running desk goes offline mid-update.
        const editorPrecache = [
          ...shellPaths(
            bundle,
            config.base,
            'index.html',
            htmlAssetReferences,
            { includeDynamic: true },
          ),
          ...venueEditorTextures,
          ...kitEditorPictures,
        ]
          .filter((file) => !xrPaths.has(file)).sort();
        const code = await compileWorker();
        const hash = createHash('sha256').update(code).update('\0');
        for (const file of [...xrPrecache, ...editorPrecache]) {
          const item = bundle[file];
          const content = item?.type === 'chunk' ? item.code : item?.source ?? readFileSync(join(config.publicDir, file));
          hash.update(file).update('\0').update(createHash('sha256').update(content).digest());
        }
        const settings = { cacheName: CACHE_PREFIX + hash.digest('hex'), xrPrecache, editorPrecache };
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const STAGEFORGE_PWA = ${JSON.stringify(settings)};\n${code}`,
        });
      },
    },
  };
}
