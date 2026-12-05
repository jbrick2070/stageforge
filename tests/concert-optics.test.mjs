import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const FROZEN_SCHEMA_SHA256 = {
  1: '7baa3f2dd7c75e2d6207fab317219528b91b19d9ae275a005650633f6d0d129a',
  2: 'ddec7de0eac8e9df9620a5b93d6185f0779432f45b37c7c3d945987435ba9437',
  3: 'b0efe812338e41838923e332c700ef4a077e8a8609990e8ee1ed12c752236881',
  4: 'd114ce279e9de66b26fc9010c9e8ca8b7c260956c03a73a3813b8171b8996d49',
  5: '9cbf644005c09bd1ec92be20aad348fe0f8a7377134ae05c9e5826bdf5b0350f',
  6: '6db46f168be983490fb5f226ad375df55881800304a872471583c3719e9ba2e2',
  7: '3477be940a11c56d4a7c121903cd63e966be2110f2db0d3b120693e24fe9d98e',
  8: 'c6181276d26ff987127873e86c5f1d800b855ede1ab9770ebaa9ddaf351fe59e',
  9: 'be22bb11ec9bc656b5235b0fa0a0241126a7830e45ae41ffcff9c1f4f3a7e3a5',
  10: 'a1e8ba9cbf05ceeca2f1f2467240bfff1c736c301ea45f6957b1d3faf5a8cf07',
  11: '3a628624280cbebd5c6e003d6b05558e3a8261545ea4b692223a13657f5d920d',
  12: '1b590eed165d55ba87193cb053b04d62db64694ea85278857332d10ed008160d',
  13: 'c4bbd9a0e0ed3c8cb6975d83125894102f4fe9f2951b8e24541acf9b6fc385aa',
  14: 'b67cb840476bb9f7a52cc2107a6f15e9dd0a232c0be3e944c78abe59bf0fee95',
  15: '9f5e30bb1551a724d7d1939e2dec4a6796296d338d0d03e0081c3cc63f813c59',
  16: '2f75a5567b2f187767108e4f9f1c8e6136b9b9475a98ebf1f8a06c26e1e7de63',
  17: '54a007560aeaa0ec41542405c58bbc9561574f2b368d2650f5ca2825ac1de4c5',
  18: '0701e37524bc3c3c932646e7fee7f1073f44977de634e8373b74dd7689a3ec80',
  19: '4fcc130741d93212eaed00ec9d272df0be3a8937d8d3c3b86ec911a17ff8edb7',
  20: '0bf05a8c5f1cbe4f545875d4a70119453b39a8821f6869defa48045d26261903',
  21: '0bfbf33a79cd904ac140fef26986ea13582907c63e9e66296ff4d5883fe604c6',
};

let server;
let opticsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  opticsMod = await server.ssrLoadModule('/src/data/concertOptics.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('B2 Commit 1: Frozen v1..v21 schemas & schema-free concertOptics data model', () => {
  it('preserves byte-identical frozen SHA-256 hashes for show-v1 through show-v21 schemas', () => {
    for (let v = 1; v <= 21; v++) {
      const p = resolve(`src/schemas/show-v${v}.schema.json`);
      const text = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
      const digest = createHash('sha256').update(text).digest('hex');
      assert.equal(digest, FROZEN_SCHEMA_SHA256[v], `show-v${v}.schema.json must remain byte-frozen`);
    }
  });

  it('normalizes defaults, clamps bounds, maps legacy scenery aliases bijectively, and excludes session-only glare', () => {
    const def = opticsMod.DEFAULT_CONCERT_OPTICS;
    assert.equal(opticsMod.isDefaultConcertOptics(undefined), true);
    assert.equal(opticsMod.isDefaultConcertOptics(def), true);
    assert.equal('glare' in def, false, 'glare must remain a session display preference outside ConcertOptics');

    // Legacy venue alias acceptance & round-trip mapping
    const aliasPairs = [
      ['fox-theatre', 'theatre-drapes'],
      ['russell-warehouse', 'warehouse-scrim'],
      ['standrews-club', 'club-drapes'],
      ['hart-plaza', 'festival-mesh'],
      ['signal-tower', 'tower-led'],
      ['integrated-cutaway', 'integrated-cutaway'],
      ['none', 'none'],
    ];
    for (const [legacy, canonical] of aliasPairs) {
      assert.equal(opticsMod.normalizeConcertSceneryPreset(legacy), canonical);
      assert.equal(opticsMod.normalizeConcertSceneryPreset(canonical), canonical);
      assert.equal(opticsMod.toOpticalSceneryPresetId(canonical), legacy);
      assert.equal(opticsMod.fromOpticalSceneryPresetId(legacy), canonical);
    }

    // Out-of-bounds clamping & invalid input sanitization
    const clamped = opticsMod.normalizeConcertOptics({
      scenery: 'fox-theatre',
      gobo: { slot: 99, focus: -5 },
      heightHaze: true,
      venueGrounding: { enabled: true, trimSheets: true },
      mirrorBall: { enabled: true, rpm: 42 },
      balladPhones: true,
      pixelFx: {
        effect: 'sparkle',
        direction: 'radial',
        speedHz: 999,
        width: 0.001,
        colorMode: 'rainbow',
        target: 'pixel-bars',
      },
      confetti: { enabled: true },
      glare: true, // ignored by normalizer
    });
    assert.equal(clamped.scenery, 'theatre-drapes');
    assert.equal(clamped.gobo.slot, 15);
    assert.equal(clamped.gobo.focus, 0);
    assert.equal(clamped.mirrorBall.rpm, 6);
    assert.equal(clamped.pixelFx.speedHz, 3.0);
    assert.equal(clamped.pixelFx.width, 0.05);
    assert.equal('glare' in clamped, false);
    assert.equal(opticsMod.isDefaultConcertOptics(clamped), false);
    assert.equal(opticsMod.concertOpticsEqual(clamped, opticsMod.cloneConcertOptics(clamped)), true);
  });
});
