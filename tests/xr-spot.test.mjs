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

const { EASY_KITS, buildRigFromRecipe } = await compiler.ssrLoadModule('/src/data/easyBuild.ts');
const { computeVenueBounds, clubStandingArea } = await compiler.ssrLoadModule('/src/data/venueBounds.ts');
const { spotFromRay } = await compiler.ssrLoadModule('/src/xr/xrSpot.ts');

const aim = (from, to) => ({
  origin: { x: from[0], y: from[1], z: from[2] },
  direction: { x: to[0] - from[0], y: to[1] - from[1], z: to[2] - from[2] },
});

test('Sprint 153: spotFromRay handles decks, risers, side hits, obstacles, stands, crowd, and sky', () => {
  // 1. Main deck (valid, height = stageHeight)
  const arena = buildRigFromRecipe({ ...EASY_KITS.empty, room: 'arena' });
  const main = arena.platforms[0];
  const rMain = aim([0, 2.5, 10], [-3, main.height, 2.2]);
  const sMain = spotFromRay(arena, [], rMain.origin, rMain.direction, 0.25);
  assert.ok(sMain && sMain.viewpoint, 'main deck hit should be valid');
  assert.equal(sMain.y, main.height);
  assert.equal(sMain.viewpoint.id, 'spot');
  assert.equal(sMain.viewpoint.yawRad, 0.25);

  // 2. Raised riser (valid, height = stageHeight + up)
  const arenaRiser = {
    ...arena,
    platforms: [
      main,
      { id: 'riser', name: 'Riser', x: -4.5, z: -1, width: 3, depth: 3, height: main.height + 1.0 },
    ],
  };
  const rRiser = aim([-4.5, 6, 4], [-4.5, main.height + 1.0, -1]);
  const sRiser = spotFromRay(arenaRiser, [], rRiser.origin, rRiser.direction, 0);
  assert.ok(sRiser && sRiser.viewpoint, 'riser top should be valid');
  assert.equal(sRiser.y, main.height + 1.0);

  // 3. From floor (hand at 1.3 m) up at front of festival deck -> lands on deck top
  const fest = buildRigFromRecipe({ ...EASY_KITS.festival, stage: 'plain' });
  const festMain = fest.platforms[0];
  const frontZ = festMain.z + festMain.depth / 2;
  const rFestFront = aim([-4, 1.3, frontZ + 8], [-4, festMain.height * 0.7, frontZ]);
  const sFestFront = spotFromRay(fest, [], rFestFront.origin, rFestFront.direction, 0);
  assert.ok(sFestFront && sFestFront.viewpoint, 'festival front side hit should land on top');
  assert.equal(sFestFront.y, festMain.height);
  assert.ok(sFestFront.z <= frontZ - 0.55);

  // 4. From main deck up at side of a 2 m high riser
  const tallRiser = {
    ...arena,
    platforms: [
      main,
      { id: 'tall', name: 'Tall Riser', x: -4.5, z: -1, width: 3, depth: 3, height: main.height + 2.0 },
    ],
  };
  const rSide = aim([-4.5, main.height + 1.2, 3.0], [-4.5, main.height + 1.5, 0.5]);
  const sSide = spotFromRay(tallRiser, [], rSide.origin, rSide.direction, 0);
  assert.ok(sSide && sSide.viewpoint, 'side hit on 2 m riser should land on riser top');
  assert.equal(sSide.y, main.height + 2.0);

  // 5. Into DJ booth -> viewpoint: null
  const rBooth = aim([0, 4, 8], [0, main.height, 0.6]);
  const sBooth = spotFromRay(arena, [], rBooth.origin, rBooth.direction, 0);
  assert.ok(sBooth);
  assert.equal(sBooth.viewpoint, null);

  // 6. Onto leg of a turned arch -> viewpoint: null
  const rad = (45 * Math.PI) / 180;
  const legX = 3.0 + 3.5 * Math.cos(rad);
  const legZ = 0 - 3.5 * Math.sin(rad);
  const archArena = {
    ...arena,
    props: [{ id: 'a1', kind: 'arch', x: 3.0, z: 0, scale: 1, rotation: 45, color: '#ff00ff' }],
  };
  const rLeg = aim([legX, 5, legZ + 4], [legX, main.height, legZ]);
  const sLeg = spotFromRay(archArena, [], rLeg.origin, rLeg.direction, 0);
  assert.ok(sLeg);
  assert.equal(sLeg.viewpoint, null);

  // 7. Onto a club column -> viewpoint: null
  const club = buildRigFromRecipe(EASY_KITS.club);
  const clubBounds = computeVenueBounds(club);
  const col = clubStandingArea(clubBounds.halfWidth, club.stageDepth / 2).columns[0];
  const rCol = aim([col.x, 3, col.z + 3], [col.x, 0, col.z]);
  const sCol = spotFromRay(club, [], rCol.origin, rCol.direction, 0);
  assert.ok(sCol);
  assert.equal(sCol.viewpoint, null);

  // 8. Onto arena side stands at (25.5, 22) with no crowd -> viewpoint: null
  const rStands = aim([25.5, 6, 26], [25.5, 0, 22]);
  const sStands = spotFromRay(arena, [], rStands.origin, rStands.direction, 0);
  assert.ok(sStands);
  assert.equal(sStands.viewpoint, null);

  // 9. Into front row of crowd -> viewpoint: null
  const crowdObs = [{ x: 0, z: 12, y: 0, radius: 0.45, height: 1.75 }];
  const rCrowd = aim([0, 3, 15], [0, 0, 12]);
  const sCrowd = spotFromRay(arena, crowdObs, rCrowd.origin, rCrowd.direction, 0);
  assert.ok(sCrowd);
  assert.equal(sCrowd.viewpoint, null);

  // 10. Sky -> null
  const sSky = spotFromRay(arena, [], { x: 0, y: 1.6, z: 10 }, { x: 0, y: 0.5, z: -1 }, 0);
  assert.equal(sSky, null);
});
