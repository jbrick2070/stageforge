import type { NativeStage } from './showFile';
import type { StageAvConfig, WallSupportKind } from '../types/avTypes';
import type { VenueArchitecture, VenueSeating, VenueShell, VenueSightlines } from '../types/venueTypes';
import type { PlanPoint, RigConfig } from '../types/show';
import { GRID_HEIGHT, ledPlacement } from './stageEquipment';
import {
  claimLayoutTrussPodId,
  hasStageAvContent,
  isCustomMainWall,
  MAX_WALL_HEIGHT,
  MAX_WALL_WIDTH,
  resolveWallFrame,
  type SpeakerHang,
  type StageLayout,
  type StageWall,
  type WallFrame,
} from './studioGeometryCore';

export {
  authoredWallFrames,
  authoredWallSurface,
  defaultSpeakerHangs,
  hasStageAvContent,
  hasV30StageContent,
  hasV30WallFields,
  hasV31StageContent,
  hasVenueContent,
  hasVenueRayContent,
  isCustomMainWall,
  MAX_WALL_HEIGHT,
  MAX_WALL_WIDTH,
  planWalls,
  resolveStudioGeometry,
  resolveWallBasis,
  resolveWallFrame,
  stockWingPose,
  wallPlanOutline,
  wallWorldCorners,
  widthAxis,
  type LayoutProp,
  type PlanWall,
  type SpeakerHang,
  type StageWall,
  type StockWingPose,
  type WallBasis,
  type WallBasisVec3,
  type WallFrame,
} from './studioGeometryCore';

export function layoutObjects(layout?: StageLayout) {
  return [...(layout?.trusses ?? []), ...(layout?.hangs ?? []), ...(layout?.props ?? []), ...(layout?.models ?? [])];
}

export type SecondaryScreenEvent = NativeStage['screenEvents'][number];

function layoutIdAllocator(
  rig: RigConfig,
  objects: { id?: string }[],
  legacyUuids?: Readonly<Record<string, string>>,
) {
  const ids = new Set(objects.flatMap(item => item.id ? [item.id] : []));
  for (const group of [...rig.floorFx, ...rig.trussPods.flatMap(pod => pod.fixtures)]) {
    for (const unit of group.unitOverrides ?? []) if (unit.unitId) ids.add(unit.unitId.toUpperCase());
  }
  const uuidCounts = new Map<string, number>();
  for (const uuid of Object.values(legacyUuids ?? {})) uuidCounts.set(uuid, (uuidCounts.get(uuid) ?? 0) + 1);
  return (previous?: string) => {
    if (previous && uuidCounts.get(previous) === 1 && !ids.has(previous)) {
      ids.add(previous);
      return previous;
    }
    let id: string;
    do {
      id = crypto.randomUUID().toUpperCase();
    } while (ids.has(id) || uuidCounts.has(id));
    ids.add(id);
    return id;
  };
}

export function identifyStageLayout(
  stage: NativeStage | undefined,
  rig: RigConfig,
  legacyUuids?: Readonly<Record<string, string>>,
): NativeStage | undefined {
  const layout = stage?.layout;
  const objects = layoutObjects(layout);
  if (!layout || !objects.some(item => item.id === undefined)) return stage;

  const claimId = layoutIdAllocator(rig, objects, legacyUuids);
  const identify = <T extends { id?: string }>(item: T, key: string): T =>
    item.id !== undefined ? item : { ...item, id: claimId(legacyUuids?.[key]) };
  const podIds = new Set(layout.replace ? [] : rig.trussPods.map(pod => pod.id));
  const trusses = layout.trusses?.map((span, index) => {
    if (span.x === span.endX && span.z === span.endZ) return identify(span, '');
    const key = claimLayoutTrussPodId(podIds, span.id ?? index + 1);
    return identify(span, `truss:${key}`);
  });
  return { ...stage, layout: { ...layout,
    ...(trusses && { trusses }),
    ...(layout.hangs && { hangs: layout.hangs.map((hang, index) => identify(hang, `hang:${index}`)) }),
    ...(layout.props && { props: layout.props.map((prop, index) => identify(prop, `prop:${index}`)) }),
  } };
}

export const MAX_STAGE_WALLS = 8;
export const MAX_STAGE_HANGS = 128;
/** Maximum authored wall-cue timestamp (24 hours in ms). */
export const MAX_WALL_CUE_MS = 24 * 60 * 60 * 1000;

