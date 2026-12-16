import type { RigConfig } from '../types/show';
import { estimateIlluminanceLux } from './measure';
import type { NativeStage } from './showFile';
import { getPlatforms } from './stageDesign';
import { isCustomMainWall } from './studioGeometry';
import type { Vec3Tuple } from './venueBounds';
import { buildSceneRaySurfaces } from './sceneRays';

export const LUX_MAX_CELLS_DESKTOP = 2400;
export const LUX_MAX_CELLS_PHONE = 600;
export const LUX_ASSUMPTIONS =
  'Uniform cone · cos(α) ≥ 0.05 · throw ≥ 0.5 m · direct only · deck & scenic AABB occlusion';

const MIN_COS_ALPHA = 0.05;
const MIN_THROW_M = 0.5;
const RAY_ENDPOINT_EPSILON_M = 1e-5;
const RAD_TO_DEG = 180 / Math.PI;
const UP: Vec3Tuple = { x: 0, y: 1, z: 0 };

export interface LuxGridOptions {
  readonly phone?: boolean;
  readonly cellSizeM?: number;
  readonly hidden?: ReadonlySet<string>;
}

export interface LuxReceiverPatch {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface LuxReceiverCell {
  readonly position: Vec3Tuple;
  readonly normal: Vec3Tuple;
  readonly surfaceId: string;
  readonly patches: readonly LuxReceiverPatch[];
}

export interface LuxGridStats {
  /** Largest number of raster columns on any receiver surface. */
  readonly cols: number;
  /** Sum of raster rows across the receiver surfaces. */
  readonly rows: number;
  readonly cellSizeM: number;
  readonly cellCount: number;
  readonly capped: boolean;
  readonly phone: boolean;
  readonly surfaceCount: number;
  readonly receiverAreaM2: number;
}

export interface LuxReceiverGrid extends LuxGridStats {
  readonly cells: readonly LuxReceiverCell[];
}

export interface LuxFixture {
  readonly lensOrigin: Vec3Tuple;
  readonly direction: Vec3Tuple;
  readonly beamAngleDeg: number;
  readonly dimmer: number;
  readonly lumens: number | null;
  readonly visible: boolean;
  /** Calibrated cutoff, when provided by the live fixture. */
  readonly maxThrowM?: number;
}

export interface LuxObbOccluder {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly ux: number;
  readonly uy: number;
  readonly uz: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly halfU: number;
  readonly halfV: number;
  readonly halfW: number;
}

export interface LuxOccluder extends LuxReceiverPatch {
  readonly minY: number;
  readonly maxY: number;
  /** Present for pitched/rolled LED walls so tilted panels occlude as an exact 3D OBB rather than a coarse AABB. */
  readonly obb?: LuxObbOccluder;
}

export interface LuxCellReading {
  readonly lux: number;
  readonly unknownLumensHits: number;
}

export type EvaluatedLuxCell = LuxReceiverCell & LuxCellReading;

interface ReceiverSurface extends LuxReceiverPatch {
  readonly id: string;
  readonly y: number;
  readonly width: number;
  readonly depth: number;
  readonly order: number;
}

function receiverSurfaces(rig: RigConfig, hidden?: ReadonlySet<string>): ReceiverSurface[] {
  return getPlatforms(rig).flatMap(({ id, x, z, width, depth, height }, order) => {
    if (hidden?.has(`deck:${id}`) || ![x, z, width, depth, height].every(Number.isFinite) ||
      width <= 0 || depth <= 0 || height <= 0) return [];
    return [{ id, y: height, width, depth, order,
      minX: x - width / 2, maxX: x + width / 2, minZ: z - depth / 2, maxZ: z + depth / 2 }];
  }).sort((a, b) => b.y - a.y || a.order - b.order);
}

function intersectPatches(a: LuxReceiverPatch, b: LuxReceiverPatch): LuxReceiverPatch | null {
  const minX = Math.max(a.minX, b.minX), maxX = Math.min(a.maxX, b.maxX);
  const minZ = Math.max(a.minZ, b.minZ), maxZ = Math.min(a.maxZ, b.maxZ);
  return minX < maxX && minZ < maxZ ? { minX, maxX, minZ, maxZ } : null;
}

function subtractPatch(patch: LuxReceiverPatch, cover: LuxReceiverPatch): LuxReceiverPatch[] {
  const overlap = intersectPatches(patch, cover);
  if (!overlap) return [patch];
  return [
    { ...patch, maxX: overlap.minX },
    { ...patch, minX: overlap.maxX },
    { ...overlap, minZ: patch.minZ, maxZ: overlap.minZ },
    { ...overlap, minZ: overlap.maxZ, maxZ: patch.maxZ },
  ].filter(p => p.minX < p.maxX && p.minZ < p.maxZ);
}

function patchArea(patch: LuxReceiverPatch): number {
  return (patch.maxX - patch.minX) * (patch.maxZ - patch.minZ);
}

function divisions(span: number, cellSizeM: number): number {
  return Math.max(1, Math.ceil(span / cellSizeM));
}

/** Build the capped, top-facing receiver grid. Authored platforms replace the legacy rectangular deck. */
export function buildLuxReceiverGrid(rig: RigConfig, options: LuxGridOptions = {}): LuxReceiverGrid {
  const phone = options.phone ?? false;
  const preferredSize = options.cellSizeM ?? 0.5;
  const requestedSize = Number.isFinite(preferredSize) && preferredSize > 0 ? preferredSize : 0.5;
  const limit = phone ? LUX_MAX_CELLS_PHONE : LUX_MAX_CELLS_DESKTOP;
  const surfaces = receiverSurfaces(rig, options.hidden);
  const visibleSurfaces: { surface: ReceiverSurface; patches: LuxReceiverPatch[] }[] = [];
  let surfaceLimitReached = false;
  for (const [index, surface] of surfaces.entries()) {
    let patches: LuxReceiverPatch[] = [surface];
    for (let i = 0; i < index && patches.length; i++) {
      patches = patches.flatMap(patch => subtractPatch(patch, surfaces[i]));
    }
    if (!patches.length) continue;
    // Each exposed surface needs at least one cell, even at the coarsest resolution.
    if (visibleSurfaces.length === limit) {
      surfaceLimitReached = true;
      break;
    }
    visibleSurfaces.push({ surface, patches });
  }

  // Coarsen before allocating a raster. Reserve conservatively for clipped edge cells.
  const estimateCells = (size: number) => visibleSurfaces.reduce((count, { surface }) =>
    count + divisions(surface.width, size) * divisions(surface.depth, size), 0);
  const needsCoarsening = estimateCells(requestedSize) > limit;
  let cellSizeM = requestedSize;
  if (needsCoarsening) {
    let lower = requestedSize;
    let upper = visibleSurfaces.reduce((max, { surface }) => Math.max(max, surface.width, surface.depth), lower);
    for (let i = 0; i < 32; i++) {
      const midpoint = (lower + upper) / 2;
      if (estimateCells(midpoint) <= limit) upper = midpoint;
      else lower = midpoint;
    }
    cellSizeM = upper;
  }

  let cols = 0;
  let rows = 0;
  let receiverAreaM2 = 0;
  const cells: LuxReceiverCell[] = [];
  for (const { surface, patches } of visibleSurfaces) {
    const surfaceCols = divisions(surface.width, cellSizeM);
    const surfaceRows = divisions(surface.depth, cellSizeM);
    cols = Math.max(cols, surfaceCols);
    rows += surfaceRows;
    receiverAreaM2 += patches.reduce((area, patch) => area + patchArea(patch), 0);
    for (let row = 0; row < surfaceRows; row++) {
      for (let col = 0; col < surfaceCols; col++) {
        const bounds = {
          minX: surface.minX + col * cellSizeM,
          maxX: Math.min(surface.maxX, surface.minX + (col + 1) * cellSizeM),
          minZ: surface.minZ + row * cellSizeM,
          maxZ: Math.min(surface.maxZ, surface.minZ + (row + 1) * cellSizeM),
        };
        const exposed: LuxReceiverPatch[] = [];
        let largest: LuxReceiverPatch | null = null;
        let largestArea = 0;
        for (const patch of patches) {
          const intersection = intersectPatches(bounds, patch);
          if (!intersection) continue;
          exposed.push(intersection);
          const area = patchArea(intersection);
          if (area > largestArea) {
            largest = intersection;
            largestArea = area;
          }
        }
        if (!largest) continue;
        // Sample the center of the largest exposed fragment when a riser cuts through a cell.
        cells.push({
          position: { x: (largest.minX + largest.maxX) / 2, y: surface.y, z: (largest.minZ + largest.maxZ) / 2 },
          normal: UP,
          surfaceId: surface.id,
          patches: exposed,
        });
      }
    }
  }
  return { cols, rows, cellSizeM, cellCount: cells.length, capped: needsCoarsening || surfaceLimitReached, phone,
    surfaceCount: visibleSurfaces.length, receiverAreaM2, cells };
}

/** Solid stage modules and conservative world AABBs of the supported flat LED surfaces. */
export function buildLuxOccluders(
  rig: RigConfig,
  stage?: NativeStage,
  { hidden }: Pick<LuxGridOptions, 'hidden'> = {},
): LuxOccluder[] {
  const { decks, walls } = buildSceneRaySurfaces(rig, stage);
  const boxes: LuxOccluder[] = decks.filter(deck => deck.y > 0 && !hidden?.has(`deck:${deck.id}`))
    .map(({ minX, maxX, minZ, maxZ, y }) => ({ minX, maxX, minY: 0, maxY: y, minZ, maxZ }));
  // Scene ray surfaces list authored walls before the stock main/wing group.
  const authoredCount = stage?.walls.filter(wall => wall.id !== 'main-led' || isCustomMainWall(wall)).length ?? 0;
  for (const [index, wall] of walls.entries()) {
    const stock = index >= authoredCount;
    const wallLayer = stock ? 'main-led' : wall.id;
    if (hidden?.has(`wall:${wallLayer}`) || (stock && wall.id === 'main-led' && rig.ledWall.curved)) continue;
    const uy = wall.uy ?? 0;
    const vx = wall.vx ?? 0;
    const vy = wall.vy ?? 1;
    const vz = wall.vz ?? 0;
    const halfX = Math.abs(wall.ux) * wall.halfW + Math.abs(vx) * wall.halfH + Math.abs(wall.nx) * 0.005;
    const halfY = Math.abs(uy) * wall.halfW + Math.abs(vy) * wall.halfH + Math.abs(wall.ny) * 0.005;
    const halfZ = Math.abs(wall.uz) * wall.halfW + Math.abs(vz) * wall.halfH + Math.abs(wall.nz) * 0.005;
    const isTilted = Math.abs(wall.ny) > 1e-6 || Math.abs(uy) > 1e-6;
    boxes.push({
      minX: wall.cx - halfX,
      maxX: wall.cx + halfX,
      minY: wall.cy - halfY,
      maxY: wall.cy + halfY,
      minZ: wall.cz - halfZ,
      maxZ: wall.cz + halfZ,
      ...(isTilted ? {
        obb: {
          cx: wall.cx, cy: wall.cy, cz: wall.cz,
          ux: wall.ux, uy, uz: wall.uz,
          vx, vy, vz,
          nx: wall.nx, ny: wall.ny, nz: wall.nz,
          halfU: wall.halfW, halfV: wall.halfH, halfW: 0.005,
        },
      } : {}),
    });
  }
  return boxes;
}

interface PreparedFixture extends LuxFixture {
  readonly cosHalfAngleSquared: number;
  readonly maxThrowSquared: number;
}

function prepareFixtures(fixtures: readonly LuxFixture[]): PreparedFixture[] {
  return fixtures.flatMap(fixture => {
    const { visible, dimmer, beamAngleDeg, lensOrigin, direction, lumens, maxThrowM } = fixture;
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!visible || !Number.isFinite(dimmer) || dimmer <= 0 || !(beamAngleDeg > 0 && beamAngleDeg < 180) ||
      !Number.isFinite(length) || length === 0 ||
      !Number.isFinite(lensOrigin.x) || !Number.isFinite(lensOrigin.y) || !Number.isFinite(lensOrigin.z)) return [];
    return [{ ...fixture,
      direction: { x: direction.x / length, y: direction.y / length, z: direction.z / length },
      lumens: lumens !== null && Number.isFinite(lumens) && lumens > 0 ? lumens : null,
      cosHalfAngleSquared: Math.cos(beamAngleDeg * Math.PI / 360) ** 2,
      maxThrowSquared: (maxThrowM ?? Infinity) ** 2,
    }];
  });
}

