import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';

const template = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
const LEGACY_UUID = 'ABCD0000-0000-4000-8000-000000000001';
const HUNG = 'fixture:["pod","unit-truss","hung-pair",1]';
const FLOOR = 'fixture:["floor","floor-pair",0]';

function rehearsal(version) {
  const show = structuredClone(template);
  show.version = version;
  show.$schema = show.$schema.replace('v3', 'v' + version);
  delete show.stage;
  delete show.timeline;
  delete show.media;
  show.rig.platforms = [{ id: 'deck', name: 'Deck', width: 8, depth: 8, x: 0, z: 0, height: 1.25 }];
  show.rig.trussPods = [{
    id: 'unit-truss', name: 'Unit truss', shape: 'box', rotationY: 0.3, x: 0.8, z: 0.25,
    width: 6, baseY: 6, motorized: false, motorMinY: 6, motorMaxY: 6,
    fixtures: [{ id: 'hung-pair', modelName: 'Hung pair', count: 2, type: 'beam', dmxUniverse: 1, dmxStartChannel: 1,
      unitOverrides: [{ index: 1, fixtureId: 'Console-28' }] }],
  }];
  show.rig.floorFx = [{ id: 'floor-pair', modelName: 'Floor pair', count: 2, type: 'floor_beam',
    dmxUniverse: 2, dmxStartChannel: 101, x: 1, z: 1, spread: 2 }];
  show.rig.ledWall.enabled = false;
  show.rig.audioRig.crowdDensity = 0;
  show.rig.audioRig.lineArrays = false;
  show.rig.props = [];
  show.interchange = { mvr: { uuids: { [HUNG]: LEGACY_UUID } } };
  Object.assign(show.look, { autoDirector: false, audioReactive: false, masterDimmer: 0.5, beamIntensity: 0.6,
    movementMode: 'manual', manualPan: 0, manualTilt: 0.2, focusMarkId: null, blackout: false });
  delete show.look.movingGroups;
  show.look.laser.enabled = false;
  show.cues = [
    { id: 'cue-audience', name: 'Aim at audience', accent: '#ffffff', tag: 'SHOW',
      state: { focusMarkId: 'audience', manualPan: 0, manualTilt: 0 } },
    { id: 'cue-defaults', name: 'Return to unit defaults', accent: '#ffffff', tag: 'SHOW',
      state: { focusMarkId: null, movementMode: 'manual', manualPan: 0, manualTilt: 0.2 } },
  ];
  show.activeCueId = null;
  return show;
}

async function openFiles(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  return page.getByRole('dialog', { name: 'Show files' });
}

const upload = (files, show) => files.getByLabel('Open show file').setInputFiles({
  name: 'fixture-units.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
});

async function load(page, show) {
  const files = await openFiles(page);
  await upload(files, show);
  await expect(files).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.beamAxes().length)).toBe(4);
}

async function selectUnit(editor, key, expand = true) {
  if (expand) await editor.getByText('Edit fixture units', { exact: true }).click();
  await editor.getByLabel('Fixture unit', { exact: true }).selectOption(key);
}

const saveUnit = editor => editor.getByRole('button', { name: 'Save fixture unit', exact: true }).click();

