import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

const headMotion = await vite.ssrLoadModule('/src/engine/headMotion.ts');
const demoDirector = await vite.ssrLoadModule('/src/data/demoDirector.ts');
const demoLooks = await vite.ssrLoadModule('/src/data/demoLooks.ts');
const demoLighting = await vite.ssrLoadModule('/src/data/demoLighting.ts');
const demoTrack = await vite.ssrLoadModule('/src/data/demoTrack.ts');
const demoShow = await vite.ssrLoadModule('/src/data/demoShow.ts');
const xrChoreo = await vite.ssrLoadModule('/src/xr/xrShowChoreography.ts');
const presets = { ...(await vite.ssrLoadModule('/src/data/presets.ts')), ...(await vite.ssrLoadModule('/src/data/showSeed.ts')) };
const signalTowerMod = await vite.ssrLoadModule('/src/data/signalTower.ts');
const placementMod = await vite.ssrLoadModule('/src/data/fixturePlacement.ts');
const movingGroupsMod = await vite.ssrLoadModule('/src/data/movingGroups.ts');

const {
  DEMO_MAX_PAN_SPEED_RAD_S,
  DEMO_MAX_TILT_SPEED_RAD_S,
  MIB_ENTER_ERROR_RAD,
  MIB_EXIT_ERROR_RAD,
  computeDemoHeadTarget,
  createGroupPhaseState,
  createHeadMotionState,
  stepGroupPhase,
  stepHeadMotion,
  stepManualHeadMotion,
} = headMotion;
const {
  computeDemoDarkFraction,
  computeDemoPairRanks,
  computeDemoRigCapabilities,
  demoFallbackBusIntensity,
  demoFixtureGain,
  resolveDemoSecondaryWall,
} = demoDirector;
const { DEMO_PALETTES, DEMO_SHOW_PHRASES, clampXrShowState, resolveDemoPhrase } = demoLooks;
const { applyDemoLighting, DEMO_BLACKOUT_STEPS } = demoLighting;
const { demoTrackMsForStep, getDemoTrackPosition, parseDemoTrackMap } = demoTrack;
const { DEFAULT_DEMO_TIMELINE, getDemoPosition } = demoShow;
const { applyXrShowChoreography, deriveXrShowViewpoints } = xrChoreo;
const { INITIAL_SHOW_STATE, RIG_TEMPLATES } = presets;
const { SIGNAL_TOWER, isSignalTower } = signalTowerMod;
const { floorFixturePose, hungFixtureMounts } = placementMod;
const { headLook } = movingGroupsMod;

const shippedMap = parseDemoTrackMap(
  JSON.parse(readFileSync(new URL('../public/demo/track.json', import.meta.url), 'utf8')),
);

function buildFixtureDescriptors(rig) {
  const raw = [];
  let index = 0;
  for (const pod of rig.trussPods) {
    for (const { group: fg, position } of hungFixtureMounts(pod)) {
      if (fg.type === 'beam' || fg.type === 'wash') {
        const lateral = position.x * Math.cos(pod.rotationY) + position.z * Math.sin(pod.rotationY);
        const worldX = pod.x + position.x * Math.cos(pod.rotationY) + position.z * Math.sin(pod.rotationY);
        const worldZ = pod.z - position.x * Math.sin(pod.rotationY) + position.z * Math.cos(pod.rotationY);
        raw.push({
          type: fg.type,
          index: index++,
          fanPosition: lateral / Math.max(2, pod.width / 2),
          isFloor: false,
          openingStep: 64,
          worldX,
          worldZ,
        });
      }
    }
  }
  for (const fx of rig.floorFx) {
    if (fx.type !== 'floor_beam') continue;
    for (let k = 0; k < fx.count; k++) {
      const pose = floorFixturePose(rig, fx, k);
      raw.push({
        type: 'beam',
        index: index++,
        fanPosition: pose.x / Math.max(2, rig.stageWidth / 2),
        isFloor: true,
        openingStep: 96,
        worldX: pose.x,
        worldZ: pose.z,
      });
    }
  }
  // Mark the two center-most overhead beams as the opening first pair (matching assignOpeningGroups).
  const overheadBeams = raw.filter(f => f.type === 'beam' && !f.isFloor);
  overheadBeams.sort((a, b) => Math.abs(a.worldX) - Math.abs(b.worldX) || a.worldZ - b.worldZ);
  if (overheadBeams[0]) overheadBeams[0].openingStep = DEMO_BLACKOUT_STEPS;
  if (overheadBeams[1]) overheadBeams[1].openingStep = DEMO_BLACKOUT_STEPS;

  const ranked = computeDemoPairRanks(raw.map(item => ({
    type: item.type,
    isFloor: item.isFloor,
    worldX: item.worldX,
    worldZ: item.worldZ,
    isOpener: item.openingStep === DEMO_BLACKOUT_STEPS,
  })));
  return raw.map((item, i) => ({
    type: item.type,
    index: item.index,
    fanPosition: item.fanPosition,
    isFloor: item.isFloor,
    openingStep: item.openingStep,
    pairRank: ranked[i].pairRank,
    familyPairCount: ranked[i].familyPairCount,
  }));
}

