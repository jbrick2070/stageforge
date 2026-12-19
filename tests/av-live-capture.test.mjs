import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const FROZEN_SHOW_V30_SHA256 = 'b3d1750635cf8a86cba58ef7c3dd00409184f4439d01179123e803c4b995130d';
const FROZEN_SHOW_V31_SHA256 = 'd4d0fe31e8c8cddfbf691baf1f59333793d67ec400b64981e4907a6eb412e810';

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
const {
  makeShowFileAsync,
  parseShowFileAsync,
  preloadAllShowSchemas,
  readSavedDesign,
  SAVED_DESIGN_KEY,
  versionForSavedDesign,
} = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { ensureNativeStage, pruneStageAv, removeStageWall } = await compiler.ssrLoadModule('/src/data/studioGeometry.ts');
const { hasStageAvContent, hasV31StageContent } = await compiler.ssrLoadModule('/src/data/studioGeometryCore.ts');
const {
  collectAvDanglingRefWarnings,
  computePixelMapExtent,
  removeAvVideoMappingFromStage,
  validateLivePlaceholderLabel,
  validateStageAvSchema,
} = await compiler.ssrLoadModule('/src/data/avStageValidate.ts');
const { createProductionTemplate, remapProductionTemplateShow } = await compiler.ssrLoadModule('/src/data/productionTemplate.ts');
const { exportMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { createMvrXchangeProposal, resolveMvrXchangeProposal } = await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeReview.ts');
const { LED_WALL_FRAG, LED_WALL_VERT } = await compiler.ssrLoadModule('/src/engine/shaders.ts');
const { AvRuntimeHost } = await compiler.ssrLoadModule('/src/engine/avRuntimeHost.ts');
const { AV_LIVE_CAPTURE_SENTINEL, AvLiveCaptureManager } = await compiler.ssrLoadModule('/src/engine/avLiveCapture.ts');

await preloadAllShowSchemas();

function makeLedMat() {
  return new THREE.ShaderMaterial({
    vertexShader: LED_WALL_VERT,
    fragmentShader: LED_WALL_FRAG,
    uniforms: {
      uCustomTex: { value: null },
      uHasCustom: { value: 0 },
      uCustomTexDecode: { value: 0 },
      uMode: { value: 0 },
      uBrightness: { value: 1 },
      uBeatPulse: { value: 0 },
    },
  });
}

function makeSampleStageV31() {
  const mappingId = 'A3000000-0000-4000-8000-000000000101';
  const recvMain = 'A3000000-0000-4000-8000-000000000102';
  const recvPitch = 'A3000000-0000-4000-8000-000000000103';
  const pixelMapId = 'A4000000-0000-4000-8000-000000000201';
  const stage = ensureNativeStage(BASE_RIG, {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [
      { id: 'floor-pitch', label: 'Pitched Floor LED', x: 0, y: 0.2, z: 2.5, width: 4, height: 2, yaw: 0, pitch: -45, support: 'floor-supported' },
    ],
    screenEvents: [
      { atMs: 0, target: mappingId, kind: 'video', name: 'fallback-loop.mp4', playing: true, offsetSeconds: 5 },
    ],
    av: {
      videoMappings: [
        {
          id: mappingId,
          label: 'Stage Live Split',
          source: { mediaName: 'fallback-loop.mp4' },
          livePlaceholder: { kind: 'camera', label: 'Stage Cam A' },
          receivers: [
            { id: recvMain, wallId: 'main-led', crop: { u0: 0, v0: 0, u1: 0.5, v1: 1 } },
            { id: recvPitch, wallId: 'floor-pitch', crop: { u0: 0.5, v0: 0, u1: 1, v1: 1 } },
          ],
        },
      ],
      pixelMaps: [
        {
          id: pixelMapId,
          label: 'U2-U3 Bar Grid',
          source: { kind: 'mapping', mappingId },
          cols: 4,
          rows: 2,
          colorOrder: 'RGB',
          orientation: 'tl-row',
          serpentine: false,
          fixtureFootprint: { channels: 3, colorOffset: 0 },
          startUniverse: 2,
          startChannel: 505,
          universeBoundaryRule: 'no-split-pixel',
          enabled: true,
        },
      ],
    },
  });
  return { stage, mappingId, pixelMapId };
}

function makeFakeTrack(id = 'track-1', deviceId = 'cam-dev-secret-1') {
  const listeners = new Map();
  const track = {
    id,
    kind: 'video',
    label: 'Secret USB Capture Card 0xDEADBEEF',
    readyState: 'live',
    stopCalls: 0,
    stop() {
      this.stopCalls++;
      this.readyState = 'ended';
    },
    getSettings() {
      return { deviceId };
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      listeners.get(ev)?.delete(fn);
    },
    emitEnded() {
      this.readyState = 'ended';
      for (const fn of [...(listeners.get('ended') ?? [])]) fn();
    },
  };
  return track;
}

function makeFakeStream(track) {
  return {
    id: `stream-${track.id}`,
    getVideoTracks: () => [track],
    getTracks: () => [track],
  };
}

function installFakeDomForLiveVideo({ failPlay = false } = {}) {
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const winListeners = new Map();
  const createdVideos = [];
  globalThis.window = {
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, new Set());
      winListeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      winListeners.get(ev)?.delete(fn);
    },
    emit(ev) {
      for (const fn of [...(winListeners.get(ev) ?? [])]) fn();
    },
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === 'video') {
        const vListeners = new Map();
        const v = {
          muted: false,
          playsInline: false,
          autoplay: false,
          loop: false,
          preload: '',
          src: '',
          srcObject: null,
          paused: true,
          currentTime: 0,
          duration: 60,
          readyState: 2,
          error: null,
          onloadedmetadata: null,
          onerror: null,
          addEventListener(ev, fn) {
            if (!vListeners.has(ev)) vListeners.set(ev, new Set());
            vListeners.get(ev).add(fn);
          },
          removeEventListener(ev, fn) {
            vListeners.get(ev)?.delete(fn);
          },
          emitError() {
            v.error = new Error('decode failed');
            for (const fn of [...(vListeners.get('error') ?? [])]) fn();
          },
          play() {
            if (failPlay) return Promise.reject(new DOMException('Play failed', 'NotAllowedError'));
            v.paused = false;
            queueMicrotask(() => {
              for (const fn of [...(vListeners.get('playing') ?? [])]) fn();
            });
            return Promise.resolve();
          },
          pause() {
            v.paused = true;
          },
          removeAttribute(name) {
            if (name === 'src') v.src = '';
          },
          load() {},
        };
        createdVideos.push(v);
        return v;
      }
      return {
        width: 1024,
        height: 576,
        getContext: () => ({
          fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
          fillRect() {}, strokeRect() {}, fillText() {}, beginPath() {}, closePath() {}, arc() {},
          fill() {}, save() {}, restore() {}, moveTo() {}, lineTo() {}, stroke() {},
        }),
      };
    },
  };
  return {
    createdVideos,
    restore() {
      globalThis.document = origDoc;
      globalThis.window = origWin;
    },
  };
}

