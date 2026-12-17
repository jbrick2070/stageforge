import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

let server;
let archetypesMod;
let directorMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  archetypesMod = await server.ssrLoadModule('/src/engine/concertCrowdArchetypes.ts');
  directorMod = await server.ssrLoadModule('/src/engine/concertOpticsDirector.ts');
});

after(async () => {
  await server?.close();
});

const frame = (over = {}) => ({
  timeSec: 1, dt: 0.016, previewMaster: 1, blackout: false, allowed: true, beat: 8, armLift: 0.5,
  primaryR: 1, primaryG: 0.2, primaryB: 0.2, accentR: 0.2, accentG: 0.2, accentB: 1, frontZ: 5,
  ...over,
});

function crowd(n) {
  return Array.from({ length: n }, (_, i) => ({ x: (i % 40) - 20, y: 0, z: 8 + Math.floor(i / 40), scaleY: 1, pose: i % 5 === 0 ? 'seated' : 'standing' }));
}

describe('Sprint 101 crowd wristbands', () => {
  it('limits to 680 quads, one instanced draw, 2 triangles per band, additive and unculled', () => {
    const sys = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    assert.equal(archetypesMod.WRISTBAND_MAX_INSTANCES, 680);
    assert.equal(sys.rebuildFromCrowd(crowd(900)), 680);
    assert.equal(sys.rebuildFromCrowd(crowd(120)), 120);
    assert.equal(sys.mesh.name, 'Crowd wristbands');
    assert.equal(sys.mesh.frustumCulled, false);
    assert.equal(sys.mesh.material.depthWrite, false);
    assert.equal(sys.mesh.material.blending, THREE.AdditiveBlending);
    assert.equal(sys.mesh.geometry.index.count / 3, 2);
    sys.dispose();
  });

  it('uses seeded random and raise values in crowd order, and flags seated people', () => {
    const a = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    const b = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    a.rebuildFromCrowd(crowd(50));
    b.rebuildFromCrowd(crowd(50));
    const pa = a.mesh.geometry.getAttribute('wbParams');
    const pb = b.mesh.geometry.getAttribute('wbParams');
    assert.deepEqual(Array.from(pa.array.slice(0, 200)), Array.from(pb.array.slice(0, 200)));
    for (let i = 0; i < 50; i++) {
      assert.equal(pa.getY(i), i % 5 === 0 ? 1 : 0);
      assert.ok(pa.getZ(i) >= 0 && pa.getZ(i) < 1);
      assert.ok(pa.getW(i) >= 0.4 && pa.getW(i) <= 1);
    }
    a.dispose();
    b.dispose();
  });

  it('puts the seated wrist at 0.95 to 1.50 m and the standing wrist at 1.30 to 2.05 m, big enough to see from the back', () => {
    const sys = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    const v = sys.mesh.material.vertexShader;
    assert.match(v, /mix\(1\.30, 0\.95, seated\)/);
    assert.match(v, /mix\(2\.05, 1\.50, seated\)/);
    assert.match(v, /wbParams\.z < 0\.5 \? -0\.24 : 0\.24/);
    assert.match(v, /max\(0\.07, dist \* 0\.0042\)/);
    sys.dispose();
  });

  it('eases the mix with min(1, dt * 3) and goes dark on blackout, master 0, off and headset', () => {
    const sys = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    sys.rebuildFromCrowd(crowd(100));
    sys.setEnabled(true);
    sys.setTargetMix(0.85, 0.55, 0.45, 0.18);
    sys.update(frame({ dt: 0.1 }));
    assert.ok(Math.abs(sys.getMix().wave - 0.85 * 0.3) < 1e-9);
    sys.update(frame({ dt: 5 }));
    assert.ok(Math.abs(sys.getMix().wave - 0.85) < 1e-9, 'a long frame reaches the target and never overshoots');
    assert.equal(sys.getActiveCount(), 100);
    assert.equal(sys.mesh.material.uniforms.uIntensity.value, 1.8);
    sys.update(frame({ blackout: true }));
    assert.equal(sys.getActiveCount(), 0);
    assert.equal(sys.mesh.visible, false);
    assert.equal(sys.mesh.material.uniforms.uIntensity.value, 0);
    sys.update(frame({ previewMaster: 0 }));
    assert.equal(sys.getActiveCount(), 0);
    sys.update(frame({ allowed: false }));
    assert.equal(sys.getActiveCount(), 0);
    sys.update(frame({ previewMaster: 0.5 }));
    assert.equal(sys.mesh.material.uniforms.uIntensity.value, 0.9);
    sys.setEnabled(false);
    assert.equal(sys.getActiveCount(), 0);
    sys.dispose();
  });

  it('stays dark while the track position jumps about, then comes back', () => {
    const sys = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    sys.rebuildFromCrowd(crowd(10));
    sys.setEnabled(true);
    sys.setTargetMix(0.85, 0.55, 0.45, 0.18);
    sys.update(frame({ dt: 5, beat: 0 }));
    for (let i = 1; i <= 60; i++) {
      sys.update(frame({ dt: 1 / 60, beat: (i * 37) % 101 }));
      const m = sys.getMix();
      assert.ok(m.wave + m.wash + m.sparkle < 0.05, `update ${i}`);
    }
    for (let i = 1, beat = 20; i <= 150; i++) sys.update(frame({ dt: 1 / 60, beat: (beat += 2 / 60) }));
    assert.ok(sys.getMix().wave > 0.7);
    sys.dispose();
  });

  it('holds still for small fast steps too, such as a held arrow key or a wiggle', () => {
    for (const next of [(i, b) => b + 2 / 60 + (i % 2 ? 0.167 : 0), (i) => 10 + (i % 2 ? 0.1 : -0.1)]) {
      const sys = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
      sys.rebuildFromCrowd(crowd(10));
      sys.setEnabled(true);
      sys.setTargetMix(0, 0, 0.5, 0.4);
      let beat = 10;
      sys.update(frame({ dt: 5, beat }));
      let changes = 0;
      let last = sys.mesh.material.uniforms.uBeat.value;
      for (let i = 1; i <= 120; i++) {
        beat = next(i, beat);
        sys.update(frame({ dt: 1 / 60, beat }));
        const now = sys.mesh.material.uniforms.uBeat.value;
        if (i > 10 && now !== last) changes++;
        last = now;
      }
      assert.ok(changes <= 5, `${changes} changes in two seconds`);
      sys.dispose();
    }
  });

  it('never holds during normal play at the fastest tempo, 180 bpm', () => {
    const sys = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    sys.rebuildFromCrowd(crowd(10));
    sys.setEnabled(true);
    sys.setTargetMix(0.85, 0.55, 0.45, 0.18);
    sys.update(frame({ dt: 5, beat: 0 }));
    for (let i = 1; i <= 600; i++) {
      sys.update(frame({ dt: 1 / 60, beat: i * (3 / 60) + (i % 2 ? 0.02 : 0) }));
      assert.ok(sys.getMix().wave > 0.8, `frame ${i}`);
    }
    sys.dispose();
  });

  it('shows no light when the mix is all zero', () => {
    const sys = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
    sys.rebuildFromCrowd(crowd(10));
    sys.setEnabled(true);
    sys.setTargetMix(0, 0, 0, 0);
    sys.update(frame());
    assert.equal(sys.getActiveCount(), 0);
    sys.dispose();
  });

  it('keeps every pattern at or under 3 changes a second at 141 bpm', () => {
    const beatsPerSec = 141 / 60;
    const wave = beatsPerSec * archetypesMod.WRISTBAND_WAVE_CYCLES_PER_BEAT;
    const wash = beatsPerSec * archetypesMod.WRISTBAND_WASH_PULSES_PER_BEAT;
    const sparkle = beatsPerSec * archetypesMod.WRISTBAND_SPARKLE_STEPS_PER_BEAT;
    assert.ok(wave <= 0.6, `wave ${wave}`);
    assert.ok(wash <= 2.35 + 1e-9, `wash ${wash}`);
    assert.ok(sparkle <= 1.2, `sparkle ${sparkle}`);
    const f = sys0().mesh.material.fragmentShader;
    assert.match(f, /beat \* 0\.25/);
    assert.match(f, /exp\(-3\.0 \* fract\(beat\)\)/);
    assert.match(f, /floor\(beat \* 0\.5\)/);
    assert.match(f, /exp\(-5\.0 \* fract\(beat \* 0\.5\)\)/);
    assert.match(f, /pick > 0\.82/);
  });

  it('gives the director a role table, seven wristband acts and a Soaring Lead / Second Wave / Curtain Rise only Act 1', () => {
    const act1 = directorMod.DETROIT_ACT_PROGRAMS['detroit-act-1'];
    for (const p of Object.values(directorMod.DETROIT_ACT_PROGRAMS)) assert.equal(p.wristbands, true);
    assert.equal(Object.keys(directorMod.DETROIT_ACT_PROGRAMS).length, 7);
    const lit = Object.entries(act1.sectionEffects).filter(([, v]) => v.wristbands).map(([k]) => k).sort();
    assert.deepEqual(lit, ['Curtain Rise', 'Second Wave', 'Soaring Lead']);
    assert.deepEqual([...directorMod.WRISTBAND_ROLE_MIX.drop], [0.85, 0.55, 0.45, 0.18]);
    assert.deepEqual([...directorMod.WRISTBAND_ROLE_MIX.breakdown], [0, 0, 0.55, 0.04]);
    assert.deepEqual([...directorMod.WRISTBAND_ROLE_MIX.rebuild], [...directorMod.WRISTBAND_ROLE_MIX.build]);
  });

  describe('director wiring', () => {
    function makeDirector(over = {}) {
      const scene = new THREE.Scene();
      const mk = () => new THREE.MeshStandardMaterial();
      const transforms = crowd(300);
      const host = {
        scene,
        renderer: { xr: { isPresenting: false }, getContext: () => ({}) },
        fog: new THREE.FogExp2(0, 0.01),
        renderTier: 'high',
        mats: { stageDeck: mk(), darkSteel: mk(), aluminumTruss: mk(), fixtureBody: mk(), hardwareBody: mk(), speakerCabinet: mk(), speakerGrille: mk(), chrome: mk() },
        isDisposed: () => false,
        getCurrentRig: () => undefined,
        getRoofY: () => 12,
        getCrowdBaseTransforms: () => transforms,
        isMainAppWebXrActive: () => false,
        hasWebXrLease: () => false,
        getMovingFixtures: () => [],
        rebuildRigBatcher: () => {},
        rebuildBeamPools: () => {},
        getReflectionCaptureBaseExclusions: () => [],
        ...over,
      };
      return { director: new directorMod.ConcertOpticsDirector(host), scene };
    }
    const emit = (director, over = {}) => director.updateEnvironmentAndEmitters({
      dt: 0.5, timeSec: 2, effHaze: 0.4, previewMaster: 1, blackout: false, beams: [], beat: 4, ...over,
    });

    it('lights the whole crowd in a drop, and goes dark on blackout and at master 0', async () => {
      const { director } = makeDirector();
      await director.setWristbandsEnabled(true);
      director.activeDetroitActId = 'detroit-act-2';
      director.updateDetroitSectionDynamics('drop', 3, 'The Trail');
      for (let i = 0; i < 12; i++) emit(director);
      const wb = director.getDiagnostics().wristbands;
      assert.equal(wb.enabled, true);
      assert.equal(wb.activeCount, 300);
      assert.ok(wb.mix.wave > 0.8);
      emit(director, { blackout: true });
      assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
      emit(director, { previewMaster: 0 });
      assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
      director.dispose();
    });

    it('never creates the wristbands on lower tiers or in the Studio headset preview', async () => {
      for (const over of [{ renderTier: 'low' }, { renderTier: 'medium' }, { hasWebXrLease: () => true }, { renderer: { xr: { isPresenting: true }, getContext: () => ({}) } }]) {
        const { director, scene } = makeDirector(over);
        await director.setWristbandsEnabled(true);
        assert.equal(scene.getObjectByName('Crowd wristbands'), undefined);
        assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
        director.dispose();
      }
    });

    it('lights the crowd on the headset show page, flat or in the headset, and blackout still wins', async () => {
      const cases = [
        {},
        { hasWebXrLease: () => true, renderer: { xr: { isPresenting: true }, getContext: () => ({}) } },
      ];
      for (const extra of cases) {
        const { director, scene } = makeDirector({ isXrShowEngine: () => true, ...extra });
        await director.setWristbandsEnabled(true);
        assert.ok(scene.getObjectByName('Crowd wristbands'));
        director.activeDetroitActId = 'detroit-act-2';
        director.updateDetroitSectionDynamics('drop', 3, 'x');
        for (let i = 0; i < 12; i++) emit(director);
        assert.equal(director.getDiagnostics().wristbands.activeCount, 300);
        emit(director, { blackout: true });
        assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
        emit(director, { previewMaster: 0 });
        assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
        director.dispose();
      }
    });

    it('sheds the wristbands first when the headset frame is over budget, and brings them back', async () => {
      assert.equal(directorMod.XR_BUDGET_FALLBACK_ORDER[0], 'wristbands');
      const { director } = makeDirector({
        isXrShowEngine: () => true, hasWebXrLease: () => true,
        renderer: { xr: { isPresenting: true }, getContext: () => ({}) },
      });
      await director.setWristbandsEnabled(true);
      director.activeDetroitActId = 'detroit-act-2';
      director.updateDetroitSectionDynamics('drop', 3, 'x');
      director.onWebXrEnter();
      for (let i = 0; i < 12; i++) emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 300);
      for (let i = 0; i < 3; i++) director.recordXrBudgetFrame(170, 300_000, 165, 420_000, true);
      assert.equal(director.getXrBudgetFallbackStep(), 1);
      emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
      for (let i = 0; i < 2 + 600 + 5; i++) director.recordXrBudgetFrame(80, 150_000, 165, 420_000, true);
      assert.equal(director.getXrBudgetFallbackStep(), 0);
      emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 300);
      director.dispose();
    });

    it('follows sectionEffects in Act 1: dark outside the three named sections', async () => {
      const { director } = makeDirector();
      await director.setWristbandsEnabled(true);
      director.activeDetroitActId = 'detroit-act-1';
      director.updateDetroitSectionDynamics('drop', 1, 'Mirror Ball');
      for (let i = 0; i < 12; i++) emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
      director.updateDetroitSectionDynamics('drop', 1, 'Soaring Lead');
      for (let i = 0; i < 12; i++) emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 300);
      director.updateDetroitSectionDynamics('breakdown', 1, 'Held Breath');
      for (let i = 0; i < 40; i++) emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
      director.dispose();
    });

    it('turns off when the act is released', async () => {
      const { director } = makeDirector();
      await director.setWristbandsEnabled(true);
      director.activeDetroitActId = 'detroit-act-2';
      director.updateDetroitSectionDynamics('drop', 3, 'x');
      for (let i = 0; i < 12; i++) emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 300);
      director.releaseDetroitOpticsOverride(false);
      emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 0);
      director.dispose();
    });

    it('Core 2 M1: keeps wristbands alive and creates deferred ones when onWebXrExit runs while isPresenting is still true', async () => {
      let hasLease = false;
      const renderer = { xr: { isPresenting: false }, getContext: () => ({}) };
      const { director } = makeDirector({ renderer, hasWebXrLease: () => hasLease });
      await director.setWristbandsEnabled(true);
      director.activeDetroitActId = 'detroit-act-2';
      director.updateDetroitSectionDynamics('drop', 3, 'Second Impact');
      for (let i = 0; i < 12; i++) emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 300);

      // Enter VR: wristbands hide during presenting.
      hasLease = true;
      renderer.xr.isPresenting = true;
      emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 0);

      // Browser system-exit order: lease clears and onWebXrExit() runs before three.js clears isPresenting.
      hasLease = false;
      director.onWebXrExit();
      await Promise.resolve();
      // Once three.js clears isPresenting, wristbands return without reloading the act.
      renderer.xr.isPresenting = false;
      emit(director);
      assert.equal(director.getDiagnostics().wristbands.activeCount, 300);
      director.dispose();

      // Act started inside VR: never created in VR, then created lazily on the first desktop frame after isPresenting clears.
      hasLease = true;
      renderer.xr.isPresenting = true;
      const { director: vrDir, scene: vrScene } = makeDirector({ renderer, hasWebXrLease: () => hasLease });
      await vrDir.setWristbandsEnabled(true);
      assert.equal(vrScene.getObjectByName('Crowd wristbands'), undefined);
      vrDir.activeDetroitActId = 'detroit-act-2';
      vrDir.updateDetroitSectionDynamics('drop', 3, 'Second Impact');
      hasLease = false;
      vrDir.onWebXrExit();
      await Promise.resolve();
      assert.equal(vrScene.getObjectByName('Crowd wristbands'), undefined);
      renderer.xr.isPresenting = false;
      emit(vrDir);
      await new Promise((r) => setTimeout(r, 20));
      vrDir.updateDetroitSectionDynamics('drop', 3, 'Second Impact');
      for (let i = 0; i < 12; i++) emit(vrDir);
      assert.equal(vrDir.getDiagnostics().wristbands.activeCount, 300);
      vrDir.dispose();
    });
  });
});

