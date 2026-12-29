import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let server;
let spatialMod;
let audioMod;
let presetsMod;
let studioGeoMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  spatialMod = await server.ssrLoadModule('/src/xr/spatialPaGraph.ts');
  audioMod = await server.ssrLoadModule('/src/xr/xrShowAudio.ts');
  presetsMod = await server.ssrLoadModule('/src/data/presets.ts');
  studioGeoMod = await server.ssrLoadModule('/src/data/studioGeometry.ts');
});

after(async () => {
  await server?.close();
});

function createMockAudioContext(options = { legacyListener: false, sampleRate: 48_000 }) {
  const nodes = [];
  const makeParam = (initial = 0) => ({
    value: initial,
    scheduled: [],
    setValueAtTime(v, t) { this.value = v; this.scheduled.push(['set', v, t]); },
    linearRampToValueAtTime(v, t) { this.value = v; this.scheduled.push(['ramp', v, t]); },
    setTargetAtTime(v, t, tc) { this.value = v; this.scheduled.push(['target', v, t, tc]); },
    cancelScheduledValues() {},
  });
  const makeNode = (kind, extra = {}) => {
    const node = {
      kind,
      connections: [],
      disconnected: false,
      channelCount: 2,
      channelCountMode: 'max',
      channelInterpretation: 'speakers',
      connect(dest, outIdx = 0) {
        this.connections.push({ dest, outIdx });
        return dest;
      },
      disconnect() {
        this.connections = [];
        this.disconnected = true;
      },
      ...extra,
    };
    nodes.push(node);
    return node;
  };

  const listener = options.legacyListener
    ? {
        pos: [0, 0, 0],
        ori: [0, 0, -1, 0, 1, 0],
        setPosition(x, y, z) { this.pos = [x, y, z]; },
        setOrientation(fx, fy, fz, ux, uy, uz) { this.ori = [fx, fy, fz, ux, uy, uz]; },
      }
    : {
        positionX: makeParam(0), positionY: makeParam(0), positionZ: makeParam(0),
        forwardX: makeParam(0), forwardY: makeParam(0), forwardZ: makeParam(-1),
        upX: makeParam(0), upY: makeParam(1), upZ: makeParam(0),
      };

  const ctx = {
    sampleRate: options.sampleRate ?? 48_000,
    currentTime: 0,
    state: 'suspended',
    destination: makeNode('destination'),
    listener,
    resumeCalls: 0,
    closed: false,
    nodes,
    resume() { this.resumeCalls++; this.state = 'running'; return Promise.resolve(); },
    close() { this.closed = true; return Promise.resolve(); },
    createGain: () => makeNode('gain', { gain: makeParam(1) }),
    createAnalyser: () => makeNode('analyser', { fftSize: 512, smoothingTimeConstant: 0.78, getByteFrequencyData() {} }),
    createMediaElementSource: (el) => makeNode('mediaSource', { mediaElement: el }),
    createChannelSplitter: (ch) => makeNode('splitter', { numberOfOutputs: ch }),
    createBiquadFilter: () => makeNode('biquad', { type: 'lowpass', frequency: makeParam(350), Q: makeParam(1), gain: makeParam(0) }),
    createPanner: () => makeNode('panner', {
      panningModel: 'equalpower', distanceModel: 'inverse',
      refDistance: 1, maxDistance: 10000, rolloffFactor: 1,
      coneInnerAngle: 360, coneOuterAngle: 360, coneOuterGain: 0,
      ...(options.legacyListener
        ? { pos: [0, 0, 0], setPosition(x, y, z) { this.pos = [x, y, z]; } }
        : { positionX: makeParam(0), positionY: makeParam(0), positionZ: makeParam(0) }),
    }),
    createConvolver: () => makeNode('convolver', { buffer: null, normalize: true }),
    createDynamicsCompressor: () => makeNode('compressor', {
      threshold: makeParam(-24), knee: makeParam(30), ratio: makeParam(12), attack: makeParam(0.003), release: makeParam(0.25),
    }),
    createBuffer: (channels, length, sampleRate) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate, getChannelData: (c) => data[c] };
    },
    createBufferSource: () => makeNode('bufferSource', {
      buffer: null, loop: false, started: false, stopped: false,
      start() { this.started = true; },
      stop() { this.stopped = true; },
    }),
  };
  return ctx;
}