const round3 = (n: number) => Number(n.toFixed(3));
const clamp = (n: number, min: number, max: number) => Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;

const toRad = (degrees: number) => (degrees * Math.PI) / 180;

/** Unit vector a yawed front faces on the plan. */
export function facing(yawDeg: number): PlanPoint {
  return { x: Math.sin(toRad(yawDeg)), z: Math.cos(toRad(yawDeg)) };
}

export function ensureNativeStage(rig: RigConfig, stage?: NativeStage): NativeStage {
  if (stage) return structuredClone(stage);
  const walls: StageWall[] = rig.ledWall.enabled ? [{ id: 'main-led' }] : [];
  return { format: 'stageforge-native-stage', version: 1, walls, screenEvents: [] };
}

export function hasLayoutContent(layout?: StageLayout): boolean {
  return !!layout && (
    layout.replace === true ||
    layout.hangs !== undefined ||
    !!layout.trusses?.length ||
    !!layout.props?.length ||
    !!layout.models?.length
  );
}

export function hasVenueShellContent(shell?: VenueShell): boolean {
  return !!shell && (shell.replaceProcedural === true || (shell.walls?.length ?? 0) > 0 || shell.ceiling !== undefined);
}

export function hasVenueSeatingContent(seating?: VenueSeating): boolean {
  return !!seating && (seating.replaceProcedural === true || (seating.blocks?.length ?? 0) > 0);
}

export function hasVenueV5Content(v?: VenueArchitecture): boolean {
  const s = v?.sightlines;
  return Boolean(
    v && (
      v.replaceAutoAccess || v.stairs?.length || v.ramps?.length || v.drapes?.length ||
      s && (s.units || s.targets?.length || s.viewpoints?.length || (s.criteria && Object.values(s.criteria).some(x => x !== undefined)))
    ),
  );
}

export function pruneVenueArchitecture(v?: VenueArchitecture): VenueArchitecture | undefined {
  if (!v) return undefined;
  const out: VenueArchitecture = {};
  if (hasVenueShellContent(v.shell)) out.shell = v.shell;
  if (hasVenueSeatingContent(v.seating)) out.seating = v.seating;
  const s = v.sightlines;
  if (s) {
    const sl: VenueSightlines = {};
    if (s.units) sl.units = s.units;
    const ce = s.criteria ? Object.entries(s.criteria).filter(([, x]) => x !== undefined) : [];
    if (ce.length) sl.criteria = Object.fromEntries(ce);
    if (s.targets?.length) sl.targets = s.targets;
    if (s.viewpoints?.length) sl.viewpoints = s.viewpoints;
    if (Object.keys(sl).length) out.sightlines = sl;
  }
  if (v.replaceAutoAccess) out.replaceAutoAccess = true;
  if (v.stairs?.length) out.stairs = v.stairs;
  if (v.ramps?.length) out.ramps = v.ramps;
  if (v.drapes?.length) out.drapes = v.drapes;
  return Object.keys(out).length ? out : undefined;
}

export function pruneStageAv(av?: StageAvConfig): StageAvConfig | undefined {
  if (!av) return undefined;
  const out: StageAvConfig = {};
  if (av.projectors?.length) out.projectors = av.projectors;
  if (av.videoMappings?.length) out.videoMappings = av.videoMappings;
  if (av.pixelMaps?.length) out.pixelMaps = av.pixelMaps;
  return hasStageAvContent(out) ? out : undefined;
}

/** Strip explicit zero `pitch`/`roll` fields from authored walls so zero-pitch walls stay byte-identical to v1–v29. */
export function normalizeStageWallZeros(stage?: NativeStage): NativeStage | undefined {
  if (!stage) return undefined;
  const hasZero = stage.walls.some(
    (w) => (w.pitch !== undefined && Math.abs(w.pitch) <= 1e-9) || (w.roll !== undefined && Math.abs(w.roll) <= 1e-9),
  );
  if (!hasZero) return stage;
  return {
    ...stage,
    walls: stage.walls.map((w) => {
      const dropPitch = w.pitch !== undefined && Math.abs(w.pitch) <= 1e-9;
      const dropRoll = w.roll !== undefined && Math.abs(w.roll) <= 1e-9;
      if (!dropPitch && !dropRoll) return w;
      const copy = { ...w };
      if (dropPitch) delete copy.pitch;
      if (dropRoll) delete copy.roll;
      return copy;
    }),
  };
}

