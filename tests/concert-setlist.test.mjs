import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import test from 'node:test';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});

const {
  buildConcertActTrackMap,
  clampConcertActIndex,
  DETROIT_CONCERT_ACTS,
  DETROIT_CONCERT_ID,
  formatConcertActBadge,
  formatConcertDuration,
  getConcertAct,
  parseConcertUrlParams,
  pickPreservedViewpoint,
  resolveConcertActDescriptor,
  resolveConcertActStage,
} = await loader.ssrLoadModule('/src/data/concertSetlist.ts');
const { DEMO_TRACK_AUDIO_MAX_BYTES, demoTrackMsForStep, getDemoTrackPosition } = await loader.ssrLoadModule('/src/data/demoTrack.ts');
const { RIG_TEMPLATES } = await loader.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE } = await loader.ssrLoadModule('/src/data/showSeed.ts');
const {
  DETROIT_CONCERT_LIGHTING_PROFILES,
  resolveActiveDemoPhrase,
} = await loader.ssrLoadModule('/src/data/concertLighting.ts');
const { resolveDemoPhrase } = await loader.ssrLoadModule('/src/data/demoLooks.ts');
const { applyDemoLighting } = await loader.ssrLoadModule('/src/data/demoLighting.ts');
const { getDemoPosition } = await loader.ssrLoadModule('/src/data/demoShow.ts');
const { buildDmxPatch } = await loader.ssrLoadModule('/src/data/dmxPatch.ts');
const {
  applyXrShowChoreography,
  deriveXrShowViewpoints,
  ensureClearXrViewpoints,
} = await loader.ssrLoadModule('/src/xr/xrShowChoreography.ts');
const { XrShowAudio, XR_ORIENTATION_FADE_S } = await loader.ssrLoadModule('/src/xr/xrShowAudio.ts');
const {
  XR_SHOW_CONCERT_CONTROL_ROW,
  XR_SHOW_CONTROL_ROWS,
  shouldHandleXrShowKey,
  xrShowKeyboardAction,
} = await loader.ssrLoadModule('/src/xr/xrShowInput.ts');

test.after(async () => loader.close());

test('all 7 Detroit concert acts have valid encoded MP3 files, parsed track maps, and distinct consecutive venues', () => {
  assert.equal(DETROIT_CONCERT_ACTS.length, 7);
  const uniqueVenues = new Set();

  for (let i = 0; i < DETROIT_CONCERT_ACTS.length; i++) {
    const act = DETROIT_CONCERT_ACTS[i];
    assert.equal(act.actNumber, i + 1);
    uniqueVenues.add(act.rigKey);
    if (i > 0) {
      assert.notEqual(
        act.rigKey,
        DETROIT_CONCERT_ACTS[i - 1].rigKey,
        `Act ${act.actNumber} must transform to a different venue than Act ${i}`,
      );
    }

    const fileUrl = new URL(`../public/demo/detroit/${act.file}`, import.meta.url);
    const stat = statSync(fileUrl);
    assert.ok(stat.size > 500_000, `${act.file} should be a real encoded MP3`);
    assert.ok(
      stat.size < DEMO_TRACK_AUDIO_MAX_BYTES,
      `${act.file} (${stat.size} B) must remain below DEMO_TRACK_AUDIO_MAX_BYTES (${DEMO_TRACK_AUDIO_MAX_BYTES} B)`,
    );

    const map = buildConcertActTrackMap(act);
    assert.equal(map.file, act.file);
    assert.equal(map.bpm, act.bpm);
    assert.equal(map.firstDownbeatMs, act.firstDownbeatMs);
    assert.ok(map.sections.length >= 6, `${act.title} should have rich musical structure`);

    // Mapped bar count must span within 12 seconds of the actual audio duration.
    const mappedDurationS = demoTrackMsForStep(map, map.timeline.totalSteps) / 1000;
    assert.ok(
      Math.abs(mappedDurationS - act.durationSeconds) <= 12,
      `${act.title}: mapped ${mappedDurationS.toFixed(1)}s vs audio ${act.durationSeconds}s`,
    );

    const badge = formatConcertActBadge(act);
    assert.match(badge, new RegExp(`^ACT ${i + 1}/7 · `));
    assert.match(formatConcertDuration(act.durationSeconds), /^\d+:\d{2}$/);
  }

  assert.equal(uniqueVenues.size, 6, 'Detroit concert should showcase all 6 distinct stage rigs');
});

