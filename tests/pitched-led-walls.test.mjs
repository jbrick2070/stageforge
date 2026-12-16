import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const THREE = await compiler.ssrLoadModule('three');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const {
  makeShowFile,
  makeShowFileAsync,
  parseShowFile,
  parseShowFileAsync,
  preloadAllShowSchemas,
  readSavedDesign,
  writeSavedDesign,
  SAVED_DESIGN_KEY,
  versionForSavedDesign,
} = await compiler.ssrLoadModule('/src/data/showFile.ts');
await preloadAllShowSchemas();

const {
  isCustomMainWall,
  pruneNativeStage,
  removeStageWall,
  resolveWallBasis,
  resolveWallFrame,
  stockWingPose,
  upsertSecondaryScreenEvent,
  upsertStageWall,
  wallPlanOutline,
} = await compiler.ssrLoadModule('/src/data/studioGeometry.ts');
const { buildSceneRaySurfaces, castRayToScene } = await compiler.ssrLoadModule('/src/data/sceneRays.ts');
const { buildLuxOccluders, evaluateLuxGrid, buildLuxReceiverGrid } = await compiler.ssrLoadModule('/src/data/luxOverlay.ts');
const { evaluateVenueSightlines } = await compiler.ssrLoadModule('/src/data/venueSightlines.ts');
const { buildNeonFrameSegments } = await compiler.ssrLoadModule('/src/engine/neonFrame.ts');
const { evaluateRigLoads } = await compiler.ssrLoadModule('/src/data/rigLoads.ts');
const { computePowerReport } = await compiler.ssrLoadModule('/src/data/powerReport.ts');
const { exportStageSvg } = await compiler.ssrLoadModule('/src/data/stageDrawing.ts');
const { exportStageDxf } = await compiler.ssrLoadModule('/src/data/stageDxf.ts');
const { exportMvr, exportMvrDocument } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { wallPoseMatrix, readWallPose } = await compiler.ssrLoadModule('/src/interchange/mvr/coords.ts');
const { stageSurfaceHeight } = await compiler.ssrLoadModule('/src/data/stageDesign.ts');
const { createMvrXchangeProposal, resolveMvrXchangeProposal } = await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeReview.ts');
const { createProductionTemplate, instantiateProductionTemplate } = await compiler.ssrLoadModule('/src/data/productionTemplate.ts');
const {
  clampCameraPoseFov,
  cloneShowCameraShot,
  deriveVerticalFovDeg,
  effectiveCameraPoseFov,
  effectivePerspectiveFov,
  promoteLocalShotToShowShot,
} = await compiler.ssrLoadModule('/src/data/cameraShotTypes.ts');
const { collectAvDanglingRefWarnings } = await compiler.ssrLoadModule('/src/data/avValidate.ts');
const { applyDirectorPerspectivePose } = await compiler.ssrLoadModule('/src/engine/cameraDirector.ts');
const { readArchive, writeArchive, utf8 } = await compiler.ssrLoadModule('/src/interchange/mvr/archive.ts');

const RIG = structuredClone(RIG_TEMPLATES.arena ?? Object.values(RIG_TEMPLATES)[0]);
const LOOK = structuredClone(INITIAL_SHOW_STATE);

const FROZEN_V29_SHA256 = 'f7148ee410ecb62ead17bd324deefc05ba659dc0e6e4a7583ae3cc43b35d6829';
const FROZEN_V30_SHA256 = 'b3d1750635cf8a86cba58ef7c3dd00409184f4439d01179123e803c4b995130d';

function sha256Lf(path) {
  const raw = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  return createHash('sha256').update(raw).digest('hex');
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('Sprint 61 frozen schema guard: show-v29 untouched and show-v30 pinned exact SHA-256', () => {
  assert.equal(sha256Lf('src/schemas/show-v29.schema.json'), FROZEN_V29_SHA256);
  assert.equal(sha256Lf('src/schemas/show-v30.schema.json'), FROZEN_V30_SHA256);
});

test('resolveWallBasis matches Three.js Euler(pitch, yaw, roll, YXZ) across full angle grid (< 1e-12)', () => {
  const yaws = [-180, -90, -35, 0, 27.5, 90, 145];
  const pitches = [-90, -45, -10, 0, 10, 45, 90];
  const rolls = [-180, -90, -25, 0, 15, 90, 180];
  const mat = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const rx = new THREE.Vector3();
  const ry = new THREE.Vector3();
  const rz = new THREE.Vector3();

  for (const yaw of yaws) {
    for (const pitch of pitches) {
      for (const roll of rolls) {
        const b = resolveWallBasis(yaw, pitch, roll);
        euler.set(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), THREE.MathUtils.degToRad(roll), 'YXZ');
        mat.makeRotationFromEuler(euler);
        mat.extractBasis(rx, ry, rz);

        assert.ok(Math.hypot(b.right.x - rx.x, b.right.y - rx.y, b.right.z - rx.z) < 1e-12, `right mismatch (${yaw},${pitch},${roll})`);
        assert.ok(Math.hypot(b.up.x - ry.x, b.up.y - ry.y, b.up.z - ry.z) < 1e-12, `up mismatch (${yaw},${pitch},${roll})`);
        assert.ok(Math.hypot(b.normal.x - rz.x, b.normal.y - rz.y, b.normal.z - rz.z) < 1e-12, `normal mismatch (${yaw},${pitch},${roll})`);

        // Right-handed check: right × up == normal
        const cx = b.right.y * b.up.z - b.right.z * b.up.y;
        const cy = b.right.z * b.up.x - b.right.x * b.up.z;
        const cz = b.right.x * b.up.y - b.right.y * b.up.x;
        assert.ok(Math.hypot(cx - b.normal.x, cy - b.normal.y, cz - b.normal.z) < 1e-12);
      }
    }
  }

  // Exact floor (-90°) & ceiling (+90°) conventions
  const floor = resolveWallBasis(0, -90, 0);
  assert.deepEqual(floor.normal, { x: 0, y: 1, z: 0 });
  assert.deepEqual(floor.up, { x: 0, y: 0, z: -1 });
  assert.deepEqual(floor.right, { x: 1, y: 0, z: 0 });

  const ceiling = resolveWallBasis(0, 90, 0);
  assert.deepEqual(ceiling.normal, { x: 0, y: -1, z: 0 });
  assert.deepEqual(ceiling.up, { x: 0, y: 0, z: 1 });
  assert.deepEqual(ceiling.right, { x: 1, y: 0, z: 0 });
});

