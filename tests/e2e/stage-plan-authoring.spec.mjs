// Visual 2D authoring of screens, speaker hangs and the native layout in the Stage designer.
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const showFile = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));

async function openShow(page) {
  await page.goto('/?probe');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles(showFile);
  await expect(files).toBeHidden();
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.hangs())).length).toBe(2);
}

async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(designer).toBeVisible();
  return designer;
}

const centre = async (locator) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

async function dragBy(page, locator, dx, dy) {
  const from = await centre(locator);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}

const field = (designer, label) => designer.getByLabel(label, { exact: true });
const numberIn = async (designer, label) => Number(await field(designer, label).inputValue());

test('Cancel leaves the live rig, screens and hangs untouched', async ({ page }) => {
  await openShow(page);
  const before = await page.evaluate(() => window.stageforgeProbe.hangs());
  const screensBefore = await page.evaluate(() => window.stageforgeProbe.screens().map(s => s.id));
  let designer = await openDesigner(page);
  await dragBy(page, designer.locator('[data-item="wall"][data-id="side-led"] > polygon:not(.sd-hit)'), 120, 40);
  await dragBy(page, designer.locator('[data-item="hang"][data-id="1"] > polygon'), -80, 0);
  await designer.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(designer).toBeHidden();
  expect(await page.evaluate(() => window.stageforgeProbe.hangs())).toEqual(before);
  expect(await page.evaluate(() => window.stageforgeProbe.screens().map(s => s.id))).toEqual(screensBefore);

  designer = await openDesigner(page);
  await designer.getByLabel('Plan objects').selectOption('w:side-led');
  expect(await numberIn(designer, 'Center X')).toBe(4.25);
  expect(await numberIn(designer, 'Yaw')).toBe(-18);
  await designer.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('drag, aim and resize screens and hangs on the plan, edit the layout, and keep wall cues', async ({ page }, info) => {
  test.setTimeout(120_000);
  await openShow(page);
  const designer = await openDesigner(page);

  // Every overlay object in the v3 fixture is on the plan.
  await expect(designer.locator('.sd-object[data-item="wall"]')).toHaveCount(2);
  await expect(designer.locator('.sd-object[data-item="hang"]')).toHaveCount(2);
  await expect(designer.locator('.sd-object[data-item="span"]')).toHaveCount(1);
  await expect(designer.locator('.sd-object[data-item="prop"]')).toHaveCount(1);
  await expect(designer.getByLabel('Stage right screen, facing -18°')).toHaveCount(1);

  // Drag the stage-right screen downstage and to the right.
  await dragBy(page, designer.locator('[data-item="wall"][data-id="side-led"] > polygon:not(.sd-hit)'), 60, 60);
  await expect(field(designer, 'Center X')).toBeVisible();
  const movedX = await numberIn(designer, 'Center X');
  const movedZ = await numberIn(designer, 'Center Z');
  expect(movedX).toBeGreaterThan(4.25);
  expect(movedZ).toBeGreaterThan(-1.95);

  // Aim it by dragging its arrow handle far to the left: it turns to face −X (about −90°).
  const aim = designer.locator('[data-item="wall"][data-node="1"] circle').last();
  await dragBy(page, aim, -260, 0);
  const yaw = await numberIn(designer, 'Yaw');
  expect(yaw).toBeLessThan(-60);
  expect(Math.abs(yaw % 5)).toBe(0); // the angle snaps to 5° with grid snap on
  await field(designer, 'Screen width').fill('2.5');
  await field(designer, 'Screen width').press('Enter');

  // Re-aim the 7-box hang from its arrow and add boxes.
  await designer.getByLabel('Plan objects').selectOption('h:1');
  expect(await numberIn(designer, 'Aim')).toBe(-21);
  await dragBy(page, designer.locator('[data-item="hang"][data-node="0"] circle').last(), 0, 200);
  const hangAim = await numberIn(designer, 'Aim');
  expect(Math.abs(hangAim)).toBeLessThan(20);
  await field(designer, 'Boxes').fill('9');
  await field(designer, 'Boxes').press('Enter');

  // Place a new secondary screen with the Screen tool.
  await designer.getByRole('button', { name: 'Screen', exact: true }).click();
  const plan = designer.getByRole('application', { name: 'Stage plan in metres' });
  const box = await plan.boundingBox();
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.45);
  await expect(designer.locator('.sd-object[data-item="wall"]')).toHaveCount(3);
  expect(await field(designer, 'Screen label').inputValue()).toBe('Stage left');

  // Native layout: lengthen the truss and turn the inflatable into scenery.
  await designer.getByLabel('Plan objects').selectOption('s:0');
  await field(designer, 'End X').fill('3');
  await field(designer, 'End X').press('Enter');
  await designer.getByLabel('Plan objects').selectOption('o:0');
  await designer.getByLabel('Prop type', { exact: true }).selectOption('scenic');

  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();

  // 3D picks up the hang and the new screen; the imported wall cues still play.
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.hangs())).find(h => h.cabinets === 9)?.yaw)
    .toBe(hangAim);
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.screens())).map(s => s.id).sort())
    .toEqual(['side-led', 'wall-2']);
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('slider', { name: 'Take position' }).fill('8500');
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.screens())).find(s => s.id === 'side-led'))
    .toMatchObject({ name: 'guest-surface.mp4' });

  // The saved show is v19 and carries every plan edit plus the original wall cues.
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  const download = await transfer;
  const path = info.outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const show = JSON.parse(await readFile(path, 'utf8'));
  expect(show.version).toBe(19);
  const side = show.stage.walls.find(w => w.id === 'side-led');
  expect(side).toMatchObject({ x: movedX, z: movedZ, yaw, width: 2.5, label: 'Stage right' });
  expect(show.stage.walls.map(w => w.id)).toEqual(['main-led', 'side-led', 'wall-2']);
  expect(show.stage.layout.hangs[1]).toMatchObject({ count: 9, yaw: hangAim, tilt: -8, splay: 5.5 });
  expect(show.stage.layout.trusses[0]).toMatchObject({ x: -2, z: -1, endX: 3, endZ: 2, height: 4 });
  expect(show.stage.layout.props[0]).toMatchObject({ x: 2, z: 2, type: 'scenic', height: 2 });
  expect(show.stage.screenEvents).toHaveLength(5);
});