test('Sprint 64 freezes show-v31.schema.json without touching v30 and preserves write-lowest v30/v31 & design v12/v13', async () => {
  const sha30 = createHash('sha256').update(readFileSync('src/schemas/show-v30.schema.json')).digest('hex');
  const sha31 = createHash('sha256').update(readFileSync('src/schemas/show-v31.schema.json')).digest('hex');
  assert.equal(sha30, FROZEN_SHOW_V30_SHA256);
  assert.equal(sha31, FROZEN_SHOW_V31_SHA256);
  assert.equal(AV_LIVE_CAPTURE_SENTINEL, 'stageforge.av.liveCapture.v1');

  // Write-lowest: v30-only mapping stays v30 / design v12 / MVR v9
  const v30Stage = ensureNativeStage(BASE_RIG, {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [],
    screenEvents: [],
    av: {
      videoMappings: [{
        id: 'A3000000-0000-4000-8000-000000000001',
        label: 'Plain v30 Map',
        receivers: [{ id: 'A3000000-0000-4000-8000-000000000002', wallId: 'main-led' }],
      }],
    },
  });
  assert.equal(hasV31StageContent(v30Stage), false);
  assert.equal(versionForSavedDesign({ rig: BASE_RIG, stage: v30Stage }), 12);
  const showV30 = await makeShowFileAsync(BASE_RIG, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, v30Stage);
  assert.equal(showV30.version, 30);

  // Saved design v12 MUST remain readable (not 'corrupt') now that SAVED_DESIGN_VERSION is 13!
  const v12Raw = JSON.stringify({ format: 'stageforge-local-design', version: 12, current: { rig: BASE_RIG, stage: v30Stage } });
  const v12Read = readSavedDesign({ getItem: (k) => (k === SAVED_DESIGN_KEY ? v12Raw : null) });
  assert.equal(v12Read.status, 'ready');
  assert.equal(v12Read.record.current.stage?.av?.videoMappings?.length, 1);

  // v31 features (livePlaceholder & pixelMaps) bump cleanly to v31 / design v13 and round-trip losslessly
  const { stage: v31Stage } = makeSampleStageV31();
  assert.equal(hasV31StageContent(v31Stage), true);
  assert.equal(versionForSavedDesign({ rig: BASE_RIG, stage: v31Stage }), 13);
  const showV31 = await makeShowFileAsync(BASE_RIG, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, v31Stage);
  assert.equal(showV31.version, 31);
  const parsedV31 = await parseShowFileAsync(JSON.stringify(showV31));
  assert.equal(parsedV31.version, 31);
  assert.deepEqual(parsedV31.stage?.av?.videoMappings?.[0]?.livePlaceholder, { kind: 'camera', label: 'Stage Cam A' });
  assert.equal(parsedV31.stage?.av?.pixelMaps?.length, 1);
  assert.equal(parsedV31.stage?.av?.pixelMaps?.[0]?.startChannel, 505);

  // Saved design v13 round-trips cleanly
  const v13Raw = JSON.stringify({ format: 'stageforge-local-design', version: 13, current: { rig: BASE_RIG, stage: v31Stage } });
  const v13Read = readSavedDesign({ getItem: (k) => (k === SAVED_DESIGN_KEY ? v13Raw : null) });
  assert.equal(v13Read.status, 'ready');
  assert.equal(v13Read.record.current.stage?.av?.pixelMaps?.length, 1);
});

