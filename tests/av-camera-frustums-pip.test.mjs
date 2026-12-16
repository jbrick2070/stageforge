import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const FROZEN_SHOW_V30_SHA256 = 'b3d1750635cf8a86cba58ef7c3dd00409184f4439d01179123e803c4b995130d';

const compiler = await createServer({
  configFile: false,
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});

after(async () => {
  await compiler.close();
});

const THREE = await import('three');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const BASE_RIG = Object.values(RIG_TEMPLATES).find((r) => r?.ledWall?.enabled);
const { makeShowFileAsync, parseShowFileAsync } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { createCameraPoseScratch } = await compiler.ssrLoadModule('/src/data/cameraShotTypes.ts');
const { resolveCameraPose, createCameraPoseCursor } = await compiler.ssrLoadModule('/src/data/cameraTrack.ts');
const { CameraDirector } = await compiler.ssrLoadModule('/src/engine/cameraDirector.ts');
const { applyEngineCameraShotPose } = await compiler.ssrLoadModule('/src/capture/captureSession.ts');
const {
  AV_CAMERA_FRUSTUM_GROUP_NAME,
  AV_FRUSTUMS_SENTINEL,
  AvCameraFrustumOverlay3D,
  buildUpdatedCameraShot,
  computeCameraShotFrustum,
  computeVerticalFovDeg,
} = await compiler.ssrLoadModule('/src/engine/avCameraFrustums.ts');
const {
  AV_PIP_SENTINEL,
  AvCameraPipRenderer,
  computeBoundedPipSize,
  MAX_PIP_HEIGHT,
  MAX_PIP_WIDTH,
} = await compiler.ssrLoadModule('/src/engine/avCameraPip.ts');
const { AvRuntimeHost } = await compiler.ssrLoadModule('/src/engine/avRuntimeHost.ts');

