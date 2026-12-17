import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync, zipSync } from 'fflate';
import { buildCompressedUserGlb, observeBasisWorker } from '../support/compressed-user-glb.mjs';
import { openDesk, openDesigner } from '../support/stage-designer.mjs';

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

test('compressed GLB lazily decodes Meshopt geometry and transcodes UASTC texture mips', async ({ page }) => {
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.addInitScript(observeBasisWorker);
  await openDesk(page);
  const dialog = await openDesigner(page);
  const codecChunks = () => requests.filter(url => /userGlb(?:Meshopt|Basis)[-.]/.test(url));
  expect(codecChunks()).toEqual([]);

  const upload = dialog.getByLabel('Upload custom GLB 3D model');
  await upload.setInputFiles({
    name: 'over-budget-compressed.glb',
    mimeType: 'model/gltf-binary',
    buffer: await buildCompressedUserGlb({
      mutate(doc) { doc.bufferViews[0].extensions.EXT_meshopt_compression.count = 2 ** 30; },
    }),
  });
  await expect(dialog.locator('footer p[role="status"]')).toContainText('decoded length');
  await expect(dialog.getByTestId('glb-import-preview')).toHaveCount(0);
  expect(codecChunks()).toEqual([]);

  await upload.setInputFiles({
    name: 'compressed-web.glb',
    mimeType: 'model/gltf-binary',
    buffer: await buildCompressedUserGlb({ uastc: true }),
  });
  await expect(dialog.getByTestId('glb-preview-dimensions')).toContainText('2 m W × 1 m D × 2 m H');
  await dialog.getByRole('button', { name: 'Place model', exact: true }).click();
  await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels))
    .toEqual({ entries: 1, cachedTemplates: 1 });
  await expect.poll(() => page.evaluate(() => window.basisWorkerResults)).toEqual([[8, 8, 4]]);
  const origin = new URL(page.url()).origin;
  expect(requests.filter(url => /^https?:/.test(url) && new URL(url).origin !== origin)).toEqual([]);
  expect(requests.filter(url => /\/basis_transcoder[.-]/.test(url))).toEqual([]);
});

for (const failure of ['corrupt mip bytes', 'no worker reply']) {
  test(`a compressed GLB stays a placeholder on Basis failure (${failure})`, async ({ page }) => {
    const stall = failure === 'no worker reply';
    if (stall) {
      await page.addInitScript(observeBasisWorker, { holdFirst: true, shortenTimeout: true });
    }
    await openDesk(page);
    const dialog = await openDesigner(page);
    await dialog.getByLabel('Upload custom GLB 3D model').setInputFiles({
      name: 'basis-failure.glb',
      mimeType: 'model/gltf-binary',
      buffer: await buildCompressedUserGlb({
        uastc: true,
        mutate(doc, bin) {
          if (stall) return;
          const start = doc.bufferViews[3].byteOffset;
          const mipOffset = Number(bin.readBigUInt64LE(start + 80));
          const mipLength = Number(bin.readBigUInt64LE(start + 88));
          bin.fill(0, start + mipOffset, start + mipOffset + mipLength);
        },
      }),
    });
    await expect(dialog.getByTestId('glb-import-preview')).toBeVisible();
    await dialog.getByRole('button', { name: 'Place model', exact: true }).click();
    await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
    await expect.poll(() => page.evaluate(() => {
      const { userModels, userModelStatus } = window.stageforgeProbe.bundleAssetsDiagnostics();
      return { userModels, settled: userModelStatus.settled, errors: Object.values(userModelStatus.loadErrors) };
    })).toEqual({
      userModels: { entries: 1, cachedTemplates: 0 },
      settled: true,
      errors: [stall ? 'The Basis Universal worker did not finish transcoding.' : 'This GLB has unreadable Basis Universal KTX2 texture data.'],
    });
  });
}

test('removing a compressed GLB terminates its held Basis worker before the next GLB transcodes', async ({ page }) => {
  await page.addInitScript(observeBasisWorker, { holdFirst: true });
  await openDesk(page);
  const designer = await openDesigner(page);
  const upload = designer.getByLabel('Upload custom GLB 3D model');
  const importButton = designer.getByRole('button', { name: 'Import GLB 3D model', exact: true });
  for (const { name, uastc } of [
    { name: 'held-model', uastc: false },
    { name: 'next-model', uastc: true },
  ]) {
    await upload.setInputFiles({
      name: `${name}.glb`,
      mimeType: 'model/gltf-binary',
      buffer: await buildCompressedUserGlb({ uastc }),
    });
    await designer.getByRole('button', { name: 'Place model', exact: true }).click();
    await expect(designer.getByLabel('Model name')).toHaveValue(name);
    await expect(importButton).toBeEnabled();
  }
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  const workerEvents = () => page.evaluate(() => window.basisWorkerEvents);
  await expect.poll(workerEvents).toEqual(['held transcode']);

  const edit = await openDesigner(page);
  await edit.getByLabel('Plan objects').selectOption({ label: 'held-model' });
  await edit.getByRole('button', { name: 'Delete model', exact: true }).click();
  await edit.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus), { timeout: 10_000 })
    .toMatchObject({ settled: true, loaded: 1, placeholder: 0, loadErrors: {} });
  expect(await workerEvents()).toEqual(['held transcode', 'terminated held transcode', 'posted transcode']);
  expect(await page.evaluate(() => window.basisWorkerResults)).toEqual([[8, 8, 4]]);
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
  page.once('dialog', (d) => void d.accept());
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

