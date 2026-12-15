import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { p2Rehearsal, schema } from './support/p2-rehearsal.mjs';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const load = name => compiler.ssrLoadModule(`/src/data/${name}.ts`);
const { makeShowFile, parseShowFile, parseDesignContent } = await load('showFile');
const { createShowBundle, openShowBundle } = await load('showBundle');
const { addCrowdAssetDigests, makeDefaultCrowd, defaultAudienceCrowd, enableCrowdSettings, resolveCrowdLayout, planCrowdPlacement, theatreSeatAnchors } = await load('crowdPlacement');
const { STEAMBOAT_DEFAULT_PLACEMENT_MODEL_IDS } = await load('crowdFilmCast');
const { CROWD_COSTUME_MODELS, worldwideCrowdWeights } = await load('crowdSettings');
const { CROWD_CHARACTER_IDS, LEGACY_CROWD_CHARACTER_IDS } = await load('crowdCharacterIds');
const { crowdResourceAdmission, crowdModel, CROWD_PLACEMENT_ENVELOPE } = await load('crowdModels');
const { AUDIENCE_FRONT_RAILS, THEATRE_STALLS, clubStandingArea, computeVenueBounds } = await load('venueBounds');
const { detailedVariant } = await load('detailedCrowdModels');
const parse = show => parseShowFile(JSON.stringify(show));
const write = show => makeShowFile(show.rig, show.cues, show.look, show.activeCueId, show.controls,
  show.timeline, show.media, show.stage, show.interchange, show.crowd);
const manifest = JSON.parse(await readFile(new URL('../public/models/humans/manifest.json', import.meta.url)));
const { rig } = p2Rehearsal();

test('v16 crowd settings and a U3 patch round-trip through show, bundle and local design readers', async () => {
  const rehearsal = p2Rehearsal();
  const crowd = enableCrowdSettings(rehearsal.rig);
  crowd.settings.characterWeights = Object.fromEntries(LEGACY_CROWD_CHARACTER_IDS.map(id => [id, id === 'dastar' ? 7 : 1]));
  crowd.settings.phonePercent = 20;
  crowd.settings.costumePercent = 10;
  const show = write({ ...rehearsal, crowd });
  assert.equal(show.version, 16);
  assert.equal(show.$schema, schema(16));
  assert.ok(show.rig.trussPods.flatMap(pod => pod.fixtures).some(group => group.dmxUniverse === 3));
  assert.deepEqual(parse(show), show);
  const bytes = await (await createShowBundle(show, new Map())).arrayBuffer();
  assert.deepEqual((await openShowBundle(new Uint8Array(bytes))).show, show);
  assert.deepEqual(parseDesignContent({ rig: show.rig, crowd: show.crowd }, { schemaVersion: 18, unitOverrideLevel: 0 }).crowd, crowd);
  assert.throws(() => parse({ ...show, $schema: schema(15), version: 15 }), /settings/);
  const u1 = structuredClone(rehearsal);
  for (const group of [...u1.rig.trussPods.flatMap(pod => pod.fixtures), ...u1.rig.floorFx]) group.dmxUniverse = 1;
  assert.equal(write({ ...u1, crowd }).version, 16);
  assert.equal(write(rehearsal).version, 15);
});

test('v1–v15 stay readable without adding settings or changing legacy crowd placement', async () => {
  const example = JSON.parse(await readFile(new URL('../public/examples/amber-walk-on.stageforge.show.json', import.meta.url)));
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [] };
  const modelIds = ['stageforge-human-v1', 'stageforge-alien-v1', 'stageforge-fox-v1',
    'stageforge-moth-v1', 'stageforge-steamboat-1928-pete'];
  for (let version = 1; version <= 15; version++) {
    const legacy = version === 15 ? write(p2Rehearsal()) : { ...example, $schema: schema(version), version };
    if (version === 3) legacy.stage = stage;
    if (version === 4) legacy.interchange = { mvr: { synthetic: ['fixture'] } };
    if (version >= 10 && version <= 14) {
      legacy.crowd = makeDefaultCrowd(legacy.rig);
      legacy.crowd.generatorVersion = version === 10 ? 1 : 2;
      legacy.crowd.zones[0].modelWeights = [{ modelId: modelIds[version - 10], weight: 1 }];
    }
    const reopened = parse(legacy);
    assert.equal(reopened.version, version);
    assert.equal(reopened.crowd?.settings, undefined);
    assert.ok(write(reopened).version <= version);
    if (legacy.crowd) {
      assert.equal(write(reopened).version, version);
      assert.deepEqual(reopened.crowd, legacy.crowd);
      const expected = resolveCrowdLayout(legacy.rig, legacy.crowd);
      assert.deepEqual(resolveCrowdLayout(reopened.rig, write(reopened).crowd), expected);
      assert.ok(expected.placements.every(person => person.modelId === modelIds[version - 10]));
    }
  }
});

