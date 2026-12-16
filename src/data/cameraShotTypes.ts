/**
 * Marker-free shared camera-shot types & bounds for Show v23 Camera Track (EL9).
 *
 * CRITICAL (T9 / EL9): `showFile.ts`, `cameraTrack.ts`, and `types/show.ts` import ONLY
 * from this module — never from `savedShots.ts` (which holds D4's local-storage key
 * that must stay outside both `xr-show.html` and `index.html` static closures).
 */

export const MAX_SHOW_CAMERA_SHOTS = 32;
export const MAX_CAMERA_SHOT_NAME_LEN = 48;
export const MAX_CAMERA_SHOT_ID_LEN = 256;
export const MAX_CAMERA_SHOT_COORD = 10_000;
export const MAX_CAMERA_SHOT_MOVE_MS = 20_000;
export const MIN_CAMERA_SHOT_FOV = 15;
export const MIN_CAMERA_POSE_FOV = 0.5;
export const MAX_CAMERA_SHOT_FOV = 110;
export const DEFAULT_CAMERA_SHOT_FOV = 52;
export const MIN_CAMERA_LOOK_DIST_SQ = 1e-8;
export const MIN_CAMERA_SENSOR_WIDTH_MM = 4;
export const MAX_CAMERA_SENSOR_WIDTH_MM = 70;
export const MIN_CAMERA_SENSOR_HEIGHT_MM = 3;
export const MAX_CAMERA_SENSOR_HEIGHT_MM = 55;
export const MIN_CAMERA_FOCAL_LENGTH_MM = 8;
export const MAX_CAMERA_FOCAL_LENGTH_MM = 600;
export const MIN_CAMERA_NEAR_M = 0.1;
export const MAX_CAMERA_NEAR_M = 50;
export const MIN_CAMERA_FAR_M = 1;
export const MAX_CAMERA_FAR_M = 500;

export type CameraShotEase = 'cut' | 'linear' | 'smooth';

export const CAMERA_SHOT_EASES: readonly CameraShotEase[] = Object.freeze(['cut', 'linear', 'smooth']);

/** Authored perspective camera shot embedded in Show v23 (`cameraShots[]`, <= 32 entries), extended with optional sensor/lens optics in Show v30. */
export interface ShowCameraShot {
  readonly id: string;
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
  readonly sensorWidthMm?: number;
  readonly sensorHeightMm?: number;
  readonly focalLengthMm?: number;
  readonly nearM?: number;
  readonly farM?: number;
}

/** Camera shot transition binding attached to a `ShowCue` or `TimelineEvent` (Show v23). */
export interface CameraShotBinding {
  readonly id: string;
  readonly moveMs: number;
  readonly ease: CameraShotEase;
}

/** Mutable scratch target filled in-place by `resolveCameraPose` (zero per-frame allocations). */
export interface ResolvedCameraPose {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  activeShotId: string | null;
  fromShotId: string | null;
  transitionT: number;
  hasPose: boolean;
}

export function isFiniteCameraVec3(v: unknown): v is readonly [number, number, number] {
  return (
    Array.isArray(v)
    && v.length === 3
    && typeof v[0] === 'number' && Number.isFinite(v[0])
    && typeof v[1] === 'number' && Number.isFinite(v[1])
    && typeof v[2] === 'number' && Number.isFinite(v[2])
  );
}

export function hasNonZeroCameraLookVector(
  position: readonly [number, number, number],
  target: readonly [number, number, number],
): boolean {
  const dx = target[0] - position[0];
  const dy = target[1] - position[1];
  const dz = target[2] - position[2];
  return dx * dx + dy * dy + dz * dz >= MIN_CAMERA_LOOK_DIST_SQ;
}

export function clampCameraShotFov(fov: number): number {
  if (!Number.isFinite(fov)) return DEFAULT_CAMERA_SHOT_FOV;
  return Math.max(MIN_CAMERA_SHOT_FOV, Math.min(MAX_CAMERA_SHOT_FOV, Math.round(fov * 10) / 10));
}

