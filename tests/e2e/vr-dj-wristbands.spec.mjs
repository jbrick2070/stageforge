import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

// The DJ and the crowd wristbands are on the headset show page, flat or in the headset, and stay inside the budget.
async function enterXr(page, query) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await installFakeWebXr(page);
  await page.goto(`/xr-show.html?${query}&probe&no-sw`);
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe?.read();
    return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
  }, undefined, { timeout: 60_000 });
  return errors;
}

// Walks the sections of the current act and reports the DJ and the per-eye cost of each.
async function walkSections(page) {
  await page.waitForFunction(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.djPerformer, undefined, { timeout: 30_000 });
  return page.evaluate(async () => {
    const probe = window.stageforgeXrShowProbe;
    const frames = count => new Promise(resolve => {
      const step = () => (count-- > 0 ? requestAnimationFrame(step) : resolve());
      step();
    });
    const rows = [];
    for (let index = 0; index < 20; index++) {
      probe.jumpToSection(index);
      if (probe.read().sectionIndex !== index) break;
      await frames(40);
      probe.resetXrBudgetPeak();
      await frames(30);
      const optics = probe.opticsDiagnostics();
      const peak = probe.xrBudgetPeak();
      rows.push({
        section: probe.read().sectionLabel,
        djMeshes: optics.djPerformer?.meshCount ?? 0,
        djShown: optics.djShown,
        calls: peak.maxEyeCalls,
        triangles: peak.maxEyeTriangles,
        dropped: optics.xrBudgetFallbackStep ?? 0,
      });
    }
    return rows;
  });
}

function expectInsideBudget(rows) {
  expect(rows.length).toBeGreaterThan(4);
  expect(rows.filter(row => row.calls > 165 || row.triangles > 420_000 || row.dropped > 0)).toEqual([]);
}

for (const { name, actIndex } of [{ name: 'Detroit Act 1', actIndex: 0 }, { name: 'Detroit Act 4', actIndex: 3 }]) {
  test(`${name} shows the DJ and lit wristbands inside the headset budget @serial-perf`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors = await enterXr(page, 'concert=detroit');
    if (actIndex > 0) {
      await page.evaluate(index => window.stageforgeXrShowProbe.jumpToAct(index), actIndex);
      await page.waitForFunction(index => {
        const show = window.stageforgeXrShowProbe.read();
        return show.actIndex === index && !show.actLoading && !show.intermissionActive && show.xr?.lastCalls > 0;
      }, actIndex, { timeout: 30_000 });
    }
    const rows = await walkSections(page);
    await testInfo.attach(`${name} rows`, { body: JSON.stringify(rows, null, 1), contentType: 'application/json' });
    expectInsideBudget(rows);
    expect(rows.every(row => row.djMeshes === 6 && row.djShown), 'the DJ figure is up and the old silhouette is hidden').toBe(true);
    // The wristbands fade for up to 2.5 seconds after a change, so look only after that.
    const seen = await page.evaluate(async () => {
      const probe = window.stageforgeXrShowProbe;
      const found = { lit: '', dark: '' };
      for (let index = 0; !(found.lit && found.dark); index++) {
        probe.jumpToSection(index);
        const { sectionIndex, sectionLabel } = probe.read();
        if (sectionIndex !== index) break;
        await new Promise(resolve => setTimeout(resolve, 2_600));
        found[probe.opticsDiagnostics()?.wristbands?.activeCount ? 'lit' : 'dark'] ||= sectionLabel;
      }
      return found;
    });
    expect(seen.lit, 'a section lights the wristbands').not.toBe('');
    expect(seen.dark, 'a quiet section keeps them dark').not.toBe('');
    expect(errors).toEqual([]);
  });
}

test('Signal Tower shows the DJ inside the headset budget @serial-perf', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors = await enterXr(page, 'show=signal-tower');
  const rows = await walkSections(page);
  await testInfo.attach('Signal Tower rows', { body: JSON.stringify(rows, null, 1), contentType: 'application/json' });
  expectInsideBudget(rows);
  expect(rows.every(row => row.djMeshes === 6 && row.djShown)).toBe(true);
  expect(Math.max(...rows.map(row => row.calls))).toBeLessThanOrEqual(141);
  expect(errors).toEqual([]);
});
