import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

let surfaceMod;
let shadersMod;
let qualityMod;

try {
  surfaceMod = await vite.ssrLoadModule('/src/engine/surfaceLighting.ts');
  shadersMod = await vite.ssrLoadModule('/src/engine/shaders.ts');
  qualityMod = await vite.ssrLoadModule('/src/engine/qualityPolicy.ts');
} finally {
  await vite.close();
}

test('Wave D3 (DL2): selectStableFixtureProxies picks 2 spatially separated units deterministically regardless of order', () => {
  const { selectStableFixtureProxies } = surfaceMod;
  const rig = [
    { unitId: 'beam-r2', x: 9.0, y: 11.0, z: -2.0, isFloor: false, type: 'beam', motion: 'pan-tilt' },
    { unitId: 'wash-l1', x: -7.5, y: 10.5, z: 1.0, isFloor: false, type: 'wash', motion: 'pan-tilt' },
    { unitId: 'floor-c', x: 0.0, y: 1.5, z: -4.0, isFloor: true, type: 'beam', motion: 'pan-tilt' },
    { unitId: 'wash-r1', x: 7.5, y: 10.5, z: 1.0, isFloor: false, type: 'wash', motion: 'pan-tilt' },
    { unitId: 'beam-l2', x: -9.0, y: 11.0, z: -2.0, isFloor: false, type: 'beam', motion: 'pan-tilt' },
    { unitId: 'wash-c', x: 0.0, y: 10.5, z: 1.0, isFloor: false, type: 'wash', motion: 'pan-tilt' },
  ];

  const first = selectStableFixtureProxies(rig);
  const reversed = selectStableFixtureProxies([...rig].reverse());
  const rotated = selectStableFixtureProxies([...rig.slice(3), ...rig.slice(0, 3)]);

  assert.equal(first.length, 2);
  assert.deepEqual(reversed, first, 'order-invariant deterministic selection');
  assert.deepEqual(rotated, first, 'rotation-invariant deterministic selection');
  assert.notEqual(first[0], first[1]);
  assert.ok(!first.includes('floor-c'), 'prefers overhead moving heads when >= 2 exist');

  // Edge cases: 0, 1, and floor-only fallback
  assert.deepEqual(selectStableFixtureProxies([]), []);
  assert.deepEqual(selectStableFixtureProxies([rig[2]]), ['floor-c']);
  const floorOnly = selectStableFixtureProxies([
    { unitId: 'fl-b', x: 4, y: 1.5, z: -3, isFloor: true, type: 'beam', motion: 'pan-tilt' },
    { unitId: 'fl-a', x: -4, y: 1.5, z: -3, isFloor: true, type: 'beam', motion: 'pan-tilt' },
  ]);
  assert.deepEqual(floorOnly, ['fl-a', 'fl-b']);
});

test('Wave D3 (DL2): computeFixtureProxySpotParams tracks lens world pose, aim, zoom, color & governed blackout', () => {
  const { computeFixtureProxySpotParams, createMutableFixtureProxySpotParams } = surfaceMod;
  const out = createMutableFixtureProxySpotParams();

  computeFixtureProxySpotParams({
    visible: true,
    type: 'wash',
    worldX: -6,
    worldY: 10,
    worldZ: 2,
    aimX: 0,
    aimY: -1,
    aimZ: 0,
    lensOffsetY: 0.4,
    opticsLength: 20,
    opticsFarRadius: 3.5,
    fluxRatio: 1.1,
    zoomScale: 1.2,
    previewR: 0.2,
    previewG: 0.8,
    previewB: 1.0,
    previewIntensity: 0.9,
    previewMaster: 1.0,
    previewBlinder: 0,
    roomGain: 1.0,
    blackout: false,
  }, out);

  assert.ok(Math.abs(out.posY - 9.6) < 1e-6, 'offset along aim by lensOffsetY');
  assert.ok(Math.abs(out.targetY - (9.6 - 20)) < 1e-6, 'aims along committed aim axis');
  assert.equal(out.r, 0.2);
  assert.equal(out.g, 0.8);
  assert.equal(out.b, 1.0);
  assert.ok(out.intensity > 100);
  assert.ok(out.angle >= 0.18 && out.angle <= 0.92);

  // Narrower zoom tightens SpotLight angle
  const narrow = createMutableFixtureProxySpotParams();
  computeFixtureProxySpotParams({
    visible: true,
    type: 'beam',
    worldX: -6, worldY: 10, worldZ: 2,
    aimX: 0, aimY: -1, aimZ: 0,
    lensOffsetY: 0.4, opticsLength: 20, opticsFarRadius: 3.5, fluxRatio: 1.0,
    zoomScale: 0.35,
    previewR: 1, previewG: 0, previewB: 0,
    previewIntensity: 0.9, previewMaster: 1, previewBlinder: 0, roomGain: 1, blackout: false,
  }, narrow);
  assert.ok(narrow.angle < out.angle, 'tighter zoom narrows SpotLight cone angle');

  // Hard blackout or master 0 immediately kills intensity to exact 0
  computeFixtureProxySpotParams({
    visible: true,
    type: 'wash',
    worldX: -6, worldY: 10, worldZ: 2,
    aimX: 0, aimY: -1, aimZ: 0,
    lensOffsetY: 0.4, opticsLength: 20, opticsFarRadius: 3.5, fluxRatio: 1.0,
    zoomScale: 1.0,
    previewR: 1, previewG: 1, previewB: 1,
    previewIntensity: 1.5, previewMaster: 1.0, previewBlinder: 1.0, roomGain: 1.0, blackout: true,
  }, out);
  assert.equal(out.intensity, 0);
});

