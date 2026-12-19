import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createServer } from 'vite';
import { generateKillSwitchWorker } from '../scripts/xr2-pwa.mjs';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { XrVisibilityPauseController } = await compiler.ssrLoadModule('/src/xr/xrVisibility.ts');
const {
  concertMediaCacheName,
  PWA_CACHE_PREFIX,
  scopedPwaCacheName,
  isDetroitAudioAssetPath,
  matchesIfRange,
  serveCachedAudioResponse,
} = await compiler.ssrLoadModule('/src/pwa/swLogic.ts');
const {
  downloadDetroitOfflineCache,
  inspectDetroitOfflineCache,
  removeDetroitOfflineCache,
  resolveDetroitOfflineTracks,
} = await compiler.ssrLoadModule('/src/pwa/concertMediaCache.ts');
const {
  ConcertOpticsDirector,
  XR_BUDGET_ANTI_OSCILLATION_WINDOW_FRAMES,
  XR_BUDGET_RECOVERY_COOLDOWN_FRAMES,
  XR_BUDGET_RECOVERY_FRAMES,
} = await compiler.ssrLoadModule('/src/engine/concertOpticsDirector.ts');
const {
  DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL,
  DIRECT_OUTPUT_SURFACE_TAIL_GLSL,
  IGN_DITHER_TAIL_GLSL,
} = await compiler.ssrLoadModule('/src/engine/shaders.ts');

function createFakeCacheStorage() {
  const buckets = new Map();
  return {
    buckets,
    async has(name) { return buckets.has(name); },
    async delete(name) { return buckets.delete(name); },
    async keys() { return Array.from(buckets.keys()); },
    async match(url, { cacheName }) { return buckets.get(cacheName)?.get(url)?.clone(); },
    async open(name) {
      let map = buckets.get(name);
      if (!map) { map = new Map(); buckets.set(name, map); }
      return {
        async match(req) {
          const url = typeof req === 'string' ? req : req.url;
          const res = map.get(url);
          return res ? res.clone() : undefined;
        },
        async put(req, res) {
          const url = typeof req === 'string' ? req : req.url;
          map.set(url, res.clone());
        },
      };
    },
  };
}

function makeFakeDirectorHost(inXr = true) {
  return {
    scene: { add() {}, remove() {} },
    renderer: { xr: { isPresenting: inXr } },
    fog: {},
    renderTier: 'high',
    mats: {},
    isDisposed: () => false,
    isContextLost: () => false,
    getCurrentRig: () => undefined,
    getRoofY: () => 12,
    getCrowdBaseTransforms: () => [],
    isMainAppWebXrActive: () => false,
    hasWebXrLease: () => inXr,
    getMovingFixtures: () => [],
    rebuildRigBatcher: () => {},
    rebuildBeamPools: () => {},
    getReflectionCaptureBaseExclusions: () => [],
  };
}

test('XrVisibilityPauseController pauses on document/xr visibility blocks and auto-resumes only when all clear and not cancelled', () => {
  const ctrl = new XrVisibilityPauseController();

  // Playing -> XR blurred -> pauses and arms auto-resume
  assert.equal(ctrl.setBlocked('xr', true, true), 'pause');
  assert.equal(ctrl.isBlocked(), true);
  assert.equal(ctrl.willAutoResume(), true);

  // Document also hides while already XR-blurred -> no duplicate pause, retains auto-resume
  assert.equal(ctrl.setBlocked('document', true, false), 'none');
  assert.deepEqual(ctrl.activeReasons().sort(), ['document', 'xr']);

  // Clearing only XR while document is still hidden -> stays paused
  assert.equal(ctrl.setBlocked('xr', false, false), 'none');
  assert.equal(ctrl.isBlocked(), true);
  assert.equal(ctrl.willAutoResume(), true);

  // Clearing document -> both clear -> resumes once!
  assert.equal(ctrl.setBlocked('document', false, false), 'resume');
  assert.equal(ctrl.isBlocked(), false);
  assert.equal(ctrl.willAutoResume(), false);

  // If already paused prior to interruption -> never auto-resumes
  assert.equal(ctrl.setBlocked('document', true, false), 'none');
  assert.equal(ctrl.setBlocked('document', false, false), 'none');

  // User pause / end / switch / exit cancels pending auto-resume
  assert.equal(ctrl.setBlocked('xr', true, true), 'pause');
  ctrl.cancelAutoResume();
  assert.equal(ctrl.setBlocked('xr', false, false), 'none');
});

