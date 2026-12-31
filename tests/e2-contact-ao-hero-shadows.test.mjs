import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const REPO_ROOT = resolve('.');
const CHECK_BUNDLE = join(REPO_ROOT, 'scripts', 'check-bundle.mjs');

let server;
let contactAoPass;
let heroShadows;
let cinematicPipeline;
let enginePost;
let qualityPolicy;
let renderSettings;
let renderBatcher;
let shaders;
let venueGrounding;
let gpuTimer;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  contactAoPass = await server.ssrLoadModule('/src/engine/contactAoPass.ts');
  heroShadows = await server.ssrLoadModule('/src/engine/heroShadows.ts');
  cinematicPipeline = await server.ssrLoadModule('/src/engine/cinematicPipeline.ts');
  enginePost = await server.ssrLoadModule('/src/engine/enginePost.ts');
  qualityPolicy = await server.ssrLoadModule('/src/engine/qualityPolicy.ts');
  renderSettings = await server.ssrLoadModule('/src/engine/renderSettings.ts');
  renderBatcher = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
  shaders = await server.ssrLoadModule('/src/engine/shaders.ts');
  venueGrounding = await server.ssrLoadModule('/src/engine/venueGrounding.ts');
  gpuTimer = await server.ssrLoadModule('/src/engine/gpuTimer.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('ScaledBloomPass separable blur', () => {
  function blurShape(material) {
    return {
      defines: { ...material.defines },
      vertexShader: material.vertexShader,
      fragmentShader: material.fragmentShader,
      offsets: material.uniforms.gaussianOffsets?.value,
      weights: material.uniforms.gaussianWeights?.value,
      center: material.uniforms.centerWeight.value,
      invSize: material.uniforms.invSize.value.toArray(),
    };
  }

  it('shares the smallest mip shader while preserving all blur coefficients through resize and recreation', () => {
    const resolution = new THREE.Vector2(801, 451);
    for (const scale of [1, 0.5]) {
      const makePass = () => new enginePost.ScaledBloomPass(resolution, 1, 0.35, 0.2, scale);
      const pass = makePass();
      const stock = new UnrealBloomPass(new THREE.Vector2(
        Math.round(resolution.x * scale), Math.round(resolution.y * scale),
      ), 1, 0.35, 0.2);
      const assertMips = actual => {
        assert.deepEqual(stock.separableBlurMaterials.map(material => material.defines.KERNEL_PAIRS), [3, 5, 7, 9, 11]);
        const expected = stock.separableBlurMaterials.map(blurShape);
        expected[3] = {
          ...expected[3],
          defines: { KERNEL_PAIRS: 11 },
          offsets: [...expected[3].offsets, 0, 0],
          weights: [...expected[3].weights, 0, 0],
        };
        assert.deepEqual(actual.separableBlurMaterials.map(blurShape), expected);
        assert.equal(actual.separableBlurMaterials[3].vertexShader, actual.separableBlurMaterials[4].vertexShader);
        assert.equal(actual.separableBlurMaterials[3].fragmentShader, actual.separableBlurMaterials[4].fragmentShader);
        for (const name of ['renderTargetsHorizontal', 'renderTargetsVertical']) {
          assert.deepEqual(actual[name].map(({ width, height }) => [width, height]),
            stock[name].map(({ width, height }) => [width, height]));
        }
      };
      let disposed = 0;
      for (const material of pass.separableBlurMaterials) material.addEventListener('dispose', () => disposed++);
      try {
        assertMips(pass);
        for (const nextScale of [0.5, 1]) {
          pass.setScaleFactor(nextScale, 635, 359);
          stock.setSize(Math.round(635 * nextScale), Math.round(359 * nextScale));
          assertMips(pass);
        }
      } finally {
        pass.dispose();
        stock.dispose();
      }
      assert.equal(disposed, 5);
      const recreated = makePass();
      try {
        assert.deepEqual(recreated.separableBlurMaterials.map(material => material.defines.KERNEL_PAIRS),
          [3, 5, 7, 11, 11]);
        assert.deepEqual(recreated.separableBlurMaterials[3].uniforms.gaussianOffsets.value.slice(9), [0, 0]);
        assert.deepEqual(recreated.separableBlurMaterials[3].uniforms.gaussianWeights.value.slice(9), [0, 0]);
      } finally {
        recreated.dispose();
      }
    }
  });

  it('keeps stock mip materials when the defines, shader source or uniform arrays differ', () => {
    const cases = [
      ['pair count', 18, material => { material.defines.KERNEL_PAIRS = 8; }],
      ['additional define', 22, material => { material.defines.EXTRA = 1; }],
      ['vertex shader', 22, material => { material.vertexShader += '\n// different source'; }],
      ['fragment shader', 18, material => { material.fragmentShader += '\n// different source'; }],
      ['missing offsets', 18, material => { delete material.uniforms.gaussianOffsets; }],
      ['typed weights', 18, material => {
        material.uniforms.gaussianWeights.value = Float32Array.from(material.uniforms.gaussianWeights.value);
      }],
      ['short offsets', 22, material => { material.uniforms.gaussianOffsets.value.pop(); }],
      ['short weights', 22, material => { material.uniforms.gaussianWeights.value.pop(); }],
    ];
    for (const [label, radius, alter] of cases) {
      const original = [];
      class ChangedBloomPass extends enginePost.ScaledBloomPass {
        _getSeparableBlurMaterial(kernelRadius) {
          const material = super._getSeparableBlurMaterial(kernelRadius);
          if (kernelRadius === radius) alter(material);
          original.push(structuredClone(blurShape(material)));
          return material;
        }
      }
      const pass = new ChangedBloomPass(new THREE.Vector2(801, 451), 1, 0.35, 0.2, 0.5);
      try {
        assert.equal(original.length, 5);
        // The stock constructor updates invSize after each individual material is made.
        const coefficients = ({ invSize: _invSize, ...shape }) => shape;
        assert.deepEqual(pass.separableBlurMaterials.map(material => coefficients(blurShape(material))),
          original.map(coefficients), label);
      } finally {
        pass.dispose();
      }
    }
  });
});