describe('B4 Commits 1-2: XrShowAudio extension seam & lazy SpatialPaGraph', () => {
  it('generates bounded deterministic stereo Float32 IRs with unit L2 energy, accurate effective RT60 above 48 kHz, and 20ms taper', () => {
    const a1 = spatialMod.generateDeterministicRoomIr(48_000, 'arena', true);
    const a2 = spatialMod.generateDeterministicRoomIr(48_000, 'arena', true);
    assert.deepEqual(a1.left, a2.left, 'IR must be bit-identical across seeded calls');
    assert.deepEqual(a1.right, a2.right);
    assert.equal(a1.frames, 76_800);
    assert.equal(a1.byteLength, 614_400);
    assert.equal(a1.rt60Seconds, 1.6);
    assert.equal(a1.left[a1.frames - 1], 0, 'final 20 ms taper must end at exact 0');
    assert.equal(a1.right[a1.frames - 1], 0);

    // Every venue IR must be unit L2-energy normalized (0 dB stationary convolution gain, peak <= 0.9)
    // so `convolver.normalize = false` + `roomSend <= 0.24` stays strictly below unity without pumping.
    for (const venue of ['club', 'theatre', 'warehouse', 'arena', 'festival']) {
      for (const sr of [48_000, 96_000]) {
        const ir = spatialMod.generateDeterministicRoomIr(sr, venue, true);
        assert.ok(ir.frames <= 76_800);
        assert.ok(ir.byteLength <= 614_400);
        assert.ok(ir.rt60Seconds <= Math.min(1.6, ir.frames / sr) + 1e-9, `${venue}@${sr}: effective RT60 matches buffer cap`);
        let sumL = 0;
        let sumR = 0;
        let peak = 0;
        for (let i = 0; i < ir.frames; i++) {
          sumL += ir.left[i] * ir.left[i];
          sumR += ir.right[i] * ir.right[i];
          peak = Math.max(peak, Math.abs(ir.left[i]), Math.abs(ir.right[i]));
        }
        const meanL2 = Math.sqrt((sumL + sumR) / 2);
        assert.ok(meanL2 > 0.95 && meanL2 <= 1.0001, `${venue}@${sr}: unit L2 energy (${meanL2})`);
        assert.ok(peak <= 0.9001, `${venue}@${sr}: peak <= 0.9 (${peak})`);
      }
    }

    // High sample rate (96 kHz) caps frames at 76,800 -> effective RT60 = 0.8s (reaches -60 dB before end).
    const hiSr = spatialMod.generateDeterministicRoomIr(96_000, 'arena', true);
    assert.equal(hiSr.frames, 76_800);
    assert.equal(hiSr.byteLength, 614_400);
    assert.ok(Math.abs(hiSr.rt60Seconds - 0.8) < 1e-6);

    // Club 0.8s, Theatre 1.4s
    assert.equal(spatialMod.resolveVenueRt60('club', true), 0.8);
    assert.equal(spatialMod.resolveVenueRt60('theatre', true), 1.4);

    // Web Audio BiquadFilterNode Q for Butterworth lowpass/highpass must be in dB (-3.0103 dB -> linear Q = sqrt(0.5)).
    assert.ok(Math.abs(spatialMod.SPATIAL_PA_BUTTERWORTH_Q_DB - (-3.0102999566)) < 1e-6);
    // Exact W3C Web Audio RBJ transfer-function check at 120 Hz: each 2nd-order section is -3.01 dB,
    // and cascaded 4th-order LR4 HPF + LPF magnitude sum is flat 0 dB (1.0 +/- 0.01).
    const evalW3cBiquadMag = (type, fHz, fcHz, qDb, sr = 48_000) => {
      const w0 = (2 * Math.PI * fcHz) / sr;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.pow(10, qDb / 20));
      let b0, b1, b2;
      if (type === 'lowpass') {
        b0 = (1 - cosW0) / 2; b1 = 1 - cosW0; b2 = (1 - cosW0) / 2;
      } else {
        b0 = (1 + cosW0) / 2; b1 = -(1 + cosW0); b2 = (1 + cosW0) / 2;
      }
      const a0 = 1 + alpha, a1 = -2 * cosW0, a2 = 1 - alpha;
      const w = (2 * Math.PI * fHz) / sr;
      const numRe = (b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w)) / a0;
      const numIm = -(b1 * Math.sin(w) + b2 * Math.sin(2 * w)) / a0;
      const denRe = 1 + (a1 * Math.cos(w) + a2 * Math.cos(2 * w)) / a0;
      const denIm = -(a1 * Math.sin(w) + a2 * Math.sin(2 * w)) / a0;
      return Math.hypot(numRe, numIm) / Math.hypot(denRe, denIm);
    };
    const lp120 = evalW3cBiquadMag('lowpass', 120, 120, spatialMod.SPATIAL_PA_BUTTERWORTH_Q_DB);
    const hp120 = evalW3cBiquadMag('highpass', 120, 120, spatialMod.SPATIAL_PA_BUTTERWORTH_Q_DB);
    assert.ok(Math.abs(lp120 - Math.SQRT1_2) < 0.005, `2nd-order LPF at 120 Hz must be -3.01 dB (got ${lp120})`);
    assert.ok(Math.abs(hp120 - Math.SQRT1_2) < 0.005, `2nd-order HPF at 120 Hz must be -3.01 dB (got ${hp120})`);
    // 4th-order LR4 cascaded sections are in phase at fc so magnitudes sum cleanly to 1.0 (0 dB).
    assert.ok(Math.abs((lp120 * lp120 + hp120 * hp120) - 1.0) < 0.01, '4th-order LR4 crossover sums flat at 120 Hz');
  });

  it('routes crossover/panners/sub/reverb/crowd-bed strictly before master GainNode with zero dry duplicate, 30 Hz EQ, legacy fallbacks, and 10 clean toggle cycles', () => {
    const rig = presetsMod.RIG_TEMPLATES.arena_mainstage;
    const hangs = spatialMod.resolveSpatialPaHangs(rig);
    const stockHangs = studioGeoMod.defaultSpeakerHangs(rig);
    assert.equal(hangs.left.x, Math.min(stockHangs[0].x, stockHangs[1].x));
    assert.equal(hangs.right.x, Math.max(stockHangs[0].x, stockHangs[1].x));

    // Authored hangs take precedence over stock hangs.
    const custom = spatialMod.resolveSpatialPaHangs(rig, [
      { x: -12, y: 9, z: 3, yaw: 0, tilt: 0, count: 8, splay: 4 },
      { x: 12, y: 9, z: 3, yaw: 0, tilt: 0, count: 8, splay: 4 },
    ]);
    assert.equal(custom.left.x, -12);
    assert.equal(custom.right.x, 12);

    // Test both modern AudioParam and legacy setPosition/setOrientation fallbacks!
    for (const legacyListener of [false, true]) {
      const origAC = globalThis.AudioContext;
      const origAudio = globalThis.Audio;
      const contexts = [];
      globalThis.AudioContext = function MockAC() {
        const c = createMockAudioContext({ legacyListener, sampleRate: 48_000 });
        contexts.push(c);
        return c;
      };
      globalThis.Audio = function MockAudio() {
        return {
          paused: false, currentTime: 0, preload: 'auto', src: '',
          addEventListener() {}, removeEventListener() {}, removeAttribute() {}, load() {},
          play() { return Promise.resolve(); }, pause() {},
        };
      };
      try {
        const showAudio = new audioMod.XrShowAudio(null);
        assert.equal(contexts.length, 1, 'single AudioContext created');
        const ctx = contexts[0];
        const analyser = ctx.nodes.find((n) => n.kind === 'analyser');
        const masterGain = ctx.nodes.find((n) => n.kind === 'gain');

        // Default routing: analyser -> masterGain -> destination (zero spatial processing until enabled!).
        assert.equal(analyser.connections.length, 1);
        assert.equal(analyser.connections[0].dest, masterGain);
        assert.equal(masterGain.connections[0].dest, ctx.destination);
        assert.equal(showAudio.hasOutputExtension(), false);

        // Ten enable/disable cycles verify zero duplicate routes, IR release on disable, and zero leaks!
        for (let cycle = 0; cycle < 10; cycle++) {
          const graph = new spatialMod.SpatialPaGraph(ctx, rig, { isXr: true, crowdBed: true });
          showAudio.attachOutputExtension(graph);
          assert.equal(showAudio.hasOutputExtension(), true);

          // Analyser connects ONLY to graph.input (NO parallel dry bypass to masterGain!).
          assert.equal(analyser.connections.length, 1);
          assert.equal(analyser.connections[0].dest, graph.input);
          assert.equal(graph.output.connections.length, 1);
          assert.equal(graph.output.connections[0].dest, masterGain);

          // Exactly 2 HRTF panners (zero 3rd HRTF panner for crowd bed!).
          const panners = ctx.nodes.filter((n) => n.kind === 'panner' && !n.disconnected);
          assert.equal(panners.length, 2);
          for (const p of panners) {
            assert.equal(p.panningModel, 'HRTF');
            assert.equal(p.distanceModel, 'inverse');
            assert.equal(p.refDistance, 4);
            assert.equal(p.maxDistance, 80);
            assert.equal(p.rolloffFactor, 0.5);
            assert.equal(p.channelCount, 1);
            assert.equal(p.channelCountMode, 'explicit');
          }

          // All 6 crossover biquad filters use exact Web Audio dB Butterworth Q (-3.0103 dB).
          const xoverFilters = ctx.nodes.filter(
            (n) => n.kind === 'biquad' && !n.disconnected && (n.type === 'highpass' || n.type === 'lowpass'),
          );
          assert.equal(xoverFilters.length, 6);
          for (const f of xoverFilters) {
            assert.equal(f.frequency.value, 120);
            assert.ok(Math.abs(f.Q.value - spatialMod.SPATIAL_PA_BUTTERWORTH_Q_DB) < 1e-6);
          }

          // Crowd bed strictly capped <= -14 dB (~0.19953), exact 2s seamless loop, cached across toggles.
          graph.setCrowdBedEnabled(true, 1.0);
          assert.ok(graph.getStats().crowdBedGain <= spatialMod.SPATIAL_PA_CROWD_BED_MAX_GAIN + 1e-6);
          const firstBedSrc = ctx.nodes.findLast((n) => n.kind === 'bufferSource');
          assert.equal(firstBedSrc.buffer.length, 96_000, '2.0s crowd bed at 48 kHz');
          const ch0 = firstBedSrc.buffer.getChannelData(0);
          assert.ok(Math.abs(ch0[0] - ch0[ch0.length - 1]) < 0.02, 'crowd bed crossfaded seamlessly across loop boundary');
          graph.setCrowdBedEnabled(false);
          graph.setCrowdBedEnabled(true);
          const secondBedSrc = ctx.nodes.findLast((n) => n.kind === 'bufferSource');
          assert.equal(secondBedSrc.buffer, firstBedSrc.buffer, 'crowd bed buffer cached across toggles');

          // 30 Hz EQ throttling and zero IR regeneration during render ticks!
          const irCountBefore = graph.getStats().irGenerationCount;
          graph.updateListenerPose({ x: 0, y: 1.65, z: 16 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }, 100);
          graph.updateListenerPose({ x: 0, y: 1.65, z: 16 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }, 116);
          graph.updateListenerPose({ x: 0, y: 1.65, z: 24 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }, 140);
          assert.equal(graph.getStats().listenerUpdates, 3);
          assert.equal(graph.getStats().eqUpdates, 2, '30 Hz throttle must skip 16ms intermediate update');
          assert.equal(graph.getStats().irGenerationCount, irCountBefore, 'never regenerate IR inside a render tick');

          // Nothing connects directly to ctx.destination except masterGain (no wet-tail mute bypass!).
          const destSenders = ctx.nodes.filter((n) => n.connections.some((c) => c.dest === ctx.destination));
          assert.deepEqual(destSenders, [masterGain]);

          // Disable: disconnects all extension nodes, clears convolver IR buffer, restores single analyser -> masterGain edge!
          showAudio.attachOutputExtension(null);
          assert.equal(showAudio.hasOutputExtension(), false);
          assert.equal(graph.getStats().irFrames, 0);
          assert.equal(graph.getStats().irBytes, 0);
          assert.equal(graph.getStats().disposed, true);
          assert.equal(analyser.connections.length, 1);
          assert.equal(analyser.connections[0].dest, masterGain);
        }

        // Act change reuses the single AudioContext without recreating it.
        showAudio.loadPreparedTrack(null, false);
        assert.equal(contexts.length, 1);
        showAudio.dispose();
      } finally {
        globalThis.AudioContext = origAC;
        globalThis.Audio = origAudio;
      }
    }
  });
});

