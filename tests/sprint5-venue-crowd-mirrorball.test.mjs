import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import * as THREE from 'three';

let server;
let groundingMod;
let hazeMod;
let crowdArchMod;
let crowdLightMod;
let reflMod;
let presetsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    logLevel: 'error',
  });
  groundingMod = await server.ssrLoadModule('/src/engine/venueGrounding.ts');
  hazeMod = await server.ssrLoadModule('/src/engine/heightHaze.ts');
  crowdArchMod = await server.ssrLoadModule('/src/engine/concertCrowdArchetypes.ts');
  crowdLightMod = await server.ssrLoadModule('/src/engine/crowdLighting.ts');
  reflMod = await server.ssrLoadModule('/src/engine/venueReflectionSystem.ts');
  presetsMod = await server.ssrLoadModule('/src/data/presets.ts');
});

after(async () => {
  if (server) await server.close();
});

function simpsonOpticalDepth(yEye, ry, dist, params, steps = 400) {
  const rhoAt = (y) => {
    const yc = Math.max(params.yFloor, Math.min(params.yCeiling, y));
    return params.rho0 * Math.exp(-params.falloffB * (yc - params.yFloor));
  };
  const h = dist / steps;
  let sum = rhoAt(yEye) + rhoAt(yEye + ry * dist);
  for (let i = 1; i < steps; i++) {
    const t = i * h;
    sum += (i % 2 === 0 ? 2 : 4) * rhoAt(yEye + ry * t);
  }
  return (sum * h) / 3;
}

describe('Sprint 5: Stable height haze vs numerical quadrature', () => {
  it('matches Simpson numerical quadrature across horizontal, upward, downward, short, long, and boundary-crossing rays', () => {
    const params = { rho0: 0.032, falloffB: 0.16, yFloor: 0.0, yCeiling: 16.0 };
    const cases = [
      { label: 'horizontal', yEye: 2.0, ry: 0.0, dist: 25.0 },
      { label: 'near-horizontal-taylor', yEye: 1.7, ry: 1e-6, dist: 15.0 },
      { label: 'upward', yEye: 1.7, ry: 0.45, dist: 18.0 },
      { label: 'downward', yEye: 12.0, ry: -0.55, dist: 14.0 },
      { label: 'short', yEye: 3.0, ry: 0.2, dist: 0.05 },
      { label: 'long', yEye: 1.5, ry: 0.08, dist: 65.0 },
      { label: 'crossing-below-floor', yEye: 2.5, ry: -0.5, dist: 10.0 },
      { label: 'starting-below-floor-up', yEye: -2.0, ry: 0.6, dist: 14.0 },
      { label: 'crossing-above-ceiling', yEye: 12.0, ry: 0.5, dist: 20.0 },
    ];
    for (const c of cases) {
      const exact = hazeMod.evaluateHeightHazeOpticalDepthCpu(c.yEye, c.ry, c.dist, params);
      const quad = simpsonOpticalDepth(c.yEye, c.ry, c.dist, params, 1000);
      assert.ok(Number.isFinite(exact) && exact >= 0, `${c.label} finite`);
      assert.ok(Math.abs(exact - quad) < 1e-5, `${c.label}: analytic ${exact} vs quad ${quad}`);
    }

    // Zero / negative / non-finite guards
    assert.equal(hazeMod.evaluateHeightHazeOpticalDepthCpu(2, 0.2, 0, params), 0);
    assert.equal(hazeMod.evaluateHeightHazeOpticalDepthCpu(2, 0.2, -5, params), 0);
    assert.equal(hazeMod.evaluateHeightHazeOpticalDepthCpu(Number.NaN, 0.2, 10, params), 0);
    assert.ok(hazeMod.heightHazeFactorFromOpticalDepth(100, 0.92) <= 0.92);
  });
});

describe('Sprint 5: Architectural grounding AO, 256x256 RGBA8 trim sheets & contact shadows', () => {
  it('computes bounded [0.32, 1.0] corner/cove AO, deterministic trim sheets, and preview-tagged contact shadows', () => {
    const bounds = { minX: -20, maxX: 20, floorY: 0, ceilingY: 16, minZ: -15, maxZ: 25 };
    const cornerAo = groundingMod.evaluateArchitecturalAo(-20, 0, -15, bounds);
    const centerAo = groundingMod.evaluateArchitecturalAo(0, 6, 5, bounds);
    assert.ok(cornerAo >= 0.32 && cornerAo < 0.50, `corner AO=${cornerAo}`);
    assert.ok(centerAo > 0.95 && centerAo <= 1.0, `center AO=${centerAo}`);

    const t1 = groundingMod.generateArchitecturalTrimPixels(256);
    const t2 = groundingMod.generateArchitecturalTrimPixels(256);
    assert.equal(t1.albedoRoughness.byteLength, 256 * 256 * 4);
    assert.equal(t1.normalCavity.byteLength, 256 * 256 * 4);
    assert.deepEqual(t1.albedoRoughness, t2.albedoRoughness);
    assert.deepEqual(t1.normalCavity, t2.normalCavity);
    assert.equal(groundingMod.ARCH_TRIM_PAIR_MIP_BYTES, 699_048);

    const scene = new THREE.Scene();
    const shadows = new groundingMod.ContactShadowSystem(scene, 128);
    assert.equal(shadows.mesh.userData.exportRole, 'preview');
    assert.equal(shadows.mesh.frustumCulled, false);
    assert.equal(shadows.rebuildFromRig(presetsMod.RIG_TEMPLATES.arena_mainstage, false), 0);
    const count = shadows.rebuildFromRig(presetsMod.RIG_TEMPLATES.arena_mainstage, true);
    assert.ok(count >= 16 && count <= 128, `contact shadows count=${count}`);
    shadows.dispose();
  });
});

