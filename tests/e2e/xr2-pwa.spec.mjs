import { once } from 'node:events';
import { statSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const mount = '/stageforge/';
const xrUrl = 'xr-show.html?probe';
const trackBytes = statSync(new URL('../../public/demo/track.mp3', import.meta.url)).size;
const pollOptions = { timeout: 20_000 };
const contentTypes = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

let builds;

async function buildRelease(outDir, version, killSwitch) {
  const previous = process.env.STAGEFORGE_SW_KILLSWITCH;
  process.env.STAGEFORGE_SW_KILLSWITCH = killSwitch ? '1' : '0';
  try {
    await build({
      base: mount,
      mode: 'production',
      logLevel: 'error',
      build: { outDir },
      plugins: [{
        name: 'stageforge-e2e-release',
        transformIndexHtml: () => [{
          tag: 'meta', attrs: { name: 'stageforge-e2e-build', content: version }, injectTo: 'head',
        }],
        transform(source, id) {
          if (id.endsWith('/src/main.tsx') || id.endsWith('/src/xrShowMain.tsx')) {
            return `${source}\ndocument.documentElement.dataset.testBuild = ${JSON.stringify(version)};\n`;
          }
        },
      }],
    });
  } finally {
    if (previous === undefined) delete process.env.STAGEFORGE_SW_KILLSWITCH;
    else process.env.STAGEFORGE_SW_KILLSWITCH = previous;
  }
}

test.beforeAll(async ({}, testInfo) => {
  testInfo.setTimeout(180_000);
  builds = await mkdtemp(join(tmpdir(), 'stageforge-xr2-pwa-'));
  await buildRelease(join(builds, 'A'), 'A', false);
  await buildRelease(join(builds, 'B'), 'B', false);
  await buildRelease(join(builds, 'kill'), 'B', true);
});

test.afterAll(async () => {
  if (builds) await rm(builds, { recursive: true, force: true });
});

const siteTest = test.extend({
  site: async ({}, use) => {
    let release = 'A';
    let killSwitch = false;
    let stallXr = false;
    let stalledNavigations = 0;
    const workerRequests = [];
    const server = createServer(async (request, response) => {
      const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
      if (!pathname.startsWith(mount)) {
        response.writeHead(404).end();
        return;
      }

      const file = pathname.slice(mount.length) || 'index.html';
      if (stallXr && file === 'xr-show.html') {
        stalledNavigations++;
        return; // Leave the socket open without sending headers or a body.
      }

      try {
        const directory = file === 'sw.js' && killSwitch ? 'kill' : release;
        if (file === 'sw.js' && request.headers['service-worker'] === 'script') workerRequests.push(directory);
        const body = await readFile(join(builds, directory, file));
        response.writeHead(200, {
          'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
          'Content-Length': body.length,
          Connection: 'close',
          // Cache release A's HTML in the browser to exercise the worker's no-store fetch on upgrade.
          'Cache-Control': file.endsWith('.html') ? 'public, max-age=600' : 'no-cache',
        }).end(body);
      } catch (error) {
        response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      await use({
        url: `http://127.0.0.1:${server.address().port}${mount}`,
        deploy: version => { release = version; },
        deployKillSwitch: () => { killSwitch = true; },
        stallXr: () => { stallXr = true; },
        stalledNavigations: () => stalledNavigations,
        workerRequests: () => [...workerRequests],
      });
    } finally {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
  },
});

function readShow(page) {
  return page.evaluate(() => window.stageforgeXrShowProbe?.read());
}

function expectShow(page, state) {
  return expect.poll(() => readShow(page), pollOptions).toMatchObject(state);
}

async function expectRelease(page, version) {
  await expect(page.locator('meta[name="stageforge-e2e-build"]')).toHaveAttribute('content', version);
  await expect(page.locator('html')).toHaveAttribute('data-test-build', version);
}

function projectCaches(page) {
  return page.evaluate(async () => (await caches.keys()).filter(name => name.startsWith('stageforge-pwa-')));
}

function expectController(page) {
  return expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL), pollOptions)
    .toBe(new URL('sw.js', page.url()).href);
}

async function expectOnlineShowReady(page) {
  await expectShow(page, { ready: true, pwaStatus: 'ready', audioSource: 'file', trackBytes });
  await expect(page.getByText('Offline Show Ready', { exact: true })).toBeVisible();
  await expectController(page);
}

async function reloadWithWorkerUpdate(page) {
  // Run a real browser update check at the deployment boundary without relying on its scheduler.
  const session = await page.context().newCDPSession(page);
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.setForceUpdateOnPageLoad', { forceUpdateOnPageLoad: true });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
  } finally {
    await session.send('ServiceWorker.setForceUpdateOnPageLoad', { forceUpdateOnPageLoad: false });
    await session.detach();
  }
}

siteTest('XR2 PWA runs the shipped track and cinema show offline @safety', async ({ context, page, site }) => {
  await installFakeWebXr(page, { supported: false });
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);

  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') failures.push(message.text());
  });
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    const error = request.failure()?.errorText;
    if (url.protocol === 'blob:' && error === 'net::ERR_ABORTED') return;
    failures.push(`${request.url()} ${error}`);
  });
  await context.setOffline(true);
  const navigation = await page.reload();
  expect(navigation?.fromServiceWorker()).toBe(true);
  await expectRelease(page, 'A');
  await expectShow(page, {
    ready: true, pwaStatus: 'offline-cached', trackBytes, audioSource: 'file',
    physicalOutputInterlocked: true, safetyLimiterLocked: true,
  });
  const partial = await page.evaluate(async () => {
    const response = await fetch('demo/track.mp3', { headers: { Range: 'bytes=1024-2047' } });
    return {
      status: response.status,
      range: response.headers.get('Content-Range'),
      type: response.headers.get('Content-Type'),
      length: (await response.arrayBuffer()).byteLength,
    };
  });
  expect(partial).toEqual({ status: 206, range: `bytes 1024-2047/${trackBytes}`, type: 'audio/mpeg', length: 1024 });

  await page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true }).click();
  await expectShow(page, {
    mode: 'cinema', phase: 'running', audioState: 'playing', orientationFadeComplete: true,
    physicalOutputInterlocked: true, safetyLimiterLocked: true,
  });
  await expect.poll(async () => (await readShow(page)).timeSeconds, pollOptions).toBeGreaterThan(0.25);

  // Sprint 6: verify every lazy XR optics module precached in sw.js loads dynamically while 100% offline.
  const offlineLazy = await page.evaluate(async () => {
    const cacheName = (await caches.keys()).find((name) => name.startsWith('stageforge-pwa-'));
    const cache = cacheName ? await caches.open(cacheName) : null;
    const keys = cache ? (await cache.keys()).map((req) => new URL(req.url).pathname) : [];
    const loaded = await window.stageforgeXrShowProbe.preloadLazyOptics();
    return { loaded, keys };
  });
  expect(offlineLazy.loaded).toBe(true);
  for (const stem of ['goboAtlas', 'verifiedFixtureCatalog', 'opticalScenerySystem', 'venueGrounding', 'concertCrowdArchetypes', 'venueReflectionSystem', 'beamProfileResolver', 'pixelFxEngine', 'curtainBladeBatch', 'confettiSystem', 'spatialPaGraph', 'cinemaLookInput', 'sbsStereoView', 'xrShowScene']) {
    expect(offlineLazy.keys.some((p) => p.includes(stem)), `Expected ${stem} chunk in offline SW cache`).toBe(true);
  }
  expect(failures).toEqual([]);
});

