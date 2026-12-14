import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { createServer } from 'vite';
import * as THREE from 'three';

const REPO_ROOT = resolve('.');
const CHECK_BUNDLE = join(REPO_ROOT, 'scripts', 'check-bundle.mjs');
const DIST_DIR = join(REPO_ROOT, 'dist');

let server;
let qualityPolicy;
let renderSettings;
let fxLayerSplit;
let depthAwareFx;
let cinematicPipeline;
let shaders;
let litPuffs;
let renderBatcher;
let beamProxy;
let shaderHookRegistry;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  qualityPolicy = await server.ssrLoadModule('/src/engine/qualityPolicy.ts');
  renderSettings = await server.ssrLoadModule('/src/engine/renderSettings.ts');
  fxLayerSplit = await server.ssrLoadModule('/src/engine/fxLayerSplit.ts');
  depthAwareFx = await server.ssrLoadModule('/src/engine/depthAwareFx.ts');
  cinematicPipeline = await server.ssrLoadModule('/src/engine/cinematicPipeline.ts');
  shaders = await server.ssrLoadModule('/src/engine/shaders.ts');
  litPuffs = await server.ssrLoadModule('/src/engine/litPuffs.ts');
  renderBatcher = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
  beamProxy = await server.ssrLoadModule('/src/engine/beamProxy.ts');
  shaderHookRegistry = await server.ssrLoadModule('/src/engine/shaderHookRegistry.ts');
});