test('concertMediaCache verifies shipped tracks, preserves partial progress on cancel, and supports remove', async () => {
  const base = 'https://stageforge.example/stageforge/';
  const tracks = resolveDetroitOfflineTracks('./', base);
  assert.equal(tracks.length, 7);
  assert.ok(tracks.every(t => isDetroitAudioAssetPath(t.relativePath)));
  assert.equal(isDetroitAudioAssetPath('demo/track.mp3'), false);
  assert.equal(isDetroitAudioAssetPath('demo/detroit/../evil.mp3'), false);
  const shipped = new Map(await Promise.all(tracks.map(async (track) => {
    const bytes = await readFile(new URL(`../public/${track.relativePath}`, import.meta.url));
    assert.equal(track.bytes, bytes.byteLength);
    assert.equal(track.sha256, createHash('sha256').update(bytes).digest('hex'));
    return [track.url, bytes];
  })));

  const cacheStorage = createFakeCacheStorage();
  const initial = await inspectDetroitOfflineCache('./', base, { cacheStorage });
  assert.equal(initial.ready, false);
  assert.equal(initial.cachedCount, 0);
  // Inspecting never creates an empty cache
  assert.equal(cacheStorage.buckets.has(concertMediaCacheName(base)), false);

  // Quota guard rejects when free < remaining + 8 MiB
  const lowQuota = await downloadDetroitOfflineCache('./', base, {
    deps: {
      cacheStorage,
      storageManager: {
        estimate: async () => ({ quota: 10 * 1024 * 1024, usage: 5 * 1024 * 1024 }),
        persist: async () => true,
      },
      fetchFn: async () => { throw new Error('Should not fetch when quota fails'); },
    },
  });
  assert.equal(lowQuota.status, 'error');
  assert.match(lowQuota.message, /storage/i);

  // Sequential download with cancellation after 2 tracks preserves completed tracks
  const abortCtrl = new AbortController();
  let persistCalled = false;
  let fetched = 0;
  const partial = await downloadDetroitOfflineCache('./', base, {
    signal: abortCtrl.signal,
    deps: {
      cacheStorage,
      storageManager: {
        estimate: async () => ({ quota: 500 * 1024 * 1024, usage: 0 }),
        persist: async () => { persistCalled = true; return true; },
      },
      fetchFn: async (url) => {
        fetched++;
        if (fetched === 3) abortCtrl.abort();
        return new Response(shipped.get(url), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg', 'ETag': `"act-${fetched}"` },
        });
      },
    },
  });
  assert.equal(persistCalled, true);
  assert.equal(partial.status, 'cancelled');
  assert.equal(partial.cachedCount, 2);
  assert.equal(partial.ready, false);

  // Resume finishes the remaining 5 tracks without re-downloading the first 2
  let resumeFetches = 0;
  const full = await downloadDetroitOfflineCache('./', base, {
    deps: {
      cacheStorage,
      storageManager: {
        estimate: async () => ({ quota: 500 * 1024 * 1024, usage: 0 }),
        persist: async () => true,
      },
      fetchFn: async (url) => {
        resumeFetches++;
        return new Response(shipped.get(url), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg', 'ETag': `"res-${resumeFetches}"` },
        });
      },
    },
  });
  assert.equal(resumeFetches, 5);
  assert.equal(full.status, 'ready');
  assert.equal(full.ready, true);
  assert.equal(full.cachedCount, 7);

  const cache = await cacheStorage.open(concertMediaCacheName(base));
  const first = tracks[0];
  const incorrect = Uint8Array.from(shipped.get(first.url));
  incorrect[0] ^= 1;
  await cache.put(first.url, new Response(incorrect, {
    headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(first.bytes) },
  }));
  assert.equal((await inspectDetroitOfflineCache('./', base, { cacheStorage })).cachedCount, 6);
  const corrupt = await downloadDetroitOfflineCache('./', base, {
    deps: { cacheStorage, fetchFn: async () => new Response(incorrect, { headers: { 'Content-Type': 'audio/mpeg' } }) },
  });
  assert.equal(corrupt.ready, false);
  assert.match(corrupt.message, /SHA-256/);

  // Rejects non-200 / redirected responses cleanly
  const badCache = createFakeCacheStorage();
  const badRes = await downloadDetroitOfflineCache('./', base, {
    deps: {
      cacheStorage: badCache,
      storageManager: { estimate: async () => ({ quota: 500 * 1024 * 1024, usage: 0 }), persist: async () => true },
      fetchFn: async () => new Response('missing', { status: 404 }),
    },
  });
  assert.equal(badRes.status, 'error');
  assert.equal(badRes.ready, false);

  // Remove deletes the cache bucket cleanly
  assert.equal(await removeDetroitOfflineCache({ cacheStorage }, { baseUrl: './', baseHref: base }), true);
  assert.equal((await inspectDetroitOfflineCache('./', base, { cacheStorage })).cachedCount, 0);
});

