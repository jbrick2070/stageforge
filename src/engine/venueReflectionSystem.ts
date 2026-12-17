import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } from './shaders';
import {
  applyAtomicShaderPatch,
  hasShaderHook,
  registerShaderHook,
  unregisterShaderHook,
} from './shaderHookRegistry';

/**
 * Sprint 5 Beam-Driven Mirror Ball, Analytic Room-Dot Projection, Planar Mirror Math,
 * Static Local 128x128 Cubemap Probe (Sign-Preserving Box Projection), and WCAG 2.2 Flash Diagnostics.
 *
 * Lazy-loaded & registered in `scripts/xr-lazy-modules.mjs` (0 startup bytes, 0 textures when inactive).
 */

export const MIRROR_BALL_MAX_BEAMS_DESKTOP = 8;
export const MIRROR_BALL_MAX_BEAMS_XR = 4;
export const MIRROR_BALL_MAX_ELIGIBLE_ANGLE_DEG = 18;
export const MIRROR_BALL_MIN_ELIGIBLE_INTENSITY = 0.05;
export const MIRROR_BALL_DEFAULT_SEG_W = 32;
export const MIRROR_BALL_DEFAULT_SEG_H = 24;
export const MIRROR_BALL_VERIFIED_TRIS = 1472; // 32x24 SphereGeometry nondegenerate triangles

export interface MirrorBallLatticeSpec {
  readonly radiusM: number;
  readonly tileSizeM: number;
  readonly nLat: number;
  readonly nEq: number;
  readonly totalFacets: number;
}

/**
 * Exact mirror-ball facet lattice math (Section 9.1):
 *   nLat = round(pi * R / s)
 *   nRing(i) = max(1, round(2 * pi * R * sin(theta_i) / s))  at ring centers theta_i = (i + 0.5) * pi / nLat
 * An 80 cm ball (R = 0.40 m) with 20 mm tiles yields nLat = 63, nEq = 126, totalFacets = 5,038.
 */
export function computeMirrorBallLattice(radiusM: number, tileSizeM: number, overrideRings?: number): MirrorBallLatticeSpec {
  const R = Math.max(0.05, Number.isFinite(radiusM) ? radiusM : 0.40);
  const s = Math.max(0.004, Number.isFinite(tileSizeM) ? tileSizeM : 0.02);
  const nLat = overrideRings !== undefined
    ? Math.max(8, Math.round(overrideRings))
    : Math.max(8, Math.round((Math.PI * R) / s));
  const effTile = overrideRings !== undefined ? (Math.PI * R) / nLat : s;
  let totalFacets = 0;
  let nEq = 1;
  for (let i = 0; i < nLat; i++) {
    const theta = ((i + 0.5) / nLat) * Math.PI;
    const ring = Math.max(1, Math.round((2 * Math.PI * R * Math.sin(theta)) / effTile));
    totalFacets += ring;
    if (ring > nEq) nEq = ring;
  }
  return { radiusM: R, tileSizeM: effTile, nLat, nEq, totalFacets };
}

/** Conservative RPM cap: `min(requestedRpm, 120 / (nEq * max(1, activeBeams)))`. */
export function clampMirrorBallRpm(requestedRpm: number, nEq: number, activeBeams: number): number {
  const req = Math.max(0, Number.isFinite(requestedRpm) ? requestedRpm : 0);
  const cap = 120 / (Math.max(1, nEq) * Math.max(1, activeBeams));
  return Math.min(req, cap);
}

export interface MirrorBallCandidateBeam {
  readonly id: string;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly axisX: number;
  readonly axisY: number;
  readonly axisZ: number;
  readonly lensRadius: number;
  readonly slope: number;
  readonly beamAngleDeg: number;
  readonly intensity: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface CoupledMirrorBeam {
  readonly id: string;
  /** Unit incident propagation direction from beam toward ball center (I). */
  readonly incidentX: number;
  readonly incidentY: number;
  readonly incidentZ: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly weight: number;
}

/**
 * Finite beam-cone overlap test against the mirror ball sphere (NEVER central-axis ray alone!).
 * Enforces beamAngleDeg <= 18, intensity > 0.05, finite cone-sphere overlap, and caps to maxBeams.
 */
export function selectMirrorBallBeams(
  ballCenter: THREE.Vector3,
  ballRadius: number,
  candidates: readonly MirrorBallCandidateBeam[],
  maxBeams: number,
): CoupledMirrorBeam[] {
  const hits: CoupledMirrorBeam[] = [];
  const cap = Math.max(1, Math.min(MIRROR_BALL_MAX_BEAMS_DESKTOP, Math.floor(maxBeams)));

  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    if (!Number.isFinite(b.intensity) || b.intensity <= MIRROR_BALL_MIN_ELIGIBLE_INTENSITY) continue;
    if (!Number.isFinite(b.beamAngleDeg) || b.beamAngleDeg > MIRROR_BALL_MAX_ELIGIBLE_ANGLE_DEG) continue;

    const dx = ballCenter.x - b.originX;
    const dy = ballCenter.y - b.originY;
    const dz = ballCenter.z - b.originZ;
    const z = dx * b.axisX + dy * b.axisY + dz * b.axisZ;
    if (!Number.isFinite(z) || z <= 0.1 || z > 60) continue;

    const px = dx - z * b.axisX;
    const py = dy - z * b.axisY;
    const pz = dz - z * b.axisZ;
    const radialDist = Math.hypot(px, py, pz);
    const coneRadius = Math.max(0.02, b.lensRadius + z * Math.max(0.005, b.slope));
    if (radialDist > coneRadius + ballRadius) continue;

    const overlap = Math.max(0, Math.min(1, 1 - Math.max(0, radialDist - Math.max(0, coneRadius - ballRadius)) / Math.max(0.05, 2 * ballRadius)));
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 1e-4) continue;
    const weight = b.intensity * (0.25 + 0.75 * overlap);
    if (weight <= 0.01) continue;