function createMockShadowRenderer() {
  let compileAsyncCalls = 0;
  return {
    capabilities: { isWebGL2: true },
    extensions: { has: () => true },
    domElement: { width: 1280, height: 720 },
    clippingPlanes: [],
    shadowMap: {
      enabled: false,
      type: THREE.PCFShadowMap,
      autoUpdate: true,
      needsUpdate: false,
      render: () => {},
    },
    getContext: () => null,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getSize: (v) => v.set(1280, 720),
    getPixelRatio: () => 1,
    compileAsync: async () => {
      compileAsyncCalls++;
      return new THREE.Scene();
    },
    getCompileAsyncCalls: () => compileAsyncCalls,
  };
}

describe('Wave E2: Contact AO, Hero Shadows, XR Pre-Entry & Diagnostics (EL6-EL8, EL11-EL13)', () => {
  it('EL6: ContactAoPass constants, IGN dither match, R8 target format, and blackout-safe multiplicative blend', () => {
    assert.equal(contactAoPass.CONTACT_AO_SENTINEL, 'stageforge.contactAo.v1');
    assert.equal(contactAoPass.CONTACT_AO_RADIUS_M, 1.1);
    assert.ok(contactAoPass.CONTACT_AO_MAX_STRENGTH <= 0.60);
    assert.ok(contactAoPass.CONTACT_AO_DEFAULT_STRENGTH <= contactAoPass.CONTACT_AO_MAX_STRENGTH);
    assert.equal(contactAoPass.CONTACT_AO_TAPS, 8);

    // Must match shaders.ts IGN expression verbatim (without importing shaders.ts)
    assert.ok(
      shaders.IGN_DITHER_TAIL_GLSL.includes(contactAoPass.CONTACT_AO_IGN_EXPR),
      'ContactAoPass IGN expression must match IGN_DITHER_TAIL_GLSL in shaders.ts',
    );
    assert.ok(contactAoPass.CONTACT_AO_FRAG.includes(contactAoPass.CONTACT_AO_IGN_EXPR));
    assert.match(contactAoPass.CONTACT_AO_FRAG, /gl_FragColor = vec4\(1\.0, 1\.0, 1\.0, 1\.0\)/);
    assert.match(contactAoPass.CONTACT_AO_FRAG, /uProjInfo\.z > 0\.5/);
    // M2: Depth-aware 2x2 bilateral upsample in Pass C3 using half-res linDepthRT (never sceneRT.depthTexture)
    assert.match(contactAoPass.CONTACT_AO_COMPOSITE_FRAG, /uniform sampler2D tLinDepth;/);
    assert.match(contactAoPass.CONTACT_AO_COMPOSITE_FRAG, /exp\(-abs\(d00 - refD\)/);
    assert.match(contactAoPass.CONTACT_AO_COMPOSITE_FRAG, /uHalfRes/);

    const pass = new contactAoPass.ContactAoPass(1280, 720);
    // Inspect R8 target allocation (exact 0.5 B/px for 2 half-res R8 targets) and multiplicative blend
    assert.equal(pass.aoRawRT.width, 640);
    assert.equal(pass.aoRawRT.height, 360);
    assert.equal(pass.aoRawRT.texture.format, THREE.RedFormat);
    assert.equal(pass.aoRawRT.texture.type, THREE.UnsignedByteType);
    assert.equal(pass.aoRawRT.depthBuffer, false);
    assert.equal(pass.aoBlurRT.width, 640);
    assert.equal(pass.aoBlurRT.height, 360);
    assert.equal(pass.aoBlurRT.texture.format, THREE.RedFormat);
    assert.equal(pass.aoBlurRT.texture.type, THREE.UnsignedByteType);

    // Multiplicative DstColor * SrcColor preserves 0 * AO = 0 under blackout and preserves alpha/depth
    const comp = pass.compositeMaterial;
    assert.equal(comp.blending, THREE.CustomBlending);
    assert.equal(comp.blendSrc, THREE.DstColorFactor);
    assert.equal(comp.blendDst, THREE.ZeroFactor);
    assert.equal(comp.blendSrcAlpha, THREE.ZeroFactor);
    assert.equal(comp.blendDstAlpha, THREE.OneFactor);
    assert.equal(comp.depthTest, false);
    assert.equal(comp.depthWrite, false);

    pass.setSize(1920, 1080);
    assert.equal(pass.aoRawRT.width, 960);
    assert.equal(pass.aoRawRT.height, 540);

    pass.releaseLostContextBindings();
    pass.setSize(1920, 1080);
    assert.equal(pass.aoRawRT.width, 960);
    pass.dispose();
  });

  it('EL7: HeroShadowsController dark-frame skip, PCFShadowMap lock, post-batch tagging, analytic dimming, and clean release', () => {
    assert.equal(heroShadows.HERO_SHADOWS_SENTINEL, 'stageforge.heroShadows.v1');
    assert.equal(heroShadows.HERO_SHADOWS_BATCH_HIDDEN_LAYER, renderBatcher.BATCH_HIDDEN_LAYER);
    assert.equal(
      heroShadows.HERO_SHADOWS_BATCH_HIDDEN_MASK,
      (1 << renderBatcher.BATCH_HIDDEN_LAYER) >>> 0,
    );

    // Pure dark-frame skip check
    const dark1 = new THREE.SpotLight(0xffffff, 0);
    const dark2 = new THREE.SpotLight(0xffffff, 0.02);
    const blackColor = new THREE.SpotLight(0x000000, 120);
    const hiddenBright = new THREE.SpotLight(0xffffff, 120);
    hiddenBright.visible = false;
    const bright1 = new THREE.SpotLight(0xffccaa, 95);
    const extraThird = new THREE.SpotLight(0xffffff, 500);

    assert.equal(heroShadows.isDarkShadowFrame([]), true);
    assert.equal(heroShadows.isDarkShadowFrame([dark1, dark2]), true);
    assert.equal(heroShadows.isDarkShadowFrame([blackColor, hiddenBright]), true);
    assert.equal(heroShadows.isDarkShadowFrame([dark1, dark2, extraThird]), true);
    assert.equal(heroShadows.isDarkShadowFrame([dark1, bright1]), false);

    // Build realistic post-batch scene graph
    const scene = new THREE.Scene();
    const venueGroup = new THREE.Group();
    venueGroup.name = 'Venue';
    const venueWall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    venueWall.name = 'North wall';
    venueGroup.add(venueWall);
    scene.add(venueGroup);

    const truss = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    truss.name = 'Truss structure';
    scene.add(truss);

    const headHousing = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    headHousing.name = 'Head housing';
    scene.add(headHousing);

    const hiddenOriginal = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    hiddenOriginal.name = 'DJ booth';
    hiddenOriginal.layers.set(renderBatcher.BATCH_HIDDEN_LAYER);
    scene.add(hiddenOriginal);

    const crowd = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    crowd.userData.exportRole = 'audience';
    scene.add(crowd);

    const footprintsMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false });
    const footprints = new THREE.Mesh(new THREE.PlaneGeometry(), footprintsMat);
    footprints.name = 'Crowd footprints';
    scene.add(footprints);

    const contactShadows = new venueGrounding.ContactShadowSystem(scene, 16);
    assert.equal(contactShadows.mesh.material.uniforms.uHeroShadowDim.value, 1.0);

    const batchGroup = new THREE.Group();
    batchGroup.name = 'Render batches';
    const batchStage = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    batchStage.name = 'Batch: Stage and PA MeshStandardMaterial';
    const batchVenue = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    batchVenue.name = 'Batch: Venue ConsolidatedSurface';
    const batchFixture = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    batchFixture.name = 'Batch: Head housing';
    batchGroup.add(batchStage, batchVenue, batchFixture);
    scene.add(batchGroup);

    const overlayGroup = new THREE.Group();
    overlayGroup.name = 'Measure & Safety Overlay';
    const overlayMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    overlayGroup.add(overlayMesh);
    scene.add(overlayGroup);

    const sideFills = [
      new THREE.SpotLight(0xffe0cc, 120, 28, 0.7, 0.8),
      new THREE.SpotLight(0xccddff, 80, 28, 0.7, 0.8),
    ];

    const renderer = createMockShadowRenderer();
    const ctrl = new heroShadows.HeroShadowsController();
    ctrl.enable(renderer, scene, sideFills, batchGroup, 1000);

    // Renderer & light config locks (PCFShadowMap only, never removed PCFSoftShadowMap)
    assert.equal(renderer.shadowMap.enabled, true);
    assert.equal(renderer.shadowMap.type, THREE.PCFShadowMap);
    assert.equal(renderer.shadowMap.autoUpdate, false);
    for (const light of sideFills) {
      assert.equal(light.castShadow, true);
      assert.equal(light.shadow.mapSize.width, 2048);
      assert.equal(light.shadow.mapSize.height, 2048);
      assert.equal(light.shadow.bias, -0.0004);
      assert.equal(light.shadow.normalBias, 0.03);
      assert.equal(light.shadow.camera.near, 0.85);
    }

    // Post-batch caster/receiver tagging invariants
    assert.equal(truss.castShadow, true);
    assert.equal(truss.receiveShadow, true);
    assert.equal(batchStage.castShadow, true);
    assert.equal(batchStage.receiveShadow, true);

    assert.equal(venueWall.castShadow, false);
    assert.equal(venueWall.receiveShadow, true);
    assert.equal(batchVenue.castShadow, false);
    assert.equal(batchVenue.receiveShadow, true);

    assert.equal(crowd.castShadow, false);
    assert.equal(crowd.receiveShadow, true);

    assert.equal(headHousing.castShadow, false);
    assert.equal(batchFixture.castShadow, false);

    // Overlays and hidden batched originals NEVER touched!
    assert.equal(hiddenOriginal.castShadow, false);
    assert.equal(hiddenOriginal.receiveShadow, false);
    assert.equal(hiddenOriginal.layers.mask >>> 0, heroShadows.HERO_SHADOWS_BATCH_HIDDEN_MASK);
    assert.equal(overlayMesh.castShadow, false);
    assert.equal(overlayMesh.receiveShadow, false);

    // Analytic contact shadows start at 1.0 (zero pop) and smoothly ease toward HERO_SHADOW_ANALYTIC_DIM_FACTOR (L5a/L-3)
    assert.equal(contactShadows.mesh.material.uniforms.uHeroShadowDim.value, 1.0);
    ctrl.prepareFrame(renderer, scene, sideFills, batchGroup, 1050);
    assert.ok(contactShadows.mesh.material.uniforms.uHeroShadowDim.value < 1.0);
    assert.ok(contactShadows.mesh.material.uniforms.uHeroShadowDim.value > heroShadows.HERO_SHADOW_ANALYTIC_DIM_FACTOR);
    assert.ok(footprintsMat.opacity < 0.9);
    for (let step = 1; step <= 8; step++) {
      ctrl.prepareFrame(renderer, scene, sideFills, batchGroup, 1050 + step * 120);
    }
    assert.ok(
      Math.abs(contactShadows.mesh.material.uniforms.uHeroShadowDim.value - heroShadows.HERO_SHADOW_ANALYTIC_DIM_FACTOR) < 0.02,
    );
    assert.ok(
      Math.abs(footprintsMat.opacity - 0.9 * heroShadows.HERO_SHADOW_ANALYTIC_DIM_FACTOR) < 0.02,
    );

    // L3: A mesh that transitions to transparent (stops qualifying) restores its original shadow flags on next sync
    truss.material.transparent = true;
    ctrl.markDirty();
    ctrl.prepareFrame(renderer, scene, sideFills, batchGroup, 2200);
    assert.equal(truss.castShadow, false);
    assert.equal(truss.receiveShadow, false);
    truss.material.transparent = false;
    ctrl.markDirty();
    const prevRendered = ctrl.getStats().renderedFrames;
    const prevSkipped = ctrl.getStats().skippedDarkFrames;

    // Lit frame -> needsUpdate = true, renderedFrames increments, castShadow untouched
    const litLights = ctrl.prepareFrame(renderer, scene, sideFills, batchGroup, 2300);
    assert.equal(litLights?.length, 2);
    assert.equal(renderer.shadowMap.needsUpdate, true);
    assert.equal(ctrl.getStats().renderedFrames, prevRendered + 1);
    assert.equal(ctrl.getStats().skippedDarkFrames, prevSkipped);
    assert.equal(truss.castShadow, true);
    assert.equal(truss.receiveShadow, true);

    // Dark/blackout frame -> needsUpdate = false, skippedDarkFrames increments, shadowMap.enabled stays true (no per-frame churn!)
    sideFills[0].intensity = 0;
    sideFills[1].intensity = 0;
    const darkLights = ctrl.prepareFrame(renderer, scene, sideFills, batchGroup, 2316);
    assert.equal(darkLights, null);
    assert.equal(renderer.shadowMap.needsUpdate, false);
    assert.equal(renderer.shadowMap.enabled, true);
    assert.equal(sideFills[0].castShadow, true);
    assert.equal(ctrl.getStats().skippedDarkFrames, prevSkipped + 1);

    // Attach mock shadow map + depthTexture to verify BOTH are disposed on disableAndRelease!
    let mapDisposed = 0;
    let depthDisposed = 0;
    for (const light of sideFills) {
      light.shadow.map = {
        depthTexture: { dispose: () => { depthDisposed++; } },
        dispose: () => { mapDisposed++; },
      };
    }

    ctrl.disableAndRelease(renderer, scene, sideFills);
    assert.equal(ctrl.isActive, false);
    assert.equal(renderer.shadowMap.enabled, false);
    assert.equal(renderer.shadowMap.autoUpdate, true);
    assert.equal(mapDisposed, 2);
    assert.equal(depthDisposed, 2);
    assert.equal(sideFills[0].castShadow, false);
    assert.equal(sideFills[1].castShadow, false);
    assert.equal(sideFills[0].shadow.map, null);
    assert.equal(truss.castShadow, false);
    assert.equal(truss.receiveShadow, false);
    assert.equal(venueWall.receiveShadow, false);
    assert.equal(contactShadows.mesh.material.uniforms.uHeroShadowDim.value, 1.0);
    assert.ok(Math.abs(footprintsMat.opacity - 0.9) < 1e-6);
    contactShadows.dispose();
  });

  it('EL8 / H1: real 64 MiB r187 Hero Shadows ledger fits 1080p with 0 downgrades and enforces <= 256 MiB at 1440p and 4K', () => {
    const CAP = cinematicPipeline.CINEMATIC_MAX_RT_BYTES;
    // H1: Three.js r187 WebGLShadowMap allocates RGBA8 (4 B/px) + Depth32 (4 B/px) = 8 B/px -> 64 MiB for 2x 2048^2 maps
    assert.equal(cinematicPipeline.HERO_SHADOWS_MAP_BYTES, 2 * 2048 * 2048 * 8);

    // 1080p full Cinematic (MSAA 2x + depthFx + contactAo + heroShadows + full bloom) fits cleanly under 256 MiB (~182 MiB)
    const plan1080 = cinematicPipeline.resolveCinematicMemoryPlan(1920, 1080, {
      samples: 2,
      fxaaActive: false,
      depthFx: true,
      contactAo: true,
      heroShadows: true,
      bloomScale: 1,
      bloomAllocated: true,
    });
    assert.ok(plan1080.estimatedBytes <= CAP, `1080p full Cinematic ${plan1080.estimatedBytes} > ${CAP}`);
    assert.equal(plan1080.contactAo, true);
    assert.equal(plan1080.depthFx, true);
    assert.equal(plan1080.heroShadows, true);
    assert.equal(plan1080.samples, 2);
    assert.equal(plan1080.downgradeNotices.length, 0);

    // 1440p full Cinematic stays strictly <= 256 MiB via deterministic step-down
    const plan1440 = cinematicPipeline.resolveCinematicMemoryPlan(2560, 1440, {
      samples: 2,
      fxaaActive: false,
      depthFx: true,
      contactAo: true,
      heroShadows: true,
      bloomScale: 1,
      bloomAllocated: true,
    });
    assert.ok(plan1440.estimatedBytes <= CAP, `1440p full Cinematic ${plan1440.estimatedBytes} > ${CAP}`);
    assert.equal(plan1440.heroShadows, true);
    assert.equal(plan1440.contactAo, true);
    assert.equal(plan1440.depthFx, true);
    assert.equal(plan1440.samples, 0);
    assert.equal(plan1440.downgradeNotices.length, 1);

    // 4K full Cinematic downgrades strictly in order (MSAA -> Hero Shadows -> bloom), keeping Contact AO and Depth FX
    // so real VRAM (accounting for 64 MiB r187 shadow maps) NEVER breaches 256 MiB!
    const plan4k = cinematicPipeline.resolveCinematicMemoryPlan(3840, 2160, {
      samples: 2,
      fxaaActive: false,
      depthFx: true,
      contactAo: true,
      heroShadows: true,
      bloomScale: 1,
      bloomAllocated: true,
    });
    assert.ok(plan4k.estimatedBytes <= CAP, `4K plan ${plan4k.estimatedBytes} > ${CAP}`);
    assert.equal(plan4k.contactAo, true);
    assert.equal(plan4k.depthFx, true);
    assert.equal(plan4k.samples, 0);
    assert.equal(plan4k.bloomScale, 0.5);
    assert.equal(plan4k.heroShadows, false);
    assert.match(plan4k.downgradeNotices[0], /MSAA/i);
    assert.match(plan4k.downgradeNotices[1], /Hero Shadows/i);
    assert.match(plan4k.downgradeNotices[2], /bloom/i);
  });

  it('M1 & L1: queued compileAsync reruns when depth-FX hooks arrive mid-compile, and GpuTimerRing holds context lock across pending queries', async () => {
    // M1: First compileAsync stays pending while a second triggerAsyncPrecompile arrives -> must queue and rerun!
    let resolveFirst;
    let compileCount = 0;
    const renderer = {
      ...createMockShadowRenderer(),
      compileAsync: () => {
        compileCount++;
        if (compileCount === 1) {
          return new Promise((r) => { resolveFirst = () => r(new THREE.Scene()); });
        }
        return Promise.resolve(new THREE.Scene());
      },
    };
    const pipe = new cinematicPipeline.CinematicPostPipeline(
      renderer,
      new THREE.Scene(),
      new THREE.PerspectiveCamera(),
      1,
    );
    pipe.triggerAsyncPrecompile(pipe.camera);
    assert.equal(compileCount, 1);
    pipe.triggerAsyncPrecompile(pipe.camera);
    assert.equal(compileCount, 1);
    resolveFirst();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(compileCount, 2, 'Queued follow-up compileAsync must run after first completes');
    pipe.dispose();

    // L1: GpuTimerRing keeps activeGpuTimerContexts locked while pending queries await results
    let available = false;
    const fakeGl = {
      QUERY_RESULT_AVAILABLE: 1,
      QUERY_RESULT: 2,
      isContextLost: () => false,
      getExtension: () => ({ TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb }),
      createQuery: () => ({ id: 1 }),
      beginQuery: () => {},
      endQuery: () => {},
      deleteQuery: () => {},
      getParameter: () => false,
      getQueryParameter: (_q, pname) => (pname === 1 ? available : 1_500_000),
    };
    const ring = new gpuTimer.GpuTimerRing(fakeGl);
    assert.equal(ring.beginFrame(), true);
    assert.equal(gpuTimer.activeGpuTimerContexts.has(fakeGl), true);
    ring.endFrame();
    // Pending query still in flight -> context MUST remain locked so auxiliary pass timers cannot clear GPU_DISJOINT_EXT
    assert.equal(gpuTimer.activeGpuTimerContexts.has(fakeGl), true);
    available = true;
    const samples = [];
    ring.poll((ms) => samples.push(ms));
    assert.equal(samples.length, 1);
    assert.equal(gpuTimer.activeGpuTimerContexts.has(fakeGl), false);
    ring.dispose();
  });

  it('EL7 / EL12: SwitchablePostPipeline.prepareForXrEntry synchronously clears Hero Shadows, awaits compileAsync, and blocks XR-time load', async () => {
    const renderer = createMockShadowRenderer();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const sideFills = [new THREE.SpotLight(0xffffff, 100), new THREE.SpotLight(0xffffff, 100)];
    const pipe = new enginePost.SwitchablePostPipeline(renderer, scene, camera, 1, {
      getCinematicBindings: () => ({ batchGroup: null, sideFills }),
    });

    // Enable Hero Shadows ONLY (verifies wantsCinematicPipeline includes heroShadows)
    pipe.setCinematicFlags({ depthFx: false, contactAo: false, heroShadows: true });
    pipe.applySettings(1280, 720, 1, renderSettings.DEFAULT_RENDER_SETTINGS, 'high', false, 0.5);

    // Wait for lazy cinematicPipeline import to resolve
    for (let i = 0; i < 40 && !pipe.getCinematicDiagnostics().active; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(pipe.getCinematicDiagnostics().active, true);
    assert.equal(pipe.getCinematicDiagnostics().heroShadowsActive, true);
    assert.equal(renderer.shadowMap.enabled, true);

    const preEntryCompiles = renderer.getCompileAsyncCalls();
    await pipe.prepareForXrEntry();
    assert.equal(renderer.shadowMap.enabled, false);
    assert.equal(sideFills[0].castShadow, false);
    assert.equal(pipe.getCinematicDiagnostics().active, false);
    assert.ok(
      renderer.getCompileAsyncCalls() > preEntryCompiles,
      'prepareForXrEntry must await compileAsync when disabling Cinematic shadows',
    );

    // Setting flags during XR stays suppressed until restoreAfterXrExit
    pipe.setCinematicFlags({ depthFx: true, contactAo: true, heroShadows: true });
    assert.equal(pipe.getCinematicDiagnostics().active, false);
    assert.equal(renderer.shadowMap.enabled, false);

    // Exiting XR restores Cinematic cleanly
    pipe.restoreAfterXrExit();
    assert.equal(pipe.getCinematicDiagnostics().active, true);
    assert.equal(pipe.getCinematicDiagnostics().contactAoActive, true);
    assert.equal(pipe.getCinematicDiagnostics().heroShadowsActive, true);
    assert.equal(renderer.shadowMap.enabled, true);

    pipe.dispose();
    assert.equal(renderer.shadowMap.enabled, false);
  });

  it('EL13 & EL1: formatCinematicDiagnosticsLines formats pass timings/ledger/FX count and check-bundle catches E2 sentinel leaks', () => {
    assert.deepEqual(qualityPolicy.formatCinematicDiagnosticsLines(null), ['Cinematic Depth: off']);
    const lines = qualityPolicy.formatCinematicDiagnosticsLines({
      active: true,
      depthFxActive: true,
      contactAoActive: true,
      heroShadowsActive: true,
      fxObjectCount: 19,
      estimatedRtBytes: 96 * 1024 * 1024,
      passTimingsMs: {
        opaqueMs: 1.25,
        depthAoMs: 0.42,
        fxMs: 0.88,
        shadowsMs: 0.65,
        postMs: 0.31,
        source: 'gpu',
      },
    });
    assert.equal(lines.length, 2);
    assert.match(lines[0], /RT Ledger: 96\.0 MiB/);
    assert.match(lines[0], /FX Split: 19 meshes/);
    assert.match(lines[1], /Cinematic Passes \(gpu\): opaque=1\.25 ms, depth\/AO=0\.42 ms, fx=0\.88 ms, shadows=0\.65 ms, post=0\.31 ms/);

    // L7: Desktop main.cjs formatDiagnosticsReport matches qualityPolicy.formatCinematicDiagnosticsLines line format
    const mainCjs = readFileSync(join(REPO_ROOT, 'desktop', 'main.cjs'), 'utf8');
    assert.match(mainCjs, /Cinematic Depth: active \(depthFx=\$\{cin\.depthFxActive \? 'on' : 'off'\}, contactAo=\$\{cin\.contactAoActive \? 'on' : 'off'\}, heroShadows=\$\{cin\.heroShadowsActive \? 'on' : 'off'\}\) · RT Ledger: \$\{rtMib\} MiB · FX Split:/);
    assert.match(mainCjs, /Cinematic Passes \(\$\{t\.source\}\): opaque=\$\{formatPassMs\(t\.opaqueMs\)\}, depth\/AO=\$\{formatPassMs\(t\.depthAoMs\)\}, fx=\$\{formatPassMs\(t\.fxMs\)\}, shadows=\$\{formatPassMs\(t\.shadowsMs\)\}, post=\$\{formatPassMs\(t\.postMs\)\}/);

    // Bundle guard rejects E2 sentinels in both index.html and xr-show.html
    const runGuard = (dir) => {
      try {
        execFileSync(process.execPath, [CHECK_BUNDLE, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        return { ok: true, err: '' };
      } catch (e) {
        return { ok: false, err: String(e.stderr ?? '') };
      }
    };
    const dir = mkdtempSync(join(tmpdir(), 'sf-e2-guard-'));
    try {
      mkdirSync(join(dir, 'assets'), { recursive: true });
      writeFileSync(join(dir, 'xr-show.html'), '<!doctype html><script type="module" src="/assets/xr-show-1.js"></script>');
      writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="/assets/index-1.js"></script>');
      writeFileSync(join(dir, 'assets', 'xr-show-1.js'), 'console.log("stageforge.contactAo.v1");');
      writeFileSync(join(dir, 'assets', 'index-1.js'), 'console.log("ok");');
      let res = runGuard(dir);
      assert.equal(res.ok, false);
      assert.match(res.err, /Contact AO sentinel/i);

      writeFileSync(join(dir, 'assets', 'xr-show-1.js'), 'console.log("ok");');
      writeFileSync(join(dir, 'assets', 'index-1.js'), 'console.log("stageforge.heroShadows.v1");');
      res = runGuard(dir);
      assert.equal(res.ok, false);
      assert.match(res.err, /Hero Shadows sentinel/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
