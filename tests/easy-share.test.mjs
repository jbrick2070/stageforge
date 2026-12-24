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
const { INITIAL_SHOW_STATE } = await vite.ssrLoadModule('/src/data/showSeed.ts');
const {
  decodeEasyRecipe,
  EASY_SHARE_MAX,
  easyShareUrl,
  encodeEasyRecipe,
  prepareSharedBuild,
  PUBLIC_STUDIO_URL,
} = await vite.ssrLoadModule('/src/data/easyShare.ts');

const BROKEN_MSG = 'That share link is broken or too long.';

const GOLDEN_V1_LINKS = {
  club: 'eyJ2IjoxLCJyb29tIjoiY2x1YiIsInRydXNzIjoic3RyYWlnaHQiLCJzdGFnZSI6InBsYWluIiwiaGVpZ2h0TSI6NCwid2lkdGhNIjo4LCJyb3dzIjpbIncuYi53LmIudyJdLCJmbG9vciI6ImsuLi5oLi4uayIsImNyb3dkIjowLjcsIm1vb2QiOjIsImhhemUiOjAuNDUsIm5hbWUiOiIifQ',
  festival: 'eyJ2IjoxLCJyb29tIjoiZmVzdGl2YWwiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJydW53YXkiLCJoZWlnaHRNIjoxMSwid2lkdGhNIjoyMCwicm93cyI6WyJiLmIuYi5iLmIiLCJ3Lmwudy5sLnciLCJ3Lncudy53LnciXSwiZmxvb3IiOiJmLmsucC5rLmYiLCJjcm93ZCI6MC45LCJtb29kIjo0LCJoYXplIjowLjYsIm5hbWUiOiIifQ',
  'laser-dome': 'eyJ2IjoxLCJyb29tIjoid2FyZWhvdXNlIiwidHJ1c3MiOiJyaW5nIiwic3RhZ2UiOiJ0aHJ1c3QiLCJoZWlnaHRNIjo4LCJ3aWR0aE0iOjE0LCJyb3dzIjpbImwubC5sLmwubC5sLiJdLCJmbG9vciI6ImYuaC4uLmguZiIsImNyb3dkIjowLjgsIm1vb2QiOjEsImhhemUiOjAuNywibmFtZSI6IiJ9',
  empty: 'eyJ2IjoxLCJyb29tIjoiYXJlbmEiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjgsIndpZHRoTSI6MTQsInJvd3MiOlsiLi4uLi4uLi4uIl0sImZsb29yIjoiLi4uLi4uLi4uIiwiY3Jvd2QiOjAuNiwibW9vZCI6MCwiaGF6ZSI6MC40LCJuYW1lIjoiIn0',
};

test('every starter kit round-trips through encodeEasyRecipe and decodeEasyRecipe under 600 chars and matches Buffer base64url', () => {
  for (const [id, kit] of Object.entries(EASY_KITS)) {
    const encoded = encodeEasyRecipe(kit);
    assert.ok(encoded.length > 0 && encoded.length < 600, `${id} encoded length ${encoded.length} should be < 600`);
    assert.equal(encoded, GOLDEN_V1_LINKS[id], `${id} must match golden v1 link`);
    assert.equal(encoded, Buffer.from(JSON.stringify(kit)).toString('base64url'), `${id} matches Buffer base64url`);
    const decoded = decodeEasyRecipe(encoded);
    assert.deepEqual(decoded, kit);
  }
});

test('a festival stage with 12 pieces encodes under 1000 characters and round-trips identically', () => {
  const fest = {
    ...EASY_KITS.festival,
    v: 2,
    pieces: [
      [1, 'b', 1100, -100, 200, 200, 0],
      [2, 'b', -1100, -100, 200, 200, 0],
      [3, 'w', 1200, 200, 400, 200, 0],
      [4, 'w', -1200, 200, 400, 200, 0],
      [5, 'c', 1100, 500, 200, 400, 0],
      [6, 'r', 0, 60, 600, 300, 40],
      [7, 'm', -800, -200, 100, 0, 0],
      [8, 'm', 800, -200, 100, 0, 0],
      [9, 'a', 0, -200, 100, 0, 0],
      [10, 's', -500, 100, 100, 45, 0],
      [11, 's', 500, 100, 100, 315, 0],
      [12, 't', -800, 200, 100, 0, 0],
    ],
  };
  const encoded = encodeEasyRecipe(fest);
  assert.ok(encoded.length < 1000, `Expected < 1000 chars, got ${encoded.length}`);
  assert.deepEqual(decodeEasyRecipe(encoded), fest);
});

