import type { ConcertOpticsPixelFx, PixelFxEffect, PixelFxTarget } from '../data/concertOptics';
import {
  createRgbGovernorState,
  stepGovernedRgb,
  type FlashBudgetClock,
  type RgbGovernorState,
  type RgbStepResult,
} from './flashGovernor';

export type PixelCellLayoutId =
  | 'bar-20'
  | 'bar-16'
  | 'aura-7-plus-12-filaments'
  | 'hex-19'
  | 'hex-7'
  | 'jdc-12-tube-plus-12-plate'
  | 'aura-cluster-no-pixel'
  | 'single';

export function resolvePixelCellLayout(catalogId: string | undefined): PixelCellLayoutId {
  switch (catalogId) {
    case 'glp-impression-x4-bar-20': return 'bar-20';
    case 'chauvet-colorado-pxl-bar-16': return 'bar-16';
    case 'martin-mac-aura-xip': return 'aura-7-plus-12-filaments';
    case 'robe-spiider': return 'hex-19';
    case 'chauvet-rogue-r1-beamwash': return 'hex-7';
    case 'glp-jdc1': return 'jdc-12-tube-plus-12-plate';
    case 'martin-mac-aura-xb': return 'aura-cluster-no-pixel';
    default: return 'single';
  }
}

export const MAX_PIXEL_FX_CELLS = 24;
export const MAX_PACKED_AERIAL_CELLS = 20;
export const XR_MAX_PIXEL_FX_SPEED_HZ = 1.5;

export interface PixelFxAudioSample {
  readonly energy: number;
  readonly bass: number;
  readonly mid: number;
  readonly high: number;
}

export interface PixelFxEvalInput {
  readonly fixtureKey: string;
  readonly cellCount: number;
  readonly cellLayout: PixelCellLayoutId;
  readonly config: Readonly<ConcertOpticsPixelFx>;
  readonly timeSec: number;
  readonly clockMs: number;
  /** Base linear RGB (pre-multiplied by delivered fixture intensity or normalized 0..1 with baseIntensity). */
  readonly fixtureR: number;
  readonly fixtureG: number;
  readonly fixtureB: number;
  readonly accentR: number;
  readonly accentG: number;
  readonly accentB: number;
  readonly baseIntensity: number;
  readonly audio: PixelFxAudioSample;
  readonly blackout: boolean;
  readonly isXr: boolean;
  readonly flashLimited: boolean;
  readonly sharedClock: FlashBudgetClock | null;
  /** Optional stable fixture phase offset in [0, 1). */
  readonly fixturePhaseOffset?: number;
}

export interface PixelFxEvalOutput {
  /** Delivered governed linear RGB per cell (`cellCount * 3` active floats). */
  readonly deliveredRgb: Float32Array;
  /** Delivered governed scalar intensity per cell in [0, 1] (`cellCount` active floats). */
  readonly deliveredIntensity: Float32Array;
  /** Delivered governed 4 macro-zones in [0, 1] (used by `instZones: vec4` and low-tier fallback). */
  readonly deliveredZones: Float32Array;
  /** Packed IEEE-754 exact Float32 vectors for up to 20 aerial cells (`instCells0`, `instCells1`; `packedCells1[3] = count`). */
  readonly packedCells0: Float32Array;
  readonly packedCells1: Float32Array;
  cellCount: number;
  active: boolean;
  limited: boolean;
}

export function createPixelFxEvalOutput(maxCells = MAX_PIXEL_FX_CELLS): PixelFxEvalOutput {
  const cap = Math.max(1, Math.min(MAX_PIXEL_FX_CELLS, maxCells));
  return {
    deliveredRgb: new Float32Array(cap * 3),
    deliveredIntensity: new Float32Array(cap),
    deliveredZones: new Float32Array(4),
    packedCells0: new Float32Array(4),
    packedCells1: new Float32Array(4),
    cellCount: 0,
    active: false,
    limited: false,
  };
}

/** Check whether a fixture's verified multi-cell layout matches a `PixelFxTarget` filter. */
export function matchesPixelFxTarget(target: PixelFxTarget, layout: PixelCellLayoutId): boolean {
  if (layout === 'aura-cluster-no-pixel' || layout === 'single') return false;
  switch (target) {
    case 'all':
      return true;
    case 'pixel-bars':
      return layout === 'bar-20' || layout === 'bar-16';
    case 'auras':
      return layout === 'aura-7-plus-12-filaments';
    case 'hex':
      return layout === 'hex-19' || layout === 'hex-7';
    case 'jdc':
      return layout === 'jdc-12-tube-plus-12-plate';
  }
}

