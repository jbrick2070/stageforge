import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { detailedHumanShow } from '../fixtures/detailed-human-show.mjs';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const readCrowd = page => page.evaluate(() => window.stageforgeProbe.crowd());
const detail = async page => (await readCrowd(page)).detailedHumans;
const matrices = page => page.evaluate(() => window.stageforgeProbe.detailedHumanMatrices());
const frames = (page, count = 3) => page.evaluate(async count => {
  for (let frame = 0; frame < count; frame++) await new Promise(requestAnimationFrame);
}, count);
const settled = page => expect.poll(async () => {
  const state = await detail(page);
  return state.promoted > 0 && Object.values(state.versions).every(status => status !== 'loading');
}).toBe(true);

async function openFixture(page) {
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.crowd)).toBe('function');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'detailed-human.stageforge.show.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(await detailedHumanShow())),
  });
  await expect(files).toBeHidden();
  await expect.poll(async () => (await readCrowd(page)).count).toBe(16);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 2.5, 11.4], [0, 1, 16]));
}

async function stageExport(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const download = page.waitForEvent('download');
  await files.getByRole('button', { name: '3D scene GLB' }).click();
  const bytes = await readFile(await (await download).path());
  await files.getByRole('button', { name: 'Close Show files' }).click();
  return bytes;
}

test('real GLBs replace eligible slots, preserve export and phones, and release GPU memory', async ({ page }, info) => {
  test.setTimeout(120_000);
  const assetRequests = [];
  const errors = [];
  page.on('request', request => {
    if (request.url().includes('/models/humans/')) assetRequests.push(request.url());
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/Detailed human asset|THREE\.WebGLProgram/i.test(message.text())) errors.push(message.text());
  });
  await openFixture(page);
  const toggle = page.getByTestId('display-settings-toggle');
  const checkbox = page.getByTestId('render-detailed-humans-checkbox');
  const graphics = () => page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect((await graphics()).stats.tier).toBe('high');
  if (/swiftshader|llvmpipe|softpipe|software|swrast|lavapipe|warp|basic render/i.test((await graphics()).debugRenderer)) {
    await toggle.click();
    await expect(checkbox).toBeDisabled();
    await expect(checkbox).not.toBeChecked();
    expect(assetRequests).toEqual([]);
    expect((await detail(page)).fallback).toEqual({ tier: 16 });
    await toggle.click();
  }
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setRenderSettings({ detailedHumans: false });
    probe.setCrowdPoseFrozen(true);
  });
  await frames(page);
  const exportOff = await stageExport(page);
  const memory = () => page.evaluate(() => {
    const { geometries, textures } = window.stageforgeProbe.renderStats();
    return { geometries, textures };
  });
  await frames(page);
  const baseline = await memory();
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.allowDetailedHumansOnSoftware(true);
    probe.setRenderSettings({ detailedHumans: true });
  });
  await settled(page);
  const crowd = await readCrowd(page);
  const state = crowd.detailedHumans;
  const eligibility = crowd.transforms.filter(person => person.modelId === 'stageforge-human-v1' && !person.phone);
  expect(state.promoted).toBe(eligibility.length);
  expect(state.promoted + Object.values(state.fallback).reduce((sum, count) => sum + count, 0)).toBe(crowd.count);
  expect(crowd.phoneMatricesShared).toBe(true);
  expect(crowd.phones).toBeGreaterThan(0);
  expect(state.lighting.active).toBe(true);
  await expect.poll(async () => (await detail(page)).lighting.lights.some(light => light.color.some(value => value > 0))).toBe(true);
  const hidden = await matrices(page);
  expect(hidden.hiddenProcedural.sort()).toEqual(hidden.detailed.map(item => item.id).sort());
  expect(new Set(hidden.hiddenProcedural).size).toBe(state.promoted);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 3, -17], [0, 1, 16]));
  await expect.poll(async () => (await detail(page)).promotions.filter(person => person.lod === 'far').length)
    .toBe(state.promoted);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 2.5, 11.4], [0, 1, 16]));
  await expect.poll(async () => (await detail(page)).promotions.filter(person => person.lod === 'near').length)
    .toBe(state.promoted);
  expect((await stageExport(page)).equals(exportOff)).toBe(true);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  expect(assetRequests.every(url => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
  await info.attach('Detailed fixture budgets', {
    body: JSON.stringify({ renderer: (await graphics()).debugRenderer, state }), contentType: 'application/json',
  });

  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setCrowdPoseFrozen(false);
    probe.setPrefersReducedMotion(true);
  });
  await frames(page);
  const still = (await matrices(page)).detailed;
  await frames(page);
  expect((await matrices(page)).detailed).toEqual(still);
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setPrefersReducedMotion(false);
    probe.setRenderSettings({ reducedEffects: true });
    probe.patchShowState({ blackout: true });
  });
  await expect.poll(async () => (await detail(page)).lighting.lights.every(light => light.color.every(value => value === 0))).toBe(true);
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.patchShowState({ blackout: false });
    probe.setRenderSettings({ reducedEffects: false });
  });
  await frames(page);
  const preRestore = await memory();
  await page.evaluate(() => window.stageforgeProbe.simulateContextLoss(true));
  await page.evaluate(() => window.stageforgeProbe.simulateContextLoss(false));
  await expect.poll(memory).toEqual(preRestore);
  expect((await detail(page)).lighting.active).toBe(true);

  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: false }));
    await frames(page);
    expect((await matrices(page)).hiddenProcedural).toEqual([]);
    await expect.poll(memory).toEqual(baseline);
    await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: true }));
    await settled(page);
  }
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.stageforgeProbe.rebuildRig());
    await settled(page);
  }
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: false }));
  await frames(page);
  await expect.poll(memory).toEqual(baseline);
  expect(errors).toEqual([]);
});

