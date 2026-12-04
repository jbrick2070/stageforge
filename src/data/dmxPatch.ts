import type { FixtureType, FloorFxType, FloorFxUnit, MountedFixtureGroup, RigConfig } from '../types/show';
import { FIXTURE_CATALOG, FLOOR_FX_CATALOG } from './presets';
import { isLogicalDmxUniverse, isPhysicalDmxUniverse, PHYSICAL_DMX_UNIVERSES, type LogicalDmxUniverse } from './dmxUniverses';
import { MAX_RIG_COORDINATE } from './stageDesign';

export const FIXTURE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Group = MountedFixtureGroup | FloorFxUnit;
type Hardware = FixtureType | FloorFxType;
type Universe = LogicalDmxUniverse;
export type FootprintTarget = Hardware | { type: Hardware; dmxChannels?: number };

export type FixtureScope = readonly ['pod', string] | readonly ['floor'];
export const FLOOR_FIXTURE_SCOPE: FixtureScope = ['floor'];

export function fixtureScope(podId?: string | null): FixtureScope {
  return podId == null ? FLOOR_FIXTURE_SCOPE : ['pod', podId];
}

export function fixtureGroupKey(scope: FixtureScope, groupId: string): string {
  return JSON.stringify([...scope, groupId]);
}

export function fixtureUnitKey(scope: FixtureScope, groupId: string, ordinal: number): string {
  return JSON.stringify([...scope, groupId, ordinal]);
}

export function fixtureInterchangeKey(scope: FixtureScope, groupId: string, ordinal: number): string {
  return 'fixture:' + fixtureUnitKey(scope, groupId, ordinal);
}

export function fixtureUnitOverride(group: Group, index: number) {
  return group.unitOverrides?.find(unit => unit.index === index);
}

export function fixtureOverrideId(current: string | undefined, claimed: ReadonlySet<string>, legacyUuid?: string): string {
  const legacy = legacyUuid?.toUpperCase();
  return current ?? (legacy && FIXTURE_UUID_PATTERN.test(legacy) && !claimed.has(legacy) ? legacy : crypto.randomUUID());
}

function unitAddress(group: Group, width: number, ordinal: number) {
  const { dmxUniverse, dmxStartChannel } = fixtureUnitOverride(group, ordinal) ?? {};
  const start = dmxStartChannel ?? group.dmxStartChannel + ordinal * width;
  return { universe: dmxUniverse ?? group.dmxUniverse, start, end: start + width - 1 };
}

export interface FixturePatchUnit {
  readonly scope: FixtureScope;
  readonly groupId: string;
  readonly groupKey: string;
  readonly unitId: string;
  readonly fixtureId?: string;
  readonly label?: string;
  readonly focusMarkId?: string;
  readonly ordinal: number;
  readonly universe: Universe;
  readonly start: number;
  readonly width: number;
  readonly end: number;
  readonly conflict: boolean;
  readonly overflow: boolean;
  readonly unsupportedUniverse?: true;
  readonly effectiveStart: number;
}

const equipment = { ...FIXTURE_CATALOG, ...FLOOR_FX_CATALOG };
const moving = ['Pan', 'Tilt', 'Dimmer', 'Red', 'Green', 'Blue', 'Zoom', 'Strobe rate'];
const laser = [
  'Intensity',
  'Pattern',
  'Spread X',
  'Spread Y',
  'Speed',
  'Rotation',
  'Beam count',
  'Strobe rate',
];
export const DMX_CHANNELS: Record<Hardware, string[]> = {
  beam: moving,
  wash: moving,
  floor_beam: moving,
  laser,
  floor_laser: laser,
  strobe: ['Dimmer', 'Strobe rate'],
  blinder: ['Dimmer'],
  co2: ['Jet output'],
  smoke: ['Smoke output'],
  hazer: ['Haze output'],
};

/** Format a DMX universe and 1-based channel as the canonical StageForge patch label (e.g. `U1.001`). */
export function formatDmxLabel(universe: Universe, address: number): string {
  return `U${universe}.${String(address).padStart(3, '0')}`;
}

