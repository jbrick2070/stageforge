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
const { GearModels, fitGearGeometry, fixtureLensCells, validateGearGlb } = await load('engine/gearModels');
const { StageEngine } = await load('engine/StageEngine');
const { FixtureModelCache, MODEL_SPECS } = await load('engine/fixtureModels');
const { createPreviewFlashState } = await load('engine/previewFlash');
const { createAudioModulationState } = await load('engine/audioModulation');
const { resolveMovingFixtureOptics } = await load('data/fixtureOptics');
const { RIG_TEMPLATES } = await load('data/presets');
const { exportStageGlb } = await load('engine/stageGlb');
const { exportMvr } = await load('interchange/mvr/exportMvr');
const { BATCH_HIDDEN_LAYER, RenderBatcher } = await load('engine/renderBatcher');
const { attachHeightHazeHook, createHeightHazeUniforms, detachHeightHazeHook, HEIGHT_HAZE_HOOK_ID } = await load('engine/heightHaze');
const { hasShaderHook } = await load('engine/shaderHookRegistry');
const { classifyHeroShadowMesh } = await load('engine/heroShadows');
const { withExportRole } = await load('engine/exportRole');
const { createSharedMaterials, createLineArray, createAuthoredLineArray, createSubwoofer,
  createChainHoistUnit, createDjBooth, buildVenueArchitecture, createMonitorWedge } = await load('engine/geometryBuilders');
const { buildScenicPiece } = await load('engine/scenicProps');
const { createLagoonVenueSystem } = await load('spectacle/venue/lagoonVenue');
const { buildLagoonNocturneShow } = await load('spectacle/shows/lagoonNocturne/lagoonShow');
const { SPEAKER_PROFILES } = await load('data/speakerProfiles');
const { AUDIENCE_FRONT_RAILS } = await load('data/venueBounds');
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

