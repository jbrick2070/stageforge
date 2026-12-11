import {
  createFlashBudgetClock,
  createRgbGovernorState,
  stepGovernedRgb,
  type FlashBudgetClock,
  type RgbGovernorState,
  type RgbStepResult,
} from '../../engine/flashGovernor';
import type { PreviewFlashState } from '../../engine/previewFlash';

// Mirrors of the preview flash constants (asserted equal in tests/f1-foundation.test.mjs). Importing them as values
// would pull `previewFlash`'s module graph into this lazy chunk's shared-chunk computation.
export const SPECTACLE_EDGE_THRESHOLD = 0.02; // PREVIEW_EDGE_THRESHOLD
export const SPECTACLE_REFRACTORY_MS = 380; // PREVIEW_REFRACTORY_MS
export const SPECTACLE_LIMITED_HOLD_MS = 650; // PREVIEW_FLASH_LIMITED_HOLD_MS
import type { SpectacleFlashChannel } from './spectacleTypes';

/**
 * Wave F `FL5`: ONE room-level RGB flash governor for every spectacle subsystem.
 *
 * Weighted linear-RGB room sum (clamped to [0, 1]) is stepped through `stepGovernedRgb` on the SAME
 * `previewFlashState.budgetClock` the fixture preview uses, so strobes + spectacle can never interleave
 * above 3 Hz. Protected mode is ALWAYS on for Wave F; falls and blackout pass immediately.
 */

export const ROOM_FLASH_WEIGHTS: Readonly<Record<SpectacleFlashChannel, number>> = Object.freeze({
  flames: 0.35,
  fireworks: 0.5,
  drones: 0.35,
  waterLights: 0.2,
});

export type RoomFlashChannels = Record<SpectacleFlashChannel, { r: number; g: number; b: number }>;

export interface RoomFlashResult {
  /** Multiplier for every subsystem's emissive output (`min delivered/raw` over lit channels). */
  gain: number;
  rawR: number;
  rawG: number;
  rawB: number;
  r: number;
  g: number;
  b: number;
  limited: boolean;
}

export function createRoomFlashChannels(): RoomFlashChannels {
  return {
    flames: { r: 0, g: 0, b: 0 },
    fireworks: { r: 0, g: 0, b: 0 },
    drones: { r: 0, g: 0, b: 0 },
    waterLights: { r: 0, g: 0, b: 0 },
  };
}

export function clearRoomFlashChannels(channels: RoomFlashChannels): void {
  for (const key of Object.keys(channels) as SpectacleFlashChannel[]) {
    const c = channels[key];
    c.r = 0;
    c.g = 0;
    c.b = 0;
  }
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Weighted room sum of all channels, each component clamped to [0, 1]. */
export function weightedRoomSum(channels: RoomFlashChannels, out = { r: 0, g: 0, b: 0 }) {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const key of Object.keys(ROOM_FLASH_WEIGHTS) as SpectacleFlashChannel[]) {
    const w = ROOM_FLASH_WEIGHTS[key];
    const c = channels[key];
    r += w * (Number.isFinite(c.r) ? Math.max(0, c.r) : 0);
    g += w * (Number.isFinite(c.g) ? Math.max(0, c.g) : 0);
    b += w * (Number.isFinite(c.b) ? Math.max(0, c.b) : 0);
  }
  out.r = clamp01(r);
  out.g = clamp01(g);
  out.b = clamp01(b);
  return out;
}

/** `g = min` over channels with `raw > 1e-6` of `delivered / raw` (1 when nothing is lit). */
export function governedGain(rawR: number, rawG: number, rawB: number, r: number, g: number, b: number): number {
  let gain = 1;
  if (rawR > 1e-6) gain = Math.min(gain, r / rawR);
  if (rawG > 1e-6) gain = Math.min(gain, g / rawG);
  if (rawB > 1e-6) gain = Math.min(gain, b / rawB);
  return clamp01(gain);
}

