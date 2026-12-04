import type { FixtureType, FixtureUnitOverride, MountedFixtureGroup, PlanPoint, RigConfig, TrussPodConfig } from '../types/show';
import { allocateDmx, buildDmxPatch, fixtureUnitOverride, groupFootprint } from './dmxPatch';
import { countRigFixtureUnits, LOGICAL_DMX_UNIVERSES, MAX_RIG_FIXTURE_UNITS, type LogicalDmxUniverse } from './dmxUniverses';
import { catalogForRenderType, getCatalogEntry, getCatalogMode, getSelectableModes } from './equipmentCatalog';
import { podMountY } from './fixtureDrag';
import { hungFixtureMounts } from './fixturePlacement';
import { FIXTURE_CATALOG } from './presets';
import type { NativeStage } from './showFile';
import { podWorldPoint, trussCenterLine } from './stageDesign';

export type AutoPlaceMode = 'count' | 'spacing';
export type AutoPlaceSymmetry = 'center_even' | 'left_to_right' | 'mirrored_pairs';
export type AutoPlaceAim = 'downstage' | 'center' | 'fan_out' | 'fan_in' | 'perpendicular';
export type AutoPlaceAction = 'add' | 'replace';

export const MAX_AUTO_PLACE_COUNT = 32;
export const MIN_AUTO_PLACE_SPACING_M = 0.25;

export interface AutoPlaceRequest {
  podId: string;
  fixtureType: FixtureType;
  catalogId?: string;
  modelName?: string;
  dmxMode?: string;
  dmxChannels?: number;
  mode: AutoPlaceMode;
  count: number;
  spacingM: number;
  insetM: number;
  symmetry: AutoPlaceSymmetry;
  aim: AutoPlaceAim;
  action: AutoPlaceAction;
  preferredUniverse?: LogicalDmxUniverse;
}

export interface AutoPlacePoint {
  local: { x: number; y: number; z: number; yaw: number };
  world: { x: number; y: number; z: number };
  worldYaw: number;
}

export interface PlannedDmxSlice {
  count: number;
  dmxUniverse: LogicalDmxUniverse;
  dmxStartChannel: number;
  endChannel: number;
}

export interface AutoPlacePreview {
  podId: string;
  count: number;
  requestedCount: number;
  clamped: boolean;
  closed: boolean;
  totalLengthM: number;
  usableLengthM: number;
  effectiveSpacingM: number;
  points: AutoPlacePoint[];
  dmxSlices: PlannedDmxSlice[];
  dmxOverflow: boolean;
  rigCapOverflow: boolean;
  remainingRigCapacity: number;
  footprint: number;
  modelName: string;
  catalogId?: string;
  dmxMode?: string;
  dmxChannels?: number;
}

export interface ReplacedIdentityImpact {
  existingFixtures: number;
  customOverrides: number;
  focusMarks: number;
  organizationMembers: number;
}

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function normalizeAngle(rad: number): number {
  const turn = 2 * Math.PI;
  return ((rad + Math.PI) % turn + turn) % turn - Math.PI;
}

interface CurveSample {
  x: number;
  z: number;
  perpYaw: number;
}

interface TrussCurve {
  closed: boolean;
  totalLength: number;
  sample: (s: number) => CurveSample;
}

function isClosedPath(points: readonly PlanPoint[]): boolean {
  if (points.length < 3) return false;
  const first = points[0];
  const last = points[points.length - 1];
  return Math.hypot(last.x - first.x, last.z - first.z) < 0.05;
}

function buildPolylineCurve(points: readonly PlanPoint[], closed: boolean): TrussCurve {
  const segments: Array<{ start: PlanPoint; dx: number; dz: number; length: number; offset: number }> = [];
  let offset = 0;
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (length <= 1e-6) continue;
    segments.push({ start, dx, dz, length, offset });
    offset += length;
  }
  const totalLength = offset;
  return {
    closed,
    totalLength,
    sample(s: number): CurveSample {
      if (!segments.length) return { x: 0, z: 0, perpYaw: 0 };
      const wrapped = closed && totalLength > 0
        ? ((s % totalLength) + totalLength) % totalLength
        : Math.max(0, Math.min(totalLength, s));
      let seg = segments[segments.length - 1];
      for (let i = 0; i < segments.length; i++) {
        if (wrapped <= segments[i].offset + segments[i].length || i === segments.length - 1) {
          seg = segments[i];
          break;
        }
      }
      const t = seg.length > 0 ? Math.max(0, Math.min(1, (wrapped - seg.offset) / seg.length)) : 0;
      return {
        x: seg.start.x + t * seg.dx,
        z: seg.start.z + t * seg.dz,
        perpYaw: -Math.atan2(seg.dz, seg.dx),
      };
    },
  };
}