    hits.push({
      id: b.id,
      incidentX: dx / dist,
      incidentY: dy / dist,
      incidentZ: dz / dist,
      r: b.r,
      g: b.g,
      b: b.b,
      weight,
    });
  }

  hits.sort((a, c) => (c.weight - a.weight) || (a.id < c.id ? -1 : a.id > c.id ? 1 : 0));
  return hits.slice(0, cap);
}

/**
 * Analytic planar mirror reflection for hero beam/laser geometry (Section 9.5):
 *   Pmirror = P - 2 * dot(P - Pplane, N) * N
 * Checks finite mirror bounds before admitting a reflected ray.
 */
export function reflectPointAcrossFiniteMirror(
  point: THREE.Vector3,
  planeCenter: THREE.Vector3,
  planeNormal: THREE.Vector3,
  planeRight: THREE.Vector3,
  planeUp: THREE.Vector3,
  halfWidth: number,
  halfHeight: number,
  outMirrored: THREE.Vector3,
): boolean {
  const dx = point.x - planeCenter.x;
  const dy = point.y - planeCenter.y;
  const dz = point.z - planeCenter.z;
  const signedDist = dx * planeNormal.x + dy * planeNormal.y + dz * planeNormal.z;
  if (signedDist <= 0) return false;
  outMirrored.set(
    point.x - 2 * signedDist * planeNormal.x,
    point.y - 2 * signedDist * planeNormal.y,
    point.z - 2 * signedDist * planeNormal.z,
  );
  // Check projected footprint on mirror bounds
  const u = dx * planeRight.x + dy * planeRight.y + dz * planeRight.z;
  const v = dx * planeUp.x + dy * planeUp.y + dz * planeUp.z;
  return Math.abs(u) <= halfWidth * 2.5 && Math.abs(v) <= halfHeight * 2.5;
}

/**
 * Sign-preserving box-projection parallax helper for local cubemap sampling (Section 9.4 / Fable Edit 29).
 * Preserves the sign of tiny negative ray components — NEVER adds +epsilon to negative components!
 */
export function boxProjectReflectionRayCpu(
  worldPos: THREE.Vector3,
  reflDir: THREE.Vector3,
  probePos: THREE.Vector3,
  boxMin: THREE.Vector3,
  boxMax: THREE.Vector3,
  outDir: THREE.Vector3,
): THREE.Vector3 {
  const safeInv = (v: number) => (v >= 0 ? 1 : -1) / Math.max(Math.abs(v), 1e-5);
  const invX = safeInv(reflDir.x);
  const invY = safeInv(reflDir.y);
  const invZ = safeInv(reflDir.z);

  const tx1 = (boxMax.x - worldPos.x) * invX;
  const tx2 = (boxMin.x - worldPos.x) * invX;
  const ty1 = (boxMax.y - worldPos.y) * invY;
  const ty2 = (boxMin.y - worldPos.y) * invY;
  const tz1 = (boxMax.z - worldPos.z) * invZ;
  const tz2 = (boxMin.z - worldPos.z) * invZ;

  const tMax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
  if (!Number.isFinite(tMax) || tMax <= 0) {
    return outDir.copy(reflDir).normalize();
  }
  const hitX = worldPos.x + reflDir.x * tMax;
  const hitY = worldPos.y + reflDir.y * tMax;
  const hitZ = worldPos.z + reflDir.z * tMax;
  return outDir.set(hitX - probePos.x, hitY - probePos.y, hitZ - probePos.z).normalize();
}

/**
 * WCAG 2.2 general-flash and CIE 1976 UCS saturated-red-flash transition evaluator (Section 9.3).
 * Accepts linear RGB pairs (decoded values) and guards black-state divisions cleanly.
 */
export interface CombinedFlashTransition {
  readonly deltaLuminance: number;
  readonly isGeneralFlash: boolean;
  readonly isRedFlash: boolean;
  readonly ucsDistance: number;
  readonly darkerLuminance: number;
}