test('Wave D3 (DL19): ShowCoupledFillEnvelope preserves exact 0 blackout (no 0.06 floor), instant darkening & governed rise', () => {
  const {
    ShowCoupledFillEnvelope,
    createMutableShowCoupledFillOutput,
    LEGACY_HOUSE_AMBIENT_INTENSITY,
    LEGACY_ENVIRONMENT_INTENSITY,
  } = surfaceMod;
  const env = new ShowCoupledFillEnvelope();
  const out = createMutableShowCoupledFillOutput();

  // Start in full lit show: rises smoothly (governed rise, not 1-frame snap)
  env.step({
    dt: 0.016,
    enabled: true,
    blackout: false,
    previewMaster: 1,
    activeLightPower: 1,
    previewLedBright: 0.8,
    previewBlinder: 0,
    previewStrobeBarBright: 0,
    roomGain: 1,
    ambientGain: 1,
    hasCustomAmbience: false,
  }, out);
  assert.equal(out.active, true);
  assert.ok(out.envelope > 0 && out.envelope < 0.25, 'governed rise prevents single-frame full ambient flash');
  const firstStep = out.ambientIntensity;

  for (let i = 0; i < 60; i++) {
    env.step({
      dt: 0.033,
      enabled: true,
      blackout: false,
      previewMaster: 1,
      activeLightPower: 1,
      previewLedBright: 0.8,
      previewBlinder: 0,
      previewStrobeBarBright: 0,
      roomGain: 1,
      ambientGain: 1,
      hasCustomAmbience: false,
    }, out);
  }
  assert.ok(out.ambientIntensity > firstStep);
  assert.ok(out.ambientIntensity <= LEGACY_HOUSE_AMBIENT_INTENSITY + 1e-6);
  assert.ok(out.environmentIntensity <= LEGACY_ENVIRONMENT_INTENSITY + 1e-6);
  assert.ok(out.ambientIntensity > LEGACY_HOUSE_AMBIENT_INTENSITY * 0.95);

  // Instant darkening on blackout: exact 0.0, NO 0.06 floor!
  env.step({
    dt: 0.016,
    enabled: true,
    blackout: true,
    previewMaster: 0,
    activeLightPower: 1,
    previewLedBright: 1,
    previewBlinder: 1,
    previewStrobeBarBright: 3.8,
    roomGain: 1,
    ambientGain: 1,
    hasCustomAmbience: false,
  }, out);
  assert.equal(out.envelope, 0);
  assert.equal(out.ambientIntensity, 0);
  assert.equal(out.environmentIntensity, 0);

  // All emitters dark with master=1 -> exact 0 (no 0.06 show floor)
  env.step({
    dt: 0.016,
    enabled: true,
    blackout: false,
    previewMaster: 1,
    activeLightPower: 0,
    previewLedBright: 0,
    previewBlinder: 0,
    previewStrobeBarBright: 0,
    roomGain: 1,
    ambientGain: 1,
    hasCustomAmbience: false,
  }, out);
  assert.equal(out.ambientIntensity, 0);
  assert.equal(out.environmentIntensity, 0);

  // Disabled (Performance / compatibility) restores exact legacy ambient & env scalars when lit
  env.step({
    dt: 0.016,
    enabled: false,
    blackout: false,
    previewMaster: 1,
    activeLightPower: 0.1,
    previewLedBright: 0,
    previewBlinder: 0,
    previewStrobeBarBright: 0,
    roomGain: 1,
    ambientGain: 1,
    hasCustomAmbience: false,
  }, out);
  assert.equal(out.active, false);
  assert.equal(out.ambientIntensity, LEGACY_HOUSE_AMBIENT_INTENSITY);
  assert.equal(out.environmentIntensity, LEGACY_ENVIRONMENT_INTENSITY);
});

