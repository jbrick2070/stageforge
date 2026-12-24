import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

let server;
let sbsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  sbsMod = await server.ssrLoadModule('/src/xr/sbsStereoView.ts');
});

after(async () => {
  await server?.close();
});

function createMockWebGLRenderer(options = {}) {
  let pixelRatio = options.pixelRatio ?? 2;
  let width = options.width ?? 1280;
  let height = options.height ?? 900;
  let renderTarget = options.renderTarget ?? { id: 'saved-rt' };
  const viewport = new THREE.Vector4(10, 20, 640, 480);
  const scissor = new THREE.Vector4(5, 6, 320, 240);
  let scissorTest = false;
  const viewportsRendered = [];
  const scissorsRendered = [];
  const camerasRendered = [];
  const clears = [];
  let renderIndex = 0;

  const renderer = {
    autoClear: true,
    xr: { enabled: true, isPresenting: false },
    info: {
      autoReset: true,
      render: { calls: 0, triangles: 0 },
      reset: () => {
        renderer.info.render.calls = 0;
        renderer.info.render.triangles = 0;
      },
    },
    getPixelRatio: () => pixelRatio,
    setPixelRatio: (v) => { pixelRatio = v; },
    getSize: (out) => out.set(width, height),
    setSize: (w, h) => {
      width = w;
      height = h;
      viewport.set(0, 0, w, h);
    },
    getRenderTarget: () => renderTarget,
    setRenderTarget: (rt) => { renderTarget = rt; },
    getViewport: (out) => out.copy(viewport),
    setViewport: (x, y, w, h) => {
      if (x instanceof THREE.Vector4) viewport.copy(x);
      else viewport.set(x, y, w, h);
    },
    getScissor: (out) => out.copy(scissor),
    setScissor: (x, y, w, h) => {
      if (x instanceof THREE.Vector4) scissor.copy(x);
      else scissor.set(x, y, w, h);
    },
    getScissorTest: () => scissorTest,
    setScissorTest: (v) => { scissorTest = Boolean(v); },
    clear: (c, d, s) => {
      clears.push({ viewport: viewport.clone(), scissor: scissor.clone(), scissorTest, c, d, s });
    },
    render: (_scene, camera) => {
      const idx = renderIndex++;
      viewportsRendered.push(viewport.clone());
      scissorsRendered.push(scissor.clone());
      camerasRendered.push({
        aspect: camera.aspect,
        focus: camera.focus,
        mask: camera.layers.mask,
        proj0: camera.projectionMatrix.elements[0],
        proj8: camera.projectionMatrix.elements[8],
        posX: camera.matrixWorld.elements[12],
      });
      if (options.throwOnRenderIndex === idx) {
        throw new Error('simulated WebGL eye render failure');
      }
      const perEye = options.perEyeCounts?.[idx] ?? { calls: 110 + idx * 7, triangles: 250_000 + idx * 12_345 };
      renderer.info.render.calls += perEye.calls;
      renderer.info.render.triangles += perEye.triangles;
    },
    _log: { viewportsRendered, scissorsRendered, camerasRendered, clears },
    _state: () => ({
      pixelRatio, width, height, renderTarget,
      viewport: viewport.clone(), scissor: scissor.clone(), scissorTest,
      autoClear: renderer.autoClear, autoReset: renderer.info.autoReset, xrEnabled: renderer.xr.enabled,
    }),
  };
  return renderer;
}

