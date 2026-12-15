import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { generateLtcPcm } from './support/ltcGenerator.mjs';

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

it('waits for LED video metadata and decoded seeks, and releases readiness listeners on abort', async () => {
  const { seekLedVideoToFrame } = await server.ssrLoadModule('/src/capture/offlineExport.ts');
  const listeners = new Map();
  let target;
  const video = {
    duration: NaN, readyState: 0, currentTime: 0, paused: false, seeking: false, loop: true,
    pause() { this.paused = true; },
    addEventListener(event, listener) { listeners.set(event, listener); },
    removeEventListener(event) { listeners.delete(event); },
  };
  Object.defineProperty(video, 'currentTime', {
    get: () => target ?? 0,
    set: value => { target = value; video.seeking = true; },
  });
  let finished = false;
  const pending = seekLedVideoToFrame(video, 6000).then(() => { finished = true; });
  assert.equal(video.paused, true);
  assert.equal(target, undefined);
  video.duration = 4;
  video.readyState = 1;
  listeners.get('loadedmetadata')(new Event('loadedmetadata'));
  assert.equal(target, 2);
  video.seeking = false;
  listeners.get('seeked')(new Event('seeked'));
  await Promise.resolve();
  assert.equal(finished, false);
  video.readyState = 2;
  listeners.get('loadeddata')(new Event('loadeddata'));
  await pending;
  assert.equal(listeners.size, 0);

  await seekLedVideoToFrame(video, 6000, 10); // Same paused frame emits no seeked event.
  video.readyState = 0;
  const controller = new AbortController();
  const aborted = seekLedVideoToFrame(video, 400, 1500, controller.signal);
  controller.abort();
  await assert.rejects(aborted, { name: 'AbortError' });
  assert.equal(listeners.size, 0);
  await assert.rejects(seekLedVideoToFrame(video, 400, 10), /Timed out preparing LED wall video/);
  assert.equal(listeners.size, 0);
});

it('reconstructs LED binding and preview from the same take after a backward export clock jump', async () => {
  const { beginOfflineTakeVisuals } = await server.ssrLoadModule('/src/capture/offlineExport.ts');
  const { INITIAL_SHOW_STATE } = await server.ssrLoadModule('/src/data/showSeed.ts');
  const levels = (beamIntensity, washIntensity) => ({ beamIntensity, washIntensity });
  const deskLook = { ...INITIAL_SHOW_STATE, led: { ...INITIAL_SHOW_STATE.led, enabled: true, visualMode: 'custom' } };
  const deskScreen = { kind: 'none', name: '', playing: false };
  const deskPreview = levels(0.3, 0.1);
  const first = { kind: 'video', name: 'first', playing: true };
  const paused = { kind: 'video', name: 'second', playing: false, offsetSeconds: 0.5 };
  const resumed = { ...paused, playing: true };
  const media = { customVideoEl: null };
  let look = deskLook;
  let preview = deskPreview;
  let bump;
  let desk = { look: deskLook, screen: deskScreen, music: { kind: 'none', playing: false } };
  const engine = {
    getOfflineSessionHost: () => media,
    setShowState(next) {
      if (look.led.customMediaUrl !== next.led.customMediaUrl) {
        media.customVideoEl = next.led.customMediaUrl ? { src: next.led.customMediaUrl } : null;
      }
      look = next;
    },
    setBumpState(next) { bump = next; }, setMissingScreen() {},
    setCuePreviewLevels: (beam, wash) => { preview = levels(beam, wash); },
    clearCuePreviewLevels: () => { preview = null; },
  };
  const visuals = beginOfflineTakeVisuals({
    engine, readDesk: () => desk,
    take: { durationMs: 16000, events: [
      { atMs: 10000, screen: first, cueFade: { durationMs: 4000, from: levels(0, 0), to: levels(1, 1) } },
      { atMs: 12500, screen: paused },
      { atMs: 13000, screen: resumed },
    ] },
    wallLook: (state, screen) => ({ ...state, led: { ...state.led, customMediaUrl: screen.name || null, customMediaType: screen.kind } }),
    suspendCuePreview: () => () => { preview = deskPreview; },
  });

  assert.deepEqual(visuals.apply(12000), { video: { src: 'first' }, clipMs: 2000 });
  assert.deepEqual(preview, levels(0.5, 0.5));
  assert.ok(Math.abs(visuals.apply(12000 + 1000 / 30).clipMs - (2000 + 1000 / 30)) < 1e-9);
  assert.deepEqual(visuals.apply(12900), { video: { src: 'second' }, clipMs: 500 });
  assert.deepEqual(visuals.apply(14000), { video: { src: 'second' }, clipMs: 1500 });
  assert.equal(preview, null);
  assert.deepEqual(visuals.apply(12000), { video: { src: 'first' }, clipMs: 2000 });
  assert.deepEqual(preview, levels(0.5, 0.5));
  assert.equal(visuals.apply(9000), undefined);
  const latestLook = { ...deskLook, masterDimmer: 0.4 };
  desk = { ...desk, look: latestLook, bump: { blinder: false }, screen: paused };
  assert.equal(visuals.restore(), paused);
  assert.equal(look, latestLook);
  assert.deepEqual(bump, { blinder: false });
  assert.equal(preview, deskPreview);
});

it('uses a repeatable desk video origin for a running clip, and holds the paused offset', async () => {
  const { beginOfflineTakeVisuals } = await server.ssrLoadModule('/src/capture/offlineExport.ts');
  const { INITIAL_SHOW_STATE } = await server.ssrLoadModule('/src/data/showSeed.ts');
  const look = { ...INITIAL_SHOW_STATE, led: { enabled: true, visualMode: 'custom', customMediaType: 'video', customMediaUrl: 'desk' } };
  const media = { customVideoEl: { src: 'desk' }, currentState: look };
  const engine = {
    getOfflineSessionHost: () => media,
    setShowState(next) {
      media.currentState = next;
      media.customVideoEl = { src: next.led.customMediaUrl };
    },
    setBumpState() {}, setMissingScreen() {}, clearCuePreviewLevels() {},
  };
  for (const [playing, offsetSeconds, startMs, expected] of [
    [true, 0.7, 0, 0], [true, 2.3, 0, 0], [true, 2.3, 12000, 12000], [false, 1.25, 12000, 1250],
  ]) {
    const screen = { kind: 'video', name: 'desk', playing, offsetSeconds };
    const input = {
      engine, readDesk: () => ({ look, screen, music: { kind: 'none', playing: false } }),
      wallLook: state => state, suspendCuePreview: () => () => {},
    };
    for (const take of [undefined, { durationMs: 14000, events: [{ atMs: 13000, screen }] }]) {
      const visuals = beginOfflineTakeVisuals({ ...input, take });
      engine.setShowState({ ...look, led: { ...look.led, customMediaUrl: 'operator-cut' } });
      assert.equal(visuals.apply(startMs).clipMs, expected);
      assert.equal(media.customVideoEl.src, 'desk');
      visuals.restore();
    }
  }

  const hiddenLook = { ...look, led: { ...look.led, enabled: false } };
  const hiddenScreen = { kind: 'video', name: 'desk', playing: false, offsetSeconds: 0.4 };
  const reveal = { durationMs: 3000, events: [{ atMs: 1000, look: { led: look.led } }] };
  for (const [intent, expected] of [[true, 2000], [false, 400]]) {
    engine.setShowState(hiddenLook);
    media.screenWantsPlay = intent;
    const visuals = beginOfflineTakeVisuals({
      engine, take: reveal,
      readDesk: () => ({ look: hiddenLook, screen: hiddenScreen, music: { kind: 'none', playing: false } }),
      wallLook: state => state, suspendCuePreview: () => () => {},
    });
    assert.equal(visuals.apply(500), undefined);
    assert.equal(visuals.apply(2000).clipMs, expected);
    visuals.restore();
  }
});

