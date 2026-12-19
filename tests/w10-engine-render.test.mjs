// W10 (QA G1/G2/G3): batch materials start in their settled look, detail maps resolving in XR survive exit,
// and stereo entry frees the GPU copies of detached detail maps without touching shared consumers.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, logLevel: 'silent', server: { middlewareMode: true, watch: null } });
after(() => server.close());

const pbrMod = await server.ssrLoadModule('/src/engine/venuePbrTextures.ts');
const geoMod = await server.ssrLoadModule('/src/engine/geometryBuilders.ts');
const batcherMod = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
const audienceSceneMod = await server.ssrLoadModule('/src/xr/audienceScene.ts');

function withFakeBrowser(fn) {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { location: { href: 'http://127.0.0.1:5173/', pathname: '/' }, innerWidth: 1280 };
  globalThis.document = {
    baseURI: 'http://127.0.0.1:5173/',
    createElement: () => ({ width: 1024, height: 1024, getContext: () => noopCtx }),
  };
  const restore = () => {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  };
  try {
    const result = fn();
    return result instanceof Promise ? result.finally(restore) : (restore(), result);
  } catch (error) {
    restore();
    throw error;
  }
}

const noopCtx = {
  clearRect() {}, fillRect() {}, strokeRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {},
  fillText() {}, measureText: () => ({ width: 20 }), save() {}, restore() {},
  fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
};

const stub = (v) => Object.assign(new THREE.DataTexture(new Uint8Array([v, v, 255, 255]), 1, 1), { userData: { sharedVenueTexture: true } });
/** A "loaded" texture: more than one texel, like a decoded WebP. */
const real = (v) => Object.assign(new THREE.DataTexture(new Uint8Array(4 * 4 * 4).fill(v), 4, 4), { userData: { sharedVenueTexture: true } });
const countDisposals = (texture) => {
  const counter = { n: 0 };
  texture.addEventListener('dispose', () => { counter.n++; });
  return counter;
};

function makeAudience(scene) {
  return new audienceSceneMod.WebXrAudienceScene(
    { xr: { getController: () => new THREE.Group(), getCamera: () => new THREE.PerspectiveCamera() } },
    scene,
    { inputSources: [] },
    {},
    {
      viewpoints: [{ id: 'floor', label: 'Floor', position: [0, 1.6, 10], yaw: 0, blocked: false }],
      eyeMode: 'standing',
      qualityProfile: 'standalone-low',
      actions: {
        goCue() {}, backCue() {}, setHaze() {}, toggleDemo() {}, toggleMute() {}, setQualityProfile() {}, requestExit() {},
        getStatus: () => ({ cueLabel: 'Cue 1', hazeLevel: 0.5, demoPlaying: false, muted: false, preflightLabel: 'Safe', laserLabel: 'Off' }),
      },
    },
  );
}

test('G3: a detail-only drape resolving during XR keeps its real normal and ORM maps for exit', async () => {
  pbrMod.disposeVenuePbrCache();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  pbrMod.setVenuePbrTestHooks({
    bypassBrowserCheck: true,
    timeoutMs: 0,
    loader: async (url) => { await gate; return real(url.includes('normal') ? 128 : 210); },
  });
  try {
    await withFakeBrowser(async () => {
      const scene = new THREE.Scene();
      const stubN = stub(128); const stubO = stub(255);
      const drape = new THREE.MeshStandardMaterial({ color: 0x302b32, roughness: 0.97, normalMap: stubN });
      drape.userData.venuePbr = { p: 'ad', l: false };
      scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), drape));
      const audience = makeAudience(scene);
      assert.equal(drape.normalMap, null, 'stub detail map stripped on entry');

      const pending = pbrMod.applyVenuePbrPreset(drape, 'ad', false);
      release();
      assert.equal(await pending, true, 'detail-only preset is accepted while XR is active (was rejected before)');
      assert.equal(drape.map, null, 'XR never assigns albedo for a detail-only request');
      assert.equal(drape.normalMap, null, 'normal map stays out of the stereo frame');
      assert.equal(drape.roughnessMap, null);
      assert.ok(drape.userData.__venuePbrXrDetail, 'real maps stashed for exit');

      audience.dispose();
      assert.ok(drape.normalMap && drape.normalMap.image.width > 1, 'exit restores the real normal map, not the stub');
      assert.ok(drape.roughnessMap && drape.roughnessMap.image.width > 1, 'exit restores the real ORM map');
      assert.equal(drape.aoMap, drape.roughnessMap);
      assert.equal(drape.userData.__venuePbrXrDetail, undefined);
      stubN.dispose(); stubO.dispose();
    });
  } finally {
    pbrMod.setVenuePbrTestHooks(null);
    pbrMod.disposeVenuePbrCache();
    delete globalThis.__sfWebXrActive;
  }
});

