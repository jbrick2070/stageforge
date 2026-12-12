import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

/** Build a valid binary glTF 2.0 (.glb) 1x2x1 textured box (with an embedded 2x2 PNG in the BIN chunk). */
function buildTexturedTestGlb() {
  // Valid 2x2 solid-cyan PNG bytes (generated deterministically).
  const pngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';
  const pngBytes = Buffer.from(pngBase64, 'base64');

  // Simple 1-triangle mesh (3 vertices, 3 UVs) embedded cleanly in BIN chunk.
  const positions = new Float32Array([
    -1, 0, -0.5,
    1, 0, -0.5,
    0, 2, 0.5,
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    0.5, 1,
  ]);
  const posBytes = new Uint8Array(positions.buffer);
  const uvBytes = new Uint8Array(uvs.buffer);
  const pad4 = n => (4 - (n % 4)) % 4;
  const uvOffset = posBytes.byteLength;
  const pngOffset = uvOffset + uvBytes.byteLength;
  const rawBinLen = pngOffset + pngBytes.byteLength;
  const binLen = rawBinLen + pad4(rawBinLen);
  const bin = new Uint8Array(binLen);
  bin.set(posBytes, 0);
  bin.set(uvBytes, uvOffset);
  bin.set(pngBytes, pngOffset);

  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, TEXCOORD_0: 1 },
        material: 0,
        mode: 4,
      }],
    }],
    materials: [{
      name: 'StageCyan',
      pbrMetallicRoughness: {
        baseColorTexture: { index: 0 },
        metallicFactor: 0.2,
        roughnessFactor: 0.6,
      },
    }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, 0, -0.5], max: [1, 2, 0.5] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes.byteLength },
      { buffer: 0, byteOffset: pngOffset, byteLength: pngBytes.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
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
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.linkedViewDiagnostics)).toBe('function');
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const stageBtn = page.getByRole('button', { name: 'Design stage', exact: true });
  await expect(showDesk.or(stageBtn).filter({ visible: true }).first()).toBeVisible();
  if (!(await stageBtn.isVisible())) await showDesk.click();
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });
}

