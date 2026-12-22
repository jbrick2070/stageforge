import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
const demoShowMod = await vite.ssrLoadModule('/src/data/demoShow.ts');
const demoLightingMod = await vite.ssrLoadModule('/src/data/demoLighting.ts');
const demoLooksMod = await vite.ssrLoadModule('/src/data/demoLooks.ts');
const demoTrackMod = await vite.ssrLoadModule('/src/data/demoTrack.ts');
const concertLightingMod = await vite.ssrLoadModule('/src/data/concertLighting.ts');
const movingGroupsMod = await vite.ssrLoadModule('/src/data/movingGroups.ts');
const presetsMod = { ...(await vite.ssrLoadModule('/src/data/presets.ts')), ...(await vite.ssrLoadModule('/src/data/showSeed.ts')) };

const {
  DEFAULT_DEMO_SECTIONS,
  DEFAULT_DEMO_TIMELINE,
  DEMO_TOTAL_BARS,
  DEMO_TOTAL_STEPS,
  OPENING_DONE_STEP,
  compileDemoTimeline,
  getDemoPosition,
} = demoShowMod;
const { applyDemoLighting, DEMO_BLACKOUT_STEPS, demoFade, isDemoOpeningBlack, setDemoCalm } = demoLightingMod;
const { headLook } = movingGroupsMod;
const { DEMO_PALETTES } = demoLooksMod;
const {
  DEMO_TRACK_FORMAT,
  demoTrackMsForStep,
  demoTrackStepAtMs,
  fetchDemoTrackAudio,
  getDemoTrackPosition,
  parseDemoTrackMap,
  probeDemoTrack,
  resolveDemoTrackAudioUrl,
  resolveDemoTrackMapUrl,
} = demoTrackMod;
const { INITIAL_SHOW_STATE } = presetsMod;

test.after(async () => {
  await vite.close();
});

// Exact HEAD baseline implementation of getDemoPosition (pinned prior to Sprint 10).
const HEAD_SECTIONS = [
  { id: 'intro', label: 'Walk-on', bars: 8 },
  { id: 'groove', label: 'First groove', bars: 8 },
  { id: 'build', label: 'Build', bars: 8 },
  { id: 'drop', label: 'First drop', bars: 8 },
  { id: 'breakdown', label: 'Breakdown', bars: 8 },
  { id: 'rebuild', label: 'Rebuild', bars: 8 },
  { id: 'finale', label: 'Finale', bars: 12 },
  { id: 'outro', label: 'Curtain call', bars: 4 },
];

const ALLOWED_PALETTE_PAIRS = new Set(
  Object.values(DEMO_PALETTES).map(([a, b]) => `${a}|${b}`),
);
const FORBIDDEN_DEMO_MODES = new Set(['flyout', 'ballyhoo', 'wave', 'crowd_scan']);

function headGetDemoPosition(absoluteStep) {
  const step = Math.max(0, Math.min(1024, absoluteStep));
  const bar = Math.min(63, Math.floor(step / 16));
  let startBar = 0;
  for (const section of HEAD_SECTIONS) {
    if (bar < startBar + section.bars) {
      return {
        sectionId: section.id,
        label: section.label,
        bar,
        barInSection: bar - startBar,
        sectionBars: section.bars,
        sectionProgress: (step / 16 - startBar) / section.bars,
        stepInBar: Math.min(15, Math.floor(step - bar * 16)),
        step,
        finished: step === 1024,
      };
    }
    startBar += section.bars;
  }
  throw new RangeError('Invalid demo position');
}

function assertRealLdDemoLook(look, pos, context) {
  assert.equal(look.strobeRate, 0, `${context}: strobeRate must remain 0`);
  assert.equal(look.laser.strobe, 0, `${context}: laser.strobe must remain 0`);
  assert.equal(look.laser.audienceScan, false, `${context}: audienceScan must remain false`);
  assert.ok(look.blinderLevel >= 0 && look.blinderLevel <= 0.55, `${context}: blinderLevel must stay in [0, 0.55]`);
  assert.ok(ALLOWED_PALETTE_PAIRS.has(`${look.primaryColor}|${look.accentColor}`), `${context}: palette pair ${look.primaryColor}|${look.accentColor} must be one of the 5 restrained palettes`);
  assert.notEqual(look.colorSplitMode, 'rainbow', `${context}: rainbow split is forbidden`);
  assert.ok(!FORBIDDEN_DEMO_MODES.has(look.movementMode), `${context}: forbidden movement mode ${look.movementMode}`);
  for (const group of ['beam', 'wash']) {
    const g = look.movingGroups?.[group];
    if (g?.movementMode) assert.ok(!FORBIDDEN_DEMO_MODES.has(g.movementMode), `${context}: forbidden ${group} mode ${g.movementMode}`);
    if (g?.colorSplitMode) assert.notEqual(g.colorSplitMode, 'rainbow', `${context}: rainbow ${group} split is forbidden`);
  }
  const laserAllowed = pos.sectionId === 'breakdown'
    || pos.sectionId === 'rebuild'
    || pos.sectionId === 'finale'
    || (pos.sectionId === 'drop' && (pos.roleOccurrence >= 3 || (pos.roleOccurrence === 2 && pos.sectionBars < 24)));
  if (!laserAllowed || pos.beforeDownbeat || pos.finished) {
    assert.equal(look.laser.enabled, false, `${context}: lasers withheld outside authored laser solo / late drops / finale`);
    assert.equal(look.laser.intensity, 0, `${context}: laser intensity must be 0 outside authored laser windows`);
  }
}

function validMap(overrides = {}) {
  return {
    format: DEMO_TRACK_FORMAT,
    version: 1,
    title: 'Deep House Blues',
    file: 'midnight-blues.mp3',
    bpm: 120,
    firstDownbeatMs: 0,
    sections: [
      { role: 'intro', label: 'Walk-on', bars: 8 },
      { role: 'groove', label: 'Verse groove', bars: 12 },
      { role: 'drop', label: '12-bar chorus', bars: 12 },
      { role: 'outro', label: 'Fade out', bars: 4 },
    ],
    ...overrides,
  };
}

