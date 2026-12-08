import type * as THREE from 'three';
import type { AudioMetrics } from '../types/show';
import type { AudioLtcConfig } from '../types/spectacleTypes';
import type { BeatGrid } from '../audio/tempoEngine';
import type { DemoTrackMap } from '../data/demoTrack';
import {
  createCameraPoseScratch,
  hasAuthoredCameraTrack,
  resolveCameraPose,
  type CameraTrackShowLike,
} from '../data/cameraTrack';
import {
  OFFLINE_DEFAULT_SAMPLE_RATE,
  OFFLINE_PCM_MAX_BYTES,
  OfflineAudioAnalyzer,
  decodeAudioBytesToPcm,
  renderDemoScoreOffline,
  type OfflinePcmTrack,
} from './offlineAudio';
import { OFFLINE_FPS_PRESETS, OfflineClock, type OfflineFpsPresetId } from './offlineClock';
import { beginOfflineRenderSession, type OfflineSessionHost, type OfflineSpectacleSessionHook } from './offlineSession';
import {
  OFFLINE_RESOLUTION_DIMENSIONS,
  OFFLINE_WEB_BLOB_MAX_DURATION_MS,
  OFFLINE_WEB_BLOB_MAX_HEIGHT,
  encodePcmTrackToWavBytes,
  probeOfflineExportCodecs,
  type OfflineCodecProbeResult,
  type OfflineContainer,
  type OfflineResolutionPreset,
} from './codecProbe';
import {
  STILL_MAX_EXTRA_RT_BYTES,
  evaluateStillResolutionCapability,
  readStillHardwareLimits,
  type StillCaptureHost,
} from './stillCapture';
import {
  applyEngineCameraShotPose,
  readEngineCameraShotPose,
  sanitizeCaptureFilenameBase,
  triggerBlobDownload,
  type EngineCaptureBindingsLike,
} from './captureSession';
import type { RenderSettings } from '../engine/renderSettings';
import { buildOfflineLtcTrackMap, stripLtcChannelFromPcm } from '../showControl/ltc/ltcTrackMap';
import * as Mp4Muxer from './vendor/mp4Muxer.mjs';
import * as WebmMuxer from './vendor/webmMuxer.mjs';

/**
 * Wave E4b (`EL8` / `EL10` / `EL11`): Deterministic WebCodecs offline video exporter.
 *
 * Strictly capture-only (`0 B` in `xr-show.html` and `index.html` static closures).
 * - Uses rational `OfflineClock` timestamps (`24/1`, `30000/1001`, `30/1`, `60/1`).
 * - Prepares program audio deterministically via `offlineAudio.ts` (`<= 256 MiB` PCM budget)
 *   and feeds pure-JS Blackman/512-FFT `AudioMetrics` into `beginOfflineRenderSession()`.
 * - Creates `new VideoFrame(canvas, { timestamp, duration })` synchronously inside the render
 *   task (keeping `preserveDrawingBuffer: false`), always closes frames in `finally`, enforces
 *   `encodeQueueSize <= 3` backpressure via `dequeue`, and inserts keyframes every 2 s.
 * - Seeks custom LED `<video>` elements frame-by-frame with `requestVideoFrameCallback` + timeout;
 *   refuses active live inputs (mic/system audio, live camera wall, VR).
 * - Streams directly to disk via Desktop positional-write IPC (`desktop/export-stream.cjs`) or
 *   Web `showSaveFilePicker().createWritable()`, with an in-memory Blob fallback capped at
 *   `<= 1080p` and `<= 10 min`.
 */

export const OFFLINE_EXPORT_SENTINEL = 'stageforge.offlineExport.v1';
export const OFFLINE_VIDEO_MAX_QUEUE_SIZE = 3;
export const OFFLINE_AUDIO_MAX_QUEUE_SIZE = 8;
export const OFFLINE_KEYFRAME_INTERVAL_SEC = 2;
export const OFFLINE_LED_VIDEO_SEEK_TIMEOUT_MS = 1_500;
export const OFFLINE_MIN_DURATION_MS = 250;
export const OFFLINE_MAX_DURATION_MS = 60 * 60 * 1000; // 60 min streaming ceiling

// Retain explicit sentinel references so bundle guards verify vendor isolation cleanly.
export const OFFLINE_VENDOR_SENTINELS = [
  Mp4Muxer.STAGEFORGE_VENDOR_MP4_MUXER_SENTINEL,
  WebmMuxer.STAGEFORGE_VENDOR_WEBM_MUXER_SENTINEL,
] as const;

export type OfflineAudioSourceSpec =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'demo';
      readonly bpm: number;
      readonly startStep?: number;
      readonly volume?: number;
      readonly trackName?: string;
    }
  | {
      readonly kind: 'file';
      readonly source: Blob | ArrayBuffer | Uint8Array;
      readonly trackName: string;
      readonly bpm: number;
      readonly volume?: number;
      readonly beatGrid?: BeatGrid | null;
      readonly trackMap?: DemoTrackMap | null;
      readonly expectedDurationSec?: number;
      readonly audioOffsetMs?: number;
    }
  | {
      readonly kind: 'pcm';
      readonly track: OfflinePcmTrack;
      readonly trackName?: string;
      readonly bpm?: number;
      readonly volume?: number;
      readonly beatGrid?: BeatGrid | null;
      readonly trackMap?: DemoTrackMap | null;
      readonly audioOffsetMs?: number;
    };

export interface OfflineExportProgress {
  readonly phase: 'preparing' | 'rendering' | 'encoding-audio' | 'finalizing';
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly percent: number;
  readonly elapsedWallMs: number;
  readonly mediaMs: number;
  readonly writtenBytes: number;
  readonly detail?: string;
}

export interface OfflineExportOptions {
  readonly resolution: OfflineResolutionPreset;
  readonly fpsPreset: OfflineFpsPresetId;
  readonly durationMs: number;
  readonly showTitle?: string;
  readonly includeAudio?: boolean;
  readonly useShowCameraTrack?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: OfflineExportProgress) => void;
  /** Optional explicit destination mode (defaults to Desktop IPC -> File System Access -> capped Blob). */
  readonly destination?: 'auto' | 'memory-blob';
  /** Desktop E2E sandboxed target path (main process rejects unless STAGEFORGE_TEST_EXPORT_DIR is set). */
  readonly desktopTestTargetPath?: string;
  /** Optional pre-opened Web FileSystemWritableFileStream (so showSaveFilePicker runs on user gesture). */
  readonly webWritableStream?: FileSystemWritableFileStream | null;
  readonly webDisplayName?: string;
  /** Container extension selected when opening `webWritableStream` (verified against runtime probe). */
  readonly webExpectedContainer?: OfflineContainer;
  /** Suppress automatic browser blob download trigger (useful in automated tests inspecting the Blob). */
  readonly skipAutoDownload?: boolean;
}

export interface OfflineExportResult {
  readonly canceled: boolean;
  readonly container: OfflineContainer;
  readonly extension: OfflineContainer;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
  readonly fpsPreset: OfflineFpsPresetId;
  readonly frameCount: number;
  readonly durationMs: number;
  readonly videoCodec: string;
  readonly audioMode: OfflineCodecProbeResult['audioMode'];
  readonly totalBytes: number;
  readonly displayName: string;
  readonly destination: 'desktop-stream' | 'web-fs-stream' | 'memory-blob';
  readonly notices: readonly string[];
  readonly blob?: Blob;
  readonly wavSidecarBlob?: Blob;
  readonly wavSidecarDisplayName?: string;
}

