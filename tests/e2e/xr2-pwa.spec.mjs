import { once } from 'node:events';
import { statSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { installFakeWebXr } from '../support/fake-webxr.mjs';
import { buildCompressedUserGlb, observeBasisWorker } from '../support/compressed-user-glb.mjs';
import { openDesk, openDesigner } from '../support/stage-designer.mjs';

const mount = '/stageforge/';
const xrUrl = 'xr-show.html?probe&show=signal-tower';
const trackBytes = statSync(new URL('../../public/demo/track.mp3', import.meta.url)).size;
const pollOptions = { timeout: 20_000 };
const firstInstallTimeout = 60_000; // a cold install downloads the whole precache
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
        enforce: 'pre',
        transformIndexHtml: () => [{
          tag: 'meta', attrs: { name: 'stageforge-e2e-build', content: version }, injectTo: 'head',
        }],
        transform(source, id) {
          if (id.endsWith('/src/main.tsx') || id.endsWith('/src/xrShowMain.tsx')) {
            return `${source}\ndocument.documentElement.dataset.testBuild = ${JSON.stringify(version)};\n`;
          }
          if (id.endsWith('/src/components/ShortcutOverlay.tsx')) {
            return source.replace('Keyboard &amp; 3D Navigation Shortcuts', `Keyboard &amp; 3D Navigation Shortcuts (${version})`);
          }
        },
      }],
    });
  } finally {
    if (previous === undefined) delete process.env.STAGEFORGE_SW_KILLSWITCH;
    else process.env.STAGEFORGE_SW_KILLSWITCH = previous;
  }
}

// Keep all cases on the same serial worker. This hook builds three production
// releases and their precaches, competing with concurrent XR startup probes.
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
  site: async ({ context }, use, testInfo) => {
    let release = 'A';
    let killSwitch = false;
    let stallXr = false;
    let serverOffline = false;
    let stalledNavigations = 0;
    let failedWorkerScripts = 0;
    let precacheFault;
    let cacheWriteFault;
    let audioFault;
    const stalledAudioSockets = new Set();
    let stallSecondTrack = false;
    const workerRequests = [];
    const offlineBlockedRequests = [];
    const requestLog = [];
    const lifecycle = [];
    const watchContext = async (target, label) => watchPwaLifecycle(target, (line) => lifecycle.push(`${label}: ${line}`));
    await watchContext(context, 'default');
    const server = createServer(async (request, response) => {
      const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
      const record = { pathname, start: Date.now() };
      requestLog.push(record);
      response.on('close', () => {
        record.end = Date.now();
        record.status = response.writableFinished ? response.statusCode : 'cut';
      });
      if (serverOffline) {
        offlineBlockedRequests.push(pathname);
        request.socket.destroy();
        return;
      }
      if (pathname === '/outside-scope') {
        response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Cache observer</title>');
        return;
      }
      if (!pathname.startsWith(mount)) {
        response.writeHead(404).end();
        return;
      }

      const file = pathname.slice(mount.length) || 'index.html';
      if (stallXr && file === 'xr-show.html') {
        stalledNavigations++;
        return; // Leave the socket open without sending headers or a body.
      }
      if (stallSecondTrack && file === 'demo/detroit/02-detroit.mp3') return;

      try {
        const directory = file === 'sw.js' && killSwitch ? 'kill' : release;
        const isWorker = file === 'sw.js' && request.headers['service-worker'] === 'script';
        if (isWorker) {
          workerRequests.push(directory);
          if (failedWorkerScripts > 0) {
            failedWorkerScripts--;
            response.writeHead(503).end();
            return;
          }
        }
        if (precacheFault?.remaining > 0 && file.includes(precacheFault.path)) {
          precacheFault.remaining--;
          response.writeHead(503).end();
          return;
        }
        let body = await readFile(join(builds, directory, file));
        let contentType = contentTypes[extname(file)] ?? 'application/octet-stream';
        if (isWorker && cacheWriteFault && !killSwitch) {
          const fault = JSON.stringify(cacheWriteFault);
          body = Buffer.concat([Buffer.from(`
            const injectedPut = Cache.prototype.put;
            const injectedFault = ${fault};
            Cache.prototype.put = function (request, response) {
              if (request.url.includes(injectedFault.path) && injectedFault.remaining > 0) {
                injectedFault.remaining--;
                return Promise.reject(new Error('Injected cache write failure'));
              }
              return injectedPut.call(this, request, response);
            };
          `), body]);
        }
        if (audioFault && file === 'demo/detroit/01-intro.mp3') {
          if (audioFault === 'stall') {
            stalledAudioSockets.add(request.socket);
            request.socket.once('close', () => stalledAudioSockets.delete(request.socket));
            return; // Leave socket open without sending headers (simulates dead Wi-Fi / captive portal stall).
          } else if (audioFault === 'html') {
            body = Buffer.from('<!DOCTYPE html><title>Missing audio</title>');
            contentType = 'text/html';
          } else if (audioFault === 'truncated') {
            response.writeHead(200, { 'Content-Type': contentType });
            response.write(body.subarray(0, body.length - 1));
            response.end();
            return;
          } else {
            // No Content-Length. The downloader must stop reading when the stream exceeds the known size.
            response.writeHead(200, { 'Content-Type': contentType });
            response.write(body);
            response.end(Buffer.alloc(1024));
            return;
          }
        }
        if (serverOffline) {
          request.socket.destroy();
          return;
        }
        response.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': body.length,
          Connection: 'close',
          // Cache release A's HTML in the browser to exercise the worker's no-store fetch on upgrade.
          'Cache-Control': file.endsWith('.html') ? 'public, max-age=600' : 'no-cache',
        }).end(body);
      } catch (error) {
        record.error = error.code;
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
        failWorkerScripts: count => { failedWorkerScripts = count; },
        failPrecache: (path, remaining) => { precacheFault = { path, remaining }; },
        failCacheWrite: (path, remaining) => { cacheWriteFault = { path, remaining }; },
        failDetroitAudio: fault => {
          audioFault = fault;
          if (!fault) {
            for (const socket of stalledAudioSockets) socket.destroy();
            stalledAudioSockets.clear();
          }
        },
        stallSecondTrack: value => { stallSecondTrack = value; },
        watchContext,
        lifecycle: () => [...lifecycle],
        stallXr: () => { stallXr = true; },
        setServerOffline: (offline) => { serverOffline = offline; },
        stalledNavigations: () => stalledNavigations,
        workerRequests: () => [...workerRequests],
        offlineBlockedRequests: () => [...offlineBlockedRequests],
      });
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        const summarize = ({ pathname, start, end, status, error }) =>
          `${status ?? 'open'} ${pathname} (+${(end ?? Date.now()) - start} ms${error ? `, ${error}` : ''})`;
        const isWorkerRequest = ({ pathname }) => pathname.endsWith('/sw.js');
        const otherRequests = requestLog.filter(record => !isWorkerRequest(record));
        const worker = requestLog.filter(isWorkerRequest).map(summarize).join(' | ') || 'never requested';
        const open = otherRequests.filter(({ end }) => end === undefined).map(summarize).join(' | ') || 'none';
        const odd = otherRequests.filter(({ status }) => status !== undefined && status !== 200).slice(0, 12).map(summarize).join(' | ') || 'none';
        console.log(`[PWA_REQUESTS] ${requestLog.length} requests; sw.js: ${worker}; open: ${open}; failed: ${odd}`);
        console.log(`[PWA_LIFECYCLE] ${lifecycle.slice(-30).join(' | ') || 'no lifecycle events'}`);
        await testInfo.attach('server-requests', { body: JSON.stringify(requestLog, null, 2), contentType: 'application/json' });
        await testInfo.attach('worker-lifecycle', { body: lifecycle.join('\n'), contentType: 'text/plain' });
      }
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

