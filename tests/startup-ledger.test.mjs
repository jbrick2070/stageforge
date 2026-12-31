import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStartupLedger, pairStartupRequests, reconcileStartupResources, startupCheckpoint } from '../scripts/lib/startup-ledger.mjs';
import { firstSeedRequestReuse, openStartupReceiptOut, parseStartupOrigin, startupSeedUrls,
  summarizeStartupMilestones, withStartupDeadline } from '../scripts/run-startup-receipt.mjs';

const origin = 'http://127.0.0.1:4179';
const asset = `${origin}/assets/crowd.glb`;
const redirect = `${origin}/redirect`;
const timeOrigin = 100_000;
const timing = (startTime, responseEnd, encodedBodySize, transferSize) => ({
  url: asset, startTime, responseEnd, encodedBodySize, transferSize,
});

test('counts protocol hops, cancellations and repeated URLs once at each mark', () => {
  const session = new EventEmitter();
  const ledger = createStartupLedger(session);
  const emit = (name, data) => session.emit(`Network.${name}`, data);
  const request = (requestId, timestamp, url, redirected = {}) => emit('requestWillBeSent', {
    requestId, timestamp, wallTime: 100 + timestamp, request: { url, method: 'GET' }, ...redirected,
  });
  const response = (requestId, data, hasExtraInfo = false) => emit('responseReceived', {
    requestId, response: { status: 200, ...data }, hasExtraInfo,
  });

  request('inert', 0.001, `${origin}/favicon.svg`);
  ledger.begin(origin);
  request('redirected', 0.010, redirect);
  emit('responseReceivedExtraInfo', { requestId: 'redirected', statusCode: 302 });
  request('redirected', 0.012, asset, {
    redirectHasExtraInfo: true, redirectResponse: { status: 302, encodedDataLength: 160 },
  });
  emit('loadingFailed', { requestId: 'redirected', timestamp: 0.020, errorText: 'net::ERR_ABORTED' });
  request('loaded', 0.022, asset);
  emit('responseReceivedExtraInfo', { requestId: 'loaded', statusCode: 304 });
  response('loaded', {}, true);
  request('later', 0.025, asset);
  response('later', { fromDiskCache: true });
  emit('loadingFinished', { requestId: 'loaded', timestamp: 0.031, encodedDataLength: 180 });
  emit('loadingFinished', { requestId: 'later', timestamp: 0.050, encodedDataLength: 0 });

  const result = reconcileStartupResources(ledger.snapshot(), [timing(22, 31, 820, 300), timing(25, 50, 820, 0)], timeOrigin);
  const [first, cancelled, loaded, later] = result.requests;
  assert.equal(first.wireStatus, 302);
  assert.equal(cancelled.timing, null);
  assert.equal(loaded.occurrence, 2);
  assert.equal(loaded.source, 'revalidated');
  assert.equal(later.occurrence, 3);
  assert.equal(later.source, 'cache');
  assert.deepEqual(startupCheckpoint(result, timeOrigin, 40), {
    startedRequests: 4, completedRequests: 1, redirectedRequests: 1, failedRequests: 1, pendingRequests: 1,
    sources: { unknown: 2, revalidated: 1 }, pairedTimingEntries: 1, unmatchedTimingEntries: 0,
    finishedCdpEncodedBytes: 340, finishedRequestsWithoutCdpBytes: 1,
    pairedEncodedBodyBytes: 820, pairedTransferBytes: 300,
    unmatchedEncodedBodyBytes: 0, unmatchedTransferBytes: 0,
  });
  assert.equal(startupCheckpoint(result, timeOrigin, 51).pairedEncodedBodyBytes, 1640);
  assert.deepEqual([...ledger.outside], []);
});

test('retains unmatched timing and joins equal URLs by distinct occurrence', () => {
  const request = (start, end) => ({ url: asset, startEpochMs: timeOrigin + start, endEpochMs: timeOrigin + end,
    outcome: 'completed', status: 200 });
  const cold = reconcileStartupResources([request(10, 18), request(20, 28)], [
    timing(10, 18, 500, 800), timing(20, 28, 500, 805), timing(30, 38, 500, 807),
  ], timeOrigin);
  const warm = reconcileStartupResources([request(11, 15), request(21, 25)], [
    timing(11, 15, 500, 300), timing(21, 25, 500, 305),
  ], timeOrigin);
  const { pairs, coldOnly, warmOnly } = pairStartupRequests(cold.requests, warm.requests);
  assert.deepEqual(pairs.map(row => [row.occurrence, row.cold.transferBytes, row.warm.transferBytes]),
    [[1, 800, 300], [2, 805, 305]]);
  assert.deepEqual(coldOnly, []);
  assert.deepEqual(warmOnly, []);
  const end = startupCheckpoint(cold, timeOrigin, 40);
  assert.equal(end.pairedTransferBytes, 1605);
  assert.equal(end.unmatchedTimingEntries, 1);
  assert.equal(end.unmatchedTransferBytes, 807);
});

