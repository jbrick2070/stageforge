import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { analyzeRollingFlashRate } from '../../src/engine/renderProbe.ts';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

// Match the look-sheet hardware backend on Windows. D3D11 can round
// consecutive frozen-frame readbacks differently by one RGB code value.
const useVulkan = process.platform === 'win32' && process.env.PW_HARDWARE === '1';
const flagshipTest = useVulkan ? test.extend({
  launchOptions: [async ({ launchOptions }, use) => {
    // Keep WebCodecs on software encode for this Vulkan pixel comparison.
    await use({
      ...launchOptions,
      args: [...(launchOptions.args ?? []), '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-accelerated-video-encode'],
    });
  }, { scope: 'worker' }],
}) : test;

function syntheticSkyc(n = 8) {
  const lights = Buffer.from([0x0c, 3, 0x04, 255, 160, 40, 25, 0x06, 25, 0x0d, 0x00]).toString('base64');
  const show = {
    version: 1,
    swarm: {
      drones: Array.from({ length: n }, (_, i) => ({
        type: 'generic',
        settings: {
          name: `Drone ${i + 1}`,
          trajectory: { version: 1, takeoffTime: 0, points: [[0, [i * 3, 0, 0], []], [5, [i * 3, 0, 20], [[i * 3, 0, 6], [i * 3, 0, 14]]]] },
          lights: { version: 1, data: lights },
        },
      })),
    },
  };
  return Buffer.from(zipSync({ 'show.json': strToU8(JSON.stringify(show)) }));
}

/**
 * Sprint F6 — Outdoor Lagoon Waterfront Venue, Blank Lagoon Canvas (Planet Coaster authoring sandbox),
 * 360 s / 5-Act Flagship Show ("Lagoon Nocturne"), unified Studio UI, Walk-in-VR stereo WebXR budget
 * qualification (<= 159 calls / <= 401,920 tris per eye), FL4 exact blackout, FL11 far clip 690 m <-> 220 m,
 * FL12 shader program stability + 0 new lights, EL8 <= 256 MiB at 4K, and deterministic 60 fps double render.
 */
const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function openStudio(page, url = '/?probe&no-sw') {
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(url);
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.getOfflineSessionHost?.())), POLL).toBe(true);
}

const fixtureButtons = (page) => page.getByTestId('spectacle-fixture-list').locator('[data-testid^="spectacle-fixture-"]');

test('F6 Blank Lagoon Canvas: Planet Coaster authoring, category filter, timeline sequence, Undo/Redo, farClipM 690 m', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  await openStudio(page);

  // Open Spectacle tab and launch Blank Lagoon Canvas sandbox
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('spectacle-launch-blank-lagoon')).toBeVisible(POLL);
  await page.getByTestId('spectacle-launch-blank-lagoon').click();

  await expect.poll(() => page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const stats = engine.spectacle?.getStats?.();
    return {
      hasVenue: Boolean(stats?.subsystems?.includes('venue')),
      far: Math.round(engine.camera.far),
      fixtures: stats?.fixtures ?? -1,
    };
  }), POLL).toEqual({ hasVenue: true, far: 690, fixtures: 0 });

  // Place custom fountain & firework rack, filter by category, add a program and sequence on unified timeline
  await page.getByTestId('spectacle-add-fountain').click();
  await expect(fixtureButtons(page)).toHaveCount(1, POLL);
  await page.getByTestId('spectacle-add-rack').click();
  await expect(fixtureButtons(page)).toHaveCount(2, POLL);

  // Category filter tabs (All | Fountains | Fireworks)
  await page.getByTestId('spectacle-filter-fountain').click();
  await expect(fixtureButtons(page)).toHaveCount(1, POLL);
  await page.getByTestId('spectacle-filter-fireworkRack').click();
  await expect(fixtureButtons(page)).toHaveCount(1, POLL);
  await page.getByTestId('spectacle-filter-all').click();
  await expect(fixtureButtons(page)).toHaveCount(2, POLL);

  // Author a reusable program and cue it on the unified Show Timeline
  await page.getByTestId('spectacle-add-program').click();
  await page.getByTestId('spectacle-at-seconds').fill('12');
  await page.getByTestId('spectacle-add-to-timeline').click();
  await expect(page.getByTestId('spectacle-seq-12000')).toBeVisible(POLL);

  // Undo & Redo cleanly revert and re-apply timeline binding + placed fixtures
  const undoBtn = page.getByRole('button', { name: /^Undo/ }).first();
  const redoBtn = page.getByRole('button', { name: /^Redo/ }).first();
  await undoBtn.click();
  await expect(page.getByTestId('spectacle-seq-12000')).toHaveCount(0, POLL);
  await redoBtn.click();
  await expect(page.getByTestId('spectacle-seq-12000')).toBeVisible(POLL);

  // Toggle Lagoon Waterfront OFF restores camera far clip back to 220 m, then Undo restores 690 m
  await page.getByTestId('spectacle-toggle-lagoon').click();
  await expect.poll(() => page.evaluate(() => Math.round(window.stageforgeProbe.getOfflineSessionHost().camera.far)), POLL).toBe(220);
  await undoBtn.click();
  await expect.poll(() => page.evaluate(() => Math.round(window.stageforgeProbe.getOfflineSessionHost().camera.far)), POLL).toBe(690);

  expect(errors).toEqual([]);
});

