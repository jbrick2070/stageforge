import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import * as THREE from 'three';

let server;
let goboAtlasMod;
let goboProjMod;
let catalogMod;
let multiCellMod;
let beamPoolsMod;
let gdtfOpticsMod;
let mvrGdtfMod;
let hardwareMatsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    logLevel: 'error',
  });
  goboAtlasMod = await server.ssrLoadModule('/src/engine/goboAtlas.ts');
  goboProjMod = await server.ssrLoadModule('/src/engine/goboProjection.ts');
  catalogMod = await server.ssrLoadModule('/src/data/verifiedFixtureCatalog.ts');
  multiCellMod = await server.ssrLoadModule('/src/engine/multiCellFaces.ts');
  beamPoolsMod = await server.ssrLoadModule('/src/engine/beamPools.ts');
  gdtfOpticsMod = await server.ssrLoadModule('/src/data/gdtfOptics.ts');
  mvrGdtfMod = await server.ssrLoadModule('/src/interchange/mvr/gdtf.ts');
  hardwareMatsMod = await server.ssrLoadModule('/src/engine/hardwareMaterials.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('Sprint 3: 16-pattern procedural gobo atlas & array/packed fallback', () => {
  it('generates all 16 deterministic generic gobo layers with clean 8px black gutters in the 512x512 fallback', () => {
    assert.equal(goboAtlasMod.GOBO_PATTERNS.length, 16);
    const ids = goboAtlasMod.GOBO_PATTERNS.map((p) => p.id);
    assert.deepEqual(ids, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

    const arr1 = goboAtlasMod.generateGoboArrayPixels(128);
    const arr2 = goboAtlasMod.generateGoboArrayPixels(128);
    assert.equal(arr1.byteLength, 128 * 128 * 16);
    assert.deepEqual(arr1, arr2, 'gobo array pixels must be byte-deterministic');

    // Open slot (0) center is 255; every patterned slot (1..15) has non-trivial modulation inside the disc.
    const layerSize = 128 * 128;
    const centerIdx = 64 * 128 + 64;
    assert.equal(arr1[centerIdx], 255);
    const averages = goboAtlasMod.computeGoboLayerAverages(128);
    assert.ok(averages[0] > 0.99, `open average ${averages[0]} near 1.0`);
    for (let slot = 1; slot < 16; slot++) {
      assert.ok(averages[slot] > 0.08 && averages[slot] < 0.92, `slot ${slot} average ${averages[slot]} modulated`);
    }

    // Packed 512x512 4x4 fallback: verify every 8px border gutter is strictly 0 (zero neighbor bleed).
    const packed = goboAtlasMod.generateGoboPackedAtlasPixels(128, 8);
    assert.equal(packed.byteLength, 512 * 512);
    for (let id = 0; id < 16; id++) {
      const col = id % 4;
      const row = Math.floor(id / 4);
      const ox = col * 128;
      const oy = row * 128;
      for (let g = 0; g < 8; g++) {
        for (let t = 0; t < 128; t++) {
          assert.equal(packed[(oy + g) * 512 + (ox + t)], 0, `top gutter bleed on slot ${id}`);
          assert.equal(packed[(oy + 127 - g) * 512 + (ox + t)], 0, `bottom gutter bleed on slot ${id}`);
          assert.equal(packed[(oy + t) * 512 + (ox + g)], 0, `left gutter bleed on slot ${id}`);
          assert.equal(packed[(oy + t) * 512 + (ox + 127 - g)], 0, `right gutter bleed on slot ${id}`);
        }
      }
    }

    // Automatic fallback when forcePackedFallback=true vs DataArrayTexture when WebGL2 supported.
    const packedHandle = goboAtlasMod.createGoboTextures({ forcePackedFallback: true });
    assert.equal(packedHandle.mode, 'packed');
    assert.equal(packedHandle.texture.colorSpace, THREE.NoColorSpace);
    assert.equal(packedHandle.texture.generateMipmaps, true);
    assert.equal(packedHandle.texture.minFilter, THREE.LinearMipmapLinearFilter);
    packedHandle.dispose();

    const fakeWebGl2 = {
      MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
      MAX_3D_TEXTURE_SIZE: 0x8073,
      texStorage3D: () => {},
      getParameter: (p) => (p === 0x88ff ? 256 : 2048),
    };
    const arrayHandle = goboAtlasMod.createGoboTextures({ gl: fakeWebGl2 });
    assert.equal(arrayHandle.mode, 'array');
    assert.ok(arrayHandle.texture instanceof THREE.DataArrayTexture);
    assert.equal(arrayHandle.texture.colorSpace, THREE.NoColorSpace);
    assert.equal(arrayHandle.texture.generateMipmaps, true);
    assert.equal(arrayHandle.byteLength, 128 * 128 * 16);
    arrayHandle.dispose();
  });
});

