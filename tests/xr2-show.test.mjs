import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});

const { applyXrShowChoreography, clampXrShowState, deriveXrShowViewpoints } = await loader.ssrLoadModule('/src/xr/xrShowChoreography.ts');
const { RIG_TEMPLATES } = await loader.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE } = await loader.ssrLoadModule('/src/data/showSeed.ts');
const { SIGNAL_TOWER } = await loader.ssrLoadModule('/src/data/signalTower.ts');
const { demoTrackMsForStep, getDemoTrackPosition, parseDemoTrackMap } = await loader.ssrLoadModule('/src/data/demoTrack.ts');
const { floorFixturePose } = await loader.ssrLoadModule('/src/data/fixturePlacement.ts');
const { stageSurfaceHeight } = await loader.ssrLoadModule('/src/data/stageDesign.ts');
const { monitorPositions } = await loader.ssrLoadModule('/src/data/stageEquipment.ts');
const { prepareXrShowAudio, XR_ORIENTATION_FADE_S } = await loader.ssrLoadModule('/src/xr/xrShowAudio.ts');
const { createGazeDwellState, stepGazeDwell, finishGazeDwell, hitTestXrShowPointer,
  createXrShowGamepadState, pollXrShowGamepads, xrShowKeyboardAction,
  createXrShowPadState, stepXrShowPad, createXrHeldStickState, stepXrHeldStick, pulseXrShowHaptic,
  XR_SHOW_PAD_LEFT, XR_SHOW_PAD_RIGHT, XR_SHOW_PAD_MENU, XR_SHOW_PAD_PLAY } = await loader.ssrLoadModule('/src/xr/xrShowInput.ts');
const { menuHitTest } = await loader.ssrLoadModule('/src/xr/audienceExperience.ts');

test.after(async () => loader.close());

const map = parseDemoTrackMap(JSON.parse(readFileSync(new URL('../public/demo/track.json', import.meta.url), 'utf8')));

function positionAt(step) {
  return getDemoTrackPosition(map, demoTrackMsForStep(map, step));
}

