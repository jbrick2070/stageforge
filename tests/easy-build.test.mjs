import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

const easyBuildMod = await vite.ssrLoadModule('/src/data/easyBuild.ts');
const placementMod = await vite.ssrLoadModule('/src/data/fixturePlacement.ts');
const dmxPatchMod = await vite.ssrLoadModule('/src/data/dmxPatch.ts');
const presetsMod = await vite.ssrLoadModule('/src/data/presets.ts');
const showSeedMod = await vite.ssrLoadModule('/src/data/showSeed.ts');
const stageDesignMod = await vite.ssrLoadModule('/src/data/stageDesign.ts');
const stageEquipmentMod = await vite.ssrLoadModule('/src/data/stageEquipment.ts');

const {
  EASY_KITS,
  EASY_ROOM_LIMITS,
  EASY_SLOT_COUNT,
  EASY_FLOOR_SLOTS,
  parseEasyRecipe,
  buildRigFromRecipe,
  recipeFromRig,
  easySlotPoints,
  lightStage,
  mirrorSlot,
  sameEasyRecipe,
  placePart,
  removePart,
  removeOutermostPart,
  nextFreeSlots,
  spaceEvenly,
  easyPartCount,
  trussChangeLoss,
  changeTruss,
  setRowCount,
  easyPhoneReady,
  easyTotals,
  easyLookPatch,
  slotDepth,
  nearestSlot,
  easySlotsFor,
  movePart,
  isUntouchedVisit,
} = easyBuildMod;
const { placeFixtures } = placementMod;
const { buildDmxPatch } = dmxPatchMod;
const { RIG_TEMPLATES } = presetsMod;
const { INITIAL_SHOW_STATE } = showSeedMod;
const { stageSurfaceHeight } = stageDesignMod;
const { GRID_HEIGHT } = stageEquipmentMod;

function lookFor(recipe) {
  const patch = easyLookPatch(recipe);
  return {
    ...INITIAL_SHOW_STATE,
    ...patch,
    atmo: {
      ...INITIAL_SHOW_STATE.atmo,
      hazeLevel: recipe.haze,
    },
    led: recipe.name
      ? {
          ...INITIAL_SHOW_STATE.led,
          visualMode: 'tour_text',
          tourText: recipe.name,
        }
      : { ...INITIAL_SHOW_STATE.led },
  };
}

function makePrng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('phone playback recommendation distinguishes measured recipe profiles from count eligibility', () => {
  const club = { ...EASY_KITS.club, rows: ['wblwbwlw.'], floor: '.........', crowd: 0 };
  assert.equal(easyPhoneReady(EASY_KITS.empty), true);
  assert.equal(easyPhoneReady({ ...EASY_KITS.empty, crowd: 1 }), true);
  assert.equal(easyPhoneReady(club), true);
  assert.equal(easyPhoneReady({ ...club, crowd: 0.05 }), false);
  assert.equal(easyTotals(club).phoneFriendly, true);
  assert.equal(easyPhoneReady({ ...club, floor: 'h........' }), false);
  assert.equal(easyPhoneReady({ ...club, sides: true }), false);
  assert.equal(easyPhoneReady({ ...club, v: 2, pieces: [[1, 'a', 0, 190, 45, 0, 0]] }), false);
  assert.equal(easyPhoneReady({ ...club, rows: ['ss.......'] }), true);
  assert.equal(easyPhoneReady({ ...club, rows: ['sw.......'] }), false);
  assert.equal(easyPhoneReady({ ...club, rows: ['x........'] }), false);
  assert.equal(easyPhoneReady({ ...club, rows: ['wblw.....', 'bwlw.....'] }), true);
  assert.equal(easyPhoneReady({ ...club, rows: ['wbl......', 'wbl......', 'w.b......'] }), false);
  assert.equal(easyPhoneReady({ ...club, room: 'festival' }), false);
  assert.equal(easyPhoneReady({ ...club, rows: ['wwwwwwwww'] }), false);
  assert.equal(easyPhoneReady({ ...club, rows: ['lll......'] }), false);
  assert.equal(easyPhoneReady(EASY_KITS['laser-dome']), false);
});

test('every starter kit parses to itself and builds a fully patched rig', () => {
  for (const [id, kit] of Object.entries(EASY_KITS)) {
    const parsed = parseEasyRecipe(kit);
    assert.deepEqual(parsed, kit, `Kit ${id} did not parse to itself`);
    assert.equal(kit.heightM % 0.5, 0, `Kit ${id} height must sit on 0.5 m step`);
    const rig = buildRigFromRecipe(kit);
    const units = placeFixtures(rig);
    const patch = buildDmxPatch(rig);
    assert.equal(units.length, patch.units.length);
    for (const u of units) {
      assert.equal(u.patched, true, `Kit ${id} unit ${u.unitId} was not patched`);
    }
  }
});