export interface OfflineExportHost {
  readonly getOfflineSessionHost: () => OfflineSessionHost | null;
  readonly getStillHost: () => StillCaptureHost | null;
  readonly getCameraBindings?: () => EngineCaptureBindingsLike | null;
  readonly getCameraTrack?: () => CameraTrackShowLike | null;
  readonly getLiveInputBlockingReason: () => string | null;
  readonly getAudioSourceSpec: () => OfflineAudioSourceSpec;
  readonly applyShowStateAtMs?: (nowMs: number, dtSec: number) => void;
  readonly restoreShowStateAfterExport?: () => void;
  readonly getLedVideoElement?: () => HTMLVideoElement | null;
  readonly markLedVideoTextureDirty?: () => void;
  /**
   * Wave F1 hook points (`FL11`), called in this order before frame 0 and pure no-ops when absent:
   * await spectacle readiness, analyze program audio (LTC), then prewarm the room flash governor.
   */
  readonly prepareSpectacleReady?: () => Promise<void> | undefined;
  /** Wave F5: optional persisted show Audio LTC & chase-timecode settings for deterministic offline LTC mapping. */
  readonly getOfflineLtc?: () => {
    readonly config?: AudioLtcConfig;
    readonly timecodeOffsetMs?: number;
    readonly freewheelMs?: number;
  } | undefined;
}

/**
 * The spectacle runtime surface the offline exporter drives (a structural subset of `SpectacleRuntime`), read from
 * the offline session host's `spectacle` (the engine's lazy runtime): LTC audio prep, the media → authoritative
 * show-time map (identity when absent) and the room flash governor prewarm. Reading it here instead of through App
 * callbacks keeps the startup App glue minimal (Wave F2 startup budget).
 */
export type OfflineSpectacleHooks = Required<Pick<OfflineSpectacleSessionHook, 'prepareAudio' | 'resolveShowTimeMs' | 'prewarmGovernor'>>;

export interface OfflineResolutionLedgerCheck {
  readonly allowed: boolean;
  readonly width: number;
  readonly height: number;
  readonly estimatedRtBytes: number;
  readonly bloomMode: 'off' | 'half';
  readonly disableCinematicDepth: boolean;
  readonly notices: readonly string[];
  readonly reason?: string;
}

/**
 * Evaluate `EL8` unified 256 MiB render-target ledger for an offline export resolution.
 * Steps down `Contact AO -> Depth FX -> MSAA -> Bloom` deterministically with honest notices.
 */
export function evaluateOfflineResolutionLedger(
  stillHost: StillCaptureHost,
  preset: OfflineResolutionPreset,
): OfflineResolutionLedgerCheck {
  const dims = OFFLINE_RESOLUTION_DIMENSIONS[preset];
  const limits = readStillHardwareLimits(stillHost);
  const report = evaluateStillResolutionCapability({
    width: dims.width,
    height: dims.height,
    bloomActive: limits.bloomActive,
    maxTextureSize: limits.maxTextureSize,
    maxRenderbufferSize: limits.maxRenderbufferSize,
    maxExtraRtBytes: STILL_MAX_EXTRA_RT_BYTES,
  });
  const notices: string[] = [];
  const origSettings = stillHost.getRenderSettings();
  const is4k = dims.width > 1920 || dims.height > 1080;
  let disableCinematicDepth = false;

  if (!report.allowed) {
    return {
      allowed: false,
      width: dims.width,
      height: dims.height,
      estimatedRtBytes: report.estimatedRtBytes,
      bloomMode: 'off',
      disableCinematicDepth: false,
      notices,
      reason: report.reason ?? `Cannot export ${dims.label} on this GPU.`,
    };
  }

  if (is4k) {
    // EL8 locked downgrade order: Contact AO & Depth FX first, then MSAA -> FXAA, then Bloom.
    disableCinematicDepth = true;
    notices.push('4K export stepped down: Contact AO & Depth FX off to stay within the 256 MiB VRAM cap.');
  }
  if (origSettings.aa === 'msaa') {
    notices.push(`${preset.toUpperCase()} export uses FXAA (MSAA off) to stay within the 256 MiB VRAM cap.`);
  }
  if (limits.bloomActive && report.bloomMode === 'off') {
    notices.push(`${preset.toUpperCase()} export stepped down: Bloom off to stay within the 256 MiB VRAM cap.`);
  }

  return {
    allowed: true,
    width: report.width,
    height: report.height,
    estimatedRtBytes: report.estimatedRtBytes,
    bloomMode: report.bloomMode,
    disableCinematicDepth,
    notices,
  };
}

function makeSilentAudioMetrics(trackName: string): AudioMetrics {
  return {
    playing: false,
    source: 'none',
    trackName,
    energy: 0,
    bass: 0,
    mid: 0,
    high: 0,
    beat: false,
    beatPulse: 0,
    drop: false,
    spectrum: new Float32Array(32),
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Offline export canceled.', 'AbortError');
  }
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitForEncoderQueue(
  encoder: { readonly encodeQueueSize: number; ondequeue: ((this: never, ev: Event) => unknown) | null },
  maxQueue: number,
  signal?: AbortSignal,
  getFatalError?: () => Error | null,
): Promise<void> {
  while (encoder.encodeQueueSize > maxQueue) {
    const fatal = getFatalError?.();
    if (fatal) throw fatal;
    throwIfAborted(signal);
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: unknown) => {
        if (settled) return;
        settled = true;
        encoder.ondequeue = null;
        if (timer !== null) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve();
      };
      const onAbort = () => done(new DOMException('Offline export canceled.', 'AbortError'));
      const timer = setTimeout(() => done(), 50);
      encoder.ondequeue = () => done();
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

/**
 * Seek an LED-wall `<video>` element to exact media time `targetSec` and await frame presentation
 * (`seeked` + `requestVideoFrameCallback` when supported), failing honestly on timeout (`EL10`).
 */
export async function seekLedVideoToFrame(
  video: HTMLVideoElement,
  nowMs: number,
  timeoutMs = OFFLINE_LED_VIDEO_SEEK_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  if (video.readyState < 1) {
    throw new Error('LED wall video is not ready for frame-accurate offline export.');
  }
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  const rawSec = Math.max(0, nowMs / 1000);
  const targetSec = duration > 0
    ? (video.loop ? rawSec % duration : Math.min(rawSec, Math.max(0, duration - 1e-3)))
    : rawSec;

  if (!video.paused) video.pause();
  if (Math.abs(video.currentTime - targetSec) <= 0.002 && video.readyState >= 2) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let rvfcId: number | null = null;
    const vWithRvfc = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };
    const cleanup = () => {
      if (timer !== null) clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      if (rvfcId !== null && typeof vWithRvfc.cancelVideoFrameCallback === 'function') {
        try {
          vWithRvfc.cancelVideoFrameCallback(rvfcId);
        } catch {
          // ignore
        }
      }
    };
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onAbort = () => finish(new DOMException('Offline export canceled.', 'AbortError'));
    const onError = () => finish(new Error('LED wall video failed while seeking during offline export.'));
    const onSeeked = () => {
      if (typeof vWithRvfc.requestVideoFrameCallback === 'function') {
        // Wait for the decoded video frame callback or settle quickly if Chromium already presented it.
        const rvfcTimer = setTimeout(() => finish(), 120);
        rvfcId = vWithRvfc.requestVideoFrameCallback(() => {
          clearTimeout(rvfcTimer);
          finish();
        });
      } else {
        finish();
      }
    };
    const timer = setTimeout(() => {
      finish(new Error(`Timed out seeking LED wall video to ${targetSec.toFixed(2)}s during offline export.`));
    }, timeoutMs);

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    video.currentTime = targetSec;
  });
}