siteTest('XR2 PWA recovers from a stalled HTML response in three seconds @safety', async ({ page, site }) => {
  const show = site.url + xrUrl;
  await page.goto(show);
  await expectOnlineShowReady(page);
  site.stallXr();

  const start = performance.now();
  const navigation = await page.goto(show, { waitUntil: 'commit', timeout: 7_000 });
  const elapsed = performance.now() - start;
  expect(site.stalledNavigations()).toBe(1);
  expect(navigation?.fromServiceWorker()).toBe(true);
  expect(elapsed).toBeGreaterThanOrEqual(2_900);
  expect(elapsed).toBeLessThan(5_000);
  await expectRelease(page, 'A');
  await expectShow(page, { ready: true, audioSource: 'file', trackBytes, physicalOutputInterlocked: true });
});

siteTest('XR2 PWA serves release B editor and XR HTML on first online navigation and purges release A @safety', async ({ context, page, site }, testInfo) => {
  // Chromium may finish an in-flight update job before the forced reload can check release B.
  testInfo.setTimeout(120_000);
  const editor = `${site.url}?probe`;
  const show = site.url + xrUrl;
  const initialEditor = await page.goto(editor);
  expect(initialEditor?.fromServiceWorker()).toBe(false);
  expect(await initialEditor?.headerValue('Cache-Control')).toBe('public, max-age=600');
  await expectRelease(page, 'A');
  await expectController(page);
  const before = await projectCaches(page);
  expect(before).toHaveLength(1);

  site.deploy('B');
  // Keep the initial worker's client alive while the next release opens in the same browser context.
  const editorPage = await context.newPage();
  const showPage = await context.newPage();
  const upgradedEditor = await editorPage.goto(editor);
  expect(upgradedEditor?.fromServiceWorker()).toBe(true);
  await expectRelease(editorPage, 'B');
  await expect.poll(() => editorPage.evaluate(() => !!window.stageforgeReactProbe), pollOptions).toBe(true);
  const upgradedShow = await showPage.goto(show);
  expect(upgradedShow?.fromServiceWorker()).toBe(true);
  await expectRelease(showPage, 'B');

  await reloadWithWorkerUpdate(page);
  await expect.poll(site.workerRequests, pollOptions).toContain('B');

  await expect.poll(async () => (await projectCaches(showPage)).filter(name => !before.includes(name)), pollOptions).toHaveLength(1);
  await expect.poll(async () => (await projectCaches(showPage)).filter(name => before.includes(name)), pollOptions).toEqual([]);
  await expectOnlineShowReady(showPage);
  const cachedRelease = await showPage.evaluate(async () => {
    const cacheName = (await caches.keys()).find(name => name.startsWith('stageforge-pwa-'));
    const cachedShell = await (await caches.open(cacheName)).match('xr-show.html');
    const html = await cachedShell.text();
    return new DOMParser().parseFromString(html, 'text/html')
      .querySelector('meta[name="stageforge-e2e-build"]').content;
  });
  expect(cachedRelease).toBe('B');
});

siteTest('XR2 PWA stable worker URL tears down its registration and every project cache @safety', async ({ page, site }) => {
  await page.addInitScript(() => {
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type === 'stageforge-sw-killswitch') sessionStorage.setItem('stageforge-killswitch-witness', 'received');
    });
  });
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);
  await page.evaluate(async () => {
    await caches.open('stageforge-pwa-retired');
    await caches.open('unrelated-e2e-cache');
  });
  expect(await projectCaches(page)).toHaveLength(2);

  site.deployKillSwitch();
  await reloadWithWorkerUpdate(page);
  await expect.poll(site.workerRequests, pollOptions).toContain('kill');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('stageforge-killswitch-witness')), pollOptions).toBe('received');
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), pollOptions).toBe(0);
  await expect.poll(() => projectCaches(page), pollOptions).toEqual([]);
  expect(await page.evaluate(() => caches.keys())).toEqual(['unrelated-e2e-cache']);
});
