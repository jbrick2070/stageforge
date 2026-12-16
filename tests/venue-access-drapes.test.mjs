import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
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
const { preloadAllShowSchemas } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const {
  ACCESS_PLANNING_NOTE,
  buildAuthoredAccessReservations,
  evaluateVenueAccessAndDrapes,
  orientedRectsOverlap,
  resolveVenueDrapes,
} = await compiler.ssrLoadModule('/src/data/venueAccessDrapes.ts');
const { buildDeckAccess, layoutDeckAccess, updateDeckDetail } = await compiler.ssrLoadModule('/src/engine/stageDetail.ts');
const { buildAuthoredVenueShellGroup, syncAuthoredVenueShellForXr } = await compiler.ssrLoadModule('/src/engine/venueShellMesh.ts');
const { getSharedVelvetWeaveTexture } = await compiler.ssrLoadModule('/src/engine/scenicFabrics.ts');
const { exportStageGlb } = await compiler.ssrLoadModule('/src/engine/stageGlb.ts');
const { exportStageSvg } = await compiler.ssrLoadModule('/src/data/stageDrawing.ts');
const { exportStageDxf } = await compiler.ssrLoadModule('/src/data/stageDxf.ts');
const { validateVenueSchema } = await compiler.ssrLoadModule('/src/data/venueArchitecture.ts');

await preloadAllShowSchemas();

const createSharedMaterials = () =>
  new Proxy({}, {
    get: (cache, key) => {
      if (!cache[key]) {
        const m = new THREE.MeshStandardMaterial({ name: String(key) });
        m.userData.sharedRigMaterial = true;
        cache[key] = m;
      }
      return cache[key];
    },
  });

function stageWithVenue(venue) {
  return {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [{ id: 'main-led' }],
    screenEvents: [],
    venue,
  };
}

function meshTriangleCount(mesh) {
  return mesh.geometry.index ? mesh.geometry.index.count / 3 : mesh.geometry.attributes.position.count / 3;
}

async function withFileReader(run) {
  const undo = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((result) => {
        this.result = result;
        this.onloadend();
      });
    }
  };
  try {
    return await run();
  } finally {
    globalThis.FileReader = undo;
  }
}

test('Sprint 60 frozen schema guard: show-v29.schema.json is untouched (exact SHA-256)', () => {
  const bytes = readFileSync('src/schemas/show-v29.schema.json', 'utf8').replace(/\r\n/g, '\n');
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest, 'f7148ee410ecb62ead17bd324deefc05ba659dc0e6e4a7583ae3cc43b35d6829');
});

