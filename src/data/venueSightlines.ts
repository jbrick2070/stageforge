import type { RigConfig } from '../types/show';
import type {
  VenueDisplayUnits,
  VenueSeatingBlock,
  VenueSightlineCriteria,
  VenueSightlinePosture,
  VenueSightlineTarget,
  VenueSightlineTargetKind,
  VenueSightlineViewpoint,
} from '../types/venueTypes';
import type { NativeStage } from './showFile';
import { formatCsv, type CsvValue } from './csv';
import { getPlatforms, stageSurfaceHeight } from './stageDesign';
import { ledPlacement } from './stageEquipment';
import { effectiveHangs } from './stagePlan';
import { isCustomMainWall, planWalls, resolveStudioGeometry, resolveWallBasis, stockWingPose, widthAxis } from './studioGeometryCore';
import { computeVenueBounds, type Vec3Tuple } from './venueBounds';
import {
  allocateVenueUuid,
  drapeOccludesSightlines,
  resolveSeatingBlock,
  resolveVenueWall,
  type ResolvedSeatingBlock,
} from './venueArchitecture';
import { modelWorldY } from './stageModels';

const EPS = 1e-6;
const TARGET_SELF_CLEARANCE_M = 0.03;
const FT_PER_M = 3.280839895;

export interface ResolvedSightlineCriteria {
  readonly eyeHeightSeatedM: number;
  readonly eyeHeightStandingM: number;
  readonly eyeHeightWheelchairM: number;
  readonly headAboveEyeM: number;
  readonly grazingMarginM: number;
  readonly maxDownAngleDeg: number;
  readonly maxUpAngleDeg: number;
  readonly maxHorizontalAngleDeg: number;
}

export const DEFAULT_SIGHTLINE_CRITERIA: ResolvedSightlineCriteria = Object.freeze({
  eyeHeightSeatedM: 1.2,
  eyeHeightStandingM: 1.6,
  eyeHeightWheelchairM: 1.1,
  headAboveEyeM: 0.12,
  grazingMarginM: 0.12,
  maxDownAngleDeg: 35,
  maxUpAngleDeg: 35,
  maxHorizontalAngleDeg: 60,
});

export const SIGHTLINE_PLANNING_NOTE =
  'Sightline clearances, spectator head-height offsets, and viewing angles are planning guidance for professional review — verify against venue standards and local codes.';

export const SIGHTLINE_PROXY_DOCUMENTATION = Object.freeze({
  walls: 'Authored walls use exact solid sub-boxes (openings pass rays cleanly); procedural walls apply only when shell.replaceProcedural is off.',
  decks: 'Solid boxes from floor y = 0 to deck top elevation so low rays hit the front fascia rather than passing underneath.',
  seatingHeads: 'Contiguous seated spectator head bands across all seating blocks (height = tier top + eyeHeightSeatedM + headAboveEyeM), honouring aisles, removed seats, and wheelchair bays.',
  overheadGear: 'Conservative bounding boxes for truss pods, speaker hangs, layout props, and imported GLB bounds.',
  drapes: 'Opaque authored drapes occlude sightlines (scrims default to transparent); drapes never enter Measure, Pre-flight, or Laser Safety rays.',
  planningNote: SIGHTLINE_PLANNING_NOTE,
});

export function resolveSightlineCriteria(criteria?: VenueSightlineCriteria): ResolvedSightlineCriteria {
  return {
    eyeHeightSeatedM: criteria?.eyeHeightSeatedM ?? DEFAULT_SIGHTLINE_CRITERIA.eyeHeightSeatedM,
    eyeHeightStandingM: criteria?.eyeHeightStandingM ?? DEFAULT_SIGHTLINE_CRITERIA.eyeHeightStandingM,
    eyeHeightWheelchairM: criteria?.eyeHeightWheelchairM ?? DEFAULT_SIGHTLINE_CRITERIA.eyeHeightWheelchairM,
    headAboveEyeM: criteria?.headAboveEyeM ?? DEFAULT_SIGHTLINE_CRITERIA.headAboveEyeM,
    grazingMarginM: criteria?.grazingMarginM ?? DEFAULT_SIGHTLINE_CRITERIA.grazingMarginM,
    maxDownAngleDeg: criteria?.maxDownAngleDeg ?? DEFAULT_SIGHTLINE_CRITERIA.maxDownAngleDeg,
    maxUpAngleDeg: criteria?.maxUpAngleDeg ?? DEFAULT_SIGHTLINE_CRITERIA.maxUpAngleDeg,
    maxHorizontalAngleDeg: criteria?.maxHorizontalAngleDeg ?? DEFAULT_SIGHTLINE_CRITERIA.maxHorizontalAngleDeg,
  };
}

export function formatSightlineDistance(metres: number, units: VenueDisplayUnits = 'm'): string {
  if (units === 'ft') return `${(metres * FT_PER_M).toFixed(2)} ft`;
  return `${metres.toFixed(2)} m`;
}

export interface ResolvedSightlineViewpoint {
  readonly id: string;
  readonly label: string;
  readonly authored: boolean;
  readonly posture: VenueSightlinePosture;
  readonly eye: Vec3Tuple;
  readonly floorY: number;
  readonly eyeHeightM: number;
  /** Facing yaw in degrees (`0` faces `-Z` toward stage). */
  readonly facingYawDeg: number;
  readonly postureChangedNote?: string;
  readonly selfBlockId?: string;
  readonly selfRow?: number;
  readonly selfSeat?: number;
}

export interface UnresolvedSightlineViewpoint {
  readonly id: string;
  readonly label: string;
  readonly reason: string;
  readonly source: VenueSightlineViewpoint;
}

export type SightlineStatus = 'clear' | 'grazing' | 'obstructed';

export interface SightlineRayResult {
  readonly id: string;
  readonly viewpointId: string;
  readonly viewpointLabel: string;
  readonly posture: VenueSightlinePosture;
  readonly targetId: string;
  readonly targetLabel: string;
  readonly targetKind: VenueSightlineTargetKind;
  readonly eye: Vec3Tuple;
  readonly target: Vec3Tuple;
  readonly distanceM: number;
  readonly status: SightlineStatus;
  readonly reason: string;
  readonly hitPoint: Vec3Tuple | null;
  readonly clearanceM: number | null;
  /** Positive = looking up, negative = looking down. */
  readonly verticalAngleDeg: number;
  /** Absolute off-axis horizontal viewing angle from viewer forward direction (`0..180`). */
  readonly horizontalAngleDeg: number;
  /** Separate viewing-angle planning warnings (never alters clear/grazing/obstructed classification). */
  readonly angleWarnings: readonly string[];
}

export interface SightlineSummary {
  readonly total: number;
  readonly clear: number;
  readonly grazing: number;
  readonly obstructed: number;
  readonly unresolved: number;
  readonly withAngleWarnings: number;
}