flagshipTest('F6 Flagship Lagoon Nocturne (360 s): 5 acts render, FL4 blackout = 0, FL11 farClip 690<->220, FL12 0 shader compiles & 0 new lights, EL8 <= 256 MiB at 4K, double 60 fps deterministic + <= 3 Hz flash @safety', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openStudio(page);
  if (useVulkan) {
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.graphicsProbe()?.debugRenderer))
      .toMatch(/^(?!.*SwiftShader).*Vulkan/i);
  }

  const baselineState = await page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    let lights = 0;
    engine.scene.traverse((o) => { if (o.isLight) lights++; });
    return { far: Math.round(engine.camera.far), lights };
  });
  expect(baselineState.far).toBe(220);

  // Open Lagoon Nocturne through the real Show Files dialog
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await expect(page.getByTestId('show-files-open-lagoon-nocturne')).toBeVisible(POLL);
  await page.getByTestId('show-files-open-lagoon-nocturne').click();

  // Wait for runtime + Lagoon venue + all 4 spectacle subsystems to finish preparing
  await expect.poll(() => page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    if (!engine.spectacle) return null;
    await engine.spectacle.ready();
    const s = engine.spectacle.getStats();
    return {
      rigName: window.stageforgeProbe.rig().name,
      far: Math.round(engine.camera.far),
      subsystems: [...s.subsystems].sort(),
      fixtures: s.fixtures,
    };
  }), POLL).toEqual({
    rigName: 'Lagoon Nocturne',
    far: 690,
    subsystems: ['drones', 'fireworks', 'flames', 'fountains', 'venue'],
    fixtures: 108,
  });

  // Verify 5 acts render non-black, shader program count delta === 0 across act switches (FL12), 0 new lights in spectacle group,
  // and exact 0 readPixels blackout at 359 s & operator blackout (FL4).
  const actAudit = await page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const renderer = engine.renderer;
    const gl = renderer.getContext();
    const runtime = engine.spectacle;
    await runtime.ready();

    // Zero THREE.Light instances inside the entire spectacle root (FL12)
    let spectacleLights = 0;
    runtime.getGroup().traverse((o) => { if (o.isLight) spectacleLights++; });

    // Frame the full Lagoon vista (barge + fountains + flames + castle + sky)
    window.stageforgeProbe.setCameraPose([0, 14, 48], [0, 16, -42], 54);
    const cam = engine.camera;

    const readSpectacleSum = () => {
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.render(runtime.getGroup(), cam);
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      renderer.setRenderTarget(prev);
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
      return sum;
    };

    const actSamples = [15_000, 95_000, 165_000, 240_000, 320_000];
    // Warm up every act once so each subsystem's shader program compiles once on first draw
    for (const ms of actSamples) {
      runtime.evaluate(ms, 1 / 60, false);
      readSpectacleSum();
    }
    const programsBefore = renderer.info.programs?.length ?? 0;

    // Switch back and forth across all 5 acts: zero new shader compiles (FL12)
    const actSums = [];
    for (const ms of [...actSamples, 15_000, 320_000]) {
      runtime.evaluate(ms, 1 / 60, false);
      actSums.push({ ms, sum: readSpectacleSum(), gain: runtime.getStats().governorGain });
    }
    const programsAfter = renderer.info.programs?.length ?? 0;

    // FL4 / H1: operator blackout at peak Act 5 finale, final show blackout at 359 s, AND master = 0 with dark = false -> exact 0 pixels!
    runtime.evaluate(320_000, 1 / 60, true);
    const blackoutAct5 = readSpectacleSum();
    runtime.evaluate(359_000, 1 / 60, true);
    const blackoutFinale = readSpectacleSum();
    engine.spectacleMaster = 0;
    runtime.evaluate(320_000, 1 / 60, false);
    const blackoutMasterZero = readSpectacleSum();
    engine.spectacleMaster = 1;

    // H3 & H2: Immediately after opening Lagoon Nocturne (WITHOUT pressing Play and with ZERO hostOverrides!),
    // run production `runOfflineExport` on the Act 5 finale window (`282–283.5 s`, capturing firework booms after 282.8 s)
    // and verify (1) audioMode !== 'none' & boomMixReport.mixed > 0, AND (2) bit-identical pre-encode RGBA SHA-256 frames
    // between `runOfflineExport({ includeAudio: true, onPreEncodeFrame })` and `qualifyOfflineFrameSequence({ includeAudio: true })`.
    const { offlineExport } = await window.stageforgeProbe.loadOfflineExportKit();
    const exportPreEncodeHashes = [];
    const prodFinaleExport = await window.stageforgeProbe.runOfflineExportForTest({
      resolution: '720p',
      fpsPreset: '60',
      startMs: 282_000,
      durationMs: 1_500,
      showTitle: 'Lagoon Nocturne',
      includeAudio: true,
      useShowCameraTrack: true,
      destination: 'memory-blob',
      skipAutoDownload: true,
      onPreEncodeFrame: async ({ frameIndex, pixels }) => {
        if (frameIndex % 15 === 0) {
          const digest = await crypto.subtle.digest('SHA-256', pixels);
          exportPreEncodeHashes.push(Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''));
        }
      },
    });

    const qualPreEncodeHashes = [];
    const qualHost = window.stageforgeProbe.createOfflineExportHostForTest();
    const qualFinaleSeq = await offlineExport.qualifyOfflineFrameSequence(qualHost, {
      resolutionPreset: '720p',
      width: 1280,
      height: 720,
      startMs: 282_000,
      durationMs: 1_500,
      fpsPreset: '60',
      includeAudio: true,
      useShowCameraTrack: true,
      onPreEncodeFrame: async ({ frameIndex, pixels }) => {
        if (frameIndex % 15 === 0) {
          const digest = await crypto.subtle.digest('SHA-256', pixels);
          qualPreEncodeHashes.push(Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''));
        }
      },
    });

    // Double consecutive production offline render-session qualification + canonical 8x8 luminance flash capture (`L1`)
    const captureProdOfflinePass = async (collectFlash) => {
      const host = window.stageforgeProbe.createOfflineExportHostForTest();
      const hashes = [];
      let nonZeroCount = 0;
      const COLS = 8;
      const ROWS = 8;
      const CELLS = COLS * ROWS;
      const lut = new Float64Array(256);
      for (let i = 0; i < 256; i++) {
        const c = i / 255;
        lut[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      }
      const flashSamples = [];
      await offlineExport.qualifyOfflineFrameSequence(host, {
        durationMs: 1000,
        fpsPreset: '60',
        width: 160,
        height: 90,
        includeAudio: true,
        useShowCameraTrack: true,
        onPreEncodeFrame: async ({ frameIndex, nowMs, width, height, pixels }) => {
          if (frameIndex % 5 === 0) {
            const digest = await crypto.subtle.digest('SHA-256', pixels);
            hashes.push(Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(''));
            for (let i = 0; i < pixels.length; i += 4) {
              if (pixels[i] | pixels[i + 1] | pixels[i + 2]) { nonZeroCount++; break; }
            }
          }
          if (collectFlash) {
            const sumR = new Float64Array(CELLS);
            const sumG = new Float64Array(CELLS);
            const sumB = new Float64Array(CELLS);
            const counts = new Uint32Array(CELLS);
            let tR = 0, tG = 0, tB = 0;
            for (let y = 0; y < height; y++) {
              const cy = Math.min(ROWS - 1, Math.floor(((height - 1 - y) * ROWS) / height));
              const rowOff = y * width * 4;
              for (let x = 0; x < width; x++) {
                const cx = Math.min(COLS - 1, Math.floor((x * COLS) / width));
                const idx = rowOff + x * 4;
                const r = lut[pixels[idx]], g = lut[pixels[idx + 1]], b = lut[pixels[idx + 2]];
                const cell = cy * COLS + cx;
                sumR[cell] += r; sumG[cell] += g; sumB[cell] += b; counts[cell]++;
                tR += r; tG += g; tB += b;
              }
            }
            const mk = (r, g, b) => {
              const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              const s = r + g + b;
              return { y, r, g, b, redRatio: s > 1e-6 ? r / s : 0, redMetric: Math.max(0, (r - g - b) * 320) };
            };
            const cells = Array.from({ length: CELLS }, (_, c) => {
              const n = Math.max(1, counts[c]);
              return mk(sumR[c] / n, sumG[c] / n, sumB[c] / n);
            });
            flashSamples.push({
              timeMs: nowMs,
              grid: { cols: COLS, rows: ROWS, whole: mk(tR / (width * height), tG / (width * height), tB / (width * height)), cells },
            });
          }
        },
      });
      return { hashes, nonZeroCount, flashSamples };
    };
    const pass1 = await captureProdOfflinePass(true);
    const pass2 = await captureProdOfflinePass(false);

    // Verify authored cue-final-blackout at 358,000 ms produces exact 0,0,0 pixels across the COMPLETE full scene
    // via the production offline session and take look (no forced dark flag!).
    const { session } = await window.stageforgeProbe.loadOfflineAudioKit();
    const hostAuthored = window.stageforgeProbe.createOfflineExportHostForTest();
    await hostAuthored.prepareSpectacleReady();
    const offSess = session.beginOfflineRenderSession(engine);
    const takeVisuals = offlineExport.beginOfflineTakeVisuals(hostAuthored.getTakeVisuals());
    let authoredBlackoutSum = -1;
    try {
      takeVisuals.apply(359_000);
      const silent = {
        bass: 0, mid: 0, high: 0, energy: 0, peak: 0, beat: false, beatPhase: 0, bpm: 120,
        source: 'none', playing: false, trackName: 'Blackout Check',
      };
      offSess.renderFrame(359_000, silent, 1 / 60);
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      authoredBlackoutSum = 0;
      for (let i = 0; i < px.length; i += 4) authoredBlackoutSum += px[i] + px[i + 1] + px[i + 2];
    } finally {
      takeVisuals.restore();
      offSess.end();
    }

    return {
      spectacleLights,
      programsDelta: programsAfter - programsBefore,
      actSums,
      blackoutAct5,
      blackoutFinale,
      blackoutMasterZero,
      authoredBlackoutSum,
      prodFinaleExport: {
        canceled: prodFinaleExport.canceled,
        audioMode: prodFinaleExport.audioMode,
        frameCount: prodFinaleExport.frameCount,
        totalBytes: prodFinaleExport.totalBytes,
        boomMixed: prodFinaleExport.boomMixReport?.mixed ?? 0,
      },
      qualFinaleAudioKind: qualFinaleSeq.audioKind,
      qualFinaleBoomMixed: qualFinaleSeq.boomMixReport?.mixed ?? 0,
      exportPreEncodeHashes,
      qualPreEncodeHashes,
      pass1FlashSamples: pass1.flashSamples,
      pass1Hashes: pass1.hashes,
      pass2Hashes: pass2.hashes,
      pass1NonZero: pass1.nonZeroCount,
    };
  });

  expect(actAudit.spectacleLights).toBe(0);
  expect(actAudit.programsDelta).toBe(0);
  for (const s of actAudit.actSums) {
    expect(s.sum, `Act sample at ${s.ms} ms must render non-black pixels`).toBeGreaterThan(0);
  }
  expect(actAudit.blackoutAct5).toBe(0);
  expect(actAudit.blackoutFinale).toBe(0);
  expect(actAudit.blackoutMasterZero).toBe(0);
  expect(actAudit.authoredBlackoutSum).toBe(0);
  // H3: exporting immediately after opening Lagoon Nocturne without pressing Play includes authored score + finale booms
  expect(actAudit.prodFinaleExport.canceled).toBe(false);
  expect(actAudit.prodFinaleExport.audioMode).not.toBe('none');
  expect(actAudit.prodFinaleExport.frameCount).toBe(90);
  expect(actAudit.prodFinaleExport.totalBytes).toBeGreaterThan(10_000);
  expect(actAudit.prodFinaleExport.boomMixed).toBeGreaterThan(0);
  expect(actAudit.qualFinaleAudioKind).toBe('demo');
  expect(actAudit.qualFinaleBoomMixed).toBeGreaterThan(0);
  // H2: production runOfflineExport pre-encode frames match qualifyOfflineFrameSequence bit-for-bit with audio ON
  expect(actAudit.exportPreEncodeHashes.length).toBe(6);
  expect(actAudit.exportPreEncodeHashes).toEqual(actAudit.qualPreEncodeHashes);
  // L1 / R4-L3: canonical `analyzeRollingFlashRate` (monotonic extrema + general + red + whole-frame <= 3 Hz)
  const canonicalFlash = analyzeRollingFlashRate(actAudit.pass1FlashSamples);
  expect(canonicalFlash.maxGeneralFlashesPerSec).toBeLessThanOrEqual(3);
  expect(canonicalFlash.maxRedFlashesPerSec).toBeLessThanOrEqual(3);
  expect(canonicalFlash.maxWholeFrameFlashesPerSec).toBeLessThanOrEqual(3);
  expect(actAudit.pass1NonZero).toBeGreaterThan(0);
  expect(actAudit.pass1Hashes).toEqual(actAudit.pass2Hashes);

  // M6: Chapter jump button routes through Studio seekTake, updating playhead, active cue, and Director View camera!
  await page.evaluate(() => window.stageforgeProbe.setDirectorView(true));
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('spectacle-chapter-280000')).toBeVisible(POLL);
  await page.getByTestId('spectacle-chapter-280000').click();
  await expect.poll(() => page.evaluate(() => ({
    timeMs: window.stageforgeProbe.takeState().timeMs,
    cueId: window.stageforgeProbe.activeCueId(),
    activeShotId: window.stageforgeProbe.cameraTrackState().director.activeShotId,
  })), POLL).toEqual({
    timeMs: 280_000,
    cueId: 'cue-act5-grand-finale',
    activeShotId: 'shot-finale-panorama',
  });
  // Close Spectacle drawer so the viewport canvas sizes cleanly to exact 3840x2160 (`M12`)
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();

  // EL8 render-target audit at exact 4K (3840x2160 drawingBufferSize — `M12`):
  // - Balanced reports real legacy EffectComposer RT bytes (> 0) and Wave F adds 0 RTs (verified against non-spectacle rig below).
  // - Cinematic enforces the EL8 <= 256 MiB offscreen RT budget at 4K.
  await page.setViewportSize({ width: 3840, height: 2160 });
  await expect.poll(
    () => page.evaluate(() => {
      const sz = window.stageforgeProbe.graphicsProbe().drawingBufferSize;
      return Boolean(sz && sz.width >= 3000 && sz.height >= 1800);
    }),
    POLL,
  ).toBe(true);
  const pad4k = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().drawingBufferSize);
  const chromeW = Math.max(0, 3840 - (pad4k?.width ?? 0));
  const chromeH = Math.max(0, 2160 - (pad4k?.height ?? 0));
  if (chromeW > 0 || chromeH > 0) {
    await page.setViewportSize({ width: 3840 + chromeW, height: 2160 + chromeH });
    await expect.poll(
      () => page.evaluate(() => {
        const sz = window.stageforgeProbe.graphicsProbe().drawingBufferSize;
        return Boolean(sz && Math.abs(sz.width - 3840) <= 2 && Math.abs(sz.height - 2160) <= 2);
      }),
      POLL,
    ).toBe(true);
  }
  await page.evaluate(() => {
    window.stageforgeProbe.setRenderSettings({
      qualityPreset: 'balanced',
      depthFx: false,
      contactAo: false,
      heroShadows: false,
    });
  });
  await page.waitForTimeout(200);
  const balancedLagoonRt = await page.evaluate(() => {
    const gp = window.stageforgeProbe.graphicsProbe();
    return {
      rtBytes: gp.resources?.renderTargetBytesEstimate ?? 0,
      w: gp.drawingBufferSize?.width ?? 0,
      h: gp.drawingBufferSize?.height ?? 0,
    };
  });
  expect(Math.abs(balancedLagoonRt.w - 3840)).toBeLessThanOrEqual(2);
  expect(Math.abs(balancedLagoonRt.h - 2160)).toBeLessThanOrEqual(2);
  expect(balancedLagoonRt.rtBytes).toBeGreaterThan(0);

  await page.evaluate(() => {
    window.stageforgeProbe.setRenderSettings({
      qualityPreset: 'cinematic',
      depthFx: true,
      contactAo: true,
      heroShadows: true,
    });
  });
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.active)), POLL).toBe(true);
  const el8 = await page.evaluate(() => {
    const gp = window.stageforgeProbe.graphicsProbe();
    return {
      rtBytes: gp.cinematic?.estimatedRtBytes ?? 0,
      width: gp.drawingBufferSize?.width ?? 0,
      height: gp.drawingBufferSize?.height ?? 0,
    };
  });
  expect(Math.abs(el8.width - 3840)).toBeLessThanOrEqual(2);
  expect(Math.abs(el8.height - 2160)).toBeLessThanOrEqual(2);
  expect(el8.rtBytes).toBeGreaterThan(0);
  expect(el8.rtBytes).toBeLessThanOrEqual(256 * 1024 * 1024);

  // Switch back to Balanced at 4K, open non-Lagoon Split Rig rehearsal, and prove Wave F added 0 RT bytes
  await page.evaluate(() => {
    window.stageforgeProbe.setRenderSettings({
      qualityPreset: 'balanced',
      depthFx: false,
      contactAo: false,
      heroShadows: false,
    });
  });
  await page.waitForTimeout(150);
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await page.getByRole('button', { name: 'Open Split Rig rehearsal', exact: true }).click();
  await expect.poll(() => page.evaluate(() => ({
    far: Math.round(window.stageforgeProbe.getOfflineSessionHost().camera.far),
    hasVenue: Boolean(window.stageforgeProbe.getOfflineSessionHost().spectacle?.getStats?.().subsystems?.includes('venue')),
  })), POLL).toEqual({ far: 220, hasVenue: false });
  const balancedSplitRigRt = await page.evaluate(() => {
    const gp = window.stageforgeProbe.graphicsProbe();
    return {
      rtBytes: gp.resources?.renderTargetBytesEstimate ?? 0,
      w: gp.drawingBufferSize?.width ?? 0,
      h: gp.drawingBufferSize?.height ?? 0,
    };
  });
  expect(balancedSplitRigRt.w).toBe(balancedLagoonRt.w);
  expect(balancedSplitRigRt.h).toBe(balancedLagoonRt.h);
  expect(balancedLagoonRt.rtBytes).toBe(balancedSplitRigRt.rtBytes);

  await page.setViewportSize({ width: 1280, height: 860 });
  expect(errors).toEqual([]);
});

