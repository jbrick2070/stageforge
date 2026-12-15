import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { ADDITIONAL_CROWD_CHARACTER_IDS } from '../../src/data/crowdCharacterIds.ts';
import { detailedHumanShow } from '../fixtures/detailed-human-show.mjs';
import { installFakeWebXr } from '../support/fake-webxr.mjs';
import { openDesigner } from '../support/stage-designer.mjs';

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

async function openFixture(page, show) {
  const fixture = show ?? await detailedHumanShow();
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.crowd)).toBe('function');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'detailed-human.stageforge.show.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(files).toBeHidden();
  await expect.poll(async () => {
    const { authored, count } = await readCrowd(page);
    return { authored, count };
  }).toEqual({ authored: true, count: fixture.crowd.placements.length });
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

test('real GLBs replace eligible slots, preserve export and phones, and release GPU memory @safety', async ({ page }, info) => {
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
  const memory = () => page.evaluate(() => {
    const { geometries, textures } = window.stageforgeProbe.renderStats();
    return { geometries, textures };
  });
  // A rebuild discards geometry uploaded by earlier camera views. Warm the
  // baseline after a control rebuild, then keep the view and effects fixed.
  await page.evaluate(() => window.stageforgeProbe.rebuildRig());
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
  const eligibility = crowd.transforms.filter(person => !person.phone);
  expect(state.promoted).toBe(eligibility.length);
  const robot = state.promotions.find(person => person.id === 'explicit:spectator-15');
  expect(robot?.variant).toBe('costume-stageforge-robot-v1-relaxed-near');
  expect(state.fallback.nonhuman).toBeUndefined();
  expect([...new Set(assetRequests.filter(url => url.includes('/costume-')).map(url => new URL(url).pathname.split('/').at(-1)))].sort())
    .toEqual(['costume-stageforge-robot-v1-relaxed-far.glb', 'costume-stageforge-robot-v1-relaxed-near.glb']);
  expect(state.promoted + Object.values(state.fallback).reduce((sum, count) => sum + count, 0)).toBe(crowd.count);
  expect(crowd.phoneMatricesShared).toBe(true);
  expect(crowd.phones).toBeGreaterThan(0);
  expect(state.lighting.active).toBe(true);
  await expect.poll(async () => (await detail(page)).lighting.lights.some(light => light.color.some(value => value > 0))).toBe(true);
  const hidden = await matrices(page);
  expect(hidden.hiddenProcedural.sort()).toEqual(hidden.detailed.map(item => item.id).sort());
  expect(new Set(hidden.hiddenProcedural).size).toBe(state.promoted);
  // Verify that the renderer actually uploaded the detailed resources.
  await expect.poll(async () => (await memory()).geometries).toBeGreaterThan(baseline.geometries);
  await expect.poll(async () => (await memory()).textures).toBeGreaterThan(baseline.textures);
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

  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: true }));
  await settled(page);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 3, -17], [0, 1, 16]));
  await expect.poll(async () => (await detail(page)).promotions.filter(person => person.lod === 'far').length)
    .toBe(state.promoted);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 2.5, 11.4], [0, 1, 16]));
  await expect.poll(async () => (await detail(page)).promotions.filter(person => person.lod === 'near').length)
    .toBe(state.promoted);
  // Stage export includes live fixture poses. Compare both settings on the same frame.
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  try {
    const exportOn = await stageExport(page);
    await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: false }));
    const exportOff = await stageExport(page);
    expect(exportOn.equals(exportOff)).toBe(true);
  } finally {
    await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(false));
  }
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: true }));
  await settled(page);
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
  await frames(page);
  const reduced = (await matrices(page)).detailed;
  await frames(page);
  expect((await matrices(page)).detailed).toEqual(reduced);
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.patchShowState({ blackout: false });
    probe.setRenderSettings({ reducedEffects: false });
  });
  await frames(page);
  expect((await matrices(page)).detailed).toEqual(reduced);
  const renderedMotion = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const options = { hideProceduralCrowd: true };
    probe.setPreviewFramesPaused(true);
    try {
      probe.setCrowdPoseFrozen(true);
      const still = probe.redrawAndCapture(options);
      const stillHidden = probe.redrawAndCapture({ ...options, hideDetailedHumans: true });
      probe.setCrowdPoseFrozen(false);
      const moving = probe.redrawAndCapture(options);
      const movingHidden = probe.redrawAndCapture({ ...options, hideDetailedHumans: true });
      return { detailedPoseChanged: moving !== still, backgroundStable: movingHidden === stillHidden };
    } finally {
      probe.setCrowdPoseFrozen(false);
      probe.setPreviewFramesPaused(false);
    }
  });
  expect(renderedMotion).toEqual({ detailedPoseChanged: true, backgroundStable: true });
  // Render both images in the same simulation frame so only detailed humans differ.
  const showsDetailedHumans = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return probe.redrawAndCapture() !== probe.redrawAndCapture({ hideDetailedHumans: true });
  });
  expect(await showsDetailedHumans()).toBe(true);
  const beforeLoss = (await detail(page)).promotions;
  const lost = await page.evaluate(async () => {
    const canvas = document.querySelector('.stage-viewport canvas');
    const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', resolve, { once: true }));
    window.detailedHumanRestore = new Promise(resolve =>
      canvas.addEventListener('webglcontextrestored', resolve, { once: true }));
    window.restoreDetailedHumanContext = () => extension.restoreContext();
    extension.loseContext();
    await lost;
    return window.stageforgeProbe.controlLoopHealth().contextLost;
  });
  expect(lost).toBe(true);
  await page.evaluate(async () => {
    window.restoreDetailedHumanContext();
    await window.detailedHumanRestore;
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.controlLoopHealth().contextLost)).toBe(false);
  // Three.js restarts its GPU cache and only uploads what the restored view draws.
  expect(await showsDetailedHumans()).toBe(true);
  expect((await detail(page)).lighting.active).toBe(true);
  expect((await detail(page)).promotions).toEqual(beforeLoss);
  const restored = await matrices(page);
  expect(restored.hiddenProcedural.sort()).toEqual(restored.detailed.map(item => item.id).sort());
  expect(errors).toEqual([]);
});

