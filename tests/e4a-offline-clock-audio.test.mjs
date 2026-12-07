import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

let server;
let offlineClock;
let offlineAudio;
let offlineSession;
let audioMetrics;
let demoShow;
let previewFlash;
let audioMod;
let headMotion;
let opticsModel;
let flashGov;
let crowdDance;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  offlineClock = await server.ssrLoadModule('/src/capture/offlineClock.ts');
  offlineAudio = await server.ssrLoadModule('/src/capture/offlineAudio.ts');
  offlineSession = await server.ssrLoadModule('/src/capture/offlineSession.ts');
  audioMetrics = await server.ssrLoadModule('/src/audio/audioMetrics.ts');
  demoShow = await server.ssrLoadModule('/src/data/demoShow.ts');
  previewFlash = await server.ssrLoadModule('/src/engine/previewFlash.ts');
  audioMod = await server.ssrLoadModule('/src/engine/audioModulation.ts');
  headMotion = await server.ssrLoadModule('/src/engine/headMotion.ts');
  opticsModel = await server.ssrLoadModule('/src/engine/fixtureOpticsModel.ts');
  flashGov = await server.ssrLoadModule('/src/engine/flashGovernor.ts');
  crowdDance = await server.ssrLoadModule('/src/data/crowdDance.ts');
});

after(async () => {
  if (server) await server.close();
});

function buildSyntheticWavHeader({ channels, sampleRate, bitsPerSample, durationSec }) {
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = Math.round(durationSec * sampleRate) * blockAlign;
  const buf = new ArrayBuffer(44);
  const view = new DataView(buf);
  const writeAscii = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  return new Uint8Array(buf);
}

describe('Sprint E4a: Rational OfflineClock (EL10)', () => {
  it('computes drift-free exact timestamps for 60/1, 30/1, 24/1, and NTSC 30000/1001', () => {
    const ntsc = offlineClock.OFFLINE_FPS_PRESETS['29.97'];
    assert.deepEqual(ntsc, { num: 30000, den: 1001 });

    // Frame 0 is exact 0.
    assert.equal(offlineClock.frameTimestampMs(0, ntsc), 0);
    assert.equal(offlineClock.frameTimestampUs(0, ntsc), 0);

    // After 30,000 NTSC frames, elapsed time is exact 1,001,000 ms (zero drift).
    assert.equal(offlineClock.frameTimestampMs(30000, ntsc), 1_001_000);
    assert.equal(offlineClock.frameTimestampUs(30000, ntsc), 1_001_000_000);

    // Sum of frameDurationUs across 1,001 frames equals exact frameTimestampUs(1001).
    let sumUs = 0;
    for (let i = 0; i < 1001; i++) {
      sumUs += offlineClock.frameDurationUs(i, ntsc);
    }
    assert.equal(sumUs, offlineClock.frameTimestampUs(1001, ntsc));

    // 60/1 fps: exact 600 frames for 10,000 ms.
    const fps60 = offlineClock.OFFLINE_FPS_PRESETS['60'];
    const clock = new offlineClock.OfflineClock(10_000, fps60);
    assert.equal(clock.totalFrames, 600);
    let count = 0;
    let lastTick = null;
    while (!clock.done) {
      lastTick = clock.next();
      count++;
    }
    assert.equal(count, 600);
    assert.equal(clock.next(), null);
    assert.equal(lastTick.frameIndex, 599);
    assert.ok(Math.abs(lastTick.nowMs - (599 * 1000) / 60) < 1e-9);
    assert.ok(Math.abs(lastTick.dtSec - 1 / 60) < 1e-12);

    clock.reset();
    assert.equal(clock.frameIndex, 0);
    assert.equal(clock.done, false);
  });

  it('rejects invalid rational FPS and non-positive durations', () => {
    for (const bad of [
      { num: 0, den: 1 },
      { num: -30, den: 1 },
      { num: 30, den: 0 },
      { num: 29.97, den: 1 },
      { num: 300, den: 1 },
    ]) {
      assert.equal(offlineClock.isValidRationalFps(bad), false);
      assert.throws(() => offlineClock.frameTimestampMs(0, bad));
    }
    assert.throws(() => new offlineClock.OfflineClock(0, offlineClock.OFFLINE_FPS_PRESETS['30']));
    assert.throws(() => new offlineClock.OfflineClock(-100, offlineClock.OFFLINE_FPS_PRESETS['30']));
  });
});

