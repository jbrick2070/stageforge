import { expect, test } from '@playwright/test';

async function makeMyVersionForAct(page, actIndex, shotName) {
  await page.evaluate((idx) => window.stageforgeProbe.startConcertAct(idx), actIndex);
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible({ timeout: 25_000 });
  const trigger = page.getByTestId('studio-concert-bar').getByRole('button', { name: new RegExp(`Act ${actIndex + 1}/7`) });
  await trigger.click();
  await page.getByTestId('concert-make-my-version').click();
  await expect(page.getByTestId('studio-concert-bar')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('easy-build-panel')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: test.info().outputPath(shotName) });
}

test('Make my version leaves Detroit Act 3 into Easy Build with its style and title', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.startConcertAct)), { timeout: 25_000 }).toBe(true);

  await makeMyVersionForAct(page, 2, 'sprint130-act3-1280.png');
  expect(await page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Easy Build stage');
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe('Love for Sale (Jeffrey Mix)');

  await page.getByTestId('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).not.toBe('Easy Build stage');
});

test('Make my version leaves Detroit Act 5 into Easy Build', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.startConcertAct)), { timeout: 25_000 }).toBe(true);

  await makeMyVersionForAct(page, 4, 'sprint130-act5-1280.png');
  expect(await page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Easy Build stage');
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe('Movement');
});
