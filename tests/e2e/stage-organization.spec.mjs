import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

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

async function downloadMvr(page, dialog) {
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  return unzipSync(new Uint8Array(await readFile(await (await pending).path())));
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

async function preflight(page) {
  await page.getByRole('button', { name: /^Pre-flight status:/ }).click();
  await page.getByTestId('preflight-run-check').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.preflightReport().checked)).toBe(true);
  const report = await page.evaluate(() => window.stageforgeProbe.preflightReport());
  await page.getByRole('button', { name: 'Close pre-flight check' }).click();
  return report;
}

test('authors durable layer and class IDs, restores history and reopens with the same local view in the desk and Viewer', async ({ page }) => {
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
  const secondLayerId = await definitions.locator('optgroup[label="Layers"] option').nth(1).getAttribute('value');
  await definitions.selectOption(secondLayerId);
  await designer.getByLabel('Parent layer', { exact: true }).selectOption(firstLayerId);

  const objects = designer.getByLabel('Organization object', { exact: true });
  const fixture = objects.locator('option').filter({ hasText: 'Rogue R1 BeamWash #1' });
  await objects.selectOption(await fixture.getAttribute('value'));
  await designer.getByLabel('Primary layer', { exact: true }).selectOption({ label: 'Tour rig (2)' });
  await designer.getByRole('checkbox', { name: 'Assign class 1: Front' }).check();
  await objects.selectOption('wall:side-led');
  await designer.getByLabel('Primary layer', { exact: true }).selectOption({ label: 'Tour rig (2)' });
  await designer.getByRole('checkbox', { name: 'Assign class 2: Front' }).check();

  await designer.getByLabel('Plan objects', { exact: true }).selectOption('w:side-led');
  const screen = designer.locator('.sd-object[data-item="wall"][data-id="side-led"]');
  await expect(screen).toHaveClass(/sd-selected/);
  await designer.getByText('Local layer visibility and locks', { exact: true }).click();
  const parentLock = designer.getByRole('checkbox', { name: 'Lock layer 1: Tour rig' });
  const parentHide = designer.getByRole('checkbox', { name: 'Hide layer 1: Tour rig' });
  const parentPicker = designer.getByLabel('Parent layer', { exact: true });
  for (const flag of [parentLock, parentHide]) {
    await flag.check();
    await parentPicker.selectOption('');
    await expect(parentPicker).toHaveValue(firstLayerId);
    await expect(designer.getByRole('status')).toContainText('Show and unlock the affected objects');
    await definitions.selectOption(firstLayerId);
    await designer.getByRole('button', { name: 'Remove layer', exact: true }).click();
    await expect(definitions).toHaveValue(firstLayerId);
    await flag.uncheck();
    await definitions.selectOption(secondLayerId);
    await expect(parentPicker).toHaveValue(firstLayerId);
  }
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
  expect(organization.layers[1].parentId).toBe(firstLayerId);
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

test('hidden fixture remains in DMX, preflight, loads and full exchange and invalid organization leaves the desk intact', async ({ page }) => {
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

test('hidden main wall and strobe bars stop contributing to crowd lighting', async ({ page }) => {
  const layer = '00000000-0000-4000-8000-000000000010';
  const bar = '00000000-0000-4000-8000-000000000011';
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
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
    probe.patchShowState({ autoDirector: false, blackout: false, strobeRate: 0.92, led: { enabled: true, brightness: 0.5 } });
    probe.setPreviewFramesPaused(true);
  });
  const samplePulse = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    let maxStrobe = 0;
    let dmxPulse = false;
    let hasLedWalls;
    // A 40 ms step is close to one oscillator cycle at this rate and can miss every flash.
    for (let frame = 0; frame < 48; frame++) {
      probe.stepAndReadLuminance(25);
      const sources = probe.crowdLightSources();
      hasLedWalls = sources.hasLedWalls;
      maxStrobe = Math.max(maxStrobe, sources.strobeBarBright);
      dmxPulse ||= probe.dmxSnapshot().u1[400] > 0;
      if (maxStrobe > 0 && dmxPulse) break;
    }
    return { maxStrobe, hasLedWalls, dmxPulse, dmxLive: probe.dmxLive() };
  });
  const before = await samplePulse();
  expect(before.hasLedWalls).toBe(true);
  expect(before.maxStrobe).toBeGreaterThan(0);
  expect(before.dmxPulse).toBe(true);
  expect(before.dmxLive).toBe(false);
  await viewMenu(page).click();
  await page.getByRole('checkbox', { name: 'Hide layer 1: Crowd sources' }).check();
  await expect.poll(async () => (await view(page))['fixture:' + bar]).toBe(false);
  expect(await samplePulse()).toEqual({ hasLedWalls: false, maxStrobe: 0, dmxPulse: true, dmxLive: false });
});