describe('Sprint E4a: Pure computeAudioMetrics (EL10)', () => {
  it('uses explicit mediaMs for onset beat cooldown instead of wall-clock performance.now()', () => {
    const state = audioMetrics.createAudioMetricsState();
    const quietBins = new Uint8Array(256).fill(10);
    const loudBassBins = new Uint8Array(256).fill(10);
    for (let i = 0; i < 10; i++) loudBassBins[i] = 240;

    const baseCtx = {
      playing: true,
      source: 'file',
      trackName: 'test-track',
      bpm: 128,
      playbackMs: 0,
      beatGrid: null,
    };

    for (let i = 0; i < 10; i++) {
      const m = audioMetrics.computeAudioMetrics(quietBins, 1 / 60, state, i * 16, { ...baseCtx, playbackMs: i * 16 });
      assert.equal(m.beat, false);
    }

    const b1 = audioMetrics.computeAudioMetrics(loudBassBins, 1 / 60, state, 500, { ...baseCtx, playbackMs: 500 });
    assert.equal(b1.beat, true);
    assert.equal(b1.beatPulse, 1);

    const b2 = audioMetrics.computeAudioMetrics(loudBassBins, 1 / 60, state, 650, { ...baseCtx, playbackMs: 650 });
    assert.equal(b2.beat, false);

    const b3 = audioMetrics.computeAudioMetrics(loudBassBins, 1 / 60, state, 800, { ...baseCtx, playbackMs: 800 });
    assert.equal(b3.beat, true);
  });

  it('matches live AudioEngine smoothing formula, demo synth beats, and beatGrid phase-locked beats', () => {
    assert.ok(Math.abs(audioMetrics.analyserSmoothingForDt(1 / 60) - 0.78) < 1e-9);
    assert.ok(Math.abs(audioMetrics.analyserSmoothingForDt(1 / 30) - 0.78 * 0.78) < 1e-9);

    const demoState = audioMetrics.createAudioMetricsState();
    const bins = new Uint8Array(256).fill(80);
    const m0 = audioMetrics.computeAudioMetrics(bins, 1 / 60, demoState, 0, {
      playing: true,
      source: 'synth',
      trackName: 'Arena Anthem',
      bpm: 128,
      playbackMs: 0,
      audibleStep: 0,
      demoStarted: true,
      demo: demoShow.getDemoPosition(0),
    });
    assert.equal(m0.beat, true);
    const m2 = audioMetrics.computeAudioMetrics(bins, 1 / 60, demoState, 200, {
      playing: true,
      source: 'synth',
      trackName: 'Arena Anthem',
      bpm: 128,
      playbackMs: 200,
      audibleStep: 2,
      demoStarted: true,
      demo: demoShow.getDemoPosition(2),
    });
    assert.equal(m2.beat, false);
    const m4 = audioMetrics.computeAudioMetrics(bins, 1 / 60, demoState, 468, {
      playing: true,
      source: 'synth',
      trackName: 'Arena Anthem',
      bpm: 128,
      playbackMs: 468,
      audibleStep: 4,
      demoStarted: true,
      demo: demoShow.getDemoPosition(4),
    });
    assert.equal(m4.beat, true);

    const gridState = audioMetrics.createAudioMetricsState();
    const grid = { bpm: 120, offsetMs: 0, source: 'manual' };
    const g0 = audioMetrics.computeAudioMetrics(bins, 1 / 60, gridState, 0, {
      playing: true, source: 'file', trackName: 'Grid', bpm: 120, playbackMs: 100, beatGrid: grid,
    });
    assert.equal(g0.gridDrivenBeat, true);
    assert.equal(g0.beat, false);
    const g1 = audioMetrics.computeAudioMetrics(bins, 1 / 60, gridState, 550, {
      playing: true, source: 'file', trackName: 'Grid', bpm: 120, playbackMs: 550, beatGrid: grid,
    });
    assert.equal(g1.beat, true);
  });
});

