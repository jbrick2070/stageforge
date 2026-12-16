import type { RigConfig } from '../types/show';
import type { VenueArchitecture } from '../types/venueTypes';
import type { NativeStage } from './showFile';
import { getPlatforms } from './stageDesign';
import { ledPlacement } from './stageEquipment';
import { authoredWallFrames, hasVenueRayContent, isCustomMainWall, resolveStudioGeometry, resolveWallBasis, stockWingPose } from './studioGeometryCore';
import {
  computeVenueBounds,
  type AudienceZoneBox,
  type Vec3Tuple,
  type VenueBounds,
} from './venueBounds';

export interface DeckRectSurface {
  readonly id: string;
  readonly name: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly y: number;
}

export interface WallQuadSurface {
  readonly id: string;
  readonly label: string;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly halfW: number;
  readonly halfH: number;
  /** Unit normal facing outward from the screen surface. */
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Unit right axis along wall width (vertical default `uy = 0`). */
  readonly ux: number;
  readonly uy?: number;
  readonly uz: number;
  /** Unit up axis along wall height (vertical default `(0, 1, 0)`). */
  readonly vx?: number;
  readonly vy?: number;
  readonly vz?: number;
}

/** Opaque handle produced by the lazy `venueArchitecture.ts` resolver when `stage.venue` is authored. */
export interface ResolvedVenueRayData {
  readonly replaceProceduralShell: boolean;
  readonly hasWallsOrCeiling: boolean;
  readonly hasSeatingTiers: boolean;
}

export interface SceneRaySurfaces {
  readonly bounds: VenueBounds;
  readonly decks: readonly DeckRectSurface[];
  /** Authored & stock LED walls only (`luxOverlay.ts` assumes extra entries here are stock LED walls). */
  readonly walls: readonly WallQuadSurface[];
  /** Optional authored V4 venue shell & seating tier ray geometry (resolved lazily, fail-closed). */
  readonly venue?: ResolvedVenueRayData;
}

export type RayHitKind = 'deck' | 'floor' | 'wall' | 'ceiling' | 'none';

export interface RayHitResult {
  readonly kind: RayHitKind;
  readonly surfaceLabel: string | null;
  /** Positive distance from ray origin along unit direction, or `null` when no surface hit. */
  readonly distanceM: number | null;
  readonly point: Vec3Tuple | null;
  readonly normal: Vec3Tuple | null;
  /** Incidence angle in degrees (`0` = perpendicular to surface, `90` = parallel/grazing), or `null`. */
  readonly incidenceDeg: number | null;
}

export interface RayAudienceCrossing {
  readonly enters: boolean;
  /** Distance along ray where it enters the audience keep-out box (`y <= minY + 3.0 m`), clamped to `[0, maxT]`. */
  readonly enterT: number | null;
  /** Distance along ray where it exits the audience keep-out box, clamped to `[0, maxT]`. */
  readonly exitT: number | null;
  /** Lowest ray height above audience floor/tier (`>= 0`) over the audience X/Z footprint, or `null`. */
  readonly minClearanceM: number | null;
}

export interface VenueRayResolver {
  build(venue: VenueArchitecture): ResolvedVenueRayData;
  cast(
    origin: Vec3Tuple,
    unitDir: Vec3Tuple,
    data: ResolvedVenueRayData,
    maxDistance: number,
    groundOnly: boolean,
  ): RayHitResult | null;
  intersectAudience(
    origin: Vec3Tuple,
    rawDir: Vec3Tuple,
    base: RayAudienceCrossing,
    data: ResolvedVenueRayData,
    maxT: number,
  ): RayAudienceCrossing;
  nearestAudienceDistance?(origin: Vec3Tuple, data: ResolvedVenueRayData): number | null;
}

let venueRayResolver: VenueRayResolver | null = null;

/** Registered by lazy `venueArchitecture.ts` when v28 schema, Stage Designer, or venue runtime loads. */
export function registerVenueRayResolver(resolver: VenueRayResolver | null): void {
  venueRayResolver = resolver;
}