test('XR choreography uses all 11 shipped sections, preserves dark-stage solos, enforces safety clamps and rig-agnostic fallback', () => {
  assert.equal(map.bpm, 122);
  assert.equal(map.firstDownbeatMs, 96);
  assert.equal(map.sections.length, 11);
  const state = Object.freeze({
    ...INITIAL_SHOW_STATE,
    autoDirector: true,
    strobeRate: 1,
    blinderLevel: 1,
    laser: Object.freeze({ ...INITIAL_SHOW_STATE.laser, audienceScan: true, strobe: 1 }),
    atmo: Object.freeze({ ...INITIAL_SHOW_STATE.atmo, co2Active: true, co2AutoOnDrop: true }),
    motors: Object.freeze(INITIAL_SHOW_STATE.motors),
    led: Object.freeze({ ...INITIAL_SHOW_STATE.led, visualMode: 'strobe_bars' }),
  });
  const palettes = new Set();
  const forbidden = new Set(['flyout', 'ballyhoo', 'wave', 'crowd_scan']);
  for (const section of map.timeline.sections) {
    const mid = positionAt(section.startStep + section.steps / 2);
    const look = applyXrShowChoreography(state, mid);
    assert.deepEqual(look, applyXrShowChoreography(state, mid));
    palettes.add(`${look.primaryColor}|${look.accentColor}`);
    for (let step = section.startStep; step < section.startStep + section.steps; step++) {
      const pos = positionAt(step);
      const next = applyXrShowChoreography(state, pos);
      assert.equal(next.strobeRate, 0, section.label);
      assert.equal(next.laser.strobe, 0, section.label);
      assert.equal(next.laser.audienceScan, false, section.label);
      assert.ok(next.blinderLevel >= 0 && next.blinderLevel <= 0.55, section.label);
      assert.equal(next.atmo.co2Active, false, section.label);
      assert.equal(next.atmo.co2AutoOnDrop, false, section.label);
      assert.equal(next.autoDirector, false, section.label);
      assert.notEqual(next.led.visualMode, 'strobe_bars', section.label);
      assert.ok(!forbidden.has(next.movementMode), `${section.label}: ${next.movementMode}`);
      assert.ok(!forbidden.has(next.movingGroups.beam.movementMode), `${section.label}: beam ${next.movingGroups.beam.movementMode}`);
      assert.ok(!forbidden.has(next.movingGroups.wash.movementMode), `${section.label}: wash ${next.movingGroups.wash.movementMode}`);
      if (pos.bar < 108 || pos.bar >= 148) {
        assert.equal(next.laser.enabled, false, `${section.label} bar ${pos.bar}: lasers strictly reserved for Breakdown -> Finale`);
      }
      if (pos.bar < 140) {
        assert.equal(next.blinderLevel, 0, `${section.label} bar ${pos.bar}: blinders strictly withheld before Finale`);
      }
    }
  }
  assert.ok(palettes.size <= 5, `expected <= 5 restrained palettes across XR show, got ${palettes.size}`);
  assert.equal(state.autoDirector, true);
  assert.equal(state.laser.audienceScan, true);

  // Extracted pure XR safety clamp neutralizes hostile user cue state (reused in Sprint 4).
  const clamped = clampXrShowState(state);
  assert.equal(clamped.strobeRate, 0);
  assert.equal(clamped.laser.strobe, 0);
  assert.equal(clamped.laser.audienceScan, false);
  assert.equal(clamped.blinderLevel, 0.55);
  assert.equal(clamped.atmo.co2Active, false);
  assert.equal(clamped.atmo.co2AutoOnDrop, false);
  assert.equal(clamped.led.visualMode, 'spectrum');
  assert.equal(clamped.autoDirector, false);

  // Non-Signal-Tower rigs receive zero hardcoded Signal Tower pod IDs or focus marks.
  const customRig = RIG_TEMPLATES.club_stage;
  const liftPos = positionAt(map.timeline.sections[4].startStep + 32);
  const breakdownPos = positionAt(map.timeline.sections[6].startStep + 32);
  const customLift = applyXrShowChoreography(INITIAL_SHOW_STATE, liftPos, customRig);
  const customBreakdown = applyXrShowChoreography(INITIAL_SHOW_STATE, breakdownPos, customRig);
  assert.equal(customLift.movingGroups.beam.focusMarkId, null);
  assert.deepEqual(customBreakdown.motors.podTargets, {});
  assert.equal(customBreakdown.motors.mode, 'low');
  const customViews = deriveXrShowViewpoints(customRig);
  assert.deepEqual(customViews.map(v => v.id), ['front-row', 'foh', 'on-stage', 'balcony', 'crowd']);
  assert.ok(customViews.every(v => Number.isFinite(v.x) && Number.isFinite(v.z) && Number.isFinite(v.yawRad)));
});

