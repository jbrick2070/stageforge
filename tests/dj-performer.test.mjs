import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const { createDjPerformer, djArmRaise, solveTwoBone } = await server.ssrLoadModule('/src/engine/djPerformer.ts');
const { createDjBooth, createSharedMaterials } = await server.ssrLoadModule('/src/engine/geometryBuilders.ts');
const { classifyHeroShadowMesh } = await server.ssrLoadModule('/src/engine/heroShadows.ts');
const { StageEngine } = await server.ssrLoadModule('/src/engine/StageEngine.ts');
const { exportRoleOf } = await server.ssrLoadModule('/src/engine/exportRole.ts');
const { DETROIT_CONCERT_ACTS, resolveConcertActStage } = await server.ssrLoadModule('/src/data/concertSetlist.ts');

const UPPER = 0.32;
const FORE = 0.36;
const v = (x, y, z) => new THREE.Vector3(x, y, z);

test('solveTwoBone puts the hand on the target, keeps both bones at their length and bends towards the pole', () => {
  const shoulder = v(-0.21, 1.41, -0.5);
  const targets = [v(-0.46, 1.25, -0.08), v(-0.32, 2.06, -0.44), v(0.18, 1.26, -0.06), v(-0.21, 1.9, -0.5)];
  const poles = [v(-0.6, -0.5, -0.4), v(-0.9, 0.1, 0.2), v(0.6, -0.5, -0.4)];
  for (const target of targets) {
    for (const pole of poles) {
      const elbow = v(0, 0, 0);
      const hand = v(0, 0, 0);
      solveTwoBone(shoulder, target, UPPER, FORE, pole, elbow, hand);
      assert.ok(hand.distanceTo(target) < 0.01, `hand ${hand.toArray()} reaches ${target.toArray()}`);
      assert.ok(Math.abs(elbow.distanceTo(shoulder) - UPPER) < 1e-5, 'upper arm length');
      assert.ok(Math.abs(hand.distanceTo(elbow) - FORE) < 1e-5, 'forearm length');
      // The elbow sits on the pole's side of the shoulder-hand line.
      const axis = hand.clone().sub(shoulder).normalize();
      const bend = elbow.clone().sub(shoulder);
      bend.addScaledVector(axis, -bend.dot(axis));
      assert.ok(bend.dot(pole) > 0, 'elbow bends towards the pole');
    }
  }
});

test('solveTwoBone clamps an unreachable target and still keeps both bones whole', () => {
  const shoulder = v(0.21, 1.41, -0.5);
  const far = v(3, 4, 2);
  const elbow = v(0, 0, 0);
  const hand = v(0, 0, 0);
  solveTwoBone(shoulder, far, UPPER, FORE, v(0.6, -0.5, -0.4), elbow, hand);
  assert.ok(Math.abs(elbow.distanceTo(shoulder) - UPPER) < 1e-5);
  assert.ok(Math.abs(hand.distanceTo(elbow) - FORE) < 1e-5);
  assert.ok(Math.abs(hand.distanceTo(shoulder) - (UPPER + FORE - 0.01)) < 1e-5, 'hand stops just short of straight');
  // Points along the way to the target.
  assert.ok(hand.clone().sub(shoulder).normalize().dot(far.clone().sub(shoulder).normalize()) > 0.9999);
  // A target on top of the shoulder does not produce NaN.
  solveTwoBone(shoulder, shoulder.clone(), UPPER, FORE, v(0, -1, 0), elbow, hand);
  for (const p of [elbow, hand]) for (const c of p.toArray()) assert.ok(Number.isFinite(c));
});

test('djArmRaise is 1 only for the first two bars of a drop or finale at least four bars long', () => {
  const at = (sectionId, sectionBars, barInSection) => ({ sectionId, sectionBars, barInSection });
  assert.equal(djArmRaise(at('drop', 16, 0)), 1);
  assert.equal(djArmRaise(at('drop', 16, 1)), 1);
  assert.equal(djArmRaise(at('finale', 12, 0)), 1);
  assert.equal(djArmRaise(at('drop', 16, 2)), 0);
  assert.equal(djArmRaise(at('drop', 3, 0)), 0);
  assert.equal(djArmRaise(at('groove', 16, 0)), 0);
  assert.equal(djArmRaise(at('breakdown', 16, 1)), 0);
  assert.equal(djArmRaise(undefined), 0);
});