test('authors typed fields before adding layers, displays colors, and safely saves and reopens the show', async ({ page }) => {
  await page.goto('/?probe');
  await expect(await openJson(page, source)).toBeHidden();
  const initial = await state(page);
  const designer = await openDesigner(page);
  await designer.getByText('Layers and classes', { exact: true }).click();
  const objects = designer.getByLabel('Organization object', { exact: true });
  await objects.selectOption(await objects.locator('option').filter({ hasText: 'Rogue R1 BeamWash #1' }).getAttribute('value'));

  const value = '  =1+2,"<script>&\'x\'</script>"';
  const setField = async (key, type, value) => {
    await designer.getByLabel('Field key', { exact: true }).fill(key);
    await designer.getByLabel('Field type', { exact: true }).selectOption(type);
    const input = designer.getByLabel('Field value', { exact: true });
    if (type === 'boolean') await input.selectOption(value);
    else await input.fill(value);
    await designer.getByRole('button', { name: 'Set field', exact: true }).click();
  };
  await setField('constructor', 'string', 'rejected');
  await expect(designer.getByText('Use a custom field key', { exact: false })).toBeVisible();
  await setField('note', 'string', value);
  await setField('spare', 'boolean', 'false');
  await objects.selectOption('wall:side-led');
  await setField('weight', 'number', '-42');
  await objects.selectOption('legacy-prop:0');
  await setField('crew', 'string', 'Scenery');

  const overlay = designer.getByLabel('Display colors', { exact: true });
  await overlay.selectOption('field');
  await designer.getByLabel('Overlay field', { exact: true }).fill('note');
  const legend = designer.getByRole('list', { name: 'Display color legend' });
  await expect(legend.getByText('Unknown / unassigned')).toBeVisible();
  await expect(legend.getByText('script', { exact: false })).toBeVisible();
  await expect(designer.getByTestId('plan-display-colors').locator('circle').first()).toBeVisible();
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();

  const authored = await state(page);
  const members = authored.stage.organization.members;
  expect(members.find(member => member.object.startsWith('fixture:')).fields).toEqual({ note: value, spare: false });
  expect(members.find(member => member.object === 'wall:side-led').fields).toEqual({ weight: -42 });
  expect(members.find(member => member.object === 'prop:' + authored.stage.layout.props[0].id).fields).toEqual({ crew: 'Scenery' });
  expect(authored.stage.layout.hangs).toEqual(initial.stage.layout.hangs);
  expect(authored.stage.layout.trusses).toEqual(initial.stage.layout.trusses);
  expect(authored.cues).toEqual(initial.cues);
  await undo(page).click();
  await expect.poll(async () => (await state(page)).stage.organization).toBeUndefined();
  await redo(page).click();
  await expect.poll(async () => (await state(page)).stage.organization.members).toEqual(members);

  let files = await filesDialog(page);
  const csv = await downloadText(page, files, /Custom fields CSV/);
  expect(csv).toContain(`,note,string,"'  =1+2,""`);
  expect(csv).toContain(',weight,number,-42');
  const svg = await downloadText(page, files, /Stage drawing SVG/);
  const document = await page.evaluate(svg => {
    const xml = new DOMParser().parseFromString(svg, 'image/svg+xml');
    return { error: !!xml.querySelector('parsererror'), scripts: xml.querySelectorAll('script').length,
      titles: [...xml.querySelectorAll('title')].map(title => title.textContent) };
  }, svg);
  expect(document).toMatchObject({ error: false, scripts: 0 });
  expect(document.titles.some(title => title.includes(value))).toBe(true);
  const saved = JSON.parse(await downloadText(page, files, 'Save show JSON'));
  expect(saved.version).toBe(20);
  expect(saved.stage.organization.members).toEqual(members);
  expect(saved.cues).toEqual(initial.cues);

  await page.reload();
  await expect(await openJson(page, saved)).toBeHidden();
  expect((await state(page)).stage.organization.members).toEqual(members);
  await viewMenu(page).click();
  await expect(page.getByLabel('Display colors', { exact: true })).toHaveValue('off');
  await viewMenu(page).click();
  const corrupt = structuredClone(saved);
  corrupt.stage.organization.members[0].fields = { ['__proto__']: 'invalid' };
  const intact = await state(page);
  files = await openJson(page, corrupt);
  await expect(files.getByRole('status')).toContainText(/fields/);
  expect(await state(page)).toEqual(intact);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxArmed())).toBe(false);
});