test('settings migration is opt-in and starts from the previous headcount, with equal character weights', async () => {
  const populatedRig = { ...rig, audioRig: { ...rig.audioRig, crowdDensity: 0.5 } };
  const prior = defaultAudienceCrowd(populatedRig);
  const expectedCount = resolveCrowdLayout(rig, prior).placed;
  const configured = enableCrowdSettings(populatedRig);
  assert.equal(configured.settings.totalCount, expectedCount);
  assert.deepEqual(configured.settings.characterWeights, worldwideCrowdWeights());
  assert.equal(prior.settings, undefined);
  assert.equal(enableCrowdSettings(rig, configured), configured);
  const deliberate = { id: 'guest', modelId: 'stageforge-human-v1', pose: 'standing',
    position: { x: 1, y: 0, z: rig.stageDepth / 2 + 5 }, yaw: 20 };
  const legacy = await readFile(new URL('../public/examples/amber-walk-on.stageforge.show.json', import.meta.url), 'utf8');
  const explicitOnly = { ...makeDefaultCrowd(rig), zones: [], placements: [deliberate], exclusions: [] };
  const v10 = parse({ ...JSON.parse(legacy), version: 10, $schema: schema(10), crowd: explicitOnly });
  const migrated = enableCrowdSettings(v10.rig, v10.crowd);
  assert.equal(migrated.generatorVersion, 2);
  assert.deepEqual(parse(write({ ...v10, crowd: migrated })).crowd, migrated);
  assert.equal(resolveCrowdLayout(rig, migrated).placed, 1);
  assert.deepEqual(migrated.placements, [deliberate]);
  migrated.settings.characterWeights = Object.fromEntries(CROWD_CHARACTER_IDS.map(id => [id, id === 'hijab' ? 1 : 0]));
  const [guest] = resolveCrowdLayout(rig, migrated).placements;
  assert.match(guest.detailedVariant, /^hijab-(relaxed|attentive)$/);
  assert.deepEqual([guest.x, guest.y, guest.z], [deliberate.position.x, deliberate.position.y, deliberate.position.z]);
  assert.ok(resolveCrowdLayout(rig, { ...migrated, settings: { ...migrated.settings, totalCount: 10 } }).placed > 1);
  const empty = enableCrowdSettings({ ...rig, audioRig: { ...rig.audioRig, crowdDensity: 0 } });
  assert.equal(resolveCrowdLayout(rig, empty).placed, 0);
  assert.ok(empty.zones.length);
});

test('saved density can use the same warehouse floor at every starting density', () => {
  const warehouse = { ...rig, venue: 'warehouse', stageWidth: 16, stageDepth: 9 };
  const layouts = [0, 0.5, 0.9].map(crowdDensity => {
    const venue = { ...warehouse, audioRig: { ...warehouse.audioRig, crowdDensity } };
    const previous = defaultAudienceCrowd(venue);
    const configured = enableCrowdSettings(venue);
    assert.equal(configured.settings.totalCount, previous ? resolveCrowdLayout(venue, previous).placed : 0);
    configured.settings.totalCount = 680;
    return resolveCrowdLayout(venue, configured);
  });
  assert.ok(layouts[0].placed >= 640);
  assert.deepEqual(layouts[1], layouts[0]);
  assert.deepEqual(layouts[2], layouts[0]);
});

