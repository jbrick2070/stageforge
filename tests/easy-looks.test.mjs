import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { EASY_COMING_SOON, EASY_LOOK_PRESETS, easyLookToPatches } = await vite.ssrLoadModule('/src/data/easyLooks.ts');
const { COLOR_PALETTES, INITIAL_SHOW_STATE } = await vite.ssrLoadModule('/src/data/showSeed.ts');

const ALLOWED_MOVES = new Set(['manual', 'fan', 'sweep', 'circle', 'figure8', 'flyout', 'wave', 'ballyhoo', 'crowd_scan']);
const ALLOWED_SPLITS = new Set(['solid', 'alternate', 'gradient', 'rainbow']);
const ALLOWED_LASERS = new Set(['off', 'liquid_sky', 'tunnel', 'fan', 'wave', 'matrix', 'starburst', 'horizon', 'dual_cones']);
const ALLOWED_LEDS = new Set(['tunnel', 'cybergrid', 'spectrum', 'plasma', 'mandala']);

test('ten Easy Build looks are distinct, bounded, strobe-free, and never scan the audience', () => {
  assert.equal(EASY_LOOK_PRESETS.length, 10);
  assert.equal(new Set(EASY_LOOK_PRESETS.map((p) => p.id)).size, 10);
  assert.equal(EASY_COMING_SOON.length, 6);
  assert.equal(new Set(EASY_COMING_SOON.map((p) => p.id)).size, 6);

  const unsafeCurrent = {
    ...INITIAL_SHOW_STATE,
    movingGroups: { beam: { manualPan: 0.4, focusMarkId: 'm1' } },
    laser: { ...INITIAL_SHOW_STATE.laser, enabled: true, pattern: 'fan', intensity: 0.33, strobe: 0.9, audienceScan: true },
    led: { ...INITIAL_SHOW_STATE.led, visualMode: 'tunnel' },
  };

  for (const preset of EASY_LOOK_PRESETS) {
    assert.ok(Number.isInteger(preset.mood) && preset.mood >= 0 && preset.mood < COLOR_PALETTES.length, preset.id);
    for (const k of ['haze', 'beam', 'wash', 'zoom', 'speed', 'spread', 'laserLevel']) {
      assert.ok(preset[k] >= 0 && preset[k] <= 1, `${preset.id}.${k}=${preset[k]}`);
    }
    assert.ok(ALLOWED_MOVES.has(preset.move), `${preset.id}.move`);
    assert.ok(ALLOWED_SPLITS.has(preset.split), `${preset.id}.split`);
    assert.ok(ALLOWED_LASERS.has(preset.laser), `${preset.id}.laser`);
    assert.ok(ALLOWED_LEDS.has(preset.led), `${preset.id}.led`);
    assert.notEqual(preset.led, 'strobe_bars');

    const patch = easyLookToPatches(preset, unsafeCurrent);
    assert.equal(patch.state.strobeRate, 0, preset.id);
    assert.equal(patch.state.blinderLevel, 0, preset.id);
    assert.deepEqual(patch.state.movingGroups, {}, `${preset.id} clears per-group overrides`);
    assert.equal(patch.state.laser.strobe, 0, preset.id);
    assert.equal(patch.state.laser.audienceScan, false, `${preset.id} forces audienceScan false`);
    assert.equal(patch.atmo.hazeLevel, preset.haze, preset.id);
    assert.equal(patch.led.visualMode, preset.led, preset.id);
    if (preset.laser === 'off') {
      assert.equal(patch.state.laser.enabled, false, preset.id);
      assert.equal(patch.state.laser.pattern, 'fan', `${preset.id} preserves pattern when off`);
      assert.equal(patch.state.laser.intensity, 0.33, `${preset.id} preserves intensity when off`);
    } else {
      assert.equal(patch.state.laser.enabled, true, preset.id);
      assert.equal(patch.state.laser.pattern, preset.laser, preset.id);
      assert.equal(patch.state.laser.intensity, preset.laserLevel, preset.id);
    }
  }
});

test('easyLookToPatches preserves tour_text and custom LED visual modes', () => {
  const sample = EASY_LOOK_PRESETS[0];
  for (const mode of ['tour_text', 'custom']) {
    const patch = easyLookToPatches(sample, {
      ...INITIAL_SHOW_STATE,
      led: { ...INITIAL_SHOW_STATE.led, visualMode: mode },
    });
    assert.deepEqual(patch.led, {}, `mode=${mode}`);
  }
});
