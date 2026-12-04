import { getCatalogEntry, isFieldUnverified } from './equipmentCatalog';
import { computePowerReport, unitCircuitIndex, unitCircuitPosKey } from './powerReport';
import { organizationObjects, organizationView, type CustomFieldValue, type LayerView, type StageClass } from './stageOrganization';
import { resolveStudioGeometry } from './studioGeometry';
import type { FixturePlacement } from './fixturePlacement';
import type { NativeStage } from './showFile';
import type { RigConfig } from '../types/show';

export type StageOverlayMode = 'off' | 'layer' | 'class' | 'universe' | 'field' | 'model' | 'phase' | 'weight' | 'patch';
export interface StageOverlay { mode: StageOverlayMode; field?: string }
export const NO_STAGE_OVERLAY: StageOverlay = { mode: 'off' };

const UNKNOWN = { key: '', label: 'Unknown / unassigned', color: '#a3aab7' };
const OTHER = { key: '*', label: 'Other values', color: '#ffffff' };
const COLORS = [
  '#56b4e9', '#e69f00', '#009e73', '#f071a8', '#f0e442', '#a795ff',
  '#ff8051', '#49dbcf', '#84bc4c', '#c1a875', '#ed6975', '#5f90ff',
];

function definitionLabels(definitions: readonly StageClass[] = []) {
  const counts = new Map<string, number>();
  for (const { name } of definitions) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Map(definitions.map(({ id, name }, index) =>
    [id, counts.get(name)! > 1 ? `${name} (${index + 1})` : name]));
}

export function buildStageOverlay(rig: RigConfig, stage: NativeStage | undefined, view: LayerView, overlay: StageOverlay) {
  const { hidden, members } = organizationView(stage?.organization, view);
  const layers = overlay.mode === 'layer' ? definitionLabels(stage?.organization?.layers) : undefined;
  const classes = overlay.mode === 'class' ? definitionLabels(stage?.organization?.classes) : undefined;
  const groupPositions = new Map<FixturePlacement['group'], string>();
  const circuit = overlay.mode === 'phase' ? unitCircuitIndex(computePowerReport(rig, stage)) : undefined;
  if (circuit) {
    const resolved = resolveStudioGeometry(rig, stage?.layout).rig;
    resolved.trussPods.forEach((pod, podIndex) => pod.fixtures.forEach(
      (group, groupIndex) => groupPositions.set(group, unitCircuitPosKey(podIndex, groupIndex)),
    ));
    resolved.floorFx.forEach((group, groupIndex) => groupPositions.set(group, unitCircuitPosKey(null, groupIndex)));
  }
  const entries = new Map<string, string>();
  function keyFor(id: CustomFieldValue | undefined, label = id === undefined ? '' : String(id)) {
    if (id === undefined) return '';
    const key = JSON.stringify(id);
    entries.set(key, label);
    return key;
  }
  const objects = organizationObjects(rig, stage, 'all');
  const markers = objects.map(object => {
    const member = members.get(object.key);
    const unit = object.fixture;
    let key = '';
    switch (overlay.mode) {
      case 'layer': {
        const id = member?.layerId;
        if (id) key = keyFor(id, layers?.get(id));
        break;
      }
      case 'class': {
        const id = member?.classIds?.[0];
        if (id) key = keyFor(id, classes?.get(id));
        break;
      }
      case 'field': {
        const fields = member?.fields;
        const value = overlay.field && fields && Object.hasOwn(fields, overlay.field) ? fields[overlay.field] : undefined;
        key = keyFor(value, typeof value === 'string' ? JSON.stringify(value) : undefined);
        break;
      }
      case 'universe':
        if (unit?.patched) key = keyFor(unit.universe, `Universe ${unit.universe}`);
        break;
      case 'patch':
        if (unit) key = keyFor(unit.patch.conflict ? 'Conflict' : unit.patched ? 'Patched' : 'Invalid patch');
        break;
      case 'model':
        key = keyFor(unit?.group.modelName);
        break;
      case 'phase':
        if (unit && circuit) key = keyFor(circuit(groupPositions.get(unit.group) ?? '', unit.index)?.phase);
        break;
      case 'weight': {
        const equipment = getCatalogEntry(unit?.group.catalogId);
        if (equipment && equipment.weightKg !== undefined && !isFieldUnverified(equipment, 'weightKg')) {
          const kg = equipment.weightKg;
          key = keyFor(kg < 10 ? 'Under 10 kg' : kg < 25 ? '10 to under 25 kg' : '25 kg and over');
        }
        break;
      }
    }
    return { object: object.key, position: object.position, key };
  });

  const ordered = [...entries.keys()].sort();
  const legend = ordered.slice(0, COLORS.length).map((key, index) =>
    ({ key, label: entries.get(key)!, color: COLORS[index] }));
  const colors = new Map(legend.map(entry => [entry.key, entry.color]));
  if (ordered.length > COLORS.length) legend.push(OTHER);
  legend.push(UNKNOWN);
  return {
    legend,
    markers: markers.filter(marker => !hidden.has(marker.object)).map(marker => ({ ...marker, color: !marker.key ? UNKNOWN.color : colors.get(marker.key) ?? OTHER.color })),
  };
}
