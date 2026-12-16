/**
 * Minimal static ILDA constants, types, presets, and coordinate helper.
 * The binary parser, encoder, and demo clip generator live in lazy `src/data/ilda.ts`.
 */

export const ILDA_MAX_BYTES = 8 * 1024 * 1024; // 8 MiB
export const ILDA_MAX_FRAMES = 2_000;
export const ILDA_MAX_POINTS_PER_FRAME = 4_000;
export const ILDA_MAX_TOTAL_POINTS_HIGH = 200_000;
export const ILDA_MAX_TOTAL_POINTS_LOW = 60_000;
export const ILDA_HEADER_BYTES = 32;
export const ILDA_STATUS_LAST_POINT = 0x80;
export const ILDA_STATUS_BLANKED = 0x40;

export type IldaFormatCode = 0 | 1 | 2 | 4 | 5;
export type IldaTier = 'high' | 'low';

export interface IldaFrameSlice {
  readonly name: string;
  readonly company: string;
  readonly format: 0 | 1 | 4 | 5;
  readonly offset: number;
  readonly count: number;
  readonly litCount: number;
  readonly litSpanX: number;
  readonly litSpanY: number;
  readonly minLitY: number;
  readonly maxLitY: number;
  readonly minLitX: number;
  readonly maxLitX: number;
}

export interface IldaBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly hasLitPoints: boolean;
}

export interface IldaClip {
  readonly name: string;
  readonly frames: readonly IldaFrameSlice[];
  readonly xy: Int16Array;
  readonly z?: Int16Array;
  readonly rgb: Uint8Array;
  readonly blank: Uint8Array;
  readonly totalPoints: number;
  readonly bounds: IldaBounds;
  readonly warnings: readonly string[];
}

export interface ParseIldaOptions {
  name?: string;
  tier?: IldaTier;
}

export type DemoIldaKind = 'tour_show' | 'circle_tunnel' | 'graphic_star' | 'static_spot';

export const DEMO_ILDA_PRESETS: readonly { id: DemoIldaKind; label: string; desc: string }[] = [
  { id: 'tour_show', label: 'Tour Showreel (36 frames)', desc: 'Animated tunnel, wave & geometric graphic frames' },
  { id: 'circle_tunnel', label: 'Liquid Tunnel (24 frames)', desc: 'Rotating cyan/magenta beam tunnel' },
  { id: 'graphic_star', label: 'Vector Star (18 frames)', desc: 'Spinning multi-color laser graphic' },
  { id: 'static_spot', label: 'Static Dwell Test (1 frame)', desc: 'Single-point test frame (triggers stationary safety alert)' },
];

export function normalizeIldaCoord(value: number): number {
  const n = value / 32768;
  return Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;
}