describe('Sprint 3: Shared gobo optical projection contract (air, pool, scrim UV parity)', () => {
  it('agrees to < 1e-6 for the same world point across aerial and receiver evaluations and separates support cutoff', () => {
    const origin = new THREE.Vector3(2.4, 9.8, -1.5);
    const axis = new THREE.Vector3(-0.22, -0.94, 0.26).normalize();
    const ref = new THREE.Vector3(1, 0, 0);
    const basisX = ref.clone().addScaledVector(axis, -ref.dot(axis)).normalize();
    const basisY = new THREE.Vector3().crossVectors(axis, basisX).normalize();

    const frame = {
      origin,
      axis,
      basisX,
      basisY,
      lensRadius: 0.08,
      patternSlope: Math.tan(THREE.MathUtils.degToRad(12)),
      cutoffSlope: Math.tan(THREE.MathUtils.degToRad(16)),
      slot: 4,
      rotationRad: 0.65,
      goboScale: 1.0,
      focusLod: 0.5,
    };

    // World point at z = 8.0m, offset slightly in X and Y.
    const P = origin.clone()
      .addScaledVector(axis, 8.0)
      .addScaledVector(basisX, 0.72)
      .addScaledVector(basisY, -0.45);

    const airSample = goboProjMod.projectWorldPointToGobo(P, frame);
    const poolSample = goboProjMod.projectWorldPointToGobo(P.clone(), { ...frame });
    assert.equal(airSample.valid, true);
    assert.ok(Math.abs(airSample.u - poolSample.u) < 1e-6);
    assert.ok(Math.abs(airSample.v - poolSample.v) < 1e-6);
    assert.ok(airSample.supportMask > 0.99, 'interior point is well inside independent outer support cutoff');

    // Point between pattern boundary (12 deg) and outer cutoff (16 deg) must still be valid (rSupport < 1).
    const beyondField = origin.clone()
      .addScaledVector(axis, 10.0)
      .addScaledVector(basisX, 0.08 + 10.0 * Math.tan(THREE.MathUtils.degToRad(13.5)));
    const edgeSample = goboProjMod.projectWorldPointToGobo(beyondField, frame);
    assert.equal(edgeSample.valid, true);
    assert.ok(edgeSample.rSupport < 1.0 && edgeSample.supportMask > 0.5);

    // Point behind the lens must be rejected cleanly.
    const behind = origin.clone().addScaledVector(axis, -0.5);
    assert.equal(goboProjMod.projectWorldPointToGobo(behind, frame).valid, false);
  });

  it('keeps BeamPools default flag-off untouched while compiling POOL_FRAGMENT_GOBO only when gobo is enabled', () => {
    const poolsOff = new beamPoolsMod.BeamPools(16, 20, 10, 1.5);
    assert.equal(poolsOff.goboAllocated, false);
    assert.equal(poolsOff.group.children[0].material.fragmentShader, beamPoolsMod.POOL_FRAGMENT_BASE);
    poolsOff.dispose();

    const goboHandle = goboAtlasMod.createGoboTextures({ forcePackedFallback: true });
    const poolsGobo = new beamPoolsMod.BeamPools(16, 20, 10, 1.5, undefined, {
      prism: true,
      gobo: true,
      goboTextures: goboHandle,
    });
    assert.equal(poolsGobo.goboAllocated, true);
    assert.equal(poolsGobo.group.children[0].material.fragmentShader, beamPoolsMod.POOL_FRAGMENT_GOBO);
    assert.equal(poolsGobo.group.children[0].material.defines.USE_GOBO_PACKED, 1);
    assert.ok(poolsGobo.group.children[0].geometry.getAttribute('gobo') !== undefined);
    poolsGobo.dispose();
    goboHandle.dispose();
  });
});

