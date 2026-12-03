import { buildDmxPatch, DMX_CHANNELS } from './dmxPatch';
import { formatCsv } from './csv';
import type { RigConfig } from '../types/show';

export function patchCsv(rig: RigConfig) {
  const patch = buildDmxPatch(rig);
  const lines: (string | number)[][] = [['Location', 'Group ID', 'Fixture', 'Unit', 'Universe', 'Address', 'Offset', 'Function', 'Output']];
  const includeLabels = patch.units.some(unit => unit.label || unit.fixtureId);
  if (includeLabels) lines[0].push('Fixture label', 'Original FixtureID');
  for (const { group, location, width, units } of patch.rows) {
    for (const record of units) {
      for (let offset = 0; offset < width; offset++) {
        const row = [location, group.id, group.modelName, record.ordinal + 1, record.universe,
          record.start + offset, offset + 1, DMX_CHANNELS[group.type][offset] ?? 'Reserved', record.effectiveStart ? 'Enabled' : 'Disabled'];
        if (includeLabels) row.push(record.label ?? '', record.fixtureId ?? '');
        lines.push(row);
      }
    }
  }
  return formatCsv(lines, { quoteAll: true });
}
