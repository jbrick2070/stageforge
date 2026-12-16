/**
 * Wave N (Show v30) AV surface, projector, and multi-surface video mapping types.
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

export interface AvVideoReceiver {
  id: string;
  wallId: string;
  crop?: AvUvCrop;
  corners?: AvUvQuad;
}

export interface AvVideoMapping {
  id: string;
  label: string;
  /** Optional: absent represents an unbound slot (e.g., live browser capture in Sprint 64). */
  source?: AvVideoMappingSource;
  receivers: AvVideoReceiver[];
}

export interface StageAvConfig {
  projectors?: AvProjector[];
  videoMappings?: AvVideoMapping[];
}

export const MAX_AV_PROJECTORS = 16;
export const MAX_AV_VIDEO_MAPPINGS = 16;
export const MAX_AV_MAPPING_RECEIVERS = 8;