/** Fail closed if authored V4 venue data is evaluated before the lazy venue resolver is registered. */
export function resolveVenueRayData(venue?: VenueArchitecture): ResolvedVenueRayData | undefined {
  if (!hasVenueRayContent(venue)) return undefined;
  if (!venueRayResolver) throw new Error('Venue resolver not loaded.');
  return venueRayResolver.build(venue!);
}

/** Build the pure physical surface list (decks, LED walls, venue bounds, optional V4 venue) for ray intersection. */
export function buildSceneRaySurfaces(sourceRig: RigConfig, stage?: NativeStage): SceneRaySurfaces {
  const { rig } = resolveStudioGeometry(sourceRig, stage?.layout);
  const rawBounds = computeVenueBounds(rig);
  const venue = resolveVenueRayData(stage?.venue);
  const bounds: VenueBounds = venue?.replaceProceduralShell
    ? { ...rawBounds, hasPhysicalWalls: false, ceilingY: null }
    : rawBounds;

  const decks: DeckRectSurface[] = getPlatforms(rig).map((p) => ({
    id: p.id,
    name: p.name,
    minX: p.x - p.width / 2,
    maxX: p.x + p.width / 2,
    minZ: p.z - p.depth / 2,
    maxZ: p.z + p.depth / 2,
    y: p.height,
  }));

  const walls: WallQuadSurface[] = [];
  const authored = authoredWallFrames(rig, stage);
  const authoredMain = (stage?.walls ?? []).find((w) => w.id === 'main-led');
  const hasCustomMain = isCustomMainWall(authoredMain);

  for (const frame of authored) {
    const basis = resolveWallBasis(frame.yaw, frame.pitch ?? 0, frame.roll ?? 0);
    walls.push({
      id: frame.id,
      label: frame.label || frame.id,
      cx: frame.x,
      cy: frame.y,
      cz: frame.z,
      halfW: frame.width / 2,
      halfH: frame.height / 2,
      nx: basis.normal.x,
      ny: basis.normal.y,
      nz: basis.normal.z,
      ux: basis.right.x,
      uy: basis.right.y,
      uz: basis.right.z,
      vx: basis.up.x,
      vy: basis.up.y,
      vz: basis.up.z,
    });
  }

  if (rig.ledWall.enabled && !hasCustomMain) {
    const stock = ledPlacement(rig);
    if (stock.width > 0 && stock.height > 0) {
      walls.push({
        id: 'main-led',
        label: 'Main LED wall',
        cx: stock.x,
        cy: stock.y,
        cz: stock.z,
        halfW: stock.width / 2,
        halfH: stock.height / 2,
        nx: 0,
        ny: 0,
        nz: 1,
        ux: 1,
        uy: 0,
        uz: 0,
        vx: 0,
        vy: 1,
        vz: 0,
      });
    }
    if (rig.ledWall.sideWings) {
      for (const side of [-1, 1] as const) {
        const wingPose = stockWingPose(rig, side);
        if (!wingPose) continue;
        const sinY = Math.sin(wingPose.yawRad);
        const cosY = Math.cos(wingPose.yawRad);
        walls.push({
          id: wingPose.id,
          label: wingPose.label,
          cx: wingPose.x,
          cy: wingPose.y,
          cz: wingPose.z,
          halfW: wingPose.width / 2,
          halfH: wingPose.height / 2,
          nx: sinY,
          ny: 0,
          nz: cosY,
          ux: cosY,
          uy: 0,
          uz: -sinY,
          vx: 0,
          vy: 1,
          vz: 0,
        });
      }
    }
  }

  return venue ? { bounds, decks, walls, venue } : { bounds, decks, walls };
}

const EPS = 1e-6;

/**
 * Pure normalized-ray intersection against physical scene surfaces (stage decks, venue floor,
 * LED walls, physical venue walls/ceiling, and optional authored V4 shell/tiers).
 * Returns the nearest positive hit. Never invents a ceiling or enclosing wall for open-air festivals.
 */
