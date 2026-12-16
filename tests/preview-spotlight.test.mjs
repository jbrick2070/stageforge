import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { aimSpotlightAxis, createSpotlightPose, pickSpotlightPoint, returnSpotlightToCue, stepSpotlightPose, sweepSpotlight } =
  await compiler.ssrLoadModule('/src/engine/previewSpotlight.ts');
const { PAN_LIMIT, TILT_LIMIT } = await compiler.ssrLoadModule('/src/engine/focusAim.ts');
const { computeVenueBounds } = await compiler.ssrLoadModule('/src/data/venueBounds.ts');
const { castRayToScene } = await compiler.ssrLoadModule('/src/data/sceneRays.ts');

test('Spotlight screen picks are nearest, depth-aware and deterministic inside the CSS hit radius', () => {
  const points = [
    { unitId: 'invalid', x: 100, y: 100, depth: NaN },
    { unitId: 'near-cursor', x: 103, y: 101, depth: 0.45 },
    { unitId: 'near-camera', x: 107, y: 103, depth: -0.3 },
  ];
  assert.equal(pickSpotlightPoint(points, 100, 100), 'near-cursor');
  assert.equal(pickSpotlightPoint(points, 150, 100), null);
  const ties = [
    { unitId: 'last', x: 100, y: 104, depth: 0.4 },
    { unitId: 'B', x: 100, y: 104, depth: 0.2 },
    { unitId: 'A', x: 96, y: 100, depth: 0.2 },
  ];
  assert.equal(pickSpotlightPoint(ties, 100, 100), 'A');
  assert.equal(pickSpotlightPoint(ties.toReversed(), 100, 100), 'A');
});

test('Spotlight ground ray keeps the underlying deck and floor despite a closer LED wall', () => {
  const surfaces = {
    bounds: computeVenueBounds({ venue: 'warehouse', stageWidth: 12, stageDepth: 10 }),
    decks: [{ id: 'deck', name: 'Deck', minX: -6, maxX: 6, minZ: -5, maxZ: 5, y: 1 }],
    walls: [{ id: 'led', label: 'LED', cx: 0, cy: 3, cz: 6, halfW: 4, halfH: 2, nx: 0, ny: 0, nz: 1, ux: 1, uz: 0 }],
  };
  const origin = { x: 0, y: 4, z: 9 };
  const direction = { x: 0, y: -1, z: -2 };
  assert.equal(castRayToScene(origin, direction, surfaces).kind, 'wall');
  const deck = castRayToScene(origin, direction, surfaces, Infinity, true);
  assert.equal(deck.kind, 'deck');
  assert.ok(Math.hypot(deck.point.x, deck.point.y - 1, deck.point.z - 3) < 1e-8);
  assert.equal(castRayToScene(origin, { ...direction, x: 2.4 }, surfaces, Infinity, true).kind, 'floor');
  assert.equal(castRayToScene(origin, { x: 0, y: 1, z: -1 }, surfaces, Infinity, true).kind, 'none');
});

test('Spotlight sweep continues phase through speed changes and stays within native axis travel', () => {
  const pose = createSpotlightPose(1.2, 0.3);
  aimSpotlightAxis(pose, 'pan', 1.2);
  sweepSpotlight(pose, true);
  stepSpotlightPose(pose, 0, 0, 0.1);
  const before = pose.phase;
  pose.speed = 1;
  stepSpotlightPose(pose, 0, 0, 0);
  assert.equal(pose.phase, before);
  stepSpotlightPose(pose, 0, 0, 0.1);
  assert.ok(pose.phase - before > before);
  for (let i = 0; i < 220; i++) {
    stepSpotlightPose(pose, 0, 0, 1 / 60);
    assert.ok(Math.abs(pose.pan - 1.2) <= Math.PI / 6 + 1e-8);
    assert.equal(pose.tilt, 0.3);
  }
  aimSpotlightAxis(pose, 'pan', 100);
  aimSpotlightAxis(pose, 'tilt', -100);
  for (let i = 0; i < 100; i++) {
    stepSpotlightPose(pose, 0, 0, 1 / 60);
    assert.ok(Math.abs(pose.pan) <= PAN_LIMIT);
    assert.ok(Math.abs(pose.tilt) <= TILT_LIMIT);
  }
  assert.equal(aimSpotlightAxis(pose, 'pan', NaN), false);
});

test('Spotlight return completes at 60 Hz even while both cue axes keep moving', () => {
  const pose = createSpotlightPose(0, 0);
  aimSpotlightAxis(pose, 'pan', 0.8);
  aimSpotlightAxis(pose, 'tilt', -0.6);
  stepSpotlightPose(pose, 0, 0, 0.1);
  returnSpotlightToCue(pose, 0, 0);
  const before = pose.pan;
  stepSpotlightPose(pose, 0, 0, 0);
  assert.equal(pose.pan, before);
  for (let i = 1; i <= 36; i++) {
    const pan = 0.65 * Math.sin(i / 9);
    const tilt = 0.55 * (Math.cos(i / 9) - 1);
    stepSpotlightPose(pose, pan, tilt, 1 / 60);
    if (i >= 20) {
      assert.equal(pose.mode, 'cue');
      assert.equal(pose.pan, pan);
      assert.equal(pose.tilt, tilt);
    }
  }
});
