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

const {
  EASY_KITS,
  EASY_ROOM_LIMITS,
  buildRigFromRecipe,
  easyLookPatch,
  easyPieceSpace,
  easyPlatforms,
  easyPiecesLost,
  parseEasyRecipe,
  recipeFromRig,
  sameEasyRecipe,
} = await vite.ssrLoadModule('/src/data/easyBuild.ts');
const {
  EASY_PIECE_KINDS,
  EASY_PIECE_MAX,
  EASY_SCENERY_MAX,
  addPiece,
  applyPieceEdit,
  carryPiece,
  copyPiece,
  copyPieceFailureCode,
  PIECE_PLACEMENT_REASON,
  findMirrorTwin,
  newPiece,
  parsePieceTuples,
  piecePlatforms,
  pieceProps,
  placePiece,
  proposePiecePlacement,
  readPieces,
  removePiece,
  removePieceMirrored,
  sceneryFeet,
  settlePieces,
  snapPiece,
  twinPiece,
} = await vite.ssrLoadModule('/src/data/easyPieces.ts');
const { XrStageBuild } = await vite.ssrLoadModule('/src/xr/xrStageBuild.ts');
const { INITIAL_SHOW_STATE } = await vite.ssrLoadModule('/src/data/showSeed.ts');
const { DJ_BOOTH_Z } = await vite.ssrLoadModule('/src/data/stageEquipment.ts');
const { proposeMirrorWing } = await vite.ssrLoadModule('/src/data/easyMirrorWing.ts');
const { encodeEasyRecipe, decodeEasyRecipe } = await vite.ssrLoadModule('/src/data/easyShare.ts');

test('Sprint 201: mirror an elevated Wing and rotated arch in one strict add with sparse IDs', () => {
  const source = [
    [1, 'w', 450, 400, 700, 100, 40],
    [3, 'b', 0, 600, 800, 200, 40],
    [5, 'b', 675, 200, 200, 200, 40],
    [6, 'b', -675, 200, 200, 200, 40],
    [7, 'a', 475, 400, 80, 45, 0],
  ];
  const extras = [-1000, -500, 0, 500, 1000].map((x, i) => [i + 8, 'b', x, -350, 100, 100, 40]);
  const recipe = parseEasyRecipe({ ...EASY_KITS.empty, v: 2, room: 'festival', widthM: 26, heightM: 8, pieces: [...source, ...extras] });
  const space = easyPieceSpace(recipe);
  assert.equal(recipe.pieces.length, 10);
  const result = proposeMirrorWing(recipe.pieces, 1, space);
  assert.ok(result.ok);
  assert.equal(result.primaryId, 2);
  assert.equal(result.pieces.length, 12);
  assert.deepEqual(result.changed, [[2, 'w', -450, 400, 700, 100, 40], [4, 'a', -475, 400, 80, 315, 0]]);
  const token = encodeEasyRecipe({ ...recipe, pieces: result.pieces });
  assert.deepEqual(decodeEasyRecipe(token).pieces, result.pieces);

  const over = [...recipe.pieces, [13, 'b', 250, -350, 100, 100, 40]];
  assert.deepEqual(proposeMirrorWing(over, 1, space), { ok: false, reason: 'Piece limit reached' });
  const missingSupport = source.filter((p) => p[0] !== 6);
  assert.deepEqual(proposeMirrorWing(missingSupport, 1, space), { ok: false, reason: 'Give the feet level support' });
  assert.deepEqual(recipe.pieces, settlePieces([...source, ...extras], space));
});

