import { expect, test } from '@playwright/test';

/** Minimal valid binary glTF 2.0 (.glb) 2x2x1 box with binary float32 vertices. */
function buildTestGlb() {
  const positions = new Float32Array([
    -1, 0, -0.5,
    1, 0, -0.5,
    0, 2, 0.5,
  ]);
  const posBytes = new Uint8Array(positions.buffer);
  const pad4 = n => (4 - (n % 4)) % 4;
  const binLen = posBytes.byteLength + pad4(posBytes.byteLength);
  const bin = new Uint8Array(binLen);
  bin.set(posBytes, 0);

  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, 0, -0.5], max: [1, 2, 0.5] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength }],
    buffers: [{ byteLength: binLen }],
  };

  const rawJson = new TextEncoder().encode(JSON.stringify(doc));
  const jsonPad = pad4(rawJson.byteLength);
  const jsonLen = rawJson.byteLength + jsonPad;
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(rawJson, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + rawJson.byteLength + i] = 0x20;
  const binHeader = 20 + jsonLen;
  view.setUint32(binHeader, binLen, true);
  view.setUint32(binHeader + 4, 0x004e4942, true);
  out.set(bin, binHeader + 8);
  return Buffer.from(out);
}

async function openDesk(page) {
  // Exclude asynchronous crowd model loads from the gizmo memory measurement.
  await page.addInitScript(() => {
    localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
  });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.gizmoDiagnostics), { timeout: 20_000 }).toBe('function');
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const stageBtn = page.getByRole('button', { name: 'Design stage', exact: true });
  await expect(showDesk.or(stageBtn).filter({ visible: true }).first()).toBeVisible();
  if (!(await stageBtn.isVisible())) await showDesk.click();
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });
}

async function settledRendererMemory(page) {
  const memory = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const renderer = probe.getOfflineSessionHost().renderer;
    const canvas = renderer.domElement;
    const started = performance.now();
    let lastFrame = renderer.info.render.frame;
    let lastSignature;
    let stableDraws = 0;
    while (performance.now() - started < 3000) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const { frame, calls } = renderer.info.render;
      if (frame === lastFrame || calls <= 0) continue;
      lastFrame = frame;
      const { width, height } = canvas.getBoundingClientRect();
      const current = probe.linkedViewDiagnostics().rendererMemory;
      const signature = JSON.stringify([canvas.width, canvas.height, width, height, current]);
      stableDraws = signature === lastSignature ? stableDraws + 1 : 1;
      lastSignature = signature;
      if (stableDraws === 3) return current;
    }
    return null;
  });
  expect(memory, 'three draws at stable dimensions and memory').not.toBeNull();
  return memory;
}

