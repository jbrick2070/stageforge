import type { FloorFxUnit, MountedFixtureGroup, PlanPoint, RigConfig, TrussPodConfig } from '../types/show';
import { fixtureInterchangeKey, fixtureUnitOverride } from './dmxPatch';
import { editFixtureUnit, localFixturePose, type FixturePlacement } from './fixturePlacement';
import { getTrussProfile, trussMountY } from './rigCatalog';
import { MAX_RIG_COORDINATE, podLocalPoint, podWorldPoint, stageSurfaceHeight, trussCenterLine } from './stageDesign';

export const FEET_PER_METRE = 3.28084;

export function formatMetresOrFeet(metres: number, unit: 'm' | 'ft', decimals = 2): string {
  if (!Number.isFinite(metres)) return unit === 'ft' ? '0 ft' : '0 m';
  if (unit === 'ft') return `${(metres * FEET_PER_METRE).toFixed(decimals)} ft`;
  return `${Number(metres.toFixed(decimals))} m`;
}

/**
 * Canonical mount Y offset in a truss pod's local frame.
 * Matches `geometryBuilders.ts:buildTrussGeometry` and `fixturePlacement.ts:hungFixtureMounts`.
 */
export function podMountY(pod: TrussPodConfig): number {
  if (getTrussProfile(pod.trussProfileId)) {
    return trussMountY(pod.trussProfileId, pod.shape, pod.width);
  }
  if (pod.shape === 'circle') {
    return -Math.min(0.24, pod.width * 0.14) - 0.04;
  }
  return -0.28;
}

/** Stable selection identity independent of derived/minted `unitId`. */
export function fixtureSelectionKey(unit: Pick<FixturePlacement, 'patch' | 'group' | 'index'>): string {
  return fixtureInterchangeKey(unit.patch.scope, unit.group.id, unit.index);
}

export interface TrussProjection {
  local: { x: number; y: number; z: number };
  world: { x: number; y: number; z: number };
  /** Tangent-perpendicular local yaw (same convention as `trussMounts`). */
  localYaw: number;
  arcLength: number;
  totalLength: number;
}

function snapValue(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return value;
  return Math.round(value / step) * step;
}

function clampCoord(value: number): number {
  return Math.max(-MAX_RIG_COORDINATE, Math.min(MAX_RIG_COORDINATE, value));
}

function round3(value: number): number {
  return Number(value.toFixed(3));
}

interface PolySegment {
  start: PlanPoint;
  end: PlanPoint;
  dx: number;
  dz: number;
  length: number;
  offset: number;
}

function buildPolylineSegments(points: readonly PlanPoint[]): { segments: PolySegment[]; totalLength: number } {
  const segments: PolySegment[] = [];
  let offset = 0;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (length <= 1e-6) continue;
    segments.push({ start, end, dx, dz, length, offset });
    offset += length;
  }
  return { segments, totalLength: offset };
}

/** Sample a polyline at arc length `s` in [0, totalLength]. */
function samplePolyline(segments: readonly PolySegment[], totalLength: number, s: number): { x: number; z: number; localYaw: number } {
  if (!segments.length) return { x: 0, z: 0, localYaw: 0 };
  const clamped = Math.max(0, Math.min(totalLength, s));
  let seg = segments[segments.length - 1];
  for (let i = 0; i < segments.length; i++) {
    if (clamped <= segments[i].offset + segments[i].length || i === segments.length - 1) {
      seg = segments[i];
      break;
    }
  }
  const t = seg.length > 0 ? Math.max(0, Math.min(1, (clamped - seg.offset) / seg.length)) : 0;
  return {
    x: seg.start.x + t * seg.dx,
    z: seg.start.z + t * seg.dz,
    localYaw: -Math.atan2(seg.dz, seg.dx),
  };
}

/**
 * Project a world XZ point onto a truss pod's centerline (box, chevron, circle, or path),
 * snapping by arc length along the truss when `snapStep > 0`.
 */