test('the performer is one small figure: six draw calls, at most 2,000 triangles, all performer-role, none batched', () => {
  const strip = new THREE.MeshBasicMaterial();
  const dj = createDjPerformer(strip);
  const d = dj.diagnostics();
  assert.equal(d.meshCount, 6, 'chest, stripe, helmet, visor, and one instanced mesh each for the upper arms and the forearms');
  assert.ok(d.meshCount <= 10);
  assert.ok(d.triangles <= 2000, `${d.triangles} triangles`);
  assert.ok(d.triangles > 1000, 'a real figure, not an empty group');
  let glow = 0;
  dj.group.traverse((o) => {
    if (!o.isMesh) return;
    assert.equal(exportRoleOf(o), 'performer');
    assert.equal(o.userData.noBatch, true);
    if (o.material === strip) glow++;
  });
  assert.equal(glow, 2, 'the chest stripe and the visor with its cup rings use the show colour material');
  // The body casts a real hero shadow (performer is not an excluded caster).
  const bodies = [];
  dj.group.traverse((o) => { if (o.isMesh && o.material !== strip) bodies.push(o); });
  assert.equal(bodies.length, 4);
  for (const body of bodies) {
    assert.equal(classifyHeroShadowMesh(body, false, false).cast, true, 'performer body casts');
  }
  dj.dispose();
});

test('the head nods with the beat, the arm goes up for a drop and comes down again, and reduced motion keeps it low', () => {
  const dj = createDjPerformer(new THREE.MeshBasicMaterial());
  const frame = { t: 1, dt: 1 / 60, reduced: false };
  dj.update({ ...frame, beat: 0 });
  const onBeat = dj.diagnostics().headPitch;
  dj.update({ ...frame, beat: 0.5 });
  const offBeat = dj.diagnostics().headPitch;
  assert.ok(onBeat - offBeat > 0.25, `nod ${onBeat} vs ${offBeat}`);
  dj.update({ ...frame, beat: 0, reduced: true });
  assert.ok(onBeat - dj.diagnostics().headPitch > 0.15, 'reduced motion nods less');

  const drop = (barInSection) => ({ sectionId: 'drop', sectionBars: 16, barInSection });
  assert.equal(dj.diagnostics().raise, 0);
  let t = 2;
  for (let i = 0; i < 30; i++) { t += 1 / 60; dj.update({ t, dt: 1 / 60, beat: 0, pos: drop(0), reduced: false }); }
  assert.ok(dj.diagnostics().raise > 0.9, `raise half a second into the drop: ${dj.diagnostics().raise}`);
  for (let i = 0; i < 60; i++) { t += 1 / 60; dj.update({ t, dt: 1 / 60, beat: 0, pos: drop(3), reduced: false }); }
  assert.ok(dj.diagnostics().raise < 0.1, `raise a second after bar 2: ${dj.diagnostics().raise}`);
  // Reduced motion never raises the arm.
  for (let i = 0; i < 60; i++) { t += 1 / 60; dj.update({ t, dt: 1 / 60, beat: 0, pos: drop(0), reduced: true }); }
  assert.equal(dj.diagnostics().raise < 0.05, true);
  dj.dispose();
});

test('dispose frees the geometry and removes the figure from the booth', () => {
  const dj = createDjPerformer(new THREE.MeshBasicMaterial());
  const parent = new THREE.Group();
  parent.add(dj.group);
  let freed = 0;
  dj.group.traverse((o) => { if (o.isMesh) o.geometry.addEventListener('dispose', () => { freed++; }); });
  dj.dispose();
  assert.equal(dj.group.parent, null);
  assert.equal(freed, 6);
});

test('the booth keeps the old figure as one batched silhouette and Act 1 now has a booth', async () => {
  const { group, stripMat, silhouette } = createDjBooth(createSharedMaterials({ tier: 'low' }));
  assert.equal(silhouette.name, 'DJ silhouette');
  assert.equal(silhouette.parent, group);
  assert.ok(stripMat);
  const meshes = [];
  silhouette.traverse((o) => { if (o.isMesh) meshes.push(o); });
  assert.equal(meshes.length, 1, 'torso, head, headphones and arms merge into one mesh');
  assert.equal(meshes[0].userData.noBatch, true);
  assert.equal(exportRoleOf(meshes[0]), 'audience');
  const act1 = resolveConcertActStage(DETROIT_CONCERT_ACTS[0]);
  assert.equal(act1.rig.audioRig.djBooth, true);
  // The stage is a copy: the stock theatre preset itself still has no booth.
  const { RIG_TEMPLATES } = await server.ssrLoadModule('/src/data/presets.ts');
  assert.notEqual(RIG_TEMPLATES.small_theatre.audioRig.djBooth, true);
});

