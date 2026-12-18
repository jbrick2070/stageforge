import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { thirdPartyNotices, verifyVendoredLicenses } from '../desktop/prepare.mjs';

const require = createRequire(import.meta.url);
const {
  createExportStreamManager,
  MAX_CHUNK_BYTES,
  MAX_EXPORT_FILE_BYTES,
} = require('../desktop/export-stream.cjs');

let server;
let codecProbe;
let offlineAudio;
let offlineExport;
let captureSession;
let previewFlash;
let audioMod;
let headMotion;
let opticsModel;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  codecProbe = await server.ssrLoadModule('/src/capture/codecProbe.ts');
  offlineAudio = await server.ssrLoadModule('/src/capture/offlineAudio.ts');
  offlineExport = await server.ssrLoadModule('/src/capture/offlineExport.ts');
  captureSession = await server.ssrLoadModule('/src/capture/captureSession.ts');
  previewFlash = await server.ssrLoadModule('/src/engine/previewFlash.ts');
  audioMod = await server.ssrLoadModule('/src/engine/audioModulation.ts');
  headMotion = await server.ssrLoadModule('/src/engine/headMotion.ts');
  opticsModel = await server.ssrLoadModule('/src/engine/fixtureOpticsModel.ts');
});

after(async () => {
  if (server) await server.close();
});

function makeMockWebCodecsEnv({ supportedVideo = [], supportedAudio = [] } = {}) {
  const probedVideo = [];
  const probedAudio = [];
  class MockVideoEncoder {
    static async isConfigSupported(cfg) {
      probedVideo.push(cfg);
      return { supported: supportedVideo.includes(cfg.codec), config: cfg };
    }
  }
  class MockAudioEncoder {
    static async isConfigSupported(cfg) {
      probedAudio.push(cfg);
      return { supported: supportedAudio.includes(cfg.codec), config: cfg };
    }
  }
  class MockVideoFrame {}
  class MockAudioData {}
  return {
    env: {
      VideoEncoder: MockVideoEncoder,
      VideoFrame: MockVideoFrame,
      AudioEncoder: MockAudioEncoder,
      AudioData: MockAudioData,
    },
    probedVideo,
    probedAudio,
  };
}

