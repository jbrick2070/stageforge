import type { RigConfig, VenueType } from '../types/show';
import { GRID_HEIGHT, stageBayWidth } from './stageEquipment';

/** Minimum vertical clearance above audience-accessible floor surfaces (IEC 60825-3 / ANSI Z136.1 guidance). */
export const AUDIENCE_KEEPOUT_HEIGHT_M = 3.0;

/** Floor plane half-extent matching `geometryBuilders.ts` (`PlaneGeometry(140, 140)`). */
export const VENUE_FLOOR_HALF_EXTENT_M = 70;

export const AUDIENCE_FRONT_RAILS = {
  concert: { offset: 2.4, depth: 0.45, height: 1.12 },
  theatre: { offset: 2.1, depth: 0.25, height: 1 },
} as const;

export const THEATRE_STALLS = { rows: 14, pitch: 0.95, firstRowOffset: 3.2, rearFloorDepth: 2 } as const;

export const VENUE_WALL_THICKNESS = { club: 0.4, theatre: 0.6, arena: 0.6, warehouse: 0.6, festival: 0 } as const;

export function clubStandingArea(halfWidth: number, front: number) {
  const floor = { minX: -halfWidth + 2.4, maxX: halfWidth - 1, minZ: front + 0.9, maxZ: front + 12.2 };
  const columnSize = 0.5;
  const columns = [-1, 1].map(side => ({ x: side * (halfWidth - 2.6), z: front + 7 }));
  return { floor, columns, columnSize };
}

export const AUDIENCE_LANDING_RADIUS_M = 0.25;

export function audienceFloorLandings(bounds: VenueBounds) {
  const zone = bounds.audienceZone;
  const maxX = bounds.halfWidth - 0.75;
  const minZ = zone.minZ + 1.25;
  const maxZ = Math.min(zone.maxZ, bounds.rearZ) - 1.25;
  const rail = bounds.venue === 'theatre' ? AUDIENCE_FRONT_RAILS.theatre
    : bounds.venue === 'club' ? undefined : AUDIENCE_FRONT_RAILS.concert;
  const frontMinZ = rail ? Math.max(minZ, zone.minZ + rail.offset + rail.depth / 2 + AUDIENCE_LANDING_RADIUS_M) : minZ;
  const sightlineMinZ = rail === AUDIENCE_FRONT_RAILS.concert ? frontMinZ + 0.75 : frontMinZ;
  const front = { x: 0, z: Math.min(maxZ, sightlineMinZ + 0.08), floorY: 0 };
  const floorZ = minZ + (maxZ - minZ) * 0.34;
  const floor = {
    x: -Math.min(2.2, Math.max(0, maxX * 0.2)),
    z: bounds.venue === 'theatre' ? floorZ : Math.max(frontMinZ, floorZ),
    floorY: 0,
  };
  return { maxX, minZ, maxZ, frontMinZ, sightlineMinZ, front, floor };
}

