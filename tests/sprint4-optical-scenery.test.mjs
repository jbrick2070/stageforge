import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import * as THREE from 'three';

let server;
let ledSpillMod;
let fabricsMod;
let sceneryMod;
let presetsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
    logLevel: 'error',
  });
  ledSpillMod = await server.ssrLoadModule('/src/engine/ledZoneSpill.ts');
  fabricsMod = await server.ssrLoadModule('/src/engine/scenicFabrics.ts');
  sceneryMod = await server.ssrLoadModule('/src/engine/opticalScenerySystem.ts');
  presetsMod = await server.ssrLoadModule('/src/data/presets.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('Sprint 4: Parametric LED architecture, ROE presets & anti-moiré derivative grid', () => {
  it('builds all 4 parametric forms within 128-512 tris with separate normalized media UVs and metric physical UVs', () => {
    const forms = [
      { form: 'concave-arc', width: 14, height: 6, radius: 16 },
      { form: 'convex-column', width: 2.4, height: 5.5, radius: 0.75, arcRad: Math.PI * 1.2 },
      { form: 'overhead-ribbon', width: 15, height: 1.2, radius: 14 },
      { form: 'transparent-mesh', width: 10, height: 5 },
    ];
    for (const opts of forms) {
      const geo = sceneryMod.buildParametricLedGeometry(opts);
      const tris = geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
      assert.ok(tris >= 128 && tris <= 512, `${opts.form} tris=${tris} in [128, 512]`);
      const uv = geo.getAttribute('uv');
      const metric = geo.getAttribute('aMetricUv');
      assert.ok(uv && metric, `${opts.form} carries both uv and aMetricUv`);
      // Media UV spans [0, 1], while metric UV spans physical dimensions in metres.
      let maxU = 0, maxMetricX = 0, maxMetricY = 0;
      for (let i = 0; i < uv.count; i++) {
        maxU = Math.max(maxU, uv.getX(i));
        maxMetricX = Math.max(maxMetricX, metric.getX(i));
        maxMetricY = Math.max(maxMetricY, metric.getY(i));
      }
      assert.ok(Math.abs(maxU - 1) < 1e-4);
      assert.ok(maxMetricX >= opts.width * 0.85, `${opts.form} metric X=${maxMetricX}`);
      assert.ok(Math.abs(maxMetricY - opts.height) < 1e-3, `${opts.form} metric Y=${maxMetricY}`);
      geo.dispose();
    }
  });

  it('keeps product-faithful ROE Carbon / Vanish presets distinct from generic artistic transparency and obeys ordered grid bounds', () => {
    const P = sceneryMod.LED_PRODUCT_PRESETS;
    assert.equal(P['roe-cb3'].transparency, 0);
    assert.equal(P['roe-cb5'].transparency, 0);
    assert.equal(P['roe-cb8'].transparency, 0);
    assert.equal(P['roe-v5s'].transparency, 0.35);
    assert.equal(P['roe-v8s'].transparency, 0.62);
    assert.equal(P['roe-v8t'].transparency, 0.50);
    assert.equal(P['roe-v8-legacy'].transparency, 0.60);
    assert.equal(P['roe-vanish-air'].transparency, 0.92);
    assert.equal(P['roe-vanish-air'].transparencyMetricKind, 'visual-transparency-marketing');
    assert.equal(P['generic-mesh'].transparencyMetricKind, 'artistic-control');

    // Derivative-filtered grid coverage stays finite, in [0, 1], and matches gx + gy - gx*gy at minified limit (fw > 0.5).
    const minCov = sceneryMod.evaluateFilteredGridCoverageCpu(0.3, 0.7, 1.25, 0.9, 0.2, 0.4);
    const expectedMin = 0.2 + 0.4 - 0.2 * 0.4;
    assert.ok(Math.abs(minCov - expectedMin) < 1e-6, `minified limit ${minCov} === ${expectedMin}`);

    // Resolved close-up bar center gives 1.0 coverage.
    const centerCov = sceneryMod.evaluateFilteredGridCoverageCpu(0.5, 0.5, 0.01, 0.01, 0.2, 0.2);
    assert.ok(centerCov > 0.99);
  });
});