it('waits for the newly bound wall image and stops waiting on cancellation', async () => {
  const { beginOfflineTakeVisuals } = await server.ssrLoadModule('/src/capture/offlineExport.ts');
  const { INITIAL_SHOW_STATE } = await server.ssrLoadModule('/src/data/showSeed.ts');
  const look = { ...INITIAL_SHOW_STATE, led: { enabled: true, visualMode: 'custom', customMediaType: 'image', customMediaUrl: 'first' } };
  const media = { customTex: { image: 'first' }, lastCustomUrl: 'first' };
  const engine = {
    getOfflineSessionHost: () => media,
    setShowState(next) {
      if (media.lastCustomUrl === next.led.customMediaUrl) return;
      media.lastCustomUrl = next.led.customMediaUrl;
      media.customTex = null;
    },
    setBumpState() {}, setMissingScreen() {}, clearCuePreviewLevels() {},
  };
  const screen = { kind: 'image', name: 'first', playing: false };
  const visuals = beginOfflineTakeVisuals({
    engine, readDesk: () => ({ look, screen, music: { kind: 'none', playing: false } }),
    take: { durationMs: 2000, events: [{ atMs: 1000, screen: { ...screen, name: 'second' } }] },
    wallLook: (state, screen) => ({ ...state, led: { ...state.led, customMediaUrl: screen.name } }),
    suspendCuePreview: () => () => {},
  });
  await visuals.waitForImage(visuals.apply(0).imageUrl);
  let ready = false;
  const pending = visuals.waitForImage(visuals.apply(1000).imageUrl).then(() => { ready = true; });
  await Promise.resolve();
  assert.equal(ready, false);
  media.customTex = { image: 'second' };
  await pending;
  const controller = new AbortController();
  const aborted = visuals.waitForImage(visuals.apply(0).imageUrl, controller.signal);
  controller.abort();
  await assert.rejects(aborted, { name: 'AbortError' });
  visuals.restore();
});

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
      cameraLerpActive: true,
      orbitAuto: true,
      fitCameraOnResize: true,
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
    assert.equal(host.cameraLerpActive, false);
    assert.equal(host.orbitAuto, false);
    assert.equal(host.fitCameraOnResize, false);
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
    assert.equal(host.cameraLerpActive, true);
    assert.equal(host.orbitAuto, true);
    assert.equal(host.fitCameraOnResize, true);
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

  it('preserves hidden video play intent and honors a changed desk transport on restore', () => {
    const fx = makeMockHost();
    fx.host.screenWantsPlay = true;
    fx.host.screenTransport = () => ({ playing: false, offsetSeconds: 12.5 });
    offlineSession.beginOfflineRenderSession(fx.host).end();
    assert.deepEqual(fx.getRestoredScreen(), { playing: true, offsetSeconds: 12.5 });
    offlineSession.beginOfflineRenderSession(fx.host).end({ playing: false, offsetSeconds: 0.4 });
    assert.deepEqual(fx.getRestoredScreen(), { playing: false, offsetSeconds: 0.4 });
  });

  it('M1: rolls back all snapshotted fields on partial startup failure and allows a subsequent export', () => {
    const fx = makeMockHost();
    const { host } = fx;
    const startupError = new Error('injected particle reset failure');
    let shouldThrow = true;
    let gearSuspended = false;
    host.modelCache = { gear: {
      beginOfflineSuspend() { gearSuspended = true; },
      endOfflineSuspend() {
        gearSuspended = false;
        if (shouldThrow) throw new Error('injected gear restore failure');
      },
    } };
    host.particles = {
      reset: () => {
        if (shouldThrow) throw startupError;
      },
    };
    assert.throws(() => offlineSession.beginOfflineRenderSession(host), error => error === startupError);
    assert.equal(gearSuspended, false, 'gear cleanup attempted on startup rollback');
    assert.equal(host.offlineSession, false);
    assert.equal(host.elapsed, 42.5, 'elapsed rolled back');
    assert.equal(host.cameraLerpActive, true, 'cameraLerpActive rolled back');
    assert.equal(host.orbitAuto, true, 'orbitAuto rolled back');
    assert.equal(host.fitCameraOnResize, true, 'fitCameraOnResize rolled back');
    assert.deepEqual(fx.getInterlockLog(), [true, false], 'interlock released on startup rollback');
    assert.equal(fx.getStartLoopCalls(), 1, 'rAF loop restarted on startup rollback');

    // Second export starts cleanly once the fault clears.
    shouldThrow = false;
    const retry = offlineSession.beginOfflineRenderSession(host);
    assert.equal(retry.active, true);
    assert.equal(gearSuspended, true);
    retry.end();
    assert.equal(gearSuspended, false);
    assert.equal(host.offlineSession, false);
  });

  it('M2: preserves active camera lerp destination targets across offline export', () => {
    const fx = makeMockHost();
    const { host } = fx;
    const pos = { x: 1, y: 2, z: 3, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    const look = { x: 4, y: 5, z: 6, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    host.cameraTargetPos = pos;
    host.cameraTargetLook = look;
    host.cameraLerpActive = true;

    const session = offlineSession.beginOfflineRenderSession(host);
    assert.equal(host.cameraLerpActive, false);
    // Simulate export overwriting camera targets mid-capture
    pos.set(99, 88, 77);
    look.set(-10, -20, -30);
    session.end();
    assert.equal(host.cameraLerpActive, true);
    assert.deepEqual([pos.x, pos.y, pos.z], [1, 2, 3], 'cameraTargetPos destination preserved');
    assert.deepEqual([look.x, look.y, look.z], [4, 5, 6], 'cameraTargetLook destination preserved');
  });

  it('M1 & M2: qualifyOfflineFrameSequence releases offlineSession even when teardown throws and restores ortho+persp poses cleanly', async () => {
    const offlineExportMod = await server.ssrLoadModule('/src/capture/offlineExport.ts');
    const fx = makeMockHost();
    const { host } = fx;

    const perspCam = {
      isPerspectiveCamera: true,
      position: { x: 10, y: 8, z: 24, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
      fov: 50,
      aspect: 16 / 9,
      zoom: 1,
      updateProjectionMatrix() {},
    };
    const perspControls = {
      target: { x: 0, y: 3, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
      update() {},
    };
    const orthoCam = {
      isOrthographicCamera: true,
      position: { x: 0, y: 40, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
      left: -20,
      right: 20,
      top: 10,
      bottom: -10,
      zoom: 40, // M2: live ortho controls allow up to 60 (above authored-shot clamp of 20!)
      updateProjectionMatrix() {},
      updateMatrixWorld() {},
    };
    const orthoControls = {
      target: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
      update() {},
    };

    let viewMode = 'ortho-top';
    let savedPerspOnOrthoSwitch = null;
    const viewModeLog = [];
    const camBindings = {
      perspectiveCamera: perspCam,
      perspectiveControls: perspControls,
      isLocked: () => false,
      setPose: (pos, target) => {
        perspCam.position.set(pos[0], pos[1], pos[2]);
        perspControls.target.set(target[0], target[1], target[2]);
      },
      getViewMode: () => viewMode,
      setViewMode: (next) => {
        viewModeLog.push(next);
        if (next !== 'perspective' && viewMode === 'perspective') {
          // Mirrors StageEngine.setViewMode saving the current perspective pose when entering ortho!
          savedPerspOnOrthoSwitch = [perspCam.position.x, perspCam.position.y, perspCam.position.z];
        }
        viewMode = next;
      },
      getOrthoView: () => (viewMode === 'perspective' ? null : { camera: orthoCam, controls: orthoControls }),
      applyProjectionAndResize: () => {},
    };

    const pixelsBuf = new Uint8Array(64 * 36 * 4);
    const glStub = {
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      MAX_TEXTURE_SIZE: 0x0d33,
      MAX_RENDERBUFFER_SIZE: 0x84e8,
      readPixels: (_x, _y, _w, _h, _f, _t, dst) => { dst.set(pixelsBuf); },
      getParameter: () => 8192,
    };
    let pixelRatio = 2;
    let rendererW = 1280;
    let rendererH = 720;
    const highlight = { visible: true };
    let throwOnSetupPost = true;
    let throwOnRestore = false;
    const makeStillHost = () => ({
      renderer: {
        domElement: { width: rendererW, height: rendererH },
        capabilities: { maxTextureSize: 8192 },
        getContext: () => glStub,
        getPixelRatio: () => pixelRatio,
        setPixelRatio: (r) => { pixelRatio = r; },
        setSize: (w, h) => { rendererW = w; rendererH = h; },
      },
      camera: orthoCam,
      post: {
        camera: orthoCam,
        applySettings: () => {
          if (throwOnSetupPost) throw new Error('injected setup post.applySettings failure');
        },
        setSize: () => {},
      },
      container: { clientWidth: 1280, clientHeight: 720 },
      isContextLost: () => false,
      getRenderSettings: () => ({ aa: 'fxaa', bloom: 'half', qualityPreset: 'balanced', depthFx: false, contactAo: false, heroShadows: false }),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0.4,
      getLinkedHighlight: () => highlight,
      setViewportHeight: () => {},
      restoreViewport: () => {
        if (throwOnRestore) throw new Error('injected restoreViewport failure');
      },
    });

    const exportHost = {
      getOfflineSessionHost: () => host,
      getStillHost: () => makeStillHost(),
      getCameraBindings: () => camBindings,
      getCameraTrack: () => ({
        cameraShots: [{
          id: 'shot-track',
          name: 'Track Shot',
          position: [50, 20, 60],
          target: [0, 10, -20],
          fov: 60,
          projection: 'perspective',
          viewMode: 'perspective',
          zoom: 1,
        }],
        timeline: { durationMs: 100, events: [{ atMs: 0, shot: { id: 'shot-track', moveMs: 0, ease: 'cut' } }] },
      }),
      getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'none' }),
    };

    // 1. M1 setup failure inside post.applySettings rolls back viewport, DPR, highlight, camera, AND ends offlineSession!
    await assert.rejects(
      () => offlineExportMod.qualifyOfflineFrameSequence(exportHost, {
        durationMs: 500,
        fpsPreset: '60',
        width: 64,
        height: 36,
        includeAudio: false,
        useShowCameraTrack: true,
        onPreEncodeFrame: () => {},
      }),
      /injected setup post\.applySettings failure/,
    );
    assert.equal(host.offlineSession, false, 'M1: offlineSession ended after setup post failure');
    assert.equal(rendererW, 1280, 'M1: viewport width rolled back after setup failure');
    assert.equal(rendererH, 720, 'M1: viewport height rolled back after setup failure');
    assert.equal(pixelRatio, 2, 'M1: pixel ratio rolled back after setup failure');
    assert.equal(highlight.visible, true, 'M1: highlight visibility rolled back after setup failure');
    assert.equal(viewMode, 'ortho-top', 'M1: camera mode rolled back after setup failure');
    assert.equal(orthoCam.zoom, 40, 'M2: live ortho zoom 40 preserved after setup rollback');

    // 2. M1 teardown failure inside restoreViewport STILL restores camera (NO manual reset!) & ends offlineSession!
    throwOnSetupPost = false;
    throwOnRestore = true;
    savedPerspOnOrthoSwitch = null;
    await assert.rejects(
      () => offlineExportMod.qualifyOfflineFrameSequence(exportHost, {
        durationMs: 500,
        fpsPreset: '60',
        width: 64,
        height: 36,
        includeAudio: false,
        useShowCameraTrack: true,
        onPreEncodeFrame: () => {},
      }),
      /injected restoreViewport failure/,
    );
    assert.equal(host.offlineSession, false, 'M1: offlineSession released even when restoreViewport threw');
    assert.equal(viewMode, 'ortho-top', 'M1: camera mode restored even when restoreViewport threw');
    assert.equal(orthoCam.zoom, 40, 'M2: live ortho zoom 40 preserved even when restoreViewport threw');
    assert.equal(orthoCam.left, -20, 'ortho bounds untouched by perspective track sizing');
    assert.equal(orthoCam.right, 20, 'ortho bounds untouched by perspective track sizing');
    assert.deepEqual(
      savedPerspOnOrthoSwitch,
      [10, 8, 24],
      'M2: original operator perspective pose restored BEFORE setViewMode(ortho-top) even when restoreViewport threw',
    );

    // 3. H2 option parity: omitting useShowCameraTrack stays in ortho-top (matching runOfflineExport default!)
    //    AND second export starts cleanly WITHOUT any manual view/pose resets!
    throwOnRestore = false;
    let firstFrameViewMode = null;
    await offlineExportMod.qualifyOfflineFrameSequence(exportHost, {
      durationMs: 500,
      fpsPreset: '60',
      width: 64,
      height: 36,
      includeAudio: false,
      onPreEncodeFrame: ({ frameIndex }) => {
        if (frameIndex === 0) firstFrameViewMode = viewMode;
      },
    });
    assert.equal(firstFrameViewMode, 'ortho-top', 'H2: omitted useShowCameraTrack stays in ortho-top matching runOfflineExport');
    assert.equal(viewMode, 'ortho-top');
    assert.equal(orthoCam.zoom, 40, 'M2: live ortho zoom 40 preserved after successful export (not clamped to 20)');
    assert.equal(perspCam.aspect, 16 / 9, 'perspective aspect restored');
  });

  it('M4: range export (startMs > 0) shifts PCM audio encoding, WAV sidecar, OfflineAudioAnalyzer, and LED video seek in lockstep', async () => {
    const offlineExportMod = await server.ssrLoadModule('/src/capture/offlineExport.ts');
    const codecProbeMod = await server.ssrLoadModule('/src/capture/codecProbe.ts');
    const fx = makeMockHost();
    const { host } = fx;

    // 2 s stereo 48 kHz PCM track: silent/quiet 0.05 in [0..1s), loud 440 Hz @ 0.75 in [1s..2s)
    const sr = 48_000;
    const len = sr * 2;
    const chL = new Float32Array(len);
    const chR = new Float32Array(len);
    const mono = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const s = i < sr ? 0.05 : 0.75 * Math.sin((2 * Math.PI * 440 * i) / sr);
      chL[i] = s; chR[i] = s; mono[i] = s;
    }
    const pcmTrack = { sampleRate: sr, numberOfChannels: 2, length: len, durationMs: 2000, channels: [chL, chR], mono, byteLength: len * 8 };

    // 1. WAV sidecar with startOffsetMs = 1000 starts at the 1 s mark (440 Hz @ 0.75), NOT 0.05!
    const wavBytes = codecProbeMod.encodePcmTrackToWavBytes(pcmTrack, 500, 1000);
    const wavView = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    let maxAbsWav = 0;
    for (let i = 44; i + 2 <= Math.min(wavBytes.byteLength, 44 + 400); i += 2) {
      maxAbsWav = Math.max(maxAbsWav, Math.abs(wavView.getInt16(i, true) / 32767));
    }
    assert.ok(maxAbsWav > 0.65, `WAV sidecar range startMs=1000 should carry 0.75 sine wave, got peak ${maxAbsWav}`);

    // 2. Shared frame pump with startMs=1000 feeds analyzer energy from [1s..1.5s) AND seeks LED video to >= 1.0 s!
    const energies = [];
    host.renderOfflineFrame = (_nowMs, audio) => { energies.push(audio?.energy ?? 0); return true; };
    const seekedTimes = [];
    const fakeVideo = {
      readyState: 4,
      duration: 10,
      loop: false,
      paused: true,
      pause() {},
      _t: 0,
      get currentTime() { return this._t; },
      set currentTime(v) { this._t = v; seekedTimes.push(v); this._onSeeked?.(new Event('seeked')); },
      addEventListener(ev, fn) { if (ev === 'seeked') this._onSeeked = fn; },
      removeEventListener() {},
    };
    const glStub = { RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, MAX_TEXTURE_SIZE: 0x0d33, MAX_RENDERBUFFER_SIZE: 0x84e8, readPixels() {}, getParameter: () => 8192 };
    const cam = { aspect: 16 / 9, updateProjectionMatrix() {} };
    const stillHost = {
      renderer: { domElement: { width: 64, height: 36 }, capabilities: { maxTextureSize: 8192 }, getContext: () => glStub, getPixelRatio: () => 1, setPixelRatio() {}, setSize() {} },
      camera: cam,
      post: null,
      container: { clientWidth: 64, clientHeight: 36 },
      isContextLost: () => false,
      getRenderSettings: () => ({ aa: 'none', bloom: 'off', qualityPreset: 'balanced', depthFx: false, contactAo: false, heroShadows: false }),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0,
      getLinkedHighlight: () => null,
      setViewportHeight() {},
      restoreViewport() {},
    };
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => host,
      getStillHost: () => stillHost,
      getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: pcmTrack, trackName: 'RangeTone', bpm: 120 }),
      getLedVideoElement: () => fakeVideo,
    }, {
      startMs: 1000,
      durationMs: 500,
      fpsPreset: '60',
      width: 64,
      height: 36,
      includeAudio: true,
      onPreEncodeFrame: () => {},
    });
    assert.ok(seekedTimes.length > 0 && Math.abs(seekedTimes[0] - 1.0) < 0.01, `LED video sought to 1.0 s (got ${seekedTimes[0]})`);
    assert.ok(Math.max(...energies) > 0.2, `OfflineAudioAnalyzer read loud 440 Hz tone at startMs=1000 (peak energy ${Math.max(...energies)})`);
  });

  it('R4-M2/M4/M5/M10/M11 & R4-L1: fractional DemoScore step, streaming WAV <= 4 MiB peak, silent boom clear, range elapsed sync, dimension preflight, and constructor audio cleanup', async () => {
    const offlineExportMod = await server.ssrLoadModule('/src/capture/offlineExport.ts');
    const offlineAudioMod = await server.ssrLoadModule('/src/capture/offlineAudio.ts');
    const codecProbeMod = await server.ssrLoadModule('/src/capture/codecProbe.ts');
    const fx = makeMockHost();
    const { host } = fx;

    // 1. R4-M4: streaming WAV sidecar writes exact RIFF/WAVE bytes in <= 4 MiB chunks even for a 60-minute export
    const sr = 48_000;
    const oneSec = new Float32Array(sr);
    for (let i = 0; i < sr; i++) oneSec[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const shortTrack = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [oneSec, oneSec], mono: oneSec, byteLength: sr * 8 };
    let maxWriteChunkBytes = 0;
    let totalWritten = 0;
    const fakeDesktopBridge = {
      exportStream: async (req) => {
        if (req.type === 'open') return { canceled: false, handleId: 'wav-1', displayName: req.suggestedName };
        if (req.type === 'writeAt') {
          maxWriteChunkBytes = Math.max(maxWriteChunkBytes, req.chunk.byteLength);
          totalWritten = Math.max(totalWritten, req.offset + req.chunk.byteLength);
          return { ok: true };
        }
        if (req.type === 'finalize') return { displayName: 'long.wav', totalBytes: totalWritten };
        return { ok: true };
      },
    };
    const streamRes = await offlineExportMod.streamPcmWavSidecarViaDesktopStream(
      fakeDesktopBridge, shortTrack, 120_000, 0, 'long.wav',
    );
    assert.equal(streamRes.saved, true);
    assert.equal(streamRes.totalBytes, 44 + 120 * sr * 4, 'R4-M4: streamed full 120 s WAV length');
    assert.ok(maxWriteChunkBytes <= 4 * 1024 * 1024, `R4-M4: peak write chunk ${maxWriteChunkBytes} B <= 4 MiB`);
    // Also verify chunked encoder matches encodePcmTrackToWavBytes byte-for-byte on a 250 ms slice with offset
    const fullWav = codecProbeMod.encodePcmTrackToWavBytes(shortTrack, 250, 100);
    const chunks = [];
    const checkBridge = {
      exportStream: async (req) => {
        if (req.type === 'open') return { canceled: false, handleId: 'wav-2', displayName: req.suggestedName };
        if (req.type === 'writeAt') { chunks.push({ off: req.offset, bytes: new Uint8Array(req.chunk) }); return { ok: true }; }
        if (req.type === 'finalize') return { displayName: 'slice.wav', totalBytes: fullWav.byteLength };
        return { ok: true };
      },
    };
    await offlineExportMod.streamPcmWavSidecarViaDesktopStream(checkBridge, shortTrack, 250, 100, 'slice.wav');
    const assembled = new Uint8Array(fullWav.byteLength);
    for (const c of chunks) assembled.set(c.bytes, c.off);
    assert.deepEqual(assembled, fullWav, 'R4-M4: streamed WAV bytes match encodePcmTrackToWavBytes bit-for-bit');

    // 2. R4-M11: qualifyOfflineFrameSequence rejects caller-supplied dimensions exceeding GPU limit even with preset='720p'
    const glStub = { RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, MAX_TEXTURE_SIZE: 0x0d33, MAX_RENDERBUFFER_SIZE: 0x84e8, readPixels() {}, getParameter: () => 8192 };
    const cam = { aspect: 16 / 9, updateProjectionMatrix() {} };
    const stillHost = {
      renderer: { domElement: { width: 64, height: 36 }, capabilities: { maxTextureSize: 8192 }, getContext: () => glStub, getPixelRatio: () => 1, setPixelRatio() {}, setSize() {} },
      camera: cam,
      post: null,
      container: { clientWidth: 64, clientHeight: 36 },
      isContextLost: () => false,
      getRenderSettings: () => ({ aa: 'none', bloom: 'off', qualityPreset: 'balanced', depthFx: false, contactAo: false, heroShadows: false }),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0,
      getLinkedHighlight: () => null,
      setViewportHeight() {},
      restoreViewport() {},
    };
    const fakeSpectacle = {
      cachedBooms: null,
      snapshotSession() { return {}; },
      restoreSession() {},
      beginOfflineSession() { fakeSpectacle.cachedBooms = null; },
      async prepareAudio() { fakeSpectacle.cachedBooms = { enabled: true, booms: 10, mixed: 10, droppedOutOfRange: 0, bankBytes: 9_216_000 }; },
      getBoomMixReport() { return fakeSpectacle.cachedBooms; },
      setTimeMapHook() {},
      prewarmGovernor() {},
    };
    host.spectacle = fakeSpectacle;
    const baseExportHost = {
      getOfflineSessionHost: () => host,
      getStillHost: () => stillHost,
      getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: shortTrack, trackName: 'Tone', bpm: 120 }),
    };
    await assert.rejects(
      () => offlineExportMod.qualifyOfflineFrameSequence(baseExportHost, {
        resolutionPreset: '720p',
        width: 8193,
        height: 16,
        durationMs: 500,
        fpsPreset: '60',
        includeAudio: false,
        onPreEncodeFrame: () => {},
      }),
      /8192|cannot|exceeds|limit|supported/i,
      'R4-M11: width=8193 on 8192 GPU must be rejected by ledger even when resolutionPreset="720p"',
    );

    // 3. R4-M10 & R4-M5: startMs=4062 seeds host.elapsed=4.062 BEFORE frame 0 AND subsequent silent export clears boomMixReport!
    let firstFrameElapsed = null;
    host.renderOfflineFrame = (_nowMs, _audio, dtSec) => {
      host.elapsed += dtSec;
      if (firstFrameElapsed === null) firstFrameElapsed = host.elapsed;
      return true;
    };
    const r1 = await offlineExportMod.qualifyOfflineFrameSequence(baseExportHost, {
      startMs: 4062,
      durationMs: 500,
      fpsPreset: '60',
      width: 64,
      height: 36,
      includeAudio: true,
      onPreEncodeFrame: () => {},
    });
    assert.ok(Math.abs(firstFrameElapsed - (4.062 + 1 / 60)) < 1e-6, `R4-M10: frame 0 elapsed expected ${4.062 + 1 / 60}, got ${firstFrameElapsed}`);
    assert.equal(r1.boomMixReport?.mixed, 10);

    // Now simulate stale cached report on runtime and run silent qualification -> MUST return null!
    fakeSpectacle.cachedBooms = { enabled: true, booms: 10, mixed: 10, droppedOutOfRange: 0, bankBytes: 9_216_000 };
    const r2 = await offlineExportMod.qualifyOfflineFrameSequence(baseExportHost, {
      durationMs: 500,
      fpsPreset: '60',
      width: 64,
      height: 36,
      includeAudio: false,
      onPreEncodeFrame: () => {},
    });
    assert.equal(r2.audioKind, 'none');
    assert.equal(r2.boomMixReport, null, 'R4-M5: silent qualification must never report booms from a preceding export');

    // 4. R4-M2: DemoScore fractional startStep preserved for startMs=4062 @ 120 BPM (32.496, not floored 32!)
    const recordedDemoSteps = [];
    const origOfflineAudioCtx = globalThis.OfflineAudioContext;
    const origAudioNode = globalThis.AudioNode;
    const origAudioBufSrc = globalThis.AudioBufferSourceNode;
    try {
      class FakeAudioNode {
        constructor() { this.conns = new Set(); }
        connect(dest) { this.conns.add(dest); return dest; }
        disconnect() { this.conns.clear(); }
      }
      class FakeAudioBufferSourceNode extends FakeAudioNode {
        constructor() { super(); this.buffer = null; }
        start() {}
        stop() {}
      }
      globalThis.AudioNode = FakeAudioNode;
      globalThis.AudioBufferSourceNode = FakeAudioBufferSourceNode;
      const makeParam = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
      const createdAll = [];
      let failOnCreateBuffer = false;
      globalThis.OfflineAudioContext = class FakeOfflineAudioContext {
        constructor(_ch, len, rate) { this.length = len; this.sampleRate = rate; this.destination = new FakeAudioNode(); }
        _reg(n) { createdAll.push(n); return n; }
        createGain() { return this._reg(Object.assign(new FakeAudioNode(), { gain: makeParam() })); }
        createDynamicsCompressor() { return this._reg(Object.assign(new FakeAudioNode(), { threshold: makeParam(), knee: makeParam(), ratio: makeParam(), attack: makeParam(), release: makeParam() })); }
        createDelay() { return this._reg(Object.assign(new FakeAudioNode(), { delayTime: makeParam() })); }
        createBiquadFilter() { return this._reg(Object.assign(new FakeAudioNode(), { type: 'lowpass', frequency: makeParam(), Q: makeParam() })); }
        createStereoPanner() { return this._reg(Object.assign(new FakeAudioNode(), { pan: makeParam() })); }
        createOscillator() { return this._reg(Object.assign(new FakeAudioNode(), { type: 'sine', frequency: makeParam(), detune: makeParam(), start() {}, stop() {} })); }
        createBufferSource() { return this._reg(new FakeAudioBufferSourceNode()); }
        createBuffer(ch, len, rate) {
          if (failOnCreateBuffer) throw new Error('injected createBuffer failure');
          const d = new Float32Array(len);
          return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: () => d };
        }
        async startRendering() {
          const d = new Float32Array(this.length);
          return { numberOfChannels: 2, length: this.length, sampleRate: this.sampleRate, getChannelData: () => d };
        }
      };

      // R4-L1: constructor failure inside `new DemoScore` (createBuffer throws) still disconnects ALL 6 connections!
      failOnCreateBuffer = true;
      await assert.rejects(
        () => offlineAudioMod.renderDemoScoreOffline({ durationMs: 500, bpm: 120, sampleRate: 48_000 }),
        /injected createBuffer failure/,
      );
      const remainingConns = createdAll.reduce((acc, n) => acc + n.conns.size, 0);
      assert.equal(remainingConns, 0, `R4-L1: expected 0 leaked connections after DemoScore constructor failure, got ${remainingConns}`);

      // R4-M2: startMs=4062 @ 120 BPM passes fractional demoStep=32.496 to OfflineAudioAnalyzer (not floored 32!)
      failOnCreateBuffer = false;
      host.renderOfflineFrame = (_nowMs, audio) => {
        if (audio?.demo) recordedDemoSteps.push(audio.demo.step);
        return true;
      };
      await offlineExportMod.qualifyOfflineFrameSequence({
        ...baseExportHost,
        getAudioSourceSpec: () => ({ kind: 'demo', bpm: 120, volume: 0.72, trackName: 'Demo' }),
      }, {
        startMs: 4062,
        durationMs: 500,
        fpsPreset: '60',
        width: 64,
        height: 36,
        includeAudio: true,
        onPreEncodeFrame: () => {},
      });
      // At 4062 ms @ 120 BPM, step = 4.062 * 8 = 32.496 -> bar/sixteenth reflects step 32.496 (vs 32.0 at 4000 ms)
      const firstAt4062 = recordedDemoSteps[0];
      recordedDemoSteps.length = 0;
      await offlineExportMod.qualifyOfflineFrameSequence({
        ...baseExportHost,
        getAudioSourceSpec: () => ({ kind: 'demo', bpm: 120, volume: 0.72, trackName: 'Demo' }),
      }, {
        startMs: 4000,
        durationMs: 500,
        fpsPreset: '60',
        width: 64,
        height: 36,
        includeAudio: true,
        onPreEncodeFrame: () => {},
      });
      assert.ok(Math.abs(firstAt4062 - 32.496) < 0.01, `R4-M2: expected fractional step ~32.496 at 4062 ms, got ${firstAt4062}`);
      assert.ok(Math.abs(recordedDemoSteps[0] - 32.0) < 0.01, `R4-M2: expected step ~32.0 at 4000 ms, got ${recordedDemoSteps[0]}`);
    } finally {
      globalThis.OfflineAudioContext = origOfflineAudioCtx;
      globalThis.AudioNode = origAudioNode;
      globalThis.AudioBufferSourceNode = origAudioBufSrc;
    }
  });

  it('R5-M2/M3/M5/M9: fractional DemoScore pre-roll preserves ringing voices, post-music fireworks keep booms, silent opening + later cue renders audio, and 1.25x LTC tracks elapsed without drift', async () => {
    const offlineExportMod = await server.ssrLoadModule('/src/capture/offlineExport.ts');
    const offlineAudioMod = await server.ssrLoadModule('/src/capture/offlineAudio.ts');
    const lagoonShowMod = await server.ssrLoadModule('/src/spectacle/shows/lagoonNocturne/lagoonShow.ts');
    const runtimeMod = await server.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
    const previewMod = await server.ssrLoadModule('/src/engine/previewFlash.ts');
    const THREE = await server.ssrLoadModule('three');

    // 1. R5-M3: renderDemoScoreOffline at startStep=32.496 (4.062 s @ 120 BPM) schedules voices at step 32 (4.000 s) in pre-roll!
    const origOfflineAudioCtx = globalThis.OfflineAudioContext;
    const origAudioNode = globalThis.AudioNode;
    const origAudioBufSrc = globalThis.AudioBufferSourceNode;
    let voicesStartedDuringCut = 0;
    try {
      class FakeAudioNode {
        connect(dest) { return dest; }
        disconnect() {}
      }
      class FakeAudioBufferSourceNode extends FakeAudioNode {
        constructor() { super(); this.buffer = null; }
        start(when) { if (when >= 3.9 && when <= 4.1) voicesStartedDuringCut++; }
        stop() {}
      }
      globalThis.AudioNode = FakeAudioNode;
      globalThis.AudioBufferSourceNode = FakeAudioBufferSourceNode;
      const makeParam = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
      globalThis.OfflineAudioContext = class FakeOfflineAudioContext {
        constructor(_ch, len, rate) { this.length = len; this.sampleRate = rate; this.destination = new FakeAudioNode(); }
        createGain() { return Object.assign(new FakeAudioNode(), { gain: makeParam() }); }
        createDynamicsCompressor() { return Object.assign(new FakeAudioNode(), { threshold: makeParam(), knee: makeParam(), ratio: makeParam(), attack: makeParam(), release: makeParam() }); }
        createDelay() { return Object.assign(new FakeAudioNode(), { delayTime: makeParam() }); }
        createBiquadFilter() { return Object.assign(new FakeAudioNode(), { type: 'lowpass', frequency: makeParam(), Q: makeParam() }); }
        createStereoPanner() { return Object.assign(new FakeAudioNode(), { pan: makeParam() }); }
        createOscillator() {
          return Object.assign(new FakeAudioNode(), {
            type: 'sine', frequency: makeParam(), detune: makeParam(),
            start(when) { if (when >= 3.9 && when <= 4.1) voicesStartedDuringCut++; },
            stop() {},
          });
        }
        createBufferSource() { return new FakeAudioBufferSourceNode(); }
        createBuffer(ch, len, rate) {
          const d = new Float32Array(len);
          return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: () => d };
        }
        async startRendering() {
          const d = new Float32Array(this.length);
          return { numberOfChannels: 2, length: this.length, sampleRate: this.sampleRate, getChannelData: () => d };
        }
      };
      const cutPcm = await offlineAudioMod.renderDemoScoreOffline({
        durationMs: 500,
        bpm: 120,
        startStep: 32.496,
        sampleRate: 48_000,
      });
      assert.equal(cutPcm.length, 24_000, 'R5-M3: sliced output length matches exact 500 ms');
      assert.ok(voicesStartedDuringCut > 0, `R5-M3: step 32 ringing voice at 4.000 s must be scheduled in pre-roll (got ${voicesStartedDuringCut})`);
    } finally {
      globalThis.OfflineAudioContext = origOfflineAudioCtx;
      globalThis.AudioNode = origAudioNode;
      globalThis.AudioBufferSourceNode = origAudioBufSrc;
    }

    // Shared minimal stillHost for offline export pump tests
    const glStub = { RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, MAX_TEXTURE_SIZE: 0x0d33, MAX_RENDERBUFFER_SIZE: 0x84e8, readPixels() {}, getParameter: () => 8192 };
    const stillHost = {
      renderer: { domElement: { width: 64, height: 36 }, capabilities: { maxTextureSize: 8192 }, getContext: () => glStub, getPixelRatio: () => 1, setPixelRatio() {}, setSize() {} },
      camera: { aspect: 16 / 9, updateProjectionMatrix() {} },
      post: null,
      container: { clientWidth: 64, clientHeight: 36 },
      isContextLost: () => false,
      getRenderSettings: () => ({ aa: 'none', bloom: 'off', qualityPreset: 'balanced', depthFx: false, contactAo: false, heroShadows: false }),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0,
      getLinkedHighlight: () => null,
      setViewportHeight() {},
      restoreViewport() {},
    };

    // 2. R5-M5: 1-second PCM soundtrack exported in Lagoon 284-287 s range STILL mixes all 28 firework booms!
    const lagoon = lagoonShowMod.buildLagoonNocturneShow();
    const sr = 48_000;
    const oneSec = new Float32Array(sr);
    const shortPcm = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [oneSec, new Float32Array(sr)], mono: oneSec, byteLength: sr * 8 };
    const specRuntime = runtimeMod.createSpectacleRuntime({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
      previewFlashState: previewMod.createPreviewFlashState(),
      renderTier: 'high',
      timeline: lagoon.timeline,
      cues: lagoon.cues,
    });
    await specRuntime.prepare(lagoon.spectacle);
    const fx1 = makeMockHost();
    fx1.host.spectacle = specRuntime;
    fx1.host.renderOfflineFrame = () => true;
    const postMusicRes = await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fx1.host,
      getStillHost: () => stillHost,
      getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: shortPcm, trackName: 'ShortFile', bpm: 120 }),
    }, {
      startMs: 284_000,
      durationMs: 3_000,
      fpsPreset: '30',
      width: 64,
      height: 36,
      includeAudio: true,
      onPreEncodeFrame: () => {},
    });
    assert.ok((postMusicRes.boomMixReport?.mixed ?? 0) >= 28, `R5-M5: expected >= 28 booms mixed after 1 s soundtrack ended, got ${postMusicRes.boomMixReport?.mixed}`);
    specRuntime.dispose();

    // 3. R5-M2: Explicit silent opening followed by a playing PCM cue at 250 ms produces non-silent stitched audio!
    const loudHalfSec = new Float32Array(sr);
    for (let i = 0; i < sr; i++) loudHalfSec[i] = 0.8 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const loudPcm = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [loudHalfSec, loudHalfSec], mono: loudHalfSec, byteLength: sr * 8 };
    const fx2 = makeMockHost();
    const stitchedEnergies = [];
    fx2.host.renderOfflineFrame = (_ms, audio) => { stitchedEnergies.push(audio?.energy ?? 0); return true; };
    const stitchedRes = await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fx2.host,
      getStillHost: () => stillHost,
      getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({
        cameraShots: [],
        cues: [],
        timeline: {
          durationMs: 1000,
          events: [
            { atMs: 0, music: { kind: 'none', name: '', playing: false } },
            { atMs: 250, music: { kind: 'file', name: 'late.wav', playing: true } },
          ],
        },
      }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 250
        ? { kind: 'pcm', track: loudPcm, trackName: 'late.wav', bpm: 120, volume: 1, audioOffsetMs: 0, rangeOffsetApplied: true }
        : { kind: 'none' }),
    }, {
      startMs: 0,
      durationMs: 500,
      fpsPreset: '60',
      width: 64,
      height: 36,
      includeAudio: true,
      onPreEncodeFrame: () => {},
    });
    assert.equal(stitchedRes.audioKind, 'pcm');
    assert.equal(stitchedEnergies[0], 0, 'R5-M2: silent opening frames stay silent');
    assert.ok(Math.max(...stitchedEnergies.slice(16)) > 0.2, `R5-M2: later music cue at 250 ms produces audible energy (peak ${Math.max(...stitchedEnergies.slice(16))})`);

    // 4. R5-M9: 1.25x variable-rate program-audio LTC advances StageEngine elapsed by exact mapped show delta (0 ms drift)!
    const { pcm: fastLtc } = generateLtcPcm({
      sampleRate: sr,
      fps: 30,
      startTc: { hours: 0, minutes: 0, seconds: 10, frames: 0 },
      frameCount: 90,
      speed: 1.25,
    });
    const mediaSamples = fastLtc.length;
    const ltcPcm = {
      sampleRate: sr,
      numberOfChannels: 2,
      length: mediaSamples,
      durationMs: (mediaSamples / sr) * 1000,
      channels: [new Float32Array(mediaSamples), fastLtc],
      mono: new Float32Array(mediaSamples),
      byteLength: mediaSamples * 8,
    };
    const fx3 = makeMockHost();
    const showTimesSeen = [];
    const elapsedSeen = [];
    fx3.host.renderOfflineFrame = (_ms, _audio, dtSec) => {
      fx3.host.elapsed += Math.min(0.08, dtSec);
      elapsedSeen.push(fx3.host.elapsed);
      return true;
    };
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fx3.host,
      getStillHost: () => stillHost,
      getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: ltcPcm, trackName: 'FastLtc', bpm: 120 }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
      applyShowStateAtMs: (showMs) => { showTimesSeen.push(showMs); },
    }, {
      startMs: 0,
      durationMs: 1000,
      fpsPreset: '30',
      width: 64,
      height: 36,
      includeAudio: true,
      onPreEncodeFrame: () => {},
    });
    const showSpanMs = showTimesSeen[showTimesSeen.length - 1] - showTimesSeen[0];
    const elapsedSpanMs = (elapsedSeen[elapsedSeen.length - 1] - elapsedSeen[0]) * 1000;
    assert.ok(showSpanMs > 1150, `expected 1.25x LTC show span ~1208 ms, got ${showSpanMs.toFixed(2)} ms`);
    assert.ok(
      Math.abs(elapsedSpanMs - showSpanMs) < 1.0,
      `R5-M9: StageEngine elapsed span (${elapsedSpanMs.toFixed(2)} ms) must track 1.25x LTC show span (${showSpanMs.toFixed(2)} ms)`,
    );
    // R6-M6: Frame 0 must NOT start one media tick ahead — elapsed[0] === showTimesSeen[0] / 1000!
    assert.ok(
      Math.abs(elapsedSeen[0] * 1000 - showTimesSeen[0]) < 0.01,
      `R6-M6: Frame 0 elapsed (${(elapsedSeen[0] * 1000).toFixed(3)} ms) must equal opening show time (${showTimesSeen[0].toFixed(3)} ms)`,
    );
  });

  it('R6-H1/H2 & R6-M1..M7: 1.25x LTC flash clock stays <=3 Hz on output time, later-cue LTC strips ch1, gain/range/segments/PCM-cap/LTC-range/noise-phase are exact', async () => {
    const offlineExportMod = await server.ssrLoadModule('/src/capture/offlineExport.ts');
    const offlineAudioMod = await server.ssrLoadModule('/src/capture/offlineAudio.ts');
    const roomGovMod = await server.ssrLoadModule('/src/spectacle/core/roomFlashGovernor.ts');
    const renderProbeMod = await server.ssrLoadModule('/src/engine/renderProbe.ts');
    const THREE = await server.ssrLoadModule('three');
    const sr = 48_000;
    const glStub = { RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, MAX_TEXTURE_SIZE: 0x0d33, MAX_RENDERBUFFER_SIZE: 0x84e8, readPixels() {}, getParameter: () => 8192 };
    const stillHost = {
      renderer: { domElement: { width: 64, height: 36 }, capabilities: { maxTextureSize: 8192 }, getContext: () => glStub, getPixelRatio: () => 1, setPixelRatio() {}, setSize() {} },
      camera: { aspect: 16 / 9, updateProjectionMatrix() {} },
      post: null,
      container: { clientWidth: 64, clientHeight: 36 },
      isContextLost: () => false,
      getRenderSettings: () => ({ aa: 'none', bloom: 'off', qualityPreset: 'balanced', depthFx: false, contactAo: false, heroShadows: false }),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0,
      getLinkedHighlight: () => null,
      setViewportHeight() {},
      restoreViewport() {},
    };

    // 1. R6-H1: 1.25x LTC export runs FL5 flash protection strictly on OUTPUT video time (<= 3 Hz even on 6 Hz strobe stress)!
    const { pcm: fastLtc } = generateLtcPcm({
      sampleRate: sr, fps: 30, startTc: { hours: 0, minutes: 0, seconds: 10, frames: 0 }, frameCount: 120, speed: 1.25,
    });
    const ltcPcm = {
      sampleRate: sr, numberOfChannels: 2, length: fastLtc.length, durationMs: (fastLtc.length / sr) * 1000,
      channels: [new Float32Array(fastLtc.length), fastLtc], mono: new Float32Array(fastLtc.length), byteLength: fastLtc.length * 8,
    };
    const fxH1 = makeMockHost();
    const roomGov = new roomGovMod.RoomFlashGovernor();
    const whiteCol = new THREE.Color(1, 1, 1);
    const outScratch = previewFlash.createPreviewFlashOutput();
    const flashSamples = [];
    fxH1.host.renderOfflineFrame = (nowMs, _audio, dtSec) => {
      const audioDt = Math.min(0.5, Math.max(0, dtSec));
      previewFlash.evaluatePreviewFlash(fxH1.host.previewFlashState, {
        dtSec: audioDt, tSec: nowMs / 1000, limited: true, blackout: false,
        master: 1, blinder: 0, ledBright: 0, beatPulse: 0, beamIntensity: 0, washIntensity: 0,
        primaryColor: whiteCol, accentColor: whiteCol,
      }, outScratch);
      // 6 Hz alternating bright/dark stress signal on show time
      const high = Math.floor(nowMs / 83.333) % 2 === 1 ? 1 : 0;
      const ch = roomGovMod.createRoomFlashChannels();
      ch.flames.r = high; ch.flames.g = high; ch.flames.b = high;
      const res = roomGov.step(fxH1.host.previewFlashState, ch, false, true);
      const y = 0.2126 * res.r + 0.7152 * res.g + 0.0722 * res.b;
      const m = { y, r: res.r, g: res.g, b: res.b, redRatio: 0, redMetric: 0 };
      flashSamples.push({ timeMs: nowMs, grid: { cols: 1, rows: 1, whole: m, cells: [m] } });
      return true;
    };
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxH1.host,
      getStillHost: () => stillHost,
      getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: ltcPcm, trackName: 'FastLtc', bpm: 120 }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
    }, { startMs: 0, durationMs: 2000, fpsPreset: '60', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    const rate = renderProbeMod.analyzeRollingFlashRate(flashSamples);
    assert.ok(rate.maxGeneralFlashesPerSec <= 3 && rate.maxWholeFrameFlashesPerSec <= 3,
      `R6-H1: 1.25x LTC export must stay <= 3 Hz on output time (got general=${rate.maxGeneralFlashesPerSec}, whole=${rate.maxWholeFrameFlashesPerSec})`);

    // 2. R6-H2: Silent opening + later stereo file carrying LTC on channel 1 installs LTC map AND strips ALL LTC samples from program audio!
    const fxH2 = makeMockHost();
    let capturedPcm = null;
    const h2ShowTimes = [];
    fxH2.host.spectacle = {
      snapshotSession() { return {}; },
      restoreSession() {},
      beginOfflineSession() {},
      endOfflineSession() {},
      setTimeMapHook() {},
      prewarmGovernor() {},
      async prepareAudio(track) { capturedPcm = track; },
    };
    fxH2.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxH2.host,
      getStillHost: () => stillHost,
      getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({
        cameraShots: [], cues: [],
        timeline: { durationMs: 1000, events: [{ atMs: 0, music: { kind: 'none', name: '', playing: false } }, { atMs: 500, music: { kind: 'file', name: 'ltc.wav', playing: true } }] },
      }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 500
        ? { kind: 'pcm', track: ltcPcm, trackName: 'ltc.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
        : { kind: 'none' }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
      applyShowStateAtMs: (showMs) => h2ShowTimes.push(showMs),
    }, { startMs: 0, durationMs: 1000, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.ok(capturedPcm, 'R6-H2: prepared PCM captured');
    let maxLeak = 0;
    for (let i = 0; i < capturedPcm.length; i++) {
      maxLeak = Math.max(maxLeak, Math.abs(capturedPcm.channels[0][i]), Math.abs(capturedPcm.channels[1][i]));
    }
    assert.equal(maxLeak, 0, `R6-H2: LTC channel 1 must be completely stripped from program audio (maxLeak=${maxLeak})`);
    assert.ok(h2ShowTimes[h2ShowTimes.length - 1] > 10_000, `R6-H2: later LTC cue must install time map (last showMs=${h2ShowTimes[h2ShowTimes.length - 1]})`);

    // 3. R6-M1 & R6-M2: Single-file gain === 0.25 matches stitched gain === 0.25; range cut at 2 s with volume automation reads 2.1 s (NOT 0.1 s)!
    const rampLen = sr * 4;
    const ramp = new Float32Array(rampLen);
    for (let i = 0; i < rampLen; i++) ramp[i] = i / rampLen; // unique value per sample!
    const rampPcm = { sampleRate: sr, numberOfChannels: 2, length: rampLen, durationMs: 4000, channels: [ramp, ramp], mono: ramp, byteLength: rampLen * 8 };
    const fxM1 = makeMockHost();
    let pcmM1 = null;
    fxM1.host.spectacle = { snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {}, setTimeMapHook() {}, prewarmGovernor() {}, async prepareAudio(t) { pcmM1 = t; } };
    fxM1.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxM1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: rampPcm, trackName: 'Ramp', bpm: 120, volume: 0.25 }),
    }, { startMs: 0, durationMs: 500, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.ok(Math.abs(pcmM1.channels[0][sr] - ramp[sr] * 0.25) < 1e-6, `R6-M1: single-source gain 0.25 must scale PCM (got ${pcmM1.channels[0][sr]} vs ${ramp[sr] * 0.25})`);

    const fxM2 = makeMockHost();
    let pcmM2 = null;
    fxM2.host.spectacle = { snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {}, setTimeMapHook() {}, prewarmGovernor() {}, async prepareAudio(t) { pcmM2 = t; } };
    fxM2.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxM2.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 4000, events: [{ atMs: 2500, volume: 0.5 }] } }),
      getAudioSourceSpec: (atMs = 0) => ({ kind: 'pcm', track: rampPcm, trackName: 'Ramp', bpm: 120, volume: atMs >= 2500 ? 0.5 : 1 }),
    }, { startMs: 2000, durationMs: 1000, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    const sampleAt100ms = pcmM2.channels[0][Math.round(0.1 * sr)];
    const expectedAt2100ms = ramp[Math.round(2.1 * sr)];
    assert.ok(Math.abs(sampleAt100ms - expectedAt2100ms) < 1e-6, `R6-M2: 2 s cut + volume automation must read 2.1 s (${expectedAt2100ms}), got ${sampleAt100ms}`);

    // 4. R6-M3: Multi-cue stitched export updates frame audio metrics (active DemoScore step 40 at 285 s, NOT finished step 1024)!
    const origOfflineAudioCtx = globalThis.OfflineAudioContext;
    const origAudioNode = globalThis.AudioNode;
    const origAudioBufSrc = globalThis.AudioBufferSourceNode;
    const recordedNoiseOffsets = [];
    try {
      class FakeAudioNode { connect(d) { return d; } disconnect() {} }
      class FakeBufSrc extends FakeAudioNode {
        constructor() { super(); this.buffer = null; }
        start(when, offset) { if (offset !== undefined) recordedNoiseOffsets.push({ when, offset }); }
        stop() {}
      }
      globalThis.AudioNode = FakeAudioNode;
      globalThis.AudioBufferSourceNode = FakeBufSrc;
      const makeParam = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
      globalThis.OfflineAudioContext = class FakeOAC {
        constructor(_c, len, rate) { this.length = len; this.sampleRate = rate; this.destination = new FakeAudioNode(); }
        createGain() { return Object.assign(new FakeAudioNode(), { gain: makeParam() }); }
        createDynamicsCompressor() { return Object.assign(new FakeAudioNode(), { threshold: makeParam(), knee: makeParam(), ratio: makeParam(), attack: makeParam(), release: makeParam() }); }
        createDelay() { return Object.assign(new FakeAudioNode(), { delayTime: makeParam() }); }
        createBiquadFilter() { return Object.assign(new FakeAudioNode(), { type: 'lowpass', frequency: makeParam(), Q: makeParam() }); }
        createStereoPanner() { return Object.assign(new FakeAudioNode(), { pan: makeParam() }); }
        createOscillator() { return Object.assign(new FakeAudioNode(), { type: 'sine', frequency: makeParam(), detune: makeParam(), start() {}, stop() {} }); }
        createBufferSource() { return new FakeBufSrc(); }
        createBuffer(ch, len, rate) { const d = new Float32Array(len); return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: () => d }; }
        async startRendering() { const d = new Float32Array(this.length); return { numberOfChannels: 2, length: this.length, sampleRate: this.sampleRate, getChannelData: () => d }; }
      };

      // R6-M7: Noise-buffer offset for score time 20.25 s (step 162 @ 120 BPM) must be IDENTICAL in full render vs fractional cut!
      recordedNoiseOffsets.length = 0;
      await offlineAudioMod.renderDemoScoreOffline({ durationMs: 21_000, bpm: 120, startStep: 0, sampleRate: sr });
      const fullAt2025 = recordedNoiseOffsets.find((x) => Math.abs(x.when - 20.25) < 1e-3);
      recordedNoiseOffsets.length = 0;
      await offlineAudioMod.renderDemoScoreOffline({ durationMs: 2_000, bpm: 120, startStep: 162.4, sampleRate: sr });
      const cutAt2025 = recordedNoiseOffsets.find((x) => Math.abs(x.when - (162 - 130) * 0.125) < 1e-3);
      assert.ok(fullAt2025 && cutAt2025, 'R6-M7: expected percussion noise event at score time 20.25 s in both renders');
      assert.ok(Math.abs(fullAt2025.offset - cutAt2025.offset) < 1e-6,
        `R6-M7: noise offset at 20.25 s must match between full (${fullAt2025.offset}) and cut (${cutAt2025.offset})`);

      // R6-M3: DemoScore restart at 1000 ms resets frameAudio.demo step instead of sticking on opening cue!
      const fxM3 = makeMockHost();
      let audioAt1500 = null;
      fxM3.host.renderOfflineFrame = (ms, audio) => { if (Math.abs(ms - 1500) < 20) audioAt1500 = audio; return true; };
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxM3.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 2000, events: [{ atMs: 1000, music: { kind: 'demo', name: 'Restart', playing: true, demoStep: 0 } }] } }),
        getAudioSourceSpec: (atMs = 0) => (atMs >= 1000
          ? { kind: 'demo', bpm: 120, trackName: 'Restart', startStep: 0, volume: 0.72, rangeOffsetApplied: true }
          : { kind: 'demo', bpm: 120, trackName: 'Open', startStep: 1020, volume: 0.72, rangeOffsetApplied: true }),
      }, { startMs: 0, durationMs: 2000, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.ok(audioAt1500?.playing === true && audioAt1500?.demo && audioAt1500.demo.step < 10,
        `R6-M3: frame audio at 1500 ms must reflect restarted DemoScore cue (got playing=${audioAt1500?.playing}, step=${audioAt1500?.demo?.step})`);
    } finally {
      globalThis.OfflineAudioContext = origOfflineAudioCtx;
      globalThis.AudioNode = origAudioNode;
      globalThis.AudioBufferSourceNode = origAudioBufSrc;
    }

    // 5. R6-M4: 10-minute stereo timeline stitch (329.6 MiB incl. mono > 256 MiB) must throw explicitly instead of silently dropping audio!
    const fxM4 = makeMockHost();
    await assert.rejects(
      () => offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxM4.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 600_000, events: [{ atMs: 5000, music: { kind: 'file', name: 'late.wav', playing: true } }] } }),
        getAudioSourceSpec: (atMs = 0) => (atMs >= 5000 ? { kind: 'pcm', track: rampPcm, trackName: 'late.wav', bpm: 120, rangeOffsetApplied: true } : { kind: 'none' }),
      }, { startMs: 0, durationMs: 600_000, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} }),
      /exceeds the 256 MiB memory ceiling/i,
      'R6-M4: stitched export exceeding 256 MiB incl. mono must fail honestly instead of returning silent PCM',
    );

    // 6. R6-M5: Range cut at startMs=1000 with rangeOffsetApplied=true LTC must NOT double-apply startMs!
    const fxFull = makeMockHost();
    const fullTimes = [];
    fxFull.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxFull.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: ltcPcm, trackName: 'FastLtc', bpm: 120, audioOffsetMs: 0 }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
      applyShowStateAtMs: (showMs) => fullTimes.push(showMs),
    }, { startMs: 0, durationMs: 1500, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    const fullAt1s = fullTimes[30]; // frame 30 @ 30 fps === 1000 ms

    const fxCut = makeMockHost();
    const cutTimes = [];
    fxCut.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxCut.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: ltcPcm, trackName: 'FastLtc', bpm: 120, audioOffsetMs: 1000, rangeOffsetApplied: true }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
      applyShowStateAtMs: (showMs) => cutTimes.push(showMs),
    }, { startMs: 1000, durationMs: 500, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.ok(Math.abs(cutTimes[0] - fullAt1s) < 0.05,
      `R6-M5: LTC range cut at 1 s (${cutTimes[0].toFixed(2)} ms) must match full-show LTC at 1 s (${fullAt1s.toFixed(2)} ms) without double-shifting`);

    // 7. R7-M1: Unlocked silent PCM opener followed by valid LTC cue STILL locks in BOTH audio-on AND video-only modes,
    //    AND two cues with different LTC origins follow each cue's own map!
    const { pcm: ltcA } = generateLtcPcm({ sampleRate: sr, fps: 30, startTc: { hours: 0, minutes: 0, seconds: 10, frames: 0 }, frameCount: 60 });
    const { pcm: ltcB } = generateLtcPcm({ sampleRate: sr, fps: 30, startTc: { hours: 0, minutes: 5, seconds: 0, frames: 0 }, frameCount: 60 });
    const unlockedPcm = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [new Float32Array(sr), new Float32Array(sr)], mono: new Float32Array(sr), byteLength: sr * 8 };
    const ltcAPcm = { sampleRate: sr, numberOfChannels: 2, length: ltcA.length, durationMs: (ltcA.length / sr) * 1000, channels: [new Float32Array(ltcA.length), ltcA], mono: new Float32Array(ltcA.length), byteLength: ltcA.length * 8 };
    const ltcBPcm = { sampleRate: sr, numberOfChannels: 2, length: ltcB.length, durationMs: (ltcB.length / sr) * 1000, channels: [new Float32Array(ltcB.length), ltcB], mono: new Float32Array(ltcB.length), byteLength: ltcB.length * 8 };
    for (const includeAudio of [true, false]) {
      const fx = makeMockHost();
      const seen = [];
      fx.host.renderOfflineFrame = () => true;
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fx.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 2000, events: [{ atMs: 0, music: { kind: 'file', name: 'sil.wav', playing: true } }, { atMs: 500, music: { kind: 'file', name: 'ltcA.wav', playing: true } }, { atMs: 1200, music: { kind: 'file', name: 'ltcB.wav', playing: true } }] } }),
        getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
          ? { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
          : atMs >= 500
            ? { kind: 'pcm', track: ltcAPcm, trackName: 'ltcA.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
            : { kind: 'pcm', track: unlockedPcm, trackName: 'sil.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
        applyShowStateAtMs: (ms) => seen.push(ms),
      }, { startMs: 0, durationMs: 1800, fpsPreset: '30', width: 64, height: 36, includeAudio, onPreEncodeFrame: () => {} });
      assert.ok(seen[0] < 50, `R8-M1 (includeAudio=${includeAudio}): silent opener frame 0 must stay on media clock (~0 ms, got ${seen[0]})`);
      assert.ok(seen[12] >= 350 && seen[12] < 500, `R8-M1 (includeAudio=${includeAudio}): silent opener frame 12 (~400 ms) must stay on media clock (got ${seen[12]})`);
      assert.ok(seen[25] >= 10_000 && seen[25] < 15_000, `R7-M1 (includeAudio=${includeAudio}): cue A must lock around 10 s (got ${seen[25]})`);
      assert.ok(seen[seen.length - 1] >= 300_000, `R7-M1 (includeAudio=${includeAudio}): cue B must switch to 5 min origin (got ${seen[seen.length - 1]})`);
    }

    // 7b. R8-M2 & R8-M3: Backward LTC cut (300 s -> 10 s at 1200 ms) reseeds engine elapsed/lastPoolTime/ildaPlayTime
    //     to exact ~10 s show clock AND piecewise boom inversion plays 10.3 s boom while skipping unplayed 60 s boom across forward 10 s -> 300 s jump!
    const boomMixMod = await server.ssrLoadModule('/src/spectacle/audio/boomMix.ts');
    const runtimeMod = await server.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
    const fxBack = makeMockHost();
    let capturedBackHook = null;
    const backElapsed = [];
    const backShow = [];
    fxBack.host.spectacle = {
      snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
      setTimeMapHook(fn) { if (fn) capturedBackHook = fn; }, prewarmGovernor() {},
    };
    fxBack.host.renderOfflineFrame = (_ms, _audio, dtSec) => {
      const dt = Math.min(0.08, Math.max(0, dtSec ?? 0));
      fxBack.host.elapsed += dt;
      backElapsed.push(fxBack.host.elapsed);
      return true;
    };
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxBack.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 2400, events: [{ atMs: 0, music: { kind: 'file', name: 'ltcB.wav', playing: true } }, { atMs: 1200, music: { kind: 'file', name: 'ltcA.wav', playing: true } }] } }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
        ? { kind: 'pcm', track: ltcAPcm, trackName: 'ltcA.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
        : { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
      applyShowStateAtMs: (ms) => backShow.push(ms),
    }, { startMs: 0, durationMs: 2400, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    const cutIdx = backShow.findIndex((ms, idx) => idx > 10 && ms < 20_000);
    assert.ok(cutIdx > 20, `R8-M2: expected backward LTC cut into ~10 s cue (cutIdx=${cutIdx})`);
    assert.ok(Math.abs(backElapsed[cutIdx] * 1000 - backShow[cutIdx]) < 5,
      `R8-M2: backward LTC cut must reseed engine elapsed (${(backElapsed[cutIdx] * 1000).toFixed(2)} ms) to showMs (${backShow[cutIdx].toFixed(2)} ms)`);
    assert.ok(Math.abs(backElapsed[cutIdx + 3] * 1000 - backShow[cutIdx + 3]) < 5,
      `R8-M2: post-cut frames must continue advancing in lockstep (${(backElapsed[cutIdx + 3] * 1000).toFixed(2)} vs ${backShow[cutIdx + 3].toFixed(2)})`);
    assert.ok(capturedBackHook, 'R8-M3: expected composite LTC hook');
    const rtBoom = runtimeMod.createSpectacleRuntime({
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
      previewFlashState: fxBack.host.previewFlashState, renderTier: 'high',
    });
    await rtBoom.prepare({ version: 1, seed: 1, acoustics: { enabled: true, speedOfSoundMps: 343 } });
    rtBoom.setTimeMapHook(capturedBackHook);
    const backHitMs = rtBoom.showToMediaMs(10_300, 2400);
    assert.ok(Number.isFinite(backHitMs) && backHitMs >= 1350 && backHitMs <= 1650,
      `R8-M3: backward LTC cut 300 s -> 10 s must map played 10.3 s boom to ~1500 ms (got ${backHitMs})`);
    assert.ok(Number.isNaN(rtBoom.showToMediaMs(60_000, 2400)),
      `R8-M3: unplayed 60 s boom across backward 300 s -> 10 s cut must return NaN`);
    // Also verify forward 10 s -> 300 s jump never bunches unplayed 60 s boom at 1200 ms!
    let capturedFwdHook = null;
    const fxFwd = makeMockHost();
    fxFwd.host.spectacle = {
      snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
      setTimeMapHook(fn) { if (fn) capturedFwdHook = fn; }, prewarmGovernor() {},
    };
    fxFwd.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxFwd.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 2400, events: [{ atMs: 0, music: { kind: 'file', name: 'ltcA.wav', playing: true } }, { atMs: 1200, music: { kind: 'file', name: 'ltcB.wav', playing: true } }] } }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
        ? { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
        : { kind: 'pcm', track: ltcAPcm, trackName: 'ltcA.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
    }, { startMs: 0, durationMs: 2400, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    rtBoom.setTimeMapHook(capturedFwdHook);
    assert.ok(Number.isNaN(rtBoom.showToMediaMs(60_000, 2400)),
      'R8-M3: forward 10 s -> 300 s jump must NEVER bunch unplayed 60 s boom onto the 1200 ms cut');
    const fwdMixTrack = offlineAudioMod.createOfflinePcmTrackFromChannels([new Float32Array(sr * 3), new Float32Array(sr * 3)], sr);
    const fwdMixRep = boomMixMod.mixBoomsIntoPcm(
      fwdMixTrack,
      [{ key: 'unplayed', eventId: 'e1', burstShowMs: 59_500, soundShowMs: 60_000, delayMs: 500, distanceM: 170, gain: 0.5, grain: 0 }],
      { showToPcmMsAll: (s) => rtBoom.showToMediaMsAll(s, 2400) },
    );
    assert.equal(fwdMixRep.mixed, 0, 'R8-M3: unplayed 60 s boom must not mix across 10 s -> 300 s jump');
    assert.equal(fwdMixRep.droppedOutOfRange, 1);
    rtBoom.dispose();

    // 7c. R8-M4: Volume automation (3 volume changes -> 4 segments) on ONE unchanged LTC track scans LTC ONCE and coalesces to 1 segment!
    for (const includeAudio of [true, false]) {
      let ch1DecodeCalls = 0;
      const proxyCh1 = new Proxy(ltcA, {
        get(target, prop) {
          if (prop === 'subarray') {
            return (start, end) => {
              if (start === 0) ch1DecodeCalls++;
              return target.subarray(start, end);
            };
          }
          const val = Reflect.get(target, prop, target);
          return typeof val === 'function' ? val.bind(target) : val;
        },
      });
      const volLtcPcm = { sampleRate: sr, numberOfChannels: 2, length: ltcA.length, durationMs: (ltcA.length / sr) * 1000, channels: [new Float32Array(ltcA.length), proxyCh1], mono: new Float32Array(ltcA.length), byteLength: ltcA.length * 12 };
      const fxVolLtc = makeMockHost();
      let volHook = null;
      fxVolLtc.host.spectacle = {
        snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
        setTimeMapHook(fn) { if (fn) volHook = fn; }, prewarmGovernor() {},
      };
      fxVolLtc.host.renderOfflineFrame = () => true;
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxVolLtc.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 1800, events: [{ atMs: 400, volume: 0.8 }, { atMs: 900, volume: 0.5 }, { atMs: 1300, volume: 0.9 }] } }),
        getAudioSourceSpec: (atMs = 0) => ({ kind: 'pcm', track: volLtcPcm, trackName: 'VolLtc', bpm: 120, volume: atMs >= 1300 ? 0.9 : atMs >= 900 ? 0.5 : atMs >= 400 ? 0.8 : 1 }),
        getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
      }, { startMs: 0, durationMs: 1800, fpsPreset: '30', width: 64, height: 36, includeAudio, onPreEncodeFrame: () => {} });
      assert.equal(volHook?.segments?.length, 1, `R8-M4 (includeAudio=${includeAudio}): volume changes on one LTC track must coalesce to 1 segment (got ${volHook?.segments?.length})`);
      assert.equal(ch1DecodeCalls, 1, `R8-M4 (includeAudio=${includeAudio}): unchanged LTC track must decode exactly once, not 4x (decodes=${ch1DecodeCalls})`);
    }

    // 8. R7-M2: Unity-gain single-PCM export NEVER mutates caller-owned Float32Arrays when acoustic boom mixer writes!
    const callerL = new Float32Array(sr);
    const callerR = new Float32Array(sr);
    callerL.fill(0.125); callerR.fill(0.125);
    const callerPcm = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [callerL, callerR], mono: new Float32Array(sr).fill(0.125), byteLength: sr * 8 };
    const fxM2Own = makeMockHost();
    fxM2Own.host.spectacle = {
      snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
      setTimeMapHook() {}, prewarmGovernor() {},
      async prepareAudio(track) { track.channels[0][0] = 0.999; track.channels[1][0] = 0.999; },
    };
    fxM2Own.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxM2Own.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: callerPcm, trackName: 'CallerOwned', bpm: 120, volume: 1 }),
    }, { startMs: 0, durationMs: 500, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.equal(callerL[0], 0.125, 'R7-M2: unity-gain export must clone PCM so acoustic mixer never mutates caller samples');

    // 9. R7-M3: File beat onset detection stays monotonic across mid-window volume boundary (no suppressed onset)!
    const beatLen = sr * 3;
    const beatSig = new Float32Array(beatLen);
    // Inject strong bass bursts at 1.9 s and 2.733 s (across a volume boundary at 2.0 s)
    for (const burstSec of [1.9, 2.733]) {
      const s0 = Math.round(burstSec * sr);
      for (let i = 0; i < 4096 && s0 + i < beatLen; i++) beatSig[s0 + i] = 0.9 * Math.sin((2 * Math.PI * 80 * i) / sr);
    }
    const beatPcm = { sampleRate: sr, numberOfChannels: 2, length: beatLen, durationMs: 3000, channels: [beatSig, beatSig], mono: beatSig, byteLength: beatLen * 8 };
    const fxBeat = makeMockHost();
    const beatsAfter2s = [];
    fxBeat.host.renderOfflineFrame = (ms, audio) => { if (ms >= 2600 && audio?.beat) beatsAfter2s.push(ms); return true; };
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxBeat.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 3000, events: [{ atMs: 2000, volume: 0.99 }] } }),
      getAudioSourceSpec: (atMs = 0) => ({ kind: 'pcm', track: beatPcm, trackName: 'Beats', bpm: 120, volume: atMs >= 2000 ? 0.99 : 1 }),
    }, { startMs: 0, durationMs: 3000, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.ok(beatsAfter2s.length > 0, 'R7-M3: beat onset at 2.733 s must fire cleanly across volume boundary at 2.0 s');

    // 10. R7-M4 / R8-M5 / R8-M6: Exact resident PCM accounting (incl. mono on 1-ch & 2-ch), and lazy spectacle readiness!
    assert.throws(
      () => offlineAudioMod.decodeAudioBufferToPcm({
        numberOfChannels: 2, length: 8, sampleRate: sr,
        getChannelData: () => new Float32Array(8),
      }, 64),
      /memory ceiling/i,
      'R8-M5: decodeAudioBufferToPcm must reject 96 B (2 ch + mono) under a 64 B cap',
    );
    assert.throws(
      () => offlineAudioMod.createOfflinePcmTrackFromChannels([new Float32Array(8), new Float32Array(8)], sr, 64),
      /memory ceiling/i,
      'R8-M5: createOfflinePcmTrackFromChannels must reject 96 B (2 ch + mono) under a 64 B cap',
    );
    assert.equal(
      offlineExportMod.totalPcmTrackBytes({
        numberOfChannels: 1, length: 8, channels: [new Float32Array(8)], mono: new Float32Array(8),
      }),
      64,
      'R8-M5: totalPcmTrackBytes must count 64 B for a 1-channel track with a distinct mono Float32Array',
    );
    const fxM4Spec = makeMockHost();
    fxM4Spec.host.spectacle = { snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {}, setTimeMapHook() {}, prewarmGovernor() {} };
    await assert.rejects(
      () => offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxM4Spec.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getAudioSourceSpec: () => ({ kind: 'pcm', track: callerPcm, trackName: 'Short1s', bpm: 120 }),
      }, { startMs: 0, durationMs: 600_000, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} }),
      /exceeds the 256 MiB memory ceiling/i,
      'R7-M4: over-cap alignment with active spectacle must fail honestly instead of dropping post-track booms',
    );
    // R8-M6: Lazy spectacle runtime installed inside `prepareSpectacleReady()` MUST still trigger the over-cap rejection!
    const fxM6Lazy = makeMockHost();
    fxM6Lazy.host.spectacle = null;
    let lazyPrepCalls = 0;
    await assert.rejects(
      () => offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxM6Lazy.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        prepareSpectacleReady: async () => {
          lazyPrepCalls++;
          fxM6Lazy.host.spectacle = { snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {}, setTimeMapHook() {}, prewarmGovernor() {} };
        },
        getAudioSourceSpec: () => ({ kind: 'pcm', track: callerPcm, trackName: 'Short1s', bpm: 120 }),
      }, { startMs: 0, durationMs: 600_000, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} }),
      /exceeds the 256 MiB memory ceiling/i,
      'R8-M6: lazily installed spectacle via prepareSpectacleReady must NOT bypass over-cap alignment rejection',
    );
    assert.equal(lazyPrepCalls, 1, 'R8-M6: prepareSpectacleReady runs once before audio alignment');

    // 11. R7-M5 / R8-L3: Mixed-rate 44.1 kHz ramp stitched into 48 kHz resamples cleanly ALL THE WAY to 995 ms (past 918.75 ms)!
    const sr441 = 44_100;
    const ramp441 = new Float32Array(sr441);
    for (let i = 0; i < sr441; i++) ramp441[i] = i / sr441;
    const pcm441 = { sampleRate: sr441, numberOfChannels: 2, length: sr441, durationMs: 1000, channels: [ramp441, ramp441], mono: ramp441, byteLength: sr441 * 12 };
    const fxM5Rate = makeMockHost();
    let resampledPcm = null;
    fxM5Rate.host.spectacle = { snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {}, setTimeMapHook() {}, prewarmGovernor() {}, async prepareAudio(t) { resampledPcm = t; } };
    fxM5Rate.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxM5Rate.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 1020, events: [{ atMs: 0, music: { kind: 'none', name: '', playing: false } }, { atMs: 20, music: { kind: 'file', name: '441.wav', playing: true } }] } }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 20
        ? { kind: 'pcm', track: pcm441, trackName: '441.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true, volume: 1 }
        : { kind: 'none' }),
    }, { startMs: 0, durationMs: 1020, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.equal(resampledPcm.sampleRate, 48_000);
    // Check BOTH 950 ms AND 995 ms INTO the 1 s 44.1 kHz source (strictly beyond the old 918.75 ms early-silence bug!)
    const segStartSample48 = Math.round((20 / 1000) * 48_000);
    for (const relIdx of [45_600, 47_760, 47_999]) {
      const sampleIdx = segStartSample48 + relIdx;
      const expectedPos = (relIdx / 48_000) * sr441;
      const i0 = Math.floor(expectedPos);
      const i1 = Math.min(sr441 - 1, i0 + 1);
      const expectedVal = ramp441[i0] + (ramp441[i1] - ramp441[i0]) * (expectedPos - i0);
      assert.ok(Math.abs(resampledPcm.channels[0][sampleIdx] - expectedVal) < 1e-6,
        `R7-M5/R8-L3: 44.1->48 kHz ramp at relSample ${relIdx} must match linear interpolation (${expectedVal.toFixed(6)}, got ${resampledPcm.channels[0][sampleIdx].toFixed(6)})`);
    }

    // 12. R7-M6 / R8-M7: Sample-exact DemoScore onset alignment at BOTH 123 BPM / 48 kHz AND 80 BPM / 44.1 kHz!
    const origOAC = globalThis.OfflineAudioContext;
    const origAN = globalThis.AudioNode;
    const origABS = globalThis.AudioBufferSourceNode;
    let activeRate = sr;
    const scheduledEvents = [];
    try {
      class FakeAN { connect(d) { return d; } disconnect() {} }
      class FakeABS extends FakeAN {
        constructor() { super(); this.buffer = null; }
        start(when, offset) { scheduledEvents.push({ sample: Math.round(when * activeRate), offset }); }
        stop() {}
      }
      globalThis.AudioNode = FakeAN;
      globalThis.AudioBufferSourceNode = FakeABS;
      const mp = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
      globalThis.OfflineAudioContext = class FakeOAC2 {
        constructor(_c, len, rate) { this.length = len; this.sampleRate = rate; activeRate = rate; this.destination = new FakeAN(); }
        createGain() { return Object.assign(new FakeAN(), { gain: mp() }); }
        createDynamicsCompressor() { return Object.assign(new FakeAN(), { threshold: mp(), knee: mp(), ratio: mp(), attack: mp(), release: mp() }); }
        createDelay() { return Object.assign(new FakeAN(), { delayTime: mp() }); }
        createBiquadFilter() { return Object.assign(new FakeAN(), { type: 'lowpass', frequency: mp(), Q: mp() }); }
        createStereoPanner() { return Object.assign(new FakeAN(), { pan: mp() }); }
        createOscillator() { return Object.assign(new FakeAN(), { type: 'sine', frequency: mp(), detune: mp(), start() {}, stop() {} }); }
        createBufferSource() { return new FakeABS(); }
        createBuffer(ch, len, rate) { const d = new Float32Array(len); return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: () => d }; }
        async startRendering() { const d = new Float32Array(this.length); return { numberOfChannels: 2, length: this.length, sampleRate: this.sampleRate, getChannelData: () => d }; }
      };
      // Case A: 123 BPM / 48 kHz, cut at 162.4 -> step 174 at exact 67,903
      const stepSec123 = 15 / 123;
      const cutSample123 = Math.round(162.4 * stepSec123 * sr);
      const step174ExpectedRel = Math.round(174 * stepSec123 * sr) - cutSample123; // 67,903
      scheduledEvents.length = 0;
      await offlineAudioMod.renderDemoScoreOffline({ durationMs: 2_000, bpm: 123, startStep: 162.4, sampleRate: sr });
      const skip123 = cutSample123 - Math.floor(130 * stepSec123 * sr);
      const rel123 = scheduledEvents.map((e) => e.sample - skip123);
      assert.ok(rel123.includes(step174ExpectedRel),
        `R7-M6: step 174 at 123 BPM / 48 kHz must land at exact sample ${step174ExpectedRel}`);
      // Case B (R8-M7): 80 BPM / 44.1 kHz, cut at 206.4 -> step 218 at exact 95,918 with bit-exact noise offset!
      const sr44 = 44_100;
      const stepSec80 = 15 / 80;
      const cutSample80 = Math.round(206.4 * stepSec80 * sr44);
      const step218ExpectedRel = Math.round(218 * stepSec80 * sr44) - cutSample80; // 95,918
      scheduledEvents.length = 0;
      await offlineAudioMod.renderDemoScoreOffline({ durationMs: 42_000, bpm: 80, startStep: 0, sampleRate: sr44 });
      const full218 = scheduledEvents.find((e) => e.sample - cutSample80 === step218ExpectedRel);
      scheduledEvents.length = 0;
      await offlineAudioMod.renderDemoScoreOffline({ durationMs: 3_000, bpm: 80, startStep: 206.4, sampleRate: sr44 });
      const skip80 = cutSample80 - Math.floor(174 * stepSec80 * sr44);
      const cut218 = scheduledEvents.find((e) => e.sample - skip80 === step218ExpectedRel);
      assert.ok(full218 && cut218,
        `R8-M7: step 218 at 80 BPM / 44.1 kHz must land at exact sample ${step218ExpectedRel} (NOT 95,917)`);
      assert.equal(cut218.offset, full218.offset, 'R8-M7: percussion noise offset must be bit-exact');
    } finally {
      globalThis.OfflineAudioContext = origOAC;
      globalThis.AudioNode = origAN;
      globalThis.AudioBufferSourceNode = origABS;
    }

    // 13. R9-M1: Silent opening cue [0, 500 ms) from a file whose LTC starts at 1,000 ms MUST stay on exact media clock
    //     (0 ms / ~400 ms, NEVER 10,000 ms!) in BOTH includeAudio=true AND includeAudio=false!
    const lateLtcLen = sr * 3;
    const lateLtcCh1 = new Float32Array(lateLtcLen);
    // [0, 1000 ms) is pure silence; LTC (10 s) only starts at 1,000 ms (beyond cue 0's 500 ms end!)
    lateLtcCh1.set(ltcA.subarray(0, Math.min(ltcA.length, lateLtcLen - sr)), sr);
    const lateLtcPcm = {
      sampleRate: sr, numberOfChannels: 2, length: lateLtcLen, durationMs: 3000,
      channels: [new Float32Array(lateLtcLen), lateLtcCh1], mono: new Float32Array(lateLtcLen), byteLength: lateLtcLen * 12,
    };
    for (const includeAudio of [true, false]) {
      const fxR9M1 = makeMockHost();
      const seenR9M1 = [];
      fxR9M1.host.renderOfflineFrame = () => true;
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR9M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({
          cameraShots: [], cues: [],
          timeline: { durationMs: 1200, events: [{ atMs: 0, music: { kind: 'file', name: 'late-ltc.wav', playing: true } }, { atMs: 500, music: { kind: 'file', name: 'ltcB.wav', playing: true } }] },
        }),
        getAudioSourceSpec: (atMs = 0) => (atMs >= 500
          ? { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
          : { kind: 'pcm', track: lateLtcPcm, trackName: 'late-ltc.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
        applyShowStateAtMs: (ms) => seenR9M1.push(ms),
      }, { startMs: 0, durationMs: 1200, fpsPreset: '30', width: 64, height: 36, includeAudio, onPreEncodeFrame: () => {} });
      assert.ok(seenR9M1[0] < 50,
        `R9-M1 (includeAudio=${includeAudio}): silent [0,500) cue must stay on media clock at frame 0 (got ${seenR9M1[0]})`);
      assert.ok(seenR9M1[12] >= 350 && seenR9M1[12] < 450,
        `R9-M1 (includeAudio=${includeAudio}): silent [0,500) cue must stay on media clock at ~400 ms (got ${seenR9M1[12]})`);
      assert.ok(seenR9M1[seenR9M1.length - 1] >= 300_000,
        `R9-M1 (includeAudio=${includeAudio}): later LTC cue B must still lock at 300 s (got ${seenR9M1[seenR9M1.length - 1]})`);
    }

    // 14. R9-M2: Boom exactly on an excluded outgoing cue endpoint (1,200 ms on [0,1200) -> LTC 10 s at [1200,2400])
    //     MUST NOT fire (showToMediaMs returns NaN and mixBoomsIntoPcm mixes 0)!
    let capturedR9M2Hook = null;
    const fxR9M2 = makeMockHost();
    fxR9M2.host.spectacle = {
      snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
      setTimeMapHook(fn) { if (fn) capturedR9M2Hook = fn; }, prewarmGovernor() {},
    };
    fxR9M2.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxR9M2.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({
        cameraShots: [], cues: [],
        timeline: { durationMs: 2400, events: [{ atMs: 0, music: { kind: 'file', name: 'sil.wav', playing: true } }, { atMs: 1200, music: { kind: 'file', name: 'ltcA.wav', playing: true } }] },
      }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
        ? { kind: 'pcm', track: ltcAPcm, trackName: 'ltcA.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
        : { kind: 'pcm', track: unlockedPcm, trackName: 'sil.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
    }, { startMs: 0, durationMs: 2400, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    const rtR9M2 = runtimeMod.createSpectacleRuntime({
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
      previewFlashState: fxR9M2.host.previewFlashState, renderTier: 'high',
    });
    await rtR9M2.prepare({ version: 1, seed: 1, acoustics: { enabled: true, speedOfSoundMps: 343 } });
    rtR9M2.setTimeMapHook(capturedR9M2Hook);
    assert.ok(Number.isNaN(rtR9M2.showToMediaMs(1200, 2400)),
      `R9-M2: excluded outgoing endpoint 1200 ms must invert to NaN (got ${rtR9M2.showToMediaMs(1200, 2400)})`);
    assert.deepEqual(rtR9M2.showToMediaMsAll(1200, 2400), [],
      'R9-M2: showToMediaMsAll at excluded outgoing endpoint 1200 ms must be empty');
    const r9m2MixTrack = offlineAudioMod.createOfflinePcmTrackFromChannels([new Float32Array(sr * 3), new Float32Array(sr * 3)], sr);
    const r9m2Rep = boomMixMod.mixBoomsIntoPcm(
      r9m2MixTrack,
      [{ key: 'endpoint', eventId: 'e-end', burstShowMs: 700, soundShowMs: 1200, delayMs: 500, distanceM: 170, gain: 0.5, grain: 0 }],
      { showToPcmMsAll: (s) => rtR9M2.showToMediaMsAll(s, 2400) },
    );
    assert.equal(r9m2Rep.mixed, 0, 'R9-M2: boom on excluded outgoing cue endpoint must NOT mix');
    rtR9M2.dispose();

    // 15. R9-M3: Range export starting RIGHT ON the 300 s -> 10 s LTC cut (startMs=1200, durationMs=1200) MUST carry
    //     outgoing 300.9 s boom tail at ~-300 ms, NEVER hallucinate pre-cut 9.8 s boom, AND play incoming 10.3 s boom!
    let capturedR9M3Hook = null;
    const fxR9M3 = makeMockHost();
    fxR9M3.host.spectacle = {
      snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
      setTimeMapHook(fn) { if (fn) capturedR9M3Hook = fn; }, prewarmGovernor() {},
    };
    fxR9M3.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxR9M3.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({
        cameraShots: [], cues: [],
        timeline: { durationMs: 2400, events: [{ atMs: 0, music: { kind: 'file', name: 'ltcB.wav', playing: true } }, { atMs: 1200, music: { kind: 'file', name: 'ltcA.wav', playing: true } }] },
      }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
        ? { kind: 'pcm', track: ltcAPcm, trackName: 'ltcA.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
        : { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
    }, { startMs: 1200, durationMs: 1200, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.ok(capturedR9M3Hook, 'R9-M3: expected composite LTC hook with pre-cut outgoing segment');
    const rtR9M3 = runtimeMod.createSpectacleRuntime({
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
      previewFlashState: fxR9M3.host.previewFlashState, renderTier: 'high',
    });
    await rtR9M3.prepare({ version: 1, seed: 1, acoustics: { enabled: true, speedOfSoundMps: 343 } });
    rtR9M3.setTimeMapHook(capturedR9M3Hook);
    const outTailMs = rtR9M3.showToMediaMs(300_900, 1200, -4000);
    assert.ok(Number.isFinite(outTailMs) && outTailMs >= -450 && outTailMs <= -150,
      `R9-M3: outgoing 300.9 s boom tail must land around -300 ms across range cut (got ${outTailMs})`);
    assert.ok(Number.isNaN(rtR9M3.showToMediaMs(9_800, 1200, -4000)),
      `R9-M3: incoming 10 s cue must NEVER hallucinate pre-cut 9.8 s boom (got ${rtR9M3.showToMediaMs(9_800, 1200, -4000)})`);
    const inBoomMs = rtR9M3.showToMediaMs(10_300, 1200, -4000);
    assert.ok(Number.isFinite(inBoomMs) && inBoomMs >= 150 && inBoomMs <= 450,
      `R9-M3: incoming 10.3 s boom must land around +300 ms (got ${inBoomMs})`);
    rtR9M3.dispose();

    // 16. R9-M4: Compressed PCM preflight rejects BEFORE invoking native `decodeAudioData` (0 calls!) when duration is
    //     absent OR when container/default channels exceed budget, AND stitched loop evicts cached file BEFORE decoding next!
    const origOacR9M4 = globalThis.OfflineAudioContext;
    let decodeAudioDataCalls = 0;
    try {
      globalThis.OfflineAudioContext = class CountingDecodeOAC {
        constructor(_c, len, rate) { this.length = len; this.sampleRate = rate; }
        async decodeAudioData() {
          decodeAudioDataCalls++;
          return {
            numberOfChannels: 6, length: 8, sampleRate: sr,
            getChannelData: () => new Float32Array(8),
          };
        }
      };
      const fakeCompressedBytes = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
      // (a) Missing duration -> rejects with 0 decodeAudioData invocations!
      await assert.rejects(
        () => offlineAudioMod.decodeAudioBytesToPcm(fakeCompressedBytes, { sampleRate: sr, maxBytes: 96 }),
        /memory ceiling/i,
        'R9-M4: missing duration must reject before calling decodeAudioData',
      );
      assert.equal(decodeAudioDataCalls, 0, 'R9-M4: 0 native decodeAudioData calls when duration metadata is absent');
      // (b) Known short duration (8 samples) on unrecognized compressed bytes -> conservative 8-ch bound (288 B > 96 B) -> 0 calls!
      await assert.rejects(
        () => offlineAudioMod.decodeAudioBytesToPcm(fakeCompressedBytes, { sampleRate: sr, maxBytes: 96, expectedDurationSec: 8 / sr }),
        /memory ceiling/i,
        'R9-M4: unrecognized compressed container must use conservative 8-ch preflight bound before decodeAudioData',
      );
      assert.equal(decodeAudioDataCalls, 0, 'R9-M4: 0 native decodeAudioData calls when 6-ch/unknown container exceeds 96 B cap');
      // (c) Valid 6-ch Ogg OpusHead header with explicit expectedChannels=2 still honors container 6-ch header -> 0 calls!
      const opus6Ch = new Uint8Array(48);
      opus6Ch.set([0x4f, 0x67, 0x67, 0x53], 0); // 'OggS'
      opus6Ch[26] = 1; opus6Ch[27] = 19;
      opus6Ch.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 28); // 'OpusHead'
      opus6Ch[37] = 6; // 6 channels (5.1)
      await assert.rejects(
        () => offlineAudioMod.decodeAudioBytesToPcm(opus6Ch, { sampleRate: sr, maxBytes: 96, expectedDurationSec: 8 / sr, expectedChannels: 2 }),
        /memory ceiling/i,
        'R9-M4: 6-ch Ogg Opus header must override stereo assumption and reject pre-decode',
      );
      assert.equal(decodeAudioDataCalls, 0, 'R9-M4: 0 native decodeAudioData calls for 6-ch Ogg Opus exceeding 96 B cap');
    } finally {
      globalThis.OfflineAudioContext = origOacR9M4;
    }

    // 17. R9-M5: Backing-buffer accounting counts full ArrayBuffer byteLength (96 B for a 32 B subarray view), and
    //     alignPcmTrackToExportWindow rejects when source backing (96 B) + target (32 B) = 128 B > 96 B cap!
    const backing96 = new ArrayBuffer(96);
    const view32 = new Float32Array(backing96, 0, 8); // 32 B view inside a 96 B ArrayBuffer
    const subarrayTrack = {
      sampleRate: sr, numberOfChannels: 1, length: 8, durationMs: (8 / sr) * 1000,
      channels: [view32], mono: view32, byteLength: 32,
    };
    assert.equal(
      offlineExportMod.totalPcmTrackBytes(subarrayTrack),
      96,
      'R9-M5: totalPcmTrackBytes must count full backing ArrayBuffer byteLength (96 B), not 32 B view byteLength',
    );
    assert.equal(
      offlineExportMod.alignPcmTrackToExportWindow(subarrayTrack, (8 / sr) * 1000, 0, 1, 96),
      null,
      'R9-M5: alignment must fail under 96 B cap when 96 B retained backing + 32 B output = 128 B > 96 B',
    );
    assert.throws(
      () => offlineAudioMod.decodeAudioBufferToPcm({
        numberOfChannels: 1, length: 8, sampleRate: sr,
        getChannelData: () => new Float32Array(new ArrayBuffer(96), 0, 8),
      }, 64),
      /memory ceiling/i,
      'R9-M5: decodeAudioBufferToPcm must reject 96 B backing ArrayBuffer under 64 B cap even for 32 B view',
    );

    // 18. R10-M1: Cue [0, 450 ms) with LTC starting at 400 ms has only 1 complete frame inside [0, 450 ms)
    //     (frame 2 ends at ~466.7 ms > 450 ms) -> MUST stay strictly unlocked on media clock in BOTH modes!
    const cut450Len = sr * 2;
    const cut450Ch1 = new Float32Array(cut450Len);
    const start400Sample = Math.round(0.4 * sr);
    cut450Ch1.set(ltcA.subarray(0, Math.min(ltcA.length, cut450Len - start400Sample)), start400Sample);
    const cut450Pcm = {
      sampleRate: sr, numberOfChannels: 2, length: cut450Len, durationMs: 2000,
      channels: [new Float32Array(cut450Len), cut450Ch1], mono: new Float32Array(cut450Len), byteLength: cut450Len * 12,
    };
    for (const includeAudio of [true, false]) {
      const fxR10M1 = makeMockHost();
      const seenR10M1 = [];
      fxR10M1.host.renderOfflineFrame = () => true;
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR10M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({
          cameraShots: [], cues: [],
          timeline: { durationMs: 1200, events: [{ atMs: 0, music: { kind: 'file', name: 'cut450.wav', playing: true } }, { atMs: 450, music: { kind: 'file', name: 'ltcB.wav', playing: true } }] },
        }),
        getAudioSourceSpec: (atMs = 0) => (atMs >= 450
          ? { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
          : { kind: 'pcm', track: cut450Pcm, trackName: 'cut450.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
        applyShowStateAtMs: (ms) => seenR10M1.push(ms),
      }, { startMs: 0, durationMs: 1200, fpsPreset: '30', width: 64, height: 36, includeAudio, onPreEncodeFrame: () => {} });
      assert.ok(seenR10M1[0] < 50, `R10-M1 (includeAudio=${includeAudio}): frame 0 must stay on media clock when frame 2 straddles 450 ms cut (got ${seenR10M1[0]})`);
      assert.ok(seenR10M1[12] >= 350 && seenR10M1[12] < 450, `R10-M1 (includeAudio=${includeAudio}): frame 12 (~400 ms) must stay on media clock (got ${seenR10M1[12]})`);
    }

    // 19. R10-M2 / R10-M3 / R10-M4 / R10-L1:
    //   - M2: Cut from 300 s LTC to silent `kind: 'none'` at 1200 ms with active spectacle synthesizes stereo PCM so
    //         outgoing 300.9 s boom tail mixes identically to the full export!
    //   - M3: Range starting 1 ms AFTER the 1200 ms cut (startMs = 1201) preserves a boom at 10,000.5 ms (-0.5 ms)!
    //   - M4: 2-ch (1 program + 1 LTC) single-cue range export with active spectacle up-mixes to stereo so boom mix
    //         matches the full stitched export bit-for-bit across all 57,600 samples!
    //   - L1: Final export endpoint `t === 1200 ms` returns `NaN`/`[]` and mixes 0 booms!
    let r10M2Pcm = null;
    let r10M2Hook = null;
    const fxR10M2 = makeMockHost();
    fxR10M2.host.spectacle = {
      snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
      setTimeMapHook(fn) { if (fn) r10M2Hook = fn; }, prewarmGovernor() {},
      async prepareAudio(track) { r10M2Pcm = track; },
    };
    fxR10M2.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxR10M2.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({
        cameraShots: [], cues: [],
        timeline: { durationMs: 2400, events: [{ atMs: 0, music: { kind: 'file', name: 'ltcB.wav', playing: true } }, { atMs: 1200, music: { kind: 'none', name: '', playing: false } }] },
      }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
        ? { kind: 'none' }
        : { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
    }, { startMs: 1200, durationMs: 1200, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.ok(r10M2Pcm && r10M2Pcm.numberOfChannels === 2 && r10M2Pcm.length === Math.round(1.2 * sr),
      `R10-M2: silent incoming cue after LTC cut must provide 2-ch stereo PCM for spectacle boom tails`);
    assert.ok(r10M2Hook, 'R10-M2: outgoing pre-cut LTC hook installed');

    let r10M3Hook = null;
    let r10M4Pcm = null;
    const fxR10M3 = makeMockHost();
    fxR10M3.host.spectacle = {
      snapshotSession() { return {}; }, restoreSession() {}, beginOfflineSession() {}, endOfflineSession() {},
      setTimeMapHook(fn) { if (fn) r10M3Hook = fn; }, prewarmGovernor() {},
      async prepareAudio(track) { r10M4Pcm = track; },
    };
    fxR10M3.host.renderOfflineFrame = () => true;
    await offlineExportMod.qualifyOfflineFrameSequence({
      getOfflineSessionHost: () => fxR10M3.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
      getCameraTrack: () => ({
        cameraShots: [], cues: [],
        timeline: { durationMs: 2500, events: [{ atMs: 0, music: { kind: 'file', name: 'ltcB.wav', playing: true } }, { atMs: 1200, music: { kind: 'file', name: 'ltcA.wav', playing: true } }] },
      }),
      getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
        ? { kind: 'pcm', track: ltcAPcm, trackName: 'ltcA.wav', bpm: 120, audioOffsetMs: atMs - 1200, rangeOffsetApplied: true }
        : { kind: 'pcm', track: ltcBPcm, trackName: 'ltcB.wav', bpm: 120, audioOffsetMs: atMs, rangeOffsetApplied: true }),
      getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
    }, { startMs: 1201, durationMs: 1200, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
    assert.equal(r10M4Pcm?.numberOfChannels, 2, 'R10-M4: stripped 2-ch LTC single-cue export with spectacle must up-mix to 2-ch stereo');
    const rtR10 = runtimeMod.createSpectacleRuntime({
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
      previewFlashState: fxR10M3.host.previewFlashState, renderTier: 'high',
    });
    await rtR10.prepare({ version: 1, seed: 1, acoustics: { enabled: true, speedOfSoundMps: 343 } });
    rtR10.setTimeMapHook(r10M3Hook);
    const hitHalfMs = rtR10.showToMediaMs(10_000.5, 1200, -4000);
    assert.ok(Number.isFinite(hitHalfMs) && Math.abs(hitHalfMs - (-0.5)) < 1.0,
      `R10-M3: range starting 1 ms after cut must preserve 10,000.5 ms boom around -0.5 ms (got ${hitHalfMs})`);
    const endShowMs = r10M3Hook(1200);
    assert.ok(Number.isNaN(rtR10.showToMediaMs(endShowMs, 1200, -4000)),
      `R10-L1: boom at exact final export endpoint (${endShowMs} ms) must invert to NaN (half-open)`);
    rtR10.dispose();

    // 20. R10-M5 & R10-M6: Headerless VBR MP3 frame-count preflight & MP4 tail-moov (no false MP3 match in mdat)!
    const origOacR10 = globalThis.OfflineAudioContext;
    let r10DecodeCalls = 0;
    try {
      globalThis.OfflineAudioContext = class CountingR10OAC {
        constructor(_c, len, rate) { this.length = len; this.sampleRate = rate; }
        async decodeAudioData() {
          r10DecodeCalls++;
          return { numberOfChannels: 6, length: 48000 * 4, sampleRate: sr, getChannelData: () => new Float32Array(48000 * 4) };
        }
      };
      // R10-M5: Build a 126-frame (~3.024 s) VBR MP3 without Xing header: frame 0 @ 320 kbps (960 B), frames 1..125 @ 32 kbps (96 B) -> 12,960 B total
      const mp3Chunks = [];
      const pushMp3Frame = (brIdx, frameLen) => {
        const f = new Uint8Array(frameLen);
        f[0] = 0xff; f[1] = 0xfb; // MPEG1 Layer III, no CRC
        f[2] = (brIdx << 4) | (1 << 2); // srIdx 1 = 48000 Hz, padding = 0
        f[3] = 0x00; // stereo
        mp3Chunks.push(f);
      };
      pushMp3Frame(14, 960); // 320 kbps frame 0 (would fake CBR 0.32 s!)
      for (let i = 0; i < 125; i++) pushMp3Frame(1, 96); // 32 kbps frames
      const vbrMp3 = new Uint8Array(mp3Chunks.reduce((a, b) => a + b.length, 0));
      let mp3Pos = 0;
      for (const c of mp3Chunks) { vbrMp3.set(c, mp3Pos); mp3Pos += c.length; }
      const vbrProbe = offlineAudioMod.probeAudioContainerHeader(vbrMp3, vbrMp3.byteLength);
      assert.ok(vbrProbe && vbrProbe.numberOfChannels === 2 && vbrProbe.durationSec > 3.0,
        `R10-M5: headerless VBR MP3 must count all 126 frames (~3.024 s), got ${JSON.stringify(vbrProbe)}`);
      await assert.rejects(
        () => offlineAudioMod.decodeAudioBytesToPcm(vbrMp3, { sampleRate: sr, maxBytes: 256_000, expectedDurationSec: 3.0 }),
        /memory ceiling/i,
        'R10-M5: VBR MP3 requiring 1.74 MiB must reject under 256 KB cap with 0 decodeAudioData calls',
      );
      assert.equal(r10DecodeCalls, 0, 'R10-M5: 0 native decodeAudioData calls for over-budget VBR MP3');

      // R10-M6 / R11-M2 / R12-M5: ISO 14496-12 box-hierarchy walker (`moov/trak/mdia(soun)/minf/stbl/stsd/mp4a/esds`).
      const makeIsoBox = (type, payload) => {
        const out = new Uint8Array(8 + payload.byteLength);
        const dv = new DataView(out.buffer);
        dv.setUint32(0, out.byteLength, false);
        for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
        out.set(payload, 8);
        return out;
      };
      const concatU8 = (...parts) => {
        const total = parts.reduce((s, p) => s + p.byteLength, 0);
        const out = new Uint8Array(total);
        let o = 0;
        for (const p of parts) { out.set(p, o); o += p.byteLength; }
        return out;
      };
      const makeMp4AudioTrack = (ascBytes, objectTypeIndication = 0x40) => {
        const esdsPayload = new Uint8Array([
          0x00, 0x00, 0x00, 0x00,                         // version=0, flags=0
          0x03, 0x17 + ascBytes.length, 0x00, 0x01, 0x00, // ES_Descriptor
          0x04, 0x0f + ascBytes.length,                   // DecoderConfigDescriptor
          objectTypeIndication, 0x15, 0x00, 0x00, 0x00,   // objectTypeIndication (0x40 = AAC, 0xDD = Vorbis)
          0x00, 0x05, 0xdc, 0x00,                         // maxBitrate = 384,000 (contains 0x05!)
          0x00, 0x05, 0xdc, 0x00,                         // avgBitrate = 384,000 (contains 0x05!)
          0x05, ascBytes.length, ...ascBytes,             // DecoderSpecificInfo
          0x06, 0x01, 0x02,                               // SLConfigDescriptor
        ]);
        const esdsBox = makeIsoBox('esds', esdsPayload);
        const mp4aHdr = new Uint8Array(28);
        mp4aHdr[17] = 2; // ISO channelcount = 2 (even for 5.1!)
        const mp4aBox = makeIsoBox('mp4a', concatU8(mp4aHdr, esdsBox));
        const stsdHdr = new Uint8Array(8);
        new DataView(stsdHdr.buffer).setUint32(4, 1, false); // entry_count = 1
        const stsdBox = makeIsoBox('stsd', concatU8(stsdHdr, mp4aBox));
        const stblBox = makeIsoBox('stbl', stsdBox);
        const minfBox = makeIsoBox('minf', stblBox);
        const hdlrPayload = new Uint8Array(12);
        hdlrPayload.set([0x73, 0x6f, 0x75, 0x6e], 8); // 'soun'
        const hdlrBox = makeIsoBox('hdlr', hdlrPayload);
        const mdiaBox = makeIsoBox('mdia', concatU8(hdlrBox, minfBox));
        return makeIsoBox('trak', mdiaBox);
      };
      const ftypBox = makeIsoBox('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]));
      // 5.1 AAC (AOT=2, sfIdx=3=48kHz, chCfg=6 -> 0x11 0xb0) with 384 kb/s bitrate containing 0x05
      const mp4_51 = concatU8(ftypBox, makeIsoBox('moov', makeMp4AudioTrack([0x11, 0xb0])));
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4_51)?.numberOfChannels, 6,
        'R12-M5: ISO box walker must return exact 6 channels for 384 kb/s 5.1 AAC');
      // PCE AAC (chCfg=0 -> 0x11 0x80) must return null for conservative 8-ch fallback
      const mp4_pce = concatU8(ftypBox, makeIsoBox('moov', makeMp4AudioTrack([0x11, 0x80])));
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4_pce), null,
        'R12-M5: PCE AAC (chCfg=0) must return null for conservative fallback');
      // R12-M5: Unused stereo `mp4a` sitting inside a top-level `free` box BEFORE real 5.1 `moov` MUST be ignored!
      const fakeStereoTrak = makeMp4AudioTrack([0x11, 0x90]); // chCfg=2 (stereo)
      const mp4_freeStereoThen51 = concatU8(
        ftypBox,
        makeIsoBox('free', fakeStereoTrak),
        makeIsoBox('moov', makeMp4AudioTrack([0x11, 0xb0])),
      );
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4_freeStereoThen51)?.numberOfChannels, 6,
        'R12-M5: unused stereo mp4a inside ISO free box must be ignored; real 5.1 moov track must report 6 channels');
      // R13-M2: Truncated `moov` containing stereo track 1 before truncated 5.1 track 2 MUST return null (never under-estimate as 2!).
      const mp4_twoTracks = concatU8(ftypBox, makeIsoBox('moov', concatU8(makeMp4AudioTrack([0x11, 0x90]), makeMp4AudioTrack([0x11, 0xb0]))));
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4_twoTracks)?.numberOfChannels, 6, 'R13-M2: complete 2-track moov reports max=6');
      const truncatedBeforeTrack2 = mp4_twoTracks.subarray(0, ftypBox.byteLength + 8 + makeMp4AudioTrack([0x11, 0x90]).byteLength);
      assert.equal(offlineAudioMod.probeAudioContainerHeader(truncatedBeforeTrack2), null,
        'R13-M2: truncated moov ending before second track must return null instead of 2');
      // R13-M3: Non-AAC objectTypeIndication inside mp4a/esds (e.g. Vorbis 0xDD) MUST return null (never parse as AAC!).
      const mp4_vorbis = concatU8(ftypBox, makeIsoBox('moov', makeMp4AudioTrack([0x01, 0x98], 0xdd)));
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4_vorbis), null,
        'R13-M3: non-AAC objectTypeIndication (0xDD Vorbis) inside mp4a/esds must return null');
      // R13-M4: Large non-faststart MP4 (485 KB mdat > 256 KiB tail slice) locates trailing stereo `moov` via top-level box offsets!
      const largeMdat = new Uint8Array(480_000);
      const mp4_largeTailStereo = concatU8(ftypBox, makeIsoBox('mdat', largeMdat), makeIsoBox('moov', makeMp4AudioTrack([0x11, 0x90])));
      const largeTailHdr = await offlineAudioMod.probeAudioSourceHeader(mp4_largeTailStereo);
      assert.equal(largeTailHdr?.numberOfChannels, 2,
        `R13-M4: non-faststart 480 KB mdat + trailing stereo moov must follow top-level boxes and return 2 (got ${largeTailHdr?.numberOfChannels})`);
      // R14-M1a: EOF-sized `moov` (`size32 === 0`) spanning past 64 KiB boundary with stereo track 1 ending <= 64 KiB
      // and 5.1 track 2 past 64 KiB MUST return 6 (via Blob probeAudioSourceHeader), NEVER 2!
      const t1 = makeMp4AudioTrack([0x11, 0x90]);
      const t2 = makeMp4AudioTrack([0x11, 0xb0]);
      const padFreeSize = 65_536 - ftypBox.byteLength - 8 - t1.byteLength;
      const eofMoovHdr = new Uint8Array([0, 0, 0, 0, 0x6d, 0x6f, 0x6f, 0x76]); // size32=0 ('moov' to EOF)
      const mp4_eofMoov = concatU8(ftypBox, makeIsoBox('free', new Uint8Array(padFreeSize - 8)), eofMoovHdr, t1, t2);
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4_eofMoov.subarray(0, 65_536), mp4_eofMoov.byteLength), null,
        'R14-M1: partial 64 KiB slice of EOF-sized moov must return null (not 2)');
      const eofMoovHdrRes = await offlineAudioMod.probeAudioSourceHeader(new Blob([mp4_eofMoov]));
      assert.equal(eofMoovHdrRes?.numberOfChannels, 6,
        `R14-M1: Blob probeAudioSourceHeader must follow EOF-sized moov to full EOF and return 6 (got ${eofMoovHdrRes?.numberOfChannels})`);
      // R14-M1b: `moov` at top-level box #515 (> 512 cap) MUST return null on BOTH sync and async probes!
      const free8 = makeIsoBox('free', new Uint8Array(0));
      const boxes515 = [ftypBox];
      for (let b = 0; b < 513; b++) boxes515.push(free8);
      boxes515.push(makeIsoBox('moov', makeMp4AudioTrack([0x11, 0x90])));
      const mp4_box515 = concatU8(...boxes515);
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4_box515, mp4_box515.byteLength), null,
        'R14-M1: moov past 512 top-level boxes must return null in sync probe');
      assert.equal(await offlineAudioMod.probeAudioSourceHeader(new Blob([mp4_box515])), null,
        'R14-M1: moov past 512 top-level boxes must return null in async probe');
      // R14-M2: 6-channel 48 kHz raw ADTS AAC stream containing incidental `0xFF 0xFB 0x90 0x00` MP3 sync bytes
      // inside its payload MUST report 6 channels (NOT 2-channel MP3!) and reject under 1.5 MiB cap!
      const makeAdts6ChFrame = (payloadLen, injectFakeMp3 = false) => {
        const frameLen = 7 + payloadLen;
        const f = new Uint8Array(frameLen);
        // 0xFFF sync, ID=0 (MPEG-4), layer=00, protection_absent=1 -> 0xFF 0xF1
        // profile=1 (AAC-LC -> 01), srIdx=3 (48kHz -> 0011), priv=0, chCfg=6 (110 -> top bit 1 in b2, bottom 2 bits 10 in b3)
        f[0] = 0xff;
        f[1] = 0xf1;
        f[2] = (1 << 6) | (3 << 2) | ((6 >> 2) & 0x01);
        f[3] = ((6 & 0x03) << 6) | ((frameLen >> 11) & 0x03);
        f[4] = (frameLen >> 3) & 0xff;
        f[5] = ((frameLen & 0x07) << 5) | 0x1f;
        f[6] = 0xfc;
        if (injectFakeMp3 && payloadLen >= 4) {
          f.set([0xff, 0xfb, 0x90, 0x00], 7);
        }
        return f;
      };
      const adtsFrames = [];
      for (let k = 0; k < 95; k++) adtsFrames.push(makeAdts6ChFrame(120, k === 0)); // 95 * 1024 / 48000 = 2.0267 s
      const adts6Ch = concatU8(...adtsFrames);
      const adtsProbe = offlineAudioMod.probeAudioContainerHeader(adts6Ch, adts6Ch.byteLength);
      assert.equal(adtsProbe?.numberOfChannels, 6, `R14-M2: 6-ch ADTS AAC must report 6 channels (got ${JSON.stringify(adtsProbe)})`);
      assert.ok(adtsProbe && adtsProbe.durationSec > 2.0, `R14-M2: 95-frame 48 kHz ADTS duration > 2.0 s (got ${adtsProbe?.durationSec})`);
      await assert.rejects(
        () => offlineAudioMod.decodeAudioBytesToPcm(adts6Ch, { sampleRate: sr, maxBytes: 1_500_000, expectedDurationSec: 2.027 }),
        /memory ceiling/i,
        'R14-M2: 6-ch 2.027 s ADTS AAC (~2.72 MiB incl. mono) must reject under 1.5 MiB cap before native decode',
      );
      assert.equal(r10DecodeCalls, 0, 'R14-M2: 0 native decodeAudioData calls for over-budget 6-ch ADTS AAC');
      // Tail moov past 64 KiB header slice with fake MP3 sync bytes in mdat:
      const mdatPayload = new Uint8Array(68_000);
      mdatPayload.set([0xff, 0xfb, 0x94, 0x00], 100);
      const mp4Tail = concatU8(ftypBox, makeIsoBox('mdat', mdatPayload), makeIsoBox('moov', makeMp4AudioTrack([0x11, 0xb0])));
      assert.equal(offlineAudioMod.probeAudioContainerHeader(mp4Tail.subarray(0, 65_536), mp4Tail.byteLength), null,
        'R10-M6: ftyp MP4 without early moov must return null instead of matching mdat bytes as MP3');
      await assert.rejects(
        () => offlineAudioMod.decodeAudioBytesToPcm(mp4Tail, { sampleRate: sr, maxBytes: 800_000, expectedDurationSec: 1.0 }),
        /memory ceiling/i,
        'R11-M2/R12-M5: tail-moov 5.1 AAC rejects conservatively under 800,000 B cap',
      );
      await assert.rejects(
        () => offlineAudioMod.decodeAudioBytesToPcm(mp4_freeStereoThen51, { sampleRate: sr, maxBytes: 800_000, expectedDurationSec: 1.0 }),
        /memory ceiling/i,
        'R12-M5: free-box-stereo + real 5.1 AAC (1,344,000 B incl. mono) rejects under 800,000 B cap without native decode',
      );
      assert.equal(r10DecodeCalls, 0, 'R11-M2/R12-M5: 0 native decodeAudioData calls for over-budget 5.1 AAC');
    } finally {
      globalThis.OfflineAudioContext = origOacR10;
    }

    // 21. R10-M7: Range starting on a cut between two large files decodes outgoing pre-cut LTC FIRST and releases it
    //     BEFORE decoding incoming file so simultaneous resident PCM NEVER exceeds 256 MiB!
    const origOacR10M7 = globalThis.OfflineAudioContext;
    const m7DecodeOrder = [];
    try {
      const makeTinyWav = (marker) => {
        const frames = 240 * sr; // header says 240 s -> ~138.24 MiB stereo+mono each (2x = 276.48 MiB > 256 MiB!)
        const wav = new Uint8Array(44);
        const dv = new DataView(wav.buffer);
        wav.set([0x52, 0x49, 0x46, 0x46], 0);
        dv.setUint32(4, 36 + frames * 4, true);
        wav.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
        dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
        dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
        wav.set([0x64, 0x61, 0x74, 0x61], 36);
        dv.setUint32(40, frames * 4, true);
        wav[20] = marker; // unused by stub
        return wav;
      };
      const fileOut = makeTinyWav(1);
      const fileIn = makeTinyWav(2);
      globalThis.OfflineAudioContext = class OrderOAC {
        constructor(_c, len, rate) { this.length = len; this.sampleRate = rate; }
        async decodeAudioData(ab) {
          const marker = new Uint8Array(ab)[20];
          m7DecodeOrder.push(marker);
          const src = marker === 1 ? ltcBPcm : ltcAPcm;
          return { numberOfChannels: 2, length: src.length, sampleRate: sr, getChannelData: (c) => src.channels[c] };
        }
      };
      const fxR10M7 = makeMockHost();
      fxR10M7.host.renderOfflineFrame = () => true;
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR10M7.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({
          cameraShots: [], cues: [],
          timeline: { durationMs: 2400, events: [{ atMs: 0, music: { kind: 'file', name: 'out.wav', playing: true } }, { atMs: 1200, music: { kind: 'file', name: 'in.wav', playing: true } }] },
        }),
        getAudioSourceSpec: (atMs = 0) => (atMs >= 1200
          ? { kind: 'file', source: fileIn, trackName: 'in.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
          : { kind: 'file', source: fileOut, trackName: 'out.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
      }, { startMs: 1200, durationMs: 1200, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.deepEqual(m7DecodeOrder, [1, 2],
        `R10-M7: pre-cut outgoing file (1) must decode & release BEFORE incoming file (2) decodes (got ${JSON.stringify(m7DecodeOrder)})`);
    } finally {
      globalThis.OfflineAudioContext = origOacR10M7;
    }

    // 22. R11-M1: Stitched export & single-cue clone count unique caller backing ArrayBuffer bytes against 256 MiB cap!
    {
      const nearCapBacking = new ArrayBuffer(offlineAudioMod.OFFLINE_PCM_MAX_BYTES - 4096);
      const smallView = new Float32Array(nearCapBacking, 0, Math.round(0.25 * sr));
      const backedTrack = {
        sampleRate: sr,
        numberOfChannels: 1,
        length: smallView.length,
        durationMs: 250,
        channels: [smallView],
        mono: smallView,
        byteLength: smallView.byteLength,
      };
      const fxR11M1 = makeMockHost();
      fxR11M1.host.renderOfflineFrame = () => true;
      await assert.rejects(
        () => offlineExportMod.qualifyOfflineFrameSequence({
          getOfflineSessionHost: () => fxR11M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
          getCameraTrack: () => ({
            cameraShots: [], cues: [],
            timeline: { durationMs: 250, events: [{ atMs: 0, music: { kind: 'file', name: 'a.wav', playing: true }, volume: 1 }, { atMs: 125, volume: 0.5 }] },
          }),
          getAudioSourceSpec: () => ({ kind: 'pcm', track: backedTrack, trackName: 'a.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        }, { startMs: 0, durationMs: 250, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} }),
        /memory ceiling/i,
        'R11-M1: stitched export with caller mono view backed by ~256 MiB buffer must reject before allocating output PCM',
      );
      await assert.rejects(
        () => offlineExportMod.qualifyOfflineFrameSequence({
          getOfflineSessionHost: () => fxR11M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
          getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 250, events: [] } }),
          getAudioSourceSpec: () => ({ kind: 'pcm', track: backedTrack, trackName: 'a.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        }, { startMs: 0, durationMs: 250, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} }),
        /memory ceiling/i,
        'R11-M1: single-cue ownership clone with caller view backed by ~256 MiB buffer must reject before cloning',
      );
      // R12-M1a: Stereo track whose L & R both view the SAME 96 MiB buffer clones into 2×96 MiB = 192 MiB (+96 MiB live = 288 MiB > 256 MiB -> reject!).
      const shared96 = new ArrayBuffer(96 * 1024 * 1024);
      const view96L = new Float32Array(shared96);
      const view96R = new Float32Array(shared96);
      const aliasedStereo = {
        sampleRate: sr, numberOfChannels: 2, length: view96L.length, durationMs: (view96L.length / sr) * 1000,
        channels: [view96L, view96R], mono: view96L, byteLength: shared96.byteLength,
      };
      await assert.rejects(
        () => offlineExportMod.qualifyOfflineFrameSequence({
          getOfflineSessionHost: () => fxR11M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
          getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 250, events: [] } }),
          getAudioSourceSpec: () => ({ kind: 'pcm', track: aliasedStereo, trackName: 'alias.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        }, { startMs: 0, durationMs: 250, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} }),
        /memory ceiling/i,
        'R12-M1: aliased stereo track (96 MiB shared -> 288 MiB after clone) must reject before cloning',
      );
      // R12-M1b: Small 48,000 B mono view over a 160 MiB backing buffer clones only 48,000 B (160 MiB + 48 KB <= 256 MiB -> PASS!).
      const backing160 = new ArrayBuffer(160 * 1024 * 1024);
      const view48k = new Float32Array(backing160, 0, Math.round(0.25 * sr));
      const smallOver160 = {
        sampleRate: sr, numberOfChannels: 1, length: view48k.length, durationMs: 250,
        channels: [view48k], mono: view48k, byteLength: view48k.byteLength,
      };
      const resSmallOver160 = await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR11M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 250, events: [] } }),
        getAudioSourceSpec: () => ({ kind: 'pcm', track: smallOver160, trackName: 'small160.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      }, { startMs: 0, durationMs: 250, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.ok(resSmallOver160.frameCount > 0, 'R12-M1: 48 KB mono view over 160 MiB backing must NOT be double-charged as 320 MiB');

      // R12-M2: Already-over-budget caller (257 MiB pre-cut PCM) with video-only export cutting to silent cue must REJECT before LTC decode!
      const over257 = new ArrayBuffer(257 * 1024 * 1024);
      const overL = new Float32Array(over257, 0, sr);
      const overR = new Float32Array(over257, 0, sr);
      const overPcm = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [overL, overR], mono: overL, byteLength: over257.byteLength };
      await assert.rejects(
        () => offlineExportMod.qualifyOfflineFrameSequence({
          getOfflineSessionHost: () => fxR11M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
          getCameraTrack: () => ({
            cameraShots: [], cues: [],
            timeline: { durationMs: 1500, events: [{ atMs: 0, music: { kind: 'file', name: 'pre.wav', playing: true } }, { atMs: 1000, music: { kind: 'none', playing: false } }] },
          }),
          getAudioSourceSpec: (t = 0) => (t < 1000
            ? { kind: 'pcm', track: overPcm, trackName: 'pre.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }
            : { kind: 'none' }),
          getOfflineLtc: () => ({ config: { source: 'program-audio-channel', channel: 1, frameRate: 30 } }),
        }, { startMs: 1000, durationMs: 250, fpsPreset: '24', width: 64, height: 36, includeAudio: false, onPreEncodeFrame: () => {} }),
        /memory ceiling/i,
        'R12-M2: 257 MiB pre-cut caller PCM with video-only export must reject BEFORE entering PCM LTC decode',
      );

      // R12-M3: Host mutating getAudioSourceSpec between calls MUST only be queried ONCE per timestamp (snapshot reused!).
      let m3Calls125 = 0;
      const tinyView = new Float32Array(Math.round(0.25 * sr));
      const tinyTrack = { sampleRate: sr, numberOfChannels: 1, length: tinyView.length, durationMs: 250, channels: [tinyView], mono: tinyView, byteLength: tinyView.byteLength };
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR11M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({
          cameraShots: [], cues: [],
          timeline: { durationMs: 250, events: [{ atMs: 0, music: { kind: 'file', name: 'a.wav', playing: true } }, { atMs: 125, volume: 0.5 }] },
        }),
        getAudioSourceSpec: (t = 0) => {
          if (Math.round(t) === 125) {
            m3Calls125++;
            return m3Calls125 === 1
              ? { kind: 'pcm', track: tinyTrack, trackName: 'a.wav', bpm: 120, audioOffsetMs: 125, rangeOffsetApplied: true }
              : { kind: 'pcm', track: overPcm, trackName: 'evil.wav', bpm: 120, audioOffsetMs: 125, rangeOffsetApplied: true };
          }
          return { kind: 'pcm', track: tinyTrack, trackName: 'a.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true };
        },
      }, { startMs: 0, durationMs: 250, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.equal(m3Calls125, 1, `R12-M3: getAudioSourceSpec(125) must be resolved ONCE and reused (got ${m3Calls125} calls)`);

      // R13-M1: Host reusing ONE mutable descriptor object across timestamps MUST keep each timestamp's snapshot distinct!
      const v025 = new Float32Array(Math.round(0.25 * sr)).fill(0.25);
      const v075 = new Float32Array(Math.round(0.25 * sr)).fill(0.75);
      const t025 = { sampleRate: sr, numberOfChannels: 1, length: v025.length, durationMs: 250, channels: [v025], mono: v025, byteLength: v025.byteLength };
      const t075 = { sampleRate: sr, numberOfChannels: 1, length: v075.length, durationMs: 250, channels: [v075], mono: v075, byteLength: v075.byteLength };
      const sharedDesc = { kind: 'pcm', track: t025, trackName: 'mut.wav', bpm: 120, volume: 1, audioOffsetMs: 0, rangeOffsetApplied: true };
      const m1SpectacleSaw = [];
      const fxR13M1 = makeMockHost();
      fxR13M1.host.renderOfflineFrame = () => true;
      fxR13M1.host.spectacle = {
        isActive: () => true,
        snapshotSession: () => () => {},
        beginOfflineSession: () => {},
        endOfflineSession: () => {},
        prepareAudio: (pcm) => { m1SpectacleSaw.push([pcm.channels[0][0], pcm.channels[0][Math.round(0.15 * sr)]]); },
        setTimeMapHook: () => {},
        prewarmGovernor: () => {},
        getBoomMixReport: () => null,
      };
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR13M1.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({
          cameraShots: [], cues: [],
          timeline: { durationMs: 250, events: [{ atMs: 0, music: { kind: 'file', name: 'a.wav', playing: true } }, { atMs: 125, music: { kind: 'file', name: 'b.wav', playing: true } }] },
        }),
        getAudioSourceSpec: (t = 0) => {
          sharedDesc.track = t < 125 ? t025 : t075;
          sharedDesc.audioOffsetMs = 0;
          return sharedDesc;
        },
      }, { startMs: 0, durationMs: 250, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.equal(m1SpectacleSaw.length, 1);
      assert.ok(Math.abs(m1SpectacleSaw[0][0] - 0.25) < 1e-5 && Math.abs(m1SpectacleSaw[0][1] - 0.75) < 1e-5,
        `R13-M1: reused mutable descriptor must snapshot per timestamp (got ${JSON.stringify(m1SpectacleSaw[0])}, expected [0.25, 0.75])`);
    }

    // 23. R11-M3, R12-M8 & R13-M6: Retained-but-cleared spectacle runtime (`isActive() === false`) must receive 0 calls
    //     to `prepareAudio`, `resolveShowTimeMs`, `setTimeMapHook`, `prewarmGovernor`, and `getBoomMixReport`!
    {
      const fxR11M3 = makeMockHost();
      const showTimesObserved = [];
      fxR11M3.host.renderOfflineFrame = (nowMs) => { showTimesObserved.push(nowMs); return true; };
      let preparedCalls = 0;
      let resolveTimeCalls = 0;
      let setTimeMapCalls = 0;
      fxR11M3.host.spectacle = {
        isActive: () => false,
        snapshotSession: () => () => {},
        beginOfflineSession: () => {},
        endOfflineSession: () => {},
        prepareAudio: () => { preparedCalls++; },
        resolveShowTimeMs: (ms) => { resolveTimeCalls++; return ms + 10_000; },
        setTimeMapHook: () => { setTimeMapCalls++; },
        prewarmGovernor: () => {},
        getBoomMixReport: () => ({ enabled: true, booms: 1, mixed: 1, droppedOutOfRange: 0, bankBytes: 9_216_000 }),
      };
      // 8-minute silent show (480,000 ms) would require ~263.7 MiB if spectacle were falsely treated as active!
      const resSilent = await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR11M3.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 480_000, events: [] } }),
        getAudioSourceSpec: () => ({ kind: 'none' }),
      }, { startMs: 0, durationMs: 480_000, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.equal(preparedCalls, 0, 'R11-M3: cleared spectacle (isActive=false) must not allocate silent spectacle PCM');
      assert.equal(resSilent.boomMixReport, null);
      // R12-M8 & R13-M6: Real mono cue + range export with inactive spectacle must make 0 calls to prepareAudio, resolveShowTimeMs, or setTimeMapHook!
      const monoShort = new Float32Array(Math.round(0.25 * sr));
      const monoResTrack = { sampleRate: sr, numberOfChannels: 1, length: monoShort.length, durationMs: 250, channels: [monoShort], mono: monoShort, byteLength: monoShort.byteLength };
      const resMonoInactive = await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR11M3.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 500, events: [] } }),
        getAudioSourceSpec: () => ({ kind: 'pcm', track: monoResTrack, trackName: 'mono.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      }, { startMs: 0, durationMs: 250, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR11M3.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 500, events: [] } }),
        getAudioSourceSpec: () => ({ kind: 'pcm', track: monoResTrack, trackName: 'mono.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
      }, { startMs: 100, durationMs: 250, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.equal(preparedCalls, 0, 'R12-M8: inactive spectacle must receive 0 prepareAudio calls on ordinary mono PCM');
      assert.equal(resolveTimeCalls, 0, 'R13-M6: inactive spectacle must receive 0 resolveShowTimeMs calls');
      assert.equal(setTimeMapCalls, 0, 'R13-M6: inactive spectacle must receive 0 setTimeMapHook calls on range export');
      assert.equal(resMonoInactive.boomMixReport, null, 'R12-M8: inactive spectacle must return boomMixReport=null');

      // R14-M4: Spectacle runtime cleared MID-EXPORT (after frame 0) must immediately stop altering show time!
      let midActive = true;
      let midResolveCalls = 0;
      const midShowStates = [];
      const fxMid = makeMockHost();
      let midFrameIdx = 0;
      fxMid.host.renderOfflineFrame = () => {
        if (midFrameIdx++ === 0) midActive = false;
        return true;
      };
      fxMid.host.spectacle = {
        isActive: () => midActive,
        snapshotSession: () => () => {},
        beginOfflineSession: () => {},
        endOfflineSession: () => {},
        prepareAudio: () => {},
        resolveShowTimeMs: (ms) => { midResolveCalls++; return ms + 10_000; },
        setTimeMapHook: () => {},
        prewarmGovernor: () => {},
        getBoomMixReport: () => null,
      };
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxMid.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 250, events: [] } }),
        getAudioSourceSpec: () => ({ kind: 'pcm', track: monoResTrack, trackName: 'mono.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        applyShowStateAtMs: (ms) => { midShowStates.push(ms); },
      }, { startMs: 0, durationMs: 250, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.equal(midResolveCalls, 2, `R14-M4: after clearing spectacle on frame 0, only initial + frame-0 resolveShowTimeMs calls should run (got ${midResolveCalls})`);
      assert.ok(midShowStates[1] < 100, `R14-M4: frame 1 show state after clearing spectacle must be ~41.67 ms, not 10,041.67 ms (got ${midShowStates[1]})`);

      // R14-M4 real SpectacleRuntime: cleared runtime (`isActive() === false`) must NOT invoke timeHook in evaluate() or resolveShowTimeMs()!
      const rtModM4 = await server.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
      const THREE = await import('three');
      let realHookCalls = 0;
      const rtInactive = rtModM4.createSpectacleRuntime({
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
        previewFlashState: previewFlash.createPreviewFlashState(),
        renderTier: 'high',
        cues: [],
      });
      rtInactive.setTimeMapHook((ms) => { realHookCalls++; return ms + 10_000; });
      assert.equal(rtInactive.isActive(), false);
      assert.equal(rtInactive.resolveShowTimeMs(50), 50);
      rtInactive.evaluate(50, 1 / 60, false);
      assert.equal(realHookCalls, 0, `R14-M4: real inactive SpectacleRuntime must never invoke timeHook (got ${realHookCalls})`);
      rtInactive.dispose();
    }

    // 24. R11-M4: Mono 120 BPM cue starting at 750 ms with active spectacle preserves exact beat 1.5 on frame 0!
    {
      const monoSamples = new Float32Array(sr * 2);
      for (let i = 0; i < monoSamples.length; i++) monoSamples[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr);
      const monoCueTrack = {
        sampleRate: sr, numberOfChannels: 1, length: monoSamples.length, durationMs: 2000,
        channels: [monoSamples], mono: monoSamples, byteLength: monoSamples.byteLength,
      };
      const runBeatCheck = async (withSpectacle) => {
        const fx = makeMockHost();
        const firstBeats = [];
        fx.host.renderOfflineFrame = (_ms, metrics) => { firstBeats.push(metrics.musicClock?.beat ?? NaN); return true; };
        if (withSpectacle) {
          fx.host.spectacle = {
            isActive: () => true,
            snapshotSession: () => () => {},
            beginOfflineSession: () => {},
            endOfflineSession: () => {},
            prepareAudio: () => {},
            setTimeMapHook: () => {},
            prewarmGovernor: () => {},
            getBoomMixReport: () => null,
          };
        }
        await offlineExportMod.qualifyOfflineFrameSequence({
          getOfflineSessionHost: () => fx.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
          getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 2000, events: [] } }),
          getAudioSourceSpec: () => ({ kind: 'pcm', track: monoCueTrack, trackName: 'mono.wav', bpm: 120, audioOffsetMs: 750, rangeOffsetApplied: true }),
        }, { startMs: 0, durationMs: 250, fpsPreset: '30', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
        return firstBeats[0];
      };
      const beatPlain = await runBeatCheck(false);
      const beatSpec = await runBeatCheck(true);
      assert.ok(Math.abs(beatPlain - 1.5) < 1e-6, `Expected baseline beat 1.5, got ${beatPlain}`);
      assert.ok(Math.abs(beatSpec - beatPlain) < 1e-6, `R11-M4: spectacle mono up-mix must preserve beat 1.5 (got ${beatSpec})`);
    }

    // 25. R11-L1: 250 ms excerpt with 5 s stereo source where first boom fires AFTER 250 ms reports 0 mixed booms,
    //     while a 5000 ms export of the exact same scene/source mixes that boom (non-vacuous!).
    {
      const rtMod = await server.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
      const THREE = await import('three');
      const rt = rtMod.createSpectacleRuntime({
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
        previewFlashState: previewFlash.createPreviewFlashState(),
        renderTier: 'high',
        cues: [],
        timeline: { durationMs: 5000, events: [{ atMs: 0, spectacle: { starts: [{ programId: 'p-fw', offsetMs: 0 }] } }] },
      });
      await rt.prepare({
        mode: 'preview-only',
        version: 1,
        seed: 7,
        acoustics: { enabled: true, speedOfSoundMps: 343 },
        fireworkRacks: [{ id: 'r1', label: 'R1', positionM: [0, 0, -20], quaternion: [0, 0, 0, 1] }],
        programs: [{
          id: 'p-fw',
          durationMs: 5000,
          fireworkEvents: [{
            id: 's1',
            rackId: 'r1',
            family: 'peony',
            launchMs: 1200,
            burstMs: 2000,
            direction: [0, 1, 0],
            burstHeightM: 60,
            sizeM: 28,
            rgb: [1, 0.4, 0.1],
          }],
        }],
      });
      const makeFiveSecPcm = () => ({
        sampleRate: sr, numberOfChannels: 2, length: sr * 5, durationMs: 5000,
        channels: [new Float32Array(sr * 5), new Float32Array(sr * 5)],
        mono: new Float32Array(sr * 5), byteLength: sr * 5 * 12,
      });
      await rt.prepareAudio(makeFiveSecPcm(), { audioOffsetMs: 0, exportDurationMs: 250 });
      const rptShort = rt.getBoomMixReport();
      assert.equal(rptShort?.mixed, 0, `R11-L1: boom firing after 250 ms excerpt must NOT be counted as mixed (got ${rptShort?.mixed})`);
      // R12-L1: 4,500–4,750 ms excerpt (boom at 2,000 ms + ~2 s grain tail ends before 4,500 ms!) must report 0 mixed!
      rt.setTimeMapHook((mediaMs) => mediaMs + 4500);
      await rt.prepareAudio(makeFiveSecPcm(), { audioOffsetMs: 4500, exportDurationMs: 250 });
      const rptAfterTail = rt.getBoomMixReport();
      assert.equal(rptAfterTail?.mixed, 0, `R12-L1: boom whose entire tail precedes 4500–4750 ms excerpt must report 0 mixed (got ${rptAfterTail?.mixed})`);
      rt.setTimeMapHook(null);
      await rt.prepareAudio(makeFiveSecPcm(), { audioOffsetMs: 0, exportDurationMs: 5000 });
      const rptFull = rt.getBoomMixReport();
      assert.equal(rptFull?.mixed, 1, `R11-L1 non-vacuous check: full 5 s export must mix the 2000 ms boom (got ${rptFull?.mixed})`);

      // R12-L1 & R13-L1: 44.1 kHz 256 ms excerpt starting at 2,406 ms keeps exact last sample 117,394 matching full mix!
      const sr441 = 44_100;
      const make441Pcm = () => ({
        sampleRate: sr441, numberOfChannels: 2, length: sr441 * 5, durationMs: 5000,
        channels: [new Float32Array(sr441 * 5), new Float32Array(sr441 * 5)],
        mono: new Float32Array(sr441 * 5), byteLength: sr441 * 5 * 12,
      });
      const full441 = make441Pcm();
      rt.setTimeMapHook(null);
      await rt.prepareAudio(full441, { audioOffsetMs: 0, exportDurationMs: 5000 });
      const excerpt441 = make441Pcm();
      rt.setTimeMapHook((mediaMs) => mediaMs + 2406);
      await rt.prepareAudio(excerpt441, { audioOffsetMs: 2406, exportDurationMs: 256 });
      rt.setTimeMapHook(null);
      const lastEncIdx = Math.round(2.406 * sr441) + Math.round(0.256 * sr441) - 1; // 117,394
      assert.ok(full441.channels[0][lastEncIdx] !== 0, 'R13-L1 non-vacuous: full mix is non-zero at sample 117,394');
      assert.equal(excerpt441.channels[0][lastEncIdx], full441.channels[0][lastEncIdx],
        `R13-L1: 44.1 kHz excerpt must match full mix at final encoded sample ${lastEncIdx}`);

      // R12-M4: 250 MiB caller mono view passes 250 ms stereo up-mix (144 KB), then MUST fail boom-bank preflight
      // (250 MiB + 144 KB + 9.216 MB > 256 MiB) BEFORE allocating the boom bank!
      const backing250 = new ArrayBuffer(250 * 1024 * 1024);
      const view250 = new Float32Array(backing250, 0, Math.round(0.25 * sr));
      const track250 = { sampleRate: sr, numberOfChannels: 1, length: view250.length, durationMs: 250, channels: [view250], mono: view250, byteLength: view250.byteLength };
      const fxR12M4 = makeMockHost();
      fxR12M4.host.renderOfflineFrame = () => true;
      fxR12M4.host.spectacle = rt;
      await assert.rejects(
        () => offlineExportMod.qualifyOfflineFrameSequence({
          getOfflineSessionHost: () => fxR12M4.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
          getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 250, events: [] } }),
          getAudioSourceSpec: () => ({ kind: 'pcm', track: track250, trackName: '250m.wav', bpm: 120, audioOffsetMs: 0, rangeOffsetApplied: true }),
        }, { startMs: 0, durationMs: 250, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} }),
        /256 MiB/i,
        'R12-M4: 250 MiB caller backing + stereo up-mix + 9.216 MB boom bank must reject in boom preflight',
      );
      rt.dispose();
    }

    // 26. R12-M7: Tempo-only cue (`look.bpm = 90` at 1,000 ms on 120 BPM DemoScore) splits audio segments and produces
    //     exact step 14 at 2,000 ms, matching a `[1500..2000)` excerpt bit-for-bit!
    {
      const origOacM7 = globalThis.OfflineAudioContext;
      const origNodeM7 = globalThis.AudioNode;
      const origBufSrcM7 = globalThis.AudioBufferSourceNode;
      try {
        class TempoAudioNode { connect(d) { return d; } disconnect() {} }
        class TempoBufSrc extends TempoAudioNode { constructor() { super(); this.buffer = null; } start() {} stop() {} }
        const mkP = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
        globalThis.AudioNode = TempoAudioNode;
        globalThis.AudioBufferSourceNode = TempoBufSrc;
        globalThis.OfflineAudioContext = class TempoOAC {
          constructor(_c, len, rate) { this.length = len; this.sampleRate = rate; this.destination = new TempoAudioNode(); }
          createGain() { return Object.assign(new TempoAudioNode(), { gain: mkP() }); }
          createDynamicsCompressor() { return Object.assign(new TempoAudioNode(), { threshold: mkP(), knee: mkP(), ratio: mkP(), attack: mkP(), release: mkP() }); }
          createDelay() { return Object.assign(new TempoAudioNode(), { delayTime: mkP() }); }
          createBiquadFilter() { return Object.assign(new TempoAudioNode(), { type: 'lowpass', frequency: mkP(), Q: mkP() }); }
          createStereoPanner() { return Object.assign(new TempoAudioNode(), { pan: mkP() }); }
          createOscillator() { return Object.assign(new TempoAudioNode(), { type: 'sine', frequency: mkP(), detune: mkP(), start() {}, stop() {} }); }
          createBufferSource() { return new TempoBufSrc(); }
          createBuffer(ch, len, rate) { const d = new Float32Array(len); return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: () => d }; }
          async startRendering() { const d = new Float32Array(this.length); return { numberOfChannels: 2, length: this.length, sampleRate: this.sampleRate, getChannelData: () => d }; }
        };
        const tempoTimeline = { durationMs: 2000, events: [{ atMs: 1000, look: { bpm: 90 } }] };
        const runDemoTempo = async (startMs, durationMs) => {
          const fx = makeMockHost();
          const frames = [];
          fx.host.renderOfflineFrame = (nowMs, metrics) => {
            frames.push({
              tMs: startMs + nowMs,
              bpm: metrics.musicClock?.bpm,
              beat: metrics.musicClock?.beat ?? NaN,
              step: metrics.demo?.step ?? NaN,
            });
            return true;
          };
          await offlineExportMod.qualifyOfflineFrameSequence({
            getOfflineSessionHost: () => fx.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
            getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: tempoTimeline }),
            getAudioSourceSpec: () => ({ kind: 'demo', bpm: 120, volume: 0.72, trackName: 'Tempo Test' }),
          }, { startMs, durationMs, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
          return frames;
        };
        const fullFrames = await runDemoTempo(0, 2000);
        const excerptFrames = await runDemoTempo(1500, 500);
        const fullAt1500 = fullFrames.find((f) => Math.abs(f.tMs - 1500) < 1);
        const excerptAt1500 = excerptFrames[0];
        assert.ok(fullAt1500 && excerptAt1500, 'R12-M7: found matching 1500 ms frame');
        assert.equal(fullAt1500.bpm, 90, `R12-M7: full export must switch DemoScore tempo to 90 BPM after 1000 ms (got ${fullAt1500.bpm})`);
        assert.equal(excerptAt1500.bpm, 90, `R12-M7: excerpt at 1500 ms must resolve 90 BPM (got ${excerptAt1500.bpm})`);
        // At 1,500 ms: 0..1000ms @ 120 BPM = 8 steps (2 beats); 1000..1500ms @ 90 BPM = 3 steps (0.75 beats) -> total 2.75 beats (step 11)!
        assert.ok(Math.abs(fullAt1500.beat - 2.75) < 1e-4, `R12-M7: full export at 1500 ms must be at beat 2.75 / step 11 (got beat ${fullAt1500.beat})`);
        assert.ok(Math.abs(excerptAt1500.beat - fullAt1500.beat) < 1e-4, `R12-M7: excerpt beat ${excerptAt1500.beat} must match full export ${fullAt1500.beat}`);

        // R13-M5 & R14-M3: A look cue restating the ALREADY active BPM (120 -> 120) and/or ALREADY active volume
        // (0.72 -> 0.72) at 350 s must NOT split a 360 s DemoScore onto the stitched path (stays single-track <= 256 MiB!).
        let oacRenderCalls = 0;
        const PrevOac = globalThis.OfflineAudioContext;
        globalThis.OfflineAudioContext = class CountingOAC extends PrevOac {
          constructor(c, len, rate) { super(c, len, rate); oacRenderCalls++; }
          async startRendering() {
            const d = new Float32Array(1);
            return { numberOfChannels: 2, length: 1, sampleRate: this.sampleRate, getChannelData: () => d };
          }
        };
        const fxSameBpm = makeMockHost();
        fxSameBpm.host.renderOfflineFrame = () => true;
        await offlineExportMod.qualifyOfflineFrameSequence({
          getOfflineSessionHost: () => fxSameBpm.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
          getCameraTrack: () => ({
            cameraShots: [], cues: [],
            timeline: {
              durationMs: 360_000,
              events: [
                { atMs: 340_000, volume: 0.72 },
                { atMs: 350_000, volume: 0.72, look: { bpm: 120 } },
              ],
            },
          }),
          getAudioSourceSpec: () => ({ kind: 'demo', bpm: 120, volume: 0.72, trackName: 'Same BPM+Vol 360s' }),
        }, { startMs: 0, durationMs: 360_000, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
        assert.equal(oacRenderCalls, 1, `R13-M5/R14-M3: repeating current 120 BPM and/or 0.72 volume must stay single-track (1 render call, got ${oacRenderCalls})`);
      } finally {
        globalThis.OfflineAudioContext = origOacM7;
        globalThis.AudioNode = origNodeM7;
        globalThis.AudioBufferSourceNode = origBufSrcM7;
      }
    }

    // 27. R15-M1 / R15-M2 / R15-M3 / R15-M4 regression coverage
    {
      // R15-M1: 6-ch 48 kHz ADTS frames with 2 raw data blocks each (b6 = 0xfd -> 2048 samples/frame)
      const makeAdtsFrame = (len, srIdx, chCfg, rawBlocksMinus1) => {
        const f = new Uint8Array(len);
        f[0] = 0xff;
        f[1] = 0xf1; // MPEG-4, layer 0, protection_absent = 1 (7-byte header)
        f[2] = (1 << 6) | ((srIdx & 0x0f) << 2) | ((chCfg >> 2) & 0x01);
        f[3] = ((chCfg & 0x03) << 6) | ((len >> 11) & 0x03);
        f[4] = (len >> 3) & 0xff;
        f[5] = ((len & 0x07) << 5) | 0x1f;
        f[6] = 0xfc | (rawBlocksMinus1 & 0x03);
        return f;
      };
      // 4 frames x 2 raw data blocks @ 48 kHz (srIdx=3), 6 ch (chCfg=6) -> 8,192 samples/ch = 8192/48000 s
      const adts4 = new Uint8Array(4 * 32);
      for (let i = 0; i < 4; i++) adts4.set(makeAdtsFrame(32, 3, 6, 1), i * 32);
      const adtsHdr = await offlineAudioMod.probeAudioSourceHeader(adts4);
      assert.equal(adtsHdr?.numberOfChannels, 6, 'R15-M1: 6-ch ADTS detected');
      assert.ok(
        Math.abs((adtsHdr?.durationSec ?? 0) - (8192 / 48_000)) < 1e-9,
        `R15-M1: 4 frames x 2 raw data blocks must count 8192/48000 s (got ${adtsHdr?.durationSec})`,
      );
      // Clean trailing 128-byte ID3v1 'TAG' still reports exact duration
      const adtsWithId3v1 = new Uint8Array(adts4.length + 128);
      adtsWithId3v1.set(adts4, 0);
      adtsWithId3v1.set([0x54, 0x41, 0x47], adts4.length); // 'TAG'
      const adtsId3v1Hdr = await offlineAudioMod.probeAudioSourceHeader(adtsWithId3v1);
      assert.ok(
        Math.abs((adtsId3v1Hdr?.durationSec ?? 0) - (8192 / 48_000)) < 1e-9,
        `R15-M1: ADTS + trailing ID3v1 keeps exact duration (got ${adtsId3v1Hdr?.durationSec})`,
      );
      // Mid-stream ID3v2 tag after frame 2 breaks full-stream walk -> MUST omit durationSec (not return 2-frame duration!)
      const midId3 = new Uint8Array(10);
      midId3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0], 0);
      const adtsInterrupted = new Uint8Array(adts4.length + midId3.length);
      adtsInterrupted.set(adts4.subarray(0, 64), 0);
      adtsInterrupted.set(midId3, 64);
      adtsInterrupted.set(adts4.subarray(64), 64 + midId3.length);
      const adtsMidHdr = await offlineAudioMod.probeAudioSourceHeader(adtsInterrupted);
      assert.equal(adtsMidHdr?.numberOfChannels, 6, 'R15-M1: interrupted ADTS still identifies 6 ch');
      assert.equal(adtsMidHdr?.durationSec, undefined, `R15-M1: interrupted ADTS must omit durationSec (got ${adtsMidHdr?.durationSec})`);

      // R15-M2: Incidental 0xFF 0xFB inside non-MP3 payload at i > streamOff whose predicted end hits EOF returns null
      // MPEG-1 L3 128 kbps 44.1 kHz stereo (pad=0) -> frameLen = 417 bytes
      const incidental = new Uint8Array(16 + 417);
      incidental.set([0xde, 0xad, 0xbe, 0xef], 0);
      incidental.set([0xff, 0xfb, 0x90, 0x00], 16);
      assert.equal(
        offlineAudioMod.probeAudioContainerHeader(incidental, incidental.byteLength),
        null,
        'R15-M2: incidental MP3 header at offset > streamOff ending at EOF must return null',
      );
      // Two-frame MP3 where 2nd frame extends past totalSourceBytes (truncated at 417 + 4 = 421 B) returns null
      const truncTwoFrame = new Uint8Array(417 + 4);
      truncTwoFrame.set([0xff, 0xfb, 0x90, 0x00], 0);
      truncTwoFrame.set([0xff, 0xfb, 0x90, 0x00], 417);
      assert.equal(
        offlineAudioMod.probeAudioContainerHeader(truncTwoFrame, truncTwoFrame.byteLength),
        null,
        'R15-M2: confirming 2nd MP3 frame extending past EOF must return null',
      );

      // R15-M3: Stereo PCM tracks sharing left channel while right channel changes 0.25 -> 0.75 at 500 ms on a
      // volume-only cue (same volume: 1) MUST split and export 0.75 on the right channel at 750 ms!
      const sharedL = new Float32Array(sr);
      sharedL.fill(0.1);
      const rightA = new Float32Array(sr);
      rightA.fill(0.25);
      const rightB = new Float32Array(sr);
      rightB.fill(0.75);
      const monoA = new Float32Array(sr);
      monoA.fill(0.175);
      const trackA = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [sharedL, rightA], mono: monoA, byteLength: sr * 12 };
      const trackB = { sampleRate: sr, numberOfChannels: 2, length: sr, durationMs: 1000, channels: [sharedL, rightB], mono: monoA, byteLength: sr * 12 };
      const fxR15M3 = makeMockHost();
      let exportedR15M3 = null;
      fxR15M3.host.renderOfflineFrame = () => true;
      fxR15M3.host.spectacle = {
        isActive: () => true,
        snapshotSession() { return {}; },
        restoreSession() {},
        beginOfflineSession() {},
        endOfflineSession() {},
        setTimeMapHook() {},
        prewarmGovernor() {},
        async prepareAudio(t) { exportedR15M3 = t; },
      };
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR15M3.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getCameraTrack: () => ({ cameraShots: [], cues: [], timeline: { durationMs: 1000, events: [{ atMs: 500, volume: 1 }] } }),
        getAudioSourceSpec: (atMs = 0) => ({
          kind: 'pcm',
          track: atMs >= 500 ? trackB : trackA,
          trackName: 'SharedLeftStereo',
          bpm: 120,
          volume: 1,
          audioOffsetMs: 0,
        }),
      }, { startMs: 0, durationMs: 1000, fpsPreset: '24', width: 64, height: 36, includeAudio: true, onPreEncodeFrame: () => {} });
      assert.ok(exportedR15M3, 'R15-M3: stitched stereo PCM captured');
      const idx750 = Math.round(0.75 * sr);
      assert.ok(
        Math.abs(exportedR15M3.channels[1][idx750] - 0.75) < 1e-5,
        `R15-M3: right channel at 750 ms must reflect trackB (0.75), got ${exportedR15M3.channels[1][idx750]}`,
      );

      // R15-M4: Clearing spectacle after frame 0 (frame 0 mapped to 10 s) realigns BOTH cue time AND engine `elapsed`
      // immediately before drawing on frame 1 to ~0.041667 s (NOT 10.041667 s)!
      const fxR15M4 = makeMockHost();
      let specActive = true;
      fxR15M4.host.spectacle = {
        isActive: () => specActive,
        resolveShowTimeMs: (ms) => ms + 10_000,
        snapshotSession() { return {}; },
        restoreSession() {},
        beginOfflineSession() {},
        endOfflineSession() {},
        setTimeMapHook() {},
        prewarmGovernor() {},
      };
      const r15M4Log = [];
      fxR15M4.host.renderOfflineFrame = (_nowMs, _audio, dtSec) => {
        r15M4Log.push({ preElapsed: fxR15M4.host.elapsed, dtSec });
        fxR15M4.host.elapsed += Math.min(0.08, Math.max(0, dtSec));
        return true;
      };
      const showTimesR15M4 = [];
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR15M4.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getAudioSourceSpec: () => ({ kind: 'none' }),
        applyShowStateAtMs: (showMs) => { showTimesR15M4.push(showMs); },
      }, {
        startMs: 0,
        durationMs: 250, // 6 frames @ 24 fps (0, 41.667, 83.333 ms, ...)
        fpsPreset: '24',
        width: 64,
        height: 36,
        includeAudio: false,
        onPreEncodeFrame: () => { if (r15M4Log.length === 1) specActive = false; },
      });
      assert.ok(r15M4Log.length >= 3, `R15-M4: expected >= 3 frames, got ${r15M4Log.length}`);
      assert.ok(Math.abs(showTimesR15M4[0] - 10_000) < 0.01, `R15-M4: frame 0 showMs === 10000 (got ${showTimesR15M4[0]})`);
      assert.ok(Math.abs(showTimesR15M4[1] - (1000 / 24)) < 0.01, `R15-M4: frame 1 showMs === 41.667 ms (got ${showTimesR15M4[1]})`);
      assert.ok(
        Math.abs(r15M4Log[1].preElapsed - (1 / 24)) < 1e-4,
        `R15-M4: frame 1 engine elapsed must realign to 0.041667 s after spectacle clear (got ${r15M4Log[1].preElapsed})`,
      );
      assert.ok(
        Math.abs(r15M4Log[2].preElapsed - (1 / 24)) < 1e-4 && Math.abs(r15M4Log[2].dtSec - (1 / 24)) < 1e-4,
        `R15-M4: frame 2 resumes normal 1/24 s stepping from 0.041667 s (got preElapsed=${r15M4Log[2].preElapsed}, dt=${r15M4Log[2].dtSec})`,
      );

      // R16-M1: 4-frame MP3 (MPEG-1 L3 128 kbps 48 kHz = 384 B/frame, 24 ms/frame = 96 ms total) with an ID3v2 tag
      // inserted AFTER frame 1 MUST omit `durationSec` (NOT resume at frame 2 and return partial 72 ms suffix)!
      const makeMp3Frame48k = () => {
        const f = new Uint8Array(384); // floor(144 * 128000 / 48000) = 384 B, 1152 samples = 24 ms
        f.set([0xff, 0xfb, 0x94, 0x00], 0); // MPEG-1, Layer 3, 128 kbps, 48 kHz, stereo
        return f;
      };
      const mp3FourClean = new Uint8Array(384 * 4);
      for (let i = 0; i < 4; i++) mp3FourClean.set(makeMp3Frame48k(), i * 384);
      const mp3CleanHdr = await offlineAudioMod.probeAudioSourceHeader(mp3FourClean);
      assert.equal(mp3CleanHdr?.numberOfChannels, 2);
      assert.ok(
        Math.abs((mp3CleanHdr?.durationSec ?? 0) - 0.096) < 1e-9,
        `R16-M1 clean 4-frame MP3 expected 96 ms, got ${mp3CleanHdr?.durationSec}`,
      );
      const mp3TagAfterFrame1 = new Uint8Array(384 * 4 + midId3.length);
      mp3TagAfterFrame1.set(mp3FourClean.subarray(0, 384), 0);
      mp3TagAfterFrame1.set(midId3, 384);
      mp3TagAfterFrame1.set(mp3FourClean.subarray(384), 384 + midId3.length);
      const mp3InterruptedHdr = await offlineAudioMod.probeAudioSourceHeader(mp3TagAfterFrame1);
      assert.equal(mp3InterruptedHdr?.numberOfChannels, 2, 'R16-M1: interrupted MP3 still detects 2 ch');
      assert.equal(
        mp3InterruptedHdr?.durationSec,
        undefined,
        `R16-M1: MP3 with ID3v2 tag after frame 1 must omit durationSec (got ${mp3InterruptedHdr?.durationSec})`,
      );

      // R16-M2: Clearing a SMALL 20 ms spectacle offset after frame 0 @ 24 fps must draw frame 1 at elapsed 41.667 ms
      // and frame 2 at elapsed 83.333 ms (NOT 83.333 ms and 125.000 ms)!
      const fxR16M2 = makeMockHost();
      let specActiveSmall = true;
      fxR16M2.host.spectacle = {
        isActive: () => specActiveSmall,
        resolveShowTimeMs: (ms) => ms + 20,
        snapshotSession() { return {}; },
        restoreSession() {},
        beginOfflineSession() {},
        endOfflineSession() {},
        setTimeMapHook() {},
        prewarmGovernor() {},
      };
      const drawElapsedR16M2 = [];
      fxR16M2.host.renderOfflineFrame = (_nowMs, _audio, dtSec) => {
        // Mirror StageEngine.ts:8149 (`this.elapsed += Math.min(0.08, Math.max(0, dtSec))`) BEFORE drawing!
        fxR16M2.host.elapsed += Math.min(0.08, Math.max(0, dtSec));
        drawElapsedR16M2.push(fxR16M2.host.elapsed);
        return true;
      };
      const showTimesR16M2 = [];
      await offlineExportMod.qualifyOfflineFrameSequence({
        getOfflineSessionHost: () => fxR16M2.host, getStillHost: () => stillHost, getLiveInputBlockingReason: () => null,
        getAudioSourceSpec: () => ({ kind: 'none' }),
        applyShowStateAtMs: (showMs) => { showTimesR16M2.push(showMs); },
      }, {
        startMs: 0,
        durationMs: 250,
        fpsPreset: '24',
        width: 64,
        height: 36,
        includeAudio: false,
        onPreEncodeFrame: () => { if (drawElapsedR16M2.length === 1) specActiveSmall = false; },
      });
      assert.ok(Math.abs(showTimesR16M2[1] - (1000 / 24)) < 0.01);
      assert.ok(
        Math.abs(drawElapsedR16M2[1] - (1 / 24)) < 1e-4,
        `R16-M2: frame 1 draw elapsed must equal 41.667 ms after clearing 20 ms offset (got ${(drawElapsedR16M2[1] * 1000).toFixed(3)} ms)`,
      );
      assert.ok(
        Math.abs(drawElapsedR16M2[2] - (2 / 24)) < 1e-4,
        `R16-M2: frame 2 draw elapsed must equal 83.333 ms (got ${(drawElapsedR16M2[2] * 1000).toFixed(3)} ms)`,
      );
    }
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
      'cameraLerpActive',
      'orbitAuto',
      'fitCameraOnResize',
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