export interface Vec3Tuple {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface AudienceZoneBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface VenueBounds {
  readonly venue: VenueType;
  /** Physical hall/room half-width (or floor half-extent for open-air festival). */
  readonly halfWidth: number;
  /** Upstage physical wall Z (or floor extent for open-air festival). */
  readonly backZ: number;
  /** Downstage rear wall Z (or floor extent for open-air festival). */
  readonly rearZ: number;
  /** Physical ceiling/soffit height in metres, or `null` for open-air festival. */
  readonly ceilingY: number | null;
  /** True when side/rear walls physically enclose the venue (false for open-air festival). */
  readonly hasPhysicalWalls: boolean;
  /** Floor plane half-extent (always `<= 70 m`). */
  readonly floorHalfExtent: number;
  /** Flat-floor audience keep-out volume (`y in [0, 3.0 m]`, `z in [audienceStartZ, audienceEndZ]`). */
  readonly audienceZone: AudienceZoneBox;
}

/** Audience downstage end Z used by both `laserSafety.ts` and `measure.ts`. */
export function venueAudienceEndZ(rig: Pick<RigConfig, 'venue' | 'stageDepth'>): number {
  const start = rig.stageDepth / 2;
  switch (rig.venue) {
    case 'club':
      return Math.max(start + 12, 22);
    case 'theatre':
      return Math.max(start + 18, 30);
    case 'warehouse':
      return Math.max(start + 26, 35);
    case 'festival':
      return Math.max(start + 40, 50);
    case 'arena':
    default:
      return Math.max(start + 35, 45);
  }
}

/**
 * Pure dimensional specification shared across `geometryBuilders.ts`, `crowdPlacement.ts`,
 * XR handoff/choreography, and `sceneRays.ts`.
 * Distinguishes physical enclosing walls/ceilings (theatre, club, arena, warehouse) from
 * open-air venues (festival: `hasPhysicalWalls: false, ceilingY: null`).
 */
export function computeVenueBounds(rig: Pick<RigConfig, 'venue' | 'stageWidth' | 'stageDepth'>): VenueBounds {
  const { venue, stageWidth, stageDepth } = rig;
  const front = stageDepth / 2;
  const roofY = GRID_HEIGHT[venue];
  const audienceEndZ = venueAudienceEndZ(rig);

  if (venue === 'theatre') {
    const openW = Math.max(8, stageWidth - 1.2);
    const houseW = Math.max(18, openW + 8);
    const halfWidth = houseW / 2;
    const backZ = -stageDepth / 2 - 1.2;
    const { rows, pitch, firstRowOffset, rearFloorDepth } = THEATRE_STALLS;
    const rearZ = front + firstRowOffset + rows * pitch + rearFloorDepth;
    const ceilingY = 10.5;
    return {
      venue,
      halfWidth,
      backZ,
      rearZ,
      ceilingY,
      hasPhysicalWalls: true,
      floorHalfExtent: VENUE_FLOOR_HALF_EXTENT_M,
      audienceZone: {
        minX: -halfWidth,
        maxX: halfWidth,
        minY: 0,
        maxY: AUDIENCE_KEEPOUT_HEIGHT_M,
        minZ: front,
        maxZ: Math.min(rearZ, audienceEndZ),
      },
    };
  }

  if (venue === 'club') {
    const halfWidth = stageBayWidth('club', stageWidth) / 2;
    const backZ = -stageDepth / 2 - 0.9;
    const rearZ = front + 19;
    return {
      venue,
      halfWidth,
      backZ,
      rearZ,
      ceilingY: roofY + 0.35,
      hasPhysicalWalls: true,
      floorHalfExtent: VENUE_FLOOR_HALF_EXTENT_M,
      audienceZone: {
        minX: -halfWidth,
        maxX: halfWidth,
        minY: 0,
        maxY: AUDIENCE_KEEPOUT_HEIGHT_M,
        minZ: front,
        maxZ: Math.min(rearZ, audienceEndZ),
      },
    };
  }

  if (venue === 'arena' || venue === 'warehouse') {
    const hallW = stageBayWidth(venue, stageWidth);
    const hallD = venue === 'warehouse' ? 46 : 78;
    const halfWidth = hallW / 2;
    const backZ = 12 - hallD / 2;
    const rearZ = 12 + hallD / 2;
    return {
      venue,
      halfWidth,
      backZ,
      rearZ,
      ceilingY: roofY + 1.2,
      hasPhysicalWalls: true,
      floorHalfExtent: VENUE_FLOOR_HALF_EXTENT_M,
      audienceZone: {
        minX: -halfWidth,
        maxX: halfWidth,
        minY: 0,
        maxY: AUDIENCE_KEEPOUT_HEIGHT_M,
        minZ: front,
        maxZ: Math.min(rearZ, audienceEndZ),
      },
    };
  }

  // Open-air festival: physical floor plane only, no enclosing walls or ceiling.
  // Use the full open-air floor extent (±70 m) so lateral rays over the festival ground are never missed.
  return {
    venue: 'festival',
    halfWidth: VENUE_FLOOR_HALF_EXTENT_M,
    backZ: -VENUE_FLOOR_HALF_EXTENT_M,
    rearZ: VENUE_FLOOR_HALF_EXTENT_M,
    ceilingY: null,
    hasPhysicalWalls: false,
    floorHalfExtent: VENUE_FLOOR_HALF_EXTENT_M,
    audienceZone: {
      minX: -VENUE_FLOOR_HALF_EXTENT_M,
      maxX: VENUE_FLOOR_HALF_EXTENT_M,
      minY: 0,
      maxY: AUDIENCE_KEEPOUT_HEIGHT_M,
      minZ: front,
      maxZ: audienceEndZ,
    },
  };
}
