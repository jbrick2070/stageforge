import { expect, test } from '@playwright/test';

async function openFestivalStarter(page) {
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
  await page.getByTestId('mode-rail-watch').click();
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-festival').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id)).toBe('easy-row-0');
}

async function readFixtureWidths(page) {
  return page.evaluate(() => {
    const fixtures = window.stageforgeProbe.getOfflineSessionHost().movingFixtures;
    return fixtures.map((fx) => ({
      type: fx.type,
      isFloor: Boolean(fx.isFloor),
      zoom: fx.lastZoomScale,
      intensity: fx.lastPreviewIntensity,
    }));
  });
}

test('Sprint 179: Star widens hanging beams, leaves floor/wash unchanged, supports undo/redo and blackout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFestivalStarter(page);

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().movingFixtures.length)).toBeGreaterThan(0);
  const before = await readFixtureWidths(page);
  const hangingBefore = before.filter((f) => f.type === 'beam' && !f.isFloor);
  const otherBefore = before.filter((f) => !(f.type === 'beam' && !f.isFloor));
  expect(hangingBefore.length).toBeGreaterThan(0);

  await page.getByTestId('easy-patterns').click();
  await expect(page.getByTestId('easy-patterns-panel')).toBeVisible();
  await page.getByTestId('easy-pattern-5').click();

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().gobos.slot), { timeout: 15_000 }).toBe(5);
  await expect.poll(async () => {
    const cur = await readFixtureWidths(page);
    return cur.filter((f) => f.type === 'beam' && !f.isFloor).every((f) => f.zoom >= 1.5);
  }, { timeout: 10_000 }).toBe(true);

  const after = await readFixtureWidths(page);
  const otherAfter = after.filter((f) => !(f.type === 'beam' && !f.isFloor));
  expect(otherAfter.map((f) => f.zoom)).toEqual(otherBefore.map((f) => f.zoom));

  await page.getByTestId('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().gobos.slot), { timeout: 10_000 }).toBe(0);
  await expect.poll(async () => {
    const cur = await readFixtureWidths(page);
    return cur.filter((f) => f.type === 'beam' && !f.isFloor).map((f) => f.zoom);
  }, { timeout: 10_000 }).toEqual(hangingBefore.map((f) => f.zoom));

  await page.getByTestId('easy-redo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().gobos.slot), { timeout: 10_000 }).toBe(5);

  await page.keyboard.press('k');
  await expect.poll(async () => {
    const cur = await readFixtureWidths(page);
    return cur.every((f) => f.intensity === 0);
  }, { timeout: 10_000 }).toBe(true);
});

test('Sprint 179: Rings stays active and keeps Auto-LD running while demo plays', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFestivalStarter(page);

  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByTestId('easy-patterns').click();
  await page.getByTestId('easy-pattern-7').click();

  await expect(page.getByTestId('easy-lights-driver')).toHaveAttribute('data-auto', 'true');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().gobos.slot), { timeout: 15_000 }).toBe(7);

  await page.waitForTimeout(2000);
  await expect(page.getByTestId('easy-lights-driver')).toHaveAttribute('data-auto', 'true');
  const slot = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().gobos.slot);
  expect(slot).toBe(7);
  const widths = await readFixtureWidths(page);
  expect(widths.filter((f) => f.type === 'beam' && !f.isFloor).every((f) => f.zoom >= 1.5)).toBe(true);
});

test('Sprint 179: Automatic lights without a song keep Star pattern after 12 seconds', async ({ page }) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFestivalStarter(page);

  const chip = page.getByTestId('easy-lights-driver');
  if ((await chip.getAttribute('data-auto')) !== 'true') {
    await chip.click();
  }
  await expect(chip).toHaveAttribute('data-auto', 'true');

  await page.getByTestId('easy-patterns').click();
  await page.getByTestId('easy-pattern-5').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().gobos.slot), { timeout: 15_000 }).toBe(5);

  await page.waitForTimeout(12_000);
  const slotAfter = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().gobos.slot);
  expect(slotAfter).toBe(5);
});

test.describe('390x844 phone Light patterns panel', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Sprint 179: phone layout shows Star inside visible panel with >= 39.5px buttons and no sideways scroll', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
    const buildBtn = page.getByTestId('cinema-build');
    if (!(await buildBtn.isVisible().catch(() => false))) {
      await page.getByTestId('mode-rail-watch').click();
    }
    await buildBtn.click();
    await expect(page.getByTestId('easy-build-panel')).toBeVisible();
    await page.getByTestId('easy-kit-festival').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id)).toBe('easy-row-0');

    await page.getByTestId('easy-tab-mood').click();
    await page.getByTestId('easy-looks').click();
    await expect(page.getByTestId('easy-looks-panel')).toBeVisible();

    await page.getByTestId('easy-patterns').click();
    await expect(page.getByTestId('easy-patterns-panel')).toBeVisible();
    await expect(page.getByTestId('easy-looks-panel')).toBeHidden();

    // Wait for requestAnimationFrame scrollIntoView to settle.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const metrics = await page.evaluate(() => {
      const body = document.querySelector('.easy-sheet-body');
      const panel = document.querySelector('[data-testid="easy-patterns-panel"]');
      const star = document.querySelector('[data-testid="easy-pattern-5"]');
      const bodyRect = body.getBoundingClientRect();
      const starRect = star.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const buttons = [...panel.querySelectorAll('button')].map((b) => ({
        id: b.getAttribute('data-testid') || b.textContent?.trim(),
        h: b.getBoundingClientRect().height,
      }));
      return {
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 ||
          body.scrollWidth > body.clientWidth + 1,
        starInsideBody: starRect.top >= bodyRect.top - 1 && starRect.bottom <= bodyRect.bottom + 1,
        starInsidePanel: starRect.top >= panelRect.top - 1 && starRect.bottom <= panelRect.bottom + 1,
        buttons,
      };
    });

    expect(metrics.overflowX).toBe(false);
    expect(metrics.starInsideBody).toBe(true);
    expect(metrics.starInsidePanel).toBe(true);
    for (const b of metrics.buttons) {
      expect(b.h, `button ${b.id} height`).toBeGreaterThanOrEqual(39.5);
    }
  });
});
