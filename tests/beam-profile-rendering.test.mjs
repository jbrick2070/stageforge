import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import * as THREE from 'three';

let server;
let catalogMod;
let opticsModelMod;
let resolverMod;
let beamProxyMod;
let shadersMod;
let batcherMod;
let registryMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  catalogMod = await server.ssrLoadModule('/src/data/verifiedFixtureCatalog.ts');
  opticsModelMod = await server.ssrLoadModule('/src/engine/fixtureOpticsModel.ts');
  resolverMod = await server.ssrLoadModule('/src/engine/beamProfileResolver.ts');
  beamProxyMod = await server.ssrLoadModule('/src/engine/beamProxy.ts');
  shadersMod = await server.ssrLoadModule('/src/engine/shaders.ts');
  batcherMod = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
  registryMod = await server.ssrLoadModule('/src/engine/shaderHookRegistry.ts');
});

after(async () => {
  if (server) await server.close();
});

function makeBeamMat(withProfileHook = true, extraDefines = {}) {
  const mat = new THREE.ShaderMaterial({
    clipping: true,
    vertexShader: shadersMod.VOLUMETRIC_BEAM_VERT,
    fragmentShader: shadersMod.VOLUMETRIC_BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    defines: { ...extraDefines },
    uniforms: {
      uLensOffset: { value: 0.25 },
      uEndRadiusDelta: { value: 0 },
      uColor: { value: new THREE.Color(0x00f0ff) },
      uIntensity: { value: 0.8 },
      uHaze: { value: 0.78 },
      uTime: { value: 1.0 },
      uPrism: { value: 0 },
      uPrismTopology: { value: 0 },
      uSoftness: { value: 1.55 },
      uSeed: { value: 0.5 },
      uFloorY: { value: 0 },
      uDeckRects: { value: [new THREE.Vector4(-11, -5.5, 11, 5.5)] },
      uDeckHeights: { value: new Float32Array([1.8]) },
      uDeckTop: { value: 1.8 },
      uBackWallPlane: { value: new THREE.Vector4(0, 0, 1, 200) },
      uScrimCenter: { value: new THREE.Vector3() },
      uScrimNormalT: { value: new THREE.Vector4(0, 0, 1, 0) },
      uScrimRightHW: { value: new THREE.Vector4(1, 0, 0, 0) },
      uScrimUpHH: { value: new THREE.Vector4(0, 1, 0, 0) },
      uGobo: { value: new THREE.Vector4(0, 0, 0, 0) },
      uOptic: { value: new THREE.Vector4(0.62, 0.85, 3.2, 1.0) },
    },
  });
  mat.userData.instancedVariant = beamProxyMod.VOLUMETRIC_BEAM_VARIANT;
  if (withProfileHook) {
    beamProxyMod.attachBeamFieldProfileHook(mat);
  }
  return mat;
}

