import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

const stats = page => page.evaluate(() => window.stageforgeProbe?.renderStats());
const gearPath = /\/models\/gear\/[^/?]+\.glb$/;

test('Signal Tower and Arena render the textured housings and keep their fixtures batched', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/THREE\.WebGLProgram/.test(message.text())) errors.push(message.text());
  });
  await page.goto('/?probe&no-sw');
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBeGreaterThan(0);
  await expect.poll(async () => (await stats(page)).batching.instances).toBeGreaterThan(300);

  await openLegacyArena(page);
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBeGreaterThan(0);
  const loaded = await stats(page);
  await page.evaluate(() => window.stageforgeProbe.rebuildRig());
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBe(loaded.gearMeshes);
  await expect.poll(async () => (await stats(page)).textures).toBe(loaded.textures);
  expect(errors).toEqual([]);
});

test('the Studio releases loaded gear and makes no gear requests during a WebXR lease', async ({ page }) => {
  await installFakeWebXr(page);
  const requests = [];
  page.on('request', request => {
    if (gearPath.test(new URL(request.url()).pathname)) requests.push(request.url());
  });
  await page.goto('/?probe&no-sw');
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBeGreaterThan(0);
  expect(requests.length).toBeGreaterThan(0);

  await page.getByTestId('webxr-enter').click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().phase)).toBe('active');
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBe(0);
  const xrRequests = requests.length;
  await page.evaluate(() => window.stageforgeProbe.rebuildRig());
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBe(0);
  expect(requests).toHaveLength(xrRequests);

  await page.getByTestId('webxr-exit').click();
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBeGreaterThan(0);
});