test('XR choreography follows the incremental rock-build arc, preserves authored zeros in solos, and finishes with a warm fade', () => {
  const beforeDownbeat = applyXrShowChoreography(INITIAL_SHOW_STATE, getDemoTrackPosition(map, 0));
  assert.equal(beforeDownbeat.beamIntensity, 0);
  assert.equal(beforeDownbeat.laser.enabled, false);
  const atBar = bar => applyXrShowChoreography(INITIAL_SHOW_STATE, positionAt(bar * 16));
  const opening = atBar(4);
  const rising = atBar(12);
  const kickFloor = atBar(19);
  const gridWash = atBar(35);
  const gridLed = atBar(51);
  const lift = atBar(68);
  const main = atBar(80);
  const breakdown = atBar(112);
  const rebuildEarly = atBar(118);
  const rebuildLate = atBar(125);
  const second = atBar(132);
  const finaleReveal = atBar(141);
  const climax = atBar(145);
  const outro = atBar(155);

  // Opening & Rising: muted beams only, zero wash/LED/laser.
  assert.ok(opening.beamIntensity > 0);
  assert.equal(opening.washIntensity, 0);
  assert.equal(opening.led.enabled, false);
  assert.equal(opening.laser.enabled, false);
  assert.equal(rising.washIntensity, 0);
  assert.equal(rising.laser.enabled, false);
  // Kick & Broadcast Grid solos preserve authored zeros cleanly in XR.
  assert.equal(kickFloor.washIntensity, 0);
  assert.equal(kickFloor.laser.enabled, false);
  assert.equal(gridWash.beamIntensity, 0);
  assert.ok(gridWash.washIntensity > 0);
  assert.equal(gridLed.beamIntensity, 0);
  assert.equal(gridLed.washIntensity, 0);
  assert.equal(gridLed.led.enabled, true);
  // Lift & Main Drop keep lasers withheld and focus marks intact.
  assert.equal(lift.movingGroups.beam.focusMarkId, 'platform:p-upstage');
  assert.equal(lift.laser.enabled, false);
  assert.equal(main.laser.enabled, false);
  assert.equal(main.blinderLevel, 0);
  // Breakdown: true 0% dark-stage Monochrome Laser Solo (sparse 8 rays preserved in XR!).
  assert.equal(breakdown.beamIntensity, 0);
  assert.equal(breakdown.washIntensity, 0);
  assert.equal(breakdown.led.enabled, false);
  assert.equal(breakdown.laser.enabled, true);
  assert.equal(breakdown.laser.pattern, 'horizon');
  assert.equal(breakdown.laser.colorMode, 'primary');
  assert.equal(breakdown.laser.beamCount, 8);
  // Rebuild escalates laser density & dual hue while lifting canopy.
  assert.equal(rebuildEarly.beamIntensity, 0);
  assert.equal(rebuildEarly.laser.colorMode, 'dual');
  assert.equal(rebuildEarly.laser.beamCount, 14);
  assert.ok(breakdown.motors.podTargets['pod-halo'].height < rebuildLate.motors.podTargets['pod-halo'].height);
  // Second Drop unlocks prisms + vivid contrast (still zero blinders).
  assert.equal(second.goboPrism, true);
  assert.equal(second.laser.pattern, 'starburst');
  assert.equal(second.blinderLevel, 0);
  // Finale blinder reveal -> 4-bar full-spectrum climax (CO2 stripped in XR).
  assert.ok(finaleReveal.blinderLevel > 0 && finaleReveal.blinderLevel <= 0.55);
  assert.equal(climax.laser.colorMode, 'rainbow');
  assert.equal(climax.led.visualMode, 'plasma');
  assert.equal(climax.atmo.co2Active, false);
  // Outro resolves cleanly back to the exact warm tungsten opening palette -> 0 black.
  const ending = applyXrShowChoreography(INITIAL_SHOW_STATE, positionAt(map.timeline.totalSteps));
  assert.equal(outro.primaryColor, ending.primaryColor);
  assert.equal(outro.primaryColor, opening.primaryColor);
  assert.equal(outro.laser.enabled, false);
  assert.equal(ending.beamIntensity, 0);
  assert.equal(ending.washIntensity, 0);
  assert.equal(ending.laser.enabled, false);
});

test('XR viewpoints stay clear of the rail, stock deck hardware and occupied landings', () => {
  const views = deriveXrShowViewpoints();
  const [front, foh, deck, balcony] = views;
  assert.deepEqual(views.map(view => view.id), ['front-row', 'foh', 'on-stage', 'balcony', 'crowd']);
  assert.deepEqual(views, deriveXrShowViewpoints());
  assert.ok(views.every(view => !view.blocked && Number.isFinite(view.yawRad) && Number.isFinite(view.pitchRad)));
  assert.ok(front.z > SIGNAL_TOWER.stageDepth / 2 + 2.4 + 0.225 + 0.25);
  assert.ok(front.pitchRad > 0);
  assert.ok(foh.z > front.z);
  assert.ok(foh.yawRad === 0 && front.yawRad === 0);
  assert.ok(deck.z > 0 && deck.z < SIGNAL_TOWER.stageDepth / 2);
  assert.ok(deck.floorY > 0 && deck.floorY === stageSurfaceHeight(SIGNAL_TOWER, deck.x, deck.z));
  assert.ok(Math.abs(deck.yawRad) > Math.PI / 2);
  assert.ok(balcony.floorY > deck.floorY && balcony.pitchRad < 0);
  for (const group of SIGNAL_TOWER.floorFx) {
    for (let i = 0; i < group.count; i++) {
      const fixture = floorFixturePose(SIGNAL_TOWER, group, i);
      assert.ok(Math.hypot(deck.x - fixture.x, deck.z - fixture.z) >= 0.8);
    }
  }
  for (const monitor of monitorPositions(SIGNAL_TOWER)) {
    assert.ok(Math.hypot(deck.x - monitor.x, deck.z - monitor.z) >= 0.55);
  }

  const obstacles = views.map(view => ({ x: view.x, y: view.floorY, z: view.z, radius: 0.4, height: 1.85 }));
  const displaced = deriveXrShowViewpoints(SIGNAL_TOWER, undefined, obstacles);
  for (const view of displaced) {
    const obstacle = obstacles[views.findIndex(original => original.id === view.id)];
    assert.ok(!view.blocked);
    assert.ok(Math.hypot(view.x - obstacle.x, view.z - obstacle.z) >= 0.65);
  }
  assert.ok(deriveXrShowViewpoints(SIGNAL_TOWER, undefined, [
    { x: 0, y: 0, z: 0, radius: 100, height: 20 },
  ]).every(view => view.blocked));
});