test('content-addressed GLB relink preserves both placements and reopens from a cold standalone XR profile', async ({ page, browser, baseURL }) => {
  const bytes = buildTexturedTestGlb();
  const name = 'shared-riser.glb';
  const digest = createHash('sha256').update(bytes).digest('hex');
  const assetPath = `assets/${digest}`;
  const upload = buffer => ({ name, buffer, mimeType: 'model/gltf-binary' });
  const openFiles = async target => {
    await target.getByRole('button', { name: 'Show files', exact: true }).click();
    return target.getByRole('dialog', { name: 'Show files', exact: true });
  };
  const save = async (target, files) => {
    const next = target.waitForEvent('download');
    await files.getByRole('button', { name: 'Save show bundle', exact: true }).click();
    return readFile(await (await next).path());
  };
  const bundle = buffer => ({ name: 'glb-show.stageforge.zip', buffer, mimeType: 'application/zip' });
  const status = target => target.evaluate(() => window.stageforgeProbe?.bundleAssetsDiagnostics().userModelStatus);

  await openDesk(page);
  const designer = await openDesigner(page);
  await designer.getByLabel('Design name').fill('Shared GLB show');
  for (const x of ['-2', '2']) {
    await designer.getByLabel('Upload custom GLB 3D model').setInputFiles(upload(bytes));
    await designer.getByTestId('glb-import-preview').getByRole('button', { name: 'Place model', exact: true }).click();
    await designer.getByLabel('Model X (m)').fill(x);
  }
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect.poll(() => status(page)).toMatchObject({ settled: true, loaded: 2 });
  const authoredFiles = await openFiles(page);
  await expect(authoredFiles.getByText(`${name} · venue-prop-glb`)).toBeVisible();
  await expect(authoredFiles.getByRole('button', { name: `Replace ${name}…`, exact: true })).toHaveCount(0);
  const archive = unzipSync(await save(page, authoredFiles));
  const authoredShow = JSON.parse(Buffer.from(archive['show.json']).toString());
  expect(authoredShow.stage.layout.models.map(m => m.assetSha256)).toEqual([digest, digest]);
  expect(Buffer.from(archive[assetPath])).toEqual(bytes);
  delete archive[assetPath];
  // Release the authored Studio renderer before opening each cold profile.
  await page.close();

  const cold = await browser.newContext({ baseURL, acceptDownloads: true });
  let restored;
  try {
    const studio = await cold.newPage();
    studio.on('dialog', dialog => dialog.accept());
    await openDesk(studio);
    const previewOnly = await openDesigner(studio);
    await previewOnly.getByLabel('Upload custom GLB 3D model').setInputFiles(upload(bytes));
    await previewOnly.getByTestId('glb-import-preview').getByRole('button', { name: 'Cancel import', exact: true }).click();
    await studio.keyboard.press('Escape');
    await expect(previewOnly).toBeHidden();

    const open = await openFiles(studio);
    await open.getByLabel('Open show file').setInputFiles(bundle(Buffer.from(zipSync(archive))));
    await expect(open).toBeHidden();
    await expect.poll(() => status(studio)).toMatchObject({ settled: true, loaded: 0, placeholder: 2 });
    const missingDesigner = await openDesigner(studio);
    await missingDesigner.getByLabel('Plan objects').selectOption(`m:${authoredShow.stage.layout.models[0].id}`);
    await expect(missingDesigner.getByTestId('selected-model-inspector')).toContainText('GLB bytes are not cached');
    await expect(missingDesigner.getByTestId('stage-models-overview-notice')).toContainText('(not cached)');
    await studio.keyboard.press('Escape');
    await expect(missingDesigner).toBeHidden();

    const repair = await openFiles(studio);
    const relink = repair.getByRole('button', { name: `Relink ${name}…`, exact: true });
    const chooseRelink = async buffer => {
      const chooser = studio.waitForEvent('filechooser');
      await relink.click();
      await (await chooser).setFiles(upload(buffer));
    };
    const different = Buffer.from(bytes);
    different[different.length - 1] ^= 1;
    await chooseRelink(different);
    await expect(repair).toContainText('SHA-256 mismatch');
    await expect.poll(() => status(studio)).toMatchObject({ loaded: 0, placeholder: 2 });
    await chooseRelink(bytes);
    await expect(relink).toHaveCount(0);
    await expect.poll(() => status(studio)).toMatchObject({ settled: true, loaded: 2, placeholder: 0 });
    restored = await save(studio, repair);
    const repaired = unzipSync(restored);
    expect(Buffer.from(repaired[assetPath])).toEqual(bytes);
    const savedShow = JSON.parse(Buffer.from(repaired['show.json']).toString());
    expect(savedShow.stage.layout.models).toEqual(authoredShow.stage.layout.models);

    const openJson = async (files, show) => {
      await files.getByLabel('Open show file').setInputFiles({
        name: 'switch.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
      });
      await expect(files).toBeHidden();
    };
    const toasts = studio.getByTestId('toast-queue');
    const mixedShow = structuredClone(authoredShow);
    mixedShow.rig.name = 'Cached and missing GLBs';
    Object.assign(mixedShow.stage.layout.models[1], { name: 'Missing sibling prop', assetSha256: '8'.repeat(64) });
    await expect.poll(() => countCachedAssetsInIdb(studio)).toBe(1);
    await openJson(repair, mixedShow);
    await expect(toasts).toContainText(/Placeholder 3D models: Missing sibling prop \(not cached\)/);
    await expect.poll(() => status(studio)).toMatchObject({ settled: true, loaded: 1, placeholder: 1 });

    const heldDigest = '9'.repeat(64);
    await studio.evaluate(digestToHold => {
      const get = IDBObjectStore.prototype.get;
      window.heldModelReads = [];
      IDBObjectStore.prototype.get = function (key) {
        if (this.name !== 'assets' || key !== digestToHold) return get.call(this, key);
        const request = { result: undefined };
        window.heldModelReads.push(() => request.onsuccess());
        return request;
      };
      window.releaseModelReads = () => {
        IDBObjectStore.prototype.get = get;
        for (const release of window.heldModelReads) release();
      };
    }, heldDigest);
    const oldShow = structuredClone(authoredShow);
    oldShow.rig.name = 'Old show with an uncached model';
    for (const model of oldShow.stage.layout.models) model.assetSha256 = heldDigest;
    const nextShow = structuredClone(authoredShow);
    nextShow.rig.name = 'New show with no custom models';
    delete nextShow.stage.layout.models;
    await openJson(await openFiles(studio), oldShow);
    // The engine and show-open notice each wait on the old show's missing digest.
    await expect.poll(() => studio.evaluate(() => window.heldModelReads.length)).toBeGreaterThanOrEqual(2);
    await openJson(await openFiles(studio), nextShow);
    await studio.evaluate(async () => {
      window.releaseModelReads();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await expect(toasts).toContainText(`Opened ${nextShow.rig.name}`);
    await expect(toasts).not.toContainText(/Opened Old show with an uncached model[^.]*\. Placeholder 3D models:/);
  } finally {
    await cold.close();
  }

  const reimport = await browser.newContext({ baseURL, acceptDownloads: true });
  try {
    const studio = await reimport.newPage();
    await openDesk(studio);
    const open = await openFiles(studio);
    await open.getByLabel('Open show file').setInputFiles(bundle(Buffer.from(zipSync(archive))));
    await expect(open).toBeHidden();
    await expect.poll(() => status(studio)).toMatchObject({ settled: true, placeholder: 2 });
    const repair = await openDesigner(studio);
    await repair.getByLabel('Upload custom GLB 3D model').setInputFiles(upload(bytes));
    await repair.getByTestId('glb-import-preview').getByRole('button', { name: 'Place model', exact: true }).click();
    await repair.getByRole('button', { name: 'Apply design', exact: true }).click();
    await expect.poll(() => status(studio)).toMatchObject({ settled: true, loaded: 3 });
    const saved = unzipSync(await save(studio, await openFiles(studio)));
    expect(Buffer.from(saved[assetPath])).toEqual(bytes);
  } finally {
    await reimport.close();
  }

  const xr = await browser.newContext({ baseURL });
  try {
    const standalone = await xr.newPage();
    await standalone.goto('/xr-show.html?probe&no-sw&show=signal-tower');
    await standalone.getByTestId('xr-open-bundle-input').setInputFiles(bundle(restored));
    await expect(standalone).toHaveURL(/xr-show\.html\?walk=/);
    await expect.poll(() => standalone.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 20_000 }).toMatchObject({
      title: 'Shared GLB show',
      userModels: { entries: 2, cachedTemplates: 1 },
      xrAdmission: { admittedCount: 2, placeholderCount: 0 },
    });
  } finally {
    await xr.close();
  }
});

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

/** Build a centered box GLB spanning [-half, -half, -half] .. [half, half, half] in raw units. */
function buildCenteredCubeGlb(half, mutate = () => {}) {
  const pos = new Float32Array([
    -half, -half, -half,  half, -half, -half,  half,  half, -half, -half,  half, -half,
    -half, -half,  half,  half, -half,  half,  half,  half,  half, -half,  half,  half,
  ]);
  const idx = new Uint16Array([
    0, 1, 2, 0, 2, 3,  4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1,  2, 6, 7, 2, 7, 3,
    0, 3, 7, 0, 7, 4,  1, 5, 6, 1, 6, 2,
  ]);
  const posBytes = new Uint8Array(pos.buffer);
  const idxBytes = new Uint8Array(idx.buffer);
  const bin = new Uint8Array(posBytes.byteLength + idxBytes.byteLength);
  bin.set(posBytes, 0);
  bin.set(idxBytes, posBytes.byteLength);
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-half, -half, -half], max: [half, half, half] },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  };
  mutate(doc);
  return packTestGlb(doc, bin);
}

