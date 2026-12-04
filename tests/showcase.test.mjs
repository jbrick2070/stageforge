import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { SIGNAL_TOWER: rig, SIGNAL_TOWER_STAGE: stage, isSignalTower, signalTowerLaser } = await compiler.ssrLoadModule('/src/data/signalTower.ts');
const { checkCatalogChannelDrift, getCatalogEntry } = await compiler.ssrLoadModule('/src/data/equipmentCatalog.ts');
const { buildDmxPatch } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const { evaluateRigLoads } = await compiler.ssrLoadModule('/src/data/rigLoads.ts');
const { computePowerReport } = await compiler.ssrLoadModule('/src/data/powerReport.ts');
const { apcCue, apcFaderValue, applyApcLook, resolveApcRig } = await compiler.ssrLoadModule('/src/input/apc40Pack.ts');
const { INITIAL_SHOW_STATE, RIG_TEMPLATES, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { applyDemoLighting, isDemoOpeningBlack, signalTowerCamera } = await compiler.ssrLoadModule('/src/data/demoLighting.ts');
const { compileDemoTimeline, getDemoPosition } = await compiler.ssrLoadModule('/src/data/demoShow.ts');
const { makeShowFile, parseShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { evaluateLaserSafety } = await compiler.ssrLoadModule('/src/data/laserSafety.ts');

const track = JSON.parse(readFileSync(new URL('../public/demo/track.json', import.meta.url)));
const timeline = compileDemoTimeline(track.sections);
const position = bar => getDemoPosition(bar * 16, timeline);
const look = bar => applyDemoLighting(INITIAL_SHOW_STATE, position(bar), true);

test('hoist chains follow a tilted truss without updating its fixture subtree', async () => {
  const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    roofY: 20, hoistWorldPosScratch: new Vector3(),
  });
  const parent = new Group();
  parent.position.y = 2;
  const group = new Group();
  group.position.y = 8;
  group.rotation.z = Math.PI / 6;
  parent.add(group);
  const root = new Group();
  root.position.x = 4;
  group.add(root);
  const chainMesh = new Group();
  let descendantUpdates = 0;
  root.updateMatrixWorld = () => { descendantUpdates++; };
  root.updateWorldMatrix = () => { descendantUpdates++; };

  engine.updateHoistChains({
    group, currentTiltX: 0, currentTiltZ: group.rotation.z,
    hoists: [{ anchorLocal: root.position.clone(), root, chainMesh }],
  });

  assert.ok(Math.abs(chainMesh.scale.y - 7.68) < 1e-9);
  assert.equal(root.rotation.z, -Math.PI / 6);
  assert.equal(descendantUpdates, 0);
});

test('fixed truss and fixture parts retain their local transforms and follow moving parents', async () => {
  const { freezeLocalTransforms } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
  const motor = new Group();
  const assembly = new Group();
  const part = new Group();
  motor.add(assembly);
  assembly.add(part);
  assembly.position.y = 2;
  part.position.x = 3;
  freezeLocalTransforms(assembly);
  assert.equal(assembly.matrixAutoUpdate, false);
  assert.equal(part.matrixAutoUpdate, false);
  motor.position.y = 5;
  motor.rotation.z = Math.PI / 2;
  const at = part.getWorldPosition(new Vector3());
  assert.ok(at.distanceTo(new Vector3(-2, 8, 0)) < 1e-9);
});

test('Signal Tower Stage side frames the deck from beyond the downstage fixtures', async () => {
  const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    signalTower: true, currentRig: rig, camera: new PerspectiveCamera(),
    cameraTargetPos: new Vector3(), cameraTargetLook: new Vector3(),
  });
  engine.setCameraPreset('stage_side');
  assert.ok(engine.cameraTargetPos.z > Math.max(...rig.floorFx.map(fx => fx.z)));
  assert.equal(engine.cameraTargetLook.x, 0);

  const { stageBayWidth } = await compiler.ssrLoadModule('/src/data/stageEquipment.ts');
  engine.currentRig = { ...rig, venue: 'warehouse' };
  engine.setCameraPreset('stage_side');
  assert.ok(Math.abs(engine.cameraTargetPos.x) < stageBayWidth('warehouse', rig.stageWidth) / 2 - 0.3);
  assert.ok(engine.cameraTargetPos.z > Math.max(...rig.floorFx.map(fx => fx.z)));

  engine.currentRig = rig;
  engine.signalTower = false;
  engine.setCameraPreset('stage_side');
  assert.deepEqual(engine.cameraTargetPos.toArray(), [-14.5, 4.6, 5.5]);
});