test('a missing or corrupt GLB warns once and the other variants still render', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
  });
  const errors = new Map();
  page.on('console', message => {
    const match = /^Detailed human asset (\S+) is (?:missing|invalid)/.exec(message.text());
    if (match) errors.set(match[1], (errors.get(match[1]) ?? 0) + 1);
  });
  await page.route('**/models/humans/*-far.glb', route => route.fulfill({ status: 404 }));
  let corrupted;
  await page.route('**/models/humans/*-near.glb', async route => {
    if (corrupted) return route.continue();
    corrupted = new URL(route.request().url()).pathname.split('/').at(-1).replace(/\.glb$/, '');
    const response = await route.fetch();
    const body = await response.body();
    body[body.length - 1] ^= 1;
    await route.fulfill({ response, body });
  });
  await openFixture(page);
  const viewport = page.locator('.stage-viewport');
  const before = await viewport.boundingBox();
  await page.evaluate(() => {
    window.stageforgeProbe.allowDetailedHumansOnSoftware(true);
    window.stageforgeProbe.setRenderSettings({ detailedHumans: true });
  });
  await settled(page);
  const warning = page.getByTestId('detailed-humans-warning');
  await expect(warning).toBeVisible();
  await expect(page.locator('.stage-status-stack').getByTestId('detailed-humans-warning')).toBeVisible();
  expect(await viewport.boundingBox()).toEqual(before);
  const box = await warning.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(before.y);
  expect(box.y + box.height).toBeLessThanOrEqual(before.y + before.height);
  const state = await detail(page);
  expect(Object.values(state.versions)).toContain('missing');
  expect(corrupted).toBeTruthy();
  expect(state.versions[corrupted]).toBe('invalid');
  expect(state.promoted).toBeLessThan(16);
  expect(state.fallback['asset-invalid']).toBeGreaterThan(0);
  expect([...errors.values()].every(count => count === 1)).toBe(true);
  await page.getByRole('button', { name: 'Cinema mode', exact: true }).press('Enter');
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
  await expect(warning).toBeHidden();
  await page.getByRole('button', { name: 'Show desk', exact: true }).press('Enter');
  await expect(warning).toBeVisible();
});

