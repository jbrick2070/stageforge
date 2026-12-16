import { after, test } from 'node:test';
import assert from 'node:assert/strict';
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
  parseDesignContent,
} = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { finalizeStage, finalizeStageVersions } = await compiler.ssrLoadModule('/src/data/stagePlan.ts');
const { pruneNativeStage } = await compiler.ssrLoadModule('/src/data/studioGeometry.ts');
const { computeVenueBounds } = await compiler.ssrLoadModule('/src/data/venueBounds.ts');
const {
  buildSceneRaySurfaces,
  castRayToScene,
  intersectRayAudienceZones,
  registerVenueRayResolver,
} = await compiler.ssrLoadModule('/src/data/sceneRays.ts');
const {
  computeSeatingInventory,
  createRectangularRoomShell,
  resolveSeatingBlock,
  resolveVenueWall,
  seatingInventoryCsv,
  VENUE_PROXY_DOCUMENTATION,
  VENUE_RAY_RESOLVER,
} = await compiler.ssrLoadModule('/src/data/venueArchitecture.ts');
const { evaluateLaserZones, evaluateStaticHeadMeasures } = await compiler.ssrLoadModule('/src/data/measure.ts');
const { evaluateLaserSafety } = await compiler.ssrLoadModule('/src/data/laserSafety.ts');
const { evaluatePreflight } = await compiler.ssrLoadModule('/src/data/preflight.ts');
const { exportStageSvg } = await compiler.ssrLoadModule('/src/data/stageDrawing.ts');
const { exportStageDxf } = await compiler.ssrLoadModule('/src/data/stageDxf.ts');
const {
  instantiateProductionTemplate,
  createProductionTemplate,
} = await compiler.ssrLoadModule('/src/data/productionTemplate.ts');
const { buildVenueArchitecture } = await compiler.ssrLoadModule('/src/engine/geometryBuilders.ts');
const { buildAuthoredVenueShellGroup } = await compiler.ssrLoadModule('/src/engine/venueShellMesh.ts');
const { exportStageGlb } = await compiler.ssrLoadModule('/src/engine/stageGlb.ts');
const { fitAuthoredOverhead } = await compiler.ssrLoadModule('/src/engine/fohFraming.ts');
const { ledPlacement } = await compiler.ssrLoadModule('/src/data/stageEquipment.ts');
const { planCrowdPlacement, resolveCrowdLayout, theatreSeatAnchors } = await compiler.ssrLoadModule('/src/data/crowdPlacement.ts');
const { worldwideCrowdWeights } = await compiler.ssrLoadModule('/src/data/crowdSettings.ts');
const { exportMvr, exportMvrDocument } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { createMvrXchangeProposal, resolveMvrXchangeProposal } = await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeReview.ts');
const { unzipSync, zipSync, strToU8 } = await import('fflate');

const createSharedMaterials = () =>
  new Proxy({}, { get: (cache, key) => (cache[key] ??= new THREE.MeshStandardMaterial()) });

await preloadAllShowSchemas();

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

const WALL_ID = '11111111-1111-4111-8111-111111111111';
const DOOR_ID = '22222222-2222-4222-8222-222222222222';
const BLOCK_ID = '33333333-3333-4333-8333-333333333333';
const AISLE_V_ID = '44444444-4444-4444-8444-444444444444';
const AISLE_C_ID = '55555555-5555-4555-8555-555555555555';
const WC_1_ID = '66666666-6666-4666-8666-666666666666';
const WC_2_ID = '77777777-7777-4777-8777-777777777777';

function sampleVenueStage(venue) {
  return {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [],
    screenEvents: [],
    venue,
  };
}

test('V4 persistence: venue-only stage survives pruning, finalize, v28 round-trip, saved design v10, and keeps v9 readable', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = sampleVenueStage({
    shell: {
      replaceProcedural: true,
      walls: [
        {
          id: WALL_ID,
          label: 'FOH partition',
          x1: -8,
          z1: 10,
          x2: 8,
          z2: 10,
          baseY: 0,
          height: 6,
          thickness: 0.4,
          material: 'acoustic',
          openings: [
            {
              id: DOOR_ID,
              kind: 'double_door',
              startOffsetM: 7,
              widthM: 2,
              heightM: 2.4,
              sillM: 0,
              label: 'Center entry',
            },
          ],
        },
      ],
      ceiling: { heightM: 8, minX: -10, maxX: 10, minZ: -6, maxZ: 12, material: 'dark' },
    },
  });

  // Venue-only stage must survive pruneNativeStage & finalizeStage
  assert.ok(pruneNativeStage(stage)?.venue?.shell?.walls?.length === 1);
  assert.deepEqual(finalizeStageVersions(rig, stage), [28]);
  const finalized = finalizeStage(rig, stage);
  assert.equal(finalized?.venue?.shell?.walls?.[0].id, WALL_ID);

  // Show file v28 round-trip
  const show = await makeShowFileAsync(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, finalized);
  assert.equal(show.version, 28);
  const reopened = await parseShowFileAsync(JSON.stringify(show));
  assert.deepEqual(reopened.stage?.venue, finalized?.venue);

  // Local saved design v10 round-trip
  const store = memoryStorage();
  writeSavedDesign({ current: { rig, stage: finalized } }, store);
  const rawStored = JSON.parse(store.getItem('stageforge.design.v1'));
  assert.equal(rawStored.version, 10);
  const readBack = readSavedDesign(store);
  assert.equal(readBack.status, 'ready');
  assert.deepEqual(readBack.record.current.stage?.venue, finalized?.venue);

  // Existing local saved design v9 remains readable (not marked corrupt!)
  const v9Store = memoryStorage();
  const v9Payload = {
    format: 'stageforge-local-design',
    version: 9,
    current: { rig },
  };
  v9Store.setItem('stageforge.design.v1', JSON.stringify(v9Payload));
  const v9Read = readSavedDesign(v9Store);
  assert.equal(v9Read.status, 'ready');
  assert.equal(v9Read.record.current.rig.name, rig.name);

  // Bad venue is rejected in BOTH show parse and saved-design parse
  const badDesign = {
    rig,
    stage: sampleVenueStage({
      shell: {
        walls: [{ id: WALL_ID, x1: 0, z1: 5, x2: 0.05, z2: 5, height: 4 }], // < 0.2 m!
      },
    }),
  };
  assert.throws(
    () => parseDesignContent(badDesign, { schemaVersion: 28, unitOverrideLevel: 2 }),
    /at least 0\.2 m/,
  );
  const badShow = structuredClone(show);
  badShow.stage.venue.shell.walls[0].x2 = badShow.stage.venue.shell.walls[0].x1 + 0.05;
  assert.throws(() => parseShowFile(JSON.stringify(badShow)), /at least 0\.2 m/);

  // Write-lowest: legacy rig without venue stays v1/v2, empty venue container strips cleanly
  const emptyVenueStage = sampleVenueStage({ shell: { walls: [] }, seating: { blocks: [] } });
  assert.equal(pruneNativeStage(emptyVenueStage), undefined);
  const legacyShow = makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, emptyVenueStage);
  assert.ok(legacyShow.version <= 3, `expected legacy version <= 3, got ${legacyShow.version}`);
  assert.equal(legacyShow.stage?.venue, undefined);
});

