import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());

const { NEIGHBOUR_FIGURES, MAX_NEIGHBOUR_RADIUS_M, neighbourSidewaysScale, pickNeighbours } =
  await server.ssrLoadModule('/src/engine/crowdNeighbours.ts');

test('pickNeighbours excludes seated and too-close people, prefers front, and is deterministic', () => {
  const seat = { x: 0, z: 10 };
  const people = [
    { placementId: 'seated-close', x: 0, y: 0, z: 8, rotY: 0, seated: true },
    { placementId: 'seated-pose', x: 0.5, y: 0, z: 8, rotY: 0, pose: 'seated' },
    { placementId: 'phone-holder', x: 0.2, y: 0, z: 8.6, rotY: 0, phone: true },
    { placementId: 'too-close', x: 0, y: 0, z: 9.5, rotY: 0 },
    { placementId: 'too-far', x: 0, y: 0, z: 2, rotY: 0 },
    { placementId: 'behind-near', x: 0, y: 0, z: 11.2, rotY: 0 }, // dist 1.2, score 3.2
    { placementId: 'front-mid', x: 0, y: 0, z: 7.5, rotY: 0 },   // dist 2.5, score 2.5 -> beats behind-near!
    { placementId: 'front-near', x: 0, y: 0, z: 8.5, rotY: 0 },  // dist 1.5, score 1.5 -> first
  ];
  const a = pickNeighbours(people, seat, 12);
  const b = pickNeighbours(people, seat, 12);
  assert.deepEqual(a, b);
  assert.deepEqual(a.map(p => p.placementId), ['front-near', 'front-mid', 'behind-near']);
});

test('NEIGHBOUR_FIGURES matches real manifest with 4 near + 8 far, <19k triangles, and sideways scale <= 0.445 m', () => {
  assert.equal(NEIGHBOUR_FIGURES.length, 12);
  const manifest = JSON.parse(readFileSync('public/models/humans/manifest.json', 'utf8'));
  const byId = new Map(manifest.variants.map(v => [v.id, v]));
  let totalTris = 0;
  NEIGHBOUR_FIGURES.forEach((id, idx) => {
    const asset = byId.get(id);
    assert.ok(asset, `${id} exists in manifest.json`);
    assert.equal(asset.lod, idx < 4 ? 'near' : 'far', `${id} lod`);
    totalTris += asset.triangles;
    const scale = neighbourSidewaysScale(asset.maxXzRadiusM);
    assert.ok(scale > 0 && scale <= 1);
    assert.ok(asset.maxXzRadiusM * scale <= MAX_NEIGHBOUR_RADIUS_M + 1e-9, `${id} scaled radius <= ${MAX_NEIGHBOUR_RADIUS_M}`);
  });
  assert.ok(totalTris < 19_000, `total triangles ${totalTris} < 19000`);
  assert.ok(Math.abs(MAX_NEIGHBOUR_RADIUS_M - 0.445) < 1e-9);
});