test('parseDemoTrackMap accepts valid maps including 12-bar blues, repeated roles, fractional BPM and boundary limits', () => {
  const parsed = parseDemoTrackMap(validMap());
  assert.equal(parsed.format, DEMO_TRACK_FORMAT);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.title, 'Deep House Blues');
  assert.equal(parsed.file, 'midnight-blues.mp3');
  assert.equal(parsed.bpm, 120);
  assert.equal(parsed.firstDownbeatMs, 0);
  assert.equal(parsed.timeline.totalBars, 36);
  assert.equal(parsed.timeline.totalSteps, 36 * 16);
  assert.equal(Object.isFrozen(parsed), true);

  // Boundary: 3 sections, 70 BPM, wav extension, non-zero downbeat.
  const minMap = parseDemoTrackMap(validMap({
    file: 'a.wav',
    bpm: 70,
    firstDownbeatMs: 1250.5,
    sections: [
      { role: 'groove', label: 'A', bars: 1 },
      { role: 'drop', label: 'B', bars: 12 },
      { role: 'outro', label: 'C', bars: 1 },
    ],
  }));
  assert.equal(minMap.timeline.totalBars, 14);
  assert.equal(minMap.timeline.leadingIntroBars, 0);
  assert.equal(minMap.timeline.openingBlackoutBars, 0);

  // Boundary: 24 sections, 180 BPM, m4a/ogg, repeated roles, exactly 512 bars.
  const manySections = Array.from({ length: 24 }, (_, i) => ({
    role: i % 2 === 0 ? 'groove' : 'drop',
    label: `Part ${i + 1}`,
    bars: i < 8 ? 22 : 21, // 8*22 + 16*21 = 176 + 336 = 512
  }));
  const maxMap = parseDemoTrackMap(validMap({
    file: 'set_2026-01.ogg',
    bpm: 180,
    sections: manySections,
  }));
  assert.equal(maxMap.timeline.totalBars, 512);
  assert.equal(maxMap.sections.length, 24);
});

test('parseDemoTrackMap rejects every invalid or hostile input with a readable Error', () => {
  const cases = [
    ['null', null, /object/i],
    ['array', [], /object/i],
    ['wrong format', validMap({ format: 'other' }), /format/i],
    ['version 0', validMap({ version: 0 }), /version/i],
    ['newer version 2', validMap({ version: 2 }), /newer format version 2/i],
    ['float version', validMap({ version: 1.5 }), /version/i],
    ['empty title', validMap({ title: '   \u0000\u202E  ' }), /title/i],
    ['too-long title', validMap({ title: 'A'.repeat(81) }), /title/i],
    ['path traversal file', validMap({ file: '../secret.mp3' }), /file/i],
    ['subfolder file', validMap({ file: 'sub/track.mp3' }), /file/i],
    ['backslash file', validMap({ file: 'sub\\track.mp3' }), /file/i],
    ['url file', validMap({ file: 'https://evil.test/a.mp3' }), /file/i],
    ['dot-dot in name', validMap({ file: 'a..b.mp3' }), /file/i],
    ['bad extension', validMap({ file: 'track.exe' }), /file/i],
    ['bpm too low', validMap({ bpm: 69.9 }), /bpm/i],
    ['bpm too high', validMap({ bpm: 180.1 }), /bpm/i],
    ['bpm NaN', validMap({ bpm: Number.NaN }), /bpm/i],
    ['bpm Infinity', validMap({ bpm: Number.POSITIVE_INFINITY }), /bpm/i],
    ['negative firstDownbeatMs', validMap({ firstDownbeatMs: -1 }), /firstDownbeatMs/i],
    ['NaN firstDownbeatMs', validMap({ firstDownbeatMs: Number.NaN }), /firstDownbeatMs/i],
    ['too few sections', validMap({ sections: [] }), /between 1 and 24/i],
    ['too many sections', validMap({ sections: Array.from({ length: 25 }, (_, i) => ({ role: 'groove', label: `S${i}`, bars: 4 })) }), /between 1 and 24/i],
    ['unknown role', validMap({ sections: [{ role: 'intro', label: 'A', bars: 4 }, { role: 'chorus', label: 'B', bars: 4 }, { role: 'outro', label: 'C', bars: 4 }] }), /unknown role/i],
    ['zero bars', validMap({ sections: [{ role: 'intro', label: 'A', bars: 0 }, { role: 'groove', label: 'B', bars: 4 }, { role: 'outro', label: 'C', bars: 4 }] }), /bars/i],
    ['float bars', validMap({ sections: [{ role: 'intro', label: 'A', bars: 4.5 }, { role: 'groove', label: 'B', bars: 4 }, { role: 'outro', label: 'C', bars: 4 }] }), /bars/i],
    ['bars > 64', validMap({ sections: [{ role: 'intro', label: 'A', bars: 65 }, { role: 'groove', label: 'B', bars: 4 }, { role: 'outro', label: 'C', bars: 4 }] }), /bars/i],
    ['total bars > 512', validMap({ sections: Array.from({ length: 9 }, (_, i) => ({ role: 'groove', label: `S${i}`, bars: 60 })) }), /total bars/i],
    ['empty section label', validMap({ sections: [{ role: 'intro', label: '   ', bars: 4 }, { role: 'groove', label: 'B', bars: 4 }, { role: 'outro', label: 'C', bars: 4 }] }), /label/i],
    ['too-long section label', validMap({ sections: [{ role: 'intro', label: 'X'.repeat(49), bars: 4 }, { role: 'groove', label: 'B', bars: 4 }, { role: 'outro', label: 'C', bars: 4 }] }), /label/i],
  ];

  for (const [name, input, pattern] of cases) {
    assert.throws(
      () => parseDemoTrackMap(input),
      (err) => err instanceof Error && !(err instanceof TypeError) && pattern.test(err.message),
      `Expected readable error for ${name}`,
    );
  }

  // Non-plain prototype objects must be rejected cleanly before reading inherited properties.
  const inherited = Object.create(validMap());
  assert.throws(() => parseDemoTrackMap(inherited), /JSON object/i);
});

