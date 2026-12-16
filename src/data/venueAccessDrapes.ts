import type { PlanPoint, RigConfig, StagePlatform } from '../types/show';
import type {
  VenueArchitecture,
  VenueAccessEdge,
  VenueDrape,
  VenueDrapeFabric,
  VenueHandrails,
  VenueRamp,
  VenueStair,
} from '../types/venueTypes';
import type { NativeStage } from './showFile';
import { getPlatforms, stageSurfaceHeight } from './stageDesign';
import {
  DJ_BOOTH_DEPTH,
  DJ_BOOTH_HEIGHT,
  DJ_BOOTH_STRIP_DEPTH,
  DJ_BOOTH_STRIP_Z,
  DJ_BOOTH_WIDTH,
  DJ_BOOTH_Z,
  subwooferPositions,
} from './stageEquipment';
import { SPEAKER_PROFILES } from './speakerProfiles';
import { AUDIENCE_FRONT_RAILS, computeVenueBounds } from './venueBounds';
import {
  allocateVenueUuid,
  drapeOccludesSightlines,
  resolveDrapeFabric,
  resolveVenueWall,
} from './venueArchitecture';

const EPS = 1e-6;
export const DEFAULT_STAIR_MAX_RISER_M = 0.18;
export const DEFAULT_STAIR_TREAD_M = 0.28;
export const DEFAULT_RAMP_CURB_M = 0.075;
export const DEFAULT_RAMP_LANDING_M = 1.5;
export const MIN_USEFUL_CLEAR_WIDTH_M = 0.9;
export const APPROACH_DEPTH_M = 0.9;

export const ACCESS_PLANNING_NOTE =
  'Stair riser/tread geometry, ramp slope runs, landings, and clear-width competition checks are planning guidance for professional review — verify against venue standards and applicable building/accessibility codes.';

export const DRAPE_DEFAULT_COLORS: Readonly<Record<VenueDrapeFabric, string>> = Object.freeze({
  velvet: '#16161d',
  commando: '#121216',
  scrim_black: '#1a1c22',
  scrim_white: '#e6e8ee',
  scrim_silver: '#b8c0cc',
  cyclorama: '#dde2ec',
});

/** Oriented 2D rectangle on the XZ floor plan. */
export interface OrientedRect2D {
  readonly cx: number;
  readonly cz: number;
  /** Unit axis along local +U (width). */
  readonly ux: number;
  readonly uz: number;
  /** Unit axis along local +V (outward / depth). */
  readonly vx: number;
  readonly vz: number;
  readonly halfU: number;
  readonly halfV: number;
  /** Optional vertical band `[minY, maxY]` for 3D overlap filtering. */
  readonly minY: number;
  readonly maxY: number;
}

export function axisAlignedRectToOriented(
  left: number,
  right: number,
  back: number,
  front: number,
  minY = 0,
  maxY = 10,
): OrientedRect2D {
  return {
    cx: (left + right) * 0.5,
    cz: (back + front) * 0.5,
    ux: 1,
    uz: 0,
    vx: 0,
    vz: 1,
    halfU: Math.max(0, (right - left) * 0.5),
    halfV: Math.max(0, (front - back) * 0.5),
    minY,
    maxY,
  };
}

/** Exact 2D Separating Axis Theorem (SAT) overlap test for two oriented rectangles on XZ. */
export function orientedRectsOverlap(a: OrientedRect2D, b: OrientedRect2D, margin = 0): boolean {
  if (a.maxY <= b.minY + EPS || b.maxY <= a.minY + EPS) return false;
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  const axes: ReadonlyArray<readonly [number, number]> = [
    [a.ux, a.uz],
    [a.vx, a.vz],
    [b.ux, b.uz],
    [b.vx, b.vz],
  ];
  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0];
    const az = axes[i][1];
    const dist = Math.abs(dx * ax + dz * az);
    const ra =
      Math.abs(a.ux * ax + a.uz * az) * a.halfU +
      Math.abs(a.vx * ax + a.vz * az) * a.halfV;
    const rb =
      Math.abs(b.ux * ax + b.uz * az) * b.halfU +
      Math.abs(b.vx * ax + b.vz * az) * b.halfV;
    if (dist >= ra + rb + margin - EPS) return false;
  }
  return true;
}

