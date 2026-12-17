import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

// The page must treat this browser as a headset, although it looks like a small phone in every other way.
test.use({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0.0.0 Chrome/144.0.0.0 VR Safari/537.36',
  hasTouch: true,
  isMobile: true,
});

// The balcony sees the whole rig and the whole crowd, so it costs the most of the four seats.
for (const { name, query, acts } of [
  { name: 'Detroit', query: 'concert=detroit', acts: 7 },
  { name: 'Signal Tower', query: 'show=signal-tower', acts: 1 },
]) {
  test(`every section of ${name} keeps every look on inside the headset budget @serial-perf`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await installFakeWebXr(page);
    await page.addInitScript(() => {
      for (const [key, value] of [['deviceMemory', 4], ['hardwareConcurrency', 6]]) {
        Object.defineProperty(navigator, key, { configurable: true, get: () => value });
      }
    });
    await page.goto(`/xr-show.html?${query}&probe&no-sw`);
    await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
    await page.waitForFunction(() => {
      const show = window.stageforgeXrShowProbe?.read();
      return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
    }, undefined, { timeout: 60_000 });
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.renderTier)).toBe('high');

    const rows = [];
    for (let act = 0; act < acts; act++) {
      if (act > 0) {
        await page.evaluate(index => window.stageforgeXrShowProbe.jumpToAct(index), act);
        await page.waitForFunction(index => {
          const show = window.stageforgeXrShowProbe.read();
          return show.actIndex === index && !show.actLoading && !show.intermissionActive && show.xr?.lastCalls > 0;
        }, act, { timeout: 30_000 });
      }
      await page.waitForFunction(() => window.stageforgeXrShowProbe.read().xr.audience?.inputEnabled, undefined, { timeout: 15_000 });
      await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('seat:balcony', 'transient-pointer'));
      await page.waitForFunction(() => {
        const show = window.stageforgeXrShowProbe.read();
        return show.viewpoint === 'balcony' && show.xr.audience?.blink === null;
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
          const peak = probe.xrBudgetPeak();
          return {
            section: probe.read().sectionLabel,
            calls: peak.maxEyeCalls,
            triangles: peak.maxEyeTriangles,
            dropped: probe.opticsDiagnostics()?.xrBudgetFallbackStep ?? 0,
          };
        }, section);
        if (!row) break;
        rows.push({ act: act + 1, ...row });
      }
    }
    await testInfo.attach(`${name} headset cost by section`, { body: JSON.stringify(rows, null, 1), contentType: 'application/json' });
    expect(rows.length).toBeGreaterThan(acts * 5);
    expect(rows.filter(row => row.calls > 165 || row.triangles > 420_000 || row.dropped > 0)).toEqual([]);
    expect(errors).toEqual([]);
  });
}