test('concertMediaCache cancels a lying oversized body before consuming later chunks', async () => {
  const base = 'https://stageforge.example/stageforge/';
  const track = resolveDetroitOfflineTracks('./', base)[0];
  const cacheStorage = createFakeCacheStorage();
  let chunks = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      chunks++;
      controller.enqueue(new Uint8Array(chunks === 1 ? track.bytes : 1));
    },
    cancel() { cancelled = true; },
  });
  const result = await downloadDetroitOfflineCache('./', base, {
    deps: {
      cacheStorage,
      fetchFn: async () => new Response(body, { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(track.bytes) } }),
    },
  });
  assert.equal(result.ready, false);
  assert.match(result.message, /exceeds the shipped byte size/);
  assert.equal(cancelled, true);
  assert.ok(chunks <= 3, `Expected at most one read-ahead chunk, got ${chunks}`);
  assert.equal((await inspectDetroitOfflineCache('./', base, { cacheStorage })).cachedCount, 0);
});

test('serveCachedAudioResponse honors Range 206/416 and If-Range, and kill-switch cleans stageforge-concert-media-v1', async () => {
  const data = Uint8Array.from({ length: 1024 }, (_, i) => i & 0xff);
  const cached = new Response(data, {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg', 'ETag': '"v1-detroit"', 'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT' },
  });

  // No Range -> 200
  const full = await serveCachedAudioResponse(cached.clone(), new Request('https://stageforge.example/demo/detroit/01-intro.mp3'));
  assert.equal(full.status, 200);

  // Matching If-Range ETag -> 206
  const match = await serveCachedAudioResponse(
    cached.clone(),
    new Request('https://stageforge.example/demo/detroit/01-intro.mp3', {
      headers: { Range: 'bytes=100-199', 'If-Range': '"v1-detroit"' },
    }),
  );
  assert.equal(match.status, 206);
  assert.equal(match.headers.get('content-range'), 'bytes 100-199/1024');
  assert.equal(match.headers.get('content-length'), '100');

  // Mismatched or weak If-Range -> 200 full
  assert.equal(matchesIfRange(cached, 'W/"v1-detroit"'), false);
  const mismatch = await serveCachedAudioResponse(
    cached.clone(),
    new Request('https://stageforge.example/demo/detroit/01-intro.mp3', {
      headers: { Range: 'bytes=100-199', 'If-Range': '"stale"' },
    }),
  );
  assert.equal(mismatch.status, 200);

  // Kill-switch worker deletes only its own scope's shell and concert caches
  const deleted = [];
  const listeners = new Map();
  const fakeSelf = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    skipWaiting: async () => {},
    registration: { scope: 'https://stageforge.example/', unregister: async () => {} },
    clients: { matchAll: async () => [] },
  };
  runInNewContext(generateKillSwitchWorker(), {
    self: fakeSelf,
    caches: {
      keys: async () => [scopedPwaCacheName(fakeSelf.registration.scope, PWA_CACHE_PREFIX + 'old'), concertMediaCacheName(fakeSelf.registration.scope), scopedPwaCacheName('https://stageforge.example/other/', PWA_CACHE_PREFIX + 'old'), concertMediaCacheName('https://stageforge.example/other/'), 'unrelated'],
      delete: async (name) => { deleted.push(name); return true; },
    },
    Request,
    URL,
  });
  await new Promise((resolve) => listeners.get('activate')({ waitUntil: resolve }));
  assert.deepEqual(deleted, [scopedPwaCacheName(fakeSelf.registration.scope, PWA_CACHE_PREFIX + 'old'), concertMediaCacheName(fakeSelf.registration.scope)]);
});

