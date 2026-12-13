import { expect, test } from '@playwright/test';
import { playSynthDemo } from '../support/play-synth-demo.mjs';

test('Sprint 5: Integrated Concert Cutaway scene (all lanes), single haze owner, mirror ball + static probe, and blackout parity @safety', async ({ page }) => {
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

  // 1. Default Arena baseline on desktop Auto -> Balanced (Wave D3 DL3): device-local contact
  // grounding is active with 0 trim sheets and authoredEnabled=false; Performance disables it cleanly.
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().venueGrounding.contactShadows)).toBeGreaterThan(10);
  const base = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(base.venueGrounding.enabled).toBe(true);
  expect(base.venueGrounding.authoredEnabled).toBe(false);
  expect(base.venueGrounding.trimSheetsAllocated).toBe(false);
  expect(base.heightHaze.enabled).toBe(false);
  expect(base.heightHaze.singleHazeOwner).toBe(true);
  expect(base.atmosphere.sceneOwnsFog).toBe(true);
  expect(base.balladPhones.activeCount).toBe(0);
  expect(base.mirrorBall.active).toBe(false);

  // 2. Enable Integrated Concert Cutaway (all lanes simultaneously!).
  await page.evaluate(async () => {
    await window.stageforgeProbe.setGoboProjection(true, 4, 0.25);
    await window.stageforgeProbe.setOpticalSceneryPreset('integrated-cutaway');
    await window.stageforgeProbe.setVenueGroundingEnabled(true, true);
    window.stageforgeProbe.setHeightHazeEnabled(true);
    await window.stageforgeProbe.setBalladPhonesEnabled(true);
    await window.stageforgeProbe.setMirrorBallEnabled(true, { rpm: 1.5, aerialSparkleFan: true, staticProbe: true });
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const cutaway = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(cutaway.gobos.enabled).toBe(true);
  expect(cutaway.opticalScenery.active).toBe(true);
  expect(cutaway.venueGrounding.enabled).toBe(true);
  expect(cutaway.venueGrounding.contactShadows).toBeGreaterThan(10);
  expect(cutaway.venueGrounding.trimSheetsAllocated).toBe(true);
  expect(cutaway.heightHaze.enabled).toBe(true);
  expect(cutaway.heightHaze.singleHazeOwner).toBe(true);
  expect(cutaway.atmosphere.sceneOwnsFog).toBe(false);
  expect(cutaway.balladPhones.activeCount).toBeGreaterThan(0);
  expect(cutaway.mirrorBall.active).toBe(true);
  expect(cutaway.mirrorBall.sphereTriangles).toBe(1472);
  expect(cutaway.mirrorBall.facetCount).toBe(5038);
  expect(cutaway.mirrorBall.hasStaticCubemap).toBe(true);

  // 3. Walk-around FOH + stage-side + backstage viewpoints with all lanes active.
  for (const [pos, target] of [
    [[0, 3.2, 16], [0, 4.0, -1]],
    [[14, 4.5, 4], [0, 4.2, 0]],
    [[0, 3.8, -9], [0, 3.8, 3]],
  ]) {
    await page.evaluate(([p, t]) => window.stageforgeProbe.setCameraPose(p, t), [pos, target]);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  // 4. Hard blackout extinguishes EVERY emitter on the next frame!
  await page.getByRole('button', { name: 'Operator blackout hold', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().balladPhones.activeCount)).toBe(0);
  const bo = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(bo.glare.activeCount).toBe(0);
  expect(bo.multiCell.activeCount).toBe(0);
  expect(bo.opticalScenery.spillGain).toBe(0);
  expect(bo.balladPhones.activeCount).toBe(0);
  expect(bo.mirrorBall.activeBeamCount).toBe(0);
  expect(bo.tungsten.luminance).toBe(0);

  // 5. Clean disable restores standard FogExp2 and releases lazy textures cleanly.
  await page.evaluate(async () => {
    window.stageforgeProbe.setHeightHazeEnabled(false);
    await window.stageforgeProbe.setVenueGroundingEnabled(false, false);
    await window.stageforgeProbe.setBalladPhonesEnabled(false);
    await window.stageforgeProbe.setMirrorBallEnabled(false);
    await window.stageforgeProbe.setOpticalSceneryPreset('none');
    await window.stageforgeProbe.setGoboProjection(false);
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const restored = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(restored.atmosphere.sceneOwnsFog).toBe(true);
  expect(restored.venueGrounding.trimSheetsAllocated).toBe(false);
  expect(restored.mirrorBall.active).toBe(false);

  expect(glErrors).toEqual([]);
});
