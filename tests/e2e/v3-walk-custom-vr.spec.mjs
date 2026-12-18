import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

/** Build a valid minimal glTF 2.0 binary (.glb) unit cube for E2E custom stage walkthrough tests. */
function makeUnitCubeGlb() {
  const pos = new Float32Array([
    -0.5, 0, -0.5,  0.5, 0, -0.5,  0.5, 1, -0.5, -0.5, 1, -0.5,
    -0.5, 0,  0.5,  0.5, 0,  0.5,  0.5, 1,  0.5, -0.5, 1,  0.5,
  ]);
  const idx = new Uint16Array([
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1, 2, 6, 7, 2, 7, 3,
    0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2,
  ]);
  const posBytes = new Uint8Array(pos.buffer);
  const idxBytes = new Uint8Array(idx.buffer);
  const binLen = posBytes.byteLength + idxBytes.byteLength;
  const binPad = (4 - (binLen % 4)) % 4;
  const binChunk = new Uint8Array(binLen + binPad);
  binChunk.set(posBytes, 0);
  binChunk.set(idxBytes, posBytes.byteLength);

  const jsonObj = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: binChunk.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
  };
  const rawJson = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jsonPad = (4 - (rawJson.byteLength % 4)) % 4;
  const jsonLen = rawJson.byteLength + jsonPad;
  const totalLen = 12 + 8 + jsonLen + 8 + binChunk.byteLength;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(rawJson, 20);
  out.fill(0x20, 20 + rawJson.byteLength, 20 + jsonLen);
  const binOff = 20 + jsonLen;
  view.setUint32(binOff, binChunk.byteLength, true);
  view.setUint32(binOff + 4, 0x004e4942, true);
  out.set(binChunk, binOff + 8);
  return Buffer.from(out);
}

async function placeCustomModel(page, name) {
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(designer).toBeVisible();
  await designer.getByLabel('Design name').fill(name);
  await designer.getByLabel('Upload custom GLB 3D model').setInputFiles({
    name: 'dj-riser.glb',
    mimeType: 'model/gltf-binary',
    buffer: makeUnitCubeGlb(),
  });
  await expect(designer.getByTestId('glb-import-preview')).toBeVisible({ timeout: 10_000 });
  await designer.getByRole('button', { name: 'Place model', exact: true }).click();
  await expect(designer.getByLabel('Model name')).toBeVisible({ timeout: 10_000 });
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();
}