describe('Sprint E4b: WebCodecs codecProbe & WAV sidecar serializer (EL10)', () => {
  it('selects H.264 levels for both resolution and FPS (5.2 4K60, 5.1 4K30, 4.2 1080p60, 4.0 <=1080p30) and rejects invalid FPS', async () => {
    const m4k60 = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.640034'],
      supportedAudio: ['mp4a.40.2'],
    });
    const res4k60 = await codecProbe.probeOfflineExportCodecs(
      { width: 3840, height: 2160, fpsPreset: '60', includeAudio: true },
      m4k60.env,
    );
    assert.equal(res4k60.available, true);
    assert.equal(res4k60.container, 'mp4');
    assert.equal(res4k60.videoCodec, 'avc1.640034');
    assert.equal(res4k60.audioMode, 'aac');
    assert.equal(res4k60.audioCodec, 'mp4a.40.2');

    const m4k30 = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.640033'],
      supportedAudio: ['mp4a.40.2'],
    });
    const res4k30 = await codecProbe.probeOfflineExportCodecs(
      { width: 3840, height: 2160, fpsPreset: '30', includeAudio: true },
      m4k30.env,
    );
    assert.equal(res4k30.available, true);
    assert.equal(res4k30.videoCodec, 'avc1.640033');

    const m1080p60 = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.64002a'],
      supportedAudio: ['mp4a.40.2'],
    });
    const res1080p60 = await codecProbe.probeOfflineExportCodecs(
      { width: 1920, height: 1080, fpsPreset: '60', includeAudio: true },
      m1080p60.env,
    );
    assert.equal(res1080p60.available, true);
    assert.equal(res1080p60.videoCodec, 'avc1.64002a');

    const m1080p30 = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.640028'],
      supportedAudio: ['mp4a.40.2'],
    });
    const res1080p30 = await codecProbe.probeOfflineExportCodecs(
      { width: 1920, height: 1080, fpsPreset: '30', includeAudio: true },
      m1080p30.env,
    );
    assert.equal(res1080p30.available, true);
    assert.equal(res1080p30.container, 'mp4');
    assert.equal(res1080p30.videoCodec, 'avc1.640028');
    assert.equal(res1080p30.audioMode, 'aac');

    const mVert30 = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.640028'],
      supportedAudio: ['mp4a.40.2'],
    });
    const resVert30 = await codecProbe.probeOfflineExportCodecs(
      { width: 1080, height: 1920, fpsPreset: '30', includeAudio: true },
      mVert30.env,
    );
    assert.equal(resVert30.available, true);
    assert.equal(resVert30.videoCodec, 'avc1.640028');

    const mVert60 = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.64002a'],
      supportedAudio: ['mp4a.40.2'],
    });
    const resVert60 = await codecProbe.probeOfflineExportCodecs(
      { width: 1080, height: 1920, fpsPreset: '60', includeAudio: true },
      mVert60.env,
    );
    assert.equal(resVert60.available, true);
    assert.equal(resVert60.videoCodec, 'avc1.64002a');

    const resBadFps = await codecProbe.probeOfflineExportCodecs(
      { width: 1280, height: 720, fpsPreset: '120', includeAudio: false },
      m1080p30.env,
    );
    assert.equal(resBadFps.available, false);
    assert.match(resBadFps.reason ?? '', /frame rate preset/i);
  });

  it('falls back cleanly: H.264 without AAC -> WebM (VP9 + Opus) -> MP4 + WAV sidecar -> unavailable', async () => {
    // H.264 ok, AAC unsupported, VP9 + Opus ok -> prefers muxed WebM (VP9 + Opus) with notice.
    const mWebmFallback = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.640028', 'vp09.00.41.08'],
      supportedAudio: ['opus'],
    });
    const rWebm = await codecProbe.probeOfflineExportCodecs(
      { width: 1280, height: 720, fpsPreset: '30', includeAudio: true },
      mWebmFallback.env,
    );
    assert.equal(rWebm.available, true);
    assert.equal(rWebm.container, 'webm');
    assert.equal(rWebm.videoCodec, 'vp09.00.41.08');
    assert.equal(rWebm.audioMode, 'opus');
    assert.match(rWebm.audioNotice ?? '', /WebM/i);

    // H.264 ok, all WebCodecs audio unsupported -> MP4 video-only + WAV sidecar with honest notice.
    const mWavSidecar = makeMockWebCodecsEnv({
      supportedVideo: ['avc1.640028'],
      supportedAudio: [],
    });
    const rWav = await codecProbe.probeOfflineExportCodecs(
      { width: 1280, height: 720, fpsPreset: '29.97', includeAudio: true },
      mWavSidecar.env,
    );
    assert.equal(rWav.available, true);
    assert.equal(rWav.container, 'mp4');
    assert.equal(rWav.audioMode, 'wav-sidecar');
    assert.match(rWav.audioNotice ?? '', /WAV\b.*sidecar/i);

    // No WebCodecs at all -> honest refusal offering Real-Time Recording.
    const rNone = await codecProbe.probeOfflineExportCodecs(
      { width: 1280, height: 720, fpsPreset: '30', includeAudio: true },
      {},
    );
    assert.equal(rNone.available, false);
    assert.match(rNone.reason ?? '', /Real-Time Recording/i);
  });

  it('encodes PCM tracks to valid RIFF/WAVE 16-bit PCM bytes matching probeWavHeader', () => {
    const sr = 48_000;
    const frames = 4800; // 100 ms
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      left[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5;
      right[i] = Math.cos((2 * Math.PI * 440 * i) / sr) * 0.5;
    }
    const track = offlineAudio.createOfflinePcmTrackFromChannels([left, right], sr);
    const wav = codecProbe.encodePcmTrackToWavBytes(track, 100);
    assert.equal(wav.byteLength, 44 + frames * 4);
    const probed = offlineAudio.probeWavHeader(wav);
    assert.ok(probed);
    assert.equal(probed.sampleRate, sr);
    assert.equal(probed.numberOfChannels, 2);
    assert.equal(probed.sampleCount, frames);
  });
});

