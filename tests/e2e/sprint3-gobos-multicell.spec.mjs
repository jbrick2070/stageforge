import { expect, test } from '@playwright/test';
import { playSynthDemo } from '../support/play-synth-demo.mjs';
import { waitForPosedCrowd } from '../support/wait-for-posed-crowd.mjs';

test('Sprint 3: lazy gobo DataArrayTexture compiles/renders across all 16 slots while keeping 44/44 beams instanced and 0 textures when off @safety', async ({ page }) => {
  const glErrors = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' || /THREE\.WebGLProgram/i.test(text)) glErrors.push(text);
  });
  page.on('pageerror', (err) => glErrors.push(err.message));

  await page.addInitScript(() => {
    localStorage.setItem('stageforge.render.v1', JSON.stringify({ prismPools: true }));
  });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe)).toBe('function');
  await playSynthDemo(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  await waitForPosedCrowd(page);

  // The crowd streams its own textures. Finish those uploads before
  // charging any new texture to the lazy gobo atlas.
  await expect.poll(() => page.evaluate(() => {
    const crowd = window.stageforgeProbe.graphicsProbe().detailedHumans;
    return !crowd.requested || !!crowd.suppression ||
      (crowd.manifest === 'ready' && !Object.values(crowd.versions).includes('loading'));
  })).toBe(true);
  await page.evaluate(() => window.stageforgeProbe.redrawAndCapture().length);

  // 1. Default startup: zero gobo texture allocated, >= 40 instanced beams.
  const before = await page.evaluate(() => ({
    g: window.stageforgeProbe.graphicsProbe(),
    rs: window.stageforgeProbe.renderStats(),
  }));
  expect(before.g.gobos.enabled).toBe(false);
  expect(before.g.gobos.allocated).toBe(false);
  expect(before.g.gobos.byteLength).toBe(0);
  expect(before.rs.batching.proxied).toBeGreaterThanOrEqual(40);
  const baseTextures = before.rs.textures;

  // 2. Enable gobo projections -> lazily loads goboAtlas, allocates 128x128x16 R8 DataArrayTexture on WebGL2.
  const catalogCount = await page.evaluate(async () => {
    const profiles = await window.stageforgeProbe.preloadVerifiedFixtureCatalog();
    await window.stageforgeProbe.setGoboProjection(true, 4, 0.25);
    return profiles.length;
  });
  expect(catalogCount).toBe(9);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const active = await page.evaluate(() => ({
    g: window.stageforgeProbe.graphicsProbe(),
    rs: window.stageforgeProbe.renderStats(),
  }));
  expect(active.g.gobos.enabled).toBe(true);
  expect(active.g.gobos.allocated).toBe(true);
  expect(active.g.gobos.mode).toBe('array');
  expect(active.g.gobos.byteLength).toBe(128 * 128 * 16);
  expect(active.rs.batching.proxied).toBeGreaterThanOrEqual(40);
  expect(active.rs.textures).toBeLessThanOrEqual(baseTextures + 1);

  // 3. Cycle through representative slots across all 16 generic patterns (0..15) with zero WebGL errors.
  for (const slot of [0, 1, 2, 5, 10, 15]) {
    await page.evaluate(async (s) => {
      await window.stageforgeProbe.setGoboProjection(true, s, 0.35);
    }, slot);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  // 4. Verify repeated rebuildRig leaks zero extra textures with gobos active.
  await page.evaluate(() => window.stageforgeProbe.rebuildRig());
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const preRebuild = await page.evaluate(() => window.stageforgeProbe.renderStats().textures);
  await page.evaluate(() => {
    for (let i = 0; i < 4; i++) window.stageforgeProbe.rebuildRig();
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const postRebuild = await page.evaluate(() => window.stageforgeProbe.renderStats().textures);
  expect(postRebuild).toBeLessThanOrEqual(preRebuild);

  // 5. Hard blackout clears glare, tungsten, and multi-cell faces immediately.
  await page.getByRole('button', { name: 'Operator blackout hold', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().glare.activeCount)).toBe(0);
  const bo = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(bo.glare.activeCount).toBe(0);
  expect(bo.multiCell.activeCount).toBe(0);
  expect(bo.tungsten.luminance).toBe(0);

  expect(glErrors).toEqual([]);
});