test('Sprint 201: distinguish center, matching twin, overlap and independent scenery capacity', () => {
  const space = easyPieceSpace(arenaBase);
  const wing = [7, 'w', 900, 0, 400, 200, 0];
  assert.deepEqual(proposeMirrorWing([[7, 'w', 25, 0, 400, 200, 0]], 7, space),
    { ok: false, reason: 'Move the wing away from the center' });
  assert.deepEqual(proposeMirrorWing([wing, [9, 'w', -900, 0, 400, 200, 0]], 7, space),
    { ok: false, reason: 'This wing already has a mirror twin' });
  assert.deepEqual(proposeMirrorWing([wing, [9, 'w', -900, 198, 400, 200, 0]], 7, space),
    { ok: false, reason: 'Clear the other deck' });
  assert.ok(proposeMirrorWing([wing, [9, 'w', -900, 199, 400, 200, 0]], 7, space).ok);
  const acrossCenter = [7, 'w', 100, 450, 400, 200, 0];
  const clearCenter = [7, 'w', 200, 450, 400, 200, 0];
  assert.deepEqual(settlePieces([acrossCenter], space), [acrossCenter]);
  assert.deepEqual(settlePieces([clearCenter], space), [clearCenter]);
  assert.deepEqual(proposeMirrorWing([acrossCenter], 7, space),
    { ok: false, reason: 'Move the wing away from the center' });
  assert.ok(proposeMirrorWing([clearCenter], 7, space).ok);

  const scenery = Array.from({ length: 6 }, (_, i) => [i + 1, 'm', -600 + i * 200, -200, 60, 0, 0]);
  const emptyWing = [wing, ...scenery];
  assert.deepEqual(settlePieces(emptyWing, space), emptyWing);
  assert.ok(proposeMirrorWing(emptyWing, 7, space).ok);
  const occupiedWing = [...emptyWing.slice(0, -1), [6, 'm', 900, 0, 60, 0, 0]];
  assert.deepEqual(settlePieces(occupiedWing, space), occupiedWing);
  assert.deepEqual(proposeMirrorWing(occupiedWing, 7, space), { ok: false, reason: 'Scenery limit reached' });

  const riders = [
    [7, 'w', 1500, 0, 400, 200, 0],
    ...[1350, 1500, 1650].map((x, i) => [i + 1, 'm', x, 0, 60, 0, 0]),
  ];
  const festivalSpace = easyPieceSpace({ ...arenaBase, room: 'festival', widthM: 26, heightM: 8 });
  assert.deepEqual(settlePieces(riders, festivalSpace), riders);
  const six = proposeMirrorWing(riders, 7, festivalSpace);
  assert.ok(six.ok);
  assert.equal(six.pieces.filter((p) => p[1] === 'm').length, 6);
  assert.deepEqual(proposeMirrorWing([...riders, scenery[3]], 7, festivalSpace), { ok: false, reason: 'Scenery limit reached' });
});

test('Sprint 201: after link reopen, Mirror controls whether a Wing edit carries both groups', () => {
  const pieces = [[1, 'c', 0, 900, 100, 600, 0], [2, 'w', 250, 1100, 400, 200, 0], [3, 'm', 100, 1100, 50, 0, 0]];
  const recipe = { ...EASY_KITS.empty, v: 2, room: 'festival', widthM: 26, heightM: 8, pieces };
  const space = easyPieceSpace(recipe);
  const added = proposeMirrorWing(pieces, 2, space);
  assert.ok(added.ok);
  assert.equal(added.primaryId, 4);
  const reopened = decodeEasyRecipe(encodeEasyRecipe({ ...recipe, pieces: added.pieces })).pieces;
  const byId = (tuples) => [...tuples].sort((a, b) => a[0] - b[0]);
  const pair = [[4, 'w', -250, 1100, 400, 200, 0], [5, 'm', -100, 1100, 50, 0, 0]];
  assert.deepEqual(byId(reopened), [...pieces, ...pair]);
  const left = [[4, 'w', -350, 1100, 400, 200, 0], [5, 'm', -200, 1100, 50, 0, 0]];
  const right = [[2, 'w', 350, 1100, 400, 200, 0], [3, 'm', 200, 1100, 50, 0, 0]];
  for (const mirror of [true, false]) {
    const moved = proposePiecePlacement(reopened, space, { type: 'edit', primaryId: 4, candidate: left[0], mirror });
    assert.ok(moved.ok);
    assert.deepEqual(byId(moved.changed), mirror ? [...right, ...left] : left);
    assert.deepEqual(byId(moved.pieces), [pieces[0], ...(mirror ? right : pieces.slice(1)), ...left]);
  }
});

test('Sprint 199: copy refusals distinguish piece and scenery capacity from lack of room', () => {
  const decks = Array.from({ length: 12 }, (_, i) => [i + 1, 'b', 0, 0, 200, 200, 0]);
  const scenery = Array.from({ length: 6 }, (_, i) => [i + 1, 's', 0, 0, 100, 0, 0]);
  assert.equal(copyPieceFailureCode(decks, 1), 'piece-cap');
  assert.equal(copyPieceFailureCode(scenery, 1), 'scenery-cap');
  assert.equal(copyPieceFailureCode(scenery.slice(0, 5), 1), 'does-not-fit');
  assert.equal(PIECE_PLACEMENT_REASON['size-limit'], 'Piece size limit reached');
});

function lookFor(recipe) {
  return {
    ...INITIAL_SHOW_STATE,
    ...easyLookPatch(recipe),
    atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: recipe.haze },
  };
}

const arenaBase = {
  v: 1,
  room: 'arena',
  truss: 'straight',
  stage: 'plain',
  heightM: 10,
  widthM: 14,
  rows: ['.........'],
  floor: '.........',
  crowd: 0.6,
  mood: 0,
  haze: 0.4,
  name: '',
};

