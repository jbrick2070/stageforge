import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

const waitFrames = (page, count = 4) =>
  page.evaluate((n) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), count);

const captureOpaque = page => page.evaluate(() => {
  const p = window.stageforgeProbe;
  p.setPreviewFramesPaused(true);
  try {
    // Compare the same settled cue time in both pipelines, independent of RAF scheduling.
    for (let time = 22_750; time < 24_000; time += 250) p.stepAndReadLuminance(250, undefined, time);
    const { grid } = p.stepAndReadLuminance(250, undefined, 24_000);
    const gp = p.graphicsProbe();
    return {
      wholeY: grid.whole.y,
      brightCells: grid.cells.filter(cell => cell.y > 0.02).length,
      samples: gp.composerSamplesRequested,
      fxRTActive: gp.cinematic?.fxRTActive,
      heroShadowsActive: gp.cinematic?.heroShadowsActive,
    };
  } finally {
    p.setPreviewFramesPaused(false);
  }
});

test.describe('Wave E1 — Cinematic Depth Core (EL2-EL5, EL11, C1/H1/R2-H1/R2-M1/R2-M2)', () => {
  test('Cinematic preserves opaque stage under MSAA 2x (with fxRT) and FXAA, survives WebGL context loss/restore, draws Pass D beams on top, keeps 0 batcher releases, and holds blackout at 0.00 @safety', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' || /THREE\.WebGLProgram|GL_INVALID_OPERATION|feedback loop/i.test(msg.text())) {
        errors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 30_000 }).toBe('function');
    await openLegacyArena(page);
    await page.getByRole('button', { name: /Arena Rock/ }).first().click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().deckDetailActive)).toBe(true);
    await page.evaluate(() => {
      const p = window.stageforgeProbe;
      const { position, target } = p.cameraPose(true);
      p.setCameraPose(position, target);
    });
    await waitFrames(page, 4);

    // 1. Auto/Balanced must NOT activate Cinematic depth pipeline
    const balancedDiag = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(balancedDiag.quality.effectivePreset).toBe('balanced');
    expect(balancedDiag.quality.cinematic).toEqual({ depthFx: false, contactAo: false, heroShadows: false });
    expect(balancedDiag.cinematic?.active).toBe(false);
    expect(balancedDiag.activePasses).toContain('RenderPass');
    const baselineReleased = balancedDiag.batcher?.released ?? 0;

    // 2. Capture deterministic OPAQUE-ONLY lit stage reference under Balanced
    await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({
        autoDirector: false,
        audioReactive: false,
        blackout: false,
        masterDimmer: 1,
        beamIntensity: 0,
        washIntensity: 0,
        strobeRate: 0,
        blinderLevel: 0.9,
        laser: { enabled: false, intensity: 0 },
        atmo: { hazeLevel: 0, smokeOutput: 0, co2Active: false },
        led: { enabled: true, brightness: 0.95, visualMode: 'tour_text', tourText: 'STAGEFORGE // DEPTH' },
      });
    });
    const balancedOpaque = await captureOpaque(page);
    expect(balancedOpaque.wholeY).toBeGreaterThan(0.02);
    expect(balancedOpaque.brightCells).toBeGreaterThan(2);

    // 3. Switch to Cinematic (default aa='auto' -> MSAA 2x) -> verify fxRTActive === true & opaque stage preserved!
    await page.evaluate(() => {
      window.stageforgeProbe.setQualityPreset('cinematic', false);
    });
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().cinematic?.active ?? false),
      { timeout: 15_000 },
    ).toBe(true);
    await waitFrames(page, 6);

    const cinematicOpaqueMsaa = await captureOpaque(page);
    expect(cinematicOpaqueMsaa.samples).toBe(2);
    expect(cinematicOpaqueMsaa.fxRTActive).toBe(true);
    expect(cinematicOpaqueMsaa.heroShadowsActive).toBe(true);
    expect(cinematicOpaqueMsaa.wholeY).toBeGreaterThan(balancedOpaque.wholeY * 0.65);
    expect(cinematicOpaqueMsaa.wholeY).toBeLessThan(balancedOpaque.wholeY * 1.45);
    expect(cinematicOpaqueMsaa.brightCells).toBeGreaterThanOrEqual(Math.max(2, balancedOpaque.brightCells - 2));

    // 4. R2-H1: Simulate real WebGL context loss & restore under Cinematic MSAA 2x ->
    //    verify fxRT is recreated (fxRTActive === true) AND opaque stage renders identically after restore!
    await page.evaluate(async () => {
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      const ext = gl?.getExtension('WEBGL_lose_context');
      if (!ext) throw new Error('WEBGL_lose_context extension unavailable');
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 120));
      ext.restoreContext();
    });
    await expect.poll(
      () => page.evaluate(() => {
        const gp = window.stageforgeProbe.graphicsProbe();
        return Boolean(gp.cinematic?.active && gp.cinematic?.fxRTActive);
      }),
      { timeout: 15_000 },
    ).toBe(true);
    await waitFrames(page, 8);
    const afterRestoreMsaa = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      const res = p.stepAndReadLuminance(50);
      const gp = p.graphicsProbe();
      return {
        wholeY: res.grid.whole.y,
        fxRTActive: gp.cinematic.fxRTActive,
        samples: gp.composerSamplesRequested,
      };
    });
    expect(afterRestoreMsaa.samples).toBe(2);
    expect(afterRestoreMsaa.fxRTActive).toBe(true);
    expect(afterRestoreMsaa.wholeY).toBeGreaterThan(balancedOpaque.wholeY * 0.65);
    expect(afterRestoreMsaa.wholeY).toBeLessThan(balancedOpaque.wholeY * 1.45);

    // 5. Verify Cinematic under FXAA (samples = 0, single-sample sceneRT, fxRTActive === false, single postPingRT)
    await page.evaluate(() => {
      window.stageforgeProbe.setRenderSettings({ aa: 'fxaa' });
    });
    await waitFrames(page, 4);
    const cinematicOpaqueFxaa = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      const res = p.stepAndReadLuminance(50);
      const gp = p.graphicsProbe();
      return {
        wholeY: res.grid.whole.y,
        samples: gp.composerSamplesRequested,
        fxRTActive: gp.cinematic.fxRTActive,
        activePasses: gp.activePasses,
      };
    });
    expect(cinematicOpaqueFxaa.samples).toBe(0);
    expect(cinematicOpaqueFxaa.fxRTActive).toBe(false);
    expect(cinematicOpaqueFxaa.activePasses).toContain('FXAAPass');
    expect(cinematicOpaqueFxaa.activePasses).toContain('OutputPass');
    expect(cinematicOpaqueFxaa.wholeY).toBeGreaterThan(balancedOpaque.wholeY * 0.65);
    expect(cinematicOpaqueFxaa.wholeY).toBeLessThan(balancedOpaque.wholeY * 1.45);

    // 6. R2-L6: Unconfounded Pass D FX-on-top check!
    //    Keep opaque lighting AND haze fog IDENTICAL (`hazeLevel: 0.85`, `beamIntensity: 0`, `washIntensity: 0`,
    //    `blinderLevel: 0.9`, `led: 0.95`) and toggle ONLY Pass D volumetric laser fan ON — proves Pass D
    //    additive FX renders cleanly on top without fog or fixture-proxy confounding!
    await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.setQualityPreset('cinematic', false);
      p.patchShowState({
        beamIntensity: 0,
        washIntensity: 0,
        blinderLevel: 0.9,
        atmo: { hazeLevel: 0.85, smokeOutput: 0, co2Active: false },
        laser: { enabled: false, intensity: 0 },
      });
    });
    await waitFrames(page, 6);
    const beforeLaserFx = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.stepAndReadLuminance(250);
      const res = p.stepAndReadLuminance(250);
      return { wholeY: res.grid.whole.y };
    });
    await page.evaluate(() => {
      window.stageforgeProbe.patchShowState({
        laser: { enabled: true, intensity: 1.0, pattern: 'liquid_sky', beamCount: 20, spreadX: 0.95, spreadY: 0.8 },
      });
    });
    await waitFrames(page, 6);
    const cinematicLaserFxOnly = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.stepAndReadLuminance(250);
      const res = p.stepAndReadLuminance(250);
      return { wholeY: res.grid.whole.y };
    });
    expect(cinematicLaserFxOnly.wholeY).toBeGreaterThan(beforeLaserFx.wholeY + 0.002);

    // 7. Full lit show with beams + puffs across 100 real WebGL Cinematic frames -> 0 batcher releases (T3)
    await page.evaluate(() => {
      window.stageforgeProbe.patchShowState({
        beamIntensity: 1.0,
        washIntensity: 0.9,
        atmo: { hazeLevel: 0.85, smokeOutput: 0.45, co2Active: true },
        laser: { enabled: true, intensity: 0.7 },
      });
    });
    await waitFrames(page, 100);
    const cinematicLit = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.stepAndReadLuminance(50);
      return p.graphicsProbe();
    });
    expect(cinematicLit.quality.effectivePreset).toBe('cinematic');
    expect(cinematicLit.cinematic.active).toBe(true);
    expect(cinematicLit.cinematic.depthFxActive).toBe(true);
    expect(cinematicLit.cinematic.fxRTActive).toBe(true);
    expect(cinematicLit.cinematic.fxObjectCount).toBeGreaterThan(0);
    expect(cinematicLit.cinematic.hookedMaterialCount).toBeGreaterThan(0);
    expect(cinematicLit.activePasses).toContain('CinematicOpaquePass');
    expect(cinematicLit.activePasses).toContain('DepthLinearPass');
    expect(cinematicLit.activePasses).toContain('CinematicFxPass');
    expect(cinematicLit.activePasses).toContain('OutputPass');
    expect(cinematicLit.batcher.released).toBe(baselineReleased);

    // 8. EL11: Blackout frame under Cinematic must measure max luminance === 0.00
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
      const res = p.stepAndReadLuminance(30);
      return {
        wholeY: res.grid.whole.y,
        maxCellY: Math.max(...res.grid.cells.map((c) => c.y)),
      };
    });
    expect(blackout.wholeY).toBe(0);
    expect(blackout.maxCellY).toBe(0);

    // 9. Switch back to Balanced (disposing Cinematic targets) and back to Cinematic (verifying real pixels on re-enable!)
    await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({
        blackout: false,
        beamIntensity: 0,
        washIntensity: 0,
        blinderLevel: 0.9,
        laser: { enabled: false, intensity: 0 },
        atmo: { hazeLevel: 0, smokeOutput: 0, co2Active: false },
        led: { enabled: true, brightness: 0.95, visualMode: 'tour_text', tourText: 'STAGEFORGE // DEPTH' },
      });
      p.setQualityPreset('balanced', false);
    });
    await expect.poll(
      () => page.evaluate(() => {
        const gp = window.stageforgeProbe.graphicsProbe();
        return { active: gp.cinematic?.active ?? null, hasRenderPass: gp.activePasses?.includes('RenderPass') ?? false };
      }),
      { timeout: 15_000 },
    ).toEqual({ active: false, hasRenderPass: true });
    await waitFrames(page, 2);
    const backToBalanced = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.stepAndReadLuminance(250);
      const res = p.stepAndReadLuminance(250);
      return { wholeY: res.grid.whole.y, gp: p.graphicsProbe() };
    });
    expect(backToBalanced.gp.cinematic.active).toBe(false);
    expect(backToBalanced.gp.activePasses).toContain('RenderPass');
    expect(backToBalanced.gp.batcher.released).toBe(baselineReleased);
    expect(backToBalanced.wholeY).toBeGreaterThan(balancedOpaque.wholeY * 0.65);

    await page.evaluate(() => {
      window.stageforgeProbe.setQualityPreset('cinematic', false);
    });
    await expect.poll(
      () => page.evaluate(() => {
        const gp = window.stageforgeProbe.graphicsProbe();
        return { active: gp.cinematic?.active ?? null, fxRTActive: gp.cinematic?.fxRTActive ?? null };
      }),
      { timeout: 15_000 },
    ).toEqual({ active: true, fxRTActive: true });
    await waitFrames(page, 2);
    const reenabled = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.stepAndReadLuminance(250);
      const res = p.stepAndReadLuminance(250);
      return { wholeY: res.grid.whole.y, gp: p.graphicsProbe() };
    });
    expect(reenabled.gp.cinematic.active).toBe(true);
    expect(reenabled.gp.cinematic.fxRTActive).toBe(true);
    expect(reenabled.gp.batcher.released).toBe(baselineReleased);
    expect(reenabled.wholeY).toBeGreaterThan(balancedOpaque.wholeY * 0.65);
    expect(reenabled.wholeY).toBeLessThan(balancedOpaque.wholeY * 1.45);

    expect(errors).toEqual([]);
  });
});