test('ConcertOpticsDirector L19: hysteretic step-up ignores hidden frames, respects 600-frame & 1800-frame cooldown, skips XR sparkle fan, and latches oscillating features', () => {
  const director = new ConcertOpticsDirector(makeFakeDirectorHost(true));
  director.onWebXrEnter();

  // Trigger draw overload (3 consecutive overloaded frames -> escalates past inactive steps to glare = step 5)
  for (let i = 0; i < 3; i++) director.recordXrBudgetFrame(170, 300_000, 165, 420_000, true);
  assert.equal(director.getXrBudgetFallbackStep(), 5);
  assert.equal(director.isGlareAllowedInCurrentMode(), false);

  // Settling frames (2)
  for (let i = 0; i < 2; i++) director.recordXrBudgetFrame(100, 200_000, 165, 420_000, true);

  // 700 hidden/blurred frames under 80% MUST NOT trigger recovery
  for (let i = 0; i < 700; i++) director.recordXrBudgetFrame(80, 150_000, 165, 420_000, false);
  assert.equal(director.getXrBudgetFallbackStep(), 5);

  // 599 visible frames <= 80% -> still not recovered
  for (let i = 0; i < XR_BUDGET_RECOVERY_FRAMES - 1; i++) {
    director.recordXrBudgetFrame(100, 200_000, 165, 420_000, true);
  }
  assert.equal(director.getXrBudgetFallbackStep(), 5);

  // 600th visible frame <= 80% -> steps up ONE feature (glare: 5 -> 4)
  director.recordXrBudgetFrame(100, 200_000, 165, 420_000, true);
  assert.equal(director.getXrBudgetFallbackStep(), 4);
  assert.equal(director.isGlareAllowedInCurrentMode(), true);

  // Settle 2 frames, then trigger re-overload within 300-frame anti-oscillation window!
  for (let i = 0; i < 2; i++) director.recordXrBudgetFrame(100, 200_000, 165, 420_000, true);
  for (let i = 0; i < 3; i++) director.recordXrBudgetFrame(170, 300_000, 165, 420_000, true);
  assert.equal(director.isGlareAllowedInCurrentMode(), false);
  assert.ok(director.getXrBudgetRecoveryDiagnostics().latchedDownFeatures.includes('glare'));
  assert.ok(XR_BUDGET_ANTI_OSCILLATION_WINDOW_FRAMES === 300);

  // Even after 1800-frame cooldown + 600 low-load frames, latched-down glare NEVER restores in this session!
  for (let i = 0; i < XR_BUDGET_RECOVERY_COOLDOWN_FRAMES + XR_BUDGET_RECOVERY_FRAMES + 10; i++) {
    director.recordXrBudgetFrame(80, 150_000, 165, 420_000, true);
  }
  assert.equal(director.isGlareAllowedInCurrentMode(), false);

  // Exiting & re-entering WebXR resets session latches cleanly
  director.onWebXrExit();
  director.onWebXrEnter();
  assert.equal(director.getXrBudgetRecoveryDiagnostics().latchedDownFeatures.length, 0);
  assert.equal(director.isGlareAllowedInCurrentMode(), true);
});

