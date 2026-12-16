import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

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
const { hasVenueContent, hasVenueV5Content, pruneNativeStage, pruneVenueArchitecture } = await compiler.ssrLoadModule('/src/data/studioGeometry.ts');
const {
  drapeOccludesSightlines,
  resolveDrapeFabric,
  validateVenueSchema,
  VENUE_RAY_RESOLVER,
} = await compiler.ssrLoadModule('/src/data/venueArchitecture.ts');
const {
  buildSightlineLineBuffers,
  createSightlineTargetPreset,
  defaultSightlineTargets,
  evaluateVenueSightlines,
  formatSightlineDistance,
  SIGHTLINE_PLANNING_NOTE,
  SIGHTLINE_PROXY_DOCUMENTATION,
  sightlinesCsv,
} = await compiler.ssrLoadModule('/src/data/venueSightlines.ts');
const { ledPlacement } = await compiler.ssrLoadModule('/src/data/stageEquipment.ts');
const { buildSceneRaySurfaces, registerVenueRayResolver } = await compiler.ssrLoadModule('/src/data/sceneRays.ts');
const { evaluateLaserZones, evaluateStaticHeadMeasures } = await compiler.ssrLoadModule('/src/data/measure.ts');
const { evaluateLaserSafety } = await compiler.ssrLoadModule('/src/data/laserSafety.ts');
const { evaluatePreflight } = await compiler.ssrLoadModule('/src/data/preflight.ts');
const { exportStageSvg } = await compiler.ssrLoadModule('/src/data/stageDrawing.ts');
const { exportStageDxf } = await compiler.ssrLoadModule('/src/data/stageDxf.ts');
const { createProductionTemplate, instantiateProductionTemplate } = await compiler.ssrLoadModule('/src/data/productionTemplate.ts');
const { exportMvr, exportMvrDocument } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { createMvrXchangeProposal, resolveMvrXchangeProposal } = await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeReview.ts');
const { unzipSync, zipSync, strToU8 } = await import('fflate');

await preloadAllShowSchemas();
registerVenueRayResolver(VENUE_RAY_RESOLVER);

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

const WALL_ID = '11111111-1111-4111-8111-111111111111';
const DOOR_ID = '11111111-1111-4111-8111-111111111112';
const BLOCK_1_ID = '22222222-2222-4222-8222-222222222221';
const BLOCK_2_ID = '22222222-2222-4222-8222-222222222222';
const AISLE_ID = '22222222-2222-4222-8222-222222222223';
const WC_ID = '22222222-2222-4222-8222-222222222224';
const TARGET_1_ID = '33333333-3333-4333-8333-333333333331';
const TARGET_2_ID = '33333333-3333-4333-8333-333333333332';
const VP_1_ID = '44444444-4444-4444-8444-444444444441';
const VP_2_ID = '44444444-4444-4444-8444-444444444442';
const VP_3_ID = '44444444-4444-4444-8444-444444444443';
const VP_4_ID = '44444444-4444-4444-8444-444444444444';
const STAIR_DECK_ID = '55555555-5555-4555-8555-555555555551';
const STAIR_FREE_ID = '55555555-5555-4555-8555-555555555552';
const RAMP_DECK_ID = '66666666-6666-4666-8666-666666666661';
const RAMP_FREE_ID = '66666666-6666-4666-8666-666666666662';
const DRAPE_OPAQUE_ID = '77777777-7777-4777-8777-777777777771';
const DRAPE_SCRIM_ID = '77777777-7777-4777-8777-777777777772';
const DRAPE_CYC_ID = '77777777-7777-4777-8777-777777777773';

function stageWithVenue(venue) {
  return {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [{ id: 'main-led' }],
    screenEvents: [],
    venue,
  };
}

function fullV5Venue() {
  return {
    shell: {
      replaceProcedural: true,
      walls: [{
        id: WALL_ID,
        label: 'Rear wall',
        x1: -12, z1: 20, x2: 12, z2: 20,
        baseY: 0,
        height: 8,
        thickness: 0.3,
        material: 'acoustic',
        openings: [{ id: DOOR_ID, kind: 'double_door', startOffsetM: 10, widthM: 2.4, sillM: 0, heightM: 2.6 }],
      }],
    },
    seating: {
      replaceProcedural: true,
      blocks: [{
        id: BLOCK_1_ID,
        label: 'Orchestra',
        origin: { x: 0, y: 0, z: 10 },
        yawDeg: 0,
        rows: 5,
        seatsPerRow: 10,
        rowPitchM: 1.0,
        seatPitchM: 0.55,
        risePerRowM: 0.3,
        aisles: [{ id: AISLE_ID, kind: 'vertical', afterIndex: 5, widthM: 1.2 }],
        wheelchairSpots: [{ id: WC_ID, label: 'ADA-1', row: 1, seat: 1, spanSeats: 2 }],
        removedSeats: [{ row: 2, seat: 4 }],
        materialStyle: 'theatre',
      }],
    },
    sightlines: {
      units: 'ft',
      criteria: {
        eyeHeightSeatedM: 1.18,
        eyeHeightStandingM: 1.62,
        eyeHeightWheelchairM: 1.08,
        headAboveEyeM: 0.13,
        grazingMarginM: 0.14,
        maxDownAngleDeg: 32,
        maxUpAngleDeg: 30,
        maxHorizontalAngleDeg: 55,
      },
      targets: [
        { id: TARGET_1_ID, label: 'Stage lip', kind: 'stage_lip', x: 0, y: 1.4, z: 4.5 },
        { id: TARGET_2_ID, label: 'LED center', kind: 'led_center', x: 0, y: 4.2, z: -4.0 },
      ],
      viewpoints: [
        { id: VP_1_ID, label: 'Back seat', posture: 'seated', seatRef: { blockId: BLOCK_1_ID, row: 5, seat: 3 } },
        { id: VP_2_ID, label: 'ADA bay', posture: 'wheelchair', wheelchairSpotId: WC_ID },
        { id: VP_3_ID, label: 'FOH floor', posture: 'standing', position: { x: 0, y: 0, z: 16 } },
      ],
    },
    replaceAutoAccess: true,
    stairs: [
      { id: STAIR_DECK_ID, label: 'SR stairs', deckId: 'main-deck', edge: 'right', offsetAlongEdgeM: 0, widthM: 1.5, maxRiserM: 0.18, treadDepthM: 0.3, handrails: 'both' },
      { id: STAIR_FREE_ID, label: 'Tech stairs', origin: { x: -10, y: 0, z: 4 }, yawDeg: 90, topY: 1.6, widthM: 1.2, topLandingM: 1.2, handrails: 'left' },
    ],
    ramps: [
      { id: RAMP_DECK_ID, label: 'SL ramp', deckId: 'main-deck', edge: 'left', offsetAlongEdgeM: 0.5, widthM: 1.4, slopeRatio: 12, maxRisePerRunM: 0.75, intermediateLandingM: 1.5, bottomLandingM: 1.5, curbHeightM: 0.1, handrails: 'both' },
      { id: RAMP_FREE_ID, label: 'Dock ramp', origin: { x: 11, y: 0, z: 2 }, yawDeg: 180, topY: 1.2, widthM: 1.5, slopeRatio: 10, topLandingM: 1.5, bottomLandingM: 1.5, handrails: 'none' },
    ],
    drapes: [
      { id: DRAPE_OPAQUE_ID, label: 'Upstage black', kind: 'backdrop', x1: -8, z1: -3.5, x2: 8, z2: -3.5, bottomY: 0, heightM: 7.5, fullness: 1.5, fabric: 'velvet', color: '#141418', occludesSightlines: true },
      { id: DRAPE_SCRIM_ID, label: 'Mid scrim', kind: 'scrim', x1: -6, z1: 1.5, x2: 6, z2: 1.5, bottomY: 0, heightM: 6, fullness: 1.0, fabric: 'scrim_black' },
      { id: DRAPE_CYC_ID, label: 'Curved cyc', kind: 'cyclorama', x1: -7, z1: -4.2, x2: 7, z2: -4.2, bottomY: 0, heightM: 7, fullness: 1.0, curveDepthM: 1.8, fabric: 'cyclorama', color: '#dfe3ea' },
    ],
  };
}

