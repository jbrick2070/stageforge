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
const { loadCustomStageForXrWalk, MAX_XR_HANDOFF_SHOW_BYTES, XR_HANDOFF_TTL_MS, XR_HANDOFF_MAX_FUTURE_SKEW_MS, verifyXrHandoffEnvelope } = await compiler.ssrLoadModule('/src/xr/xrHandoff.ts');
const { encodeEasyRecipe } = await compiler.ssrLoadModule('/src/data/easyShare.ts');
const { verifyXrHandoffRecord } = await compiler.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
const {
  deriveXrCustomAmbience,
  deriveXrShowViewpoints,
  easyOnStageLanding,
  easyStageObstacles,
  ensureClearXrViewpoints,
  IDENTITY_XR_AMBIENCE,
  nextClearXrViewpoint,
  synthesizeFallbackFohViewpoint,
} = await compiler.ssrLoadModule('/src/xr/xrShowChoreography.ts');
const { sceneryFeet } = await compiler.ssrLoadModule('/src/data/easyPieces.ts');
const { computeVenueBounds } = await compiler.ssrLoadModule('/src/data/venueBounds.ts');
const { stageSurfaceHeight } = await compiler.ssrLoadModule('/src/data/stageDesign.ts');
const { EASY_KITS, buildRigFromRecipe } = await compiler.ssrLoadModule('/src/data/easyBuild.ts');
const { DETROIT_CONCERT_ACTS, resolveConcertActStage } = await compiler.ssrLoadModule('/src/data/concertSetlist.ts');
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
    assert.equal(views.length, 5);
    const clear = views.filter(v => !v.blocked);
    assert.ok(clear.length >= 1, `${rig.name} must always yield at least one unblocked viewpoint`);
    assert.equal(clear[0].id, 'foh');
    assert.ok(Number.isFinite(clear[0].x) && Number.isFinite(clear[0].z) && Number.isFinite(clear[0].yawRad));

    const directFallback = synthesizeFallbackFohViewpoint(rig);
    const bounds = computeVenueBounds(rig);
    assert.equal(directFallback.blocked, false);
    assert.equal(directFallback.id, 'foh');
    assert.ok(
      clear[0].z > rig.stageDepth / 2 && clear[0].z < bounds.rearZ,
      `${rig.name} fallback z=${clear[0].z} must be between ${rig.stageDepth / 2} and ${bounds.rearZ}`,
    );
  }
});