test('G3: explicit albedo-only plus detail-only is still rejected, and disposal before resolution applies nothing', async () => {
  pbrMod.disposeVenuePbrCache();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  pbrMod.setVenuePbrTestHooks({
    bypassBrowserCheck: true,
    timeoutMs: 0,
    loader: async () => { await gate; return real(200); },
  });
  try {
    await withFakeBrowser(async () => {
      const contradictory = new THREE.MeshStandardMaterial();
      assert.equal(await pbrMod.applyVenuePbrMaterial(contradictory, 'fox-velvet', { albedoOnly: true, detailOnly: true }), false);
      assert.equal(pbrMod.applyVenuePbrSetToMaterial(contradictory, { id: 'fox-velvet', albedo: real(1), normal: real(2), orm: real(3) }, { albedoOnly: true, detailOnly: true }), false);

      globalThis.__sfWebXrActive = 1;
      const drape = new THREE.MeshStandardMaterial({ color: 0x302b32 });
      const pending = pbrMod.applyVenuePbrPreset(drape, 'ad', false);
      drape.dispose();
      release();
      assert.equal(await pending, false, 'disposed before the load resolved');
      assert.equal(drape.normalMap, null);
      assert.equal(drape.userData.__venuePbrXrDetail, undefined, 'nothing stashed on a disposed material');
    });
  } finally {
    pbrMod.setVenuePbrTestHooks(null);
    pbrMod.disposeVenuePbrCache();
    delete globalThis.__sfWebXrActive;
  }
});

test('G2: XR entry frees GPU copies of detached detail maps that nothing else samples, and keeps shared ones', () => {
  withFakeBrowser(() => {
    const scene = new THREE.Scene();
    const albedo = stub(255); const normal = stub(128); const orm = stub(255);
    const sharedNormal = stub(100);
    const disposals = { normal: countDisposals(normal), orm: countDisposals(orm), albedo: countDisposals(albedo), sharedNormal: countDisposals(sharedNormal) };
    const wall = new THREE.MeshStandardMaterial({ map: albedo, normalMap: normal, roughnessMap: orm, aoMap: orm });
    wall.userData.venuePbr = { p: 'fp', l: false };
    const floor = new THREE.MeshStandardMaterial({ map: albedo, normalMap: sharedNormal });
    floor.userData.venuePbr = { p: 'fp', l: false };
    // A hidden-layer batch source still samples the shared normal map, so it must stay resident.
    const hidden = new THREE.MeshStandardMaterial({ normalMap: sharedNormal });
    const hiddenMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), hidden);
    hiddenMesh.layers.set(1);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), wall), new THREE.Mesh(new THREE.PlaneGeometry(1, 1), floor), hiddenMesh);

    const audience = makeAudience(scene);
    assert.equal(disposals.normal.n, 1, 'unshared detached normal map released from the renderer');
    assert.equal(disposals.orm.n, 1, 'ORM used as roughness and AO is released exactly once');
    assert.equal(disposals.albedo.n, 0, 'albedo stays bound for stereo');
    assert.equal(disposals.sharedNormal.n, 0, 'a map another material still samples is not released');
    assert.equal(wall.map, albedo);
    assert.equal(wall.normalMap, null);

    audience.dispose();
    assert.equal(wall.normalMap, normal, 'CPU asset retained: exit re-binds the same texture object for lazy re-upload');
    assert.equal(wall.roughnessMap, orm);
    assert.equal(wall.aoMap, orm);
    assert.equal(disposals.normal.n, 1, 'exit does not dispose again');
  });
});

function twoSourceBatcher(mapFactory) {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  const venue = new THREE.Group();
  venue.name = 'Venue';
  root.add(venue);
  scene.add(root);
  const maps = { a: mapFactory(255), n: mapFactory(128), o: mapFactory(255) };
  const make = (fallback, target) => {
    const m = new THREE.MeshStandardMaterial({ color: fallback, roughness: 0.9, map: maps.a, normalMap: maps.n, roughnessMap: maps.o, aoMap: maps.o });
    m.normalScale.set(0.3, 0.3);
    m.aoMapIntensity = 0.35;
    m.userData.venuePbr = { p: 'cm', k: 'sm', c: target, r: 1, l: false };
    return m;
  };
  const sources = [make(0xc4c7ce, 0xe6e8ee), make(0xc4c7ce, 0xe6e8ee)].map((m, i) => {
    const mesh = new THREE.Mesh(geoMod.scaleBoxUvs(new THREE.BoxGeometry(4, 3, 1), 2), m);
    mesh.position.x = i * 5;
    venue.add(mesh);
    return mesh;
  });
  // The batcher only merges when more than one source material exists in a bucket.
  sources[1].material = make(0xb0b3ba, 0xd0d2d8);
  scene.updateMatrixWorld(true);
  return { scene, root, sources, maps };
}