test('V4 production templates preserve stage.venue and re-mint every durable venue UUID', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = sampleVenueStage({
    shell: {
      walls: [
        {
          id: WALL_ID,
          label: 'Left wall',
          x1: -10,
          z1: -5,
          x2: -10,
          z2: 15,
          height: 7,
          openings: [{ id: DOOR_ID, kind: 'single_door', startOffsetM: 4, widthM: 1.2, heightM: 2.2 }],
        },
      ],
    },
    seating: {
      blocks: [
        {
          id: BLOCK_ID,
          label: 'Riser',
          origin: { x: 0, y: 0, z: 8 },
          yawDeg: 0,
          rows: 3,
          seatsPerRow: 6,
          rowPitchM: 0.9,
          seatPitchM: 0.5,
          risePerRowM: 0.2,
          aisles: [{ id: AISLE_V_ID, kind: 'vertical', afterIndex: 3, widthM: 1.0 }],
          wheelchairSpots: [{ id: WC_1_ID, row: 1, seat: 1, spanSeats: 2 }],
        },
      ],
    },
  });

  const packaged = await createProductionTemplate({
    templateName: 'Venue V4 Template',
    rig,
    stage,
    look: INITIAL_SHOW_STATE,
    cues: [],
    activeCueId: null,
    assets: [],
  });
  const inst = await instantiateProductionTemplate(new Uint8Array(await packaged.blob.arrayBuffer()));
  const v = inst.show.stage?.venue;
  assert.ok(v?.shell?.walls?.[0]);
  assert.ok(v?.seating?.blocks?.[0]);
  assert.notEqual(v.shell.walls[0].id, WALL_ID);
  assert.notEqual(v.shell.walls[0].openings[0].id, DOOR_ID);
  assert.notEqual(v.seating.blocks[0].id, BLOCK_ID);
  assert.notEqual(v.seating.blocks[0].aisles[0].id, AISLE_V_ID);
  assert.notEqual(v.seating.blocks[0].wheelchairSpots[0].id, WC_1_ID);
});

test('V4 validation rejects overlapping openings, duplicate IDs across rig/layout, seat cap overflow, and aisle-crossing wheelchair spots', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const portableLook = makeShowFile(rig, [], INITIAL_SHOW_STATE, null).look;
  const baseShow = (venue) => {
    const stage = sampleVenueStage(venue);
    return {
      $schema: 'https://jbrick2070.github.io/stageforge/schemas/show-v28.schema.json',
      format: 'stageforge-show',
      version: 28,
      rig,
      stage,
      cues: [],
      look: portableLook,
      activeCueId: null,
    };
  };

  // Overlapping openings on the same wall
  assert.throws(() => parseShowFile(JSON.stringify(baseShow({
    shell: {
      walls: [{
        id: WALL_ID,
        x1: -6, z1: 8, x2: 6, z2: 8, height: 5,
        openings: [
          { id: DOOR_ID, kind: 'single_door', startOffsetM: 2, widthM: 2, heightM: 2.2 },
          { id: WC_1_ID, kind: 'single_door', startOffsetM: 3.5, widthM: 2, heightM: 2.2 },
        ],
      }],
    },
  }))), /overlaps opening/);

  // Opening falling outside wall height (sillM + heightM > height)
  assert.throws(() => parseShowFile(JSON.stringify(baseShow({
    shell: {
      walls: [{
        id: WALL_ID,
        x1: -6, z1: 8, x2: 6, z2: 8, height: 3,
        openings: [{ id: DOOR_ID, kind: 'opening', startOffsetM: 2, widthM: 2, heightM: 2.2, sillM: 1.0 }],
      }],
    },
  }))), /outside the wall height/);

  // Duplicate ID against layout prop
  const dupLayout = baseShow({
    shell: { walls: [{ id: WALL_ID, x1: -6, z1: 8, x2: 6, z2: 8, height: 5 }] },
  });
  dupLayout.stage.layout = { props: [{ id: WALL_ID, x: 0, z: 0, type: 'scenic', height: 2 }] };
  assert.throws(() => parseShowFile(JSON.stringify(dupLayout)), /duplicates another show ID/);

  // Seating grid total > 8000 before removals (2 blocks of 80 x 60 = 9600)
  assert.throws(() => parseShowFile(JSON.stringify(baseShow({
    seating: {
      blocks: [
        { id: BLOCK_ID, label: 'B1', origin: { x: 0, y: 0, z: 5 }, yawDeg: 0, rows: 80, seatsPerRow: 60, rowPitchM: 0.9, seatPitchM: 0.5, risePerRowM: 0.15 },
        { id: WC_2_ID, label: 'B2', origin: { x: 0, y: 0, z: 20 }, yawDeg: 0, rows: 80, seatsPerRow: 60, rowPitchM: 0.9, seatPitchM: 0.5, risePerRowM: 0.15 },
      ],
    },
  }))), /8000 total grid seats/);

  // Wheelchair spot crossing a vertical aisle
  assert.throws(() => parseShowFile(JSON.stringify(baseShow({
    seating: {
      blocks: [{
        id: BLOCK_ID, label: 'B1', origin: { x: 0, y: 0, z: 6 }, yawDeg: 0,
        rows: 4, seatsPerRow: 8, rowPitchM: 0.9, seatPitchM: 0.5, risePerRowM: 0.15,
        aisles: [{ id: AISLE_V_ID, kind: 'vertical', afterIndex: 4, widthM: 1.2 }],
        wheelchairSpots: [{ id: WC_1_ID, row: 1, seat: 4, spanSeats: 2 }],
      }],
    },
  }))), /crosses a vertical aisle/);

  // Removed seat inside a wheelchair span
  assert.throws(() => parseShowFile(JSON.stringify(baseShow({
    seating: {
      blocks: [{
        id: BLOCK_ID, label: 'B1', origin: { x: 0, y: 0, z: 6 }, yawDeg: 0,
        rows: 4, seatsPerRow: 8, rowPitchM: 0.9, seatPitchM: 0.5, risePerRowM: 0.15,
        wheelchairSpots: [{ id: WC_1_ID, row: 2, seat: 3, spanSeats: 2 }],
        removedSeats: [{ row: 2, seat: 4 }],
      }],
    },
  }))), /inside a wheelchair spot/);
});