test('whole-concert lighting architecture gives every Act a distinct color world, surgical fixture isolation, and earned 7-Act macro arc', () => {
  // Standalone Signal Tower / synth demo position without lightingProfileId must remain bit-for-bit identical.
  const standalonePos = getDemoPosition(160);
  assert.deepEqual(resolveActiveDemoPhrase(standalonePos), resolveDemoPhrase(standalonePos));

  const peakSignatures = new Set();
  const fullSpectrumSections = [];
  const scales = [];

  for (const act of DETROIT_CONCERT_ACTS) {
    const profile = DETROIT_CONCERT_LIGHTING_PROFILES[act.id];
    assert.ok(profile, `Missing lighting profile for ${act.id}`);
    scales.push(profile.macroIntensityScale);
    peakSignatures.add(`${profile.palettes.split[0]}|${profile.palettes.split[1]}|${profile.defaultLedMode}`);

    const map = buildConcertActTrackMap(act);
    assert.equal(map.lightingProfileId, act.id);
    const seenNegativeSpaces = new Set();

    for (const section of map.timeline.sections) {
      assert.ok(
        profile.sections[section.label],
        `Act ${act.actNumber} (${act.title}) section "${section.label}" must have an explicit lighting cue`,
      );
      const midMs = demoTrackMsForStep(map, section.startStep + section.steps / 2);
      const pos = getDemoTrackPosition(map, midMs, false);
      const resolved = resolveActiveDemoPhrase(pos);
      seenNegativeSpaces.add(resolved.phrase.negativeSpace);
      const look = applyDemoLighting(INITIAL_SHOW_STATE, pos, act.rigKey === 'signal_tower');

      assert.equal(look.led.tourText, act.tourText);
      if (resolved.phrase.fullSpectrum) {
        fullSpectrumSections.push(`${act.id}:${section.label}`);
      }
      if (act.actNumber === 1) {
        assert.equal(look.laser.enabled, false, `Act 1 Theatre Overture must keep lasers OFF (${section.label})`);
        assert.equal(look.blinderLevel, 0, `Act 1 Theatre Overture must keep blinders OFF (${section.label})`);
      }
    }

    assert.ok(
      seenNegativeSpaces.size >= 4,
      `Act ${act.actNumber} (${act.title}) must isolate at least 4 distinct fixture states across sections (got ${seenNegativeSpaces.size})`,
    );
  }

  // All 7 Acts must have distinct visual/color worlds.
  assert.equal(peakSignatures.size, 7);

  // Macro concert arc: Theatre < Warehouse < Tower < Festival, Arena Blues pulls back, Encore reaches 1.0.
  assert.ok(scales[0] < scales[1] && scales[1] < scales[3] && scales[3] < scales[4], `Expected escalating Acts 1->5: ${scales}`);
  assert.ok(scales[5] < scales[4], `Expected Act 6 Arena Blues soulful pullback (${scales[5]} < ${scales[4]})`);
  assert.equal(scales[6], 1, 'Act 7 Encore must reach 1.0 full concert peak');

  // ONLY Act 7 Grand Encore unlocks full-spectrum climax across the entire 7-Act concert.
  assert.deepEqual(fullSpectrumSections, ['detroit-act-7:Grand Encore']);

  // Act 7 Curtain Call resolves back to Act 1's exact warm tungsten opening color.
  const act1Map = buildConcertActTrackMap(DETROIT_CONCERT_ACTS[0]);
  const act7Map = buildConcertActTrackMap(DETROIT_CONCERT_ACTS[6]);
  const act1Open = resolveActiveDemoPhrase(getDemoTrackPosition(act1Map, demoTrackMsForStep(act1Map, 40), false));
  const act7Close = resolveActiveDemoPhrase(
    getDemoTrackPosition(act7Map, demoTrackMsForStep(act7Map, act7Map.timeline.sections.at(-1).startStep + 8), false),
  );
  assert.equal(act7Close.primaryColor, act1Open.primaryColor);
  assert.equal(act7Close.phrase.negativeSpace, 'outro_shed_to_pair');
});

