import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';

test.describe.configure({ mode: 'parallel' });

const source = JSON.parse(await readFile(
  new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8',
));
source.look = { ...source.look, blackout: false, beamIntensity: 0.65, masterDimmer: 0.8, audioReactive: false };
const uuid = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/;
const nameWithId = (kind, name, id) => `SF_${kind}_${name}_${id}`;

async function filesDialog(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  return page.getByRole('dialog', { name: 'Show files' });
}

async function openJson(page, json, viewer = false) {
  const files = await filesDialog(page);
  await files.getByLabel(viewer ? 'Open show in viewer' : 'Open show file').setInputFiles({
    name: 'layers.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(json)),
  });
  return files;
}

async function downloadText(page, dialog, name) {
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name }).click();
  return readFile(await (await pending).path(), 'utf8');
}

async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  return page.getByRole('dialog', { name: 'Stage designer' });
}

const state = page => page.evaluate(() => window.stageforgeProbe.authoredDocument());
const view = page => page.evaluate(() => window.stageforgeProbe.layerVisibility());
const viewMenu = page => page.locator('summary').filter({ hasText: /^Layers$/ });
const undo = page => page.getByRole('button', { name: 'Undo document edit', exact: true });
const redo = page => page.getByRole('button', { name: 'Redo document edit', exact: true });

test('plot fixture tokens follow D4 fields through preview, print and downloads', async ({ page }) => {
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  const unitId = '00000000-0000-4000-8000-000000000001';
  const fixtureKey = 'fixture:' + unitId;
  show.rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, unitId, label: 'Focus' }];
  show.stage.organization = { layers: [], classes: [], members: [
    { object: fixtureKey, fields: { purpose: '=CMD("<cue>&")' } },
    { object: 'wall:side-led', fields: { wallOnly: 'Video' } },
  ] };
  await page.addInitScript(() => { window.print = () => {}; });
  await page.goto('/?probe');
  await expect(await openJson(page, show)).toBeHidden();
  const openPaperwork = async () => {
    await page.getByRole('button', { name: 'Gear, cost and crew', exact: true }).click();
    const gear = page.getByRole('dialog', { name: 'Gear & production' });
    await gear.getByRole('tab', { name: 'Paperwork' }).click();
    const panel = gear.getByRole('tabpanel', { name: /Paperwork/ });
    await panel.getByRole('radio', { name: 'Plot plan' }).click({ force: true });
    await panel.getByTestId('plot-settings').locator('summary').click();
    return { gear, panel, picker: panel.getByLabel('Plot fixture label', { exact: true }) };
  };
  const { gear, panel, picker } = await openPaperwork();
  await expect(picker).toBeVisible();
  await expect(picker.locator('option[value="field:wallOnly"]')).toHaveCount(0);
  await picker.selectOption('field:purpose');
  const preview = panel.locator('.plot-preview');
  await expect(preview.locator('[data-plot-fixture="1"] title')).toHaveText('=CMD("<cue>&")');
  await expect(preview.locator('[data-label-fixture="1"] text').first()).toContainText('=CMD("<cue>&")');
  await panel.getByRole('button', { name: 'Print full book' }).click();
  await expect(page.locator('.print-sheet [data-label-fixture="1"] text').first()).toContainText('=CMD("<cue>&")');
  await panel.getByRole('radio', { name: 'Instrument schedule' }).click({ force: true });
  const csv = await downloadText(page, panel, 'Export CSV');
  expect(csv).toContain('Plot label');
  expect(csv).toContain(`"'=CMD(""<cue>&"")"`);
  await gear.getByRole('button', { name: 'Close gear and production' }).click();

  const files = await filesDialog(page);
  const svg = await downloadText(page, files, /Stage plan SVG/);
  expect(svg).toContain(`data-object="${fixtureKey}"><title>=CMD(&quot;&lt;cue&gt;&amp;&quot;)`);
  expect(await downloadText(page, files, /Instrument schedule CSV/)).toBe(csv);
  expect((await state(page)).stage.organization).toEqual(show.stage.organization);
  expect(JSON.stringify(await state(page))).not.toContain('field:purpose');

  await page.reload();
  const missing = structuredClone(show);
  delete missing.stage.organization;
  await expect(await openJson(page, missing)).toBeHidden();
  const reloaded = await openPaperwork();
  await expect(reloaded.picker).toHaveValue('field:purpose');
  await expect(reloaded.picker.locator('option:checked')).toHaveText('purpose (unavailable)');
  await expect(reloaded.panel.locator('.plot-preview [data-plot-fixture="1"] title')).toHaveText('Focus');
});

