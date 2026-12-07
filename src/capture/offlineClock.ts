/**
 * Wave E4a (`EL10`): Rational-FPS deterministic offline media clock.
 *
 * Computes exact media timestamps from `(frameIndex, fps)` without cumulative floating-point drift,
 * supporting integer rates (`24/1`, `30/1`, `60/1`) and NTSC drop-frame fractional rates (`30000/1001`).
 * Strictly capture-only (0 B in `xr-show.html` and `index.html` static closures).
 */

export interface RationalFps {
  readonly num: number;
  readonly den: number;
}

export type OfflineFpsPresetId = '24' | '29.97' | '30' | '60';

export const OFFLINE_FPS_PRESETS: Readonly<Record<OfflineFpsPresetId, RationalFps>> = Object.freeze({
  '24': Object.freeze({ num: 24, den: 1 }),
  '29.97': Object.freeze({ num: 30000, den: 1001 }),
  '30': Object.freeze({ num: 30, den: 1 }),
  '60': Object.freeze({ num: 60, den: 1 }),
});

/** Validate that a rational FPS has positive finite integers (`num / den` within `[1, 240]` fps). */
export function isValidRationalFps(fps: RationalFps): boolean {
  if (!fps || !Number.isInteger(fps.num) || !Number.isInteger(fps.den)) return false;
  if (fps.num <= 0 || fps.den <= 0) return false;
  const rate = fps.num / fps.den;
  return Number.isFinite(rate) && rate >= 1 && rate <= 240;
}

function assertValidFps(fps: RationalFps): void {
  if (!isValidRationalFps(fps)) {
    throw new Error(`Invalid rational FPS: ${fps?.num}/${fps?.den}`);
  }
}

/** Exact media timestamp in milliseconds for zero-based `frameIndex`. */
export function frameTimestampMs(frameIndex: number, fps: RationalFps): number {
  assertValidFps(fps);
  const i = Math.max(0, Math.floor(frameIndex));
  return (i * 1000 * fps.den) / fps.num;
}

/** Exact integer microsecond timestamp for WebCodecs `VideoFrame` (drift-free). */
export function frameTimestampUs(frameIndex: number, fps: RationalFps): number {
  assertValidFps(fps);
  const i = Math.max(0, Math.floor(frameIndex));
  return Math.round((i * 1_000_000 * fps.den) / fps.num);
}

/** Exact integer microsecond duration for `frameIndex`, guaranteed to sum to exact total duration. */
export function frameDurationUs(frameIndex: number, fps: RationalFps): number {
  assertValidFps(fps);
  const i = Math.max(0, Math.floor(frameIndex));
  return frameTimestampUs(i + 1, fps) - frameTimestampUs(i, fps);
}

/** Exact rational frame step in seconds (`den / num`). */
export function frameDeltaSec(fps: RationalFps): number {
  assertValidFps(fps);
  return fps.den / fps.num;
}

/** Nearest frame count (`Math.round`, minimum `1`) for `durationMs` at rational `fps`. */
export function totalFramesForDurationMs(durationMs: number, fps: RationalFps): number {
  assertValidFps(fps);
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 1;
  return Math.max(1, Math.round((durationMs * fps.num) / (1000 * fps.den)));
}

export interface OfflineFrameTick {
  readonly frameIndex: number;
  readonly nowMs: number;
  readonly timestampUs: number;
  readonly durationUs: number;
  readonly dtSec: number;
}

/** Deterministic frame-stepping clock for offline show rendering and WebCodecs encoding. */
export class OfflineClock {
  public readonly fps: RationalFps;
  public readonly totalFrames: number;
  public readonly durationMs: number;
  private index = 0;

  constructor(durationMs: number, fps: RationalFps) {
    assertValidFps(fps);
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      throw new Error(`OfflineClock durationMs must be > 0 (got ${durationMs}).`);
    }
    this.fps = { num: fps.num, den: fps.den };
    this.durationMs = durationMs;
    this.totalFrames = totalFramesForDurationMs(durationMs, this.fps);
  }

  public get frameIndex(): number {
    return this.index;
  }

  public get done(): boolean {
    return this.index >= this.totalFrames;
  }

  public get nowMs(): number {
    return frameTimestampMs(this.index, this.fps);
  }

  public get timestampUs(): number {
    return frameTimestampUs(this.index, this.fps);
  }

  public get durationUs(): number {
    return frameDurationUs(this.index, this.fps);
  }

  public get dtSec(): number {
    return frameDeltaSec(this.fps);
  }

  public at(frameIndex: number): OfflineFrameTick {
    const i = Math.max(0, Math.min(this.totalFrames, Math.floor(frameIndex)));
    return {
      frameIndex: i,
      nowMs: frameTimestampMs(i, this.fps),
      timestampUs: frameTimestampUs(i, this.fps),
      durationUs: frameDurationUs(i, this.fps),
      dtSec: frameDeltaSec(this.fps),
    };
  }

  public current(): OfflineFrameTick {
    return this.at(this.index);
  }

  /** Advance to the next frame and return the tick that was just consumed (or null if already done). */
  public next(): OfflineFrameTick | null {
    if (this.index >= this.totalFrames) return null;
    const tick = this.at(this.index);
    this.index++;
    return tick;
  }

  public reset(): void {
    this.index = 0;
  }
}