test('a wide costume in an authored row fits its slot at full height at both levels of detail', async ({ page }) => {
  const show = await detailedHumanShow();
  const [moth, neighbor] = show.crowd.placements;
  show.crowd.placements = [
    { ...moth, modelId: 'stageforge-moth-v1', position: { x: 0, y: 0, z: 13 } },
    { ...neighbor, position: { x: 0.98, y: 0, z: 13 } },
  ];
  await openFixture(page, show);
  await page.evaluate(() => window.stageforgeProbe.allowDetailedHumansOnSoftware(true));
  const mothId = `explicit:${moth.id}`;
  const expectFitted = async lod => {
    await expect.poll(async () => (await detail(page)).promotions.find(person => person.id === mothId)?.variant)
      .toBe(`costume-stageforge-moth-v1-relaxed-${lod}`);
    const { matrix } = (await matrices(page)).detailed.find(person => person.id === mothId);
    expect(matrix[5]).toBeCloseTo(1);
    expect(Math.hypot(matrix[0], matrix[2])).toBeLessThan(0.85);
    expect(Math.hypot(matrix[8], matrix[10])).toBeCloseTo(Math.hypot(matrix[0], matrix[2]));
  };
  await expectFitted('near');
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 3, -17], [0, 1, 13]));
  await expectFitted('far');
});

test('Detroit standing audiences render rebuilt ordinary people and costumes at both levels of detail', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.crowd)).toBe('function');
  await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    probe.allowDetailedHumansOnSoftware(true);
    await probe.startConcertAct(1);
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId))
    .toBe('detroit-act-2');
  const hasBoth = lod => expect.poll(async () => {
    const state = await detail(page);
    const variants = state.promotions.filter(person => person.lod === lod).map(person => person.variant);
    return {
      warning: state.warning,
      costume: variants.some(id => id.startsWith('costume-')),
      rebuiltPerson: variants.some(id => !/^(?:costume-|cropped-jacket-|denim-|hearing-aid-)/.test(id)),
    };
  }, { timeout: 20_000 }).toEqual({ warning: false, costume: true, rebuiltPerson: true });

  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 3, 18], [0, 1, 12]));
  await hasBoth('near');
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 4, 64], [0, 1, 12]));
  await hasBoth('far');
});