test('Act 1 is 130 bars, Soaring Lead starts at bar 48 and the black opening is one bar (about 2.1 s)', () => {
  const act1 = DETROIT_CONCERT_ACTS[0];
  const map = buildConcertActTrackMap(act1);
  assert.equal(map.timeline.totalBars, 130);
  assert.deepEqual(
    map.timeline.sections.slice(0, 10).map((s) => `${s.label}:${s.bars}`),
    ['Arp Overture:4', 'Mirror Ball:4', 'First Pulse:4', 'Moving Patterns:4', 'Marquee:4', 'Phone Stars:4', 'Horizon Swell:8', 'Sparkle:4', 'Layer Up:8', 'Held Breath:4'],
  );
  const soaring = map.timeline.sections.find((s) => s.label === 'Soaring Lead');
  assert.ok(soaring);
  assert.equal(soaring.startBar, 48);
  assert.equal(map.timeline.sections[0].role, 'intro');
  assert.ok(map.timeline.sections[0].bars >= 3, 'Arp Overture stays at least 3 bars long');
  assert.equal(map.timeline.openingBlackoutBars, 1);
  const barSeconds = (60 / act1.bpm) * 4;
  assert.ok(Math.abs(map.timeline.openingBlackoutBars * barSeconds - 2.1) < 0.05, `one bar is ${barSeconds} s`);
  // Every Act 1 section has a lighting look, so the new labels cannot silently fall back.
  const profile = DETROIT_CONCERT_LIGHTING_PROFILES['detroit-act-1'];
  for (const section of map.timeline.sections) {
    assert.ok(profile.sections[section.label], `Act 1 lighting look for ${section.label}`);
  }
});

test('all 7 concert venues clone cleanly, have zero DMX overlaps, guaranteed clear viewpoints, and XR-safe lighting', () => {
  for (const act of DETROIT_CONCERT_ACTS) {
    const bundle = resolveConcertActStage(act);
    // Cloned rig must never share object identity with template presets.
    assert.notEqual(bundle.rig, RIG_TEMPLATES[act.rigKey]);
    bundle.rig.name = 'Mutated Temp';
    assert.notEqual(RIG_TEMPLATES[act.rigKey].name, 'Mutated Temp');

    const fresh = resolveConcertActStage(act);
    if (act.rigKey === 'signal_tower' || act.id === 'detroit-act-2' || act.id === 'detroit-act-5' || act.id === 'detroit-act-6') {
      assert.ok(fresh.stage && fresh.stage.walls.length >= 4, `${act.venueLabel} must include custom multi-screen walls`);
    } else {
      assert.equal(fresh.stage, undefined);
    }
    if (act.id === 'detroit-act-1' || act.id === 'detroit-act-5' || act.id === 'detroit-act-6') {
      assert.ok((fresh.rig.platforms?.length ?? 0) >= 3, `${act.venueLabel} must include custom architectural platforms`);
      assert.ok((fresh.rig.props?.length ?? 0) >= 3, `${act.venueLabel} must include custom scenic props`);
    }

    const patch = buildDmxPatch(fresh.rig);
    const conflictRows = patch.rows.filter((row) => row.conflicts.length > 0);
    assert.equal(
      conflictRows.length,
      0,
      `Act ${act.actNumber} (${act.rigKey}) has DMX patch conflicts`,
    );

    const views = ensureClearXrViewpoints(deriveXrShowViewpoints(fresh.rig), fresh.rig);
    assert.ok(views.some((v) => v.id === 'foh' && !v.blocked), `${act.venueLabel} must keep FOH viewpoint clear`);
    assert.ok(views.some((v) => v.id === 'front-row' && !v.blocked), `${act.venueLabel} must keep Front Row viewpoint clear`);

    const map = buildConcertActTrackMap(act);
    for (const section of map.timeline.sections) {
      const midMs = demoTrackMsForStep(map, section.startStep + section.steps / 2);
      const pos = getDemoTrackPosition(map, midMs, false);
      const look = applyXrShowChoreography(INITIAL_SHOW_STATE, pos, fresh.rig);
      assert.equal(look.strobeRate, 0, `${act.title} / ${section.label}`);
      assert.equal(look.laser.strobe, 0, `${act.title} / ${section.label}`);
      assert.equal(look.laser.audienceScan, false, `${act.title} / ${section.label}`);
      assert.ok(look.blinderLevel >= 0 && look.blinderLevel <= 0.55, `${act.title} / ${section.label}`);
      assert.equal(look.atmo.co2Active, false, `${act.title} / ${section.label}`);
      assert.equal(look.atmo.co2AutoOnDrop, false, `${act.title} / ${section.label}`);
    }
  }
});