function withXrAudioPlatform(t, { mapResponse = 200, rejectPlayback = false } = {}) {
  const calls = [];
  const objects = { context: null, media: null };
  const trackMap = readFileSync(new URL('../public/demo/track.json', import.meta.url), 'utf8');
  const makeParam = (name) => ({
    value: 0,
    cancelScheduledValues(time) { calls.push(['cancel', name, time]); },
    setValueAtTime(value, time) { this.value = value; calls.push(['set', name, value, time]); },
    linearRampToValueAtTime(value, time) { calls.push(['ramp', name, value, time]); },
  });
  const makeNode = () => ({
    connect(target) { return target; },
    disconnect() {},
  });
  class Context {
    state = 'suspended';
    currentTime = 0;
    sampleRate = 48000;
    destination = makeNode();
    constructor() { objects.context = this; }
    resume() {
      calls.push(['resume']);
      this.state = 'running';
      return Promise.resolve();
    }
    close() {
      calls.push(['close']);
      this.state = 'closed';
      return Promise.resolve();
    }
    createGain() {
      const id = calls.some(entry => entry[0] === 'master') ? 'voice' : 'master';
      calls.push([id]);
      return { ...makeNode(), gain: makeParam(id) };
    }
    createAnalyser() {
      return { ...makeNode(), getByteFrequencyData(data) { data.fill(64); } };
    }
    createMediaElementSource() { return makeNode(); }
    createDynamicsCompressor() {
      calls.push(['synth']);
      return { ...makeNode(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} };
    }
    createDelay() {
      return { ...makeNode(), delayTime: { setTargetAtTime() {} } };
    }
    createBiquadFilter() { return { ...makeNode(), frequency: {} }; }
    createStereoPanner() { return { ...makeNode(), pan: {} }; }
    createBuffer(_channels, length) {
      const data = new Float32Array(length);
      return { getChannelData() { return data; } };
    }
  }
  class Media {
    paused = true;
    ended = false;
    currentTime = 0;
    constructor() { objects.media = this; }
    play() {
      calls.push(['play']);
      if (rejectPlayback) return Promise.reject(new DOMException('Activation required', 'NotAllowedError'));
      this.paused = false;
      return Promise.resolve();
    }
    pause() { this.paused = true; }
    removeAttribute() {}
    load() {}
    set muted(_value) { assert.fail('Media element must remain unmuted for Safari activation'); }
    set volume(_value) { assert.fail('Media element volume must use Web Audio gain'); }
  }
  const fetch = async (url) => {
    calls.push(['fetch', url]);
    if (url.endsWith('/demo/track.json')) {
      return new Response(mapResponse === 204 ? null : trackMap, { status: mapResponse });
    }
    assert.equal(url, 'https://stageforge.test/stageforge/demo/track.mp3');
    return new Response(new Uint8Array(128), { headers: { 'content-type': 'audio/mpeg' } });
  };
  for (const [name, value] of Object.entries({ AudioContext: Context, Audio: Media, fetch })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  return { calls, objects };
}

const xrAudioPage = 'https://stageforge.test/stageforge/xr-show.html?probe';

test('XR show silently unlocks audio in order before the chooser, then seeks and ramps after orientation', async (t) => {
  const { calls, objects } = withXrAudioPlatform(t);
  const audio = await prepareXrShowAudio('/stageforge/', xrAudioPage);
  t.after(() => audio.dispose());
  assert.equal(audio.source, 'file');
  assert.equal(audio.trackBytes, 128);
  assert.equal(audio.position.beforeDownbeat, true);
  assert.deepEqual(calls.filter(([kind]) => kind === 'fetch').map(([, url]) => new URL(url).pathname),
    ['/stageforge/demo/track.json', '/stageforge/demo/track.mp3']);
  calls.length = 0;
  audio.unlock();
  calls.push(['chooser']);
  assert.deepEqual(calls, [['resume'], ['cancel', 'master', 0], ['set', 'master', 0, 0], ['play'], ['chooser']]);
  audio.attach();
  objects.media.currentTime = 3;
  audio.tick(1.49);
  assert.equal(audio.orientationFadeComplete, false);
  assert.equal(objects.media.currentTime, 3);
  assert.equal(calls.some(([kind]) => kind === 'ramp'), false);
  objects.context.currentTime = 4;
  audio.tick(0.02);
  assert.equal(XR_ORIENTATION_FADE_S, 1.5);
  assert.equal(audio.orientationFadeComplete, true);
  assert.equal(audio.state, 'playing');
  assert.equal(objects.media.currentTime, 0);
  assert.deepEqual(calls.slice(-3), [['cancel', 'master', 4], ['set', 'master', 0, 4], ['ramp', 'master', 1, 4.25]]);
  assert.ok(audio.getMetrics(0.01).spectrum.every(band => Math.abs(band - 64 / 255) < 1e-6));
  audio.togglePlayback();
  let mediaTime = objects.media.currentTime;
  Object.defineProperty(objects.media, 'currentTime', {
    get: () => mediaTime,
    set: (seconds) => { mediaTime = Math.floor(seconds * 1000) / 1000; },
  });
  audio.nextSection();
  audio.tick(0);
  assert.equal(audio.position.sectionIndex, 1);
  assert.equal(audio.state, 'paused');
  audio.reset();
  assert.equal(audio.state, 'ready');
  assert.equal(audio.orientationFadeComplete, false);
  assert.equal(objects.media.paused, true);
  assert.equal(audio.playbackSeconds, 0);
  audio.unlock();
  audio.attach();
  audio.tick(1.5);
  assert.equal(audio.state, 'playing');
  audio.dispose();
  assert.equal(calls.filter(([kind]) => kind === 'close').length, 1);
});

test('XR show detects rejected playback and retries with the same media element', async (t) => {
  const { objects } = withXrAudioPlatform(t, { rejectPlayback: true });
  const audio = await prepareXrShowAudio('/stageforge/', xrAudioPage);
  t.after(() => audio.dispose());
  audio.unlock();
  await Promise.resolve();
  assert.equal(audio.audioRetryNeeded, true);
  audio.attach();
  audio.tick(1.5);
  assert.equal(audio.state, 'retry-needed');
  const element = objects.media;
  element.play = () => { element.paused = false; return Promise.resolve(); };
  audio.retry();
  assert.equal(audio.audioRetryNeeded, false);
  assert.equal(audio.state, 'playing');
  assert.equal(objects.media, element);
});

test('XR show catches a permission-dialog pause while attaching', async (t) => {
  const { calls, objects } = withXrAudioPlatform(t);
  const audio = await prepareXrShowAudio('/stageforge/', xrAudioPage);
  t.after(() => audio.dispose());
  audio.unlock();
  assert.equal(objects.media.paused, false);
  objects.media.pause();
  audio.attach();
  assert.equal(audio.audioRetryNeeded, true);
  audio.tick(1.5);
  assert.equal(calls.some(([kind]) => kind === 'ramp'), false);
  audio.retry();
  assert.equal(audio.state, 'playing');
  assert.equal(objects.media.paused, false);
});

test('XR show can recover a pending media activation and ignores its outcome after exit', async (t) => {
  const { objects } = withXrAudioPlatform(t);
  const audio = await prepareXrShowAudio('/stageforge/', xrAudioPage);
  t.after(() => audio.dispose());
  const element = objects.media;
  let finishPlaying;
  element.play = () => new Promise(resolve => {
    finishPlaying = () => { element.paused = false; resolve(); };
  });
  audio.unlock();
  audio.attach();
  audio.tick(1.5);
  assert.equal(audio.state, 'retry-needed');
  finishPlaying();
  await Promise.resolve();
  assert.equal(audio.state, 'playing');

  audio.reset();
  audio.unlock();
  audio.attach();
  audio.reset();
  finishPlaying();
  await Promise.resolve();
  assert.equal(element.paused, true);
  assert.equal(audio.state, 'ready');
});

test('XR show retries the context if a headset permission dialog leaves it suspended', async (t) => {
  const { objects } = withXrAudioPlatform(t);
  const audio = await prepareXrShowAudio('/stageforge/', xrAudioPage);
  t.after(() => audio.dispose());
  audio.unlock();
  await Promise.resolve();
  objects.context.state = 'suspended';
  audio.attach();
  audio.tick(1.5);
  assert.equal(audio.state, 'retry-needed');
  assert.equal(objects.media.paused, false);
  audio.retry();
  assert.equal(objects.context.state, 'running');
  assert.equal(audio.state, 'playing');
});

test('XR show uses the DemoScore synth when track metadata returns 204', async (t) => {
  const { calls, objects } = withXrAudioPlatform(t, { mapResponse: 204 });
  const audio = await prepareXrShowAudio('/stageforge/', xrAudioPage);
  t.after(() => audio.dispose());
  assert.equal(audio.source, 'synth');
  assert.equal(audio.trackBytes, 0);
  assert.equal(objects.media, null);
  assert.equal(calls.filter(([kind]) => kind === 'fetch').length, 1);
  audio.unlock();
  audio.attach();
  audio.tick(1.5);
  assert.equal(audio.state, 'playing');
  assert.equal(audio.position.label, 'Walk-on');
  assert.equal(calls.filter(([kind]) => kind === 'synth').length, 1);
  audio.togglePlayback();
  audio.jumpToSection(3);
  audio.tick(0);
  assert.equal(audio.position.sectionIndex, 3);
  assert.equal(audio.state, 'paused');
  const time = audio.playbackSeconds;
  objects.context.currentTime += 2;
  assert.equal(audio.playbackSeconds, time);
});

test('XR gaze dwell requires 1200 ms, resets on leave and fires once per hold', () => {
  const dwell = createGazeDwellState();
  assert.equal(stepGazeDwell(dwell, 'play-pause', 200), null);
  assert.equal(stepGazeDwell(dwell, 'play-pause', 800), null);
  assert.equal(dwell.progress, 0.5);
  assert.equal(stepGazeDwell(dwell, null, 900), null);
  assert.equal(dwell.progress, 0);
  assert.equal(stepGazeDwell(dwell, 'play-pause', 1000), null);
  assert.equal(stepGazeDwell(dwell, 'play-pause', 2199), null);
  assert.equal(stepGazeDwell(dwell, 'play-pause', 2200), 'play-pause');
  assert.equal(dwell.progress, 1);
  assert.equal(stepGazeDwell(dwell, 'play-pause', 10000), null);
  assert.equal(stepGazeDwell(dwell, 'next-section', 10001), null);
  assert.equal(stepGazeDwell(dwell, 'next-section', 11201), 'next-section');
});

test('XR gaze dwell yields to aiming controllers and shares the activation edge with pinch', () => {
  const dwell = createGazeDwellState();
  stepGazeDwell(dwell, 'next-section', 100);
  assert.equal(stepGazeDwell(dwell, 'next-section', 1300, true), null);
  assert.equal(dwell.progress, 0);
  assert.equal(stepGazeDwell(dwell, 'next-section', 1500), null);
  assert.equal(stepGazeDwell(dwell, 'next-section', 2399), null);
  finishGazeDwell(dwell, 'next-section', 2400);
  assert.equal(stepGazeDwell(dwell, 'next-section', 4000), null);
  stepGazeDwell(dwell, null, 4200);
  stepGazeDwell(dwell, 'next-section', 4300);
  assert.equal(stepGazeDwell(dwell, 'next-section', 5500), 'next-section');
});

test('XR transient-pointer and gaze taps route their target space pose through the HUD hit test', () => {
  const targetRaySpace = {};
  const referenceSpace = {};
  const scratch = { x: 0, y: 0, z: 0 };
  const rects = [{ id: 'next-section', x: 100, y: 0, width: 100, height: 200 }];
  const hitTest = (origin, direction) => menuHitTest(origin, direction, 200, 200, rects);
  let pose = {
    transform: {
      position: { x: -0.1, y: 0.2, z: 1 },
      orientation: { x: 0, y: -Math.sin(Math.PI / 20), z: 0, w: Math.cos(Math.PI / 20) },
    },
  };
  let poseCalls = 0;
  const frame = { getPose(space, reference) {
    assert.equal(space, targetRaySpace);
    assert.equal(reference, referenceSpace);
    poseCalls++;
    return pose;
  } };
  for (const targetRayMode of ['transient-pointer', 'gaze', 'tracked-pointer']) {
    const source = { targetRayMode, targetRaySpace };
    assert.equal(hitTestXrShowPointer(frame, source, referenceSpace, hitTest, scratch)?.id, 'next-section');
  }
  assert.equal(poseCalls, 3);
  assert.equal(hitTestXrShowPointer(frame, { targetRayMode: 'screen', targetRaySpace }, referenceSpace, hitTest, scratch), null);
  assert.equal(poseCalls, 3);
  pose = null;
  assert.equal(hitTestXrShowPointer(frame, { targetRayMode: 'transient-pointer', targetRaySpace }, referenceSpace, hitTest, scratch), null);
});

test('XR show host shortcuts and standard gamepad buttons dispatch on rising edges', () => {
  assert.deepEqual([' ', '1', '2', '3', '4', '5', 'N', 'M', 'F', 'Escape', 'a'].map(xrShowKeyboardAction), [
    'play-pause', 'seat:front-row', 'seat:foh', 'seat:on-stage', 'seat:balcony', 'seat:crowd', 'next-section',
    'mute', 'fullscreen', 'exit', null,
  ]);
  const state = createXrShowGamepadState();
  const received = [];
  const buttons = Array.from({ length: 6 }, (_, index) => ({ pressed: index !== 3 }));
  const pad = { connected: true, mapping: 'standard', buttons };
  const poll = pads => pollXrShowGamepads(state, pads, action => received.push(action));
  poll([pad]);
  poll([pad]);
  assert.deepEqual(received, ['play-pause', 'viewpoint:previous', 'viewpoint:next', 'next-section', 'hud:toggle']);
  poll([null]);
  buttons[0].pressed = false;
  buttons[1].pressed = false;
  buttons[2].pressed = false;
  buttons[4].pressed = false;
  poll([{ ...pad, mapping: '' }]);
  assert.equal(received.length, 5);
  poll([pad]);
  assert.equal(received.at(-1), 'viewpoint:next');
  assert.equal(received.length, 6);
});

function xrPad(x = 0, a = false, b = false, extra = {}) {
  const buttons = Array.from({ length: 6 }, () => ({ pressed: false }));
  buttons[4].pressed = a;
  buttons[5].pressed = b;
  return { gamepad: { mapping: 'xr-standard', axes: [0, 0, x, 0], buttons, ...extra } };
}

test('headset thumbstick turns once per push and must come back inside 0.35 before it turns again', () => {
  const state = createXrShowPadState();
  const step = (x, enabled = true) => stepXrShowPad(state, [xrPad(x)], enabled);
  assert.equal(step(0.64), 0);
  assert.equal(step(0.65), XR_SHOW_PAD_RIGHT);
  assert.equal(step(1), 0);
  assert.equal(step(0.5), 0);
  assert.equal(step(0.8), 0);
  assert.equal(step(0.34), 0);
  assert.equal(step(0.8), XR_SHOW_PAD_RIGHT);
  assert.equal(step(0.2), 0);
  assert.equal(step(-0.9), XR_SHOW_PAD_LEFT);
  assert.equal(step(-0.9), 0);
  assert.equal(step(0), 0);
  assert.equal(step(-0.7), XR_SHOW_PAD_LEFT);
});

test('headset stick ignores noise, missing axes, other mappings and pads that are not there', () => {
  const state = createXrShowPadState();
  assert.equal(stepXrShowPad(state, [xrPad(0.4), xrPad(-0.3)], true), 0);
  assert.equal(stepXrShowPad(state, [xrPad(Number.NaN)], true), 0);
  assert.equal(stepXrShowPad(state, [{ gamepad: { mapping: 'xr-standard', axes: [0.9, 0.9], buttons: [] } }], true), 0);
  assert.equal(stepXrShowPad(state, [{ gamepad: { mapping: 'xr-standard' } }], true), 0);
  assert.equal(stepXrShowPad(state, [{ gamepad: { ...xrPad(0.9).gamepad, mapping: '' } }, { gamepad: null }, {}], true), 0);
  assert.equal(stepXrShowPad(state, [], true), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0.9), xrPad(-0.9)], true), 0, 'opposite pushes cancel');
  // Each hand has its own latch.
  const hands = createXrShowPadState();
  assert.equal(stepXrShowPad(hands, [xrPad(0.9)], true), XR_SHOW_PAD_RIGHT);
  assert.equal(stepXrShowPad(hands, [xrPad(0.9), xrPad(0.9)], true), XR_SHOW_PAD_RIGHT);
  assert.equal(stepXrShowPad(hands, [xrPad(0.9), xrPad(0.9)], true), 0);
});

