import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

let surfaceMod;
let setlistMod;
let engineMod;

try {
  surfaceMod = await vite.ssrLoadModule('/src/engine/surfaceLighting.ts');
  setlistMod = await vite.ssrLoadModule('/src/data/concertSetlist.ts');
  engineMod = await vite.ssrLoadModule('/src/engine/StageEngine.ts');
} finally {
  await vite.close();
}

test('STAGE_KEY is frozen and exposed on the lazy runtime object', () => {
  const { STAGE_KEY, surfaceLightingRuntime, resolveStageKeyPose } = surfaceMod;
  assert.ok(Object.isFrozen(STAGE_KEY));
  assert.equal(surfaceLightingRuntime.stageKey, STAGE_KEY);
  assert.equal(surfaceLightingRuntime.resolveStageKeyPose, resolveStageKeyPose);
  assert.throws(() => {
    'use strict';
    STAGE_KEY.gain = 99;
  }, TypeError);
});

test('the stage key stands in front of every Detroit deck, well above it, with a cone that covers the deck', () => {
  const { resolveStageKeyPose } = surfaceMod;
  const widths = new Set();
  for (const act of setlistMod.DETROIT_CONCERT_ACTS) {
    const { rig } = setlistMod.resolveConcertActStage(act);
    const { stageWidth: w, stageDepth: d, stageHeight: h } = rig;
    widths.add(w);
    const pose = resolveStageKeyPose(w, d, h);
    const [px, py, pz] = pose.position;
    const [tx, ty, tz] = pose.target;
    assert.ok(pz > d / 2, `Act ${act.actNumber}: key z ${pz} is in front of the deck edge ${d / 2}`);
    assert.ok(py >= h + 11, `Act ${act.actNumber}: key y ${py} is at least 11 m over the deck at ${h}`);
    assert.ok(Math.abs(px) < w / 2, `Act ${act.actNumber}: key stays within the stage width`);
    assert.ok(tz < 0 && tz > -d / 2, `Act ${act.actNumber}: aim point sits on the deck`);
    const reach = Math.hypot(px - tx, py - ty, pz - tz);
    const covered = Math.tan(pose.angle) * reach;
    assert.ok(covered >= w / 2 + 1, `Act ${act.actNumber}: cone covers ${covered.toFixed(2)} m, needs ${w / 2 + 1}`);
    assert.ok(pose.angle > 0 && pose.angle < Math.PI / 3, `Act ${act.actNumber}: cone angle ${pose.angle} is sane`);
  }
  assert.ok(widths.size >= 3, 'the seven stages cover a range of widths');
  // The old key sat at one fixed point for every stage; the new one scales with the stage.
  const small = resolveStageKeyPose(10, 6, 1);
  const large = resolveStageKeyPose(28, 13, 1);
  assert.ok(large.position[2] > small.position[2]);
  assert.ok(large.angle !== small.angle);
});

test('placeStageKey moves the scenic key out front, and puts it back at the old fixed spot', () => {
  const { StageEngine } = engineMod;
  const rig = { stageWidth: 22, stageDepth: 11, stageHeight: 1.8 };
  const fake = {
    currentRig: rig,
    stageKeyPose: null,
    placedStageKeyPose: null,
    surfaceLightingRuntime: surfaceMod.surfaceLightingRuntime,
    scenicKey: new THREE.SpotLight(0xffffff, 0, 33, 0.8, 0.76, 1.65),
  };
  fake.scenicKey.position.set(-3, 12, 10);
  const place = StageEngine.prototype.placeStageKey;
  assert.equal(typeof place, 'function');

  place.call(fake, true);
  const expected = surfaceMod.resolveStageKeyPose(22, 11, 1.8);
  assert.deepEqual(fake.scenicKey.position.toArray(), [...expected.position]);
  assert.deepEqual(fake.scenicKey.target.position.toArray(), [...expected.target]);
  assert.equal(fake.scenicKey.angle, expected.angle);
  assert.equal(fake.scenicKey.penumbra, surfaceMod.STAGE_KEY.penumbra);
  assert.equal(fake.scenicKey.distance, 0, 'no distance falloff');
  assert.equal(fake.scenicKey.decay, 0);

  // A second call with the same pose is a no-op, even if something nudges the light.
  fake.scenicKey.position.set(1, 2, 3);
  place.call(fake, true);
  assert.deepEqual(fake.scenicKey.position.toArray(), [1, 2, 3]);

  place.call(fake, false);
  assert.deepEqual(fake.scenicKey.position.toArray(), [-3, 12, 10]);
  assert.deepEqual(fake.scenicKey.target.position.toArray(), [0, 2.8, -0.5]);
  assert.equal(fake.scenicKey.angle, 0.8);
  assert.equal(fake.scenicKey.penumbra, 0.76);
  assert.equal(fake.scenicKey.distance, 33);
  assert.equal(fake.scenicKey.decay, 1.65);

  // A new stage (pose cleared on rebuild) gets its own size.
  fake.currentRig = { stageWidth: 14, stageDepth: 8, stageHeight: 1 };
  fake.stageKeyPose = null;
  place.call(fake, true);
  assert.deepEqual(fake.scenicKey.position.toArray(), [...surfaceMod.resolveStageKeyPose(14, 8, 1).position]);
});
