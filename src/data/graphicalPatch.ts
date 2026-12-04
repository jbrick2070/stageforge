import { fixtureGroupKey, fixtureScope, FLOOR_FIXTURE_SCOPE, fixtureInterchangeKey, fixtureUnitKey, fixtureUnitOverride, fixtureOverrideId, formatDmxLabel,
  type DmxPatch, type FixturePatchUnit } from './dmxPatch';
import { isLogicalDmxUniverse, type LogicalDmxUniverse } from './dmxUniverses';

export type PatchAddress = { universe: LogicalDmxUniverse; start: number };
export type PatchDraft = ReadonlyMap<string, PatchAddress>;
export const patchUnitKey = (unit: FixturePatchUnit) => fixtureUnitKey(unit.scope, unit.groupId, unit.ordinal);
type Slots = Map<LogicalDmxUniverse, Uint16Array>;

function slotsFor(slots: Slots, universe: LogicalDmxUniverse) {
  let channels = slots.get(universe);
  if (!channels) slots.set(universe, channels = new Uint16Array(513));
  return channels;
}

function claim(slots: Slots, { universe, start }: PatchAddress, width: number) {
  if (!isLogicalDmxUniverse(universe)) return;
  const channels = slotsFor(slots, universe);
  for (let n = Math.max(1, Math.ceil(start)); n <= Math.min(512, start + width - 1); n++) channels[n]++;
}

function occupied(patch: DmxPatch, excluded: ReadonlySet<string>, draft?: PatchDraft) {
  const slots: Slots = new Map();
  for (const unit of patch.units) {
    const key = patchUnitKey(unit);
    if (!excluded.has(key)) claim(slots, draft?.get(key) ?? unit, unit.width);
  }
  return slots;
}

export function patchDraftIssues(patch: DmxPatch, draft: PatchDraft) {
  if (!draft.size) return new Map(patch.units.map(unit => [patchUnitKey(unit), unit]));
  const slots = occupied(patch, new Set(), draft);
  return new Map(patch.units.map(unit => {
    const key = patchUnitKey(unit);
    const { universe, start } = draft.get(key) ?? unit;
    const end = start + unit.width - 1;
    const conflict = slots.get(universe)?.subarray(Math.max(1, Math.ceil(start)), Math.max(1, Math.min(513, end + 1)))
      .some(count => count > 1) ?? false;
    return [key, {
      unsupportedUniverse: !isLogicalDmxUniverse(universe), conflict,
      overflow: !Number.isInteger(start) || start < 1 || end > 512,
    }];
  }));
}

export function validatePatchDraft(patch: DmxPatch, draft: PatchDraft): string | undefined {
  const slots = occupied(patch, new Set(draft.keys()));
  const units = new Map(patch.units.map(unit => [patchUnitKey(unit), unit]));
  for (const [key, address] of draft) {
    const unit = units.get(key);
    if (!unit) return 'A fixture in this proposal is no longer in the patch.';
    const { universe, start } = address;
    if (!isLogicalDmxUniverse(universe)) return 'Choose a universe from U1 to U16.';
    if (!Number.isInteger(start) || start < 1 || start + unit.width - 1 > 512) {
      return `A ${unit.width}-channel fixture needs consecutive slots within 001–512.`;
    }
    const channels = slotsFor(slots, universe);
    const conflict = channels.subarray(start, start + unit.width).findIndex(Boolean);
    if (conflict !== -1) return `${formatDmxLabel(universe, start + conflict)} is occupied.`;
    claim(slots, address, unit.width);
  }
}

export function proposePatchAddress(
  patch: DmxPatch, draft: PatchDraft, unit: FixturePatchUnit, address: PatchAddress,
): { draft: PatchDraft; reason?: never } | { reason: string } {
  const next = new Map(draft);
  const key = patchUnitKey(unit);
  next.set(key, address);
  const reason = validatePatchDraft(patch, next);
  if (reason) return { reason };
  // Validate the placement even when it would remove a staged change.
  if (address.universe === unit.universe && address.start === unit.start) next.delete(key);
  return { draft: next };
}