test('synth demo parity and V1 real-LD invariants: getDemoPosition matches HEAD and applyDemoLighting stays smooth and restrained across all 1/8 steps', () => {
  assert.equal(DEMO_TOTAL_BARS, 64);
  assert.equal(DEMO_TOTAL_STEPS, 1024);

  const palettesUsed = new Set();
  let prevSection = null;
  let prevBeam = 0;

  const checkStep = (step) => {
    const expectedPos = headGetDemoPosition(step);
    const actualPos = getDemoPosition(step);
    const actualViaArray = getDemoPosition(step, DEFAULT_DEMO_SECTIONS);
    assert.deepStrictEqual(actualPos, actualViaArray);

    // Every original DemoPosition field matches HEAD strictly.
    for (const key of Object.keys(expectedPos)) {
      assert.strictEqual(actualPos[key], expectedPos[key], `position.${key} mismatch at step ${step}`);
    }
    assert.strictEqual(actualPos.openingStep, expectedPos.step, `openingStep parity at step ${step}`);

    const actualLook = applyDemoLighting(INITIAL_SHOW_STATE, actualPos);
    assert.deepStrictEqual(actualLook, applyDemoLighting(INITIAL_SHOW_STATE, actualPos), `determinism at step ${step}`);
    assertRealLdDemoLook(actualLook, actualPos, `step ${step}`);
    palettesUsed.add(`${actualLook.primaryColor}|${actualLook.accentColor}`);

    if (actualPos.openingStep <= DEMO_BLACKOUT_STEPS && actualPos.sectionId === 'intro') {
      assert.equal(actualLook.beamIntensity, 0, `opening blackout beam at step ${step}`);
      assert.equal(actualLook.washIntensity, 0, `opening blackout wash at step ${step}`);
      assert.equal(actualLook.led.enabled, false, `opening blackout LED at step ${step}`);
    }
    if (prevSection === actualPos.sectionId && !actualPos.finished) {
      // Smooth continuous evaluation inside every section (no abrupt pre-drop cliff).
      assert.ok(Math.abs(actualLook.beamIntensity - prevBeam) < 0.08, `beam jump inside ${actualPos.sectionId} at step ${step}`);
    }
    prevSection = actualPos.sectionId;
    prevBeam = actualLook.beamIntensity;
  };

  // Every 1/8 step from 0 to 1024 inclusive (8,193 points) plus clamping bounds.
  for (let i = -4; i <= 1024 * 8 + 4; i++) {
    checkStep(i / 8);
  }
  assert.ok(palettesUsed.size <= 5, `expected <= 5 restrained palettes across song, got ${palettesUsed.size}`);

  // Deterministic pseudo-random float steps across the entire song, plus non-default ShowState with movingGroups.
  const richState = {
    ...INITIAL_SHOW_STATE,
    movingGroups: { beam: { primaryColor: '#ff00aa' } },
    motors: { ...INITIAL_SHOW_STATE.motors, speed: 0.77, podTargets: { p1: { height: 0.5, tilt: 0.2 } } },
    atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: 0.88, smokeOutput: 0.44, co2Active: true },
    led: { ...INITIAL_SHOW_STATE.led, tourText: 'TOUR 2026', customMediaUrl: 'blob:demo', customMediaType: 'video' },
  };
  let seed = 0x13579bdf;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 1000; i++) {
    const step = nextRand() * 1024;
    const actualPos = getDemoPosition(step);
    const look = applyDemoLighting(richState, actualPos);
    assertRealLdDemoLook(look, actualPos, `richState step ${step}`);
    assert.equal(look.led.tourText, 'TOUR 2026');
    assert.equal(look.led.customMediaUrl, 'blob:demo');
  }
});

test('role-to-look parity: custom track sections match synth demo at equal role occurrence and progress, and second drops elevate cleanly', () => {
  const customSections = [
    { role: 'intro', label: 'Slow open', bars: 16 },
    { role: 'groove', label: 'House pocket', bars: 12 },
    { role: 'build', label: 'Riser 1', bars: 4 },
    { role: 'drop', label: 'Blues drop 1', bars: 8 },
    { role: 'breakdown', label: 'Piano break', bars: 8 },
    { role: 'rebuild', label: 'Climb', bars: 8 },
    { role: 'drop', label: 'Blues drop 2', bars: 12 },
    { role: 'finale', label: 'Peak', bars: 12 },
    { role: 'outro', label: 'Goodnight', bars: 4 },
  ];
  const timeline = compileDemoTimeline(customSections);

  // Compare first drop (index 3, 8 bars starting at bar 32) against synth drop (bar 24, 8 bars) at equal progress.
  for (const offsetSteps of [0, 1, 2, 16, 48, 64, 96, 127]) {
    const synthPos = getDemoPosition(24 * 16 + offsetSteps, DEFAULT_DEMO_TIMELINE);
    const customPos = getDemoPosition(32 * 16 + offsetSteps, timeline);
    assert.equal(synthPos.sectionId, 'drop');
    assert.equal(customPos.sectionId, 'drop');
    assert.equal(customPos.roleOccurrence, synthPos.roleOccurrence);
    assert.equal(customPos.sectionProgress, synthPos.sectionProgress);
    assert.deepStrictEqual(
      applyDemoLighting(INITIAL_SHOW_STATE, customPos),
      applyDemoLighting(INITIAL_SHOW_STATE, synthPos),
    );
  }

  // Repeated 12-bar second drop elevates from first drop's warm_steel palette to gold_ice while keeping all real-LD invariants.
  const firstDropMid = getDemoPosition(32 * 16 + 4 * 16 + 4, timeline);
  const secondDropMid = getDemoPosition(56 * 16 + 6 * 16 + 6, timeline);
  assert.equal(secondDropMid.sectionId, 'drop');
  assert.equal(secondDropMid.roleOccurrence, 2);
  const firstDropLook = applyDemoLighting(INITIAL_SHOW_STATE, firstDropMid);
  const secondDropLook = applyDemoLighting(INITIAL_SHOW_STATE, secondDropMid);
  assertRealLdDemoLook(firstDropLook, firstDropMid, 'custom drop 1');
  assertRealLdDemoLook(secondDropLook, secondDropMid, 'custom drop 2');
  assert.notEqual(secondDropLook.primaryColor, firstDropLook.primaryColor);
  assert.equal(secondDropLook.laser.enabled, true);

  // Verify 16-bar leading intro plays the 8-bar reveal then holds at openingStep=128 without snapping back on groove.
  assert.equal(getDemoPosition(0, timeline).openingStep, 0);
  assert.equal(getDemoPosition(64, timeline).openingStep, 64);
  assert.equal(getDemoPosition(128, timeline).openingStep, 128);
  assert.equal(getDemoPosition(200, timeline).openingStep, 128);
  assert.equal(getDemoPosition(256, timeline).openingStep, 128); // groove bar 0 starts LED fade smoothly from 128
  assert.equal(getDemoPosition(352, timeline).openingStep, 224); // groove bar 6 completes LED fade

  // Verify compressed 4-bar leading intro scales openingStep by 2x and holds 1 blackout bar.
  const shortTimeline = compileDemoTimeline([
    { role: 'intro', label: 'Short intro', bars: 4 },
    { role: 'groove', label: 'Groove', bars: 8 },
    { role: 'outro', label: 'Outro', bars: 4 },
  ]);
  assert.equal(shortTimeline.openingBlackoutBars, 1);
  assert.equal(getDemoPosition(16, shortTimeline).openingStep, 32);
  assert.equal(getDemoPosition(64, shortTimeline).openingStep, 128);

  // Verify groove-first track skips opening blackout immediately (Wash-Only Solo at Q1, Monochrome LED Solo at Q3).
  const grooveFirst = compileDemoTimeline([
    { role: 'groove', label: 'Instant groove', bars: 8 },
    { role: 'drop', label: 'Drop', bars: 8 },
    { role: 'outro', label: 'End', bars: 4 },
  ]);
  assert.equal(grooveFirst.openingBlackoutBars, 0);
  assert.equal(getDemoPosition(0, grooveFirst).openingStep, OPENING_DONE_STEP);
  const grooveStart = applyDemoLighting(INITIAL_SHOW_STATE, getDemoPosition(8, grooveFirst));
  assert.ok(grooveStart.washIntensity > 0);
  assert.equal(grooveStart.beamIntensity, 0);
  assert.equal(grooveStart.led.enabled, false);
  const grooveLedSolo = applyDemoLighting(INITIAL_SHOW_STATE, getDemoPosition(80, grooveFirst));
  assert.equal(grooveLedSolo.led.enabled, true);
  assert.equal(grooveLedSolo.beamIntensity, 0);
});

