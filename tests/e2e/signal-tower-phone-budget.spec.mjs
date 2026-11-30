import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

const phases = ['simMs', 'crowdMs', 'particlesMs', 'batchSyncMs', 'renderSubmitMs', 'cpuTotalMs', 'frameIntervalMs'];
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

test('Signal Tower and Arena have comparable CPU frame costs on the phone tier', async ({ context }, testInfo) => {
  test.setTimeout(360_000);
  const rounds = { 'Signal Tower': [], Arena: [] };
  for (let round = 0; round < 3; round++) {
    for (const [stage, reports] of Object.entries(rounds)) {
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
          }, { timeout: 30_000, message: `${stage} round ${round + 1}: render after seek to ${seconds}s` }).toBe(true);
        }
        expect(await page.evaluate(() => window.stageforgeProbe.renderStats().tier)).toBe('low');
        expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
        await page.waitForTimeout(2000);
        const { report, preflightRuns } = await page.evaluate(async () => {
          const probe = window.stageforgeProbe;
          const before = probe.preflightEvaluationCount();
          const report = await probe.measureFrames({ warmupFrames: 20, sampleFrames: 120, gpu: false });
          return { report, preflightRuns: probe.preflightEvaluationCount() - before };
        });
        expect(report.recordedFrames).toBe(120);
        expect(preflightRuns).toBe(0);
        expect(await page.evaluate(() => window.stageforgeProbe.preflightReport())).toMatchObject({
          canArm: false,
        });
        reports.push(report);
      } finally {
        await page.close();
      }
    }
  }

  const summary = Object.fromEntries(Object.entries(rounds).map(([stage, reports]) => [stage, {
    ...Object.fromEntries(phases.map(phase => [phase, {
      p50: median(reports.map(report => report[phase].p50)),
      p95: median(reports.map(report => report[phase].p95)),
    }])),
    meanUploadBytes: median(reports.map(report => report.meanUploadBytes)),
  }]));
  console.log(JSON.stringify(summary));
  await testInfo.attach('Phone frame costs', {
    body: JSON.stringify({ summary, rounds }, null, 2), contentType: 'application/json',
  });
  expect(summary['Signal Tower'].cpuTotalMs.p50).toBeLessThanOrEqual(1.15 * summary.Arena.cpuTotalMs.p50);
  expect(summary['Signal Tower'].cpuTotalMs.p95).toBeLessThanOrEqual(1.25 * summary.Arena.cpuTotalMs.p95);
});
