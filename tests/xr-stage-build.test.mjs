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

const { EASY_KITS, parseEasyRecipe } = await compiler.ssrLoadModule('/src/data/easyBuild.ts');
const { XrStageBuild } = await compiler.ssrLoadModule('/src/xr/xrStageBuild.ts');

const aim = (from, to) => [
  { x: from[0], y: from[1], z: from[2] },
  { x: to[0] - from[0], y: to[1] - from[1], z: to[2] - from[2] },
];

test('Sprint 201: Mirror Wing checks rider-only viewer clearance, blocks holds and records one edit', () => {
  const pieces = [
    [1, 'w', 450, 400, 700, 100, 40],
    [3, 'b', 0, 600, 800, 200, 40],
    [5, 'b', 675, 200, 200, 200, 40],
    [6, 'b', -675, 200, 200, 200, 40],
    [7, 'a', 475, 400, 80, 45, 0],
  ];
  const recipe = { ...EASY_KITS.empty, v: 2, room: 'festival', widthM: 26, heightM: 8, pieces };
  const changes = [];
  const tool = new XrStageBuild(recipe, (next) => changes.push(next));
  try {
    const original = tool.result();
    const sourceRay = aim([1.2, 6, 4], [1.2, 2.6, 4]);
    assert.equal(tool.press(...sourceRay), true);
    assert.equal(tool.status().holding, true);
    assert.equal(tool.status().selected, 1);
    assert.equal(tool.status().canMirrorWing, false);
    assert.equal(tool.mirrorWing(), false);
    assert.equal(tool.status().holding, true);
    tool.release();
    assert.equal(tool.status().canMirrorWing, true);

    tool.setHeadPosition(-6.75, 2);
    tool.arm('b');
    assert.equal(tool.mirrorWing(), false);
    assert.equal(tool.status().armed, null);
    assert.equal(tool.status().hint, 'Step clear of the arch');
    assert.equal(tool.status().revision, 0);
    assert.equal(changes.length, 0);
    assert.deepEqual(tool.result(), original);

    tool.setHeadPosition(20, 20);
    assert.equal(tool.mirrorWing(), true);
    assert.equal(tool.status().hint, 'Wing mirrored');
    assert.equal(tool.status().selected, 2);
    assert.equal(tool.status().revision, 1);
    assert.equal(changes.length, 1);
    assert.deepEqual(tool.result().pieces.filter((p) => p[0] === 2 || p[0] === 4),
      [[2, 'w', -450, 400, 700, 100, 40], [4, 'a', -475, 400, 80, 315, 0]]);
    assert.equal(tool.mirrorWing(), false);
    assert.match(tool.status().hint, /already has a mirror twin/);
    assert.equal(changes.length, 1);
    assert.equal(tool.undo(), true);
    assert.equal(tool.status().selected, null);
    assert.equal(tool.status().canMirrorWing, false);
    assert.deepEqual(tool.result(), original);
    assert.equal(tool.undo(), false);
  } finally {
    tool.dispose();
  }
});

test('Sprint 201: clearance checks the last rider when Wing and riders have sparse IDs', () => {
  const pieces = [[1, 'w', 350, 450, 400, 200, 0], [3, 's', 255, 490, 35, 135, 0], [5, 'm', 390, 360, 35, 45, 0]];
  const changes = [];
  const tool = new XrStageBuild({ ...EASY_KITS.empty, v: 2, pieces }, (next) => changes.push(next));
  try {
    const original = tool.result();
    assert.equal(tool.press(...aim([1.7, 5, 4.5], [1.7, 2.2, 4.5])), true);
    tool.release();
    assert.equal(tool.status().selected, 1);
    tool.setHeadPosition(-4.4, 3.1);
    assert.equal(tool.mirrorWing(), false);
    assert.equal(tool.status().hint, 'Step clear of the marquee');
    assert.deepEqual(tool.result(), original);
    assert.equal(changes.length, 0);
    tool.setHeadPosition(20, 20);
    assert.equal(tool.mirrorWing(), true);
    assert.equal(tool.status().selected, 2);
    assert.equal(changes.length, 1);
    assert.deepEqual(tool.result().pieces.filter((p) => p[0] % 2 === 0), [
      [2, 'w', -350, 450, 400, 200, 0], [4, 's', -255, 490, 35, 225, 0], [6, 'm', -390, 360, 35, 315, 0],
    ]);
  } finally {
    tool.dispose();
  }
});

test('Sprint 154: XrStageBuild arms, places, rejects red, selects, deletes, undoes, caps at 12, and matches parseEasyRecipe', () => {
  const arena = { ...EASY_KITS.empty, room: 'arena' };
  const changes = [];
  const tool = new XrStageBuild(arena, (next) => changes.push(next));
  try {
    // 1. Arm Wing, press, aim beside main deck (x=9, z=0), release -> adds 1 piece
    tool.arm('w');
    assert.equal(tool.status().armed, 'w');
    const [o1, d1] = aim([9, 6, 4], [9, 1.6, 0]);
    tool.press(o1, d1);
    assert.equal(tool.status().ok, true);
    assert.equal(tool.release(), true);
    assert.equal(tool.status().count, 1);
    assert.equal(tool.status().armed, null);
    assert.equal(tool.status().selected, 1);
    assert.equal(changes.length, 1);
    assert.equal(tool.blocks(9, 0), true);
    assert.equal(tool.blocks(20, 20), false);

    // 2. Red box (overlapping main deck DJ booth at x=0, z=0.6) adds none and stays armed
    tool.arm('w');
    const [oRed, dRed] = aim([0, 6, 4], [0, 1.6, 0.6]);
    tool.press(oRed, dRed);
    assert.equal(tool.status().ok, false);
    assert.equal(tool.release(), false);
    assert.equal(tool.status().count, 1);
    assert.equal(tool.status().armed, 'w');
    tool.disarm();

    // 3. Select the placed wing, delete it, then undo -> restores piece
    const [oSel, dSel] = aim([9, 6, 4], [9, 1.2, 0]);
    assert.equal(tool.press(oSel, dSel), true);
    assert.equal(tool.status().selected, 1);
    assert.equal(tool.remove(), true);
    assert.equal(tool.status().count, 0);
    assert.equal(tool.undo(), true);
    assert.equal(tool.status().count, 1);

    // 4. Fill up to 12 pieces (decks + scenery on wings/blocks); 13th must be refused
    const spots = [
      ['w', -9, 0],
      ['b', -9, 2.0],
      ['b', 9, 2.0],
      ['b', -9, -2.0],
      ['b', 9, -2.0],
      ['b', -6, 4.5],
      ['b', 6, 4.5],
      ['b', -3, 4.5],
      ['b', 3, 4.5],
      ['m', -9, 0],
      ['m', 9, 0],
    ];
    for (const [kind, x, z] of spots) {
      if (tool.status().count >= 12) break;
      tool.arm(kind);
      const [o, d] = aim([x, 6, z + 3], [x, 1.6, z]);
      tool.press(o, d);
      assert.equal(tool.status().ok, true, `expected ${kind} at (${x}, ${z}) to fit`);
      tool.release();
    }
    assert.equal(tool.status().count, 12);

    tool.arm('b');
    const [o13, d13] = aim([0, 6, 9], [0, 1.6, 6]);
    tool.press(o13, d13);
    assert.equal(tool.status().ok, false);
    assert.equal(tool.release(), false);
    assert.equal(tool.status().count, 12);

    // 5. result() equals its own parseEasyRecipe
    const res = tool.result();
    assert.deepEqual(res, parseEasyRecipe(res));
  } finally {
    tool.dispose();
  }
});