export interface SightlineEvaluationReport {
  readonly units: VenueDisplayUnits;
  readonly criteria: ResolvedSightlineCriteria;
  readonly planningNote: string;
  readonly proxyDocumentation: typeof SIGHTLINE_PROXY_DOCUMENTATION;
  readonly usedDefaultTargets: boolean;
  readonly usedSampledViewpoints: boolean;
  readonly targets: readonly VenueSightlineTarget[];
  readonly viewpoints: readonly ResolvedSightlineViewpoint[];
  readonly unresolvedViewpoints: readonly UnresolvedSightlineViewpoint[];
  readonly rays: readonly SightlineRayResult[];
  readonly summary: SightlineSummary;
}

function eyeHeightForPosture(
  posture: VenueSightlinePosture,
  criteria: ResolvedSightlineCriteria,
  overrideM?: number,
): number {
  if (overrideM !== undefined) return overrideM;
  if (posture === 'standing') return criteria.eyeHeightStandingM;
  if (posture === 'wheelchair') return criteria.eyeHeightWheelchairM;
  return criteria.eyeHeightSeatedM;
}

/** Computed default stage targets when no authored sightline targets are present (not persisted). */
export function defaultSightlineTargets(rig: RigConfig, stage?: NativeStage): VenueSightlineTarget[] {
  const deckY = stageSurfaceHeight(rig, 0, rig.stageDepth / 2 - 0.1);
  const centerY = stageSurfaceHeight(rig, 0, 0);
  const targets: VenueSightlineTarget[] = [
    {
      id: 'default-target:stage-lip',
      label: 'Stage lip (center)',
      kind: 'stage_lip',
      x: 0,
      y: Number(deckY.toFixed(3)),
      z: Number((rig.stageDepth / 2).toFixed(3)),
    },
    {
      id: 'default-target:performer',
      label: 'Center performer',
      kind: 'performer',
      x: 0,
      y: Number((centerY + 1.5).toFixed(3)),
      z: 0,
    },
  ];
  const mainWall = planWalls(rig, stage).find((w) => w.primary)?.frame;
  if (mainWall) {
    targets.push({
      id: 'default-target:led-center',
      label: mainWall.label || 'Main LED center',
      kind: 'led_center',
      x: Number(mainWall.x.toFixed(3)),
      y: Number(mainWall.y.toFixed(3)),
      z: Number(mainWall.z.toFixed(3)),
    });
  }
  return targets;
}

/** Create a persisted sightline target preset with a fresh canonical UUID. */
export function createSightlineTargetPreset(
  kind: VenueSightlineTargetKind,
  rig: RigConfig,
  stage: NativeStage | undefined,
  usedIds: ReadonlySet<string>,
): VenueSightlineTarget {
  const id = allocateVenueUuid(usedIds);
  const deckY = stageSurfaceHeight(rig, 0, rig.stageDepth / 2 - 0.1);
  const centerY = stageSurfaceHeight(rig, 0, 0);
  if (kind === 'stage_lip') {
    return { id, label: 'Stage lip', kind, x: 0, y: Number(deckY.toFixed(3)), z: Number((rig.stageDepth / 2).toFixed(3)) };
  }
  if (kind === 'performer') {
    return { id, label: 'Center performer', kind, x: 0, y: Number((centerY + 1.5).toFixed(3)), z: 0 };
  }
  if (kind === 'led_center') {
    const mainWall = planWalls(rig, stage).find((w) => w.primary)?.frame;
    if (mainWall) {
      return {
        id,
        label: 'Main LED center',
        kind,
        x: Number(mainWall.x.toFixed(3)),
        y: Number(mainWall.y.toFixed(3)),
        z: Number(mainWall.z.toFixed(3)),
      };
    }
    const stock = ledPlacement(rig);
    return {
      id,
      label: 'Main LED center',
      kind,
      x: Number(stock.x.toFixed(3)),
      y: Number((stock.height > 0 ? stock.y : centerY + 3.5).toFixed(3)),
      z: Number(stock.z.toFixed(3)),
    };
  }
  return { id, label: 'Custom target', kind: 'custom', x: 0, y: Number((centerY + 1.5).toFixed(3)), z: 0 };
}

/** Compute representative sample viewpoints on demand (not persisted). */
export function sampleRepresentativeViewpoints(
  rig: RigConfig,
  stage: NativeStage | undefined,
  criteria: ResolvedSightlineCriteria,
  resolvedBlocks: readonly ResolvedSeatingBlock[],
): ResolvedSightlineViewpoint[] {
  const out: ResolvedSightlineViewpoint[] = [];
  if (resolvedBlocks.length > 0) {
    const perBlockMax = Math.max(2, Math.floor(12 / resolvedBlocks.length));
    for (const block of resolvedBlocks) {
      const maxRow = block.seats.reduce((m, s) => Math.max(m, s.row), 1);
      const sampleRows = Array.from(new Set([1, Math.max(1, Math.ceil(maxRow / 2)), maxRow]));
      let addedForBlock = 0;
      for (const row of sampleRows) {
        if (addedForBlock >= perBlockMax) break;
        const rowSeats = block.seats.filter((s) => s.row === row);
        if (!rowSeats.length) continue;
        const midSeat = rowSeats[Math.floor(rowSeats.length / 2)];
        const eyeH = criteria.eyeHeightSeatedM;
        out.push({
          id: `sample:${block.id}:r${midSeat.row}:s${midSeat.seat}`,
          label: `${block.label} R${midSeat.row} S${midSeat.seat}`,
          authored: false,
          posture: 'seated',
          eye: { x: midSeat.worldX, y: midSeat.worldY + eyeH, z: midSeat.worldZ },
          floorY: midSeat.worldY,
          eyeHeightM: eyeH,
          facingYawDeg: block.yawDeg,
          selfBlockId: block.id,
          selfRow: midSeat.row,
          selfSeat: midSeat.seat,
        });
        addedForBlock++;
      }
      if (block.wheelchairSpots.length > 0 && out.length < 14) {
        const wc = block.wheelchairSpots[0];
        const midLx = (wc.localMinX + wc.localMaxX) * 0.5;
        const midLz = (wc.localMinZ + wc.localMaxZ) * 0.5;
        const wx = block.origin.x + midLx * block.cosYaw + midLz * block.sinYaw;
        const wz = block.origin.z - midLx * block.sinYaw + midLz * block.cosYaw;
        const eyeH = criteria.eyeHeightWheelchairM;
        out.push({
          id: `sample-wc:${wc.id}`,
          label: `${block.label} ${wc.label}`,
          authored: false,
          posture: 'wheelchair',
          eye: { x: wx, y: wc.worldY + eyeH, z: wz },
          floorY: wc.worldY,
          eyeHeightM: eyeH,
          facingYawDeg: block.yawDeg,
          selfBlockId: block.id,
          selfRow: wc.row,
        });
      }
    }
    if (out.length > 0) return out;
  }

  // Fallback for flat venues without authored seating blocks: representative FOH standing positions.
  const bounds = computeVenueBounds(rig);
  const az = bounds.audienceZone;
  const nearZ = az.minZ + Math.min(3, (az.maxZ - az.minZ) * 0.2);
  const midZ = (az.minZ + az.maxZ) * 0.5;
  const backZ = Math.max(midZ, az.maxZ - Math.min(2, (az.maxZ - az.minZ) * 0.15));
  const wingX = Math.min(Math.max(3, (az.maxX - az.minX) * 0.25), (az.maxX - az.minX) * 0.4);
  const eyeH = criteria.eyeHeightStandingM;
  const pts: Array<[string, string, number, number]> = [
    ['sample:front-center', 'Front Center (sample)', 0, nearZ],
    ['sample:mid-center', 'Mid FOH (sample)', 0, midZ],
    ['sample:back-center', 'Rear Center (sample)', 0, backZ],
    ['sample:mid-left', 'Mid Left (sample)', -wingX, midZ],
    ['sample:mid-right', 'Mid Right (sample)', wingX, midZ],
  ];
  return pts.map(([id, label, x, z]) => ({
    id,
    label,
    authored: false,
    posture: 'standing',
    eye: { x: Number(x.toFixed(3)), y: eyeH, z: Number(z.toFixed(3)) },
    floorY: 0,
    eyeHeightM: eyeH,
    facingYawDeg: 0,
  }));
}

