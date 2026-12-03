import type { LogicalDmxUniverse } from './dmxUniverses';
import type { FixtureUnitOverride, FloorFxUnit, MountedFixtureGroup, RigConfig, TrussPodConfig } from '../types/show';
import { buildDmxPatch, FIXTURE_UUID_PATTERN, fixtureScope, fixtureUnitOverride, FLOOR_FIXTURE_SCOPE, type DmxPatch, type FixturePatchUnit, type FixtureScope } from './dmxPatch';
import { getTrussProfile, trussMountY } from './rigCatalog';
import { MAX_RIG_COORDINATE, podLocalPoint, podWorldPoint, stageSurfaceHeight } from './stageDesign';
import { trussMounts } from './trussMounts';

/** One installed fixture unit with its world placement and patch address. */
export interface FixturePlacement {
  group: MountedFixtureGroup | FloorFxUnit;
  /** Unit index within its group. */
  index: number;
  /** Truss pod the unit hangs on, or undefined for a floor unit. */
  podId?: string;
  /** World position in metres (Y up, +Z toward the audience). */
  position: { x: number; y: number; z: number };
  /** Rotation about +Y in radians, as StageEngine sets it (pod rotation plus mount bearing). */
  yaw: number;
  floor: boolean;
  universe: LogicalDmxUniverse;
  /** First DMX channel of this unit within its universe. */
  address: number;
  /** DMX footprint in channels. */
  footprint: number;
  /** False when the unit's channels fall outside the universe or collide with another group. */
  patched: boolean;
  fixtureId?: string;
  unitId: string;
  label?: string;
  focusMarkId?: string;
  /** Scoped patch record from the same resolved rig. */
  patch: FixturePatchUnit;
}

/**
 * Mount slot for the n-th of `units` hung units across `slots` slots. This is StageEngine's exact
 * expression (same operation order, so the same floating-point result); keep the two in step.
 */
export function mountSlotIndex(n: number, units: number, slots: number): number {
  return Math.min(slots - 1, Math.floor((n + 0.5) / units * slots));
}

/** Interleaved hung units across a truss pod, shared by StageEngine, CAD export and MVR export. */
export function hungUnits(fixtures: readonly MountedFixtureGroup[]): Array<{ group: MountedFixtureGroup; index: number; fraction: number }> {
  return fixtures
    .flatMap((group) => Array.from({ length: Math.max(0, group.count) }, (_, index) => ({
      group, index, fraction: (index + 0.5) / group.count,
    })))
    .sort((a, b) => a.fraction - b.fraction);
}

/** World X position of the i-th emitter in a floor FX row, shared by StageEngine and exports. */
export function floorUnitX(group: Pick<FloorFxUnit, 'x' | 'spread' | 'count'>, index: number): number {
  return group.x + (group.count <= 1 ? 0 : group.spread * (index / (group.count - 1) - 0.5));
}

export function removeLastFixtureUnit<T extends FixturePlacement['group']>(group: T): T {
  const count = group.count - 1;
  if (!group.unitOverrides) return { ...group, count };
  const unitOverrides = group.unitOverrides.filter((unit) => unit.index < count);
  return { ...group, count, unitOverrides: unitOverrides.length ? unitOverrides : undefined };
}

export function fixtureUnitOverrideLevel(rig: RigConfig): 0 | 1 | 2 {
  let level: 0 | 1 = 0;
  for (const group of [...rig.floorFx, ...rig.trussPods.flatMap(pod => pod.fixtures)]) {
    for (const unit of group.unitOverrides ?? []) {
      if (unit.unitId !== undefined || unit.label !== undefined || unit.focusMarkId !== undefined ||
          unit.dmxUniverse !== undefined || unit.dmxStartChannel !== undefined) return 2;
      level = 1;
    }
  }
  return level;
}

export function hasFixtureUnitOverrides(rig: RigConfig): boolean {
  return fixtureUnitOverrideLevel(rig) > 0;
}

/** Mount coordinates in the truss frame, in the same order as the generated hardware. */
export function hungFixtureMounts(
  pod: TrussPodConfig,
  builtSlots?: readonly { pos: FixturePlacement['position']; rotY: number }[],
) {
  const hung = hungUnits(pod.fixtures);
  const mountY = !builtSlots && getTrussProfile(pod.trussProfileId)
    ? trussMountY(pod.trussProfileId, pod.shape, pod.width)
    : undefined;
  const slots = builtSlots ?? trussMounts(pod.shape, pod.width, pod.path, hung.length, mountY)
    .map(pos => ({ pos, rotY: pos.rotY }));
  return hung.flatMap(({ group, index }, ordinal) => {
    const authored = fixtureUnitOverride(group, index)?.pose;
    const slot = slots[mountSlotIndex(ordinal, hung.length, slots.length)];
    const position = authored ?? slot?.pos;
    if (!position) return [];
    const frontFacing = group.type === 'laser' && (pod.shape === 'circle' || pod.shape === 'path');
    const yaw = authored?.yaw ?? (frontFacing ? -pod.rotationY : slot.rotY);
    return [{ group, index, position, yaw, authored: authored !== undefined }];
  });
}

export function floorFixturePose(rig: RigConfig, group: FloorFxUnit, index: number) {
  const authored = fixtureUnitOverride(group, index)?.pose;
  if (authored) return { ...authored, x: group.x + authored.x, z: group.z + authored.z };
  const x = floorUnitX(group, index);
  return { x, y: stageSurfaceHeight(rig, x, group.z), z: group.z, yaw: 0 };
}