function createMockWebGlRenderer({ throwOnRender = false } = {}) {
  let renderTarget = null;
  const viewport = new THREE.Vector4(0, 0, 1280, 720);
  const scissor = new THREE.Vector4(0, 0, 1280, 720);
  let scissorTest = false;
  const clearColor = new THREE.Color(0x112233);
  let clearAlpha = 0.75;
  let readPixelsCalls = 0;
  let renderCalls = 0;
  let clearCalls = 0;
  const renderedCameras = [];

  const renderer = {
    autoClear: true,
    toneMapping: THREE.ACESFilmicToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    shadowMap: { autoUpdate: true },
    info: {
      autoReset: true,
      render: { frame: 100, calls: 42, triangles: 12345, points: 7, lines: 9 },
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
    setScissorTest: (val) => { scissorTest = val; },
    getClearColor: (out) => out.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor: (col, alpha = 1) => { clearColor.set(col); clearAlpha = alpha; },
    clear: () => { clearCalls++; },
    render: (_scene, cam) => {
      renderCalls++;
      renderedCameras.push(cam);
      // Simulate Three.js incrementing renderer.info during PiP draws
      renderer.info.render.frame += 1;
      renderer.info.render.calls += 25;
      renderer.info.render.triangles += 5000;
      if (throwOnRender) throw new Error('Simulated WebGL draw failure');
    },
    readRenderTargetPixels: () => { readPixelsCalls++; },
    get stats() {
      return { renderCalls, clearCalls, readPixelsCalls, renderedCameras };
    },
  };
  return renderer;
}

test('Sprint 63 preserves frozen show-v30.schema.json and lazy frustum/PiP sentinels', () => {
  const sha = createHash('sha256').update(readFileSync('src/schemas/show-v30.schema.json')).digest('hex');
  assert.equal(sha, FROZEN_SHOW_V30_SHA256);
  assert.equal(AV_FRUSTUMS_SENTINEL, 'stageforge.av.frustums.v1');
  assert.equal(AV_PIP_SENTINEL, 'stageforge.av.pip.v1');
});

test('sensor/lens builder derives 6.87 deg telephoto FOV, validates bounds, and drops back to v23 on clear', async () => {
  const baseShot = {
    id: 'shot-foh-1',
    name: 'FOH Telephoto',
    position: [0, 3.5, 28],
    target: [0, 2.5, 0],
    fov: 52,
  };

  // Full-Frame 36x24 @ 200mm -> 6.867 deg vertical FOV
  const tele = buildUpdatedCameraShot(baseShot, {
    sensorWidthMm: 36,
    sensorHeightMm: 24,
    focalLengthMm: 200,
    nearM: 1,
    farM: 45,
  });
  assert.equal(tele.ok, true);
  assert.ok(Math.abs(tele.shot.fov - computeVerticalFovDeg(24, 200)) < 0.002);
  assert.ok(Math.abs(tele.shot.fov - 6.867) < 0.01);
  assert.equal(tele.shot.nearM, 1);
  assert.equal(tele.shot.farM, 45);

  // Reject nearM >= farM
  const badNearFar = buildUpdatedCameraShot(tele.shot, { nearM: 40, farM: 20 });
  assert.equal(badNearFar.ok, false);

  // Reject impossible telephoto < 0.5 deg (3mm sensor @ 600mm -> 0.286 deg)
  const tooNarrow = buildUpdatedCameraShot(baseShot, { sensorWidthMm: 4, sensorHeightMm: 3, focalLengthMm: 600 });
  assert.equal(tooNarrow.ok, false);

  // Round-trip telephoto shot through Show v30
  const showV30 = await makeShowFileAsync(
    BASE_RIG, [], INITIAL_SHOW_STATE, null, undefined, { durationMs: 10000, events: [] }, undefined, undefined, undefined, undefined, [tele.shot],
  );
  assert.equal(showV30.version, 30);
  const parsedV30 = await parseShowFileAsync(JSON.stringify(showV30));
  assert.equal(parsedV30.cameraShots[0].focalLengthMm, 200);
  assert.equal(parsedV30.cameraShots[0].fov, tele.shot.fov);
  assert.equal(parsedV30.cameraShots[0].nearM, 1);
  assert.equal(parsedV30.cameraShots[0].farM, 45);

  // Clearing lens drops shot back to v23
  const cleared = buildUpdatedCameraShot(tele.shot, {
    sensorWidthMm: null,
    sensorHeightMm: null,
    focalLengthMm: null,
    nearM: null,
    farM: null,
    fov: 52,
  });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.shot.sensorWidthMm, undefined);
  assert.equal(cleared.shot.fov, 52);
  const showV23 = await makeShowFileAsync(
    BASE_RIG, [], INITIAL_SHOW_STATE, null, undefined, { durationMs: 10000, events: [] }, undefined, undefined, undefined, undefined, [cleared.shot],
  );
  assert.equal(showV23.version, 23);
});

test('6.87 deg telephoto shot flows un-clamped through CameraDirector, still capture pose, and deterministic offline seek', () => {
  const wide = { id: 'cam-wide', name: 'Wide', position: [0, 5, 24], target: [0, 2, 0], fov: 52 };
  const tele = buildUpdatedCameraShot(
    { id: 'cam-tele', name: '200mm Close', position: [0, 3, 30], target: [0, 2, 0], fov: 52 },
    { sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, nearM: 2, farM: 60 },
  ).shot;

  const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.25, 400);
  const controls = { target: new THREE.Vector3(0, 2, 0), enableDamping: true };
  let viewMode = 'perspective';
  const bindings = {
    perspectiveCamera: cam,
    perspectiveControls: controls,
    getOrthoView: () => undefined,
    getViewMode: () => viewMode,
    setViewMode: (m) => { viewMode = m; },
    setPose: (pos, tgt) => {
      cam.position.set(pos[0], pos[1], pos[2]);
      controls.target.set(tgt[0], tgt[1], tgt[2]);
    },
    isLocked: () => false,
  };

  // 1. CameraDirector jumpToShot preserves exact 6.867 deg and NEVER mutates camera near/far from overlay nearM/farM
  const director = new CameraDirector();
  assert.equal(director.jumpToShot(bindings, tele), true);
  assert.ok(Math.abs(cam.fov - tele.fov) < 1e-6);
  assert.equal(cam.near, 0.25);
  assert.equal(cam.far, 400);

  // 2. Capture/offline export pose helper preserves exact 6.867 deg
  cam.fov = 52;
  assert.equal(applyEngineCameraShotPose(bindings, {
    position: tele.position,
    target: tele.target,
    fov: tele.fov,
    projection: 'perspective',
    viewMode: 'perspective',
    zoom: 1,
  }), true);
  assert.ok(Math.abs(cam.fov - tele.fov) < 1e-6);

  // 3. Deterministic seek === continuous playback across wide -> 6.867 deg smooth transition
  const show = {
    cameraShots: [wide, tele],
    cues: [],
    timeline: {
      events: [
        { atMs: 0, shot: { id: 'cam-wide', moveMs: 0, ease: 'cut' } },
        { atMs: 2000, shot: { id: 'cam-tele', moveMs: 2000, ease: 'smooth' } },
      ],
    },
  };
  const cursor = createCameraPoseCursor(show);
  for (let ms = 0; ms <= 5000; ms += 500) {
    const streamed = cursor(ms);
    const sought = resolveCameraPose(ms, show, createCameraPoseScratch());
    assert.ok(Math.abs(streamed.fov - sought.fov) < 1e-9);
    assert.ok(Math.abs(streamed.position[2] - sought.position[2]) < 1e-9);
  }
  const settled = resolveCameraPose(4500, show, createCameraPoseScratch());
  assert.ok(Math.abs(settled.fov - tele.fov) < 1e-9);
});

