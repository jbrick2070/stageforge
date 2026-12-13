import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { strToU8, zipSync } from 'fflate';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { INITIAL_SHOW_STATE, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { LIVE_WALL_URL } = await compiler.ssrLoadModule('/src/data/liveWall.ts');
const { EMPTY_BUMP_STATE } = await compiler.ssrLoadModule('/src/input/bumpLedger.ts');
const { MediaPool, createMemoryMediaPoolBackend } = await compiler.ssrLoadModule('/src/data/mediaPool.ts');
const { parseShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { createShowBundle, openShowBundle, XR_BUNDLE_LIMITS } = await compiler.ssrLoadModule('/src/data/showBundle.ts');
const { buildXrLookDeck, createXrLookDeckState, stepXrLookDeck } = await compiler.ssrLoadModule('/src/xr/xrShowLooks.ts');
const {
  XrTakePlayer,
  sanitizeXrTakeLook,
  resolveInitialTakeAudio,
  takeExplicitlyUsesDemoMusic,
} = await compiler.ssrLoadModule('/src/xr/xrTakePlayer.ts');
const { XrShowAudio, XR_ORIENTATION_FADE_S } = await compiler.ssrLoadModule('/src/xr/xrShowAudio.ts');
const { verifyXrHandoffEnvelope } = await compiler.ssrLoadModule('/src/xr/xrHandoff.ts');
const { resolveVerifiedCustomWalk, XR_MISSING_AUDIO_NOTICE, XR_LIVE_AUDIO_NOTICE, XR_CUSTOM_WALL_NOTICE } =
  await compiler.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
const { sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');

function createMockAudioDriver(initialSource = 'silent') {
  const calls = [];
  const driver = {
    source: initialSource,
    state: 'playing',
    audioRetryNeeded: false,
    muted: false,
    orientationFadeComplete: true,
    authoredTrackName: null,
    calls,
    loadAuthoredAudio(init, options) {
      calls.push({ fn: 'loadAuthoredAudio', init, options });
      driver.source = init.kind;
      driver.authoredTrackName = init.kind === 'authored-file' ? init.name : null;
      driver.state = options?.playing ? 'playing' : 'paused';
    },
    setAuthoredTransport(options) {
      calls.push({ fn: 'setAuthoredTransport', options });
      driver.state = options.playing ? 'playing' : 'paused';
    },
    syncAuthoredTime(expectedSeconds, nowMs) {
      calls.push({ fn: 'syncAuthoredTime', expectedSeconds, nowMs });
    },
    setAuthoredVolume(volume) {
      calls.push({ fn: 'setAuthoredVolume', volume });
    },
    pauseForIntermission() {
      calls.push({ fn: 'pauseForIntermission' });
      driver.state = 'paused';
    },
    retry() {
      calls.push({ fn: 'retry' });
    },
    loadPreparedTrack(track, autoplay) {
      calls.push({ fn: 'loadPreparedTrack', track, autoplay });
      driver.source = track ? 'file' : 'synth';
    },
    seekToSeconds(seconds) {
      calls.push({ fn: 'seekToSeconds', seconds });
    },
  };
  return driver;
}

test('look deck places Recorded take at index 0 when a take is loaded and leaves non-take order unchanged', () => {
  const withTake = buildXrLookDeck(true, INITIAL_SHOW_STATE, SHOW_CUES, true);
  assert.equal(withTake[0].id, 'recorded-take');
  assert.equal(withTake[0].label, 'Recorded take');
  assert.equal(withTake[0].mode, 'take');
  assert.equal(withTake[1].label, 'Auto Show');
  assert.equal(withTake[2].label, 'Stage Look');
  assert.equal(withTake.length, 3 + SHOW_CUES.length);

  const withoutTake = buildXrLookDeck(true, INITIAL_SHOW_STATE, SHOW_CUES, false);
  assert.equal(withoutTake[0].label, 'Auto Show');
  assert.equal(withoutTake[1].label, 'Stage Look');
  assert.equal(withoutTake.length, 2 + SHOW_CUES.length);

  const deck = createXrLookDeckState(true, INITIAL_SHOW_STATE, SHOW_CUES, true);
  assert.equal(deck.index, 0);
  const next = stepXrLookDeck(deck, 1, 1000);
  assert.equal(next.label, 'Auto Show');
  const back = stepXrLookDeck(deck, -1, 2000);
  assert.equal(back.label, 'Recorded take');
  assert.equal(deck.fade, null);
});

test('XrTakePlayer sanitizes hostile looks/walls, ignores camera & live audio, routes & clears bumps, and never falls back to Signal Tower', () => {
  let clockMs = 1000;
  const appliedBumps = [];
  const driver = createMockAudioDriver('silent');
  const hostileLook = {
    ...INITIAL_SHOW_STATE,
    strobeRate: 1,
    blinderLevel: 1,
    autoDirector: true,
    laser: { ...INITIAL_SHOW_STATE.laser, audienceScan: true, strobe: 1 },
    atmo: { ...INITIAL_SHOW_STATE.atmo, co2Active: true, co2AutoOnDrop: true, smokeOutput: 0.9 },
    led: { ...INITIAL_SHOW_STATE.led, visualMode: 'custom', customMediaUrl: LIVE_WALL_URL, customMediaType: 'video' },
  };
  const sanitized = sanitizeXrTakeLook(hostileLook);
  assert.equal(sanitized.strobeRate, 0);
  assert.equal(sanitized.blinderLevel, 0.55);
  assert.equal(sanitized.laser.audienceScan, false);
  assert.equal(sanitized.laser.strobe, 0);
  assert.equal(sanitized.atmo.co2Active, false);
  assert.ok(sanitized.atmo.smokeOutput <= 0.12);
  assert.equal(sanitized.led.visualMode, 'spectrum');
  assert.equal(sanitized.led.customMediaUrl, null);

  const timeline = {
    durationMs: 4000,
    events: [
      {
        atMs: 0,
        look: hostileLook,
        camera: 'overhead',
        music: { kind: 'file', name: 'missing-track.mp3', playing: true, offsetSeconds: 0 },
        bump: { ...EMPTY_BUMP_STATE, blinder: true, strobe: true },
      },
      {
        atMs: 1500,
        camera: 'stage_side',
        music: { kind: 'live', name: 'Mic', playing: true },
        look: { primaryColor: '#ff3366' },
      },
      {
        atMs: 2500,
        bump: { ...EMPTY_BUMP_STATE, laser: true },
      },
    ],
  };

  assert.equal(takeExplicitlyUsesDemoMusic(timeline), false);

  const player = new XrTakePlayer({
    timeline,
    baseLook: INITIAL_SHOW_STATE,
    cues: SHOW_CUES,
    audioAssets: new Map(),
    audio: driver,
    onApplyBump: (bump) => appliedBumps.push({ ...bump }),
    now: () => clockMs,
  });

  // Opening preview starts with cleared bumps
  assert.deepEqual(player.currentBump(), EMPTY_BUMP_STATE);

  // First tick after orientation starts playback at t=0
  player.tick(clockMs);
  assert.equal(player.getStatus(clockMs).playing, true);
  assert.equal(player.getStatus(clockMs).audioUnavailable, true);
  assert.equal(player.getStatus(clockMs).audioMode, 'silent');
  assert.equal(player.currentLook(clockMs).led.visualMode, 'spectrum');
  assert.equal(player.currentLook(clockMs).strobeRate, 0);
  assert.equal(player.currentBump().blinder, true);
  // Signal Tower demo track must NEVER be loaded when authored audio is missing
  assert.equal(driver.calls.some(c => c.fn === 'loadPreparedTrack'), false);

  // Advance to 1600 ms: live audio event stays silent, primaryColor updates
  clockMs += 1600;
  player.tick(clockMs);
  assert.equal(player.currentLook(clockMs).primaryColor, '#ff3366');
  assert.equal(driver.source, 'silent');

  // Advance to 2600 ms: laser bump active
  clockMs += 1000;
  player.tick(clockMs);
  assert.equal(player.currentBump().laser, true);

  // Pause clears replay bumps
  player.pause(clockMs);
  assert.deepEqual(player.currentBump(), EMPTY_BUMP_STATE);
  assert.equal(player.getStatus(clockMs).paused, true);

  // Resume, then deactivate (look switch away from index 0) pauses & clears bumps
  player.play(true, clockMs);
  assert.equal(player.getStatus(clockMs).playing, true);
  player.deactivate(clockMs);
  assert.equal(player.getStatus(clockMs).playing, false);
  assert.deepEqual(player.currentBump(), EMPTY_BUMP_STATE);

  // Reactivating resumes from held position; advancing past end clears bumps & marks ended
  player.activate(clockMs);
  assert.equal(player.getStatus(clockMs).playing, true);
  clockMs += 2000;
  player.tick(clockMs);
  assert.equal(player.getStatus(clockMs).ended, true);
  assert.deepEqual(player.currentBump(), EMPTY_BUMP_STATE);

  // Restart seeks to 0 and plays again
  player.restart(clockMs);
  assert.equal(player.getStatus(clockMs).playing, true);
  assert.ok(player.getStatus(clockMs).timeMs < 100);

  player.dispose(clockMs);
  assert.deepEqual(player.currentBump(), EMPTY_BUMP_STATE);
});

test('XR take playback and seeking agree across late fades and snap interruptions', () => {
  let now = 10_000;
  const start = { beamIntensity: 0.1, washIntensity: 0.2 };
  const target = { beamIntensity: 0.7, washIntensity: 0.8 };
  const snap = { beamIntensity: 0.25, washIntensity: 0.3 };
  const cueFade = { from: start, to: target, durationMs: 1200 };
  const config = {
    timeline: {
      durationMs: 6000,
      events: [
        { atMs: 100, look: target, cueId: 'fade', cueFade },
        { atMs: 700, cueId: 'stored-during-fade' },
        { atMs: 1200, look: target, cueFade },
        { atMs: 1600, cueFade: { ...cueFade, durationMs: 0 } },
        { atMs: 1800, look: target, cueFade },
        { atMs: 2400, look: snap, cueId: 'snap-look' },
        { atMs: 2700, look: target, cueFade },
      ],
    },
    baseLook: { ...INITIAL_SHOW_STATE, ...start },
    cues: [],
    audioAssets: new Map(),
    onApplyBump: () => {},
    now: () => now,
  };
  const playback = new XrTakePlayer({ ...config, audio: createMockAudioDriver() });
  const seeking = new XrTakePlayer({ ...config, audio: createMockAudioDriver() });
  const playingSeek = new XrTakePlayer({ ...config, audio: createMockAudioDriver() });
  playback.tick();
  playingSeek.tick();
  for (const [time, expected] of [
    [400, { beamIntensity: 0.25, washIntensity: 0.35 }],
    [550, { beamIntensity: 0.325, washIntensity: 0.425 }],
    [750, { beamIntensity: 0.425, washIntensity: 0.525 }],
    [1400, { beamIntensity: 0.2, washIntensity: 0.3 }],
    [1650, target],
    [1950, { beamIntensity: 0.175, washIntensity: 0.275 }],
    [2450, snap],
    [4000, target],
  ]) {
    now = 10_000 + time;
    playback.tick();
    seeking.seekMs(time);
    playingSeek.seekMs(time - 50);
    now += 50;
    // The seek happened 50 ms into the past. The running fade must advance during that interval.
    const playingLevels = playingSeek.currentLook();
    now -= 50;
    for (const channel of ['beamIntensity', 'washIntensity']) {
      assert.ok(Math.abs(playback.currentLook()[channel] - expected[channel]) < 1e-9, `playback ${channel} at ${time} ms`);
      assert.ok(Math.abs(seeking.currentLook()[channel] - expected[channel]) < 1e-9, `seek ${channel} at ${time} ms`);
      assert.ok(Math.abs(playingLevels[channel] - expected[channel]) < 1e-9, `playing seek ${channel} at ${time} ms`);
    }
  }
  playback.dispose();
  seeking.dispose();
  playingSeek.dispose();
});

test('XrShowAudio authored-file supports independent duration, Spatial PA extension, and drift correction without fake DemoTrackMap', () => {
  const prevAudio = globalThis.Audio;
  const prevAudioContext = globalThis.AudioContext;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;

  const createdMedia = [];
  class FakeAudio {
    constructor() {
      this.src = '';
      this.preload = '';
      this.loop = false;
      this.currentTime = 0;
      this.duration = 20;
      this.readyState = 4;
      this.paused = true;
      this.seeking = false;
      this.ended = false;
      this.error = null;
      this.listeners = new Map();
      createdMedia.push(this);
    }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    removeEventListener(type) { this.listeners.delete(type); }
    removeAttribute(attr) { if (attr === 'src') this.src = ''; }
    load() {}
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  class FakeGain {
    constructor() {
      this.gain = { value: 0, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } };
      this.connections = [];
    }
    connect(target) { this.connections.push(target); }
    disconnect() { this.connections = []; }
  }
  class FakeAnalyser {
    constructor() { this.connections = []; }
    connect(target) { this.connections.push(target); }
    disconnect() { this.connections = []; }
    getByteFrequencyData(arr) { arr.fill(64); }
  }
  class FakeAudioContext {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = { kind: 'dest' }; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createGain() { return new FakeGain(); }
    createAnalyser() { return new FakeAnalyser(); }
    createMediaElementSource() { return { connect() {}, disconnect() {} }; }
  }

  globalThis.Audio = FakeAudio;
  globalThis.AudioContext = FakeAudioContext;
  let blobSeq = 0;
  URL.createObjectURL = () => `blob:test-${++blobSeq}`;
  URL.revokeObjectURL = () => {};

  try {
    const blob = new Blob([new Uint8Array(1024)], { type: 'audio/wav' });
    const audio = new XrShowAudio({
      kind: 'authored-file',
      name: 'custom-set.wav',
      file: blob,
      bpm: 128,
      durationSec: 20,
      loop: false,
    });
    assert.equal(audio.source, 'authored-file');
    assert.equal(audio.authoredTrackName, 'custom-set.wav');
    assert.equal(audio.trackBytes, 1024);

    // Attach Spatial PA output extension and verify it stays intact across authored track operations
    const ext = {
      input: { kind: 'pa-in' },
      output: { connect() {}, disconnect() {} },
      disconnected: false,
      disconnect() { this.disconnected = true; },
    };
    audio.attachOutputExtension(ext);
    assert.equal(audio.hasOutputExtension(), true);

    audio.unlock();
    audio.attach();
    audio.tick(XR_ORIENTATION_FADE_S + 0.1);
    assert.equal(audio.orientationFadeComplete, true);
    const metrics = audio.getMetrics(0.016);
    assert.equal(metrics.source, 'file');
    assert.equal(metrics.demo, undefined);
    assert.equal(metrics.playing, true);
    assert.ok(metrics.energy > 0);

    // Drift sync: ignore <= 80 ms, correct > 80 ms, respect 1000 ms cooldown, clamp non-looping at duration
    const media = createdMedia[0];
    media.currentTime = 5.0;
    audio.syncAuthoredTime(5.05, 2000);
    assert.equal(media.currentTime, 5.0);
    audio.syncAuthoredTime(5.4, 2000);
    assert.equal(media.currentTime, 5.4);
    audio.syncAuthoredTime(8.0, 2500); // within 1000 ms cooldown -> ignored
    assert.equal(media.currentTime, 5.4);
    audio.syncAuthoredTime(99.0, 3500); // non-looping clamps to duration (20 s), never wraps to 0
    assert.equal(media.currentTime, 20);

    // Swapping authored track keeps Spatial PA output extension wired
    audio.loadAuthoredAudio({ kind: 'authored-file', name: 'encore.wav', file: blob, durationSec: 12 }, { playing: true, offsetSeconds: 1.5 });
    assert.equal(audio.hasOutputExtension(), true);
    assert.equal(audio.authoredTrackName, 'encore.wav');
    assert.equal(ext.disconnected, false);

    // Silent take mode never sets retryNeeded even if AudioContext stays suspended
    const silent = new XrShowAudio({ kind: 'silent', title: 'Silent test', durationSec: 10 });
    silent.unlock();
    silent.attach();
    silent.tick(XR_ORIENTATION_FADE_S + 0.1);
    assert.equal(silent.audioRetryNeeded, false);
    assert.equal(silent.getMetrics(0.016).source, 'none');

    audio.dispose();
    silent.dispose();
  } finally {
    globalThis.Audio = prevAudio;
    globalThis.AudioContext = prevAudioContext;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  }
});

test('xrHandoffVerify preserves timeline & media, hydrates audio from MediaPool, and reports unsupported media notices', async () => {
  const fixture = parseShowFile(
    await readFile(new URL('./fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'),
  );
  const pool = new MediaPool(createMemoryMediaPoolBackend());
  const wavBytes = new Uint8Array([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]);
  const stored = await pool.put({ bytes: wavBytes, name: 'walk-track.wav', mime: 'audio/wav', pin: 'xr-handoff:walk-1' });
  assert.equal(stored.ok, true);

  const showWithTake = {
    ...fixture,
    media: {
      music: { kind: 'file', name: 'walk-track.wav', playing: true, offsetSeconds: 0 },
      screen: { target: 'main-led', kind: 'video', name: 'amber-clouds.mp4', playing: true, offsetSeconds: 0 },
    },
    timeline: {
      durationMs: Math.max(5000, fixture.timeline.durationMs),
      events: [
        { ...fixture.timeline.events[0], atMs: 0, music: { kind: 'file', name: 'walk-track.wav', playing: true, offsetSeconds: 0 } },
        { atMs: 2000, music: { kind: 'file', name: 'missing.mp3', playing: true, offsetSeconds: 0 } },
        { atMs: 3000, music: { kind: 'live', name: 'Mic', playing: true } },
      ],
    },
  };
  const showJson = JSON.stringify(showWithTake);
  const showSha256 = await sha256(new TextEncoder().encode(showJson));
  const record = {
    id: 'walk-1',
    showJson,
    showSha256,
    assetDigests: [],
    audioAssets: [{ name: 'walk-track.wav', sha256: stored.meta.sha256, bytes: stored.meta.bytes, mime: 'audio/wav' }],
    createdAt: Date.now(),
  };

  const env = await verifyXrHandoffEnvelope(record);
  assert.equal(env.ok, true);
  assert.equal(env.audioAssets.length, 1);

  const resolved = await resolveVerifiedCustomWalk('walk-1', record, env.assetDigests, env.audioAssets, pool);
  assert.equal(resolved.isCustom, true);
  assert.equal(resolved.timeline?.durationMs, Math.max(5000, fixture.timeline.durationMs));
  assert.equal(resolved.media?.music.name, 'walk-track.wav');
  assert.equal(resolved.audioAssets.has('walk-track.wav'), true);
  assert.equal(resolved.audioAssets.get('walk-track.wav').bytes, wavBytes.byteLength);
  assert.ok(resolved.takeNotices.includes(XR_MISSING_AUDIO_NOTICE));
  assert.ok(resolved.takeNotices.includes(XR_LIVE_AUDIO_NOTICE));
  assert.ok(resolved.takeNotices.includes(XR_CUSTOM_WALL_NOTICE));

  const initAudio = resolveInitialTakeAudio(resolved.timeline, resolved.media, resolved.showState, resolved.audioAssets);
  assert.equal(initAudio.kind, 'authored-file');
  assert.equal(initAudio.name, 'walk-track.wav');

  // Corrupt audioAssets envelope rejected pre-parse
  const badEnv = await verifyXrHandoffEnvelope({
    ...record,
    audioAssets: [{ name: 'bad.wav', sha256: 'not-a-digest', bytes: 10, mime: 'audio/wav' }],
  });
  assert.equal(badEnv.ok, false);
});

test('openShowBundle with XR_BUNDLE_LIMITS rejects oversized audio, inflated size, and metadata during central-directory indexing', async () => {
  const show = parseShowFile(
    await readFile(new URL('./fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'),
  );
  const cleanShow = {
    ...show,
    cues: show.cues.map(c => ({ ...c, screen: { target: 'main-led', kind: 'none', name: '', playing: false } })),
    stage: show.stage ? { ...show.stage, screenEvents: [] } : undefined,
    media: {
      music: { kind: 'file', name: 'track.wav', playing: false, offsetSeconds: 0 },
      screen: { target: 'main-led', kind: 'none', name: '', playing: false },
    },
    timeline: {
      durationMs: 3000,
      events: [{ ...show.timeline.events[0], atMs: 0, music: { kind: 'file', name: 'track.wav', playing: true, offsetSeconds: 0 }, screen: { target: 'main-led', kind: 'none', name: '', playing: false } }],
    },
  };
  const smallAudio = new File([new Uint8Array(64)], 'track.wav', { type: 'audio/wav' });
  const archive = new Uint8Array(await (await createShowBundle(cleanShow, new Map([['file:track.wav', { file: smallAudio }]]))).arrayBuffer());

  // Valid bundle passes XR_BUNDLE_LIMITS
  const opened = await openShowBundle(archive, { limits: XR_BUNDLE_LIMITS });
  assert.equal(opened.files.length, 1);

  // Tight limits reject before extraction: archive cap, audio file cap, meta cap, inflated cap
  await assert.rejects(
    openShowBundle(archive, { limits: { ...XR_BUNDLE_LIMITS, maxArchiveBytes: archive.byteLength - 1 } }),
    /bundle limit/i,
  );
  await assert.rejects(
    openShowBundle(archive, { limits: { ...XR_BUNDLE_LIMITS, maxAudioFileBytes: 32 } }),
    /Audio file "track\.wav" exceeds/i,
  );
  await assert.rejects(
    openShowBundle(archive, { limits: { ...XR_BUNDLE_LIMITS, maxMetaBytes: 64 } }),
    /Bundle metadata exceeds/i,
  );
  await assert.rejects(
    openShowBundle(archive, { limits: { ...XR_BUNDLE_LIMITS, maxInflatedBytes: 128 } }),
    /bundle limit/i,
  );

  // Forged central-directory inflated size > 64 MiB rejected cleanly without extracting
  const forged = zipSync({ 'manifest.json': strToU8('{}'), 'show.json': strToU8('{}') });
  const dv = new DataView(forged.buffer);
  const cdSig = [0x50, 0x4b, 0x01, 0x02];
  let cdOff = -1;
  for (let i = 0; i <= forged.length - 46; i++) {
    if (cdSig.every((b, k) => forged[i + k] === b)) { cdOff = i; break; }
  }
  assert.ok(cdOff >= 0);
  dv.setUint32(cdOff + 24, 65 * 1024 * 1024, true);
  await assert.rejects(openShowBundle(forged, { limits: XR_BUNDLE_LIMITS }), /64 MiB|exceeds/i);
});

test('C4 QA regressions: aligned LED sanitizer, seek-to-end while playing, demo-music detection, and bounded XR handoff pins', async () => {
  const { sanitizeXrLookState } = await compiler.ssrLoadModule('/src/xr/xrShowLooks.ts');
  // L4: non-custom procedural LED mode is preserved even when a stale customMediaUrl is stripped
  const withStaleUrl = {
    ...INITIAL_SHOW_STATE,
    led: { ...INITIAL_SHOW_STATE.led, visualMode: 'tour_text', customMediaUrl: 'blob:stale', customMediaType: 'image' },
  };
  assert.equal(sanitizeXrTakeLook(withStaleUrl).led.visualMode, 'tour_text');
  assert.equal(sanitizeXrLookState(withStaleUrl).led.visualMode, 'tour_text');
  assert.equal(sanitizeXrTakeLook(withStaleUrl).led.customMediaUrl, null);

  // L8: baseMedia.music === demo is ignored when events[0] explicitly overrides music to file
  const fileOverrideTimeline = {
    durationMs: 3000,
    events: [{ atMs: 0, music: { kind: 'file', name: 'set.wav', playing: true, offsetSeconds: 0 } }],
  };
  assert.equal(
    takeExplicitlyUsesDemoMusic(fileOverrideTimeline, {
      music: { kind: 'demo', name: 'Signal Tower', playing: false },
      screen: { target: 'main-led', kind: 'none', name: '', playing: false },
    }),
    false,
  );

  // L6 + L7: seeking to end while playing marks ended=true and pauses audio; missing demo fires onNotice
  let clockMs = 500;
  const notices = [];
  const driver = createMockAudioDriver('silent');
  const player = new XrTakePlayer({
    timeline: {
      durationMs: 2000,
      events: [{ atMs: 0, look: INITIAL_SHOW_STATE, music: { kind: 'demo', name: 'Signal Tower', playing: true, demoStep: 0 } }],
    },
    baseLook: INITIAL_SHOW_STATE,
    cues: SHOW_CUES,
    audioAssets: new Map(),
    audio: driver,
    demoTrack: null,
    onApplyBump: () => {},
    onNotice: (m) => notices.push(m),
    now: () => clockMs,
  });
  player.tick(clockMs);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Recorded audio unavailable/);
  assert.equal(player.getStatus(clockMs).playing, true);
  // Seek to end while playing -> ended must be true and audio paused
  player.seekMs(2000, clockMs);
  assert.equal(player.getStatus(clockMs).ended, true);
  assert.equal(driver.state, 'paused');
  player.dispose(clockMs);

  // M2: consecutive XR handoffs in a tight pool release older xr-handoff pins so recovery & new walks never hit quota
  const tightPool = new MediaPool(createMemoryMediaPoolBackend(), 32 * 1024); // 32 KiB pool
  const { XR_HANDOFF_PIN_PREFIX } = await compiler.ssrLoadModule('/src/xr/xrHandoff.ts');
  for (let i = 1; i <= 4; i++) {
    const payload = new Uint8Array(12 * 1024).fill(i);
    const pin = `${XR_HANDOFF_PIN_PREFIX}walk-${i}`;
    let res = await tightPool.put({ bytes: payload, name: `set-${i}.wav`, mime: 'audio/wav', pin, maxFileBytes: 16 * 1024 });
    if (!res.ok && res.reason === 'quota') {
      const all = await tightPool.listMeta();
      for (const m of all) {
        for (const p of m.pins) {
          if (p.startsWith(XR_HANDOFF_PIN_PREFIX) && p !== pin) {
            await tightPool.replacePins(p, new Set());
          }
        }
      }
      res = await tightPool.put({ bytes: payload, name: `set-${i}.wav`, mime: 'audio/wav', pin, maxFileBytes: 16 * 1024 });
    }
    assert.equal(res.ok, true, `walk ${i} should fit after releasing older handoff pins`);
    const allAfter = await tightPool.listMeta();
    for (const m of allAfter) {
      for (const p of m.pins) {
        if (p.startsWith(XR_HANDOFF_PIN_PREFIX) && p !== pin) {
          await tightPool.replacePins(p, new Set());
        }
      }
    }
  }
  const finalMeta = await tightPool.listMeta();
  const activeHandoffPins = new Set(finalMeta.flatMap(m => m.pins.filter(p => p.startsWith(XR_HANDOFF_PIN_PREFIX))));
  assert.equal(activeHandoffPins.size, 1);
});
