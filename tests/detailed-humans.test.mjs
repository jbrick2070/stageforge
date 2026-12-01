import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';
import {
  humanAssetUrl, humanMipBytes, humanRandom, humanSuppression, parseHumanAsset, selectDetailedHumans,
} from '../src/data/detailedCrowdModels.ts';
import { humanSha256, inspectHumanGlb } from '../src/data/detailedHumanGlb.ts';
import { humanFixture } from './fixtures/detailed-human-glb.mjs';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { validateDecodedHuman, DetailedHumans } = await compiler.ssrLoadModule('/src/engine/detailedHumans.ts');

const asset = (lod, options = {}) => ({
  id: `one-relaxed-${lod}`, characterId: 'one', poseId: 'relaxed', lod, license: 'CC0-1.0',
  file: `one-relaxed-${lod}.glb`, sha256: '0'.repeat(64), byteLength: 1000,
  triangles: lod === 'near' ? 2000 : 600, vertices: 1200, materialCount: 1, primitiveCount: 1,
  alphaMode: 'OPAQUE', baseColorSize: [1024, 1024], normalSize: null,
  aabb: { min: [-0.25, 0, -0.1], max: [0.25, 1.75, 0.15] }, maxXzRadiusM: 0.3, ...options,
});
const near = asset('near');
const far = asset('far');
const ready = new Map([near, far].map(asset => [asset.id, { state: 'ready', asset }]));
const person = (id, x, z, options = {}) => ({
  id, x, y: 0, z, proceduralRadius: 0.3, seated: false, human: true, standing: true, phone: false, ...options,
});
const clearance = { minX: -60, maxX: 60, minZ: -60, maxZ: 60, ceiling: 4, exclusions: [] };
const select = (candidates, overrides = {}) => selectDetailedHumans({
  candidates, camera: { x: 0, y: 1, z: 0 }, current: new Map(), variants: ['one-relaxed'],
  versions: ready, manifest: 'ready', seed: 21, clearance, suppression: null, ...overrides,
});

test('detailed humans require high tier hardware outside XR and resolve to the bundled origin', () => {
  assert.equal(humanSuppression('high', 'ANGLE (Apple M4)', false), null);
  for (const renderer of ['SwiftShader', 'llvmpipe', 'Microsoft Basic Render', '']) {
    assert.equal(humanSuppression('high', renderer, false), 'tier');
  }
  assert.equal(humanSuppression('low', 'hw', true), 'tier');
  assert.equal(humanSuppression('high', 'hw', true), 'xr');
  assert.equal(humanSuppression('high', 'SwiftShader', false, true), null);
  assert.equal(humanSuppression('high', 'SwiftShader', true, true), 'xr');
  assert.equal(humanSuppression('low', 'SwiftShader', false, true), 'tier');
  assert.equal(humanAssetUrl('/', 'http://localhost:5173/?probe', far.file), `http://localhost:5173/models/humans/${far.file}`);
  assert.equal(humanAssetUrl('/stageforge/', 'https://example.invalid/stageforge/?probe', far.file),
    `https://example.invalid/stageforge/models/humans/${far.file}`);
  assert.equal(humanAssetUrl('./', 'stageforge://app/?probe', far.file), `stageforge://app/models/humans/${far.file}`);
  for (const filename of ['../a.glb', 'https://example.invalid/a.glb', 'a.glb?x=1', 'a.glb#x', '%2e%2e.glb']) {
    assert.throws(() => humanAssetUrl('/', 'https://example.invalid/', filename));
  }
  assert.throws(() => humanAssetUrl('https://other.invalid/', 'https://example.invalid/', far.file));
  assert.throws(() => humanAssetUrl('stageforge://other/', 'stageforge://app/', far.file));
  assert.equal(humanMipBytes(1024, 1024), 5_592_404);
  assert.equal(humanMipBytes(1, 4), 28);
});

test('selection deterministically assigns variants, scale and yaw, and uses three-dimensional LOD hysteresis', () => {
  const people = [person('first', 0, 18), person('second', 0, 22), person('third', 0, 30)];
  const first = select(people);
  assert.deepEqual([...first.promotions.values()].map(item => item.asset.lod), ['near', 'far', 'far']);
  for (const [id, promotion] of first.promotions) {
    assert.equal(promotion.scale, 0.96 + 0.08 * humanRandom(21, 'scale', id));
    assert.equal(promotion.yaw, 0.28 * (humanRandom(21, 'yaw', id) - 0.5));
    assert.notEqual(humanRandom(21, 'variant', id), humanRandom(21, 'yaw', id));
  }
  assert.deepEqual(select(people.slice().reverse()).promotions, first.promotions);
  assert.equal(select([person('first', 0, 21.99)], { current: first.promotions }).promotions.get('first').asset.lod, 'near');
  assert.equal(select([person('first', 0, 22)], { current: first.promotions }).promotions.get('first').asset.lod, 'far');
  assert.equal(select([people[0]], { camera: { x: 0, y: 5, z: 0 } }).promotions.get('first').asset.lod, 'far');
  const secondFar = asset('far', { characterId: 'two', id: 'two-relaxed-far', file: 'two-relaxed-far.glb' });
  const mixed = select([person('first', 0, 26)], {
    variants: ['one-relaxed', 'two-relaxed'], versions: new Map([...ready, [secondFar.id, { state: 'ready', asset: secondFar }]]),
  });
  assert.equal(mixed.promotions.get('first').asset.id,
    humanRandom(21, 'variant', 'first') < 0.5 ? far.id : secondFar.id);
});

