import { stageSurfaceHeight } from '../data/stageDesign';
import {
  AUDIENCE_LANDING_RADIUS_M,
  audienceFloorLandings,
  clubStandingArea,
  computeVenueBounds,
} from '../data/venueBounds';
import type { RigConfig } from '../types/show';
import { landingClear, type XrAudienceObstacle, type XrPoint3 } from './audienceExperience';
import { easyStageObstacles, easyStandingClear, type XrShowViewpoint } from './xrShowChoreography';

export const XR_SPOT_MAX_DIST_M = 40;
const EPS = 1e-6;

export interface XrSpotResult {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly viewpoint: XrShowViewpoint | null;
}

/**
 * Resolve where a pointer ray lands on an Easy Build stage or audience floor.
 * Returns `null` if the ray misses everything within 40 m.
 * Returns `viewpoint: null` when the spot is visible but not safe to stand on.
 */
export function spotFromRay(
  rig: RigConfig,
  obstacles: readonly XrAudienceObstacle[],
  origin: XrPoint3,
  direction: XrPoint3,
  yawRad: number,
  blocks?: (x: number, z: number) => boolean,
): XrSpotResult | null {
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (!Number.isFinite(len) || len < EPS) return null;
  const dx = direction.x / len;
  const dy = direction.y / len;
  const dz = direction.z / len;
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;

  const bounds = computeVenueBounds(rig);
  let bestT = XR_SPOT_MAX_DIST_M + EPS;
  let hitKind: 'none' | 'floor' | 'top' | 'side' = 'none';
  let hitX = 0;
  let hitZ = 0;
  let hitPlatform: { x: number; z: number; width: number; depth: number; height: number } | null = null;
  let sideNx = 0;
  let sideNz = 0;

  const consider = (t: number, kind: 'floor' | 'top' | 'side', x: number, z: number) => {
    if (t < 0.05 || t > bestT) return false;
    bestT = t;
    hitKind = kind;
    hitX = x;
    hitZ = z;
    return true;
  };

  // Floor plane at y = 0 inside venue limits
  if (dy < -EPS && oy > 0) {
    const t = -oy / dy;
    const x = ox + dx * t;
    const z = oz + dz * t;
    if (Math.abs(x) <= bounds.halfWidth + EPS && z >= bounds.backZ - EPS && z <= bounds.rearZ + EPS) {
      consider(t, 'floor', x, z);
    }
  }

  // Platforms as solid boxes [0, height]
  for (const p of rig.platforms ?? []) {
    const minX = p.x - p.width / 2;
    const maxX = p.x + p.width / 2;
    const minZ = p.z - p.depth / 2;
    const maxZ = p.z + p.depth / 2;
    const h = p.height;
    if (h <= 0) continue;

    // Top face (ray coming down)
    if (dy < -EPS && oy > h - EPS) {
      const t = (h - oy) / dy;
      const x = ox + dx * t;
      const z = oz + dz * t;
      if (x >= minX - EPS && x <= maxX + EPS && z >= minZ - EPS && z <= maxZ + EPS) {
        if (consider(t, 'top', x, z)) {
          hitPlatform = p;
          sideNx = 0;
          sideNz = 0;
        }
      }
    }

    // Four vertical side faces (ray may go up!)
    if (Math.abs(dx) > EPS) {
      for (const [fx, nx] of [[minX, 1], [maxX, -1]] as const) {
        const t = (fx - ox) / dx;
        if (t < 0.05 || t > bestT) continue;
        const y = oy + dy * t;
        const z = oz + dz * t;
        if (y >= -EPS && y <= h + EPS && z >= minZ - EPS && z <= maxZ + EPS) {
          if (consider(t, 'side', fx, z)) {
            hitPlatform = p;
            sideNx = nx;
            sideNz = 0;
          }
        }
      }
    }
    if (Math.abs(dz) > EPS) {
      for (const [fz, nz] of [[minZ, 1], [maxZ, -1]] as const) {
        const t = (fz - oz) / dz;
        if (t < 0.05 || t > bestT) continue;
        const y = oy + dy * t;
        const x = ox + dx * t;
        if (y >= -EPS && y <= h + EPS && x >= minX - EPS && x <= maxX + EPS) {
          if (consider(t, 'side', x, fz)) {
            hitPlatform = p;
            sideNx = 0;
            sideNz = nz;
          }
        }
      }
    }
  }

  if (hitKind === 'none') return null;

  const makeViewpoint = (x: number, y: number, z: number): XrShowViewpoint => ({
    id: 'spot',
    label: 'Your spot',
    x,
    z,
    floorY: y,
    yawRad,
    pitchRad: 0,
    virtualTier: false,
  });

  if (hitKind === 'floor') {
    const floorLimits = audienceFloorLandings(bounds);
    const floorOccupants: XrAudienceObstacle[] = [...obstacles];
    let ok =
      Math.abs(hitX) <= floorLimits.maxX + EPS
      && hitZ >= floorLimits.frontMinZ - EPS
      && hitZ <= floorLimits.maxZ + EPS;

    if (ok && rig.venue === 'club') {
      const club = clubStandingArea(bounds.halfWidth, rig.stageDepth / 2);
      ok =
        hitX >= club.floor.minX - EPS
        && hitX <= club.floor.maxX + EPS
        && hitZ >= club.floor.minZ - EPS
        && hitZ <= club.floor.maxZ + EPS;
      for (const col of club.columns) {
        floorOccupants.push({ x: col.x, z: col.z, y: 0, radius: 0.36, height: 10 });
      }
    } else if (ok && rig.venue === 'arena') {
      ok = Math.abs(hitX) <= bounds.halfWidth - 8.2 + EPS;
    } else if (ok && rig.venue === 'warehouse') {
      ok = Math.abs(hitX) <= bounds.halfWidth - 1.2 + EPS;
    }

    if (ok) {
      const margin = AUDIENCE_LANDING_RADIUS_M + 0.2;
      ok =
        stageSurfaceHeight(rig, hitX - margin, hitZ - margin) === 0
        && stageSurfaceHeight(rig, hitX + margin, hitZ - margin) === 0
        && stageSurfaceHeight(rig, hitX - margin, hitZ + margin) === 0
        && stageSurfaceHeight(rig, hitX + margin, hitZ + margin) === 0
        && stageSurfaceHeight(rig, hitX, hitZ) === 0;
    }
    if (ok && blocks?.(hitX, hitZ)) ok = false;
    if (ok && !landingClear({ x: hitX, z: hitZ, floorY: 0 }, floorOccupants)) ok = false;
    return { x: hitX, y: 0, z: hitZ, viewpoint: ok ? makeViewpoint(hitX, 0, hitZ) : null };
  }

  // Deck hit (top or side)
  const deckOccupants = [...obstacles, ...easyStageObstacles(rig)];
  const canStandDeck = (x: number, z: number, floorY: number) =>
    !blocks?.(x, z)
    && easyStandingClear(rig, { x, z, floorY })
    && landingClear({ x, z, floorY }, deckOccupants);

  if (hitKind === 'top') {
    const y = stageSurfaceHeight(rig, hitX, hitZ);
    return { x: hitX, y, z: hitZ, viewpoint: canStandDeck(hitX, hitZ, y) ? makeViewpoint(hitX, y, hitZ) : null };
  }

  // Side hit: step 0.6 m inward (or middle if narrower than 1.2 m), then up to 4 more steps of 0.5 m
  const p = hitPlatform!;
  const span = sideNx !== 0 ? p.width : p.depth;
  const firstIn = span < 1.2 ? span / 2 : 0.6;
  const x0 = sideNx !== 0 ? hitX + sideNx * firstIn : hitX;
  const z0 = sideNz !== 0 ? hitZ + sideNz * firstIn : hitZ;
  const y0 = Math.max(p.height, stageSurfaceHeight(rig, x0, z0));

  for (let step = 0; step <= 4; step++) {
    const dist = firstIn + step * 0.5;
    if (dist > span - EPS && step > 0) break;
    const cx = sideNx !== 0 ? hitX + sideNx * dist : hitX;
    const cz = sideNz !== 0 ? hitZ + sideNz * dist : hitZ;
    if (cx < p.x - p.width / 2 - EPS || cx > p.x + p.width / 2 + EPS) break;
    if (cz < p.z - p.depth / 2 - EPS || cz > p.z + p.depth / 2 + EPS) break;
    const cy = Math.max(p.height, stageSurfaceHeight(rig, cx, cz));
    if (canStandDeck(cx, cz, cy)) {
      return { x: cx, y: cy, z: cz, viewpoint: makeViewpoint(cx, cy, cz) };
    }
  }
  return { x: x0, y: y0, z: z0, viewpoint: null };
}