test('parsePieceTuples validates shape, caps, finite numbers, rounds ints, and fixes bad/duplicate ids', () => {
  assert.throws(() => parsePieceTuples(null), /not valid/);
  assert.throws(() => parsePieceTuples('[]'), /not valid/);
  assert.throws(() => parsePieceTuples(Array.from({ length: 65 }, (_, i) => [i + 1, 'b', 0, 0, 200, 200, 0])), /not valid/);
  assert.throws(() => parsePieceTuples([[1, 'b', 0, 0, 200, 200]]), /not valid/);
  assert.throws(() => parsePieceTuples([[1, 'z', 0, 0, 200, 200, 0]]), /not valid/);
  assert.throws(() => parsePieceTuples([[1, 'b', Number.NaN, 0, 200, 200, 0]]), /not valid/);
  assert.throws(() => parsePieceTuples([[1, 'b', Number.POSITIVE_INFINITY, 0, 200, 200, 0]]), /not valid/);

  const parsed = parsePieceTuples([
    [0, 'b', 800.4, -0.2, 200.6, 199.8, 0.2],
    [1, 'w', -900, 0, 400, 200, 0],
    [100, 'm', 400, 0, 100, -45, 0],
  ]);
  assert.deepEqual(parsed, [
    [1, 'b', 800, 0, 201, 200, 0],
    [2, 'w', -900, 0, 400, 200, 0],
    [3, 'm', 400, 0, 100, -45, 0],
  ]);
});

test('settlePieces enforces every placement rule with one passing and one failing piece', () => {
  const space = easyPieceSpace(arenaBase); // W=14, D=7, stageHeight=1.0, heightM=10

  // 1. Deck size & up clamping + negative turn normalization
  const clamped = settlePieces([
    [1, 'w', 700, 0, 999, 50, 999],
    [2, 'm', -400, 0, 250, -45, 0],
  ], space);
  assert.equal(clamped.length, 2);
  assert.deepEqual(clamped[0], [1, 'w', 700, 0, 800, 100, 300]);
  assert.deepEqual(clamped[1], [2, 'm', -400, 0, 186, 315, 0]);

  // 2. Rear bound: -D/2 + 0.5 = -3.0
  assert.equal(settlePieces([[1, 'b', 800, -200, 200, 200, 0]], space).length, 1);
  assert.equal(settlePieces([[1, 'b', 800, -250, 200, 200, 0]], space).length, 0);

  // 3. Front bound for deck: D/2 + 6 = 9.5
  assert.equal(settlePieces([[1, 'b', 800, 850, 200, 200, 0]], space).length, 1);
  assert.equal(settlePieces([[1, 'b', 800, 900, 200, 200, 0]], space).length, 0);

  // 4. Side bound: min(W/2 + 4, halfWidth - 0.5) = 11.0
  assert.equal(settlePieces([[1, 'b', 1000, 0, 200, 200, 0]], space).length, 1);
  assert.equal(settlePieces([[1, 'b', 1050, 0, 200, 200, 0]], space).length, 0);

  // 5. No overlap between deck pieces; touching allowed
  assert.equal(settlePieces([
    [1, 'b', 800, 0, 200, 200, 0],
    [2, 'b', 1000, 0, 200, 200, 0],
  ], space).length, 2);
  assert.equal(settlePieces([
    [1, 'b', 800, 0, 200, 200, 0],
    [2, 'b', 950, 0, 200, 200, 0],
  ], space).length, 1);

  // 6. Overlapping base platform requires up >= 0.2
  assert.equal(settlePieces([[1, 'b', -400, -100, 200, 200, 20]], space).length, 1);
  assert.equal(settlePieces([[1, 'b', -400, -100, 200, 200, 0]], space).length, 0);

  // 7. Deck overlapping or touching DJ booth must contain all of it
  const djZCm = Math.round(DJ_BOOTH_Z * 100);
  assert.equal(settlePieces([[1, 'r', 0, djZCm, 600, 300, 40]], space).length, 1);
  assert.equal(settlePieces([[1, 'b', 100, djZCm, 200, 200, 20]], space).length, 0);
  // Touching right edge of DJ booth (1.9 m) without containing it
  assert.equal(settlePieces([[1, 'b', 290, djZCm, 200, 200, 20]], space).length, 0);

  // 8. Scenery stands level: arch across a riser with both feet on main deck is dropped
  const riser = [1, 'r', 0, djZCm, 600, 300, 40];
  const archAcross = [2, 'a', 0, djZCm, 100, 0, 0];
  const archClear = [3, 'a', 0, -200, 100, 0, 0];
  assert.equal(settlePieces([riser, archAcross], space).length, 1);
  assert.equal(settlePieces([riser, archClear], space).length, 2);

  // 9. Scenery on bare floor cannot exceed D/2 (front foot edge)
  assert.equal(settlePieces([[1, 'm', 850, 290, 100, 0, 0]], space).length, 1);
  assert.equal(settlePieces([[1, 'm', 850, 320, 100, 0, 0]], space).length, 0);

  // 10. Scenery feet cannot touch DJ booth or another scenery's real turned feet
  assert.equal(settlePieces([[1, 'm', 0, djZCm, 100, 0, 0]], space).length, 0);
  assert.equal(settlePieces([[1, 'm', 400, djZCm, 100, 0, 0]], space).length, 1);
  // Two diagonal stars: bounding boxes overlap, real turned feet clear -> 2
  assert.equal(settlePieces([
    [1, 's', 400, 0, 100, 0, 0],
    [2, 's', 400, 20, 100, 90, 0],
  ], space).length, 2);
  // Real turned feet collide at (5.12, 0) -> 1
  assert.equal(settlePieces([
    [1, 's', 400, 0, 100, 0, 0],
    [2, 's', 512, 112, 100, 90, 0],
  ], space).length, 1);

  // 11. Caps: 13 pieces keep 12; 7 scenery keep 6
  const thirteenDecks = Array.from({ length: 13 }, (_, i) => [
    i + 1,
    'b',
    -1000 + (i % 2) * 2000,
    -200 + Math.floor(i / 2) * 200,
    100,
    100,
    0,
  ]);
  const settled12 = settlePieces(thirteenDecks, space);
  assert.equal(settled12.length, EASY_PIECE_MAX);
  // Idempotent
  assert.deepEqual(settlePieces(settled12, space), settled12);

  const sevenScenery = Array.from({ length: 7 }, (_, i) => [
    i + 1,
    'm',
    -600 + i * 200,
    -200,
    60,
    0,
    0,
  ]);
  assert.equal(settlePieces(sevenScenery, space).length, EASY_SCENERY_MAX);
});

