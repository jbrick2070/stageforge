import { openLegacyArena } from '../support/open-legacy-arena.mjs';
import {
  computeMedian,
  runControlledPhoneBenchmark,
  waitForRenderedFrame,
} from '../support/phone-perf-benchmark.mjs';
import { playSynthDemo } from '../support/play-synth-demo.mjs';
import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const authoredShow = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));
const colourBarsPng = fileURLToPath(new URL('../fixtures/sprint23-colour-bars.png', import.meta.url));
const colourBarsWebm = fileURLToPath(new URL('../fixtures/sprint23-colour-bars.webm', import.meta.url));

async function waitFrames(page, count = 4) {
  await page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, count);
}

async function holdPreviewFrame(page) {
  await page.evaluate(async () => {
    const request = window.requestAnimationFrame;
    const cancel = window.cancelAnimationFrame;
    const deferred = new Map();
    let held = true;
    window.requestAnimationFrame = callback => {
      const run = time => {
        if (held) {
          deferred.set(id, request(run));
        } else {
          deferred.delete(id);
          callback(time);
        }
      };
      const id = request(run);
      deferred.set(id, id);
      return id;
    };
    window.cancelAnimationFrame = id => {
      cancel(deferred.get(id) ?? id);
      deferred.delete(id);
    };
    window.releaseExportFrame = () => {
      held = false;
      window.requestAnimationFrame = request;
      // Restore cancellation after the deferred callbacks have had a chance to run.
      return new Promise(resolve => request(() => {
        window.cancelAnimationFrame = cancel;
        delete window.releaseExportFrame;
        resolve();
      }));
    };
    // Let any callback queued before the hold run and defer its successor.
    await new Promise(resolve => request(resolve));
  });
}

async function openAuthoredShow(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await dialog.getByLabel('Open show file').setInputFiles(authoredShow);
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.screens())).map((s) => s.id))
    .toEqual(['side-led']);
}

async function exportGlbParts(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const download = page.waitForEvent('download');
  await files.getByRole('button', { name: '3D scene GLB' }).click();
  const glb = await readFile(await (await download).path());
  await files.getByRole('button', { name: 'Close Show files' }).click();
  const jsonLen = glb.readUInt32LE(12);
  const json = JSON.parse(glb.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;
  const imagePayloads = (json.images ?? []).map((image) => {
    const view = json.bufferViews[image.bufferView];
    const start = binStart + (view.byteOffset ?? 0);
    return {
      mimeType: image.mimeType,
      sha256: createHash('sha256').update(glb.subarray(start, start + view.byteLength)).digest('hex'),
    };
  });
  const bufferPayloads = (json.bufferViews ?? []).map((view) => {
    const start = binStart + (view.byteOffset ?? 0);
    return createHash('sha256').update(glb.subarray(start, start + view.byteLength)).digest('hex');
  });
  return { bufferPayloads, byteLength: glb.byteLength, imagePayloads, json };
}

async function openBloomDesktop(page) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 30_000 }).toBe('function');
  await openLegacyArena(page);
  await playSynthDemo(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.setCameraPose([0, 6.2, 24.5], [0, 5.35, -0.6]);
    p.patchShowState({
      autoDirector: false,
      audioReactive: false,
      blackout: false,
      masterDimmer: 1,
      primaryColor: '#00d9ff',
      accentColor: '#ff2d86',
      beamIntensity: 0.82,
      washIntensity: 0.72,
      blinderLevel: 0,
      strobeRate: 0,
      movementMode: 'manual',
      manualPan: 0,
      manualTilt: 0.42,
      bloomStrength: 0.38,
      // Custom-without-media is the shader's static authored-colour fallback: no wall animation can skew A/B frames.
      led: { enabled: true, brightness: 0.72, visualMode: 'custom', customMediaUrl: null, customMediaType: null, speed: 0 },
      laser: { enabled: false, intensity: 0, strobe: 0 },
    });
    p.stepAndReadLuminance(220);
    p.stepAndReadLuminance(220);
  });
  await waitFrames(page, 8);
}