test('Sprint 149: Easy Build On-Stage lands on clear level deck, avoids scenery/gaps/low truss, and caps huge platforms', () => {
  for (const [id, recipe] of Object.entries(EASY_KITS)) {
    const rig = buildRigFromRecipe(recipe);
    const onStage = deriveXrShowViewpoints(rig).find(v => v.id === 'on-stage');
    assert.ok(!onStage.blocked, `${id} On-Stage should be clear`);
    assert.equal(onStage.floorY, stageSurfaceHeight(rig, onStage.x, onStage.z));
    assert.ok(Math.hypot(onStage.x, onStage.z - 0.6) > 2.1, `${id} On-Stage must clear DJ booth`);
  }

  // Club with a Catwalk far in front
  const clubCatwalk = buildRigFromRecipe({
    ...EASY_KITS.club,
    v: 2,
    pieces: [[1, 'c', 0, 500, 200, 400, 0]],
  });
  const clubSeat = deriveXrShowViewpoints(clubCatwalk).find(v => v.id === 'on-stage');
  assert.ok(!clubSeat.blocked);
  assert.equal(clubSeat.floorY, stageSurfaceHeight(clubCatwalk, clubSeat.x, clubSeat.z));
  assert.ok(Math.hypot(clubSeat.x, clubSeat.z - 0.6) > 2.1);

  // Arena with an arch foot at (0, 3) (arch centred at (3.5, 3))
  const arenaRecipe = { ...EASY_KITS.empty, room: 'arena' };
  const baseArena = buildRigFromRecipe(arenaRecipe);
  const arenaArch = {
    ...baseArena,
    platforms: [{ ...baseArena.platforms[0], depth: 8.4 }],
    props: [{ id: 'a1', kind: 'arch', x: 3.5, z: 3, scale: 1, rotation: 0, color: '#ffffff' }],
  };
  const arenaSeat = deriveXrShowViewpoints(arenaArch).find(v => v.id === 'on-stage');
  assert.ok(!arenaSeat.blocked);
  assert.ok(Math.hypot(arenaSeat.x, arenaSeat.z - 3) > 1, `arch leg clearance violated at (${arenaSeat.x}, ${arenaSeat.z})`);

  // 50% star right on wished place
  const main = baseArena.platforms[0];
  const wishZ = main.z + main.depth / 2 - 1.2;
  const starArena = {
    ...baseArena,
    props: [...(baseArena.props ?? []), { id: 's1', kind: 'star', x: 0, z: wishZ, scale: 0.5, rotation: 0, color: '#ffffff' }],
  };
  const starSeat = deriveXrShowViewpoints(starArena).find(v => v.id === 'on-stage');
  assert.ok(!starSeat.blocked);
  assert.ok(Math.hypot(starSeat.x, starSeat.z - wishZ) > 0.9, 'On-Stage must clear 50% star body');

  // Two raised 2 x 1 m blocks with a gap (and 5 cm gap)
  for (const secondZ of [3.8, 3.6]) {
    const gapRig = {
      ...baseArena,
      platforms: [
        { id: 'b1', name: 'Block 1', x: 0, z: 2.55, width: 2, depth: 1, height: 1.6 },
        { id: 'b2', name: 'Block 2', x: 0, z: secondZ, width: 2, depth: 1, height: 1.6 },
      ],
    };
    const gapSeat = deriveXrShowViewpoints(gapRig).find(v => v.id === 'on-stage');
    if (!gapSeat.blocked) {
      const gapCenterZ = (3.05 + (secondZ - 0.5)) / 2;
      assert.ok(Math.abs(gapSeat.z - gapCenterZ) > 0.45, `seat (${gapSeat.x}, ${gapSeat.z}) must not straddle gap at z=${gapCenterZ}`);
    }
  }

  // Festival with truss at 3.5 m has no clear On-Stage seat
  const lowFestival = buildRigFromRecipe(EASY_KITS.festival);
  lowFestival.trussPods = lowFestival.trussPods.map(p => ({ ...p, baseY: 3.5 }));
  const lowSeat = deriveXrShowViewpoints(lowFestival).find(v => v.id === 'on-stage');
  assert.equal(lowSeat.blocked, true);

  // Huge 1,000 x 1,000 m Easy-named rig answers quickly
  const huge = {
    ...baseArena,
    platforms: [{ id: 'huge', name: 'Huge', x: 0, z: 0, width: 1000, depth: 1000, height: 1.6 }],
  };
  const t0 = performance.now();
  const hugeSeat = easyOnStageLanding(huge, []);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 200, `easyOnStageLanding took ${elapsed.toFixed(1)} ms`);
  assert.equal(hugeSeat.blocked, undefined);
});

test('Sprint 149: easyStageObstacles foot circles match sceneryFeet centres and enclose each foot', () => {
  const baseArena = buildRigFromRecipe({ ...EASY_KITS.empty, room: 'arena' });
  for (const kind of ['marquee', 'arch', 'star', 'tentacle']) {
    const prop = { id: `p-${kind}`, kind, x: 1.5, z: -0.5, scale: 1, rotation: 35, color: '#ffffff' };
    const rig = { ...baseArena, audioRig: { ...baseArena.audioRig, djBooth: false }, floorFx: [], props: [prop] };
    const obstacles = easyStageObstacles(rig);
    const feet = sceneryFeet(kind, prop.x, prop.z, prop.scale, prop.rotation);
    for (const foot of feet) {
      const match = obstacles.find(o => Math.hypot(o.x - foot.cx, o.z - foot.cz) < 0.02);
      assert.ok(match, `${kind} missing obstacle circle at foot (${foot.cx.toFixed(2)}, ${foot.cz.toFixed(2)})`);
      for (const corner of foot.corners) {
        const dist = Math.hypot(corner.x - match.x, corner.z - match.z);
        assert.ok(dist <= match.radius + 0.02, `${kind} foot corner (${dist.toFixed(3)}) outside circle radius ${match.radius}`);
      }
    }
  }
});

