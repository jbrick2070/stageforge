import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

test.describe.configure({ mode: 'parallel' });

const authoredShow = JSON.parse(await readFile(
  new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8',
));
const propId = '00000000-0000-4000-8000-000000000001';

async function openShow(page, document = authoredShow) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await files.getByLabel('Open show file').setInputFiles({
    name: 'history.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await expect(files).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(document.rig.name);
}

async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(designer).toBeVisible();
  return designer;
}

const undo = page => page.getByRole('button', { name: 'Undo document edit', exact: true });
const redo = page => page.getByRole('button', { name: 'Redo document edit', exact: true });
const documentState = page => page.evaluate(() => window.stageforgeProbe.authoredDocument());
const preflight = page => page.evaluate(() => window.stageforgeProbe.preflightReport().overallStatus);

async function runPreflight(page) {
  await page.getByRole('button', { name: /^Pre-flight status:/ }).click();
  await page.getByTestId('preflight-run-check').click();
  await expect.poll(() => preflight(page)).not.toBe('not_checked');
  await page.getByRole('button', { name: 'Close pre-flight check' }).click();
}

test('undo and redo a standalone rig import preserve a later master level adjustment @safety', async ({ page }) => {
  const { rig } = JSON.parse(await readFile(new URL('../fixtures/legacy-v1.stageforge.show.json', import.meta.url), 'utf8'));
  const look = () => page.evaluate(() => window.stageforgeProbe.showStateSummary());
  const rigName = () => page.evaluate(() => window.stageforgeProbe.rig().name);
  await page.goto('/?probe');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.rig === 'function');
  await expect.poll(rigName).toBe('Signal Tower Broadcast Rig');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'legacy.stageforge.rig.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(rig)),
  });
  await expect(files).toBeHidden();
  await expect.poll(rigName).toBe(rig.name);
  await expect.poll(look).toMatchObject({ tourText: 'STAGEFORGE // WORLD TOUR' });

  await page.getByRole('slider', { name: 'MASTER', exact: true }).fill('0.43');
  await expect.poll(look).toMatchObject({ masterDimmer: 0.43 });
  await undo(page).click();
  await expect.poll(rigName).toBe('Signal Tower Broadcast Rig');
  await expect.poll(look).toMatchObject({ tourText: 'SIGNAL TOWER // LIVE FEED', masterDimmer: 0.43 });
  await redo(page).click();
  await expect.poll(rigName).toBe(rig.name);
  await expect.poll(look).toMatchObject({ tourText: 'STAGEFORGE // WORLD TOUR', masterDimmer: 0.43 });
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});


test('one drag makes one draft edit, Apply makes one document edit, and Cancel preserves redo @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openShow(page);
  const before = await documentState(page);
  await expect(undo(page)).toBeDisabled();
  let designer = await openDesigner(page);
  const wall = designer.locator('[data-item="wall"][data-id="side-led"] > polygon:not(.sd-hit)');
  const box = await wall.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 72, box.y + box.height / 2 + 36, { steps: 8 });
  await page.mouse.up();

  const draftUndo = designer.getByRole('button', { name: 'Undo', exact: true });
  const draftRedo = designer.getByRole('button', { name: 'Redo', exact: true });
  await expect(draftUndo).toBeEnabled();
  await expect.poll(() => documentState(page)).toEqual(before);
  await draftUndo.click();
  await expect(draftUndo).toBeDisabled();
  await draftRedo.click();
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  const applied = await documentState(page);
  expect(applied.stage.walls.find(w => w.id === 'side-led').x).not.toBe(4.25);
  await undo(page).click();
  await expect.poll(() => documentState(page)).toEqual(before);
  await expect(undo(page)).toBeDisabled();
  await expect(redo(page)).toBeEnabled();

  designer = await openDesigner(page);
  await designer.getByLabel('Plan objects').selectOption('w:side-led');
  await designer.getByRole('button', { name: 'Delete screen' }).click();
  await designer.getByRole('button', { name: 'Cancel', exact: true }).click();
  await designer.getByTestId('stage-designer-discard-confirm').getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(designer).toBeHidden();
  await expect.poll(() => documentState(page)).toEqual(before);
  await expect(undo(page)).toBeDisabled();
  await redo(page).click();
  await expect.poll(() => documentState(page)).toEqual(applied);
});