test('V1 motion limiter enforces pan/tilt delta caps across every section boundary at 30 and 60 fps even with elapsed offset by 600 s', () => {
  const signalTowerFixtures = buildFixtureDescriptors(SIGNAL_TOWER);
  assert.equal(signalTowerFixtures.length, 46);
  // Sample representative fixtures across center, mid, outer, wash, and floor.
  const sampleFixtures = [
    signalTowerFixtures[0],
    signalTowerFixtures[2],
    signalTowerFixtures[10],
    signalTowerFixtures[24],
    signalTowerFixtures.find(f => f.type === 'wash'),
    signalTowerFixtures.find(f => f.isFloor),
  ];

  for (const fps of [30, 60]) {
    const dt = 1 / fps;
    const maxPanDelta = DEMO_MAX_PAN_SPEED_RAD_S * dt + 1e-9;
    const maxTiltDelta = DEMO_MAX_TILT_SPEED_RAD_S * dt + 1e-9;

    for (const elapsedOffsetSec of [0, 600]) {
      // Simulate across every section boundary of the 158-bar shipped track in both main-app and XR modes.
      for (const mode of ['main', 'xr']) {
        const beamPhase = createGroupPhaseState();
        const washPhase = createGroupPhaseState();
        // Warm up phase state for elapsedOffsetSec before playback to ensure uptime cannot inject phase jumps.
        if (elapsedOffsetSec > 0) {
          stepGroupPhase(beamPhase, elapsedOffsetSec, 0.25, { demoMode: false });
          stepGroupPhase(washPhase, elapsedOffsetSec, 0.25, { demoMode: false });
        }
        const states = sampleFixtures.map(() => createHeadMotionState(0, 0));
        const targetOut = { pan: 0, tilt: 0 };

        // Step +/- 1.5 seconds across every section AND internal sub-phrase boundary at exact frame dt.
        const phraseBoundaryBars = [0, 8, 12, 16, 24, 32, 40, 48, 56, 64, 72, 84, 96, 108, 116, 122, 128, 140, 144, 148, 151, 154];
        for (let bIdx = 0; bIdx < phraseBoundaryBars.length; bIdx++) {
          const boundaryBar = phraseBoundaryBars[bIdx];
          const boundaryMs = demoTrackMsForStep(shippedMap, boundaryBar * 16);
          const startSec = Math.max(0, boundaryMs / 1000 - 1.5);
          const endSec = Math.min(310, boundaryMs / 1000 + 1.5);
          let clockRevision = bIdx + 1;
          for (let sec = startSec; sec <= endSec; sec += dt) {
            const pos = getDemoTrackPosition(shippedMap, sec * 1000, false);
            const clock = { beat: pos.step / 4, bpm: shippedMap.bpm, revision: clockRevision };
            const s = mode === 'xr'
              ? applyXrShowChoreography(INITIAL_SHOW_STATE, pos, true)
              : applyDemoLighting(INITIAL_SHOW_STATE, pos, true);
            const beamLook = headLook(s, 'beam');
            const washLook = headLook(s, 'wash');
            const bPhase = stepGroupPhase(beamPhase, dt, beamLook.movementSpeed, {
              demoMode: true, musicClock: clock, playing: true,
            });
            const wPhase = stepGroupPhase(washPhase, dt, washLook.movementSpeed, {
              demoMode: true, musicClock: clock, playing: true,
            });
            const counterRotate = beamLook.movementMode === 'circle' && washLook.movementMode === 'circle';

            for (let idx = 0; idx < sampleFixtures.length; idx++) {
              const fx = sampleFixtures[idx];
              const look = fx.type === 'beam' ? beamLook : washLook;
              const phase = fx.type === 'beam' ? bPhase : wPhase;
              const spread = 0.25 + look.movementSpread * 1.15;
              computeDemoHeadTarget(
                look.movementMode, phase, spread, look.movementSpeed, fx.fanPosition,
                fx.type, counterRotate, look.manualPan, look.manualTilt, targetOut,
              );
              let tTilt = targetOut.tilt;
              if (look.movementMode === 'fan') {
                if (fx.isFloor) tTilt = -tTilt;
              } else if (!fx.isFloor) {
                tTilt = -tTilt;
              } else if (look.movementMode !== 'manual') {
                tTilt = Math.abs(tTilt) * 0.65 + 0.15;
              }

              const prevPan = states[idx].pan;
              const prevTilt = states[idx].tilt;
              const baseInt = fx.type === 'beam' ? s.beamIntensity : s.washIntensity;
              const currentlyDark = demoFixtureGain(pos, fx) * baseInt <= 0.01;
              stepHeadMotion(states[idx], targetOut.pan, tTilt, dt, { currentlyDark });

              const dPan = Math.abs(states[idx].pan - prevPan);
              const dTilt = Math.abs(states[idx].tilt - prevTilt);
              assert.ok(
                dPan <= maxPanDelta,
                `${mode} ${fps}fps offset=${elapsedOffsetSec}s bar ${boundaryBar}: pan delta ${dPan} > ${maxPanDelta}`,
              );
              assert.ok(
                dTilt <= maxTiltDelta,
                `${mode} ${fps}fps offset=${elapsedOffsetSec}s bar ${boundaryBar}: tilt delta ${dTilt} > ${maxTiltDelta}`,
              );
            }
          }
        }
      }
    }
  }
});

