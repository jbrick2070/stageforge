import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
after(() => server.close());

const {
  ShowTransport,
  RECORD_COALESCE_WINDOW_MS,
  AUDIO_DRIFT_CHECK_INTERVAL_MS,
} = await server.ssrLoadModule('/src/input/showTransport.ts');
const { INITIAL_SHOW_STATE } = await server.ssrLoadModule('/src/data/showSeed.ts');
const { createTakeFrameCursor, resolveTakeFrame } = await server.ssrLoadModule('/src/data/showClock.ts');
const { EMPTY_BUMP_STATE } = await server.ssrLoadModule('/src/input/bumpLedger.ts');
const { DocumentHistory } = await server.ssrLoadModule('/src/data/documentHistory.ts');
const { normalizeMediaOffset, mediaDriftSeconds } = await server.ssrLoadModule('/src/audio/AudioEngine.ts');

function makeFrame(overrides = {}) {
  return {
    look: structuredClone(INITIAL_SHOW_STATE),
    cueId: null,
    cueModified: false,
    camera: 'foh',
    volume: 0.72,
    bump: { ...EMPTY_BUMP_STATE },
    music: { kind: 'none', name: '', playing: false },
    screen: { target: 'main-led', kind: 'none', name: '', playing: false },
    ...overrides,
  };
}

test('take frame cursor folds forward events once and reconstructs seeks from the take start', () => {
  const base = makeFrame({
    music: { kind: 'demo', name: 'Demo Score', playing: true, demoStep: 12 },
    screen: { target: 'main-led', kind: 'video', name: 'wall.mp4', playing: true, offsetSeconds: 2 },
  });
  const events = [
    { atMs: 0, look: { bpm: 120 } },
    { atMs: 100, look: { bpm: 150, concertOptics: { confetti: { enabled: true } } }, bump: { ...EMPTY_BUMP_STATE, blinder: true } },
    { atMs: 100, cueId: 'repeated', volume: 0.4 },
    { atMs: 500, look: { concertOptics: undefined }, screen: { ...base.screen, offsetSeconds: 10 } },
    { atMs: 700, cueId: 'repeated', look: { concertOptics: { confetti: { enabled: true } } } },
    { atMs: 800, music: { kind: 'file', name: 'track.mp3', playing: true, offsetSeconds: 1 } },
  ];
  const take = { durationMs: 1000, events };
  let applied = 0;
  const tracked = events.map(event => ({ ...event, get volume() { applied++; return event.volume; } }));
  const read = createTakeFrameCursor({ ...take, events: tracked }, base);
  const check = (ms, running = true) => assert.deepEqual(read(ms, running), resolveTakeFrame(take, ms, base, running));
  for (const ms of [99.4, 99.5, 100, 100, 200, 499, 500, 700, 900, Infinity]) check(ms);
  assert.equal(applied, events.length + 1); // Only the event with a volume value reads the getter twice.
  for (const ms of [800, 100, 100, NaN, -1, 900, 1000]) check(ms, false);
  check(900);
  assert.deepEqual(createTakeFrameCursor(take, base)(700, true), resolveTakeFrame(take, 700, base, true));
});

test('ShowTransport dispatches monotonically, clamps UI timeMs, and stops once at durationMs', () => {
  let now = 1000;
  let desk = makeFrame();
  const applied = [];
  let endCalls = 0;
  const states = [];

  const transport = new ShowTransport({
    sample: () => desk,
    apply: (event, lateMs) => applied.push({ event, lateMs }),
    endReplay: () => { endCalls++; },
    onStateChange: (snap) => states.push({ ...snap }),
  }, () => now);

  const base = makeFrame();
  const timeline = {
    durationMs: 1000,
    events: [
      { atMs: 0, look: { beamIntensity: 0.2 } },
      { atMs: 300, look: { beamIntensity: 0.6 } },
      { atMs: 700, look: { beamIntensity: 0.9 } },
    ],
  };
  transport.replace(timeline, base);
  transport.play(false);

  assert.equal(transport.getMode(), 'playing');
  assert.equal(applied.length, 1);
  assert.equal(applied[0].event.resolvedTake, true);

  now += 320;
  transport.tick();
  assert.equal(applied.length, 2);
  assert.equal(applied[1].event.atMs, 300);
  assert.equal(applied[1].lateMs, 20);
  assert.equal(transport.getSnapshot().timeMs, 320);

  // Overshooting past durationMs must clamp timeMs and trigger endReplay exactly once.
  now += 2000;
  const stillRunning = transport.tick();
  assert.equal(stillRunning, false);
  assert.equal(endCalls, 1);
  assert.equal(transport.getMode(), 'idle');
  assert.equal(transport.getSnapshot().timeMs, 1000);
  assert.ok(states.every(s => s.timeMs <= 1000));

  // Idempotent extra tick after end does nothing.
  transport.tick();
  assert.equal(endCalls, 1);
});