/** Contiguous address spans for display and reports, including invalid entries. */
export function unitPatchRanges(units: readonly FixturePatchUnit[]) {
  const ranges: { universe: Universe; start: number; end: number; count: number }[] = [];
  for (const { universe, start, end } of [...units].sort((a, b) => a.universe - b.universe || a.start - b.start)) {
    const last = ranges.at(-1);
    if (last && last.universe === universe && last.end + 1 === start) {
      last.end = end;
      last.count++;
    } else {
      ranges.push({ universe, start, end, count: 1 });
    }
  }
  return ranges;
}

/** Write simulated control channel values clamped strictly to the unit's patched DMX footprint (1..512). */
export function writeDmxChannels(
  buffer: Uint8Array,
  start: number,
  width: number,
  values: ArrayLike<number>,
): void {
  const ch = start - 1;
  if (ch < 0 || width <= 0) return;
  const limit = Math.min(width, values.length, buffer.length - ch);
  for (let i = 0; i < limit; i++) {
    buffer[ch + i] = values[i];
  }
}

/** Effective DMX channel footprint per fixture unit for a group or target spec. */
export function groupFootprint(group: Pick<Group, 'type' | 'dmxChannels'>): number {
  return group.dmxChannels ?? equipment[group.type].dmxFootprint;
}

function sameGroupSignature(a: Group, b: Group): boolean {
  return (
    a.id === b.id &&
    a.type === b.type &&
    a.dmxUniverse === b.dmxUniverse &&
    a.dmxStartChannel === b.dmxStartChannel &&
    a.count === b.count &&
    groupFootprint(a) === groupFootprint(b) &&
    ('spread' in a) === ('spread' in b)
  );
}

export function buildDmxPatch(rig: RigConfig, exclude?: Group, excludeScope?: FixtureScope) {
  const all = [
    ...rig.trussPods.flatMap((p) => {
      const scope = fixtureScope(p.id);
      return p.fixtures.map((g) => ({ group: g as Group, location: p.name, scope }));
    }),
    ...rig.floorFx.map((g) => ({ group: g as Group, location: 'Stage floor', scope: FLOOR_FIXTURE_SCOPE })),
  ];
  let excluded: (typeof all)[number] | undefined;
  let exclusionIssue: string | undefined;
  if (exclude) {
    const candidates = excludeScope
      ? all.filter(({ scope }) => scope[0] === excludeScope[0] && scope[1] === excludeScope[1])
      : all;
    const exact = candidates.filter(({ group }) => group === exclude);
    // A known reference in a different scope is a caller error, not a request to exclude a clone.
    const knownOutsideScope = excludeScope && exact.length === 0 && all.some(({ group }) => group === exclude);
    const matches = exact.length || knownOutsideScope
      ? exact
      : candidates.filter(({ group }) => sameGroupSignature(group, exclude));
    if (matches.length === 1) excluded = matches[0];
    else if (matches.length > 1) exclusionIssue = 'Patch edit is ambiguous. Select the fixture group by truss or Stage floor.';
    else if (excludeScope) exclusionIssue = 'Fixture group not found in the selected patch scope.';
  }
  const groups = all
    .filter((entry) => entry !== excluded)
    .map(({ group, location, scope }) => {
      const width = groupFootprint(group);
      return {
        group,
        location,
        scope,
        width,
        start: group.dmxStartChannel,
        end: group.dmxStartChannel + width * group.count - 1,
      };
    });
  const claimed: Partial<Record<Universe, Uint16Array>> = { 1: new Uint16Array(513), 2: new Uint16Array(513) };
  const universes = new Set<Universe>(PHYSICAL_DMX_UNIVERSES);
  for (const { group, width } of groups) {
    for (let ordinal = 0; ordinal < group.count; ordinal++) {
      const { universe, start, end } = unitAddress(group, width, ordinal);
      if (!isLogicalDmxUniverse(universe)) continue;
      universes.add(universe);
      const slots = claimed[universe] ??= new Uint16Array(513);
      for (let n = Math.max(1, Math.ceil(start)); n <= Math.min(512, end); n++) slots[n]++;
    }
  }

  function occupancy(universe: Universe, start: number, end: number) {
    const overflow = !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end > 512 || end < start;
    const slots = claimed[universe];
    if (!isLogicalDmxUniverse(universe)) return { conflict: false, overflow, effectiveStart: 0, unsupportedUniverse: true as const };
    if (!slots) return { conflict: false, overflow, effectiveStart: 0 };
    let conflict = false;
    let unclaimed = false;
    for (let n = Math.max(1, Math.ceil(start)); n <= Math.min(512, end); n++) {
      if (slots[n] > 1) conflict = true;
      if (slots[n] === 0) unclaimed = true;
    }
    return { conflict, overflow, effectiveStart: overflow || conflict || unclaimed ? 0 : start };
  }

  type UnitsByScope = Map<string | null, FixturePatchUnit[]>;
  const makeRows = () => {
    const units: FixturePatchUnit[] = [];
    const byGroup = new Map<Group, UnitsByScope>();
    const rows = groups.map(row => {
      const { group, scope, width } = row;
      const groupKey = fixtureGroupKey(scope, group.id);
      const members: FixturePatchUnit[] = [];
      const conflicts = new Set<number>();
      let byScope = byGroup.get(group);
      if (!byScope) byGroup.set(group, byScope = new Map());
      byScope.set(scope[1] ?? null, members);
      for (let ordinal = 0; ordinal < group.count; ordinal++) {
        const { universe, start, end } = unitAddress(group, width, ordinal);
        const authored = fixtureUnitOverride(group, ordinal);
        const unit = {
          scope, groupKey, groupId: group.id, ordinal, universe, start, end, width,
          unitId: authored?.unitId?.toUpperCase() ?? fixtureUnitKey(scope, group.id, ordinal),
          fixtureId: authored?.fixtureId, label: authored?.label, focusMarkId: authored?.focusMarkId,
          ...occupancy(universe, start, end),
        };
        if (unit.conflict) {
          for (let n = Math.max(1, Math.ceil(start)); n <= Math.min(512, end); n++) {
            if (claimed[universe]![n] > 1) conflicts.add(n);
          }
        }
        units.push(unit);
        members.push(unit);
      }
      return { ...row, groupKey, units: members, conflicts: [...conflicts].sort((a, b) => a - b) };
    });
    return { rows, units, byGroup };
  };
  let records: ReturnType<typeof makeRows> | undefined;
  const resolvedRecords = () => records ??= makeRows();

  return {
    rig, claimed, universes: [...universes].sort((a, b) => a - b), exclusionIssue,
    get rows() { return resolvedRecords().rows; },
    get units(): readonly FixturePatchUnit[] { return resolvedRecords().units; },
    unitFor(group: Group, ordinal: number, scope?: FixtureScope): FixturePatchUnit | undefined {
      const byScope = resolvedRecords().byGroup.get(group);
      if (scope) return byScope?.get(scope[1] ?? null)?.[ordinal];
      return byScope?.size === 1 ? byScope.values().next().value?.[ordinal] : undefined;
    },
    unitStart(group: Group, ordinal: number): number {
      const { universe, start, end } = unitAddress(group, groupFootprint(group), ordinal);
      return occupancy(universe, start, end).effectiveStart;
    },
  };
}