export function castRayToScene(
  origin: Vec3Tuple,
  rawDir: Vec3Tuple,
  surfaces: SceneRaySurfaces,
  maxDistance = Infinity,
  groundOnly = false,
): RayHitResult {
  const len = Math.hypot(rawDir.x, rawDir.y, rawDir.z);
  if (!Number.isFinite(len) || len < EPS) {
    return { kind: 'none', surfaceLabel: null, distanceM: null, point: null, normal: null, incidenceDeg: null };
  }
  const dx = rawDir.x / len;
  const dy = rawDir.y / len;
  const dz = rawDir.z / len;

  let bestT = maxDistance;
  let bestKind: RayHitKind = 'none';
  let bestLabel: string | null = null;
  let bestNormalX = 0;
  let bestNormalY = 0;
  let bestNormalZ = 0;
  let hasHit = false;

  const consider = (t: number, kind: RayHitKind, label: string, nx: number, ny: number, nz: number) => {
    if (t > EPS && t < bestT) {
      bestT = t;
      bestKind = kind;
      bestLabel = label;
      hasHit = true;
      // Orient normal against incoming ray so incidence angle lies in [0, 90] deg.
      const dot = dx * nx + dy * ny + dz * nz;
      if (dot <= 0) {
        bestNormalX = nx;
        bestNormalY = ny;
        bestNormalZ = nz;
      } else {
        bestNormalX = -nx;
        bestNormalY = -ny;
        bestNormalZ = -nz;
      }
    }
  };

  // 1. Stage deck top rectangles
  if (Math.abs(dy) > EPS) {
    for (const deck of surfaces.decks) {
      const t = (deck.y - origin.y) / dy;
      if (t <= EPS || t >= bestT) continue;
      const hx = origin.x + t * dx;
      const hz = origin.z + t * dz;
      if (hx >= deck.minX - 1e-5 && hx <= deck.maxX + 1e-5 && hz >= deck.minZ - 1e-5 && hz <= deck.maxZ + 1e-5) {
        consider(t, 'deck', deck.name, 0, 1, 0);
      }
    }
  }

  // 2. Venue floor (y = 0)
  if (Math.abs(dy) > EPS) {
    const t = -origin.y / dy;
    if (t > EPS && t < bestT) {
      const hx = origin.x + t * dx;
      const hz = origin.z + t * dz;
      const lim = surfaces.bounds.floorHalfExtent;
      const minX = surfaces.bounds.hasPhysicalWalls ? -surfaces.bounds.halfWidth : -lim;
      const maxX = surfaces.bounds.hasPhysicalWalls ? surfaces.bounds.halfWidth : lim;
      const minZ = surfaces.bounds.hasPhysicalWalls ? surfaces.bounds.backZ : -lim;
      const maxZ = surfaces.bounds.hasPhysicalWalls ? surfaces.bounds.rearZ : lim;
      if (hx >= minX - 1e-4 && hx <= maxX + 1e-4 && hz >= minZ - 1e-4 && hz <= maxZ + 1e-4) {
        consider(t, 'floor', 'Venue floor', 0, 1, 0);
      }
    }
  }

  // 3. Authored & stock LED walls (finite 3D oriented quads)
  for (const wall of groundOnly ? [] : surfaces.walls) {
    const denom = dx * wall.nx + dy * wall.ny + dz * wall.nz;
    if (Math.abs(denom) < EPS) continue;
    const t = ((wall.cx - origin.x) * wall.nx + (wall.cy - origin.y) * wall.ny + (wall.cz - origin.z) * wall.nz) / denom;
    if (t <= EPS || t >= bestT) continue;
    const rx = origin.x + t * dx - wall.cx;
    const ry = origin.y + t * dy - wall.cy;
    const rz = origin.z + t * dz - wall.cz;
    const uy = wall.uy ?? 0;
    const vx = wall.vx ?? 0;
    const vy = wall.vy ?? 1;
    const vz = wall.vz ?? 0;
    const localU = rx * wall.ux + ry * uy + rz * wall.uz;
    const localV = rx * vx + ry * vy + rz * vz;
    if (Math.abs(localU) <= wall.halfW + 1e-4 && Math.abs(localV) <= wall.halfH + 1e-4) {
      consider(t, 'wall', wall.label, wall.nx, wall.ny, wall.nz);
    }
  }

  // 4. Physical venue walls & ceiling (theatre, club, arena, warehouse — never open-air festival)
  const b = surfaces.bounds;
  if (!groundOnly && b.hasPhysicalWalls) {
    const wallTop = b.ceilingY ?? 40;
    if (Math.abs(dx) > EPS) {
      for (const side of [-1, 1] as const) {
        const planeX = side * b.halfWidth;
        const t = (planeX - origin.x) / dx;
        if (t <= EPS || t >= bestT) continue;
        const hy = origin.y + t * dy;
        const hz = origin.z + t * dz;
        if (hy >= -1e-4 && hy <= wallTop + 1e-4 && hz >= b.backZ - 1e-4 && hz <= b.rearZ + 1e-4) {
          consider(t, 'wall', side < 0 ? 'House-right wall' : 'House-left wall', -side, 0, 0);
        }
      }
    }
    if (Math.abs(dz) > EPS) {
      for (const [planeZ, label, nz] of [
        [b.backZ, 'Upstage wall', 1],
        [b.rearZ, 'Rear wall', -1],
      ] as const) {
        const t = (planeZ - origin.z) / dz;
        if (t <= EPS || t >= bestT) continue;
        const hx = origin.x + t * dx;
        const hy = origin.y + t * dy;
        if (hy >= -1e-4 && hy <= wallTop + 1e-4 && hx >= -b.halfWidth - 1e-4 && hx <= b.halfWidth + 1e-4) {
          consider(t, 'wall', label, 0, 0, nz);
        }
      }
    }
  }

  if (!groundOnly && b.ceilingY !== null && Math.abs(dy) > EPS) {
    const t = (b.ceilingY - origin.y) / dy;
    if (t > EPS && t < bestT) {
      const hx = origin.x + t * dx;
      const hz = origin.z + t * dz;
      if (hx >= -b.halfWidth - 1e-4 && hx <= b.halfWidth + 1e-4 && hz >= b.backZ - 1e-4 && hz <= b.rearZ + 1e-4) {
        consider(t, 'ceiling', 'Venue ceiling', 0, -1, 0);
      }
    }
  }

  // 5. Authored V4 venue walls (with open cutouts), ceiling, and solid seating tiers
  if (surfaces.venue) {
    if (!venueRayResolver) throw new Error('Venue resolver not loaded.');
    const hit = venueRayResolver.cast(origin, { x: dx, y: dy, z: dz }, surfaces.venue, bestT, groundOnly);
    if (hit && hit.kind !== 'none' && hit.distanceM !== null && hit.distanceM < bestT && hit.normal) {
      consider(hit.distanceM, hit.kind, hit.surfaceLabel ?? 'Venue', hit.normal.x, hit.normal.y, hit.normal.z);
    }
  }

  if (!hasHit || bestKind === 'none') {
    return { kind: 'none', surfaceLabel: null, distanceM: null, point: null, normal: null, incidenceDeg: null };
  }

  const cosAlpha = Math.min(1, Math.max(0, -(dx * bestNormalX + dy * bestNormalY + dz * bestNormalZ)));
  const incidenceDeg = (Math.acos(cosAlpha) * 180) / Math.PI;
  return {
    kind: bestKind,
    surfaceLabel: bestLabel,
    distanceM: bestT,
    point: {
      x: origin.x + bestT * dx,
      y: origin.y + bestT * dy,
      z: origin.z + bestT * dz,
    },
    normal: { x: bestNormalX, y: bestNormalY, z: bestNormalZ },
    incidenceDeg,
  };
}

