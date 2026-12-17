import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

let server;
let qualityPolicy;
let renderSettings;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  qualityPolicy = await server.ssrLoadModule('/src/engine/qualityPolicy.ts');
  renderSettings = await server.ssrLoadModule('/src/engine/renderSettings.ts');
});

after(async () => {
  if (server) await server.close();
});

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe('Wave D2: qualityPolicy (DL4-DL6)', () => {
  it('preserves DEFAULT_RENDER_SETTINGS and parseRenderSettings contracts untouched (DL4)', () => {
    const def = renderSettings.DEFAULT_RENDER_SETTINGS;
    assert.equal(def.deckSheen, false);
    assert.equal(def.ledAngularResponse, false);
    assert.equal(def.crowdLighting, false);
    assert.equal(def.prismPools, false);
    assert.equal(def.litPuffs, false);
    assert.equal(def.ildaScanEnergy, false);
    assert.equal(def.bloom, 'auto');
    assert.equal(def.aa, 'auto');
    assert.deepEqual(renderSettings.parseRenderSettings(null), def);
  });

  it('migrates fresh install to Auto and legacy render.v1-only install to Custom without silent overrides (DL4)', () => {
    const freshStorage = createMemoryStorage();
    const fresh = qualityPolicy.loadInitialQualityState(freshStorage);
    assert.equal(fresh.preset, 'auto');
    assert.equal(fresh.migratedFromLegacy, false);
    assert.equal(qualityPolicy.shouldOfferBalancedUpgrade(fresh, 'high'), false);

    const legacyStorage = createMemoryStorage({
      [renderSettings.RENDER_SETTINGS_STORAGE_KEY]: JSON.stringify({
        bloom: 'half',
        aa: 'fxaa',
        deckSheen: false,
        crowdLighting: true,
        prismPools: false,
        fallingCo2: true,
      }),
    });
    const migrated = qualityPolicy.loadInitialQualityState(legacyStorage);
    assert.equal(migrated.preset, 'custom');
    assert.equal(migrated.migratedFromLegacy, true);
    assert.equal(migrated.dismissedBalancedOffer, false);
    assert.equal(migrated.presentationBase, 'performance');
    assert.equal(qualityPolicy.shouldOfferBalancedUpgrade(migrated, 'high'), true);
    assert.equal(qualityPolicy.shouldOfferBalancedUpgrade(migrated, 'low'), false);

    // Zero silent overrides on migrated custom state:
    const resolved = qualityPolicy.resolveEffectiveQuality({
      preset: migrated.preset,
      baseSettings: migrated.baseSettings,
      tier: 'high',
      prefersReducedMotion: false,
      presentationBase: migrated.presentationBase,
    });
    assert.equal(resolved.effectivePreset, 'custom');
    assert.equal(resolved.effectiveSettings.bloom, 'half');
    assert.equal(resolved.effectiveSettings.aa, 'fxaa');
    assert.equal(resolved.effectiveSettings.deckSheen, false);
    assert.equal(resolved.effectiveSettings.crowdLighting, true);
    assert.equal(resolved.effectiveSettings.fallingCo2, true);
    assert.deepEqual(resolved.presentation, {
      fixtureProxies: false,
      showCoupledFill: false,
      ledHdrGain: false,
      contactGrounding: false,
    });
  });

  it('enforces locked DL5 preset matrix across Performance, Balanced, Cinematic, and Auto (high/low)', () => {
    const base = { ...renderSettings.DEFAULT_RENDER_SETTINGS };

    // Auto on high tier -> Balanced (never auto-Cinematic)
    const autoHigh = qualityPolicy.resolveEffectiveQuality({
      preset: 'auto',
      baseSettings: base,
      tier: 'high',
      prefersReducedMotion: false,
    });
    assert.equal(autoHigh.effectivePreset, 'balanced');
    assert.equal(autoHigh.effectiveSettings.deckSheen, true);
    assert.equal(autoHigh.effectiveSettings.ledAngularResponse, true);
    assert.equal(autoHigh.effectiveSettings.crowdLighting, true);
    assert.equal(autoHigh.effectiveSettings.prismPools, true);
    assert.equal(autoHigh.effectiveSettings.litPuffs, true);
    assert.equal(autoHigh.effectiveSettings.ildaScanEnergy, true);
    assert.equal(autoHigh.effectiveSettings.fallingCo2, true);
    // The heavier Cinematic passes stay off in Auto and Balanced.
    assert.deepEqual(autoHigh.cinematic, { depthFx: false, contactAo: false, heroShadows: false });
    assert.equal(autoHigh.effectiveSettings.bloom, 'auto');
    assert.equal(autoHigh.effectiveSettings.aa, 'auto');
    assert.deepEqual(autoHigh.presentation, {
      fixtureProxies: true,
      showCoupledFill: true,
      ledHdrGain: true,
      contactGrounding: true,
    });

    // Auto on low tier -> Performance
    const autoLow = qualityPolicy.resolveEffectiveQuality({
      preset: 'auto',
      baseSettings: base,
      tier: 'low',
      prefersReducedMotion: false,
    });
    assert.equal(autoLow.effectivePreset, 'performance');
    assert.equal(autoLow.effectiveSettings.deckSheen, false);
    assert.equal(autoLow.effectiveSettings.ledAngularResponse, false);
    assert.equal(autoLow.effectiveSettings.crowdLighting, false);
    assert.equal(autoLow.effectiveSettings.prismPools, false);
    assert.equal(autoLow.effectiveSettings.litPuffs, false);
    assert.equal(autoLow.effectiveSettings.ildaScanEnergy, false);
    assert.equal(autoLow.effectiveSettings.fallingCo2, false);
    assert.deepEqual(autoLow.cinematic, { depthFx: false, contactAo: false, heroShadows: false });

    // Performance picked by hand on a high tier keeps all four effects off.
    const performanceHigh = qualityPolicy.resolveEffectiveQuality({
      preset: 'performance',
      baseSettings: base,
      tier: 'high',
      prefersReducedMotion: false,
    });
    for (const key of ['prismPools', 'litPuffs', 'ildaScanEnergy', 'fallingCo2']) {
      assert.equal(performanceHigh.effectiveSettings[key], false, `performance ${key}`);
    }
    // Balanced picked by hand matches Auto on high.
    const balancedHigh = qualityPolicy.resolveEffectiveQuality({
      preset: 'balanced',
      baseSettings: base,
      tier: 'high',
      prefersReducedMotion: false,
    });
    for (const key of ['prismPools', 'litPuffs', 'ildaScanEnergy', 'fallingCo2']) {
      assert.equal(balancedHigh.effectiveSettings[key], true, `balanced ${key}`);
    }
    // The shipped defaults stay off, so old saved settings and the Custom base are unchanged.
    assert.equal(base.fallingCo2, false);
    assert.equal(autoLow.effectiveSettings.bloom, 'half');
    assert.equal(autoLow.effectiveSettings.aa, 'fxaa');
    assert.deepEqual(autoLow.presentation, {
      fixtureProxies: false,
      showCoupledFill: false,
      ledHdrGain: false,
      contactGrounding: false,
    });

    // Cinematic -> all 6 optics on + Balanced D3 extras
    const cinematic = qualityPolicy.resolveEffectiveQuality({
      preset: 'cinematic',
      baseSettings: base,
      tier: 'high',
      prefersReducedMotion: false,
    });
    assert.equal(cinematic.effectivePreset, 'cinematic');
    assert.equal(cinematic.effectiveSettings.deckSheen, true);
    assert.equal(cinematic.effectiveSettings.ledAngularResponse, true);
    assert.equal(cinematic.effectiveSettings.crowdLighting, true);
    assert.equal(cinematic.effectiveSettings.prismPools, true);
    assert.equal(cinematic.effectiveSettings.litPuffs, true);
    assert.equal(cinematic.effectiveSettings.ildaScanEnergy, true);
    assert.equal(cinematic.effectiveSettings.fallingCo2, true);
    assert.equal(cinematic.effectiveSettings.bloom, 'auto');
    assert.equal(cinematic.effectiveSettings.aa, 'auto');
    assert.deepEqual(cinematic.presentation, {
      fixtureProxies: true,
      showCoupledFill: true,
      ledHdrGain: true,
      contactGrounding: true,
    });
  });

  it('resolves accessibility and XR surface restrictions AFTER preset selection (DL5)', () => {
    const base = { ...renderSettings.DEFAULT_RENDER_SETTINGS };

    // True colour suppresses cosmetic D3 presentation even on Cinematic
    const trueColourCinematic = qualityPolicy.resolveEffectiveQuality({
      preset: 'cinematic',
      baseSettings: { ...base, trueColour: true },
      tier: 'high',
      prefersReducedMotion: false,
    });
    assert.deepEqual(trueColourCinematic.presentation, {
      fixtureProxies: false,
      showCoupledFill: false,
      ledHdrGain: false,
      contactGrounding: false,
    });

    // Reduced motion suppresses LED HDR gain while retaining static grounding
    const reducedMotionBalanced = qualityPolicy.resolveEffectiveQuality({
      preset: 'balanced',
      baseSettings: base,
      tier: 'high',
      prefersReducedMotion: true,
    });
    assert.equal(reducedMotionBalanced.presentation.ledHdrGain, false);
    assert.equal(reducedMotionBalanced.presentation.contactGrounding, true);

    // XR surface suppresses deckSheen (+2 textures) and desktop D3 extras even on Balanced/Cinematic
    const xrCinematic = qualityPolicy.resolveEffectiveQuality({
      preset: 'cinematic',
      baseSettings: base,
      tier: 'high',
      prefersReducedMotion: false,
      xrSurface: true,
    });
    assert.equal(xrCinematic.effectiveSettings.deckSheen, false);
    assert.deepEqual(xrCinematic.presentation, {
      fixtureProxies: false,
      showCoupledFill: false,
      ledHdrGain: false,
      contactGrounding: false,
    });
  });

  it('materializes effective settings into Custom when editing preset-managed flags, while keeping preset on non-managed edits (DL4)', () => {
    const initial = qualityPolicy.loadInitialQualityState(createMemoryStorage());
    assert.equal(initial.preset, 'auto');

    // Non-managed edit keeps preset = 'auto'
    const afterTrueColour = qualityPolicy.applyQualityRenderEdit(initial, { trueColour: true }, 'high');
    assert.equal(afterTrueColour.preset, 'auto');
    assert.equal(afterTrueColour.baseSettings.trueColour, true);

    // Managed edit from Auto(Balanced) copies Balanced flags into Custom and applies edit
    const afterPrism = qualityPolicy.applyQualityRenderEdit(initial, { prismPools: true }, 'high');
    assert.equal(afterPrism.preset, 'custom');
    assert.equal(afterPrism.presentationBase, 'balanced');
    assert.equal(afterPrism.baseSettings.deckSheen, true);
    assert.equal(afterPrism.baseSettings.ledAngularResponse, true);
    assert.equal(afterPrism.baseSettings.crowdLighting, true);
    assert.equal(afterPrism.baseSettings.prismPools, true);
    assert.equal(afterPrism.baseSettings.litPuffs, true);
    assert.equal(afterPrism.baseSettings.fallingCo2, true);

    // Ticking "Falling CO2 plume" on Auto also turns the level into Custom; it keeps the other three on.
    const afterCo2 = qualityPolicy.applyQualityRenderEdit(initial, { fallingCo2: false }, 'high');
    assert.equal(afterCo2.preset, 'custom');
    assert.equal(afterCo2.baseSettings.fallingCo2, false);
    assert.equal(afterCo2.baseSettings.prismPools, true);
    assert.equal(afterCo2.baseSettings.litPuffs, true);
    assert.equal(afterCo2.baseSettings.ildaScanEnergy, true);
    assert.ok(qualityPolicy.QUALITY_PRESET_MANAGED_KEYS.includes('fallingCo2'));
  });

  it('persists dismiss and preset changes cleanly and rejects hostile quality.v1 payloads (DL4 & DL6)', () => {
    const storage = createMemoryStorage({
      [renderSettings.RENDER_SETTINGS_STORAGE_KEY]: JSON.stringify({ bloom: 'off' }),
    });
    const migrated = qualityPolicy.loadInitialQualityState(storage);
    assert.equal(qualityPolicy.shouldOfferBalancedUpgrade(migrated, 'high'), true);

    const dismissed = qualityPolicy.dismissBalancedUpgradeOffer(migrated);
    qualityPolicy.saveQualityRecord(dismissed, storage);
    const reloadedDismissed = qualityPolicy.loadInitialQualityState(storage);
    assert.equal(reloadedDismissed.preset, 'custom');
    assert.equal(reloadedDismissed.dismissedBalancedOffer, true);
    assert.equal(qualityPolicy.shouldOfferBalancedUpgrade(reloadedDismissed, 'high'), false);

    // Selecting Balanced clears legacy migration and persists cleanly
    const upgraded = qualityPolicy.selectQualityPreset(reloadedDismissed, 'balanced', 'high');
    qualityPolicy.saveQualityRecord(upgraded, storage);
    const reloadedBalanced = qualityPolicy.loadInitialQualityState(storage);
    assert.equal(reloadedBalanced.preset, 'balanced');
    assert.equal(reloadedBalanced.migratedFromLegacy, false);

    // Hostile quality payload falls back cleanly to migrated custom when render.v1 exists, or auto when absent
    assert.equal(qualityPolicy.parseQualityRecord({ preset: '__proto__' }), null);
    assert.equal(qualityPolicy.parseQualityRecord(['balanced']), null);
    const hostileStore = createMemoryStorage({ [qualityPolicy.QUALITY_PRESET_STORAGE_KEY]: '{"preset":"ultra"}' });
    assert.equal(qualityPolicy.loadInitialQualityState(hostileStore).preset, 'auto');

    // GPU diagnostics formatter never reports 0 ms for unsupported/lost/disjoint (DL6)
    assert.equal(qualityPolicy.formatGpuDiagnosticsBadge({ status: 'unsupported', lastGpuMs: 0 }), 'GPU timer unavailable');
    assert.equal(qualityPolicy.formatGpuDiagnosticsBadge({ status: 'lost', lastGpuMs: 2.3 }), 'GPU timer lost');
    assert.equal(qualityPolicy.formatGpuDiagnosticsBadge({ status: 'ok', lastGpuMs: 1.5, disjoint: true }), 'GPU timer disjoint');
    assert.equal(qualityPolicy.formatGpuDiagnosticsBadge({ status: 'ok', lastGpuMs: null }), 'GPU timer ready');
    assert.equal(qualityPolicy.formatGpuDiagnosticsBadge({ status: 'ok', lastGpuMs: 3.45 }), 'GPU 3.5 ms');
    assert.equal(
      qualityPolicy.formatQualityReadout({ preset: 'auto', effectivePreset: 'balanced', tier: 'high' }),
      'Auto → Balanced · High tier',
    );
  });

  it('Auto steps up to Cinematic only on the high tier with autoLevel, and Custom materialises it (Sprint 97)', () => {
    const base = renderSettings.DEFAULT_RENDER_SETTINGS;
    const common = { baseSettings: base, prefersReducedMotion: false };
    const plain = qualityPolicy.resolveEffectiveQuality({ ...common, preset: 'auto', tier: 'high' });
    assert.equal(plain.effectivePreset, 'balanced');
    const up = qualityPolicy.resolveEffectiveQuality({ ...common, preset: 'auto', tier: 'high', autoLevel: 'cinematic' });
    assert.equal(up.effectivePreset, 'cinematic');
    assert.equal(up.preset, 'auto');
    const low = qualityPolicy.resolveEffectiveQuality({ ...common, preset: 'auto', tier: 'low', autoLevel: 'cinematic' });
    assert.equal(low.effectivePreset, 'performance');
    const picked = qualityPolicy.resolveEffectiveQuality({ ...common, preset: 'balanced', tier: 'high', autoLevel: 'cinematic' });
    assert.equal(picked.effectivePreset, 'balanced');
    assert.equal(qualityPolicy.resolveConcretePreset('auto', 'high', 'cinematic'), 'cinematic');
    assert.equal(qualityPolicy.resolveConcretePreset('auto', 'high'), 'balanced');
    assert.equal(qualityPolicy.formatQualityReadout({ preset: 'auto', effectivePreset: up.effectivePreset, tier: 'high' }), 'Auto → Cinematic · High tier');

    const state = { preset: 'auto', migratedFromLegacy: false, dismissedBalancedOffer: true, presentationBase: 'balanced', baseSettings: base, autoLevel: 'cinematic' };
    const custom = qualityPolicy.selectQualityPreset(state, 'custom', 'high');
    assert.equal(custom.preset, 'custom');
    assert.equal(custom.cinematicFlags.heroShadows, true);
    assert.equal(custom.autoLevel, undefined);
    const edited = qualityPolicy.applyQualityRenderEdit(state, { prismPools: false }, 'high');
    assert.equal(edited.preset, 'custom');
    assert.equal(edited.baseSettings.prismPools, false);
    assert.equal(edited.cinematicFlags.heroShadows, true);

    assert.equal(qualityPolicy.isAutoQuietNotice('Cinematic dropped MSAA (VRAM cap)'), true);
    assert.equal(qualityPolicy.isAutoQuietNotice('Preparing cinematic look'), true);
    assert.equal(qualityPolicy.isAutoQuietNotice('Saved'), false);
    const g = { preset: 'auto', tier: 'high', coarsePointer: false, automated: false, optIn: false };
    assert.equal(qualityPolicy.shouldRunAutoStepUp(g), true);
    assert.equal(qualityPolicy.shouldRunAutoStepUp({ ...g, automated: true }), false);
    assert.equal(qualityPolicy.shouldRunAutoStepUp({ ...g, automated: true, optIn: true }), true);
    assert.equal(qualityPolicy.shouldRunAutoStepUp({ ...g, coarsePointer: true }), false);
    assert.equal(qualityPolicy.shouldRunAutoStepUp({ ...g, tier: 'low' }), false);
    assert.equal(qualityPolicy.shouldRunAutoStepUp({ ...g, preset: 'balanced' }), false);
  });
});
