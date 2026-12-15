import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCompressedUserGlb, observeBasisWorker } from '../support/compressed-user-glb.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const appDir = path.join(root, 'desktop', 'build', 'app');

async function closeTestApp(app) {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1;
  });
  await app.close();
}

test('built Desktop imports a Meshopt and Basis ETC1S GLB without network requests', async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'stageforge-compressed-glb-'));
  let app;
  try {
    app = await electron.launch({
      executablePath: createRequire(import.meta.url)('electron'),
      args: [appDir, `--user-data-dir=${profile}`, '--disable-background-networking'],
    });
    const page = await app.firstWindow();
    await app.evaluate(({ session }) => {
      globalThis.codecNetworkRequests = [];
      session.defaultSession.webRequest.onBeforeRequest(
        { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
        ({ url }, done) => {
          globalThis.codecNetworkRequests.push(url);
          done({ cancel: true });
        },
      );
    });
    await page.addInitScript(observeBasisWorker);
    const errors = [];
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' || /Content Security Policy/.test(message.text())) errors.push(message.text());
    });
    await page.goto('stageforge://app/?probe');
    const design = page.getByRole('button', { name: 'Design stage', exact: true });
    const desk = page.getByTitle('Show desk (H)', { exact: true });
    const enter = page.getByRole('button', { name: 'Enter StageForge', exact: true });
    await expect(design.or(desk).or(enter).filter({ visible: true }).first()).toBeVisible();
    if (await enter.isVisible()) await enter.click();
    await expect(design.or(desk).filter({ visible: true }).first()).toBeVisible();
    if (!(await design.isVisible())) await desk.click();
    await design.click();

    const dialog = page.getByRole('dialog', { name: 'Stage designer' });
    await dialog.getByLabel('Upload custom GLB 3D model').setInputFiles({
      name: 'compressed-desktop.glb',
      mimeType: 'model/gltf-binary',
      buffer: await buildCompressedUserGlb(),
    });
    await expect(dialog.getByTestId('glb-preview-dimensions')).toContainText('2 m W × 1 m D × 2 m H');
    await dialog.getByRole('button', { name: 'Place model', exact: true }).click();
    await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
    const expectLoaded = () => expect.poll(async () => ({
      models: await page.evaluate(() => window.stageforgeProbe?.bundleAssetsDiagnostics().userModels),
      errors: [...errors],
    }), { timeout: 20_000 }).toEqual({ models: { entries: 1, cachedTemplates: 1 }, errors: [] });
    await expectLoaded();
    await expect.poll(() => page.evaluate(() => window.basisWorkerResults)).toEqual([[8, 8, 4]]);

    await page.reload();
    await expectLoaded();
    expect(await app.evaluate(() => globalThis.codecNetworkRequests)).toEqual([]);
    expect(requests.filter(url => /\/basis_transcoder[.-]/.test(url))).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    if (app) await closeTestApp(app);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

