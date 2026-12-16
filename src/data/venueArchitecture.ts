import type { RigConfig } from '../types/show';
import type {
  VenueArchitecture,
  VenueCeiling,
  VenueDrapeFabric,
  VenueDrapeKind,
  VenueSeating,
  VenueSeatingBlock,
  VenueSeatingBlockInventory,
  VenueSeatingInventory,
  VenueShell,
  VenueWallMaterial,
  VenueWallOpening,
  VenueWallSegment,
} from '../types/venueTypes';
import type { NativeStage } from './showFile';
import type { SchemaInvalidFn } from './cableBookValidate';
import { formatCsv, type CsvValue } from './csv';
import {
  AUDIENCE_KEEPOUT_HEIGHT_M,
  VENUE_FLOOR_HALF_EXTENT_M,
  type AudienceZoneBox,
  type Vec3Tuple,
} from './venueBounds';
import {
  intersectRayAudienceZone,
  registerVenueRayResolver,
  type RayAudienceCrossing,
  type RayHitResult,
  type ResolvedVenueRayData,
  type VenueRayResolver,
} from './sceneRays';
import { layoutObjects } from './studioGeometry';

export const VENUE_V4_LIMITS = Object.freeze({
  MAX_WALLS: 64,
  MAX_OPENINGS_PER_WALL: 16,
  MAX_OPENINGS_TOTAL: 64,
  MIN_WALL_LENGTH_M: 0.2,
  COORD_MIN: -VENUE_FLOOR_HALF_EXTENT_M,
  COORD_MAX: VENUE_FLOOR_HALF_EXTENT_M,
  BASE_Y_MIN: 0,
  BASE_Y_MAX: 40,
  WALL_HEIGHT_MIN: 0.5,
  WALL_HEIGHT_MAX: 40,
  WALL_THICKNESS_MIN: 0.05,
  WALL_THICKNESS_MAX: 3.0,
  DEFAULT_WALL_THICKNESS: 0.3,
  OPENING_WIDTH_MIN: 0.5,
  OPENING_WIDTH_MAX: 20,
  OPENING_HEIGHT_MIN: 0.5,
  OPENING_HEIGHT_MAX: 20,
  CEILING_HEIGHT_MIN: 1.5,
  CEILING_HEIGHT_MAX: 45,
  MIN_CEILING_SPAN_M: 0.2,
  MAX_SEATING_BLOCKS: 24,
  MAX_SEATING_ROWS: 80,
  MAX_SEATS_PER_ROW: 120,
  MAX_TOTAL_GRID_SEATS: 8000,
  MAX_AISLES_PER_BLOCK: 16,
  MAX_WHEELCHAIR_SPOTS_PER_BLOCK: 64,
  MAX_REMOVED_SEATS_PER_BLOCK: 512,
  MAX_VENUE_JSON_BYTES: 262_144,
  MAX_VENUE_V5_JSON_BYTES: 524_288,
  MAX_SIGHTLINE_TARGETS: 32,
  MAX_SIGHTLINE_VIEWPOINTS: 64,
  MAX_STAIRS: 32,
  MAX_RAMPS: 16,
  MAX_DRAPES: 48,
  MIN_DRAPE_LENGTH_M: 0.2,
});

export const DEFAULT_DRAPE_FABRIC: Readonly<Record<VenueDrapeKind, VenueDrapeFabric>> = Object.freeze({
  leg: 'velvet',
  border: 'velvet',
  traveler: 'velvet',
  backdrop: 'commando',
  cyclorama: 'cyclorama',
  scrim: 'scrim_black',
  masking: 'commando',
});

export function isScrimFabric(fabric: VenueDrapeFabric): boolean {
  return fabric === 'scrim_black' || fabric === 'scrim_white' || fabric === 'scrim_silver';
}

export function resolveDrapeFabric(kind: VenueDrapeKind, fabric?: VenueDrapeFabric): VenueDrapeFabric {
  return fabric ?? DEFAULT_DRAPE_FABRIC[kind];
}

export function drapeOccludesSightlines(kind: VenueDrapeKind, fabric?: VenueDrapeFabric, explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  return !isScrimFabric(resolveDrapeFabric(kind, fabric));
}

/**
 * Explicit conservative ray/geometry proxy documentation (Card V4 contract).
 * Shared by rendering (`venueShellMesh.ts`), ray tests (`sceneRays.ts`), Measure, and Pre-flight.
 */
export const VENUE_PROXY_DOCUMENTATION = Object.freeze({
  walls: 'Solid axis-aligned boxes in each wall segment local frame using the authored wall thickness centred on (x1,z1)->(x2,z2).',
  openings: 'Every door or wall opening passes rays cleanly as if fully open; jamb headers, piers, and sills remain solid occluders.',
  ceiling: 'Thin horizontal plane at ceiling.heightM bounded by [minX, maxX] x [minZ, maxZ].',
  seatingTiers: 'Solid stepped riser blocks per row and cross-aisle landing; seat cushions and backrests do not occlude rays.',
  audienceClearance: 'Every seating row and cross-aisle landing adds an explicit 3.0 m vertical keep-out volume above its tier top, combined additively with the flat venue floor zone in Measure, Pre-flight, and Laser Safety.',
  lasers: 'Authored walls never occlude laser safety rays (conservative IEC 60825 / ANSI Z136 design guidance).',
  luxOverlay: 'Lux overlay evaluates stage decks and LED surfaces and ignores the authored venue shell.',
  planningNote: 'Seat counts, wheelchair allocations, and aisle layouts are planning guidance only — verify against local building and egress codes.',
});

export const VENUE_WALL_MATERIALS: readonly VenueWallMaterial[] = ['plaster', 'concrete', 'acoustic', 'dark', 'wood'];

const UUID_CANONICAL = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const EPS = 1e-6;
const utf8Encoder = new TextEncoder();

export interface WallSolidBox {
  /** Start distance along wall centreline from (x1, z1), in metres. */
  readonly s0: number;
  /** End distance along wall centreline from (x1, z1), in metres. */
  readonly s1: number;
  /** World minimum Y in metres. */
  readonly y0: number;
  /** World maximum Y in metres. */
  readonly y1: number;
}

