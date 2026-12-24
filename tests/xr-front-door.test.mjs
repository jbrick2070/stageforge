import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
const { HOUSE_LIGHTS_END_S, HOUSE_LIGHTS_HOLD_S, houseLightLevel } = await loader.ssrLoadModule('/src/xr/houseLights.ts');
const { addressNamesShow, fetchFrontDoorAudioResponse, hasHouseLights, isDetroitAct1Saved, needsOfflineFallback, resolveFrontDoor } = await loader.ssrLoadModule('/src/xr/xrFrontDoor.ts');
const { fetchDemoTrackAudio } = await loader.ssrLoadModule('/src/data/demoTrack.ts');
const { DETROIT_CONCERT_ACTS } = await loader.ssrLoadModule('/src/data/concertSetlist.ts');
test.after(() => loader.close());

test('a plain address opens Detroit Act 1, at the act in ?act= if there is one', () => {
  assert.deepEqual(resolveFrontDoor('', false), { showId: 'detroit-concert', actIndex: 0, plain: true });
  assert.deepEqual(resolveFrontDoor('?probe&no-sw', false), { showId: 'detroit-concert', actIndex: 0, plain: true });
  assert.equal(resolveFrontDoor('?act=3', false).actIndex, 2);
  assert.equal(resolveFrontDoor('?act=99', false).actIndex, 6);
  assert.equal(resolveFrontDoor('?act=zero', false).actIndex, 0);
});

test('a named show behaves as before', () => {
  assert.deepEqual(resolveFrontDoor('?show=signal-tower', false), { showId: 'signal-tower', actIndex: 0, plain: false });
  assert.deepEqual(resolveFrontDoor('?concert=signal-tower&act=4', false), { showId: 'signal-tower', actIndex: 0, plain: false });
  assert.deepEqual(resolveFrontDoor('?concert=detroit&act=2', false), { showId: 'detroit-concert', actIndex: 1, plain: false });
  assert.deepEqual(resolveFrontDoor('?show=detroit-concert', false), { showId: 'detroit-concert', actIndex: 0, plain: false });
  assert.equal(addressNamesShow('?show='), false);
  assert.equal(addressNamesShow('?show=x'), true);
});

test("a visitor's own stage is never turned into Detroit", () => {
  assert.equal(resolveFrontDoor('', true).plain, false);
  assert.equal(resolveFrontDoor('?walk=abc', false).plain, false);
  assert.equal(resolveFrontDoor('?walk=abc', false).showId, 'signal-tower');
  assert.equal(addressNamesShow('?build=x'), true);
  assert.equal(resolveFrontDoor('?build=x', false).plain, false);
  assert.equal(resolveFrontDoor('?build=x&concert=detroit', false).showId, 'signal-tower');
  assert.equal(resolveFrontDoor('?build=x&concert=detroit&act=4', false).actIndex, 0);
});

test('offline, a plain address needs Act 1 music saved or it opens Signal Tower', () => {
  assert.equal(needsOfflineFallback(true, false, false), true);
  assert.equal(needsOfflineFallback(true, false, true), false);
  assert.equal(needsOfflineFallback(true, true, false), false);
  assert.equal(needsOfflineFallback(false, false, false), false);
});

test('the desktop app carries the Detroit music, so it needs no connection', async () => {
  assert.equal(await isDetroitAct1Saved('./', 'stageforge://app/xr-show.html'), true);
  assert.equal(await isDetroitAct1Saved('/stageforge/', 'https://example.org/stageforge/xr-show.html'), false);
});

