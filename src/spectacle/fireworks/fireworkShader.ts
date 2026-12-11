import * as THREE from 'three';
import { BROCADE_GLITTER_HZ, CROSSETTE_SPLIT_S, FIREWORK_FAMILY_PROFILES, FIREWORK_GRAVITY_MPS2 } from './effectLibrary';

/**
 * Wave F3 closed-form firework shaders (lazy chunk). Three additive, depth-tested (hard depth only — no soft-depth
 * cost for the distant sky), no-depth-write, double-sided, single-pass `ShaderMaterial`s:
 *  - shell heads / sky-flash halos (CPU-positioned, `<= 128` quads),
 *  - velocity-stretched trails (`<= 4,096` quads) and
 *  - burst stars (`<= 24,576` quads) evaluating the analytic drag trajectory `p(τ)`, crossette children from the
 *    parent's analytic split state, brocade glitter `hash(id, floor(τ · 30))`, and a projected pixel-size clamp that
 *    bounds overdraw.
 * Per-shell parameters live in ONE `4 × 1024` RGBA32F shell table (64 KiB, no render target). Every instance is
 * 48 B (`iA`, `iB`, `iC`). Star brightness follows `uGain = master · max(minVisible, roomGain)` AFTER the 50 ms ignition
 * ramp, which itself follows `uIgnGain = master · roomGain` (`M1`), so geometry stays visible while the governor dims
 * the sky flash yet dense ignitions are governed; halos follow `uHaloGain = master · roomGain` (`FL5`). Blackout
 * zeroes both and hides the group (`FL4`). VIRTUAL PREVIEW ONLY.
 */

export const FIREWORK_INSTANCE_BYTES = 48;
export const SHELL_TABLE_WIDTH = 4;
/** Stars stay at least this bright while the room governor limits the sky flash. */
export const STAR_MIN_VISIBLE = 0.4;
export const STAR_PX_MIN = 1.5;
export const STAR_PX_MAX = 6;
export const HEAD_PX_MAX = 220;
/** `M1`: star ignition ramp length (s) — the shader's `sfEnvelope` ramps `min(1, τ / 0.05)`. */
export const STAR_IGNITION_S = 0.05;
/** Default exposure of the firework sprites. */
export const FIREWORK_EXPOSURE = 1.6;
/**
 * `M1`: frame-average linear light of ONE fully lit star at the 6 px clamp on a 1280 × 720 reference frame
 * (`π · 3² px · exposure / 921,600 px`) — the per-star weight of the ignition term on the `'fireworks'` channel.
 */
export const STAR_FRAME_LUMA = (Math.PI * (STAR_PX_MAX / 2) ** 2 * FIREWORK_EXPOSURE) / (1280 * 720);

const FAM = (name: keyof typeof FIREWORK_FAMILY_PROFILES) => FIREWORK_FAMILY_PROFILES[name].code.toFixed(1);
const F = (v: number) => v.toFixed(4);

