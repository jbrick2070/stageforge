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
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { PROP_CATALOG } = await compiler.ssrLoadModule('/src/data/stageProps.ts');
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

  // Truss pod is NOW supported in V2c (XYZ move + Y rotate, bounds preview); wall/deck stay unsupported
  const trussCap = gizmoCapabilities(trussObj, rig, stage, 'perspective');
  assert.equal(trussCap.supported, true);
  assert.deepEqual(trussCap.axes, { x: true, y: true, z: true });
  assert.equal(trussCap.rotate, true);
  assert.equal(resolveGizmoTarget(trussObj, rig, stage)?.previewKind, 'bounds');

  // Ortho views filter out perpendicular translation axes
  assert.deepEqual(gizmoCapabilities(trussObj, rig, stage, 'ortho-top').axes, { x: true, y: false, z: true });
  assert.deepEqual(gizmoCapabilities(trussObj, rig, stage, 'ortho-front').axes, { x: true, y: true, z: false });
  assert.deepEqual(gizmoCapabilities(trussObj, rig, stage, 'ortho-side').axes, { x: false, y: true, z: true });

  const deckObj = objects.find(o => o.organizationKey.startsWith('deck:'));
  assert.ok(deckObj);
  assert.equal(gizmoCapabilities(deckObj, rig, stage, 'perspective').supported, false);
  assert.equal(resolveGizmoTarget(deckObj, rig, stage), null);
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

    const commitRot = commitGizmoPose(commitMove.rig, undefined, rotTarget, rotated, 'rotate');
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
  const rotCommit = commitGizmoPose(rig, moveCommit.stage, rotStart, rotated, 'rotate');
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

test('V2c truss pod shifts baseY/motorMinY/motorMaxY by shared delta, rotates yaw, and blocks locked/hidden child fixtures', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const pod = rig.trussPods[0];
  pod.motorized = true;
  pod.baseY = 6.0;
  pod.motorMinY = 4.0;
  pod.motorMaxY = 8.5;
  const origTravel = pod.motorMaxY - pod.motorMinY;

  const objects = linkedSelectionObjects(rig);
  const trussObj = objects.find(o => o.organizationKey === `truss:${pod.id}`);
  assert.ok(trussObj);

  const start = resolveGizmoTarget(trussObj, rig, undefined);
  assert.ok(start);
  assert.equal(start.previewKind, 'bounds');

  // Translate XYZ -> baseY, motorMinY, motorMaxY shift by exact same delta (+1.2 m), preserving motor travel
  const moved = constrainGizmoPose(start, 'translate', {
    x: start.x + 1.24,
    y: start.y + 1.22,
    z: start.z - 0.84,
    yawRad: start.yawRad,
  }, rig);
  assert.equal(moved.y, 7.2);
  const moveRes = commitGizmoPose(rig, undefined, start, moved, 'translate');
  assert.equal(moveRes.kind, 'truss');
  const podAfter = moveRes.rig.trussPods.find(p => p.id === pod.id);
  assert.equal(podAfter.baseY, 7.2);
  assert.equal(podAfter.motorMinY, 5.2);
  assert.equal(podAfter.motorMaxY, 9.7);
  assert.ok(Math.abs((podAfter.motorMaxY - podAfter.motorMinY) - origTravel) < 1e-6);

  // Rotate yaw in radians (+30°)
  const rotStart = resolveGizmoTarget(
    linkedSelectionObjects(moveRes.rig).find(o => o.organizationKey === `truss:${pod.id}`) ?? null,
    moveRes.rig,
    undefined,
  );
  assert.ok(rotStart);
  const rotated = constrainGizmoPose(rotStart, 'rotate', {
    x: rotStart.x, y: rotStart.y, z: rotStart.z, yawRad: rotStart.yawRad + (32 * Math.PI) / 180,
  }, moveRes.rig);
  const rotRes = commitGizmoPose(moveRes.rig, undefined, rotStart, rotated, 'rotate');
  const podRot = rotRes.rig.trussPods.find(p => p.id === pod.id);
  assert.ok(Math.abs(podRot.rotationY - (Math.PI / 6)) < 1e-4);

  // Round-trip through schema v21 cleanly
  const parsed = parseShowFile(JSON.stringify(makeShowFile(rotRes.rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id)));
  assert.ok(parsed.version <= 21);

  // Locked child fixture on pod disables parent truss gizmo pre-drag
  const childFix = placeFixtures(rig).find(u => u.podId === pod.id);
  assert.ok(childFix);
  const lockedStage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [],
    screenEvents: [],
    organization: {
      layers: [{ id: 'L1', name: 'Locked Layer' }],
      classes: [],
      members: [{ object: `fixture:${childFix.unitId}`, layerId: 'L1', classIds: [] }],
    },
  };
  const lockedLayerView = { L1: { locked: true } };
  const blockedCap = gizmoCapabilities(trussObj, rig, lockedStage, 'perspective', lockedLayerView);
  assert.equal(blockedCap.supported, false);
  assert.match(blockedCap.reason ?? '', /Unlock and show all fixtures/i);
  assert.equal(resolveGizmoTarget(trussObj, rig, lockedStage, lockedLayerView), null);

  // Layout replace hides rig trusses -> refused
  const replacedStage = { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [], layout: { replace: true } };
  assert.equal(gizmoCapabilities(trussObj, rig, replacedStage, 'perspective').supported, false);
});

