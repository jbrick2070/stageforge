import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

const stats = page => page.evaluate(() => window.stageforgeProbe?.renderStats());
const renderedStats = page => page.evaluate(() => new Promise(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.stageforgeProbe.renderStats())));
}));
const gearPath = /\/models\/gear\/[^/?]+\.glb$/;

test('Signal Tower and Arena render the textured housings and keep their fixtures batched', async ({ page }) => {
  const errors = [];
  const models = new Set();
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (gearPath.test(path) && response.ok()) models.add(path.split('/').at(-1));
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/THREE\.WebGLProgram/.test(message.text())) errors.push(message.text());
  });
  await page.addInitScript(() => localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false })));
  await page.goto('/?probe&no-sw');
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBeGreaterThan(0);
  expect([...models]).toEqual(expect.arrayContaining([
    'prop-fx-atme.glb', 'prop-fx-zr45.glb', 'prop-fx-co2.glb', 'prop-fx-laser-club.glb',
    'prop-fx-bar-head.glb', 'prop-fx-bar-base.glb',
    'prop-line-array.glb', 'prop-subwoofer.glb', 'prop-wedge.glb', 'prop-dj-booth.glb',
    'prop-hoist.glb', 'prop-barricade.glb',
  ]));
  await expect.poll(async () => (await stats(page)).batching.instances).toBeGreaterThan(300);

  await openLegacyArena(page);
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBeGreaterThan(0);
  const loaded = await renderedStats(page);
  await page.evaluate(() => window.stageforgeProbe.rebuildRig());
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBe(loaded.gearMeshes);
  await expect.poll(async () => (await renderedStats(page)).textures).toBe(loaded.textures);
  expect(errors).toEqual([]);
});

test('opening Lagoon in Studio installs the castle, spire and fountain housings', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const assets = ['castle', 'spire', 'fountain'].map(id => page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith('/models/gear/prop-' + id + '.glb') && response.ok()));
  await page.getByTestId('show-files-open-lagoon-nocturne').click();
  await Promise.all(assets);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.name)).toBe('Lagoon Nocturne');
  await expect.poll(() => page.evaluate(() => {
    const scene = window.stageforgeProbe.getOfflineSessionHost().scene;
    return ['castle', 'spire', 'fountain'].every(id => scene.getObjectByName('Stock ' + id + ' housing'));
  })).toBe(true);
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

test('a pending gear response cannot install housings after entering WebXR', async ({ page }) => {
  await installFakeWebXr(page);
  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  await page.route(gearPath, async route => {
    await pending;
    await route.continue().catch(() => {});
  });
  const firstRequest = page.waitForRequest(gearPath);
  await page.goto('/?probe&no-sw');
  try {
    await firstRequest;
    expect((await stats(page)).gearMeshes).toBe(0);
    await page.getByTestId('webxr-enter').click();
    await page.getByTestId('webxr-warning-confirm').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().phase)).toBe('active');
  } finally {
    resume();
  }
  await page.unrouteAll({ behavior: 'wait' });
  expect((await renderedStats(page)).gearMeshes).toBe(0);
  await page.getByTestId('webxr-exit').click();
  await expect.poll(async () => (await stats(page))?.gearMeshes).toBeGreaterThan(0);
});