interface OutputSink {
  readonly kind: 'desktop-stream' | 'web-fs-stream' | 'memory-blob';
  readonly displayName: string;
  readonly getWrittenBytes: () => number;
  readonly createMp4Target: () => Mp4Muxer.ArrayBufferTarget | Mp4Muxer.StreamTarget;
  readonly createWebmTarget: () => WebmMuxer.ArrayBufferTarget | WebmMuxer.StreamTarget;
  readonly waitBackpressure: (signal?: AbortSignal) => Promise<void>;
  readonly getFatalError: () => Error | null;
  readonly finalize: (mimeType: string) => Promise<{ readonly totalBytes: number; readonly blob?: Blob }>;
  readonly abort: () => Promise<void>;
}

function createSerializedStreamSink(params: {
  readonly kind: 'desktop-stream' | 'web-fs-stream';
  readonly displayName: string;
  readonly writeChunkAt: (offset: number, chunk: Uint8Array) => Promise<void>;
  readonly finishStream: () => Promise<number>;
  readonly abortStream: () => Promise<void>;
}): OutputSink {
  let chain: Promise<void> = Promise.resolve();
  let pendingWrites = 0;
  let maxEndOffset = 0;
  let fatalError: Error | null = null;
  let finalized = false;
  let aborted = false;

  const onData = (data: Uint8Array, position: number) => {
    if (fatalError || finalized || aborted) return;
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const end = position + copy.byteLength;
    if (end > maxEndOffset) maxEndOffset = end;
    pendingWrites++;
    chain = chain
      .then(async () => {
        if (fatalError || aborted) return;
        await params.writeChunkAt(position, copy);
      })
      .catch((err) => {
        if (!fatalError) fatalError = err instanceof Error ? err : new Error(String(err));
      })
      .finally(() => {
        pendingWrites = Math.max(0, pendingWrites - 1);
      });
  };

  return {
    kind: params.kind,
    displayName: params.displayName,
    getWrittenBytes: () => maxEndOffset,
    createMp4Target: () => new Mp4Muxer.StreamTarget({ onData, chunked: true, chunkSize: 2 * 1024 * 1024 }),
    createWebmTarget: () => new WebmMuxer.StreamTarget({ onData, chunked: true, chunkSize: 2 * 1024 * 1024 }),
    waitBackpressure: async (signal?: AbortSignal) => {
      while (pendingWrites > 4) {
        if (fatalError) throw fatalError;
        throwIfAborted(signal);
        await yieldMacrotask();
      }
      if (fatalError) throw fatalError;
    },
    getFatalError: () => fatalError,
    finalize: async () => {
      await chain;
      if (fatalError) throw fatalError;
      const totalBytes = await params.finishStream();
      finalized = true;
      return { totalBytes: totalBytes || maxEndOffset };
    },
    abort: async () => {
      if (finalized || aborted) return;
      aborted = true;
      await chain.catch(() => {});
      await params.abortStream().catch(() => {});
    },
  };
}

function createMemoryBlobSink(displayName: string): OutputSink {
  let mp4Target: Mp4Muxer.ArrayBufferTarget | null = null;
  let webmTarget: WebmMuxer.ArrayBufferTarget | null = null;
  return {
    kind: 'memory-blob',
    displayName,
    getWrittenBytes: () => mp4Target?.buffer?.byteLength ?? webmTarget?.buffer?.byteLength ?? 0,
    createMp4Target: () => {
      mp4Target = new Mp4Muxer.ArrayBufferTarget();
      return mp4Target;
    },
    createWebmTarget: () => {
      webmTarget = new WebmMuxer.ArrayBufferTarget();
      return webmTarget;
    },
    waitBackpressure: async () => {},
    getFatalError: () => null,
    finalize: async (mimeType: string) => {
      const buf = mp4Target?.buffer ?? webmTarget?.buffer;
      if (!buf || buf.byteLength === 0) {
        throw new Error('Offline export muxer produced an empty video buffer.');
      }
      const blob = new Blob([buf], { type: mimeType });
      return { totalBytes: blob.size, blob };
    },
    abort: async () => {},
  };
}

/**
 * Helper to open a Web File System Access writable stream directly inside a user-click handler
 * before awaiting async codec/audio prep (preserving browser user-activation requirements).
 */
export async function promptWebExportWritableStream(
  suggestedBaseName: string,
  container: OfflineContainer,
): Promise<
  | { readonly stream: FileSystemWritableFileStream; readonly displayName: string }
  | { readonly canceled: true }
  | { readonly error: string }
  | null