test('Sprint 59 V5 persistence: each V5 field individually upgrades show to v29, survives saved design v11 (v9/v10 readable), MVR v8, MVR-xchange v7 peer, and template UUID re-minting', async () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);

  // 1. Write-lowest checks: V4-only stays v28; each individual V5 field bumps to v29 and survives prune/round-trip
  const v4Only = stageWithVenue({
    shell: {
      replaceProcedural: false,
      walls: [{ id: WALL_ID, x1: -5, z1: 12, x2: 5, z2: 12, baseY: 0, height: 4, thickness: 0.25, material: 'concrete' }],
    },
  });
  const v4Json = makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, v4Only);
  assert.equal(v4Json.version, 28, 'V4-only venue must stay at show schema v28');
  assert.equal(hasVenueV5Content(v4Only.venue), false);

  const individualV5Cases = [
    ['sightlines', { sightlines: { units: 'ft', targets: [{ id: TARGET_1_ID, label: 'Lip', kind: 'stage_lip', x: 0, y: 1.2, z: 4 }] } }],
    ['replaceAutoAccess', { replaceAutoAccess: true }],
    ['stairs', { stairs: [{ id: STAIR_DECK_ID, label: 'Deck stair', deckId: 'main-deck', edge: 'front', offsetAlongEdgeM: 0, widthM: 1.4 }] }],
    ['ramps', { ramps: [{ id: RAMP_DECK_ID, label: 'Deck ramp', deckId: 'main-deck', edge: 'left', offsetAlongEdgeM: 0, widthM: 1.3, slopeRatio: 12 }] }],
    ['drapes', { drapes: [{ id: DRAPE_OPAQUE_ID, label: 'Stage leg', kind: 'leg', x1: -6, z1: 0, x2: -4, z2: 0, bottomY: 0, heightM: 5, fabric: 'commando' }] }],
  ];
  for (const [name, v5Venue] of individualV5Cases) {
    assert.equal(hasVenueContent(v5Venue), true, `${name}: hasVenueContent must be true`);
    assert.equal(hasVenueV5Content(v5Venue), true, `${name}: hasVenueV5Content must be true`);
    assert.ok(pruneVenueArchitecture(v5Venue), `${name}: pruneVenueArchitecture must preserve V5 field`);
    const prunedStage = pruneNativeStage(stageWithVenue(v5Venue));
    assert.ok(prunedStage?.venue, `${name}: pruneNativeStage must preserve stage.venue`);
    const file = makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, prunedStage);
    assert.equal(file.version, 29, `${name}: must write v29`);
    const parsed = parseShowFile(JSON.stringify(file));
    assert.deepEqual(parsed.stage?.venue, v5Venue, `${name}: show file v29 round-trip must match`);
  }

  // 2. Full V5 round-trip across async show file + saved design v11 (with v9/v10 backwards readability)
  const fullStage = stageWithVenue(fullV5Venue());
  const fullFile = await makeShowFileAsync(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, fullStage);
  assert.equal(fullFile.version, 29);
  const fullParsed = await parseShowFileAsync(JSON.stringify(fullFile));
  assert.deepEqual(fullParsed.stage?.venue, fullStage.venue);

  const storage = memoryStorage();
  writeSavedDesign({ current: { rig, stage: fullStage } }, storage);
  const rawStored = JSON.parse(storage.getItem('stageforge.design.v1'));
  assert.equal(rawStored.version, 11, 'saved design with V5 venue must write version 11');
  const restored = readSavedDesign(storage);
  assert.equal(restored.status, 'ready');
  assert.deepEqual(restored.record.current.stage?.venue, fullStage.venue);

  // Legacy v9 & v10 saved designs remain readable
  const v10Store = memoryStorage();
  v10Store.setItem('stageforge.design.v1', JSON.stringify({ format: 'stageforge-local-design', version: 10, current: { rig, stage: v4Only } }));
  const parsedV10 = readSavedDesign(v10Store);
  assert.equal(parsedV10.status, 'ready');
  assert.equal(parsedV10.record.current.stage?.venue?.shell?.walls?.length, 1);

  const v9Store = memoryStorage();
  v9Store.setItem('stageforge.design.v1', JSON.stringify({ format: 'stageforge-local-design', version: 9, current: { rig } }));
  const parsedV9 = readSavedDesign(v9Store);
  assert.equal(parsedV9.status, 'ready');

  // 3. MVR payload v8 round-trip, rejection of V5 in payload v7, and MVR-xchange v7 peer preservation
  const mvrDoc = exportMvrDocument(rig, fullStage);
  const entries = unzipSync(mvrDoc.bytes);
  const payloadJson = JSON.parse(new TextDecoder().decode(entries['StageForge_show.json']));
  assert.equal(payloadJson.version, 8, 'MVR payload with V5 venue must write payload version 8');
  const imported = importMvr(mvrDoc.bytes);
  assert.deepEqual(imported.stage?.venue, fullStage.venue);

  // Tamper MVR payload version down to 7 while keeping V5 venue -> importMvr must reject
  const tampered = { ...payloadJson, version: 7 };
  const tamperedZip = zipSync({ ...entries, 'StageForge_show.json': strToU8(JSON.stringify(tampered)) });
  assert.throws(() => importMvr(tamperedZip), /version 8|v8|venue/i, 'MVR payload v7 containing V5 venue fields must be rejected');

  // MVR-xchange: accepting a StageForge v7 (V4-only) peer preserves local V5 fields while taking peer V4 shell
  const peerV4Bytes = exportMvr(rig, v4Only);
  const localDesk = {
    rig,
    stage: fullStage,
    interchange: mvrDoc.interchange,
    cues: [],
    look: makeShowFile(rig, [], INITIAL_SHOW_STATE, null).look,
    activeCueId: null,
  };
  const proposal = await createMvrXchangeProposal(peerV4Bytes, {
    showId: 'show-v5-xchange',
    localDocumentRevision: 1,
    peerSessionId: 'peer-v4',
    commitUuid: 'DDDDDDDD-DDDD-4DDD-8DDD-DDDDDDDDDDDD',
    fileName: 'peer-v4.mvr',
    comment: 'V4-only peer update',
    fileSize: peerV4Bytes.byteLength,
  }, localDesk);
  const resolvedProposal = resolveMvrXchangeProposal(proposal, 'show-v5-xchange', 1, {});
  assert.ok(resolvedProposal.stage?.venue?.sightlines, 'accepting v7 V4-only peer must preserve local sightlines');
  assert.equal(resolvedProposal.stage?.venue?.replaceAutoAccess, true, 'must preserve local replaceAutoAccess');
  assert.equal(resolvedProposal.stage?.venue?.stairs?.length, 2, 'must preserve local stairs');
  assert.equal(resolvedProposal.stage?.venue?.ramps?.length, 2, 'must preserve local ramps');
  assert.equal(resolvedProposal.stage?.venue?.drapes?.length, 3, 'must preserve local drapes');
  assert.equal(resolvedProposal.stage?.venue?.shell?.walls?.[0]?.id, WALL_ID, 'must take peer V4 shell');

  // 4. Production template re-mints ALL V5 UUIDs and survives dangling seatRef/wheelchairSpotId without throwing
  const danglingStage = structuredClone(fullStage);
  danglingStage.venue.sightlines.viewpoints.push({
    id: VP_4_ID,
    label: 'Orphaned seat',
    posture: 'seated',
    seatRef: { blockId: '99999999-9999-4999-8999-999999999999', row: 40, seat: 40 },
  });
  const packaged = await createProductionTemplate({
    templateName: 'V5 Template',
    rig,
    look: INITIAL_SHOW_STATE,
    cues: [],
    activeCueId: null,
    stage: danglingStage,
    assets: [],
  });
  const inst = await instantiateProductionTemplate(new Uint8Array(await packaged.blob.arrayBuffer()));
  const v = inst.show.stage?.venue;
  assert.ok(v);
  assert.notEqual(v.sightlines.targets[0].id, TARGET_1_ID, 'target UUID must be re-minted');
  assert.notEqual(v.sightlines.viewpoints[0].id, VP_1_ID, 'viewpoint UUID must be re-minted');
  assert.equal(v.sightlines.viewpoints[0].seatRef.blockId, v.seating.blocks[0].id, 'valid seatRef.blockId must remap to new block UUID');
  assert.equal(v.sightlines.viewpoints[1].wheelchairSpotId, v.seating.blocks[0].wheelchairSpots[0].id, 'wheelchairSpotId must remap to new spot UUID');
  assert.notEqual(v.sightlines.viewpoints[3].seatRef.blockId, '99999999-9999-4999-8999-999999999999', 'dangling blockId is safely remapped without throwing');
  assert.notEqual(v.stairs[0].id, STAIR_DECK_ID, 'stair UUID must be re-minted');
  assert.notEqual(v.ramps[0].id, RAMP_DECK_ID, 'ramp UUID must be re-minted');
  assert.notEqual(v.drapes[0].id, DRAPE_OPAQUE_ID, 'drape UUID must be re-minted');
});

