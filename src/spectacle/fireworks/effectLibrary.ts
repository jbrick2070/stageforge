import type { FireworkFamily } from '../../types/spectacleTypes';
import { hash01 } from '../core/spectacleMath';

/**
 * Wave F3 outdoor sky-firework effect library (lazy chunk, pure: no clocks, no randomness, no three.js).
 *
 * Closed-form linear-drag kinematics (`g = (0, -9.81, 0)`, per-family drag constant `k`):
 *   p(τ) = p0 + (v0 / k)(1 − e^(−kτ)) + g (τ / k − (1 − e^(−kτ)) / k²)
 *   v(τ) = v0 e^(−kτ) + (g / k)(1 − e^(−kτ))
 * plus deterministic burst construction for all 9 frozen v24 families. Every star is a pure function of
 * `(shell, starIndex, τ)` — crossette children are spawned analytically from the parent's `(p(τs), v(τs))` — so a
 * direct seek to any show time renders exactly what a linear playthrough renders. VIRTUAL PREVIEW ONLY.
 */
export const FIREWORKS_SENTINEL = 'stageforge.spectacle.fireworks.v1';

export const FIREWORK_FAMILIES: readonly FireworkFamily[] = Object.freeze([
  'peony', 'chrysanthemum', 'willow', 'brocade', 'crossette', 'mine', 'comet', 'ring', 'palm',
]);

export const FIREWORK_GRAVITY_MPS2 = 9.81;
export const FIREWORK_CALIBER_MIN_MM = 25;
export const FIREWORK_CALIBER_MAX_MM = 300;
/** Burst diameter per shell caliber (m / mm); `sizeM` is the schema burst diameter. */
export const FIREWORK_SIZE_PER_CALIBER = 0.6;
/** Star count anchors: 75 mm ≈ 80 stars, 300 mm ≈ 600 stars (`n = 80 (c / 75)^(ln 7.5 / ln 4)`). */
export const FIREWORK_STARS_AT_75MM = 80;
export const FIREWORK_STARS_MAX = 600;
const STAR_EXPONENT = Math.log(7.5) / Math.log(4);
/** Per-shell star cap by render tier. */
export const FIREWORK_TIER_STAR_CAP: Readonly<Record<string, number>> = Object.freeze({ high: 600, low: 200 });
/** Fixed bisection iterations of the lift-time solver (deterministic, ≈ 1e-14 s resolution on a 10 s bracket). */
export const LIFT_SOLVER_ITERATIONS = 48;
/** Burst glitter rate for brocade (`hash(id, floor(τ · 30))`). */
export const BROCADE_GLITTER_HZ = 30;
/** Sky-flash decay constant (s): each burst adds `L · e^(−(t − tb) / 120 ms)` to the `'fireworks'` room channel. */
export const SKY_FLASH_TAU_S = 0.12;
/** Sky flash is evaluated for this long after a burst (5 τ ≈ 0.7 % residual). */
export const SKY_FLASH_WINDOW_S = 0.6;

/** Star role codes (instance attribute `iA.z`). */
export const STAR_ROLE = Object.freeze({ star: 0, parent: 1, child: 2, cometTail: 3 });

export interface FireworkFamilyProfile {
  /** Shader family code (index into `FIREWORK_FAMILIES`). */
  code: number;
  /** Star drag constant `k` (1/s). */
  k: number;
  /** Nominal star life (s) after the break (crossette: parent + child). */
  lifeS: number;
  /** ± fractional per-star life jitter. */
  lifeJitter: number;
  /** Star count multiplier against the caliber count. */
  starFactor: number;
  /** Trail quads per shell (velocity-stretched streaks), before the per-shell star count clamp. */
  trails: number;
  /** Trail stretch window (s): a streak spans `p(τ − stretch) → p(τ)`. */
  trailStretchS: number;
  /** Star speed range as a fraction of `k · R` (R = burst radius). */
  speedMin: number;
  speedMax: number;
  /** World star size (m) at the 75 mm reference. */
  starSizeM: number;
  /** Relative sky-flash strength. */
  flash: number;
  /** Colour pull towards gold / warm (0 = authored colour). */
  warm: number;
}

