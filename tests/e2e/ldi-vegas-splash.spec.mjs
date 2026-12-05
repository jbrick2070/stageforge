import { expect, test } from '@playwright/test';

test('First visitor launch displays the LDI engineering sprint board, backdrop artwork, and live UI resolution', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const splash = page.getByRole('dialog', { name: 'STAGEFORGE 3D', exact: true });
  await expect(splash).toBeVisible({ timeout: 15_000 });
  await expect(splash).toContainText('WELCOME TO FABULOUS LDI LAS VEGAS');
  await expect(splash).toContainText('FAST 2D→3D STAGE BUILDER · REAL-TIME LIGHTING & VR');
  await expect(splash).toContainText(/sketch stages, truss paths, fixtures, and custom 3D scenery/i);
  await expect(splash).not.toContainText(/deep QA across DMX, GDTF, MVR/i);
  await expect(splash).not.toContainText(/boring day job|healthcare|amateurs|vibe-coded|\$50k|all week/i);

  const headliner = splash.getByRole('region', { name: 'LDI XR headliner preview' });
  await expect(headliner).toBeVisible();
  await expect(headliner).toContainText('LDI HEADLINER');
  await expect(headliner).toContainText('Universal WebXR 360° VR Stage Walkthrough');

  const shipped = splash.getByRole('region', { name: 'Shipped capabilities live now' });
  const upcoming = splash.getByRole('region', { name: 'Upcoming engineering roadmap' });
  await expect(upcoming.getByRole('heading')).toHaveText('NEXT UP · STAGEFORGE ROADMAP');
  await expect(shipped.locator('.ldi-card-id').nth(0)).toHaveText('V1');
  await expect(shipped.locator('.ldi-card-id').nth(1)).toHaveText('V2');
  await expect(shipped.locator('.ldi-card-id').nth(2)).toHaveText('V3');
  await expect(shipped.locator('.ldi-card-id').nth(3)).toHaveText('V4');
  await expect(shipped.locator('.ldi-card-id').nth(4)).toHaveText('V2b');
  await expect(shipped.locator('.ldi-card-id').nth(5)).toHaveText('V2c');
  await expect(shipped.getByRole('listitem').nth(1)).toContainText('Fast 2D→3D Stage & Truss Builder');
  await expect(upcoming.locator('.ldi-card-id')).toHaveText(['XR3']);
  await expect(upcoming.locator('.ldi-card-status')).toHaveText(['NEXT']);
  for (const region of [shipped, upcoming]) {
    const cards = region.getByRole('listitem');
    await expect(cards.first()).toBeVisible();
    for (const card of await cards.all()) {
      await expect(card.locator('.ldi-card-id')).toHaveText(/\S/);
      await expect(card.locator('.ldi-card-title')).toHaveText(/\S/);
    }
  }
  for (const card of await upcoming.getByRole('listitem').all()) {
    await expect(card.locator('.ldi-card-status')).toHaveText(/\S/);
  }

  const backdrop = splash.locator('.ldi-splash-bg');
  await expect.poll(() => backdrop.evaluate((img) => (
    img.complete && img.naturalWidth > 800 && img.naturalHeight > 400
    && new URL(img.currentSrc).pathname.endsWith('.webp')
  ))).toBe(true);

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
  await expect.poll(() => splash.evaluate((el) => Math.max(
    ...[document.documentElement, el, el.querySelector('.ldi-splash-content')]
      .map((node) => node.scrollWidth - node.clientWidth),
  ))).toBe(0);
  await page.keyboard.press('Escape');
  await expect(splash).toBeHidden();
});
