import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const load = name => compiler.ssrLoadModule(`/src/${name}.ts`);
const THREE = await compiler.ssrLoadModule('three');
const { createBlankDesign } = await load('data/stageDesign');
const { SIGNAL_TOWER } = await load('data/signalTower');
const { RIG_TEMPLATES } = await load('data/presets');
const { AUDIENCE_FRONT_RAILS, computeVenueBounds, VENUE_WALL_THICKNESS } = await load('data/venueBounds');
const { buildPlatformDeck, createDjBooth } = await load('engine/geometryBuilders');
const { DJ_BOOTH_Z } = await load('data/stageEquipment');
const { buildDeckAccess, layoutDeckAccess, showProceduralDeck, updateDeckDetail } = await load('engine/stageDetail');
const { listShaderHooks } = await load('engine/shaderHookRegistry');
const { setWetDeckMaterial } = await load('engine/wetDeck');
const { exportStageGlb } = await load('engine/stageGlb');

const platform = (id, x, z, width, depth, height) => ({ id, name: id, x, z, width, depth, height });
const rigWith = (...platforms) => ({ ...createBlankDesign(), platforms });
const mats = {
  stageDeck: new THREE.MeshStandardMaterial(),
  fixtureBody: new THREE.MeshStandardMaterial(),
  aluminumTruss: new THREE.MeshStandardMaterial(),
  darkSteel: new THREE.MeshStandardMaterial(),
  chrome: new THREE.MeshStandardMaterial(),
};
const around = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} ≈ ${expected}`);
const boothDeck = rigWith(platform('main', 0, 0, 8, 6, 1.2), platform('raiser', 0, -2.25, 4.8, 1.5, 2.4));
boothDeck.audioRig.djBooth = true;
boothDeck.venue = 'club';

function boothBounds() {
  const { group } = createDjBooth(mats);
  group.position.set(0, 1.2, DJ_BOOTH_Z);
  return new THREE.Box3().setFromObject(group);
}

test('two corner flights meet floor and landing across deck dimensions and heights', () => {
  for (const [width, depth, height] of [[2, 1, 0.2], [4, 3, 0.39], [8, 4, 1], [40, 20, 3]]) {
    for (const legacy of [false, true]) {
      const rig = legacy ? { ...createBlankDesign(), venue: 'club', platforms: undefined, stageWidth: width,
        stageDepth: depth, stageHeight: height } : { ...rigWith(platform('deck', 0, 0, width, depth, height)), venue: 'club' };
      const layout = layoutDeckAccess(rig);
      assert.equal(layout.flights.length, 2);
      const access = buildDeckAccess(rig, mats, layout);
      const treads = access.getObjectByName('Stair treads').geometry;
      const positions = treads.getAttribute('position');
      const stepHeights = new Set();
      const risers = Math.max(2, Math.round(height / 0.18));
      for (let i = 0; i < positions.count; i++) stepHeights.add(positions.getY(i).toFixed(5));
      assert.equal(stepHeights.size, 2 * (risers - 1));
      for (let step = 1; step < risers; step++) assert.ok(stepHeights.has((step * height / risers).toFixed(5)));
      for (const [i, flight] of layout.flights.entries()) {
        assert.equal(flight.risers, risers);
        assert.equal(flight.edge.bottom, 0);
        assert.equal(flight.edge.fixed, depth / 2);
        assert.equal(flight.edge.top, height);
        assert.equal(Math.sign(flight.center), i === 0 ? -1 : 1);
        around(Math.abs(flight.center) + flight.width / 2, width / 2 - 0.02);
      }
      const stair = access.getObjectByName('Stair stringers, risers and handrails');
      stair.geometry.computeBoundingBox();
      assert.ok(stair.geometry.boundingBox.min.y <= 0.00001, 'the first riser reaches the floor');
      const guard = access.getObjectByName('Deck guard rails');
      assert.equal(Boolean(guard), height > 1);
      if (guard) {
        guard.geometry.computeBoundingBox();
        assert.ok(guard.geometry.boundingBox.max.z <= depth / 2 + 1e-6, 'the downstage edge is open');
      }
    }
  }
});

test('exposed edges merge across flush seams and stairs join overlapping and edge-touching levels once', () => {
  const rig = rigWith(platform('a', -2, 0, 4, 6, 1.4), platform('b', 2, 0, 4, 6, 1.4),
    platform('upstage', 0, -4.5, 5, 3, 2.7), platform('overlap', 2.5, 0, 2, 2, 2),
    platform('threshold', -2, 0, 1, 1, 1.8));
  const { edges, flights } = layoutDeckAccess(rig);
  const front = edges.find(e => e.alongX && e.side === 1 && e.fixed === 3);
  assert.deepEqual([front.start, front.end], [-4, 4]);
  assert.ok(!edges.some(e => e.top === 1.4 && e.fixed === 0 && !e.alongX), 'no fascia on a flush seam');
  assert.deepEqual(flights.filter(f => f.edge.bottom > 0).map(f => f.edge.top).sort(), [2, 2.7]);
  const tower = layoutDeckAccess(SIGNAL_TOWER);
  assert.equal(tower.flights.filter(f => f.edge.bottom === 0).length, 2);
  assert.equal(tower.flights.filter(f => f.edge.bottom > 0).length, 4);
});

test('a guard on a side drop leaves the full stair opening and retains the rails beside it', () => {
  const rig = rigWith(platform('low', 2, 0, 4, 6, 1.4), platform('high', -2, 0, 4, 6, 2.6));
  const layout = layoutDeckAccess(rig);
  const stairs = layout.flights.find(flight => flight.edge.bottom > 0);
  assert.ok(stairs);
  const rails = buildDeckAccess(rig, mats, layout).getObjectByName('Deck guard rails');
  const position = rails.geometry.getAttribute('position');
  let sideRailCount = 0;
  for (let i = 0; i < position.count; i += 24) {
    const xyz = Array.from({ length: 24 }, (_, j) => [position.getX(i + j), position.getY(i + j), position.getZ(i + j)]);
    if (!xyz.every(([x, y]) => x > -0.075 && x < -0.02 && y >= 2.6 - 1e-6)) continue;
    sideRailCount++;
    const z = xyz.map(v => v[2]);
    assert.ok(Math.max(...z) <= stairs.center - stairs.width / 2 + 1e-6 ||
      Math.min(...z) >= stairs.center + stairs.width / 2 - 1e-6);
  }
  assert.ok(sideRailCount >= 6);
});

test('floor flights turn outwards at concert corners when the rail or a sub blocks the pit route', () => {
  const arena = RIG_TEMPLATES.arena_mainstage;
  for (const rig of [arena, { ...arena, stageWidth: 2, stageHeight: 3 }]) {
    const flights = layoutDeckAccess(rig).flights;
    assert.equal(flights.length, 2);
    for (const flight of flights) {
      assert.equal(flight.edge.alongX, false);
      around(Math.abs(flight.edge.fixed), rig.stageWidth / 2);
      around(flight.center + flight.width / 2, rig.stageDepth / 2 - 0.02);
      assert.ok(flight.center + flight.width / 2 < rig.stageDepth / 2 + AUDIENCE_FRONT_RAILS.concert.offset);
    }
  }
});

test('tall theatre flights turn within the apron without crossing the pit rail or proscenium', () => {
  const theatre = RIG_TEMPLATES.small_theatre;
  const front = theatre.stageDepth / 2;
  const pitEdge = front + AUDIENCE_FRONT_RAILS.theatre.offset - AUDIENCE_FRONT_RAILS.theatre.depth / 2;
  const archFront = front - 1.5 + 0.43 + 0.04;
  const { halfWidth } = computeVenueBounds(theatre);
  const stock = layoutDeckAccess(theatre).flights;
  assert.equal(stock.length, 2);
  assert.ok(stock.every(flight => flight.edge.alongX));

  const tall = { ...theatre, stageHeight: 1.8 };
  const layout = layoutDeckAccess(tall);
  assert.equal(layout.flights.length, 2);
  for (const flight of layout.flights) {
    assert.equal(flight.edge.alongX, false);
    assert.ok(flight.center - flight.width / 2 >= archFront - 1e-6);
    assert.ok(flight.center + flight.width / 2 <= front);
    assert.ok(Math.abs(flight.edge.fixed) + flight.run + 0.22 < halfWidth - VENUE_WALL_THICKNESS.theatre / 2);
  }
  const access = buildDeckAccess(tall, mats, layout);
  const treads = new THREE.Box3().setFromObject(access.getObjectByName('Stair treads'));
  assert.ok(treads.min.z >= archFront - 1e-6);
  assert.ok(treads.max.z < pitEdge);
});

test('a centred raiser leaves a reachable lower landing clear of the elevated DJ booth', () => {
  const booth = boothBounds();
  const withoutBooth = { ...boothDeck, audioRig: { ...boothDeck.audioRig, djBooth: false } };
  const straight = layoutDeckAccess(withoutBooth).flights.find(flight => flight.edge.bottom === 1.2);
  assert.equal(straight.center, 0);
  assert.equal(straight.edge.fixed, -1.5);
  assert.ok(straight.edge.fixed + straight.run + 0.22 > booth.min.z);

  for (const raiserWidth of [4.8, 3.8]) {
    const rig = { ...boothDeck, platforms: [boothDeck.platforms[0], { ...boothDeck.platforms[1], width: raiserWidth }] };
    const flights = layoutDeckAccess(rig).flights.filter(flight => flight.edge.bottom === 1.2);
    assert.equal(flights.length, 1);
    const [{ edge, center, width, run }] = flights;
    const end = edge.fixed + edge.side * (run + 0.22);
    const along = [center - width / 2, center + width / 2];
    const across = [Math.min(edge.fixed, end), Math.max(edge.fixed, end)];
    const [[left, right], [back, front]] = edge.alongX ? [along, across] : [across, along];
    assert.ok(right < booth.min.x || left > booth.max.x || front < booth.min.z || back > booth.max.z);
    assert.equal(edge.alongX, raiserWidth === 4.8);
  }
});

test('enabling detail preserves deck tops and destroys stale detail on a filtered rebuild', () => {
  const assembly = new THREE.Group();
  const rig = rigWith(platform('deck', 0, 0, 8, 6, 1.6), platform('riser', 0, -1.5, 4, 3, 2.5));
  const fallback = buildPlatformDeck(rig, mats);
  assembly.add(fallback);
  updateDeckDetail(assembly, fallback, rig, mats, false, true);
  assert.equal(assembly.getObjectByName('Deck detail'), undefined);
  updateDeckDetail(assembly, fallback, rig, mats, true, true);
  const detail = assembly.getObjectByName('Deck detail');
  assert.equal(fallback.getObjectByName('Deck fascia').visible, false);
  assert.equal(fallback.getObjectByName('Deck surface').visible, true);
  assert.ok(detail.getObjectByName('Pleated deck skirt').material.isMeshPhysicalMaterial);
  assert.ok(listShaderHooks(mats.stageDeck).includes('deck-panels'));
  setWetDeckMaterial(mats.stageDeck, true);
  const shader = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mats.stageDeck.onBeforeCompile(shader);
  const wetBase = shader.fragmentShader.indexOf('roughnessFactor = 0.69');
  assert.ok(wetBase > 0 && shader.fragmentShader.indexOf('roughnessFactor + deckWear') > wetBase);
  updateDeckDetail(assembly, fallback, rig, mats, false, true);
  assert.equal(detail.visible, false);
  assert.equal(fallback.getObjectByName('Deck fascia').visible, true);
  assert.ok(!listShaderHooks(mats.stageDeck).includes('deck-panels'));
  assert.ok(listShaderHooks(mats.stageDeck).includes('wet-deck'));
  setWetDeckMaterial(mats.stageDeck, false);

  const disposed = [];
  const skirt = detail.getObjectByName('Pleated deck skirt');
  skirt.geometry.addEventListener('dispose', () => disposed.push('geometry'));
  skirt.material.addEventListener('dispose', () => disposed.push('material'));
  const filtered = { ...rig, platforms: [] };
  const next = buildPlatformDeck(filtered, mats);
  fallback.removeFromParent();
  assembly.add(next);
  updateDeckDetail(assembly, next, filtered, mats, true, true);
  assert.deepEqual(disposed, ['geometry', 'material']);
  assert.equal(assembly.getObjectByName('Deck detail'), undefined);
});

test('deck panels release cached programs only when the shared material hook changes', () => {
  const roughnessMap = new THREE.Texture();
  const normalMap = new THREE.Texture();
  const stageDeck = new THREE.MeshStandardMaterial({ roughnessMap, normalMap });
  setWetDeckMaterial(stageDeck, true);
  const proceduralKey = stageDeck.customProgramCacheKey();
  const keysAtDispose = [];
  stageDeck.addEventListener('dispose', () => keysAtDispose.push(stageDeck.customProgramCacheKey()));
  let textureDisposals = 0;
  roughnessMap.addEventListener('dispose', () => textureDisposals++);
  normalMap.addEventListener('dispose', () => textureDisposals++);

  const deckMats = { ...mats, stageDeck };
  const rig = rigWith(platform('deck', 0, 0, 8, 6, 1.6));
  const assembly = new THREE.Group();
  const fallback = buildPlatformDeck(rig, deckMats);
  assembly.add(fallback);
  const update = enabled => updateDeckDetail(assembly, fallback, rig, deckMats, enabled, true);

  const proceduralVersion = stageDeck.version;
  update(false);
  showProceduralDeck(assembly, stageDeck)();
  assert.deepEqual(keysAtDispose, []);
  assert.equal(stageDeck.version, proceduralVersion);

  update(true);
  const panelKey = stageDeck.customProgramCacheKey();
  assert.notEqual(panelKey, proceduralKey);
  assert.deepEqual(keysAtDispose, [panelKey]);
  const panelVersion = stageDeck.version;
  update(true);
  assert.deepEqual(keysAtDispose, [panelKey]);
  assert.equal(stageDeck.version, panelVersion);

  const detail = assembly.getObjectByName('Deck detail');
  const fascia = fallback.getObjectByName('Deck fascia');
  const restore = showProceduralDeck(assembly, stageDeck);
  assert.deepEqual(keysAtDispose, [panelKey, proceduralKey]);
  assert.equal(detail.visible, false);
  assert.equal(fascia.visible, true);
  restore();
  assert.deepEqual(keysAtDispose, [panelKey, proceduralKey, panelKey]);
  assert.equal(detail.visible, true);
  assert.equal(fascia.visible, false);

  update(false);
  update(false);
  assert.deepEqual(keysAtDispose, [panelKey, proceduralKey, panelKey, proceduralKey]);
  assert.deepEqual(listShaderHooks(stageDeck), ['wet-deck']);
  assert.equal(stageDeck.roughnessMap, roughnessMap);
  assert.equal(stageDeck.normalMap, normalMap);
  assert.equal(textureDisposals, 0);
});

async function withGlbReader(t) {
  const previousFileReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then(result => {
        this.result = result;
        this.onloadend();
      });
    }
  };
  t.after(() => { globalThis.FileReader = previousFileReader; });
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  return new GLTFLoader();
}

test('GLB reopens with stage access and the authored platforms regardless of preview visibility', async t => {
  const reader = await withGlbReader(t);
  const assembly = new THREE.Group();
  assembly.name = 'Stage deck';
  assembly.userData.kind = 'deckAssembly';
  // The live deck is filtered; GLB uses the authored rig for platform and access geometry.
  const filtered = rigWith(SIGNAL_TOWER.platforms[0]);
  const deck = buildPlatformDeck(filtered, mats);
  deck.userData.kind = 'platforms';
  const metal = new THREE.Mesh(new THREE.BoxGeometry(), mats.aluminumTruss);
  metal.userData.exportRole = 'stage';
  assembly.add(deck, metal);
  updateDeckDetail(assembly, deck, filtered, mats, true, false);
  const blob = await exportStageGlb(SIGNAL_TOWER, [assembly], mats);
  const bytes = Buffer.from(await blob.arrayBuffer());
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  assert.equal(json.materials.filter(material => material.name === 'aluminumTruss').length, 1);
  const scene = (await reader.parseAsync(await blob.arrayBuffer(), '')).scene;
  const names = [];
  scene.traverse(node => names.push(node.name));
  for (const platform of SIGNAL_TOWER.platforms) assert.ok(names.includes(THREE.PropertyBinding.sanitizeNodeName(platform.name)));
  assert.equal(names.filter(name => name === 'Stair_treads').length, 1);
  assert.ok(names.includes('Deck_guard_rails'));
  assert.ok(!names.includes('Pleated_deck_skirt'));
  assert.ok(!names.includes('Aluminium_deck_frame'));
});

test('standalone main deck and centred raiser GLBs contain clear generated access', async t => {
  const reader = await withGlbReader(t);
  const booth = boothBounds();
  for (const platforms of [boothDeck.platforms.slice(0, 1), boothDeck.platforms]) {
    const rig = { ...boothDeck, name: 'Stage deck', platforms };
    const assembly = new THREE.Group();
    assembly.name = 'Stage deck';
    assembly.userData.kind = 'deckAssembly';
    const deck = buildPlatformDeck(rig, mats);
    deck.userData.kind = 'platforms';
    assembly.add(deck);
    const blob = await exportStageGlb(rig, [assembly], mats);
    const { scene } = await reader.parseAsync(await blob.arrayBuffer(), '');
    for (const platform of platforms) assert.ok(scene.getObjectByName(platform.name));
    const treads = scene.getObjectByName('Stair_treads').geometry.attributes.position;
    const point = new THREE.Vector3();
    const elevated = [];
    for (let i = 0; i < treads.count; i++) {
      point.fromBufferAttribute(treads, i);
      if (point.y > 1.2) elevated.push(point.clone());
    }
    assert.equal(elevated.length > 0, platforms.length === 2);
    if (elevated.length) assert.equal(new THREE.Box3().setFromPoints(elevated).intersectsBox(booth), false);
  }
});

test('Sprint 150: Easy Build deck stairs stay clear of marquee feet beside a raised block', () => {
  const baseRig = {
    ...rigWith(platform('main', 0, 0, 10, 6, 1.2), platform('riser', -2, 0, 2, 2, 2.0)),
    name: 'Other stage',
    venue: 'arena',
    props: [{ id: 'm1', kind: 'marquee', x: -2, z: -1.8, scale: 1, rotation: 0, color: '#ffffff' }],
  };
  const flightRect = (f) => {
    const run = (f.risers - 1) * 0.28 + 0.22;
    const end = f.edge.fixed + f.edge.side * run;
    return f.edge.alongX
      ? { left: f.center - f.width / 2, right: f.center + f.width / 2, back: Math.min(f.edge.fixed, end), front: Math.max(f.edge.fixed, end) }
      : { left: Math.min(f.edge.fixed, end), right: Math.max(f.edge.fixed, end), back: f.center - f.width / 2, front: f.center + f.width / 2 };
  };
  const foot = { left: -2.9, right: -1.1, back: -2.7, front: -0.9 };
  const hitsFoot = (f) => {
    const r = flightRect(f);
    return r.left < foot.right && r.right > foot.left && r.back < foot.front && r.front > foot.back;
  };
  // Without Easy Build stage name, stairs land right inside the marquee foot
  assert.ok(layoutDeckAccess(baseRig).flights.some(hitsFoot), 'control rig should place stairs into marquee foot');
  // With Easy Build stage name, scenery feet block that stair slot
  const easyRig = { ...baseRig, name: 'Easy Build stage' };
  const { flights } = layoutDeckAccess(easyRig);
  for (const f of flights) {
    assert.equal(hitsFoot(f), false, `stair flight overlaps marquee foot: ${JSON.stringify(flightRect(f))}`);
  }
});