test('V4 ray casting: authored wall blocks, door opening passes, lintel blocks, yawed wall works, ceiling hits, and missing resolver fails closed', (t) => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega); // open-air, zero procedural walls
  const stage = sampleVenueStage({
    shell: {
      walls: [
        {
          id: WALL_ID,
          label: 'Stage right baffle',
          x1: -6,
          z1: 10,
          x2: 6,
          z2: 10,
          baseY: 0,
          height: 5,
          thickness: 0.4,
          openings: [
            { id: DOOR_ID, kind: 'double_door', startOffsetM: 5, widthM: 2, heightM: 2.5, sillM: 0, label: 'Center door' },
          ],
        },
        {
          id: WC_1_ID,
          label: 'Angled wing wall',
          x1: 8,
          z1: 6,
          x2: 14,
          z2: 12, // 45-degree diagonal wall, length = sqrt(72) ≈ 8.485 m
          baseY: 0,
          height: 5,
          thickness: 0.3,
          openings: [
            { id: WC_2_ID, kind: 'opening', startOffsetM: 3, widthM: 2.5, heightM: 2.5, sillM: 0 },
          ],
        },
      ],
      ceiling: { heightM: 9, minX: -12, maxX: 12, minZ: -6, maxZ: 14 },
    },
  });

  const surfaces = buildSceneRaySurfaces(rig, stage);
  assert.ok(surfaces.venue?.hasWallsOrCeiling);

  // 1. Solid pier of wall at x = -3, y = 1.5 -> hits front face at z = 10 - 0.2 = 9.8
  const solidHit = castRayToScene({ x: -3, y: 1.5, z: 0 }, { x: 0, y: 0, z: 1 }, surfaces);
  assert.equal(solidHit.kind, 'wall');
  assert.equal(solidHit.surfaceLabel, 'Stage right baffle');
  assert.ok(Math.abs(solidHit.distanceM - 9.8) < 1e-4, `expected 9.8 m, got ${solidHit.distanceM}`);

  // 2. Ray right through center door opening (s = 6 -> x = 0, y = 1.5) -> passes cleanly (no wall hit!)
  const doorPass = castRayToScene({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 0, z: 1 }, surfaces);
  assert.equal(doorPass.kind, 'none');

  // 3. Ray at x = 0, y = 3.5 (above 2.5 m door height, inside 5 m header lintel) -> blocked at z = 9.8!
  const lintelHit = castRayToScene({ x: 0, y: 3.5, z: 0 }, { x: 0, y: 0, z: 1 }, surfaces);
  assert.equal(lintelHit.kind, 'wall');
  assert.ok(Math.abs(lintelHit.distanceM - 9.8) < 1e-4);

  // 4. Yawed 45-degree wall: solid start near (9, 7) blocks; opening center near (11, 9) passes!
  const yawSolid = castRayToScene({ x: 9, y: 1.5, z: 2 }, { x: 0, y: 0, z: 1 }, surfaces);
  assert.equal(yawSolid.kind, 'wall');
  assert.equal(yawSolid.surfaceLabel, 'Angled wing wall');
  const yawPass = castRayToScene({ x: 11, y: 1.5, z: 2 }, { x: 0, y: 0, z: 1 }, surfaces);
  assert.equal(yawPass.kind, 'none');

  // 5. Authored ceiling hit inside bounds (from y=3 above festival 2.4 m deck) vs miss outside bounds
  const ceilHit = castRayToScene({ x: 0, y: 3, z: 4 }, { x: 0, y: 1, z: 0 }, surfaces);
  assert.equal(ceilHit.kind, 'ceiling');
  assert.ok(Math.abs(ceilHit.distanceM - 6) < 1e-4);
  const ceilMiss = castRayToScene({ x: 20, y: 3, z: 4 }, { x: 0, y: 1, z: 0 }, surfaces);
  assert.equal(ceilMiss.kind, 'none');

  // 6. replaceProcedural disables procedural shell ray planes without changing computeVenueBounds
  const clubRig = structuredClone(RIG_TEMPLATES.club_stage);
  const clubBaseBounds = computeVenueBounds(clubRig);
  const clubReplaced = buildSceneRaySurfaces(clubRig, sampleVenueStage({ shell: { replaceProcedural: true } }));
  assert.equal(clubReplaced.bounds.hasPhysicalWalls, false);
  assert.equal(clubReplaced.bounds.ceilingY, null);
  assert.deepEqual(clubReplaced.bounds.audienceZone, clubBaseBounds.audienceZone);

  // 7. Missing resolver fails closed (never silently falls back to flat zone!)
  t.after(() => registerVenueRayResolver(VENUE_RAY_RESOLVER));
  registerVenueRayResolver(null);
  assert.throws(() => buildSceneRaySurfaces(rig, stage), /Venue resolver not loaded/);
  assert.throws(() => evaluateLaserSafety(rig, INITIAL_SHOW_STATE.laser, { stage }), /Venue resolver not loaded/);
  registerVenueRayResolver(VENUE_RAY_RESOLVER);
});

