#!/usr/bin/env node
/**
 * Sprint E5 (`EL13` / `EL14`): Real-hardware GPU perf matrix benchmark across
 * exact drawing-buffer resolutions 1920x1080 (1080p), 2560x1440 (1440p), and
 * 3840x2160 (4K) using ABBA paired ordering (Balanced -> Cinematic -> Cinematic -> Balanced)
 * to cancel GPU clock / thermal drift.
 *
 * Usage:
 *   node scripts/bench-wave-e-matrix.mjs --port 4175 --profile rtx4060
 */
import { chromium } from '@playwright/test';

function parseArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
}

const PROFILE_LABELS = {
  rtx4060: 'RTX 4060 Laptop GPU (Windows D3D11)',
  rtx5080: 'RTX 5080 Laptop GPU (Windows D3D11)',
  applem6: 'Apple M6 (macOS Metal ANGLE)',
};
const portArg = parseArg('--port', null);
const profileArg = parseArg('--profile', null);
const targetUrl = parseArg('--url', portArg ? `http://127.0.0.1:${portArg}/?probe&no-sw` : 'http://127.0.0.1:4173/?probe&no-sw');
const machineLabel = (profileArg && PROFILE_LABELS[profileArg]) || parseArg('--label', `${process.platform}/${process.arch}`);
const warmupFrames = Number(parseArg('--warmup', '25'));
const sampleFrames = Number(parseArg('--samples', '45'));

const RESOLUTIONS = [
  { id: '1080p', width: 1920, height: 1080 },
  { id: '1440p', width: 2560, height: 1440 },
  { id: '4k', width: 3840, height: 2160 },
];

const MODE_DEFS = {
  balanced: { id: 'balanced', preset: 'balanced', depthFx: false, contactAo: false, heroShadows: false },
  cinematic: { id: 'cinematic', preset: 'cinematic', depthFx: true, contactAo: true, heroShadows: true },
};
// ABBA pairing cancels cold-clock warmup & thermal ramp bias between Balanced and Cinematic (`H1`).
const ABBA_ORDER = ['balanced', 'cinematic', 'cinematic', 'balanced'];

const launchArgs = [
  '--ignore-gpu-blocklist',
  '--enable-webgl',
  '--disable-gpu-vsync',
];
if (process.platform === 'win32') {
  launchArgs.push('--use-gl=angle', '--use-angle=d3d11');
} else if (process.platform === 'darwin') {
  launchArgs.push('--use-gl=angle', '--use-angle=metal');
}

function median(values) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) * 0.5;
}

const r3 = (v) => (v === null || v === undefined ? null : Number(v.toFixed(3)));

async function openLegacyArenaStrict(page) {
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const rigBuilder = page.getByRole('button', { name: 'Rig builder', exact: true });
  await showDesk.or(rigBuilder).waitFor({ state: 'visible', timeout: 30_000 });
  if (await showDesk.isVisible()) await showDesk.click();
  await rigBuilder.waitFor({ state: 'visible', timeout: 15_000 });
  await rigBuilder.click();
  const arenaRig = page.getByRole('button', { name: /Arena World Tour Rig/ }).first();
  await arenaRig.waitFor({ state: 'visible', timeout: 15_000 });
  await arenaRig.click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await page.waitForFunction(
    () => window.stageforgeProbe?.rig?.()?.name === 'Arena World Tour Rig',
    null,
    { timeout: 15_000 },
  );
  const cueBtn = page.getByRole('button', { name: /Arena Rock/i }).first();
  await cueBtn.waitFor({ state: 'visible', timeout: 15_000 });
  await cueBtn.click();
}

async function setExactCanvasSize(page, targetW, targetH) {
  await page.setViewportSize({ width: targetW, height: targetH });
  await page.waitForTimeout(150);
  const measured = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().drawingBufferSize);
  const chromeW = Math.max(0, targetW - measured.width);
  const chromeH = Math.max(0, targetH - measured.height);
  if (chromeW > 0 || chromeH > 0) {
    await page.setViewportSize({ width: targetW + chromeW, height: targetH + chromeH });
    await page.waitForTimeout(200);
  }
  const verified = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().drawingBufferSize);
  if (Math.abs(verified.width - targetW) > 2 || Math.abs(verified.height - targetH) > 2) {
    throw new Error(
      `Failed to set exact canvas size ${targetW}x${targetH}; got ${verified.width}x${verified.height}.`,
    );
  }
  return verified;
}

