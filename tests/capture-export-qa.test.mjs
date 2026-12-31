// Promoted QA regressions (c98cf40 audit): R1, R2, R5, S1 and the renderer half of T1.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createServer } from 'vite';

let server;
let recorderMod;
let shotsMod;
let exportMod;
let probeMod;
let sessionMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  recorderMod = await server.ssrLoadModule('/src/capture/realtimeRecorder.ts');
  shotsMod = await server.ssrLoadModule('/src/data/savedShots.ts');
  exportMod = await server.ssrLoadModule('/src/capture/offlineExport.ts');
  probeMod = await server.ssrLoadModule('/src/capture/codecProbe.ts');
  sessionMod = await server.ssrLoadModule('/src/capture/captureSession.ts');
});
after(async () => { if (server) await server.close(); });

function mockGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, name, old);
    else delete globalThis[name];
  });
}

function startRecorder(t, maxBytes = 65536) {
  const state = { recorder: null, stopped: 0 };
  mockGlobal(t, 'MediaRecorder', class {
    constructor() { state.recorder = this; this.mimeType = 'video/webm'; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; queueMicrotask(() => this.onstop?.()); }
  });
  mockGlobal(t, 'document', { createElement: () => ({
    getContext: () => ({ drawImage() {}, fillRect() {} }),
    captureStream: () => ({ getTracks: () => [{ stop() { state.stopped++; } }] }),
  }) });
  state.active = recorderMod.startRealtimeRecording({
    getSourceCanvas: () => ({ width: 640, height: 480 }), acquireProgramAudioStream: () => null, setFrameObserver() {},
  }, { available: true, tier: 'browser-default' }, { maxBytes });
  t.after(() => state.active.cancel());
  return state;
}
const chunk = (bytes) => ({ data: new Blob([new Uint8Array(bytes)]) });

describe('R1 real-time recorder byte cap', () => {
  for (const first of [60000, 63000]) {
    test(`byte cap includes the final recording chunk after ${first} bytes`, async (t) => {
      const st = startRecorder(t);
      for (const bytes of [first, 10000]) st.recorder.ondataavailable(chunk(bytes));
      st.active.stop();
      const result = await st.active.finished;
      assert.deepEqual(
        { reason: result.reason, bytes: result.byteLength, hasBlob: !!result.blob, stopped: st.stopped },
        { reason: 'error', bytes: 0, hasBlob: false, stopped: 1 },
      );
      assert.match(result.error, /size limit/);
    });
  }

  test('a final flush chunk arriving after stop() is also capped', async (t) => {
    const st = startRecorder(t);
    st.recorder.ondataavailable(chunk(60000));
    st.active.stop();
    st.recorder.ondataavailable(chunk(10000));
    const result = await st.active.finished;
    assert.equal(result.reason, 'error');
    assert.equal(result.blob, null);
  });

  test('exact-boundary total succeeds with a complete blob', async (t) => {
    const st = startRecorder(t);
    st.recorder.ondataavailable(chunk(60000));
    st.recorder.ondataavailable(chunk(5536));
    st.active.stop();
    const result = await st.active.finished;
    assert.equal(result.cancelled, false);
    assert.equal(result.byteLength, 65536);
    assert.equal(result.blob.size, 65536);
    assert.equal(st.stopped, 1);
  });

  test('cancellation discards everything and cleans up once', async (t) => {
    const st = startRecorder(t);
    st.recorder.ondataavailable(chunk(1000));
    st.active.cancel();
    const result = await st.active.finished;
    assert.deepEqual({ c: result.cancelled, blob: result.blob, stopped: st.stopped }, { c: true, blob: null, stopped: 1 });
  });
});