async function openBloomPhone(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 30_000 }).toBe('function');
  await openLegacyArena(page);
  await playSynthDemo(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.patchShowState({
      autoDirector: false, audioReactive: false, blackout: false, masterDimmer: 1, bloomStrength: 0.38,
      primaryColor: '#00d9ff', accentColor: '#ff2d86', beamIntensity: 0.82, washIntensity: 0.72,
      blinderLevel: 0, strobeRate: 0, movementMode: 'manual', manualPan: 0, manualTilt: 0.42,
      led: { enabled: true, brightness: 0.72, visualMode: 'custom', customMediaUrl: null, customMediaType: null, speed: 0 },
      laser: { enabled: false, intensity: 0, strobe: 0 },
    });
    // Settle out of the demo's dark opening and flash governor ramps so subsequent draw ticks render the lit scene.
    p.stepAndReadLuminance(220);
    p.stepAndReadLuminance(220);
  });
  await waitForRenderedFrame(page);
}

test('Sprint 23A: restrained bloom, accessibility policy, export parity, localized references @safety', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  // Keep the reference Arena scenery for the calibrated screen-space lighting samples.
  // The stock tentacle's different silhouette and surface change the number of pixels in the reference region.
  await page.route(/\/models\/gear\/prop-tentacle\.glb$/, route => route.fulfill({ status: 404 }));
  await openBloomDesktop(page);
  await expect.poll(() => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return probe.graphicsProbe().tier === 'low' || probe.renderStats().gearMeshes > 0;
  })).toBe(true);

  const visual = await page.evaluate(async () => {
    const p = window.stageforgeProbe;
    const decode = (url) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        resolve(ctx.getImageData(0, 0, c.width, c.height));
      };
      img.onerror = reject;
      img.src = url;
    });
    const region = (img, x0, y0, x1, y1) => {
      const sx = Math.floor(img.width * x0), ex = Math.ceil(img.width * x1);
      const sy = Math.floor(img.height * y0), ey = Math.ceil(img.height * y1);
      let luma = 0, chroma = 0, halo = 0, cores = 0, count = 0;
      for (let y = sy; y < ey; y++) for (let x = sx; x < ex; x++) {
        const i = (y * img.width + x) * 4;
        const r = img.data[i] / 255, g = img.data[i + 1] / 255, b = img.data[i + 2] / 255;
        const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
        const yy = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        luma += yy;
        chroma += hi - lo;
        if (yy >= 0.08 && yy <= 0.48 && hi - lo > 0.05) halo++;
        if (hi >= 0.58 && hi - lo >= 0.18) cores++;
        count++;
      }
      return { luma: luma / count, chroma: chroma / count, haloFraction: halo / count, coreFraction: cores / count };
    };
    const sample = async (masterDimmer, lookOutput) => {
      p.setRenderSettings({ lookOutput, trueColour: false, reducedEffects: false, bloom: 'auto', aa: 'auto' });
      p.patchShowState({ masterDimmer });
      p.stepAndReadLuminance(220);
      p.stepAndReadLuminance(220);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const img = await decode(p.redrawAndCapture());
      return {
        black: region(img, 0.00, 0.00, 0.20, 0.30),
        stage: region(img, 0.23, 0.16, 0.77, 0.88),
      };
    };
    return {
      darkOff: await sample(0.35, false),
      darkOn: await sample(0.35, true),
      brightOff: await sample(1.0, false),
      brightOn: await sample(1.0, true),
    };
  });
  console.log('[SPRINT23A_LOCALIZED_LOOK]', JSON.stringify(visual));
  for (const level of ['dark', 'bright']) {
    const off = visual[`${level}Off`], on = visual[`${level}On`];
    expect(on.black.luma).toBeLessThanOrEqual(off.black.luma + 1 / 255);
    expect(on.stage.haloFraction).toBeLessThanOrEqual(off.stage.haloFraction * 1.08 + 0.002);
    expect(on.stage.coreFraction).toBeGreaterThan(0.0005);
    expect(on.stage.chroma).toBeGreaterThanOrEqual(off.stage.chroma * 0.88);
  }

  // Opt-in reference capture: three compact, fixed-camera before/after panels. The normal gate is read-only.
  if (process.env.STAGEFORGE_UPDATE_LOOK_REFS === '1') {
    const references = await page.evaluate(async () => {
      const p = window.stageforgeProbe;
      const decode = (url) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
      });
      const views = [
        { name: 'foh', pos: [0, 6.2, 24.5], target: [0, 5.35, -0.6] },
        { name: 'deck-close', pos: [7.2, 2.4, 10.5], target: [0, 0.35, 0] },
        { name: 'wide', pos: [-16, 9.5, 31], target: [0, 4.8, 0] },
      ];
      const out = [];
      for (const view of views) {
        p.setCameraPose(view.pos, view.target);
        const captures = [];
        for (const enabled of [false, true]) {
          p.setRenderSettings({ lookOutput: enabled, trueColour: false, reducedEffects: false, bloom: 'auto', aa: 'auto' });
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          captures.push(await decode(p.redrawAndCapture()));
        }
        const canvas = document.createElement('canvas');
        canvas.width = 960;
        canvas.height = 292;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#05070b';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(captures[0], 0, 22, 480, 270);
        ctx.drawImage(captures[1], 480, 22, 480, 270);
        ctx.fillStyle = '#e5e7eb';
        ctx.font = '600 14px sans-serif';
        ctx.fillText('Before — Sprint 21 output', 10, 16);
        ctx.fillText('After — Sprint 23A restrained output', 490, 16);
        out.push({ name: view.name, dataUrl: canvas.toDataURL('image/webp', 0.82) });
      }
      return out;
    });
    const dir = testInfo.outputPath('looks');
    await mkdir(dir, { recursive: true });
    for (const reference of references) {
      await writeFile(
        join(dir, `sprint23-a-${reference.name}-before-after.webp`),
        Buffer.from(reference.dataUrl.split(',')[1], 'base64'),
      );
    }
  }

  await page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.patchShowState({
      autoDirector: false, audioReactive: false, primaryColor: '#00d9ff', accentColor: '#ff2d86',
      colorSplitMode: 'solid',
      beamIntensity: 0.82, washIntensity: 0.72, blinderLevel: 0, strobeRate: 0,
      movementMode: 'manual', manualPan: 0, manualTilt: 0.42,
    });
  });
  await waitFrames(page, 4);
  // Idle preview still animates fixture materials and the DJ strip even with audio paused.
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  const showBeforeExport = await page.evaluate(() => window.stageforgeProbe.showStateSummary());
  const exportWithLook = async lookOutput => {
    await page.evaluate(lookOutput => window.stageforgeProbe.setRenderSettings({
      lookOutput, trueColour: false, reducedEffects: false,
    }), lookOutput);
    return exportGlbParts(page);
  };
  // The DJ strip pulses on simulation time even with audio paused. Hold the same preview
  // frame for all three exports while keeping the real clock for the performance measurements.
  await holdPreviewFrame(page);
  let glbOffBefore, glbOn, glbOffAfter;
  try {
    glbOffBefore = await exportWithLook(false);
    glbOn = await exportWithLook(true);
    glbOffAfter = await exportWithLook(false);
  } finally {
    await page.evaluate(() => window.releaseExportFrame());
  }
  const showAfterExport = await page.evaluate(() => window.stageforgeProbe.showStateSummary());
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(false));
  expect(showAfterExport).toEqual(showBeforeExport);
  expect(glbOn.json.nodes.length).toBe(glbOffBefore.json.nodes.length);
  expect(glbOn.json.meshes.length).toBe(glbOffBefore.json.meshes.length);
  expect(glbOn.json.materials).toEqual(glbOffBefore.json.materials);
  expect(glbOffAfter.json.materials).toEqual(glbOffBefore.json.materials);
  expect(glbOn.json.textures).toEqual(glbOffBefore.json.textures);
  expect(glbOffAfter.json.textures).toEqual(glbOffBefore.json.textures);
  expect([...glbOn.bufferPayloads].sort()).toEqual([...glbOffBefore.bufferPayloads].sort());
  expect([...glbOffAfter.bufferPayloads].sort()).toEqual([...glbOffBefore.bufferPayloads].sort());
  expect(glbOn.imagePayloads).toEqual(glbOffBefore.imagePayloads);
  expect(glbOffAfter.imagePayloads).toEqual(glbOffBefore.imagePayloads);

  const [{ probe: desktopOffProbe }, { probe: desktopOnProbe }] = await measurePairs(page, 1, 0, 0);
  expect(desktopOnProbe.stats.calls).toBe(desktopOffProbe.stats.calls);
  expect(desktopOnProbe.stats.textures).toBe(desktopOffProbe.stats.textures);
  expect(desktopOnProbe.stats.geometries).toBe(desktopOffProbe.stats.geometries);
  expect(desktopOnProbe.resources.lookOutputExtraGpuBytes).toBe(0);
  expect(desktopOnProbe.resources.renderTargetBytesEstimate).toBe(desktopOffProbe.resources.renderTargetBytesEstimate);

  await page.getByTestId('display-settings-toggle').click();
  const trueColour = page.getByRole('checkbox', { name: /True colour/ });
  const reducedEffects = page.getByRole('checkbox', { name: /Reduced effects/ });
  await expect(trueColour).toBeVisible();
  await expect(reducedEffects).toBeVisible();
  await trueColour.focus();
  await trueColour.press('Space');
  await expect(page.getByTestId('look-accessibility-status')).toContainText('True colour active');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('stageforge.render.v1')).trueColour)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().bloomAllocated)).toBe(false);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().bloomStrength)).toBe(0.38);
  await trueColour.press('Space');
  await reducedEffects.focus();
  await reducedEffects.press('Space');
  await expect(page.getByTestId('look-accessibility-status')).toContainText('Reduced effects active by device preference');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('stageforge.render.v1')).reducedEffects)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().bloomScale)).toBe(0.5);
  await reducedEffects.press('Space');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByTestId('look-accessibility-status')).toContainText('automatically because reduced motion is enabled');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().lookOutput.reducedReason)).toBe('reduced-motion');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await openBloomPhone(page);
  const [{ probe: phoneOffProbe }, { probe: phoneOnProbe }] = await measurePairs(page, 1, 0, 0);
  expect(phoneOnProbe.lookOutput.reducedReason).toBe('low-tier');
  expect(phoneOnProbe.bloomScale).toBe(0.5);
  expect(phoneOffProbe.stats.calls).toBeGreaterThan(0);
  expect(phoneOnProbe.stats.calls).toBeGreaterThan(0);
  expect(phoneOnProbe.stats.calls).toBe(phoneOffProbe.stats.calls);
  expect(phoneOnProbe.resources.lookOutputExtraGpuBytes).toBe(0);
  expect(phoneOnProbe.resources.renderTargetBytesEstimate).toBeLessThan(phoneOffProbe.resources.renderTargetBytesEstimate);

  await page.getByTestId('display-settings-toggle').click();
  await expect(page.getByTestId('display-settings-panel')).toBeVisible();
  await expect(page.getByTestId('look-accessibility-status')).toContainText('automatically for this low-tier device');
  const panelBox = await page.getByTestId('display-settings-panel').boundingBox();
  expect(panelBox.x).toBeGreaterThanOrEqual(0);
  expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(392);
});

