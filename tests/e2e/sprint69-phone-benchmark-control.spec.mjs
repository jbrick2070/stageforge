import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';
import {
  PhoneBenchmarkRegressionError,
  runControlledPhoneBenchmark,
  waitForRenderedFrame,
} from '../support/phone-perf-benchmark.mjs';
import { playSynthDemo } from '../support/play-synth-demo.mjs';

test('Sprint 69: deliberately expensive positive control fails controlled phone CPU benchmark @serial-perf @phone-benchmark', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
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
      autoDirector: false,
      audioReactive: false,
      blackout: false,
      masterDimmer: 1,
      bloomStrength: 0.38,
      primaryColor: '#00d9ff',
      accentColor: '#ff2d86',
      beamIntensity: 0.82,
      washIntensity: 0.72,
      blinderLevel: 0,
      strobeRate: 0,
      movementMode: 'manual',
      manualPan: 0,
      manualTilt: 0.42,
      led: { enabled: true, brightness: 0.72, visualMode: 'custom', customMediaUrl: null, customMediaType: null, speed: 0 },
      laser: { enabled: false, intensity: 0, strobe: 0 },
    });
    p.stepAndReadLuminance(220);
    p.stepAndReadLuminance(220);
  });
  await waitForRenderedFrame(page);

  // Inject a deterministic 6 ms wall-clock spin inside WebGL2 gl.clear (at most once per rAF tick)
  // when the positive-control "on" setting is active so the cost lands inside StageEngine's timed
  // renderSubmitMs -> cpuTotalMs window without modifying StageEngine.ts.
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
    if (!gl) throw new Error('Expected active WebGL context on canvas.');
    const originalClear = gl.clear;
    let lastSpunSeq = -1;
    window.__sfPositiveControlSpinMs = 0;
    gl.clear = function wrappedClear(mask) {
      const spinMs = Number(window.__sfPositiveControlSpinMs) || 0;
      if (spinMs > 0) {
        // `controlLoopSeq` increments once per frame immediately before `renderViewport()`,
        // guaranteeing this spin runs at most once per rendered frame regardless of pass count or CPU throttle.
        const seq = window.stageforgeProbe?.controlLoopHealth?.().seq ?? -1;
        if (seq !== lastSpunSeq) {
          lastSpunSeq = seq;
          const start = performance.now();
          while (performance.now() - start < spinMs) {
            // Intentional positive-control CPU load inside the timed frame render.
          }
        }
      }
      return originalClear.call(this, mask);
    };
    window.__sfRestorePositiveControl = () => {
      window.__sfPositiveControlSpinMs = 0;
      gl.clear = originalClear;
      delete window.__sfRestorePositiveControl;
    };
  });

  let caught = null;
  try {
    await runControlledPhoneBenchmark(page, {
      name: 'sprint69-positive-control',
      budgetMs: 0.20,
      pairs: 3,
      aaPairs: 3,
      warmupFrames: 10,
      sampleFrames: 40,
      testInfo,
      applySetting: async (targetPage, enabled) => {
        await targetPage.evaluate((on) => {
          window.__sfPositiveControlSpinMs = on ? 6 : 0;
        }, enabled);
      },
    });
  } catch (error) {
    caught = error;
  } finally {
    await page.evaluate(() => window.__sfRestorePositiveControl?.()).catch(() => {});
  }

  console.log('[SPRINT69_POSITIVE_CONTROL]', JSON.stringify({
    errorName: caught?.name ?? null,
    message: caught?.message ?? null,
    classification: caught?.evidence?.classification ?? null,
    inconclusiveReason: caught?.evidence?.inconclusiveReason ?? null,
    budgetMs: caught?.evidence?.budgetMs ?? null,
    deltaP50: caught?.evidence?.deltaP50 ?? null,
    pairDeltasP50: caught?.evidence?.pairDeltasP50 ?? null,
    aaDeltasP50: caught?.evidence?.aaDeltasP50 ?? null,
    aaMedianAbsMs: caught?.evidence?.aaMedianAbsMs ?? null,
    abMadMs: caught?.evidence?.abMadMs ?? null,
    regressionClearThresholdMs: caught?.evidence?.regressionClearThresholdMs ?? null,
  }));
  expect(caught).toBeInstanceOf(PhoneBenchmarkRegressionError);
  expect(caught.classification).toBe('failed');
  expect(caught.evidence.classification).toBe('failed');
  expect(caught.evidence.deltaP50).toBeGreaterThan(0.20);
  expect(caught.evidence.deltaP50).toBeGreaterThan(caught.evidence.regressionClearThresholdMs);
});
