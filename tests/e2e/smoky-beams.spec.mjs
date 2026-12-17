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

test('three-segment beam scatter matches the single-density answer for even smoke', async ({ page }) => {
  await page.addScriptTag({ content: harness });
  const cases = [];
  for (const density of [0.2, 0.7, 1.5]) {
    for (const length of [0.5, 3, 20]) cases.push({ density, length });
  }
  const values = await page.evaluate((inputs) => window.beamVolumeTest.sampleSegmented(inputs), cases);
  expect(values).toHaveLength(cases.length);
  for (const [i, { density, length }] of cases.entries()) {
    const [uniformValue, segmented] = values[i];
    expect(uniformValue, `uniform d=${density} L=${length}`).toBeGreaterThan(0);
    expect(Math.abs(segmented / uniformValue - 1), `segmented d=${density} L=${length}`).toBeLessThan(0.00002);
  }
});