test('undo and redo restore wall cues and durable layout IDs together while the camera stays put and DMX stays off @safety', async ({ page }) => {
  const show = structuredClone(authoredShow);
  show.version = 19;
  show.$schema = show.$schema.replace(/v3(\.schema\.json)$/, 'v19$1');
  show.stage.layout.props[0].id = propId;
  await page.goto('/?probe');
  await openShow(page, show);
  const before = await documentState(page);
  expect(before.stage.layout.props[0].id).toBe(propId);
  expect(before.stage.screenEvents.length).toBeGreaterThan(0);
  const designer = await openDesigner(page);
  await designer.getByLabel('Plan objects').selectOption('w:side-led');
  await designer.getByRole('button', { name: 'Delete screen' }).click();
  await designer.getByLabel('Plan objects').selectOption({ label: 'Inflatable 1' });
  await designer.getByRole('button', { name: 'Delete prop' }).click();
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  const after = await documentState(page);
  expect(after.stage.screenEvents).toEqual([]);
  expect(after.stage.layout.props ?? []).toEqual([]);

  await page.getByLabel('Camera view', { exact: true }).selectOption('overhead');
  await runPreflight(page);
  for (let i = 0; i < 3; i++) {
    await undo(page).click();
    await expect.poll(() => documentState(page)).toEqual(before);
    await expect.poll(() => preflight(page)).toBe('not_checked');
    expect(await page.evaluate(() => [window.stageforgeProbe.dmxArmed(), window.stageforgeProbe.dmxLive()])).toEqual([false, false]);
    await redo(page).click();
    await expect.poll(() => documentState(page)).toEqual(after);
    expect(await page.evaluate(() => [window.stageforgeProbe.dmxArmed(), window.stageforgeProbe.dmxLive()])).toEqual([false, false]);
  }
  await expect(page.getByLabel('Camera view', { exact: true })).toHaveValue('overhead');
});