/** Compute the 4 world XZ corners of an oriented rectangle in CCW plan order. */
export function orientedRectCorners(r: OrientedRect2D): PlanPoint[] {
  const signs: ReadonlyArray<readonly [number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  return signs.map(([su, sv]) => ({
    x: Number((r.cx + r.ux * su * r.halfU + r.vx * sv * r.halfV).toFixed(4)),
    z: Number((r.cz + r.uz * su * r.halfU + r.vz * sv * r.halfV).toFixed(4)),
  }));
}

/**
 * Compute how much of `target`'s width (along `target.u`) is consumed by an overlapping obstacle `obs`,
 * returning remaining clear width in metres.
 */
function clearWidthAfterObstacle(target: OrientedRect2D, obs: OrientedRect2D): number {
  if (!orientedRectsOverlap(target, obs)) return target.halfU * 2;
  const corners = orientedRectCorners(obs);
  let minU = Infinity;
  let maxU = -Infinity;
  for (const pt of corners) {
    const u = (pt.x - target.cx) * target.ux + (pt.z - target.cz) * target.uz;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
  }
  const c0 = Math.max(-target.halfU, minU);
  const c1 = Math.min(target.halfU, maxU);
  if (c1 <= c0 + EPS) return target.halfU * 2;
  const leftClear = Math.max(0, c0 - -target.halfU);
  const rightClear = Math.max(0, target.halfU - c1);
  return Number(Math.max(leftClear, rightClear).toFixed(3));
}

export interface ResolvedVenueStair {
  readonly id: string;
  readonly label: string;
  readonly source: VenueStair;
  readonly anchored: boolean;
  readonly deckId?: string;
  readonly edge?: VenueAccessEdge;
  readonly topY: number;
  readonly bottomY: number;
  readonly riseM: number;
  readonly risers: number;
  readonly actualRiserM: number;
  readonly treadDepthM: number;
  readonly runM: number;
  readonly widthM: number;
  readonly handrails: VenueHandrails;
  readonly topLandingM: number;
  /** World XZ center of the top stair nosing (`v = 0` in local frame). */
  readonly topX: number;
  readonly topZ: number;
  /** Unit vector pointing down the flight (`+V` in local frame). */
  readonly outX: number;
  readonly outZ: number;
  /** Unit vector along stair width (`+U` in local frame). */
  readonly alongX: number;
  readonly alongZ: number;
  /** Three.js Y-rotation mapping local `(0, +1)` to `(outX, outZ)`. */
  readonly yawRad: number;
  readonly footprint: OrientedRect2D;
  readonly approachBox: OrientedRect2D;
  readonly planCorners: readonly PlanPoint[];
  readonly topLandingCorners?: readonly PlanPoint[];
  readonly offEdgeM: number;
}

export interface RampSegment {
  readonly kind: 'slope' | 'landing';
  /** Distance from top edge (`v = 0`) down the ramp (`+V`). Top landings have `v0 < 0`. */
  readonly v0: number;
  readonly v1: number;
  readonly y0: number;
  readonly y1: number;
}

export interface ResolvedVenueRamp {
  readonly id: string;
  readonly label: string;
  readonly source: VenueRamp;
  readonly anchored: boolean;
  readonly deckId?: string;
  readonly edge?: VenueAccessEdge;
  readonly topY: number;
  readonly bottomY: number;
  readonly riseM: number;
  readonly slopeRatio: number;
  /** Total horizontal sloped run (`riseM * slopeRatio`, strictly excluding all landings). */
  readonly totalSlopeRunM: number;
  /** Total horizontal length including intermediate, bottom, and optional top landings. */
  readonly totalLengthM: number;
  /** Local V start of ramp (`-topLandingM` for free-standing ramps with a top landing, `0` otherwise). */
  readonly vStart: number;
  /** Local V end of ramp (downhill tip including bottom landing). */
  readonly vEnd: number;
  readonly widthM: number;
  readonly curbHeightM: number;
  readonly handrails: VenueHandrails;
  readonly segments: readonly RampSegment[];
  readonly topX: number;
  readonly topZ: number;
  readonly outX: number;
  readonly outZ: number;
  readonly alongX: number;
  readonly alongZ: number;
  readonly yawRad: number;
  readonly footprint: OrientedRect2D;
  readonly approachBox: OrientedRect2D;
  readonly planCorners: readonly PlanPoint[];
  readonly offEdgeM: number;
}

export interface UnresolvedVenueAccess {
  readonly kind: 'stair' | 'ramp';
  readonly id: string;
  readonly label: string;
  readonly reason: string;
  readonly deckId?: string;
}

export type AccessConflictCode =
  | 'OFF_EDGE'
  | 'BOOTH_COMPETITION'
  | 'SUB_COMPETITION'
  | 'AUDIENCE_RAIL_COMPETITION'
  | 'DECK_COLLISION'
  | 'WALL_COLLISION'
  | 'ACCESS_COMPETITION'
  | 'REDUCED_CLEAR_WIDTH'
  | 'DISCONNECTED_LANDING';

export interface AccessConflictWarning {
  readonly accessId: string;
  readonly accessKind: 'stair' | 'ramp';
  readonly label: string;
  readonly severity: 'warning' | 'caution';
  readonly code: AccessConflictCode;
  readonly message: string;
  readonly usefulClearWidthM?: number;
  readonly competitorLabel?: string;
}

export interface AuthoredGuardRailOpening {
  readonly alongX: boolean;
  readonly side: 1 | -1;
  readonly fixed: number;
  readonly start: number;
  readonly end: number;
  readonly top: number;
}

/** Lightweight reservations consumed by `layoutDeckAccess` & `buildDeckAccess` during drag (< 4 ms budget). */
export interface AuthoredAccessReservations {
  readonly replaceAutoAccess: boolean;
  readonly reservedBoxes: readonly OrientedRect2D[];
  readonly guardRailOpenings: readonly AuthoredGuardRailOpening[];
  readonly accessKey: string;
}

export interface ResolvedVenueDrape {
  readonly id: string;
  readonly label: string;
  readonly kind: VenueDrape['kind'];
  readonly fabric: VenueDrapeFabric;
  readonly color: string;
  readonly bottomY: number;
  readonly heightM: number;
  readonly fullness: number;
  readonly curveDepthM: number;
  readonly occludesSightlines: boolean;
  readonly lengthM: number;
  /** Ordered 2D plan polyline (2 points straight, 17 points curved). */
  readonly planPoints: readonly PlanPoint[];
  readonly source: VenueDrape;
}

export interface VenueAccessDrapesReport {
  readonly replaceAutoAccess: boolean;
  readonly stairs: readonly ResolvedVenueStair[];
  readonly ramps: readonly ResolvedVenueRamp[];
  readonly unresolved: readonly UnresolvedVenueAccess[];
  readonly conflicts: readonly AccessConflictWarning[];
  readonly drapes: readonly ResolvedVenueDrape[];
  readonly planningNote: string;
}

function deckEdgeFrame(
  deck: StagePlatform,
  edge: VenueAccessEdge,
  offsetAlongEdgeM: number,
  widthM: number,
): {
  topX: number;
  topZ: number;
  outX: number;
  outZ: number;
  alongX: number;
  alongZ: number;
  yawRad: number;
  offEdgeM: number;
  opening: AuthoredGuardRailOpening;
} {
  // Opus Q1 canonical edges: left = -X, right = +X, front = +Z, back = -Z.
  // Signed offsetAlongEdgeM: positive toward +X (front/back) or +Z (left/right).
  const halfSpan = (edge === 'front' || edge === 'back' ? deck.width : deck.depth) * 0.5;
  const lo = offsetAlongEdgeM - widthM * 0.5;
  const hi = offsetAlongEdgeM + widthM * 0.5;
  const overhangLo = Math.max(0, -halfSpan - lo);
  const overhangHi = Math.max(0, hi - halfSpan);
  const offEdgeM = Number(Math.max(overhangLo, overhangHi).toFixed(4));

  if (edge === 'front') {
    const fixed = deck.z + deck.depth * 0.5;
    const center = deck.x + offsetAlongEdgeM;
    return {
      topX: center,
      topZ: fixed,
      outX: 0,
      outZ: 1,
      alongX: 1,
      alongZ: 0,
      yawRad: 0,
      offEdgeM,
      opening: { alongX: true, side: 1, fixed, start: center - widthM * 0.5, end: center + widthM * 0.5, top: deck.height },
    };
  }
  if (edge === 'back') {
    const fixed = deck.z - deck.depth * 0.5;
    const center = deck.x + offsetAlongEdgeM;
    return {
      topX: center,
      topZ: fixed,
      outX: 0,
      outZ: -1,
      alongX: -1,
      alongZ: 0,
      yawRad: Math.PI,
      offEdgeM,
      opening: { alongX: true, side: -1, fixed, start: center - widthM * 0.5, end: center + widthM * 0.5, top: deck.height },
    };
  }
  if (edge === 'right') {
    const fixed = deck.x + deck.width * 0.5;
    const center = deck.z + offsetAlongEdgeM;
    return {
      topX: fixed,
      topZ: center,
      outX: 1,
      outZ: 0,
      alongX: 0,
      alongZ: -1,
      yawRad: Math.PI * 0.5,
      offEdgeM,
      opening: { alongX: false, side: 1, fixed, start: center - widthM * 0.5, end: center + widthM * 0.5, top: deck.height },
    };
  }
  // left = -X
  const fixed = deck.x - deck.width * 0.5;
  const center = deck.z + offsetAlongEdgeM;
  return {
    topX: fixed,
    topZ: center,
    outX: -1,
    outZ: 0,
    alongX: 0,
    alongZ: 1,
    yawRad: -Math.PI * 0.5,
    offEdgeM,
    opening: { alongX: false, side: -1, fixed, start: center - widthM * 0.5, end: center + widthM * 0.5, top: deck.height },
  };
}

function makeOrientedBand(
  topX: number,
  topZ: number,
  alongX: number,
  alongZ: number,
  outX: number,
  outZ: number,
  vStart: number,
  vEnd: number,
  widthM: number,
  minY: number,
  maxY: number,
): OrientedRect2D {
  const vMid = (vStart + vEnd) * 0.5;
  return {
    cx: topX + outX * vMid,
    cz: topZ + outZ * vMid,
    ux: alongX,
    uz: alongZ,
    vx: outX,
    vz: outZ,
    halfU: Math.max(0.01, widthM * 0.5),
    halfV: Math.max(0.01, Math.abs(vEnd - vStart) * 0.5),
    minY,
    maxY,
  };
}

function resolveSingleStair(
  stair: VenueStair,
  rig: RigConfig,
  platforms: readonly StagePlatform[],
  platformById: ReadonlyMap<string, StagePlatform>,
): { resolved?: ResolvedVenueStair; opening?: AuthoredGuardRailOpening; unresolved?: UnresolvedVenueAccess } {
  const maxRiserM = stair.maxRiserM ?? DEFAULT_STAIR_MAX_RISER_M;
  const treadDepthM = stair.treadDepthM ?? DEFAULT_STAIR_TREAD_M;
  const handrails: VenueHandrails = stair.handrails ?? 'both';

  if (stair.deckId !== undefined && stair.edge !== undefined) {
    const deck = platformById.get(stair.deckId);
    if (!deck) {
      return {
        unresolved: {
          kind: 'stair',
          id: stair.id,
          label: stair.label,
          deckId: stair.deckId,
          reason: `Referenced deck "${stair.deckId}" no longer exists.`,
        },
      };
    }
    const frame = deckEdgeFrame(deck, stair.edge, stair.offsetAlongEdgeM ?? 0, stair.widthM);
    // Probe lower walkable surface just past the deck edge; default to floor 0.
    const probeX = frame.topX + frame.outX * 0.25;
    const probeZ = frame.topZ + frame.outZ * 0.25;
    let bottomY = 0;
    for (const p of platforms) {
      if (p.id === deck.id) continue;
      if (
        p.height < deck.height - 0.1 + EPS &&
        probeX >= p.x - p.width * 0.5 - EPS &&
        probeX <= p.x + p.width * 0.5 + EPS &&
        probeZ >= p.z - p.depth * 0.5 - EPS &&
        probeZ <= p.z + p.depth * 0.5 + EPS
      ) {
        if (p.height > bottomY) bottomY = p.height;
      }
    }
    const riseM = deck.height - bottomY;
    if (riseM < 0.1 - EPS) {
      return {
        unresolved: {
          kind: 'stair',
          id: stair.id,
          label: stair.label,
          deckId: stair.deckId,
          reason: `Deck "${deck.name}" edge has insufficient vertical drop (${riseM.toFixed(2)} m) for stairs.`,
        },
      };
    }
    // Opus Q2: ceil(rise / maxRiser) so actual riser never exceeds maxRiserM.
    const risers = Math.max(2, Math.ceil((riseM - EPS) / maxRiserM));
    const actualRiserM = Number((riseM / risers).toFixed(4));
    const runM = Number(((risers - 1) * treadDepthM).toFixed(4));
    const footprint = makeOrientedBand(
      frame.topX, frame.topZ, frame.alongX, frame.alongZ, frame.outX, frame.outZ,
      0, runM, stair.widthM, bottomY, deck.height,
    );
    const approachBox = makeOrientedBand(
      frame.topX, frame.topZ, frame.alongX, frame.alongZ, frame.outX, frame.outZ,
      runM, runM + APPROACH_DEPTH_M, stair.widthM, bottomY, bottomY + 2.1,
    );
    return {
      resolved: {
        id: stair.id,
        label: stair.label,
        source: stair,
        anchored: true,
        deckId: stair.deckId,
        edge: stair.edge,
        topY: deck.height,
        bottomY,
        riseM: Number(riseM.toFixed(4)),
        risers,
        actualRiserM,
        treadDepthM,
        runM,
        widthM: stair.widthM,
        handrails,
        topLandingM: 0,
        topX: frame.topX,
        topZ: frame.topZ,
        outX: frame.outX,
        outZ: frame.outZ,
        alongX: frame.alongX,
        alongZ: frame.alongZ,
        yawRad: frame.yawRad,
        footprint,
        approachBox,
        planCorners: orientedRectCorners(footprint),
        offEdgeM: frame.offEdgeM,
      },
      opening: frame.opening,
    };
  }

  // Free-standing rotated stair: origin is bottom-end center (`v = runM`), descends along +out = (sin yaw, cos yaw).
  if (!stair.origin || stair.topY === undefined) {
    return {
      unresolved: {
        kind: 'stair',
        id: stair.id,
        label: stair.label,
        reason: 'Free-standing stair is missing origin or topY.',
      },
    };
  }
  const bottomY = stair.origin.y;
  const topY = stair.topY;
  const riseM = topY - bottomY;
  if (riseM < 0.1 - EPS) {
    return {
      unresolved: {
        kind: 'stair',
        id: stair.id,
        label: stair.label,
        reason: `Free-standing stair rise (${riseM.toFixed(2)} m) must be >= 0.10 m.`,
      },
    };
  }
  const risers = Math.max(2, Math.ceil((riseM - EPS) / maxRiserM));
  const actualRiserM = Number((riseM / risers).toFixed(4));
  const runM = Number(((risers - 1) * treadDepthM).toFixed(4));
  const topLandingM = stair.topLandingM ?? 0;
  const yawRad = ((stair.yawDeg ?? 0) * Math.PI) / 180;
  const outX = Math.sin(yawRad);
  const outZ = Math.cos(yawRad);
  const alongX = Math.cos(yawRad);
  const alongZ = -Math.sin(yawRad);
  // Top nosing is at origin - out * runM so bottom foot sits at origin.
  const topX = stair.origin.x - outX * runM;
  const topZ = stair.origin.z - outZ * runM;
  const flightBox = makeOrientedBand(
    topX, topZ, alongX, alongZ, outX, outZ,
    0, runM, stair.widthM, bottomY, topY,
  );
  const fullBox = makeOrientedBand(
    topX, topZ, alongX, alongZ, outX, outZ,
    -topLandingM, runM, stair.widthM, bottomY, topY,
  );
  const approachBox = makeOrientedBand(
    topX, topZ, alongX, alongZ, outX, outZ,
    runM, runM + APPROACH_DEPTH_M, stair.widthM, bottomY, bottomY + 2.1,
  );
  const topLandingCorners = topLandingM > EPS
    ? orientedRectCorners(makeOrientedBand(topX, topZ, alongX, alongZ, outX, outZ, -topLandingM, 0, stair.widthM, bottomY, topY))
    : undefined;
  // Touch rig in signature cleanly (unused for free-standing, keeps symmetric helper contract)
  void rig;
  return {
    resolved: {
      id: stair.id,
      label: stair.label,
      source: stair,
      anchored: false,
      topY,
      bottomY,
      riseM: Number(riseM.toFixed(4)),
      risers,
      actualRiserM,
      treadDepthM,
      runM,
      widthM: stair.widthM,
      handrails,
      topLandingM,
      topX,
      topZ,
      outX,
      outZ,
      alongX,
      alongZ,
      yawRad,
      footprint: fullBox,
      approachBox,
      planCorners: orientedRectCorners(flightBox),
      topLandingCorners,
      offEdgeM: 0,
    },
  };
}

function buildRampSegments(
  topY: number,
  bottomY: number,
  slopeRatio: number,
  maxRisePerRunM: number | undefined,
  intermediateLandingM: number | undefined,
  topLandingM: number,
  bottomLandingM: number,
): { segments: RampSegment[]; totalSlopeRunM: number; totalLengthM: number; vEnd: number } {
  const riseM = topY - bottomY;
  const totalSlopeRunM = Number((riseM * slopeRatio).toFixed(4));
  const flights = maxRisePerRunM && maxRisePerRunM > EPS
    ? Math.max(1, Math.ceil((riseM - EPS) / maxRisePerRunM))
    : 1;
  const risePerFlight = riseM / flights;
  const runPerFlight = totalSlopeRunM / flights;
  const midLandingLen = flights > 1 ? (intermediateLandingM ?? DEFAULT_RAMP_LANDING_M) : 0;

  const segments: RampSegment[] = [];
  if (topLandingM > EPS) {
    segments.push({ kind: 'landing', v0: -topLandingM, v1: 0, y0: topY, y1: topY });
  }
  let vCursor = 0;
  let yCursor = topY;
  for (let i = 0; i < flights; i++) {
    const nextY = i === flights - 1 ? bottomY : Number((yCursor - risePerFlight).toFixed(4));
    const nextV = Number((vCursor + runPerFlight).toFixed(4));
    segments.push({ kind: 'slope', v0: vCursor, v1: nextV, y0: yCursor, y1: nextY });
    vCursor = nextV;
    yCursor = nextY;
    if (i < flights - 1 && midLandingLen > EPS) {
      const landEnd = Number((vCursor + midLandingLen).toFixed(4));
      segments.push({ kind: 'landing', v0: vCursor, v1: landEnd, y0: yCursor, y1: yCursor });
      vCursor = landEnd;
    }
  }
  if (bottomLandingM > EPS) {
    const endV = Number((vCursor + bottomLandingM).toFixed(4));
    segments.push({ kind: 'landing', v0: vCursor, v1: endV, y0: bottomY, y1: bottomY });
    vCursor = endV;
  }
  const totalLengthM = Number((vCursor + topLandingM).toFixed(4));
  return { segments, totalSlopeRunM, totalLengthM, vEnd: vCursor };
}

function resolveSingleRamp(
  ramp: VenueRamp,
  platforms: readonly StagePlatform[],
  platformById: ReadonlyMap<string, StagePlatform>,
): { resolved?: ResolvedVenueRamp; opening?: AuthoredGuardRailOpening; unresolved?: UnresolvedVenueAccess } {
  const handrails: VenueHandrails = ramp.handrails ?? 'both';
  const curbHeightM = ramp.curbHeightM ?? DEFAULT_RAMP_CURB_M;
  const bottomLandingM = ramp.bottomLandingM ?? 0;

  if (ramp.deckId !== undefined && ramp.edge !== undefined) {
    const deck = platformById.get(ramp.deckId);
    if (!deck) {
      return {
        unresolved: {
          kind: 'ramp',
          id: ramp.id,
          label: ramp.label,
          deckId: ramp.deckId,
          reason: `Referenced deck "${ramp.deckId}" no longer exists.`,
        },
      };
    }
    const frame = deckEdgeFrame(deck, ramp.edge, ramp.offsetAlongEdgeM ?? 0, ramp.widthM);
    const probeX = frame.topX + frame.outX * 0.25;
    const probeZ = frame.topZ + frame.outZ * 0.25;
    let bottomY = 0;
    for (const p of platforms) {
      if (p.id === deck.id) continue;
      if (
        p.height < deck.height - 0.05 + EPS &&
        probeX >= p.x - p.width * 0.5 - EPS &&
        probeX <= p.x + p.width * 0.5 + EPS &&
        probeZ >= p.z - p.depth * 0.5 - EPS &&
        probeZ <= p.z + p.depth * 0.5 + EPS
      ) {
        if (p.height > bottomY) bottomY = p.height;
      }
    }
    const riseM = deck.height - bottomY;
    if (riseM < 0.05 - EPS) {
      return {
        unresolved: {
          kind: 'ramp',
          id: ramp.id,
          label: ramp.label,
          deckId: ramp.deckId,
          reason: `Deck "${deck.name}" edge has insufficient vertical drop (${riseM.toFixed(2)} m) for a ramp.`,
        },
      };
    }
    const { segments, totalSlopeRunM, totalLengthM, vEnd } = buildRampSegments(
      deck.height, bottomY, ramp.slopeRatio, ramp.maxRisePerRunM, ramp.intermediateLandingM, 0, bottomLandingM,
    );
    const footprint = makeOrientedBand(
      frame.topX, frame.topZ, frame.alongX, frame.alongZ, frame.outX, frame.outZ,
      0, vEnd, ramp.widthM, bottomY, deck.height,
    );
    const approachBox = makeOrientedBand(
      frame.topX, frame.topZ, frame.alongX, frame.alongZ, frame.outX, frame.outZ,
      vEnd, vEnd + APPROACH_DEPTH_M, ramp.widthM, bottomY, bottomY + 2.1,
    );
    return {
      resolved: {
        id: ramp.id,
        label: ramp.label,
        source: ramp,
        anchored: true,
        deckId: ramp.deckId,
        edge: ramp.edge,
        topY: deck.height,
        bottomY,
        riseM: Number(riseM.toFixed(4)),
        slopeRatio: ramp.slopeRatio,
        totalSlopeRunM,
        totalLengthM,
        vStart: 0,
        vEnd,
        widthM: ramp.widthM,
        curbHeightM,
        handrails,
        segments,
        topX: frame.topX,
        topZ: frame.topZ,
        outX: frame.outX,
        outZ: frame.outZ,
        alongX: frame.alongX,
        alongZ: frame.alongZ,
        yawRad: frame.yawRad,
        footprint,
        approachBox,
        planCorners: orientedRectCorners(footprint),
        offEdgeM: frame.offEdgeM,
      },
      opening: frame.opening,
    };
  }

  // Free-standing straight ramp: origin = bottom end of ramp (including bottom landing if authored).
  if (!ramp.origin || ramp.topY === undefined) {
    return {
      unresolved: {
        kind: 'ramp',
        id: ramp.id,
        label: ramp.label,
        reason: 'Free-standing ramp is missing origin or topY.',
      },
    };
  }
  const bottomY = ramp.origin.y;
  const topY = ramp.topY;
  const riseM = topY - bottomY;
  if (riseM < 0.05 - EPS) {
    return {
      unresolved: {
        kind: 'ramp',
        id: ramp.id,
        label: ramp.label,
        reason: `Free-standing ramp rise (${riseM.toFixed(2)} m) must be >= 0.05 m.`,
      },
    };
  }
  const topLandingM = ramp.topLandingM ?? 0;
  const { segments, totalSlopeRunM, totalLengthM, vEnd } = buildRampSegments(
    topY, bottomY, ramp.slopeRatio, ramp.maxRisePerRunM, ramp.intermediateLandingM, topLandingM, bottomLandingM,
  );
  const yawRad = ((ramp.yawDeg ?? 0) * Math.PI) / 180;
  const outX = Math.sin(yawRad);
  const outZ = Math.cos(yawRad);
  const alongX = Math.cos(yawRad);
  const alongZ = -Math.sin(yawRad);
  // Bottom end sits at origin -> top of slope (`v = 0`) is at origin - out * vEnd.
  const topX = ramp.origin.x - outX * vEnd;
  const topZ = ramp.origin.z - outZ * vEnd;
  const footprint = makeOrientedBand(
    topX, topZ, alongX, alongZ, outX, outZ,
    -topLandingM, vEnd, ramp.widthM, bottomY, topY,
  );
  const approachBox = makeOrientedBand(
    topX, topZ, alongX, alongZ, outX, outZ,
    vEnd, vEnd + APPROACH_DEPTH_M, ramp.widthM, bottomY, bottomY + 2.1,
  );
  return {
    resolved: {
      id: ramp.id,
      label: ramp.label,
      source: ramp,
      anchored: false,
      topY,
      bottomY,
      riseM: Number(riseM.toFixed(4)),
      slopeRatio: ramp.slopeRatio,
      totalSlopeRunM,
      totalLengthM,
      vStart: -topLandingM,
      vEnd,
      widthM: ramp.widthM,
      curbHeightM,
      handrails,
      segments,
      topX,
      topZ,
      outX,
      outZ,
      alongX,
      alongZ,
      yawRad,
      footprint,
      approachBox,
      planCorners: orientedRectCorners(footprint),
      offEdgeM: 0,
    },
  };
}

/**
 * Fast drag-path footprint reservations for `layoutDeckAccess` & `buildDeckAccess` (Opus Q2: < 4 ms even on
 * 40 platforms + 32 stairs + 16 ramps). Returns `undefined` immediately when no access is authored.
 */
export function buildAuthoredAccessReservations(
  rig: RigConfig,
  venue?: VenueArchitecture,
): AuthoredAccessReservations | undefined {
  if (!venue) return undefined;
  const hasStairs = (venue.stairs?.length ?? 0) > 0;
  const hasRamps = (venue.ramps?.length ?? 0) > 0;
  const replaceAutoAccess = venue.replaceAutoAccess === true;
  if (!replaceAutoAccess && !hasStairs && !hasRamps) return undefined;

  const platforms = getPlatforms(rig);
  const platformById = new Map<string, StagePlatform>();
  for (const p of platforms) platformById.set(p.id, p);

  const reservedBoxes: OrientedRect2D[] = [];
  const guardRailOpenings: AuthoredGuardRailOpening[] = [];
  const keyParts: string[] = [replaceAutoAccess ? 'R1' : 'R0'];

  for (const st of venue.stairs ?? []) {
    const out = resolveSingleStair(st, rig, platforms, platformById);
    if (out.resolved) {
      reservedBoxes.push(out.resolved.footprint, out.resolved.approachBox);
      if (out.opening) guardRailOpenings.push(out.opening);
      keyParts.push(`S:${st.id}:${out.resolved.topX.toFixed(2)},${out.resolved.topZ.toFixed(2)},${out.resolved.runM.toFixed(2)},${out.resolved.widthM.toFixed(2)},${out.resolved.topY.toFixed(2)}`);
    }
  }
  for (const rm of venue.ramps ?? []) {
    const out = resolveSingleRamp(rm, platforms, platformById);
    if (out.resolved) {
      reservedBoxes.push(out.resolved.footprint, out.resolved.approachBox);
      if (out.opening) guardRailOpenings.push(out.opening);
      keyParts.push(`M:${rm.id}:${out.resolved.topX.toFixed(2)},${out.resolved.topZ.toFixed(2)},${out.resolved.totalLengthM.toFixed(2)},${out.resolved.widthM.toFixed(2)},${out.resolved.topY.toFixed(2)}`);
    }
  }

  return {
    replaceAutoAccess,
    reservedBoxes,
    guardRailOpenings,
    accessKey: keyParts.join('|'),
  };
}

/** Resolve all authored drapes (chord + quadratic curve points + effective fabric & sightline occlusion). */
export function resolveVenueDrapes(venue?: VenueArchitecture): ResolvedVenueDrape[] {
  const drapes = venue?.drapes ?? [];
  if (!drapes.length) return [];
  const out: ResolvedVenueDrape[] = [];
  for (const d of drapes) {
    const dx = d.x2 - d.x1;
    const dz = d.z2 - d.z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const fabric = resolveDrapeFabric(d.kind, d.fabric);
    const color = d.color ?? DRAPE_DEFAULT_COLORS[fabric];
    const fullness = d.fullness ?? (fabric === 'velvet' || fabric === 'commando' ? 1.5 : 1.0);
    const curveDepthM = d.curveDepthM ?? 0;
    const occludes = drapeOccludesSightlines(d.kind, d.fabric, d.occludesSightlines);

    const planPoints: PlanPoint[] = [];
    if (curveDepthM > 0.02) {
      const ux = dx / len;
      const uz = dz / len;
      const nx = -uz;
      const nz = ux;
      const midX = (d.x1 + d.x2) * 0.5 - nx * curveDepthM;
      const midZ = (d.z1 + d.z2) * 0.5 - nz * curveDepthM;
      const segs = 16;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const mt = 1 - t;
        planPoints.push({
          x: Number((mt * mt * d.x1 + 2 * mt * t * midX + t * t * d.x2).toFixed(4)),
          z: Number((mt * mt * d.z1 + 2 * mt * t * midZ + t * t * d.z2).toFixed(4)),
        });
      }
    } else {
      planPoints.push({ x: d.x1, z: d.z1 }, { x: d.x2, z: d.z2 });
    }

    out.push({
      id: d.id,
      label: d.label,
      kind: d.kind,
      fabric,
      color,
      bottomY: d.bottomY,
      heightM: d.heightM,
      fullness,
      curveDepthM,
      occludesSightlines: occludes,
      lengthM: Number(len.toFixed(4)),
      planPoints,
      source: d,
    });
  }
  return out;
}

