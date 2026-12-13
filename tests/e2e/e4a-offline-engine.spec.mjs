import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function waitStudioReady(page) {
  await expect.poll(
    () => page.evaluate(() => Boolean(
      window.stageforgeProbe?.renderOfflineFrame
      && window.stageforgeProbe?.getOfflineSessionHost
      && window.stageforgeProbe?.loadOfflineAudioKit,
    )),
    POLL,
  ).toBe(true);
}

test('E4a pure-JS OfflineFftAnalyzer matches Chromium AnalyserNode within ±1 bin at 48 kHz & 44.1 kHz (with gain) and DemoScore is repeatable (<= 1 LSB FFT bin, < 1e-4 PCM)', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  const parity = await page.evaluate(async () => {
    const { audio } = await window.stageforgeProbe.loadOfflineAudioKit();

    const checkParityAtSampleRate = async (sr, gainValue) => {
      const durationSec = 0.5;
      const totalSamples = Math.round(sr * durationSec);

      // Synthesize a deterministic multi-tone fixture (bass + mid + high harmonics).
      const left = new Float32Array(totalSamples);
      const right = new Float32Array(totalSamples);
      for (let i = 0; i < totalSamples; i++) {
        const t = i / sr;
        const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3 * t);
        const l = env * (
          0.18 * Math.sin(2 * Math.PI * 93.75 * t)
          + 0.12 * Math.sin(2 * Math.PI * 468.75 * t)
          + 0.08 * Math.sin(2 * Math.PI * 3750 * t)
        );
        const r = env * (
          0.16 * Math.sin(2 * Math.PI * 93.75 * t + 0.2)
          + 0.10 * Math.sin(2 * Math.PI * 937.5 * t)
          + 0.06 * Math.sin(2 * Math.PI * 3750 * t)
        );
        left[i] = l;
        right[i] = r;
      }

      // 1. Capture live Chromium GainNode -> AnalyserNode byte bins on OfflineAudioContext at exact quantum boundaries.
      const checkSamples = [2048, 4096, 8192, 12288, 16384];
      const runChromiumAnalyser = async (smoothing) => {
        const ctx = new OfflineAudioContext(2, totalSamples, sr);
        const buf = ctx.createBuffer(2, totalSamples, sr);
        buf.copyToChannel(left, 0);
        buf.copyToChannel(right, 1);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const gain = ctx.createGain();
        gain.gain.value = gainValue;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = smoothing;
        analyser.minDecibels = -100;
        analyser.maxDecibels = -30;
        src.connect(gain);
        gain.connect(analyser);
        analyser.connect(ctx.destination);
        src.start(0);

        const captured = [];
        for (const s of checkSamples) {
          ctx.suspend(s / sr).then(() => {
            const out = new Uint8Array(analyser.frequencyBinCount);
            analyser.getByteFrequencyData(out);
            captured.push(Array.from(out));
            void ctx.resume();
          });
        }
        await ctx.startRendering();
        return captured;
      };

      const liveNoSmooth = await runChromiumAnalyser(0);
      const liveSmooth = await runChromiumAnalyser(0.78);

      // 2. Run pure-JS OfflineFftAnalyzer over the exact same PCM, sample positions, and volume gain.
      const pcm = audio.createOfflinePcmTrackFromChannels([left, right], sr);
      const jsNoSmooth = new audio.OfflineFftAnalyzer();
      const jsSmooth = new audio.OfflineFftAnalyzer();

      let maxDiffNoSmooth = 0;
      let maxDiffSmooth = 0;
      let maxDiffInfo = null;
      for (let idx = 0; idx < checkSamples.length; idx++) {
        const s = checkSamples[idx];
        const b0 = jsNoSmooth.analyzeWindow(pcm.mono, s, 0, gainValue);
        const b1 = jsSmooth.analyzeWindow(pcm.mono, s, 0.78, gainValue);
        for (let k = 0; k < 256; k++) {
          const d0 = Math.abs(b0[k] - liveNoSmooth[idx][k]);
          if (d0 > maxDiffNoSmooth) {
            maxDiffNoSmooth = d0;
            maxDiffInfo = { sr, gainValue, mode: 'noSmooth', sample: s, bin: k, js: b0[k], live: liveNoSmooth[idx][k] };
          }
          const d1 = Math.abs(b1[k] - liveSmooth[idx][k]);
          if (d1 > maxDiffSmooth) {
            maxDiffSmooth = d1;
            if (d1 > maxDiffNoSmooth) {
              maxDiffInfo = { sr, gainValue, mode: 'smooth', sample: s, bin: k, js: b1[k], live: liveSmooth[idx][k] };
            }
          }
        }
      }
      return { maxDiffNoSmooth, maxDiffSmooth, maxDiffInfo };
    };

    // Check both 48 kHz (unity gain) and 44.1 kHz (file default 0.72 gain, closing M3 & M4).
    const sr48 = await checkParityAtSampleRate(48_000, 1.0);
    const sr44 = await checkParityAtSampleRate(44_100, 0.72);

    // 3. Verify DemoScore offline render determinism across two independent runs
    // (0 FFT bin diff and < 1e-4 PCM diff across runs).
    const demoA = await audio.renderDemoScoreOffline({ durationMs: 2500, bpm: 128, startStep: 128, volume: 0.75 });
    const demoB = await audio.renderDemoScoreOffline({ durationMs: 2500, bpm: 128, startStep: 128, volume: 0.75 });
    let maxDemoDiff = 0;
    let rmsSum = 0;
    for (let i = 0; i < demoA.length; i++) {
      const dl = Math.abs(demoA.channels[0][i] - demoB.channels[0][i]);
      const dr = Math.abs(demoA.channels[1][i] - demoB.channels[1][i]);
      if (dl > maxDemoDiff) maxDemoDiff = dl;
      if (dr > maxDemoDiff) maxDemoDiff = dr;
      rmsSum += demoA.mono[i] * demoA.mono[i];
    }
    const demoRms = Math.sqrt(rmsSum / demoA.length);
    const fftA = new audio.OfflineFftAnalyzer();
    const fftB = new audio.OfflineFftAnalyzer();
    let maxDemoBinDiff = 0;
    for (let frame = 0; frame < 60; frame++) {
      const endSample = Math.floor(((frame * 1000) / 60 / 1000) * demoA.sampleRate);
      const bA = fftA.analyzeWindow(demoA.mono, endSample, 0.78);
      const bB = fftB.analyzeWindow(demoB.mono, endSample, 0.78);
      for (let k = 0; k < 256; k++) {
        const d = Math.abs(bA[k] - bB[k]);
        if (d > maxDemoBinDiff) maxDemoBinDiff = d;
      }
    }

    return {
      sr48,
      sr44,
      demoLength: demoA.length,
      maxDemoDiff,
      maxDemoBinDiff,
      demoRms,
    };
  });

  expect(parity.sr48.maxDiffNoSmooth, `48k noSmooth: ${JSON.stringify(parity.sr48.maxDiffInfo)}`).toBeLessThanOrEqual(1);
  expect(parity.sr48.maxDiffSmooth, `48k smooth: ${JSON.stringify(parity.sr48.maxDiffInfo)}`).toBeLessThanOrEqual(1);
  expect(parity.sr44.maxDiffNoSmooth, `44.1k@0.72 noSmooth: ${JSON.stringify(parity.sr44.maxDiffInfo)}`).toBeLessThanOrEqual(1);
  expect(parity.sr44.maxDiffSmooth, `44.1k@0.72 smooth: ${JSON.stringify(parity.sr44.maxDiffInfo)}`).toBeLessThanOrEqual(1);
  expect(parity.demoLength).toBeGreaterThan(100_000);
  expect(parity.demoRms).toBeGreaterThan(0.01);
  expect(parity.maxDemoDiff).toBeLessThan(1e-4);
  expect(parity.maxDemoBinDiff).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('E4a OfflineRenderSession locks <= 3 Hz flash governor on media clock, suppresses armed DMX & full-rate strobe, preserves standby, and repeats deterministically (H2/M1/M5) @safety', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.renderStats().gearMeshes)).toBeGreaterThan(0);

  const result = await page.evaluate(async () => {
    const { clock, session: sessionMod } = await window.stageforgeProbe.loadOfflineAudioKit();
    const host = window.stageforgeProbe.getOfflineSessionHost();

    // Let initial boot async preloads & live rAF run briefly before Run 1 so Run 1 and Run 2
    // compare identical loaded renderer pipelines (still exercising real live-uptime isolation!).
    host.standby = false;
    const mockDmx = window.stageforgeProbe.armMockDmxListenerForTest();
    await new Promise((r) => setTimeout(r, 500));
    const dmxFramesBeforeSession = mockDmx.getCount();
    window.stageforgeProbe.setFullRateStrobeForTest(true);
    const fullRateBefore = window.stageforgeProbe.getFullRateStrobeForTest();
    host.standby = true;

    const silentAudio = {
      playing: false,
      source: 'none',
      trackName: 'Offline Test',
      energy: 0,
      bass: 0,
      mid: 0,
      high: 0,
      beat: false,
      beatPulse: 0,
      drop: false,
      spectrum: new Float32Array(32),
    };

    const readMaxLensLuminance = () => {
      const units = window.stageforgeProbe.blinderLensPixels();
      let maxLum = 0;
      for (const u of units) {
        for (const l of u.lenses) {
          if (l.luminance > maxLum) maxLum = l.luminance;
        }
      }
      return maxLum;
    };

    const runStrobeSweep = (durationMs) => {
      const offlineClock = new clock.OfflineClock(durationMs, clock.OFFLINE_FPS_PRESETS['30']);
      const sess = sessionMod.beginOfflineRenderSession(host);
      const gearDuring = window.stageforgeProbe.renderStats().gearMeshes;
      const fullRateDuring = window.stageforgeProbe.getFullRateStrobeForTest();
      const dmxArmedDuring = window.stageforgeProbe.dmxArmed();
      const seqBefore = window.stageforgeProbe.controlLoopHealth().seq;
      const dmxCountBefore = mockDmx.getCount();
      const governedSamples = [];
      const pixelSamples = [];
      let renderedCount = 0;

      try {
        while (!offlineClock.done) {
          const tick = offlineClock.next();
          // Drive a rapid 10 Hz strobe (alternating blinderLevel 0 <-> 1 every 50 ms on media clock).
          const strobeOn = Math.floor(tick.nowMs / 50) % 2 === 0;
          window.stageforgeProbe.patchShowState({
            masterDimmer: 1,
            blinderLevel: strobeOn ? 1 : 0,
            strobeRate: 1,
            beamIntensity: 0.6,
            washIntensity: 0.5,
          });
          const rendered = sess.renderFrame(tick.nowMs, silentAudio, tick.dtSec);
          if (rendered) renderedCount++;
          governedSamples.push({
            tMs: tick.nowMs,
            level: host.previewFlashState.blinderGov.delivered,
          });
          // Sample real rendered WebGL blinder lens pixel luminance on key early frames (0, 3, 6, 9, 12)
          // to verify actual GPU pixel response and cross-session pixel repeatability.
          if (tick.frameIndex < 15 && tick.frameIndex % 3 === 0) {
            pixelSamples.push(readMaxLensLuminance());
          }
        }
        const seqAfter = window.stageforgeProbe.controlLoopHealth().seq;
        const dmxCountAfter = mockDmx.getCount();
        return {
          totalFrames: offlineClock.totalFrames,
          gearDuring,
          renderedCount,
          fullRateDuring,
          dmxArmedDuring,
          seqDelta: seqAfter - seqBefore,
          dmxFramesDuring: dmxCountAfter - dmxCountBefore,
          governedSamples,
          pixelSamples,
        };
      } finally {
        sess.end();
      }
    };

    const run1 = runStrobeSweep(2000);
    const standbyAfterRun1 = host.standby;
    const dmxListenerAfterEnd = host.dmxFrameListener !== undefined;
    const dmxArmedAfterRun1 = window.stageforgeProbe.dmxArmed();
    const dmxLiveAfterRun1 = window.stageforgeProbe.dmxLive();
    const dmxCountAfterRun1 = mockDmx.getCount();

    // Let live preview run for 200 ms between sessions to prove H2 isolation from prior live uptime
    // AND prove end() never re-arms DMX even once live ticks resume.
    host.standby = false;
    await new Promise((r) => setTimeout(r, 200));
    const dmxFramesAfterEnd = mockDmx.getCount() - dmxCountAfterRun1;
    const run2 = runStrobeSweep(500);

    // Count rising+falling transitions and peak governed blinder output (positive control M5).
    let maxGovernedBlinder = 0;
    const transitions = [];
    let state = run1.governedSamples[0]?.level > 0.35 ? 1 : 0;
    for (let i = 0; i < run1.governedSamples.length; i++) {
      const v = run1.governedSamples[i].level;
      if (v > maxGovernedBlinder) maxGovernedBlinder = v;
      if (i > 0) {
        const next = v > 0.35 ? 1 : v < 0.15 ? 0 : state;
        if (next !== state) {
          transitions.push(run1.governedSamples[i].tMs);
          state = next;
        }
      }
    }
    let maxFlashesInAny1sWindow = 0;
    for (let i = 0; i < transitions.length; i++) {
      let j = i;
      while (j < transitions.length && transitions[j] - transitions[i] < 1000) j++;
      const flashes = Math.ceil((j - i) / 2);
      if (flashes > maxFlashesInAny1sWindow) maxFlashesInAny1sWindow = flashes;
    }

    let maxGovernedRunDiff = 0;
    for (let i = 0; i < run2.governedSamples.length; i++) {
      const diff = Math.abs(run1.governedSamples[i].level - run2.governedSamples[i].level);
      if (diff > maxGovernedRunDiff) maxGovernedRunDiff = diff;
    }
    let maxLensLuminance = 0;
    let maxPixelRunDiff = 0;
    for (let i = 0; i < run2.pixelSamples.length; i++) {
      if (run1.pixelSamples[i] > maxLensLuminance) maxLensLuminance = run1.pixelSamples[i];
      const diff = Math.abs(run1.pixelSamples[i] - run2.pixelSamples[i]);
      if (diff > maxPixelRunDiff) maxPixelRunDiff = diff;
    }

    return {
      dmxFramesBeforeSession,
      fullRateBefore,
      totalFrames: run1.totalFrames,
      gearDuring: run1.gearDuring,
      renderedCount: run1.renderedCount,
      fullRateDuring: run1.fullRateDuring,
      dmxArmedDuring: run1.dmxArmedDuring,
      seqDelta: run1.seqDelta,
      dmxFramesDuring: run1.dmxFramesDuring,
      dmxFramesAfterEnd,
      standbyAfterRun1,
      dmxListenerAfterEnd,
      dmxArmedAfterRun1,
      dmxLiveAfterRun1,
      maxGovernedBlinder,
      maxLensLuminance,
      transitionCount: transitions.length,
      maxFlashesInAny1sWindow,
      maxGovernedRunDiff,
      maxPixelRunDiff,
      run1Pixels: run1.pixelSamples,
      run2Pixels: run2.pixelSamples,
    };
  });

  // Positive preconditions (proving live DMX callbacks + full-rate strobe were actually active before interlock).
  expect(result.dmxFramesBeforeSession).toBeGreaterThan(0);
  expect(result.fullRateBefore).toBe(true);
  // Session interlock & suppression.
  expect(result.totalFrames).toBe(60);
  expect(result.gearDuring).toBe(0);
  expect(result.renderedCount).toBe(60);
  expect(result.fullRateDuring).toBe(false);
  expect(result.dmxArmedDuring).toBe(false);
  expect(result.seqDelta).toBe(0);
  expect(result.dmxFramesDuring).toBe(0);
  // Post-session standby restoration without ever re-arming DMX (even after live rAF resumes).
  expect(result.standbyAfterRun1).toBe(true);
  expect(result.dmxListenerAfterEnd).toBe(false);
  expect(result.dmxArmedAfterRun1).toBe(false);
  expect(result.dmxLiveAfterRun1).toBe(false);
  expect(result.dmxFramesAfterEnd).toBe(0);
  // Positive luminance control (governed blinder + rendered WebGL pixels) + <= 3 Hz governor enforcement.
  expect(result.maxGovernedBlinder).toBeGreaterThan(0.5);
  expect(result.maxLensLuminance).toBeGreaterThan(0.4);
  expect(result.transitionCount).toBeGreaterThanOrEqual(2);
  expect(result.maxFlashesInAny1sWindow).toBeLessThanOrEqual(3);
  // H2 repeatability across separate live-uptime sessions.
  expect(result.maxGovernedRunDiff).toBeLessThan(1e-6);
  expect(
    result.maxPixelRunDiff,
    `run1=${JSON.stringify(result.run1Pixels)} run2=${JSON.stringify(result.run2Pixels)}`,
  ).toBeLessThan(0.02);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.renderStats().gearMeshes)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('E4a OfflineRenderSession keeps custom LED video strictly paused across mid-session patchShowState / syncScreenPlayback calls (QA Round 2 M-A)', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  const videoB64 = (await readFile(new URL('../fixtures/transport.webm', import.meta.url))).toString('base64');

  const result = await page.evaluate(async (b64) => {
    const { session: sessionMod } = await window.stageforgeProbe.loadOfflineAudioKit();
    const host = window.stageforgeProbe.getOfflineSessionHost();

    // Load the real fixture WebM video onto StageEngine's main LED wall.
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));

    try {
      host.standby = false;
      window.stageforgeProbe.patchShowState({
        led: {
          enabled: true,
          visualMode: 'custom',
          customMediaUrl: blobUrl,
          customMediaType: 'video',
          brightness: 0.9,
        },
      });

      // Wait until StageEngine creates and starts playing the real customVideoEl.
      const deadline = performance.now() + 8000;
      while (performance.now() < deadline) {
        if (host.customVideoEl && host.customVideoEl.readyState >= 2 && !host.customVideoEl.paused) break;
        await new Promise((r) => setTimeout(r, 30));
      }
      const video = host.customVideoEl;
      if (!video) throw new Error('customVideoEl failed to load fixture transport.webm');
      const playingBeforeSession = !video.paused;

      // Spy on video.play() so any wall-clock restart during the offline session is caught immediately!
      let playCallsDuringSession = 0;
      const origPlay = video.play.bind(video);
      video.play = (...args) => {
        playCallsDuringSession++;
        return origPlay(...args);
      };

      const silentAudio = {
        playing: false,
        source: 'none',
        trackName: 'Video Guard Test',
        energy: 0,
        bass: 0,
        mid: 0,
        high: 0,
        beat: false,
        beatPulse: 0,
        drop: false,
        spectrum: new Float32Array(32),
      };

      const sess = sessionMod.beginOfflineRenderSession(host);
      const pausedAfterBegin = video.paused;
      let pausedAfterMidSessionPatch = true;
      const offlineFlagDuring = host.offlineSession;
      let playCallsBeforeEnd = 0;
      try {
        // Call patchShowState BETWEEN offline frames (when offlineAudio === null!), triggering
        // StageEngine.setShowState -> syncScreenPlayback() directly (exact M-A regression vector).
        for (let i = 0; i < 4; i++) {
          window.stageforgeProbe.patchShowState({
            masterDimmer: 1,
            blinderLevel: i % 2 === 0 ? 1 : 0,
          });
          if (!video.paused) pausedAfterMidSessionPatch = false;
          sess.renderFrame(i * (1000 / 30), silentAudio, 1 / 30);
          if (!video.paused) pausedAfterMidSessionPatch = false;
        }
        playCallsBeforeEnd = playCallsDuringSession;
      } finally {
        sess.end();
      }

      const playCallsOnEnd = playCallsDuringSession - playCallsBeforeEnd;
      const offlineFlagAfter = host.offlineSession;
      video.play = origPlay;
      // Clean up LED media so browser closes cleanly.
      window.stageforgeProbe.patchShowState({
        led: { enabled: true, visualMode: 'spectrum', customMediaUrl: null, customMediaType: null },
      });

      return {
        playingBeforeSession,
        pausedAfterBegin,
        pausedAfterMidSessionPatch,
        playCallsBeforeEnd,
        playCallsOnEnd,
        offlineFlagDuring,
        offlineFlagAfter,
      };
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }, videoB64);

  expect(result.playingBeforeSession).toBe(true);
  expect(result.offlineFlagDuring).toBe(true);
  expect(result.pausedAfterBegin).toBe(true);
  expect(result.pausedAfterMidSessionPatch).toBe(true);
  expect(result.playCallsBeforeEnd).toBe(0);
  expect(result.playCallsOnEnd).toBe(1);
  expect(result.offlineFlagAfter).toBe(false);
  expect(errors).toEqual([]);
});