export function firstFitPatch(
  patch: DmxPatch, draft: PatchDraft, selected: ReadonlySet<string>, allowed: readonly LogicalDmxUniverse[],
): { draft: PatchDraft } | { reason: string } {
  if (!selected.size) return { reason: 'Select fixtures to allocate.' };
  const units = patch.units.filter(unit => selected.has(patchUnitKey(unit)));
  if (units.length !== selected.size) return { reason: 'A selected fixture is no longer in the patch.' };
  const universes = [...new Set(allowed)].filter(isLogicalDmxUniverse).sort((a, b) => a - b);
  if (!universes.length) return { reason: 'Select at least one allocation universe.' };
  const slots = occupied(patch, selected, draft);
  const next = new Map(draft);
  // Resolve fixtures in rig order, then scan universes and start channels in ascending order.
  for (const unit of units) {
    const key = patchUnitKey(unit);
    let address: PatchAddress | undefined;
    for (const universe of universes) {
      const channels = slotsFor(slots, universe);
      let run = 0;
      for (let n = 1; n <= 512; n++) {
        run = channels[n] ? 0 : run + 1;
        if (run === unit.width) {
          address = { universe, start: n - run + 1 };
          break;
        }
      }
      if (address) break;
    }
    if (!address) return { reason: `No ${unit.width} consecutive free slots in ${universes.map(u => `U${u}`).join(', ')}. Allocation discarded.` };
    claim(slots, address, unit.width);
    if (address.universe === unit.universe && address.start === unit.start) next.delete(key);
    else next.set(key, address);
  }
  const reason = validatePatchDraft(patch, next);
  return reason ? { reason } : { draft: next };
}

export function commitPatchDraft(patch: DmxPatch, draft: PatchDraft, legacyUuids?: Readonly<Record<string, string>>) {
  const reason = validatePatchDraft(patch, draft);
  if (reason) throw new Error(reason);
  if (!draft.size) return patch.rig;
  const claimedIds = new Set(patch.units.map(unit => unit.unitId));
  const replacements = new Map(patch.rows.flatMap(({ group, units }) => {
    const edits = units.flatMap(unit => {
      const address = draft.get(patchUnitKey(unit));
      if (!address) return [];
      const previous = fixtureUnitOverride(group, unit.ordinal);
      const legacy = legacyUuids?.[fixtureInterchangeKey(unit.scope, unit.groupId, unit.ordinal)];
      const unitId = fixtureOverrideId(previous?.unitId, claimedIds, legacy);
      claimedIds.add(unitId.toUpperCase());
      return [{ ...previous, index: unit.ordinal, unitId, dmxUniverse: address.universe, dmxStartChannel: address.start }];
    });
    if (!edits.length) return [];
    const edited = new Set(edits.map(unit => unit.index));
    const unitOverrides = [...(group.unitOverrides ?? []).filter(unit => !edited.has(unit.index)), ...edits]
      .sort((a, b) => a.index - b.index);
    return [[units[0].groupKey, unitOverrides] as const];
  }));
  const { rig } = patch;
  return {
    ...rig,
    trussPods: rig.trussPods.map(pod => {
      const scope = fixtureScope(pod.id);
      const fixtures = pod.fixtures.map(group => {
        const unitOverrides = replacements.get(fixtureGroupKey(scope, group.id));
        return unitOverrides ? { ...group, unitOverrides } : group;
      });
      return fixtures.some((group, index) => group !== pod.fixtures[index]) ? { ...pod, fixtures } : pod;
    }),
    floorFx: rig.floorFx.map(group => {
      const unitOverrides = replacements.get(fixtureGroupKey(FLOOR_FIXTURE_SCOPE, group.id));
      return unitOverrides ? { ...group, unitOverrides } : group;
    }),
  };
}