/**
 * Full commit-time evaluation of authored stairs, ramps, drapes, unresolved deck references,
 * and connected landing / approach / clear-width competition against stage hardware & adjoining access.
 */
export function evaluateVenueAccessAndDrapes(rig: RigConfig, stage?: NativeStage): VenueAccessDrapesReport {
  const venue = stage?.venue;
  const platforms = getPlatforms(rig);
  const platformById = new Map<string, StagePlatform>();
  for (const p of platforms) platformById.set(p.id, p);

  const stairs: ResolvedVenueStair[] = [];
  const ramps: ResolvedVenueRamp[] = [];
  const unresolved: UnresolvedVenueAccess[] = [];
  const conflicts: AccessConflictWarning[] = [];

  for (const st of venue?.stairs ?? []) {
    const out = resolveSingleStair(st, rig, platforms, platformById);
    if (out.resolved) stairs.push(out.resolved);
    else if (out.unresolved) unresolved.push(out.unresolved);
  }
  for (const rm of venue?.ramps ?? []) {
    const out = resolveSingleRamp(rm, platforms, platformById);
    if (out.resolved) ramps.push(out.resolved);
    else if (out.unresolved) unresolved.push(out.unresolved);
  }

  // Build hardware obstacles matching `layoutDeckAccess`
  const boothBox: OrientedRect2D | null = rig.audioRig?.djBooth
    ? (() => {
        const y = stageSurfaceHeight(rig, 0, DJ_BOOTH_Z);
        return axisAlignedRectToOriented(
          -DJ_BOOTH_WIDTH * 0.5,
          DJ_BOOTH_WIDTH * 0.5,
          DJ_BOOTH_Z - DJ_BOOTH_DEPTH * 0.5,
          DJ_BOOTH_Z + DJ_BOOTH_STRIP_Z + DJ_BOOTH_STRIP_DEPTH * 0.5,
          y,
          y + DJ_BOOTH_HEIGHT,
        );
      })()
    : null;

  const subBoxes: OrientedRect2D[] = [];
  if (rig.audioRig?.subWall) {
    const sub = SPEAKER_PROFILES[rig.audioRig.speakerProfile ?? 'touring'].sub;
    for (const { x, z, level } of subwooferPositions(rig)) {
      if (level === 0) {
        subBoxes.push(axisAlignedRectToOriented(
          x - sub.width * 0.5, x + sub.width * 0.5,
          z - sub.depth * 0.5, z + sub.depth * 0.5,
          0, sub.height,
        ));
      }
    }
  }

  const railBoxes: OrientedRect2D[] = [];
  if (rig.venue === 'arena' || rig.venue === 'warehouse' || rig.venue === 'festival') {
    const rail = AUDIENCE_FRONT_RAILS.concert;
    const halfWidth = rig.stageWidth * 0.5 + (rig.venue === 'warehouse' ? 1 : 3);
    const pitEdge = rig.stageDepth * 0.5 + rail.offset - rail.depth * 0.5;
    railBoxes.push(axisAlignedRectToOriented(-halfWidth, halfWidth, pitEdge, pitEdge + 20, 0, 2.2));
  } else if (rig.venue === 'theatre') {
    const { halfWidth, rearZ } = computeVenueBounds(rig);
    const rail = AUDIENCE_FRONT_RAILS.theatre;
    const pitEdge = rig.stageDepth * 0.5 + rail.offset - rail.depth * 0.5;
    railBoxes.push(axisAlignedRectToOriented(1 - halfWidth, halfWidth - 1, pitEdge, rearZ, 0, 2.2));
  }

  const wallBoxes: Array<{ label: string; box: OrientedRect2D }> = [];
  for (let i = 0; i < (venue?.shell?.walls?.length ?? 0); i++) {
    const w = resolveVenueWall(venue!.shell!.walls![i], i);
    for (const sb of w.solidBoxes) {
      const sMid = (sb.s0 + sb.s1) * 0.5;
      wallBoxes.push({
        label: w.label,
        box: {
          cx: w.x1 + w.ux * sMid,
          cz: w.z1 + w.uz * sMid,
          ux: w.ux,
          uz: w.uz,
          vx: w.nx,
          vz: w.nz,
          halfU: (sb.s1 - sb.s0) * 0.5,
          halfV: w.halfThickness,
          minY: sb.y0,
          maxY: sb.y1,
        },
      });
    }
  }

  type AccessItem = {
    kind: 'stair' | 'ramp';
    id: string;
    label: string;
    deckId?: string;
    widthM: number;
    bottomY: number;
    topY: number;
    offEdgeM: number;
    footprint: OrientedRect2D;
    approachBox: OrientedRect2D;
  };
  const allItems: AccessItem[] = [
    ...stairs.map((s) => ({
      kind: 'stair' as const,
      id: s.id,
      label: s.label,
      deckId: s.deckId,
      widthM: s.widthM,
      bottomY: s.bottomY,
      topY: s.topY,
      offEdgeM: s.offEdgeM,
      footprint: s.footprint,
      approachBox: s.approachBox,
    })),
    ...ramps.map((r) => ({
      kind: 'ramp' as const,
      id: r.id,
      label: r.label,
      deckId: r.deckId,
      widthM: r.widthM,
      bottomY: r.bottomY,
      topY: r.topY,
      offEdgeM: r.offEdgeM,
      footprint: r.footprint,
      approachBox: r.approachBox,
    })),
  ];

  for (let i = 0; i < allItems.length; i++) {
    const item = allItems[i];
    let worstClearWidth = item.widthM;
    let clearWidthCompetitor = '';

    // 1. Off-edge overhang (never silently clamped!)
    if (item.offEdgeM > 0.01) {
      conflicts.push({
        accessId: item.id,
        accessKind: item.kind,
        label: item.label,
        severity: 'warning',
        code: 'OFF_EDGE',
        message: `"${item.label}" extends ${item.offEdgeM.toFixed(2)} m past its host deck edge — adjust offset or width.`,
      });
    }

    // 2. DJ booth competition
    if (boothBox && (orientedRectsOverlap(item.footprint, boothBox) || orientedRectsOverlap(item.approachBox, boothBox))) {
      const cw = Math.min(clearWidthAfterObstacle(item.footprint, boothBox), clearWidthAfterObstacle(item.approachBox, boothBox));
      if (cw < worstClearWidth) {
        worstClearWidth = cw;
        clearWidthCompetitor = 'DJ booth';
      }
      conflicts.push({
        accessId: item.id,
        accessKind: item.kind,
        label: item.label,
        severity: 'warning',
        code: 'BOOTH_COMPETITION',
        usefulClearWidthM: cw,
        competitorLabel: 'DJ booth',
        message: `"${item.label}" competes with the DJ booth footprint (useful clear width ${cw.toFixed(2)} m).`,
      });
    }

    // 3. Sub wall competition
    for (const subBox of subBoxes) {
      if (orientedRectsOverlap(item.footprint, subBox) || orientedRectsOverlap(item.approachBox, subBox)) {
        const cw = Math.min(clearWidthAfterObstacle(item.footprint, subBox), clearWidthAfterObstacle(item.approachBox, subBox));
        if (cw < worstClearWidth) {
          worstClearWidth = cw;
          clearWidthCompetitor = 'Subwoofer array';
        }
        conflicts.push({
          accessId: item.id,
          accessKind: item.kind,
          label: item.label,
          severity: 'warning',
          code: 'SUB_COMPETITION',
          usefulClearWidthM: cw,
          competitorLabel: 'Subwoofer array',
          message: `"${item.label}" competes with the floor subwoofer array (useful clear width ${cw.toFixed(2)} m).`,
        });
        break;
      }
    }

    // 4. Audience front rail / pit competition (floor-level flights/landings)
    if (item.bottomY <= 0.05) {
      for (const railBox of railBoxes) {
        if (orientedRectsOverlap(item.footprint, railBox) || orientedRectsOverlap(item.approachBox, railBox)) {
          conflicts.push({
            accessId: item.id,
            accessKind: item.kind,
            label: item.label,
            severity: 'warning',
            code: 'AUDIENCE_RAIL_COMPETITION',
            competitorLabel: 'Audience front rail / pit',
            message: `"${item.label}" flight or landing intrudes into the audience barricade / pit clearance.`,
          });
          break;
        }
      }
    }

    // 5. Elevated deck collision (another platform higher than bottomY)
    for (const p of platforms) {
      if (p.id === item.deckId) continue;
      if (p.height <= item.bottomY + 0.05) continue;
      const pBox = axisAlignedRectToOriented(
        p.x - p.width * 0.5, p.x + p.width * 0.5,
        p.z - p.depth * 0.5, p.z + p.depth * 0.5,
        0, p.height,
      );
      if (orientedRectsOverlap(item.footprint, pBox) || orientedRectsOverlap(item.approachBox, pBox)) {
        conflicts.push({
          accessId: item.id,
          accessKind: item.kind,
          label: item.label,
          severity: 'warning',
          code: 'DECK_COLLISION',
          competitorLabel: p.name,
          message: `"${item.label}" flight or landing collides with elevated deck "${p.name}".`,
        });
        break;
      }
    }

    // 6. Authored venue wall collision
    for (const w of wallBoxes) {
      if (orientedRectsOverlap(item.footprint, w.box) || orientedRectsOverlap(item.approachBox, w.box)) {
        conflicts.push({
          accessId: item.id,
          accessKind: item.kind,
          label: item.label,
          severity: 'warning',
          code: 'WALL_COLLISION',
          competitorLabel: w.label,
          message: `"${item.label}" flight or landing intersects authored wall "${w.label}".`,
        });
        break;
      }
    }

    // 7. Adjoining stair/ramp competition (flight or shared approach/landing)
    for (let j = 0; j < allItems.length; j++) {
      if (i === j) continue;
      const other = allItems[j];
      const flightHit = orientedRectsOverlap(item.footprint, other.footprint);
      const approachHit =
        orientedRectsOverlap(item.approachBox, other.footprint) ||
        orientedRectsOverlap(item.approachBox, other.approachBox) ||
        orientedRectsOverlap(item.footprint, other.approachBox);
      if (flightHit || approachHit) {
        const cw = Math.min(
          clearWidthAfterObstacle(item.footprint, other.footprint),
          clearWidthAfterObstacle(item.approachBox, other.footprint),
          clearWidthAfterObstacle(item.approachBox, other.approachBox),
        );
        if (cw < worstClearWidth) {
          worstClearWidth = cw;
          clearWidthCompetitor = other.label;
        }
        conflicts.push({
          accessId: item.id,
          accessKind: item.kind,
          label: item.label,
          severity: 'warning',
          code: 'ACCESS_COMPETITION',
          usefulClearWidthM: cw,
          competitorLabel: other.label,
          message: `"${item.label}" competes with "${other.label}" for ${flightHit ? 'flight' : 'landing/approach'} space (useful clear width ${cw.toFixed(2)} m).`,
        });
      }
    }

    // 8. Clear width reduced below practical planning threshold
    if (worstClearWidth < MIN_USEFUL_CLEAR_WIDTH_M - EPS && worstClearWidth < item.widthM - EPS) {
      conflicts.push({
        accessId: item.id,
        accessKind: item.kind,
        label: item.label,
        severity: 'caution',
        code: 'REDUCED_CLEAR_WIDTH',
        usefulClearWidthM: worstClearWidth,
        competitorLabel: clearWidthCompetitor,
        message: `"${item.label}" useful clear width reduced to ${worstClearWidth.toFixed(2)} m (< ${MIN_USEFUL_CLEAR_WIDTH_M.toFixed(2)} m planning target) by ${clearWidthCompetitor}.`,
      });
    }
  }

  return {
    replaceAutoAccess: venue?.replaceAutoAccess === true,
    stairs,
    ramps,
    unresolved,
    conflicts,
    drapes: resolveVenueDrapes(venue),
    planningNote: ACCESS_PLANNING_NOTE,
  };
}