test('Sprint 155: drag threshold, red revert, turn/raise/size/copy, 1 undo per drag, and info/error line', () => {
  const arena = { ...EASY_KITS.empty, room: 'arena' };
  const tool = new XrStageBuild(arena, () => {});
  try {
    // Place a wing at x=9, z=0
    tool.arm('w');
    const [o1, d1] = aim([9, 6, 4], [9, 1.6, 0]);
    tool.press(o1, d1);
    assert.equal(tool.release(), true);
    assert.equal(tool.status().count, 1);
    assert.match(tool.status().hint, /^Wing · /);

    // Drag of 0.1 m (< 0.15 m) only selects, pushes no undo
    const [os, ds] = aim([9, 6, 4], [9, 1.2, 0]);
    assert.equal(tool.press(os, ds), true);
    const [os2, ds2] = aim([9, 6, 4], [9.1, 1.2, 0]);
    tool.aim(os2, ds2);
    assert.equal(tool.release(), false);
    assert.equal(tool.lastOutcome, 'select');
    assert.equal(tool.result().pieces[0][2], 900);

    // Valid drag from right (x=9) to left (x=-9) commits as ONE undo step
    const [od1, dd1] = aim([9, 6, 4], [9, 1.2, 0]);
    tool.press(od1, dd1);
    const [odMid, ddMid] = aim([4, 6, 4], [4, 1.2, 0]);
    tool.aim(odMid, ddMid);
    const [od2, dd2] = aim([-9, 6, 4], [-9, 1.2, 0]);
    tool.aim(od2, dd2);
    assert.equal(tool.release(), true);
    assert.equal(tool.result().pieces[0][2], -900);

    // Drag over red (overlapping main deck DJ booth at x=0, z=0.6) reverts & sets error line
    const [or1, dr1] = aim([-9, 6, 4], [-9, 1.2, 0]);
    tool.press(or1, dr1);
    const [or2, dr2] = aim([0, 6, 4], [0, 1.2, 0.6]);
    tool.aim(or2, dr2);
    assert.equal(tool.status().ok, false);
    assert.equal(tool.status().hint, 'Clear the main stage');
    assert.equal(tool.status().errorActive, false);
    assert.equal(tool.release(), false);
    assert.equal(tool.lastOutcome, 'invalid');
    assert.equal(tool.result().pieces[0][2], -900);
    assert.equal(tool.status().hint, 'Clear the main stage');
    assert.equal(tool.status().errorActive, true);

    // Undo restores right side in ONE step
    assert.equal(tool.undo(), true);
    assert.equal(tool.result().pieces[0][2], 900);

    // Turn, higher, lower, bigger, smaller, copy
    const before = tool.result().pieces[0];
    assert.equal(tool.turn(), true);
    const turned = tool.result().pieces[0];
    assert.equal(turned[4], before[5]);
    assert.equal(turned[5], before[4]);

    assert.equal(tool.higher(), true);
    assert.equal(tool.result().pieces[0][6], 20);
    assert.match(tool.status().hint, /0\.2 m up/);
    assert.equal(tool.lower(), true);
    assert.equal(tool.result().pieces[0][6], 0);
    assert.equal(tool.status().canLower, false);

    assert.equal(tool.bigger(), true);
    assert.equal(tool.result().pieces[0][4], turned[4] + 50);
    assert.equal(tool.smaller(), true);
    assert.equal(tool.result().pieces[0][4], turned[4]);

    assert.equal(tool.copy(), true);
    assert.equal(tool.status().count, 2);

    // Non-deck scenery lift on held stick is a silent no-op (no error), and undo() clears drag state
    tool.arm('m');
    const [om, dm] = aim([9, 6, 4], [9, 1.8, 0]);
    tool.press(om, dm);
    assert.equal(tool.nudgeHeld(0, 1), true);
    assert.equal(tool.status().errorActive, false);
    assert.equal(tool.release(), true);
    const [osel, dsel] = aim([9, 6, 4], [9, 1.8, 0]);
    tool.press(osel, dsel);
    assert.equal(tool.status().holding, true);
    assert.equal(tool.undo(), true);
    assert.equal(tool.status().holding, false);
  } finally {
    tool.dispose();
  }
});