/**
 * Pure diagnostic crossing of a ray against an audience keep-out box
 * (`[minX, maxX] × [minY, maxY] × [minZ, maxZ]`), truncated at `maxT` (e.g., an earlier physical hit).
 * Measures clearance above `zone.minY` (identical to floor `y = 0` when `minY === 0`).
 */
export function intersectRayAudienceZone(
  origin: Vec3Tuple,
  rawDir: Vec3Tuple,
  zone: AudienceZoneBox,
  maxT = Infinity,
): RayAudienceCrossing {
  const len = Math.hypot(rawDir.x, rawDir.y, rawDir.z);
  if (!Number.isFinite(len) || len < EPS || maxT <= 0) {
    return { enters: false, enterT: null, exitT: null, minClearanceM: null };
  }
  const dx = rawDir.x / len;
  const dy = rawDir.y / len;
  const dz = rawDir.z / len;

  // Clip ray against the base surface y = zone.minY first (if travelling downward from above it).
  let effectiveMaxT = maxT;
  if (dy < -EPS && origin.y >= zone.minY) {
    const floorT = (zone.minY - origin.y) / dy;
    if (floorT >= 0 && floorT < effectiveMaxT) effectiveMaxT = floorT;
  }

  // 1. Over-audience horizontal slab [minX, maxX] × [minZ, maxZ]
  let xzMin = 0;
  let xzMax = effectiveMaxT;

  const clipAxis = (o: number, d: number, lo: number, hi: number, tMin: number, tMax: number): [number, number] | null => {
    if (Math.abs(d) < EPS) {
      return o >= lo - 1e-6 && o <= hi + 1e-6 ? [tMin, tMax] : null;
    }
    const tA = (lo - o) / d;
    const tB = (hi - o) / d;
    const a = Math.min(tA, tB);
    const b = Math.max(tA, tB);
    const nMin = Math.max(tMin, a);
    const nMax = Math.min(tMax, b);
    return nMin <= nMax + 1e-7 ? [nMin, nMax] : null;
  };

  const xClip = clipAxis(origin.x, dx, zone.minX, zone.maxX, xzMin, xzMax);
  if (!xClip) return { enters: false, enterT: null, exitT: null, minClearanceM: null };
  const zClip = clipAxis(origin.z, dz, zone.minZ, zone.maxZ, xClip[0], xClip[1]);
  if (!zClip) return { enters: false, enterT: null, exitT: null, minClearanceM: null };

  xzMin = zClip[0];
  xzMax = zClip[1];

  // Lowest clearance above audience base plane (y = zone.minY) across [xzMin, xzMax]
  const yStart = origin.y + xzMin * dy;
  const yEnd = origin.y + xzMax * dy;
  const minClearanceM = Math.max(0, Math.min(yStart, yEnd) - zone.minY);
  const keepoutHeight = zone.maxY - zone.minY;

  // 2. Intersect with vertical keep-out height [zone.minY, zone.maxY]
  const yClip = clipAxis(origin.y, dy, zone.minY, zone.maxY, xzMin, xzMax);
  if (!yClip || yClip[1] - yClip[0] <= 1e-6) {
    return {
      enters: minClearanceM < keepoutHeight - 1e-6,
      enterT: yClip ? yClip[0] : null,
      exitT: yClip ? yClip[1] : null,
      minClearanceM,
    };
  }

  return {
    enters: true,
    enterT: yClip[0],
    exitT: yClip[1],
    minClearanceM,
  };
}