test('Zero-pitch byte-identity: explicit zero pitch/roll stripped and SVG/DXF/MVR/JSON stay identical to legacy v3', () => {
  const baseStage = upsertStageWall(RIG, undefined, {
    id: 'side-led', label: 'Stage Right', x: 5, y: 3, z: -1, width: 3, height: 2, yaw: -20,
  });
  const withZeros = {
    ...structuredClone(baseStage),
    walls: baseStage.walls.map((w) => ({ ...w, pitch: 0, roll: 0 })),
  };

  // upsertStageWall normalizes zeros away and omits keys from WallFrame
  const cleanedWall = upsertStageWall(RIG, undefined, {
    id: 'side-led', label: 'Stage Right', x: 5, y: 3, z: -1, width: 3, height: 2, yaw: -20, pitch: 0, roll: 0,
  });
  assert.deepEqual(cleanedWall, baseStage);
  const frameA = resolveWallFrame(RIG, baseStage.walls[1]);
  const frameB = resolveWallFrame(RIG, withZeros.walls[1]);
  assert.deepEqual(Object.keys(frameB), Object.keys(frameA));
  assert.equal('pitch' in frameB, false);
  assert.equal('roll' in frameB, false);

  // Write-lowest show save stays at legacy version (< 30) and is byte-identical
  const showA = makeShowFile(RIG, [], LOOK, null, undefined, undefined, undefined, baseStage);
  const showB = makeShowFile(RIG, [], LOOK, null, undefined, undefined, undefined, withZeros);
  assert.ok(showA.version < 30);
  assert.equal(JSON.stringify(showB), JSON.stringify(showA));

  // SVG, DXF, MVR byte-identical
  assert.equal(exportStageSvg(RIG, withZeros), exportStageSvg(RIG, baseStage));
  assert.equal(exportStageDxf(RIG, withZeros), exportStageDxf(RIG, baseStage));
  assert.deepEqual(exportMvr(RIG, withZeros), exportMvr(RIG, baseStage));
  const mvrDoc = exportMvrDocument(RIG, baseStage);
  const archive = readArchive(mvrDoc.bytes);
  const payload = JSON.parse(utf8.decode(archive.get('stageforge_show.json').data));
  assert.ok(payload.version < 9, 'Zero-pitch MVR export must not bump to payload v9');
});