test('headset buttons fire on the press, A or X opens the menu, B or Y plays or pauses', () => {
  const state = createXrShowPadState();
  assert.equal(stepXrShowPad(state, [xrPad(0, true)], true), XR_SHOW_PAD_MENU);
  assert.equal(stepXrShowPad(state, [xrPad(0, true)], true), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0, false)], true), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0, false, true)], true), XR_SHOW_PAD_PLAY);
  assert.equal(stepXrShowPad(state, [xrPad(0, true, true)], true), XR_SHOW_PAD_MENU);
  assert.equal(stepXrShowPad(state, [xrPad(0), xrPad(0)], true), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0, false, false), xrPad(0, true)], true), XR_SHOW_PAD_MENU, 'the other hand');
});

test('headset input that is held when it is switched on, or pressed while off, does not fire', () => {
  const state = createXrShowPadState();
  // A, B and a hard stick push already held while the fade in is running.
  assert.equal(stepXrShowPad(state, [xrPad(0.9, true, true)], false), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0.9, true, true)], true), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0, false, false)], true), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0.9, true, false)], true), XR_SHOW_PAD_RIGHT | XR_SHOW_PAD_MENU);
  // Pressed and let go during a blink: nothing comes out afterwards.
  assert.equal(stepXrShowPad(state, [xrPad(0, false, true)], false), 0);
  assert.equal(stepXrShowPad(state, [xrPad(0, false, false)], true), 0);
});