export function describeTrussCurve(pod: TrussPodConfig): TrussCurve {
  if (pod.shape === 'circle') {
    const radius = Math.max(0.125, pod.width / 2);
    const totalLength = 2 * Math.PI * radius;
    return {
      closed: true,
      totalLength,
      sample(s: number): CurveSample {
        const angle = totalLength > 0 ? (s / totalLength) * 2 * Math.PI : 0;
        return {
          x: radius * Math.cos(angle),
          z: radius * Math.sin(angle),
          perpYaw: Math.PI / 2 - angle,
        };
      },
    };
  }
  const line = trussCenterLine(pod);
  const closed = pod.shape === 'path' && isClosedPath(line);
  return buildPolylineCurve(line, closed);
}

/** Resolve hardware specification for an auto-place request. */
export function resolveAutoPlaceSpec(req: Pick<AutoPlaceRequest, 'fixtureType' | 'catalogId' | 'modelName' | 'dmxMode' | 'dmxChannels'>) {
  const entry = req.catalogId ? getCatalogEntry(req.catalogId) : undefined;
  const fallback = FIXTURE_CATALOG[req.fixtureType];
  if (entry && entry.renderTypes.includes(req.fixtureType)) {
    const mode = getCatalogMode(entry, req.dmxMode);
    return {
      catalogId: entry.id,
      modelName: req.modelName?.trim() || `${entry.manufacturer} ${entry.model}`,
      dmxMode: mode?.name,
      dmxChannels: req.dmxChannels ?? mode?.channels ?? fallback.dmxFootprint,
    };
  }
  return {
    catalogId: undefined,
    modelName: req.modelName?.trim() || fallback.modelName,
    dmxMode: undefined,
    dmxChannels: req.dmxChannels,
  };
}

/** Curated quick-pick catalog entries per mounted FixtureType for the UI. */
export function catalogOptionsForFixtureType(fixtureType: FixtureType) {
  return catalogForRenderType(fixtureType).filter(
    entry => !entry.placeholder && getSelectableModes(entry).length > 0,
  );
}

function computeArcPositions(
  pod: TrussPodConfig,
  curve: TrussCurve,
  count: number,
  insetM: number,
  symmetry: AutoPlaceSymmetry,
): { arcPositions: number[]; usableLengthM: number; effectiveSpacingM: number } {
  const total = curve.totalLength;
  if (total <= 1e-4 || count <= 0) {
    return { arcPositions: count > 0 ? [0] : [], usableLengthM: 0, effectiveSpacingM: 0 };
  }

  // Closed shapes (circle, closed path): ignore inset and distribute evenly around perimeter.
  if (curve.closed) {
    const step = total / count;
    const arcPositions = Array.from({ length: count }, (_, i) => i * step);
    return { arcPositions, usableLengthM: total, effectiveSpacingM: step };
  }

  // Chevron: distribute symmetrically on the left and right arms about the apex.
  if (pod.shape === 'chevron') {
    const arm = total / 2;
    const safeInset = Math.max(0, Math.min(arm * 0.45, insetM));
    const usableArm = Math.max(0, arm - 2 * safeInset);
    if (count === 1) {
      return { arcPositions: [arm], usableLengthM: usableArm * 2, effectiveSpacingM: 0 };
    }
    const perArm = Math.floor(count / 2);
    const hasApex = count % 2 === 1;
    const leftPositions: number[] = [];
    const rightPositions: number[] = [];
    for (let i = 0; i < perArm; i++) {
      const frac = perArm === 1 ? 0.5 : i / (perArm - 1);
      const distFromOuter = safeInset + frac * usableArm;
      leftPositions.push(distFromOuter);
      rightPositions.push(total - distFromOuter);
    }
    rightPositions.reverse();
    const arcPositions = hasApex
      ? [...leftPositions, arm, ...rightPositions]
      : [...leftPositions, ...rightPositions];
    const spacing = arcPositions.length > 1 ? arcPositions[1] - arcPositions[0] : 0;
    return { arcPositions, usableLengthM: usableArm * 2, effectiveSpacingM: spacing };
  }

  // Open shapes (box, open path).
  const safeInset = Math.max(0, insetM);
  const usable = total - 2 * safeInset;
  if (usable <= 1e-4 || count === 1) {
    return {
      arcPositions: Array.from({ length: Math.min(1, count) }, () => total / 2),
      usableLengthM: Math.max(0, usable),
      effectiveSpacingM: 0,
    };
  }

  if (symmetry === 'left_to_right') {
    // Anchor at start + inset and space evenly across usable length.
    const step = usable / (count - 1);
    const arcPositions = Array.from({ length: count }, (_, i) => safeInset + i * step);
    return { arcPositions, usableLengthM: usable, effectiveSpacingM: step };
  }

  if (symmetry === 'mirrored_pairs') {
    // Mirror pairs symmetrically about the centre with a slight centre gap when count is even.
    const center = total / 2;
    const halfUsable = usable / 2;
    const halfPairs = Math.floor(count / 2);
    const odd = count % 2 === 1;
    const positions: number[] = [];
    for (let i = 0; i < halfPairs; i++) {
      const frac = halfPairs === 1 ? 0.55 : (i + 0.5) / halfPairs;
      const offset = frac * halfUsable;
      positions.push(center - offset, center + offset);
    }
    if (odd) positions.push(center);
    positions.sort((a, b) => a - b);
    const spacing = positions.length > 1 ? (positions[positions.length - 1] - positions[0]) / (positions.length - 1) : 0;
    return { arcPositions: positions, usableLengthM: usable, effectiveSpacingM: spacing };
  }

  // center_even: symmetric endpoints at [inset, total - inset]
  const step = usable / (count - 1);
  const arcPositions = Array.from({ length: count }, (_, i) => safeInset + i * step);
  return { arcPositions, usableLengthM: usable, effectiveSpacingM: step };
}