test('G1: a ready merge starts with the sources\' effective tint instead of the dark placeholder', () => {
  withFakeBrowser(() => {
    const { scene, root, sources } = twoSourceBatcher(real);
    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(root);
    const merged = batcher.group.children.find((c) => c.name === 'Batch: Venue ConsolidatedSurface');
    assert.ok(merged, 'sources merged');
    assert.equal(merged.material.color.getHex(), 0xffffff, 'white multiplier over the baked tint on the first frame');
    assert.equal(merged.material.normalScale.x, 0.3, 'source normal scale carried over');
    assert.equal(merged.material.aoMapIntensity, 0.35);
    assert.equal(merged.material.map, sources[0].material.map);
    batcher.dispose();
  });
});

test('G1: truly unloaded placeholder maps keep the dark fallback', () => {
  withFakeBrowser(() => {
    const { scene, root } = twoSourceBatcher(stub);
    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(root);
    const merged = batcher.group.children.find((c) => c.name === 'Batch: Venue ConsolidatedSurface');
    assert.ok(merged);
    assert.equal(merged.material.color.getHex(), 0x38383c);
    batcher.dispose();
  });
});

test('G1: a late preset callback never touches or flags a disposed batch material', async () => {
  pbrMod.disposeVenuePbrCache();
  pbrMod.setVenuePbrTestHooks({ bypassBrowserCheck: true, timeoutMs: 0, loader: async () => null });
  try {
    await withFakeBrowser(async () => {
      const { scene, root } = twoSourceBatcher(real);
      const batcher = new batcherMod.RenderBatcher(scene);
      batcher.rebuild(root);
      const merged = batcher.group.children.find((c) => c.name === 'Batch: Venue ConsolidatedSurface');
      const material = merged.material;
      batcher.clear();
      assert.equal(material.userData.__venuePbrDisposed, true);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(material.userData.__pbrFailed, undefined, 'stale failure callback ignored');
      batcher.dispose();
    });
  } finally {
    pbrMod.setVenuePbrTestHooks(null);
    pbrMod.disposeVenuePbrCache();
  }
});

// Q7 (neon benchmark port): the audit's contradictory sample must classify by paired difference, not by separate medians.
const bench = await import('./support/phone-perf-benchmark.mjs');

test('Q7: off 5.9/4.9/4.5 vs on 5.5/5.5/3.9 is a paired -0.40 ms win, not an unpaired +0.60 ms regression', () => {
  const off = [5.9, 4.9, 4.5];
  const on = [5.5, 5.5, 3.9];
  const unpaired = bench.roundMs(bench.computeMedian(on) - bench.computeMedian(off));
  const pairDeltas = on.map((value, i) => bench.roundMs(value - off[i]));
  assert.equal(unpaired, 0.6, 'the separate-median method the old test used');
  assert.equal(bench.roundMs(bench.computeMedian(pairDeltas)), -0.4);
  const verdict = bench.classifyPhoneBenchmark({ abPairDeltasMs: pairDeltas, aaPairDeltasMs: [0.05, -0.05, 0.1], budgetMs: 0.35 });
  assert.equal(verdict.deltaP50, -0.4);
  // Pair dispersion here (MAD 0.2 ms) is inside the default 0.525 ms ceiling, so this is a real pass, never a silent one.
  assert.equal(verdict.classification, 'passed');
});

test('Q7: an injected 0.9 ms regression fails with the same budget and is never excused by calm noise', () => {
  const verdict = bench.classifyPhoneBenchmark({ abPairDeltasMs: [0.9, 1.0, 0.95, 0.85], aaPairDeltasMs: [0.05, -0.05, 0.1], budgetMs: 0.35 });
  assert.equal(verdict.classification, 'failed');
  assert.equal(verdict.budgetMs, 0.35, 'budget is retained, not widened by noise');
});

test('Q7: noisy control-versus-control windows stay inconclusive', () => {
  const verdict = bench.classifyPhoneBenchmark({ abPairDeltasMs: [0.1, 0.2, 0.1], aaPairDeltasMs: [0.9, -0.8, 1.1], budgetMs: 0.35 });
  assert.equal(verdict.classification, 'inconclusive');
  assert.equal(verdict.inconclusiveReason, 'excessive-aa-noise');
});