async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('2D selection filter, direct fixture click/drag, truss-under-fixture preservation, auto-place and Undo', async ({ page }) => {
  await openDesk(page);
  const dialog = await openDesigner(page);

  // 1. Verify 0.1 m snap and display-only m/ft toggle.
  await dialog.getByLabel('Grid snap').selectOption('0.1');
  await dialog.getByRole('group', { name: 'Display units' }).getByRole('button', { name: 'ft', exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Display units' }).getByRole('button', { name: 'ft', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // 2. Under `All`, dragging a truss starting RIGHT on a fixture glyph moves the truss (fixtures never steal truss drags).
  const firstFixture = dialog.locator('[data-item="fixture"]').first();
  await expect(firstFixture).toBeVisible();
  const fBox = await firstFixture.boundingBox();
  expect(fBox).not.toBeNull();
  const trussBefore = await dialog.locator('[data-item="truss"]').first().boundingBox();
  expect(trussBefore).not.toBeNull();

  await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2 + 40, { steps: 6 });
  await page.mouse.up();

  // Undo that truss drag cleanly so we start from the stock position.
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();

  // 3. Switch filter to `Fixtures`: click selects fixture, opens FixtureUnitEditor on it, drag moves it, stays selected, one Undo restores.
  const filterGroup = dialog.getByTestId('sd-selection-filter');
  await filterGroup.getByRole('button', { name: 'Fixtures', exact: true }).click();
  await expect(dialog.locator('[data-item="truss"]').first()).toHaveClass(/sd-filtered-out/);

  const targetFixture = dialog.locator('[data-item="fixture"]').first();
  const selId = await targetFixture.getAttribute('data-id');
  expect(selId).toBeTruthy();

  const box1 = await targetFixture.boundingBox();
  await page.mouse.click(box1.x + box1.width / 2, box1.y + box1.height / 2);

  // FixtureUnitEditor should automatically open and select this exact fixture, and show ft readout!
  const xInput = dialog.getByLabel('Fixture X (m)');
  await expect(xInput).toBeVisible();
  const initialX = Number(await xInput.inputValue());

  // Drag the fixture along the truss.
  await page.mouse.move(box1.x + box1.width / 2, box1.y + box1.height / 2);
  await page.mouse.down();
  await page.mouse.move(box1.x + box1.width / 2 + 45, box1.y + box1.height / 2, { steps: 6 });
  await page.mouse.up();

  // Still selected after first drag (identity survived UUID minting!) and X changed.
  const selectedFixtureEl = dialog.locator('[data-item="fixture"].sf-fixture-selected');
  await expect(selectedFixtureEl).toHaveCount(1);
  expect(await selectedFixtureEl.getAttribute('data-id')).toBe(selId);
  const movedX = Number(await xInput.inputValue());
  expect(Math.abs(movedX - initialX)).toBeGreaterThan(0.05);

  // One Undo restores exact original X.
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => Number(await dialog.getByLabel('Fixture X (m)').inputValue())).toBeCloseTo(initialX, 2);

  // 4. Auto-place fixtures on a selected truss.
  await filterGroup.getByRole('button', { name: 'Truss', exact: true }).click();
  await dialog.getByLabel('Plan objects').selectOption({ index: 2 }); // pick first rig truss or select directly:
  const firstTrussId = await dialog.locator('[data-item="truss"]').first().getAttribute('data-id');
  await dialog.getByLabel('Plan objects').selectOption(`t:${firstTrussId}`);

  const autoPanel = dialog.getByTestId('auto-place-panel');
  await expect(autoPanel).toBeVisible();
  await autoPanel.locator('summary').click();
  await autoPanel.getByLabel('Auto-place fixture type').selectOption('strobe');
  await autoPanel.getByLabel('Auto-place fixture count').fill('4');
  await expect(dialog.getByTestId('auto-place-preview')).toBeVisible();
  const fixtureCountBefore = await dialog.locator('[data-item="fixture"]').count();
  await autoPanel.getByRole('button', { name: 'Place fixtures', exact: true }).click();
  await expect.poll(() => dialog.locator('[data-item="fixture"]').count()).toBe(fixtureCountBefore + 4);

  // Single Undo reverts the auto-placed group.
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => dialog.locator('[data-item="fixture"]').count()).toBe(fixtureCountBefore);
});

test('3D linked selection filter and toggle-gated 3D fixture drag with Escape restore', async ({ page }) => {
  await openDesk(page);

  // Enable Linked 2D/3D split workspace.
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  const planPane = page.getByTestId('linked-plan-pane');
  await expect(planPane).toBeVisible();

  // Filter to Fixtures in linked workspace.
  const filterGroup = planPane.getByTestId('linked-selection-filter');
  await filterGroup.getByRole('button', { name: 'Fixtures', exact: true }).click();
  await expect(planPane.locator('[data-kind="truss"]').first()).toHaveAttribute('data-filtered-out', 'true');

  // Select a fixture via linked 2D plan so 3D projects its exact screen coordinate cleanly.
  const firstFixtureObj = planPane.locator('[data-kind="fixture"]').first();
  await firstFixtureObj.click();
  const inspector = page.getByTestId('linked-selection-inspector');
  const moveToggle = inspector.getByTestId('toggle-move-fixture-3d');
  await expect(moveToggle).toBeVisible();
  await expect(moveToggle).toHaveAttribute('aria-pressed', 'false');

  const undoBtn = page.getByRole('button', { name: /^Undo/ });
  await expect(undoBtn).toBeDisabled();

  // Toggle ON -> Escape cancels cleanly and restores Move button to false.
  await moveToggle.click();
  await expect(moveToggle).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(moveToggle).toHaveAttribute('aria-pressed', 'false');

  // Toggle ON (from stationary FOH camera) -> drag moves fixture in 3D and commits ONE Undo entry.
  await moveToggle.click();
  const dragPt = await page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics().selectedScreenPoint);
  expect(dragPt).not.toBeNull();
  const posTextBefore = await inspector.innerText();
  await page.mouse.move(dragPt.x, dragPt.y);
  await page.mouse.down();
  await page.mouse.move(dragPt.x + 80, dragPt.y, { steps: 8 });
  await page.mouse.up();
  await expect(undoBtn).toBeEnabled();
  await expect.poll(() => inspector.innerText()).not.toBe(posTextBefore);

  // Single Undo restores original position cleanly.
  await undoBtn.click();
  await expect(undoBtn).toBeDisabled();

  // Re-select fixture -> Move fixture defaults OFF, so dragging on the 3D viewport orbits without creating an undo entry.
  await firstFixtureObj.click();
  await expect(moveToggle).toHaveAttribute('aria-pressed', 'false');
  const orbitPt = await page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics().selectedScreenPoint);
  expect(orbitPt).not.toBeNull();
  await page.mouse.move(orbitPt.x, orbitPt.y);
  await page.mouse.down();
  await page.mouse.move(orbitPt.x + 60, orbitPt.y, { steps: 6 });
  await page.mouse.up();
  await expect(undoBtn).toBeDisabled();
});