test('Editor-VR admits a custom GLB against the procedural deck and gear and restores Studio', async ({ page }) => {
  await installFakeWebXr(page);
  const gearRequests = [];
  page.on('request', request => {
    if (/\/models\/gear\/[^/?]+\.glb$/.test(request.url())) gearRequests.push(request.url());
  });
  await page.goto('/?probe&no-sw');
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Small Proscenium Theatre' }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  await placeCustomModel(page, 'Editor VR Admission');
  const studio = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const engine = probe.getOfflineSessionHost();
    return {
      phase: probe.webXr().phase,
      gear: probe.renderStats().gearMeshes,
      loaded: engine.userModelLoadStatus().loaded,
      admission: engine.userModels.xrAdmissionMode,
    };
  });
  await expect.poll(studio).toMatchObject({ phase: 'ready', loaded: 1, admission: null });
  await expect.poll(async () => (await studio()).gear).toBeGreaterThan(0);
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ deckSheen: true }));
  await expect.poll(() => page.evaluate(() => {
    const { deckDetailActive, deckSheen } = window.stageforgeProbe.graphicsProbe();
    return [deckDetailActive, deckSheen.active];
  })).toEqual([true, true]);
  const studioGear = (await studio()).gear;
  const requestsBeforeProbe = gearRequests.length;
  const probeResults = await page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const { renderer, scene, deckAssembly, mats } = engine;
    const deckDetail = deckAssembly.getObjectByName('Deck detail');
    engine.batcher.rebuild(engine.rigGroup);
    const fallback = deckAssembly.children[0];
    const hiddenDeck = engine.platformDeck ? fallback.getObjectByName('Deck fascia') : fallback;
    const material = mats.stageDeck;
    const hiddenLayer = (1 << 31) >>> 0;
    const subjects = [];
    scene.traverse(node => {
      if (node.parent !== engine.batcher.group &&
          (node.userData.exportRole === 'preview' || node.layers.mask === hiddenLayer)) {
        subjects.push(node);
      }
    });
    const snapshot = () => ({
      masks: subjects.map(node => [scene.getObjectById(node.id) === node, node.layers.mask]),
      batches: engine.batcher.stats(),
      staticMerges: engine.batcher.venueMergeStats(),
      trussDetail: window.stageforgeProbe.graphicsProbe().trussDetailActive,
      deck: {
        detailed: deckDetail.visible, procedural: hiddenDeck.visible,
        geometry: deckDetail.getObjectByName('Stair treads').geometry.uuid,
        maps: [material.roughnessMap?.uuid, material.normalMap?.uuid],
        roughness: material.roughness,
        normalScale: material.normalScale.toArray(),
        shader: material.customProgramCacheKey(),
      },
    });
    const before = snapshot();
    const hiddenOriginals = subjects.filter(node => node.userData.exportRole !== 'preview' && node.layers.mask === hiddenLayer).length;
    const render = renderer.render;
    let failure;
    let duringProbe;
    renderer.render = () => {
      const { deck, trussDetail } = snapshot();
      duringProbe = { ...deck, trussDetail };
      throw new Error('Admission render failed');
    };
    try {
      engine.applyXrModelBudgetAdmission('editor-vr');
    } catch (error) {
      failure = error.message;
    } finally {
      renderer.render = render;
    }
    const afterFailure = snapshot();
    const { admittedIds, projectedCalls, projectedTriangles } = engine.applyXrModelBudgetAdmission('editor-vr');
    engine.clearXrModelBudgetAdmission();
    const afterSuccess = snapshot();
    return { before, duringProbe, afterFailure, afterSuccess, failure, hiddenOriginals, admitted: admittedIds.size,
      projectedCalls, projectedTriangles };
  });
  expect(probeResults.failure).toBe('Admission render failed');
  expect(probeResults.hiddenOriginals).toBeGreaterThan(0);
  expect(probeResults.before.staticMerges.sources).toBeGreaterThan(0);
  expect(probeResults.afterFailure).toEqual(probeResults.before);
  expect(probeResults.afterSuccess).toEqual(probeResults.before);
  expect(probeResults.before.deck.shader).toContain('stageforge-deck-panels');
  expect(probeResults.before.deck.maps[0]).toBeTruthy();
  expect(probeResults.before.trussDetail).toBe(true);
  expect(probeResults.duringProbe).toMatchObject({ detailed: false, procedural: true, maps: [undefined, undefined], trussDetail: false });
  expect(probeResults.duringProbe.shader).not.toContain('stageforge-deck-panels');
  expect(gearRequests).toHaveLength(requestsBeforeProbe);

  const base = await page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const gear = engine.modelCache.gear;
    const preview = engine.measureBaseVenueCostForXrAdmission();
    const { stageDetail, deckAssembly, mats, currentRig } = engine;
    const fallback = deckAssembly.children[0];
    stageDetail.updateDeckDetail(deckAssembly, fallback, currentRig, mats, false, true);
    if (stageDetail.updateTrussDetail(engine.trussPods, engine.venueRoot, currentRig, mats, false)) {
      engine.batcher.rebuild(engine.rigGroup);
    }
    engine.stageDetail = null;
    engine.deckSheen.apply(mats.stageDeck, false);
    gear.suspend();
    try {
      return { preview, procedural: engine.measureBaseVenueCostForXrAdmission() };
    } finally {
      engine.stageDetail = stageDetail;
      engine.deckSheen.apply(mats.stageDeck, true);
      engine.syncDeckDetail();
      gear.setTargets(engine.movingFixtures);
    }
  });
  expect(base.preview).toEqual(base.procedural);
  expect(probeResults.admitted, JSON.stringify(base)).toBe(1);
  expect(probeResults.projectedCalls).toBeLessThanOrEqual(270);
  expect(probeResults.projectedTriangles).toBeLessThanOrEqual(750_000);
  const ready = { phase: 'ready', gear: studioGear, loaded: 1, admission: null };
  await expect.poll(studio).toEqual(ready);

  const enter = page.getByTestId('webxr-enter');
  const fake = () => page.evaluate(() => window.__fakeWebXr.snapshot());
  await page.evaluate(() => window.__fakeWebXr.denyNext());
  await enter.click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(async () => (await fake()).requests.length).toBe(1);
  await expect.poll(studio).toEqual(ready);

  // Hold the preparation boundary after requestSession resolves, then cancel before attach.
  await page.evaluate(() => {
    const { post } = window.stageforgeProbe.getOfflineSessionHost();
    const prepare = post.prepareForXrEntry.bind(post);
    post.prepareForXrEntry = () => new Promise(resolve => {
      window.releaseXrPreparation = () => {
        post.prepareForXrEntry = prepare;
        resolve();
      };
    });
  });
  await enter.click();
  await page.waitForFunction(() => typeof window.releaseXrPreparation === 'function');
  expect(await studio()).toEqual({ ...ready, phase: 'requesting' });
  await page.getByTestId('webxr-cancel-request').click();
  await page.evaluate(() => window.releaseXrPreparation());
  await expect.poll(studio).toEqual(ready);

  await page.evaluate(() => window.__fakeWebXr.failReferenceSpaceNext());
  await enter.click();
  await expect.poll(async () => (await fake()).referenceSpaces.length).toBe(1);
  await expect.poll(studio).toEqual(ready);

  const requestsBeforeEntry = gearRequests.length;
  await enter.click();
  await expect.poll(studio).toEqual({ phase: 'active', gear: 0, loaded: 1, admission: 'editor-vr' });
  expect(gearRequests).toHaveLength(requestsBeforeEntry);
  await page.getByTestId('webxr-exit').click();
  await expect.poll(studio).toEqual(ready);
});

