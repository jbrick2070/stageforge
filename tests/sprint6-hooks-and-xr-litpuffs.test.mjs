import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import * as THREE from 'three';

let server;
let registryMod;
let litPuffsMod;
let particleMod;
let crowdDanceMod;
let crowdLightMod;
let packedMod;
let heightHazeMod;
let reflectionMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  registryMod = await server.ssrLoadModule('/src/engine/shaderHookRegistry.ts');
  litPuffsMod = await server.ssrLoadModule('/src/engine/litPuffs.ts');
  particleMod = await server.ssrLoadModule('/src/engine/ParticleSystem.ts');
  crowdDanceMod = await server.ssrLoadModule('/src/engine/crowdDanceShader.ts');
  crowdLightMod = await server.ssrLoadModule('/src/engine/crowdLighting.ts');
  packedMod = await server.ssrLoadModule('/src/engine/packedCrowdGeometry.ts');
  heightHazeMod = await server.ssrLoadModule('/src/engine/heightHaze.ts');
  reflectionMod = await server.ssrLoadModule('/src/engine/venueReflectionSystem.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('Sprint 6: Complete ShaderHookRegistry migration & per-material isolation', () => {
  it('zero legacy raw material.onBeforeCompile or customProgramCacheKey overwrites remain outside shaderHookRegistry.ts', () => {
    const engineDir = path.join(process.cwd(), 'src', 'engine');
    for (const file of fs.readdirSync(engineDir).filter((f) => f.endsWith('.ts'))) {
      if (file === 'shaderHookRegistry.ts') continue;
      const src = fs.readFileSync(path.join(engineDir, file), 'utf8');
      assert.equal(
        /\.\s*onBeforeCompile\s*=/.test(src),
        false,
        `${file} still assigns .onBeforeCompile directly instead of using ShaderHookRegistry`,
      );
      assert.equal(
        /\.\s*customProgramCacheKey\s*=/.test(src),
        false,
        `${file} still assigns .customProgramCacheKey directly instead of using ShaderHookRegistry`,
      );
    }
  });

  it('sibling materials share wrapper identity (RenderBatcher safe) while keeping isolated per-material uniform closures', () => {
    const matA = new THREE.MeshStandardMaterial();
    const matB = new THREE.MeshStandardMaterial();
    const texA = new THREE.DataTexture(new Float32Array(12), 1, 3, THREE.RGBAFormat, THREE.FloatType);
    const texB = new THREE.DataTexture(new Float32Array(12), 1, 3, THREE.RGBAFormat, THREE.FloatType);

    packedMod.setPackedCrowdMaterial(matA, texA);
    packedMod.setPackedCrowdMaterial(matB, texB);

    // Exact wrapper identity required by RenderBatcher LAMP_KEYS.
    assert.equal(matA.onBeforeCompile, matB.onBeforeCompile);
    assert.equal(matA.customProgramCacheKey, matB.customProgramCacheKey);
    assert.equal(matA.customProgramCacheKey(), 'crowd-packed-vertex-texture-v1');

    // Each material still binds its OWN vertexTexture closure at compile time!
    const shaderA = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    const shaderB = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    matA.onBeforeCompile(shaderA, null);
    matB.onBeforeCompile(shaderB, null);
    assert.equal(shaderA.uniforms.uPackedCrowdVertices.value, texA);
    assert.equal(shaderB.uniforms.uPackedCrowdVertices.value, texB);

    // Cloning via cloneMaterialWithHooks preserves stacked hooks cleanly.
    const dance = new crowdDanceMod.CrowdDanceUniforms();
    dance.bind(matA);
    const cloned = registryMod.cloneMaterialWithHooks(matA);
    assert.equal(cloned.customProgramCacheKey(), 'crowd-packed-vertex-texture-v1|crowd-dance-v2');
    const shaderC = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    cloned.onBeforeCompile(shaderC, null);
    assert.equal(shaderC.uniforms.uPackedCrowdVertices.value, texA);
    assert.ok(shaderC.uniforms.uCrowdDance);

    // Composing with CrowdLightingController preserves full chain order & cache key.
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), matA, 1);
    const ctrl = new crowdLightMod.CrowdLightingController('high');
    ctrl.setEnabled(true);
    ctrl.bindVenue({ crowdMesh: mesh, phonesMesh: null, transforms: [], seated: false, stageDepth: 11 });
    assert.equal(mesh.material.customProgramCacheKey(), 'crowd-packed-vertex-texture-v1|crowd-dance-v2|crowd-show-v1-2');

    ctrl.dispose();
    mesh.geometry.dispose();
    cloned.dispose();
    matA.dispose();
    matB.dispose();
    texA.dispose();
    texB.dispose();
  });
});