test('Sprint 184: off-plane drag fails closed, stick nudge cannot resurrect stale preview, reacquire restores, and release re-evaluates final ray', () => {
  const arena = { ...EASY_KITS.empty, room: 'arena' };
  const changes = [];
  const tool = new XrStageBuild(arena, (next) => changes.push(next));
  try {
    // Seed a wing at x=9, z=0
    tool.arm('w');
    const [o1, d1] = aim([9, 6, 4], [9, 1.6, 0]);
    tool.press(o1, d1);
    assert.equal(tool.release(o1, d1), true);
    assert.equal(changes.length, 1);

    // 1. Valid drag -> aim off-plane (up at sky) -> release fails closed with zero undo/change
    const [od1, dd1] = aim([9, 6, 4], [9, 1.2, 0]);
    assert.equal(tool.press(od1, dd1), true);
    const [odValid, ddValid] = aim([-9, 6, 4], [-9, 1.2, 0]);
    assert.equal(tool.aim(odValid, ddValid), true);
    const [odSky, ddSky] = aim([0, 2, 0], [0, 8, -1]);
    assert.equal(tool.aim(odSky, ddSky), false);
    assert.equal(tool.status().ok, false);
    assert.equal(tool.release(), false);
    assert.equal(tool.lastOutcome, 'invalid');
    assert.equal(tool.result().pieces[0][2], 900);
    assert.equal(changes.length, 1);
    assert.equal(tool.undo(), true); // pops initial placement, not a bogus drag
    assert.equal(tool.status().count, 0);

    // Re-place wing at x=9, z=0 for remaining checks
    tool.arm('w');
    tool.press(o1, d1);
    assert.equal(tool.release(o1, d1), true);
    const changesAfterSeed = changes.length;

    // 2. Stationary stick edit -> aim off-plane -> nudgeHeld stays invalid -> reacquire inside threshold restores & commits
    assert.equal(tool.press(od1, dd1), true);
    assert.equal(tool.nudgeHeld(1, 0), true);
    const editedW = tool.result().pieces[0][5];
    assert.equal(tool.aim(odSky, ddSky), false);
    assert.equal(tool.nudgeHeld(0, 1), false);
    assert.equal(tool.status().ok, false);
    // Reacquire within DRAG_START_M (0.05 m from start)
    const [odBack, ddBack] = aim([9, 6, 4], [9.05, 1.2, 0]);
    assert.equal(tool.aim(odBack, ddBack), true);
    assert.equal(tool.status().ok, true);
    assert.equal(tool.release(odBack, ddBack), true);
    assert.equal(tool.result().pieces[0][4], editedW);
    assert.equal(tool.result().pieces[0][6], 20);
    assert.equal(changes.length, changesAfterSeed + 1);

    // 3. Stick edit -> aim off-plane -> release fails closed
    const prevZ = tool.result().pieces[0][3];
    assert.equal(tool.press(od1, dd1), true);
    assert.equal(tool.nudgeHeld(0, 1), true);
    assert.equal(tool.aim(odSky, ddSky), false);
    assert.equal(tool.release(odSky, ddSky), false);
    assert.equal(tool.lastOutcome, 'invalid');
    assert.equal(tool.result().pieces[0][6], 20);
    assert.equal(tool.result().pieces[0][3], prevZ);

    // 4. Final release ray wins over earlier valid aim (no intervening aim call)
    assert.equal(tool.press(od1, dd1), true);
    assert.equal(tool.aim(odValid, ddValid), true);
    assert.equal(tool.release(odSky, ddSky), false);
    assert.equal(tool.lastOutcome, 'invalid');
    assert.equal(tool.result().pieces[0][2], 900);

    // Valid final release ray moves directly to the final spot
    assert.equal(tool.press(od1, dd1), true);
    const [odFinal, ddFinal] = aim([-9, 6, 4], [-9, 1.2, 0]);
    assert.equal(tool.release(odFinal, ddFinal), true);
    assert.equal(tool.result().pieces[0][2], -900);

    // 5. Armed placement re-evaluates final release pose
    tool.arm('b');
    const [obValid, dbValid] = aim([9, 6, 4], [9, 1.6, 0]);
    tool.press(obValid, dbValid);
    assert.equal(tool.status().ok, true);
    assert.equal(tool.release(odSky, ddSky), false);
    assert.equal(tool.lastOutcome, 'invalid');
    assert.equal(tool.status().count, 1);
    assert.equal(tool.status().armed, 'b');
    tool.disarm();

    // 6. Stationary click-to-select still works
    assert.equal(tool.press(odFinal, ddFinal), true);
    assert.equal(tool.release(odFinal, ddFinal), false);
    assert.equal(tool.lastOutcome, 'select');

    // 7. Unedited off-plane reacquire restores ok=true; stationary stick edit re-checks head clearance on release
    assert.equal(tool.press(odFinal, ddFinal), true);
    assert.equal(tool.aim(odSky, ddSky), false);
    assert.equal(tool.status().ok, false);
    const [odReacq, ddReacq] = aim([-9, 6, 4], [-9.05, 1.2, 0]);
    assert.equal(tool.aim(odReacq, ddReacq), true);
    assert.equal(tool.status().ok, true);
    assert.equal(tool.release(odReacq, ddReacq), false);
    assert.equal(tool.lastOutcome, 'select');

    // Lean head onto the wing after a stationary stick edit -> release must reject
    assert.equal(tool.press(odFinal, ddFinal), true);
    assert.equal(tool.nudgeHeld(1, 0), true);
    tool.setHeadPosition(-9, 0);
    assert.equal(tool.release(odFinal, ddFinal), false);
    assert.equal(tool.lastOutcome, 'invalid');
    tool.setHeadPosition(20, 20);

    // 8. Armed DJ riser lowered from 40 cm to 20 cm keeps 20 cm on release(o, d)
    tool.arm('r');
    const [oriser, driser] = aim([0, 6, 8], [0, 1.6, 5]);
    tool.press(oriser, driser);
    assert.equal(tool.nudgeHeld(0, -1), true);
    assert.equal(tool.release(oriser, driser), true);
    const riser = tool.result().pieces.find((p) => p[1] === 'r');
    assert.ok(riser);
    assert.equal(riser[6], 20);
  } finally {
    tool.dispose();
  }
});