async function watchPwaLifecycle(context, record) {
  await context.exposeBinding('__recordPwa', ({ frame }, event) => record(`${new URL(frame.url()).pathname} ${event}`));
  await context.addInitScript(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const record = (event) => { void window.__recordPwa(event).catch(() => {}); };
    const seenWorkers = new WeakSet();
    const seenRegistrations = new WeakSet();
    const observeWorker = (worker) => {
      if (!worker || seenWorkers.has(worker)) return;
      seenWorkers.add(worker);
      const state = () => record(`worker ${worker.state} ${worker.scriptURL}`);
      worker.addEventListener('statechange', state);
      state();
    };
    const observeRegistration = (registration) => {
      if (!registration || seenRegistrations.has(registration)) return;
      seenRegistrations.add(registration);
      const observe = () => {
        observeWorker(registration.installing);
        observeWorker(registration.waiting);
        observeWorker(registration.active);
      };
      registration.addEventListener('updatefound', observe);
      observe();
    };
    const controller = () => record(`controller ${sw.controller?.state ?? 'none'} ${sw.controller?.scriptURL ?? ''}`);
    sw.addEventListener('controllerchange', controller);
    sw.addEventListener('message', ({ data }) => {
      if (data?.type === 'stageforge-pwa-install-error') record(data.error);
      if (data?.type === 'stageforge-sw-killswitch') record(data.type);
    });
    controller();
    const nativeRegister = sw.register.bind(sw);
    sw.register = async (...args) => {
      record(`register ${args[0]}`);
      try {
        const registration = await nativeRegister(...args);
        observeRegistration(registration);
        return registration;
      } catch (error) {
        record(`register rejected ${error}`);
        throw error;
      }
    };
    const nativeGetRegistration = sw.getRegistration.bind(sw);
    sw.getRegistration = async (...args) => {
      const registration = await nativeGetRegistration(...args);
      observeRegistration(registration);
      return registration;
    };
  });
  context.on('console', (message) => {
    if (message.text().startsWith('[StageForge PWA]')) record(message.text());
  });
}

async function expectController(page, timeout = pollOptions.timeout) {
  const url = new URL('sw.js', page.url()).href;
  const controller = await page.evaluate(({ url, timeout }) => new Promise((resolve) => {
    const sw = navigator.serviceWorker;
    const changed = () => {
      if (sw.controller?.scriptURL === url) finish(url);
    };
    const finish = (state) => {
      clearTimeout(timer);
      sw.removeEventListener('controllerchange', changed);
      resolve(state);
    };
    let registration;
    let lookupError;
    const timer = setTimeout(() => {
      const r = registration;
      finish(sw.controller?.scriptURL ?? `none (${r?.installing?.state ?? r?.waiting?.state ?? r?.active?.state ?? lookupError ?? 'unregistered'})`);
    }, timeout);
    sw.addEventListener('controllerchange', changed);
    changed();
    if (!sw.controller) sw.getRegistration().then(value => { registration = value; }, error => { lookupError = String(error); });
  }), { url, timeout });
  expect(controller).toBe(url);
}

async function expectOnlineShowReady(page) {
  await expectController(page, firstInstallTimeout);
  await expectShow(page, { ready: true, pwaStatus: 'ready', audioSource: 'file', trackBytes });
  await expect(page.getByText('Saved for offline use', { exact: true })).toBeVisible();
}

function workerPrecacheReady(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) {
      resolve(false);
      return;
    }
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => {
      port1.close();
      resolve(false);
    }, 3_000);
    port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      port1.close();
      resolve(data?.type === 'stageforge-pwa-status' && data.ready === true);
    };
    controller.postMessage({ type: 'stageforge-pwa-status' }, [port2]);
  }));
}

async function readCdpManifestInfo(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const [manifest, appId, installability] = await Promise.all([
      cdp.send('Page.getAppManifest'),
      cdp.send('Page.getAppId'),
      cdp.send('Page.getInstallabilityErrors'),
    ]);
    return {
      url: manifest.url,
      data: manifest.data ? JSON.parse(manifest.data) : null,
      criticalErrors: (manifest.errors ?? []).filter((entry) => entry.critical),
      appId: appId.appId ?? null,
      recommendedId: appId.recommendedId ?? null,
      installabilityErrors: (installability.installabilityErrors ?? [])
        .filter((entry) => entry.errorId !== 'in-incognito'),
    };
  } finally {
    await cdp.detach();
  }
}

