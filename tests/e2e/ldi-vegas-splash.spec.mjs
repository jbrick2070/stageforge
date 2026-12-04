import { expect, test } from '@playwright/test';

test('First visitor launch displays the Las Vegas LDI Vibe-Coding Virtual Sprint Board splash, backdrop artwork, and live UI resolution indicator', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const splash = page.getByRole('dialog', { name: 'STAGEFORGE 3D', exact: true });
  await expect(splash).toBeVisible({ timeout: 15_000 });
  await expect(splash).toContainText('WELCOME TO FABULOUS LDI LAS VEGAS');
  await expect(splash).toContainText('LDI LAS VEGAS · LIVE ENGINEERING SPRINT BOARD');
  await expect(splash).not.toContainText(/boring|day job|healthcare/i);
  await expect(splash).toContainText('512-Slot Graphical DMX Patch Editor');
  await expect(splash).toContainText('Durable Layers, Classes');

  // Verify Las Vegas backdrop WebP artwork actually loaded cleanly (poll to avoid image decode race)
  await expect.poll(() => splash.locator('.ldi-splash-bg').evaluate((img) => ({
    complete: img.complete,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
  }))).toEqual(expect.objectContaining({
    complete: true,
    naturalWidth: expect.any(Number),
    naturalHeight: expect.any(Number),
  }));
  const imgStats = await splash.locator('.ldi-splash-bg').evaluate((img) => ({
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
  }));
  expect(imgStats.naturalWidth).toBeGreaterThan(800);
  expect(imgStats.naturalHeight).toBeGreaterThan(400);

  // Verify live UI resolution indicator inside Splash updates on resize
  const splashRes = splash.getByTestId('splash-resolution-indicator');
  await expect(splashRes).toContainText('1280×800');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(splashRes).toContainText('1440×900');

  // Enter Live Stage dismisses splash and persists session dismissal across reload
  await splash.getByRole('button', { name: /Enter (Live 3D )?Stage/i }).click();
  await expect(splash).toBeHidden();

  // TopBar resolution indicator and Display & safety readout show live resolution
  const topRes = page.getByTestId('ui-resolution-indicator');
  await expect(topRes).toBeVisible();
  await expect(topRes).toContainText('1440×900');

  await page.getByRole('button', { name: 'Display and safety settings' }).click();
  const displayRes = page.getByTestId('display-resolution-readout');
  await expect(displayRes).toBeVisible();
  await expect(displayRes).toContainText('1440×900');
  await page.keyboard.press('Escape');

  // Reloading stays dismissed for this session
  await page.reload();
  await expect(splash).toHaveCount(0);

  // Reopening from ? Help -> LDI Vegas Board works cleanly
  await page.locator('.transport-tools').getByRole('button', { name: 'Help and tutorial' }).click();
  const helpDialog = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
  await expect(helpDialog).toBeVisible();
  await helpDialog.getByRole('button', { name: 'LDI Vegas Board' }).click();
  await expect(helpDialog).toBeHidden();
  await expect(splash).toBeVisible();

  // Clicking 4-Step Interactive Guide switches directly to Help
  await splash.getByRole('button', { name: '4-Step Interactive Guide' }).click();
  await expect(splash).toBeHidden();
  await expect(helpDialog).toBeVisible();
  await page.keyboard.press('Escape');
});

test('LDI Vegas splash stays hidden in automated runs, ?probe, and ?view, and fits 375x667 phone with zero overflow on ?ldi', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.locator('.ldi-splash-modal')).toHaveCount(0);

  // Even when navigator.webdriver is false (real visitor), ?probe and ?view must never show the splash
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.goto('/?probe');
  await expect(page.locator('.ldi-splash-modal')).toHaveCount(0);

  await page.goto('/?view');
  await expect(page.locator('.ldi-splash-modal')).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/?ldi');
  const splash = page.getByRole('dialog', { name: 'STAGEFORGE 3D', exact: true });
  await expect(splash).toBeVisible({ timeout: 15_000 });
  const overflow = await splash.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(splash).toBeHidden();
});