test('ShowTransport suspension catch-up skips expired bump pulses instead of briefly firing them', () => {
  let now = 500;
  const base = makeFrame();
  const applied = [];

  const transport = new ShowTransport({
    sample: () => base,
    apply: (event) => applied.push(event),
    endReplay: () => {},
  }, () => now);

  transport.replace({
    durationMs: 5000,
    events: [
      { atMs: 0, look: { beamIntensity: 0.1 } },
      { atMs: 1000, bump: { ...EMPTY_BUMP_STATE, strobe: true } },
      { atMs: 1200, bump: { ...EMPTY_BUMP_STATE, strobe: false } },
      { atMs: 2500, look: { beamIntensity: 0.95 } },
    ],
  }, base);

  transport.play(false);
  applied.length = 0;

  // Simulate hidden tab / suspension jumping straight to 3000 ms across 3 overdue events.
  now += 3000;
  transport.tick();

  assert.equal(applied.length, 1);
  assert.equal(applied[0].resolvedTake, true);
  assert.equal(applied[0].atMs, 3000);
  assert.equal(applied[0].bump.strobe, false);
  assert.equal(applied[0].look.beamIntensity, 0.95);
});

test('ShowTransport pause, resume, seek and clearResume keep authoritative timeline state', () => {
  let now = 0;
  const base = makeFrame();
  const applied = [];

  const transport = new ShowTransport({
    sample: () => base,
    apply: (event) => applied.push(event),
    endReplay: () => {},
  }, () => now);

  transport.replace({
    durationMs: 2000,
    events: [
      { atMs: 0, look: { washIntensity: 0.1 } },
      { atMs: 1000, look: { washIntensity: 0.8 } },
    ],
  }, base);

  transport.play(false);
  now += 400;
  transport.pause();
  assert.equal(transport.getMode(), 'idle');
  assert.equal(transport.getSnapshot().canResume, true);
  assert.equal(transport.playhead(), 400);

  transport.play(true);
  assert.equal(transport.getMode(), 'playing');
  now += 650;
  transport.tick();
  assert.equal(applied.at(-1).atMs, 1000);

  // Seek backward while running keeps playing and re-arms the 1000 ms event.
  transport.seek(200);
  assert.equal(transport.getMode(), 'playing');
  assert.equal(transport.playhead(), 200);
  applied.length = 0;
  now += 850;
  transport.tick();
  assert.equal(applied.some(e => e.atMs === 1000), true);

  // Pause then clearResume clears resumability cleanly.
  transport.pause();
  assert.equal(transport.getSnapshot().canResume, true);
  transport.clearResume();
  assert.equal(transport.getSnapshot().canResume, false);
});