test('legacy MVR layout UUIDs agree across visible and full exports', async ({ page }) => {
  await page.goto('/?probe');
  await expect(await openJson(page, source)).toBeHidden();
  const files = await filesDialog(page);
  const scope = files.getByRole('combobox', { name: 'Drawing export scope', exact: true });
  const downloadMvr = async () => {
    const pending = page.waitForEvent('download');
    await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
    return unzipSync(await readFile(await (await pending).path()));
  };
  const layoutUuids = archive => Object.fromEntries(
    [...strFromU8(archive['GeneralSceneDescription.xml']).matchAll(
      /<(?:Truss|SceneObject) uuid="([A-F0-9-]{36})" name="(Authored truss \d+|Inflatable prop \d+|PA hang \d+ \(\d+ boxes\))"/g,
    )].map(([, id, name]) => [name, id]),
  );

  await scope.selectOption('visible');
  const first = await downloadMvr();
  expect(first['StageForge_show.json']).toBeUndefined();
  expect(Object.keys(layoutUuids(first)).sort()).toEqual([
    'Authored truss 1', 'Inflatable prop 1', 'PA hang 1 (4 boxes)', 'PA hang 2 (7 boxes)',
  ]);
  const saved = JSON.parse(await downloadText(page, files, 'Save show JSON'));
  expect(saved.stage.layout).toEqual(source.stage.layout);

  await scope.selectOption('full');
  const full = await downloadMvr();
  expect(full['StageForge_show.json']).toBeDefined();
  expect(layoutUuids(full)).toEqual(layoutUuids(first));

  await scope.selectOption('visible');
  const last = await downloadMvr();
  expect(last['StageForge_show.json']).toBeUndefined();
  expect(layoutUuids(last)).toEqual(layoutUuids(first));
});

