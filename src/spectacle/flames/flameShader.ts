import * as THREE from 'three';
import {
  createEmitterBaseUniforms,
  EMITTER_BASE_PARS_GLSL,
  EMITTER_FADE_BLOCK_GLSL,
} from '../core/emitterDepthHook';

/**
 * Wave F2 stage-flame shaders (lazy chunk). Closed-form volumetric plume: camera-facing stacked slices around the
 * nozzle axis, domain-warped 3-octave value noise sampled from the shared 512² atlas, an analytic tapered plume mask
 * and a blackbody ramp. Broad luminance flicker (`uFlicker`, CPU-side `<= 2.5 Hz`) and the governed room gain
 * (`uRoomGain`, `FL5`) scale every output; blackout writes exactly 0. VIRTUAL PREVIEW ONLY — not an ignition system.
 */

export const FLAME_PALETTES = ['natural', 'warm', 'blue', 'green'] as const;
export const FLAME_SLICES_DESKTOP = 12;
export const FLAME_SLICES_XR = 4;
/** Summed slice density is identical for both pools (12 × 0.25 = 4 × 0.75 = 3). */
export const FLAME_SLICE_DENSITY = 3;
/** Closed-form burst rise / release (s): `h(τ) = H·smoothstep(0, 0.12, τ)·(1 − smoothstep(dur, dur + 0.35, τ))`. */
export const FLAME_RISE_S = 0.12;
export const FLAME_RELEASE_S = 0.35;
/** Broad luminance flicker ceiling (Hz) — strictly below the 3 Hz photosensitivity limit. */
export const FLAME_FLICKER_MAX_HZ = 2.5;
export const FLAME_FLICKER_HZ = 2.2;
export const FLAME_DECAL_RADIUS_PER_HEIGHT = 0.6;
export const FLAME_DECAL_CEILING = 0.65;

/**
 * Closed-form burst height envelope (`τ`, `dur` in seconds). `dur === Infinity` (a run with no closing zero key) holds
 * full height — the release term clamps to 0 — until `resolveActivePrograms` ends the program.
 */
export function flameBurstEnvelope(tauSec: number, durSec: number): number {
  if (!(tauSec >= 0) || Number.isNaN(durSec) || durSec <= 0) return 0;
  const rise = Math.min(1, tauSec / FLAME_RISE_S);
  const up = rise * rise * (3 - 2 * rise);
  const r = Math.min(1, Math.max(0, (tauSec - durSec) / FLAME_RELEASE_S));
  return up * (1 - r * r * (3 - 2 * r));
}

/** Broad luminance flicker multiplier at show time `sec` (`0.9..1.0`, `FLAME_FLICKER_HZ <= 2.5 Hz`). */
export function flameFlicker(sec: number, seed = 0): number {
  return 0.95 + 0.05 * Math.sin(2 * Math.PI * FLAME_FLICKER_HZ * sec + seed);
}