test('L20 anti-banding IGN dither is screen-space only, <= +-0.5/255, luminance-gated (zero blackout leak) across beams, vapor, and height haze', async () => {
  assert.match(IGN_DITHER_TAIL_GLSL, /gl_FragCoord\.xy/);
  assert.match(IGN_DITHER_TAIL_GLSL, /0\.5\)\s*\/\s*255\.0/);
  assert.match(IGN_DITHER_TAIL_GLSL, /if\s*\(\s*ignLuma\s*>\s*0\.0005\s*\)/);
  assert.equal(/uTime/.test(IGN_DITHER_TAIL_GLSL), false, 'IGN dither must have no time seed');
  assert.ok(DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL.includes('ignLuma'));
  assert.ok(DIRECT_OUTPUT_SURFACE_TAIL_GLSL.includes('ignLuma'));

  const heightHazeSrc = await readFile(new URL('../src/engine/heightHaze.ts', import.meta.url), 'utf8');
  assert.match(heightHazeSrc, /#if defined\(\s*TONE_MAPPING\s*\)\s*&&\s*!defined\(\s*DITHERING\s*\)/);
  assert.match(heightHazeSrc, /hhIgnLuma\s*>\s*0\.0005/);
  assert.match(heightHazeSrc, /gl_FragCoord\.xy/);
  assert.match(heightHazeSrc, /0\.5\)\s*\/\s*255\.0/);
});

