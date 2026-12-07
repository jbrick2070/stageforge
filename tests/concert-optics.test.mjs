import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
let showFileMod;
let presetsMod;
let aiProtocolMod;
let cueLookMod;
let showClockMod;
let timelineMod;
let savedDesignMod;
let directorMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  opticsMod = await server.ssrLoadModule('/src/data/concertOptics.ts');
  showFileMod = await server.ssrLoadModule('/src/data/showFile.ts');
  presetsMod = { ...(await server.ssrLoadModule('/src/data/presets.ts')), ...(await server.ssrLoadModule('/src/data/showSeed.ts')) };
  aiProtocolMod = await server.ssrLoadModule('/src/aiBridge/aiBridgeProtocol.ts');
  cueLookMod = await server.ssrLoadModule('/src/data/cueLook.ts');
  showClockMod = await server.ssrLoadModule('/src/data/showClock.ts');
  timelineMod = await server.ssrLoadModule('/src/input/useShowTimeline.ts');
  savedDesignMod = await server.ssrLoadModule('/src/data/savedDesign.ts');
  directorMod = await server.ssrLoadModule('/src/engine/concertOpticsDirector.ts');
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

describe('B2 Commit 2: show-v22 schema, write-lowest reset-sentinel versioning, AI bridge & bundle guard', () => {
  const activeOptics = {
    scenery: 'warehouse-scrim',
    gobo: { slot: 3, focus: 0.75 },
    heightHaze: true,
    venueGrounding: { enabled: true, trimSheets: true },
    mirrorBall: { enabled: true, rpm: 2.2 },
    balladPhones: true,
    pixelFx: {
      effect: 'chase',
      direction: 'bounce',
      speedHz: 1.4,
      width: 0.35,
      colorMode: 'rainbow',
      target: 'pixel-bars',
    },
    confetti: { enabled: true },
  };

  it('omits all-default live optics to keep write-lowest version, emits v22 for active optics OR retained partial reset sentinels, and keeps untouched v1..v21 identical', () => {
    const rig = Object.values(presetsMod.RIG_TEMPLATES)[0];
    const baseLook = presetsMod.INITIAL_SHOW_STATE;

    // 1. Default-only live look omits concertOptics and stays below v22.
    const defaultShow = showFileMod.makeShowFile(rig, [], { ...baseLook, concertOptics: opticsMod.cloneConcertOptics() }, null);
    assert.ok(defaultShow.version < 22, `Expected <22 for default-only live look, got v${defaultShow.version}`);
    assert.equal(defaultShow.look.concertOptics, undefined);
    const reparsedDefault = showFileMod.parseShowFile(JSON.stringify(defaultShow));
    assert.deepEqual(reparsedDefault, defaultShow);

    // 2. Non-default live optics emits show-v22 and round-trips losslessly.
    const v22Live = showFileMod.makeShowFile(rig, [], { ...baseLook, concertOptics: activeOptics }, null);
    assert.equal(v22Live.version, 22);
    assert.equal(v22Live.$schema, 'https://jbrick2070.github.io/stageforge/schemas/show-v22.schema.json');
    assert.deepEqual(v22Live.look.concertOptics, activeOptics);
    const reparsedV22 = showFileMod.parseShowFile(JSON.stringify(v22Live));
    assert.deepEqual(reparsedV22, v22Live);

    // 3. Standalone partial cue with complete DEFAULT_CONCERT_OPTICS reset sentinel MUST retain it and emit v22!
    const partialResetCue = {
      id: 'cue-reset',
      name: 'Reset Optics',
      tag: 'RST',
      accent: '#ffffff',
      state: { concertOptics: opticsMod.cloneConcertOptics() },
    };
    const v22Reset = showFileMod.makeShowFile(rig, [partialResetCue], baseLook, null);
    assert.equal(v22Reset.version, 22, 'Retained default reset sentinel on a partial cue must emit show-v22');
    assert.deepEqual(v22Reset.cues[0].state.concertOptics, opticsMod.DEFAULT_CONCERT_OPTICS);
    assert.deepEqual(showFileMod.parseShowFile(JSON.stringify(v22Reset)), v22Reset);

    // 4. Full cue with all-default concertOptics omits it (absence clears on full cue) and stays below v22.
    const fullDefaultCue = {
      id: 'cue-full-default',
      name: 'Full Clean',
      tag: 'CLN',
      accent: '#ffffff',
      state: { ...baseLook, concertOptics: opticsMod.cloneConcertOptics() },
    };
    const belowV22FullCue = showFileMod.makeShowFile(rig, [fullDefaultCue], baseLook, null);
    assert.ok(belowV22FullCue.version < 22, 'Full cue with all-default optics omits field and stays <v22');
    assert.equal(belowV22FullCue.cues[0].state.concertOptics, undefined);

    // 5. Partial timeline delta with explicit DEFAULT_CONCERT_OPTICS reset sentinel emits v22.
    const v22TimelineReset = showFileMod.makeShowFile(rig, [], baseLook, null, undefined, {
      durationMs: 2000,
      events: [
        { atMs: 0, look: baseLook, cueId: null, camera: 'foh', volume: 0.8, bump: { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false }, music: { kind: 'none', name: '', playing: false }, screen: { target: 'main-led', kind: 'none', name: '', playing: false } },
        { atMs: 1000, look: { concertOptics: opticsMod.cloneConcertOptics() } },
      ],
    });
    assert.equal(v22TimelineReset.version, 22);
    assert.deepEqual(v22TimelineReset.timeline.events[1].look.concertOptics, opticsMod.DEFAULT_CONCERT_OPTICS);
  });

  it('strictly rejects unknown keys, glare, partial concertOptics, and out-of-range values in parseShowFile, validateLookFragmentForRig, and AI compileLookProposal', () => {
    const rig = Object.values(presetsMod.RIG_TEMPLATES)[0];
    const baseLook = presetsMod.INITIAL_SHOW_STATE;
    const validV22 = showFileMod.makeShowFile(rig, [], { ...baseLook, concertOptics: activeOptics }, null);

    // Reject glare & unknown keys at top and nested boundaries
    const withGlare = structuredClone(validV22);
    withGlare.look.concertOptics.glare = true;
    assert.throws(() => showFileMod.parseShowFile(JSON.stringify(withGlare)), /is not a show field/i);

    const withBadPixelKey = structuredClone(validV22);
    withBadPixelKey.look.concertOptics.pixelFx.extra = 1;
    assert.throws(() => showFileMod.parseShowFile(JSON.stringify(withBadPixelKey)), /is not a show field/i);

    const withSpeedTooHigh = structuredClone(validV22);
    withSpeedTooHigh.look.concertOptics.pixelFx.speedHz = 3.5;
    assert.throws(() => showFileMod.parseShowFile(JSON.stringify(withSpeedTooHigh)));

    const withPartialOptics = structuredClone(validV22);
    delete withPartialOptics.look.concertOptics.confetti;
    assert.throws(() => showFileMod.parseShowFile(JSON.stringify(withPartialOptics)));

    // Strict AI fragment validator rejects unknown keys and accepts complete valid concertOptics
    assert.throws(() => showFileMod.validateLookFragmentForRig({ concertOptics: { ...activeOptics, glare: true } }, rig));
    const okFrag = showFileMod.validateLookFragmentForRig({ concertOptics: activeOptics }, rig);
    assert.deepEqual(okFrag.concertOptics, activeOptics);

    // AI bridge compileLookProposal merges nested partial concertOptics cleanly while still rejecting glare/unknown keys
    const desk = { rig, cues: [], look: baseLook, activeCueId: null };
    const proposal = aiProtocolMod.compileLookProposal({ concertOptics: { pixelFx: { effect: 'wave', speedHz: 1.2 } } }, 'Wave', desk);
    assert.equal(proposal.candidate.look.concertOptics.pixelFx.effect, 'wave');
    assert.equal(proposal.candidate.look.concertOptics.pixelFx.speedHz, 1.2);
    assert.throws(() => aiProtocolMod.compileLookProposal({ concertOptics: { glare: true } }, 'Bad', desk));
  });

  it('rejects a planted show-v22.schema.json marker in XR static startup closure via scripts/check-bundle.mjs', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sf-b2-bundle-guard-'));
    try {
      const assetsDir = join(tmp, 'assets');
      mkdirSync(assetsDir, { recursive: true });
      writeFileSync(join(tmp, 'index.html'), '<!doctype html><script type="module" src="/assets/index-test.js"></script>', 'utf8');
      writeFileSync(join(tmp, 'xr-show.html'), '<!doctype html><script type="module" src="/assets/xr-show-test.js"></script>', 'utf8');
      writeFileSync(join(tmp, 'sw.js'), 'self.__PRECACHE = [];', 'utf8');
      writeFileSync(join(assetsDir, 'index-test.js'), 'console.log("ok");\n', 'utf8');
      writeFileSync(join(assetsDir, 'xr-show-test.js'), 'console.log("show-v22.schema.json");\n', 'utf8');
      const res = spawnSync(process.execPath, [resolve('scripts/check-bundle.mjs'), tmp], { encoding: 'utf8' });
      assert.notEqual(res.status, 0, 'check-bundle.mjs must fail when show-v22.schema.json is planted in XR startup closure');
      assert.match(res.stderr + res.stdout, /show-v\*\.schema\.json|Forbidden/i);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('B2 Commit 3: cueLook, frameDelta reset sentinel, fade snapping & deterministic confetti bursts', () => {
  const activeOptics = {
    scenery: 'tower-led',
    gobo: { slot: 5, focus: 1.2 },
    heightHaze: true,
    venueGrounding: { enabled: true, trimSheets: false },
    mirrorBall: { enabled: true, rpm: 1.8 },
    balladPhones: false,
    pixelFx: {
      effect: 'wave',
      direction: 'forward',
      speedHz: 1.5,
      width: 0.4,
      colorMode: 'accent',
      target: 'all',
    },
    confetti: { enabled: false },
  };
  const confettiOptics = { ...activeOptics, confetti: { enabled: true } };

  it('handles full omission reset, partial inheritance, partial default reset, and differsFromCue normalization', () => {
    const base = presetsMod.INITIAL_SHOW_STATE;
    const liveWithOptics = { ...base, concertOptics: activeOptics };

    // Partial cue without concertOptics inherits prior live optics.
    const inherited = cueLookMod.cueLook(liveWithOptics, { id: 'p1', name: 'Dim', tag: 'D', accent: '#fff', state: { beamIntensity: 0.5 } });
    assert.deepEqual(inherited.concertOptics, activeOptics);

    // Partial cue with explicit DEFAULT_CONCERT_OPTICS clears live optics.
    const clearedPartial = cueLookMod.cueLook(liveWithOptics, {
      id: 'p2', name: 'Reset', tag: 'R', accent: '#fff', state: { concertOptics: opticsMod.cloneConcertOptics() },
    });
    assert.equal(clearedPartial.concertOptics, undefined);

    // Full cue without concertOptics clears live optics.
    const clearedFull = cueLookMod.cueLook(liveWithOptics, { id: 'f1', name: 'Full', tag: 'F', accent: '#fff', state: base });
    assert.equal(clearedFull.concertOptics, undefined);

    // differsFromCue treats explicit default and undefined identically.
    const screen = { target: 'main-led', kind: 'none', name: '', playing: false };
    assert.equal(
      cueLookMod.differsFromCue({ ...base, concertOptics: opticsMod.cloneConcertOptics() }, { id: 'f1', name: 'Full', tag: 'F', accent: '#fff', state: base }, screen),
      false,
    );
  });

  it('emits DEFAULT_CONCERT_OPTICS in frameDelta on non-default -> default and snaps optics during cue fades', () => {
    const base = presetsMod.INITIAL_SHOW_STATE;
    const bump = { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false };
    const music = { kind: 'none', name: '', playing: false };
    const screen = { target: 'main-led', kind: 'none', name: '', playing: false };
    const makeFrame = (look) => ({ look, cueId: null, cueModified: false, camera: 'foh', volume: 0.8, bump, music, screen });

    // Non-default -> default emits explicit reset sentinel.
    const deltaReset = timelineMod.frameDelta(makeFrame({ ...base, concertOptics: activeOptics }), makeFrame(base), 1200, 100);
    assert.deepEqual(deltaReset.look.concertOptics, opticsMod.DEFAULT_CONCERT_OPTICS);

    // Default -> explicit default emits nothing.
    const deltaNoop = timelineMod.frameDelta(makeFrame(base), makeFrame({ ...base, concertOptics: opticsMod.cloneConcertOptics() }), 1300, 100);
    assert.equal(deltaNoop, null);

    // Cue fade interpolates beam/wash intensity while snapping pixelFx.speedHz and width immediately at fade start.
    const fastOptics = { ...activeOptics, pixelFx: { ...activeOptics.pixelFx, speedHz: 2.5, width: 0.7 } };
    const take = {
      durationMs: 4000,
      events: [
        { atMs: 0, look: { ...base, beamIntensity: 0.2, concertOptics: activeOptics }, cueId: 'c1', camera: 'foh', volume: 0.8, bump, music, screen },
        {
          atMs: 1000,
          look: { beamIntensity: 1.0, concertOptics: fastOptics },
          cueFade: {
            durationMs: 2000,
            from: { beamIntensity: 0.2, washIntensity: base.washIntensity },
            to: { beamIntensity: 1.0, washIntensity: base.washIntensity },
          },
        },
        { atMs: 2000, look: { concertOptics: opticsMod.cloneConcertOptics() } }, // interrupts fade & resets optics
      ],
    };
    const transportBase = { look: base, cueId: null, camera: 'foh', volume: 0.8, bump, music, screen };
    const midFade = showClockMod.resolveTakeFrame(take, 1500, transportBase, true);
    assert.equal(midFade.look.concertOptics.pixelFx.speedHz, 2.5, 'pixelFx.speedHz must snap at fade start');
    assert.equal(midFade.look.concertOptics.pixelFx.width, 0.7, 'pixelFx.width must snap at fade start');
    assert.ok(midFade.resolvedCuePreview && midFade.resolvedCuePreview.levels.beamIntensity > 0.2 && midFade.resolvedCuePreview.levels.beamIntensity < 1.0);

    const afterInterrupt = showClockMod.resolveTakeFrame(take, 2500, transportBase, true);
    assert.equal(afterInterrupt.look.concertOptics, undefined, 'Partial reset sentinel must clear optics');
    assert.equal(afterInterrupt.resolvedCuePreview, undefined, 'Non-fade look event interrupts prior cue fade');

    // Backward seek restores earlier state cleanly.
    const soughtBack = showClockMod.resolveTakeFrame(take, 500, transportBase, true);
    assert.deepEqual(soughtBack.look.concertOptics, activeOptics);
  });

  it('reconstructs deterministic runtime-only confetti burst activation across initial-on, false->true, repeated true, false->true retrigger, and backward seek', () => {
    const base = presetsMod.INITIAL_SHOW_STATE;
    const bump = { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false };
    const music = { kind: 'none', name: '', playing: false };
    const screen = { target: 'main-led', kind: 'none', name: '', playing: false };
    const transportBase = { look: base, cueId: null, camera: 'foh', volume: 0.8, bump, music, screen };

    const take = {
      durationMs: 10000,
      events: [
        { atMs: 0, look: base, cueId: null, camera: 'foh', volume: 0.8, bump, music, screen },
        { atMs: 1000, look: { concertOptics: confettiOptics } }, // false -> true (burst 1)
        { atMs: 2500, look: { concertOptics: { ...confettiOptics, heightHaze: false } } }, // true -> true (NO retrigger!)
        { atMs: 4000, look: { concertOptics: activeOptics } }, // true -> false (disable immediately)
        { atMs: 6000, look: { concertOptics: confettiOptics } }, // false -> true (burst 2)
      ],
    };

    assert.equal(showClockMod.resolveTakeFrame(take, 500, transportBase, true).resolvedConfettiBurst, undefined);

    const b1a = showClockMod.resolveTakeFrame(take, 1500, transportBase, true).resolvedConfettiBurst;
    assert.equal(b1a.active, true);
    assert.equal(b1a.burstIndex, 1);
    assert.equal(b1a.activatedAtMs, 1000);
    assert.equal(b1a.ageSeconds, 0.5);

    // Repeated true at 2500 ms must NOT retrigger burst 1!
    const b1b = showClockMod.resolveTakeFrame(take, 3000, transportBase, true).resolvedConfettiBurst;
    assert.equal(b1b.burstIndex, 1);
    assert.equal(b1b.activatedAtMs, 1000);
    assert.equal(b1b.seed, b1a.seed);
    assert.equal(b1b.ageSeconds, 2.0);

    // Disabled at 4000 ms suppresses immediately.
    assert.equal(showClockMod.resolveTakeFrame(take, 4500, transportBase, true).resolvedConfettiBurst, undefined);

    // Second false -> true at 6000 ms starts burst 2 with new seed.
    const b2 = showClockMod.resolveTakeFrame(take, 7250, transportBase, true).resolvedConfettiBurst;
    assert.equal(b2.burstIndex, 2);
    assert.equal(b2.activatedAtMs, 6000);
    assert.equal(b2.ageSeconds, 1.25);
    assert.notEqual(b2.seed, b1a.seed);

    // Backward seek reproduces exact burst 1 seed & age deterministically.
    const b1Back = showClockMod.resolveTakeFrame(take, 1500, transportBase, true).resolvedConfettiBurst;
    assert.deepEqual(b1Back, b1a);

    // Initial enabled at t=0 activates burst 1 at 0 ms.
    const initEnabled = showClockMod.resolveTakeFrame(
      { durationMs: 2000, events: [] },
      750,
      { ...transportBase, look: { ...base, concertOptics: confettiOptics } },
      true,
    ).resolvedConfettiBurst;
    assert.equal(initEnabled.active, true);
    assert.equal(initEnabled.burstIndex, 1);
    assert.equal(initEnabled.activatedAtMs, 0);
    assert.equal(initEnabled.ageSeconds, 0.75);
  });
});

describe('B2 Commit 4: local-design v7 recovery & ConcertOpticsDirector Detroit isolation', () => {
  it('persists look.concertOptics in local-design v7, keeps default designs <= v6, rejects unknown keys, and builds a v22 recovery show', () => {
    const rig = Object.values(presetsMod.RIG_TEMPLATES)[0];
    const store = new Map();
    const storage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    };

    // Default-only optics omits look and stays <= v6.
    savedDesignMod.writeSavedDesign({
      current: { rig, look: { concertOptics: opticsMod.cloneConcertOptics() } },
    }, storage);
    const rawDefault = JSON.parse(store.get(savedDesignMod.SAVED_DESIGN_KEY));
    assert.ok(rawDefault.version <= 6, `Expected <=6 for default optics local design, got v${rawDefault.version}`);
    assert.equal(rawDefault.current.look, undefined);

    // Non-default concertOptics bumps local design to v7 and round-trips through readSavedDesign & makeDesignRecoveryShow.
    const authored = opticsMod.normalizeConcertOptics({
      scenery: 'festival-mesh',
      gobo: { slot: 4, focus: 0.9 },
      heightHaze: true,
      venueGrounding: { enabled: true, trimSheets: true },
      mirrorBall: { enabled: true, rpm: 2.0 },
      balladPhones: true,
      pixelFx: { effect: 'rainbow', direction: 'radial', speedHz: 0.8, width: 0.5, colorMode: 'rainbow', target: 'all' },
      confetti: { enabled: true },
    });
    savedDesignMod.writeSavedDesign({ current: { rig, look: { concertOptics: authored } } }, storage);
    const rawV7 = JSON.parse(store.get(savedDesignMod.SAVED_DESIGN_KEY));
    assert.equal(rawV7.version, 7);
    const readBack = savedDesignMod.readSavedDesign(storage);
    assert.equal(readBack.status, 'ready');
    assert.deepEqual(readBack.record.current.look.concertOptics, authored);

    const recovery = savedDesignMod.makeDesignRecoveryShow(readBack.record.current);
    assert.equal(recovery.version, 22);
    assert.deepEqual(recovery.look.concertOptics, authored);

    // Reject unknown keys in look (e.g. glare or arbitrary ShowState fields) and reject look on v6 records.
    const badLook = structuredClone(rawV7);
    badLook.current.look.beamIntensity = 1;
    assert.equal(savedDesignMod.readSavedDesign({ getItem: () => JSON.stringify(badLook) }).status, 'corrupt');

    const badV6 = structuredClone(rawV7);
    badV6.version = 6;
    assert.equal(savedDesignMod.readSavedDesign({ getItem: () => JSON.stringify(badV6) }).status, 'corrupt');
  });

  it('keeps Detroit runtime optics isolated and reapplies authored ShowState.concertOptics on exit', async () => {
    const THREE = await import('three');
    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(0x020308, 0.015);
    const makeMat = () => new THREE.MeshStandardMaterial();
    const mats = {
      stageDeck: makeMat(),
      darkSteel: makeMat(),
      aluminumTruss: makeMat(),
      fixtureBody: makeMat(),
      hardwareBody: makeMat(),
      speakerCabinet: makeMat(),
      speakerGrille: makeMat(),
      chrome: makeMat(),
    };
    const host = {
      scene,
      renderer: { xr: { isPresenting: true }, getContext: () => ({}) },
      fog,
      renderTier: 'high',
      mats,
      isDisposed: () => false,
      getCurrentRig: () => undefined,
      getRoofY: () => 12,
      getCrowdBaseTransforms: () => [],
      isMainAppWebXrActive: () => false,
      hasWebXrLease: () => false,
      getMovingFixtures: () => [],
      rebuildRigBatcher: () => {},
      rebuildBeamPools: () => {},
      getReflectionCaptureBaseExclusions: () => [],
    };
    const director = new directorMod.ConcertOpticsDirector(host);
    const authored = opticsMod.normalizeConcertOptics({
      scenery: 'none',
      gobo: { slot: 0, focus: 0.25 },
      heightHaze: true,
      venueGrounding: { enabled: false, trimSheets: false },
      mirrorBall: { enabled: false, rpm: 1.5 },
      balladPhones: false,
      pixelFx: { effect: 'wave', direction: 'forward', speedHz: 1.1, width: 0.3, colorMode: 'accent', target: 'all' },
      confetti: { enabled: true },
    });
    director.applyAuthoredFromShowState(authored);
    assert.equal(director.isHeightHazeEnabled(), true);
    assert.equal(director.getActivePixelFx().effect, 'wave');
    assert.equal(director.isConfettiEnabled(), true);

    // Entering Detroit marks runtime act active without overwriting authored state; B5 Detroit acts own
    // pixelFx & confetti at runtime while preserving authored edits for restoration on release/exit.
    await director.setDetroitActOpticalScenery('detroit-act-1');
    assert.equal(director.isDetroitActActive(), true);
    assert.equal(director.getActivePixelFx().effect, 'sparkle', 'Detroit Act 1 owns runtime pixelFx');
    assert.equal(director.isConfettiEnabled(), false, 'Detroit Act 1 explicitly disables confetti');
    const updatedDuringDetroit = opticsMod.normalizeConcertOptics({
      ...authored,
      pixelFx: { ...authored.pixelFx, effect: 'chase', speedHz: 1.4 },
      confetti: { enabled: false },
    });
    director.applyAuthoredFromShowState(updatedDuringDetroit);
    assert.equal(director.getActivePixelFx().effect, 'sparkle', 'Authored updates do not clobber active Detroit runtime act');
    assert.equal(director.isConfettiEnabled(), false);

    // Releasing Detroit override when authored optics is UNCHANGED must still reconcile subsystems back to authored!
    await director.setDetroitActOpticalScenery('detroit-act-1');
    assert.equal(director.isDetroitActActive(), true);
    assert.equal(director.getDiagnostics().gobos.slot, 1);
    assert.equal(director.isMirrorBallEnabled(), true);
    assert.equal(director.getDiagnostics().venueGrounding.enabled, true);
    assert.equal(director.getDiagnostics().balladPhones.enabled, true);
    director.releaseDetroitOpticsOverride(false);
    // Calling applyAuthoredFromShowState with the exact same unchanged authored object must reapply authored optics!
    director.applyAuthoredFromShowState(updatedDuringDetroit);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(director.isDetroitActActive(), false);
    assert.equal(director.getDiagnostics().gobos.slot, 0, 'Unchanged authored optics must restore gobo slot after releasing Detroit override');
    assert.equal(director.isMirrorBallEnabled(), false, 'Unchanged authored optics must restore mirrorBall after releasing Detroit override');
    assert.equal(director.getDiagnostics().venueGrounding.enabled, false, 'Unchanged authored optics must restore venueGrounding after releasing Detroit override');
    assert.equal(director.getDiagnostics().balladPhones.enabled, false, 'Unchanged authored optics must restore balladPhones after releasing Detroit override');
    assert.equal(director.getActivePixelFx().effect, 'chase', 'Releasing Detroit override restores authored pixelFx');
    assert.equal(director.isConfettiEnabled(), false, 'Releasing Detroit override restores authored confetti');

    // Direct standalone releaseDetroitOpticsOverride() (default reapplyAuthored=true) also restores authored state.
    await director.setDetroitActOpticalScenery('detroit-act-1');
    assert.equal(director.getDiagnostics().gobos.slot, 1);
    assert.equal(director.isMirrorBallEnabled(), true);
    director.releaseDetroitOpticsOverride();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(director.isDetroitActActive(), false);
    assert.equal(director.getDiagnostics().gobos.slot, 0, 'Standalone releaseDetroitOpticsOverride() must reconcile live gobo slot to authored optics');
    assert.equal(director.isMirrorBallEnabled(), false, 'Standalone releaseDetroitOpticsOverride() must reconcile live mirrorBall to authored optics');

    // Leaving Detroit via null act also restores user authored state cleanly.
    await director.setDetroitActOpticalScenery('detroit-act-1');
    const exitSummary = await director.setDetroitActOpticalScenery(null);
    assert.equal(director.isDetroitActActive(), false);
    assert.equal(exitSummary.heightHaze, true);
    assert.equal(director.isHeightHazeEnabled(), true);
    assert.equal(director.getActivePixelFx().effect, 'chase');
    assert.equal(director.isConfettiEnabled(), false);

    director.dispose();
    for (const m of Object.values(mats)) m.dispose();
  });
});