test('isDetroitAct1Saved checks the requested act when ?act= picks another act', async () => {
  const saved = new Set();
  const prevCaches = globalThis.caches;
  globalThis.caches = { match: async (url) => (saved.has(url) ? new Response('ok') : undefined) };
  try {
    const act1 = 'https://example.org/stageforge/demo/detroit/01-intro.mp3';
    const act3 = 'https://example.org/stageforge/demo/detroit/03-love-for-sale.mp3';
    saved.add(act1);
    assert.equal(await isDetroitAct1Saved('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0), true);
    assert.equal(await isDetroitAct1Saved('/stageforge/', 'https://example.org/stageforge/xr-show.html', 2), false);
    saved.delete(act1);
    saved.add(act3);
    assert.equal(await isDetroitAct1Saved('/stageforge/', 'https://example.org/stageforge/xr-show.html', 2), true);
  } finally {
    globalThis.caches = prevCaches;
  }
});

test('fetchFrontDoorAudioResponse returns live audio or null on timeout, network error, non-OK, abort, or HTML captive portal', async () => {
  const prevFetch = globalThis.fetch;
  try {
    let fetchCalls = 0;
    const outer = new AbortController();
    let capturedSignal = null;
    globalThis.fetch = async (_url, init) => {
      fetchCalls++;
      capturedSignal = init?.signal ?? null;
      return new Response('audio', { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    };
    const ok = await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0, outer.signal, 50);
    assert.ok(ok && ok.response instanceof Response);
    assert.equal(capturedSignal?.aborted, false);
    // Abort forwarding remains active while the body is still being consumed, until release().
    outer.abort();
    assert.equal(capturedSignal?.aborted, true);
    ok.release();

    // Already-aborted outer signal returns null without calling fetch.
    const callsBeforeAborted = fetchCalls;
    assert.equal(await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0, outer.signal, 50), null);
    assert.equal(fetchCalls, callsBeforeAborted);

    globalThis.fetch = async () => new Response('missing', { status: 404, headers: { 'Content-Type': 'audio/mpeg' } });
    assert.equal(await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0, undefined, 50), null);

    globalThis.fetch = async () => new Response('<html>Portal</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    assert.equal(await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0, undefined, 50), null);

    globalThis.fetch = async () => new Response('<html/>', { status: 200, headers: { 'Content-Type': 'application/xhtml+xml' } });
    assert.equal(await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0, undefined, 50), null);

    globalThis.fetch = async () => { throw new TypeError('offline'); };
    assert.equal(await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0, undefined, 50), null);

    globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    assert.equal(await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.org/stageforge/xr-show.html', 0, undefined, 40), null);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('only Detroit Act 1 gets house lights', () => {
  assert.equal(hasHouseLights(false, 'detroit-concert', 0), true);
  assert.equal(hasHouseLights(false, 'detroit-concert', 1), false);
  assert.equal(hasHouseLights(false, 'signal-tower', 0), false);
  assert.equal(hasHouseLights(true, 'detroit-concert', 0), false);
});

test('house lights start at 1, hold, then fall smoothly to 0', () => {
  assert.equal(houseLightLevel(0), 1);
  assert.equal(houseLightLevel(HOUSE_LIGHTS_HOLD_S), 1);
  assert.equal(houseLightLevel(HOUSE_LIGHTS_END_S), 0);
  assert.equal(houseLightLevel(20), 0);
  assert.equal(houseLightLevel(274), 0);
  const mid = houseLightLevel((HOUSE_LIGHTS_HOLD_S + HOUSE_LIGHTS_END_S) / 2);
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
  let last = 1;
  for (let t = 0; t <= 12; t += 0.05) {
    const level = houseLightLevel(t);
    assert.ok(level >= 0 && level <= 1 && level <= last + 1e-12, `t=${t}`);
    last = level;
  }
});

test('house lights are safe with odd input', () => {
  assert.equal(houseLightLevel(-5), 1);
  assert.equal(houseLightLevel(Number.NaN), 1);
  assert.equal(houseLightLevel(Number.NEGATIVE_INFINITY), 1);
  assert.equal(houseLightLevel(Number.POSITIVE_INFINITY), 0);
  assert.equal(houseLightLevel(undefined), 1);
});

test("the two times sit on bar lines of Act 1's music", () => {
  const { bpm, firstDownbeatMs } = DETROIT_CONCERT_ACTS[0];
  const bar = 240 / bpm;
  for (const t of [HOUSE_LIGHTS_HOLD_S, HOUSE_LIGHTS_END_S]) {
    const bars = (t - firstDownbeatMs / 1000) / bar;
    assert.ok(Math.abs(bars - Math.round(bars)) < 0.01, `${t} is ${bars} bars in`);
  }
});

test('X1 a front-door response that stalls after headers times out without a manual abort', async (t) => {
  const outer = new AbortController();
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (_, { signal }) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array([1]));
      signal.addEventListener('abort', () => c.error(signal.reason));
    },
  }), { headers: { 'content-type': 'audio/mpeg' } });
  const door = await fetchFrontDoorAudioResponse('/stageforge/', 'https://example.invalid/stageforge/xr-show.html', 0, outer.signal, 10);
  t.after(() => { outer.abort(); door?.release(); globalThis.fetch = fetchOriginal; });
  assert.ok(door);
  const track = { mapUrl: 'https://example.invalid/stageforge/track/map.json', map: { file: 'track.mp3' } };
  const result = fetchDemoTrackAudio(track, outer.signal, undefined, door.response)
    .then(() => 'resolved', (error) => error.name);
  assert.equal(await Promise.race([result, new Promise((r) => setTimeout(() => r('still stalled'), 5000))]), 'DemoTrackTimeoutError');
});