test('one-tap Walk in VR hands off a custom stage + custom GLB via IndexedDB, switches looks safely, and stays inside XR render budgets', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-build-pro-designer').click();
  await placeCustomModel(page, 'My Custom Arena');

  // 2. Click Walk in VR directly on the mode rail -> lands on xr-show.html?walk=<id>
  await page.getByTestId('mode-rail-vr').click();
  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'My Custom Arena', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('STAGEFORGE 3D · CUSTOM STAGE VR')).toBeVisible();
  await expect(page.getByRole('link', { name: /Back to StageForge Studio/i })).toBeVisible();

  // 3. Reopen the exact same walk URL with &probe to verify GLB hydration, look switching, safety locks, and XR render budgets
  const walkUrl = page.url();
  await page.goto(`${walkUrl}&probe`);
  const enterBtn = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
  await expect(enterBtn).toBeEnabled({ timeout: 15_000 });
  await enterBtn.click();

  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 15_000 }).toMatchObject({
    mode: 'cinema',
    phase: 'running',
    isCustom: true,
    title: 'My Custom Arena',
    safetyLimiterLocked: true,
    physicalOutputInterlocked: true,
    lookIndex: 0,
    lookLabel: 'Auto Show',
  });

  // Custom 3D GLB loaded inside XR show from same-origin IndexedDB cache
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()?.userModels)).toEqual({
    entries: 1,
    cachedTemplates: 1,
  });

  // Explicit XR per-eye draw-call (<= 165) and triangle (<= 420k) budget assertion (direct hardware-MSAA output)
  const stats = await page.evaluate(() => window.stageforgeXrShowProbe.read().renderStats);
  expect(stats).not.toBeNull();
  expect(stats.calls).toBeLessThanOrEqual(165);
  expect(stats.triangles).toBeLessThanOrEqual(420_000);
  const admission = await page.evaluate(() => window.stageforgeXrShowProbe.read().xrAdmission);
  expect(admission).toMatchObject({ entryAllowed: true, admittedCount: 1, placeholderCount: 0 });

  // Cycle looks with NEXT LOOK / PREV LOOK HUD controls
  const hud = page.getByRole('region', { name: 'Show controls' });
  await hud.getByRole('button', { name: 'NEXT LOOK', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().lookLabel)).toBe('Stage Look');
  await hud.getByRole('button', { name: 'NEXT LOOK', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().lookIndex)).toBe(2);
  await hud.getByRole('button', { name: 'PREV LOOK', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().lookLabel)).toBe('Stage Look');

  // Keyboard shortcut '[' returns to Auto Show
  await page.keyboard.press('[');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().lookLabel)).toBe('Auto Show');

  // Cycle unique VR crowd dance choreography modes (Auto -> H/M/L -> Wave L->R -> Ripple -> Sync -> Auto via 'c')
  await expect(hud.getByRole('button', { name: 'CROWD: AUTO', exact: true })).toBeVisible();
  await hud.getByRole('button', { name: 'CROWD: AUTO', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().crowdDanceMode)).toBe('organic');
  await hud.getByRole('button', { name: 'CROWD: H/M/L', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().crowdDanceMode)).toBe('wave-lr');
  await hud.getByRole('button', { name: 'CROWD: WAVE L→R', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().crowdDanceMode)).toBe('ripple');
  await hud.getByRole('button', { name: 'CROWD: RIPPLE', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().crowdDanceMode)).toBe('sync');
  await page.keyboard.press('c');
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().crowdDanceMode)).toBe('auto');

  // XR3: Cinema HUD previews the next viewpoint ("Next: ...") and advances viewpoints via blink-teleport
  const initialView = await page.evaluate(() => {
    const snap = window.stageforgeXrShowProbe.read();
    return { view: snap.viewpointLabel, next: snap.nextViewpointLabel };
  });
  expect(initialView.next).toBeTruthy();
  await expect(hud).toContainText(`Next: ${initialView.next}`);
  await hud.getByRole('button', { name: initialView.next.toUpperCase(), exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().viewpointLabel)).toBe(initialView.next);
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().destinationLabel)).toBeNull();

  // 4. Verify the same custom walk inside stereo WebXR meets true per-eye <= 165 calls / <= 420k triangles
  await installFakeWebXr(page);
  await page.goto(`${walkUrl}&probe&no-sw`);
  const enterXrBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await expect(enterXrBtn).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByRole('complementary', { name: 'Before entering immersive VR' })).toBeVisible();
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
  await enterXrBtn.click();
  await page.waitForFunction(() => {
    const s = window.stageforgeXrShowProbe?.read();
    return s && s.mode === 'xr' && s.xr?.active && s.xr?.lastViews === 2 && s.xr?.maxEyeCalls > 0;
  }, undefined, { timeout: 20_000 });
  const stereoXr = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr);
  expect(stereoXr.lastViews).toBe(2);
  expect(stereoXr.maxEyeCalls).toBeLessThanOrEqual(165);
  expect(stereoXr.maxEyeTriangles).toBeLessThanOrEqual(420_000);

  expect(errors).toEqual([]);
});

