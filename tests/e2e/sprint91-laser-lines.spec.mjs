import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { compactSharedShaderSources } from '../../scripts/compact-shared-shaders.mjs';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

test('ILDA ribbon coverage conserves linear energy through fractional-pixel motion in each eye with and without MSAA', async ({ page }, testInfo) => {
  const built = await build({
    configFile: false,
    plugins: [compactSharedShaderSources()],
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: fileURLToPath(new URL('../support/laser-line-scene.mjs', import.meta.url)), name: 'laserLineTest', formats: ['iife'] },
    },
  });
  const errors = [];
  page.on('console', message => {
    if (/WebGLProgram|INVALID_OPERATION/.test(message.text())) errors.push(message.text());
  });
  await page.addScriptTag({ content: built[0].output[0].code });
  const measured = await page.evaluate(() => ({
    ...window.laserLineTest.sampleLaserLines(),
    procedural: window.laserLineTest.sampleProceduralRays(),
    directJoins: window.laserLineTest.sampleDirectJoins(),
  }));
  await testInfo.attach('line-energy', { body: JSON.stringify(measured, null, 2), contentType: 'application/json' });
  expect(errors).toEqual([]);
  expect(measured.resolvedSamples).toEqual([0, 4]);
  expect(measured.stereoDifferences.map(row => row.mismatchedChannels)).toEqual([0, 0]);
  for (const { name, duty, samples, periods, maxError } of measured.procedural) {
    expect(maxError, `${name}, duty ${duty}, ${samples}x MSAA, ${periods} periods`).toBeLessThan(0.00015);
  }
  for (const row of measured.result) {
    const label = `${row.name}, eye ${row.eye + 1}, ${row.samples}x MSAA`;
    expect(row.energyError, label).toBeLessThan(row.name === 'short cap' ? 0.10 : 0.04);
    expect(row.variation, label).toBeLessThan(0.05);
    expect(row.widthError, label).toBeLessThan(row.name === 'wide' ? 0.08 : 0.18);
    expect(row.capError, label).toBeLessThan(0.35);
    expect(row.missingSlices, label).toBe(0);
  }
  for (const row of measured.geometry) {
    const label = `eye ${row.eye + 1}, ${row.samples}x MSAA`;
    expect(row.crossingPeak, label).toBeGreaterThan(0.02);
    expect(row.crossingError, label).toBeLessThan(0.0001);
    expect(row.joinError, label).toBeLessThan(0.0001);
    expect(row.clippedEnergy, label).toBeGreaterThan(0.1);
    expect(row.clipDifference / row.clippedEnergy, label).toBeLessThan(0.01);
    expect(row.behindEnergy, label).toBe(0);
    expect(row.darkEnergy, label).toBe(0);
    expect(row.outsideEnergy, label).toBe(0);
  }
  for (const row of measured.directJoins) {
    const label = `canvas join at ${row.angle} radians and offset ${row.phase} px`;
    expect(row.peak, label).toBeGreaterThan(35);
    expect(row.maxDelta, label).toBeLessThanOrEqual(2);
  }
  for (const { eye, samples, near, points, crossing } of measured.nearFade) {
    for (const point of points) {
      const label = `eye ${eye + 1}, ${samples}x MSAA, near plane ${near} m, closest ${point.baselineDistance.toFixed(3)} m`;
      expect(point.reference, label).toBeGreaterThan(0.005);
      expect(Math.abs(point.current / point.reference - 1), label).toBeLessThan(0.005);
      expect(point.oldTrimFade, label).toBeLessThan(point.current * 0.15);
    }
    expect(Math.max(...crossing) / Math.min(...crossing) - 1).toBeLessThan(0.05);
  }
});

test('Studio stereo uses opted-in ribbons, hides the legacy fallback in WebXR, and restores it on exit', async ({ page }) => {
  await installFakeWebXr(page);
  await page.goto('/?probe&no-sw');
  await page.waitForFunction(() => window.stageforgeProbe?.webXr);
  await page.getByRole('button', { name: /^Cue 2, Laser Tunnel,/ }).first().click();
  await page.getByRole('button', { name: 'Lasers', exact: true }).click();
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setRenderSettings({ ildaScanEnergy: true });
    probe.patchShowState({
      autoDirector: false, audioReactive: false, blackout: false, masterDimmer: 1,
      laser: { enabled: true, strobe: 0, intensity: 1, rotation: 0, speed: 0 },
    });
  });
  const ilda = () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().ilda);
  await expect.poll(async () => (await ilda()).scanEnergy.ribbonProjectors).toBeGreaterThan(0);

  await page.getByTestId('webxr-enter').click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().lastViews)).toBe(2);
  await expect.poll(async () => (await ilda()).scanEnergy.ribbonProjectors).toBeGreaterThan(0);
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ ildaScanEnergy: false }));
  await expect.poll(async () => (await ilda()).activeProjectors).toBe(0);

  await page.getByTestId('webxr-exit').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().phase)).toBe('ready');
  await expect.poll(async () => (await ilda()).activeProjectors).toBeGreaterThan(0);
  expect((await ilda()).scanEnergy.ribbonProjectors).toBe(0);
});