describe('Sprint 6: Stereo-validated XR litPuffs color tail & 24-puff XR cap', () => {
  it('VAPOR_FRAG_LIT includes direct-output tone mapping + sRGB transfer tail and XR cap bounds uploads to <= 24', () => {
    assert.ok(litPuffsMod.VAPOR_FRAG_LIT.includes('#include <tonemapping_fragment>'));
    assert.ok(litPuffsMod.VAPOR_FRAG_LIT.includes('#include <colorspace_fragment>'));
    assert.equal(litPuffsMod.LIT_PUFFS_XR_INSTANCE_CAP, 24);

    const p = new particleMod.AtmosphericParticles('high', 909);
    p.setEmitters([new THREE.Vector3(0, 0, 0)], [new THREE.Vector3(1, 0, 2)], 0);
    p.setLitPuffs(true);
    p.setXrPuffCap(litPuffsMod.LIT_PUFFS_XR_INSTANCE_CAP);
    assert.equal(p.getXrPuffCap(), 24);

    const beam = {
      index: 0,
      lastPreviewIntensity: 1,
      lastPreviewR: 0,
      lastPreviewG: 0.9,
      lastPreviewB: 1,
      lastZoomScale: 1,
      lensOffsetY: 0,
      optics: { length: 18, nearRadius: 0.12, farRadius: 2.2, fluxRatio: 1 },
      lastWorldX: 0,
      lastWorldY: 9,
      lastWorldZ: -2,
      lastAimX: 0,
      lastAimY: 0,
      lastAimZ: 2,
    };
    for (let i = 0; i < 40; i++) {
      p.update(0.15, 0.1, 1.0, 1.0, true, new THREE.Color('#00f0ff'), 1.0, {
        beams: [beam],
        blackout: false,
        master: 1,
        roomGain: 1,
        camPosX: 0,
        camPosY: 4,
        camPosZ: 20,
        camFwdX: 0,
        camFwdY: 0,
        camFwdZ: -1,
      });
    }
    const stats = p.getStats();
    assert.ok(stats.smoke.alive > 24, `expected >24 alive smoke puffs to exercise cap, got ${stats.smoke.alive}`);
    // Rendered instance count is capped at <= 24 while XR cap is active!
    const capped = p.debugUploadedBatches();
    assert.ok(capped.smoke.count <= 24 && capped.smoke.count > 0);
    assert.ok(capped.cryo.count <= 24);

    // Clearing XR cap restores full desktop upload.
    p.setXrPuffCap(null);
    p.syncLitFromCommittedState({
      beams: [beam],
      blackout: false,
      master: 1,
      roomGain: 1,
      camPosX: 0,
      camPosY: 4,
      camPosZ: 20,
      camFwdX: 0,
      camFwdY: 0,
      camFwdZ: -1,
    });
    assert.equal(p.debugUploadedBatches().smoke.count, p.getStats().smoke.alive);
    p.dispose();

    // Verify StageEngine's XR tier-gating policy stays explicit: high tier allows litPuffs (capped <= 24), low suppresses.
    const engineSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'engine', 'StageEngine.ts'), 'utf8');
    assert.match(engineSrc, /const allowXrLitPuffs = this\.renderSettings\.litPuffs && this\.renderTier === 'high'/);
    assert.match(engineSrc, /this\.particles\.setXrPuffCap\(allowXrLitPuffs \? 24 : null\)/);
  });
});

