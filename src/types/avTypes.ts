/**
 * Wave N (Show v30) & Wave O (Show v31) AV surface, projector, multi-surface video mapping,
 * relinkable live-capture placeholder, and pixel-map preview types.
 * Pure types & constants — zero runtime footprint in startup closures.
 */

export type WallSupportKind = 'floor-supported' | 'flown' | 'unknown';

export type AvUvPoint = [number, number];

/** Normalized UV quad in wall or projector raster space `[0, 1]^2`, ordered BL, BR, TR, TL (origin bottom-left). */
export type AvUvQuad = [AvUvPoint, AvUvPoint, AvUvPoint, AvUvPoint];

export interface AvUvCrop {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface AvBlendEdge {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  gamma?: number;
}

export interface AvPosition3D {
  x: number;
  y: number;
  z: number;
}

export interface AvProjector {
  id: string;
  label: string;
  position: AvPosition3D;
  yaw: number;
  pitch: number;
  roll?: number;
  throwRatio: number;
  aspectRatio: number;
  lensShiftH?: number;
  lensShiftV?: number;
  lumens?: number;
  targetWallId?: string;
  mappingId?: string;
  blendEdge?: AvBlendEdge;
  outputCorners?: AvUvQuad;
}

export interface AvVideoMappingSource {
  mediaName: string;
  sha256?: string;
}

/** Wave O (Show v31 / Card A3): Relinkable authored live-capture intent. Never stores device IDs, pixels, or OS handles. */
export type AvLiveCaptureKind = 'camera' | 'window';

export interface AvLivePlaceholder {
  kind: AvLiveCaptureKind;
  /** Optional generic authored slot name (1..80 chars, never populated from OS/hardware device or window titles). */
  label?: string;
}

export interface AvVideoReceiver {
  id: string;
  wallId: string;
  crop?: AvUvCrop;
  corners?: AvUvQuad;
}

export interface AvVideoMapping {
  id: string;
  label: string;
  /** Optional recorded media source (acts as recorded fallback when `livePlaceholder` is also set). */
  source?: AvVideoMappingSource;
  /** Optional Wave O (Show v31) relinkable live capture placeholder (never persists device IDs, pixels, or OS handles). */
  livePlaceholder?: AvLivePlaceholder;
  receivers: AvVideoReceiver[];
}

/** Wave O (Show v31 / Card A4): Pixel-map preview addressing & sampling definitions (preview-only; wire TX gated on P7). */
export type AvPixelColorOrder = 'RGB' | 'GRB' | 'BGR' | 'RGBW' | 'GRBW';

export type AvPixelOrientation =
  | 'tl-row'
  | 'tr-row'
  | 'bl-row'
  | 'br-row'
  | 'tl-col'
  | 'tr-col'
  | 'bl-col'
  | 'br-col';

export type AvPixelUniverseBoundaryRule =
  | 'no-split-pixel'
  | 'pack-contiguous'
  | 'new-universe-per-row';

export interface AvPixelMapSource {
  kind: 'mapping' | 'test-pattern';
  /** Present only when `kind === 'mapping'`. Dangling references render dark with a warning. */
  mappingId?: string;
}

export interface AvPixelMapFootprint {
  /** Total DMX channels per fixture pixel (3..32). */
  channels: number;
  /** 0-based channel offset of the first color channel inside the fixture footprint. */
  colorOffset: number;
  /** Optional 0-based dimmer channel offset inside the fixture footprint (must not overlap color channels). */
  dimmerOffset?: number;
}

export interface AvPixelMap {
  id: string;
  label: string;
  source: AvPixelMapSource;
  cols: number;
  rows: number;
  colorOrder: AvPixelColorOrder;
  orientation: AvPixelOrientation;
  serpentine?: boolean;
  fixtureFootprint: AvPixelMapFootprint;
  /** 1-based P2 logical DMX universe (1..16). */
  startUniverse: number;
  /** 1-based DMX start channel (1..512). */
  startChannel: number;
  universeBoundaryRule: AvPixelUniverseBoundaryRule;
  /** Optional normalized crop inside the raw mapping source before pixel sampling. */
  crop?: AvUvCrop;
  enabled?: boolean;
}

export interface StageAvConfig {
  projectors?: AvProjector[];
  videoMappings?: AvVideoMapping[];
  pixelMaps?: AvPixelMap[];
}

export const MAX_AV_PROJECTORS = 16;
export const MAX_AV_VIDEO_MAPPINGS = 16;
export const MAX_AV_MAPPING_RECEIVERS = 8;
export const MAX_AV_PIXEL_MAPS = 8;
export const MAX_AV_PIXEL_MAP_GRID_DIM = 64;
export const MAX_AV_PIXEL_MAP_PIXELS = 1024;
export const MAX_AV_PIXEL_FOOTPRINT_CHANNELS = 32;