test('full 3-row laser truss + full 9-slot floor laser rig fits cleanly in 2 DMX universes (648 ch)', () => {
  const fullLasers = parseEasyRecipe({
    v: 1,
    room: 'festival',
    truss: 'straight',
    stage: 'runway',
    heightM: 11,
    widthM: 20,
    rows: ['lllllllll', 'lllllllll', 'lllllllll'],
    floor: 'fffffffff',
    crowd: 0.85,
    mood: 3,
    haze: 0.65,
    name: 'LASER MAX',
  });
  const rig = buildRigFromRecipe(fullLasers);
  const units = placeFixtures(rig);
  assert.equal(units.length, 36);
  for (const u of units) {
    assert.equal(u.patched, true);
  }
  assert.deepEqual(recipeFromRig(rig, lookFor(fullLasers)), fullLasers);
});

test('recipeFromRig round-trips every kit and 50 seeded random recipes, and easySlotPoints match placeFixtures within 0.01 m', () => {
  for (const kit of Object.values(EASY_KITS)) {
    const rig = buildRigFromRecipe(kit);
    assert.deepEqual(recipeFromRig(rig, lookFor(kit)), kit);
  }

  const rand = makePrng(112_2026);
  const rooms = ['club', 'warehouse', 'arena', 'festival'];
  const trusses = ['straight', 'v', 'ring'];
  const stages = ['plain', 'runway', 'thrust'];
  const hungAlphabet = ['.', '.', 'b', 'w', 'l', 's'];
  const floorAlphabet = ['.', '.', 'f', 'k', 'h', 'p'];

  for (let n = 0; n < 50; n++) {
    const room = rooms[Math.floor(rand() * rooms.length)];
    const truss = trusses[Math.floor(rand() * trusses.length)];
    const stage = stages[Math.floor(rand() * stages.length)];
    const limits = EASY_ROOM_LIMITS[room];
    const maxStepH = Math.floor((limits.maxHeight + 1e-9) / 0.5) * 0.5;
    const hSteps = Math.round((maxStepH - limits.minHeight) / 0.5);
    const heightM = Number((limits.minHeight + Math.floor(rand() * (hSteps + 1)) * 0.5).toFixed(2));
    const widthM = limits.minWidth + Math.floor(rand() * (limits.maxWidth - limits.minWidth + 1));
    const rowCount = truss === 'ring' ? 1 : 1 + Math.floor(rand() * 3);
    const slotCount = EASY_SLOT_COUNT[truss];
    const rows = Array.from({ length: rowCount }, () =>
      Array.from({ length: slotCount }, () => hungAlphabet[Math.floor(rand() * hungAlphabet.length)]).join(''),
    );
    const floor = Array.from(
      { length: EASY_FLOOR_SLOTS },
      () => floorAlphabet[Math.floor(rand() * floorAlphabet.length)],
    ).join('');
    const crowd = Number((Math.floor(rand() * 21) * 0.05).toFixed(2));
    const haze = Number((Math.floor(rand() * 21) * 0.05).toFixed(2));
    const mood = Math.floor(rand() * 8);
    const name = rand() > 0.5 ? `DJ Set ${n}` : '';

    const recipe = parseEasyRecipe({
      v: 1,
      room,
      truss,
      stage,
      heightM,
      widthM,
      rows,
      floor,
      crowd,
      mood,
      haze,
      name,
    });

    const rig = buildRigFromRecipe(recipe);
    const recovered = recipeFromRig(rig, lookFor(recipe));
    assert.deepEqual(recovered, recipe, `Round-trip mismatch on random recipe #${n}`);

    const slotPts = easySlotPoints(recipe);
    const placed = placeFixtures(rig);
    const occupiedPts = slotPts.filter((pt) =>
      pt.ref.kind === 'row'
        ? recipe.rows[pt.ref.row][pt.ref.slot] !== '.'
        : recipe.floor[pt.ref.slot] !== '.',
    );
    assert.equal(occupiedPts.length, placed.length);
    for (const pt of occupiedPts) {
      const match = placed.find(
        (u) =>
          u.floor === (pt.ref.kind === 'floor') &&
          Math.hypot(u.position.x - pt.x, u.position.y - pt.y, u.position.z - pt.z) <= 0.01,
      );
      assert.ok(match, `Occupied slot ${JSON.stringify(pt.ref)} had no matching placed unit within 0.01 m`);
    }
  }
});