test('deliberate characters and the full cast share the configured headcount with generated people', () => {
  const arena = { ...rig, venue: 'arena' };
  const layout = enableCrowdSettings(arena);
  layout.settings.totalCount = 40;
  const baseline = resolveCrowdLayout(arena, layout);
  assert.equal(baseline.placed, 40);
  const anchor = { x: 0, z: arena.stageDepth / 2 + 1 };
  const single = planCrowdPlacement(arena, layout, {
    kind: 'single', modelId: 'stageforge-human-v1', target: { pose: 'standing', ...anchor },
  });
  assert.equal(single.status, 'added', single.message);
  const cast = planCrowdPlacement(arena, single.layout, { kind: 'cast', pose: 'standing', anchor });
  assert.equal(cast.status, 'added', cast.message);
  assert.equal(cast.addedIds.length, STEAMBOAT_DEFAULT_PLACEMENT_MODEL_IDS.length);
  assert.deepEqual(cast.layout.placements[0], single.layout.placements[0]);
  const resolved = resolveCrowdLayout(arena, cast.layout);
  assert.equal(resolved.placed, 40);
  assert.equal(resolved.placements.filter(person => person.source === 'explicit').length, cast.addedIds.length + 1);
  assert.deepEqual(resolveCrowdLayout(arena, structuredClone(cast.layout)), resolved);
  const overlap = planCrowdPlacement(arena, cast.layout, {
    kind: 'single', modelId: 'stageforge-human-v1', target: { pose: 'standing', ...anchor },
  });
  assert.equal(overlap.reason, 'spot-unavailable');

  layout.settings.totalCount = 680;
  assert.equal(resolveCrowdLayout(arena, layout).placed, 680);
  const atCapacity = planCrowdPlacement(arena, layout, {
    kind: 'single', modelId: 'stageforge-human-v1', target: { pose: 'standing', ...anchor },
  });
  assert.equal(atCapacity.status, 'added', atCapacity.message);
  assert.equal(resolveCrowdLayout(arena, atCapacity.layout).placed, 680);
});

test('early v16 saves with a v1 header can place a cast character without upgrade approval', () => {
  const layout = makeDefaultCrowd(rig);
  const anchor = { x: 1, z: rig.stageDepth / 2 + 1 };
  layout.placements.push({ id: 'guest', modelId: 'stageforge-human-v1', yaw: 20,
    pose: 'standing', position: { ...anchor, y: 0 } });
  layout.settings = { ...enableCrowdSettings(rig, layout).settings, totalCount: 0 };
  layout.settings.characterWeights = Object.fromEntries(LEGACY_CROWD_CHARACTER_IDS.map(id => [id, 1]));
  const show = write({ ...p2Rehearsal(), crowd: layout });
  assert.equal(show.version, 16);
  const stored = parse(show).crowd;
  assert.equal(stored.generatorVersion, 1);
  const result = planCrowdPlacement(rig, stored, {
    kind: 'single', modelId: STEAMBOAT_DEFAULT_PLACEMENT_MODEL_IDS[0],
    target: { pose: 'standing', x: anchor.x + 2, z: anchor.z },
  });
  assert.equal(result.status, 'added', result.message);
  assert.equal(result.upgradedFromV1, false);
  assert.equal(result.layout.generatorVersion, 2);
  assert.deepEqual(result.layout.placements[0], layout.placements[0]);
});

test('v26 seated custom references remain readable without changing the built-in seat', () => {
  const theatre = { ...rig, venue: 'theatre', stageWidth: 12, stageDepth: 7 };
  const layout = { ...makeDefaultCrowd(theatre), zones: [] };
  const seat = theatreSeatAnchors(theatre).find(anchor => anchor.row === 3 && Math.abs(anchor.x) < 1);
  const target = { pose: 'seated', seatId: seat.id };
  const modelId = 'stageforge-human-v1';
  const customPerson = { assetSha256: '1'.repeat(64), farAssetSha256: '2'.repeat(64) };
  const request = { kind: 'single', modelId, target };
  const blocked = planCrowdPlacement(theatre, layout, { ...request, customPerson });
  assert.equal(blocked.reason, 'invalid-target');

  const builtIn = planCrowdPlacement(theatre, layout, request);
  assert.equal(builtIn.status, 'added', builtIn.message);
  const saved = { ...builtIn.layout, placements: [{ ...builtIn.layout.placements[0], customPerson }] };
  const show = parse(write({ ...p2Rehearsal(), rig: theatre, crowd: saved }));
  assert.equal(show.version, 26);
  assert.deepEqual(show.crowd, saved);
  assert.deepEqual(resolveCrowdLayout(theatre, show.crowd), resolveCrowdLayout(theatre, builtIn.layout));
  assert.deepEqual([...addCrowdAssetDigests(new Set(), show.crowd)], Object.values(customPerson));
  assert.equal(addCrowdAssetDigests(new Set(), show.crowd, 'standing').size, 0);
});