function computeLocalYaw(
  pod: TrussPodConfig,
  sample: CurveSample,
  world: { x: number; z: number },
  aim: AutoPlaceAim,
  index: number,
  count: number,
): { localYaw: number; worldYaw: number } {
  const baseWorldYaw = normalizeAngle(pod.rotationY + sample.perpYaw);
  if (aim === 'perpendicular') {
    return { localYaw: normalizeAngle(sample.perpYaw), worldYaw: baseWorldYaw };
  }
  if (aim === 'downstage') {
    // StageForge convention: yaw = 0 faces +Z (audience / downstage).
    const worldYaw = 0;
    return { localYaw: normalizeAngle(worldYaw - pod.rotationY), worldYaw };
  }
  if (aim === 'center') {
    // Aim toward stage centre (0, 0). If already at origin, face downstage.
    const dist = Math.hypot(world.x, world.z);
    const worldYaw = dist > 1e-4 ? Math.atan2(-world.x, -world.z) : 0;
    return { localYaw: normalizeAngle(worldYaw - pod.rotationY), worldYaw };
  }
  // fan_out or fan_in relative to downstage (+Z) across unit index (-1 .. +1).
  const norm = count <= 1 ? 0 : (index / (count - 1)) * 2 - 1;
  const maxSpreadRad = 32 * (Math.PI / 180);
  const worldYaw = aim === 'fan_out' ? norm * maxSpreadRad : -norm * maxSpreadRad;
  return { localYaw: normalizeAngle(worldYaw - pod.rotationY), worldYaw };
}

/**
 * Plan collision-free DMX allocation slices across logical universes 1..16.
 * Splits automatically into multiple groups when `count * footprint > 512` or a single universe lacks space.
 */