it('B4 Commit 5: lazy CinemaLookInput bounds pitch [-42°, +52°], wraps yaw, ignores HUD pointerdown, polls right-stick with 0.16 deadzone, disables in XR, and disposes cleanly', async () => {
  const lookMod = await server.ssrLoadModule('/src/xr/cinemaLookInput.ts');
  {
    const listeners = new Map();
    const fakeTarget = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      setPointerCapture() {},
      hasPointerCapture() { return false; },
      releasePointerCapture() {},
    };
    const emit = (type, event) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    };

    let active = true;
    let xrActive = false;
    let lastYaw = 0;
    let lastPitch = 0;
    let changes = 0;
    const controller = new lookMod.CinemaLookInput({
      target: fakeTarget,
      isActive: () => active,
      isXrActive: () => xrActive,
      basePitchRad: () => 0.1,
      onLookChange: (y, p) => {
        lastYaw = y;
        lastPitch = p;
        changes++;
      },
    });

    // Pointer down on HUD element is ignored.
    const hudEl = { closest: (sel) => (sel.includes('[data-xr-hud]') ? {} : null) };
    const stageEl = { closest: () => null };
    emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 1, clientX: 100, clientY: 100, target: hudEl });
    emit('pointermove', { pointerType: 'mouse', button: 0, pointerId: 1, clientX: 250, clientY: 50, target: hudEl });
    assert.equal(changes, 0, 'HUD pointer interactions must not drag cinema camera');

    // Stage drag updates yaw and clamps total pitch within [-42°, +52°].
    emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 2, clientX: 100, clientY: 100, target: stageEl });
    emit('pointermove', { pointerType: 'mouse', button: 0, pointerId: 2, clientX: 200, clientY: -2000, target: stageEl });
    assert.ok(changes > 0, 'stage pointer drag updates look');
    assert.ok(Math.abs((0.1 + lastPitch) - lookMod.CINEMA_LOOK_MAX_PITCH_RAD) < 1e-6, 'upward pitch clamped to +52°');
    emit('pointermove', { pointerType: 'mouse', button: 0, pointerId: 2, clientX: 200, clientY: 5000, target: stageEl });
    assert.ok(Math.abs((0.1 + lastPitch) - lookMod.CINEMA_LOOK_MIN_PITCH_RAD) < 1e-6, 'downward pitch clamped to -42°');
    emit('pointerup', { pointerType: 'mouse', button: 0, pointerId: 2, clientX: 200, clientY: 5000, target: stageEl });
    assert.equal(controller.isDragging(), false);

    // Touch drag (pointerType: 'touch') also drives look smoothly and clamps pitch.
    controller.reset();
    emit('pointerdown', { pointerType: 'touch', button: 0, pointerId: 11, clientX: 200, clientY: 200, target: stageEl });
    emit('pointermove', { pointerType: 'touch', button: 0, pointerId: 11, clientX: 120, clientY: 160, target: stageEl });
    assert.ok(lastYaw > 0 && lastPitch > 0, 'touch drag updates yaw and pitch');
    emit('pointerup', { pointerType: 'touch', button: 0, pointerId: 11, clientX: 120, clientY: 160, target: stageEl });
    assert.equal(controller.isDragging(), false);

    // Reset returns to (0, 0).
    controller.reset();
    assert.equal(lastYaw, 0);
    assert.equal(lastPitch, 0);

    // Gamepad without axes array must fail safely without throwing.
    assert.equal(controller.pollGamepads([{ connected: true, mapping: 'standard' }], 0.05), false);
    // Gamepad deadzone (< 0.16) produces zero motion; beyond deadzone produces smooth motion.
    const deadPad = [{ connected: true, mapping: 'standard', axes: [0, 0, 0.15, -0.15] }];
    assert.equal(controller.pollGamepads(deadPad, 0.05), false, 'within 0.16 deadzone ignored');
    const livePad = [{ connected: true, mapping: 'standard', axes: [0, 0, 0.8, -0.6] }];
    assert.equal(controller.pollGamepads(livePad, 0.05), true, 'beyond deadzone moves look');
    assert.ok(lastYaw < 0 && lastPitch > 0);

    // WebXR active strictly disables both pointer drag and right-stick look.
    xrActive = true;
    const yawBeforeXr = lastYaw;
    assert.equal(controller.pollGamepads(livePad, 0.05), false, 'gamepad look disabled in XR');
    emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 3, clientX: 100, clientY: 100, target: stageEl });
    emit('pointermove', { pointerType: 'mouse', button: 0, pointerId: 3, clientX: 300, clientY: 100, target: stageEl });
    assert.equal(lastYaw, yawBeforeXr, 'pointer drag disabled in XR');

    // Dispose removes every listener cleanly.
    controller.dispose();
    for (const set of listeners.values()) {
      assert.equal(set.size, 0, 'all pointer listeners removed on dispose');
    }
  }
});

