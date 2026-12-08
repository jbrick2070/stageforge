import type { SpectacleLevelKey, SpectacleVec3 } from '../../types/spectacleTypes';

/**
 * Wave F2 pure helpers shared by the flame and fountain subsystems (lazy chunk, no clocks, no randomness).
 */

export type SpectacleInterpolation = 'step' | 'linear' | 'smooth';

export const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
export const clampRange = (v: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Sample ordered `{ atMs, level }` keys at program time `ms` (before the first key = 0; holds the last key). */
export function sampleLevelKeys(keys: readonly SpectacleLevelKey[] | undefined, ms: number, mode: SpectacleInterpolation): number {
  if (!keys || keys.length === 0 || !Number.isFinite(ms) || ms < keys[0].atMs) return 0;
  let lo = 0;
  let hi = keys.length - 1;
  if (ms >= keys[hi].atMs) return clamp01(keys[hi].level);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].atMs <= ms) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[lo + 1];
  if (mode === 'step') return clamp01(a.level);
  let t = (ms - a.atMs) / Math.max(1e-6, b.atMs - a.atMs);
  if (mode === 'smooth') t = t * t * (3 - 2 * t);
  return clamp01(a.level + (b.level - a.level) * t);
}

/** Integer hash → [0, 1) (deterministic per `(a, b)`). */
export function hash01(a: number, b: number): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Stable string hash (fixture ids → per-fixture seeds). */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Blackbody (Tanner Helland fit) → LINEAR RGB in `[0, 1]`, red-normalized. Mirrors `sfBlackbody` in the flame shader.
 */
export function kelvinToLinearRgb(kelvin: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const t = clampRange(kelvin, 800, 12000, 1800) / 100;
  let r = 1;
  let g: number;
  let b: number;
  if (t <= 66) {
    g = clamp01(0.39008157876901960784 * Math.log(t) - 0.63184144378862745098);
    b = t <= 19 ? 0 : clamp01(0.54320678911019607843 * Math.log(t - 10) - 1.19625408914);
  } else {
    r = clamp01(1.29293618606274509804 * Math.pow(t - 60, -0.1332047592));
    g = clamp01(1.12989086089529411765 * Math.pow(t - 60, -0.0755148492));
    b = 1;
  }
  out[0] = Math.pow(r, 2.2);
  out[1] = Math.pow(g, 2.2);
  out[2] = Math.pow(b, 2.2);
  return out;
}

/** Rotate a local vector by yaw (about +Y, local +Z forward) — matches the Studio markers' `YXZ` order. */
export function rotateYaw(x: number, y: number, z: number, yawRad: number, out: SpectacleVec3 = [0, 0, 0]): SpectacleVec3 {
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  out[0] = x * c + z * s;
  out[1] = y;
  out[2] = -x * s + z * c;
  return out;
}

export const DEG = Math.PI / 180;
export const GRAVITY_MPS2 = 9.81;
