import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { checkAudienceViews } = await compiler.ssrLoadModule('/src/components/easyAudienceView.ts');
const { buildRigFromRecipe, EASY_KITS, recipeFromRig } = await compiler.ssrLoadModule('/src/data/easyBuild.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { getPlatforms, stageSurfaceHeight } = await compiler.ssrLoadModule('/src/data/stageDesign.ts');
const { DJ_BOOTH_Z } = await compiler.ssrLoadModule('/src/data/stageEquipment.ts');
const { clubStandingArea, computeVenueBounds } = await compiler.ssrLoadModule('/src/data/venueBounds.ts');
const { buildScenicPiece } = await compiler.ssrLoadModule('/src/engine/scenicProps.ts');
const { deriveAudienceViewpoints } = await compiler.ssrLoadModule('/src/xr/audienceExperience.ts');

function festival(pieces = []) {
  return buildRigFromRecipe({ ...EASY_KITS.festival, v: 2, stage: 'plain', truss: 'straight', widthM: 26,
    heightM: 8, crowd: 0, rows: ['.........'], floor: '.........', name: '', pieces });
}

const hardware = new MeshBasicMaterial();

function check(rig, overrides = {}) {
  const scenery = (rig.props ?? []).map(prop => {
    const piece = buildScenicPiece(prop, hardware);
    piece.root.position.set(prop.x, stageSurfaceHeight(rig, prop.x, prop.z) + 0.003, prop.z);
    piece.root.rotation.y = prop.rotation * Math.PI / 180;
    piece.root.scale.setScalar(prop.scale);
    return piece;
  });
  return checkAudienceViews({ rig, aspect: 1280 / 707, fov: 42, scenery, hidden: new Set(), obstacles: [], ...overrides });
}

test('an actual Arch opening and its quarter turn give different answers at the same Festival eye', () => {
  const open = check(festival([[1, 'a', 0, 400, 45, 0, 0]])).seats;
  const turned = check(festival([[1, 'a', 0, 400, 45, 90, 0]])).seats;
  assert.deepEqual(open['stage-front'].pose, turned['stage-front'].pose);
  assert.equal(open['stage-front'].clear, true);
  assert.equal(turned['stage-front'].clear, false);
  assert.equal(turned.floor.clear, true);
  assert.equal(check(festival([[1, 'm', 0, 400, 100, 0, 0]])).seats['stage-front'].clear, false);
});

test('sightline needs two of five common clear samples and ignores hidden scenery', () => {
  const rig = festival();
  const eye = new Vector3(...check(rig).seats['stage-front'].pose.position);
  const head = new Vector3(0, stageSurfaceHeight(rig, 0, DJ_BOOTH_Z) + 1.66, DJ_BOOTH_Z - 0.56);
  const root = new Group();
  const ancestor = new Group();
  ancestor.add(root);
  for (const [x, y] of [[-0.09, -0.09], [-0.09, 0.09], [0.09, -0.09], [0.09, 0.09]]) {
    const blocker = new Mesh(new PlaneGeometry(0.028, 0.028), hardware);
    blocker.position.copy(eye).lerp(head.clone().add(new Vector3(x, y, 0)), 0.5);
    blocker.rotation.y = Math.PI;
    blocker.layers.set(31);
    root.add(blocker);
  }
  const read = () => check(rig, { scenery: [{ root }] }).seats['stage-front'].clear;
  assert.equal(read(), false, 'one clear diagonal or center does not pass');
  root.children[0].visible = false;
  assert.equal(read(), true, 'two clear rays pass');
  root.children[0].visible = true;
  ancestor.visible = false;
  assert.equal(read(), true, 'a hidden parent excludes its source triangles');
});

test('standing search rejects partial deck overlap and crowd occupation', () => {
  const rig = festival();
  const original = check(rig).seats['stage-front'].pose;
  const [x, , z] = original.position;
  const platform = { id: 'narrow', name: 'Narrow deck', x: x + 0.5, z, width: 0.1, depth: 0.1, height: 0.3 };
  const changed = { ...rig, platforms: [...getPlatforms(rig), platform] };
  const shifted = check(changed).seats['stage-front'];
  assert.notDeepEqual(shifted.pose, original, 'a thin deck inside the footprint still disqualifies a spot');
  assert.deepEqual(check(changed, { hidden: new Set(['deck:narrow']) }).seats['stage-front'].pose, original);

  const crowded = check(rig, { obstacles: [{ x, y: 0, z, radius: 100, height: 3 }] });
  assert.equal(crowded.populated, true);
  assert.deepEqual(Object.values(crowded.seats).filter(Boolean), []);
});

test('scenic instances occlude only at their active world positions', () => {
  const rig = festival();
  const eye = new Vector3(...check(rig).seats['stage-front'].pose.position);
  const head = new Vector3(0, stageSurfaceHeight(rig, 0, DJ_BOOTH_Z) + 1.66, DJ_BOOTH_Z - 0.56);
  const root = new Group();
  root.position.copy(eye).lerp(head, 0.5);
  const material = new MeshBasicMaterial({ depthWrite: false });
  const blocker = new InstancedMesh(new PlaneGeometry(0.4, 0.4), material, 2);
  blocker.setMatrixAt(0, new Matrix4().makeTranslation(10, 0, 0));
  blocker.setMatrixAt(1, new Matrix4());
  root.add(blocker);
  blocker.count = 1;
  assert.equal(check(rig, { scenery: [{ root }] }).seats['stage-front'].clear, true);
  blocker.count = 2;
  assert.equal(check(rig, { scenery: [{ root }] }).seats['stage-front'].clear, false);
});

test('Club poses stay within the usable standing region', () => {
  const rig = buildRigFromRecipe({ ...EASY_KITS.club, crowd: 0 });
  const { floor } = clubStandingArea(computeVenueBounds(rig).halfWidth, rig.stageDepth / 2);
  const { seats } = check(rig);
  assert.ok(seats['stage-front']?.clear);
  for (const seat of Object.values(seats).filter(Boolean)) {
    const [x, y, z] = seat.pose.position;
    assert.equal(y, 1.6);
    assert.ok(x >= floor.minX && x <= floor.maxX && z >= floor.minZ && z <= floor.maxZ);
  }
});

for (const [room, sideMargin] of [['arena', 8.2], ['warehouse', 1.2]]) {
  test(`${room} has a usable audience floor inside its side limits`, () => {
    const rig = buildRigFromRecipe({ ...EASY_KITS.festival, room, stage: 'plain', widthM: 16, heightM: 8, crowd: 0 });
    const { seats } = check(rig);
    assert.ok(seats.floor?.clear);
    assert.ok(seats.foh?.clear);
    const sideLimit = computeVenueBounds(rig).halfWidth - sideMargin;
    for (const seat of Object.values(seats).filter(Boolean)) {
      const [x, y] = seat.pose.position;
      assert.equal(y, 1.6);
      assert.ok(Math.abs(x) + 0.65 <= sideLimit);
    }
  });
}

test('the deep runway blocks the near sightline but leaves a clear, human-height Floor view', () => {
  const rig = festival([[1, 'c', 0, 900, 100, 600, 0]]);
  const { seats } = check(rig);
  assert.equal(seats['stage-front'].clear, false);
  assert.equal(seats.floor.clear, true);
  assert.deepEqual(seats.floor.pose.position, [-2.2, 1.6, 26]);
});

test('Theatre has XR audience viewpoints and cannot enter the Easy Build audience controls', () => {
  const rig = { ...festival(), venue: 'theatre' };
  assert.equal(recipeFromRig(rig, INITIAL_SHOW_STATE), null);
  assert.equal(check(rig), null);
  assert.ok(deriveAudienceViewpoints(rig).some(spot => spot.id === 'floor' && !spot.blocked && !spot.virtualTier));
});

test('invalid lens inputs and non-finite projections cannot produce an audience pose', () => {
  const rig = festival();
  for (const aspect of [NaN, Infinity, 0, -1]) assert.equal(check(rig, { aspect }), null);
  for (const fov of [NaN, Infinity, 0, -1, 180]) assert.equal(check(rig, { fov }), null);
  const result = check(rig, { aspect: Number.MIN_VALUE });
  assert.ok(!result || Object.values(result.seats).every(seat => seat === undefined));
});