test('uses independent CDP and Resource Timing clocks at a checkpoint', () => {
  const earlyTiming = `${origin}/early.glb`;
  const lateTiming = `${origin}/late.glb`;
  const request = (url, start, end, cdpEncodedBytes) => ({ url, startEpochMs: timeOrigin + start,
    endEpochMs: timeOrigin + end, outcome: 'completed', cdpEncodedBytes });
  const result = reconcileStartupResources([
    request(asset, 10, 51, 400), request(earlyTiming, 51, 52, 500), request(lateTiming, 40, 49, 600),
  ], [timing(10, 49, 100, 400), { ...timing(48, 50, 200, 500), url: earlyTiming },
    { ...timing(40, 51, 300, 600), url: lateTiming }], timeOrigin);

  const checkpoint = startupCheckpoint(result, timeOrigin, 50);
  assert.equal(checkpoint.startedRequests, 2);
  assert.equal(checkpoint.completedRequests, 1);
  assert.equal(checkpoint.pendingRequests, 1);
  assert.equal(checkpoint.finishedCdpEncodedBytes, 600);
  assert.equal(checkpoint.pairedTimingEntries, 2);
  assert.equal(checkpoint.pairedEncodedBodyBytes, 300);
  assert.equal(checkpoint.pairedTransferBytes, 900);
  assert.equal(checkpoint.unmatchedTimingEntries, 0);
});

test('pairs terminal redirect responses on the initial URL and leaves an in-flight duplicate unmatched', () => {
  const response = (id, url, start, end, flags = {}) => ({ id, url, startEpochMs: timeOrigin + start,
    endEpochMs: timeOrigin + end, outcome: 'completed', status: 200, ...flags });
  const direct = response('direct', asset, 10, 55, { serviceWorker: true });
  const first = response('followed', redirect, 11, 12, { outcome: 'redirected' });
  const final = response('followed', asset, 12, 51, { initialUrl: redirect, initialStartEpochMs: timeOrigin + 11 });
  const inFlight = { id: 'pending', url: asset, startEpochMs: timeOrigin + 10, outcome: 'pending' };
  // The direct timing comes first and ends closer to the redirected response.
  // Both still match the chains that started from their own URL.
  const result = reconcileStartupResources([direct, first, final, inFlight], [
    timing(10, 51, 500, 0), { ...timing(11, 51, 600, 900), url: redirect },
  ], timeOrigin);
  const [directRow, pendingRow, redirectRow, finalRow] = result.requests;
  assert.equal(directRow.timing.encodedBodySize, 500);
  assert.equal(directRow.source, 'service-worker');
  assert.equal(finalRow.timing.encodedBodySize, 600);
  assert.equal(finalRow.source, 'transferred');
  assert.equal(pendingRow.timing, null);
  assert.equal(redirectRow.timing, null);
  assert.deepEqual(result.unmatchedTiming, []);
  assert.equal(startupCheckpoint(result, timeOrigin, 60).pairedEncodedBodyBytes, 1100);

  const { coldOnly, warmOnly } = pairStartupRequests([redirectRow], [finalRow]);
  assert.deepEqual(coldOnly, [`${redirect} #1`]);
  assert.deepEqual(warmOnly, [`${asset} #3`]);
});

test('excludes local schemes and records off-origin HTTP and WebSockets independently', () => {
  const session = new EventEmitter();
  const ledger = createStartupLedger(session);
  ledger.begin(origin);
  const localUrls = [`blob:${origin}/opaque-id`, 'data:image/svg+xml,private-payload'];
  const request = (url, index) => session.emit('Network.requestWillBeSent', {
    requestId: String(index), timestamp: 0.010, wallTime: 100.01, request: { url, method: 'GET' },
  });
  [...localUrls, asset, 'http://example.invalid/asset'].forEach(request);
  for (const url of ['ws://127.0.0.1:4179/socket', 'ws://example.invalid/socket', 'wss://127.0.0.1:4179/socket']) {
    session.emit('Network.webSocketCreated', { url });
  }
  assert.deepEqual([...ledger.outside], ['http://example.invalid']);
  assert.deepEqual([...ledger.outsideWebSockets], ['ws://example.invalid', 'wss://127.0.0.1:4179']);
  assert.deepEqual(ledger.snapshot().map(row => row.url), [asset, 'http://example.invalid/asset']);
  const entries = localUrls.map(url => ({ ...timing(10, 20, 20, 40), url }));
  const rows = localUrls.map(url => ({ url, startEpochMs: timeOrigin + 10, outcome: 'pending' }));
  assert.deepEqual(reconcileStartupResources(rows, entries, timeOrigin), { requests: [], unmatchedTiming: [] });
});

