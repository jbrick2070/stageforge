import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { createServer } from 'vite';
import {
  DETAILED_SWAY_M, MAX_HUMAN_DIRECTORY_BYTES, MAX_HUMAN_GLB_BYTES, MAX_HUMAN_MANIFEST_ENTRIES,
  humanAssetUrl, humanMipBytes, humanRandom, humanSuppression, parseHumanAsset, readHumanRenderer, selectDetailedHumans,
} from '../src/data/detailedCrowdModels.ts';
import { humanSha256, inspectHumanGlb } from '../src/data/detailedHumanGlb.ts';
import { crowdDancer } from '../src/data/crowdDance.ts';
import { humanFixture } from './fixtures/detailed-human-glb.mjs';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { validateDecodedHuman, DetailedHumans } = await compiler.ssrLoadModule('/src/engine/detailedHumans.ts');
const { CROWD_PLACEMENT_ENVELOPE } = await compiler.ssrLoadModule('/src/data/crowdModels.ts');

const asset = (lod, options = {}) => ({
  id: `one-relaxed-${lod}`, characterId: 'one', poseId: 'relaxed', lod, license: 'CC0-1.0',
  file: `one-relaxed-${lod}.glb`, sha256: '0'.repeat(64), byteLength: 1000,
  triangles: lod === 'near' ? 2000 : 600, vertices: 1200, materialCount: 1, primitiveCount: 1,
  alphaMode: 'OPAQUE', baseColorSize: lod === 'near' ? [1024, 1024] : [256, 256], normalSize: null,
  aabb: { min: [-0.25, 0, -0.1], max: [0.25, 1.75, 0.15] }, maxXzRadiusM: 0.3, ...options,
});
const { computeVenueBounds } = await compiler.ssrLoadModule('/src/data/venueBounds.ts');
const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
const { buildVenueArchitecture, createSharedMaterials } = await compiler.ssrLoadModule('/src/engine/geometryBuilders.ts');

const near = asset('near');
const far = asset('far');
const ready = new Map([near, far].map(asset => [asset.id, { state: 'ready', asset }]));
const person = (id, x, z, options = {}) => ({
  id, x, y: 0, z, proceduralRadius: 0.3, seated: false, human: true, standing: true, phone: false, ...options,
});
const clearance = { minX: -60, maxX: 60, minZ: -60, maxZ: 60, ceiling: 4, exclusions: [] };
const select = (candidates, overrides = {}) => selectDetailedHumans({
  candidates, camera: { x: 0, y: 1, z: 0 }, current: new Map(), variants: ['one-relaxed'],
  versions: ready, manifest: 'ready', seed: 21, clearance, suppression: null,
  standingSlotRadius: CROWD_PLACEMENT_ENVELOPE.standing.clearanceRadiusM, ...overrides,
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

test('renderer information falls back to the standard renderer after absent, empty or restricted debug data', () => {
  const gl = {
    RENDERER: 1,
    getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 2 }),
    getParameter: key => key === 1 ? 'Apple GPU' : 'SwiftShader',
  };
  assert.equal(humanSuppression('high', readHumanRenderer(gl), false), 'tier');
  for (const getExtension of [() => null, () => { throw new Error('restricted'); }]) {
    assert.equal(humanSuppression('high', readHumanRenderer({ ...gl, getExtension }), false), null);
  }
  for (const unmasked of [null, '  ', new Error('restricted')]) {
    assert.equal(readHumanRenderer({ ...gl, getParameter(key) {
      if (key === 1) return 'WebKit WebGL';
      if (unmasked instanceof Error) throw unmasked;
      return unmasked;
    } }), 'WebKit WebGL');
  }
  assert.equal(humanAssetUrl('/stageforge', 'https://example.invalid/stageforge/', 'manifest.json'),
    'https://example.invalid/stageforge/models/humans/manifest.json');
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
  const candidates = [person(nearId, 0, 3), person(farId, 0, 25)];
  const options = { variants: ['one-relaxed', 'two-relaxed'], versions: map, triangleLimit: 2000 };
  for (const state of ['missing', 'invalid', 'loading']) {
    map.set(far.id, { state, asset: null });
    const laterFits = select(candidates, options);
    assert.deepEqual([...laterFits.promotions.keys()], [farId]);
    assert.deepEqual(laterFits.fallback, { budget: 1 });
  }
  for (const [state, reason] of [['loading', 'loading'], ['invalid', 'asset-invalid']]) {
    map.set(far.id, { state: 'missing', asset: null });
    map.set(near.id, { state, asset: near });
    assert.deepEqual(select(candidates, { ...options, triangleLimit: 10_000 }).fallback, { [reason]: 1 });
  }
});

test('a near batch can replace its far batch atomically at the draw cap', () => {
  const people = [person('first', 0, 3), person('second', 0, 5)];
  const result = select(people, { drawLimit: 1 });
  assert.deepEqual(result.batches, { [near.id]: 2 });
  assert.equal(result.draws, 1);
  assert.equal(result.triangles, 4000);
  assert.deepEqual(select(people, { drawLimit: 1, triangleLimit: 3000 }).batches, { [far.id]: 2 });
  assert.deepEqual(select([people[0], { ...people[1], z: 25 }], { drawLimit: 1 }).batches, { [far.id]: 2 });
  const wideNear = { ...near, maxXzRadiusM: 0.5 };
  const versions = new Map(ready).set(near.id, { state: 'ready', asset: wideNear, atlasKey: 'near' });
  const blocked = select([people[0], { ...people[1], z: 3.9 }], { drawLimit: 1, versions });
  assert.deepEqual(blocked.batches, { [far.id]: 2 });
  assert.equal(blocked.atlasKeys.has('near'), false);
  assert.ok([...blocked.promotions.values()].every(promotion => promotion.asset === far));

  const narrowNear = select([person('edge', 59.6, 3), person('inner-a', 57, 4), person('inner-b', 55, 7)], {
    camera: { x: 59, y: 1, z: 3 }, drawLimit: 1,
    versions: new Map(ready).set(far.id, { state: 'ready', asset: { ...far, maxXzRadiusM: 0.5 } }),
  });
  assert.deepEqual(narrowNear.batches, { [near.id]: 3 });
  assert.deepEqual(narrowNear.fallback, {});
});

test('a loading manifest uses procedural clearance until measured bounds are known', () => {
  const people = Array.from({ length: 12 }, (_, index) => person(`standing-${index}`, 0,
    3 + index * 0.98 + (index % 2 ? -0.018 : 0.018), { proceduralRadius: 0.47 }));
  const result = select(people, { manifest: 'loading', variants: [], versions: new Map() });
  assert.deepEqual(result.fallback, { loading: 12 });
  const blocked = select([{ ...people[0], x: clearance.maxX - 0.2 }], {
    manifest: 'loading', variants: [], versions: new Map(),
  });
  assert.deepEqual(blocked.fallback, { clearance: 1 });
});

