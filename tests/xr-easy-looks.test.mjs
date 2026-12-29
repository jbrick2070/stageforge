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

const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { EASY_LOOK_PRESETS } = await compiler.ssrLoadModule('/src/data/easyLooks.ts');
const { XR_SHOW_MAX_BLINDER, XR_SHOW_MAX_LED_SPEED, XR_SHOW_MAX_SMOKE } = await compiler.ssrLoadModule('/src/data/demoLooks.ts');
const { buildEasyXrLookEntries } = await compiler.ssrLoadModule('/src/xr/xrEasyLooks.ts');
const { buildXrLookDeck, createXrLookDeckState, stepXrLookDeck, evaluateXrLookDeck } = await compiler.ssrLoadModule('/src/xr/xrShowLooks.ts');

test('Sprint 185: buildEasyXrLookEntries returns 10 independent, safe, distinct looks without mutating baseState', () => {
  const baseState = structuredClone(INITIAL_SHOW_STATE);
  baseState.strobeRate = 0.8;
  baseState.blinderLevel = 0.95;
  baseState.atmo = { ...baseState.atmo, co2Active: true, co2AutoOnDrop: true, smokeOutput: 0.9 };
  baseState.laser = { ...baseState.laser, strobe: 0.7, audienceScan: true, tilt: 0.1, spreadY: 0.95 };
  baseState.led = {
    ...baseState.led,
    visualMode: 'tour_text',
    tourText: 'MY NIGHT',
    speed: 0.95,
  };
  const snapshot = structuredClone(baseState);

  const entries = buildEasyXrLookEntries(baseState);
  assert.equal(entries.length, 10);
  assert.deepEqual(baseState, snapshot, 'baseState must never be mutated');

  const ids = new Set(entries.map((e) => e.id));
  const labels = new Set(entries.map((e) => e.label));
  assert.equal(ids.size, 10);
  assert.equal(labels.size, 10);
  assert.deepEqual(
    entries.map((e) => e.label),
    EASY_LOOK_PRESETS.map((p) => p.title),
  );

  const signatures = new Set();
  for (const entry of entries) {
    assert.equal(entry.mode, 'static');
    assert.ok(entry.state);
    const s = entry.state;
    assert.equal(s.strobeRate, 0);
    assert.ok(s.blinderLevel <= XR_SHOW_MAX_BLINDER);
    assert.equal(s.atmo.co2Active, false);
    assert.equal(s.atmo.co2AutoOnDrop, false);
    assert.ok(s.atmo.smokeOutput <= XR_SHOW_MAX_SMOKE);
    assert.equal(s.laser.strobe, 0);
    assert.equal(s.laser.audienceScan, false);
    assert.ok(s.laser.tilt >= 0.66, `${entry.id} laser tilt ${s.laser.tilt} < 0.66`);
    assert.ok(s.laser.spreadY <= 0.34, `${entry.id} laser spreadY ${s.laser.spreadY} > 0.34`);
    assert.ok(s.led.speed <= XR_SHOW_MAX_LED_SPEED);
    assert.equal(s.led.visualMode, 'tour_text', 'tour_text must be preserved');
    assert.equal(s.led.tourText, 'MY NIGHT');
    assert.equal(s.led.customMediaUrl, null);
    signatures.add(JSON.stringify({
      beam: s.beamIntensity,
      wash: s.washIntensity,
      zoom: s.beamZoom,
      move: s.movementMode,
      speed: s.movementSpeed,
      spread: s.movementSpread,
      split: s.colorSplitMode,
      prism: s.goboPrism,
      laser: [s.laser.enabled, s.laser.pattern, s.laser.intensity],
      primary: s.primaryColor,
      accent: s.accentColor,
      haze: s.atmo.hazeLevel,
    }));
  }
  assert.equal(signatures.size, 10, 'all ten Easy looks must be pairwise distinct');
});