test('track clock step math at downbeat, before downbeat, one bar in, across boundaries, and on ended', () => {
  const map = parseDemoTrackMap(validMap({
    bpm: 120,
    firstDownbeatMs: 500,
    sections: [
      { role: 'groove', label: 'Groove', bars: 4 },
      { role: 'build', label: 'Build', bars: 4 },
      { role: 'drop', label: 'Drop', bars: 12 },
      { role: 'outro', label: 'Outro', bars: 4 },
    ],
  }));

  // Before downbeat: negative raw step, holds opening blackout even though first section is groove.
  assert.equal(demoTrackStepAtMs(map, 0), -4);
  const pre = getDemoTrackPosition(map, 250, false);
  assert.equal(pre.beforeDownbeat, true);
  assert.equal(pre.step, 0);
  assert.equal(pre.openingStep, 0);
  assert.equal(pre.finished, false);
  const preLook = applyDemoLighting(INITIAL_SHOW_STATE, pre);
  assert.equal(preLook.beamIntensity, 0);
  assert.equal(preLook.washIntensity, 0);
  assert.equal(preLook.led.enabled, false);

  // Exactly at firstDownbeatMs: step 0, bar 0, no longer beforeDownbeat.
  assert.equal(demoTrackStepAtMs(map, 500), 0);
  const atDownbeat = getDemoTrackPosition(map, 500, false);
  assert.equal(atDownbeat.beforeDownbeat, undefined);
  assert.equal(atDownbeat.sectionId, 'groove');
  assert.equal(atDownbeat.bar, 0);
  assert.equal(atDownbeat.step, 0);

  // One bar in at 120 BPM = 2000 ms after downbeat = 2500 ms -> step 16, bar 1.
  assert.equal(demoTrackStepAtMs(map, 2500), 16);
  assert.equal(demoTrackMsForStep(map, 16), 2500);
  const oneBar = getDemoTrackPosition(map, 2500, false);
  assert.equal(oneBar.sectionId, 'groove');
  assert.equal(oneBar.bar, 1);
  assert.equal(oneBar.barInSection, 1);

  // Across section boundaries: bar 4 (8500 ms) -> build; bar 8 (16500 ms) -> 12-bar drop; bar 20 (40500 ms) -> outro.
  assert.equal(getDemoTrackPosition(map, 8500, false).sectionId, 'build');
  assert.equal(getDemoTrackPosition(map, 16500, false).sectionId, 'drop');
  assert.equal(getDemoTrackPosition(map, 16500, false).sectionBars, 12);
  assert.equal(getDemoTrackPosition(map, 40500, false).sectionId, 'outro');

  // Audio ends early before totalSteps: finished becomes true.
  const endedEarly = getDemoTrackPosition(map, 10000, true);
  assert.equal(endedEarly.finished, true);
});

test('URL resolution stays same-origin across root, GitHub Pages subpath, and Electron stageforge://app/', () => {
  const rootMap = resolveDemoTrackMapUrl('/', 'http://127.0.0.1:4179/');
  assert.equal(rootMap.href, 'http://127.0.0.1:4179/demo/track.json');
  assert.equal(resolveDemoTrackAudioUrl(rootMap, 'track.mp3').href, 'http://127.0.0.1:4179/demo/track.mp3');

  const pagesMap = resolveDemoTrackMapUrl('/stageforge/', 'https://jbrick2070.github.io/stageforge/');
  assert.equal(pagesMap.href, 'https://jbrick2070.github.io/stageforge/demo/track.json');
  assert.equal(resolveDemoTrackAudioUrl(pagesMap, 'track.mp3').href, 'https://jbrick2070.github.io/stageforge/demo/track.mp3');

  const electronMap = resolveDemoTrackMapUrl('./', 'stageforge://app/');
  assert.equal(electronMap.href, 'stageforge://app/demo/track.json');
  assert.equal(resolveDemoTrackAudioUrl(electronMap, 'track.mp3').href, 'stageforge://app/demo/track.mp3');

  assert.throws(() => resolveDemoTrackAudioUrl(pagesMap, '../escape.mp3'), /plain basename/i);
});

