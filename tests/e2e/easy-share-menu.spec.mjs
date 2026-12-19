import { expect, test } from '@playwright/test';

test('Share menu shows three choices, opens clip box, and saves .sfshow via picker', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-share').click();

  const panel = page.getByTestId('easy-share-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('easy-share-stage')).toBeVisible();
  await expect(page.getByTestId('easy-share-video')).toBeVisible();
  await expect(page.getByTestId('easy-share-show')).toBeVisible();
  await expect(panel).toContainText("Your song isn't");
  await page.screenshot({ path: test.info().outputPath('sprint129-share-1280.png') });

  await page.getByTestId('easy-share-video').click();
  await expect(page.getByTestId('easy-clip-panel')).toBeVisible();
  await page.getByTestId('capture-close').click();

  await page.evaluate(() => {
    window.__pickedSfshowName = '';
    window.showSaveFilePicker = async (opts) => {
      window.__pickedSfshowName = opts?.suggestedName || '';
      return {
        name: window.__pickedSfshowName,
        createWritable: async () => ({
          write: async () => {},
          close: async () => {},
          abort: async () => {},
        }),
      };
    };
  });

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-share').click();
  await page.getByTestId('easy-share-show').click();
  await expect.poll(() => page.evaluate(() => window.__pickedSfshowName)).toMatch(/\.sfshow$/);
});

test.describe('phone share menu', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Share menu fits 390x844 phone with >=40px buttons', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').click();
    await page.getByTestId('easy-kit-club').click();
    await page.getByTestId('easy-share').click();
    const panel = page.getByTestId('easy-share-panel');
    await expect(panel).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('sprint129-share-390.png') });
    const h = await page.getByTestId('easy-share-stage').evaluate((el) => el.getBoundingClientRect().height);
    expect(h).toBeGreaterThanOrEqual(40);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(390);
  });
});
