import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
after(async () => { await compiler.close(); });

const THREE = await import('three');
const {
  AvSideScreenCamera,
  SIDE_CAM_ACTS,
  SIDE_CAM_MAX_PIXELS,
  SIDE_CAM_MIN_DWELL_MS,
  SIDE_CAM_THROTTLE_MS,
  sideCameraBurst,
  sideCameraShots,
  sideCameraSize,
} = await compiler.ssrLoadModule('/src/engine/avCameraPip.ts');
const { DETROIT_CONCERT_ACTS } = await compiler.ssrLoadModule('/src/data/concertSetlist.ts');
const { getDemoPosition } = await compiler.ssrLoadModule('/src/data/demoShow.ts');
const { LED_MODE_INDEX } = await compiler.ssrLoadModule('/src/engine/ledModes.ts');

function posFor(act, bar) {
  return { ...getDemoPosition(bar * 16 + 2, act.sections), lightingProfileId: act.id };
}

function createMockRenderer(onDraw) {
  let renderTarget = null;
  const viewport = new THREE.Vector4(0, 0, 1280, 720);
  const scissor = new THREE.Vector4(0, 0, 1280, 720);
  let scissorTest = false;
  const clearColor = new THREE.Color(0x112233);
  let clearAlpha = 0.75;
  const stats = { renders: 0, clears: 0, cameras: [], drawnInto: [] };
  const renderer = {
    autoClear: true,
    toneMapping: THREE.ACESFilmicToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    shadowMap: { autoUpdate: true },
    info: { autoReset: true, render: { frame: 100, calls: 42, triangles: 12345, points: 7, lines: 9 } },
    getRenderTarget: () => renderTarget,
    setRenderTarget: (rt) => { renderTarget = rt; },
    getViewport: (out) => out.copy(viewport),
    setViewport: (x, y, w, h) => { if (x instanceof THREE.Vector4) viewport.copy(x); else viewport.set(x, y, w, h); },
    getScissor: (out) => out.copy(scissor),
    setScissor: (x, y, w, h) => { if (x instanceof THREE.Vector4) scissor.copy(x); else scissor.set(x, y, w, h); },
    getScissorTest: () => scissorTest,
    setScissorTest: (v) => { scissorTest = v; },
    getClearColor: (out) => out.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor: (c, a = 1) => { clearColor.set(c); clearAlpha = a; },
    clear: () => { stats.clears++; },
    render: (_scene, cam) => {
      stats.renders++;
      stats.cameras.push(cam.clone());
      stats.drawnInto.push(renderTarget);
      renderer.info.render.frame += 1;
      renderer.info.render.calls += 25;
      onDraw?.();
    },
    stats,
  };
  return renderer;
}

function makeWing(aspect = 0.625) {
  return {
    uniforms: {
      uAspect: { value: aspect },
      uCustomTex: { value: 'missing' },
      uHasCustom: { value: 0 },
      uCustomTexDecode: { value: 0 },
      uMode: { value: LED_MODE_INDEX.plasma },
      uBrightness: { value: 0.8 },
    },
  };
}

test('sideCameraSize fits the screen shape inside the pixel and side limits', () => {
  assert.deepEqual(sideCameraSize(1), { width: 240, height: 240 });
  assert.deepEqual(sideCameraSize(0.625), { width: 188, height: 300 });
  for (const aspect of [0.2, 0.4, 0.625, 1, 1.78, 3, 8, NaN, -1]) {
    const { width, height } = sideCameraSize(aspect);
    assert.ok(width % 2 === 0 && height % 2 === 0);
    assert.ok(width >= 64 && width <= 320 && height >= 64 && height <= 320, `${aspect}: ${width}x${height}`);
    assert.ok(width * height <= SIDE_CAM_MAX_PIXELS);
  }
});

test('sideCameraShots keeps both shots near the DJ', () => {
  const [a, b] = sideCameraShots(1, 0.6);
  assert.deepEqual([...a.position].map((n) => Math.round(n * 100) / 100), [0, 2.7, 4]);
  assert.equal(a.fov, 21);
  assert.equal(b.fov, 23);
  assert.deepEqual([...b.position].map((n) => Math.round(n * 100) / 100), [-2.4, 2.75, 2.8]);
});