test('Sprint 60 stairs & straight ramps: ceil riser math, deck elevation match, rotated free-standing + topLanding, slope run excluding landings, and intermediate landings', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  rig.stageHeight = 1.15; // 1.15 / 0.18 = 6.388 -> round would give 6 (0.1917m > 0.18m!); ceil MUST give 7 (0.1643m <= 0.18m)!
  delete rig.platforms;

  const venue = {
    stairs: [
      {
        id: '55555555-5555-4555-8555-555555550001',
        label: 'Deck SR stair',
        deckId: 'main-deck',
        edge: 'right',
        offsetAlongEdgeM: 0,
        widthM: 1.5,
        maxRiserM: 0.18,
        treadDepthM: 0.30,
        handrails: 'both',
      },
      {
        id: '55555555-5555-4555-8555-555555550002',
        label: 'Rotated free stair',
        origin: { x: -12, y: 0.2, z: 6 },
        yawDeg: 37,
        topY: 1.8,
        topLandingM: 1.4,
        widthM: 1.3,
        maxRiserM: 0.17,
        treadDepthM: 0.28,
        handrails: 'left',
      },
      {
        id: '55555555-5555-4555-8555-555555550003',
        label: 'Dangling deck stair',
        deckId: 'missing-platform-id',
        edge: 'front',
        widthM: 1.2,
      },
    ],
    ramps: [
      {
        id: '66666666-6666-4666-8666-666666660001',
        label: 'ADA 1:12 deck ramp',
        deckId: 'main-deck',
        edge: 'left',
        offsetAlongEdgeM: 0,
        widthM: 1.4,
        slopeRatio: 12,
        maxRisePerRunM: 0.75, // rise 1.15 / 0.75 = 1.533 -> 2 sloped flights + 1 intermediate landing!
        intermediateLandingM: 1.5,
        bottomLandingM: 1.8,
        curbHeightM: 0.08,
        handrails: 'both',
      },
      {
        id: '66666666-6666-4666-8666-666666660002',
        label: 'Free rotated ramp',
        origin: { x: 14, y: 0, z: 8 },
        yawDeg: 135,
        topY: 0.9,
        widthM: 1.2,
        slopeRatio: 10,
        topLandingM: 1.5,
        bottomLandingM: 1.2,
        handrails: 'none',
      },
    ],
  };

  const report = evaluateVenueAccessAndDrapes(rig, stageWithVenue(venue));
  assert.equal(report.planningNote, ACCESS_PLANNING_NOTE);
  assert.equal(report.stairs.length, 2, '2 valid stairs resolved');
  assert.equal(report.unresolved.length, 1, 'dangling deckId must be reported non-fatally');
  assert.equal(report.unresolved[0].deckId, 'missing-platform-id');

  // Deck-anchored stair meets authored deck elevation and uses Math.ceil for risers
  const deckStair = report.stairs[0];
  assert.equal(deckStair.topY, 1.15);
  assert.equal(deckStair.bottomY, 0);
  assert.equal(deckStair.risers, 7, 'ceil(1.15 / 0.18) must be 7, never round=6');
  assert.ok(deckStair.actualRiserM <= 0.18 + 1e-6, `actual riser ${deckStair.actualRiserM} must not exceed maxRiserM`);
  assert.equal(deckStair.runM, Number((6 * 0.30).toFixed(4)));
  assert.equal(deckStair.topX, rig.stageWidth / 2);

  // Rotated free-standing stair honors origin.y, topY, yawDeg, and topLandingM
  const freeStair = report.stairs[1];
  assert.equal(freeStair.bottomY, 0.2);
  assert.equal(freeStair.topY, 1.8);
  assert.equal(freeStair.risers, Math.ceil(1.6 / 0.17));
  assert.ok(freeStair.topLandingCorners?.length === 4);
  assert.ok(Math.abs(freeStair.yawRad - (37 * Math.PI) / 180) < 1e-6);

  // Straight ramp: totalSlopeRunM strictly excludes landings; maxRisePerRunM inserts intermediate landing
  const deckRamp = report.ramps[0];
  assert.equal(deckRamp.totalSlopeRunM, Number((1.15 * 12).toFixed(4)), 'slope run must equal rise * slopeRatio excluding landings');
  assert.equal(deckRamp.segments.filter((s) => s.kind === 'slope').length, 2, '1.15m rise with 0.75m maxRisePerRunM needs 2 sloped runs');
  assert.equal(deckRamp.segments.filter((s) => s.kind === 'landing').length, 2, '1 intermediate + 1 bottom landing');
  assert.equal(deckRamp.totalLengthM, Number((1.15 * 12 + 1.5 + 1.8).toFixed(4)));

  const freeRamp = report.ramps[1];
  assert.equal(freeRamp.totalSlopeRunM, 9.0);
  assert.equal(freeRamp.totalLengthM, Number((9.0 + 1.5 + 1.2).toFixed(4)));

  // Build 3D authoredVenueShell and confirm exact elevation bounds and zero unresolved meshes
  const mats = createSharedMaterials();
  const group = buildAuthoredVenueShellGroup(venue, { rig, mats });
  assert.ok(group);
  const stairTreads = group.getObjectByName('Authored stairs (treads)');
  const stairStruct = group.getObjectByName('Authored stairs (structure)');
  const rampDecks = group.getObjectByName('Authored ramps (decks)');
  const rampRails = group.getObjectByName('Authored ramps (rails)');
  assert.ok(stairTreads && stairStruct && rampDecks && rampRails);
  for (const m of [stairTreads, stairStruct, rampDecks, rampRails]) {
    assert.equal(m.userData.exportRole, 'stage');
  }
  const rampBox = new THREE.Box3().setFromObject(rampDecks);
  assert.ok(Math.abs(rampBox.max.y - 1.15) < 0.05, `ramp top should meet deck elevation 1.15 m, got ${rampBox.max.y}`);
});