test('Sprint 190: second-press move waits for release, previews cleanly, and cancels without mutating recipe or undo', () => {
  const arena = { ...EASY_KITS.empty, room: 'arena' };
  const changes = [];
  const tool = new XrStageBuild(arena, (next) => changes.push(next));
  try {
    // Seed and select a wing at x=9, z=0
    tool.arm('w');
    const [o1, d1] = aim([9, 6, 4], [9, 1.6, 0]);
    tool.press(o1, d1);
    assert.equal(tool.release(o1, d1), true);
    assert.equal(tool.status().selected, 1);
    assert.equal(changes.length, 1);
    const origTuple = [...tool.result().pieces[0]];

    // 1. Second press on free spot (-9, 0) enters move-hold with ZERO mutation and ZERO onChanged call
    const [oMove, dMove] = aim([-9, 6, 4], [-9, 1.6, 0]);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.lastOutcome, 'hold');
    assert.equal(tool.status().holding, true);
    assert.equal(tool.status().ok, true);
    assert.deepEqual(tool.result().pieces[0], origTuple);
    assert.equal(changes.length, 1);

    // 2. cancelHold leaves piece, URL/callback count, and undo stack untouched
    tool.cancelHold();
    assert.equal(tool.status().holding, false);
    assert.deepEqual(tool.result().pieces[0], origTuple);
    assert.equal(changes.length, 1);

    // 3. Off-surface release fails closed
    const [oSky, dSky] = aim([0, 2, 0], [0, 8, -1]);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.release(oSky, dSky), false);
    assert.equal(tool.lastOutcome, 'invalid');
    assert.deepEqual(tool.result().pieces[0], origTuple);
    assert.equal(changes.length, 1);

    // 4. arm() during move-hold clears the pending move without mutating
    assert.equal(tool.press(oMove, dMove), true);
    tool.arm('b');
    assert.equal(tool.status().holding, false);
    assert.equal(tool.status().armed, 'b');
    assert.deepEqual(tool.result().pieces[0], origTuple);
    assert.equal(changes.length, 1);
    tool.disarm();

    // 5. Valid head obstruction on release rejects cleanly
    tool.setHeadPosition(-9, 0);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.release(oMove, dMove), false);
    assert.equal(tool.lastOutcome, 'invalid');
    assert.deepEqual(tool.result().pieces[0], origTuple);
    tool.setHeadPosition(20, 20);

    // 6. Completed second-press move commits once and single undo restores exact original tuple
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.release(oMove, dMove), true);
    assert.equal(tool.lastOutcome, 'placed');
    assert.equal(tool.result().pieces[0][2], -900);
    assert.equal(changes.length, 2);

    // 7. No-op second-press move onto exact current spot pushes NO undo and fires NO onChanged
    const [oSame, dSame] = aim([-9, 6, 4], [-9, 1.6, 0]);
    assert.equal(tool.press(oSame, dSame), true);
    assert.equal(tool.release(oSame, dSame), false);
    assert.equal(tool.lastOutcome, 'select');
    assert.equal(changes.length, 2);

    assert.equal(tool.undo(), true);
    assert.deepEqual(tool.result().pieces[0], origTuple);
    assert.equal(tool.undo(), true); // pops original wing placement
    assert.equal(tool.status().count, 0);
  } finally {
    tool.dispose();
  }
});

test('Sprint 193: carried scenery previews live during wing moves, enforces rider head clearance, updates held hint, and resize does not carry', () => {
  const arena = { ...EASY_KITS.empty, room: 'arena' };
  const tool = new XrStageBuild(arena, () => {});
  const instancePositions = () => {
    const out = [];
    const mesh = tool.root.children[0];
    const arr = mesh.instanceMatrix.array;
    for (let i = 0; i < mesh.count; i++) {
      out.push({ x: arr[i * 16 + 12], y: arr[i * 16 + 13], z: arr[i * 16 + 14] });
    }
    return out;
  };
  try {
    // Place a wing at (9, 0) and a marquee ('m') riding on top of it at (9, 0)
    tool.arm('w');
    const [ow, dw] = aim([9, 6, 4], [9, 1.6, 0]);
    tool.press(ow, dw);
    assert.equal(tool.release(ow, dw), true);
    tool.arm('m');
    const [om, dm] = aim([9, 6, 4], [9, 1.6, 0]);
    tool.press(om, dm);
    assert.equal(tool.release(om, dm), true);
    const wingOrig = tool.result().pieces.find((p) => p[1] === 'w');
    const riderOrig = tool.result().pieces.find((p) => p[1] === 'm');
    assert.ok(wingOrig && riderOrig);

    // Select the wing edge (missing the centered marquee on top) and start a second-press move to (-9, 0)
    const [os, ds] = aim([10.2, 2, 4], [10.2, 0.5, 0]);
    assert.equal(tool.press(os, ds), true);
    assert.equal(tool.release(os, ds), false);
    assert.equal(tool.status().selected, wingOrig[0]);

    const [oMove, dMove] = aim([-9, 6, 4], [-9, 1.6, 0]);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.status().ok, true);
    // Mid-hold: BOTH the wing and carried marquee preview at x=-9 before release
    const midPositions = instancePositions();
    assert.equal(midPositions.length, 2);
    assert.ok(midPositions.every((p) => Math.abs(p.x - (-9)) < 0.2), `expected both at x=-9, got ${JSON.stringify(midPositions)}`);

    // Held-stick lift updates live elevation hint
    assert.equal(tool.nudgeHeld(0, 1), true);
    assert.match(tool.status().hint, /0\.2 m up/);

    // Cancel restores committed wing and rider back at x=9
    tool.cancelHold();
    const afterCancel = instancePositions();
    assert.ok(afterCancel.every((p) => Math.abs(p.x - 9) < 0.2), `expected both back at x=9, got ${JSON.stringify(afterCancel)}`);

    // Resize (smaller) does NOT carry the rider
    assert.equal(tool.smaller(), true);
    assert.equal(tool.result().pieces.find((p) => p[1] === 'm')[2], riderOrig[2]);

    // Head clearance check rejects a move when head stands inside the carried rider's destination
    tool.setHeadPosition(-9, 0);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.status().ok, false);
    assert.equal(tool.release(oMove, dMove), false);
    tool.setHeadPosition(20, 20);

    // Move commits cleanly and carries rider with the snapped wing
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.release(oMove, dMove), true);
    const wingAfter = tool.result().pieces.find((p) => p[1] === 'w');
    const riderAfter = tool.result().pieces.find((p) => p[1] === 'm');
    assert.ok(wingAfter[2] < -800);
    assert.equal(riderAfter[2], wingAfter[2]);

    // Deleting the wing fails cleanly with errorActive + invalid outcome if refused; remove() with no selection is a no-op
    assert.equal(tool.undo(), true); // wing back at 9
    assert.equal(tool.status().count, 2);
  } finally {
    tool.dispose();
  }
});

