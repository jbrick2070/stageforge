import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import * as THREE from 'three';
import { createServer } from 'vite';

const ROOT = path.resolve(import.meta.dirname, '..');

let sharedServer = null;
let sharedModules = null;

async function loadModules() {
  if (sharedModules) return sharedModules;
  sharedServer = await createServer({
    root: ROOT,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  const clampMod = await sharedServer.ssrLoadModule('/src/engine/xrRenderClamp.ts');
  const presetsMod = { ...(await sharedServer.ssrLoadModule('/src/data/presets.ts')), ...(await sharedServer.ssrLoadModule('/src/data/showSeed.ts')) };
  const directorMod = await sharedServer.ssrLoadModule('/src/engine/concertOpticsDirector.ts');
  const reflectionMod = await sharedServer.ssrLoadModule('/src/engine/venueReflectionSystem.ts');
  sharedModules = { clampMod, presetsMod, directorMod, reflectionMod, THREE };
  return sharedModules;
}

test.after(async () => {
  await sharedServer?.close();
});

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

test('B4 Commit 4: desktop mirror-ball static probe tears down at WebXR lease entry (even pending), blocks capture during XR, and leaks zero textures across 10 enter/exit cycles', async () => {
  const { directorMod, THREE } = await loadModules();
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0x05070c, 0.01);
  const stageDeck = new THREE.MeshStandardMaterial();
  const darkSteel = new THREE.MeshStandardMaterial();

  let xrLease = false;
  let xrPresenting = false;
  let xrEnabled = false;
  let activeCubeTargets = 0;
  let totalCubeTargetCreates = 0;
  let totalCubeTargetDisposes = 0;

  const OrigCubeRT = THREE.WebGLCubeRenderTarget;
  const origDispose = OrigCubeRT.prototype.dispose;
  let renderCalls = 0;

  const mockRenderer = {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    xr: {
      get isPresenting() { return xrPresenting; },
      get enabled() { return xrEnabled; },
      set enabled(v) { xrEnabled = Boolean(v); },
    },
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getViewport: (v) => v.set(0, 0, 1280, 720),
    setViewport: () => {},
    getScissor: (v) => v.set(0, 0, 1280, 720),
    setScissor: () => {},
    getScissorTest: () => false,
    setScissorTest: () => {},
    render: () => { renderCalls++; },
    getContext: () => ({}),
  };

  // Spy on CubeRenderTarget creation/disposal via CubeCamera.update + dispose hook.
  const tracked = new WeakSet();
  const origUpdate = THREE.CubeCamera.prototype.update;
  THREE.CubeCamera.prototype.update = function patchedUpdate(renderer, _scene) {
    if (!tracked.has(this.renderTarget)) {
      tracked.add(this.renderTarget);
      activeCubeTargets++;
      totalCubeTargetCreates++;
      const rt = this.renderTarget;
      const origRtDispose = rt.dispose.bind(rt);
      rt.dispose = () => {
        if (tracked.has(rt)) {
          tracked.delete(rt);
          activeCubeTargets--;
          totalCubeTargetDisposes++;
        }
        return origRtDispose();
      };
    }
    renderer.render(_scene, this);
  };

  try {
    const director = new directorMod.ConcertOpticsDirector({
      scene,
      renderer: mockRenderer,
      fog,
      renderTier: 'high',
      mats: {
        stageDeck,
        darkSteel,
        aluminumTruss: new THREE.MeshStandardMaterial(),
        fixtureBody: new THREE.MeshStandardMaterial(),
        hardwareBody: new THREE.MeshStandardMaterial(),
        speakerCabinet: new THREE.MeshStandardMaterial(),
        speakerGrille: new THREE.MeshStandardMaterial(),
        chrome: new THREE.MeshStandardMaterial(),
      },
      isDisposed: () => false,
      isContextLost: () => false,
      getCurrentRig: () => ({ stageWidth: 22, stageDepth: 11, stageHeight: 1.5, audioRig: { subWall: false, subCount: 0, djBooth: false } }),
      getRoofY: () => 12,
      getCrowdBaseTransforms: () => [],
      isMainAppWebXrActive: () => xrLease,
      hasWebXrLease: () => xrLease,
      getMovingFixtures: () => [],
      rebuildRigBatcher: () => {},
      rebuildBeamPools: () => {},
      getReflectionCaptureBaseExclusions: () => [],
    });

    await director.setMirrorBallEnabled(true, { rpm: 1.5, aerialSparkleFan: true, staticProbe: true });
    assert.equal(director.getDiagnostics().mirrorBall.hasStaticCubemap, true, 'desktop captures static cubemap');
    assert.equal(activeCubeTargets, 1, 'exactly 1 desktop cubemap allocated');

    // Run 10 WebXR enter/exit cycles (including pending-lease phase before xrPresenting flips true).
    for (let cycle = 0; cycle < 10; cycle++) {
      xrLease = true;
      xrPresenting = false; // pending lease before session starts
      director.onWebXrEnter();
      assert.equal(director.getDiagnostics().mirrorBall.hasStaticCubemap, false, `cycle ${cycle}: probe released during pending lease`);
      assert.equal(activeCubeTargets, 0, `cycle ${cycle}: zero live cubemap targets in XR`);

      // Rebuilding rig or restoring context during pending lease MUST NOT capture a cubemap.
      const beforeRenders = renderCalls;
      director.configureMirrorBallForCurrentRig();
      director.onContextRestored();
      assert.equal(director.getDiagnostics().mirrorBall.hasStaticCubemap, false, `cycle ${cycle}: no capture during pending lease`);
      assert.equal(renderCalls, beforeRenders, `cycle ${cycle}: zero probe renders during XR`);

      // Active presenting frame: sparkle fan suppressed, mirror sphere stays active.
      xrPresenting = true;
      xrEnabled = true;
      director.updateEnvironmentAndEmitters({
        dt: 1 / 60,
        timeSec: 1 + cycle,
        effHaze: 0.5,
        previewMaster: 1,
        blackout: false,
        beams: [],
      });
      assert.equal(director.getDiagnostics().mirrorBall.active, true, `cycle ${cycle}: mirror ball stays active in Editor-VR`);
      assert.equal(director.getDiagnostics().mirrorBall.hasAerialSparkleFan, false, `cycle ${cycle}: sparkle fan stays off in XR`);

      // Exit WebXR back to desktop.
      xrLease = false;
      xrPresenting = false;
      xrEnabled = false;
      director.onWebXrExit();
      assert.equal(director.getDiagnostics().mirrorBall.hasStaticCubemap, true, `cycle ${cycle}: desktop probe restored on exit`);
      assert.equal(activeCubeTargets, 1, `cycle ${cycle}: zero leaked cubemap targets after restore`);
    }

    assert.equal(totalCubeTargetCreates, 11, '1 initial + 10 clean restores');
    assert.equal(totalCubeTargetDisposes, 10, '10 clean releases');
    assert.equal(activeCubeTargets, 1, 'exact desktop baseline preserved after 10 cycles');

    director.dispose();
    assert.equal(activeCubeTargets, 0, 'final dispose releases remaining probe');
  } finally {
    THREE.CubeCamera.prototype.update = origUpdate;
    OrigCubeRT.prototype.dispose = origDispose;
  }
});

test('B4 Commit 4: 7-step XR budget fallback ladder withdraws optics in Sol fixed order with hysteresis, settling cooldown, inactive-sparkle skip, and exit reset', async () => {
  const { directorMod, THREE } = await loadModules();
  assert.deepEqual(directorMod.XR_BUDGET_FALLBACK_ORDER, [
    'wristbands',
    'legacyBalladPhones',
    'mirrorSparkleFan',
    'mirrorBall',
    'glare',
    'confetti',
    'curtainBlades',
  ]);
  for (let step = 0; step <= 7; step++) {
    assert.equal(directorMod.isXrBudgetFeatureAllowed(step, 'wristbands'), step < 1);
    assert.equal(directorMod.isXrBudgetFeatureAllowed(step, 'legacyBalladPhones'), step < 2);
    assert.equal(directorMod.isXrBudgetFeatureAllowed(step, 'mirrorSparkleFan'), step < 3);
    assert.equal(directorMod.isXrBudgetFeatureAllowed(step, 'mirrorBall'), step < 4);
    assert.equal(directorMod.isXrBudgetFeatureAllowed(step, 'glare'), step < 5);
    assert.equal(directorMod.isXrBudgetFeatureAllowed(step, 'confetti'), step < 6);
    assert.equal(directorMod.isXrBudgetFeatureAllowed(step, 'curtainBlades'), step < 7);
  }

  let xrLease = true;
  const director = new directorMod.ConcertOpticsDirector({
    scene: new THREE.Scene(),
    renderer: {
      coordinateSystem: THREE.WebGLCoordinateSystem,
      xr: { isPresenting: true, enabled: true },
      getContext: () => ({}),
    },
    fog: new THREE.FogExp2(0x05070c, 0.01),
    renderTier: 'high',
    mats: {
      stageDeck: new THREE.MeshStandardMaterial(),
      darkSteel: new THREE.MeshStandardMaterial(),
      aluminumTruss: new THREE.MeshStandardMaterial(),
      fixtureBody: new THREE.MeshStandardMaterial(),
      hardwareBody: new THREE.MeshStandardMaterial(),
      speakerCabinet: new THREE.MeshStandardMaterial(),
      speakerGrille: new THREE.MeshStandardMaterial(),
      chrome: new THREE.MeshStandardMaterial(),
    },
    isDisposed: () => false,
    isContextLost: () => false,
    getCurrentRig: () => ({ stageWidth: 22, stageDepth: 11, stageHeight: 1.5, audioRig: { subWall: false, subCount: 0, djBooth: false } }),
    getRoofY: () => 12,
    getCrowdBaseTransforms: () => [],
    isMainAppWebXrActive: () => xrLease,
    hasWebXrLease: () => xrLease,
    getMovingFixtures: () => [],
    rebuildRigBatcher: () => {},
    rebuildBeamPools: () => {},
    getReflectionCaptureBaseExclusions: () => [],
  });
  await director.setMirrorBallEnabled(true, { rpm: 1.5, aerialSparkleFan: true, staticProbe: false });
  director.onWebXrEnter();

  // 1-2 transient over-budget frames must NOT shed any optic.
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 0);
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 0);
  // A healthy frame resets the overload streak cleanly.
  assert.equal(director.recordXrBudgetFrame(250, 700_000, 270, 760_000), 0);
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 0);
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 0);

  // 3rd consecutive over-budget frame escalates past inactive legacyPhones & XR-hidden mirrorSparkleFan directly to mirrorBall (step 4)!
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 4, 'skips inactive legacyPhones & XR-suppressed sparkleFan directly to mirrorBall');
  assert.equal(director.isGlareAllowedInCurrentMode(), true, 'glare stays on at step 4');

  // Settling cooldown (2 frames) prevents cascade even if counts take 2 frames to drop.
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 4, 'settle frame 1');
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 4, 'settle frame 2');

  // 3 more consecutive overload frames shed glare (step 5).
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 4);
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 4);
  assert.equal(director.recordXrBudgetFrame(280, 700_000, 270, 760_000), 5, 'glare shed on sustained overload');
  assert.equal(director.isGlareAllowedInCurrentMode(), false);

  // XR exit resets fallback ladder completely.
  xrLease = false;
  director.onWebXrExit();
  assert.equal(director.getXrBudgetFallbackStep(), 0);

  // The hard per-eye limits are inclusive. One extra call or triangle uses the same ladder.
  xrLease = true;
  const record = (calls, triangles, frames) => {
    for (let i = 0; i < frames; i++) director.recordXrBudgetFrame(calls, triangles, 165, 420_000);
  };
  for (const [calls, triangles] of [[166, 420_000], [165, 420_001]]) {
    director.onWebXrEnter();
    record(165, 420_000, 6);
    assert.equal(director.getXrBudgetFallbackStep(), 0);
    record(calls, triangles, 2);
    assert.equal(director.getXrBudgetFallbackStep(), 0);
    record(calls, triangles, 1);
    assert.equal(director.getXrBudgetFallbackStep(), 4);
    record(calls, triangles, 5);
    assert.equal(director.getXrBudgetFallbackStep(), 5);
    record(calls, triangles, 5);
    assert.equal(director.getXrBudgetFallbackStep(), 7);
    assert.equal(director.isCurtainBladesAllowedInCurrentMode(), false);
    record(calls, triangles, 20);
    assert.equal(director.getXrBudgetFallbackStep(), 7);
    record(90, 200_000, 602);
    assert.equal(director.getXrBudgetFallbackStep(), 6);
  }
  assert.equal(director.getXrConfettiCapacityScale(), 1.0);

  await director.preloadConfettiSystem();
  for (const triangles of [420_001, 440_001]) {
    director.onWebXrEnter();
    director.setTimelineConfettiBurst({ active: true, ageSeconds: 1.0 }, true);
    record(165, triangles, 3);
    assert.equal(director.getXrConfettiCapacityScale(), 0.5);
    record(165, triangles, 5);
    assert.equal(director.getXrConfettiCapacityScale(), 0.25);
    if (triangles > 440_000) {
      record(165, triangles, 5);
      assert.equal(director.getXrConfettiCapacityScale(), 0);
      assert.equal(director.getXrBudgetFallbackStep(), 0);
    }
    record(165, triangles, 5);
    assert.equal(director.getXrBudgetFallbackStep(), 4);
    record(165, triangles, 5);
    assert.equal(director.getXrBudgetFallbackStep(), 5);
    if (triangles <= 440_000) {
      record(165, triangles, 5);
      assert.equal(director.getXrBudgetFallbackStep(), 6);
    }
    record(165, triangles, 5);
    assert.equal(director.getXrBudgetFallbackStep(), 7);
  }

  // Rebuilding rig resets ladder & confetti scale for the next venue.
  director.onRigRebuilt({ stageWidth: 22, stageDepth: 11, stageHeight: 1.5, audioRig: { subWall: false, subCount: 0, djBooth: false } }, 12);
  assert.equal(director.getXrConfettiCapacityScale(), 1.0);
  assert.equal(director.getXrBudgetFallbackStep(), 0);

  director.dispose();
});
