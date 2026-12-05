import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const {
  commitGizmoPose,
  constrainGizmoPose,
  GIZMO_ROTATION_SNAP_RAD,
  GIZMO_TRANSLATION_SNAP_M,
  gizmoCapabilities,
  hasGizmoPoseChanged,
  resolveGizmoTarget,
  wrapDegreesSigned,
  wrapRadiansSigned,
} = await compiler.ssrLoadModule('/src/data/viewportTransform.ts');
const { linkedSelectionObjects } = await compiler.ssrLoadModule('/src/data/linkedSelection.ts');
const { INITIAL_SHOW_STATE, RIG_TEMPLATES, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { createStageModel, upsertStageModel } = await compiler.ssrLoadModule('/src/data/stageModels.ts');
const { buildDmxPatch } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const { placeFixtures } = await compiler.ssrLoadModule('/src/data/fixturePlacement.ts');
const { makeShowFile, parseShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { EDITOR_CAPABILITIES, VIEWER_CAPABILITIES, resolveGlobalHotkey } = await compiler.ssrLoadModule('/src/viewer/capabilities.ts');

test('wrapRadiansSigned and wrapDegreesSigned strictly keep edge angles inside v21 schema ranges', () => {
  assert.equal(wrapRadiansSigned(0), 0);
  assert.equal(wrapRadiansSigned(-0), 0);
  assert.ok(wrapRadiansSigned(Math.PI) <= Math.PI && wrapRadiansSigned(Math.PI) > -Math.PI);
  assert.ok(wrapRadiansSigned(-Math.PI) <= Math.PI && wrapRadiansSigned(-Math.PI) > -Math.PI);
  assert.ok(Math.abs(wrapRadiansSigned(3 * Math.PI) - Math.PI) < 1e-5);
  assert.ok(Math.abs(wrapRadiansSigned(-2.5 * Math.PI) - (-0.5 * Math.PI)) < 1e-5);

  assert.equal(wrapDegreesSigned(0), 0);
  assert.equal(wrapDegreesSigned(360), 0);
  assert.equal(wrapDegreesSigned(-360), 0);
  assert.equal(wrapDegreesSigned(180), 180);
  assert.equal(wrapDegreesSigned(-180), 180);
  assert.equal(wrapDegreesSigned(270), -90);
  assert.equal(wrapDegreesSigned(-270), 90);
});

test('gizmoCapabilities enforces Wave 1 scope (fixtures + models only), lock refusal, autoGround Y-axis, and ortho rotation guard', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const autoModel = createStageModel({
    name: 'DJ Riser',
    assetSha256: 'a'.repeat(64),
    bounds: { min: [-1, 0, -1], max: [1, 1.2, 1] },
    autoGround: true,
  });
  const freeModel = createStageModel({
    name: 'Flying Logo',
    assetSha256: 'b'.repeat(64),
    bounds: { min: [-1, 0, -0.5], max: [1, 1, 0.5] },
    y: 4,
    autoGround: false,
  });
  let stage = upsertStageModel(rig, undefined, autoModel);
  stage = upsertStageModel(rig, stage, freeModel);
  const objects = linkedSelectionObjects(rig, stage);

  const fixtureObj = objects.find(o => o.organizationKey.startsWith('fixture:'));
  const trussObj = objects.find(o => o.organizationKey.startsWith('truss:'));
  const autoModelObj = objects.find(o => o.organizationKey === `model:${autoModel.id}`);
  const freeModelObj = objects.find(o => o.organizationKey === `model:${freeModel.id}`);
  assert.ok(fixtureObj && trussObj && autoModelObj && freeModelObj);

  // Fixture: XZ translate only, rotate enabled in perspective & ortho-top, disabled in ortho-front & ortho-side
  const fixPersp = gizmoCapabilities(fixtureObj, rig, stage, 'perspective');
  assert.equal(fixPersp.supported, true);
  assert.deepEqual(fixPersp.axes, { x: true, y: false, z: true });
  assert.equal(fixPersp.rotate, true);
  assert.equal(gizmoCapabilities(fixtureObj, rig, stage, 'ortho-top').rotate, true);
  const fixFront = gizmoCapabilities(fixtureObj, rig, stage, 'ortho-front');
  assert.equal(fixFront.rotate, false);
  assert.match(fixFront.rotateReason ?? '', /Perspective or Top/i);
  assert.equal(gizmoCapabilities(fixtureObj, rig, stage, 'ortho-side').rotate, false);

  // Auto-grounded model hides Y handle; manual-Y model enables full XYZ
  assert.deepEqual(gizmoCapabilities(autoModelObj, rig, stage, 'perspective').axes, { x: true, y: false, z: true });
  assert.deepEqual(gizmoCapabilities(freeModelObj, rig, stage, 'perspective').axes, { x: true, y: true, z: true });

  // Locked object refused
  const lockedCap = gizmoCapabilities({ ...fixtureObj, locked: true }, rig, stage, 'perspective');
  assert.equal(lockedCap.supported, false);
  assert.equal(lockedCap.translate, false);
  assert.equal(lockedCap.rotate, false);
  assert.equal(resolveGizmoTarget({ ...fixtureObj, locked: true }, rig, stage), null);

  // Truss / non-fixture / non-model unsupported in Wave 1
  const trussCap = gizmoCapabilities(trussObj, rig, stage, 'perspective');
  assert.equal(trussCap.supported, false);
  assert.equal(resolveGizmoTarget(trussObj, rig, stage), null);
});

test('hung fixture gizmo constrains along rotated, circular, and path trusses, wraps yaw to (-pi, pi], mints UUID, and preserves DMX patch', () => {
  const baseRig = structuredClone(RIG_TEMPLATES.club_stage);
  const trussShapes = [
    {
      id: 'rot-box',
      name: 'Rotated Box',
      shape: 'box',
      width: 8,
      x: 1,
      baseY: 6.5,
      z: -2,
      rotationY: Math.PI / 4,
      motorized: false,
      motorMinY: 6.5,
      motorMaxY: 6.5,
      fixtures: [{ id: 'g-rot', type: 'beam', modelName: 'Beam', count: 2, dmxUniverse: 1, dmxStartChannel: 1 }],
    },
    {
      id: 'ring-pod',
      name: 'Circle Pod',
      shape: 'circle',
      width: 6,
      x: 0,
      baseY: 7,
      z: 0,
      rotationY: 0,
      motorized: false,
      motorMinY: 7,
      motorMaxY: 7,
      fixtures: [{ id: 'g-ring', type: 'wash', modelName: 'Wash', count: 2, dmxUniverse: 1, dmxStartChannel: 41 }],
    },
    {
      id: 'path-pod',
      name: 'Path Pod',
      shape: 'path',
      width: 10,
      path: [{ x: -4, z: -1 }, { x: 0, z: 1 }, { x: 4, z: -1 }],
      x: 0,
      baseY: 6,
      z: 2,
      rotationY: 0.2,
      motorized: false,
      motorMinY: 6,
      motorMaxY: 6,
      fixtures: [{ id: 'g-path', type: 'beam', modelName: 'Beam', count: 2, dmxUniverse: 1, dmxStartChannel: 81 }],
    },
  ];

  for (const pod of trussShapes) {
    const rig = { ...structuredClone(baseRig), trussPods: [pod], floorFx: [] };
    const patchBefore = buildDmxPatch(rig).units.map(u => [u.groupKey, u.ordinal, u.universe, u.effectiveStart]);
    const objects = linkedSelectionObjects(rig);
    const fixObj = objects.find(o => o.organizationKey.startsWith('fixture:'));
    assert.ok(fixObj, `Expected fixture on ${pod.id}`);
    const start = resolveGizmoTarget(fixObj, rig, undefined);
    assert.ok(start);

    // Zero-movement click reports unchanged
    const same = constrainGizmoPose(start, 'translate', { x: start.x, y: start.y, z: start.z, yawRad: start.yawRad }, rig);
    assert.equal(hasGizmoPoseChanged(start, same, 'translate'), false);

    // Translate off-truss -> stays snapped to pod mount Y and arc length
    const moved = constrainGizmoPose(start, 'translate', {
      x: start.x + 1.43,
      y: start.y + 5.0,
      z: start.z + 2.77,
      yawRad: start.yawRad,
    }, rig, { snapStep: GIZMO_TRANSLATION_SNAP_M });
    assert.equal(hasGizmoPoseChanged(start, moved, 'translate'), true);
    assert.ok(Math.abs(moved.y - start.y) < 1e-3, `${pod.id} hung fixture must remain at truss mount height`);

    const commitMove = commitGizmoPose(rig, undefined, start, moved);
    assert.equal(commitMove.kind, 'fixture');
    const patchAfter = buildDmxPatch(commitMove.rig).units.map(u => [u.groupKey, u.ordinal, u.universe, u.effectiveStart]);
    assert.deepEqual(patchAfter, patchBefore, `${pod.id} DMX patch must remain identical after gizmo move`);

    // First edit mints durable UUID override
    const groupAfter = commitMove.rig.trussPods[0].fixtures[0];
    assert.ok(groupAfter.unitOverrides?.[0]?.unitId, `${pod.id} first edit must mint durable unitId`);

    // Rotate yaw snaps to 15° steps and validates in schema v21
    const rotTarget = resolveGizmoTarget(
      linkedSelectionObjects(commitMove.rig).find(o => o.organizationKey.startsWith('fixture:')) ?? null,
      commitMove.rig,
      undefined,
    );
    assert.ok(rotTarget);
    const rotated = constrainGizmoPose(rotTarget, 'rotate', {
      x: rotTarget.x + 9,
      y: rotTarget.y + 9,
      z: rotTarget.z + 9,
      yawRad: rotTarget.yawRad + Math.PI + 0.02,
    }, commitMove.rig, { rotationSnapRad: GIZMO_ROTATION_SNAP_RAD });
    assert.equal(rotated.x, rotTarget.x);
    assert.equal(rotated.y, rotTarget.y);
    assert.equal(rotated.z, rotTarget.z);
    assert.ok(rotated.yawRad > -Math.PI && rotated.yawRad <= Math.PI);

    const commitRot = commitGizmoPose(commitMove.rig, undefined, rotTarget, rotated);
    const show = makeShowFile(commitRot.rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id);
    const roundTrip = parseShowFile(JSON.stringify(show));
    assert.ok(roundTrip.version <= 21);
  }
});

test('floor fixture tracks nonzero stageSurfaceHeight and custom GLB preserves pitch/roll/scale/autoGround through v21 round-trip', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const deckHeight = rig.stageHeight;
  assert.ok(deckHeight > 0);

  // Floor fixture moving from deck to audience floor updates Y cleanly to surface height
  const objects0 = linkedSelectionObjects(rig);
  const floorFix = objects0.find(o => o.fixture?.floor);
  assert.ok(floorFix);
  const floorStart = resolveGizmoTarget(floorFix, rig, undefined);
  assert.ok(floorStart);
  const onFloor = constrainGizmoPose(floorStart, 'translate', { x: 0.24, y: 9.0, z: 18.06, yawRad: floorStart.yawRad }, rig);
  assert.equal(onFloor.x, 0.2);
  assert.equal(onFloor.z, 18.1);
  assert.equal(onFloor.y, 0);

  // Custom GLB with autoGround=true keeps authored Y offset (0.25) above surface and preserves pitch/roll/scale
  const model = {
    ...createStageModel({
      name: 'LED Arch',
      assetSha256: 'c'.repeat(64),
      bounds: { min: [-2, 0, -0.5], max: [2, 3, 0.5] },
      x: 0,
      y: 0.25,
      z: 0,
      scale: 1.5,
      autoGround: true,
    }),
    yaw: 15,
    pitch: 12,
    roll: -7,
  };
  const stage = upsertStageModel(rig, undefined, model);
  const modelObj = linkedSelectionObjects(rig, stage).find(o => o.organizationKey === `model:${model.id}`);
  assert.ok(modelObj);
  const start = resolveGizmoTarget(modelObj, rig, stage);
  assert.ok(start);
  assert.equal(start.authoredY, 0.25);

  // Translate autoGround model onto floor (z=18) -> authoredY stays 0.25, world y = 0.25
  const moved = constrainGizmoPose(start, 'translate', { x: 1.34, y: 99, z: 18.04, yawRad: start.yawRad }, rig);
  assert.equal(moved.x, 1.3);
  assert.equal(moved.z, 18);
  assert.equal(moved.authoredY, 0.25);
  assert.equal(moved.y, 0.25);

  const moveCommit = commitGizmoPose(rig, stage, start, moved);
  assert.equal(moveCommit.kind, 'model');
  const afterMove = moveCommit.stage.layout.models[0];
  assert.equal(afterMove.x, 1.3);
  assert.equal(afterMove.y, 0.25);
  assert.equal(afterMove.z, 18);
  assert.equal(afterMove.pitch, 12);
  assert.equal(afterMove.roll, -7);
  assert.equal(afterMove.scale, 1.5);
  assert.equal(afterMove.autoGround, true);

  // Rotate GLB by +47° -> snaps to +45° -> yaw = 15 + 45 = 60°, pitch/roll preserved
  const rotStart = resolveGizmoTarget(
    linkedSelectionObjects(rig, moveCommit.stage).find(o => o.organizationKey === `model:${model.id}`) ?? null,
    rig,
    moveCommit.stage,
  );
  assert.ok(rotStart);
  const rotated = constrainGizmoPose(rotStart, 'rotate', {
    x: rotStart.x,
    y: rotStart.y,
    z: rotStart.z,
    yawRad: rotStart.yawRad + (47 * Math.PI) / 180,
  }, rig);
  assert.equal(rotated.yawDeg, 60);
  const rotCommit = commitGizmoPose(rig, moveCommit.stage, rotStart, rotated);
  const afterRot = rotCommit.stage.layout.models[0];
  assert.equal(afterRot.yaw, 60);
  assert.equal(afterRot.pitch, 12);
  assert.equal(afterRot.roll, -7);

  // Validates cleanly through canonical show-v21 round-trip
  const show = makeShowFile(rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id, undefined, undefined, undefined, rotCommit.stage);
  const parsed = parseShowFile(JSON.stringify(show));
  assert.equal(parsed.version, 21);
  assert.equal(parsed.stage.layout.models[0].yaw, 60);
  assert.equal(parsed.stage.layout.models[0].x, 1.3);
});

test('resolveGlobalHotkey maps G/R to gizmo modes in editor mode and blocks them in viewer mode', () => {
  assert.deepEqual(resolveGlobalHotkey('KeyG', EDITOR_CAPABILITIES), { type: 'gizmo', mode: 'translate' });
  assert.deepEqual(resolveGlobalHotkey('KeyR', EDITOR_CAPABILITIES), { type: 'gizmo', mode: 'rotate' });
  assert.equal(resolveGlobalHotkey('KeyG', VIEWER_CAPABILITIES), null);
  assert.equal(resolveGlobalHotkey('KeyR', VIEWER_CAPABILITIES), null);
});
