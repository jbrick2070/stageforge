import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import * as THREE from 'three';

let server;
let batcherMod;
let fixtureModelsMod;
let geoBuildersMod;
let registryMod;
let stageDetail;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  batcherMod = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
  fixtureModelsMod = await server.ssrLoadModule('/src/engine/fixtureModels.ts');
  geoBuildersMod = await server.ssrLoadModule('/src/engine/geometryBuilders.ts');
  registryMod = await server.ssrLoadModule('/src/engine/shaderHookRegistry.ts');
  stageDetail = await server.ssrLoadModule('/src/engine/stageDetail.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('B1 Verified 6-Draw/Eye Draw-Call Bank', () => {
  it('adds a deterministic Festival horizon behind the stars and hides it for both XR paths', () => {
    const rig = { venue: 'festival', stageWidth: 32, stageDepth: 16, stageHeight: 1.8 };
    const mats = geoBuildersMod.createSharedMaterials();
    const { group } = geoBuildersMod.buildVenueArchitecture(rig.venue, 0, mats, rig.stageWidth, rig.stageDepth, rig.stageHeight);
    try {
      const stars = group.children.find(item => item.isPoints);
      const before = Array.from(stars.geometry.getAttribute('position').array);
      stageDetail.updateVenueLook(group, rig, false);
      assert.equal(group.getObjectByName('Festival horizon'), undefined);
      stars.visible = false;
      stageDetail.updateVenueLook(group, rig, true);
      const sky = group.getObjectByName('Festival horizon');
      assert.equal(sky.parent, stars, 'a venue override can hide both layers before or after lazy detail loads');
      assert.equal(sky.parent.visible, false);
      stars.visible = true;
      assert.equal(sky.material.side, THREE.BackSide);
      assert.equal(sky.material.depthWrite, false);
      assert.ok(sky.renderOrder < stars.renderOrder);
      sky.geometry.computeBoundingSphere();
      const star = new THREE.Vector3();
      const positions = stars.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        assert.ok(star.fromBufferAttribute(positions, i).length() < sky.geometry.boundingSphere.radius);
      }
      assert.ok(sky.geometry.boundingSphere.radius + 105 < 220, 'the far orbit still sees the backdrop');
      const color = sky.geometry.getAttribute('color');
      assert.ok(color.getZ(color.count - 1) > color.getZ(0), 'horizon is lighter than the zenith');
      assert.deepEqual(Array.from(stars.geometry.getAttribute('position').array), before);
      stars.material.color.b = 0.2;
      sky.onBeforeRender();
      assert.equal(sky.material.color.b, 0.2, 'the gradient follows the house fade');
      const restore = stageDetail.hideFestivalHorizon(group);
      assert.equal(sky.visible, false, 'hidden during admission');
      restore();
      assert.equal(sky.visible, true);

      // Sprint 170: ground fade & deterministic tree line children + star fog/size toggle
      const groundFade = sky.getObjectByName('Festival ground fade');
      const treeLine = sky.getObjectByName('Festival tree line');
      assert.equal(sky.children.length, 2);
      assert.ok(groundFade && treeLine);
      assert.equal(groundFade.userData.exportRole, 'preview');
      assert.equal(treeLine.userData.exportRole, 'preview');
      assert.equal(groundFade.userData.noBatch, true);
      assert.equal(treeLine.userData.noBatch, true);
      assert.equal(stars.material.fog, false);
      assert.equal(stars.material.size, 0.55);
      stars.material.color.b = 0.35;
      groundFade.onBeforeRender();
      treeLine.onBeforeRender();
      assert.equal(groundFade.material.color.b, 0.35);
      assert.equal(treeLine.material.color.b, 0.35);
      for (const m of [groundFade, treeLine]) {
        const p = m.geometry.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          assert.ok(Math.hypot(p.getX(i), p.getZ(i)) < 107, `${m.name} vertex radius < 107`);
        }
      }
      stageDetail.updateVenueLook(group, rig, false);
      assert.equal(sky.visible, false, 'hidden while the immersive lease is active');
      assert.equal(stars.material.fog, true, 'star fog restored when disabled');
      assert.equal(stars.material.size, 0.35, 'star size restored when disabled');
      stageDetail.updateVenueLook(group, rig, true);
      assert.equal(group.getObjectByName('Festival horizon'), sky);
      assert.equal(sky.children.length, 2, 'calling updateVenueLook again adds nothing');
      assert.equal(sky.visible, true);
      assert.equal(stars.material.fog, false);

      // Determinism across two builds
      const { group: group2 } = geoBuildersMod.buildVenueArchitecture(rig.venue, 0, mats, rig.stageWidth, rig.stageDepth, rig.stageHeight);
      try {
        stageDetail.updateVenueLook(group2, rig, true);
        const tree2 = group2.getObjectByName('Festival tree line');
        assert.deepEqual(
          Array.from(tree2.geometry.getAttribute('position').array),
          Array.from(treeLine.geometry.getAttribute('position').array),
        );
      } finally {
        group2.traverse(mesh => {
          mesh.geometry?.dispose();
          if (!mesh.material?.userData.sharedRigMaterial) mesh.material?.dispose();
        });
      }
    } finally {
      group.traverse(mesh => {
        mesh.geometry?.dispose();
        if (!mesh.material?.userData.sharedRigMaterial) mesh.material?.dispose();
      });
      geoBuildersMod.disposeSharedMaterials(mats);
    }
  });

  it('places the four Festival tower pads on distinct sides of the base', () => {
    const mats = geoBuildersMod.createSharedMaterials();
    const tower = new THREE.Group();
    const halfProfile = 0.35;
    stageDetail.touringTrussDetail(mats, true)(tower, 'box', 4, halfProfile, 0.038);
    const pads = tower.children.filter(({ geometry }) =>
      geometry instanceof THREE.BoxGeometry && geometry.parameters.width === 0.07);
    const offsets = pads.map(({ position }) => [position.y || 0, position.z || 0])
      .sort(([y1, z1], [y2, z2]) => y1 - y2 || z1 - z2);
    tower.traverse(mesh => mesh.geometry?.dispose());
    geoBuildersMod.disposeSharedMaterials(mats);

    const reach = halfProfile * 2.65;
    assert.equal(pads.length, 4);
    assert.deepEqual(offsets, [[-reach, 0], [0, -reach], [0, reach], [reach, 0]]);
  });

  it('keeps the Festival venue batches and restores the exact legacy geometry for XR', () => {
    const mats = geoBuildersMod.createSharedMaterials();
    const rig = { venue: 'festival', stageWidth: 32, stageDepth: 16, stageHeight: 1.8 };
    const { group } = geoBuildersMod.buildVenueArchitecture(rig.venue, 0, mats,
      rig.stageWidth, rig.stageDepth, rig.stageHeight);
    group.name = 'Venue';
    const root = new THREE.Group();
    const scene = new THREE.Scene();
    root.add(group);
    scene.add(root);
    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(root);
    const meshes = group.children.filter(mesh => mesh.isMesh);
    const originals = meshes.map(mesh => mesh.geometry);
    const draws = meshes.filter(mesh => mesh.layers.isEnabled(0)).length;
    const triangles = () => meshes.reduce((total, mesh) => total + fixtureModelsMod.countTriangles(mesh.geometry), 0);
    const legacyTriangles = triangles();
    const aluminum = meshes.find(mesh => mesh.material === mats.aluminumTruss);
    const chrome = meshes.find(mesh => mesh.material === mats.chrome);
    const steel = meshes.find(mesh => mesh.material === mats.darkSteel);

    stageDetail.updateTrussDetail([], group, rig, mats, true);
    assert.deepEqual(group.children.filter(mesh => mesh.isMesh), meshes);
    batcher.sync();
    assert.equal(meshes.filter(mesh => mesh.layers.isEnabled(0)).length, draws);
    assert.equal(triangles() - legacyTriangles, 4456, 'Festival adds bolted end frames and four braced bases');
    for (const mesh of [aluminum, chrome, steel]) assert.ok(mesh.layers.isEnabled(0));
    // The first eight side vertices belong to one end of the first eight-sided tower chord.
    const chord = aluminum.geometry.attributes.position;
    const diameter = axis => {
      const values = Array.from({ length: 8 }, (_, i) => chord.getComponent(i, axis));
      return Math.max(...values) - Math.min(...values);
    };
    assert.ok(Math.abs(diameter(0) - 0.076) < 1e-5);
    assert.ok(Math.abs(diameter(2) - 0.076) < 1e-5);
    const detailed = meshes.map(mesh => mesh.geometry);
    let released = 0;
    aluminum.geometry.addEventListener('dispose', () => released++);
    stageDetail.updateTrussDetail([], group, rig, mats, false);
    assert.equal(released, 1);
    assert.deepEqual(meshes.map(mesh => mesh.geometry), originals);
    assert.equal(triangles(), legacyTriangles);
    stageDetail.updateTrussDetail([], group, rig, mats, true);
    assert.deepEqual(meshes.map(mesh => mesh.geometry), detailed);

    batcher.dispose();
    group.traverse(mesh => mesh.geometry?.dispose());
    geoBuildersMod.disposeSharedMaterials(mats);
  });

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
        batcherMod.registerCompoundBatch(base, mount, parts.baseMountGeo);
        root.add(base, mount);
        // Verify zero circular userData: Object3D.clone() and JSON.stringify(userData) must succeed cleanly (GLB export parity).
        assert.doesNotThrow(() => JSON.stringify(base.userData));
        assert.doesNotThrow(() => JSON.stringify(mount.userData));
        assert.doesNotThrow(() => root.clone());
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
    assert.equal(stageDetail.updateVenueLook(built.group, { venue: 'arena', stageWidth: 22 }, true), true);
    assert.equal(stageDetail.updateVenueLook(built.group, { venue: 'arena', stageWidth: 22 }, true), false);
    const seats = built.group.children.find(mesh => mesh.material.name === 'Arena seats');
    const seatColors = seats.geometry.getAttribute('color');
    assert.ok(new Set(seatColors.array).size > 10, 'seat rows have distinct tints and corner shading');
    const curtain = built.group.children.find(mesh => mesh.material.name === 'Pleated curtain');
    const foldColors = curtain.geometry.getAttribute('color');
    const folds = curtain.geometry.getAttribute('position');
    let root = 0;
    let crest = 0;
    for (let i = 1; i < folds.count; i++) {
      if (folds.getZ(i) < folds.getZ(root)) root = i;
      if (folds.getZ(i) > folds.getZ(crest)) crest = i;
    }
    assert.ok(foldColors.getX(root) < 0.45 * foldColors.getX(crest), 'curtain fold roots are darker');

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
    const mergedColors = consolidated.geometry.getAttribute('color').array;
    assert.ok(mergedColors.some((r, i) => i % 3 === 0 && r === seatColors.getX(0) &&
      mergedColors[i + 1] === seatColors.getY(0) && mergedColors[i + 2] === seatColors.getZ(0)),
    'consolidation preserves source seat colors');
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

  it('rejects exotic depth/polygonOffset venue surfaces, detects runtime color/roughness drift on sync(), and prevents proxy/lamp-matched nodes from claiming compound peers', () => {
    const scene = new THREE.Scene();
    const rig = new THREE.Group();
    const venue = new THREE.Group();
    venue.name = 'Venue';
    rig.add(venue);
    scene.add(rig);

    const safeA = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.8, metalness: 0.1 });
    const safeB = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.5, metalness: 0.2 });
    const polyOffsetMat = new THREE.MeshStandardMaterial({ color: 0x444444, polygonOffset: true, polygonOffsetFactor: 1 });
    const noDepthWriteMat = new THREE.MeshStandardMaterial({ color: 0x444444, depthWrite: false });
    const box = new THREE.BoxGeometry(1, 1, 1);

    const meshA = new THREE.Mesh(box, safeA);
    const meshB = new THREE.Mesh(box, safeB);
    const meshPoly = new THREE.Mesh(box, polyOffsetMat);
    const meshNoDepth = new THREE.Mesh(box, noDepthWriteMat);
    venue.add(meshA, meshB, meshPoly, meshNoDepth);

    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(rig);
    assert.equal(batcher.venueMergeStats().batches, 1);
    assert.equal(batcher.venueMergeStats().sources, 2, 'Only the two safe venue surfaces may consolidate');
    assert.equal(meshPoly.layers.isEnabled(0), true, 'polygonOffset surface must stay unmerged');
    assert.equal(meshNoDepth.layers.isEnabled(0), true, 'depthWrite:false surface must stay unmerged');

    // Runtime albedo or roughness mutation on a source surface invalidates & releases the consolidated batch.
    safeA.color.setHex(0x884422);
    batcher.sync();
    assert.equal(batcher.venueMergeStats().batches, 0, 'Albedo drift must release consolidated venue batch');
    assert.equal(meshA.layers.isEnabled(0), true);
    assert.equal(meshB.layers.isEnabled(0), true);

    // Rebuild, then verify roughness drift also releases.
    batcher.rebuild(rig);
    assert.equal(batcher.venueMergeStats().batches, 1);
    safeB.roughness = 0.92;
    batcher.sync();
    assert.equal(batcher.venueMergeStats().batches, 0, 'Roughness drift must release consolidated venue batch');

    // Verify a lamp-matched owner does NOT claim its compound peer so peers can still batch cleanly on their own.
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const peerMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const compoundGeo = new THREE.BoxGeometry(1, 1, 1);
    const peers = [];
    for (let i = 0; i < 3; i++) {
      const owner = new THREE.Mesh(box, lampMat);
      const peer = new THREE.Mesh(box, peerMat);
      batcherMod.registerCompoundBatch(owner, peer, compoundGeo);
      rig.add(owner, peer);
      peers.push(peer);
    }
    batcher.rebuild(rig);
    for (const p of peers) {
      assert.equal(p.layers.isEnabled(batcherMod.BATCH_HIDDEN_LAYER), true, 'Unclaimed peer meshes should batch normally');
    }

    batcher.dispose();
    box.dispose();
    compoundGeo.dispose();
    safeA.dispose();
    safeB.dispose();
    polyOffsetMat.dispose();
    noDepthWriteMat.dispose();
    lampMat.dispose();
    peerMat.dispose();
  });
});
