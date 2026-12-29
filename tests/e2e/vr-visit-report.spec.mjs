import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const enterButton = page => page.getByRole('button', { name: 'Enter XR Show', exact: true });

async function visitAndLeave(page, search, during) {
  await installFakeWebXr(page);
  await page.addInitScript(() => {
    window.__copied = [];
    window.__askedHz = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copied.push(text); } } });
    const request = navigator.xr.requestSession.bind(navigator.xr);
    navigator.xr.requestSession = async (...args) => Object.assign(await request(...args), {
      supportedFrameRates: new Float32Array([72, 90]),
      updateTargetFrameRate: async hz => { window.__askedHz.push(hz); },
    });
  });
  await page.goto(`/xr-show.html?show=signal-tower&probe&no-sw${search}`);
  await expect(enterButton(page)).toBeEnabled({ timeout: 60_000 });
  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  await enterButton(page).click();
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe?.read();
    return show?.mode === 'xr' && show.xr?.pacing?.frames > 60 && show.xr.audience?.inputEnabled;
  }, undefined, { timeout: 60_000 });
  await page.waitForTimeout(600);
  await during?.();
  const visit = await page.evaluate(() => ({
    scaleFactor: window.__fakeWebXr.state.scaleFactor, tier: window.stageforgeXrShowProbe.read().xr.renderTier,
  }));
  await page.evaluate(() => window.__fakeWebXr.systemExit());
  await expect(page.getByTestId('xr-visit-report')).toBeVisible({ timeout: 20_000 });
  return { ...visit, keys };
}

test('the report shows after a visit, copies its text, and sends and saves nothing', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const { keys } = await visitAndLeave(page, '');
  const block = page.getByTestId('xr-visit-report');
  await expect(block).toContainText(/How long: \d+ s/);
  await expect(block).toContainText(/How smooth: (Smooth|Mostly smooth|Choppy), \d+% of frames on time/);
  await expect(block).toContainText(/How sharp: \d+% of full size/);

  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await block.getByRole('button', { name: 'Copy report' }).click();
  await expect(block.getByRole('status')).toHaveText('Copied.');
  const [text] = await page.evaluate(() => window.__copied);
  await block.locator('summary').click();
  expect(await page.getByTestId('xr-visit-text').textContent()).toBe(text);
  const reportKeys = text.split('\n').map(line => line.split(':')[0]);
  expect(reportKeys.slice(0, 12)).toEqual([
    'StageForge headset report', 'Build', 'Headset', 'Visit', 'Speed', "Page's own work", 'Sharpness', 'Edge softening',
    'Drawing, most per eye', 'Looks held back to keep up', 'Hardest moment', 'Sound',
  ]);
  expect(reportKeys.at(-1)).toBe('Link settings');
  expect(text).toMatch(/\nBuild: (?:[0-9a-f]{4,40}(?:-dirty)?|dev)\n/i);
  expect(text).not.toMatch(/Mozilla|Windows|undefined|NaN/);
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(keys);
  expect(errors).toEqual([]);
});

test('the report covers the whole visit, not only its first seconds', async ({ page }) => {
  test.setTimeout(120_000);
  await visitAndLeave(page, '', async () => {
    await page.waitForTimeout(3_000);
    // One long stop in the middle of a quiet visit, with no button pressed before or after it.
    await page.evaluate(() => { const until = performance.now() + 450; while (performance.now() < until); });
    await page.waitForTimeout(1_000);
  });
  const text = await page.getByTestId('xr-visit-text').textContent();
  expect(text).toMatch(/\nVisit: \d+ s, Signal Tower\n/);
  expect(Number(/longest wait (\d+) ms/.exec(text)[1])).toBeGreaterThanOrEqual(400);
});

test('settings in the address reach the headset for that visit only', async ({ page }) => {
  test.setTimeout(120_000);
  const visit = await visitAndLeave(page, '&vrscale=0.7&vrhz=90&vrlook=light');
  expect(visit).toMatchObject({ scaleFactor: 0.7, tier: 'low' });
  expect(await page.evaluate(() => window.__askedHz)).toEqual([90]);
  expect(await page.getByTestId('xr-visit-text').textContent()).toContain('Link settings: vrscale 0.7, vrhz 90, vrlook light');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/vrscale|vrhz|vrlook/);
  await page.goto('/xr-show.html?show=signal-tower&probe&no-sw');
  await expect(enterButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByTestId('xr-visit-report')).toHaveCount(0);
});

test('Sprint 191: failed re-entry preserves last completed report, and a subsequent populated visit replaces it cleanly', async ({ page }) => {
  test.setTimeout(120_000);
  await visitAndLeave(page, '');
  const report = page.getByTestId('xr-visit-report');
  await expect(report).toBeVisible();
  await report.locator('summary').click();
  const firstText = await page.getByTestId('xr-visit-text').textContent();
  expect(firstText).toContain('Seats:');

  // Deny next VR request -> previous completed report MUST remain visible and copyable
  await page.evaluate(() => window.__fakeWebXr.denyNext());
  await enterButton(page).click();
  await expect(enterButton(page)).toBeEnabled({ timeout: 15_000 });
  await expect(report).toBeVisible();
  await report.getByRole('button', { name: 'Copy report' }).click();
  await expect(report.getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(firstText);

  // Entering and completing a new longer populated visit replaces the earlier report without merging
  await enterButton(page).click();
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe?.read();
    return show?.mode === 'xr' && show.xr?.pacing?.frames > 30 && show.xr.audience?.inputEnabled;
  }, undefined, { timeout: 60_000 });
  await page.waitForTimeout(3_000);
  await page.evaluate(() => window.__fakeWebXr.systemExit());
  await expect(enterButton(page)).toBeEnabled({ timeout: 20_000 });
  await expect(report).toBeVisible();
  const secondText = await page.getByTestId('xr-visit-text').textContent();
  expect(secondText).not.toBe(firstText);
  const firstSec = Number(/\nVisit: (\d+) s/.exec(firstText)?.[1] ?? NaN);
  const secondSec = Number(/\nVisit: (\d+) s/.exec(secondText)?.[1] ?? NaN);
  expect(firstSec).toBeGreaterThan(0);
  expect(secondSec).toBeGreaterThan(0);
  // On SwiftShader the cold first visit can take longer than the warm second visit; distinct values prove replacement without merging.
  expect(secondSec).not.toBe(firstSec);
  expect(secondText).toContain('Build:');
  expect(secondText).toContain('Seats:');
});