describe('Sprint 5: 4 proportional concertgoer archetypes, ballad phones & horizontal LED bounce', () => {
  it('builds 4 archetypes around 160-240 tris, gates ballad phones on blackout/main-app-VR, and preserves 0.56 crowd headroom', () => {
    for (const id of crowdArchMod.CONCERT_CROWD_ARCHETYPES) {
      const geo = crowdArchMod.buildConcertArchetypeGeometry(id);
      const tris = geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
      assert.ok(tris >= 160 && tris <= 250, `${id} tris=${tris} in concertgoer target range`);
      geo.dispose();
    }

    const anchors = Array.from({ length: 120 }, (_, i) => ({ x: (i % 12) - 6, y: 0, z: 8 + Math.floor(i / 12) }));
    const assigned = crowdArchMod.assignConcertCrowdArchetypes(anchors, 42);
    for (const a of assigned) {
      assert.ok(a.scale >= 0.88 && a.scale <= 1.12);
    }

    const scene = new THREE.Scene();
    const phones = new crowdArchMod.BalladPhoneSystem(scene);
    assert.equal(phones.mesh.userData.exportRole, 'preview');
    phones.setEnabled(true);
    const placed = phones.rebuildFromCrowd(anchors);
    assert.ok(placed > 0 && placed <= 300);

    // Normal lit frame -> visible.
    phones.update(1.0, 1.0, false, true);
    assert.equal(phones.getActiveCount(), placed);
    // Main-app VR gate -> off.
    phones.update(1.0, 1.0, false, false);
    assert.equal(phones.getActiveCount(), 0);
    // Blackout -> immediate 0.
    phones.update(1.0, 1.0, true, true);
    assert.equal(phones.getActiveCount(), 0);
    phones.dispose();

    // Horizontal 4x2 LED zone bounce separates left vs right crowd show light while preserving 0.56 headroom.
    const zones = [
      new THREE.Vector3(1.0, 0.0, 0.0), new THREE.Vector3(1.0, 0.0, 0.0),
      new THREE.Vector3(0.0, 0.0, 1.0), new THREE.Vector3(0.0, 0.0, 1.0),
      new THREE.Vector3(1.0, 0.0, 0.0), new THREE.Vector3(1.0, 0.0, 0.0),
      new THREE.Vector3(0.0, 0.0, 1.0), new THREE.Vector3(0.0, 0.0, 1.0),
    ];
    const inputs = {
      ...crowdLightMod.createCrowdFrameInputs(),
      hasLedWalls: true,
      ledBright: 1.0,
      ledZones: zones,
    };
    const state = crowdLightMod.createCrowdShowLightState('high');
    crowdLightMod.evaluateCrowdShowLights('high', { x: 0, y: 1.25, z: 12 }, [], inputs, state);
    assert.ok(state.color0.r > state.color0.b, 'left crowd slot picks up red left LED zones');
    assert.ok(state.color1.b > state.color1.r, 'right crowd slot picks up blue right LED zones');
    assert.equal(crowdLightMod.CROWD_MAX_OUTGOING_RADIANCE, 0.56);
  });
});

