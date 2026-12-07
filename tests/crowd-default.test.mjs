import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { DEFAULT_AUDIENCE_WEIGHTS, crowdShowVersion, defaultAudienceCrowd, resolveCrowdLayout } =
  await compiler.ssrLoadModule('/src/data/crowdPlacement.ts');
const { crowdModel, crowdResourceAdmission } = await compiler.ssrLoadModule('/src/data/crowdModels.ts');
const { STEAMBOAT_MODEL_IDS } = await compiler.ssrLoadModule('/src/data/crowdFilmCast.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { makeShowFile, parseShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');

const withDensity = (rig, crowdDensity) => ({ ...rig, audioRig: { ...rig.audioRig, crowdDensity } });

test('a stage with no crowd of its own gets the characters, and the plain grey figure is not among them', () => {
  // The mix: the person with their own skin and clothes, three original characters, and the sixteen
  // public-domain 1928 figures at about one in seven.
  const ids = DEFAULT_AUDIENCE_WEIGHTS.map(item => item.modelId);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(STEAMBOAT_MODEL_IDS.every(id => ids.includes(id)), true);
  for (const character of ['human-v2', 'fox-v1', 'moth-v1', 'ticket-taker-v1']) {
    assert.equal(ids.includes('stageforge-' + character), true, character);
  }
  assert.equal(ids.includes('stageforge-human-v1'), false, 'no plain grey figure');
  // Every model shares the one packed figure batch. The robot and the alien each need a draw of their own.
  assert.equal(ids.every(id => Boolean(crowdModel(id).packing)), true);
  const total = DEFAULT_AUDIENCE_WEIGHTS.reduce((sum, item) => sum + item.weight, 0);
  const people = DEFAULT_AUDIENCE_WEIGHTS.find(item => item.modelId === 'stageforge-human-v2').weight / total;
  const cast = DEFAULT_AUDIENCE_WEIGHTS.filter(item => STEAMBOAT_MODEL_IDS.includes(item.modelId)).reduce((sum, item) => sum + item.weight, 0) / total;
  assert.ok(people > 0.5 && people < 0.65, 'people are the larger part of the crowd');
  assert.ok(cast > 0.1 && cast < 0.2, 'the film cast is scattered through, not the whole crowd');

  for (const [name, rig] of Object.entries(RIG_TEMPLATES)) {
    // An empty house stays empty.
    assert.equal(defaultAudienceCrowd(withDensity(rig, 0)), undefined, name);
    for (const density of [0.22, 0.85, 1]) {
      const layout = defaultAudienceCrowd(withDensity(rig, density));
      const resolved = resolveCrowdLayout(rig, layout);
      // The head count the density has always meant: up to 300 in a club, up to 680 elsewhere, capped by the room.
      const most = rig.venue === 'club' ? 300 : 680;
      assert.ok(resolved.placements.length <= Math.floor(most * density) + 1, name + ' at ' + density);
      assert.ok(resolved.placements.length >= 1, name);
      assert.equal(layout.zones[0].kind, rig.venue === 'theatre' ? 'seated' : 'standing');
      assert.ok(new Set(resolved.placements.map(person => person.modelId)).size >= 5, name + ' is a mixed crowd');
      // It has to pass the same headroom check as a designed crowd, on every tier including the headset,
      // and it must never cost more draw calls than the plain figures did: one batch of figures and their
      // floor shadows. The headset has no draws to spare once its comfort menu is open.
      for (const tier of ['high', 'low', 'xr']) {
        const cost = crowdResourceAdmission(resolved.placements, tier);
        assert.equal(cost.admitted, true, name + ' ' + tier + ' at ' + density);
        assert.deepEqual([cost.figureBatches, cost.phoneBatches, cost.sceneDraws, cost.arenaDelta.draws, cost.arenaDelta.triangles],
          [1, 0, 2, 0, 0], name + ' ' + tier + ' at ' + density);
        assert.ok(cost.arenaDelta.textures <= 1, name + ' ' + tier);
      }
      assert.equal(resolved.placements.some(person => person.phone), false);
    }
  }
  const arena = resolveCrowdLayout(RIG_TEMPLATES.arena_mainstage, defaultAudienceCrowd(RIG_TEMPLATES.arena_mainstage));
  assert.equal(arena.placements.length, Math.floor(680 * RIG_TEMPLATES.arena_mainstage.audioRig.crowdDensity));
  // The same stage always gets the same audience.
  assert.deepEqual(defaultAudienceCrowd(RIG_TEMPLATES.arena_mainstage), defaultAudienceCrowd(RIG_TEMPLATES.arena_mainstage));
});

