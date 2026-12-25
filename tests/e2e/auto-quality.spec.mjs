import { expect, test } from '@playwright/test';

// A software renderer counts as a weak GPU, so Auto never steps up there.
test.skip(process.env.PW_HARDWARE !== '1', 'Auto step-up needs a hardware GPU.');
test.describe.configure({ mode: 'serial' });

const effective = (page) => page.evaluate(() => window.stageforgeProbe?.graphicsProbe().quality.effectivePreset);
const savedQuality = (page) => page.evaluate(() => window.localStorage.getItem('stageforge.quality.v1'));

test('Auto steps up to Cinematic with ?autoq after the show starts, without saving @serial-perf', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw&autoq');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.startConcertAct === 'function', undefined, { timeout: 30_000 });
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await expect.poll(() => effective(page), { timeout: 40_000, intervals: [500] }).toBe('cinematic');
  expect(await page.evaluate(() => window.stageforgeProbe.graphicsProbe().quality.preset)).toBe('auto');
  expect(await savedQuality(page)).toBeNull();
});

test('nothing is measured while the start panel is open, then Auto steps up after the show starts @serial-perf', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?no-sw');
  const startPanel = page.getByTestId('start-panel');
  await expect(startPanel).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(6_000);
  expect(errors.filter((e) => /measure|standby|frame measurement/i.test(e))).toEqual([]);
  await startPanel.getByTestId('start-main-door').click();
  await expect(startPanel).toBeHidden({ timeout: 15_000 });
  await page.mouse.move(640, 300);
  await page.getByRole('button', { name: 'Show desk', exact: true }).click();
  await page.getByTestId('display-settings-toggle').click();
  await expect(page.getByTestId('quality-effective-readout')).toContainText('Auto → Cinematic', { timeout: 40_000 });
  expect(await savedQuality(page)).toBeNull();
});

test('without ?autoq an automated page stays Balanced @serial-perf', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/?probe&no-sw');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.startConcertAct === 'function', undefined, { timeout: 30_000 });
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await page.waitForTimeout(25_000);
  expect(await effective(page)).toBe('balanced');
});

test('with 6x CPU throttling the page is Balanced after 30 s @serial-perf', async ({ page }) => {
  test.setTimeout(300_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await page.goto('/?probe&no-sw&autoq');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.startConcertAct === 'function', undefined, { timeout: 150_000 });
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await page.waitForTimeout(30_000);
  expect(await effective(page)).toBe('balanced');
});
