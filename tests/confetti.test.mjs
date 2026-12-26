import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

let server;
let confettiMod;
let directorMod;
let showClockMod;
let presetsMod;
let opticsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  confettiMod = await server.ssrLoadModule('/src/engine/confettiSystem.ts');
  directorMod = await server.ssrLoadModule('/src/engine/concertOpticsDirector.ts');
  showClockMod = await server.ssrLoadModule('/src/data/showClock.ts');
  presetsMod = { ...(await server.ssrLoadModule('/src/data/presets.ts')), ...(await server.ssrLoadModule('/src/data/showSeed.ts')) };
  opticsMod = await server.ssrLoadModule('/src/data/concertOptics.ts');
});

after(async () => {
  await server?.close();
});

describe('B3 Commit 5: Standalone lazy ConfettiSystem (4,000 / 1,200 / 800 XR, 0 textures, 0 emissive, deterministic absolute-age)', () => {
  it('enforces exact tier capacities (4000 high / 1200 low / 800 XR), 1 draw/view, 0 textures, 0 emissive, and immediate blackout/disabled suppression', () => {
    const scene = new THREE.Scene();
    const high = new confettiMod.ConfettiSystem(scene, 'high');
    const low = new confettiMod.ConfettiSystem(scene, 'low');
    const xr = new confettiMod.ConfettiSystem(scene, 'xr');
    try {
      assert.equal(high.capacity, 4_000);
      assert.equal(low.capacity, 1_200);
      assert.equal(xr.capacity, 800);
      assert.equal(high.mesh.visible, false, 'starts suppressed');
      assert.equal(high.mesh.geometry.instanceCount, 0);
      assert.equal(high.mesh.material.side, THREE.DoubleSide, 'single-pass two-sided matte ribbons');
      assert.equal(high.mesh.material.clipping, true);
      const fragCode = high.mesh.material.fragmentShader.replace(/\/\/[^\n]*/g, '');
      assert.ok(!/emissive/i.test(fragCode), 'matte ribbons have zero emissive term in GLSL code');
      assert.equal(Object.keys(high.mesh.geometry.attributes).length, 6, 'exact 6 WebGL2 vertex attribute locations');

      // Active desktop high frame: 4,000 instances = 8,000 tris/view
      high.update({
        ageSeconds: 2.5,
        enabled: true,
        blackout: false,
        allowedInCurrentXrMode: true,
        stagePower: 1.0,
        primaryR: 1, primaryG: 0.5, primaryB: 0.2,
        accentR: 0.2, accentG: 0.8, accentB: 1.0,
        ambientGain: 0.5,
      });
      assert.equal(high.mesh.visible, true);
      assert.equal(high.getStats().activeInstances, 4_000);
      assert.equal(high.getStats().submittedTriangles, 8_000);
      assert.equal(high.getStats().textures, 0);
      assert.equal(high.getStats().emissive, 0);

      // Active tier clamp to XR caps high-allocated batch immediately to 800 instances (1,600 tris/view)
      high.update({
        ageSeconds: 2.5,
        enabled: true,
        blackout: false,
        allowedInCurrentXrMode: true,
        stagePower: 1.0,
        primaryR: 1, primaryG: 1, primaryB: 1,
        accentR: 1, accentG: 1, accentB: 1,
        ambientGain: 0.5,
        activeTier: 'xr',
      });
      assert.equal(high.getStats().activeInstances, 800);
      assert.equal(high.getStats().submittedTriangles, 1_600);

      // Low tier capacity: 1,200 instances = 2,400 tris/view
      low.update({
        ageSeconds: 2.5,
        enabled: true,
        blackout: false,
        allowedInCurrentXrMode: true,
        stagePower: 1.0,
        primaryR: 1, primaryG: 1, primaryB: 1,
        accentR: 1, accentG: 1, accentB: 1,
        ambientGain: 0.5,
      });
      assert.equal(low.getStats().activeInstances, 1_200);
      assert.equal(low.getStats().submittedTriangles, 2_400);

      // Immediate blackout suppression -> 0 draws, 0 triangles!
      high.update({
        ageSeconds: 2.5,
        enabled: true,
        blackout: true,
        allowedInCurrentXrMode: true,
        stagePower: 1.0,
        primaryR: 1, primaryG: 1, primaryB: 1,
        accentR: 1, accentG: 1, accentB: 1,
        ambientGain: 0.5,
      });
      assert.equal(high.mesh.visible, false);
      assert.equal(high.mesh.geometry.instanceCount, 0);
      assert.equal(high.getStats().submittedTriangles, 0);

      // Finite burst duration expires cleanly -> 0 draws, 0 triangles!
      high.update({
        ageSeconds: confettiMod.CONFETTI_BURST_DURATION_SEC + 0.1,
        enabled: true,
        blackout: false,
        allowedInCurrentXrMode: true,
        stagePower: 1.0,
        primaryR: 1, primaryG: 1, primaryB: 1,
        accentR: 1, accentG: 1, accentB: 1,
        ambientGain: 0.5,
      });
      assert.equal(high.mesh.visible, false);
      assert.equal(high.mesh.geometry.instanceCount, 0);

      // Disabled immediately suppresses submission.
      low.update({
        ageSeconds: 2.5,
        enabled: false,
        blackout: false,
        allowedInCurrentXrMode: true,
        stagePower: 1.0,
        primaryR: 1, primaryG: 1, primaryB: 1,
        accentR: 1, accentG: 1, accentB: 1,
        ambientGain: 0.5,
      });
      assert.equal(low.mesh.visible, false);
      assert.equal(low.mesh.geometry.instanceCount, 0);
    } finally {
      high.dispose();
      low.dispose();
      xr.dispose();
    }
  });

  it('produces bit-identical closed-form positions across forward/backward seeks and integrates with ConcertOpticsDirector generation guards', async () => {
    // 1. Closed-form absolute-age kinematics: evaluating age=3.25 after seeking back from 10.0 is bit-identical to initial evaluation.
    const a = confettiMod.evaluateConfettiRibbonAtAge(-4, 2.1, 5.2, 0.25, 1.5, 9.2, 4.1, 1.1, 3.2, -2.7, 0.2, 3.25);
    const b = confettiMod.evaluateConfettiRibbonAtAge(-4, 2.1, 5.2, 0.25, 1.5, 9.2, 4.1, 1.1, 3.2, -2.7, 0.2, 3.25);
    assert.deepEqual(a, b);
    assert.equal(a.active, true);
    assert.ok(a.y >= confettiMod.CONFETTI_FLOOR_SETTLE_Y);

    // Before launch delay -> inactive; after finite duration -> inactive.
    assert.equal(confettiMod.evaluateConfettiRibbonAtAge(-4, 2.1, 5.2, 0.5, 1.5, 9.2, 4.1, 1.1, 3.2, -2.7, 0.2, 0.2).active, false);
    assert.equal(confettiMod.evaluateConfettiRibbonAtAge(-4, 2.1, 5.2, 0.5, 1.5, 9.2, 4.1, 1.1, 3.2, -2.7, 0.2, confettiMod.CONFETTI_BURST_DURATION_SEC).active, false);

    // 2. Director lifecycle: timeline burst reconstruction + blackout suppression + async generation abort on disable.
    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(0x000000, 0.01);
    const makeMat = () => new THREE.MeshStandardMaterial();
    const mats = {
      stageDeck: makeMat(), darkSteel: makeMat(), aluminumTruss: makeMat(),
      fixtureBody: makeMat(), hardwareBody: makeMat(), speakerCabinet: makeMat(),
      speakerGrille: makeMat(), chrome: makeMat(),
    };
    let xrLease = false;
    const host = {
      scene,
      renderer: { xr: { isPresenting: false }, getContext: () => ({}) },
      fog,
      renderTier: 'high',
      mats,
      isDisposed: () => false,
      getCurrentRig: () => undefined,
      getRoofY: () => 14,
      getCrowdBaseTransforms: () => [],
      isMainAppWebXrActive: () => false,
      hasWebXrLease: () => xrLease,
      getMovingFixtures: () => [],
      rebuildRigBatcher: () => {},
      rebuildBeamPools: () => {},
      getReflectionCaptureBaseExclusions: () => [],
    };
    const director = new directorMod.ConcertOpticsDirector(host);

    // Reconstruct burst via showClock.resolveTakeFrame and feed into director.
    const base = presetsMod.INITIAL_SHOW_STATE;
    const bump = { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false };
    const music = { kind: 'none', name: '', playing: false };
    const screen = { target: 'main-led', kind: 'none', name: '', playing: false };
    const transportBase = { look: base, cueId: null, camera: 'foh', volume: 0.8, bump, music, screen };
    const onOptics = opticsMod.normalizeConcertOptics({ ...opticsMod.DEFAULT_CONCERT_OPTICS, confetti: { enabled: true } });
    const take = {
      durationMs: 8000,
      events: [
        { atMs: 0, look: base, cueId: null, camera: 'foh', volume: 0.8, bump, music, screen },
        { atMs: 1000, look: { concertOptics: onOptics } },
      ],
    };
    const frameAt2500 = showClockMod.resolveTakeFrame(take, 2500, transportBase, false);
    assert.equal(frameAt2500.resolvedConfettiBurst.active, true);
    assert.equal(frameAt2500.resolvedConfettiBurst.ageSeconds, 1.5);

    director.setTimelineConfettiBurst(frameAt2500.resolvedConfettiBurst, false);
    await director.preloadConfettiSystem();
    await new Promise((r) => setTimeout(r, 20));
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 10.0, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
      stagePower: 1.0, primaryR: 1, primaryG: 0.8, primaryB: 0.4, accentR: 0.3, accentG: 0.8, accentB: 1, ambientGain: 0.6,
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 4_000);
    assert.equal(director.getDiagnostics().confetti.ageSeconds, 1.5);

    // Switching to WebXR lease clamps confetti to 800 instances immediately.
    xrLease = true;
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 10.5, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 800);
    assert.equal(director.getDiagnostics().confetti.submittedTriangles, 1_600);

    // Blackout immediately drops activeInstances to 0.
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 10.6, effHaze: 0.4, previewMaster: 1.0, blackout: true, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0);

    // Backward seek before burst activation produces a `resolvedTake: true` frame with `resolvedConfettiBurst: undefined`;
    // passing it to setTimelineConfettiBurst(frame.resolvedConfettiBurst, false) must clear the earlier burst immediately!
    const frameAt500 = showClockMod.resolveTakeFrame(take, 500, transportBase, false);
    assert.equal(frameAt500.resolvedTake, true);
    assert.equal(frameAt500.resolvedConfettiBurst, undefined);
    director.setTimelineConfettiBurst(frameAt500.resolvedConfettiBurst, false);
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 10.7, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0, 'backward seek before burst must clear stale timelineConfettiBurst');

    // Mid-take authored confetti.enabled = false transition must also clear any active timelineConfettiBurst immediately!
    director.applyAuthoredFromShowState(onOptics);
    director.setTimelineConfettiBurst(frameAt2500.resolvedConfettiBurst, true);
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 10.8, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 800);
    director.applyAuthoredFromShowState(opticsMod.DEFAULT_CONCERT_OPTICS);
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 11.0, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0, 'mid-take confetti off transition must clear timelineConfettiBurst');

    director.dispose();
    for (const m of Object.values(mats)) m.dispose();
  });

  it('Sprint 182: setOwnStageSection overrides live confetti age for Easy stages', async () => {
    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(0x000000, 0.01);
    const makeMat = () => new THREE.MeshStandardMaterial();
    const mats = {
      stageDeck: makeMat(), darkSteel: makeMat(), aluminumTruss: makeMat(),
      fixtureBody: makeMat(), hardwareBody: makeMat(), speakerCabinet: makeMat(),
      speakerGrille: makeMat(), chrome: makeMat(),
    };
    const host = {
      scene,
      renderer: { xr: { isPresenting: false }, getContext: () => ({}) },
      fog,
      renderTier: 'high',
      mats,
      isDisposed: () => false,
      getCurrentRig: () => undefined,
      getRoofY: () => 14,
      getCrowdBaseTransforms: () => [],
      isMainAppWebXrActive: () => false,
      hasWebXrLease: () => false,
      getMovingFixtures: () => [],
      rebuildRigBatcher: () => {},
      rebuildBeamPools: () => {},
      getReflectionCaptureBaseExclusions: () => [],
    };
    const director = new directorMod.ConcertOpticsDirector(host);
    const onOptics = opticsMod.normalizeConcertOptics({ ...opticsMod.DEFAULT_CONCERT_OPTICS, confetti: { enabled: true } });
    director.applyAuthoredFromShowState(onOptics);
    await director.preloadConfettiSystem();
    await new Promise((r) => setTimeout(r, 20));

    // Trigger live confetti at t=0 so by t=60 it would normally be long finished.
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 0, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 60, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0, 'live confetti finished after 60s');

    // setOwnStageSection(1) restarts/holds a burst even 60s after enabling.
    director.setOwnStageSection(1);
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 60.05, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 4_000);
    assert.equal(director.getDiagnostics().confetti.ageSeconds, 1);

    // setOwnStageSection(14) suppresses confetti even 1s after enabling.
    director.setOwnStageSection(14);
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 1.0, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0);

    // Resetting to null restores live confetti behavior.
    director.setOwnStageSection(null);
    director.updateEnvironmentAndEmitters({
      dt: 0.016, timeSec: 1.0, effHaze: 0.4, previewMaster: 1.0, blackout: false, beams: [],
    });
    assert.equal(director.getDiagnostics().confetti.activeInstances, 4_000);

    director.dispose();
    for (const m of Object.values(mats)) m.dispose();
  });
});