async function renameFirstCue(page, name) {
  await page.getByRole('button', { name: 'Edit cue list', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit cue list' });
  await editor.getByLabel('Cue name').fill(name);
  await editor.getByRole('button', { name: 'Apply cues' }).click();
  await expect(editor).toBeHidden();
}

test('native text undo leaves active document history alone and branching drops redo @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openShow(page);
  const original = (await documentState(page)).cues[0].name;
  await renameFirstCue(page, 'First look edit');
  await expect(undo(page)).toBeEnabled();

  await page.getByRole('button', { name: 'Motors & FX', exact: true }).click();
  await page.getByRole('button', { name: 'Tour Text', exact: true }).click();
  expect(await page.locator('dialog[open],[aria-modal=true]').count()).toBe(0);
  const name = page.getByPlaceholder('ARTIST // TOUR NAME');
  const unedited = await name.inputValue();
  await name.press('End');
  await name.press('x');
  await expect(name).not.toHaveValue(unedited);
  await name.press('ControlOrMeta+z');
  await expect(name).toHaveValue(unedited);
  await expect.poll(async () => (await documentState(page)).cues[0].name).toBe('First look edit');
  await expect(undo(page)).toBeEnabled();
  await expect(redo(page)).toBeDisabled();

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.locator('body').press('ControlOrMeta+z');
  await expect.poll(async () => (await documentState(page)).cues[0].name).toBe(original);
  await expect(redo(page)).toBeEnabled();
  await renameFirstCue(page, 'Second look edit');
  await expect(undo(page)).toBeEnabled();
  await expect(redo(page)).toBeDisabled();
  await expect.poll(async () => (await documentState(page)).cues[0].name).toBe('Second look edit');

  await renameFirstCue(page, 'Third look edit');
  await undo(page).click();
  await expect(undo(page)).toBeEnabled();
  await expect(redo(page)).toBeEnabled();

  const other = structuredClone(authoredShow);
  other.rig.name = 'Next rehearsal';
  await openShow(page, other);
  await expect(undo(page)).toBeDisabled();
  await expect(redo(page)).toBeDisabled();
  await expect.poll(async () => (await documentState(page)).cues[0].name).toBe(original);
});

test('undo a rig removal with its unit patch and projector references in the desk, cues and take @safety', async ({ page }) => {
  const show = structuredClone(authoredShow);
  show.version = 19;
  show.$schema = show.$schema.replace('v3.schema', 'v19.schema');
  const unitId = '00000000-0000-4000-8000-000000000002';
  const projector = 'unit:' + unitId;
  const survivor = JSON.stringify([null, 'projectors', 1]);
  show.rig.trussPods = [];
  show.look.motors.podTargets = {};
  show.rig.floorFx = [{ id: 'projectors', modelName: 'History RGB projector', count: 2, type: 'floor_laser',
    dmxUniverse: 1, dmxStartChannel: 1, x: 0, z: 1, spread: 2,
    unitOverrides: [{ index: 1, unitId, dmxUniverse: 2, dmxStartChannel: 101 }] }];
  show.look.laser = { ...show.look.laser, enabled: false, projectors: { [projector]: { beamCount: 9 }, [survivor]: { beamCount: 5 } } };
  show.cues = [{ id: 'projector-cue', name: 'Projector cue', tag: 'USER', accent: '#ffffff', state: { laser: show.look.laser } }];
  show.activeCueId = null;
  show.timeline.events = [{ ...show.timeline.events[0], look: show.look, cueId: null }];

  await page.goto('/?probe');
  await openShow(page, show);
  const state = () => page.evaluate(() => ({
    rig: window.stageforgeProbe.rig(),
    document: window.stageforgeProbe.authoredDocument(),
    projectorSettings: window.stageforgeProbe.laserProjectorSettings(),
  }));
  const before = await state();
  expect(before.projectorSettings).toEqual({ [projector]: { beamCount: 9 }, [survivor]: { beamCount: 5 } });
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: 'Remove one History RGB projector' }).click();
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();
  const removed = await state();
  expect(removed.rig.floorFx[0].unitOverrides ?? []).toEqual([]);
  expect(removed.projectorSettings).toEqual({ [survivor]: { beamCount: 5 } });
  expect(removed.document.cues[0].state.laser.projectors).toEqual(removed.projectorSettings);
  expect(removed.document.timeline.events[0].look.laser.projectors).toEqual(removed.projectorSettings);

  await page.getByRole('button', { name: 'Lasers', exact: true }).click();
  await page.getByLabel('Laser projector', { exact: true }).selectOption(survivor);
  await page.getByRole('slider', { name: 'Beams per projector', exact: true }).fill('12');
  before.projectorSettings[survivor].beamCount = 12;
  removed.projectorSettings[survivor].beamCount = 12;
  await undo(page).click();
  await expect.poll(state).toEqual(before);
  await redo(page).click();
  await expect.poll(state).toEqual(removed);
});

test('reviewed MVR imports undo as one edit and Pitch Viewer preserves the desk history @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openShow(page);
  const before = await documentState(page);
  const scene = `<?xml version="1.0"?>
<GeneralSceneDescription verMajor="1" verMinor="6" provider="OtherTool">
<Scene><Layers><Layer uuid="00000000-0000-4000-8000-000000000010" name="Imported rehearsal"><ChildList>
<Truss uuid="00000000-0000-4000-8000-000000000011" name="Imported truss">
<Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,4500}</Matrix><ChildList/>
</Truss></ChildList></Layer></Layers></Scene></GeneralSceneDescription>`;
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'imported-rehearsal.mvr',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(zipSync({ 'GeneralSceneDescription.xml': strToU8(scene) })),
  });
  const preflight = page.getByRole('dialog', { name: 'MVR import preflight' });
  await expect(preflight).toBeVisible();
  await preflight.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(preflight).toBeHidden();
  await expect(undo(page)).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Imported rehearsal');
  const imported = await documentState(page);
  expect(imported.stage?.screenEvents ?? []).toEqual([]);

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await files.getByLabel('Open show in viewer').setInputFiles({
    name: 'viewer.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(authoredShow)),
  });
  await expect(page.getByRole('button', { name: 'Exit viewer' })).toBeVisible();
  await expect(undo(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Exit viewer' }).click();

  await undo(page).click();
  await expect.poll(() => documentState(page)).toEqual(before);
  await expect(undo(page)).toBeDisabled();
  await redo(page).click();
  await expect.poll(() => documentState(page)).toEqual(imported);
});

