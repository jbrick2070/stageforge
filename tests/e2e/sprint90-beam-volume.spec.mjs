import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { compactSharedShaderSources } from '../../scripts/compact-shared-shaders.mjs';

let harness;
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    plugins: [compactSharedShaderSources()],
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: fileURLToPath(new URL('../support/beam-volume-scene.mjs', import.meta.url)), name: 'beamVolumeTest', formats: ['iife'] },
    },
  });
  harness = result[0].output[0].code;
});

test('beam interval GLSL agrees with analytic world distances and uniform-haze transmission', async ({ page }) => {
  await page.addScriptTag({ content: harness });
  const cylinder = [1, 1, 5];
  const taper = [0.5, 1.5, 5];
  const inputs = [
    { name: 'cylinder side', origin: [3, 2, 0], direction: [-1, 0, 0], shape: cylinder, distance: [2, 4], density: 0.8, length: 2 },
    { name: 'lens cap to far cap', origin: [0, -2, 0], direction: [0, 1, 0], shape: taper, distance: [2, 7] },
    { name: 'far cap to lens cap', origin: [0, 8, 0], direction: [0, -1, 0], shape: taper, distance: [3, 8] },
    { name: 'axial miss', origin: [1.501, -2, 0], direction: [0, 1, 0], shape: taper, distance: [0, 0] },
    { name: 'already inside', origin: [0, 2, 0], direction: [1, 0, 0], shape: cylinder, distance: [0, 1] },
    { name: 'near plane crosses shaft', origin: [3, 2, 0], direction: [-1, 0, 0], shape: cylinder, clipRange: [3.3, 50], distance: [3.3, 4] },
    { name: 'near plane beyond shaft', origin: [3, 2, 0], direction: [-1, 0, 0], shape: cylinder, clipRange: [4.1, 50], distance: [0, 0] },
    { name: 'nearly linear taper', origin: [1, 0, 0], direction: [-0.20000001, 1, 0], shape: taper, distance: [0.5 / 0.40000001, 5] },
    { name: 'parallel to wall, inside', origin: [0.3, 0, 0], direction: [0.2, 1, 0], shape: taper, distance: [0, 5] },
    { name: 'nonuniform transform', origin: [0, 2, 3], direction: [0, 0, -0.5], shape: cylinder, distance: [4, 8] },
    { name: 'tangent', origin: [3, 2, 1], direction: [-1, 0, 0], shape: cylinder, distance: [0, 0] },
    { name: 'grazing chord', origin: [3, 2, 0.9999999], direction: [-1, 0, 0], shape: cylinder,
      distance: [3 - Math.sqrt(1 - 0.9999999 ** 2), 3 + Math.sqrt(1 - 0.9999999 ** 2)], tolerance: 0.001, length: 1e-9, density: 0.03 },
    { name: 'zero haze', origin: [0, 0, 0], direction: [0, 1, 0], shape: taper, distance: [0, 5], density: 0, length: 5 },
  ].map(input => ({ clipRange: [0, 50], density: 0.7, length: 3, tolerance: 0.0002, ...input }));
  const values = await page.evaluate(inputs => window.beamVolumeTest.sampleShader(inputs), inputs);
  for (const [i, input] of inputs.entries()) {
    const [entry, exit, integral, transmission] = values[i];
    expect(Math.abs(entry - input.distance[0]), `${input.name} entry`).toBeLessThan(input.tolerance);
    expect(Math.abs(exit - input.distance[1]), `${input.name} exit`).toBeLessThan(input.tolerance);
    const opticalDepth = 0.18 * input.density * input.length;
    const expected = -Math.expm1(-opticalDepth) / 0.18;
    if (expected === 0) expect(integral).toBe(0);
    else expect(Math.abs(integral / expected - 1), `${input.name} integrated scatter`).toBeLessThan(0.00002);
    expect(Math.abs(transmission - Math.exp(-opticalDepth)), `${input.name} transmission`).toBeLessThan(0.000001);
  }
});