test('sceneryFeet rotates (o, 0) matching rotation.y', () => {
  const feet90 = sceneryFeet('a', 1, 2, 1, 90);
  assert.equal(feet90.length, 2);
  // At 90 deg, (+3.5, 0) -> (1 + 0, 2 - 3.5) = (1, -1.5)
  assert.ok(Math.abs(feet90[1].cx - 1) < 1e-6);
  assert.ok(Math.abs(feet90[1].cz - (2 - 3.5)) < 1e-6);
});

test('every scenery kind fits a club by shrinking under the truss', () => {
  const clubSpace = easyPieceSpace({ ...EASY_KITS.club, heightM: 3.5 });
  for (const spec of EASY_PIECE_KINDS.filter((k) => k.category === 'scenery')) {
    const settled = settlePieces([[1, spec.kind, 0, -100, 100, 0, 0]], clubSpace);
    assert.equal(settled.length, 1, `Expected ${spec.label} to fit in club`);
    assert.ok(settled[0][4] >= 35 && settled[0][4] < 100, `Expected ${spec.label} to shrink, got ${settled[0][4]}`);
  }
});

test('round-trips all 8 kinds across all 4 rooms, leaves rig.stageHeight alone, and rejects subtle Pro edits', () => {
  for (const room of Object.keys(EASY_ROOM_LIMITS)) {
    const limits = EASY_ROOM_LIMITS[room];
    const widthM = Math.max(limits.minWidth, Math.min(limits.maxWidth, room === 'club' ? 10 : 14));
    const heightM = Math.min(limits.maxHeight, room === 'club' ? 4.5 : 10);
    const halfW = Math.round((widthM / 2) * 100);
    const djZCm = Math.round(DJ_BOOTH_Z * 100);
    const pieces = [
      [1, 'b', halfW + 100, 150, 200, 200, 0],
      [2, 'w', -(halfW + 200), 0, 400, 200, 0],
      [3, 'c', halfW + 100, -100, 200, 200, 0],
      [4, 'r', 0, djZCm, 600, 300, 40],
      [5, 'm', -380, -150, 50, 0, 0],
      [6, 'a', 0, -150, 40, 0, 0],
      [7, 's', 380, -150, 45, 45, 0],
      [8, 't', -380, 150, 40, 0, 0],
    ];
    const recipe = parseEasyRecipe({
      v: 2,
      room,
      truss: 'straight',
      stage: 'plain',
      heightM,
      widthM,
      rows: ['.........'],
      floor: '.........',
      crowd: 0.6,
      mood: 0,
      haze: 0.4,
      name: '',
      pieces,
    });
    assert.equal(recipe.v, 2);
    assert.equal(recipe.pieces.length, 8, `Room ${room} kept ${recipe.pieces.length} of 8 pieces`);
    const rig = buildRigFromRecipe(recipe);
    assert.equal(rig.stageHeight, limits.stageHeight, `Room ${room} rig.stageHeight changed`);
    const roundTripped = recipeFromRig(rig, lookFor(recipe));
    assert.deepEqual(roundTripped, recipe, `Room ${room} round-trip mismatch`);
    assert.equal(sameEasyRecipe(roundTripped, recipe), true);

    const v1 = parseEasyRecipe({ ...recipe, v: 1, pieces: undefined });
    assert.equal(v1.v, 1);
    const added = proposePiecePlacement([], easyPieceSpace(v1), {
      type: 'add', primaryId: pieces[0][0], changed: [pieces[0]],
    });
    assert.deepEqual(added, { ok: true, pieces: [pieces[0]], changed: [pieces[0]] });
    const upgraded = parseEasyRecipe({ ...v1, v: 2, pieces: added.pieces });
    assert.deepEqual(recipeFromRig(buildRigFromRecipe(upgraded), lookFor(upgraded)), upgraded);

    const space = easyPieceSpace(recipe);
    for (const { tuple, action, candidate } of [
      { tuple: pieces[0], action: 'higher', candidate: [1, 'b', halfW + 100, 150, 200, 200, 20] },
      { tuple: pieces[6], action: 'turn', candidate: [7, 's', 380, -150, 45, 90, 0] },
    ]) {
      const proposal = proposePiecePlacement(recipe.pieces, space, {
        type: 'edit', primaryId: tuple[0], candidate, mirror: false,
      });
      const edit = applyPieceEdit(recipe.pieces, tuple[0], candidate, space, false);
      assert.equal(proposal.ok, edit !== null, `${room} ${action}`);
      if (proposal.ok) assert.deepEqual(proposal, { ok: true, ...edit });
      const xr = new XrStageBuild(recipe, () => {});
      try {
        const origin = { x: tuple[2] / 100, y: 8, z: tuple[3] / 100 };
        const down = { x: 0, y: -1, z: 0 };
        assert.equal(xr.press(origin, down), true);
        assert.equal(xr.release(origin, down), false);
        assert.equal(xr.status().selected, tuple[0], `${room} ${action} target`);
        assert.equal(xr[action](), proposal.ok);
        assert.deepEqual(xr.result().pieces, proposal.ok ? proposal.pieces : recipe.pieces);
        if (proposal.ok) assert.equal(xr.undo(), true);
        assert.deepEqual(xr.result().pieces, recipe.pieces);
        assert.equal(xr.undo(), false);
      } finally {
        xr.dispose();
      }
    }
  }

  // Subtle Pro edits must return null
  const baseRecipe = parseEasyRecipe({
    ...arenaBase,
    v: 2,
    pieces: [
      [1, 'w', 900, 0, 400, 200, 0],
      [2, 'r', 0, Math.round(DJ_BOOTH_Z * 100), 600, 300, 40],
      [3, 's', -400, -150, 100, 0, 0],
    ],
  });
  const baseRig = buildRigFromRecipe(baseRecipe);
  const baseLook = lookFor(baseRecipe);
  assert.deepEqual(recipeFromRig(baseRig, baseLook), baseRecipe);

  // Changed prop colour
  assert.equal(
    recipeFromRig({ ...baseRig, props: [{ ...baseRig.props[0], color: '#112233' }] }, baseLook),
    null,
  );
  // Scale 100.4%
  assert.equal(
    recipeFromRig({ ...baseRig, props: [{ ...baseRig.props[0], scale: 1.004 }] }, baseLook),
    null,
  );
  // Height +0.41 m
  assert.equal(
    recipeFromRig({
      ...baseRig,
      platforms: baseRig.platforms.map((p) => (p.id === 'easy-piece-2' ? { ...p, height: baseRig.stageHeight + 0.41 } : p)),
    }, baseLook),
    null,
  );
  // Width 2.01 m
  assert.equal(
    recipeFromRig({
      ...baseRig,
      platforms: baseRig.platforms.map((p) => (p.id === 'easy-piece-1' ? { ...p, width: 2.01 } : p)),
    }, baseLook),
    null,
  );
  // sideWings true in warehouse
  const whRig = buildRigFromRecipe({ ...arenaBase, room: 'warehouse' });
  assert.equal(
    recipeFromRig({ ...whRig, ledWall: { ...whRig.ledWall, sideWings: true } }, baseLook),
    null,
  );
  // sideWings true in arena round-trips
  const arenaSides = parseEasyRecipe({ ...arenaBase, v: 2, sides: true });
  assert.equal(arenaSides.sides, true);
  assert.deepEqual(recipeFromRig(buildRigFromRecipe(arenaSides), lookFor(arenaSides)), arenaSides);

  // readPieces rejects unknown name/id
  assert.equal(readPieces([{ id: 'other-1', name: 'Wing', x: 0, z: 0, width: 2, depth: 2, height: 1 }], [], 1), null);
  assert.equal(readPieces([{ id: 'easy-piece-1', name: 'Unknown', x: 0, z: 0, width: 2, depth: 2, height: 1 }], [], 1), null);
  assert.equal(piecePlatforms([[1, 'b', 0, 0, 200, 200, 20]], { stageHeight: 1 }).length, 1);
  assert.equal(pieceProps([[1, 'm', 0, 0, 100, 0, 0]]).length, 1);
  assert.equal(easyPlatforms(arenaBase).length, 1);
  assert.equal(easyPiecesLost({ ...arenaBase, pieces: [[1, 'b', 9900, 0, 200, 200, 0]] }), 1);
});