test('fixture overlays work without layers and keep the saved show and physical output unchanged', async ({ page }) => {
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  Object.assign(show.rig.trussPods[0].fixtures[0], {
    modelName: 'LEDBeam 150', catalogId: 'robe-ledbeam-150', phase: 'L1',
    dmxMode: 'Mode 2 (Reduced 8-bit)', dmxChannels: 16,
  });
  show.look.autoDirector = false;
  expect(show.stage.organization).toBeUndefined();
  await page.goto('/?probe&ui=full');
  await expect(await openJson(page, show)).toBeHidden();
  const before = await state(page);
  const views = page.getByRole('button', { name: 'Views', exact: true });
  await views.click();
  await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
  await views.click();
  await viewMenu(page).click();
  const mode = page.getByLabel('Colour overlay', { exact: true });
  const legend = page.getByRole('list', { name: 'Colour overlay legend' });
  const fixture = page.getByTestId('linked-plan-pane').locator('[data-organization-key^="fixture:"]').first();
  await expect(fixture).toBeVisible();
  for (const [value, label] of [
    ['model', 'LEDBeam 150'], ['universe', 'Universe 1'], ['patch', 'Patched'],
    ['phase', 'L1'], ['weight', 'Under 10 kg'],
  ]) {
    await mode.selectOption(value);
    await expect(legend).toContainText(label);
    await expect.poll(() => fixture.evaluate(node => node.style.getPropertyValue('--overlay-color'))).toMatch(/^#(?!a3aab7)[a-f0-9]{6}$/);
  }
  await mode.selectOption('universe');
  await viewMenu(page).click();
  const designer = await openDesigner(page);
  await expect(designer).toBeVisible({ timeout: 20_000 });
  await expect(designer.getByLabel('Colour overlay', { exact: true })).toHaveValue('universe');
  await expect(designer.getByRole('list', { name: 'Colour overlay legend' })).toContainText('Universe 1');
  await designer.getByRole('button', { name: 'Close designer' }).click();
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  const wire = await page.evaluate(() => window.stageforgeProbe.physicalDmxSnapshot());
  expect(Object.values(wire).flat().some(Boolean)).toBe(false);
});

test('colour overlays share visible objects across the viewports and reset on open', async ({ page }) => {
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  show.look.autoDirector = false;
  show.rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, unitId: id(1) }];
  const fixtureKey = 'fixture:' + id(1);
  show.stage.organization = {
    layers: [{ id: id(2), name: 'Tour' }, { id: id(3), name: 'Tour', parentId: id(2) }],
    classes: [{ id: id(4), name: 'Front' }, { id: id(5), name: 'Front' }],
    members: [
      { object: 'wall:side-led', layerId: id(2), classIds: [id(4)], fields: { purpose: 'Video' } },
      { object: fixtureKey, layerId: id(3), classIds: [id(5), id(4)], fields: { purpose: false } },
    ],
  };
  await page.goto('/?probe');
  await expect(await openJson(page, show)).toBeHidden();
  await expect.poll(async () => (await view(page))[fixtureKey]).toBe(true);
  const before = await state(page);
  const output = () => page.evaluate(() => ({
    wire: window.stageforgeProbe.physicalDmxSnapshot(),
    simulated: window.stageforgeProbe.dmxSnapshot(),
    live: window.stageforgeProbe.dmxLive(),
  }));
  const loadedTick = await page.evaluate(() => window.stageforgeProbe.controlLoopHealth().seq);
  await expect.poll(() => page.evaluate(tick => {
    const probe = window.stageforgeProbe;
    return probe.controlLoopHealth().seq > tick && probe.dmxSnapshot().u1[2] > 0;
  }, loadedTick)).toBe(true);
  const beforeOutput = await output();
  expect(beforeOutput.live).toBe(false);
  expect(Object.values(beforeOutput.wire).flat().some(Boolean)).toBe(false);
  const views = page.getByRole('button', { name: 'Views', exact: true });
  await views.click();
  await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
  await views.click();
  const plan = page.getByTestId('linked-plan-pane');
  const fixture = plan.locator(`[data-organization-key="${fixtureKey}"]`);
  const wall = plan.locator('[data-organization-key="wall:side-led"]');
  const mode = page.getByLabel('Colour overlay', { exact: true });
  const legend = page.getByRole('list', { name: 'Colour overlay legend' });
  await viewMenu(page).click();
  const resources = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.redrawAndCapture();
    const { geometries, objects, textures, triangles } = probe.renderStats();
    return { geometries, objects, textures, triangles };
  });
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  const off = await resources();
  await mode.selectOption('layer');
  await expect(legend.getByRole('listitem')).toHaveText(['Tour (1)', 'Tour (2)', 'Unknown / unassigned']);
  expect(await resources()).toEqual({ ...off, geometries: off.geometries + 1, objects: off.objects + 1 });
  const fixtureColor = await fixture.evaluate(node => node.style.getPropertyValue('--overlay-color'));
  expect(fixtureColor).toMatch(/^#[a-f0-9]{6}$/);
  expect(await wall.evaluate(node => node.style.getPropertyValue('--overlay-color'))).not.toBe(fixtureColor);
  await mode.selectOption('class');
  await expect(legend.getByRole('listitem')).toHaveText(['Front (1)', 'Front (2)', 'Unknown / unassigned']);
  expect(await resources()).toEqual({ ...off, geometries: off.geometries + 1, objects: off.objects + 1 });
  await mode.selectOption('off');
  expect(await resources()).toEqual(off);
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(false));
  await mode.selectOption('field:purpose');
  await expect(legend.getByRole('listitem')).toHaveText(['"Video"', 'false', 'Unknown / unassigned']);
  await viewMenu(page).click();
  const activeStroke = 'rgb(103, 232, 249)';
  const fixtureOutline = fixture.locator('path').first();
  const wallLine = wall.locator('.linked-plan-line');
  const fitPlan = plan.getByRole('button', { name: 'Fit linked plan' });
  await expect(fixtureOutline).not.toHaveCSS('stroke', activeStroke);
  await fixture.hover();
  await expect(fixtureOutline).toHaveCSS('stroke', activeStroke);
  await fitPlan.hover();
  await expect(fixtureOutline).not.toHaveCSS('stroke', activeStroke);
  await wall.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(wall).toBeFocused();
  await expect(wallLine).toHaveCSS('stroke', activeStroke);
  await expect(wallLine).toHaveCSS('stroke-width', '6px');
  await expect(wall.locator('.linked-plan-hit')).toHaveCSS('stroke', 'none');
  await page.keyboard.press('Enter');
  await fitPlan.focus();
  await expect(wall).toHaveAttribute('aria-pressed', 'true');
  await expect(wallLine).toHaveCSS('stroke', activeStroke);
  await expect(wallLine).toHaveCSS('stroke-width', '5px');
  await viewMenu(page).click();
  await page.getByRole('checkbox', { name: 'Hide layer 1: Tour' }).check();
  await expect(fixture).toHaveCount(0);
  await expect(wall).toHaveCount(0);
  await expect(legend.getByRole('listitem')).toHaveText(['Unknown / unassigned']);
  await page.getByRole('checkbox', { name: 'Hide layer 1: Tour' }).uncheck();
  await expect(fixture).toBeVisible();
  await viewMenu(page).click();

  const designer = await openDesigner(page);
  await expect(designer.getByLabel('Colour overlay', { exact: true })).toHaveValue('field:purpose');
  const marker = designer.getByTestId('designer-colour-overlay').locator(`[data-organization-key="${fixtureKey}"]`);
  await expect(marker).toHaveAttribute('fill', fixtureColor);
  await designer.getByRole('checkbox', { name: 'Show fixtures on plan', exact: true }).uncheck();
  await expect(marker).toHaveCount(0);
  await designer.getByRole('button', { name: 'Close designer' }).click();
  expect(await state(page)).toEqual(before);
  await expect.poll(output).toEqual(beforeOutput);

  await page.setViewportSize({ width: 390, height: 844 });
  const planTab = page.getByRole('button', { name: '2D Plan', exact: true });
  const stageTab = page.getByRole('button', { name: '3D Stage', exact: true });
  const objectCount = () => page.evaluate(() => window.stageforgeProbe.renderStats().objects);
  await expect(stageTab).toHaveAttribute('aria-pressed', 'true');
  const withMarkerBatch = await objectCount();
  await planTab.click();
  await expect(fixture).toBeVisible();
  await expect.poll(objectCount).toBe(withMarkerBatch - 1);
  await viewMenu(page).click();
  await expect(legend).toBeVisible();
  const legendBox = await legend.boundingBox();
  expect(legendBox.x).toBeGreaterThanOrEqual(0);
  expect(legendBox.x + legendBox.width).toBeLessThanOrEqual(390);
  await viewMenu(page).click();
  await stageTab.click();
  await expect.poll(objectCount).toBe(withMarkerBatch);
  await page.setViewportSize({ width: 1280, height: 900 });

  const files = await filesDialog(page);
  const saved = JSON.parse(await downloadText(page, files, 'Save show JSON'));
  expect(saved.version).toBe(20);
  expect(saved.stage.organization).toEqual(show.stage.organization);
  expect(JSON.stringify(saved)).not.toContain('field:purpose');
  await files.getByRole('button', { name: 'Close Show files' }).click();

  await openJson(page, saved, true);
  await expect(page.getByRole('button', { name: 'Exit viewer' })).toBeVisible();
  await viewMenu(page).click();
  await expect(mode).toHaveValue('off');
  await mode.selectOption('class');
  await expect(legend.getByRole('listitem')).toHaveText(['Front (1)', 'Front (2)', 'Unknown / unassigned']);
  await page.getByRole('button', { name: 'Exit viewer' }).click();
  await viewMenu(page).click();
  await expect(mode).toHaveValue('field:purpose');
  await viewMenu(page).click();
  await expect(await openJson(page, saved)).toBeHidden();
  await viewMenu(page).click();
  await expect(mode).toHaveValue('off');
  await expect(legend).toHaveCount(0);
});