test('closed proxy covers axial, inside and clipped rays once while retaining depth and direct fallback', async ({ page }, testInfo) => {
  await page.addScriptTag({ content: harness });
  const observed = await page.evaluate(() => window.beamVolumeTest.renderShafts());
  await testInfo.attach('beam-samples', { body: JSON.stringify(observed, null, 2), contentType: 'application/json' });
  expect(observed.side[0]).toBeGreaterThan(0.02);
  expect(observed.sideChange).toBeGreaterThan(0.005);
  expect(observed.axial[0]).toBeGreaterThan(0.02);
  expect(observed.axialLegacy[0]).toBe(0);
  expect(observed.dry[0]).toBe(0);
  expect(observed.inside[0]).toBeGreaterThan(0.005);
  expect(observed.clip[0]).toBeGreaterThan(0.005);
  expect(observed.batchError).toBeLessThan(0.00002);
  expect(observed.prismChange).toBeGreaterThan(0.005);
  expect(observed.prismBatchError).toBeLessThan(0.00002);
  expect(observed.crossingError).toBeLessThan(0.00002);
  expect(observed.crossingGreen).toBeGreaterThan(0.005);
  expect(observed.crossingGreen).toBeCloseTo(observed.secondGreen, 5);
  expect(observed.blocked[0]).toBeGreaterThan(0.005);
  expect(observed.blockedCenterError).toBe(0);
  expect(observed.directError).toBeLessThanOrEqual(1);
  expect(observed.batchKeyStable).toBe(true);
  expect(observed.scrimError).toBe(0);
  expect(observed.rectangularError).toBe(0);
  expect(observed.zoomChange).toBeGreaterThan(0.02);
  expect(observed.zoomBatchError).toBeLessThan(0.00002);
  expect(observed.draws).toEqual([1, 1, 1, 1]);
  expect(observed.disabledAfterPass).toBe(true);
  expect(observed.released).toBe(true);
  expect(observed.reopenedError).toBe(0);
  expect(Math.min(...observed.sweep)).toBeGreaterThan(0.005);
  const steps = observed.sweep.slice(1).map((value, i) => Math.abs(value - observed.sweep[i]));
  expect(Math.max(...steps)).toBeLessThan(0.015);
  const depthSteps = observed.depthSweep.slice(1).map((value, i) => Math.abs(value - observed.depthSweep[i]));
  expect(Math.max(...depthSteps)).toBeLessThan(0.015);
  expect(observed.depthSweep.at(-1)).toBeCloseTo(observed.side[0], 5);
});

test('head-on single scattering projects gobos in both atlas modes and through instancing', async ({ page }) => {
  await page.addScriptTag({ content: harness });
  for (const mode of ['array', 'packed']) {
    const observed = await page.evaluate(mode => window.beamVolumeTest.renderShafts(mode), mode);
    expect(observed.mode).toBe(mode);
    expect(observed.change).toBeGreaterThan(0.005);
    expect(observed.batchError).toBeLessThan(0.00002);
  }
});