test('selection spends capacity on people before near detail and skips ranked clearance and budget failures', () => {
  const people = [person('b', 2, 7), person('a', -2, 7), person('c', 0, 21)];
  const farOnly = select(people, { triangleLimit: 1800 });
  assert.equal(farOnly.promotions.size, 3);
  assert.equal(farOnly.draws, 1);
  assert.deepEqual(farOnly.batches, { [far.id]: 3 });
  const onlyOne = select(people, { triangleLimit: 600 });
  assert.deepEqual([...onlyOne.promotions.keys()], ['a']);
  assert.deepEqual(onlyOne.fallback, { budget: 2 });
  const incumbent = select(people, { current: new Map([['b', onlyOne.promotions.get('a')]]), triangleLimit: 600 });
  assert.deepEqual([...incumbent.promotions.keys()], ['b']);
  const skipped = select(people, {
    clearance: { ...clearance, exclusions: [{ minX: -2.5, maxX: -1.5, minZ: 6.5, maxZ: 7.5 }] },
    triangleLimit: 600,
  });
  assert.deepEqual([...skipped.promotions.keys()], ['b']);
  assert.deepEqual(skipped.fallback, { clearance: 1, budget: 1 });
  const noFar = new Map(ready).set(far.id, { state: 'missing', asset: null });
  const distantVariant = asset('far', { characterId: 'two', id: 'two-relaxed-far', file: 'two-relaxed-far.glb' });
  const map = new Map(noFar).set(distantVariant.id, { state: 'ready', asset: distantVariant });
  const idFor = (part, key) => Array.from({ length: 20 }, (_, index) => part + index)
    .find(id => Math.floor(humanRandom(21, 'variant', id) * 2) === key);
  const nearId = idFor('near', 0);
  const farId = idFor('far', 1);
  const laterFits = select([person(nearId, 0, 3), person(farId, 0, 25)], {
    variants: ['one-relaxed', 'two-relaxed'], versions: map, triangleLimit: 600,
  });
  assert.deepEqual([...laterFits.promotions.keys()], [farId]);
});

test('fallbacks cover every occupant in precedence order and use clearance against non-promoted occupants', () => {
  const candidates = [
    person('seat', 2, 1, { seated: true, human: false, phone: true }),
    person('robot', 5, 1, { human: false, phone: true }),
    person('phone', 8, 1, { phone: true, standing: false }),
    person('pose', 11, 1, { standing: false }),
    person('blocked', 5.4, 1),
    person('eligible', 14, 1),
  ];
  assert.deepEqual(select(candidates, { suppression: 'tier' }).fallback, { tier: candidates.length });
  assert.deepEqual(select(candidates, { suppression: 'xr' }).fallback, { xr: candidates.length });
  const initial = { seated: 1, nonhuman: 1, phone: 1, pose: 1 };
  assert.deepEqual(select(candidates, { manifest: 'missing' }).fallback, { ...initial, 'asset-missing': 2 });
  assert.deepEqual(select(candidates, { manifest: 'invalid' }).fallback, { ...initial, 'asset-invalid': 2 });
  assert.deepEqual(select(candidates, { manifest: 'loading' }).fallback, { ...initial, clearance: 1, loading: 1 });
  assert.deepEqual(select(candidates, { triangleLimit: 0 }).fallback, { ...initial, clearance: 1, budget: 1 });
  assert.deepEqual(select(candidates).fallback, { ...initial, clearance: 1 });
  assert.equal(select([person('float', 0, 2, { y: 0.05 })]).fallback.clearance, 1);
  assert.equal(select([person('ceiling', 0, 2)], { clearance: { ...clearance, ceiling: 1.5 } }).fallback.clearance, 1);
});

test('manifest and GLB validation reject untrusted resources, geometry and measurements', async () => {
  const { bytes, measured } = humanFixture();
  const sha256 = await humanSha256(bytes);
  const entry = asset('far', { ...measured, sha256 });
  assert.deepEqual(parseHumanAsset(entry), entry);
  assert.ok(inspectHumanGlb(bytes, entry).imageBytes.length);
  for (const patch of [
    { license: 'CC-BY-4.0' }, { sha256: 'wrong' }, { file: '../wrong.glb' }, { baseColorSize: [2048, 1024] },
    { byteLength: 5e6 }, { vertices: 0 }, { aabb: { min: [0, -0.5, 0], max: [1, 2, 1] } },
  ]) assert.equal(parseHumanAsset({ ...entry, ...patch }), null);
  for (const mutation of [
    json => { json.images[0].uri = 'https://example.invalid/a.png'; },
    json => { json.buffers[0].uri = 'outside.bin'; },
    json => { json.extensionsUsed = ['KHR_draco_mesh_compression']; },
    json => { json.meshes[0].primitives.push(json.meshes[0].primitives[0]); },
    json => { delete json.meshes[0].primitives[0].indices; },
    json => { json.meshes[0].primitives[0].attributes.COLOR_0 = 1; },
    json => { json.nodes[0].translation = [0, 1, 0]; },
    (_json, buffer, png) => { buffer.writeUInt32BE(2048, png + 16); },
    (_json, buffer) => { buffer.writeUInt16LE(500, 96); },
  ]) {
    const bad = humanFixture(mutation);
    assert.throws(() => inspectHumanGlb(bad.bytes, asset('far', bad.measured)));
  }
  const badDigest = Buffer.from(bytes);
  badDigest[badDigest.length - 1] ^= 1;
  assert.notEqual(await humanSha256(badDigest), sha256);
});