test('mirrorSlot, nextFreeSlots, spaceEvenly, room heights, runway height, and non-Easy rigs behave strictly', () => {
  assert.deepEqual(mirrorSlot({ truss: 'straight' }, { kind: 'row', row: 0, slot: 2 }), {
    kind: 'row',
    row: 0,
    slot: 6,
  });
  assert.deepEqual(mirrorSlot({ truss: 'straight' }, { kind: 'row', row: 0, slot: 4 }), {
    kind: 'row',
    row: 0,
    slot: 4,
  });
  assert.deepEqual(mirrorSlot({ truss: 'ring' }, { kind: 'row', row: 0, slot: 1 }), {
    kind: 'row',
    row: 0,
    slot: 5,
  });
  assert.deepEqual(mirrorSlot({ truss: 'straight' }, { kind: 'floor', slot: 0 }), {
    kind: 'floor',
    slot: 8,
  });

  // Straight row progression with mirror on: [4], [3, 5], [2, 6], moves to row 1, then null when full
  let r = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['.........', '.........'] });
  const g1 = nextFreeSlots(r, 'b', true);
  assert.deepEqual(g1, [{ kind: 'row', row: 0, slot: 4 }]);
  r = placePart(r, g1[0], 'b', true);
  const g2 = nextFreeSlots(r, 'b', true);
  assert.deepEqual(g2, [
    { kind: 'row', row: 0, slot: 3 },
    { kind: 'row', row: 0, slot: 5 },
  ]);
  r = placePart(r, g2[0], 'b', true);
  const g3 = nextFreeSlots(r, 'b', true);
  assert.deepEqual(g3, [
    { kind: 'row', row: 0, slot: 2 },
    { kind: 'row', row: 0, slot: 6 },
  ]);

  const row0Full = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['bbbbbbbbb', '.........'] });
  assert.deepEqual(nextFreeSlots(row0Full, 'b', true), [{ kind: 'row', row: 1, slot: 4 }]);

  const allFull = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['bbbbbbbbb', 'bbbbbbbbb'] });
  assert.equal(nextFreeSlots(allFull, 'b', true), null);

  // Ring progression with mirror on: [3], then [2, 4]
  let ring = parseEasyRecipe({ ...EASY_KITS['laser-dome'], rows: ['............'] });
  const rg1 = nextFreeSlots(ring, 'l', true);
  assert.deepEqual(rg1, [{ kind: 'row', row: 0, slot: 3 }]);
  ring = placePart(ring, rg1[0], 'l', true);
  assert.deepEqual(nextFreeSlots(ring, 'l', true), [
    { kind: 'row', row: 0, slot: 2 },
    { kind: 'row', row: 0, slot: 4 },
  ]);

  // Mirror off: [4], then [3]
  let unmirrored = parseEasyRecipe({ ...EASY_KITS.empty });
  assert.deepEqual(nextFreeSlots(unmirrored, 'w', false), [{ kind: 'row', row: 0, slot: 4 }]);
  unmirrored = placePart(unmirrored, { kind: 'row', row: 0, slot: 4 }, 'w', false);
  assert.deepEqual(nextFreeSlots(unmirrored, 'w', false), [{ kind: 'row', row: 0, slot: 3 }]);

  // Mirror on and only slot 0 free -> falls back to [0]
  const onlyZeroFree = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['.bbbbbbbb'] });
  assert.deepEqual(nextFreeSlots(onlyZeroFree, 'b', true), [{ kind: 'row', row: 0, slot: 0 }]);

  // Club height 4.4 clamps to 4.0 (last 0.5 m step <= 4.4)
  const clubClamped = parseEasyRecipe({ ...EASY_KITS.club, heightM: 4.4 });
  assert.equal(clubClamped.heightM, 4);

  // spaceEvenly
  const spaced3 = spaceEvenly(
    parseEasyRecipe({ ...EASY_KITS.empty, rows: ['bwl......'] }),
    { kind: 'row', row: 0 },
  );
  assert.equal(spaced3.rows[0], 'b...w...l');
  const spaced1 = spaceEvenly(
    parseEasyRecipe({ ...EASY_KITS.empty, rows: ['b........'] }),
    { kind: 'row', row: 0 },
  );
  assert.equal(spaced1.rows[0], '....b....');

  // Hostile input rejection & clamping
  assert.throws(() => parseEasyRecipe(null));
  assert.throws(() => parseEasyRecipe({ ...EASY_KITS.club, v: 3 }));
  assert.throws(() => parseEasyRecipe({ ...EASY_KITS.club, room: 'stadium' }));
  assert.throws(() => parseEasyRecipe({ ...EASY_KITS.club, rows: ['w.b'] }));
  assert.throws(() => parseEasyRecipe({ ...EASY_KITS.club, rows: ['x........'] }));
  assert.throws(() =>
    parseEasyRecipe({
      ...EASY_KITS.club,
      rows: ['.........', '.........', '.........', '.........'],
    }),
  );
  assert.throws(() =>
    parseEasyRecipe({
      ...EASY_KITS['laser-dome'],
      rows: ['............', '............'],
    }),
  );

  const clamped = parseEasyRecipe({
    ...EASY_KITS.arena ?? EASY_KITS.empty,
    widthM: 99,
    name: 'A'.repeat(10_000),
  });
  assert.equal(clamped.widthM, EASY_ROOM_LIMITS.arena.maxWidth);
  assert.equal(clamped.name.length, 40);

  // Non-Easy rig returns null; default Signal Tower tour text reads back empty name
  assert.equal(recipeFromRig(RIG_TEMPLATES.arena_mainstage, INITIAL_SHOW_STATE), null);
  const clubRig = buildRigFromRecipe(EASY_KITS.club);
  const defaultWallLook = {
    ...lookFor(EASY_KITS.club),
    led: {
      ...INITIAL_SHOW_STATE.led,
      visualMode: 'tour_text',
      tourText: 'STAGEFORGE // WORLD TOUR',
    },
  };
  assert.equal(recipeFromRig(clubRig, defaultWallLook)?.name, '');

  // Room height ceiling & runway deck height
  for (const [room, limit] of Object.entries(EASY_ROOM_LIMITS)) {
    assert.ok(limit.maxHeight <= GRID_HEIGHT[room] - 0.8 + 1e-6, `Room ${room} exceeds GRID_HEIGHT - 0.8`);
  }
  const festRig = buildRigFromRecipe(EASY_KITS.festival);
  const D = Math.min(12, Math.max(4.8, EASY_KITS.festival.widthM / 2));
  assert.equal(stageSurfaceHeight(festRig, 0, D / 2 + 3), EASY_ROOM_LIMITS.festival.stageHeight);
});

