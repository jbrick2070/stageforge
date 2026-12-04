import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
test.after(async () => vite.close());

const {
  LUX_MAX_CELLS_DESKTOP, LUX_MAX_CELLS_PHONE, buildLuxOccluders, buildLuxReceiverGrid,
  evaluateLuxCell, evaluateLuxGrid, luxColorForCell,
} = await vite.ssrLoadModule('/src/data/luxOverlay.ts');
const { estimateIlluminanceLux } = await vite.ssrLoadModule('/src/data/measure.ts');
const { RIG_TEMPLATES } = await vite.ssrLoadModule('/src/data/presets.ts');

const rig = { ...RIG_TEMPLATES.blank_stage, platforms: undefined, stageWidth: 0.5, stageDepth: 0.5, stageHeight: 1 };
const grid = buildLuxReceiverGrid(rig);
const deckBoxes = buildLuxOccluders(rig);
const head = {
  lensOrigin: { x: 0, y: 7, z: 0 },
  direction: { x: 0, y: -1, z: 0 },
  beamAngleDeg: 10,
  dimmer: 0.75,
  lumens: 3000,
  visible: true,
};

test('D7 on-axis cell agrees with the Measure HUD estimator and its own deck does not occlude it', () => {
  assert.deepEqual(grid.cells[0].position, { x: 0, y: 1, z: 0 });
  assert.deepEqual(grid.cells[0].normal, { x: 0, y: 1, z: 0 });
  const result = evaluateLuxGrid(grid, [head], deckBoxes);
  const expected = estimateIlluminanceLux(head.lumens, head.beamAngleDeg, 6, 0, head.dimmer);
  assert.ok(Math.abs(result.cells[0].lux - expected) < 1e-6);
  assert.equal(result.maxLux, result.cells[0].lux);
  assert.equal(result.meanLitLux, result.cells[0].lux);
  assert.equal(result.peakCell, result.cells[0]);
  assert.equal(result.characterizedFixtures, 1);
  assert.equal(result.occludedRays, 0);
  assert.equal(luxColorForCell(result.cells[0], result.maxLux).state, 'lit');
});

test('D7 adds two equal characterized fixtures and ignores locally hidden or inactive heads', () => {
  const one = evaluateLuxGrid(grid, [head], deckBoxes);
  const two = evaluateLuxGrid(grid, [head, { ...head }, { ...head, visible: false }, { ...head, dimmer: 0 }], deckBoxes);
  assert.equal(two.cells[0].lux, one.cells[0].lux * 2);
  assert.equal(two.characterizedFixtures, 2);
  assert.equal(two.litCells, 1);
});

test('D7 classifies dark, missing-lumens, and mixed coverage separately', () => {
  const dark = evaluateLuxGrid(grid, [{ ...head, direction: { x: 1, y: 0, z: 0 } }], deckBoxes);
  const unknownHead = { ...head, lumens: null };
  const unknown = evaluateLuxGrid(grid, [unknownHead], deckBoxes);
  const mixed = evaluateLuxGrid(grid, [head, unknownHead], deckBoxes);
  assert.equal(dark.cells[0].lux, 0);
  assert.equal(dark.cells[0].unknownLumensHits, 0);
  assert.equal(dark.outOfBeamCells, 1);
  assert.equal(unknown.cells[0].lux, 0);
  assert.equal(unknown.cells[0].unknownLumensHits, 1);
  assert.equal(unknown.unknownOnlyCells, 1);
  assert.equal(unknown.unknownLumensFixtures, 1);
  assert.equal(mixed.cells[0].lux, evaluateLuxGrid(grid, [head], deckBoxes).maxLux);
  assert.equal(mixed.cells[0].unknownLumensHits, 1);
  assert.equal(mixed.mixedUnknownCells, 1);
  const darkColor = luxColorForCell(dark.cells[0], 100);
  const unknownColor = luxColorForCell(unknown.cells[0], 100);
  const mixedColor = luxColorForCell(mixed.cells[0], 100);
  assert.equal(darkColor.state, 'dark');
  assert.equal(darkColor.hatch, null);
  assert.equal(unknownColor.state, 'unknown');
  assert.ok(unknownColor.hatch);
  assert.notDeepEqual(unknownColor.color, darkColor.color);
  assert.equal(mixedColor.state, 'mixed');
  assert.ok(mixedColor.hatch);
});