test('side-view gobo rings match ray-interval projection in both atlases and sample tiers', async ({ page }, testInfo) => {
  await page.addScriptTag({ content: harness });
  const results = [];
  for (const mode of ['array', 'packed']) {
    for (const steps of [2, 4]) {
      const { image, ...observed } = await page.evaluate(([mode, steps]) => window.beamVolumeTest.renderShafts(mode, steps), [mode, steps]);
      await testInfo.attach(`side-ring-${mode}-${steps}`, { body: Buffer.from(image, 'base64'), contentType: 'image/png' });
      results.push({ mode, steps, ...observed });
    }
  }
  await testInfo.attach('ring-reference', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  for (const { mode, steps, samples, batchError } of results) {
    const error = key => samples.reduce((sum, p) => sum + Math.abs(p.observed - p[key]), 0) / samples.length;
    expect(batchError).toBeLessThan(0.00002);
    expect(error('multiple'), `${mode} atlas, ${steps} ray samples`).toBeLessThan(0.015);
    expect(error('midpoint'), `${mode} atlas, ${steps} ray samples versus the midpoint`).toBeGreaterThan(0.2);
  }
});

test('Cinematic section cuts keep the surviving shaft lit before and after interval rendering', async ({ page }) => {
  await page.addScriptTag({ content: harness });
  const observed = await page.evaluate(() => window.beamVolumeTest.renderShafts(undefined, 'section'));
  expect(observed.firstSectionHook).toBe(false);
  expect(observed.normalHook).toBe(true);
  expect(observed.before).toBeGreaterThan(10);
  expect(observed.after).toBeGreaterThan(10);
  expect(observed.initialError).toBe(0);
  expect(observed.returnError).toBe(0);
  expect(observed.geometryRestored).toBe(true);
  expect(observed.shapeDisabled).toBe(true);
});

test('Cinematic draws only asynchronously prepared interval variants across renderer and fixture transitions', async ({ page }, testInfo) => {
  await page.addScriptTag({ content: harness });
  const observed = await page.evaluate(() => window.beamVolumeTest.renderShafts(undefined, 'precompile'));
  await testInfo.attach('shader-transition', { body: JSON.stringify(observed, null, 2), contentType: 'application/json' });
  expect(observed.gatedCompiles).toBe(0);
  for (const key of ['low', 'ortho', 'xr', 'waiting', 'scrim', 'dry', 'changedGeometry', 'changedMaterial', 'nextPending', 'exited', 'reentered']) {
    expect(observed[key], key).toEqual(['legacy']);
  }
  expect(observed.first.draws).toEqual(['legacy']);
  expect(observed.activated.draws).toEqual([true]);
  expect(observed.first.batchDraws).toEqual(['legacy']);
  expect(observed.batchWaiting).toEqual(['legacy']);
  expect(observed.activated.batchDraws).toEqual([true]);
  expect(observed.steadyBatch).toEqual(Array.from({ length: 12 }, () => [true]));
  expect(observed.steadyCompiles).toBe(1);
  expect(observed.batchVersionDelta).toBe(0);
  for (const key of ['wet', 'nextActive', 'reenabled']) expect(observed[key], key).toEqual([true]);
  expect(observed.restored).toBe(true);
  expect(observed.submittedTargets).toEqual([true, true, true, true]);
});

test('hung tapered shafts retain individual and instanced interval coverage', async ({ page }) => {
  await page.addScriptTag({ content: harness });
  const observed = await page.evaluate(() => window.beamVolumeTest.renderShafts(undefined, 'hung'));
  expect(observed.lit).toBeGreaterThan(0.02);
  expect(observed.batchError).toBeLessThan(0.00002);
});

test('stale splitter membership cannot prepare or draw disposed batches or detached nested beams', async ({ page }) => {
  await page.addScriptTag({ content: harness });
  const observed = await page.evaluate(() => window.beamVolumeTest.renderShafts(undefined, 'stale'));
  expect(observed.allocated).toBe(2);
  expect(observed.beamStillParented).toBe(true);
  expect(observed.detachedWasSwapped).toBe(false);
  expect(observed.staleCompile).toBe(false);
  expect(observed.coversAfterStaleList).toBe(0);
  expect(observed.hooksAfterStaleList).toBe(0);
  expect(observed.disposedMaterialRehooked).toBe(false);
});

test('coverage keeps live instance buffers on quality exit and frees them with an undrawn source', async ({ page }) => {
  await page.addScriptTag({ content: harness });
  const observed = await page.evaluate(() => window.beamVolumeTest.renderShafts(undefined, 'buffers'));
  expect(observed.sharedBuffers).toBeGreaterThan(0);
  expect(observed.deletedOnQualityExit).toBe(0);
  expect(observed.restoredError).toBe(0);
  expect(observed.deletedOnSourceDispose).toBe(observed.sharedBuffers);
});