describe('Sprint E4a: Offline PCM budget, pre-decode guard & Blackman/512-FFT analyzer (EL8/EL10)', () => {
  it('enforces the 256 MiB decoded PCM memory ceiling upfront and BEFORE decodeAudioData (H1)', async () => {
    const tenMinSamples = 10 * 60 * 48_000;
    const bytes = offlineAudio.assertPcmMemoryBudget(2, tenMinSamples);
    assert.equal(bytes, 2 * tenMinSamples * 4);
    assert.ok(bytes <= offlineAudio.OFFLINE_PCM_MAX_BYTES);

    const twelveMinSamples = 12 * 60 * 48_000;
    assert.throws(() => offlineAudio.assertPcmMemoryBudget(2, twelveMinSamples), /256 MiB/i);

    // Build a tiny 44-byte synthetic WAV header claiming 15 minutes @ 48 kHz stereo (= 345.6 MiB f32).
    const hugeWavHeader = buildSyntheticWavHeader({
      channels: 2,
      sampleRate: 48_000,
      bitsPerSample: 16,
      durationSec: 15 * 60,
    });
    const probed = offlineAudio.probeWavHeader(hugeWavHeader);
    assert.ok(probed);
    assert.equal(probed.numberOfChannels, 2);
    assert.equal(probed.sampleRate, 48_000);
    assert.equal(probed.durationSec, 900);

    // Trap global OfflineAudioContext to prove decodeAudioBytesToPcm rejects BEFORE calling decodeAudioData!
    const prevCtor = globalThis.OfflineAudioContext;
    let offlineCtxCalled = false;
    globalThis.OfflineAudioContext = class TrapOfflineAudioContext {
      constructor() {
        offlineCtxCalled = true;
      }
    };
    try {
      await assert.rejects(
        () => offlineAudio.decodeAudioBytesToPcm(hugeWavHeader, { sampleRate: 48_000 }),
        /256 MiB/i,
      );
      assert.equal(offlineCtxCalled, false, 'WAV header pre-check must reject before instantiating OfflineAudioContext');

      // Explicit expectedDurationSec must also reject before decodeAudioData.
      const tinyNonWav = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
      await assert.rejects(
        () => offlineAudio.decodeAudioBytesToPcm(tinyNonWav, { sampleRate: 48_000, expectedDurationSec: 900 }),
        /256 MiB/i,
      );
      assert.equal(offlineCtxCalled, false, 'expectedDurationSec pre-check must reject before OfflineAudioContext');

      // Empty source rejected cleanly.
      await assert.rejects(
        () => offlineAudio.decodeAudioBytesToPcm(new Uint8Array(0)),
        /empty audio source/i,
      );
    } finally {
      if (prevCtor === undefined) delete globalThis.OfflineAudioContext;
      else globalThis.OfflineAudioContext = prevCtor;
    }
  });

  it('produces exact analytical Blackman/512-FFT magnitudes, volume gain scaling (M4), negative-offset silence & finishDemo beatPulse=0 (L3)', () => {
    const sr = 48_000;
    const n = 512;
    const len = sr;
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    // Exact bin k = 16 cosine (1500 Hz) with amplitude A = 0.02:
    //   gain 1.0  -> mag = 0.0042       -> dB = -47.535 -> byte = 191
    //   gain 0.72 -> mag = 0.003024     -> dB = -50.388 -> byte = 180
    const k = 16;
    const amp = 0.02;
    for (let i = 0; i < len; i++) {
      const v = amp * Math.cos((2 * Math.PI * k * i) / n);
      left[i] = v;
      right[i] = v;
    }

    const track = offlineAudio.createOfflinePcmTrackFromChannels([left, right], sr);
    assert.equal(track.numberOfChannels, 2);
    assert.equal(track.sampleRate, sr);

    const fft = new offlineAudio.OfflineFftAnalyzer();
    const binsUnity = fft.analyzeWindow(track.mono, 4096, 0, 1);
    assert.equal(binsUnity.length, 256);
    assert.equal(binsUnity[k], 191);
    assert.equal(binsUnity[64], 0);
    assert.equal(binsUnity[128], 0);

    // M4: file-source volume gain (0.72) scales the FFT magnitudes accurately.
    fft.reset();
    const binsScaled = fft.analyzeWindow(track.mono, 4096, 0, 0.72);
    assert.equal(binsScaled[k], 180);

    // Silence produces all zeros.
    const silent = new Float32Array(1024);
    fft.reset();
    const silentBins = fft.analyzeWindow(silent, 512, 0);
    assert.ok(silentBins.every((v) => v === 0));

    // Repeatability: two independent OfflineAudioAnalyzer runs produce bit-identical AudioMetrics.
    const a1 = new offlineAudio.OfflineAudioAnalyzer(track);
    const a2 = new offlineAudio.OfflineAudioAnalyzer(track);
    const opts = { source: 'file', playing: true, trackName: 'Tone', bpm: 128, volume: 0.72 };
    for (let f = 0; f < 30; f++) {
      const tMs = (f * 1000) / 60;
      const r1 = a1.sampleAt(tMs, 1 / 60, opts);
      const r2 = a2.sampleAt(tMs, 1 / 60, opts);
      assert.equal(r1.energy, r2.energy);
      assert.equal(r1.bass, r2.bass);
      assert.equal(r1.mid, r2.mid);
      assert.equal(r1.high, r2.high);
      assert.equal(r1.beat, r2.beat);
      assert.deepEqual(Array.from(r1.spectrum), Array.from(r2.spectrum));
    }

    // L3: Negative audioOffsetMs pre-start produces silence & no beats; past-end demo finish zeroes beatPulse.
    const pre = new offlineAudio.OfflineAudioAnalyzer(track);
    const preSample = pre.sampleAt(100, 1 / 60, {
      source: 'file', playing: true, trackName: 'Tone', bpm: 128, audioOffsetMs: -500,
    });
    assert.equal(preSample.energy, 0);
    assert.equal(preSample.beat, false);
    assert.equal(preSample.beatPulse, 0);

    const demoEnd = new offlineAudio.OfflineAudioAnalyzer(track);
    // Prime beatPulse = 1 on step 0, then jump past DEMO_TOTAL_STEPS so finishDemo runs.
    const startDemo = demoEnd.sampleAt(0, 1 / 60, {
      source: 'synth', playing: true, trackName: 'Arena Anthem', bpm: 128, demoStartStep: 0,
    });
    assert.equal(startDemo.beat, true);
    assert.ok(startDemo.beatPulse > 0);
    const afterEnd = demoEnd.sampleAt(600_000, 1 / 60, {
      source: 'synth', playing: true, trackName: 'Arena Anthem', bpm: 128, demoStartStep: 0,
    });
    assert.equal(afterEnd.playing, false);
    assert.equal(afterEnd.beat, false);
    assert.equal(afterEnd.beatPulse, 0);
  });
});

