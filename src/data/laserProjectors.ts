import type { FloorFxUnit, LaserResolution, MountedFixtureGroup, RigConfig, ShowState } from '../types/show';
import { buildDmxPatch, fixtureScope, fixtureUnitOverride, formatDmxLabel } from './dmxPatch';

export const LASER_RESOLUTIONS: LaserResolution[] = [8, 16, 48, 96];
export const DEFAULT_LASER_RESOLUTION: LaserResolution = 48;
export const DEFAULT_LASER_COLORS = ['#00f0ff', '#ff00aa'] as const;

export function laserProjectorKeys(podId: string | null, group: MountedFixtureGroup | FloorFxUnit, index: number) {
  const ordinalKey = JSON.stringify([podId, group.id, index + 1]);
  const id = fixtureUnitOverride(group, index)?.unitId;
  return { key: id ? `unit:${id.toUpperCase()}` : ordinalKey, ordinalKey };
}

export function projectorValue<T>(values: Readonly<Record<string, T>> | undefined, { key, ordinalKey }: ReturnType<typeof laserProjectorKeys>) {
  return values?.[key] ?? values?.[ordinalKey];
}

function laserGroups(rig: RigConfig) {
  return [
    ...rig.trussPods.flatMap(pod => pod.fixtures.filter(g => g.type === 'laser')
      .map(group => ({ podId: pod.id as string | null, location: pod.name, group }))),
    ...rig.floorFx.filter(g => g.type === 'floor_laser').map(group => ({ podId: null, location: 'Floor', group })),
  ];
}

export function laserProjectors(rig: RigConfig) {
  const groups = laserGroups(rig);
  if (!groups.length) return [];
  const patch = buildDmxPatch(rig);
  return groups.flatMap(({ podId, location, group }) => Array.from({ length: group.count }, (_, i) => {
    const unit = patch.unitFor(group, i, fixtureScope(podId))!;
    const patchLabel = unit.effectiveStart ? formatDmxLabel(unit.universe, unit.effectiveStart) : 'Unpatched';
    return {
      ...laserProjectorKeys(podId, group, i),
      label: `${unit.label ?? `${location} · ${group.modelName} #${i + 1}`} · ${patchLabel}`,
      catalogId: group.catalogId,
      dmxMode: group.dmxMode,
    };
  }));
}

/** Only a surviving unit may carry a setting or audio target across a rig edit. */
export function laserReferenceTransition(previous: RigConfig, next: RigConfig) {
  const references = (rig: RigConfig) => laserGroups(rig).flatMap(({ podId, group }) =>
    Array.from({ length: group.count }, (_, index) => laserProjectorKeys(podId, group, index)));
  const before = references(previous);
  const after = references(next);
  const byOrdinal = new Map(after.map(unit => [unit.ordinalKey, unit.key]));
  if (before.every(({ key, ordinalKey }) => byOrdinal.get(ordinalKey) === key)) return undefined;
  const previousKeys = new Set(before.map(unit => unit.key));
  const nextKeys = new Set(after.map(unit => unit.key));
  const keys = new Map<string, string>();
  for (const { key, ordinalKey } of before) {
    const retained = key === ordinalKey ? byOrdinal.get(ordinalKey) : key;
    if (!retained || !nextKeys.has(retained)) continue;
    // A legacy slot can gain an ID on first edit, but it cannot claim another existing unit.
    if (key === ordinalKey && retained !== key && previousKeys.has(retained)) continue;
    keys.set(key, retained);
    keys.set(ordinalKey, retained);
  }
  return keys;
}

export function remapLaserReferences<T extends Partial<ShowState>>(look: T, keys?: ReadonlyMap<string, string>): T {
  if (!keys) return look;
  const projectors = look.laser?.projectors;
  const mappings = look.audioMap?.mappings;
  let result = look;
  if (projectors && Object.keys(projectors).some(key => keys.get(key) !== key)) {
    const retained = Object.fromEntries(Object.entries(projectors).flatMap(([key, value]) => {
      const target = keys.get(key);
      // Prefer an explicit durable setting over a legacy key for the same unit.
      return target && (target === key || !Object.hasOwn(projectors, target)) ? [[target, value]] : [];
    }));
    result = { ...look, laser: { ...look.laser, projectors: Object.keys(retained).length ? retained : undefined } };
  }
  if (mappings?.some(({ target }) => target.projectorKey && keys.get(target.projectorKey) !== target.projectorKey)) {
    result = { ...result, audioMap: { mappings: mappings.flatMap(mapping => {
      const key = mapping.target.projectorKey;
      if (!key) return [mapping];
      const projectorKey = keys.get(key);
      return projectorKey ? [{ ...mapping, target: { ...mapping.target, projectorKey } }] : [];
    }) } };
  }
  return result;
}
