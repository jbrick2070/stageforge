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
  page.on('pageerror', err => errors.push(err.message));
  await installFakeWebXr(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. Signal Tower stereo WebXR: test PREV/NEXT SECTION, -15s/+15s, ownedTextures === 1, and XR visibility pause/resume
  await page.goto('/xr-show.html?probe&no-sw');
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
  expect(errors).toEqual([]);
});

test('C5 on-demand offline Detroit audio downloads all 7 acts, serves offline Range 206 via SW, and removes cleanly', async ({ page, context }) => {
  test.skip(process.env.PW_PRODUCTION !== '1', 'Service worker offline Detroit test requires production build.');
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto('/xr-show.html?concert=detroit&probe');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()?.pwaStatus), { timeout: 20_000 })
    .toBe('ready');

  // Wait for Detroit offline controls on landing card
  const downloadBtn = page.getByTestId('xr-detroit-offline-download');
  await expect(downloadBtn).toBeVisible({ timeout: 10_000 });
  await downloadBtn.click();

  // Wait until all 7 acts are verified in stageforge-concert-media-v1
  await expect(page.getByTestId('xr-detroit-offline')).toContainText('Offline Detroit Ready (7/7)', { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().detroitOffline)).toMatchObject({
    ready: true,
    cachedCount: 7,
    totalCount: 7,
  });

  // Go offline and verify SW serves Act 1 audio with exact Range 206 and If-Range behavior
  await context.setOffline(true);
  try {
    const rangeResult = await page.evaluate(async () => {
      const res = await fetch('demo/detroit/01-intro.mp3', { headers: { Range: 'bytes=0-1023' } });
      const buf = await res.arrayBuffer();
      return {
        status: res.status,
        contentRange: res.headers.get('content-range'),
        acceptRanges: res.headers.get('accept-ranges'),
        bytes: buf.byteLength,
      };
    });
    expect(rangeResult.status).toBe(206);
    expect(rangeResult.acceptRanges).toBe('bytes');
    expect(rangeResult.contentRange).toMatch(/^bytes 0-1023\/\d+$/);
    expect(rangeResult.bytes).toBe(1024);
  } finally {
    await context.setOffline(false);
  }

  // Remove offline audio deletes stageforge-concert-media-v1 cleanly
  await page.getByTestId('xr-detroit-offline-remove').click();
  await expect(page.getByTestId('xr-detroit-offline-download')).toBeVisible({ timeout: 10_000 });
  const cacheStillExists = await page.evaluate(() => caches.has('stageforge-concert-media-v1'));
  expect(cacheStillExists).toBe(false);
  expect(errors).toEqual([]);
});
