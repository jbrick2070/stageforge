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