test('F6 Walk in VR (xr-show.html): Lagoon Nocturne loads with XR-lite caps and stays <= 159 calls / <= 401,920 tris per eye across all 5 acts', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openStudio(page, '/?ui=focused&probe&no-sw');

  // Open Lagoon Nocturne from Show Files
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await expect(page.getByTestId('show-files-open-lagoon-nocturne')).toBeVisible(POLL);
  await page.getByTestId('show-files-open-lagoon-nocturne').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig?.()?.name), POLL).toBe('Lagoon Nocturne');

  // Click Walk in VR -> hands off Lagoon Nocturne to xr-show.html?walk=<id>
  await page.getByTestId('mode-rail-vr').click();
  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, POLL);
  await expect(page.getByRole('heading', { name: 'Lagoon Nocturne', exact: true })).toBeVisible(POLL);
  await expect(page.getByText(/Spectacle effects use XR-lite preview caps in VR/i)).toBeVisible(POLL);

  // Enter stereo WebXR with fake stereo WebXR device and measure all 5 acts per-eye budgets
  const walkUrl = page.url();
  await installFakeWebXr(page);
  await page.goto(`${walkUrl}&probe&no-sw`);
  await page.waitForFunction(() => window.stageforgeXrShowProbe?.read().ready, undefined, POLL);
  const admission = await page.evaluate(() => window.stageforgeXrShowProbe.read().xrAdmission);
  expect(admission, JSON.stringify(admission)).toMatchObject({ entryAllowed: true, admittedCount: 0, placeholderCount: 0 });
  expect(admission.projectedCalls).toBeLessThanOrEqual(165);
  expect(admission.projectedTriangles).toBeLessThanOrEqual(410_000);
  const enterXrBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await expect(enterXrBtn).toBeEnabled(POLL);
  await enterXrBtn.click();

  await page.waitForFunction(() => {
    const s = window.stageforgeXrShowProbe?.read();
    return s && s.mode === 'xr' && s.xr?.active && s.xr?.lastViews === 2 && s.xr?.maxEyeCalls > 0
      && s.spectacle?.subsystems?.includes('venue');
  }, undefined, POLL);

  const actResults = [];
  for (const sec of [15, 95, 165, 240, 320]) {
    const startFrames = await page.evaluate((t) => {
      window.stageforgeXrShowProbe.seekToSeconds(t);
      window.stageforgeXrShowProbe.resetXrBudgetPeak();
      return window.stageforgeXrShowProbe.read().xr?.frames ?? 0;
    }, sec);
    await page.waitForFunction(
      (minFrames) => (window.stageforgeXrShowProbe?.read()?.xr?.frames ?? 0) >= minFrames,
      startFrames + 3,
      POLL,
    );
    const snap = await page.evaluate(() => {
      const r = window.stageforgeXrShowProbe.read();
      return {
        xr: r.xr,
        peak: window.stageforgeXrShowProbe.xrBudgetPeak(),
        spectacle: r.spectacle,
      };
    });
    const maxCalls = Math.max(snap.xr?.maxEyeCalls ?? 0, snap.peak?.maxEyeCalls ?? 0);
    const maxTris = Math.max(snap.xr?.maxEyeTriangles ?? 0, snap.peak?.maxEyeTriangles ?? 0);
    actResults.push({ sec, maxCalls, maxTris, xrLevel: snap.spectacle?.xrLevel });
    // M10: Enforce Lagoon peak target (<= 159 calls / <= 401,920 tris per eye), not just hard ceiling!
    expect(maxCalls, `Act @ ${sec}s per-eye calls (${maxCalls}) <= 159`).toBeLessThanOrEqual(159);
    expect(maxTris, `Act @ ${sec}s per-eye tris (${maxTris}) <= 401,920`).toBeLessThanOrEqual(401_920);
  }
  // Confirm XR-lite admitted cleanly (xrLevel === 0) on at least one act
  expect(actResults.some((a) => a.xrLevel === 0)).toBe(true);
  expect(errors).toEqual([]);
});