/** Build a valid binary glTF 2.0 (.glb) mesh with an embedded 2x2 PNG texture in BIN bufferView. */
function buildTexturedGlb() {
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
    'base64',
  );
  const positions = new Float32Array([-1, 0, -0.5, 1, 0, -0.5, 0, 2, 0.5]);
  const uvs = new Float32Array([0, 0, 1, 0, 0.5, 1]);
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
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0, mode: 4 }] }],
    materials: [{ name: 'StageTex', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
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

test('textured custom GLB loads under Electron CSP and survives reload via IndexedDB @safety', async () => {
  if (!existsSync(path.join(appDir, 'main.cjs')) || !existsSync(path.join(appDir, 'renderer', 'index.html'))) {
    throw new Error('desktop/build/app is missing: run `npm run desktop:prepare` first.');
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-glb-csp-'));
  const profile = `--user-data-dir=${path.join(tmp, 'profile')}`;
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [appDir, profile],
  });
  const cspOrRuntimeErrors = [];
  try {
    const page = await app.firstWindow();
    page.on('console', msg => {
      if (msg.type() === 'error' || /Content Security Policy/i.test(msg.text())) {
        cspOrRuntimeErrors.push(msg.text());
      }
    });
    page.on('pageerror', err => cspOrRuntimeErrors.push(err.message));

    const splashDismiss = page.getByRole('button', { name: /Enter StageForge|Skip|Dismiss|Close/i }).first();
    const designBtn = page.getByRole('button', { name: 'Design stage', exact: true });
    await expect(splashDismiss.or(designBtn).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
    if (!(await designBtn.isVisible())) await splashDismiss.click();
    await expect(designBtn).toBeVisible();

    await designBtn.click();
    const dialog = page.getByRole('dialog', { name: 'Stage designer' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Upload custom GLB 3D model').setInputFiles({
      name: 'electron-csp-prop.glb',
      mimeType: 'model/gltf-binary',
      buffer: buildTexturedGlb(),
    });
    const preview = dialog.getByTestId('glb-import-preview');
    await expect(preview).toBeVisible();
    await expect(dialog.getByTestId('glb-preview-dimensions')).toContainText('2 m W × 1 m D × 2 m H');
    // Cancel leaves zero models in the draft; re-uploading the same file and clicking Place model commits cleanly.
    await preview.getByRole('button', { name: 'Cancel import', exact: true }).click();
    await expect(preview).toHaveCount(0);
    await expect(dialog.getByLabel('Plan objects').locator('optgroup[label="Custom 3D models"]')).toHaveCount(0);

    await dialog.getByLabel('Upload custom GLB 3D model').setInputFiles({
      name: 'electron-csp-prop.glb',
      mimeType: 'model/gltf-binary',
      buffer: buildTexturedGlb(),
    });
    await expect(preview).toBeVisible();
    await dialog.getByRole('button', { name: 'Place model', exact: true }).click();
    await expect(dialog.getByTestId('selected-model-inspector')).toBeVisible();
    await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    const files = page.getByRole('dialog', { name: 'Show files', exact: true });
    await expect(files.getByText('electron-csp-prop.glb · venue-prop-glb')).toBeVisible();
    await expect(files.getByRole('button', { name: 'Replace electron-csp-prop.glb…' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(files).toBeHidden();

    // Reload under stageforge://app custom protocol -> IndexedDB asset cache must still have bytes and zero CSP errors.
    await page.reload();
    await expect(designBtn.or(splashDismiss).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
    if (!(await designBtn.isVisible())) await splashDismiss.click();

    await designBtn.click();
    const dialog2 = page.getByRole('dialog', { name: 'Stage designer' });
    await expect(dialog2).toBeVisible();
    const optionCount = await dialog2.getByLabel('Plan objects').locator('optgroup[label="Custom 3D models"] option').count();
    expect(optionCount).toBe(1);
    // Select the model and confirm no "placeholder — GLB bytes are not cached" warning appears!
    const val = await dialog2.getByLabel('Plan objects').locator('optgroup[label="Custom 3D models"] option').first().getAttribute('value');
    await dialog2.getByLabel('Plan objects').selectOption(val);
    await expect(dialog2.getByTestId('selected-model-quest-report')).toBeVisible();
    await expect(dialog2.getByText(/Showing bounding-box placeholder/i)).toHaveCount(0);
    expect(cspOrRuntimeErrors, 'zero CSP or runtime errors loading textured GLB in Electron').toEqual([]);
  } finally {
    await closeTestApp(app);
    await rm(tmp, { recursive: true, force: true });
  }
});

test('built Desktop lights and restores an imported performer under the app protocol', async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'stageforge-performer-'));
  let app;
  try {
    app = await electron.launch({
      executablePath: createRequire(import.meta.url)('electron'),
      args: [appDir, `--user-data-dir=${profile}`, '--disable-background-networking'],
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' || /Content Security Policy/i.test(message.text())) errors.push(message.text());
    });
    await page.goto('stageforge://app/?probe');
    const design = page.getByRole('button', { name: 'Design stage', exact: true });
    const desk = page.getByTitle('Show desk (H)', { exact: true });
    const enter = page.getByRole('button', { name: 'Enter StageForge', exact: true });
    await expect(design.or(desk).or(enter).filter({ visible: true }).first()).toBeVisible();
    if (await enter.isVisible()) await enter.click();
    if (!(await design.isVisible())) await desk.click();
    await design.click();

    const dialog = page.getByRole('dialog', { name: 'Stage designer' });
    await dialog.getByLabel('Upload performer GLB').setInputFiles(path.join(root, 'public', 'models', 'humans', 'button-up-relaxed-near.glb'));
    await dialog.getByRole('button', { name: 'Place performer', exact: true }).click();
    await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
    const expectLoaded = () => expect.poll(
      () => page.evaluate(() => window.stageforgeProbe?.bundleAssetsDiagnostics().userModelStatus),
      { timeout: 20_000 },
    ).toMatchObject({ settled: true, loaded: 1, placeholder: 0, fallbackMaterials: 0 });
    await expectLoaded();
    await page.reload();
    await expectLoaded();
    expect(errors).toEqual([]);
  } finally {
    if (app) await closeTestApp(app);
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