test('all 50 unchanged GLBs meet their declared budgets and retain Meshy texture labels', async () => {
  const records = JSON.parse(await readFile(new URL('../assets-src/gear/provenance.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(records).length, 50);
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

test('gear texture admission enforces the default and castle limits below the general GLB limit', async () => {
  for (const [id, oversizedWidth] of [['tentacle', 1024], ['castle', 1025]]) {
    const bytes = await readFile(new URL('../public/models/gear/prop-' + id + '.glb', import.meta.url));
    const jsonLength = bytes.readUInt32LE(12);
    const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength));
    const image = gltf.images[0];
    assert.equal(image.mimeType, 'image/png');
    const view = gltf.bufferViews[image.bufferView];
    // Only the PNG header dimensions are used to calculate decoded texture admission.
    bytes.writeUInt32BE(oversizedWidth, 28 + jsonLength + (view.byteOffset ?? 0) + 16);
    assert.throws(() => validateGearGlb(bytes, id), /Invalid gear housing mesh/);
  }
});

test('the Studio replaces the single glow disc with 7 or 19 tightly packed physical lenses', async () => {
  const ids = new Map([
    ['robe-spiider', 19], ['martin-mac-aura-xb', 19], ['robe-ledbeam-150', 7],
    ['chauvet-rogue-r1-beamwash', 7], ['martin-mac-aura-xip', 7],
  ]);
  const fixtures = [...ids].flatMap(([id]) => [fixture(id, false), fixture(id, true)]);
  const gear = new GearModels(change => change(), async () => { throw new Error('offline'); });
  gear.setFixtures(fixtures, new THREE.Group());
  await settle();

  for (const { gear: { parts }, head, localCells } of fixtures) {
    const count = ids.get(parts.spec.id);
    const radius = parts.lensShape.radius;
    const cells = fixtureLensCells(parts.spec, radius, localCells);
    assert.equal(cells.length, count);
    assert.equal(cells.filter(cell => cell.x === 0 && cell.y === 0).length, 1);
    assert.ok(cells.every(cell => Math.hypot(cell.x, cell.y) + cell.radius <= radius));
    for (const [index, a] of cells.entries()) for (const b of cells.slice(index + 1)) {
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.radius + b.radius);
    }
    const [original, preview] = head.children.filter(child => child.name === 'Optical lens');
    assert.equal(original.layers.mask, hiddenLayer);
    assert.equal(preview.geometry.index.count, count * 8 * 3);
    assert.equal(preview.material, original.material);
    assert.deepEqual(preview.matrix.elements, original.matrix.elements);
    const positions = preview.geometry.getAttribute('position');
    const emitters = localCells.filter(cell => cell.group === 'beam');
    assert.ok(!emitters.length || emitters.length === count);
    for (const [index, cell] of emitters.entries()) {
      // Each eight-segment circle has a centre vertex followed by nine rim vertices.
      const centre = new THREE.Vector3().fromBufferAttribute(positions, index * 10).applyMatrix4(preview.matrix);
      assert.ok(Math.abs(centre.x - cell.localX) < 1e-6, parts.spec.id);
      assert.ok(Math.abs(centre.z - cell.localY) < 1e-6, parts.spec.id);
    }
  }
  gear.dispose(true);
  for (const { head } of fixtures) {
    const lenses = head.children.filter(child => child.name === 'Optical lens');
    assert.equal(lenses.length, 1);
    assert.equal(lenses[0].layers.mask, 1);
  }
});

test('a static-only rig chooses named and family housings, preserving procedural mounts and optical poses', async () => {
  const create = StageEngine.prototype;
  const jdc1 = create.createStrobeBar.call(fixtureContext, 0, 'glp-jdc1').mesh;
  const molefay = create.createBlinderBank.call(fixtureContext, 'mole-richardson-molefay-4lite').group;
  const co2 = create.createCo2JetUnit.call(fixtureContext, 'magicfx-co2jet-ii');
  const genericFogger = create.createSmokeMachineUnit.call(fixtureContext);
  const floorLaser = new THREE.Group();
  const laserParts = fixtureContext.modelCache.getStatic('floor_laser', 'kvant-spectrum', true);
  const chassis = withExportRole(new THREE.Mesh(laserParts.bodyGeo, material), 'stage');
  chassis.name = 'Laser chassis';
  floorLaser.add(chassis);
  const root = new THREE.Group();
  const rows = [
    [jdc1, 'strobe', 'glp-jdc1', 'fx-jdc1'],
    [molefay, 'blinder', 'mole-richardson-molefay-4lite', 'fx-molefay'],
    [co2, 'co2', 'magicfx-co2jet-ii', 'fx-co2'],
    [genericFogger, 'smoke', undefined, 'fogger'],
    [floorLaser, 'floor_laser', 'kvant-spectrum', 'fx-laser-big'],
  ];
  const originals = rows.map(([group, kind, catalogId], i) => {
    group.userData = { ...group.userData, kind, catalogId, unitId: String(i) };
    root.add(group);
    return group.children[0];
  });
  const optics = [jdc1, molefay].flatMap(group => group.children.slice(1));
  const poses = optics.map(mesh => mesh.position.toArray());
  const requested = [];
  const gear = new GearModels(change => change(), async id => {
    requested.push(id);
    return fakeHousing();
  });
  gear.setFixtures([], root);
  await settle();
  assert.deepEqual(requested, rows.map(row => row[3]));
  assert.equal(gear.housingCount, 5);
  assert.ok(originals.every(body => body.layers.mask === hiddenLayer));
  assert.deepEqual(optics.map(mesh => mesh.position.toArray()), poses);
  for (const group of [jdc1, molefay]) {
    const box = group.children.at(-1).geometry.boundingBox;
    assert.ok(Math.abs(box.max.y - group.userData.mountOffsetY) < 1e-6);
    assert.ok(box.max.z < Math.min(...group.children.slice(2, -1).map(lens => lens.position.z)));
    for (const lens of group.children.slice(1, -1)) {
      lens.geometry.computeBoundingBox();
      const faceBox = lens.geometry.boundingBox.clone().translate(lens.position);
      assert.ok(box.min.x <= faceBox.min.x && box.max.x >= faceBox.max.x, lens.name);
      assert.ok(box.min.y <= faceBox.min.y && box.max.y >= faceBox.max.y, lens.name);
    }
  }
  const stockCO2 = co2.children.at(-1).geometry.boundingBox;
  assert.ok(Math.abs(stockCO2.min.y) < 1e-6);
  assert.ok(Math.abs(stockCO2.max.y - 0.38) < 1e-6);
  assert.ok(Math.abs(stockCO2.max.x - stockCO2.min.x - 0.29) < 1e-6);
  const stockLaser = floorLaser.children.at(-1).geometry.boundingBox;
  assert.ok(Math.abs(stockLaser.min.y + laserParts.spec.base.h / 2 + 0.02) < 1e-6);
  gear.dispose(true);
  assert.ok(originals.every(body => body.layers.mask === 1));
});

test('PARs and battens fit their assemblies and restore the original parts after disposal', async () => {
  const pars = ['chauvet-colorado-1-quad-zoom', 'etc-colorsource-par'].flatMap(id =>
    [false, true].map(floor => {
      const unit = fixture(id, floor);
      unit.root.userData.catalogId = id;
      return unit;
    }));
  const bar = fixture('glp-impression-x4-bar-20', false);
  const units = [...pars, bar];
  bar.root.userData.catalogId = 'glp-impression-x4-bar-20';
  const requested = [];
  const gear = new GearModels(change => change(), async id => {
    requested.push(id);
    return fakeHousing();
  });
  const before = units.map(opticsPose);
  gear.setTargets(units.map(unit => unit.gear));
  await settle();
  assert.deepEqual(requested, ['fx-par-can', 'fx-par-source', 'fx-bar-base', 'fx-bar-head']);
  assert.deepEqual(units.map(opticsPose), before);
  for (const { gear: { base, mount, yoke, head }, root } of pars) {
    assert.equal(head.layers.mask, hiddenLayer);
    for (const support of [base, mount, yoke]) assert.equal(support.layers.mask, 1);
    root.updateMatrixWorld(true);
    const stockHead = head.parent.children.find(child => child !== head && child.name === head.name);
    assert.ok(stockHead);
    const yokeBounds = new THREE.Box3().setFromObject(yoke);
    const stockBounds = new THREE.Box3().setFromObject(stockHead);
    assert.ok(yokeBounds.intersectsBox(stockBounds), 'mounting yoke reaches the stock head');
  }
  assert.equal(bar.gear.base.layers.mask, hiddenLayer);
  assert.equal(bar.gear.yoke.layers.mask, hiddenLayer);
  gear.dispose(true);
  for (const item of units) {
    assert.equal(item.gear.base.layers.mask, 1);
    assert.equal(item.gear.yoke.layers.mask, 1);
  }
});

test('legacy washes select a housing with the same 19 physical lenses', async () => {
  const optics = resolveMovingFixtureOptics({ type: 'wash' });
  const legacy = StageEngine.prototype.createMovingFixture.call(fixtureContext, 'wash', 'wash', false,
    0, 0, 1, 1, 16, null, optics);
  const requested = [];
  const gear = new GearModels(change => change(), async id => {
    requested.push(id);
    return fakeHousing();
  });
  gear.setTargets([legacy.gear]);
  await settle();
  assert.ok(requested.includes('fx-head-wash19'));
  assert.equal(legacy.head.children.filter(node => node.name === 'Optical lens').at(-1).geometry.index.count, 19 * 8 * 3);
  gear.dispose(true);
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

test('the stock loader skips offline web fetches and still attempts local Desktop fetches', async (t) => {
  const { gear: target } = fixture('claypaky-sharpy', false);
  let origin = 'https://stageforge.test/';
  const globals = {
    navigator: { value: { onLine: false } },
    location: { get: () => new URL(origin) },
    document: { get: () => ({ baseURI: origin }) },
  };
  for (const [key, descriptor] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { ...descriptor, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const fetchGear = t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
  let updates = 0;
  const gear = new GearModels(change => { change(); updates++; });
  t.after(() => gear.dispose(true));

  for (const url of ['https://stageforge.test/', 'http://127.0.0.1/']) {
    origin = url;
    gear.setTargets([target]);
    await settle();
    assert.equal(fetchGear.mock.callCount(), 0);
  }
  assert.equal(updates, 2, 'both offline web swaps settled with procedural gear');
  assert.equal(target.head.layers.mask, 1);

  origin = 'stageforge://app/';
  gear.setTargets([target]);
  await settle();
  assert.equal(updates, 3);
  assert.ok(fetchGear.mock.callCount() > 0);
  for (const { arguments: [url] } of fetchGear.mock.calls) assert.equal(url.protocol, 'stageforge:');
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
  const { gear: wash, root: washRoot } = fixture('martin-mac-aura-xb', false);
  const fixed = new THREE.Group();
  const blinder = StageEngine.prototype.createBlinderBank.call(fixtureContext, 'mole-richardson-molefay-4lite').group;
  blinder.userData = { ...blinder.userData, catalogId: 'mole-richardson-molefay-4lite', kind: 'blinder', unitId: 'blinder:1' };
  fixed.add(blinder);
  const stageMats = createSharedMaterials();
  const stage = new THREE.Group();
  stage.name = 'Stage and PA';
  const booth = createDjBooth(stageMats).group;
  booth.name = 'DJ booth';
  const array = createLineArray(-1, stageMats);
  array.userData = { kind: 'lineArray', cabinets: 9 };
  const sub = createSubwoofer(stageMats);
  sub.userData.kind = 'subwoofer';
  const wedge = createMonitorWedge(stageMats);
  wedge.userData.kind = 'monitor';
  stage.add(booth, array, sub, wedge);
  const hoist = createChainHoistUnit(stageMats);
  hoist.root.name = 'Chain hoist 1';
  const { group: venue } = buildVenueArchitecture(rig.venue, 0, stageMats, rig.stageWidth, rig.stageDepth, rig.stageHeight);
  venue.name = 'Venue';
  fixed.add(stage, hoist.root, venue);
  const scenicRoots = ['tentacle', 'arch', 'star'].map(kind => {
    const scenicProp = { ...rig.props[0], kind, id: kind };
    const scenic = buildScenicPiece(scenicProp, stageMats.fixtureBody).root;
    scenic.userData.scenicProp = scenicProp;
    return scenic;
  });
  const scene = new THREE.Scene().add(fixed, ...scenicRoots);
  const roots = [root, washRoot, fixed, ...scenicRoots];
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
    const glb = async () => new Uint8Array(await (await exportStageGlb(rig, roots, mats, undefined, focus)).arrayBuffer());
    const beforeGlb = await glb();
    yoke.rotation.y = focus.currentPan;
    head.rotation.x = focus.currentTilt;
    assert.deepEqual(new Uint8Array(await (await exportStageGlb(rig, roots, mats)).arrayBuffer()), beforeGlb);
    yoke.rotation.y = -0.6;
    head.rotation.x = 0.8;
    const beforeMvr = exportMvr(rig);
    gear.setTargets([target, wash], fixed, undefined, { rig, mats: stageMats, roofY: 16 });
    await settle();
    assert.equal(gear.housingCount, 18);
    assert.deepEqual(await glb(), beforeGlb);
    assert.deepEqual(exportMvr(rig), beforeMvr);
    assert.equal(yoke.rotation.y, -0.6);
    assert.equal(head.rotation.x, 0.8);
  } finally {
    gear.dispose(true);
    globalThis.FileReader = priorReader;
  }
});

test('speaker housings follow both profile envelopes, fly points and splay while a hoist keeps its chain', async () => {
  for (const profile of ['touring', 'k2']) {
    const building = createSharedMaterials();
    const rig = { ...RIG_TEMPLATES.arena_mainstage, audioRig: { speakerProfile: profile } };
    const stage = new THREE.Group();
    stage.name = 'Stage and PA';
    const { group: venue } = buildVenueArchitecture(rig.venue, 0, building, rig.stageWidth, rig.stageDepth, rig.stageHeight);
    venue.name = 'Venue';
    const authored = createAuthoredLineArray({ x: 3, y: 10, z: 4, yaw: 10, tilt: 2, splay: 4, count: 6 }, building, profile);
    const legacy = createLineArray(-1, building, 9, 5, profile);
    legacy.position.y = 11;
    legacy.userData = { kind: 'lineArray', cabinets: 9 };
    const sub = createSubwoofer(building, profile);
    sub.userData.kind = 'subwoofer';
    const wedge = createMonitorWedge(building, profile);
    wedge.userData.kind = 'monitor';
    const wedgeBounds = new THREE.Box3().setFromObject(wedge);
    const { group: booth, stripMat } = createDjBooth(building);
    booth.name = 'DJ booth';
    stage.add(authored, legacy, sub, wedge, booth);
    const { root: hoist, chainMesh } = createChainHoistUnit(building);
    hoist.name = 'Chain hoist 1';
    hoist.position.set(2, 8, -1);
    chainMesh.scale.y = 6;
    const root = new THREE.Group().add(venue, stage, hoist);
    const railOriginal = venue.children.find(child => child.material === building.darkSteel);
    const baseChildren = venue.children.length;
    const chain = chainMesh.clone();
    const original = authored.children[5].children[0];
    const gear = new GearModels(change => change(), async () => fakeHousing());
    const context = { rig, mats: building, roofY: 16 };
    gear.setTargets([], root, undefined, context);
    await settle();
    for (const cabinet of authored.children) {
      const { width, height, depth } = SPEAKER_PROFILES[profile].array;
      assert.deepEqual(cabinet.children.at(-1).scale.toArray(), [width, height, depth]);
    }
    assert.equal(authored.children[5].rotation.x, THREE.MathUtils.degToRad(-20));
    assert.ok(legacy.getObjectByName('Stock line-array housing'));
    const { width, height, depth } = SPEAKER_PROFILES[profile].sub;
    assert.deepEqual(sub.children.at(-1).scale.toArray(), [width, height, depth]);
    const monitor = SPEAKER_PROFILES[profile].monitor;
    const wedgeShell = wedge.getObjectByName('Stock wedge housing');
    assert.deepEqual(wedgeShell.scale.toArray(), [profile === 'k2' ? monitor.height : monitor.width,
      wedgeBounds.max.y - wedgeBounds.min.y, wedgeBounds.max.z - wedgeBounds.min.z]);
    assert.deepEqual(wedgeShell.position.toArray(), wedgeBounds.getCenter(new THREE.Vector3()).toArray());
    assert.equal(wedgeShell.rotation.y, Math.PI);
    const boothShell = booth.getObjectByName('Stock dj-booth housing');
    assert.deepEqual(boothShell.scale.toArray(), [3.8, 1.22, 1.45]);
    assert.deepEqual(boothShell.position.toArray(), [0, 0.61, 0]);
    assert.ok(booth.children.filter(child => child.material === stripMat).every(child => child.layers.mask === 1));
    const rail = AUDIENCE_FRONT_RAILS.concert;
    const barrier = venue.getObjectByName('Venue barricade housing');
    assert.ok(barrier);
    assert.equal(barrier.position.z, rig.stageDepth / 2 + rail.offset);
    assert.equal(barrier.position.y + barrier.scale.y / 2, rail.height);
    assert.equal(railOriginal.layers.mask, hiddenLayer);
    assert.equal(railOriginal.geometry.drawRange.count, Infinity);
    assert.deepEqual(classifyHeroShadowMesh(barrier, true, false), { eligible: true, cast: false, receive: true });
    const batcher = new RenderBatcher(new THREE.Scene().add(root));
    batcher.rebuild(root);
    const barrierBatch = batcher.group.getObjectByName('Batch: Venue barricade housing');
    assert.ok(barrierBatch?.isInstancedMesh);
    assert.deepEqual(classifyHeroShadowMesh(barrierBatch, false, false), { eligible: true, cast: false, receive: true });
    batcher.dispose();
    assert.equal(chainMesh.layers.mask, 1);
    assert.deepEqual(chainMesh.scale.toArray(), chain.scale.toArray());
    assert.deepEqual(hoist.position.toArray(), [2, 8, -1]);
    assert.equal(original.layers.mask, hiddenLayer);
    gear.setTargets([], root, undefined, context);
    await settle();
    assert.equal(venue.children.length, baseChildren + 1);
    gear.dispose(true);
    assert.equal(original.layers.mask, 1);
    assert.equal(railOriginal.layers.mask, 1);
    assert.equal(venue.children.length, baseChildren);
  }
});

test('stock scenery follows authored colours and the hardware haze hook without replacing the prop transform', async () => {
  const mats = createSharedMaterials();
  const scene = new THREE.Scene();
  const rigGroup = new THREE.Group();
  scene.add(rigGroup);
  const kinds = ['tentacle', 'star', 'arch', 'marquee'];
  const props = kinds.map((kind, index) => ({ kind, id: kind, x: index, z: 1, color: '#e5d7a0', scale: 1.2, rotation: 7 }));
  const roots = props.map((prop, index) => {
    const { root } = buildScenicPiece(prop, mats.fixtureBody);
    root.userData.scenicProp = prop;
    root.position.set(index, 0, 1);
    root.scale.setScalar(prop.scale);
    scene.add(root);
    return root;
  });
  const gear = new GearModels(change => change(), async () => fakeHousing(), { rigGroup, mats, roofY: 16 });
  gear.setFixtures([]);
  await settle();
  for (const [index, root] of roots.entries()) {
    const id = kinds[index] === 'star' ? 'foil-star' : kinds[index];
    const mesh = root.getObjectByName('Stock ' + id + ' housing');
    assert.ok(mesh);
    if (id !== 'marquee') {
      const air = root.children[0];
      const fabric = (air.isMesh ? air : air.children[0]).material;
      assert.equal(mesh.material.roughness, fabric.roughness);
      assert.equal(mesh.material.metalness, fabric.metalness);
    }
    assert.equal(mesh.material.color.getHexString(), 'e5d7a0');
    root.userData.scenicProp = { ...root.userData.scenicProp, color: '#08ab6d' };
    mesh.onBeforeRender();
    assert.equal(mesh.material.color.getHexString(), '08ab6d');
    assert.deepEqual(root.position.toArray(), [index, 0, 1]);
    attachHeightHazeHook(mats.hardwareBody, createHeightHazeUniforms());
    mesh.material.onBeforeRender();
    assert.ok(hasShaderHook(mesh.material, HEIGHT_HAZE_HOOK_ID));
    assert.ok(hasShaderHook(mesh.material, 'stock-scenery-tint'));
    detachHeightHazeHook(mats.hardwareBody);
    mesh.material.onBeforeRender();
    assert.ok(!hasShaderHook(mesh.material, HEIGHT_HAZE_HOOK_ID));
  }
  const [tentacle] = roots;
  const shell = tentacle.children[0].children[0];
  const preview = tentacle.getObjectByName('Stock tentacle housing');
  let disposals = 0;
  preview.material.addEventListener('dispose', () => { disposals++; });
  scene.remove(tentacle);
  assert.equal(shell.layers.mask, 1);
  assert.equal(preview.parent, null);
  assert.equal(disposals, 1);
  await settle();
  assert.equal(gear.housingCount, 3);
  gear.dispose(true);
  for (const root of roots) assert.equal(root.children[0].layers.mask, 1);
});

test('Lagoon keeps castle wings and installs matched bodies and spires together', async () => {
  const scene = new THREE.Scene();
  const rigGroup = new THREE.Group();
  const venue = createLagoonVenueSystem(scene);
  scene.add(rigGroup, venue.group);
  const spectacle = buildLagoonNocturneShow().spectacle;
  venue.prepare(spectacle, null, { xr: false });
  const original = venue.group.getObjectByName('lagoon-castle-arch');
  const spires = venue.group.getObjectByName('lagoon-castle-spires');
  const context = { mats: createSharedMaterials(), roofY: 16, spectacle };
  const gear = new GearModels(change => change(), async id => {
    if (id === 'spire') throw new Error('Missing spire');
    return fakeHousing();
  });
  gear.setTargets([], rigGroup, undefined, context);
  await settle();
  assert.equal(original.layers.mask, 1);
  assert.equal(spires.layers.mask, 1);
  assert.ok(venue.group.getObjectByName('Stock fountain housing'));
  gear.dispose(true);
  const full = new GearModels(change => change(), async () => fakeHousing());
  full.setTargets([], rigGroup, undefined, context);
  await settle();
  const wings = venue.group.getObjectByName('Lagoon curtain walls and wings');
  assert.equal(wings.geometry.drawRange.count, 4 * 36);
  assert.equal(original.layers.mask, hiddenLayer);
  assert.equal(spires.layers.mask, hiddenLayer);
  full.dispose(true);
  assert.equal(original.layers.mask, 1);
  assert.equal(spires.layers.mask, 1);
  venue.dispose();
});