siteTest('Studio and XR manifests install with distinct IDs and launch offline @safety @serial-perf', async ({ browser, context: desktopContext, page: desktopPage, site }, testInfo) => {
  testInfo.setTimeout(190_000);
  const androidContext = await browser.newContext({
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2.625,
  });
  try {
    await site.watchContext(androidContext, 'android');
    await androidContext.addInitScript(() => {
      try {
        window.localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
      } catch {
        // Ignore storage restrictions.
      }
    });
    await desktopContext.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
      try {
        window.localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
        window.localStorage.removeItem('stageforge.startPanelDismissed.v1');
        window.sessionStorage.removeItem('stageforge.startPanelDismissed.v1');
      } catch {
        // Ignore storage restrictions.
      }
    });

    const studioPage = await androidContext.newPage();
    const xrPage = await androidContext.newPage();
    await installFakeWebXr(xrPage, { supported: false });
    await studioPage.addInitScript(() => {
      try {
        window.localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
      } catch {
        // Ignore storage restrictions.
      }
    });

    await test.step('Cold desktop Studio installation', async () => {
      await desktopPage.goto(site.url);
      await expectController(desktopPage, firstInstallTimeout);
      await expectRelease(desktopPage, 'A');
      await expect.poll(() => workerPrecacheReady(desktopPage), pollOptions).toBe(true);
    }, { timeout: 85_000 });
    await test.step('Cold Android XR installation', async () => {
      await xrPage.goto(site.url + xrUrl);
      await expectOnlineShowReady(xrPage);
    }, { timeout: 85_000 });
    await studioPage.goto(site.url);
    await expectRelease(studioPage, 'A');
    await expectController(studioPage);

    const [studioManifest, xrManifest] = await Promise.all([
      readCdpManifestInfo(studioPage),
      readCdpManifestInfo(xrPage),
    ]);

    expect(studioManifest.url).toBe(`${site.url}studio.webmanifest`);
    expect(studioManifest.criticalErrors).toEqual([]);
    expect(studioManifest.installabilityErrors).toEqual([]);
    expect(studioManifest.data).toMatchObject({
      id: './index.html',
      start_url: './',
      scope: './',
      display: 'standalone',
      name: 'StageForge 3D',
      short_name: 'StageForge',
    });
    const expectedOrigin = new URL(site.url).origin;
    expect(studioManifest.appId).toBe(`${expectedOrigin}/index.html`);

    expect(xrManifest.url).toBe(`${site.url}manifest.webmanifest`);
    expect(xrManifest.criticalErrors).toEqual([]);
    expect(xrManifest.installabilityErrors).toEqual([]);
    expect(xrManifest.data).toMatchObject({
      id: './xr-show.html',
      start_url: './xr-show.html',
      scope: './',
      display: 'standalone',
      name: 'StageForge 3D · XR Show',
      short_name: 'StageForge XR',
    });
    expect(xrManifest.appId).toBe(`${expectedOrigin}/xr-show.html`);
    expect(studioManifest.appId).not.toBe(xrManifest.appId);

    const failures = [];
    const offlineSwAudioResponses = [];
    const trackPageErrors = (activePage) => {
      activePage.on('pageerror', (error) => failures.push(error.message));
      activePage.on('console', (message) => {
        if (message.type() === 'error') failures.push(message.text());
      });
      activePage.on('requestfailed', (request) => {
        const url = new URL(request.url());
        const error = request.failure()?.errorText;
        if (url.protocol === 'blob:' && error === 'net::ERR_ABORTED') return;
        failures.push(`${request.url()} ${error}`);
      });
      activePage.on('response', (response) => {
        if (response.url().endsWith('/demo/track.mp3')) {
          offlineSwAudioResponses.push({
            status: response.status(),
            fromSw: response.fromServiceWorker(),
          });
        }
      });
    };
    trackPageErrors(studioPage);
    trackPageErrors(xrPage);
    trackPageErrors(desktopPage);

    await androidContext.setOffline(true);
    await desktopContext.setOffline(true);
    site.setServerOffline(true);

    // Offline Studio cold launches across its installed start_url (`./`), `./index.html`, and `?probe`.
    // Wait for `networkidle` on each offline navigation so App's post-load idle `demo/track.json` probe
    // resolves from the SW cache before the next navigation unloads the document.
    for (const studioTarget of [site.url, `${site.url}index.html`, `${site.url}?probe`]) {
      const nav = await studioPage.goto(studioTarget, { waitUntil: 'networkidle' });
      expect(nav?.fromServiceWorker()).toBe(true);
      await expectRelease(studioPage, 'A');
    }

    // Both manifests, all manifest icons, and lazy Studio StartPanel / splash chunks resolve from the SW cache offline,
    // and Chromium's own CDP manifest parser reads studio.webmanifest cleanly while offline.
    const offlineStudioCdpManifest = await readCdpManifestInfo(studioPage);
    expect(offlineStudioCdpManifest.url).toBe(`${site.url}studio.webmanifest`);
    expect(offlineStudioCdpManifest.criticalErrors).toEqual([]);
    expect(offlineStudioCdpManifest.appId).toBe(`${expectedOrigin}/index.html`);

    const offlineManifestAudit = await studioPage.evaluate(async () => {
      const studioRes = await fetch('studio.webmanifest');
      const xrRes = await fetch('manifest.webmanifest');
      const studioJson = await studioRes.json();
      const xrJson = await xrRes.json();
      const iconStatuses = [];
      for (const icon of [...studioJson.icons, ...xrJson.icons]) {
        const res = await fetch(icon.src);
        iconStatuses.push({ src: icon.src, status: res.status, bytes: (await res.arrayBuffer()).byteLength });
      }
      const cacheName = (await caches.keys()).find((name) => name.startsWith('stageforge-pwa-'));
      const cache = cacheName ? await caches.open(cacheName) : null;
      const keys = cache ? (await cache.keys()).map((req) => new URL(req.url).pathname) : [];
      return {
        studioStatus: studioRes.status,
        studioType: studioRes.headers.get('Content-Type'),
        studioId: studioJson.id,
        studioStartUrl: studioJson.start_url,
        xrStatus: xrRes.status,
        xrType: xrRes.headers.get('Content-Type'),
        xrId: xrJson.id,
        xrStartUrl: xrJson.start_url,
        iconStatuses,
        hasStartPanelChunk: keys.some((p) => p.includes('StartPanel')),
        hasLdiSplashChunk: keys.some((p) => p.includes('LdiVegasSplash')),
        hasShortcutOverlayChunk: keys.some((p) => p.includes('ShortcutOverlay')),
        hasLinkedPlanPaneChunk: keys.some((p) => p.includes('LinkedPlanPane')),
        hasTakeEditChunk: keys.some((p) => p.includes('takeEdit')),
        hasPatchCsvChunk: keys.some((p) => p.includes('patchCsv')),
      };
    });

    expect(offlineManifestAudit).toMatchObject({
      studioStatus: 200,
      studioType: 'application/manifest+json',
      studioId: './index.html',
      studioStartUrl: './',
      xrStatus: 200,
      xrType: 'application/manifest+json',
      xrId: './xr-show.html',
      xrStartUrl: './xr-show.html',
      hasStartPanelChunk: true,
      hasLdiSplashChunk: true,
      hasShortcutOverlayChunk: true,
      hasLinkedPlanPaneChunk: true,
      hasTakeEditChunk: true,
      hasPatchCsvChunk: true,
    });
    for (const icon of offlineManifestAudit.iconStatuses) {
      expect(icon.status, icon.src).toBe(200);
      expect(icon.bytes, icon.src).toBeGreaterThan(0);
    }

    // Phone player opens in Cinema mode; verify offline recorded-track (NOT synth fallback) Signal Tower playback
    // + two-step Show desk -> APC40 MIDI drawer.
    await expect.poll(() => studioPage.evaluate(() => window.stageforgeProbe?.rig()?.name), pollOptions)
      .toBe('Signal Tower Broadcast Rig');
    await studioPage.getByRole('button', { name: 'Play demo', exact: true }).click();
    await expect.poll(() => studioPage.evaluate(() => window.stageforgeProbe?.audioPlaybackTime() ?? 0), pollOptions)
      .toBeGreaterThan(0.15);
    await expect.poll(() => studioPage.evaluate(() => window.stageforgeProbe?.beatGrid()), pollOptions)
      .toMatchObject({ bpm: 122, offsetMs: 96 });
    expect(await studioPage.evaluate(() => window.stageforgeProbe?.demoTrackAvailable()?.bpm)).toBe(122);
    expect(offlineSwAudioResponses.some((entry) => entry.fromSw && (entry.status === 200 || entry.status === 206))).toBe(true);

    await studioPage.getByTitle('Show desk (H)', { exact: true }).click();
    const apcSection = studioPage.getByRole('complementary', { name: 'APC40 mkII Signal Tower performance' });
    await apcSection.getByRole('button', { name: 'Show desk', exact: true }).click();
    await expect(apcSection.getByText('MIDI controller connection', { exact: true })).toBeVisible();

    // Real non-webdriver Start a Show -> Play Signal Tower runbook path on the Android phone viewport.
    const phoneStartPage = await androidContext.newPage();
    await phoneStartPage.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
      try {
        window.localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
        window.localStorage.removeItem('stageforge.startPanelDismissed.v1');
        window.sessionStorage.removeItem('stageforge.startPanelDismissed.v1');
      } catch {
        // Ignore storage restrictions.
      }
    });
    trackPageErrors(phoneStartPage);
    const phoneStartNav = await phoneStartPage.goto(site.url, { waitUntil: 'networkidle' });
    expect(phoneStartNav?.fromServiceWorker()).toBe(true);
    const phoneStartDialog = phoneStartPage.getByTestId('start-panel');
    await expect(phoneStartDialog).toBeVisible();
    await phoneStartDialog.getByTestId('start-more-toggle').click();
    await expect(phoneStartPage.getByTestId('start-play-signal-tower')).toBeEnabled();
    await phoneStartPage.getByTestId('start-play-signal-tower').click();
    await expect(phoneStartDialog).toHaveCount(0);
    await expect(phoneStartPage.getByRole('button', { name: 'Pause', exact: true })).toBeVisible(pollOptions);

    // Separate fine-pointer desktop context (1280x900, non-mobile, non-touch) offline Studio launch:
    // Start a Show -> Play Signal Tower -> Walk in VR (`This page works offline.`).
    const beforeDesktopMp3Count = offlineSwAudioResponses.length;
    const desktopNav = await desktopPage.reload({ waitUntil: 'networkidle' });
    expect(desktopNav?.fromServiceWorker()).toBe(true);
    await expectRelease(desktopPage, 'A');
    const startDialog = desktopPage.getByTestId('start-panel');
    await expect(startDialog).toBeVisible();
    await startDialog.getByTestId('start-more-toggle').click();
    const playSignalTowerBtn = desktopPage.getByTestId('start-play-signal-tower');
    await expect(playSignalTowerBtn).toBeEnabled();
    await playSignalTowerBtn.click();
    await expect(startDialog).toHaveCount(0);
    await expect(desktopPage.getByRole('button', { name: 'Pause', exact: true })).toBeVisible(pollOptions);
    expect(offlineSwAudioResponses.slice(beforeDesktopMp3Count).some((entry) => entry.fromSw)).toBe(true);

    await desktopPage.getByTestId('mode-rail-vr').click();
    await expect(desktopPage.getByText('This page works offline.', { exact: true })).toBeVisible(pollOptions);

    // Offline XR cold launch + offline CDP manifest parse in the Android offline context.
    const xrOfflineNav = await xrPage.reload();
    expect(xrOfflineNav?.fromServiceWorker()).toBe(true);
    await expectRelease(xrPage, 'A');
    await expectShow(xrPage, {
      ready: true, pwaStatus: 'offline-cached', trackBytes, audioSource: 'file',
      physicalOutputInterlocked: true, safetyLimiterLocked: true,
    });
    const offlineXrCdpManifest = await readCdpManifestInfo(xrPage);
    expect(offlineXrCdpManifest.url).toBe(`${site.url}manifest.webmanifest`);
    expect(offlineXrCdpManifest.criticalErrors).toEqual([]);
    expect(offlineXrCdpManifest.appId).toBe(`${expectedOrigin}/xr-show.html`);

    // Every socket arriving while offline was destroyed, and no HTML/manifest/asset/audio request escaped the SW cache
    // (only Chromium's own browser-process Service Worker script update check may probe /stageforge/sw.js).
    expect(site.offlineBlockedRequests().filter((p) => p !== `${mount}sw.js`)).toEqual([]);
    expect(failures).toEqual([]);
  } finally {
    await androidContext.close();
  }
});