/** Resolve authored viewpoints against current seating blocks (non-fatal dangling references). */
export function resolveSightlineViewpoints(
  authored: readonly VenueSightlineViewpoint[],
  rawBlocks: readonly VenueSeatingBlock[],
  resolvedBlocks: readonly ResolvedSeatingBlock[],
  criteria: ResolvedSightlineCriteria,
): { resolved: ResolvedSightlineViewpoint[]; unresolved: UnresolvedSightlineViewpoint[] } {
  const blockById = new Map<string, { raw: VenueSeatingBlock; resolved: ResolvedSeatingBlock }>();
  const wcById = new Map<string, { block: ResolvedSeatingBlock; spot: ResolvedSeatingBlock['wheelchairSpots'][number] }>();
  for (let i = 0; i < rawBlocks.length; i++) {
    const raw = rawBlocks[i];
    const res = resolvedBlocks[i];
    blockById.set(raw.id.toUpperCase(), { raw, resolved: res });
    for (const spot of res.wheelchairSpots) {
      wcById.set(spot.id.toUpperCase(), { block: res, spot });
    }
  }

  const resolved: ResolvedSightlineViewpoint[] = [];
  const unresolved: UnresolvedSightlineViewpoint[] = [];

  for (const vp of authored) {
    if (vp.position) {
      const eyeH = eyeHeightForPosture(vp.posture, criteria, vp.eyeHeightOverrideM);
      resolved.push({
        id: vp.id,
        label: vp.label,
        authored: true,
        posture: vp.posture,
        eye: { x: vp.position.x, y: vp.position.y + eyeH, z: vp.position.z },
        floorY: vp.position.y,
        eyeHeightM: eyeH,
        facingYawDeg: 0,
      });
      continue;
    }

    if (vp.wheelchairSpotId) {
      const match = wcById.get(vp.wheelchairSpotId.toUpperCase());
      if (!match) {
        unresolved.push({
          id: vp.id,
          label: vp.label,
          reason: 'Referenced wheelchair spot no longer exists.',
          source: vp,
        });
        continue;
      }
      const { block, spot } = match;
      const midLx = (spot.localMinX + spot.localMaxX) * 0.5;
      const midLz = (spot.localMinZ + spot.localMaxZ) * 0.5;
      const wx = block.origin.x + midLx * block.cosYaw + midLz * block.sinYaw;
      const wz = block.origin.z - midLx * block.sinYaw + midLz * block.cosYaw;
      const eyeH = eyeHeightForPosture('wheelchair', criteria, vp.eyeHeightOverrideM);
      resolved.push({
        id: vp.id,
        label: vp.label,
        authored: true,
        posture: 'wheelchair',
        eye: { x: wx, y: spot.worldY + eyeH, z: wz },
        floorY: spot.worldY,
        eyeHeightM: eyeH,
        facingYawDeg: block.yawDeg,
        selfBlockId: block.id,
        selfRow: spot.row,
      });
      continue;
    }

    if (vp.seatRef) {
      const entry = blockById.get(vp.seatRef.blockId.toUpperCase());
      if (!entry) {
        unresolved.push({
          id: vp.id,
          label: vp.label,
          reason: 'Referenced seating block no longer exists.',
          source: vp,
        });
        continue;
      }
      const { raw, resolved: block } = entry;
      if (vp.seatRef.row < 1 || vp.seatRef.row > raw.rows || vp.seatRef.seat < 1 || vp.seatRef.seat > raw.seatsPerRow) {
        unresolved.push({
          id: vp.id,
          label: vp.label,
          reason: `Row ${vp.seatRef.row} Seat ${vp.seatRef.seat} falls outside "${raw.label}" (${raw.rows}×${raw.seatsPerRow}).`,
          source: vp,
        });
        continue;
      }
      // Check if seat is now covered by a wheelchair spot (Opus Q1: resolve to wheelchair spot and note posture change).
      const wcCover = block.wheelchairSpots.find(
        (w) =>
          vp.seatRef!.row >= w.row &&
          vp.seatRef!.row < w.row + w.spanRows &&
          vp.seatRef!.seat >= w.seat &&
          vp.seatRef!.seat < w.seat + w.spanSeats,
      );
      if (wcCover) {
        const midLx = (wcCover.localMinX + wcCover.localMaxX) * 0.5;
        const midLz = (wcCover.localMinZ + wcCover.localMaxZ) * 0.5;
        const wx = block.origin.x + midLx * block.cosYaw + midLz * block.sinYaw;
        const wz = block.origin.z - midLx * block.sinYaw + midLz * block.cosYaw;
        const eyeH = eyeHeightForPosture('wheelchair', criteria, vp.eyeHeightOverrideM);
        resolved.push({
          id: vp.id,
          label: vp.label,
          authored: true,
          posture: 'wheelchair',
          eye: { x: wx, y: wcCover.worldY + eyeH, z: wz },
          floorY: wcCover.worldY,
          eyeHeightM: eyeH,
          facingYawDeg: block.yawDeg,
          postureChangedNote: `Seat now inside wheelchair spot "${wcCover.label}" (evaluated at wheelchair eye height).`,
          selfBlockId: block.id,
          selfRow: wcCover.row,
        });
        continue;
      }
      const seat = block.seats.find((s) => s.row === vp.seatRef!.row && s.seat === vp.seatRef!.seat);
      if (!seat) {
        unresolved.push({
          id: vp.id,
          label: vp.label,
          reason: `Row ${vp.seatRef.row} Seat ${vp.seatRef.seat} in "${raw.label}" was removed.`,
          source: vp,
        });
        continue;
      }
      const eyeH = eyeHeightForPosture(vp.posture, criteria, vp.eyeHeightOverrideM);
      resolved.push({
        id: vp.id,
        label: vp.label,
        authored: true,
        posture: vp.posture,
        eye: { x: seat.worldX, y: seat.worldY + eyeH, z: seat.worldZ },
        floorY: seat.worldY,
        eyeHeightM: eyeH,
        facingYawDeg: block.yawDeg,
        selfBlockId: block.id,
        selfRow: seat.row,
        selfSeat: seat.seat,
      });
    }
  }

  return { resolved, unresolved };
}

