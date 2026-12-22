// Sprint 104: the headset show gets the front light, the side lights and the mirror ball's dots on the walls.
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
const { StageEngine } = await load('StageEngine');
const { ConcertOpticsDirector } = await load('concertOpticsDirector');
const { VenueReflectionSystem } = await load('venueReflectionSystem');
const { RenderBatcher } = await load('renderBatcher');
const { surfaceLightingRuntime } = await load('surfaceLighting');
const { hasShaderHook, listShaderHooks } = await load('shaderHookRegistry');

const desktop = {};
const studioVr = { webXrLease: {} };
const headsetPage = { xrShowLighting() {} };
const headsetShow = { xrShowLighting() {}, webXrLease: {} };

test('the front and side lights are on for a desktop and the headset show, and off in Studio VR', () => {
  const engine = over => Object.assign(Object.create(StageEngine.prototype), {
    surfaceLightingRuntime,
    renderTier: 'high',
    webXrLease: null,
    xrShowLighting: undefined,
    qualityPresentation: { fixtureProxies: true, showCoupledFill: false, ledHdrGain: false, contactGrounding: false },
    renderSettings: { trueColour: false },
  }, over);
  for (const [name, over, side, front] of [
    ['desktop', desktop, true, false],
    ['Studio VR', studioVr, false, false],
    ['headset page, flat', headsetPage, true, true],
    ['headset show', headsetShow, true, true],
    ['headset show on a weak device', { ...headsetShow, renderTier: 'low' }, false, false],
  ]) {
    assert.equal(engine(over).isFixtureProxiesEffective(), side, `${name}: side lights`);
    assert.equal(engine(over).isStageKeyEffective(), front, `${name}: front light`);
  }
});

test('the dots go on the merged walls in the headset show, never on a part that was merged', () => {
  const made = new THREE.MeshStandardMaterial();
  const part = new THREE.MeshStandardMaterial();
  const alone = new THREE.MeshStandardMaterial();
  const glass = new THREE.MeshStandardMaterial({ transparent: true });
  const rigSteel = new THREE.MeshStandardMaterial();
  rigSteel.userData.sharedRigMaterial = true;
  const venue = new THREE.Group();
  for (const material of [part, alone, glass, rigSteel]) venue.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
  const mats = { stageDeck: new THREE.MeshStandardMaterial(), darkSteel: new THREE.MeshStandardMaterial() };
  const receivers = (over, inXr) => ConcertOpticsDirector.prototype.getMirrorBallReceivers.call({
    host: { mats, renderTier: 'high', getVenueRoot: () => venue, getMergedSurfaces: () => ({ made: [made], replaced: new Set([part]) }), ...over },
  }, inXr);
  const show = { isXrShowEngine: () => true };
  assert.deepEqual(receivers(show, true), [mats.stageDeck, made, alone]);
  assert.deepEqual(receivers({ ...show, getMergedSurfaces: () => null }, true), [mats.stageDeck], 'before the stage is merged');
  assert.deepEqual(receivers({ ...show, renderTier: 'low' }, true), [mats.stageDeck, mats.darkSteel]);
  assert.deepEqual(receivers({}, true), [mats.stageDeck, mats.darkSteel], 'Studio VR');
  assert.deepEqual(receivers({}, false), [mats.stageDeck, mats.darkSteel, part, alone, rigSteel], 'desktop');
});

test('moving the dots to new walls leaves the others alone', () => {
  const dots = new VenueReflectionSystem(new THREE.Scene());
  const [deck, oldWall, newWall] = [0, 1, 2].map(() => new THREE.MeshStandardMaterial());
  dots.setReceivers([deck, oldWall]);
  const deckVersion = deck.version;
  dots.setReceivers([deck, newWall]);
  assert.deepEqual([deck, oldWall, newWall].map(mat => listShaderHooks(mat).length), [1, 0, 1]);
  assert.equal(deck.version, deckVersion, 'the deck is not compiled again');
  dots.dispose();
  assert.equal(listShaderHooks(deck).length, 0);
});

test('the batcher says which materials it merged, and tells the dots when that changes', () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  const gear = new THREE.Group();
  gear.name = 'Stage and PA';
  root.add(gear);
  scene.add(root);
  const steel = new THREE.MeshStandardMaterial({ metalness: 0.8 });
  const parts = [0, 2, 4].map(x => {
    const part = new THREE.Mesh(new THREE.BoxGeometry(), steel);
    part.position.x = x;
    gear.add(part);
    return part;
  });
  const batcher = new RenderBatcher(scene);
  batcher.mergeStage = true;
  const heard = [];
  batcher.onMerge = () => heard.push(batcher.mergedSurfaces());
  assert.equal(batcher.mergedSurfaces(), null);
  batcher.rebuild(root);
  assert.equal(heard.length, 1);
  assert.equal(heard[0].made.length, 1);
  assert.deepEqual([...heard[0].replaced], [steel]);
  assert.ok(!hasShaderHook(heard[0].made[0], 'height-haze'));

  parts[1].position.y = 3;
  scene.updateMatrixWorld();
  scene.onBeforeRender();
  assert.ok(heard.length > 1, 'a moved part is announced');
  assert.equal(heard.at(-1).made.length, 0);
  assert.equal(heard.at(-1).replaced.size, 0);
  batcher.dispose();
});

test('the headset room tint is created only when xrShowLighting is set', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/engine/StageEngine.ts', 'utf8');
  assert.match(src, /this\.xrRoomTint\s*=\s*this\.xrShowLighting\s*\?\s*new XrRoomTint\(\)\s*:\s*null;/);
  assert.match(src, /ambient\.color\.lerpColors\(this\.xrRoomTint \? this\.xrRoomTint\.sky : this\.houseLightsDown\.color,/);
  assert.match(src, /ambient\.groundColor\.lerpColors\(this\.xrRoomTint \? this\.xrRoomTint\.ground : this\.houseLightsDown\.groundColor,/);
  const { XrRoomTint } = await load('xrRoomTint');
  const ctorTint = (opts) => (opts?.xrShowLighting ? new XrRoomTint() : null);
  assert.equal(ctorTint(desktop), null);
  assert.equal(ctorTint(studioVr), null);
  assert.ok(ctorTint(headsetPage) instanceof XrRoomTint);
  assert.ok(ctorTint(headsetShow) instanceof XrRoomTint);
});