test('display palettes leave cue colors and DMX bytes intact and visible scope excludes hidden exchange objects', async ({ page }) => {
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  show.rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, unitId: id(1), label: 'Spot for scope check' }];
  show.rig.trussPods[0].fixtures.push({
    id: 'test-par', type: 'wash', modelName: 'ColorSource PAR', count: 1,
    catalogId: 'etc-colorsource-par', dmxMode: 'RGB (3-Ch)', dmxChannels: 3,
    dmxUniverse: 1, dmxStartChannel: 450,
  });
  const fixture = 'fixture:' + id(1);
  show.stage.organization = {
    layers: [{ id: id(2), name: 'Tour' }, { id: id(3), name: 'Tour', parentId: id(2) }, { id: id(5), name: 'Video' }],
    classes: [{ id: id(4), name: 'Front' }],
    members: [{ object: fixture, layerId: id(3), classIds: [id(4)], fields: { crew: 'Lighting' } },
      { object: 'wall:side-led', layerId: id(5), fields: { crew: 'Video' } }],
  };
  await page.goto('/?probe');
  await expect(await openJson(page, show)).toBeHidden();
  const cues = (await state(page)).cues;
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.patchShowState({ autoDirector: false, movementMode: 'manual', colorSplitMode: 'solid',
      strobeRate: 0, audioReactive: false, blackout: false, washIntensity: 0.7, focusMarkId: null, movingGroups: undefined });
    probe.setPreviewFramesPaused(true);
    for (let i = 0; i < 5; i++) probe.stepAndReadLuminance(250);
  });
  const snapshot = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.stepAndReadLuminance(16);
    return { sim: probe.dmxSnapshot(), wire: probe.physicalDmxSnapshot(), armed: probe.dmxArmed(), live: probe.dmxLive() };
  });
  await snapshot();
  const before = await snapshot();
  expect(before.sim.u1.some(byte => byte > 0)).toBe(true);
  expect(before.wire.u1.slice(449, 452).some(byte => byte > 0)).toBe(true);
  expect(before).toMatchObject({ armed: false, live: false });

  await viewMenu(page).click();
  const overlay = page.getByLabel('Display colors', { exact: true });
  const colors = () => page.evaluate(() => window.stageforgeProbe.displayColors());
  const legend = page.getByRole('list', { name: 'Display color legend' });
  for (const [mode, text] of [['layer', /Tour/], ['class', 'Front'], ['universe', 'Universe 1'], ['field', '"Lighting"']]) {
    await overlay.selectOption(mode);
    await expect(legend.getByText('Unknown / unassigned')).toBeVisible();
    await expect(legend.getByText(text).first()).toBeVisible();
    await expect.poll(async () => (await colors())[fixture]).toMatch(/^#[0-9a-f]{6}$/i);
    expect(await page.evaluate(() => window.stageforgeProbe.missingExportRoles())).toEqual([]);
    expect(await snapshot()).toEqual(before);
  }
  expect((await state(page)).cues).toEqual(cues);
  await page.getByRole('checkbox', { name: 'Hide layer 1: Tour' }).check();
  await expect.poll(async () => (await colors())[fixture]).toBeUndefined();
  await expect.poll(async () => (await view(page))[fixture]).toBe(false);
  await viewMenu(page).click();

  const files = await filesDialog(page);
  const scope = files.getByLabel('Drawing and exchange scope');
  await expect(scope).toHaveValue('full');
  expect(await downloadText(page, files, /CAD plan/)).toContain('Spot for scope check');
  await scope.selectOption('visible');
  const filtered = await downloadText(page, files, /CAD plan/);
  expect(filtered).not.toContain('Spot for scope check');
  expect(filtered).toContain('1 hidden object omitted');
  expect(await downloadText(page, files, /Custom fields CSV/)).not.toContain('Lighting');
  expect(await downloadText(page, files, /Stage drawing SVG/)).not.toContain(fixture);
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const archive = unzipSync(new Uint8Array(await readFile(await (await pending).path())));
  expect(archive['StageForge_show.json']).toBeUndefined();
  const xml = strFromU8(archive['GeneralSceneDescription.xml']);
  expect(xml).toContain('1 hidden object omitted');
  expect(xml).toContain(nameWithId('LAYER', 'Video', id(5)));
  expect(xml).not.toContain(`uuid="${id(1)}"`);
});