test('D7 rejects grazing, rear-facing, near, and occluded rays while accepting 0.5 m throw', () => {
  const grazing = { ...head, lensOrigin: { x: 8, y: 1.2, z: 0 }, direction: { x: -8, y: -0.2, z: 0 } };
  const rear = { ...head, lensOrigin: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 1, z: 0 } };
  const near = { ...head, lensOrigin: { x: 0, y: 1.499, z: 0 } };
  const boundary = { ...head, lensOrigin: { x: 0, y: 1.5, z: 0 } };
  const scenic = { minX: -0.2, maxX: 0.2, minY: 2, maxY: 3, minZ: -0.2, maxZ: 0.2 };
  const behindLens = { ...scenic, minY: 8, maxY: 9 };
  const blocked = evaluateLuxGrid(grid, [head, { ...head, lumens: null }], [...deckBoxes, scenic]);
  assert.equal(blocked.occludedRays, 2);
  assert.equal(blocked.cells[0].lux, 0);
  assert.equal(blocked.cells[0].unknownLumensHits, 0);
  for (const fixture of [grazing, rear, near]) {
    const { lux, unknownLumensHits } = evaluateLuxCell(grid.cells[0], [fixture, { ...fixture, lumens: null }], []);
    assert.equal(lux, 0);
    assert.equal(unknownLumensHits, 0);
  }
  const expected = estimateIlluminanceLux(head.lumens, head.beamAngleDeg, 0.5, 0, head.dimmer);
  assert.equal(evaluateLuxCell(grid.cells[0], [boundary], [behindLens]).lux, expected);
});

test('D7 receiver tops follow the authored deck and riser overlap and hidden layers', () => {
  const platforms = [
    { id: 'deck', name: 'Deck', x: 0, z: 0, width: 2, depth: 2, height: 1 },
    { id: 'riser', name: 'Riser', x: 0, z: 0, width: 1, depth: 1, height: 2 },
  ];
  const platformRig = { ...rig, platforms };
  const layered = buildLuxReceiverGrid(platformRig);
  assert.equal(layered.receiverAreaM2, 4);
  assert.equal(layered.surfaceCount, 2);
  assert.equal(layered.cellCount, 16);
  assert.equal(layered.cells.filter(cell => cell.position.y === 2).length, 4);
  assert.ok(layered.cells.filter(cell => cell.position.y === 1)
    .every(({ position: { x, z } }) => Math.abs(x) > 0.5 || Math.abs(z) > 0.5));
  const hidden = new Set(['deck:riser']);
  const filtered = buildLuxReceiverGrid(platformRig, { hidden });
  assert.equal(filtered.surfaceCount, 1);
  assert.ok(filtered.cells.every(cell => cell.position.y === 1));
  assert.equal(buildLuxOccluders(platformRig, undefined, { hidden }).length, 1);
  assert.equal(buildLuxReceiverGrid({ ...rig, platforms: [] }).cellCount, 0);
});

test('D7 builds a conservative AABB from a yawed authored wall and respects its visibility', () => {
  const stage = {
    format: 'stageforge-native-stage', version: 1,
    walls: [{ id: 'scenic-led', x: 0, y: 3, z: 0, yaw: 45, width: 2, height: 2 }], screenEvents: [],
  };
  const boxes = buildLuxOccluders(rig, stage);
  const wall = boxes.find(box => box.minY === 2);
  assert.ok(wall && wall.maxX > 0.7 && wall.maxZ > 0.7);
  assert.equal(evaluateLuxGrid(grid, [head], boxes).occludedRays, 1);
  const filtered = buildLuxOccluders(rig, stage, { hidden: new Set(['wall:scenic-led']) });
  assert.ok(evaluateLuxGrid(grid, [head], filtered).maxLux > 0);
});

test('D7 applies desktop and phone caps before allocating cells on large stages', () => {
  for (const venue of ['arena', 'festival']) {
    const large = { ...rig, venue, stageWidth: 150, stageDepth: 90 };
    const phone = buildLuxReceiverGrid(large, { phone: true });
    const desktop = buildLuxReceiverGrid(large);
    assert.ok(phone.capped && desktop.capped);
    assert.ok(phone.cellCount <= LUX_MAX_CELLS_PHONE);
    assert.ok(desktop.cellCount <= LUX_MAX_CELLS_DESKTOP);
    assert.ok(phone.cellSizeM > desktop.cellSizeM);
    assert.equal(phone.receiverAreaM2, 150 * 90);
    assert.equal(phone.cellCount, phone.cells.length);
    assert.deepEqual(buildLuxReceiverGrid(large, { phone: true }), phone);
  }
});

test('D7 caps direct solver input even if it has more exposed surfaces than the cell budget', () => {
  const platforms = Array.from({ length: LUX_MAX_CELLS_PHONE + 1 }, (_, index) => ({
    id: `platform-${index}`, name: `Platform ${index}`, x: index, z: 0, width: 0.5, depth: 0.5, height: 1,
  }));
  const capped = buildLuxReceiverGrid({ ...rig, platforms }, { phone: true });
  assert.equal(capped.cellCount, LUX_MAX_CELLS_PHONE);
  assert.equal(capped.surfaceCount, LUX_MAX_CELLS_PHONE);
  assert.equal(capped.capped, true);
});