test('timeline edge cases: 1-bar intro scale 8, non-leading intro, array vs compiled parity, and audio longer/shorter than map', () => {
  // 1-bar leading intro compresses 128-step reveal by 8x -> 1 blackout bar.
  const oneBarSections = [
    { role: 'intro', label: 'Quick intro', bars: 1 },
    { role: 'groove', label: 'Groove', bars: 4 },
    { role: 'outro', label: 'Outro', bars: 4 },
  ];
  const oneBarTimeline = compileDemoTimeline(oneBarSections);
  assert.equal(oneBarTimeline.openingBlackoutBars, 1);
  assert.equal(getDemoPosition(4, oneBarTimeline).openingStep, 32);
  assert.equal(getDemoPosition(16, oneBarTimeline).openingStep, 128);
  assert.deepStrictEqual(getDemoPosition(20, oneBarSections), getDemoPosition(20, oneBarTimeline));

  // Non-leading intro gets section-relative choreography (not stuck at static 0.38) and repeated roles match at equal progress!
  const midIntro = compileDemoTimeline([
    { role: 'groove', label: 'Open groove', bars: 4 },
    { role: 'intro', label: 'Interlude 1', bars: 4 },
    { role: 'drop', label: 'Chorus', bars: 4 },
    { role: 'intro', label: 'Interlude 2', bars: 4 },
    { role: 'groove', label: 'Later groove', bars: 4 },
  ]);
  const interlude1 = getDemoPosition(4 * 16 + 40, midIntro);
  const interlude2 = getDemoPosition(12 * 16 + 40, midIntro);
  assert.equal(interlude1.sectionId, 'intro');
  assert.equal(interlude1.isOpening, false);
  assert.equal(interlude1.sectionIndex, 1);
  assert.equal(interlude2.sectionIndex, 3);
  assert.deepStrictEqual(
    applyDemoLighting(INITIAL_SHOW_STATE, interlude1),
    applyDemoLighting(INITIAL_SHOW_STATE, interlude2),
    'repeated non-opening intro occurrences must produce identical looks at equal progress',
  );
  // Two non-opening grooves also produce identical looks at equal progress
  const groove1 = getDemoPosition(0 * 16 + 24, midIntro);
  const groove2 = getDemoPosition(16 * 16 + 24, midIntro);
  assert.equal(groove1.isOpeningTransition, false);
  assert.equal(groove2.isOpeningTransition, false);
  assert.deepStrictEqual(
    applyDemoLighting(INITIAL_SHOW_STATE, groove1),
    applyDemoLighting(INITIAL_SHOW_STATE, groove2),
    'repeated groove occurrences without leading intro must produce identical looks',
  );

  // Single-section map is valid (Codex Sprint 10 amendment)
  const singleSection = parseDemoTrackMap(validMap({
    sections: [{ role: 'drop', label: 'One-drop jam', bars: 12 }],
  }));
  assert.equal(singleSection.sections.length, 1);
  assert.equal(singleSection.timeline.totalBars, 12);
  assert.equal(getDemoPosition(0, singleSection.timeline).sectionIndex, 0);

  // Frozen timeline position parity against stored fixture generated from pre-Sprint-10 commit 3361daa,
  // plus V1 real-LD invariants across both initial and rich states.
  const goldenPath = path.join(process.cwd(), 'tests', 'fixtures', 'demo-synth-golden.json');
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
  assert.equal(golden.oracleCommit, '3361daa5d81e4f8bc7fbbea1bcabf7acca9f23df');
  for (const sample of golden.samples) {
    const pos = getDemoPosition(sample.step);
    for (const key of Object.keys(sample.position)) {
      assert.deepStrictEqual(pos[key], sample.position[key], `golden pos.${key} mismatch at step ${sample.step}`);
    }
    assertRealLdDemoLook(applyDemoLighting(golden.initialState, pos), pos, `golden initial step ${sample.step}`);
    assertRealLdDemoLook(applyDemoLighting(golden.richState, pos), pos, `golden rich step ${sample.step}`);
  }

  // Audio running longer than map clamps at totalSteps and sets finished=true; beforeDownbeat+ended also marks finished.
  const map = parseDemoTrackMap(validMap({
    bpm: 120,
    firstDownbeatMs: 500,
    sections: [
      { role: 'intro', label: 'I', bars: 4 },
      { role: 'groove', label: 'G', bars: 4 },
      { role: 'outro', label: 'O', bars: 4 },
    ],
  }));
  const pastEnd = getDemoTrackPosition(map, 120_000, false);
  assert.equal(pastEnd.finished, true);
  assert.equal(pastEnd.step, map.timeline.totalSteps);
  assert.equal(pastEnd.sectionId, 'outro');

  const endedBeforeDownbeat = getDemoTrackPosition(map, 100, true);
  assert.equal(endedBeforeDownbeat.finished, true);
});