describe('Sprint 5: Mirror ball lattice, zero-dot-without-hit, sign-safe box projection & WCAG 2.2 flash check', () => {
  it('computes exact 5,038-facet 80cm lattice, 1,472-tri sphere, zero dots without hit, sign-safe parallax & WCAG flash math', () => {
    const lat = reflMod.computeMirrorBallLattice(0.40, 0.02);
    assert.equal(lat.nLat, 63);
    assert.equal(lat.nEq, 126);
    assert.equal(lat.totalFacets, 5038);

    const sphereGeo = new THREE.SphereGeometry(0.40, 32, 24);
    assert.equal(sphereGeo.index.count / 3, 1472);
    sphereGeo.dispose();

    const center = new THREE.Vector3(0, 7, 2);
    // 1. Wide beam (> 18 deg) or low intensity (<= 0.05) or aiming away -> strictly 0 coupled beams!
    const ineligible = [
      { id: 'wide', originX: 0, originY: 10, originZ: 2, axisX: 0, axisY: -1, axisZ: 0, lensRadius: 0.1, slope: 0.3, beamAngleDeg: 28, intensity: 1.0, r: 1, g: 1, b: 1 },
      { id: 'dim', originX: 0, originY: 10, originZ: 2, axisX: 0, axisY: -1, axisZ: 0, lensRadius: 0.1, slope: 0.08, beamAngleDeg: 8, intensity: 0.04, r: 1, g: 1, b: 1 },
      { id: 'miss', originX: 8, originY: 10, originZ: 2, axisX: 0, axisY: -1, axisZ: 0, lensRadius: 0.1, slope: 0.05, beamAngleDeg: 6, intensity: 1.0, r: 1, g: 1, b: 1 },
    ];
    assert.equal(reflMod.selectMirrorBallBeams(center, 0.40, ineligible, 8).length, 0);

    // 2. Finite off-axis overlap (offset 0.35m from center, coneRadius + ballRadius > 0.35m) DOES hit cleanly!
    const hitting = [
      { id: 'pin1', originX: 0.35, originY: 11, originZ: 2, axisX: 0, axisY: -1, axisZ: 0, lensRadius: 0.08, slope: 0.07, beamAngleDeg: 8, intensity: 1.0, r: 1, g: 0.9, b: 0.8 },
    ];
    const hits = reflMod.selectMirrorBallBeams(center, 0.40, hitting, 4);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, 'pin1');

    // Conservative RPM cap
    const rpm = reflMod.clampMirrorBallRpm(10, 64, 2);
    assert.ok(Math.abs(rpm - 120 / 128) < 1e-6);

    // Sign-preserving box projection: tiny negative ray component stays negative (never inverted!).
    const boxOut = new THREE.Vector3();
    reflMod.boxProjectReflectionRayCpu(
      new THREE.Vector3(0, 2, 0),
      new THREE.Vector3(-1e-7, 1, 0).normalize(),
      new THREE.Vector3(0, 5, 0),
      new THREE.Vector3(-10, 0, -10),
      new THREE.Vector3(10, 12, 10),
      boxOut,
    );
    assert.ok(Number.isFinite(boxOut.x) && Number.isFinite(boxOut.y) && Number.isFinite(boxOut.z));
    assert.ok(boxOut.y > 0.99);

    // Planar mirror reflection
    const mirrored = new THREE.Vector3();
    const okRefl = reflMod.reflectPointAcrossFiniteMirror(
      new THREE.Vector3(1, 3, 2),
      new THREE.Vector3(0, 3, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      4, 3, mirrored,
    );
    assert.equal(okRefl, true);
    assert.ok(Math.abs(mirrored.z - (-2)) < 1e-6);

    // WCAG 2.2 general + CIE 1976 UCS red flash diagnostics
    const redFlash = reflMod.evaluateCombinedFlashTransition(0, 0, 0, 1, 0, 0);
    assert.equal(redFlash.isGeneralFlash, true);
    assert.equal(redFlash.isRedFlash, true);
    assert.ok(redFlash.ucsDistance > 0.20);

    const blackGuard = reflMod.evaluateCombinedFlashTransition(0, 0, 0, 0, 0, 0);
    assert.equal(blackGuard.isGeneralFlash, false);
    assert.equal(blackGuard.isRedFlash, false);
    assert.ok(Number.isFinite(blackGuard.ucsDistance));
  });

  it('Detroit URL params accept both ?concert=detroit and ?show=detroit with optional ?act=', async () => {
    const mod = await server.ssrLoadModule('/src/data/concertSetlist.ts');
    assert.deepEqual(mod.parseConcertUrlParams('?concert=detroit'), { showId: 'detroit-concert', actIndex: 0 });
    assert.deepEqual(mod.parseConcertUrlParams('?show=detroit'), { showId: 'detroit-concert', actIndex: 0 });
    assert.deepEqual(mod.parseConcertUrlParams('?show=detroit&act=3'), { showId: 'detroit-concert', actIndex: 2 });
    assert.deepEqual(mod.parseConcertUrlParams(''), { showId: 'signal-tower', actIndex: 0 });
  });

  it('every custom ShaderMaterial vertex shader with clipping_planes_vertex declares vec4 mvPosition first', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const engineDir = path.join(process.cwd(), 'src', 'engine');
    for (const file of fs.readdirSync(engineDir).filter((f) => f.endsWith('.ts'))) {
      const src = fs.readFileSync(path.join(engineDir, file), 'utf8');
      let pos = 0;
      while ((pos = src.indexOf('#include <clipping_planes_vertex>', pos)) !== -1) {
        const shaderStart = src.lastIndexOf('void main()', pos);
        assert.ok(shaderStart >= 0, `${file} clipping_planes_vertex without void main()`);
        const body = src.slice(shaderStart, pos);
        assert.ok(/\bvec4\s+mvPosition\b/.test(body), `${file} is missing "vec4 mvPosition" before #include <clipping_planes_vertex>`);
        pos += 32;
      }
    }
  });
});
