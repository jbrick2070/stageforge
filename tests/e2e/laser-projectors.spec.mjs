import { test, expect } from '../support/browser-source-test.mjs';
import { readFile } from 'node:fs/promises';

const source = JSON.parse(await readFile(new URL('../../public/examples/amber-walk-on.stageforge.show.json', import.meta.url)));
const floor = { id: 'floor-lasers', type: 'floor_laser', modelName: 'Test RGB projector',
  count: 2, x: 0, z: 2, spread: 4, dmxUniverse: 2, dmxStartChannel: 1 };
const first = JSON.stringify([null, floor.id, 1]);
const second = JSON.stringify([null, floor.id, 2]);

test('preset rig swaps publish the new desk look as they retire projector settings @safety', async ({ page }) => {
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe('Signal Tower Broadcast Rig');
  await page.evaluate(() => {
    window.stageforgeProbe.patchShowState({
      laser: { projectors: { '[null,"fx-flaser",1]': { beamCount: 13 } } },
    });
  });
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  const switchPreset = name => page.getByRole('button', { name }).evaluate(button => {
    button.click();
    return {
      tourText: window.stageforgeProbe.showStateSummary().tourText,
      projectors: window.stageforgeProbe.laserProjectorSettings(),
    };
  });
  // Read in the click's task, before React commits, as a desk input can do.
  expect(await switchPreset(/Arena World Tour Rig/)).toEqual({
    tourText: 'STAGEFORGE // WORLD TOUR', projectors: undefined,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Arena World Tour Rig');
  expect(await switchPreset(/Signal Tower Broadcast Rig/)).toEqual({
    tourText: 'SIGNAL TOWER // LIVE FEED', projectors: undefined,
  });
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('per-projector beams, pattern resolution and two independent colors survive a saved cue @safety', async ({ page }) => {
  const show = structuredClone(source);
  show.rig.floorFx = [floor];
  await page.goto('/');
  const button = name => page.getByRole('button', { name, exact: true });
  const files = page.getByRole('dialog', { name: 'Show files' });
  const open = async data => {
    await button('Show files').click();
    if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
      page.once('dialog', (d) => void d.accept());
    }
    await files.getByLabel('Open show file').setInputFiles({ name: 'lasers.stageforge.show.json',
      mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await expect(files).toBeHidden();
  };
  await open(show);
  await button('Lasers').click();
  const target = page.getByLabel('Laser projector', { exact: true });
  const count = page.getByLabel('Beams per projector', { exact: true });
  const resolution = page.getByLabel('Laser pattern resolution');
  const mode = page.getByLabel('Laser color mode');
  await count.fill('9');
  await target.selectOption(first);
  await count.fill('1');
  await resolution.selectOption('8');
  await mode.selectOption('custom_dual');
  await page.getByLabel('Laser color A').fill('#44cc88');
  await page.getByLabel('Laser color B').fill('#cc4499');
  await target.selectOption(second);
  await expect(count).toHaveValue('9');
  await expect(resolution).toHaveValue('48');
  await button('Show cues').click();
  await button('Store cue').click();
  await page.locator('.cue-list-row').last().click();
  await button('Show files').click();
  const saving = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  const saved = JSON.parse(await readFile(await (await saving).path(), 'utf8'));
  await files.getByRole('button', { name: 'Close Show files' }).click();
  expect(saved.version).toBe(2);
  expect(saved.cues.at(-1).state.laser.projectors).toEqual({ [first]: {
    beamCount: 1, patternSegments: 8, colorMode: 'custom_dual', colorA: '#44cc88', colorB: '#cc4499',
  } });
  await open(saved);
  await button('Show cues').click();
  await page.locator('.cue-list-row').last().click();
  await button('Lasers').click();
  await target.selectOption(first);
  await expect(count).toHaveValue('1');
  await expect(page.getByLabel('Laser color B')).toHaveValue('#cc4499');
  await button('Use all-projector defaults').click();
  await expect(count).toHaveValue('9');
  await expect(resolution).toHaveValue('48');
});

test('projector settings drive individual WebGL surfaces, color uniforms and simulated DMX counts @safety', async ({ page }) => {
  await page.route('**/laser-check', route => route.fulfill({ contentType: 'text/html',
    body: '<div id="stage" style="width:240px;height:150px"></div>' }));
  await page.goto('/laser-check');
  const result = await page.evaluate(async ({ floor, first, second }) => {
    const { StageEngine } = await import('/src/engine/StageEngine.ts');
    const { RIG_TEMPLATES } = await import('/src/data/presets.ts');
    const { INITIAL_SHOW_STATE } = await import('/src/data/showSeed.ts');
    const rig = structuredClone(RIG_TEMPLATES.club_stage);
    rig.floorFx = [floor]; rig.trussPods = []; rig.audioRig.crowdDensity = 0;
    const state = structuredClone(INITIAL_SHOW_STATE);
    state.autoDirector = false; state.blackout = false; state.masterDimmer = 1;
    Object.assign(state.laser, { enabled: true, intensity: 1, pattern: 'dual_cones', beamCount: 9,
      patternSegments: 96, colorMode: 'custom_dual', colorA: '#ee2288', colorB: '#6699cc',
      projectors: { [first]: { beamCount: 1, patternSegments: 8, colorMode: 'custom', colorA: '#11ee33' } } });
    const audio = { playing: false, source: 'none', trackName: '', energy: 0, bass: 0, mid: 0,
      high: 0, beat: false, beatPulse: 0, drop: false, spectrum: new Float32Array(32) };
    const engine = new StageEngine(document.querySelector('#stage'), rig, state, () => audio);
    engine.previewRig();
    function sample() {
      engine.updateScene(1/60, audio);
      return engine.laserUnits.map(l => ({ key: l.key, sheet: l.sheetMesh.geometry.parameters.widthSegments,
        cone: l.coneMesh.geometry.parameters.radialSegments, outerCount: l.coneMat.uniforms.uBeamCount.value,
        innerCount: l.innerConeMesh.visible ? l.innerConeMat.uniforms.uBeamCount.value : 0,
        a: l.sheetMat.uniforms.uColorA.value.getHexString(), b: l.sheetMat.uniforms.uColorB.value.getHexString(),
        intensity: l.sheetMat.uniforms.uIntensity.value, dmx: engine.dmxUniverse2[l.dmxStart + 5] }));
    }
    const dual = sample();
    engine.setShowState({ ...state, laser: { ...state.laser, pattern: 'wave',
      projectors: { ...state.laser.projectors, [second]: { patternSegments: 16 } } } });
    const wave = sample();
    engine.setShowState({ ...state, masterDimmer: 0.25 });
    const quarter = sample();
    engine.setShowState({ ...state, blackout: true });
    engine.setBumpState({ ...engine.currentBump, laser: true });
    const blackout = sample();
    const visible = engine.laserUnits.some(l => l.sheetMesh.visible || l.coneMesh.visible || l.innerConeMesh.visible);
    engine.dispose();
    return { dual, wave, quarter, blackout, visible };
  }, { floor, first, second });
  expect(result.dual).toMatchObject([
    { key: first, sheet: 8, cone: 8, outerCount: 1, innerCount: 0, a: '11ee33', b: '11ee33', dmx: 8 },
    { key: second, sheet: 96, cone: 96, outerCount: 5, innerCount: 4, a: 'ee2288', b: '6699cc', dmx: 72 },
  ]);
  expect(result.wave[1]).toMatchObject({ sheet: 16, cone: 16, a: 'ee2288', b: '6699cc',
    intensity: result.dual[1].intensity, dmx: 72 });
  expect(result.quarter.map(l => l.intensity)).toEqual([0.25, 0.25]);
  expect(result.blackout.map(l => l.intensity)).toEqual([0, 0]);
  expect(result.visible).toBe(false);
});

test('deleting and regrowing a projector retires legacy and UUID settings in the desk, cues and take @safety', async ({ page }) => {
  const retiredId = 'ABCD0000-0000-4000-8000-000000000001';
  const durable = 'unit:' + retiredId;
  const show = structuredClone(source);
  show.version = 18;
  show.$schema = show.$schema.replace(/v\d+\.schema/, 'v18.schema');
  show.rig.trussPods = [];
  show.rig.floorFx = [{ ...floor, unitOverrides: [{ index: 1, unitId: retiredId, label: 'Retiring projector' }] }];
  show.rig.audioRig.crowdDensity = 0;
  show.look.motors.podTargets = {};
  show.look.laser = { ...show.look.laser, enabled: false, beamCount: 10,
    projectors: { [first]: { beamCount: 4 }, [second]: { beamCount: 7 } } };
  show.cues = [{ id: 'projectors', name: 'Projector cue', tag: 'USER', accent: '#ffffff', state: { laser: show.look.laser } }];
  show.activeCueId = null;
  show.timeline = { durationMs: 1000, events: [{
    atMs: 0, look: show.look, cueId: null, camera: 'foh', volume: 0.5,
    bump: { strobe: false, blinder: false, co2: false, smoke: false, laser: false, motorDrop: false },
    music: { kind: 'none', name: '', playing: false }, screen: { target: 'main-led', kind: 'none', name: '', playing: false },
  }] };

  await page.goto('/?probe');
  const button = name => page.getByRole('button', { name, exact: true });
  const files = page.getByRole('dialog', { name: 'Show files' });
  const upload = async data => {
    if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
      page.once('dialog', (d) => void d.accept());
    }
    await files.getByLabel('Open show file').setInputFiles({
      name: 'laser-identity.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
    });
  };
  const save = async () => {
    await button('Show files').click();
    const pending = page.waitForEvent('download');
    await files.getByRole('button', { name: 'Save show JSON' }).click();
    const saved = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
    await files.getByRole('button', { name: 'Close Show files' }).click();
    return saved;
  };
  await button('Show files').click();
  await upload(show);
  await expect(files).toBeHidden();
  await button('Lasers').click();
  const picker = page.getByLabel('Laser projector', { exact: true });
  const beams = page.getByLabel('Beams per projector', { exact: true });
  await picker.selectOption(durable);
  await expect(beams).toHaveValue('7');
  await beams.fill('12');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.laserProjectorSettings()))
    .toEqual({ [first]: { beamCount: 4 }, [durable]: { beamCount: 12 } });

  const before = await save();
  expect(before.version).toBe(19);
  expect(before.look.laser.projectors).toEqual({ [first]: { beamCount: 4 }, [durable]: { beamCount: 12 } });
  for (const state of [before.cues[0].state, before.timeline.events[0].look]) {
    expect(state.laser.projectors).toEqual({ [first]: { beamCount: 4 }, [durable]: { beamCount: 7 } });
  }
  await button('Show files').click();
  await upload(before);
  await expect(files).toBeHidden();
  await button('Rig builder').click();
  await button('Remove one Test RGB projector').click();
  await button('Add one Test RGB projector').click();
  const replacementKey = 'fixture:["floor","floor-lasers",1]';
  const editor = page.locator('details:has(> summary:text-is("Edit fixture units"))')
    .filter({ has: page.locator(`option[value='${replacementKey}']`) });
  await editor.getByText('Edit fixture units', { exact: true }).click();
  await editor.getByLabel('Fixture unit', { exact: true }).selectOption(replacementKey);
  await editor.getByLabel('Fixture label', { exact: true }).fill('Replacement projector');
  await editor.getByRole('button', { name: 'Save fixture unit', exact: true }).click();
  await button('Close Rig Builder').click();

  const after = await save();
  const replacementId = after.rig.floorFx[0].unitOverrides[0].unitId;
  expect(replacementId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(replacementId.toUpperCase()).not.toBe(retiredId);
  for (const state of [after.look, after.cues[0].state, after.timeline.events[0].look]) {
    expect(state.laser.projectors).toEqual({ [first]: { beamCount: 4 } });
  }

  const damaged = structuredClone(after);
  damaged.version = 19;
  damaged.$schema = damaged.$schema.replace(/v\d+\.schema/, 'v19.schema');
  damaged.look.laser.projectors[durable] = { beamCount: 31 };
  await button('Show files').click();
  await upload(damaged);
  await expect(files.getByText(/unknown laser projector/)).toBeVisible();
  await files.getByRole('button', { name: 'Close Show files' }).click();
  if (!await picker.isVisible()) await button('Lasers').click();
  await picker.selectOption('unit:' + replacementId.toUpperCase());
  await expect(beams).toHaveValue('10');
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});