const P = (code: number, o: Omit<FireworkFamilyProfile, 'code'>): FireworkFamilyProfile => Object.freeze({ code, ...o });

export const FIREWORK_FAMILY_PROFILES: Readonly<Record<FireworkFamily, FireworkFamilyProfile>> = Object.freeze({
  peony: P(0, { k: 1.1, lifeS: 2.0, lifeJitter: 0.1, starFactor: 1, trails: 0, trailStretchS: 0, speedMin: 0.94, speedMax: 1, starSizeM: 0.9, flash: 1, warm: 0 }),
  chrysanthemum: P(1, { k: 1.0, lifeS: 2.4, lifeJitter: 0.1, starFactor: 1, trails: 64, trailStretchS: 0.18, speedMin: 0.92, speedMax: 1, starSizeM: 0.8, flash: 1, warm: 0.15 }),
  willow: P(2, { k: 2.6, lifeS: 5.0, lifeJitter: 0.2, starFactor: 0.6, trails: 64, trailStretchS: 0.6, speedMin: 0.85, speedMax: 1, starSizeM: 0.7, flash: 0.8, warm: 0.75 }),
  brocade: P(3, { k: 1.6, lifeS: 3.5, lifeJitter: 0.12, starFactor: 0.8, trails: 32, trailStretchS: 0.35, speedMin: 0.9, speedMax: 1, starSizeM: 0.75, flash: 0.9, warm: 0.5 }),
  crossette: P(4, { k: 1.2, lifeS: 2.2, lifeJitter: 0.05, starFactor: 1, trails: 0, trailStretchS: 0, speedMin: 0.75, speedMax: 0.8, starSizeM: 0.85, flash: 1, warm: 0 }),
  mine: P(5, { k: 1.4, lifeS: 1.6, lifeJitter: 0.15, starFactor: 0.5, trails: 0, trailStretchS: 0, speedMin: 0.6, speedMax: 1, starSizeM: 0.6, flash: 0.35, warm: 0 }),
  comet: P(6, { k: 0.35, lifeS: 0.6, lifeJitter: 0, starFactor: 0, trails: 24, trailStretchS: 0.05, speedMin: 1, speedMax: 1, starSizeM: 1.6, flash: 0.2, warm: 0.2 }),
  ring: P(7, { k: 1.2, lifeS: 1.8, lifeJitter: 0.05, starFactor: 0.5, trails: 0, trailStretchS: 0, speedMin: 1, speedMax: 1, starSizeM: 0.9, flash: 0.9, warm: 0 }),
  palm: P(8, { k: 1.5, lifeS: 3.0, lifeJitter: 0.1, starFactor: 1, trails: 64, trailStretchS: 0.45, speedMin: 0.55, speedMax: 1, starSizeM: 1.1, flash: 1, warm: 0.35 }),
});

/** Crossette split age after the break (s) and child speed fraction. */
export const CROSSETTE_SPLIT_S = 0.9;
export const CROSSETTE_CHILD_SPEED = 0.55;
export const CROSSETTE_CHILDREN = 4;
/** Mine fan half angle (deg) and palm arm cap half angle (deg). */
export const MINE_CONE_HALF_DEG = 28;
export const PALM_CAP_HALF_DEG = 70;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const GOLD: readonly [number, number, number] = [1, 0.62, 0.18];

export type Vec3 = [number, number, number];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

/** Closed-form drag position (writes into `out`). `k > 0`. */
export function dragPosition(p0: readonly number[], v0: readonly number[], k: number, tau: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const e = 1 - Math.exp(-k * tau);
  const gy = -FIREWORK_GRAVITY_MPS2 * (tau / k - e / (k * k));
  out[0] = p0[0] + (v0[0] / k) * e;
  out[1] = p0[1] + (v0[1] / k) * e + gy;
  out[2] = p0[2] + (v0[2] / k) * e;
  return out;
}

