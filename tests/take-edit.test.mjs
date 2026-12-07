import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
after(() => server.close());

const { trimTake, trimShowTake, MIN_TRIMMED_TAKE_MS } = await server.ssrLoadModule('/src/data/takeEdit.ts');
const { RIG_TEMPLATES } = await server.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE } = await server.ssrLoadModule('/src/data/showSeed.ts');
const { EMPTY_BUMP_STATE } = await server.ssrLoadModule('/src/input/bumpLedger.ts');
const { cloneConcertOptics, DEFAULT_CONCERT_OPTICS } = await server.ssrLoadModule('/src/data/concertOptics.ts');
const { makeShowFile, parseShowFile } = await server.ssrLoadModule('/src/data/showFile.ts');

function makeBase(overrides = {}) {
  return {
    look: structuredClone(INITIAL_SHOW_STATE),
    cueId: null,
    camera: 'foh',
    volume: 0.72,
    bump: { ...EMPTY_BUMP_STATE },
    music: { kind: 'none', name: '', playing: false },
    screen: { target: 'main-led', kind: 'none', name: '', playing: false },
    ...overrides,
  };
}

function lookWithConfetti(enabled) {
  const optics = cloneConcertOptics(DEFAULT_CONCERT_OPTICS);
  optics.confetti.enabled = enabled;
  return { concertOptics: optics };
}

test('trimTake synthesizes Event 0 with advanced music/video offsets, splits straddling fades, and preserves metadata', () => {
  const base = makeBase();
  const timeline = {
    durationMs: 10000,
    frameRate: 30,
    timecodeOffsetMs: 5000,
    events: [
      {
        atMs: 0,
        look: structuredClone(INITIAL_SHOW_STATE),
        music: { kind: 'file', name: 'track.mp3', playing: true, offsetSeconds: 1.0 },
        screen: { target: 'main-led', kind: 'video', name: 'loop.mp4', playing: true, offsetSeconds: 2.0 },
      },
      {
        atMs: 1000,
        look: { beamIntensity: 1.0, washIntensity: 0.8 },
        cueId: 'cue-1',
        cueFade: { durationMs: 2000, from: { beamIntensity: 0.2, washIntensity: 0.2 }, to: { beamIntensity: 1.0, washIntensity: 0.8 } },
      },
      { atMs: 4500, look: { beamIntensity: 0.4 }, camera: 'wide_arena' },
      { atMs: 8500, look: { blackout: true } },
    ],
  };

  // Trim [2000, 7000] -> midpoint of 2000 ms fade started at 1000 ms (1000 ms remaining).
  const trimmed = trimTake(timeline, 2000, 7000, base);
  assert.equal(trimmed.timeline.durationMs, 5000);
  assert.equal(trimmed.timeline.frameRate, 30);
  assert.equal(trimmed.timeline.timecodeOffsetMs, 7000);
  assert.equal(trimmed.timeline.events.length, 2);

  const ev0 = trimmed.timeline.events[0];
  assert.equal(ev0.atMs, 0);
  assert.equal(ev0.cueId, 'cue-1');
  assert.ok(Math.abs(ev0.music.offsetSeconds - 3.0) < 0.01);
  assert.equal(ev0.music.playing, true);
  assert.ok(Math.abs(ev0.screen.offsetSeconds - 4.0) < 0.01);
  assert.equal(ev0.screen.playing, true);
  assert.ok(ev0.cueFade);
  assert.equal(ev0.cueFade.durationMs, 1000);
  assert.ok(Math.abs(ev0.cueFade.from.beamIntensity - 0.6) < 0.01);
  assert.ok(Math.abs(ev0.cueFade.to.beamIntensity - 1.0) < 0.01);

  const ev1 = trimmed.timeline.events[1];
  assert.equal(ev1.atMs, 2500);
  assert.equal(ev1.camera, 'wide_arena');
});