test('legacy standing theatre zones migrate with valid shares and keep a standing audience', () => {
  const theatre = { ...rig, venue: 'theatre', stageWidth: 12, stageDepth: 7 };
  const front = theatre.stageDepth / 2;
  const layout = makeDefaultCrowd(theatre);
  layout.zones[0] = { ...layout.zones[0], kind: 'standing', occupancy: 0.5,
    rect: { minX: -7, maxX: 7, minZ: front + 4, maxZ: front + 8 } };
  const before = resolveCrowdLayout(theatre, layout);
  assert.ok(before.placements.some(person => person.phone));
  const migrated = enableCrowdSettings(theatre, layout);
  assert.deepEqual(migrated.zones, layout.zones);
  assert.equal(migrated.settings.totalCount, before.placed);
  assert.equal(migrated.settings.seatedPercent, 0);
  assert.ok(migrated.settings.phonePercent > 0);
  const reopened = parse(write({ ...p2Rehearsal(), rig: theatre, crowd: migrated }));
  const after = resolveCrowdLayout(theatre, reopened.crowd);
  assert.equal(after.placed, before.placed);
  assert.ok(after.placements.every(person => person.pose === 'standing'));
  assert.ok(after.placements.some(person => person.phone));
});

test('headcount, roles and character picks are deterministic and respect seats, venue limits and the costume pool', () => {
  const weights = Object.fromEntries(CROWD_CHARACTER_IDS.map(id => [id, id === 'dastar' ? 1 : 0]));
  const arena = { ...rig, venue: 'arena' };
  const configured = enableCrowdSettings(arena);
  const crowd = { ...configured, settings: {
    ...configured.settings, totalCount: 160, phonePercent: 25, costumePercent: 25, characterWeights: weights,
  } };
  const expected = resolveCrowdLayout(arena, crowd);
  assert.equal(expected.placed, 160);
  assert.deepEqual(resolveCrowdLayout(arena, structuredClone(crowd)), expected);
  assert.notDeepEqual(resolveCrowdLayout(arena, { ...crowd, seed: crowd.seed + 1 }), expected);
  assert.equal(expected.placements.filter(person => person.phone).length, 40);
  const costumes = expected.placements.filter(person => CROWD_COSTUME_MODELS.includes(person.modelId));
  assert.equal(costumes.length, 40);
  assert.ok(costumes.every(person => !person.phone && !person.detailedVariant));
  const ordinary = expected.placements.filter(person => !person.phone && !CROWD_COSTUME_MODELS.includes(person.modelId));
  assert.equal(ordinary.length, 80);
  for (const person of ordinary) {
    assert.match(person.detailedVariant, /^dastar-(relaxed|attentive)$/);
    assert.equal(detailedVariant({ ...person, human: true }, ['cargo-relaxed'], crowd.seed), person.detailedVariant);
  }
  assert.ok(expected.placements.filter(person => person.phone).every(person => crowdModel(person.modelId).poses.standing.handset));
  for (const venue of ['arena', 'festival', 'warehouse', 'club']) {
    const venueRig = { ...rig, venue };
    const maximum = enableCrowdSettings(venueRig);
    Object.assign(maximum.settings, { totalCount: 680, phonePercent: 1, costumePercent: 99 });
    const { placements } = resolveCrowdLayout(venueRig, maximum);
    assert.ok(placements.length > 0 && placements.length <= (venue === 'club' ? 300 : 680));
    for (const tier of ['high', 'low', 'xr']) assert.equal(crowdResourceAdmission(placements, tier).admitted, true);
    if (venue === 'club') {
      const { columns, columnSize } = clubStandingArea(computeVenueBounds(venueRig).halfWidth, rig.stageDepth / 2);
      assert.ok(placements.every(({ x, z }) => columns.every(column => (
        Math.hypot(Math.max(0, Math.abs(x - column.x) - columnSize / 2),
          Math.max(0, Math.abs(z - column.z) - columnSize / 2)) >= CROWD_PLACEMENT_ENVELOPE.standing.clearanceRadiusM - 1e-9
      ))));
    }
  }
  const theatre = { ...rig, venue: 'theatre', stageWidth: 12, stageDepth: 7 };
  const stalls = enableCrowdSettings(theatre);
  Object.assign(stalls.settings, { totalCount: 100, seatedPercent: 70, phonePercent: 15, costumePercent: 15 });
  const mixed = resolveCrowdLayout(theatre, stalls);
  assert.equal(mixed.placed, 100);
  const seated = mixed.placements.filter(person => person.pose === 'seated');
  assert.equal(seated.length, 70);
  assert.ok(seated.every(person => !person.phone));
  assert.equal(new Set(seated.map(person => person.candidateId)).size, 70);
  assert.equal(mixed.placements.filter(person => person.phone).length, 15);
  assert.equal(mixed.placements.filter(person => CROWD_COSTUME_MODELS.includes(person.modelId)).length, 15);
  Object.assign(stalls.settings, { phonePercent: 10, costumePercent: 10, characterWeights: weights });
  const standing = resolveCrowdLayout(theatre, stalls).placements.filter(person => person.pose === 'standing');
  assert.equal(standing.filter(person => person.detailedVariant?.startsWith('dastar-')).length, 10);
  const { offset, depth } = AUDIENCE_FRONT_RAILS.theatre;
  const { rows, pitch, firstRowOffset } = THEATRE_STALLS;
  const radius = CROWD_PLACEMENT_ENVELOPE.standing.clearanceRadiusM;
  const front = theatre.stageDepth / 2;
  assert.ok(standing.every(({ y, z }) => y === 0 &&
    (z + radius <= front + offset - depth / 2 || z - radius >= front + firstRowOffset + (rows - 0.5) * pitch)));
  Object.assign(stalls.settings, { totalCount: 300, phonePercent: 15, costumePercent: 15 });
  const limited = resolveCrowdLayout(theatre, stalls);
  assert.ok(limited.placed < stalls.settings.totalCount);
  const phones = limited.placements.filter(person => person.phone).length;
  const mascots = limited.placements.filter(person => CROWD_COSTUME_MODELS.includes(person.modelId)).length;
  assert.ok(phones > 0 && mascots > 0);
  assert.ok(Math.abs(phones - mascots) <= 1);
});