/** Drop an empty stage wrapper so plain v1/v2 rigs stay minimal on export. */
export function pruneNativeStage(stage?: NativeStage): NativeStage | undefined {
  if (!stage) return undefined;
  const venue = pruneVenueArchitecture(stage.venue);
  const av = pruneStageAv(stage.av);
  let next = stage;
  if (venue !== stage.venue) {
    next = venue ? { ...next, venue } : (({ venue: _drop, ...rest }) => rest)(next);
  }
  if (av !== stage.av) {
    next = av ? { ...next, av } : (({ av: _drop, ...rest }) => rest)(next);
  }
  const hasSecondaryWalls = next.walls.some(wall => wall.id !== 'main-led');
  const mainWall = next.walls.find(wall => wall.id === 'main-led');
  const hasCustomMain = isCustomMainWall(mainWall) || mainWall?.label !== undefined || mainWall?.support !== undefined;
  const hasLayout = hasLayoutContent(next.layout);
  if (!hasSecondaryWalls && !hasCustomMain && !next.screenEvents.length && !hasLayout && !next.organization && !venue && !av) return undefined;
  return next;
}

export function setAuthoredHangs(
  rig: RigConfig, stage: NativeStage | undefined, hangs: SpeakerHang[] | undefined,
  legacyUuids?: Readonly<Record<string, string>>,
): NativeStage | undefined {
  const next = ensureNativeStage(rig, stage);
  const layout: StageLayout = { ...next.layout };
  let claimId: ReturnType<typeof layoutIdAllocator> | undefined;
  if (hangs === undefined) delete layout.hangs;
  else layout.hangs = hangs.slice(0, MAX_STAGE_HANGS).map(h => ({
    id: h.id ?? (claimId ??= layoutIdAllocator(rig, [...layoutObjects(next.layout), ...hangs], legacyUuids))(),
    x: round3(clamp(h.x, -10000, 10000)),
    y: round3(clamp(h.y, -10000, 10000)),
    z: round3(clamp(h.z, -10000, 10000)),
    yaw: round3(clamp(h.yaw, -360, 360)),
    tilt: round3(clamp(h.tilt, -360, 360)),
    count: clamp(Math.round(h.count), 1, 16),
    splay: round3(clamp(h.splay, -360, 360)),
  }));
  if (hasLayoutContent(layout)) next.layout = layout;
  else delete next.layout;
  return pruneNativeStage(next);
}

export function createSecondaryWall(
  rig: RigConfig,
  stage?: NativeStage,
  reservedWallIds?: ReadonlySet<string>,
): StageWall {
  const existing = new Set((stage?.walls ?? []).map(w => w.id));
  if (reservedWallIds) {
    for (const id of reservedWallIds) existing.add(id);
  }
  let id = 'side-led';
  let n = 2;
  while (existing.has(id)) id = `wall-${n++}`;
  const secondaryCount = (stage?.walls ?? []).filter(w => w.id !== 'main-led').length;
  const side = secondaryCount % 2 === 0 ? 1 : -1;
  const wall = ledPlacement(rig);
  const x = round3(side * Math.max(wall.width / 2 + 1.4, rig.stageWidth / 2 + 0.25));
  const y = round3(Math.min(GRID_HEIGHT[rig.venue] - 1.3, Math.max(1.8, wall.y)));
  const z = round3(wall.z + 0.9);
  const label = side > 0 ? (secondaryCount === 0 ? 'Stage right' : `Stage right ${Math.floor(secondaryCount / 2) + 1}`)
    : (secondaryCount === 1 ? 'Stage left' : `Stage left ${Math.floor(secondaryCount / 2) + 1}`);
  return { id, label, x, y, z, width: 1.5, height: 2.05, yaw: side * -18 };
}

function cleanWallSupport(support?: WallSupportKind): WallSupportKind | undefined {
  return support === 'floor-supported' || support === 'flown' || support === 'unknown' ? support : undefined;
}

