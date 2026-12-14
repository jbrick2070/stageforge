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

test('fixture proxy selection follows brightness and retains lit incumbents near ties', () => {
  const { selectFixtureProxies } = surfaceMod;
  const makeFixture = (lastPreviewIntensity, fluxRatio = 1) => ({
    lastPreviewIntensity, optics: { fluxRatio, length: 20 }, lensOffsetY: 0.4,
    lastWorldX: 0, lastWorldY: 9, lastWorldZ: 0, lastAimX: 0, lastAimY: -1, lastAimZ: 0,
  });
  const floorOnly = { uDeckRects: { value: [] } };
  const a = makeFixture(0.8);
  const b = makeFixture(0.75);
  const c = makeFixture(0.4, 1.5);
  const sky = { ...makeFixture(1.6, 4), lastAimY: 1 };
  const selected = [null, null];
  const candidates = [sky, c, a, b];

  selectFixtureProxies(candidates, selected, floorOnly);
  assert.deepEqual(selected, [a, b]);
  c.lastPreviewIntensity = 0.58; // 0.87 is within 20% of the weaker incumbent.
  selectFixtureProxies(candidates, selected, floorOnly);
  assert.deepEqual(selected, [a, b]);
  c.lastPreviewIntensity = 0.66;
  selectFixtureProxies(candidates, selected, floorOnly);
  assert.deepEqual(selected, [a, c]);
  a.lastPreviewIntensity = 0;
  b.lastPreviewIntensity = 0;
  selectFixtureProxies(candidates, selected, floorOnly);
  assert.deepEqual(selected, [null, c]);
  c.lastPreviewIntensity = 0;
  selectFixtureProxies(candidates, selected, floorOnly);
  assert.deepEqual(selected, [null, null]);
});

test('Wave D3 (DL2): computeFixtureProxySpotParams tracks lens world pose, aim, zoom, color & governed blackout', () => {
  const { computeFixtureProxySpotParams, createMutableFixtureProxySpotParams } = surfaceMod;
  const out = createMutableFixtureProxySpotParams();
  const floorOnly = { uDeckRects: { value: [] } };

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
  }, out, floorOnly);

  assert.ok(Math.abs(out.posY - 9.6) < 1e-6, 'offset along aim by lensOffsetY');
  assert.equal(out.targetY, 0, 'lands on the venue floor');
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
  }, narrow, floorOnly);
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
  }, out, floorOnly);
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
  assert.ok(Math.abs(out.ambientIntensity - LEGACY_HOUSE_AMBIENT_INTENSITY * 0.9) < 1e-4);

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

  // Desktop-high Balanced/Cinematic -> 1.25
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