test('Sprint 146 helpers: placePiece, removePiece, addPiece, and twinPiece', () => {
  const space = easyPieceSpace(arenaBase);

  // placePiece refuses overlap and deck that would knock out scenery, accepts swapping two pieces
  const wRight = newPiece([], 'w', 9, 0, space);
  const placed1 = placePiece([], [wRight], space);
  assert.ok(placed1);
  assert.equal(placePiece(placed1, [[2, 'b', 900, 0, 200, 200, 0]], space), null);

  const wLeft = [2, 'w', -900, 0, 400, 200, 0];
  const pair = placePiece(placed1, [wLeft], space);
  assert.equal(pair.length, 2);
  const swapped = placePiece(pair, [
    [wRight[0], 'w', -900, 0, 400, 200, 0],
    [2, 'w', 900, 0, 400, 200, 0],
  ], space);
  assert.ok(swapped);
  assert.equal(swapped.find((p) => p[0] === wRight[0])[2], -900);
  assert.equal(swapped.find((p) => p[0] === 2)[2], 900);

  // Star standing on a wing past D/2: removePiece refuses removing the wing, and placePiece refuses moving it out from under the star
  const frontWing = newPiece([], 'w', 9, 4.5, space);
  const placedFront = placePiece([], [frontWing], space);
  const starOnWing = placePiece(placedFront, [[2, 's', 900, 450, 60, 0, 0]], space);
  assert.ok(starOnWing);
  assert.equal(removePiece(starOnWing, frontWing[0], space), null);
  assert.equal(placePiece(starOnWing, [[frontWing[0], 'w', -900, 450, 400, 200, 0]], space), null);
  assert.equal(removePiece(starOnWing, 2, space).length, 1);

  // addPiece finds a legal place for each of the 8 kinds on each of the 4 starter stages
  for (const [kitName, kit] of Object.entries(EASY_KITS)) {
    const kitSpace = easyPieceSpace(kit);
    for (const spec of EASY_PIECE_KINDS) {
      const res = addPiece([], spec.kind, kitSpace);
      assert.ok(res && res.pieces.length === 1, `Expected addPiece(${spec.kind}) to fit on kit ${kitName}`);
    }
  }

  // Adding Wing twice puts the first on the right (+x) and the second on the left (-x)
  const w1 = addPiece([], 'w', space);
  assert.ok(w1);
  assert.ok(w1.pieces[0][2] > 0);
  const w2 = addPiece(w1.pieces, 'w', space);
  assert.ok(w2);
  const second = w2.pieces.find((p) => p[0] === w2.id);
  assert.ok(second[2] < 0);

  // twinPiece mirrors x and scenery turn (360 - turn) % 360
  const s1 = [[1, 's', 350, -100, 80, 45, 0]];
  const tw = twinPiece(s1, 1, space);
  assert.ok(tw);
  assert.deepEqual(tw.pieces.find((p) => p[0] === tw.id), [2, 's', -350, -100, 80, 315, 0]);
  // Within 0.25 m of centre returns null
  assert.equal(twinPiece([[1, 's', 20, -100, 80, 45, 0]], 1, space), null);

  // addPiece returns null immediately when already at EASY_SCENERY_MAX (6 scenery)
  const sixScenery = Array.from({ length: EASY_SCENERY_MAX }, (_, i) => [
    i + 1,
    'm',
    -500 + i * 200,
    -200,
    60,
    0,
    0,
  ]);
  assert.equal(addPiece(sixScenery, 'm', space), null);
  assert.equal(addPiece(sixScenery, 'a', space), null);
  assert.ok(addPiece(sixScenery, 'b', space));
});