const COMMON_GLSL = /* glsl */ `
uniform highp sampler2D uShells;
uniform vec2 uViewport;
uniform float uPxMin;
uniform float uPxMax;
uniform float uGain;
uniform float uIgnGain;
const float SF_G = ${F(FIREWORK_GRAVITY_MPS2)};
const float SF_SPLIT = ${F(CROSSETTE_SPLIT_S)};
vec3 sfDrag(vec3 p0, vec3 v0, float k, float t) {
  float e = 1.0 - exp(-k * t);
  return p0 + v0 / k * e + vec3(0.0, -SF_G * (t / k - e / (k * k)), 0.0);
}
float sfEnvelope(float fam, float tau, float life) {
  if (tau < 0.0 || life <= 0.0 || tau >= life) return 0.0;
  float fadeStart = abs(fam - ${FAM('willow')}) < 0.5 ? 0.45 : 0.7;
  float t = tau / life;
  float ign = min(1.0, tau / 0.05);
  float f = clamp((t - fadeStart) / (1.0 - fadeStart), 0.0, 1.0);
  return ign * (1.0 - f * f * (3.0 - 2.0 * f));
}
float sfHash01(uint a, uint b) {
  uint h = ((a ^ 0x9e3779b9u) * 0x85ebca6bu) ^ ((b + 0x632be5abu) * 0xc2b2ae35u);
  h ^= h >> 15u; h *= 0x2c1b3c6du; h ^= h >> 12u; h *= 0x297a2d39u; h ^= h >> 15u;
  return float(h) / 4294967296.0;
}
/** Star alpha at shell age 'tau' for role (0 star, 1 crossette parent, 2 crossette child); writes the trajectory age. */
float sfStarAlpha(float fam, float role, float tau, float life, float seed01, out float age) {
  age = tau;
  float a;
  if (role > 1.5) {
    age = tau - SF_SPLIT;
    a = age >= 0.0 ? sfEnvelope(0.0, age, max(0.05, life - SF_SPLIT)) : 0.0;
  } else if (role > 0.5) {
    a = tau < SF_SPLIT ? sfEnvelope(0.0, tau, life) : 0.0;
  } else {
    a = sfEnvelope(fam, tau, life);
  }
  if (abs(fam - ${FAM('brocade')}) < 0.5) {
    a *= 0.4 + 1.2 * sfHash01(uint(floor(seed01 * 16777216.0)), uint(floor(max(0.0, tau) * ${F(BROCADE_GLITTER_HZ)})));
  }
  return a;
}
// M1: governed gain at trajectory age 'age' (ignition ramp x roomGain, then blend to the visibility floor).
float sfGain(float age) {
  return mix(uIgnGain, uGain, clamp((age - 0.05) / 0.2, 0.0, 1.0));
}
float sfProjectedPx(float worldSize, float viewDepth) {
  return worldSize * 0.5 * projectionMatrix[1][1] * 0.5 * uViewport.y / max(1e-3, viewDepth);
}
`;

const CULL = 'gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return;';

const STAR_VERTEX = /* glsl */ `
${COMMON_GLSL}
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iC;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vAlpha = 0.0;
  vColor = vec3(0.0);
  if (iA.x < -0.5) { ${CULL} }
  int slot = int(iA.x + 0.5);
  vec4 t1 = texelFetch(uShells, ivec2(1, slot), 0);
  if (abs(t1.w - iA.w) > 0.5) { ${CULL} }
  vec4 t0 = texelFetch(uShells, ivec2(0, slot), 0);
  vec4 t2 = texelFetch(uShells, ivec2(2, slot), 0);
  float age;
  float alpha = sfStarAlpha(t1.z, iA.z, t0.w, t1.y * iC.w, iB.w, age);
  if (alpha <= 0.001) { ${CULL} }
  vec3 p = sfDrag(t0.xyz + iC.xyz, iB.xyz, t1.x, max(age, 0.0));
  vColor = mix(vec3(1.0, 0.95, 0.85), t2.rgb, smoothstep(0.0, 0.25, age));
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  vec4 clip = projectionMatrix * view;
  float px = sfProjectedPx(t2.w * (0.8 + 0.4 * iB.w), -view.z);
  float pc = clamp(px, uPxMin, uPxMax);
  alpha *= min(1.0, (px * px) / (pc * pc)) * sfGain(age);
  clip.xy += position.xy * pc * 2.0 / uViewport * clip.w;
  gl_Position = clip;
  vAlpha = alpha;
}
`;