/** Resolve XR-clamped effective effect & cycle rate (`sparkle -> wave`, `speedHz <= 1.5`). */
export function resolveEffectivePixelFxParams(
  config: Readonly<ConcertOpticsPixelFx>,
  isXr: boolean,
): { effect: PixelFxEffect; speedHz: number; width: number } {
  const rawEffect = config.effect;
  const effect: PixelFxEffect = isXr && rawEffect === 'sparkle' ? 'wave' : rawEffect;
  const clampedSpeed = Number.isFinite(config.speedHz)
    ? Math.max(0.05, Math.min(3.0, config.speedHz))
    : 1.0;
  const speedHz = isXr ? Math.min(XR_MAX_PIXEL_FX_SPEED_HZ, clampedSpeed) : clampedSpeed;
  const rawWidth = Number.isFinite(config.width) ? Math.max(0.05, Math.min(1.0, config.width)) : 0.25;
  // Conservative dwell floor so narrow chase pulses cannot skip cells or induce sub-frame flicker.
  const width = Math.max(0.14, rawWidth);
  return { effect, speedHz, width };
}

function quantizeCellByte(intensities: Float32Array | readonly number[], count: number, idx: number): number {
  if (idx >= count) return 0;
  const v = intensities[idx];
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1) return 255;
  return Math.round(v * 255);
}

/**
 * Pack up to 20 governed cell intensities in `[0, 1]` into two ordinary Float32 `vec4`s.
 * Every scalar holds 3 exact 8-bit bytes: `q0 + 256 * q1 + 65536 * q2 <= 16_777_215` (exact in IEEE-754 float32).
 * `out1[3]` stores the active cell count (`0..20`). Unused bytes are padded with `0`.
 * Zero heap allocations per call.
 */
export function packPixelCellsFloat32(
  intensities: Float32Array | readonly number[],
  cellCount: number,
  out0: Float32Array,
  out1: Float32Array,
): void {
  const count = Math.max(0, Math.min(MAX_PACKED_AERIAL_CELLS, Math.floor(cellCount)));
  for (let s = 0; s < 4; s++) {
    const base = s * 3;
    out0[s] =
      quantizeCellByte(intensities, count, base) +
      256 * quantizeCellByte(intensities, count, base + 1) +
      65536 * quantizeCellByte(intensities, count, base + 2);
  }
  for (let s = 0; s < 3; s++) {
    const base = 12 + s * 3;
    out1[s] =
      quantizeCellByte(intensities, count, base) +
      256 * quantizeCellByte(intensities, count, base + 1) +
      65536 * quantizeCellByte(intensities, count, base + 2);
  }
  out1[3] = count;
}

/** Reference CPU unpack matching the GLSL `unpackCellByte(highp float p, int lane)` formula exactly. */
export function unpackPixelCellFloat32(
  packed0: Float32Array | readonly number[],
  packed1: Float32Array | readonly number[],
  cellIndex: number,
): number {
  const count = Math.floor(packed1[3] ?? 0);
  if (cellIndex < 0 || cellIndex >= count || cellIndex >= MAX_PACKED_AERIAL_CELLS) return 0;
  const scalarIndex = Math.floor(cellIndex / 3);
  const lane = cellIndex % 3;
  const p = scalarIndex < 4 ? packed0[scalarIndex] : packed1[scalarIndex - 4];
  const divisor = lane === 0 ? 1 : lane === 1 ? 256 : 65536;
  return (Math.floor(p / divisor) % 256) / 255;
}

interface FixtureGovernorRecord {
  cells: RgbGovernorState[];
  aggregate: RgbGovernorState;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? (v <= 0 ? 0 : v >= 1 ? 1 : v) : 0;
}

function hsvToLinearRgb(hRaw: number, s: number, v: number, out: Float32Array, offset: number): void {
  const h = ((hRaw % 1) + 1) % 1;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0, g = 0, b = 0;
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    default: r = v; g = p; b = q; break;
  }
  // Convert sRGB wheel to approximate linear RGB for emission consistency
  out[offset] = r * r;
  out[offset + 1] = g * g;
  out[offset + 2] = b * b;
}

function smoothCosLobe(dist: number, halfWidth: number): number {
  if (dist >= halfWidth) return 0;
  const u = dist / Math.max(1e-4, halfWidth);
  return 0.5 * (1 + Math.cos(Math.PI * u));
}

function hash01(seed: number): number {
  let x = (seed | 0) * 0x27d4eb2d;
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967295;
}

