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

const { sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const { getDemoPosition } = await compiler.ssrLoadModule('/src/data/demoShow.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { makeShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { createStageModel, upsertStageModel } = await compiler.ssrLoadModule('/src/data/stageModels.ts');
const { MAX_XR_HANDOFF_SHOW_BYTES, XR_HANDOFF_TTL_MS, XR_HANDOFF_MAX_FUTURE_SKEW_MS, verifyXrHandoffEnvelope } = await compiler.ssrLoadModule('/src/xr/xrHandoff.ts');
const { verifyXrHandoffRecord } = await compiler.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
const {
  deriveXrCustomAmbience,
  deriveXrShowViewpoints,
  ensureClearXrViewpoints,
  IDENTITY_XR_AMBIENCE,
  nextClearXrViewpoint,
  synthesizeFallbackFohViewpoint,
} = await compiler.ssrLoadModule('/src/xr/xrShowChoreography.ts');
const { SIGNAL_TOWER } = await compiler.ssrLoadModule('/src/data/signalTower.ts');
const { createXrLookDeckState, evaluateXrLookDeck, stepXrLookDeck } = await compiler.ssrLoadModule('/src/xr/xrShowLooks.ts');
const { XR_SHOW_CONTROL_ROWS, xrShowKeyboardAction } = await compiler.ssrLoadModule('/src/xr/xrShowInput.ts');
const { UserModelManager } = await compiler.ssrLoadModule('/src/engine/userModels.ts');

test('verifyXrHandoffRecord accepts valid v21 show payloads and rejects tampered, corrupt, or oversized records', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  rig.name = 'Custom Club XR';
  const digest = 'a'.repeat(64);
  const model = createStageModel({ name: 'DJ Riser', assetSha256: digest, bounds: { min: [-1, 0, -1], max: [1, 1.2, 1] }, sourceUnit: 'm' });
  const stage = upsertStageModel(rig, undefined, model);
  const showFile = makeShowFile(rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id, undefined, undefined, undefined, stage);
  const showJson = JSON.stringify(showFile);
  const showSha256 = await sha256(new TextEncoder().encode(showJson));

  const valid = await verifyXrHandoffRecord({
    id: 'walk-valid-1',
    showJson,
    showSha256,
    assetDigests: [digest],
    createdAt: Date.now(),
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.parsed.version, 21);
  assert.equal(valid.parsed.rig.name, 'Custom Club XR');
  assert.equal(valid.parsed.stage.layout.models.length, 1);

  // Tampered digest rejected
  const tampered = await verifyXrHandoffRecord({
    id: 'walk-bad-digest',
    showJson: showJson + ' ',
    showSha256,
    assetDigests: [digest],
    createdAt: Date.now(),
  });
  assert.equal(tampered.ok, false);

  // Bad asset digest rejected
  const badAsset = await verifyXrHandoffRecord({
    id: 'walk-bad-asset',
    showJson,
    showSha256,
    assetDigests: ['not-a-sha256'],
    createdAt: Date.now(),
  });
  assert.equal(badAsset.ok, false);

  // Missing showSha256 rejected (digest cannot be bypassed)
  const missingDigest = await verifyXrHandoffRecord({
    id: 'walk-missing-digest',
    showJson,
    assetDigests: [digest],
    createdAt: Date.now(),
  });
  assert.equal(missingDigest.ok, false);

  // Expired record (> 24h TTL) rejected on read
  const expired = await verifyXrHandoffRecord({
    id: 'walk-expired',
    showJson,
    showSha256,
    assetDigests: [digest],
    createdAt: Date.now() - XR_HANDOFF_TTL_MS - 1000,
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.expired, true);

  // Future-dated record (> clock skew tolerance) rejected by pre-parser envelope without invoking parser
  const futureEnv = await verifyXrHandoffEnvelope({
    id: 'walk-future',
    showJson,
    showSha256,
    assetDigests: [digest],
    createdAt: Date.now() + XR_HANDOFF_MAX_FUTURE_SKEW_MS + 60_000,
  });
  assert.equal(futureEnv.ok, false);
  const futureRec = await verifyXrHandoffRecord({
    id: 'walk-future',
    showJson,
    showSha256,
    assetDigests: [digest],
    createdAt: Date.now() + XR_HANDOFF_MAX_FUTURE_SKEW_MS + 60_000,
  });
  assert.equal(futureRec.ok, false);

  // Malformed JSON / invalid show rejected
  const corruptJson = '{"broken":true}';
  const corrupt = await verifyXrHandoffRecord({
    id: 'walk-corrupt',
    showJson: corruptJson,
    showSha256: await sha256(new TextEncoder().encode(corruptJson)),
    assetDigests: [],
    createdAt: Date.now(),
  });
  assert.equal(corrupt.ok, false);

  // Oversized record rejected before JSON.parse
  const huge = await verifyXrHandoffRecord({
    id: 'walk-huge',
    showJson: ' '.repeat(MAX_XR_HANDOFF_SHOW_BYTES + 16),
    showSha256: '0'.repeat(64),
    assetDigests: [],
    createdAt: Date.now(),
  });
  assert.equal(huge.ok, false);
});

test('ensureClearXrViewpoints synthesizes a clear FOH fallback from venue bounds when every landing is blocked', () => {
  for (const rig of Object.values(RIG_TEMPLATES)) {
    // Flood the entire venue floor with huge obstacles so every standard landing is blocked.
    const giantObstacles = [{ x: 0, y: 0, z: 0, radius: 500, height: 100 }];
    const raw = deriveXrShowViewpoints(rig, undefined, giantObstacles);
    assert.ok(raw.every(v => v.blocked), `${rig.name} raw viewpoints should report blocked under total obstruction`);
    const views = ensureClearXrViewpoints(raw, rig);
    assert.equal(views.length, 4);
    const clear = views.filter(v => !v.blocked);
    assert.ok(clear.length >= 1, `${rig.name} must always yield at least one unblocked viewpoint`);
    assert.equal(clear[0].id, 'foh');
    assert.ok(Number.isFinite(clear[0].x) && Number.isFinite(clear[0].z) && Number.isFinite(clear[0].yawRad));

    const directFallback = synthesizeFallbackFohViewpoint(rig);
    assert.equal(directFallback.blocked, false);
    assert.equal(directFallback.id, 'foh');
  }
});

test('XR look deck cycles Auto Show -> Stage Look -> user cues with fades and strictly clamps hostile cues', () => {
  const hostileCue = {
    id: 'hostile-cue',
    name: 'Hostile Strobe Cue',
    tag: 'STROBE',
    accent: '#ff0044',
    fadeSeconds: 0.6,
    state: {
      ...INITIAL_SHOW_STATE,
      strobeRate: 1,
      blinderLevel: 1,
      beamIntensity: 0.9,
      washIntensity: 0.7,
      laser: { ...INITIAL_SHOW_STATE.laser, enabled: true, audienceScan: true, strobe: 1, intensity: 0.9 },
      atmo: { ...INITIAL_SHOW_STATE.atmo, co2Active: true, co2AutoOnDrop: true },
      led: { ...INITIAL_SHOW_STATE.led, visualMode: 'strobe_bars', customMediaUrl: 'blob:http://localhost/evil', customMediaType: 'video' },
    },
  };
  const deck = createXrLookDeckState(true, INITIAL_SHOW_STATE, [hostileCue]);
  assert.equal(deck.looks.length, 3);
  assert.deepEqual(deck.looks.map(l => l.label), ['Auto Show', 'Stage Look', 'Hostile Strobe Cue']);

  const pos = getDemoPosition(200);
  // Start on Auto Show
  const autoOut = evaluateXrLookDeck(deck, INITIAL_SHOW_STATE, pos, RIG_TEMPLATES.club_stage, 1000);
  assert.equal(autoOut.strobeRate, 0);

  // Step forward to Stage Look, then to Hostile Strobe Cue
  stepXrLookDeck(deck, 1, 1000);
  assert.equal(deck.looks[deck.index].label, 'Stage Look');
  stepXrLookDeck(deck, 1, 1100);
  assert.equal(deck.looks[deck.index].label, 'Hostile Strobe Cue');

  // Mid-fade AND post-fade must BOTH enforce XR safety clamp strictly
  for (const t of [1250, 1400, 2000]) {
    const out = evaluateXrLookDeck(deck, INITIAL_SHOW_STATE, pos, RIG_TEMPLATES.club_stage, t);
    assert.equal(out.strobeRate, 0);
    assert.equal(out.laser.strobe, 0);
    assert.equal(out.laser.audienceScan, false);
    assert.ok(out.blinderLevel <= 0.55);
    assert.equal(out.atmo.co2Active, false);
    assert.equal(out.atmo.co2AutoOnDrop, false);
    assert.notEqual(out.led.visualMode, 'strobe_bars');
    assert.equal(out.led.customMediaUrl, null);
  }

  // Step backward wraps cleanly
  stepXrLookDeck(deck, -1, 2100);
  assert.equal(deck.looks[deck.index].label, 'Stage Look');
  stepXrLookDeck(deck, -1, 2200);
  assert.equal(deck.looks[deck.index].label, 'Auto Show');
  stepXrLookDeck(deck, -1, 2300);
  assert.equal(deck.looks[deck.index].label, 'Hostile Strobe Cue');

  // Verify HUD control rows and keyboard shortcuts expose prev-look & next-look
  const ids = XR_SHOW_CONTROL_ROWS.flat().map(c => c.id);
  assert.ok(ids.includes('prev-look'));
  assert.ok(ids.includes('next-look'));
  assert.equal(xrShowKeyboardAction('['), 'prev-look');
  assert.equal(xrShowKeyboardAction(']'), 'next-look');
});

test('UserModelManager exposes generation-scoped load status and abortPendingLoads invalidates late resolutions', async () => {
  const manager = new UserModelManager();
  try {
    const rig = structuredClone(RIG_TEMPLATES.club_stage);
    const model = createStageModel({
      name: 'Slow Prop',
      assetSha256: 'b'.repeat(64),
      bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
      sourceUnit: 'm',
    });

    let resolveSlowBytes;
    const slowResolver = () => new Promise((resolve) => { resolveSlowBytes = resolve; });
    manager.sync(rig, [model], slowResolver);

    const loadingStatus = manager.getLoadStatus();
    assert.equal(loadingStatus.total, 1);
    assert.equal(loadingStatus.loading, 1);
    assert.equal(loadingStatus.placeholder, 1);
    assert.equal(loadingStatus.settled, false);

    const waitPromise = manager.waitForModelsSettled();
    const aborted = manager.abortPendingLoads();
    assert.equal(aborted.settled, true);
    assert.equal(aborted.loading, 0);
    assert.equal(aborted.placeholder, 1);
    assert.equal(aborted.failed, 1);

    const waited = await waitPromise;
    assert.equal(waited.settled, true);
    assert.equal(waited.placeholder, 1);

    // Resolving the old slow bytes after abortPendingLoads must NOT attach or mark loaded.
    resolveSlowBytes?.(undefined);
    await new Promise((r) => setTimeout(r, 20));
    const afterLate = manager.getLoadStatus();
    assert.equal(afterLate.loaded, 0);
    assert.equal(afterLate.placeholder, 1);
    assert.equal(afterLate.settled, true);
  } finally {
    manager.dispose();
  }
});

test('XR3 deriveXrCustomAmbience returns identity for Signal Tower, bounded scalars for custom venues, and never mutates rigs', () => {
  const signalCopy = structuredClone(SIGNAL_TOWER);
  signalCopy.name = 'Renamed Signal Tower Copy';
  const beforeJson = JSON.stringify(signalCopy);
  assert.deepEqual(deriveXrCustomAmbience(SIGNAL_TOWER, true), IDENTITY_XR_AMBIENCE);
  assert.deepEqual(deriveXrCustomAmbience(signalCopy, true), IDENTITY_XR_AMBIENCE);
  assert.deepEqual(deriveXrCustomAmbience(RIG_TEMPLATES.club_stage, false), IDENTITY_XR_AMBIENCE);
  assert.equal(JSON.stringify(signalCopy), beforeJson);

  for (const rig of Object.values(RIG_TEMPLATES)) {
    const snapshot = JSON.stringify(rig);
    const amb = deriveXrCustomAmbience(rig, true);
    assert.equal(JSON.stringify(rig), snapshot, 'deriveXrCustomAmbience must never mutate input rig');
    assert.ok(Number.isFinite(amb.ambientGain) && amb.ambientGain >= 1 && amb.ambientGain <= 1.25);
    assert.ok(Number.isFinite(amb.orientationFloor) && amb.orientationFloor >= 0.26 && amb.orientationFloor <= 0.35);
    assert.ok(Number.isFinite(amb.fogScale) && amb.fogScale >= 0.55 && amb.fogScale <= 1);
    assert.ok(Number.isFinite(amb.keyFloor) && amb.keyFloor >= 0 && amb.keyFloor <= 20);
  }
});

test('XR3 nextClearXrViewpoint skips blocked and current viewpoints cleanly', () => {
  const views = [
    { id: 'front-row', label: 'Front Row', blocked: false },
    { id: 'foh', label: 'FOH', blocked: false },
    { id: 'on-stage', label: 'On-Stage', blocked: true },
    { id: 'balcony', label: 'Balcony', blocked: false },
  ];
  assert.equal(nextClearXrViewpoint(views, 'front-row')?.id, 'foh');
  assert.equal(nextClearXrViewpoint(views, 'foh')?.id, 'balcony');
  assert.equal(nextClearXrViewpoint(views, 'balcony')?.id, 'front-row');
  assert.equal(nextClearXrViewpoint([{ id: 'foh', label: 'FOH', blocked: false }], 'foh'), null);
});
