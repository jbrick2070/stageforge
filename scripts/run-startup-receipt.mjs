// Opt-in diagnostic for a running default production preview. See --help.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { open, realpath } from 'node:fs/promises';
import { arch, cpus, hostname, platform, release, totalmem } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, expect } from '@playwright/test';
import { createStartupLedger, pairStartupRequests, reconcileStartupResources, startupCheckpoint } from './lib/startup-ledger.mjs';
import { observeStudioStartup } from './lib/startup-studio-observer.mjs';

const usage = `node scripts/run-startup-receipt.mjs --url http://127.0.0.1:4179/ --out <new-external-json-file>
  [--show club|detroit] [--pairs 1..5]

Run against the already verified default production build with installed Chrome.
Pairs alternate cold → HTTP-primed and HTTP-primed → cold after the first cold sample.
Vite preview sends no-cache by default. Revalidation is recorded when observed.
The output directory must exist and the receipt must be a new file.`;
const shows = {
  club: '?build=eyJ2IjoxLCJyb29tIjoiY2x1YiIsInRydXNzIjoic3RyYWlnaHQiLCJzdGFnZSI6InBsYWluIiwiaGVpZ2h0TSI6NCwid2lkdGhNIjo4LCJyb3dzIjpbIncuYi53LmIudyJdLCJmbG9vciI6ImsuLi5oLi4uayIsImNyb3dkIjowLjcsIm1vb2QiOjIsImhhemUiOjAuNDUsIm5hbWUiOiIifQ&probe&no-sw&ui=focused',
  detroit: '?concert=detroit&act=1&probe&no-sw',
};
const viewport = { width: 1280, height: 800 };
const sampleDeadlineMs = 120_000;
const digest = value => createHash('sha256').update(value).digest('hex');
const staticAsset = /\.(?:m?js|css|svg|png|jpe?g|webp|avif|json|bin|glb|gltf|woff2?|ktx2|wasm)$/i;
const emptyOrigin = {
  root: 'svg', type: 'image/svg+xml', scripts: 0, local: [], session: [], databases: [],
  cacheStorage: [], controlled: false, registrations: 0,
};

async function inspectInert(page) {
  return page.evaluate(async () => ({
    root: document.documentElement.localName, type: document.contentType, scripts: document.getElementsByTagName('script').length,
    local: Object.keys(localStorage), session: Object.keys(sessionStorage),
    databases: (await indexedDB.databases()).map(db => db.name), cacheStorage: await caches.keys(),
    controlled: Boolean(navigator.serviceWorker.controller), registrations: (await navigator.serviceWorker.getRegistrations()).length,
  }));
}