/** Closed-form drag velocity (writes into `out`). */
export function dragVelocity(v0: readonly number[], k: number, tau: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const d = Math.exp(-k * tau);
  out[0] = v0[0] * d;
  out[1] = v0[1] * d - (FIREWORK_GRAVITY_MPS2 / k) * (1 - d);
  out[2] = v0[2] * d;
  return out;
}

export const clampCaliberMm = (mm: number) => clamp(mm, FIREWORK_CALIBER_MIN_MM, FIREWORK_CALIBER_MAX_MM);
export const caliberFromSizeM = (sizeM: number) => clampCaliberMm(sizeM / FIREWORK_SIZE_PER_CALIBER);
export const sizeFromCaliberMm = (mm: number) => clamp(Math.round(clampCaliberMm(mm) * FIREWORK_SIZE_PER_CALIBER * 10) / 10, 1, 200);

/** Shell muzzle speed (m/s) and shell drag constant (1/s) for a caliber. */
export const shellMuzzleSpeed = (mm: number) => 25 + 0.6 * clampCaliberMm(mm);
export const shellDragK = (mm: number) => 0.25 * Math.sqrt(75 / clampCaliberMm(mm));

/** Height (m) of a vertical shell at `tau` s. */
function shellHeightAt(speed: number, k: number, tau: number): number {
  const e = 1 - Math.exp(-k * tau);
  return (speed / k) * e - FIREWORK_GRAVITY_MPS2 * (tau / k - e / (k * k));
}

/**
 * Deterministic lift time (ms) for a vertical shell of `caliberMm` to reach `heightM`: fixed-iteration bisection on
 * `p_y(τ) = heightM` over `[0, τ_apex]` (p_y is monotonic there). Heights above the apex return the apex time.
 */
export function solveLiftTimeMs(heightM: number, caliberMm: number): number {
  const h = clamp(heightM, 0, 1000);
  const speed = shellMuzzleSpeed(caliberMm);
  const k = shellDragK(caliberMm);
  const apex = Math.log(1 + (k * speed) / FIREWORK_GRAVITY_MPS2) / k;
  if (h <= 0) return 0;
  if (h >= shellHeightAt(speed, k, apex)) return Math.round(apex * 1000);
  let lo = 0;
  let hi = apex;
  for (let i = 0; i < LIFT_SOLVER_ITERATIONS; i++) {
    const mid = (lo + hi) / 2;
    if (shellHeightAt(speed, k, mid) < h) lo = mid;
    else hi = mid;
  }
  return Math.round(((lo + hi) / 2) * 1000);
}

/** Caliber star count (`75 mm → 80`, `300 mm → 600`). */
export function starCountForCaliber(caliberMm: number): number {
  return clamp(Math.round(FIREWORK_STARS_AT_75MM * Math.pow(clampCaliberMm(caliberMm) / 75, STAR_EXPONENT)), 1, FIREWORK_STARS_MAX);
}

export function tierStarCap(tier: string | undefined): number {
  return FIREWORK_TIER_STAR_CAP[tier ?? 'high'] ?? FIREWORK_TIER_STAR_CAP.high;
}

/** Palm arm count for a caliber (5..12). */
export const palmArms = (caliberMm: number) => clamp(Math.round(5 + clampCaliberMm(caliberMm) / 50), 5, 12);

/** Requested star quads (crossette parents + 4 children each, palm arms × stars per arm) for a family / caliber / tier. */
export function familyStarCount(family: FireworkFamily, caliberMm: number, tierCap = FIREWORK_STARS_MAX): number {
  const base = Math.min(starCountForCaliber(caliberMm), Math.max(1, Math.floor(tierCap)));
  const profile = FIREWORK_FAMILY_PROFILES[family];
  switch (family) {
    case 'comet':
      return 0;
    case 'crossette':
      return Math.max(2, Math.floor(base / (CROSSETTE_CHILDREN + 1))) * (CROSSETTE_CHILDREN + 1);
    case 'palm': {
      const arms = palmArms(caliberMm);
      return arms * Math.max(3, Math.round((base * 0.25) / arms));
    }
    case 'ring':
      return Math.max(12, Math.round(base * profile.starFactor));
    default:
      return Math.max(4, Math.round(base * profile.starFactor));
  }
}

