import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

const { buildRigFromRecipe, easyLookPatch, parseEasyRecipe, recipeFromRig } =
  await vite.ssrLoadModule('/src/data/easyBuild.ts');
const { INITIAL_SHOW_STATE } = await vite.ssrLoadModule('/src/data/showSeed.ts');
const { EASY_MORE_KITS } = await vite.ssrLoadModule('/src/data/easyKits.ts');
const {
  MY_STAGES_KEY,
  MY_STAGES_MAX,
  addMyStage,
  readMyStages,
  removeMyStage,
  renameMyStage,
  starMyStage,
} = await vite.ssrLoadModule('/src/data/myStages.ts');

function memStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

test('Sprint 158: all 4 EASY_MORE_KITS round-trip unchanged through parseEasyRecipe and recipeFromRig', () => {
  assert.equal(EASY_MORE_KITS.length, 4);
  for (const kit of EASY_MORE_KITS) {
    const parsed = parseEasyRecipe(kit.recipe);
    assert.deepEqual(parsed, kit.recipe, `${kit.id} parseEasyRecipe changed recipe`);
    const rig = buildRigFromRecipe(parsed);
    const look = {
      ...INITIAL_SHOW_STATE,
      ...easyLookPatch(parsed),
      atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: parsed.haze },
    };
    const back = recipeFromRig(rig, look);
    assert.deepEqual(back, parsed, `${kit.id} recipeFromRig changed recipe`);
  }
});

test('Sprint 158: myStages CRUD, 24 cap, corrupt backup, newer version read-only, throwing storage, and sanitization', () => {
  const store = memStorage();
  const base = EASY_MORE_KITS[0].recipe;

  // Add, rename, star, remove
  const r1 = addMyStage(store, base, 'Alpha\u0007\u202EBeta', 100);
  assert.equal(r1.ok, true);
  assert.equal(r1.stages.length, 1);
  assert.equal(r1.stages[0].name, 'AlphaBeta');

  const r2 = addMyStage(store, EASY_MORE_KITS[1].recipe, '', 200);
  assert.equal(r2.ok, true);
  assert.equal(r2.stages[0].name, 'My stage 1');

  const ren = renameMyStage(store, r1.stages[0].id, 'Renamed Card');
  assert.equal(ren.ok, true);
  assert.equal(ren.stages.find((s) => s.id === r1.stages[0].id)?.name, 'Renamed Card');
  assert.equal(ren.stages.find((s) => s.id === r1.stages[0].id)?.recipe.name, '');

  const starred = starMyStage(store, r1.stages[0].id, true);
  assert.equal(starred.stages[0].id, r1.stages[0].id, 'starred sorts first');

  const rem = removeMyStage(store, r1.stages[0].id);
  assert.equal(rem.stages.length, 1);

  // Fill to 24; 25th refused
  for (let i = 2; i <= MY_STAGES_MAX; i++) {
    const added = addMyStage(store, base, `Stage ${i}`, 200 + i);
    assert.equal(added.ok, true);
  }
  const full = addMyStage(store, base, 'Overflow', 9999);
  assert.equal(full.ok, false);
  assert.equal(full.stages.length, MY_STAGES_MAX);

  // Corrupt JSON backed up to .corrupt
  const corruptStore = memStorage({ [MY_STAGES_KEY]: '{not json' });
  const cRead = readMyStages(corruptStore);
  assert.equal(cRead.ok, true);
  assert.equal(cRead.stages.length, 0);
  assert.equal(corruptStore._map.get(`${MY_STAGES_KEY}.corrupt`), '{not json');

  // Broken individual entry skipped while valid entry stays
  const partialStore = memStorage({
    [MY_STAGES_KEY]: JSON.stringify({
      version: 1,
      stages: [
        { id: 'bad', name: 'Bad', recipe: { v: 99 }, savedAt: 1, starred: false },
        { id: 'good', name: 'Good', recipe: base, savedAt: 2, starred: false },
      ],
    }),
  });
  const pRead = readMyStages(partialStore);
  assert.equal(pRead.ok, true);
  assert.equal(pRead.stages.length, 1);
  assert.equal(pRead.stages[0].id, 'good');

  // Newer version (> 1): never writes
  let wrote = false;
  const newerStore = {
    getItem: () => JSON.stringify({ version: 2, stages: [] }),
    setItem: () => { wrote = true; },
  };
  assert.equal(readMyStages(newerStore).ok, false);
  assert.equal(addMyStage(newerStore, base).ok, false);
  assert.equal(wrote, false);

  // Throwing read / write
  const throwRead = { getItem: () => { throw new Error('denied'); }, setItem: () => { wrote = true; } };
  assert.equal(readMyStages(throwRead).ok, false);
  assert.equal(addMyStage(throwRead, base).ok, false);
  assert.equal(wrote, false);

  const throwWrite = {
    getItem: () => JSON.stringify({ version: 1, stages: [{ id: 'a', name: 'A', recipe: base, savedAt: 1, starred: false }] }),
    setItem: () => { throw new Error('quota'); },
  };
  const tw = addMyStage(throwWrite, base, 'B');
  assert.equal(tw.ok, false);
  assert.equal(tw.stages.length, 1);
});
