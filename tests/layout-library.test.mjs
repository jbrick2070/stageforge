import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const load = path => vite.ssrLoadModule('/src/data/' + path + '.ts');
const { LAYOUT_LIBRARY } = await load('layoutLibrary');
const { encodeEasyRecipe, prepareSharedBuild } = await load('easyShare');
const { INITIAL_SHOW_STATE } = await load('showSeed');
const { recipeFromRig } = await load('easyBuild');
const { parseRigJson } = await load('rigImport');
const { buildDmxPatch } = await load('dmxPatch');
const { placeFixtures } = await load('fixturePlacement');

test('library has distinct stage or fixture layouts independent of palettes and display titles', () => {
  assert.equal(LAYOUT_LIBRARY.length, 120);
  assert.equal(new Set(LAYOUT_LIBRARY.map(entry => entry.id)).size, LAYOUT_LIBRARY.length);
  assert.equal(new Set(LAYOUT_LIBRARY.map(entry => entry.category)).size, 10);
  const footprint = (row) => row.replace(/[^.]/g, 'x');
  const signatures = LAYOUT_LIBRARY.map(({ recipe: r }) => JSON.stringify([
    r.truss, r.stage, r.rows.map(footprint), footprint(r.floor),
    (r.pieces ?? []).map(piece => JSON.stringify(piece.slice(1))).sort(),
  ]));
  assert.equal(new Set(signatures).size, signatures.length);
});

test('every built-in layout preserves pieces and fixture placement on share and remix', () => {
  for (const { title, recipe } of LAYOUT_LIBRARY) {
    const shared = prepareSharedBuild(encodeEasyRecipe(recipe));
    assert.deepEqual(shared.recipe, recipe, title);
    const rig = parseRigJson(JSON.stringify(shared.rig), 16, 2);
    const patch = buildDmxPatch(rig);
    assert.ok(patch.units.length > 0, title);
    const placements = placeFixtures(rig, patch);
    assert.equal(placements.length, patch.units.length, title);
    assert.ok(placements.every(p => p.patched && p.universe === 1 &&
      Number.isFinite(p.position.x + p.position.y + p.position.z)), title);
    const look = {
      ...INITIAL_SHOW_STATE, ...shared.look,
      led: { ...INITIAL_SHOW_STATE.led, ...shared.led },
      atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: shared.haze },
    };
    assert.deepEqual(recipeFromRig(rig, look), recipe, title);
  }
});