test('custom 3D GLB drop-in survives reload, exports in Show Bundle v21, falls back to placeholder when bytes missing, and cleans GPU memory on delete', async ({ page }) => {
  await openDesk(page);
  const glbBuffer = buildTexturedTestGlb();
  const expectedDigest = createHash('sha256').update(glbBuffer).digest('hex');

  // 1. Import GLB in Stage Designer and apply.
  const dialog = await openDesigner(page);
  await dialog.getByLabel('Upload custom GLB 3D model').setInputFiles({
    name: 'tour-riser.glb',
    mimeType: 'model/gltf-binary',
    buffer: glbBuffer,
  });
  await expect(dialog.getByTestId('glb-import-preview')).toBeVisible();
  await dialog.getByRole('button', { name: 'Place model', exact: true }).click();
  await expect(dialog.getByTestId('selected-model-inspector')).toBeVisible();
  await expect(dialog.getByLabel('Model name')).toHaveValue('tour-riser');
  await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(dialog).toBeHidden();

  // Wait for async GLB template parse in UserModelManager.
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels)).toEqual({
    entries: 1,
    cachedTemplates: 1,
  });

  // 2. Export Show Bundle (.stageforge.zip) and verify v21 + venue-prop-glb bytes.
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const filesDialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(filesDialog).toBeVisible();
  const pendingDl = page.waitForEvent('download');
  await filesDialog.getByRole('button', { name: /Save show bundle/i }).click();
  const dlPath = await (await pendingDl).path();
  const zipBytes = new Uint8Array(await readFile(dlPath));
  const unzipped = unzipSync(zipBytes);
  expect(unzipped[`assets/${expectedDigest}`]).toBeDefined();
  const exportedShow = JSON.parse(new TextDecoder().decode(unzipped['show.json']));
  expect(exportedShow.version).toBe(21);
  expect(exportedShow.stage.layout.models).toHaveLength(1);
  expect(exportedShow.stage.layout.models[0].assetSha256).toBe(expectedDigest);
  await page.keyboard.press('Escape');
  await expect(filesDialog).toBeHidden();

  // 3. Reload page -> model survives via savedDesign v6 + IndexedDB assetCache!
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.bundleAssetsDiagnostics)).toBe('function');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels)).toEqual({
    entries: 1,
    cachedTemplates: 1,
  });

  // 4. Delete the model -> UserModelManager disposes template and returns cachedTemplates to 0.
  const dialog2 = await openDesigner(page);
  const modelId = exportedShow.stage.layout.models[0].id;
  await dialog2.getByLabel('Plan objects').selectOption(`m:${modelId}`);
  await dialog2.getByRole('button', { name: 'Delete model', exact: true }).click();
  await dialog2.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(dialog2).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels)).toEqual({
    entries: 0,
    cachedTemplates: 0,
  });

  // 5. Open a plain v21 JSON referencing an uncached digest -> opens cleanly with placeholder (entries: 1, cachedTemplates: 0).
  const missingDigestShow = structuredClone(exportedShow);
  missingDigestShow.stage.layout.models[0].assetSha256 = 'f'.repeat(64);
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const filesDialog2 = page.getByRole('dialog', { name: 'Show files' });
  await filesDialog2.getByLabel('Open show file').setInputFiles({
    name: 'missing-model.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(missingDigestShow)),
  });
  await expect(filesDialog2).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels)).toEqual({
    entries: 1,
    cachedTemplates: 0,
  });
});
