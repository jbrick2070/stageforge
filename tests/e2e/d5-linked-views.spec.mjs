import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

const source = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const keyLight = id(1);
const floorLight = id(2);
const stageCanvas = page => page.locator('.stage-viewport canvas');
const plan = page => page.getByTestId('linked-plan-pane');
const inspector = page => page.getByTestId('linked-selection-inspector');
const control = (page, name) => page.getByRole('button', { name, exact: true });
const feature = (page, id) => plan(page).locator(`[data-object-id="${id}"]`);
const diagnostics = page => page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics());

function showWithDurableObjects() {
  const show = structuredClone(source);
  show.$schema = show.$schema.replace('show-v3', 'show-v20');
  show.version = 20;
  show.rig.audioRig.crowdDensity = 0;
  show.look = {
    ...show.look, autoDirector: false, audioReactive: false, blackout: false,
    laser: { ...show.look.laser, enabled: false },
  };
  show.rig.trussPods[0].fixtures[0].unitOverrides = [{
    index: 0, unitId: keyLight, label: 'Tour key light', pose: { x: -2.5, y: -0.65, z: 1, yaw: 0 },
  }];
  show.rig.floorFx = [{
    id: 'floor-beam', modelName: 'Floor beam', type: 'floor_beam', count: 1,
    x: 1.5, z: 3.2, spread: 0, dmxUniverse: 2, dmxStartChannel: 101,
    unitOverrides: [{ index: 0, unitId: floorLight, label: 'Floor special' }],
  }];
  show.stage.layout.trusses[0].id = id(3);
  show.stage.layout.hangs.forEach((hang, index) => { hang.id = id(4 + index); });
  show.stage.layout.props[0].id = id(6);
  show.stage.organization = {
    layers: [{ id: id(7), name: 'Tour lighting' }],
    classes: [{ id: id(8), name: 'Key fixtures' }],
    members: [{ object: 'fixture:' + keyLight, layerId: id(7), classIds: [id(8)] }],
  };
  return show;
}

async function openFiles(page) {
  await control(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await expect(files).toBeVisible();
  return files;
}

async function openShow(page, show, viewer = false) {
  const files = await openFiles(page);
  if (!viewer && (await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await files.getByLabel(viewer ? 'Open show in viewer' : 'Open show file').setInputFiles({
    name: 'linked-views.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe(show.rig.name);
}

async function download(page, files, name) {
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name }).click();
  return readFile(await (await pending).path());
}

async function openDesk(page) {
  await page.goto('/?probe');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.linkedViewDiagnostics === 'function',
    undefined, { timeout: 30_000 });
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const views = control(page, 'Views');
  await expect(showDesk.or(views).filter({ visible: true }).first()).toBeVisible();
  if (!(await views.isVisible())) await showDesk.click();
  await assertSafeOutput(page);
}

async function assertSafeOutput(page) {
  expect(await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return { live: probe.dmxLive(), armed: probe.dmxArmed() };
  })).toEqual({ live: false, armed: false });
}

async function setViewsOpen(page, open) {
  if (await control(page, 'Top').isVisible() !== open) await control(page, 'Views').click();
}

async function setMode(page, label, mode) {
  await setViewsOpen(page, true);
  await control(page, label).click();
  await expect.poll(async () => (await diagnostics(page)).viewMode).toBe(mode);
}

async function enablePlan(page) {
  await setViewsOpen(page, true);
  await control(page, 'Linked 2D Plan').click();
  await setViewsOpen(page, false);
}

async function expectSelection(page, id) {
  await expect(inspector(page)).toHaveAttribute('data-id', id);
  await expect(feature(page, id)).toHaveAttribute('data-selected', 'true');
  await expect.poll(async () => {
    const { selected, visibleSelected } = await diagnostics(page);
    return [selected?.id, visibleSelected?.id];
  }).toEqual([id, id]);
}