/** Snap a (scaled / trimmed) star count to the family's structure (crossette: parent + 4 children; comet: none). */
export function normalizeStarCount(family: FireworkFamily, n: number): number {
  const count = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  if (family === 'comet') return 0;
  if (family === 'crossette') return Math.floor(count / (CROSSETTE_CHILDREN + 1)) * (CROSSETTE_CHILDREN + 1);
  return count;
}

/** Trail quads requested for a shell with `stars` stars. */
export function familyTrailCount(family: FireworkFamily, stars: number): number {
  const trails = FIREWORK_FAMILY_PROFILES[family].trails;
  return family === 'comet' ? trails : Math.min(trails, stars);
}

/** Authored colour with the family's warm / gold pull (linear RGB 0..1). */
export function familyColor(family: FireworkFamily, rgb: readonly number[]): Vec3 {
  const w = FIREWORK_FAMILY_PROFILES[family].warm;
  return [0, 1, 2].map((i) => clamp((rgb[i] ?? 1) * (1 - w) + GOLD[i] * w, 0, 1)) as Vec3;
}

/** Orthonormal basis `(u, v)` perpendicular to unit `n`. */
export function perpendicularBasis(n: readonly number[]): [Vec3, Vec3] {
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u: Vec3 = [ref[1] * n[2] - ref[2] * n[1], ref[2] * n[0] - ref[0] * n[2], ref[0] * n[1] - ref[1] * n[0]];
  const ul = Math.hypot(u[0], u[1], u[2]) || 1;
  u[0] /= ul; u[1] /= ul; u[2] /= ul;
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u, v];
}

/** Direction on the cap of half-angle `halfRad` around `axis` (Fibonacci-stratified index `i` of `n`). */
function capDirection(axis: readonly number[], halfRad: number, i: number, n: number, phase: number, out: Vec3): Vec3 {
  const [u, v] = perpendicularBasis(axis);
  const c = 1 - (1 - Math.cos(halfRad)) * ((i + 0.5) / n);
  const s = Math.sqrt(Math.max(0, 1 - c * c));
  const phi = i * GOLDEN_ANGLE + phase;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  for (let a = 0; a < 3; a++) out[a] = axis[a] * c + (u[a] * cp + v[a] * sp) * s;
  return out;
}

/** Stratified Fibonacci-sphere direction `i` of `n` (seeded rotation + in-stratum jitter). */
export function fibonacciSphereDirection(i: number, n: number, seed: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const jitter = (hash01(seed, i * 2 + 7) - 0.5) * 0.6;
  const y = 1 - (2 * (i + 0.5 + jitter)) / n;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const phi = i * GOLDEN_ANGLE + hash01(seed, 1) * Math.PI * 2;
  out[0] = Math.cos(phi) * r;
  out[1] = y;
  out[2] = Math.sin(phi) * r;
  return out;
}

/** Floats per star record in `buildBurstStars` output. */
export const STAR_RECORD_FLOATS = 9;

/**
 * Inputs of one shell's burst: `axis` = the event direction in world space (ring normal, mine / palm cap axis),
 * `radiusM` = half the burst diameter, `seed` = the shell's 32-bit seed.
 */
export interface BurstSpec {
  family: FireworkFamily;
  stars: number;
  radiusM: number;
  axis: readonly number[];
  seed: number;
  caliberMm: number;
}