test('sideCameraBurst follows bars 4 to 7 of each 16 in Act 4 to 7 drops and finales only', () => {
  assert.equal(sideCameraBurst(null), -1);
  assert.deepEqual([...SIDE_CAM_ACTS], ['detroit-act-4', 'detroit-act-5', 'detroit-act-6', 'detroit-act-7']);
  const guard = posFor(DETROIT_CONCERT_ACTS[4], 40);
  assert.equal(sideCameraBurst({ ...guard, beforeDownbeat: true, sectionId: 'drop', barInSection: 5, sectionBars: 20 }), -1);
  assert.equal(sideCameraBurst({ ...guard, finished: true, sectionId: 'drop', barInSection: 5, sectionBars: 20 }), -1);
  assert.equal(sideCameraBurst({ ...guard, sectionId: 'drop', barInSection: 5, sectionBars: 7 }), -1);
  assert.equal(sideCameraBurst({ ...guard, sectionId: 'groove', barInSection: 5, sectionBars: 20 }), -1);
  assert.equal(sideCameraBurst({ ...guard, sectionId: 'drop', barInSection: 5, sectionBars: 20, lightingProfileId: undefined }), -1);
  // Four bars must fit: bars 20 to 23 of a 22-bar section do not.
  assert.equal(sideCameraBurst({ ...guard, sectionId: 'drop', sectionIndex: 3, barInSection: 20, sectionBars: 22 }), -1);
  assert.equal(sideCameraBurst({ ...guard, sectionId: 'drop', sectionIndex: 3, barInSection: 4, sectionBars: 8 }), 1);
  assert.equal(sideCameraBurst({ ...guard, sectionId: 'drop', sectionIndex: 4, barInSection: 20, sectionBars: 36 }), 1);

  let anyBurst = false;
  for (const act of DETROIT_CONCERT_ACTS) {
    const totalBars = act.sections.reduce((n, s) => n + s.bars, 0);
    let on = 0;
    let previous = -1;
    let lastCutBar = -Infinity;
    for (let bar = 0; bar < totalBars; bar++) {
      const pos = posFor(act, bar);
      const shot = sideCameraBurst(pos);
      if (shot >= 0) {
        on++;
        assert.ok(SIDE_CAM_ACTS.includes(act.id), `${act.id} bar ${bar}`);
        assert.ok(pos.sectionId === 'drop' || pos.sectionId === 'finale');
        assert.ok(pos.barInSection % 16 >= 4 && pos.barInSection % 16 < 8);
        anyBurst = true;
      }
      if (shot !== previous) {
        const barSeconds = (4 * 60) / act.bpm;
        assert.ok((bar - lastCutBar) * barSeconds * 1000 >= SIDE_CAM_MIN_DWELL_MS, `${act.id}: cuts too close at bar ${bar}`);
        lastCutBar = bar;
      }
      previous = shot;
    }
    assert.ok(on <= totalBars * 0.25, `${act.id}: ${on}/${totalBars} bars`);
    if (!SIDE_CAM_ACTS.includes(act.id)) assert.equal(on, 0, `${act.id} must stay on graphics`);
  }
  assert.ok(anyBurst, 'at least one real burst exists in Acts 4 to 7');
});

