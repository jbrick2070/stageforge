import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server;
let FramePacing;
let StageEngine;
let FrameProfilerSession;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    logLevel: 'error',
  });
  ({ FramePacing } = await server.ssrLoadModule('/src/engine/framePacing.ts'));
  ({ StageEngine } = await server.ssrLoadModule('/src/engine/StageEngine.ts'));
  ({ FrameProfilerSession } = await server.ssrLoadModule('/src/engine/renderProbe.ts'));
});

after(async () => { await server?.close(); });

function display(tier = 'low') {
  const controller = new FramePacing();
  let now = 0;
  const step = (interval, cpu = 5, bypass) => {
    now += interval;
    const draw = controller.beginFrame(now, tier, bypass);
    controller.endFrame(cpu, draw);
    return draw;
  };
  const run = (count, interval, cpu) =>
    Array.from({ length: count }, (_, i) => step(typeof interval === 'function' ? interval(i) : interval, cpu));
  return { controller, step, run };
}

test('a steady 60 Hz display draws every frame', () => {
  const { controller, run } = display();
  assert.ok(run(600, 1000 / 60).every(Boolean));
  assert.deepEqual(controller.diagnostics, { pacing: 'full', pacingReason: null, pacingSwitchedAtMs: null });
});

test('a slow median switches only after a complete window', () => {
  const { controller, step, run } = display();
  assert.ok(run(120, 25).every(Boolean));
  assert.equal(controller.diagnostics.pacing, 'full');
  assert.equal(step(25), true);
  assert.deepEqual(controller.diagnostics, {
    pacing: 'steady30', pacingReason: 'slow-display', pacingSwitchedAtMs: 3025,
  });
});

test('paced draws target 30 Hz on 60, 90 and 120 Hz displays', () => {
  for (const hz of [60, 90, 120]) {
    const { run } = display();
    run(121, 25);
    run(hz, 1000 / hz, 1);
    const draws = run(2 * hz, 1000 / hz, 1);
    assert.equal(draws.filter(Boolean).length, 60, `${hz} Hz`);
    const firstDraw = draws.indexOf(true);
    for (let i = firstDraw; i < draws.length; i++) {
      assert.equal(draws[i], (i - firstDraw) % (hz / 30) === 0, `${hz} Hz at callback ${i}`);
    }
  }
});

test('paced draws use every callback on an already thermally capped display', () => {
  for (const interval of [1000 / 30, 40, 50]) {
    const { controller, run } = display();
    assert.ok(run(150, interval).every(Boolean), `${interval} ms`);
    assert.equal(controller.diagnostics.pacing, 'steady30');
  }
});

test('the first callback after a suspension immediately following downshift draws', () => {
  const { controller, step, run } = display();
  run(121, 25);
  assert.equal(controller.diagnostics.pacing, 'steady30');
  assert.equal(step(5000), true);
  assert.equal(step(16.67), false);
});

test('irregular frames trigger pacing even with a fast median', () => {
  const { controller, run } = display();
  run(180, (i) => i % 10 === 0 ? 55 : 16.67);
  assert.equal(controller.diagnostics.pacingReason, 'uneven-display');
});

test('recovery needs a continuous 20 seconds with headroom and short draw intervals', () => {
  const { controller, step, run } = display();
  run(121, 25);
  run(1200, 1000 / 60, 7); // The two callbacks together exceed 13.2 ms.
  assert.equal(controller.diagnostics.pacing, 'steady30');
  run(600, 1000 / 60);
  step(50);
  run(1190, 1000 / 60);
  assert.equal(controller.diagnostics.pacing, 'steady30');
  run(20, 1000 / 60);
  assert.equal(controller.diagnostics.pacing, 'full');
  assert.equal(controller.diagnostics.pacingReason, 'headroom');
});

test('recovery rejects individual hitches at 60, 90 and 120 Hz', () => {
  for (const [hz, hitch, remainder] of [[60, 32, 8], [90, 19, 14], [120, 18, 15]]) {
    const { controller, run, step } = display();
    run(hz * 4, i => i % 10 === 0 ? 60 : 1000 / hz, 1);
    assert.equal(controller.diagnostics.pacing, 'steady30');
    for (let i = 0; i < 30; i++) {
      run(hz, 1000 / hz, 1);
      step(hitch, 1);
      step(remainder, 1);
    }
    assert.equal(controller.diagnostics.pacing, 'steady30', `${hz} Hz`);
  }
});