test('restoring FOH clears manual orbit momentum even with few rendered frames', async () => {
  const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
  const camera = new PerspectiveCamera();
  const controls = new OrbitControls(camera);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = Math.PI * 0.495;
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    currentRig: rig, roofY: 20, camera, controls, rigGroup: new Group(),
    scenicPieces: new Map(), ledWallMats: [],
    cameraTargetPos: new Vector3(), cameraTargetLook: new Vector3(),
    detailedHumans: { invalidate() {} },
  });
  engine.setCameraPreset('foh');
  camera.position.copy(engine.cameraTargetPos);
  controls.target.copy(engine.cameraTargetLook);
  // Seed the same angular and pan deltas that a pointer drag leaves in OrbitControls.
  controls._rotateLeft(0.65);
  controls._panOffset.set(0.6, 0, 0);
  for (let frame = 0; frame < 4; frame++) controls.update();
  const manualPosition = camera.position.clone();
  assert.ok(manualPosition.distanceTo(engine.cameraTargetPos) > 2);

  engine.setCameraPreset('foh');
  assert.ok(camera.position.equals(manualPosition));
  for (let frame = 0; frame < 24; frame++) engine.advancePreviewCamera(0.05, 0, 0.25);
  assert.ok(camera.position.distanceTo(engine.cameraTargetPos) < 0.2);
  assert.ok(controls.target.distanceTo(engine.cameraTargetLook) < 0.2);
  assert.equal(controls.enableDamping, true);
});