describe('B4 Commit 6: Lazy SbsStereoView direct stereo rendering', () => {
  it('enforces Full (3840x1080) & Half (1920x1080) viewports, optical 16:9 aspect in both modes, IPD/focus bounds, layer 31 exclusion, and actual per-eye counters', () => {
    const view = new sbsMod.SbsStereoView('off');
    assert.equal(view.getMode(), 'off');
    assert.equal(view.getIpd(), 0.063);
    assert.equal(view.setIpd(0.01), 0.055, 'IPD clamped at lower bound 0.055 m');
    assert.equal(view.setIpd(0.20), 0.072, 'IPD clamped at upper bound 0.072 m');
    assert.equal(view.setIpd(Number.NaN), 0.063, 'NaN IPD falls back to 0.063 m');
    assert.equal(view.setIpd(0.065), 0.065);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 4 / 3, 0.18, 250);
    camera.position.set(0, 1.6, 20);
    camera.lookAt(0, 2.5, 0);
    camera.updateMatrixWorld(true);
    camera.layers.enable(0);
    camera.layers.enable(4);
    camera.layers.enable(31); // Hidden batch layer MUST be excluded on both stereo eyes!
    const origMask = camera.layers.mask;
    const origProj = camera.projectionMatrix.clone();
    const origFocus = camera.focus;

    for (const [mode, expW, expEyeW] of [['full', 3840, 1920], ['half', 1920, 960]]) {
      const renderer = createMockWebGLRenderer({
        perEyeCounts: [
          { calls: 121, triangles: 310_000 },
          { calls: 128, triangles: 318_500 },
        ],
      });
      view.setMode(mode, renderer);
      const stats = view.renderPair(renderer, scene, camera, { x: 0, y: 2.5, z: 0 });

      assert.equal(stats.mode, mode);
      assert.equal(stats.width, expW);
      assert.equal(stats.height, 1080);
      assert.equal(stats.eyeWidth, expEyeW);
      assert.equal(stats.eyeHeight, 1080);
      assert.equal(stats.opticalAspect, 16 / 9, `${mode}: optical aspect locked to 16:9`);
      assert.equal(stats.pixelRatio, 1);
      assert.ok(stats.focusM >= 2 && stats.focusM <= 60, `${mode}: convergence focus bounded [2, 60] m`);
      assert.ok(Math.abs(stats.focusM - Math.hypot(20, 0.9)) < 0.1, `${mode}: positive forward-projected stage distance`);

      // Actual per-eye counter increments (asymmetric left/right verified exact, never /2).
      assert.equal(stats.leftCalls, 121);
      assert.equal(stats.rightCalls, 128);
      assert.equal(stats.leftTriangles, 310_000);
      assert.equal(stats.rightTriangles, 318_500);
      assert.equal(stats.totalCalls, 249);
      assert.equal(stats.totalTriangles, 628_500);
      assert.equal(stats.withinBudget, true, `${mode}: in-budget counts enforce SBS_MAX_CALLS_PER_VIEW / SBS_MAX_TRIS_PER_VIEW`);

      // Exact L/R viewports & scissors.
      assert.deepEqual(renderer._log.viewportsRendered[0].toArray(), [0, 0, expEyeW, 1080]);
      assert.deepEqual(renderer._log.viewportsRendered[1].toArray(), [expEyeW, 0, expEyeW, 1080]);
      assert.deepEqual(renderer._log.scissorsRendered[0].toArray(), [0, 0, expEyeW, 1080]);
      assert.deepEqual(renderer._log.scissorsRendered[1].toArray(), [expEyeW, 0, expEyeW, 1080]);

      // Optical 16:9 projection + opposite horizontal eye separation & frustum shift + layer 31 excluded.
      const camL = renderer._log.camerasRendered[0];
      const camR = renderer._log.camerasRendered[1];
      assert.equal(camL.aspect, 16 / 9);
      assert.equal(camR.aspect, 16 / 9);
      assert.ok(camL.posX < 0 && camR.posX > 0, 'left and right cameras separate horizontally by IPD');
      assert.ok(Math.abs((camR.posX - camL.posX) - 0.065) < 1e-5, 'eye separation matches configured IPD');
      assert.ok(camL.proj8 > 0 && camR.proj8 < 0, 'off-axis stereo frustum asymmetry opposes across eyes');
      const expectedMask = origMask & ~(1 << 31);
      assert.equal(camL.mask, expectedMask, 'left eye copies centre mask and excludes layer 31');
      assert.equal(camR.mask, expectedMask, 'right eye copies centre mask and excludes layer 31');

      // Camera & renderer per-frame state restored cleanly in finally.
      assert.equal(camera.aspect, 4 / 3);
      assert.equal(camera.focus, origFocus);
      assert.deepEqual(camera.projectionMatrix.elements, origProj.elements);
      const st = renderer._state();
      assert.equal(st.renderTarget?.id, 'saved-rt');
      assert.deepEqual(st.viewport.toArray(), [10, 20, 640, 480]);
      assert.deepEqual(st.scissor.toArray(), [5, 6, 320, 240]);
      assert.equal(st.scissorTest, false);
      assert.equal(st.autoClear, true);
      assert.equal(st.autoReset, true);
      assert.equal(st.xrEnabled, true);

      // Turning SBS off restores original pixelRatio and size cleanly.
      view.setMode('off', renderer);
      const afterOff = renderer._state();
      assert.equal(afterOff.pixelRatio, 2);
      assert.equal(afterOff.width, 1280);
      assert.equal(afterOff.height, 900);
    }

    // Convergence focus clamps far target (>60m -> 60m), near target (<2m -> 2m), facing-away fallback, and parented camera world position.
    assert.equal(sbsMod.computeSbsConvergenceFocus(camera, { x: 0, y: 2.5, z: -200 }), 60);
    assert.equal(sbsMod.computeSbsConvergenceFocus(camera, { x: 0, y: 1.6, z: 19.5 }), 2);
    assert.equal(sbsMod.computeSbsConvergenceFocus(camera, { x: 0, y: 1.6, z: 40 }), 10, 'facing away uses bounded camera.focus (default 10)');
    const rigParent = new THREE.Group();
    rigParent.position.set(0, 0, 25);
    const parentedCam = new THREE.PerspectiveCamera(60, 16 / 9, 0.18, 250);
    parentedCam.position.set(0, 1.6, 0);
    rigParent.add(parentedCam);
    rigParent.updateMatrixWorld(true);
    assert.ok(Math.abs(sbsMod.computeSbsConvergenceFocus(parentedCam, { x: 0, y: 1.6, z: 0 }) - 25) < 1e-4, 'parented camera uses world matrix translation');

    // Over-budget per-eye counts flip withinBudget to false.
    const overRenderer = createMockWebGLRenderer({
      perEyeCounts: [{ calls: 170, triangles: 200_000 }, { calls: 120, triangles: 200_000 }],
    });
    view.setMode('full', overRenderer);
    assert.equal(view.renderPair(overRenderer, scene, camera, { x: 0, y: 2.5, z: 0 }).withinBudget, false);
    view.setMode('off', overRenderer);
  });

  it('restores every renderer & camera field inside finally when an eye render throws, and handles single-tick clearPair blackouts', () => {
    const view = new sbsMod.SbsStereoView('off');
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1.5, 0.18, 250);
    camera.position.set(0, 1.6, 18);
    camera.focus = 14;
    camera.updateProjectionMatrix();
    const savedProj = camera.projectionMatrix.clone();

    // Exception during right-eye render MUST restore size, pixelRatio, viewport, scissor, target, autoClear, xr, camera.
    const failingRenderer = createMockWebGLRenderer({ throwOnRenderIndex: 1 });
    view.setMode('full', failingRenderer);
    assert.throws(
      () => view.renderPair(failingRenderer, scene, camera, { x: 0, y: 2, z: 0 }),
      /simulated WebGL eye render failure/,
    );
    const recovered = failingRenderer._state();
    assert.equal(recovered.pixelRatio, 2, 'pixelRatio restored on exception');
    assert.equal(recovered.width, 1280, 'width restored on exception');
    assert.equal(recovered.height, 900, 'height restored on exception');
    assert.equal(recovered.renderTarget?.id, 'saved-rt', 'renderTarget restored on exception');
    assert.deepEqual(recovered.viewport.toArray(), [10, 20, 640, 480], 'viewport restored on exception');
    assert.deepEqual(recovered.scissor.toArray(), [5, 6, 320, 240], 'scissor restored on exception');
    assert.equal(recovered.scissorTest, false, 'scissorTest restored on exception');
    assert.equal(recovered.autoClear, true, 'autoClear restored on exception');
    assert.equal(recovered.autoReset, true, 'autoReset restored on exception');
    assert.equal(recovered.xrEnabled, true, 'xr.enabled restored on exception');
    assert.equal(camera.aspect, 1.5, 'camera.aspect restored on exception');
    assert.equal(camera.focus, 14, 'camera.focus restored on exception');
    assert.deepEqual(camera.projectionMatrix.elements, savedProj.elements, 'camera projectionMatrix restored on exception');

    // Clear-only blackout frame clears BOTH halves cleanly with 0 draw calls and 0 triangles.
    const blackoutRenderer = createMockWebGLRenderer();
    view.setMode('half', blackoutRenderer);
    const clearStats = view.clearPair(blackoutRenderer);
    assert.equal(clearStats.leftCalls, 0);
    assert.equal(clearStats.rightCalls, 0);
    assert.equal(clearStats.leftTriangles, 0);
    assert.equal(clearStats.rightTriangles, 0);
    assert.equal(clearStats.clearFrames, 1);
    assert.equal(blackoutRenderer._log.clears.length, 2, 'clears both left and right halves');
    assert.deepEqual(blackoutRenderer._log.clears[0].viewport.toArray(), [0, 0, 960, 1080]);
    assert.deepEqual(blackoutRenderer._log.clears[1].viewport.toArray(), [960, 0, 960, 1080]);
    assert.equal(blackoutRenderer._state().scissorTest, false, 'clearPair restores scissorTest');
  });

  it('StageEngine.runControlTick runs exactly one simulation/control tick and zero composer passes per SBS stereo pair (including clear-only blackout)', async () => {
    const engineMod = await server.ssrLoadModule('/src/engine/StageEngine.ts');
    const renderer = createMockWebGLRenderer();
    const sbsView = new sbsMod.SbsStereoView('off');
    sbsView.setMode('full', renderer);

    let updateCalls = 0;
    let dmxCalls = 0;
    let renderedCallbacks = 0;
    let composerCalls = 0;
    let shouldRender = true;
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.18, 250);
    camera.position.set(0, 1.6, 18);

    const mockEngine = {
      disposed: false,
      standby: false,
      isContextLost: () => false,
      lastFrameTime: 1000,
      elapsed: 0,
      fpsAccum: 0,
      frameCounter: 0,
      currentFps: 60,
      profiler: null,
      profilerUseGpu: false,
      audioGetter: () => ({ playing: true, beat: false }),
      renderer,
      deferredSceneTime: 0,
      pendingPreviewBeat: null,
      updateScene: () => { updateCalls++; return shouldRender; },
      controlLoopSeq: 0,
      lastControlTickMs: 0,
      pushDmxFrame: () => { dmxCalls++; },
      scene: new THREE.Scene(),
      camera,
      currentRig: { stageHeight: 1.5 },
      sbsStereoView: sbsView,
      sbsStageTarget: { x: 0, y: 2.7, z: 0 },
      renderViewport: () => { composerCalls++; },
      clearStage: () => {},
      loadDeckDetail: () => Promise.resolve(),
      onFrameRendered: () => { renderedCallbacks++; },
      telemetryAccum: 0,
      onFrameTelemetry: undefined,
    };

    // Normal lit SBS frame: 1 updateScene, 1 DMX push, 1 onFrameRendered, 0 composer, 2 direct eye renders.
    engineMod.StageEngine.prototype.runControlTick.call(mockEngine, 1016.67, 'draw', 'sbs');
    assert.equal(updateCalls, 1, 'exactly one simulation tick per SBS stereo pair');
    assert.equal(dmxCalls, 1, 'exactly one DMX tick per SBS stereo pair');
    assert.equal(mockEngine.controlLoopSeq, 1, 'controlLoopSeq increments once per pair');
    assert.equal(renderedCallbacks, 1, 'onFrameRendered fires once per pair');
    assert.equal(composerCalls, 0, 'EffectComposer is NEVER called in SBS mode');
    assert.equal(sbsView.getStats().frames, 1);

    // Clear-only blackout frame: still 1 tick, 1 onFrameRendered, 0 draws, both halves cleared.
    shouldRender = false;
    engineMod.StageEngine.prototype.runControlTick.call(mockEngine, 1033.33, 'draw', 'sbs');
    assert.equal(updateCalls, 2);
    assert.equal(mockEngine.controlLoopSeq, 2);
    assert.equal(renderedCallbacks, 2);
    assert.equal(composerCalls, 0);
    assert.equal(sbsView.getStats().clearFrames, 1);
    assert.equal(sbsView.getStats().totalCalls, 0);
  });
});
