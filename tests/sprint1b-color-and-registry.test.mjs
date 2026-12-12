import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

describe('Sprint 1b: ShaderHookRegistry, Three r187 output color tails, wetDeck XR guard & static Venue proxy merge', () => {
  let server;
  let registry;
  let wetDeck;
  let shaders;
  let beamPools;
  let litPuffs;
  let ilda;
  let beamProxy;
  let batcherMod;

  before(async () => {
    server = await createServer({
      configFile: false,
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'custom',
      logLevel: 'error',
    });
    registry = await server.ssrLoadModule('/src/engine/shaderHookRegistry.ts');
    wetDeck = await server.ssrLoadModule('/src/engine/wetDeck.ts');
    shaders = await server.ssrLoadModule('/src/engine/shaders.ts');
    beamPools = await server.ssrLoadModule('/src/engine/beamPools.ts');
    litPuffs = await server.ssrLoadModule('/src/engine/litPuffs.ts');
    ilda = await server.ssrLoadModule('/src/engine/ildaScanEnergy.ts');
    beamProxy = await server.ssrLoadModule('/src/engine/beamProxy.ts');
    batcherMod = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
  });

  after(async () => {
    await server?.close();
  });

  it('composes ordered hooks, memoizes onBeforeCompile identity, survives clone, and restores originals cleanly', () => {
    const matA = new THREE.MeshStandardMaterial({ roughness: 0.5 });
    const matB = new THREE.MeshStandardMaterial({ roughness: 0.5 });
    const baseHook = matA.onBeforeCompile;
    const baseKey = matA.customProgramCacheKey;

    const orderLog = [];
    const hookB = {
      id: 'b-second',
      cacheKey: '|hook-b',
      order: 20,
      patch(shader) {
        orderLog.push('b');
        const r = registry.replaceAnchorOnce(shader.fragmentShader, '#include <opaque_fragment>', '#include <opaque_fragment>\n// B', 'b-second', true);
        shader.fragmentShader = r.source;
      },
    };
    const hookA = {
      id: 'a-first',
      cacheKey: '|hook-a',
      order: 10,
      patch(shader) {
        orderLog.push('a');
        const r = registry.replaceAnchorOnce(shader.fragmentShader, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n// A', 'a-first', true);
        shader.fragmentShader = r.source;
      },
    };

    assert.equal(registry.registerShaderHook(matA, hookB), true);
    assert.equal(registry.registerShaderHook(matA, hookA), true);
    assert.equal(registry.registerShaderHook(matA, hookA), false, 're-registering identical hook is a no-op');
    assert.deepEqual(registry.listShaderHooks(matA), ['a-first', 'b-second']);
    assert.equal(registry.hasShaderHook(matA, 'a-first'), true);
    assert.deepEqual(matA.userData, {}, 'registry must never pollute material.userData');

    // Sibling material with same hook stack shares exact onBeforeCompile identity (required by RenderBatcher).
    registry.registerShaderHook(matB, hookA);
    registry.registerShaderHook(matB, hookB);
    assert.equal(matA.onBeforeCompile, matB.onBeforeCompile);
    assert.match(matA.customProgramCacheKey(), /\|hook-a\|hook-b$/);

    const fakeShader = { fragmentShader: '#include <roughnessmap_fragment>\n#include <opaque_fragment>', uniforms: {} };
    matA.onBeforeCompile(fakeShader, {});
    assert.deepEqual(orderLog, ['a', 'b']);
    assert.match(fakeShader.fragmentShader, /\/\/ A/);
    assert.match(fakeShader.fragmentShader, /\/\/ B/);

    // Material.clone() drops hooks; cloneMaterialWithHooks preserves them cleanly.
    const cloned = registry.cloneMaterialWithHooks(matA);
    assert.deepEqual(registry.listShaderHooks(cloned), ['a-first', 'b-second']);
    assert.equal(cloned.onBeforeCompile, matA.onBeforeCompile);

    // Removing all hooks restores exact original function references.
    assert.equal(registry.unregisterShaderHook(matA, 'a-first'), true);
    assert.equal(registry.unregisterShaderHook(matA, 'b-second'), true);
    assert.equal(registry.unregisterShaderHook(matA, 'missing'), false);
    assert.equal(matA.onBeforeCompile, baseHook);
    assert.equal(matA.customProgramCacheKey, baseKey);
    assert.deepEqual(matA.userData, {});

    matA.dispose();
    matB.dispose();
    cloned.dispose();
  });

  it('replaceAnchorOnce guards missing and duplicate shader anchors deterministically', () => {
    const miss = registry.replaceAnchorOnce('void main() {}', '#include <missing>', 'X', 'test');
    assert.equal(miss.applied, false);
    assert.equal(miss.count, 0);
    assert.throws(() => registry.replaceAnchorOnce('void main() {}', '#include <missing>', 'X', 'test', true));

    const dup = registry.replaceAnchorOnce('A\nA', 'A', 'B', 'test');
    assert.equal(dup.applied, false);
    assert.equal(dup.count, 2);
    assert.throws(() => registry.replaceAnchorOnce('A\nA', 'A', 'B', 'test', true));
  });

  it('wetDeck ShaderHookRegistry migration preserves cache key and adds direct-XR roughness guard', () => {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.55 });
    wetDeck.setWetDeckMaterial(mat, true);
    assert.match(mat.customProgramCacheKey(), /\|stageforge-wet-deck-v1$/);
    const shader = { fragmentShader: '#include <roughnessmap_fragment>', uniforms: {} };
    mat.onBeforeCompile(shader, {});
    assert.match(shader.fragmentShader, /0\.69 - sampledDiffuseColor\.g \* 3\.5/);
    assert.match(shader.fragmentShader, /#if defined\( TONE_MAPPING \)/);
    assert.match(shader.fragmentShader, /max\(0\.12, roughnessFactor\)/);
    wetDeck.setWetDeckMaterial(mat, false);
    mat.dispose();
  });

  it('all active custom shaders include Three r187 per-target tone-mapping/sRGB tails and keep beams instanced', () => {
    assert.match(shaders.DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL, /#if defined\( TONE_MAPPING \)/);
    assert.match(shaders.DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL, /gl_FragColor\.rgb \* gl_FragColor\.a/);
    assert.match(shaders.DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL, /#include <tonemapping_fragment>/);
    assert.match(shaders.DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL, /#include <colorspace_fragment>/);
    assert.match(shaders.DIRECT_OUTPUT_SURFACE_TAIL_GLSL, /#include <tonemapping_fragment>/);
    assert.match(shaders.DIRECT_OUTPUT_SURFACE_TAIL_GLSL, /#include <colorspace_fragment>/);

    for (const frag of [
      shaders.VOLUMETRIC_BEAM_FRAG,
      shaders.LASER_SHEET_FRAG,
      shaders.LASER_CONE_FRAG,
      beamPools.POOL_FRAGMENT_BASE,
      beamPools.POOL_FRAGMENT_PRISM,
      ilda.ILDA_SCAN_ENERGY_FRAG,
    ]) {
      assert.ok(frag.includes(shaders.DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL), 'additive custom shader must end with DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL');
    }
    for (const frag of [shaders.LED_WALL_FRAG, litPuffs.VAPOR_FRAG_BASE]) {
      assert.ok(frag.includes(shaders.DIRECT_OUTPUT_SURFACE_TAIL_GLSL), 'surface custom shader must end with DIRECT_OUTPUT_SURFACE_TAIL_GLSL');
    }

    // Confirm volumetricBeamProxy still matches AdditiveBlending moving-head beams (Fable Edit 7).
    const beamMat = new THREE.ShaderMaterial({
      vertexShader: shaders.VOLUMETRIC_BEAM_VERT,
      fragmentShader: shaders.VOLUMETRIC_BEAM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uLensOffset: { value: 0.2 },
        uEndRadiusDelta: { value: 0 },
        uColor: { value: new THREE.Color(1, 1, 1) },
        uIntensity: { value: 1 },
        uPrism: { value: 0 },
        uPrismTopology: { value: 0 },
        uSoftness: { value: 1 },
        uSeed: { value: 1 },
        uHaze: { value: 0.5 },
        uTime: { value: 0 },
      },
    });
    beamMat.userData.instancedVariant = beamProxy.VOLUMETRIC_BEAM_VARIANT;
    const sampleMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 1, 5, 8, 1, true), beamMat);
    assert.equal(beamProxy.volumetricBeamProxy.match(beamMat, sampleMesh), true);
    beamMat.dispose();
    sampleMesh.geometry.dispose();
  });

  it('RenderBatcher merges distinct-size static Venue meshes as render-only proxies and restores cleanly', () => {
    const scene = new THREE.Scene();
    const rig = new THREE.Group();
    const venue = new THREE.Group();
    venue.name = 'Venue';
    rig.add(venue);
    scene.add(rig);

    const wallMat = new THREE.MeshStandardMaterial({ name: 'VenueWall', color: 0x222222 });
    const meshes = [
      new THREE.Mesh(new THREE.BoxGeometry(10, 4, 0.5), wallMat),
      new THREE.Mesh(new THREE.BoxGeometry(12, 5, 0.5), wallMat),
      new THREE.Mesh(new THREE.BoxGeometry(8, 3, 0.4), wallMat),
      new THREE.Mesh(new THREE.BoxGeometry(14, 6, 0.6), wallMat),
    ];
    meshes.forEach((m, i) => {
      m.position.set(i * 2, 0, -5);
      venue.add(m);
    });

    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(rig);
    const mergeStats = batcher.venueMergeStats();
    assert.equal(mergeStats.batches, 1);
    assert.equal(mergeStats.sources, 4);
    assert.equal(mergeStats.drawsSaved, 3);
    for (const m of meshes) {
      assert.equal(m.layers.isEnabled(batcherMod.BATCH_HIDDEN_LAYER), true, 'merged venue original must move to hidden layer');
    }

    // Hiding the Venue group (as ortho view does) hides the merged proxy immediately.
    venue.visible = false;
    batcher.sync();
    assert.equal(batcher.group.children.length, 1);
    assert.equal(batcher.group.children[0].visible, false);
    venue.visible = true;
    batcher.sync();
    assert.equal(batcher.group.children[0].visible, true);

    // Turning batching off restores all originals to layer 0 and disposes merged proxy.
    batcher.setEnabled(false);
    assert.equal(batcher.group.children.length, 0);
    for (const m of meshes) {
      assert.equal(m.layers.isEnabled(0), true);
      assert.equal(m.layers.isEnabled(batcherMod.BATCH_HIDDEN_LAYER), false);
    }

    batcher.dispose();
    meshes.forEach((m) => m.geometry.dispose());
    wallMat.dispose();
  });
});
