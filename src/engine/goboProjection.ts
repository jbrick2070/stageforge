import * as THREE from 'three';

/**
 * Shared optical gobo projection contract for volumetric beams, floor/deck pools, and Sprint 4 scrims.
 *
 * Coordinate convention (identical across CPU oracle, beams, pools, and scrims):
 *  - Fixture origin `O`, unit forward axis `D`, orthonormal transverse basis `(X, Y)` (handedness matching `extractPrismFrame`).
 *  - For world point `P`, `delta = P - O`, axial distance `z = dot(delta, D)`.
 *  - Points behind the lens (`z <= 1e-4`) are rejected cleanly.
 *  - Pattern scale `patternRadius = max(1e-4, lensRadius + z * patternSlope)` is independent from
 *    outer support radius `cutoffRadius = max(patternRadius * 1.05, lensRadius + z * cutoffSlope)`.
 *  - Transverse coords are divided by `patternRadius * goboScale`, rotated by `-rotRad`, and mapped
 *    into `[0, 1]^2` (`0.5 + 0.5 * rotCoord`).
 *  - Outer beam support mask uses `rSupport = radialDist / cutoffRadius` with increasing-edge
 *    `1.0 - smoothstep(0.92, 1.0, rSupport)` — never reusing field-normalized pattern coordinates as
 *    a hard visibility boundary.
 */

export const GOBO_MAX_DEFOCUS_LOD = 3.8;
export const GOBO_PACKED_MAX_LOD = 4.0;
export const GOBO_PACKED_LOCAL_MIN = 0.0625; // 8px gutter / 128px tile
export const GOBO_PACKED_LOCAL_MAX = 0.9375; // (128 - 8) / 128

export interface GoboProjectionFrame {
  readonly origin: THREE.Vector3;
  readonly axis: THREE.Vector3;
  readonly basisX: THREE.Vector3;
  readonly basisY: THREE.Vector3;
  readonly lensRadius: number;
  readonly patternSlope: number;
  readonly cutoffSlope: number;
  readonly slot: number;
  readonly rotationRad: number;
  readonly goboScale?: number;
  readonly focusLod?: number;
}