/** Ray-vs-AABB returning `[tEnter, tExit]` overlap along `(0, maxT)`, or `null`. */
function raySlabInterval(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  minX: number, maxX: number,
  minY: number, maxY: number,
  minZ: number, maxZ: number,
  maxT: number,
): [number, number] | null {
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
  if (!clip(ox, dx, minX, maxX) || !clip(oy, dy, minY, maxY) || !clip(oz, dz, minZ, maxZ)) return null;
  return [tMin, tMax];
}

/** Ray-vs-XZ rectangle returning `[tEnter, tExit]` overlap on `(minT, maxT)`, or `null`. */
function rayXzInterval(
  ox: number, oz: number,
  dx: number, dz: number,
  minX: number, maxX: number,
  minZ: number, maxZ: number,
  minT: number,
  maxT: number,
): [number, number] | null {
  let tMin = minT;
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
    return tMin <= tMax + 1e-6 && tMax > minT;
  };
  if (!clip(ox, dx, minX, maxX) || !clip(oz, dz, minZ, maxZ)) return null;
  return [tMin, tMax];
}

interface OrientedSlabOccluder {
  readonly label: string;
  /** Origin of slab local frame (world X, Z). */
  readonly ox: number;
  readonly oz: number;
  /** Unit axis along local X (width/length). */
  readonly ux: number;
  readonly uz: number;
  /** Unit axis along local Z (thickness/depth). */
  readonly nx: number;
  readonly nz: number;
  readonly minU: number;
  readonly maxU: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minW: number;
  readonly maxW: number;
  /** If true, ray grazing above `maxY` within `grazingMarginM` triggers grazing. */
  readonly checkTopGrazing?: boolean;
  /** Optional LED wall ID so `led_center` targets can skip self-occlusion. */
  readonly ledWallId?: string;
}

interface OrientedBoxOccluder {
  readonly label: string;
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
  readonly checkTopGrazing?: boolean;
  readonly ledWallId?: string;
}