/**
 * Runtime perspective pose clamp supporting Show v30 telephoto shots down to 0.5° without rounding
 * sub-15° lenses, while preserving exact legacy v23–v29 rounding at 15° and above.
 */
export function clampCameraPoseFov(fov: number): number {
  if (!Number.isFinite(fov)) return DEFAULT_CAMERA_SHOT_FOV;
  if (fov >= MIN_CAMERA_SHOT_FOV) {
    return Math.min(MAX_CAMERA_SHOT_FOV, Math.round(fov * 10) / 10);
  }
  return Math.max(MIN_CAMERA_POSE_FOV, fov);
}

/** Exact vertical FOV in degrees derived from sensor height and focal length in mm. */
export function deriveVerticalFovDeg(sensorHeightMm: number, focalLengthMm: number): number {
  return (2 * Math.atan(sensorHeightMm / (2 * focalLengthMm)) * 180) / Math.PI;
}

/** True when a camera shot requires Show v30 (sub-15° telephoto FOV or authored sensor/lens/frustum optics). */
export function hasCameraShotV30Fields(shot: ShowCameraShot): boolean {
  return (
    shot.fov < MIN_CAMERA_SHOT_FOV ||
    shot.sensorWidthMm !== undefined ||
    shot.sensorHeightMm !== undefined ||
    shot.focalLengthMm !== undefined ||
    shot.nearM !== undefined ||
    shot.farM !== undefined
  );
}

/**
 * Convert perspective `(fov, zoom)` into equivalent vertical FOV at `zoom = 1` (L6),
 * clamped to the legacy v23–v29 `[15°, 110°]` range so `promoteLocalShotToShowShot` never silently bumps shows to v30.
 */
export function effectivePerspectiveFov(fov: number, zoom = 1): number {
  const safeFov = clampCameraShotFov(fov);
  if (!Number.isFinite(zoom) || zoom <= 0 || Math.abs(zoom - 1) <= 1e-4) {
    return safeFov;
  }
  const halfRad = (safeFov * Math.PI) / 360;
  const effRad = 2 * Math.atan(Math.tan(halfRad) / zoom);
  return clampCameraShotFov((effRad * 180) / Math.PI);
}

/**
 * Convert perspective `(fov, zoom)` into equivalent vertical FOV at `zoom = 1` across the full
 * Show v30 telephoto pose range `[0.5°, 110°]` for capture, director, and PiP runtime consumers.
 */
export function effectiveCameraPoseFov(fov: number, zoom = 1): number {
  const safeFov = clampCameraPoseFov(fov);
  if (!Number.isFinite(zoom) || zoom <= 0 || Math.abs(zoom - 1) <= 1e-4) {
    return safeFov;
  }
  const halfRad = (safeFov * Math.PI) / 360;
  const effRad = 2 * Math.atan(Math.tan(halfRad) / zoom);
  return clampCameraPoseFov((effRad * 180) / Math.PI);
}

export function clampCameraShotCoord(value: number): number {
  return Math.max(-MAX_CAMERA_SHOT_COORD, Math.min(MAX_CAMERA_SHOT_COORD, value));
}

export function clampCameraShotMoveMs(moveMs: number): number {
  if (!Number.isFinite(moveMs)) return 0;
  return Math.max(0, Math.min(MAX_CAMERA_SHOT_MOVE_MS, Math.round(moveMs)));
}

export function isCameraShotEase(value: unknown): value is CameraShotEase {
  return value === 'cut' || value === 'linear' || value === 'smooth';
}

export function sanitizeCameraShotName(raw: string | undefined, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_CAMERA_SHOT_NAME_LEN);
  return trimmed.length > 0 ? trimmed : fallback;
}

