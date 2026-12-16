import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const dmxPackets = require('../desktop/dmx-packets.cjs');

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

const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const BASE_RIG = Object.values(RIG_TEMPLATES).find((r) => r?.ledWall?.enabled);

const {
  ASYMMETRIC_TEST_COLOR_A,
  ASYMMETRIC_TEST_COLOR_B,
  AV_PIXEL_MAP_SENTINEL,
  createAsymmetricPixelTestRgba,
  createDefaultPixelMap,
  detectPixelMapOverlaps,
  PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS,
  resolvePixelMapAddresses,
  rgbToPixelChannelValues,
  samplePixelMapFromRgba,
} = await compiler.ssrLoadModule('/src/data/avPixelMap.ts');
const { AvPixelMapPreviewSampler } = await compiler.ssrLoadModule('/src/engine/avPixelMapPreview.ts');
const { computePixelMapExtent } = await compiler.ssrLoadModule('/src/data/avStageValidate.ts');
const { AvVideoMappingController } = await compiler.ssrLoadModule('/src/engine/avVideoMapping.ts');
const { makeShowFileAsync, parseShowFileAsync, preloadAllShowSchemas } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { ensureNativeStage } = await compiler.ssrLoadModule('/src/data/studioGeometry.ts');
const { buildPhysicalUniverses } = await compiler.ssrLoadModule('/src/dmx/physicalDmx.ts');
const { encodeEnttecProFrame } = await compiler.ssrLoadModule('/src/dmx/enttecPro.ts');