test('shipped poses fit a packed standing grid without shrinking sparse placements or bypassing venue clearance', async () => {
  const url = new URL('../public/models/humans/manifest.json', import.meta.url);
  const { variants } = JSON.parse(await readFile(url, 'utf8'));
  const neighbors = [
    person('left', -0.98, 3, { proceduralRadius: 0.47, phone: true }),
    person('right', 0.98, 3, { proceduralRadius: 0.47, phone: true }),
    person('front', 0, 2.02, { proceduralRadius: 0.47, phone: true }),
    person('back', 0, 3.98, { proceduralRadius: 0.47, phone: true }),
  ];
  for (const asset of variants) {
    const subject = person('subject', 0, 3, { detailedVariant: `${asset.characterId}-${asset.poseId}` });
    const camera = { x: 0, y: 1, z: asset.lod === 'near' ? 0 : -24 };
    const versions = new Map([[asset.id, { asset, state: 'ready' }]]);
    const sparse = select([subject], { camera, versions }).promotions.get(subject.id);
    assert.equal(sparse.horizontalScale, sparse.scale, asset.id);
    const dense = select([subject, ...neighbors], { camera, versions }).promotions.get(subject.id);
    assert.equal(dense?.asset.id, asset.id, asset.id);
    assert.equal(dense.scale, sparse.scale, asset.id);
    assert.ok(dense.radius + 0.47 <= 0.98, asset.id);
    assert.ok(Math.abs(dense.radius - (dense.horizontalScale * asset.maxXzRadiusM + DETAILED_SWAY_M)) < 1e-9);
    if (sparse.radius + 0.47 > 0.98) {
      assert.ok(dense.horizontalScale < sparse.horizontalScale, asset.id);
      const tight = select([subject, ...neighbors], { camera, versions, clearance: { ...clearance, minX: -0.5 } });
      assert.equal(tight.reasons.get(subject.id), 'clearance', asset.id);
    }
  }
});

test('packed eligible costumes reserve space for each other from either camera direction', async () => {
  const url = new URL('../public/models/humans/manifest.json', import.meta.url);
  const { variants } = JSON.parse(await readFile(url, 'utf8'));
  const versions = new Map(variants.map(asset => [asset.id, { asset, state: 'ready' }]));
  const sow = person('sow', 0, 3, {
    human: false, modelId: 'stageforge-steamboat-1928-sow', proceduralRadius: 0.3,
  });
  const minnie = person('minnie', 0.98, 3, {
    human: false, modelId: 'stageforge-steamboat-1928-minnie', proceduralRadius: 0.261,
  });
  for (const lod of ['near', 'far']) for (const x of [-4, 4]) {
    const result = select([sow, minnie], { camera: { x, y: 1, z: lod === 'near' ? 1 : -24 }, versions });
    assert.equal(result.promotions.get(sow.id)?.asset.lod, lod);
    assert.equal(result.promotions.get(minnie.id)?.asset.lod, lod);
    assert.ok(result.promotions.get(sow.id).radius + result.promotions.get(minnie.id).radius <= 0.98);
  }
  const closeMinnie = { ...minnie, x: 0.85, proceduralRadius: 0.3 };
  for (const x of [-4, 4]) {
    const tooClose = select([sow, closeMinnie], { camera: { x, y: 1, z: 1 }, versions });
    assert.equal(tooClose.promotions.size, 0);
    assert.deepEqual(tooClose.fallback, { clearance: 2 });
  }
  const moth = person('moth', 0, 3, { human: false, modelId: 'stageforge-moth-v1', proceduralRadius: 0.3 });
  const otherMoth = { ...moth, id: 'other-moth', x: 0.75 };
  const tooClose = select([moth, otherMoth], { versions });
  assert.equal(tooClose.promotions.size, 0);
  assert.deepEqual(tooClose.fallback, { clearance: 2 });
});