function clipInterval(entry: number, exit: number, o: number, d: number, min: number, max: number): [number, number] | null {
  if (d === 0) return o >= min && o <= max ? [entry, exit] : null;
  const a = (min - o) / d;
  const b = (max - o) / d;
  const nextEntry = Math.max(entry, Math.min(a, b));
  const nextExit = Math.min(exit, Math.max(a, b));
  return nextEntry <= nextExit ? [nextEntry, nextExit] : null;
}

function intersectsSegment(
  box: LuxOccluder, origin: Vec3Tuple, dx: number, dy: number, dz: number, throwM: number,
): boolean {
  // Clip both endpoints so the box carrying a receiver top does not shade its own surface.
  let entry = RAY_ENDPOINT_EPSILON_M;
  let exit = throwM - RAY_ENDPOINT_EPSILON_M;
  const rx = clipInterval(entry, exit, origin.x, dx, box.minX, box.maxX);
  if (!rx) return false;
  [entry, exit] = rx;
  const ry = clipInterval(entry, exit, origin.y, dy, box.minY, box.maxY);
  if (!ry) return false;
  [entry, exit] = ry;
  const rz = clipInterval(entry, exit, origin.z, dz, box.minZ, box.maxZ);
  if (!rz) return false;
  if (!box.obb) return true;
  // Refine tilted panels against their exact 3D oriented bounding box.
  const o = box.obb;
  const relX = origin.x - o.cx;
  const relY = origin.y - o.cy;
  const relZ = origin.z - o.cz;
  const ou = relX * o.ux + relY * o.uy + relZ * o.uz;
  const ov = relX * o.vx + relY * o.vy + relZ * o.vz;
  const ow = relX * o.nx + relY * o.ny + relZ * o.nz;
  const du = dx * o.ux + dy * o.uy + dz * o.uz;
  const dv = dx * o.vx + dy * o.vy + dz * o.vz;
  const dw = dx * o.nx + dy * o.ny + dz * o.nz;
  let oe = RAY_ENDPOINT_EPSILON_M;
  let ox = throwM - RAY_ENDPOINT_EPSILON_M;
  const ru = clipInterval(oe, ox, ou, du, -o.halfU, o.halfU);
  if (!ru) return false;
  [oe, ox] = ru;
  const rv = clipInterval(oe, ox, ov, dv, -o.halfV, o.halfV);
  if (!rv) return false;
  [oe, ox] = rv;
  return clipInterval(oe, ox, ow, dw, -o.halfW, o.halfW) !== null;
}