describe('Sprint 4: 4x2 linear LED zone illumination sampler & blackout', () => {
  it('allocates exact 96-byte raw zones, averages checkerboard in linear space (not sRGB), and zeroes on blackout', () => {
    const rec = ledSpillMod.createLedZoneSpillRecord();
    assert.equal(rec.rawZones.byteLength, 96);
    assert.equal(rec.zonesVec3.length, 8);

    // Alternating 0 / 255 checkerboard in 8x4 RGBA8: linear average must be 0.5 * 0.78 = 0.39 (not sRGB 0.5^2.2 = 0.217!).
    const checker = new Uint8Array(8 * 4 * 4);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 8; x++) {
        const v = (x + y) % 2 === 0 ? 255 : 0;
        const off = (y * 8 + x) * 4;
        checker[off] = checker[off + 1] = checker[off + 2] = v;
        checker[off + 3] = 255;
      }
    }
    ledSpillMod.aggregateRgba8x4ToLinearZones(checker, 1.0, rec);
    for (let i = 0; i < 8; i++) {
      assert.ok(Math.abs(rec.zonesVec3[i].x - 0.39) < 1e-4, `zone ${i} linear checkerboard avg=${rec.zonesVec3[i].x}`);
    }

    // Procedural evaluator produces non-zero linear output when lit and strict 0 on blackout.
    ledSpillMod.evaluateProceduralLedZones(rec, {
      mode: 0,
      brightness: 1.0,
      time: 1.5,
      speed: 0.5,
      phaseOffset: 0,
      colorA: new THREE.Color(0x00f0ff),
      colorB: new THREE.Color(0xff00aa),
      bass: 0.6,
      mid: 0.4,
      high: 0.3,
      beatPulse: 0.8,
      blackout: false,
    }, 1500);
    assert.equal(rec.source, 'procedural');
    assert.ok(rec.zonesVec3.some((z) => z.lengthSq() > 0.01));
    const portalSpill = rec.zonesVec3.reduce((sum, zone) => sum + zone.length(), 0);
    ledSpillMod.evaluateProceduralLedZones(rec, {
      mode: 6, brightness: 1, time: 1.5, speed: 0.5, phaseOffset: 0,
      colorA: new THREE.Color(0x00f0ff), colorB: new THREE.Color(0xff00aa),
      bass: 0.6, mid: 0.4, high: 0.3, beatPulse: 0.8, blackout: false,
    }, 1500);
    const textSpill = rec.zonesVec3.reduce((sum, zone) => sum + zone.length(), 0);
    assert.ok(textSpill > 0 && textSpill < portalSpill * 0.45);

    ledSpillMod.evaluateProceduralLedZones(rec, {
      mode: 0,
      brightness: 1.0,
      time: 1.52,
      speed: 0.5,
      phaseOffset: 0,
      colorA: new THREE.Color(0x00f0ff),
      colorB: new THREE.Color(0xff00aa),
      bass: 0.6,
      mid: 0.4,
      high: 0.3,
      beatPulse: 0.8,
      blackout: true,
    }, 1520);
    assert.equal(rec.source, 'blackout');
    assert.equal(rec.gain, 0);
    assert.ok(rec.rawZones.every((v) => v === 0));
  });
});

