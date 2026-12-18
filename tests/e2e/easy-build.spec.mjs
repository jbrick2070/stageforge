import { expect, test } from '@playwright/test';

async function assertCentresUncovered(page, selector) {
  const issues = await page.evaluate((sel) => {
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      if (!hit || !el.contains(hit)) {
        out.push(`${sel} (${el.getAttribute('data-testid') || el.textContent?.trim()}): hit ${hit?.tagName}.${hit?.className}`);
      }
    }
    return out;
  }, selector);
  expect(issues).toEqual([]);
}

test('Easy Build kits, tap-to-place, undo/redo, sliders, room, mood and Stage designer handoff', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  // Also check cinema-build at 1280 in cinema mode first via Watch
  await page.getByTestId('mode-rail-watch').click();
  await expect(page.getByTestId('cinema-build')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('easy-cinema-1280.png') });
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();

  await page.getByTestId('easy-kit-club').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id))
    .toBe('easy-row-0');

  await page.screenshot({ path: test.info().outputPath('easy-build-club-1280.png') });

  await page.getByTestId('easy-part-l').click();
  await page.getByTestId('easy-part-l').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(4);

  await page.getByTestId('easy-undo').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(2);

  await page.getByTestId('easy-redo').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(4);

  await page.getByTestId('easy-width').fill('9');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().stageWidth))
    .toBe(9);

  await page.getByTestId('easy-room-arena').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().venue))
    .toBe('arena');

  await page.getByTestId('easy-mood-4').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().primaryColor))
    .toBe('#9974ff');

  await page.getByTestId('easy-build-pro-designer').click();
  await expect(page.getByRole('dialog', { name: 'Stage designer' })).toBeVisible();
});

test.describe('phone cinema-build button', () => {
  test.use({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
  });

  test('cinema-build fits 375x667 at >=44px and never overlaps cinema tools, status stack, or demo card', async ({ page }) => {
    await page.goto('/?probe&no-sw');

    const buildBtn = page.getByTestId('cinema-build');
    await expect(buildBtn).toBeVisible();
    const box = await buildBtn.boundingBox();
    expect(box).not.toBeNull();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    expect(box.y + box.height).toBeLessThanOrEqual(667);

    await assertCentresUncovered(page, '[data-testid="cinema-build"]');
    await assertCentresUncovered(page, '.cinema-tools button');
    await assertCentresUncovered(page, '.stage-status-stack > *');

    await page.locator('.cinema-tools').getByRole('button', { name: /Play demo/i }).tap();
    await expect(page.locator('.demo-progress-card, [data-testid="demo-progress-card"], .cinema-tools').first()).toBeVisible();

    await assertCentresUncovered(page, '[data-testid="cinema-build"]');
    await assertCentresUncovered(page, '.cinema-tools button');
    await assertCentresUncovered(page, '.stage-status-stack > *');

    await page.screenshot({ path: test.info().outputPath('easy-cinema-375.png') });
  });
});
