import type { RigConfig } from '../types/show';
import { fixtureGroupKey, fixtureScope, FLOOR_FIXTURE_SCOPE } from './dmxPatch';
import { getCatalogEntry, isFieldUnverified } from './equipmentCatalog';
import type { FixturePlacement } from './fixturePlacement';
import type { LinkedSelectionObject } from './linkedSelection';
import { computePowerReport, unitCircuitIndex, unitCircuitPosKey } from './powerReport';
import type { NativeStage } from './showFile';
import type { StageClass, StageOrganization } from './stageOrganization';
import { resolveStudioGeometry } from './studioGeometryCore';

export type StageOverlayMode = 'off' | 'layer' | 'class' | `field:${string}`
  | 'model' | 'universe' | 'patch' | 'phase' | 'weight';

const UNKNOWN = { label: 'Unknown / unassigned', color: '#a3aab7' };
const OTHER = { label: 'Other values', color: '#ffffff' };
const PALETTE = [
  '#56b4e9', '#e69f00', '#009e73', '#f071a8', '#f0e442', '#a795ff',
  '#ff8051', '#49dbcf', '#84bc4c', '#c1a875', '#ed6975', '#5f90ff',
];

export function stageOverlayFieldKeys(organization: StageOrganization) {
  return [...new Set(organization.members.flatMap(member => Object.keys(member.fields ?? {})))].sort();
}

function definitionLabels(definitions: readonly StageClass[] = []) {
  const counts = new Map<string, number>();
  for (const { name } of definitions) counts.set(name, (counts.get(name) ?? 0) + 1);
  const used = new Set([...counts.keys(), UNKNOWN.label, OTHER.label]);
  return new Map(definitions.map(({ id, name }, index) => {
    if (counts.get(name) === 1 && name !== UNKNOWN.label && name !== OTHER.label) return [id, name];
    let label = `${name} (${index + 1})`;
    while (used.has(label)) label += ' ·';
    used.add(label);
    return [id, label];
  }));
}

type OverlayObject = Pick<LinkedSelectionObject, 'organizationKey' | 'position' | 'fixture'>
  & Partial<Pick<LinkedSelectionObject, 'target' | 'label'>>;

/** Use the complete power report, even when a hidden fixture shares a circuit with a visible one. */
function phaseLookup(source: RigConfig, stage?: NativeStage) {
  const circuit = unitCircuitIndex(computePowerReport(source, stage));
  const { rig } = resolveStudioGeometry(source, stage?.layout);
  // Patch group IDs are local to a pod or the floor. Circuit owners are positional.
  const positions = new Map<string, string>();
  rig.trussPods.forEach((pod, podIndex) => {
    const scope = fixtureScope(pod.id);
    pod.fixtures.forEach((group, index) => {
      positions.set(fixtureGroupKey(scope, group.id), unitCircuitPosKey(podIndex, index));
    });
  });
  rig.floorFx.forEach((group, index) => {
    positions.set(fixtureGroupKey(FLOOR_FIXTURE_SCOPE, group.id), unitCircuitPosKey(null, index));
  });
  return (unit: FixturePlacement) => {
    const position = positions.get(unit.patch.groupKey);
    return position === undefined ? undefined : circuit(position, unit.index)?.phase;
  };
}

/** Supply only the objects visible in the view. Hidden entries don't consume palette slots. */
export function buildStageOverlay(
  objects: readonly OverlayObject[],
  organization: StageOrganization | undefined,
  mode: StageOverlayMode,
  rig?: RigConfig,
  stage?: NativeStage,
) {
  if (mode === 'off') return undefined;
  const byMembership = mode === 'layer' || mode === 'class' || mode.startsWith('field:');
  if (byMembership && !organization) return undefined;
  const members = new Map(byMembership ? organization?.members.map(member => [member.object, member] as const) : []);
  const labels = definitionLabels(mode === 'layer' ? organization?.layers :
    mode === 'class' ? organization?.classes : undefined);
  const phaseFor = mode === 'phase' && rig ? phaseLookup(rig, stage) : undefined;
  const values = new Map<string, string>();
  function assign(label?: string, key = label) {
    if (!key || !label) return undefined;
    values.set(key, label);
    return key;
  }
  const field = mode.slice('field:'.length);
  const assignments = objects.map(object => {
    const unit = object.fixture;
    switch (mode) {
      case 'model': {
        const name = object.target?.kind === 'model' ? object.label : unit?.group.modelName;
        return assign(name?.trim());
      }
      case 'universe':
        return unit?.patched ? assign(`Universe ${unit.universe}`, String(unit.universe)) : undefined;
      case 'patch':
        return unit && assign(unit.patch.conflict ? 'Conflict' : unit.patched ? 'Patched' : 'Invalid patch');
      case 'phase':
        return unit && assign(phaseFor?.(unit));
      case 'weight': {
        const entry = getCatalogEntry(unit?.group.catalogId);
        if (!entry || entry.weightKg === undefined || isFieldUnverified(entry, 'weightKg')) return undefined;
        if (entry.weightKg < 10) return assign('Under 10 kg', '1');
        if (entry.weightKg < 25) return assign('10 to under 25 kg', '2');
        return assign('25 kg and over', '3');
      }
    }
    const member = members.get(object.organizationKey);
    if (mode === 'layer' || mode === 'class') {
      const id = mode === 'layer' ? member?.layerId : member?.classIds?.[0];
      return id ? assign(labels.get(id), id) : undefined;
    }
    if (!member?.fields || !Object.hasOwn(member.fields, field)) return undefined;
    return assign(JSON.stringify(member.fields[field]));
  });
  const ordered = [...values.keys()].sort(mode === 'universe' ? (a, b) => Number(a) - Number(b) : undefined);
  // Authored model names can collide with the reserved legend entries.
  const legendLabels = mode === 'model' ? definitionLabels(ordered.map(name => ({ id: name, name }))) : values;
  const colors = new Map<string, string>();
  const legend = ordered.slice(0, PALETTE.length).map((key, index) => {
    const color = PALETTE[index];
    colors.set(key, color);
    return { label: legendLabels.get(key)!, color };
  });
  if (ordered.length > PALETTE.length) legend.push(OTHER);
  legend.push(UNKNOWN);
  return {
    legend,
    markers: objects.map(({ organizationKey, position }, index) => {
      const value = assignments[index];
      const color = value === undefined ? UNKNOWN.color : colors.get(value) ?? OTHER.color;
      return { organizationKey, position, color };
    }),
  };
}