test('Wave D3 (DL20): LED HDR gain resolution & full Three.js fog/tail shader contract', () => {
  const { resolveLedEmissiveGain, DESKTOP_LED_HDR_EMISSIVE_GAIN, DEFAULT_LED_EMISSIVE_GAIN } = surfaceMod;
  const { LED_WALL_VERT, LED_WALL_FRAG, DIRECT_OUTPUT_SURFACE_TAIL_GLSL, DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } = shadersMod;

  // Desktop-high Balanced/Cinematic -> 1.6
  assert.equal(
    resolveLedEmissiveGain({
      ledHdrGain: true, tier: 'high', xrActive: false, trueColour: false, reducedEffects: false, prefersReducedMotion: false,
    }),
    DESKTOP_LED_HDR_EMISSIVE_GAIN,
  );
  // Every restriction/compatibility path -> exact 1.0
  assert.equal(resolveLedEmissiveGain({ ledHdrGain: false, tier: 'high', xrActive: false, trueColour: false, reducedEffects: false, prefersReducedMotion: false }), DEFAULT_LED_EMISSIVE_GAIN);
  assert.equal(resolveLedEmissiveGain({ ledHdrGain: true, tier: 'low', xrActive: false, trueColour: false, reducedEffects: false, prefersReducedMotion: false }), DEFAULT_LED_EMISSIVE_GAIN);
  assert.equal(resolveLedEmissiveGain({ ledHdrGain: true, tier: 'high', xrActive: true, trueColour: false, reducedEffects: false, prefersReducedMotion: false }), DEFAULT_LED_EMISSIVE_GAIN);
  assert.equal(resolveLedEmissiveGain({ ledHdrGain: true, tier: 'high', xrActive: false, trueColour: true, reducedEffects: false, prefersReducedMotion: false }), DEFAULT_LED_EMISSIVE_GAIN);
  assert.equal(resolveLedEmissiveGain({ ledHdrGain: true, tier: 'high', xrActive: false, trueColour: false, reducedEffects: true, prefersReducedMotion: false }), DEFAULT_LED_EMISSIVE_GAIN);
  assert.equal(resolveLedEmissiveGain({ ledHdrGain: true, tier: 'high', xrActive: false, trueColour: false, reducedEffects: false, prefersReducedMotion: true }), DEFAULT_LED_EMISSIVE_GAIN);

  // Shader structure checks: fog vertex/fragment + uEmissiveGain + fog strictly before tonemapping/colorspace tail
  assert.match(LED_WALL_VERT, /#include <fog_pars_vertex>/);
  assert.match(LED_WALL_VERT, /#include <fog_vertex>/);
  assert.match(LED_WALL_FRAG, /#include <fog_pars_fragment>/);
  assert.match(LED_WALL_FRAG, /uniform float uEmissiveGain;/);
  const zeroReturnIdx = LED_WALL_FRAG.indexOf('if (uBrightness <= 0.0)');
  const fogIdx = LED_WALL_FRAG.indexOf('#include <fog_fragment>');
  const tailIdx = LED_WALL_FRAG.indexOf('#include <tonemapping_fragment>');
  assert.ok(zeroReturnIdx >= 0, 'preserves uBrightness <= 0 exact-black early return');
  assert.ok(fogIdx > zeroReturnIdx, 'fog runs after exact-black early return');
  assert.ok(tailIdx > fogIdx, 'fog runs strictly before tonemapping/colorspace output tail');
  // Shared output tails remain completely clean (no fog leaked into shared tails for beams/vapor/lasers)
  assert.ok(!DIRECT_OUTPUT_SURFACE_TAIL_GLSL.includes('fog_fragment'));
  assert.ok(!DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL.includes('fog_fragment'));
});

test('Wave D3 (DL3): qualityPolicy presentation flags cleanly separate Performance vs Balanced/Cinematic/XR/accessibility', () => {
  const { resolveEffectiveQuality } = qualityMod;
  const bal = resolveEffectiveQuality({ preset: 'auto', baseSettings: {}, tier: 'high', prefersReducedMotion: false, xrSurface: false });
  assert.deepEqual(bal.presentation, { fixtureProxies: true, showCoupledFill: true, ledHdrGain: true, contactGrounding: true });

  const perf = resolveEffectiveQuality({ preset: 'performance', baseSettings: {}, tier: 'high', prefersReducedMotion: false, xrSurface: false });
  assert.deepEqual(perf.presentation, { fixtureProxies: false, showCoupledFill: false, ledHdrGain: false, contactGrounding: false });

  const xr = resolveEffectiveQuality({ preset: 'cinematic', baseSettings: {}, tier: 'high', prefersReducedMotion: false, xrSurface: true });
  assert.deepEqual(xr.presentation, { fixtureProxies: false, showCoupledFill: false, ledHdrGain: false, contactGrounding: false });
});