test('Sprint 59 V5 schema validation rejects invalid XORs, inverted free-standing heights, contradictory drape fabrics, oversized curves, and duplicate UUIDs', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  const checkFails = (venue, label) => {
    const errors = [];
    validateVenueSchema({ rig, stage: stageWithVenue(venue) }, (p, m) => errors.push(`${p}: ${m}`));
    assert.ok(errors.length > 0, `${label}: expected validation failure, got none`);
  };

  // Viewpoint with 0 anchors
  checkFails({ sightlines: { viewpoints: [{ id: VP_1_ID, label: 'None', posture: 'standing' }] } }, 'viewpoint 0 anchors');
  // Viewpoint with 2 anchors
  checkFails({
    sightlines: {
      viewpoints: [{ id: VP_1_ID, label: 'Two', posture: 'seated', position: { x: 0, y: 0, z: 8 }, seatRef: { blockId: BLOCK_1_ID, row: 1, seat: 1 } }],
    },
  }, 'viewpoint 2 anchors');
  // Stair mixing deckId and origin
  checkFails({
    stairs: [{ id: STAIR_DECK_ID, label: 'Mixed', deckId: 'main-deck', edge: 'front', origin: { x: 0, y: 0, z: 5 }, yawDeg: 0, topY: 1.5, widthM: 1.2 }],
  }, 'stair mixing deck + free-standing');
  // Stair with missing label (regression guard: must report error, not throw TypeError)
  checkFails({
    stairs: [{ id: STAIR_DECK_ID, deckId: 'main-deck', edge: 'front', widthM: 1.2 }],
  }, 'stair missing label');
  // Deck-anchored stair with forbidden topY
  checkFails({
    stairs: [{ id: STAIR_DECK_ID, label: 'Bad deck stair', deckId: 'main-deck', edge: 'front', offsetAlongEdgeM: 0, topY: 1.5, widthM: 1.2 }],
  }, 'deck stair with topY');
  // Free-standing stair with topY <= origin.y
  checkFails({
    stairs: [{ id: STAIR_FREE_ID, label: 'Inverted stair', origin: { x: 0, y: 2, z: 5 }, yawDeg: 0, topY: 1.5, widthM: 1.2 }],
  }, 'free-standing stair topY <= origin.y');
  // Free-standing ramp with slopeRatio out of range
  checkFails({
    ramps: [{ id: RAMP_FREE_ID, label: 'Steep ramp', origin: { x: 0, y: 0, z: 5 }, yawDeg: 0, topY: 1.2, widthM: 1.2, slopeRatio: 4 }],
  }, 'ramp slopeRatio < 6');
  // Contradictory drape kind vs fabric
  checkFails({
    drapes: [{ id: DRAPE_SCRIM_ID, label: 'Bad scrim', kind: 'scrim', x1: -3, z1: 0, x2: 3, z2: 0, bottomY: 0, heightM: 4, fabric: 'velvet' }],
  }, 'scrim with velvet fabric');
  checkFails({
    drapes: [{ id: DRAPE_CYC_ID, label: 'Bad cyc', kind: 'cyclorama', x1: -3, z1: 0, x2: 3, z2: 0, bottomY: 0, heightM: 4, fabric: 'commando' }],
  }, 'cyclorama with commando fabric');
  // Curve on non-curved drape kind & curveDepthM > len/2
  checkFails({
    drapes: [{ id: DRAPE_OPAQUE_ID, label: 'Curved leg', kind: 'leg', x1: -2, z1: 0, x2: 2, z2: 0, bottomY: 0, heightM: 4, curveDepthM: 0.5 }],
  }, 'leg drape with curveDepthM');
  checkFails({
    drapes: [{ id: DRAPE_CYC_ID, label: 'Deep cyc', kind: 'cyclorama', x1: -2, z1: 0, x2: 2, z2: 0, bottomY: 0, heightM: 4, curveDepthM: 2.5 }],
  }, 'cyclorama curveDepthM > len/2');
  // Duplicate UUID across sightlines & drapes
  checkFails({
    sightlines: { targets: [{ id: WALL_ID, label: 'Dup', kind: 'custom', x: 0, y: 1, z: 0 }] },
    drapes: [{ id: WALL_ID, label: 'Dup drape', kind: 'leg', x1: -2, z1: 0, x2: 2, z2: 0, bottomY: 0, heightM: 4 }],
  }, 'duplicate UUID across V5 collections');

  // Fabric/occlusion helper defaults
  assert.equal(resolveDrapeFabric('scrim'), 'scrim_black');
  assert.equal(drapeOccludesSightlines('scrim'), false);
  assert.equal(drapeOccludesSightlines('scrim', 'scrim_black', true), true);
  assert.equal(drapeOccludesSightlines('backdrop', 'velvet'), true);
  assert.equal(drapeOccludesSightlines('backdrop', 'velvet', false), false);
});