test('deck detail preserves viewport picking on a platform fascia, legacy deck top and its stairs', async ({ page }) => {
  await openDesk(page);
  await enablePlan(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  const pick = async (id, surface, eye) => {
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().deckDetailActive)).toBe(true);
    await page.evaluate(({ eye, surface }) => window.stageforgeProbe.setCameraPose(eye, surface), { eye, surface });
    const box = await stageCanvas(page).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expectSelection(page, id);
  };
  await pick('p-apron', [0.85, 0.9, 6], [0.85, 1.2, 9]);
  await openLegacyArena(page);
  await pick('main-deck', [0.2, 1.8, 3.2], [0.2, 5, 8.5]);
  const tread = await page.evaluate(() => {
    const { deckAssembly, overheadDeck } = window.stageforgeProbe.getOfflineSessionHost();
    const mesh = deckAssembly.getObjectByName('Stair treads');
    const position = mesh.geometry.getAttribute('position');
    const point = mesh.position.clone();
    // The first stock box has 24 vertices. Aim at the centre of its top surface.
    for (let i = 0; i < 24; i++) {
      point.x += position.getX(i) / 24;
      point.y = Math.max(point.y, position.getY(i));
      point.z += position.getZ(i) / 24;
    }
    return { surface: mesh.localToWorld(point).toArray(),
      deckWidth: overheadDeck.geometry.parameters.width, deckDepth: overheadDeck.geometry.parameters.depth };
  });
  const [x, y, z] = tread.surface;
  expect(Math.abs(x) > tread.deckWidth / 2 || Math.abs(z) > tread.deckDepth / 2).toBe(true);
  await pick('main-deck', tread.surface, [x + Math.sign(x), y + 4, z + 2]);
  expect(await page.evaluate(surface => {
    const { linkedHighlight } = window.stageforgeProbe.getOfflineSessionHost();
    return linkedHighlight.box.containsPoint(linkedHighlight.position.clone().fromArray(surface));
  }, tread.surface)).toBe(true);
});

test('linked plan and real 3D picking share a durable fixture through editing, history, reopening and layers @safety', async ({ page }) => {
  await openDesk(page);
  await openShow(page, showWithDurableObjects());
  await enablePlan(page);
  await expect(stageCanvas(page)).toBeVisible();
  await expect(plan(page)).toBeVisible();
  await expect.poll(async () => (await diagnostics(page)).splitOpen).toBe(true);

  const frontTrussHit = feature(page, 'cl-front').locator('.linked-plan-hit');
  await frontTrussHit.click();
  await expectSelection(page, 'cl-front');
  await expect(feature(page, id(3))).toBeVisible();
  await expect(feature(page, id(4))).toBeVisible();
  await expect(feature(page, id(6))).toBeVisible();
  await expect(feature(page, 'main-deck')).toBeVisible();
  await expect(feature(page, 'side-led')).toBeVisible();
  await feature(page, keyLight).click();
  await expectSelection(page, keyLight);
  await expect(inspector(page)).toContainText('Tour key light');
  await expect(inspector(page)).toContainText(keyLight);
  await expect(inspector(page)).toContainText('Tour lighting');
  await expect(inspector(page)).toContainText('Key fixtures');
  await expect(inspector(page)).toContainText(/U1[.\s]+001/);

  await setViewsOpen(page, true);
  await control(page, 'Frame').click();
  await setViewsOpen(page, false);
  await expect.poll(async () => (await diagnostics(page)).selectedScreenPoint).not.toBeNull();
  const { selectedScreenPoint: point } = await diagnostics(page);
  const canvas = await stageCanvas(page).boundingBox();
  expect(point.x).toBeGreaterThan(canvas.x);
  expect(point.x).toBeLessThan(canvas.x + canvas.width);
  expect(point.y).toBeGreaterThan(canvas.y);
  expect(point.y).toBeLessThan(canvas.y + canvas.height);
  await feature(page, floorLight).click();
  await expectSelection(page, floorLight);
  await page.mouse.click(point.x, point.y);
  await expectSelection(page, keyLight);
  await expect(feature(page, floorLight)).toHaveAttribute('aria-pressed', 'false');

  await inspector(page).getByRole('button', { name: 'Edit in Stage Designer' }).click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  const label = designer.getByRole('textbox', { name: 'Fixture label', exact: true });
  await expect(label).toHaveValue('Tour key light');
  await label.fill('Updated tour key');
  await designer.getByRole('button', { name: 'Save fixture unit', exact: true }).click();
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();
  await expectSelection(page, keyLight);
  await expect(inspector(page)).toContainText('Updated tour key');
  await control(page, 'Undo document edit').click();
  await expectSelection(page, keyLight);
  await expect(inspector(page)).toContainText('Tour key light');
  await control(page, 'Redo document edit').click();
  await expectSelection(page, keyLight);
  await expect(inspector(page)).toContainText('Updated tour key');

  const files = await openFiles(page);
  const saved = JSON.parse((await download(page, files, 'Save show JSON')).toString('utf8'));
  expect(saved.version).toBe(20);
  expect(saved.rig.trussPods[0].fixtures[0].unitOverrides[0]).toMatchObject({
    unitId: keyLight, label: 'Updated tour key',
  });
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await openShow(page, saved);
  await expectSelection(page, keyLight);
  await expect(inspector(page)).toContainText('Updated tour key');
  await setViewsOpen(page, true);
  await control(page, 'Frame').click();
  await setViewsOpen(page, false);
  await expect.poll(async () => (await diagnostics(page)).selectedScreenPoint).not.toBeNull();
  const { selectedScreenPoint: layerFixturePoint } = await diagnostics(page);

  const layers = page.locator('summary').filter({ hasText: /^Layers$/ });
  await layers.click();
  const hide = page.getByRole('checkbox', { name: 'Hide layer 1: Tour lighting' });
  const lock = page.getByRole('checkbox', { name: 'Lock layer 1: Tour lighting' });
  await hide.check();
  await expect(feature(page, keyLight)).toHaveCount(0);
  await expect(inspector(page)).not.toHaveAttribute('data-id', keyLight);
  await expect.poll(async () => {
    const { selected, visibleSelected } = await diagnostics(page);
    return [selected, visibleSelected];
  }).toEqual([null, null]);
  await layers.click();
  await page.mouse.click(layerFixturePoint.x, layerFixturePoint.y);
  await expect(inspector(page)).not.toHaveAttribute('data-id', keyLight);
  await layers.click();
  await hide.uncheck();
  await layers.click();
  await feature(page, keyLight).click();
  await expectSelection(page, keyLight);
  await layers.click();
  await lock.check();
  await layers.click();
  await expect(inspector(page).getByRole('button', { name: 'Edit in Stage Designer' })).toBeDisabled();
  await feature(page, floorLight).click();
  await feature(page, keyLight).click({ force: true });
  await expectSelection(page, floorLight);
  await page.mouse.click(layerFixturePoint.x, layerFixturePoint.y);
  await expectSelection(page, floorLight);
  await layers.click();
  await lock.uncheck();
  await layers.click();
  await feature(page, keyLight).click();
  await expectSelection(page, keyLight);
  await expect(inspector(page).getByRole('button', { name: 'Edit in Stage Designer' })).toBeEnabled();
  await assertSafeOutput(page);

  await page.reload();
  await openShow(page, saved);
  await enablePlan(page);
  await feature(page, keyLight).click();
  await expectSelection(page, keyLight);
  await expect(inspector(page)).toContainText('Updated tour key');
  await assertSafeOutput(page);

  await openShow(page, saved, true);
  await expect(control(page, 'Exit viewer')).toBeVisible();
  await expect(control(page, 'Views')).toHaveCount(0);
  await expect(plan(page)).toHaveCount(0);
  await assertSafeOutput(page);
});

