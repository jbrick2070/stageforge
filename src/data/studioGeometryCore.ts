import type { NativeStage } from './showFile';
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

export function claimLayoutTrussPodId(ids: Set<string>, identity: string | number) {
  let id = `layout-truss-${identity}`;
  while (ids.has(id)) id += '-';
  ids.add(id);
  return id;
}

/** True when an authored main-led entry moves or resizes the rig's stock wall. */
export function isCustomMainWall(wall?: StageWall): boolean {
  return !!wall && wall.id === 'main-led' && (
    wall.x !== undefined || wall.y !== undefined || wall.z !== undefined ||
    wall.width !== undefined || wall.height !== undefined || wall.yaw !== undefined
  );
}

export interface WallFrame { id: string; label?: string; x: number; y: number; z: number; width: number; height: number; yaw: number }

/**
 * Resolve the physical frame of an authored wall. Secondary walls use the
 * v3 format defaults (0, 2, -2, 3 × 2 m). A partially specified main-led
 * inherits the remaining fields from the rig's stock LED placement.
 */
export function resolveWallFrame(rig: RigConfig, wall: StageWall): WallFrame {
  const primary = wall.id === 'main-led';
  const stock = primary ? ledPlacement(rig) : undefined;
  const sized = !!stock && stock.width > 0 && stock.height > 0;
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