it('B4 R2: XrShowAudio.attachOutputExtension preserves in-flight master gain ramps and defers rewiring to silence at steady state', async () => {
  const origAC = globalThis.AudioContext;
  const origAudio = globalThis.Audio;
  const contexts = [];
  globalThis.AudioContext = function MockAC() {
    const c = createMockAudioContext({ sampleRate: 48_000 });
    c.state = 'running';
    contexts.push(c);
    return c;
  };
  globalThis.Audio = function MockAudio() {
    return {
      paused: false, currentTime: 0, preload: 'auto', src: '',
      addEventListener() {}, removeEventListener() {}, removeAttribute() {}, load() {},
      play() { return Promise.resolve(); }, pause() {},
    };
  };
  const demoShowMod = await server.ssrLoadModule('/src/data/demoShow.ts');
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:mock-track';
  URL.revokeObjectURL = () => {};
  try {
    const showAudio = new audioMod.XrShowAudio({
      file: new Blob([new Uint8Array(64)]),
      map: {
        title: 'Mock', bpm: 120, firstDownbeatMs: 0, durationMs: 120_000,
        timeline: demoShowMod.DEFAULT_DEMO_TIMELINE,
      },
    });
    const ctx = contexts[0];
    const rig = presetsMod.RIG_TEMPLATES.arena_mainstage;
    const masterGain = ctx.nodes.find((n) => n.kind === 'gain');
    const analyser = ctx.nodes.find((n) => n.kind === 'analyser');

    // Start orientation fade-in (`setGain(1, GAIN_RAMP_S)` -> ramp in flight for 0.25s).
    showAudio.unlock();
    showAudio.attach();
    showAudio.tick(2.0); // finishes orientation -> schedules 0 -> 1 ramp over GAIN_RAMP_S (0.25s)
    const rampScheduledLenBefore = masterGain.gain.scheduled.length;
    const graph1 = new spatialMod.SpatialPaGraph(ctx, rig, { isXr: true });
    // Mid-ramp attach MUST NOT cancel or overwrite the in-flight GAIN_RAMP_S ramp!
    showAudio.attachOutputExtension(graph1);
    assert.equal(masterGain.gain.scheduled.length, rampScheduledLenBefore, 'mid-ramp attach preserves master gain automation');
    assert.equal(showAudio.hasOutputExtension(), true, 'mid-ramp attach commits synchronously');

    // Advance clock past GAIN_RAMP_S into steady-state audible playback.
    ctx.currentTime = 1.0;
    masterGain.gain.value = 1.0;
    showAudio.attachOutputExtension(null);
    // Deferred until gain dips to 0 (~12 ms): still connected right after call, dip scheduled to 0.
    assert.equal(showAudio.hasOutputExtension(), true, 'steady-state detach defers rewire until gain reaches 0');
    assert.equal(masterGain.gain.scheduled.at(-1)[0], 'ramp');
    assert.equal(masterGain.gain.scheduled.at(-1)[1], 0);

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(showAudio.hasOutputExtension(), false, 'rewire commits after silence dip');
    assert.equal(analyser.connections[0].dest, masterGain);
    assert.equal(masterGain.gain.scheduled.at(-1)[0], 'ramp');
    assert.equal(masterGain.gain.scheduled.at(-1)[1], 1, 'gain restores cleanly to gainTarget (1.0)');
    showAudio.dispose();
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
    globalThis.AudioContext = origAC;
    globalThis.Audio = origAudio;
  }
});