test('authors typed fields and acyclic parents, then exports full and visible-only drawings', async ({ page }) => {
  await page.goto('/?probe');
  await expect(await openJson(page, source)).toBeHidden();
  const designer = await openDesigner(page);
  await designer.getByText('Layers and classes', { exact: true }).click();
  const objects = designer.getByLabel('Organization object', { exact: true });
  const key = designer.getByLabel('Field key', { exact: true });
  const value = designer.getByLabel('Field value', { exact: true });
  const type = designer.getByRole('combobox', { name: 'Field type', exact: true });
  const addField = designer.getByRole('button', { name: 'Add field', exact: true });
  await objects.selectOption('wall:side-led');
  await key.fill('constructor');
  await value.fill('Rejected');
  await addField.click();
  await expect(designer.getByText(/Enter a field key/)).toBeVisible();
  await key.fill('note');
  await value.fill('=SCREEN<&');
  await addField.click();
  await designer.getByRole('button', { name: 'Edit field note' }).click();
  await key.fill('media.note');
  await designer.getByRole('button', { name: 'Save field', exact: true }).click();
  await expect(designer.getByRole('button', { name: 'Edit field note', exact: true })).toHaveCount(0);

  const fixture = objects.locator('option').filter({ hasText: 'Rogue R1 BeamWash #1' });
  await objects.selectOption(await fixture.getAttribute('value'));
  await key.fill('mass');
  await type.selectOption('number');
  for (const invalid of ['1000000001', '0x10', '0b10', '0o10']) {
    await value.fill(invalid);
    await addField.click();
    await expect(designer.getByText(/Enter a decimal number between/)).toBeVisible();
    await expect(value).toHaveValue(invalid);
  }
  await value.fill('-.525');
  await addField.click();
  await key.fill('mass');
  await value.fill('9');
  await addField.click();
  await expect(designer.getByText('That field key already exists on this object.')).toBeVisible();
  const fixtureKey = await objects.inputValue();
  expect(fixtureKey.slice('fixture:'.length)).toMatch(uuid);
  for (const [name, decimal] of [['offset', '  +5  '], ['power', '1e3']]) {
    await key.fill(name);
    await type.selectOption('number');
    await value.fill(decimal);
    await addField.click();
  }
  await key.fill('spare');
  await type.selectOption('boolean');
  await designer.getByRole('combobox', { name: 'Field value', exact: true }).selectOption('true');
  await addField.click();
  await key.fill('temporary');
  await addField.click();
  await designer.getByRole('button', { name: 'Remove field temporary' }).click();

  for (const name of ['Tour', 'Screens']) {
    await designer.getByLabel('Layer name', { exact: true }).fill(name);
    await designer.getByRole('button', { name: 'Add layer', exact: true }).click();
  }
  const manage = designer.getByLabel('Manage layer or class');
  const parent = designer.getByRole('combobox', { name: 'Parent layer', exact: true });
  await manage.selectOption({ label: 'Screens (2)' });
  await parent.selectOption({ label: 'Tour (1)' });
  await parent.selectOption('');
  await expect(parent).toHaveValue('');
  await parent.selectOption({ label: 'Tour (1)' });
  await manage.selectOption({ label: 'Tour (1)' });
  await expect(parent.locator('option')).toHaveText(['No parent layer']);
  await objects.selectOption('wall:side-led');
  await designer.getByLabel('Primary layer').selectOption({ label: 'Screens (2)' });
  await designer.getByText('Local layer visibility and locks', { exact: true }).click();
  await designer.getByRole('checkbox', { name: 'Hide layer 1: Tour' }).check();
  await expect(objects.locator('option[value="wall:side-led"]')).toHaveCount(0);
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  const edited = (await state(page)).stage.organization;
  expect(edited.layers[1].parentId).toBe(edited.layers[0].id);
  expect(edited.members.find(member => member.object === fixtureKey).fields).toEqual({
    mass: -0.525, offset: 5, power: 1000, spare: true,
  });
  expect(edited.members.find(member => member.object === 'wall:side-led').fields).toEqual({ 'media.note': '=SCREEN<&' });
  await undo(page).click();
  await expect.poll(async () => (await state(page)).stage.organization).toBeUndefined();
  await redo(page).click();
  await expect.poll(async () => (await state(page)).stage.organization).toEqual(edited);

  const files = await filesDialog(page);
  const scope = files.getByRole('combobox', { name: 'Drawing export scope', exact: true });
  const mvrWarning = files.getByText('Visible-only MVR omits native StageForge show data and imported extras. Save a Show Bundle for full recovery.');
  await expect(scope).toHaveValue('full');
  await expect(mvrWarning).toHaveCount(0);
  expect(await downloadText(page, files, /Custom fields/)).toContain('=SCREEN<&');
  expect(await downloadText(page, files, /Stage plan SVG/)).toContain('=SCREEN&lt;&amp;');
  await scope.selectOption('visible');
  await expect(mvrWarning).toBeVisible();
  const csv = await downloadText(page, files, /Custom fields/);
  expect(csv).toContain('Export scope: Visible only');
  expect(csv).toContain(',spare,boolean,true');
  expect(csv).not.toContain('wall:side-led');
  const svg = await downloadText(page, files, /Stage plan SVG/);
  expect(svg).toContain('Export scope: Visible only');
  expect(svg).not.toContain('wall:side-led');
  expect(await downloadText(page, files, /CAD plan/)).toContain('Export scope: Visible only');
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const archive = unzipSync(await readFile(await (await pending).path()));
  expect(archive['StageForge_show.json']).toBeUndefined();
  expect(strFromU8(archive['GeneralSceneDescription.xml'])).toContain('<!-- Export scope: Visible only -->');
  await scope.selectOption('full');
  await expect(mvrWarning).toHaveCount(0);
  expect((await state(page)).stage.organization).toEqual(edited);
});