/** Starter factory for a deck-anchored stair on `main-deck` (or first platform). */
export function createDefaultVenueStair(
  rig: RigConfig,
  usedIds: ReadonlySet<string>,
  mode: 'deck' | 'free',
  existingCount = 0,
): VenueStair {
  const id = allocateVenueUuid(usedIds);
  if (mode === 'deck') {
    const platforms = getPlatforms(rig);
    const host = platforms[0];
    const edge: VenueAccessEdge = existingCount % 2 === 0 ? 'right' : 'left';
    return {
      id,
      label: `Stage stairs ${existingCount + 1}`,
      deckId: host?.id ?? 'main-deck',
      edge,
      offsetAlongEdgeM: 0,
      widthM: 1.4,
      maxRiserM: DEFAULT_STAIR_MAX_RISER_M,
      treadDepthM: DEFAULT_STAIR_TREAD_M,
      handrails: 'both',
    };
  }
  return {
    id,
    label: `Free stairs ${existingCount + 1}`,
    origin: { x: Number((rig.stageWidth * 0.5 + 3 + existingCount * 2).toFixed(2)), y: 0, z: 2 },
    yawDeg: 0,
    topY: Number(Math.max(0.8, rig.stageHeight).toFixed(2)),
    topLandingM: 1.2,
    widthM: 1.2,
    maxRiserM: DEFAULT_STAIR_MAX_RISER_M,
    treadDepthM: DEFAULT_STAIR_TREAD_M,
    handrails: 'both',
  };
}