test('Wave 3 polish: rider-only head clearance isolates carried scenery from the wing footprint', () => {
  const recipe = {
    ...EASY_KITS.empty,
    room: 'festival',
    widthM: 26,
    heightM: 8,
    pieces: [
      [1, 'w', 900, 800, 400, 200, 0],
      [2, 'w', 495, 800, 400, 200, 0],
      [3, 'w', 1305, 800, 400, 200, 0],
      [4, 'a', 900, 800, 100, 0, 0],
      [5, 'w', -495, 800, 400, 200, 0],
      [6, 'w', -1305, 800, 400, 200, 0],
    ],
  };
  const tool = new XrStageBuild(recipe, () => {});
  try {
    assert.equal(tool.result().pieces.length, 6);
    const wingOrig = tool.result().pieces.find((p) => p[0] === 1);
    const archOrig = tool.result().pieces.find((p) => p[0] === 4);
    assert.ok(wingOrig && archOrig);

    // Removing support wing 2 leaves the arch's left foot unsupported, so remove() refuses cleanly with errorActive
    const [oSup, dSup] = aim([4.95, 2, 12], [4.95, 0.5, 8]);
    assert.equal(tool.press(oSup, dSup), true);
    assert.equal(tool.release(oSup, dSup), false);
    assert.equal(tool.status().selected, 2);
    const overStage = aim([0, 6, 0], [0, 1.6, 0]);
    tool.arm('w');
    assert.equal(tool.aim(...overStage), false);
    assert.equal(tool.remove(), false);
    assert.equal(tool.aim(...overStage), false);
    assert.equal(tool.status().hint, 'Move the scenery off this deck first');
    assert.equal(tool.status().errorActive, true);
    assert.equal(tool.status().armed, 'w');
    assert.equal(tool.status().count, 6);
    tool.suspendAim();
    assert.equal(tool.status().errorActive, false);
    assert.equal(tool.status().hint, 'Aim at the stage');
    assert.equal(tool.status().armed, 'w');
    assert.equal(tool.status().ok, false);
    const clear = aim([-9, 6, 8], [-9, 0, 8]);
    assert.equal(tool.aim(...clear), true, tool.status().hint);
    assert.equal(tool.status().errorActive, false);
    assert.deepEqual(tool.result().pieces, recipe.pieces);
    assert.equal(tool.undo(), false);
    tool.disarm();

    // Select wing 1 at (9, 8) (center is clear of arch feet at x=5.5 / x=12.5)
    const [os, ds] = aim([9, 2, 12], [9, 0.5, 8]);
    assert.equal(tool.press(os, ds), true);
    assert.equal(tool.release(os, ds), false);
    assert.equal(tool.status().selected, wingOrig[0]);

    // First verify the move is valid with head far away (so the next rejection isolates head clearance)
    const [oMove, dMove] = aim([-9, 6, 8], [-9, 0, 8]);
    tool.setHeadPosition(20, 20);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.status().ok, true);
    tool.cancelHold();

    // Stand at (-12.5, 8): strictly OUTSIDE moved wing's padded box [-11.3, -6.7], strictly INSIDE carried arch's box
    tool.setHeadPosition(-12.5, 8);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.status().ok, false);
    assert.equal(tool.status().hint, 'Step clear of the arch');
    assert.equal(tool.nudgeHeld(0, -1), false);
    assert.equal(tool.status().hint, 'Step clear of the arch');
    tool.setHeadPosition(-9, 8);
    assert.equal(tool.aim(oMove, dMove), false);
    assert.equal(tool.status().hint, 'Step clear of the wing');
    tool.setHeadPosition(-12.5, 8);
    assert.equal(tool.release(oMove, dMove), false);
    assert.equal(tool.status().hint, 'Step clear of the arch');
    assert.equal(tool.status().errorActive, true);

    // Stepping clear lets the exact same wing + carried arch move commit cleanly
    tool.setHeadPosition(20, 20);
    assert.equal(tool.press(oMove, dMove), true);
    assert.equal(tool.status().ok, true);
    assert.equal(tool.status().errorActive, false);
    assert.match(tool.status().hint, /^Wing · 4 × 2 m/);
    assert.equal(tool.release(oMove, dMove), true);
    const wingAfter = tool.result().pieces.find((p) => p[0] === 1);
    const archAfter = tool.result().pieces.find((p) => p[0] === 4);
    assert.ok(Math.abs(wingAfter[2] - (-900)) <= 25);
    assert.equal(archAfter[2], wingAfter[2]);
  } finally {
    tool.dispose();
  }
});


test('Sprint 198: copy refuses the first fitting destination near the viewer and undoes once after a safe copy', () => {
  for (const { original, firstCopy } of [
    { original: [1, 'w', 900, 0, 400, 200, 0], firstCopy: [2, 'w', -900, 0, 400, 200, 0] },
    { original: [1, 'b', 0, 750, 200, 200, 0], firstCopy: [2, 'b', 200, 750, 200, 200, 0] },
  ]) {
    const recipe = { ...EASY_KITS.empty, v: 2, room: 'arena', pieces: [original] };
    const changes = [];
    const tool = new XrStageBuild(recipe, (next) => changes.push(next));
    const x = original[2] / 100;
    const z = original[3] / 100;
    const select = aim([x, 6, z], [x, 1.6, z]);
    try {
      assert.equal(tool.press(...select), true);
      assert.equal(tool.release(...select), false);
      tool.setHeadPosition(firstCopy[2] / 100, firstCopy[3] / 100);
      assert.equal(tool.copy(), false);
      assert.match(tool.status().hint, /^Step clear of the (wing|floor block)$/);
      assert.deepEqual(tool.result().pieces, recipe.pieces);
      assert.equal(changes.length, 0);
      assert.equal(tool.undo(), false);

      tool.setHeadPosition(20, 20);
      assert.equal(tool.copy(), true);
      assert.deepEqual(tool.result().pieces.at(-1), firstCopy);
      assert.equal(tool.undo(), true);
      assert.deepEqual(tool.result().pieces, recipe.pieces);
      assert.equal(tool.undo(), false);
    } finally {
      tool.dispose();
    }
  }
});

test('armed ghost clears on refused and successful selected-piece actions', () => {
  const original = [1, 'w', 900, 0, 400, 200, 0];
  const select = aim([9, 6, 0], [9, 1.6, 0]);
  const place = aim([-9, 6, 5], [-9, 1.6, 5]);
  for (const [action, accepted, held] of [
    ['copy', false, false], ['copy', true, false],
    ['bigger', false, false], ['higher', true, false], ['copy', false, true],
  ]) {
    const edits = [];
    const tool = new XrStageBuild({ ...EASY_KITS.empty, v: 2, room: 'arena', pieces: [original] }, next => edits.push(next));
    try {
      assert.equal(tool.press(...select), true);
      assert.equal(tool.release(...select), false);
      const [boxes, outline] = tool.root.children;
      const selectColor = outline.material.color.getHex();
      if (action === 'copy' && !accepted) tool.setHeadPosition(-9, 0);
      tool.arm('w');
      if (held) assert.equal(tool.press(...place), true);
      else assert.equal(tool.aim(...place), true);
      assert.equal(tool.status().ok, true);
      assert.equal(boxes.count, 2);
      assert.equal(tool[action](), accepted, action);
      assert.equal(tool.status().armed, null);
      assert.equal(tool.status().ok, false);
      assert.equal(outline.visible, true);
      assert.equal(outline.material.color.getHex(), selectColor);
      assert.equal(boxes.count, action === 'copy' && accepted ? 2 : 1);
      assert.equal(tool.status().selected, action === 'copy' && accepted ? 2 : 1);
      if (!accepted) assert.deepEqual(tool.result().pieces, [original]);
      const versions = () => [boxes.instanceMatrix.version, boxes.instanceColor.version, outline.geometry.getAttribute('position').version];
      const stamped = versions();
      assert.equal(tool.release(...place), false);
      assert.deepEqual(versions(), stamped);
      assert.equal(edits.length, Number(accepted));
      assert.equal(tool.undo(), accepted);
      assert.deepEqual(tool.result().pieces, [original]);
      assert.equal(tool.undo(), false);
    } finally {
      tool.dispose();
    }
  }
});