describe('Sprint E4b: Vendored MIT license manifest verifier in desktop/prepare.mjs (EL10/EL14)', () => {
  it('verifies the shipped muxers and Basis transcoder and includes their notices', async () => {
    const rootDir = path.resolve('.');
    const verified = await verifyVendoredLicenses(rootDir, { requireManifests: true });
    assert.deepEqual(verified.map((v) => `${v.name}@${v.version}:${v.license}`), [
      'mp4-muxer@5.2.2:MIT',
      'webm-muxer@5.1.4:MIT',
      'Basis Universal transcoder@v1_50_0_2:Apache-2.0 AND BSD-3-Clause AND MIT',
    ]);
    const notices = await thirdPartyNotices(rootDir);
    assert.match(notices, /mp4-muxer 5\.2\.2 — MIT/);
    assert.match(notices, /webm-muxer 5\.1\.4 — MIT/);
    const basisNotice = await fs.readFile(path.join(rootDir, 'public', 'licenses', 'basis-universal.txt'), 'utf8');
    assert.ok(notices.includes(basisNotice.trim()), 'Desktop includes the exact public codec licences');
  });

  it('rejects tampered Basis source, binary and public notice bytes', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-basis-vendor-gate-'));
    const vendor = 'src/engine/vendor/basis';
    const notice = 'public/licenses/basis-universal.txt';
    try {
      await fs.mkdir(path.join(tmpRoot, vendor), { recursive: true });
      await fs.mkdir(path.join(tmpRoot, 'public/licenses'), { recursive: true });
      await fs.copyFile(`${vendor}/manifest.json`, path.join(tmpRoot, vendor, 'manifest.json'));
      const files = [`${vendor}/basis_transcoder.js`, `${vendor}/basis_transcoder.wasm`, notice];
      for (const file of files) await fs.copyFile(file, path.join(tmpRoot, file));
      assert.equal((await verifyVendoredLicenses(tmpRoot)).length, 1);
      for (const file of files) {
        const target = path.join(tmpRoot, file);
        const bytes = await fs.readFile(target);
        const changed = Buffer.from(bytes);
        changed[0] ^= 1;
        await fs.writeFile(target, changed);
        await assert.rejects(() => verifyVendoredLicenses(tmpRoot), /SHA-256 mismatch/);
        await fs.writeFile(target, bytes);
      }
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects non-permissive SPDX (MPL-2.0), tampered SHA-256, and unmanifested files in vendor dir', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-vendor-gate-'));
    const vendorDir = path.join(tmpRoot, 'src', 'capture', 'vendor');
    await fs.mkdir(vendorDir, { recursive: true });
    try {
      const code = 'export const ok = 1;\n';
      const hash = crypto.createHash('sha256').update(code, 'utf8').digest('hex');
      const licText = 'MIT License\n';
      const licHash = crypto.createHash('sha256').update(licText, 'utf8').digest('hex');
      await fs.writeFile(path.join(vendorDir, 'lib.mjs'), code, 'utf8');
      await fs.writeFile(path.join(vendorDir, 'LICENSE.txt'), licText, 'utf8');

      // 1. Rejects MPL-2.0 (e.g. Mediabunny)
      await fs.writeFile(path.join(vendorDir, 'manifest.json'), JSON.stringify({
        schemaVersion: 1,
        entries: [{
          name: 'bad-lib',
          version: '1.0.0',
          license: 'MPL-2.0',
          licenseFile: 'LICENSE.txt',
          licenseSha256: licHash,
          files: [{ path: 'lib.mjs', sha256: hash }],
        }],
      }), 'utf8');
      await assert.rejects(() => verifyVendoredLicenses(tmpRoot), /non-permissive/i);

      // 2. Rejects tampered file SHA-256
      await fs.writeFile(path.join(vendorDir, 'manifest.json'), JSON.stringify({
        schemaVersion: 1,
        entries: [{
          name: 'good-lib',
          version: '1.0.0',
          license: 'MIT',
          licenseFile: 'LICENSE.txt',
          licenseSha256: licHash,
          files: [{ path: 'lib.mjs', sha256: '0'.repeat(64) }],
        }],
      }), 'utf8');
      await assert.rejects(() => verifyVendoredLicenses(tmpRoot), /SHA-256 mismatch/i);

      // 2b. Rejects tampered license SHA-256 (`L8`)
      await fs.writeFile(path.join(vendorDir, 'manifest.json'), JSON.stringify({
        schemaVersion: 1,
        entries: [{
          name: 'good-lib',
          version: '1.0.0',
          license: 'MIT',
          licenseFile: 'LICENSE.txt',
          licenseSha256: 'f'.repeat(64),
          files: [{ path: 'lib.mjs', sha256: hash }],
        }],
      }), 'utf8');
      await assert.rejects(() => verifyVendoredLicenses(tmpRoot), /SHA-256 mismatch for vendored license/i);

      // 3. Rejects unmanifested extra file
      await fs.writeFile(path.join(vendorDir, 'manifest.json'), JSON.stringify({
        schemaVersion: 1,
        entries: [{
          name: 'good-lib',
          version: '1.0.0',
          license: 'MIT',
          licenseFile: 'LICENSE.txt',
          licenseSha256: licHash,
          files: [{ path: 'lib.mjs', sha256: hash }],
        }],
      }), 'utf8');
      await fs.writeFile(path.join(vendorDir, 'rogue.mjs'), 'export const x = 2;\n', 'utf8');
      await assert.rejects(() => verifyVendoredLicenses(tmpRoot), /Unmanifested entry/i);

      // 4. Passes cleanly once rogue file removed
      await fs.unlink(path.join(vendorDir, 'rogue.mjs'));
      const ok = await verifyVendoredLicenses(tmpRoot);
      assert.equal(ok.length, 1);
      assert.equal(ok[0].name, 'good-lib');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('Sprint E4b: Desktop positional-write export stream manager security & durability (EL10)', () => {
  it('supports positional writes + fsync/atomic rename, abort unlink, window close cleanup, and rejects hostile inputs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-export-stream-'));
    try {
      const mgr = createExportStreamManager({ testSandboxDir: tmpDir });

      // 1. Positional writes (mdat payload first, then patch offset 0 header) + atomic finalize.
      const outPath = path.join(tmpDir, 'show-export.mp4');
      const opened = await mgr.handleCommand(101, {
        type: 'open',
        extension: 'mp4',
        suggestedName: 'show-export.mp4',
        testTargetPath: outPath,
      });
      assert.equal(opened.canceled, false);
      assert.equal(opened.displayName, 'show-export.mp4');
      assert.equal(mgr.activeCount(), 1);

      // Write payload at offset 8, then patch header at offset 0.
      await mgr.handleCommand(101, {
        type: 'writeAt',
        handleId: opened.handleId,
        offset: 8,
        chunk: new Uint8Array([0x6d, 0x64, 0x61, 0x74, 0xde, 0xad, 0xbe, 0xef]),
      });
      await mgr.handleCommand(101, {
        type: 'writeAt',
        handleId: opened.handleId,
        offset: 0,
        chunk: new Uint8Array([0x00, 0x00, 0x00, 0x10, 0x66, 0x74, 0x79, 0x70]),
      });

      // Another window cannot write or finalize wcId 101's handle!
      await assert.rejects(
        () => mgr.handleCommand(202, { type: 'finalize', handleId: opened.handleId }),
        /Unknown or closed/i,
      );

      const finalized = await mgr.handleCommand(101, { type: 'finalize', handleId: opened.handleId });
      assert.equal(finalized.ok, true);
      assert.equal(finalized.totalBytes, 16);
      assert.equal(mgr.activeCount(), 0);

      const diskBytes = await fs.readFile(outPath);
      assert.deepEqual(Array.from(diskBytes), [
        0x00, 0x00, 0x00, 0x10, 0x66, 0x74, 0x79, 0x70,
        0x6d, 0x64, 0x61, 0x74, 0xde, 0xad, 0xbe, 0xef,
      ]);
      // Zero leftover .sfpart-* files.
      const filesAfterFinalize = await fs.readdir(tmpDir);
      assert.deepEqual(filesAfterFinalize, ['show-export.mp4']);

      // 2. Abort removes temp file and never creates target.
      const abortPath = path.join(tmpDir, 'canceled.webm');
      const openedAbort = await mgr.handleCommand(101, {
        type: 'open',
        extension: 'webm',
        suggestedName: 'canceled.webm',
        testTargetPath: abortPath,
      });
      await mgr.handleCommand(101, {
        type: 'writeAt',
        handleId: openedAbort.handleId,
        offset: 0,
        chunk: new Uint8Array([1, 2, 3, 4]),
      });
      await mgr.handleCommand(101, { type: 'abort', handleId: openedAbort.handleId });
      assert.equal(mgr.activeCount(), 0);
      assert.deepEqual(await fs.readdir(tmpDir), ['show-export.mp4']);

      // 3. Window close cleans up open streams for that window only.
      const openedWinClose = await mgr.handleCommand(303, {
        type: 'open',
        extension: 'mp4',
        suggestedName: 'orphan.mp4',
        testTargetPath: path.join(tmpDir, 'orphan.mp4'),
      });
      await mgr.handleCommand(303, {
        type: 'writeAt',
        handleId: openedWinClose.handleId,
        offset: 0,
        chunk: new Uint8Array([9, 8, 7]),
      });
      await mgr.abortWindow(303);
      assert.equal(mgr.activeCount(), 0);
      assert.deepEqual(await fs.readdir(tmpDir), ['show-export.mp4']);

      // 4. Security rejections: disallowed extension, path traversal, bad offset, oversized chunk.
      await assert.rejects(
        () => mgr.handleCommand(101, { type: 'open', extension: 'exe', suggestedName: 'bad.exe', testTargetPath: path.join(tmpDir, 'bad.exe') }),
        /Unsupported export file extension/i,
      );
      await assert.rejects(
        () => mgr.handleCommand(101, { type: 'open', extension: 'mp4', suggestedName: 'escape.mp4', testTargetPath: path.join(tmpDir, '..', 'escape.mp4') }),
        /escapes allowed test directory/i,
      );
      const secHandle = await mgr.handleCommand(101, {
        type: 'open',
        extension: 'mp4',
        suggestedName: 'sec.mp4',
        testTargetPath: path.join(tmpDir, 'sec.mp4'),
      });
      try {
        await assert.rejects(
          () => mgr.handleCommand(101, { type: 'writeAt', handleId: secHandle.handleId, offset: -1, chunk: new Uint8Array([1]) }),
          /non-negative safe integer/i,
        );
        await assert.rejects(
          () => mgr.handleCommand(101, { type: 'writeAt', handleId: secHandle.handleId, offset: 0, chunk: new Uint8Array(MAX_CHUNK_BYTES + 1) }),
          /exceeds/i,
        );
      } finally {
        await mgr.handleCommand(101, { type: 'abort', handleId: secHandle.handleId });
      }

      // 5. Rejects 16 GiB cap, directory target, symlink/junction target, unset testSandboxDir, and 2-streams-per-window race (`M6`/`L2`).
      const capHandle = await mgr.handleCommand(101, {
        type: 'open',
        extension: 'mp4',
        suggestedName: 'cap.mp4',
        testTargetPath: path.join(tmpDir, 'cap.mp4'),
      });
      try {
        await assert.rejects(
          () => mgr.handleCommand(101, {
            type: 'writeAt',
            handleId: capHandle.handleId,
            offset: MAX_EXPORT_FILE_BYTES,
            chunk: new Uint8Array([1]),
          }),
          /maximum allowed size/i,
        );
      } finally {
        await mgr.handleCommand(101, { type: 'abort', handleId: capHandle.handleId });
      }

      // Directory at target path must be refused.
      const dirTarget = path.join(tmpDir, 'existing-dir.mp4');
      await fs.mkdir(dirTarget);
      await assert.rejects(
        () => mgr.handleCommand(101, { type: 'open', extension: 'mp4', suggestedName: 'existing-dir.mp4', testTargetPath: dirTarget }),
        /symlink or directory/i,
      );

      // Symlink / junction at target path must be refused.
      const linkTarget = path.join(tmpDir, 'link-dir.mp4');
      await fs.symlink(dirTarget, linkTarget, process.platform === 'win32' ? 'junction' : 'dir');
      await assert.rejects(
        () => mgr.handleCommand(101, { type: 'open', extension: 'mp4', suggestedName: 'link-dir.mp4', testTargetPath: linkTarget }),
        /symlink or directory/i,
      );

      // Unset testSandboxDir must refuse testTargetPath.
      const noSandboxMgr = createExportStreamManager({ testSandboxDir: undefined });
      await assert.rejects(
        () => noSandboxMgr.handleCommand(101, { type: 'open', extension: 'mp4', suggestedName: 'x.mp4', testTargetPath: outPath }),
        /disabled/i,
      );

      // Concurrent open race respects MAX_ACTIVE_STREAMS_PER_WINDOW = 2 (`L2`).
      let dialogCounter = 0;
      const raceMgr = createExportStreamManager({
        showSaveDialog: async () => {
          const idx = ++dialogCounter;
          await new Promise((r) => setTimeout(r, 15));
          return { canceled: false, filePath: path.join(tmpDir, `race-${idx}.mp4`) };
        },
      });
      const raceResults = await Promise.allSettled([
        raceMgr.handleCommand(505, { type: 'open', extension: 'mp4', suggestedName: 'r1.mp4' }),
        raceMgr.handleCommand(505, { type: 'open', extension: 'mp4', suggestedName: 'r2.mp4' }),
        raceMgr.handleCommand(505, { type: 'open', extension: 'mp4', suggestedName: 'r3.mp4' }),
      ]);
      const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
      const rejected = raceResults.filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 2);
      assert.equal(rejected.length, 1);
      assert.match(String(rejected[0].reason), /Too many concurrent/i);
      await raceMgr.abortWindow(505);

      // Safe overwrite over an existing file replaces cleanly with zero leftover .sfpart/.sfprev files (`L4`).
      const overwriteHandle = await mgr.handleCommand(101, {
        type: 'open',
        extension: 'mp4',
        suggestedName: 'show-export.mp4',
        testTargetPath: outPath,
      });
      await mgr.handleCommand(101, {
        type: 'writeAt',
        handleId: overwriteHandle.handleId,
        offset: 0,
        chunk: new Uint8Array([0x00, 0x00, 0x00, 0x08, 0x66, 0x74, 0x79, 0x70]),
      });
      await mgr.handleCommand(101, { type: 'finalize', handleId: overwriteHandle.handleId });
      assert.equal((await fs.readFile(outPath)).byteLength, 8);
      const cleanList = (await fs.readdir(tmpDir)).filter((f) => f.includes('.sfpart-') || f.includes('.sfprev-'));
      assert.deepEqual(cleanList, []);

      // 6. Desktop WAV sidecar helper streams .wav via exportStream & reports cancel honestly (`M4`).
      const wavSr = 48_000;
      const wavTrack = offlineAudio.createOfflinePcmTrackFromChannels([new Float32Array(2400), new Float32Array(2400)], wavSr);
      const wavBytes = codecProbe.encodePcmTrackToWavBytes(wavTrack, 50);
      const wavPath = path.join(tmpDir, 'sidecar-test.wav');
      const bridge = { exportStream: (cmd) => mgr.handleCommand(101, cmd) };
      const wavRes = await offlineExport.writeWavSidecarViaDesktopStream(bridge, wavBytes, 'sidecar-test.wav', wavPath);
      assert.equal(wavRes.saved, true);
      assert.equal(wavRes.displayName, 'sidecar-test.wav');
      const wavDisk = await fs.readFile(wavPath);
      assert.equal(wavDisk.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(wavDisk.byteLength, wavBytes.byteLength);

      const cancelBridge = {
        exportStream: async () => ({ canceled: true }),
      };
      const wavCanceled = await offlineExport.writeWavSidecarViaDesktopStream(cancelBridge, wavBytes, 'canceled.wav');
      assert.equal(wavCanceled.saved, false);
      assert.equal(wavCanceled.canceled, true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('latches write error so finalize refuses to commit a partial/corrupt file', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-export-latch-'));
    try {
      const mgr = createExportStreamManager({ testSandboxDir: tmpDir });
      const targetPath = path.join(tmpDir, 'latch.mp4');
      const opened = await mgr.handleCommand(101, {
        type: 'open',
        extension: 'mp4',
        suggestedName: 'latch.mp4',
        testTargetPath: targetPath,
      });
      // Inject a write failure by triggering an invalid/huge offset that fails inside write, OR monkeypatching fsync/write:
      // Use a second handle closed mid-flight? Even cleaner: write a valid chunk, then force a short-write error via FileHandle prototype.
      const probeFd = await fs.open(path.join(tmpDir, 'probe.tmp'), 'w');
      const fhProto = Object.getPrototypeOf(probeFd);
      const origWrite = fhProto.write;
      await probeFd.close();
      fhProto.write = async () => { throw new Error('ENOSPC: simulated disk full'); };
      try {
        await assert.rejects(
          () => mgr.handleCommand(101, {
            type: 'writeAt',
            handleId: opened.handleId,
            offset: 0,
            chunk: new Uint8Array([1, 2, 3, 4]),
          }),
          /ENOSPC/i,
        );
        // Finalize MUST fail and MUST NOT create targetPath!
        await assert.rejects(
          () => mgr.handleCommand(101, { type: 'finalize', handleId: opened.handleId }),
          /ENOSPC/i,
        );
      } finally {
        fhProto.write = origWrite;
      }
      await assert.rejects(() => fs.stat(targetPath));
      const leftover = (await fs.readdir(tmpDir)).filter((f) => f.includes('.sfpart-'));
      assert.deepEqual(leftover, []);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Sprint E4b: Interleaved WebM+Opus streaming (H1) & Web stream abort/mismatch guards (M2/M3/L1)', () => {
  it('streams WebM + Opus clusters incrementally during the frame loop instead of buffering all video in RAM (H1)', async () => {
    const savedGlobals = {
      VideoEncoder: globalThis.VideoEncoder,
      VideoFrame: globalThis.VideoFrame,
      AudioEncoder: globalThis.AudioEncoder,
      AudioData: globalThis.AudioData,
      EncodedVideoChunk: globalThis.EncodedVideoChunk,
      EncodedAudioChunk: globalThis.EncodedAudioChunk,
      window: globalThis.window,
    };
    const writeEvents = [];
    let currentRenderedFrame = 0;
    let writableClosed = false;
    let writableAborted = false;
    const fakeWritable = {
      async write(cmd) {
        writeEvents.push({
          frameAtWrite: currentRenderedFrame,
          position: cmd.position,
          bytes: cmd.data.byteLength,
        });
      },
      async close() { writableClosed = true; },
      async abort() { writableAborted = true; },
    };

    class FakeVideoFrame {
      constructor(_canvas, init) {
        this.timestamp = init.timestamp;
        this.duration = init.duration;
        this.closed = false;
      }
      close() { this.closed = true; }
    }
    class FakeAudioData {
      constructor(init) {
        this.timestamp = init.timestamp;
        this.duration = Math.round((init.numberOfFrames / init.sampleRate) * 1_000_000);
        this.closed = false;
      }
      close() { this.closed = true; }
    }
    class FakeEncodedVideoChunk {
      constructor(init) {
        this.type = init.type;
        this.timestamp = init.timestamp;
        this.duration = init.duration;
        this._data = init.data;
        this.byteLength = init.data.byteLength;
      }
      copyTo(dst) {
        new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(this._data);
      }
    }
    class FakeEncodedAudioChunk {
      constructor(init) {
        this.type = init.type;
        this.timestamp = init.timestamp;
        this.duration = init.duration;
        this._data = init.data;
        this.byteLength = init.data.byteLength;
      }
      copyTo(dst) {
        new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(this._data);
      }
    }
    class FakeVideoEncoder {
      static async isConfigSupported(cfg) {
        // Force VP9 + Opus WebM path!
        return { supported: cfg.codec === 'vp09.00.41.08', config: cfg };
      }
      constructor(init) {
        this._init = init;
        this.encodeQueueSize = 0;
        this.state = 'unconfigured';
      }
      configure() { this.state = 'configured'; }
      encode(frame, opts) {
        // Emit large synthetic 80 KB VP9 frame immediately so StreamTarget flushes clusters mid-loop.
        const payload = new Uint8Array(80_000);
        payload.fill(0x55);
        this._init.output(
          new FakeEncodedVideoChunk({
            type: opts?.keyFrame ? 'key' : 'delta',
            timestamp: frame.timestamp,
            duration: frame.duration,
            data: payload,
          }),
          {},
        );
      }
      async flush() {}
      close() { this.state = 'closed'; }
    }
    class FakeAudioEncoder {
      static async isConfigSupported(cfg) {
        return { supported: cfg.codec === 'opus', config: cfg };
      }
      constructor(init) {
        this._init = init;
        this.encodeQueueSize = 0;
        this.state = 'unconfigured';
      }
      configure() { this.state = 'configured'; }
      encode(audioData) {
        const payload = new Uint8Array(128);
        payload.fill(0xaa);
        this._init.output(
          new FakeEncodedAudioChunk({
            type: 'key',
            timestamp: audioData.timestamp,
            duration: audioData.duration,
            data: payload,
          }),
          {},
        );
      }
      async flush() {}
      close() { this.state = 'closed'; }
    }

    globalThis.VideoEncoder = FakeVideoEncoder;
    globalThis.VideoFrame = FakeVideoFrame;
    globalThis.AudioEncoder = FakeAudioEncoder;
    globalThis.AudioData = FakeAudioData;
    globalThis.EncodedVideoChunk = FakeEncodedVideoChunk;
    globalThis.EncodedAudioChunk = FakeEncodedAudioChunk;
    globalThis.window = {};

    const fakeStillHost = {
      renderer: {
        domElement: { width: 1280, height: 720 },
        getPixelRatio: () => 1,
        setPixelRatio: () => {},
        setSize: () => {},
        getContext: () => ({
          getParameter: () => 8192,
          MAX_TEXTURE_SIZE: 0x0d33,
          MAX_RENDERBUFFER_SIZE: 0x84e8,
          MAX_SAMPLES: 0x8d57,
        }),
      },
      container: { clientWidth: 1280, clientHeight: 720 },
      camera: { aspect: 16 / 9, updateProjectionMatrix: () => {} },
      post: null,
      getRenderSettings: () => ({ aa: 'fxaa', bloom: 'off', depthFx: false, contactAo: false, heroShadows: false }),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0,
      getLinkedHighlight: () => null,
      isContextLost: () => false,
      setViewportHeight: () => {},
      restoreViewport: () => {},
    };
    const fakeSessionHost = {
      disposed: false,
      webXrLease: null,
      offlineSession: false,
      rafId: 0,
      elapsed: 0,
      standby: false,
      lastFrameTime: 0,
      deferredSceneTime: 0,
      lightingBeatPulse: 0,
      lightClockOffsetMs: 0,
      beamPhaseOffset: 0,
      washPhaseOffset: 0,
      motorPhaseOffset: 0,
      ledPhaseOffset: 0,
      pendingPreviewBeat: null,
      beamPhaseState: headMotion.createGroupPhaseState(),
      washPhaseState: headMotion.createGroupPhaseState(),
      laserSpeedPhaseOffsets: [],
      laserRotPhaseOffsets: [],
      previewFlashState: previewFlash.createPreviewFlashState(),
      audioModState: audioMod.createAudioModulationState(),
      blinderTungsten: opticsModel.createTungstenFilamentState(),
      movingFixtures: [],
      trussPods: [],
      customVideoEl: null,
      isContextLost: () => false,
      setCaptureOutputInterlock: () => {},
      startLoop: () => {},
      renderOfflineFrame: () => { currentRenderedFrame++; return true; },
    };

    const pcmTrack = offlineAudio.createOfflinePcmTrackFromChannels(
      [new Float32Array(48_000 * 2), new Float32Array(48_000 * 2)],
      48_000,
    );
    const fakeHost = {
      getOfflineSessionHost: () => fakeSessionHost,
      getStillHost: () => fakeStillHost,
      getLiveInputBlockingReason: () => null,
      getAudioSourceSpec: () => ({ kind: 'pcm', track: pcmTrack, trackName: 'Tone' }),
    };

    try {
      const res = await offlineExport.runOfflineExport(fakeHost, {
        resolution: '720p',
        fpsPreset: '30',
        durationMs: 2000, // 60 frames @ 80 KB = ~4.8 MB > 2 MiB StreamTarget chunk size!
        showTitle: 'WebM Stream H1',
        includeAudio: true,
        webWritableStream: fakeWritable,
        webDisplayName: 'webm-stream.webm',
        webExpectedContainer: 'webm',
        skipAutoDownload: true,
      });
      assert.equal(res.canceled, false);
      assert.equal(res.container, 'webm');
      assert.equal(res.audioMode, 'opus');
      assert.equal(res.frameCount, 60);
      assert.equal(writableClosed, true);
      assert.equal(writableAborted, false);
      // Prove streaming flushed chunks DURING the frame loop (well before frame 60 / finalize)!
      const midLoopWrites = writeEvents.filter((e) => e.frameAtWrite > 0 && e.frameAtWrite < 60 && e.bytes >= 100_000);
      assert.ok(midLoopWrites.length >= 1, `Expected streaming chunks during frame loop, got: ${JSON.stringify(writeEvents)}`);

      // M2/M3: Pre-opened Web writable stream MUST be aborted on container mismatch or live-input refusal!
      let mismatchAborted = false;
      await assert.rejects(
        () => offlineExport.runOfflineExport(fakeHost, {
          resolution: '720p',
          fpsPreset: '30',
          durationMs: 1000,
          includeAudio: true,
          webWritableStream: {
            async write() {},
            async close() {},
            async abort() { mismatchAborted = true; },
          },
          webDisplayName: 'wrong.mp4',
          webExpectedContainer: 'mp4',
        }),
        /requires \.webm/i,
      );
      assert.equal(mismatchAborted, true);
    } finally {
      globalThis.VideoEncoder = savedGlobals.VideoEncoder;
      globalThis.VideoFrame = savedGlobals.VideoFrame;
      globalThis.AudioEncoder = savedGlobals.AudioEncoder;
      globalThis.AudioData = savedGlobals.AudioData;
      globalThis.EncodedVideoChunk = savedGlobals.EncodedVideoChunk;
      globalThis.EncodedAudioChunk = savedGlobals.EncodedAudioChunk;
      globalThis.window = savedGlobals.window;
    }
  });
});

describe('Sprint E4b: CaptureSessionCoordinator offline interlock lifecycle', () => {
  it('refuses live inputs without disarming DMX (L1), aborts pre-opened Web stream (M2), and releases interlock on mid-export failure', async () => {
    const log = [];
    const coord = new captureSession.CaptureSessionCoordinator({
      acquireCaptureInterlock: async () => { log.push('acquire'); },
      releaseCaptureInterlock: () => { log.push('release'); },
    });
    assert.equal(coord.getMode(), 'idle');

    // 1. Live-input refusal MUST NOT acquire interlock (preserving live DMX) and MUST abort pre-opened Web stream.
    let liveStreamAborted = false;
    await assert.rejects(
      () => coord.runOfflineExport(
        {
          getOfflineSessionHost: () => null,
          getStillHost: () => null,
          getLiveInputBlockingReason: () => 'Live mic active',
          getAudioSourceSpec: () => ({ kind: 'none' }),
        },
        {
          resolution: '720p',
          fpsPreset: '30',
          durationMs: 1000,
          webWritableStream: {
            async write() {},
            async close() {},
            async abort() { liveStreamAborted = true; },
          },
        },
      ),
      /Live mic active/i,
    );
    assert.equal(coord.getMode(), 'idle');
    assert.equal(liveStreamAborted, true);
    assert.deepEqual(log, []);

    // 2. Failure after interlock acquisition (viewport not ready) MUST release interlock & abort pre-opened Web stream.
    let postInterlockStreamAborted = false;
    await assert.rejects(
      () => coord.runOfflineExport(
        {
          getOfflineSessionHost: () => null,
          getStillHost: () => null,
          getLiveInputBlockingReason: () => null,
          getAudioSourceSpec: () => ({ kind: 'none' }),
        },
        {
          resolution: '720p',
          fpsPreset: '30',
          durationMs: 1000,
          webWritableStream: {
            async write() {},
            async close() {},
            async abort() { postInterlockStreamAborted = true; },
          },
        },
      ),
      /viewport is not ready/i,
    );
    assert.equal(coord.getMode(), 'idle');
    assert.equal(postInterlockStreamAborted, true);
    assert.deepEqual(log, ['acquire', 'release']);
  });
});
