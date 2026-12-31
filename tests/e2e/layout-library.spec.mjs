import { expect, test } from '@playwright/test';

test('browse, remix, switch and undo a built-in stage layout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  const ui = (id) => page.getByTestId(id);
  const width = () => page.evaluate(() => window.stageforgeProbe.rig().platforms[0].width);
  await ui('mode-rail-build').click();
  await ui('browse-layouts').click();
  await expect(ui('layout-count')).toContainText('of 120');
  await ui('layout-category').selectOption({ label: 'Fashion & runways' });
  await ui('layout-next').click();
  await ui('layout-pick-finale-fan').click();
  await expect.poll(width).toBe(26);
  await ui('easy-layouts').click();
  await expect(ui('layout-pick-finale-fan')).toBeVisible();
  await ui('layout-category').selectOption('');
  await ui('layout-search').fill('amber room');
  await ui('layout-pick-amber-room').click();
  await expect.poll(width).toBe(6);
  await ui('easy-undo').click();
  await expect.poll(width).toBe(26);
});

test('first page shows 6 favourite pictures, search shows plans, and aborted images fall back cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  const ui = (id) => page.getByTestId(id);
  await ui('mode-rail-build').click();
  await ui('browse-layouts').click();
  const pics = page.locator('.layout-picture');
  await expect(pics).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    await expect.poll(() => pics.nth(i).evaluate((img) => img.complete && img.naturalWidth)).toBe(480);
  }
  await ui('layout-search').fill('gospel steps');
  await expect(page.locator('.layout-plan')).toHaveCount(1);
  await ui('layout-pick-gospel-steps').click();
  await expect(ui('easy-lights-driver')).toBeVisible();
  await expect(ui('easy-haze-hint')).toHaveCount(0);

  await page.route('**/kits/layout-*.webp', (route) => route.abort());
  await page.goto('/?probe&no-sw&ui=focused');
  await ui('mode-rail-build').click();
  const startingStages = ui('easy-start-over');
  const browseLayouts = ui('browse-layouts');
  await expect(startingStages.or(browseLayouts).filter({ visible: true }).first()).toBeVisible();
  if (await startingStages.isVisible()) {
    await startingStages.click();
  }
  await browseLayouts.click();
  await expect(page.locator('.layout-plan')).toHaveCount(6);
  await expect(page.locator('.layout-picture')).toHaveCount(0);
  await ui('layout-pick-amber-room').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms[0].width)).toBe(6);
});

test('gallery chunk failure shows retry button and recovers once connection returns', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    let block = true;
    await page.route('**/LayoutGallery*.{js,tsx}', (route) => (block ? route.abort() : route.continue()));
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('mode-rail-build').click();
    await page.getByTestId('browse-layouts').click();
    await expect(page.getByTestId('layout-retry')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Back to starters', exact: true }).click();
    await expect(page.getByTestId('browse-layouts')).toBeVisible();
    await expect(page.getByTestId('easy-kit-club')).toBeVisible();
    await page.getByTestId('browse-layouts').click();
    await expect(page.getByTestId('layout-retry')).toBeVisible();
    block = false;
    await page.getByTestId('layout-retry').click();
    await expect(page.getByTestId('layout-count')).toContainText('of 120', { timeout: 15_000 });
  } finally {
    await context.close();
  }
});

test('switching layouts clears the selected stage piece', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  const ui = (id) => page.getByTestId(id);
  await ui('mode-rail-build').click();
  await ui('browse-layouts').click();
  await ui('layout-search').fill('award stairs');
  await ui('layout-pick-award-stairs').click();
  await ui('easy-mode-pieces').click();
  const pieceHandle = page.getByTestId('easy-piece-row-1');
  await expect(pieceHandle).toBeVisible({ timeout: 10_000 });
  await pieceHandle.click();
  await expect(ui('easy-piece-bar')).toBeVisible();
  await ui('easy-layouts').click();
  await ui('layout-search').fill('grid tunnel');
  await ui('layout-pick-grid-tunnel').click();
  await expect(ui('easy-piece-bar')).toHaveCount(0);
});