/** Starter factory for a straight ramp (deck-anchored or free-standing). */
export function createDefaultVenueRamp(
  rig: RigConfig,
  usedIds: ReadonlySet<string>,
  mode: 'deck' | 'free',
  existingCount = 0,
): VenueRamp {
  const id = allocateVenueUuid(usedIds);
  if (mode === 'deck') {
    const platforms = getPlatforms(rig);
    const host = platforms[0];
    return {
      id,
      label: `Stage ramp ${existingCount + 1}`,
      deckId: host?.id ?? 'main-deck',
      edge: 'left',
      offsetAlongEdgeM: 0,
      widthM: 1.4,
      slopeRatio: 12,
      maxRisePerRunM: 0.75,
      intermediateLandingM: DEFAULT_RAMP_LANDING_M,
      bottomLandingM: DEFAULT_RAMP_LANDING_M,
      curbHeightM: DEFAULT_RAMP_CURB_M,
      handrails: 'both',
    };
  }
  return {
    id,
    label: `Free ramp ${existingCount + 1}`,
    origin: { x: Number((-rig.stageWidth * 0.5 - 3 - existingCount * 2).toFixed(2)), y: 0, z: 4 },
    yawDeg: 90,
    topY: Number(Math.max(0.6, rig.stageHeight).toFixed(2)),
    widthM: 1.4,
    slopeRatio: 12,
    maxRisePerRunM: 0.75,
    intermediateLandingM: DEFAULT_RAMP_LANDING_M,
    topLandingM: DEFAULT_RAMP_LANDING_M,
    bottomLandingM: DEFAULT_RAMP_LANDING_M,
    curbHeightM: DEFAULT_RAMP_CURB_M,
    handrails: 'both',
  };
}