const applyLookOutputSetting = (page, enabled) =>
  page.evaluate((lookOutput) => window.stageforgeProbe.setRenderSettings({
    lookOutput,
    trueColour: false,
    reducedEffects: false,
    bloom: 'auto',
    aa: 'auto',
  }), enabled);

const measurePairs = async (page, pairs, warmupFrames, sampleFrames) => {
  const out = [];
  for (let i = 0; i < pairs; i++) {
    // Counterbalance which setting runs first as the renderer and CPU warm up.
    for (const enabled of i % 2 === 0 ? [false, true] : [true, false]) {
      await applyLookOutputSetting(page, enabled);
      const rendered = await waitForRenderedFrame(page);
      const report = sampleFrames ? await page.evaluate(
        ({ warmupFrames: warm, sampleFrames: samples }) =>
          window.stageforgeProbe.measureFrames({ warmupFrames: warm, sampleFrames: samples, gpu: true }),
        { warmupFrames, sampleFrames },
      ) : undefined;
      out.push({ enabled, report, probe: report ? await waitForRenderedFrame(page) : rendered });
    }
  }
  return out;
};
const pairedDeltas = (samples) => samples
  .filter((_, i) => i % 2 === 0)
  .map((first, i) => {
    const second = samples[i * 2 + 1];
    const delta = first.report.cpuTotalMs.p50 - second.report.cpuTotalMs.p50;
    return first.enabled ? delta : -delta;
  });

