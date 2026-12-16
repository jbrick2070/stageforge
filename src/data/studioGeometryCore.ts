import type { NativeStage } from './showFile';
import type { StageAvConfig, WallSupportKind } from '../types/avTypes';
import type { VenueArchitecture } from '../types/venueTypes';
import type { PlanPoint, RigConfig, TrussPodConfig } from '../types/show';
import { GRID_HEIGHT, ledPlacement, type LedSurface } from './stageEquipment';

export type StageLayout = NonNullable<NativeStage['layout']>;
export type SpeakerHang = NonNullable<StageLayout['hangs']>[number];
export type LayoutProp = NonNullable<StageLayout['props']>[number];
export type StageWall = NativeStage['walls'][number];

/** Rendered walls clamp to these sizes (inherited from the retired native-v0.1.0 prototype, so its v3 files look the same). */
export const MAX_WALL_WIDTH = 40;
export const MAX_WALL_HEIGHT = 25;

const round3 = (n: number) => Number(n.toFixed(3));
const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min);
const z0 = (n: number) => (n === 0 ? 0 : n);

function sinCosDeg(deg: number): [number, number] {
  const norm = ((((deg % 360) + 360) % 360));
  if (norm === 0) return [0, 1];
  if (norm === 90) return [1, 0];
  if (norm === 180) return [0, -1];
  if (norm === 270) return [-1, 0];
  const rad = (deg * Math.PI) / 180;
  return [Math.sin(rad), Math.cos(rad)];
}

export interface WallBasisVec3 {
  x: number;
  y: number;
  z: number;
}

export interface WallBasis {
  right: WallBasisVec3;
  up: WallBasisVec3;
  normal: WallBasisVec3;
}

/**
 * Exact 3D wall orientation basis matching Three.js `Euler(pitch, yaw, roll, 'YXZ')` (`Ry · Rx · Rz`).
 * Zero pitch & zero roll keep the exact legacy yaw-only expressions for bit-identical authored v1–v29
 * wall outputs (separate from the intentional Sprint 61 `stockWingPose` alignment bugfix).
 */
