import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

let server;
let archetypesMod;
let modelsMod;
let placementMod;
let presetsMod;
let geometryMod;
let filmCastMod;
let danceMod;
let lightingMod;
let directorMod;
let showFileMod;
let dmxPatchMod;
let touringRigsMod;
let rigImportMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  archetypesMod = await server.ssrLoadModule('/src/engine/concertCrowdArchetypes.ts');
  modelsMod = await server.ssrLoadModule('/src/data/crowdModels.ts');
  placementMod = await server.ssrLoadModule('/src/data/crowdPlacement.ts');
  presetsMod = { ...(await server.ssrLoadModule('/src/data/presets.ts')), ...(await server.ssrLoadModule('/src/data/showSeed.ts')) };
  geometryMod = await server.ssrLoadModule('/src/engine/geometryBuilders.ts');
  filmCastMod = await server.ssrLoadModule('/src/data/crowdFilmCast.ts');
  danceMod = await server.ssrLoadModule('/src/engine/crowdDanceShader.ts');
  lightingMod = await server.ssrLoadModule('/src/engine/crowdLighting.ts');
  directorMod = await server.ssrLoadModule('/src/engine/concertOpticsDirector.ts');
  showFileMod = await server.ssrLoadModule('/src/data/showFile.ts');
  dmxPatchMod = await server.ssrLoadModule('/src/data/dmxPatch.ts');
  touringRigsMod = await server.ssrLoadModule('/src/data/touringRigs.ts');
  rigImportMod = await server.ssrLoadModule('/src/data/rigImport.ts');
});

after(async () => {
  await server?.close();
});