test('Sprint 60 approach, landing, and clear-width competition: DJ booth, sub wall, audience rail, adjoining stairs, and off-edge (no silent clamp)', () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  rig.audioRig = { ...rig.audioRig, djBooth: true, subWall: true };
  delete rig.platforms;

  const venue = {
    stairs: [
      // Stair 1 on front edge at offset 0 -> competes with sub wall & audience front rail!
      {
        id: '55555555-5555-4555-8555-555555550101',
        label: 'Front Center Stair',
        deckId: 'main-deck',
        edge: 'front',
        offsetAlongEdgeM: 0,
        widthM: 1.4,
      },
      // Stair 2 directly adjacent & overlapping Stair 1 -> ACCESS_COMPETITION + REDUCED_CLEAR_WIDTH!
      {
        id: '55555555-5555-4555-8555-555555550102',
        label: 'Competing Stair',
        deckId: 'main-deck',
        edge: 'front',
        offsetAlongEdgeM: 0.5,
        widthM: 1.4,
      },
      // Stair 3 pushed past right edge -> OFF_EDGE warning (never silently clamped!)
      {
        id: '55555555-5555-4555-8555-555555550103',
        label: 'Overhanging Stair',
        deckId: 'main-deck',
        edge: 'right',
        offsetAlongEdgeM: rig.stageDepth / 2,
        widthM: 1.4,
      },
      // Stair 4 free-standing right on top of DJ booth -> BOOTH_COMPETITION!
      {
        id: '55555555-5555-4555-8555-555555550104',
        label: 'Booth Stair',
        origin: { x: 0, y: 0, z: 2.0 },
        yawDeg: 0,
        topY: 2.5,
        widthM: 1.2,
      },
    ],
  };

  const report = evaluateVenueAccessAndDrapes(rig, stageWithVenue(venue));
  const codes = new Set(report.conflicts.map((c) => c.code));
  assert.ok(codes.has('SUB_COMPETITION'), 'must detect floor sub wall competition');
  assert.ok(codes.has('AUDIENCE_RAIL_COMPETITION'), 'must detect audience front rail / pit competition');
  assert.ok(codes.has('ACCESS_COMPETITION'), 'must detect adjoining stair competition');
  assert.ok(codes.has('REDUCED_CLEAR_WIDTH'), 'must flag reduced useful clear width');
  assert.ok(codes.has('OFF_EDGE'), 'must report off-edge overhang without silent clamping');
  assert.ok(codes.has('BOOTH_COMPETITION'), 'must detect DJ booth competition');
  const overhanging = report.stairs.find((s) => s.label === 'Overhanging Stair');
  assert.ok(overhanging.offEdgeM >= 0.69, `expected ~0.70m overhang, got ${overhanging.offEdgeM}`);
  assert.equal(overhanging.topZ, rig.stageDepth / 2, 'must not silently clamp off-edge stair');
});

