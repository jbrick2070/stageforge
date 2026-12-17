import { expect, test } from '@playwright/test';

test.describe('Wave D2 — Explicit Graphics Quality Presets & Slim Display Popover', () => {
  test('fresh desktop boots Auto -> Balanced, switches presets across reload, and promotes managed Advanced toggles to Custom', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');

    // Fresh desktop (high tier): Auto -> Balanced (the good effects are ON; the heavier Cinematic passes stay OFF)
    const initial = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(initial.tier).toBe('high');
    expect(initial.quality.preset).toBe('auto');
    expect(initial.quality.effectivePreset).toBe('balanced');
    expect(initial.quality.showBalancedOffer).toBe(false);
    expect(initial.settings.deckSheen).toBe(true);
    expect(initial.settings.ledAngularResponse).toBe(true);
    expect(initial.settings.crowdLighting).toBe(true);
    expect(initial.settings.prismPools).toBe(true);
    expect(initial.settings.litPuffs).toBe(true);
    expect(initial.settings.ildaScanEnergy).toBe(true);
    expect(initial.settings.fallingCo2).toBe(true);

    // Probe setQualityPreset does not write stageforge.quality.v1 to localStorage (persist=false by default).
    await page.evaluate(() => window.stageforgeProbe.setQualityPreset('cinematic'));
    expect(await page.evaluate(() => localStorage.getItem('stageforge.quality.v1'))).toBeNull();
    await page.evaluate(() => window.stageforgeProbe.setQualityPreset('auto'));

    // Open Display popover: Preset bar at top, readout shows Auto -> Balanced, Advanced starts collapsed, no Try Balanced offer.
    await page.getByTestId('display-settings-toggle').click();
    await expect(page.getByTestId('quality-preset-bar')).toBeVisible();
    await expect(page.getByTestId('quality-preset-auto')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('quality-preset-auto')).toHaveAttribute('tabindex', '0');
    await expect(page.getByTestId('quality-preset-performance')).toHaveAttribute('tabindex', '-1');
    await expect(page.getByTestId('quality-effective-readout')).toContainText('Auto → Balanced · High tier');
    await expect(page.getByTestId('quality-try-balanced-banner')).toHaveCount(0);
    await expect(page.getByTestId('display-advanced-details')).not.toHaveAttribute('open', '');

    // Keyboard roving tabindex + Arrow/Home/End navigation across the preset radiogroup.
    await page.getByTestId('quality-preset-auto').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('quality-preset-performance')).toBeFocused();
    await expect(page.getByTestId('quality-preset-performance')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('End');
    await expect(page.getByTestId('quality-preset-cinematic')).toBeFocused();
    await expect(page.getByTestId('quality-preset-cinematic')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Home');
    await expect(page.getByTestId('quality-preset-auto')).toBeFocused();
    await expect(page.getByTestId('quality-preset-auto')).toHaveAttribute('aria-checked', 'true');

    // GPU diagnostics badge never claims 0 ms.
    const gpuBadge = await page.getByTestId('quality-gpu-diagnostics').textContent();
    expect(gpuBadge).toBeTruthy();
    expect(gpuBadge).not.toMatch(/\b0(\.0)? ms\b/);

    // Switch to Cinematic -> all 6 optics ON and persists across reload via stageforge.quality.v1.
    await page.getByTestId('quality-preset-cinematic').click();
    await expect(page.getByTestId('quality-preset-cinematic')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('quality-effective-readout')).toContainText('Cinematic · High tier');
    await expect.poll(() => page.evaluate(() => {
      const gp = window.stageforgeProbe.graphicsProbe();
      return {
        preset: gp.quality.preset,
        prism: gp.settings.prismPools,
        litPuffs: gp.settings.litPuffs,
        ilda: gp.settings.ildaScanEnergy,
        deckSheen: gp.settings.deckSheen,
      };
    })).toEqual({ preset: 'cinematic', prism: true, litPuffs: true, ilda: true, deckSheen: true });

    await page.reload();
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');
    const afterCinematicReload = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(afterCinematicReload.quality.preset).toBe('cinematic');
    expect(afterCinematicReload.settings.prismPools).toBe(true);
    expect(afterCinematicReload.settings.litPuffs).toBe(true);
    expect(afterCinematicReload.settings.ildaScanEnergy).toBe(true);

    // Switch to Performance -> all 6 optics OFF, bloom=half, aa=fxaa.
    await page.getByTestId('display-settings-toggle').click();
    await page.getByTestId('quality-preset-performance').click();
    const perfProbe = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(perfProbe.quality.preset).toBe('performance');
    expect(perfProbe.settings.bloom).toBe('half');
    expect(perfProbe.settings.aa).toBe('fxaa');
    expect(perfProbe.settings.deckSheen).toBe(false);
    expect(perfProbe.settings.ledAngularResponse).toBe(false);
    expect(perfProbe.settings.crowdLighting).toBe(false);
    expect(perfProbe.settings.prismPools).toBe(false);

    // Switch to Balanced, then toggle a non-preset flag (True colour) -> stays Balanced;
    // then toggle a preset-managed flag (prismPools) inside Advanced -> materializes Balanced into Custom.
    await page.getByTestId('quality-preset-balanced').click();
    await page.getByTestId('render-true-colour-checkbox').check();
    expect(await page.evaluate(() => window.stageforgeProbe.graphicsProbe().quality.preset)).toBe('balanced');
    expect(await page.evaluate(() => window.stageforgeProbe.graphicsProbe().quality.presentation.ledHdrGain)).toBe(false);
    await page.getByTestId('render-true-colour-checkbox').uncheck();

    await page.getByTestId('display-advanced-summary').click();
    await page.getByTestId('render-prism-pools-checkbox').uncheck();
    await expect(page.getByTestId('quality-preset-custom-badge')).toBeVisible();
    const customProbe = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(customProbe.quality.preset).toBe('custom');
    expect(customProbe.settings.prismPools).toBe(false);
    expect(customProbe.settings.deckSheen).toBe(true);
    expect(customProbe.settings.crowdLighting).toBe(true);
    expect(customProbe.settings.litPuffs).toBe(true);

    // Reload preserves Custom with exact edits.
    await page.reload();
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');
    const customAfterReload = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(customAfterReload.quality.preset).toBe('custom');
    expect(customAfterReload.settings.prismPools).toBe(false);
    expect(customAfterReload.settings.deckSheen).toBe(true);
  });

  test('S95: unticking Falling CO2 plume while on Auto turns the level into Custom and keeps the other new effects', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');
    const fresh = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(fresh.quality.preset).toBe('auto');
    expect(fresh.settings.fallingCo2).toBe(true);

    await page.getByTestId('display-settings-toggle').click();
    await expect(page.getByTestId('quality-effective-readout')).toContainText('Auto → Balanced');
    await page.getByTestId('display-advanced-summary').click();
    await expect(page.getByTestId('render-falling-co2-checkbox')).toBeChecked();
    await page.getByTestId('render-falling-co2-checkbox').uncheck();
    await expect(page.getByTestId('quality-preset-custom-badge')).toBeVisible();
    await expect(page.getByTestId('quality-effective-readout')).toContainText('Custom');
    const custom = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(custom.quality.preset).toBe('custom');
    expect(custom.settings.fallingCo2).toBe(false);
    expect(custom.settings.prismPools).toBe(true);
    expect(custom.settings.litPuffs).toBe(true);
    expect(custom.settings.ildaScanEnergy).toBe(true);
  });

  test('legacy render.v1-only install migrates to Custom with zero silent overrides and dismissible/acceptable Try Balanced CTA; mobile boots Auto -> Performance', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      if (!localStorage.getItem('__d2_seeded')) {
        localStorage.removeItem('stageforge.quality.v1');
        localStorage.setItem('stageforge.render.v1', JSON.stringify({
          bloom: 'half',
          aa: 'fxaa',
          deckSheen: false,
          ledAngularResponse: false,
          crowdLighting: true,
          prismPools: false,
        }));
        localStorage.setItem('__d2_seeded', '1');
      }
    });

    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');

    // Zero silent overrides on migrated legacy profile
    const migrated = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(migrated.quality.preset).toBe('custom');
    expect(migrated.quality.migratedFromLegacy).toBe(true);
    expect(migrated.quality.showBalancedOffer).toBe(true);
    expect(migrated.settings.bloom).toBe('half');
    expect(migrated.settings.aa).toBe('fxaa');
    expect(migrated.settings.deckSheen).toBe(false);
    expect(migrated.settings.crowdLighting).toBe(true);

    // CTA is visible in Display popover
    await page.getByTestId('display-settings-toggle').click();
    await expect(page.getByTestId('quality-try-balanced-banner')).toBeVisible();

    // Accept "Try Balanced graphics" -> upgrades to Balanced and hides banner across reload
    await page.getByTestId('quality-try-balanced-btn').click();
    await expect(page.getByTestId('quality-try-balanced-banner')).toHaveCount(0);
    const upgraded = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(upgraded.quality.preset).toBe('balanced');
    expect(upgraded.settings.deckSheen).toBe(true);
    expect(upgraded.settings.ledAngularResponse).toBe(true);
    expect(upgraded.settings.crowdLighting).toBe(true);
    expect(upgraded.settings.bloom).toBe('auto');

    await page.reload();
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');
    const afterUpgradeReload = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(afterUpgradeReload.quality.preset).toBe('balanced');
    expect(afterUpgradeReload.quality.showBalancedOffer).toBe(false);

    // Fresh phone-sized low-tier boot -> Auto resolves to Performance and popover fits 390px cleanly.
    await page.evaluate(() => {
      localStorage.removeItem('stageforge.quality.v1');
      localStorage.removeItem('stageforge.render.v1');
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');
    const phoneProbe = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(phoneProbe.tier).toBe('low');
    expect(phoneProbe.quality.preset).toBe('auto');
    expect(phoneProbe.quality.effectivePreset).toBe('performance');
    expect(phoneProbe.settings.bloom).toBe('half');
    expect(phoneProbe.settings.aa).toBe('fxaa');
    expect(phoneProbe.settings.deckSheen).toBe(false);

    await page.getByTestId('display-settings-toggle').click();
    await expect(page.getByTestId('quality-effective-readout')).toContainText('Auto → Performance · Low tier');
    const panelBox = await page.getByTestId('display-settings-panel').boundingBox();
    expect(panelBox).not.toBeNull();
    expect(panelBox.x).toBeGreaterThanOrEqual(0);
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(392);
  });
});