/** Starter factory for an authored soft-goods drape (backdrop, leg, cyclorama, or scrim). */
export function createDefaultVenueDrape(
  rig: RigConfig,
  usedIds: ReadonlySet<string>,
  kind: VenueDrape['kind'],
  existingCount = 0,
): VenueDrape {
  const id = allocateVenueUuid(usedIds);
  const halfW = Math.min(12, Math.max(3, Number((rig.stageWidth * 0.45).toFixed(2))));
  const fabric = resolveDrapeFabric(kind);
  const backZ = Number((-rig.stageDepth * 0.5 + 0.6).toFixed(2));
  if (kind === 'leg') {
    const side = existingCount % 2 === 0 ? -1 : 1;
    const x1 = Number((side * (halfW - 0.5)).toFixed(2));
    const x2 = Number((side * (halfW + 1.5)).toFixed(2));
    return {
      id,
      label: `Stage leg ${existingCount + 1}`,
      kind: 'leg',
      x1,
      z1: 0,
      x2,
      z2: 0,
      bottomY: 0,
      heightM: Number(Math.min(10, Math.max(4, rig.stageHeight + 5.5)).toFixed(2)),
      fullness: 1.5,
      fabric,
      color: DRAPE_DEFAULT_COLORS[fabric],
    };
  }
  if (kind === 'cyclorama') {
    return {
      id,
      label: `Cyclorama ${existingCount + 1}`,
      kind: 'cyclorama',
      x1: -halfW,
      z1: backZ,
      x2: halfW,
      z2: backZ,
      bottomY: 0,
      heightM: Number(Math.min(12, Math.max(5, rig.stageHeight + 6)).toFixed(2)),
      fullness: 1.0,
      curveDepthM: Number(Math.min(2.0, halfW * 0.25).toFixed(2)),
      fabric: 'cyclorama',
      color: DRAPE_DEFAULT_COLORS.cyclorama,
    };
  }
  if (kind === 'scrim') {
    return {
      id,
      label: `Scrim ${existingCount + 1}`,
      kind: 'scrim',
      x1: -halfW,
      z1: Number((rig.stageDepth * 0.25).toFixed(2)),
      x2: halfW,
      z2: Number((rig.stageDepth * 0.25).toFixed(2)),
      bottomY: 0,
      heightM: Number(Math.min(10, Math.max(4, rig.stageHeight + 5.5)).toFixed(2)),
      fullness: 1.0,
      fabric: 'scrim_black',
      color: DRAPE_DEFAULT_COLORS.scrim_black,
    };
  }
  return {
    id,
    label: `${kind === 'border' ? 'Border' : kind === 'traveler' ? 'Traveler' : kind === 'masking' ? 'Masking drape' : 'Backdrop'} ${existingCount + 1}`,
    kind,
    x1: -halfW,
    z1: backZ,
    x2: halfW,
    z2: backZ,
    bottomY: kind === 'border' ? Number(Math.max(4, rig.stageHeight + 4.5).toFixed(2)) : 0,
    heightM: kind === 'border' ? 1.8 : Number(Math.min(12, Math.max(4.5, rig.stageHeight + 6)).toFixed(2)),
    fullness: 1.5,
    fabric,
    color: DRAPE_DEFAULT_COLORS[fabric],
  };
}
