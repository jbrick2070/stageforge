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
const presets = await vite.ssrLoadModule('/src/data/presets.ts');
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
const { computeDemoDarkFraction, demoFixtureGain } = demoDirector;
const { DEMO_PALETTES, DEMO_SHOW_LOOKS, clampXrShowState } = demoLooks;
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
  const list = [];
  let index = 0;
  for (const pod of rig.trussPods) {
    for (const { group: fg, position } of hungFixtureMounts(pod)) {
      if (fg.type === 'beam' || fg.type === 'wash') {
        const lateral = position.x * Math.cos(pod.rotationY) + position.z * Math.sin(pod.rotationY);
        list.push({
          type: fg.type,
          index: index++,
          fanPosition: lateral / Math.max(2, pod.width / 2),
          isFloor: false,
          openingStep: 64,
        });
      }
    }
  }
  for (const fx of rig.floorFx) {
    if (fx.type !== 'floor_beam') continue;
    for (let k = 0; k < fx.count; k++) {
      const pose = floorFixturePose(rig, fx, k);
      list.push({
        type: 'beam',
        index: index++,
        fanPosition: pose.x / Math.max(2, rig.stageWidth / 2),
        isFloor: true,
        openingStep: 96,
      });
    }
  }
  // Mark the two center-most overhead beams as the opening first pair (matching assignOpeningGroups).
  const overheadBeams = list.filter(f => f.type === 'beam' && !f.isFloor);
  overheadBeams.sort((a, b) => Math.abs(a.fanPosition) - Math.abs(b.fanPosition));
  if (overheadBeams[0]) overheadBeams[0].openingStep = DEMO_BLACKOUT_STEPS;
  if (overheadBeams[1]) overheadBeams[1].openingStep = DEMO_BLACKOUT_STEPS;
  return list;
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

        // Step +/- 1.5 seconds across every section boundary at exact frame dt.
        for (const section of shippedMap.timeline.sections) {
          const boundaryMs = demoTrackMsForStep(shippedMap, section.startStep);
          const startSec = Math.max(0, boundaryMs / 1000 - 1.5);
          const endSec = Math.min(310, boundaryMs / 1000 + 1.5);
          let clockRevision = section.index + 1;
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
                `${mode} ${fps}fps offset=${elapsedOffsetSec}s ${section.label}: pan delta ${dPan} > ${maxPanDelta}`,
              );
              assert.ok(
                dTilt <= maxTiltDelta,
                `${mode} ${fps}fps offset=${elapsedOffsetSec}s ${section.label}: tilt delta ${dTilt} > ${maxTiltDelta}`,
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

test('V1 per-fixture negative space keeps 60-75% of rig dark in intro, verse, and breakdown, and full rig in drops & finale', () => {
  const signalTowerFixtures = buildFixtureDescriptors(SIGNAL_TOWER);
  const clubFixtures = buildFixtureDescriptors(RIG_TEMPLATES.club_stage);
  assert.ok(clubFixtures.length >= 6);

  for (const [rigName, fixtures] of [['Signal Tower', signalTowerFixtures], ['Club Stage', clubFixtures]]) {
    // Intro (bar 4, after blackout)
    const introPos = getDemoTrackPosition(shippedMap, demoTrackMsForStep(shippedMap, 4 * 16), false);
    const introDark = computeDemoDarkFraction(introPos, fixtures);
    assert.ok(introDark >= 0.60, `${rigName} intro dark fraction ${introDark} must be >= 0.60`);

    // Verse / Groove (Broadcast Grid, both phrase A bar 34 and phrase B bar 42)
    for (const bar of [34, 42, 50, 58]) {
      const groovePos = getDemoTrackPosition(shippedMap, demoTrackMsForStep(shippedMap, bar * 16), false);
      const grooveDark = computeDemoDarkFraction(groovePos, fixtures);
      assert.ok(grooveDark >= 0.60, `${rigName} groove bar ${bar} dark fraction ${grooveDark} must be >= 0.60`);
    }

    // Breakdown (bar 112)
    const breakPos = getDemoTrackPosition(shippedMap, demoTrackMsForStep(shippedMap, 112 * 16), false);
    const breakDark = computeDemoDarkFraction(breakPos, fixtures);
    assert.ok(breakDark >= 0.65, `${rigName} breakdown dark fraction ${breakDark} must be >= 0.65`);

    // Drops (Kick, Main, Second) and Finale use the full rig for contrast.
    for (const bar of [20, 80, 132, 144]) {
      const peakPos = getDemoTrackPosition(shippedMap, demoTrackMsForStep(shippedMap, bar * 16), false);
      const peakDark = computeDemoDarkFraction(peakPos, fixtures);
      assert.equal(peakDark, 0, `${rigName} peak bar ${bar} must engage full rig (dark=${peakDark})`);
    }
  }
});

test('V1 shared look table uses <= 3 two-color palettes, <= 2 hues per section, zero strobe, and works on non-Signal-Tower rigs', () => {
  assert.equal(Object.keys(DEMO_PALETTES).length, 3);
  for (const [key, look] of Object.entries(DEMO_SHOW_LOOKS)) {
    const pair = DEMO_PALETTES[look.palette];
    assert.equal(pair.length, 2, `${key}: palette must have exactly 2 colors`);
    assert.ok(look.blinderPeak >= 0 && look.blinderPeak <= 0.55, `${key}: blinderPeak cap`);
    for (const spec of [look.beam, look.beamSecondHalf, look.wash, look.washSecondHalf].filter(Boolean)) {
      assert.ok(
        ['manual', 'fan', 'sweep', 'circle', 'figure8'].includes(spec.movementMode),
        `${key}: disallowed mode ${spec.movementMode}`,
      );
      assert.ok(spec.movementSpeed <= 0.25, `${key}: speed ${spec.movementSpeed} exceeds real-LD 4-bar cap`);
    }
  }

  // Verify every stock non-Signal-Tower rig runs through applyXrShowChoreography + deriveXrShowViewpoints cleanly.
  for (const [name, rig] of Object.entries(RIG_TEMPLATES)) {
    if (isSignalTower(rig)) continue;
    const views = deriveXrShowViewpoints(rig);
    assert.deepEqual(views.map(v => v.id), ['front-row', 'foh', 'on-stage', 'balcony'], name);
    for (const step of [0, 64, 16 * 16, 40 * 16, 68 * 16, 110 * 16, 144 * 16]) {
      const pos = getDemoPosition(step, DEFAULT_DEMO_TIMELINE);
      const look = applyXrShowChoreography(INITIAL_SHOW_STATE, pos, rig);
      assert.equal(look.strobeRate, 0, name);
      assert.equal(look.laser.audienceScan, false, name);
      assert.equal(look.atmo.co2Active, false, name);
      assert.equal(look.movingGroups.beam.focusMarkId, null, `${name}: no Signal Tower focusMarkId`);
      assert.deepEqual(look.motors.podTargets, {}, `${name}: no Signal Tower podTargets`);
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