test('replace layout, convert a layout truss to a rig truss, and undo stage edits', async ({ page }) => {
  await openShow(page);
  const designer = await openDesigner(page);
  await designer.getByLabel('Plan objects').selectOption('s:0');
  await designer.getByRole('button', { name: 'Convert to rig truss' }).click();
  await expect(designer.locator('.sd-object[data-item="span"]')).toHaveCount(0);
  await expect(designer.getByRole('status')).toContainText('is now a rig truss');
  await expect(field(designer, 'Elevation')).toHaveValue('4');

  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(designer.locator('.sd-object[data-item="span"]')).toHaveCount(1);

  await designer.getByLabel('Plan objects').selectOption('');
  await designer.getByLabel('Replace rig layout').check();
  await expect(designer.locator('.sd-platform.sd-replaced').first()).toBeVisible();
  await designer.getByLabel('Plan objects').selectOption('s:0');
  await expect(designer.getByRole('button', { name: 'Convert to rig truss' })).toBeDisabled();

  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  // With replace on, only the authored hangs build; the rig's stock geometry is hidden.
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.hangs())).length).toBe(2);
});

test('a new blank design asks before replacing the overlay and its wall cues, and declining keeps the draft', async ({ page }, info) => {
  await openShow(page);
  const designer = await openDesigner(page);
  await designer.getByRole('button', { name: 'New blank design' }).click();
  await designer.getByRole('button', { name: 'Screen', exact: true }).click();
  await designer.getByRole('button', { name: 'Place at default position' }).click();
  await expect(designer.locator('.sd-object[data-item="wall"]')).toHaveCount(1);

  let prompt = '';
  page.once('dialog', (dialog) => { prompt = dialog.message(); void dialog.dismiss(); });
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect.poll(() => prompt).toContain('5 wall cues');
  await expect(designer).toBeVisible();
  await expect(designer.locator('.sd-object[data-item="wall"]')).toHaveCount(1);

  page.once('dialog', (dialog) => void dialog.accept());
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  const path = info.outputPath('blank.stageforge.show.json');
  await (await transfer).saveAs(path);
  const show = JSON.parse(await readFile(path, 'utf8'));
  expect(show.stage.walls.map(w => w.id)).toEqual(['side-led']);
  expect(show.stage.screenEvents).toEqual([]);
});