test('Sprint 198: no-ray release uses current clearance and cannot recover a lost hit or a stale hold', () => {
  const recipe = { ...EASY_KITS.empty, v: 2, room: 'arena', pieces: [[1, 'w', 900, 0, 400, 200, 0]] };
  const changes = [];
  const tool = new XrStageBuild(recipe, (next) => changes.push(next));
  const select = aim([9, 6, 0], [9, 1.6, 0]);
  const move = aim([-9, 6, 0], [-9, 1.6, 0]);
  try {
    assert.equal(tool.press(...select), true);
    assert.equal(tool.aim(...move), true);
    tool.setHeadPosition(-9, 0);
    assert.equal(tool.release(), false);
    tool.setHeadPosition(20, 20);

    assert.equal(tool.press(...select), true);
    assert.equal(tool.aim(...move), true);
    assert.equal(tool.aim(...aim([-9, 6, 0], [-9, 8, 0])), false);
    assert.equal(tool.release(), false);
    assert.equal(changes.length, 0);
    assert.deepEqual(tool.result().pieces, recipe.pieces);

    assert.equal(tool.press(...select), true);
    assert.equal(tool.aim(...move), true);
    assert.equal(tool.higher(), true);
    assert.equal(tool.release(...move), false);
    assert.deepEqual(tool.result().pieces, [[1, 'w', 900, 0, 400, 200, 20]]);
    assert.equal(changes.length, 1);
    assert.equal(tool.undo(), true);
    assert.equal(tool.undo(), false);
  } finally {
    tool.dispose();
  }
});


test('Sprint 199: live XR feedback supersedes timed refusals and a valid aim clears placement refusals only', () => {
  const recipe = { ...EASY_KITS.empty, v: 2, room: 'arena', pieces: [[1, 'w', 900, 0, 400, 200, 0]] };
  const tool = new XrStageBuild(recipe, () => {});
  const good = aim([-9, 6, 0], [-9, 1.6, 0]);
  const overlap = aim([0, 6, 0], [0, 1.6, 0]);
  const noHit = aim([0, 6, 0], [0, 8, 0]);
  const select = aim([9, 6, 0], [9, 1.6, 0]);
  try {
    tool.arm('w');
    assert.equal(tool.aim(...overlap), false);
    assert.equal(tool.status().hint, 'Clear the main stage');
    assert.equal(tool.press(...overlap), true);
    assert.equal(tool.release(...overlap), false);
    assert.equal(tool.status().errorActive, true);
    assert.equal(tool.aim(...noHit), false);
    assert.equal(tool.status().hint, 'Aim at the stage');
    assert.equal(tool.aim(...good), true);
    assert.equal(tool.status().errorActive, false);
    assert.match(tool.status().hint, /^Wing: point/);

    assert.equal(tool.press(...overlap), true);
    assert.equal(tool.nudgeHeld(0, -1), false);
    assert.equal(tool.aim(...overlap), false);
    assert.equal(tool.status().hint, 'Deck height limit reached');
    assert.equal(tool.status(performance.now() + 3000).hint, 'Clear the main stage');
    assert.equal(tool.aim(...good), true);
    assert.equal(tool.status().hint, 'Deck height limit reached');
    assert.equal(tool.nudgeHeld(0, 1), true);
    assert.equal(tool.status().errorActive, false);
    assert.match(tool.status().hint, /^Wing: point/);
    tool.cancelHold();
    assert.equal(tool.status().errorActive, false);
    assert.match(tool.status().hint, /^Wing: point/);

    tool.press(...overlap);
    assert.equal(tool.release(...overlap), false);
    assert.equal(tool.status().errorActive, true);
    tool.cancelHold();
    assert.equal(tool.status().errorActive, false);
    assert.match(tool.status().hint, /^Wing: point/);
    tool.disarm();

    assert.equal(tool.press(...select), true);
    assert.equal(tool.aim(...overlap), false);
    assert.equal(tool.status().hint, 'Clear the main stage');
    assert.equal(tool.nudgeHeld(0, -1), false);
    assert.equal(tool.status().hint, 'Deck height limit reached');
    assert.equal(tool.aim(...good), true);
    assert.equal(tool.nudgeHeld(0, 1), true);
    assert.equal(tool.status().errorActive, false);
    assert.match(tool.status().hint, /0\.2 m up/);
    tool.cancelHold();

    assert.equal(tool.press(...select), true);
    assert.equal(tool.nudgeHeld(0, -1), false);
    assert.equal(tool.aim(...select), true);
    assert.equal(tool.status().hint, 'Deck height limit reached');
    assert.equal(tool.aim(...noHit), false);
    assert.equal(tool.status().hint, 'Deck height limit reached');
    assert.equal(tool.status(performance.now() + 3000).hint, 'Aim at the stage');
    assert.equal(tool.aim(...select), true);
    assert.equal(tool.status().hint, 'Deck height limit reached');
    assert.equal(tool.release(...noHit), false);
    assert.equal(tool.lastOutcome, 'select');
    assert.match(tool.status(performance.now() + 3000).hint, /^Wing · 4 × 2 m/);
    assert.deepEqual(tool.result().pieces, recipe.pieces);
  } finally {
    tool.dispose();
  }
});


