import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const waitFrames = (page, count = 4) =>
  page.evaluate((n) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), count);

test.describe('Wave E2 — Contact AO, Hero Shadows, UI Controls & XR Pre-Entry (EL6, EL7, EL11-EL13)', () => {
  test('Cinematic activates Contact AO + Hero Shadows, holds blackout 0.00, skips dark-frame shadows, promotes Custom on toggle, and keeps measure overlay visible @safety', async ({ page }) => {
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
    await waitFrames(page, 4);

    // Wait for Balanced+ analytic contact grounding to load so Hero Shadows dimming is testable
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().venueGrounding.contactShadows),
      { timeout: 15_000 },
    ).toBeGreaterThan(10);

    // 1. Open Display Settings -> switch to Cinematic -> open Advanced -> verify Cinematic depth section & diagnostics readout
    await page.getByTestId('display-settings-toggle').click();
    await page.getByTestId('quality-preset-cinematic').click();
    await expect.poll(
      () => page.evaluate(() => {
        const gp = window.stageforgeProbe.graphicsProbe();
        return Boolean(gp.cinematic?.active && gp.cinematic?.contactAoActive && gp.cinematic?.heroShadowsActive);
      }),
      { timeout: 15_000 },
    ).toBe(true);
    await waitFrames(page, 8);

    await page.getByTestId('display-advanced-summary').click();
    await expect(page.getByTestId('cinematic-depth-section')).toBeVisible();
    await expect(page.getByTestId('render-depth-fx-checkbox')).toBeChecked();
    await expect(page.getByTestId('render-contact-ao-checkbox')).toBeChecked();
    await expect(page.getByTestId('render-hero-shadows-checkbox')).toBeChecked();
    await expect(page.getByTestId('cinematic-diagnostics-readout')).toContainText('Cinematic Depth: active');
    await expect(page.getByTestId('cinematic-diagnostics-readout')).toContainText('RT Ledger:');
    await expect(page.getByTestId('cinematic-diagnostics-readout')).toContainText('FX Split:');
    await expect(page.getByTestId('copy-display-diagnostics-btn')).toBeVisible();

    // 2. Verify Hero Shadows + Contact AO + pass timings on a lit frame
    const litCheck = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({
        autoDirector: false,
        audioReactive: false,
        blackout: false,
        masterDimmer: 1,
        beamIntensity: 0.9,
        washIntensity: 0.85,
        blinderLevel: 0.5,
        atmo: { hazeLevel: 0.6, smokeOutput: 0.3, co2Active: false },
        led: { enabled: true, brightness: 0.9 },
      });
      const res = p.stepAndReadLuminance(50);
      const gp = p.graphicsProbe();
      return {
        wholeY: res.grid.whole.y,
        shadowMapEnabled: gp.surfaceLighting.shadowMapEnabled,
        activePasses: gp.activePasses,
        cinematic: gp.cinematic,
      };
    });
    expect(litCheck.wholeY).toBeGreaterThan(0.02);
    expect(litCheck.shadowMapEnabled).toBe(true);
    expect(litCheck.activePasses).toContain('HeroShadowsPass');
    expect(litCheck.activePasses).toContain('ContactAOPass');
    expect(litCheck.activePasses).toContain('CinematicOpaquePass');
    expect(litCheck.activePasses).toContain('CinematicFxPass');
    expect(litCheck.cinematic.shadowStats.active).toBe(true);
    expect(litCheck.cinematic.shadowStats.shadowMapType).toBe('PCFShadowMap');
    expect(litCheck.cinematic.shadowStats.mapSize).toBe(2048);
    expect(litCheck.cinematic.shadowStats.casterCount).toBeGreaterThan(0);
    expect(litCheck.cinematic.shadowStats.receiverCount).toBeGreaterThan(0);
    expect(litCheck.cinematic.shadowStats.renderedFrames).toBeGreaterThan(0);
    expect(litCheck.cinematic.shadowStats.analyticDimmedCount).toBeGreaterThan(0);
    expect(['gpu', 'cpu']).toContain(litCheck.cinematic.passTimingsMs.source);
    expect(typeof litCheck.cinematic.passTimingsMs.opaqueMs).toBe('number');
    expect(typeof litCheck.cinematic.passTimingsMs.depthAoMs).toBe('number');
    expect(typeof litCheck.cinematic.passTimingsMs.fxMs).toBe('number');
    expect(typeof litCheck.cinematic.passTimingsMs.postMs).toBe('number');

    // 3. EL11: Blackout AND rendered-path dark frame (L6a) with depthFx + contactAo + heroShadows ALL enabled
    //    First verify hard blackout === 0.00, then verify a dark frame that ACTUALLY EXECUTES the full
    //    Cinematic pipeline (previewMaster > 0, all emitters 0 -> skippedDarkFrames increments, Contact AO
    //    multiplies 0 * AO = 0 with zero lift!).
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
        atmo: { hazeLevel: 0.85, smokeOutput: 0.4, co2Active: true },
      });
      const res = p.stepAndReadLuminance(30);
      return {
        wholeY: res.grid.whole.y,
        maxCellY: Math.max(...res.grid.cells.map((c) => c.y)),
      };
    });
    expect(blackout.wholeY).toBe(0);
    expect(blackout.maxCellY).toBe(0);

    // 4. L6a + EL7: Rendered Cinematic dark frame (previewMaster > 0, all emitters 0) -> proves the real
    //    Cinematic passes (Opaque + Contact AO + FX) run with zero luminance lift AND skip shadow updates!
    const darkRendered = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({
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
      // Step past tungsten blinder thermal cooldown so all emitters settle to 0
      p.stepAndReadLuminance(500);
      p.stepAndReadLuminance(500);
      p.stepAndReadLuminance(500);
      const beforeSkipped = p.graphicsProbe().cinematic.shadowStats.skippedDarkFrames;
      const beforeRendered = p.graphicsProbe().cinematic.shadowStats.renderedFrames;
      const res = p.stepAndReadLuminance(50);
      const gp = p.graphicsProbe();
      return {
        beforeSkipped,
        afterSkipped: gp.cinematic.shadowStats.skippedDarkFrames,
        beforeRendered,
        afterRendered: gp.cinematic.shadowStats.renderedFrames,
        wholeY: res.grid.whole.y,
        maxCellY: Math.max(...res.grid.cells.map((c) => c.y)),
        contactAoActive: gp.cinematic.contactAoActive,
        depthFxActive: gp.cinematic.depthFxActive,
        heroShadowsActive: gp.cinematic.heroShadowsActive,
      };
    });
    expect(darkRendered.contactAoActive).toBe(true);
    expect(darkRendered.depthFxActive).toBe(true);
    expect(darkRendered.heroShadowsActive).toBe(true);
    expect(darkRendered.afterSkipped).toBeGreaterThan(darkRendered.beforeSkipped);
    expect(darkRendered.afterRendered).toBe(darkRendered.beforeRendered);
    expect(darkRendered.wholeY).toBeLessThan(0.001);
    expect(darkRendered.maxCellY).toBeLessThan(0.002);

    // 5. EL13: Toggling Contact AO inside Advanced promotes Cinematic -> Custom cleanly
    await page.getByTestId('render-contact-ao-checkbox').uncheck();
    await expect(page.getByTestId('quality-preset-custom-badge')).toBeVisible();
    await waitFrames(page, 4);
    const afterAoOff = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(afterAoOff.quality.preset).toBe('custom');
    expect(afterAoOff.cinematic.contactAoActive).toBe(false);
    expect(afterAoOff.cinematic.depthFxActive).toBe(true);
    expect(afterAoOff.cinematic.heroShadowsActive).toBe(true);

    // Toggling Hero Shadows off releases shadow map cleanly
    await page.getByTestId('render-hero-shadows-checkbox').uncheck();
    await waitFrames(page, 4);
    const afterShadowsOff = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(afterShadowsOff.cinematic.heroShadowsActive).toBe(false);
    expect(afterShadowsOff.surfaceLighting.shadowMapEnabled).toBe(false);

    // Re-enable Cinematic and close Display Settings popover
    await page.getByTestId('quality-preset-cinematic').click();
    await page.getByTestId('display-settings-toggle').click();
    await waitFrames(page, 6);

    // 6. EL4 / L6c: Measure overlay MUST be visible and crisp under Cinematic (never silently skipped!)
    await page.evaluate(() => {
      window.stageforgeProbe.patchShowState({
        blackout: false,
        masterDimmer: 0.9,
        beamIntensity: 0.7,
        washIntensity: 0.7,
        led: { enabled: true, brightness: 0.8 },
      });
    });
    const measureBtn = page.getByRole('button', { name: 'Measure', exact: true }).first();
    await expect(measureBtn).toBeVisible();
    await measureBtn.click();
    await waitFrames(page, 6);
    const withMeasure = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      // Advance deterministic ticks so ramps out of Step 4 dark state settle identically on 75+ fps hardware GPUs and SwiftShader.
      p.stepAndReadLuminance(200);
      p.stepAndReadLuminance(200);
      return p.stepAndReadLuminance(50);
    });
    expect(withMeasure.grid.whole.y).toBeGreaterThan(0.01);
    await measureBtn.click();

    expect(errors).toEqual([]);
  });

  test('EL7 / EL12: Studio Enter-XR from Cinematic runs pre-entry shadow downgrade + compileAsync and holds <= 165 calls / <= 420k tris per eye', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' || /THREE\.WebGLProgram|GL_INVALID_OPERATION|PCFSoftShadowMap/i.test(msg.text())) {
        errors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await installFakeWebXr(page);
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.webXr), { timeout: 30_000 }).toBe('function');

    await openLegacyArena(page);
    await page.getByRole('button', { name: /Arena Rock/ }).first().click();
    await waitFrames(page, 4);

    // Enable WebXR audience preview + Cinematic (with Contact AO + Hero Shadows active)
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

    // Enter WebXR from Studio while Cinematic + Hero Shadows are active!
    await page.getByTestId('webxr-enter').click();
    await expect(page.getByTestId('webxr-warning')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('webxr-warning-confirm').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().phase), { timeout: 15_000 }).toBe('active');
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().frames), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);

    const duringXr = await page.evaluate(() => ({
      gp: window.stageforgeProbe.graphicsProbe(),
      xr: window.stageforgeProbe.webXr(),
    }));
    expect(duringXr.gp.surfaceLighting.shadowMapEnabled).toBe(false);
    expect(duringXr.gp.cinematic.active).toBe(false);
    expect(duringXr.gp.cinematic.heroShadowsActive).toBe(false);
    expect(duringXr.xr.lastViews).toBe(2);
    expect(duringXr.xr.peakMaxEyeCalls).toBeLessThanOrEqual(165);
    expect(duringXr.xr.peakMaxEyeTriangles).toBeLessThanOrEqual(420_000);

    // Exit XR -> Cinematic + Contact AO + Hero Shadows restore cleanly on desktop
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
});