async function countCachedAssetsInIdb(page) {
  return await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    if (!dbs.some(d => d.name === 'stageforge-asset-cache')) return 0;
    return await new Promise((resolve) => {
      const req = indexedDB.open('stageforge-asset-cache', 1);
      req.onerror = () => resolve(0);
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains('assets')) {
            db.close();
            resolve(0);
            return;
          }
          const tx = db.transaction('assets', 'readonly');
          const cReq = tx.objectStore('assets').count();
          cReq.onsuccess = () => { db.close(); resolve(cReq.result); };
          cReq.onerror = () => { db.close(); resolve(0); };
        } catch {
          db.close();
          resolve(0);
        }
      };
    });
  });
}

test('@safety V3 over-cap and external/data-URI GLBs fail before decoder allocation with zero outbound fetches, zero GLTFLoader loads, and zero partial state', async ({ page }) => {
  await openDesk(page);
  const dialog = await openDesigner(page);
  const appOrigin = new URL(page.url()).origin;

  const postOpenRequests = [];
  page.on('request', req => postOpenRequests.push(req.url()));

  const upload = dialog.getByLabel('Upload custom GLB 3D model');
  const statusRegion = dialog.locator('footer p[role="status"]');

  // 1. Over 15 MiB file byte cap
  await upload.setInputFiles({
    name: 'oversized.glb',
    mimeType: 'model/gltf-binary',
    buffer: Buffer.alloc(15 * 1024 * 1024 + 16),
  });
  await expect(statusRegion).toContainText(/15 MiB/i);

  // 2. Over 64-image count cap
  const png1x1 = Buffer.alloc(32);
  png1x1.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png1x1.writeUInt32BE(1, 16);
  png1x1.writeUInt32BE(1, 20);
  const posBytes = new Uint8Array(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0.5]).buffer);
  const bin65 = new Uint8Array(posBytes.byteLength + png1x1.byteLength);
  bin65.set(posBytes, 0);
  bin65.set(png1x1, posBytes.byteLength);
  const overImagesGlb = packTestGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: png1x1.byteLength },
    ],
    buffers: [{ byteLength: bin65.byteLength }],
    images: Array.from({ length: 65 }, () => ({ bufferView: 1, mimeType: 'image/png' })),
  }, bin65);
  await upload.setInputFiles({ name: 'many-images.glb', mimeType: 'model/gltf-binary', buffer: overImagesGlb });
  await expect(statusRegion).toContainText(/65 images.*maximum is 64/i);

  // 3. Over 150,000-triangle cap
  const overTriIndices = new Uint8Array(new Uint16Array(150_001 * 3).buffer);
  const binTri = new Uint8Array(posBytes.byteLength + overTriIndices.byteLength);
  binTri.set(posBytes, 0);
  binTri.set(overTriIndices, posBytes.byteLength);
  const overTrisGlb = packTestGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 150_001 * 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: overTriIndices.byteLength },
    ],
    buffers: [{ byteLength: binTri.byteLength }],
  }, binTri);
  await upload.setInputFiles({ name: 'over-tris.glb', mimeType: 'model/gltf-binary', buffer: overTrisGlb });
  await expect(statusRegion).toContainText(/150,000/);

  // 4. External buffer URI, external image URI, and data: URI GLBs
  const extBufGlb = buildCenteredCubeGlb(0.5, (doc) => {
    doc.buffers[0].uri = 'http://127.0.0.1:9/hostile.bin';
  });
  await upload.setInputFiles({ name: 'ext-buf.glb', mimeType: 'model/gltf-binary', buffer: extBufGlb });
  await expect(statusRegion).toContainText(/URI/i);

  const extImgGlb = buildCenteredCubeGlb(0.5, (doc) => {
    doc.images = [{ uri: 'https://evil.invalid/leak.png' }];
  });
  await upload.setInputFiles({ name: 'ext-img.glb', mimeType: 'model/gltf-binary', buffer: extImgGlb });
  await expect(statusRegion).toContainText(/URI/i);

  const dataImgGlb = buildCenteredCubeGlb(0.5, (doc) => {
    doc.images = [{ uri: 'data:image/png;base64,AAAA' }];
  });
  await upload.setInputFiles({ name: 'data-img.glb', mimeType: 'model/gltf-binary', buffer: dataImgGlb });
  await expect(statusRegion).toContainText(/URI/i);

  // Zero off-origin or data: requests, and zero GLTFLoader / userGlbParse decoder chunk requests!
  expect(postOpenRequests.filter(u => !u.startsWith(appOrigin))).toEqual([]);
  expect(postOpenRequests.filter(u => /GLTFLoader|userGlbParse/i.test(u))).toEqual([]);

  // Zero preview state, zero draft models, zero scene entries, zero IndexedDB entries.
  await expect(dialog.getByTestId('glb-import-preview')).toHaveCount(0);
  await expect(dialog.getByLabel('Plan objects').locator('optgroup[label="Custom 3D models"]')).toHaveCount(0);
  expect(await countCachedAssetsInIdb(page)).toBe(0);
  expect(await page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels)).toEqual({
    entries: 0,
    cachedTemplates: 0,
  });
});

