import { expect, test } from '@playwright/test';

test('levels switch between Watch, Lights and Pro', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    window.sessionStorage.setItem('stageforge.ldiSplashDismissed.v1', '1');
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const header = page.locator('header.stage-transport');
  await expect(header).toHaveAttribute('data-ui-density', 'focused');

  const rail = page.getByTestId('studio-mode-rail');
  await expect(rail).toBeVisible();
  const ids = await rail.locator('[data-testid^="mode-rail-"]').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-testid')),
  );
  expect(ids).toEqual([
    'mode-rail-watch',
    'mode-rail-light',
    'mode-rail-build',
    'mode-rail-pro',
    'mode-rail-vr',
  ]);
  await expect(rail.getByTestId('mode-rail-light')).toContainText('Lights');

  await header.screenshot({ path: test.info().outputPath('levels-header-1280.png') });

  await rail.getByTestId('mode-rail-watch').click();
  await expect(page.locator('.cinema-tools')).toBeVisible();
  await expect(header).toHaveCount(0);

  await page.locator('button[title="Show desk (H)"]').click();
  await expect(header).toHaveAttribute('data-ui-density', 'focused');

  await rail.getByTestId('mode-rail-pro').click();
  await expect(header).toHaveAttribute('data-ui-density', 'full');
  await expect(page.getByTestId('mode-rail-easy')).toBeVisible();
  await expect(page.getByTestId('mode-rail-watch')).toHaveCount(0);

  await page.getByTestId('mode-rail-easy').click();
  await expect(header).toHaveAttribute('data-ui-density', 'focused');

  await page.reload();
  await expect(header).toHaveAttribute('data-ui-density', 'focused');
});

test.describe('phone level rail', () => {
  test.use({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
  });

  test('the level rail fits a phone', async ({ page }) => {
    await page.goto('/?ui=focused');

    await expect(page.locator('.cinema-tools')).toBeVisible();
    await page.locator('button[title="Show desk (H)"]').click();

    const header = page.locator('header.stage-transport');
    await expect(header).toBeVisible();

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(375);

    const pills = header.locator('[data-testid^="mode-rail-"]');
    const count = await pills.count();
    expect(count).toBe(4);
    await expect(header.getByTestId('mode-rail-pro')).toHaveCount(0);
    for (let i = 0; i < count; i++) {
      const box = await pills.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      expect(box.height).toBeGreaterThanOrEqual(40);
    }

    await header.screenshot({ path: test.info().outputPath('levels-header-375.png') });
  });
});