test('Sprint 60 Opus Q2: layoutDeckAccess reservations, replaceAutoAccess, stairs-only cache invalidation, GLB single-owner export, and 40-platform + 32-stair + 16-ramp < 4 ms timing', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  delete rig.platforms;
  const mats = createSharedMaterials();

  // 1. Unauthored fast-path: buildAuthoredAccessReservations returns undefined and layoutDeckAccess is unchanged
  assert.equal(buildAuthoredAccessReservations(rig, undefined), undefined);
  const autoLayout = layoutDeckAccess(rig);
  assert.ok(autoLayout.flights.length >= 1, 'club stage should auto-place deck flights');

  // 2. replaceAutoAccess suppresses automatic flights while preserving deck edges & guard rails
  const replacedVenue = {
    replaceAutoAccess: true,
    stairs: [{
      id: '55555555-5555-4555-8555-555555550201',
      label: 'Back Stair',
      deckId: 'main-deck',
      edge: 'back',
      offsetAlongEdgeM: 0,
      widthM: 1.4,
    }],
  };
  const res = buildAuthoredAccessReservations(rig, replacedVenue);
  assert.ok(res && res.replaceAutoAccess === true);
  assert.equal(res.guardRailOpenings.length, 1);
  const replacedLayout = layoutDeckAccess(rig, rig, res);
  assert.equal(replacedLayout.flights.length, 0, 'replaceAutoAccess must suppress automatic flights');
  assert.ok(replacedLayout.edges.length > 0, 'edges remain intact for skirt/frame/guard rails');
  const accessGroup = buildDeckAccess(rig, mats, replacedLayout);
  assert.equal(accessGroup.getObjectByName('Stair treads'), undefined, 'no automatic stair treads when replaced');

  // 3. Stairs-only edit without replacing deck invalidates updateDeckDetail cache!
  const deckAssembly = new THREE.Group();
  const fallback = new THREE.Group();
  fallback.add(new THREE.Mesh(new THREE.BoxGeometry(rig.stageWidth, rig.stageHeight, rig.stageDepth), mats.stageDeck));
  deckAssembly.add(fallback);
  updateDeckDetail(deckAssembly, fallback, rig, mats, true, true, rig, undefined);
  assert.ok(deckAssembly.getObjectByName('Deck detail')?.getObjectByName('Stair treads'), 'auto stair treads built initially');
  updateDeckDetail(deckAssembly, fallback, rig, mats, true, true, rig, replacedVenue);
  assert.equal(deckAssembly.getObjectByName('Deck detail')?.getObjectByName('Stair treads'), undefined, 'stairs-only edit with same fallback MUST rebuild deck detail and drop auto treads');

  // 4. GLB export passes venue reservations so exported GLB has ZERO overlapping automatic stairs + authored stairs ONCE
  const stageRoot = new THREE.Group();
  const glbDeck = new THREE.Group();
  glbDeck.userData.kind = 'deckAssembly';
  const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(rig.stageWidth, rig.stageHeight, rig.stageDepth), mats.stageDeck);
  baseMesh.userData.exportRole = 'stage';
  glbDeck.add(baseMesh);
  stageRoot.add(glbDeck);
  const shell = buildAuthoredVenueShellGroup(replacedVenue, { rig, mats });
  assert.ok(shell);
  stageRoot.add(shell);
  const glbBlob = await withFileReader(() => exportStageGlb(rig, [stageRoot], mats, undefined, undefined, replacedVenue));
  assert.ok(glbBlob.size > 1000, 'GLB export must succeed with authored stairs + reservations');
  const glbText = Buffer.from(await glbBlob.arrayBuffer()).toString('latin1');
  assert.ok(glbText.includes('Authored stairs (treads)'), 'GLB must contain authored stairs once');
  assert.ok(!glbText.includes('Stair treads'), 'GLB must NOT emit overlapping automatic Stair treads when replaceAutoAccess is on');

  // 5. Timing budget: 40 platforms + 32 stairs + 16 ramps drag reservation + layoutDeckAccess < 4 ms median!
  const stressRig = structuredClone(RIG_TEMPLATES.festival_mega);
  stressRig.platforms = Array.from({ length: 40 }, (_, i) => ({
    id: `plat-${i}`,
    name: `Platform ${i}`,
    x: ((i % 8) - 3.5) * 3.0,
    z: (Math.floor(i / 8) - 2) * 3.0,
    width: 2.8,
    depth: 2.8,
    height: 0.6 + (i % 4) * 0.45,
  }));
  const stressVenue = {
    stairs: Array.from({ length: 32 }, (_, i) => ({
      id: `55555555-5555-4555-8555-5555555510${String(i).padStart(2, '0')}`,
      label: `Stair ${i}`,
      deckId: `plat-${i}`,
      edge: (['front', 'back', 'left', 'right'])[i % 4],
      offsetAlongEdgeM: 0,
      widthM: 1.1,
    })),
    ramps: Array.from({ length: 16 }, (_, i) => ({
      id: `66666666-6666-4666-8666-6666666610${String(i).padStart(2, '0')}`,
      label: `Ramp ${i}`,
      origin: { x: -20 + i * 2.5, y: 0, z: 12 },
      yawDeg: (i * 15) % 180,
      topY: 1.2,
      widthM: 1.2,
      slopeRatio: 12,
    })),
  };
  // Warm up JIT
  for (let w = 0; w < 3; w++) {
    const r = buildAuthoredAccessReservations(stressRig, stressVenue);
    layoutDeckAccess(stressRig, stressRig, r);
  }
  const samples = [];
  for (let s = 0; s < 15; s++) {
    const t0 = performance.now();
    const r = buildAuthoredAccessReservations(stressRig, stressVenue);
    layoutDeckAccess(stressRig, stressRig, r);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const medianMs = samples[Math.floor(samples.length / 2)];
  assert.ok(medianMs < 4.0, `40 platforms + 32 stairs + 16 ramps drag layout median ${medianMs.toFixed(2)} ms must stay < 4.0 ms`);
});