test('@safety V3 1 m test cube pre-placement preview (units, pivot, Escape/Cancel 0-IDB), 2D/3D stage scale, cold V2 bundle reopen, move and Undo, and unsupported-material visible fallback', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const consoleNoise = [];
  page.on('console', msg => {
    if (msg.type() === 'error' || /THREE\.GLTFLoader/i.test(msg.text())) {
      consoleNoise.push(`${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', err => consoleNoise.push(err.message));

  await openDesk(page);
  const dialog = await openDesigner(page);

  // Build a centered 100 x 100 x 100 cube ([-50..50]) authored in centimetres (= exact 1 x 1 x 1 m when unit = 'cm').
  const cube100Cm = buildCenteredCubeGlb(50);
  const cubeSha256 = createHash('sha256').update(cube100Cm).digest('hex');

  // 1. Upload with initial unit 'm' -> pre-placement preview opens with 0 IndexedDB writes and 0 draft models.
  const upload = dialog.getByLabel('Upload custom GLB 3D model');
  await upload.setInputFiles({ name: 'test-cube-1m.glb', mimeType: 'model/gltf-binary', buffer: cube100Cm });
  const preview = dialog.getByTestId('glb-import-preview');
  const applyBtn = dialog.getByRole('button', { name: 'Apply design', exact: true });
  await expect(preview).toBeVisible();
  await expect(applyBtn).toBeDisabled();
  await expect(dialog.getByTestId('glb-preview-dimensions')).toContainText('100 m W × 100 m D × 100 m H');
  expect(await countCachedAssetsInIdb(page)).toBe(0);

  // L1: Picking an invalid GLB while a valid preview is open reports the error WITHOUT discarding the valid preview!
  const invalidFollowupGlb = buildCenteredCubeGlb(0.5, (doc) => {
    doc.buffers[0].uri = 'http://127.0.0.1:9/hostile.bin';
  });
  await upload.setInputFiles({ name: 'bad-second-pick.glb', mimeType: 'model/gltf-binary', buffer: invalidFollowupGlb });
  await expect(dialog.locator('.sd-footer p[role="status"]')).toContainText(/URI/i);
  await expect(preview).toBeVisible();
  await expect(dialog.getByTestId('glb-preview-dimensions')).toContainText('100 m W × 100 m D × 100 m H');

  // L2: Clicking footer Cancel while a preview is pending prompts discard confirmation instead of silently dropping it.
  await dialog.locator('.sd-footer').getByRole('button', { name: 'Cancel', exact: true }).click();
  const discardDialog = dialog.getByTestId('stage-designer-discard-confirm');
  await expect(discardDialog).toBeVisible();
  await discardDialog.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(discardDialog).toHaveCount(0);
  await expect(preview).toBeVisible();

  // Selecting a truss on the plan must NOT unmount or lose the pending GLB preview!
  const firstTrussId = await dialog.locator('[data-item="truss"]').first().getAttribute('data-id');
  await dialog.getByLabel('Plan objects').selectOption(`t:${firstTrussId}`);
  await expect(preview).toBeVisible();
  await dialog.getByLabel('Plan objects').selectOption('');
  await expect(preview).toBeVisible();

  // Switch preview unit to 'cm' -> live-recomputes 1 x 1 x 1 m bounds and +0.5 m base pivot shift!
  await preview.getByLabel('Preview model unit').selectOption('cm');
  await expect(dialog.getByTestId('glb-preview-dimensions')).toContainText('1 m W × 1 m D × 1 m H');
  await expect(dialog.getByTestId('glb-preview-bounds')).toContainText('X [-0.5 .. 0.5], Y [-0.5 .. 0.5], Z [-0.5 .. 0.5]');
  await expect(dialog.getByTestId('glb-preview-pivot')).toContainText('shifts Y by +0.5 m');

  // Toggle auto-ground pivot off and back on.
  const pivotCheck = preview.getByLabel('Preview auto-ground pivot');
  await pivotCheck.uncheck();
  await expect(dialog.getByTestId('glb-preview-pivot')).toContainText('Origin pivot');
  await pivotCheck.check();
  await expect(dialog.getByTestId('glb-preview-pivot')).toContainText('shifts Y by +0.5 m');

  // Escape cancels the preview FIRST (keeping Stage Designer open) with 0 IndexedDB writes.
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(applyBtn).toBeEnabled();
  await expect(dialog).toBeVisible();
  expect(await countCachedAssetsInIdb(page)).toBe(0);

  // Re-upload same file (proving input value cleared!) and test Cancel import button -> still 0 IndexedDB writes.
  await upload.setInputFiles({ name: 'test-cube-1m.glb', mimeType: 'model/gltf-binary', buffer: cube100Cm });
  await expect(preview).toBeVisible();
  await preview.getByRole('button', { name: 'Cancel import', exact: true }).click();
  await expect(preview).toHaveCount(0);
  expect(await countCachedAssetsInIdb(page)).toBe(0);

  // 2. Re-upload 1 m cube (importUnit remained 'cm') and click Place model -> verify 2D SVG footprint is 1 m x 1 m!
  await upload.setInputFiles({ name: 'test-cube-1m.glb', mimeType: 'model/gltf-binary', buffer: cube100Cm });
  await expect(dialog.getByTestId('glb-preview-dimensions')).toContainText('1 m W × 1 m D × 1 m H');
  await preview.getByRole('button', { name: 'Place model', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect(dialog.getByTestId('selected-model-inspector')).toBeVisible();
  expect(await countCachedAssetsInIdb(page)).toBe(1);

  const planPointsAttr = await dialog.locator('[data-item="model"] polygon').first().getAttribute('points');
  expect(planPointsAttr).toBeTruthy();
  const planCoords = planPointsAttr.trim().split(/\s+/).map(pair => pair.split(',').map(Number));
  const xs2d = planCoords.map(c => c[0]);
  const zs2d = planCoords.map(c => c[1]);
  expect(Math.max(...xs2d) - Math.min(...xs2d)).toBeCloseTo(1, 3);
  expect(Math.max(...zs2d) - Math.min(...zs2d)).toBeCloseTo(1, 3);

  // Also upload a second GLB with unsupported material extensions (`KHR_materials_transmission` + required `KHR_materials_pbrSpecularGlossiness`).
  const fallbackGlb = buildCenteredCubeGlb(0.5, (doc) => {
    doc.extensionsUsed = ['KHR_materials_transmission', 'KHR_materials_pbrSpecularGlossiness'];
    doc.extensionsRequired = ['KHR_materials_pbrSpecularGlossiness'];
    doc.materials = [
      { name: 'Glass', extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } },
      { name: 'SpecGloss', extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 1, 1, 1] } } },
    ];
    doc.meshes[0].primitives = [
      { ...doc.meshes[0].primitives[0], material: 0 },
      { ...doc.meshes[0].primitives[0], material: 1 },
    ];
  });
  const fallbackSha256 = createHash('sha256').update(fallbackGlb).digest('hex');

  await dialog.getByLabel('Import model unit').selectOption('m');
  await upload.setInputFiles({ name: 'unsupported-mat-prop.glb', mimeType: 'model/gltf-binary', buffer: fallbackGlb });
  await expect(preview).toBeVisible();
  await expect(dialog.getByTestId('glb-preview-warnings')).toContainText(/KHR_materials_pbrSpecularGlossiness.*KHR_materials_transmission.*amber fallback/i);
  await preview.getByRole('button', { name: 'Place model', exact: true }).click();
  await expect(dialog.getByTestId('selected-model-warnings')).toContainText(/amber fallback/i);
  await dialog.getByLabel('Model X (m)').fill('3');

  // Apply design and verify 3D world bounds of the 1 m cube + fallbackMaterials count + zero console warnings.
  await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(() => page.evaluate(() => {
    const s = window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus;
    return s?.settled && s?.loaded === 2 ? s : null;
  })).toBeTruthy();

  const liveStatus = await page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus);
  expect(liveStatus.placeholder).toBe(0);
  expect(liveStatus.fallbackMaterials).toBe(2);
  // First model is the 1 m cube at X = 0, Z = 0 -> world box [-0.5..0.5] in X and Z, and exact 1.0 m height!
  const cubeBox = liveStatus.worldBoxes.find(b => Math.abs(b[0] - (-0.5)) < 0.01);
  expect(cubeBox).toBeDefined();
  expect(cubeBox[3] - cubeBox[0]).toBeCloseTo(1, 3);
  expect(cubeBox[4] - cubeBox[1]).toBeCloseTo(1, 3);
  expect(cubeBox[5] - cubeBox[2]).toBeCloseTo(1, 3);
  expect(cubeBox[1]).toBeGreaterThan(0); // sits cleanly on top of the raised stage deck surface

  // 3. Export Show Bundle (.stageforge.zip) and verify original SHA-256 bytes of BOTH models are unmutated.
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const filesDialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(filesDialog).toBeVisible();
  const dlPromise = page.waitForEvent('download');
  await filesDialog.getByRole('button', { name: /Save show bundle/i }).click();
  const zipPath = await (await dlPromise).path();
  const zipBytes = new Uint8Array(await readFile(zipPath));
  const archive = unzipSync(zipBytes);
  expect(Buffer.from(archive[`assets/${cubeSha256}`]).equals(cube100Cm)).toBe(true);
  expect(Buffer.from(archive[`assets/${fallbackSha256}`]).equals(fallbackGlb)).toBe(true);

  // 4. Cold reopen in a brand-new isolated BrowserContext (empty IndexedDB & empty localStorage), then move & Undo!
  const coldContext = await browser.newContext();
  const coldConsoleNoise = [];
  try {
    const coldPage = await coldContext.newPage();
    coldPage.on('console', msg => {
      if (msg.type() === 'error' || /THREE\.GLTFLoader/i.test(msg.text())) {
        coldConsoleNoise.push(`${msg.type()}: ${msg.text()}`);
      }
    });
    coldPage.on('pageerror', err => coldConsoleNoise.push(err.message));

    await openDesk(coldPage);
    expect(await countCachedAssetsInIdb(coldPage)).toBe(0);

    await coldPage.getByRole('button', { name: 'Show files', exact: true }).click();
    const coldFiles = coldPage.getByRole('dialog', { name: 'Show files' });
    await coldFiles.getByLabel('Open show file').setInputFiles({
      name: 'cold-reopen.stageforge.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(zipBytes),
    });
    await expect(coldFiles).toBeHidden();

    await expect.poll(() => coldPage.evaluate(() => {
      const s = window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus;
      return s?.settled && s?.loaded === 2 ? s : null;
    })).toBeTruthy();

    const coldStatus = await coldPage.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus);
    expect(coldStatus.placeholder).toBe(0);
    expect(coldStatus.fallbackMaterials).toBe(2);
    const coldCubeBox = coldStatus.worldBoxes.find(b => Math.abs(b[0] - (-0.5)) < 0.01);
    expect(coldCubeBox).toBeDefined();
    expect(coldCubeBox[3] - coldCubeBox[0]).toBeCloseTo(1, 3);
    expect(coldCubeBox[4] - coldCubeBox[1]).toBeCloseTo(1, 3);
    expect(coldCubeBox[5] - coldCubeBox[2]).toBeCloseTo(1, 3);

    // Move the 1 m cube to X = -2.5 m in Stage Designer, Apply, verify 3D world bounds shifted, then Studio Undo restores X = 0!
    // M1: Stage Designer overview immediately announces the fallback-material model BEFORE selecting any object.
    const coldDesigner = await openDesigner(coldPage);
    await expect(coldDesigner.getByTestId('stage-models-overview-notice')).toContainText(/Amber fallback material on:.*unsupported-mat-prop/i);
    const cubeOptVal = await coldDesigner
      .getByLabel('Plan objects')
      .locator('optgroup[label="Custom 3D models"] option', { hasText: 'test-cube-1m' })
      .getAttribute('value');
    await coldDesigner.getByLabel('Plan objects').selectOption(cubeOptVal);
    await coldDesigner.getByLabel('Model X (m)').fill('-2.5');
    await coldDesigner.getByRole('button', { name: 'Apply design', exact: true }).click();
    await expect(coldDesigner).toBeHidden();

    await expect.poll(() => coldPage.evaluate(() => {
      const boxes = window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus.worldBoxes;
      return boxes.some(b => Math.abs(b[0] - (-3.0)) < 0.01 && Math.abs(b[3] - (-2.0)) < 0.01);
    })).toBe(true);

    const studioUndo = coldPage.getByRole('button', { name: /^Undo/ });
    await expect(studioUndo).toBeEnabled();
    await studioUndo.click();

    await expect.poll(() => coldPage.evaluate(() => {
      const boxes = window.stageforgeProbe.bundleAssetsDiagnostics().userModelStatus.worldBoxes;
      return boxes.some(b => Math.abs(b[0] - (-0.5)) < 0.01 && Math.abs(b[3] - 0.5) < 0.01);
    })).toBe(true);

    expect(await coldPage.evaluate(() => ({
      live: window.stageforgeProbe.dmxLive(),
      armed: window.stageforgeProbe.dmxArmed(),
    }))).toEqual({ live: false, armed: false });
    expect(coldConsoleNoise).toEqual([]);
  } finally {
    await coldContext.close();
  }

  // 5. Stored asset breaking a cap (e.g. 65 images > 64 cap) loads as a bounding-box placeholder AND surfaces a clear status notice in Stage Designer.
  const png1 = Buffer.alloc(32);
  png1.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png1.writeUInt32BE(1, 16);
  png1.writeUInt32BE(1, 20);
  const pos3 = new Uint8Array(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0.5]).buffer);
  const binStored = new Uint8Array(pos3.byteLength + png1.byteLength);
  binStored.set(pos3, 0);
  binStored.set(png1, pos3.byteLength);
  const legacyOverCapGlb = packTestGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos3.byteLength },
      { buffer: 0, byteOffset: pos3.byteLength, byteLength: png1.byteLength },
    ],
    buffers: [{ byteLength: binStored.byteLength }],
    images: Array.from({ length: 65 }, () => ({ bufferView: 1, mimeType: 'image/png' })),
  }, binStored);
  const legacyDigest = createHash('sha256').update(legacyOverCapGlb).digest('hex');

  await page.evaluate(async ({ digest, bytes }) => {
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('stageforge-asset-cache', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'sha256' });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('assets', 'readwrite');
        tx.objectStore('assets').put({
          sha256: digest,
          bytes: new Uint8Array(bytes),
          mime: 'model/gltf-binary',
          name: 'legacy-overcap.glb',
          storedAt: Date.now(),
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }, { digest: legacyDigest, bytes: [...legacyOverCapGlb] });

  const exportedShow = JSON.parse(new TextDecoder().decode(archive['show.json']));
  const legacyShow = structuredClone(exportedShow);
  legacyShow.stage.layout.models = [{
    ...legacyShow.stage.layout.models[0],
    name: 'legacy-overcap',
    assetSha256: legacyDigest,
  }];
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await filesDialog.getByLabel('Open show file').setInputFiles({
    name: 'legacy-overcap.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacyShow)),
  });
  await expect(filesDialog).toBeHidden();
  // Show-open toast immediately names the downgraded custom 3D model before opening Stage Designer!
  await expect(page.getByTestId('toast-queue')).toContainText(/Placeholder 3D models:.*legacy-overcap/i);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().userModels)).toEqual({
    entries: 1,
    cachedTemplates: 0,
  });

  const legacyDesigner = await openDesigner(page);
  // M1: Overview notice immediately names `legacy-overcap` BEFORE selecting the model in Plan objects!
  await expect(legacyDesigner.getByTestId('stage-models-overview-notice')).toContainText(/Placeholder 3D models:.*legacy-overcap/i);
  const legacyModelId = legacyShow.stage.layout.models[0].id;
  await legacyDesigner.getByLabel('Plan objects').selectOption(`m:${legacyModelId}`);
  await expect(legacyDesigner.getByTestId('selected-model-validation-error')).toContainText(/model exceeds current GLB limits.*65 images/i);

  expect(consoleNoise).toEqual([]);
});

test('performer GLB validates, round-trips in a cold bundle and stays out of Stage GLB and XR', async ({ page, browser, baseURL }) => {
  await installFakeWebXr(page);
  await openDesk(page);
  const bytes = await readFile(new URL('../../public/models/humans/button-up-relaxed-near.glb', import.meta.url));
  const upload = buffer => ({ name: 'guest-performer.glb', mimeType: 'model/gltf-binary', buffer });
  const digest = createHash('sha256').update(bytes).digest('hex');
  const status = target => target.evaluate(() => window.stageforgeProbe?.bundleAssetsDiagnostics().userModelStatus);

  const designer = await openDesigner(page);
  await designer.getByLabel('Design name').fill('Guest performer show');
  const input = designer.getByLabel('Upload performer GLB');
  const preview = designer.getByTestId('glb-import-preview');
  await input.setInputFiles(upload(buildTexturedTestGlb()));
  await expect(designer.getByText(/Performer GLB must be a grounded/)).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect.poll(() => status(page)).toMatchObject({ total: 0 });

  await input.setInputFiles(upload(bytes));
  await expect(preview.getByText('Preview performer: guest-performer')).toBeVisible();
  await expect(preview.getByTestId('glb-preview-quest-report')).toHaveCount(0);
  await input.setInputFiles(upload(Buffer.alloc(3 * 1024 * 1024 + 1)));
  await expect(designer.getByText(/exceeds the 3 MiB per-model limit/)).toBeVisible();
  await expect(preview.getByText('Preview performer: guest-performer')).toBeVisible();
  await expect.poll(() => status(page)).toMatchObject({ total: 0 });
  await preview.getByRole('button', { name: 'Place performer' }).click();
  await expect(designer.getByTestId('selected-model-inspector')).toContainText('Performer ·');
  await designer.getByLabel('Model X (m)').fill('2');
  await designer.getByLabel('Upload custom GLB 3D model').setInputFiles(upload(buildTexturedTestGlb()));
  await expect(preview.getByTestId('glb-preview-quest-scene-note')).toContainText('Custom models use 1 of 165 draw calls and 1 of 420,000 triangles per view');
  await preview.getByRole('button', { name: 'Cancel import' }).click();
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect.poll(() => status(page)).toMatchObject({ settled: true, loaded: 1, fallbackMaterials: 0 });

  const files = page.getByRole('dialog', { name: 'Show files', exact: true });
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const saving = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show bundle', exact: true }).click();
  const zip = await readFile(await (await saving).path());
  const entries = unzipSync(zip);
  const show = JSON.parse(Buffer.from(entries['show.json']).toString());
  expect(show.version).toBe(26);
  expect(show.stage.layout.models).toMatchObject([{ role: 'performer', assetSha256: digest, x: 2 }]);
  expect(Buffer.from(entries[`assets/${digest}`])).toEqual(bytes);

  const exporting = page.waitForEvent('download');
  await files.getByRole('button', { name: '3D scene GLB' }).click();
  const glb = await readFile(await (await exporting).path());
  const contents = glb.toString('utf8', 20, 20 + glb.readUInt32LE(12));
  expect(contents).not.toMatch(/guest-performer|button-up|Performer ·/);
  await files.getByRole('button', { name: 'Close Show files' }).click();

  await page.getByTestId('webxr-enter').click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().phase)).toBe('active');
  await expect.poll(() => status(page)).toMatchObject({ settled: true, total: 0 });
  await page.getByTestId('webxr-exit').click();
  await expect.poll(() => status(page)).toMatchObject({ settled: true, loaded: 1 });
  await page.close();

  const cold = await browser.newContext({ baseURL });
  const bundle = { name: 'guest.stageforge.zip', mimeType: 'application/zip', buffer: zip };
  try {
    const studio = await cold.newPage();
    await openDesk(studio);
    await studio.getByRole('button', { name: 'Show files', exact: true }).click();
    await studio.getByLabel('Open show file').setInputFiles(bundle);
    await expect.poll(() => status(studio)).toMatchObject({ settled: true, loaded: 1 });
    await studio.close();

    const xr = await cold.newPage();
    await xr.goto('/xr-show.html?probe&no-sw&show=signal-tower');
    await xr.getByTestId('xr-open-bundle-input').setInputFiles(bundle);
    await expect(xr).toHaveURL(/xr-show\.html\?walk=/);
    await expect.poll(() => xr.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 20_000 })
      .toMatchObject({ title: 'Guest performer show', userModels: { entries: 0, cachedTemplates: 0 } });
  } finally {
    await cold.close();
  }
});