test('accepts only a loopback preview origin with an explicit nonzero HTTP port', () => {
  assert.equal(parseStartupOrigin(origin).origin, origin);
  for (const value of ['http://localhost:4179/', 'https://127.0.0.1:4179/', 'http://example.invalid:4179/',
    'http://127.0.0.1:4179/assets', 'http://127.0.0.1:4179/?probe', 'http://127.0.0.1:4179/#test',
    'http://user@127.0.0.1:4179/']) {
    assert.throws(() => parseStartupOrigin(value), /loopback HTTP origin/);
  }
  assert.throws(() => parseStartupOrigin('http://127.0.0.1:0/'), /nonzero port/);
});

test('refuses receipt paths inside the checkout and preserves an existing external file', async () => {
  const inside = fileURLToPath(new URL('../unused-receipt.json', import.meta.url));
  await assert.rejects(openStartupReceiptOut(inside), /outside the checkout/);
  const temp = await mkdtemp(join(tmpdir(), 'stageforge-startup-test-'));
  const existing = join(temp, 'receipt.json');
  try {
    await writeFile(existing, 'original receipt\n', { flag: 'wx' });
    await assert.rejects(openStartupReceiptOut(existing), { code: 'EEXIST' });
    assert.equal(await readFile(existing, 'utf8'), 'original receipt\n');
  } finally {
    await unlink(existing);
    await rmdir(temp);
  }
});

test('seeds only distinct eligible static assets beyond the inert origin visit', () => {
  const row = (url, override = {}) => ({ url, type: 'Fetch', method: 'GET', status: 200, outcome: 'completed', ...override });
  const requests = [
    row(asset), row(asset), row(`${origin}/favicon.svg`), row(`${origin}/assets/song.mp3`),
    row('http://example.invalid/asset.js'), row('http://user@127.0.0.1:4179/asset.js'),
    row(`${origin}/post.json`, { method: 'POST' }), row(`${origin}/nav.json`, { type: 'Document' }),
    row(`${origin}/media.bin`, { type: 'Media' }), row(`${origin}/no-store.js`, { cacheControl: 'private, no-store' }),
    row(`${origin}/worker.js`, { serviceWorker: true }), row(`${origin}/missing.js`, { status: 404 }),
  ];
  assert.deepEqual(startupSeedUrls({ resources: { requests } }, new URL(origin)), [asset]);
});

test('counts reuse on the first post-navigation request per seed URL', () => {
  const stage = `${origin}/assets/stage.js`;
  const shadow = `${origin}/assets/shadow.js`;
  const seeds = [asset, asset, redirect, stage, shadow];
  const request = (url, occurrence, source, outcome = 'completed') => ({ url, occurrence, source, outcome });
  const localWarmth = request(`${origin}/favicon.svg`, 1, 'cache');
  const lateHit = request(asset, 2, 'cache');
  const firstMiss = request(asset, 1, 'transferred');
  assert.equal(firstSeedRequestReuse(seeds, [localWarmth, lateHit, firstMiss]).reused, 0);
  assert.deepEqual(firstSeedRequestReuse(seeds, [localWarmth, lateHit, firstMiss,
    request(redirect, 1, 'revalidated'), request(redirect, 2, 'cache'), request(stage, 1, 'cache'),
  ]), { seeds: 4, requested: 3, directlyReused: 1, revalidated: 1, reused: 2 });
});

test('calculates odd and even milestone medians from valid legs only', () => {
  const sample = (mode, ms, valid = true) => ({ mode, valid, observations: { marks: { firstUsefulDraw: { ms } } } });
  const medians = summarizeStartupMilestones([
    sample('cold', 7), sample('cold', 9), sample('cold', 13), sample('cold', 500, false),
    sample('primed', 4), sample('primed', 8), sample('primed', 3, false),
  ]);
  assert.deepEqual(medians, { cold: { firstUsefulDraw: { observations: 3, medianMs: 9 } },
    primed: { firstUsefulDraw: { observations: 2, medianMs: 6 } } });
});

test('startup watchdog aborts a hung operation and preserves an early failure', async () => {
  let signal;
  await assert.rejects(withStartupDeadline(received => {
    signal = received;
    return new Promise(() => {});
  }, 15), { name: 'StartupDeadlineError' });
  assert.equal(signal.aborted, true);
  assert.equal(signal.reason.name, 'StartupDeadlineError');
  const original = new Error('Original startup failure');
  await assert.rejects(withStartupDeadline(() => Promise.reject(original), 100), error => error === original);
});