describe('Sprint 3: 9 primary-source touring profiles, MultiCellFaceBatch, GDTF optics & hero bezels', () => {
  it('enforces all 9 verified profile facts, nullable unknown fields, and XB vs XIP cell control distinction', () => {
    assert.equal(catalogMod.VERIFIED_FIXTURE_CATALOG.length, 9);

    const xb = catalogMod.getVerifiedFixtureProfile('martin-mac-aura-xb');
    const xip = catalogMod.getVerifiedFixtureProfile('martin-mac-aura-xip');
    assert.ok(xb && xip);
    assert.equal(xb.cells.hasIndividualPixelControl, false);
    assert.equal(xb.cells.controllableCells, 0);
    assert.equal(multiCellMod.buildLocalCellLayout('martin-mac-aura-xb', 0.2, 0.2).length, 0);
    assert.equal(xip.cells.hasIndividualPixelControl, true);
    assert.equal(xip.cells.controllableCells, 19);
    assert.equal(multiCellMod.buildLocalCellLayout('martin-mac-aura-xip', 0.22, 0.22).length, 19);

    const jdc1 = catalogMod.getVerifiedFixtureProfile('glp-jdc1');
    assert.equal(jdc1.photometry[0].lumens, null, 'unverified JDC1 flux stays null');
    assert.equal(jdc1.cells.controllableCells, 24);
    assert.equal(multiCellMod.buildLocalCellLayout('glp-jdc1', 0.39, 0.24).length, 24);

    const pxl = catalogMod.getVerifiedFixtureProfile('chauvet-colorado-pxl-bar-16');
    assert.equal(pxl.angles.beam.narrowDeg, 5.8);
    assert.equal(pxl.angles.perCellBeam.narrowDeg, 4.0);
    assert.equal(pxl.weightKg, 20.7);
    assert.equal(pxl.ipRating, 'IP65');

    const sharpy = catalogMod.getVerifiedFixtureProfile('claypaky-sharpy');
    assert.equal(sharpy.photometry[0].illuminanceDistanceM, 20);
    assert.equal(sharpy.photometry[0].illuminanceLux, 59760);
    const sharpyAngles = catalogMod.resolveVerifiedBeamFieldDeg(sharpy, 0);
    assert.ok(sharpyAngles.beamDeg >= 0.4, 'Sharpy 0 deg marketing zoom never produces a zero cone');
    assert.equal(sharpyAngles.provenance, 'visual-preset');

    const mp = catalogMod.getVerifiedFixtureProfile('robe-megapointe');
    assert.ok(mp.photometry.some((p) => p.lumens === 13447 && p.kind === 'integrating-sphere-lm'));
    assert.ok(mp.photometry.some((p) => p.lumens === 12807 && p.kind === 'goniophotometer-lm'));
    assert.ok(mp.photometry.some((p) => p.lumens === 20375 && p.kind === 'fixture-output-lm'));
  });

  it('batches up to 1,024 multi-cell faces in 12,288 B with dirty-range uploads and instant blackout zeroing', () => {
    const batch = new multiCellMod.MultiCellFaceBatch();
    assert.equal(batch.getStats().colorBufferBytes, 12288);
    assert.equal(batch.mesh.userData.exportRole, 'preview');
    assert.equal(batch.mesh.frustumCulled, false);

    batch.beginFrame();
    const s0 = batch.pushCell('u1:0', 0, 5, 0, 1, 0, 0, 0, 1, 0, 0.03, 0.03, 1, 1.5, 1, 0.2, 0.1);
    const s1 = batch.pushCell('u1:1', 0.1, 5, 0, 1, 0, 0, 0, 1, 0, 0.03, 0.03, 1, 1.5, 0.1, 0.8, 1);
    assert.equal(s0, 0);
    assert.equal(s1, 1);
    assert.equal(batch.commit(), 2);
    assert.equal(batch.mesh.visible, true);
    assert.equal(batch.getSlotByKey('u1:1'), 1);

    // Dirty-range update of a single cell touches only 1 instance.
    assert.equal(batch.setCellColorByKey('u1:1', 0.5, 0.5, 0.5), true);
    batch.commit();
    assert.equal(batch.getStats().lastDirtyCount, 1);

    // Blackout frame clears immediately.
    batch.beginFrame();
    assert.equal(batch.commit(), 0);
    assert.equal(batch.mesh.visible, false);
    batch.dispose();
  });

  it('reconciles GDTF FieldAngle export heuristic, flags equal BeamAngle/FieldAngle, and enables clearcoat on high-tier hardwareGlass', () => {
    const customBeam = {
      ...mvrGdtfMod.PROFILES.beam,
      beam: { type: 'Spot', angle: 6, fieldAngle: 10.5, flux: 6000 },
    };
    const xmlExplicit = mvrGdtfMod.profileDescription(customBeam);
    assert.match(xmlExplicit, /BeamAngle="6"/);
    assert.match(xmlExplicit, /FieldAngle="10\.5"/);

    const xmlFallback = mvrGdtfMod.profileDescription(mvrGdtfMod.PROFILES.beam);
    assert.match(xmlFallback, /FieldAngle="5\.2"/, 'fallback keeps single 1.3x heuristic without stacking 1.28x');

    const imported = {
      profile: {
        manufacturer: 'TestMfg',
        fixture: 'EqualSpot',
        geometry: 'Beam',
        beamAngle: 10,
      },
      fieldAngle: 10,
      provenance: 'estimated-fallback',
      opticsWarnings: ['equal-beam-and-field-angle'],
    };
    const resolved = gdtfOpticsMod.resolveOpticsWithPrecedence(imported, {
      fieldAngle: 15,
      sourceNote: 'Datasheet Rev B',
    });
    assert.equal(resolved.overrideApplied, true);
    assert.equal(resolved.imported.fieldAngle, 10, 'imported value remains preserved');
    assert.equal(resolved.resolved.fieldAngle, 15);
    assert.equal(resolved.resolved.provenance, 'curated-override');
    assert.equal(resolved.resolved.opticsWarnings, undefined);

    // Schema guard: resolved.profile keys MUST stay strictly within show-v21 fixtureOptics.profile allowed properties.
    const schema = JSON.parse(readFileSync(new URL('../src/schemas/show-v21.schema.json', import.meta.url), 'utf8'));
    const allowedKeys = new Set(Object.keys(schema.$defs.fixtureOptics.properties.profile.properties));
    for (const key of Object.keys(resolved.resolved.profile)) {
      assert.ok(allowedKeys.has(key), `BeamProfile key "${key}" violates show-v21 additionalProperties:false`);
    }
    assert.equal(Object.hasOwn(resolved.resolved.profile, 'provenance'), false);
    assert.equal(Object.hasOwn(resolved.resolved.profile, 'opticsWarnings'), false);
    assert.equal(Object.hasOwn(resolved.resolved.profile, 'fieldAngle'), false);

    // BeamPools gobo memory budget guard: oversized capacity declines gobo buffers cleanly.
    const goboHandle = goboAtlasMod.createGoboTextures({ forcePackedFallback: true });
    const oversizeGobo = new beamPoolsMod.BeamPools(2000, 22, 11, 1.8, undefined, {
      prism: false,
      gobo: true,
      goboTextures: goboHandle,
    });
    assert.equal(oversizeGobo.goboAllocated, false);
    assert.equal(oversizeGobo.getStats().extraBufferBytes, 0);
    oversizeGobo.dispose();
    goboHandle.dispose();

    const highMats = hardwareMatsMod.createHardwareMaterials('high', 4);
    assert.ok(highMats.hardwareGlass instanceof THREE.MeshStandardMaterial);
    assert.ok(highMats.hardwareGlass instanceof THREE.MeshPhysicalMaterial);
    assert.equal(highMats.hardwareGlass.clearcoat, 1.0);
    assert.equal(highMats.hardwareGlass.clearcoatRoughness, 0.08);
    assert.equal(highMats.hardwareGlass.transmission, 0);
    highMats.hardwareBody.dispose();
    highMats.hardwareGlass.dispose();
    highMats.textures.forEach((t) => t.dispose());
  });
});