async function paperGeometry(page) {
  await control(page, 'Gear, cost and crew').click();
  const dialog = page.getByRole('dialog', { name: 'Gear & production' });
  await dialog.getByRole('tab', { name: /Paperwork/ }).click();
  const panel = dialog.getByRole('tabpanel', { name: /Paperwork/ });
  await panel.getByRole('radio', { name: /Plot plan/ }).click({ force: true });
  const preview = panel.locator('.plot-preview [data-testid="plot-plan-metres"]');
  await expect(preview).toBeVisible();
  const previewContent = await preview.evaluate(node => node.outerHTML);
  await panel.getByRole('button', { name: 'Print full book' }).click();
  await page.emulateMedia({ media: 'print' });
  const print = page.locator('.print-sheet [data-testid="plot-plan-metres"]');
  await expect(print).toBeVisible();
  const printContent = await print.evaluate(node => node.outerHTML);
  await page.emulateMedia({ media: 'screen' });
  await dialog.getByRole('button', { name: /Close/ }).click();
  return { previewContent, printContent };
}

async function geometryExports(page) {
  const files = await openFiles(page);
  const glb = await download(page, files, /3D scene/);
  expect(glb.toString('ascii', 0, 4)).toBe('glTF');
  const dxf = await download(page, files, /CAD plan/);
  const patch = await download(page, files, /Patch sheet \(per unit\)/);
  const show = JSON.parse((await download(page, files, 'Save show JSON')).toString('utf8'));
  await files.getByRole('button', { name: 'Close Show files' }).click();
  return { glb, dxf, patch, show };
}