test('trimTake omits pre-cut straddling confetti bursts until their falling edge while keeping fresh rising edges', () => {
  const base = makeBase();
  const timeline = {
    durationMs: 6000,
    events: [
      { atMs: 0, look: structuredClone(INITIAL_SHOW_STATE) },
      { atMs: 500, look: lookWithConfetti(true) },     // started BEFORE cut at 1000 ms
      { atMs: 1500, look: { ...lookWithConfetti(true), beamIntensity: 0.9 } }, // still same pre-cut burst
      { atMs: 2000, look: lookWithConfetti(false) },   // falling edge of pre-cut burst
      { atMs: 3000, look: lookWithConfetti(true) },    // fresh genuine burst AFTER falling edge
    ],
  };

  const trimmed = trimTake(timeline, 1000, 5000, base);
  assert.equal(trimmed.timeline.events[0].look.concertOptics?.confetti?.enabled ?? false, false);
  // 1500 ms -> 500 ms: still suppressed
  assert.equal(trimmed.timeline.events[1].look.concertOptics?.confetti?.enabled, false);
  // 2000 ms -> 1000 ms: falling edge
  assert.equal(trimmed.timeline.events[2].look.concertOptics?.confetti?.enabled, false);
  // 3000 ms -> 2000 ms: genuine post-cut rising edge preserved!
  assert.equal(trimmed.timeline.events[3].look.concertOptics?.confetti?.enabled, true);

  // A burst activated AT startMs survives intact.
  const exactStart = trimTake(timeline, 500, 5000, base);
  assert.equal(exactStart.timeline.events[0].look.concertOptics?.confetti?.enabled, true);
});

test('trimTake rejects invalid boundaries and windows shorter than 250 ms', () => {
  const base = makeBase();
  const timeline = { durationMs: 2000, events: [{ atMs: 0, look: structuredClone(INITIAL_SHOW_STATE) }] };
  assert.equal(MIN_TRIMMED_TAKE_MS, 250);
  assert.throws(() => trimTake(timeline, 1000, 1000, base), /before trim end/);
  assert.throws(() => trimTake(timeline, 1000, 1200, base), /at least 250 ms/);
  assert.throws(() => trimTake(timeline, Number.NaN, 1000, base), /finite/);
});

test('trimShowTake atomically trims secondary wall screenEvents and passes full showFile schema validation', () => {
  const rig = structuredClone(RIG_TEMPLATES.arena_mainstage);
  const base = makeBase();
  const timeline = {
    durationMs: 10000,
    events: [
      { atMs: 0, look: structuredClone(INITIAL_SHOW_STATE) },
      { atMs: 4000, look: { beamIntensity: 0.7 } },
      { atMs: 9000, look: { beamIntensity: 0.2 } },
    ],
  };
  const stage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [{ id: 'side-led', label: 'Side LED', x: -10, y: 4, z: 0, width: 6, height: 3, yaw: 20 }],
    screenEvents: [
      { target: 'side-led', atMs: 1000, kind: 'video', name: 'clip-a.mp4', playing: true, offsetSeconds: 0.5 },
      { target: 'side-led', atMs: 5000, kind: 'video', name: 'clip-b.mp4', playing: false, offsetSeconds: 2.0 },
      { target: 'side-led', atMs: 9500, kind: 'none', name: '', playing: false },
    ],
  };

  const trimmed = trimShowTake(timeline, stage, 2000, 7000, base);
  assert.equal(trimmed.timeline.durationMs, 5000);
  assert.equal(trimmed.stage.screenEvents.length, 2);
  assert.equal(trimmed.stage.screenEvents[0].atMs, 0);
  assert.equal(trimmed.stage.screenEvents[0].name, 'clip-a.mp4');
  assert.ok(Math.abs(trimmed.stage.screenEvents[0].offsetSeconds - 1.5) < 0.01);
  assert.equal(trimmed.stage.screenEvents[1].atMs, 3000);
  assert.equal(trimmed.stage.screenEvents[1].name, 'clip-b.mp4');

  // Round-trip through makeShowFile + parseShowFile proves full schema legality.
  const showFile = makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, trimmed.timeline, undefined, trimmed.stage);
  const reparsed = parseShowFile(JSON.stringify(showFile));
  assert.equal(reparsed.timeline.durationMs, 5000);
  assert.equal(reparsed.stage.screenEvents.length, 2);
});
