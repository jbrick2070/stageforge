import { expect, test } from '@playwright/test';

const pollOptions = { timeout: 25_000 };

test('Detroit Show Dock stays docked below stage center on 375px phone and desktop, hides cleanly, and requires confirmation to leave', async ({ page }) => {
  test.setTimeout(90_000);
  // 1. iPhone SE / narrow phone width (375x667) — zero stage blocking, zero overflow, >= 40px step targets.
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/?probe&no-sw&concert=detroit&act=1');

  const dock = page.getByTestId('studio-concert-bar');
  await expect(dock).toBeVisible(pollOptions);
  await expect(dock).toContainText('Act 1/7');

  // Collapsed dock must never show a bare "Exit" button that tricks users into aborting the concert.
  await expect(dock.getByRole('button', { name: 'Exit', exact: true })).toHaveCount(0);

  // Measure geometry: collapsed dock sits in bottom half of the actual 3D stage area, <= 48px tall, zero horizontal overflow.
  const phoneGeom = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="studio-concert-bar"]');
    const stage = document.querySelector('.stage-show-hud');
    const prevBtn = d?.querySelector('button[aria-label="Previous act"]');
    const nextBtn = d?.querySelector('button[aria-label="Next act"]');
    if (!d || !stage || !prevBtn || !nextBtn) return null;
    const dr = d.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const pr = prevBtn.getBoundingClientRect();
    const nr = nextBtn.getBoundingClientRect();
    return {
      dockTop: dr.top,
      dockBottom: dr.bottom,
      dockHeight: dr.height,
      dockLeft: dr.left,
      dockRight: dr.right,
      stageTop: sr.top,
      stageMidY: sr.top + sr.height * 0.5,
      viewportWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      prevHeight: pr.height,
      nextHeight: nr.height,
    };
  });
  expect(phoneGeom).not.toBeNull();
  expect(phoneGeom.dockHeight).toBeLessThanOrEqual(48);
  expect(phoneGeom.dockTop).toBeGreaterThanOrEqual(phoneGeom.stageMidY - 12);
  expect(phoneGeom.dockLeft).toBeGreaterThanOrEqual(0);
  expect(phoneGeom.dockRight).toBeLessThanOrEqual(phoneGeom.viewportWidth + 1);
  expect(phoneGeom.scrollWidth).toBeLessThanOrEqual(phoneGeom.viewportWidth + 1);
  expect(phoneGeom.prevHeight).toBeGreaterThanOrEqual(40);
  expect(phoneGeom.nextHeight).toBeGreaterThanOrEqual(40);

  // Tap the act pill to expand Acts 1-7 upward; tapping "Hide acts" closes the sheet while keeping Detroit playing.
  await dock.getByRole('button', { name: /Act 1\/7/ }).click();
  const sheet = dock.getByRole('dialog', { name: 'Detroit 7-Act Concert acts' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: /Act 7/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Hide acts' }).click();
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => window.stageforgeProbe?.concertState()?.active)).toBe(true);

  // Re-open, tap "Leave concert...", verify concert is STILL playing and "Keep watching" has default focus.
  await dock.getByRole('button', { name: /Act 1\/7/ }).click();
  await dock.getByRole('button', { name: 'Leave Detroit concert' }).click();
  const keepBtn = dock.getByRole('button', { name: 'Keep watching', exact: true });
  await expect(keepBtn).toBeVisible();
  await expect(keepBtn).toBeFocused();
  expect(await page.evaluate(() => window.stageforgeProbe?.concertState()?.active)).toBe(true);

  // Tapping "Keep watching" cancels leaving without stopping the show.
  await keepBtn.click();
  await expect(dock.getByRole('button', { name: 'Leave Detroit concert' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => window.stageforgeProbe?.concertState()?.active)).toBe(true);

  // 1b. Landscape phone (667x375): opened acts sheet stays strictly below the TopBar header even when APC raises --progress-bottom.
  await page.setViewportSize({ width: 667, height: 375 });
  await dock.getByRole('button', { name: /Act 1\/7/ }).click();
  await expect(sheet).toBeVisible();
  const landscapeBounds = await page.evaluate(() => {
    const header = document.querySelector('header.stage-transport');
    const dialog = document.querySelector('#concert-acts-sheet');
    if (!header || !dialog) return null;
    return { headerBottom: header.getBoundingClientRect().bottom, sheetTop: dialog.getBoundingClientRect().top };
  });
  expect(landscapeBounds).not.toBeNull();
  expect(landscapeBounds.sheetTop).toBeGreaterThanOrEqual(landscapeBounds.headerBottom - 1);
  // Simulate APC lost-controller banner raising --progress-bottom to 100px: sheet must STILL stay below TopBar.
  const apcLandscapeBounds = await page.evaluate(() => {
    const hud = document.querySelector('.stage-show-hud');
    const header = document.querySelector('header.stage-transport');
    const dialog = document.querySelector('#concert-acts-sheet');
    if (!hud || !header || !dialog) return null;
    hud.style.setProperty('--progress-bottom', '100px');
    const result = { headerBottom: header.getBoundingClientRect().bottom, sheetTop: dialog.getBoundingClientRect().top };
    hud.style.removeProperty('--progress-bottom');
    return result;
  });
  expect(apcLandscapeBounds).not.toBeNull();
  expect(apcLandscapeBounds.sheetTop).toBeGreaterThanOrEqual(apcLandscapeBounds.headerBottom - 1);
  await sheet.getByRole('button', { name: 'Hide acts' }).click();
  await expect(sheet).toHaveCount(0);

  // 2. Desktop width (1280x800): inline 360° VR link visible, collapsed dock stays sleek and bottom-docked.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dock.getByRole('link', { name: '360° VR', exact: true })).toBeVisible();
  const desktopGeom = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="studio-concert-bar"]');
    const stage = document.querySelector('.stage-show-hud');
    if (!d || !stage) return null;
    const dr = d.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    return { dockHeight: dr.height, dockTop: dr.top, stageMidY: sr.top + sr.height * 0.5 };
  });
  expect(desktopGeom).not.toBeNull();
  expect(desktopGeom.dockHeight).toBeLessThanOrEqual(48);
  expect(desktopGeom.dockTop).toBeGreaterThan(desktopGeom.stageMidY);

  // Regression: editing bottom console controls while running Detroit Act 1 (tagged catalogId + dmxMode + dmxChannels)
  // must save local session recovery cleanly without throwing "with catalogId must also specify dmxMode and dmxChannels".
  await page.getByRole('button', { name: 'Jade', exact: true }).click();
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5_000 });
  await expect(page.getByTestId('session-recovery-alert')).toHaveCount(0);
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase('stageforge-session-recovery-v1');
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });

  // Deliberate 3-tap leave exits cleanly back to Signal Tower.
  await dock.getByRole('button', { name: /Act 1\/7/ }).click();
  await dock.getByRole('button', { name: 'Leave Detroit concert' }).click();
  await dock.getByRole('button', { name: 'Confirm leave Detroit concert' }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: false,
    rigVenue: 'arena',
  });
  await expect(dock).toHaveCount(0);
});
