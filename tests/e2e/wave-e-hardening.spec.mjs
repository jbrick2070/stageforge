import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const waitFrames = (page, count = 4) =>
  page.evaluate((n) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), count);

test.describe('Sprint E5 — Wave E Hardening: Golden Frames, XR Hitch & 4K RT Ledger Fuzz', () => {
  test('Golden-frame isolated Depth FX/AO/Hero Shadows visual delta, visible 3D gizmo & measure overlays, and exact blackout 0.00 @safety', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' || /THREE\.WebGLProgram|GL_INVALID_OPERATION|PCFSoftShadowMap|feedback loop/i.test(msg.text())) {
        errors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 30_000 }).toBe('function');
    await openLegacyArena(page);
    await page.getByRole('button', { name: /Arena Rock/ }).first().click();
    await waitFrames(page, 6);

    const goldenLook = {
      autoDirector: false,
      audioReactive: false,
      blackout: false,
      masterDimmer: 1,
      beamIntensity: 0.9,
      washIntensity: 0.85,
      blinderLevel: 0.45,
      atmo: { hazeLevel: 0.65, smokeOutput: 0.35, co2Active: false },
      led: { enabled: true, brightness: 0.85 },
    };

    // 1. Pre-warm Cinematic pipeline chunk, then compare IDENTICAL AA ('fxaa') & Bloom ('half') at the
    //    EXACT SAME deterministic offline show clock timestamp (`t = 400 ms` via beginOfflineRenderSession,
    //    which halts rAF and resets elapsed/phases/particles/governors identically — M2!).
    await page.getByTestId('display-settings-toggle').click();
    await page.getByTestId('quality-preset-cinematic').click();
    await expect.poll(
      () => page.evaluate(() => Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.active)),
      { timeout: 15_000 },
    ).toBe(true);
    await page.getByTestId('display-settings-toggle').click();
    await waitFrames(page, 4);

    const isolatedComparison = await page.evaluate(async (look) => {
      const p = window.stageforgeProbe;
      const { session: offlineSessionMod } = await p.loadOfflineAudioKit();
      const { beginOfflineRenderSession } = offlineSessionMod;
      const host = p.getOfflineSessionHost();
      const silentAudio = {
        playing: false,
        source: 'none',
        trackName: 'Golden',
        energy: 0,
        bass: 0,
        mid: 0,
        high: 0,
        beat: false,
        beatPulse: 0,
        bpm: 128,
        bpmConfidence: 0,
        bpmSource: 'manual',
        onsetRate: 0,
        spectralFlux: 0,
        bins: new Uint8Array(256),
      };

      const readBackbufferGrid = () => {
        const canvas = document.querySelector('canvas');
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        const w = canvas.width;
        const h = canvas.height;
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const cells = [];
        let wholeSum = 0;
        let wholeCount = 0;
        const cw = Math.max(1, Math.floor(w / 8));
        const ch = Math.max(1, Math.floor(h / 8));
        const lin = (u8) => {
          const s = u8 / 255;
          return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        for (let gy = 0; gy < 8; gy++) {
          for (let gx = 0; gx < 8; gx++) {
            let sum = 0;
            let count = 0;
            const y0 = gy * ch;
            const y1 = gy === 7 ? h : y0 + ch;
            const x0 = gx * cw;
            const x1 = gx === 7 ? w : x0 + cw;
            for (let y = y0; y < y1; y += 2) {
              for (let x = x0; x < x1; x += 2) {
                const idx = (y * w + x) * 4;
                const yVal = 0.2126 * lin(px[idx]) + 0.7152 * lin(px[idx + 1]) + 0.0722 * lin(px[idx + 2]);
                sum += yVal;
                count++;
                wholeSum += yVal;
                wholeCount++;
              }
            }
            cells.push(count > 0 ? sum / count : 0);
          }
        }
        return { wholeY: wholeCount > 0 ? wholeSum / wholeCount : 0, cells };
      };

      const renderDeterministicAt400ms = (enableWaveE) => {
        p.setCameraPose([0, 7.5, 22], [0, 3.8, 0], 50);
        p.setRenderSettings({
          aa: 'fxaa',
          bloom: 'half',
          depthFx: enableWaveE,
          contactAo: enableWaveE,
          heroShadows: enableWaveE,
        });
        p.patchShowState(look);
        const session = beginOfflineRenderSession(host);
        try {
          // Step identical deterministic ticks (0 -> 400 ms @ 50 ms) with zero live rAF drift!
          for (let i = 0; i < 8; i++) {
            session.renderFrame(i * 50, silentAudio, 0.05);
          }
          // Synchronously read the exact backbuffer rendered by session.renderFrame (zero extra clock tick!).
          const lum = readBackbufferGrid();
          const gp = p.graphicsProbe();
          return {
            wholeY: lum.wholeY,
            cells: lum.cells,
            activePasses: gp.activePasses,
            cinematic: gp.cinematic,
            shadowMapEnabled: Boolean(gp.surfaceLighting?.shadowMapEnabled),
            rtBytes: gp.cinematic?.estimatedRtBytes ?? gp.renderTargetBytesEstimate,
          };
        } finally {
          session.end();
        }
      };

      // Run Cinematic OFF twice at identical deterministic t=400ms to establish exact repeatability noise floor!
      const offRunA = renderDeterministicAt400ms(false);
      const offRunB = renderDeterministicAt400ms(false);
      const onRun = renderDeterministicAt400ms(true);
      let noiseFloor = 0;
      let featureDiff = 0;
      for (let i = 0; i < offRunA.cells.length; i++) {
        noiseFloor = Math.max(noiseFloor, Math.abs(offRunA.cells[i] - offRunB.cells[i]));
        featureDiff = Math.max(featureDiff, Math.abs(offRunA.cells[i] - onRun.cells[i]));
      }
      return { offRunA, onRun, noiseFloor, featureDiff };
    }, goldenLook);

    expect(isolatedComparison.offRunA.cinematic.active).toBe(false);
    expect(isolatedComparison.offRunA.shadowMapEnabled).toBe(false);
    expect(isolatedComparison.offRunA.wholeY).toBeGreaterThan(0.015);
    expect(isolatedComparison.onRun.cinematic.active).toBe(true);
    expect(isolatedComparison.onRun.cinematic.depthFxActive).toBe(true);
    expect(isolatedComparison.onRun.cinematic.contactAoActive).toBe(true);
    expect(isolatedComparison.onRun.cinematic.heroShadowsActive).toBe(true);
    expect(isolatedComparison.onRun.shadowMapEnabled).toBe(true);
    expect(isolatedComparison.onRun.cinematic.fxObjectCount).toBeGreaterThan(0);
    expect(isolatedComparison.onRun.activePasses).toEqual(
      expect.arrayContaining(['HeroShadowsPass', 'CinematicOpaquePass', 'ContactAOPass', 'CinematicFxPass']),
    );
    expect(isolatedComparison.onRun.rtBytes).toBeLessThanOrEqual(256 * 1024 * 1024);
    expect(isolatedComparison.onRun.wholeY).toBeGreaterThan(0.012);
    expect(isolatedComparison.onRun.wholeY).toBeLessThan(0.85);
    // Repeatability noise floor at identical offline t=400ms MUST stay tiny (< 0.002), and Wave E delta MUST exceed it by >10x!
    console.log('[WAVE_E5_GOLDEN]', JSON.stringify({
      offWholeY: isolatedComparison.offRunA.wholeY,
      onWholeY: isolatedComparison.onRun.wholeY,
      noiseFloor: isolatedComparison.noiseFloor,
      featureDiff: isolatedComparison.featureDiff,
    }));
    expect(isolatedComparison.noiseFloor).toBeLessThan(0.002);
    expect(isolatedComparison.featureDiff).toBeGreaterThan(Math.max(0.005, isolatedComparison.noiseFloor * 10));

    // Re-apply Cinematic live mode for overlay visibility & blackout checks.
    await page.evaluate(() => {
      window.stageforgeProbe.setRenderSettings({
        aa: 'fxaa',
        bloom: 'half',
        depthFx: true,
        contactAo: true,
        heroShadows: true,
      });
    });
    await waitFrames(page, 2);

    // 2. Measure overlay AND 3D Transform Gizmo pixel-visibility checks under live Cinematic (`M3`/`L4`):
    //    Use a rendered Cinematic dark frame (masterDimmer=0.05, all emitters=0 -> full Cinematic pipeline executes
    //    with Depth FX + Contact AO active and zero stage illumination; verify static noise floor explicitly).
    const staticDarkBaseline = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({
        autoDirector: false,
        audioReactive: false,
        blackout: false,
        masterDimmer: 0.05,
        beamIntensity: 0,
        washIntensity: 0,
        blinderLevel: 0,
        strobeRate: 0,
        laser: { enabled: false, intensity: 0 },
        led: { enabled: false, brightness: 0 },
        atmo: { hazeLevel: 0, smokeOutput: 0, co2Active: false },
      });
      // Step past tungsten blinder cooldown so every stage emitter settles to exact 0.
      p.stepAndReadLuminance(500);
      p.stepAndReadLuminance(500);
      p.stepAndReadLuminance(500);
      const lum1 = p.stepAndReadLuminance(16);
      const lum2 = p.stepAndReadLuminance(16);
      const gp = p.graphicsProbe();
      return {
        wholeY: lum2.grid.whole.y,
        maxCellY: Math.max(...lum2.grid.cells.map((c) => c.y)),
        darkNoise: Math.abs(Math.max(...lum2.grid.cells.map((c) => c.y)) - Math.max(...lum1.grid.cells.map((c) => c.y))),
        cinematicActive: Boolean(gp.cinematic?.active),
        depthFxActive: Boolean(gp.cinematic?.depthFxActive),
        contactAoActive: Boolean(gp.cinematic?.contactAoActive),
      };
    });
    expect(staticDarkBaseline.cinematicActive).toBe(true);
    expect(staticDarkBaseline.depthFxActive).toBe(true);
    expect(staticDarkBaseline.contactAoActive).toBe(true);
    expect(staticDarkBaseline.wholeY).toBeLessThan(0.001);
    expect(staticDarkBaseline.maxCellY).toBeLessThan(0.002);
    expect(staticDarkBaseline.darkNoise).toBeLessThan(0.0002);

    // 2a. Measure overlay (Beam rays) draws visibly bright pixels on top of the static dark Cinematic frame!
    const measureBtn = page.getByRole('button', { name: 'Measure', exact: true }).first();
    await expect(measureBtn).toBeVisible();
    await measureBtn.click();
    await waitFrames(page, 2);
    const withMeasureDark = await page.evaluate(() => {
      const lum = window.stageforgeProbe.stepAndReadLuminance(16);
      return {
        wholeY: lum.grid.whole.y,
        maxCellY: Math.max(...lum.grid.cells.map((c) => c.y)),
      };
    });
    expect(withMeasureDark.maxCellY - staticDarkBaseline.maxCellY).toBeGreaterThan(0.003);
    expect(withMeasureDark.wholeY - staticDarkBaseline.wholeY).toBeGreaterThan(0.0005);
    await measureBtn.click();
    await waitFrames(page, 2);

    // 3. 3D Transform Gizmo attaches AND draws visible RGB pixels under the live Cinematic pipeline (`M3`).
    await page.getByRole('button', { name: 'Views', exact: true }).click();
    await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Views', exact: true }).click();
    const plan = page.getByTestId('linked-plan-pane');
    await expect(plan).toBeVisible();
    const fixtureObj = plan.locator('[data-organization-key^="fixture:"]').first();
    await expect(fixtureObj).toBeVisible();
    await fixtureObj.click();
    await waitFrames(page, 2);
    const darkBeforeGizmo = await page.evaluate(() => {
      const lum = window.stageforgeProbe.stepAndReadLuminance(16);
      return { maxCellY: Math.max(...lum.grid.cells.map((c) => c.y)), wholeY: lum.grid.whole.y };
    });
    await page.keyboard.press('g');
    await expect.poll(() => page.evaluate(() => {
      const g = window.stageforgeProbe.gizmoDiagnostics();
      return Boolean(g.attached && g.helperInScene && g.mode === 'translate' && g.handlesScreen?.X);
    }), { timeout: 10_000 }).toBe(true);
    await waitFrames(page, 2);
    const gizmoUnderCinematic = await page.evaluate(() => {
      const lum = window.stageforgeProbe.stepAndReadLuminance(16);
      return {
        gizmo: window.stageforgeProbe.gizmoDiagnostics(),
        cinematicActive: Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.active),
        maxCellY: Math.max(...lum.grid.cells.map((c) => c.y)),
        wholeY: lum.grid.whole.y,
      };
    });
    expect(gizmoUnderCinematic.cinematicActive).toBe(true);
    expect(gizmoUnderCinematic.gizmo.attached).toBe(true);
    expect(gizmoUnderCinematic.gizmo.helperInScene).toBe(true);
    // Unconfounded pixel check: gizmo arrows visibly brighten the rendered Cinematic frame vs detached dark baseline!
    expect(gizmoUnderCinematic.maxCellY - darkBeforeGizmo.maxCellY).toBeGreaterThan(0.002);
    // Close Linked 2D Plan before blackout check.
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Views', exact: true }).click();
    await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Views', exact: true }).click();

    // 4. Blackout exact 0.00 across every cell with ALL Wave E Cinematic features ON.
    const blackout = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({
        autoDirector: false,
        audioReactive: false,
        blackout: true,
        masterDimmer: 1,
        beamIntensity: 1,
        washIntensity: 1,
        blinderLevel: 1,
        led: { enabled: true, brightness: 1 },
        atmo: { hazeLevel: 0.9, smokeOutput: 0.5, co2Active: true },
      });
      const lum = p.stepAndReadLuminance(50);
      return {
        wholeY: lum.grid.whole.y,
        maxCellY: Math.max(...lum.grid.cells.map((c) => c.y)),
      };
    });
    expect(blackout.wholeY).toBe(0);
    expect(blackout.maxCellY).toBe(0);
    expect(errors).toEqual([]);
  });

  test('Studio Enter-XR from Cinematic measures in-page pre-entry transition latency and enforces frame-0 XR draw budget & shadow release', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' || /THREE\.WebGLProgram|GL_INVALID_OPERATION|PCFSoftShadowMap/i.test(msg.text())) {
        errors.push(msg.text());
      }
    });

    await installFakeWebXr(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.webXr), { timeout: 30_000 }).toBe('function');
    await openLegacyArena(page);
    await page.getByRole('button', { name: /Arena Rock/ }).first().click();
    await waitFrames(page, 4);

    await page.evaluate(() => {
      window.stageforgeProbe.setRenderSettings({ webxrAudience: true, detailedHumans: false });
      window.stageforgeProbe.setQualityPreset('cinematic', false);
    });
    await expect.poll(
      () => page.evaluate(() => {
        const gp = window.stageforgeProbe.graphicsProbe();
        return Boolean(gp.cinematic?.active && gp.cinematic?.heroShadowsActive && gp.surfaceLighting.shadowMapEnabled);
      }),
      { timeout: 15_000 },
    ).toBe(true);
    await waitFrames(page, 4);

    await page.getByTestId('webxr-enter').click();
    await expect(page.getByTestId('webxr-warning')).toBeVisible({ timeout: 10_000 });

    // Measure true in-page transition latency starting directly inside the confirm button's capture-phase click event (`M4`/`L1`).
    const transitionPromise = page.evaluate(() => new Promise((resolve, reject) => {
      const btn = document.querySelector('[data-testid="webxr-warning-confirm"]');
      if (!btn) { reject(new Error('Missing webxr-warning-confirm')); return; }
      btn.addEventListener('click', () => {
        const tStart = performance.now();
        const deadline = tStart + 15_000;
        const poll = () => {
          const xr = window.stageforgeProbe.webXr();
          if (xr.phase === 'active' && xr.frames >= 1) {
            const gp = window.stageforgeProbe.graphicsProbe();
            resolve({
              transitionMs: Number((performance.now() - tStart).toFixed(1)),
              frameAtCapture: xr.frames,
              phase: xr.phase,
              lastViews: xr.lastViews,
              shadowMapEnabled: gp.surfaceLighting?.shadowMapEnabled,
              cinematicActive: Boolean(gp.cinematic?.active),
              peakMaxEyeCalls: xr.peakMaxEyeCalls,
              peakMaxEyeTriangles: xr.peakMaxEyeTriangles,
            });
            return;
          }
          if (performance.now() > deadline) {
            reject(new Error(`Timed out waiting for XR frame 0 (phase=${xr.phase}, frames=${xr.frames})`));
            return;
          }
          setTimeout(poll, 8);
        };
        setTimeout(poll, 8);
      }, { once: true, capture: true });
    }));

    await page.getByTestId('webxr-warning-confirm').click();
    const xrDiag = await transitionPromise;

    console.log('[WAVE_E5_XR_TRANSITION]', JSON.stringify(xrDiag));
    expect(xrDiag.phase).toBe('active');
    expect(xrDiag.lastViews).toBe(2);
    expect(xrDiag.shadowMapEnabled).toBe(false);
    expect(xrDiag.cinematicActive).toBe(false);
    expect(xrDiag.peakMaxEyeCalls).toBeLessThanOrEqual(165);
    expect(xrDiag.peakMaxEyeTriangles).toBeLessThanOrEqual(420_000);
    expect(xrDiag.transitionMs).toBeLessThan(5_000);

    // Clean exit restores Studio Cinematic cleanly.
    await page.getByTestId('webxr-exit').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().phase), { timeout: 15_000 }).toBe('ready');
    await expect.poll(
      () => page.evaluate(() => {
        const gp = window.stageforgeProbe.graphicsProbe();
        return Boolean(gp.cinematic?.active && gp.cinematic?.contactAoActive && gp.cinematic?.heroShadowsActive && gp.surfaceLighting.shadowMapEnabled);
      }),
      { timeout: 15_000 },
    ).toBe(true);
    expect(errors).toEqual([]);
  });

  test('Live 4K Cinematic RT ledger + seeded 24-case offline ledger fuzz enforce <= 256 MiB cap and exact locked downgrade order', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.loadOfflineExportKit), { timeout: 30_000 }).toBe('function');
    await openLegacyArena(page);
    await waitFrames(page, 4);

    // 1. Live 4K (exact 3840x2160 drawingBufferSize!) Cinematic pipeline downgrade order & <= 256 MiB check (`M2`).
    await page.getByTestId('display-settings-toggle').click();
    await page.getByTestId('quality-preset-cinematic').click();
    await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.active)), { timeout: 15_000 }).toBe(true);
    await page.getByTestId('display-settings-toggle').click();

    await page.setViewportSize({ width: 3840, height: 2160 });
    await waitFrames(page, 3);
    const chromeDelta = await page.evaluate(() => {
      const sz = window.stageforgeProbe.graphicsProbe().drawingBufferSize;
      return { dw: Math.max(0, 3840 - sz.width), dh: Math.max(0, 2160 - sz.height) };
    });
    if (chromeDelta.dw > 0 || chromeDelta.dh > 0) {
      await page.setViewportSize({ width: 3840 + chromeDelta.dw, height: 2160 + chromeDelta.dh });
      await waitFrames(page, 4);
    }

    const live4k = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.setRenderSettings({
        qualityPreset: 'cinematic',
        aa: 'msaa',
        bloom: 'full',
        depthFx: true,
        contactAo: true,
        heroShadows: true,
      });
      p.stepAndReadLuminance(50);
      const gp = p.graphicsProbe();
      return {
        drawingBufferSize: gp.drawingBufferSize,
        cinematic: gp.cinematic,
      };
    });

    expect(live4k.drawingBufferSize.width).toBe(3840);
    expect(live4k.drawingBufferSize.height).toBe(2160);
    expect(live4k.cinematic.active).toBe(true);
    expect(live4k.cinematic.estimatedRtBytes).toBeLessThanOrEqual(256 * 1024 * 1024);
    const liveNotices = live4k.cinematic.downgradeNotices;
    // Locked order (Sprint 96): MSAA, then Hero Shadows, then bloom to half. Contact AO and Depth-Aware FX stay on.
    const idxMsaa = liveNotices.findIndex((n) => /MSAA/i.test(n));
    const idxHero = liveNotices.findIndex((n) => /Hero Shadows/i.test(n));
    const idxBloom = liveNotices.findIndex((n) => /bloom/i.test(n));
    expect(idxMsaa).toBeGreaterThanOrEqual(0);
    expect(idxHero).toBeGreaterThan(idxMsaa);
    expect(idxBloom).toBeGreaterThan(idxHero);
    expect(liveNotices.findIndex((n) => /Contact AO/i.test(n))).toBe(-1);
    expect(liveNotices.findIndex((n) => /Depth-Aware FX/i.test(n))).toBe(-1);

    // Restore standard viewport before running seeded offline ledger fuzz.
    await page.setViewportSize({ width: 1280, height: 720 });

    // 2. Seeded 24-case deterministic fuzz over evaluateOfflineResolutionLedger (`M2`).
    const fuzz = await page.evaluate(async () => {
      const kit = await window.stageforgeProbe.loadOfflineExportKit();
      const { evaluateOfflineResolutionLedger } = kit.offlineExport;
      const cap = 256 * 1024 * 1024;
      let seed = 0x51a7e5;
      const nextRand = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
      const presets = ['720p', '1080p', '4k'];
      const texCaps = [2048, 4096, 8192, 16384];
      const aaModes = ['msaa', 'fxaa', 'none'];
      const bloomModes = ['full', 'half', 'off'];
      const cases = [
        // Pin key boundary cases plus 20 pseudo-random seeded combinations.
        { preset: '4k', maxTex: 16384, aa: 'msaa', bloom: 'full', bloomStrength: 0.6 },
        { preset: '4k', maxTex: 2048, aa: 'fxaa', bloom: 'half', bloomStrength: 0.4 },
        { preset: '1080p', maxTex: 4096, aa: 'msaa', bloom: 'full', bloomStrength: 0.5 },
        { preset: '720p', maxTex: 4096, aa: 'none', bloom: 'off', bloomStrength: 0 },
      ];
      for (let i = 0; i < 20; i++) {
        const bloom = bloomModes[Math.floor(nextRand() * bloomModes.length)];
        cases.push({
          preset: presets[Math.floor(nextRand() * presets.length)],
          maxTex: texCaps[Math.floor(nextRand() * texCaps.length)],
          aa: aaModes[Math.floor(nextRand() * aaModes.length)],
          bloom,
          bloomStrength: bloom === 'off' ? 0 : Number((0.2 + nextRand() * 0.7).toFixed(2)),
        });
      }

      return cases.map((c, idx) => {
        const fakeStillHost = {
          renderer: {
            domElement: { width: 1280, height: 720 },
            getContext: () => ({
              MAX_TEXTURE_SIZE: 0x0d33,
              MAX_RENDERBUFFER_SIZE: 0x84e8,
              getParameter: () => c.maxTex,
            }),
          },
          container: { clientWidth: 1280, clientHeight: 720 },
          getRenderSettings: () => ({
            aa: c.aa,
            bloom: c.bloom,
            depthFx: true,
            contactAo: true,
            heroShadows: true,
          }),
          getBloomStrength: () => c.bloomStrength,
        };
        const check = evaluateOfflineResolutionLedger(fakeStillHost, c.preset);
        return {
          idx,
          ...c,
          allowed: check.allowed,
          estimatedRtBytes: check.estimatedRtBytes,
          withinCap: check.estimatedRtBytes <= cap,
          disableCinematicDepth: check.disableCinematicDepth,
          bloomMode: check.bloomMode,
          notices: check.notices,
          reason: check.reason ?? null,
        };
      });
    });

    expect(fuzz.length).toBe(24);
    for (const row of fuzz) {
      if (row.allowed) {
        expect(row.withinCap, `Exceeded 256 MiB cap on fuzz case #${row.idx}`).toBe(true);
        // Whenever multiple notices exist, they MUST follow exact EL8 order: Contact AO/Depth FX < MSAA/FXAA < Bloom!
        const iDepth = row.notices.findIndex((n) => /Contact AO|Depth FX/i.test(n));
        const iAa = row.notices.findIndex((n) => /FXAA|MSAA/i.test(n));
        const iBloom = row.notices.findIndex((n) => /Bloom off/i.test(n));
        if (iDepth !== -1 && iAa !== -1) expect(iDepth).toBeLessThan(iAa);
        if (iAa !== -1 && iBloom !== -1) expect(iAa).toBeLessThan(iBloom);
        if (iDepth !== -1 && iBloom !== -1) expect(iDepth).toBeLessThan(iBloom);
      }
    }

    // Explicit boundary verification on pinned case 0 (4K MSAA full bloom) & case 1 (2048px GPU refusal).
    const c4k = fuzz[0];
    expect(c4k.allowed).toBe(true);
    expect(c4k.disableCinematicDepth).toBe(true);
    expect(c4k.notices.findIndex((n) => /Contact AO|Depth FX/i.test(n))).toBe(0);
    expect(c4k.notices.findIndex((n) => /FXAA|MSAA/i.test(n))).toBe(1);

    const cSmall = fuzz[1];
    expect(cSmall.allowed).toBe(false);
    expect(cSmall.reason).toMatch(/maximum texture|GPU|support|4K|exceed/i);
  });
});
