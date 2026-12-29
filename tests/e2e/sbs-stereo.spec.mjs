import { expect, test } from '../support/browser-source-test.mjs';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const pollOpts = { timeout: 20_000 };

async function bootCinemaShow(page) {
  await installFakeWebXr(page, { supported: false });
  await page.goto('/xr-show.html?probe&no-sw&show=signal-tower');
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe?.read()?.ready === true),
    pollOpts,
  ).toBe(true);
  await page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => {
      const s = window.stageforgeXrShowProbe?.read();
      return Boolean(s && s.mode === 'cinema' && s.orientationFadeComplete);
    }),
    pollOpts,
  ).toBe(true);
}

test('B4: default-off Spatial Audio + dismissible hint, CinemaLookInput drag, Half/Full SBS direct stereo with L/R disparity PNG, and matched dual-eye DOM overlays', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
    if (/WARNING:\s+0:|warning X\d+/i.test(msg.text())) errors.push(`Shader warning: ${msg.text()}`);
  });

  await bootCinemaShow(page);

  // 1. Spatial Audio is strictly default OFF; one-time hint is visible and dismissible without starting audio processing.
  const initial = await page.evaluate(() => window.stageforgeXrShowProbe.read());
  expect(initial.spatialAudioEnabled).toBe(false);
  expect(initial.audioExtensionActive).toBe(false);
  expect(initial.sbsMode).toBe('off');
  await expect(page.getByTestId('xr-spatial-hint')).toBeVisible();
  await expect(page.getByTestId('xr-spatial-hint')).toContainText('Headphones? Turn on Spatial Audio');

  await page.getByTestId('xr-spatial-hint-dismiss').click();
  await expect(page.getByTestId('xr-spatial-hint')).toHaveCount(0);
  const afterDismiss = await page.evaluate(() => window.stageforgeXrShowProbe.read());
  expect(afterDismiss.spatialHintDismissed).toBe(true);
  expect(afterDismiss.spatialAudioEnabled).toBe(false);
  expect(afterDismiss.audioExtensionActive).toBe(false);

  // Turn Spatial Audio ON -> verify bounded IR, single extension active, Crowd Bed default OFF then <= -14 dB when enabled.
  await page.getByRole('button', { name: 'SPATIAL: OFF', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.read().audioExtensionActive),
    pollOpts,
  ).toBe(true);
  const spatialOn = await page.evaluate(() => window.stageforgeXrShowProbe.read());
  expect(spatialOn.spatialAudioEnabled).toBe(true);
  expect(spatialOn.spatialAudio).not.toBeNull();
  expect(spatialOn.spatialAudio.irBytes).toBeGreaterThan(0);
  expect(spatialOn.spatialAudio.irBytes).toBeLessThanOrEqual(614_400);
  expect(spatialOn.spatialAudio.rt60Seconds).toBeLessThanOrEqual(1.6);
  expect(spatialOn.spatialAudio.crowdBedEnabled).toBe(false);

  await page.getByTestId('xr-crowd-bed-toggle').click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.read().spatialAudio?.crowdBedEnabled),
    pollOpts,
  ).toBe(true);
  const crowdOn = await page.evaluate(() => window.stageforgeXrShowProbe.read());
  expect(crowdOn.spatialAudio.crowdBedGain).toBeLessThanOrEqual(0.201);

  // Turn Spatial Audio OFF -> cleanly detaches extension and disposes IR.
  await page.getByRole('button', { name: 'SPATIAL: ON', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.read().audioExtensionActive),
    pollOpts,
  ).toBe(false);
  expect((await page.evaluate(() => window.stageforgeXrShowProbe.read())).spatialAudio).toBeNull();

  // 1b. Real Chromium OfflineAudioContext DSP verification: Butterworth Q-in-dB response, unit-L2 reverb gain, and compressor headroom!
  const dspCheck = await page.evaluate(async () => {
    const mod = await window.stageforgeXrShowProbe.loadSpatialPaModule();
    const sr = 48_000;
    const offline = new OfflineAudioContext(2, sr, sr);
    const lpf = offline.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = mod.SPATIAL_PA_CROSSOVER_HZ;
    lpf.Q.value = mod.SPATIAL_PA_BUTTERWORTH_Q_DB;
    const hpf = offline.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = mod.SPATIAL_PA_CROSSOVER_HZ;
    hpf.Q.value = mod.SPATIAL_PA_BUTTERWORTH_Q_DB;
    const freqs = new Float32Array([120]);
    const lpMag = new Float32Array(1);
    const hpMag = new Float32Array(1);
    const phase = new Float32Array(1);
    lpf.getFrequencyResponse(freqs, lpMag, phase);
    hpf.getFrequencyResponse(freqs, hpMag, phase);

    const rig = {
      name: 'DSP Check', venue: 'arena', stageWidth: 22, stageDepth: 11, stageHeight: 1.5,
      ledWall: { enabled: false, width: 10, height: 5, curved: false, sideWings: false },
      audioRig: { lineArrays: true, subWall: true, subCount: 8, djBooth: false, crowdDensity: 0 },
      trussPods: [], floorFx: [],
    };
    const graph = new mod.SpatialPaGraph(offline, rig, { isXr: true, crowdBed: false });
    graph.updateListenerPose({ x: 0, y: 1.65, z: 18 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }, 0);
    const srcBuf = offline.createBuffer(2, Math.floor(sr * 0.5), sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = srcBuf.getChannelData(ch);
      for (let i = 0; i < d.length; i++) {
        d[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr) + 0.2 * Math.sin((2 * Math.PI * 80 * i) / sr);
      }
    }
    const src = offline.createBufferSource();
    src.buffer = srcBuf;
    src.connect(graph.input);
    graph.output.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const outL = rendered.getChannelData(0);
    const outR = rendered.getChannelData(1);
    let peak = 0;
    let bodySq = 0;
    let tailSq = 0;
    let nonFinite = 0;
    for (let i = 0; i < outL.length; i++) {
      const l = outL[i], r = outR[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) { nonFinite++; continue; }
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      if (i >= 4800 && i < 20000) bodySq += l * l + r * r;
      if (i >= 28000 && i < 44000) tailSq += l * l + r * r;
    }
    const bodyRms = Math.sqrt(bodySq / (2 * 15200));
    const tailRms = Math.sqrt(tailSq / (2 * 16000));
    graph.dispose();
    return { lp120: lpMag[0], hp120: hpMag[0], peak, bodyRms, tailRms, nonFinite };
  });
  expect(dspCheck.nonFinite).toBe(0);
  expect(dspCheck.lp120).toBeCloseTo(Math.SQRT1_2, 2);
  expect(dspCheck.hp120).toBeCloseTo(Math.SQRT1_2, 2);
  expect(dspCheck.peak).toBeGreaterThan(0.05);
  expect(dspCheck.peak).toBeLessThan(0.85);
  expect(dspCheck.tailRms).toBeGreaterThan(0.0005);
  expect(dspCheck.tailRms).toBeLessThan(dspCheck.bodyRms * 0.65);

  // 2. Lazy CinemaLookInput: ignores drags starting inside HUD, updates look on open stage canvas drag, resets on RESET VIEW.
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook.loaded),
    pollOpts,
  ).toBe(true);
  const hudBox = await page.getByTestId('xr-hud').boundingBox();
  expect(hudBox).not.toBeNull();
  await page.mouse.move(hudBox.x + hudBox.width * 0.5, hudBox.y + 18);
  await page.mouse.down();
  await page.mouse.move(hudBox.x + hudBox.width * 0.5 + 120, hudBox.y + 18, { steps: 4 });
  await page.mouse.up();
  const afterHudDrag = await page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook);
  expect(afterHudDrag.yawRad).toBe(0);
  expect(afterHudDrag.pitchOffsetRad).toBe(0);

  await page.mouse.move(640, 220);
  await page.mouse.down();
  await page.mouse.move(500, 150, { steps: 6 });
  await page.mouse.up();
  const afterStageDrag = await page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook);
  expect(Math.abs(afterStageDrag.yawRad)).toBeGreaterThan(0.15);
  expect(Math.abs(afterStageDrag.pitchOffsetRad)).toBeGreaterThan(0.05);

  await page.getByRole('button', { name: 'RESET VIEW', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => {
      const lk = window.stageforgeXrShowProbe.read().cinemaLook;
      return Math.abs(lk.yawRad) < 1e-4 && Math.abs(lk.pitchOffsetRad) < 1e-4;
    }),
    pollOpts,
  ).toBe(true);

  // Jump to a bright active section so both stereo eyes contain rich stage geometry and beams.
  await page.evaluate(() => window.stageforgeXrShowProbe.jumpToSection(5));

  // 3. Half SBS (1920x1080) -> matched dual-eye DOM overlays + per-eye counters + 1 control tick/pair.
  await page.evaluate(() => window.stageforgeXrShowProbe.setSbsMode('half'));
  await expect(page.getByTestId('xr-sbs-overlays')).toBeVisible();
  await expect(page.locator('#xr-hud-sbs-l')).toBeVisible();
  await expect(page.locator('#xr-hud-sbs-r')).toBeVisible();

  await expect.poll(
    () => page.evaluate(() => (window.stageforgeXrShowProbe.sbsStats()?.frames ?? 0) >= 3),
    pollOpts,
  ).toBe(true);

  const halfSnap = await page.evaluate(() => {
    const canvas = document.querySelector('.xr-viewport canvas');
    return {
      canvasWidth: canvas?.width ?? 0,
      canvasHeight: canvas?.height ?? 0,
      stats: window.stageforgeXrShowProbe.sbsStats(),
      duplicateIds: (() => {
        const seen = new Set();
        const dups = [];
        for (const el of document.querySelectorAll('[id]')) {
          if (seen.has(el.id)) dups.push(el.id);
          seen.add(el.id);
        }
        return dups;
      })(),
      focusableInHiddenEye: Array.from(
        document.querySelectorAll('[data-sbs-eye="right"] button'),
      ).filter((el) => el.tabIndex >= 0).length,
    };
  });
  expect(halfSnap.duplicateIds).toEqual([]);
  expect(halfSnap.focusableInHiddenEye).toBe(0);
  expect(halfSnap.stats.withinBudget).toBe(true);
  expect(halfSnap.canvasWidth).toBe(1920);
  expect(halfSnap.canvasHeight).toBe(1080);
  expect(halfSnap.stats.mode).toBe('half');
  expect(halfSnap.stats.eyeWidth).toBe(960);
  expect(halfSnap.stats.eyeHeight).toBe(1080);
  expect(halfSnap.stats.opticalAspect).toBeCloseTo(16 / 9, 5);
  expect(halfSnap.stats.pixelRatio).toBe(1);
  expect(halfSnap.stats.leftCalls).toBeGreaterThan(0);
  expect(halfSnap.stats.rightCalls).toBeGreaterThan(0);
  expect(halfSnap.stats.leftCalls).toBeLessThanOrEqual(165);
  expect(halfSnap.stats.rightCalls).toBeLessThanOrEqual(165);
  expect(halfSnap.stats.leftTriangles).toBeLessThanOrEqual(420_000);
  expect(halfSnap.stats.rightTriangles).toBeLessThanOrEqual(420_000);

  // Clicking a shared handler in the right-eye overlay updates BOTH eyes synchronously.
  await page.locator('#xr-ctl-vignette-sbs-r').click();
  await expect(page.locator('#xr-vignette-sbs-l')).toBeVisible();
  await expect(page.locator('#xr-vignette-sbs-r')).toBeVisible();
  await page.locator('#xr-ctl-vignette-sbs-l').click();
  await expect(page.locator('#xr-vignette-sbs-l')).toHaveCount(0);
  await expect(page.locator('#xr-vignette-sbs-r')).toHaveCount(0);

  // 4. Full SBS (3840x1080) -> verify 1 control tick per stereo pair + real L/R stereo disparity PNG!
  await page.evaluate(() => window.stageforgeXrShowProbe.setSbsMode('full'));
  await expect.poll(
    () => page.evaluate(() => {
      const c = document.querySelector('.xr-viewport canvas');
      const s = window.stageforgeXrShowProbe.sbsStats();
      return c?.width === 3840 && c?.height === 1080 && s?.mode === 'full' && (s?.frames ?? 0) >= 5;
    }),
    pollOpts,
  ).toBe(true);

  const tickCheck = await page.evaluate(async () => {
    const startFrames = window.stageforgeXrShowProbe.sbsStats().frames;
    const startSeq = window.stageforgeXrShowProbe.controlLoopSeq();
    await new Promise((resolve) => {
      const check = () => {
        if (window.stageforgeXrShowProbe.sbsStats().frames >= startFrames + 4) resolve();
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
    const endStats = window.stageforgeXrShowProbe.sbsStats();
    const endSeq = window.stageforgeXrShowProbe.controlLoopSeq();
    return {
      framesDelta: endStats.frames - startFrames,
      seqDelta: endSeq - startSeq,
      stats: endStats,
    };
  });
  expect(tickCheck.framesDelta).toBeGreaterThanOrEqual(4);
  expect(tickCheck.seqDelta).toBe(tickCheck.framesDelta);
  expect(tickCheck.stats.opticalAspect).toBeCloseTo(16 / 9, 5);
  expect(tickCheck.stats.leftCalls).toBeLessThanOrEqual(165);
  expect(tickCheck.stats.rightCalls).toBeLessThanOrEqual(165);
  expect(tickCheck.stats.leftTriangles).toBeLessThanOrEqual(420_000);
  expect(tickCheck.stats.rightTriangles).toBeLessThanOrEqual(420_000);

  // Hide HUD briefly so we measure pure unobstructed Left vs Right eye disparity pixels from the real composited PNG.
  await page.locator('#xr-ctl-hide-hud-sbs-l').click();
  await expect(page.locator('#xr-hud-sbs-l')).toHaveCount(0);
  // Main drop starts at about 142 s. Sample after its transition and use
  // fresh stereo frames so CPU load cannot pick the dark transition frame.
  const beforeCapture = await page.evaluate(() => {
    const show = window.stageforgeXrShowProbe;
    show.seekToSeconds(145);
    return show.sbsStats().frames;
  });
  await expect.poll(() => page.evaluate(frame => {
    const show = window.stageforgeXrShowProbe;
    const status = show.read();
    return status.sectionLabel === 'Main drop' && status.timeSeconds >= 145
      && show.sbsStats().frames >= frame + 2;
  }, beforeCapture), pollOpts).toBe(true);
  const sbsPng = await page.locator('.xr-viewport canvas').screenshot({
    path: testInfo.outputPath('sbs-full-3840x1080-pair.png'),
  });
  const disparity = await page.evaluate(async (base64) => {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const w = bmp.width;
    const h = bmp.height;
    const halfW = Math.floor(w / 2);
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const img = ctx.getImageData(0, 0, w, h).data;
    let total = 0;
    let leftLit = 0;
    let rightLit = 0;
    let diffPixels = 0;
    let leftSum = 0;
    let rightSum = 0;
    // Sample every 2nd pixel in the stage area (skip bottom 12% where SHOW HUD tab sits).
    const maxY = Math.floor(h * 0.85);
    for (let y = 0; y < maxY; y += 2) {
      for (let x = 0; x < halfW; x += 2) {
        const li = (y * w + x) * 4;
        const ri = (y * w + (x + halfW)) * 4;
        const lr = img[li], lg = img[li + 1], lb = img[li + 2];
        const rr = img[ri], rg = img[ri + 1], rb = img[ri + 2];
        const lLum = lr + lg + lb;
        const rLum = rr + rg + rb;
        total++;
        leftSum += lLum;
        rightSum += rLum;
        if (lLum > 30) leftLit++;
        if (rLum > 30) rightLit++;
        if (Math.abs(lr - rr) + Math.abs(lg - rg) + Math.abs(lb - rb) > 15) diffPixels++;
      }
    }
    return {
      width: w,
      height: h,
      leftLitRatio: leftLit / Math.max(1, total),
      rightLitRatio: rightLit / Math.max(1, total),
      disparityRatio: diffPixels / Math.max(1, total),
      lumBalance: Math.abs(leftSum - rightSum) / Math.max(1, leftSum + rightSum),
    };
  }, sbsPng.toString('base64'));
  expect(disparity.leftLitRatio).toBeGreaterThan(0.05);
  expect(disparity.rightLitRatio).toBeGreaterThan(0.05);
  expect(disparity.disparityRatio).toBeGreaterThan(0.01);
  expect(disparity.lumBalance).toBeLessThan(0.25);

  // Restore mono Cinema cleanly when SBS turns off.
  await page.evaluate(() => window.stageforgeXrShowProbe.setSbsMode('off'));
  await expect(page.getByTestId('xr-sbs-overlays')).toHaveCount(0);
  await expect.poll(
    () => page.evaluate(() => {
      const c = document.querySelector('.xr-viewport canvas');
      return window.stageforgeXrShowProbe.read().sbsMode === 'off' && (c?.width ?? 0) < 3840;
    }),
    pollOpts,
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('B4: 3840x1080 Full SBS direct stereo hardware benchmark stays inside per-eye ceilings @serial-perf', async ({ page }, testInfo) => {
  await bootCinemaShow(page);
  await page.evaluate(() => window.stageforgeXrShowProbe.jumpToSection(5));
  await page.evaluate(() => window.stageforgeXrShowProbe.setSbsMode('full'));
  await expect.poll(
    () => page.evaluate(() => {
      const c = document.querySelector('.xr-viewport canvas');
      const s = window.stageforgeXrShowProbe.sbsStats();
      return c?.width === 3840 && c?.height === 1080 && (s?.frames ?? 0) >= 6;
    }),
    pollOpts,
  ).toBe(true);

  const bench = await page.evaluate(async () => {
    const startFrames = window.stageforgeXrShowProbe.sbsStats().frames;
    const startSeq = window.stageforgeXrShowProbe.controlLoopSeq();
    const frameTimesMs = [];
    let peakLeftCalls = 0;
    let peakRightCalls = 0;
    let peakLeftTris = 0;
    let peakRightTris = 0;
    let lastTs = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        frameTimesMs.push(now - lastTs);
        lastTs = now;
        const st = window.stageforgeXrShowProbe.sbsStats();
        if (st) {
          peakLeftCalls = Math.max(peakLeftCalls, st.leftCalls);
          peakRightCalls = Math.max(peakRightCalls, st.rightCalls);
          peakLeftTris = Math.max(peakLeftTris, st.leftTriangles);
          peakRightTris = Math.max(peakRightTris, st.rightTriangles);
        }
        if (frameTimesMs.length >= 60) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const endStats = window.stageforgeXrShowProbe.sbsStats();
    const endSeq = window.stageforgeXrShowProbe.controlLoopSeq();
    const sorted = [...frameTimesMs].sort((a, b) => a - b);
    const pct = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
    return {
      width: endStats.width,
      height: endStats.height,
      eyeWidth: endStats.eyeWidth,
      eyeHeight: endStats.eyeHeight,
      opticalAspect: endStats.opticalAspect,
      framesDelta: endStats.frames - startFrames,
      seqDelta: endSeq - startSeq,
      peakLeftCalls,
      peakRightCalls,
      peakLeftTris,
      peakRightTris,
      frameTimeP50Ms: Number(pct(0.50).toFixed(3)),
      frameTimeP95Ms: Number(pct(0.95).toFixed(3)),
    };
  });

  await testInfo.attach('sbs-3840x1080-serial-perf.json', {
    contentType: 'application/json',
    body: Buffer.from(JSON.stringify(bench, null, 2)),
  });

  expect(bench.width).toBe(3840);
  expect(bench.height).toBe(1080);
  expect(bench.opticalAspect).toBeCloseTo(16 / 9, 5);
  expect(bench.framesDelta).toBeGreaterThanOrEqual(20);
  expect(bench.seqDelta).toBe(bench.framesDelta);
  expect(bench.peakLeftCalls).toBeGreaterThan(0);
  expect(bench.peakRightCalls).toBeGreaterThan(0);
  expect(bench.peakLeftCalls).toBeLessThanOrEqual(165);
  expect(bench.peakRightCalls).toBeLessThanOrEqual(165);
  expect(bench.peakLeftTris).toBeLessThanOrEqual(420_000);
  expect(bench.peakRightTris).toBeLessThanOrEqual(420_000);
  expect(bench.frameTimeP95Ms).toBeLessThan(65);
});

test('Sprint 194: deferred Spatial PA connection failure clears HUD state with zero pageerror and allows clean retry', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await bootCinemaShow(page);
  await page.evaluate(() => {
    const origConnect = AudioNode.prototype.connect;
    window.__armSpatialFail = false;
    window.__spatialFailOnceDone = false;
    AudioNode.prototype.connect = function (dest, ...rest) {
      // Fail once when XrShowAudio connects its AnalyserNode to SpatialPaGraph.input (a GainNode).
      if (window.__armSpatialFail && this instanceof AnalyserNode && dest instanceof GainNode) {
        window.__armSpatialFail = false;
        window.__spatialFailOnceDone = true;
        throw new Error('simulated spatial PA connect failure');
      }
      return origConnect.call(this, dest, ...rest);
    };
  });

  await page.getByTestId('xr-spatial-hint-dismiss').click();
  await page.evaluate(() => { window.__armSpatialFail = true; });
  await page.getByRole('button', { name: 'SPATIAL: OFF', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => window.__spatialFailOnceDone),
    pollOpts,
  ).toBe(true);
  await expect.poll(
    () => page.evaluate(() => {
      const s = window.stageforgeXrShowProbe.read();
      return {
        enabled: s.spatialAudioEnabled,
        active: s.audioExtensionActive,
        crowd: s.crowdBedEnabled,
        hasNotice: String(s.spatialAudioNotice ?? '').includes('Spatial audio unavailable'),
      };
    }),
    pollOpts,
  ).toEqual({ enabled: false, active: false, crowd: false, hasNotice: true });

  await expect(page.getByTestId('xr-spatial-notice')).toBeVisible();
  await expect(page.getByTestId('xr-spatial-notice')).toContainText('Spatial audio unavailable');

  const failTime = await page.evaluate(() => {
    const s = window.stageforgeXrShowProbe.read();
    return { audioState: s.audioState, timeSeconds: s.timeSeconds };
  });
  expect(failTime.audioState).toBe('playing');
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.read().timeSeconds),
    pollOpts,
  ).toBeGreaterThan(failTime.timeSeconds);

  // Retry succeeds cleanly and clears the spatial audio failure notice
  await page.getByRole('button', { name: 'SPATIAL: OFF', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => {
      const s = window.stageforgeXrShowProbe.read();
      return {
        enabled: s.spatialAudioEnabled,
        active: s.audioExtensionActive,
        spatialAudioNotice: s.spatialAudioNotice,
      };
    }),
    pollOpts,
  ).toEqual({ enabled: true, active: true, spatialAudioNotice: '' });
  await expect(page.getByTestId('xr-spatial-notice')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Sprint 195: real multi-touch CDP pinch on Cinema canvas dollies forward without losing Touch 1', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await bootCinemaShow(page);
  const canvasBox = await page.locator('.xr-show.is-cinema .xr-viewport canvas').boundingBox();
  expect(canvasBox).toBeTruthy();
  const cx = canvasBox.x + canvasBox.width * 0.5;
  const cy = canvasBox.y + canvasBox.height * 0.35;

  const before = await page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook.walkOffset);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: cx - 40, y: cy, id: 1 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: cx - 40, y: cy, id: 1 },
      { x: cx + 40, y: cy, id: 2 },
    ],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { x: cx - 120, y: cy, id: 1 },
      { x: cx + 120, y: cy, id: 2 },
    ],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  await cdp.detach();

  await expect.poll(
    () => page.evaluate(() => {
      const w = window.stageforgeXrShowProbe.read().cinemaLook.walkOffset;
      return Math.hypot(w.x, w.y, w.z);
    }),
    pollOpts,
  ).toBeGreaterThan(1);
  const after = await page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook.walkOffset);
  expect(after.z).toBeLessThan(before.z - 0.5);
  expect(errors).toEqual([]);
});