/**
 * Stateful, zero-allocation pixel FX engine & per-cell RGB flash-governor bank.
 *
 * Safety invariants:
 * - Every active cell has its own `RgbGovernorState` sharing `previewFlashState.budgetClock`.
 * - An aggregate fixture `RgbGovernorState` also monitors total fixture luminance/red energy.
 * - `blackout === true` immediately zeroes every face, macro-zone, and packed aerial cell.
 * - Never writes to physical DMX buffers (strictly preview/visual).
 */
export class PixelFxEngine {
  private readonly governors = new Map<string, FixtureGovernorRecord>();
  private readonly desiredRgbScratch = new Float32Array(MAX_PIXEL_FX_CELLS * 3);
  private readonly hsvScratch = new Float32Array(3);
  private readonly stepScratch: RgbStepResult = { r: 0, g: 0, b: 0, limited: false };

  private getOrCreateRecord(fixtureKey: string, cellCount: number): FixtureGovernorRecord {
    let rec = this.governors.get(fixtureKey);
    if (!rec) {
      rec = {
        cells: Array.from({ length: cellCount }, () => createRgbGovernorState()),
        aggregate: createRgbGovernorState(),
      };
      this.governors.set(fixtureKey, rec);
    } else if (rec.cells.length < cellCount) {
      while (rec.cells.length < cellCount) {
        rec.cells.push(createRgbGovernorState());
      }
    }
    return rec;
  }

  public pruneUnusedFixtures(activeKeys: ReadonlySet<string>): void {
    for (const key of this.governors.keys()) {
      if (!activeKeys.has(key)) this.governors.delete(key);
    }
  }

  public reset(): void {
    this.governors.clear();
  }