export type DmxPatch = ReturnType<typeof buildDmxPatch>;

export function allocateDmx(
  rig: RigConfig,
  target: FootprintTarget,
  count: number,
  preferred: Universe,
  extend?: Group,
  exclude?: Group,
  excludeScope?: FixtureScope,
) {
  if (!isLogicalDmxUniverse(preferred) || !Number.isSafeInteger(count) || count <= 0) return;
  const type = typeof target === 'string' ? target : target.type;
  const width = typeof target === 'string' ? equipment[target].dmxFootprint : groupFootprint(target);
  if (!Number.isSafeInteger(width) || width < 1 || width > 512) return;
  const needed = count * width;
  if (needed > 512) return;
  const { claimed, exclusionIssue } = buildDmxPatch(rig, exclude, excludeScope);
  if (exclusionIssue) return;
  const canExtend =
    extend &&
    extend !== exclude &&
    extend.type === type &&
    groupFootprint(extend) === width &&
    extend.dmxUniverse === preferred;
  const next = canExtend ? extend.dmxStartChannel + extend.count * groupFootprint(extend) : undefined;
  if (next && next >= 1 && next + needed <= 513 && isFreePatch(claimed, preferred, next, needed)) {
    return { dmxUniverse: preferred, dmxStartChannel: next, extendsGroup: true };
  }
  return firstFreePatch(claimed, preferred, needed);
}

function isFreePatch(claimed: DmxPatch['claimed'], universe: Universe, start: number, width: number): boolean {
  return !claimed[universe]?.subarray(start, start + width).some(Boolean);
}

