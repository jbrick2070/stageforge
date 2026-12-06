import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const ROOT = path.resolve(import.meta.dirname, '..');

async function loadModules() {
  const server = await createServer({
    root: ROOT,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const clampMod = await server.ssrLoadModule('/src/engine/xrRenderClamp.ts');
    const presetsMod = await server.ssrLoadModule('/src/data/presets.ts');
    return { clampMod, presetsMod };
  } finally {
    await server.close();
  }
}

test('clampXrRenderStateInto clamps all unsafe XR stimuli without mutating authored ShowState or leaking stale optional keys', async () => {
  const { clampMod, presetsMod } = await loadModules();
  const base = presetsMod.INITIAL_SHOW_STATE;
  const scratch = clampMod.createXrRenderStateScratch(base);

  const authored = {
    ...base,
    masterDimmer: 1,
    strobeRate: 0.95,
    blinderLevel: 0.98,
    focusMarkId: 'mark-foh',
    audioMap: {
      mappings: [{
        id: 'm1',
        name: 'Bass Strobe',
        enabled: true,
        source: 'bass',
        target: { group: 'strobe', param: 'strobe' },
        amount: 1,
        attackMs: 10,
        releaseMs: 50,
        threshold: 0.1,
        curve: 'linear',
      }],
    },
    laser: {
      ...base.laser,
      enabled: true,
      intensity: 1,
      strobe: 0.85,
      audienceScan: true,
      colorA: '#ff0000',
      projectors: { 'l-1': { beamCount: 16 } },
    },
    atmo: {
      ...base.atmo,
      hazeLevel: 0.7,
      smokeOutput: 0.95,
      co2Active: true,
      co2AutoOnDrop: true,
    },
    led: {
      ...base.led,
      enabled: true,
      visualMode: 'strobe_bars',
      speed: 0.95,
    },
  };

  const out1 = clampMod.clampXrRenderStateInto(authored, scratch);
  assert.equal(out1, scratch.state, 'reuses scratch state with zero allocation');
  assert.equal(out1.audioMap, undefined, 'audioMap suppressed in XR');
  assert.equal(out1.strobeRate, 0, 'strobeRate clamped to 0');
  assert.equal(out1.blinderLevel, clampMod.XR_RENDER_MAX_BLINDER, 'blinderLevel capped at 0.55');
  assert.equal(out1.laser.strobe, 0, 'laser strobe clamped to 0');
  assert.equal(out1.laser.audienceScan, false, 'laser audienceScan disabled');
  assert.equal(out1.atmo.smokeOutput, clampMod.XR_RENDER_MAX_SMOKE, 'smokeOutput capped at 0.12');
  assert.equal(out1.atmo.co2Active, false, 'co2Active forced false');
  assert.equal(out1.atmo.co2AutoOnDrop, false, 'co2AutoOnDrop forced false');
  assert.equal(out1.led.visualMode, 'spectrum', 'strobe_bars replaced with spectrum');
  assert.equal(out1.led.speed, clampMod.XR_RENDER_MAX_LED_SPEED, 'led.speed capped at 0.35');
  assert.equal(out1.focusMarkId, 'mark-foh', 'optional field preserved when present');

  // Authored ShowState must remain completely untouched.
  assert.equal(authored.strobeRate, 0.95);
  assert.equal(authored.blinderLevel, 0.98);
  assert.equal(authored.audioMap?.mappings.length, 1);
  assert.equal(authored.laser.strobe, 0.85);
  assert.equal(authored.laser.audienceScan, true);
  assert.equal(authored.atmo.smokeOutput, 0.95);
  assert.equal(authored.atmo.co2Active, true);
  assert.equal(authored.atmo.co2AutoOnDrop, true);
  assert.equal(authored.led.visualMode, 'strobe_bars');
  assert.equal(authored.led.speed, 0.95);

  // Frame 2 without optional keys must not retain stale keys from Frame 1, and NaN/Infinity must fail safe.
  const hostile = {
    ...base,
    blinderLevel: Number.NaN,
    atmo: { ...base.atmo, smokeOutput: Number.POSITIVE_INFINITY },
    led: { ...base.led, visualMode: 'cybergrid', speed: Number.NaN },
  };
  delete hostile.focusMarkId;
  const out2 = clampMod.clampXrRenderStateInto(hostile, scratch);
  assert.equal(out2, scratch.state, 'same scratch instance reused');
  assert.equal(out2.focusMarkId, undefined, 'stale optional focusMarkId cleared');
  assert.equal(out2.laser.colorA, undefined, 'stale optional laser.colorA cleared');
  assert.equal(out2.laser.projectors, undefined, 'stale optional laser.projectors cleared');
  assert.equal(out2.blinderLevel, 0, 'NaN blinderLevel fails safe to 0');
  assert.equal(out2.atmo.smokeOutput, 0, 'Infinity smokeOutput fails safe to 0');
  assert.equal(out2.led.speed, 0, 'NaN led.speed fails safe to 0');
  assert.equal(out2.led.visualMode, 'cybergrid', 'safe LED mode preserved');
});

test('clampXrRenderBumpInto and scalar render clamps block bump and ArtNet/GDTF bypasses while leaving desktop semantics untouched', async () => {
  const { clampMod } = await loadModules();
  const authoredBump = {
    blinder: true,
    strobe: true,
    co2: true,
    smoke: true,
    laser: true,
    motorDrop: true,
  };
  const bumpScratch = clampMod.createXrRenderBumpScratch();
  const clampedBump = clampMod.clampXrRenderBumpInto(authoredBump, bumpScratch);

  assert.equal(clampedBump.strobe, false, 'strobe bump blocked in XR');
  assert.equal(clampedBump.co2, false, 'CO2 bump blocked in XR');
  assert.equal(clampedBump.blinder, true, 'blinder bump remains bounded downstream');
  assert.equal(clampedBump.smoke, true, 'smoke bump remains bounded downstream');
  assert.equal(clampedBump.laser, true);
  assert.equal(clampedBump.motorDrop, true);
  // Original authored bump never mutated.
  assert.equal(authoredBump.strobe, true);
  assert.equal(authoredBump.co2, true);

  // XR active clamps ArtNet/GDTF/bump render inputs strictly.
  assert.equal(clampMod.clampXrRenderBlinder(1.0, true), 0.55);
  assert.equal(clampMod.clampXrRenderBlinder(0.32, true), 0.32);
  assert.equal(clampMod.clampXrRenderBlinder(Number.NaN, true), 0);
  assert.equal(clampMod.clampXrRenderStrobe(3.8, true), 0);
  assert.equal(clampMod.clampXrRenderSmoke(1.0, true), 0.12);
  assert.equal(clampMod.clampXrRenderCo2(true, true), false);
  assert.equal(clampMod.clampXrRenderLedSpeed(0.9, true), 0.35);
  assert.equal(clampMod.clampXrRenderLedMode('strobe_bars', true), 'spectrum');

  // Desktop (active === false) preserves exact pass-through semantics for physical DMX & preview.
  assert.equal(clampMod.clampXrRenderBlinder(1.0, false), 1.0);
  assert.equal(clampMod.clampXrRenderStrobe(3.8, false), 3.8);
  assert.equal(clampMod.clampXrRenderSmoke(1.0, false), 1.0);
  assert.equal(clampMod.clampXrRenderCo2(true, false), true);
  assert.equal(clampMod.clampXrRenderLedSpeed(0.9, false), 0.9);
  assert.equal(clampMod.clampXrRenderLedMode('strobe_bars', false), 'strobe_bars');
});