type LuxSamplePoint = Pick<LuxReceiverCell, 'position' | 'normal'>;

function evaluateCell(
  { position, normal }: LuxSamplePoint, fixtures: readonly PreparedFixture[], occluders: readonly LuxOccluder[],
) {
  let lux = 0;
  let unknownLumensHits = 0;
  let occludedRays = 0;
  for (const fixture of fixtures) {
    const { lensOrigin, direction } = fixture;
    const dx = position.x - lensOrigin.x;
    const dy = position.y - lensOrigin.y;
    const dz = position.z - lensOrigin.z;
    const distanceSquared = dx * dx + dy * dy + dz * dz;
    if (!(distanceSquared >= MIN_THROW_M ** 2) || distanceSquared > fixture.maxThrowSquared) continue;

    const alongBeam = dx * direction.x + dy * direction.y + dz * direction.z;
    if (alongBeam <= 0 || alongBeam * alongBeam < distanceSquared * fixture.cosHalfAngleSquared) continue;
    const throwM = Math.sqrt(distanceSquared);
    const cosAlpha = -(dx * normal.x + dy * normal.y + dz * normal.z) / throwM;
    if (cosAlpha < MIN_COS_ALPHA) continue;
    if (occluders.some(box => intersectsSegment(box, lensOrigin, dx / throwM, dy / throwM, dz / throwM, throwM))) {
      occludedRays++;
      continue;
    }

    if (fixture.lumens === null) {
      unknownLumensHits++;
    } else {
      // Preserve the inclusive grazing threshold when acos and the estimator's cos round-trip.
      const incidence = Math.acos(Math.min(1, Math.max(MIN_COS_ALPHA + Number.EPSILON, cosAlpha))) * RAD_TO_DEG;
      lux += estimateIlluminanceLux(fixture.lumens, fixture.beamAngleDeg, throwM, incidence, fixture.dimmer) ?? 0;
    }
  }
  return { lux, unknownLumensHits, occludedRays };
}