function sha256Lf(path) {
  const normalized = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function makeMap(overrides = {}) {
  return {
    id: 'A4000000-0000-4000-8000-000000000001',
    label: 'Test Pixel Map',
    source: { kind: 'test-pattern' },
    cols: 4,
    rows: 1,
    colorOrder: 'RGB',
    orientation: 'tl-row',
    serpentine: false,
    fixtureFootprint: { channels: 3, colorOffset: 0 },
    startUniverse: 2,
    startChannel: 505,
    universeBoundaryRule: 'no-split-pixel',
    enabled: true,
    ...overrides,
  };
}

function solidRgba(w, h, r, g, b) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

test('Sprint 65 keeps frozen show-v30 and show-v31 schemas untouched', () => {
  assert.equal(AV_PIXEL_MAP_SENTINEL, 'stageforge.av.pixelMap.v1');
  assert.equal(sha256Lf('src/schemas/show-v30.schema.json'), FROZEN_SHOW_V30_SHA256);
  assert.equal(sha256Lf('src/schemas/show-v31.schema.json'), FROZEN_SHOW_V31_SHA256);
});

test('Opus U2:505 boundary table: no-split-pixel, pack-contiguous, and new-universe-per-row match exact slots & computePixelMapExtent', () => {
  // 4×1 3-ch RGB starting U2:505 with 4 distinct pixels:
  // p0=(10,20,30), p1=(40,50,60), p2=(70,80,90), p3=(100,110,120)
  const rgba = new Uint8ClampedArray([
    10, 20, 30, 255,
    40, 50, 60, 255,
    70, 80, 90, 255,
    100, 110, 120, 255,
  ]);

  // 1. no-split-pixel: p0=U2:505-507, p1=U2:508-510, U2:511-512 stay 0, p2=U3:1-3, p3=U3:4-6
  const noSplitMap = makeMap({ universeBoundaryRule: 'no-split-pixel' });
  const noSplit = samplePixelMapFromRgba(noSplitMap, rgba, 4, 1);
  assert.equal(noSplit.layout.ok, true);
  assert.deepEqual(noSplit.layout.universes, [2, 3]);
  assert.equal(noSplit.layout.endUniverse, 3);
  assert.equal(noSplit.layout.endChannel, 6);
  assert.deepEqual(
    { u: noSplit.layout.endUniverse, ch: noSplit.layout.endChannel },
    { u: computePixelMapExtent(noSplitMap).endUniverse, ch: computePixelMapExtent(noSplitMap).endChannel },
  );

  const u2NoSplit = noSplit.universes.get(2);
  const u3NoSplit = noSplit.universes.get(3);
  assert.deepEqual(Array.from(u2NoSplit.slice(504, 512)), [10, 20, 30, 40, 50, 60, 0, 0]);
  assert.deepEqual(Array.from(u3NoSplit.slice(0, 6)), [70, 80, 90, 100, 110, 120]);

  // 2. pack-contiguous: p0=U2:505-507, p1=U2:508-510, p2=U2:511,512 + U3:1, p3=U3:2-4
  const packMap = makeMap({ universeBoundaryRule: 'pack-contiguous' });
  const packed = samplePixelMapFromRgba(packMap, rgba, 4, 1);
  assert.equal(packed.layout.ok, true);
  assert.deepEqual(packed.layout.universes, [2, 3]);
  assert.equal(packed.layout.endUniverse, 3);
  assert.equal(packed.layout.endChannel, 4);
  assert.deepEqual(
    { u: packed.layout.endUniverse, ch: packed.layout.endChannel },
    { u: computePixelMapExtent(packMap).endUniverse, ch: computePixelMapExtent(packMap).endChannel },
  );

  const u2Pack = packed.universes.get(2);
  const u3Pack = packed.universes.get(3);
  assert.deepEqual(Array.from(u2Pack.slice(504, 512)), [10, 20, 30, 40, 50, 60, 70, 80]);
  assert.deepEqual(Array.from(u3Pack.slice(0, 4)), [90, 100, 110, 120]);

  // 3. new-universe-per-row (4×2 row-major starting U2:505):
  // Line 0 crosses U2 -> U3 (ends U3:6); Line 1 MUST start on next unused universe U4:1 (ends U4:12)
  const perRowMap = makeMap({ rows: 2, universeBoundaryRule: 'new-universe-per-row' });
  const perRowLayout = resolvePixelMapAddresses(perRowMap);
  assert.equal(perRowLayout.ok, true);
  assert.deepEqual(perRowLayout.universes, [2, 3, 4]);
  assert.equal(perRowLayout.pixels[2].startUniverse, 3);
  assert.equal(perRowLayout.pixels[2].startChannel, 1);
  assert.equal(perRowLayout.pixels[4].startUniverse, 4);
  assert.equal(perRowLayout.pixels[4].startChannel, 1);
  assert.equal(perRowLayout.endUniverse, 4);
  assert.equal(perRowLayout.endChannel, 12);
  assert.deepEqual(
    { u: perRowLayout.endUniverse, ch: perRowLayout.endChannel },
    { u: computePixelMapExtent(perRowMap).endUniverse, ch: computePixelMapExtent(perRowMap).endChannel },
  );

  // 4. new-universe-per-row on column-major (`tl-col`, 2 cols × 4 rows) advances universe per wiring column
  const perColMap = makeMap({
    cols: 2,
    rows: 4,
    orientation: 'tl-col',
    universeBoundaryRule: 'new-universe-per-row',
  });
  const perColLayout = resolvePixelMapAddresses(perColMap);
  assert.equal(perColLayout.ok, true);
  assert.deepEqual(perColLayout.universes, [2, 3, 4]);
  assert.equal(perColLayout.pixels[4].col, 1);
  assert.equal(perColLayout.pixels[4].row, 0);
  assert.equal(perColLayout.pixels[4].startUniverse, 4);
  assert.equal(perColLayout.pixels[4].startChannel, 1);
});

test('4-channel dimmerOffset, RGBW/GRBW white extraction, unused channels, master scaling & blackout', () => {
  // 4-ch fixture: D@0, RGB@1 starting at U2:505 under no-split-pixel -> p0=U2:505-508, p1=U2:509-512, p2=U3:1-4
  const map4 = makeMap({
    cols: 3,
    rows: 1,
    colorOrder: 'RGB',
    fixtureFootprint: { channels: 4, colorOffset: 1, dimmerOffset: 0 },
    startUniverse: 2,
    startChannel: 505,
    universeBoundaryRule: 'no-split-pixel',
  });
  const rgba = solidRgba(3, 1, 240, 60, 20);
  const halfMaster = samplePixelMapFromRgba(map4, rgba, 3, 1, { masterLevel: 0.5, blackout: false });
  assert.equal(halfMaster.layout.pixels[0].startChannel, 505);
  assert.equal(halfMaster.layout.pixels[1].startChannel, 509);
  assert.equal(halfMaster.layout.pixels[2].startUniverse, 3);
  assert.equal(halfMaster.layout.pixels[2].startChannel, 1);
  // Dimmer = round(255 * 0.5) = 128; RGB stays UNSCALED (240, 60, 20)
  assert.deepEqual(Array.from(halfMaster.universes.get(2).slice(504, 512)), [128, 240, 60, 20, 128, 240, 60, 20]);
  assert.deepEqual(Array.from(halfMaster.universes.get(3).slice(0, 4)), [128, 240, 60, 20]);

  // Blackout sets EVERY byte (dimmer + RGB) strictly to 0
  const blacked = samplePixelMapFromRgba(map4, rgba, 3, 1, { masterLevel: 0.5, blackout: true });
  assert.equal(blacked.isDark, true);
  assert.equal(blacked.sourceStatus, 'blackout');
  assert.equal(blacked.universes.get(2).every((b) => b === 0), true);
  assert.equal(blacked.universes.get(3).every((b) => b === 0), true);

  // 5-ch RGBW without dimmer (ch 4 unused stays 0): W = min(240,60,20) = 20 -> R'=220, G'=40, B'=0, W=20
  const map5Rgbw = makeMap({
    cols: 1,
    rows: 1,
    colorOrder: 'RGBW',
    fixtureFootprint: { channels: 5, colorOffset: 0 },
    startUniverse: 3,
    startChannel: 1,
  });
  const rgbwFull = samplePixelMapFromRgba(map5Rgbw, solidRgba(1, 1, 240, 60, 20), 1, 1, { masterLevel: 1 });
  assert.deepEqual(Array.from(rgbwFull.universes.get(3).slice(0, 5)), [220, 40, 0, 20, 0]);

  // Without dimmer, master scales color channels
  const rgbwHalf = samplePixelMapFromRgba(map5Rgbw, solidRgba(1, 1, 240, 60, 20), 1, 1, { masterLevel: 0.5 });
  assert.deepEqual(Array.from(rgbwHalf.universes.get(3).slice(0, 5)), [110, 20, 0, 10, 0]);

  // GRB, BGR, GRBW ordering verification
  const grb = samplePixelMapFromRgba(makeMap({ cols: 1, rows: 1, colorOrder: 'GRB', startUniverse: 3, startChannel: 1 }), solidRgba(1, 1, 240, 60, 20), 1, 1);
  assert.deepEqual(Array.from(grb.universes.get(3).slice(0, 3)), [60, 240, 20]);

  const bgr = samplePixelMapFromRgba(makeMap({ cols: 1, rows: 1, colorOrder: 'BGR', startUniverse: 3, startChannel: 1 }), solidRgba(1, 1, 240, 60, 20), 1, 1);
  assert.deepEqual(Array.from(bgr.universes.get(3).slice(0, 3)), [20, 60, 240]);

  const grbw = samplePixelMapFromRgba(
    makeMap({
      cols: 1,
      rows: 1,
      colorOrder: 'GRBW',
      fixtureFootprint: { channels: 4, colorOffset: 0 },
      startUniverse: 3,
      startChannel: 1,
    }),
    solidRgba(1, 1, 240, 60, 20),
    1,
    1,
  );
  assert.deepEqual(Array.from(grbw.universes.get(3).slice(0, 4)), [40, 220, 0, 20]);

  // Direct rgbToPixelChannelValues blackout guard
  assert.deepEqual(rgbToPixelChannelValues(255, 255, 255, 'RGBW', true, 1, true), {
    R: 0, G: 0, B: 0, W: 0, D: 0, unused: 0,
  });
});

test('Asymmetric two-color test image uniquely distinguishes all 8 orientations, serpentine, crop & U2/U3 mapping', () => {
  const testRgba = createAsymmetricPixelTestRgba(64, 64);
  const orientations = ['tl-row', 'tr-row', 'bl-row', 'br-row', 'tl-col', 'tr-col', 'bl-col', 'br-col'];
  const expectedStartCorner = {
    'tl-row': [0, 0],
    'tr-row': [3, 0],
    'bl-row': [0, 1],
    'br-row': [3, 1],
    'tl-col': [0, 0],
    'tr-col': [3, 0],
    'bl-col': [0, 1],
    'br-col': [3, 1],
  };

  const signatures = new Set();
  for (const orientation of orientations) {
    const map = makeMap({
      cols: 4,
      rows: 2,
      orientation,
      serpentine: false,
      startUniverse: 2,
      startChannel: 505,
      universeBoundaryRule: 'no-split-pixel',
    });
    const frame = samplePixelMapFromRgba(map, testRgba, 64, 64);
    assert.deepEqual([frame.layout.pixels[0].col, frame.layout.pixels[0].row], expectedStartCorner[orientation]);
    const seq = [
      ...frame.universes.get(2).slice(504, 512),
      ...frame.universes.get(3).slice(0, 18),
    ].join(',');
    signatures.add(seq);
  }
  // All 8 orientations must produce 8 pairwise-distinct DMX byte sequences on 4×2
  assert.equal(signatures.size, 8);

  // Verify exact U2/U3 RGB bytes for tl-row non-serpentine vs serpentine
  const tlLinear = samplePixelMapFromRgba(
    makeMap({ cols: 4, rows: 2, orientation: 'tl-row', serpentine: false }),
    testRgba,
    64,
    64,
  );
  const tlSerp = samplePixelMapFromRgba(
    makeMap({ cols: 4, rows: 2, orientation: 'tl-row', serpentine: true }),
    testRgba,
    64,
    64,
  );
  // Row 0 = [A, A, B, B]; Row 1 = [A, B, B, B]
  // p0=U2:505-507 (A), p1=U2:508-510 (A), U2:511-512=0, p2=U3:1-3 (B), p3=U3:4-6 (B)
  assert.deepEqual(Array.from(tlLinear.universes.get(2).slice(504, 512)), [...ASYMMETRIC_TEST_COLOR_A, ...ASYMMETRIC_TEST_COLOR_A, 0, 0]);
  assert.deepEqual(Array.from(tlLinear.universes.get(3).slice(0, 6)), [...ASYMMETRIC_TEST_COLOR_B, ...ASYMMETRIC_TEST_COLOR_B]);
  // Linear Row 1: p4=(0,1)=A, p7=(3,1)=B
  assert.deepEqual(Array.from(tlLinear.universes.get(3).slice(6, 9)), [...ASYMMETRIC_TEST_COLOR_A]);
  assert.deepEqual(Array.from(tlLinear.universes.get(3).slice(15, 18)), [...ASYMMETRIC_TEST_COLOR_B]);
  // Serpentine Row 1 reverses: p4=(3,1)=B, p7=(0,1)=A
  assert.equal(tlSerp.layout.pixels[4].col, 3);
  assert.equal(tlSerp.layout.pixels[7].col, 0);
  assert.deepEqual(Array.from(tlSerp.universes.get(3).slice(6, 9)), [...ASYMMETRIC_TEST_COLOR_B]);
  assert.deepEqual(Array.from(tlSerp.universes.get(3).slice(15, 18)), [...ASYMMETRIC_TEST_COLOR_A]);

  // Crop verification (StageForge UV origin bottom-left: v1=1 top, v0=0 bottom):
  // Top-left crop (u:0..0.5, v:0.5..1) is strictly Color A; bottom-right crop (u:0.5..1, v:0..0.5) is strictly Color B
  const topLeftCrop = samplePixelMapFromRgba(
    makeMap({ cols: 2, rows: 2, crop: { u0: 0, v0: 0.5, u1: 0.5, v1: 1 }, startUniverse: 3, startChannel: 1 }),
    testRgba,
    64,
    64,
  );
  const bottomRightCrop = samplePixelMapFromRgba(
    makeMap({ cols: 2, rows: 2, crop: { u0: 0.5, v0: 0, u1: 1, v1: 0.5 }, startUniverse: 3, startChannel: 1 }),
    testRgba,
    64,
    64,
  );
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(topLeftCrop.pixelBytes[i].rgb, ASYMMETRIC_TEST_COLOR_A);
    assert.deepEqual(bottomRightCrop.pixelBytes[i].rgb, ASYMMETRIC_TEST_COLOR_B);
  }
});