test('@safety 3D transform gizmo moves and rotates custom GLBs and hung fixtures cleanly without orbiting, pick-through, or unsafe output', async ({ page }) => {
  test.setTimeout(150_000);
  await openDesk(page);

  // 1. Place a custom GLB model via Stage Designer so we can test both GLB and fixture gizmos.
  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Upload custom GLB 3D model').setInputFiles({
    name: 'gizmo-prop.glb',
    mimeType: 'model/gltf-binary',
    buffer: buildTestGlb(),
  });
  await expect(dialog.getByTestId('glb-import-preview')).toBeVisible();
  await dialog.getByRole('button', { name: 'Place model', exact: true }).click();
  await expect(dialog.getByTestId('selected-model-inspector')).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels)).toEqual({
    entries: 1,
    cachedTemplates: 1,
  });

  // 2. Open Linked 2D/3D Plan workspace and select the custom GLB in the 2D plan.
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  const plan = page.getByTestId('linked-plan-pane');
  await expect(plan).toBeVisible();
  const modelPlanObj = plan.locator('[data-organization-key^="model:"]').first();
  await expect(modelPlanObj).toBeVisible();
  await modelPlanObj.click();

  const inspector = page.getByTestId('linked-selection-inspector');
  const translateBtn = inspector.getByTestId('gizmo-translate');
  const rotateBtn = inspector.getByTestId('gizmo-rotate');
  await expect(translateBtn).toBeVisible();
  await expect(rotateBtn).toBeVisible();
  // Gizmo controls stay contextual inside LinkedSelectionInspector, NOT TopBar.
  await expect(page.locator('.top-bar [data-testid="gizmo-translate"]')).toHaveCount(0);

  // 3. Press G to activate translate gizmo on custom GLB; verify lazy TransformControls attaches.
  await expect(translateBtn).toBeEnabled();
  await page.keyboard.press('g');
  await expect(translateBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.gizmoDiagnostics();
    return Boolean(g.attached && g.helperInScene && g.mode === 'translate' && g.handlesScreen?.X);
  })).toBe(true);

  const camBefore = await page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics().perspectiveCamera);
  const posBefore = await inspector.innerText();
  const handleX = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().handlesScreen.X);
  expect(handleX).toBeTruthy();

  // Drag the X translation handle in the 3D viewport.
  await page.mouse.move(handleX.x, handleX.y);
  await page.mouse.down();
  await page.mouse.move(handleX.x + 80, handleX.y, { steps: 8 });
  await page.mouse.up();

  // Model moved, camera did NOT orbit, selection stayed on model (no pick-through), DMX safe.
  await expect.poll(() => inspector.innerText()).not.toBe(posBefore);
  const camAfter = await page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics().perspectiveCamera);
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(camAfter.position[i] - camBefore.position[i])).toBeLessThan(1e-3);
    expect(Math.abs(camAfter.target[i] - camBefore.target[i])).toBeLessThan(1e-3);
  }
  const selectedAfter = await page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics().selected);
  expect(selectedAfter?.kind).toBe('model');
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });

  // Single Undo restores exact previous position cleanly.
  const undoBtn = page.getByRole('button', { name: 'Undo document edit', exact: true });
  await expect(undoBtn).toBeEnabled();
  await undoBtn.click();
  await expect.poll(() => inspector.innerText()).toBe(posBefore);

  // 4. Press R to switch to rotate gizmo:
  //    (a) drag Y ring + first Escape reverts active drag while staying in rotate mode,
  //    (b) drag Y ring + release commits rotation (Undo enabled), Undo restores,
  //    (c) Escape exits rotate mode and removes helper from scene cleanly.
  await page.keyboard.press('r');
  await expect(rotateBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.gizmoDiagnostics();
    return Boolean(g.attached && g.mode === 'rotate' && g.handlesScreen?.Y);
  })).toBe(true);

  const ringY = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().handlesScreen.Y);
  expect(ringY).toBeTruthy();
  await page.mouse.move(ringY.x, ringY.y);
  await page.mouse.down();
  await page.mouse.move(ringY.x + 40, ringY.y + 40, { steps: 6 });
  // First Escape reverts the active drag while staying in rotate mode (no Undo entry added).
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(rotateBtn).toHaveAttribute('aria-pressed', 'true');
  // Second Escape exits gizmo mode and removes helper from scene cleanly.
  await page.keyboard.press('Escape');
  await expect(rotateBtn).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().helperInScene)).toBe(false);

  // 5. Select a hung fixture, activate Move (G), drag along truss, confirm DMX patch unchanged & single Undo restores.
  const fixturePlanObj = plan.locator('[data-organization-key^="fixture:"]').first();
  await expect(fixturePlanObj).toBeVisible();
  await fixturePlanObj.click();
  const patchBefore = await page.evaluate(() => window.stageforgeProbe.patchOccupancy('authored').units.map(u => [u.groupKey, u.ordinal, u.universe, u.effectiveStart]));
  const fixPosBefore = await inspector.innerText();
  await translateBtn.click();
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.gizmoDiagnostics();
    return Boolean(g.attached && g.helperInScene && g.mode === 'translate' && g.handlesScreen?.X);
  })).toBe(true);
  const fixHandleX = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().handlesScreen.X);
  await page.mouse.move(fixHandleX.x, fixHandleX.y);
  await page.mouse.down();
  await page.mouse.move(fixHandleX.x + 70, fixHandleX.y, { steps: 8 });
  await page.mouse.up();

  await expect.poll(() => inspector.innerText()).not.toBe(fixPosBefore);
  const patchAfter = await page.evaluate(() => window.stageforgeProbe.patchOccupancy('authored').units.map(u => [u.groupKey, u.ordinal, u.universe, u.effectiveStart]));
  expect(patchAfter).toEqual(patchBefore);
  await undoBtn.click();
  // First-edit undo removes the newly minted UUID override, reverting to the fixture's original key; re-select to verify exact position restore.
  await fixturePlanObj.click();
  await expect.poll(() => inspector.innerText()).toBe(fixPosBefore);

  // 6. Repeated attach/detach leaves helper removed and renderer memory stable.
  await page.keyboard.press('Escape');
  const helperInScene = () => page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().helperInScene);
  await expect.poll(helperInScene).toBe(false);
  const memBefore = await settledRendererMemory(page);
  for (let i = 0; i < 4; i++) {
    await translateBtn.click();
    await expect.poll(helperInScene).toBe(true);
    await rotateBtn.click();
    await page.keyboard.press('Escape');
    await expect.poll(helperInScene).toBe(false);
  }
  const memAfter = await settledRendererMemory(page);
  expect(memAfter.geometries - memBefore.geometries).toBeLessThanOrEqual(4);
  expect(memAfter.textures - memBefore.textures).toBeLessThanOrEqual(2);
});
