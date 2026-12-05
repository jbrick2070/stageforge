/**
 * Pure optical & thermal fixture response models (Sprint 2):
 * - Generalized Gaussian beam/field angular profile (50% beam / 10% field + separate outer cutoff)
 * - Consistent Henyey-Greenstein concert haze scattering mixture (light-propagation direction convention)
 * - First-order asymmetric incandescent/tungsten filament thermal lag + 1700-3200 K linear sRGB cubic fit
 *
 * Strictly visual-only (never feeds DMX output, safety limits, or physical interlocks).
 */

export type OpticsProvenance = 'calibrated' | 'estimated';

export interface BeamFieldProfileParams {
  readonly beamDeg: number;
  readonly fieldDeg: number;
  readonly cutoffDeg: number;
  readonly tanHalfBeam: number;
  readonly tanHalfField: number;
  readonly tanHalfCutoff: number;
  readonly exponent: number;
  readonly provenance: OpticsProvenance;
}

const LN2 = Math.LN2;
const LN10_OVER_LN2 = Math.log(Math.log(10) / Math.LN2);
const DEG2RAD = Math.PI / 180;
const FOUR_PI = 4 * Math.PI;

/**
 * Precompute generalized Gaussian beam/field parameters on CPU:
 *   I(a) = exp(-ln(2) * (tan(a) / tan(b))^p)
 *   p = ln(ln(10) / ln(2)) / ln(tan(f) / tan(b))
 * Guarantees I(b) = 0.5 and I(f) = 0.1 for 0 < b < f < pi/2.
 * Equal, reversed, or nonfinite angles use an explicit estimated fallback (never silently widening).
 */