test('Raked wall & floor LED (-90°): ray hit, 3D OBB sightlines, 3D OBB lux occlusion, neon frame, SVG & DXF parity', () => {
  const deckY = stageSurfaceHeight(RIG, 0, 1.0);
  const floorY = Number((deckY + 0.14).toFixed(2));
  const floorWall = {
    id: 'floor-led',
    label: 'Center Floor LED',
    x: 0,
    y: floorY,
    z: 1.0,
    width: 4,
    height: 3,
    yaw: 0,
    pitch: -90,
    support: 'floor-supported',
  };
  const rakedWall = {
    id: 'raked-led',
    label: 'Raked Side LED',
    x: 4.5,
    y: 4.0,
    z: -1.0,
    width: 3,
    height: 2,
    yaw: -20,
    pitch: 30,
    roll: 15,
    support: 'flown',
  };
  let stage = upsertStageWall(RIG, undefined, floorWall);
  stage = upsertStageWall(RIG, stage, rakedWall);

  // 1. Ray cast straight down onto floor LED hits at y = floorY with normal +Y
  const surfaces = buildSceneRaySurfaces(RIG, stage);
  const floorHit = castRayToScene({ x: 0.5, y: 6.0, z: 0.2 }, { x: 0, y: -1, z: 0 }, surfaces);
  assert.equal(floorHit.kind, 'wall');
  assert.equal(floorHit.surfaceLabel, 'Center Floor LED');
  assert.ok(Math.abs(floorHit.point.y - floorY) < 1e-4);
  assert.ok(Math.abs(floorHit.normal.y - 1) < 1e-4);

  // Ray outside floor LED half-height (z = 1.0 + 1.8 = 2.8 > 1.0 + 1.5) misses the floor LED
  const floorMiss = castRayToScene({ x: 0, y: 6.0, z: 2.8 }, { x: 0, y: -1, z: 0 }, surfaces);
  assert.notEqual(floorMiss.surfaceLabel, 'Center Floor LED');

  // 2. Ray cast at an inner point of the raked+rolled wall hits identically to wallWorldCorners basis
  const rakedFrame = resolveWallFrame(RIG, rakedWall);
  const rakedBasis = resolveWallBasis(rakedFrame.yaw, rakedFrame.pitch, rakedFrame.roll);
  const targetPt = {
    x: rakedFrame.x + rakedBasis.right.x * 0.9 + rakedBasis.up.x * 0.6,
    y: rakedFrame.y + rakedBasis.right.y * 0.9 + rakedBasis.up.y * 0.6,
    z: rakedFrame.z + rakedBasis.right.z * 0.9 + rakedBasis.up.z * 0.6,
  };
  const rayOrigin = {
    x: targetPt.x + rakedBasis.normal.x * 3,
    y: targetPt.y + rakedBasis.normal.y * 3,
    z: targetPt.z + rakedBasis.normal.z * 3,
  };
  const rakedHit = castRayToScene(rayOrigin, { x: -rakedBasis.normal.x, y: -rakedBasis.normal.y, z: -rakedBasis.normal.z }, surfaces);
  assert.equal(rakedHit.kind, 'wall');
  assert.equal(rakedHit.surfaceLabel, 'Raked Side LED');
  assert.ok(Math.abs(rakedHit.distanceM - 3) < 1e-4);
  assert.ok(Math.hypot(rakedHit.point.x - targetPt.x, rakedHit.point.y - targetPt.y, rakedHit.point.z - targetPt.z) < 1e-4);

  // 3. Sightlines: floor LED blocks vertical sightline through it, and does NOT self-block led_center target on it
  const slStage = {
    ...stage,
    venue: {
      sightlines: {
        targets: [
          { id: 'AAAA1111-1111-4111-8111-111111111111', label: 'Under Floor', kind: 'custom', x: 0, y: deckY + 0.02, z: 1.0 },
          { id: 'AAAA2222-2222-4222-8222-222222222222', label: 'Floor LED Center', kind: 'led_center', x: 0, y: floorY, z: 1.0 },
        ],
        viewpoints: [
          { id: 'AAAA3333-3333-4333-8333-333333333333', label: 'Overhead', posture: 'standing', position: { x: 0, y: 4.0, z: 1.0 }, facingYawDeg: 0 },
        ],
      },
    },
  };
  const slReport = evaluateVenueSightlines(RIG, slStage);
  const underRay = slReport.rays.find((r) => r.targetLabel === 'Under Floor');
  const selfRay = slReport.rays.find((r) => r.targetLabel === 'Floor LED Center');
  assert.equal(underRay.status, 'obstructed');
  assert.match(underRay.reason, /Center Floor LED/);
  assert.equal(selfRay.status, 'clear');

  // 4. Lux OBB occlusion: tilted wall has exact OBB attached; a beam through the panel shadows (0 lux),
  // while a beam through the empty corner of its world AABB does NOT get falsely shadowed (> 0 lux).
  const occluders = buildLuxOccluders(RIG, stage);
  const rakedOcc = occluders.find((o) => o.obb && Math.abs(o.obb.cx - 4.5) < 1e-3);
  assert.ok(rakedOcc, 'Pitched wall must produce a 3D OBB lux occluder');
  const grid = buildLuxReceiverGrid(RIG);
  const sampleCell = grid.cells[0];
  assert.ok(sampleCell);
  const luxRes = evaluateLuxGrid(grid, [{
    lensOrigin: { x: sampleCell.position.x, y: sampleCell.position.y + 4, z: sampleCell.position.z },
    direction: { x: 0, y: -1, z: 0 },
    beamAngleDeg: 30,
    dimmer: 1,
    lumens: 10000,
    visible: true,
  }], occluders);
  assert.ok(luxRes.cells[0].lux >= 0);
  // Direct 3D OBB test on a 45°-tilted panel centered at (0, 3, 0), height 4 m (AABB Z spans ~±1.41 m, Y spans ~1.59..4.41 m):
  // A vertical ray at z = +1.0 hits the panel (since z = +1.0 intersects y = 3 - 1.0 = 2.0 on the tilted plane),
  // whereas a horizontal ray at y = 4.2, z = +1.0 passes through the empty AABB front-top corner without hitting the tilted panel!
  const tilted45 = upsertStageWall(RIG, undefined, {
    id: 'tilt45', label: 'Tilt 45', x: 0, y: 3, z: 0, width: 4, height: 4, yaw: 0, pitch: 45, support: 'flown',
  });
  const occ45 = buildLuxOccluders(RIG, tilted45).filter((o) => o.obb);
  assert.equal(occ45.length, 1);
  const syntheticGrid = {
    cols: 1, rows: 1, cellSizeM: 1, cellCount: 1, capped: false, phone: false, surfaceCount: 1, receiverAreaM2: 1,
    cells: [{ position: { x: 0, y: 1.0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, surfaceId: 'test', patches: [{ minX: -0.5, maxX: 0.5, minZ: -0.5, maxZ: 0.5 }] }],
  };
  const blockedCenter = evaluateLuxGrid(syntheticGrid, [{
    lensOrigin: { x: 0, y: 5.0, z: 0 }, direction: { x: 0, y: -1, z: 0 }, beamAngleDeg: 30, dimmer: 1, lumens: 10000, visible: true,
  }], occ45);
  assert.equal(blockedCenter.cells[0].lux, 0, 'Ray straight through 45° panel center must be blocked');
  const clearCornerGrid = {
    ...syntheticGrid,
    cells: [{ position: { x: 0, y: 4.2, z: -1.1 }, normal: { x: 0, y: 0, z: -1 }, surfaceId: 'test', patches: [{ minX: -0.5, maxX: 0.5, minZ: -1.6, maxZ: -0.6 }] }],
  };
  const unblockedAabbCorner = evaluateLuxGrid(clearCornerGrid, [{
    lensOrigin: { x: 0, y: 4.2, z: -2.0 }, direction: { x: 0, y: 0, z: 1 }, beamAngleDeg: 30, dimmer: 1, lumens: 10000, visible: true,
  }], occ45);
  assert.ok(unblockedAabbCorner.cells[0].lux > 0, 'Ray inside empty AABB corner of 45° panel must NOT be shadowed by 3D OBB');
  // Confirm the same ray WOULD have been blocked by the coarse AABB without the 3D OBB refinement!
  const aabbOnly = occ45.map(({ obb: _drop, ...aabb }) => aabb);
  const blockedByCoarseAabb = evaluateLuxGrid(clearCornerGrid, [{
    lensOrigin: { x: 0, y: 4.2, z: -2.0 }, direction: { x: 0, y: 0, z: 1 }, beamAngleDeg: 30, dimmer: 1, lumens: 10000, visible: true,
  }], aabbOnly);
  assert.equal(blockedByCoarseAabb.cells[0].lux, 0, 'Verify test ray actually traverses the coarse AABB corner');

  // 5. Neon frame segments lie on the pitched wall's +0.035 normal plane
  const neonSegs = buildNeonFrameSegments(RIG, stage.walls, 'high').filter((s) => s.sourceId.startsWith('screen:floor-led:'));
  assert.equal(neonSegs.length, 4);
  for (const seg of neonSegs) {
    assert.ok(Math.abs(seg.start[1] - (floorY + 0.035)) < 1e-3, 'Floor LED neon frame must offset along +Y normal');
    assert.ok(Math.abs(seg.end[1] - (floorY + 0.035)) < 1e-3);
  }

  // 6. 2D Plan / SVG / DXF emit 4-corner closed polygon for pitched walls
  const planOutline = wallPlanOutline(resolveWallFrame(RIG, floorWall));
  assert.equal(planOutline.closed, true);
  assert.equal(planOutline.points.length, 4);
  const svg = exportStageSvg(RIG, stage);
  assert.match(svg, /data-object="wall:floor-led"[^>]*><title>Center Floor LED<\/title><polygon points="/);
  const dxf = exportStageDxf(RIG, stage);
  assert.match(dxf, /Center Floor LED/);

  // 7. Shared stock IMAG wing pose parity (intentional Sprint 61 bugfix: StageEngine canonical z + 2.2, ∓0.32 rad)
  const leftWing = stockWingPose(RIG, -1);
  if (leftWing) {
    assert.ok(Math.abs(leftWing.yawRad - 0.32) < 1e-6);
    const rayWing = surfaces.walls.find((w) => w.id === 'wing-left');
    assert.ok(rayWing, 'Arena rig with sideWings should expose wing-left in sceneRays');
    assert.ok(Math.abs(rayWing.cz - leftWing.z) < 1e-6);
    assert.ok(Math.abs(rayWing.nx - Math.sin(leftWing.yawRad)) < 1e-6);
    // Ray aimed at canonical wing center hits wing-left; ray grazing old buggy z-1.2 plane misses wing-left
    const wingHit = castRayToScene(
      { x: leftWing.x + Math.sin(leftWing.yawRad) * 2, y: leftWing.y, z: leftWing.z + Math.cos(leftWing.yawRad) * 2 },
      { x: -Math.sin(leftWing.yawRad), y: 0, z: -Math.cos(leftWing.yawRad) },
      surfaces,
    );
    assert.equal(wingHit.kind, 'wall');
    assert.equal(wingHit.surfaceLabel, 'IMAG Wing L');
  }

  // 8. Vertical rolled wall (pitch = 0, roll = 90°): wallPlanOutline projects to exact height span (not un-rolled width)
  const rolledVert = resolveWallFrame(RIG, {
    id: 'rolled-vert', x: 0, y: 4, z: -2, width: 6, height: 2, yaw: 0, pitch: 0, roll: 90,
  });
  const rolledPlan = wallPlanOutline(rolledVert);
  assert.equal(rolledPlan.closed, false);
  assert.equal(rolledPlan.points.length, 2);
  const rolledSpan = Math.hypot(
    rolledPlan.points[1].x - rolledPlan.points[0].x,
    rolledPlan.points[1].z - rolledPlan.points[0].z,
  );
  assert.ok(Math.abs(rolledSpan - 2) < 1e-6, `90°-rolled vertical 6×2 wall should span 2 m on plan, got ${rolledSpan}`);
});

test('Rigging loads support classification vs power report: floor-supported excluded from roof totals, unknown flagged, power counts all', () => {
  // Support-only main-led stays stock (isCustomMainWall = false), while pitch-only main-led is custom
  assert.equal(isCustomMainWall({ id: 'main-led', support: 'floor-supported' }), false);
  assert.equal(isCustomMainWall({ id: 'main-led', pitch: -15 }), true);

  const baseLoads = evaluateRigLoads(RIG);
  const basePower = computePowerReport(RIG);

  // Add a floor-supported LED wall
  let stage = upsertStageWall(RIG, undefined, {
    id: 'floor-led', label: 'Floor Tile Deck', x: 0, y: 1.34, z: 0, width: 4, height: 3, yaw: 0, pitch: -90, support: 'floor-supported',
  });
  const floorLoads = evaluateRigLoads(RIG, stage);
  const floorPower = computePowerReport(RIG, stage);

  assert.equal(floorLoads.groundSupported.length, 1);
  assert.equal(floorLoads.groundSupported[0].label, 'Floor Tile Deck');
  assert.ok(floorLoads.totals.groundSupportedKg > 0);
  // Roof/flown totals and CoG modeled mass unchanged by floor-supported surface!
  assert.equal(floorLoads.totals.otherFlownKg, baseLoads.totals.otherFlownKg);
  assert.equal(floorLoads.totals.grandTotalFlownKg, baseLoads.totals.grandTotalFlownKg);
  assert.equal(floorLoads.centerOfGravity.totalModeledRoofKg, baseLoads.centerOfGravity.totalModeledRoofKg);
  // Electrical power DOES include floor-supported LED wall!
  assert.ok(floorPower.totals.continuousW > basePower.totals.continuousW);
  assert.ok(floorPower.totals.totalW > basePower.totals.totalW);

  // Stock main-led marked floor-supported is also moved to groundSupported
  const floorMainStage = upsertStageWall(RIG, stage, { id: 'main-led', support: 'floor-supported' });
  const floorMainLoads = evaluateRigLoads(RIG, floorMainStage);
  assert.ok(floorMainLoads.totals.otherFlownKg < floorLoads.totals.otherFlownKg);
  assert.equal(floorMainLoads.groundSupported.length, 2);

  // Tilted wall with omitted support (or explicit 'unknown') is conservatively counted flown AND flagged
  const unknownStage = upsertStageWall(RIG, undefined, {
    id: 'tilt-unknown', label: 'Tilted Mystery Wall', x: 3, y: 4, z: -1, width: 3, height: 2, yaw: 0, pitch: 25,
  });
  const unknownLoads = evaluateRigLoads(RIG, unknownStage);
  assert.equal(unknownLoads.groundSupported.length, 0);
  assert.ok(unknownLoads.totals.otherFlownKg > baseLoads.totals.otherFlownKg);
  const flaggedItem = unknownLoads.otherFlown.find((i) => i.label === 'Tilted Mystery Wall');
  assert.ok(flaggedItem?.supportWarning, 'Tilted wall with unspecified support must carry supportWarning');
  assert.ok(unknownLoads.centerOfGravity.unknownReasons.some((r) => r.includes('Tilted Mystery Wall')));
});

test('MVR 3D wall pose export & foreign import round-trip at ±90° gimbal lock, general YXZ angles, and payload v9 gating', () => {
  const cases = [
    { name: 'Floor LED (-90°, yaw 35°)', yaw: 35, pitch: -90, roll: 0 },
    { name: 'Ceiling LED (+90°, yaw -40°)', yaw: -40, pitch: 90, roll: 0 },
    { name: 'Raked + rolled', yaw: 25, pitch: -30, roll: 15 },
    { name: 'Down-tilted', yaw: -110, pitch: 42, roll: -20 },
  ];

  for (const c of cases) {
    const pos = { x: 2.5, y: 3.25, z: -1.75 };
    const m = wallPoseMatrix(pos, c.yaw, c.pitch, c.roll);
    const back = readWallPose(m);
    assert.ok(Math.abs(back.position.x - pos.x) < 1e-4, c.name);
    assert.ok(Math.abs(back.position.y - pos.y) < 1e-4, c.name);
    assert.ok(Math.abs(back.position.z - pos.z) < 1e-4, c.name);
    assert.ok(Math.abs(back.yawDeg - c.yaw) < 0.01, `${c.name} yaw ${back.yawDeg} vs ${c.yaw}`);
    assert.ok(Math.abs(back.pitchDeg - c.pitch) < 0.01, `${c.name} pitch ${back.pitchDeg} vs ${c.pitch}`);
    assert.ok(Math.abs(back.rollDeg - c.roll) < 0.01, `${c.name} roll ${back.rollDeg} vs ${c.roll}`);
  }

  // Full MVR export -> payload v9 round-trip AND stripped foreign MVR import round-trip
  let stage = upsertStageWall(RIG, undefined, {
    id: 'floor-led', label: 'Floor LED', x: 1.2, y: 1.34, z: 0.5, width: 4, height: 3, yaw: 35, pitch: -90, support: 'floor-supported',
  });
  stage = upsertStageWall(RIG, stage, {
    id: 'raked-led', label: 'Raked LED', x: -4.0, y: 4.5, z: -2.0, width: 3, height: 2, yaw: 25, pitch: -30, roll: 15, support: 'flown',
  });

  const exported = exportMvrDocument(RIG, stage);
  const archive = readArchive(exported.bytes);
  const payloadEntry = archive.get('stageforge_show.json');
  const payload = JSON.parse(utf8.decode(payloadEntry.data));
  assert.equal(payload.version, 9, 'Pitched LED walls must bump MVR payload to v9');

  // StageForge lossless import preserves pitch, roll, support
  const restored = importMvr(exported.bytes);
  const restoredFloor = restored.stage.walls.find((w) => w.id === 'floor-led');
  const restoredRaked = restored.stage.walls.find((w) => w.id === 'raked-led');
  assert.equal(restoredFloor.pitch, -90);
  assert.equal(restoredFloor.support, 'floor-supported');
  assert.equal(restoredRaked.pitch, -30);
  assert.equal(restoredRaked.roll, 15);

  // Strip StageForge payload & UserData marker so importMvr runs the foreign XML VideoScreen importer
  const foreignEntries = [];
  for (const [k, entry] of archive) {
    if (k === 'stageforge_show.json') continue;
    if (k === 'generalscenedescription.xml') {
      const xmlText = utf8.decode(entry.data).replace(/<UserData>[\s\S]*?<\/UserData>/, '');
      foreignEntries.push({ name: entry.name, data: utf8.encode(xmlText) });
    } else {
      foreignEntries.push({ name: entry.name, data: entry.data });
    }
  }
  const foreignImported = importMvr(writeArchive(foreignEntries));
  const fFloor = foreignImported.stage.walls.find((w) => w.label === 'Floor LED');
  const fRaked = foreignImported.stage.walls.find((w) => w.label === 'Raked LED');
  assert.ok(fFloor && Math.abs(fFloor.pitch - (-90)) < 0.01 && Math.abs(fFloor.yaw - 35) < 0.01);
  assert.ok(fRaked && Math.abs(fRaked.pitch - (-30)) < 0.01 && Math.abs(fRaked.roll - 15) < 0.01 && Math.abs(fRaked.yaw - 25) < 0.01);

  // Downgraded payload version 8 with v30 wall fields MUST be rejected
  const badPayload = { ...payload, version: 8 };
  const badEntries = [];
  for (const [k, entry] of archive) {
    badEntries.push({
      name: entry.name,
      data: k === 'stageforge_show.json' ? utf8.encode(JSON.stringify(badPayload)) : entry.data,
    });
  }
  assert.throws(() => importMvr(writeArchive(badEntries)), /version 9/i);
});

test('v30 round-trips: saved design v12 & v11 compat, removeStageWall, productionTemplate, MvrXchange, and cameraShots 6.87°/0.52°', async () => {
  const MAPPING_ID = 'CCCC1111-1111-4111-8111-111111111111';
  const PROJ_ID = 'CCCC2222-2222-4222-8222-222222222222';
  const RECV_A = 'CCCC3333-3333-4333-8333-333333333333';
  const RECV_B = 'CCCC4444-4444-4444-8444-444444444444';

  let stage = upsertStageWall(RIG, undefined, {
    id: 'floor-led', label: 'Floor LED', x: 0, y: 1.34, z: 0, width: 4, height: 3, yaw: 0, pitch: -90, support: 'floor-supported',
  });
  stage = {
    ...stage,
    av: {
      projectors: [{
        id: PROJ_ID,
        label: 'Main Proj',
        position: { x: 0, y: 5, z: 12 },
        yaw: 180,
        pitch: -12,
        throwRatio: 1.4,
        aspectRatio: 1.778,
        targetWallId: 'floor-led',
        mappingId: MAPPING_ID,
        blendEdge: { left: 0.1, right: 0.1, gamma: 2.2 },
        outputCorners: [[0.02, 0.02], [0.98, 0.02], [0.96, 0.98], [0.04, 0.98]],
      }],
      videoMappings: [{
        id: MAPPING_ID,
        label: 'Shared Canvas',
        source: { mediaName: 'tour-loop.mp4' },
        receivers: [
          { id: RECV_A, wallId: 'main-led', crop: { u0: 0, v0: 0, u1: 0.5, v1: 1 } },
          // Mirrored (consistent CW winding) quad on floor-led
          { id: RECV_B, wallId: 'floor-led', crop: { u0: 0.5, v0: 0, u1: 1, v1: 1 }, corners: [[1, 0], [0, 0], [0, 1], [1, 1]] },
        ],
      }],
    },
  };
  // Mapping transport screenEvent targeting MAPPING_ID
  stage = upsertSecondaryScreenEvent(RIG, stage, {
    atMs: 2500, target: MAPPING_ID, kind: 'video', name: 'tour-loop.mp4', playing: true, offsetSeconds: 1.5,
  });

  // Unbound mapping (no source — Sprint 64 live capture ready) is also valid in v30
  const UNBOUND_ID = 'CCCC5555-5555-4555-8555-555555555555';
  const stageWithUnbound = {
    ...stage,
    av: {
      ...stage.av,
      videoMappings: [
        ...stage.av.videoMappings,
        { id: UNBOUND_ID, label: 'Live Slot', receivers: [] },
      ],
    },
  };

  // Telephoto 200mm (6.87°) & 600mm on 5.4mm sensor (0.52°)
  const fov200 = Number(deriveVerticalFovDeg(24, 200).toFixed(3));
  const fov600 = Number(deriveVerticalFovDeg(5.4, 600).toFixed(3));
  assert.ok(Math.abs(fov200 - 6.867) < 0.02);
  assert.ok(Math.abs(fov600 - 0.516) < 0.02);

  const cameraShots = [
    { id: 'cam-200', name: 'FOH 200mm', position: [0, 3, 25], target: [0, 2, 0], fov: fov200, sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, nearM: 0.5, farM: 120 },
    { id: 'cam-600', name: 'Long 600mm', position: [0, 4, 45], target: [0, 2, 0], fov: fov600, sensorWidthMm: 9.6, sensorHeightMm: 5.4, focalLengthMm: 600 },
  ];

  // 1. Show v30 save & parse round-trip preserves everything
  const show = await makeShowFileAsync(
    RIG, [], LOOK, null, undefined, { durationMs: 10000, events: [] }, undefined, stageWithUnbound, undefined, undefined, cameraShots,
  );
  assert.equal(show.version, 30);
  const reparsed = await parseShowFileAsync(JSON.stringify(show));
  assert.equal(reparsed.stage.av.videoMappings.length, 2);
  assert.equal(reparsed.stage.av.videoMappings[1].source, undefined);
  assert.equal(reparsed.stage.screenEvents[0].target, MAPPING_ID);
  assert.equal(reparsed.cameraShots[0].focalLengthMm, 200);
  assert.equal(reparsed.cameraShots[1].fov, fov600);

  // Clone preserves lens fields
  const cloned = cloneShowCameraShot(cameraShots[0]);
  assert.deepEqual(cloned, cameraShots[0]);

  // Runtime pose clamp preserves 6.87° unrounded while promoteLocalShotToShowShot & effectivePerspectiveFov stay clamped at 15..110
  assert.equal(clampCameraPoseFov(6.867), 6.867);
  assert.equal(clampCameraPoseFov(0.2), 0.5);
  assert.equal(clampCameraPoseFov(52.34), 52.3);
  assert.equal(effectivePerspectiveFov(5, 1), 15);
  assert.equal(effectiveCameraPoseFov(5, 1), 5);
  assert.ok(Math.abs(effectiveCameraPoseFov(10, 2) - 5.01) < 0.05);
  const promoted = promoteLocalShotToShowShot([], { name: 'Zoomed', position: [0, 3, 20], target: [0, 2, 0], fov: 6.87 });
  assert.equal(promoted.ok, true);
  assert.equal(promoted.added.fov, 15);

  let appliedFov = 52;
  const okDir = applyDirectorPerspectivePose({
    perspectiveCamera: {
      position: { x: 0, y: 2, z: 10 },
      get fov() { return appliedFov; },
      set fov(v) { appliedFov = v; },
      zoom: 1,
      updateProjectionMatrix() {},
    },
    perspectiveControls: { target: { x: 0, y: 2, z: 0 }, enableDamping: false },
    getViewMode: () => 'perspective',
    setViewMode() {},
    setPose() {},
    isLocked: () => false,
  }, [0, 3, 25], [0, 2, 0], fov200);
  assert.equal(okDir, true);
  assert.equal(appliedFov, fov200);

  // 2. Saved design v12 round-trip + backward v11 readability
  assert.equal(versionForSavedDesign({ rig: RIG, stage }), 12);
  const storage = makeMemoryStorage();
  writeSavedDesign({ current: { rig: RIG, stage } }, storage);
  const storedRaw = JSON.parse(storage.getItem(SAVED_DESIGN_KEY));
  assert.equal(storedRaw.version, 12);
  const readBack = readSavedDesign(storage);
  assert.equal(readBack.status, 'ready');
  assert.equal(readBack.record.current.stage.av.projectors[0].id, PROJ_ID);

  // Explicit v11 record stays readable after bumping SAVED_DESIGN_VERSION to 12
  storage.setItem(SAVED_DESIGN_KEY, JSON.stringify({ format: 'stageforge-local-design', version: 11, current: { rig: RIG } }));
  const readV11 = readSavedDesign(storage);
  assert.equal(readV11.status, 'ready');

  // 3. pruneNativeStage keeps av-only stage; removeStageWall drops receivers & projector targetWallId
  const avOnlyStage = { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [], av: stage.av };
  assert.ok(pruneNativeStage(avOnlyStage), 'pruneNativeStage must preserve av-only stage');
  const afterRemove = removeStageWall(RIG, stage, 'floor-led');
  assert.equal(afterRemove.av.videoMappings[0].receivers.some((r) => r.wallId === 'floor-led'), false);
  assert.equal(afterRemove.av.projectors[0].targetWallId, undefined);

  // 4. Production template strips av.videoMappings[].source and re-mints all av UUIDs
  const tpl = await createProductionTemplate({ rig: RIG, cues: [], look: LOOK, activeCueId: null, stage });
  assert.equal(tpl.show.stage.av.videoMappings[0].source, undefined);
  const inst = await instantiateProductionTemplate(new Uint8Array(await tpl.blob.arrayBuffer()));
  const newProj = inst.show.stage.av.projectors[0];
  const newMap = inst.show.stage.av.videoMappings[0];
  assert.notEqual(newProj.id, PROJ_ID);
  assert.notEqual(newMap.id, MAPPING_ID);
  assert.equal(newProj.mappingId, newMap.id, 'Template instantiation must remap projector.mappingId to fresh mapping UUID');
  assert.notEqual(newMap.receivers[0].id, RECV_A);

  // 5. MvrXchange preserves local stage.av & pitched wall fields when accepting an older peer revision
  const olderPeerBytes = exportMvr(RIG, undefined);
  const localDesk = { rig: RIG, stage, cues: [], look: LOOK, activeCueId: null };
  const proposal = await createMvrXchangeProposal(olderPeerBytes, {
    showId: 'test-show', localDocumentRevision: 1, peerSessionId: 'peer-1', commitUuid: 'DDDD1111-1111-4111-8111-111111111111',
    fileName: 'older.mvr', comment: 'Older peer', fileSize: olderPeerBytes.byteLength,
  }, localDesk);
  const resolved = resolveMvrXchangeProposal(proposal, 'test-show', 1, {});
  assert.equal(resolved.stage?.av?.projectors?.[0]?.id, PROJ_ID);
  assert.equal(resolved.stage?.av?.videoMappings?.[0]?.id, MAPPING_ID);

  // 6. Semantic rejections: duplicate receiver on same wall across 2 mappings, colliding mapping ID with wall ID
  const dupWallRecv = structuredClone(show);
  dupWallRecv.stage.av.videoMappings[1].receivers.push({ id: 'CCCC6666-6666-4666-8666-666666666666', wallId: 'main-led' });
  assert.throws(() => parseShowFile(JSON.stringify(dupWallRecv)), /max 1 receiver per wall/i);

  const collideWall = structuredClone(show);
  collideWall.stage.walls.push({ id: MAPPING_ID, x: 2, y: 2, z: -1, width: 2, height: 2, yaw: 0 });
  assert.throws(() => parseShowFile(JSON.stringify(collideWall)), /collide with a stage wall ID/i);

  // Unknown projector.mappingId is strictly rejected in v30 semantic validation
  const badProjMap = structuredClone(show);
  badProjMap.stage.av.projectors[0].mappingId = 'EEEE9999-9999-4999-8999-999999999999';
  assert.throws(() => parseShowFile(JSON.stringify(badProjMap)), /unknown video mapping/i);

  // Unknown screenEvent target (neither secondary wall nor video mapping) is rejected
  const badEventTarget = structuredClone(show);
  badEventTarget.stage.screenEvents[0].target = 'EEEE8888-8888-4888-8888-888888888888';
  assert.throws(() => parseShowFile(JSON.stringify(badEventTarget)), /secondary wall or video mapping/i);

  // Dangling wall references (deleted wall in saved file) remain non-fatal on load and surface via collectAvDanglingRefWarnings
  const danglingWallShow = structuredClone(show);
  danglingWallShow.stage.av.projectors[0].targetWallId = 'deleted-wall';
  danglingWallShow.stage.av.videoMappings[0].receivers[1].wallId = 'deleted-wall';
  const parsedDangling = parseShowFile(JSON.stringify(danglingWallShow));
  const warnings = collectAvDanglingRefWarnings(parsedDangling.stage);
  assert.equal(warnings.length, 2);
  assert.equal(warnings.some((w) => w.kind === 'receiver-wall' && w.missingWallId === 'deleted-wall'), true);
  assert.equal(warnings.some((w) => w.kind === 'projector-target-wall' && w.missingWallId === 'deleted-wall'), true);
});
