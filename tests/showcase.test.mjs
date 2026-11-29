import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { SIGNAL_TOWER: rig, SIGNAL_TOWER_STAGE: stage, signalTowerLaser } = await compiler.ssrLoadModule('/src/data/signalTower.ts');
const { checkCatalogChannelDrift } = await compiler.ssrLoadModule('/src/data/equipmentCatalog.ts');
const { buildDmxPatch } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const { evaluateRigLoads } = await compiler.ssrLoadModule('/src/data/rigLoads.ts');
const { computePowerReport } = await compiler.ssrLoadModule('/src/data/powerReport.ts');
const { apcCue, apcFaderValue, applyApcLook, resolveApcRig } = await compiler.ssrLoadModule('/src/input/apc40Pack.ts');
const { INITIAL_SHOW_STATE, RIG_TEMPLATES, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { applyDemoLighting, signalTowerCamera } = await compiler.ssrLoadModule('/src/data/demoLighting.ts');
const { compileDemoTimeline, getDemoPosition } = await compiler.ssrLoadModule('/src/data/demoShow.ts');
const { makeShowFile, parseShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { evaluateLaserSafety } = await compiler.ssrLoadModule('/src/data/laserSafety.ts');

const track = JSON.parse(readFileSync(new URL('../public/demo/track.json', import.meta.url)));
const timeline = compileDemoTimeline(track.sections);
const position = bar => getDemoPosition(bar * 16, timeline);
const look = bar => applyDemoLighting(INITIAL_SHOW_STATE, position(bar), true);

test('Signal Tower has six loaded motors, four types of truss and a conflict-free patch', () => {
  assert.equal(RIG_TEMPLATES.signal_tower, rig);
  assert.equal(rig.trussPods.length, 6);
  assert.equal(new Set(rig.trussPods.map(pod => pod.shape)).size, 4);
  assert.ok(rig.trussPods.every(pod => pod.motorized && pod.motorMaxY - pod.motorMinY >= 2 && pod.fixtures.length));
  assert.equal(stage.walls.length, 8);
  assert.equal(rig.props.length, 4);
  for (const group of [...rig.trussPods.flatMap(pod => pod.fixtures), ...rig.floorFx]) {
    assert.equal(checkCatalogChannelDrift(group), undefined, group.id);
  }
  const { units } = buildDmxPatch(rig);
  assert.equal(units.length, 83);
  assert.ok(units.every(unit => unit.effectiveStart > 0 && !unit.conflict && !unit.overflow && !unit.unsupportedUniverse));
  const loads = evaluateRigLoads(rig, stage);
  assert.deepEqual(loads.pods.filter(pod => pod.status !== 'ok').map(pod => pod.warnings), []);
  const { totals } = computePowerReport(rig, stage);
  assert.equal(totals.overloadedCircuits, 0);
  assert.equal(totals.feederStatus, 'ok', JSON.stringify(totals));
  const controller = resolveApcRig(rig);
  assert.equal(controller.eligible, true);
  assert.equal(controller.lift?.id, 'pod-halo');
  assert.equal(apcCue('deep-house-intro', controller, SHOW_CUES)?.id, SHOW_CUES[0].id);
  const moved = applyApcLook(INITIAL_SHOW_STATE, { kind: 'fader', fader: 'lift', value: 0.33 }, { rig: controller });
  assert.equal(moved.motors.podTargets['pod-halo'].height, 0.33);
  assert.equal(apcFaderValue(moved, 'lift', controller), 0.33);
  const saved = makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, stage);
  assert.deepEqual(parseShowFile(JSON.stringify(saved)).stage, stage);
});

test('the recorded opening is unchanged and the first drop adds a governed strobe and cryo accent', () => {
  for (let bar = 0; bar < 16; bar += 0.25) {
    const { laser, ...unchanged } = look(bar);
    const { laser: previousLaser, ...previous } = applyDemoLighting(INITIAL_SHOW_STATE, position(bar));
    assert.deepEqual(unchanged, previous);
    assert.equal(laser.enabled, previousLaser.enabled);
    assert.equal(laser.intensity, previousLaser.intensity);
  }
  assert.equal(look(16).motors.mode, 'v_tilt');
  assert.equal(look(16).atmo.co2Active, true);
  assert.equal(look(17).atmo.co2Active, false);
  assert.ok(look(18).strobeRate > 0);
  assert.equal(look(20).led.visualMode, 'tour_text');
  assert.equal(look(24).motors.mode, 'wave');
  assert.equal(look(40).goboPrism, true);
  assert.equal(look(40).movingGroups.beam.movementMode, 'circle');
  assert.equal(look(40).movingGroups.wash.movementMode, 'sweep');
  assert.equal(look(72).motors.mode, 'drop');
  assert.equal(look(108).motors.podTargets['pod-halo'].height, 0);
  assert.ok(look(124).motors.podTargets['pod-halo'].height > 0.65);
  for (let bar = 0; bar < timeline.totalBars; bar += 0.25) {
    assert.equal(look(bar).laser.audienceScan, false);
  }
  const lowTrim = { ...rig, trussPods: rig.trussPods.map(pod => ({ ...pod, baseY: pod.motorMinY })) };
  const check = (laser, label) => {
    for (const checkedRig of [rig, lowTrim]) {
      const result = evaluateLaserSafety(checkedRig, { ...laser, enabled: true, intensity: 1 });
      assert.equal(result.projectors.length, 7);
      assert.equal(result.audienceHazardCount, 0, `${label}: ${result.minClearanceM}`);
    }
  };
  for (const bar of [12, 16, 32, 72, 90, 128, 140]) check(look(bar).laser, `bar ${bar}`);
  for (const cue of SHOW_CUES) {
    check(signalTowerLaser({ ...INITIAL_SHOW_STATE.laser, ...cue.state.laser }), cue.name);
  }
});

test('the synth preserves its opening groove and takes the first-drop choreography by role', () => {
  const groove = getDemoPosition(9 * 16);
  const baseline = applyDemoLighting(INITIAL_SHOW_STATE, groove);
  const showcase = applyDemoLighting(INITIAL_SHOW_STATE, groove, true);
  assert.equal(showcase.laser.enabled, false);
  assert.equal(showcase.led.brightness, baseline.led.brightness);
  assert.equal(showcase.atmo.smokeOutput, baseline.atmo.smokeOutput);
  const drop = getDemoPosition(28 * 16);
  assert.equal(drop.roleOccurrence, 1);
  assert.equal(applyDemoLighting(INITIAL_SHOW_STATE, drop, true).led.visualMode, 'tour_text');
  assert.equal(position(72).roleOccurrence, 2);
  assert.equal(position(128).roleOccurrence, 3);
  assert.equal(signalTowerCamera(groove), 'foh');
  assert.equal(signalTowerCamera(drop), 'wide_arena');
  assert.equal(signalTowerCamera(getDemoPosition(50 * 16)), 'wide_arena');
  assert.equal(signalTowerCamera(getDemoPosition(61 * 16)), 'foh');
  assert.equal(signalTowerCamera(position(32)), 'stage_side');
  assert.equal(signalTowerCamera(position(128)), 'overhead');
});

test('the skyline profile clears the header ribbon through its entire vertical travel', async () => {
  const { getTrussProfile } = await compiler.ssrLoadModule('/src/data/rigCatalog.ts');
  const skyline = rig.trussPods.find(pod => pod.id === 'pod-skyline');
  const header = stage.walls.find(wall => wall.id === 'wall-ticker-top');
  const halfDepth = getTrussProfile(skyline.trussProfileId).outerWidthMm / 2000;
  assert.ok(skyline.z - halfDepth - header.z >= 0.3);
});

test('Signal Tower APC pads can bring up a dark look and manual mode can retain live trims', async () => {
  const { apcActionAvailable } = await compiler.ssrLoadModule('/src/input/apc40Pack.ts');
  const controller = resolveApcRig(rig);
  const dark = look(0);
  const options = { suspended: false, motorDrop: false, laserClip: false };
  const laser = { kind: 'laserColor', primary: '#fa0d47' };
  const wall = { kind: 'wall', mode: 'spectrum' };
  const context = { rig: controller, wake: true };
  assert.equal(apcActionAvailable(laser, controller, dark, SHOW_CUES, options), true);
  assert.equal(apcActionAvailable(wall, controller, dark, SHOW_CUES, options), true);
  assert.equal(apcActionAvailable(laser, controller, dark, SHOW_CUES, { ...options, laserClip: true }), false);
  const laserLook = applyApcLook(dark, laser, context);
  assert.equal(laserLook.laser.enabled, true);
  assert.ok(laserLook.laser.intensity > 0);
  assert.equal(laserLook.laser.audienceScan, false);
  const wallLook = applyApcLook(dark, wall, context);
  assert.equal(wallLook.led.enabled, true);
  assert.ok(wallLook.led.brightness > 0);
  assert.equal(wallLook.led.visualMode, 'spectrum');
  const podTargets = { 'pod-halo': { height: 0.5, tilt: 0.3 } };
  const manual = applyApcLook(look(16), { kind: 'truss', mode: 'manual' }, { ...context, podTargets });
  assert.equal(manual.motors.mode, 'manual');
  assert.deepEqual(manual.motors.podTargets, podTargets);
});