export class RoomFlashGovernor {
  private state: RgbGovernorState = createRgbGovernorState();
  private readonly scratch: RgbStepResult = { r: 0, g: 0, b: 0, limited: false };
  private readonly sum = { r: 0, g: 0, b: 0 };
  private standaloneClock: FlashBudgetClock = createFlashBudgetClock(SPECTACLE_REFRACTORY_MS, SPECTACLE_LIMITED_HOLD_MS);
  readonly result: RoomFlashResult = { gain: 1, rawR: 0, rawG: 0, rawB: 0, r: 0, g: 0, b: 0, limited: false };

  /**
   * Step the room governor on the shared preview budget clock. `limited` is accepted for API symmetry with the
   * fixture preview but IGNORED when false: Wave F protected preview is always forced on.
   */
  step(flash: PreviewFlashState, channels: RoomFlashChannels, blackout: boolean, limited = true): RoomFlashResult {
    void limited;
    return this.stepAt(flash.budgetClock, flash.clockMs, channels, blackout, flash);
  }

  private stepAt(
    clock: FlashBudgetClock, tMs: number, channels: RoomFlashChannels, blackout: boolean, flash?: PreviewFlashState,
  ): RoomFlashResult {
    const raw = weightedRoomSum(channels, this.sum);
    const res = stepGovernedRgb(
      this.state, clock, tMs, raw.r, raw.g, raw.b, blackout,
      SPECTACLE_EDGE_THRESHOLD, undefined, undefined, SPECTACLE_REFRACTORY_MS, this.scratch,
    );
    if (flash) {
      // Keep the preview's own edge memory in lockstep with the shared clock (mirrors syncPreviewClockEdges).
      if (clock.lastAdmittedRiseMs > flash.lastGlobalEdgeMs) flash.lastGlobalEdgeMs = clock.lastAdmittedRiseMs;
      if (res.limited) flash.limitedUntilMs = Math.max(flash.limitedUntilMs, tMs + SPECTACLE_LIMITED_HOLD_MS);
    }
    const out = this.result;
    out.rawR = raw.r;
    out.rawG = raw.g;
    out.rawB = raw.b;
    out.r = res.r;
    out.g = res.g;
    out.b = res.b;
    out.limited = res.limited;
    out.gain = blackout ? 0 : governedGain(raw.r, raw.g, raw.b, res.r, res.g, res.b);
    return out;
  }

  reset(): void {
    this.state = createRgbGovernorState();
    this.standaloneClock = createFlashBudgetClock(SPECTACLE_REFRACTORY_MS, SPECTACLE_LIMITED_HOLD_MS);
    const out = this.result;
    out.gain = 1;
    out.rawR = out.rawG = out.rawB = out.r = out.g = out.b = 0;
    out.limited = false;
  }

  /**
   * Deterministic offline prewarm: step `ticks` frames of `stepMs` ending just before `endMs` (default 0) so the
   * first exported frame inherits the same refractory/reversal history a live viewer would have built up.
   */
  prewarm(
    ticks: number,
    stepMs: number,
    evaluateRawAtMs: (tMs: number, channels: RoomFlashChannels) => void,
    clock: FlashBudgetClock = this.standaloneClock,
    endMs = 0,
  ): number {
    const count = Math.max(0, Math.floor(ticks));
    const step = Number.isFinite(stepMs) && stepMs > 0 ? stepMs : 1000 / 60;
    const channels = createRoomFlashChannels();
    for (let i = count; i >= 1; i--) {
      const tMs = endMs - i * step;
      clearRoomFlashChannels(channels);
      evaluateRawAtMs(tMs, channels);
      this.stepAt(clock, tMs, channels, false);
    }
    return count;
  }

  snapshot(): RgbGovernorState {
    return structuredClone(this.state);
  }

  restore(snapshot: unknown): void {
    if (snapshot && typeof snapshot === 'object') this.state = structuredClone(snapshot as RgbGovernorState);
  }
}