test('v31 semantic validation enforces privacy label rules, pixel-map bounds, and U2/U3 addressing extent', () => {
  // Live placeholder label privacy rules
  assert.equal(validateLivePlaceholderLabel('Stage Cam A').ok, true);
  assert.equal(validateLivePlaceholderLabel('   ').ok, false);
  assert.equal(validateLivePlaceholderLabel('window:123:0').ok, false);
  assert.equal(validateLivePlaceholderLabel('data:image/png;base64,AAA').ok, false);
  assert.equal(validateLivePlaceholderLabel('Cam \u0007 Bell').ok, false);
  assert.equal(validateLivePlaceholderLabel('dev-0123456789abcdef0123456789abcdef').ok, false);

  // Opus U2:505 boundary table checks
  const noSplit = computePixelMapExtent({
    cols: 4, rows: 1, orientation: 'tl-row',
    fixtureFootprint: { channels: 3, colorOffset: 0 },
    startUniverse: 2, startChannel: 505, universeBoundaryRule: 'no-split-pixel',
  });
  assert.equal(noSplit.ok, true);
  assert.equal(noSplit.endUniverse, 3);
  assert.equal(noSplit.endChannel, 6);

  const packContig = computePixelMapExtent({
    cols: 4, rows: 1, orientation: 'tl-row',
    fixtureFootprint: { channels: 3, colorOffset: 0 },
    startUniverse: 2, startChannel: 505, universeBoundaryRule: 'pack-contiguous',
  });
  assert.equal(packContig.ok, true);
  assert.equal(packContig.endUniverse, 3);
  assert.equal(packContig.endChannel, 4);

  const perRow = computePixelMapExtent({
    cols: 2, rows: 3, orientation: 'tl-row',
    fixtureFootprint: { channels: 3, colorOffset: 0 },
    startUniverse: 2, startChannel: 505, universeBoundaryRule: 'new-universe-per-row',
  });
  assert.equal(perRow.ok, true);
  assert.equal(perRow.endUniverse, 4);
  assert.equal(perRow.endChannel, 6);

  // Reject extent past U16:512 (1024 pixels * 32 ch = 64 universes!)
  const overflow = computePixelMapExtent({
    cols: 32, rows: 32, orientation: 'tl-row',
    fixtureFootprint: { channels: 32, colorOffset: 0 },
    startUniverse: 1, startChannel: 1, universeBoundaryRule: 'pack-contiguous',
  });
  assert.equal(overflow.ok, false);

  const fail = (path, reason) => { throw new Error(`${path}: ${reason}`); };
  const { stage } = makeSampleStageV31();
  validateStageAvSchema(stage, fail);

  // Reject overlapping dimmerOffset
  const badDimmer = structuredClone(stage);
  badDimmer.av.pixelMaps[0].fixtureFootprint = { channels: 4, colorOffset: 1, dimmerOffset: 2 };
  assert.throws(() => validateStageAvSchema(badDimmer, fail), /overlap/);

  // Reject RGBW with < 4 channels
  const badRgbw = structuredClone(stage);
  badRgbw.av.pixelMaps[0].colorOrder = 'RGBW';
  badRgbw.av.pixelMaps[0].fixtureFootprint = { channels: 3, colorOffset: 0 };
  assert.throws(() => validateStageAvSchema(badRgbw, fail), /channels/);

  // Reject test-pattern with mappingId
  const badSource = structuredClone(stage);
  badSource.av.pixelMaps[0].source = { kind: 'test-pattern', mappingId: 'A3000000-0000-4000-8000-000000000101' };
  assert.throws(() => validateStageAvSchema(badSource, fail), /mappingId/);

  // Reject > 1024 pixels
  const tooManyPx = structuredClone(stage);
  tooManyPx.av.pixelMaps[0].cols = 64;
  tooManyPx.av.pixelMaps[0].rows = 32;
  assert.throws(() => validateStageAvSchema(tooManyPx, fail), /exceeds 1024/);
});