test('typed settings reject out-of-range values, overlapping shares, and invalid character weights', () => {
  const show = write({ ...p2Rehearsal(), crowd: enableCrowdSettings(rig) });
  for (const [change, reason] of [
    [{ totalCount: 681 }, /totalCount/], [{ totalCount: 1.5 }, /totalCount/],
    [{ seatedPercent: -1 }, /seatedPercent/], [{ phonePercent: 100, costumePercent: 1 }, /combined maximum/],
    [{ characterWeights: { ...worldwideCrowdWeights(), invented: 1 } }, /invented/],
    [{ characterWeights: Object.fromEntries(CROWD_CHARACTER_IDS.map(id => [id, 0])) }, /one must be positive/],
  ]) {
    const invalid = structuredClone(show);
    Object.assign(invalid.crowd.settings, change);
    assert.throws(() => parse(invalid), reason);
  }
});

test('the mascot pool and character thumbnails track the shipped GLB roster', async () => {
  const near = manifest.variants.filter(asset => asset.lod === 'near' && asset.poseId === 'relaxed');
  assert.deepEqual(near.filter(asset => asset.characterId.startsWith('costume-')).map(asset => asset.characterId.slice(8)).sort(),
    CROWD_COSTUME_MODELS);
  assert.deepEqual(near.filter(asset => !asset.characterId.startsWith('costume-')).map(asset => asset.characterId).sort(),
    [...CROWD_CHARACTER_IDS].sort());
  const schemaV16 = JSON.parse(await readFile(new URL('../src/schemas/show-v16.schema.json', import.meta.url)));
  assert.deepEqual(schemaV16.$defs.crowdSettings.properties.characterWeights.required, LEGACY_CROWD_CHARACTER_IDS);
  const schemaV25 = JSON.parse(await readFile(new URL('../src/schemas/show-v25.schema.json', import.meta.url)));
  const weights = schemaV25.$defs.crowdSettings.properties.characterWeights;
  assert.deepEqual(weights.required, LEGACY_CROWD_CHARACTER_IDS);
  assert.deepEqual(Object.keys(weights.properties), CROWD_CHARACTER_IDS);
  for (const id of CROWD_CHARACTER_IDS) {
    const bytes = await readFile(new URL(`../public/models/crowd-thumbnails/${id}.webp`, import.meta.url));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  }
});