test('Round 1 QA regressions: mismatched mirror removal, Pro rig edits returning null, changeTruss, setRowCount, easyTotals, and bidi/__proto__ safety', () => {
  // Medium 1: removeOutermostPart / removePart with mirror on preserves a different part in the twin slot
  const mixed = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['...b.w...'], floor: 'f.......k' });
  const afterRemoveB = removeOutermostPart(mixed, 'b', true);
  assert.equal(afterRemoveB.rows[0], '.....w...');
  const afterRemoveF = removeOutermostPart(mixed, 'f', true);
  assert.equal(afterRemoveF.floor, '........k');

  // Matching twin is still removed together when mirror is on
  const matched = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['...b.b...'], floor: 'k.......k' });
  assert.equal(removeOutermostPart(matched, 'b', true).rows[0], '.........');
  assert.equal(removePart(matched, { kind: 'floor', slot: 0 }, true).floor, '.........');

  // Medium 2: Pro edits to name, ledWall, audioRig, power, props, platforms, pods, or poses make recipeFromRig return null
  const baseRig = buildRigFromRecipe(EASY_KITS.club);
  const baseLook = lookFor(EASY_KITS.club);
  assert.deepEqual(recipeFromRig(baseRig, baseLook), EASY_KITS.club);
  assert.equal(recipeFromRig({ ...baseRig, name: 'Custom Pro Stage' }, baseLook), null);
  assert.equal(recipeFromRig({ ...baseRig, ledWall: { ...baseRig.ledWall, curved: true } }, baseLook), null);
  assert.equal(recipeFromRig({ ...baseRig, ledWall: { ...baseRig.ledWall, sideWings: true } }, baseLook), null);
  const warehouseRig = buildRigFromRecipe({ ...EASY_KITS.club, room: 'warehouse' });
  assert.equal(recipeFromRig({ ...warehouseRig, ledWall: { ...warehouseRig.ledWall, sideWings: true } }, baseLook), null);
  assert.equal(recipeFromRig({ ...baseRig, audioRig: { ...baseRig.audioRig, lineArrays: true } }, baseLook), null);
  assert.equal(recipeFromRig({ ...baseRig, power: { system: 'us_208_3p' } }, baseLook), null);
  assert.equal(
    recipeFromRig(
      { ...baseRig, props: [{ id: 'p1', kind: 'star', x: 0, z: 0, scale: 1, rotation: 0, color: '#fff' }] },
      baseLook,
    ),
    null,
  );
  assert.equal(
    recipeFromRig(
      { ...baseRig, platforms: [...baseRig.platforms, { id: 'extra', name: 'Riser', x: 0, z: 0, width: 2, depth: 2, height: 1 }] },
      baseLook,
    ),
    null,
  );
  assert.equal(
    recipeFromRig(
      { ...baseRig, trussPods: [{ ...baseRig.trussPods[0], x: 1.5 }] },
      baseLook,
    ),
    null,
  );
  const offSlotGroup = {
    ...baseRig.trussPods[0].fixtures[0],
    unitOverrides: baseRig.trussPods[0].fixtures[0].unitOverrides.map((u, idx) =>
      idx === 0 ? { ...u, pose: { ...u.pose, x: u.pose.x + 0.35 } } : u,
    ),
  };
  assert.equal(
    recipeFromRig(
      { ...baseRig, trussPods: [{ ...baseRig.trussPods[0], fixtures: [offSlotGroup, ...baseRig.trussPods[0].fixtures.slice(1)] }] },
      baseLook,
    ),
    null,
  );

  // changeTruss & setRowCount (including 3 rows -> ring and 12-part ring -> 9-slot straight)
  const threeRows = setRowCount(EASY_KITS.club, 3);
  assert.equal(threeRows.rows.length, 3);
  assert.equal(threeRows.rows[1], '.........');
  const toRing = changeTruss(threeRows, 'ring');
  assert.equal(toRing.truss, 'ring');
  assert.equal(toRing.rows.length, 1);
  assert.equal(toRing.rows[0].length, 12);
  const fullRing = parseEasyRecipe({ ...EASY_KITS['laser-dome'], rows: ['llllllllllll'] });
  const ringToStraight = changeTruss(fullRing, 'straight');
  assert.equal(ringToStraight.truss, 'straight');
  assert.equal(ringToStraight.rows[0], 'lllllllll');

  // easyTotals & phoneFriendly thresholds (Sprint 117 measured: trussParts <= 8, lasers <= 2, floor <= 0)
  const emptyTotals = easyTotals(EASY_KITS.empty);
  assert.deepEqual(emptyTotals, { lights: 0, lasers: 0, floor: 0, size: 'Club', phoneFriendly: true });
  const lightTrussOnly = easyTotals({ rows: ['w.b.l.b.w'], floor: '.........' });
  assert.deepEqual(lightTrussOnly, { lights: 4, lasers: 1, floor: 0, size: 'Club', phoneFriendly: true });
  const clubTotals = easyTotals(EASY_KITS.club);
  const laserDomeTotals = easyTotals(EASY_KITS['laser-dome']);
  assert.equal(laserDomeTotals.lasers, 8);
  assert.equal(laserDomeTotals.floor, 4);
  assert.equal(laserDomeTotals.phoneFriendly, false);
  assert.deepEqual(clubTotals, { lights: 5, lasers: 0, floor: 3, size: 'Club', phoneFriendly: false });
  const heavyTotals = easyTotals({
    rows: ['bbbbbbbbb', 'bbbbbbbbb', 'lllllllll'],
    floor: 'fffffffff',
  });
  assert.equal(heavyTotals.size, 'Stadium');
  assert.equal(heavyTotals.phoneFriendly, false);

  // Control/bidi character stripping & __proto__ safety
  const rawProto = JSON.parse(
    JSON.stringify({
      ...EASY_KITS.club,
      name: '  \u202EDJ\u0007 \u2066NOVA\u2069\u0000  ',
    }).replace('{', '{"__proto__":{"polluted":1},'),
  );
  const cleaned = parseEasyRecipe(rawProto);
  assert.equal(cleaned.name, 'DJ NOVA');
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.getPrototypeOf(cleaned), Object.prototype);
});