test('Sprint 60 Opus Q3 drapes: desktop velvet sheen + shared weave texture vs Quest standard, curved cyc, 2 overlapping export-safe scrims (0 ShaderMaterial), 48-drape draw/tri budgets, and SVG/DXF layers', async () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  const mats = createSharedMaterials();

  // Build 48 drapes covering all 6 fabrics (including 4 overlapping scrims and curved cycloramas)
  const fabrics = [
    ['backdrop', 'velvet', '#181420', 1.8, 0],
    ['leg', 'commando', '#101014', 1.5, 0],
    ['cyclorama', 'cyclorama', '#dde2ec', 1.0, 1.4],
    ['scrim', 'scrim_black', '#1c1f26', 1.0, 0],
    ['scrim', 'scrim_white', '#e6e8ee', 1.0, 0],
    ['scrim', 'scrim_silver', '#c2cad6', 1.0, 0],
  ];
  const drapes48 = Array.from({ length: 48 }, (_, i) => {
    const [kind, fabric, color, fullness, curveDepthM] = fabrics[i % fabrics.length];
    const z = -6 + (i % 12) * 0.9;
    return {
      id: `77777777-7777-4777-8777-7777777700${String(i).padStart(2, '0')}`,
      label: `Drape ${i + 1}`,
      kind,
      x1: -6,
      z1: z,
      x2: 6,
      z2: z,
      bottomY: 0,
      heightM: 6,
      fullness,
      ...(curveDepthM > 0 ? { curveDepthM } : {}),
      fabric,
      color,
    };
  });

  const resolved = resolveVenueDrapes({ drapes: drapes48 });
  assert.equal(resolved.length, 48);
  assert.equal(resolved.find((d) => d.kind === 'cyclorama').planPoints.length, 17, 'curved cyc should sample 17 Bezier plan points');

  // Desktop 48-drape build
  const desktopGroup = buildAuthoredVenueShellGroup({ drapes: drapes48 }, { xr: false, rig, mats });
  assert.ok(desktopGroup);
  const desktopDrapeMeshes = desktopGroup.children.filter((c) => c.userData.venueShellPart === 'drapes');
  assert.ok(desktopDrapeMeshes.length <= 5, `desktop drape draws must be <= 5, got ${desktopDrapeMeshes.length}`);
  let desktopTris = 0;
  for (const m of desktopDrapeMeshes) {
    assert.equal(m.userData.exportRole, 'stage', 'every authored drape mesh must export as stage');
    assert.equal(m.material.type === 'ShaderMaterial', false, 'authored drapes must NEVER use ShaderMaterial');
    assert.equal(m.material.vertexColors, true, 'drape batches must use vertexColors');
    desktopTris += meshTriangleCount(m);
  }
  assert.ok(desktopTris <= 16_000, `48-drape desktop tris ${desktopTris} must stay <= 16,000`);
  const velvetMesh = desktopDrapeMeshes.find((m) => m.userData.drapeBucket === 'velvet');
  assert.ok(velvetMesh && velvetMesh.material instanceof THREE.MeshPhysicalMaterial, 'desktop velvet uses MeshPhysicalMaterial sheen');
  // Shared weave texture is allocated ONCE across repeated builds
  const tex1 = getSharedVelvetWeaveTexture();
  const tex2 = getSharedVelvetWeaveTexture();
  assert.strictEqual(tex1, tex2, 'velvet weave texture must share one single instance');

  // Quest XR 48-drape build
  const xrGroup = buildAuthoredVenueShellGroup({ drapes: drapes48 }, { xr: true, rig, mats });
  assert.ok(xrGroup);
  const xrDrapeMeshes = xrGroup.children.filter((c) => c.userData.venueShellPart === 'drapes');
  assert.ok(xrDrapeMeshes.length <= 5, `XR drape draws must be <= 5, got ${xrDrapeMeshes.length}`);
  let xrTris = 0;
  for (const m of xrDrapeMeshes) {
    assert.equal(m.userData.exportRole, 'stage');
    assert.equal(m.material instanceof THREE.MeshPhysicalMaterial, false, 'XR drapes must use plain MeshStandardMaterial, never MeshPhysicalMaterial');
    xrTris += meshTriangleCount(m);
  }
  assert.ok(xrTris <= 6_000, `48-drape XR tris ${xrTris} must stay <= 6,000`);

  // Two overlapping transparent scrims export cleanly via GLB without ShaderMaterial errors
  const scrimVenue = {
    drapes: [
      { id: '77777777-7777-4777-8777-777777771001', label: 'Front Scrim', kind: 'scrim', x1: -5, z1: 1, x2: 5, z2: 1, bottomY: 0, heightM: 5, fabric: 'scrim_black' },
      { id: '77777777-7777-4777-8777-777777771002', label: 'Mid Silver Gauze', kind: 'scrim', x1: -5, z1: 0, x2: 5, z2: 0, bottomY: 0, heightM: 5, fabric: 'scrim_silver' },
    ],
    stairs: [{ id: '55555555-5555-4555-8555-555555550901', label: 'SR Stair', deckId: 'main-deck', edge: 'right', widthM: 1.4 }],
    ramps: [{ id: '66666666-6666-4666-8666-666666660901', label: 'SL Ramp', deckId: 'main-deck', edge: 'left', widthM: 1.4, slopeRatio: 12 }],
  };
  const scrimGroup = buildAuthoredVenueShellGroup(scrimVenue, { xr: false, rig, mats });
  const glb = await withFileReader(() => exportStageGlb(rig, [scrimGroup], mats, undefined, undefined, scrimVenue));
  assert.ok(glb.size > 500, 'GLB export with overlapping scrims must succeed cleanly');

  // SVG and DXF export layers
  const stage = stageWithVenue(scrimVenue);
  const svg = exportStageSvg(rig, stage);
  assert.ok(svg.includes('data-object="venue:stairs"'), 'SVG must contain venue:stairs');
  assert.ok(svg.includes('data-object="venue:ramps"'), 'SVG must contain venue:ramps');
  assert.ok(svg.includes('data-object="venue:drapes"'), 'SVG must contain venue:drapes');

  const dxf = exportStageDxf(rig, stage);
  assert.ok(dxf.includes('VENUE_STAIRS'), 'DXF must contain VENUE_STAIRS');
  assert.ok(dxf.includes('VENUE_RAMPS'), 'DXF must contain VENUE_RAMPS');
  assert.ok(dxf.includes('VENUE_DRAPES'), 'DXF must contain VENUE_DRAPES');
});