test('one Rig Builder slider drag undoes in one step and keeps the preceding cue edit @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openShow(page);
  const width = () => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0].width);
  const initial = await width();
  await renameFirstCue(page, 'Keep this edit');
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'WIDTH', exact: true }).first();
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();
  expect(await width()).not.toBe(initial);
  await undo(page).click();
  await expect.poll(width).toBe(initial);
  await expect.poll(async () => (await documentState(page)).cues[0].name).toBe('Keep this edit');
  await expect(undo(page)).toBeEnabled();
  await undo(page).click();
  await expect(undo(page)).toBeDisabled();
});

test('undoing a secondary cue keeps the same-named clip uploaded to the main wall @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openShow(page);
  await page.getByRole('button', { name: 'Motors & FX', exact: true }).click();
  const upload = {
    name: 'shared-wall.webm', mimeType: 'video/webm',
    buffer: await readFile(new URL('../fixtures/transport.webm', import.meta.url)),
  };
  await page.getByLabel('Wall cue time (s)', { exact: true }).fill('4');
  await page.getByLabel('Load secondary screen media', { exact: true }).setInputFiles(upload);
  await page.getByRole('button', { name: 'Apply wall cue', exact: true }).click();
  await page.getByLabel('Load screen media', { exact: true }).setInputFiles(upload);
  const mainPlaying = () => page.evaluate(() => window.stageforgeProbe.primaryScreen().playing);
  await expect.poll(mainPlaying).toBe(true);
  await undo(page).click();
  await expect.poll(async () => (await documentState(page)).stage.screenEvents.some(event => event.name === upload.name)).toBe(false);
  await expect.poll(mainPlaying).toBe(true);
  await redo(page).click();
  await expect.poll(async () => (await documentState(page)).stage.screenEvents.some(event => event.name === upload.name)).toBe(true);
  await expect.poll(mainPlaying).toBe(true);
});

test('exporting MVR preserves redo and the current pre-flight @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openShow(page);
  await renameFirstCue(page, 'Keep redo after export');
  await undo(page).click();
  await runPreflight(page);
  const status = await preflight(page);
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const mvr = await transfer;
  expect(mvr.suggestedFilename()).toMatch(/\.mvr$/);
  const archive = unzipSync(new Uint8Array(await readFile(await mvr.path())));
  const exported = JSON.parse(strFromU8(archive['StageForge_show.json']));
  const showTransfer = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  const saved = JSON.parse(await readFile(await (await showTransfer).path(), 'utf8'));
  expect(saved.stage.layout).toEqual(exported.stage.layout);
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await expect(undo(page)).toBeDisabled();
  await expect(redo(page)).toBeEnabled();
  expect(await preflight(page)).toBe(status);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  await redo(page).click();
  await expect.poll(async () => (await documentState(page)).cues[0].name).toBe('Keep redo after export');
});

