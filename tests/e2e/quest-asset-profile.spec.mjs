import { expect, test } from '@playwright/test';

/**
 * Assemble a binary glTF 2.0 (.glb) buffer from JSON + binary payload.
 */
function packTestGlb(doc, bin = new Uint8Array(0)) {
  const pad4 = n => (4 - (n % 4)) % 4;
  const rawJson = new TextEncoder().encode(JSON.stringify(doc));
  const jsonPad = pad4(rawJson.byteLength);
  const jsonLen = rawJson.byteLength + jsonPad;
  const binPad = pad4(bin.byteLength);
  const binLen = bin.byteLength + binPad;
  const hasBin = bin.byteLength > 0;
  const total = 12 + 8 + jsonLen + (hasBin ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(rawJson, 20);
  out.fill(0x20, 20 + rawJson.byteLength, 20 + jsonLen);
  if (hasBin) {
    const off = 20 + jsonLen;
    view.setUint32(off, binLen, true);
    view.setUint32(off + 4, 0x004e4942, true);
    out.set(bin, off + 8);
  }
  return Buffer.from(out);
}

/** Valid 2x2 solid-cyan PNG patched to custom IHDR dimensions, or real 2x2 PNG when dim === 2. */
const PNG_2X2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
  'base64',
);

function buildQuestFixtureGlb({ triangles, multiMaterial = false, includeUnusedImage = false, nodeInstances = 1 }) {
  const positions = new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0.5]);
  const uvs = new Float32Array([0, 0, 1, 0, 0.5, 1]);
  const posBytes = new Uint8Array(positions.buffer);
  const uvBytes = new Uint8Array(uvs.buffer);

  const primaryTris = multiMaterial ? triangles - 1 : triangles;
  const idxPrimary = new Uint16Array(primaryTris * 3);
  for (let i = 0; i < idxPrimary.length; i++) idxPrimary[i] = i % 3;
  const idxPrimaryBytes = new Uint8Array(idxPrimary.buffer);

  const idxSecondary = new Uint16Array(3);
  idxSecondary.set([0, 1, 2]);
  const idxSecondaryBytes = new Uint8Array(idxSecondary.buffer);

  const pad4 = n => (4 - (n % 4)) % 4;
  const offUv = posBytes.byteLength;
  const offIdx0 = offUv + uvBytes.byteLength;
  const offIdx1 = offIdx0 + idxPrimaryBytes.byteLength + pad4(idxPrimaryBytes.byteLength);
  const offImg0 = offIdx1 + idxSecondaryBytes.byteLength + pad4(idxSecondaryBytes.byteLength);
  const offImg1 = offImg0 + PNG_2X2.byteLength + pad4(PNG_2X2.byteLength);
  const totalBin = includeUnusedImage ? offImg1 + PNG_2X2.byteLength : offImg0 + PNG_2X2.byteLength;

  const bin = new Uint8Array(totalBin);
  bin.set(posBytes, 0);
  bin.set(uvBytes, offUv);
  bin.set(idxPrimaryBytes, offIdx0);
  bin.set(idxSecondaryBytes, offIdx1);
  bin.set(PNG_2X2, offImg0);
  if (includeUnusedImage) bin.set(PNG_2X2, offImg1);

  const primitives = [
    { attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0, mode: 4 },
  ];
  if (multiMaterial) {
    primitives.push({ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 3, material: 1, mode: 4 });
  }

  const bufferViews = [
    { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
    { buffer: 0, byteOffset: offUv, byteLength: uvBytes.byteLength },
    { buffer: 0, byteOffset: offIdx0, byteLength: idxPrimaryBytes.byteLength },
    { buffer: 0, byteOffset: offIdx1, byteLength: idxSecondaryBytes.byteLength },
    { buffer: 0, byteOffset: offImg0, byteLength: PNG_2X2.byteLength },
  ];
  const images = [{ bufferView: 4, mimeType: 'image/png' }];
  if (includeUnusedImage) {
    bufferViews.push({ buffer: 0, byteOffset: offImg1, byteLength: PNG_2X2.byteLength });
    images.push({ bufferView: 5, mimeType: 'image/png' });
  }

  const materials = [
    { name: 'BaseCoat', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
  ];
  if (multiMaterial) {
    materials.push({ name: 'SheerTrim', alphaMode: 'BLEND', doubleSided: true });
  }

  const nodes = Array.from({ length: nodeInstances }, () => ({ mesh: 0 }));

  return packTestGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: [{ name: 'HeroConsole', primitives }],
    materials,
    textures: [{ source: 0 }],
    images,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: idxPrimary.length, type: 'SCALAR' },
      { bufferView: 3, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews,
    buffers: [{ byteLength: bin.byteLength }],
  }, bin);
}