test('probeDemoTrack and fetchDemoTrackAudio handle 404, 204, HTML fallback, UTF-8 BOM, oversize bodies, redirects, and empty audio', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. 404 -> null silently
    globalThis.fetch = async () => new Response('Not found', { status: 404 });
    assert.equal(await probeDemoTrack('/', 'http://127.0.0.1:4179/'), null);

    // 2. 204 -> null silently
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await probeDemoTrack('/', 'http://127.0.0.1:4179/'), null);

    // 3. Vite SPA HTML 200 -> null silently
    globalThis.fetch = async () => new Response('<!doctype html><html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
    assert.equal(await probeDemoTrack('/', 'http://127.0.0.1:4179/'), null);

    // 4. UTF-8 BOM JSON -> parsed cleanly on subpath
    const bomJson = '\uFEFF' + JSON.stringify(validMap({ file: 'song.wav' }));
    globalThis.fetch = async (url) => {
      assert.equal(url, 'https://example.test/stageforge/demo/track.json');
      return new Response(bomJson, { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const found = await probeDemoTrack('/stageforge/', 'https://example.test/stageforge/');
    assert.ok(found);
    assert.equal(found.audioUrl, 'https://example.test/stageforge/demo/song.wav');

    // 5. Redirect error -> probe returns null silently
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch: redirect error'); };
    assert.equal(await probeDemoTrack('/', 'http://127.0.0.1:4179/'), null);

    // 6. Oversize Content-Length on map -> probe returns null silently
    globalThis.fetch = async () => new Response('{}', {
      status: 200,
      headers: { 'content-length': String(128 * 1024) },
    });
    assert.equal(await probeDemoTrack('/', 'http://127.0.0.1:4179/'), null);

    // 7. Oversize streamed map without Content-Length -> probe returns null silently
    globalThis.fetch = async () => new Response(new Uint8Array(70 * 1024), { status: 200 });
    assert.equal(await probeDemoTrack('/', 'http://127.0.0.1:4179/'), null);

    // 8. fetchDemoTrackAudio rejects HTML 200 fallback, zero-byte audio, and oversize Content-Length
    globalThis.fetch = async () => new Response('<html>spa</html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    await assert.rejects(() => fetchDemoTrackAudio(found), /HTML instead of an audio/i);

    globalThis.fetch = async () => new Response(new Uint8Array(0), {
      status: 200,
      headers: { 'content-type': 'audio/wav' },
    });
    await assert.rejects(() => fetchDemoTrackAudio(found), /empty/i);

    globalThis.fetch = async () => new Response(new Uint8Array(16), {
      status: 200,
      headers: { 'content-type': 'audio/wav', 'content-length': String(20 * 1024 * 1024) },
    });
    await assert.rejects(() => fetchDemoTrackAudio(found), /size limit/i);

    // 9. Valid audio bytes return a File with matching name and mime type
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { 'content-type': 'audio/wav', 'content-length': '4' },
    });
    const audioFile = await fetchDemoTrackAudio(found);
    assert.equal(audioFile.name, 'song.wav');
    assert.equal(audioFile.type, 'audio/wav');
    assert.equal(audioFile.size, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('shipped public/demo/track.json and track.mp3 parse cleanly, match pinned digests, cover full 309.6 s audio, and preserve measured boundaries', () => {
  const demoDir = path.join(process.cwd(), 'public', 'demo');
  const mapRaw = readFileSync(path.join(demoDir, 'track.json'), 'utf8');
  const mapLf = mapRaw.replace(/\r\n/g, '\n');
  const mapDigest = createHash('sha256').update(mapLf, 'utf8').digest('hex');
  const mapCrlfDigest = createHash('sha256').update(mapLf.replace(/\n/g, '\r\n').replace(/\r\n/g, '\n'), 'utf8').digest('hex');
  assert.equal(mapDigest, '70ec3e36e060c0680d3994145cd08a877df4763077a6786dea90b04bb49a774d');
  assert.equal(mapCrlfDigest, mapDigest);

  const map = parseDemoTrackMap(JSON.parse(mapLf));
  assert.equal(map.title, 'StageForge demo track');
  assert.equal(map.file, 'track.mp3');
  assert.equal(map.bpm, 122);
  assert.equal(map.firstDownbeatMs, 96);
  assert.equal(map.sections.length, 11);
  assert.equal(map.timeline.totalBars, 158);
  assert.equal(map.timeline.totalSteps, 158 * 16);

  // Verify the audio asset exists, stays under the 4 MB mobile budget, matches its pinned SHA-256, and starts with an ID3/MP3 header.
  const mp3Bytes = readFileSync(path.join(demoDir, map.file));
  assert.equal(mp3Bytes.byteLength, 3_715_925);
  assert.ok(mp3Bytes.byteLength < 4 * 1024 * 1024, 'shipped demo track must stay under 4 MiB');
  const mp3Digest = createHash('sha256').update(mp3Bytes).digest('hex');
  assert.equal(mp3Digest, 'f56ef9cea0b9406d694f2555a241072ece91d479bf85bd819ef7faec5841bd8e');
  const isId3 = mp3Bytes[0] === 0x49 && mp3Bytes[1] === 0x44 && mp3Bytes[2] === 0x33;
  const isMp3Sync = mp3Bytes[0] === 0xff && (mp3Bytes[1] & 0xe0) === 0xe0;
  assert.ok(isId3 || isMp3Sync, 'track.mp3 must start with an ID3 tag or MP3 frame sync');

  // Verify measured bar boundaries: Kick enters at bar 17 (0:31.6) and Breakdown at bar 109 (3:32.6).
  const kickStartMs = demoTrackMsForStep(map, 16 * 16);
  assert.ok(Math.abs(kickStartMs - 31_571.4) < 1, `expected Kick enters near 31,571 ms, got ${kickStartMs}`);
  const kickPos = getDemoTrackPosition(map, kickStartMs + 50, false);
  assert.equal(kickPos.sectionId, 'drop');
  assert.equal(kickPos.label, 'Kick enters');
  assert.equal(kickPos.bar, 16);

  const breakdownStartMs = demoTrackMsForStep(map, 108 * 16);
  assert.ok(Math.abs(breakdownStartMs - 212_555.0) < 1, `expected Breakdown near 212,555 ms, got ${breakdownStartMs}`);
  const breakdownPos = getDemoTrackPosition(map, breakdownStartMs + 50, false);
  assert.equal(breakdownPos.sectionId, 'breakdown');
  assert.equal(breakdownPos.label, 'Breakdown');
  assert.equal(breakdownPos.bar, 108);

  // The 158-bar map runs ~1.32 s past the 309.6 s audio on purpose so bar lines stay exact;
  // AudioEngine closes playback cleanly through the audio element's ended flag.
  const mappedEndMs = demoTrackMsForStep(map, map.timeline.totalSteps);
  assert.ok(mappedEndMs > 309_600 && mappedEndMs < 312_000, `expected map duration ~310.92 s, got ${mappedEndMs} ms`);
  const nearEndPlaying = getDemoTrackPosition(map, 309_600, false);
  assert.equal(nearEndPlaying.sectionId, 'outro');
  assert.equal(nearEndPlaying.bar, 157);
  assert.equal(nearEndPlaying.finished, false);
  const nearEndEnded = getDemoTrackPosition(map, 309_600, true);
  assert.equal(nearEndEnded.sectionId, 'outro');
  assert.equal(nearEndEnded.finished, true);
});

test('Playwright test locators for "Play demo" use exact matching so they never collide with "Play demo track"', () => {
  const roots = [path.join(process.cwd(), 'tests', 'e2e'), path.join(process.cwd(), 'tests', 'desktop')];
  const violations = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!/\.(mjs|js|ts|tsx)$/.test(entry.name)) continue;
      const content = readFileSync(fullPath, 'utf8');
      const rel = path.relative(process.cwd(), fullPath);
      // Catch single-line or multi-line getByRole / getByText locators that match "Play demo" non-exactly.
      const regexCall = /getBy(?:Role|Text)\s*\([\s\S]{0,160}?\/play demo\/i/g;
      for (const m of content.matchAll(regexCall)) {
        const lineNo = content.slice(0, m.index).split(/\r?\n/).length;
        violations.push(`${rel}:${lineNo}: non-exact regex locator for "Play demo"`);
      }
      const stringCall = /getByRole\s*\([^)]*?name\s*:\s*['"]Play demo['"]([^)]*)\)/g;
      for (const m of content.matchAll(stringCall)) {
        if (!/exact\s*:\s*true/.test(m[1])) {
          const lineNo = content.slice(0, m.index).split(/\r?\n/).length;
          violations.push(`${rel}:${lineNo}: getByRole("Play demo") missing exact: true`);
        }
      }
      const textCall = /getByText\s*\(\s*['"]Play demo['"]\s*(?:,\s*\{([^}]*)\})?\s*\)/g;
      for (const m of content.matchAll(textCall)) {
        if (!m[1] || !/exact\s*:\s*true/.test(m[1])) {
          const lineNo = content.slice(0, m.index).split(/\r?\n/).length;
          violations.push(`${rel}:${lineNo}: getByText("Play demo") missing exact: true`);
        }
      }
    }
  };
  for (const dir of roots) walk(dir);
  assert.deepStrictEqual(violations, []);
});

test('custom LED text never latches the wall on tour_text when the director feeds its own output back, and a named Easy Build stage keeps its name', () => {
  const custom = { ...INITIAL_SHOW_STATE, autoDirector: true, led: { ...INITIAL_SHOW_STATE.led, visualMode: 'tunnel', tourText: 'MY BAND' } };
  const plainRig = { name: 'My rig', trussPods: [], platforms: [] };
  const easyRig = { name: 'Easy Build stage', trussPods: [], platforms: [] };
  let fedBack = custom;
  let easyFedBack = { ...custom, led: { ...custom.led, visualMode: 'tour_text' } };
  let sawTourText = false;
  let sawOtherAfterTourText = false;
  for (let step = 0; step < DEMO_TOTAL_STEPS; step++) {
    const pos = getDemoPosition(step);
    const fresh = applyDemoLighting(custom, pos, plainRig);
    fedBack = applyDemoLighting(fedBack, pos, plainRig);
    assert.equal(fedBack.led.visualMode, fresh.led.visualMode, `plain rig follows the phrase at step ${step}`);
    if (fedBack.led.visualMode === 'tour_text') sawTourText = true;
    else if (sawTourText) sawOtherAfterTourText = true;
    easyFedBack = applyDemoLighting(easyFedBack, pos, easyRig);
    assert.equal(easyFedBack.led.visualMode, 'tour_text', `Easy Build stage name stays on the wall at step ${step}`);
    assert.equal(easyFedBack.led.tourText, 'MY BAND');
  }
  assert.ok(sawTourText, 'demo has a tour_text phrase');
  assert.ok(sawOtherAfterTourText, 'wall leaves tour_text after a tour_text phrase');
});

test('an Easy Build stage is lit from the first bar in its own colours', () => {
  const state = {
    ...INITIAL_SHOW_STATE,
    autoDirector: true,
    primaryColor: '#9974ff',
    accentColor: '#ff66cc',
    atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: 0.42 },
  };
  const easyRig = { name: 'Easy Build stage', trussPods: [], platforms: [] };
  const plainRig = { name: 'My rig', trussPods: [], platforms: [] };

  for (let step = 0; step < DEMO_TOTAL_STEPS; step += 16) {
    const pos = getDemoPosition(step);
    if (pos.sectionId === 'outro') continue;
    const res = applyDemoLighting(state, pos, easyRig);
    assert.ok(res.washIntensity >= 0.5, `step ${step} (${pos.sectionId}) washIntensity ${res.washIntensity} < 0.5`);
    assert.equal(res.led.enabled, true, `step ${step} (${pos.sectionId}) led.enabled`);
    assert.ok(res.led.brightness >= 0.5, `step ${step} (${pos.sectionId}) led.brightness ${res.led.brightness} < 0.5`);
    assert.equal(res.primaryColor, state.primaryColor, `step ${step} primaryColor`);
    assert.equal(res.accentColor, state.accentColor, `step ${step} accentColor`);
    assert.equal(res.atmo.hazeLevel, state.atmo.hazeLevel, `step ${step} hazeLevel`);
    assert.ok(res.blinderLevel <= 0.55, `step ${step} blinderLevel`);
    assert.equal(res.strobeRate, 0, `step ${step} strobeRate`);
    assert.equal(res.atmo.co2Active, false, `step ${step} co2Active`);
  }

  const preDownbeat = { ...getDemoPosition(0), beforeDownbeat: true };
  const preRes = applyDemoLighting(state, preDownbeat, easyRig);
  assert.ok(preRes.washIntensity >= 0.5, 'beforeDownbeat washIntensity >= 0.5');
  assert.equal(preRes.led.enabled, true, 'beforeDownbeat led.enabled');
  assert.ok(preRes.led.brightness >= 0.5, 'beforeDownbeat led.brightness >= 0.5');
  assert.equal(preRes.primaryColor, state.primaryColor, 'beforeDownbeat primaryColor');
  assert.equal(preRes.accentColor, state.accentColor, 'beforeDownbeat accentColor');
  assert.equal(preRes.atmo.hazeLevel, state.atmo.hazeLevel, 'beforeDownbeat hazeLevel');
  assert.ok(preRes.blinderLevel <= 0.55, 'beforeDownbeat blinderLevel');
  assert.equal(preRes.strobeRate, 0, 'beforeDownbeat strobeRate');
  assert.equal(preRes.atmo.co2Active, false, 'beforeDownbeat co2Active');

  for (const step of [0, 64, 1024]) {
    const pos = getDemoPosition(step);
    assert.deepEqual(
      applyDemoLighting(state, pos, plainRig),
      applyDemoLighting(state, pos, false),
      `plain rig matches false at step ${step}`,
    );
  }
  assert.equal(isDemoOpeningBlack(getDemoPosition(0), easyRig), false);
  assert.equal(isDemoOpeningBlack(getDemoPosition(0)), true);
});

// X1: body idle watchdog.
const x1Track = { mapUrl: 'https://example.invalid/stageforge/track/map.json', map: { file: 'track.mp3' } };
const x1Response = (start) => new Response(new ReadableStream({ start }), { headers: { 'content-type': 'audio/mpeg' } });
const x1Wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('X1 silent body after headers rejects with DemoTrackTimeoutError and cancels the reader', async () => {
  let cancelled = false;
  const res = new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array([1])); },
    cancel() { cancelled = true; },
  }), { headers: { 'content-type': 'audio/mpeg' } });
  const started = Date.now();
  await assert.rejects(fetchDemoTrackAudio(x1Track, undefined, undefined, res, { idleTimeoutMs: 60 }),
    (error) => error.name === 'DemoTrackTimeoutError');
  assert.ok(Date.now() - started < 1000);
  assert.equal(cancelled, true);
});

