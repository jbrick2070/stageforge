import type { LinkedSelectionObject } from './linkedSelection';
import type { StageClass, StageOrganization } from './stageOrganization';

export type StageOverlayMode = 'off' | 'layer' | 'class' | `field:${string}`;

const UNKNOWN = { label: 'Unknown / unassigned', color: '#a3aab7' };
const OTHER = { label: 'Other values', color: '#ffffff' };
const PALETTE = [
  '#56b4e9', '#e69f00', '#009e73', '#f071a8', '#f0e442', '#a795ff',
  '#ff8051', '#49dbcf', '#84bc4c', '#c1a875', '#ed6975', '#5f90ff',
];

export function stageOverlayFieldKeys(organization: StageOrganization) {
  return [...new Set(organization.members.flatMap(member => Object.keys(member.fields ?? {})))].sort();
}

function definitionLabels(definitions: readonly StageClass[]) {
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

type OverlayObject = Pick<LinkedSelectionObject, 'organizationKey' | 'position'>;

/** Supply only the objects visible in the view. Hidden entries don't consume palette slots. */
export function buildStageOverlay(
  objects: readonly OverlayObject[],
  organization: StageOrganization | undefined,
  mode: StageOverlayMode,
) {
  if (mode === 'off' || !organization) return undefined;
  const members = new Map(organization.members.map(member => [member.object, member]));
  const labels = definitionLabels(mode === 'layer' ? organization.layers :
    mode === 'class' ? organization.classes : []);
  const values = new Map<string, string>();
  const field = mode.slice('field:'.length);
  const assignments = objects.map(object => {
    const member = members.get(object.organizationKey);
    if (mode === 'layer' || mode === 'class') {
      const id = mode === 'layer' ? member?.layerId : member?.classIds?.[0];
      const label = id && labels.get(id);
      if (!id || !label) return undefined;
      values.set(id, label);
      return id;
    }
    if (!member?.fields || !Object.hasOwn(member.fields, field)) return undefined;
    const value = JSON.stringify(member.fields[field]);
    values.set(value, value);
    return value;
  });
  const ordered = [...values.keys()].sort();
  const colors = new Map<string, string>();
  const legend = ordered.slice(0, PALETTE.length).map((key, index) => {
    const color = PALETTE[index];
    colors.set(key, color);
    return { label: values.get(key)!, color };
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