test('all 6 stage.av preservation paths keep pixelMaps & livePlaceholder intact (prune, removeWall, removeMapping, template, MVR v10, MVR-xchange)', async () => {
  const { stage, mappingId, pixelMapId } = makeSampleStageV31();

  // 1. hasStageAvContent & pruneStageAv preserve pixelMaps-only configs
  const pmOnly = { pixelMaps: stage.av.pixelMaps };
  assert.equal(hasStageAvContent(pmOnly), true);
  assert.equal(pruneStageAv(pmOnly)?.pixelMaps?.length, 1);

  // 2. removeStageWall preserves pixelMaps
  const afterWallDel = removeStageWall(BASE_RIG, stage, 'floor-pitch');
  assert.equal(afterWallDel?.av?.pixelMaps?.length, 1);
  assert.equal(afterWallDel?.av?.videoMappings?.[0]?.receivers.length, 1);

  // 3. removeAvVideoMappingFromStage keeps pixelMaps & clears deleted source.mappingId cleanly
  const { nextStage: afterMapDel, removedCueCount } = removeAvVideoMappingFromStage(stage, mappingId);
  assert.equal(removedCueCount, 1);
  assert.equal(afterMapDel.av?.pixelMaps?.length, 1);
  assert.equal(afterMapDel.av?.pixelMaps?.[0]?.source.mappingId, undefined);

  // Dangling pixelMap source.mappingId surfaces non-fatal warning
  const danglingStage = structuredClone(stage);
  danglingStage.av.pixelMaps[0].source.mappingId = 'A3000000-0000-4000-8000-000000009999';
  const warns = collectAvDanglingRefWarnings(danglingStage);
  assert.ok(warns.some((w) => w.kind === 'pixel-map-source-mapping'));

  // 4. Production template preserves livePlaceholder + pixelMaps, strips media source, remints all UUIDs (incl. dangling mappingId)
  const v31Show = await makeShowFileAsync(BASE_RIG, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, danglingStage);
  const tpl = await createProductionTemplate(v31Show, { name: 'AV v31 Template' });
  assert.equal(tpl.show.stage?.av?.videoMappings?.[0]?.source, undefined);
  assert.deepEqual(tpl.show.stage?.av?.videoMappings?.[0]?.livePlaceholder, { kind: 'camera', label: 'Stage Cam A' });
  assert.equal(tpl.show.stage?.av?.pixelMaps?.length, 1);
  const inst = remapProductionTemplateShow(tpl.show);
  assert.notEqual(inst.show.stage?.av?.pixelMaps?.[0]?.id, pixelMapId);
  assert.notEqual(inst.show.stage?.av?.pixelMaps?.[0]?.source.mappingId, 'A3000000-0000-4000-8000-000000009999');

  // 5. MVR v10 round-trip + v9 smuggling rejection + MVR-xchange < v10 preservation with review finding
  const exportedV10 = exportMvr(BASE_RIG, stage, '1');
  const importedV10 = importMvr(exportedV10);
  assert.equal(importedV10.report.payloadVersion, 10);
  assert.deepEqual(importedV10.stage?.av?.videoMappings?.[0]?.livePlaceholder, { kind: 'camera', label: 'Stage Cam A' });
  assert.equal(importedV10.stage?.av?.pixelMaps?.length, 1);

  // Build a v9 peer export (same mapping ID, no v31 fields) and review against local v31 desk
  const v9Stage = structuredClone(stage);
  delete v9Stage.av.videoMappings[0].livePlaceholder;
  delete v9Stage.av.pixelMaps;
  const exportedV9 = exportMvr(BASE_RIG, v9Stage, '1');
  assert.equal(importMvr(exportedV9).report.payloadVersion, 9);

  const proposal = await createMvrXchangeProposal(
    exportedV9,
    {
      showId: 'show-1', localDocumentRevision: 1, peerSessionId: 'peer-1',
      commitUuid: '11111111-1111-4111-8111-111111111111', fileName: 'peer-v9.mvr', comment: 'v9 peer',
      fileSize: exportedV9.byteLength,
    },
    { rig: BASE_RIG, stage, cues: [], look: INITIAL_SHOW_STATE, screen: { kind: 'none', name: '' } },
  );
  assert.ok(proposal.report.findings.some((f) => f.code === 'av-preserved'), 'review must report local v31 preservation');
  const resolved = resolveMvrXchangeProposal(proposal, 'show-1', 1, {});
  assert.deepEqual(resolved.stage?.av?.videoMappings?.[0]?.livePlaceholder, { kind: 'camera', label: 'Stage Cam A' });
  assert.equal(resolved.stage?.av?.pixelMaps?.length, 1);

  // Privacy sentinel check: serialized v31 show, template, and MVR contain zero device IDs or stream URLs
  for (const text of [JSON.stringify(v31Show), JSON.stringify(tpl.show), JSON.stringify(importedV10.stage)]) {
    assert.doesNotMatch(text, /deviceId|groupId|window:\d+|Secret USB Capture/i);
  }
});