/**
 * Deterministic burst construction. Returns `stars × 9` floats per star:
 * `[role, v0x, v0y, v0z, seed01, offX, offY, offZ, lifeMul]` — `v0` relative to the shell, `off` = start offset from
 * the break point (crossette children start at the parent's analytic `p(τs)` with `v(τs) + childDir · speed`).
 */
export function buildBurstStars(spec: BurstSpec): Float32Array {
  const { family, seed } = spec;
  const profile = FIREWORK_FAMILY_PROFILES[family];
  const n = Math.max(0, Math.floor(spec.stars));
  const out = new Float32Array(n * STAR_RECORD_FLOATS);
  if (n === 0) return out;
  const k = profile.k;
  const speed = k * Math.max(0.5, spec.radiusM);
  const axisLen = Math.hypot(spec.axis[0], spec.axis[1], spec.axis[2]) || 1;
  const axis: Vec3 = [spec.axis[0] / axisLen, spec.axis[1] / axisLen, spec.axis[2] / axisLen];
  const dir: Vec3 = [0, 0, 0];
  const phase = hash01(seed, 3) * Math.PI * 2;
  const write = (i: number, role: number, v: readonly number[], off: readonly number[], s01: number, lifeMul: number) => {
    const o = i * STAR_RECORD_FLOATS;
    out[o] = role;
    out[o + 1] = v[0];
    out[o + 2] = v[1];
    out[o + 3] = v[2];
    out[o + 4] = s01;
    out[o + 5] = off[0];
    out[o + 6] = off[1];
    out[o + 7] = off[2];
    out[o + 8] = lifeMul;
  };
  const zero: Vec3 = [0, 0, 0];
  const speedMul = (i: number) => profile.speedMin + (profile.speedMax - profile.speedMin) * hash01(seed, i * 5 + 11);
  const lifeMul = (i: number) => 1 + profile.lifeJitter * (2 * hash01(seed, i * 5 + 13) - 1);

  if (family === 'crossette') {
    const parents = n / (CROSSETTE_CHILDREN + 1);
    const vs: Vec3 = [0, 0, 0];
    const ps: Vec3 = [0, 0, 0];
    for (let i = 0; i < parents; i++) {
      fibonacciSphereDirection(i, parents, seed, dir);
      const m = speed * speedMul(i);
      const v0: Vec3 = [dir[0] * m, dir[1] * m, dir[2] * m];
      write(i, STAR_ROLE.parent, v0, zero, hash01(seed, i * 5 + 17), 1);
      // Analytic split: each parent's state at τs seeds 4 children (seek-invariant).
      dragPosition(zero, v0, k, CROSSETTE_SPLIT_S, ps);
      dragVelocity(v0, k, CROSSETTE_SPLIT_S, vs);
      const vl = Math.hypot(vs[0], vs[1], vs[2]);
      const [u, v] = perpendicularBasis(vl > 1e-6 ? [vs[0] / vl, vs[1] / vl, vs[2] / vl] : axis);
      const alpha = hash01(seed, i * 5 + 19) * Math.PI * 2;
      for (let c = 0; c < CROSSETTE_CHILDREN; c++) {
        const a = alpha + (c * Math.PI) / 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const cs = speed * CROSSETTE_CHILD_SPEED;
        const vc: Vec3 = [vs[0] + (u[0] * ca + v[0] * sa) * cs, vs[1] + (u[1] * ca + v[1] * sa) * cs, vs[2] + (u[2] * ca + v[2] * sa) * cs];
        const idx = parents + i * CROSSETTE_CHILDREN + c;
        write(idx, STAR_ROLE.child, vc, ps, hash01(seed, idx * 5 + 17), 1);
      }
    }
    return out;
  }

  if (family === 'palm') {
    const arms = palmArms(spec.caliberMm);
    const perArm = Math.max(1, Math.floor(n / arms));
    for (let i = 0; i < n; i++) {
      const arm = Math.min(arms - 1, Math.floor(i / perArm));
      const j = i - arm * perArm;
      capDirection(axis, (PALM_CAP_HALF_DEG * Math.PI) / 180, arm, arms, phase, dir);
      const m = speed * (profile.speedMin + ((profile.speedMax - profile.speedMin) * (j + 0.5)) / perArm);
      write(i, STAR_ROLE.star, [dir[0] * m, dir[1] * m, dir[2] * m], zero, hash01(seed, i * 5 + 17), lifeMul(i));
    }
    return out;
  }

  const [u, v] = perpendicularBasis(axis);
  for (let i = 0; i < n; i++) {
    if (family === 'ring') {
      const a = phase + (i / n) * Math.PI * 2;
      for (let c = 0; c < 3; c++) dir[c] = u[c] * Math.cos(a) + v[c] * Math.sin(a);
    } else if (family === 'mine') {
      capDirection(axis, (MINE_CONE_HALF_DEG * Math.PI) / 180, i, n, phase, dir);
    } else {
      fibonacciSphereDirection(i, n, seed, dir);
    }
    const m = speed * speedMul(i);
    write(i, STAR_ROLE.star, [dir[0] * m, dir[1] * m, dir[2] * m], zero, hash01(seed, i * 5 + 17), lifeMul(i));
  }
  return out;
}

