import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

const medianOfFour = values => {
  const [, lower, upper] = [...values].sort((a, b) => a - b);
  return (lower + upper) / 2;
};

test('Signal Tower and Arena have comparable CPU frame costs on the phone tier', async ({ context }, testInfo) => {
  test.setTimeout(600_000);
  const pairs = [];
  for (let pairIndex = 0; pairIndex < 4; pairIndex++) {
    const order = pairIndex % 2 === 0 ? ['Signal Tower', 'Arena'] : ['Arena', 'Signal Tower'];
    const reports = {};
    for (const stage of order) {
      const page = await context.newPage();
      try {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.goto('/?probe', { waitUntil: 'commit' });
        const showDesk = page.getByRole('button', { name: 'Show desk', exact: true });
        if (stage === 'Arena') {
          await openLegacyArena(page);
          await page.getByRole('button', { name: 'Cinema mode', exact: true }).click();
        }
        await expect(showDesk).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe(
          stage === 'Arena' ? 'Arena World Tour Rig' : 'Signal Tower Broadcast Rig',
        );
        await expect.poll(() => page.locator('.stage-viewport canvas').evaluate(canvas => ({
          width: canvas.clientWidth, height: canvas.clientHeight,
        }))).toEqual({ width: 390, height: 844 });
        await page.getByRole('button', { name: 'Play demo', exact: true }).click();
        const renderedTime = () => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime());
        await expect.poll(renderedTime, { timeout: 30_000 }).toBeGreaterThan(0.1);
        for (const seconds of [40, 60]) {
          await page.evaluate(time => window.stageforgeProbe.seekTrack(time), seconds);
          await expect.poll(async () => {
            const time = await renderedTime();
            return time !== null && time >= seconds - 0.1 && time < seconds + 3;
          }, { timeout: 30_000, message: `${stage} pair ${pairIndex + 1}: render after seek to ${seconds}s` }).toBe(true);
        }
        expect(await page.evaluate(() => window.stageforgeProbe.renderStats().tier)).toBe('low');
        expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
        await page.waitForTimeout(2000);
        const { report, preflightRuns } = await page.evaluate(async () => {
          const probe = window.stageforgeProbe;
          const before = probe.preflightEvaluationCount();
          const report = await probe.measureFrames({ warmupFrames: 20, sampleFrames: 180, gpu: false });
          return { report, preflightRuns: probe.preflightEvaluationCount() - before };
        });
        expect(report.recordedFrames).toBe(180);
        expect(preflightRuns).toBe(0);
        expect(await page.evaluate(() => window.stageforgeProbe.preflightReport())).toMatchObject({
          canArm: false,
        });
        reports[stage] = report;
      } finally {
        await page.close();
      }
    }
    const tower = reports['Signal Tower'].cpuTotalMs;
    const arena = reports.Arena.cpuTotalMs;
    const ratios = { mean: tower.mean / arena.mean, p95: tower.p95 / arena.p95 };
    pairs.push({ order, ratios, reports });
    console.log(JSON.stringify({ pair: pairIndex + 1, order, tower, arena, ratios }));
  }

  // Means reduce the effect of 0.1 ms timer steps, and ABBA pairs reduce drift between loads.
  // This Mac's software GL inflates Signal Tower's draw-call cost. A rise above 1.25 is a real regression.
  const summary = {
    meanRatio: medianOfFour(pairs.map(pair => pair.ratios.mean)),
    p95Ratio: medianOfFour(pairs.map(pair => pair.ratios.p95)),
  };
  console.log(JSON.stringify(summary));
  await testInfo.attach('Phone frame costs', {
    body: JSON.stringify({ summary, pairs }, null, 2), contentType: 'application/json',
  });
  expect(summary.meanRatio).toBeLessThanOrEqual(1.25);
  expect(summary.p95Ratio).toBeLessThanOrEqual(1.25);
});