const PLUME_VERTEX = /* glsl */ `
attribute float aSliceFrac;
attribute float aSliceWeight;
attribute vec4 iBase;
attribute vec4 iAxis;
attribute vec4 iState;
varying vec2 vUv;
varying vec3 vWorld;
varying vec4 vState;
varying float vSeed;
varying float vSlice;
varying float vWeight;
void main() {
  vState = iState;
  vSeed = iBase.w;
  vSlice = aSliceFrac;
  vWeight = aSliceWeight;
  vUv = position.xy;
  vWorld = iBase.xyz;
  float h = iState.x;
  if (h < 0.02 || iState.y < 0.001) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec3 axis = normalize(iAxis.xyz);
  vec3 right = cross(axis, cameraPosition - iBase.xyz);
  float rl = length(right);
  right = rl > 1e-4 ? right / rl : vec3(1.0, 0.0, 0.0);
  vec3 depthDir = cross(right, axis);
  float halfW = max(iAxis.w * 2.4, h * 0.26);
  vec3 p = iBase.xyz + axis * (position.y * h) + right * (position.x * halfW) + depthDir * ((aSliceFrac - 0.5) * halfW * 0.9);
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const PLUME_FRAGMENT = /* glsl */ `
${EMITTER_BASE_PARS_GLSL}
uniform sampler2D uNoise;
uniform float uAnimSec;
uniform float uRoomGain;
uniform float uFlicker;
uniform float uExposure;
varying vec2 vUv;
varying vec3 vWorld;
varying vec4 vState;
varying float vSeed;
varying float vSlice;
varying float vWeight;
vec3 sfBlackbody(float kelvin) {
  float t = clamp(kelvin, 800.0, 6600.0) / 100.0;
  float g = clamp(0.39008157876901960784 * log(t) - 0.63184144378862745098, 0.0, 1.0);
  float b = t <= 19.0 ? 0.0 : clamp(0.54320678911019607843 * log(t - 10.0) - 1.19625408914, 0.0, 1.0);
  return pow(vec3(1.0, g, b), vec3(2.2));
}
vec3 sfFlameColor(float heat, float kelvin, float palette) {
  vec3 tip = sfBlackbody(kelvin * 0.62) * vec3(1.0, 0.55, 0.35);
  vec3 c = mix(tip, sfBlackbody(kelvin * 1.35), heat);
  if (palette > 2.5) c = mix(vec3(0.04, 0.5, 0.1), vec3(0.55, 1.0, 0.45), heat);
  else if (palette > 1.5) c = mix(mix(tip, vec3(0.05, 0.12, 0.85), 0.75), vec3(0.55, 0.75, 1.0), heat);
  else if (palette > 0.5) c = mix(vec3(0.9, 0.12, 0.02), vec3(1.0, 0.62, 0.18), heat);
  return c;
}
void main() {
  float sfPlaneDist = vWorld.y - uSfEmitterPlaneY;
  ${EMITTER_FADE_BLOCK_GLSL}
  float x = vUv.x;
  float y = vUv.y;
  float t = uAnimSec;
  vec2 q = vec2(x * 0.32 + vSeed + vSlice * 0.21, y * 0.85 - t * 0.67);
  vec2 warp = vec2(texture2D(uNoise, q * 0.5 + vec2(0.37, 0.11)).g, texture2D(uNoise, q * 0.5 + vec2(0.71, 0.13)).r) - 0.5;
  vec2 w = q + warp * 0.55;
  float n1 = texture2D(uNoise, w).r;
  float n2 = texture2D(uNoise, w * 2.03 + vec2(0.17, 0.29)).r;
  float n3 = texture2D(uNoise, w * 4.07 + vec2(0.43, 0.61)).r;
  float turb = n1 * 0.55 + n2 * 0.3 + n3 * 0.15;
  float halfWidth = 0.18 + 0.62 * sqrt(clamp(y, 0.0, 1.0)) * (1.0 - 0.72 * y);
  float edge = abs(x + (turb - 0.5) * 0.55 * y) / max(halfWidth, 1e-3);
  float body = 1.0 - smoothstep(0.45, 1.0, edge);
  float tip = 1.0 - smoothstep(0.55 - 0.3 * (turb - 0.5), 1.0, y + (turb - 0.5) * 0.3);
  float density = body * tip * smoothstep(0.0, 0.035, y) * (0.45 + 1.1 * turb);
  float heat = clamp((1.0 - edge) * (1.0 - 0.7 * y) + (turb - 0.5) * 0.35, 0.0, 1.0);
  vec3 col = sfFlameColor(heat, vState.z, vState.w);
  float a = clamp(density * vState.y * vWeight * uRoomGain * uFlicker * sfEmitterSoft, 0.0, 1.0);
  gl_FragColor = vec4(col * uExposure, a);
}
`;

const DECAL_VERTEX = /* glsl */ `
attribute vec4 iDecal;
attribute vec4 iDecalColor;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vUv = position.xy;
  vColor = iDecalColor;
  if (iDecal.w < 0.01 || iDecalColor.w < 0.001) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec3 p = iDecal.xyz + vec3(position.x * iDecal.w, 0.02, position.y * iDecal.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const DECAL_FRAGMENT = /* glsl */ `
uniform float uRoomGain;
uniform float uFlicker;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  float r = length(vUv);
  float glow = exp(-r * r * 3.5) * (1.0 - smoothstep(0.85, 1.0, r));
  float a = min(${FLAME_DECAL_CEILING.toFixed(2)}, glow * vColor.w * uRoomGain * uFlicker);
  gl_FragColor = vec4(vColor.rgb, a);
}
`;

export interface FlamePlumeUniforms {
  [name: string]: THREE.IUniform;
  uNoise: THREE.IUniform<THREE.Texture | null>;
  uAnimSec: THREE.IUniform<number>;
  uRoomGain: THREE.IUniform<number>;
  uFlicker: THREE.IUniform<number>;
  uExposure: THREE.IUniform<number>;
  uSfDepthFxOn: THREE.IUniform<number>;
  uSfEmitterPlaneY: THREE.IUniform<number>;
}

/** Volumetric plume material (`emitter` depth-FX kind; additive, no depth write, double-sided, single pass). */
export function createFlamePlumeMaterial(noise: THREE.Texture | null, planeY = 0): THREE.ShaderMaterial {
  const uniforms: FlamePlumeUniforms = {
    uNoise: { value: noise },
    uAnimSec: { value: 0 },
    uRoomGain: { value: 0 },
    uFlicker: { value: 1 },
    uExposure: { value: 1.6 },
    ...createEmitterBaseUniforms(planeY),
  };
  const material = new THREE.ShaderMaterial({
    name: 'stageforge-flame-plume',
    uniforms,
    vertexShader: PLUME_VERTEX,
    fragmentShader: PLUME_FRAGMENT,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
  material.userData.sfDepthFxKind = 'emitter';
  return material;
}

/** Additive floor-decal glow (desktop only; radius `0.6 × height`, exposure-safe alpha ceiling). */
export function createFlameDecalMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'stageforge-flame-decal',
    uniforms: { uRoomGain: { value: 0 }, uFlicker: { value: 1 } },
    vertexShader: DECAL_VERTEX,
    fragmentShader: DECAL_FRAGMENT,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** `slices` camera-facing quads per instance (`2 × slices` triangles per nozzle). */
export function createFlamePlumeGeometry(slices: number, maxInstances: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const pos = new Float32Array(slices * 12);
  const frac = new Float32Array(slices * 4);
  const weight = new Float32Array(slices * 4);
  const index: number[] = [];
  for (let k = 0; k < slices; k++) {
    const f = slices > 1 ? k / (slices - 1) : 0.5;
    const corners = [[-1, 0], [1, 0], [1, 1], [-1, 1]];
    corners.forEach(([x, y], c) => {
      pos.set([x, y, 0], (k * 4 + c) * 3);
      frac[k * 4 + c] = f;
      weight[k * 4 + c] = FLAME_SLICE_DENSITY / slices;
    });
    const b = k * 4;
    index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSliceFrac', new THREE.BufferAttribute(frac, 1));
  geometry.setAttribute('aSliceWeight', new THREE.BufferAttribute(weight, 1));
  geometry.setIndex(index);
  for (const name of ['iBase', 'iAxis', 'iState']) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(maxInstances * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
  }
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geometry;
}

/** One floor quad per instance (`2` triangles per nozzle). */
export function createFlameDecalGeometry(maxInstances: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  for (const name of ['iDecal', 'iDecalColor']) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(maxInstances * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
  }
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geometry;
}
