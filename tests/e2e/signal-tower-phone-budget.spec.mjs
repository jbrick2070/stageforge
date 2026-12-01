import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[1] + sorted[2]) / 2;
};

const counterLimits = { calls: 170, triangles: 400_000, visibleMeshes: 185, programs: 27, autoUpdating: 620 };

test('Signal Tower stays within phone render budgets alongside Arena', async ({ context }, testInfo) => {
  test.setTimeout(720_000);
  // Use means for the 0.1 ms timer steps and ABBA pairs to reduce drift between loads.
  const pairs = [];
  let renderer;
  const sampleFrames = 180;
  const pairOrders = [['Signal Tower', 'Arena'], ['Arena', 'Signal Tower']];
  for (let pair = 0; pair < 4; pair++) {
    const order = pairOrders[pair % pairOrders.length];
    const reports = {};
    for (const stage of order) {
      const page = await context.newPage();
      try {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.goto('/?probe', { waitUntil: 'commit' });
        const showDesk = page.getByTitle('Show desk (H)', { exact: true });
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
        renderer ??= await page.locator('.stage-viewport canvas').evaluate(canvas => {
          const gl = canvas.getContext('webgl2');
          const info = gl?.getExtension('WEBGL_debug_renderer_info');
          return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) ?? 'Unavailable';
        });
        await page.getByRole('button', { name: 'Play demo', exact: true }).click();
        const renderedTime = () => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime());
        await expect.poll(renderedTime, { timeout: 30_000 }).toBeGreaterThan(0.1);
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        const resume = page.getByRole('button', { name: 'Play track', exact: true });
        await expect(resume).toBeVisible();
        const counters = [];
        for (const seconds of [40, 60]) {
          // Hold the audio clock so a slow render cannot miss the seek point.
          await page.evaluate(time => window.stageforgeProbe.seekTrack(time), seconds);
          await expect.poll(async () => {
            const time = await renderedTime();
            return time !== null && Math.abs(time - seconds) < 0.1;
          }, { timeout: 30_000, message: `${stage} pair ${pair + 1}: render after seek to ${seconds}s` }).toBe(true);
          const stats = await page.evaluate(async () => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return window.stageforgeProbe.graphicsProbe().stats;
          });
          counters.push({ seconds, ...Object.fromEntries(Object.keys(counterLimits).map(key => [key, stats[key]])) });
        }
        console.log(JSON.stringify({ renderer, pair: pair + 1, stage, counters }));
        expect(await page.evaluate(() => window.stageforgeProbe.renderStats().tier)).toBe('low');
        expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
        await resume.click();
        await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
        const { report, preflightRuns } = await page.evaluate(async sampleFrames => {
          const probe = window.stageforgeProbe;
          const before = probe.preflightEvaluationCount();
          const report = await probe.measureFrames({ warmupFrames: 20, sampleFrames, gpu: false });
          return { report, preflightRuns: probe.preflightEvaluationCount() - before };
        }, sampleFrames);
        expect(report.recordedFrames).toBe(sampleFrames);
        expect(preflightRuns).toBe(0);
        expect(await page.evaluate(() => window.stageforgeProbe.preflightReport())).toMatchObject({
          canArm: false,
        });
        reports[stage] = { report, counters };
      } finally {
        await page.close();
      }
    }
    const tower = reports['Signal Tower'].report.cpuTotalMs;
    const arena = reports.Arena.report.cpuTotalMs;
    const ratios = { mean: tower.mean / arena.mean, p95: tower.p95 / arena.p95 };
    console.log(JSON.stringify({ renderer, pair: pair + 1, order, ratios }));
    pairs.push({ pair: pair + 1, order, reports, ratios });
  }

  // Gate on counters because software-rendered timing swings from 1.07 to 1.77 for the same code.
  // Keep timing as a gross guard.
  const softwareRenderer = /swiftshader|llvmpipe|softpipe|software|swrast|lavapipe|warp|basic render/i.test(renderer);
  const meanRatioLimit = softwareRenderer ? 2.0 : 1.25;
  const summary = {
    renderer,
    meanRatioLimit,
    medianMeanRatio: median(pairs.map(({ ratios }) => ratios.mean)),
    medianP95Ratio: median(pairs.map(({ ratios }) => ratios.p95)),
  };
  console.log(JSON.stringify(summary));
  await testInfo.attach('Phone frame costs', {
    body: JSON.stringify({ summary, pairs }, null, 2), contentType: 'application/json',
  });
  for (const { pair, reports } of pairs) {
    for (const counters of reports['Signal Tower'].counters) {
      for (const [key, limit] of Object.entries(counterLimits)) {
        expect.soft(counters[key], `Signal Tower pair ${pair} at ${counters.seconds}s: ${key}`).toBeLessThanOrEqual(limit);
      }
    }
  }
  expect(summary.medianMeanRatio).toBeLessThanOrEqual(meanRatioLimit);
  if (!softwareRenderer) expect(summary.medianP95Ratio).toBeLessThanOrEqual(1.25);
});