export function planDmxSlices(
  rig: RigConfig,
  fixtureType: FixtureType,
  dmxChannels: number | undefined,
  totalCount: number,
  preferredUniverse: LogicalDmxUniverse = 1,
): { slices: PlannedDmxSlice[]; overflow: boolean; footprint: number } {
  const footprint = groupFootprint({ type: fixtureType, dmxChannels });
  const maxPerUniverse = Math.max(1, Math.floor(512 / footprint));
  const universeOrder: LogicalDmxUniverse[] = [
    preferredUniverse,
    ...LOGICAL_DMX_UNIVERSES.filter(u => u !== preferredUniverse),
  ];

  // Build a working copy of claimed channels from `buildDmxPatch` so slices don't collide with each other.
  const { claimed } = buildDmxPatch(rig);
  const working: Record<number, Uint16Array> = {};
  for (const u of LOGICAL_DMX_UNIVERSES) {
    working[u] = claimed[u] ? new Uint16Array(claimed[u]!) : new Uint16Array(513);
  }

  const slices: PlannedDmxSlice[] = [];
  let remaining = totalCount;

  while (remaining > 0) {
    // Try fitting as many remaining units as possible in one contiguous block on the earliest universe.
    let placed = false;
    const chunkLimit = Math.min(remaining, maxPerUniverse);

    // First pass: try to fit the entire chunkLimit contiguously on any universe in priority order.
    for (const u of universeOrder) {
      const start = findContiguousRun(working[u], chunkLimit * footprint);
      if (start !== undefined) {
        markClaimed(working[u], start, chunkLimit * footprint);
        slices.push({
          count: chunkLimit,
          dmxUniverse: u,
          dmxStartChannel: start,
          endChannel: start + chunkLimit * footprint - 1,
        });
        remaining -= chunkLimit;
        placed = true;
        break;
      }
    }
    if (placed) continue;

    // Second pass: find the largest available contiguous run of whole fixtures across universes.
    let best: { u: LogicalDmxUniverse; start: number; units: number } | undefined;
    for (const u of universeOrder) {
      const candidate = findLargestFixtureRun(working[u], footprint, chunkLimit);
      if (candidate && (!best || candidate.units > best.units)) {
        best = { u, ...candidate };
      }
    }
    if (!best || best.units <= 0) {
      return { slices, overflow: true, footprint };
    }
    markClaimed(working[best.u], best.start, best.units * footprint);
    slices.push({
      count: best.units,
      dmxUniverse: best.u,
      dmxStartChannel: best.start,
      endChannel: best.start + best.units * footprint - 1,
    });
    remaining -= best.units;
  }

  return { slices, overflow: false, footprint };
}

function findContiguousRun(channels: Uint16Array, needed: number): number | undefined {
  let run = 0;
  for (let ch = 1; ch <= 512; ch++) {
    run = channels[ch] ? 0 : run + 1;
    if (run === needed) return ch - needed + 1;
  }
  return undefined;
}

function findLargestFixtureRun(
  channels: Uint16Array,
  footprint: number,
  maxUnits: number,
): { start: number; units: number } | undefined {
  let bestStart = 0;
  let bestLen = 0;
  let runStart = 1;
  let runLen = 0;
  for (let ch = 1; ch <= 512; ch++) {
    if (channels[ch]) {
      runLen = 0;
      runStart = ch + 1;
    } else {
      runLen++;
      if (runLen > bestLen) {
        bestLen = runLen;
        bestStart = runStart;
      }
    }
  }
  const units = Math.min(maxUnits, Math.floor(bestLen / footprint));
  return units > 0 ? { start: bestStart, units } : undefined;
}

function markClaimed(channels: Uint16Array, start: number, width: number): void {
  for (let ch = start; ch < start + width && ch <= 512; ch++) {
    channels[ch] = 1;
  }
}

/** Count identities/metadata that `replace` mode would remove from `podId`. */
export function countReplacedIdentities(
  rig: RigConfig,
  stage: NativeStage | undefined,
  podId: string,
): ReplacedIdentityImpact {
  const pod = rig.trussPods.find(p => p.id === podId);
  if (!pod) return { existingFixtures: 0, customOverrides: 0, focusMarks: 0, organizationMembers: 0 };
  let existingFixtures = 0;
  let customOverrides = 0;
  let focusMarks = 0;
  const patch = buildDmxPatch(rig);
  const unitKeys = new Set<string>();
  for (const group of pod.fixtures) {
    existingFixtures += group.count;
    for (let i = 0; i < group.count; i++) {
      const ov = fixtureUnitOverride(group, i);
      if (ov && (ov.label || ov.dmxUniverse !== undefined || ov.dmxStartChannel !== undefined || ov.unitId)) {
        customOverrides++;
      }
      if (ov?.focusMarkId) focusMarks++;
      const rec = patch.unitFor(group, i, ['pod', podId]);
      if (rec) unitKeys.add(`fixture:${rec.unitId}`);
    }
  }
  const organizationMembers = (stage?.organization?.members ?? []).filter(m => unitKeys.has(m.object)).length;
  return { existingFixtures, customOverrides, focusMarks, organizationMembers };
}