const TRAIL_VERTEX = /* glsl */ `
${COMMON_GLSL}
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iC;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vAlpha = 0.0;
  vColor = vec3(0.0);
  if (iA.x < -0.5) { ${CULL} }
  int slot = int(iA.x + 0.5);
  vec4 t1 = texelFetch(uShells, ivec2(1, slot), 0);
  if (abs(t1.w - iA.w) > 0.5) { ${CULL} }
  vec4 t0 = texelFetch(uShells, ivec2(0, slot), 0);
  vec4 t2 = texelFetch(uShells, ivec2(2, slot), 0);
  vec4 t3 = texelFetch(uShells, ivec2(3, slot), 0);
  vec3 pa;
  vec3 pb;
  float alpha;
  if (iA.z > 2.5) {
    // Comet tail sample j: a segment of the rising head's own drag trajectory, fading after burn-out.
    float lift = t3.z;
    float seg = t3.y;
    float ta = t0.w - iC.x * seg;
    if (ta < 0.0) { ${CULL} }
    float tb = max(0.0, ta - seg);
    pa = sfDrag(t0.xyz, iB.xyz, t3.x, min(ta, lift));
    pb = sfDrag(t0.xyz, iB.xyz, t3.x, min(tb, lift));
    alpha = (1.0 - iC.x / 24.0) * (1.0 - smoothstep(lift, lift + t1.y, t0.w)) * 0.9 * uGain;
  } else {
    float age;
    alpha = sfStarAlpha(t1.z, iA.z, t0.w, t1.y * iC.w, iB.w, age) * 0.6;
    if (age < 0.0) { ${CULL} }
    alpha *= sfGain(age);
    vec3 base = t0.xyz + iC.xyz;
    pa = sfDrag(base, iB.xyz, t1.x, age);
    pb = sfDrag(base, iB.xyz, t1.x, max(0.0, age - t3.y));
  }
  if (alpha <= 0.001) { ${CULL} }
  vColor = mix(vec3(1.0, 0.85, 0.6), t2.rgb, 0.65);
  vec4 va = modelViewMatrix * vec4(pa, 1.0);
  vec4 ca = projectionMatrix * va;
  vec4 cb = projectionMatrix * (modelViewMatrix * vec4(pb, 1.0));
  if (ca.w <= 1e-4 || cb.w <= 1e-4) { ${CULL} }
  vec2 d = (ca.xy / ca.w - cb.xy / cb.w) * uViewport;
  float len = length(d);
  vec2 dir = len > 1e-3 ? d / len : vec2(0.0, 1.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float wpx = clamp(sfProjectedPx(t2.w * 0.7, -va.z), uPxMin * 0.6, uPxMax * 0.5);
  vec4 c = position.y > 0.0 ? ca : cb;
  c.xy += (perp * position.x * wpx + dir * position.y * wpx) * 2.0 / uViewport * c.w;
  gl_Position = c;
  vAlpha = alpha;
}
`;

const HEAD_VERTEX = /* glsl */ `
uniform vec2 uViewport;
uniform float uPxMin;
uniform float uPxMax;
uniform float uStarGain;
uniform float uHaloGain;
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iC;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUv;
varying float vKind;
void main() {
  vUv = position.xy;
  vKind = iC.w;
  vColor = iB.rgb;
  float gain = iC.w > 0.5 ? uHaloGain : uStarGain;
  vAlpha = iB.w * gain;
  if (iA.w <= 0.0 || vAlpha <= 0.0005) { ${CULL} }
  vec4 view = modelViewMatrix * vec4(iA.xyz, 1.0);
  vec4 clip = projectionMatrix * view;
  float px = iA.w * 0.5 * projectionMatrix[1][1] * 0.5 * uViewport.y / max(1e-3, -view.z);
  float pc = clamp(px, uPxMin, uPxMax);
  vAlpha *= min(1.0, (px * px) / (pc * pc));
  vec2 offset = position.xy * pc;
  if (iC.w < 0.5) {
    // Rising head: stretch along the projected velocity (a short spark tail).
    vec4 cv = projectionMatrix * (modelViewMatrix * vec4(iA.xyz - iC.xyz * 0.06, 1.0));
    vec2 d = cv.w > 1e-4 ? (clip.xy / clip.w - cv.xy / cv.w) * uViewport : vec2(0.0);
    float len = length(d);
    if (len > 1e-3) {
      vec2 dir = d / len;
      vec2 perp = vec2(-dir.y, dir.x);
      offset = perp * position.x * pc + dir * (position.y < 0.0 ? -len - pc : pc);
    }
  }
  clip.xy += offset * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}
`;

const SPRITE_FRAGMENT = /* glsl */ `
uniform float uExposure;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUv;
void main() {
  float d = length(vUv);
  float a = exp(-d * d * 3.0) * (1.0 - smoothstep(0.85, 1.0, d)) * vAlpha;
  if (a <= 0.0005) discard;
  gl_FragColor = vec4(vColor * uExposure, clamp(a, 0.0, 1.0));
}
`;

