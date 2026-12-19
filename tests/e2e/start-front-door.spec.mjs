import { expect, test } from '@playwright/test';

test('plain front door shows hero and core tiles, hides pro items under More, and Empty stage opens Easy Build with 0 lights', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByTestId('start-watch-detroit')).toBeVisible();
  await expect(panel.getByTestId('start-easy-build')).toBeVisible();
  await expect(panel.getByTestId('start-use-song')).toBeVisible();
  await expect(panel.getByTestId('start-open-show')).toBeVisible();

  await expect(panel.getByTestId('start-import-mvr')).toBeHidden();
  await expect(panel.getByTestId('start-new-show')).toBeHidden();
  await expect(panel.getByTestId('start-empty-stage')).toBeHidden();

  await panel.screenshot({ path: test.info().outputPath('sprint119-start-closed-1280.png') });

  await panel.getByTestId('start-more-toggle').click();
  await expect(panel.getByTestId('start-import-mvr')).toBeVisible();
  await expect(panel.getByTestId('start-new-show')).toBeVisible();
  await expect(panel.getByTestId('start-empty-stage')).toBeVisible();

  await panel.getByTestId('start-empty-stage').click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await expect(page.getByTestId('easy-totals')).toContainText('0 lights');
});

test('plain front door fits 375x667 phone without horizontal overflow (More closed and open)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });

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
  await panel.screenshot({ path: test.info().outputPath('sprint119-start-open-375.png') });
});