describe('Sprint E4a: OfflineRenderSession isolation, in-place governor preservation & StageEngine contract (H2/M1)', () => {
  function makeMockHost() {
    const pf = previewFlash.createPreviewFlashState();
    const cachedUnitGov = flashGov.createRgbGovernorState();
    cachedUnitGov.r = 0.77;
    cachedUnitGov.g = 0.33;
    cachedUnitGov.b = 0.11;
    pf.unitRgbGovernors.set('unit-1', cachedUnitGov);
    pf.blinderGov.delivered = 0.85;
    pf.clockMs = 12345;

    const am = audioMod.createAudioModulationState();
    const cachedAudioGov = flashGov.createRgbGovernorState();
    cachedAudioGov.r = 0.66;
    am.unitRgbGovernors.set('unit-1', cachedAudioGov);
    am.clockMs = 9999;

    const bt = opticsModel.createTungstenFilamentState();
    bt.heat = 0.92;

    const crowd = new crowdDance.CrowdDanceTransport();
    crowd.frame.barBeat = 2.75;
    crowd.frame.energy = 0.88;

    const interlockLog = [];
    let startLoopCalls = 0;
    let particleResets = 0;
    let videoPaused = false;
    let restoredScreen = null;

    const host = {
      disposed: false,
      webXrLease: null,
      offlineSession: false,
      rafId: 77,
      elapsed: 42.5,
      standby: true,
      lastFrameTime: 98765,
      deferredSceneTime: 0.04,
      lightingBeatPulse: 0.9,
      lightClockOffsetMs: 321,
      beamPhaseOffset: 1.5,
      washPhaseOffset: 2.5,
      motorPhaseOffset: 3.5,
      ledPhaseOffset: 4.5,
      pendingPreviewBeat: null,
      beamPhaseState: { ...headMotion.createGroupPhaseState(), active: true },
      washPhaseState: { ...headMotion.createGroupPhaseState(), active: true },
      laserSpeedPhaseOffsets: [0.4, 0.8],
      laserRotPhaseOffsets: [1.1, 2.2],
      previewFlashState: pf,
      audioModState: am,
      blinderTungsten: bt,
      crowdDanceTransport: crowd,
      particles: { reset: () => { particleResets++; } },
      customVideoEl: {
        get paused() { return videoPaused; },
        pause() { videoPaused = true; },
      },
      screenTransport: () => ({ playing: true, offsetSeconds: 12.5 }),
      restoreScreenTransport: (playing, offsetSeconds) => { restoredScreen = { playing, offsetSeconds }; },
      isContextLost: () => false,
      setCaptureOutputInterlock: (active) => { interlockLog.push(active); },
      renderOfflineFrame: (nowMs, _audio, dtSec) => {
        host.elapsed += dtSec ?? 1 / 60;
        host.previewFlashState.clockMs = nowMs;
        cachedUnitGov.r = 0.12;
        cachedAudioGov.r = 0.24;
        host.blinderTungsten.heat = 0.5;
        return true;
      },
      startLoop: () => {
        startLoopCalls++;
        host.rafId = 88;
      },
    };
    return {
      host,
      cachedUnitGov,
      cachedAudioGov,
      getInterlockLog: () => interlockLog,
      getStartLoopCalls: () => startLoopCalls,
      getParticleResets: () => particleResets,
      isVideoPaused: () => videoPaused,
      getRestoredScreen: () => restoredScreen,
    };
  }

  it('snapshots, resets in-place preserving cached governor references, blocks double-begin, and restores cleanly on end()', () => {
    const fx = makeMockHost();
    const { host, cachedUnitGov, cachedAudioGov } = fx;

    // Missing field fails validation loudly.
    assert.throws(() => offlineSession.beginOfflineRenderSession({ ...host, elapsed: undefined }), /elapsed/);
    // Blocked hosts refused.
    assert.throws(() => offlineSession.beginOfflineRenderSession({ ...host, disposed: true }), /unavailable/i);
    assert.throws(() => offlineSession.beginOfflineRenderSession({ ...host, webXrLease: {} }), /unavailable/i);
    assert.throws(() => offlineSession.beginOfflineRenderSession({ ...host, isContextLost: () => true }), /unavailable/i);

    const session = offlineSession.beginOfflineRenderSession(host);
    assert.equal(session.active, true);
    assert.equal(host.offlineSession, true);
    assert.deepEqual(fx.getInterlockLog(), [true]);
    assert.equal(host.rafId, null);
    assert.equal(host.elapsed, 0);
    assert.equal(host.standby, false);
    assert.equal(host.lightingBeatPulse, 0);
    assert.equal(host.beamPhaseOffset, 0);
    assert.deepEqual(host.laserSpeedPhaseOffsets, [0, 0]);
    assert.equal(host.blinderTungsten.heat, 0);
    assert.equal(host.crowdDanceTransport.frame.barBeat, 0);
    assert.equal(fx.getParticleResets(), 1);
    assert.equal(fx.isVideoPaused(), true);

    // Crucial: cached fixture/laser governor references must keep exact object identity `===`!
    assert.strictEqual(host.previewFlashState.unitRgbGovernors.get('unit-1'), cachedUnitGov);
    assert.strictEqual(host.audioModState.unitRgbGovernors.get('unit-1'), cachedAudioGov);
    assert.equal(host.previewFlashState.blinderGov.delivered, 0);
    assert.equal(cachedUnitGov.r, 0);
    assert.equal(cachedAudioGov.r, 0);

    // Double-begin on same engine refused.
    assert.throws(() => offlineSession.beginOfflineRenderSession(host), /already active/i);

    // Render offline frame mutates active state & adds transient map entry without corrupting snapshot (L6).
    const ok = session.renderFrame(1000, { playing: false }, 1 / 60);
    assert.equal(ok, true);
    assert.equal(cachedUnitGov.r, 0.12);
    host.previewFlashState.unitRgbGovernors.set('transient-offline-unit', flashGov.createRgbGovernorState());

    // End restores every scalar, governor (in-place!), map keys, crowd, video transport, interlock, and rAF.
    session.end();
    assert.equal(session.active, false);
    assert.equal(host.offlineSession, false);
    assert.equal(host.previewFlashState.unitRgbGovernors.has('transient-offline-unit'), false);
    assert.equal(host.elapsed, 42.5);
    assert.equal(host.standby, true);
    assert.equal(host.lightingBeatPulse, 0.9);
    assert.equal(host.beamPhaseOffset, 1.5);
    assert.deepEqual(host.laserSpeedPhaseOffsets, [0.4, 0.8]);
    assert.equal(host.blinderTungsten.heat, 0.92);
    assert.equal(host.crowdDanceTransport.frame.barBeat, 2.75);
    assert.strictEqual(host.previewFlashState.unitRgbGovernors.get('unit-1'), cachedUnitGov);
    assert.strictEqual(host.audioModState.unitRgbGovernors.get('unit-1'), cachedAudioGov);
    assert.equal(host.previewFlashState.blinderGov.delivered, 0.85);
    assert.equal(cachedUnitGov.r, 0.77);
    assert.equal(cachedAudioGov.r, 0.66);
    assert.deepEqual(fx.getInterlockLog(), [true, false]);
    assert.equal(fx.getStartLoopCalls(), 1);
    assert.equal(host.rafId, 88);
    assert.deepEqual(fx.getRestoredScreen(), { playing: true, offsetSeconds: 12.5 });
    assert.equal(fx.getParticleResets(), 2);

    // Rendering after end() throws; calling end() twice is idempotent.
    assert.throws(() => session.renderFrame(2000, { playing: false }), /ended/i);
    session.end();
    assert.equal(fx.getStartLoopCalls(), 1);
  });

  it('verifies every StageEngine property bridged by OfflineSessionHost exists in src/engine/StageEngine.ts', () => {
    const src = readFileSync(resolve('src/engine/StageEngine.ts'), 'utf8');
    const allFields = [
      ...offlineSession.OFFLINE_HOST_REQUIRED_NUMERIC_FIELDS,
      ...offlineSession.OFFLINE_HOST_REQUIRED_OBJECT_FIELDS,
      ...offlineSession.OFFLINE_HOST_REQUIRED_METHODS,
      'disposed',
      'webXrLease',
      'offlineSession',
      'rafId',
      'standby',
      'pendingPreviewBeat',
      'crowdDanceTransport',
      'particles',
      'showFillEnvelope',
      'manualFadeStart',
      'directedStep',
      'lastDemoRoomGain',
      'lastDemoScenicGain',
      'lastPoolTime',
      'ildaPlayTime',
      'movingFixtures',
      'trussPods',
      'customVideoEl',
      'screenTransport',
      'restoreScreenTransport',
    ];
    for (const field of allFields) {
      const re = new RegExp(`\\b(private|public)\\s+(readonly\\s+)?${field}\\b`);
      assert.ok(re.test(src), `Expected StageEngine.ts to declare "${field}" for OfflineSessionHost bridge`);
    }
  });
});
