import { test, expect } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

test('Arena and Signal Tower crowd profiles @serial-perf @safety', async ({ browser, baseURL }, testInfo) => {
  const samples = [];
  test.setTimeout(300_000);
  for (const phone of [false, true]) for (const arena of [false, true]) {
    const page = await browser.newPage({
      baseURL,
      ...(phone ? {
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
      } : { viewport: { width: 1280, height: 900 } }),
    });
    try {
      if (phone) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      }
      await page.goto('/?probe', { waitUntil: 'commit' });
      if (arena) {
        await openLegacyArena(page);
        await page.getByRole('button', { name: 'Cinema mode', exact: true }).click();
      }
      await page.getByRole('button', { name: 'Play demo', exact: true }).click();
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime())).toBeGreaterThan(0.1);
      await page.evaluate(() => window.stageforgeProbe.seekTrack(40));
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime())).toBeGreaterThan(39.9);
      const stats = await page.evaluate(() => ({
        tier: window.stageforgeProbe.renderStats().tier,
        live: window.stageforgeProbe.dmxLive(),
        renderer: window.stageforgeProbe.graphicsProbe().debugRenderer,
      }));
      expect(stats.live).toBe(false);
      expect(stats.tier).toBe(phone ? 'low' : 'high');
      const report = await page.evaluate(() => window.stageforgeProbe.measureFrames({ warmupFrames: 20, sampleFrames: 90, gpu: false }));
      expect(report.recordedFrames).toBe(90);
      expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
      const sample = {
        stage: arena ? 'Arena' : 'Signal Tower',
        tier: stats.tier,
        renderer: stats.renderer,
        crowdMs: report.crowdMs,
        meanUploadBytes: report.meanUploadBytes,
      };
      samples.push(sample);
      console.log(JSON.stringify(sample));
    } finally { await page.close(); }
  }
  await testInfo.attach('Crowd frame profiles', { body: JSON.stringify(samples, null, 2), contentType: 'application/json' });
});
