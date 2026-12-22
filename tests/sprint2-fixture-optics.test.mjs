import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

/**
 * Independent Planck spectrum integration using Wyman-Sloan-Shirley (2013) analytical
 * CIE 1931 color-matching functions (360..830 nm at 1 nm step) -> linear sRGB normalized by R.
 */
function wySloanShirleyXyz(lambdaNm) {
  const t1 = (lambdaNm - 442.0) * (lambdaNm < 442.0 ? 0.0624 : 0.0374);
  const t2 = (lambdaNm - 599.8) * (lambdaNm < 599.8 ? 0.0264 : 0.0323);
  const t3 = (lambdaNm - 501.1) * (lambdaNm < 501.1 ? 0.0490 : 0.0382);
  const x = 0.362 * Math.exp(-0.5 * t1 * t1) + 1.056 * Math.exp(-0.5 * t2 * t2) - 0.065 * Math.exp(-0.5 * t3 * t3);
  const u1 = (lambdaNm - 568.8) * (lambdaNm < 568.8 ? 0.0213 : 0.0247);
  const u2 = (lambdaNm - 530.9) * (lambdaNm < 530.9 ? 0.0613 : 0.0322);
  const y = 0.821 * Math.exp(-0.5 * u1 * u1) + 0.286 * Math.exp(-0.5 * u2 * u2);
  const v1 = (lambdaNm - 437.0) * (lambdaNm < 437.0 ? 0.0845 : 0.0278);
  const v2 = (lambdaNm - 459.0) * (lambdaNm < 459.0 ? 0.0385 : 0.0725);
  const z = 1.217 * Math.exp(-0.5 * v1 * v1) + 0.681 * Math.exp(-0.5 * v2 * v2);
  return [x, y, z];
}

function planckNormalizedLinearSrgb(kelvin) {
  const c2 = 1.438776877e-2; // h*c/k_B (m*K)
  let X = 0, Y = 0, Z = 0;
  for (let nm = 360; nm <= 830; nm += 1) {
    const m = nm * 1e-9;
    const rad = Math.pow(m, -5) / (Math.exp(c2 / (m * kelvin)) - 1);
    const [cx, cy, cz] = wySloanShirleyXyz(nm);
    X += rad * cx;
    Y += rad * cy;
    Z += rad * cz;
  }
  const r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  const g = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
  const b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  return { r: 1, g: Math.max(0, g / r), b: Math.max(0, b / r) };
}