describe('S1 saved camera shots persistence', () => {
  const shot = (id) => ({ id, name: id, position: [1, 2, 3], target: [0, 0, 0], fov: 50, projection: 'perspective', viewMode: 'perspective', zoom: 1, createdAt: 1 });
  const memoryStore = (initial = {}) => {
    const data = { ...initial };
    return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; } };
  };

  test('failed reads cannot erase other documents', () => {
    let writes = 0;
    const store = { getItem() { throw new Error('transient read failure'); }, setItem() { writes++; } };
    assert.deepEqual({ saved: shotsMod.saveSavedShots('show-a', [], store), writes }, { saved: false, writes: 0 });
    const res = shotsMod.persistSavedShots('show-a', [shot('x')], store);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'unreadable');
  });

  test('read states are distinct: missing, unreadable, malformed, ok', () => {
    assert.equal(shotsMod.readSavedShotsStore(memoryStore()).state, 'missing');
    assert.equal(shotsMod.readSavedShotsStore({ getItem() { throw new Error('x'); } }).state, 'unreadable');
    assert.equal(shotsMod.readSavedShotsStore(memoryStore({ [shotsMod.SAVED_SHOTS_STORAGE_KEY]: '{nope' })).state, 'malformed');
    assert.equal(shotsMod.readSavedShotsStore(memoryStore({ [shotsMod.SAVED_SHOTS_STORAGE_KEY]: '{"version":"x"}' })).state, 'malformed');
    const ok = memoryStore();
    shotsMod.persistSavedShots('a', [shot('s1')], ok);
    assert.equal(shotsMod.readSavedShotsStore(ok).state, 'ok');
  });

  test('a store from a newer app version is never overwritten or backed up as corrupt', () => {
    const future = JSON.stringify({ version: 2, byDocument: { a: [{ id: 'new-format' }] } });
    const store = memoryStore({ [shotsMod.SAVED_SHOTS_STORAGE_KEY]: future });
    assert.equal(shotsMod.readSavedShotsStore(store).state, 'unreadable');
    const res = shotsMod.persistSavedShots('a', [shot('a1')], store);
    assert.deepEqual({ ok: res.ok, reason: res.reason }, { ok: false, reason: 'unreadable' });
    assert.equal(store.data[shotsMod.SAVED_SHOTS_STORAGE_KEY], future);
    assert.equal(shotsMod.SAVED_SHOTS_CORRUPT_BACKUP_KEY in store.data, false);
  });

  test('another document survives add, rename and delete round trips', () => {
    const store = memoryStore();
    assert.equal(shotsMod.persistSavedShots('a', [shot('a1')], store).ok, true);
    assert.equal(shotsMod.persistSavedShots('b', [shot('b1'), shot('b2')], store).ok, true);
    const renamed = shotsMod.renameSavedShot(shotsMod.loadSavedShots('b', store), 'b1', 'Wide');
    assert.equal(shotsMod.persistSavedShots('b', renamed, store).ok, true);
    const after = shotsMod.deleteSavedShot(shotsMod.loadSavedShots('b', store), 'b2');
    assert.equal(shotsMod.persistSavedShots('b', after, store).ok, true);
    assert.deepEqual(shotsMod.loadSavedShots('a', store).map((s) => s.id), ['a1']);
    assert.deepEqual(shotsMod.loadSavedShots('b', store).map((s) => s.name), ['Wide']);
  });

  test('quota errors are reported and leave the stored value untouched', () => {
    const store = memoryStore();
    shotsMod.persistSavedShots('a', [shot('a1')], store);
    const before = store.data[shotsMod.SAVED_SHOTS_STORAGE_KEY];
    const full = { getItem: store.getItem, setItem() { throw new DOMException('quota', 'QuotaExceededError'); } };
    const res = shotsMod.persistSavedShots('a', [shot('a1'), shot('a2')], full);
    assert.deepEqual({ ok: res.ok, reason: res.reason }, { ok: false, reason: 'write-failed' });
    assert.equal(store.data[shotsMod.SAVED_SHOTS_STORAGE_KEY], before);
  });

  test('a malformed store is backed up before it is replaced', () => {
    const store = memoryStore({ [shotsMod.SAVED_SHOTS_STORAGE_KEY]: '{broken' });
    assert.equal(shotsMod.persistSavedShots('a', [shot('a1')], store).ok, true);
    assert.equal(store.data[shotsMod.SAVED_SHOTS_CORRUPT_BACKUP_KEY], '{broken');
    assert.deepEqual(shotsMod.loadSavedShots('a', store).map((s) => s.id), ['a1']);
  });
});