test('V1 integrated phase is immune to elapsed*deltaSpeed jumps when speed changes after 600 s', () => {
  const group = createGroupPhaseState();
  // Simulate 600 s of playback at 122 BPM (1220 beats).
  let beat = 0;
  const dt = 1 / 60;
  const beatsPerFrame = (122 / 60) * dt;
  for (let i = 0; i < 600 * 60; i++) {
    beat += beatsPerFrame;
    stepGroupPhase(group, dt, 0.125, {
      demoMode: true,
      musicClock: { beat, bpm: 122, revision: 1 },
      playing: true,
    });
  }
  const beforeSwitch = group.phase;
  // Suddenly change speed from 0.125 to 0.50 at t = 600 s.
  beat += beatsPerFrame;
  const afterSwitch = stepGroupPhase(group, dt, 0.50, {
    demoMode: true,
    musicClock: { beat, bpm: 122, revision: 1 },
    playing: true,
  });
  const expectedStep = beatsPerFrame * 0.50 * (Math.PI * 0.5);
  assert.ok(Math.abs((afterSwitch - beforeSwitch) - expectedStep) < 1e-6);

  // Manual mode also integrates without jumping when speed changes at t = 600 s.
  const manual = createGroupPhaseState();
  stepGroupPhase(manual, 600, 0.2, { demoMode: false });
  const manualBefore = manual.phase;
  const manualAfter = stepGroupPhase(manual, dt, 0.85, { demoMode: false });
  assert.ok(Math.abs((manualAfter - manualBefore) - dt * (0.35 + 0.85 * 3.1)) < 1e-6);
});