export interface ResolvedVenueWall {
  readonly id: string;
  readonly label: string;
  readonly x1: number;
  readonly z1: number;
  readonly x2: number;
  readonly z2: number;
  readonly lengthM: number;
  /** Unit tangent along (x1, z1) -> (x2, z2). */
  readonly ux: number;
  readonly uz: number;
  /** Unit normal perpendicular to wall centreline: (-uz, ux). */
  readonly nx: number;
  readonly nz: number;
  readonly baseY: number;
  readonly height: number;
  readonly thickness: number;
  readonly halfThickness: number;
  readonly material: VenueWallMaterial;
  readonly openings: readonly VenueWallOpening[];
  /** Exact solid sub-boxes partitioning the wall around all openings (shared by 3D mesh & ray caster). */
  readonly solidBoxes: readonly WallSolidBox[];
  /** World-space 2D axis-aligned bounding box for fast ray rejection. */
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface ResolvedSeatingTier {
  readonly kind: 'row' | 'cross-aisle';
  /** 1-based row index (or preceding row for a cross-aisle landing). */
  readonly row: number;
  readonly label: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** Top elevation of the tier riser in world metres. */
  readonly topY: number;
  /** Keep-out box in block-local X/Z and world Y (`[topY, topY + 3.0]`). */
  readonly keepoutBox: AudienceZoneBox;
}

export interface ResolvedSeatPlacement {
  /** Stable V5 sightline/selection key: `${blockId}:${row}:${seat}`. */
  readonly key: string;
  readonly row: number;
  readonly seat: number;
  readonly localX: number;
  readonly localZ: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly worldZ: number;
}

export interface ResolvedWheelchairPlacement {
  readonly id: string;
  readonly label: string;
  readonly row: number;
  readonly seat: number;
  readonly spanSeats: number;
  readonly spanRows: number;
  readonly localMinX: number;
  readonly localMaxX: number;
  readonly localMinZ: number;
  readonly localMaxZ: number;
  readonly worldY: number;
}

export interface ResolvedSeatRun {
  /** 1-based row index. */
  readonly row: number;
  /** 1-based inclusive seat range `[startSeat, endSeat]` (contiguous without aisles, removals, or wheelchair spans). */
  readonly startSeat: number;
  readonly endSeat: number;
  readonly seatCount: number;
  readonly localMinX: number;
  readonly localMaxX: number;
  readonly localCenterZ: number;
  readonly worldY: number;
}

export interface ResolvedSeatingBlock {
  readonly id: string;
  readonly label: string;
  readonly origin: Vec3Tuple;
  readonly yawDeg: number;
  readonly cosYaw: number;
  readonly sinYaw: number;
  readonly totalWidthM: number;
  readonly totalDepthM: number;
  readonly minY: number;
  readonly maxTierY: number;
  readonly materialStyle: 'arena' | 'theatre' | 'club';
  /** Block-local bounding box covering all risers + 3.0 m keep-out for fast ray rejection. */
  readonly localKeepoutBounds: AudienceZoneBox;
  readonly tiers: readonly ResolvedSeatingTier[];
  readonly seats: readonly ResolvedSeatPlacement[];
  /** Contiguous non-excluded seat runs per row (splits cleanly at aisles, wheelchair spans, and removed seats). */
  readonly seatRuns: readonly ResolvedSeatRun[];
  readonly wheelchairSpots: readonly ResolvedWheelchairPlacement[];
  readonly removedPositions: readonly { readonly row: number; readonly seat: number; readonly localX: number; readonly localZ: number }[];
  readonly inventory: VenueSeatingBlockInventory;
}

export interface InternalVenueRayData extends ResolvedVenueRayData {
  readonly walls: readonly ResolvedVenueWall[];
  readonly ceiling: VenueCeiling | null;
  readonly seatingBlocks: readonly ResolvedSeatingBlock[];
}

export function seatKey(blockId: string, row: number, seat: number): string {
  return `${blockId}:${row}:${seat}`;
}

export function wallLength(wall: Pick<VenueWallSegment, 'x1' | 'z1' | 'x2' | 'z2'>): number {
  return Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
}

/**
 * Partition one wall segment around its openings into exact disjoint solid sub-boxes.
 * Used by BOTH the ray caster (`castVenueRay`) and the lazy 3D mesh builder (`venueShellMesh.ts`)
 * so visual openings and ray cutouts agree to the millimetre.
 */
export function resolveWallSolidBoxes(
  lengthM: number,
  baseY: number,
  height: number,
  openings: readonly VenueWallOpening[] = [],
): WallSolidBox[] {
  if (lengthM < EPS || height < EPS) return [];
  if (!openings.length) {
    return [{ s0: 0, s1: lengthM, y0: baseY, y1: baseY + height }];
  }

  const cutSet = new Set<number>([0, lengthM]);
  for (const op of openings) {
    const a = Math.max(0, Math.min(lengthM, op.startOffsetM));
    const b = Math.max(0, Math.min(lengthM, op.startOffsetM + op.widthM));
    if (b - a > 1e-5) {
      cutSet.add(a);
      cutSet.add(b);
    }
  }
  const cuts = [...cutSet].sort((a, b) => a - b);
  const boxes: WallSolidBox[] = [];

  for (let i = 0; i < cuts.length - 1; i++) {
    const s0 = cuts[i];
    const s1 = cuts[i + 1];
    if (s1 - s0 <= 1e-5) continue;
    const midS = (s0 + s1) * 0.5;
    const holes: Array<[number, number]> = [];
    for (const op of openings) {
      if (midS > op.startOffsetM + 1e-6 && midS < op.startOffsetM + op.widthM - 1e-6) {
        const sill = Math.max(0, op.sillM ?? 0);
        const top = Math.min(height, sill + op.heightM);
        if (top - sill > 1e-5) holes.push([sill, top]);
      }
    }
    if (!holes.length) {
      boxes.push({ s0, s1, y0: baseY, y1: baseY + height });
      continue;
    }
    holes.sort((a, b) => a[0] - b[0]);
    let cursor = 0;
    for (const [h0, h1] of holes) {
      if (h0 > cursor + 1e-5) {
        boxes.push({ s0, s1, y0: baseY + cursor, y1: baseY + h0 });
      }
      if (h1 > cursor) cursor = h1;
    }
    if (height > cursor + 1e-5) {
      boxes.push({ s0, s1, y0: baseY + cursor, y1: baseY + height });
    }
  }
  return boxes;
}

export function resolveVenueWall(wall: VenueWallSegment, index = 0): ResolvedVenueWall {
  const dx = wall.x2 - wall.x1;
  const dz = wall.z2 - wall.z1;
  const lengthM = Math.hypot(dx, dz);
  const ux = lengthM > EPS ? dx / lengthM : 1;
  const uz = lengthM > EPS ? dz / lengthM : 0;
  const nx = -uz;
  const nz = ux;
  const baseY = wall.baseY ?? 0;
  const thickness = wall.thickness ?? VENUE_V4_LIMITS.DEFAULT_WALL_THICKNESS;
  const halfThickness = thickness * 0.5;
  const openings = wall.openings ?? [];
  const solidBoxes = resolveWallSolidBoxes(lengthM, baseY, wall.height, openings);
  const padX = Math.abs(nx) * halfThickness;
  const padZ = Math.abs(nz) * halfThickness;

  return {
    id: wall.id,
    label: wall.label?.trim() || `Venue wall ${index + 1}`,
    x1: wall.x1,
    z1: wall.z1,
    x2: wall.x2,
    z2: wall.z2,
    lengthM,
    ux,
    uz,
    nx,
    nz,
    baseY,
    height: wall.height,
    thickness,
    halfThickness,
    material: wall.material ?? 'plaster',
    openings,
    solidBoxes,
    minX: Math.min(wall.x1, wall.x2) - padX,
    maxX: Math.max(wall.x1, wall.x2) + padX,
    minZ: Math.min(wall.z1, wall.z2) - padZ,
    maxZ: Math.max(wall.z1, wall.z2) + padZ,
  };
}

/**
 * Pure deterministic seating block resolver (rows, rake, vertical/cross aisles, wheelchair spans,
 * removed seats, stepped tiers, per-row keep-out boxes, and hand-countable seat inventory).
 * At `yawDeg = 0`, audience faces `-Z`, rows step toward `+Z`, and Seat 1 is at the lowest X.
 */
export function resolveSeatingBlock(block: VenueSeatingBlock): ResolvedSeatingBlock {
  const verticalAisles = new Map<number, number>();
  const crossAisles = new Map<number, number>();
  for (const aisle of block.aisles ?? []) {
    if (aisle.kind === 'vertical') verticalAisles.set(aisle.afterIndex, aisle.widthM);
    else crossAisles.set(aisle.afterIndex, aisle.widthM);
  }

  // Compute seat X spans along the row, then centre the full row (aisles included) on origin X = 0.
  const seatMinX: number[] = [];
  const seatMaxX: number[] = [];
  let cursorX = 0;
  for (let s = 1; s <= block.seatsPerRow; s++) {
    seatMinX.push(cursorX);
    cursorX += block.seatPitchM;
    seatMaxX.push(cursorX);
    const gap = verticalAisles.get(s);
    if (gap !== undefined) cursorX += gap;
  }
  const totalWidthM = cursorX;
  const halfWidth = totalWidthM * 0.5;
  for (let i = 0; i < seatMinX.length; i++) {
    seatMinX[i] -= halfWidth;
    seatMaxX[i] -= halfWidth;
  }

  // Compute row Z spans and stepped tier elevations (row 1 starts at local Z = 0, elevation origin.y).
  const rowMinZ: number[] = [];
  const rowMaxZ: number[] = [];
  const rowTopY: number[] = [];
  const tiers: ResolvedSeatingTier[] = [];
  let cursorZ = 0;
  for (let r = 1; r <= block.rows; r++) {
    const z0 = cursorZ;
    const z1 = z0 + block.rowPitchM;
    const topY = block.origin.y + (r - 1) * block.risePerRowM;
    rowMinZ.push(z0);
    rowMaxZ.push(z1);
    rowTopY.push(topY);
    tiers.push({
      kind: 'row',
      row: r,
      label: `${block.label} Row ${r}`,
      minX: -halfWidth,
      maxX: halfWidth,
      minZ: z0,
      maxZ: z1,
      topY,
      keepoutBox: {
        minX: -halfWidth,
        maxX: halfWidth,
        minY: topY,
        maxY: topY + AUDIENCE_KEEPOUT_HEIGHT_M,
        minZ: z0,
        maxZ: z1,
      },
    });
    cursorZ = z1;
    const crossWidth = crossAisles.get(r);
    if (crossWidth !== undefined) {
      const aisleZ0 = cursorZ;
      const aisleZ1 = aisleZ0 + crossWidth;
      // Conservative cross-aisle landing elevation uses the higher adjacent tier top.
      const aisleTopY = block.origin.y + Math.min(block.rows - 1, r) * block.risePerRowM;
      tiers.push({
        kind: 'cross-aisle',
        row: r,
        label: `${block.label} Cross-aisle after Row ${r}`,
        minX: -halfWidth,
        maxX: halfWidth,
        minZ: aisleZ0,
        maxZ: aisleZ1,
        topY: aisleTopY,
        keepoutBox: {
          minX: -halfWidth,
          maxX: halfWidth,
          minY: aisleTopY,
          maxY: aisleTopY + AUDIENCE_KEEPOUT_HEIGHT_M,
          minZ: aisleZ0,
          maxZ: aisleZ1,
        },
      });
      cursorZ = aisleZ1;
    }
  }
  const totalDepthM = cursorZ;
  const maxTierY = rowTopY.length ? rowTopY[rowTopY.length - 1] : block.origin.y;

  const yawRad = (block.yawDeg * Math.PI) / 180;
  const cosYaw = Math.cos(yawRad);
  const sinYaw = Math.sin(yawRad);

  // Track wheelchair-covered cells and removed seats cleanly as cell sets.
  const wheelchairCells = new Set<string>();
  const wheelchairSpots: ResolvedWheelchairPlacement[] = [];
  for (const spot of block.wheelchairSpots ?? []) {
    const spanRows = spot.spanRows ?? 1;
    for (let dr = 0; dr < spanRows; dr++) {
      for (let ds = 0; ds < spot.spanSeats; ds++) {
        wheelchairCells.add(`${spot.row + dr}:${spot.seat + ds}`);
      }
    }
    const r0 = Math.max(0, Math.min(block.rows - 1, spot.row - 1));
    const r1 = Math.max(r0, Math.min(block.rows - 1, spot.row + spanRows - 2));
    const s0 = Math.max(0, Math.min(block.seatsPerRow - 1, spot.seat - 1));
    const s1 = Math.max(s0, Math.min(block.seatsPerRow - 1, spot.seat + spot.spanSeats - 2));
    wheelchairSpots.push({
      id: spot.id,
      label: spot.label?.trim() || `ADA R${spot.row}S${spot.seat}`,
      row: spot.row,
      seat: spot.seat,
      spanSeats: spot.spanSeats,
      spanRows,
      localMinX: seatMinX[s0],
      localMaxX: seatMaxX[s1],
      localMinZ: rowMinZ[r0],
      localMaxZ: rowMaxZ[r1],
      worldY: rowTopY[r0],
    });
  }

  const removedCells = new Set<string>();
  for (const rem of block.removedSeats ?? []) {
    removedCells.add(`${rem.row}:${rem.seat}`);
  }

  const seats: ResolvedSeatPlacement[] = [];
  const seatRuns: ResolvedSeatRun[] = [];
  const removedPositions: Array<{ row: number; seat: number; localX: number; localZ: number }> = [];
  for (let r = 1; r <= block.rows; r++) {
    const lz = (rowMinZ[r - 1] + rowMaxZ[r - 1]) * 0.5;
    const wy = rowTopY[r - 1];
    let runStart = -1;
    const flushRun = (endSeat: number) => {
      if (runStart < 0) return;
      seatRuns.push({
        row: r,
        startSeat: runStart,
        endSeat,
        seatCount: endSeat - runStart + 1,
        localMinX: seatMinX[runStart - 1],
        localMaxX: seatMaxX[endSeat - 1],
        localCenterZ: lz,
        worldY: wy,
      });
      runStart = -1;
    };
    for (let s = 1; s <= block.seatsPerRow; s++) {
      const cell = `${r}:${s}`;
      const isWheelchair = wheelchairCells.has(cell);
      const isRemoved = removedCells.has(cell);
      if (isRemoved) {
        removedPositions.push({ row: r, seat: s, localX: (seatMinX[s - 1] + seatMaxX[s - 1]) * 0.5, localZ: lz });
      }
      if (isWheelchair || isRemoved) {
        flushRun(s - 1);
        continue;
      }
      if (runStart < 0) runStart = s;
      const lx = (seatMinX[s - 1] + seatMaxX[s - 1]) * 0.5;
      seats.push({
        key: seatKey(block.id, r, s),
        row: r,
        seat: s,
        localX: lx,
        localZ: lz,
        worldX: block.origin.x + lx * cosYaw + lz * sinYaw,
        worldY: wy,
        worldZ: block.origin.z - lx * sinYaw + lz * cosYaw,
      });
      if (verticalAisles.has(s)) flushRun(s);
    }
    flushRun(block.seatsPerRow);
  }

  const gridCells = block.rows * block.seatsPerRow;
  const excludedUnion = new Set<string>([...wheelchairCells, ...removedCells]);
  const regularSeats = gridCells - excludedUnion.size;
  const inventory: VenueSeatingBlockInventory = {
    blockId: block.id,
    label: block.label,
    gridCells,
    regularSeats,
    wheelchairSpots: wheelchairSpots.length,
    wheelchairCoveredCells: wheelchairCells.size,
    removedSeats: removedCells.size,
    totalCapacity: regularSeats + wheelchairSpots.length,
  };

  return {
    id: block.id,
    label: block.label,
    origin: { x: block.origin.x, y: block.origin.y, z: block.origin.z },
    yawDeg: block.yawDeg,
    cosYaw,
    sinYaw,
    totalWidthM,
    totalDepthM,
    minY: block.origin.y,
    maxTierY,
    materialStyle: block.materialStyle ?? 'arena',
    localKeepoutBounds: {
      minX: -halfWidth,
      maxX: halfWidth,
      minY: block.origin.y,
      maxY: maxTierY + AUDIENCE_KEEPOUT_HEIGHT_M,
      minZ: 0,
      maxZ: totalDepthM,
    },
    tiers,
    seats,
    seatRuns,
    wheelchairSpots,
    removedPositions,
    inventory,
  };
}

/** Deterministic hand-countable seating inventory across all authored blocks. */
export function computeSeatingInventory(seating?: VenueSeating): VenueSeatingInventory {
  const blocks = (seating?.blocks ?? []).map((b) => resolveSeatingBlock(b).inventory);
  let gridCells = 0;
  let regularSeats = 0;
  let wheelchairSpots = 0;
  let wheelchairCoveredCells = 0;
  let removedSeats = 0;
  for (const b of blocks) {
    gridCells += b.gridCells;
    regularSeats += b.regularSeats;
    wheelchairSpots += b.wheelchairSpots;
    wheelchairCoveredCells += b.wheelchairCoveredCells;
    removedSeats += b.removedSeats;
  }
  return {
    blocks,
    gridCells,
    regularSeats,
    wheelchairSpots,
    wheelchairCoveredCells,
    removedSeats,
    totalCapacity: regularSeats + wheelchairSpots,
    planningNote: VENUE_PROXY_DOCUMENTATION.planningNote,
  };
}

const venueRayCache = new WeakMap<VenueArchitecture, InternalVenueRayData>();

/** Resolve all walls, ceiling, and seating blocks into one shared geometry/ray structure (cached per immutable venue ref). */
export function buildVenueRayData(venue: VenueArchitecture): InternalVenueRayData {
  const cached = venueRayCache.get(venue);
  if (cached) return cached;
  const walls = (venue.shell?.walls ?? []).map((w, i) => resolveVenueWall(w, i));
  const ceiling = venue.shell?.ceiling ?? null;
  const seatingBlocks = (venue.seating?.blocks ?? []).map(resolveSeatingBlock);
  const resolved: InternalVenueRayData = {
    replaceProceduralShell: venue.shell?.replaceProcedural === true,
    hasWallsOrCeiling: walls.length > 0 || ceiling !== null,
    hasSeatingTiers: seatingBlocks.length > 0,
    walls,
    ceiling,
    seatingBlocks,
  };
  venueRayCache.set(venue, resolved);
  return resolved;
}

/**
 * Coarse overlap test for ray segment `(EPS, maxT)` vs axis-aligned box, returning `true` even when
 * the ray starts inside the box (e.g. inside a doorway or above low rows of a raked seating block).
 */
function rayOverlapsLocalBox(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  minX: number, maxX: number,
  minY: number, maxY: number,
  minZ: number, maxZ: number,
  maxT: number,
): boolean {
  let tMin = EPS;
  let tMax = maxT;
  const clip = (o: number, d: number, lo: number, hi: number): boolean => {
    if (Math.abs(d) < EPS) return o >= lo - 1e-6 && o <= hi + 1e-6;
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    return tMin <= tMax + 1e-6 && tMax > EPS;
  };
  return clip(ox, dx, minX, maxX) && clip(oy, dy, minY, maxY) && clip(oz, dz, minZ, maxZ);
}

/** Ray vs axis-aligned box in any orthonormal local frame, returning entry t and outward local normal. */
function intersectLocalBox(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  minX: number, maxX: number,
  minY: number, maxY: number,
  minZ: number, maxZ: number,
  maxT: number,
): { t: number; nx: number; ny: number; nz: number } | null {
  let tMin = -Infinity;
  let tMax = maxT;
  let hitNx = 0, hitNy = 0, hitNz = 0;

  const clip = (o: number, d: number, lo: number, hi: number, ax: number, ay: number, az: number): boolean => {
    if (Math.abs(d) < EPS) {
      return o >= lo - 1e-6 && o <= hi + 1e-6;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitNx = ax * sign;
      hitNy = ay * sign;
      hitNz = az * sign;
    }
    if (t2 < tMax) tMax = t2;
    return tMin <= tMax + 1e-6 && tMax > EPS;
  };

  if (!clip(ox, dx, minX, maxX, 1, 0, 0)) return null;
  if (!clip(oy, dy, minY, maxY, 0, 1, 0)) return null;
  if (!clip(oz, dz, minZ, maxZ, 0, 0, 1)) return null;

  if (tMin > EPS && tMin < maxT) {
    return { t: tMin, nx: hitNx, ny: hitNy, nz: hitNz };
  }
  return null;
}

function castVenueRay(
  origin: Vec3Tuple,
  unitDir: Vec3Tuple,
  raw: ResolvedVenueRayData,
  maxDistance: number,
  groundOnly: boolean,
): RayHitResult | null {
  const data = raw as InternalVenueRayData;
  let bestT = maxDistance;
  let bestKind: RayHitResult['kind'] = 'none';
  let bestLabel: string | null = null;
  let bestNx = 0, bestNy = 0, bestNz = 0;

  const consider = (t: number, kind: RayHitResult['kind'], label: string, nx: number, ny: number, nz: number) => {
    if (t > EPS && t < bestT) {
      bestT = t;
      bestKind = kind;
      bestLabel = label;
      bestNx = nx;
      bestNy = ny;
      bestNz = nz;
    }
  };

  // 1. Authored walls (with door/opening cutouts passing rays cleanly)
  if (!groundOnly) {
    for (const wall of data.walls) {
      // Transform ray into wall-local frame: s along u, y = world Y, w along n.
      const relX = origin.x - wall.x1;
      const relZ = origin.z - wall.z1;
      const os = relX * wall.ux + relZ * wall.uz;
      const ow = relX * wall.nx + relZ * wall.nz;
      const ds = unitDir.x * wall.ux + unitDir.z * wall.uz;
      const dw = unitDir.x * wall.nx + unitDir.z * wall.nz;

      // Coarse rejection against wall outer envelope before testing solid sub-boxes.
      if (!rayOverlapsLocalBox(
        os, origin.y, ow,
        ds, unitDir.y, dw,
        -1e-4, wall.lengthM + 1e-4,
        wall.baseY - 1e-4, wall.baseY + wall.height + 1e-4,
        -wall.halfThickness - 1e-4, wall.halfThickness + 1e-4,
        bestT,
      )) continue;

      for (const box of wall.solidBoxes) {
        const hit = intersectLocalBox(
          os, origin.y, ow,
          ds, unitDir.y, dw,
          box.s0, box.s1,
          box.y0, box.y1,
          -wall.halfThickness, wall.halfThickness,
          bestT,
        );
        if (!hit) continue;
        // Convert local normal (ns, ny, nw) back to world coordinates.
        const wnx = hit.nx * wall.ux + hit.nz * wall.nx;
        const wnz = hit.nx * wall.uz + hit.nz * wall.nz;
        consider(hit.t, 'wall', wall.label, wnx, hit.ny, wnz);
      }
    }

    // 2. Authored ceiling (thin horizontal plane at ceiling.heightM)
    if (data.ceiling && Math.abs(unitDir.y) > EPS) {
      const c = data.ceiling;
      const t = (c.heightM - origin.y) / unitDir.y;
      if (t > EPS && t < bestT) {
        const hx = origin.x + t * unitDir.x;
        const hz = origin.z + t * unitDir.z;
        if (hx >= c.minX - 1e-4 && hx <= c.maxX + 1e-4 && hz >= c.minZ - 1e-4 && hz <= c.maxZ + 1e-4) {
          consider(t, 'ceiling', 'Authored ceiling', 0, -1, 0);
        }
      }
    }
  }

  // 3. Authored seating tiers (solid stepped risers; tops act as ground/deck surfaces too)
  for (const block of data.seatingBlocks) {
    const relX = origin.x - block.origin.x;
    const relZ = origin.z - block.origin.z;
    const lx = relX * block.cosYaw - relZ * block.sinYaw;
    const lz = relX * block.sinYaw + relZ * block.cosYaw;
    const ldx = unitDir.x * block.cosYaw - unitDir.z * block.sinYaw;
    const ldz = unitDir.x * block.sinYaw + unitDir.z * block.cosYaw;

    // Coarse block-level rejection (supports rays starting inside the raked block envelope)
    const b = block.localKeepoutBounds;
    if (!rayOverlapsLocalBox(
      lx, origin.y, lz,
      ldx, unitDir.y, ldz,
      b.minX - 1e-4, b.maxX + 1e-4,
      -1e-4, block.maxTierY + 1e-4,
      b.minZ - 1e-4, b.maxZ + 1e-4,
      bestT,
    )) continue;

    for (const tier of block.tiers) {
      if (groundOnly) {
        if (Math.abs(unitDir.y) <= EPS) continue;
        const t = (tier.topY - origin.y) / unitDir.y;
        if (t <= EPS || t >= bestT) continue;
        const hx = lx + t * ldx;
        const hz = lz + t * ldz;
        if (hx >= tier.minX - 1e-5 && hx <= tier.maxX + 1e-5 && hz >= tier.minZ - 1e-5 && hz <= tier.maxZ + 1e-5) {
          consider(t, 'deck', tier.label, 0, 1, 0);
        }
      } else if (tier.topY > EPS) {
        const hit = intersectLocalBox(
          lx, origin.y, lz,
          ldx, unitDir.y, ldz,
          tier.minX, tier.maxX,
          0, tier.topY,
          tier.minZ, tier.maxZ,
          bestT,
        );
        if (!hit) continue;
        const wnx = hit.nx * block.cosYaw + hit.nz * block.sinYaw;
        const wnz = -hit.nx * block.sinYaw + hit.nz * block.cosYaw;
        consider(hit.t, 'deck', tier.label, wnx, hit.ny, wnz);
      } else if (Math.abs(unitDir.y) > EPS) {
        const t = (tier.topY - origin.y) / unitDir.y;
        if (t > EPS && t < bestT) {
          const hx = lx + t * ldx;
          const hz = lz + t * ldz;
          if (hx >= tier.minX - 1e-5 && hx <= tier.maxX + 1e-5 && hz >= tier.minZ - 1e-5 && hz <= tier.maxZ + 1e-5) {
            consider(t, 'deck', tier.label, 0, 1, 0);
          }
        }
      }
    }
  }

  if (bestKind === 'none') return null;
  return {
    kind: bestKind,
    surfaceLabel: bestLabel,
    distanceM: bestT,
    point: {
      x: origin.x + bestT * unitDir.x,
      y: origin.y + bestT * unitDir.y,
      z: origin.z + bestT * unitDir.z,
    },
    normal: { x: bestNx, y: bestNy, z: bestNz },
    incidenceDeg: null,
  };
}

function intersectVenueAudience(
  origin: Vec3Tuple,
  rawDir: Vec3Tuple,
  base: RayAudienceCrossing,
  raw: ResolvedVenueRayData,
  maxT: number,
): RayAudienceCrossing {
  const data = raw as InternalVenueRayData;
  if (!data.seatingBlocks.length || maxT <= 0) return base;
  const len = Math.hypot(rawDir.x, rawDir.y, rawDir.z);
  if (!Number.isFinite(len) || len < EPS) return base;
  const dx = rawDir.x / len;
  const dy = rawDir.y / len;
  const dz = rawDir.z / len;

  let enters = base.enters;
  let enterT = base.enterT;
  let exitT = base.exitT;
  let minClearanceM = base.minClearanceM;

  for (const block of data.seatingBlocks) {
    // Transform ray into block-local XZ (world Y preserved since yaw is around Y).
    const relX = origin.x - block.origin.x;
    const relZ = origin.z - block.origin.z;
    const localOrigin: Vec3Tuple = {
      x: relX * block.cosYaw - relZ * block.sinYaw,
      y: origin.y,
      z: relX * block.sinYaw + relZ * block.cosYaw,
    };
    const localDir: Vec3Tuple = {
      x: dx * block.cosYaw - dz * block.sinYaw,
      y: dy,
      z: dx * block.sinYaw + dz * block.cosYaw,
    };

    // Fast block-level footprint check before testing individual rows.
    const coarse = intersectRayAudienceZone(localOrigin, localDir, block.localKeepoutBounds, maxT);
    if (coarse.minClearanceM === null && !coarse.enters) continue;

    for (const tier of block.tiers) {
      const hit = intersectRayAudienceZone(localOrigin, localDir, tier.keepoutBox, maxT);
      if (hit.enters) enters = true;
      if (hit.enterT !== null) enterT = enterT === null ? hit.enterT : Math.min(enterT, hit.enterT);
      if (hit.exitT !== null) exitT = exitT === null ? hit.exitT : Math.max(exitT, hit.exitT);
      if (hit.minClearanceM !== null) {
        minClearanceM = minClearanceM === null ? hit.minClearanceM : Math.min(minClearanceM, hit.minClearanceM);
      }
    }
  }

  return { enters, enterT, exitT, minClearanceM };
}

function nearestVenueAudienceDistance(origin: Vec3Tuple, raw: ResolvedVenueRayData): number | null {
  const data = raw as InternalVenueRayData;
  if (!data.seatingBlocks.length) return null;
  let best = Infinity;
  for (const block of data.seatingBlocks) {
    const relX = origin.x - block.origin.x;
    const relZ = origin.z - block.origin.z;
    const lx = relX * block.cosYaw - relZ * block.sinYaw;
    const lz = relX * block.sinYaw + relZ * block.cosYaw;
    for (const tier of block.tiers) {
      const box = tier.keepoutBox;
      const cx = Math.max(box.minX, Math.min(box.maxX, lx));
      const cy = Math.max(box.minY, Math.min(box.maxY, origin.y));
      const cz = Math.max(box.minZ, Math.min(box.maxZ, lz));
      const d = Math.hypot(cx - lx, cy - origin.y, cz - lz);
      if (d < best) best = d;
    }
  }
  return Number.isFinite(best) ? best : null;
}

export const VENUE_RAY_RESOLVER: VenueRayResolver = {
  build: buildVenueRayData,
  cast: castVenueRay,
  intersectAudience: intersectVenueAudience,
  nearestAudienceDistance: nearestVenueAudienceDistance,
};

// Auto-register on module load so v28 schema loaders, Stage Designer, and lazy mesh imports enable V4 ray evaluation.
registerVenueRayResolver(VENUE_RAY_RESOLVER);

function collectExistingShowIds(show: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  const rig = show.rig as RigConfig | undefined;
  if (rig) {
    for (const group of [...(rig.floorFx ?? []), ...(rig.trussPods ?? []).flatMap((p) => p.fixtures ?? [])]) {
      for (const unit of group.unitOverrides ?? []) {
        if (unit.unitId) ids.add(unit.unitId.toUpperCase());
      }
    }
  }
  const stage = show.stage as NativeStage | undefined;
  if (stage?.layout) {
    for (const item of layoutObjects(stage.layout)) {
      if (item.id) ids.add(item.id.toUpperCase());
    }
  }
  if (stage?.organization) {
    for (const layer of stage.organization.layers ?? []) ids.add(layer.id.toUpperCase());
    for (const cls of stage.organization.classes ?? []) ids.add(cls.id.toUpperCase());
  }
  const cableBook = show.cableBook as {
    devices?: Array<{ id?: string }>;
    runs?: Array<{ id?: string }>;
    stockTables?: Array<{ id?: string }>;
    profiles?: Array<{ id?: string }>;
  } | undefined;
  if (cableBook) {
    for (const d of cableBook.devices ?? []) if (d.id) ids.add(d.id.toUpperCase());
    for (const r of cableBook.runs ?? []) if (r.id) ids.add(r.id.toUpperCase());
    for (const t of cableBook.stockTables ?? []) if (t.id) ids.add(t.id.toUpperCase());
    for (const p of cableBook.profiles ?? []) if (p.id) ids.add(p.id.toUpperCase());
  }
  return ids;
}

/**
 * Full semantic validator for `stage.venue` (Show v28 & saved-design format 10).
 * Enforces every cross-field rule that `showFile.ts`'s JSON Schema reader cannot express alone.
 */
export function validateVenueSchema(show: Record<string, unknown>, invalid: SchemaInvalidFn): void {
  const stage = show.stage as NativeStage | undefined;
  const venue = stage?.venue;
  if (!venue) return;

  const basePath = 'show.stage.venue';
  const hasV5 = Boolean(
    venue.sightlines !== undefined ||
    venue.replaceAutoAccess !== undefined ||
    venue.stairs !== undefined ||
    venue.ramps !== undefined ||
    venue.drapes !== undefined,
  );
  const maxBytes = hasV5 ? VENUE_V4_LIMITS.MAX_VENUE_V5_JSON_BYTES : VENUE_V4_LIMITS.MAX_VENUE_JSON_BYTES;
  const byteLen = utf8Encoder.encode(JSON.stringify(venue)).byteLength;
  if (byteLen > maxBytes) {
    invalid(basePath, `exceeds the ${maxBytes} byte limit`);
  }

  const usedIds = collectExistingShowIds(show);
  const claimId = (id: string, path: string) => {
    if (!UUID_CANONICAL.test(id)) invalid(path, 'must be an uppercase canonical UUID');
    if (usedIds.has(id)) invalid(path, `duplicates another show ID "${id}"`);
    usedIds.add(id);
  };
  const checkText = (text: string | undefined, path: string) => {
    if (text !== undefined && CONTROL_CHAR_RE.test(text)) {
      invalid(path, 'contains unsupported control characters');
    }
  };

  const shell: VenueShell | undefined = venue.shell;
  if (shell) {
    const walls = shell.walls ?? [];
    if (walls.length > VENUE_V4_LIMITS.MAX_WALLS) {
      invalid(`${basePath}.shell.walls`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_WALLS} walls`);
    }
    let totalOpenings = 0;
    for (let wi = 0; wi < walls.length; wi++) {
      const wall = walls[wi];
      const wp = `${basePath}.shell.walls[${wi}]`;
      claimId(wall.id, `${wp}.id`);
      checkText(wall.label, `${wp}.label`);

      const len = wallLength(wall);
      if (!Number.isFinite(len) || len < VENUE_V4_LIMITS.MIN_WALL_LENGTH_M - 1e-6) {
        invalid(wp, `must be at least ${VENUE_V4_LIMITS.MIN_WALL_LENGTH_M} m long`);
      }
      const openings = wall.openings ?? [];
      if (openings.length > VENUE_V4_LIMITS.MAX_OPENINGS_PER_WALL) {
        invalid(`${wp}.openings`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_OPENINGS_PER_WALL} openings per wall`);
      }
      totalOpenings += openings.length;
      if (totalOpenings > VENUE_V4_LIMITS.MAX_OPENINGS_TOTAL) {
        invalid(`${basePath}.shell.walls`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_OPENINGS_TOTAL} total openings`);
      }

      const rects: Array<{ s0: number; s1: number; y0: number; y1: number; idx: number }> = [];
      for (let oi = 0; oi < openings.length; oi++) {
        const op = openings[oi];
        const opPath = `${wp}.openings[${oi}]`;
        claimId(op.id, `${opPath}.id`);
        checkText(op.label, `${opPath}.label`);

        const s0 = op.startOffsetM;
        const s1 = op.startOffsetM + op.widthM;
        const y0 = op.sillM ?? 0;
        const y1 = y0 + op.heightM;
        if (s0 < -1e-6 || s1 > len + 1e-6) {
          invalid(opPath, 'falls outside the wall length');
        }
        if (y0 < -1e-6 || y1 > wall.height + 1e-6) {
          invalid(opPath, 'falls outside the wall height');
        }
        for (const prev of rects) {
          const overlapS = s0 < prev.s1 - 1e-5 && s1 > prev.s0 + 1e-5;
          const overlapY = y0 < prev.y1 - 1e-5 && y1 > prev.y0 + 1e-5;
          if (overlapS && overlapY) {
            invalid(opPath, `overlaps opening [${prev.idx}] on the same wall`);
          }
        }
        rects.push({ s0, s1, y0, y1, idx: oi });
      }
    }

    if (shell.ceiling) {
      const c = shell.ceiling;
      const cp = `${basePath}.shell.ceiling`;
      if (c.maxX - c.minX < VENUE_V4_LIMITS.MIN_CEILING_SPAN_M - 1e-6) {
        invalid(cp, `must have maxX - minX >= ${VENUE_V4_LIMITS.MIN_CEILING_SPAN_M} m`);
      }
      if (c.maxZ - c.minZ < VENUE_V4_LIMITS.MIN_CEILING_SPAN_M - 1e-6) {
        invalid(cp, `must have maxZ - minZ >= ${VENUE_V4_LIMITS.MIN_CEILING_SPAN_M} m`);
      }
    }
  }

  const seating: VenueSeating | undefined = venue.seating;
  if (seating) {
    // When procedural seating is replaced in a theatre, reject explicit seated crowd placements targeting hidden stalls.
    const rig = show.rig as RigConfig | undefined;
    if (seating.replaceProcedural === true && rig?.venue === 'theatre') {
      const crowd = show.crowd as { placements?: Array<{ pose?: string; seatId?: string }> } | undefined;
      for (let pi = 0; pi < (crowd?.placements ?? []).length; pi++) {
        const p = crowd!.placements![pi];
        if (p.pose === 'seated' || (typeof p.seatId === 'string' && p.seatId.length > 0)) {
          invalid(
            `show.crowd.placements[${pi}]`,
            'cannot seat a figure on hidden procedural theatre stalls when seating.replaceProcedural is enabled',
          );
        }
      }
    }
    const blocks = seating.blocks ?? [];
    if (blocks.length > VENUE_V4_LIMITS.MAX_SEATING_BLOCKS) {
      invalid(`${basePath}.seating.blocks`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_SEATING_BLOCKS} blocks`);
    }
    let totalGridCells = 0;
    for (let bi = 0; bi < blocks.length; bi++) {
      const block = blocks[bi];
      const bp = `${basePath}.seating.blocks[${bi}]`;
      claimId(block.id, `${bp}.id`);
      checkText(block.label, `${bp}.label`);
      if (!block.label.trim()) invalid(`${bp}.label`, 'must not be blank');

      totalGridCells += block.rows * block.seatsPerRow;
      if (totalGridCells > VENUE_V4_LIMITS.MAX_TOTAL_GRID_SEATS) {
        invalid(`${basePath}.seating.blocks`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_TOTAL_GRID_SEATS} total grid seats`);
      }

      const verticalAisleSet = new Set<number>();
      const crossAisleSet = new Set<number>();
      for (let ai = 0; ai < (block.aisles ?? []).length; ai++) {
        const aisle = block.aisles![ai];
        const ap = `${bp}.aisles[${ai}]`;
        claimId(aisle.id, `${ap}.id`);
        if (aisle.kind === 'vertical') {
          if (aisle.afterIndex < 1 || aisle.afterIndex >= block.seatsPerRow) {
            invalid(`${ap}.afterIndex`, `must be between 1 and ${block.seatsPerRow - 1}`);
          }
          if (verticalAisleSet.has(aisle.afterIndex)) {
            invalid(ap, `duplicates vertical aisle after seat ${aisle.afterIndex}`);
          }
          verticalAisleSet.add(aisle.afterIndex);
        } else {
          if (aisle.afterIndex < 1 || aisle.afterIndex >= block.rows) {
            invalid(`${ap}.afterIndex`, `must be between 1 and ${block.rows - 1}`);
          }
          if (crossAisleSet.has(aisle.afterIndex)) {
            invalid(ap, `duplicates cross aisle after row ${aisle.afterIndex}`);
          }
          crossAisleSet.add(aisle.afterIndex);
        }
      }

      const wheelchairCells = new Set<string>();
      for (let wi = 0; wi < (block.wheelchairSpots ?? []).length; wi++) {
        const spot = block.wheelchairSpots![wi];
        const sp = `${bp}.wheelchairSpots[${wi}]`;
        claimId(spot.id, `${sp}.id`);
        checkText(spot.label, `${sp}.label`);
        const spanRows = spot.spanRows ?? 1;
        if (spot.row < 1 || spot.row + spanRows - 1 > block.rows) {
          invalid(sp, 'falls outside the block row range');
        }
        if (spot.seat < 1 || spot.seat + spot.spanSeats - 1 > block.seatsPerRow) {
          invalid(sp, 'falls outside the block seat range');
        }
        for (let s = spot.seat; s < spot.seat + spot.spanSeats - 1; s++) {
          if (verticalAisleSet.has(s)) {
            invalid(sp, `crosses a vertical aisle after seat ${s}`);
          }
        }
        for (let r = spot.row; r < spot.row + spanRows - 1; r++) {
          if (crossAisleSet.has(r)) {
            invalid(sp, `crosses a cross aisle after row ${r}`);
          }
        }
        for (let dr = 0; dr < spanRows; dr++) {
          for (let ds = 0; ds < spot.spanSeats; ds++) {
            const cell = `${spot.row + dr}:${spot.seat + ds}`;
            if (wheelchairCells.has(cell)) {
              invalid(sp, `overlaps another wheelchair spot at row ${spot.row + dr} seat ${spot.seat + ds}`);
            }
            wheelchairCells.add(cell);
          }
        }
      }

      const removedSet = new Set<string>();
      for (let ri = 0; ri < (block.removedSeats ?? []).length; ri++) {
        const rem = block.removedSeats![ri];
        const rp = `${bp}.removedSeats[${ri}]`;
        if (rem.row < 1 || rem.row > block.rows || rem.seat < 1 || rem.seat > block.seatsPerRow) {
          invalid(rp, 'falls outside the block seat grid');
        }
        const cell = `${rem.row}:${rem.seat}`;
        if (removedSet.has(cell)) {
          invalid(rp, `duplicates removed seat at row ${rem.row} seat ${rem.seat}`);
        }
        if (wheelchairCells.has(cell)) {
          invalid(rp, `falls inside a wheelchair spot at row ${rem.row} seat ${rem.seat}`);
        }
        removedSet.add(cell);
      }
    }
  }

  // Venue V5 semantic validation (Show v29): shape, XORs, UUID uniqueness, and non-fatal dangling references.
  const sightlines = venue.sightlines;
  if (sightlines) {
    const sp = `${basePath}.sightlines`;
    const targets = sightlines.targets ?? [];
    if (targets.length > VENUE_V4_LIMITS.MAX_SIGHTLINE_TARGETS) {
      invalid(`${sp}.targets`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_SIGHTLINE_TARGETS} targets`);
    }
    for (let ti = 0; ti < targets.length; ti++) {
      const t = targets[ti];
      const tp = `${sp}.targets[${ti}]`;
      claimId(t.id, `${tp}.id`);
      checkText(t.label, `${tp}.label`);
      if (typeof t.label !== 'string' || !t.label.trim()) invalid(`${tp}.label`, 'must not be blank');
    }
    const viewpoints = sightlines.viewpoints ?? [];
    if (viewpoints.length > VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS) {
      invalid(`${sp}.viewpoints`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS} viewpoints`);
    }
    for (let vi = 0; vi < viewpoints.length; vi++) {
      const vp = viewpoints[vi];
      const vpp = `${sp}.viewpoints[${vi}]`;
      claimId(vp.id, `${vpp}.id`);
      checkText(vp.label, `${vpp}.label`);
      if (typeof vp.label !== 'string' || !vp.label.trim()) invalid(`${vpp}.label`, 'must not be blank');
      const modes = Number(vp.seatRef !== undefined) + Number(vp.wheelchairSpotId !== undefined) + Number(vp.position !== undefined);
      if (modes !== 1) {
        invalid(vpp, 'must specify exactly one of seatRef, wheelchairSpotId, or position');
      }
      if (vp.seatRef && !UUID_CANONICAL.test(vp.seatRef.blockId.toUpperCase())) {
        invalid(`${vpp}.seatRef.blockId`, 'must be a valid UUID');
      }
      if (vp.wheelchairSpotId !== undefined && !UUID_CANONICAL.test(vp.wheelchairSpotId.toUpperCase())) {
        invalid(`${vpp}.wheelchairSpotId`, 'must be a valid UUID');
      }
    }
  }

  const validateAccessAnchor = (
    item: { deckId?: string; edge?: string; offsetAlongEdgeM?: number; origin?: { x: number; y: number; z: number }; yawDeg?: number; topY?: number },
    path: string,
    minRiseM: number,
  ) => {
    const hasDeck = item.deckId !== undefined || item.edge !== undefined || item.offsetAlongEdgeM !== undefined;
    const hasFree = item.origin !== undefined || item.yawDeg !== undefined || item.topY !== undefined;
    if (hasDeck && hasFree) {
      invalid(path, 'cannot mix deck-anchored fields (deckId/edge/offsetAlongEdgeM) with free-standing fields (origin/yawDeg/topY)');
    }
    if (!hasDeck && !hasFree) {
      invalid(path, 'must specify either deckId + edge or origin + topY');
    }
    if (hasDeck) {
      if (!item.deckId || !item.edge) {
        invalid(path, 'deck-anchored access requires both deckId and edge');
      }
    } else {
      if (!item.origin || item.topY === undefined) {
        invalid(path, 'free-standing access requires both origin and topY');
      }
      if (item.origin && item.topY !== undefined && item.topY <= item.origin.y + minRiseM - 1e-6) {
        invalid(`${path}.topY`, `must exceed origin.y by at least ${minRiseM} m`);
      }
    }
  };

  const stairs = venue.stairs ?? [];
  if (stairs.length > VENUE_V4_LIMITS.MAX_STAIRS) {
    invalid(`${basePath}.stairs`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_STAIRS} stairs`);
  }
  for (let si = 0; si < stairs.length; si++) {
    const st = stairs[si];
    const stp = `${basePath}.stairs[${si}]`;
    claimId(st.id, `${stp}.id`);
    checkText(st.label, `${stp}.label`);
    if (typeof st.label !== 'string' || !st.label.trim()) invalid(`${stp}.label`, 'must not be blank');
    validateAccessAnchor(st, stp, 0.1);
    if (st.topLandingM !== undefined && st.deckId !== undefined) {
      invalid(`${stp}.topLandingM`, 'is only valid for free-standing stairs');
    }
  }

  const ramps = venue.ramps ?? [];
  if (ramps.length > VENUE_V4_LIMITS.MAX_RAMPS) {
    invalid(`${basePath}.ramps`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_RAMPS} ramps`);
  }
  for (let ri = 0; ri < ramps.length; ri++) {
    const rm = ramps[ri];
    const rmp = `${basePath}.ramps[${ri}]`;
    claimId(rm.id, `${rmp}.id`);
    checkText(rm.label, `${rmp}.label`);
    if (typeof rm.label !== 'string' || !rm.label.trim()) invalid(`${rmp}.label`, 'must not be blank');
    if (rm.slopeRatio !== undefined && (!Number.isFinite(rm.slopeRatio) || rm.slopeRatio < 6 - 1e-6 || rm.slopeRatio > 20 + 1e-6)) {
      invalid(`${rmp}.slopeRatio`, 'must be between 6 and 20');
    }
    validateAccessAnchor(rm, rmp, 0.05);
    if (rm.topLandingM !== undefined && rm.deckId !== undefined) {
      invalid(`${rmp}.topLandingM`, 'is only valid for free-standing ramps');
    }
  }

  const drapes = venue.drapes ?? [];
  if (drapes.length > VENUE_V4_LIMITS.MAX_DRAPES) {
    invalid(`${basePath}.drapes`, `exceeds the maximum of ${VENUE_V4_LIMITS.MAX_DRAPES} drapes`);
  }
  for (let di = 0; di < drapes.length; di++) {
    const dr = drapes[di];
    const drp = `${basePath}.drapes[${di}]`;
    claimId(dr.id, `${drp}.id`);
    checkText(dr.label, `${drp}.label`);
    if (typeof dr.label !== 'string' || !dr.label.trim()) invalid(`${drp}.label`, 'must not be blank');
    const len = Math.hypot(dr.x2 - dr.x1, dr.z2 - dr.z1);
    if (!Number.isFinite(len) || len < VENUE_V4_LIMITS.MIN_DRAPE_LENGTH_M - 1e-6) {
      invalid(drp, `must be at least ${VENUE_V4_LIMITS.MIN_DRAPE_LENGTH_M} m long`);
    }
    const fabric = resolveDrapeFabric(dr.kind, dr.fabric);
    if (dr.kind === 'scrim' && !isScrimFabric(fabric)) {
      invalid(`${drp}.fabric`, 'must be a scrim fabric (scrim_black, scrim_white, or scrim_silver) when kind is "scrim"');
    }
    if (dr.kind !== 'scrim' && isScrimFabric(fabric)) {
      invalid(`${drp}.fabric`, `scrim fabric requires kind "scrim", not "${dr.kind}"`);
    }
    if (dr.kind === 'cyclorama' && fabric !== 'cyclorama') {
      invalid(`${drp}.fabric`, 'must be "cyclorama" when kind is "cyclorama"');
    }
    if (dr.curveDepthM !== undefined && dr.curveDepthM > 0 && dr.kind !== 'cyclorama' && dr.kind !== 'backdrop') {
      invalid(`${drp}.curveDepthM`, 'is only valid on cyclorama or backdrop drapes');
    }
    if (dr.curveDepthM !== undefined && dr.curveDepthM > len * 0.5 + 1e-6) {
      invalid(`${drp}.curveDepthM`, 'must not exceed half the drape chord span');
    }
  }
}

/** Generate a fresh uppercase canonical UUID not colliding with `used`. */
export function allocateVenueUuid(used: ReadonlySet<string>): string {
  for (let i = 0; i < 64; i++) {
    const candidate = crypto.randomUUID().toUpperCase();
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('Unable to allocate unique venue UUID.');
}

/**
 * Convenience starter: build a 4-wall rectangular enclosing shell + matching ceiling
 * around a room footprint `[minX, maxX] × [minZ, maxZ]` with one double door on the rear wall.
 */
export function createRectangularRoomShell(options: {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  heightM: number;
  thicknessM?: number;
  material?: VenueWallMaterial;
  includeCeiling?: boolean;
  includeRearDoor?: boolean;
  replaceProcedural?: boolean;
  usedIds?: ReadonlySet<string>;
}): VenueShell {
  const used = new Set(options.usedIds ?? []);
  const nextId = () => {
    const id = allocateVenueUuid(used);
    used.add(id);
    return id;
  };
  const clampCoord = (v: number) => Math.max(VENUE_V4_LIMITS.COORD_MIN, Math.min(VENUE_V4_LIMITS.COORD_MAX, Math.round(v * 100) / 100));
  const minX = clampCoord(options.minX);
  const maxX = clampCoord(options.maxX);
  const minZ = clampCoord(options.minZ);
  const maxZ = clampCoord(options.maxZ);
  const height = Math.max(VENUE_V4_LIMITS.WALL_HEIGHT_MIN, Math.min(VENUE_V4_LIMITS.WALL_HEIGHT_MAX, Math.round(options.heightM * 100) / 100));
  const thickness = Math.max(VENUE_V4_LIMITS.WALL_THICKNESS_MIN, Math.min(VENUE_V4_LIMITS.WALL_THICKNESS_MAX, options.thicknessM ?? VENUE_V4_LIMITS.DEFAULT_WALL_THICKNESS));
  const material = options.material ?? 'plaster';
  const spanX = maxX - minX;
  const doorWidth = Math.min(2.0, Math.max(0.9, spanX * 0.2));
  const doorHeight = Math.min(2.4, Math.max(1.8, height - 0.5));
  const rearOpenings: VenueWallOpening[] = options.includeRearDoor !== false && spanX >= 2.4 && height >= 2.6
    ? [{
        id: nextId(),
        kind: 'double_door',
        startOffsetM: Math.round(((spanX - doorWidth) * 0.5) * 100) / 100,
        widthM: Math.round(doorWidth * 100) / 100,
        heightM: Math.round(doorHeight * 100) / 100,
        sillM: 0,
        label: 'Rear house doors',
      }]
    : [];

  const walls: VenueWallSegment[] = [
    { id: nextId(), label: 'Upstage wall', x1: minX, z1: minZ, x2: maxX, z2: minZ, baseY: 0, height, thickness, material },
    { id: nextId(), label: 'Right wall', x1: maxX, z1: minZ, x2: maxX, z2: maxZ, baseY: 0, height, thickness, material },
    { id: nextId(), label: 'Rear wall', x1: maxX, z1: maxZ, x2: minX, z2: maxZ, baseY: 0, height, thickness, material, ...(rearOpenings.length ? { openings: rearOpenings } : {}) },
    { id: nextId(), label: 'Left wall', x1: minX, z1: maxZ, x2: minX, z2: minZ, baseY: 0, height, thickness, material },
  ];

  const shell: VenueShell = {
    ...(options.replaceProcedural ? { replaceProcedural: true } : {}),
    walls,
    ...(options.includeCeiling !== false
      ? { ceiling: { heightM: height, minX, maxX, minZ, maxZ, material } }
      : {}),
  };
  return shell;
}

/** Infer a bounding ceiling rectangle covering all authored walls (or fall back to stage bounds). */
export function inferCeilingBoundsFromWalls(walls: readonly VenueWallSegment[]): { minX: number; maxX: number; minZ: number; maxZ: number; heightM: number } | null {
  if (!walls.length) return null;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxH = 0;
  for (const w of walls) {
    minX = Math.min(minX, w.x1, w.x2);
    maxX = Math.max(maxX, w.x1, w.x2);
    minZ = Math.min(minZ, w.z1, w.z2);
    maxZ = Math.max(maxZ, w.z1, w.z2);
    maxH = Math.max(maxH, (w.baseY ?? 0) + w.height);
  }
  if (maxX - minX < VENUE_V4_LIMITS.MIN_CEILING_SPAN_M || maxZ - minZ < VENUE_V4_LIMITS.MIN_CEILING_SPAN_M) {
    return null;
  }
  return {
    minX: Math.round(minX * 100) / 100,
    maxX: Math.round(maxX * 100) / 100,
    minZ: Math.round(minZ * 100) / 100,
    maxZ: Math.round(maxZ * 100) / 100,
    heightM: Math.max(VENUE_V4_LIMITS.CEILING_HEIGHT_MIN, Math.min(VENUE_V4_LIMITS.CEILING_HEIGHT_MAX, Math.round(maxH * 100) / 100)),
  };
}

/** Compute 2D wall footprint & opening gap segments for SVG/DXF/Stage Designer plan rendering. */
export function wallPlanSegments(wall: VenueWallSegment): {
  solid: Array<{ x1: number; z1: number; x2: number; z2: number }>;
  openings: Array<{ id: string; kind: VenueWallOpening['kind']; label?: string; x1: number; z1: number; x2: number; z2: number }>;
} {
  const len = wallLength(wall);
  if (len < EPS) return { solid: [], openings: [] };
  const ux = (wall.x2 - wall.x1) / len;
  const uz = (wall.z2 - wall.z1) / len;
  const at = (s: number) => ({ x: wall.x1 + ux * s, z: wall.z1 + uz * s });

  const ops = [...(wall.openings ?? [])].sort((a, b) => a.startOffsetM - b.startOffsetM);
  const openingSegs = ops.map((op) => {
    const p1 = at(Math.max(0, op.startOffsetM));
    const p2 = at(Math.min(len, op.startOffsetM + op.widthM));
    return { id: op.id, kind: op.kind, label: op.label, x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z };
  });

  // Plan cut at ~1.2 m above wall base: openings spanning that cut show as gaps in plan.
  const planGaps = ops
    .filter((op) => (op.sillM ?? 0) <= 1.5 && (op.sillM ?? 0) + op.heightM >= 0.5)
    .map((op) => [Math.max(0, op.startOffsetM), Math.min(len, op.startOffsetM + op.widthM)] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  const solid: Array<{ x1: number; z1: number; x2: number; z2: number }> = [];
  let cursor = 0;
  for (const [g0, g1] of planGaps) {
    if (g0 > cursor + 1e-4) {
      const p1 = at(cursor);
      const p2 = at(g0);
      solid.push({ x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z });
    }
    if (g1 > cursor) cursor = g1;
  }
  if (len > cursor + 1e-4) {
    const p1 = at(cursor);
    const p2 = at(len);
    solid.push({ x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z });
  }
  return { solid, openings: openingSegs };
}

/** Deterministic starter seating block positioned cleanly downstage of the deck. */
export function createDefaultSeatingBlock(
  rig: Pick<RigConfig, 'venue' | 'stageDepth'>,
  usedIds: ReadonlySet<string>,
  existingCount = 0,
): VenueSeatingBlock {
  const used = new Set(usedIds);
  const nextId = () => {
    const id = allocateVenueUuid(used);
    used.add(id);
    return id;
  };
  const style: VenueSeatingBlock['materialStyle'] =
    rig.venue === 'theatre' ? 'theatre' : rig.venue === 'club' ? 'club' : 'arena';
  const zOrigin = Math.min(VENUE_V4_LIMITS.COORD_MAX - 10, Math.round((rig.stageDepth / 2 + 4 + existingCount * 2) * 100) / 100);
  return {
    id: nextId(),
    label: `Seating block ${existingCount + 1}`,
    origin: { x: 0, y: 0, z: zOrigin },
    yawDeg: 0,
    rows: 6,
    seatsPerRow: 12,
    rowPitchM: 0.95,
    seatPitchM: 0.52,
    risePerRowM: 0.17,
    aisles: [
      { id: nextId(), kind: 'vertical', afterIndex: 6, widthM: 1.2 },
    ],
    wheelchairSpots: [
      { id: nextId(), row: 1, seat: 1, spanSeats: 2, label: 'ADA 1' },
    ],
    materialStyle: style,
  };
}

/** Deterministic RFC 4180 UTF-8 BOM CSV export of authored seating inventory with formula neutralization. */
export function seatingInventoryCsv(seating?: VenueSeating, showName = 'StageForge'): string {
  const inv = computeSeatingInventory(seating);
  const blocks = seating?.blocks ?? [];
  const rows: CsvValue[][] = [[
    'Show',
    'Block ID',
    'Block',
    'Style',
    'Rows',
    'Seats/Row',
    'Rake (m/row)',
    'Aisles',
    'Grid Cells',
    'Regular Seats',
    'Wheelchair Spots',
    'Wheelchair Cells',
    'Removed Seats',
    'Total Capacity',
    'Planning Note',
  ]];
  for (let i = 0; i < inv.blocks.length; i++) {
    const b = inv.blocks[i];
    const src = blocks[i];
    rows.push([
      showName,
      b.blockId,
      b.label,
      src?.materialStyle ?? 'arena',
      src?.rows ?? 0,
      src?.seatsPerRow ?? 0,
      src?.risePerRowM ?? 0,
      src?.aisles?.length ?? 0,
      b.gridCells,
      b.regularSeats,
      b.wheelchairSpots,
      b.wheelchairCoveredCells,
      b.removedSeats,
      b.totalCapacity,
      '',
    ]);
  }
  rows.push([
    showName,
    'TOTAL',
    'All authored blocks',
    '',
    '',
    '',
    '',
    '',
    inv.gridCells,
    inv.regularSeats,
    inv.wheelchairSpots,
    inv.wheelchairCoveredCells,
    inv.removedSeats,
    inv.totalCapacity,
    inv.planningNote,
  ]);
  return '\ufeff' + formatCsv(rows, { guardFreeText: true });
}