test('Sprint 147 helpers: snapPiece closes edge gaps <= 0.35 m and carryPiece moves scenery with its deck', () => {
  const space = easyPieceSpace(arenaBase); // W=14 (edges ±7), D=7 (edges ±3.5)

  // Wing (4x2) right of main deck with 0.3 m gap: centre at x = 7 + 0.3 + 2 = 9.3
  const closeGap = snapPiece([1, 'w', 930, 0, 400, 200, 0], [], space, true);
  assert.equal(closeGap[2], 900); // snaps flush to main deck right edge (x = 7 + 2 = 9)

  // 0.4 m gap -> centre at x = 9.4 -> falls through to 0.5 m grid (9.5)
  const wideGap = snapPiece([1, 'w', 940, 0, 400, 200, 0], [], space, true);
  assert.equal(wideGap[2], 950);

  // Corner-to-corner near main deck (no Z overlap): doesn't snap X to main deck edge
  const cornerOnly = snapPiece([1, 'w', 930, 470, 400, 200, 0], [], space, true);
  assert.equal(cornerOnly[2], 950); // grid, not 900

  // Snap off rounds to 0.1 m
  const unsnapped = snapPiece([1, 'w', 934, 126, 400, 200, 0], [], space, false);
  assert.equal(unsnapped[2], 930);
  assert.equal(unsnapped[3], 130);

  // carryPiece moves a star standing on a wing by the same delta
  const wing = [1, 'w', 900, 0, 400, 200, 0];
  const star = [2, 's', 900, 0, 60, 0, 0];
  const moved = carryPiece([wing, star], 1, -9, 1);
  assert.deepEqual(moved, [
    [1, 'w', -900, 100, 400, 200, 0],
    [2, 's', -900, 100, 60, 0, 0],
  ]);
});

