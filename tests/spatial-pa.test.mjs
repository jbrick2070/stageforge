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
  it('generates bounded deterministic stereo Float32 IRs (<= 76,800 frames, <= 614,400 B, RT60 <= 1.6s in XR, 20ms taper)', () => {
    const a1 = spatialMod.generateDeterministicRoomIr(48_000, 'arena', true);
    const a2 = spatialMod.generateDeterministicRoomIr(48_000, 'arena', true);
    assert.deepEqual(a1.left, a2.left, 'IR must be bit-identical across seeded calls');
    assert.deepEqual(a1.right, a2.right);
    assert.equal(a1.frames, 76_800);
    assert.equal(a1.byteLength, 614_400);
    assert.equal(a1.rt60Seconds, 1.6);
    assert.equal(a1.left[a1.frames - 1], 0, 'final 20 ms taper must end at exact 0');
    assert.equal(a1.right[a1.frames - 1], 0);

    // High sample rate (96 kHz) still strictly respects 76,800 frame / 614,400 B cap!
    const hiSr = spatialMod.generateDeterministicRoomIr(96_000, 'arena', true);
    assert.ok(hiSr.frames <= 76_800);
    assert.ok(hiSr.byteLength <= 614_400);

    // Club 0.8s, Theatre 1.4s
    assert.equal(spatialMod.resolveVenueRt60('club', true), 0.8);
    assert.equal(spatialMod.resolveVenueRt60('theatre', true), 1.4);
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

          // Crowd bed strictly capped <= -14 dB (~0.19953).
          graph.setCrowdBedEnabled(true, 1.0);
          assert.ok(graph.getStats().crowdBedGain <= spatialMod.SPATIAL_PA_CROWD_BED_MAX_GAIN + 1e-6);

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

    // Reset returns to (0, 0).
    controller.reset();
    assert.equal(lastYaw, 0);
    assert.equal(lastPitch, 0);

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