test('V4 pure seating resolver: hand-counted inventory fixture + raised tier updates Measure, Pre-flight, and Laser Safety identically', () => {
  // Hand-counted fixture:
  // 5 rows x 10 seats = 50 grid cells
  // Vertical aisle after seat 5 (1.2 m), cross aisle after row 3 (1.4 m)
  // Wheelchair spots:
  //   WC1: row 1, seat 1, spanSeats 2, spanRows 1 -> covers 2 cells
  //   WC2: row 4, seat 8, spanSeats 2, spanRows 2 -> covers 4 cells (rows 4..5, seats 8..9)
  // Removed seats: (2, 10), (3, 1), (5, 5) -> 3 cells
  // Regular seats = 50 - (2 + 4 + 3) = 41
  // Wheelchair spots = 2 (separate), totalCapacity = 41 + 2 = 43
  const block = {
    id: BLOCK_ID,
    label: 'Raked stalls',
    origin: { x: 0, y: 0, z: 8 },
    yawDeg: 0,
    rows: 5,
    seatsPerRow: 10,
    rowPitchM: 0.95,
    seatPitchM: 0.52,
    risePerRowM: 0.6, // Row 5 topY = 4 * 0.6 = 2.4 m -> keep-out reaches 5.4 m!
    aisles: [
      { id: AISLE_V_ID, kind: 'vertical', afterIndex: 5, widthM: 1.2 },
      { id: AISLE_C_ID, kind: 'cross', afterIndex: 3, widthM: 1.4 },
    ],
    wheelchairSpots: [
      { id: WC_1_ID, row: 1, seat: 1, spanSeats: 2, label: 'Front ADA' },
      { id: WC_2_ID, row: 4, seat: 8, spanSeats: 2, spanRows: 2, label: 'Upper ADA' },
    ],
    removedSeats: [
      { row: 2, seat: 10 },
      { row: 3, seat: 1 },
      { row: 5, seat: 5 },
    ],
    materialStyle: 'theatre',
  };

  const resolved = resolveSeatingBlock(block);
  const inv = computeSeatingInventory({ blocks: [block] });
  assert.equal(inv.gridCells, 50);
  assert.equal(inv.wheelchairCoveredCells, 6);
  assert.equal(inv.removedSeats, 3);
  assert.equal(inv.regularSeats, 41);
  assert.equal(inv.wheelchairSpots, 2);
  assert.equal(inv.totalCapacity, 43);
  assert.equal(resolved.seats.length, 41);
  assert.equal(inv.planningNote, VENUE_PROXY_DOCUMENTATION.planningNote);

  // Axis convention: at yaw 0, total width = 10 * 0.52 + 1.2 = 6.4 m -> Seat 1 center at -3.2 + 0.26 = -2.94 m.
  const r2s1 = resolved.seats.find((s) => s.row === 2 && s.seat === 1);
  const r2s10 = resolved.seats.find((s) => s.row === 2 && s.seat === 10);
  assert.ok(r2s1 && Math.abs(r2s1.localX - -2.94) < 1e-6);
  assert.equal(r2s10, undefined, 'removed seat (2,10) must be omitted');
  assert.equal(r2s1.key, `${BLOCK_ID}:2:1`);

  // Raised seating tier safety parity across Measure, Pre-flight, and Laser Safety!
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  // Make a level/slightly-above-3m horizontal laser/head scenario aimed toward +Z over the raised rear tier (y ≈ 4.5 m).
  const look = structuredClone(INITIAL_SHOW_STATE);
  look.laser = {
    ...look.laser,
    enabled: true,
    intensity: 1,
    audienceScan: false,
    spreadX: 0.1,
    spreadY: 0.02,
    speed: 0.5,
    rotation: 0,
  };
  // Place one overhead laser at y = 4.6 m pointing level (+Z): clears flat floor (4.6 >= 3.0 m),
  // but enters the raised Row 5 keep-out (topY = 2.4 m -> keep-out ceiling = 5.4 m -> clearance = 2.2 m < 3.0 m!).
  rig.trussPods = [{
    ...structuredClone(RIG_TEMPLATES.club_stage.trussPods[0]),
    id: 'pod-test',
    name: 'Front Truss',
    x: 0,
    y: 4.84, // aperture originY = 4.84 - 0.24 = 4.60 m
    z: 2,
    width: 8,
    depth: 2,
    rotationY: 0,
    shape: 'box',
    fixtures: [
      { id: 'las-1', type: 'laser', count: 1, spacing: 1, catalogId: 'kvant-clubmax' },
    ],
  }];
  // Floor beam mounted on a 3.4 m arena deck aimed gently upward (+Z): clears flat floor (>= 3.4 m),
  // but breaches the raised seating keep-out when placed in the beam's path.
  rig.venue = 'arena';
  rig.stageHeight = 3.4;
  rig.platforms = undefined;
  rig.floorFx = [{ id: 'fbeam-1', name: 'Floor Beam', type: 'floor_beam', count: 1, spacing: 1, x: 0, z: 1.8 }];
  look.movementMode = 'manual';
  look.focusMarkId = null;
  look.manualPan = 0;
  look.manualTilt = 1.0; // floor beam tilted forward (~24 deg above horizontal) toward audience
  look.beamZoom = 0.05;

  const raisedStage = sampleVenueStage({
    seating: {
      blocks: [{ ...block, origin: { x: 0, y: 2.0, z: 6 } }],
    },
  });

  // Flat venue: laser clears 3.0 m
  const flatLaser = evaluateLaserSafety(rig, look.laser);
  const raisedLaser = evaluateLaserSafety(rig, look.laser, { stage: raisedStage });
  assert.ok(
    flatLaser.minClearanceM !== null && flatLaser.minClearanceM >= 3.0,
    `expected flat clearance >= 3.0 m, got ${flatLaser.minClearanceM}`,
  );
  assert.ok(
    raisedLaser.minClearanceM !== null && raisedLaser.minClearanceM < 3.0,
    `expected raised tier clearance < 3.0 m, got ${raisedLaser.minClearanceM}`,
  );

  // Measure laser zones and Pre-flight agree identically with Laser Safety
  const raisedZones = evaluateLaserZones(rig, look.laser, { stage: raisedStage });
  assert.equal(raisedZones.zones[0].safety.minClearanceM, raisedLaser.projectors[0].minClearanceM);

  const flatPreflight = evaluatePreflight({ rig, showState: look, cues: [] });
  const raisedPreflight = evaluatePreflight({ rig, showState: look, cues: [], stage: raisedStage });
  const flatLaserRow = flatPreflight.rows.find((r) => r.kind === 'laser');
  const raisedLaserRow = raisedPreflight.rows.find((r) => r.kind === 'laser');
  assert.notEqual(flatLaserRow.outcome, 'fail');
  assert.equal(raisedLaserRow.outcome, 'fail');

  // Measure static head clearance flips from >= 3.0 m (flat) to < 3.0 m breach (raised tier)
  const flatHeads = evaluateStaticHeadMeasures(rig, look);
  const raisedHeads = evaluateStaticHeadMeasures(rig, look, raisedStage);
  assert.ok(flatHeads.length > 0 && raisedHeads.length > 0);
  assert.equal(flatHeads[0].entersAudienceBelowThreshold, false);
  assert.equal(raisedHeads[0].entersAudienceBelowThreshold, true);
  assert.ok(
    (raisedHeads[0].minAudienceClearanceM ?? Infinity) < (flatHeads[0].minAudienceClearanceM ?? Infinity),
    'raised seating tier must lower moving-head audience clearance in Measure',
  );
  const flatBeamRow = flatPreflight.rows.find((r) => r.id === 'fixture:["floor","fbeam-1"]');
  const raisedBeamRow = raisedPreflight.rows.find((r) => r.id === 'fixture:["floor","fbeam-1"]');
  const hasAudienceBreachFinding = (row) => (row?.findings ?? []).some((f) => /audience/i.test(`${f.code ?? ''} ${f.message ?? ''}`));
  assert.equal(hasAudienceBreachFinding(flatBeamRow), false, 'flat floor should have no moving-head audience breach finding');
  assert.equal(hasAudienceBreachFinding(raisedBeamRow), true, 'raised seating tier must surface moving-head audience breach in Pre-flight');

  // Authored wall in front of laser must NEVER improve/occlude laser safety!
  const walledStage = sampleVenueStage({
    shell: {
      walls: [{ id: WALL_ID, x1: -10, z1: 5, x2: 10, z2: 5, height: 10 }],
    },
    seating: raisedStage.venue.seating,
  });
  const walledLaser = evaluateLaserSafety(rig, look.laser, { stage: walledStage });
  assert.equal(walledLaser.minClearanceM, raisedLaser.minClearanceM);
});