test('V1 Move-in-Black fades out before large re-aim, settles smoothly, and never falsely trips on slow sweeps', () => {
  const dt = 1 / 60;
  const state = createHeadMotionState(0, 0);

  // Trigger a large 60-degree target jump while lit.
  const jumpTargetPan = 1.05;
  const jumpTargetTilt = 0.65;
  assert.ok(Math.hypot(jumpTargetPan, jumpTargetTilt) > MIB_ENTER_ERROR_RAD);

  let reachedDark = false;
  let movedWhileBright = false;
  for (let frame = 0; frame < 180; frame++) {
    const prevPan = state.pan;
    const prevTilt = state.tilt;
    stepHeadMotion(state, jumpTargetPan, jumpTargetTilt, dt, { currentlyDark: false });
    if (state.mibGain <= 0.05) reachedDark = true;
    // While still bright (> 0.2) during initial fade-out, head should not whip toward target.
    if (!reachedDark && state.mibGain > 0.2 && Math.hypot(state.pan - prevPan, state.tilt - prevTilt) > 0.01) {
      movedWhileBright = true;
    }
    if (reachedDark && !state.mibActive && state.mibGain >= 0.99) break;
  }
  assert.equal(reachedDark, true, 'MIB must dim fixture to black before large re-pose');
  assert.equal(movedWhileBright, false, 'MIB must not swing lit beam before fading out');
  assert.equal(state.mibActive, false, 'MIB must clear once settled');
  assert.ok(state.mibGain >= 0.99, 'MIB must restore gain to 1 after settling');
  assert.ok(Math.hypot(state.pan - jumpTargetPan, state.tilt - jumpTargetTilt) <= MIB_EXIT_ERROR_RAD);

  // Continuous slow 4-bar sweep (speed = 0.25 at 122 BPM) must never falsely trigger MIB.
  const sweepState = createHeadMotionState(0, 0.44);
  const phaseState = createGroupPhaseState();
  const out = { pan: 0, tilt: 0 };
  let beat = 0;
  // Settle onto initial sweep point first.
  computeDemoHeadTarget('sweep', 0, 0.95, 0.25, 0.5, 'beam', false, 0, 0, out);
  sweepState.pan = out.pan;
  sweepState.tilt = out.tilt;
  for (let frame = 0; frame < 600; frame++) {
    beat += (122 / 60) * dt;
    const phase = stepGroupPhase(phaseState, dt, 0.25, {
      demoMode: true, musicClock: { beat, bpm: 122, revision: 1 }, playing: true,
    });
    computeDemoHeadTarget('sweep', phase, 0.95, 0.25, 0.5, 'beam', false, 0, 0, out);
    stepHeadMotion(sweepState, out.pan, out.tilt, dt, { currentlyDark: false });
    assert.equal(sweepState.mibActive, false, `false MIB trigger at frame ${frame}`);
    assert.equal(sweepState.mibGain, 1, `false MIB dim at frame ${frame}`);
  }

  // Catching a live moving sweep from a 90-degree-away fan pose must exit MIB cleanly and never stay stuck dark.
  const catchState = createHeadMotionState(Math.PI * 0.5, -0.45);
  const catchPhase = createGroupPhaseState();
  let catchBeat = 0;
  let caughtFrame = -1;
  for (let frame = 0; frame < 120; frame++) {
    catchBeat += (122 / 60) * dt;
    const phase = stepGroupPhase(catchPhase, dt, 0.25, {
      demoMode: true, musicClock: { beat: catchBeat, bpm: 122, revision: 1 }, playing: true,
    });
    computeDemoHeadTarget('sweep', phase, 1.19, 0.25, 0.8, 'beam', false, 0, 0, out);
    stepHeadMotion(catchState, out.pan, -out.tilt, dt, { currentlyDark: false });
    if (!catchState.mibActive && catchState.mibGain >= 0.99) {
      caughtFrame = frame;
      break;
    }
  }
  assert.ok(caughtFrame > 0 && caughtFrame < 110, `MIB must catch moving sweep and bloom back in cleanly (caughtFrame=${caughtFrame})`);

  // Manual smoothing is frame-rate independent (two 60fps steps equal one 30fps step).
  const a = createHeadMotionState(0, 0);
  const b = createHeadMotionState(0, 0);
  stepManualHeadMotion(a, 1.0, 0.5, 1 / 30);
  stepManualHeadMotion(b, 1.0, 0.5, 1 / 60);
  stepManualHeadMotion(b, 1.0, 0.5, 1 / 60);
  assert.ok(Math.abs(a.pan - b.pan) < 1e-12);
  assert.ok(Math.abs(a.tilt - b.tilt) < 1e-12);
});

