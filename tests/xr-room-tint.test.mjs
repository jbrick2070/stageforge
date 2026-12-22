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

const { XrRoomTint } = await server.ssrLoadModule('/src/engine/xrRoomTint.ts');

const baseSky = new THREE.Color(0x929faf);
const baseGround = new THREE.Color(0x302723);

test('dark gives level 0 in one step and returns base colours with lift 1', () => {
  const tint = new XrRoomTint();
  const red = new THREE.Color(1, 0, 0);
  const blue = new THREE.Color(0, 0, 1);
  for (let i = 0; i < 60; i++) {
    tint.step({ dt: 1 / 60, dark: false, power: 1, led: 1, blinder: 0, primary: red, accent: blue }, baseSky, baseGround);
  }
  assert.ok(tint.level > 0.95);
  tint.step({ dt: 1 / 60, dark: true, power: 1, led: 1, blinder: 1, primary: red, accent: blue }, baseSky, baseGround);
  assert.equal(tint.level, 0);
  assert.equal(tint.lift, 1);
  assert.equal(tint.sky.getHex(), baseSky.getHex());
  assert.equal(tint.ground.getHex(), baseGround.getHex());
});

test('full power reaches at least 0.95 after one second in 90 steps and caps lift/mix bounds', () => {
  const tint = new XrRoomTint();
  const primary = new THREE.Color(0.2, 0.4, 0.1); // peak < 1, should normalize to (0.5, 1, 0.25)
  const accent = new THREE.Color(0.4, 0.1, 0.2);  // normalizes to (1, 0.25, 0.5)
  for (let i = 0; i < 90; i++) {
    tint.step({ dt: 1 / 90, dark: false, power: 2, led: 2, blinder: 2, primary, accent }, baseSky, baseGround);
  }
  assert.ok(tint.level >= 0.95 && tint.level <= 1, `level=${tint.level}`);
  assert.ok(tint.lift <= 1.9 + 1e-9, `lift=${tint.lift}`);

  const maxSky = baseSky.clone().lerp(new THREE.Color(0.5, 1, 0.25), 0.55);
  const maxGround = baseGround.clone().lerp(new THREE.Color(1, 0.25, 0.5), 0.35);
  for (const ch of ['r', 'g', 'b']) {
    assert.ok(tint.sky[ch] <= Math.max(baseSky[ch], maxSky[ch]) + 1e-5, `sky.${ch} within mix bound`);
    assert.ok(tint.ground[ch] <= Math.max(baseGround[ch], maxGround[ch]) + 1e-5, `ground.${ch} within mix bound`);
  }
});

test('primary alternating red and blue ten times a second never moves sky more than 0.1 per step', () => {
  const tint = new XrRoomTint();
  const red = new THREE.Color(1, 0, 0);
  const blue = new THREE.Color(0, 0, 1);
  const dt = 1 / 60;
  tint.step({ dt, dark: false, power: 1, led: 0.8, blinder: 0, primary: red, accent: red }, baseSky, baseGround);
  const prev = tint.sky.clone();
  for (let i = 1; i <= 180; i++) {
    const primary = Math.floor((i * dt) * 10) % 2 === 0 ? red : blue;
    tint.step({ dt, dark: false, power: 1, led: 0.8, blinder: 0, primary, accent: primary }, baseSky, baseGround);
    const maxDelta = Math.max(
      Math.abs(tint.sky.r - prev.r),
      Math.abs(tint.sky.g - prev.g),
      Math.abs(tint.sky.b - prev.b),
    );
    assert.ok(maxDelta <= 0.1, `step ${i}: maxDelta=${maxDelta}`);
    prev.copy(tint.sky);
  }
});

test('black primary or accent keeps the last tint colour', () => {
  const tint = new XrRoomTint();
  const green = new THREE.Color(0, 1, 0);
  const magenta = new THREE.Color(1, 0, 1);
  const black = new THREE.Color(0, 0, 0);
  for (let i = 0; i < 60; i++) {
    tint.step({ dt: 1 / 60, dark: false, power: 1, led: 0, blinder: 0, primary: green, accent: magenta }, baseSky, baseGround);
  }
  const savedSky = tint.sky.clone();
  const savedGround = tint.ground.clone();
  tint.step({ dt: 1 / 60, dark: false, power: 1, led: 0, blinder: 0, primary: black, accent: black }, baseSky, baseGround);
  assert.ok(tint.sky.g > baseSky.g + 0.2, 'primary green tint retained');
  assert.ok(tint.ground.r > baseGround.r + 0.1, 'accent magenta tint retained');
  assert.ok(Math.abs(tint.sky.g - savedSky.g) < 0.05);
  assert.ok(Math.abs(tint.ground.r - savedGround.r) < 0.05);
});

test('non-finite inputs do not poison the tint and reset clears state', () => {
  const tint = new XrRoomTint();
  const cyan = new THREE.Color(0, 1, 1);
  const amber = new THREE.Color(1, 0.5, 0);
  tint.step({ dt: 1 / 30, dark: false, power: 1, led: 1, blinder: 0, primary: cyan, accent: amber }, baseSky, baseGround);
  const prevLevel = tint.level;
  tint.step({ dt: NaN, dark: false, power: NaN, led: Infinity, blinder: -1, primary: new THREE.Color(NaN, 0, 1), accent: new THREE.Color(Infinity, 0, 0) }, baseSky, baseGround);
  assert.ok(Number.isFinite(tint.level) && Number.isFinite(tint.lift));
  assert.ok(Number.isFinite(tint.sky.r) && Number.isFinite(tint.sky.g) && Number.isFinite(tint.sky.b));
  assert.ok(Number.isFinite(tint.ground.r) && Number.isFinite(tint.ground.g) && Number.isFinite(tint.ground.b));
  assert.equal(tint.level, prevLevel);
  tint.reset();
  assert.equal(tint.level, 0);
  assert.equal(tint.lift, 1);
  tint.step({ dt: 1 / 60, dark: false, power: 0, led: 0, blinder: 0, primary: new THREE.Color(0, 0, 0), accent: new THREE.Color(0, 0, 0) }, baseSky, baseGround);
  assert.equal(tint.sky.getHex(), baseSky.getHex());
  assert.equal(tint.ground.getHex(), baseGround.getHex());
});