it('Sprint 194: attachOutputExtension reports immediate, deferred, and flushed failures cleanly and ignores superseded callbacks', async () => {
  const origAC = globalThis.AudioContext;
  const origAudio = globalThis.Audio;
  const contexts = [];
  globalThis.AudioContext = function MockAC() {
    const c = createMockAudioContext({ sampleRate: 48_000 });
    c.state = 'running';
    contexts.push(c);
    return c;
  };
  globalThis.Audio = function MockAudio() {
    return {
      paused: false, currentTime: 0, preload: 'auto', src: '',
      addEventListener() {}, removeEventListener() {}, removeAttribute() {}, load() {},
      play() { return Promise.resolve(); }, pause() {},
    };
  };
  const demoShowMod = await server.ssrLoadModule('/src/data/demoShow.ts');
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:mock-track';
  URL.revokeObjectURL = () => {};
  const badExt = () => {
    let disconnected = false;
    return {
      get disconnected() { return disconnected; },
      input: {},
      output: { connect() { throw new Error('boom'); } },
      disconnect() { disconnected = true; },
    };
  };
  try {
    const showAudio = new audioMod.XrShowAudio({
      file: new Blob([new Uint8Array(64)]),
      map: { title: 'Mock', bpm: 120, firstDownbeatMs: 0, durationMs: 120_000, timeline: demoShowMod.DEFAULT_DEMO_TIMELINE },
    });
    const ctx = contexts[0];
    const masterGain = ctx.nodes.find((n) => n.kind === 'gain');
    const analyser = ctx.nodes.find((n) => n.kind === 'analyser');

    // 1. Immediate failure path (ctx.state / ramp not steady state) invokes onResult(false) once and restores direct routing
    const immResults = [];
    const immBad = badExt();
    showAudio.attachOutputExtension(immBad, (ok) => immResults.push(ok));
    assert.deepEqual(immResults, [false]);
    assert.equal(immBad.disconnected, true);
    assert.equal(showAudio.hasOutputExtension(), false);
    assert.equal(analyser.connections[0].dest, masterGain);

    // Enter steady-state running audio so attachOutputExtension dips & defers
    showAudio.unlock();
    showAudio.attach();
    showAudio.tick(2.0);
    ctx.currentTime = 1.0;
    masterGain.gain.value = 1.0;

    // 2. Deferred timer failure restores direct routing, ramps gain back BEFORE invoking onResult(false) once (no throw!)
    const defResults = [];
    let rampedBeforeCallback = false;
    const defBad = badExt();
    showAudio.attachOutputExtension(defBad, (ok) => {
      rampedBeforeCallback = masterGain.gain.scheduled.at(-1)?.[1] === 1;
      defResults.push(ok);
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(defResults, [false]);
    assert.equal(rampedBeforeCallback, true);
    assert.equal(defBad.disconnected, true);
    assert.equal(showAudio.hasOutputExtension(), false);
    assert.equal(analyser.connections[0].dest, masterGain);
    assert.equal(masterGain.gain.scheduled.at(-1)[1], 1);

    // 3. Superseded pending extension does NOT invoke its stale callback
    ctx.currentTime += 1.0;
    const staleResults = [];
    const freshResults = [];
    const staleBad = badExt();
    const goodExt = { input: {}, output: { connect() {} }, disconnect() {} };
    showAudio.attachOutputExtension(staleBad, (ok) => staleResults.push(ok));
    assert.deepEqual(staleResults, []);
    showAudio.attachOutputExtension(goodExt, (ok) => freshResults.push(ok));
    assert.deepEqual(freshResults, []);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(staleResults, []);
    assert.deepEqual(freshResults, [true]);
    assert.equal(showAudio.hasOutputExtension(), true);

    // 4. Mute during pending extension flushes cleanly and reports failure via onResult(false)
    ctx.currentTime += 1.0;
    const flushResults = [];
    const flushBad = badExt();
    showAudio.attachOutputExtension(flushBad, (ok) => flushResults.push(ok));
    assert.deepEqual(flushResults, []);
    showAudio.toggleMute();
    assert.deepEqual(flushResults, [false]);
    assert.equal(showAudio.hasOutputExtension(), false);
    assert.equal(analyser.connections[0].dest, masterGain);

    // 5. Throwing onResult during flushPendingExtension is called only once (no double invocation)
    showAudio.toggleMute();
    ctx.currentTime += 1.0;
    const throwResults = [];
    const throwGood = { input: {}, output: { connect() {} }, disconnect() {} };
    showAudio.attachOutputExtension(throwGood, (ok) => {
      throwResults.push(ok);
      throw new Error('cb boom');
    });
    assert.deepEqual(throwResults, []);
    assert.throws(() => showAudio.toggleMute(), /cb boom/);
    assert.deepEqual(throwResults, [true]);

    // 6. Disposing while an extension is pending cancels it without invoking onResult
    showAudio.toggleMute();
    ctx.currentTime += 1.0;
    const disposedResults = [];
    const disposeExt = { input: {}, output: { connect() {} }, disconnect() {} };
    showAudio.attachOutputExtension(disposeExt, (ok) => disposedResults.push(ok));
    assert.deepEqual(disposedResults, []);
    showAudio.dispose();
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(disposedResults, []);
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
    globalThis.AudioContext = origAC;
    globalThis.Audio = origAudio;
  }
});

it('Sprint 195: CinemaLookInput preserves 2-finger pinch across pointer capture loss, 3->2 re-anchor, 2->1 inert finger, blur, HUD primary reset, and mixed mouse/touch', async () => {
  const lookMod = await server.ssrLoadModule('/src/xr/cinemaLookInput.ts');
  const origWin = globalThis.window;
  const winListeners = new Map();
  globalThis.window = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
  };
  try {
    const runScenario = (asyncCaptureLoss) => {
      const listeners = new Map();
      const captured = new Set();
      const pendingLoss = [];
      const fakeTarget = {
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
        setPointerCapture(id) { captured.add(id); },
        hasPointerCapture(id) { return captured.has(id); },
        releasePointerCapture(id) {
          if (!captured.delete(id)) return;
          const fire = () => emit('lostpointercapture', { pointerId: id, target: fakeTarget });
          if (asyncCaptureLoss) pendingLoss.push(fire);
          else fire();
        },
      };
      const emit = (type, event) => {
        for (const fn of listeners.get(type) ?? []) fn(event);
      };
      const flushLoss = () => {
        while (pendingLoss.length > 0) pendingLoss.shift()();
      };
      const stageEl = { closest: () => null };
      const hudEl = { closest: (sel) => (sel.includes('[data-xr-hud]') ? {} : null) };
      let active = true;
      let xrActive = false;
      let yaw = 0;
      let pitch = 0;
      let move = { x: 0, y: 0, z: 0 };
      const ctrl = new lookMod.CinemaLookInput({
        target: fakeTarget,
        isActive: () => active,
        isXrActive: () => xrActive,
        onLookChange: (y, p) => { yaw = y; pitch = p; },
        onMoveChange: (m) => { move = { ...m }; },
      });

      // 1. Touch 1 -> Touch 2 -> spread/contract moves smoothly even if lostpointercapture fires
      emit('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, pointerId: 1, clientX: 100, clientY: 200, target: stageEl });
      assert.equal(captured.has(1), true);
      emit('pointerdown', { pointerType: 'touch', isPrimary: false, button: 0, pointerId: 2, clientX: 200, clientY: 200, target: stageEl });
      assert.equal(ctrl.isDragging(), false);
      // Even a descendant or stray lostpointercapture must not erase activeTouches
      emit('lostpointercapture', { pointerType: 'touch', pointerId: 1, target: stageEl });
      emit('lostpointercapture', { pointerType: 'touch', pointerId: 1, target: fakeTarget });
      emit('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 260, clientY: 200, target: stageEl });
      assert.ok(move.z < -1.5, `spread pinch must dolly forward (negative z), got ${move.z}`);
      const zAfterSpread = move.z;
      emit('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 180, clientY: 200, target: stageEl });
      assert.ok(move.z > zAfterSpread, 'contracting pinch must dolly backward');

      // 2. 2 -> 1 finger lift leaves surviving finger inert (no look jump)
      const yawBeforeLift = yaw;
      const pitchBeforeLift = pitch;
      emit('pointerup', { pointerType: 'touch', pointerId: 2, clientX: 180, clientY: 200, target: stageEl });
      flushLoss();
      emit('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 300, clientY: 400, target: stageEl });
      assert.equal(yaw, yawBeforeLift);
      assert.equal(pitch, pitchBeforeLift);
      emit('pointerup', { pointerType: 'touch', pointerId: 1, clientX: 300, clientY: 400, target: stageEl });
      flushLoss();
      assert.equal(captured.has(1), false);

      // 3. 3 -> 2 finger lift re-anchors cleanly without lurching
      ctrl.reset();
      emit('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, pointerId: 10, clientX: 0, clientY: 0, target: stageEl });
      emit('pointerdown', { pointerType: 'touch', isPrimary: false, button: 0, pointerId: 11, clientX: 100, clientY: 0, target: stageEl });
      emit('pointerdown', { pointerType: 'touch', isPrimary: false, button: 0, pointerId: 12, clientX: 500, clientY: 0, target: stageEl });
      emit('pointercancel', { pointerType: 'touch', pointerId: 10, clientX: 0, clientY: 0, target: stageEl });
      flushLoss();
      const zAfter3to2 = move.z;
      // Touch 11 and 12 are now 400 px apart; moving by 0 px must NOT lurch using old 100 px baseline
      emit('pointermove', { pointerType: 'touch', pointerId: 11, clientX: 100, clientY: 0, target: stageEl });
      assert.equal(move.z, zAfter3to2, '3->2 re-anchor must not jump');
      emit('pointermove', { pointerType: 'touch', pointerId: 12, clientX: 540, clientY: 0, target: stageEl });
      assert.ok(move.z < zAfter3to2, 'pinch continues smoothly after 3->2');

      // 4. isAllowed() flipping false mid-pinch clears gesture state so resume does not jump
      xrActive = true;
      const zBeforeXr = move.z;
      emit('pointermove', { pointerType: 'touch', pointerId: 12, clientX: 700, clientY: 0, target: stageEl });
      assert.equal(move.z, zBeforeXr);
      xrActive = false;
      emit('pointermove', { pointerType: 'touch', pointerId: 12, clientX: 720, clientY: 0, target: stageEl });
      assert.equal(move.z, zBeforeXr, 'resume after XR disable requires fresh pointerdown');

      // 5. Mouse drag cancelled by 2-finger touch, and mouse ignored while touch active
      emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 20, clientX: 50, clientY: 50, target: stageEl });
      assert.equal(ctrl.isDragging(), true);
      assert.equal(captured.has(20), true);
      emit('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, pointerId: 21, clientX: 100, clientY: 100, target: stageEl });
      emit('pointerdown', { pointerType: 'touch', isPrimary: false, button: 0, pointerId: 22, clientX: 200, clientY: 100, target: stageEl });
      flushLoss();
      assert.equal(ctrl.isDragging(), false);
      assert.equal(captured.has(20), false);
      emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 23, clientX: 10, clientY: 10, target: stageEl });
      assert.equal(ctrl.isDragging(), false, 'mouse drag ignored while touch is active');

      // 6. Primary touch landing on HUD still clears stale touch state so mouse works again
      emit('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, pointerId: 30, clientX: 10, clientY: 10, target: hudEl });
      flushLoss();
      emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 31, clientX: 10, clientY: 10, target: stageEl });
      assert.equal(ctrl.isDragging(), true, 'stale touches cleared by primary touch on HUD');

      // 7. Window blur releases active drag and clears touches
      for (const fn of winListeners.get('blur') ?? []) fn();
      flushLoss();
      assert.equal(ctrl.isDragging(), false);
      assert.equal(captured.has(31), false);

      ctrl.dispose();
    };
    runScenario(false);
    runScenario(true);
  } finally {
    globalThis.window = origWin;
  }
});