test('Sprint 200: steady and sub-snap aim skip uploads, and a head clearance flip uploads only color', () => {
  const tool = new XrStageBuild({ ...EASY_KITS.empty, room: 'arena' }, () => {});
  const [boxes, outline] = tool.root.children;
  const outlinePosition = outline.geometry.getAttribute('position');
  const versions = () => [boxes.instanceMatrix.version, boxes.instanceColor.version, outlinePosition.version];
  const pointAt = (x) => aim([x, 5, 4], [x, 1.6, 0]);
  try {
    assert.equal(boxes.instanceColor, null);
    assert.equal(outline.visible, false);
    tool.arm('w');
    assert.equal(tool.press(...pointAt(9)), true);
    assert.equal(boxes.count, 1);
    assert.equal(outline.visible, true);
    const first = versions();
    assert.ok(first.every((version) => version > 0));
    const validColor = outline.material.color.getHex();
    const validRGB = boxes.instanceColor.array.slice(0, 3);
    for (let i = 0; i < 240; i++) {
      assert.equal(tool.aim(...pointAt(9 + (i % 2 ? 0.01 : -0.01))), true);
    }
    assert.deepEqual(versions(), first);

    tool.setHeadPosition(9, 0);
    assert.equal(tool.aim(...pointAt(9)), false);
    assert.match(tool.status().hint, /Step clear/i);
    assert.notEqual(outline.material.color.getHex(), validColor);
    assert.notDeepEqual(boxes.instanceColor.array.slice(0, 3), validRGB);
    const rejected = versions();
    assert.deepEqual(rejected, [first[0], first[1] + 1, first[2]]);
    for (let i = 0; i < 240; i++) {
      assert.equal(tool.aim(...pointAt(9)), false);
    }
    assert.deepEqual(versions(), rejected);

    tool.setHeadPosition(20, 20);
    assert.equal(tool.aim(...pointAt(9)), true);
    assert.equal(outline.material.color.getHex(), validColor);
    assert.deepEqual(boxes.instanceColor.array.slice(0, 3), validRGB);
    assert.deepEqual(versions(), [first[0], first[1] + 2, first[2]]);

    tool.cancelHold();
    assert.equal(boxes.count, 0);
    assert.equal(outline.visible, false);
    const canceled = versions();
    assert.equal(tool.aim(...pointAt(9)), true);
    assert.equal(boxes.count, 1);
    assert.equal(outline.visible, true);
    assert.deepEqual(versions(), canceled);
    assert.equal(tool.aim(...pointAt(-9)), true);
    assert.deepEqual(versions(), [canceled[0] + 1, canceled[1], canceled[2] + 1]);
    assert.equal(boxes.instanceMatrix.array[12], -9);
  } finally {
    tool.dispose();
  }
});

test('Sprint 200: live slots follow same-count rider moves, hover, head visibility and disposal', () => {
  const pieces = [[1, 'w', 900, 0, 300, 300, 0], [2, 'm', 900, 0, 100, 0, 0]];
  const tool = new XrStageBuild({ ...EASY_KITS.empty, room: 'arena', v: 2, pieces }, () => {});
  const [boxes, outline] = tool.root.children;
  const rootParent = boxes.parent.clone(false);
  rootParent.add(tool.root);
  const outlinePosition = outline.geometry.getAttribute('position');
  const versions = () => [boxes.instanceMatrix.version, boxes.instanceColor.version, outlinePosition.version];
  const disposed = new Set();
  for (const resource of [boxes, boxes.geometry, boxes.material, outline.geometry, outline.material]) {
    resource.addEventListener('dispose', () => disposed.add(resource));
  }
  const select = aim([10.2, 2, 4], [10.2, 0.5, 0]);
  const move = aim([-9, 5, 4], [-9, 1.6, 0]);
  try {
    assert.equal(boxes.count, 2);
    const initial = versions();
    assert.equal(tool.hover(...select), 1);
    assert.equal(tool.hover(...move), null);
    assert.deepEqual(versions(), initial);
    assert.equal(tool.press(...select), true);
    assert.equal(tool.release(...select), false);
    assert.equal(outline.visible, true);
    assert.deepEqual(versions(), [initial[0], initial[1], initial[2] + 1]);

    assert.equal(tool.press(...move), true);
    assert.equal(tool.status().ok, true);
    assert.equal(boxes.count, 2);
    assert.deepEqual([boxes.instanceMatrix.array[12], boxes.instanceMatrix.array[28]], [-9, -9]);
    const moved = versions();
    assert.ok(moved.every((version, i) => version > initial[i]));
    assert.equal(tool.aim(...move), true);
    assert.deepEqual(versions(), moved);

    tool.cancelHold();
    assert.equal(boxes.count, 2);
    assert.deepEqual([boxes.instanceMatrix.array[12], boxes.instanceMatrix.array[28]], [9, 9]);
    tool.setHeadPosition(9, 0);
    assert.equal(boxes.count, 0);
    assert.equal(outline.visible, false);
    const hidden = versions();
    tool.setHeadPosition(20, 20);
    assert.equal(boxes.count, 2);
    assert.equal(outline.visible, true);
    assert.deepEqual(versions(), hidden);
  } finally {
    tool.dispose();
  }
  assert.equal(tool.root.parent, null);
  assert.equal(disposed.size, 5);
});

test('Sprint 200: suspending aim clears a height refusal even after a natural miss', () => {
  const tool = new XrStageBuild({ ...EASY_KITS.empty, room: 'arena' }, () => assert.fail('unexpected edit'));
  const [boxes, outline] = tool.root.children;
  const versions = () => [boxes.instanceMatrix.version, boxes.instanceColor?.version, outline.geometry.getAttribute('position').version];
  const valid = aim([9, 5, 4], [9, 1.6, 0]);
  const blocked = aim([0, 5, 4], [0, 1.6, 0]);
  const miss = aim([0, 5, 0], [0, 8, 0]);
  const now = performance.now();
  try {
    tool.arm('w');
    assert.equal(tool.press(...valid), true);
    assert.equal(tool.nudgeHeld(0, -1), false);
    assert.equal(tool.aim(...miss), false);
    assert.equal(tool.status(now).hint, 'Deck height limit reached');
    const missed = versions();
    tool.suspendAim();
    assert.deepEqual(versions(), missed);
    assert.equal(tool.status(now).hint, 'Aim at the stage');
    assert.equal(tool.status(now).errorActive, false);
    assert.equal(tool.status().holding, true);
    assert.equal(tool.aim(...blocked), false);
    assert.equal(tool.status(now).hint, 'Clear the main stage');
    assert.equal(tool.aim(...valid), true);
    assert.equal(outline.visible, true);
    tool.suspendAim();
    assert.equal(tool.status().ok, false);
    assert.equal(outline.visible, false);
    assert.equal(boxes.count, 0);
    const suspended = versions();
    for (let i = 0; i < 100; i++) tool.suspendAim();
    assert.deepEqual(versions(), suspended);
    assert.equal(tool.aim(...valid), true);
    assert.equal(tool.undo(), false);
  } finally {
    tool.dispose();
  }
});