async function prime(page, urls) {
  return page.evaluate(async urls => {
    const results = [];
    let index = 0;
    async function worker() {
      while (index < urls.length) {
        const url = urls[index++];
        try {
          if (new URL(url).origin !== location.origin) throw Error('Nonlocal seed URL.');
          const reply = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
          const bytes = (await reply.arrayBuffer()).byteLength;
          results.push({ url, status: reply.status, bytes, cacheControl: reply.headers.get('cache-control') });
        } catch (error) {
          results.push({ url, error: String(error) });
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    return results.sort((a, b) => a.url.localeCompare(b.url));
  }, urls);
}

async function mark(page, name, value) {
  await page.evaluate(({ name, value }) => window.__startupReceipt.mark(name, value), { name, value });
}

async function clubEdit(page) {
  const ui = id => page.getByTestId(id);
  await ui('cinema-build').click();
  await ui('easy-mode-pieces').click();
  if (await ui('easy-mirror').getAttribute('aria-pressed') === 'true') await ui('easy-mirror').click();
  await expect(ui('easy-piece-add-w')).toBeEnabled();
  // Compare the full application rig and engine rig as well as the authored document,
  // cue, and engine look. A matching Wing count alone cannot prove exact Undo.
  await page.evaluate(() => {
    const read = () => {
      const probe = window.stageforgeProbe;
      const host = probe.getOfflineSessionHost();
      return JSON.stringify({ rig: probe.rig(), installedRig: host.currentRig, document: probe.authoredDocument(),
        activeCue: probe.activeCueId(), look: host.currentState, outputLive: probe.dmxLive() });
    };
    window.__startupReceipt.edit = { read, before: read() };
    window.__startupReceipt.mark('wingControlEnabled');
  });
  await mark(page, 'wingClickStarted');
  await ui('easy-piece-add-w').click();
  await page.waitForFunction(() => {
    const { edit, mark } = window.__startupReceipt;
    const probe = window.stageforgeProbe;
    const hasWing = rig => rig?.platforms?.some(platform => platform.id === 'easy-piece-1');
    if (!hasWing(probe.rig()) || !hasWing(probe.getOfflineSessionHost().currentRig)) return false;
    edit.added = edit.read();
    mark('wingAccepted');
    return true;
  }, null, { timeout: 10_000 });
  await mark(page, 'undoClickStarted');
  await ui('easy-undo').click();
  await page.waitForFunction(() => {
    const { edit, mark } = window.__startupReceipt;
    edit.after = edit.read();
    if (edit.after !== edit.before) return false;
    mark('exactUndo');
    return true;
  }, null, { timeout: 10_000 });
}

async function detroitControl(page) {
  const dock = page.getByTestId('studio-concert-bar');
  const trigger = dock.getByRole('button', { name: /Act 1\/7/ });
  const sheet = dock.getByRole('dialog', { name: 'Detroit 7-Act Concert acts' });
  await mark(page, 'concertDockClickStarted');
  await trigger.click();
  await sheet.waitFor({ state: 'visible' });
  await expect(sheet.getByRole('button', { name: /^Act 1\b/ })).toHaveAttribute('aria-pressed', 'true');
  await mark(page, 'concertDockAcknowledged');
  await sheet.getByRole('button', { name: 'Hide acts' }).click();
  await expect(sheet).toHaveCount(0);
  await mark(page, 'concertDockClosed');
}

async function collect(page, sample, ledger) {
  const state = await page.evaluate(() => {
    const observer = window.__startupReceipt;
    observer?.stop();
    const probe = window.stageforgeProbe;
    const gl = probe?.getOfflineSessionHost()?.renderer?.getContext();
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    const { before, added, after } = observer?.edit ?? {};
    return {
      observations: observer?.data ?? { marks: {}, errors: [] }, before, added, after,
      gpuRenderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
      outputLive: probe?.dmxLive() ?? null, act: probe?.concertState(),
      timeOrigin: performance.timeOrigin, measuredUntilMs: performance.now(),
      timing: [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
        .map(entry => ({ url: entry.name, startTime: entry.startTime, responseEnd: entry.responseEnd,
          initiatorType: entry.initiatorType, encodedBodySize: entry.encodedBodySize, transferSize: entry.transferSize,
          deliveryType: entry.deliveryType, responseStatus: entry.responseStatus })),
    };
  });
  const { before, added, after, timing, ...observed } = state;
  Object.assign(sample, observed);
  if (before) {
    sample.edit = { beforeSha256: digest(before), addedSha256: added ? digest(added) : null,
      undoSha256: after ? digest(after) : null, exactUndo: before === after };
  }
  sample.resources = reconcileStartupResources(ledger.snapshot(), timing, state.timeOrigin);
  sample.checkpoints = Object.fromEntries(Object.entries(state.observations.marks).map(([name, { ms }]) =>
    [name, startupCheckpoint(sample.resources, state.timeOrigin, ms)]));
  sample.checkpoints.sampleEnd = startupCheckpoint(sample.resources, state.timeOrigin, state.measuredUntilMs);
}

export async function withStartupDeadline(run, timeoutMs = sampleDeadlineMs) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Startup sample did not finish within ${timeoutMs} ms.`);
      error.name = 'StartupDeadlineError';
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function measureSample(browser, { origin, show }, sample, seedUrls, progress, signal) {
  sample.browser = browser.version();
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const cdp = await context.newCDPSession(page);
  const ledger = createStartupLedger(cdp);
  await cdp.send('Network.enable');
  page.on('pageerror', error => sample.pageErrors.push(error.message));
  const inert = await page.goto(new URL('favicon.svg', origin).href, { timeout: 12_000 });
  assert.equal(inert.status(), 200);
  assert.equal(page.url(), new URL('favicon.svg', origin).href, 'The inert asset redirected.');
  sample.inertBefore = await inspectInert(page);
  assert.deepEqual(sample.inertBefore, emptyOrigin);
  sample.primed = await prime(page, seedUrls);
  sample.inertAfter = await inspectInert(page);
  assert.deepEqual(sample.inertAfter, emptyOrigin);

  await page.addInitScript(observeStudioStartup, show);
  ledger.begin(origin.origin);
  const url = new URL(shows[show], origin).href;
  try {
    const response = await page.goto(url, { waitUntil: 'commit', timeout: 12_000 });
    assert.equal(response?.url(), url, 'The selected show redirected or failed to commit.');
    const [body, headers] = await Promise.all([response.body(), response.allHeaders()]);
    sample.document = { sha256: digest(body), bytes: body.length, status: response.status(),
      cacheControl: headers['cache-control'] ?? null, contentType: headers['content-type'] ?? null };
    assert.match(body.toString(), /<script\b[^>]*\bsrc="\/assets\/.+?\.js"/,
      'Expected the default production HTML entry under /assets/.');
    await page.waitForFunction(() => {
      const marks = window.__startupReceipt?.data.marks;
      return marks?.firstUsefulDraw || marks?.savedDocumentConsent || marks?.physicalOutputLive;
    }, null, { timeout: 30_000 });
    assert.ok(await page.evaluate(() => Boolean(window.__startupReceipt.data.marks.firstUsefulDraw)),
      'Startup showed a consent prompt or live output before the first useful draw.');
    if (show === 'club') await clubEdit(page);
    else await detroitControl(page);
    // Optional work has a separate observation window. Missing marks remain diagnostic.
    await page.waitForFunction(() => {
      const { marks } = window.__startupReceipt.data;
      return performance.now() >= 5000 && marks.deckInstalled && marks.crowdSettled;
    }, null, { timeout: 12_000 }).catch(error => {
      if (error.name !== 'TimeoutError') throw error;
      sample.optionalWindowExpired = true;
    });
  } catch (error) {
    if (signal.aborted) return;
    progress.startupError = error;
  }
  sample.externalOrigins = [...ledger.outside];
  sample.externalWebSocketOrigins = [...ledger.outsideWebSockets];
  progress.collecting = true;
  try {
    await collect(page, sample, ledger);
  } catch (error) {
    if (signal.aborted) return;
    sample.collectionError = error.message;
    progress.startupError ??= error;
  }
  progress.collecting = false;
  if (progress.startupError) throw progress.startupError;
  assert.deepEqual(sample.externalOrigins, []);
  assert.deepEqual(sample.externalWebSocketOrigins, []);
  assert.deepEqual(sample.pageErrors, []);
  assert.deepEqual(sample.observations.errors, []);
  assert.equal(sample.observations.timingBufferFull, false);
  assert.equal(sample.outputLive, false);
  assert.ok(!sample.observations.marks.physicalOutputLive);
  assert.ok(!sample.observations.marks.savedDocumentConsent);
  assert.ok(sample.gpuRenderer && !/swiftshader|llvmpipe|software|basic render|warp/i.test(sample.gpuRenderer),
    `Hardware renderer required for timing, received ${sample.gpuRenderer ?? 'unreported'}.`);
}

async function runSample(settings, sample, seedUrls) {
  const browser = await chromium.launch({ channel: 'chrome', timeout: 30_000, args: [
    '--proxy-server=http://127.0.0.1:1', `--proxy-bypass-list=<-loopback>;${settings.origin.host}`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-quic',
    '--disable-background-networking', '--mute-audio',
  ] });
  const progress = {};
  let failure;
  try {
    await withStartupDeadline(signal => measureSample(browser, settings, sample, seedUrls, progress, signal));
  } catch (error) {
    if (error.name === 'StartupDeadlineError') {
      sample.watchdogError = error.message;
      if (progress.collecting) sample.collectionError = error.message;
    }
    failure = progress.startupError ?? error;
    throw failure;
  } finally {
    try {
      await browser.close();
    } catch (error) {
      sample.browserCloseError = error.message;
      if (!failure) throw error;
    }
  }
}

export function startupSeedUrls(sample, origin) {
  return [...new Set(sample.resources.requests.filter(row => {
    const url = new URL(row.url);
    return url.origin === origin.origin && !url.username && !url.password && row.method === 'GET'
      && !row.serviceWorker && row.type !== 'Document' && row.type !== 'Media'
      && row.status === 200 && row.outcome === 'completed' && staticAsset.test(url.pathname)
      && url.pathname !== '/favicon.svg'
      && !/\bno-store\b/i.test(row.cacheControl ?? '');
  }).map(row => row.url))].sort();
}

export function firstSeedRequestReuse(seedUrls, requests) {
  const seeds = new Set(seedUrls);
  const counts = { seeds: seeds.size, requested: 0, directlyReused: 0, revalidated: 0 };
  for (const row of requests) {
    if (row.occurrence !== 1 || !seeds.delete(row.url)) continue;
    counts.requested++;
    if (row.outcome === 'completed' && row.source === 'cache') counts.directlyReused++;
    if (row.outcome === 'completed' && row.source === 'revalidated') counts.revalidated++;
  }
  return { ...counts, reused: counts.directlyReused + counts.revalidated };
}

export function summarizeStartupMilestones(samples) {
  return Object.fromEntries(['cold', 'primed'].map(mode => {
    const values = new Map();
    for (const sample of samples.filter(row => row.valid && row.mode === mode)) {
      for (const [name, { ms }] of Object.entries(sample.observations.marks)) {
        if (!values.has(name)) values.set(name, []);
        values.get(name).push(ms);
      }
    }
    const milestones = Object.fromEntries([...values].map(([name, values]) => {
      const sorted = values.sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const medianMs = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      return [name, { observations: sorted.length, medianMs }];
    }));
    return [mode, milestones];
  }));
}

export function parseStartupOrigin(value) {
  assert.match(value, /^http:\/\/127\.0\.0\.1:\d+\/?$/, 'Use an explicit loopback HTTP origin and port.');
  const origin = new URL(value);
  assert.ok(Number(origin.port) > 0, 'Use a nonzero port other than the default HTTP port.');
  return origin;
}

export async function openStartupReceiptOut(requested) {
  assert.match(requested, /\.json$/i, 'Use a .json receipt filename.');
  const directory = await realpath(dirname(requested));
  const fromCheckout = relative(await realpath(new URL('../', import.meta.url)), directory);
  assert.ok(isAbsolute(fromCheckout) || fromCheckout === '..' || fromCheckout.startsWith('..' + sep),
    'Write the receipt outside the checkout.');
  return open(resolve(directory, basename(requested)), 'wx');
}

async function main() {
  const { values } = parseArgs({ options: {
    url: { type: 'string' }, out: { type: 'string' }, show: { type: 'string', default: 'club' },
    pairs: { type: 'string', default: '1' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  assert.ok(values.url && values.out, usage);
  const origin = parseStartupOrigin(values.url);
  const { show } = values;
  assert.ok(Object.hasOwn(shows, show), 'Choose club or detroit.');
  assert.match(values.pairs, /^[1-5]$/, 'Choose one to five alternating pairs.');
  const requested = resolve(values.out);
  const output = await openStartupReceiptOut(requested);
  const report = {
    version: 1, target: 'Studio browser on default production preview', show, url: new URL(shows[show], origin).href,
    capturedAt: new Date().toISOString(), viewport, sampleDeadlineMs,
    host: { hostname: hostname(), platform: platform(), release: release(), arch: arch(),
      cpu: cpus()[0]?.model, memoryBytes: totalmem() },
    conditions: [
      'Each leg uses a new Chrome process and context. OS, driver and filesystem caches may persist.',
      'No Playwright routing. Service workers are blocked and no-sw is in the URL. Workers outside the page CDP target are excluded.',
      'Both legs load the same inert SVG before timing. Primed legs fetch static GET URLs from the first cold sample without opening a saved show.',
      'Priming reuse counts successful cache or revalidation evidence on the first navigation request for each unique seed URL.',
      'Draw means a target-stage object submitted through the natural main viewport with no covering modal and a hittable canvas. It is neither a pixel-readback nor GPU timing.',
      'Control timings include automation and observation. The Club edit starts after the initial draw and before any optional wait. Detroit measures its dock on Act 1.',
      'Page Resource Timing sizes and CDP encoded sizes are reported separately for HTTP(S). Local schemes are excluded and WebSocket origins are tracked separately. Incomplete transfers can have unknown bytes. Priming bytes are separate.',
    ], samples: [], pairs: [], seedUrls: [],
  };
  try {
    let baseline;
    for (let pair = 1; pair <= Number(values.pairs); pair++) {
      const modes = pair % 2 ? ['cold', 'primed'] : ['primed', 'cold'];
      const legs = {};
      for (const mode of modes) {
        const sample = { pair, mode, valid: false, pageErrors: [] };
        report.samples.push(sample);
        legs[mode] = sample;
        await runSample({ origin, show }, sample, mode === 'primed' ? report.seedUrls : []);
        baseline ??= sample;
        if (!report.seedUrls.length) report.seedUrls = startupSeedUrls(sample, origin);
        assert.ok(report.seedUrls.length, 'No cache-eligible static resources found.');
        assert.ok(sample.primed.every(row => row.status === 200), 'A priming GET failed.');
        if (mode === 'primed') {
          sample.primingReuse = firstSeedRequestReuse(report.seedUrls, sample.resources.requests);
          assert.ok(sample.primingReuse.reused > 0,
            `Primed sample ${pair} had no cache reuse or revalidation on first requests for seeded URLs.`);
        }
        assert.equal(sample.document.sha256, baseline.document.sha256, 'The served production HTML changed.');
        assert.equal(sample.gpuRenderer, baseline.gpuRenderer, 'Chrome used different GPU renderers.');
        assert.equal(sample.browser, baseline.browser, 'Chrome version changed.');
        if (show === 'club') {
          assert.ok(sample.edit.exactUndo && sample.edit.addedSha256 !== sample.edit.beforeSha256);
          assert.deepEqual(sample.edit, baseline.edit, 'The Club baseline, Wing edit or Undo differed.');
        } else {
          assert.equal(sample.act.actIndex, 0);
          assert.equal(sample.act.rigName, baseline.act.rigName);
        }
        sample.valid = true;
        const { marks } = sample.observations;
        console.log(`${show} ${pair} ${mode}: ${Object.entries(marks).map(([name, { ms }]) => `${name}=${Math.round(ms)}ms`).join(' ')}`);
      }
      report.pairs.push({ pair, ...pairStartupRequests(legs.cold.resources.requests, legs.primed.resources.requests) });
    }
  } catch (error) {
    report.failure = error.message;
    throw error;
  } finally {
    report.medianMilestones = summarizeStartupMilestones(report.samples);
    try { await output.writeFile(JSON.stringify(report, null, 2) + '\n'); }
    finally { await output.close(); }
    console.log(`Startup receipt written to ${requested}`);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