function buildSightlineOccluders(
  sourceRig: RigConfig,
  stage: NativeStage | undefined,
  resolvedBlocks: readonly ResolvedSeatingBlock[],
): {
  slabs: OrientedSlabOccluder[];
  boxes: OrientedBoxOccluder[];
  aabb: Array<{ label: string; minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; checkTopGrazing?: boolean }>;
} {
  const { rig } = resolveStudioGeometry(sourceRig, stage?.layout);
  const slabs: OrientedSlabOccluder[] = [];
  const boxes: OrientedBoxOccluder[] = [];
  const aabb: Array<{ label: string; minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; checkTopGrazing?: boolean }> = [];

  // 1. Solid stage decks (floor y=0 to top height so low rays hit the front fascia)
  for (const p of getPlatforms(rig)) {
    if (p.height <= EPS) continue;
    aabb.push({
      label: `Stage deck: ${p.name}`,
      minX: p.x - p.width / 2,
      maxX: p.x + p.width / 2,
      minY: 0,
      maxY: p.height,
      minZ: p.z - p.depth / 2,
      maxZ: p.z + p.depth / 2,
      checkTopGrazing: true,
    });
  }

  // 2. Authored walls (with exact opening cutouts) & ceiling
  const shell = stage?.venue?.shell;
  if (shell?.walls?.length) {
    for (let i = 0; i < shell.walls.length; i++) {
      const wall = resolveVenueWall(shell.walls[i], i);
      for (const box of wall.solidBoxes) {
        slabs.push({
          label: `Wall: ${wall.label}`,
          ox: wall.x1,
          oz: wall.z1,
          ux: wall.ux,
          uz: wall.uz,
          nx: wall.nx,
          nz: wall.nz,
          minU: box.s0,
          maxU: box.s1,
          minY: box.y0,
          maxY: box.y1,
          minW: -wall.halfThickness,
          maxW: wall.halfThickness,
          checkTopGrazing: box.y1 < wall.baseY + wall.height - 0.05, // sills / low walls
        });
      }
    }
  }
  if (shell?.ceiling) {
    const c = shell.ceiling;
    aabb.push({
      label: 'Authored ceiling',
      minX: c.minX,
      maxX: c.maxX,
      minY: c.heightM - 0.04,
      maxY: c.heightM + 0.04,
      minZ: c.minZ,
      maxZ: c.maxZ,
    });
  } else if (!shell?.replaceProcedural) {
    const bounds = computeVenueBounds(rig);
    if (bounds.ceilingY !== null) {
      const h = bounds.ceilingY;
      aabb.push({
        label: 'Venue ceiling',
        minX: -bounds.halfWidth,
        maxX: bounds.halfWidth,
        minY: h - 0.04,
        maxY: h + 0.04,
        minZ: bounds.backZ,
        maxZ: bounds.rearZ,
      });
      // Procedural room envelope walls (Opus L4: aligns with SIGHTLINE_PROXY_DOCUMENTATION.walls)
      aabb.push(
        { label: 'Venue left wall', minX: -bounds.halfWidth - 0.25, maxX: -bounds.halfWidth, minY: 0, maxY: h, minZ: bounds.backZ, maxZ: bounds.rearZ },
        { label: 'Venue right wall', minX: bounds.halfWidth, maxX: bounds.halfWidth + 0.25, minY: 0, maxY: h, minZ: bounds.backZ, maxZ: bounds.rearZ },
        { label: 'Venue back wall', minX: -bounds.halfWidth, maxX: bounds.halfWidth, minY: 0, maxY: h, minZ: bounds.backZ - 0.25, maxZ: bounds.backZ },
        { label: 'Venue rear wall', minX: -bounds.halfWidth, maxX: bounds.halfWidth, minY: 0, maxY: h, minZ: bounds.rearZ, maxZ: bounds.rearZ + 0.25 },
      );
    }
  }

  // 3. Stock + authored LED walls & side wings (Opus M2: matches sceneRays.ts; skip matching wall for led_center self-hits)
  const rawMain = (stage?.walls ?? []).find((w) => w.id === 'main-led');
  const hasCustomMain = isCustomMainWall(rawMain);
  for (const { frame } of planWalls(rig, stage)) {
    if (frame.pitch || frame.roll) {
      const basis = resolveWallBasis(frame.yaw, frame.pitch ?? 0, frame.roll ?? 0);
      boxes.push({
        label: `LED wall: ${frame.label || frame.id}`,
        cx: frame.x,
        cy: frame.y,
        cz: frame.z,
        ux: basis.right.x,
        uy: basis.right.y,
        uz: basis.right.z,
        vx: basis.up.x,
        vy: basis.up.y,
        vz: basis.up.z,
        nx: basis.normal.x,
        ny: basis.normal.y,
        nz: basis.normal.z,
        halfU: frame.width / 2,
        halfV: frame.height / 2,
        halfW: 0.08,
        ledWallId: frame.id,
      });
    } else {
      const yawRad = (frame.yaw * Math.PI) / 180;
      const ux = Math.cos(yawRad);
      const uz = -Math.sin(yawRad);
      const nx = Math.sin(yawRad);
      const nz = Math.cos(yawRad);
      slabs.push({
        label: `LED wall: ${frame.label || frame.id}`,
        ox: frame.x,
        oz: frame.z,
        ux,
        uz,
        nx,
        nz,
        minU: -frame.width / 2,
        maxU: frame.width / 2,
        minY: frame.y - frame.height / 2,
        maxY: frame.y + frame.height / 2,
        minW: -0.08,
        maxW: 0.08,
        ledWallId: frame.id,
      });
    }
  }
  if (rig.ledWall.enabled && !hasCustomMain && rig.ledWall.sideWings) {
    for (const side of [-1, 1] as const) {
      const wingPose = stockWingPose(rig, side);
      if (!wingPose) continue;
      const ux = Math.cos(wingPose.yawRad);
      const uz = -Math.sin(wingPose.yawRad);
      const nx = Math.sin(wingPose.yawRad);
      const nz = Math.cos(wingPose.yawRad);
      slabs.push({
        label: `LED wall: ${wingPose.label}`,
        ox: wingPose.x,
        oz: wingPose.z,
        ux,
        uz,
        nx,
        nz,
        minU: -wingPose.width / 2,
        maxU: wingPose.width / 2,
        minY: wingPose.y - wingPose.height / 2,
        maxY: wingPose.y + wingPose.height / 2,
        minW: -0.08,
        maxW: 0.08,
        ledWallId: wingPose.id,
      });
    }
  }

  // 4. Solid seating risers from all blocks
  for (const block of resolvedBlocks) {
    const ux = block.cosYaw;
    const uz = -block.sinYaw;
    const nx = block.sinYaw;
    const nz = block.cosYaw;
    for (const tier of block.tiers) {
      if (tier.topY <= 1e-4) continue;
      slabs.push({
        label: `Seating riser: ${tier.label}`,
        ox: block.origin.x,
        oz: block.origin.z,
        ux,
        uz,
        nx,
        nz,
        minU: tier.minX,
        maxU: tier.maxX,
        minY: 0,
        maxY: tier.topY,
        minW: tier.minZ,
        maxW: tier.maxZ,
        checkTopGrazing: true,
      });
    }
  }

  // 5. Overhead truss pods (conservative proxy)
  for (const pod of rig.trussPods) {
    const depth = pod.shape === 'circle' ? pod.width : 0.45;
    const cosY = Math.cos(pod.rotationY);
    const sinY = Math.sin(pod.rotationY);
    slabs.push({
      label: `Truss: ${pod.name}`,
      ox: pod.x,
      oz: pod.z,
      ux: cosY,
      uz: -sinY,
      nx: sinY,
      nz: cosY,
      minU: -pod.width / 2,
      maxU: pod.width / 2,
      minY: pod.baseY - 0.35,
      maxY: pod.baseY + 0.35,
      minW: -depth / 2,
      maxW: depth / 2,
    });
  }

  // 6. Speaker hangs (conservative proxy)
  const { hangs } = effectiveHangs(rig, stage);
  for (let i = 0; i < hangs.length; i++) {
    const h = hangs[i];
    const hangHeight = Math.max(0.8, h.count * 0.36);
    aabb.push({
      label: `Speaker hang ${i + 1}`,
      minX: h.x - 0.5,
      maxX: h.x + 0.5,
      minY: Math.max(0, h.y - hangHeight),
      maxY: h.y,
      minZ: h.z - 0.4,
      maxZ: h.z + 0.4,
    });
  }

  // 7. Layout props (seated on stageSurfaceHeight!) & oriented custom GLB model bounding proxies (Opus M3)
  for (const prop of stage?.layout?.props ?? []) {
    const half = prop.type === 'inflatable' ? 0.55 : 0.5;
    const h = prop.height ?? 1.5;
    const baseY = stageSurfaceHeight(rig, prop.x, prop.z);
    aabb.push({
      label: `Prop: ${prop.type === 'inflatable' ? 'Inflatable' : 'Scenic'}`,
      minX: prop.x - half,
      maxX: prop.x + half,
      minY: baseY,
      maxY: baseY + h,
      minZ: prop.z - half,
      maxZ: prop.z + half,
      checkTopGrazing: true,
    });
  }
  for (const model of stage?.layout?.models ?? []) {
    const baseY = modelWorldY(rig, model);
    const s = model.scale;
    const minLx = model.bounds.min[0] * s;
    const maxLx = model.bounds.max[0] * s;
    const minLz = model.bounds.min[2] * s;
    const maxLz = model.bounds.max[2] * s;
    const h = Math.max(0.15, (model.bounds.max[1] - model.bounds.min[1]) * s);
    const axis = widthAxis(model.yaw);
    // modelPlanFootprint maps (lx, lz) -> (x + lx*axis.x - lz*axis.z, z + lx*axis.z + lz*axis.x)
    slabs.push({
      label: `3D model: ${model.name}`,
      ox: model.x,
      oz: model.z,
      ux: axis.x,
      uz: axis.z,
      nx: -axis.z,
      nz: axis.x,
      minU: Math.min(minLx, maxLx) - (maxLx - minLx < 0.3 ? 0.15 : 0),
      maxU: Math.max(minLx, maxLx) + (maxLx - minLx < 0.3 ? 0.15 : 0),
      minY: baseY,
      maxY: baseY + h,
      minW: Math.min(minLz, maxLz) - (maxLz - minLz < 0.3 ? 0.15 : 0),
      maxW: Math.max(minLz, maxLz) + (maxLz - minLz < 0.3 ? 0.15 : 0),
      checkTopGrazing: true,
    });
  }

  // 8. Sprint 60 authored drapes (ONLY inside sightlines — never in Measure/Preflight/Laser Safety!)
  for (const drape of stage?.venue?.drapes ?? []) {
    if (!drapeOccludesSightlines(drape.kind, drape.fabric, drape.occludesSightlines)) continue;
    const dx = drape.x2 - drape.x1;
    const dz = drape.z2 - drape.z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const ux = dx / len;
    const uz = dz / len;
    const nx = -uz;
    const nz = ux;
    const curve = drape.curveDepthM ?? 0;
    if (curve > 0.02) {
      const segs = 8;
      const midX = (drape.x1 + drape.x2) * 0.5 - nx * curve;
      const midZ = (drape.z1 + drape.z2) * 0.5 - nz * curve;
      const evalPt = (t: number) => {
        const mt = 1 - t;
        return {
          x: mt * mt * drape.x1 + 2 * mt * t * midX + t * t * drape.x2,
          z: mt * mt * drape.z1 + 2 * mt * t * midZ + t * t * drape.z2,
        };
      };
      for (let s = 0; s < segs; s++) {
        const p0 = evalPt(s / segs);
        const p1 = evalPt((s + 1) / segs);
        const sdx = p1.x - p0.x;
        const sdz = p1.z - p0.z;
        const slen = Math.hypot(sdx, sdz);
        if (slen < 1e-4) continue;
        const sux = sdx / slen;
        const suz = sdz / slen;
        slabs.push({
          label: `Drape: ${drape.label}`,
          ox: p0.x,
          oz: p0.z,
          ux: sux,
          uz: suz,
          nx: -suz,
          nz: sux,
          minU: 0,
          maxU: slen,
          minY: drape.bottomY,
          maxY: drape.bottomY + drape.heightM,
          minW: -0.05,
          maxW: 0.05,
        });
      }
    } else {
      slabs.push({
        label: `Drape: ${drape.label}`,
        ox: drape.x1,
        oz: drape.z1,
        ux,
        uz,
        nx,
        nz,
        minU: 0,
        maxU: len,
        minY: drape.bottomY,
        maxY: drape.bottomY + drape.heightM,
        minW: -0.05,
        maxW: 0.05,
      });
    }
  }

  return { slabs, boxes, aabb };
}