test('Sprint 23A: look output desktop and phone CPU p50 budgets @serial-perf @phone-benchmark', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await openBloomDesktop(page);
  await page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.patchShowState({
      autoDirector: false, audioReactive: false, primaryColor: '#00d9ff', accentColor: '#ff2d86',
      colorSplitMode: 'solid',
      beamIntensity: 0.82, washIntensity: 0.72, blinderLevel: 0, strobeRate: 0,
      movementMode: 'manual', manualPan: 0, manualTilt: 0.42,
    });
  });
  await waitFrames(page, 4);
  const desktopPairs = await measurePairs(page, 3, 12, 36);
  const desktopOff = desktopPairs.filter((x) => !x.enabled).map((x) => x.report.cpuTotalMs.p50);
  const desktopOn = desktopPairs.filter((x) => x.enabled).map((x) => x.report.cpuTotalMs.p50);
  const desktopDelta = Number(computeMedian(pairedDeltas(desktopPairs)).toFixed(3));
  const desktopOffProbe = desktopPairs.find((x) => !x.enabled).probe;
  expect(desktopDelta).toBeLessThanOrEqual(0.10);

  // Release the high-tier desktop engine before opening a clean phone page so V8/WebGL teardown GC
  // from the 1280x720 desktop engine never fires mid-window under 4x phone CPU throttling.
  const context = page.context();
  await page.goto('about:blank');
  const phonePage = await context.newPage();
  let phone;
  try {
    await openBloomPhone(phonePage);
    phone = await runControlledPhoneBenchmark(phonePage, {
      name: 'sprint23a-look-output',
      budgetMs: 0.20,
      pairs: 4,
      aaPairs: 3,
      warmupFrames: 20,
      sampleFrames: 90,
      testInfo,
      applySetting: applyLookOutputSetting,
      assertPath: (enabled, probe) => {
        if (probe.lookOutput?.enabled !== enabled) {
          throw new Error(`Expected lookOutput.enabled=${String(enabled)}, got ${String(probe.lookOutput?.enabled)}`);
        }
        if (!probe.bloomAllocated || !probe.bloomActive) {
          throw new Error(`Expected bloomAllocated and bloomActive on low-tier lookOutput=${String(enabled)}`);
        }
        if (enabled) {
          if (probe.lookOutput.reducedReason !== 'low-tier' || probe.bloomScale !== 0.5) {
            throw new Error(
              `Expected low-tier reduced lookOutput path (reducedReason="low-tier", bloomScale=0.5), got reducedReason=${String(probe.lookOutput.reducedReason)}, bloomScale=${String(probe.bloomScale)}`,
            );
          }
        } else if (probe.lookOutput.reducedReason !== null || probe.bloomScale !== 1) {
          throw new Error(
            `Expected legacy lookOutput=false path (reducedReason=null, bloomScale=1), got reducedReason=${String(probe.lookOutput.reducedReason)}, bloomScale=${String(probe.bloomScale)}`,
          );
        }
        if (probe.resources?.lookOutputExtraGpuBytes !== 0) {
          throw new Error(`Expected 0 lookOutputExtraGpuBytes, got ${String(probe.resources?.lookOutputExtraGpuBytes)}`);
        }
      },
    });
  } finally {
    await phonePage.close().catch(() => {});
  }

  console.log('[SPRINT23A_BUDGET]', JSON.stringify({
    desktop: {
      offP50: desktopOff, onP50: desktopOn, deltaP50: desktopDelta,
      offP95: desktopPairs.filter((x) => !x.enabled).map((x) => x.report.cpuTotalMs.p95),
      onP95: desktopPairs.filter((x) => x.enabled).map((x) => x.report.cpuTotalMs.p95),
      offP99: desktopPairs.filter((x) => !x.enabled).map((x) => x.report.cpuTotalMs.p99),
      onP99: desktopPairs.filter((x) => x.enabled).map((x) => x.report.cpuTotalMs.p99),
      gpuOffP50: desktopPairs.filter((x) => !x.enabled).map((x) => x.report.gpuMs.p50),
      gpuOnP50: desktopPairs.filter((x) => x.enabled).map((x) => x.report.gpuMs.p50),
      debugRenderer: desktopOffProbe.debugRenderer,
    },
    phone: {
      classification: phone.classification,
      offP50: phone.offP50,
      onP50: phone.onP50,
      pairDeltasP50: phone.pairDeltasP50,
      deltaP50: phone.deltaP50,
      unpairedMedianDeltaP50: phone.unpairedMedianDeltaP50,
      aaDeltasP50: phone.aaDeltasP50,
      aaMedianAbsMs: phone.aaMedianAbsMs,
      aaMaxAbsMs: phone.aaMaxAbsMs,
      abMadMs: phone.abMadMs,
      noiseCeilingMs: phone.noiseCeilingMs,
      offP95: phone.offP95,
      onP95: phone.onP95,
      offP99: phone.offP99,
      onP99: phone.onP99,
      gpuOffP50: phone.gpuOffP50,
      gpuOnP50: phone.gpuOnP50,
      debugRenderer: phone.debugRenderer,
    },
  }));
  expect(phone.classification).toBe('passed');
  expect(phone.deltaP50).toBeLessThanOrEqual(0.20);
});

