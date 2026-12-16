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
import type { AvUvQuad, StageAvConfig } from '../types/avTypes';

export const AV_VALIDATE_SENTINEL = 'stageforge.av.validate.v1';

const QUAD_CROSS_EPS = 1e-6;
const QUAD_MIN_AREA = 1e-4;
const CROP_MIN_SPAN = 1e-4;
const LENS_FOV_TOLERANCE_DEG = 0.05;

/**
 * Verify a 4-corner normalized UV quad (BL, BR, TR, TL) is strictly convex,
 * has consistent non-zero winding (either CCW or CW, rejecting bowties/collinear edges),
 * and spans at least `QUAD_MIN_AREA` in `[0, 1]^2`.
 */
export function validateConvexUvQuad(quad: AvUvQuad): { ok: true; area: number; winding: 1 | -1 } | { ok: false; reason: string } {
  if (!Array.isArray(quad) || quad.length !== 4) {
    return { ok: false, reason: 'must have exactly 4 corner points' };
  }
  for (let i = 0; i < 4; i++) {
    const pt = quad[i];
    if (!Array.isArray(pt) || pt.length !== 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      return { ok: false, reason: `corner ${i} must be a finite [u, v] pair` };
    }
    if (pt[0] < 0 || pt[0] > 1 || pt[1] < 0 || pt[1] > 1) {
      return { ok: false, reason: `corner ${i} must stay within [0, 1]` };
    }
  }
  let sign: 1 | -1 | 0 = 0;
  let twiceArea = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const e1x = b[0] - a[0];
    const e1y = b[1] - a[1];
    const e2x = c[0] - b[0];
    const e2y = c[1] - b[1];
    const cross = e1x * e2y - e1y * e2x;
    if (Math.abs(cross) <= QUAD_CROSS_EPS) {
      return { ok: false, reason: 'must be strictly convex with non-collinear corners' };
    }
    const curSign: 1 | -1 = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) {
      return { ok: false, reason: 'must be strictly convex without self-intersection or concave corners' };
    }
    twiceArea += a[0] * b[1] - b[0] * a[1];
  }
  const area = Math.abs(twiceArea) * 0.5;
  if (area < QUAD_MIN_AREA) {
    return { ok: false, reason: `must cover at least ${QUAD_MIN_AREA} normalized area` };
  }
  return { ok: true, area, winding: sign as 1 | -1 };
}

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
  const av = stage?.av;
  if (!av) return;

  const wallIds = new Set<string>(['main-led']);
  for (const w of stage?.walls ?? []) {
    if (typeof w?.id === 'string') wallIds.add(w.id);
  }

  const mappingIds = new Set<string>();
  const receiverIds = new Set<string>();
  const claimedWallIds = new Set<string>();

  for (let i = 0; i < (av.videoMappings?.length ?? 0); i++) {
    const m = av.videoMappings![i];
    const mPath = `show.stage.av.videoMappings[${i}]`;
    if (typeof m.label !== 'string' || !m.label.trim()) {
      invalid(`${mPath}.label`, 'must be a non-empty string');
    }
    if (wallIds.has(m.id)) {
      invalid(`${mPath}.id`, 'must not collide with a stage wall ID');
    }
    if (mappingIds.has(m.id)) {
      invalid(`${mPath}.id`, 'duplicates another video mapping ID');
    }
    mappingIds.add(m.id);

    for (let j = 0; j < m.receivers.length; j++) {
      const r = m.receivers[j];
      const rPath = `${mPath}.receivers[${j}]`;
      if (receiverIds.has(r.id)) {
        invalid(`${rPath}.id`, 'duplicates another video receiver ID');
      }
      receiverIds.add(r.id);

      if (claimedWallIds.has(r.wallId)) {
        invalid(`${rPath}.wallId`, `wall "${r.wallId}" already has a video receiver (max 1 receiver per wall)`);
      }
      claimedWallIds.add(r.wallId);

      if (r.crop) {
        if (r.crop.u1 - r.crop.u0 < CROP_MIN_SPAN) {
          invalid(`${rPath}.crop`, 'must have u0 < u1 with non-zero width');
        }
        if (r.crop.v1 - r.crop.v0 < CROP_MIN_SPAN) {
          invalid(`${rPath}.crop`, 'must have v0 < v1 with non-zero height');
        }
      }

      if (r.corners) {
        const res = validateConvexUvQuad(r.corners);
        if (!res.ok) invalid(`${rPath}.corners`, res.reason);
      }
    }
  }

  const projectorIds = new Set<string>();
  for (let i = 0; i < (av.projectors?.length ?? 0); i++) {
    const p = av.projectors![i];
    const pPath = `show.stage.av.projectors[${i}]`;
    if (typeof p.label !== 'string' || !p.label.trim()) {
      invalid(`${pPath}.label`, 'must be a non-empty string');
    }
    if (projectorIds.has(p.id)) {
      invalid(`${pPath}.id`, 'duplicates another projector ID');
    }
    if (mappingIds.has(p.id) || wallIds.has(p.id)) {
      invalid(`${pPath}.id`, 'must not collide with a wall or video mapping ID');
    }
    projectorIds.add(p.id);

    if (p.mappingId !== undefined && !mappingIds.has(p.mappingId)) {
      invalid(`${pPath}.mappingId`, `references unknown video mapping "${p.mappingId}"`);
    }

    if (p.blendEdge) {
      const lr = (p.blendEdge.left ?? 0) + (p.blendEdge.right ?? 0);
      const tb = (p.blendEdge.top ?? 0) + (p.blendEdge.bottom ?? 0);
      if (lr > 1 + 1e-9) invalid(`${pPath}.blendEdge`, 'left + right blend cannot exceed 1.0');
      if (tb > 1 + 1e-9) invalid(`${pPath}.blendEdge`, 'top + bottom blend cannot exceed 1.0');
    }

    if (p.outputCorners) {
      const res = validateConvexUvQuad(p.outputCorners);
      if (!res.ok) invalid(`${pPath}.outputCorners`, res.reason);
    }
  }
}