test('undo clears an index selection, and Delete never removes the rig LED wall', async ({ page }) => {
  await page.goto('/?probe');
  const designer = await openDesigner(page);
  await designer.getByRole('button', { name: 'Speaker hang', exact: true }).click();
  const plan = designer.getByRole('application', { name: 'Stage plan in metres' });
  const box = await plan.boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.7);
  await expect(field(designer, 'Boxes')).toBeVisible();
  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(designer.getByLabel('Replace rig layout')).toBeVisible();
  await expect(field(designer, 'Boxes')).toHaveCount(0);

  const walls = designer.locator('.sd-object[data-item="wall"]');
  const wallCount = await walls.count();
  expect(wallCount).toBeGreaterThan(0);
  await designer.getByLabel('Plan objects').selectOption('w:main-led');
  await expect(designer.getByRole('button', { name: 'Reset to rig LED wall' })).toBeDisabled();
  await plan.focus();
  await page.keyboard.press('Delete');
  await expect(designer.getByRole('status')).toContainText('comes from the rig');
  await expect(designer.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled(); // Delete added no history entry
  await expect(walls).toHaveCount(wallCount);
  await designer.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('authored crowd drafts cancel, apply, save offline, and stay isolated through Pitch Viewer', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto('/?probe');
  // Keep the viewer round trip small on Signal Tower while exercising all three crowd models.
  const occupancy = '0.02';
  let designer = await openDesigner(page);
  await designer.getByLabel('Authored crowd').check();
  await expect(designer.getByTestId('crowd-editor')).toContainText('reproducible people');
  await expect(designer.getByTestId('crowd-plan-overlay')).toBeVisible();
  await designer.getByLabel('Crowd generator seed').fill('123');
  await designer.getByLabel('Crowd zone occupancy').fill(occupancy);
  await designer.getByRole('button', { name: 'Add centre aisle' }).click();
  await expect(designer.getByTestId('crowd-editor')).toContainText('1 exclusion');
  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(designer.getByTestId('crowd-editor')).toContainText('0 exclusions');
  await designer.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => window.stageforgeProbe.crowd().authored)).toBe(false);

  designer = await openDesigner(page);
  await designer.getByLabel('Authored crowd').check();
  await designer.getByLabel('Crowd model mix').selectOption('original-trio');
  await designer.getByLabel('Crowd generator seed').fill('123');
  await designer.getByLabel('Crowd zone occupancy').fill(occupancy);
  await designer.getByRole('button', { name: 'Add centre aisle' }).click();
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowd().authored)).toBe(true);
  const savedCrowd = await page.evaluate(() => window.stageforgeProbe.crowd());
  expect(savedCrowd.count).toBeGreaterThan(0);
  expect(savedCrowd.batches.map((batch) => batch.modelId)).toEqual([
    'stageforge-alien-v1', 'stageforge-human-v1', 'stageforge-robot-v1',
  ]);
  expect(savedCrowd.placementBindings).toHaveLength(savedCrowd.count);
  expect(savedCrowd.resourceAdmission).toMatchObject({ eyeViews: 2, admitted: true });

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  let files = page.getByRole('dialog', { name: 'Show files' });
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  const path = info.outputPath('authored-crowd.stageforge.show.json');
  await (await transfer).saveAs(path);
  const show = JSON.parse(await readFile(path, 'utf8'));
  expect(show.version).toBe(11);
  expect(show.crowd).toMatchObject({ generatorVersion: 2, seed: 123 });
  expect(show.crowd.exclusions).toHaveLength(1);
  await files.getByRole('button', { name: 'Close Show files' }).click();

  // Keep a distinct live desk revision; viewer loads the saved revision and Exit must restore this one.
  designer = await openDesigner(page);
  await designer.getByLabel('Crowd generator seed').fill('456');
  await designer.getByRole('button', { name: 'Apply design' }).click();
  const deskCrowd = await page.evaluate(() => window.stageforgeProbe.crowd());
  expect(deskCrowd.transforms).not.toEqual(savedCrowd.transforms);

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  files = page.getByRole('dialog', { name: 'Show files' });
  const viewerModuleRequested = Promise.withResolvers();
  const releaseViewerModule = Promise.withResolvers();
  await page.route(/\/PitchViewer(?:\.tsx|-[^/]+\.js)(?:\?|$)/, async route => {
    viewerModuleRequested.resolve(route.request());
    await releaseViewerModule.promise;
    await route.continue();
  });
  try {
    await files.getByLabel('Open show in viewer').setInputFiles(path);
    await viewerModuleRequested.promise;
    await expect(files).toBeVisible();
  } finally {
    releaseViewerModule.resolve();
  }
  // Releasing the route lets the download start. Check the viewer after the module arrives.
  const viewerResponse = await (await viewerModuleRequested.promise).response();
  expect(viewerResponse?.ok()).toBe(true);
  expect(await viewerResponse.finished()).toBeNull();
  await expect(page.getByText('VIEW ONLY', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const { authored, transforms } = window.stageforgeProbe.crowd();
    return { authored, transforms };
  })).toEqual({ authored: true, transforms: savedCrowd.transforms });
  await page.getByRole('button', { name: 'Exit viewer' }).click();
  await expect(page.getByText('VIEW ONLY', { exact: true })).toHaveCount(0);
  expect((await page.evaluate(() => window.stageforgeProbe.crowd())).transforms).toEqual(deskCrowd.transforms);
});