> {
  const picker = (window as unknown as {
    showSaveFilePicker?: (opts: unknown) => Promise<{
      readonly name: string;
      createWritable: () => Promise<FileSystemWritableFileStream>;
    }>;
  }).showSaveFilePicker;
  if (typeof picker !== 'function') return null;

  const ext = `.${container}`;
  const suggestedName = `${sanitizeCaptureFilenameBase(suggestedBaseName)}${ext}`;
  try {
    const handle = await picker({
      suggestedName,
      types: [
        container === 'mp4'
          ? { description: 'MP4 Video', accept: { 'video/mp4': ['.mp4'] } }
          : { description: 'WebM Video', accept: { 'video/webm': ['.webm'] } },
      ],
    });
    const stream = await handle.createWritable();
    return { stream, displayName: handle.name || suggestedName };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { canceled: true };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Direct disk file picker could not open (${msg}); falling back to browser download.` };
  }
}

const WAV_STREAM_CHUNK_BYTES = 4 * 1024 * 1024;

export interface DesktopExportStreamClient {
  readonly exportStream: NonNullable<NonNullable<Window['stageforgeDesktop']>['exportStream']>;
}

/**
 * Stream a WAV sidecar file through the Desktop positional-write IPC channel (`extension: 'wav'`),
 * avoiding Electron's `will-download` filter and ensuring honest save/cancel reporting (`EL10`).
 */
export async function writeWavSidecarViaDesktopStream(
  bridge: DesktopExportStreamClient,
  wavBytes: Uint8Array,
  suggestedName: string,
  testTargetPath?: string,
): Promise<{ readonly saved: true; readonly displayName: string; readonly totalBytes: number } | { readonly saved: false; readonly canceled: true }> {
  const opened = await bridge.exportStream({
    type: 'open',
    extension: 'wav',
    suggestedName,
    title: 'Save Synchronized WAV Audio Sidecar',
    ...(testTargetPath ? { testTargetPath } : {}),
  });
  if (opened.canceled) {
    return { saved: false, canceled: true };
  }
  const handleId = opened.handleId;
  try {
    for (let offset = 0; offset < wavBytes.byteLength; offset += WAV_STREAM_CHUNK_BYTES) {
      const slice = wavBytes.subarray(offset, Math.min(wavBytes.byteLength, offset + WAV_STREAM_CHUNK_BYTES));
      await bridge.exportStream({ type: 'writeAt', handleId, offset, chunk: slice });
    }
    const finalized = await bridge.exportStream({ type: 'finalize', handleId });
    return {
      saved: true,
      displayName: finalized.displayName || opened.displayName,
      totalBytes: finalized.totalBytes,
    };
  } catch (err) {
    await bridge.exportStream({ type: 'abort', handleId }).catch(() => {});
    throw err;
  }
}

/**
 * Execute a full deterministic offline video export (`EL8` / `EL10` / `EL11`).
 */
export async function runOfflineExport(
  host: OfflineExportHost,
  options: OfflineExportOptions,
): Promise<OfflineExportResult> {
  const startedAtWall = performance.now();
  const signal = options.signal;
  let unclaimedWebStream: FileSystemWritableFileStream | null = options.webWritableStream ?? null;
  const abortUnclaimedWebStream = async () => {
    if (!unclaimedWebStream) return;
    const stream = unclaimedWebStream;
    unclaimedWebStream = null;
    await stream.abort().catch(() => {});
  };

  let sink: OutputSink | null = null;
  let finalizedOk = false;
  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;
  let offlineSession: ReturnType<typeof beginOfflineRenderSession> | null = null;
  let ltcSessionHostRef: OfflineSessionHost | null = null;
  let ltcTimeMapInstalled = false;
  let viewportResized = false;

  // Restoration snapshots populated once stillHost is validated and before viewport resize.
  let restoreCtx: {
    readonly stillHost: StillCaptureHost;
    readonly renderer: StillCaptureHost['renderer'];
    readonly camera: StillCaptureHost['camera'];
    readonly post: StillCaptureHost['post'];
    readonly origPixelRatio: number;
    readonly isOrtho: boolean;
    readonly origAspect: number;
    readonly origOrthoLeft: number;
    readonly origOrthoRight: number;
    readonly origPostCamera: THREE.Camera | undefined;
    readonly highlight: THREE.Object3D | null;
    readonly origHighlightVisible: boolean | undefined;
    readonly camBindings: EngineCaptureBindingsLike | null;
    readonly origCamPose: ReturnType<typeof readEngineCameraShotPose> | null;
  } | null = null;

  let containerForCancel: OfflineContainer = 'mp4';
  let mimeTypeForCancel = 'video/mp4';
  let widthForCancel = 0;
  let heightForCancel = 0;
  let videoCodecForCancel = '';
  let audioModeForCancel: OfflineCodecProbeResult['audioMode'] = 'none';
  let notices: string[] = [];
  let durationMs = 0;

  try {
    throwIfAborted(signal);

    durationMs = Math.round(options.durationMs);
    if (!Number.isFinite(durationMs) || durationMs < OFFLINE_MIN_DURATION_MS || durationMs > OFFLINE_MAX_DURATION_MS) {
      throw new Error(`Offline export duration must be between ${OFFLINE_MIN_DURATION_MS} ms and 60 minutes.`);
    }
    const fpsSpec = OFFLINE_FPS_PRESETS[options.fpsPreset];
    if (!fpsSpec) {
      throw new Error(`Unsupported offline export frame rate preset: ${String(options.fpsPreset)}.`);
    }

    // 1. Refuse active live inputs (mic/system audio, live camera wall, VR).
    const liveBlock = host.getLiveInputBlockingReason();
    if (liveBlock) {
      throw new Error(liveBlock);
    }

    const stillHost = host.getStillHost();
    const sessionHost = host.getOfflineSessionHost();
    if (!stillHost || !sessionHost) {
      throw new Error('Stage viewport is not ready for offline video export.');
    }
    const captureBlocked = stillHost.getCaptureBlockedReason?.();
    if (captureBlocked) {
      throw new Error(captureBlocked);
    }
    if (stillHost.isContextLost()) {
      throw new Error('Cannot export offline video while the WebGL graphics context is lost.');
    }

    // 2. Check unified 256 MiB RT ledger (`EL8`).
    const ledger = evaluateOfflineResolutionLedger(stillHost, options.resolution);
    if (!ledger.allowed) {
      throw new Error(ledger.reason ?? `Cannot export ${options.resolution} on this GPU.`);
    }
    notices = [...ledger.notices];

    // 3. Probe WebCodecs via `isConfigSupported` (`EL10`, zero UA sniffing).
    const rawAudioSpec = host.getAudioSourceSpec();
    const includeAudio = options.includeAudio !== false;
    const audioSpec = includeAudio ? rawAudioSpec : { kind: 'none' as const };
    const ltcCfg = host.getOfflineLtc?.();
    const audioLtc = ltcCfg?.config;
    // Decode program-audio LTC whenever configured on a file/PCM source — even for video-only (`includeAudio: false`) exports!
    const useOfflineProgramLtc = Boolean(
      audioLtc
      && audioLtc.source === 'program-audio-channel'
      && (rawAudioSpec.kind === 'file' || rawAudioSpec.kind === 'pcm'),
    );
    const wantAudio = audioSpec.kind !== 'none';
    const probeSampleRate = rawAudioSpec.kind === 'pcm' ? rawAudioSpec.track.sampleRate : OFFLINE_DEFAULT_SAMPLE_RATE;
    const rawPcmChannels = rawAudioSpec.kind === 'pcm' ? rawAudioSpec.track.numberOfChannels : 2;
    const probeChannels = rawAudioSpec.kind === 'pcm'
      ? Math.max(1, Math.min(2, useOfflineProgramLtc ? Math.max(1, rawPcmChannels - 1) : rawPcmChannels))
      : 2;
    const codecCap = await probeOfflineExportCodecs({
      width: ledger.width,
      height: ledger.height,
      fpsPreset: options.fpsPreset,
      includeAudio: wantAudio,
      sampleRate: probeSampleRate,
      strictSampleRate: rawAudioSpec.kind === 'pcm',
      numberOfChannels: probeChannels,
    });
    if (!codecCap.available || !codecCap.container || !codecCap.videoCodec || !codecCap.muxerVideoCodec) {
      throw new Error(codecCap.reason ?? 'Offline export is unavailable in this browser. Use Real-Time Recording instead.');
    }
    const container: OfflineContainer = codecCap.container;
    const extension: OfflineContainer = container;
    containerForCancel = container;
    mimeTypeForCancel = codecCap.mimeType;
    widthForCancel = codecCap.width;
    heightForCancel = codecCap.height;
    videoCodecForCancel = codecCap.videoCodec;
    audioModeForCancel = codecCap.audioMode;
    if (codecCap.audioNotice) notices.push(codecCap.audioNotice);

    // 4. Validate pre-opened Web file picker container match (`M3`) & select bounded output sink BEFORE heavy work.
    if (unclaimedWebStream && options.webExpectedContainer && options.webExpectedContainer !== container) {
      throw new Error(
        `Selected save file uses .${options.webExpectedContainer}, but this export requires .${container}. Retry export to pick a matching file.`,
      );
    }

    const baseName = sanitizeCaptureFilenameBase(options.showTitle || 'stageforge-show');
    const suggestedFileName = `${baseName}-${options.resolution}-${options.fpsPreset}fps.${extension}`;
    const desktopBridge = options.destination === 'memory-blob'
      ? null
      : (window.stageforgeDesktop?.exportStream ? (window.stageforgeDesktop as DesktopExportStreamClient) : null);

    if (desktopBridge) {
      await abortUnclaimedWebStream();
      const opened = await desktopBridge.exportStream({
        type: 'open',
        extension,
        suggestedName: suggestedFileName,
        title: `Export Offline ${container.toUpperCase()} Video`,
        ...(options.desktopTestTargetPath ? { testTargetPath: options.desktopTestTargetPath } : {}),
      });
      if (opened.canceled) {
        return {
          canceled: true,
          container,
          extension,
          mimeType: codecCap.mimeType,
          width: codecCap.width,
          height: codecCap.height,
          fpsPreset: options.fpsPreset,
          frameCount: 0,
          durationMs,
          videoCodec: codecCap.videoCodec,
          audioMode: codecCap.audioMode,
          totalBytes: 0,
          displayName: suggestedFileName,
          destination: 'desktop-stream',
          notices,
        };
      }
      const handleId = opened.handleId;
      sink = createSerializedStreamSink({
        kind: 'desktop-stream',
        displayName: opened.displayName,
        writeChunkAt: async (offset, chunk) => {
          await desktopBridge.exportStream({ type: 'writeAt', handleId, offset, chunk });
        },
        finishStream: async () => {
          const res = await desktopBridge.exportStream({ type: 'finalize', handleId });
          return res.totalBytes;
        },
        abortStream: async () => {
          await desktopBridge.exportStream({ type: 'abort', handleId });
        },
      });
    } else if (unclaimedWebStream) {
      const writable = unclaimedWebStream;
      unclaimedWebStream = null;
      sink = createSerializedStreamSink({
        kind: 'web-fs-stream',
        displayName: options.webDisplayName || suggestedFileName,
        writeChunkAt: async (offset, chunk) => {
          await writable.write({ type: 'write', position: offset, data: chunk as Uint8Array<ArrayBuffer> });
        },
        finishStream: async () => {
          await writable.close();
          return 0;
        },
        abortStream: async () => {
          await writable.abort().catch(() => {});
        },
      });
    } else {
      // Web in-memory Blob fallback strictly capped at <= 1080p and <= 10 min (`EL10`).
      if (codecCap.height > OFFLINE_WEB_BLOB_MAX_HEIGHT) {
        throw new Error(
          '4K offline export requires streaming disk output (StageForge Desktop or a browser supporting showSaveFilePicker). Choose 1080p or 720p for in-memory web export.',
        );
      }
      if (durationMs > OFFLINE_WEB_BLOB_MAX_DURATION_MS) {
        throw new Error(
          'In-memory web offline export is capped at 10 minutes. Use StageForge Desktop or a streaming file-picker browser for longer exports.',
        );
      }
      sink = createMemoryBlobSink(suggestedFileName);
    }

    const activeSink = sink;
    const clock = new OfflineClock(durationMs, fpsSpec);
    const totalFrames = clock.totalFrames;
    const emitProgress = (
      phase: OfflineExportProgress['phase'],
      frameIndex: number,
      mediaMs: number,
      detail?: string,
    ) => {
      options.onProgress?.({
        phase,
        frameIndex,
        totalFrames,
        percent: totalFrames > 0 ? Math.min(100, Math.round((frameIndex / totalFrames) * 100)) : 0,
        elapsedWallMs: performance.now() - startedAtWall,
        mediaMs,
        writtenBytes: activeSink.getWrittenBytes(),
        detail,
      });
    };

    let pcmTrack: OfflinePcmTrack | null = null;
    let audioAnalyzer: OfflineAudioAnalyzer | null = null;
    let ltcResolveShowTimeMs: ((mediaMs: number) => number) | null = null;
    let encoderFatalError: Error | null = null;

    // Snapshot viewport, renderer, post, camera, and highlight state inside try for guaranteed restoration in `finally`.
    const { renderer, camera, post } = stillHost;
    const srcCanvas = renderer.domElement;
    const origSettings = stillHost.getRenderSettings();
    const tier = stillHost.getRenderTier();
    const reducedMotion = stillHost.getPrefersReducedMotion();
    const bloomStrength = stillHost.getBloomStrength();
    const origPixelRatio = renderer.getPixelRatio();
    const isOrtho = 'isOrthographicCamera' in camera && Boolean(camera.isOrthographicCamera);
    const origAspect = !isOrtho ? (camera as THREE.PerspectiveCamera).aspect : 1;
    const origOrthoLeft = isOrtho ? (camera as THREE.OrthographicCamera).left : -1;
    const origOrthoRight = isOrtho ? (camera as THREE.OrthographicCamera).right : 1;
    const origPostCamera = post?.camera;
    const highlight = stillHost.getLinkedHighlight();
    const origHighlightVisible = highlight?.visible;
    const camBindings = host.getCameraBindings?.() ?? null;
    const origCamPose = camBindings ? readEngineCameraShotPose(camBindings) : null;
    restoreCtx = {
      stillHost,
      renderer,
      camera,
      post,
      origPixelRatio,
      isOrtho,
      origAspect,
      origOrthoLeft,
      origOrthoRight,
      origPostCamera,
      highlight,
      origHighlightVisible,
      camBindings,
      origCamPose,
    };

    // 5. Prepare deterministic program audio (`E4a` `offlineAudio.ts`, `<= 256 MiB` PCM cap).
    // Note: when program-audio LTC is configured on a file/PCM source, decode it EVEN for video-only (`includeAudio: false`)
    // exports so the LTC show-time map stays identical whether or not audio is muxed, then discard PCM if audio is excluded.
    const decodeSource = wantAudio ? audioSpec : (useOfflineProgramLtc ? rawAudioSpec : { kind: 'none' as const });
    if (decodeSource.kind !== 'none') {
      emitProgress('preparing', 0, 0, wantAudio ? 'Preparing deterministic audio PCM…' : 'Decoding offline Audio LTC track…');
      throwIfAborted(signal);
      const targetSampleRate = codecCap.audioSampleRate || OFFLINE_DEFAULT_SAMPLE_RATE;
      if (decodeSource.kind === 'pcm') {
        pcmTrack = decodeSource.track;
      } else if (decodeSource.kind === 'demo') {
        pcmTrack = await renderDemoScoreOffline({
          durationMs,
          bpm: decodeSource.bpm,
          startStep: decodeSource.startStep ?? 0,
          volume: decodeSource.volume ?? 0.72,
          sampleRate: targetSampleRate,
          maxBytes: OFFLINE_PCM_MAX_BYTES,
        });
      } else if (decodeSource.kind === 'file') {
        pcmTrack = await decodeAudioBytesToPcm(decodeSource.source, {
          sampleRate: targetSampleRate,
          maxBytes: OFFLINE_PCM_MAX_BYTES,
          expectedDurationSec: decodeSource.expectedDurationSec,
          expectedChannels: 2,
        });
      }
      // Wave F5: decode program-audio LTC ONCE before frame 0 and strip the LTC channel BEFORE FFT, booms, or muxing.
      if (pcmTrack && useOfflineProgramLtc && audioLtc) {
        emitProgress('preparing', 0, 0, 'Decoding offline Audio LTC track…');
        throwIfAborted(signal);
        const trackOffsetMs = decodeSource.kind === 'file' || decodeSource.kind === 'pcm' ? (decodeSource.audioOffsetMs ?? 0) : 0;
        const ltcMap = buildOfflineLtcTrackMap(pcmTrack, audioLtc, {
          timecodeOffsetMs: ltcCfg?.timecodeOffsetMs,
          freewheelMs: ltcCfg?.freewheelMs,
          audioOffsetMs: trackOffsetMs,
        });
        if (ltcMap.locked) {
          ltcResolveShowTimeMs = ltcMap.resolveShowTimeMs;
        } else {
          notices.push(`Audio LTC configured on channel ${audioLtc.channel}, but no SMPTE LTC lock was found; exported using media clock.`);
        }
        pcmTrack = wantAudio ? stripLtcChannelFromPcm(pcmTrack, audioLtc.channel) : null;
      } else if (!wantAudio) {
        pcmTrack = null;
      }
      if (pcmTrack && wantAudio) {
        audioAnalyzer = new OfflineAudioAnalyzer(pcmTrack);
      }
    }

    throwIfAborted(signal);

    // 6. Initialize vendored MIT muxer + WebCodecs VideoEncoder (& optional AudioEncoder).
    const audioChannels = pcmTrack ? Math.max(1, Math.min(2, pcmTrack.numberOfChannels)) : 2;
    const audioSampleRate = pcmTrack ? pcmTrack.sampleRate : codecCap.audioSampleRate;
    let activeAudioMode = codecCap.audioMode;
    let activeAudioCodec = codecCap.audioCodec;
    let activeAudioBitrate = codecCap.audioBitrate;
    if (pcmTrack && (audioChannels !== probeChannels || audioSampleRate !== codecCap.audioSampleRate) && (activeAudioMode === 'aac' || activeAudioMode === 'opus')) {
      const reprobed = await probeOfflineExportCodecs({
        width: ledger.width,
        height: ledger.height,
        fpsPreset: options.fpsPreset,
        includeAudio: true,
        sampleRate: audioSampleRate,
        strictSampleRate: true,
        numberOfChannels: audioChannels,
      });
      if (reprobed.available && reprobed.container === codecCap.container) {
        activeAudioMode = reprobed.audioMode;
        activeAudioCodec = reprobed.audioCodec;
        activeAudioBitrate = reprobed.audioBitrate;
        audioModeForCancel = activeAudioMode;
        if (reprobed.audioNotice) notices.push(reprobed.audioNotice);
      } else {
        // Never retain an audio codec rejected for the stripped PCM channel count / sample rate;
        // keep the already-opened video container and fall back cleanly to a synchronized WAV sidecar.
        activeAudioMode = 'wav-sidecar';
        activeAudioCodec = null;
        audioModeForCancel = activeAudioMode;
        notices.push(
          `Muxed ${codecCap.audioMode.toUpperCase()} (${audioChannels} ch @ ${audioSampleRate} Hz) is unavailable after stripping the LTC channel; saving synchronized WAV sidecar.`,
        );
      }
    }
    const useMuxedAudio = Boolean(pcmTrack && (activeAudioMode === 'aac' || activeAudioMode === 'opus'));

    let addVideoChunk: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
    let addAudioChunk: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void;
    let finalizeMuxer: () => void;

    if (codecCap.container === 'mp4') {
      const target = activeSink.createMp4Target();
      const muxer = new Mp4Muxer.Muxer({
        target,
        video: {
          codec: 'avc',
          width: codecCap.width,
          height: codecCap.height,
          frameRate: fpsSpec.num / fpsSpec.den,
        },
        ...(useMuxedAudio
          ? {
              audio: {
                codec: 'aac',
                numberOfChannels: audioChannels,
                sampleRate: audioSampleRate,
              },
            }
          : {}),
        fastStart: activeSink.kind === 'memory-blob' ? 'in-memory' : false,
        firstTimestampBehavior: 'strict',
      });
      addVideoChunk = (chunk, meta) => muxer.addVideoChunk(chunk, meta);
      addAudioChunk = (chunk, meta) => muxer.addAudioChunk(chunk, meta);
      finalizeMuxer = () => muxer.finalize();
    } else {
      const target = activeSink.createWebmTarget();
      const muxer = new WebmMuxer.Muxer({
        target,
        video: {
          codec: 'V_VP9',
          width: codecCap.width,
          height: codecCap.height,
          frameRate: fpsSpec.num / fpsSpec.den,
        },
        ...(useMuxedAudio
          ? {
              audio: {
                codec: 'A_OPUS',
                numberOfChannels: audioChannels,
                sampleRate: audioSampleRate,
              },
            }
          : {}),
        firstTimestampBehavior: 'strict',
      });
      addVideoChunk = (chunk, meta) => muxer.addVideoChunk(chunk, meta);
      addAudioChunk = (chunk, meta) => muxer.addAudioChunk(chunk, meta);
      finalizeMuxer = () => muxer.finalize();
    }

    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          addVideoChunk(chunk, meta);
        } catch (err) {
          if (!encoderFatalError) encoderFatalError = err instanceof Error ? err : new Error(String(err));
        }
      },
      error: (err) => {
        if (!encoderFatalError) encoderFatalError = err instanceof Error ? err : new Error(String(err));
      },
    });
    const videoConfig: VideoEncoderConfig = {
      codec: codecCap.videoCodec,
      width: codecCap.width,
      height: codecCap.height,
      bitrate: codecCap.videoBitrate,
      framerate: fpsSpec.num / fpsSpec.den,
      ...(codecCap.videoHardwareAcceleration ? { hardwareAcceleration: codecCap.videoHardwareAcceleration } : {}),
      ...(codecCap.container === 'mp4' ? { avc: { format: 'avc' } } : {}),
    };
    videoEncoder.configure(videoConfig);

    if (useMuxedAudio && activeAudioCodec) {
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          try {
            addAudioChunk(chunk, meta);
          } catch (err) {
            if (!encoderFatalError) encoderFatalError = err instanceof Error ? err : new Error(String(err));
          }
        },
        error: (err) => {
          if (!encoderFatalError) encoderFatalError = err instanceof Error ? err : new Error(String(err));
        },
      });
      audioEncoder.configure({
        codec: activeAudioCodec,
        sampleRate: audioSampleRate,
        numberOfChannels: audioChannels,
        bitrate: activeAudioBitrate,
      });
    }

    // 7. Resize renderer/post cleanly for offline resolution (`EL8`) & begin isolated offline session (`E4a`).
    if (highlight) highlight.visible = false;
    const exportSettings: RenderSettings = {
      ...origSettings,
      aa: origSettings.aa === 'msaa' ? 'fxaa' : origSettings.aa,
      bloom: ledger.bloomMode === 'off' ? 'off' : origSettings.bloom === 'off' ? 'off' : 'half',
      ...(ledger.disableCinematicDepth
        ? { depthFx: false, contactAo: false, heroShadows: false }
        : {}),
    };
    viewportResized = true;
    renderer.setPixelRatio(1);
    renderer.setSize(codecCap.width, codecCap.height, false);
    if (!isOrtho) {
      (camera as THREE.PerspectiveCamera).aspect = codecCap.width / codecCap.height;
      camera.updateProjectionMatrix();
    } else {
      const ortho = camera as THREE.OrthographicCamera;
      const halfH = Math.abs(ortho.top - ortho.bottom) * 0.5;
      const halfW = halfH * (codecCap.width / codecCap.height);
      ortho.left = -halfW;
      ortho.right = halfW;
      ortho.updateProjectionMatrix();
    }
    if (post) {
      post.camera = camera;
      post.applySettings(codecCap.width, codecCap.height, 1, exportSettings, tier, reducedMotion, bloomStrength);
    }
    stillHost.setViewportHeight(codecCap.height);

    // Prepare any lazy spectacle runtime BEFORE beginOfflineRenderSession so snapshot/reset captures it cleanly (`L8`).
    await host.prepareSpectacleReady?.();
    // Start isolated deterministic session (stops live rAF, resets clocks/governors/pods/fixtures/particles/spectacle).
    offlineSession = beginOfflineRenderSession(sessionHost);
    ltcSessionHostRef = sessionHost;
    const spectacle = () => sessionHost.spectacle;
    if (ltcResolveShowTimeMs) {
      spectacle()?.setTimeMapHook?.(ltcResolveShowTimeMs);
      ltcTimeMapInstalled = true;
    }
    if (pcmTrack) {
      // F3 `H1`: the acoustic boom mix maps show time back to track time (media time + the analyzer's audio offset).
      const trackOffsetMs = audioSpec.kind === 'file' || audioSpec.kind === 'pcm' ? (audioSpec.audioOffsetMs ?? 0) : 0;
      await spectacle()?.prepareAudio?.(pcmTrack, { audioOffsetMs: trackOffsetMs });
    }
    // Prewarm ends exactly at the export range start (first exported frame's media time, mapped to show time).
    const rangeStartMs = clock.nowMs;
    const showTimeMs = (ms: number) => (ltcResolveShowTimeMs ? ltcResolveShowTimeMs(ms) : (spectacle()?.resolveShowTimeMs?.(ms) ?? ms));
    spectacle()?.prewarmGovernor?.(showTimeMs(rangeStartMs), fpsSpec.num / fpsSpec.den);

    const cameraTrack = options.useShowCameraTrack ? host.getCameraTrack?.() ?? null : null;
    const useCameraTrack = Boolean(cameraTrack && camBindings && hasAuthoredCameraTrack(cameraTrack));
    const fallbackPose = origCamPose
      ? { position: origCamPose.position, target: origCamPose.target, fov: origCamPose.fov }
      : { position: [0, 8, 26] as [number, number, number], target: [0, 4, 0] as [number, number, number], fov: 50 };
    const cameraOutScratch = createCameraPoseScratch();

    const keyframeIntervalFrames = Math.max(1, Math.round((fpsSpec.num / fpsSpec.den) * OFFLINE_KEYFRAME_INTERVAL_SEC));
    const silentAudio = makeSilentAudioMetrics(options.showTitle || 'Offline Export');

    // Interleaved audio encoding cursor (`H1`): feed planar 1024-sample AudioData slices in lockstep
    // with each rendered video frame so WebM (`webm-muxer`) and MP4 (`mp4-muxer`) stream chunks to
    // disk continuously without buffering the full video in RAM.
    const audioSr = pcmTrack?.sampleRate ?? audioSampleRate;
    const totalAudioSamples = pcmTrack ? Math.round((durationMs / 1000) * audioSr) : 0;
    const audioOffsetMs = (audioSpec.kind === 'file' || audioSpec.kind === 'pcm')
      ? (audioSpec.audioOffsetMs ?? 0)
      : 0;
    const sampleShift = Math.round((audioOffsetMs / 1000) * audioSr);
    const audioChunkFrames = 1024;
    let nextAudioSample = 0;

    const encodeAudioUpToSample = async (targetSample: number) => {
      if (!audioEncoder || !pcmTrack) return;
      const limit = Math.min(totalAudioSamples, targetSample);
      while (nextAudioSample < limit) {
        throwIfAborted(signal);
        if (encoderFatalError) throw encoderFatalError;
        const sinkErr = activeSink.getFatalError();
        if (sinkErr) throw sinkErr;
        await waitForEncoderQueue(
          audioEncoder,
          OFFLINE_AUDIO_MAX_QUEUE_SIZE,
          signal,
          () => encoderFatalError ?? activeSink.getFatalError(),
        );
        await activeSink.waitBackpressure(signal);

        const count = Math.min(audioChunkFrames, totalAudioSamples - nextAudioSample);
        const planar = new Float32Array(count * audioChannels);
        const srcStart = nextAudioSample + sampleShift;
        for (let c = 0; c < audioChannels; c++) {
          const srcCh = pcmTrack.channels[c] ?? pcmTrack.channels[0];
          const dstBase = c * count;
          const validDstStart = srcStart < 0 ? Math.min(count, -srcStart) : 0;
          const readStart = Math.max(0, srcStart);
          const avail = Math.max(0, Math.min(count - validDstStart, srcCh.length - readStart));
          if (avail > 0) {
            planar.set(srcCh.subarray(readStart, readStart + avail), dstBase + validDstStart);
          }
        }
        const timestampUs = Math.round((nextAudioSample / audioSr) * 1_000_000);
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: audioSr,
          numberOfFrames: count,
          numberOfChannels: audioChannels,
          timestamp: timestampUs,
          data: planar,
        });
        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
        nextAudioSample += count;
      }
    };

    // 8. Deterministic frame pump (`EL10`) with interleaved audio slices (`H1`).
    while (!clock.done) {
      const tick = clock.next()!;
      throwIfAborted(signal);
      if (encoderFatalError) throw encoderFatalError;
      const sinkErr = activeSink.getFatalError();
      if (sinkErr) throw sinkErr;
      if (stillHost.isContextLost()) {
        throw new Error('WebGL graphics context was lost during offline export.');
      }

      // Backpressure on both encoder queue (<= 3) and streaming disk writes.
      await waitForEncoderQueue(videoEncoder, OFFLINE_VIDEO_MAX_QUEUE_SIZE, signal, () => encoderFatalError ?? activeSink.getFatalError());
      await activeSink.waitBackpressure(signal);

      // Evaluate show state / timeline at exact media time.
      host.applyShowStateAtMs?.(showTimeMs(tick.nowMs), tick.dtSec);

      // Seek LED-wall video element if present.
      const ledVideo = host.getLedVideoElement?.() ?? null;
      if (ledVideo && ledVideo.readyState >= 1) {
        await seekLedVideoToFrame(ledVideo, tick.nowMs, OFFLINE_LED_VIDEO_SEEK_TIMEOUT_MS, signal);
        host.markLedVideoTextureDirty?.();
      }

      // Apply v23 Show Camera Track pose if enabled and authored (synced to LTC show time when active).
      if (useCameraTrack && cameraTrack && camBindings) {
        const pose = resolveCameraPose(showTimeMs(tick.nowMs), cameraTrack, cameraOutScratch, fallbackPose);
        if (pose.hasPose) {
          applyEngineCameraShotPose(camBindings, {
            position: pose.position,
            target: pose.target,
            fov: pose.fov,
            projection: 'perspective',
            viewMode: 'perspective',
            zoom: 1,
          });
        }
      }

      // Sample deterministic offline audio metrics for this exact frame timestamp.
      let frameAudio: AudioMetrics = silentAudio;
      if (audioAnalyzer && audioSpec.kind !== 'none') {
        if (audioSpec.kind === 'demo') {
          frameAudio = audioAnalyzer.sampleAt(tick.nowMs, tick.dtSec, {
            source: 'synth',
            playing: true,
            trackName: audioSpec.trackName ?? 'Arena Anthem',
            bpm: audioSpec.bpm,
            demoStartStep: audioSpec.startStep ?? 0,
            volume: 1, // DemoScore offline PCM is already scaled by volume during OfflineAudioContext render.
          });
        } else if (audioSpec.kind === 'file') {
          frameAudio = audioAnalyzer.sampleAt(tick.nowMs, tick.dtSec, {
            source: 'file',
            playing: true,
            trackName: audioSpec.trackName,
            bpm: audioSpec.bpm,
            volume: audioSpec.volume ?? 0.72,
            beatGrid: audioSpec.beatGrid ?? null,
            demoTrackMap: audioSpec.trackMap ?? undefined,
            audioOffsetMs: audioSpec.audioOffsetMs ?? 0,
          });
        } else if (audioSpec.kind === 'pcm') {
          frameAudio = audioAnalyzer.sampleAt(tick.nowMs, tick.dtSec, {
            source: 'file',
            playing: true,
            trackName: audioSpec.trackName ?? 'Audio',
            bpm: audioSpec.bpm ?? 128,
            volume: audioSpec.volume ?? 1,
            beatGrid: audioSpec.beatGrid ?? null,
            demoTrackMap: audioSpec.trackMap ?? undefined,
            audioOffsetMs: audioSpec.audioOffsetMs ?? 0,
          });
        }
      }

      // Render exact offline frame & synchronously grab VideoFrame BEFORE returning to event loop (`preserveDrawingBuffer: false`).
      offlineSession.renderFrame(tick.nowMs, frameAudio, tick.dtSec);
      const frame = new VideoFrame(srcCanvas, {
        timestamp: tick.timestampUs,
        duration: tick.durationUs,
      });
      try {
        const keyFrame = tick.frameIndex === 0 || tick.frameIndex % keyframeIntervalFrames === 0;
        videoEncoder.encode(frame, { keyFrame });
      } finally {
        frame.close();
      }

      // Encode corresponding audio slice up through the end of this frame so muxer clusters stream monotonically.
      if (audioEncoder && pcmTrack) {
        const targetSample = Math.ceil(((tick.timestampUs + tick.durationUs) / 1_000_000) * audioSr);
        await encodeAudioUpToSample(targetSample);
      }

      emitProgress('rendering', tick.frameIndex + 1, tick.nowMs);
      // Yield periodically so UI progress & Cancel stay responsive without starving throughput.
      if (tick.frameIndex % 2 === 1) {
        await yieldMacrotask();
      }
    }

    // 9. Encode any remaining audio tail samples up to exact export duration.
    if (audioEncoder && pcmTrack && nextAudioSample < totalAudioSamples) {
      emitProgress('encoding-audio', totalFrames, durationMs, 'Finishing audio track…');
      await encodeAudioUpToSample(totalAudioSamples);
    }

    // 10. Flush encoders, finalize muxer, flush disk stream (fsync + atomic rename).
    emitProgress('finalizing', totalFrames, durationMs, 'Finalizing container…');
    throwIfAborted(signal);
    await videoEncoder.flush();
    if (audioEncoder) await audioEncoder.flush();
    if (encoderFatalError) throw encoderFatalError;

    finalizeMuxer();
    const finalSink = await activeSink.finalize(codecCap.mimeType);
    finalizedOk = true;

    if (finalSink.blob && !options.skipAutoDownload) {
      triggerBlobDownload(finalSink.blob, activeSink.displayName);
    }

    // Optional WAV sidecar when WebCodecs audio encoder was unavailable (`EL10`, `M4`).
    let wavSidecarBlob: Blob | undefined;
    let wavSidecarDisplayName: string | undefined;
    if (activeAudioMode === 'wav-sidecar' && pcmTrack) {
      const wavBytes = encodePcmTrackToWavBytes(pcmTrack, durationMs);
      const suggestedWavName = activeSink.displayName.replace(/\.(mp4|webm)$/i, '') + '.wav';
      if (desktopBridge) {
        const testWavPath = options.desktopTestTargetPath
          ? options.desktopTestTargetPath.replace(/\.(mp4|webm)$/i, '.wav')
          : undefined;
        try {
          const wavRes = await writeWavSidecarViaDesktopStream(
            desktopBridge,
            wavBytes,
            suggestedWavName,
            testWavPath,
          );
          if (wavRes.saved) {
            wavSidecarDisplayName = wavRes.displayName;
          } else {
            notices.push('WAV audio sidecar save was canceled; only the video-only file was saved.');
          }
        } catch (wavErr) {
          const msg = wavErr instanceof Error ? wavErr.message : String(wavErr);
          notices.push(`Video file saved, but WAV audio sidecar failed to write: ${msg}`);
        }
      } else {
        wavSidecarBlob = new Blob([wavBytes as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
        wavSidecarDisplayName = suggestedWavName;
        if (!options.skipAutoDownload) {
          triggerBlobDownload(wavSidecarBlob, wavSidecarDisplayName);
        }
      }
    }

    return {
      canceled: false,
      container,
      extension,
      mimeType: codecCap.mimeType,
      width: codecCap.width,
      height: codecCap.height,
      fpsPreset: options.fpsPreset,
      frameCount: totalFrames,
      durationMs,
      videoCodec: codecCap.videoCodec,
      audioMode: activeAudioMode,
      totalBytes: finalSink.totalBytes,
      displayName: activeSink.displayName,
      destination: activeSink.kind,
      notices,
      ...(finalSink.blob ? { blob: finalSink.blob } : {}),
      ...(wavSidecarBlob ? { wavSidecarBlob } : {}),
      ...(wavSidecarDisplayName ? { wavSidecarDisplayName } : {}),
    };
  } catch (err) {
    await abortUnclaimedWebStream();
    if (sink && !finalizedOk) {
      await sink.abort().catch(() => {});
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        canceled: true,
        container: containerForCancel,
        extension: containerForCancel,
        mimeType: mimeTypeForCancel,
        width: widthForCancel,
        height: heightForCancel,
        fpsPreset: options.fpsPreset,
        frameCount: 0,
        durationMs,
        videoCodec: videoCodecForCancel,
        audioMode: audioModeForCancel,
        totalBytes: 0,
        displayName: sink?.displayName ?? options.webDisplayName ?? '',
        destination: sink?.kind ?? 'memory-blob',
        notices,
      };
    }
    throw err;
  } finally {
    await abortUnclaimedWebStream();
    if (videoEncoder && videoEncoder.state !== 'closed') {
      try { videoEncoder.close(); } catch { /* ignore */ }
    }
    if (audioEncoder && audioEncoder.state !== 'closed') {
      try { audioEncoder.close(); } catch { /* ignore */ }
    }
    if (sink && !finalizedOk) {
      await sink.abort().catch(() => {});
    }
    if (ltcTimeMapInstalled) {
      try { ltcSessionHostRef?.spectacle?.setTimeMapHook?.(null); } catch { /* ignore */ }
    }
    if (offlineSession?.active) {
      try { offlineSession.end(); } catch { /* ignore */ }
    }
    try { host.restoreShowStateAfterExport?.(); } catch { /* ignore */ }
    if (viewportResized && restoreCtx) {
      const r = restoreCtx;
      if (r.highlight && r.origHighlightVisible !== undefined) r.highlight.visible = r.origHighlightVisible;
      if (r.post && r.origPostCamera !== undefined) r.post.camera = r.origPostCamera;
      r.renderer.setPixelRatio(r.origPixelRatio);
      if (!r.isOrtho) {
        (r.camera as THREE.PerspectiveCamera).aspect = r.origAspect;
      } else {
        const ortho = r.camera as THREE.OrthographicCamera;
        ortho.left = r.origOrthoLeft;
        ortho.right = r.origOrthoRight;
      }
      r.camera.updateProjectionMatrix();
      r.stillHost.restoreViewport();
      if (r.camBindings && r.origCamPose) {
        applyEngineCameraShotPose(r.camBindings, r.origCamPose);
      }
    }
  }
}