test('a failed full-rate trial stays paced through repeated recovery windows at the same headroom', () => {
  const { controller, run } = display();
  run(150, i => i % 2 ? 20.8 : 19.8);
  run(1250, 1000 / 60);
  const recovered = controller.diagnostics;
  assert.equal(recovered.pacing, 'full');
  run(950, i => i % 2 ? 20.8 : 19.8);
  assert.deepEqual(controller.diagnostics, recovered);
  run(100, i => i % 2 ? 20.8 : 19.8);
  const relapsed = controller.diagnostics;
  assert.equal(relapsed.pacing, 'steady30');
  assert.ok(relapsed.pacingSwitchedAtMs - recovered.pacingSwitchedAtMs >= 20_000);
  run(4000, 1000 / 60);
  assert.deepEqual(controller.diagnostics, relapsed);
  run(1250, 1000 / 60, 3);
  assert.equal(controller.diagnostics.pacingReason, 'headroom');
});

test('an ineligible preview immediately draws at full rate and drops its samples', () => {
  for (const bypass of ['always-full-rate', 'recording', 'replay', 'preflight', 'physical-output', 'inactive']) {
    const { controller, step, run } = display();
    run(121, 25);
    assert.equal(step(25, 5, bypass), true);
    assert.equal(controller.diagnostics.pacingReason, bypass);
    assert.ok(run(120, 25).every(Boolean));
  }
  for (const tier of ['medium', 'high']) {
    assert.ok(display(tier).run(1000, 40).every(Boolean));
  }
});

test('a suspended display never counts a gap as headroom or a dropped frame', () => {
  const { controller, step, run } = display();
  run(70, 25);
  step(5000);
  run(70, 25);
  assert.equal(controller.diagnostics.pacing, 'full');
  run(51, 25);
  run(600, 1000 / 60);
  step(15_000);
  assert.equal(controller.diagnostics.pacing, 'steady30');
});