test('F6 M1 Walk in VR: imported Skybrush .skyc drone-trajectory assets hydrate cleanly in xr-show.html', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  await openStudio(page, '/?ui=focused&probe&no-sw');

  // Open Spectacle tab and import a synthetic Skybrush .skyc trajectory asset
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('f4-editor')).toBeVisible(POLL);
  await page.getByTestId('f4-import-file').setInputFiles({
    name: 'vr-handoff.skyc',
    mimeType: 'application/zip',
    buffer: syntheticSkyc(8),
  });
  await expect(page.getByTestId('f4-import-commit')).toBeVisible(POLL);
  await page.getByTestId('f4-import-commit').click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('drones')?.droneCount ?? 0),
    POLL,
  ).toBe(8);

  // Hand off to xr-show.html via Walk in VR and confirm trajectory asset hydrated with 0 missing notices & 8 live drones
  await page.getByTestId('mode-rail-vr').click();
  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, POLL);
  const walkUrl = page.url();
  await installFakeWebXr(page);
  await page.goto(`${walkUrl}&probe&no-sw`);
  const enterXrBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await expect(enterXrBtn).toBeEnabled(POLL);
  await enterXrBtn.click();

  // The first stereo frame measures base cost for admission. Observe drawn drones
  // after that measurement on two distinct stereo frames with a fresh evaluation.
  const readyDrones = await page.waitForFunction(() => {
    const s = window.stageforgeXrShowProbe?.read();
    if (!s || s.mode !== 'xr' || !s.xr?.active || s.xr.frames < 2
      || s.xr.lastViews !== 2 || s.xr.maxEyeCalls <= 0
      || !s.spectacle?.subsystems?.includes('drones')
      || s.spectacle.hydratedDrones !== 8 || s.spectacle.drawnDrones !== 8) {
      delete window.__f6ImportedDroneFrame;
      return false;
    }
    const prior = window.__f6ImportedDroneFrame;
    if (!prior) {
      window.__f6ImportedDroneFrame = { frame: s.xr.frames, evaluations: s.spectacle.evaluations };
      return false;
    }
    if (s.xr.frames <= prior.frame || s.spectacle.evaluations <= prior.evaluations) return false;
    delete window.__f6ImportedDroneFrame;
    return { xr: s.xr, spectacle: s.spectacle };
  }, undefined, POLL);

  // R4-L4 / R5-L5: Verify AFTER XR readiness that zero trajectory failure notices appeared AND all 8 imported drones
  // are both hydrated AND actively drawn as live XR instances (not a hidden/dark pool)!
  await expect(page.getByText(/unavailable in local cache|failed VR binary|exceeds the 16 MiB/i)).toHaveCount(0);
  const vrSnap = await readyDrones.jsonValue();
  await readyDrones.dispose();
  expect(vrSnap.spectacle.subsystems).toContain('drones');
  expect(vrSnap.spectacle.hydratedDrones).toBe(8);
  expect(vrSnap.spectacle.drawnDrones).toBe(8);
  expect(vrSnap.spectacle.drawCalls).toBeGreaterThanOrEqual(1);
  expect(vrSnap.spectacle.triangles).toBeGreaterThanOrEqual(16);
  expect(vrSnap.xr.maxEyeCalls).toBeLessThanOrEqual(165);
  expect(errors).toEqual([]);
});

