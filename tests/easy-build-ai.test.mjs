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

const { EASY_KITS } = await vite.ssrLoadModule('/src/data/easyBuild.ts');
const { AI_RECIPE_PARSE_ERROR, buildAiRecipePrompt, cleanAiWish, extractRecipeFromAiReply } =
  await vite.ssrLoadModule('/src/data/easyBuildAi.ts');

test('buildAiRecipePrompt stays <= 4000 chars with a 500-char wish and Festival kit, preserves the full 500-char wish, contains Festival JSON, and strips control/bidi chars', () => {
  const longWish = `\u202E${'cyberpunk laser rave '.repeat(30)}\u0007`;
  const cleanedWish = cleanAiWish(longWish);
  assert.equal(cleanedWish.length, 500);
  const prompt = buildAiRecipePrompt(longWish, EASY_KITS.festival);
  assert.ok(prompt.length <= 4000, `prompt length ${prompt.length} exceeded 4000`);
  assert.ok(prompt.includes(JSON.stringify(EASY_KITS.festival)));
  assert.ok(prompt.includes(cleanedWish), 'full 500-char wish must survive at the end of prompt');
  assert.equal(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(prompt), false);
});

test('extractRecipeFromAiReply parses fenced JSON and JSON surrounded by chat prose', () => {
  const fenced = `Sure! Here's your laser dome stage:\n\`\`\`json\n${JSON.stringify(EASY_KITS['laser-dome'], null, 2)}\n\`\`\`\nEnjoy!`;
  assert.deepEqual(extractRecipeFromAiReply(fenced), EASY_KITS['laser-dome']);

  const chatWrapped = `I designed this stage for you: ${JSON.stringify(EASY_KITS.club)} — let me know what you think!`;
  assert.deepEqual(extractRecipeFromAiReply(chatWrapped), EASY_KITS.club);
});

test('extractRecipeFromAiReply throws plain message on non-JSON text, v: 3, and invalid row letters', () => {
  for (const bad of [
    'Sorry, I have no idea what stage you want.',
    JSON.stringify({ ...EASY_KITS.club, v: 3 }),
    JSON.stringify({ ...EASY_KITS.club, rows: ['w.x.w.b.w'] }),
  ]) {
    assert.throws(() => extractRecipeFromAiReply(bad), {
      message: AI_RECIPE_PARSE_ERROR,
    });
  }
});

test('extractRecipeFromAiReply keeps, removes, checks room for, and preserves ids of pieces', () => {
  const current = {
    ...EASY_KITS.empty,
    v: 2,
    pieces: [[7, 'w', 900, 0, 400, 200, 0]],
  };

  // Without pieces key: keeps existing pieces
  const kept = extractRecipeFromAiReply(JSON.stringify({ ...EASY_KITS.empty, mood: 2 }), current);
  assert.deepEqual(kept.pieces, current.pieces);
  assert.equal(kept.v, 2);

  // With empty pieces array: removes them
  const removed = extractRecipeFromAiReply(JSON.stringify({ ...EASY_KITS.empty, pieces: [] }), current);
  assert.equal(removed.pieces, undefined);
  assert.equal(removed.v, 1);

  // Smaller room without pieces key: reports lost pieces
  assert.throws(
    () => extractRecipeFromAiReply(JSON.stringify(EASY_KITS.club), current),
    { message: 'That design has no room for 1 of your pieces. Remove them first, or ask again.' },
  );

  // Same wing with another id keeps its old id (7)
  const renamedId = extractRecipeFromAiReply(
    JSON.stringify({ ...EASY_KITS.empty, v: 2, pieces: [[1, 'w', 900, 0, 400, 200, 0]] }),
    current,
  );
  assert.deepEqual(renamedId.pieces, [[7, 'w', 900, 0, 400, 200, 0]]);

  // Emptying pieces while inheriting sides stays v: 2
  const withSides = { ...EASY_KITS.empty, v: 2, sides: true, pieces: current.pieces };
  const keptSides = extractRecipeFromAiReply(JSON.stringify({ ...EASY_KITS.empty, pieces: [] }), withSides);
  assert.equal(keptSides.v, 2);
  assert.equal(keptSides.pieces, undefined);
  assert.equal(keptSides.sides, true);
});
