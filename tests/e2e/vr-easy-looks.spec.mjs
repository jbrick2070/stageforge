import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const EMPTY_ARENA =
  'eyJ2IjoyLCJyb29tIjoiYXJlbmEiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjExLCJ3aWR0aE0iOjIwLCJyb3dzIjpbImJiYmJiYmJiYiIsInd3d3d3d3d3dyJdLCJmbG9vciI6Imtra2tra2trayIsImNyb3dkIjoxLCJtb29kIjo0LCJoYXplIjowLjYsIm5hbWUiOiJFYXN5IExvb2tzIFZSIn0';

const EXPECTED_LOOKS = [
  'Auto Show',
  'Stage Look',
  'Liquid Sky',
  'Jade Tunnel',
  'Ember Sweep',
  'Warm Tungsten',
  'Violet Waves',
  'Crimson Matrix',
  'Tidal Drift',
  'Afterglow',
  'Sky Burst',
  'Twin Cones',
];

async function waitFrames(page, count = 2) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let left = n;
        const tick = () => {
          if (--left <= 0) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    count,
  );
}

test('Sprint 185: shared Easy stage cycles all 12 VR looks forward/back and stays inside Quest 3S per-eye budget', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    await installFakeWebXr(page);
    await page.addInitScript(() => {
      for (const [key, value] of [
        ['deviceMemory', 4],
        ['hardwareConcurrency', 6],
      ]) {
        Object.defineProperty(navigator, key, { configurable: true, get: () => value });
      }
    });
    await page.goto(`/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    const cinemaBtn = page.getByRole('button', { name: '360° Cinema Mode', exact: true });
    await expect(cinemaBtn).toBeEnabled({ timeout: 60_000 });
    await cinemaBtn.click();
    await page.waitForFunction(
      () => {
        const show = window.stageforgeXrShowProbe?.read();
        return show?.mode === 'cinema' && show.orientationFadeComplete;
      },
      undefined,
      { timeout: 30_000 },
    );

    const initial = await page.evaluate(() => window.stageforgeXrShowProbe.read());
    expect(initial.lookCount).toBe(12);
    expect(initial.lookLabel).toBe('Auto Show');

    // Forward through all 12 looks and wrap back to Auto Show
    for (let i = 1; i <= 12; i++) {
      await page.keyboard.press(']');
      await expect
        .poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().lookLabel))
        .toBe(EXPECTED_LOOKS[i % 12]);
    }
    // Wrap backward to Twin Cones
    await page.keyboard.press('[');
    await expect
      .poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().lookLabel))
      .toBe('Twin Cones');

    // Enter VR and verify per-eye budget across all 10 Easy presets (including during fades)
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => window.stageforgeXrShowProbe?.read()?.mode === 'landing',
      undefined,
      { timeout: 15_000 },
    );
    const enterBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
    await expect(enterBtn).toBeEnabled({ timeout: 30_000 });
    await enterBtn.click();
    await page.waitForFunction(
      () => {
        const show = window.stageforgeXrShowProbe?.read();
        return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
      },
      undefined,
      { timeout: 60_000 },
    );

    let peakCalls = 0;
    let peakTris = 0;
    for (let i = 0; i < 12; i++) {
      await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('next-look', 'transient-pointer'));
      await waitFrames(page, 1);
      const midDiag = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.budgetPeak);
      peakCalls = Math.max(peakCalls, midDiag.maxEyeCalls);
      peakTris = Math.max(peakTris, midDiag.maxEyeTriangles);
      await waitFrames(page, 4);
      const settledDiag = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.budgetPeak);
      peakCalls = Math.max(peakCalls, settledDiag.maxEyeCalls);
      peakTris = Math.max(peakTris, settledDiag.maxEyeTriangles);
    }
    expect(peakCalls).toBeGreaterThan(0);
    expect(peakCalls).toBeLessThanOrEqual(165);
    expect(peakTris).toBeGreaterThan(0);
    expect(peakTris).toBeLessThanOrEqual(420_000);
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
  }
});