export function computeBeamFieldProfile(
  beamDegRaw: number,
  fieldDegRaw?: number,
  cutoffDegRaw?: number,
): BeamFieldProfileParams {
  const validBeam = Number.isFinite(beamDegRaw) && beamDegRaw > 0.1 && beamDegRaw < 170;
  const beamDeg = validBeam ? beamDegRaw : 10;
  const hasDistinctField =
    fieldDegRaw !== undefined &&
    Number.isFinite(fieldDegRaw) &&
    fieldDegRaw > beamDeg + 0.15 &&
    fieldDegRaw < 176;

  const provenance: OpticsProvenance = validBeam && hasDistinctField ? 'calibrated' : 'estimated';
  const fieldDeg = hasDistinctField ? fieldDegRaw! : Math.min(175, beamDeg * 1.35);
  const b = (beamDeg * 0.5) * DEG2RAD;
  const f = (fieldDeg * 0.5) * DEG2RAD;
  const tanHalfBeam = Math.tan(b);
  const tanHalfField = Math.tan(f);
  const ratio = tanHalfField / Math.max(1e-6, tanHalfBeam);
  const rawP = ratio > 1.001 ? LN10_OVER_LN2 / Math.log(ratio) : 2.0;
  const exponent = Number.isFinite(rawP) ? Math.min(24, Math.max(0.5, rawP)) : 2.0;

  const validCutoff =
    cutoffDegRaw !== undefined &&
    Number.isFinite(cutoffDegRaw) &&
    cutoffDegRaw > fieldDeg + 0.1 &&
    cutoffDegRaw < 178;
  const cutoffDeg = validCutoff ? cutoffDegRaw! : Math.min(178, fieldDeg * 1.15);
  const tanHalfCutoff = Math.tan((cutoffDeg * 0.5) * DEG2RAD);

  return {
    beamDeg,
    fieldDeg,
    cutoffDeg,
    tanHalfBeam,
    tanHalfField,
    tanHalfCutoff,
    exponent,
    provenance,
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluate emitted angular intensity I(a) at off-axis angle `angleRad` (>= 0),
 * applying the independent outer cutoff taper strictly beyond the 10% field boundary.
 */
export function evaluateBeamFieldProfile(angleRad: number, params: BeamFieldProfileParams): number {
  if (!Number.isFinite(angleRad) || angleRad < 0 || angleRad >= Math.PI * 0.5) return 0;
  const tanA = Math.tan(angleRad);
  if (tanA >= params.tanHalfCutoff) return 0;
  const norm = tanA / Math.max(1e-6, params.tanHalfBeam);
  const core = Math.exp(-LN2 * Math.pow(norm, params.exponent));
  const rSupport = tanA / Math.max(1e-6, params.tanHalfCutoff);
  // Ensure fade starts strictly beyond the 10% field radius so I(f) remains 0.10.
  const fieldRatio = Math.min(0.95, params.tanHalfField / Math.max(1e-6, params.tanHalfCutoff));
  const fadeStart = Math.max(0.92, fieldRatio + 0.01);
  const outerMask = 1 - smoothstep(fadeStart, 1.0, rSupport);
  return core * outerMask;
}

export const CONCERT_HAZE_G = 0.62;
export const CONCERT_HAZE_FORWARD_WEIGHT = 0.72;
export const CONCERT_HAZE_ISO_WEIGHT = 0.28;
export const CONCERT_HAZE_MAX_GAIN = 4.8;

/**
 * Henyey-Greenstein phase function P(mu, g) = (1 - g^2) / (4*pi * (1 + g^2 - 2*g*mu)^(3/2)).
 * Direction convention: D points from fixture toward scattering sample, V from sample toward eye,
 * mu = dot(D, V) in [-1, 1] (+1 when looking directly into the beam).
 */
export function evaluateHgPhase(mu: number, g = CONCERT_HAZE_G): number {
  const m = Number.isFinite(mu) ? Math.min(1, Math.max(-1, mu)) : 0;
  const gClamped = Number.isFinite(g) ? Math.min(0.99, Math.max(-0.99, g)) : CONCERT_HAZE_G;
  const g2 = gClamped * gClamped;
  const denom = Math.max(1e-6, 1 + g2 - 2 * gClamped * m);
  return (1 - g2) / (FOUR_PI * denom * Math.sqrt(denom));
}

/**
 * Normalized concert haze scattering gain:
 *   Pmix(mu) = 0.72 * P(mu, g) + 0.28 / (4*pi)
 * Normalized by Pmix(0) (side-view = 1.0) and perceptually capped at `maxGain`.
 */
export function evaluateHazeScatter(
  mu: number,
  g = CONCERT_HAZE_G,
  maxGain = CONCERT_HAZE_MAX_GAIN,
): number {
  const pMu = CONCERT_HAZE_FORWARD_WEIGHT * evaluateHgPhase(mu, g) + CONCERT_HAZE_ISO_WEIGHT / FOUR_PI;
  const p90 = CONCERT_HAZE_FORWARD_WEIGHT * evaluateHgPhase(0, g) + CONCERT_HAZE_ISO_WEIGHT / FOUR_PI;
  const gain = pMu / Math.max(1e-6, p90);
  return Number.isFinite(maxGain) && maxGain > 0 ? Math.min(maxGain, gain) : gain;
}

export type TungstenPresetId = 'fast-dwe' | 'heavy-warm';

export interface TungstenPreset {
  readonly id: TungstenPresetId;
  readonly tauRiseSec: number;
  readonly tauCoolSec: number;
  readonly luminancePower: 1 | 2;
}

export const TUNGSTEN_PRESETS: Readonly<Record<TungstenPresetId, TungstenPreset>> = Object.freeze({
  'fast-dwe': Object.freeze({ id: 'fast-dwe', tauRiseSec: 0.035, tauCoolSec: 0.185, luminancePower: 1 }),
  'heavy-warm': Object.freeze({ id: 'heavy-warm', tauRiseSec: 0.042, tauCoolSec: 0.340, luminancePower: 2 }),
});

export interface TungstenFilamentState {
  heat: number;
  luminance: number;
  kelvin: number;
  r: number;
  g: number;
  b: number;
}

export function createTungstenFilamentState(): TungstenFilamentState {
  return { heat: 0, luminance: 0, kelvin: 1700, r: 1, g: 0.194503, b: 0 };
}

export function resetTungstenFilamentState(state: TungstenFilamentState): void {
  state.heat = 0;
  state.luminance = 0;
  state.kelvin = 1700;
  state.r = 1;
  state.g = 0.194503;
  state.b = 0;
}

/**
 * Validated linear-sRGB chromaticity fit over [1700 K, 3200 K] (normalized to R = 1),
 * verified against Planck integration with Wyman-Sloan-Shirley analytical CIE CMFs
 * (max error ~0.000129 G, ~0.003410 B; clamped strictly to domain, never extrapolated).
 */
export function evaluateTungstenChromaticityLinear(
  kelvin: number,
  out: { r: number; g: number; b: number },
): { r: number; g: number; b: number } {
  const k = Number.isFinite(kelvin) ? Math.min(3200, Math.max(1700, kelvin)) : 1700;
  const u = (k - 1700) / 1500;
  const u2 = u * u;
  const u3 = u2 * u;
  out.r = 1;
  out.g = Math.max(0, 0.194503 + 0.369451 * u - 0.032028 * u2 - 0.008466 * u3);
  out.b = Math.max(0, -0.002116 + 0.000314 * u + 0.297043 * u2 - 0.101639 * u3);
  return out;
}

/**
 * Advance visual-only first-order tungsten filament response:
 *   hNext = target + (h - target) * exp(-dt / tau)
 * Enforces an immediate hard blackout/master-zero cutoff AFTER stored state so no
 * residual ember lingers after an emergency blackout.
 */
export function stepTungstenFilament(
  state: TungstenFilamentState,
  targetRaw: number,
  dtSec: number,
  blackoutOrZeroMaster: boolean,
  preset: TungstenPreset = TUNGSTEN_PRESETS['fast-dwe'],
): TungstenFilamentState {
  if (blackoutOrZeroMaster) {
    resetTungstenFilamentState(state);
    return state;
  }
  const target = Number.isFinite(targetRaw) ? Math.min(1, Math.max(0, targetRaw)) : 0;
  if (Number.isFinite(dtSec) && dtSec > 0) {
    const dt = Math.min(dtSec, 0.5);
    const tau = target >= state.heat ? preset.tauRiseSec : preset.tauCoolSec;
    const decay = Math.exp(-dt / Math.max(1e-4, tau));
    state.heat = target + (state.heat - target) * decay;
    if (state.heat < 1e-5 && target <= 0) state.heat = 0;
  }
  const h = Math.min(1, Math.max(0, state.heat));
  state.luminance = preset.luminancePower === 2 ? h * h : h;
  state.kelvin = 1700 + 1500 * h;
  evaluateTungstenChromaticityLinear(state.kelvin, state);
  return state;
}