async function preflight(page) {
  await page.getByRole('button', { name: /^Pre-flight status:/ }).click();
  await page.getByTestId('preflight-run-check').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.preflightReport().checked)).toBe(true);
  const report = await page.evaluate(() => window.stageforgeProbe.preflightReport());
  await page.getByRole('button', { name: 'Close pre-flight check' }).click();
  return report;
}

test('authors durable layer and class IDs, restores history and reopens with the same local view in the desk and Viewer @safety', async ({ page }) => {
  await page.goto('/?probe');
  await expect(await openJson(page, source)).toBeHidden();
  const designer = await openDesigner(page);
  await designer.getByText('Layers and classes', { exact: true }).click();
  for (let i = 0; i < 2; i++) {
    await designer.getByLabel('Layer name', { exact: true }).fill('Tour rig');
    await designer.getByRole('button', { name: 'Add layer', exact: true }).click();
    await designer.getByLabel('Class name', { exact: true }).fill('Front');
    await designer.getByRole('button', { name: 'Add class', exact: true }).click();
  }
  const definitions = designer.getByLabel('Manage layer or class', { exact: true });
  const firstLayerId = await definitions.locator('optgroup[label="Layers"] option').first().getAttribute('value');
  await definitions.selectOption(firstLayerId);
  await designer.getByLabel('Display name', { exact: true }).fill('Travel rig');
  await designer.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(definitions).toHaveValue(firstLayerId);
  await designer.getByLabel('Display name', { exact: true }).fill('Tour rig');
  await designer.getByRole('button', { name: 'Rename', exact: true }).click();

  const objects = designer.getByLabel('Organization object', { exact: true });
  const fixture = objects.locator('option').filter({ hasText: 'Rogue R1 BeamWash #1' });
  await objects.selectOption(await fixture.getAttribute('value'));
  await designer.getByLabel('Primary layer', { exact: true }).selectOption({ label: 'Tour rig (1)' });
  await designer.getByRole('checkbox', { name: 'Assign class 1: Front' }).check();
  await objects.selectOption('wall:side-led');
  await designer.getByLabel('Primary layer', { exact: true }).selectOption({ label: 'Tour rig (2)' });
  await designer.getByRole('checkbox', { name: 'Assign class 2: Front' }).check();

  await designer.getByLabel('Plan objects', { exact: true }).selectOption('w:side-led');
  const screen = designer.locator('.sd-object[data-item="wall"][data-id="side-led"]');
  await expect(screen).toHaveClass(/sd-selected/);
  await designer.getByText('Local layer visibility and locks', { exact: true }).click();
  const lock = designer.getByRole('checkbox', { name: 'Lock layer 2: Tour rig' });
  await lock.check();
  await expect(screen).toBeVisible();
  await expect(screen).not.toHaveClass(/sd-selected/);
  await expect(designer.getByLabel('Plan objects', { exact: true }).locator('option[value="w:side-led"]')).toBeDisabled();
  const hide = designer.getByRole('checkbox', { name: 'Hide layer 2: Tour rig' });
  await hide.check();
  await expect(screen).toBeHidden();
  await designer.getByLabel('Display name', { exact: true }).fill('');
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();

  const organization = (await state(page)).stage.organization;
  expect(organization.layers.map(layer => layer.name)).toEqual(['Tour rig', 'Tour rig']);
  expect(organization.layers[0].id).toBe(firstLayerId);
  expect(organization.classes.map(entry => entry.name)).toEqual(['Front', 'Front']);
  const ids = [...organization.layers, ...organization.classes].map(entry => entry.id);
  expect(new Set(ids).size).toBe(4);
  for (const id of ids) expect(id).toMatch(uuid);
  expect(organization.members[0].object.slice('fixture:'.length)).toMatch(uuid);
  await expect.poll(async () => (await view(page))['wall:side-led']).toBe(false);

  await undo(page).click();
  await expect.poll(async () => (await state(page)).stage.organization).toBeUndefined();
  await expect.poll(async () => (await view(page))['wall:side-led']).toBe(true);
  await redo(page).click();
  await expect.poll(async () => (await state(page)).stage.organization).toEqual(organization);
  await expect.poll(async () => (await view(page))['wall:side-led']).toBe(false);

  let files = await filesDialog(page);
  const saved = JSON.parse(await downloadText(page, files, 'Save show JSON'));
  expect(saved.version).toBe(20);
  expect(saved.stage.organization).toEqual(organization);
  expect(JSON.stringify(saved.stage.organization)).not.toMatch(/"hidden"|"locked"/);
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await page.reload();
  await expect(await openJson(page, saved)).toBeHidden();
  await expect(undo(page)).toBeDisabled();
  await expect.poll(async () => (await view(page))['wall:side-led']).toBe(false);
  await viewMenu(page).click();
  await expect(page.getByRole('checkbox', { name: 'Lock layer 2: Tour rig' })).toBeChecked();
  const persistedView = () => page.evaluate(() => localStorage.getItem('stageforge.layer-view.v1'));
  const deskView = await persistedView();

  await openJson(page, saved, true);
  await expect(page.getByRole('button', { name: 'Exit viewer' })).toBeVisible();
  await expect.poll(async () => (await state(page)).stage.organization).toEqual(organization);
  await expect.poll(async () => (await view(page))['wall:side-led']).toBe(false);
  await expect(page.getByRole('button', { name: 'Design stage', exact: true })).toHaveCount(0);
  await viewMenu(page).click();
  await expect(page.getByRole('checkbox', { name: 'Lock layer 2: Tour rig' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Hide layer 2: Tour rig' }).uncheck();
  await expect.poll(async () => (await view(page))['wall:side-led']).toBe(true);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  expect(await persistedView()).toBe(deskView);
  await page.getByRole('button', { name: 'Exit viewer' }).click();
  await expect.poll(async () => (await view(page))['wall:side-led']).toBe(false);
  expect(await persistedView()).toBe(deskView);
});

test('hidden fixture remains in DMX, preflight, loads and full exchange and invalid organization leaves the desk intact @safety', async ({ page }) => {
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  show.rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, unitId: id(1) }];
  const fixture = 'fixture:' + id(1);
  show.stage.organization = {
    layers: [{ id: id(2), name: 'Rig' }, { id: id(3), name: 'Rig' }],
    classes: [{ id: id(4), name: 'Front' }, { id: id(5), name: 'Front' }],
    members: [{ object: fixture, layerId: id(2), classIds: [id(4)] },
      { object: 'wall:side-led', layerId: id(3), classIds: [id(5)] }],
  };
  await page.goto('/?probe');
  await expect(await openJson(page, show)).toBeHidden();
  await expect.poll(async () => (await view(page))[fixture]).toBe(true);
  const before = await preflight(page);
  expect(before.rows.some(row => row.kind === 'rigging')).toBe(true);
  expect(before.rows.some(row => row.kind === 'power')).toBe(true);
  let files = await filesDialog(page);
  const reports = await downloadText(page, files, /Rigging & power report/);
  await files.getByRole('button', { name: 'Close Show files' }).click();

  const dimmer = () => page.evaluate(() => window.stageforgeProbe.dmxSnapshot().u1[2]);
  await expect.poll(dimmer).toBeGreaterThan(0);
  const beforeDimmer = await dimmer();
  await viewMenu(page).click();
  await page.getByRole('checkbox', { name: 'Lock class 1: Front' }).check();
  await expect.poll(async () => (await view(page))[fixture]).toBe(true);
  await page.getByRole('checkbox', { name: 'Hide class 1: Front' }).check();
  await expect.poll(async () => (await view(page))[fixture]).toBe(false);
  await expect.poll(dimmer).toBe(beforeDimmer);
  await viewMenu(page).click();
  const after = await preflight(page);
  expect(after.rows).toEqual(before.rows);
  expect(after.configRevision).toBe(before.configRevision);
  files = await filesDialog(page);
  expect(await downloadText(page, files, /Rigging & power report/)).toBe(reports);
  const dxf = await downloadText(page, files, /CAD plan/);
  for (const layer of show.stage.organization.layers) expect(dxf).toContain(nameWithId('LAYER', 'Rig', layer.id));
  for (const entry of show.stage.organization.classes) expect(dxf).toContain(nameWithId('CLASS', 'Front', entry.id));
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const archive = unzipSync(new Uint8Array(await readFile(await (await transfer).path())));
  const xml = strFromU8(archive['GeneralSceneDescription.xml']);
  for (const layer of show.stage.organization.layers) expect(xml).toContain(nameWithId('LAYER', 'Rig', layer.id));
  expect(xml).toContain(`uuid="${id(1)}"`);
  const native = JSON.parse(strFromU8(archive['StageForge_show.json']));
  expect(native.stage.organization).toEqual(show.stage.organization);
  await files.getByRole('button', { name: 'Close Show files' }).click();

  const intact = await state(page);
  const invalid = structuredClone(show);
  invalid.stage.organization.members[0].layerId = id(9);
  files = await openJson(page, invalid);
  await expect(page.getByText(/stage.organization contains a missing or repeated layer/)).toBeVisible();
  await expect(files).toBeVisible();
  expect(await state(page)).toEqual(intact);
  await expect.poll(async () => (await view(page))[fixture]).toBe(false);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('hidden main wall and strobe bars stop contributing to crowd lighting @safety', async ({ page }) => {
  const layer = '00000000-0000-4000-8000-000000000010';
  const bar = '00000000-0000-4000-8000-000000000011';
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  show.look.strobeRate = 0;
  show.rig.trussPods[0].fixtures.push({
    id: 'crowd-strobe', type: 'strobe', modelName: 'Strobe bar', count: 1,
    dmxUniverse: 1, dmxStartChannel: 401, dmxChannels: 2, unitOverrides: [{ index: 0, unitId: bar }],
  });
  show.stage.organization = {
    layers: [{ id: layer, name: 'Crowd sources' }], classes: [],
    members: [{ object: 'wall:main-led', layerId: layer }, { object: 'fixture:' + bar, layerId: layer }],
  };
  await page.goto('/?probe');
  await expect(await openJson(page, show)).toBeHidden();
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setRenderSettings({ bloom: 'off', crowdLighting: true, detailedHumans: false });
    probe.setPreviewFramesPaused(true);
    probe.patchShowState({ autoDirector: false, blackout: false, strobeRate: 0.08, led: { enabled: true, brightness: 0.5 } });
  });
  const samplePulse = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    let strobePulse = false;
    let dmxPulse = false;
    let hasLedWalls;
    // At this oscillator rate, a 25 ms step samples inside each raw pulse window.
    for (let frame = 0; frame < 48; frame++) {
      probe.stepAndReadLuminance(25);
      const sources = probe.crowdLightSources();
      hasLedWalls = sources.hasLedWalls;
      strobePulse ||= sources.strobeBarBright > 0;
      dmxPulse ||= probe.dmxSnapshot().u1[400] > 0;
      if (strobePulse && dmxPulse) break;
    }
    return { strobePulse, hasLedWalls, dmxPulse, dmxLive: probe.dmxLive() };
  });
  await expect.poll(samplePulse, { timeout: 10_000 }).toEqual({
    hasLedWalls: true, strobePulse: true, dmxPulse: true, dmxLive: false,
  });
  await viewMenu(page).click();
  await page.getByRole('checkbox', { name: 'Hide layer 1: Crowd sources' }).check();
  await expect.poll(async () => (await view(page))['fixture:' + bar]).toBe(false);
  expect(await samplePulse()).toEqual({ hasLedWalls: false, strobePulse: false, dmxPulse: true, dmxLive: false });
});