test('@safety Quest asset profile reports Quest OK and Over the Quest budget with exact excesses, warns without blocking placement, and updates cumulative XR draw-call totals', async ({ page }) => {
  const consoleErrors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', err => consoleErrors.push(err.message));

  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.bundleAssetsDiagnostics)).toBe('function');
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const stageBtn = page.getByRole('button', { name: 'Design stage', exact: true });
  await expect(showDesk.or(stageBtn).filter({ visible: true }).first()).toBeVisible();
  if (!(await stageBtn.isVisible())) await showDesk.click();

  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });

  await stageBtn.click();
  const dialog = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(dialog).toBeVisible();

  const upload = dialog.getByLabel('Upload custom GLB 3D model');

  // 1. Import a Quest-OK ordinary prop (2,400 tris, 2x2 PNG, 1 material/mesh, 1 draw call/view).
  const questOkGlb = buildQuestFixtureGlb({ triangles: 2_400 });
  await upload.setInputFiles({
    name: 'quest-ok-riser.glb',
    mimeType: 'model/gltf-binary',
    buffer: questOkGlb,
  });

  const previewReport = dialog.getByTestId('glb-preview-quest-report');
  await expect(previewReport).toBeVisible();
  await expect(previewReport).toHaveAttribute('data-quest-ok', 'true');
  await expect(dialog.getByTestId('glb-preview-desktop-badge')).toHaveText('Desktop OK');
  await expect(dialog.getByTestId('glb-preview-quest-badge')).toHaveText('Quest OK');
  await expect(dialog.getByTestId('glb-preview-quest-headline')).toContainText(
    'Quest OK · Ordinary prop (2,400 tris [ordinary prop tier], 2 px max texture, 1 material/mesh, 1 draw call/view)',
  );
  await expect(dialog.getByTestId('glb-preview-quest-scene-note')).toContainText(
    'Custom models use 1 of 165 draw calls and 2,400 of 420,000 triangles per view',
  );

  // M1 UI check: switching Role from Auto tier to Background prop warns immediately against the 1,500-triangle tier while Place model stays enabled!
  await dialog.getByTestId('glb-preview-quest-role').selectOption('background');
  await expect(previewReport).toHaveAttribute('data-quest-ok', 'false');
  await expect(dialog.getByTestId('glb-preview-quest-headline')).toContainText(
    'Over the Quest budget: 2,400 triangles (+900 over the 1,500 background prop budget)',
  );
  await expect(dialog.getByRole('button', { name: 'Place model', exact: true })).toBeEnabled();
  await dialog.getByTestId('glb-preview-quest-role').selectOption('hero');
  await expect(dialog.getByTestId('glb-preview-quest-headline')).toHaveText(
    'Quest OK · Hero model (2,400 tris, 2 px max texture, 1 material/mesh, 1 draw call/view)',
  );
  await dialog.getByTestId('glb-preview-quest-role').selectOption('auto');
  await expect(previewReport).toHaveAttribute('data-quest-ok', 'true');

  await dialog.getByRole('button', { name: 'Place model', exact: true }).click();
  const inspectorReport = dialog.getByTestId('selected-model-quest-report');
  await expect(inspectorReport).toBeVisible();
  await expect(inspectorReport).toHaveAttribute('data-quest-ok', 'true');
  await expect(dialog.getByTestId('selected-model-quest-headline')).toContainText('Quest OK · Ordinary prop');

  // Low 9 UI check: renaming, deselecting, and reselecting keeps the cached Quest report stable without flickering to missing/invalid.
  const nameInput = dialog.getByLabel('Model name');
  await nameInput.fill('Main Stage Riser');
  await nameInput.press('Enter');
  await expect(inspectorReport).toHaveAttribute('data-quest-ok', 'true');
  const firstModelVal = await dialog.getByLabel('Plan objects').inputValue();
  await dialog.getByLabel('Plan objects').selectOption('');
  await expect(inspectorReport).toHaveCount(0);
  await dialog.getByLabel('Plan objects').selectOption(firstModelVal);
  await expect(inspectorReport).toBeVisible();
  await expect(inspectorReport).toHaveAttribute('data-quest-ok', 'true');

  // 2. Import an Over-the-Quest-budget model (30,000 tris + 2-material mesh with doubleSided BLEND + 1 unused image).
  // Must warn clearly with exact excesses while keeping "Place model" enabled!
  const overBudgetGlb = buildQuestFixtureGlb({
    triangles: 30_000,
    multiMaterial: true,
    includeUnusedImage: true,
  });
  await upload.setInputFiles({
    name: 'over-budget-console.glb',
    mimeType: 'model/gltf-binary',
    buffer: overBudgetGlb,
  });

  await expect(previewReport).toBeVisible();
  await expect(previewReport).toHaveAttribute('data-quest-ok', 'false');
  await expect(dialog.getByTestId('glb-preview-desktop-badge')).toHaveText('Desktop OK');
  await expect(dialog.getByTestId('glb-preview-quest-badge')).toHaveText('Over the Quest budget');
  await expect(dialog.getByTestId('glb-preview-quest-headline')).toContainText(
    'Over the Quest budget: 30,000 triangles (+5,000 over the 25,000 hero model budget); Mesh "HeroConsole" uses 2 materials (+1 over 1 material per mesh)',
  );
  // Cumulative custom models per-view: 1 + (1 + 2) = 4 draw calls/view; 2,400 + (29,999 + 2) = 32,401 triangles/view.
  await expect(dialog.getByTestId('glb-preview-quest-scene-note')).toContainText(
    'Custom models use 4 of 165 draw calls and 32,401 of 420,000 triangles per view',
  );
  await expect(dialog.getByTestId('glb-preview-quest-tips')).toContainText('1 embedded image is not used by active materials');
  await expect(dialog.getByTestId('glb-preview-quest-tips')).toContainText('1 double-sided alpha-blended material renders in 2 passes per view');

  const placeBtn = dialog.getByRole('button', { name: 'Place model', exact: true });
  await expect(placeBtn).toBeEnabled();
  await placeBtn.click();

  await expect(inspectorReport).toHaveAttribute('data-quest-ok', 'false');
  await expect(dialog.getByTestId('selected-model-quest-headline')).toContainText('+5,000 over the 25,000 hero model budget');

  // 3. Low 6 UI check: Delete the over-budget model, preview a 164-node model (1 + 164 = 165 <= 165 -> Quest OK!),
  // then click Stage Designer Undo while the preview is open -> restored model bumps cumulative total to 4 + 164 = 168 > 165!
  await dialog.getByRole('button', { name: 'Delete model', exact: true }).click();
  const cumulativeOverGlb = buildQuestFixtureGlb({ triangles: 1, nodeInstances: 164 });
  await upload.setInputFiles({
    name: 'many-clamps.glb',
    mimeType: 'model/gltf-binary',
    buffer: cumulativeOverGlb,
  });
  await expect(previewReport).toHaveAttribute('data-quest-ok', 'true');
  await expect(dialog.getByTestId('glb-preview-quest-scene-note')).toContainText(
    'Custom models use 165 of 165 draw calls',
  );

  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(previewReport).toHaveAttribute('data-quest-ok', 'false');
  await expect(dialog.getByTestId('glb-preview-quest-headline')).toContainText(
    'Over the Quest budget: Custom models together use 168 draw calls per view (+3 over the 165 per-view XR ceiling)',
  );
  await expect(placeBtn).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel import', exact: true }).click();

  // 4. Apply design and verify both placed models load cleanly in the 3D engine with zero errors.
  await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(() => page.evaluate(() => {
    const s = window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus;
    return s?.settled && s?.loaded === 2 ? s : null;
  })).toBeTruthy();

  expect(consoleErrors).toEqual([]);
});