test('V2c span, scenery prop, and layout prop preserve lengths/attributes, reject legacy IDs, and pass v21 round-trip', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const validPropKind = Object.keys(PROP_CATALOG)[0];
  rig.props = [{ id: 'scenery-1', kind: validPropKind, x: 1, z: -1, scale: 1.2, rotation: 30, color: '#22c55e' }];
  const spanId = '11111111-1111-4111-8111-111111111111';
  const propId = '22222222-2222-4222-8222-222222222222';
  const stage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [],
    screenEvents: [],
    layout: {
      trusses: [
        { id: spanId, x: -3, z: 0, endX: 3, endZ: 2, height: 6.5 },
        // Legacy ID-less span must be rejected without minting an ID on unrelated entries
        { x: -2, z: -4, endX: 2, endZ: -4, height: 5.0 },
      ],
      props: [
        { id: propId, x: 2, z: 1, type: 'inflatable', height: 2.4 },
        // Legacy ID-less prop must be rejected cleanly
        { x: -2, z: 1, type: 'scenic', height: 1.5 },
      ],
    },
  };

  const objects = linkedSelectionObjects(rig, stage);
  const spanObj = objects.find(o => o.organizationKey === `span:${spanId}`);
  const legacySpanObj = objects.find(o => o.organizationKey.startsWith('span:legacy:'));
  const sceneryObj = objects.find(o => o.organizationKey === 'scenery:scenery-1');
  const propObj = objects.find(o => o.organizationKey === `prop:${propId}`);
  const legacyPropObj = objects.find(o => o.organizationKey.startsWith('prop:legacy:'));
  assert.ok(spanObj && legacySpanObj && sceneryObj && propObj && legacyPropObj);

  // Legacy span & prop rejected cleanly
  assert.equal(gizmoCapabilities(legacySpanObj, rig, stage).supported, false);
  assert.equal(gizmoCapabilities(legacyPropObj, rig, stage).supported, false);

  // Span: XYZ move preserves vector length, clamps height >= 0.01, Rotate disabled, legacy entry untouched
  const spanCap = gizmoCapabilities(spanObj, rig, stage);
  assert.equal(spanCap.translate, true);
  assert.equal(spanCap.rotate, false);
  const spanStart = resolveGizmoTarget(spanObj, rig, stage);
  const origDx = stage.layout.trusses[0].endX - stage.layout.trusses[0].x;
  const origDz = stage.layout.trusses[0].endZ - stage.layout.trusses[0].z;
  const spanMoved = constrainGizmoPose(spanStart, 'translate', { x: spanStart.x + 1.5, y: 7.4, z: spanStart.z - 0.5, yawRad: 0 }, rig);
  const spanCommit = commitGizmoPose(rig, stage, spanStart, spanMoved, 'translate');
  assert.equal(spanCommit.kind, 'span');
  const updatedSpan = spanCommit.stage.layout.trusses[0];
  assert.equal(updatedSpan.endX - updatedSpan.x, origDx);
  assert.equal(updatedSpan.endZ - updatedSpan.z, origDz);
  assert.equal(updatedSpan.height, 7.4);
  assert.equal(spanCommit.stage.layout.trusses[1].id, undefined, 'unrelated legacy span must NOT get an ID minted');

  // Scenery prop: XZ move leaves rotation untouched; Rotate updates degrees cleanly
  const scenCap = gizmoCapabilities(sceneryObj, rig, stage);
  assert.equal(scenCap.translate, true);
  assert.equal(scenCap.rotate, true);
  assert.deepEqual(scenCap.axes, { x: true, y: false, z: true });
  const scenStart = resolveGizmoTarget(sceneryObj, rig, stage);
  const scenMoved = constrainGizmoPose(scenStart, 'translate', { x: 2.24, y: 99, z: -2.56, yawRad: scenStart.yawRad }, rig);
  const scenMoveCommit = commitGizmoPose(rig, stage, scenStart, scenMoved, 'translate');
  assert.equal(scenMoveCommit.rig.props[0].x, 2.2);
  assert.equal(scenMoveCommit.rig.props[0].z, -2.6);
  assert.equal(scenMoveCommit.rig.props[0].rotation, 30);

  const scenRotStart = resolveGizmoTarget(
    linkedSelectionObjects(scenMoveCommit.rig, stage).find(o => o.organizationKey === 'scenery:scenery-1') ?? null,
    scenMoveCommit.rig,
    stage,
  );
  const scenRotated = constrainGizmoPose(scenRotStart, 'rotate', {
    x: scenRotStart.x, y: scenRotStart.y, z: scenRotStart.z, yawRad: scenRotStart.yawRad + (45 * Math.PI) / 180,
  }, scenMoveCommit.rig);
  const scenRotCommit = commitGizmoPose(scenMoveCommit.rig, stage, scenRotStart, scenRotated, 'rotate');
  assert.equal(scenRotCommit.rig.props[0].rotation, 75);

  // UUID layout prop: XZ move works, Rotate disabled, legacy prop untouched
  const propCap = gizmoCapabilities(propObj, rig, stage);
  assert.equal(propCap.translate, true);
  assert.equal(propCap.rotate, false);
  const propStart = resolveGizmoTarget(propObj, rig, spanCommit.stage);
  const propMoved = constrainGizmoPose(propStart, 'translate', { x: 3.14, y: 99, z: 2.24, yawRad: 0 }, rig);
  const propCommit = commitGizmoPose(rig, spanCommit.stage, propStart, propMoved, 'translate');
  assert.equal(propCommit.stage.layout.props[0].x, 3.1);
  assert.equal(propCommit.stage.layout.props[0].z, 2.2);
  assert.equal(propCommit.stage.layout.props[1].id, undefined, 'unrelated legacy prop must NOT get an ID minted');

  // Full v21 schema validation round-trip
  const show = makeShowFile(scenRotCommit.rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id, undefined, undefined, undefined, propCommit.stage);
  const parsed = parseShowFile(JSON.stringify(show));
  assert.ok(parsed.version <= 21);
});