test('AvLiveCaptureManager drives multiple surfaces (incl. pitched A1 wall), restores fallback & anchored transport, enforces privacy mask, and tears down on every lifecycle event', async () => {
  const dom = installFakeDomForLiveVideo();
  try {
    const mainMat = makeLedMat();
    const pitchMat = makeLedMat();
    const borrowed = new Map();
    const scene = new THREE.Scene();
    const { stage, mappingId } = makeSampleStageV31();
    let wokeStandby = 0;

    const host = new AvRuntimeHost(scene, {
      getLedMaterialForWall: (id) => (id === 'main-led' ? mainMat : id === 'floor-pitch' ? pitchMat : undefined),
      setWallBorrowedTexture: (id, tex) => { borrowed.set(id, tex); },
      resolveMediaByName: (name) => ({ kind: 'video', url: `blob:${name}` }),
      onLiveCaptureActive: () => { wokeStandby++; },
    });
    host.sync(BASE_RIG, stage, true);

    // Record anchored transport on the recorded fallback before starting live capture
    const anchorMs = performance.now() - 12_000;
    host.syncSecondaryStates({ [mappingId]: { kind: 'video', name: 'fallback-loop.mp4', playing: true, offsetSeconds: 5 } }, anchorMs);
    const recordedTex = borrowed.get('main-led');
    assert.ok(recordedTex);

    const mgr = new AvLiveCaptureManager();
    let canEdit = true;
    let mainWallClaimed = 0;
    const statuses = [];
    const deviceListeners = new Set();

    // 1. Pitch Viewer (canEdit = false) is strictly refused BEFORE calling mediaDevices
    let mediaCalls = 0;
    canEdit = false;
    const deniedViewer = await mgr.start(mappingId, 'window', {
      canEdit: () => canEdit,
      mediaDevices: {
        getDisplayMedia: async () => { mediaCalls++; return makeFakeStream(makeFakeTrack()); },
        getUserMedia: async () => { mediaCalls++; return makeFakeStream(makeFakeTrack()); },
        enumerateDevices: async () => [],
      },
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
      onStatus: (m) => statuses.push(m),
    });
    assert.equal(deniedViewer, false);
    assert.equal(mediaCalls, 0);

    // 2. Sprint 82 (Opus Invariant #8): Desktop sessions now proceed into getDisplayMedia / getUserMedia
    // (main-process permission handlers + explicit display chooser gate access instead of an early renderer block).
    canEdit = true;
    const prevWinDesktop = globalThis.window?.stageforgeDesktop;
    if (globalThis.window) globalThis.window.stageforgeDesktop = { setViewerMode() {} };
    try {
      for (const kind of ['window', 'camera']) {
        const deskTrack = makeFakeTrack(`desk-${kind}`, kind === 'camera' ? 'desk-cam-1' : '');
        const deskStream = makeFakeStream(deskTrack);
        const deskOk = await mgr.start(mappingId, kind, {
          canEdit: () => true,
          mediaDevices: {
            getDisplayMedia: async () => { mediaCalls++; return deskStream; },
            getUserMedia: async () => { mediaCalls++; return deskStream; },
            enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'desk-cam-1', label: 'Desk Cam' }],
            addEventListener: () => {},
            removeEventListener: () => {},
          },
          ensureAvHost: async () => host,
          getMapping: () => stage.av.videoMappings[0],
          onStatus: (m) => statuses.push(m),
        });
        assert.equal(deskOk, true);
        mgr.stop(mappingId);
        assert.equal(deskTrack.readyState, 'ended');
      }
      assert.equal(mediaCalls, 2);
      assert.equal(wokeStandby, 2);
      wokeStandby = 0;
      mainWallClaimed = 0;
    } finally {
      if (globalThis.window) {
        if (prevWinDesktop === undefined) delete globalThis.window.stageforgeDesktop;
        else globalThis.window.stageforgeDesktop = prevWinDesktop;
      }
    }

    // 3. Start mocked live window stream -> ONE shared VideoTexture drives main-led AND pitched floor-pitch!
    const winTrack = makeFakeTrack('win-1', '');
    const winStream = makeFakeStream(winTrack);
    const mediaMock = {
      getDisplayMedia: async () => winStream,
      getUserMedia: async () => makeFakeStream(camTrack),
      enumerateDevices: async () => currentDevices,
      addEventListener: (_ev, fn) => deviceListeners.add(fn),
      removeEventListener: (_ev, fn) => deviceListeners.delete(fn),
    };
    let camTrack = makeFakeTrack('cam-1', 'cam-id-1');
    let currentDevices = [{ kind: 'videoinput', deviceId: 'cam-id-1', label: 'OBS Virtual Camera' }];

    const okWin = await mgr.start(mappingId, 'window', {
      canEdit: () => canEdit,
      mediaDevices: mediaMock,
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
      onClaimMainWall: () => { mainWallClaimed++; },
      onStatus: (m) => statuses.push(m),
    });
    assert.equal(okWin, true);
    assert.equal(mainWallClaimed, 1, 'claiming main-led must release legacy main live wall');
    assert.equal(wokeStandby, 1, 'live mapped video must wake viewport standby');
    assert.equal(mgr.getSnapshot().activeCount, 1);
    const liveTexMain = borrowed.get('main-led');
    const liveTexPitch = borrowed.get('floor-pitch');
    assert.equal(liveTexMain, liveTexPitch, 'main-led and pitched floor wall must share ONE live VideoTexture');
    assert.equal(host.diagnostics()[0].sourceKind, 'live');

    // 4. Opus Fix #1: AI captureJpeg privacy mask swaps ALL live walls (main + secondary) to black and restores cleanly
    host.setLiveCaptureMasked(true);
    assert.notEqual(borrowed.get('main-led'), liveTexMain);
    assert.notEqual(borrowed.get('floor-pitch'), liveTexPitch);
    assert.equal(borrowed.get('main-led'), borrowed.get('floor-pitch'));
    host.setLiveCaptureMasked(false);
    assert.equal(borrowed.get('main-led'), liveTexMain);
    assert.equal(borrowed.get('floor-pitch'), liveTexPitch);

    // 5. Switch from live window to live camera -> previous window track stopped AFTER commit!
    const okCam = await mgr.start(mappingId, 'camera', {
      canEdit: () => canEdit,
      mediaDevices: mediaMock,
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
      onStatus: (m) => statuses.push(m),
    });
    assert.equal(okCam, true);
    assert.equal(winTrack.stopCalls, 1, 'previous live stream tracks must be stopped after replacement commits');
    assert.equal(mgr.getSnapshot().sessions[0].kind, 'camera');

    // 6. Track ended stops session, restores recorded fallback, and reapplies anchored transport (~17 s)
    camTrack.emitEnded();
    assert.equal(mgr.getSnapshot().activeCount, 0);
    assert.equal(host.diagnostics()[0].sourceKind, 'video');
    assert.ok(host.diagnostics()[0].currentTime >= 16, `expected anchored recorded transport >= 16 s, got ${host.diagnostics()[0].currentTime}`);

    // 7. Permission denial leaves recorded fallback intact
    const denyMedia = {
      ...mediaMock,
      getUserMedia: async () => { throw new DOMException('Denied', 'NotAllowedError'); },
    };
    const okDeny = await mgr.start(mappingId, 'camera', {
      canEdit: () => true,
      mediaDevices: denyMedia,
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
      onStatus: (m) => statuses.push(m),
    });
    assert.equal(okDeny, false);
    assert.equal(host.diagnostics()[0].sourceKind, 'video');

    // 8. Late grant after Pitch Viewer switch stops tracks immediately without committing
    const lateTrack = makeFakeTrack('late-1', 'cam-late');
    let resolveLate;
    const latePromise = mgr.start(mappingId, 'window', {
      canEdit: () => canEdit,
      mediaDevices: {
        ...mediaMock,
        getDisplayMedia: () => new Promise((r) => { resolveLate = r; }),
      },
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
    });
    canEdit = false;
    resolveLate(makeFakeStream(lateTrack));
    assert.equal(await latePromise, false);
    assert.equal(lateTrack.stopCalls, 1, 'late permission grant in read-only mode must stop tracks immediately');
    assert.equal(mgr.getSnapshot().activeCount, 0);

    // 9. pagehide stops active tracks; mapping deletion & last wall removal stop tracks so Undo never revives live
    canEdit = true;
    const phTrack = makeFakeTrack('ph-1', '');
    await mgr.start(mappingId, 'window', {
      canEdit: () => true,
      mediaDevices: { ...mediaMock, getDisplayMedia: async () => makeFakeStream(phTrack) },
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
    });
    assert.equal(mgr.getSnapshot().activeCount, 1);
    globalThis.window.emit('pagehide');
    assert.equal(phTrack.stopCalls, 1);
    assert.equal(mgr.getSnapshot().activeCount, 0);

    const wallTrack = makeFakeTrack('wall-1', '');
    await mgr.start(mappingId, 'window', {
      canEdit: () => true,
      mediaDevices: { ...mediaMock, getDisplayMedia: async () => makeFakeStream(wallTrack) },
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
    });
    mgr.reconcileMappings(stage.av.videoMappings, new Set()); // all walls removed
    assert.equal(wallTrack.stopCalls, 1);
    assert.equal(mgr.getSnapshot().activeCount, 0);

    // 10. Unlinked livePlaceholder WITHOUT recorded source shows 'live-unlinked' slate (NOT calibration test card)
    const unlinkedStage = structuredClone(stage);
    delete unlinkedStage.av.videoMappings[0].source;
    host.sync(BASE_RIG, unlinkedStage, true);
    assert.equal(host.diagnostics()[0].sourceKind, 'live-unlinked');
    assert.equal(host.getLiveSampleSource(mappingId), null, 'unlinked placeholder must return null sample source (dark in Sprint 65)');

    // 11. Sonnet QA L1: Track ending during ensureAvHost await must reject without committing dead session
    const dyingTrack = makeFakeTrack('dying-1', '');
    const okDying = await mgr.start(mappingId, 'window', {
      canEdit: () => true,
      mediaDevices: { ...mediaMock, getDisplayMedia: async () => makeFakeStream(dyingTrack) },
      ensureAvHost: async () => {
        dyingTrack.emitEnded();
        return host;
      },
      getMapping: () => stage.av.videoMappings[0],
    });
    assert.equal(okDying, false);
    assert.equal(dyingTrack.stopCalls, 1);
    assert.equal(mgr.getSnapshot().activeCount, 0);

    // 12. Sonnet QA L2 / Recheck M1: Transactional commit rollback keeps previous active session & host consistent on throw
    const activePrevTrack = makeFakeTrack('prev-live-1', '');
    await mgr.start(mappingId, 'window', {
      canEdit: () => true,
      mediaDevices: { ...mediaMock, getDisplayMedia: async () => makeFakeStream(activePrevTrack) },
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
    });
    assert.equal(mgr.getSnapshot().activeCount, 1);

    const throwTrack = makeFakeTrack('throw-1', '');
    const origSync = host.mappings.sync.bind(host.mappings);
    let failOnce = true;
    host.mappings.sync = (list) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Simulated mid-commit sync failure');
      }
      return origSync(list);
    };
    const okThrow = await mgr.start(mappingId, 'window', {
      canEdit: () => true,
      mediaDevices: { ...mediaMock, getDisplayMedia: async () => makeFakeStream(throwTrack) },
      ensureAvHost: async () => host,
      getMapping: () => stage.av.videoMappings[0],
    });
    host.mappings.sync = origSync;
    assert.equal(okThrow, false);
    assert.equal(throwTrack.stopCalls, 1, 'failed replacement track must be stopped');
    assert.equal(activePrevTrack.stopCalls, 0, 'previous active live stream must survive a failed replacement commit');
    assert.equal(mgr.getSnapshot().activeCount, 1);
    assert.equal(host.hasActiveLiveCapture(), true);
    assert.equal(host.diagnostics()[0].sourceKind, 'live');
    mgr.stopAll();
    assert.equal(activePrevTrack.stopCalls, 1);
    assert.equal(host.hasActiveLiveCapture(), false);

    mgr.dispose();
    host.dispose();
  } finally {
    dom.restore();
  }
});