/** Evaluate all sightline rays for a rig and stage (pure, deterministic, shared by 2D plan and 3D overlay). */
export function evaluateVenueSightlines(rig: RigConfig, stage?: NativeStage): SightlineEvaluationReport {
  const cfg = stage?.venue?.sightlines;
  const units: VenueDisplayUnits = cfg?.units ?? 'm';
  const criteria = resolveSightlineCriteria(cfg?.criteria);
  const rawBlocks = stage?.venue?.seating?.blocks ?? [];
  const resolvedBlocks = rawBlocks.map((b) => resolveSeatingBlock(b));

  const authoredTargets = cfg?.targets ?? [];
  const usedDefaultTargets = authoredTargets.length === 0;
  const targets = usedDefaultTargets ? defaultSightlineTargets(rig, stage) : authoredTargets;

  const authoredViewpoints = cfg?.viewpoints ?? [];
  const usedSampledViewpoints = authoredViewpoints.length === 0;
  const { resolved: authoredResolved, unresolved: unresolvedViewpoints } = usedSampledViewpoints
    ? { resolved: [] as ResolvedSightlineViewpoint[], unresolved: [] as UnresolvedSightlineViewpoint[] }
    : resolveSightlineViewpoints(authoredViewpoints, rawBlocks, resolvedBlocks, criteria);
  const viewpoints = usedSampledViewpoints
    ? sampleRepresentativeViewpoints(rig, stage, criteria, resolvedBlocks)
    : authoredResolved;

  const occluders = buildSightlineOccluders(rig, stage, resolvedBlocks);
  const rays: SightlineRayResult[] = [];
  let clearCount = 0;
  let grazingCount = 0;
  let obstructedCount = 0;
  let angleWarningCount = 0;

  for (const vp of viewpoints) {
    const faceRad = (vp.facingYawDeg * Math.PI) / 180;
    // Viewer forward unit vector at yawDeg = 0 is (0, -1) toward stage (-Z).
    const fwdX = -Math.sin(faceRad);
    const fwdZ = -Math.cos(faceRad);

    for (const target of targets) {
      const targetKind: VenueSightlineTargetKind = target.kind ?? 'custom';
      const dxRaw = target.x - vp.eye.x;
      const dyRaw = target.y - vp.eye.y;
      const dzRaw = target.z - vp.eye.z;
      const dist = Math.hypot(dxRaw, dyRaw, dzRaw);
      if (dist < 0.05) {
        rays.push({
          id: `${vp.id}::${target.id}`,
          viewpointId: vp.id,
          viewpointLabel: vp.label,
          posture: vp.posture,
          targetId: target.id,
          targetLabel: target.label,
          targetKind,
          eye: vp.eye,
          target: { x: target.x, y: target.y, z: target.z },
          distanceM: dist,
          status: 'clear',
          reason: 'Clear (at target)',
          hitPoint: null,
          clearanceM: null,
          verticalAngleDeg: 0,
          horizontalAngleDeg: 0,
          angleWarnings: [],
        });
        clearCount++;
        continue;
      }

      const dx = dxRaw / dist;
      const dy = dyRaw / dist;
      const dz = dzRaw / dist;
      const rayLen = Math.max(0, dist - TARGET_SELF_CLEARANCE_M);

      // Compute viewing angles (separate planning flags)
      const horizDist = Math.hypot(dxRaw, dzRaw);
      const verticalAngleDeg = Number(((Math.atan2(dyRaw, Math.max(EPS, horizDist)) * 180) / Math.PI).toFixed(1));
      const horizDot = horizDist > EPS ? (dxRaw * fwdX + dzRaw * fwdZ) / horizDist : 1;
      const horizontalAngleDeg = Number(((Math.acos(Math.max(-1, Math.min(1, horizDot))) * 180) / Math.PI).toFixed(1));
      const angleWarnings: string[] = [];
      if (verticalAngleDeg > criteria.maxUpAngleDeg) {
        angleWarnings.push(`Upward angle ${verticalAngleDeg}° > ${criteria.maxUpAngleDeg}°`);
      }
      if (-verticalAngleDeg > criteria.maxDownAngleDeg) {
        angleWarnings.push(`Downward angle ${Math.abs(verticalAngleDeg)}° > ${criteria.maxDownAngleDeg}°`);
      }
      if (horizontalAngleDeg > criteria.maxHorizontalAngleDeg) {
        angleWarnings.push(`Off-axis angle ${horizontalAngleDeg}° > ${criteria.maxHorizontalAngleDeg}°`);
      }

      let bestHitT = Infinity;
      let bestHitReason = '';
      let minClearanceM: number | null = null as number | null;
      let minClearanceReason = '';

      const considerHardHit = (t: number, label: string) => {
        if (t > EPS && t < rayLen && t < bestHitT) {
          bestHitT = t;
          bestHitReason = label;
        }
      };
      const considerClearance = (c: number, label: string) => {
        if (minClearanceM === null || c < minClearanceM) {
          minClearanceM = c;
          minClearanceReason = label;
        }
      };

      // A. World AABB occluders (decks, ceiling, speaker hangs, props, custom GLB models)
      for (const box of occluders.aabb) {
        const hit = raySlabInterval(
          vp.eye.x, vp.eye.y, vp.eye.z, dx, dy, dz,
          box.minX, box.maxX, box.minY, box.maxY, box.minZ, box.maxZ,
          Math.min(rayLen, bestHitT),
        );
        if (hit) {
          considerHardHit(hit[0], box.label);
        } else if (box.checkTopGrazing && criteria.grazingMarginM > 0) {
          const xz = rayXzInterval(vp.eye.x, vp.eye.z, dx, dz, box.minX, box.maxX, box.minZ, box.maxZ, 0.08, rayLen);
          if (xz) {
            const yMin = Math.min(vp.eye.y + xz[0] * dy, vp.eye.y + xz[1] * dy);
            const c = yMin - box.maxY;
            if (c >= 0 && c < criteria.grazingMarginM) {
              considerClearance(c, `Grazing clearance (${formatSightlineDistance(c, units)} < ${formatSightlineDistance(criteria.grazingMarginM, units)}) over ${box.label}`);
            }
          }
        }
      }

      // B2. Full 3D oriented box occluders (pitched/rolled LED walls)
      for (const obb of occluders.boxes) {
        if (obb.ledWallId && targetKind === 'led_center') {
          const rx = target.x - obb.cx;
          const ry = target.y - obb.cy;
          const rz = target.z - obb.cz;
          const tu = rx * obb.ux + ry * obb.uy + rz * obb.uz;
          const tv = rx * obb.vx + ry * obb.vy + rz * obb.vz;
          const tw = rx * obb.nx + ry * obb.ny + rz * obb.nz;
          if (
            Math.abs(tu) <= obb.halfU + 0.15 &&
            Math.abs(tv) <= obb.halfV + 0.15 &&
            Math.abs(tw) <= 0.25
          ) {
            continue;
          }
        }
        const relX = vp.eye.x - obb.cx;
        const relY = vp.eye.y - obb.cy;
        const relZ = vp.eye.z - obb.cz;
        const ou = relX * obb.ux + relY * obb.uy + relZ * obb.uz;
        const ov = relX * obb.vx + relY * obb.vy + relZ * obb.vz;
        const ow = relX * obb.nx + relY * obb.ny + relZ * obb.nz;
        const du = dx * obb.ux + dy * obb.uy + dz * obb.uz;
        const dv = dx * obb.vx + dy * obb.vy + dz * obb.vz;
        const dw = dx * obb.nx + dy * obb.ny + dz * obb.nz;
        const hit = raySlabInterval(
          ou, ov, ow, du, dv, dw,
          -obb.halfU, obb.halfU, -obb.halfV, obb.halfV, -obb.halfW, obb.halfW,
          Math.min(rayLen, bestHitT),
        );
        if (hit) {
          considerHardHit(hit[0], obb.label);
        } else if (obb.checkTopGrazing && criteria.grazingMarginM > 0) {
          const halfX = Math.abs(obb.ux) * obb.halfU + Math.abs(obb.vx) * obb.halfV + Math.abs(obb.nx) * obb.halfW;
          const halfY = Math.abs(obb.uy) * obb.halfU + Math.abs(obb.vy) * obb.halfV + Math.abs(obb.ny) * obb.halfW;
          const halfZ = Math.abs(obb.uz) * obb.halfU + Math.abs(obb.vz) * obb.halfV + Math.abs(obb.nz) * obb.halfW;
          const xz = rayXzInterval(vp.eye.x, vp.eye.z, dx, dz, obb.cx - halfX, obb.cx + halfX, obb.cz - halfZ, obb.cz + halfZ, 0.08, rayLen);
          if (xz) {
            const yMin = Math.min(vp.eye.y + xz[0] * dy, vp.eye.y + xz[1] * dy);
            const c = yMin - (obb.cy + halfY);
            if (c >= 0 && c < criteria.grazingMarginM) {
              considerClearance(c, `Grazing clearance (${formatSightlineDistance(c, units)} < ${formatSightlineDistance(criteria.grazingMarginM, units)}) over ${obb.label}`);
            }
          }
        }
      }

      // B. Oriented slab occluders (walls w/ openings, LED walls, risers, truss pods, drapes)
      for (const slab of occluders.slabs) {
        // Never let LED wall self-block an led_center target placed on that wall
        if (slab.ledWallId && targetKind === 'led_center') {
          const rx = target.x - slab.ox;
          const rz = target.z - slab.oz;
          const tu = rx * slab.ux + rz * slab.uz;
          const tw = rx * slab.nx + rz * slab.nz;
          if (
            tu >= slab.minU - 0.15 && tu <= slab.maxU + 0.15 &&
            target.y >= slab.minY - 0.15 && target.y <= slab.maxY + 0.15 &&
            Math.abs(tw) <= 0.25
          ) {
            continue;
          }
        }
        const relX = vp.eye.x - slab.ox;
        const relZ = vp.eye.z - slab.oz;
        const ou = relX * slab.ux + relZ * slab.uz;
        const ow = relX * slab.nx + relZ * slab.nz;
        const du = dx * slab.ux + dz * slab.uz;
        const dw = dx * slab.nx + dz * slab.nz;
        const hit = raySlabInterval(
          ou, vp.eye.y, ow, du, dy, dw,
          slab.minU, slab.maxU, slab.minY, slab.maxY, slab.minW, slab.maxW,
          Math.min(rayLen, bestHitT),
        );
        if (hit) {
          considerHardHit(hit[0], slab.label);
        } else if (slab.checkTopGrazing && criteria.grazingMarginM > 0) {
          const xz = rayXzInterval(ou, ow, du, dw, slab.minU, slab.maxU, slab.minW, slab.maxW, 0.08, rayLen);
          if (xz) {
            const yMin = Math.min(vp.eye.y + xz[0] * dy, vp.eye.y + xz[1] * dy);
            const c = yMin - slab.maxY;
            if (c >= 0 && c < criteria.grazingMarginM) {
              considerClearance(c, `Grazing clearance (${formatSightlineDistance(c, units)} < ${formatSightlineDistance(criteria.grazingMarginM, units)}) over ${slab.label}`);
            }
          }
        }
      }

      // C. Seated spectator head-clearance bands across ALL seating blocks (continuous runs honouring aisles/removals/wheelchair)
      for (const block of resolvedBlocks) {
        const relX = vp.eye.x - block.origin.x;
        const relZ = vp.eye.z - block.origin.z;
        const lx = relX * block.cosYaw - relZ * block.sinYaw;
        const lz = relX * block.sinYaw + relZ * block.cosYaw;
        const ldx = dx * block.cosYaw - dz * block.sinYaw;
        const ldz = dx * block.sinYaw + dz * block.cosYaw;

        const b = block.localKeepoutBounds;
        if (!rayXzInterval(lx, lz, ldx, ldz, b.minX - 0.1, b.maxX + 0.1, b.minZ - 0.1, b.maxZ + 0.1, 0.05, rayLen)) {
          continue;
        }

        for (const run of block.seatRuns) {
          const headTopY = run.worldY + criteria.eyeHeightSeatedM + criteria.headAboveEyeM;
          const headMinZ = run.localCenterZ - 0.18;
          const headMaxZ = run.localCenterZ + 0.18;
          const subSpans: Array<[number, number]> = [];

          // Exclude only the viewer's own seat cell so the viewer never self-occludes.
          if (
            vp.selfBlockId === block.id &&
            vp.selfRow === run.row &&
            vp.selfSeat !== undefined &&
            vp.selfSeat >= run.startSeat &&
            vp.selfSeat <= run.endSeat
          ) {
            const pitch = (run.localMaxX - run.localMinX) / Math.max(1, run.seatCount);
            const selfOffset = vp.selfSeat - run.startSeat;
            const selfMinX = run.localMinX + selfOffset * pitch;
            const selfMaxX = selfMinX + pitch;
            if (selfMinX - run.localMinX > 0.05) subSpans.push([run.localMinX, selfMinX]);
            if (run.localMaxX - selfMaxX > 0.05) subSpans.push([selfMaxX, run.localMaxX]);
          } else {
            subSpans.push([run.localMinX, run.localMaxX]);
          }

          for (const [minU, maxU] of subSpans) {
            const xz = rayXzInterval(lx, lz, ldx, ldz, minU, maxU, headMinZ, headMaxZ, 0.08, Math.min(rayLen, bestHitT));
            if (!xz) continue;
            const y0 = vp.eye.y + xz[0] * dy;
            const y1 = vp.eye.y + xz[1] * dy;
            const minRayY = Math.min(y0, y1);
            const maxRayY = Math.max(y0, y1);
            // Ignore rays completely below the seat floor (already caught by riser if below tier top).
            if (maxRayY < run.worldY - EPS) continue;
            const clearance = minRayY - headTopY;
            if (clearance < 0) {
              const tHit = y0 < headTopY ? xz[0] : xz[1];
              considerHardHit(tHit, `Spectator head clearance: ${block.label} Row ${run.row}`);
            } else {
              considerClearance(
                clearance,
                `Grazing head clearance (${formatSightlineDistance(clearance, units)} < ${formatSightlineDistance(criteria.grazingMarginM, units)}): ${block.label} Row ${run.row}`,
              );
            }
          }
        }
      }

      // Classification order (Opus Q4): obstructed -> grazing -> clear
      let status: SightlineStatus;
      let reason: string;
      let hitPoint: Vec3Tuple | null = null;
      let clearanceM: number | null = minClearanceM === null ? null : Number(minClearanceM.toFixed(3));

      if (Number.isFinite(bestHitT)) {
        status = 'obstructed';
        reason = `Obstructed by ${bestHitReason}`;
        hitPoint = {
          x: Number((vp.eye.x + bestHitT * dx).toFixed(3)),
          y: Number((vp.eye.y + bestHitT * dy).toFixed(3)),
          z: Number((vp.eye.z + bestHitT * dz).toFixed(3)),
        };
        clearanceM = 0;
        obstructedCount++;
      } else if (minClearanceM !== null && minClearanceM < criteria.grazingMarginM) {
        status = 'grazing';
        reason = minClearanceReason;
        grazingCount++;
      } else {
        status = 'clear';
        reason = minClearanceM !== null
          ? `Clear (+${formatSightlineDistance(minClearanceM, units)} head/edge clearance)`
          : 'Clear';
        clearCount++;
      }
      if (angleWarnings.length > 0) angleWarningCount++;

      rays.push({
        id: `${vp.id}::${target.id}`,
        viewpointId: vp.id,
        viewpointLabel: vp.label,
        posture: vp.posture,
        targetId: target.id,
        targetLabel: target.label,
        targetKind,
        eye: vp.eye,
        target: { x: target.x, y: target.y, z: target.z },
        distanceM: Number(dist.toFixed(3)),
        status,
        reason,
        hitPoint,
        clearanceM,
        verticalAngleDeg,
        horizontalAngleDeg,
        angleWarnings,
      });
    }
  }

  return {
    units,
    criteria,
    planningNote: SIGHTLINE_PLANNING_NOTE,
    proxyDocumentation: SIGHTLINE_PROXY_DOCUMENTATION,
    usedDefaultTargets,
    usedSampledViewpoints,
    targets,
    viewpoints,
    unresolvedViewpoints,
    rays,
    summary: {
      total: rays.length,
      clear: clearCount,
      grazing: grazingCount,
      obstructed: obstructedCount,
      unresolved: unresolvedViewpoints.length,
      withAngleWarnings: angleWarningCount,
    },
  };
}

