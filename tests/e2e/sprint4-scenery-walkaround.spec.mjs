import { expect, test } from '@playwright/test';
import { playSynthDemo } from '../support/play-synth-demo.mjs';

test('Sprint 4: curved/mesh LED architecture, 4x2 deck spill, scrims, velvet drapes, walk-around & blackout parity @safety', async ({ page }) => {
  const glErrors = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' || /THREE\.WebGLProgram/i.test(text)) glErrors.push(text);
  });
  page.on('pageerror', (err) => glErrors.push(err.message));

  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe)).toBe('function');
  await playSynthDemo(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  // 1. Default Arena baseline: opticalScenery is 'none' (0 scenery meshes, 0 velvet texture).
  const initial = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().opticalScenery);
  expect(initial.active).toBe(false);
  expect(initial.velvetTextureAllocated).toBe(false);
  expect(initial.ledSurfaceCount).toBe(0);

  // 2. Activate integrated-cutaway (concave arc + transparent Vanish mesh + overhead ribbon + silver gauze + velvet legs + cyc + 4x2 spill + skirt).
  await page.evaluate(async () => {
    await window.stageforgeProbe.setOpticalSceneryPreset('integrated-cutaway');
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const active = await page.evaluate(() => ({
    scenery: window.stageforgeProbe.graphicsProbe().opticalScenery,
    rs: window.stageforgeProbe.renderStats(),
  }));
  expect(active.scenery.active).toBe(true);
  expect(active.scenery.ledSurfaceCount).toBe(3);
  expect(active.scenery.scrimCount).toBe(1);
  expect(active.scenery.velvetCount).toBe(3);
  expect(active.scenery.hasCyclorama).toBe(true);
  expect(active.scenery.hasPerimeterSkirt).toBe(true);
  expect(active.scenery.velvetTextureAllocated).toBe(true);
  expect(active.scenery.spillGain).toBeGreaterThan(0);

  // 3. Walk-around viewpoints: front, side, rear backstage (zero shader/WebGL errors).
  for (const [pos, target] of [
    [[0, 3.2, 16], [0, 3.8, -2]],
    [[14, 4.5, 4], [0, 3.8, 0]],
    [[0, 3.5, -10], [0, 3.5, 4]],
  ]) {
    await page.evaluate(([p, t]) => window.stageforgeProbe.setCameraPose(p, t), [pos, target]);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  // 4. Hard blackout immediately extinguishes 4x2 LED spill, perimeter skirt, glare & multi-cell faces.
  await page.getByRole('button', { name: 'Operator blackout hold', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().opticalScenery.spillGain)).toBe(0);
  const bo = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(bo.opticalScenery.spillSource).toBe('blackout');
  expect(bo.glare.activeCount).toBe(0);

  // 5. Switch through Detroit act presets and back to 'none' (releases velvet texture cleanly).
  for (const preset of ['fox-theatre', 'russell-warehouse', 'standrews-club', 'hart-plaza', 'signal-tower', 'none']) {
    await page.evaluate(async (p) => window.stageforgeProbe.setOpticalSceneryPreset(p), preset);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
  const afterNone = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().opticalScenery);
  expect(afterNone.active).toBe(false);
  expect(afterNone.velvetTextureAllocated).toBe(false);

  expect(glErrors).toEqual([]);
});
