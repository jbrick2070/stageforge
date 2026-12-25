import { expect, test } from '@playwright/test';

test('Sprint 158: pick all 4 new starter stages, keep in My stages across reload, star, rename without changing LED text, remove, and Back keeps stage', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();

  // Pick all 4 new starter stages via Starting stages
  for (const id of ['catwalk', 'towers', 'deep-sea', 'gate']) {
    await page.getByTestId(`easy-kit-${id}`).click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms?.length ?? 0)).toBeGreaterThan(1);
    await page.getByTestId('easy-start-over').click();
    await expect(page.getByTestId('easy-kits-back')).toBeVisible();
  }

  // Back leaves the active stage untouched
  const beforeBack = await page.evaluate(() => JSON.stringify(window.stageforgeProbe.rig()));
  await page.getByTestId('easy-kits-back').click();
  expect(await page.evaluate(() => JSON.stringify(window.stageforgeProbe.rig()))).toBe(beforeBack);

  // Keep in My stages -> survives reload
  await page.getByTestId('easy-keep').click();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Kept in My stages, in this browser only.');
  await page.reload();
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-start-over').click();
  const mySection = page.getByTestId('easy-my-stages');
  await expect(mySection).toBeVisible();
  await expect(mySection).toContainText('My stage 1');

  // Star, rename (LED text stays default), open, and remove with in-card confirm
  const openBtn = mySection.locator('[data-testid^="easy-my-open-"]').first();
  const idAttr = await openBtn.getAttribute('data-testid');
  const stageId = idAttr.replace('easy-my-open-', '');
  await page.getByTestId(`easy-my-star-${stageId}`).click();
  await expect(page.getByTestId(`easy-my-star-${stageId}`)).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId(`easy-my-rename-${stageId}`).click();
  await page.getByTestId(`easy-my-rename-input-${stageId}`).fill('Saved Gate');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(mySection).toContainText('Saved Gate');

  await openBtn.click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe('STAGEFORGE // WORLD TOUR');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms?.length ?? 0)).toBe(4);

  await page.getByTestId('easy-start-over').click();
  await page.getByTestId(`easy-my-remove-${stageId}`).click();
  await page.getByTestId(`easy-my-remove-yes-${stageId}`).click();
  await expect(page.getByTestId('easy-my-stages')).toHaveCount(0);
});

test.describe('390x844 phone My stages overflow check', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Sprint 158: picker and My stages do not scroll horizontally on a 390 px phone', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').click({ timeout: 30_000 });
    await page.getByTestId('easy-kit-catwalk').click();
    await page.getByRole('tab', { name: 'Mood' }).click();
    await page.getByTestId('easy-keep').click();
    await page.getByTestId('easy-start-over').click();
    await expect(page.getByTestId('easy-my-stages')).toBeVisible();
    const overflow = await page.evaluate(() => {
      const scroller = document.querySelector('.easy-build-kits');
      return scroller ? scroller.scrollWidth - scroller.clientWidth : 0;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test('Sprint 163: My stages shows storage error without hiding saved stages and clears after success', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-keep').click();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Kept in My stages, in this browser only.');

  // Block writes to My stages key only.
  await page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    window.__origSetItem = orig;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'stageforge.easystages.v1') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return orig.call(this, k, v);
    };
  });

  // Keep in Build reports the error in status line.
  await page.getByTestId('easy-keep').click();
  await expect(page.getByTestId('easy-build-status')).not.toHaveText('Kept in My stages, in this browser only.');

  // Star in picker shows easy-my-error and keeps the list visible.
  await page.getByTestId('easy-start-over').click();
  const mySection = page.getByTestId('easy-my-stages');
  await expect(mySection).toBeVisible();
  const openBtn = mySection.locator('[data-testid^="easy-my-open-"]').first();
  const stageId = (await openBtn.getAttribute('data-testid')).replace('easy-my-open-', '');
  await page.getByTestId(`easy-my-star-${stageId}`).click();
  await expect(page.getByTestId('easy-my-error')).toBeVisible();
  await expect(mySection).toContainText('My stage 1');

  // Restore writes; a succeeding star clears easy-my-error.
  await page.evaluate(() => {
    if (window.__origSetItem) Storage.prototype.setItem = window.__origSetItem;
  });
  await page.getByTestId(`easy-my-star-${stageId}`).click();
  await expect(page.getByTestId('easy-my-error')).toHaveCount(0);
  await expect(page.getByTestId(`easy-my-star-${stageId}`)).toHaveAttribute('aria-pressed', 'true');
});

test('Sprint 175: kept stage shows 256px picture, remove cleans key, picture quota error keeps stage, blackout skips picture', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-keep').click();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Kept in My stages, in this browser only.');
  await page.getByTestId('easy-start-over').click();
  const mySection = page.getByTestId('easy-my-stages');
  const pic = mySection.locator('.easy-my-picture').first();
  await expect(pic).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => pic.evaluate((img) => img.complete && img.naturalWidth)).toBe(256);

  const openBtn = mySection.locator('[data-testid^="easy-my-open-"]').first();
  const firstId = (await openBtn.getAttribute('data-testid')).replace('easy-my-open-', '');
  expect(await page.evaluate((id) => Boolean(localStorage.getItem(`stageforge.easystagepics.v1.${id}`)), firstId)).toBe(true);

  // Removing the stage removes its picture key too
  await page.getByTestId(`easy-my-remove-${firstId}`).click();
  await page.getByTestId(`easy-my-remove-yes-${firstId}`).click();
  await expect(page.getByTestId('easy-my-stages')).toHaveCount(0);
  expect(await page.evaluate((id) => localStorage.getItem(`stageforge.easystagepics.v1.${id}`), firstId)).toBeNull();

  // Blocked picture writes never stop keeping the stage or change the status message
  await page.getByTestId('easy-kit-catwalk').click();
  await page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    window.__origPicSetItem = orig;
    Storage.prototype.setItem = function (k, v) {
      if (String(k).startsWith('stageforge.easystagepics.v1.')) {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return orig.call(this, k, v);
    };
  });
  await page.getByTestId('easy-keep').click();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Kept in My stages, in this browser only.');
  await page.evaluate(() => {
    if (window.__origPicSetItem) Storage.prototype.setItem = window.__origPicSetItem;
  });

  // Keeping during operator blackout skips the picture with no error
  await page.keyboard.press('k');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().operatorBlackout)).toBe(true);
  await page.getByTestId('easy-keep').click();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Kept in My stages, in this browser only.');
  await page.getByTestId('easy-start-over').click();
  await expect(mySection.locator('.easy-my-picture')).toHaveCount(0);
  const picKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('stageforge.easystagepics.v1.')));
  expect(picKeys).toEqual([]);
});
