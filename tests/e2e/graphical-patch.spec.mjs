import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installApcMidiMock } from '../support/apc40-midi.mjs';
import { p2Rehearsal, schema } from '../support/p2-rehearsal.mjs';

test.describe.configure({ mode: 'parallel' });

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const undo = page => button(page, 'Undo document edit');
const redo = page => button(page, 'Redo document edit');
const ids = Array.from({ length: 3 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`);
const units = page => page.evaluate(() => window.stageforgeProbe.patchOccupancy().units.map(
  ({ groupId, ordinal, universe, start, unitId, effectiveStart }) => ({ groupId, ordinal, universe, start, unitId, effectiveStart })));
const preflight = page => page.evaluate(() => window.stageforgeProbe.preflightReport());
const output = page => page.evaluate(() => [window.stageforgeProbe.dmxArmed(), window.stageforgeProbe.dmxLive()]);
const wash = (id, dmxUniverse, dmxStartChannel, dmxChannels, count = 1) => ({
  id, modelName: id, type: 'wash', count, dmxUniverse, dmxStartChannel, dmxChannels,
});
const fixture = (editor, name) => editor.getByRole('button', { name: new RegExp('^Main truss · ' + name + '\\b') });
const slot = (editor, n) => editor.locator(`[data-slot="${n}"]`);

function rehearsal(fixtures, name) {
  const show = p2Rehearsal();
  show.version = 18;
  show.$schema = schema(18);
  show.rig.name = name;
  show.rig.trussPods[0].fixtures = fixtures;
  show.rig.floorFx = [];
  return show;
}

async function openShow(page, show, viewer = false) {
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel(viewer ? 'Open show in viewer' : 'Open show file').setInputFiles({
    name: 'patch-rehearsal.stageforge.show.json', buffer: Buffer.from(JSON.stringify(show)), mimeType: 'application/json',
  });
  await expect(files).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(show.rig.name);
}

async function openEditor(page) {
  await button(page, 'Rig builder').click();
  return reopenEditor(page);
}

async function reopenEditor(page) {
  await button(page, 'Open patch editor').click();
  const editor = page.getByRole('dialog', { name: 'Graphical patch editor' });
  await expect(editor).toBeVisible();
  return editor;
}

async function checkPreflight(page, eligible) {
  await page.getByTestId('topbar-preflight-badge').click();
  const panel = page.getByTestId('preflight-panel');
  await panel.getByTestId('preflight-run-check').click();
  if (eligible) {
    for (const box of await panel.locator('input[data-testid^="preflight-ack-"]').all()) {
      if (!await box.isChecked()) await box.check();
    }
    await expect(panel.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  } else {
    await expect(panel.getByText(/Logical U3 is unsupported/).first()).toBeVisible();
  }
  await expect.poll(async () => (await preflight(page)).canArm).toBe(eligible);
  await button(panel, 'Done').click();
  expect(await output(page)).toEqual([false, false]);
}

test('Rig Builder opens and closes before the patch editor is requested', async ({ page }) => {
  const patchModule = /\/GraphicalPatchEditor(?:\.tsx|-[^/]+\.js)(?:\?|$)/;
  const requests = [];
  await page.route(patchModule, route => {
    requests.push(route.request().url());
    return route.continue();
  });
  await page.goto('/?probe');
  await button(page, 'Rig builder').click();
  const builder = page.getByRole('complementary', { name: 'Rig Builder' });
  await button(builder, 'Close Rig Builder').click();
  await expect(builder).toBeHidden();
  expect(requests).toHaveLength(0);

  const editor = await openEditor(page);
  expect(requests).toHaveLength(1);
  await expect(editor.getByRole('group', { name: 'U1 slots' }).getByRole('button')).toHaveCount(512);
  await button(editor, 'Cancel').click();
  await expect(editor).toBeHidden();
  expect(await output(page)).toEqual([false, false]);
});

test('keyboard Cancel and cross-universe drag Apply preserve neighbors, and Undo and Redo update output eligibility', async ({ page }) => {
  const show = rehearsal([{ ...wash('Wash row', 1, 1, 3, 3), catalogId: 'etc-colorsource-par', dmxMode: 'RGB (3-Ch)',
    unitOverrides: ids.map((unitId, index) => ({ unitId, index })) }],
    'Patch movement rehearsal');
  await page.goto('/?probe');
  await openShow(page, show);
  await checkPreflight(page, true);
  const before = await units(page);
  let editor = await openEditor(page);
  await fixture(editor, 'Wash row #2').click();
  const input = editor.getByLabel('Start slot', { exact: true });
  await input.fill('');
  await expect(input).toHaveValue('');
  await expect(editor.locator('output')).toHaveText('Main truss · Wash row #2');
  await expect(button(editor, 'Stage placement')).toBeDisabled();
  await button(editor, 'U3').click();
  await expect(input).toHaveValue('4');
  await expect(editor.locator('output')).toContainText('U3.004–006');
  await button(editor, 'Stage placement').click();
  await expect(fixture(editor, 'Wash row #2')).toContainText('U3.004–006');
  await slot(editor, 4).press('ArrowRight');
  await expect(slot(editor, 5)).toBeFocused();
  await expect(slot(editor, 7)).toHaveAttribute('data-state', 'preview');
  await slot(editor, 5).press('Enter');
  await expect(fixture(editor, 'Wash row #2')).toContainText('U3.005–007');
  expect(await units(page)).toEqual(before);
  expect((await preflight(page)).canArm).toBe(true);
  await button(editor, 'Cancel').click();
  await expect(editor).toBeHidden();
  await expect(undo(page)).toBeDisabled();

  editor = await reopenEditor(page);
  const origin = slot(editor, 4);
  const destination = slot(editor, 76);
  await origin.scrollIntoViewIfNeeded();
  const start = await origin.boundingBox();
  const tab = await button(editor, 'U3').boundingBox();
  const end = await destination.boundingBox();
  await origin.evaluate(node => {
    node.addEventListener('pointerdown', event => { node.dataset.testPointer = event.pointerId; }, { once: true });
  });
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  // Deliver both moves in one task so React has no render between the tab and slot events.
  await origin.evaluate((node, positions) => {
    for (const { x, y, width, height } of positions) {
      node.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerId: Number(node.dataset.testPointer),
        clientX: x + width / 2, clientY: y + height / 2, buttons: 1,
      }));
    }
  }, [tab, end]);
  await expect(button(editor, 'U3')).toHaveAttribute('aria-pressed', 'true');
  await expect(destination).toHaveAttribute('data-state', 'preview');
  await page.mouse.up();
  await expect(fixture(editor, 'Wash row #2')).toContainText('U3.076–078');
  expect(await units(page)).toEqual(before);
  await button(editor, 'U1').click();
  await slot(editor, 4).click();
  await expect(button(editor, 'Apply patch')).toBeEnabled();
  await slot(editor, 20).click();
  await expect(slot(editor, 20)).toHaveAttribute('data-state', 'preview');
  await expect(fixture(editor, 'Wash row #2')).toContainText('U3.076–078');
  await button(editor, 'Apply patch').click();
  await expect(editor).toBeHidden();
  await button(page, 'Close Rig Builder').click();
  const after = [before[0], { ...before[1], universe: 3, start: 76, effectiveStart: 76 }, before[2]];
  await expect.poll(() => units(page)).toEqual(after);
  expect(await output(page)).toEqual([false, false]);
  await expect.poll(async () => (await preflight(page)).overallStatus).toBe('not_checked');
  await checkPreflight(page, false);

  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const downloading = page.waitForEvent('download');
  await button(files, 'Save show JSON').click();
  const saved = JSON.parse(await readFile(await (await downloading).path(), 'utf8'));
  expect(saved.version).toBe(18);
  await button(files, 'Close Show files').click();
  await openShow(page, saved, true);
  await expect(button(page, 'Exit viewer')).toBeVisible();
  await expect(button(page, 'Rig builder')).toHaveCount(0);
  await expect.poll(() => units(page)).toEqual(after);
  await button(page, 'Exit viewer').click();

  await undo(page).click();
  await expect.poll(() => units(page)).toEqual(before);
  expect(await output(page)).toEqual([false, false]);
  await expect.poll(async () => (await preflight(page)).overallStatus).toBe('not_checked');
  await expect(undo(page)).toBeDisabled();
  await checkPreflight(page, true);
  await redo(page).click();
  await expect.poll(() => units(page)).toEqual(after);
  expect(await output(page)).toEqual([false, false]);
  await expect.poll(async () => (await preflight(page)).overallStatus).toBe('not_checked');
  await expect(redo(page)).toBeDisabled();
  await checkPreflight(page, false);
});

test('imported conflicts remain inspectable, and mixed footprints first-fit past a full universe', async ({ page }) => {
  const show = rehearsal([
    wash('Full universe', 1, 1, 512), wash('Occupied span', 2, 2, 509),
    wash('Wide repair', 2, 511, 3), wash('Narrow repair', 2, 511, 1),
  ], 'Patch repair rehearsal');
  await page.goto('/?probe');
  await openShow(page, show);
  const before = await units(page);
  const editor = await openEditor(page);
  await expect(editor.locator('[data-slot]')).toHaveCount(512);
  await expect(fixture(editor, 'Wide repair #1')).toContainText('Overlap · Overflow');
  await expect(fixture(editor, 'Narrow repair #1')).toContainText('Overlap');
  await fixture(editor, 'Wide repair #1').click();
  await expect(slot(editor, 511)).toHaveAttribute('data-state', 'conflict');
  const start = editor.getByLabel('Start slot', { exact: true });
  await start.fill('510');
  await expect(editor.locator('footer').getByRole('status')).toContainText('U2.510 is occupied');
  await expect(button(editor, 'Apply patch')).toBeDisabled();
  await start.fill('512');
  await expect(editor.locator('footer').getByRole('status')).toContainText('consecutive slots within 001–512');
  await expect(button(editor, 'Apply patch')).toBeDisabled();

  await editor.getByLabel('Allocate Main truss · Wide repair #1', { exact: true }).check();
  await editor.getByLabel('Allocate Main truss · Narrow repair #1', { exact: true }).check();
  await button(editor, 'First-fit selected fixtures').click();
  await expect(editor.locator('footer').getByRole('status')).toContainText('No 3 consecutive free slots in U1, U2');
  await expect(button(editor, 'Apply patch')).toBeDisabled();
  expect(await units(page)).toEqual(before);

  await editor.getByRole('checkbox', { name: 'U3', exact: true }).check();
  await button(editor, 'First-fit selected fixtures').click();
  await expect(fixture(editor, 'Wide repair #1')).toContainText('U3.001–003');
  await expect(fixture(editor, 'Narrow repair #1')).toContainText('U2.001');
  await expect(editor.getByText('No patch issues in the staged layout.')).toBeVisible();
  await button(editor, 'U2').click();
  await start.fill('511');
  await expect(slot(editor, 511)).toHaveAttribute('data-state', 'invalid');
  await expect(button(editor, 'Stage placement')).toBeDisabled();
  await start.press('Enter');
  await expect(editor.locator('footer').getByRole('status')).toContainText('consecutive slots within 001–512');
  await expect(slot(editor, 511)).toHaveAttribute('data-state', 'free');
  await expect(button(editor, 'Apply patch')).toBeEnabled();
  await expect(fixture(editor, 'Wide repair #1')).toContainText('U3.001–003');

  await slot(editor, 1).scrollIntoViewIfNeeded();
  const origin = await slot(editor, 1).boundingBox();
  const occupied = await slot(editor, 10).boundingBox();
  await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
  await page.mouse.down();
  await page.mouse.move(occupied.x + occupied.width / 2, occupied.y + occupied.height / 2);
  await expect(slot(editor, 10)).toHaveAttribute('data-state', 'invalid');
  await page.mouse.up();
  await expect(slot(editor, 10)).toHaveAttribute('data-state', 'occupied');
  await expect(editor.locator('footer').getByRole('status')).toContainText('U2.010 is occupied');
  await expect(button(editor, 'Apply patch')).toBeEnabled();
  expect(await units(page)).toEqual(before);
  await button(editor, 'Apply patch').click();
  await expect.poll(async () => (await units(page)).map(({ universe, effectiveStart }) => [universe, effectiveStart]))
    .toEqual([[1, 1], [2, 2], [3, 1], [2, 1]]);
  expect(await output(page)).toEqual([false, false]);
});

test('the patch editor blocks APC40 MIDI and gamepad commands while its draft is open', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.addInitScript(() => {
    window.patchGamepadButtons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{
      id: 'Test controller', mapping: 'standard', index: 0, connected: true,
      axes: [0, 0, 0, 0], buttons: window.patchGamepadButtons,
    }] });
  });
  await page.goto('/?probe');
  await button(page, 'Show files').click();
  await button(page.getByRole('dialog', { name: 'Show files' }), 'Open Deep House rehearsal').click();
  const desk = page.getByRole('complementary', { name: 'APC40 mkII Deep House performance' });
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  const editor = await openEditor(page);
  await editor.getByRole('group', { name: 'Fixtures', exact: true }).getByRole('button').first().click();
  await button(editor, 'U16').click();
  await button(editor, 'Stage placement').click();
  await expect(button(editor, 'Apply patch')).toBeEnabled();
  const blackout = () => page.evaluate(() => window.stageforgeProbe.showStateSummary().operatorBlackout);
  const tapMidi = () => page.evaluate(() => {
    window.apcTest.emit([0x90, 0x51, 127]);
    window.apcTest.emit([0x80, 0x51, 0]);
  });
  const tapCinema = () => page.evaluate(async () => {
    const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await frames();
    window.patchGamepadButtons[9].pressed = true;
    await frames();
    window.patchGamepadButtons[9].pressed = false;
  });
  await tapMidi();
  await tapCinema();
  expect(await blackout()).toBe(false);
  await expect(editor).toBeVisible();
  await expect(button(editor, 'Apply patch')).toBeEnabled();
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'false');

  await button(editor, 'Cancel').click();
  await expect(editor).toBeHidden();
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  await tapMidi();
  await expect.poll(blackout).toBe(true);
  await tapCinema();
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
  expect(await output(page)).toEqual([false, false]);
});