/** Compute exact preview coordinates and DMX allocation for an auto-place request. */
export function previewAutoPlace(rig: RigConfig, req: AutoPlaceRequest): AutoPlacePreview | null {
  const pod = rig.trussPods.find(p => p.id === req.podId);
  if (!pod) return null;

  const curve = describeTrussCurve(pod);
  const spec = resolveAutoPlaceSpec(req);
  const safeInset = curve.closed ? 0 : Math.max(0, Number.isFinite(req.insetM) ? req.insetM : 0);
  const usable = curve.closed ? curve.totalLength : Math.max(0, curve.totalLength - 2 * safeInset);

  let rawCount: number;
  if (req.mode === 'spacing') {
    const spacing = Math.max(MIN_AUTO_PLACE_SPACING_M, Number.isFinite(req.spacingM) ? req.spacingM : 1.5);
    if (usable <= 1e-4) {
      rawCount = 1;
    } else if (curve.closed) {
      rawCount = Math.max(1, Math.floor(usable / spacing + 1e-6));
    } else {
      rawCount = Math.max(1, Math.floor(usable / spacing + 1e-6) + 1);
    }
  } else {
    rawCount = Math.max(1, Math.round(Number.isFinite(req.count) ? req.count : 1));
  }

  // If usable length <= 0 on open truss, collapse to 1 unit at centre (Fable Q4).
  const clampedByLength = !curve.closed && usable <= 1e-4 && rawCount > 1;
  const count = clampedByLength ? 1 : Math.max(1, Math.min(MAX_AUTO_PLACE_COUNT, rawCount));
  const clamped = rawCount > MAX_AUTO_PLACE_COUNT || clampedByLength;

  const { arcPositions, usableLengthM, effectiveSpacingM } = computeArcPositions(
    pod,
    curve,
    count,
    safeInset,
    req.symmetry,
  );
  const mountY = podMountY(pod);
  const points: AutoPlacePoint[] = arcPositions.map((s, index) => {
    const sample = curve.sample(s);
    const localX = round3(sample.x);
    const localZ = round3(sample.z);
    const worldXZ = podWorldPoint(pod, { x: localX, z: localZ });
    const world = { x: round3(worldXZ.x), y: round3(pod.baseY + mountY), z: round3(worldXZ.z) };
    const { localYaw, worldYaw } = computeLocalYaw(pod, sample, world, req.aim, index, arcPositions.length);
    return {
      local: { x: localX, y: round3(mountY), z: localZ, yaw: round3(localYaw) },
      world,
      worldYaw: round3(worldYaw),
    };
  });

  // For DMX planning in replace mode, exclude the pod's existing fixtures first.
  const patchRig: RigConfig = req.action === 'replace'
    ? { ...rig, trussPods: rig.trussPods.map(p => (p.id === pod.id ? { ...p, fixtures: [] } : p)) }
    : rig;

  // Use allocateDmx fast-path for single-universe fits, falling back to multi-universe splitter.
  const footprint = groupFootprint({ type: req.fixtureType, dmxChannels: spec.dmxChannels });
  const pref = req.preferredUniverse ?? 1;
  const singleFit = points.length * footprint <= 512
    ? allocateDmx(patchRig, { type: req.fixtureType, dmxChannels: spec.dmxChannels }, points.length, pref)
    : undefined;

  let dmxSlices: PlannedDmxSlice[];
  let dmxOverflow = false;
  if (singleFit) {
    dmxSlices = [{
      count: points.length,
      dmxUniverse: singleFit.dmxUniverse,
      dmxStartChannel: singleFit.dmxStartChannel,
      endChannel: singleFit.dmxStartChannel + points.length * footprint - 1,
    }];
  } else {
    const planned = planDmxSlices(patchRig, req.fixtureType, spec.dmxChannels, points.length, pref);
    dmxSlices = planned.slices;
    dmxOverflow = planned.overflow;
  }

  const remainingRigCapacity = Math.max(0, MAX_RIG_FIXTURE_UNITS - countRigFixtureUnits(patchRig));
  const rigCapOverflow = points.length > remainingRigCapacity;

  return {
    podId: pod.id,
    count: points.length,
    requestedCount: rawCount,
    clamped,
    closed: curve.closed,
    totalLengthM: round3(curve.totalLength),
    usableLengthM: round3(usableLengthM),
    effectiveSpacingM: round3(effectiveSpacingM),
    points,
    dmxSlices,
    dmxOverflow,
    rigCapOverflow,
    remainingRigCapacity,
    footprint,
    modelName: spec.modelName,
    catalogId: spec.catalogId,
    dmxMode: spec.dmxMode,
    dmxChannels: spec.dmxChannels,
  };
}

/**
 * Bake current generated poses of existing non-overridden units on `pod` into `unitOverrides[].pose`
 * so adding a new fixture group never reshuffles existing fixtures on the truss (Fable Q4).
 */