test('Festival Mainstage includes the expanded roster in its default full crowd', async ({ page }, info) => {
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.crowd)).toBe('function');
  await page.evaluate(() => window.stageforgeProbe.allowDetailedHumansOnSoftware(true));
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: 'Festival Mainstage Mega-Rig' }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await page.getByRole('combobox', { name: 'Camera view' }).selectOption('wide_arena');
  const snapWide = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const { position, target } = probe.cameraPose(true);
    probe.setCameraPose(position, target);
  });
  await snapWide();
  const additional = new Set(ADDITIONAL_CROWD_CHARACTER_IDS);
  const newCharacters = state => new Set(state.promotions.map(({ variant }) =>
    variant.replace(/-(relaxed|attentive)-(near|far)$/, '')).filter(id => additional.has(id)));
  const checkCrowd = async expectedAuthored => {
    const nearCount = state => state.promotions.filter(item => item.lod === 'near').length;
    await expect.poll(async () => {
      const state = await detail(page);
      return {
        characters: newCharacters(state).size, near: nearCount(state) >= 40,
        budgetFallbacks: state.fallback.budget ?? 0, warning: state.warning,
      };
    }, { timeout: 30_000 }).toEqual({ characters: 26, near: true, budgetFallbacks: 0, warning: false });
    const { authored, count, detailedHumans: state } = await readCrowd(page);
    expect(authored).toBe(expectedAuthored);
    expect(count).toBe(680);
    expect(state.draws).toBeLessThanOrEqual(96);
    expect(state.triangles).toBeLessThanOrEqual(1_200_000);
    expect(state.textureBytes).toBeLessThanOrEqual(384 * 1024 * 1024);
    await info.attach(expectedAuthored ? 'festival-crowd-authored' : 'festival-crowd', {
      body: JSON.stringify({ count, promoted: state.promoted, near: nearCount(state), fallback: state.fallback,
        draws: state.draws, triangles: state.triangles, textureBytes: state.textureBytes, additionalCharacters: [...newCharacters(state)].sort() }),
      contentType: 'application/json',
    });
  };
  await checkCrowd(false);

  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await designer.getByRole('button', { name: 'Set crowd density and variety' }).click();
  const costumes = designer.getByLabel('Mascot costume share', { exact: true });
  await costumes.fill('25');
  await costumes.press('Tab');
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  await snapWide();
  await checkCrowd(true);
});

test('an XR lease releases detailed batches and restores the saved desktop preference @safety', async ({ page }) => {
  const humanRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/models/humans/')) humanRequests.push(request.url());
  });
  await installFakeWebXr(page);
  await openFixture(page);
  await page.evaluate(() => window.stageforgeProbe.allowDetailedHumansOnSoftware(true));
  await settled(page);
  await page.getByTestId('webxr-enter').click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(async () => (await detail(page)).suppression).toBe('xr');
  expect(await detail(page)).toMatchObject({ requested: true, promoted: 0, fallback: { xr: 16 }, textureBytes: 0 });
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  const beforeRebuild = humanRequests.length;
  await page.evaluate(() => window.stageforgeProbe.rebuildRig());
  await frames(page);
  expect(await detail(page)).toMatchObject({ suppression: 'xr', promoted: 0, textureBytes: 0 });
  expect(humanRequests.length).toBe(beforeRebuild);
  await page.getByTestId('webxr-exit').click();
  await settled(page);
  await page.getByTestId('display-settings-toggle').click();
  await expect(page.getByTestId('render-detailed-humans-checkbox')).toBeChecked();
});

const audienceGlb = async lod => {
  const name = `button-up-relaxed-${lod}.glb`;
  const buffer = await readFile(new URL(`../../public/models/humans/${name}`, import.meta.url));
  return { file: { name, mimeType: 'model/gltf-binary', buffer }, digest: createHash('sha256').update(buffer).digest('hex') };
};