test('Small Proscenium Theatre LED sightline: keeps backdrop when screen is off, unobstructed FOH & Overhead when screen is on', () => {
  const mats = createSharedMaterials();
  const offRig = structuredClone(RIG_TEMPLATES.small_theatre);
  assert.equal(offRig.ledWall.enabled, false);

  // Screen OFF: cyclorama (0xc4c7ce) remains at -stageDepth/2 + 0.45 = -4.05 m
  const offVenue = buildVenueArchitecture(
    'theatre', 0, mats, offRig.stageWidth, offRig.stageDepth, offRig.stageHeight,
    undefined, 'high', 'library', null, undefined, false, undefined, { mainScreenOn: false },
  );
  const findCycZ = (group) => {
    const mesh = group.children.find((c) => c.isMesh && c.material?.color?.getHex?.() === 0xc4c7ce);
    if (!mesh) return null;
    mesh.geometry.computeBoundingBox();
    return (mesh.geometry.boundingBox.min.z + mesh.geometry.boundingBox.max.z) / 2;
  };
  const cycOffZ = findCycZ(offVenue.group);
  assert.ok(cycOffZ !== null, 'cyclorama plane must remain present when screen is off');
  assert.ok(Math.abs(cycOffZ - (-offRig.stageDepth / 2 + 0.45)) < 1e-4);

  // Screen ON: cyclorama & ground row recess behind LED wall (-4.10 m)
  const onRig = structuredClone(RIG_TEMPLATES.small_theatre);
  onRig.ledWall.enabled = true;
  const led = ledPlacement(onRig);
  const onVenue = buildVenueArchitecture(
    'theatre', 0, mats, onRig.stageWidth, onRig.stageDepth, onRig.stageHeight,
    undefined, 'high', 'library', null, undefined, false, undefined, { mainScreenOn: true },
  );
  const cycOnZ = findCycZ(onVenue.group);
  assert.ok(cycOnZ !== null, 'cyclorama remains behind stage house to mask upstage gap');
  assert.ok(cycOnZ < led.z - 0.5, `expected recessed cycZ < ${led.z - 0.5}, got ${cycOnZ}`);

  // Build scene with deck + LED screen + theatre house, and verify Three.js raycasts from FOH and Overhead hit LED wall & deck FIRST!
  const scene = new THREE.Scene();
  scene.add(onVenue.group);
  const deckMesh = new THREE.Mesh(
    new THREE.BoxGeometry(onRig.stageWidth, onRig.stageHeight, onRig.stageDepth),
    new THREE.MeshBasicMaterial(),
  );
  deckMesh.name = 'TestDeck';
  deckMesh.position.set(0, onRig.stageHeight / 2, 0);
  scene.add(deckMesh);

  const ledMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(led.width, led.height),
    new THREE.MeshBasicMaterial(),
  );
  ledMesh.name = 'TestLedWall';
  ledMesh.position.set(led.x, led.y, led.z);
  scene.add(ledMesh);
  scene.updateMatrixWorld(true);

  const raycaster = new THREE.Raycaster();
  const checkFirstHit = (eye, target, expectedName, label) => {
    const dir = target.clone().sub(eye).normalize();
    raycaster.set(eye, dir);
    const hits = raycaster.intersectObjects(scene.children, true);
    assert.ok(hits.length > 0, `${label}: expected a ray hit`);
    assert.equal(hits[0].object.name, expectedName, `${label}: obstructed before ${expectedName} at dist ${hits[0].distance.toFixed(2)} m`);
  };

  // FOH eye inside Small Proscenium Theatre
  const fohEye = new THREE.Vector3(1.2, Math.min(6.6, 10.5 * 0.45 + 1), 15.5);
  checkFirstHit(fohEye, new THREE.Vector3(0, led.y, led.z), 'TestLedWall', 'FOH -> LED center');
  checkFirstHit(fohEye, new THREE.Vector3(0, led.y + led.height / 2 - 0.1, led.z), 'TestLedWall', 'FOH -> LED top');
  checkFirstHit(fohEye, new THREE.Vector3(0, onRig.stageHeight, 0), 'TestDeck', 'FOH -> Deck center');

  // Overhead camera from fitAuthoredOverhead
  const screenBox = new THREE.Box3().setFromObject(ledMesh);
  const overhead = fitAuthoredOverhead(deckMesh, screenBox, 16 / 9, 10.5, 8.2, 50, onRig);
  checkFirstHit(overhead.position, new THREE.Vector3(0, led.y, led.z), 'TestLedWall', 'Overhead -> LED center');
  checkFirstHit(overhead.position, new THREE.Vector3(0, led.y + led.height / 2 - 0.1, led.z), 'TestLedWall', 'Overhead -> LED top');
  checkFirstHit(overhead.position, new THREE.Vector3(0, onRig.stageHeight, 0), 'TestDeck', 'Overhead -> Deck center');
});

test('V4 lazy 3D mesh builder stays <= 7 draws and SVG/DXF plan exports include authored walls & door gaps', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const shell = createRectangularRoomShell({
    minX: -10, maxX: 10, minZ: -6, maxZ: 14, heightM: 8, includeCeiling: true, includeRearDoor: true,
  });
  const stage = sampleVenueStage({ shell });

  const meshGroup = buildAuthoredVenueShellGroup(stage.venue);
  assert.ok(meshGroup);
  let drawCalls = 0;
  meshGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh) drawCalls++;
  });
  assert.ok(drawCalls > 0 && drawCalls <= 7, `expected 1..7 merged draws, got ${drawCalls}`);

  // Solid boxes count: Rear wall with 1 full-height door decomposes into left pier + header lintel + right pier = 3 boxes
  const rearWall = shell.walls.find((w) => w.openings?.length);
  assert.ok(rearWall);
  const resolvedRear = resolveVenueWall(rearWall);
  assert.equal(resolvedRear.solidBoxes.length, 3);

  const svg = exportStageSvg(rig, stage);
  assert.match(svg, /data-object="venue:shell"/);
  assert.match(svg, /stroke-dasharray/);

  const dxf = exportStageDxf(rig, stage);
  assert.match(dxf, /VENUE_WALLS/);
});

test('V4 regression: yawed seating block ray/keep-out math and theatre GLB export with authored shell', async (t) => {
  // Yawed 90 deg seating block at origin (10, 0, 10): local +Z maps to world +X, local +X maps to world -Z.
  // 2 rows (rowPitchM = 1.0, risePerRowM = 2.0): Row 2 spans local z in [1, 2] -> world x in [11, 12], topY = 2.0 m!
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  const yawStage = sampleVenueStage({
    seating: {
      blocks: [{
        id: BLOCK_ID,
        label: 'Side balcony',
        origin: { x: 10, y: 0, z: 10 },
        yawDeg: 90,
        rows: 2,
        seatsPerRow: 4,
        rowPitchM: 1.0,
        seatPitchM: 0.5,
        risePerRowM: 2.0,
      }],
    },
  });
  const surfaces = buildSceneRaySurfaces(rig, yawStage);
  // Downward ray at (11.5, 6, 10) hits Row 2 top at y = 2.0 (distance = 4.0 m).
  const hit = castRayToScene({ x: 11.5, y: 6, z: 10 }, { x: 0, y: -1, z: 0 }, surfaces);
  assert.equal(hit.kind, 'deck');
  assert.equal(hit.surfaceLabel, 'Side balcony Row 2');
  assert.ok(Math.abs(hit.distanceM - 4.0) < 1e-4, `expected 4.0 m hit, got ${hit.distanceM}`);

  // Horizontal ray at y = 4.2 m along +X through (11.5, 4.2, 10): clears flat floor (4.2 m),
  // but over Row 2 (topY = 2.0 m) has exact clearance 4.2 - 2.0 = 2.2 m (< 3.0 m)!
  const crossing = intersectRayAudienceZones(
    { x: 0, y: 4.2, z: 10 },
    { x: 1, y: 0, z: 0 },
    surfaces.bounds.audienceZone,
    surfaces.venue,
    25,
  );
  assert.equal(crossing.enters, true);
  assert.ok(Math.abs(crossing.minClearanceM - 2.2) < 1e-4, `expected 2.2 m clearance, got ${crossing.minClearanceM}`);

  // Theatre GLB export preserves authored venue shell when stageGlb rebuilds empty theatre house
  const mats = createSharedMaterials();
  const tRig = structuredClone(RIG_TEMPLATES.small_theatre);
  tRig.ledWall.enabled = true;
  const venueBuild = buildVenueArchitecture(
    'theatre', 0, mats, tRig.stageWidth, tRig.stageDepth, tRig.stageHeight,
    undefined, 'high', 'library', null, undefined, false, undefined, { mainScreenOn: true },
  );
  const shell = createRectangularRoomShell({ minX: -9, maxX: 9, minZ: -6, maxZ: 14, heightM: 8 });
  const shellGroup = buildAuthoredVenueShellGroup({ shell });
  assert.ok(shellGroup);
  venueBuild.group.add(shellGroup);

  const prevFileReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      void blob.arrayBuffer().then((result) => {
        this.result = result;
        this.onloadend?.();
      });
    }
  };
  t.after(() => { globalThis.FileReader = prevFileReader; });

  const blob = await exportStageGlb(tRig, [venueBuild.group], mats);
  const glbBytes = new Uint8Array(await blob.arrayBuffer());
  assert.ok(glbBytes.length > 100);
  // Decode glTF JSON chunk (bytes 20..20+jsonLen) to verify Authored Venue Shell node survived theatre rebuild!
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  const jsonLen = view.getUint32(12, true);
  const gltfJson = new TextDecoder().decode(glbBytes.subarray(20, 20 + jsonLen));
  assert.match(gltfJson, /Authored Venue Shell/);
});