test('ShowTransport coalesces continuous sliders in fixed 50 ms windows without coalescing discrete events', () => {
  let now = 100;
  let desk = makeFrame();

  const transport = new ShowTransport({
    sample: () => desk,
    apply: () => {},
    endReplay: () => {},
  }, () => now);

  transport.record();
  // Rapid continuous slider drag every 10 ms for 120 ms (12 mutations).
  for (let i = 1; i <= 12; i++) {
    now += 10;
    desk = makeFrame({
      look: { ...desk.look, beamIntensity: Number((0.1 + i * 0.05).toFixed(2)) },
    });
    transport.sampleChange();
  }

  // Now toggle blackout (discrete) 5 ms later -> MUST NOT coalesce into slider event.
  now += 5;
  desk = makeFrame({
    look: { ...desk.look, blackout: true },
  });
  transport.sampleChange();

  // Now change BPM (excluded from coalescing) 5 ms later -> MUST NOT coalesce.
  now += 5;
  desk = makeFrame({
    look: { ...desk.look, bpm: 132 },
  });
  transport.sampleChange();

  // Now toggle CO2 active inside nested `atmo` -> MUST NOT coalesce.
  now += 5;
  desk = makeFrame({
    look: { ...desk.look, atmo: { ...desk.look.atmo, co2Active: true } },
  });
  transport.sampleChange();

  transport.stop();
  const take = transport.read();
  assert.ok(take);
  // Event 0 (snapshot) + 3 fixed 50 ms slider windows (10..50, 60..100, 110..120) + 3 discrete events = 7 events.
  assert.equal(RECORD_COALESCE_WINDOW_MS, 50);
  assert.equal(take.events.length, 7);
  assert.equal(take.events[3].look.beamIntensity, 0.7);
  assert.equal(take.events[3].atMs, 120);
  assert.equal(take.events[4].look.blackout, true);
  assert.equal(take.events[5].look.bpm, 132);
  assert.equal(take.events[6].look.atmo.co2Active, true);
});

test('ShowTransport cancelRecording restores prior take, baseline, and held position untouched', () => {
  let now = 0;
  let desk = makeFrame();
  const transport = new ShowTransport({
    sample: () => desk,
    apply: () => {},
    endReplay: () => {},
  }, () => now);

  const originalBase = makeFrame({ volume: 0.42 });
  const originalTimeline = { durationMs: 3000, events: [{ atMs: 0, volume: 0.42 }] };
  transport.replace(originalTimeline, originalBase);
  transport.seek(1200, true);
  assert.equal(transport.getSnapshot().canResume, true);

  transport.record();
  now += 500;
  desk = makeFrame({ volume: 0.99 });
  transport.sampleChange();
  assert.equal(transport.cancelRecording(), true);

  assert.equal(transport.getMode(), 'idle');
  assert.deepEqual(transport.read(), originalTimeline);
  assert.equal(transport.readTakeSnapshot().base.volume, 0.42);
  assert.equal(transport.playhead(), 1200);
  assert.equal(transport.getSnapshot().canResume, true);
});

test('TakeSnapshot preserves runtime baseline across DocumentHistory undo and redo', () => {
  const base = makeFrame({ volume: 0.55 });
  const transport = new ShowTransport({
    sample: () => makeFrame({ volume: 0.99 }),
    apply: () => {},
    endReplay: () => {},
  });

  const beforeTake = { durationMs: 1000, events: [{ atMs: 0, look: { beamIntensity: 0.3 } }] };
  const afterTake = { durationMs: 2000, events: [{ atMs: 0, look: { beamIntensity: 0.8 } }] };
  transport.replace(beforeTake, base);
  const beforeDoc = { takeSnapshot: transport.readTakeSnapshot() };
  transport.replace(afterTake, 'keep');
  const afterDoc = { takeSnapshot: transport.readTakeSnapshot() };

  const history = new DocumentHistory();
  history.record(beforeDoc, afterDoc);

  history.step('undo', (change) => {
    if ('takeSnapshot' in change) transport.replaceTakeSnapshot(change.takeSnapshot ?? {});
  });
  assert.deepEqual(transport.read(), beforeTake);
  assert.equal(transport.readTakeSnapshot().base.volume, 0.55);

  history.step('redo', (change) => {
    if ('takeSnapshot' in change) transport.replaceTakeSnapshot(change.takeSnapshot ?? {});
  });
  assert.deepEqual(transport.read(), afterTake);
  assert.equal(transport.readTakeSnapshot().base.volume, 0.55);
});