test('single-axis horizontal drag preserves non-grid authored Y and untouched axes on trusses, spans, and models', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const pod = rig.trussPods[0];
  pod.x = 0.25;
  pod.z = 2.15;
  pod.baseY = 7.35;
  pod.motorMinY = 5.35;
  pod.motorMaxY = 9.35;

  const spanId = '11111111-1111-4111-8111-111111111111';
  const model = createStageModel({
    name: 'Floating Rig Prop',
    assetSha256: 'd'.repeat(64),
    bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
    x: 0.15,
    y: 2.35,
    z: -1.45,
    autoGround: false,
  });
  const stage = {
    ...upsertStageModel(rig, undefined, model),
    layout: {
      ...upsertStageModel(rig, undefined, model).layout,
      trusses: [{ id: spanId, name: 'Non-Grid Span', x: -3, z: -1.25, endX: 3, endZ: -1.25, height: 5.45, size: 0.4 }],
    },
  };

  // Truss pod: drag X only -> baseY, motorMinY, motorMaxY, and Z stay bit-for-bit untouched
  const trussObj = linkedSelectionObjects(rig, stage).find(o => o.organizationKey === `truss:${pod.id}`);
  const trussStart = resolveGizmoTarget(trussObj, rig, stage);
  const trussMoved = constrainGizmoPose(trussStart, 'translate', {
    x: trussStart.x + 1.04,
    y: trussStart.y,
    z: trussStart.z,
    yawRad: trussStart.yawRad,
  }, rig);
  assert.equal(trussMoved.x, 1.3);
  assert.equal(trussMoved.y, 7.35);
  assert.equal(trussMoved.z, 2.15);
  const trussCommit = commitGizmoPose(rig, stage, trussStart, trussMoved, 'translate');
  const committedPod = trussCommit.rig.trussPods.find(p => p.id === pod.id);
  assert.equal(committedPod.baseY, 7.35);
  assert.equal(committedPod.motorMinY, 5.35);
  assert.equal(committedPod.motorMaxY, 9.35);
  assert.equal(committedPod.z, 2.15);

  // Span: drag X only -> height 5.45 and Z -1.25 remain untouched
  const spanObj = linkedSelectionObjects(rig, stage).find(o => o.organizationKey === `span:${spanId}`);
  const spanStart = resolveGizmoTarget(spanObj, rig, stage);
  const spanMoved = constrainGizmoPose(spanStart, 'translate', {
    x: spanStart.x + 0.96,
    y: spanStart.y,
    z: spanStart.z,
    yawRad: 0,
  }, rig);
  assert.equal(spanMoved.y, 5.45);
  assert.equal(spanMoved.z, -1.25);
  const spanCommit = commitGizmoPose(rig, stage, spanStart, spanMoved, 'translate');
  assert.equal(spanCommit.stage.layout.trusses[0].height, 5.45);
  assert.equal(spanCommit.stage.layout.trusses[0].z, -1.25);
  assert.equal(spanCommit.stage.layout.trusses[0].endZ, -1.25);

  // Non-autoGround model: drag X only -> authored Y 2.35 and Z -1.45 remain untouched
  const modelObj = linkedSelectionObjects(rig, stage).find(o => o.organizationKey === `model:${model.id}`);
  const modelStart = resolveGizmoTarget(modelObj, rig, stage);
  const modelMoved = constrainGizmoPose(modelStart, 'translate', {
    x: modelStart.x + 1.05,
    y: modelStart.y,
    z: modelStart.z,
    yawRad: modelStart.yawRad,
  }, rig);
  assert.equal(modelMoved.y, 2.35);
  assert.equal(modelMoved.authoredY, 2.35);
  assert.equal(modelMoved.z, -1.45);
  const modelCommit = commitGizmoPose(rig, stage, modelStart, modelMoved, 'translate');
  assert.equal(modelCommit.stage.layout.models[0].y, 2.35);
  assert.equal(modelCommit.stage.layout.models[0].z, -1.45);
});