test('Wave M Opus & Sonnet regressions (M1, M4, L1-L3): XR WebXR shell sync, extreme XR stair/ramp tri cap <= 8k, free ramp SVG centerline bounds, hidden-deck reservations, anchored ramp topLandingM rejection, and desktop velvet GLB export', async () => {
  const rig = structuredClone(RIG_TEMPLATES.festival_mega);
  const mats = createSharedMaterials();

  // Opus M1 / Sonnet M1: StageEngine rebuilds authoredVenueShell on WebXR lease enter & exit; builtForXr tracks mode
  const engineSrc = readFileSync('src/engine/StageEngine.ts', 'utf8');
  assert.match(engineSrc, /this\.syncAuthoredVenueShellForXr\(\);[\s\S]*this\.syncStageModels\(\);/, 'WebXR acquire must sync authoredVenueShell for XR');
  assert.match(engineSrc, /this\.syncDetailedHumanPolicy\(\);\s*this\.syncAuthoredVenueShellForXr\(\);\s*this\.modelCache\.gear\?\.setTargets/, 'WebXR restore must sync authoredVenueShell back to desktop');
  const deskShell = buildAuthoredVenueShellGroup({
    drapes: [{ id: '77777777-7777-4777-8777-777777779001', label: 'Velvet', kind: 'backdrop', x1: -5, z1: -3, x2: 5, z2: -3, bottomY: 0, heightM: 6, fullness: 1.8, fabric: 'velvet' }],
  }, { xr: false, rig, mats });
  assert.equal(deskShell.userData.builtForXr, false);
  const fakeVenueRoot = new THREE.Group();
  fakeVenueRoot.add(deskShell);
  const velvetVenue = {
    drapes: [{ id: '77777777-7777-4777-8777-777777779001', label: 'Velvet', kind: 'backdrop', x1: -5, z1: -3, x2: 5, z2: -3, bottomY: 0, heightM: 6, fullness: 1.8, fabric: 'velvet' }],
  };
  assert.equal(syncAuthoredVenueShellForXr(fakeVenueRoot, velvetVenue, { xr: false, rig, mats }), false, 'no-op when builtForXr matches');
  assert.equal(syncAuthoredVenueShellForXr(fakeVenueRoot, velvetVenue, { xr: true, rig, mats }), true, 'must rebuild shell on WebXR entry');
  const xrShell = fakeVenueRoot.children.find((c) => c.userData.kind === 'authoredVenueShell');
  assert.equal(xrShell.userData.builtForXr, true);
  assert.equal(xrShell.getObjectByName('Authored drapes (velvet)').material instanceof THREE.MeshPhysicalMaterial, false, 'WebXR swap drops MeshPhysicalMaterial');
  assert.equal(syncAuthoredVenueShellForXr(fakeVenueRoot, velvetVenue, { xr: false, rig, mats }), true, 'must restore desktop shell on WebXR exit');
  const restoredShell = fakeVenueRoot.children.find((c) => c.userData.kind === 'authoredVenueShell');
  assert.equal(restoredShell.userData.builtForXr, false);
  assert.equal(restoredShell.getObjectByName('Authored drapes (velvet)').material instanceof THREE.MeshPhysicalMaterial, true, 'WebXR exit restores desktop velvet sheen');

  // Sonnet missing test #5: Desktop pleated velvet (MeshPhysicalMaterial + RG8 weave hook) exports cleanly to GLB!
  const velvetGlb = await withFileReader(() => exportStageGlb(rig, [deskShell], mats));
  assert.ok(velvetGlb.size > 1000, 'GLB export must succeed with desktop pleated velvet sheen material');

  // Opus L1: Extreme 32 tall stairs (40m rise!) + 16 tall ramps stay strictly <= 8,000 tris in XR!
  const extremeVenue = {
    stairs: Array.from({ length: 32 }, (_, i) => ({
      id: `55555555-5555-4555-8555-5555555590${String(i).padStart(2, '0')}`,
      label: `Tall Stair ${i}`,
      origin: { x: -30 + i * 2, y: 0, z: 10 },
      yawDeg: 0,
      topY: 40,
      topLandingM: 1.5,
      widthM: 1.4,
    })),
    ramps: Array.from({ length: 16 }, (_, i) => ({
      id: `66666666-6666-4666-8666-6666666690${String(i).padStart(2, '0')}`,
      label: `Tall Ramp ${i}`,
      origin: { x: -20 + i * 2.5, y: 0, z: 20 },
      yawDeg: 0,
      topY: 6,
      widthM: 1.4,
      slopeRatio: 12,
      maxRisePerRunM: 0.75,
      intermediateLandingM: 1.5,
    })),
  };
  const extremeXr = buildAuthoredVenueShellGroup(extremeVenue, { xr: true, rig, mats });
  let extremeAccessTris = 0;
  for (const child of extremeXr.children) {
    if (child.userData.venueShellPart === 'stairs' || child.userData.venueShellPart === 'ramps') {
      extremeAccessTris += meshTriangleCount(child);
    }
  }
  assert.ok(extremeAccessTris > 0 && extremeAccessTris <= 8_000, `extreme XR access tris ${extremeAccessTris} must stay <= 8,000`);

  // Sonnet L1: Free-standing ramp with topLandingM=1.5 keeps SVG centerline strictly inside its footprint polygon
  const freeRampStage = stageWithVenue({
    ramps: [{
      id: '66666666-6666-4666-8666-666666668801',
      label: 'Landing Ramp',
      origin: { x: 0, y: 0, z: 15 },
      yawDeg: 0,
      topY: 1.0,
      widthM: 1.4,
      slopeRatio: 10,
      topLandingM: 1.5,
      bottomLandingM: 1.2,
    }],
  });
  const freeRampRep = evaluateVenueAccessAndDrapes(rig, freeRampStage);
  const rm = freeRampRep.ramps[0];
  assert.equal(rm.vStart, -1.5);
  assert.equal(rm.vEnd, 11.2);
  const svgFreeRamp = exportStageSvg(rig, freeRampStage);
  const lineMatch = svgFreeRamp.match(/data-object="venue:ramps"[\s\S]*?<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/);
  assert.ok(lineMatch, 'SVG must contain dashed ramp centerline');
  const [, , y1Str, , y2Str] = lineMatch;
  const zs = rm.planCorners.map((p) => p.z);
  const minFootZ = Math.min(...zs);
  const maxFootZ = Math.max(...zs);
  assert.ok(Math.abs(Number(y1Str) - minFootZ) < 0.01, `SVG line start ${y1Str} must match top-landing edge ${minFootZ}`);
  assert.ok(Math.abs(Number(y2Str) - maxFootZ) < 0.01, `SVG line end ${y2Str} must match bottom edge ${maxFootZ} (no overshoot)`);

  // Sonnet L2: Layer-filtered rig hiding main-deck still keeps authored access reservations from unfiltered authoredRig
  const clubRig = structuredClone(RIG_TEMPLATES.club_stage);
  clubRig.platforms = [
    { id: 'main-deck', name: 'Main deck', x: 0, z: 0, width: 8, depth: 6, height: 1.2 },
    { id: 'wing-deck', name: 'Wing deck', x: 6, z: 0, width: 4, depth: 6, height: 1.2 },
  ];
  const hiddenMainRig = { ...clubRig, platforms: [clubRig.platforms[1]] };
  const hiddenVenue = {
    replaceAutoAccess: true,
    stairs: [{ id: '55555555-5555-4555-8555-555555558801', label: 'Main Stair', deckId: 'main-deck', edge: 'right', widthM: 1.4 }],
  };
  const assembly = new THREE.Group();
  const fb = new THREE.Group();
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(4, 1.2, 6), mats.stageDeck);
  fascia.name = 'Deck fascia';
  fb.add(fascia);
  assembly.add(fb);
  updateDeckDetail(assembly, fb, hiddenMainRig, mats, true, true, clubRig, hiddenVenue);
  assert.equal(assembly.getObjectByName('Deck detail')?.getObjectByName('Stair treads'), undefined, 'hidden deck must not drop replaceAutoAccess / authored reservations');

  // Sonnet L3: validateVenueSchema rejects topLandingM on a deck-anchored ramp
  const errs = [];
  validateVenueSchema({
    rig,
    stage: stageWithVenue({
      ramps: [{
        id: '66666666-6666-4666-8666-666666668899',
        label: 'Invalid anchored topLanding',
        deckId: 'main-deck',
        edge: 'left',
        widthM: 1.4,
        slopeRatio: 12,
        topLandingM: 2.0,
      }],
    }),
  }, (p, m) => errs.push(`${p}: ${m}`));
  assert.ok(errs.some((e) => e.includes('topLandingM')), `expected topLandingM rejection on anchored ramp, got ${errs.join('; ')}`);

  // Opus M4 + L2: Editor bounds align strictly with frozen v29 schema and display bottomLandingM ?? 0
  const adEditorSrc = readFileSync('src/components/VenueAccessDrapesEditor.tsx', 'utf8');
  assert.ok(adEditorSrc.includes('max={0.24}'), 'stair maxRiserM max must be 0.24');
  assert.ok(adEditorSrc.includes('min={0.22}'), 'stair treadDepthM min must be 0.22');
  assert.ok(adEditorSrc.includes('max={3}'), 'ramp maxRisePerRunM max must be 3');
  assert.ok(adEditorSrc.includes('min={0.9} max={6}'), 'ramp intermediateLandingM min must be 0.9');
  assert.ok(adEditorSrc.includes('rm.bottomLandingM ?? 0'), 'ramp bottomLandingM must display 0 when unset');
  assert.ok(adEditorSrc.includes('Math.min(10,'), 'drape curveDepthM max must cap at 10');
});