test('Sprint 58: Sprint 88 seating materials, merged-run 8000-seat Quest budget, CSV/SVG/DXF exports, and procedural seating/crowd suppression', async () => {
  const { readFile } = await import('node:fs/promises');

  // 1. Sprint 88 seating material reuse across arena/theatre/club styles & vertex-color AO
  const multiStyleSeating = {
    blocks: [
      {
        id: BLOCK_ID,
        label: '=VIP, "Arena"',
        origin: { x: 0, y: 0, z: 8 },
        yawDeg: 0,
        rows: 5,
        seatsPerRow: 10,
        rowPitchM: 0.95,
        seatPitchM: 0.52,
        risePerRowM: 0.25,
        aisles: [{ id: AISLE_V_ID, kind: 'vertical', afterIndex: 5, widthM: 1.2 }],
        wheelchairSpots: [{ id: WC_1_ID, row: 1, seat: 1, spanSeats: 2, label: 'ADA 1' }],
        removedSeats: [{ row: 3, seat: 7 }],
        materialStyle: 'arena',
      },
      {
        id: WC_2_ID,
        label: 'Theatre stalls',
        origin: { x: -10, y: 0, z: 10 },
        yawDeg: 15,
        rows: 3,
        seatsPerRow: 6,
        rowPitchM: 0.92,
        seatPitchM: 0.52,
        risePerRowM: 0.17,
        materialStyle: 'theatre',
      },
    ],
  };

  const meshGroup = buildAuthoredVenueShellGroup({ seating: multiStyleSeating });
  assert.ok(meshGroup);
  const arenaSeats = meshGroup.getObjectByName('Authored seats (arena)');
  const theatreSeats = meshGroup.getObjectByName('Authored seats (theatre)');
  const wcMesh = meshGroup.getObjectByName('Authored wheelchair spots');
  assert.ok(arenaSeats?.isMesh && theatreSeats?.isMesh && wcMesh?.isMesh);
  assert.equal(arenaSeats.material.name, 'Arena seats');
  assert.equal(arenaSeats.material.vertexColors, true);
  assert.equal(arenaSeats.material.userData.staticVenueColors, true);
  assert.ok(arenaSeats.geometry.getAttribute('color')?.count > 0, 'Sprint 88 AO vertex colors must be populated');
  assert.equal(theatreSeats.material.name, 'Theatre seats');
  assert.equal(theatreSeats.material.vertexColors, true);

  // 2. Quest 3S / XR triangle budget: 8,000-seat arena with 3 vertical aisles uses merged seat runs!
  const megaSeating = {
    blocks: [{
      id: BLOCK_ID,
      label: 'Full Arena Bowl',
      origin: { x: 0, y: 0, z: 8 },
      yawDeg: 0,
      rows: 80,
      seatsPerRow: 100, // 8,000 grid cells (exact cap!)
      rowPitchM: 0.9,
      seatPitchM: 0.5,
      risePerRowM: 0.18,
      aisles: [
        { id: AISLE_V_ID, kind: 'vertical', afterIndex: 25, widthM: 1.2 },
        { id: AISLE_C_ID, kind: 'vertical', afterIndex: 50, widthM: 1.2 },
        { id: WC_1_ID, kind: 'vertical', afterIndex: 75, widthM: 1.2 },
      ],
      materialStyle: 'arena',
    }],
  };
  const megaGroup = buildAuthoredVenueShellGroup({ seating: megaSeating });
  let megaDraws = 0;
  let megaTris = 0;
  megaGroup.traverse((obj) => {
    if (obj.isMesh) {
      megaDraws++;
      const idx = obj.geometry.getIndex();
      megaTris += idx ? idx.count / 3 : obj.geometry.getAttribute('position').count / 3;
    }
  });
  assert.ok(megaDraws <= 4, `expected <= 4 draws for 8,000-seat bowl, got ${megaDraws}`);
  assert.ok(megaTris < 25_000, `expected merged-run 8,000-seat bowl < 25,000 tris (Quest budget), got ${megaTris}`);

  // 3. Procedural seating suppression on theatre and arena
  const mats = createSharedMaterials();
  const tRig = structuredClone(RIG_TEMPLATES.small_theatre);
  const tHidden = buildVenueArchitecture(
    'theatre', 0, mats, tRig.stageWidth, tRig.stageDepth, tRig.stageHeight,
    undefined, 'high', 'library', null, undefined, false, undefined, { hideProceduralSeating: true },
  );
  assert.equal(tHidden.seated, false);
  assert.equal(tHidden.group.children.some((c) => c.isMesh && c.material?.color?.getHex?.() === 0x4b1a21), false);

  const aRig = structuredClone(RIG_TEMPLATES.arena_mainstage);
  const aHidden = buildVenueArchitecture(
    'arena', 0, mats, aRig.stageWidth, aRig.stageDepth, aRig.stageHeight,
    undefined, 'high', 'library', null, undefined, false, undefined, { hideProceduralSeating: true },
  );
  assert.equal(aHidden.group.children.some((c) => c.isMesh && c.material?.name === 'Arena seats'), false);

  // 4. Explicit seated theatre crowd rejected when seating.replaceProcedural is true
  const portableTheatreLook = makeShowFile(tRig, [], INITIAL_SHOW_STATE, null).look;
  const firstTheatreSeat = theatreSeatAnchors(tRig)[0];
  assert.ok(firstTheatreSeat, 'small_theatre should expose procedural seat anchors');
  const badCrowdShow = {
    $schema: 'https://jbrick2070.github.io/stageforge/schemas/show-v28.schema.json',
    format: 'stageforge-show',
    version: 28,
    rig: tRig,
    stage: sampleVenueStage({ seating: { replaceProcedural: true, blocks: [] } }),
    crowd: {
      generatorVersion: 2,
      seed: 1,
      zones: [],
      exclusions: [],
      placements: [{
        id: 'seated-1',
        modelId: 'stageforge-human-v1',
        pose: 'seated',
        seatId: firstTheatreSeat.id,
        yaw: 0,
      }],
    },
    cues: [],
    look: portableTheatreLook,
    activeCueId: null,
  };
  assert.throws(() => parseShowFile(JSON.stringify(badCrowdShow)), /seating\.replaceProcedural/);

  // 5. Seating CSV formula guarding + hand-counted totals + SVG/DXF exports + Desktop suffix registration
  const csv = seatingInventoryCsv(multiStyleSeating, 'Arena Show');
  assert.equal(csv.charCodeAt(0), 0xfeff, 'CSV must include UTF-8 BOM');
  assert.match(csv, /"'=VIP, ""Arena"""/, 'CSV must neutralize leading = formula characters');
  assert.match(csv, /TOTAL,All authored blocks,,,,,,68,65,1,2,1,66,/);
  assert.match(csv, /planning guidance only/i);

  const stage = sampleVenueStage({ seating: multiStyleSeating });
  assert.match(exportStageSvg(aRig, stage), /data-object="venue:seating"/);
  assert.match(exportStageDxf(aRig, stage), /VENUE_SEATING/);

  const mainCjs = await readFile(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.match(mainCjs, /\['\.seating-inventory\.csv',\s*'Export seating inventory'/);
});

test('Wave L review regressions (B1, H1, H2, H3, M1, M2, M3, L1, L3 + yawed seating & GLB)', async () => {
  await preloadAllShowSchemas();

  // B1 & H1 & H2: MVR v7 export/import round-trip + StageForge & third-party MVR-xchange preservation
  const arenaRig = structuredClone(RIG_TEMPLATES.arena_mainstage);
  const venueStage = sampleVenueStage({
    shell: {
      replaceProcedural: false,
      walls: [{
        id: '11111111-1111-4111-8111-111111111111',
        label: 'North Wall',
        x1: -10, z1: -12, x2: 10, z2: -12,
        height: 8, thickness: 0.3, material: 'plaster',
      }],
    },
    seating: {
      blocks: [{
        id: '22222222-2222-4222-8222-222222222222',
        label: 'Main Riser',
        origin: { x: 0, y: 0, z: 8 },
        yawDeg: 0,
        rows: 5,
        seatsPerRow: 10,
        rowPitchM: 1.0,
        seatPitchM: 0.55,
        risePerRowM: 0.35,
        materialStyle: 'arena',
      }],
    },
  });

  // H1: StageForge MVR export with venue emits payload v7 and re-imports venue cleanly
  const mvrWithVenue = exportMvrDocument(arenaRig, venueStage);
  const entries = unzipSync(mvrWithVenue.bytes);
  const payloadJson = JSON.parse(new TextDecoder().decode(entries['StageForge_show.json']));
  assert.equal(payloadJson.version, 7);
  const reimported = importMvr(mvrWithVenue.bytes);
  assert.deepEqual(reimported.stage?.venue, venueStage.venue);

  // H1 guard: payload v6 smuggling stage.venue must be rejected
  const tamperedPayload = { ...payloadJson, version: 6 };
  const tamperedEntries = { ...entries, 'StageForge_show.json': strToU8(JSON.stringify(tamperedPayload)) };
  assert.throws(() => importMvr(zipSync(tamperedEntries)), /version 7/);

  // B1: Accepting a StageForge MVR-xchange revision WITHOUT venue preserves local venue + keep-out volumes
  const peerRig = structuredClone(arenaRig);
  peerRig.trussPods[0].x += 0.5;
  const peerStageForgeMvr = exportMvr(peerRig); // no venue -> payload v1..v6
  const localDesk = {
    rig: arenaRig,
    stage: venueStage,
    interchange: mvrWithVenue.interchange,
    cues: [],
    look: INITIAL_SHOW_STATE,
    activeCueId: null,
  };
  const sfProposal = await createMvrXchangeProposal(peerStageForgeMvr, {
    showId: 'show-b1',
    localDocumentRevision: 1,
    peerSessionId: 'peer-1',
    commitUuid: 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB',
    fileName: 'peer.mvr',
    comment: 'Truss tweak',
    fileSize: peerStageForgeMvr.byteLength,
  }, localDesk);
  const sfResolved = resolveMvrXchangeProposal(sfProposal, 'show-b1', 1, {});
  assert.deepEqual(sfResolved.stage?.venue, venueStage.venue, 'StageForge MVR-xchange must not silently drop local venue');

  // H2: Third-party MVR-xchange revision (StageForge payload & UserData stripped) accepted into local show with venue
  const peerEntries = unzipSync(peerStageForgeMvr);
  delete peerEntries['StageForge_show.json'];
  const peerXml = new TextDecoder().decode(peerEntries['GeneralSceneDescription.xml'])
    .replace(/provider="StageForge"/g, 'provider="OtherCAD"')
    .replace(/<UserData>[\s\S]*?<\/UserData>/g, '');
  peerEntries['GeneralSceneDescription.xml'] = strToU8(peerXml);
  const thirdPartyBytes = zipSync(peerEntries);
  const tpProposal = await createMvrXchangeProposal(thirdPartyBytes, {
    showId: 'show-h2',
    localDocumentRevision: 1,
    peerSessionId: 'peer-2',
    commitUuid: 'CCCCCCCC-CCCC-4CCC-8CCC-CCCCCCCCCCCC',
    fileName: 'cad.mvr',
    comment: 'CAD update',
    fileSize: thirdPartyBytes.byteLength,
  }, localDesk);
  const tpResolved = resolveMvrXchangeProposal(tpProposal, 'show-h2', 1, {});
  assert.deepEqual(tpResolved.stage?.venue, venueStage.venue, 'Third-party MVR-xchange must accept & preserve local venue');

  // H3 / Sonnet M1: finalizeStage validates with crowd and rejects hidden procedural theatre stalls
  const tRig = structuredClone(RIG_TEMPLATES.small_theatre);
  const firstSeat = theatreSeatAnchors(tRig)[0];
  const seatedCrowd = {
    generatorVersion: 2,
    seed: 1,
    zones: [],
    exclusions: [],
    placements: [{ id: 's1', modelId: 'stageforge-human-v1', pose: 'seated', seatId: firstSeat.id, yaw: 0 }],
  };
  assert.throws(
    () => finalizeStage(tRig, sampleVenueStage({ seating: { replaceProcedural: true, blocks: [] } }), seatedCrowd),
    /seating\.replaceProcedural/,
  );

  // M1: Downward ray starting INSIDE raked seating block AABB hits the row tier below it (not venue floor)
  const rakedStage = sampleVenueStage({
    seating: {
      blocks: [{
        id: '33333333-3333-4333-8333-333333333333',
        label: 'Steep Rake',
        origin: { x: 0, y: 0, z: 6 },
        yawDeg: 0,
        rows: 20,
        seatsPerRow: 10,
        rowPitchM: 1.0,
        seatPitchM: 0.55,
        risePerRowM: 0.5, // row 5 topY = 4 * 0.5 = 2.0 m, maxTierY = 9.5 m
        materialStyle: 'arena',
      }],
    },
  });
  const rakedSurfaces = buildSceneRaySurfaces(arenaRig, rakedStage);
  // Row 5 spans local z [4.0, 5.0] -> world z [10.0, 11.0]; origin y = 7.0 is inside block AABB [0, 9.5]!
  const insideHit = castRayToScene({ x: 0, y: 7, z: 10.5 }, { x: 0, y: -1, z: 0 }, rakedSurfaces);
  assert.equal(insideHit.kind, 'deck');
  assert.ok(Math.abs(insideHit.distanceM - 5.0) < 1e-3, `expected 5.0 m hit to row 5 tier (topY=2.0), got ${insideHit.distanceM}`);

  // M2: Saved theatre crowd with settings.seatedPercent > 0 generates ZERO seated people when hideProceduralSeating is true
  const configuredTheatreCrowd = {
    generatorVersion: 2,
    seed: 42,
    settings: { totalCount: 120, seatedPercent: 80, phonePercent: 10, costumePercent: 5, characterWeights: worldwideCrowdWeights() },
    zones: [],
    exclusions: [],
    placements: [],
  };
  const suppressedCrowd = resolveCrowdLayout(tRig, configuredTheatreCrowd, { hideProceduralSeating: true });
  assert.equal(suppressedCrowd.placements.filter((p) => p.pose === 'seated').length, 0, 'no generated seated people on hidden procedural stalls');
  const blockedSeated = planCrowdPlacement(tRig, configuredTheatreCrowd, {
    kind: 'single', modelId: 'stageforge-human-v1', target: { pose: 'seated', seatId: firstSeat.id },
  }, { hideProceduralSeating: true });
  assert.equal(blockedSeated.status, 'blocked', 'seated placement must be blocked when procedural seating is replaced');
  const standingOverStalls = planCrowdPlacement(tRig, configuredTheatreCrowd, {
    kind: 'single', modelId: 'stageforge-human-v1', target: { pose: 'standing', x: firstSeat.x, z: firstSeat.z },
  }, { hideProceduralSeating: true });
  assert.equal(standingOverStalls.status, 'added', 'standing placement over suppressed theatre stalls must succeed without phantom seated collision');

  // M3: Adversarial 16-block alternating-seat-removed checkerboard stays within Quest 3S triangle budget
  const checkerBlocks = [];
  for (let b = 0; b < 16; b++) {
    const removedSeats = [];
    for (let r = 1; r <= 20; r++) {
      for (let s = 1; s <= 25; s += 2) {
        if (removedSeats.length < 250) removedSeats.push({ row: r, seat: s });
      }
    }
    const hex = b.toString(16).padStart(2, '0').toUpperCase();
    checkerBlocks.push({
      id: `44444444-4444-4444-8444-4444444444${hex}`,
      label: `Checker ${b + 1}`,
      origin: { x: (b % 4 - 1.5) * 18, y: 0, z: 10 + Math.floor(b / 4) * 24 },
      yawDeg: 0,
      rows: 20,
      seatsPerRow: 25,
      rowPitchM: 0.9,
      seatPitchM: 0.5,
      risePerRowM: 0.15,
      removedSeats,
      materialStyle: 'arena',
    });
  }
  const checkerXr = buildAuthoredVenueShellGroup({ seating: { blocks: checkerBlocks } }, { xr: true });
  let checkerSeatTris = 0;
  let checkerDraws = 0;
  checkerXr.traverse((obj) => {
    if (obj.isMesh) {
      checkerDraws++;
      const tris = obj.geometry.index ? obj.geometry.index.count / 3 : obj.geometry.attributes.position.count / 3;
      if (obj.userData.venueShellPart === 'seating-seats') checkerSeatTris += tris;
    }
  });
  assert.ok(checkerDraws <= 4, `expected <= 4 draws for checkerboard seating, got ${checkerDraws}`);
  assert.ok(checkerSeatTris <= 16_000, `expected XR seat tris <= 16,000, got ${checkerSeatTris}`);

  // L1: NOHD audienceInsideNohd detects authored seating placed beside/behind stage even when flat audience is untouched
  const laserRig = structuredClone(RIG_TEMPLATES.festival_mega);
  laserRig.floorFx = [];
  laserRig.trussPods = [{
    id: 'rear-laser-pod',
    name: 'Rear Laser Truss',
    shape: 'box',
    width: 6,
    depth: 1,
    x: 0,
    z: -4,
    baseY: 4,
    rotationY: Math.PI, // aims toward -Z, away from normal flat audience (+Z)
    fixtures: [{
      id: 'rear-laser',
      type: 'laser',
      catalogId: 'kvant-clubmax',
      modelName: 'KVANT Clubmax 12W',
      count: 1,
      dmxUniverse: 2,
      dmxStartChannel: 1,
    }],
  }];
  const behindStageSeating = sampleVenueStage({
    seating: {
      blocks: [{
        id: '55555555-5555-4555-8555-555555555555',
        label: 'Rear VIP',
        origin: { x: 0, y: 0, z: -7 },
        yawDeg: 180,
        rows: 4,
        seatsPerRow: 8,
        rowPitchM: 1.0,
        seatPitchM: 0.55,
        risePerRowM: 0.4,
        materialStyle: 'arena',
      }],
    },
  });
  const laserLook = {
    ...INITIAL_SHOW_STATE.laser,
    enabled: true,
    intensity: 1,
    tilt: 0.15, // aims down into the rear seating block behind stage
    spreadX: 0.4,
    spreadY: 0.2,
  };
  const zonesWithoutRear = evaluateLaserZones(laserRig, laserLook);
  const zonesWithRear = evaluateLaserZones(laserRig, laserLook, { stage: behindStageSeating });
  assert.equal(zonesWithoutRear.zones.length, 1);
  assert.equal(zonesWithoutRear.zones[0].audienceInsideNohd, false, 'rear-aiming laser without rear seating should not flag flat audience');
  assert.equal(zonesWithRear.zones[0].audienceInsideNohd, true, 'NOHD must flag authored seating behind stage within NOHD');

  // L3: Replacing theatre or club procedural shell must NOT add a concert barricade
  const mats = createSharedMaterials();
  for (const venueKey of ['small_theatre', 'club_stage']) {
    const r = structuredClone(RIG_TEMPLATES[venueKey]);
    const built = buildVenueArchitecture(
      r.venue, 0, mats, r.stageWidth, r.stageDepth, r.stageHeight,
      undefined, 'high', 'library', null, undefined, false, undefined, { hideProceduralShell: true },
    );
    const hasBarricadeRail = built.group.children.some((c) => {
      if (!c.isMesh) return false;
      const box = new THREE.Box3().setFromObject(c);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      return Math.abs(center.z - (r.stageDepth / 2 + 1.5)) < 0.5 && size.x > r.stageWidth * 0.7 && size.y < 1.3;
    });
    assert.equal(hasBarricadeRail, false, `${venueKey} with hideProceduralShell must not spawn concert barricade`);
  }

  // Sonnet L3: Yawed 3D seating mesh matches resolveSeatingBlock world coordinates + seatRuns split at wheelchair & removed seats
  const yawBlock = {
    id: '66666666-6666-4666-8666-666666666666',
    label: 'Yawed Block',
    origin: { x: 4, y: 0, z: 10 },
    yawDeg: 35,
    rows: 2,
    seatsPerRow: 8,
    rowPitchM: 1.0,
    seatPitchM: 0.6,
    risePerRowM: 0.4,
    wheelchairSpots: [{ id: '66666666-6666-4666-8666-666666666601', row: 1, seat: 3, spanSeats: 2 }],
    removedSeats: [{ row: 2, seat: 5 }],
    materialStyle: 'theatre',
  };
  const resolvedYaw = resolveSeatingBlock(yawBlock);
  // Row 1 splits into [1..2] and [5..8] around wheelchair [3..4]; Row 2 splits into [1..4] and [6..8] around removed seat 5
  assert.deepEqual(
    resolvedYaw.seatRuns.map((r) => [r.row, r.startSeat, r.endSeat]),
    [[1, 1, 2], [1, 5, 8], [2, 1, 4], [2, 6, 8]],
  );
  const yawGroup = buildAuthoredVenueShellGroup({ seating: { blocks: [yawBlock] } });
  const riserMesh = yawGroup.children.find((c) => c.userData.venueShellPart === 'seating-risers');
  assert.ok(riserMesh, 'yawed block should build riser mesh for row 2');
  const riserBox = new THREE.Box3().setFromObject(riserMesh);
  const riserCenter = riserBox.getCenter(new THREE.Vector3());
  const row2Tier = resolvedYaw.tiers[1];
  const midLx = (row2Tier.minX + row2Tier.maxX) * 0.5;
  const midLz = (row2Tier.minZ + row2Tier.maxZ) * 0.5;
  const expectedX = resolvedYaw.origin.x + midLx * resolvedYaw.cosYaw + midLz * resolvedYaw.sinYaw;
  const expectedZ = resolvedYaw.origin.z - midLx * resolvedYaw.sinYaw + midLz * resolvedYaw.cosYaw;
  assert.ok(Math.hypot(riserCenter.x - expectedX, riserCenter.z - expectedZ) < 1e-3, 'yawed riser 3D center must match resolveSeatingBlock');
});