test('Missing texture, unlinked/dangling mapping, slates, incomplete images, tainted canvas & <=15Hz budget', async () => {
  const sampler = new AvPixelMapPreviewSampler();

  // 1. Missing mapping ID renders strictly dark
  const missingMap = makeMap({ source: { kind: 'mapping', mappingId: 'D0000000-0000-4000-8000-000000000099' } });
  const fMissing = sampler.sample({
    map: missingMap,
    hasMapping: () => false,
    getLiveSampleSource: () => null,
    masterLevel: 1,
    blackout: false,
    nowMs: 0,
    force: true,
  });
  assert.equal(fMissing.isDark, true);
  assert.equal(fMissing.sourceStatus, 'missing-mapping');
  assert.equal(fMissing.universes.get(2).every((b) => b === 0), true);
  assert.equal(fMissing.universes.get(3).every((b) => b === 0), true);

  // 2. Existing mapping whose live/media source is missing (getLiveSampleSource returns null) renders dark
  const fNoMedia = sampler.sample({
    map: missingMap,
    hasMapping: () => true,
    getLiveSampleSource: () => null,
    masterLevel: 1,
    blackout: false,
    nowMs: 100,
    force: true,
  });
  assert.equal(fNoMedia.isDark, true);
  assert.equal(fNoMedia.sourceStatus, 'missing-media');
  assert.equal(fNoMedia.universes.get(2).every((b) => b === 0), true);

  // 3. Disabled map renders strictly dark even on test-pattern
  const fDisabled = sampler.sample({
    map: makeMap({ enabled: false }),
    masterLevel: 1,
    blackout: false,
    nowMs: 200,
    force: true,
  });
  assert.equal(fDisabled.isDark, true);
  assert.equal(fDisabled.sourceStatus, 'disabled');
  assert.equal(fDisabled.universes.get(2).every((b) => b === 0), true);

  // 4. Tainted cross-origin canvas throwing SecurityError in getImageData renders strictly dark
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: (_type, opts) => {
        assert.equal(opts?.willReadFrequently, true);
        return {
          imageSmoothingEnabled: true,
          clearRect() {},
          drawImage() {},
          getImageData() {
            throw new Error('SecurityError: The canvas has been tainted by cross-origin data.');
          },
        };
      },
    }),
  };
  try {
    const fTainted = sampler.sample({
      map: missingMap,
      hasMapping: () => true,
      getLiveSampleSource: () => ({ source: { width: 16, height: 16 }, kind: 'image' }),
      masterLevel: 1,
      blackout: false,
      nowMs: 300,
      force: true,
    });
    assert.equal(fTainted.isDark, true);
    assert.equal(fTainted.sourceStatus, 'tainted');
    assert.equal(fTainted.universes.get(2).every((b) => b === 0), true);
  } finally {
    globalThis.document = prevDoc;
  }

  // 4b. Real live mapping source with UV crop draws exact StageForge bottom-left crop rect into <=64x64 canvas
  const drawCalls = [];
  const prevDocLive = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: (_type, opts) => {
        assert.equal(opts?.willReadFrequently, true);
        return {
          imageSmoothingEnabled: true,
          clearRect() {},
          drawImage(...args) { drawCalls.push(args); },
          getImageData(_x, _y, w, h) {
            return { data: solidRgba(w, h, 12, 34, 56) };
          },
        };
      },
    }),
  };
  try {
    const liveSampler = new AvPixelMapPreviewSampler();
    const croppedLiveMap = makeMap({
      cols: 2,
      rows: 1,
      source: { kind: 'mapping', mappingId: 'M-LIVE' },
      crop: { u0: 0.25, v0: 0.5, u1: 0.75, v1: 1 },
      startUniverse: 3,
      startChannel: 1,
    });
    const fLive = liveSampler.sample({
      map: croppedLiveMap,
      hasMapping: () => true,
      getLiveSampleSource: () => ({ source: { videoWidth: 200, videoHeight: 100 }, kind: 'live' }),
      masterLevel: 1,
      blackout: false,
      nowMs: 10,
      force: true,
    });
    assert.equal(fLive.isDark, false);
    assert.equal(fLive.sourceStatus, 'mapping-live');
    assert.equal(drawCalls.length, 1);
    // sx = 0.25*200 = 50, sy = (1-1)*100 = 0, sw = 0.5*200 = 100, sh = 0.5*100 = 50 -> dw=2, dh=1
    assert.deepEqual(drawCalls[0].slice(1), [50, 0, 100, 50, 0, 0, 2, 1]);
    assert.deepEqual(Array.from(fLive.universes.get(3).slice(0, 6)), [12, 34, 56, 12, 34, 56]);
    liveSampler.dispose();
  } finally {
    globalThis.document = prevDocLive;
  }

  // 5. Strict <= 15 Hz budget (min interval >= 67 ms): 60 Hz ticks sample only at 0, 67, 134 ms
  sampler.dispose();
  const budgeted = new AvPixelMapPreviewSampler();
  const testMap = makeMap();
  const ticks = [0, 16, 33, 50, 66, PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS, 83, 100, 134];
  for (const t of ticks) {
    budgeted.sample({ map: testMap, masterLevel: 1, blackout: false, nowMs: t });
  }
  assert.equal(budgeted.getStats().sampleCount, 3);
  budgeted.dispose();

  // 6. AvVideoMappingController.getLiveSampleSource rejects slates/test-card and incomplete images
  const prevDoc2 = globalThis.document;
  const prevImg = globalThis.Image;
  const fakeCanvasCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() {},
    stroke() {},
    fillText() {},
    measureText: () => ({ width: 24 }),
  };
  const createdImages = [];
  class FakeImage {
    constructor() {
      this.complete = false;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.decoding = 'async';
      createdImages.push(this);
    }
    set src(v) {
      this._src = v;
    }
    get src() {
      return this._src;
    }
  }
  globalThis.Image = FakeImage;
  globalThis.document = {
    createElement: (tag) => {
      if (tag === 'canvas') return { width: 64, height: 64, getContext: () => fakeCanvasCtx };
      if (tag === 'img') return new FakeImage();
      return {};
    },
  };
  try {
    const ctrl = new AvVideoMappingController({
      resolveMediaByName: (name) => (name === 'ready.png' ? { kind: 'image', url: 'blob:ready' } : null),
      getLedMaterialForWall: () => null,
      setWallBorrowedTexture: () => {},
    });
    ctrl.sync([
      { id: 'M-UNLINKED', label: 'Unlinked Live', livePlaceholder: { kind: 'camera' }, receivers: [] },
      { id: 'M-MISSING', label: 'Missing Media', source: { mediaName: 'missing.png' }, receivers: [] },
      { id: 'M-TESTCARD', label: 'Test Card Only', receivers: [] },
      { id: 'M-IMAGE', label: 'Real Image', source: { mediaName: 'ready.png' }, receivers: [] },
    ]);
    assert.equal(ctrl.getLiveSampleSource('M-UNLINKED'), null);
    assert.equal(ctrl.getLiveSampleSource('M-MISSING'), null);
    assert.equal(ctrl.getLiveSampleSource('M-TESTCARD'), null);
    // Incomplete image returns null until loaded
    assert.equal(ctrl.getLiveSampleSource('M-IMAGE'), null);
    // Once loaded (complete + positive dimensions), returns real image source
    const img = createdImages[0];
    img.complete = true;
    img.naturalWidth = 128;
    img.naturalHeight = 64;
    img.onload?.();
    const live = ctrl.getLiveSampleSource('M-IMAGE');
    assert.ok(live);
    assert.equal(live.kind, 'image');
    assert.equal(live.source, img);

    // Opus L2: waitForRecordedFallbacksReady waits for pending image fallbacks before offline frame 0
    ctrl.sync([
      { id: 'M-IMG-WAIT', label: 'Pending Image', source: { mediaName: 'ready.png' }, receivers: [] },
    ]);
    const pendingImg = createdImages[createdImages.length - 1];
    let fallbackResolved = false;
    const waitPromise = ctrl.waitForRecordedFallbacksReady(500).then(() => { fallbackResolved = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fallbackResolved, false);
    pendingImg.complete = true;
    pendingImg.naturalWidth = 64;
    pendingImg.naturalHeight = 64;
    pendingImg.onload?.();
    await waitPromise;
    assert.equal(fallbackResolved, true);

    // Sonnet L4: getLiveSampleSource returns null while setLiveCaptureMasked(true) is active
    const fakeLiveVideo = { readyState: 2, videoWidth: 64, videoHeight: 36, pause() {}, removeAttribute() {}, load() {}, addEventListener() {}, removeEventListener() {} };
    ctrl.commitLiveStream('M-IMG-WAIT', {}, fakeLiveVideo, { dispose() {}, colorSpace: '' });
    assert.equal(ctrl.getLiveSampleSource('M-IMG-WAIT')?.kind, 'live');
    ctrl.setLiveCaptureMasked(true);
    assert.equal(ctrl.getLiveSampleSource('M-IMG-WAIT'), null);
    ctrl.setLiveCaptureMasked(false);
    assert.equal(ctrl.getLiveSampleSource('M-IMG-WAIT')?.kind, 'live');
    ctrl.dispose();
  } finally {
    globalThis.document = prevDoc2;
    globalThis.Image = prevImg;
  }
});