test('edit a hung unit in Rig Builder and a floor unit in Stage Designer, then reopen v18 @safety', async ({ page }) => {
  await page.goto('/?probe');
  await load(page, rehearsal(17));

  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  const hung = page.locator('details:has(> summary:text-is("Edit fixture units"))').filter({ has: page.locator(`option[value='${HUNG}']`) });
  await selectUnit(hung, HUNG);
  await expect(hung.getByText(LEGACY_UUID, { exact: true })).toBeVisible();
  await expect(hung.getByText('Console-28', { exact: true })).toBeVisible();
  await hung.getByLabel('Fixture label', { exact: true }).fill('Beam accent');
  await hung.getByLabel('Fixture X (m)', { exact: true }).fill('-1.24');
  await hung.getByLabel('Fixture yaw (°)', { exact: true }).fill('24');
  await hung.getByLabel('Fixture universe', { exact: true }).selectOption('2');
  await hung.getByLabel('Fixture DMX start', { exact: true }).fill('101');
  await saveUnit(hung);
  await expect(hung.getByRole('alert')).toContainText('overlaps');
  await hung.getByLabel('Fixture DMX start', { exact: true }).fill('201');
  await hung.getByLabel('Default focus mark', { exact: true }).selectOption('platform:deck');
  await saveUnit(hung);
  await expect(hung.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('U1.001, U2.201', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Group default DMX universe for Hung pair on Unit truss', { exact: true })).toHaveValue('1');
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();

  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await selectUnit(designer, FLOOR);
  await designer.getByLabel('Fixture label', { exact: true }).fill('Floor accent');
  await designer.getByLabel('Fixture Z (m)', { exact: true }).fill('-1.25');
  await designer.getByLabel('Fixture yaw (°)', { exact: true }).fill('-32');
  await designer.getByLabel('Fixture DMX start', { exact: true }).fill('273');
  await designer.getByLabel('Default focus mark', { exact: true }).selectOption('audience');
  await saveUnit(designer);
  const symbol = designer.getByTestId('plan-fixture-symbols').locator('.sf-plan-fixture')
    .filter({ has: page.locator('title').filter({ hasText: /^Floor accent$/ }) });
  await expect(symbol).toHaveCount(1);
  const transform = await symbol.getAttribute('transform');
  expect(transform).toContain('translate(0 -1.25)');
  expect(Number(transform.match(/rotate\(([^)]+)\)/)[1])).toBeCloseTo(32, 4);
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();

  const files = await openFiles(page);
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  const saved = JSON.parse(await readFile(await (await transfer).path(), 'utf8'));
  expect(saved.version).toBe(18);
  expect(saved.rig.trussPods[0].fixtures[0].unitOverrides).toMatchObject([
    { index: 1, fixtureId: 'Console-28', unitId: LEGACY_UUID, label: 'Beam accent', dmxUniverse: 2, dmxStartChannel: 201, focusMarkId: 'platform:deck' },
  ]);
  expect(saved.rig.floorFx[0].unitOverrides).toMatchObject([
    { index: 0, unitId: expect.stringMatching(/^[0-9a-f-]{36}$/i), label: 'Floor accent', dmxStartChannel: 273, focusMarkId: 'audience' },
  ]);
  await page.reload();
  await load(page, saved);
  const readPatch = () => page.evaluate(() => window.stageforgeProbe.patchOccupancy('resolved').units
    .map(({ universe, start, label, placed }) => [universe, start, label ?? '', placed]));
  await expect.poll(readPatch).toEqual([
    [1, 1, '', true], [2, 201, 'Beam accent', true], [2, 273, 'Floor accent', true], [2, 117, '', true],
  ]);

  await page.getByRole('button', { name: 'DMX monitor', exact: true }).click();
  const monitor = page.getByRole('complementary', { name: 'DMX monitor', exact: true });
  await monitor.getByTestId('dmx-advanced-summary').click();
  const coverage = monitor.getByTestId('dmx-physical-coverage');
  await expect(coverage).toContainText('2 fixture groups not driven');
  await expect(coverage.getByRole('listitem').filter({ hasText: 'Hung pair' })).toHaveText([
    /Hung pair.*U1\.001–016/, /Hung pair.*U2\.201–216/,
  ]);
  await monitor.getByTestId('dmx-advanced-summary').click();
  await monitor.getByRole('button', { name: 'UNIVERSE 2', exact: true }).click();
  await monitor.getByRole('button', { name: 'PATCH', exact: true }).click();
  await monitor.locator('summary').filter({ hasText: 'Hung pair' }).click();
  await expect(monitor.getByTestId('dmx-patch-unit').filter({ hasText: 'Beam accent' })).toHaveText('Beam accent · #2 · U2.201–216 · Patch valid');
  await monitor.getByRole('button', { name: 'Close DMX monitor' }).click();

  const malformed = structuredClone(saved);
  malformed.rig.floorFx[0].unitOverrides[0].unitId = LEGACY_UUID.toLowerCase();
  const opener = await openFiles(page);
  await upload(opener, malformed);
  await expect(opener.getByText(/duplicate fixture unit uuid/i)).toBeVisible();
  expect(await readPatch()).toEqual([
    [1, 1, '', true], [2, 201, 'Beam accent', true], [2, 273, 'Floor accent', true], [2, 117, '', true],
  ]);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('beam axes follow explicit cue aim, unit defaults and desk fallback after a mark is cleared @safety', async ({ page }) => {
  const show = rehearsal(18);
  show.rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, focusMarkId: 'platform:deck' },
    { index: 1, fixtureId: 'Console-28', focusMarkId: 'platform:removed' }];
  show.rig.floorFx[0].unitOverrides = [{ index: 0, focusMarkId: 'audience' }];
  const foreignFocus = 'ABCD0000-0000-4000-8000-000000000003';
  show.interchange.mvr.passthrough = {
    sceneNodes: [`<FocusPoint uuid="${foreignFocus}"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,2000}</Matrix></FocusPoint>`],
    objectExtras: { 'fixture:["pod","unit-truss","hung-pair",0]': [`<Focus>${foreignFocus}</Focus>`] },
  };
  await page.goto('/?probe');
  await load(page, show);
  const aims = () => page.evaluate(() => window.stageforgeProbe.beamAxes());
  const toward = (head, point) => {
    const delta = point.map((value, i) => value - head.origin[i]);
    return delta.reduce((sum, value, i) => sum + value * head.dir[i], 0) / Math.hypot(...delta);
  };
  const deck = [0, 1.25, 0];
  const audience = [0, 1.6, 10];
  await expect.poll(async () => toward((await aims())[0], deck)).toBeGreaterThan(0.995);
  await expect.poll(async () => toward((await aims())[2], audience)).toBeGreaterThan(0.995);
  // A missing mark leaves the hung head on its manual desk aim; wait for slew to settle before sampling reference.
  let prevDeskDir = null;
  await expect.poll(async () => {
    const dir = (await aims())[1].dir;
    const settled = prevDeskDir !== null && Math.hypot(...dir.map((value, i) => value - prevDeskDir[i])) < 0.002;
    prevDeskDir = dir;
    return dir[1] < -0.96 && settled;
  }).toBe(true);
  const deskDirection = (await aims())[1].dir;

  await page.getByRole('button', { name: /^Cue 1, Aim at audience,/ }).click();
  await expect.poll(async () => Math.min(...(await aims()).map(head => toward(head, audience)))).toBeGreaterThan(0.995);
  await page.getByRole('button', { name: /^Cue 2, Return to unit defaults,/ }).click();
  await expect.poll(async () => toward((await aims())[0], deck)).toBeGreaterThan(0.995);

  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await selectUnit(designer, 'fixture:["pod","unit-truss","hung-pair",0]');
  await designer.getByLabel('Default focus mark', { exact: true }).selectOption('');
  await saveUnit(designer);
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  await expect.poll(async () => Math.hypot(...(await aims())[0].dir.map((value, i) => value - deskDirection[i])))
    .toBeLessThan(0.03);
  const files = await openFiles(page);
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const archive = unzipSync(await readFile(await (await transfer).path()));
  const xml = strFromU8(archive['GeneralSceneDescription.xml']);
  expect(xml).toContain(`<FocusPoint uuid="${foreignFocus}"`);
  expect(xml).not.toContain(`<Focus>${foreignFocus}</Focus>`);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('reset unit pose and patch from Rig Builder and clear legacy unsupported focus @safety', async ({ page }) => {
  const show = rehearsal(18);
  show.rig.trussPods[0].fixtures[0].unitOverrides[0] = {
    index: 1, fixtureId: 'Console-28', label: 'Kept label', unitId: LEGACY_UUID,
    pose: { x: 1.5, y: 0, z: 0.25, yaw: 0.8 }, dmxUniverse: 2, dmxStartChannel: 201,
  };
  show.rig.floorFx[0].count = 1;
  show.rig.floorFx[0].unitOverrides = [{ index: 0, dmxStartChannel: 273 }];
  show.rig.floorFx.push({
    id: 'hazer', type: 'hazer', modelName: 'Test hazer', count: 1, dmxUniverse: 2, dmxStartChannel: 401,
    x: 2, z: 1, spread: 0, unitOverrides: [{ index: 0, focusMarkId: 'audience' }],
  });
  await page.goto('/?probe');
  const files = await openFiles(page);
  await upload(files, show);
  await expect(files).toBeHidden();
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();

  const editors = page.locator('details:has(> summary:text-is("Edit fixture units"))');
  const editorFor = key => editors.filter({ has: page.locator(`option[value='${key}']`) });
  await expect(page.getByText('U2.273', { exact: true })).toBeVisible();

  const hung = editorFor(HUNG);
  await selectUnit(hung, HUNG);
  await hung.getByLabel('Use generated position and yaw').check();
  await hung.getByLabel('Use group patch').check();
  await saveUnit(hung);
  await expect(hung.getByLabel('Use generated position and yaw')).toHaveCount(0);
  await expect(hung.getByLabel('Use group patch')).toHaveCount(0);
  await expect(hung.getByLabel('Fixture DMX start', { exact: true })).toHaveValue('17');
  await expect(hung.getByLabel('Fixture label', { exact: true })).toHaveValue('Kept label');
  await expect(hung.getByText(LEGACY_UUID, { exact: true })).toBeVisible();

  const floor = editorFor(FLOOR);
  await selectUnit(floor, FLOOR);
  await floor.getByLabel('Use group patch').check();
  await saveUnit(floor);
  await expect(page.getByText('U2.101', { exact: true })).toBeVisible();
  await expect(page.getByLabel('DMX universe for Floor pair on Stage floor')).toHaveValue('2');

  const hazerKey = 'fixture:["floor","hazer",0]';
  const hazer = editorFor(hazerKey);
  await selectUnit(hazer, hazerKey);
  const focus = hazer.getByLabel('Default focus mark');
  await expect(focus.locator('option:checked')).toHaveText('Unsupported mark (audience)');
  await focus.selectOption('');
  await saveUnit(hazer);
  await expect(focus).toHaveCount(0);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('a unit patch edit stops an in-memory output session before changing the rig @safety', async ({ page }) => {
  await page.addInitScript(() => {
    if (window.stageforgeDesktop) throw new Error('The output test requires a browser without a desktop bridge.');
    // All bridge calls stay in this page. The stub has no network or serial transport.
    const stops = window.outputTestStops = [];
    Object.defineProperty(window, 'stageforgeDesktop', {
      value: Object.freeze({
        onRigCommand: () => () => {},
        setDmxEligibility: async () => true,
        outputClaim: async () => ({ ok: true }),
        sendDmxFrame: () => {},
        dmxControl: async ({ type, authority }) => {
          if (type === 'listInterfaces') return [];
          if (type === 'disable') {
            stops.push(window.stageforgeProbe.patchOccupancy().units
              .find(unit => unit.groupId === 'hung-pair' && unit.ordinal === 1).start);
          }
          return { enabled: type === 'enable', state: type === 'enable' ? 'running' : 'idle', authority,
            protocol: type === 'enable' ? 'sacn' : null, nodes: [], universes: type === 'enable' ? [1, 2] : null,
            rateHz: 40, measuredHz: 40, packetsSent: 0, degraded: false, lastError: null };
        },
      }),
    });
  });
  const show = rehearsal(17);
  show.cues = [];
  await page.goto('/?probe');
  expect(await page.evaluate(() => Array.isArray(window.outputTestStops))).toBe(true);
  await load(page, show);
  const button = name => page.getByRole('button', { name, exact: true });
  await button('DMX monitor').click();
  await page.getByTestId('dmx-preflight-badge').click();
  const preflight = page.getByTestId('preflight-panel');
  await preflight.getByTestId('preflight-run-check').click();
  for (const acknowledgement of await preflight.locator('input[data-testid^="preflight-ack-"]').all()) {
    await acknowledgement.check();
  }
  await expect(preflight.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await button('Close pre-flight check').click();
  await page.getByTestId('dmx-advanced-summary').click();
  await page.getByTestId('dmx-output-arm').click();
  await page.getByTestId('dmx-output-go-live').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(true);
  await button('Close DMX monitor').click();
  await button('Rig builder').click();

  const hung = page.locator('details:has(> summary:text-is("Edit fixture units"))').filter({ has: page.locator(`option[value='${HUNG}']`) });
  await selectUnit(hung, HUNG);
  await hung.getByLabel('Fixture DMX start', { exact: true }).fill('201');
  await saveUnit(hung);

  expect(await page.evaluate(() => window.outputTestStops)).toEqual([17]);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  expect(await page.evaluate(() => window.stageforgeProbe.patchOccupancy().units
    .find(unit => unit.groupId === 'hung-pair' && unit.ordinal === 1).start)).toBe(201);
  const stopped = page.getByTestId('live-dmx-stopped-badge');
  await expect(stopped).toContainText('Rig or patch changed');
  await stopped.getByTestId('live-dmx-stopped-dismiss').click();
  await button('Close Rig Builder').click();
  await button('DMX monitor').click();
  await expect(page.getByTestId('dmx-output-arm')).toBeDisabled();
});
