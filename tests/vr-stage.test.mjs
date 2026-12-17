// Sprint 103: the headset show draws the same stage with fewer draws and triangles.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const load = path => server.ssrLoadModule(`/src/engine/${path}.ts`);
const { buildScenicPiece, joinScenicParts } = await load('scenicProps');
const { createLineArray, createSharedMaterials, createSubwoofer } = await load('geometryBuilders');

function measure(root) {
  let meshes = 0;
  let triangles = 0;
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!node.isMesh) return;
    meshes++;
    triangles += (node.geometry.index ?? node.geometry.attributes.position).count / 3 * (node.isInstancedMesh ? node.count : 1);
  });
  const { min, max } = new THREE.Box3().setFromObject(root);
  return { meshes, triangles, size: [...min.toArray(), ...max.toArray()].map(v => Math.round(v * 1000) / 1000) };
}

test('a joined scenic piece keeps its shape, its moving fabric and its lamps, in fewer draws', () => {
  const hardware = new THREE.MeshStandardMaterial();
  let saved = 0;
  for (const kind of ['arch', 'star', 'tentacle', 'marquee']) {
    const prop = { id: kind, kind, x: 0, z: 0, rotation: 0, scale: 1, color: '#ff2288' };
    const whole = measure(buildScenicPiece(prop, hardware).root);
    const piece = joinScenicParts(buildScenicPiece(prop, hardware));
    const joined = measure(piece.root);
    assert.ok(joined.meshes <= whole.meshes, kind);
    assert.equal(joined.triangles, whole.triangles, kind);
    assert.deepEqual(joined.size, whole.size, kind);
    if (piece.air) assert.ok(piece.root.children.includes(piece.air), `${kind} still moves its fabric`);
    saved += whole.meshes - joined.meshes;
  }
  assert.ok(saved > 0);
});

test('headset speakers keep every part and their size, with rounder shapes simplified', () => {
  const mats = createSharedMaterials();
  for (const profile of ['touring', 'k2']) {
    const full = [createLineArray(-1, mats, 9, 4.4, profile), createSubwoofer(mats, profile)].map(measure);
    const headset = [createLineArray(-1, mats, 9, 4.4, profile, undefined, 'headset'), createSubwoofer(mats, profile, 'headset')].map(measure);
    for (const [i, part] of headset.entries()) {
      assert.equal(part.meshes, full[i].meshes);
      assert.ok(part.triangles < full[i].triangles * 0.6, `${profile} ${part.triangles} of ${full[i].triangles}`);
      part.size.forEach((edge, j) => assert.ok(Math.abs(edge - full[i].size[j]) < 0.02, `${profile} edge ${j}`));
    }
  }
});