test('Sprint 59 sightline physics: obstructed, grazing, clear, openings, aisles/removed seats, wheelchair posture change, LED self-hit skip, truss/drapes, dangling refs, and angle warnings', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  const deckY = rig.stageHeight;
  const deckFrontZ = rig.stageDepth / 2;

  // Keep overhead clean except for an explicit test truss pod downstage of stage lip so we control every occluder cleanly
  rig.trussPods = [{
    id: 'low-truss',
    name: 'Low Header Truss',
    shape: 'box',
    width: 4,
    depth: 0.6,
    x: -10,
    z: deckFrontZ + 1.5,
    baseY: 2.2,
    rotationY: 0,
    motorized: false,
    motorMinY: 2.2,
    motorMaxY: 2.2,
    fixtures: [],
  }];
  rig.audioRig = { ...rig.audioRig, lineArrays: false };
  delete rig.platforms;

  const wallZ = deckFrontZ + 3.0;
  const drapeZ = deckFrontZ + 4.5;
  const viewerZ = deckFrontZ + 6.0;

  // Build stepped seating + walls with opening + opaque & transparent drapes
  const venue = {
    shell: {
      replaceProcedural: true,
      walls: [{
        id: WALL_ID,
        label: 'Mid Partition',
        x1: -14, z1: wallZ, x2: 14, z2: wallZ,
        baseY: 0,
        height: 4.5,
        thickness: 0.25,
        material: 'concrete',
        // 3m wide doorway centered at x = 4 (startOffsetM = 16.5 along 28m wall from x=-14 -> x in [2.5, 5.5])
        openings: [{ id: DOOR_ID, kind: 'double_door', startOffsetM: 16.5, widthM: 3.0, sillM: 0, heightM: 3.5 }],
      }],
    },
    seating: {
      replaceProcedural: true,
      blocks: [
        {
          id: BLOCK_1_ID,
          label: 'Flat Orchestra',
          origin: { x: 0, y: 0, z: viewerZ },
          yawDeg: 0,
          rows: 3,
          seatsPerRow: 6,
          rowPitchM: 1.0,
          seatPitchM: 0.6,
          risePerRowM: 0.0,
          aisles: [{ id: AISLE_ID, kind: 'vertical', afterIndex: 3, widthM: 1.2 }],
          wheelchairSpots: [{ id: WC_ID, label: 'ADA-Front', row: 1, seat: 1, spanSeats: 2 }],
          removedSeats: [{ row: 1, seat: 5 }],
          materialStyle: 'theatre',
        },
        {
          id: BLOCK_2_ID,
          label: 'Steep Balcony',
          origin: { x: 4.0, y: 2.2, z: viewerZ + 1.0 },
          yawDeg: 0,
          rows: 2,
          seatsPerRow: 4,
          rowPitchM: 1.0,
          seatPitchM: 0.6,
          risePerRowM: 0.5,
          materialStyle: 'theatre',
        },
      ],
    },
    drapes: [
      // Opaque masking drape at x = 6..12, z = drapeZ (between viewer at x=10, z=viewerZ and stage lip at x=4, z=deckFrontZ)
      { id: DRAPE_OPAQUE_ID, label: 'Opaque Masking', kind: 'masking', x1: 6, z1: drapeZ, x2: 12, z2: drapeZ, bottomY: 0, heightM: 5, fabric: 'commando', occludesSightlines: true },
      // Transparent scrim across x = 2..6, z = drapeZ (directly in front of doorway!) — must NOT block!
      { id: DRAPE_SCRIM_ID, label: 'Transparent Scrim', kind: 'scrim', x1: 2, z1: drapeZ, x2: 6, z2: drapeZ, bottomY: 0, heightM: 5, fabric: 'scrim_black' },
    ],
    sightlines: {
      criteria: {
        eyeHeightSeatedM: 1.2,
        eyeHeightStandingM: 1.6,
        eyeHeightWheelchairM: 1.1,
        headAboveEyeM: 0.12,
        grazingMarginM: 0.15,
        maxDownAngleDeg: 15,
        maxUpAngleDeg: 35,
        maxHorizontalAngleDeg: 25,
      },
      targets: [
        { id: TARGET_1_ID, label: 'Stage lip', kind: 'stage_lip', x: 4.0, y: deckY, z: deckFrontZ },
        { id: TARGET_2_ID, label: 'LED center', kind: 'led_center', x: 0, y: 4.0, z: -rig.stageDepth / 2 + 0.3 },
      ],
      viewpoints: [
        // 1. Clear through doorway + transparent scrim (eye y=2.7m at x=4, z=viewerZ -> door height 3.5m at z=wallZ)
        { id: '44444444-4444-4444-8444-444444440001', label: 'Balcony Clear', posture: 'seated', position: { x: 4.0, y: 1.5, z: viewerZ } },
        // 2. Obstructed by solid authored wall (at x=-4, no opening)
        { id: '44444444-4444-4444-8444-444444440002', label: 'Behind Wall', posture: 'standing', position: { x: -4.0, y: 0, z: viewerZ } },
        // 3. Obstructed by opaque drape (at x=10, z=viewerZ -> hits drape at z=drapeZ before wall at z=wallZ!)
        { id: '44444444-4444-4444-8444-444444440003', label: 'Behind Opaque Drape', posture: 'standing', position: { x: 10.0, y: 0, z: viewerZ } },
        // 4. Obstructed by low header truss (at x=-10, z=deckFrontZ+2.5 -> hits truss at z=deckFrontZ+1.5, baseY=2.2)
        { id: '44444444-4444-4444-8444-444444440004', label: 'Under Truss', posture: 'standing', position: { x: -10.0, y: 0.5, z: deckFrontZ + 2.5 } },
        // 5. Seat covered by wheelchair spot -> resolves to wheelchair posture with postureChangedNote!
        { id: '44444444-4444-4444-8444-444444440005', label: 'Seat On ADA', posture: 'seated', seatRef: { blockId: BLOCK_1_ID, row: 1, seat: 1 } },
        // 6. Removed seat -> unresolved (never counted clear)
        { id: '44444444-4444-4444-8444-444444440006', label: 'Removed Seat', posture: 'seated', seatRef: { blockId: BLOCK_1_ID, row: 1, seat: 5 } },
        // 7. Deleted block -> unresolved
        { id: '44444444-4444-4444-8444-444444440007', label: 'Deleted Block', posture: 'seated', seatRef: { blockId: '99999999-9999-4999-8999-999999999999', row: 1, seat: 1 } },
      ],
    },
  };

  const report = evaluateVenueSightlines(rig, stageWithVenue(venue));
  assert.equal(report.unresolvedViewpoints.length, 2, 'removed seat + deleted block must both be unresolved');
  assert.equal(report.summary.unresolved, 2);

  // Check seat covered by wheelchair spot resolved with postureChangedNote
  const adaVp = report.viewpoints.find((v) => v.label === 'Seat On ADA');
  assert.ok(adaVp);
  assert.equal(adaVp.posture, 'wheelchair');
  assert.ok(adaVp.postureChangedNote, 'seat covered by wheelchair spot must record postureChangedNote');

  const rayOf = (vpLabel, targetLabel) => report.rays.find((r) => r.viewpointLabel === vpLabel && r.targetLabel === targetLabel);

  // Balcony Clear -> Stage lip passes cleanly through door opening AND transparent scrim!
  const clearRay = rayOf('Balcony Clear', 'Stage lip');
  assert.equal(clearRay.status, 'clear', `expected clear through doorway + scrim, got ${clearRay.status}: ${clearRay.reason}`);
  assert.equal(clearRay.hitPoint, null);

  // Behind Wall -> Stage lip is obstructed by Mid Partition
  const wallRay = rayOf('Behind Wall', 'Stage lip');
  assert.equal(wallRay.status, 'obstructed');
  assert.match(wallRay.reason, /Mid Partition|wall/i);
  assert.ok(wallRay.hitPoint && Math.abs(wallRay.hitPoint.z - wallZ) < 0.3);

  // Behind Opaque Drape -> Stage lip is obstructed by Opaque Masking drape (at drapeZ, closer than wallZ!)
  const drapeRay = rayOf('Behind Opaque Drape', 'Stage lip');
  assert.equal(drapeRay.status, 'obstructed');
  assert.match(drapeRay.reason, /Opaque Masking|drape/i);

  // Under Truss -> LED center is obstructed by Low Header Truss
  const trussRay = rayOf('Under Truss', 'LED center');
  assert.equal(trussRay.status, 'obstructed');
  assert.match(trussRay.reason, /Low Header Truss|truss/i);

  // LED self-hit skip: a direct unobstructed elevated viewpoint looking straight at led_center must be CLEAR
  const ledStage = stageWithVenue({
    sightlines: {
      targets: [{ id: TARGET_2_ID, label: 'LED center', kind: 'led_center', x: 0, y: 4.8, z: -rig.stageDepth / 2 + 0.45 }],
      viewpoints: [{ id: VP_1_ID, label: 'FOH platform', posture: 'standing', position: { x: 0, y: 1.0, z: deckFrontZ + 4 } }],
    },
  });
  const ledReport = evaluateVenueSightlines(rig, ledStage);
  assert.equal(ledReport.rays[0].status, 'clear', `led_center must not self-block: ${ledReport.rays[0].reason}`);

  // Solid front fascia of raised deck blocks a low ray aiming upstage below deck top
  const fasciaStage = stageWithVenue({
    sightlines: {
      targets: [{ id: TARGET_1_ID, label: 'Upstage low', kind: 'custom', x: 0, y: deckY * 0.4, z: 0 }],
      viewpoints: [{ id: VP_1_ID, label: 'Low pit', posture: 'wheelchair', position: { x: 0, y: 0, z: deckFrontZ + 3 } }],
    },
  });
  const fasciaReport = evaluateVenueSightlines(rig, fasciaStage);
  assert.equal(fasciaReport.rays[0].status, 'obstructed');
  assert.match(fasciaReport.rays[0].reason, /deck|stage/i);

  // Grazing vs Obstructed vs Clear over preceding-row spectator head band + angle warnings reported separately
  const row1Z = deckFrontZ + 5;
  const makeRakeCase = (risePerRowM, extra = {}) => evaluateVenueSightlines(rig, stageWithVenue({
    seating: {
      replaceProcedural: true,
      blocks: [{
        id: BLOCK_1_ID,
        label: 'Test Rake',
        origin: { x: 0, y: 0, z: row1Z },
        yawDeg: 0,
        rows: 2,
        seatsPerRow: 5,
        rowPitchM: 1.0,
        seatPitchM: 0.6,
        risePerRowM,
        materialStyle: 'theatre',
      }],
    },
    sightlines: {
      criteria: { eyeHeightSeatedM: 1.2, headAboveEyeM: 0.12, grazingMarginM: 0.15, maxDownAngleDeg: 2, ...extra },
      targets: [{ id: TARGET_1_ID, label: 'Lip', kind: 'stage_lip', x: 0, y: 1.32, z: deckFrontZ }],
      viewpoints: [{ id: VP_1_ID, label: 'Row 2 Center', posture: 'seated', seatRef: { blockId: BLOCK_1_ID, row: 2, seat: 3 } }],
    },
  }));

  const obstrRake = makeRakeCase(0.08);
  assert.equal(obstrRake.rays[0].status, 'obstructed', `expected obstructed over row 1 head, got ${obstrRake.rays[0].status}`);
  assert.match(obstrRake.rays[0].reason, /Test Rake|row 1|spectator/i);

  const grazingRake = makeRakeCase(0.20);
  assert.equal(grazingRake.rays[0].status, 'grazing', `expected grazing over row 1 head, got ${grazingRake.rays[0].status}`);
  assert.ok(grazingRake.rays[0].clearanceM !== null && grazingRake.rays[0].clearanceM >= 0 && grazingRake.rays[0].clearanceM < 0.15);

  const clearRake = makeRakeCase(0.45);
  assert.equal(clearRake.rays[0].status, 'clear', `expected clear over row 1 head, got ${clearRake.rays[0].status}`);
  assert.ok(clearRake.rays[0].clearanceM === null || clearRake.rays[0].clearanceM >= 0.15);
  assert.ok(clearRake.rays[0].angleWarnings.length > 0, 'steep down angle must emit angle warning WITHOUT flipping clear status');
  assert.equal(clearRake.rays[0].status, 'clear');

  // Removed seat in row 1 opens a clear sightline even at low rake!
  const removedHeadReport = evaluateVenueSightlines(rig, stageWithVenue({
    seating: {
      replaceProcedural: true,
      blocks: [{
        id: BLOCK_1_ID,
        label: 'Gap Block',
        origin: { x: 0, y: 0, z: row1Z },
        yawDeg: 0,
        rows: 2,
        seatsPerRow: 5,
        rowPitchM: 1.0,
        seatPitchM: 0.6,
        risePerRowM: 0.08,
        removedSeats: [{ row: 1, seat: 3 }],
        materialStyle: 'theatre',
      }],
    },
    sightlines: {
      criteria: { eyeHeightSeatedM: 1.2, headAboveEyeM: 0.12, grazingMarginM: 0.15 },
      targets: [{ id: TARGET_1_ID, label: 'Lip', kind: 'stage_lip', x: 0, y: 1.32, z: deckFrontZ }],
      viewpoints: [{ id: VP_1_ID, label: 'Row 2 Behind Gap', posture: 'seated', seatRef: { blockId: BLOCK_1_ID, row: 2, seat: 3 } }],
    },
  }));
  assert.equal(removedHeadReport.rays[0].status, 'clear', 'removed seat in front row must leave sightline clear');
});