export function cloneShowCameraShot(shot: ShowCameraShot): ShowCameraShot {
  return {
    id: shot.id,
    name: shot.name,
    position: [shot.position[0], shot.position[1], shot.position[2]],
    target: [shot.target[0], shot.target[1], shot.target[2]],
    fov: shot.fov,
    ...(shot.sensorWidthMm !== undefined ? { sensorWidthMm: shot.sensorWidthMm } : {}),
    ...(shot.sensorHeightMm !== undefined ? { sensorHeightMm: shot.sensorHeightMm } : {}),
    ...(shot.focalLengthMm !== undefined ? { focalLengthMm: shot.focalLengthMm } : {}),
    ...(shot.nearM !== undefined ? { nearM: shot.nearM } : {}),
    ...(shot.farM !== undefined ? { farM: shot.farM } : {}),
  };
}

export function cloneCameraShotBinding(binding: CameraShotBinding): CameraShotBinding {
  return {
    id: binding.id,
    moveMs: clampCameraShotMoveMs(binding.moveMs),
    ease: isCameraShotEase(binding.ease) ? binding.ease : 'smooth',
  };
}

export function createCameraPoseScratch(): ResolvedCameraPose {
  return {
    position: [0, 0, 0],
    target: [0, 0, -1],
    fov: DEFAULT_CAMERA_SHOT_FOV,
    activeShotId: null,
    fromShotId: null,
    transitionT: 1,
    hasPose: false,
  };
}

/**
 * Promote a local perspective shot (e.g. from D4 Saved Shots) into a show-embedded `ShowCameraShot` (v23).
 * Rejects orthographic shots, degenerate look vectors, and exceeding the 32-shot schema ceiling.
 */
export function promoteLocalShotToShowShot(
  existingShots: readonly ShowCameraShot[],
  source: {
    readonly name?: string;
    readonly position: readonly [number, number, number];
    readonly target: readonly [number, number, number];
    readonly fov: number;
    readonly zoom?: number;
    readonly projection?: 'perspective' | 'orthographic';
  },
): { readonly ok: true; readonly shots: ShowCameraShot[]; readonly added: ShowCameraShot }
  | { readonly ok: false; readonly error: string } {
  if (source.projection === 'orthographic') {
    return {
      ok: false,
      error: 'Show camera tracks support perspective shots only. Switch to a perspective view to add to show.',
    };
  }
  if (existingShots.length >= MAX_SHOW_CAMERA_SHOTS) {
    return {
      ok: false,
      error: `Up to ${MAX_SHOW_CAMERA_SHOTS} authored camera shots are supported per show. Remove one to add another.`,
    };
  }
  if (!isFiniteCameraVec3(source.position) || !isFiniteCameraVec3(source.target)) {
    return { ok: false, error: 'Camera shot coordinates must be finite numbers.' };
  }
  const pos: [number, number, number] = [
    clampCameraShotCoord(source.position[0]),
    clampCameraShotCoord(source.position[1]),
    clampCameraShotCoord(source.position[2]),
  ];
  const tgt: [number, number, number] = [
    clampCameraShotCoord(source.target[0]),
    clampCameraShotCoord(source.target[1]),
    clampCameraShotCoord(source.target[2]),
  ];
  if (!hasNonZeroCameraLookVector(pos, tgt)) {
    return { ok: false, error: 'Camera shot position and target cannot be identical.' };
  }
  const usedIds = new Set(existingShots.map((s) => s.id));
  let suffix = existingShots.length + 1;
  let id = `cam-${suffix}`;
  while (usedIds.has(id)) {
    suffix++;
    id = `cam-${suffix}`;
  }
  const added: ShowCameraShot = {
    id,
    name: sanitizeCameraShotName(source.name, `Cam ${suffix}`),
    position: pos,
    target: tgt,
    fov: effectivePerspectiveFov(source.fov, source.zoom),
  };
  return {
    ok: true,
    shots: [...existingShots.map(cloneShowCameraShot), added],
    added,
  };
}