test('decoded human validation rejects null or mis-sized textures and missing indices', () => {
  const scene = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  const fixture = humanFixture().measured;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.25, 0, -0.125, 0.25, 0, -0.125, 0, 1.75, 0.125,
  ], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
  geometry.setIndex(Array.from({ length: 900 }, (_, i) => i % 3));
  const material = new THREE.MeshStandardMaterial({ roughness: 0.86 });
  const mesh = new THREE.Mesh(geometry, material);
  scene.add(mesh);
  const texture = new THREE.Texture({ width: 1024, height: 1024 });
  texture.colorSpace = THREE.SRGBColorSpace;
  const entry = asset('far', fixture);
  assert.throws(() => validateDecodedHuman(scene, entry, texture), /scene or texture/);
  material.map = texture;
  assert.equal(validateDecodedHuman(scene, entry, texture), mesh);
  texture.image = { width: 1024, height: 2 };
  assert.throws(() => validateDecodedHuman(scene, entry, texture), /scene or texture/);
  texture.image = { width: 1024, height: 1024 };
  geometry.setIndex(null);
  assert.throws(() => validateDecodedHuman(scene, entry, texture), /geometry/);
});

test('an interrupted manifest generation cannot attach a batch or log a warning', async t => {
  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  const group = new THREE.Group();
  let finish;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  t.after(() => { delete globalThis.window; });
  controller.setVenue(group, [{ ...person('first', 0, 3), phase: 0, rotY: 0 }], 0, clearance);
  controller.setPolicy(true, null);
  assert.equal(controller.diagnostics().manifest, 'loading');
  controller.setPolicy(false, null);
  finish(new Response('bad json'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controller.diagnostics().manifest, 'unrequested');
  assert.equal(controller.diagnostics().warning, false);
  assert.equal(group.children.length, 0);
});

test('loader rejects a digest mismatch, renders other versions, and owns their decoded resources', async t => {
  const { bytes, measured } = humanFixture();
  const valid = asset('far', { ...measured, sha256: await humanSha256(bytes) });
  const broken = asset('near', { byteLength: bytes.length });
  const bitmaps = [];
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  Object.defineProperty(globalThis, 'createImageBitmap', {
    value: async () => {
      const bitmap = { width: 1024, height: 1024, closed: 0, close() { this.closed++; } };
      bitmaps.push(bitmap);
      return bitmap;
    },
    configurable: true,
  });
  t.after(() => { delete globalThis.window; delete globalThis.createImageBitmap; });
  t.mock.method(globalThis, 'fetch', async url => new Response(url.endsWith('manifest.json')
    ? JSON.stringify({ variants: [valid, broken] })
    : bytes));
  const errors = t.mock.method(console, 'error', () => {});
  const group = new THREE.Group();
  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  controller.setVenue(group, [{ ...person('first', 0, 3), phase: 0, rotY: 0 }], 0, clearance);
  for (let i = 0; i < 5; i++) {
    controller.setPolicy(true, null);
    for (let attempt = 0; attempt < 100 && Object.values(controller.diagnostics().versions).filter(
      status => status === 'ready' || status === 'invalid').length < 2; attempt++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    controller.evaluate(1000, new THREE.Vector3(0, 1, 0));
    controller.animate(0, true);
    assert.deepEqual(controller.diagnostics().versions, { [valid.id]: 'ready', [broken.id]: 'invalid' });
    assert.deepEqual(controller.diagnostics().promotions, [{ id: 'first', variant: valid.id, lod: 'far' }]);
    assert.equal(controller.diagnostics().textureBytes, humanMipBytes(1024, 1024));
    assert.equal(group.children.length, 1);
    const [mesh] = group.children;
    const resources = [mesh, mesh.geometry, mesh.material, mesh.material.map];
    const disposals = [0, 0, 0, 0];
    resources.forEach((resource, index) => resource.addEventListener('dispose', () => disposals[index]++));
    controller.setPolicy(false, null);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(disposals, [1, 1, 1, 1]);
    assert.equal(bitmaps[i].closed, 1);
    assert.equal(group.children.length, 0);
  }
  assert.equal(errors.mock.callCount(), 5);
  assert.equal(bitmaps.length, 5);
});
