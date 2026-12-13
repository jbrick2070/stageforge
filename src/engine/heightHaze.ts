import * as THREE from 'three';
import {
  applyAtomicShaderPatch,
  hasShaderHook,
  registerShaderHook,
  unregisterShaderHook,
} from './shaderHookRegistry';

/**
 * Stable Exponential Height-Dependent Haze (Sprint 5, Section 10.2).
 *
 * Density field on bounded domain `[yFloor, yCeiling]`:
 *   rho(y) = rho0 * exp(-b * (clamp(y, yFloor, yCeiling) - yFloor))
 *
 * Exact optical depth for ray segment `d`, unit vertical component `ry`, eye height `yEye`:
 *   tau = rho0 * exp(-b * (yEye - yFloor)) * d * F(b * d * ry)
 *   where F(x) = (1 - exp(-x)) / x, and for |x| < 1e-4: F(x) = 1 - x/2 + x^2/6.
 *
 * Single Haze Owner Policy (Fable Edit 20):
 *  - Registered on opaque venue/stage receivers right before `#include <tonemapping_fragment>`
 *    (linear HDR space before tone mapping, NEVER colliding with `<opaque_fragment>` hooks).
 *  - When height haze is active, `scene.fog` is detached (`null`) so haze is NEVER stacked on `FogExp2`.
 */

export interface HeightHazeParams {
  /** Base extinction density at `yFloor` (1/m). */
  readonly rho0: number;
  /** Vertical falloff rate `b` (1/m, >= 0). */
  readonly falloffB: number;
  readonly yFloor: number;
  readonly yCeiling: number;
  /** Maximum fog blend clamp (default 0.92). */
  readonly maxFog?: number;
  /** Optional subtle strata wave amplitude (0 disables strata for pure base integral tests). */
  readonly strataAmplitude?: number;
}

export function evalHeightHazeF(x: number): number {
  if (!Number.isFinite(x)) return 1;
  if (Math.abs(x) < 1e-4) {
    return 1 - 0.5 * x + (x * x) / 6;
  }
  if (x > 40) return 1 / x;
  if (x < -40) return -Math.expm1(40) / -40;
  return -Math.expm1(-x) / x;
}

/**
 * Exact bounded-domain optical depth integral for a ray from `yEye` to `yTarget = yEye + d * ry`.
 * Splits the segment across `[yFloor, yCeiling]` consistently so below-floor and above-ceiling
 * sub-segments integrate their exact constant clamped densities (never merely clamping `yEye`!).
 */
export function evaluateHeightHazeOpticalDepthCpu(
  yEye: number,
  ry: number,
  distance: number,
  params: HeightHazeParams,
): number {
  if (!Number.isFinite(yEye) || !Number.isFinite(ry) || !Number.isFinite(distance) || distance <= 0) return 0;
  const rho0 = Math.max(0, Number.isFinite(params.rho0) ? params.rho0 : 0);
  if (rho0 <= 0) return 0;
  const b = Math.max(0, Number.isFinite(params.falloffB) ? params.falloffB : 0);
  const yFloor = Number.isFinite(params.yFloor) ? params.yFloor : 0;
  const yCeiling = Math.max(yFloor + 0.01, Number.isFinite(params.yCeiling) ? params.yCeiling : 30);

  if (b <= 1e-9 || Math.abs(ry) <= 1e-9) {
    const yClamped = Math.max(yFloor, Math.min(yCeiling, yEye));
    return rho0 * Math.exp(-b * (yClamped - yFloor)) * distance;
  }

  // Split parameter t in [0, distance] at intersections with yFloor and yCeiling.
  const breaks = [0, distance];
  const tFloor = (yFloor - yEye) / ry;
  const tCeil = (yCeiling - yEye) / ry;
  if (tFloor > 0 && tFloor < distance) breaks.push(tFloor);
  if (tCeil > 0 && tCeil < distance) breaks.push(tCeil);
  breaks.sort((a, c) => a - c);

  const rhoCeil = rho0 * Math.exp(-b * (yCeiling - yFloor));
  let tau = 0;

  for (let i = 0; i < breaks.length - 1; i++) {
    const t0 = breaks[i];
    const t1 = breaks[i + 1];
    const segLen = t1 - t0;
    if (segLen <= 1e-12) continue;
    const yMid = yEye + ry * (0.5 * (t0 + t1));
    if (yMid <= yFloor) {
      tau += rho0 * segLen;
    } else if (yMid >= yCeiling) {
      tau += rhoCeil * segLen;
    } else {
      const yStart = yEye + ry * t0;
      const x = b * segLen * ry;
      tau += rho0 * Math.exp(-b * (yStart - yFloor)) * segLen * evalHeightHazeF(x);
    }
  }
  return Math.max(0, tau);
}