describe('Sprint 2: fixture optics, HG haze, tungsten thermal lag, glare coronas & neon XR viewport', () => {
  let server;
  let optics;
  let glare;
  let beamProxy;
  let neonMod;

  before(async () => {
    server = await createServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'custom',
      logLevel: 'error',
    });
    optics = await server.ssrLoadModule('/src/engine/fixtureOpticsModel.ts');
    glare = await server.ssrLoadModule('/src/engine/glareAndHaloSystem.ts');
    beamProxy = await server.ssrLoadModule('/src/engine/beamProxy.ts');
    neonMod = await server.ssrLoadModule('/src/engine/neonFrame.ts');
  });

  after(async () => {
    await server?.close();
  });

  it('generalized Gaussian beam/field profile hits exact 50% at beam/2 and 10% at field/2 and stays finite on hostile angles', () => {
    const p = optics.computeBeamFieldProfile(6.3, 8.8, 12.0);
    assert.equal(p.provenance, 'calibrated');
    const halfBeam = (6.3 * 0.5) * Math.PI / 180;
    const halfField = (8.8 * 0.5) * Math.PI / 180;
    const atCenter = optics.evaluateBeamFieldProfile(0, p);
    const atBeam = optics.evaluateBeamFieldProfile(halfBeam, p);
    const atField = optics.evaluateBeamFieldProfile(halfField, p);
    const beyondCutoff = optics.evaluateBeamFieldProfile((13.0 * 0.5) * Math.PI / 180, p);
    assert.ok(Math.abs(atCenter - 1.0) < 1e-6);
    assert.ok(Math.abs(atBeam - 0.5) < 1e-6, `expected 0.5 at beam boundary, got ${atBeam}`);
    assert.ok(Math.abs(atField - 0.1) < 1e-6, `expected 0.1 at field boundary, got ${atField}`);
    assert.equal(beyondCutoff, 0);

    // Equal or missing field angle falls back cleanly with provenance = 'estimated' without throwing or returning NaN.
    const eq = optics.computeBeamFieldProfile(10, 10);
    assert.equal(eq.provenance, 'estimated');
    assert.ok(Number.isFinite(optics.evaluateBeamFieldProfile(0.05, eq)));
    const bad = optics.computeBeamFieldProfile(Number.NaN, -5);
    assert.equal(bad.provenance, 'estimated');
    assert.ok(Number.isFinite(optics.evaluateBeamFieldProfile(0.05, bad)));
  });

  it('Henyey-Greenstein phase ratios and normalized haze mixture match analytical reference values', () => {
    const ratio62 = optics.evaluateHgPhase(1, 0.62) / optics.evaluateHgPhase(0, 0.62);
    const ratio80 = optics.evaluateHgPhase(1, 0.80) / optics.evaluateHgPhase(0, 0.80);
    assert.ok(Math.abs(ratio62 - 29.6853) < 0.001, `expected 29.6853 at g=0.62, got ${ratio62}`);
    assert.ok(Math.abs(ratio80 - 262.5281) < 0.001, `expected 262.5281 at g=0.80, got ${ratio80}`);

    // Normalized mixture equals 1.0 at side view (mu=0) and obeys perceptual cap 4.8 on-axis.
    assert.ok(Math.abs(optics.evaluateHazeScatter(0, 0.62, 4.8) - 1.0) < 1e-6);
    assert.equal(optics.evaluateHazeScatter(1, 0.62, 4.8), 4.8);
    const uncappedFwd = optics.evaluateHazeScatter(1, 0.62, 0);
    assert.ok(Math.abs(uncappedFwd - 15.1376) < 0.01, `expected uncapped mix ~15.1376, got ${uncappedFwd}`);
  });

  it('tungsten first-order presets match exact rise/fall timings, Planck cubic fit, and instant blackout cutoff', () => {
    // Fast DWE: 10->90% rise = tau*ln(9) = 76.9029 ms; 90->10% fall = tau*ln(9) = 406.4865 ms
    const fast = optics.TUNGSTEN_PRESETS['fast-dwe'];
    const st = optics.createTungstenFilamentState();
    st.heat = 0.1;
    optics.stepTungstenFilament(st, 1.0, 0.0769029, false, fast);
    assert.ok(Math.abs(st.luminance - 0.9) < 0.002, `fast rise 10->90% expected ~0.9, got ${st.luminance}`);

    st.heat = 0.9;
    optics.stepTungstenFilament(st, 0.0, 0.4064865, false, fast);
    assert.ok(Math.abs(st.luminance - 0.1) < 0.002, `fast cool 90->10% expected ~0.1, got ${st.luminance}`);

    // Heavy warm (L = h^2): from L=0.9 (h=sqrt(0.9)) to L=0.1 (h=sqrt(0.1)) in 373.5282 ms
    const heavy = optics.TUNGSTEN_PRESETS['heavy-warm'];
    st.heat = Math.sqrt(0.9);
    optics.stepTungstenFilament(st, 0.0, 0.3735282, false, heavy);
    assert.ok(Math.abs(st.luminance - 0.1) < 0.002, `heavy cool 90->10% expected ~0.1, got ${st.luminance}`);

    // Guard dt <= 0 and NaN without mutating state.
    const prevHeat = st.heat;
    optics.stepTungstenFilament(st, 1.0, 0, false, fast);
    assert.equal(st.heat, prevHeat);
    optics.stepTungstenFilament(st, 1.0, Number.NaN, false, fast);
    assert.equal(st.heat, prevHeat);

    // Hard blackout immediately extinguishes residual hot filament to 0 on the very next frame.
    st.heat = 0.95;
    optics.stepTungstenFilament(st, 0.0, 0.016, true, heavy);
    assert.equal(st.heat, 0);
    assert.equal(st.luminance, 0);

    // Validate 1700-3200 K cubic fit against independent Wyman-Sloan-Shirley Planck integration.
    let maxErrG = 0;
    let maxErrB = 0;
    const out = { r: 0, g: 0, b: 0 };
    for (let k = 1700; k <= 3200; k += 50) {
      const ref = planckNormalizedLinearSrgb(k);
      optics.evaluateTungstenChromaticityLinear(k, out);
      maxErrG = Math.max(maxErrG, Math.abs(out.g - ref.g));
      maxErrB = Math.max(maxErrB, Math.abs(out.b - ref.b));
    }
    assert.ok(maxErrG < 0.0005, `expected G error < 0.0005, got ${maxErrG}`);
    assert.ok(maxErrB < 0.005, `expected B error < 0.005, got ${maxErrB}`);
  });

  it('GlareAndHaloSystem enforces 256 cap, preview export role, zero matrices, blackout cutoff, and clean disposal', () => {
    const scene = new THREE.Scene();
    const sys = new glare.GlareAndHaloSystem(scene);
    assert.equal(sys.mesh.userData.exportRole, 'preview');
    assert.equal(sys.mesh.frustumCulled, false);
    assert.equal(sys.getStats().bufferBytes, 256 * 13 * 4);
    assert.equal(sys.material.uniforms.uHeadset.value, 0);
    sys.setHeadset(true);
    assert.equal(sys.material.uniforms.uHeadset.value, 1);
    sys.setHeadset(false);
    assert.equal(sys.material.uniforms.uHeadset.value, 0);

    sys.beginFrame();
    for (let i = 0; i < 300; i++) {
      sys.addEmitter(i, 5, 0, 0, -1, 0, 18, 1, 0.8, 0.5, 1.0, 0.3, glare.GLARE_STYLE_BEAM);
    }
    sys.finishFrame(false);
    assert.equal(sys.getStats().activeCount, 256);
    assert.equal(sys.getStats().addedDraws, 1);
    assert.equal(sys.mesh.visible, true);

    // Blackout immediately hides the glare batch with 0 active emitters.
    sys.finishFrame(true);
    assert.equal(sys.getStats().activeCount, 0);
    assert.equal(sys.getStats().addedDraws, 0);
    assert.equal(sys.mesh.visible, false);

    // Scene-global soft-clip uniforms must be synced in volumetricBeamProxy.
    for (const u of ['uFloorY', 'uDeckRects', 'uDeckHeights', 'uDeckTop', 'uBackWallPlane']) {
      assert.ok(beamProxy.volumetricBeamProxy.sharedUniforms.includes(u), `missing ${u} in beamProxy.sharedUniforms`);
    }

    sys.dispose();
    assert.equal(scene.children.length, 0);
  });

  it('NeonFrameController updates uViewportHeight dynamically per-eye via onBeforeRender', () => {
    const scene = new THREE.Scene();
    const ctrl = new neonMod.NeonFrameController(scene, 'high', 720);
    const rig = {
      venue: 'arena',
      stageWidth: 20,
      stageDepth: 10,
      stageHeight: 1.5,
      ledWall: { enabled: true, width: 14, height: 6, curve: 0, sideWings: false },
    };
    ctrl.setLayout(rig, []);
    ctrl.setPolicy(true, false);
    const mesh = scene.children.find((c) => c.name === 'Neon architecture batch');
    assert.ok(mesh, 'expected neon architecture mesh');
    assert.equal(mesh.material.toneMapped, true);
    mesh.onBeforeRender({
      getCurrentViewport(v) { v.set(0, 0, 1680, 1760); return v; },
    });
    assert.equal(mesh.material.uniforms.uViewportHeight.value, 1760);
    ctrl.dispose();
  });
});