siteTest('XR2 PWA runs the shipped track and cinema show offline @safety @serial-perf', async ({ context, page, site }) => {
  test.setTimeout(120_000);
  await installFakeWebXr(page);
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

  await expect(page.getByRole('complementary', { name: 'Before entering immersive VR' })).toBeVisible();
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
  await page.getByRole('button', { name: '360° Cinema Mode', exact: true }).click();
  await expectShow(page, {
    mode: 'cinema', phase: 'running', audioState: 'playing', orientationFadeComplete: true,
    physicalOutputInterlocked: true, safetyLimiterLocked: true,
  });
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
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

siteTest('Sprint 43: cold Studio startup fetches 0 schema chunks, and offline saved-design boot, legacy v3 open, and custom XR walk load schemas from SW cache @safety @serial-perf', async ({ context, page, site }, testInfo) => {
  testInfo.setTimeout(90_000);
  const legacyV3 = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  await installFakeWebXr(page, { supported: false });
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
    } catch {
      // Ignore storage restrictions.
    }
  });
  await page.setViewportSize({ width: 1280, height: 800 });

  const onlinePageSchemaRequests = [];
  page.on('request', (request) => {
    // Only record top-level window requests (exclude the Service Worker's own install precache fetches).
    if (!request.frame()) return;
    const pathname = new URL(request.url()).pathname;
    if (/show-v\d+\.schema-[^/]+\.js$/.test(pathname)) {
      onlinePageSchemaRequests.push(pathname);
    }
  });

  await page.goto(`${site.url}?ui=focused&probe`, { waitUntil: 'networkidle' });
  await expectRelease(page, 'A');
  await expectController(page, firstInstallTimeout);
  expect(onlinePageSchemaRequests).toEqual([]);

  const cacheAudit = await page.evaluate(async () => {
    const cacheName = (await caches.keys()).find((name) => name.startsWith('stageforge-pwa-'));
    const cache = cacheName ? await caches.open(cacheName) : null;
    const keys = cache ? (await cache.keys()).map((req) => new URL(req.url).pathname) : [];
    const schemaVersions = [];
    for (let v = 1; v <= 24; v++) {
      if (keys.some((p) => new RegExp(`/show-v${v}\\.schema-[^/]+\\.js$`).test(p))) schemaVersions.push(v);
    }
    return {
      hasLoadersChunk: keys.some((p) => /\/showSchemaLoaders-[^/]+\.js$/.test(p)),
      schemaVersions,
    };
  });
  expect(cacheAudit.hasLoadersChunk).toBe(true);
  expect(cacheAudit.schemaVersions).toHaveLength(24);

  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text());
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    const error = request.failure()?.errorText;
    if (url.protocol === 'blob:' && error === 'net::ERR_ABORTED') return;
    failures.push(`${request.url()} ${error}`);
  });

  // Cut all network access (both server socket destroy and Chromium offline state).
  site.setServerOffline(true);
  await context.setOffline(true);

  // 1. Open a legacy v3 show JSON 100% offline -> loads showSchemaLoaders + show-v3.schema-*.js from SW cache.
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const filesDialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(filesDialog).toBeVisible(pollOptions);
  await filesDialog.getByLabel('Open show file').setInputFiles({
    name: 'native-authoring-v3.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacyV3)),
  });
  await expect(filesDialog).toBeHidden(pollOptions);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.name), pollOptions)
    .toBe(legacyV3.rig.name);

  // 2. Adopt it as the local design 100% offline -> loads show-v18.schema-*.js from SW cache and writes localStorage.
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await expect(filesDialog).toBeVisible(pollOptions);
  const savedDesignSchema = page.waitForResponse(response => /\/show-v22\.schema-[^/]+\.js$/.test(new URL(response.url()).pathname));
  await filesDialog.getByRole('button', { name: 'Save as local design', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.localStorage.getItem('stageforge.design.v1'))), pollOptions)
    .toBe(true);
  // Saving writes localStorage before its background schema fetch has necessarily finished.
  const schemaResponse = await savedDesignSchema;
  expect(schemaResponse.fromServiceWorker()).toBe(true);
  expect(await schemaResponse.finished()).toBeNull();

  // 3. Reload Studio 100% offline -> main.tsx preloads only the saved design schema before first render.
  const reloadNav = await page.reload({ waitUntil: 'domcontentloaded' });
  expect(reloadNav?.fromServiceWorker()).toBe(true);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.name), pollOptions)
    .toBe(legacyV3.rig.name);
  await expect(page.getByText(/saved local design could not be read/i)).toHaveCount(0);

  // 4. Walk in VR 100% offline -> stages IndexedDB handoff and verifies show schema inside xr-show.html?walk=<id>.
  await page.getByTestId('mode-rail-vr').click();
  await expect(page).toHaveURL(/\/stageforge\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, pollOptions);
  await expect(page.getByRole('heading', { name: legacyV3.rig.name, exact: true })).toBeVisible(pollOptions);
  await expect(page.getByText(/STAGEFORGE 3D · (?:CUSTOM STAGE|RECORDED TAKE) VR/)).toBeVisible(pollOptions);
  await expect(page.getByText('This page works offline.', { exact: true })).toBeVisible(pollOptions);

  expect(site.offlineBlockedRequests().filter((p) => p !== `${mount}sw.js`)).toEqual([]);
  expect(failures).toEqual([]);
});