test('the desk keeps pending timecode with no take and commits recording and existing take metadata through history @safety', async ({ page }) => {
  const show = structuredClone(authoredShow);
  delete show.timeline;
  show.stage.screenEvents = [];
  await page.goto('/?probe');
  await openShow(page, show);
  await renameFirstCue(page, 'Redo remains available');
  await undo(page).click();
  async function setOffset(seconds) {
    await page.getByRole('button', { name: 'Show control', exact: true }).click();
    const offset = page.getByLabel('Timecode start offset', { exact: true });
    await offset.fill(seconds);
    await offset.press('Tab');
    await page.getByRole('button', { name: 'Close show control', exact: true }).click();
  }
  await runPreflight(page);
  const checked = await preflight(page);
  await setOffset('00:00:02:00');
  expect(await preflight(page)).toBe(checked);
  await expect(undo(page)).toBeDisabled();
  await expect(redo(page)).toBeEnabled();
  await page.getByRole('button', { name: 'Record take', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  const timeline = async () => (await documentState(page)).timeline;
  await expect.poll(timeline).toMatchObject({ timecodeOffsetMs: 2000 });
  await expect(redo(page)).toBeDisabled();
  await expect.poll(() => preflight(page)).toBe('not_checked');
  await runPreflight(page);
  await setOffset('00:00:03:00');
  await expect.poll(() => preflight(page)).toBe('not_checked');
  await expect.poll(timeline).toMatchObject({ timecodeOffsetMs: 3000 });
  await undo(page).click();
  await expect.poll(timeline).toMatchObject({ timecodeOffsetMs: 2000 });
  await undo(page).click();
  await expect.poll(timeline).toBeUndefined();
  await redo(page).click();
  await expect.poll(timeline).toMatchObject({ timecodeOffsetMs: 2000 });
});

test('undo and redo restore the show look and main wall after a Rig Builder preset replacement @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openShow(page);
  await page.getByRole('button', { name: 'Motors & FX', exact: true }).click();
  await page.getByLabel('Load screen media', { exact: true }).setInputFiles('tests/fixtures/transport.webm');
  const look = () => page.evaluate(() => window.stageforgeProbe.showStateSummary());
  const before = await look();
  const mainPlaying = () => page.evaluate(() => window.stageforgeProbe.primaryScreen().playing);
  await expect.poll(mainPlaying).toBe(true);
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /Signal Tower Broadcast Rig/ }).click();
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();
  const after = await look();
  expect(after).not.toEqual(before);
  await expect.poll(mainPlaying).toBe(false);
  await undo(page).click();
  await expect.poll(look).toEqual(before);
  await expect.poll(mainPlaying).toBe(true);
  await redo(page).click();
  await expect.poll(look).toEqual(after);
  await expect.poll(mainPlaying).toBe(false);
});

test('receive preview changes stay outside document undo and redo @safety', async ({ page }) => {
  await page.addInitScript(() => {
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      async artNetInput({ type, authority }) {
        if (type === 'listInterfaces') return [];
        if (type !== 'start') return true;
        return { authority, phase: 'listening', port: 6454, error: null, anchorMs: performance.now() };
      },
      onArtNetInputStatus: () => () => {},
      onArtNetInputBatch: () => () => {},
      ackArtNetInput: () => {},
    };
  });
  await page.goto('/?probe');
  await openShow(page);
  const before = await documentState(page);
  await renameFirstCue(page, 'Rehearsal cue edit');
  const edited = await documentState(page);
  expect(edited.cues[0].name).toBe('Rehearsal cue edit');
  await page.getByRole('button', { name: 'DMX monitor', exact: true }).click();
  const monitor = page.getByRole('complementary', { name: 'DMX monitor', exact: true });
  await monitor.getByRole('button', { name: 'Art-Net input', exact: true }).click();
  await monitor.getByRole('button', { name: 'Start listening', exact: true }).click();
  await expect(monitor.getByTestId('level-source-status')).toHaveText('Art-Net listening · awaiting first frame');
  await monitor.getByRole('combobox', { name: 'Level source', exact: true }).selectOption('external');
  await monitor.getByRole('button', { name: 'Close DMX monitor', exact: true }).click();
  const source = page.getByRole('combobox', { name: 'Level source', exact: true });
  await expect(source).toHaveValue('external');
  await undo(page).click();
  await expect.poll(() => documentState(page)).toEqual(before);
  await expect(source).toHaveValue('external');
  await expect(undo(page)).toBeDisabled();
  await source.selectOption('desk');
  await expect(redo(page)).toBeEnabled();
  await redo(page).click();
  await expect.poll(() => documentState(page)).toEqual(edited);
  await expect(source).toHaveValue('desk');
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});
