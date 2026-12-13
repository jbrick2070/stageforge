import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const load = path => server.ssrLoadModule('/src/' + path + '.ts');
const { GearModels, fitGearGeometry, validateGearGlb } = await load('engine/gearModels');
const { StageEngine } = await load('engine/StageEngine');
const { FixtureModelCache, MODEL_SPECS } = await load('engine/fixtureModels');
const { createPreviewFlashState } = await load('engine/previewFlash');
const { createAudioModulationState } = await load('engine/audioModulation');
const { resolveMovingFixtureOptics } = await load('data/fixtureOptics');
const { RIG_TEMPLATES } = await load('data/presets');
const { exportStageGlb } = await load('engine/stageGlb');
const { exportMvr } = await load('interchange/mvr/exportMvr');
const { BATCH_HIDDEN_LAYER } = await load('engine/renderBatcher');
const { attachHeightHazeHook, createHeightHazeUniforms, detachHeightHazeHook, HEIGHT_HAZE_HOOK_ID } = await load('engine/heightHaze');
const { hasShaderHook } = await load('engine/shaderHookRegistry');
const { classifyHeroShadowMesh } = await load('engine/heroShadows');
const hiddenLayer = 2 ** BATCH_HIDDEN_LAYER;

const settle = () => new Promise(resolve => setImmediate(resolve));
const material = new THREE.MeshStandardMaterial();
const mats = { hardwareBody: material, hardwareGlass: material };
const fixtureContext = {
  modelCache: new FixtureModelCache('low'),
  mats,
  renderTier: 'low',
  opticsDirector: { isGoboActive: () => false, resolveWidestAerialCutoffSlopeSync: () => null },
  beamDecks: { uDeckRects: { value: [] } },
  previewFlashState: createPreviewFlashState(),
  audioModState: createAudioModulationState(),
};

function fixture(id, isFloor) {
  const type = MODEL_SPECS[id]?.family === 'moving-wash' ? 'wash' : 'beam';
  const hardwareType = isFloor ? 'floor_beam' : type;
  return StageEngine.prototype.createMovingFixture.call(fixtureContext, type, hardwareType, isFloor,
    0, 0, 1, 1, 16, null, resolveMovingFixtureOptics({ type: hardwareType, catalogId: id }), id);
}

function fakeHousing() {
  return new THREE.Mesh(new THREE.BoxGeometry(2, 2, 4), new THREE.MeshStandardMaterial({ map: new THREE.Texture() }));
}