test('Sprint 59 Opus #3/#4 safety isolation: sightlines and opaque drapes NEVER alter SceneRaySurfaces, Measure, Laser Safety, Laser Zones, or Pre-flight', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  const look = { ...INITIAL_SHOW_STATE, laser: { ...INITIAL_SHOW_STATE.laser, enabled: true, intensity: 1 } };

  const baseStage = stageWithVenue({
    shell: fullV5Venue().shell,
    seating: fullV5Venue().seating,
  });
  const withV5Stage = stageWithVenue({
    ...fullV5Venue(),
    drapes: [
      ...fullV5Venue().drapes,
      { id: '77777777-7777-4777-8777-777777777799', label: 'Giant Front Drape', kind: 'backdrop', x1: -15, z1: 5.5, x2: 15, z2: 5.5, bottomY: 0, heightM: 12, fabric: 'velvet', occludesSightlines: true },
    ],
  });

  const raysBase = buildSceneRaySurfaces(rig, baseStage);
  const raysV5 = buildSceneRaySurfaces(rig, withV5Stage);
  assert.deepEqual(raysV5, raysBase, 'drapes and sightlines must NOT enter SceneRaySurfaces');

  const laserBase = evaluateLaserSafety(rig, look, { stage: baseStage });
  const laserV5 = evaluateLaserSafety(rig, look, { stage: withV5Stage });
  assert.deepEqual(laserV5, laserBase, 'evaluateLaserSafety must be bit-identical with drapes/sightlines');

  const zonesBase = evaluateLaserZones(rig, look.laser, { stage: baseStage });
  const zonesV5 = evaluateLaserZones(rig, look.laser, { stage: withV5Stage });
  assert.deepEqual(zonesV5, zonesBase, 'evaluateLaserZones must be bit-identical with drapes/sightlines');

  const measuresBase = evaluateStaticHeadMeasures(rig, look, { stage: baseStage });
  const measuresV5 = evaluateStaticHeadMeasures(rig, look, { stage: withV5Stage });
  assert.deepEqual(measuresV5, measuresBase, 'evaluateStaticHeadMeasures must be bit-identical with drapes/sightlines');

  const preflightBase = evaluatePreflight({ rig, showState: look, stage: baseStage, cues: [] });
  const preflightV5 = evaluatePreflight({ rig, showState: look, stage: withV5Stage, cues: [] });
  assert.deepEqual(
    { ...preflightV5, evaluatedAtIso: 'fixed' },
    { ...preflightBase, evaluatedAtIso: 'fixed' },
    'evaluatePreflight must be bit-identical with drapes/sightlines',
  );
});

