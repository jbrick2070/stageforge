import { expect, test } from '@playwright/test';

const pollOptions = { timeout: 30_000 };

async function startDetroitWatch(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.goto('/');
  const startPanel = page.getByTestId('start-panel');
  await expect(startPanel).toBeVisible(pollOptions);
  await startPanel.getByTestId('start-main-door').click();
  await expect(startPanel).toBeHidden(pollOptions);
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true', pollOptions);
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible(pollOptions);
}

test('watch view fades after 4s of playback, wakes on move, ignores paused/open sheet, keeps blackout & safety live', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.startConcertAct === 'function', undefined, pollOptions);
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await page.keyboard.press('h');
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible(pollOptions);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible(pollOptions);

  // Move mouse to ensure awake, capture awake screenshot, wait >4s for idle.
  await page.mouse.move(640, 300);
  await expect(page.locator('main')).not.toHaveAttribute('data-watch-idle', /.+/);
  await page.screenshot({ path: testInfo.outputPath('s164-detroit-awake-1280.png') });

  await expect(page.locator('main')).toHaveAttribute('data-watch-idle', 'true', { timeout: 10_000 });
  await expect.poll(() => page.locator('.cinema-tools').evaluate((el) => getComputedStyle(el).opacity), { timeout: 5_000 }).toBe('0');
  await page.screenshot({ path: testInfo.outputPath('s164-detroit-idle-1280.png') });

  // Safety stack stays opacity 1 while idle.
  const statusOpacity = await page.locator('.stage-status-stack').evaluate((el) => getComputedStyle(el).opacity);
  expect(statusOpacity).toBe('1');

  // Blackout button works in one click even while idle.
  const boBtn = page.getByTestId('cinema-blackout');
  await boBtn.click();
  await expect(boBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.operatorBlackout?.() ?? window.stageforgeProbe?.showStateSummary?.()?.blackout)).toBe(true);
  await boBtn.click();
  await expect(boBtn).toHaveAttribute('aria-pressed', 'false');

  // Opening acts sheet prevents idle.
  await page.mouse.move(640, 300);
  await page.getByTestId('studio-concert-bar').getByRole('button', { name: /Act 1\/7/ }).click();
  await expect(page.getByRole('dialog', { name: 'Detroit 7-Act Concert acts' })).toBeVisible();
  await page.waitForTimeout(4500);
  await expect(page.locator('main')).not.toHaveAttribute('data-watch-idle', 'true');
  await page.screenshot({ path: testInfo.outputPath('s164-detroit-sheet-1280.png') });
  await page.getByRole('button', { name: 'Hide acts' }).click();

  // Pausing clears idle and prevents entering idle.
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.waitForTimeout(4500);
  await expect(page.locator('main')).not.toHaveAttribute('data-watch-idle', 'true');
});

test.describe('phone watch view 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('act bar clears Build/Blackout, open sheet leaves them free, first tap wakes only', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await startDetroitWatch(page);

    const buildBox = await page.getByTestId('cinema-build').boundingBox();
    const boBox = await page.getByTestId('cinema-blackout').boundingBox();
    const dockBox = await page.getByTestId('studio-concert-bar').boundingBox();
    expect(buildBox).not.toBeNull();
    expect(boBox).not.toBeNull();
    expect(dockBox).not.toBeNull();

    // Closed act bar must not overlap Build or Blackout, and nothing past right edge.
    expect(dockBox.x).toBeGreaterThanOrEqual(buildBox.x + buildBox.width - 1);
    expect(dockBox.x).toBeGreaterThanOrEqual(boBox.x + boBox.width - 1);
    expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(391);
    await page.screenshot({ path: testInfo.outputPath('s164-detroit-awake-390.png') });

    // Open act sheet leaves Build, Blackout, and .cinema-tools free.
    await page.getByTestId('studio-concert-bar').getByRole('button', { name: /Act 1\/7/ }).tap();
    const sheet = page.getByRole('dialog', { name: 'Detroit 7-Act Concert acts' });
    await expect(sheet).toBeVisible();
    const sheetBox = await sheet.boundingBox();
    const toolsBox = await page.locator('.cinema-tools').boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(toolsBox).not.toBeNull();
    expect(sheetBox.x).toBeGreaterThanOrEqual(buildBox.x + buildBox.width - 1);
    expect(sheetBox.x).toBeGreaterThanOrEqual(boBox.x + boBox.width - 1);
    expect(sheetBox.y).toBeGreaterThanOrEqual(toolsBox.y + toolsBox.height - 1);
    expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(391);
    await page.screenshot({ path: testInfo.outputPath('s164-detroit-sheet-390.png') });
    await page.getByRole('button', { name: 'Hide acts' }).tap();

    // Wait for idle, then tap faded "Show desk" area -> wakes without opening desk; second tap opens it.
    await expect(page.locator('main')).toHaveAttribute('data-watch-idle', 'true', { timeout: 10_000 });
    await page.screenshot({ path: testInfo.outputPath('s164-detroit-idle-390.png') });
    const showDesk = page.getByRole('button', { name: 'Show desk', exact: true });
    const sdBox = await showDesk.boundingBox();
    expect(sdBox).not.toBeNull();
    await page.touchscreen.tap(sdBox.x + sdBox.width / 2, sdBox.y + sdBox.height / 2);
    await expect(page.locator('.stage-transport')).toHaveCount(0);
    await expect(page.locator('main')).not.toHaveAttribute('data-watch-idle', /.+/, { timeout: 3_000 });
    await showDesk.tap();
    await expect(page.locator('.stage-transport')).toBeVisible();
  });
});