  /**
   * Evaluate desired per-cell FX for one fixture, govern every cell + aggregate RGB through
   * the shared flash clock, and pack the **delivered** intensities into 4 macro-zones and
   * 2 Float32 `vec4`s (`packedCells0`, `packedCells1`).
   */
  public evaluateFixture(input: PixelFxEvalInput, out: PixelFxEvalOutput): PixelFxEvalOutput {
    const count = Math.max(0, Math.min(MAX_PIXEL_FX_CELLS, Math.floor(input.cellCount)));
    out.cellCount = count;
    out.limited = false;

    if (count === 0) {
      out.active = false;
      out.deliveredZones.fill(0);
      out.packedCells0.fill(0);
      out.packedCells1.fill(0);
      return out;
    }

    const rec = this.getOrCreateRecord(input.fixtureKey, count);
    const matchesTarget = matchesPixelFxTarget(input.config.target, input.cellLayout);
    // Zero-allocation inline XR clamp & bounds mirroring `resolveEffectivePixelFxParams`.
    const rawEffect = input.config.effect;
    const effect: PixelFxEffect = input.isXr && rawEffect === 'sparkle' ? 'wave' : rawEffect;
    const clampedSpeed = Number.isFinite(input.config.speedHz)
      ? Math.max(0.05, Math.min(3.0, input.config.speedHz))
      : 1.0;
    const speedHz = input.isXr ? Math.min(XR_MAX_PIXEL_FX_SPEED_HZ, clampedSpeed) : clampedSpeed;
    const rawWidth = Number.isFinite(input.config.width) ? Math.max(0.05, Math.min(1.0, input.config.width)) : 0.25;
    const width = Math.max(0.14, rawWidth);
    const fxActive = matchesTarget && effect !== 'off';
    out.active = fxActive;

    const baseInt = input.blackout ? 0 : clamp01(input.baseIntensity);
    const fxR = clamp01(input.fixtureR);
    const fxG = clamp01(input.fixtureG);
    const fxB = clamp01(input.fixtureB);
    const acR = clamp01(input.accentR);
    const acG = clamp01(input.accentG);
    const acB = clamp01(input.accentB);

    const tSec = Number.isFinite(input.timeSec) ? input.timeSec : 0;
    const phaseOffset = Number.isFinite(input.fixturePhaseOffset) ? input.fixturePhaseOffset! : 0;
    const rawCycle = tSec * speedHz + phaseOffset;
    const cyclePhase = ((rawCycle % 1) + 1) % 1;
    // Bounce executes two traversals (0->1->0) inside one complete cycle.
    const headPos =
      input.config.direction === 'reverse'
        ? 1 - cyclePhase
        : input.config.direction === 'bounce'
          ? (cyclePhase < 0.5 ? cyclePhase * 2 : (1 - cyclePhase) * 2)
          : cyclePhase;

    const desired = this.desiredRgbScratch;
    const invSpan = count > 1 ? 1 / (count - 1) : 0;
    const halfW = Math.max(0.12, width * 0.65);

    for (let i = 0; i < count; i++) {
      const u = count > 1 ? i * invSpan : 0.5;
      const radialU = Math.abs(u - 0.5) * 2; // 0 at center, 1 at ends
      const coord = input.config.direction === 'radial' ? radialU : u;

      let level = 1.0;
      let colorBlend = 0.0; // 0 = fixture, 1 = accent
      let rainbowHue = -1;

      if (!fxActive || baseInt <= 0) {
        level = fxActive ? 0 : 1;
      } else {
        switch (effect) {
          case 'chase': {
            let d: number;
            if (input.config.direction === 'bounce' || input.config.direction === 'radial') {
              d = Math.abs(coord - headPos);
            } else {
              const rawD = Math.abs(coord - headPos);
              d = Math.min(rawD, 1 - rawD);
            }
            const lobe = smoothCosLobe(d, halfW);
            level = 0.08 + 0.92 * lobe;
            colorBlend = lobe;
            break;
          }
          case 'wave': {
            const wavelength = Math.max(0.35, width * 1.4);
            const arg = (coord / wavelength - headPos) * Math.PI * 2;
            const s = 0.5 + 0.5 * Math.sin(arg);
            level = 0.14 + 0.86 * s;
            colorBlend = s;
            break;
          }
          case 'center-out': {
            const d = Math.abs(radialU - headPos);
            const wrapD = Math.min(d, 1 - d);
            const lobe = smoothCosLobe(input.config.direction === 'bounce' ? d : wrapD, halfW);
            level = 0.10 + 0.90 * lobe;
            colorBlend = lobe;
            break;
          }
          case 'rainbow': {
            level = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin((coord - headPos) * Math.PI * 2));
            rainbowHue = (coord * Math.max(0.35, width * 1.5) + headPos) % 1;
            colorBlend = 0.5 + 0.5 * Math.sin((coord - headPos) * Math.PI * 2);
            break;
          }
          case 'sparkle': {
            // Smooth per-cell cosine slots at <= 1.25 * speedHz; XR routes sparkle -> wave above.
            const slotFreq = Math.min(2.0, speedHz * 0.9);
            const cellPhase = tSec * slotFreq + hash01(i * 73 + 17) * 5.0 + phaseOffset * 3.0;
            const slot = Math.floor(cellPhase);
            const frac = cellPhase - slot;
            const gate = hash01(slot * 131 + i * 37) < Math.max(0.22, width) ? 1 : 0;
            const env = gate * (0.5 - 0.5 * Math.cos(Math.PI * 2 * frac));
            level = 0.15 + 0.85 * env;
            colorBlend = env;
            break;
          }
          case 'audio-meter': {
            const energy = clamp01(
              input.audio.energy * 0.55 + input.audio.bass * 0.30 + input.audio.mid * 0.15,
            );
            const fill = Math.max(0.05, Math.min(1.0, energy * (0.65 + width * 0.6)));
            const meterCoord = input.config.direction === 'reverse' ? (1 - u) : coord;
            const edge = Math.max(0.08, invSpan * 1.5);
            const lit = meterCoord <= fill ? 1 : Math.max(0, 1 - (meterCoord - fill) / edge);
            level = 0.06 + 0.94 * lit;
            colorBlend = clamp01(meterCoord);
            break;
          }
          default:
            level = 1;
            break;
        }
      }

      let cr = fxR;
      let cg = fxG;
      let cb = fxB;
      if (fxActive) {
        if (input.config.colorMode === 'rainbow' || rainbowHue >= 0) {
          const hue = rainbowHue >= 0 ? rainbowHue : (coord + headPos) % 1;
          hsvToLinearRgb(hue, 0.92, 1.0, this.hsvScratch, 0);
          cr = this.hsvScratch[0];
          cg = this.hsvScratch[1];
          cb = this.hsvScratch[2];
        } else if (input.config.colorMode === 'accent') {
          cr = fxR + (acR - fxR) * colorBlend;
          cg = fxG + (acG - fxG) * colorBlend;
          cb = fxB + (acB - fxB) * colorBlend;
        }
      }

      const scale = baseInt * clamp01(level);
      desired[i * 3] = cr * scale;
      desired[i * 3 + 1] = cg * scale;
      desired[i * 3 + 2] = cb * scale;
    }

    // Per-cell RGB flash-governor admission sharing previewFlashState.budgetClock.
    const govern = input.flashLimited || input.isXr || input.blackout;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let anyLimited = false;