test('Sprint 59 exports & 3D buffer parity: buildSightlineLineBuffers, CSV (BOM + formula guard + units + note), SVG, DXF, and Desktop save suffix', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  const stage = stageWithVenue({
    ...fullV5Venue(),
    sightlines: {
      ...fullV5Venue().sightlines,
      viewpoints: [
        ...fullV5Venue().sightlines.viewpoints,
        { id: VP_4_ID, label: '=HYPERLINK("http://bad")', posture: 'standing', position: { x: 0, y: 0, z: 14 } },
      ],
    },
  });

  const report = evaluateVenueSightlines(rig, stage);
  const buffers = buildSightlineLineBuffers(report);
  assert.deepEqual(buffers.summary, report.summary);
  assert.equal(buffers.rays.length, report.rays.length);
  for (let i = 0; i < report.rays.length; i++) {
    assert.equal(buffers.rays[i].id, report.rays[i].id);
    assert.equal(buffers.rays[i].status, report.rays[i].status);
    assert.deepEqual(buffers.rays[i].hitPoint, report.rays[i].hitPoint);
  }
  assert.ok(buffers.positions.length >= report.rays.length * 6);
  assert.equal(buffers.positions.length, buffers.colors.length);

  // CSV export: UTF-8 BOM, ft headers, formula neutralization, planning note
  const csv = sightlinesCsv(report, '=SUM(A1)');
  assert.equal(csv.charCodeAt(0), 0xfeff, 'CSV must begin with UTF-8 BOM');
  assert.match(csv, /Distance \(ft\),Clearance \(ft\)/);
  assert.ok(csv.includes("'=SUM(A1)"), 'show name formula must be neutralized');
  assert.ok(csv.includes("'=HYPERLINK("), 'viewpoint formula must be neutralized');
  assert.ok(csv.includes(SIGHTLINE_PLANNING_NOTE), 'CSV must carry non-authoritative planning note');
  assert.match(formatSightlineDistance(1, 'ft'), /3\.28 ft/);
  assert.match(formatSightlineDistance(1, 'm'), /1\.00 m/);
  assert.ok(SIGHTLINE_PROXY_DOCUMENTATION.drapes.includes('Laser Safety'));

  // SVG & DXF export layers
  const svg = exportStageSvg(rig, stage);
  assert.ok(svg.includes('data-object="venue:sightlines"'), 'SVG export must contain venue:sightlines layer');
  const dxf = exportStageDxf(rig, stage);
  assert.ok(dxf.includes('VENUE_SIGHTLINES'), 'DXF export must contain VENUE_SIGHTLINES layer');

  // Desktop save dialog registers .sightlines.csv
  const mainCjs = readFileSync('desktop/main.cjs', 'utf8');
  assert.ok(mainCjs.includes('.sightlines.csv'), 'desktop/main.cjs must register .sightlines.csv suffix');
});