test('Sprint 113 helpers: slotDepth, nearestSlot tie-break, movePart move/swap/kind-guard, and easySlotsFor', () => {
  const pose = { position: [0, 2, 10], target: [0, 2, 0] };
  assert.ok(slotDepth(pose, { x: 0, y: 2, z: 4 }) > 0);
  assert.ok(slotDepth(pose, { x: 0, y: 2, z: 15 }) < 0);

  // nearestSlot skips depth < 0.5 and outside radius, and within 4 px picks smaller depth
  const candidates = [
    { ref: { kind: 'row', row: 0, slot: 0 }, sx: 100, sy: 100, depth: -2 },
    { ref: { kind: 'row', row: 0, slot: 1 }, sx: 300, sy: 300, depth: 5 },
    { ref: { kind: 'row', row: 0, slot: 2 }, sx: 110, sy: 100, depth: 12 },
    { ref: { kind: 'row', row: 0, slot: 3 }, sx: 112, sy: 100, depth: 7 },
  ];
  assert.deepEqual(nearestSlot(candidates, 100, 100, 48), { kind: 'row', row: 0, slot: 3 });
  assert.equal(nearestSlot(candidates, 500, 500, 48), null);

  // movePart moves one slot (leaving twin alone), swaps occupied slots, and throws across truss/floor
  const start = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['..l...l..'], floor: 'k........' });
  const moved = movePart(start, { kind: 'row', row: 0, slot: 2 }, { kind: 'row', row: 0, slot: 3 });
  assert.equal(moved.rows[0], '...l..l..');

  const withBeam = parseEasyRecipe({ ...EASY_KITS.empty, rows: ['..lb..l..'] });
  const swapped = movePart(withBeam, { kind: 'row', row: 0, slot: 2 }, { kind: 'row', row: 0, slot: 3 });
  assert.equal(swapped.rows[0], '..bl..l..');

  assert.throws(() => movePart(start, { kind: 'row', row: 0, slot: 2 }, { kind: 'floor', slot: 0 }));

  const trussSlots = easySlotsFor(EASY_KITS.festival, 'l');
  assert.equal(trussSlots.length, 27);
  assert.ok(trussSlots.every((s) => s.kind === 'row'));
  const floorSlots = easySlotsFor(EASY_KITS.festival, 'k');
  assert.equal(floorSlots.length, 9);
  assert.ok(floorSlots.every((s) => s.kind === 'floor'));
});