test('Sprint 23A: controlled intermediate colour bars decode video once on main and secondary walls while stills stay unchanged', async ({ page }) => {
  test.setTimeout(180_000);
  const [pngBytes, webmBytes] = await Promise.all([readFile(colourBarsPng), readFile(colourBarsWebm)]);
  await page.route('**/__sprint23-colour-bars.png', (route) => route.fulfill({
    status: 200, contentType: 'image/png', body: pngBytes,
  }));
  await page.route('**/__sprint23-colour-bars.webm', (route) => route.fulfill({
    status: 200, contentType: 'video/webm', body: webmBytes,
  }));
  await page.setViewportSize({ width: 960, height: 600 });
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.setSecondaryScreenStates)).toBe('function');
  await openAuthoredShow(page);

  const evidence = await page.evaluate(async () => {
    const p = window.stageforgeProbe;
    const nextFrames = async (n = 3) => {
      for (let i = 0; i < n; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    };
    const imageUrl = '/__sprint23-colour-bars.png';
    const videoUrl = '/__sprint23-colour-bars.webm';

    const decodeCapture = (url) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const cctx = c.getContext('2d');
        cctx.drawImage(img, 0, 0);
        resolve(cctx.getImageData(0, 0, c.width, c.height));
      };
      img.onerror = reject;
      img.src = url;
    });
    const maxDiff = (a, b, crop) => {
      let max = 0;
      const [x0, y0, x1, y1] = crop;
      for (let y = Math.floor(a.height * y0); y < Math.ceil(a.height * y1); y++) {
        for (let x = Math.floor(a.width * x0); x < Math.ceil(a.width * x1); x++) {
          const i = (y * a.width + x) * 4;
          max = Math.max(max, Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
        }
      }
      return max;
    };
    const meanError = (a, b, crop) => {
      let sum = 0, count = 0;
      const [x0, y0, x1, y1] = crop;
      for (let y = Math.floor(a.height * y0); y < Math.ceil(a.height * y1); y++) {
        for (let x = Math.floor(a.width * x0); x < Math.ceil(a.width * x1); x++) {
          const i = (y * a.width + x) * 4;
          const signal = Math.max(a.data[i], a.data[i + 1], a.data[i + 2], b.data[i], b.data[i + 1], b.data[i + 2]);
          if (signal < 8) continue;
          sum += Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
          count += 3;
        }
      }
      return sum / Math.max(1, count);
    };
    const prepareScene = () => {
      p.patchShowState({
        autoDirector: false, audioReactive: false, blackout: false, masterDimmer: 1,
        primaryColor: '#000000', accentColor: '#000000', beamIntensity: 0, washIntensity: 0,
        blinderLevel: 0, strobeRate: 0, bloomStrength: 0,
        laser: { enabled: false, intensity: 0, strobe: 0 },
      });
    };
    const captureMain = async (kind, url, enabled) => {
      p.setRenderSettings({ lookOutput: enabled, videoSrgbDecode: true, bloom: 'off', trueColour: false, reducedEffects: false });
      p.patchShowState({ led: { enabled: true, brightness: 1, visualMode: 'custom', customMediaUrl: url, customMediaType: kind } });
      if (kind === 'video') p.setPrimaryScreenTransport(true, 0);
      await new Promise((resolve) => setTimeout(resolve, kind === 'video' ? 500 : 180));
      await nextFrames(4);
      return decodeCapture(p.redrawAndCapture());
    };
    const captureSecondary = async (kind, url, enabled) => {
      p.setRenderSettings({ lookOutput: enabled, videoSrgbDecode: true, bloom: 'off', trueColour: false, reducedEffects: false });
      p.setSecondaryScreenStates({
        'side-led': { kind, name: `bars.${kind === 'video' ? 'webm' : 'png'}`, url, playing: kind === 'video', offsetSeconds: 0, brightness: 1 },
      });
      await new Promise((resolve) => setTimeout(resolve, kind === 'video' ? 500 : 180));
      await nextFrames(4);
      return decodeCapture(p.redrawAndCapture());
    };

    prepareScene();
    p.setCameraPose([0, 2.15, 0.2], [0, 2.15, -2.85]);
    const mainImageOff = await captureMain('image', imageUrl, false);
    const mainStillDiagOff = p.graphicsProbe().ledWalls.primaryVideoDecodeActive;
    const mainImageOn = await captureMain('image', imageUrl, true);
    const mainStillDiagOn = p.graphicsProbe().ledWalls.primaryVideoDecodeActive;
    const mainVideoOff = await captureMain('video', videoUrl, false);
    const mainVideoOn = await captureMain('video', videoUrl, true);
    const mainProbe = p.graphicsProbe();

    p.patchShowState({ led: { enabled: false, brightness: 0, visualMode: 'custom', customMediaUrl: null, customMediaType: null } });
    p.setCameraPose([4.25, 1.95, 0.0], [4.25, 1.95, -1.95]);
    const sideImageOff = await captureSecondary('image', imageUrl, false);
    const sideStillDiagOff = p.screens().find((s) => s.id === 'side-led');
    const sideImageOn = await captureSecondary('image', imageUrl, true);
    const sideStillDiagOn = p.screens().find((s) => s.id === 'side-led');
    const sideVideoOff = await captureSecondary('video', videoUrl, false);
    const sideVideoOn = await captureSecondary('video', videoUrl, true);
    const sideVideoDiagOn = p.screens().find((s) => s.id === 'side-led');

    const mainCrop = [0.18, 0.18, 0.82, 0.82];
    const sideCrop = [0.25, 0.16, 0.75, 0.84];
    const report = {
      fixture: 'FFmpeg smptebars 320x160: intermediate greys + 75% colour bars',
      main: {
        stillMaxLsb: maxDiff(mainImageOff, mainImageOn, mainCrop),
        stillMeanLsb: meanError(mainImageOff, mainImageOn, mainCrop),
        stillDecodeOff: mainStillDiagOff,
        stillDecodeOn: mainStillDiagOn,
        videoErrorOff: meanError(mainImageOn, mainVideoOff, mainCrop),
        videoErrorOn: meanError(mainImageOn, mainVideoOn, mainCrop),
        decodeMaterials: mainProbe.ledWalls.videoDecodeActiveMaterialCount,
        primaryDecode: mainProbe.ledWalls.primaryVideoDecodeActive,
      },
      secondary: {
        stillMaxLsb: maxDiff(sideImageOff, sideImageOn, sideCrop),
        stillMeanLsb: meanError(sideImageOff, sideImageOn, sideCrop),
        videoErrorOff: meanError(sideImageOn, sideVideoOff, sideCrop),
        videoErrorOn: meanError(sideImageOn, sideVideoOn, sideCrop),
        stillDecodeOff: sideStillDiagOff.videoSrgbDecode,
        stillDecodeOn: sideStillDiagOn.videoSrgbDecode,
        videoDecodeOn: sideVideoDiagOn.videoSrgbDecode,
        videoWidth: sideVideoDiagOn.width,
      },
    };
    return report;
  });

  console.log('[SPRINT23A_COLOUR_BARS]', JSON.stringify(evidence));
  // Canvas/WebGL readback can differ by a few isolated quantization steps across GPU backends.
  // The bounded mean error plus type-gated diagnostics prove stills never enter the video decode path;
  // an actual second sRGB decode shifts intermediate bars by tens of LSBs.
  expect(evidence.main.stillMaxLsb).toBeLessThanOrEqual(4);
  expect(evidence.main.stillMeanLsb).toBeLessThanOrEqual(2);
  expect(evidence.main.stillDecodeOff).toBe(false);
  expect(evidence.main.stillDecodeOn).toBe(false);
  expect(evidence.main.videoErrorOff).toBeGreaterThan(1);
  expect(evidence.main.videoErrorOn).toBeLessThan(evidence.main.videoErrorOff * 0.72);
  expect(evidence.main.primaryDecode).toBe(true);
  expect(evidence.main.decodeMaterials).toBeGreaterThanOrEqual(1);
  expect(evidence.secondary.stillMaxLsb).toBeLessThanOrEqual(4);
  expect(evidence.secondary.stillMeanLsb).toBeLessThanOrEqual(2);
  expect(evidence.secondary.videoErrorOff).toBeGreaterThan(1);
  expect(evidence.secondary.videoErrorOn).toBeLessThan(evidence.secondary.videoErrorOff * 0.72);
  expect(evidence.secondary.stillDecodeOff).toBe(false);
  expect(evidence.secondary.stillDecodeOn).toBe(false);
  expect(evidence.secondary.videoDecodeOn).toBe(true);
  expect(evidence.secondary.videoWidth).toBeGreaterThan(0);
});