test('camera frustum geometry matches exact trig dimensions and 3D overlay obeys zero exportRole/lights', () => {
  const shot = buildUpdatedCameraShot(
    { id: 'cam-1', name: 'FOH 200mm', position: [0, 4, 25], target: [0, 4, 0], fov: 52 },
    { sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, nearM: 2, farM: 20 },
  ).shot;

  const f = computeCameraShotFrustum(shot);
  assert.ok(Math.abs(f.aspect - 1.5) < 1e-9);
  assert.equal(f.nearM, 2);
  assert.equal(f.farM, 20);
  const farHeight = Math.hypot(
    f.farCorners[3].x - f.farCorners[0].x,
    f.farCorners[3].y - f.farCorners[0].y,
    f.farCorners[3].z - f.farCorners[0].z,
  );
  const expectedFarHeight = 2 * 20 * Math.tan((shot.fov * Math.PI) / 360);
  assert.ok(Math.abs(farHeight - expectedFarHeight) < 1e-6);
  const farWidth = Math.hypot(
    f.farCorners[1].x - f.farCorners[0].x,
    f.farCorners[1].y - f.farCorners[0].y,
    f.farCorners[1].z - f.farCorners[0].z,
  );
  assert.ok(Math.abs(farWidth - expectedFarHeight * 1.5) < 1e-6);

  const overlay = new AvCameraFrustumOverlay3D();
  assert.equal(overlay.group.name, AV_CAMERA_FRUSTUM_GROUP_NAME);
  const snap = overlay.update([shot], true, true, shot.id);
  assert.equal(snap.visible, true);
  assert.equal(snap.frustumCount, 1);

  let lights = 0;
  let lines = 0;
  let standardMats = 0;
  overlay.group.traverse((obj) => {
    assert.equal(obj.userData.exportRole, undefined);
    if (obj.isLight) lights++;
    if (obj.isLineSegments) lines++;
    if (obj.isMesh && obj.material?.isMeshStandardMaterial) standardMats++;
  });
  assert.equal(lights, 0);
  assert.equal(lines, 1);
  assert.equal(standardMats, 0, 'camera bodies must use MeshBasicMaterial so enabling frustums never compiles a PBR shader');

  overlay.dispose();
  assert.equal(overlay.group.children.length, 0);
  assert.equal(overlay.group.visible, false);
});

