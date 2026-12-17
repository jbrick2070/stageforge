import * as THREE from 'three';
import { measureDepthAndOverlap } from './depth-overlap-scene.mjs';
import { BEAM_INTERVAL_GLSL } from '../../src/engine/beamIntervalGlsl.ts';
import { attachBeamFieldProfileHook, volumetricBeamProxy } from '../../src/engine/beamProxy.ts';
import { BeamVolumeCoverage } from '../../src/engine/beamVolume.ts';
import { attachDepthFxHook, disableDepthFxUniforms, updateDepthFxUniforms } from '../../src/engine/depthAwareFx.ts';
import { createGoboTextures, evaluateGoboPatternCpu } from '../../src/engine/goboAtlas.ts';
import { CinematicPostPipeline } from '../../src/engine/cinematicPipeline.ts';
import { DEFAULT_RENDER_SETTINGS } from '../../src/engine/renderSettings.ts';
import { BEAM_VOLUME_HOOK_ID, cloneMaterialWithHooks, hasShaderHook } from '../../src/engine/shaderHookRegistry.ts';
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

/** Runs sfUniformBeamScatter(d, L) and sfSegmentedBeamScatter(vec3(d), L / 3) on the GPU for each { density, length } case. */
export function sampleSegmented(cases) {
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
  uniform vec2 hazeAndLength;
  out vec4 result;
  ${BEAM_INTERVAL_GLSL}
  void main() {
    float uniformValue = sfUniformBeamScatter(hazeAndLength.x, hazeAndLength.y);
    float segmented = sfSegmentedBeamScatter(vec3(hazeAndLength.x), hazeAndLength.y / 3.0);
    result = vec4(uniformValue, segmented, 0.0, 1.0);
  }`));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const location = gl.getUniformLocation(program, 'hazeAndLength');
  const target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  const buffer = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA32F, 1, 1);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, buffer);
  gl.viewport(0, 0, 1, 1);
  const results = new Float32Array(4);
  try {
    return cases.map(({ density, length }) => {
      gl.uniform2f(location, density, length);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, results);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL2 segmented scatter sample failed');
      return [results[0], results[1]];
    });
  } finally {
    gl.getExtension('WEBGL_lose_context').loseContext();
  }
}

const SIZE = 96;
const lens = 0.25;

// An independent ray/cylinder and bilinear atlas reference for the concentric-ring view.
function ringReference(camera, x, y, steps, mode) {
  const ray = new THREE.Vector3(2 * (x + 0.5) / SIZE - 1, 2 * (y + 0.5) / SIZE - 1, 0)
    .unproject(camera).sub(camera.position).normalize();
  const a = ray.x ** 2 + ray.z ** 2;
  const b = camera.position.z * ray.z;
  const root = Math.sqrt(b ** 2 - a * (camera.position.z ** 2 - Math.cos(Math.PI / 20) ** 2));
  const mid = -b / a;
  const half = root / a;
  const fract = n => n - Math.floor(n);
  const jitter = fract(52.9829189 * fract((x + 0.5 + 17.31) * 0.06711056 + (y + 0.5 + 43.17) * 0.00583715));
  const size = mode === 'array' ? 128 : 112;
  const sample = distance => {
    const px = ray.x * distance;
    const pz = camera.position.z + ray.z * distance;
    const c = Math.cos(0.25), s = Math.sin(0.25);
    const tx = (0.5 + 0.5 * (px * c + pz * s)) * size - 0.5;
    const ty = (0.5 + 0.5 * (-px * s + pz * c)) * size - 0.5;
    let transmission = 0;
    for (let j = 0; j <= 1; j++) {
      for (let i = 0; i <= 1; i++) {
        const u = 2 * (Math.floor(tx) + i + 0.5) / size - 1;
        const v = 2 * (Math.floor(ty) + j + 0.5) / size - 1;
        transmission += Math.round(255 * evaluateGoboPatternCpu(7, u, v)) / 255
          * (i ? fract(tx) : 1 - fract(tx)) * (j ? fract(ty) : 1 - fract(ty));
      }
    }
    const edge = THREE.MathUtils.smoothstep(Math.hypot(px, pz), 0.92, 1);
    return transmission * (1 - edge);
  };
  let mean = 0;
  for (let i = 0; i < steps; i++) mean += sample(mid + half * (2 * (i + jitter) / steps - 1)) / steps;
  return { multiple: 0.14 + 0.96 * mean, midpoint: 0.14 + 0.96 * sample(mid) };
}

function ringImage(pixels) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const red = pixels[((SIZE - 1 - y) * SIZE + x) * 4];
      image.data[i] = image.data[i + 1] = image.data[i + 2] = 255 * Math.sqrt(Math.max(0, red) * 4);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL().split(',')[1];
}

export async function renderShafts(goboMode, check = 'optics') {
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
  const sideRing = typeof check === 'number';
  const hung = check === 'hung';
  const sourceGeometry = new THREE.CylinderGeometry(sideRing ? 1 : hung ? 0.6 : 2, sideRing ? 1 : hung ? 2 : 0.6, 6, 20, 1, true)
    .translate(0, hung ? -(3 + lens) : 3 + lens, 0);
  for (let i = 0; !hung && i < sourceGeometry.attributes.uv.count; i++) {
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
    if (check === 2) sourceMaterial.defines.GOBO_LOW_TIER = 1;
    sourceMaterial.uniforms[array ? 'uGoboArray' : 'uGoboAtlas'] = { value: goboTexture.texture };
    sourceMaterial.uniforms.uGoboAverages = { value: goboTexture.layerAverages };
  }
  sourceMaterial.userData.roundBeamVolume = true;
  attachBeamFieldProfileHook(sourceMaterial);
  const batchMaterial = volumetricBeamProxy.createMaterial(sourceMaterial);
  const beam = new THREE.Mesh(sourceGeometry, sourceMaterial);
  if (!sideRing) beam.scale.set(0.85, 1, 1.25);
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
    sourceMaterial.uniforms.uGobo.value.set(gobo ? (sideRing ? 7 : 4) : 0, 0.25, 0, gobo ? 1 : 0);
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
    else coverage.render(scene, [multiMaterialFx, instanced ? batch : beam], render);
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

  const prepareCoverage = () => {
    renderer.setRenderTarget(target);
    return coverage.prepare(scene, [multiMaterialFx, beam, batch], group => renderer.compileAsync(group, camera, scene));
  };

  const redDiff = (a, b) => {
    let max = 0;
    for (let i = 0; i < a.pixels.length; i += 4) max = Math.max(max, Math.abs(a.pixels[i] - b.pixels[i]));
    return max;
  };
  try {
    if (check === 'depth') return await measureDepthAndOverlap(renderer, scene, beam, batch, occluder);
    if (check === 'precompile') {
      return await checkPrecompile(renderer, scene, camera, beam, batch, occluder);
    }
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
        const firstSectionHook = pipeline.beamVolume.variants.size > 0;
        captureSection(false, true);
        await pipeline.beamVolume.pending;
        captureSection(false, true);
        const normalVariant = pipeline.beamVolume.variants.get(beam);
        const normalHook = normalVariant?.ready && pipeline.beamVolume.covers.size > 0;
        const after = captureSection(true, true);
        const legacy = captureSection(true, false);
        return { firstSectionHook, normalHook, before: before.center, after: after.center,
          initialError: redDiff(before, legacy), returnError: redDiff(after, legacy),
          geometryRestored: beam.geometry === sourceGeometry && beam.material === sourceMaterial,
          shapeDisabled: normalVariant.material.uniforms.uSfBeamShape.value.w === 0 };
      } finally {
        renderer.clippingPlanes = [];
        pipeline.dispose();
      }
    }
    await prepareCoverage();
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
        beam.visible = batch.visible = true;
        await prepareCoverage();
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
      const fixture = new THREE.Group();
      const head = new THREE.Group();
      fixture.add(head);
      head.add(beam);
      scene.add(fixture);
      capture();
      const allocated = coverage.covers.size;
      scene.remove(batch);
      scene.remove(fixture);
      const staleObjects = [batch, beam];
      let detachedWasSwapped = false;
      coverage.render(scene, staleObjects, () => {
        detachedWasSwapped = batch.geometry !== batchGeometry || beam.geometry !== sourceGeometry;
      });
      batchGeometry.dispose();
      batchMaterial.dispose();
      sourceGeometry.dispose();
      sourceMaterial.dispose();
      let staleCompile = false;
      await coverage.prepare(scene, staleObjects, async () => { staleCompile = true; });
      coverage.render(scene, staleObjects, () => {});
      return {
        allocated,
        beamStillParented: beam.parent === head,
        detachedWasSwapped,
        staleCompile,
        coversAfterStaleList: coverage.covers.size,
        hooksAfterStaleList: coverage.variants.size,
        disposedMaterialRehooked: [sourceMaterial, batchMaterial].some(material => hasShaderHook(material, BEAM_VOLUME_HOOK_ID)),
      };
    }
    if (sideRing) {
      const open = capture();
      const ring = capture({ gobo: true });
      const batchRing = capture({ gobo: true, instanced: 1 });
      const samples = [];
      for (const y of [35, 48, 60]) {
        for (let x = 42; x < 54; x++) {
          const i = (y * SIZE + x) * 4;
          samples.push({ x, y, observed: ring.pixels[i] / open.pixels[i], ...ringReference(camera, x, y, check, goboTexture.mode) });
        }
      }
      return { samples, batchError: redDiff(ring, batchRing), image: ringImage(ring.pixels) };
    }
    if (hung) {
      const pose = { position: [0, -3, 7], look: [0, -3, 0] };
      const single = capture(pose);
      const instanced = capture({ ...pose, instanced: 1 });
      return { lit: single.center[0], batchError: redDiff(single, instanced) };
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
    const disabledAfterPass = coverage.variants.get(beam).material.uniforms.uSfBeamShape.value.w === 0;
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
    const released = coverage.variants.size === 0 && !sourceMaterial.uniforms.uSfBeamShape && !batchMaterial.uniforms.uSfBeamShape;
    await prepareCoverage();
    const reopened = capture();
    return {
      side: side.center, axial: axial.center, axialLegacy: axialLegacy.center, dry: dry.center,
      inside: inside.center, clip: clip.center, blocked: blocked.center, oldBlocked: oldBlocked.center, sweep,
      sideChange: redDiff(side, legacySide), batchError: redDiff(side, instanced),
      prismChange: redDiff(side, prism), prismBatchError: redDiff(prism, instancedPrism),
      crossingError: redDiff(instanced, crossings), crossingGreen: crossings.center[1], secondGreen: secondOnly.center[1],
      directError: redDiff(direct, oldDirect),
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

async function checkPrecompile(renderer, scene, camera, beam, batch, occluder) {
  const pipeline = new CinematicPostPipeline(renderer, scene, camera, 1);
  const original = beam.material;
  const originalGeometry = beam.geometry;
  const nextGeometry = originalGeometry.clone();
  original.uniforms.uScrimNormalT.value.w = 0;
  const replacement = cloneMaterialWithHooks(original);
  occluder.visible = false;
  batch.count = 1;
  batch.material.uniforms.uScrimNormalT.value.w = 0;
  for (const attribute of volumetricBeamProxy.attributes) {
    attribute.write(original, batch.geometry.attributes[attribute.name].array, 0);
  }
  camera.position.set(0, 3, 7);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 3, 0);
  const settings = (depthFx, tier = 'high') => pipeline.applySettings(SIZE, SIZE, 1, { ...DEFAULT_RENDER_SETTINGS, bloom: 'off', aa: 'none' },
    tier, false, 0, { depthFx, contactAo: false, heroShadows: false });
  settings(true);

  const compile = renderer.compileAsync.bind(renderer);
  const warmed = new Map();
  let release;
  let hold;
  const pause = () => { hold = new Promise(resolve => { release = resolve; }); };
  const transitions = [];
  const submittedTargets = [];
  renderer.compileAsync = (group, cam, targetScene) => {
    if (group === scene) return compile(group, cam, targetScene);
    const start = performance.now();
    submittedTargets.push(renderer.getRenderTarget() !== null && targetScene === scene && cam.layers.mask === (1 << 30));
    const result = compile(group, cam, targetScene);
    const record = { submitMs: performance.now() - start };
    transitions.push(record);
    for (const mesh of group.children) warmed.set(mesh.material, renderer.properties.get(mesh.material).currentProgram.id);
    return result.then(() => {
      record.readyMs = performance.now() - start;
      return hold;
    });
  };
  let draws;
  let batchDraws;
  let liveGeometry = originalGeometry;
  const batchGeometry = batch.geometry;
  const batchMaterial = batch.material;
  beam.onAfterRender = (_renderer, _scene, _camera, geometry, material) => {
    if (hasShaderHook(material, BEAM_VOLUME_HOOK_ID)) {
      draws.push(warmed.get(material) === renderer.properties.get(material).currentProgram.id && geometry !== liveGeometry);
    } else {
      draws.push('legacy');
    }
  };
  batch.onAfterRender = (_renderer, _scene, _camera, geometry, material) => {
    batchDraws.push(hasShaderHook(material, BEAM_VOLUME_HOOK_ID)
      ? warmed.get(material) === renderer.properties.get(material).currentProgram.id && geometry !== batchGeometry
      : 'legacy');
  };
  const render = () => {
    draws = [];
    batchDraws = [];
    const start = performance.now();
    pipeline.render();
    return { draws, batchDraws, cpuMs: performance.now() - start };
  };

  try {
    const maxVaryings = renderer.capabilities.maxVaryings;
    renderer.capabilities.maxVaryings = 23;
    const low = render().draws;
    renderer.capabilities.maxVaryings = maxVaryings;
    settings(true, 'low');
    const lowTier = render().draws;
    settings(true);
    pipeline.camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.18, 220);
    pipeline.camera.position.copy(camera.position);
    pipeline.camera.lookAt(0, 3, 0);
    renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)];
    const orthoSection = render().draws;
    renderer.clippingPlanes = [];
    pipeline.camera = camera;
    renderer.xr.isPresenting = true;
    const xr = render().draws;
    renderer.xr.isPresenting = false;
    const gatedCompiles = transitions.length;

    pause();
    const batchVersionBefore = batchMaterial.version;
    const first = render();
    const pendingFrame = render();
    const waiting = pendingFrame.draws;
    release();
    await pipeline.beamVolume.pending;
    const activated = render();
    const steadyBatch = Array.from({ length: 12 }, () => render().batchDraws);
    const steadyCompiles = transitions.length;
    const batchVersionDelta = batchMaterial.version - batchVersionBefore;
    original.uniforms.uScrimNormalT.value.w = 0.4;
    const scrim = render().draws;
    original.uniforms.uScrimNormalT.value.w = 0;
    original.uniforms.uHaze.value = 0;
    const dry = render().draws;
    original.uniforms.uHaze.value = 0.8;
    const wet = render().draws;

    pause();
    beam.geometry = liveGeometry = nextGeometry;
    const changedGeometry = render().draws;
    // Change the material while the replacement geometry's variant is still in flight.
    beam.material = replacement;
    const changedMaterial = render().draws;
    release();
    await pipeline.beamVolume.pending;
    const nextPending = render().draws;
    await pipeline.beamVolume.pending;
    const nextActive = render().draws;
    const restored = beam.geometry === nextGeometry && beam.material === replacement;

    settings(false);
    const exited = render().draws;
    settings(true);
    const reentered = render().draws;
    await pipeline.beamVolume.pending;
    const reenabled = render().draws;
    return {
      gatedCompiles, low, lowTier, orthoSection, xr, first, waiting, activated, scrim, dry, wet, changedGeometry, changedMaterial,
      nextPending, nextActive, restored, exited, reentered, reenabled, submittedTargets, transitions,
      batchWaiting: pendingFrame.batchDraws, steadyBatch, steadyCompiles, batchVersionDelta,
    };
  } finally {
    beam.onAfterRender = () => {};
    batch.onAfterRender = () => {};
    renderer.xr.isPresenting = false;
    pipeline.dispose();
    nextGeometry.dispose();
    replacement.dispose();
  }
}