export interface AvDanglingRefWarning {
  readonly kind: 'receiver-wall' | 'projector-target-wall';
  readonly ownerId: string;
  readonly ownerLabel: string;
  readonly missingWallId: string;
  readonly message: string;
}

/**
 * Non-fatal dangling-wall diagnostics for `stage.av` (matches Cable Book & Venue V5 policy:
 * files referencing a deleted wall load cleanly and surface visible warnings instead of failing).
 */
export function collectAvDanglingRefWarnings(
  stage?: { walls?: ReadonlyArray<{ id: string }>; av?: StageAvConfig },
): AvDanglingRefWarning[] {
  const av = stage?.av;
  if (!av) return [];
  const wallIds = new Set<string>(['main-led']);
  for (const w of stage?.walls ?? []) wallIds.add(w.id);
  const warnings: AvDanglingRefWarning[] = [];
  for (const m of av.videoMappings ?? []) {
    for (const r of m.receivers) {
      if (!wallIds.has(r.wallId)) {
        warnings.push({
          kind: 'receiver-wall',
          ownerId: m.id,
          ownerLabel: m.label,
          missingWallId: r.wallId,
          message: `Video mapping "${m.label}" references missing wall "${r.wallId}".`,
        });
      }
    }
  }
  for (const p of av.projectors ?? []) {
    if (p.targetWallId && !wallIds.has(p.targetWallId)) {
      warnings.push({
        kind: 'projector-target-wall',
        ownerId: p.id,
        ownerLabel: p.label,
        missingWallId: p.targetWallId,
        message: `Projector "${p.label}" targets missing wall "${p.targetWallId}".`,
      });
    }
  }
  return warnings;
}
