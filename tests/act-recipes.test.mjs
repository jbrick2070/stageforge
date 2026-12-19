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

const { ACT_RECIPES, actRecipe } = await vite.ssrLoadModule('/src/data/actRecipes.ts');
const { DETROIT_CONCERT_ACTS } = await vite.ssrLoadModule('/src/data/concertSetlist.ts');
const { parseEasyRecipe } = await vite.ssrLoadModule('/src/data/easyBuild.ts');

test('ACT_RECIPES covers all 7 Detroit acts, round-trips parseEasyRecipe, matches titles, and omits Act 1 lasers', () => {
  assert.equal(Object.keys(ACT_RECIPES).length, DETROIT_CONCERT_ACTS.length);
  for (const act of DETROIT_CONCERT_ACTS) {
    const r = ACT_RECIPES[act.id];
    assert.ok(r, `Missing recipe for ${act.id}`);
    assert.deepEqual(parseEasyRecipe(r), r, `parseEasyRecipe mismatch for ${act.id}`);
    assert.deepEqual(actRecipe(act.id), r);
    assert.equal(r.name, act.title.slice(0, 40));
  }
  const act1 = ACT_RECIPES['detroit-act-1'];
  assert.ok(!act1.rows.some((row) => row.includes('l')));
  assert.ok(!act1.floor.includes('f'));
  assert.equal(actRecipe('unknown-act'), null);
});
