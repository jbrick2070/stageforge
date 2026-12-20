import { expect, test } from '@playwright/test';

async function openDisplaySettings(page) {
  await page.getByRole('button', { name: 'Display and safety settings' }).click();
  await expect(page.getByTestId('render-calm-lights-checkbox')).toBeVisible();
}

test.describe('Calm lights (Sprint 135)', () => {
  test('desktop Display settings toggles Calm lights and updates automatic light levels', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?probe');
    await expect(page.locator('header.stage-transport')).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.autoLightLevels === 'function')).toBe(true);

    await openDisplaySettings(page);
    const checkbox = page.getByTestId('render-calm-lights-checkbox');
    await expect(checkbox).not.toBeChecked();

    const layout = await page.evaluate(() => {
      const reduced = document.querySelector('[data-testid="render-reduced-effects-checkbox"]')?.closest('label');
      const calm = document.querySelector('[data-testid="render-calm-lights-checkbox"]')?.closest('label');
      if (!reduced || !calm) return null;
      return {
        height: Math.round(calm.getBoundingClientRect().height),
        followsReduced: reduced.nextElementSibling === calm,
        beforeStatus: calm.nextElementSibling?.getAttribute('data-testid') === 'look-accessibility-status',
      };
    });
    expect(layout).toEqual({
      height: expect.any(Number),
      followsReduced: true,
      beforeStatus: true,
    });
    expect(layout.height).toBeGreaterThanOrEqual(44);

    // Find representative steps for movement, high blinder, and CO2 without audio playback.
    const found = await page.evaluate(() => {
      const scan = (stride) => {
        let moveStep = null;
        let blinderStep = null;
        let co2Step = null;
        for (let step = 0; step <= 1024; step += stride) {
          const levels = window.stageforgeProbe.autoLightLevels(step);
          if (moveStep === null && levels.movementSpeed > 0) moveStep = { step, off: levels };
          if (blinderStep === null && levels.blinderLevel > 0.15) blinderStep = { step, off: levels };
          if (co2Step === null && levels.co2Active === true) co2Step = { step, off: levels };
          if (moveStep && blinderStep && co2Step) break;
        }
        return { moveStep, blinderStep, co2Step };
      };
      const coarse = scan(4);
      return coarse.moveStep && coarse.blinderStep && coarse.co2Step ? coarse : scan(1);
    });
    expect(found.moveStep).not.toBeNull();
    expect(found.blinderStep).not.toBeNull();
    expect(found.co2Step).not.toBeNull();

    // Tick Calm lights via its label.
    await page.locator('label', { has: checkbox }).click();
    await expect(checkbox).toBeChecked();

    await expect.poll(() => page.evaluate((steps) => ({
      move: window.stageforgeProbe.autoLightLevels(steps.move),
      blinder: window.stageforgeProbe.autoLightLevels(steps.blinder),
      co2: window.stageforgeProbe.autoLightLevels(steps.co2),
    }), {
      move: found.moveStep.step,
      blinder: found.blinderStep.step,
      co2: found.co2Step.step,
    })).toEqual({
      move: expect.objectContaining({}),
      blinder: expect.objectContaining({ blinderLevel: 0.15 }),
      co2: expect.objectContaining({ co2Active: false }),
    });

    const calmMove = await page.evaluate((step) => window.stageforgeProbe.autoLightLevels(step).movementSpeed, found.moveStep.step);
    expect(Math.abs(calmMove - found.moveStep.off.movementSpeed * 0.6)).toBeLessThan(1e-6);

    // Untick Calm lights: all three return to off values.
    await page.locator('label', { has: checkbox }).click();
    await expect(checkbox).not.toBeChecked();
    await expect.poll(() => page.evaluate((steps) => ({
      move: window.stageforgeProbe.autoLightLevels(steps.move),
      blinder: window.stageforgeProbe.autoLightLevels(steps.blinder),
      co2: window.stageforgeProbe.autoLightLevels(steps.co2),
    }), {
      move: found.moveStep.step,
      blinder: found.blinderStep.step,
      co2: found.co2Step.step,
    })).toEqual({
      move: found.moveStep.off,
      blinder: found.blinderStep.off,
      co2: found.co2Step.off,
    });
  });

  test('phone 390x844 shows Calm lights row at >=44px without horizontal overflow', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    try {
      await page.goto('/?probe');
      const showDesk = page.locator('button[title="Show desk (H)"]');
      await expect(showDesk).toBeVisible({ timeout: 20_000 });
      await showDesk.click();
      await openDisplaySettings(page);

      const box = await page.locator('label', { has: page.getByTestId('render-calm-lights-checkbox') }).boundingBox();
      expect(box).not.toBeNull();
      expect(box.height).toBeGreaterThanOrEqual(44);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(390);
    } finally {
      await context.close();
    }
  });

  test('Pitch Viewer omits Calm lights from Display and safety settings', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?view&probe');
    const showControls = page.getByRole('button', { name: 'Show controls' });
    if (await showControls.isVisible({ timeout: 10_000 }).catch(() => false)) {
      await showControls.click();
    }
    const settingsBtn = page.getByRole('button', { name: 'Display and safety settings' });
    await expect(settingsBtn).toBeVisible({ timeout: 20_000 });
    await settingsBtn.click();
    await expect(page.getByTestId('render-reduced-effects-checkbox')).toBeVisible();
    await expect(page.getByTestId('render-calm-lights-checkbox')).toHaveCount(0);
  });
});
