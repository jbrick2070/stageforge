import type { GdtfPlaybackModeSummary } from '../interchange/mvr/gdtf';

export type GdtfPlaybackStatus = 'supported' | 'partial' | 'fallback' | 'missing' | 'corrupt';

export const GdtfAttributeMask = {
  Dimmer: 1,
  Pan: 2,
  Tilt: 4,
  Red: 8,
  Green: 16,
  Blue: 32,
} as const;

export type GdtfAttributeMask = (typeof GdtfAttributeMask)[keyof typeof GdtfAttributeMask];

export const GDTF_TARGETS = {
  Dimmer: GdtfAttributeMask.Dimmer,
  Pan: GdtfAttributeMask.Pan,
  Tilt: GdtfAttributeMask.Tilt,
  ColorAdd_R: GdtfAttributeMask.Red,
  ColorAdd_G: GdtfAttributeMask.Green,
  ColorAdd_B: GdtfAttributeMask.Blue,
} as const;

export type SupportedGdtfAttribute = keyof typeof GDTF_TARGETS;

export interface CompiledChannel {
  /** Relative zero-based byte offsets. An 8-bit channel has fineOffset = -1. */
  readonly coarseOffset: number;
  readonly fineOffset: number;
  /** Inclusive [from, to] pairs sorted by the first value. */
  readonly bounds: Uint16Array;
  readonly targets: Uint8Array;
  /** Physical [start, delta] pairs converted to preview units. */
  readonly values: Float64Array;
}

export interface CompiledGdtfMode {
  readonly modeName: string;
  readonly status: GdtfPlaybackStatus;
  readonly reason: string;
  readonly supportedAttributes: readonly SupportedGdtfAttribute[];
  readonly omittedFeatures: readonly string[];
  readonly footprint: number;
  readonly xmlParseCount: number;
  readonly mode?: GdtfPlaybackModeSummary;
  readonly channels: readonly CompiledChannel[];
  /** Even an omitted dimmer can gate a fixture's independent RGB channels. */
  readonly declaresDimmer: boolean;
  readonly declaresColor: boolean;
}

export interface GdtfReadout {
  dimmer: number;
  panDeg: number;
  tiltDeg: number;
  r: number;
  g: number;
  b: number;
  activeMask: number;
  status: GdtfPlaybackStatus;
  reason?: string;
}

export function createGdtfReadout(): GdtfReadout {
  return { dimmer: 0, panDeg: 0, tiltDeg: 0, r: 0, g: 0, b: 0, activeMask: 0, status: 'missing', reason: undefined };
}

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

/** Evaluate from a zero-based fixture start. The caller owns the result and reuses it across frames. */
export function evaluateCompiledGdtfChannels(
  compiled: CompiledGdtfMode, frame: Uint8Array | null, baseSlot: number, out: GdtfReadout,
): GdtfReadout {
  out.dimmer = out.panDeg = out.tiltDeg = out.r = out.g = out.b = out.activeMask = 0;
  out.status = compiled.status;
  out.reason = compiled.reason;
  if (!frame || !compiled.channels.length) return out;
  if (!Number.isInteger(baseSlot) || baseSlot < 0) {
    out.status = 'fallback';
    out.reason = 'The fixture has no valid DMX start address.';
    return out;
  }
  let omitted = false;
  let incompleteFrame = false;
  for (let i = 0; i < compiled.channels.length; i++) {
    const channel = compiled.channels[i];
    const coarse = baseSlot + channel.coarseOffset;
    const fine = baseSlot + channel.fineOffset;
    if (coarse >= frame.length || channel.fineOffset >= 0 && fine >= frame.length) {
      incompleteFrame = true;
      continue;
    }
    const raw = channel.fineOffset < 0 ? frame[coarse] : (frame[coarse] << 8) | frame[fine];
    let low = 0;
    let high = channel.targets.length - 1;
    let hit = false;
    while (low <= high) {
      const index = (low + high) >>> 1;
      const pair = index * 2;
      const from = channel.bounds[pair];
      const to = channel.bounds[pair + 1];
      if (raw < from) {
        high = index - 1;
      } else if (raw > to) {
        low = index + 1;
      } else {
        const value = channel.values[pair] + (to > from ? channel.values[pair + 1] * ((raw - from) / (to - from)) : 0);
        const target = channel.targets[index];
        switch (target) {
          case GdtfAttributeMask.Dimmer: out.dimmer = clampUnit(value); break;
          case GdtfAttributeMask.Pan: out.panDeg = value; break;
          case GdtfAttributeMask.Tilt: out.tiltDeg = value; break;
          case GdtfAttributeMask.Red: out.r = clampUnit(value); break;
          case GdtfAttributeMask.Green: out.g = clampUnit(value); break;
          case GdtfAttributeMask.Blue: out.b = clampUnit(value); break;
        }
        out.activeMask |= target;
        hit = true;
        break;
      }
    }
    if (!hit) omitted = true;
  }
  if (omitted || incompleteFrame) {
    out.status = out.activeMask ? 'partial' : 'fallback';
    out.reason = incompleteFrame ? 'Current DMX input does not contain all fixture slots.'
      : 'Current DMX input activates an unsupported or undefined channel function range.';
  }
  return out;
}