export function upsertStageWall(rig: RigConfig, stage: NativeStage | undefined, wall: StageWall): NativeStage {
  const next = ensureNativeStage(rig, stage);
  const cleanPitch = wall.pitch !== undefined ? round3(clamp(wall.pitch, -90, 90)) : undefined;
  const cleanRoll = wall.roll !== undefined ? round3(clamp(wall.roll, -180, 180)) : undefined;
  const support = cleanWallSupport(wall.support);
  const clean: StageWall = {
    id: wall.id.trim(),
    ...(wall.label?.trim() ? { label: wall.label.trim() } : {}),
    ...(wall.x !== undefined ? { x: round3(clamp(wall.x, -10000, 10000)) } : {}),
    ...(wall.y !== undefined ? { y: round3(clamp(wall.y, -10000, 10000)) } : {}),
    ...(wall.z !== undefined ? { z: round3(clamp(wall.z, -10000, 10000)) } : {}),
    ...(wall.width !== undefined ? { width: round3(clamp(wall.width, 0.2, MAX_WALL_WIDTH)) } : {}),
    ...(wall.height !== undefined ? { height: round3(clamp(wall.height, 0.2, MAX_WALL_HEIGHT)) } : {}),
    ...(wall.yaw !== undefined ? { yaw: round3(clamp(wall.yaw, -360, 360)) } : {}),
    ...(cleanPitch !== undefined && cleanPitch !== 0 ? { pitch: cleanPitch } : {}),
    ...(cleanRoll !== undefined && cleanRoll !== 0 ? { roll: cleanRoll } : {}),
    ...(support !== undefined ? { support } : {}),
  };
  const index = next.walls.findIndex(w => w.id === clean.id);
  if (index >= 0) next.walls[index] = clean;
  else if (next.walls.length < MAX_STAGE_WALLS) next.walls.push(clean);
  return next;
}

export function removeStageWall(rig: RigConfig, stage: NativeStage | undefined, wallId: string): NativeStage | undefined {
  if (!stage || wallId === 'main-led') return stage;
  const next = ensureNativeStage(rig, stage);
  next.walls = next.walls.filter(w => w.id !== wallId);
  next.screenEvents = next.screenEvents.filter(e => e.target !== wallId);
  if (next.av) {
    const projectors = next.av.projectors?.map((p) =>
      p.targetWallId === wallId ? (({ targetWallId: _drop, ...rest }) => rest)(p) : p,
    );
    const videoMappings = next.av.videoMappings?.map((m) => ({
      ...m,
      receivers: m.receivers.filter((r) => r.wallId !== wallId),
    }));
    const prunedAv = pruneStageAv({
      ...next.av,
      ...(projectors ? { projectors } : {}),
      ...(videoMappings ? { videoMappings } : {}),
    });
    if (prunedAv) next.av = prunedAv;
    else delete next.av;
  }
  return pruneNativeStage(next);
}

export function upsertSecondaryScreenEvent(rig: RigConfig, stage: NativeStage | undefined, event: SecondaryScreenEvent): NativeStage {
  const next = ensureNativeStage(rig, stage);
  const validTarget =
    (event.target !== 'main-led' && next.walls.some(w => w.id === event.target)) ||
    (next.av?.videoMappings?.some(m => m.id === event.target) ?? false);
  if (!validTarget || !Number.isFinite(event.atMs)) return next;
  const atMs = Math.max(0, Math.min(MAX_WALL_CUE_MS, Math.round(event.atMs)));
  const name = event.name.split(/[\\/]/).pop()!.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 512);
  if (event.kind !== 'none' && !name) return next;
  const safeOffset = Number.isFinite(event.offsetSeconds) ? Math.max(0, Math.min(MAX_WALL_CUE_MS / 1000, event.offsetSeconds!)) : 0;
  const clean: SecondaryScreenEvent = event.kind === 'none'
    ? { atMs, target: event.target, kind: 'none', name: '', playing: false }
    : {
      atMs,
      target: event.target,
      kind: event.kind,
      name,
      playing: event.kind === 'video' ? !!event.playing : false,
      ...(event.kind === 'video' ? { offsetSeconds: round3(safeOffset) } : {}),
    };
  next.screenEvents = [
    ...next.screenEvents.filter(e => !(e.target === clean.target && e.atMs === clean.atMs)),
    clean,
  ].sort((a, b) => a.atMs - b.atMs);
  return next;
}

export function removeSecondaryScreenEvent(rig: RigConfig, stage: NativeStage | undefined, target: string, atMs: number): NativeStage | undefined {
  if (!stage) return stage;
  const next = ensureNativeStage(rig, stage);
  next.screenEvents = next.screenEvents.filter(e => !(e.target === target && e.atMs === atMs));
  return pruneNativeStage(next);
}