test('Sprint 185: buildXrLookDeck appends sanitized extraLooks, preserves 4-arg callers, and wraps bidirectionally', () => {
  const base = structuredClone(INITIAL_SHOW_STATE);
  const fourArg = buildXrLookDeck(true, base, [], false);
  assert.deepEqual(fourArg.map((l) => l.id), ['auto', 'stage-look']);

  const extra = buildEasyXrLookEntries(base);
  // Ensure buildXrLookDeck re-sanitizes hostile extra entries too.
  const hostile = structuredClone(extra);
  hostile[0].state.strobeRate = 1;
  hostile[0].state.laser.audienceScan = true;
  hostile[0].state.laser.strobe = 0.8;
  hostile[0].state.laser.tilt = 0.1;
  hostile[0].state.laser.spreadY = 0.9;
  hostile[0].state.led.visualMode = 'custom';
  hostile[0].state.led.customMediaUrl = 'https://evil.example/live.mp4';

  const deck = createXrLookDeckState(true, base, [], false, hostile);
  assert.equal(deck.looks.length, 12);
  assert.equal(deck.looks[0].id, 'auto');
  assert.equal(deck.looks[1].id, 'stage-look');
  assert.equal(deck.looks[2].label, 'Liquid Sky');
  assert.equal(deck.looks[11].label, 'Twin Cones');
  assert.equal(deck.looks[2].state.strobeRate, 0);
  assert.equal(deck.looks[2].state.laser.audienceScan, false);
  assert.equal(deck.looks[2].state.laser.strobe, 0);
  assert.ok(deck.looks[2].state.laser.tilt >= 0.66);
  assert.ok(deck.looks[2].state.laser.spreadY <= 0.34);
  assert.equal(deck.looks[2].state.led.visualMode, 'spectrum');
  assert.equal(deck.looks[2].state.led.customMediaUrl, null);

  // Bidirectional wrap around all 12 entries
  assert.equal(stepXrLookDeck(deck, -1, 1000).label, 'Twin Cones');
  assert.equal(deck.index, 11);
  assert.equal(stepXrLookDeck(deck, 1, 2000).label, 'Auto Show');
  assert.equal(deck.index, 0);

  // Fade evaluation remains strictly clamped
  stepXrLookDeck(deck, 1, 3000); // Stage Look
  stepXrLookDeck(deck, 1, 3100); // Liquid Sky
  const midFade = evaluateXrLookDeck(deck, base, { timeSeconds: 10, bar: 4, beat: 16, energy: 0.7, sectionId: 'drop', sectionLabel: 'Drop', beforeDownbeat: false, finished: false }, false, 3300);
  assert.equal(midFade.strobeRate, 0);
  assert.equal(midFade.laser.audienceScan, false);
  assert.equal(midFade.atmo.co2Active, false);
});

test('Wave 1B (M1): only built-in looks set builtIn provenance, never user cues with spoofed ids', () => {
  const base = structuredClone(INITIAL_SHOW_STATE);
  const easyEntries = buildEasyXrLookEntries(base);
  const spoofedCues = [
    { id: 'auto', name: 'Secret Club Show', fadeSeconds: 1, state: base },
    { id: 'stage-look', name: 'Private Client Venue', fadeSeconds: 1, state: base },
    { id: 'recorded-take', name: 'Unreleased Song', fadeSeconds: 1, state: base },
    { id: 'easy-look:custom', name: 'NDA Festival', fadeSeconds: 1, state: base },
  ];
  const deck = buildXrLookDeck(true, base, spoofedCues, true, easyEntries);
  const builtIns = deck.filter((entry) => entry.builtIn === true);
  assert.equal(builtIns.length, 3 + easyEntries.length);
  const cueEntries = deck.slice(-spoofedCues.length);
  for (const entry of cueEntries) {
    assert.equal(entry.builtIn, undefined, `cue ${entry.id} must not be marked builtIn`);
  }
});

test('Sprint 196: loadCustomStageForXrWalk ?build= stays usable with the 2-entry base deck when extraLooks are absent or valid', async () => {
  const { EASY_KITS } = await compiler.ssrLoadModule('/src/data/easyBuild.ts');
  const { encodeEasyRecipe } = await compiler.ssrLoadModule('/src/data/easyShare.ts');
  const { loadCustomStageForXrWalk } = await compiler.ssrLoadModule('/src/xr/xrHandoff.ts');
  const encoded = encodeEasyRecipe(EASY_KITS.empty);
  const walk = await loadCustomStageForXrWalk(`?build=${encoded}`);
  assert.equal(walk.isCustom, true);
  assert.equal(walk.isEasyBuild, true);
  assert.ok(Array.isArray(walk.extraLooks) && walk.extraLooks.length === 10);
  // Base deck without extraLooks still yields a safe two-entry fallback deck
  const fallbackDeck = buildXrLookDeck(true, walk.showState, walk.cues, false, undefined);
  assert.deepEqual(fallbackDeck.map((l) => l.id), ['auto', 'stage-look']);
  // Corrupt ?build= falls back cleanly to Signal Tower with a user-facing notice
  const badWalk = await loadCustomStageForXrWalk('?build=not-a-valid-recipe!!!');
  assert.equal(badWalk.isCustom, false);
  assert.ok(badWalk.fallbackNotice && badWalk.fallbackNotice.length > 0);
});
