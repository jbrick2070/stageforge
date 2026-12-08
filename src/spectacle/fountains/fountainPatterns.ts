import * as THREE from 'three';
import type { FountainPatternKind, SpectacleRgbw } from '../../types/spectacleTypes';
import type { FountainDanceStyle } from '../core/spectacleTypes';

/**
 * Wave F2 pure fountain dance patterns, valve-lag solver and RGBW colour model (lazy chunk; no clocks, no randomness).
 *
 * - `fountainPatternLevel(style, tSec, i, n, bpm)`: closed-form 0..1 jet level for the seven dance styles.
 * - `applyValveLag(...)`: EXACT first-order valve response of a piecewise-linear command sampled on a fixed grid
 *   (`τ·y' = c − y`), so a `96 × 512` float `DataTexture` (`H_eff`, `flow`, `yawRad`, `pitchRad`) lets the jet vertex
 *   shader read `H_eff(t − s·flightTime)` in closed form: travelling waves run along rising / falling jets while every
 *   texel stays a pure function of the show clock (seek-invariant).
 * - `rgbwToLinearRgb(rgbw, intensity)`: StageForge linear RGBW → linear RGB.
 */

export const FOUNTAIN_DANCE_STYLES: readonly FountainDanceStyle[] = Object.freeze([
  'wave', 'chase', 'pulse', 'breathe', 'shoot', 'fan-sweep', 'all-high',
]);

/** Frozen v24 schema pattern kinds (`unison` is the schema spelling of `all-high`). */
export const SCHEMA_FOUNTAIN_PATTERNS: readonly FountainPatternKind[] = Object.freeze(['unison', 'chase', 'wave', 'pulse']);

export function schemaPatternToStyle(kind: FountainPatternKind | string): FountainDanceStyle {
  if (kind === 'unison') return 'all-high';
  return (FOUNTAIN_DANCE_STYLES as readonly string[]).includes(kind) ? (kind as FountainDanceStyle) : 'all-high';
}

/** Schema `periodMs` (one beat) ↔ BPM. */
export const periodMsToBpm = (periodMs: number) => (Number.isFinite(periodMs) && periodMs > 0 ? 60000 / periodMs : 120);
export const bpmToPeriodMs = (bpm: number) => Math.round(Math.min(60000, Math.max(100, 60000 / (Number.isFinite(bpm) && bpm > 0 ? bpm : 120))));

const frac = (x: number) => x - Math.floor(x);
const TAU = Math.PI * 2;

/**
 * Pure closed-form jet level `0..1` for jet `i` of `n` at pattern time `tSec` (BPM `bpm`, one beat per period).
 */
export function fountainPatternLevel(style: FountainDanceStyle, tSec: number, i: number, n: number, bpm: number): number {
  if (!Number.isFinite(tSec) || tSec < 0) return 0;
  const count = Math.max(1, Math.floor(n));
  const idx = Math.min(count - 1, Math.max(0, Math.floor(i)));
  const beat = (tSec * (Number.isFinite(bpm) && bpm > 0 ? bpm : 120)) / 60;
  const u = count > 1 ? idx / count : 0;
  switch (style) {
    case 'wave':
      // One travelling sine crest per 2 beats sweeping across the row.
      return 0.15 + 0.85 * (0.5 + 0.5 * Math.sin(TAU * (beat / 2 - u)));
    case 'chase': {
      // A soft-edged single jet stepping one nozzle per beat.
      const head = frac(beat / count) * count;
      let d = Math.abs(head - idx);
      d = Math.min(d, count - d);
      return 0.1 + 0.9 * Math.max(0, 1 - d);
    }
    case 'pulse': {
      // Every jet kicks on the beat and decays.
      const p = frac(beat);
      return 0.2 + 0.8 * Math.pow(1 - p, 2.2);
    }
    case 'breathe':
      return 0.25 + 0.75 * (0.5 - 0.5 * Math.cos((TAU * beat) / 4));
    case 'shoot': {
      // Sequential shots: jet `i` fires a tall short shot on beat `i (mod n)`.
      const local = frac((beat - idx) / count) * count;
      return local < 1 ? Math.pow(1 - local, 0.6) : 0;
    }
    case 'fan-sweep': {
      // A bell of height sweeping back and forth across the jets (yaw sweep: `fountainSweepYaw`).
      const c = (0.5 + 0.5 * Math.sin((TAU * beat) / 4)) * (count - 1);
      const d = idx - c;
      return 0.2 + 0.8 * Math.exp(-(d * d) / 1.2);
    }
    case 'all-high':
    default:
      return 1;
  }
}

