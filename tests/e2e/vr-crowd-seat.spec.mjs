import { sampleFixedXrView, withPausedXr } from '../support/fixed-xr-view.mjs';
import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

test.use({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0.0.0 Chrome/144.0.0.0 VR Safari/537.36',
  hasTouch: true,
  isMobile: true,
});

const enterXr = async (page, url) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe?.read();
    return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
  }, undefined, { timeout: 60_000 });
};

const selectSeat = async (page, seatId) => {
  await page.waitForFunction(() => window.stageforgeXrShowProbe.read().xr.audience?.inputEnabled, undefined, { timeout: 15_000 });
  await page.evaluate((id) => window.stageforgeXrShowProbe.transientPointer(`seat:${id}`, 'transient-pointer'), seatId);
  await page.waitForFunction((id) => {
    const show = window.stageforgeXrShowProbe.read();
    return show.viewpoint === id && show.xr.audience?.blink === null;
  }, seatId, { timeout: 10_000 });
};

const checkAllSections = async (page) => {
  for (let section = 0; ; section++) {
    const row = await page.evaluate(async (index) => {
      const probe = window.stageforgeXrShowProbe;
      probe.jumpToSection(index);
      if (probe.read().sectionIndex !== index) return null;
      const frames = (count) => new Promise((resolve) => {
        const step = () => (count-- > 0 ? requestAnimationFrame(step) : resolve());
        step();
      });
      await frames(6);
      probe.resetXrBudgetPeak();
      await frames(24);
      const show = probe.read();
      return {
        act: show.actNumber,
        section: show.sectionLabel,
        maxEyeCalls: show.xr.budgetPeak.maxEyeCalls,
        maxEyeTriangles: show.xr.budgetPeak.maxEyeTriangles,
        fallbackStep: probe.opticsDiagnostics()?.xrBudgetFallbackStep ?? 0,
      };
    }, section);
    if (!row) break;
    expect(row.maxEyeCalls, `Act ${row.act} ${row.section} calls`).toBeLessThanOrEqual(165);
    expect(row.maxEyeTriangles, `Act ${row.act} ${row.section} tris`).toBeLessThanOrEqual(420_000);
    expect(row.fallbackStep, `Act ${row.act} ${row.section} xrBudgetFallbackStep`).toBe(0);
  }
};

test('crowd seat stays inside the headset budget across every section of Acts 2, 4, 5 and 6', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await installFakeWebXr(page);
  await page.addInitScript(() => {
    for (const [key, value] of [['deviceMemory', 4], ['hardwareConcurrency', 6]]) {
      Object.defineProperty(navigator, key, { configurable: true, get: () => value });
    }
  });
  await enterXr(page, '/xr-show.html?concert=detroit&act=2&probe&no-sw');

  for (const actIndex of [1, 3, 4, 5]) {
    if (actIndex !== 1) {
      await page.evaluate((index) => window.stageforgeXrShowProbe.jumpToAct(index), actIndex);
      await page.waitForFunction((index) => {
        const show = window.stageforgeXrShowProbe.read();
        return show.actIndex === index && !show.actLoading && !show.intermissionActive && show.xr?.lastCalls > 0;
      }, actIndex, { timeout: 30_000 });
    }
    await selectSeat(page, 'crowd');
    await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.crowdNeighbourCount()), { timeout: 30_000 }).toBe(12);
    await checkAllSections(page);
  }
  expect(errors).toEqual([]);
});

test('Act 5 crowd seat shows 12 dressed neighbours, balcony hides them, and next act keeps 12', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await installFakeWebXr(page);
  await page.addInitScript(() => {
    for (const [key, value] of [['deviceMemory', 4], ['hardwareConcurrency', 6]]) {
      Object.defineProperty(navigator, key, { configurable: true, get: () => value });
    }
  });
  await enterXr(page, '/xr-show.html?concert=detroit&act=5&probe&no-sw');

  // Compare the same cue across the seat change. Run the full live sweep
  // afterwards so CO2 and prism effects from later sections cannot carry over.
  await selectSeat(page, 'balcony');
  await page.evaluate(() => window.stageforgeXrShowProbe.jumpToSection(2));
  await page.waitForFunction(() => window.stageforgeXrShowProbe.read().sectionIndex === 2);
  const neighbours = () => page.evaluate(() => window.stageforgeXrShowProbe.crowdNeighbourCount());
  await withPausedXr(page, async () => {
    // The audio clock stops immediately, but the optical effects fade on
    // frame time. Let the transition finish before measuring the first seat.
    const before = await sampleFixedXrView(page, 12, 2500);
    expect(before.first.view).toMatchObject({ act: 5, seat: 'balcony', section: 2 });
    expect(await neighbours()).toBe(0);
    await selectSeat(page, 'crowd');
    await expect.poll(neighbours, { timeout: 30_000 }).toBe(12);
    await selectSeat(page, 'balcony');
    await expect.poll(neighbours, { timeout: 10_000 }).toBe(0);
    const after = await sampleFixedXrView(page, 12);
    expect(after.first.view).toEqual(before.first.view);
    expect(after.last.batches).toBe(before.last.batches);
    expect(after.last.released).toBe(before.last.released);
    console.log('Balcony calls before and after crowd', before.peak.maxEyeCalls, after.peak.maxEyeCalls);
    expect(after.peak.maxEyeCalls).toBeLessThanOrEqual(before.peak.maxEyeCalls + 1);
  });

  await selectSeat(page, 'crowd');
  await expect.poll(neighbours, { timeout: 10_000 }).toBe(12);
  await checkAllSections(page);
  await selectSeat(page, 'balcony');
  await expect.poll(neighbours, { timeout: 10_000 }).toBe(0);
  await selectSeat(page, 'crowd');
  await expect.poll(neighbours, { timeout: 10_000 }).toBe(12);
  await page.evaluate(() => window.stageforgeXrShowProbe.jumpToAct(5));
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe.read();
    return show.actIndex === 5 && !show.actLoading && !show.intermissionActive && show.xr?.lastCalls > 0;
  }, undefined, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.crowdNeighbourCount()), { timeout: 15_000 }).toBe(12);
  expect(errors).toEqual([]);
});

test('crowd seat still works cleanly with no error when human models are blocked', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/models/humans/**', (route) => route.abort());
  await installFakeWebXr(page);
  await page.addInitScript(() => {
    for (const [key, value] of [['deviceMemory', 4], ['hardwareConcurrency', 6]]) {
      Object.defineProperty(navigator, key, { configurable: true, get: () => value });
    }
  });
  await enterXr(page, '/xr-show.html?concert=detroit&act=5&probe&no-sw');
  await selectSeat(page, 'crowd');
  await page.waitForTimeout(2000);
  expect(await page.evaluate(() => window.stageforgeXrShowProbe.crowdNeighbourCount())).toBe(0);
  expect(await page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.crowd?.spectatorCount ?? 0)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
