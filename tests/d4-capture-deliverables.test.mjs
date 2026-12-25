import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

let savedShotsMod;
let capabilitiesMod;
let stillMod;
let recorderMod;
let sessionMod;

try {
  savedShotsMod = await vite.ssrLoadModule('/src/data/savedShots.ts');
  capabilitiesMod = await vite.ssrLoadModule('/src/capture/recordingCapabilities.ts');
  stillMod = await vite.ssrLoadModule('/src/capture/stillCapture.ts');
  recorderMod = await vite.ssrLoadModule('/src/capture/realtimeRecorder.ts');
  sessionMod = await vite.ssrLoadModule('/src/capture/captureSession.ts');
} finally {
  await vite.close();
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('savedShots enforces 12-shot cap, document isolation, ortho viewMode/zoom, rename/delete, and hostile payload sanitization', () => {
  const {
    addSavedShot,
    deleteSavedShot,
    loadSavedShots,
    MAX_SAVED_SHOTS,
    parseSavedShotsStore,
    renameSavedShot,
    SAVED_SHOTS_STORAGE_KEY,
    saveSavedShots,
  } = savedShotsMod;

  const storage = createMemoryStorage();
  let shots = [];
  for (let i = 0; i < MAX_SAVED_SHOTS; i++) {
    const orthoModes = ['ortho-top', 'ortho-front', 'ortho-side'];
    const isOrtho = i % 2 === 1;
    const res = addSavedShot(shots, {
      name: `Shot ${i + 1}`,
      position: [i, 4, 20],
      target: [0, 2, 0],
      fov: 52,
      projection: isOrtho ? 'orthographic' : 'perspective',
      viewMode: isOrtho ? orthoModes[i % 3] : 'perspective',
      zoom: isOrtho ? 1.75 : 1,
    }, 1000 + i);
    assert.equal(res.ok, true);
    shots = res.shots;
  }
  assert.equal(shots.length, MAX_SAVED_SHOTS);
  assert.equal(shots[1].viewMode, 'ortho-front');
  assert.equal(shots[1].zoom, 1.75);

  // 13th shot is rejected cleanly.
  const overflow = addSavedShot(shots, {
    name: 'Overflow',
    position: [0, 5, 10],
    target: [0, 0, 0],
    fov: 50,
    projection: 'perspective',
  }, 9999);
  assert.equal(overflow.ok, false);

  assert.equal(saveSavedShots('doc-a', shots, storage), true);
  const loadedA = loadSavedShots('doc-a', storage);
  assert.equal(loadedA.length, MAX_SAVED_SHOTS);
  assert.equal(loadedA[1].viewMode, 'ortho-front');
  assert.equal(loadedA[1].zoom, 1.75);
  assert.equal(loadSavedShots('doc-b', storage).length, 0);

  // Document B gets its own independent shot list without clobbering Document A.
  const docBAdded = addSavedShot([], {
    name: 'Detroit Front',
    position: [1, 2, 3],
    target: [0, 1, 0],
    fov: 60,
    projection: 'perspective',
  }, 5000);
  assert.equal(docBAdded.ok, true);
  assert.equal(saveSavedShots('doc-b', docBAdded.shots, storage), true);
  assert.equal(loadSavedShots('doc-a', storage).length, MAX_SAVED_SHOTS);
  assert.equal(loadSavedShots('doc-b', storage)[0].name, 'Detroit Front');

  // Rename and delete preserve remaining items cleanly.
  const renamed = renameSavedShot(shots, shots[0].id, '  Main   FOH  ');
  assert.equal(renamed[0].name, 'Main FOH');
  const deleted = deleteSavedShot(renamed, shots[1].id);
  assert.equal(deleted.length, MAX_SAVED_SHOTS - 1);

  // Document key migration preserves shots when a show is renamed without overwriting existing target shots.
  assert.equal(savedShotsMod.migrateSavedShotsDocumentKey('doc-b', 'doc-b-renamed', storage), true);
  assert.equal(loadSavedShots('doc-b-renamed', storage)[0].name, 'Detroit Front');
  assert.equal(savedShotsMod.migrateSavedShotsDocumentKey('doc-a', 'doc-b-renamed', storage), false);

  // Hostile payloads sanitize safely without throwing.
  const parsed = parseSavedShotsStore({
    version: 1,
    byDocument: {
      'doc-x': [
        { id: 'bad-nan', name: 'Bad', position: [NaN, 1, 2], target: [0, 0, 0], fov: 50, projection: 'perspective' },
        { id: 'good-1', name: '   ', position: [1, 2, 3], target: [4, 5, 6], fov: 999, projection: 'weird', viewMode: 'ortho-side', zoom: 999 },
        { id: 'good-1', name: 'Duplicate ID', position: [9, 9, 9], target: [0, 0, 0], fov: 40, projection: 'perspective' },
      ],
    },
  });
  assert.equal(parsed.byDocument['doc-x'].length, 1);
  assert.equal(parsed.byDocument['doc-x'][0].id, 'good-1');
  assert.equal(parsed.byDocument['doc-x'][0].fov, 110);
  assert.equal(parsed.byDocument['doc-x'][0].viewMode, 'ortho-side');
  assert.equal(parsed.byDocument['doc-x'][0].projection, 'orthographic');
  assert.equal(parsed.byDocument['doc-x'][0].zoom, 20);
  assert.equal(SAVED_SHOTS_STORAGE_KEY, 'stageforge.shots.v1');
});

test('recordingCapabilities probes strictly MP4 H.264/AAC -> WebM VP8/Opus -> browser default -> unavailable with honest codec labels and zero UA sniffing', async () => {
  const { extensionForVideoMime, formatLabelForRecording, probeRecordingCapabilities } = capabilitiesMod;
  const src = fs.readFileSync(path.resolve('src/capture/recordingCapabilities.ts'), 'utf8');
  assert.doesNotMatch(src, /navigator\.userAgent|navigator\.vendor|userAgentData/i, 'must never sniff browser UA');

  // Honest labels only claim codecs that were explicitly confirmed (M1).
  assert.equal(formatLabelForRecording('mp4-h264', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', true), 'H.264 / AAC MP4');
  assert.equal(formatLabelForRecording('mp4-h264', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', false), 'H.264 MP4');
  assert.equal(formatLabelForRecording('mp4-h264', 'video/mp4', true), 'MP4 (browser-selected codecs)');
  assert.equal(formatLabelForRecording('webm-vp8', 'video/webm;codecs=vp8,opus', true), 'VP8 / Opus WebM');
  assert.equal(formatLabelForRecording('webm-vp8', 'video/webm', true), 'WebM (browser-selected codecs)');

  // Tier 1: MP4 wins only when isTypeSupported + real encode + real decode + canPlayType all succeed.
  const mp4 = await probeRecordingCapabilities({
    hasMediaRecorder: true,
    hasCaptureStream: true,
    isTypeSupported: (m) => m.startsWith('video/mp4'),
    canPlayType: (m) => m.startsWith('video/mp4'),
    runEncodeProbe: async (m) => ({ ok: true, actualMimeType: m ?? 'video/mp4', bytes: 1024, probedWithAudio: true, decodedOk: true }),
  });
  assert.equal(mp4.available, true);
  assert.equal(mp4.tier, 'mp4-h264');
  assert.equal(mp4.extension, 'mp4');
  assert.equal(mp4.label, 'H.264 / AAC MP4');

  // Tier 2: MP4 fails decode check -> falls through cleanly to VP8 WebM.
  const webm = await probeRecordingCapabilities({
    hasMediaRecorder: true,
    hasCaptureStream: true,
    isTypeSupported: () => true,
    canPlayType: () => true,
    runEncodeProbe: async (m) => ({
      ok: true,
      actualMimeType: m ?? 'video/webm',
      bytes: 512,
      probedWithAudio: true,
      decodedOk: !String(m).startsWith('video/mp4'),
    }),
  });
  assert.equal(webm.available, true);
  assert.equal(webm.tier, 'webm-vp8');
  assert.equal(webm.extension, 'webm');
  assert.equal(webm.label, 'VP8 / Opus WebM');

  // Tier 3: Neither MP4 nor WebM isTypeSupported -> browser default probe succeeds and derives extension from resulting MIME.
  const fallback = await probeRecordingCapabilities({
    hasMediaRecorder: true,
    hasCaptureStream: true,
    isTypeSupported: () => false,
    canPlayType: () => false,
    runEncodeProbe: async (m) => (m === null ? { ok: true, actualMimeType: 'video/x-matroska;codecs=avc1', bytes: 777, decodedOk: true } : { ok: false, actualMimeType: '', bytes: 0 }),
  });
  assert.equal(fallback.available, true);
  assert.equal(fallback.tier, 'browser-default');
  assert.equal(fallback.extension, 'mkv');

  // Tier 4: All encode probes fail -> unavailable, PNG stills remain available.
  const unavailable = await probeRecordingCapabilities({
    hasMediaRecorder: true,
    hasCaptureStream: true,
    isTypeSupported: () => true,
    canPlayType: () => true,
    runEncodeProbe: async () => ({ ok: false, actualMimeType: '', bytes: 0, decodedOk: false }),
  });
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.tier, 'unavailable');
  assert.match(unavailable.reason ?? '', /PNG stills/i);

  assert.equal(extensionForVideoMime('video/mp4;codecs=avc1.42E01E,mp4a.40.2'), 'mp4');
  assert.equal(extensionForVideoMime('video/webm;codecs=vp8,opus'), 'webm');
});

test('stillCapture capability estimator accurately accounts for depth buffers + enlarged canvas under 256 MiB RT cap', () => {
  const { evaluateStillResolutionCapability, STILL_MAX_EXTRA_RT_BYTES } = stillMod;

  // 1080p with composer color+depth + canvas + half-res bloom (~74 MiB <= 256 MiB).
  const hd = evaluateStillResolutionCapability({
    width: 1920,
    height: 1080,
    bloomActive: true,
    maxTextureSize: 4096,
    maxRenderbufferSize: 4096,
  });
  assert.equal(hd.allowed, true);
  assert.equal(hd.bloomMode, 'half');
  assert.ok(hd.estimatedRtBytes > 65 * 1024 * 1024);
  assert.ok(hd.estimatedRtBytes <= STILL_MAX_EXTRA_RT_BYTES);

  // 4K counts composer color+depth + enlarged canvas (~253.1 MiB) and drops bloom to 'off' to stay honestly <= 256 MiB (M2).
  const uhd = evaluateStillResolutionCapability({
    width: 3840,
    height: 2160,
    bloomActive: true,
    maxTextureSize: 8192,
    maxRenderbufferSize: 8192,
  });
  assert.equal(uhd.allowed, true);
  assert.equal(uhd.bloomMode, 'off');
  assert.ok(uhd.estimatedRtBytes > 250 * 1024 * 1024);
  assert.ok(uhd.estimatedRtBytes <= STILL_MAX_EXTRA_RT_BYTES);

  const blockedByGpu = evaluateStillResolutionCapability({
    width: 3840,
    height: 2160,
    bloomActive: true,
    maxTextureSize: 2048,
    maxRenderbufferSize: 2048,
  });
  assert.equal(blockedByGpu.allowed, false);
  assert.match(blockedByGpu.reason ?? '', /MAX_TEXTURE_SIZE/i);

  const blockedByCap = evaluateStillResolutionCapability({
    width: 5120,
    height: 2880,
    bloomActive: true,
    maxTextureSize: 16384,
    maxRenderbufferSize: 16384,
  });
  assert.equal(blockedByCap.allowed, false);
  assert.match(blockedByCap.reason ?? '', /256 MiB/i);
});

test('realtimeRecorder bounds dimensions strictly to <= 1920x1080 even integers', () => {
  const { computeBoundedRecordingDimensions, MAX_VIDEO_HEIGHT, MAX_VIDEO_WIDTH } = recorderMod;

  const from4k = computeBoundedRecordingDimensions(3840, 2160);
  assert.deepEqual(from4k, { width: 1920, height: 1080 });

  const odd = computeBoundedRecordingDimensions(1281, 721);
  assert.deepEqual(odd, { width: 1280, height: 720 });

  const tall = computeBoundedRecordingDimensions(2000, 2000);
  assert.ok(tall.width <= MAX_VIDEO_WIDTH && tall.height <= MAX_VIDEO_HEIGHT);
  assert.equal(tall.width % 2, 0);
  assert.equal(tall.height % 2, 0);
});

test('CaptureSessionCoordinator enforces VR/SBS block, single-session exclusivity, and releases interlock in finally on error', async () => {
  const { CaptureSessionCoordinator, sanitizeCaptureFilenameBase } = sessionMod;
  let acquired = 0;
  let released = 0;
  const coordinator = new CaptureSessionCoordinator({
    acquireCaptureInterlock: async () => { acquired++; },
    releaseCaptureInterlock: () => { released++; },
  });

  // Blocked cleanly when VR or SBS stereo mode is active (M5).
  await assert.rejects(
    () => coordinator.runStillCapture({
      renderer: null,
      scene: null,
      camera: null,
      post: null,
      container: null,
      getRenderSettings: () => ({}),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0,
      isViewportInStandby: () => false,
      isContextLost: () => false,
      getCaptureBlockedReason: () => 'Exit Side-by-Side 3D stereo mode before capturing.',
      getLinkedHighlight: () => null,
      setViewportHeight: () => {},
      renderCurrentFrame: () => {},
      restoreViewport: () => {},
    }, '1080p'),
    /Side-by-Side 3D stereo/i,
  );
  assert.equal(acquired, 1);
  assert.equal(released, 1);
  assert.equal(coordinator.isBusy(), false);
  assert.equal(sanitizeCaptureFilenameBase('  Detroit: Fox Theatre! '), 'detroit-fox-theatre');
});

test('DL13 lazy boundary: static source imports and built dist closures keep D4 capture/shots 100% lazy', () => {
  // Source-level guard (works even on a fresh checkout before build:web).
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const engineSrc = fs.readFileSync(path.resolve('src/engine/StageEngine.ts'), 'utf8');
  const kitSrc = fs.readFileSync(path.resolve('src/engine/engineStudioKit.ts'), 'utf8');
  assert.doesNotMatch(appSrc, /^import\s+(?!type\b).*?(?:CaptureExportModal|captureSession|stillCapture|realtimeRecorder|recordingCapabilities|savedShots)/m);
  assert.doesNotMatch(engineSrc, /^import\s+(?!type\b).*?(?:CaptureExportModal|captureSession|stillCapture|realtimeRecorder|recordingCapabilities|savedShots)/m);
  assert.doesNotMatch(kitSrc, /^import\s+(?!type\b).*?(?:CaptureExportModal|captureSession|stillCapture|realtimeRecorder|recordingCapabilities|savedShots)/m);

  // Built dist/ emitted chunk-graph guard when dist/ is present (also enforced unconditionally by scripts/check-bundle.mjs).
  const distDir = path.resolve('dist');
  if (!fs.existsSync(path.join(distDir, 'index.html')) || !fs.existsSync(path.join(distDir, 'xr-show.html'))) {
    return;
  }

  const collectStaticClosure = (htmlFile) => {
    const html = fs.readFileSync(path.join(distDir, htmlFile), 'utf8');
    const roots = [];
    for (const m of html.matchAll(/(?:src|href)="(?:\.?\/)?(assets\/[^"]+\.js)"/g)) {
      roots.push(m[1]);
    }
    const visited = new Set();
    const queue = [...roots];
    while (queue.length > 0) {
      const rel = queue.shift();
      if (!rel || visited.has(rel)) continue;
      visited.add(rel);
      const full = path.join(distDir, rel);
      if (!fs.existsSync(full)) continue;
      const code = fs.readFileSync(full, 'utf8');
      for (const m of code.matchAll(/(?:\bimport|\bexport)\s*(?:[^'"()]*?\bfrom\s*)?["'](\.{1,2}\/[^"']+\.js)["']/g)) {
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
        if (!visited.has(resolved)) queue.push(resolved);
      }
    }
    return [...visited];
  };

  const d4ForbiddenPattern = /(?:CaptureExportModal|captureSession|stillCapture|realtimeRecorder|recordingCapabilities|savedShots)/i;
  for (const entry of ['index.html', 'xr-show.html']) {
    const closure = collectStaticClosure(entry);
    assert.ok(closure.length > 0, `${entry} should resolve static JS chunks`);
    const leaked = closure.filter((asset) => d4ForbiddenPattern.test(asset));
    assert.deepEqual(leaked, [], `${entry} static startup closure must not load any D4 capture/shots chunk`);
    for (const rel of closure) {
      const code = fs.readFileSync(path.join(distDir, rel), 'utf8');
      assert.equal(code.includes('stageforge.shots.v1'), false, `${rel} in ${entry} startup must not inline savedShots`);
      assert.equal(code.includes('video/mp4;codecs=avc1.42E01E,mp4a.40.2'), false, `${rel} in ${entry} startup must not inline recordingCapabilities`);
      assert.equal(code.includes('Exceeds GPU MAX_TEXTURE_SIZE'), false, `${rel} in ${entry} startup must not inline stillCapture`);
      assert.equal(code.includes('Stage viewport is not ready for recording'), false, `${rel} in ${entry} startup must not inline realtimeRecorder`);
    }
  }

  const assetFiles = fs.readdirSync(path.join(distDir, 'assets'));
  assert.ok(assetFiles.some((f) => /^CaptureExportModal-.*\.js$/.test(f)), 'lazy CaptureExportModal chunk must be emitted');
  assert.ok(assetFiles.some((f) => /^captureSession-.*\.js$/.test(f)), 'lazy captureSession chunk must be emitted');
});

test('Sprint 177: captureUprightPreview widens lens, disables bloom, and restores renderer/camera/post even on throw', async () => {
  const THREE = await import('three');
  const origDoc = globalThis.document;
  const createdCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: () => {} }),
  };
  globalThis.document = { createElement: () => createdCanvas };
  try {
    const makeFakeHost = (shouldThrow) => {
      let pixelRatio = 2;
      let width = 800;
      let height = 600;
      const calls = [];
      const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 1000);
      const post = {
        camera,
        applySettings: (w, h, pr, settings) => calls.push(['applySettings', w, h, pr, settings.aa, settings.bloom]),
        setSize: (w, h, pr) => calls.push(['setSize', w, h, pr]),
      };
      const highlight = { visible: true };
      let renders = 0;
      const host = {
        renderer: {
          getPixelRatio: () => pixelRatio,
          setPixelRatio: (pr) => { pixelRatio = pr; calls.push(['setPixelRatio', pr]); },
          setSize: (w, h) => { width = w; height = h; calls.push(['setSizeRenderer', w, h]); },
          domElement: { width: 1600, height: 1200 },
          info: { reset: () => calls.push(['info.reset']) },
        },
        scene: {},
        camera,
        post,
        container: { clientWidth: 800, clientHeight: 600 },
        getRenderSettings: () => ({ aa: 'msaa', bloom: 'high' }),
        getRenderTier: () => 'high',
        getPrefersReducedMotion: () => false,
        getBloomStrength: () => 0.4,
        isViewportInStandby: () => false,
        isContextLost: () => false,
        getCaptureBlockedReason: () => null,
        getLinkedHighlight: () => highlight,
        setViewportHeight: (h) => calls.push(['setViewportHeight', h]),
        restoreViewport: () => calls.push(['restoreViewport']),
        renderCurrentFrame: () => {
          renders++;
          if (shouldThrow && renders === 1) throw new Error('boom');
        },
      };
      return { host, camera, highlight, calls, state: () => ({ pixelRatio, width, height }) };
    };

    const ok = makeFakeHost(false);
    const out = stillMod.captureUprightPreview(ok.host);
    assert.equal(out.width, 270);
    assert.equal(out.height, 480);
    assert.equal(ok.camera.fov, 45);
    assert.equal(ok.camera.aspect, 800 / 600);
    assert.equal(ok.state().pixelRatio, 2);
    assert.equal(ok.state().width, 800);
    assert.equal(ok.state().height, 600);
    assert.equal(ok.highlight.visible, true);
    const previewApply = ok.calls.find((c) => c[0] === 'applySettings');
    assert.deepEqual(previewApply, ['applySettings', 270, 480, 1, 'fxaa', 'off']);
    const restoreApply = ok.calls.findLast((c) => c[0] === 'applySettings');
    assert.deepEqual(restoreApply, ['applySettings', 800, 600, 2, 'msaa', 'high']);

    const bad = makeFakeHost(true);
    assert.throws(() => stillMod.captureUprightPreview(bad.host), /boom/);
    assert.equal(bad.camera.fov, 45);
    assert.equal(bad.camera.aspect, 800 / 600);
    assert.equal(bad.state().pixelRatio, 2);
    assert.equal(bad.state().width, 800);
    assert.equal(bad.state().height, 600);
    assert.equal(bad.highlight.visible, true);
  } finally {
    globalThis.document = origDoc;
  }
});