function firstFreePatch(claimed: DmxPatch['claimed'], preferred: Universe, needed: number) {
  const order: readonly Universe[] = isPhysicalDmxUniverse(preferred) ? [preferred, preferred === 1 ? 2 : 1] : [preferred];
  for (const dmxUniverse of order) {
    let consecutive = 0;
    for (let n = 1; n <= 512; n++) {
      consecutive = claimed[dmxUniverse]?.[n] ? 0 : consecutive + 1;
      if (consecutive === needed)
        return { dmxUniverse, dmxStartChannel: n - needed + 1, extendsGroup: false };
    }
  }
}

function rebaseFloorRow(origin: number, target: number, unitOverrides: FloorFxUnit['unitOverrides']) {
  let min = -MAX_RIG_COORDINATE;
  let max = MAX_RIG_COORDINATE;
  // Both the row origin and each authored offset must fit the saved coordinate range.
  for (const { pose } of unitOverrides ?? []) {
    if (!pose) continue;
    const worldX = origin + pose.x;
    min = Math.max(min, worldX - MAX_RIG_COORDINATE);
    max = Math.min(max, worldX + MAX_RIG_COORDINATE);
  }
  const x = Math.max(min, Math.min(max, target));
  if (x === origin) return { x, unitOverrides };
  return {
    x,
    unitOverrides: unitOverrides?.map(unit =>
      unit.pose ? { ...unit, pose: { ...unit.pose, x: (origin + unit.pose.x) - x } } : unit,
    ),
  };
}

export function addPatchedUnits<G extends Group>(
  rig: RigConfig,
  groups: G[],
  addition: G,
  extend?: G,
): G[] | undefined {
  const compatibleExtend =
    extend &&
    extend.type === addition.type &&
    extend.catalogId === addition.catalogId &&
    extend.dmxMode === addition.dmxMode &&
    extend.dmxChannels === addition.dmxChannels
      ? extend
      : undefined;
  const patch = allocateDmx(
    rig,
    { type: addition.type, dmxChannels: addition.dmxChannels },
    addition.count,
    compatibleExtend?.dmxUniverse ?? addition.dmxUniverse,
    compatibleExtend,
  );
  if (!patch) return;
  if (patch.extendsGroup && compatibleExtend) {
    return groups.map((g) => {
      if (g !== compatibleExtend) return g;
      const count = g.count + addition.count;
      if ('spread' in g && g.count === 1 && g.spread === 0) {
        // Leave the first emitter where the split placed it and grow to its right.
        const spread = Math.min(rig.stageWidth / 6, 2) * (count - 1);
        return { ...g, count, spread, ...rebaseFloorRow(g.x, g.x + spread / 2, g.unitOverrides) };
      }
      return { ...g, count };
    });
  }
  const next = { ...addition, dmxUniverse: patch.dmxUniverse, dmxStartChannel: patch.dmxStartChannel };
  if (compatibleExtend && 'spread' in compatibleExtend && 'spread' in next) {
    // A split address block still occupies the same evenly spaced row on the deck.
    const spacing = compatibleExtend.spread / (compatibleExtend.count + next.count - 1) || Math.min(rig.stageWidth / 6, 2);
    const left = compatibleExtend.x - compatibleExtend.spread / 2;
    const span = spacing * (compatibleExtend.count - 1);
    next.spread = spacing * (next.count - 1);
    Object.assign(next, rebaseFloorRow(next.x, left + spacing * compatibleExtend.count + next.spread / 2, next.unitOverrides));
    const remaining = {
      ...compatibleExtend, spread: span,
      ...rebaseFloorRow(compatibleExtend.x, left + span / 2, compatibleExtend.unitOverrides),
    };
    return [...groups.map(g => g === compatibleExtend ? remaining : g), next];
  }
  return [...groups, next];
}

export interface GroupModelUpdate {
  modelName: string;
  catalogId?: string;
  dmxMode?: string;
  dmxChannels?: number;
}

export type RepatchResult<G extends Group> =
  | { ok: true; moved: boolean; group: G; width: number }
  | { ok: false; reason: string };