test('AvSideScreenCamera draws without sampling itself and puts everything back', () => {
  const wing = makeWing();
  const act = DETROIT_CONCERT_ACTS[4];
  let burstBar = -1;
  for (let bar = 0; bar < 200; bar++) if (sideCameraBurst(posFor(act, bar)) >= 0) { burstBar = bar; break; }
  assert.ok(burstBar >= 0);
  const burst = posFor(act, burstBar);
  const quiet = posFor(act, 0);

  const seenDuringDraw = [];
  const renderer = createMockRenderer(() => {
    seenDuringDraw.push({
      has: wing.uniforms.uHasCustom.value,
      tex: wing.uniforms.uCustomTex.value,
      mode: wing.uniforms.uMode.value,
      bright: wing.uniforms.uBrightness.value,
    });
  });
  const scene = new THREE.Scene();
  const hidden = new THREE.Group();
  const graphicsMode = LED_MODE_INDEX.plasma;
  const cam = new AvSideScreenCamera();
  const tickArgs = (pos, nowMs) => ({ pos, wing, baseY: 1, nowMs, brightness: 0.8, graphicsMode });

  // Off by default; the screens stay on graphics.
  assert.equal(cam.tick(tickArgs(quiet, 0)), false);
  assert.equal(cam.shot, -1);
  cam.render({ renderer, scene, wing, blackout: false, nowMs: 0, hide: [hidden] });
  assert.equal(renderer.stats.renders, 0);

  // A burst starts: the first picture is drawn before the screens may show it.
  assert.equal(cam.tick(tickArgs(burst, 2000)), false);
  assert.ok(cam.shot >= 0);
  assert.equal(cam.live, false);
  assert.equal(wing.uniforms.uHasCustom.value, 0);
  cam.render({ renderer, scene, wing, blackout: false, nowMs: 2000, hide: [hidden, hidden] });
  assert.equal(renderer.stats.renders, 1);
  assert.equal(cam.live, true);
  assert.equal(seenDuringDraw[0].has, 0);
  assert.equal(seenDuringDraw[0].tex, null);
  assert.equal(seenDuringDraw[0].mode, graphicsMode);
  assert.equal(seenDuringDraw[0].bright, 0.8);
  assert.equal(renderer.stats.drawnInto[0]?.isWebGLRenderTarget, true);
  assert.equal(renderer.stats.cameras[0].near, 0.25);
  assert.equal(renderer.stats.cameras[0].far, 80);
  assert.equal(renderer.getRenderTarget(), null);
  assert.equal(renderer.toneMapping, THREE.ACESFilmicToneMapping);
  assert.equal(renderer.autoClear, true);
  assert.equal(renderer.info.autoReset, true);
  assert.equal(renderer.info.render.frame, 101, 'the frame number moves on, or three.js skips the next buffer uploads');
  assert.equal(renderer.info.render.calls, 42);
  assert.equal(renderer.getClearAlpha(), 0.75);
  assert.equal(hidden.visible, true);
  assert.equal(wing.uniforms.uHasCustom.value, 0);
  assert.equal(wing.uniforms.uMode.value, graphicsMode);
  assert.equal(wing.uniforms.uCustomTex.value, 'missing');

  // Next tick: live, so the screens show the picture.
  assert.equal(cam.tick(tickArgs(burst, 2016)), true);
  assert.equal(wing.uniforms.uHasCustom.value, 1);
  assert.equal(wing.uniforms.uMode.value, LED_MODE_INDEX.custom);
  assert.equal(wing.uniforms.uCustomTexDecode.value, 0);
  assert.ok(wing.uniforms.uCustomTex.value?.isTexture);
  const liveTex = wing.uniforms.uCustomTex.value;
  const d = cam.diagnostics();
  assert.deepEqual([d.width, d.height, d.active], [188, 300, true]);

  // Throttled: no second draw within 67 ms; then draws, and the live values come back after drawing.
  cam.render({ renderer, scene, wing, blackout: false, nowMs: 2000 + SIDE_CAM_THROTTLE_MS - 1, hide: [hidden] });
  assert.equal(renderer.stats.renders, 1);
  cam.render({ renderer, scene, wing, blackout: false, nowMs: 2000 + SIDE_CAM_THROTTLE_MS, hide: [hidden] });
  assert.equal(renderer.stats.renders, 2);
  assert.equal(seenDuringDraw[1].has, 0);
  assert.equal(seenDuringDraw[1].tex, null);
  assert.equal(wing.uniforms.uHasCustom.value, 1);
  assert.equal(wing.uniforms.uMode.value, LED_MODE_INDEX.custom);
  assert.equal(wing.uniforms.uCustomTex.value, liveTex);

  // Blackout clears the target to black at once (no scene draw) and the screens carry brightness 0.
  const clearsBefore = renderer.stats.clears;
  const rendersBefore = renderer.stats.renders;
  assert.equal(cam.tick({ ...tickArgs(burst, 2100), brightness: 0 }), true);
  assert.equal(wing.uniforms.uBrightness.value, 0);
  cam.render({ renderer, scene, wing, blackout: true, nowMs: 2105, hide: [hidden] });
  assert.ok(renderer.stats.clears > clearsBefore);
  assert.equal(renderer.stats.renders, rendersBefore);
  assert.equal(cam.diagnostics().blackedOut, true);

  // A draw that throws still restores the screens.
  const bad = createMockRenderer(() => { throw new Error('draw failed'); });
  assert.throws(() => cam.render({ renderer: bad, scene, wing, blackout: false, nowMs: 5000, hide: [hidden] }));
  assert.equal(bad.getRenderTarget(), null);
  assert.equal(wing.uniforms.uCustomTex.value, liveTex);
  assert.equal(wing.uniforms.uHasCustom.value, 1);
  assert.equal(hidden.visible, true);

  // Burst ends after the dwell: shot -1, live false.
  assert.equal(cam.tick(tickArgs(quiet, 9000)), false);
  assert.equal(cam.shot, -1);
  assert.equal(cam.live, false);

  // Context loss drops the target; dispose clears it.
  cam.onContextLost();
  assert.equal(cam.diagnostics().hasRenderTarget, false);
  assert.equal(cam.diagnostics().contextLostCount, 1);
  cam.dispose();
  assert.equal(cam.diagnostics().active, false);
});

