import { expect, test } from '@playwright/test';

test('plain front door shows three picture cards, one green Start button, focus, and fits 1280x720 without scrolling', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByTestId('start-watch-detroit')).toBeVisible();
  await expect(panel.getByTestId('start-easy-build')).toBeVisible();
  await expect(panel.getByTestId('start-use-song')).toBeVisible();
  await expect(panel.getByTestId('start-open-show')).toBeVisible();
  await expect(panel.getByTestId('start-main-door')).toBeFocused();
  await expect(panel.locator('.is-vegas-primary')).toHaveCount(1);
  await expect(panel.getByTestId('start-main-door')).toHaveClass(/is-vegas-primary/);
  await expect(panel.getByRole('button', { name: 'Enter Live Stage', exact: true })).toHaveCount(0);

  // All three card images loaded at 480px naturalWidth.
  await expect.poll(async () => panel.locator('.start-pic-img').evaluateAll((imgs) => imgs.map((i) => i.naturalWidth))).toEqual([480, 480, 480]);

  // Fits 1280x720 with no vertical scroll when More is closed and there are no recent shows.
  const scrollCheck = await panel.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(scrollCheck).toBeLessThanOrEqual(1);

  await expect(panel.getByTestId('start-import-mvr')).toBeHidden();
  await expect(panel.getByTestId('start-new-show')).toBeHidden();
  await expect(panel.getByTestId('start-empty-stage')).toBeHidden();

  await page.screenshot({ path: test.info().outputPath('s165-start-1280.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: test.info().outputPath('s165-start-1440.png') });
  await page.setViewportSize({ width: 1280, height: 720 });

  await panel.getByTestId('start-more-toggle').click();
  await expect(panel.getByTestId('start-import-mvr')).toBeVisible();
  await expect(panel.getByTestId('start-new-show')).toBeVisible();
  await expect(panel.getByTestId('start-empty-stage')).toBeVisible();

  await panel.getByTestId('start-empty-stage').click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await expect(page.getByTestId('easy-totals')).toContainText('0 lights');
});

test('aborted card pictures still keep all three Start cards usable with no broken image shown', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.route('**/kits/*.webp', (route) => route.abort());
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => panel.locator('.start-pic-img').evaluateAll((imgs) => imgs.every((i) => getComputedStyle(i).display === 'none'))).toBe(true);
  await expect(panel.getByTestId('start-watch-detroit')).toBeVisible();
  await panel.getByTestId('start-easy-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
});

test('plain front door fits 375x667 and 390x844 phones without horizontal overflow (More closed and open)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: test.info().outputPath('s165-start-375.png') });

  const checkOverflow = async () => panel.evaluate((el) => {
    const content = el.querySelector('.start-panel-content');
    return {
      panel: el.scrollWidth - el.clientWidth,
      content: content ? content.scrollWidth - content.clientWidth : 0,
    };
  });

  expect(await checkOverflow()).toEqual({ panel: 0, content: 0 });
  await panel.getByTestId('start-more-toggle').click();
  expect(await checkOverflow()).toEqual({ panel: 0, content: 0 });

  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByTestId('start-more-toggle').click();
  expect(await checkOverflow()).toEqual({ panel: 0, content: 0 });
  await page.screenshot({ path: test.info().outputPath('s165-start-390.png') });
});