test('C5 QA regressions: visibility gate blocks orientation/act autoplay while blurred, confetti latch holds exact scale, and escalation skips latched features', async () => {
  const { XrShowAudio, XR_ORIENTATION_FADE_S } = await compiler.ssrLoadModule('/src/xr/xrShowAudio.ts');

  // H1: armAutoResume while blocked triggers resume on clear
  const ctrl = new XrVisibilityPauseController();
  assert.equal(ctrl.setBlocked('xr', true, false), 'none');
  ctrl.armAutoResume();
  assert.equal(ctrl.willAutoResume(), true);
  assert.equal(ctrl.setBlocked('xr', false, false), 'resume');

  // H1: XrShowAudio.setVisibilityBlocked(true) suppresses finishOrientation() autoplay until unblocked
  const prevAudio = globalThis.Audio;
  const prevAudioContext = globalThis.AudioContext;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  class FakeAudio {
    constructor() { this.src = ''; this.preload = ''; this.loop = false; this.currentTime = 0; this.duration = 20; this.readyState = 4; this.paused = true; this.ended = false; this.error = null; }
    addEventListener() {}
    removeEventListener() {}
    removeAttribute() {}
    load() {}
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  class FakeGain {
    constructor() {
      this.gain = { value: 0, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } };
    }
    connect() {}
    disconnect() {}
  }
  class FakeAnalyser {
    connect() {}
    disconnect() {}
    getByteFrequencyData(arr) { arr.fill(0); }
  }
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createGain() { return new FakeGain(); }
    createAnalyser() { return new FakeAnalyser(); }
    createMediaElementSource() { return { connect() {}, disconnect() {} }; }
  }
  globalThis.Audio = FakeAudio;
  globalThis.AudioContext = FakeAudioContext;
  URL.createObjectURL = () => 'blob:c5-qa';
  URL.revokeObjectURL = () => {};
  try {
    const audio = new XrShowAudio({
      kind: 'authored-file',
      name: 'act.wav',
      file: new Blob([new Uint8Array(64)], { type: 'audio/wav' }),
      durationSec: 20,
    });
    audio.unlock();
    audio.attach();
    audio.setVisibilityBlocked(true);
    audio.tick(XR_ORIENTATION_FADE_S + 0.1);
    assert.equal(audio.orientationFadeComplete, true);
    assert.equal(audio.state, 'paused', 'orientation fade finishing while blurred must NOT start playback');
    audio.setVisibilityBlocked(false);
    audio.resumeFromVisibility();
    assert.equal(audio.state, 'playing', 'clearing visibility block resumes cleanly');
    audio.dispose();

    // QA R2 M1: visibility blocks & clears BEFORE the 1.5s orientation fade finishes (normal demo/concert file track)
    const { DEFAULT_DEMO_TIMELINE } = await compiler.ssrLoadModule('/src/data/demoShow.ts');
    const demoAudio = new XrShowAudio({
      map: {
        title: 'Detroit Act 1',
        bpm: 122,
        firstDownbeatMs: 0,
        timeline: DEFAULT_DEMO_TIMELINE,
      },
      file: new Blob([new Uint8Array(64)], { type: 'audio/mpeg' }),
    });
    demoAudio.unlock();
    demoAudio.attach();
    demoAudio.tick(0.3);
    assert.equal(demoAudio.orientationFadeComplete, false);
    demoAudio.setVisibilityBlocked(true);
    // Visibility returns while still orienting (frames stalled while hidden)
    demoAudio.setVisibilityBlocked(false);
    demoAudio.resumeFromVisibility();
    assert.equal(demoAudio.orientationFadeComplete, false);
    assert.equal(demoAudio.state, 'orienting');
    // Finish remaining orientation fade -> playback MUST start cleanly!
    demoAudio.tick(XR_ORIENTATION_FADE_S);
    assert.equal(demoAudio.orientationFadeComplete, true);
    assert.equal(demoAudio.state, 'playing', 'normal track starts after orientation when visibility cleared early');
    demoAudio.dispose();

    // QA R2 M1: visibility blocks & clears BEFORE the 1.5s orientation fade finishes (authored take audio)
    const authoredEarly = new XrShowAudio({
      kind: 'authored-file',
      name: 'take.wav',
      file: new Blob([new Uint8Array(64)], { type: 'audio/wav' }),
      durationSec: 20,
    });
    authoredEarly.unlock();
    authoredEarly.attach();
    authoredEarly.tick(0.3);
    assert.equal(authoredEarly.orientationFadeComplete, false);
    authoredEarly.setVisibilityBlocked(true);
    authoredEarly.setVisibilityBlocked(false);
    authoredEarly.resumeFromVisibility();
    assert.equal(authoredEarly.orientationFadeComplete, false);
    assert.equal(authoredEarly.state, 'orienting');
    authoredEarly.tick(XR_ORIENTATION_FADE_S);
    assert.equal(authoredEarly.orientationFadeComplete, true);
    assert.equal(authoredEarly.state, 'playing', 'authored take audio starts after orientation when visibility cleared early');
    authoredEarly.dispose();

    // QA R2 M1: authored take audio paused via visibility during orientation even without resumeFromVisibility still starts if authoredWantsPlayingAfterOrientation
    const authoredSilentResume = new XrShowAudio({
      kind: 'authored-file',
      name: 'take2.wav',
      file: new Blob([new Uint8Array(64)], { type: 'audio/wav' }),
      durationSec: 20,
    });
    authoredSilentResume.unlock();
    authoredSilentResume.attach();
    authoredSilentResume.setVisibilityBlocked(true);
    authoredSilentResume.setVisibilityBlocked(false);
    authoredSilentResume.tick(XR_ORIENTATION_FADE_S + 0.1);
    assert.equal(authoredSilentResume.orientationFadeComplete, true);
    assert.equal(authoredSilentResume.state, 'playing', 'authored finishOrientation requests playback when take wants playing');
    authoredSilentResume.dispose();
  } finally {
    globalThis.Audio = prevAudio;
    globalThis.AudioContext = prevAudioContext;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  }

  // L1: confetti oscillation 0.5 -> 1.0 latches max scale at 0.5 (not 0.25)
  const director = new ConcertOpticsDirector(makeFakeDirectorHost(true));
  await director.preloadSprint5Systems();
  director.onWebXrEnter();
  director.setTimelineConfettiBurst(
    { active: true, activatedAtMs: 0, ageSeconds: 0, burstIndex: 1, seed: 1 },
    0,
    true,
  );
  // Step down confetti 1.0 -> 0.5 under triangle-only pressure
  for (let i = 0; i < 3; i++) director.recordXrBudgetFrame(100, 430_000, 165, 420_000, true);
  assert.equal(director.getXrConfettiCapacityScale(), 0.5);
  // Settle + 600 low-load frames -> restores 0.5 -> 1.0
  for (let i = 0; i < 2 + XR_BUDGET_RECOVERY_FRAMES; i++) {
    director.recordXrBudgetFrame(90, 200_000, 165, 420_000, true);
  }
  assert.equal(director.getXrConfettiCapacityScale(), 1.0);
  // Immediately re-overload within 300-frame window -> drops back to 0.5 and latches max scale at 0.5 (exact!)
  for (let i = 0; i < 2; i++) director.recordXrBudgetFrame(90, 200_000, 165, 420_000, true);
  for (let i = 0; i < 3; i++) director.recordXrBudgetFrame(100, 430_000, 165, 420_000, true);
  assert.equal(director.getXrConfettiCapacityScale(), 0.5);
  assert.equal(director.getXrBudgetRecoveryDiagnostics().confettiLatchedMaxScale, 0.5);
  director.dispose();
});