test('Show Files loads Pitch Viewer controls while reading the show', async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.text;
    const gate = Promise.withResolvers();
    window.releaseStageforgeShowRead = gate.resolve;
    File.prototype.text = async function () {
      if (this.name === 'await-viewer.stageforge.show.json') await gate.promise;
      return read.call(this);
    };
  });
  await page.goto('/?probe');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const viewerModule = page.waitForResponse(/\/PitchViewer(?:\.tsx|-[^/]+\.js)(?:\?|$)/);
  try {
    await files.getByLabel('Open show in viewer').setInputFiles({
      name: 'await-viewer.stageforge.show.json',
      mimeType: 'application/json',
      buffer: await readFile(showFile),
    });
    expect((await viewerModule).ok()).toBe(true);
    await expect(files.getByRole('status')).toHaveText('Preparing file…');
    await expect(page.getByText('VIEW ONLY', { exact: true })).toHaveCount(0);
  } finally {
    await page.evaluate(() => window.releaseStageforgeShowRead());
  }
  await expect(page.getByText('VIEW ONLY', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('individual film characters and the complete cast stay editable and reopen offline', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto('/?probe');
  const designer = await openDesigner(page);
  await designer.getByLabel('Authored crowd').check();
  const occupancy = designer.getByLabel('Crowd zone occupancy');
  await occupancy.fill('0');
  await occupancy.press('Tab');
  const picker = designer.getByLabel('Crowd character', { exact: true });
  await picker.selectOption('stageforge-steamboat-1928-minnie');
  await expect(designer.getByRole('link', { name: '1928 film reference' })).toBeVisible();
  await designer.getByRole('button', { name: 'Place character', exact: true }).click();
  await expect(designer.getByRole('status')).toContainText('Placed Minnie Mouse');
  await designer.getByRole('button', { name: 'Place full Steamboat Willie cast', exact: true }).click();
  await expect(designer.getByRole('status')).toContainText('Placed 14 cast members');
  await expect(designer.getByTestId('crowd-editor')).toContainText('15 reproducible people');
  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(designer.getByTestId('crowd-editor')).toContainText('1 reproducible people');
  await designer.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(designer.getByTestId('crowd-editor')).toContainText('15 reproducible people');
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  const readCrowd = () => page.evaluate(() => window.stageforgeProbe.crowd());
  await expect.poll(async () => (await readCrowd()).count).toBe(15);
  const original = await readCrowd();
  expect(original.batches).toHaveLength(1);
  expect(original.batches[0].packed).toBe(true);
  expect(original.resourceAdmission.packedVertexTextures).toBe(1);
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  const path = info.outputPath('film-cast.stageforge.show.json');
  await (await transfer).saveAs(path);
  const saved = JSON.parse(await readFile(path, 'utf8'));
  expect(saved.version).toBe(14);
  expect(saved.crowd.placements).toHaveLength(15);

  // The browser fetches its deferred viewer module from the app origin on first use.
  await files.getByLabel('Open show in viewer').setInputFiles(path);
  await expect(page.getByText('VIEW ONLY', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Exit viewer', exact: true }).click();
  await page.getByRole('button', { name: 'Show files', exact: true }).click();

  await page.context().setOffline(true);
  try {
    await files.getByLabel('Open show in viewer').setInputFiles(path);
    await expect(page.getByText('VIEW ONLY', { exact: true })).toBeVisible();
    await expect.poll(async () => (await readCrowd()).placementBindings).toEqual(original.placementBindings);
  } finally {
    await page.context().setOffline(false);
  }
});

test('native layout IDs survive reopening and every recreated object gets a fresh ID', async ({ page }) => {
  await openShow(page);
  const files = page.getByRole('dialog', { name: 'Show files' });
  const showFiles = page.getByRole('button', { name: 'Show files', exact: true });
  const apply = async designer => {
    await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
    await expect(designer).toBeHidden();
  };
  const save = async () => {
    await showFiles.click();
    const pending = page.waitForEvent('download');
    await files.getByRole('button', { name: 'Save show JSON' }).click();
    const show = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
    await files.getByRole('button', { name: 'Close Show files' }).click();
    return show;
  };
  const upload = show => files.getByLabel('Open show file').setInputFiles({
    name: 'layout-identity.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });

  const before = await save();
  expect(before.version).toBe(3);
  await apply(await openDesigner(page));
  const untouched = await save();
  expect(untouched.version).toBe(3);
  expect(untouched.stage.layout).toEqual(before.stage.layout);

  let designer = await openDesigner(page);
  const edit = async (option, label, value) => {
    await designer.getByLabel('Plan objects').selectOption(option);
    const input = field(designer, label);
    await input.fill(value);
    await input.press('Enter');
  };
  await edit('h:1', 'Tilt', '12');
  await apply(designer);
  const hangOnly = await save();
  expect(hangOnly.stage.layout.hangs[1].id).toMatch(/^[0-9A-F-]{36}$/);
  expect(hangOnly.stage.layout.hangs[0]).toEqual(before.stage.layout.hangs[0]);
  expect(hangOnly.stage.layout.trusses).toEqual(before.stage.layout.trusses);
  expect(hangOnly.stage.layout.props).toEqual(before.stage.layout.props);

  designer = await openDesigner(page);
  await edit('s:0', 'Truss height', '7');
  await edit('h:0', 'Tilt', '15');
  await edit('o:0', 'Prop height', '3');
  await apply(designer);
  const original = await save();
  expect(original.version).toBe(19);
  const { trusses, hangs, props } = original.stage.layout;
  const ids = [...trusses, ...hangs, ...props].map(item => item.id);
  expect(new Set(ids).size).toBe(4);
  expect(hangs[1].id).toBe(hangOnly.stage.layout.hangs[1].id);
  for (const id of ids) expect(id).toMatch(/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/);

  await showFiles.click();
  await upload(original);
  await expect(files).toBeHidden();
  designer = await openDesigner(page);
  const objects = designer.getByLabel('Plan objects');
  for (const [option, label] of [['s:0', 'Delete layout truss'], ['h:0', 'Remove hang'], ['o:0', 'Delete prop']]) {
    await objects.selectOption(option);
    await designer.getByRole('button', { name: label, exact: true }).click();
  }
  const plan = designer.getByRole('application', { name: 'Stage plan in metres' });
  for (const [tool, xs] of [['Layout truss', [0.26, 0.59]], ['Speaker hang', [0.30]], ['Layout prop', [0.58]]]) {
    await designer.getByRole('button', { name: tool, exact: true }).click();
    const box = await plan.boundingBox();
    for (const x of xs) await plan.click({ position: { x: box.width * x, y: box.height * 0.45 } });
  }
  await apply(designer);

  const next = await save();
  expect(next.stage.layout.trusses).toHaveLength(1);
  expect(next.stage.layout.hangs).toHaveLength(2);
  expect(next.stage.layout.props).toHaveLength(1);
  expect(next.stage.layout.hangs[0].id).toBe(hangs[1].id);
  for (const item of [next.stage.layout.trusses[0], next.stage.layout.hangs[1], next.stage.layout.props[0]]) {
    expect(ids).not.toContain(item.id);
  }

  const damaged = structuredClone(next);
  damaged.stage.layout.props[0].id = damaged.stage.layout.trusses[0].id;
  await showFiles.click();
  await upload(damaged);
  await expect(files.getByText(/duplicate object ID/)).toBeVisible();
  await files.getByRole('button', { name: 'Close Show files' }).click();
  expect((await save()).stage).toEqual(next.stage);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('Rig Builder preserves legacy MVR hang UUIDs on first edit and retires them on reset', async ({ page }) => {
  const legacy = JSON.parse(await readFile(showFile, 'utf8'));
  const ids = ['ABCD0000-0000-4000-8000-000000000001', 'ABCD0000-0000-4000-8000-000000000002'];
  legacy.version = 4;
  legacy.$schema = legacy.$schema.replace('show-v3', 'show-v4');
  legacy.interchange = { mvr: { uuids: { 'hang:0': ids[0], 'hang:1': ids[1] } } };
  const button = name => page.getByRole('button', { name, exact: true });
  const files = page.getByRole('dialog', { name: 'Show files' });
  const open = async () => {
    await button('Show files').click();
    await files.getByLabel('Open show file').setInputFiles({
      name: 'legacy-layout.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacy)),
    });
    await expect(files).toBeHidden();
    await button('Rig builder').click();
  };
  const save = async () => {
    await button('Close Rig Builder').click();
    await button('Show files').click();
    const pending = page.waitForEvent('download');
    await files.getByRole('button', { name: 'Save show JSON' }).click();
    const saved = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
    await files.getByRole('button', { name: 'Close Show files' }).click();
    return saved;
  };

  await page.goto('/?probe');
  await open();
  const tilt = page.getByLabel('Hang tilt (°)', { exact: true });
  await tilt.fill('12');
  await tilt.press('Enter');
  const edited = await save();
  expect(edited.stage.layout.hangs.map(hang => hang.id)).toEqual(ids);
  expect(edited.stage.layout.hangs[0].tilt).toBe(12);
  expect(edited.interchange?.mvr.uuids?.['hang:0']).toBeUndefined();
  expect(edited.interchange?.mvr.uuids?.['hang:1']).toBeUndefined();

  await open();
  page.once('dialog', dialog => dialog.accept());
  await button('Reset L/R').click();
  const reset = await save();
  expect(reset.stage.layout.hangs).toBeUndefined();
  expect(reset.interchange?.mvr.uuids?.['hang:0']).toBeUndefined();
  expect(reset.interchange?.mvr.uuids?.['hang:1']).toBeUndefined();
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});