function bakeExistingPodPoses(pod: TrussPodConfig): MountedFixtureGroup[] {
  if (!pod.fixtures.length) return [];
  const currentMounts = hungFixtureMounts(pod);
  const byGroup = new Map<MountedFixtureGroup, Map<number, { x: number; y: number; z: number; yaw: number }>>();
  for (const mount of currentMounts) {
    let map = byGroup.get(mount.group);
    if (!map) {
      map = new Map();
      byGroup.set(mount.group, map);
    }
    map.set(mount.index, {
      x: round3(mount.position.x),
      y: round3(mount.position.y),
      z: round3(mount.position.z),
      yaw: round3(mount.yaw),
    });
  }
  return pod.fixtures.map(group => {
    const poses = byGroup.get(group);
    if (!poses) return group;
    const overrides = new Map<number, FixtureUnitOverride>();
    for (const existing of group.unitOverrides ?? []) {
      overrides.set(existing.index, existing);
    }
    let changed = false;
    for (let i = 0; i < group.count; i++) {
      const existing = overrides.get(i);
      if (existing?.pose) continue;
      const pose = poses.get(i);
      if (!pose) continue;
      overrides.set(i, existing ? { ...existing, pose } : { index: i, pose });
      changed = true;
    }
    if (!changed) return group;
    return {
      ...group,
      unitOverrides: [...overrides.values()].sort((a, b) => a.index - b.index),
    };
  });
}

function nextFixtureGroupId(pod: TrussPodConfig, fixtureType: FixtureType, usedIds: Set<string>): string {
  const base = `${pod.id}-${fixtureType}`;
  let idx = 1;
  let candidate = `${base}-${idx}`;
  while (usedIds.has(candidate)) {
    idx++;
    candidate = `${base}-${idx}`;
  }
  usedIds.add(candidate);
  return candidate;
}

export interface AutoPlaceResult {
  rig: RigConfig;
  preview: AutoPlacePreview;
  groupIds: string[];
}

/**
 * Apply an auto-place request to `rig`, emitting exact poses for every new unit,
 * baking existing non-overridden units in `add` mode so nothing jumps, and splitting DMX cleanly.
 */
export function applyAutoPlace(rig: RigConfig, req: AutoPlaceRequest): AutoPlaceResult {
  const preview = previewAutoPlace(rig, req);
  if (!preview) throw new Error('Select a rig truss before placing fixtures.');
  if (preview.rigCapOverflow) {
    throw new Error(`This rig exceeds the ${MAX_RIG_FIXTURE_UNITS.toLocaleString('en-US')} fixture limit (${preview.remainingRigCapacity} remaining).`);
  }
  if (preview.dmxOverflow || preview.dmxSlices.length === 0) {
    throw new Error('Not enough free DMX channels across universes 1–16 for these fixtures.');
  }

  const pod = rig.trussPods.find(p => p.id === req.podId)!;
  const keptFixtures = req.action === 'replace' ? [] : bakeExistingPodPoses(pod);
  const usedIds = new Set(keptFixtures.map(g => g.id));

  const newGroups: MountedFixtureGroup[] = [];
  const groupIds: string[] = [];
  let pointCursor = 0;

  for (const slice of preview.dmxSlices) {
    const id = nextFixtureGroupId(pod, req.fixtureType, usedIds);
    groupIds.push(id);
    const slicePoints = preview.points.slice(pointCursor, pointCursor + slice.count);
    pointCursor += slice.count;
    const unitOverrides: FixtureUnitOverride[] = slicePoints.map((pt, index) => ({
      index,
      pose: { ...pt.local },
    }));
    const group: MountedFixtureGroup = {
      id,
      type: req.fixtureType,
      modelName: preview.modelName,
      ...(preview.catalogId ? { catalogId: preview.catalogId } : {}),
      ...(preview.dmxMode ? { dmxMode: preview.dmxMode } : {}),
      ...(preview.dmxChannels !== undefined ? { dmxChannels: preview.dmxChannels } : {}),
      count: slice.count,
      unitOverrides,
      dmxUniverse: slice.dmxUniverse,
      dmxStartChannel: slice.dmxStartChannel,
    };
    newGroups.push(group);
  }

  const nextRig: RigConfig = {
    ...rig,
    trussPods: rig.trussPods.map(p =>
      p.id !== pod.id ? p : { ...p, fixtures: [...keptFixtures, ...newGroups] },
    ),
  };

  return { rig: nextRig, preview, groupIds };
}