test('controller buzz is soft on aim, stronger on a press, and never throws', () => {
  const calls = [];
  const rejected = { gamepad: { hapticActuators: [{ pulse: (value, ms) => { calls.push([value, ms]); return Promise.reject(new Error('no')); } }] } };
  pulseXrShowHaptic(rejected, false);
  pulseXrShowHaptic(rejected, true);
  assert.deepEqual(calls, [[0.12, 12], [0.25, 18]]);
  pulseXrShowHaptic({ gamepad: { hapticActuators: [{ pulse: () => { throw new Error('broken'); } }] } }, true);
  for (const source of [null, undefined, {}, { gamepad: null }, { gamepad: {} }, { gamepad: { hapticActuators: [] } }, { gamepad: { hapticActuators: [{}] } }]) {
    pulseXrShowHaptic(source, false);
  }
});


test('applyXrShowChoreography lights an Easy Build stage from step 0', () => {
  const easyRig = { name: 'Easy Build stage', trussPods: [], platforms: [] };
  const state = { ...INITIAL_SHOW_STATE, autoDirector: true };
  const look = applyXrShowChoreography(state, positionAt(0), easyRig);
  assert.ok(look.beamIntensity > 0, 'beamIntensity > 0 at step 0');
  assert.equal(look.led.enabled, true, 'led.enabled at step 0');
  assert.ok(look.led.brightness > 0, 'led.brightness > 0 at step 0');
});