export function resolveWallBasis(yawDeg: number, pitchDeg = 0, rollDeg = 0): WallBasis {
  if (!pitchDeg && !rollDeg) {
    const rad = (yawDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return {
      right: { x: c, y: 0, z: -s },
      up: { x: 0, y: 1, z: 0 },
      normal: { x: s, y: 0, z: c },
    };
  }
  const [sy, cy] = sinCosDeg(yawDeg);
  const [sp, cp] = sinCosDeg(pitchDeg);
  const [sr, cr] = sinCosDeg(rollDeg);
  return {
    right: {
      x: z0(cy * cr + sy * sp * sr),
      y: z0(cp * sr),
      z: z0(-sy * cr + cy * sp * sr),
    },
    up: {
      x: z0(-cy * sr + sy * sp * cr),
      y: z0(cp * cr),
      z: z0(sy * sr + cy * sp * cr),
    },
    normal: {
      x: z0(sy * cp),
      y: z0(-sp),
      z: z0(cy * cp),
    },
  };
}

/** World-space 4 corners (BL, BR, TR, TL) of a wall frame using its full 3D YXZ basis. */
export function wallWorldCorners(frame: WallFrame): [WallBasisVec3, WallBasisVec3, WallBasisVec3, WallBasisVec3] {
  const { right, up } = resolveWallBasis(frame.yaw, frame.pitch ?? 0, frame.roll ?? 0);
  const hw = frame.width * 0.5;
  const hh = frame.height * 0.5;
  const corner = (sx: number, sy: number): WallBasisVec3 => ({
    x: frame.x + right.x * (hw * sx) + up.x * (hh * sy),
    y: frame.y + right.y * (hw * sx) + up.y * (hh * sy),
    z: frame.z + right.z * (hw * sx) + up.z * (hh * sy),
  });
  return [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
}

/**
 * 2D plan outline (XZ) for a wall frame:
 * - Zero pitch & roll: exact legacy 2-point horizontal segment (byte-identical SVG/DXF).
 * - Pitched/rolled with non-degenerate plan footprint: 4-corner projected polygon (BL, BR, TR, TL).
 * - Vertical rolled wall (pitch = 0, roll != 0): extreme 2-point segment along the wall's plan line.
 */
export function wallPlanOutline(frame: WallFrame): { points: PlanPoint[]; closed: boolean } {
  if (!frame.pitch && !frame.roll) {
    const axis = widthAxis(frame.yaw);
    return {
      points: [
        { x: frame.x - axis.x * frame.width / 2, z: frame.z - axis.z * frame.width / 2 },
        { x: frame.x + axis.x * frame.width / 2, z: frame.z + axis.z * frame.width / 2 },
      ],
      closed: false,
    };
  }
  const corners = wallWorldCorners(frame).map((c) => ({ x: c.x, z: c.z }));
  let twiceArea = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    twiceArea += a.x * b.z - b.x * a.z;
  }
  if (Math.abs(twiceArea) * 0.5 > 1e-4) {
    return { points: corners, closed: true };
  }
  // Vertical rotated wall (zero plan area): return extreme endpoints along the yaw width axis.
  const axis = widthAxis(frame.yaw);
  let minProj = Infinity;
  let maxProj = -Infinity;
  for (const c of corners) {
    const proj = (c.x - frame.x) * axis.x + (c.z - frame.z) * axis.z;
    if (proj < minProj) minProj = proj;
    if (proj > maxProj) maxProj = proj;
  }
  return {
    points: [
      { x: frame.x + axis.x * minProj, z: frame.z + axis.z * minProj },
      { x: frame.x + axis.x * maxProj, z: frame.z + axis.z * maxProj },
    ],
    closed: false,
  };
}

export interface StockWingPose {
  id: 'wing-left' | 'wing-right';
  label: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  yawRad: number;
  yawDeg: number;
}

/**
 * Canonical stock IMAG wing pose shared by StageEngine, sceneRays, venueSightlines, neonFrame, and rigLoads.
 */
export function stockWingPose(rig: RigConfig, side: -1 | 1): StockWingPose | null {
  if (!rig.ledWall.enabled) return null;
  const stock = ledPlacement(rig);
  if (stock.wing.width <= 0 || stock.wing.height <= 0) return null;
  const yawRad = side * -0.32;
  return {
    id: side < 0 ? 'wing-left' : 'wing-right',
    label: side < 0 ? 'IMAG Wing L' : 'IMAG Wing R',
    x: stock.x + side * (stock.width / 2 + stock.wingGap + stock.wing.width / 2),
    y: stock.y,
    z: stock.z + 2.2,
    width: stock.wing.width,
    height: stock.wing.height,
    yawRad,
    yawDeg: (yawRad * 180) / Math.PI,
  };
}

/** Fast runtime check for whether `stage.av` holds any projectors, video mappings, or pixel maps. */
export function hasStageAvContent(av?: StageAvConfig): boolean {
  return Boolean(
    av &&
    ((av.projectors?.length ?? 0) > 0 || (av.videoMappings?.length ?? 0) > 0 || (av.pixelMaps?.length ?? 0) > 0),
  );
}

/** True when any wall carries v30 orientation (`pitch`/`roll`) or `support` metadata. */
export function hasV30WallFields(walls?: readonly StageWall[]): boolean {
  return Boolean(walls?.some(w =>
    (w.pitch !== undefined && Math.abs(w.pitch) > 1e-9) ||
    (w.roll !== undefined && Math.abs(w.roll) > 1e-9) ||
    w.support !== undefined,
  ));
}

/** True when `stage` holds any Show v30 AV / pitched-wall features. */
export function hasV30StageContent(stage?: NativeStage): boolean {
  return Boolean(stage && (hasV30WallFields(stage.walls) || hasStageAvContent(stage.av)));
}

/** True when `stage` holds any Show v31 AV live-capture placeholders or pixel maps. */
export function hasV31StageContent(stage?: NativeStage): boolean {
  const av = stage?.av;
  if (!av) return false;
  if ((av.pixelMaps?.length ?? 0) > 0) return true;
  return Boolean(av.videoMappings?.some((m) => m.livePlaceholder !== undefined));
}

export function claimLayoutTrussPodId(ids: Set<string>, identity: string | number) {
  let id = `layout-truss-${identity}`;
  while (ids.has(id)) id += '-';
  ids.add(id);
  return id;
}

/** True when an authored main-led entry moves, resizes, or tilts the rig's stock wall (never support-only). */
export function isCustomMainWall(wall?: StageWall): boolean {
  return !!wall && wall.id === 'main-led' && (
    wall.x !== undefined || wall.y !== undefined || wall.z !== undefined ||
    wall.width !== undefined || wall.height !== undefined || wall.yaw !== undefined ||
    (wall.pitch !== undefined && Math.abs(wall.pitch) > 1e-9) ||
    (wall.roll !== undefined && Math.abs(wall.roll) > 1e-9)
  );
}

export interface WallFrame {
  id: string;
  label?: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  yaw: number;
  pitch?: number;
  roll?: number;
  support?: WallSupportKind;
}

/**
 * Resolve the physical frame of an authored wall. Secondary walls use the
 * v3 format defaults (0, 2, -2, 3 × 2 m). A partially specified main-led
 * inherits the remaining fields from the rig's stock LED placement.
 * Zero `pitch`/`roll` are omitted so zero-pitch frames remain identical to v1–v29.
 */
export function resolveWallFrame(rig: RigConfig, wall: StageWall): WallFrame {
  const primary = wall.id === 'main-led';
  const stock = primary ? ledPlacement(rig) : undefined;
  const sized = !!stock && stock.width > 0 && stock.height > 0;
  const pitch = wall.pitch !== undefined && Math.abs(wall.pitch) > 1e-9 ? clamp(wall.pitch, -90, 90) : undefined;
  const roll = wall.roll !== undefined && Math.abs(wall.roll) > 1e-9 ? clamp(wall.roll, -180, 180) : undefined;
  return {
    id: wall.id,
    ...(wall.label ? { label: wall.label } : {}),
    x: wall.x ?? (stock ? stock.x : 0),
    y: wall.y ?? (sized ? stock!.y : 2),
    z: wall.z ?? (stock ? stock.z : -2),
    // Clamp so imported oversize walls render, plot and price alike.
    width: clamp(wall.width ?? (sized ? stock!.width : 3), 0.2, MAX_WALL_WIDTH),
    height: clamp(wall.height ?? (sized ? stock!.height : 2), 0.2, MAX_WALL_HEIGHT),
    yaw: wall.yaw ?? 0,
    ...(pitch !== undefined ? { pitch } : {}),
    ...(roll !== undefined ? { roll } : {}),
    ...(wall.support !== undefined ? { support: wall.support } : {}),
  };
}

/**
 * Pixel/cabinet surface for an authored wall. A custom main-led on a cabinet rig
 * keeps the authored size and counts the cabinets that cover it, so the shader
 * grid, the estimator and the inventory agree.
 */
export function authoredWallSurface(rig: RigConfig, frame: WallFrame): LedSurface & { cabinets: boolean } {
  const panel = frame.id === 'main-led' ? rig.ledWall.cabinets : undefined;
  if (panel) {
    const columns = Math.max(1, Math.round(frame.width * 1000 / panel.widthMm));
    const rows = Math.max(1, Math.round(frame.height * 1000 / panel.heightMm));
    return {
      width: frame.width, height: frame.height, columns, rows,
      pixelsWide: columns * panel.pixelsWide, pixelsHigh: rows * panel.pixelsHigh, cabinets: true,
    };
  }
  const aspect = frame.width / frame.height;
  return {
    width: frame.width, height: frame.height, columns: Math.max(1, Math.round(6 * aspect)), rows: 6,
    pixelsWide: 160 * aspect, pixelsHigh: 160, cabinets: false,
  };
}

/** Build default L/R speaker hangs matching StageEngine's stock flown arrays. */
export function defaultSpeakerHangs(rig: RigConfig): SpeakerHang[] {
  if (!rig.audioRig.lineArrays) return [];
  const roofY = GRID_HEIGHT[rig.venue];
  const y = round3(Math.min(roofY - 1.65, 11.65));
  const z = round3(rig.stageDepth / 2 - 0.4);
  const count = clamp(Math.round(rig.audioRig.boxesPerSide ?? 9), 1, 16);
  const halfX = round3(rig.stageWidth / 2 + 1.35);
  return [-1, 1].map(side => ({ x: side * halfX, y, z, yaw: 0, tilt: 0, count, splay: 4 }));
}

/** Unit vector of a yawed object's local +X (a wall's width) on the plan. */
export function widthAxis(yawDeg: number): PlanPoint {
  const rad = (yawDeg * Math.PI) / 180;
  return { x: Math.cos(rad), z: -Math.sin(rad) };
}

export interface PlanWall {
  wall: StageWall;
  frame: WallFrame;
  primary: boolean;
  /** main-led drawn from the rig's stock placement (no authored position or size). */
  stock: boolean;
}

/** Walls drawn on the plan: the rig's main LED wall (stock or custom) plus every secondary wall. */
export function planWalls(rig: RigConfig, stage?: NativeStage): PlanWall[] {
  const walls = stage?.walls ?? [];
  const main = walls.find(w => w.id === 'main-led') ?? { id: 'main-led' };
  const out: PlanWall[] = [];
  if (rig.ledWall.enabled || isCustomMainWall(main)) {
    out.push({ wall: main, frame: resolveWallFrame(rig, main), primary: true, stock: !isCustomMainWall(main) });
  }
  for (const wall of walls) {
    if (wall.id !== 'main-led') out.push({ wall, frame: resolveWallFrame(rig, wall), primary: false, stock: false });
  }
  return out;
}

/** Walls that replace or add physical screens: every secondary wall plus a custom main-led. */
export function authoredWallFrames(rig: RigConfig, stage?: NativeStage): WallFrame[] {
  return (stage?.walls ?? []).filter(w => w.id !== 'main-led' || isCustomMainWall(w)).map(w => resolveWallFrame(rig, w));
}

/** True only when `stage.venue` holds V4 physical shell or seating that enters `SceneRaySurfaces` (never V5 sightlines/drapes). */
export function hasVenueRayContent(v?: VenueArchitecture): boolean {
  return Boolean(
    v && (
      v.shell?.replaceProcedural || v.shell?.walls?.length || v.shell?.ceiling ||
      v.seating?.replaceProcedural || v.seating?.blocks?.length
    ),
  );
}

/** Fast runtime check for whether `stage.venue` holds any V4 or V5 authored venue content. */
export function hasVenueContent(v?: VenueArchitecture): boolean {
  const s = v?.sightlines;
  return Boolean(
    v && (
      v.shell?.replaceProcedural || v.shell?.walls?.length || v.shell?.ceiling ||
      v.seating?.replaceProcedural || v.seating?.blocks?.length ||
      v.replaceAutoAccess || v.stairs?.length || v.ramps?.length || v.drapes?.length ||
      (s && (s.units || s.targets?.length || s.viewpoints?.length || (s.criteria && Object.values(s.criteria).some(x => x !== undefined))))
    ),
  );
}

/** Resolve v3 overlays without changing the source rig or allocating new legacy rigs. */
export function resolveStudioGeometry(source: RigConfig, layout?: StageLayout) {
  const empty = layout?.replace === true;
  const hangs = layout?.hangs ?? (empty ? [] : undefined);
  const props = layout?.props ?? [];
  if (!empty && !layout?.trusses?.length && hangs === undefined) return { rig: source, hangs, props };
  const rig: RigConfig = empty ? {
    ...source, platforms: [], trussPods: [], floorFx: [], props: [],
    audioRig: { ...source.audioRig, subWall: false, djBooth: false, monitorCount: 0 },
  } : { ...source };
  if (hangs) rig.audioRig = { ...rig.audioRig, lineArrays: hangs.length > 0 };
  if (layout?.trusses?.length) {
    const ids = new Set(rig.trussPods.map(pod => pod.id));
    const added = layout.trusses.flatMap((span, index): TrussPodConfig[] => {
      const dx = span.endX - span.x, dz = span.endZ - span.z;
      const width = Math.hypot(dx, dz);
      if (width === 0) return [];
      const id = claimLayoutTrussPodId(ids, span.id ?? index + 1);
      return [{
        id, name: `Authored truss ${index + 1}`, shape: 'box', width,
        x: (span.x + span.endX) / 2, z: (span.z + span.endZ) / 2, rotationY: -Math.atan2(dz, dx),
        baseY: span.height, motorized: false, motorMinY: span.height, motorMaxY: span.height, fixtures: [],
      }];
    });
    rig.trussPods = [...rig.trussPods, ...added];
  }
  return { rig, hangs, props };
}