describe('R5 web fallback memory budget', () => {
  test('projected size drives the duration limit for every preset', () => {
    const P = probeMod;
    for (const id of ['720p', '1080p', 'vertical']) {
      const dims = P.OFFLINE_RESOLUTION_DIMENSIONS[id];
      const allowed = P.maxWebBlobDurationMs(dims.bitrate, P.OFFLINE_DEFAULT_AUDIO_BITRATE);
      assert.ok(P.projectOfflineOutputBytes(dims.bitrate, P.OFFLINE_DEFAULT_AUDIO_BITRATE, allowed) <= P.OFFLINE_WEB_BLOB_MAX_BYTES, id);
      assert.ok(P.projectOfflineOutputBytes(dims.bitrate, P.OFFLINE_DEFAULT_AUDIO_BITRATE, allowed + 2000) > P.OFFLINE_WEB_BLOB_MAX_BYTES, id);
    }
    // 600 s at 1080p (the audited 1.05 GB case) is now refused.
    assert.ok(P.maxWebBlobDurationMs(14_000_000, 192_000) < 600_000);
    // Low-bitrate short clips are still allowed up to the 10 minute ceiling.
    assert.equal(P.maxWebBlobDurationMs(1_000_000, 0), P.OFFLINE_WEB_BLOB_MAX_DURATION_MS);
  });

  test('actual offsets are capped before any allocation and peak buffer stays bounded', () => {
    const page = 1024;
    const sink = exportMod.createBoundedMemoryBlobSink('x.mp4', 10 * page, page);
    const target = sink.createMp4Target();
    const onData = target.options.onData;
    onData(new Uint8Array(3000).fill(1), 0);
    onData(new Uint8Array(10).fill(2), 100); // seek-back patch inside written range
    assert.ok(sink.getAllocatedBytes() <= 3 * page);
    assert.equal(sink.getFatalError(), null);
    // A write that would end past the cap fails without allocating its pages.
    const allocatedBefore = sink.getAllocatedBytes();
    onData(new Uint8Array(4 * page), 9 * page);
    assert.match(sink.getFatalError().message, /limit/);
    assert.ok(sink.getAllocatedBytes() <= allocatedBefore);
  });

  test('bounded sink assembles positional writes into the right bytes', async () => {
    const page = 16;
    const sink = exportMod.createBoundedMemoryBlobSink('x.webm', 1024, page);
    const onData = sink.createWebmTarget().options.onData;
    onData(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]), 0);
    onData(new Uint8Array([99, 98]), 3);
    const { blob, totalBytes } = await sink.finalize('video/webm');
    assert.equal(totalBytes, 20);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 6)], [1, 2, 3, 99, 98, 6]);
    assert.equal(bytes[19], 20);
  });
});

describe('R2 cancelable, bounded finalization', () => {
  test('a never-resolving flush times out instead of hanging', async () => {
    await assert.rejects(
      exportMod.raceAbortOrTimeout(new Promise(() => {}), undefined, 20, 'The video encoder flush'),
      /did not finish within/,
    );
  });

  test('abort rejects a pending flush immediately with AbortError', async () => {
    const ac = new AbortController();
    const p = exportMod.raceAbortOrTimeout(new Promise(() => {}), ac.signal, 5000, 'flush');
    ac.abort();
    await assert.rejects(p, (e) => e.name === 'AbortError');
  });

  test('cancel while queued disk writes are pending never reaches finishStream', async () => {
    let release;
    let finished = 0;
    let aborted = 0;
    const gate = new Promise((r) => { release = r; });
    const sink = exportMod.createSerializedStreamSink({
      kind: 'desktop-stream',
      displayName: 'x.mp4',
      writeChunkAt: () => gate,
      finishStream: async () => { finished++; return 1; },
      abortStream: async () => { aborted++; },
    });
    sink.createMp4Target().options.onData(new Uint8Array([1, 2, 3]), 0);
    const ac = new AbortController();
    const draining = sink.drain(ac.signal, 5000);
    ac.abort();
    await assert.rejects(draining, (e) => e.name === 'AbortError');
    release();
    await sink.abort();
    assert.deepEqual({ finished, aborted }, { finished: 0, aborted: 1 });
  });

  test('a write that never completes times out the drain', async () => {
    const sink = exportMod.createSerializedStreamSink({
      kind: 'desktop-stream', displayName: 'x.mp4',
      writeChunkAt: () => new Promise(() => {}),
      finishStream: async () => 1, abortStream: async () => {},
    });
    sink.createMp4Target().options.onData(new Uint8Array([1]), 0);
    await assert.rejects(sink.drain(undefined, 20), /did not finish/);
  });
});

test('offline audio preflight honors later cues, spectacle and the Include audio toggle', () => {
  const getAudioSourceSpec = () => ({ kind: 'none' });
  const opening = {
    getAudioSourceSpec,
    getOfflineSessionHost: () => null,
    getCameraTrack: () => ({ timeline: { events: [{ atMs: 500, music: { kind: 'demo', playing: true } }] } }),
  };
  const probe = (host, start, duration, include = true) =>
    exportMod.resolveOfflineExportAudio(host, start, duration, include).codecAudio.includeAudio;
  assert.equal(probe(opening, 0, 600), true, 'the start is silent but the later cue requests audio');
  assert.equal(probe(opening, 0, 500), false, 'the end boundary excludes the cue');
  assert.equal(probe(opening, 0, 600, false), false, 'the toggle takes precedence over later cues');
  const noCues = { getAudioSourceSpec, getOfflineSessionHost: () => null };
  assert.equal(probe(noCues, 0, 600), false);
  const active = { ...noCues, getOfflineSessionHost: () => ({ spectacle: { isActive: () => true } }) };
  assert.equal(probe(active, 0, 600), true);
  assert.equal(probe(active, 0, 600, false), false);
});