function sys0() {
  const s = new archetypesMod.CrowdWristbandSystem(new THREE.Scene());
  return s;
}

describe('Sprint 106 seated phones', () => {
  it('lowers a raised phone for a seated person by the same ratio as the wristband', () => {
    const ratio = archetypesMod.WRIST_HIGH_SEATED / archetypesMod.WRIST_HIGH_STANDING;
    assert.equal(archetypesMod.WRIST_HIGH_STANDING, 2.05);
    assert.equal(archetypesMod.WRIST_HIGH_SEATED, 1.5);
    assert.equal(archetypesMod.raisedHandHeight('phone-recording', 'standing', 1), 1.72);
    assert.equal(archetypesMod.raisedHandHeight('hands-raised', undefined, 1), 1.84);
    assert.ok(Math.abs(archetypesMod.raisedHandHeight('phone-recording', 'seated', 1) - 1.72 * ratio) < 1e-9);
    assert.ok(Math.abs(archetypesMod.raisedHandHeight('hands-raised', 'seated', 1.1) - 1.84 * ratio * 1.1) < 1e-9);
  });

  it('places a seated phone below a standing one on the same spot', () => {
    const sys = new archetypesMod.BalladPhoneSystem(new THREE.Scene());
    const spot = { x: 0, y: 0.4, z: 8, scale: 1, archetype: 'phone-recording' };
    sys.rebuildFromCrowd([{ ...spot, pose: 'standing' }]);
    const standingY = sys.mesh.geometry.getAttribute('phoneAnchor').getY(0);
    sys.rebuildFromCrowd([{ ...spot, pose: 'seated' }]);
    const seatedY = sys.mesh.geometry.getAttribute('phoneAnchor').getY(0);
    assert.ok(Math.abs(standingY - (0.4 + 1.72)) < 1e-6);
    assert.ok(Math.abs(seatedY - (0.4 + 1.72 * 1.5 / 2.05)) < 1e-6);
    assert.ok(seatedY < standingY - 0.4);
    sys.dispose();
  });
});