describe('Sprint 4: Finite scrim segment attenuation, cloth sway, velvet RG8 map & scenery presets', () => {
  it('attenuates beams ONLY through the finite scrim rectangle (never beside/behind) and pins sway at uv.y=1', () => {
    const scrim = {
      center: new THREE.Vector3(0, 4, 2),
      right: new THREE.Vector3(1, 0, 0),
      up: new THREE.Vector3(0, 1, 0),
      normal: new THREE.Vector3(0, 0, 1),
      halfWidth: 5,
      halfHeight: 3,
      transmission: 0.55,
    };

    // Ray piercing center of scrim -> attenuated to 0.55.
    const hitT = fabricsMod.evaluateFiniteScrimTransmission(
      new THREE.Vector3(0, 5, -2),
      new THREE.Vector3(0, 3, 6),
      [scrim],
    );
    assert.ok(Math.abs(hitT - 0.55) < 1e-6);

    // Ray passing beside scrim (x = 8 > halfWidth 5) -> unattenuated (1.0).
    const besideT = fabricsMod.evaluateFiniteScrimTransmission(
      new THREE.Vector3(8, 5, -2),
      new THREE.Vector3(8, 3, 6),
      [scrim],
    );
    assert.equal(besideT, 1.0);

    // Ray entirely behind scrim without crossing -> unattenuated (1.0).
    const behindT = fabricsMod.evaluateFiniteScrimTransmission(
      new THREE.Vector3(0, 5, -4),
      new THREE.Vector3(0, 3, -1),
      [scrim],
    );
    assert.equal(behindT, 1.0);

    // Two stacked scrims multiply transmissions (0.55 * 0.80 = 0.44).
    const scrim2 = { ...scrim, center: new THREE.Vector3(0, 4, 3.5), transmission: 0.80 };
    const doubleT = fabricsMod.evaluateFiniteScrimTransmission(
      new THREE.Vector3(0, 5, -2),
      new THREE.Vector3(0, 3, 6),
      [scrim, scrim2],
    );
    assert.ok(Math.abs(doubleT - 0.44) < 1e-6);

    // Cloth sway is strictly 0 at top batten (uv.y = 1) and bounded at bottom (uv.y = 0).
    assert.equal(fabricsMod.evaluateClothSwayOffset(2.5, 1.0, 3.7), 0);
    const botSway = Math.abs(fabricsMod.evaluateClothSwayOffset(1.2, 0.0, 2.1));
    assert.ok(botSway <= 0.056);

    // Deterministic 256x256 RG8 velvet weave pixels.
    const w1 = fabricsMod.generateVelvetWeaveRg8Pixels(256);
    const w2 = fabricsMod.generateVelvetWeaveRg8Pixels(256);
    assert.equal(w1.byteLength, 256 * 256 * 2);
    assert.deepEqual(w1, w2);
  });

  it('keeps preset "none" at 0 textures/meshes and tags every OpticalScenerySystem mesh with exportRole="preview"', () => {
    const scene = new THREE.Scene();
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
    const rig = presetsMod.RIG_TEMPLATES.arena_mainstage;
    const sys = new sceneryMod.OpticalScenerySystem(scene, 'high');

    sys.rebuild(rig, 'none', deckMat);
    const noneStats = sys.getStats();
    assert.equal(noneStats.active, false);
    assert.equal(noneStats.velvetTextureAllocated, false);
    assert.equal(noneStats.ledSurfaceCount, 0);
    assert.equal(noneStats.scrimCount, 0);

    sys.rebuild(rig, 'integrated-cutaway', deckMat);
    const cutStats = sys.getStats();
    assert.equal(cutStats.active, true);
    assert.equal(cutStats.ledSurfaceCount, 3);
    assert.equal(cutStats.scrimCount, 1);
    assert.equal(cutStats.velvetCount, 3);
    assert.equal(cutStats.hasCyclorama, true);
    assert.equal(cutStats.hasPerimeterSkirt, true);
    assert.equal(cutStats.velvetTextureAllocated, true);

    sys.group.traverse((obj) => {
      if (obj.isMesh) {
        assert.equal(obj.userData.exportRole, 'preview', `scenery mesh "${obj.name}" must stay preview-only`);
      }
    });

    // Returning to 'none' releases the lazy velvet texture immediately.
    sys.rebuild(rig, 'none', deckMat);
    assert.equal(sys.getStats().velvetTextureAllocated, false);
    sys.dispose();
    deckMat.dispose();
  });

  it('Sprint 169: fox-theatre scrimGain dims front wash when no hero beams are lit and preserves cyclorama and other presets', () => {
    const scene = new THREE.Scene();
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
    const sys = new sceneryMod.OpticalScenerySystem(scene, 'high');
    const baseFrame = {
      timeSec: 1,
      previewMaster: 1,
      blackout: false,
      ledMode: 0,
      ledBrightness: 0.5,
      ledSpeed: 0.5,
      ledPhaseOffset: 0,
      primaryColor: new THREE.Color(0xffffff),
      accentColor: new THREE.Color(0xffffff),
      bass: 0,
      mid: 0,
      high: 0,
      beatPulse: 0,
      backdropGain: 1.2,
    };
    const mkBeam = (intensity) => ({
      origin: new THREE.Vector3(0, 6, 0),
      axis: new THREE.Vector3(0, -1, 0),
      basisX: new THREE.Vector3(1, 0, 0),
      basisY: new THREE.Vector3(0, 0, 1),
      r: 1, g: 1, b: 1, intensity,
      range: 10, halfTanX: 0.2, halfTanY: 0.2,
    });
    const readScrimWash = () => {
      let val = null;
      sys.group.traverse((obj) => {
        if (val === null && obj.isMesh && obj.material?.uniforms?.uFrontWashIntensity) {
          val = obj.material.uniforms.uFrontWashIntensity.value;
        }
      });
      return val;
    };

    sys.rebuild(presetsMod.RIG_TEMPLATES.small_theatre, 'fox-theatre', deckMat);
    sys.update({ ...baseFrame, heroBeams: undefined });
    const cycNoBeam = sys.cyclorama.uniforms.uCycIntensity.value;
    assert.ok(readScrimWash() <= 0.3 * 0.14 + 1e-6, `no beams wash=${readScrimWash()}`);

    sys.update({ ...baseFrame, heroBeams: [mkBeam(0.6), mkBeam(0.5)] });
    assert.ok(Math.abs(readScrimWash() - 1.2 * 0.14) < 1e-6, `lit beams wash=${readScrimWash()}`);
    assert.equal(sys.cyclorama.uniforms.uCycIntensity.value, cycNoBeam);

    sys.update({ ...baseFrame, blackout: true, heroBeams: [mkBeam(1)] });
    assert.equal(readScrimWash(), 0);

    // Other preset with a scrim is unchanged
    sys.rebuild(presetsMod.RIG_TEMPLATES.arena_mainstage, 'integrated-cutaway', deckMat);
    sys.update({ ...baseFrame, heroBeams: undefined });
    assert.ok(Math.abs(readScrimWash() - 1.2 * 0.14) < 1e-6, `other preset wash=${readScrimWash()}`);

    sys.dispose();
    deckMat.dispose();
  });
});