export interface SightlineLineBuffers {
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  readonly summary: SightlineSummary;
  readonly rays: ReadonlyArray<{
    readonly id: string;
    readonly status: SightlineStatus;
    readonly reason: string;
    readonly hitPoint: Vec3Tuple | null;
    readonly clearanceM: number | null;
  }>;
}

/** Build flat Float32 line-segment buffers (positions + RGB vertex colors) for lazy 3D MeasureOverlay3D rendering. */
export function buildSightlineLineBuffers(report: SightlineEvaluationReport): SightlineLineBuffers {
  const pos: number[] = [];
  const col: number[] = [];
  const seg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number) => {
    pos.push(ax, ay, az, bx, by, bz);
    col.push(r, g, b, r, g, b);
  };
  for (const ray of report.rays) {
    const [r, g, b] = ray.status === 'obstructed' ? [0.94, 0.27, 0.27] : ray.status === 'grazing' ? [0.96, 0.62, 0.04] : [0.13, 0.77, 0.37];
    const end = ray.hitPoint ?? ray.target;
    seg(ray.eye.x, ray.eye.y, ray.eye.z, end.x, end.y, end.z, r, g, b);
    if (ray.hitPoint) {
      const s = 0.22;
      const h = ray.hitPoint;
      seg(h.x - s, h.y - s, h.z, h.x + s, h.y + s, h.z, r, g, b);
      seg(h.x - s, h.y + s, h.z, h.x + s, h.y - s, h.z, r, g, b);
      seg(h.x, h.y, h.z - s, h.x, h.y, h.z + s, r, g, b);
    }
  }
  for (const t of report.targets) {
    const s = 0.18;
    seg(t.x - s, t.y, t.z, t.x + s, t.y, t.z, 0.22, 0.74, 0.97);
    seg(t.x, t.y - s, t.z, t.x, t.y + s, t.z, 0.22, 0.74, 0.97);
    seg(t.x, t.y, t.z - s, t.x, t.y, t.z + s, 0.22, 0.74, 0.97);
  }
  return {
    positions: new Float32Array(pos),
    colors: new Float32Array(col),
    summary: report.summary,
    rays: report.rays.map(({ id, status, reason, hitPoint, clearanceM }) => ({ id, status, reason, hitPoint, clearanceM })),
  };
}