siteTest('cold standalone XR admits a Meshopt and Basis GLB offline using precached lazy codecs @serial-perf', async ({ page, browser, site }) => {
  test.setTimeout(120_000);
  await openDesk(page, site.url + '?probe&no-sw');
  const designer = await openDesigner(page);
  await designer.getByLabel('Design name').fill('Offline compressed XR show');
  await designer.getByLabel('Upload custom GLB 3D model').setInputFiles({
    name: 'compressed-xr.glb',
    mimeType: 'model/gltf-binary',
    buffer: await buildCompressedUserGlb({ uastc: true }),
  });
  await expect(designer.getByTestId('glb-preview-dimensions')).toContainText('2 m W × 1 m D × 2 m H');
  await designer.getByRole('button', { name: 'Place model', exact: true }).click();
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save show bundle', exact: true }).click();
  const buffer = await readFile(await (await download).path());
  await page.close();

  const xr = await browser.newContext();
  try {
    await xr.addInitScript(observeBasisWorker);
    const codecChunk = /\/assets\/userGlb(Meshopt|Basis)-[^/]+\.js$/;
    const codecRequests = [];
    // Page requests exclude the service worker's own precache downloads.
    const install = await xr.newPage();
    install.on('request', request => {
      if (codecChunk.test(request.url())) codecRequests.push(request.url());
    });
    await install.goto(site.url + xrUrl);
    await expectController(install, firstInstallTimeout);
    await expect.poll(() => workerPrecacheReady(install), pollOptions).toBe(true);
    expect(codecRequests).toEqual([]);
    await install.close();

    site.setServerOffline(true);
    await xr.setOffline(true);
    const standalone = await xr.newPage();
    const deliveredCodecs = new Map();
    standalone.on('response', response => {
      const codec = response.url().match(codecChunk)?.[1];
      if (codec) deliveredCodecs.set(codec, { cached: response.fromServiceWorker(), ok: response.ok() });
    });
    const navigation = await standalone.goto(site.url + xrUrl);
    expect(navigation?.fromServiceWorker()).toBe(true);
    expect(deliveredCodecs.size).toBe(0);
    await expect(standalone.getByTestId('xr-open-bundle-button')).toBeEnabled(pollOptions);
    await standalone.getByTestId('xr-open-bundle-input').setInputFiles({
      name: 'compressed-xr.stageforge.zip', mimeType: 'application/zip', buffer,
    });
    await expect(standalone).toHaveURL(/xr-show\.html\?walk=/);
    await expect.poll(() => standalone.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 20_000 }).toMatchObject({
      title: 'Offline compressed XR show',
      userModels: { entries: 1, cachedTemplates: 1 },
      xrAdmission: { admittedCount: 1, placeholderCount: 0, notice: null },
    });
    expect(Object.fromEntries(deliveredCodecs)).toEqual({
      Meshopt: { cached: true, ok: true }, Basis: { cached: true, ok: true },
    });
    expect(await standalone.evaluate(() => window.basisWorkerResults)).toEqual([[8, 8, 4]]);
    expect(site.offlineBlockedRequests().filter(path => path !== `${mount}sw.js`)).toEqual([]);
  } finally {
    await xr.close();
  }
});