const TRAIL_FRAGMENT = /* glsl */ `
uniform float uExposure;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUv;
void main() {
  float across = 1.0 - smoothstep(0.35, 1.0, abs(vUv.x));
  float along = 0.25 + 0.75 * clamp(vUv.y * 0.5 + 0.5, 0.0, 1.0);
  float a = across * along * vAlpha;
  if (a <= 0.0005) discard;
  gl_FragColor = vec4(vColor * uExposure, clamp(a, 0.0, 1.0));
}
`;

const HEAD_FRAGMENT = /* glsl */ `
uniform float uExposure;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUv;
varying float vKind;
void main() {
  float d = length(vUv);
  float core = vKind > 0.5 ? exp(-d * d * 2.2) * 0.55 : exp(-d * d * 3.0);
  float a = core * (1.0 - smoothstep(0.85, 1.0, d)) * vAlpha;
  if (a <= 0.0005) discard;
  gl_FragColor = vec4(vColor * uExposure, clamp(a, 0.0, 1.0));
}
`;

function baseMaterial(name: string, vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name,
    uniforms,
    vertexShader,
    fragmentShader,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
}

export interface FireworkSharedUniforms {
  uShells: THREE.IUniform<THREE.DataTexture | null>;
  uViewport: THREE.IUniform<THREE.Vector2>;
  uExposure: THREE.IUniform<number>;
}

/** Shared uniform objects (one viewport / exposure / shell table for every firework program). */
export function createFireworkSharedUniforms(shells: THREE.DataTexture): FireworkSharedUniforms {
  return { uShells: { value: shells }, uViewport: { value: new THREE.Vector2(1280, 720) }, uExposure: { value: FIREWORK_EXPOSURE } };
}

export function createStarMaterial(shared: FireworkSharedUniforms): THREE.ShaderMaterial {
  return baseMaterial('stageforge-firework-stars', STAR_VERTEX, SPRITE_FRAGMENT, {
    ...shared, uPxMin: { value: STAR_PX_MIN }, uPxMax: { value: STAR_PX_MAX }, uGain: { value: 0 }, uIgnGain: { value: 0 },
  });
}

export function createTrailMaterial(shared: FireworkSharedUniforms): THREE.ShaderMaterial {
  return baseMaterial('stageforge-firework-trails', TRAIL_VERTEX, TRAIL_FRAGMENT, {
    ...shared, uPxMin: { value: STAR_PX_MIN }, uPxMax: { value: STAR_PX_MAX }, uGain: { value: 0 }, uIgnGain: { value: 0 },
  });
}

export function createHeadMaterial(shared: FireworkSharedUniforms): THREE.ShaderMaterial {
  return baseMaterial('stageforge-firework-heads', HEAD_VERTEX, HEAD_FRAGMENT, {
    uViewport: shared.uViewport, uExposure: shared.uExposure,
    uPxMin: { value: STAR_PX_MIN }, uPxMax: { value: HEAD_PX_MAX }, uStarGain: { value: 0 }, uHaloGain: { value: 0 },
  });
}

/** The `4 × rows` RGBA32F shell parameter table (nearest, no mipmaps; read with `texelFetch`). */
export function createShellTable(rows: number): { texture: THREE.DataTexture; data: Float32Array } {
  const data = new Float32Array(SHELL_TABLE_WIDTH * rows * 4);
  for (let r = 0; r < rows; r++) data[(r * SHELL_TABLE_WIDTH + 1) * 4 + 3] = -1; // no key: every row starts invalid
  const texture = new THREE.DataTexture(data, SHELL_TABLE_WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);
  texture.name = 'stageforge-firework-shells';
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, data };
}

/** Shared unit quad (`[-1, 1]²`, 2 triangles) + three 4-float instance attributes (48 B / instance). */
export function createFireworkQuadGeometry(maxInstances: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  for (const name of ['iA', 'iB', 'iC']) {
    const array = new Float32Array(maxInstances * 4);
    if (name === 'iA') for (let i = 0; i < maxInstances; i++) array[i * 4] = -1;
    const attr = new THREE.InstancedBufferAttribute(array, 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
  }
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geometry;
}