test('concert URL params, same-origin audio descriptors, and viewpoint preservation behave deterministically', () => {
  assert.deepEqual(parseConcertUrlParams(''), { showId: 'signal-tower', actIndex: 0 });
  assert.deepEqual(parseConcertUrlParams('?probe&no-sw'), { showId: 'signal-tower', actIndex: 0 });
  assert.deepEqual(parseConcertUrlParams('?concert=detroit'), { showId: DETROIT_CONCERT_ID, actIndex: 0 });
  assert.deepEqual(parseConcertUrlParams('?concert=DETROIT&act=4'), { showId: DETROIT_CONCERT_ID, actIndex: 3 });
  assert.deepEqual(parseConcertUrlParams('?concert=detroit&act=99'), { showId: DETROIT_CONCERT_ID, actIndex: 6 });
  assert.deepEqual(parseConcertUrlParams('?concert=detroit&act=0'), { showId: DETROIT_CONCERT_ID, actIndex: 0 });
  assert.equal(clampConcertActIndex(Number.NaN), 0);
  assert.equal(clampConcertActIndex(-5), 0);
  assert.equal(clampConcertActIndex(42), 6);

  const act3 = getConcertAct(2);
  const descriptor = resolveConcertActDescriptor('/stageforge/', 'https://jbrick2070.github.io/stageforge/xr-show.html', act3);
  assert.equal(descriptor.audioUrl, 'https://jbrick2070.github.io/stageforge/demo/detroit/03-love-for-sale.mp3');
  assert.equal(new URL(descriptor.audioUrl).origin, 'https://jbrick2070.github.io');

  // Viewpoint preservation across venue swaps
  const viewsAllClear = [
    { id: 'front-row', blocked: false },
    { id: 'foh', blocked: false },
    { id: 'on-stage', blocked: false },
    { id: 'balcony', blocked: false },
  ];
  assert.equal(pickPreservedViewpoint(viewsAllClear, 'front-row')?.id, 'front-row');
  assert.equal(pickPreservedViewpoint(viewsAllClear, 'on-stage')?.id, 'on-stage');

  const viewsBalconyBlocked = [
    { id: 'front-row', blocked: false },
    { id: 'foh', blocked: false },
    { id: 'on-stage', blocked: false },
    { id: 'balcony', blocked: true },
  ];
  assert.equal(pickPreservedViewpoint(viewsBalconyBlocked, 'balcony')?.id, 'foh');

  const viewsOnlyFrontRow = [
    { id: 'front-row', blocked: false },
    { id: 'foh', blocked: true },
  ];
  assert.equal(pickPreservedViewpoint(viewsOnlyFrontRow, 'balcony')?.id, 'front-row');
});

test('concert keyboard bindings and XR HUD rows preserve Signal Tower defaults', () => {
  assert.equal(xrShowKeyboardAction(','), 'prev-act');
  assert.equal(xrShowKeyboardAction('PageUp'), 'prev-act');
  assert.equal(xrShowKeyboardAction('.'), 'next-act');
  assert.equal(xrShowKeyboardAction('PageDown'), 'next-act');
  assert.equal(xrShowKeyboardAction(' '), 'play-pause');
  assert.equal(xrShowKeyboardAction('n'), 'next-section');
  assert.equal(xrShowKeyboardAction('h'), 'hud:toggle');
  assert.equal(xrShowKeyboardAction('H'), 'hud:toggle');
  // Keyboard guards: H toggles HUD only in cinema mode without modifier or repeat keys.
  assert.equal(shouldHandleXrShowKey({ key: 'h' }, 'cinema'), 'hud:toggle');
  assert.equal(shouldHandleXrShowKey({ key: 'H' }, 'cinema'), 'hud:toggle');
  assert.equal(shouldHandleXrShowKey({ key: 'h', repeat: true }, 'cinema'), null);
  assert.equal(shouldHandleXrShowKey({ key: 'h', ctrlKey: true }, 'cinema'), null);
  assert.equal(shouldHandleXrShowKey({ key: 'h', altKey: true }, 'cinema'), null);
  assert.equal(shouldHandleXrShowKey({ key: 'h', metaKey: true }, 'cinema'), null);
  assert.equal(shouldHandleXrShowKey({ key: 'h' }, 'landing'), null);
  assert.equal(shouldHandleXrShowKey({ key: 'h' }, 'xr'), null);
  // Signal Tower default HUD rows must remain unchanged.
  assert.equal(XR_SHOW_CONTROL_ROWS.length, 6);
  assert.deepEqual(XR_SHOW_CONTROL_ROWS[5].map((c) => c.id), ['hide-hud', 'exit']);
  assert.deepEqual(XR_SHOW_CONCERT_CONTROL_ROW.map((c) => c.id), ['prev-act', 'next-act', 'hide-hud', 'exit']);
});