function linearRgbToCieUcs(r: number, g: number, b: number): [number, number, number] {
  const lr = Math.max(0, r);
  const lg = Math.max(0, g);
  const lb = Math.max(0, b);
  const X = 0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb;
  const Y = 0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb;
  const Z = 0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb;
  const denom = X + 15 * Y + 3 * Z;
  if (denom <= 1e-6) return [0, 0, Y];
  return [(4 * X) / denom, (9 * Y) / denom, Y];
}

export function evaluateCombinedFlashTransition(
  r0: number, g0: number, b0: number,
  r1: number, g1: number, b1: number,
): CombinedFlashTransition {
  const [u0, v0, y0] = linearRgbToCieUcs(r0, g0, b0);
  const [u1, v1, y1] = linearRgbToCieUcs(r1, g1, b1);
  const deltaLuminance = Math.abs(y1 - y0);
  const darkerLuminance = Math.min(y0, y1);
  const isGeneralFlash = deltaLuminance >= 0.10 && darkerLuminance < 0.80;

  const s0 = Math.max(0, r0) + Math.max(0, g0) + Math.max(0, b0);
  const s1 = Math.max(0, r1) + Math.max(0, g1) + Math.max(0, b1);
  const red0 = s0 > 1e-5 ? Math.max(0, r0) / s0 : 0;
  const red1 = s1 > 1e-5 ? Math.max(0, r1) / s1 : 0;
  const ucsDistance = Math.hypot(u1 - u0, v1 - v0);
  const isRedFlash = (red0 >= 0.8 || red1 >= 0.8) && ucsDistance > 0.20;

  return { deltaLuminance, isGeneralFlash, isRedFlash, ucsDistance, darkerLuminance };
}