test('record -> stop -> undo restores prior timeline with prior baseline, and mid-recording snapshot is immutable', () => {
  let now = 0;
  let desk = makeFrame({ volume: 0.9 });
  const transport = new ShowTransport({
    sample: () => desk,
    apply: () => {},
    endReplay: () => {},
  }, () => now);

  const priorBase = makeFrame({ volume: 0.25 });
  const priorTimeline = { durationMs: 1200, events: [{ atMs: 0, look: { beamIntensity: 0.3 } }] };
  transport.replace(priorTimeline, priorBase);

  // Start a new recording (desk has volume 0.9). While recording, readTakeSnapshot() must still return priorSnapshot!
  transport.record();
  now += 10;
  desk = makeFrame({ look: { ...desk.look, beamIntensity: 0.45 }, volume: 0.9 });
  transport.sampleChange();

  // Mid-recording snapshot must not be mutated by subsequent coalescing within the same 50 ms window.
  const midSnap = transport.snapshot();
  assert.equal(midSnap.events.at(-1).look.beamIntensity, 0.45);
  now += 15;
  desk = makeFrame({ look: { ...desk.look, beamIntensity: 0.75 }, volume: 0.9 });
  transport.sampleChange();
  assert.equal(midSnap.events.at(-1).look.beamIntensity, 0.45);

  // Simulate applyDocumentEdit('Take recorded', () => take.stop())
  const beforeDoc = { takeSnapshot: transport.readTakeSnapshot() };
  assert.equal(beforeDoc.takeSnapshot.base.volume, 0.25);
  transport.stop();
  const afterDoc = { takeSnapshot: transport.readTakeSnapshot() };
  assert.equal(afterDoc.takeSnapshot.base.volume, 0.9);

  const history = new DocumentHistory();
  history.record(beforeDoc, afterDoc);
  history.step('undo', (change) => {
    if ('takeSnapshot' in change) transport.replaceTakeSnapshot(change.takeSnapshot ?? {});
  });
  assert.deepEqual(transport.read(), priorTimeline);
  assert.equal(transport.readTakeSnapshot().base.volume, 0.25);
});

test('ShowTransport invokes onSyncAudioFile periodically with authoritative offset during file replay', () => {
  let now = 1000;
  const base = makeFrame();
  const syncs = [];

  const transport = new ShowTransport({
    sample: () => base,
    apply: () => {},
    endReplay: () => {},
    onSyncAudioFile: (sec, name) => syncs.push({ sec, name }),
  }, () => now);

  transport.replace({
    durationMs: 4000,
    events: [
      { atMs: 0, music: { kind: 'file', name: 'show.mp3', playing: true, offsetSeconds: 10 } },
    ],
  }, base);

  transport.play(false);
  now += AUDIO_DRIFT_CHECK_INTERVAL_MS;
  transport.tick();
  assert.equal(syncs.length, 1);
  assert.equal(syncs[0].name, 'show.mp3');
  assert.ok(Math.abs(syncs[0].sec - 10.5) < 0.001);

  now += AUDIO_DRIFT_CHECK_INTERVAL_MS;
  transport.tick();
  assert.equal(syncs.length, 2);
  assert.ok(Math.abs(syncs[1].sec - 11.0) < 0.001);
});

test('AudioEngine media offset normalization clamps non-looping tracks and computes circular drift for loops', () => {
  // Non-looping (demo/Detroit) tracks MUST clamp at duration instead of wrapping to 0.
  assert.equal(normalizeMediaOffset(35, 30, false), 30);
  assert.equal(normalizeMediaOffset(12.5, 30, false), 12.5);
  // Looping user tracks wrap modulo duration.
  assert.equal(normalizeMediaOffset(35, 30, true), 5);
  // Circular error across a 30 s loop boundary: 29.98 s vs 0.01 s is 0.03 s, not 29.97 s.
  assert.ok(Math.abs(mediaDriftSeconds(29.98, 30.01, 30, true) - 0.03) < 0.0001);
  // Non-looping drift compares against clamped duration.
  assert.ok(Math.abs(mediaDriftSeconds(29.5, 31.0, 30, false) - 0.5) < 0.0001);
});