test('XrShowAudio.loadPreparedTrack reuses one AudioContext and media element, revokes old URLs, and keeps orientation intact', async () => {
  const prevAudioContext = globalThis.AudioContext;
  const prevAudio = globalThis.Audio;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;

  let createdAudioContexts = 0;
  let createdMediaElements = 0;
  let createdMediaNodes = 0;
  let urlCounter = 0;
  const createdUrls = [];
  const revokedUrls = [];

  class FakeAudioContext {
    constructor() {
      createdAudioContexts++;
      this.state = 'suspended';
      this.currentTime = 0;
      this.destination = {};
    }
    createGain() {
      return {
        gain: { value: 0, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; } },
        connect() {},
        disconnect() {},
      };
    }
    createAnalyser() {
      return { fftSize: 512, smoothingTimeConstant: 0.78, connect() {}, disconnect() {}, getByteFrequencyData() {} };
    }
    createMediaElementSource() {
      createdMediaNodes++;
      return { connect() {}, disconnect() {} };
    }
    async resume() {
      this.state = 'running';
    }
    async close() {
      this.state = 'closed';
    }
  }

  class FakeAudio {
    constructor() {
      createdMediaElements++;
      this.src = '';
      this.preload = '';
      this.currentTime = 0;
      this.paused = true;
      this.ended = false;
      this.error = null;
    }
    load() {}
    removeAttribute(name) { if (name === 'src') this.src = ''; }
    pause() { this.paused = true; }
    async play() { this.paused = false; }
  }

  globalThis.AudioContext = FakeAudioContext;
  globalThis.Audio = FakeAudio;
  URL.createObjectURL = () => {
    const u = `blob:detroit-${++urlCounter}`;
    createdUrls.push(u);
    return u;
  };
  URL.revokeObjectURL = (u) => { revokedUrls.push(u); };

  try {
    const act1Map = buildConcertActTrackMap(getConcertAct(0));
    const act2Map = buildConcertActTrackMap(getConcertAct(1));
    const audio = new XrShowAudio({ map: act1Map, file: new Blob([new Uint8Array(1024)]) });
    audio.unlock();
    audio.attach();
    audio.tick(XR_ORIENTATION_FADE_S + 0.1);
    await Promise.resolve();
    assert.equal(audio.orientationFadeComplete, true);
    assert.equal(audio.state, 'playing');
    assert.equal(audio.trackBytes, 1024);

    // Pause for intermission must keep orientation complete without requiring a new orientation fade.
    audio.pauseForIntermission();
    assert.equal(audio.orientationFadeComplete, true);
    assert.equal(audio.state, 'paused');

    // Load Act 2 on the same unlocked media element and AudioContext.
    audio.loadPreparedTrack({ map: act2Map, file: new Blob([new Uint8Array(2048)]) }, true);
    await Promise.resolve();
    assert.equal(createdAudioContexts, 1);
    assert.equal(createdMediaElements, 1);
    assert.equal(createdMediaNodes, 1);
    assert.deepEqual(revokedUrls, ['blob:detroit-1']);
    assert.equal(audio.trackBytes, 2048);
    assert.equal(audio.state, 'playing');
    assert.equal(audio.position.bar, 0);

    // Seek near end of Act 2 verifies seekToSeconds works cleanly.
    audio.seekToSeconds(295);
    assert.equal(audio.position.finished, true);

    audio.dispose();
    assert.deepEqual(revokedUrls, ['blob:detroit-1', 'blob:detroit-2']);
  } finally {
    globalThis.AudioContext = prevAudioContext;
    globalThis.Audio = prevAudio;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }
});