test('orthographic views preserve perspective and resources and clip only the active viewport @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const shaderErrors = [];
  page.on('console', message => {
    if (message.type() === 'error' && /THREE\.WebGLProgram|shader/i.test(message.text())) shaderErrors.push(message.text());
  });
  await page.addInitScript(() => {
    window.print = () => {};
    const contexts = new Set();
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      const context = getContext.call(this, type, ...args);
      if (context && ['webgl2', 'webgl', 'experimental-webgl'].includes(type)) contexts.add(context);
      return context;
    };
    window.d5WebGLContextCount = () => contexts.size;
  });
  await openDesk(page);
  await openShow(page, showWithDurableObjects());
  // Keep the framebuffer size fixed so the screenshot difference measures the selection highlight.
  await page.addStyleTag({ content: '.linked-workspace-inspector { height: 70px; }' });
  await enablePlan(page);
  const linkedGeometry = () => plan(page).locator(':scope > svg').evaluate(node => node.outerHTML);
  const linkedBefore = await linkedGeometry();
  await setViewsOpen(page, true);
  await control(page, 'Frame').click();
  await setViewsOpen(page, false);
  await page.evaluate(() => {
    window.stageforgeProbe.setCameraPose([7.2, 6.5, 19.4], [-1.7, 2.5, 0.3]);
    window.stageforgeProbe.setPreviewFramesPaused(true);
    window.stageforgeProbe.redrawAndCapture();
  });
  expect((await diagnostics(page)).rendererMemory.geometries).toBeGreaterThan(0);
  const { perspectiveCamera: perspective } = await diagnostics(page);
  perspective.position.forEach((coordinate, index) => expect(coordinate).toBeCloseTo([7.2, 6.5, 19.4][index], 10));
  perspective.target.forEach((coordinate, index) => expect(coordinate).toBeCloseTo([-1.7, 2.5, 0.3][index], 10));
  expect(perspective.zoom).toBeGreaterThan(0);
  expect((await diagnostics(page)).activeCameraType).toBe('PerspectiveCamera');
  expect(await page.locator('.stage-viewport canvas').count()).toBe(1);

  const paperBefore = await paperGeometry(page);
  const exportsBefore = await geometryExports(page);
  const redraw = () => page.evaluate(async () => {
    const capture = window.stageforgeProbe.redrawAndCapture();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(capture));
    return Array.from(new Uint8Array(digest));
  });
  await setMode(page, 'Front', 'ortho-front');
  const frontBefore = await redraw();
  await setMode(page, 'Top', 'ortho-top');
  expect((await diagnostics(page)).activeCameraType).toBe('OrthographicCamera');
  await control(page, 'Frame').click();
  expect((await diagnostics(page)).sectionPlane).toBeNull();
  const unclippedImage = await redraw();
  const enable = page.getByRole('checkbox', { name: 'Section clip', exact: true });
  const axis = page.getByLabel('Section axis', { exact: true });
  const position = page.getByLabel('Section position', { exact: true });
  await enable.check();
  await axis.selectOption('x');
  const planeAtCenter = (await diagnostics(page)).sectionPlane;
  expect(planeAtCenter.normal).toEqual([1, 0, 0]);
  const clippedImage = await redraw();
  expect(clippedImage).not.toEqual(unclippedImage);
  await position.press('ArrowRight');
  expect((await diagnostics(page)).sectionPlane.constant).toBeLessThan(planeAtCenter.constant);
  await control(page, 'Flip').click();
  expect((await diagnostics(page)).sectionPlane.normal).toEqual([-1, 0, 0]);
  expect(await redraw()).not.toEqual(clippedImage);
  expect(await linkedGeometry()).toBe(linkedBefore);
  await setViewsOpen(page, false);

  expect(await paperGeometry(page)).toEqual(paperBefore);
  const exportsClipped = await geometryExports(page);
  expect(exportsClipped.glb.equals(exportsBefore.glb)).toBe(true);
  expect(exportsClipped.dxf.equals(exportsBefore.dxf)).toBe(true);
  expect(exportsClipped.patch.equals(exportsBefore.patch)).toBe(true);
  expect(exportsClipped.show).toEqual(exportsBefore.show);
  expect((await diagnostics(page)).sectionClip.enabled).toBe(true);
  expect((await diagnostics(page)).sectionPlane.normal).toEqual([-1, 0, 0]);
  await setMode(page, 'Front', 'ortho-front');
  expect(await redraw()).toEqual(frontBefore);

  async function tour() {
    for (const [label, mode] of [['Front', 'ortho-front'], ['Side', 'ortho-side'], ['3D Persp', 'perspective']]) {
      await setMode(page, label, mode);
      const current = await diagnostics(page);
      expect(current.sectionClip.enabled).toBe(false);
      expect(current.sectionPlane).toBeNull();
      expect(current.activeCameraType).toBe(mode === 'perspective' ? 'PerspectiveCamera' : 'OrthographicCamera');
      for (const axis of ['position', 'target']) {
        current.perspectiveCamera[axis].forEach((coordinate, index) => expect(coordinate).toBeCloseTo(perspective[axis][index], 10));
      }
      expect(current.perspectiveCamera.zoom).toBe(perspective.zoom);
      await redraw();
    }
  }
  await tour();
  const warm = (await diagnostics(page)).rendererMemory;
  expect(warm.geometries).toBeGreaterThan(0);
  expect(warm.programs).toBeGreaterThan(0);
  for (let iteration = 0; iteration < 3; iteration++) {
    await setMode(page, 'Top', 'ortho-top');
    expect((await diagnostics(page)).sectionPlane.normal).toEqual([-1, 0, 0]);
    await redraw();
    await tour();
    expect((await diagnostics(page)).rendererMemory).toEqual(warm);
    await assertSafeOutput(page);
  }
  await setMode(page, 'Top', 'ortho-top');
  await enable.uncheck();
  expect((await diagnostics(page)).sectionPlane).toBeNull();
  expect(await redraw()).toEqual(unclippedImage);
  const idleMemory = (await diagnostics(page)).rendererMemory;
  await setViewsOpen(page, false);
  for (let iteration = 0; iteration < 2; iteration++) {
    await feature(page, keyLight).click();
    await expectSelection(page, keyLight);
    expect(await redraw()).not.toEqual(unclippedImage);
    await plan(page).locator(':scope > svg').click({ position: { x: 2, y: 2 } });
    await expect.poll(async () => (await diagnostics(page)).visibleSelected).toBeNull();
    // Check exact pixel parity after the renderer has settled on the cleared selection.
    await expect.poll(redraw).toEqual(unclippedImage);
    expect((await diagnostics(page)).rendererMemory).toEqual(idleMemory);
  }
  await expect(stageCanvas(page)).toHaveCount(1);
  expect(await page.evaluate(() => window.d5WebGLContextCount())).toBe(1);
  expect(shaderErrors).toEqual([]);
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(false));
});