describe('B1: Atomic multi-anchor shader hooks (heightHaze & mirror-ball-room-dots)', () => {
  it('commits all anchors and uniforms on valid standard shaders, and leaves source + uniforms untouched on any missing anchor with 1 warning per hook ID', () => {
    registryMod.resetAtomicShaderPatchWarnings();
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      // 1. height-haze atomic check across all 4 required anchors
      const hazeMat = new THREE.MeshStandardMaterial();
      heightHazeMod.attachHeightHazeHook(hazeMat, heightHazeMod.createHeightHazeUniforms());
      const validHazeShader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      };
      hazeMat.onBeforeCompile(validHazeShader, null);
      assert.match(validHazeShader.vertexShader, /vHeightHazeWorld/);
      assert.match(validHazeShader.fragmentShader, /computeBoundedHeightHazeTau/);
      assert.ok(validHazeShader.uniforms.uHeightHazeEnabled);

      const hazeDropCases = [
        { stage: 'vertex', anchor: '#include <common>' },
        { stage: 'vertex', anchor: '#include <project_vertex>' },
        { stage: 'fragment', anchor: '#include <common>' },
        { stage: 'fragment', anchor: '#include <tonemapping_fragment>' },
      ];
      for (const drop of hazeDropCases) {
        const vSrc = drop.stage === 'vertex'
          ? THREE.ShaderLib.standard.vertexShader.replace(drop.anchor, '// missing')
          : THREE.ShaderLib.standard.vertexShader;
        const fSrc = drop.stage === 'fragment'
          ? THREE.ShaderLib.standard.fragmentShader.replace(drop.anchor, '// missing')
          : THREE.ShaderLib.standard.fragmentShader;
        const shader = { uniforms: {}, vertexShader: vSrc, fragmentShader: fSrc };
        hazeMat.onBeforeCompile(shader, null);
        assert.equal(shader.vertexShader, vSrc, `height-haze must not partially patch vertex when ${drop.stage}:${drop.anchor} misses`);
        assert.equal(shader.fragmentShader, fSrc, `height-haze must not partially patch fragment when ${drop.stage}:${drop.anchor} misses`);
        assert.deepEqual(Object.keys(shader.uniforms), [], `height-haze must not attach uniforms when ${drop.stage}:${drop.anchor} misses`);
      }

      // 2. mirror-ball-room-dots atomic check across all 4 required anchors
      const dotsMat = new THREE.MeshStandardMaterial();
      const dotUniforms = {
        uMirrorBallCenter: { value: new THREE.Vector3() },
        uMirrorBallInvRot: { value: new THREE.Matrix3() },
        uMirrorBallNLat: { value: 63 },
        uMirrorBallBeamCount: { value: 0 },
        uMirrorBallBeamInc: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, -1, 0)) },
        uMirrorBallBeamColWeight: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
        uMirrorBallGate: { value: 0 },
      };
      reflectionMod.attachMirrorBallRoomDotsHook(dotsMat, dotUniforms);
      const validDotsShader = {
        uniforms: {},
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      };
      dotsMat.onBeforeCompile(validDotsShader, null);
      assert.match(validDotsShader.vertexShader, /vMirrorDotWorld/);
      assert.match(validDotsShader.fragmentShader, /evaluateMirrorBallRoomDots/);
      assert.ok(validDotsShader.uniforms.uMirrorBallGate);

      const dotsDropCases = [
        { stage: 'vertex', anchor: '#include <common>' },
        { stage: 'vertex', anchor: '#include <project_vertex>' },
        { stage: 'fragment', anchor: '#include <common>' },
        { stage: 'fragment', anchor: '#include <opaque_fragment>' },
      ];
      for (const drop of dotsDropCases) {
        const vSrc = drop.stage === 'vertex'
          ? THREE.ShaderLib.standard.vertexShader.replace(drop.anchor, '// missing')
          : THREE.ShaderLib.standard.vertexShader;
        const fSrc = drop.stage === 'fragment'
          ? THREE.ShaderLib.standard.fragmentShader.replace(drop.anchor, '// missing')
          : THREE.ShaderLib.standard.fragmentShader;
        const shader = { uniforms: {}, vertexShader: vSrc, fragmentShader: fSrc };
        dotsMat.onBeforeCompile(shader, null);
        assert.equal(shader.vertexShader, vSrc, `room-dots must not partially patch vertex when ${drop.stage}:${drop.anchor} misses`);
        assert.equal(shader.fragmentShader, fSrc, `room-dots must not partially patch fragment when ${drop.stage}:${drop.anchor} misses`);
        assert.deepEqual(Object.keys(shader.uniforms), [], `room-dots must not attach uniforms when ${drop.stage}:${drop.anchor} misses`);
      }

      // Warnings deduplicated to at most 1 per hook ID (2 hooks => exactly 2 warnings total)
      assert.equal(warnings.length, 2, `expected exactly 2 deduped warnings (one per hook ID), got ${warnings.length}`);
      assert.match(warnings[0], /height-haze/);
      assert.match(warnings[1], /mirror-ball-room-dots/);
    } finally {
      console.warn = origWarn;
      registryMod.resetAtomicShaderPatchWarnings();
    }
  });
});
