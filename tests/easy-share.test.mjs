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
const {
  decodeEasyRecipe,
  EASY_SHARE_MAX,
  easyShareUrl,
  encodeEasyRecipe,
  PUBLIC_STUDIO_URL,
} = await vite.ssrLoadModule('/src/data/easyShare.ts');

const BROKEN_MSG = 'That share link is broken or too long.';

test('every starter kit round-trips through encodeEasyRecipe and decodeEasyRecipe under 600 chars and matches Buffer base64url', () => {
  for (const [id, kit] of Object.entries(EASY_KITS)) {
    const encoded = encodeEasyRecipe(kit);
    assert.ok(encoded.length > 0 && encoded.length < 600, `${id} encoded length ${encoded.length} should be < 600`);
    assert.equal(encoded, Buffer.from(JSON.stringify(kit)).toString('base64url'), `${id} matches Buffer base64url`);
    const decoded = decodeEasyRecipe(encoded);
    assert.deepEqual(decoded, kit);
  }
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
    Buffer.from(JSON.stringify({ ...EASY_KITS.club, v: 2 })).toString('base64url'),
    'unsupported recipe version v: 2',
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