for (const viewport of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
  test(`linked workspace uses one usable pane at ${viewport.width}×${viewport.height} @safety`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openDesk(page);
    await openShow(page, showWithDurableObjects());
    await enablePlan(page);
    const stage = control(page, '3D Stage');
    const selectPlan = control(page, '2D Plan');
    await expect(stage).toBeVisible();
    await expect(selectPlan).toBeVisible();
    await expect(stageCanvas(page)).toBeVisible();
    await expect(plan(page)).toBeHidden();
    expect((await diagnostics(page)).splitOpen).toBe(false);

    const stageBox = await stage.boundingBox();
    const planBox = await selectPlan.boundingBox();
    expect(stageBox.x + stageBox.width <= planBox.x + 1 || stageBox.y + stageBox.height <= planBox.y + 1).toBe(true);
    await selectPlan.click();
    await expect(plan(page)).toBeVisible();
    await expect(stageCanvas(page)).toBeHidden();
    await feature(page, keyLight).click();
    await expect(inspector(page)).toHaveAttribute('data-id', keyLight);
    await expect(feature(page, keyLight)).toHaveAttribute('data-selected', 'true');
    const layout = await plan(page).evaluate(element => {
      const rect = element.getBoundingClientRect();
      return {
        documentOverflow: document.documentElement.scrollWidth - innerWidth,
        paneOverflow: element.scrollWidth - element.clientWidth,
        paneLeft: rect.left,
        paneRight: rect.right,
      };
    });
    expect(layout.documentOverflow).toBeLessThanOrEqual(0);
    expect(layout.paneOverflow).toBeLessThanOrEqual(0);
    expect(layout.paneLeft).toBeGreaterThanOrEqual(0);
    expect(layout.paneRight).toBeLessThanOrEqual(viewport.width);

    await stage.click();
    await expect(stageCanvas(page)).toBeVisible();
    await expect(plan(page)).toBeHidden();
    await expect.poll(async () => (await diagnostics(page)).visibleSelected?.id).toBe(keyLight);
    await assertSafeOutput(page);
  });
}
