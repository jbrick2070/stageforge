import { expect, test } from '@playwright/test';

test('Easy levels: Space plays and pauses, K toggles blackout; Pro keeps Space as blackout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?ui=focused&no-sw');

  const header = page.locator('header.stage-transport');
  await expect(header).toHaveAttribute('data-ui-density', 'focused');

  // Start the demo with Play demo, then pause it
  const playDemoBtn = page.getByRole('button', { name: 'Play demo', exact: true });
  await expect(playDemoBtn).toBeVisible();
  await playDemoBtn.click();

  const pauseBtn = page.getByRole('button', { name: 'Pause' });
  await expect(pauseBtn).toBeVisible({ timeout: 15_000 });
  await pauseBtn.click();
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  // Space plays in Easy levels
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10_000 });

  // Open Lights level and verify K toggles blackout on and off
  await page.getByTestId('mode-rail-light').click();
  const blackoutBtn = page.getByRole('button', { name: 'Operator blackout hold' });
  await expect(blackoutBtn).toBeVisible();
  await expect(blackoutBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(blackoutBtn).toContainText('[K]');

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('KeyK');
  await expect(blackoutBtn).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('KeyK');
  await expect(blackoutBtn).toHaveAttribute('aria-pressed', 'false');

  // Pro mode keeps Space as blackout
  await page.goto('/?ui=full&no-sw');
  const proBlackoutBtn = page.getByRole('button', { name: 'Operator blackout hold' });
  await expect(proBlackoutBtn).toBeVisible();
  await expect(proBlackoutBtn).toContainText('[SPACE]');
  await expect(proBlackoutBtn).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Space');
  await expect(proBlackoutBtn).toHaveAttribute('aria-pressed', 'true');
});