test('X1 slow but progressing body is not timed out', async () => {
  const res = x1Response((c) => {
    let n = 0;
    const tick = setInterval(() => {
      c.enqueue(new Uint8Array([n]));
      if (++n === 6) { clearInterval(tick); c.close(); }
    }, 30);
  });
  const file = await fetchDemoTrackAudio(x1Track, undefined, undefined, res, { idleTimeoutMs: 100 });
  assert.equal(file.size, 6);
});

test('X1 user abort rejects promptly with the abort reason, not a timeout', async () => {
  const ctrl = new AbortController();
  const res = x1Response((c) => { c.enqueue(new Uint8Array([1])); });
  const pending = fetchDemoTrackAudio(x1Track, ctrl.signal, undefined, res, { idleTimeoutMs: 5000 });
  await x1Wait(10);
  ctrl.abort();
  await assert.rejects(pending, (error) => error.name !== 'DemoTrackTimeoutError');
});

test('X1 abort listener is removed after completion and a direct fetch that never answers is bounded', async () => {
  const ctrl = new AbortController();
  let adds = 0; let removes = 0;
  const add = ctrl.signal.addEventListener.bind(ctrl.signal);
  const remove = ctrl.signal.removeEventListener.bind(ctrl.signal);
  ctrl.signal.addEventListener = (...a) => { adds++; return add(...a); };
  ctrl.signal.removeEventListener = (...a) => { removes++; return remove(...a); };
  const ok = x1Response((c) => { c.enqueue(new Uint8Array([1, 2])); c.close(); });
  await fetchDemoTrackAudio(x1Track, ctrl.signal, undefined, ok);
  assert.equal(adds, removes);
  assert.ok(adds > 0);

  const original = globalThis.fetch;
  globalThis.fetch = (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  try {
    await assert.rejects(fetchDemoTrackAudio(x1Track, undefined, undefined, undefined, { idleTimeoutMs: 40 }),
      (error) => error.name === 'DemoTrackTimeoutError');
  } finally {
    globalThis.fetch = original;
  }
});

test('Sprint 135: setDemoCalm caps blinders at 0.15, suppresses CO2, and scales head movement speeds by 0.6 across all 1/8 steps', () => {
  const firstPos = getDemoPosition(0);
  const firstOff = applyDemoLighting(INITIAL_SHOW_STATE, firstPos, true);
  let sawHighBlinder = false;
  let sawCo2 = false;

  const stripCalmFields = (look) => ({
    ...look,
    blinderLevel: 0,
    movementSpeed: 0,
    movingGroups: {
      ...look.movingGroups,
      beam: { ...look.movingGroups.beam, movementSpeed: 0 },
      wash: { ...look.movingGroups.wash, movementSpeed: 0 },
    },
    atmo: { ...look.atmo, co2Active: false },
  });

  try {
    for (let tick = 0; tick <= DEMO_TOTAL_STEPS * 8; tick++) {
      const step = tick / 8;
      const pos = getDemoPosition(step);
      setDemoCalm(false);
      const off = applyDemoLighting(INITIAL_SHOW_STATE, pos, true);
      if (off.blinderLevel > 0.15) sawHighBlinder = true;
      if (off.atmo.co2Active) sawCo2 = true;

      setDemoCalm(true);
      const calm = applyDemoLighting(INITIAL_SHOW_STATE, pos, true);

      assert.equal(calm.blinderLevel, Math.min(0.15, off.blinderLevel), `blinderLevel at step ${step}`);
      assert.equal(calm.atmo.co2Active, false, `co2Active at step ${step}`);
      assert.ok(
        Math.abs(calm.movementSpeed - off.movementSpeed * 0.6) < 1e-9,
        `movementSpeed at step ${step}: ${calm.movementSpeed} vs ${off.movementSpeed * 0.6}`,
      );
      assert.ok(
        Math.abs((calm.movingGroups.beam.movementSpeed ?? 0) - (off.movingGroups.beam.movementSpeed ?? 0) * 0.6) < 1e-9,
        `beam.movementSpeed at step ${step}`,
      );
      assert.ok(
        Math.abs((calm.movingGroups.wash.movementSpeed ?? 0) - (off.movingGroups.wash.movementSpeed ?? 0) * 0.6) < 1e-9,
        `wash.movementSpeed at step ${step}`,
      );
      assert.ok(
        Math.abs(headLook(calm, 'beam').movementSpeed - headLook(off, 'beam').movementSpeed * 0.6) < 1e-9,
        `headLook beam speed at step ${step}`,
      );
      assert.deepStrictEqual(stripCalmFields(calm), stripCalmFields(off), `non-calm fields at step ${step}`);
    }
  } finally {
    setDemoCalm(false);
  }

  assert.equal(sawHighBlinder, true, 'expected at least one step with off blinderLevel > 0.15');
  assert.equal(sawCo2, true, 'expected at least one step with off co2Active === true');
  assert.deepStrictEqual(applyDemoLighting(INITIAL_SHOW_STATE, firstPos, true), firstOff, 'off output unchanged after reset');
});

test('isEasyStageRig guards lightingProfileId, handles null/undefined, and preserves live haze and outro taper', () => {
  const { isEasyStageRig } = concertLightingMod;
  assert.equal(isEasyStageRig(null), false);
  assert.equal(isEasyStageRig(undefined), false);
  assert.equal(isEasyStageRig({ name: 'My rig' }), false);
  assert.equal(isEasyStageRig({ name: 'Easy Build stage' }), true);

  const easyRig = { name: 'Easy Build stage', trussPods: [], platforms: [] };
  const baseState = {
    ...INITIAL_SHOW_STATE,
    autoDirector: true,
    primaryColor: '#9974ff',
    accentColor: '#58bcff',
    atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: 0.7 },
  };
  const detroitPos = { ...getDemoPosition(0), lightingProfileId: 'detroit-act-1', label: 'Overture' };
  assert.equal(isDemoOpeningBlack(detroitPos, easyRig), true);
  assert.deepEqual(
    applyDemoLighting(baseState, detroitPos, easyRig),
    applyDemoLighting(baseState, detroitPos, { name: 'My rig', trussPods: [], platforms: [] }),
  );

  const outroPos = getDemoPosition(DEMO_TOTAL_STEPS - 64);
  assert.equal(outroPos.sectionId, 'outro');
  const outroRes = applyDemoLighting(baseState, outroPos, easyRig);
  assert.ok(outroRes.washIntensity >= 0.1 && outroRes.washIntensity <= 0.55);
  assert.equal(outroRes.atmo.hazeLevel, 0.7);
});