test('WAV Blob budget is based on final audio mode and limits the video sink before it allocates', () => {
  const cap = probeMod.OFFLINE_WEB_BLOB_MAX_BYTES;
  const durationMs = 400_000;
  const wavBytes = probeMod.resolveWavEncodeLayout({ numberOfChannels: 2, sampleRate: 48_000, length: 1 }, durationMs).totalBytes;
  const fallback = { durationMs, videoBitrate: 8_000_000, muxedAudioBitrate: 0, aacPaddingMs: 0, wavBytes };
  assert.throws(() => exportMod.checkOfflineBlobBudget({ ...fallback, sinkKind: 'memory-blob' }), /video and separate WAV together/);
  assert.equal(exportMod.checkOfflineBlobBudget({
    ...fallback, sinkKind: 'memory-blob', muxedAudioBitrate: 192_000, aacPaddingMs: 220, wavBytes: 0,
  }), cap, 'a viable embedded AAC export never reserves a speculative WAV');
  assert.doesNotThrow(() => exportMod.checkOfflineBlobBudget({ ...fallback, sinkKind: 'web-fs-stream' }));
  assert.throws(() => exportMod.checkOfflineBlobBudget({
    ...fallback, sinkKind: 'web-fs-stream', wavBytes: cap + 1,
  }), /separate WAV exceeds/);
  assert.equal(exportMod.checkOfflineBlobBudget({ ...fallback, sinkKind: 'desktop-stream', wavBytes: cap + 1 }), cap);

  const videoLimit = exportMod.checkOfflineBlobBudget({
    sinkKind: 'memory-blob', videoBitrate: 100, muxedAudioBitrate: 0, aacPaddingMs: 0, durationMs: 1000, wavBytes: cap - 32,
  });
  assert.equal(videoLimit, 32);
  const sink = exportMod.createBoundedMemoryBlobSink('paired.mp4', videoLimit, 16);
  sink.createMp4Target().options.onData(new Uint8Array(33), 0);
  assert.equal(sink.getAllocatedBytes(), 0);
  assert.match(sink.getFatalError().message, /limit/);
});

describe('T1 renderer save routing', () => {
  const run = async (t, bridge, blob, name) => {
    mockGlobal(t, 'window', { stageforgeDesktop: bridge });
    return sessionMod.saveCaptureBlob(blob, name);
  };

  test('desktop recordings stream in bounded slices and report saved only after finalize', async (t) => {
    const calls = [];
    const bridge = { exportStream: async (c) => {
      calls.push(c.type + (c.chunk ? `:${c.offset}:${c.chunk.byteLength}` : ''));
      if (c.type === 'open') return { canceled: false, handleId: 'h', displayName: 'rec.mp4' };
      if (c.type === 'finalize') return { ok: true, displayName: 'rec.mp4', totalBytes: 9 * 1024 * 1024 };
      return { ok: true, bytesWritten: c.chunk?.byteLength ?? 0 };
    } };
    const out = await run(t, bridge, new Blob([new Uint8Array(9 * 1024 * 1024)]), 'rec.mp4');
    assert.equal(out.status, 'saved');
    assert.deepEqual(calls, ['open', `writeAt:0:${4 * 1048576}`, `writeAt:${4 * 1048576}:${4 * 1048576}`, `writeAt:${8 * 1048576}:${1048576}`, 'finalize']);
  });

  test('desktop save cancel and write failure are reported honestly', async (t) => {
    const cancelBridge = { exportStream: async () => ({ canceled: true }) };
    assert.equal((await run(t, cancelBridge, new Blob([new Uint8Array(4)]), 'a.webm')).status, 'canceled');
    const types = [];
    const failing = { exportStream: async (c) => {
      types.push(c.type);
      if (c.type === 'open') return { canceled: false, handleId: 'h', displayName: 'a.mp4' };
      if (c.type === 'writeAt') throw new Error('disk full');
      return { ok: true };
    } };
    await assert.rejects(run(t, failing, new Blob([new Uint8Array(4)]), 'a.mp4'), /disk full/);
    assert.deepEqual(types, ['open', 'writeAt', 'abort']);
  });

  test('png and controller presets use saveEditorFile when present', async (t) => {
    const seen = [];
    const bridge = { saveEditorFile: async (c) => { seen.push([c.kind, c.suggestedName, c.bytes.byteLength]); return { canceled: false, displayName: c.suggestedName, totalBytes: c.bytes.byteLength }; } };
    assert.equal((await run(t, bridge, new Blob([new Uint8Array(5)]), 's.png')).status, 'saved');
    assert.equal((await run(t, bridge, new Blob(['{}']), 'x.stageforge-controller.json')).status, 'saved');
    assert.deepEqual(seen, [['png', 's.png', 5], ['controller-preset', 'x.stageforge-controller.json', 2]]);
  });
});