test('Sprint 59 QA regressions (M1, L1, L3): V5-only buildSceneRaySurfaces without resolver loaded, stable HUD callback without per-render teardown, and full angle/unit controls', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);

  // L1: V5-only venue (sightlines + drapes + stairs + ramps + replaceAutoAccess, NO V4 shell/seating)
  // must NOT invoke the lazy V4 ray resolver or throw when resolver is unregistered.
  const v5OnlyStage = stageWithVenue({
    sightlines: fullV5Venue().sightlines,
    replaceAutoAccess: true,
    stairs: fullV5Venue().stairs,
    ramps: fullV5Venue().ramps,
    drapes: fullV5Venue().drapes,
  });
  const baseSurfaces = buildSceneRaySurfaces(rig);
  registerVenueRayResolver(null);
  try {
    const v5OnlySurfaces = buildSceneRaySurfaces(rig, v5OnlyStage);
    assert.deepEqual(v5OnlySurfaces, baseSurfaces, 'V5-only venue must not require V4 ray resolver or alter SceneRaySurfaces');
  } finally {
    registerVenueRayResolver(VENUE_RAY_RESOLVER);
  }

  // M1: App.tsx passes stable memoized handleSightlineData and MeasureOverlayHud does not tear down on unrelated re-renders
  const appSrc = readFileSync('src/App.tsx', 'utf8');
  assert.match(appSrc, /const handleSightlineData = useCallback\(/, 'App.tsx must memoize onSightlineData callback');
  assert.match(appSrc, /onSightlineData=\{handleSightlineData\}/, 'App.tsx must pass stable handleSightlineData prop');
  const hudSrc = readFileSync('src/components/MeasureOverlayHud.tsx', 'utf8');
  assert.match(hudSrc, /onSightlineDataRef\.current = onSightlineData;/, 'MeasureOverlayHud must store callback in a ref');
  assert.doesNotMatch(hudSrc, /\[sightlineReport,\s*onSightlineData\]/, 'MeasureOverlayHud must not depend on onSightlineData identity');

  // L3: Editor exposes Report display units plus all 3 viewing-angle criteria inputs
  const editorSrc = readFileSync('src/components/VenueSightlinesEditor.tsx', 'utf8');
  assert.ok(editorSrc.includes('Report display units'));
  assert.ok(editorSrc.includes('Max up angle'));
  assert.ok(editorSrc.includes('Max horizontal angle'));
  assert.ok(editorSrc.includes('min={15}'), 'maxHorizontalAngleDeg min must match frozen v29 schema (15)');
});

