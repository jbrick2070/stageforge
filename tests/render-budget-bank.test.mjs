import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import * as THREE from 'three';

let server;
let batcherMod;
let fixtureModelsMod;
let geoBuildersMod;
let registryMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    logLevel: 'error',
  });
  batcherMod = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
  fixtureModelsMod = await server.ssrLoadModule('/src/engine/fixtureModels.ts');
  geoBuildersMod = await server.ssrLoadModule('/src/engine/geometryBuilders.ts');
  registryMod = await server.ssrLoadModule('/src/engine/shaderHookRegistry.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('B1 Verified 6-Draw/Eye Draw-Call Bank', () => {
  it('combines fixed base + mount assemblies (5 -> 3 batches on Arena topology) with 0 triangle delta and clean release/fallback', () => {
    const cache = new fixtureModelsMod.FixtureModelCache('high');
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const scene = new THREE.Scene();
    const rig = new THREE.Group();
    scene.add(rig);

    const addFixtures = (type, isFloor, count, offsetX) => {
      const parts = cache.getMoving(type, undefined, isFloor);
      assert.equal(
        fixtureModelsMod.countTriangles(parts.baseMountGeo),
        fixtureModelsMod.countTriangles(parts.baseGeo) + fixtureModelsMod.countTriangles(parts.mountGeo),
        'baseMountGeo must preserve exact triangle count',
      );
      const list = [];
      for (let i = 0; i < count; i++) {
        const root = new THREE.Group();
        root.position.set(offsetX + i * 0.5, isFloor ? 1.5 : 10, 0);
        const base = new THREE.Mesh(parts.baseGeo, bodyMat);
        base.name = 'Base housing';
        const mount = new THREE.Mesh(parts.mountGeo, bodyMat);
        mount.name = isFloor ? 'Rubber feet' : 'Truss clamp';
        base.userData.compoundBatch = { peer: mount, geometry: parts.baseMountGeo };
        mount.userData.compoundPeerOf = base;
        root.add(base, mount);
        rig.add(root);
        list.push({ root, base, mount });
      }
      return list;
    };

    // Exact Arena topology: 32 hung beams + 6 hung washes + 6 floor beams
    const hungBeams = addFixtures('beam', false, 32, -8);
    const hungWashes = addFixtures('wash', false, 6, -2);
    const floorBeams = addFixtures('beam', true, 6, 4);

    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(rig);
    const stats = batcher.stats();
    assert.equal(stats.batches, 3, 'Arena base+mount must collapse 5 source batches into 3 compound batches');
    assert.equal(stats.instances, 44);
    assert.equal(stats.released, 0);
    for (const f of [...hungBeams, ...hungWashes, ...floorBeams]) {
      assert.equal(f.base.layers.isEnabled(batcherMod.BATCH_HIDDEN_LAYER), true);
      assert.equal(f.mount.layers.isEnabled(batcherMod.BATCH_HIDDEN_LAYER), true);
    }

    // Mutating a peer mount releases BOTH base and mount back to layer 0 cleanly.
    hungBeams[0].mount.visible = false;
    batcher.sync();
    assert.equal(batcher.stats().released, 1);
    assert.equal(hungBeams[0].base.layers.isEnabled(0), true);
    assert.equal(hungBeams[0].mount.layers.isEnabled(0), true);

    // Disabling batching restores every base + mount to layer 0 (unbatched fallback & export parity).
    batcher.setEnabled(false);
    assert.equal(batcher.group.children.length, 0);
    for (const f of [...hungBeams, ...hungWashes, ...floorBeams]) {
      assert.equal(f.base.layers.isEnabled(0), true);
      assert.equal(f.mount.layers.isEnabled(0), true);
    }
    batcher.dispose();
    bodyMat.dispose();
    cache.dispose();
  });

  it('consolidates 5 compatible Arena venue surfaces into 1 batch with venue-surface-v1 hook while keeping darkSteel, aisle practicals, and mapped/hooked materials separate', () => {
    const mats = geoBuildersMod.createSharedMaterials({ tier: 'high', maxAnisotropy: 1 });
    const built = geoBuildersMod.buildVenueArchitecture('arena', 0, mats, 22, 11, 1.5);
    built.group.name = 'Venue';

    // Add an incompatible mapped surface to verify rejection (never approximated).
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const mappedMat = new THREE.MeshStandardMaterial({ color: 0x444444, map: tex });
    const mappedMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mappedMat);
    built.group.add(mappedMesh);

    const scene = new THREE.Scene();
    const rig = new THREE.Group();
    rig.add(built.group);
    scene.add(rig);

    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(rig);
    const mergeStats = batcher.venueMergeStats();
    assert.equal(mergeStats.batches, 1, 'Expected 1 consolidated Arena surface batch');
    assert.equal(mergeStats.sources, 5, 'Expected floor + ceiling + walls/tiers + seats + drape (5 surfaces)');
    assert.equal(mergeStats.drawsSaved, 4, 'Expected 5 -> 1 consolidation saving 4 draws/eye');

    // Verify mapped mesh, darkSteel mesh, and Basic aisle practicals stayed on layer 0.
    assert.equal(mappedMesh.layers.isEnabled(0), true, 'mapped surface must be rejected');
    const layer0Meshes = [];
    built.group.traverse((n) => {
      if (n.isMesh && n.layers.isEnabled(0)) layer0Meshes.push(n);
    });
    assert.ok(layer0Meshes.some((m) => m.material === mats.darkSteel), 'mats.darkSteel must remain separate');
    assert.ok(layer0Meshes.some((m) => m.material.type === 'MeshBasicMaterial'), 'aisle practicals must remain separate');

    // Verify merged batch material compiles atomic venue-surface-v1 hook & exact triangle count (1,768 tris).
    const consolidated = batcher.group.children.find((c) => c.name === 'Batch: Venue ConsolidatedSurface');
    assert.ok(consolidated, 'Consolidated venue surface mesh must exist');
    assert.equal(fixtureModelsMod.countTriangles(consolidated.geometry), 1768, 'Exact Arena consolidated triangle count');
    assert.ok(consolidated.geometry.getAttribute('color'), 'linear albedo vertex color required');
    assert.ok(consolidated.geometry.getAttribute('aVenueSurface'), 'aVenueSurface(roughness, metalness) required');
    assert.ok(registryMod.hasShaderHook(consolidated.material, 'venue-surface-v1'));

    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    consolidated.material.onBeforeCompile(shader, null);
    assert.match(shader.vertexShader, /attribute vec2 aVenueSurface;/);
    assert.match(shader.vertexShader, /vVenueSurface = aVenueSurface;/);
    assert.match(shader.fragmentShader, /roughnessFactor \*= vVenueSurface\.x;/);
    assert.match(shader.fragmentShader, /metalnessFactor \*= vVenueSurface\.y;/);

    // Attaching a shader hook later to any original surface releases the consolidated batch cleanly.
    const hiddenOriginals = [];
    built.group.traverse((n) => {
      if (n.isMesh && n.layers.isEnabled(batcherMod.BATCH_HIDDEN_LAYER)) hiddenOriginals.push(n);
    });
    assert.equal(hiddenOriginals.length, 5);
    registryMod.registerShaderHook(hiddenOriginals[0].material, {
      id: 'test-late-hook',
      cacheKey: '|late',
      order: 50,
      patch() {},
    });
    batcher.sync();
    assert.equal(batcher.venueMergeStats().batches, 0, 'Late hook on source material must release consolidated batch');
    for (const m of hiddenOriginals) {
      assert.equal(m.layers.isEnabled(0), true);
    }

    batcher.dispose();
    tex.dispose();
    mappedMat.dispose();
    mappedMesh.geometry.dispose();
    geoBuildersMod.disposeSharedMaterials(mats);
  });
});
