import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

test.use({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0.0.0 Chrome/144.0.0.0 VR Safari/537.36',
  hasTouch: true,
  isMobile: true,
});

test('crowd seat stays inside the headset budget across every section of Acts 2, 4, 5 and 6', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await installFakeWebXr(page);
  await page.addInitScript(() => {
    for (const [key, value] of [['deviceMemory', 4], ['hardwareConcurrency', 6]]) {
      Object.defineProperty(navigator, key, { configurable: true, get: () => value });
    }
  });
  await page.goto('/xr-show.html?concert=detroit&act=2&probe&no-sw');
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe?.read();
    return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
  }, undefined, { timeout: 60_000 });

  for (const actIndex of [1, 3, 4, 5]) {
    if (actIndex !== 1) {
      await page.evaluate(index => window.stageforgeXrShowProbe.jumpToAct(index), actIndex);
      await page.waitForFunction(index => {
        const show = window.stageforgeXrShowProbe.read();
        return show.actIndex === index && !show.actLoading && !show.intermissionActive && show.xr?.lastCalls > 0;
      }, actIndex, { timeout: 30_000 });
    }
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().xr.audience?.inputEnabled, undefined, { timeout: 15_000 });
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('seat:crowd', 'transient-pointer'));
    await page.waitForFunction(() => {
      const show = window.stageforgeXrShowProbe.read();
      return show.viewpoint === 'crowd' && show.xr.audience?.blink === null;
    }, undefined, { timeout: 10_000 });

    for (let section = 0; ; section++) {
      const row = await page.evaluate(async index => {
        const probe = window.stageforgeXrShowProbe;
        probe.jumpToSection(index);
        if (probe.read().sectionIndex !== index) return null;
        const frames = count => new Promise(resolve => {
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
          dropped: show.xr.droppedOptics ?? [],
        };
      }, section);
      if (!row) break;
      expect(row.maxEyeCalls, `Act ${row.act} ${row.section} calls`).toBeLessThanOrEqual(165);
      expect(row.maxEyeTriangles, `Act ${row.act} ${row.section} tris`).toBeLessThanOrEqual(420_000);
      expect(row.dropped, `Act ${row.act} ${row.section} dropped`).toEqual([]);
    }
  }
  expect(errors).toEqual([]);
});