test('a standing audience packs the pit in front of the stage instead of thinning out over the floor', () => {
  const place = (rig) => {
    const layout = defaultAudienceCrowd(rig);
    return { rect: layout.zones[0].rect, occupancy: layout.zones[0].occupancy, people: resolveCrowdLayout(rig, layout).placements };
  };
  // An arena floor and a festival field get the same pit, about 33 m wide and 23.5 m deep, however big the house.
  for (const name of ['arena_mainstage', 'festival_mega', 'blank_stage']) {
    const rig = RIG_TEMPLATES[name];
    const { rect, occupancy, people } = place(rig);
    assert.ok(rect.maxX - rect.minX <= 33.001 && rect.maxZ - rect.minZ <= 23.501, name);
    assert.equal(people.every(person => Math.abs(person.x) <= 16.5 && person.z >= rect.minZ && person.z <= rect.maxZ), true, name);
    assert.equal(people.length, Math.floor(680 * rig.audioRig.crowdDensity), name);
    // A lower density thins the same pit. It does not shrink it.
    const thin = place(withDensity(rig, 0.22));
    assert.deepEqual(thin.rect, rect, name);
    assert.ok(thin.occupancy < occupancy, name);
  }
  assert.ok(place(RIG_TEMPLATES.arena_mainstage).occupancy > 0.7);
  assert.ok(place(RIG_TEMPLATES.festival_mega).occupancy > 0.85);
  // The warehouse cannot hold its crowd in the pit, so the floor behind it fills as well.
  const warehouse = place(RIG_TEMPLATES.warehouse_rave);
  assert.equal(warehouse.people.length, Math.floor(680 * RIG_TEMPLATES.warehouse_rave.audioRig.crowdDensity));
  assert.ok(warehouse.rect.maxZ - warehouse.rect.minZ > 23.5);
  // A theatre is its seats.
  assert.equal(place(RIG_TEMPLATES.small_theatre).people.every(person => person.pose === 'seated'), true);
});

test('the default audience is only drawn: a show with no crowd of its own is saved exactly as before', () => {
  const rig = RIG_TEMPLATES.arena_mainstage;
  const saved = makeShowFile(rig, [], INITIAL_SHOW_STATE, null);
  assert.equal('crowd' in saved, false);
  assert.equal(parseShowFile(JSON.stringify(saved)).crowd, undefined);
  // If it were ever stored it would need the newest crowd format, which is why it is not.
  assert.equal(crowdShowVersion(defaultAudienceCrowd(rig)), 14);
});

test('club crowd circles stay on the standing floor and clear both column footprints', () => {
  const radius = 0.47;
  const stock = Object.values(RIG_TEMPLATES).find(rig => rig.venue === 'club');
  for (const stageWidth of [6, 9.5, 14, stock.stageWidth]) {
    const rig = { ...withDensity(stock, 1), stageWidth };
    const halfWidth = Math.max(15, stageWidth + 9) / 2;
    const front = rig.stageDepth / 2;
    const layout = defaultAudienceCrowd(rig);
    const { placements } = resolveCrowdLayout(rig, layout);
    assert.ok(placements.length > 0);
    for (const { x, z } of placements) {
      assert.ok(x - radius >= -halfWidth + 2.4 - 1e-9 && x + radius <= halfWidth - 1 + 1e-9);
      assert.ok(z - radius >= front + 0.9 - 1e-9 && z + radius <= front + 12.2 + 1e-9);
      for (const side of [-1, 1]) {
        const dx = Math.max(0, Math.abs(x - side * (halfWidth - 2.6)) - 0.25);
        const dz = Math.max(0, Math.abs(z - (front + 7)) - 0.25);
        assert.ok(Math.hypot(dx, dz) >= radius - 1e-9, 'clear the column square');
      }
    }
  }
});

test('standing crowd starts behind the barricade across supported stage depths', () => {
  const stock = [RIG_TEMPLATES.arena_mainstage, RIG_TEMPLATES.warehouse_rave, RIG_TEMPLATES.festival_mega];
  for (const template of stock) {
    for (let stageDepth = 6; stageDepth <= 16; stageDepth += 0.25) {
      const rig = { ...withDensity(template, 1), stageDepth };
      const layout = defaultAudienceCrowd(rig);
      const { placements } = resolveCrowdLayout(rig, layout);
      assert.ok(placements.length > 0);
      const firstZ = Math.min(...placements.map(person => person.z));
      assert.ok(firstZ >= stageDepth / 2 + 2.4 + 0.6, rig.venue + ' at ' + stageDepth);
      assert.ok(firstZ - 0.47 >= stageDepth / 2 + 2.625 - 1e-9, rig.venue + ' at ' + stageDepth);
    }
  }
});

