import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const resourceName = 'tour-arch.glb';
const firstMesh = await readFile(new URL('../../public/models/humans/button-up-attentive-far.glb', import.meta.url));
const secondMesh = await readFile(new URL('../../public/models/humans/cargo-attentive-far.glb', import.meta.url));
const screenImage = await readFile(new URL('../fixtures/sprint23-colour-bars.png', import.meta.url));
const legacyShow = JSON.parse(await readFile(new URL('../fixtures/legacy-v1.stageforge.show.json', import.meta.url), 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const asUpload = (name, mimeType, buffer) => ({ name, mimeType, buffer: Buffer.from(buffer) });
const zipUpload = (entries, name = 'asset-show.stageforge.zip') => asUpload(name, 'application/zip', zipSync(entries));
const readManifest = entries => JSON.parse(strFromU8(entries['manifest.json']));
const diagnostics = page => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics());
const baseline = { retainedBytes: 0, gpuHandles: 0, objectUrls: 0 };
const undo = page => page.getByRole('button', { name: 'Undo document edit', exact: true });
const redo = page => page.getByRole('button', { name: 'Redo document edit', exact: true });

async function files(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Show files', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

async function assertOutputsOff(page) {
  expect(await page.evaluate(() => [window.stageforgeProbe.dmxArmed(), window.stageforgeProbe.dmxLive()])).toEqual([false, false]);
}

async function importMvr(page, mesh, rigName) {
  const scene = `<?xml version="1.0" encoding="UTF-8"?>
<GeneralSceneDescription verMajor="1" verMinor="6" provider="Console export">
  <Scene><Layers><Layer uuid="00000000-0000-4000-8000-000000000010" name="${rigName}"><ChildList>
    <Truss uuid="00000000-0000-4000-8000-000000000011" name="Tour truss">
      <Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,4500}</Matrix><Geometries/><ChildList/>
    </Truss>
    <Support uuid="00000000-0000-4000-8000-000000000012" name="Tour arch">
      <Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,5000}</Matrix>
      <Geometries><Geometry3D fileName="${resourceName}"/></Geometries>
    </Support>
  </ChildList></Layer></Layers></Scene>
</GeneralSceneDescription>`;
  const panel = await files(page);
  const archive = zipSync({ 'GeneralSceneDescription.xml': strToU8(scene), [resourceName]: mesh });
  await panel.getByLabel('Open show file').setInputFiles(asUpload('tour-rig.mvr', 'application/octet-stream', archive));
  const preflight = page.getByRole('dialog', { name: 'MVR import preflight' });
  await preflight.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(preflight).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(rigName);
}

async function downloadFile(page, panel, label) {
  const transfer = page.waitForEvent('download');
  await panel.getByRole('button', { name: label }).click();
  const file = await transfer;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

async function downloadBundle(page, panel) {
  const result = await downloadFile(page, panel, 'Save show bundle');
  expect(result.name).toMatch(/\.stageforge\.zip$/);
  return result;
}

function expectResource(entries, bytes) {
  const manifest = readManifest(entries);
  expect(manifest).toMatchObject({ format: 'stageforge-bundle', version: 2 });
  expect(manifest.assets).toHaveLength(1);
  const asset = manifest.assets[0];
  const digest = sha256(bytes);
  expect(asset).toMatchObject({
    id: resourceName, role: 'mvr-resource', name: resourceName, required: true,
    bytes: bytes.length, sha256: digest, path: `assets/${digest}`,
    provenance: { originalName: resourceName },
  });
  expect(Buffer.from(entries[asset.path])).toEqual(bytes);
  return asset;
}

function replaceShow(entries, update) {
  const show = JSON.parse(strFromU8(entries['show.json']));
  update(show);
  const bytes = strToU8(JSON.stringify(show));
  const manifest = { ...readManifest(entries), show: { bytes: bytes.length, sha256: sha256(bytes) } };
  return { ...entries, 'show.json': bytes, 'manifest.json': strToU8(JSON.stringify(manifest)) };
}

function withScreenImage(entries) {
  const name = 'tour-screen.png';
  const path = `media/image/${name}`;
  const result = replaceShow(entries, show => {
    show.rig.ledWall.enabled = true;
    show.look.led = { ...show.look.led, enabled: true, brightness: 1, visualMode: 'custom' };
    show.media = { music: { kind: 'none', name: '', playing: false }, screen: { kind: 'image', target: 'main-led', name, playing: false } };
  });
  const manifest = readManifest(result);
  manifest.media.push({ kind: 'image', name, path, mime: 'image/png', bytes: screenImage.length, sha256: sha256(screenImage), durationSec: null });
  return { ...result, [path]: screenImage, 'manifest.json': strToU8(JSON.stringify(manifest)) };
}

test('a real MVR resource saves and reopens offline in a fresh profile @safety', async ({ page, browser }) => {
  await page.goto('/?probe');
  await importMvr(page, firstMesh, 'Offline tour');
  const panel = await files(page);
  await page.context().setOffline(true);
  const saved = await downloadBundle(page, panel);
  expectResource(unzipSync(saved.bytes), firstMesh);
  await assertOutputsOff(page);

  const baseURL = test.info().project.use.baseURL;
  const appOrigin = new URL(baseURL).origin;
  const fresh = await browser.newContext({ baseURL, acceptDownloads: true });
  try {
    // A clean browser can fetch its local app shell without access to any external service.
    await fresh.route(/^https?:\/\//, route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
    const second = await fresh.newPage();
    await second.goto('/?probe');
    const open = await files(second);
    await expect.poll(() => diagnostics(second)).toMatchObject(baseline);
    await fresh.setOffline(true);
    await open.getByLabel('Open show file').setInputFiles(asUpload(saved.name, 'application/zip', saved.bytes));
    await expect(open).toBeHidden();
    await expect.poll(() => diagnostics(second)).toMatchObject({ retainedBytes: firstMesh.length });
    const reopened = await files(second);
    await expect(reopened.getByText('Offline tour', { exact: true })).toBeVisible();
    expectResource(unzipSync((await downloadBundle(second, reopened)).bytes), firstMesh);
    await assertOutputsOff(second);

    // Resolve the reopened GLB back through the MVR passthrough exporter too.
    await fresh.setOffline(false);
    const exportedMvr = await downloadFile(second, reopened, /Rig for consoles and visualizers/);
    const mvrEntries = unzipSync(exportedMvr.bytes);
    expect(Buffer.from(mvrEntries[resourceName])).toEqual(firstMesh);
    expect(strFromU8(mvrEntries['GeneralSceneDescription.xml'])).toContain(`fileName="${resourceName}"`);
  } finally {
    await fresh.close();
  }
});

test('corrupt and missing required V2 assets leave the active desk unchanged @safety', async ({ page }) => {
  await page.goto('/?probe');
  await importMvr(page, firstMesh, 'Protected tour');
  const panel = await files(page);
  const entries = unzipSync((await downloadBundle(page, panel)).bytes);
  const asset = expectResource(entries, firstMesh);
  const candidate = replaceShow(entries, show => { show.rig.name = 'Rejected tour'; });
  const snapshot = () => page.evaluate(() => ({
    show: window.stageforgeProbe.authoredDocument(),
    assets: window.stageforgeProbe.bundleAssetsDiagnostics(),
  }));
  const before = await snapshot();
  const changed = Buffer.from(candidate[asset.path]);
  changed[changed.length - 1] ^= 1;
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await panel.getByLabel('Open show file').setInputFiles(zipUpload({ ...candidate, [asset.path]: changed }, 'corrupt.stageforge.zip'));
  await expect(panel.getByRole('status').filter({ hasText: /integrity|digest|hash/i })).toContainText(resourceName);
  expect(await snapshot()).toEqual(before);

  delete candidate[asset.path];
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await panel.getByLabel('Open show file').setInputFiles(zipUpload(candidate, 'missing.stageforge.zip'));
  await expect(panel.getByRole('status').filter({ hasText: /missing|required/i })).toContainText(resourceName);
  expect(await snapshot()).toEqual(before);
  await expect(panel.getByText('Protected tour', { exact: true })).toBeVisible();
  await assertOutputsOff(page);
});

test('loose relink validates required assets, keeps the desk on Cancel and shows optional placeholders @safety', async ({ page }) => {
  await page.goto('/?probe');
  await importMvr(page, firstMesh, 'Loose tour');
  let panel = await files(page);
  const canonical = await downloadFile(page, panel, 'Save show JSON');
  const canonicalDoc = JSON.parse(canonical.bytes.toString('utf8'));
  expect(canonicalDoc.format).toBe('stageforge-show');
  expect(canonicalDoc.version).toBeGreaterThanOrEqual(4);
  expect(canonicalDoc.$schema).toMatch(/show-v\d+\.schema\.json$/);
  expect(canonicalDoc.rig?.name).toBe('Loose tour');
  const saved = await downloadFile(page, panel, 'Save loose show + assets');
  expect(saved.name).toMatch(/\.stageforge\.loose\.json$/);
  await panel.getByRole('button', { name: 'Close Show files', exact: true }).click();
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await importMvr(page, secondMesh, 'Existing tour');

  const showName = () => page.evaluate(() => window.stageforgeProbe.rig().name);
  const before = await diagnostics(page);
  const relink = page.getByRole('dialog', { name: 'Relink assets for Loose tour', exact: true });
  const openLoose = async upload => {
    panel = await files(page);
    if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
      page.once('dialog', (d) => void d.accept());
    }
    await panel.getByLabel('Open show file').setInputFiles(upload);
    await expect(relink).toBeVisible();
  };
  const upload = asUpload(saved.name, 'application/json', saved.bytes);
  await openLoose(upload);
  await relink.getByRole('button', { name: 'Open show', exact: true }).click();
  await expect(relink.getByRole('alert')).toContainText(/missing|required/i);
  const corrupt = Buffer.from(firstMesh);
  corrupt[corrupt.length - 1] ^= 1;
  const choose = relink.getByLabel('Choose asset files', { exact: true });
  await choose.setInputFiles(asUpload(resourceName, 'model/gltf-binary', corrupt));
  await relink.getByRole('button', { name: 'Open show', exact: true }).click();
  await expect(relink.getByRole('alert')).toContainText(/integrity|digest|hash/i);
  await relink.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(relink).toBeHidden();
  expect(await showName()).toBe('Existing tour');
  expect(await diagnostics(page)).toEqual(before);

  await openLoose(upload);
  await choose.setInputFiles(asUpload(resourceName, 'model/gltf-binary', firstMesh));
  await relink.getByRole('button', { name: 'Open show', exact: true }).click();
  await expect(relink).toBeHidden();
  await expect.poll(showName).toBe('Loose tour');
  panel = await files(page);
  const linked = expectResource(unzipSync((await downloadBundle(page, panel)).bytes), firstMesh);
  await panel.getByRole('button', { name: 'Close Show files', exact: true }).click();

  const optional = JSON.parse(saved.bytes.toString('utf8'));
  optional.assets[0].required = false;
  await openLoose(asUpload(saved.name, 'application/json', strToU8(JSON.stringify(optional))));
  await relink.getByRole('button', { name: 'Open show', exact: true }).click();
  await expect(relink).toBeHidden();
  await expect.poll(() => diagnostics(page)).toMatchObject(baseline);
  panel = await files(page);
  await expect(panel.getByText(/Missing optional asset \(placeholder\)/)).toContainText(resourceName);
  const placeholder = unzipSync((await downloadBundle(page, panel)).bytes);
  expect(readManifest(placeholder).assets).toEqual([{ ...linked, required: false }]);
  expect(placeholder[linked.path]).toBeUndefined();
  await assertOutputsOff(page);
});

test('same-named MVR replacements survive Viewer, undo and redo before all asset handles are evicted @safety', async ({ page }) => {
  await page.goto('/?probe');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.bundleAssetsDiagnostics === 'function');
  await expect.poll(() => diagnostics(page)).toMatchObject(baseline);
  await importMvr(page, firstMesh, 'Tour asset revisions');
  let panel = await files(page);
  const bundleA = unzipSync((await downloadBundle(page, panel)).bytes);
  const assetA = expectResource(bundleA, firstMesh);

  const replacing = page.waitForEvent('filechooser');
  await panel.getByRole('button', { name: `Replace ${resourceName}…`, exact: true }).click();
  await (await replacing).setFiles(asUpload(resourceName, 'model/gltf-binary', secondMesh));
  await expect.poll(() => diagnostics(page)).toMatchObject({ retainedBytes: firstMesh.length + secondMesh.length });
  const beforeViewer = await diagnostics(page);
  const digestB = sha256(secondMesh);
  expect(beforeViewer.activeAssets).toEqual([expect.objectContaining({ id: assetA.id, sha256: digestB })]);
  await panel.getByLabel('Open show in viewer').setInputFiles(zipUpload(withScreenImage(bundleA)));
  const exit = page.getByRole('button', { name: 'Exit viewer', exact: true });
  await expect(exit).toBeVisible();
  await expect.poll(async () => (await diagnostics(page)).gpuHandles).toBeGreaterThan(beforeViewer.gpuHandles);
  await expect.poll(async () => (await diagnostics(page)).objectUrls).toBeGreaterThan(beforeViewer.objectUrls);
  expect((await diagnostics(page)).suspendedAssets).toEqual([expect.objectContaining({ id: assetA.id, sha256: digestB })]);
  await assertOutputsOff(page);
  await exit.click();
  await expect(undo(page)).toBeEnabled();
  await expect.poll(() => diagnostics(page)).toMatchObject({
    retainedBytes: beforeViewer.retainedBytes,
    gpuHandles: beforeViewer.gpuHandles,
    objectUrls: beforeViewer.objectUrls,
    activeAssets: [expect.objectContaining({ id: assetA.id, sha256: digestB })],
    suspendedAssets: [],
  });

  await undo(page).click();
  await expect(redo(page)).toBeEnabled();
  panel = await files(page);
  expectResource(unzipSync((await downloadBundle(page, panel)).bytes), firstMesh);
  await panel.getByRole('button', { name: 'Close Show files', exact: true }).click();
  await redo(page).click();
  panel = await files(page);
  expectResource(unzipSync((await downloadBundle(page, panel)).bytes), secondMesh);
  await assertOutputsOff(page);

  const clean = { ...legacyShow, timeline: undefined, cues: legacyShow.cues.map(({ screen, ...cue }) => cue), media: undefined };
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await panel.getByLabel('Open show file').setInputFiles(asUpload('asset-free.stageforge.show.json', 'application/json', strToU8(JSON.stringify(clean))));
  await expect(panel).toBeHidden();
  await expect(undo(page)).toBeDisabled();
  await expect(redo(page)).toBeDisabled();
  await expect.poll(() => diagnostics(page)).toMatchObject({
    ...baseline, digests: 0, references: 0, activeAssets: [], suspendedAssets: [],
  });
  await assertOutputsOff(page);
});