test('drawings and fields use the durable span identity cached by full MVR export', async ({ page }) => {
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  const legacy = 'truss:layout-truss-1';
  const layer = '00000000-0000-4000-8000-000000000010';
  show.stage.organization = {
    layers: [{ id: layer, name: 'Scenic supports' }], classes: [],
    members: [{ object: legacy, layerId: layer, fields: { crew: 'Rigging' } }],
  };
  await page.goto('/?probe');
  await expect(await openJson(page, show)).toBeHidden();
  const files = await filesDialog(page);
  const before = await downloadText(page, files, /Custom fields CSV/);
  expect(before).toContain(`,${legacy},`);
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const archive = unzipSync(new Uint8Array(await readFile(await (await pending).path())));
  const mvr = JSON.parse(strFromU8(archive['StageForge_show.json']));
  const spanId = mvr.stage.layout.trusses[0].id;
  expect(spanId).toMatch(uuid);
  const key = 'span:' + spanId;
  expect(mvr.stage.organization.members[0].object).toBe(key);
  const saved = JSON.parse(await downloadText(page, files, 'Save show JSON'));
  expect(saved.stage.organization.members[0].object).toBe(key);
  expect(await downloadText(page, files, /Custom fields CSV/)).toContain(`,${key},`);
  expect(await downloadText(page, files, /Stage drawing SVG/)).toContain(`data-object="${key}"`);
  const layerName = nameWithId('LAYER', 'Scenic supports', layer);
  const fullDxf = await downloadText(page, files, /CAD plan/);
  expect(fullDxf).toContain(layerName);
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await viewMenu(page).click();
  await page.getByRole('checkbox', { name: 'Hide layer 1: Scenic supports' }).check();
  await viewMenu(page).click();
  await filesDialog(page);
  await files.getByLabel('Drawing and exchange scope').selectOption('visible');
  expect(await downloadText(page, files, /Custom fields CSV/)).not.toContain('Rigging');
  expect(await downloadText(page, files, /Stage drawing SVG/)).not.toContain(`data-object="${key}"`);
  const dxf = await downloadText(page, files, /CAD plan/);
  expect(dxf).toContain('1 hidden object omitted');
  // Group code 8 assigns an entity to a layer.
  const spanEntities = new RegExp(`(?:^|\\n)8\\r?\\n${layerName}(?:\\r?\\n|$)`);
  expect(fullDxf).toMatch(spanEntities);
  expect(dxf).not.toMatch(spanEntities);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('deleting a legacy span retires its fields before another span takes its ordinal', async ({ page }) => {
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  show.stage.layout.trusses.push({ ...show.stage.layout.trusses[0], height: 5 });
  show.stage.organization = {
    layers: [], classes: [],
    members: [{ object: 'truss:layout-truss-1', fields: { crew: 'Rigging' } }],
  };
  await page.goto('/?probe');
  await expect(await openJson(page, show)).toBeHidden();
  const designer = await openDesigner(page);
  await designer.getByLabel('Plan objects').selectOption('s:0');
  await designer.getByRole('button', { name: 'Delete layout truss', exact: true }).click();
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();
  const stage = (await state(page)).stage;
  expect(stage.layout.trusses).toEqual([show.stage.layout.trusses[1]]);
  expect(stage.organization).toBeUndefined();
  const files = await filesDialog(page);
  const saved = JSON.parse(await downloadText(page, files, 'Save show JSON'));
  expect(saved.version).toBe(source.version);
  expect(saved.stage.organization).toBeUndefined();
  const mvr = JSON.parse(strFromU8((await downloadMvr(page, files))['StageForge_show.json']));
  expect(mvr.version).toBe(5);
  expect(mvr.stage.organization).toBeUndefined();
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

for (const action of ['Delete layout truss', 'Convert to rig truss']) {
  test(`${action} preserves later hidden and locked layout trusses`, async ({ page }) => {
    const show = structuredClone(source);
    show.version = 20;
    show.$schema = show.$schema.replace('v3', 'v20');
    const hidden = '00000000-0000-4000-8000-000000000010';
    const locked = '00000000-0000-4000-8000-000000000011';
    const durable = '00000000-0000-4000-8000-000000000012';
    const [first] = show.stage.layout.trusses;
    const laterLegacy = { ...first, height: 5.12345 };
    const laterDurable = { ...first, id: durable, height: 6 };
    show.stage.layout.trusses = [first, laterLegacy, laterDurable];
    show.stage.organization = {
      layers: [{ id: hidden, name: 'Hidden' }, { id: locked, name: 'Locked' }], classes: [],
      members: [
        { object: 'truss:layout-truss-2', layerId: hidden, fields: { crew: 'Rigging' } },
        { object: 'span:' + durable, layerId: locked },
      ],
    };

    await page.goto('/?probe');
    await expect(await openJson(page, show)).toBeHidden();
    await viewMenu(page).click();
    await page.getByRole('checkbox', { name: 'Hide layer 1: Hidden' }).check();
    await page.getByRole('checkbox', { name: 'Lock layer 2: Locked' }).check();
    await viewMenu(page).click();
    const designer = await openDesigner(page);
    const objects = designer.getByLabel('Plan objects');
    await expect(objects.locator('option[value="s:1"]')).toBeDisabled();
    await expect(objects.locator('option[value="s:2"]')).toBeDisabled();
    await objects.selectOption('s:0');
    await designer.getByRole('button', { name: action, exact: true }).click();
    await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
    await expect(designer).toBeHidden();

    const { stage } = await state(page);
    const [promoted] = stage.layout.trusses;
    expect(promoted.id).toMatch(uuid);
    expect(stage.layout.trusses).toEqual([{ ...laterLegacy, id: promoted.id }, laterDurable]);
    expect(stage.organization.members).toEqual([
      { ...show.stage.organization.members[0], object: 'span:' + promoted.id },
      show.stage.organization.members[1],
    ]);
    const podCount = await page.evaluate(() => window.stageforgeProbe.rig().trussPods.length);
    expect(podCount).toBe(show.rig.trussPods.length + Number(action === 'Convert to rig truss'));
    await expect.poll(async () => (await view(page))['span:' + promoted.id]).toBe(false);
    await undo(page).click();
    await expect.poll(async () => (await state(page)).stage.organization).toEqual(show.stage.organization);
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  });
}

test('repeated visible-only MVR exports keep legacy truss, hang and prop UUIDs stable', async ({ page }) => {
  await page.goto('/?probe');
  await expect(await openJson(page, source)).toBeHidden();
  const files = await filesDialog(page);
  await files.getByLabel('Drawing and exchange scope').selectOption('visible');
  const exportedObjects = async () => {
    const archive = await downloadMvr(page, files);
    expect(archive['StageForge_show.json']).toBeUndefined();
    return page.evaluate(xml => {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      return [...doc.querySelectorAll('Truss, SceneObject')]
        .map(object => [object.getAttribute('name'), object.getAttribute('uuid')]);
    }, strFromU8(archive['GeneralSceneDescription.xml']));
  };
  const before = await exportedObjects();
  for (const name of [/Authored truss/, /PA hang/, /(?:Scenic|Inflatable) prop/]) {
    expect(before.find(([label]) => name.test(label))?.[1]).toMatch(uuid);
  }
  expect(await exportedObjects()).toEqual(before);
  expect(JSON.parse(await downloadText(page, files, 'Save show JSON')).stage.layout).toEqual(source.stage.layout);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('display colors reset on file open and Viewer keeps independent colors', async ({ page }) => {
  const withFields = (name, fields) => ({
    ...source, version: 20, $schema: source.$schema.replace('v3', 'v20'), rig: { ...source.rig, name },
    stage: { ...source.stage, organization: {
      layers: [], classes: [], members: [{ object: 'wall:side-led', fields }],
    } },
  });
  const first = withFields('First stage', { area: 'Side', crew: 'Video' });
  const next = withFields('Next stage', { riggingNote: 'Inspect' });
  const overlay = page.getByLabel('Display colors', { exact: true });
  const field = page.getByLabel('Overlay field', { exact: true });
  const colors = () => page.evaluate(() => window.stageforgeProbe.displayColors());
  await page.goto('/?probe');
  await expect(await openJson(page, first)).toBeHidden();
  await viewMenu(page).click();
  await overlay.selectOption('field');
  await field.fill('crew');
  await overlay.selectOption('off');
  await overlay.selectOption('field');
  await expect(field).toHaveValue('area');
  await overlay.selectOption('universe');
  await expect.poll(colors).not.toEqual({});
  await viewMenu(page).click();

  await openJson(page, next, true);
  const exit = page.getByRole('button', { name: 'Exit viewer' });
  await expect(exit).toBeVisible();
  await viewMenu(page).click();
  await expect(overlay).toHaveValue('off');
  await expect.poll(colors).toEqual({});
  await overlay.selectOption('field');
  await expect(field).toHaveValue('riggingNote');
  await page.getByLabel('Open show in viewer', { exact: true }).setInputFiles({
    name: 'next.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(first)),
  });
  await expect(page.getByRole('heading', { name: 'First stage' })).toBeVisible();
  await expect.poll(colors).toEqual({});
  await exit.click();
  if (!(await overlay.isVisible())) await viewMenu(page).click();
  await expect(overlay).toHaveValue('universe');
  await viewMenu(page).click();

  await expect(await openJson(page, next)).toBeHidden();
  await viewMenu(page).click();
  await expect(overlay).toHaveValue('off');
  await overlay.selectOption('field');
  await expect(field).toHaveValue('riggingNote');
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

for (const [moduleName, button] of [['stageDxf', /CAD plan/], ['stageDrawing', /Stage drawing SVG/]]) {
  test(`cancels a pending ${moduleName === 'stageDxf' ? 'CAD' : 'SVG'} export after opening another show`, async ({ page }) => {
    await page.goto('/?probe');
    await expect(await openJson(page, source)).toBeHidden();
    const files = await filesDialog(page);
    await page.evaluate(() => {
      window.exportClicks = [];
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) window.exportClicks.push(this.download);
        click.call(this);
      };
    });
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    let requested;
    const started = new Promise(resolve => { requested = resolve; });
    await page.route(new RegExp(`(?:/src/data/${moduleName}\\.ts|/assets/${moduleName}-[^/]+\\.js)(?:\\?.*)?$`), async route => {
      requested();
      await hold;
      await route.continue();
    });
    try {
      await files.getByRole('button', { name: button }).click();
      await started;
      await files.getByRole('button', { name: 'Close Show files' }).click();
      const next = { ...source, rig: { ...source.rig, name: 'Another stage' } };
      await expect(await openJson(page, next)).toBeHidden();
      release();
      await filesDialog(page);
      await downloadText(page, files, button);
      const exports = await page.evaluate(() => window.exportClicks);
      expect(exports).toHaveLength(1);
      expect(exports[0]).toMatch(/another.stage/i);
      expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
    } finally {
      release();
    }
  });
}

test('Arena Rock display color render counters and frame samples @serial-perf', async ({ page }, info) => {
  await page.goto('/?probe');
  await openLegacyArena(page);
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setRenderSettings({ bloom: 'off' });
    probe.patchShowState({ autoDirector: false, movementMode: 'manual', audioReactive: false });
  });
  const sample = () => page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const frames = await probe.measureFrames({ warmupFrames: 10, sampleFrames: 35, gpu: true });
    return { frames, stats: probe.graphicsProbe().stats, dmxLive: probe.dmxLive(), dmxArmed: probe.dmxArmed() };
  });
  const liveOff = await sample();
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  await viewMenu(page).click();
  const overlay = page.getByLabel('Display colors', { exact: true });
  const setMode = async (mode) => {
    await overlay.selectOption(mode);
    await expect.poll(() => page.evaluate(() => Object.keys(window.stageforgeProbe.displayColors()).length > 0))
      .toBe(mode !== 'off');
  };
  // Smoke changes the number of submitted quads as the show runs.
  // Redraw one simulation frame in each mode to isolate the overlay's render cost.
  const frozen = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.redrawAndCapture();
    return { stats: probe.graphicsProbe().stats, tick: probe.controlLoopHealth().seq };
  });
  const off = await frozen();
  await setMode('universe');
  const on = await frozen();
  await setMode('off');
  const restored = await frozen();

  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(false));
  await setMode('universe');
  const liveOn = await sample();
  await setMode('off');
  const liveRestored = await sample();
  await info.attach('Arena Rock display overlay frames and counters', {
    body: JSON.stringify({
      frozen: { off, on, restored },
      live: { off: liveOff, on: liveOn, restored: liveRestored },
    }, null, 2), contentType: 'application/json',
  });
  for (const measured of [liveOff, liveOn, liveRestored]) expect(measured).toMatchObject({ dmxLive: false, dmxArmed: false });
  expect(on.tick).toBe(off.tick);
  expect(restored.tick).toBe(off.tick);
  expect(on.stats.objects - off.stats.objects).toBe(1);
  expect(on.stats.calls - off.stats.calls).toBeLessThanOrEqual(1);
  expect(on.stats.visibleMeshes).toBe(off.stats.visibleMeshes);
  expect(on.stats.triangles).toBe(off.stats.triangles);
  expect(on.stats.textures).toBe(off.stats.textures);
  for (const key of ['objects', 'calls', 'triangles', 'geometries', 'visibleMeshes', 'textures', 'autoUpdating']) {
    expect(restored.stats[key], key).toBe(off.stats[key]);
  }
});