siteTest('XR2 PWA recovers from a stalled HTML response in three seconds @safety @serial-perf', async ({ page, site }) => {
  test.setTimeout(120_000);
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

siteTest('XR2 PWA retains the open editor offline until release B can retire release A @safety @serial-perf', async ({ context, page, site }, testInfo) => {
  testInfo.setTimeout(120_000);
  const editor = `${site.url}?probe`;
  const show = site.url + xrUrl;
  const initialEditor = await page.goto(editor);
  expect(initialEditor?.fromServiceWorker()).toBe(false);
  expect(await initialEditor?.headerValue('Cache-Control')).toBe('public, max-age=600');
  await expectRelease(page, 'A');
  await expectController(page, firstInstallTimeout);
  const before = await projectCaches(page);
  expect(before).toHaveLength(1);
  await expect(page.getByTestId('studio-shortcuts-btn')).toBeVisible();
  const initialCues = await page.locator('.cue-list-row').count();
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  await expect(page.locator('.cue-list-row')).toHaveCount(initialCues + 1);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some(({ name }) => name.includes('ShortcutOverlay')))).toBe(false);

  const replacement = await page.evaluateHandle(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const incumbent = navigator.serviceWorker.controller;
    const postMessage = incumbent.postMessage;
    const trace = { installed: false, statusProbes: 0 };
    incumbent.postMessage = (message, ...options) => {
      if (message?.type === 'stageforge-pwa-status') trace.statusProbes++;
      return postMessage.call(incumbent, message, ...options);
    };
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing ?? registration.waiting;
      const observe = () => { if (worker.state === 'installed') trace.installed = true; };
      worker.addEventListener('statechange', observe);
      observe();
    }, { once: true });
    return { trace, restore: () => { delete incumbent.postMessage; } };
  });
  site.deploy('B');
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state), pollOptions).toBe('installed');
  await expect.poll(() => replacement.evaluate(({ trace }) => trace.installed), pollOptions).toBe(true);
  const incumbentStatusProbes = await replacement.evaluate(({ trace, restore }) => {
    restore();
    return trace.statusProbes;
  });
  await replacement.dispose();
  expect(incumbentStatusProbes).toBe(0);
  await expect.poll(site.workerRequests, pollOptions).toContain('B');
  expect(await projectCaches(page)).toEqual(expect.arrayContaining(before));

  // New tabs use the controlling generation even though the server already has B.
  const editorPage = await context.newPage();
  const showPage = await context.newPage();
  const upgradedEditor = await editorPage.goto(editor);
  expect(upgradedEditor?.fromServiceWorker()).toBe(true);
  await expectRelease(editorPage, 'A');
  const upgradedShow = await showPage.goto(show);
  expect(upgradedShow?.fromServiceWorker()).toBe(true);
  await expectRelease(showPage, 'A');
  await expectOnlineShowReady(showPage);

  await context.setOffline(true);
  site.setServerOffline(true);
  await showPage.reload();
  await expectRelease(showPage, 'A');
  await expectShow(showPage, { ready: true, pwaStatus: 'offline-cached', trackBytes });
  await expect(showPage.getByText('Saved for offline use', { exact: true })).toBeVisible();
  const lazyResponse = page.waitForResponse(response => response.url().includes('ShortcutOverlay'));
  await page.getByTestId('studio-shortcuts-btn').click();
  await expect(page.getByTestId('shortcut-overlay')).toContainText('Keyboard & 3D Navigation Shortcuts (A)');
  expect((await lazyResponse).fromServiceWorker()).toBe(true);
  await expect(page.locator('.cue-list-row')).toHaveCount(initialCues + 1);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  expect(await projectCaches(page)).toEqual(expect.arrayContaining(before));

  await context.setOffline(false);
  site.setServerOffline(false);
  const observer = await context.newPage();
  await observer.goto(new URL('/outside-scope', site.url).href);
  await editorPage.close();
  await showPage.close();
  await page.close();
  await expect.poll(async () => (await projectCaches(observer)).filter(name => before.includes(name)), pollOptions).toEqual([]);
  expect(await projectCaches(observer)).toHaveLength(1);
  await context.setOffline(true);
  site.setServerOffline(true);
  expect((await observer.goto(show))?.fromServiceWorker()).toBe(true);
  await expectRelease(observer, 'B');
  await expectShow(observer, { ready: true, pwaStatus: 'offline-cached', trackBytes, audioSource: 'file' });
});