test('custom audience placement waits for both recovery writes and keeps the GLBs if storage fails', async ({ page }) => {
  const [near, far] = await Promise.all(['near', 'far'].map(audienceGlb));
  const show = await detailedHumanShow();
  show.crowd.placements = [];
  await openFixture(page, show);
  const localDesign = () => page.evaluate(() => localStorage.getItem('stageforge.design.v1'));
  const before = await localDesign();
  const designer = await openDesigner(page);
  await designer.getByLabel('Crowd floor X').fill('-2');
  await designer.getByLabel('Crowd floor Z').fill('13');
  await designer.getByLabel('Near audience GLB').setInputFiles(near.file);
  await designer.getByLabel('Far audience GLB (optional)').setInputFiles(far.file);
  const place = designer.getByRole('button', { name: 'Place custom audience member', exact: true });
  await expect(place).toBeEnabled();
  await page.evaluate(([nearDigest, farDigest]) => {
    const digests = new Set([nearDigest, farDigest]);
    const held = new Map();
    const saved = [];
    const digest = SubtleCrypto.prototype.digest;
    SubtleCrypto.prototype.digest = async function (...args) {
      const result = await digest.apply(this, args);
      const key = Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
      if (digests.delete(key)) await new Promise(resolve => held.set(key, resolve));
      return result;
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (this.name === 'assets' && value.sha256 === farDigest) throw new DOMException('Test quota failure', 'QuotaExceededError');
      const request = put.call(this, value, ...args);
      if (this.name === 'assets' && value.sha256 === nearDigest) {
        this.transaction.addEventListener('complete', () => saved.push(nearDigest), { once: true });
      }
      return request;
    };
    window.audienceRecoveryWrites = {
      held, saved,
      restore() {
        SubtleCrypto.prototype.digest = digest;
        IDBObjectStore.prototype.put = put;
      },
    };
  }, [near.digest, far.digest]);

  await place.click();
  const apply = designer.getByRole('button', { name: 'Apply design', exact: true });
  await expect(apply).toBeDisabled();
  await expect.poll(() => page.evaluate(() => [...window.audienceRecoveryWrites.held.keys()].sort()))
    .toEqual([near.digest, far.digest].sort());
  await expect(designer.getByText('Saving custom audience GLBs for local recovery…')).toBeVisible();
  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(apply).toBeEnabled();
  await designer.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(apply).toBeDisabled();

  const release = digest => page.evaluate(key => window.audienceRecoveryWrites.held.get(key)(), digest);
  await release(near.digest);
  await expect.poll(() => page.evaluate(() => window.audienceRecoveryWrites.saved)).toEqual([near.digest]);
  await expect(apply).toBeDisabled();
  expect(await localDesign()).toBe(before);
  await release(far.digest);
  await expect(designer.getByRole('alert')).toContainText('Save a Show Bundle before reloading');
  await expect(apply).toBeDisabled();
  expect(await localDesign()).toBe(before);
  await page.evaluate(() => window.audienceRecoveryWrites.restore());

  await page.setViewportSize({ width: 390, height: 844 });
  const acknowledge = designer.getByRole('button', { name: 'Continue without local recovery', exact: true });
  await expect(acknowledge).toBeVisible();
  const bounds = await acknowledge.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await acknowledge.click();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(designer).toBeHidden();

  const customPerson = { assetSha256: near.digest, farAssetSha256: far.digest };
  await expect.poll(async () => JSON.parse(await localDesign())?.current?.crowd?.placements[0]?.customPerson).toEqual(customPerson);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const download = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show bundle', exact: true }).click();
  const entries = unzipSync(await readFile(await (await download).path()));
  for (const { digest, file } of [near, far]) expect(Buffer.from(entries[`assets/${digest}`])).toEqual(file.buffer);
});