export function evaluateLuxCell(
  point: LuxSamplePoint, fixtures: readonly LuxFixture[], occluders: readonly LuxOccluder[],
) {
  return evaluateCell(point, prepareFixtures(fixtures), occluders);
}

export function evaluateLuxGrid(
  grid: LuxReceiverGrid, fixtures: readonly LuxFixture[], occluders: readonly LuxOccluder[],
) {
  const active = prepareFixtures(fixtures);
  const characterizedFixtures = active.filter(fixture => fixture.lumens !== null).length;
  let peakCell: EvaluatedLuxCell | null = null;
  let maxLux = 0;
  let totalLitLux = 0;
  let litCells = 0;
  let outOfBeamCells = 0;
  let unknownOnlyCells = 0;
  let mixedUnknownCells = 0;
  let occludedRays = 0;
  const cells: EvaluatedLuxCell[] = [];
  for (const cell of grid.cells) {
    const result = evaluateCell(cell, active, occluders);
    const { lux, unknownLumensHits } = result;
    const evaluated = { ...cell, lux, unknownLumensHits };
    occludedRays += result.occludedRays;
    if (lux > maxLux) {
      maxLux = lux;
      peakCell = evaluated;
    }
    if (lux > 0) {
      totalLitLux += lux;
      litCells++;
      if (unknownLumensHits > 0) mixedUnknownCells++;
    } else if (unknownLumensHits > 0) {
      unknownOnlyCells++;
    } else {
      outOfBeamCells++;
    }
    cells.push(evaluated);
  }
  return { cells, maxLux, meanLitLux: litCells ? totalLitLux / litCells : 0, peakCell, litCells,
    outOfBeamCells, unknownOnlyCells, mixedUnknownCells, characterizedFixtures,
    unknownLumensFixtures: active.length - characterizedFixtures, occludedRays, assumptions: LUX_ASSUMPTIONS };
}