siteTest('Cold XR recovers from a rejected registration and a failed precache @serial-perf', async ({ page, site }) => {
  site.failWorkerScripts(1);
  site.failPrecache('ShortcutOverlay-', 2);
  site.failCacheWrite('LinkedPlanPane-', 1);
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);
  expect(site.workerRequests()).toEqual(['A', 'A', 'A']);
  expect(site.lifecycle()).toEqual(expect.arrayContaining([
    expect.stringContaining('register rejected'),
    expect.stringMatching(/Precache failed.*ShortcutOverlay-.*HTTP 503/),
    expect.stringContaining('worker redundant'),
  ]));
  expect(await projectCaches(page)).toHaveLength(1);
});

siteTest('Cold Studio stops after bounded cache write failures and recovers on reconnect @serial-perf', async ({ context, page, site }) => {
  site.failCacheWrite('ShortcutOverlay-', 100);
  await page.goto(`${site.url}?probe`);
  await expect.poll(() => site.lifecycle().filter(line => line.includes('worker redundant')).length, pollOptions).toBe(3);
  expect(site.workerRequests()).toEqual(['A', 'A', 'A']);
  expect(site.lifecycle()).toContainEqual(expect.stringMatching(/Precache failed.*ShortcutOverlay-.*Injected cache write failure/));
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  expect(await projectCaches(page)).toEqual([]);

  await context.setOffline(true);
  site.failCacheWrite('ShortcutOverlay-', 0);
  await context.setOffline(false);
  await expectController(page, firstInstallTimeout);
  expect(site.workerRequests()).toEqual(['A', 'A', 'A', 'A']);
});

siteTest('Detroit only publishes offline readiness for the seven shipped MP3s @serial-perf', async ({ context, page, site }) => {
  test.setTimeout(120_000);
  const detroit = `${site.url}xr-show.html?probe&concert=detroit`;
  await installFakeWebXr(page, { supported: false });
  await page.goto(detroit);
  await expectController(page, firstInstallTimeout);
  const save = page.getByRole('button', { name: 'Save Detroit audio offline' });
  const ready = page.getByText('Detroit Offline Ready', { exact: true });
  for (const [fault, error] of [
    ['html', 'did not return MP3 audio'], ['truncated', 'audio download is truncated'], ['oversized', 'exceeds the shipped byte size'],
  ]) {
    site.failDetroitAudio(fault);
    await save.click();
    await expect(page.getByText(error, { exact: false })).toBeVisible();
    await expect(ready).toHaveCount(0);
  }
  site.failDetroitAudio(null);
  site.stallSecondTrack(true);
  await save.click();
  await expect(page.getByText(/1\/7 saved/)).toBeVisible();
  await expect(page.getByText('Leaving this screen cancels the download.')).toBeVisible();
  const cancel = page.getByRole('button', { name: 'Cancel download' });
  await cancel.click();
  await expect(page.getByText('Download cancelled.')).toBeVisible();
  const remove = page.getByRole('button', { name: 'Remove offline audio' });
  await expect(remove).toBeVisible();
  await page.evaluate(() => {
    navigator.storage.persist = () => new Promise(resolve => { window.finishStorageCheck = resolve; });
  });
  await save.click();
  await expect(page.getByText('Checking saved concert tracks…')).toBeVisible();
  await cancel.click();
  await page.evaluate(() => {
    delete navigator.storage.persist;
    window.finishStorageCheck(false);
  });
  await expect(page.getByText('Download cancelled.')).toBeVisible();
  await remove.click();
  await expect.poll(() => page.evaluate(() => caches.has('stageforge-concert-media-v1:' + encodeURIComponent(new URL('./', location.href).pathname))), pollOptions).toBe(false);
  site.stallSecondTrack(false);
  await page.evaluate(async () => {
    const cache = await caches.open('stageforge-concert-media-v1:' + encodeURIComponent(new URL('./', location.href).pathname));
    await cache.put('demo/detroit/01-intro.mp3', new Response('corrupt', { headers: { 'Content-Type': 'audio/mpeg' } }));
  });
  await save.click();
  await expect(ready).toBeVisible({ timeout: 30_000 });
  await context.setOffline(true);
  site.setServerOffline(true);
  await page.reload();
  await expect(ready).toBeVisible(pollOptions);
  await expectShow(page, { ready: true, pwaStatus: 'offline-cached', audioSource: 'file' });
});