test('Wave Easy 1 Opus regressions (H1, M1, sameEasyRecipe): Pro DMX/identity/circuit edits return null and slot UUIDs preserve laser inhibits across removal', async () => {
  const { easySlotUnitId, removePart, sameEasyRecipe } = easyBuildMod;
  const { laserProjectorKeys, laserReferenceTransition } = await vite.ssrLoadModule('/src/data/laserProjectors.ts');

  const uuidRe = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
  const clubRig = buildRigFromRecipe(EASY_KITS.club);
  const clubLook = { ...INITIAL_SHOW_STATE, ...easyLookPatch(EASY_KITS.club), atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: EASY_KITS.club.haze } };
  assert.deepEqual(recipeFromRig(clubRig, clubLook), EASY_KITS.club);

  for (const pod of clubRig.trussPods) {
    for (const g of pod.fixtures) {
      for (const u of g.unitOverrides ?? []) {
        assert.match(u.unitId, uuidRe);
      }
    }
  }

  // H1: any Pro DMX patch, unit patch, fixtureId, custom unitId, circuitGroup, phase, optics, or hoistCount edit returns null
  const repatchedGroup = structuredClone(clubRig);
  repatchedGroup.trussPods[0].fixtures[0].dmxUniverse = 2;
  repatchedGroup.trussPods[0].fixtures[0].dmxStartChannel = 201;
  assert.equal(recipeFromRig(repatchedGroup, clubLook), null);

  const repatchedUnit = structuredClone(clubRig);
  repatchedUnit.trussPods[0].fixtures[0].unitOverrides[0].dmxStartChannel = 301;
  assert.equal(recipeFromRig(repatchedUnit, clubLook), null);

  const withFixtureId = structuredClone(clubRig);
  withFixtureId.trussPods[0].fixtures[0].unitOverrides[0].fixtureId = '101';
  assert.equal(recipeFromRig(withFixtureId, clubLook), null);

  const withCustomUnitId = structuredClone(clubRig);
  withCustomUnitId.trussPods[0].fixtures[0].unitOverrides[0].unitId = '11111111-2222-4333-8444-555555555555';
  assert.equal(recipeFromRig(withCustomUnitId, clubLook), null);

  const withCircuit = structuredClone(clubRig);
  withCircuit.trussPods[0].fixtures[0].circuitGroup = 'A';
  assert.equal(recipeFromRig(withCircuit, clubLook), null);

  const withPhase = structuredClone(clubRig);
  withPhase.floorFx[0].phase = 'L2';
  assert.equal(recipeFromRig(withPhase, clubLook), null);

  const withHoistCount = structuredClone(clubRig);
  withHoistCount.trussPods[0].hoistCount = 3;
  assert.equal(recipeFromRig(withHoistCount, clubLook), null);

  // M1: inhibiting laser #2 (slot index of 2nd laser in Laser dome) and removing laser #1 keeps laser #2's key intact
  const domeBefore = EASY_KITS['laser-dome'];
  const rigBefore = buildRigFromRecipe(domeBefore);
  const laserGroupBefore = rigBefore.trussPods[0].fixtures.find((g) => g.type === 'laser');
  const laserSlots = [...domeBefore.rows[0]]
    .map((ch, idx) => (ch === 'l' ? idx : -1))
    .filter((idx) => idx >= 0);
  assert.ok(laserSlots.length >= 2);
  const firstLaserSlot = laserSlots[0];
  const secondLaserSlot = laserSlots[1];

  const inhibitedKeyBefore = laserProjectorKeys('easy-row-0', laserGroupBefore, 1).key;
  assert.equal(inhibitedKeyBefore, `unit:${easySlotUnitId({ kind: 'row', row: 0, slot: secondLaserSlot }).toUpperCase()}`);

  const domeAfter = removePart(domeBefore, { kind: 'row', row: 0, slot: firstLaserSlot }, false);
  const rigAfter = buildRigFromRecipe(domeAfter);
  const laserGroupAfter = rigAfter.trussPods[0].fixtures.find((g) => g.type === 'laser');

  // After removing laser #1, the laser at secondLaserSlot is now index 0 in laserGroupAfter, and still holds the exact same unit key!
  const firstRemainingKeyAfter = laserProjectorKeys('easy-row-0', laserGroupAfter, 0).key;
  assert.equal(firstRemainingKeyAfter, inhibitedKeyBefore);

  const transition = laserReferenceTransition(rigBefore, rigAfter);
  assert.ok(transition instanceof Map);
  assert.equal(transition.get(inhibitedKeyBefore), inhibitedKeyBefore);
  const removedFirstKey = laserProjectorKeys('easy-row-0', laserGroupBefore, 0).key;
  assert.equal(transition.has(removedFirstKey), false);

  // sameEasyRecipe checks every field and row count
  assert.equal(sameEasyRecipe(EASY_KITS.club, { ...EASY_KITS.club, rows: [...EASY_KITS.club.rows] }), true);
  assert.equal(sameEasyRecipe(EASY_KITS.club, { ...EASY_KITS.club, widthM: 9 }), false);
  assert.equal(sameEasyRecipe(EASY_KITS.club, { ...EASY_KITS.club, rows: ['w.b.w.b.w', '.........'] }), false);
});