function pendingShareHarness(t) {
  const original = globalThis.document;
  globalThis.document = {
    createElement: () => Object.assign(new EventTarget(), { readyState: 2, play: async () => {}, pause() {} }),
  };
  const manager = new AvLiveCaptureManager();
  t.after(() => {
    manager.dispose();
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  });
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop() { this.readyState = 'ended'; } });
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  const mapping = { id: 'id', label: 'wall', receivers: [{ wallId: 'aux' }] };
  const commits = { count: 0 };
  const host = { commitLiveStream() { commits.count++; }, clearLiveStream() {}, getMappingReceiverWallIds: () => ['aux'] };
  return { manager, track, stream, mapping, commits, host };
}

test('V1: delete then Undo while permission is pending never commits the old share', async (t) => {
  const { manager, track, stream, mapping, commits, host } = pendingShareHarness(t);
  const permission = Promise.withResolvers();
  const opening = manager.start('id', 'window', {
    canEdit: () => true, mediaDevices: { getDisplayMedia: () => permission.promise },
    ensureAvHost: async () => host, getMapping: () => mapping,
  });
  manager.reconcileMappings([{ ...mapping, id: 'second' }], new Set(['aux']));
  manager.reconcileMappings([mapping], new Set(['aux']));
  permission.resolve(stream);
  assert.deepEqual(
    { opened: await opening, commits: commits.count, state: track.readyState, active: manager.getSnapshot().activeCount },
    { opened: false, commits: 0, state: 'ended', active: 0 },
  );
});