test('texture selection budgets unique mip chains, including resident atlases without occupants', () => {
  const versions = new Map([
    [far.id, { state: 'ready', asset: far, atlasKey: 'shared' }],
    [near.id, { state: 'ready', asset: near, atlasKey: 'near-only' }],
  ]);
  const candidates = [person('near', 0, 4), person('far', 0, 26)];
  const bytes = humanMipBytes(1024, 1024);
  const shared = select(candidates, { versions, textureLimit: bytes });
  assert.deepEqual([...shared.promotions.values()].map(({ asset }) => asset.lod), ['far', 'far']);
  assert.deepEqual([...shared.atlasKeys], ['shared']);
  const resident = select(candidates, { versions, textureLimit: bytes, residentAtlasBytes: new Map([['unused', bytes]]) });
  assert.deepEqual(resident.fallback, { budget: 2 });
  assert.equal(resident.promotions.size, 0);
  versions.set(near.id, { state: 'ready', asset: near, atlasKey: 'shared' });
  assert.equal(select(candidates, { versions, textureLimit: bytes }).promotions.get('near').asset.lod, 'near');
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

test('manifest bounds admit tall figures and centimetre-scale far decimation only', () => {
  const bounds = (floor, top = 2.6, x = 0.25) => ({ min: [-0.25, floor, -0.1], max: [x, top, 0.15] });
  assert.ok(parseHumanAsset(asset('near', { aabb: bounds(0) })));
  assert.ok(parseHumanAsset(asset('far', { aabb: bounds(0.01) })));
  assert.ok(parseHumanAsset(asset('far', { aabb: bounds(-0.01, 2.59) })));
  assert.equal(parseHumanAsset(asset('near', { aabb: bounds(0, 2.6001) })), null);
  assert.equal(parseHumanAsset(asset('near', { aabb: bounds(0, 2.6, 2.01) })), null);
  assert.equal(parseHumanAsset(asset('near', { aabb: bounds(0.001) })), null);
  assert.equal(parseHumanAsset(asset('far', { aabb: bounds(0.0101) })), null);
  assert.equal(parseHumanAsset(asset('far', { aabb: bounds(-0.0101, 2.58) })), null);
});

test('GLB binary validation rejects malformed headers and truncated chunks', () => {
  const { bytes, measured } = humanFixture();
  const changedWord = (offset, word) => {
    const copy = Buffer.from(bytes);
    copy.writeUInt32LE(word, offset);
    return copy;
  };
  const chunk = 20 + bytes.readUInt32LE(12);
  for (const broken of [
    changedWord(0, 0), changedWord(4, 1), changedWord(12, bytes.length),
    changedWord(chunk + 4, 0), bytes.subarray(0, chunk + 4), bytes.subarray(0, -1),
  ]) {
    assert.throws(() => inspectHumanGlb(broken, asset('far', { ...measured, byteLength: broken.length })),
      /violates the asset contract/);
  }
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
  const texture = new THREE.Texture({ width: 256, height: 256 });
  texture.colorSpace = THREE.SRGBColorSpace;
  const entry = asset('far', fixture);
  assert.throws(() => validateDecodedHuman(scene, entry, texture), /scene or texture/);
  material.map = texture;
  assert.equal(validateDecodedHuman(scene, entry, texture), mesh);
  texture.image = { width: 256, height: 2 };
  assert.throws(() => validateDecodedHuman(scene, entry, texture), /scene or texture/);
  texture.image = { width: 256, height: 256 };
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
      const bitmap = { width: 256, height: 256, closed: 0, close() { this.closed++; } };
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
  let group = new THREE.Group();
  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  const people = [{ ...person('first', 0, 3), phase: 0, rotY: 0 }];
  controller.setVenue(group, people, 0, clearance);
  for (let i = 0; i < 10; i++) {
    controller.setPolicy(true, null);
    for (let attempt = 0; attempt < 200 && Object.values(controller.diagnostics().versions).filter(
      status => status === 'ready' || status === 'invalid').length < 2; attempt++) {
      controller.evaluate(attempt * 250, new THREE.Vector3(0, 1, 0));
      await new Promise(resolve => attempt < 20 ? setImmediate(resolve) : setTimeout(resolve, 10));
    }
    assert.deepEqual(controller.diagnostics().fallback, { 'pending-frame': 1 });
    controller.evaluate(1000, new THREE.Vector3(0, 1, 0));

    assert.deepEqual(controller.diagnostics().versions, { [valid.id]: 'ready', [broken.id]: 'invalid' });
    assert.deepEqual(controller.diagnostics().promotions, [{ id: 'first', variant: valid.id, lod: 'far' }]);
    assert.equal(controller.diagnostics().textureBytes, humanMipBytes(256, 256));
    assert.equal(group.children.length, 1);
    const [mesh] = group.children;
    const dancer = crowdDancer('first', 3, 0, false);
    const danceAttribute = mesh.geometry.getAttribute('crowdDancer');
    assert.deepEqual([...danceAttribute.array.slice(0, 4)],
      [dancer.style, dancer.offsetMs, dancer.drive, dancer.variation].map(Math.fround));
    const rest = controller.matricesForTest();
    assert.deepEqual(rest[0].matrix.slice(12, 15), [0, 0, 3]);
    const matrixVersion = mesh.instanceMatrix.version;
    const danceVersion = danceAttribute.version;
    controller.evaluate(2000, new THREE.Vector3(0, 1, 0));
    assert.equal(mesh.instanceMatrix.version, matrixVersion);
    assert.equal(danceAttribute.version, danceVersion);
    assert.deepEqual(controller.matricesForTest(), rest);
    const resources = [mesh, mesh.geometry, mesh.material, mesh.material.map];
    const disposals = [0, 0, 0, 0];
    resources.forEach((resource, index) => resource.addEventListener('dispose', () => disposals[index]++));
    if (i < 5) controller.setPolicy(false, null);
    else if (i < 9) {
      const nextGroup = new THREE.Group();
      controller.setVenue(nextGroup, people, 0, clearance);
      assert.equal(nextGroup.children.length, 0);
      assert.equal(controller.diagnostics().manifest, 'loading');
      assert.equal(group.children.length, 0);
      group = nextGroup;
    } else controller.clearVenue();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(disposals, [1, 1, 1, 1]);
    assert.equal(bitmaps[i].closed, 1);
    assert.equal(group.children.length, 0);
  }
  assert.equal(errors.mock.callCount(), 10);
  assert.equal(bitmaps.length, 10);
});

test('standby diagnostics classify eligibility and an oversized manifest publishes no partial versions', async t => {
  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  const candidates = [
    person('seated', 2, 4, { seated: true }),
    person('robot', 4, 4, { human: false }),
    person('phone', 6, 4, { phone: true }),
    person('posed', 8, 4, { standing: false }),
  ].map(candidate => ({ ...candidate, phase: 0, rotY: 0 }));
  const excluded = { seated: 1, nonhuman: 1, phone: 1, pose: 1 };
  const group = new THREE.Group();
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  t.after(() => { delete globalThis.window; });
  let finish;
  const fetch = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
  const errors = t.mock.method(console, 'error', () => {});
  controller.setPolicy(true, null);
  controller.setVenue(group, candidates, 0, clearance);
  assert.deepEqual(controller.diagnostics().fallback, excluded);
  assert.equal(fetch.mock.callCount(), 0);
  controller.clearVenue();
  const mixed = [...candidates, { ...person('standing', 10, 4), phase: 0, rotY: 0 }];
  controller.setVenue(group, mixed, 0, clearance);
  controller.evaluate(0, new THREE.Vector3(0, 1, 0));
  assert.deepEqual(controller.diagnostics().fallback, { ...excluded, loading: 1 });
  finish(new Response(null, { status: 404 }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(controller.diagnostics().fallback, { ...excluded, 'asset-missing': 1 });
  controller.clearVenue();
  controller.setVenue(group, mixed, 0, clearance);
  finish(new Response(JSON.stringify({ variants: Array.from({ length: Math.ceil(MAX_HUMAN_DIRECTORY_BYTES / MAX_HUMAN_GLB_BYTES) },
    (_, index) => asset('far', {
      id: `one-p${index}-far`, file: `one-p${index}-far.glb`, poseId: `p${index}`, byteLength: MAX_HUMAN_GLB_BYTES,
    })) })));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(controller.diagnostics().fallback, { ...excluded, 'asset-invalid': 1 });
  assert.deepEqual(controller.diagnostics().versions, {});
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(errors.mock.callCount(), 2);
  controller.clearVenue();
});

test('a GLB failure refreshes fallback diagnostics before the next rendered frame', async t => {
  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  t.after(() => { controller.clearVenue(); delete globalThis.window; });
  t.mock.method(console, 'error', () => {});
  const requests = new Map();
  t.mock.method(globalThis, 'fetch', url => url.endsWith('manifest.json')
    ? Promise.resolve(new Response(JSON.stringify({ variants: [near, far] })))
    : new Promise(resolve => requests.set(new URL(url).pathname.split('/').at(-1), resolve)));
  const tick = () => new Promise(resolve => setImmediate(resolve));
  controller.setVenue(new THREE.Group(), [{ ...person('standing', 0, 3), phase: 0, rotY: 0 }], 0, clearance);
  controller.setPolicy(true, null);
  await tick();
  controller.evaluate(0, new THREE.Vector3(0, 1, 0));
  assert.deepEqual(controller.diagnostics().fallback, { loading: 1 });
  requests.get(near.file)(new Response(null, { status: 404 }));
  await tick();
  assert.equal(controller.diagnostics().versions[near.id], 'missing');
  assert.deepEqual(controller.diagnostics().fallback, { 'asset-missing': 1 });
});

test('detailed clearance respects standing floors, walls, rails and columns', () => {
  const group = new THREE.Group();
  const front = 5;
  for (const [venue, placements, expected] of [
    ['theatre', [person('ahead', 0, front + 1), person('rail', 0, front + 2.1)], ['ahead']],
    ['arena', [person('wing', 15, front + 1), person('rail', 0, front + 2.4)], ['wing']],
    ['festival', [person('wing', 15, front + 1), person('rail', 0, front + 2.4)], ['wing']],
    ['warehouse', [person('wing', 13, front + 1), person('rail', 0, front + 2.4)], ['wing']],
    ['club', [person('floor', 0, front + 3), person('foh', 0, front + 14)], ['floor']],
  ]) {
    const rig = { venue, stageWidth: 22, stageDepth: front * 2 };
    const bounds = computeVenueBounds(rig);
    if (venue === 'club') {
      placements.push(person('bar', -bounds.halfWidth + 1.35, front + 10),
        person('column', bounds.halfWidth - 2.6, front + 7),
        person('club-wall', bounds.halfWidth - 0.45, front + 4));
    } else if (venue !== 'festival') {
      placements.push(person('side-wall', bounds.halfWidth - 0.45, front + 6));
      if (venue === 'theatre') placements.push(person('rear-wall', 0, bounds.rearZ - 0.45));
    }
    let result;
    StageEngine.prototype.bindDetailedVenue.call({
      crowdBaseTransforms: placements.map(p => ({ ...p, placementId: p.id, pose: 'standing' })),
      detailedHumans: { setVenue(_group, people, seed, clearance) {
        result = select(people, { seed, clearance });
      } },
    }, group, rig);
    assert.deepEqual([...result.promotions.keys()], expected, venue);
  }
});

test('legacy scatter placements reach the same detailed admission and preserve phone slots', () => {
  const rig = { venue: 'arena', stageWidth: 22, stageDepth: 11 };
  const mats = createSharedMaterials({ tier: 'high' });
  const venue = buildVenueArchitecture(rig.venue, 0.015, mats, rig.stageWidth, rig.stageDepth);
  let result;
  StageEngine.prototype.bindDetailedVenue.call({
    crowdBaseTransforms: venue.crowdBaseTransforms,
    detailedHumans: { setVenue(_group, people, seed, clearance) {
      result = select(people, { seed, clearance });
    } },
  }, venue.group, rig);
  assert.ok(result.promotions.size > 0);
  assert.ok([...result.promotions.keys()].every(id => /^legacy-\d+$/.test(id)));

  const withPhones = buildVenueArchitecture(rig.venue, 0.025, mats, rig.stageWidth, rig.stageDepth);
  StageEngine.prototype.bindDetailedVenue.call({
    crowdBaseTransforms: withPhones.crowdBaseTransforms,
    detailedHumans: { setVenue(_group, people, seed, clearance) {
      result = select(people, { seed, clearance });
    } },
  }, withPhones.group, rig);
  assert.equal(result.fallback.phone, withPhones.phonesMesh.count);
  assert.equal(result.promotions.has('legacy-0'), false);
  assert.equal(withPhones.phonesMesh.instanceMatrix, withPhones.crowdMesh.instanceMatrix);
});

test('the last camera preset interpolation invalidates detailed LOD after moving', () => {
  const observations = [];
  const engine = {
    cameraLerpActive: true,
    camera: { position: new THREE.Vector3(0, 1, 0) },
    controls: { target: new THREE.Vector3(), update() {} },
    cameraTargetPos: new THREE.Vector3(0, 1, 25),
    cameraTargetLook: new THREE.Vector3(8, 0, 0),
    detailedHumans: { invalidate: () => observations.push(engine.camera.position.z) },
  };
  StageEngine.prototype.advancePreviewCamera.call(engine, 0.08, 0, 0.11);
  assert.equal(engine.cameraLerpActive, true);
  assert.deepEqual(observations, []);
  StageEngine.prototype.advancePreviewCamera.call(engine, 0.08, 0, 0.3);
  const elapsed = 0.11 + 0.3;
  assert.ok(Math.abs(engine.camera.position.z - 25 * (1 - Math.exp(-4.5 * elapsed))) < 1e-10);
  assert.ok(Math.abs(engine.controls.target.x - 8 * (1 - Math.exp(-4.5 * elapsed))) < 1e-10);
  assert.equal(engine.cameraLerpActive, true);
  assert.deepEqual(observations, []);
  for (let i = 0; i < 5 && engine.cameraLerpActive; i++) {
    StageEngine.prototype.advancePreviewCamera.call(engine, 0.08, 0, 0.3);
  }
  assert.equal(engine.cameraLerpActive, false);
  assert.deepEqual(observations, [engine.camera.position.z]);
  assert.ok(engine.camera.position.distanceTo(engine.cameraTargetPos) < 0.08);
});

test('verify:humans reports missing manifests and incomplete pairs and rejects synthetic GLBs', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'stageforge-human-verifier-'));
  try {
    for (const dir of ['scripts', 'src/data', 'assets-src/humans', 'public/models/humans']) {
      await mkdir(path.join(root, dir), { recursive: true });
    }
    for (const file of ['scripts/verify-humans.mjs', 'src/data/detailedCrowdModels.ts',
      'src/data/crowdCharacterIds.ts',
      'src/data/detailedHumanGlb.ts', 'assets-src/humans/modelled_parts.py', 'assets-src/humans/provenance.json',
      'assets-src/humans/variants.json', 'assets-src/humans/costumes.json', 'assets-src/humans/costume_parts.py',
      'assets-src/humans/rebuild-provenance.json', 'assets-src/humans/mouse.py']) {
      await cp(new URL(`../${file}`, import.meta.url), path.join(root, file));
    }
    const verify = message => assert.throws(
      () => execFileSync(process.execPath, ['scripts/verify-humans.mjs'], { cwd: root, stdio: 'pipe' }),
      error => error.status === 1 && error.stderr.toString().includes(message || 'Detailed human GLB assets not built'),
    );
    verify('');
    const dir = path.join(root, 'public/models/humans');
    const manifest = variants => writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ variants }));
    await manifest([]);
    verify('');
    const incomplete = Array.from({ length: 4 }, (_, index) =>
      asset('near', { id: `one-p${index}-near`, file: `one-p${index}-near.glb`, poseId: `p${index}` }));
    await manifest(incomplete);
    verify('');
    await manifest([...incomplete, ...incomplete.slice(0, 2).map(near => ({
      ...near, lod: 'far', id: near.id.replace('near', 'far'), file: near.file.replace('near', 'far'),
    }))]);
    verify('');
    const provenance = JSON.parse(await readFile(path.join(root, 'assets-src/humans/provenance.json'), 'utf8'));
    const shipped = new URL('../public/models/humans/', import.meta.url);
    const released = JSON.parse(await readFile(new URL('manifest.json', shipped), 'utf8')).variants;
    const synthetic = [];
    for (const { id, characterId, poseId, lod } of released) {
      const { bytes, measured } = humanFixture(undefined, lod === 'near' ? 1500 : 300);
      const entry = asset(lod, { ...measured, id, characterId, poseId, file: id + '.glb', sha256: await humanSha256(bytes) });
      assert.ok(inspectHumanGlb(bytes, entry));
      synthetic.push(entry);
      await writeFile(path.join(dir, entry.file), bytes);
    }
    const configPath = path.join(root, 'assets-src/humans/variants.json');
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    await writeFile(configPath, JSON.stringify({ ...config, poses: [...config.poses, config.poses[0]] }));
    verify('Duplicate configured detailed human variant');
    await writeFile(configPath, JSON.stringify(config));
    await manifest(Array(MAX_HUMAN_MANIFEST_ENTRIES + 1).fill(synthetic[0]));
    verify('Detailed human manifest exceeds the runtime entry cap');
    await manifest(synthetic);
    const evidencePath = path.join(root, 'assets-src/humans/provenance.json');
    await writeFile(evidencePath, JSON.stringify({ ...provenance, generation: undefined }));
    verify('Pinned MPFB provenance is incomplete');
    await writeFile(evidencePath, JSON.stringify({ ...provenance, modelled: {} }));
    verify('StageForge-modelled provenance is incomplete');
    await writeFile(evidencePath, JSON.stringify(provenance));
    verify('GLB lacks matching MPFB export provenance');
    verify('GLB lacks matching rebuild export provenance');
    const farWithNearAtlas = synthetic.find(entry => entry.lod === 'far');
    provenance.exports[farWithNearAtlas.id] = farWithNearAtlas.sha256;
    await writeFile(evidencePath, JSON.stringify(provenance));
    farWithNearAtlas.baseColorSize = [1024, 1024];
    await manifest(synthetic);
    verify('Invalid or repeated detailed human manifest entry');

    await cp(shipped, dir, { recursive: true });
    await cp(new URL('../assets-src/humans/provenance.json', import.meta.url), evidencePath);
    const rosterPath = path.join(root, 'assets-src/humans/costumes.json');
    const roster = JSON.parse(await readFile(rosterPath, 'utf8'));
    const headwear = config.characters.find(character => character.modelled?.some(piece => piece !== 'glasses'));
    await writeFile(rosterPath, JSON.stringify([{ ...roster[0], base: headwear.id }, ...roster.slice(1)]));
    verify('Costumes require known bases without modelled headwear');
    await writeFile(rosterPath, JSON.stringify(roster));
    const constants = path.join(root, 'src/data/detailedCrowdModels.ts');
    const source = await readFile(constants, 'utf8');
    await writeFile(constants, source.replace(/MAX_HUMAN_DIRECTORY_BYTES = \d+/, 'MAX_HUMAN_DIRECTORY_BYTES = 1'));
    verify('Detailed human directory exceeds 1 MiB');
    await writeFile(constants, source);

    const mousePath = path.join(root, 'assets-src/humans/mouse.py');
    const mouse = await readFile(mousePath, 'utf8');
    await writeFile(mousePath, mouse + '\n# changed input\n');
    verify('Crowd rebuild provenance is incomplete');
    await writeFile(mousePath, mouse);

    const rebuildPath = path.join(root, 'assets-src/humans/rebuild-provenance.json');
    const rebuild = JSON.parse(await readFile(rebuildPath, 'utf8'));
    await writeFile(rebuildPath, JSON.stringify({ ...rebuild, dedication: undefined }));
    verify('Crowd rebuild CC0 dedication is incomplete');
    const foxId = 'costume-stageforge-fox-v1';
    await writeFile(rebuildPath, JSON.stringify({
      ...rebuild, characters: {
        ...rebuild.characters,
        [foxId]: { ...rebuild.characters[foxId], source: { ...rebuild.characters[foxId].source, genTaskId: 'wrong' } },
      },
    }));
    verify('Crowd rebuild provenance is incomplete');
    const piglet = rebuild.characters['costume-stageforge-steamboat-1928-piglet-dark'];
    const originalBase = piglet.source.base;
    piglet.source.base = 'costume-stageforge-steamboat-1928-mickey-bare';
    await writeFile(rebuildPath, JSON.stringify(rebuild));
    verify('Crowd rebuild provenance is incomplete');
    piglet.source.base = originalBase;
    await writeFile(rebuildPath, JSON.stringify(rebuild));
    await manifest(released.map(entry => entry.characterId === foxId
      ? { ...entry, aabb: { ...entry.aabb, max: [entry.aabb.max[0], 1.55, entry.aabb.max[2]] } }
      : entry));
    verify('Costume height mismatch in costume-stageforge-fox-v1');

    // Changing both output hashes still fails if a derived texture loses its original Meshy label.
    const derived = released.find(entry => entry.id === 'costume-stageforge-steamboat-1928-piglet-dark-relaxed-far');
    const glb = await readFile(new URL(derived.file, shipped));
    const label = Buffer.from('meshy:AIGenerated="true"');
    const labelAt = glb.indexOf(label);
    assert.ok(labelAt >= 0);
    glb[labelAt] = 'M'.charCodeAt(0);
    derived.sha256 = await humanSha256(glb);
    await manifest(released);
    await writeFile(path.join(dir, derived.file), glb);
    rebuild.characters[derived.characterId].exports['relaxed-far'] = derived.sha256;
    await writeFile(rebuildPath, JSON.stringify(rebuild));
    verify(`Missing or mismatched Meshy texture label in ${derived.file}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('loader chooses resident atlases by crowd rank even when fetches finish in reverse order', async t => {
  const entries = [];
  const models = new Map();
  const placements = [];
  for (let variant = 0; variant < 6; variant++) {
    const id = Array.from({ length: 100 }, (_, index) => `person-${index}`)
      .find(id => Math.floor(humanRandom(0, 'variant', id) * 6) === variant);
    placements.push({ ...person(id, 0, 3 + variant * 2), phase: 0, rotY: 0 });
    for (const lod of ['near', 'far']) {
      const { bytes, measured } = humanFixture((_json, binary, png) => {
        binary[png + 30] = 2 * variant + Number(lod === 'near');
      }, lod === 'near' ? 1500 : 300);
      const model = asset(lod, {
        ...measured, id: `one-p${variant}-${lod}`, file: `one-p${variant}-${lod}.glb`,
        poseId: `p${variant}`, sha256: await humanSha256(bytes),
      });
      entries.push(model);
      models.set(model.file, bytes);
    }
  }
  const group = new THREE.Group();
  const textureLimit = 5 * humanMipBytes(1024, 1024) + 6 * humanMipBytes(256, 256);
  const controller = new DetailedHumans(() => {}, () => {}, () => {}, textureLimit);
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  Object.defineProperty(globalThis, 'createImageBitmap', {
    value: async blob => {
      const size = Buffer.from(await blob.arrayBuffer()).readUInt32BE(16);
      return { width: size, height: size, close() {} };
    }, configurable: true,
  });
  t.after(() => { delete globalThis.window; delete globalThis.createImageBitmap; });
  const errors = t.mock.method(console, 'error', () => {});
  const responses = new Map();
  t.mock.method(globalThis, 'fetch', async url => {
    const file = new URL(url).pathname.split('/').at(-1);
    if (file === 'manifest.json') return new Response(JSON.stringify({ variants: entries }));
    return new Promise(resolve => responses.set(file, resolve));
  });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  for (const order of [entries, entries.slice().reverse()]) {
    controller.setVenue(group, placements, 0, clearance);
    controller.setPolicy(true, null);
    await waitUntil(() => controller.diagnostics().manifest === 'ready');
    controller.evaluate(-250, new THREE.Vector3(0, 1, 0));
    assert.equal(responses.size, 12);
    for (const entry of order) {
      responses.get(entry.file)(new Response(models.get(entry.file)));
      await tick();
    }
    responses.clear();
    let frame = 0;
    await waitUntil(() => {
      controller.evaluate(frame++ * 250, new THREE.Vector3(0, 1, 0));
      return controller.diagnostics().promoted === placements.length &&
        !Object.values(controller.diagnostics().versions).includes('loading');
    });
    const state = controller.diagnostics();
    assert.equal(state.promoted, 6);
    assert.equal(state.draws, 6);
    assert.equal(state.textureBytes, textureLimit);
    assert.equal(state.warning, false);
    const selectCalls = t.mock.method(controller, 'select');
    controller.evaluate(25_000, new THREE.Vector3(0, 1, 0));
    controller.evaluate(25_250, new THREE.Vector3(0, 1, 0));
    assert.equal(controller.versions.get('one-p5-near').pending, undefined);
    assert.equal(selectCalls.mock.callCount(), 2);
    selectCalls.mock.restore();
    assert.equal(state.versions['one-p5-near'], 'unrequested');
    assert.deepEqual(state.promotions.map(promotion => promotion.lod), ['near', 'near', 'near', 'near', 'near', 'far']);
    controller.setPolicy(false, null);
    controller.clearVenue();
  }
  assert.equal(errors.mock.callCount(), 0);
});

async function waitUntil(condition, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('crowd downloads assigned far assets and waits for the camera to approach before fetching near', async t => {
  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  const requested = [];
  const otherAssets = Array.from({ length: 31 }, (_, index) => {
    const characterId = `unused-${index}`;
    return ['far', 'near'].map(lod => {
      const id = `${characterId}-relaxed-${lod}`;
      return asset(lod, { id, characterId, file: id + '.glb' });
    });
  }).flat();
  const id = Array.from({ length: 256 }, (_, i) => `person-${i}`)
    .find(id => humanRandom(0, 'variant', id) < 1 / 32);
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  t.after(() => { controller.clearVenue(); delete globalThis.window; });
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    const file = url.split('/').at(-1);
    if (file === 'manifest.json') return new Response(JSON.stringify({ variants: [near, far, ...otherAssets] }));
    requested.push(file);
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  controller.setVenue(new THREE.Group(), [{ ...person(id, 0, 3), phase: 0, rotY: 0 }], 0, clearance);
  controller.setPolicy(true, null);
  await waitUntil(() => controller.diagnostics().manifest === 'ready');
  controller.evaluate(0, new THREE.Vector3(0, 1, 25));
  assert.deepEqual(requested, [far.file]);
  controller.evaluate(250, new THREE.Vector3(0, 1, 3));
  controller.evaluate(500, new THREE.Vector3(0, 1, 3));
  assert.deepEqual(requested, [far.file, near.file]);
});

test('256-pixel far atlases validate and consume only their own mip bytes', () => {
  const { bytes, measured } = humanFixture((_json, binary, png) => {
    binary.writeUInt32BE(256, png + 16);
    binary.writeUInt32BE(256, png + 20);
  });
  const smallFar = asset('far', { ...measured, baseColorSize: [256, 256] });
  assert.deepEqual(parseHumanAsset(smallFar), smallFar);
  assert.equal(parseHumanAsset({ ...smallFar, baseColorSize: [1024, 1024] }), null);
  assert.equal(parseHumanAsset({ ...near, baseColorSize: smallFar.baseColorSize }), null);
  inspectHumanGlb(bytes, smallFar);
  assert.throws(() => inspectHumanGlb(bytes, { ...smallFar, baseColorSize: [1024, 1024] }));
  const versions = new Map([[far.id, { state: 'ready', asset: smallFar, atlasKey: 'far' }]]);
  assert.equal(select([person('distant', 0, 3)], {
    versions, textureLimit: humanMipBytes(256, 256),
  }).promotions.get('distant').asset, smallFar);
});

test('a completed far batch renders during concurrent and later near downloads', async t => {
  const { bytes, measured } = humanFixture();
  const validFar = asset('far', { ...measured, sha256: await humanSha256(bytes) });
  const controller = new DetailedHumans(() => {}, () => {}, () => {}, humanMipBytes(1024, 1024));
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  Object.defineProperty(globalThis, 'createImageBitmap', {
    value: async () => ({ width: 256, height: 256, close() {} }), configurable: true,
  });
  t.after(() => { controller.clearVenue(); delete globalThis.window; delete globalThis.createImageBitmap; });
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.endsWith('manifest.json')) return new Response(JSON.stringify({ variants: [near, validFar] }));
    if (url.endsWith(validFar.file)) return new Response(bytes);
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const group = new THREE.Group();
  const camera = new THREE.Vector3(0, 1, 3);
  for (const initialZ of [3, 25]) {
    controller.setVenue(group, [{ ...person('standing', 0, 3), phase: 0, rotY: 0 }], 0, clearance);
    controller.setPolicy(true, null);
    await waitUntil(() => controller.diagnostics().manifest === 'ready');
    controller.evaluate(0, new THREE.Vector3(0, 1, initialZ));
    await waitUntil(() => !controller.planningAtlases.far);
    assert.ok(controller.versions.get(validFar.id).pending);
    let step = 1;
    await waitUntil(() => {
      controller.evaluate(step++ * 250, camera);
      return controller.diagnostics().promoted > 0;
    });
    assert.equal(controller.diagnostics().versions[near.id], 'loading');
    assert.equal(controller.diagnostics().versions[validFar.id], 'ready');
    assert.equal(controller.diagnostics().promoted, 1);
    controller.clearVenue();
  }
});

test('a crowded manifest without assigned variants does not defer an affordable far decode', async t => {
  const controller = new DetailedHumans(() => {}, () => {}, () => {}, 2 * humanMipBytes(1024, 1024));
  const { bytes, measured } = humanFixture();
  const validFar = asset('far', { ...measured, sha256: await humanSha256(bytes) });
  const unused = Array.from({ length: 4 }, (_, index) => asset('near', {
    id: `unused-p${index}-near`, characterId: 'unused', poseId: `p${index}`, file: `unused-p${index}-near.glb`,
  }));
  const id = Array.from({ length: 100 }, (_, i) => `person-${i}`).find(id => humanRandom(0, 'variant', id) < 1 / 5);
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  Object.defineProperty(globalThis, 'createImageBitmap', {
    value: async () => ({ width: 256, height: 256, close() {} }), configurable: true,
  });
  t.after(() => { controller.clearVenue(); delete globalThis.window; delete globalThis.createImageBitmap; });
  t.mock.method(globalThis, 'fetch', async url => new Response(url.endsWith('manifest.json')
    ? JSON.stringify({ variants: [validFar, near, ...unused] }) : bytes));
  controller.setVenue(new THREE.Group(), [{ ...person(id, 0, 3), phase: 0, rotY: 0 }], 0, clearance);
  controller.setPolicy(true, null);
  await waitUntil(() => controller.diagnostics().manifest === 'ready');
  controller.evaluate(0, new THREE.Vector3(0, 1, 25));
  await waitUntil(() => controller.diagnostics().versions[validFar.id] !== 'loading');
  assert.equal(controller.diagnostics().versions[validFar.id], 'ready');
});

test('ranked admission releases individually affordable payloads rejected by clearance', () => {
  const controller = new DetailedHumans(() => {}, () => {}, () => {}, humanMipBytes(1024, 1024));
  const otherNear = asset('near', { id: 'two-relaxed-near', characterId: 'two', file: 'two-relaxed-near.glb' });
  const pending = { bytes: new Uint8Array(32), image: new Uint8Array(32), capacity: 1 };
  controller.cycle = new AbortController();
  controller.suppression = null;
  controller.manifest = 'ready';
  controller.variants = ['one-relaxed', 'two-relaxed'];
  controller.clearance = { ...clearance, ceiling: 1.5 };
  controller.people = [person('first', 0, 3), person('second', 4, 3)];
  controller.versions = new Map([near, otherNear].map(asset => [
    asset.id, { asset, state: 'unrequested', atlasKey: asset.id, pending },
  ]));
  controller.loadRankedAtlases(new THREE.Vector3());
  assert.ok([...controller.versions.values()].every(version => version.pending === undefined));
});

test('discarded atlas payloads are fetched again only when rank changes', async t => {
  const controller = new DetailedHumans(() => {}, () => {}, () => {}, humanMipBytes(1024, 1024));
  const otherNear = asset('near', { id: 'two-relaxed-near', characterId: 'two', file: 'two-relaxed-near.glb' });
  const pending = { bytes: new Uint8Array(32), image: new Uint8Array(32), capacity: 1 };
  const variants = ['one-relaxed', 'two-relaxed'];
  controller.cycle = new AbortController();
  controller.suppression = null;
  controller.manifest = 'ready';
  controller.variants = variants;
  controller.clearance = clearance;
  controller.people = variants.map((variant, index) => person(
    Array.from({ length: 30 }, (_, i) => `rank-${i}`).find(id =>
      Math.floor(2 * humanRandom(0, 'variant', id)) === index), index * 3, 4));
  controller.assignments = new Map(variants.map((id, index) => [id, [controller.people[index]]]));
  controller.versions = new Map([near, otherNear].map(asset => [
    asset.id, { asset, state: 'unrequested', atlasKey: asset.id, pending },
  ]));
  const prepare = t.mock.method(controller, 'prepareVersion', async () => {});
  const rank = t.mock.method(controller, 'select');
  const distant = new THREE.Vector3(0, 1, 30);
  controller.loadRankedAtlases(distant);
  controller.loadRankedAtlases(distant);
  assert.equal(rank.mock.callCount(), 1);
  assert.equal(prepare.mock.callCount(), 0);
  controller.loadRankedAtlases(new THREE.Vector3(0, 1, 4));
  assert.equal(prepare.mock.callCount(), 1);
  assert.equal(prepare.mock.calls[0].arguments[0].asset, near);
  assert.equal(prepare.mock.calls[0].arguments[1], 1);
});

test('the worldwide crowd ships 42 characters in two poses at both levels of detail', async () => {
  const read = async file => JSON.parse(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'));
  const config = await read('assets-src/humans/variants.json');
  const manifest = await read('public/models/humans/manifest.json');
  assert.equal(config.characters.length, 16);
  assert.equal(new Set(config.characters.map(character => character.id)).size, 16);
  assert.deepEqual(config.poses.map(pose => pose.id), ['relaxed', 'attentive']);
  assert.equal(manifest.variants.filter(asset => !asset.characterId.startsWith('costume-')).length, 168);
  assert.equal(Math.min(...config.characters.map(character => character.height)), 1.50);
  assert.equal(Math.max(...config.characters.map(character => character.height)), 1.97);
  assert.ok(config.characters.filter(character => character.macro.weight >= 0.65).length >= 4);
  const pieces = config.characters.flatMap(character => character.modelled ?? []);
  assert.deepEqual([...new Set(pieces)].sort(),
    ['beard', 'blade', 'cardigan-hem', 'dastar', 'glasses', 'head-wrap', 'hearing-aid', 'hijab', 'kippah', 'tunic']);
  assert.equal(pieces.filter(piece => piece === 'glasses').length, 2);
  assert.match(execFileSync(process.execPath, ['scripts/verify-humans.mjs'], { encoding: 'utf8' }),
    /Verified 126 pose pairs, 252 GLBs/);
  const rebuild = await read('assets-src/humans/rebuild-provenance.json');
  const mpfb = await read('assets-src/humans/provenance.json');
  assert.equal(Object.keys(rebuild.characters).length, 60);
  const retained = manifest.variants.filter(entry => !Object.hasOwn(rebuild.characters, entry.characterId));
  assert.deepEqual([...new Set(retained.map(entry => entry.characterId))], ['cropped-jacket', 'denim', 'hearing-aid']);
  assert.equal(retained.length, 12);
  assert.ok(retained.every(entry => mpfb.exports[entry.id] === entry.sha256));
});


test('every procedural nonhuman maps to its own verified standing costume pair', async () => {
  const { CROWD_MODEL_IDS, crowdModel } = await compiler.ssrLoadModule('/src/data/crowdModels.ts');
  const read = async file => JSON.parse(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'));
  const roster = await read('assets-src/humans/costumes.json');
  const manifest = await read('public/models/humans/manifest.json');
  const nonhuman = CROWD_MODEL_IDS.map(crowdModel).filter(model => model.family !== 'human');
  assert.deepEqual(roster.map(costume => costume.modelId).sort(), nonhuman.map(model => model.id).sort());
  for (const model of nonhuman) {
    const costume = roster.find(entry => entry.modelId === model.id);
    const { role, appearance, scene } = model.filmReference ?? {};
    assert.deepEqual(costume.sourceReference, role ? { role, appearance, scene } : { proceduralModelId: model.id });
    const key = `costume-${model.id}-relaxed`;
    const entries = manifest.variants.filter(asset => asset.characterId === `costume-${model.id}`);
    assert.deepEqual(entries.map(asset => `${asset.poseId}-${asset.lod}`).sort(),
      ['attentive-far', 'attentive-near', 'relaxed-far', 'relaxed-near']);
    if (/piglet|dock-bird/.test(model.id)) {
      assert.ok(entries.every(asset => asset.aabb.max[1] >= 1.50 && asset.aabb.max[1] <= 1.60));
    }
    const versions = new Map([...ready, ...entries.map(asset => [asset.id, { state: 'ready', asset }])]);
    const audience = [
      person('mascot', 3, 1, { human: false, modelId: model.id }),
      person('audience', -3, 1),
      person('unmapped', 7, 1, { human: false }),
    ];
    const result = select(audience, { versions });
    assert.equal(result.promotions.get('mascot')?.asset.id, key + '-near');
    assert.equal(result.promotions.get('audience')?.asset.id, near.id);
    assert.equal(result.fallback.nonhuman, 1);
    assert.equal(select(audience, { versions, suppression: 'tier' }).promotions.size, 0);
  }
});


test('a costume-only manifest warns when eligible people need the ordinary human pool', async t => {
  const root = new URL('../public/models/humans/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  const robot = { ...person('robot', 0, 4, { human: false, modelId: 'stageforge-robot-v1' }), phase: 0, rotY: 0 };
  const ordinary = { ...person('ordinary', 2, 4), phase: 0, rotY: 0 };
  const variants = manifest.variants.filter(entry => entry.characterId === 'costume-stageforge-robot-v1');
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ variants })));
  const errors = t.mock.method(console, 'error', () => {});
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  t.after(() => { delete globalThis.window; });

  for (const [people, warning] of [[[robot], false], [[robot, ordinary], true]]) {
    const controller = new DetailedHumans(() => {}, () => {}, () => {});
    t.after(() => controller.clearVenue());
    controller.setVenue(new THREE.Group(), people, 0, clearance);
    controller.setPolicy(true, null);
    for (let i = 0; i < 2000 && controller.diagnostics().manifest !== 'ready'; i++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(controller.diagnostics().manifest, 'ready');
    assert.equal(controller.diagnostics().warning, warning);
    assert.equal(controller.diagnostics().versions[variants[0].id], 'unrequested');
  }
  assert.equal(errors.mock.callCount(), 1);
  assert.match(errors.mock.calls[0].arguments[0], /ordinary human pool.*missing/);
});

test('procedural costume references export into a fresh directory', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'stageforge-costume-references-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const authoring = new URL('../assets-src/humans/', import.meta.url);
  for (const file of ['export_costume_references.mjs', 'costumes.json']) {
    await cp(new URL(file, authoring), path.join(root, file));
  }
  await symlink(path.resolve('node_modules'), path.join(root, 'node_modules'), 'junction');
  execFileSync(process.execPath, [path.join(root, 'export_costume_references.mjs')], { stdio: 'pipe' });
  const references = JSON.parse(await readFile(path.join(root, 'work/costume-references.json'), 'utf8'));
  const roster = JSON.parse(await readFile(new URL('costumes.json', authoring), 'utf8'));
  assert.deepEqual(Object.keys(references), roster.map(entry => `costume-${entry.modelId}`));
  assert.ok(Object.values(references).every(reference => reference.positions.length && reference.indices.length));
});

test('ukulele Minnie keeps a clearance radius close to plain Minnie', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/models/humans/manifest.json', import.meta.url), 'utf8'));
  for (const lod of ['near', 'far']) {
    const find = design => manifest.variants.find(entry =>
      entry.id === `costume-stageforge-steamboat-1928-${design}-relaxed-${lod}`);
    assert.ok(find('minnie-with-ukulele').maxXzRadiusM <= find('minnie').maxXzRadiusM + .02);
  }
});

test('a costume-only crowd lazily requests just the selected model and its needed LODs', async t => {
  const root = new URL('../public/models/humans/', import.meta.url);
  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  const robot = { ...person('robot', 0, 4, { human: false, modelId: 'stageforge-robot-v1' }), phase: 0, rotY: 0 };
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  t.after(() => { controller.clearVenue(); delete globalThis.window; });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const file = new URL(url).pathname.split('/').at(-1);
    requests.push(file);
    return new Response(await readFile(new URL(file, root)));
  });
  const bitmap = t.mock.fn(async blob => {
    const header = new DataView(await blob.slice(0, 24).arrayBuffer());
    return { width: header.getUint32(16), height: header.getUint32(20), close() {} };
  });
  Object.defineProperty(globalThis, 'createImageBitmap', { value: bitmap, configurable: true });
  t.after(() => { delete globalThis.createImageBitmap; });
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const until = async condition => {
    for (let i = 0; i < 2000 && !condition(); i++) await turn();
    assert.ok(condition());
  };
  const key = 'costume-stageforge-robot-v1-relaxed';
  controller.setVenue(new THREE.Group(), [robot], 0, clearance);
  controller.setPolicy(true, null);
  await until(() => controller.diagnostics().manifest === 'ready');
  const distant = new THREE.Vector3(0, 1, 34);
  controller.evaluate(0, distant);
  await until(() => controller.diagnostics().versions[key + '-far'] === 'ready');
  controller.evaluate(250, distant);
  assert.deepEqual(controller.diagnostics().promotions, [{ id: 'robot', variant: key + '-far', lod: 'far' }]);
  assert.deepEqual(requests, ['manifest.json', key + '-far.glb']);
  const nearby = new THREE.Vector3(0, 1, 0);
  controller.evaluate(500, nearby);
  await until(() => controller.diagnostics().versions[key + '-near'] === 'ready');
  controller.evaluate(750, nearby);
  assert.deepEqual(controller.diagnostics().promotions, [{ id: 'robot', variant: key + '-near', lod: 'near' }]);
  assert.deepEqual(requests, ['manifest.json', key + '-far.glb', key + '-near.glb']);
  assert.equal(bitmap.mock.callCount(), 2);
});

test('performer admission checks real geometry and the bundled human caps without a manifest', async () => {
  const shipped = await readFile(new URL('../public/models/humans/button-up-relaxed-near.glb', import.meta.url));
  assert.ok(inspectHumanGlb(shipped).imageBytes.length);
  assert.throws(() => inspectHumanGlb(new Uint8Array(3 * 1024 * 1024 + 1)));
  assert.throws(() => inspectHumanGlb(humanFixture(undefined, 3501).bytes));
  assert.throws(() => inspectHumanGlb(humanFixture(undefined, 1500, 2048).bytes));

  const changes = [
    doc => doc.meshes.push(doc.meshes[0]),
    doc => doc.materials.push(doc.materials[0]),
    doc => { doc.images[0].uri = 'https://invalid.example/atlas.png'; },
    doc => { doc.buffers[0].uri = 'https://invalid.example/figure.bin'; },
    doc => { doc.nodes[0].scale = [1, 0.2, 1]; },
    (doc, binary) => {
      binary.writeFloatLE(0.75, 28);
      doc.accessors[0].max[1] = 0.75;
    },
    (_doc, binary) => { binary.writeFloatLE(0.75, 28); },
  ];
  for (const change of changes) {
    assert.throws(() => inspectHumanGlb(humanFixture(change).bytes), /violates the asset contract/);
  }
});

test('refreshing missing and pending custom audience GLBs preserves a ready built-in mesh and shared atlas', async t => {
  const { bytes, measured } = humanFixture();
  const pendingDigest = await humanSha256(bytes);
  const missingBytes = humanFixture(doc => { doc.asset.generator = 'second fixture'; }).bytes;
  const missingDigest = await humanSha256(missingBytes);
  const builtIn = asset('far', { ...measured, sha256: pendingDigest });
  const fetch = t.mock.method(globalThis, 'fetch', async url => new Response(url.endsWith('manifest.json')
    ? JSON.stringify({ variants: [builtIn] }) : bytes));
  const errors = t.mock.method(console, 'error', () => {});
  const bitmap = { width: 256, height: 256, close: t.mock.fn() };
  const decode = t.mock.fn(async () => bitmap);
  Object.defineProperty(globalThis, 'createImageBitmap', { value: decode, configurable: true });
  Object.defineProperty(globalThis, 'window', { value: { location: { href: 'https://example.invalid/' } }, configurable: true });
  const unbind = t.mock.fn();
  const controller = new DetailedHumans(() => {}, unbind, () => {});
  t.after(() => {
    controller.clearVenue();
    delete globalThis.window;
    delete globalThis.createImageBitmap;
  });

  let deliverOld;
  const pending = new Promise(resolve => { deliverOld = resolve; });
  let resolve = digest => digest === pendingDigest ? pending : undefined;
  const group = new THREE.Group();
  controller.setVenue(group, [
    person('built-in', 0, 4, { rotY: 0 }),
    person('pending', 2, 4, { rotY: 0, customPerson: { assetSha256: '1'.repeat(64), farAssetSha256: pendingDigest } }),
    person('missing', -2, 4, { rotY: 0, customPerson: { assetSha256: '2'.repeat(64), farAssetSha256: missingDigest } }),
  ], 0, clearance, 0, digest => resolve(digest));
  controller.setPolicy(true, null);
  const camera = new THREE.Vector3(0, 1, -20);
  let now = 0;
  const evaluate = () => controller.evaluate(now += 250, camera);
  const waitFor = async predicate => {
    for (let attempt = 0; attempt < 200 && !predicate(); attempt++) {
      evaluate();
      await new Promise(resolve => attempt < 20 ? setImmediate(resolve) : setTimeout(resolve, 10));
    }
    assert.ok(predicate());
    evaluate();
  };
  const active = () => controller.diagnostics();
  await waitFor(() => active().versions[builtIn.id] === 'ready' && active().warning);
  assert.equal(errors.mock.callCount(), 1);
  assert.ok(Object.values(active().versions).includes('loading'));
  const [builtInMesh] = group.children;
  assert.equal(builtInMesh.visible, true);
  const atlas = builtInMesh.material.map;

  resolve = digest => digest === pendingDigest ? bytes : missingBytes;
  controller.refreshCustomAssets();
  assert.equal(group.children[0], builtInMesh);
  assert.equal(builtInMesh.visible, true);
  await waitFor(() => active().promotions.length === 3);

  deliverOld(undefined);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(active().warning, false);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(decode.mock.callCount(), 1);
  assert.equal(bitmap.close.mock.callCount(), 0);
  assert.equal(unbind.mock.callCount(), 0);
  assert.equal(group.children[0], builtInMesh);
  assert.equal(group.children.length, 3);
  assert.ok(group.children.every(mesh => mesh.material.map === atlas));
  assert.equal(active().textureBytes, humanMipBytes(256, 256));
});

test('custom audience LODs enforce far caps and discard pending bytes on XR entry', async t => {
  const root = new URL('../public/models/humans/', import.meta.url);
  const near = new Uint8Array(await readFile(new URL('button-up-relaxed-near.glb', root)));
  const far = new Uint8Array(await readFile(new URL('button-up-relaxed-far.glb', root)));
  assert.ok(inspectHumanGlb(far, undefined, 'far').geometry.triangles <= 700);
  assert.throws(() => inspectHumanGlb(near, undefined, 'far'));
  assert.throws(() => inspectHumanGlb(humanFixture(undefined, 701, 256).bytes, undefined, 'far'));
  assert.throws(() => inspectHumanGlb(humanFixture(undefined, 700, 512).bytes, undefined, 'far'));

  const controller = new DetailedHumans(() => {}, () => {}, () => {});
  t.after(() => controller.clearVenue());
  const bitmap = t.mock.fn(async () => { throw new Error('Unexpected decode'); });
  Object.defineProperty(globalThis, 'createImageBitmap', { value: bitmap, configurable: true });
  t.after(() => { delete globalThis.createImageBitmap; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
  let deliver;
  const pending = new Promise(resolve => { deliver = resolve; });
  const digest = await humanSha256(near);
  const spectator = { ...person('guest', 0, 4), rotY: 1, customPerson: { assetSha256: digest } };
  const resolve = t.mock.fn(() => pending);
  const group = new THREE.Group();
  controller.setVenue(group, [spectator, { ...spectator, id: 'guest-2', x: 2 }], 0, clearance, 0, resolve);
  controller.setPolicy(true, null);
  controller.evaluate(0, new THREE.Vector3(0, 1, 40));
  assert.equal(resolve.mock.callCount(), 0);
  controller.evaluate(250, new THREE.Vector3(0, 1, 4));
  assert.equal(resolve.mock.callCount(), 1);
  assert.equal(resolve.mock.calls[0].arguments[0], digest);
  controller.refreshCustomAssets();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(resolve.mock.callCount(), 2);
  controller.setPolicy(true, 'xr');
  deliver(near);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bitmap.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(group.children, []);
  assert.deepEqual(controller.diagnostics().versions, {});
  assert.deepEqual(controller.diagnostics().fallback, { xr: 2 });
});