describe('B1 Touring Beam Profile Resolver & Proxy Hook Propagation', () => {
  it('resolves all 9 verified touring profiles with exact I(beam)=0.5 / I(field)=0.1 model math, incomplete-angle provenance, authored precedence, and legacy fallback', () => {
    assert.equal(catalogMod.VERIFIED_FIXTURE_CATALOG.length, 9);
    for (const profile of catalogMod.VERIFIED_FIXTURE_CATALOG) {
      for (const zoom01 of [0, 0.5, 1]) {
        const res = resolverMod.resolveTouringBeamProfile({
          catalogId: profile.id,
          fixtureType: 'beam',
          zoom01,
        });
        assert.ok(res.beamRatio > 0 && res.beamRatio < res.fieldRatio && res.fieldRatio < 1);
        assert.ok(res.exponent >= 0.5 && res.exponent <= 24);
        assert.ok(res.cutoffSlope > 0);
        // Verify pure photometric model guarantees I(beam)=0.5 and I(field)=0.1.
        const iBeam = opticsModelMod.evaluateBeamFieldProfile((res.beamDeg * 0.5 * Math.PI) / 180, res.profileParams);
        const iField = opticsModelMod.evaluateBeamFieldProfile((res.fieldDeg * 0.5 * Math.PI) / 180, res.profileParams);
        assert.ok(Math.abs(iBeam - 0.5) < 1e-4, `${profile.id}@z=${zoom01}: expected I(beam)=0.5, got ${iBeam}`);
        assert.ok(Math.abs(iField - 0.1) < 1e-3, `${profile.id}@z=${zoom01}: expected I(field)=0.1, got ${iField}`);
      }
    }

    // Sharpy needle is materially narrower than Rogue R1 BeamWash wide zoom.
    const sharpy = resolverMod.resolveTouringBeamProfile({ catalogId: 'claypaky-sharpy', fixtureType: 'beam', zoom01: 0 });
    const rogue = resolverMod.resolveTouringBeamProfile({ catalogId: 'chauvet-rogue-r1-beamwash', fixtureType: 'wash', zoom01: 1 });
    assert.ok(sharpy.beamDeg < 4 && rogue.beamDeg > 30);
    assert.equal(sharpy.provenance, 'visual-preset');
    assert.equal(rogue.provenance, 'datasheet');

    // Incomplete-angle catalog records (e.g. JDC1 strobe) stay explicitly marked 'visual-preset'.
    const jdc = resolverMod.resolveTouringBeamProfile({ catalogId: 'glp-jdc1', fixtureType: 'wash', zoom01: 0.5 });
    assert.equal(jdc.provenance, 'visual-preset');

    // Authored optics override strictly takes precedence over catalog defaults.
    const authored = resolverMod.resolveTouringBeamProfile({
      catalogId: 'claypaky-sharpy',
      fixtureType: 'beam',
      zoom01: 0,
      authoredBeamDeg: 19,
      authoredFieldDeg: 29,
    });
    assert.equal(authored.provenance, 'authored-override');
    assert.equal(authored.beamDeg, 19);
    assert.equal(authored.fieldDeg, 29);

    // Legacy Arena fixtures without catalogId use explicit 'estimated-legacy' fallback.
    const legacyBeam = resolverMod.resolveTouringBeamProfile({ fixtureType: 'beam', zoom01: 0.25, legacyBeamDeg: 6 });
    const legacyWash = resolverMod.resolveTouringBeamProfile({ fixtureType: 'wash', zoom01: 0.5, legacyBeamDeg: 26 });
    assert.equal(legacyBeam.provenance, 'estimated-legacy');
    assert.equal(legacyWash.provenance, 'estimated-legacy');
    assert.ok(legacyWash.fieldDeg / legacyWash.beamDeg > legacyBeam.fieldDeg / legacyBeam.beamDeg);

    // Zero-allocation hot-loop writer matches full resolver identically across all 9 catalog profiles, authored overrides, and legacy fallbacks.
    const out = { beamRatio: 0, fieldRatio: 0, exponent: 0, cutoffSlope: 0 };
    for (const profile of catalogMod.VERIFIED_FIXTURE_CATALOG) {
      for (const zoom01 of [0, 0.5, 1]) {
        const expected = resolverMod.resolveTouringBeamProfile({ catalogId: profile.id, fixtureType: 'beam', zoom01 });
        resolverMod.resolveTouringBeamProfileInto(profile.id, 'beam', zoom01, undefined, undefined, out);
        assert.ok(Math.abs(out.beamRatio - expected.beamRatio) < 1e-12, `${profile.id} beamRatio parity`);
        assert.ok(Math.abs(out.fieldRatio - expected.fieldRatio) < 1e-12, `${profile.id} fieldRatio parity`);
        assert.ok(Math.abs(out.exponent - expected.exponent) < 1e-12, `${profile.id} exponent parity`);
        assert.ok(Math.abs(out.cutoffSlope - expected.cutoffSlope) < 1e-12, `${profile.id} cutoffSlope parity`);
      }
    }
    const authoredExpected = resolverMod.resolveTouringBeamProfile({
      catalogId: 'claypaky-sharpy',
      fixtureType: 'wash',
      zoom01: 0.3,
      authoredBeamDeg: 24,
    });
    resolverMod.resolveTouringBeamProfileInto('claypaky-sharpy', 'wash', 0.3, 24, undefined, out);
    assert.ok(Math.abs(out.beamRatio - authoredExpected.beamRatio) < 1e-12);
    assert.ok(Math.abs(out.fieldRatio - authoredExpected.fieldRatio) < 1e-12);
    assert.ok(Math.abs(out.exponent - authoredExpected.exponent) < 1e-12);
    assert.ok(Math.abs(out.cutoffSlope - authoredExpected.cutoffSlope) < 1e-12);
    resolverMod.resolveTouringBeamProfileInto(undefined, 'wash', 0.5, undefined, 26, out);
    assert.ok(Math.abs(out.beamRatio - legacyWash.beamRatio) < 1e-12);
    assert.ok(Math.abs(out.cutoffSlope - legacyWash.cutoffSlope) < 1e-12);
  });

  it('propagates beam-field-profile-v1 through volumetricBeamProxy with 12 vertex attribute locations, hook-signature batch separation, and instanced/unbatched shader parity', () => {
    const geo = new THREE.CylinderGeometry(0.1, 1.5, 20, 20, 1, true);
    const hookedA = new THREE.Mesh(geo, makeBeamMat(true));
    const hookedB = new THREE.Mesh(geo, makeBeamMat(true));
    const unhookedA = new THREE.Mesh(geo, makeBeamMat(false));
    const unhookedB = new THREE.Mesh(geo, makeBeamMat(false));
    const scene = new THREE.Scene();
    const rig = new THREE.Group();
    rig.add(hookedA, hookedB, unhookedA, unhookedB);
    scene.add(rig);

    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.registerShaderProxy(beamProxyMod.volumetricBeamProxy);
    batcher.rebuild(rig);
    const stats = batcher.stats();
    assert.equal(stats.batches, 2, 'Hooked and unhooked beams must form distinct proxy batches via hook signature');
    assert.equal(stats.proxied, 4);

    // Find hooked proxy InstancedMesh and verify attributes + hook propagation
    const hookedBatchMesh = batcher.group.children.find((m) => registryMod.hasShaderHook(m.material, 'beam-field-profile-v1'));
    const unhookedBatchMesh = batcher.group.children.find((m) => !registryMod.hasShaderHook(m.material, 'beam-field-profile-v1'));
    assert.ok(hookedBatchMesh, 'Proxy material must receive copied beam-field-profile-v1 hook');
    assert.ok(unhookedBatchMesh, 'Unhooked proxy batch must remain unhooked');

    // Verify exact 15/16 WebGL2 vertex attribute locations:
    // pos(1)+norm(1)+uv(1)+instanceMatrix(4)+instEndRadiusDelta(1)+instColor(1)+instParams(1)+instGobo(1)+instOptic(1)+instZones(1)+instCells0(1)+instCells1(1) = 15
    const attrNames = Object.keys(hookedBatchMesh.geometry.attributes);
    assert.ok(attrNames.includes('instOptic'));
    assert.ok(attrNames.includes('instZones'));
    assert.ok(attrNames.includes('instCells0'));
    assert.ok(attrNames.includes('instCells1'));
    const locations = 3 + 4 + beamProxyMod.volumetricBeamProxy.attributes.length;
    assert.equal(locations, 15, 'B2 beam proxy must use exact conservative maximum 15/16 WebGL2 vertex attribute locations');

    // Verify instanced & unbatched shader compilation hooks patch cleanly while preserving clipping/gobo/near-eye fade
    for (const [label, mat, isInstanced] of [
      ['instanced', hookedBatchMesh.material, true],
      ['unbatched', hookedA.material, false],
    ]) {
      const shader = {
        uniforms: { ...mat.uniforms },
        vertexShader: mat.vertexShader,
        fragmentShader: mat.fragmentShader,
      };
      mat.onBeforeCompile(shader, null);
      assert.match(shader.vertexShader, /attribute vec4 instOptic;/, `${label}: vertex instOptic declaration`);
      assert.match(shader.vertexShader, /vInstOptic = instOptic;/, `${label}: vertex instOptic forwarding`);
      assert.match(shader.vertexShader, /vec4 mvPosition = viewMatrix \* world;/, `${label}: clipping_planes_vertex mvPosition invariant`);
      assert.match(shader.fragmentShader, /uniform vec4 uOptic;/, `${label}: unbatched uOptic declaration`);
      assert.match(shader.fragmentShader, /if \(uOptic\.w > 0\.5\)/, `${label}: projected profile guard`);
      assert.match(shader.fragmentShader, /beamHazeScatter/, `${label}: HG haze scatter preserved`);
      if (isInstanced) {
        assert.equal(mat.defines.INSTANCED_BEAM, '');
      }
    }

    // Verify gobo variant + hook compose cleanly
    const goboMat = makeBeamMat(true, { USE_GOBO_ARRAY: 1 });
    const goboProxy = beamProxyMod.volumetricBeamProxy.createMaterial(goboMat);
    assert.ok(registryMod.hasShaderHook(goboProxy, 'beam-field-profile-v1'));
    assert.equal(goboProxy.defines.USE_GOBO_ARRAY, 1);
    assert.equal(goboProxy.defines.INSTANCED_BEAM, '');
    goboProxy.dispose();
    goboMat.dispose();

    batcher.dispose();
    geo.dispose();
    hookedA.material.dispose();
    hookedB.material.dispose();
    unhookedA.material.dispose();
    unhookedB.material.dispose();
  });
});