test('AvSideScreenCamera holds shots for the dwell and backs off on slow frames', () => {
  const wing = makeWing(1);
  const act = DETROIT_CONCERT_ACTS[4];
  let burstBar = 0;
  while (sideCameraBurst(posFor(act, burstBar)) < 0) burstBar++;
  const burst = posFor(act, burstBar);
  const quiet = posFor(act, 0);
  const cam = new AvSideScreenCamera();
  const args = (pos, nowMs) => ({ pos, wing, baseY: 0, nowMs, brightness: 1, graphicsMode: 3 });
  cam.tick(args(quiet, 0));
  cam.tick(args(burst, 100));
  assert.ok(cam.shot >= 0);
  // Within 1.5 s of the cut, a change is ignored.
  cam.tick(args(quiet, 100 + SIDE_CAM_MIN_DWELL_MS - 1));
  assert.ok(cam.shot >= 0);
  cam.tick(args(quiet, 100 + SIDE_CAM_MIN_DWELL_MS));
  assert.equal(cam.shot, -1);

  // Frames averaging above 28 ms switch the camera off; below 22 ms it may start again.
  const slow = new AvSideScreenCamera();
  let t = 0;
  for (let i = 0; i < 60; i++) slow.tick(args(burst, (t += 40)));
  assert.equal(slow.shot, -1);
  assert.ok(slow.diagnostics().frameMsAverage > 28);
  for (let i = 0; i < 200; i++) slow.tick(args(burst, (t += 16)));
  assert.ok(slow.shot >= 0);
});

test('Sprint 181: ownStage burst and main screen camera sizing', () => {
  const ownDrop = (barInSection, sectionBars = 8, sectionId = 'drop') => ({
    sectionId,
    sectionIndex: 2,
    barInSection,
    sectionBars,
  });
  for (const bar of [4, 5, 6, 7]) {
    assert.ok(sideCameraBurst(ownDrop(bar), true) >= 0, `expected shot at bar ${bar}`);
  }
  assert.equal(sideCameraBurst(ownDrop(3), true), -1);
  assert.equal(sideCameraBurst(ownDrop(8, 16), true), -1);
  assert.equal(sideCameraBurst(ownDrop(4, 7), true), -1);
  assert.equal(sideCameraBurst(ownDrop(4, 8, 'groove'), true), -1);
  assert.equal(sideCameraBurst({ ...ownDrop(4), lightingProfileId: 'detroit-act-5' }, true), -1);
  assert.equal(sideCameraBurst(ownDrop(4), false), -1);

  const mainSize = sideCameraSize(16 / 9, 230_400, 640);
  assert.ok(mainSize.width <= 640 && mainSize.height <= 640);
  assert.ok(mainSize.width * mainSize.height <= 230_400);
  assert.equal(mainSize.width % 2, 0);
  assert.equal(mainSize.height % 2, 0);
  assert.ok(mainSize.width > 320);
});
