import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

async function tapXr(page, control) {
  const beforeFrames = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.frames);
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().xr.frames), { timeout: 10_000 })
    .toBeGreaterThan(beforeFrames);
  await page.evaluate((id) => window.stageforgeXrShowProbe.transientPointer(id), control);
}

test('C5 headset visibility pause/resume, zero-draw HUD controls (ownedTextures=1), and Detroit Act 1-7 headset controls', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  const humanRequests = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/models/humans/')) humanRequests.push(request.url());
  });
  await installFakeWebXr(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. Signal Tower stereo WebXR: test PREV/NEXT SECTION, -15s/+15s, ownedTextures === 1, and XR visibility pause/resume
  await page.goto('/xr-show.html?probe&no-sw&show=signal-tower');
  const enterXr = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await expect(enterXr).toBeEnabled({ timeout: 15_000 });
  await enterXr.click();

  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 15_000 }).toMatchObject({
    mode: 'xr',
    phase: 'running',
    orientationFadeComplete: true,
    audioState: 'playing',
    xr: { audience: { ownedTextures: 1, inputEnabled: true } },
  });

  // NEXT SECTION -> section 1, then PREV SECTION -> back to section 0 (all on single HUD texture)
  await tapXr(page, 'next-section');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().sectionIndex)).toBe(1);
  await tapXr(page, 'prev-section');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().sectionIndex)).toBe(0);

  // +15s and -15s zero-draw seek buttons
  const beforeSeek = await page.evaluate(() => window.stageforgeXrShowProbe.read().timeSeconds);
  await tapXr(page, 'seek:+15');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().timeSeconds)).toBeGreaterThan(beforeSeek + 10);
  const afterPlus = await page.evaluate(() => window.stageforgeXrShowProbe.read().timeSeconds);
  await tapXr(page, 'seek:-15');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().timeSeconds)).toBeLessThan(afterPlus - 8);

  // Headset blur ('visible-blurred') pauses audio; restoring 'visible' auto-resumes
  await page.evaluate(() => window.__fakeWebXr.state.activeSession.setVisibility('visible-blurred'));
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read())).toMatchObject({
    audioState: 'paused',
    visibilityBlocked: true,
  });
  await page.evaluate(() => window.__fakeWebXr.state.activeSession.setVisibility('visible'));
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read())).toMatchObject({
    audioState: 'playing',
    visibilityBlocked: false,
  });
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toHaveLength(1);

  // User pause suppresses auto-resume across hidden -> visible cycle
  await tapXr(page, 'play-pause');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().audioState)).toBe('paused');
  await page.evaluate(() => window.__fakeWebXr.state.activeSession.setVisibility('hidden'));
  await page.evaluate(() => window.__fakeWebXr.state.activeSession.setVisibility('visible'));
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().audioState)).toBe('paused');

  // 2. Detroit 7-Act stereo WebXR: verify Act 1-7 controls on same single HUD texture (ownedTextures === 1)
  await page.goto('/xr-show.html?concert=detroit&probe&no-sw');
  await expect(page.getByRole('button', { name: 'Enter XR Show', exact: true })).toBeEnabled({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 15_000 }).toMatchObject({
    mode: 'xr',
    phase: 'running',
    actIndex: 0,
    orientationFadeComplete: true,
    xr: { audience: { ownedTextures: 1, inputEnabled: true } },
  });

  await tapXr(page, 'act:2');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read()), { timeout: 20_000 }).toMatchObject({
    actIndex: 1,
    intermissionActive: false,
    xr: { audience: { ownedTextures: 1 } },
  });
  const budget = await page.evaluate(() => window.stageforgeXrShowProbe.xrBudgetPeak());
  expect(budget.views).toBe(2);
  expect(budget.maxEyeCalls).toBeGreaterThan(0);
  expect(budget.maxEyeCalls).toBeLessThanOrEqual(165);
  expect(budget.maxEyeTriangles).toBeGreaterThan(0);
  expect(budget.maxEyeTriangles).toBeLessThanOrEqual(420_000);
  expect(humanRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('C5 360° Detroit landing only offers offline audio as an explicit download', async ({ page }) => {
  test.skip(process.env.PW_PRODUCTION !== '1', 'Service worker 360° Detroit landing test requires production build.');
  test.setTimeout(60_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto('/xr-show.html?concert=detroit&probe');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()?.pwaStatus), { timeout: 20_000 })
    .toBe('ready');

  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Save Detroit audio offline' })).toBeVisible();
  await expect(page.getByText('Detroit Offline Ready', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => caches.has('stageforge-concert-media-v1:' + encodeURIComponent(new URL('./', location.href).pathname)))).toBe(false);
  expect(errors).toEqual([]);
});