test('Sprint 200: suspended drags restore committed riders and retain pending edits', () => {
  const pieces = [[1, 'w', 900, 0, 300, 300, 0], [2, 'm', 900, 0, 100, 0, 0]];
  const edits = [];
  const tool = new XrStageBuild({ ...EASY_KITS.empty, room: 'arena', v: 2, pieces }, edit => edits.push(edit));
  const [boxes] = tool.root.children;
  const select = aim([10.2, 2, 4], [10.2, 0.5, 0]);
  const move = aim([-9, 5, 4], [-9, 1.6, 0]);
  const x = () => [boxes.instanceMatrix.array[12], boxes.instanceMatrix.array[28]];
  try {
    tool.press(...select);
    tool.suspendAim();
    assert.equal(tool.release(...select), false);
    assert.equal(tool.lastOutcome, 'select');
    assert.equal(edits.length, 0);

    assert.equal(tool.press(...move), true);
    assert.deepEqual(x(), [-9, -9]);
    tool.suspendAim();
    assert.deepEqual(x(), [9, 9]);
    assert.equal(tool.aim(...move), true);
    assert.deepEqual(x(), [-9, -9]);

    // A lift plus translation is a deck edit. Only a pure translation carries the rider.
    assert.equal(tool.nudgeHeld(0, 1), true);
    tool.suspendAim();
    assert.deepEqual(x(), [9, 9]);
    assert.deepEqual(tool.result().pieces, pieces);
    assert.equal(edits.length, 0);
    assert.equal(tool.aim(...move), true);
    assert.deepEqual(x(), [9, -9]);
    tool.suspendAim();
    assert.equal(tool.release(...move), true);
    assert.equal(edits.length, 1);
    const final = tool.result().pieces;
    assert.equal(final.find(piece => piece[0] === 1)[2], -900);
    assert.equal(final.find(piece => piece[0] === 1)[6], 20);
    assert.deepEqual(final.find(piece => piece[0] === 2), pieces[1]);
  } finally {
    tool.dispose();
  }
});

test('Sprint 200: a missing idle ray keeps completed placement feedback only until expiry', () => {
  const tool = new XrStageBuild({ ...EASY_KITS.empty, room: 'arena' }, () => assert.fail('unexpected edit'));
  const blocked = aim([0, 5, 4], [0, 1.6, 0]);
  try {
    tool.arm('w');
    assert.equal(tool.press(...blocked), true);
    assert.equal(tool.release(...blocked), false);
    const now = performance.now();
    const [boxes, outline] = tool.root.children;
    tool.suspendAim(now);
    assert.equal(tool.status(now).hint, 'Clear the main stage');
    assert.equal(tool.status(now).errorActive, true);
    assert.equal(boxes.count, 0);
    assert.equal(outline.visible, false);

    // A frame between release and tracking loss can recreate a rejected tuple.
    assert.equal(tool.aim(...blocked), false);
    assert.equal(boxes.count, 1);
    assert.equal(outline.visible, true);
    tool.suspendAim(now);
    assert.equal(tool.status(now).hint, 'Clear the main stage');
    assert.equal(tool.status(now).errorActive, true);
    assert.equal(boxes.count, 0);
    assert.equal(outline.visible, false);
    tool.suspendAim(now + 3000);
    assert.equal(tool.status(now + 3000).hint, 'Aim at the stage');
    assert.equal(tool.status(now + 3000).errorActive, false);
    assert.equal(tool.status().holding, false);
  } finally {
    tool.dispose();
  }
});

test('Sprint 200: sub-centimeter viewer movement changes clearance without rewriting geometry', () => {
  const changes = [];
  const tool = new XrStageBuild({ ...EASY_KITS.empty, room: 'arena' }, next => changes.push(next));
  const [boxes, outline] = tool.root.children;
  const point = aim([9, 5, 4], [9, 1.6, 0]);
  const versions = () => [boxes.instanceMatrix.version, boxes.instanceColor.version, outline.geometry.getAttribute('position').version];
  try {
    tool.setHeadPosition(11.304, 0);
    tool.arm('w');
    assert.equal(tool.press(...point), true);
    assert.equal(tool.status().ok, true);
    const outside = versions();
    tool.setHeadPosition(11.296, 0);
    assert.deepEqual(versions(), outside);
    assert.equal(tool.aim(...point), false);
    assert.equal(tool.status().hint, 'Step clear of the wing');
    assert.deepEqual(versions(), [outside[0], outside[1] + 1, outside[2]]);
    const inside = versions();
    for (let i = 0; i < 10; i++) {
      tool.setHeadPosition(11.296 + (i % 2) * 0.001, 0);
      assert.equal(tool.aim(...point), false);
    }
    assert.deepEqual(versions(), inside);
    assert.equal(tool.release(...point), false);
    assert.equal(tool.status().canUndo, false);
    assert.deepEqual(changes, []);
    tool.setHeadPosition(11.304, 0);
    assert.equal(tool.press(...point), true);
    assert.equal(tool.release(...point), true);
    assert.equal(changes.length, 1);
  } finally {
    tool.dispose();
  }
});

test('Sprint 200: tiny idle viewer steps accumulate for hiding committed boxes', () => {
  const tool = new XrStageBuild({ ...EASY_KITS.empty, room: 'arena', v: 2, pieces: [[1, 'w', 900, 0, 400, 200, 0]] }, () => {});
  const [boxes] = tool.root.children;
  try {
    tool.setHeadPosition(11.009, 0);
    assert.equal(boxes.count, 1);
    const version = boxes.instanceMatrix.version;
    for (const x of [11.006, 11.003, 11.0005]) {
      tool.setHeadPosition(x, 0);
      assert.equal(boxes.count, 1);
      assert.equal(boxes.instanceMatrix.version, version);
    }
    tool.setHeadPosition(10.997, 0);
    assert.equal(boxes.count, 0);
    tool.invalidateHeadPosition();
    tool.setHeadPosition(11.001, 0);
    assert.equal(boxes.count, 1);
  } finally {
    tool.dispose();
  }
});