test('StageEngine disposes the performer in dispose() and reports it in the graphics probe', () => {
  // The engine is too heavy to build in a unit test, so read the wiring from the source.
  const source = readFileSync(new URL('../src/engine/StageEngine.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = source.indexOf('  public dispose() {');
  assert.ok(start > 0);
  const body = source.slice(start, source.indexOf('\n  }\n', start));
  assert.ok(body.includes('this.djPerformer?.dispose();'), 'dispose() frees the performer');
  assert.ok(body.includes('this.djPerformer = null;'));
  assert.ok(body.indexOf('this.djPerformer?.dispose();') < body.indexOf('this.djSilhouette = null;'));
  assert.equal(source.split('djPerformer: this.djPerformer?.diagnostics() ?? null,').length - 1, 1, 'probe line');
  // Core 2 L1/L2: lazy performer load skips the Studio headset preview (but not the headset show page), restores on VR exit, handles import errors, and bails after dispose/rebuild.
  assert.match(source, /private loadDj\(\) \{\n[\s\S]*?if \(this\.djHiddenInEditorVr\(\) \|\| this\.djPerformer \|\| this\.djLoading \|\| !sil\?\.parent \|\| !strip\) return;\n[\s\S]*?void import\('\.\/djPerformer'\)\.then\(\(\{ createDjPerformer \}\) => \{\n\s+this\.djLoading = false;\n\s+if \(this\.disposed \|\| this\.djSilhouette !== sil \|\| this\.djHiddenInEditorVr\(\) \|\| !sil\.parent\) return;[\s\S]*?\}\)\.catch\(\(\) => \{\}\);/);
  const restoreStart = source.indexOf('  private restoreWebXrLease(');
  assert.ok(restoreStart > 0);
  const restoreBody = source.slice(restoreStart, source.indexOf('\n  }\n', restoreStart));
  assert.ok(restoreBody.includes('this.loadDj();'), 'restoreWebXrLease builds deferred DJ performer after VR exit');
  // Core 2 L1: failed side-camera chunk load does not clear sideCamLoading and retry every frame.
  const sideStart = source.indexOf('  private updateSideCamera(');
  const sideBody = source.slice(sideStart, source.indexOf('\n  }\n', sideStart));
  assert.ok(sideBody.includes("import('./avCameraPip')") && sideBody.includes('.catch(() => {});'));
  assert.ok(!sideBody.includes('this.sideCamLoading = false;'), 'side camera does not retry every frame after a failed chunk load');
});

test('the DJ figure shows in the Studio and on the headset show page, and is hidden only in the Studio headset preview', () => {
  const hidden = (webXrLease, xrShowLighting) => StageEngine.prototype.djHiddenInEditorVr.call({ webXrLease, xrShowLighting });
  assert.equal(hidden(null, null), false, 'Studio');
  assert.equal(hidden({}, null), true, 'Studio headset preview');
  assert.equal(hidden(null, { id: 'show' }), false, 'headset show page, flat view');
  assert.equal(hidden({}, { id: 'show' }), false, 'headset show page, in the headset');
});

test('the figure is built for the headset page offline: its file is on the lazy list and no per-frame object is made', async () => {
  const { XR_LAZY_PRECACHE_MODULES } = await import('../scripts/xr-lazy-modules.mjs');
  const entry = XR_LAZY_PRECACHE_MODULES.find((m) => m.id === 'djPerformer');
  assert.ok(entry);
  assert.equal(entry.facadeSuffix, '/src/engine/djPerformer.ts');
  assert.ok(entry.chunkPattern.test('assets/djPerformer-abc123.js'));
  const source = readFileSync(new URL('../src/engine/StageEngine.ts', import.meta.url), 'utf8');
  assert.ok(source.includes('this.djPerformer.update(frame);'), 'the engine reuses one frame object');
  assert.ok(!/djPerformer\.update\(\{/.test(source));
});