/**
 * Where every fixture unit of a rig sits, using the same mount distribution StageEngine and the
 * CAD export use: hung units interleave across a pod's mount slots in DMX order; floor units
 * spread evenly across their row on the deck surface.
 */
export function placeFixtures(rig: RigConfig, patch = buildDmxPatch(rig)): FixturePlacement[] {
  if (patch.rig !== rig) throw new Error('Fixture placement needs the patch for the same resolved rig.');
  const out: FixturePlacement[] = [];
  const unit = (group: FixturePlacement['group'], index: number, scope: FixtureScope) => {
    const record = patch.unitFor(group, index, scope)!;
    return {
      universe: record.universe,
      address: record.start,
      footprint: record.width,
      patched: record.effectiveStart !== 0,
      fixtureId: record.fixtureId,
      unitId: record.unitId,
      label: record.label,
      focusMarkId: record.focusMarkId,
      patch: record,
    };
  };
  for (const pod of rig.trussPods) {
    const scope = fixtureScope(pod.id);
    for (const { group, index, position, yaw } of hungFixtureMounts(pod)) {
      const at = podWorldPoint(pod, position);
      out.push({
        group, index, podId: pod.id, floor: false,
        position: { x: at.x, y: pod.baseY + position.y, z: at.z },
        yaw: pod.rotationY + yaw,
        ...unit(group, index, scope),
      });
    }
  }
  for (const group of rig.floorFx) {
    for (let i = 0; i < group.count; i++) {
      const { x, y, z, yaw } = floorFixturePose(rig, group, i);
      out.push({
        group, index: i, floor: true,
        position: { x, y, z },
        yaw,
        ...unit(group, i, FLOOR_FIXTURE_SCOPE),
      });
    }
  }
  return out;
}

export function resolvedPatchSnapshot(patch: DmxPatch) {
  const placed = new Set(placeFixtures(patch.rig, patch).map(({ patch: unit }) => unit.unitId));
  return patch.units.map((unit) => ({ ...unit, scope: [...unit.scope], placed: placed.has(unit.unitId) }));
}

type UnitEdit = Pick<FixtureUnitOverride, 'pose' | 'label' | 'focusMarkId' | 'dmxUniverse' | 'dmxStartChannel'>;

export function supportsFixtureFocus(type: FixturePlacement['group']['type']): boolean {
  return type === 'beam' || type === 'wash' || type === 'floor_beam';
}

/** Replace one override by scoped group reference, preserving the original console identity. */
export function editFixtureUnit(rig: RigConfig, unit: FixturePlacement, changes: UnitEdit, legacyUuid?: string): RigConfig {
  if (changes.focusMarkId !== undefined && !supportsFixtureFocus(unit.group.type)) {
    throw new Error('This fixture type does not support a default focus mark.');
  }
  const previous = fixtureUnitOverride(unit.group, unit.index);
  const oldPatch = buildDmxPatch(rig);
  const claimedIds = new Set(oldPatch.units.map(record => record.unitId));
  const legacy = legacyUuid?.toUpperCase();
  const unitId = previous?.unitId ?? (legacy && FIXTURE_UUID_PATTERN.test(legacy) && !claimedIds.has(legacy)
    ? legacy : crypto.randomUUID());
  const override = { ...previous, ...changes, index: unit.index, unitId };
  const replace = <T extends FixturePlacement['group']>(group: T): T => group !== unit.group ? group : {
    ...group,
    unitOverrides: [...(group.unitOverrides ?? []).filter(item => item.index !== unit.index), override]
      .sort((a, b) => a.index - b.index),
  };
  const next = unit.floor ? { ...rig, floorFx: rig.floorFx.map(replace) } : {
    ...rig, trussPods: rig.trussPods.map(pod => pod.id !== unit.podId ? pod : { ...pod, fixtures: pod.fixtures.map(replace) }),
  };

  if (Object.hasOwn(changes, 'dmxUniverse') || Object.hasOwn(changes, 'dmxStartChannel')) {
    const patch = buildDmxPatch(next);
    const record = patch.units.find(item => item.groupKey === unit.patch.groupKey && item.ordinal === unit.index);
    if (!record?.effectiveStart) throw new Error('This fixture patch overlaps an occupied channel or exceeds the universe.');
  }
  return next;
}

export function localFixturePose(rig: RigConfig, unit: FixturePlacement, world: NonNullable<FixtureUnitOverride['pose']>) {
  const pod = rig.trussPods.find(item => item.id === unit.podId);
  const offsets = pod ? podLocalPoint(pod, world) : {
    x: world.x - (unit.group as FloorFxUnit).x,
    z: world.z - (unit.group as FloorFxUnit).z,
  };
  const turn = 2 * Math.PI;
  const yaw = world.yaw - (pod?.rotationY ?? 0);
  const pose = { ...offsets, y: world.y - (pod?.baseY ?? 0), yaw: ((yaw + Math.PI) % turn + turn) % turn - Math.PI };
  if (Object.values(pose).some(value => !Number.isFinite(value) || Math.abs(value) > MAX_RIG_COORDINATE)) {
    throw new Error('The fixture position is outside the supported coordinate range.');
  }
  return pose;
}