test('encodeEasyRecipe preserves Unicode stage names and canonical key order', () => {
  const custom = {
    ...EASY_KITS.club,
    name: 'Café Neon ★ 2026',
  };
  const encoded = encodeEasyRecipe(custom);
  assert.equal(encoded, Buffer.from(JSON.stringify(custom)).toString('base64url'));
  assert.deepEqual(decodeEasyRecipe(encoded), custom);
});

test('decodeEasyRecipe rejects oversized, malformed, invalid UTF-8, wrong version, and __proto__ inputs with one plain message', () => {
  const expectBroken = (input, label) => {
    assert.throws(
      () => decodeEasyRecipe(input),
      (err) => err instanceof Error && err.message === BROKEN_MSG,
      `Expected plain broken-link error for ${label}`,
    );
  };

  expectBroken('', 'empty string');
  expectBroken('A'.repeat(EASY_SHARE_MAX + 1), '2,049 A characters');
  expectBroken('%%%', 'percent signs outside base64url charset');
  expectBroken('abcde', 'length % 4 === 1');
  expectBroken(Buffer.from('not json').toString('base64url'), 'non-JSON payload');
  expectBroken(
    Buffer.from(JSON.stringify({ ...EASY_KITS.club, v: 3 })).toString('base64url'),
    'unsupported recipe version v: 3',
  );
  expectBroken(Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url'), 'invalid UTF-8 bytes');
  expectBroken(
    Buffer.from('{"__proto__":{"polluted":1}}').toString('base64url'),
    'bare __proto__ payload',
  );
  const sneakyJson = `${JSON.stringify(EASY_KITS.club).slice(0, -1)},"__proto__":{"polluted":1}}`;
  expectBroken(Buffer.from(sneakyJson).toString('base64url'), 'valid recipe with extra __proto__ own property');
  assert.equal(({}).polluted, undefined);

  // Maximal 40-char multi-byte Unicode name round-trips well below EASY_SHARE_MAX, and extra unknown keys are stripped
  const maxUnicode = {
    ...EASY_KITS.festival,
    name: '舞台照明デザイン★StageForgeネオン'.repeat(3).slice(0, 40),
  };
  const maxEnc = encodeEasyRecipe(maxUnicode);
  assert.ok(maxEnc.length <= EASY_SHARE_MAX, `encoded length ${maxEnc.length} <= ${EASY_SHARE_MAX}`);
  assert.deepEqual(decodeEasyRecipe(maxEnc), maxUnicode);

  const extraFieldsEnc = Buffer.from(
    JSON.stringify({ ...EASY_KITS.club, extraNested: { __proto__: { bad: 1 }, foo: 'bar' } }),
  ).toString('base64url');
  assert.deepEqual(decodeEasyRecipe(extraFieldsEnc), EASY_KITS.club);
  assert.equal(({}).bad, undefined);
});

test('easyShareUrl uses page origin+pathname on public https hosts and PUBLIC_STUDIO_URL on localhost, LAN IPs, and file URLs', () => {
  const kit = EASY_KITS.club;
  const enc = encodeEasyRecipe(kit);

  const publicUrl = easyShareUrl(kit, {
    protocol: 'https:',
    hostname: 'example.org',
    origin: 'https://example.org',
    pathname: '/stageforge/',
  });
  assert.equal(publicUrl, `https://example.org/stageforge/?build=${enc}`);

  const localhostUrl = easyShareUrl(kit, {
    protocol: 'http:',
    hostname: 'localhost',
    origin: 'http://localhost:4173',
    pathname: '/',
  });
  assert.equal(localhostUrl, `${PUBLIC_STUDIO_URL}?build=${enc}`);

  const lanHttpsUrl = easyShareUrl(kit, {
    protocol: 'https:',
    hostname: '192.168.1.5',
    origin: 'https://192.168.1.5',
    pathname: '/',
  });
  assert.equal(lanHttpsUrl, `${PUBLIC_STUDIO_URL}?build=${enc}`);

  const fileUrl = easyShareUrl(kit, {
    protocol: 'file:',
    hostname: '',
    origin: 'null',
    pathname: '/C:/x/index.html',
  });
  assert.equal(fileUrl, `${PUBLIC_STUDIO_URL}?build=${enc}`);
});

test('Sprint 151: prepareSharedBuild returns recipe and resets screen text for an unnamed stage', () => {
  const unnamed = encodeEasyRecipe({ ...EASY_KITS.club, name: '' });
  const prepared = prepareSharedBuild(unnamed);
  assert.deepEqual(prepared.recipe, EASY_KITS.club);
  assert.deepEqual(prepared.led, {
    visualMode: INITIAL_SHOW_STATE.led.visualMode,
    tourText: INITIAL_SHOW_STATE.led.tourText,
  });
});