/** Brocade glitter multiplier `0.4 .. 1.6` from `hash(id, floor(τ · 30))` (intensity only — never a flash source). */
export function brocadeGlitter(seed01: number, tau: number): number {
  return 0.4 + 1.2 * hash01(Math.floor(seed01 * 16777216), Math.floor(Math.max(0, tau) * BROCADE_GLITTER_HZ));
}

/** Star alpha envelope at age `tau` for a life `life` (s): quick ignition, family fade-out, hot-white start. */
export function starEnvelope(family: FireworkFamily, tau: number, life: number): number {
  if (!(tau >= 0) || !(life > 0) || tau >= life) return 0;
  const fadeStart = family === 'willow' ? 0.45 : 0.7;
  const t = tau / life;
  const ign = Math.min(1, tau / 0.05);
  const f = Math.min(1, Math.max(0, (t - fadeStart) / (1 - fadeStart)));
  return ign * (1 - f * f * (3 - 2 * f));
}

export interface StarSample {
  visible: boolean;
  x: number;
  y: number;
  z: number;
  alpha: number;
}

/**
 * CPU reference of the star vertex shader: position + alpha of star record `rec` (9 floats at `offset`) of a shell
 * broken at `burst` with drag `k`, life `lifeS`, at age `tau` (s since the break). Used by tests and offline diagnostics.
 */
export function sampleStar(
  family: FireworkFamily, burst: readonly number[], rec: ArrayLike<number>, offset: number, tau: number, lifeS: number,
  out: StarSample = { visible: false, x: 0, y: 0, z: 0, alpha: 0 },
): StarSample {
  const k = FIREWORK_FAMILY_PROFILES[family].k;
  const role = rec[offset];
  const v0 = [rec[offset + 1], rec[offset + 2], rec[offset + 3]];
  const off = [burst[0] + rec[offset + 5], burst[1] + rec[offset + 6], burst[2] + rec[offset + 7]];
  const life = lifeS * rec[offset + 8];
  let age = tau;
  let alpha: number;
  if (role === STAR_ROLE.parent) {
    alpha = age < CROSSETTE_SPLIT_S ? starEnvelope('peony', age, life) : 0;
  } else if (role === STAR_ROLE.child) {
    age = tau - CROSSETTE_SPLIT_S;
    alpha = age >= 0 ? starEnvelope('peony', age, Math.max(0.05, life - CROSSETTE_SPLIT_S)) : 0;
  } else {
    alpha = starEnvelope(family, age, life);
  }
  if (family === 'brocade') alpha *= brocadeGlitter(rec[offset + 4], tau);
  const p = dragPosition(off, v0, k, Math.max(0, age));
  out.visible = alpha > 0;
  out.x = p[0];
  out.y = p[1];
  out.z = p[2];
  out.alpha = alpha;
  return out;
}
