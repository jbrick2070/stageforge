import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
after(() => compiler.close());
const { buildStageOverlay, stageOverlayFieldKeys } = await compiler.ssrLoadModule('/src/data/stageOverlay.ts');
const { linkedSelectionObjects } = await compiler.ssrLoadModule('/src/data/linkedSelection.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');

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

const UNKNOWN = 'Unknown / unassigned';

// The floor and truss deliberately reuse a group ID. One floor beam conflicts with
// the first overhead unit, while its siblings have independent patch overrides.
function fixtureScene() {
  const rig = structuredClone(RIG_TEMPLATES.arena_mainstage);
  rig.trussPods = [rig.trussPods[0]];
  rig.trussPods[0].fixtures = [{
    id: 'beam', type: 'beam', modelName: 'LEDBeam 150', catalogId: 'robe-ledbeam-150',
    count: 3, dmxUniverse: 2, dmxStartChannel: 1, dmxChannels: 16, phase: 'L2',
    unitOverrides: [
      { index: 1, dmxUniverse: 16, dmxStartChannel: 17, label: 'Special' },
      { index: 2, dmxStartChannel: 500 },
    ],
  }];
  const floor = { type: 'floor_beam', x: 0, z: 1, spread: 0, count: 1, dmxUniverse: 2, phase: 'L1' };
  rig.floorFx = [
    { ...floor, id: 'beam', modelName: 'MegaPointe', catalogId: 'robe-megapointe', dmxStartChannel: 1, phase: 'L3' },
    { ...floor, id: 'profile', modelName: 'MAC Ultra', catalogId: 'martin-mac-ultra-performance', dmxStartChannel: 81 },
    { ...floor, id: 'mist', type: 'hazer', modelName: 'HZ-500', catalogId: 'hazer-oil-01', dmxStartChannel: 150 },
    { ...floor, id: 'legacy', modelName: 'MegaPointe', dmxStartChannel: 200 },
  ];
  const entries = linkedSelectionObjects(rig);
  const visible = [...entries.filter(o => o.fixture), entries.find(o => o.target.kind === 'truss')];
  return { rig, visible };
}

function markerLabels({ legend, markers }) {
  const labels = new Map(legend.map(({ color, label }) => [color, label]));
  return markers.map(marker => labels.get(marker.color));
}

test('patch and universe use per-unit overrides, conflicts and overflow without organization', () => {
  const { rig, visible } = fixtureScene();
  const patch = buildStageOverlay(visible, undefined, 'patch', rig);
  assert.deepEqual(markerLabels(patch), [
    'Conflict', 'Patched', 'Invalid patch', 'Conflict', 'Patched', 'Patched', 'Patched', UNKNOWN,
  ]);
  const universes = buildStageOverlay(visible, undefined, 'universe', rig);
  assert.deepEqual(universes.legend.map(item => item.label), ['Universe 2', 'Universe 16', UNKNOWN]);
  assert.deepEqual(markerLabels(universes), [
    UNKNOWN, 'Universe 16', UNKNOWN, UNKNOWN, 'Universe 2', 'Universe 2', 'Universe 2', UNKNOWN,
  ]);
  assert.equal(buildStageOverlay(visible, undefined, 'layer', rig), undefined);
});

test('phase uses scoped circuit assignments even for a filtered, reordered view', () => {
  const { rig, visible } = fixtureScene();
  const before = structuredClone(rig);
  const subset = [visible[3], visible[1], visible[4], visible.at(-1)];
  const overlay = buildStageOverlay(subset, undefined, 'phase', rig);
  assert.deepEqual(markerLabels(overlay), ['L3', 'L2', 'L1', UNKNOWN]);
  assert.deepEqual(overlay.markers.map(m => m.organizationKey), subset.map(o => o.organizationKey));
  assert.deepEqual(overlay.markers.map(m => m.position), subset.map(o => o.position));
  assert.deepEqual(rig, before);
});

test('weight uses verified catalogue values only, never guesses from the model name', () => {
  const { rig, visible } = fixtureScene();
  const weights = buildStageOverlay([visible[0], ...visible.slice(3)], undefined, 'weight', rig);
  // The hazer has an unverified weight. The last beam has a known name but no catalogue ID.
  assert.deepEqual(markerLabels(weights), ['Under 10 kg', '10 to under 25 kg', '25 kg and over', UNKNOWN, UNKNOWN, UNKNOWN]);
});

test('model groups by fixture model or named 3D model and distinguishes reserved labels', () => {
  const { rig, visible } = fixtureScene();
  const models = ['  Arch  ', '   ', UNKNOWN, 'Other values'].map((label, index) => ({
    ...objects('model:' + index)[0], target: { kind: 'model', id: String(index) }, label,
  }));
  const items = [visible[1], visible[3], visible[6], visible.at(-1), ...models];
  const overlay = buildStageOverlay(items, undefined, 'model', rig);
  const labels = markerLabels(overlay);
  assert.deepEqual(labels.slice(0, 6), ['LEDBeam 150', 'MegaPointe', 'MegaPointe', UNKNOWN, 'Arch', UNKNOWN]);
  assert.notEqual(labels[6], UNKNOWN);
  assert.notEqual(labels[7], 'Other values');
  assert.equal(new Set(overlay.legend.map(item => item.label)).size, overlay.legend.length);
  assert.deepEqual(buildStageOverlay(items.toReversed(), undefined, 'model', rig).legend, overlay.legend);
});