test('missing or tampered ?walk handoff falls back safely to Signal Tower with a notice and passes XR render budgets', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));

  // 1. Unknown walk id falls back cleanly with notice
  await page.goto('/xr-show.html?walk=missing-walk-9999&probe');
  await expect(page.getByRole('heading', { name: 'Signal Tower' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: /not found or expired/i })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled({ timeout: 15_000 });

  // 2. Tampered IndexedDB record (bad SHA-256) is rejected, deleted, and falls back to Signal Tower
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('stageforge-asset-cache', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('assets')) req.result.createObjectStore('assets', { keyPath: 'sha256' });
        if (!req.result.objectStoreNames.contains('xrHandoff')) req.result.createObjectStore('xrHandoff', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('xrHandoff', 'readwrite');
    tx.objectStore('xrHandoff').put({
      id: 'tampered-1234',
      showJson: '{"format":"stageforge-show","version":2}',
      showSha256: '0'.repeat(64),
      assetDigests: [],
      createdAt: Date.now(),
    });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });

  await page.goto('/xr-show.html?walk=tampered-1234&probe');
  await expect(page.getByRole('heading', { name: 'Signal Tower' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: /could not be verified/i })).toBeVisible({ timeout: 15_000 });

  // Signal Tower XR per-eye render budget check (direct rendering, <= 165 / 420k)
  await page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()?.phase), { timeout: 15_000 }).toBe('running');
  const stats = await page.evaluate(() => window.stageforgeXrShowProbe.read().renderStats);
  expect(stats.calls).toBeLessThanOrEqual(165);
  expect(stats.triangles).toBeLessThanOrEqual(420_000);
  expect(errors).toEqual([]);
});