/** Deterministic RFC 4180 UTF-8 BOM CSV export of evaluated sightlines with formula neutralization. */
export function sightlinesCsv(report: SightlineEvaluationReport, showName = 'StageForge'): string {
  const u = report.units;
  const distHeader = u === 'ft' ? 'Distance (ft)' : 'Distance (m)';
  const clearHeader = u === 'ft' ? 'Clearance (ft)' : 'Clearance (m)';
  const fmtVal = (m: number | null) =>
    m === null ? '' : Number((u === 'ft' ? m * FT_PER_M : m).toFixed(3));

  const rows: CsvValue[][] = [[
    'Show',
    'Viewpoint',
    'Posture',
    'Target',
    'Status',
    'Reason',
    distHeader,
    clearHeader,
    'Vertical Angle (deg)',
    'Horizontal Angle (deg)',
    'Angle Warnings',
    'Planning Note',
  ]];

  for (const ray of report.rays) {
    rows.push([
      showName,
      ray.viewpointLabel,
      ray.posture,
      ray.targetLabel,
      ray.status,
      ray.reason,
      fmtVal(ray.distanceM),
      fmtVal(ray.clearanceM),
      ray.verticalAngleDeg,
      ray.horizontalAngleDeg,
      ray.angleWarnings.join('; '),
      '',
    ]);
  }
  for (const unres of report.unresolvedViewpoints) {
    rows.push([
      showName,
      unres.label,
      unres.source.posture,
      '',
      'unresolved',
      unres.reason,
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
  }
  rows.push([
    showName,
    'SUMMARY',
    '',
    `${report.summary.total} rays (${report.summary.clear} clear, ${report.summary.grazing} grazing, ${report.summary.obstructed} obstructed, ${report.summary.unresolved} unresolved)`,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    report.planningNote,
  ]);

  return '\ufeff' + formatCsv(rows, { guardFreeText: true });
}