test('Sprint 148 helpers: copyPiece fallback beside original and mirrored applyPieceEdit changes both or neither', () => {
  const space = easyPieceSpace(arenaBase);

  // Centred piece can't be twinned -> copyPiece places it beside the original
  const centred = [[1, 'm', 0, -150, 80, 0, 0]];
  const copied = copyPiece(centred, 1, space);
  assert.ok(copied && copied.pieces.length === 2);
  const copyTuple = copied.pieces.find((p) => p[0] === copied.id);
  assert.ok(copyTuple[2] > 0 && copyTuple[3] === -150);

  // Mirrored edit: findMirrorTwin + applyPieceEdit changes both when both fit
  const pair = [
    [1, 'w', 900, 0, 400, 200, 0],
    [2, 'w', -900, 0, 400, 200, 0],
  ];
  assert.equal(findMirrorTwin(pair, 1)?.[0], 2);
  const raisedBoth = applyPieceEdit(pair, 1, [1, 'w', 900, 0, 400, 200, 40], space, true);
  assert.ok(raisedBoth);
  assert.equal(raisedBoth.pieces.find((p) => p[0] === 1)[6], 40);
  assert.equal(raisedBoth.pieces.find((p) => p[0] === 2)[6], 40);

  // When twin's mirrored move hits a blocker, neither piece changes
  const blocked = [
    ...pair,
    [3, 'b', -900, 200, 200, 200, 0],
  ];
  assert.equal(applyPieceEdit(blocked, 1, [1, 'w', 900, 100, 400, 200, 0], space, true), null);

  // Mirrored remove deletes both wings together
  const removedBoth = removePieceMirrored(pair, 1, space, true);
  assert.deepEqual(removedBoth, []);

  // Round 2 QA M1: resizing a deck edge leaves scenery in place (does NOT slide it with the deck centre)
  const wingWithStar = [
    [1, 'w', 900, 0, 400, 200, 0],
    [2, 's', 900, 0, 60, 0, 0],
  ];
  const resized = applyPieceEdit(wingWithStar, 1, [1, 'w', 875, 0, 350, 200, 0], space, false);
  assert.ok(resized);
  assert.equal(resized.pieces.find((p) => p[0] === 1)[2], 875);
  assert.equal(resized.pieces.find((p) => p[0] === 2)[2], 900);
});