test('bounded PiP fits sensor aspect inside 320x180, isolates renderer state & info, clears immediately on blackout, handles context loss & XR disposal', () => {
  // 1. Bounded sensor aspect sizing
  assert.deepEqual(computeBoundedPipSize(undefined, undefined), { width: 320, height: 180, aspect: 320 / 180 });
  assert.deepEqual(computeBoundedPipSize(36, 24), { width: 270, height: 180, aspect: 1.5 });
  assert.deepEqual(computeBoundedPipSize(17.3, 13.0), { width: 240, height: 180, aspect: 240 / 180 });
  const scope = computeBoundedPipSize(23.9, 10);
  assert.ok(scope.width <= MAX_PIP_WIDTH && scope.height <= MAX_PIP_HEIGHT);
  assert.equal(scope.width, 320);

  // 2. Full render + state/info restoration + zero readPixels + blackout immediate clear + context loss
  const shot = buildUpdatedCameraShot(
    { id: 'cam-pip', name: 'Hero 200mm', position: [0, 3, 25], target: [0, 2, 0], fov: 52 },
    { sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, nearM: 5, farM: 80 },
  ).shot;

  const renderer = createMockWebGlRenderer();
  const scene = new THREE.Scene();
  const planningOverlay = new THREE.Group();
  planningOverlay.visible = true;

  const pip = new AvCameraPipRenderer();
  pip.render({ renderer, scene, shot, blackout: false, nowMs: 1000, hideObjects: [planningOverlay] });

  const diag1 = pip.diagnostics();
  assert.equal(diag1.active, true);
  assert.equal(diag1.width, 270);
  assert.equal(diag1.height, 180);
  assert.equal(diag1.hasRenderTarget, true);
  assert.equal(diag1.blackedOut, false);
  assert.equal(diag1.renderedFrames, 1);
  assert.equal(diag1.blitFrames, 1);
  assert.ok(Math.abs(diag1.fov - shot.fov) < 1e-6);

  // Renderer state, planning overlay visibility, and renderer.info.render MUST be restored identically!
  assert.equal(planningOverlay.visible, true);
  assert.equal(renderer.getRenderTarget(), null);
  assert.equal(renderer.getScissorTest(), false);
  assert.equal(renderer.autoClear, true);
  assert.equal(renderer.shadowMap.autoUpdate, true);
  assert.equal(renderer.toneMapping, THREE.ACESFilmicToneMapping);
  assert.equal(renderer.outputColorSpace, THREE.SRGBColorSpace);
  assert.equal(renderer.info.autoReset, true);
  assert.equal(renderer.info.render.frame, 100);
  assert.equal(renderer.info.render.calls, 42);
  assert.equal(renderer.info.render.triangles, 12345);
  assert.equal(renderer.stats.readPixelsCalls, 0);

  // Render camera must NEVER adopt overlay nearM/farM
  const sceneCam = renderer.stats.renderedCameras[0];
  assert.equal(sceneCam.near, 0.25);
  assert.equal(sceneCam.far, 400);

  // Throttled lit render within 10ms skips scene re-render (blits cached RT)
  pip.render({ renderer, scene, shot, blackout: false, nowMs: 1010, hideObjects: [planningOverlay] });
  assert.equal(pip.diagnostics().renderedFrames, 1);
  assert.equal(pip.diagnostics().blitFrames, 2);

  // Blackout within 10ms MUST bypass throttle and immediately clear RT to #000000
  const clearsBefore = renderer.stats.clearCalls;
  pip.render({ renderer, scene, shot, blackout: true, nowMs: 1015, hideObjects: [planningOverlay] });
  assert.equal(pip.diagnostics().blackedOut, true);
  assert.ok(renderer.stats.clearCalls > clearsBefore);

  // Context loss drops RT immediately; next render after restore recreates it lazily
  pip.onContextLost();
  assert.equal(pip.diagnostics().hasRenderTarget, false);
  assert.equal(pip.diagnostics().contextLostCount, 1);
  pip.render({ renderer, scene, shot, blackout: false, nowMs: 2000, hideObjects: [planningOverlay] });
  assert.equal(pip.diagnostics().hasRenderTarget, true);
  assert.equal(pip.diagnostics().renderedFrames, 2);

  // Even on render throw, finally restores renderer state & info cleanly
  const throwingRenderer = createMockWebGlRenderer({ throwOnRender: true });
  assert.throws(() => pip.render({ renderer: throwingRenderer, scene, shot, blackout: false, nowMs: 3000, hideObjects: [planningOverlay] }));
  assert.equal(planningOverlay.visible, true);
  assert.equal(throwingRenderer.shadowMap.autoUpdate, true);
  assert.equal(throwingRenderer.info.render.frame, 100);
  assert.equal(throwingRenderer.info.render.calls, 42);

  // Disposal frees RT cleanly
  pip.dispose();
  assert.equal(pip.diagnostics().hasRenderTarget, false);
  assert.equal(pip.diagnostics().active, false);

  // AvRuntimeHost integration: disposePip (XR entry) and beginOfflineSuspend clear frustums + PiP
  const hostScene = new THREE.Scene();
  const avHost = new AvRuntimeHost(hostScene, {
    getLedMaterialForWall: () => undefined,
    setWallBorrowedTexture: () => {},
  });
  avHost.syncCameraTools([shot], true, shot.id, true);
  assert.equal(avHost.frustumSnapshot().visible, true);
  avHost.renderPipIfActive(renderer, hostScene, false, 4000);
  assert.equal(avHost.pipDiagnostics().hasRenderTarget, true);

  // Offline suspend hides frustums & disposes PiP RT
  const saved = avHost.beginOfflineSuspend();
  assert.equal(avHost.frustumSnapshot().visible, false);
  assert.equal(avHost.pipDiagnostics().hasRenderTarget, false);
  avHost.endOfflineSuspend(saved);
  assert.equal(avHost.frustumSnapshot().visible, true);

  // XR entry disposes PiP RT before session request
  avHost.renderPipIfActive(renderer, hostScene, false, 5000);
  assert.equal(avHost.pipDiagnostics().hasRenderTarget, true);
  avHost.hideOverlay();
  avHost.disposePip();
  assert.equal(avHost.frustumSnapshot().visible, false);
  assert.equal(avHost.pipDiagnostics().hasRenderTarget, false);

  avHost.dispose();
});