test('F6 M3 race guard: delayed Lagoon launch is discarded when a newer show opens before import resolves', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openStudio(page);

  // Deterministic barrier (`R4-L2` / `R5-L4`): hold the lazy lagoonShow import until AFTER Split Rig rehearsal has loaded,
  // then release it AND await BOTH HTTP response completion AND the `stageforge-spectacle-open-settled` event fired
  // from `launchLagoonShow`'s `finally` block so the stale `openShowFile(...)` promise is guaranteed settled!
  let delayedHit = false;
  let releaseLagoonImport;
  const lagoonReleased = new Promise((r) => { releaseLagoonImport = r; });
  await page.route(/lagoonShow/, async (route) => {
    delayedHit = true;
    await lagoonReleased;
    await route.continue();
  });

  await page.evaluate(() => {
    window.__sfLagoonOpenSettled = new Promise((resolve) => {
      window.addEventListener('stageforge-spectacle-open-settled', (ev) => resolve(ev.detail), { once: true });
    });
  });

  const lagoonRespPromise = page.waitForResponse((resp) => /lagoonShow/.test(resp.url()));

  // Trigger Lagoon Nocturne launch from Spectacle panel (reserves open-request token synchronously!)
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('spectacle-launch-lagoon-nocturne')).toBeVisible(POLL);
  await page.getByTestId('spectacle-launch-lagoon-nocturne').click();

  // Immediately open Split Rig rehearsal via Show Files while lagoonShow chunk is held at the barrier
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await page.getByRole('button', { name: 'Open Split Rig rehearsal', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig?.()?.name), POLL).toBe('Split Rig rehearsal');

  // Release the delayed Lagoon import, await full response download AND the settled `openShowFile` promise!
  releaseLagoonImport();
  const lagoonResp = await lagoonRespPromise;
  expect(lagoonResp.ok()).toBe(true);
  await lagoonResp.finished();
  const settledDetail = await page.evaluate(() => window.__sfLagoonOpenSettled);
  expect(settledDetail?.kind).toBe('lagoon-nocturne');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const finalState = await page.evaluate(() => ({
    rigName: window.stageforgeProbe?.rig?.()?.name,
    hasVenue: Boolean(window.stageforgeProbe?.getOfflineSessionHost?.()?.spectacle?.getStats?.()?.subsystems?.includes('venue')),
  }));
  expect(delayedHit).toBe(true);
  expect(finalState.rigName).toBe('Split Rig rehearsal');
  expect(finalState.hasVenue).toBe(false);
  expect(errors).toEqual([]);
});