const MIRROR_BALL_SURFACE_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const MIRROR_BALL_SURFACE_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uNLat;
  uniform mat3 uBallRot;
  uniform int uBeamCount;
  uniform vec3 uBeamInc[8];
  uniform vec4 uBeamColWeight[8];
  uniform float uMasterGate;
  uniform samplerCube uEnvCube;
  uniform float uHasEnvCube;
  uniform vec3 uProbePos;
  uniform vec3 uBoxMin;
  uniform vec3 uBoxMax;
  varying vec3 vLocalDir;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  vec3 boxProjectRefl(vec3 worldPos, vec3 reflDir) {
    vec3 safeR = vec3(
      abs(reflDir.x) < 1e-4 ? (reflDir.x < 0.0 ? -1e-4 : 1e-4) : reflDir.x,
      abs(reflDir.y) < 1e-4 ? (reflDir.y < 0.0 ? -1e-4 : 1e-4) : reflDir.y,
      abs(reflDir.z) < 1e-4 ? (reflDir.z < 0.0 ? -1e-4 : 1e-4) : reflDir.z
    );
    vec3 tMax = (uBoxMax - worldPos) / safeR;
    vec3 tMin = (uBoxMin - worldPos) / safeR;
    vec3 tPos = max(tMax, tMin);
    float dist = min(min(tPos.x, tPos.y), tPos.z);
    if (dist <= 0.0) return reflDir;
    vec3 hitPos = worldPos + reflDir * dist;
    return normalize(hitPos - uProbePos);
  }

  float hashFacet(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  void main() {
    vec3 dir = normalize(vLocalDir);
    float theta = acos(clamp(dir.y, -1.0, 1.0));
    float phi = atan(dir.z, dir.x);
    float latF = theta * (uNLat / 3.14159265);
    float fwLat = max(fwidth(latF), 0.01);
    float latIdx = floor(clamp(latF, 0.0, uNLat - 1.0));
    float thetaCenter = (latIdx + 0.5) * (3.14159265 / uNLat);
    float sinT = max(sin(thetaCenter), 0.08);
    float ringCount = max(1.0, floor(2.0 * uNLat * sinT + 0.5));
    float phiNorm = (phi + 3.14159265) / 6.2831853 * ringCount;
    float fwPhi = max(fwidth(phiNorm), 0.01);
    float phiIdx = mod(floor(phiNorm), ringCount);
    #include <clipping_planes_fragment>

    // Derivative-filtered grout between mirror tiles.
    float dLat = abs(fract(latF) - 0.5);
    float dPhi = abs(fract(phiNorm) - 0.5);
    float gx = fwLat >= 0.5 ? 0.08 : (1.0 - smoothstep(max(0.0, 0.44 - fwLat * 0.5), min(0.5, 0.44 + fwLat * 0.5), dLat));
    float gy = fwPhi >= 0.5 ? 0.08 : (1.0 - smoothstep(max(0.0, 0.44 - fwPhi * 0.5), min(0.5, 0.44 + fwPhi * 0.5), dPhi));
    float tileMask = clamp(gx * gy, 0.0, 1.0);

    float phiCenter = ((phiIdx + 0.5) / ringCount) * 6.2831853 - 3.14159265;
    vec3 facetLocalN = normalize(vec3(sin(thetaCenter) * cos(phiCenter), cos(thetaCenter), sin(thetaCenter) * sin(phiCenter)));
    vec3 facetWorldN = normalize(uBallRot * facetLocalN);
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float tileRefl = mix(0.72, 1.0, hashFacet(vec2(latIdx, phiIdx)));

    // Strictly blackout-gated ambient + static cubemap + per-eye glints (0 on blackout!).
    vec3 baseCol = vec3(0.0);
    if (uMasterGate > 0.001) {
      vec3 reflDir = reflect(-viewDir, facetWorldN);
      baseCol = vec3(0.035, 0.04, 0.05) * (0.3 + 0.7 * tileMask) * uMasterGate;
      if (uHasEnvCube > 0.5) {
        vec3 cubeDir = boxProjectRefl(vWorldPos, reflDir);
        baseCol += textureCube(uEnvCube, cubeDir).rgb * (0.45 * tileMask * tileRefl * uMasterGate);
      }
      if (uBeamCount > 0) {
        for (int i = 0; i < 8; i++) {
          if (i >= uBeamCount) break;
          vec4 cw = uBeamColWeight[i];
          if (cw.w <= 0.001) continue;
          vec3 toLight = -uBeamInc[i];
          float ndl = max(dot(facetWorldN, toLight), 0.0);
          vec3 halfV = normalize(toLight + viewDir);
          float glint = pow(max(dot(facetWorldN, halfV), 0.0), 96.0);
          baseCol += cw.rgb * (cw.w * (0.14 * ndl + 2.8 * glint) * tileMask * tileRefl * uMasterGate);
        }
      }
    }

    gl_FragColor = vec4(baseCol, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface MirrorBallRoomDotUniforms {
  readonly uMirrorBallCenter: { value: THREE.Vector3 };
  readonly uMirrorBallInvRot: { value: THREE.Matrix3 };
  readonly uMirrorBallNLat: { value: number };
  readonly uMirrorBallBeamCount: { value: number };
  readonly uMirrorBallBeamInc: { value: readonly THREE.Vector3[] };
  readonly uMirrorBallBeamColWeight: { value: readonly THREE.Vector4[] };
  readonly uMirrorBallGate: { value: number };
}

const ROOM_DOTS_HOOK_ID = 'mirror-ball-room-dots';
const ROOM_DOTS_CACHE_KEY = '|stageforge-mirror-ball-dots-v1';

const ROOM_DOTS_GLSL = /* glsl */ `
uniform vec3 uMirrorBallCenter;
uniform mat3 uMirrorBallInvRot;
uniform float uMirrorBallNLat;
uniform int uMirrorBallBeamCount;
uniform vec3 uMirrorBallBeamInc[8];
uniform vec4 uMirrorBallBeamColWeight[8];
uniform float uMirrorBallGate;
varying vec3 vMirrorDotWorld;
varying vec3 vMirrorDotNormal;

float mbHashFacet(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 evaluateMirrorBallRoomDots(vec3 worldPos, vec3 worldN) {
  if (uMirrorBallGate <= 0.001 || uMirrorBallBeamCount <= 0) return vec3(0.0);
  vec3 fromBall = worldPos - uMirrorBallCenter;
  float dist = length(fromBall);
  if (dist <= 0.35 || dist > 48.0) return vec3(0.0);
  vec3 D = fromBall / dist;
  float facing = dot(normalize(worldN), -D);
  if (facing <= 0.01) return vec3(0.0);

  float latSpacing = 3.14159265 / max(8.0, uMirrorBallNLat);
  float halfAngle = 0.13 * latSpacing;
  float shoulder = max(0.35 * halfAngle, 0.004);
  float atten = 1.0 / (1.0 + 0.018 * dist * dist);

  vec3 accum = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= uMirrorBallBeamCount) break;
    vec4 cw = uMirrorBallBeamColWeight[i];
    if (cw.w <= 0.001) continue;
    vec3 I = uMirrorBallBeamInc[i];
    vec3 diff = D - I;
    float diffLen = length(diff);
    if (diffLen <= 0.05) continue;
    vec3 Hworld = diff / diffLen;
    if (dot(Hworld, -I) <= 0.05) continue;

    // Transform reflecting half-normal into rotating ball-local space & find nearest lattice facet.
    vec3 Hlocal = normalize(uMirrorBallInvRot * Hworld);
    float theta = acos(clamp(Hlocal.y, -1.0, 1.0));
    float phi = atan(Hlocal.z, Hlocal.x);
    float latIdx = clamp(floor(theta / latSpacing), 0.0, uMirrorBallNLat - 1.0);
    float thetaC = (latIdx + 0.5) * latSpacing;
    float ringN = max(1.0, floor(2.0 * uMirrorBallNLat * max(sin(thetaC), 0.08) + 0.5));
    float phiNorm = (phi + 3.14159265) / 6.2831853 * ringN;
    float phiIdx = mod(floor(phiNorm), ringN);
    float phiC = ((phiIdx + 0.5) / ringN) * 6.2831853 - 3.14159265;

    vec3 facetN = vec3(sin(thetaC) * cos(phiC), cos(thetaC), sin(thetaC) * sin(phiC));
    float angErr = acos(clamp(dot(Hlocal, facetN), -1.0, 1.0));
    float spot = 1.0 - smoothstep(halfAngle, halfAngle + shoulder, angErr);
    if (spot > 0.001) {
      float tileVar = mix(0.72, 1.0, mbHashFacet(vec2(latIdx, phiIdx)));
      accum += cw.rgb * (cw.w * spot * tileVar * facing * atten * 1.45);
    }
  }
  return accum * uMirrorBallGate;
}
`;

export function attachMirrorBallRoomDotsHook(
  material: THREE.MeshStandardMaterial,
  uniforms: MirrorBallRoomDotUniforms,
): void {
  if (hasShaderHook(material, ROOM_DOTS_HOOK_ID)) return;
  registerShaderHook(material, {
    id: ROOM_DOTS_HOOK_ID,
    cacheKey: ROOM_DOTS_CACHE_KEY,
    order: 26,
    patch(shader) {
      applyAtomicShaderPatch(shader, ROOM_DOTS_HOOK_ID, {
        uniforms: {
          uMirrorBallCenter: uniforms.uMirrorBallCenter,
          uMirrorBallInvRot: uniforms.uMirrorBallInvRot,
          uMirrorBallNLat: uniforms.uMirrorBallNLat,
          uMirrorBallBeamCount: uniforms.uMirrorBallBeamCount,
          uMirrorBallBeamInc: uniforms.uMirrorBallBeamInc,
          uMirrorBallBeamColWeight: uniforms.uMirrorBallBeamColWeight,
          uMirrorBallGate: uniforms.uMirrorBallGate,
        },
        vertex: [
          {
            label: 'vp',
            anchor: '#include <common>',
            replacement: `#include <common>\nvarying vec3 vMirrorDotWorld;\nvarying vec3 vMirrorDotNormal;`,
          },
          {
            label: 'vpos',
            anchor: '#include <project_vertex>',
            replacement: `vec4 mbWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mbWp = instanceMatrix * mbWp;
#endif
mbWp = modelMatrix * mbWp;
vMirrorDotWorld = mbWp.xyz;
vec3 mbWn = objectNormal;
#ifdef USE_INSTANCING
  mbWn = mat3( instanceMatrix ) * mbWn;
#endif
vMirrorDotNormal = normalize( mat3( modelMatrix ) * mbWn );
#include <project_vertex>`,
          },
        ],
        fragment: [
          {
            label: 'fp',
            anchor: '#include <common>',
            replacement: `#include <common>\n${ROOM_DOTS_GLSL}`,
          },
          {
            label: 'fo',
            anchor: '#include <opaque_fragment>',
            replacement: `outgoingLight += evaluateMirrorBallRoomDots(vMirrorDotWorld, vMirrorDotNormal);
#include <opaque_fragment>`,
          },
        ],
      });
    },
  });
}

export function detachMirrorBallRoomDotsHook(material: THREE.MeshStandardMaterial): void {
  unregisterShaderHook(material, ROOM_DOTS_HOOK_ID);
}

const SPARKLE_FAN_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const SPARKLE_FAN_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    #include <clipping_planes_fragment>
    if (uIntensity <= 0.001) discard;
    float edge = 1.0 - smoothstep(0.0, 0.5, abs(vUv.x - 0.5));
    float falloff = (1.0 - smoothstep(0.1, 1.0, vUv.y)) * smoothstep(0.0, 0.12, vUv.y);
    gl_FragColor = vec4(uColor, clamp(edge * falloff * uIntensity * 0.22, 0.0, 0.45));
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

export interface VenueReflectionStats {
  readonly active: boolean;
  readonly facetCount: number;
  readonly sphereTriangles: number;
  readonly activeBeamCount: number;
  readonly effectiveRpm: number;
  readonly hasStaticCubemap: boolean;
  readonly hasAerialSparkleFan: boolean;
}

/**
 * Lazy-loaded Venue Reflection System owning:
 *  - Procedural faceted mirror ball (1,472 tris) + finite beam-cone coupling + room-dot receiver uniforms.
 *  - Optional 192-tri aerial sparkle fan (haze >= 0.15, blackout-gated).
 *  - Static-only 128x128 cubemap probe captured outside XR frames (Fable Edit 29) excluding preview beams/glare.
 */
export class VenueReflectionSystem {
  readonly group = withExportRole(new THREE.Group(), 'preview');
  readonly roomDotUniforms: MirrorBallRoomDotUniforms;

  private ballMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> | null = null;
  private sparkleFan: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private cubeRenderTarget: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCamera: THREE.CubeCamera | null = null;
  private lattice: MirrorBallLatticeSpec = computeMirrorBallLattice(0.40, 0.02);
  private attachedMaterials = new Set<THREE.MeshStandardMaterial>();
  private active = false;
  private requestedRpm = 1.5;
  private effectiveRpm = 0;
  private activeBeamCount = 0;
  private angleRad = 0;
  private readonly ballRotMat3 = new THREE.Matrix3();
  private readonly invRotMat3 = new THREE.Matrix3();
  private readonly rotMat4 = new THREE.Matrix4();

  constructor(private readonly scene: THREE.Scene) {
    this.group.name = 'Venue reflection system';
    this.scene.add(this.group);
    const incs = Array.from({ length: 8 }, () => new THREE.Vector3(0, -1, 0));
    const cols = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));
    this.roomDotUniforms = {
      uMirrorBallCenter: { value: new THREE.Vector3(0, 7.2, 2.5) },
      uMirrorBallInvRot: { value: this.invRotMat3 },
      uMirrorBallNLat: { value: this.lattice.nLat },
      uMirrorBallBeamCount: { value: 0 },
      uMirrorBallBeamInc: { value: incs },
      uMirrorBallBeamColWeight: { value: cols },
      uMirrorBallGate: { value: 0 },
    };
  }

  /** Activate or disable the mirror ball and attach/detach receiver room-dot hooks. */
  configure(
    enabled: boolean,
    options?: {
      position?: THREE.Vector3;
      radiusM?: number;
      tileSizeM?: number;
      rpm?: number;
      isXrStandalone?: boolean;
      aerialSparkleFan?: boolean;
      receivers?: readonly THREE.MeshStandardMaterial[];
    },
  ): void {
    this.active = Boolean(enabled);
    if (!this.active) {
      this.clearMeshes();
      this.detachAllReceivers();
      this.cubeRenderTarget?.dispose();
      this.cubeRenderTarget = null;
      this.cubeCamera = null;
      this.roomDotUniforms.uMirrorBallBeamCount.value = 0;
      this.roomDotUniforms.uMirrorBallGate.value = 0;
      this.activeBeamCount = 0;
      this.effectiveRpm = 0;
      return;
    }

    const pos = options?.position ?? new THREE.Vector3(0, 7.2, 2.5);
    const radiusM = options?.radiusM ?? 0.40;
    const tileSizeM = options?.tileSizeM ?? 0.02;
    this.requestedRpm = options?.rpm ?? 1.5;
    this.lattice = computeMirrorBallLattice(radiusM, tileSizeM, options?.isXrStandalone ? 32 : undefined);
    this.roomDotUniforms.uMirrorBallCenter.value.copy(pos);
    this.roomDotUniforms.uMirrorBallNLat.value = this.lattice.nLat;

    this.clearMeshes();

    const sphereGeo = new THREE.SphereGeometry(this.lattice.radiusM, MIRROR_BALL_DEFAULT_SEG_W, MIRROR_BALL_DEFAULT_SEG_H);
    const sphereMat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: MIRROR_BALL_SURFACE_VERT,
      fragmentShader: MIRROR_BALL_SURFACE_FRAG,
      uniforms: {
        uNLat: { value: this.lattice.nLat },
        uBallRot: { value: this.ballRotMat3 },
        uBeamCount: this.roomDotUniforms.uMirrorBallBeamCount,
        uBeamInc: this.roomDotUniforms.uMirrorBallBeamInc,
        uBeamColWeight: this.roomDotUniforms.uMirrorBallBeamColWeight,
        uMasterGate: this.roomDotUniforms.uMirrorBallGate,
        uEnvCube: { value: this.cubeRenderTarget?.texture ?? null },
        uHasEnvCube: { value: this.cubeRenderTarget ? 1.0 : 0.0 },
        uProbePos: { value: pos.clone() },
        uBoxMin: { value: new THREE.Vector3(-18, 0, -14) },
        uBoxMax: { value: new THREE.Vector3(18, 16, 22) },
      },
      toneMapped: true,
    });
    this.ballMesh = withExportRole(new THREE.Mesh(sphereGeo, sphereMat), 'preview');
    this.ballMesh.name = 'Faceted disco mirror ball';
    this.ballMesh.position.copy(pos);
    this.group.add(this.ballMesh);

    if (options?.aerialSparkleFan) {
      // Optional 192-triangle radial sparkle fan (96 quads -> 192 tris, 1 draw).
      const rayCount = 96;
      const positions = new Float32Array(rayCount * 4 * 3);
      const uvs = new Float32Array(rayCount * 4 * 2);
      const indices: number[] = [];
      for (let i = 0; i < rayCount; i++) {
        const y = 1 - (i / (rayCount - 1)) * 2;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const golden = i * 2.39996323;
        const dx = Math.cos(golden) * r;
        const dz = Math.sin(golden) * r;
        const dir = new THREE.Vector3(dx, y, dz).normalize();
        const side = new THREE.Vector3(0, 1, 0).cross(dir);
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0).cross(dir);
        side.normalize();

        const len = 3.6;
        const wNear = 0.02;
        const wFar = 0.14;
        const v0 = i * 4;
        const p0 = dir.clone().multiplyScalar(this.lattice.radiusM);
        const p1 = dir.clone().multiplyScalar(this.lattice.radiusM + len);
        const corners = [
          p0.clone().addScaledVector(side, -wNear),
          p0.clone().addScaledVector(side,  wNear),
          p1.clone().addScaledVector(side,  wFar),
          p1.clone().addScaledVector(side, -wFar),
        ];
        const uvPairs = [[0, 0], [1, 0], [1, 1], [0, 1]];
        for (let c = 0; c < 4; c++) {
          positions[(v0 + c) * 3] = corners[c].x;
          positions[(v0 + c) * 3 + 1] = corners[c].y;
          positions[(v0 + c) * 3 + 2] = corners[c].z;
          uvs[(v0 + c) * 2] = uvPairs[c][0];
          uvs[(v0 + c) * 2 + 1] = uvPairs[c][1];
        }
        indices.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
      }
      const fanGeo = new THREE.BufferGeometry();
      fanGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      fanGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      fanGeo.setIndex(indices);
      fanGeo.computeBoundingSphere();

      const fanMat = new THREE.ShaderMaterial({
        clipping: true,
        vertexShader: SPARKLE_FAN_VERT,
        fragmentShader: SPARKLE_FAN_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(1, 1, 1) },
          uIntensity: { value: 0 },
        },
        transparent: true,
        depthTest: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: true,
      });
      this.sparkleFan = withExportRole(new THREE.Mesh(fanGeo, fanMat), 'preview');
      this.sparkleFan.name = 'Mirror ball aerial sparkle fan';
      this.sparkleFan.position.copy(pos);
      this.group.add(this.sparkleFan);
    }

    this.setReceivers(options?.receivers ?? []);
  }

  /** Put the dots on exactly these materials. One that already has them keeps its compiled shader. */
  setReceivers(receivers: readonly THREE.MeshStandardMaterial[]): void {
    for (const mat of this.attachedMaterials) {
      if (receivers.includes(mat)) continue;
      detachMirrorBallRoomDotsHook(mat);
      this.attachedMaterials.delete(mat);
    }
    for (const mat of receivers) {
      attachMirrorBallRoomDotsHook(mat, this.roomDotUniforms);
      this.attachedMaterials.add(mat);
    }
  }

  /**
   * Immediately dispose and release any static desktop 128x128 cubemap probe and CubeCamera,
   * clearing `uEnvCube` and `uHasEnvCube` on the mirror sphere material.
   * Safe to invoke repeatedly, including during a pending WebXR lease prior to the first XR frame.
   */
  releaseStaticProbe(): boolean {
    const hadProbe = this.cubeRenderTarget !== null || this.cubeCamera !== null;
    if (this.cubeRenderTarget) {
      this.cubeRenderTarget.dispose();
      this.cubeRenderTarget = null;
    }
    this.cubeCamera = null;
    if (this.ballMesh) {
      const uniforms = this.ballMesh.material.uniforms;
      if (uniforms.uEnvCube) uniforms.uEnvCube.value = null;
      if (uniforms.uHasEnvCube) uniforms.uHasEnvCube.value = 0.0;
    }
    return hadProbe;
  }

  /**
   * Static-only 128x128 cubemap probe capture executed ONLY outside XR (Fable Edit 29).
   * Preserves and restores render target, viewport, scissor, and hidden preview meshes in `finally`.
   */
  captureStaticProbe(renderer: THREE.WebGLRenderer, previewRootsToExclude: readonly THREE.Object3D[] = []): boolean {
    if (!this.active || !this.ballMesh || renderer.xr.isPresenting || renderer.xr.enabled) return false;
    if (!this.cubeRenderTarget) {
      this.cubeRenderTarget = new THREE.WebGLCubeRenderTarget(128, {
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
      });
      this.cubeRenderTarget.texture.name = 'stageforge-static-reflection-cube-128';
      this.cubeCamera = new THREE.CubeCamera(0.25, 65, this.cubeRenderTarget);
    }
    this.cubeCamera!.position.copy(this.roomDotUniforms.uMirrorBallCenter.value);

    const prevTarget = renderer.getRenderTarget();
    const prevViewport = new THREE.Vector4();
    const prevScissor = new THREE.Vector4();
    const prevScissorTest = renderer.getScissorTest();
    renderer.getViewport(prevViewport);
    renderer.getScissor(prevScissor);

    const hiddenStates: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    const hiddenSet = new Set<THREE.Object3D>();
    const hide = (obj: THREE.Object3D) => {
      if (hiddenSet.has(obj) || !obj.visible) return;
      hiddenSet.add(obj);
      hiddenStates.push({ obj, vis: obj.visible });
      obj.visible = false;
    };
    hide(this.group);
    for (const root of previewRootsToExclude) hide(root);
    // Exclude EVERY preview-tagged additive/volumetric emitter (beams, lasers, particles, ILDA, glare, shadows)
    // while keeping scene lights enabled so the venue stays properly lit without shader light-hash recompiles.
    this.scene.traverse((obj) => {
      if (obj.userData.exportRole === 'preview' && !(obj as THREE.Light).isLight && !obj.parent?.userData.staticDeck) {
        hide(obj);
      }
    });

    try {
      this.cubeCamera!.update(renderer, this.scene);
      if (this.ballMesh) {
        this.ballMesh.material.uniforms.uEnvCube.value = this.cubeRenderTarget.texture;
        this.ballMesh.material.uniforms.uHasEnvCube.value = 1.0;
      }
      return true;
    } finally {
      for (const entry of hiddenStates) entry.obj.visible = entry.vis;
      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(prevViewport);
      renderer.setScissor(prevScissor);
      renderer.setScissorTest(prevScissorTest);
    }
  }

  update(
    dtSec: number,
    candidates: readonly MirrorBallCandidateBeam[],
    previewMaster: number,
    blackout: boolean,
    isXr: boolean,
    hazeLevel: number,
    allowedInCurrentXrMode: boolean,
    allowSparkleFan = true,
  ): void {
    if (!this.active || !this.ballMesh) return;
    // Main-app VR gate (Fable Edit 24): hide the mirror ball group completely when disallowed.
    this.group.visible = allowedInCurrentXrMode;
    const gate = allowedInCurrentXrMode && !blackout && previewMaster > 0.001 ? previewMaster : 0;
    this.roomDotUniforms.uMirrorBallGate.value = gate;

    if (gate <= 0.001) {
      this.roomDotUniforms.uMirrorBallBeamCount.value = 0;
      this.activeBeamCount = 0;
      this.effectiveRpm = 0;
      if (this.sparkleFan) {
        this.sparkleFan.visible = false;
        this.sparkleFan.material.uniforms.uIntensity.value = 0;
      }
      return;
    }

    const coupled = selectMirrorBallBeams(
      this.roomDotUniforms.uMirrorBallCenter.value,
      this.lattice.radiusM,
      candidates,
      isXr ? MIRROR_BALL_MAX_BEAMS_XR : MIRROR_BALL_MAX_BEAMS_DESKTOP,
    );
    this.activeBeamCount = coupled.length;
    this.roomDotUniforms.uMirrorBallBeamCount.value = coupled.length;

    const incs = this.roomDotUniforms.uMirrorBallBeamInc.value;
    const cols = this.roomDotUniforms.uMirrorBallBeamColWeight.value;
    let avgR = 0, avgG = 0, avgB = 0, totalW = 0;
    for (let i = 0; i < coupled.length; i++) {
      const c = coupled[i];
      incs[i].set(c.incidentX, c.incidentY, c.incidentZ);
      cols[i].set(c.r, c.g, c.b, c.weight);
      avgR += c.r * c.weight;
      avgG += c.g * c.weight;
      avgB += c.b * c.weight;
      totalW += c.weight;
    }

    this.effectiveRpm = coupled.length > 0
      ? clampMirrorBallRpm(this.requestedRpm, this.lattice.nEq, coupled.length)
      : Math.min(this.requestedRpm, 1.5);
    const safeDt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(0.25, dtSec) : 0;
    this.angleRad = (this.angleRad + (this.effectiveRpm / 60) * Math.PI * 2 * safeDt) % (Math.PI * 2);
    this.ballMesh.rotation.y = this.angleRad;
    this.rotMat4.makeRotationY(this.angleRad);
    this.ballRotMat3.setFromMatrix4(this.rotMat4);
    this.rotMat4.makeRotationY(-this.angleRad);
    this.invRotMat3.setFromMatrix4(this.rotMat4);

    if (this.sparkleFan) {
      const showFan = allowSparkleFan && coupled.length > 0 && hazeLevel >= 0.15;
      this.sparkleFan.visible = showFan;
      if (showFan && totalW > 0.001) {
        this.sparkleFan.rotation.y = this.angleRad;
        (this.sparkleFan.material.uniforms.uColor.value as THREE.Color).setRGB(avgR / totalW, avgG / totalW, avgB / totalW);
        this.sparkleFan.material.uniforms.uIntensity.value = Math.min(1.0, totalW * gate * hazeLevel);
      } else {
        this.sparkleFan.material.uniforms.uIntensity.value = 0;
      }
    }
  }

  private clearMeshes(): void {
    if (this.ballMesh) {
      this.ballMesh.removeFromParent();
      this.ballMesh.geometry.dispose();
      this.ballMesh.material.dispose();
      this.ballMesh = null;
    }
    if (this.sparkleFan) {
      this.sparkleFan.removeFromParent();
      this.sparkleFan.geometry.dispose();
      this.sparkleFan.material.dispose();
      this.sparkleFan = null;
    }
  }

  private detachAllReceivers(): void {
    for (const mat of this.attachedMaterials) {
      detachMirrorBallRoomDotsHook(mat);
    }
    this.attachedMaterials.clear();
  }

  getStats(): VenueReflectionStats {
    const tris = this.ballMesh?.geometry.index ? this.ballMesh.geometry.index.count / 3 : 0;
    return {
      active: this.active,
      facetCount: this.active ? this.lattice.totalFacets : 0,
      sphereTriangles: tris,
      activeBeamCount: this.activeBeamCount,
      effectiveRpm: this.effectiveRpm,
      hasStaticCubemap: this.cubeRenderTarget !== null,
      hasAerialSparkleFan: this.sparkleFan !== null && this.sparkleFan.visible,
    };
  }

  dispose(): void {
    this.clearMeshes();
    this.detachAllReceivers();
    this.cubeRenderTarget?.dispose();
    this.cubeRenderTarget = null;
    this.cubeCamera = null;
    this.group.removeFromParent();
  }
}