test('all 14 unchanged GLBs meet their declared budgets and retain Meshy texture labels', async () => {
  const records = JSON.parse(await readFile(new URL('../assets-src/gear/provenance.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(records).length, 14);
  for (const [file, provenance] of Object.entries(records)) {
    const bytes = await readFile(new URL('../public/models/gear/' + file + '.glb', import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), provenance.glbSha256);
    const stats = validateGearGlb(bytes, file.slice(5));
    assert.equal(stats.meshes, 1);
    assert.equal(stats.materials, 1);
    const jsonLength = bytes.readUInt32LE(12);
    const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength));
    for (const image of gltf.images) {
      const { byteOffset = 0, byteLength } = gltf.bufferViews[image.bufferView];
      const start = 28 + jsonLength + byteOffset;
      assert.ok(bytes.subarray(start, start + byteLength).includes('meshy:AIGenerated="true"'), file);
    }
    assert.throws(() => validateGearGlb(bytes.subarray(0, -1), file.slice(5)));
    if (stats.triangles > 300) assert.throws(() => validateGearGlb(bytes, 'fx-yoke-slim'), /Invalid gear/);
  }
});

test('housing fit uses fixture dimensions and leaves the emission face in front of the housing', () => {
  const source = new THREE.BoxGeometry(2, 3, 4);
  for (const isFloor of [false, true]) {
    const { gear } = fixture('robe-megapointe', isFloor);
    const { parts } = gear;
    const direction = isFloor ? 1 : -1;
    const base = fitGearGeometry(source, 'base', gear);
    const yoke = fitGearGeometry(source, 'yoke', gear);
    const head = fitGearGeometry(source, 'head', gear);
    const [baseW, baseH, baseD] = base.boundingBox.getSize(new THREE.Vector3()).toArray();
    for (const [actual, expected] of [[baseW, parts.spec.base.w], [baseH, parts.spec.base.h], [baseD, parts.spec.base.d]]) {
      assert.ok(Math.abs(actual - expected) < 1e-6);
    }
    assert.ok(Math.abs((isFloor ? yoke.boundingBox.max.y : -yoke.boundingBox.min.y) -
      Math.max(parts.headY + 0.02, parts.spec.yoke.armH)) < 1e-6);
    assert.ok(Math.abs((isFloor ? head.boundingBox.max.y : -head.boundingBox.min.y) -
      (parts.lensOffsetY - 0.008)) < 1e-6);
    assert.equal(direction * (parts.yokeY + parts.headY), direction * parts.spec.pivotY);
    for (const geo of [base, yoke, head]) geo.dispose();
  }
  source.dispose();
});

function opticsPose(fixture) {
  fixture.root.updateMatrixWorld(true);
  const position = object => object.getWorldPosition(new THREE.Vector3()).toArray();
  return {
    yoke: position(fixture.yoke), pivot: position(fixture.head),
    lens: position(fixture.head.getObjectByName('Optical lens')),
    beam: fixture.beamMesh.localToWorld(new THREE.Vector3(0, (fixture.isFloor ? 1 : -1) * fixture.lensOffsetY, 0)).toArray(),
  };
}

test('every moving fixture keeps the exact lens, aperture and pan/tilt pivots after a housing swap', async () => {
  const ids = Object.values(MODEL_SPECS).filter(spec => spec.motion !== 'fixed').map(spec => spec.id);
  const fixtures = [false, true].flatMap(mount => [...ids, undefined].map(id => fixture(id, mount)));
  for (const fixture of fixtures) {
    fixture.root.position.set(1, 2, -3);
    fixture.yoke.rotation.y = 0.73;
    fixture.head.rotation.x = -0.53;
  }
  const before = fixtures.map(opticsPose);
  const gear = new GearModels(change => change(), async () => fakeHousing());
  gear.setTargets(fixtures.map(fixture => fixture.gear));
  await settle();
  assert.ok(gear.housingCount > 0);
  for (const fixture of fixtures.filter(fixture => fixture.gear.parts.spec.motion === 'pan-tilt')) {
    assert.equal(fixture.gear.head.layers.mask, hiddenLayer, fixture.gear.parts.spec.id);
  }
  assert.deepEqual(fixtures.map(opticsPose), before);
  gear.dispose(true);
  assert.deepEqual(fixtures.map(opticsPose), before);
});

test('missing assets preserve their originals and late canceled loads dispose their results', async () => {
  const { gear: target } = fixture('claypaky-sharpy', false);
  let finishHead;
  let lateDisposals = 0;
  const late = fakeHousing();
  for (const resource of [late.geometry, late.material, late.material.map]) {
    resource.addEventListener('dispose', () => lateDisposals++);
  }
  const gear = new GearModels(change => change(), async (id, signal) => {
    if (id.includes('head')) return new Promise(resolve => {
      finishHead = () => {
        assert.equal(signal.aborted, true);
        resolve(late);
      };
    });
    throw new Error('missing asset');
  });
  gear.setTargets([target]);
  assert.equal(target.head.layers.mask, 1);
  gear.dispose(true);
  finishHead();
  await settle();
  assert.equal(lateDisposals, 3);
  assert.equal(gear.housingCount, 0);
  assert.equal(target.head.layers.mask, 1);

  let yokeAttempts = 0;
  const partial = new GearModels(change => change(), async id => {
    if (id.includes('yoke') && ++yokeAttempts === 1) throw new Error('missing asset');
    return fakeHousing();
  });
  partial.setTargets([target]);
  await settle();
  assert.equal(target.yoke.layers.mask, 1);
  assert.equal(target.base.layers.mask, hiddenLayer);
  assert.equal(target.head.layers.mask, hiddenLayer);
  partial.clearTargets();
  partial.setTargets([target]);
  await settle();
  assert.equal(target.yoke.layers.mask, hiddenLayer);
  assert.equal(yokeAttempts, 2);
  partial.dispose(true);
  assert.equal(target.head.layers.mask, 1);
});

test('loaded housings preserve hardware picking, height haze and shadow classification', async () => {
  const { gear: target, root } = fixture('claypaky-sharpy', false);
  const gear = new GearModels(change => change(), async () => fakeHousing());
  const uniforms = createHeightHazeUniforms();
  attachHeightHazeHook(target.base.material, uniforms);
  try {
    gear.setTargets([target]);
    await settle();
    root.updateMatrixWorld(true);
    const pick = new THREE.Raycaster(new THREE.Vector3(0, -0.06, 2), new THREE.Vector3(0, 0, -1));
    pick.layers.enable(BATCH_HIDDEN_LAYER);
    assert.equal(pick.intersectObject(target.base, false)[0].object, target.base);

    const preview = root.children.find(child => child.name === target.base.name && child !== target.base);
    assert.ok(hasShaderHook(preview.material, HEIGHT_HAZE_HOOK_ID));
    assert.deepEqual(classifyHeroShadowMesh(preview, false, false), { eligible: true, cast: false, receive: true });
    preview.name = 'Batch: ' + preview.name;
    assert.equal(classifyHeroShadowMesh(preview, false, false).cast, false);

    detachHeightHazeHook(target.base.material);
    preview.material.onBeforeRender();
    assert.ok(!hasShaderHook(preview.material, HEIGHT_HAZE_HOOK_ID));
    attachHeightHazeHook(target.base.material, uniforms);
    preview.material.onBeforeRender();
    assert.ok(hasShaderHook(preview.material, HEIGHT_HAZE_HOOK_ID));

    gear.setTargets([target]);
    await settle();
    assert.equal(gear.housingCount, 4);
  } finally {
    detachHeightHazeHook(target.base.material);
    gear.dispose(true);
  }
  assert.equal(target.base.layers.mask, 1);
});

test('GLB and MVR output bytes stay identical with loaded preview housings', async () => {
  const rig = RIG_TEMPLATES.arena_mainstage;
  const { gear: target, root } = fixture('robe-megapointe', false);
  const priorReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      void blob.arrayBuffer().then(result => {
        this.result = result;
        this.onloadend();
      });
    }
  };
  const gear = new GearModels(change => change(), async () => fakeHousing());
  try {
    // Spotlight temporarily points the fixture away from its last committed pose.
    const yoke = target.yoke.parent;
    const head = target.head.parent;
    yoke.rotation.y = -0.6;
    head.rotation.x = 0.8;
    const focus = { yoke, head, currentPan: 0.4, currentTilt: -0.3 };
    const glb = async () => new Uint8Array(await (await exportStageGlb(rig, [root], mats, undefined, focus)).arrayBuffer());
    const beforeGlb = await glb();
    yoke.rotation.y = focus.currentPan;
    head.rotation.x = focus.currentTilt;
    assert.deepEqual(new Uint8Array(await (await exportStageGlb(rig, [root], mats)).arrayBuffer()), beforeGlb);
    yoke.rotation.y = -0.6;
    head.rotation.x = 0.8;
    const beforeMvr = exportMvr(rig);
    gear.setTargets([target]);
    await settle();
    assert.equal(gear.housingCount, 4);
    assert.deepEqual(await glb(), beforeGlb);
    assert.deepEqual(exportMvr(rig), beforeMvr);
    assert.equal(yoke.rotation.y, -0.6);
    assert.equal(head.rotation.x, 0.8);
  } finally {
    gear.dispose(true);
    globalThis.FileReader = priorReader;
  }
});