test('Incremental rock build enforces strict family-solo isolation, delayed full-rig climax, and graceful custom-rig fallbacks', () => {
  const signalTowerFixtures = buildFixtureDescriptors(SIGNAL_TOWER);
  const stCaps = computeDemoRigCapabilities(SIGNAL_TOWER);
  const posAtBar = bar => getDemoTrackPosition(shippedMap, demoTrackMsForStep(shippedMap, bar * 16), false);
  const litOf = (bar, fixtures = signalTowerFixtures, caps = stCaps) => {
    const pos = posAtBar(bar);
    const resolved = resolveDemoPhrase(pos);
    const fallback = demoFallbackBusIntensity(resolved, caps);
    return fixtures.filter(fx => {
      const gain = demoFixtureGain(pos, fx, caps, resolved);
      const bus = fx.type === 'beam'
        ? Math.max(resolved.beamBusLevel, fallback.beam)
        : Math.max(resolved.washLevel, fallback.wash);
      return gain * bus > 0.01;
    });
  };

  // Walk-on (bar 4): strictly 2 center overhead beams only (>95% of rig dark).
  const introLit = litOf(4);
  assert.equal(introLit.length, 2);
  assert.ok(introLit.every(fx => fx.type === 'beam' && !fx.isFloor));
  assert.ok(computeDemoDarkFraction(posAtBar(4), signalTowerFixtures, stCaps) >= 0.95);

  // Rising (bar 10 -> 14): overhead beams scale symmetrically 4 -> 6 shafts; zero washes/floor.
  const rising4 = litOf(10);
  const rising6 = litOf(14);
  assert.equal(rising4.length, 4);
  assert.equal(rising6.length, 6);
  assert.ok(rising6.every(fx => fx.type === 'beam' && !fx.isFloor));

  // Kick enters (bar 19 -> 27): subtractive floor-beam solo (0 overhead/wash) -> 8 overhead ACL beams (0 floor/wash).
  const kickFloor = litOf(19);
  assert.equal(kickFloor.length, 4);
  assert.ok(kickFloor.every(fx => fx.type === 'beam' && fx.isFloor));
  const kickOverhead = litOf(27);
  assert.equal(kickOverhead.length, 8);
  assert.ok(kickOverhead.every(fx => fx.type === 'beam' && !fx.isFloor));

  // Broadcast Grid (bars 35, 43, 51, 59): wash solo -> 8-shaft beam cage -> LED solo (0 heads) -> 16-shaft cage.
  const gridWash = litOf(35);
  assert.ok(gridWash.length > 0 && gridWash.every(fx => fx.type === 'wash'));
  const gridCage8 = litOf(43);
  assert.equal(gridCage8.length, 8);
  assert.ok(gridCage8.every(fx => fx.type === 'beam' && !fx.isFloor));
  assert.equal(litOf(51).length, 0, 'LED solo must keep every moving head dark');
  const gridCage16 = litOf(59);
  assert.equal(gridCage16.length, 16);
  assert.ok(gridCage16.every(fx => fx.type === 'beam' && !fx.isFloor));
  assert.ok(computeDemoDarkFraction(posAtBar(59), signalTowerFixtures, stCaps) >= 0.60);

  // Breakdown (bar 112) & Rebuild laser-only phase (bar 118): 100% moving heads dark for pure Laser Solo!
  assert.equal(litOf(112).length, 0);
  assert.equal(litOf(118).length, 0);
  assert.equal(computeDemoDarkFraction(posAtBar(112), signalTowerFixtures, stCaps), 1);

  // Second drop (bar 132) & Climax blinder reveal (bar 141): outermost overhead beam bank still held back!
  assert.ok(computeDemoDarkFraction(posAtBar(132), signalTowerFixtures, stCaps) > 0);
  assert.ok(computeDemoDarkFraction(posAtBar(141), signalTowerFixtures, stCaps) > 0);

  // Final 4-bar full-spectrum climax (bar 145): ONLY place where 100% of rig engages (dark = 0).
  assert.equal(computeDemoDarkFraction(posAtBar(145), signalTowerFixtures, stCaps), 0);

  // Outro resolve (bar 155): returns to the exact 2 opening overhead beams.
  const outroPair = litOf(155);
  assert.equal(outroPair.length, 2);
  assert.ok(outroPair.every(fx => fx.type === 'beam' && !fx.isFloor));

  // Custom rig solo fallbacks verify exact single-family substitution across every missing family
  // and tiny 1-2 fixture rigs without crashing or blasting the full rig.
  const clubFixtures = buildFixtureDescriptors(RIG_TEMPLATES.club_stage);
  const noLaserCaps = { hasOverheadBeams: true, hasFloorBeams: false, hasWashes: true, hasLasers: false, hasLedWall: true };
  const noLaserLit = litOf(112, clubFixtures, noLaserCaps);
  assert.equal(noLaserLit.length, 2, 'rig missing lasers falls back to 2 center overhead beams in Breakdown');
  assert.ok(noLaserLit.every(fx => fx.type === 'beam' && !fx.isFloor));

  const noFloorCaps = { hasOverheadBeams: true, hasFloorBeams: false, hasWashes: true, hasLasers: true, hasLedWall: true };
  const noFloorLit = litOf(19, clubFixtures, noFloorCaps);
  assert.equal(noFloorLit.length, 2, 'rig missing floor beams falls back to outermost overhead pair in Kick');
  assert.ok(noFloorLit.every(fx => fx.type === 'beam' && !fx.isFloor));

  const noWashCaps = { hasOverheadBeams: true, hasFloorBeams: false, hasWashes: false, hasLasers: true, hasLedWall: true };
  const noWashLit = litOf(35, clubFixtures, noWashCaps);
  assert.equal(noWashLit.length, 2, 'rig missing washes falls back to 2 center overhead beams in Wash Solo');
  assert.ok(noWashLit.every(fx => fx.type === 'beam' && !fx.isFloor));

  const noLedCaps = { hasOverheadBeams: true, hasFloorBeams: false, hasWashes: true, hasLasers: true, hasLedWall: false };
  const noLedLit = litOf(51, clubFixtures, noLedCaps);
  assert.equal(noLedLit.length, 4, 'rig missing LED wall falls back to 4 center overhead beams in LED Solo');
  assert.ok(noLedLit.every(fx => fx.type === 'beam' && !fx.isFloor));

  const washOnlyFixtures = [
    { type: 'wash', index: 0, fanPosition: -0.4, isFloor: false, openingStep: DEMO_BLACKOUT_STEPS, pairRank: 0, familyPairCount: 1 },
    { type: 'wash', index: 1, fanPosition: 0.4, isFloor: false, openingStep: DEMO_BLACKOUT_STEPS, pairRank: 0, familyPairCount: 1 },
  ];
  const washOnlyCaps = { hasOverheadBeams: false, hasFloorBeams: false, hasWashes: true, hasLasers: false, hasLedWall: false };
  for (const bar of [4, 19, 35, 51, 112]) {
    const lit = litOf(bar, washOnlyFixtures, washOnlyCaps);
    assert.equal(lit.length, 2, `2-wash rig stays gently lit at bar ${bar}`);
  }
  const singleBeamFixture = [
    { type: 'beam', index: 0, fanPosition: 0, isFloor: false, openingStep: DEMO_BLACKOUT_STEPS, pairRank: 0, familyPairCount: 1 },
  ];
  const singleBeamCaps = { hasOverheadBeams: true, hasFloorBeams: false, hasWashes: false, hasLasers: false, hasLedWall: false };
  for (const bar of [4, 19, 35, 51, 112, 145]) {
    assert.equal(litOf(bar, singleBeamFixture, singleBeamCaps).length, 1, `1-beam rig works at bar ${bar}`);
  }

  // Secondary LED wall policy never emits rogue plasma rainbow before the 4-bar climax.
  const scratchWall = { mode: 'tunnel', brightness: 0 };
  for (let wallIndex = 0; wallIndex < 7; wallIndex++) {
    resolveDemoSecondaryWall('off', wallIndex, 'tunnel', true, 0.5, scratchWall);
    assert.equal(scratchWall.brightness, 0);
    resolveDemoSecondaryWall('header_only', wallIndex, 'tunnel', true, 0.2, scratchWall);
    assert.equal(scratchWall.brightness, wallIndex === 0 ? 0.2 : 0);
    assert.notEqual(scratchWall.mode, 'plasma');
    resolveDemoSecondaryWall('monochrome_arch', wallIndex, 'tunnel', true, 0.3, scratchWall);
    assert.notEqual(scratchWall.mode, 'plasma');
    if (wallIndex >= 5) assert.equal(scratchWall.brightness, 0);
    resolveDemoSecondaryWall('vivid_staged', wallIndex, 'spectrum', true, 0.4, scratchWall);
    assert.notEqual(scratchWall.mode, 'plasma');
    assert.ok(scratchWall.brightness > 0);
  }
  resolveDemoSecondaryWall('climax_full', 5, 'plasma', true, 0.6, scratchWall);
  assert.equal(scratchWall.mode, 'plasma');
  assert.equal(scratchWall.brightness, 0.6);

  // Hostile NaN / Infinity DemoPosition fields never produce NaN outputs.
  const hostilePos = {
    ...posAtBar(43),
    sectionProgress: Number.NaN,
    sectionBars: Number.NaN,
    stepInSection: Number.POSITIVE_INFINITY,
    barInSection: Number.NaN,
    stepInBar: Number.NaN,
    openingStep: Number.NaN,
    step: Number.NaN,
  };
  const hostileResolved = resolveDemoPhrase(hostilePos);
  for (const field of ['overheadBeamLevel', 'floorBeamLevel', 'beamBusLevel', 'washLevel', 'ledLevel', 'laserLevel', 'blinderLevel', 'scenicGain', 'hazeLevel', 'smokeLevel', 'zoom']) {
    assert.ok(Number.isFinite(hostileResolved[field]), `hostile NaN resolved.${field} must be finite`);
  }
  const hostileLook = applyDemoLighting(INITIAL_SHOW_STATE, hostilePos, true);
  assert.ok(Number.isFinite(hostileLook.beamIntensity));
  assert.ok(Number.isFinite(hostileLook.washIntensity));
  assert.ok(Number.isFinite(hostileLook.led.brightness));
  assert.ok(Number.isFinite(hostileLook.blinderLevel));

  // Finished positions stay completely dark across all families and fallbacks.
  const finishedPos = { ...posAtBar(157), finished: true };
  assert.equal(computeDemoDarkFraction(finishedPos, signalTowerFixtures, stCaps), 1);
  assert.equal(demoFixtureGain(finishedPos, signalTowerFixtures[0], stCaps), 0);
  const finishedFallback = demoFallbackBusIntensity(resolveDemoPhrase(finishedPos), minimalCapsOrNone());
  assert.equal(finishedFallback.beam, 0);
  assert.equal(finishedFallback.wash, 0);
  function minimalCapsOrNone() {
    return { hasOverheadBeams: true, hasFloorBeams: false, hasWashes: true, hasLasers: false, hasLedWall: false };
  }
});