test('Wave M Opus regressions (M2, M3, L4): stock LED wall & side wings, deck-elevated props, yawed off-center GLB models, and procedural venue walls', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  rig.ledWall = { ...rig.ledWall, enabled: true, sideWings: true };
  rig.trussPods = [];
  rig.audioRig = { ...rig.audioRig, lineArrays: false };
  delete rig.platforms;
  const stock = ledPlacement(rig);

  // M2: default targets and led_center preset include unmodified stock main LED wall at ledPlacement()
  const defTargets = defaultSightlineTargets(rig);
  const defLed = defTargets.find((t) => t.kind === 'led_center');
  assert.ok(defLed, 'defaultSightlineTargets must include stock main LED wall');
  assert.ok(Math.abs(defLed.y - stock.y) < 0.01 && Math.abs(defLed.z - stock.z) < 0.01);

  const presetLed = createSightlineTargetPreset('led_center', rig, undefined, new Set());
  assert.ok(Math.abs(presetLed.y - stock.y) < 0.01 && Math.abs(presetLed.z - stock.z) < 0.01);

  // M2: ray aiming behind the stock main LED wall is OBSTRUCTED by Main LED wall, while led_center on it is CLEAR
  const wingOffset = stock.width / 2 + stock.wingGap + stock.wing.width / 2;
  const ledOccReport = evaluateVenueSightlines(rig, stageWithVenue({
    shell: { replaceProcedural: true },
    sightlines: {
      targets: [
        { id: TARGET_1_ID, label: 'Behind LED', kind: 'custom', x: 0, y: stock.y, z: stock.z - 2 },
        { id: TARGET_2_ID, label: 'Behind Right Wing', kind: 'custom', x: stock.x + wingOffset, y: stock.y, z: stock.z - 1 },
        { id: '33333333-3333-4333-8333-333333333339', label: 'LED Center', kind: 'led_center', x: stock.x, y: stock.y, z: stock.z },
      ],
      viewpoints: [
        { id: VP_1_ID, label: 'Center Elevated', posture: 'standing', position: { x: 0, y: stock.y - 1.6, z: rig.stageDepth / 2 + 5 } },
        { id: VP_2_ID, label: 'Right Wing Front', posture: 'standing', position: { x: stock.x + wingOffset, y: stock.y - 1.6, z: rig.stageDepth / 2 + 5 } },
      ],
    },
  }));
  const behindMain = ledOccReport.rays.find((r) => r.viewpointLabel === 'Center Elevated' && r.targetLabel === 'Behind LED');
  assert.equal(behindMain.status, 'obstructed', 'stock main LED wall must obstruct rays passing through it');
  assert.match(behindMain.reason, /LED wall/i);
  const onMain = ledOccReport.rays.find((r) => r.viewpointLabel === 'Center Elevated' && r.targetLabel === 'LED Center');
  assert.equal(onMain.status, 'clear', 'led_center target on stock main LED wall must not self-block');
  const behindWing = ledOccReport.rays.find((r) => r.viewpointLabel === 'Right Wing Front' && r.targetLabel === 'Behind Right Wing');
  assert.equal(behindWing.status, 'obstructed', 'stock IMAG side wing must obstruct rays passing through it');
  assert.match(behindWing.reason, /Wing/i);

  // M3: Layout prop on top of raised stage deck blocks at deckHeight + propHeight/2 (not y=0..propHeight),
  // AND yawed 90° off-center 10×1m GLB model blocks along its rotated Z span while leaving unrotated X span clear!
  const propAndModelStage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [],
    screenEvents: [],
    layout: {
      props: [{ id: '88888888-8888-4888-8888-888888880001', type: 'scenic', x: 0, z: 2, height: 1.5 }],
      models: [{
        id: '88888888-8888-4888-8888-888888880002',
        name: 'Wide Banner',
        assetSha256: 'a'.repeat(64),
        x: 6,
        y: 0,
        z: 18,
        yaw: 90, // rotates local X (0..8m) onto -Z (z in [10, 18], completely downstage of z=8 stage lip!)
        pitch: 0,
        roll: 0,
        scale: 1,
        sourceUnit: 'm',
        autoGround: false,
        bounds: { min: [0, 0, -0.3], max: [8, 4, 0.3] },
      }],
    },
    venue: {
      shell: { replaceProcedural: true },
      sightlines: {
        targets: [
          { id: TARGET_1_ID, label: 'Above prop base', kind: 'custom', x: 0, y: rig.stageHeight + 1.0, z: -2 },
          { id: TARGET_2_ID, label: 'Through rotated model', kind: 'custom', x: 4, y: 2.0, z: 14 },
          { id: '33333333-3333-4333-8333-333333333338', label: 'Past unrotated X', kind: 'custom', x: 11, y: 2.0, z: 14 },
        ],
        viewpoints: [
          { id: VP_1_ID, label: 'Facing deck prop', posture: 'standing', position: { x: 0, y: rig.stageHeight - 0.6, z: rig.stageDepth / 2 + 4 } },
          { id: VP_2_ID, label: 'Side of rotated model', posture: 'standing', position: { x: 8, y: 0.4, z: 14 } },
          { id: VP_3_ID, label: 'Unrotated X check', posture: 'standing', position: { x: 11, y: 0.4, z: 22 } },
        ],
      },
    },
  };
  const m3Report = evaluateVenueSightlines(rig, propAndModelStage);
  const propRay = m3Report.rays.find((r) => r.viewpointLabel === 'Facing deck prop' && r.targetLabel === 'Above prop base');
  assert.equal(propRay.status, 'obstructed', 'deck-seated prop must block at deckHeight + height, not floor y=0');
  assert.match(propRay.reason, /Prop/i);

  const rotatedModelHit = m3Report.rays.find((r) => r.viewpointLabel === 'Side of rotated model' && r.targetLabel === 'Through rotated model');
  assert.equal(rotatedModelHit.status, 'obstructed', '90°-yawed off-center model must block along rotated Z axis');
  assert.match(rotatedModelHit.reason, /Wide Banner/i);

  const unrotatedMiss = m3Report.rays.find((r) => r.viewpointLabel === 'Unrotated X check' && r.targetLabel === 'Past unrotated X');
  assert.equal(unrotatedMiss.status, 'clear', 'unrotated X span (x=11) must be clear when 8m model is rotated 90° onto -Z');

  // L4: Procedural venue wall blocks fixed viewpoint placed outside enclosed arena bounds when replaceProcedural is off
  const arenaRig = structuredClone(RIG_TEMPLATES.arena_mainstage);
  const procWallReport = evaluateVenueSightlines(arenaRig, stageWithVenue({
    sightlines: {
      targets: [{ id: TARGET_1_ID, label: 'Lip', kind: 'stage_lip', x: 0, y: arenaRig.stageHeight, z: arenaRig.stageDepth / 2 }],
      viewpoints: [{ id: VP_1_ID, label: 'Outside Left Wall', posture: 'standing', position: { x: -45, y: 0, z: 12 } }],
    },
  }));
  assert.equal(procWallReport.rays[0].status, 'obstructed', 'procedural arena wall must block outside viewpoint');
  assert.match(procWallReport.rays[0].reason, /Venue left wall/i);
});