test('Wave N review regressions: legacy near/far edit preserves exact fov (Sonnet L2) and StageEngine XR/recording/idle-PiP guards (Opus M2/M3/L1, Sonnet M2)', () => {
  // Sonnet L2: Editing only nearM/farM on a legacy shot preserves its exact fov verbatim,
  // while clearing lens fields on a telephoto shot without explicit patch.fov still clamps safely back to >= 15 deg.
  const legacy = { id: 'shot-legacy', name: 'Legacy', position: [0, 2, 12], target: [0, 2, 0], fov: 52.37 };
  const nearOnly = buildUpdatedCameraShot(legacy, { nearM: 1.5, farM: 45 });
  assert.equal(nearOnly.ok, true);
  assert.equal(nearOnly.shot.fov, 52.37);
  assert.equal(nearOnly.shot.nearM, 1.5);
  assert.equal(nearOnly.shot.farM, 45);
  assert.equal(nearOnly.shot.focalLengthMm, undefined);

  const teleShot = buildUpdatedCameraShot(legacy, { sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200 }).shot;
  const clearedNoFov = buildUpdatedCameraShot(teleShot, { sensorWidthMm: null, sensorHeightMm: null, focalLengthMm: null });
  assert.equal(clearedNoFov.ok, true);
  assert.equal(clearedNoFov.shot.fov, 15);
  assert.equal(clearedNoFov.shot.focalLengthMm, undefined);

  // StageEngine source guards: XR bypasses avRuntimeHost completely, captureFrameObserver hides planning overlays,
  // pendingAvMappingStates replays on host creation, and pipBlackout never treats idle master<=0.001 as blackout.
  const engineSrc = readFileSync('src/engine/StageEngine.ts', 'utf8');
  assert.match(engineSrc, /const avOverlays = this\.captureFrameObserver \? this\.avHost\?\.getPlanningOverlayGroups\(\) : undefined;/);
  assert.match(engineSrc, /const pipBlackout = this\.operatorBlackout \|\| Boolean\(this\.currentState\.blackout\);/);
  assert.match(engineSrc, /private syncStageAv\(\): void \{\s*const gen = \+\+this\.avSyncGen;\s*if \(this\.xrShowLighting\)/);
  assert.match(engineSrc, /if \(this\.pendingAvMappingStates\)\s*\{\s*this\.avHost\.syncSecondaryStates/);
});