test('Sprint 198: direct proposals diagnose the first failed rule, including unchanged pieces', () => {
  const space = easyPieceSpace(arenaBase);
  const boothZ = Math.round(DJ_BOOTH_Z * 100);
  const add = (pieces, ...changed) => proposePiecePlacement(pieces, space, {
    type: 'add', primaryId: changed[0][0], changed,
  });
  const edit = (pieces, candidate, mirror = false) => proposePiecePlacement(pieces, space, {
    type: 'edit', primaryId: candidate[0], candidate, mirror,
  });
  const wing = [1, 'w', 900, 0, 400, 200, 0];
  const twin = [2, 'w', -900, 0, 400, 200, 0];
  const rider = [3, 'm', 900, 0, 60, 0, 0];
  const riser = [1, 'r', 0, boothZ, 600, 300, 40];

  assert.deepEqual(add([wing], wing), { ok: false, code: 'invalid-intent', id: 1 });
  assert.deepEqual(add([], wing, wing), { ok: false, code: 'invalid-intent', id: 1 });
  assert.deepEqual(edit([], wing), { ok: false, code: 'missing-piece', id: 1 });
  assert.deepEqual(edit([wing], [1, 'b', 900, 0, 400, 200, 0]), { ok: false, code: 'invalid-intent', id: 1 });
  assert.deepEqual(add([], [1, 'b', 800.1, 0, 200, 200, 0]), { ok: false, code: 'invalid-intent', id: 1 });
  assert.deepEqual(add([], [1, 'b', 800, 0, 201, 200, 0]), { ok: false, code: 'normalization', id: 1 });
  assert.deepEqual(add([wing], [2, 'b', 900, 0, 200, 200, 0]), { ok: false, code: 'deck-overlap', id: 2 });
  assert.deepEqual(add([], [1, 'b', 100, boothZ, 200, 200, 20]), { ok: false, code: 'booth-overlap', id: 1 });
  assert.deepEqual(add([riser], [2, 'a', 0, boothZ, 100, 0, 0]), { ok: false, code: 'nonlevel-feet', id: 2 });
  assert.deepEqual(edit([wing], [1, 'w', 900, 0, 400, 200, 320]), { ok: false, code: 'height-clamp', id: 1 });
  assert.deepEqual(edit([wing], [1, 'w', 900, 0, 400, 200, 305]), { ok: false, code: 'normalization', id: 1 });
  assert.deepEqual(add([], [1, 'b', 1200, 0, 200, 200, 0]), { ok: false, code: 'out-of-bounds', id: 1 });
  assert.deepEqual(add([], [1, 'b', -400, -100, 200, 200, 0]), { ok: false, code: 'base-overlap', id: 1 });
  const star = [1, 's', 400, 0, 100, 0, 0];
  assert.deepEqual(add([star], [2, 's', 512, 112, 100, 90, 0]), { ok: false, code: 'scenery-overlap', id: 2 });
  // The permissive parser fixes duplicate IDs. Directly supplied duplicates make tuple matching ambiguous.
  assert.deepEqual(add([wing, [1, ...twin.slice(1)]], [3, 'b', 900, 300, 200, 200, 0]), {
    ok: false, code: 'does-not-fit',
  });
  const sceneryRow = Array.from({ length: 7 }, (_, index) => [index + 1, 'm', -600 + index * 200, -200, 60, 0, 0]);
  assert.deepEqual(add(sceneryRow.slice(0, 6), sceneryRow[6]), { ok: false, code: 'scenery-cap', id: 7 });
  assert.deepEqual(edit([wing, twin], [1, 'w', -900, 0, 400, 200, 0]), { ok: false, code: 'deck-overlap', id: 2 });

  const decks = Array.from({ length: 11 }, (_, index) => [
    index + 1, 'b', index % 2 ? 1000 : -1000, -200 + Math.floor(index / 2) * 200, 100, 100, 0,
  ]);
  const scenery = [12, 'm', 400, 0, 60, 0, 0];
  const full = [...decks, scenery];
  assert.equal(edit(full, [1, 'b', -1000, -200, 100, 100, 20]).ok, true);
  assert.deepEqual(add(full, [13, 'b', 1000, 800, 100, 100, 0]), { ok: false, code: 'piece-cap', id: 12 });

  const moved = [1, 'w', 900, 100, 400, 200, 0];
  const nextTwin = [2, 'w', -900, 100, 400, 200, 0];
  const nextRider = [3, 'm', 900, 100, 60, 0, 0];
  assert.deepEqual(add([], wing, twin), { ok: true, pieces: [wing, twin], changed: [wing, twin] });
  const mirrored = edit([wing, twin, rider], moved, true);
  assert.deepEqual(mirrored, { ok: true, pieces: [moved, nextTwin, nextRider], changed: [moved, nextRider, nextTwin] });
});