describe('B3 Commit 1: Single-batch indexed 224-triangle concert crowd template & continuous animated bounds', () => {
  it('builds an indexed 224-triangle template with exact 13-location attribute layout and zero unused uv/instanceColor', () => {
    const geo = archetypesMod.buildConcertTemplateGeometry();
    try {
      const index = geo.getIndex();
      assert.ok(index, 'template geometry must be indexed');
      assert.equal(index.count % 3, 0);
      assert.equal(index.count / 3, 224, 'exact 140 body + 48 arms + 24 hood + 12 phone = 224 triangles');

      assert.equal(geo.getAttribute('uv'), undefined, 'must not allocate unused uv');
      assert.equal(geo.getAttribute('instanceColor'), undefined, 'must not allocate unused instanceColor');

      assert.ok(geo.getAttribute('position'));
      assert.ok(geo.getAttribute('normal'));
      assert.ok(geo.getAttribute('color'));
      assert.equal(geo.getAttribute('crowdArmPart').itemSize, 4);
      assert.equal(geo.getAttribute('crowdSurface').itemSize, 2);

      // Verify all 5 part codes and phone screen mask exist.
      const armPart = geo.getAttribute('crowdArmPart');
      const surface = geo.getAttribute('crowdSurface');
      const partsSeen = new Set();
      let screenVerts = 0;
      for (let i = 0; i < armPart.count; i++) {
        partsSeen.add(armPart.getX(i));
        if (surface.getY(i) > 0.5) screenVerts++;
      }
      assert.deepEqual([...partsSeen].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
      assert.ok(screenVerts > 0, 'embedded phone screen faces must carry screenMask = 1');

      // Populate per-instance attributes and verify exact 13-location budget:
      // position(1)+normal(1)+color(1)+crowdArmPart(1)+crowdSurface(1) + instanceMatrix(4) + crowdDancer(1) + crowdArchetype(1) + crowdSkinColor(1) + crowdClothingColor(1) = 13
      const codes = archetypesMod.populateConcertTemplateInstanceAttributes(geo, [
        { id: 'a', phone: false },
        { id: 'b', phone: true },
        { id: 'c', archetype: 'hoodie-one-arm' },
      ]);
      assert.equal(codes.length, 3);
      assert.equal(codes[1], 3, 'authored phone occupant must receive phone-recording archetype');
      assert.equal(codes[2], 2, 'explicit hoodie archetype preserved');
      assert.equal(geo.getAttribute('instanceColor'), undefined);
      assert.equal(geo.getAttribute('crowdArchetype').itemSize, 1);
      assert.equal(geo.getAttribute('crowdSkinColor').itemSize, 3);
      assert.equal(geo.getAttribute('crowdClothingColor').itemSize, 3);

      const perVertexLocs = Object.keys(geo.attributes).filter((k) => !geo.attributes[k].isInstancedBufferAttribute).length;
      const instancedLocs = Object.keys(geo.attributes).filter((k) => geo.attributes[k].isInstancedBufferAttribute).length;
      // +4 for instanceMatrix + 1 for crowdDancer = 13 total WebGL2 vertex locations
      assert.equal(perVertexLocs + instancedLocs + 4 + 1, 13);
    } finally {
      geo.dispose();
    }
  });

  it('passes continuous animated-bounds admission for human-v1 and human-v2 and rejects tighter envelopes', () => {
    const geo = archetypesMod.buildConcertTemplateGeometry();
    try {
      const bounds = archetypesMod.validateConcertTemplateAdmission(geo, [
        'stageforge-human-v1',
        'stageforge-human-v2',
      ], 1.12);
      assert.ok(bounds.minY >= -0.001, `minY ${bounds.minY} must not dip below floor`);
      assert.ok(
        bounds.maxRadiusM <= modelsMod.STAGEFORGE_HUMAN_V2.poses.standing.clearanceRadiusM,
        `animated radius ${bounds.maxRadiusM} m must stay <= human-v2 0.34 m`,
      );
      assert.ok(
        bounds.scaledMaxY <= modelsMod.STAGEFORGE_HUMAN_V2.poses.standing.maxHeightM,
        `animated scaledMaxY ${bounds.scaledMaxY} m must stay <= human-v2 2.02 m`,
      );
      assert.ok(
        bounds.scaledMaxY <= modelsMod.STAGEFORGE_HUMAN_V1.poses.standing.maxHeightM,
        `animated scaledMaxY ${bounds.scaledMaxY} m must stay <= human-v1 2.15 m`,
      );

      // Verify rejection when a tighter envelope (e.g. moth 0.30 m clearance) is tested against the template
      assert.throws(
        () => archetypesMod.validateConcertTemplateAdmission(geo, ['stageforge-moth-v1'], 1.12),
        /exceeds stageforge-moth-v1/i,
      );

      // Verify hood collapses to pivot for non-hoodie archetypes and phone collapses for non-phone archetypes.
      const pos = geo.getAttribute('position');
      const norm = geo.getAttribute('normal');
      const armPart = geo.getAttribute('crowdArmPart');
      const outPos = [0, 0, 0];
      const outNorm = [0, 1, 0];
      for (let i = 0; i < pos.count; i++) {
        const partCode = armPart.getX(i);
        if (partCode === 3) {
          archetypesMod.deformConcertTemplateVertex(
            pos.getX(i), pos.getY(i), pos.getZ(i),
            norm.getX(i), norm.getY(i), norm.getZ(i),
            partCode, armPart.getY(i), armPart.getZ(i), armPart.getW(i),
            0, 1, 1, 0.5, outPos, outNorm,
          );
          assert.equal(outPos[0], armPart.getY(i));
          assert.equal(outPos[1], armPart.getZ(i));
          assert.equal(outPos[2], armPart.getW(i));
        }
        if (partCode === 4) {
          archetypesMod.deformConcertTemplateVertex(
            pos.getX(i), pos.getY(i), pos.getZ(i),
            norm.getX(i), norm.getY(i), norm.getZ(i),
            partCode, armPart.getY(i), armPart.getZ(i), armPart.getW(i),
            1, 1, 1, 0.5, outPos, outNorm,
          );
          assert.equal(outPos[0], armPart.getY(i));
          assert.equal(outPos[1], armPart.getZ(i));
          assert.equal(outPos[2], armPart.getW(i));
        }
      }
    } finally {
      geo.dispose();
    }
  });
});

describe('B3 Commit 2: CrowdPresentation render policy, admission, hybrid preservation, and deterministic unauthored crowd', () => {
  it('preserves identical placement IDs, anchors, and count for unauthored standing crowds while merging into 1 concert batch (0 textures, -27,200 tris/view on 680)', () => {
    const arena = structuredClone(presetsMod.RIG_TEMPLATES.arena_mainstage);
    const libLayout = placementMod.defaultAudienceCrowd(arena, 'library');
    const conLayout = placementMod.defaultAudienceCrowd(arena, 'concert');
    const libResolved = placementMod.resolveCrowdLayout(arena, libLayout);
    const conResolved = placementMod.resolveCrowdLayout(arena, conLayout);

    assert.equal(conResolved.placed, libResolved.placed, 'headcount must stay identical across library and concert presentation');
    assert.deepEqual(
      conResolved.placements.map((p) => [p.id, p.x, p.y, p.z]),
      libResolved.placements.map((p) => [p.id, p.x, p.y, p.z]),
      'deterministic placement IDs and anchors must stay identical',
    );

    const libAdm = modelsMod.crowdResourceAdmission(libResolved.placements, 'xr', 2, 'library');
    const conAdm = modelsMod.crowdResourceAdmission(conResolved.placements, 'xr', 2, 'concert');
    assert.equal(conAdm.admitted, true);
    assert.equal(conAdm.figureBatches, 1);
    assert.equal(conAdm.footprintBatches, 1);
    assert.equal(conAdm.phoneBatches, 0);
    assert.equal(conAdm.sceneDraws, 2, '1 concert body batch + 1 stationary footprint batch = 2 draws/view (0 draw delta)');
    assert.equal(conAdm.sceneDraws, libAdm.sceneDraws);
    assert.equal(conAdm.rendererTextures, 0, 'concert template releases packed vertex texture (-1 texture)');
    assert.ok(conAdm.sceneTriangles < libAdm.sceneTriangles, 'concert template saves submitted triangles per view');
    // Verify exact arithmetic for a 680-person standing source (264 -> 224 = -40 tris/person = -27,200/view)
    const standing680 = Array.from({ length: 680 }, () => ({ modelId: 'stageforge-human-v1', pose: 'standing', phone: false }));
    const admLib680 = modelsMod.crowdResourceAdmission(standing680, 'xr', 2, 'library');
    const admCon680 = modelsMod.crowdResourceAdmission(standing680, 'xr', 2, 'concert');
    assert.equal(admLib680.sceneTriangles - admCon680.sceneTriangles, 27_200);
    assert.equal(admLib680.submittedTriangles - admCon680.submittedTriangles, 54_400);
  });

  it('keeps nonhuman originals, Steamboat cast, seated sources, and explicit detailed variants on their library paths in hybrid crowds', () => {
    const hybrid = [
      { id: 'h1', modelId: 'stageforge-human-v1', pose: 'standing', phone: true },
      { id: 'h2', modelId: 'stageforge-human-v2', pose: 'standing', phone: false },
      { id: 'h-seated', modelId: 'stageforge-human-v2', pose: 'seated', phone: false },
      { id: 'h-detailed', modelId: 'stageforge-human-v2', pose: 'standing', phone: false, detailedVariant: 'near-a' },
      { id: 'fox', modelId: 'stageforge-fox-v1', pose: 'standing', phone: false },
      { id: 'boat', modelId: filmCastMod.STEAMBOAT_MODEL_IDS[0], pose: 'standing', phone: false },
    ];
    const plans = modelsMod.planCrowdFigureBatches(hybrid, 'high', 'concert');
    const concertBatch = plans.find((p) => p.concertTemplate);
    assert.ok(concertBatch, 'eligible standing humans form one concert template batch');
    assert.deepEqual(concertBatch.placements.map((p) => p.id), ['h1', 'h2']);
    assert.equal(concertBatch.trianglesPerInstance, 224);

    // Remaining 4 placements retain exact library/packed/seated/detailed paths!
    const remainingIds = plans.filter((p) => !p.concertTemplate).flatMap((p) => p.placements.map((x) => x.id)).sort();
    assert.deepEqual(remainingIds, ['boat', 'fox', 'h-detailed', 'h-seated']);
  });

  it('builds a real single-batch concert venue without separate handset mesh, allocates zero instanceColor/uv, and flags embedded phones for detailed-human exclusion', () => {
    const arena = structuredClone(presetsMod.RIG_TEMPLATES.arena_mainstage);
    const conLayout = placementMod.defaultAudienceCrowd(arena, 'concert');
    const conResolved = placementMod.resolveCrowdLayout(arena, conLayout);
    const mats = geometryMod.createSharedMaterials({ tier: 'high' });
    const phoneGlow = { value: 0 };
    const built = geometryMod.buildVenueArchitecture(
      'arena',
      0,
      mats,
      arena.stageWidth,
      arena.stageDepth,
      arena.stageHeight,
      conResolved,
      'high',
      'concert',
      archetypesMod,
      phoneGlow,
    );
    try {
      assert.equal(built.crowdBatches.length, 1);
      const batch = built.crowdBatches[0];
      assert.equal(batch.concertTemplate, true);
      assert.equal(batch.phonesMesh, null, 'concert template embeds phone screen with zero separate handset draw');
      assert.equal(batch.mesh.instanceColor, null, 'must not allocate unused instanceColor');
      assert.equal(batch.mesh.geometry.getAttribute('uv'), undefined, 'must not allocate unused uv');
      assert.equal(batch.mesh.geometry.getIndex().count / 3, 224);
      assert.equal(batch.mesh.material.defines?.CROWD_CONCERT_TEMPLATE, 1);
      const embeddedPhoneCount = batch.transforms.filter((t) => t.embeddedPhone).length;
      assert.ok(embeddedPhoneCount > 0, 'concert template must flag embedded phone owners for detailed-human exclusion');
    } finally {
      geometryMod.disposeSharedMaterials(mats);
    }
  });
});

describe('B3 Commit 3: Shader hook composition (crowd-concert-surface order 20 + crowd-dance order 45 + crowd-show-lighting order 50)', () => {
  it('composes all 3 hooks cleanly with versioned cache keys, rotates arm normals before shear, keeps mvPosition in project_vertex, and evaluates vCrowdHeight after arm/dance deformation', () => {
    const danceUniforms = new danceMod.CrowdDanceUniforms();
    const phoneGlow = { value: 0.75 };

    // 1. Non-concert library material keeps exact `|crowd-dance-v2` cache key with no concert defines.
    const libMat = new THREE.MeshStandardMaterial({ vertexColors: true });
    danceUniforms.bind(libMat);
    assert.ok(libMat.customProgramCacheKey().includes('|crowd-dance-v2'));
    assert.ok(!libMat.customProgramCacheKey().includes('concert'));

    // 2. Concert-template material composes crowd-concert-surface (20) -> crowd-dance (45) -> crowd-show-lighting (50).
    const conMat = new THREE.MeshStandardMaterial({ vertexColors: true });
    conMat.defines = { CROWD_CONCERT_TEMPLATE: 1 };
    archetypesMod.attachConcertCrowdSurfaceHook(conMat, phoneGlow);
    danceUniforms.bind(conMat);
    assert.ok(conMat.customProgramCacheKey().includes('|crowd-concert-surface-v1'));
    assert.ok(conMat.customProgramCacheKey().includes('|crowd-dance-v3-concert'));

    // Clone through CrowdLightingController's hook-preserving path to verify full 3-hook composition.
    const mesh = new THREE.InstancedMesh(archetypesMod.buildConcertTemplateGeometry(), conMat, 4);
    const lightingCtrl = new lightingMod.CrowdLightingController('high');
    lightingCtrl.bindVenue({
      crowdMesh: mesh,
      phonesMesh: null,
      batches: [{ mesh, phonesMesh: null }],
      transforms: [{ x: 0, y: 0, z: 10 }],
      seated: false,
      stageDepth: 11,
    });
    lightingCtrl.setEnabled(true);
    const litMat = mesh.material;
    assert.notEqual(litMat, conMat);
    assert.equal(litMat.defines?.CROWD_CONCERT_TEMPLATE, 1, 'cloneMaterialWithHooks must preserve custom defines (CROWD_CONCERT_TEMPLATE) across CrowdLightingController clone');
    const cacheKey = litMat.customProgramCacheKey();
    assert.ok(cacheKey.includes('|crowd-concert-surface-v1'));
    assert.ok(cacheKey.includes('|crowd-dance-v3-concert'));
    assert.ok(cacheKey.includes('|crowd-show-v1-2'));

    // Simulate Three.js Standard shader compilation through onBeforeCompile.
    const fakeShader = {
      uniforms: {},
      vertexShader: [
        '#include <common>',
        '#include <color_vertex>',
        '#include <batching_vertex>',
        '#include <beginnormal_vertex>',
        '#include <defaultnormal_vertex>',
        '#include <begin_vertex>',
        '#include <morphtarget_vertex>',
        '#include <project_vertex>',
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <emissivemap_fragment>',
        '#include <opaque_fragment>',
      ].join('\n'),
    };
    litMat.onBeforeCompile(fakeShader, {});

    assert.equal(fakeShader.uniforms.uCrowdPhoneGlow, phoneGlow);
    assert.ok(fakeShader.uniforms.uCrowdArmLift);
    assert.ok(fakeShader.uniforms.uCrowdArmWave);
    assert.ok(fakeShader.uniforms.uCrowdLightColor0);

    const vs = fakeShader.vertexShader;
    const armNormalIdx = vs.indexOf('cnY1 = objectNormal.y');
    const leanNormalIdx = vs.indexOf('objectNormal.y -= leanSlope');
    const armPosIdx = vs.indexOf('vec3 cRel = transformed - crowdArmPart.yzw');
    const dancePosIdx = vs.indexOf('transformed.xz += dance.xy * leanHeight');
    const crowdHeightIdx = vs.indexOf('vCrowdHeight =');
    const projectIdx = vs.indexOf('#include <project_vertex>');

    assert.ok(armNormalIdx > 0 && armNormalIdx < leanNormalIdx, 'arm normal rotation must occur BEFORE dance lean shear');
    assert.ok(armPosIdx > vs.indexOf('#include <morphtarget_vertex>'), 'arm position deformation must run AFTER morphtarget_vertex');
    assert.ok(armPosIdx < dancePosIdx, 'arm position deformation must run BEFORE dance lean/hop');
    assert.ok(dancePosIdx < crowdHeightIdx, 'vCrowdHeight must be evaluated AFTER arm deformation and dance hop');
    assert.ok(crowdHeightIdx < projectIdx, 'vCrowdHeight must be evaluated BEFORE standard #include <project_vertex> mvPosition');

    const fs = fakeShader.fragmentShader;
    assert.ok(fs.includes('totalEmissiveRadiance +=') && fs.includes('uCrowdPhoneGlow'));
    assert.ok(fs.includes('outgoingLight += crowdAdded;'));

    lightingCtrl.dispose();
    mesh.geometry.dispose();
    conMat.dispose();
    libMat.dispose();
  });
});

describe('B3 Commit 4: Exclusive phone ownership across concert, library, and mixed hybrid crowds', () => {
  it('disables legacy BalladPhoneSystem on pure concert crowd (0 accessory draw), filters mixed hybrids, and zeroes both owners on blackout', async () => {
    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(0x000000, 0.01);
    const makeMat = () => new THREE.MeshStandardMaterial();
    const mats = {
      stageDeck: makeMat(), darkSteel: makeMat(), aluminumTruss: makeMat(),
      fixtureBody: makeMat(), hardwareBody: makeMat(), speakerCabinet: makeMat(),
      speakerGrille: makeMat(), chrome: makeMat(),
    };

    let currentTransforms = [
      { x: -2, y: 0, z: 10 },
      { x: 0, y: 0, z: 10 },
      { x: 2, y: 0, z: 10 },
      { x: 4, y: 0, z: 10 },
      { x: -4, y: 0, z: 10 },
    ];
    const host = {
      scene,
      renderer: { xr: { isPresenting: false }, getContext: () => ({}) },
      fog,
      renderTier: 'high',
      mats,
      isDisposed: () => false,
      getCurrentRig: () => undefined,
      getRoofY: () => 12,
      getCrowdBaseTransforms: () => currentTransforms,
      isMainAppWebXrActive: () => false,
      hasWebXrLease: () => false,
      getMovingFixtures: () => [],
      rebuildRigBatcher: () => {},
      rebuildBeamPools: () => {},
      getReflectionCaptureBaseExclusions: () => [],
    };
    const director = new directorMod.ConcertOpticsDirector(host);

    // 1. Pure library crowd -> legacy BalladPhoneSystem owns screens; embedded uniform = 0.
    await director.setBalladPhonesEnabled(true);
    director.updateEnvironmentAndEmitters({ dt: 0.016, timeSec: 1.0, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [] });
    assert.equal(director.getDiagnostics().balladPhones.owner, 'legacy');
    assert.equal(director.getConcertPhoneGlowUniform().value, 0);
    assert.ok(director.getDiagnostics().balladPhones.activeCount > 0);

    currentTransforms = currentTransforms.map(person => ({
      ...person, concertTemplate: true, legacyPhoneEligible: true,
    }));
    await director.reconcileBalladPhoneOwnership();
    director.updateEnvironmentAndEmitters({ dt: 0.016, timeSec: 1.05, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [] });
    assert.equal(director.getDiagnostics().balladPhones.owner, 'legacy');
    assert.ok(director.getDiagnostics().balladPhones.activeCount > 0);
    assert.equal(director.getConcertPhoneGlowUniform().value, 0);

    // 2. Switch to pure concert template crowd -> disables legacy BalladPhoneSystem FIRST (0 accessory draw), enables embedded screens!
    currentTransforms = [
      { x: -2, y: 0, z: 10, concertTemplate: true, embeddedPhone: true },
      { x: 0, y: 0, z: 10, concertTemplate: true },
      { x: 2, y: 0, z: 10, concertTemplate: true, embeddedPhone: true },
    ];
    await director.reconcileBalladPhoneOwnership();
    director.updateEnvironmentAndEmitters({ dt: 0.016, timeSec: 1.1, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [] });
    assert.equal(director.getDiagnostics().balladPhones.owner, 'embedded');
    assert.equal(director.getDiagnostics().balladPhones.activeCount, 0, 'legacy BalladPhoneSystem must emit 0 instances (0 accessory draw) on pure concert crowd');
    assert.equal(director.getConcertPhoneGlowUniform().value, 0.48, 'embedded screen uses the softer concert gain');
    assert.equal(director.getDiagnostics().balladPhones.embeddedCount, 2);

    // 3. Mixed hybrid crowd -> legacy BalladPhoneSystem receives ONLY non-concert anchors!
    currentTransforms = [
      { x: -2, y: 0, z: 10, concertTemplate: true, embeddedPhone: true },
      { x: 0, y: 0, z: 10, concertTemplate: true, embeddedPhone: true },
      { x: 5, y: 0, z: 12 }, // non-concert fox / seated / Steamboat occupant
    ];
    await director.reconcileBalladPhoneOwnership();
    director.updateEnvironmentAndEmitters({ dt: 0.016, timeSec: 1.2, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [] });
    assert.equal(director.getDiagnostics().balladPhones.owner, 'hybrid');
    assert.ok(director.getDiagnostics().balladPhones.activeCount <= 1, 'legacy BalladPhoneSystem must filter out concert-template occupants so zero occupants receive two screens');
    assert.equal(director.getConcertPhoneGlowUniform().value, 0.48);

    // 4. Concurrent reconcile calls with changing rig anchors: stale async reconcile must NOT overwrite newer rig anchors!
    const staleTransforms = Array.from({ length: 20 }, (_, i) => ({ x: i - 10, y: 0, z: 10 }));
    const newerTransforms = [{ x: 1, y: 0, z: 10 }];
    currentTransforms = staleTransforms;
    const p1 = director.reconcileBalladPhoneOwnership();
    currentTransforms = newerTransforms;
    const p2 = director.reconcileBalladPhoneOwnership();
    await Promise.all([p1, p2]);
    director.updateEnvironmentAndEmitters({ dt: 0.016, timeSec: 1.25, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [] });
    assert.ok(director.getDiagnostics().balladPhones.activeCount <= 1, 'stale reconcile must not overwrite newer rig anchors');

    // 5. Blackout immediately zeroes BOTH embedded screen glow and legacy batch!
    director.updateEnvironmentAndEmitters({ dt: 0.016, timeSec: 1.3, effHaze: 0.4, previewMaster: 1.0, blackout: true, beams: [] });
    assert.equal(director.getConcertPhoneGlowUniform().value, 0);
    assert.equal(director.getDiagnostics().balladPhones.activeCount, 0);
    assert.equal(director.getDiagnostics().balladPhones.embeddedCount, 0);

    director.dispose();
    for (const m of Object.values(mats)) m.dispose();
  });
});

describe('B3 Commit 6: Opt-in Arena Touring Stagecraft rig template & canonical Arena isolation', () => {
  it('validates arena_touring_stagecraft via parseRigJson, showFile, and DMX patch with zero conflicts while leaving canonical arena_mainstage untouched', () => {
    const touring = touringRigsMod.TOURING_RIG_TEMPLATES.arena_touring_stagecraft;
    const canonical = presetsMod.RIG_TEMPLATES.arena_mainstage;
    assert.ok(touring, 'arena_touring_stagecraft template must exist in TOURING_RIG_TEMPLATES');
    assert.equal(presetsMod.RIG_TEMPLATES.arena_touring_stagecraft, undefined, 'kept separate from stock RIG_TEMPLATES');
    assert.equal(canonical.name, 'Arena World Tour Rig', 'canonical Arena template untouched');
    assert.equal(canonical.trussPods.length, 5, 'canonical Arena truss count untouched');

    // Verify rigImport parseRigJson + show file serialization/parse + DMX patch have zero collisions or errors.
    const parsedRig = rigImportMod.parseRigJson(JSON.stringify(touring));
    assert.equal(parsedRig.name, 'Arena Touring Stagecraft');
    const file = showFileMod.makeShowFile(structuredClone(touring), [], structuredClone(presetsMod.INITIAL_SHOW_STATE), null);
    const parsed = showFileMod.parseShowFile(JSON.stringify(file));
    assert.equal(parsed.rig.name, 'Arena Touring Stagecraft');
    const patch = dmxPatchMod.buildDmxPatch(parsed.rig);
    const badUnits = patch.units.filter((u) => u.conflict || u.overflow);
    assert.equal(badUnits.length, 0, `unexpected DMX conflicts/overflows: ${JSON.stringify(badUnits)}`);

    // Verify catalog touring pixel/multi-cell fixtures are present (X4 Bar 20, PXL Bar 16, Aura XIP, Spiider, JDC1, Sharpy, MegaPointe).
    const catalogIds = new Set([
      ...touring.trussPods.flatMap((p) => p.fixtures.map((f) => f.catalogId).filter(Boolean)),
      ...touring.floorFx.map((f) => f.catalogId).filter(Boolean),
    ]);
    for (const id of [
      'claypaky-sharpy',
      'robe-megapointe',
      'glp-impression-x4-bar-20',
      'chauvet-colorado-pxl-bar-16',
      'martin-mac-aura-xip',
      'robe-spiider',
      'glp-jdc1',
    ]) {
      assert.ok(catalogIds.has(id), `Expected touring catalog fixture ${id}`);
    }
  });
});