test('Sprint 116 easyNamePatch round-trips custom tour text and empty default wall through recipeFromRig', () => {
  const { easyNamePatch } = easyBuildMod;
  assert.deepEqual(easyNamePatch('DJ ANNA'), {
    enabled: true,
    visualMode: 'tour_text',
    tourText: 'DJ ANNA',
  });
  assert.deepEqual(easyNamePatch(''), {
    visualMode: 'tunnel',
    tourText: 'STAGEFORGE // WORLD TOUR',
  });

  const rig = buildRigFromRecipe(EASY_KITS.club);
  const baseLook = {
    ...INITIAL_SHOW_STATE,
    ...easyLookPatch(EASY_KITS.club),
    atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: EASY_KITS.club.haze },
  };
  const namedLook = { ...baseLook, led: { ...baseLook.led, ...easyNamePatch('DJ ANNA') } };
  assert.equal(recipeFromRig(rig, namedLook)?.name, 'DJ ANNA');

  const clearedLook = { ...namedLook, led: { ...namedLook.led, ...easyNamePatch('') } };
  assert.equal(recipeFromRig(rig, clearedLook)?.name, '');
});

test('QA E1: customised names, motor limits and audio overrides make recipeFromRig return null', () => {
  const kit = EASY_KITS.club;
  const look = { ...showSeedMod.INITIAL_SHOW_STATE, ...easyLookPatch(kit), atmo: { ...showSeedMod.INITIAL_SHOW_STATE.atmo, hazeLevel: kit.haze } };
  const fresh = () => buildRigFromRecipe(kit);
  assert.ok(recipeFromRig(fresh(), look), 'pristine rig still round-trips');
  const edits = {
    platformName: r => { r.platforms[0].name = 'Star deck'; },
    podName: r => { r.trussPods[0].name = 'Front bridge'; },
    podMotorized: r => { r.trussPods[0].motorized = true; },
    podMotorMax: r => { r.trussPods[0].motorMaxY += 1; },
    speakerProfile: r => { r.audioRig.speakerProfile = r.audioRig.speakerProfile === 'k2' ? 'touring' : 'k2'; },
    audioExtraKey: r => { r.audioRig.speakerProfileOverrides = { main: { gain: 3 } }; },
  };
  for (const [field, edit] of Object.entries(edits)) {
    const rig = fresh();
    edit(rig);
    assert.equal(recipeFromRig(rig, look), null, field);
  }
});

test('Sprint 124: easyPartCount and trussChangeLoss match truss truncation rules', () => {
  assert.equal(easyPartCount(EASY_KITS.empty), 0);
  assert.equal(trussChangeLoss(EASY_KITS.club, 'v'), 0);

  const threeRow = parseEasyRecipe({
    ...EASY_KITS.empty,
    rows: ['b.b.b.b.b', 'w.w.w.w.w', 'l.l.l.l.l'],
  });
  assert.equal(easyPartCount(threeRow), 15);
  assert.equal(trussChangeLoss(threeRow, 'ring'), 10);

  const fullRing = parseEasyRecipe({
    ...EASY_KITS['laser-dome'],
    rows: ['bbbbbbbbbbbb'],
  });
  assert.equal(easyPartCount(fullRing), 12);
  assert.equal(trussChangeLoss(fullRing, 'straight'), 3);
});