/** Convert optical depth tau into bounded fog factor in [0, maxFog]. */
export function heightHazeFactorFromOpticalDepth(tau: number, maxFog = 0.92): number {
  if (!Number.isFinite(tau) || tau <= 0) return 0;
  const cap = Math.max(0, Math.min(1, Number.isFinite(maxFog) ? maxFog : 0.92));
  return Math.min(cap, -Math.expm1(-tau));
}

export interface HeightHazeUniforms {
  readonly uHeightHazeEnabled: { value: number };
  readonly uHeightHazeRho0: { value: number };
  readonly uHeightHazeB: { value: number };
  readonly uHeightHazeFloorY: { value: number };
  readonly uHeightHazeCeilY: { value: number };
  readonly uHeightHazeTime: { value: number };
  readonly uHeightHazeColor: { value: THREE.Color };
  readonly uHeightHazeLedTint: { value: THREE.Color };
}

export function createHeightHazeUniforms(): HeightHazeUniforms {
  return {
    uHeightHazeEnabled: { value: 0 },
    uHeightHazeRho0: { value: 0.022 },
    uHeightHazeB: { value: 0.14 },
    uHeightHazeFloorY: { value: 0.0 },
    uHeightHazeCeilY: { value: 24.0 },
    uHeightHazeTime: { value: 0.0 },
    uHeightHazeColor: { value: new THREE.Color(0x060912) },
    uHeightHazeLedTint: { value: new THREE.Color(0x000000) },
  };
}

export const HEIGHT_HAZE_HOOK_ID = 'height-haze';
const HEIGHT_HAZE_CACHE_KEY = '|stageforge-height-haze-v1';

const HEIGHT_HAZE_GLSL = /* glsl */ `
uniform float uHeightHazeEnabled;
uniform float uHeightHazeRho0;
uniform float uHeightHazeB;
uniform float uHeightHazeFloorY;
uniform float uHeightHazeCeilY;
uniform float uHeightHazeTime;
uniform vec3 uHeightHazeColor;
uniform vec3 uHeightHazeLedTint;
varying vec3 vHeightHazeWorld;

float evalHeightHazeF(float x) {
  if (abs(x) < 1e-4) {
    return 1.0 - 0.5 * x + (x * x) / 6.0;
  }
  float xc = clamp(x, -30.0, 30.0);
  return (1.0 - exp(-xc)) / xc;
}

float computeBoundedHeightHazeTau(vec3 eyePos, vec3 worldPos) {
  vec3 delta = worldPos - eyePos;
  float dist = length(delta);
  if (dist <= 1e-4 || uHeightHazeRho0 <= 0.0) return 0.0;
  float ry = delta.y / dist;
  float y0 = eyePos.y;
  float yFloor = uHeightHazeFloorY;
  float yCeil = max(yFloor + 0.05, uHeightHazeCeilY);
  float b = max(0.0, uHeightHazeB);
  float rho0 = max(0.0, uHeightHazeRho0);

  if (b <= 1e-6 || abs(ry) <= 1e-5) {
    float yc = clamp(y0, yFloor, yCeil);
    return rho0 * exp(-b * (yc - yFloor)) * dist;
  }

  float tA = clamp((yFloor - y0) / ry, 0.0, dist);
  float tB = clamp((yCeil - y0) / ry, 0.0, dist);
  float tLo = min(tA, tB);
  float tHi = max(tA, tB);
  float rhoCeil = rho0 * exp(-b * (yCeil - yFloor));
  float tau = 0.0;

  // Segment 0: [0, tLo]
  if (tLo > 1e-5) {
    float ym = y0 + ry * (0.5 * tLo);
    if (ym <= yFloor) tau += rho0 * tLo;
    else if (ym >= yCeil) tau += rhoCeil * tLo;
    else tau += rho0 * exp(-b * (y0 - yFloor)) * tLo * evalHeightHazeF(b * tLo * ry);
  }
  // Segment 1: [tLo, tHi]
  float seg1 = tHi - tLo;
  if (seg1 > 1e-5) {
    float ym = y0 + ry * (tLo + 0.5 * seg1);
    float ys = y0 + ry * tLo;
    if (ym <= yFloor) tau += rho0 * seg1;
    else if (ym >= yCeil) tau += rhoCeil * seg1;
    else tau += rho0 * exp(-b * (ys - yFloor)) * seg1 * evalHeightHazeF(b * seg1 * ry);
  }
  // Segment 2: [tHi, dist]
  float seg2 = dist - tHi;
  if (seg2 > 1e-5) {
    float ym = y0 + ry * (tHi + 0.5 * seg2);
    float ys = y0 + ry * tHi;
    if (ym <= yFloor) tau += rho0 * seg2;
    else if (ym >= yCeil) tau += rhoCeil * seg2;
    else tau += rho0 * exp(-b * (ys - yFloor)) * seg2 * evalHeightHazeF(b * seg2 * ry);
  }
  return max(0.0, tau);
}
`;

