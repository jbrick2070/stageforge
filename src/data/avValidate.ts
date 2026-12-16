/**
 * Lazy Show v30 semantic validator for `stage.av` (projectors, video mappings, UV quads)
 * and extended `$defs/cameraShot` sensor/lens optics.
 *
 * Strictly lazy — reached ONLY through `src/schemas/showSchemaLoaders.ts` (v30)
 * and lazy AV authoring modules; guarded out of both startup closures in `scripts/check-bundle.mjs`.
 */

import type { SchemaInvalidFn } from './cableBookValidate';
import {
  deriveVerticalFovDeg,
  MAX_CAMERA_SHOT_FOV,
  MIN_CAMERA_POSE_FOV,
  type ShowCameraShot,
} from './cameraShotTypes';
import type { StageAvConfig } from '../types/avTypes';
import {
  collectAvDanglingRefWarnings,
  validateConvexUvQuad,
  validateStageAvSchema,
  type AvDanglingRefWarning,
} from './avStageValidate';

export const AV_VALIDATE_SENTINEL = 'stageforge.av.validate.v1';

const LENS_FOV_TOLERANCE_DEG = 0.05;

export { collectAvDanglingRefWarnings, validateConvexUvQuad, validateStageAvSchema, type AvDanglingRefWarning };

/** Lazy Show v30 cross-field semantic checks for `stage.av` and `cameraShots` sensor/lens optics. */
export function validateAvAndCameraSchema(show: Record<string, unknown>, invalid: SchemaInvalidFn): void {
  // 1. Extended cameraShots sensor/lens optics & near/far frustum ordering.
  const shots = show.cameraShots as ShowCameraShot[] | undefined;
  if (Array.isArray(shots)) {
    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      const path = `show.cameraShots[${i}]`;
      const hasW = shot.sensorWidthMm !== undefined;
      const hasH = shot.sensorHeightMm !== undefined;
      const hasF = shot.focalLengthMm !== undefined;
      if (hasW || hasH || hasF) {
        if (!hasW || !hasH || !hasF) {
          invalid(path, 'must specify sensorWidthMm, sensorHeightMm, and focalLengthMm together');
        }
        const derivedFov = deriveVerticalFovDeg(shot.sensorHeightMm!, shot.focalLengthMm!);
        if (!Number.isFinite(derivedFov) || derivedFov < MIN_CAMERA_POSE_FOV || derivedFov > MAX_CAMERA_SHOT_FOV) {
          invalid(path, `sensor/lens combination yields vertical FOV ${derivedFov.toFixed(2)}° outside ${MIN_CAMERA_POSE_FOV}°..${MAX_CAMERA_SHOT_FOV}°`);
        }
        if (Math.abs(shot.fov - derivedFov) > LENS_FOV_TOLERANCE_DEG) {
          invalid(`${path}.fov`, `must be within ${LENS_FOV_TOLERANCE_DEG}° of sensor/lens vertical FOV (${derivedFov.toFixed(2)}°)`);
        }
      }
      if (shot.nearM !== undefined && shot.farM !== undefined && shot.nearM >= shot.farM) {
        invalid(`${path}.nearM`, 'must be strictly less than farM');
      }
    }
  }

  // 2. Stage AV (projectors & videoMappings).
  const stage = show.stage as { walls?: Array<{ id: string }>; av?: StageAvConfig } | undefined;
  validateStageAvSchema(stage, invalid);
}