test('Sprint 166: isUntouchedVisit requires every untouched condition', () => {
  const clean = {
    pristinePreset: true,
    fileDirty: false,
    concertEdited: false,
    concertActIndex: null,
    hasDeskSnapshot: false,
    localDesignMode: 'preset',
    hasCrowd: false,
    hasCableBook: false,
  };
  assert.equal(isUntouchedVisit(clean), true);
  assert.equal(isUntouchedVisit({ ...clean, pristinePreset: false }), false);
  assert.equal(isUntouchedVisit({ ...clean, fileDirty: true }), false);
  assert.equal(isUntouchedVisit({ ...clean, concertEdited: true }), false);
  assert.equal(isUntouchedVisit({ ...clean, concertActIndex: 0 }), false);
  assert.equal(isUntouchedVisit({ ...clean, hasDeskSnapshot: true }), false);
  assert.equal(isUntouchedVisit({ ...clean, localDesignMode: 'attached' }), false);
  assert.equal(isUntouchedVisit({ ...clean, localDesignMode: 'document' }), false);
  assert.equal(isUntouchedVisit({ ...clean, hasCrowd: true }), false);
  assert.equal(isUntouchedVisit({ ...clean, hasCableBook: true }), false);
});

test('Sprint 174: lightStage produces valid, idempotent, symmetrical rigs across rooms, trusses, rows, and devices', () => {
  for (const room of ['club', 'warehouse', 'arena', 'festival']) {
    for (const truss of ['straight', 'v', 'ring']) {
      const rowCounts = truss === 'ring' ? [1] : [1, 2, 3];
      for (const n of rowCounts) {
        const slotCount = EASY_SLOT_COUNT[truss];
        const empty = parseEasyRecipe({
          v: 1,
          room,
          truss,
          stage: 'plain',
          heightM: EASY_ROOM_LIMITS[room].maxHeight,
          widthM: EASY_ROOM_LIMITS[room].maxWidth,
          rows: Array.from({ length: n }, () => '.'.repeat(slotCount)),
          floor: '.'.repeat(EASY_FLOOR_SLOTS),
          crowd: 0.5,
          mood: 0,
          haze: 0.35,
          name: 'Test',
        });
        for (const phone of [false, true]) {
          const out = lightStage(empty, phone);
          const tag = `${room}/${truss}/${n}/phone=${phone}`;
          assert.deepEqual(parseEasyRecipe(out), out, `${tag} must round-trip parseEasyRecipe`);
          assert.equal(sameEasyRecipe(out, lightStage(out, phone)), true, `${tag} must be idempotent`);
          assert.equal(out.rows.length, n, `${tag} row count unchanged`);
          for (let r = 0; r < out.rows.length; r++) {
            for (let i = 0; i < slotCount; i++) {
              const m = mirrorSlot(out, { kind: 'row', row: r, slot: i });
              assert.equal(out.rows[r][i], out.rows[r][m.slot], `${tag} row ${r} slot ${i} symmetrical`);
            }
          }
          if (phone) {
            assert.equal(out.floor, empty.floor, `${tag} phone leaves floor unchanged`);
            assert.equal(easyTotals(out).phoneFriendly, true, `${tag} phone result is phoneFriendly`);
          } else {
            for (let i = 0; i < EASY_FLOOR_SLOTS; i++) {
              const m = mirrorSlot(out, { kind: 'floor', slot: i });
              assert.equal(out.floor[i], out.floor[m.slot], `${tag} floor slot ${i} symmetrical`);
            }
          }
        }
      }
    }
  }

  // Arena 1-row s........ -> s.b.w.b.s, preserving existing letters even on asymmetric conflicts
  const arenaOne = parseEasyRecipe({
    v: 1, room: 'arena', truss: 'straight', stage: 'plain', heightM: 8, widthM: 16,
    rows: ['s........'], floor: '.........', crowd: 0.5, mood: 0, haze: 0.35, name: 'Test',
  });
  const litOne = lightStage(arenaOne, false);
  assert.equal(litOne.rows[0], 's.b.w.b.s');

  const conflict = parseEasyRecipe({
    v: 1, room: 'arena', truss: 'straight', stage: 'plain', heightM: 8, widthM: 16,
    rows: ['s.......l'], floor: 'p.......h', crowd: 0.5, mood: 0, haze: 0.35, name: 'Test',
  });
  const litConflict = lightStage(conflict, false);
  assert.equal(litConflict.rows[0][0], 's');
  assert.equal(litConflict.rows[0][8], 'l');
  assert.equal(litConflict.floor[0], 'p');
  assert.equal(litConflict.floor[8], 'h');
});