/**
 * Attach stable exponential height haze via `ShaderHookRegistry` at `#include <fog_fragment>`
 * (applied in linear space BEFORE `<tonemapping_fragment>` using per-eye `cameraPosition`).
 */
export function attachHeightHazeHook(
  material: THREE.MeshStandardMaterial,
  uniforms: HeightHazeUniforms,
): void {
  if (hasShaderHook(material, HEIGHT_HAZE_HOOK_ID)) return;
  registerShaderHook(material, {
    id: HEIGHT_HAZE_HOOK_ID,
    cacheKey: HEIGHT_HAZE_CACHE_KEY,
    order: 30,
    patch(shader) {
      applyAtomicShaderPatch(shader, HEIGHT_HAZE_HOOK_ID, {
        uniforms: {
          uHeightHazeEnabled: uniforms.uHeightHazeEnabled,
          uHeightHazeRho0: uniforms.uHeightHazeRho0,
          uHeightHazeB: uniforms.uHeightHazeB,
          uHeightHazeFloorY: uniforms.uHeightHazeFloorY,
          uHeightHazeCeilY: uniforms.uHeightHazeCeilY,
          uHeightHazeTime: uniforms.uHeightHazeTime,
          uHeightHazeColor: uniforms.uHeightHazeColor,
          uHeightHazeLedTint: uniforms.uHeightHazeLedTint,
        },
        vertex: [
          {
            label: 'vp',
            anchor: '#include <common>',
            replacement: `#include <common>\nvarying vec3 vHeightHazeWorld;`,
          },
          {
            label: 'vpos',
            anchor: '#include <project_vertex>',
            replacement: `vec4 hhWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  hhWp = instanceMatrix * hhWp;
#endif
hhWp = modelMatrix * hhWp;
vHeightHazeWorld = hhWp.xyz;
#include <project_vertex>`,
          },
        ],
        fragment: [
          {
            label: 'fp',
            anchor: '#include <common>',
            replacement: `#include <common>\n${HEIGHT_HAZE_GLSL}`,
          },
          {
            label: 'ff',
            anchor: '#include <tonemapping_fragment>',
            replacement: `if (uHeightHazeEnabled > 0.5) {
  float hhTau = computeBoundedHeightHazeTau(cameraPosition, vHeightHazeWorld);
  float hhStrata = 1.0 + 0.16 * sin(0.85 * vHeightHazeWorld.y + 0.12 * vHeightHazeWorld.x + 0.2 * uHeightHazeTime);
  float hhFog = min(0.92, 1.0 - exp(-hhTau * hhStrata));
  float stageProx = exp(-0.008 * dot(vHeightHazeWorld.xz, vHeightHazeWorld.xz));
  vec3 hhTargetCol = uHeightHazeColor + uHeightHazeLedTint * (0.18 * stageProx);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hhTargetCol, hhFog);
}
#include <tonemapping_fragment>`,
          },
          {
            label: 'ffd',
            anchor: '#include <colorspace_fragment>',
            replacement: `#include <colorspace_fragment>
#if defined( TONE_MAPPING ) && !defined( DITHERING )
if (uHeightHazeEnabled > 0.5) {
  float hhIgnLuma = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));
  if (hhIgnLuma > 0.0005) {
    float hhIgn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    gl_FragColor.rgb = max(vec3(0.0), gl_FragColor.rgb + (hhIgn - 0.5) / 255.0);
  }
}
#endif`,
          },
        ],
      });
    },
  });
}

export function detachHeightHazeHook(material: THREE.MeshStandardMaterial): void {
  unregisterShaderHook(material, HEIGHT_HAZE_HOOK_ID);
}