    for (let i = 0; i < count; i++) {
      const dr = desired[i * 3];
      const dg = desired[i * 3 + 1];
      const db = desired[i * 3 + 2];
      let outR: number;
      let outG: number;
      let outB: number;
      if (govern) {
        const res = stepGovernedRgb(
          rec.cells[i],
          input.sharedClock,
          input.clockMs,
          dr,
          dg,
          db,
          input.blackout,
          undefined,
          undefined,
          undefined,
          undefined,
          this.stepScratch,
        );
        outR = res.r;
        outG = res.g;
        outB = res.b;
        if (res.limited) anyLimited = true;
      } else {
        outR = dr;
        outG = dg;
        outB = db;
        rec.cells[i].initialized = true;
        rec.cells[i].r = outR;
        rec.cells[i].g = outG;
        rec.cells[i].b = outB;
      }
      out.deliveredRgb[i * 3] = outR;
      out.deliveredRgb[i * 3 + 1] = outG;
      out.deliveredRgb[i * 3 + 2] = outB;
      sumR += outR;
      sumG += outG;
      sumB += outB;
    }

    // Aggregate fixture output monitor: never rely on aggregate alone, AND bound aggregate output too.
    const invCount = 1 / count;
    const meanR = sumR * invCount;
    const meanG = sumG * invCount;
    const meanB = sumB * invCount;
    if (govern) {
      const agg = stepGovernedRgb(
        rec.aggregate,
        input.sharedClock,
        input.clockMs,
        meanR,
        meanG,
        meanB,
        input.blackout,
        undefined,
        undefined,
        undefined,
        undefined,
        this.stepScratch,
      );
      if (agg.limited) {
        anyLimited = true;
        // If aggregate was capped below current mean, scale delivered cells downward uniformly (pure downward!).
        const meanPeak = Math.max(meanR, meanG, meanB);
        const aggPeak = Math.max(agg.r, agg.g, agg.b);
        if (meanPeak > 1e-5 && aggPeak < meanPeak) {
          const factor = aggPeak / meanPeak;
          for (let i = 0; i < count; i++) {
            out.deliveredRgb[i * 3] *= factor;
            out.deliveredRgb[i * 3 + 1] *= factor;
            out.deliveredRgb[i * 3 + 2] *= factor;
          }
        }
      }
    } else {
      rec.aggregate.initialized = true;
      rec.aggregate.r = meanR;
      rec.aggregate.g = meanG;
      rec.aggregate.b = meanB;
    }

    // Compute normalized delivered aerial cell modulation & 4 macro-zones strictly from governed RGB.
    // Normalizing by the active mode's exact peak-channel emission keeps aerial cones and curtain
    // blades free of dimmer or color-peak squaring across all brightness levels (including dim fade tails).
    const fxPeak = Math.max(fxR, fxG, fxB);
    const usesRainbowColor = fxActive && (input.config.colorMode === 'rainbow' || effect === 'rainbow');
    const refColorPeak = usesRainbowColor
      ? 1.0
      : (!fxActive || input.config.colorMode === 'fixture')
        ? fxPeak
        : Math.max(fxPeak, acR, acG, acB);
    const refEmission = baseInt * refColorPeak;
    const invRefEmission = refEmission > 1e-6 ? 1 / refEmission : 0;
    out.deliveredZones.fill(0);
    let z0 = 0, z1 = 0, z2 = 0, z3 = 0;
    let c0 = 0, c1 = 0, c2 = 0, c3 = 0;
    for (let i = 0; i < count; i++) {
      const r = out.deliveredRgb[i * 3];
      const g = out.deliveredRgb[i * 3 + 1];
      const b = out.deliveredRgb[i * 3 + 2];
      const intensity = input.blackout || invRefEmission === 0 ? 0 : clamp01(Math.max(r, g, b) * invRefEmission);
      out.deliveredIntensity[i] = intensity;
      const bucket = Math.min(3, Math.floor((i * 4) / count));
      if (bucket === 0) { z0 += intensity; c0++; }
      else if (bucket === 1) { z1 += intensity; c1++; }
      else if (bucket === 2) { z2 += intensity; c2++; }
      else { z3 += intensity; c3++; }
    }
    out.deliveredZones[0] = c0 > 0 ? z0 / c0 : 0;
    out.deliveredZones[1] = c1 > 0 ? z1 / c1 : 0;
    out.deliveredZones[2] = c2 > 0 ? z2 / c2 : 0;
    out.deliveredZones[3] = c3 > 0 ? z3 / c3 : 0;

    // Pack governed intensities into 2 Float32 vec4s (exact 15/16 WebGL2 vertex location budget).
    packPixelCellsFloat32(out.deliveredIntensity, Math.min(count, MAX_PACKED_AERIAL_CELLS), out.packedCells0, out.packedCells1);
    out.limited = anyLimited;
    return out;
  }
}