export function constrainPointToPod(
  pod: TrussPodConfig,
  worldPoint: PlanPoint,
  snapStep = 0,
  localYOverride?: number,
): TrussProjection {
  const localTarget = podLocalPoint(pod, worldPoint);
  const y = localYOverride ?? podMountY(pod);

  if (pod.shape === 'circle') {
    const radius = Math.max(0.125, pod.width / 2);
    const totalLength = 2 * Math.PI * radius;
    let angle = Math.atan2(localTarget.z, localTarget.x);
    if (angle < 0) angle += 2 * Math.PI;
    let arcLength = angle * radius;
    if (snapStep > 0 && totalLength > 0) {
      arcLength = ((snapValue(arcLength, snapStep) % totalLength) + totalLength) % totalLength;
      angle = arcLength / radius;
    }
    const localX = round3(radius * Math.cos(angle));
    const localZ = round3(radius * Math.sin(angle));
    const worldXZ = podWorldPoint(pod, { x: localX, z: localZ });
    return {
      local: { x: localX, y: round3(y), z: localZ },
      world: { x: round3(worldXZ.x), y: round3(pod.baseY + y), z: round3(worldXZ.z) },
      localYaw: Math.PI / 2 - angle,
      arcLength,
      totalLength,
    };
  }

  const line = trussCenterLine(pod);
  const { segments, totalLength } = buildPolylineSegments(line);
  if (!segments.length) {
    const worldXZ = podWorldPoint(pod, { x: 0, z: 0 });
    return {
      local: { x: 0, y: round3(y), z: 0 },
      world: { x: round3(worldXZ.x), y: round3(pod.baseY + y), z: round3(worldXZ.z) },
      localYaw: 0,
      arcLength: 0,
      totalLength: 0,
    };
  }

  let bestDistSq = Infinity;
  let bestArc = 0;
  for (const seg of segments) {
    const lenSq = seg.length * seg.length;
    const t = lenSq > 0
      ? Math.max(0, Math.min(1, ((localTarget.x - seg.start.x) * seg.dx + (localTarget.z - seg.start.z) * seg.dz) / lenSq))
      : 0;
    const px = seg.start.x + t * seg.dx;
    const pz = seg.start.z + t * seg.dz;
    const dSq = (localTarget.x - px) ** 2 + (localTarget.z - pz) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestArc = seg.offset + t * seg.length;
    }
  }

  let arcLength = bestArc;
  if (snapStep > 0 && totalLength > 0) {
    arcLength = Math.max(0, Math.min(totalLength, snapValue(arcLength, snapStep)));
  }
  const sampled = samplePolyline(segments, totalLength, arcLength);
  const localX = round3(clampCoord(sampled.x));
  const localZ = round3(clampCoord(sampled.z));
  const worldXZ = podWorldPoint(pod, { x: localX, z: localZ });
  return {
    local: { x: localX, y: round3(y), z: localZ },
    world: { x: round3(worldXZ.x), y: round3(pod.baseY + y), z: round3(worldXZ.z) },
    localYaw: sampled.localYaw,
    arcLength,
    totalLength,
  };
}

export interface FixtureDragOptions {
  constrainToTruss: boolean;
  snapStep: number;
}

export interface FixtureWorldPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/**
 * Compute the new world pose of a dragged fixture unit (either hung on a truss or on the stage floor).
 */
export function computeDraggedFixturePose(
  rig: RigConfig,
  unit: FixturePlacement,
  targetWorldXZ: PlanPoint,
  options: FixtureDragOptions,
): FixtureWorldPose {
  if (!unit.floor && unit.podId) {
    const pod = rig.trussPods.find(p => p.id === unit.podId);
    if (pod && options.constrainToTruss) {
      const authored = fixtureUnitOverride(unit.group, unit.index)?.pose;
      const localY = authored ? authored.y : podMountY(pod);
      const projected = constrainPointToPod(pod, targetWorldXZ, options.snapStep, localY);
      return {
        x: projected.world.x,
        y: projected.world.y,
        z: projected.world.z,
        yaw: unit.yaw,
      };
    }
    const x = round3(clampCoord(snapValue(targetWorldXZ.x, options.snapStep)));
    const z = round3(clampCoord(snapValue(targetWorldXZ.z, options.snapStep)));
    return { x, y: round3(unit.position.y), z, yaw: unit.yaw };
  }

  // Floor fixture: snap on world XZ and track deck surface height cleanly.
  const x = round3(clampCoord(snapValue(targetWorldXZ.x, options.snapStep)));
  const z = round3(clampCoord(snapValue(targetWorldXZ.z, options.snapStep)));
  const y = round3(stageSurfaceHeight(rig, x, z));
  return { x, y, z, yaw: unit.yaw };
}

/**
 * Pure pose-only preview patch for interactive drag (`pointermove`).
 * Deliberately does NOT call `editFixtureUnit` / `buildDmxPatch` or mint a UUID,
 * preventing React key churn and DMX-patch recomputation on every frame.
 */
export function previewFixturePose(
  rig: RigConfig,
  unit: FixturePlacement,
  worldPose: FixtureWorldPose,
): RigConfig {
  const localPose = localFixturePose(rig, unit, worldPose);
  const patchGroup = <T extends MountedFixtureGroup | FloorFxUnit>(group: T): T => {
    if (group.id !== unit.group.id) return group;
    const prev = fixtureUnitOverride(group, unit.index);
    const nextOverride = prev ? { ...prev, pose: localPose } : { index: unit.index, pose: localPose };
    const unitOverrides = [
      ...(group.unitOverrides ?? []).filter(item => item.index !== unit.index),
      nextOverride,
    ].sort((a, b) => a.index - b.index);
    return { ...group, unitOverrides };
  };
  if (unit.floor) {
    return { ...rig, floorFx: rig.floorFx.map(patchGroup) };
  }
  return {
    ...rig,
    trussPods: rig.trussPods.map(pod =>
      pod.id !== unit.podId ? pod : { ...pod, fixtures: pod.fixtures.map(patchGroup) },
    ),
  };
}

/**
 * Commit a fixture drag once on `pointerup` via `editFixtureUnit`, preserving DMX patch
 * and minting/preserving durable `unitId` cleanly.
 */
export function commitDraggedFixturePose(
  rig: RigConfig,
  unit: FixturePlacement,
  worldPose: FixtureWorldPose,
  legacyUuid?: string,
): RigConfig {
  const pose = localFixturePose(rig, unit, worldPose);
  return editFixtureUnit(rig, unit, { pose }, legacyUuid);
}

/**
 * Find the matching unit in a newly rebuilt `FixturePlacement[]` by stable selection key
 * `(scope, groupId, index)` — survives `unitId` minting on first edit.
 */
export function findFixtureBySelectionKey(
  units: readonly FixturePlacement[],
  selectionKey: string,
): FixturePlacement | undefined {
  return units.find(unit => fixtureSelectionKey(unit) === selectionKey);
}