test('Sprint 155: stepXrHeldStick reads only axes 2 and 3 with hysteresis and handles missing axes', () => {
  const s = createXrHeldStickState();
  const pad = (x, y) => ({ gamepad: { mapping: 'xr-standard', axes: [0, 0, x, y], buttons: [] } });
  assert.deepEqual(stepXrHeldStick(s, pad(0.2, -0.2)), { turn: 0, lift: 0 });
  assert.deepEqual(stepXrHeldStick(s, pad(0.8, 0)), { turn: 1, lift: 0 });
  assert.deepEqual(stepXrHeldStick(s, pad(0.8, 0)), { turn: 0, lift: 0 }, 'latched until inside 0.35');
  assert.deepEqual(stepXrHeldStick(s, pad(0.5, 0)), { turn: 0, lift: 0 }, 'still latched at 0.5');
  assert.deepEqual(stepXrHeldStick(s, pad(0.3, -0.8)), { turn: 0, lift: 1 }, 'up is negative');
  assert.deepEqual(stepXrHeldStick(s, pad(-0.9, -0.8)), { turn: -1, lift: 0 }, 'lift stays latched');
  assert.deepEqual(stepXrHeldStick(s, pad(0, 0)), { turn: 0, lift: 0 }, 'centre releases latches');
  assert.deepEqual(stepXrHeldStick(s, pad(0, 0.9)), { turn: 0, lift: -1 }, 'down lowers');
  assert.deepEqual(stepXrHeldStick(s, null), { turn: 0, lift: 0 });
  assert.deepEqual(stepXrHeldStick(s, { gamepad: { mapping: 'standard', axes: [1, 1, 1, 1], buttons: [] } }), { turn: 0, lift: 0 });
  assert.deepEqual(stepXrHeldStick(s, { gamepad: { mapping: 'xr-standard', axes: [0, 0, NaN, undefined], buttons: [] } }), { turn: 0, lift: 0 });
});