/**
 * Evaluate audience keep-out crossing against the flat venue zone combined with any authored
 * raised seating tier keep-out volumes (additive only — never weakens flat-floor clearance).
 */
export function intersectRayAudienceZones(
  origin: Vec3Tuple,
  rawDir: Vec3Tuple,
  baseZone: AudienceZoneBox,
  venue?: ResolvedVenueRayData,
  maxT = Infinity,
): RayAudienceCrossing {
  const base = intersectRayAudienceZone(origin, rawDir, baseZone, maxT);
  if (!venue?.hasSeatingTiers) return base;
  if (!venueRayResolver) throw new Error('Venue resolver not loaded.');
  return venueRayResolver.intersectAudience(origin, rawDir, base, venue, maxT);
}

/** Minimum Euclidean distance from a world point to the flat audience zone or any authored seating keep-out box. */
export function nearestAudienceDistance(origin: Vec3Tuple, surfaces: SceneRaySurfaces): number {
  const az = surfaces.bounds.audienceZone;
  const cx = Math.max(az.minX, Math.min(az.maxX, origin.x));
  const cy = Math.max(az.minY, Math.min(az.maxY, origin.y));
  const cz = Math.max(az.minZ, Math.min(az.maxZ, origin.z));
  let best = Math.hypot(cx - origin.x, cy - origin.y, cz - origin.z);
  if (surfaces.venue?.hasSeatingTiers) {
    if (!venueRayResolver) throw new Error('Venue resolver not loaded.');
    const venueDist = venueRayResolver.nearestAudienceDistance?.(origin, surfaces.venue);
    if (venueDist !== null && venueDist !== undefined && venueDist < best) best = venueDist;
  }
  return best;
}
