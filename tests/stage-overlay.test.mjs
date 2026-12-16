import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStageOverlay, stageOverlayFieldKeys } from '../src/data/stageOverlay.ts';

const objects = (...keys) => keys.map((organizationKey, index) => ({
  organizationKey,
  position: { x: index, y: 1, z: 2 },
}));

test('layers and first assigned classes use authored IDs and disambiguate duplicate names', () => {
  const organization = {
    layers: [{ id: '1', name: 'Rig' }, { id: '2', name: 'Rig' }, { id: '3', name: 'Rig (1)', parentId: '1' }],
    classes: [{ id: '4', name: 'Front' }, { id: '5', name: 'Front' }],
    members: [
      { object: 'wall', layerId: '1', classIds: ['5', '4'] },
      { object: 'fixture', layerId: '2', classIds: ['4', '5'] },
      { object: 'model', layerId: '3' },
    ],
  };
  const visible = objects('wall', 'fixture', 'model', 'unassigned');
  const layer = buildStageOverlay(visible, organization, 'layer');
  assert.equal(new Set(layer.legend.map(entry => entry.label)).size, 4);
  assert.equal(new Set(layer.markers.map(marker => marker.color)).size, 4);
  assert.equal(layer.legend.at(-1).label, 'Unknown / unassigned');
  assert.deepEqual(layer.markers[2].position, visible[2].position);
  const byClass = buildStageOverlay(visible, organization, 'class');
  assert.deepEqual(byClass.legend.map(entry => entry.label), ['Front (1)', 'Front (2)', 'Unknown / unassigned']);
  assert.equal(byClass.markers[0].color, byClass.legend[1].color);
  assert.equal(byClass.markers[1].color, byClass.legend[0].color);
  assert.equal(byClass.markers[2].color, byClass.legend[2].color);
  assert.equal(buildStageOverlay(visible, organization, 'off'), undefined);
});

test('custom field values are typed, visible, bounded and deterministic', () => {
  const values = ['', false, 'false', 0, '0', ...Array.from({ length: 13 }, (_, n) => 'value ' + n)];
  const visible = objects(...values.map((_, n) => String(n)), 'missing');
  const organization = {
    layers: [], classes: [],
    members: [
      ...values.map((value, n) => ({ object: String(n), fields: { priority: value } })),
      { object: 'hidden', fields: { priority: '! hidden', extra: 0 } },
    ],
  };
  const field = buildStageOverlay(visible, organization, 'field:priority');
  assert.deepEqual(stageOverlayFieldKeys(organization), ['extra', 'priority']);
  assert.equal(field.legend.length, 14);
  assert.deepEqual(field.legend.slice(-2).map(entry => entry.label), ['Other values', 'Unknown / unassigned']);
  const typed = buildStageOverlay(visible.slice(0, 5), organization, 'field:priority');
  assert.deepEqual(typed.legend.map(entry => entry.label), ['""', '"0"', '"false"', '0', 'false', 'Unknown / unassigned']);
  assert.ok(field.markers.some(marker => marker.color === field.legend.at(-2).color));
  assert.equal(field.markers.at(-1).color, field.legend.at(-1).color);
  assert.ok(!field.legend.some(entry => entry.label.includes('hidden')));
  assert.deepEqual(buildStageOverlay(visible.toReversed(), organization, 'field:priority').legend, field.legend);
  assert.deepEqual(buildStageOverlay(visible, organization, 'field:toString').legend, field.legend.slice(-1));
});