siteTest('A plain address offline opens Signal Tower with a notice, unless Detroit Act 1 is saved @serial-perf', async ({ context, page, site }) => {
  test.setTimeout(120_000);
  await installFakeWebXr(page, { supported: false });
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);
  await context.setOffline(true);
  const plain = `${site.url}xr-show.html?probe`; // front-door: default
  await page.goto(plain);
  await expectShow(page, {
    ready: true, showId: 'signal-tower',
    notice: "You're offline, so here is Signal Tower. Detroit needs a connection the first time.",
  });
  await context.setOffline(false);
  await page.evaluate(async () => {
    const cache = await caches.open('stageforge-concert-media-v1:' + encodeURIComponent(new URL('./', location.href).pathname));
    await cache.put('demo/detroit/01-intro.mp3', new Response('x', { headers: { 'Content-Type': 'audio/mpeg' } }));
  });
  await context.setOffline(true);
  await page.goto(plain);
  await expectShow(page, { showId: 'detroit-concert', notice: '' });

  // VR 2 M2: when navigator.onLine stays true on a dead uplink or captive portal with no saved Detroit music,
  // a plain address must still fall back to precached Signal Tower with sound instead of hanging or going silent.
  await context.setOffline(false);
  await page.evaluate(() => caches.delete('stageforge-concert-media-v1:' + encodeURIComponent(new URL('./', location.href).pathname)));
  try {
    site.failDetroitAudio('html');
    await page.goto(plain);
    await expectShow(page, {
      ready: true, showId: 'signal-tower', audioSource: 'file',
      notice: "Couldn't reach Detroit's music, so here is Signal Tower. Detroit needs a connection the first time.",
    });
    site.failDetroitAudio('stall');
    await page.goto(plain);
    await expectShow(page, {
      ready: true, showId: 'signal-tower', audioSource: 'file',
      notice: "Couldn't reach Detroit's music, so here is Signal Tower. Detroit needs a connection the first time.",
    });
  } finally {
    site.failDetroitAudio(null);
  }
});

siteTest('XR keeps the concert available when the optional offline controls chunk fails @serial-perf', async ({ page, site }) => {
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);
  const removed = await page.evaluate(async () => {
    const generation = (await caches.keys()).find(name => name.startsWith('stageforge-pwa-'));
    const cache = await caches.open(generation);
    const module = (await cache.keys()).find(request => request.url.includes('DetroitOfflineAudio-'));
    return module && cache.delete(module);
  });
  expect(removed).toBe(true);
  site.failPrecache('DetroitOfflineAudio-', 1);
  await page.getByRole('button', { name: /Detroit.*Concert/i }).click();
  await expect(page.getByText('Offline audio controls unavailable.')).toBeVisible();
  await expectShow(page, { ready: true, audioSource: 'file' });
  await expect(page.getByRole('heading', { name: /Detroit/i })).toBeVisible();
});

siteTest('XR2 PWA stable worker URL tears down its registration and every project cache @safety @serial-perf', async ({ page, site }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type === 'stageforge-sw-killswitch') sessionStorage.setItem('stageforge-killswitch-witness', 'received');
    });
  });
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);
  // Caches are scoped per deployment path: this scope's retired generation goes, another deployment's stays.
  const foreignCache = 'stageforge-pwa-' + encodeURIComponent('/other-deployment/') + ':retired';
  await page.evaluate(async (foreign) => {
    await caches.open('stageforge-pwa-' + encodeURIComponent(new URL('./', location.href).pathname) + ':retired');
    await caches.open(foreign);
    await caches.open('unrelated-e2e-cache');
  }, foreignCache);
  expect(await projectCaches(page)).toHaveLength(3);

  site.deployKillSwitch();
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await expect.poll(site.workerRequests, pollOptions).toContain('kill');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('stageforge-killswitch-witness')), pollOptions).toBe('received');
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), pollOptions).toBe(0);
  await expect.poll(() => projectCaches(page), pollOptions).toEqual([foreignCache]);
  expect((await page.evaluate(() => caches.keys())).sort()).toEqual([foreignCache, 'unrelated-e2e-cache'].sort());
  expect((await readShow(page)).pwaStatus).toBe('disabled');
});

siteTest('An explicit PWA reset clears offline caches even when registration lookup rejects @serial-perf', async ({ page, site }) => {
  await page.addInitScript(() => {
    if (new URLSearchParams(location.search).has('sw-reset')) {
      navigator.serviceWorker.getRegistration = async () => { throw new Error('Injected registration lookup failure'); };
    }
  });
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);
  await page.evaluate(async () => {
    await caches.open('stageforge-concert-media-v1:' + encodeURIComponent(new URL('./', location.href).pathname));
    await caches.open('unrelated-e2e-cache');
  });
  await page.goto(`${site.url}${xrUrl}&sw-reset=1`);
  await expectShow(page, { pwaStatus: 'disabled' });
  await expect.poll(() => page.evaluate(() => caches.keys()), pollOptions).toEqual(['unrelated-e2e-cache']);
  await expect.poll(() => site.lifecycle(), pollOptions).toContainEqual(expect.stringContaining('Injected registration lookup failure'));
});

siteTest('PWA reset loads the deployed shell when the old worker is still active @serial-perf', async ({ context, page, site }) => {
  await page.goto(site.url + xrUrl);
  await expectOnlineShowReady(page);
  await page.evaluate(async () => {
    await caches.open('stageforge-concert-media-v1:' + encodeURIComponent(new URL('./', location.href).pathname));
    await caches.open('unrelated-e2e-cache');
  });
  site.deploy('B');
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state), pollOptions).toBe('installed');

  const resetPage = await context.newPage();
  const response = await resetPage.goto(`${site.url}${xrUrl}&sw-reset=1`);
  expect(response?.fromServiceWorker()).toBe(false);
  await expectRelease(resetPage, 'B');
  await expectShow(resetPage, { pwaStatus: 'disabled' });
  await expect.poll(() => resetPage.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), pollOptions).toBe(0);
  await expect.poll(() => resetPage.evaluate(() => caches.keys()), pollOptions).toEqual(['unrelated-e2e-cache']);
});
