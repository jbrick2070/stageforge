import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server;
let easyBuild;
let showSeed;
let showFile;
let semantics;
let easySky;
let easySkyId;
let scheduler;
let planner;

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  easyBuild = await server.ssrLoadModule('/src/data/easyBuild.ts');
  showSeed = await server.ssrLoadModule('/src/data/showSeed.ts');
  showFile = await server.ssrLoadModule('/src/data/showFile.ts');
  semantics = await server.ssrLoadModule('/src/data/spectacleSemantics.ts');
  easySky = await server.ssrLoadModule('/src/data/easySky.ts');
  easySkyId = await server.ssrLoadModule('/src/data/easySkyId.ts');
  scheduler = await server.ssrLoadModule('/src/spectacle/core/programScheduler.ts');
  planner = await server.ssrLoadModule('/src/spectacle/drones/formationPlanner.ts');
  await showFile.ensureShowSchemas(Array.from({ length: 31 }, (_, i) => i + 1));
});

after(async () => {
  await server?.close();
});

const ALL_SUBSETS = [
  ['flames'],
  ['fireworks'],
  ['drones'],
  ['flames', 'fireworks'],
  ['flames', 'drones'],
  ['fireworks', 'drones'],
  ['flames', 'fireworks', 'drones'],
];

test('Sprint 182: buildEasySky validates across all subsets, rooms, and show schema round-trip', () => {
  const fest = easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.festival);
  const arena = easyBuild.buildRigFromRecipe({ ...easyBuild.EASY_KITS.festival, room: 'arena' });
  const club = easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.club);

  assert.deepEqual(easySky.easySkyAllowed(fest), ['flames', 'fireworks', 'drones']);
  assert.deepEqual(easySky.easySkyAllowed(arena), ['flames']);
  assert.deepEqual(easySky.easySkyAllowed(club), []);
  assert.equal(easySky.buildEasySky(club, ['flames', 'fireworks', 'drones']), undefined);
  assert.equal(easySky.buildEasySky(arena, ['fireworks', 'drones']), undefined);

  for (const kinds of ALL_SUBSETS) {
    const doc = easySky.buildEasySky(fest, kinds);
    assert.ok(doc, `expected festival doc for ${kinds.join(',')}`);
    assert.equal(easySkyId.isEasySky(doc), true);
    assert.deepEqual(easySky.easySkyKinds(doc), kinds);
    semantics.validateSpectacleSemantics({ spectacle: doc });
    const saved = showFile.makeShowFile(
      fest, [], showSeed.INITIAL_SHOW_STATE, null, { camera: 'foh', volume: 0.72 },
      undefined, { music: { kind: 'none', name: '', playing: false }, screen: { target: 'main-led', kind: 'none', name: '', playing: false } },
      undefined, undefined, undefined, undefined, { spectacle: doc },
    );
    const parsed = showFile.parseShowFile(JSON.stringify(saved));
    assert.ok(parsed.spectacle);
    assert.equal(easySkyId.isEasySky(parsed.spectacle), true);
    assert.deepEqual(easySky.easySkyKinds(parsed.spectacle), kinds);

    const arenaDoc = easySky.buildEasySky(arena, kinds);
    if (kinds.includes('flames')) {
      assert.ok(arenaDoc);
      assert.equal(easySkyId.isEasySky(arenaDoc), true);
      assert.deepEqual(easySky.easySkyKinds(arenaDoc), ['flames']);
      semantics.validateSpectacleSemantics({ spectacle: arenaDoc });
      const arenaSaved = showFile.makeShowFile(
        arena, [], showSeed.INITIAL_SHOW_STATE, null, { camera: 'foh', volume: 0.72 },
        undefined, { music: { kind: 'none', name: '', playing: false }, screen: { target: 'main-led', kind: 'none', name: '', playing: false } },
        undefined, undefined, undefined, undefined, { spectacle: arenaDoc },
      );
      const arenaParsed = showFile.parseShowFile(JSON.stringify(arenaSaved));
      assert.equal(easySkyId.isEasySky(arenaParsed.spectacle), true);
    } else {
      assert.equal(arenaDoc, undefined);
    }
  }
});

test('Sprint 182: seal breaks when flame is moved or added, or when programs are empty', () => {
  const doc = easySky.buildEasySky(easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.festival), ['flames']);
  assert.ok(doc);
  assert.equal(easySkyId.isEasySky(doc), true);
  assert.equal(doc.seed, easySkyId.easySkySeed(doc));

  const moved = structuredClone(doc);
  moved.flames[0].positionM[0] += 0.25;
  assert.equal(easySkyId.isEasySky(moved), false);

  const added = structuredClone(doc);
  added.flames.push({ ...structuredClone(added.flames[0]), id: 'extra-flame' });
  assert.equal(easySkyId.isEasySky(added), false);

  const emptyPrograms = { ...structuredClone(doc), programs: [] };
  emptyPrograms.seed = easySkyId.easySkySeed(emptyPrograms);
  assert.equal(easySkyId.isEasySky(emptyPrograms), false);
});