function withModelUpdate<G extends Group>(group: G, update: GroupModelUpdate): G {
  const next: G = { ...group, modelName: update.modelName };
  const modelChanged = update.catalogId !== group.catalogId;
  if (update.catalogId !== undefined) next.catalogId = update.catalogId;
  else delete next.catalogId;
  if (update.dmxMode !== undefined) next.dmxMode = update.dmxMode;
  else delete next.dmxMode;
  if (update.dmxChannels !== undefined) next.dmxChannels = update.dmxChannels;
  else delete next.dmxChannels;
  // Switching to a different model clears stale per-model optics overrides so the new model's optics apply.
  if (modelChanged) delete next.optics;
  return next;
}

function fitsGroupPatch(group: Group, width: number, claimed: DmxPatch['claimed']) {
  const own: Partial<Record<Universe, Uint8Array>> = {};
  for (let ordinal = 0; ordinal < group.count; ordinal++) {
    const { universe, start, end } = unitAddress(group, width, ordinal);
    if (!isLogicalDmxUniverse(universe) || !Number.isInteger(start) || start < 1 || end > 512 ||
        !isFreePatch(claimed, universe, start, width)) return false;
    const used = own[universe] ??= new Uint8Array(513);
    for (let channel = start; channel <= end; channel++) {
      if (used[channel]) return false;
      used[channel] = 1;
    }
  }
  return true;
}

function findGroupPatch<G extends Group>(group: G, width: number, claimed: DmxPatch['claimed'], universes: readonly Universe[]) {
  for (const dmxUniverse of universes) {
    for (let dmxStartChannel = 1; dmxStartChannel <= 512; dmxStartChannel++) {
      const next = { ...group, dmxUniverse, dmxStartChannel };
      if (fitsGroupPatch(next, width, claimed)) return next;
    }
  }
}

/**
 * Apply a catalogue model / DMX mode change to an existing group without creating conflicts or overflows.
 * Keeps the current address if the new span fits; otherwise relocates cleanly (same universe first, then other).
 */
export function repatchGroup<G extends Group>(
  rig: RigConfig,
  group: G,
  update: GroupModelUpdate,
  scope?: FixtureScope,
): RepatchResult<G> {
  if (!isLogicalDmxUniverse(group.dmxUniverse)) return { ok: false, reason: 'Unsupported DMX universe.' };
  const width = groupFootprint({ type: group.type, dmxChannels: update.dmxChannels });
  if (!Number.isSafeInteger(width) || width < 1 || width > 512) {
    return { ok: false, reason: 'Invalid DMX channel footprint.' };
  }
  if (!group.unitOverrides?.some(unit => unit.dmxUniverse !== undefined || unit.dmxStartChannel !== undefined) &&
      width * group.count > 512) {
    return { ok: false, reason: `Not enough free channels (${width} ch × ${group.count} exceeds 512).` };
  }
  const { claimed, exclusionIssue } = buildDmxPatch(rig, group, scope);
  if (exclusionIssue) return { ok: false, reason: exclusionIssue };
  const updated = withModelUpdate(group, update);
  if (fitsGroupPatch(updated, width, claimed)) return { ok: true, moved: false, group: updated, width };
  const universe = group.dmxUniverse;
  const order = isPhysicalDmxUniverse(universe) ? [universe, universe === 1 ? 2 : 1] as const : [universe];
  const relocated = findGroupPatch(updated, width, claimed, order);
  return relocated ? { ok: true, moved: true, group: relocated, width } : {
    ok: false, reason: `Not enough free channels in ${isPhysicalDmxUniverse(universe) ? 'U1–U2' : `U${universe}`}.`,
  };
}

/** Move an existing group only to the universe explicitly selected by the operator. */
export function repatchGroupUniverse<G extends Group>(
  rig: RigConfig, group: G, scope: FixtureScope, universe: Universe,
): RepatchResult<G> {
  const width = groupFootprint(group);
  if (!isLogicalDmxUniverse(universe) || !Number.isSafeInteger(width) || width < 1 || width > 512) {
    return { ok: false, reason: 'This group does not fit in the selected universe.' };
  }
  if (universe === group.dmxUniverse) return { ok: true, moved: false, group, width };
  const { claimed, exclusionIssue } = buildDmxPatch(rig, group, scope);
  if (exclusionIssue) return { ok: false, reason: exclusionIssue };
  const preferred = { ...group, dmxUniverse: universe };
  const next = fitsGroupPatch(preferred, width, claimed) ? preferred : findGroupPatch(preferred, width, claimed, [universe]);
  return next ? { ok: true, moved: true, width, group: next } : {
    ok: false, reason: `Not enough free channels in U${universe}.`,
  };
}