test('Overlap diagnostics warn on sibling pixel maps and rig DMX fixture patch without blocking', () => {
  const mapA = makeMap({ id: 'PM-A', label: 'Map A', startUniverse: 1, startChannel: 1, cols: 4, rows: 2 });
  const mapB = makeMap({ id: 'PM-B', label: 'Map B', startUniverse: 1, startChannel: 10, cols: 4, rows: 1 });
  const mapClean = makeMap({ id: 'PM-C', label: 'Map C', startUniverse: 5, startChannel: 1, cols: 4, rows: 1 });

  const warnings = detectPixelMapOverlaps([mapA, mapB, mapClean], BASE_RIG);
  assert.ok(warnings.some((w) => w.kind === 'pixel-map-overlap' && w.mapId === 'PM-A' && w.otherId === 'PM-B' && w.universe === 1));
  assert.ok(warnings.some((w) => w.kind === 'fixture-patch-overlap' && w.mapId === 'PM-A' && w.universe === 1));
  assert.equal(warnings.some((w) => w.mapId === 'PM-C' || w.otherId === 'PM-C'), false);
});

test('P7 wire-TX gate: zero DMX output imports & Art-Net, sACN, and Web Serial frames are byte-identical ON vs OFF', () => {
  // 1. Static isolation proof across all A4 modules
  const files = [
    'src/data/avPixelMap.ts',
    'src/engine/avPixelMapPreview.ts',
    'src/components/AvPixelMapEditor.tsx',
  ];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /from\s+['"][^'"]*\/dmx\//, `${file} must never import from src/dmx/*`);
    assert.doesNotMatch(src, /physicalDmx|enttecPro|useLiveDmxOutput|liveDmx/, `${file} must not reference physical DMX output modules`);
  }

  // 2. Runtime byte-identical wire packet proof (Art-Net, sACN, Enttec Pro Serial) across U1 & U2
  const simU1 = new Uint8Array(512);
  const simU2 = new Uint8Array(512);
  simU1[0] = 200;
  simU2[0] = 150;
  const zeroState = () => ({
    intensity: 0.75,
    color: [255, 128, 64],
    pan: 0.5,
    tilt: 0.5,
    zoom: 0.25,
    strobe: 0,
    effect: 0,
  });

  const encodeAllWireFrames = () => {
    const { u1, u2 } = buildPhysicalUniverses(BASE_RIG, simU1, simU2, zeroState);
    return {
      u1: new Uint8Array(u1),
      u2: new Uint8Array(u2),
      artnetU1: dmxPackets.encodeArtDmxPacket({ portAddress: 0, slots: u1, sequence: 7 }),
      artnetU2: dmxPackets.encodeArtDmxPacket({ portAddress: 1, slots: u2, sequence: 7 }),
      sacnU1: dmxPackets.encodeSacnPacket({ universe: 1, slots: u1, sequence: 7, cid: '00112233-4455-6677-8899-aabbccddeeff' }),
      sacnU2: dmxPackets.encodeSacnPacket({ universe: 2, slots: u2, sequence: 7, cid: '00112233-4455-6677-8899-aabbccddeeff' }),
      serialU1: encodeEnttecProFrame(u1),
      serialU2: encodeEnttecProFrame(u2),
    };
  };

  const wireOff = encodeAllWireFrames();

  // Turn pixel-map preview ON targeting physical U2:505..510 + U3:1..18 with bright asymmetric 2-color test image
  const sampler = new AvPixelMapPreviewSampler();
  const u2u3Map = createDefaultPixelMap('A4000000-0000-4000-8000-000000000010', 0, 'u2-u3-test');
  const previewFrame = sampler.sample({
    map: u2u3Map,
    masterLevel: 1,
    blackout: false,
    force: true,
  });
  // Confirm preview buffer actually carries bright non-zero bytes on U2:505..510 (Color A) and U3:1..6 (Color B)
  assert.deepEqual(Array.from(previewFrame.universes.get(2).slice(504, 510)), [...ASYMMETRIC_TEST_COLOR_A, ...ASYMMETRIC_TEST_COLOR_A]);
  assert.deepEqual(Array.from(previewFrame.universes.get(3).slice(0, 3)), [...ASYMMETRIC_TEST_COLOR_B]);

  const wireOn = encodeAllWireFrames();
  sampler.dispose();

  // Every wire packet byte MUST be 100% identical with pixel-map preview ON vs OFF
  assert.deepEqual(wireOn.u1, wireOff.u1);
  assert.deepEqual(wireOn.u2, wireOff.u2);
  assert.deepEqual(wireOn.artnetU1, wireOff.artnetU1);
  assert.deepEqual(wireOn.artnetU2, wireOff.artnetU2);
  assert.deepEqual(wireOn.sacnU1, wireOff.sacnU1);
  assert.deepEqual(wireOn.sacnU2, wireOff.sacnU2);
  assert.deepEqual(wireOn.serialU1, wireOff.serialU1);
  assert.deepEqual(wireOn.serialU2, wireOff.serialU2);
  // U2:505..512 remain strictly 0 on the wire
  assert.deepEqual(Array.from(wireOn.u2.slice(504, 512)), [0, 0, 0, 0, 0, 0, 0, 0]);
});

test('Pixel map round-trips cleanly through Show v31 save and reopen', async () => {
  await preloadAllShowSchemas();
  const pm = createDefaultPixelMap('A4000000-0000-4000-8000-000000000099', 0, 'u2-u3-test');
  const stage = {
    ...ensureNativeStage(BASE_RIG),
    av: { pixelMaps: [pm] },
  };
  const showFile = await makeShowFileAsync(BASE_RIG, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, stage);
  assert.equal(showFile.version, 31);
  const parsed = await parseShowFileAsync(JSON.stringify(showFile));
  assert.equal(parsed.stage?.av?.pixelMaps?.length, 1);
  assert.deepEqual(parsed.stage?.av?.pixelMaps?.[0], pm);
});