export interface GoboProjectionSample {
  readonly valid: boolean;
  readonly axialDist: number;
  /** Local normalized pattern UV in [0, 1]^2. */
  readonly u: number;
  readonly v: number;
  /** Normalized radial distance against the independent outer cutoff radius. */
  readonly rSupport: number;
  /** Smooth outer support envelope (1 - smoothstep(0.92, 1.0, rSupport)). */
  readonly supportMask: number;
  /** Clamped focus/defocus LOD in [0, GOBO_MAX_DEFOCUS_LOD]. */
  readonly focusLod: number;
  readonly slot: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * CPU reference implementation of the shared world-point gobo projection contract.
 * Used for unit verification of air vs pool vs scrim UV parity (< 1e-4) and deterministic tests.
 */
export function projectWorldPointToGobo(
  worldPoint: THREE.Vector3,
  frame: GoboProjectionFrame,
): GoboProjectionSample {
  const dx = worldPoint.x - frame.origin.x;
  const dy = worldPoint.y - frame.origin.y;
  const dz = worldPoint.z - frame.origin.z;

  const z = dx * frame.axis.x + dy * frame.axis.y + dz * frame.axis.z;
  if (!Number.isFinite(z) || z <= 1e-4) {
    return { valid: false, axialDist: z, u: 0.5, v: 0.5, rSupport: 2, supportMask: 0, focusLod: 0, slot: 0 };
  }

  const rx = dx - z * frame.axis.x;
  const ry = dy - z * frame.axis.y;
  const rz = dz - z * frame.axis.z;

  const lensR = Math.max(1e-4, Number.isFinite(frame.lensRadius) ? frame.lensRadius : 0.05);
  const patSlope = Math.max(1e-4, Number.isFinite(frame.patternSlope) ? frame.patternSlope : 0.08);
  const cutSlope = Math.max(patSlope * 1.05, Number.isFinite(frame.cutoffSlope) ? frame.cutoffSlope : patSlope * 1.15);
  const scale = Math.max(0.1, Number.isFinite(frame.goboScale ?? 1) ? (frame.goboScale ?? 1) : 1);

  const patternRadius = Math.max(1e-4, (lensR + z * patSlope) * scale);
  const cutoffRadius = Math.max(patternRadius * 1.05, lensR + z * cutSlope);

  const qx = (rx * frame.basisX.x + ry * frame.basisX.y + rz * frame.basisX.z) / patternRadius;
  const qy = (rx * frame.basisY.x + ry * frame.basisY.y + rz * frame.basisY.z) / patternRadius;

  const rot = Number.isFinite(frame.rotationRad) ? frame.rotationRad : 0;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  // Rotate by -rotRad so positive rotation turns the projected image counter-clockwise along +D.
  const rotX = qx * c + qy * s;
  const rotY = -qx * s + qy * c;

  const u = 0.5 + 0.5 * rotX;
  const v = 0.5 + 0.5 * rotY;

  const radialDist = Math.hypot(rx, ry, rz);
  const rSupport = radialDist / cutoffRadius;
  const supportMask = 1 - smoothstep(0.92, 1.0, rSupport);

  const slot = Number.isFinite(frame.slot) && frame.slot >= 0 && frame.slot < 16 ? Math.round(frame.slot) : 0;
  const focusLod = clamp(Number.isFinite(frame.focusLod ?? 0) ? (frame.focusLod ?? 0) : 0, 0, GOBO_MAX_DEFOCUS_LOD);

  return {
    valid: rSupport < 1.0,
    axialDist: z,
    u,
    v,
    rSupport,
    supportMask,
    focusLod,
    slot,
  };
}

/**
 * Shared GLSL gobo projection & sampling helpers.
 * - Uses explicit `textureLod` with analytic footprint LOD + artistic defocus LOD so there are
 *   ZERO implicit screen derivatives after any fragment discard (Fable Edit 15).
 * - Supports both WebGL2 `sampler2DArray` (`USE_GOBO_ARRAY`) and 512x512 4x4 padded-gutter fallback
 *   (`USE_GOBO_PACKED`), while compiling away to a fast open no-op when neither define is set
 *   (preserving 0 extra textures in default Arena emulator scenarios!).
 * - Aerial chord jitter is keyed strictly on static seed + `gl_FragCoord.xy` — NEVER time (Fable Edit 17).
 */
export const GOBO_PROJECTION_GLSL = /* glsl */ `
#ifdef USE_GOBO_ARRAY
  uniform highp sampler2DArray uGoboArray;
  uniform float uGoboAverages[16];
#elif defined(USE_GOBO_PACKED)
  uniform sampler2D uGoboAtlas;
  uniform float uGoboAverages[16];
#endif

float goboStaticJitter(vec2 fragCoord, float seed) {
  vec2 p = fragCoord + vec2(seed * 17.31, seed * 43.17);
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 goboRotateUv(vec2 centered, float rotRad) {
  float c = cos(rotRad);
  float s = sin(rotRad);
  return vec2(centered.x * c + centered.y * s, -centered.x * s + centered.y * c);
}

#if defined(USE_GOBO_ARRAY) || defined(USE_GOBO_PACKED)
float goboLayerAverage(int slot) {
  // Constant-bound lookup avoids dynamic non-constant array indexing edge cases on strict drivers.
  if (slot <= 0) return 1.0;
  if (slot == 1) return uGoboAverages[1];
  if (slot == 2) return uGoboAverages[2];
  if (slot == 3) return uGoboAverages[3];
  if (slot == 4) return uGoboAverages[4];
  if (slot == 5) return uGoboAverages[5];
  if (slot == 6) return uGoboAverages[6];
  if (slot == 7) return uGoboAverages[7];
  if (slot == 8) return uGoboAverages[8];
  if (slot == 9) return uGoboAverages[9];
  if (slot == 10) return uGoboAverages[10];
  if (slot == 11) return uGoboAverages[11];
  if (slot == 12) return uGoboAverages[12];
  if (slot == 13) return uGoboAverages[13];
  if (slot == 14) return uGoboAverages[14];
  return uGoboAverages[15];
}

float sampleGoboPattern(vec2 localUv, float slotFloat, float analyticLod, float focusLod) {
  int slot = int(clamp(floor(slotFloat + 0.5), 0.0, 15.0));
  if (slot <= 0) return 1.0;
  vec2 centered = localUv * 2.0 - 1.0;
  float rDisc = length(centered);
  float discMask = 1.0 - smoothstep(0.92, 1.0, rDisc);
  if (discMask <= 0.0001) return 0.0;

  float combinedLod = max(max(0.0, analyticLod), clamp(focusLod, 0.0, 3.8));
  float avgVal = goboLayerAverage(slot);
#ifdef USE_GOBO_ARRAY
  float safeLod = clamp(combinedLod, 0.0, 6.0);
  vec2 clampedUv = clamp(localUv, vec2(0.004), vec2(0.996));
  float texVal = textureLod(uGoboArray, vec3(clampedUv, float(slot)), safeLod).r;
  float farBlend = smoothstep(5.0, 6.5, combinedLod);
  return mix(texVal, avgVal, farBlend) * discMask;
#else
  // 512x512 4x4 packed atlas: 128px tile with 8px gutters (active [0.0625, 0.9375]).
  float safeLod = clamp(combinedLod, 0.0, 4.0);
  vec2 tileUv = clamp(mix(vec2(0.0625), vec2(0.9375), clamp(localUv, vec2(0.0), vec2(1.0))), vec2(0.0625), vec2(0.9375));
  float col = mod(float(slot), 4.0);
  float row = floor(float(slot) * 0.25);
  vec2 atlasUv = (vec2(col, row) + tileUv) * 0.25;
  float texVal = textureLod(uGoboAtlas, atlasUv, safeLod).r;
  float farBlend = smoothstep(3.4, 4.4, combinedLod);
  return mix(texVal, avgVal, farBlend) * discMask;
#endif
}
#endif
`;