test('Sprint 149: Detroit acts and Signal Tower keep exact baseline viewpoints', () => {
  const expected = {"signalTower":[{"id":"front-row","label":"Front Row","x":0,"z":9.705,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.3669898276376881},{"id":"foh","label":"FOH","x":0,"z":34.26,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.11046499973716528},{"x":0,"z":3.6,"floorY":1.8,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":-3.141592653589793,"pitchRad":0.11065722117389565},{"x":-25.5,"z":22,"floorY":4.29,"id":"balcony","label":"Balcony","virtualTier":false,"yawRad":0.8589494538859874,"pitchRad":-0.07379985351373078},{"id":"crowd","label":"In the Crowd","x":-2.2,"z":19.66,"floorY":0,"yawRad":0.11491643336016288,"virtualTier":false,"pitchRad":0.18043549506162876}],"detroit-act-1":[{"id":"front-row","label":"Front Row","x":0,"z":7.055,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.2498087388230468},{"id":"foh","label":"FOH","x":-2.8999999999999995,"z":17.2,"floorY":1.7000000000000002,"yawRad":0.1670336893195774,"virtualTier":false,"pitchRad":0.017197413906417325},{"x":-0.6,"z":2.9000000000000004,"floorY":1,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":3.0850492166449754,"pitchRad":0.05645326383457393},{"id":"balcony","label":"Balcony","x":-5.170000000000001,"z":18.869999999999997,"floorY":3.4,"yawRad":0.26741754978869103,"virtualTier":true,"pitchRad":-0.13211344951415366},{"id":"crowd","label":"In the Crowd","x":-2.8999999999999995,"z":11.5,"floorY":0.68,"yawRad":0.24702365005121862,"virtualTier":false,"pitchRad":0.09415571190322305}],"detroit-act-2":[{"id":"front-row","label":"Front Row","x":0,"z":8.205,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.2390913101257739},{"id":"foh","label":"FOH","x":0,"z":26.47,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.08292237246222078},{"x":-0.6,"z":2.9000000000000004,"floorY":1.2,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":3.0850492166449754,"pitchRad":0.05645326383457393},{"id":"balcony","label":"Balcony","x":-7.700000000000001,"z":28.709999999999997,"floorY":2.8,"yawRad":0.2620326649079221,"virtualTier":true,"pitchRad":-0.06048196878731851},{"id":"crowd","label":"In the Crowd","x":-2.2,"z":15.270000000000001,"floorY":0,"yawRad":0.1430887306373716,"virtualTier":false,"pitchRad":0.12891824789800968}],"detroit-act-3":[{"id":"front-row","label":"Front Row","x":0,"z":3.73,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.3590644422950236},{"id":"foh","label":"FOH","x":0,"z":15.86,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.10054255988417081},{"x":0,"z":0,"floorY":0.6,"blocked":true,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":-3.141592653589793,"pitchRad":0.08314123188844125},{"id":"balcony","label":"Balcony","x":-4.455,"z":17.18,"floorY":1.3,"yawRad":0.25372459659815405,"virtualTier":true,"pitchRad":-0.05066590330884373},{"id":"crowd","label":"In the Crowd","x":-1.47,"z":9.26,"floorY":0,"yawRad":0.157433592897803,"virtualTier":false,"pitchRad":0.14822303513953272}],"detroit-act-4":[{"id":"front-row","label":"Front Row","x":0,"z":9.705,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.3669898276376881},{"id":"foh","label":"FOH","x":0,"z":34.26,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.11046499973716528},{"x":0,"z":3.6,"floorY":1.8,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":-3.141592653589793,"pitchRad":0.11065722117389565},{"x":-25.5,"z":22,"floorY":4.29,"id":"balcony","label":"Balcony","virtualTier":false,"yawRad":0.8589494538859874,"pitchRad":-0.07379985351373078},{"id":"crowd","label":"In the Crowd","x":-2.2,"z":19.66,"floorY":0,"yawRad":0.11491643336016288,"virtualTier":false,"pitchRad":0.18043549506162876}],"detroit-act-5":[{"id":"front-row","label":"Front Row","x":0,"z":10.205,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.28591880516876844},{"id":"foh","label":"FOH","x":0,"z":38.09,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.08381473487168481},{"x":0,"z":4.1,"floorY":2.2,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":-3.141592653589793,"pitchRad":0.038941343097039255},{"id":"balcony","label":"Balcony","x":-38.5,"z":41.37,"floorY":2.4,"yawRad":0.7494802255004469,"virtualTier":true,"pitchRad":-0.007077890685518407},{"id":"crowd","label":"In the Crowd","x":-2.2,"z":21.69,"floorY":0,"yawRad":0.10108353059768405,"virtualTier":false,"pitchRad":0.13674774098445602}],"detroit-act-6":[{"id":"front-row","label":"Front Row","x":0,"z":9.205,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.2752839432963194},{"id":"foh","label":"FOH","x":0,"z":34.129999999999995,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.0818559478934985},{"x":0,"z":3.1,"floorY":1.8,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":-3.141592653589793,"pitchRad":0.044746231454615606},{"id":"balcony","label":"Balcony","x":-14.850000000000001,"z":37.09,"floorY":4.29,"yawRad":0.380831731504788,"virtualTier":false,"pitchRad":-0.06722873209308469},{"id":"crowd","label":"In the Crowd","x":-2.2,"z":19.33,"floorY":0,"yawRad":0.11332509246252975,"virtualTier":false,"pitchRad":0.13285594634726555}],"detroit-act-7":[{"id":"front-row","label":"Front Row","x":0,"z":9.705,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.3669898276376881},{"id":"foh","label":"FOH","x":0,"z":34.26,"floorY":0,"yawRad":0,"virtualTier":false,"pitchRad":0.11046499973716528},{"x":0,"z":3.6,"floorY":1.8,"id":"on-stage","label":"On-Stage","virtualTier":false,"yawRad":-3.141592653589793,"pitchRad":0.11065722117389565},{"x":-25.5,"z":22,"floorY":4.29,"id":"balcony","label":"Balcony","virtualTier":false,"yawRad":0.8589494538859874,"pitchRad":-0.07379985351373078},{"id":"crowd","label":"In the Crowd","x":-2.2,"z":19.66,"floorY":0,"yawRad":0.11491643336016288,"virtualTier":false,"pitchRad":0.18043549506162876}]};
  assert.deepEqual(deriveXrShowViewpoints(SIGNAL_TOWER), expected.signalTower);
  for (const act of DETROIT_CONCERT_ACTS) {
    assert.deepEqual(deriveXrShowViewpoints(resolveConcertActStage(act).rig), expected[act.id], act.id);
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
  assert.equal(nextClearXrViewpoint(views, 'spot')?.id, 'front-row');
  assert.equal(nextClearXrViewpoint([{ id: 'foh', label: 'FOH', blocked: false }], 'foh'), null);
});

test('Sprint 151: loadCustomStageForXrWalk opens ?build= links directly and falls back safely on bad links', async () => {
  const club = { ...EASY_KITS.club, name: 'Neon // Club' };
  const enc = encodeEasyRecipe(club);
  const walk = await loadCustomStageForXrWalk(`?build=${enc}`);
  assert.equal(walk.isCustom, true);
  assert.equal(walk.title, 'Neon Club');
  assert.equal(walk.rig.venue, 'club');
  assert.equal(walk.rig.name, 'Easy Build stage');
  assert.equal(walk.cues.length, 0);
  assert.equal(walk.showState.atmo.hazeLevel, club.haze);
  assert.equal(walk.showState.led.tourText, 'Neon // Club');

  const unnamed = await loadCustomStageForXrWalk(`?build=${encodeEasyRecipe(EASY_KITS.club)}`);
  assert.equal(unnamed.title, 'Your stage');

  for (const bad of ['?build=', `?build=${enc.slice(0, 10)}`, `?build=${'A'.repeat(3000)}`]) {
    const fb = await loadCustomStageForXrWalk(bad);
    assert.equal(fb.isCustom, false, bad);
    assert.equal(fb.title, 'Signal Tower', bad);
    assert.equal(fb.fallbackNotice, 'That stage link did not work. Loaded Signal Tower instead.', bad);
  }
});
