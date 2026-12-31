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

async function openPhoneStage(page, stage) {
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
  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  const renderedTime = () => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime());
  await expect.poll(renderedTime, { timeout: 30_000 }).toBeGreaterThan(0.1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const resume = page.getByRole('button', { name: 'Play track', exact: true });
  await expect(resume).toBeVisible();
  expect(await page.evaluate(() => window.stageforgeProbe.renderStats().tier)).toBe('low');
  return { renderedTime, resume };
}

async function seekRendered(page, stage, renderedTime, seconds) {
  // Hold the audio clock so a slow render cannot miss the seek point.
  await page.evaluate(time => window.stageforgeProbe.seekTrack(time), seconds);
  await expect.poll(async () => {
    const time = await renderedTime();
    return time !== null && Math.abs(time - seconds) < 0.1;
  }, { timeout: 30_000, message: `${stage}: render after seek to ${seconds}s` }).toBe(true);
}

async function rendererName(page) {
  return page.locator('.stage-viewport canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) ?? 'Unavailable';
  });
}

async function signalTowerLateVariants(page) {
  return page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const { renderer, scene, viewportCamera } = probe.getOfflineSessionHost();
    const variants = { dj: probe.graphicsProbe().djShown, blockers: false, glare: false };
    scene.traverseVisible(object => {
      if (!object.material || !object.layers.test(viewportCamera.layers)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!renderer.properties.has(material)) continue;
        const program = renderer.properties.get(material).currentProgram;
        if (!program || !renderer.info.programs.includes(program)) continue;
        variants.blockers ||= program.cacheKey.includes(',MAX_BLOCKERS,') && material.defines?.MAX_BLOCKERS > 0;
        variants.glare ||= object.name === 'Optical lens glare batch' && program.name === 'Optical lens glare coronas';
      }
    });
    return variants;
  });
}

async function sampleSignalTowerPeak(page, renderedTime) {
  const active = { dj: true, blockers: true, glare: true };
  await expect.poll(() => signalTowerLateVariants(page), {
    timeout: 30_000,
    message: 'Signal Tower at 60s: DJ, blocker-enabled beams and optical glare are active',
  }).toEqual(active);
  const samples = [];
  const sample = async (seconds, cycle) => {
    const stats = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.stageforgeProbe.graphicsProbe().stats;
    });
    samples.push({
      seconds, cycle, gearMeshes: stats.gearMeshes,
      ...Object.fromEntries(Object.keys(counterLimits).map(key => [key, stats[key]])),
    });
  };
  await sample(60, 0);
  // Keep the media clock fixed while the late variants settle.
  await page.waitForTimeout(10_000);
  const heldTime = await renderedTime();
  expect(heldTime).not.toBeNull();
  expect(Math.abs(heldTime - 60)).toBeLessThan(0.1);
  expect(await signalTowerLateVariants(page)).toEqual(active);
  await sample(60, 0);
  for (let cycle = 1; cycle <= 5; cycle++) {
    for (const seconds of [40, 60]) {
      await seekRendered(page, 'Signal Tower', renderedTime, seconds);
      await sample(seconds, cycle);
    }
  }
  const peak = Object.fromEntries(['gearMeshes', ...Object.keys(counterLimits)]
    .map(key => [key, Math.max(...samples.map(stats => stats[key]))]));
  return { samples, peak };
}

// Gate on counters because software-rendered timing swings from 1.07 to 1.77 for the same code.
// Keep timing as a gross guard.
test('Signal Tower stays within phone render counters alongside Arena @safety', async ({ context }, testInfo) => {
  test.setTimeout(180_000);
  const stages = {};
  for (const stage of ['Signal Tower', 'Arena']) {
    const page = await context.newPage();
    const gearRequests = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname.includes('/models/gear/')) gearRequests.push(request.url());
    });
    try {
      const { renderedTime, resume } = await openPhoneStage(page, stage);
      const renderer = await rendererName(page);
      const preflightBefore = await page.evaluate(() => window.stageforgeProbe.preflightEvaluationCount());
      const counters = [];
      for (const seconds of [40, 60]) {
        await seekRendered(page, stage, renderedTime, seconds);
        const stats = await page.evaluate(async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return window.stageforgeProbe.graphicsProbe().stats;
        });
        expect(stats.gearMeshes).toBe(0);
        counters.push({ seconds, ...Object.fromEntries(Object.keys(counterLimits).map(key => [key, stats[key]])) });
      }
      console.log(JSON.stringify({ stage, renderer, counters }));
      stages[stage] = { renderer, counters };
      if (stage === 'Signal Tower') {
        stages[stage].late = await sampleSignalTowerPeak(page, renderedTime);
        console.log(JSON.stringify({ stage, latePeak: stages[stage].late.peak }));
      }
      expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
      await resume.click();
      await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
      expect(gearRequests).toEqual([]);
      const preflightRuns = await page.evaluate(async before => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return window.stageforgeProbe.preflightEvaluationCount() - before;
      }, preflightBefore);
      expect(preflightRuns).toBe(0);
      expect(await page.evaluate(() => window.stageforgeProbe.preflightReport())).toMatchObject({ canArm: false });
    } finally {
      await page.close();
    }
  }
  await testInfo.attach('Phone render counters', {
    body: JSON.stringify(stages, null, 2), contentType: 'application/json',
  });
  for (const counters of stages['Signal Tower'].counters) {
    for (const [key, limit] of Object.entries(counterLimits)) {
      expect.soft(counters[key], `Signal Tower at ${counters.seconds}s: ${key}`).toBeLessThanOrEqual(limit);
    }
  }
  const { peak } = stages['Signal Tower'].late;
  expect.soft(peak.gearMeshes, 'Signal Tower late peak: gearMeshes').toBe(0);
  for (const [key, limit] of Object.entries(counterLimits)) {
    expect.soft(peak[key], `Signal Tower late peak: ${key}`).toBeLessThanOrEqual(limit);
  }
});

test('Signal Tower phone CPU frame costs alongside Arena @serial-perf', async ({ context }, testInfo) => {
  test.setTimeout(720_000);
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
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        const { renderedTime, resume } = await openPhoneStage(page, stage);
        renderer ??= await rendererName(page);
        for (const seconds of [40, 60]) await seekRendered(page, stage, renderedTime, seconds);
        await resume.click();
        await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
        const report = await page.evaluate(sampleFrames =>
          window.stageforgeProbe.measureFrames({ warmupFrames: 20, sampleFrames, gpu: false }), sampleFrames);
        expect(report.recordedFrames).toBe(sampleFrames);
        reports[stage] = report;
      } finally {
        await page.close();
      }
    }
    const tower = reports['Signal Tower'].cpuTotalMs;
    const arena = reports.Arena.cpuTotalMs;
    const ratios = { mean: tower.mean / arena.mean, p95: tower.p95 / arena.p95 };
    console.log(JSON.stringify({ renderer, pair: pair + 1, order, ratios }));
    pairs.push({ pair: pair + 1, order, reports, ratios });
  }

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
  expect(summary.medianMeanRatio).toBeLessThanOrEqual(meanRatioLimit);
  if (!softwareRenderer) expect(summary.medianP95Ratio).toBeLessThanOrEqual(1.25);
});