test('custom audience GLBs round-trip with crowd lighting and per-placement distance fallbacks', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(120_000);
  const [near, far] = await Promise.all(['near', 'far'].map(audienceGlb));
  const show = await detailedHumanShow();
  show.crowd.placements = [];
  await installFakeWebXr(page);
  await openFixture(page, show);
  await page.evaluate(() => window.stageforgeProbe.allowDetailedHumansOnSoftware(true));
  const designer = await openDesigner(page);
  await designer.getByLabel('Design name').fill('Guest audience show');
  await designer.getByLabel('Crowd floor X').fill('-2');
  await designer.getByLabel('Crowd floor Z').fill('13');
  const nearInput = designer.getByLabel('Near audience GLB');
  const farInput = designer.getByLabel('Far audience GLB (optional)');
  const place = designer.getByRole('button', { name: 'Place custom audience member', exact: true });
  await nearInput.setInputFiles(near.file);
  await farInput.setInputFiles(near.file);
  await expect(designer.getByRole('alert')).toContainText('700 triangles');
  await expect(place).toBeDisabled();
  await farInput.setInputFiles(far.file);
  await place.click();
  await expect(designer.getByText('Placed custom audience member.')).toBeVisible();
  await designer.getByRole('button', { name: 'Clear far GLB' }).click();
  await designer.getByLabel('Crowd floor X').fill('2');
  await place.click();
  const removals = designer.getByRole('button', { name: /^Remove custom audience member/ });
  await expect(removals).toHaveCount(2);
  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(removals).toHaveCount(1);
  await designer.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(removals).toHaveCount(2);
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  const aim = (target, z) => target.evaluate(z => window.stageforgeProbe.setCameraPose([0, 2.5, z], [0, 1, 13]), z);
  const lods = async target => (await detail(target)).promotions.map(person => ({ id: person.id, lod: person.lod })).sort((a, b) => a.id.localeCompare(b.id));
  const close = [{ id: 'explicit:crowd-person', lod: 'near' }, { id: 'explicit:crowd-person-2', lod: 'near' }];
  await aim(page, 9);
  await expect.poll(() => lods(page)).toEqual(close);
  expect((await detail(page)).lighting.active).toBe(true);
  await expect.poll(async () => (await detail(page)).lighting.lights.some(light => light.color.some(value => value > 0))).toBe(true);
  await info.attach('Guest audience lit', { body: Buffer.from((await page.evaluate(() =>
    window.stageforgeProbe.redrawAndCapture())).split(',')[1], 'base64'), contentType: 'image/png' });
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ blackout: true }));
  await expect.poll(async () => (await detail(page)).lighting.lights.every(light => light.color.every(value => value === 0))).toBe(true);
  await aim(page, -17);
  await expect.poll(() => lods(page)).toEqual([{ id: 'explicit:crowd-person', lod: 'far' }]);
  expect((await matrices(page)).hiddenProcedural).toEqual(['explicit:crowd-person']);
  await aim(page, 9);
  await expect.poll(() => lods(page)).toEqual(close);

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const download = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show bundle', exact: true }).click();
  const zip = await readFile(await (await download).path());
  const entries = unzipSync(zip);
  const saved = JSON.parse(Buffer.from(entries['show.json']).toString());
  expect(saved.version).toBe(26);
  expect(saved.crowd.placements.map(person => person.customPerson)).toEqual([
    { assetSha256: near.digest, farAssetSha256: far.digest }, { assetSha256: near.digest },
  ]);
  for (const { digest, file } of [near, far]) expect(Buffer.from(entries[`assets/${digest}`])).toEqual(file.buffer);
  const loose = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await loose;
  await expect(page.getByText(/Custom 3D GLB files travel in Show Bundles/)).toBeVisible();
  await files.getByRole('button', { name: 'Close Show files' }).click();

  await page.getByTestId('webxr-enter').click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(() => detail(page)).toMatchObject({ suppression: 'xr', promoted: 0, versions: {}, textureBytes: 0 });
  expect((await matrices(page)).hiddenProcedural).toEqual([]);
  await page.getByTestId('webxr-exit').click();
  await aim(page, 9);
  await expect.poll(() => lods(page)).toEqual(close);
  await page.close();

  const cold = await browser.newContext({ baseURL });
  try {
    const studio = await cold.newPage();
    await openFixture(studio, saved);
    await studio.evaluate(() => window.stageforgeProbe.allowDetailedHumansOnSoftware(true));
    await expect(studio.getByText(/Some custom audience GLBs are missing/)).toBeVisible();
    await expect.poll(() => detail(studio)).toMatchObject({ promoted: 0, fallback: { 'asset-missing': 2 } });
    expect((await matrices(studio)).hiddenProcedural).toEqual([]);
    await studio.getByRole('button', { name: 'Show files', exact: true }).click();
    await studio.getByLabel('Open show file').setInputFiles({ name: 'guest.stageforge.zip', mimeType: 'application/zip', buffer: zip });
    await expect(studio.getByRole('dialog', { name: 'Show files' })).toBeHidden();
    await aim(studio, 9);
    await expect.poll(() => lods(studio)).toEqual(close);
  } finally {
    await cold.close();
  }
});