test('V1: delete then Undo while the AV host is still loading never commits and ends the track', async (t) => {
  const { manager, track, stream, mapping, commits, host } = pendingShareHarness(t);
  const hostReady = Promise.withResolvers();
  const opening = manager.start('id', 'window', {
    canEdit: () => true, mediaDevices: { getDisplayMedia: async () => stream },
    ensureAvHost: () => hostReady.promise, getMapping: () => mapping,
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  manager.reconcileMappings([], new Set(['aux']));
  manager.reconcileMappings([mapping], new Set(['aux']));
  hostReady.resolve(host);
  assert.deepEqual(
    { opened: await opening, commits: commits.count, state: track.readyState, active: manager.getSnapshot().activeCount },
    { opened: false, commits: 0, state: 'ended', active: 0 },
  );
});

test('V1: losing the last receiver aborts a pending share, while a still-attached mapping is untouched', async (t) => {
  const { manager, track, stream, mapping, commits, host } = pendingShareHarness(t);
  const permission = Promise.withResolvers();
  const opening = manager.start('id', 'window', {
    canEdit: () => true, mediaDevices: { getDisplayMedia: () => permission.promise },
    ensureAvHost: async () => host, getMapping: () => mapping,
  });
  manager.reconcileMappings([mapping], new Set(['aux']));
  manager.reconcileMappings([mapping], new Set(['other-wall']));
  permission.resolve(stream);
  assert.deepEqual({ opened: await opening, commits: commits.count, state: track.readyState }, { opened: false, commits: 0, state: 'ended' });
});