function preview(t) {
  let time = 0;
  let clock = 0;
  let animate;
  let beat = false;
  const sceneFrames = [];
  const renders = [];
  const audioDeltas = [];
  t.mock.method(performance, 'now', () => clock);
  for (const [name, value] of Object.entries({
    document: { hidden: false },
    requestAnimationFrame: callback => { animate = callback; return 1; },
    cancelAnimationFrame: () => { animate = undefined; },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    framePacing: new FramePacing(),
    renderTier: 'low',
    renderSettings: { phoneFrameRate: 'auto' },
    rafId: null,
    lastFrameTime: 0,
    elapsed: 0,
    deferredSceneTime: 0,
    pendingPreviewBeat: null,
    frameCounter: 0,
    fpsAccum: 0,
    currentFps: 60,
    telemetryAccum: 0,
    controlLoopSeq: 0,
    renderer: { info: { reset() {}, render: { calls: 1, triangles: 9 } } },
    composer: { render() { clock += 1; renders.push(time); } },
    particles: { getStats: () => ({ uploadBytes: 0 }) },
    ledWallMats: [],
    audioGetter(dt) {
      clock += 2;
      audioDeltas.push(dt);
      return { playing: true, source: 'file', trackName: 'Test track', beat };
    },
    updateScene(dt, audio, audioDt) {
      clock += 3;
      sceneFrames.push({ dt, beat: audio.beat, audioDt });
      return !this.isViewportInStandby();
    },
    clearStage() {},
    bindScreenTexture() {},
    syncScreenPlayback() {},
  });
  engine.startLoop();
  const step = (interval, hasBeat = false) => {
    time += interval;
    clock = time;
    beat = hasBeat;
    animate(time);
  };
  const run = (count, interval) => {
    for (let i = 0; i < count; i++) step(interval);
  };
  const elapseWithoutRaf = interval => {
    time += interval;
    clock = time;
  };
  const spendCpu = ms => { clock += ms; };
  return { engine, step, run, renders, sceneFrames, audioDeltas, elapseWithoutRaf, spendCpu };
}

test('paced skips advance audio and controls and deliver one beat to the next visual update', t => {
  const { engine, step, run, renders, sceneFrames, audioDeltas } = preview(t);
  run(121, 25);
  assert.equal(engine.framePacing.diagnostics.pacing, 'steady30');
  const controlTicks = engine.controlLoopSeq;
  const draws = renders.length;
  const updates = sceneFrames.length;
  const cadence = 1000 / 60;
  step(cadence, true);
  assert.equal(engine.controlLoopSeq, controlTicks + 1);
  assert.ok(Math.abs(audioDeltas.at(-1) - 1 / 60) < 1e-9);
  assert.equal(sceneFrames.length, updates);
  assert.equal(renders.length, draws);
  step(cadence);
  assert.equal(renders.length, draws + 1);
  assert.equal(sceneFrames.at(-1).beat, true);
  assert.ok(Math.abs(sceneFrames.at(-1).dt - 1 / 30) < 1e-9);
  assert.equal(sceneFrames.at(-1).audioDt, sceneFrames.at(-1).dt);
  run(2, cadence);
  assert.equal(sceneFrames.at(-1).beat, false);
  assert.equal(renders.length, draws + 2);
});

test('frame profiling includes the same skipped control work as the pacing budget', async t => {
  const { engine, run, spendCpu } = preview(t);
  run(121, 25);
  engine.onFrameRendered = () => spendCpu(4);
  const profile = new FrameProfilerSession(0, 1);
  engine.profiler = profile;
  run(2, 1000 / 60);
  const report = await profile.promise;
  assert.equal(report.recordedFrames, 1);
  assert.equal(report.cpuTotalMs.mean, 12); // Two audio ticks, one draw, and its frame callback.
  assert.equal(report.meanCalls, 1);
});

test('the first settled seek frame draws immediately and pacing continues from that draw', t => {
  const { engine, step, run, renders } = preview(t);
  run(121, 25);
  const before = engine.framePacing.diagnostics;
  assert.equal(before.pacing, 'steady30');
  const draws = renders.length;
  const cadence = 1000 / 60;
  let settled = false;
  engine.requestPreviewSeekDraw(() => settled);
  step(cadence);
  assert.equal(renders.length, draws);
  step(cadence);
  assert.equal(renders.length, draws + 1);
  settled = true;
  step(cadence);
  assert.equal(renders.length, draws + 2);
  step(cadence);
  assert.equal(renders.length, draws + 2);
  step(cadence);
  assert.equal(renders.length, draws + 3);
  assert.deepEqual(engine.framePacing.diagnostics, before);
});

test('desktop frame profiling ends before frame notification and UI telemetry', async t => {
  const { engine, step, spendCpu } = preview(t);
  engine.renderTier = 'high';
  engine.telemetryAccum = 0.05;
  const profile = new FrameProfilerSession(0, 1);
  engine.profiler = profile;
  const callbacks = [];
  engine.onFrameRendered = () => { callbacks.push('frame'); spendCpu(4); };
  engine.onFrameTelemetry = () => { callbacks.push('telemetry'); spendCpu(9); };
  step(1000 / 60);
  const report = await profile.promise;
  assert.deepEqual(callbacks, ['frame', 'telemetry']);
  assert.equal(report.cpuTotalMs.mean, 6); // Audio, scene update, and render submission.
  assert.equal(report.meanCalls, 1);
});

test('a live video wall enables pacing while the desk is still in standby', t => {
  const { engine, run, renders } = preview(t);
  engine.standby = true;
  run(130, 25);
  assert.equal(engine.framePacing.diagnostics.pacing, 'full');
  assert.equal(renders.length, 0);
  engine.replaceLiveScreen({});
  assert.equal(engine.standby, true);
  run(121, 25);
  assert.ok(renders.length > 0);
  assert.equal(engine.framePacing.diagnostics.pacing, 'steady30');
});

test('background output-only ticks stay out of the preview FPS sample', t => {
  const { engine, step, run, renders, elapseWithoutRaf } = preview(t);
  let fallbackTick;
  t.mock.method(globalThis, 'setInterval', callback => { fallbackTick = callback; return 1; });
  t.mock.method(globalThis, 'clearInterval', () => {});
  run(28, 1000 / 60);
  const draws = renders.length;
  // Install an inert listener on the test instance to exercise the fallback timer without output.
  engine.dmxFrameListener = () => {};
  engine.pushDmxFrame = () => {};
  engine.startControlFallbackTimer();
  for (let i = 0; i < 300; i++) {
    elapseWithoutRaf(33);
    fallbackTick();
  }
  assert.equal(renders.length, draws);
  step(1000 / 60);
  assert.equal(engine.currentFps, 60);
  assert.equal(engine.frameCounter, 1);
});

test('simulated WebGL loss immediately resets pacing like real context loss', t => {
  const { engine, run } = preview(t);
  run(121, 25);
  assert.equal(engine.framePacing.diagnostics.pacing, 'steady30');
  engine.simulateContextLossForTest(true);
  assert.deepEqual(engine.framePacing.diagnostics, {
    pacing: 'full', pacingReason: 'inactive', pacingSwitchedAtMs: performance.now(),
  });
});