after(async () => {
  if (server) await server.close();
});

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function walkTsFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, out);
    else if (/\.(?:ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('Wave E1: XR Diet, Cinematic Depth Core & Guards (EL1-EL5, EL8)', () => {
  it('EL1: dist XR closure has >= 8 KiB headroom, Wave E net XR add <= 1,500 B, xrHandoff is precached, and E guards catch leaks in both closures', () => {
    const closurePath = join(DIST_DIR, 'xr-closure.json');
    if (existsSync(closurePath)) {
      const closure = JSON.parse(readFileSync(closurePath, 'utf8'));
      assert.ok(closure.totalRawBytes <= 1_870_000, `XR closure ${closure.totalRawBytes} exceeded 1,870,000 B`);
      // L6: Exact 8 KiB (8,192 B) headroom gate
      assert.ok(closure.headroomBytes >= 8_192, `Expected >= 8,192 B (8 KiB) headroom after E1 diet, got ${closure.headroomBytes} B`);
      // L6: Hard EL1 Wave E net XR add <= 1,500 B over post-diet baseline (1,853,888 B). Wave E closed at the v1.5.0
      // XR closure frozen in the Wave F receipt; bytes after that belong to Wave F's own gate (`FL13`, <= 1,536 B).
      const POST_DIET_BASELINE_BYTES = 1_853_888;
      const waveF = JSON.parse(readFileSync(join(REPO_ROOT, 'docs', 'receipts', 'wave-f-bundle-baseline.json'), 'utf8'));
      const waveEEndBytes = Math.min(closure.totalRawBytes, waveF.xr.totalRawBytes);
      const waveENetXrAdd = waveEEndBytes - POST_DIET_BASELINE_BYTES;
      assert.ok(
        waveENetXrAdd <= 1_500,
        `Wave E net XR add (${waveENetXrAdd} B) exceeded 1,500 B cap (Wave E end ${waveEEndBytes} B vs post-diet baseline ${POST_DIET_BASELINE_BYTES} B)`,
      );
      const waveFNetXrAdd = closure.totalRawBytes - waveF.xr.totalRawBytes;
      assert.ok(
        waveFNetXrAdd <= waveF.maxDeltaBytes,
        `Wave F net XR add (${waveFNetXrAdd} B) exceeded ${waveF.maxDeltaBytes} B (total ${closure.totalRawBytes} B vs v1.5.0 ${waveF.xr.totalRawBytes} B)`,
      );

      const swText = readFileSync(join(DIST_DIR, 'sw.js'), 'utf8');
      const swMatch = /^const STAGEFORGE_PWA = (.+);/m.exec(swText);
      assert.ok(swMatch, 'dist/sw.js must embed STAGEFORGE_PWA');
      const pwa = JSON.parse(swMatch[1]);
      assert.ok(
        pwa.xrPrecache.some((p) => /(?:^|\/)xrHandoff-[^/]+\.js$/.test(p)),
        'dist/sw.js xrPrecache must include lazy xrHandoff chunk',
      );
      assert.equal(
        closure.assets.some((a) => /(?:^|\/)xrHandoff-[^/]+\.js$/.test(a.path)),
        false,
        'xrHandoff must stay outside xr-show.html static startup closure',
      );
    }

    // Synthetic check-bundle test verifying E markers & lazy chunk regex reject leaks in index.html & xr-show.html
    const runGuard = (dir) => {
      try {
        execFileSync(process.execPath, [CHECK_BUNDLE, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        return { ok: true, err: '' };
      } catch (e) {
        return { ok: false, err: String(e.stderr ?? '') };
      }
    };

    const dir = mkdtempSync(join(tmpdir(), 'sf-e1-guard-'));
    try {
      mkdirSync(join(dir, 'assets'), { recursive: true });
      writeFileSync(join(dir, 'xr-show.html'), '<!doctype html><script type="module" src="/assets/xr-show-1.js"></script>');
      writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="/assets/index-1.js"></script>');
      writeFileSync(join(dir, 'assets', 'xr-show-1.js'), 'console.log("ok");');
      writeFileSync(join(dir, 'assets', 'index-1.js'), 'console.log("ok");');
      assert.equal(runGuard(dir).ok, true);

      // Leak Cinematic sentinel into index.html startup
      writeFileSync(join(dir, 'assets', 'index-1.js'), 'export const s = "stageforge.cinematic.pipeline.v1";');
      let res = runGuard(dir);
      assert.equal(res.ok, false);
      assert.match(res.err, /Wave E Cinematic Pipeline sentinel leaked into index\.html/i);

      // Leak depthAwareFx chunk into xr-show.html startup
      writeFileSync(join(dir, 'assets', 'index-1.js'), 'console.log("ok");');
      writeFileSync(join(dir, 'assets', 'cinematicPipeline-1.js'), 'export const x = 1;');
      writeFileSync(join(dir, 'assets', 'xr-show-1.js'), 'import "./cinematicPipeline-1.js";');
      res = runGuard(dir);
      assert.equal(res.ok, false);
      assert.match(res.err, /Wave E lazy chunk leaked into xr-show\.html/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('EL2: qualityPolicy resolves Cinematic depth flags with 0 XR renderSettings mutation and enforces accessibility/XR gates', () => {
    const def = renderSettings.DEFAULT_RENDER_SETTINGS;
    assert.deepEqual(renderSettings.parseRenderSettings(null), def);
    assert.equal('depthFx' in def, false);
    assert.equal('contactAo' in def, false);
    assert.equal('heroShadows' in def, false);

    // Performance & Balanced/Auto keep cinematic depth off
    const autoHigh = qualityPolicy.resolveEffectiveQuality({
      preset: 'auto',
      baseSettings: def,
      tier: 'high',
      prefersReducedMotion: false,
    });
    assert.deepEqual(autoHigh.cinematic, { depthFx: false, contactAo: false, heroShadows: false });

    // Cinematic on high tier turns all 3 on
    const cin = qualityPolicy.resolveEffectiveQuality({
      preset: 'cinematic',
      baseSettings: def,
      tier: 'high',
      prefersReducedMotion: false,
    });
    assert.deepEqual(cin.cinematic, { depthFx: true, contactAo: true, heroShadows: true });

    // Accessibility, low tier, and XR surface suppress all 3 AFTER preset selection
    for (const override of [
      { tier: 'low' },
      { xrSurface: true },
      { prefersReducedMotion: true },
      { baseSettings: { ...def, trueColour: true } },
      { baseSettings: { ...def, reducedEffects: true } },
    ]) {
      const blocked = qualityPolicy.resolveEffectiveQuality({
        preset: 'cinematic',
        baseSettings: def,
        tier: 'high',
        prefersReducedMotion: false,
        ...override,
      });
      assert.deepEqual(blocked.cinematic, { depthFx: false, contactAo: false, heroShadows: false });
    }

    // Editing a managed cinematic key from Balanced transitions into Custom and persists cleanly in quality.v1
    const storage = createMemoryStorage();
    const initial = qualityPolicy.loadInitialQualityState(storage);
    const edited = qualityPolicy.applyQualityRenderEdit(initial, { depthFx: true }, 'high');
    assert.equal(edited.preset, 'custom');
    assert.deepEqual(edited.cinematicFlags, { depthFx: true, contactAo: false, heroShadows: false });
    qualityPolicy.saveQualityRecord(edited, storage);
    const reloaded = qualityPolicy.loadInitialQualityState(storage);
    assert.equal(reloaded.preset, 'custom');
    assert.deepEqual(reloaded.cinematicFlags, { depthFx: true, contactAo: false, heroShadows: false });
  });

  it('EL4: Layer 30 is reserved solely for fxLayerSplit, masks restore on throw, and RenderBatcher releases 0 beams over 100 frames', () => {
    // Decoupled constants must stay identical to renderBatcher & beamProxy
    assert.equal(fxLayerSplit.FX_BATCH_HIDDEN_LAYER, renderBatcher.BATCH_HIDDEN_LAYER);
    assert.equal(fxLayerSplit.FX_VOLUMETRIC_BEAM_VARIANT, beamProxy.VOLUMETRIC_BEAM_VARIANT);

    // Grep src/ asserting no other user of Layer 30
    const tsFiles = walkTsFiles(join(REPO_ROOT, 'src'));
    const layer30Users = [];
    for (const file of tsFiles) {
      const text = readFileSync(file, 'utf8');
      if (/\blayers\.(?:set|enable|toggle)\(\s*30\s*\)|1\s*<<\s*30\b/.test(text)) {
        layer30Users.push(relative(REPO_ROOT, file).replace(/\\/g, '/'));
      }
    }
    assert.deepEqual(layer30Users, [], `Unexpected direct Layer 30 usage outside FX_LAYER constant: ${layer30Users.join(', ')}`);

    // Build real scene with opaque mesh, non-batched vapor mesh, and RenderBatcher-batched volumetric beam cones
    const scene = new THREE.Scene();
    const rig = new THREE.Group();
    scene.add(rig);

    const opaque = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0xffffff }),
    );
    rig.add(opaque);

    // M1 & R2-L2: Add Layer-0 lights AND a Layer-0-excluded light (mask=0) to prove only Layer-0 lights
    // get OR'd onto Layer 30 during Pass D and hidden lights stay excluded!
    const keyLight = new THREE.SpotLight(0xffffff, 100);
    const ambientLight = new THREE.AmbientLight(0x404040, 1);
    const hiddenLight = new THREE.PointLight(0xff0000, 50);
    hiddenLight.layers.mask = 0;
    scene.add(keyLight, ambientLight, hiddenLight);

    const vaporMat = new THREE.ShaderMaterial({
      vertexShader: litPuffs.VAPOR_VERT_BASE,
      fragmentShader: litPuffs.VAPOR_FRAG_BASE,
      transparent: true,
      depthWrite: false,
      uniforms: { vapor: { value: null }, tint: { value: new THREE.Color(1, 1, 1) }, aspect: { value: 1 } },
    });
    const vaporMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), vaporMat);
    vaporMesh.userData.noBatch = true;
    rig.add(vaporMesh);

    const beamGeo = new THREE.CylinderGeometry(0.1, 1.0, 10, 12, 1, true);
    const makeBeam = (x) => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: shaders.VOLUMETRIC_BEAM_VERT,
        fragmentShader: shaders.VOLUMETRIC_BEAM_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: {
          uLensOffset: { value: 0.16 },
          uColor: { value: new THREE.Color(0x00ffff) },
          uIntensity: { value: 0.8 },
          uPrism: { value: 0 },
          uSoftness: { value: 1.0 },
          uSeed: { value: 0.5 },
          uHaze: { value: 0.7 },
          uTime: { value: 0 },
        },
      });
      mat.userData.instancedVariant = beamProxy.VOLUMETRIC_BEAM_VARIANT;
      const m = new THREE.Mesh(beamGeo, mat);
      m.position.set(x, 4, 0);
      m.updateMatrixWorld(true);
      return m;
    };
    const beamA = makeBeam(-2);
    const beamB = makeBeam(2);
    rig.add(beamA, beamB);

    const batcher = new renderBatcher.RenderBatcher(scene);
    batcher.registerShaderProxy(beamProxy.volumetricBeamProxy);
    batcher.rebuild(rig);
    assert.equal(batcher.stats().proxied, 2, 'Both volumetric beams must be proxied');
    assert.equal(batcher.stats().released, 0);
    assert.equal(beamA.layers.mask, fxLayerSplit.BATCH_HIDDEN_MASK);
    assert.equal(beamB.layers.mask, fxLayerSplit.BATCH_HIDDEN_MASK);

    const splitter = new fxLayerSplit.FxLayerSplitter();
    splitter.refreshIfNeeded(scene, batcher.group, 1000);
    const fxSet = new Set(splitter.objects);
    assert.equal(fxSet.has(opaque), false, 'Opaque mesh must stay on Layer 0');
    assert.equal(fxSet.has(vaporMesh), true, 'Non-batched vapor must be in FX list');
    assert.equal(fxSet.has(beamA), false, 'Batched hidden beam original A must NEVER be in FX list');
    assert.equal(fxSet.has(beamB), false, 'Batched hidden beam original B must NEVER be in FX list');
    const proxyMesh = batcher.group.children.find((c) => c.isInstancedMesh);
    assert.ok(proxyMesh, 'Batcher must contain proxy InstancedMesh');
    assert.equal(fxSet.has(proxyMesh), true, 'Batcher beam proxy InstancedMesh must be in FX list');

    // Sync depthAwareFx hooks on fxObjects ONLY (never hidden originals!)
    const hookRes = depthAwareFx.syncDepthFxMaterials(splitter.objects);
    assert.equal(hookRes.newlyHooked, 2, 'Should hook proxy beam material + vapor material');
    assert.equal(shaderHookRegistry.hasShaderHook(beamA.material, depthAwareFx.DEPTH_FX_HOOK_ID), false);
    assert.equal(shaderHookRegistry.hasShaderHook(proxyMesh.material, depthAwareFx.DEPTH_FX_HOOK_ID), true);
    assert.equal(shaderHookRegistry.hasShaderHook(vaporMesh.material, depthAwareFx.DEPTH_FX_HOOK_ID), true);

    // Run 100 split frames invoking RenderBatcher.sync() on BOTH Pass A and Pass D -> 0 released!
    // Also verify M1 / R2-L2: Layer-0 lights are enabled on BOTH L0 and L30 during split and restored in finally,
    // while Layer-0-excluded lights (`mask = 0`) stay excluded in Pass D!
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.2, 200);
    assert.equal(splitter.lights.length, 3, 'Splitter tracks non-batch-hidden scene lights');
    for (let frame = 0; frame < 100; frame++) {
      splitter.refreshIfNeeded(scene, batcher.group, 1000 + frame * 16);
      splitter.withSplitLayers(
        camera,
        () => {
          assert.equal(camera.layers.mask, fxLayerSplit.OPAQUE_LAYER_MASK);
          assert.equal(proxyMesh.layers.mask, fxLayerSplit.FX_LAYER_MASK);
          assert.equal(beamA.layers.mask, fxLayerSplit.BATCH_HIDDEN_MASK);
          assert.equal((keyLight.layers.mask & fxLayerSplit.OPAQUE_LAYER_MASK) !== 0, true);
          assert.equal((keyLight.layers.mask & fxLayerSplit.FX_LAYER_MASK) !== 0, true);
          assert.equal(hiddenLight.layers.mask, 0, 'Layer-0-excluded light must stay excluded (R2-L2)');
          batcher.sync();
        },
        () => {
          assert.equal(camera.layers.mask, fxLayerSplit.FX_LAYER_MASK);
          assert.equal((keyLight.layers.mask & fxLayerSplit.FX_LAYER_MASK) !== 0, true);
          assert.equal((ambientLight.layers.mask & fxLayerSplit.FX_LAYER_MASK) !== 0, true);
          assert.equal(hiddenLight.layers.mask, 0, 'Layer-0-excluded light must stay excluded in Pass D (R2-L2)');
          batcher.sync();
        },
      );
      assert.equal(camera.layers.mask, 1);
      assert.equal(proxyMesh.layers.mask, 1);
      assert.equal(vaporMesh.layers.mask, 1);
      assert.equal(keyLight.layers.mask, 1);
      assert.equal(ambientLight.layers.mask, 1);
      assert.equal(hiddenLight.layers.mask, 0);
    }
    assert.equal(batcher.stats().released, 0, 'RenderBatcher must release 0 beams across 100 Cinematic frames');
    assert.equal(batcher.stats().proxied, 2);

    // Guarantee unconditional mask restoration (including lights) even when Pass A throws
    assert.throws(() => {
      splitter.withSplitLayers(
        camera,
        () => { throw new Error('simulated WebGL throw'); },
        () => {},
      );
    }, /simulated WebGL throw/);
    assert.equal(camera.layers.mask, 1);
    assert.equal(proxyMesh.layers.mask, 1);
    assert.equal(vaporMesh.layers.mask, 1);
    assert.equal(keyLight.layers.mask, 1);
    assert.equal(ambientLight.layers.mask, 1);
    assert.equal(beamA.layers.mask, fxLayerSplit.BATCH_HIDDEN_MASK);

    batcher.dispose();
  });

  it('refreshes pruned Cinematic FX membership after a nested fixture is replaced inside the throttle window', () => {
    const scene = new THREE.Scene();
    const rig = new THREE.Group();
    const truss = new THREE.Group();
    const detached = new THREE.Group();
    const installed = new THREE.Group();
    const makeFx = () => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
    const oldMesh = makeFx();
    const newMesh = makeFx();
    detached.add(oldMesh);
    installed.add(newMesh);
    scene.add(rig);
    rig.add(truss);
    truss.add(detached);

    const splitter = new fxLayerSplit.FxLayerSplitter();
    assert.equal(splitter.refreshIfNeeded(scene, null, 1000), true);
    assert.deepEqual(splitter.objects, [oldMesh]);
    truss.remove(detached);
    truss.add(installed);
    assert.equal(splitter.refreshIfNeeded(scene, null, 1001), false);
    assert.equal(oldMesh.parent, detached);
    splitter.pruneDetachedObjects(scene);
    assert.deepEqual(splitter.objects, []);
    assert.equal(splitter.refreshIfNeeded(scene, null, 1002), true);
    assert.deepEqual(splitter.objects, [newMesh]);
  });

  it('EL5: depthAwareFx verifies exact beam & vapor anchors, patches atomically, and no-ops safely on missing anchor', () => {
    // Exact anchor cardinality === 1 on every real shader string
    for (const [name, src, fadeAnchor] of [
      ['VOLUMETRIC_BEAM_FRAG', shaders.VOLUMETRIC_BEAM_FRAG, depthAwareFx.DEPTH_FX_BEAM_FADE_ANCHOR],
      ['VAPOR_FRAG_BASE', litPuffs.VAPOR_FRAG_BASE, depthAwareFx.DEPTH_FX_VAPOR_FADE_ANCHOR],
      ['VAPOR_FRAG_LIT', litPuffs.VAPOR_FRAG_LIT, depthAwareFx.DEPTH_FX_VAPOR_FADE_ANCHOR],
    ]) {
      assert.equal(src.split(depthAwareFx.DEPTH_FX_DECL_ANCHOR).length - 1, 1, `${name} decl anchor must occur once`);
      assert.equal(src.split(fadeAnchor).length - 1, 1, `${name} fade anchor must occur once`);
    }

    const beamPatched = depthAwareFx.testApplyDepthFxPatch('beam', shaders.VOLUMETRIC_BEAM_FRAG);
    assert.equal(beamPatched.applied, true);
    assert.match(beamPatched.fragmentShader, /uSfDepthFxOn/);
    assert.match(beamPatched.fragmentShader, /clipFade \*= smoothstep/);
    assert.match(beamPatched.fragmentShader, /floorFade \* deckFade \* wallFade \* scrimAtten/);
    const physicalAttenuation = beamPatched.fragmentShader.split('float beamClipFade(')[1].split('float beamAttenuation(')[0];
    assert.doesNotMatch(physicalAttenuation, /uSfLinDepth|gl_FragCoord/);
    assert.match(beamPatched.fragmentShader, /if \(!sfIntervalActive\)/);

    const vaporBasePatched = depthAwareFx.testApplyDepthFxPatch('vapor', litPuffs.VAPOR_FRAG_BASE);
    assert.equal(vaporBasePatched.applied, true);
    assert.match(vaporBasePatched.fragmentShader, /alpha \*= smoothstep/);

    const vaporLitPatched = depthAwareFx.testApplyDepthFxPatch('vapor', litPuffs.VAPOR_FRAG_LIT);
    assert.equal(vaporLitPatched.applied, true);
    assert.match(vaporLitPatched.fragmentShader, /alpha \*= smoothstep/);

    // Missing anchor no-ops without mutating source
    shaderHookRegistry.resetAtomicShaderPatchWarnings();
    const missing = depthAwareFx.testApplyDepthFxPatch('beam', 'void main() { gl_FragColor = vec4(1.0); }');
    assert.equal(missing.applied, false);
    assert.equal(missing.fragmentShader, 'void main() { gl_FragColor = vec4(1.0); }');

    // Sibling materials share exact singleton { value } uniform references (programCache hit safe)
    const mat1 = new THREE.ShaderMaterial({
      fragmentShader: shaders.VOLUMETRIC_BEAM_FRAG,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {},
    });
    const mat2 = new THREE.ShaderMaterial({
      fragmentShader: shaders.VOLUMETRIC_BEAM_FRAG,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {},
    });
    assert.equal(depthAwareFx.attachDepthFxHook(mat1), true);
    assert.equal(depthAwareFx.attachDepthFxHook(mat1), false); // idempotent
    assert.equal(depthAwareFx.attachDepthFxHook(mat2), true);
    assert.equal(mat1.uniforms.uSfDepthFxOn, mat2.uniforms.uSfDepthFxOn);
    assert.equal(mat1.uniforms.uSfLinDepth, depthAwareFx.DEPTH_FX_SHARED_UNIFORMS.uSfLinDepth);
  });

  it('EL8: unified 256 MiB RT memory ledger fits 4K Cinematic and downgrades AO -> depthFx -> MSAA with notices', () => {
    const CAP = cinematicPipeline.CINEMATIC_MAX_RT_BYTES;
    assert.equal(CAP, 256 * 1024 * 1024);

    // 4K Cinematic (samples=0, bloom=off, depthFx=true, contactAo=true, E1 heroShadows=false) fits under 256 MiB (~229.4 MiB)
    const fourKBytes = cinematicPipeline.cinematicTargetBytes(3840, 2160, {
      samples: 0,
      depthFx: true,
      contactAo: true,
      heroShadows: false,
      bloomScale: 0,
      bloomAllocated: false,
    });
    assert.ok(fourKBytes <= CAP, `Expected 4K Cinematic (${fourKBytes} B) <= ${CAP} B`);
    assert.ok(fourKBytes >= 220 * 1024 * 1024 && fourKBytes <= 240 * 1024 * 1024);

    // M2: 4K E1 Cinematic plan (samples=0, bloom=off, depthFx=true, contactAo=false, heroShadows=false) keeps depthFx ON with 0 downgrades
    const fourKE1Plan = cinematicPipeline.resolveCinematicMemoryPlan(3840, 2160, {
      samples: 0,
      depthFx: true,
      contactAo: false,
      heroShadows: false,
      bloomScale: 0,
      bloomAllocated: false,
    });
    assert.equal(fourKE1Plan.depthFx, true);
    assert.equal(fourKE1Plan.downgradeNotices.length, 0);
    assert.ok(fourKE1Plan.estimatedBytes <= CAP);

    // H1 & R2-M1: Exact 1-to-1 RT ledger check:
    // - samples=2, fxaaActive=false: sceneRT (36 B/px) + fxRT (8 B/px) + postPingRT (0 B/px) + canvas (8) + linDepth (0.5) = 52.5 B/px
    // - samples=0, fxaaActive=true:  sceneRT (12 B/px) + fxRT (0 B/px) + postPingRT (8 B/px) + canvas (8) + linDepth (0.5) = 28.5 B/px
    const msaaBytes = cinematicPipeline.cinematicTargetBytes(1920, 1080, {
      samples: 2,
      fxaaActive: false,
      depthFx: true,
      contactAo: false,
      heroShadows: false,
      bloomScale: 0,
      bloomAllocated: false,
    });
    const fxaaBytes = cinematicPipeline.cinematicTargetBytes(1920, 1080, {
      samples: 0,
      fxaaActive: true,
      depthFx: true,
      contactAo: false,
      heroShadows: false,
      bloomScale: 0,
      bloomAllocated: false,
    });
    // Diff = sceneRT MSAA (+24) + fxRT (+8) - postPingRT (-8) = +24 B/px
    assert.equal(msaaBytes - fxaaBytes, 1920 * 1080 * 24);

    // 4K with FXAA (single postPingRT = 8 B/px, no second composer clone): exact 29.0 B/px = 240,537,600 B <= 256 MiB
    assert.equal(
      cinematicPipeline.cinematicTargetBytes(3840, 2160, {
        samples: 0,
        fxaaActive: true,
        depthFx: true,
        contactAo: true,
        heroShadows: false,
        bloomScale: 0,
        bloomAllocated: false,
      }),
      3840 * 2160 * 29,
    );

    // 4K with MSAA 2 + AO + DepthFX exceeds 256 MiB -> downgrades strictly in order: Contact AO -> Depth FX -> MSAA
    const plan = cinematicPipeline.resolveCinematicMemoryPlan(3840, 2160, {
      samples: 2,
      depthFx: true,
      contactAo: true,
      heroShadows: false,
      bloomScale: 0,
      bloomAllocated: false,
    });
    assert.ok(plan.estimatedBytes <= CAP, `Resolved plan ${plan.estimatedBytes} B must fit under ${CAP} B`);
    assert.equal(plan.contactAo, false);
    assert.equal(plan.depthFx, false);
    assert.equal(plan.samples, 0);
    assert.equal(plan.downgradeNotices.length, 3);
    assert.match(plan.downgradeNotices[0], /Contact AO/i);
    assert.match(plan.downgradeNotices[1], /Depth-Aware FX/i);
    assert.match(plan.downgradeNotices[2], /MSAA/i);

    // 4K still accounting for 2D outCanvas (~33.18 MB) stays under 256 MiB via deterministic downgrade
    const stillPlan = cinematicPipeline.resolveCinematicMemoryPlan(3840, 2160, {
      samples: 0,
      depthFx: true,
      contactAo: true,
      heroShadows: false,
      bloomScale: 0,
      bloomAllocated: false,
      extraBytes: 3840 * 2160 * 4,
    });
    assert.ok(stillPlan.estimatedBytes <= CAP);
    assert.ok(stillPlan.downgradeNotices.length >= 1);

    // Round 3 M1 + L1: Resizing from 720p MSAA 2x up to 4K must re-run the 256 MiB ledger via setSize(),
    // preserve runtime bloomStrength overrides, and dispose replaced ContactAoStage instances!
    const toasts = [];
    const mockRenderer = {
      capabilities: { isWebGL2: true },
      extensions: { has: () => true },
      domElement: { width: 1280, height: 720 },
    };
    const pipe = new cinematicPipeline.CinematicPostPipeline(
      mockRenderer,
      new THREE.Scene(),
      new THREE.PerspectiveCamera(),
      1,
      { onToast: (msg) => toasts.push(msg) },
    );
    pipe.applySettings(
      1280,
      720,
      1,
      { ...renderSettings.DEFAULT_RENDER_SETTINGS, aa: 'msaa', bloom: 'half' },
      'high',
      false,
      0.5,
      { depthFx: true, contactAo: false, heroShadows: false },
    );
    assert.equal(pipe.samples, 2);
    assert.equal(pipe.getDiagnostics().fxRTActive, true);
    assert.equal(toasts.length, 0);

    // Runtime bloom strength override must survive setSize() re-apply (L1)
    pipe.setBloomStrength(0);
    assert.equal(pipe.bloomActive, false);
    pipe.setSize(1600, 900, 1);
    assert.equal(pipe.bloomActive, false);

    // Replacing ContactAoStage disposes the old stage (L1)
    let disposedFirst = false;
    pipe.setContactAoStage({ setSize() {}, renderAndApply() {}, dispose() { disposedFirst = true; } });
    pipe.setContactAoStage(null);
    assert.equal(disposedFirst, true);

    // Maximizing to 4K drawing buffer re-runs the 256 MiB ledger -> steps MSAA down to FXAA and toasts!
    pipe.setSize(3840, 2160, 1);
    assert.equal(pipe.samples, 0);
    assert.equal(pipe.getDiagnostics().fxRTActive, false);
    assert.ok(pipe.getDiagnostics().estimatedRtBytes <= CAP);
    assert.ok(toasts.length >= 1 && /MSAA/i.test(toasts[0]));
    pipe.dispose();
  });
});