test('Restrained palette ladder, delayed saturation/blinders/full-spectrum climax, zero strobe, and non-Signal-Tower safety', () => {
  assert.equal(Object.keys(DEMO_PALETTES).length, 5);
  // First 3 palettes (T/S/I) are true monochrome (primary === accent); C and V are disciplined 2-color splits.
  for (const monoId of ['tungsten_mono', 'steel_mono', 'ice_mono']) {
    const [a, b] = DEMO_PALETTES[monoId];
    assert.equal(a, b, `${monoId} must be monochrome`);
  }
  for (const [key, phrases] of Object.entries(DEMO_SHOW_PHRASES)) {
    for (const p of phrases) {
      const pair = DEMO_PALETTES[p.palette];
      assert.equal(pair.length, 2, `${key}/${p.id}: palette must have 2 entries`);
      assert.ok(p.blinderPeak >= 0 && p.blinderPeak <= 0.55, `${key}/${p.id}: blinderPeak cap`);
      for (const spec of [p.beamHead, p.washHead]) {
        assert.ok(
          ['manual', 'fan', 'sweep', 'circle', 'figure8'].includes(spec.movementMode),
          `${key}/${p.id}: disallowed mode ${spec.movementMode}`,
        );
        assert.ok(spec.movementSpeed <= 0.25, `${key}/${p.id}: speed ${spec.movementSpeed} exceeds real-LD 4-bar cap`);
      }
      if (!p.fullSpectrum) {
        assert.notEqual(p.ledMode, 'plasma', `${key}/${p.id}: plasma forbidden outside 4-bar climax`);
        assert.notEqual(p.laserColorMode, 'rainbow', `${key}/${p.id}: rainbow laser forbidden outside 4-bar climax`);
        assert.notEqual(p.secondaryWalls, 'climax_full', `${key}/${p.id}: climax secondary walls forbidden early`);
      }
    }
  }

  // Verify every stock non-Signal-Tower rig runs through applyXrShowChoreography + deriveXrShowViewpoints cleanly
  // across BOTH the 64-bar synth timeline AND late bars of the 158-bar shipped timeline.
  for (const [name, rig] of Object.entries(RIG_TEMPLATES)) {
    if (isSignalTower(rig)) continue;
    const views = deriveXrShowViewpoints(rig);
    assert.deepEqual(views.map(v => v.id), ['front-row', 'foh', 'on-stage', 'balcony', 'crowd'], name);
    for (const step of [0, 64, 16 * 16, 36 * 16, 44 * 16, 56 * 16, 62 * 16]) {
      const pos = getDemoPosition(step, DEFAULT_DEMO_TIMELINE);
      const look = applyXrShowChoreography(INITIAL_SHOW_STATE, pos, rig);
      assert.equal(look.strobeRate, 0, name);
      assert.equal(look.laser.audienceScan, false, name);
      assert.equal(look.atmo.co2Active, false, name);
      assert.equal(look.movingGroups.beam.focusMarkId, null, `${name}: no Signal Tower focusMarkId`);
      assert.deepEqual(look.motors.podTargets, {}, `${name}: no Signal Tower podTargets`);
    }
    for (const bar of [4, 19, 51, 80, 112, 132, 145, 155]) {
      const pos = getDemoTrackPosition(shippedMap, demoTrackMsForStep(shippedMap, bar * 16), false);
      const look = applyXrShowChoreography(INITIAL_SHOW_STATE, pos, rig);
      assert.equal(look.strobeRate, 0, `${name} bar ${bar}`);
      assert.equal(look.laser.audienceScan, false, `${name} bar ${bar}`);
      assert.equal(look.atmo.co2Active, false, `${name} bar ${bar}`);
      assert.equal(look.movingGroups.beam.focusMarkId, null, `${name} bar ${bar}: no Signal Tower focusMarkId`);
      assert.deepEqual(look.motors.podTargets, {}, `${name} bar ${bar}: no Signal Tower podTargets`);
    }
  }

  // Hostile NaN inputs into clampXrShowState fail safe.
  const hostile = {
    ...INITIAL_SHOW_STATE,
    blinderLevel: Number.NaN,
    strobeRate: 0.99,
    laser: { ...INITIAL_SHOW_STATE.laser, audienceScan: true, strobe: 0.9 },
    atmo: { ...INITIAL_SHOW_STATE.atmo, smokeOutput: Number.POSITIVE_INFINITY, co2Active: true, co2AutoOnDrop: true },
    led: { ...INITIAL_SHOW_STATE.led, visualMode: 'strobe_bars', speed: Number.NaN },
  };
  const safe = clampXrShowState(hostile);
  assert.equal(safe.blinderLevel, 0);
  assert.equal(safe.strobeRate, 0);
  assert.equal(safe.laser.strobe, 0);
  assert.equal(safe.laser.audienceScan, false);
  assert.equal(safe.atmo.smokeOutput, 0);
  assert.equal(safe.atmo.co2Active, false);
  assert.equal(safe.led.visualMode, 'spectrum');
  assert.equal(safe.led.speed, 0);

  const highSmoke = clampXrShowState({ ...INITIAL_SHOW_STATE, atmo: { ...INITIAL_SHOW_STATE.atmo, smokeOutput: 0.95 } });
  assert.equal(highSmoke.atmo.smokeOutput, 0.12);
});