/** Fan-sweep yaw offset (radians) for jet `i` of `n` (0 for every other style). */
export function fountainSweepYaw(style: FountainDanceStyle, tSec: number, i: number, n: number, bpm: number): number {
  if (style !== 'fan-sweep' || !Number.isFinite(tSec) || tSec < 0) return 0;
  const beat = (tSec * (Number.isFinite(bpm) && bpm > 0 ? bpm : 120)) / 60;
  const count = Math.max(1, Math.floor(n));
  return 0.42 * Math.sin((TAU * beat) / 4 + (count > 1 ? (i / (count - 1)) * 0.6 : 0));
}

// ---------- valve-lag solver ----------

export const VALVE_TEX_WIDTH = 512;
export const VALVE_TEX_ROWS = 96;
/** Fixed grid step (ms); 511 steps span 6.132 s (> the 5.71 s flight time of a 40 m jet). */
export const VALVE_STEP_MS = 12;
/** `L4`: valve lag when a fountain leaves `valveLagMs` unset (the editor shows the same `DEFAULT_FOUNTAIN_VALVE_LAG_MS`). */
export const FOUNTAIN_DEFAULT_VALVE_LAG_MS = 0;
export const VALVE_WINDOW_MS = (VALVE_TEX_WIDTH - 1) * VALVE_STEP_MS;
/** Warm-up before the window (in lag time constants) so the canonical start condition has decayed below float32 noise. */
export const VALVE_WARMUP_TAU = 17;
export const VALVE_TEX_BYTES = VALVE_TEX_WIDTH * VALVE_TEX_ROWS * 4 * 4;

/** Warm-up samples for a lag `lagMs` (0 lag needs none). */
export function valveWarmupSamples(lagMs: number): number {
  return lagMs > 0 ? Math.ceil((VALVE_WARMUP_TAU * lagMs) / VALVE_STEP_MS) : 0;
}

/**
 * Exact first-order lag of a piecewise-linear command `command[k]` (grid step `stepMs`), starting at steady state
 * `y = command[0]`. Writes `out[k]`. With `c` linear on each step (slope `m`):
 * `y₁ = c₁ − m·τ + (y₀ − c₀ + m·τ)·e^(−Δ/τ)`.
 */
export function applyValveLag(command: ArrayLike<number>, stepMs: number, lagMs: number, out: Float32Array | Float64Array, count = command.length): void {
  if (count <= 0) return;
  if (!(lagMs > 0)) {
    for (let k = 0; k < count; k++) out[k] = command[k];
    return;
  }
  const tau = lagMs;
  const decay = Math.exp(-stepMs / tau);
  let y = command[0];
  out[0] = y;
  for (let k = 1; k < count; k++) {
    const c0 = command[k - 1];
    const c1 = command[k];
    const mTau = ((c1 - c0) / stepMs) * tau;
    y = c1 - mTau + (y - c0 + mTau) * decay;
    out[k] = y;
  }
}

/** Analytic unit-step response of the valve (`1 − e^(−t/τ)`), the reference the solver must match. */
export function valveStepResponse(tMs: number, lagMs: number): number {
  if (tMs <= 0) return 0;
  return lagMs > 0 ? 1 - Math.exp(-tMs / lagMs) : 1;
}

/** Shared `96 × 512` `RGBAFormat` / `FloatType` valve texture (`786,432 B`); nearest-sampled, lerped in-shader. */
export function createValveLagTexture(): { texture: THREE.DataTexture; data: Float32Array } {
  const data = new Float32Array(VALVE_TEX_WIDTH * VALVE_TEX_ROWS * 4);
  const texture = new THREE.DataTexture(data, VALVE_TEX_WIDTH, VALVE_TEX_ROWS, THREE.RGBAFormat, THREE.FloatType);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.name = 'stageforge-fountain-valve-lag';
  texture.needsUpdate = true;
  return { texture, data };
}

/** Closed-form ballistic flight time (s) of a jet reaching apex height `heightM`. */
export function jetFlightTimeSec(heightM: number, gravity = 9.81): number {
  return heightM > 0 ? 2 * Math.sqrt((2 * heightM) / gravity) : 0;
}

// ---------- RGBW colour model ----------

/** Linear RGB of the virtual white LED die (neutral-warm ~4000 K, linear). */
export const RGBW_WHITE_LINEAR: Readonly<[number, number, number]> = Object.freeze([1.0, 0.86, 0.68]);

/**
 * StageForge RGBW (`0..1` per emitter, linear drive) → linear RGB: `clamp01((R, G, B) + W·white) · intensity`.
 */
export function rgbwToLinearRgb(
  rgbw: Readonly<SpectacleRgbw> | readonly number[],
  intensity: number,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const k = Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 0;
  const c = (v: number | undefined) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v as number)) : 0);
  const w = c(rgbw[3]);
  out[0] = Math.min(1, c(rgbw[0]) + w * RGBW_WHITE_LINEAR[0]) * k;
  out[1] = Math.min(1, c(rgbw[1]) + w * RGBW_WHITE_LINEAR[1]) * k;
  out[2] = Math.min(1, c(rgbw[2]) + w * RGBW_WHITE_LINEAR[2]) * k;
  return out;
}