test('concert venues with no floor behind the barricade return no default crowd', () => {
  for (const [template, depths] of [
    [RIG_TEMPLATES.warehouse_rave, [63.75, 64, 68]],
    [RIG_TEMPLATES.arena_mainstage, [95.75, 96, 100]],
  ]) {
    for (const stageDepth of depths) {
      assert.equal(defaultAudienceCrowd({ ...withDensity(template, 1), stageDepth }), undefined,
        template.venue + ' at ' + stageDepth);
    }
  }
});

test('a shallow audience floor reserves the nearest legal XR floor landing', async () => {
  const { deriveAudienceViewpoints } = await compiler.ssrLoadModule('/src/xr/audienceExperience.ts');
  const rig = { ...withDensity(RIG_TEMPLATES.warehouse_rave, 1), stageDepth: 58 };
  const layout = defaultAudienceCrowd(rig);
  const { placements } = resolveCrowdLayout(rig, layout);
  const obstacles = placements.map(({ x, y, z, modelId, pose }) => {
    const { clearanceRadiusM, maxHeightM } = crowdModel(modelId).poses[pose];
    return { x, y, z, radius: clearanceRadiusM, height: maxHeightM };
  });
  assert.ok(placements.length > 0);
  const floor = deriveAudienceViewpoints(rig, undefined, obstacles).find(view => view.id === 'floor');
  assert.equal(floor.blocked, undefined);
  assert.equal(floor.z, 31.875);
  const exclusion = layout.exclusions.find(({ id }) => id === 'xr-floor');
  assert.equal(exclusion.rect.minZ, floor.z - 0.25);
  assert.equal(exclusion.rect.maxZ, floor.z + 0.25);
});

test('unchanged rig geometry skips the default audience lookup', async () => {
  const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
  const rig = RIG_TEMPLATES.arena_mainstage;
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    currentRig: rig,
    geometryKey: JSON.stringify([null, null]),
    geometrySource: rig,
    geometryCache: { rig },
    syncScreenPlayback() {},
    syncScenery() {},
    defaultAudience() { assert.fail('a no-op must skip the default audience lookup'); },
  });
  engine.rebuildRig(rig);
});

test('default audience cache follows venue, dimensions, density and render tier', async () => {
  const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
  const engine = Object.assign(Object.create(StageEngine.prototype), { renderTier: 'high' });
  const initial = RIG_TEMPLATES.arena_mainstage;
  const variants = [
    { ...initial, venue: 'festival' },
    { ...initial, stageWidth: initial.stageWidth + 1 },
    { ...initial, stageDepth: initial.stageDepth + 1 },
    withDensity(initial, 0.25),
  ];
  for (const rig of variants) {
    const previous = engine.defaultAudience(initial);
    assert.ok(previous.placements.length);
    const next = engine.defaultAudience(rig);
    assert.ok(next.placements.length);
    assert.notEqual(next, previous);
    assert.equal(engine.defaultAudience({ ...rig, audioRig: { ...rig.audioRig } }), next);
  }
  const high = engine.defaultAudience(initial);
  engine.renderTier = 'low';
  const low = engine.defaultAudience(initial);
  assert.notEqual(low, high);
  assert.equal(engine.defaultAudience(initial), low);
  assert.equal(engine.defaultAudience(withDensity(initial, 0)), undefined);
});

test('packed default crowds leave stage-front and floor landings clear for each stock rig', async () => {
  const { deriveAudienceViewpoints } = await compiler.ssrLoadModule('/src/xr/audienceExperience.ts');
  for (const [name, stock] of Object.entries(RIG_TEMPLATES)) {
    const rig = withDensity(stock, 1);
    const { placements } = resolveCrowdLayout(rig, defaultAudienceCrowd(rig));
    const obstacles = placements.map(({ x, y, z, modelId, pose }) => {
      const { clearanceRadiusM, maxHeightM } = crowdModel(modelId).poses[pose];
      return { x, y, z, radius: clearanceRadiusM, height: maxHeightM };
    });
    const emptyViews = deriveAudienceViewpoints(rig);
    const views = deriveAudienceViewpoints(rig, undefined, obstacles);
    for (const [index, view] of views.slice(0, 2).entries()) {
      assert.equal(view.blocked, undefined, name + ' ' + view.id);
      assert.deepEqual(view, emptyViews[index], name + ' keeps the preferred ' + view.id + ' landing');
    }
  }
});
