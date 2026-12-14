import * as THREE from 'three';
import { BEAM_INTERVAL_GLSL } from '../../src/engine/beamIntervalGlsl.ts';
import { attachBeamFieldProfileHook, volumetricBeamProxy } from '../../src/engine/beamProxy.ts';
import { BeamVolumeCoverage } from '../../src/engine/beamVolume.ts';
import { attachDepthFxHook, disableDepthFxUniforms, updateDepthFxUniforms } from '../../src/engine/depthAwareFx.ts';
import { createGoboTextures } from '../../src/engine/goboAtlas.ts';
import { CinematicPostPipeline } from '../../src/engine/cinematicPipeline.ts';
import { DEFAULT_RENDER_SETTINGS } from '../../src/engine/renderSettings.ts';
import { BEAM_VOLUME_HOOK_ID, hasShaderHook } from '../../src/engine/shaderHookRegistry.ts';
import { VOLUMETRIC_BEAM_FRAG, VOLUMETRIC_BEAM_VERT } from '../../src/engine/shaders.ts';

export function sampleShader(cases) {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('Floating point WebGL2 target required');
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, `#version 300 es
  void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, `#version 300 es
  precision highp float;
  uniform vec3 origin, direction, shape;
  uniform vec2 clipRange, hazeAndLength;
  out vec4 result;
  ${BEAM_INTERVAL_GLSL}
  void main() {
    float integral = sfUniformBeamScatter(hazeAndLength.x, hazeAndLength.y);
    result = vec4(sfTaperedBeamInterval(origin, direction, shape, clipRange), integral, 1.0 - 0.18 * integral);
  }`));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const locations = Object.fromEntries(['origin', 'direction', 'shape', 'clipRange', 'hazeAndLength']
    .map(name => [name, gl.getUniformLocation(program, name)]));
  const target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  const buffer = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA32F, 1, 1);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, buffer);
  gl.viewport(0, 0, 1, 1);
  const results = new Float32Array(4);
  try {
    return cases.map(({ origin, direction, shape, clipRange, density, length }) => {
      gl.uniform3fv(locations.origin, origin);
      gl.uniform3fv(locations.direction, direction);
      gl.uniform3fv(locations.shape, shape);
      gl.uniform2fv(locations.clipRange, clipRange);
      gl.uniform2f(locations.hazeAndLength, density, length);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, results);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL2 interval sample failed');
      return Array.from(results);
    });
  } finally {
    gl.getExtension('WEBGL_lose_context').loseContext();
  }
}

const SIZE = 96;
const lens = 0.25;

export function renderShafts(goboMode, check = 'optics') {
  const camera = new THREE.PerspectiveCamera(48, 1, 0.18, 220);
  camera.up.set(0, 0, -1);
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    throw new Error(`${gl.getProgramInfoLog(program)} ${gl.getShaderInfoLog(vertex)} ${gl.getShaderInfoLog(fragment)}`);
  };
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.FloatType });
  const scene = new THREE.Scene();
  const coverage = new BeamVolumeCoverage();
  const goboTexture = goboMode && createGoboTextures({ gl: renderer.getContext(), forcePackedFallback: goboMode === 'packed' });
  const depthValues = new Float32Array(4);
  const depth = new THREE.DataTexture(depthValues, 2, 2, THREE.RedFormat, THREE.FloatType);
  const sourceGeometry = new THREE.CylinderGeometry(2, 0.6, 6, 20, 1, true).translate(0, 3 + lens, 0);
  for (let i = 0; i < sourceGeometry.attributes.uv.count; i++) {
    sourceGeometry.attributes.uv.setY(i, 1 - sourceGeometry.attributes.uv.getY(i));
  }
  const sourceMaterial = new THREE.ShaderMaterial({
    clipping: true,
    vertexShader: VOLUMETRIC_BEAM_VERT,
    fragmentShader: VOLUMETRIC_BEAM_FRAG,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    transparent: true,
    uniforms: {
      uLensOffset: { value: lens },
      uEndRadiusDelta: { value: 0.0 },
      uColor: { value: new THREE.Color(1, 0, 0) },
      uIntensity: { value: 0.65 },
      uPrism: { value: 0 },
      uPrismTopology: { value: 0 },
      uSoftness: { value: 1.55 },
      uSeed: { value: 1 },
      uHaze: { value: 0.8 },
      uTime: { value: 22 },
      uFloorY: { value: -100 },
      uBackWallPlane: { value: new THREE.Vector4(0, 0, 1, 100) },
      uScrimCenter: { value: new THREE.Vector3() },
      uScrimNormalT: { value: new THREE.Vector4() },
      uScrimRightHW: { value: new THREE.Vector4() },
      uScrimUpHH: { value: new THREE.Vector4() },
      uGobo: { value: new THREE.Vector4() },
      uOptic: { value: new THREE.Vector4(0, 0, 2, 0) },
      uZones: { value: new THREE.Vector4(1, 1, 1, 1) },
      uCells0: { value: new THREE.Vector4() },
      uCells1: { value: new THREE.Vector4() },
    },
  });
  if (goboTexture) {
    const array = goboTexture.mode === 'array';
    sourceMaterial.defines[array ? 'USE_GOBO_ARRAY' : 'USE_GOBO_PACKED'] = 1;
    sourceMaterial.uniforms[array ? 'uGoboArray' : 'uGoboAtlas'] = { value: goboTexture.texture };
    sourceMaterial.uniforms.uGoboAverages = { value: goboTexture.layerAverages };
  }
  sourceMaterial.userData.roundBeamVolume = true;
  attachBeamFieldProfileHook(sourceMaterial);
  const batchMaterial = volumetricBeamProxy.createMaterial(sourceMaterial);
  const beam = new THREE.Mesh(sourceGeometry, sourceMaterial);
  beam.scale.set(0.85, 1, 1.25);
  const batchGeometry = sourceGeometry.clone();
  for (const attribute of volumetricBeamProxy.attributes) {
    batchGeometry.setAttribute(attribute.name, new THREE.InstancedBufferAttribute(new Float32Array(2 * attribute.itemSize), attribute.itemSize));
  }
  const batch = new THREE.InstancedMesh(batchGeometry, batchMaterial, 2);
  beam.updateMatrix();
  const secondMatrix = new THREE.Matrix4().makeRotationX(0.5).multiply(beam.matrix);
  batch.setMatrixAt(0, beam.matrix);
  batch.setMatrixAt(1, secondMatrix);
  batch.frustumCulled = false;
  attachDepthFxHook(sourceMaterial);
  attachDepthFxHook(batchMaterial);
  const occluder = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 9), new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
  occluder.position.set(0, 3, 0);
  const multiMaterialFx = new THREE.Mesh(occluder.geometry, [occluder.material]);
  scene.add(beam, batch, occluder);

  const capture = ({ position = [0, 3, 7], look = [0, 3, 0], near = 0.18, depthZ = 220, legacy = false,
    haze = 0.8, blocked = false, instanced = 0, direct = false, secondOnly = false, prism = 0, gobo = false,
    scrim = false, taper = 0, round = true } = {}) => {
    camera.position.fromArray(position);
    if (position[1] !== look[1]) camera.up.set(0, 0, -1);
    else camera.up.set(0, 1, 0);
    camera.lookAt(...look);
    camera.near = near;
    camera.updateProjectionMatrix();
    occluder.visible = blocked;
    beam.visible = !instanced;
    batch.visible = Boolean(instanced);
    batch.count = instanced;
    depthValues.fill(depthZ);
    depth.needsUpdate = true;
    sourceMaterial.uniforms.uHaze.value = haze;
    sourceMaterial.uniforms.uPrism.value = prism;
    sourceMaterial.uniforms.uGobo.value.set(gobo ? 4 : 0, 0.25, 0, gobo ? 1 : 0);
    sourceMaterial.uniforms.uEndRadiusDelta.value = taper;
    batchMaterial.uniforms.uHaze.value = haze;
    for (const material of [sourceMaterial, batchMaterial]) {
      material.userData.roundBeamVolume = round;
      material.uniforms.uScrimCenter.value.set(0, 2.75, 0);
      material.uniforms.uScrimNormalT.value.set(0, 1, 0, scrim ? 0.35 : 0);
      material.uniforms.uScrimRightHW.value.set(1, 0, 0, 8);
      material.uniforms.uScrimUpHH.value.set(0, 0, 1, 8);
    }
    for (const entry of volumetricBeamProxy.attributes) {
      const attribute = batchGeometry.attributes[entry.name];
      sourceMaterial.uniforms.uColor.value.setRGB(secondOnly ? 0 : 1, 0, 0);
      entry.write(sourceMaterial, attribute.array, 0);
      sourceMaterial.uniforms.uColor.value.setRGB(0, 1, 0);
      entry.write(sourceMaterial, attribute.array, entry.itemSize);
      sourceMaterial.uniforms.uColor.value.setRGB(1, 0, 0);
      attribute.needsUpdate = true;
    }
    updateDepthFxUniforms({ enabled: !direct, linDepthTexture: depth, drawWidth: SIZE, drawHeight: SIZE, camera });
    renderer.setRenderTarget(direct ? null : target);
    const render = () => renderer.render(scene, camera);
    if (legacy) render();
    else coverage.render([multiMaterialFx, instanced ? batch : beam], render);
    const pixels = direct ? new Uint8Array(SIZE * SIZE * 4) : new Float32Array(SIZE * SIZE * 4);
    if (direct) {
      const gl = renderer.getContext();
      gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } else {
      renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
    }
    const center = (SIZE * (SIZE / 2) + SIZE / 2) * 4;
    const calls = renderer.info.render.calls;
    if (beam.geometry !== sourceGeometry || batch.geometry !== batchGeometry) throw new Error('FX geometry escaped its pass');
    return { pixels, center: Array.from(pixels.slice(center, center + 3)), calls };
  };

  const redDiff = (a, b) => {
    let max = 0;
    for (let i = 0; i < a.pixels.length; i += 4) max = Math.max(max, Math.abs(a.pixels[i] - b.pixels[i]));
    return max;
  };
  try {
    if (check === 'section') {
      const pipeline = new CinematicPostPipeline(renderer, scene, camera, 1);
      pipeline.applySettings(SIZE, SIZE, 1, { ...DEFAULT_RENDER_SETTINGS, bloom: 'off', aa: 'none' },
        'high', false, 0, { depthFx: true, contactAo: false, heroShadows: false });
      batch.visible = false;
      occluder.visible = false;
      sourceMaterial.uniforms.uScrimNormalT.value.set(0, 1, 0, 0);
      camera.position.set(0, 3, 7);
      camera.up.set(0, 1, 0);
      camera.lookAt(0, 3, 0);
      const captureSection = (enabled, volume) => {
        renderer.clippingPlanes = enabled ? [new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)] : [];
        sourceMaterial.userData.roundBeamVolume = volume;
        pipeline.render();
        const pixels = new Uint8Array(SIZE * SIZE * 4);
        const gl = renderer.getContext();
        gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return { pixels, center: pixels[(SIZE * (SIZE / 2) + SIZE / 2) * 4] };
      };
      try {
        const before = captureSection(true, true);
        const firstSectionHook = hasShaderHook(sourceMaterial, BEAM_VOLUME_HOOK_ID);
        captureSection(false, true);
        const normalHook = hasShaderHook(sourceMaterial, BEAM_VOLUME_HOOK_ID);
        const after = captureSection(true, true);
        const legacy = captureSection(true, false);
        return { firstSectionHook, normalHook, before: before.center, after: after.center,
          initialError: redDiff(before, legacy), returnError: redDiff(after, legacy),
          geometryRestored: beam.geometry === sourceGeometry, shapeDisabled: sourceMaterial.uniforms.uSfBeamShape.value.w === 0 };
      } finally {
        renderer.clippingPlanes = [];
        pipeline.dispose();
      }
    }
    if (check === 'buffers') {
      const gl = renderer.getContext();
      const bufferData = gl.bufferData;
      const deleteBuffer = gl.deleteBuffer;
      const sharedArrays = new Set(volumetricBeamProxy.attributes.map(spec => batchGeometry.attributes[spec.name].array));
      const sharedBuffers = new Set();
      const deletedBuffers = new Set();
      gl.bufferData = function (type, data, ...args) {
        if (sharedArrays.has(data)) sharedBuffers.add(gl.getParameter(gl.ARRAY_BUFFER_BINDING));
        return bufferData.call(this, type, data, ...args);
      };
      gl.deleteBuffer = function (buffer) {
        if (sharedBuffers.has(buffer)) deletedBuffers.add(buffer);
        return deleteBuffer.call(this, buffer);
      };
      try {
        const initial = capture({ instanced: 1 });
        coverage.dispose();
        const deletedOnQualityExit = deletedBuffers.size;
        const restored = capture({ instanced: 1 });
        batchGeometry.dispose();
        return { sharedBuffers: sharedBuffers.size, deletedOnQualityExit,
          deletedOnSourceDispose: deletedBuffers.size, restoredError: redDiff(initial, restored) };
      } finally {
        gl.bufferData = bufferData;
        gl.deleteBuffer = deleteBuffer;
      }
    }
    if (check === 'stale') {
      capture({ instanced: 1 });
      const allocated = coverage.covers.size;
      scene.remove(batch);
      batchGeometry.dispose();
      batchMaterial.dispose();
      coverage.render([batch], () => {});
      return {
        allocated,
        coversAfterStaleList: coverage.covers.size,
        hooksAfterStaleList: coverage.releaseHooks.size,
        disposedMaterialRehooked: hasShaderHook(batchMaterial, BEAM_VOLUME_HOOK_ID),
      };
    }
    if (goboTexture) {
      const pose = { position: [0, 9, 0], look: [0, 1, 0] };
      const open = capture(pose);
      const projected = capture({ ...pose, gobo: true });
      const instancedGobo = capture({ ...pose, gobo: true, instanced: 1 });
      return { mode: goboTexture.mode, change: redDiff(open, projected), batchError: redDiff(projected, instancedGobo) };
    }
    const beforeHook = volumetricBeamProxy.key(sourceMaterial, beam);
    const side = capture();
    const afterHook = volumetricBeamProxy.key(sourceMaterial, beam);
    const disabledAfterPass = sourceMaterial.uniforms.uSfBeamShape.value.w === 0;
    const legacySide = capture({ legacy: true });
    const instanced = capture({ instanced: 1 });
    const crossings = capture({ instanced: 2 });
    const secondOnly = capture({ instanced: 2, secondOnly: true });
    const prism = capture({ prism: 1 });
    const instancedPrism = capture({ prism: 1, instanced: 1 });
    const axialPose = { position: [0, 9, 0], look: [0, 1, 0] };
    const axial = capture(axialPose);
    const axialLegacy = capture({ ...axialPose, legacy: true });
    const dry = capture({ ...axialPose, haze: 0 });
    const inside = capture({ position: [0, 2.4, 0], look: [0, 6, 0] });
    const clip = capture({ position: [0, 7.9, 0], look: [0, 1, 0], near: 2 });
    const blocked = capture({ depthZ: 7, blocked: true });
    const oldBlocked = capture({ depthZ: 7, blocked: true, legacy: true });
    const direct = capture({ direct: true });
    const oldDirect = capture({ direct: true, legacy: true });
    const zoom = capture({ taper: 0.7 });
    const zoomBatch = capture({ taper: 0.7, instanced: 1 });
    const scrim = capture({ scrim: true });
    const oldScrim = capture({ legacy: true, scrim: true });
    const rectangular = capture({ round: false });
    const depthSweep = Array.from({ length: 91 }, (_, i) => capture({ depthZ: 7.9 + i * 0.025 }).center[0]);
    const sweep = Array.from({ length: 21 }, (_, i) => capture({
      position: [0, 6.1 + i * 0.02, 0], look: [0, 1, 0],
    }).center[0]);
    coverage.dispose();
    const released = !sourceMaterial.uniforms.uSfBeamShape && !batchMaterial.uniforms.uSfBeamShape;
    const reopened = capture();
    return {
      side: side.center, axial: axial.center, axialLegacy: axialLegacy.center, dry: dry.center,
      inside: inside.center, clip: clip.center, blocked: blocked.center, sweep,
      sideChange: redDiff(side, legacySide), batchError: redDiff(side, instanced),
      prismChange: redDiff(side, prism), prismBatchError: redDiff(prism, instancedPrism),
      crossingError: redDiff(instanced, crossings), crossingGreen: crossings.center[1], secondGreen: secondOnly.center[1],
      blockedCenterError: Math.abs(blocked.center[0] - oldBlocked.center[0]), directError: redDiff(direct, oldDirect),
      batchKeyStable: beforeHook === afterHook,
      disabledAfterPass, reopenedError: redDiff(side, reopened),
      scrimError: redDiff(scrim, oldScrim), rectangularError: redDiff(rectangular, legacySide),
      zoomBatchError: redDiff(zoom, zoomBatch), zoomChange: redDiff(zoom, side), depthSweep,
      draws: [side.calls, instanced.calls, crossings.calls, legacySide.calls],
      released,
    };
  } finally {
    disableDepthFxUniforms();
    coverage.dispose();
    sourceGeometry.dispose();
    batchGeometry.dispose();
    sourceMaterial.dispose();
    batchMaterial.dispose();
    occluder.geometry.dispose();
    occluder.material.dispose();
    goboTexture?.dispose();
    depth.dispose();
    target.dispose();
    renderer.dispose();
  }
}