async function main() {
  const launchOpts = { headless: true, args: launchArgs };
  let browser;
  let browserChannel = 'bundled-chromium';
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try {
      browser = await chromium.launch({ ...launchOpts, channel: 'chrome' });
      browserChannel = 'chrome';
    } catch {
      browser = await chromium.launch(launchOpts);
      browserChannel = 'bundled-chromium-fallback';
    }
  } else {
    browser = await chromium.launch(launchOpts);
  }

  const rows = [];
  let debugRenderer = 'unknown';
  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', null, { timeout: 45_000 });

    debugRenderer = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().debugRenderer ?? 'unknown');
    if (/SwiftShader|llvmpipe|Software|Basic Render Driver/i.test(debugRenderer)) {
      throw new Error(`Refusing hardware GPU benchmark on software renderer: ${debugRenderer}`);
    }

    await openLegacyArenaStrict(page);
    await page.waitForTimeout(500);

    // Pre-warm Cinematic pipeline chunk and run a 90-frame global GPU clock warmup in 1080p Cinematic (`L1`).
    await page.getByTestId('display-settings-toggle').click();
    await page.getByTestId('quality-preset-cinematic').click();
    await page.waitForFunction(
      () => Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.active),
      null,
      { timeout: 20_000 },
    );
    await page.getByTestId('display-settings-toggle').click();

    const litLook = {
      autoDirector: false,
      audioReactive: false,
      blackout: false,
      masterDimmer: 1,
      beamIntensity: 0.9,
      washIntensity: 0.85,
      blinderLevel: 0.45,
      atmo: { hazeLevel: 0.65, smokeOutput: 0.35, co2Active: false },
      led: { enabled: true, brightness: 0.85 },
    };

    await page.evaluate((look) => {
      const p = window.stageforgeProbe;
      p.setCameraPose([0, 7.5, 22], [0, 3.8, 0], 50);
      p.resetParticles(42);
      p.patchShowState(look);
    }, litLook);

    await setExactCanvasSize(page, 1920, 1080);
    await page.evaluate(async () => {
      await window.stageforgeProbe.measureFrames({ warmupFrames: 30, sampleFrames: 60, gpu: true });
    });

    for (const res of RESOLUTIONS) {
      const verifiedSize = await setExactCanvasSize(page, res.width, res.height);
      const runsByMode = { balanced: [], cinematic: [] };

      for (const modeId of ABBA_ORDER) {
        const mode = MODE_DEFS[modeId];
        await page.evaluate((m) => {
          const p = window.stageforgeProbe;
          p.resetParticles(42);
          p.setRenderSettings({
            qualityPreset: m.preset,
            depthFx: m.depthFx,
            contactAo: m.contactAo,
            heroShadows: m.heroShadows,
          });
        }, mode);
        await page.waitForTimeout(150);

        const runSample = await page.evaluate(
          async ({ w, s, isCinematic }) => {
            const p = window.stageforgeProbe;
            const m = await p.measureFrames({ warmupFrames: w, sampleFrames: s, gpu: true });

            // Collect 3 strictly distinct steady-state per-pass GPU query cycles AFTER measureFrames releases the timer lock (`M1`).
            // StageForge's CinematicPassTimer uses PASS_TIMER_GPU_SAMPLE_STRIDE = 30 frames, so waiting 34 frames per sample
            // guarantees a fresh GPU query cycle (plus 4 frames for async QUERY_RESULT_AVAILABLE) with zero cached repeats!
            const passSamples = [];
            if (isCinematic) {
              for (let cycle = 0; cycle < 3; cycle++) {
                await new Promise((resolve) => {
                  let n = 0;
                  const step = () => (++n >= 34 ? resolve() : requestAnimationFrame(step));
                  requestAnimationFrame(step);
                });
                const t = p.graphicsProbe().cinematic?.passTimingsMs;
                if (t && t.source === 'gpu') passSamples.push({ ...t });
              }
            }

            const gp = p.graphicsProbe();
            return {
              debugRenderer: gp.debugRenderer ?? 'unknown',
              drawingBufferSize: gp.drawingBufferSize,
              tier: gp.tier,
              frameIntervalP50Ms: m.frameIntervalMs?.p50 ?? 0,
              cpuTotalP50Ms: m.cpuTotalMs?.p50 ?? 0,
              gpuTimerStatus: m.gpuTimerStatus ?? 'unknown',
              gpuP50Ms: m.gpuMs?.count > 0 ? m.gpuMs.p50 : null,
              meanCalls: m.meanCalls ?? 0,
              meanTriangles: m.meanTriangles ?? 0,
              rtBytes: gp.cinematic?.active ? (gp.cinematic.estimatedRtBytes ?? null) : null,
              cinematic: gp.cinematic
                ? {
                    active: Boolean(gp.cinematic.active),
                    depthFxActive: Boolean(gp.cinematic.depthFxActive),
                    contactAoActive: Boolean(gp.cinematic.contactAoActive),
                    heroShadowsActive: Boolean(gp.cinematic.heroShadowsActive),
                    fxObjectCount: gp.cinematic.fxObjectCount ?? 0,
                    passSamples,
                    downgradeNotices: gp.cinematic.downgradeNotices ?? [],
                  }
                : null,
            };
          },
          { w: warmupFrames, s: sampleFrames, isCinematic: modeId === 'cinematic' },
        );

        debugRenderer = runSample.debugRenderer;
        runsByMode[modeId].push(runSample);
      }

      for (const modeId of ['balanced', 'cinematic']) {
        const pair = runsByMode[modeId];
        const allPassSamples = pair.flatMap((x) => x.cinematic?.passSamples ?? []);
        let passTimingsMs = null;
        if (modeId === 'cinematic') {
          if (allPassSamples.length < 6) {
            throw new Error(
              `Expected 6 distinct per-pass GPU cycles (3 per ABBA half at >=34-frame spacing) for ${res.id} cinematic; got ${allPassSamples.length}.`,
            );
          }
          passTimingsMs = {
            source: 'gpu',
            sampleCycles: allPassSamples.length,
            strideFramesPerSample: 34,
            opaqueMs: r3(median(allPassSamples.map((x) => x.opaqueMs))),
            depthAoMs: r3(median(allPassSamples.map((x) => x.depthAoMs))),
            fxMs: r3(median(allPassSamples.map((x) => x.fxMs))),
            shadowsMs: r3(median(allPassSamples.map((x) => x.shadowsMs))),
            postMs: r3(median(allPassSamples.map((x) => x.postMs))),
          };
        }

        const last = pair[pair.length - 1];
        const rtBytes = last.rtBytes;
        rows.push({
          resolution: res.id,
          targetCanvas: `${res.width}x${res.height}`,
          drawingBufferSize: verifiedSize,
          mode: modeId,
          abbaRuns: pair.length,
          tier: last.tier,
          frameIntervalP50Ms: r3(median(pair.map((x) => x.frameIntervalP50Ms))),
          cpuTotalP50Ms: r3(median(pair.map((x) => x.cpuTotalP50Ms))),
          gpuTimerStatus: last.gpuTimerStatus,
          gpuP50Ms: r3(median(pair.map((x) => x.gpuP50Ms))),
          meanCalls: Math.round(median(pair.map((x) => x.meanCalls)) ?? 0),
          meanTriangles: Math.round(median(pair.map((x) => x.meanTriangles)) ?? 0),
          rtBytes,
          rtMiB: rtBytes === null ? null : Number((rtBytes / (1024 * 1024)).toFixed(1)),
          cinematic: last.cinematic
            ? {
                active: last.cinematic.active,
                depthFxActive: last.cinematic.depthFxActive,
                contactAoActive: last.cinematic.contactAoActive,
                heroShadowsActive: last.cinematic.heroShadowsActive,
                fxObjectCount: last.cinematic.fxObjectCount,
                passTimingsMs,
                downgradeNotices: last.cinematic.downgradeNotices,
              }
            : null,
        });
      }
    }
  } finally {
    await browser.close();
  }

  const report = {
    machine: machineLabel,
    platform: `${process.platform}/${process.arch}`,
    browserChannel,
    debugRenderer,
    measuredAt: new Date().toISOString(),
    rows,
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