test('Sprint 182: flames sit on Festival deck front edge, inside deck, >=0.5m from floor light slots', () => {
  const rig = easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.festival);
  const doc = easySky.buildEasySky(rig, ['flames']);
  assert.ok(doc?.flames?.length === 4);
  const deck = rig.platforms.find((p) => p.id === 'easy-deck');
  assert.ok(deck);
  const W = deck.width;
  const slotCount = 9;
  const slotXs = Array.from({ length: slotCount }, (_, i) => -(W / 2 - 0.6) + (i * (W - 1.2)) / (slotCount - 1));
  const slotZ = deck.z + deck.depth / 2 - 0.5;
  for (const f of doc.flames) {
    assert.equal(f.positionM[1], deck.height);
    assert.ok(Math.abs(f.positionM[0] - deck.x) < deck.width / 2);
    assert.ok(Math.abs(f.positionM[2] - deck.z) < deck.depth / 2);
    for (const sx of slotXs) {
      const dist = Math.hypot(f.positionM[0] - sx, f.positionM[2] - slotZ);
      assert.ok(dist >= 0.5, `flame ${f.id} too close (${dist.toFixed(2)}m) to floor slot x=${sx.toFixed(2)}`);
    }
  }
});

test('Sprint 182: 80-drone procedural star compiles around x=0, z=-60 without error', () => {
  const doc = easySky.buildEasySky(easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.festival), ['drones']);
  const group = doc?.droneGroups?.[0];
  assert.ok(group);
  assert.equal(group.count, 80);
  const result = planner.compileFormationGroup(group);
  assert.ok(result.trajectory);
  assert.equal(result.trajectory.droneCount, 80);
  assert.equal(group.originM[0], 0);
  assert.equal(group.originM[2], -60);
});

test('Sprint 182: easy sky clock schedules drops, skips takes/live/detroit, and caches timeline identity', () => {
  const doc = easySky.buildEasySky(easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.festival), ['flames', 'fireworks', 'drones']);
  assert.ok(doc);
  const makeMap = (bpm = 120) => ({
    bpm,
    firstDownbeatMs: 0,
    title: 'Test',
    timeline: {
      totalSteps: 64 * 16,
      sections: [
        { role: 'groove', label: 'Groove', startStep: 0, bars: 16 },
        { role: 'drop', label: 'Drop 1', startStep: 16 * 16, bars: 16 },
        { role: 'breakdown', label: 'Break', startStep: 32 * 16, bars: 16 },
        { role: 'drop', label: 'Drop 2', startStep: 48 * 16, bars: 16 },
      ],
    },
  });

  const state = {
    map: makeMap(120),
    demoStep: null,
    bpm: 120,
    playbackMs: 0,
    liveInput: false,
    hasTake: false,
    doc,
  };
  const clock = easySky.createEasySkyClock(() => state);
  const tl1 = clock.timeline;
  const tl2 = clock.timeline;
  assert.equal(tl1, tl2);
  assert.equal(tl1.events.length, 2);

  assert.deepEqual(scheduler.resolveActivePrograms(31_000, tl1, [], doc.programs), []);
  assert.equal(scheduler.resolveActivePrograms(33_000, tl1, [], doc.programs).length, 3);
  assert.deepEqual(scheduler.resolveActivePrograms(45_000, tl1, [], doc.programs), []);
  assert.equal(scheduler.resolveActivePrograms(97_000, tl1, [], doc.programs).length, 3);

  state.map = makeMap(128);
  const tl3 = clock.timeline;
  assert.notEqual(tl3, tl1);

  state.hasTake = true;
  assert.equal(clock.timeline.events.length, 0);
  state.hasTake = false;
  state.liveInput = true;
  assert.equal(clock.timeline.events.length, 0);
  state.liveInput = false;
  state.map = { ...makeMap(120), lightingProfileId: 'detroit-act-1' };
  assert.equal(clock.timeline.events.length, 0);
});

test('Sprint 182: easySkyAllowed matches isEasyStageRig across Easy and non-Easy rigs', async () => {
  const concertLighting = await server.ssrLoadModule('/src/data/concertLighting.ts');
  const fest = easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.festival);
  const arena = easyBuild.buildRigFromRecipe({ ...easyBuild.EASY_KITS.festival, room: 'arena' });
  const club = easyBuild.buildRigFromRecipe(easyBuild.EASY_KITS.club);
  const warehouse = easyBuild.buildRigFromRecipe({ ...easyBuild.EASY_KITS.club, room: 'warehouse' });
  const custom = { ...fest, name: 'Custom Venue Stage' };
  for (const r of [fest, arena, club, warehouse, custom, undefined]) {
    const allowed = easySky.easySkyAllowed(r);
    assert.equal(allowed.length > 0, concertLighting.isEasyStageRig(r) && (r?.venue === 'arena' || r?.venue === 'festival'), `mismatch for ${r?.name ?? 'undefined'} / ${r?.venue ?? ''}`);
  }
  assert.deepEqual(easySky.easySkyAllowed(custom), []);
  assert.deepEqual(easySky.easySkyAllowed(undefined), []);
});