test('Signal Tower has six loaded motors, four types of truss and a conflict-free patch', () => {
  assert.equal(RIG_TEMPLATES.signal_tower, rig);
  assert.equal(rig.trussPods.length, 6);
  assert.equal(new Set(rig.trussPods.map(pod => pod.shape)).size, 4);
  assert.ok(rig.trussPods.every(pod => pod.motorized && pod.motorMaxY - pod.motorMinY >= 2 && pod.fixtures.length));
  assert.equal(stage.walls.length, 8);
  assert.equal(rig.props.length, 4);
  for (const group of [...rig.trussPods.flatMap(pod => pod.fixtures), ...rig.floorFx]) {
    assert.equal(checkCatalogChannelDrift(group), undefined, group.id);
    if (group.type === 'laser' || group.type === 'floor_laser') {
      const mode = getCatalogEntry(group.catalogId).modes.find(mode => mode.name === group.dmxMode);
      assert.ok(mode?.layout, group.id);
    }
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

test('V1 real-LD Signal Tower choreography enforces zero strobe, drop-only lasers, canopy arcs and full laser safety', () => {
  // Opening blackout & reveal stay clean, dark, and laser-free across bars 0..15.
  for (let bar = 0; bar < 16; bar += 0.25) {
    const pos = position(bar);
    const st = look(bar);
    const generic = applyDemoLighting(INITIAL_SHOW_STATE, pos);
    assert.equal(st.beamIntensity, generic.beamIntensity);
    assert.equal(st.washIntensity, generic.washIntensity);
    assert.equal(st.laser.enabled, false, `bar ${bar} must keep lasers off before drop`);
    assert.equal(st.strobeRate, 0, `bar ${bar} must keep strobe off`);
  }
  assert.equal(look(16).motors.mode, 'v_tilt');
  assert.equal(look(16).atmo.co2Active, true);
  assert.equal(look(17).atmo.co2Active, false);
  assert.equal(look(18).strobeRate, 0);
  assert.equal(look(20).led.visualMode, 'tour_text');
  assert.equal(look(24).motors.mode, 'wave');
  // Groove (Broadcast Grid, bars 32..63): lasers off, calm breathe motors, held fan -> slow counter-rotating circle.
  assert.equal(look(36).laser.enabled, false);
  assert.equal(look(36).movingGroups.beam.movementMode, 'fan');
  assert.equal(look(36).motors.mode, 'breathe');
  assert.equal(look(50).goboPrism, true);
  assert.equal(look(50).movingGroups.beam.movementMode, 'circle');
  assert.equal(look(50).movingGroups.wash.movementMode, 'circle');
  // Main drop (bar 72): lasers on, no flyout/wave/ballyhoo, zero strobe.
  assert.equal(look(72).laser.enabled, true);
  assert.equal(look(72).motors.mode, 'v_tilt');
  assert.equal(look(72).movingGroups.beam.movementMode, 'sweep');
  // Breakdown lowers Signal Tower canopy; rebuild smoothly raises it.
  assert.equal(look(108).motors.podTargets['pod-halo'].height, 0);
  assert.ok(look(124).motors.podTargets['pod-halo'].height > 0.65);

  const palettes = new Set();
  for (let bar = 0; bar < timeline.totalBars; bar += 0.25) {
    const pos = position(bar);
    const st = look(bar);
    assert.equal(st.strobeRate, 0, `bar ${bar}: strobe must be 0`);
    assert.equal(st.laser.strobe, 0, `bar ${bar}: laser strobe must be 0`);
    assert.equal(st.laser.audienceScan, false, `bar ${bar}: audienceScan must be false`);
    assert.ok(st.blinderLevel >= 0 && st.blinderLevel <= 0.55, `bar ${bar}: blinder cap`);
    assert.ok(!['flyout', 'ballyhoo', 'wave', 'crowd_scan'].includes(st.movementMode), `bar ${bar}: forbidden mode ${st.movementMode}`);
    if (pos.sectionId !== 'drop' && pos.sectionId !== 'finale') {
      assert.equal(st.laser.enabled, false, `bar ${bar}: lasers only in drops & finale`);
    }
    palettes.add(`${st.primaryColor}|${st.accentColor}`);
  }
  assert.ok(palettes.size <= 3, `expected <= 3 disciplined palettes, got ${palettes.size}`);

  const lowTrim = { ...rig, trussPods: rig.trussPods.map(pod => ({ ...pod, baseY: pod.motorMinY })) };
  const check = (laser, label) => {
    for (const checkedRig of [rig, lowTrim]) {
      const result = evaluateLaserSafety(checkedRig, { ...laser, enabled: true, intensity: 1 });
      assert.equal(result.projectors.length, 7);
      assert.equal(result.audienceHazardCount, 0, `${label}: ${result.minClearanceM}`);
    }
  };
  for (const bar of [0, 2, 4, 7.75, 12, 16, 32, 72, 90, 128, 140]) check(look(bar).laser, `bar ${bar}`);
  for (const opening of [{ ...position(0), beforeDownbeat: true }, position(0), position(7)]) {
    const laser = applyDemoLighting(INITIAL_SHOW_STATE, opening, true).laser;
    assert.equal(laser.enabled, false);
    assert.equal(laser.tilt, 0.66);
    for (const pattern of ['matrix', 'horizon']) check({ ...laser, pattern }, pattern);
  }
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

test('Signal Tower APC keeps aiming and color edits independent of device power', async () => {
  const { apcActionAvailable, ApcLevelHolds } = await compiler.ssrLoadModule('/src/input/apc40Pack.ts');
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
  assert.equal(laserLook.laser.enabled, false);
  assert.equal(laserLook.laser.intensity, 0);
  assert.equal(laserLook.laser.colorA, laser.primary);
  assert.equal(laserLook.laser.audienceScan, false);
  const fader = (state, fader, value) => applyApcLook(state, { kind: 'fader', fader, value }, context);
  for (const [dial, key, value] of [
    ['laserTilt', 'tilt', 0.5], ['laserWidth', 'spreadX', 0.775], ['laserSpeed', 'speed', 0.75],
  ]) {
    const adjusted = fader(dark, dial, 0.75);
    assert.equal(adjusted.laser[key], value);
    assert.equal(adjusted.laser.enabled, false);
    assert.equal(adjusted.laser.intensity, 0);
  }
  const pattern = applyApcLook(dark, { kind: 'laserPattern', pattern: 'matrix' }, context);
  assert.equal(pattern.laser.enabled, false);
  const powered = fader(dark, 'laser', 0.4);
  assert.equal(powered.laser.enabled, true);
  assert.equal(fader(powered, 'laser', 0).laser.enabled, false);
  const wallSpeed = fader(dark, 'wallSpeed', 0.7);
  assert.equal(wallSpeed.led.speed, 0.7);
  assert.equal(wallSpeed.led.enabled, false);
  assert.equal(wallSpeed.led.brightness, 0);
  const holds = new ApcLevelHolds();
  const flashed = holds.start('all', dark, controller, () => true);
  assert.equal(flashed.beamIntensity, 1);
  assert.deepEqual(flashed.laser, dark.laser);
  assert.deepEqual(flashed.led, dark.led);
  assert.deepEqual(holds.end('all', flashed, controller), dark);
  const on = fader(powered, 'wall', 0.5);
  const full = holds.start('all', on, controller, () => true);
  assert.equal(full.laser.intensity, 1);
  assert.equal(full.led.brightness, 1);
  assert.deepEqual(holds.end('all', full, controller), on);
  const wallLook = applyApcLook(dark, wall, context);
  assert.equal(wallLook.led.enabled, true);
  assert.ok(wallLook.led.brightness > 0);
  assert.equal(wallLook.led.visualMode, 'spectrum');
  const podTargets = { 'pod-halo': { height: 0.5, tilt: 0.3 } };
  const manual = applyApcLook(look(16), { kind: 'truss', mode: 'manual' }, { ...context, podTargets });
  assert.equal(manual.motors.mode, 'manual');
  assert.deepEqual(manual.motors.podTargets, podTargets);
});

test('the opening blackout includes its final downbeat step', () => {
  assert.equal(isDemoOpeningBlack({ ...position(0), beforeDownbeat: true }), true);
  assert.equal(isDemoOpeningBlack(position(2)), true);
  assert.equal(isDemoOpeningBlack(position(2 + 1 / 16)), false);
});

test('Signal Tower keeps its desk and demo aim after removing either truss', () => {
  assert.ok(Object.values(RIG_TEMPLATES).filter(template => template !== rig).every(template => !isSignalTower(template)));
  for (const removed of ['pod-proscenium', 'pod-skyline']) {
    const edited = { ...rig, name: 'Edited stage', trussPods: rig.trussPods.filter(pod => pod.id !== removed) };
    assert.equal(isSignalTower(edited), true);
    assert.equal(resolveApcRig(edited).eligible, true);
    const laser = applyDemoLighting(INITIAL_SHOW_STATE, position(72), isSignalTower(edited)).laser;
    assert.equal(laser.tilt, 0.66);
    assert.equal(evaluateLaserSafety(edited, laser).audienceHazardCount, 0);
  }
});

test('rear marquee bodies are inboard of the side IMAG wing housings', async () => {
  const { ledPlacement } = await compiler.ssrLoadModule('/src/data/stageEquipment.ts');
  const wall = ledPlacement(rig);
  const yaw = 0.32;
  const wingCenter = wall.width / 2 + wall.wingGap + wall.wing.width / 2;
  const wingInnerEdge = wingCenter - (wall.wing.width / 2 + 0.06) * Math.cos(yaw) - 0.16 * Math.sin(yaw);
  for (const tower of rig.props.filter(prop => prop.id.endsWith('-rear'))) {
    const rotation = Math.abs(tower.rotation) * Math.PI / 180;
    const bodyOuterEdge = Math.abs(tower.x) + tower.scale * (0.454 * Math.cos(rotation) + 0.205 * Math.sin(rotation));
    assert.ok(bodyOuterEdge < wingInnerEdge, tower.id);
  }
});