test('a missing or corrupt GLB warns once and the other variants still render', async ({ page }) => {
  const errors = new Map();
  page.on('console', message => {
    const match = /^Detailed human asset (\S+) is (?:missing|invalid)/.exec(message.text());
    if (match) errors.set(match[1], (errors.get(match[1]) ?? 0) + 1);
  });
  await page.route('**/models/humans/*-far.glb', route => route.fulfill({ status: 404 }));
  await page.route('**/models/humans/jacket-relaxed-near.glb', async route => {
    const response = await route.fetch();
    const body = await response.body();
    body[body.length - 1] ^= 1;
    await route.fulfill({ response, body });
  });
  await openFixture(page);
  await page.evaluate(() => window.stageforgeProbe.allowDetailedHumansOnSoftware(true));
  await settled(page);
  await expect(page.getByTestId('detailed-humans-warning')).toBeVisible();
  const state = await detail(page);
  expect(Object.values(state.versions)).toContain('missing');
  expect(state.versions['jacket-relaxed-near']).toBe('invalid');
  expect(state.promoted).toBeLessThan(15);
  expect(state.fallback).toHaveProperty('asset-missing');
  expect([...errors.values()].every(count => count === 1)).toBe(true);
});

test('an XR lease releases detailed batches and restores the saved desktop preference', async ({ page }) => {
  await installFakeWebXr(page);
  await openFixture(page);
  await page.evaluate(() => window.stageforgeProbe.allowDetailedHumansOnSoftware(true));
  await settled(page);
  await page.getByTestId('webxr-enter').click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(async () => (await detail(page)).suppression).toBe('xr');
  expect(await detail(page)).toMatchObject({ requested: true, promoted: 0, fallback: { xr: 16 }, textureBytes: 0 });
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  await page.getByTestId('webxr-exit').click();
  await settled(page);
  await page.getByTestId('display-settings-toggle').click();
  await expect(page.getByTestId('render-detailed-humans-checkbox')).toBeChecked();
});