type Rgba = readonly [number, number, number, number];

export const LUX_LEGEND_STOPS: readonly { readonly fraction: number; readonly color: Rgba }[] = [
  { fraction: 0, color: [22, 76, 169, 220] },
  { fraction: 0.25, color: [12, 177, 191, 220] },
  { fraction: 0.5, color: [72, 218, 125, 220] },
  { fraction: 0.75, color: [249, 220, 84, 220] },
  { fraction: 1, color: [255, 119, 46, 220] },
];

const DARK: Rgba = [30, 41, 59, 70];
const UNKNOWN: Rgba = [129, 45, 173, 210];
const UNKNOWN_HATCH: Rgba = [255, 188, 76, 242];
const MIXED_HATCH: Rgba = [175, 51, 219, 248];

export function luxColorForCell(cell: LuxCellReading, scaleMaxLux: number): {
  readonly state: 'dark' | 'lit' | 'unknown' | 'mixed'; readonly color: Rgba; readonly hatch: Rgba | null;
} {
  const unknown = cell.unknownLumensHits > 0;
  if (!(cell.lux > 0)) {
    return unknown ? { state: 'unknown', color: UNKNOWN, hatch: UNKNOWN_HATCH } : { state: 'dark', color: DARK, hatch: null };
  }
  const ratio = Number.isFinite(scaleMaxLux) && scaleMaxLux > 0 ? Math.min(1, cell.lux / scaleMaxLux) : 1;
  const stop = Math.min(3, Math.floor(ratio * 4));
  const lo = LUX_LEGEND_STOPS[stop].color, hi = LUX_LEGEND_STOPS[stop + 1].color;
  const blend = ratio * 4 - stop;
  const color: Rgba = [
    Math.round(lo[0] + (hi[0] - lo[0]) * blend),
    Math.round(lo[1] + (hi[1] - lo[1]) * blend),
    Math.round(lo[2] + (hi[2] - lo[2]) * blend),
    lo[3],
  ];
  return unknown ? { state: 'mixed', color, hatch: MIXED_HATCH } : { state: 'lit', color, hatch: null };
}
