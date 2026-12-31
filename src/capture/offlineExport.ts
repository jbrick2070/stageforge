import type * as THREE from 'three';
import type { AudioMetrics, CameraPreset, RigConfig, ScreenRef, ShowState } from '../types/show';
import type { ShowTimeline } from '../data/showFile';
import { createTakeFrameCursor, type ResolvedTakeFrame, type TransportFrame } from '../data/showClock';
import type { StageEngine } from '../engine/StageEngine';
import type { AudioLtcConfig } from '../types/spectacleTypes';
import type { BeatGrid } from '../audio/tempoEngine';
import type { DemoTrackMap } from '../data/demoTrack';
import {
  createCameraPoseCursor,
  hasAuthoredCameraTrack,
  type CameraTrackShowLike,
} from '../data/cameraTrack';
import {
  OFFLINE_DEFAULT_SAMPLE_RATE,
  OFFLINE_PCM_MAX_BYTES,
  OfflineAudioAnalyzer,
  decodeAudioBytesToPcm,
  probeAudioSourceHeader,
  renderDemoScoreOffline,
  residentPcmBufferCount,
  type OfflinePcmTrack,
} from './offlineAudio';
import { OFFLINE_FPS_PRESETS, OfflineClock, type OfflineFpsPresetId } from './offlineClock';
import { beginOfflineRenderSession, type OfflineSessionHost, type OfflineSpectacleSessionHook } from './offlineSession';
import {
  OFFLINE_RESOLUTION_DIMENSIONS,
  OFFLINE_WEB_BLOB_MAX_BYTES,
  maxWebBlobDurationMs,
  projectOfflineOutputBytes,
  OFFLINE_WEB_BLOB_MAX_HEIGHT,
  encodePcmChunkToInt16Bytes,
  encodePcmTrackToWavBytes,
  encodeWavHeader,
  probeOfflineExportCodecs,
  resolveWavEncodeLayout,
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
import { buildOfflineLtcTrackMap, stripLtcChannelFromPcm, type OfflineLtcTrackMap } from '../showControl/ltc/ltcTrackMap';
import { decodeLtcChannel, type LtcDecodedFrame } from '../showControl/ltc/ltcDecoder';
import * as Mp4Muxer from './vendor/mp4Muxer.mjs';
import { AAC_BLOCK_SAMPLES, AAC_LEAD_SAMPLES, AAC_TAIL_SAMPLES, calibrateAacPresentation } from './aacPresentation';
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
const OFFLINE_LED_IMAGE_LOAD_TIMEOUT_MS = 1_500;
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
      /** True when `getAudioSourceSpec(startMs)` already resolved `startStep` at `startMs` (`R5-M2`). */
      readonly rangeOffsetApplied?: boolean;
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
      /** True when `getAudioSourceSpec(startMs)` already resolved `audioOffsetMs` at `startMs` (`R5-M2`). */
      readonly rangeOffsetApplied?: boolean;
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
      readonly rangeOffsetApplied?: boolean;
    };

export interface OfflineExportProgress {
  readonly phase: 'preparing' | 'rendering' | 'encoding-audio' | 'finalizing' | 'committing';
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly percent: number;
  readonly elapsedWallMs: number;
  readonly mediaMs: number;
  readonly writtenBytes: number;
  readonly detail?: string;
}

export interface OfflinePreEncodeFrameInfo {
  readonly frameIndex: number;
  readonly nowMs: number;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

export type OfflinePreEncodeFrameHook = (info: OfflinePreEncodeFrameInfo) => Promise<void> | void;

export interface OfflineExportOptions {
  readonly resolution: OfflineResolutionPreset;
  readonly fpsPreset: OfflineFpsPresetId;
  readonly durationMs: number;
  /** Optional show start offset in milliseconds (default 0; shifts show clock, camera track, DemoScore beat, and booms). */
  readonly startMs?: number;
  readonly showTitle?: string;
  readonly includeAudio?: boolean;
  readonly useShowCameraTrack?: boolean;
  /** Optional linear-light sub-frame motion blur accumulation for smooth fast beams. */
  readonly filmLook?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: OfflineExportProgress) => void;
  /** Optional synchronous pre-encode readback hook invoked immediately before `new VideoFrame(srcCanvas)` (`H2`). */
  readonly onPreEncodeFrame?: OfflinePreEncodeFrameHook;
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
  /** Upper bound for each encoder flush and for draining queued disk writes before commit (default 60 s). */
  readonly finalizeTimeoutMs?: number;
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
  readonly boomMixReport?: {
    readonly enabled: boolean;
    readonly booms: number;
    readonly mixed: number;
    readonly droppedOutOfRange: number;
    readonly bankBytes: number;
  } | null;
  readonly blob?: Blob;
  readonly wavSidecarBlob?: Blob;
  readonly wavSidecarDisplayName?: string;
}

export interface OfflineExportHost {
  readonly getOfflineSessionHost: () => OfflineSessionHost | null;
  readonly getStillHost: () => StillCaptureHost | null;
  readonly getCameraBindings?: () => EngineCaptureBindingsLike | null;
  readonly getCameraTrack?: () => CameraTrackShowLike | null;
  readonly getOwnShow?: () => {
    readonly rig: RigConfig;
    readonly reducedMotion: boolean;
    readonly camera: CameraPreset;
    readonly setCameraPreset: (p: CameraPreset) => void;
  } | null;
  readonly getLiveInputBlockingReason: () => string | null;
  readonly getAudioSourceSpec: (atMs?: number) => OfflineAudioSourceSpec;
  readonly getTakeVisuals?: () => OfflineTakeVisuals | undefined;
  readonly applyShowStateAtMs?: (nowMs: number, dtSec: number) => void;
  readonly restoreShowStateAfterExport?: () => void;
  readonly getLedVideoElement?: () => HTMLVideoElement | null;
  readonly markLedVideoTextureDirty?: () => void;
  /** Wave N (Sprint 62): shared-clock AV mapping videos sought once per offline frame. */
  readonly getAvOfflineExportVideos?: (showSeconds: number) => Array<{
    readonly video: HTMLVideoElement;
    readonly targetSeconds: number;
    readonly texture: { needsUpdate: boolean };
  }>;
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

interface OfflineTakeVisuals {
  readonly engine: Pick<StageEngine, 'getOfflineSessionHost' | 'setShowState' | 'setBumpState' | 'setCuePreviewLevels' | 'clearCuePreviewLevels' | 'setMissingScreen'>;
  readonly take?: ShowTimeline | null;
  readonly readDesk: (sampleScreen?: boolean) => TransportFrame;
  readonly wallLook: (look: ShowState, screen: ScreenRef) => ShowState;
  readonly suspendCuePreview: () => () => void;
}

export function beginOfflineTakeVisuals(input: OfflineTakeVisuals) {
  const { engine, take, readDesk, wallLook } = input;
  const desk = readDesk();
  const screen = readDesk(true).screen;
  const media = engine.getOfflineSessionHost() as OfflineSessionHost & {
    customTex?: THREE.Texture | null;
    lastCustomUrl?: string | null;
    currentState?: ShowState;
  };
  const hidden = !desk.look.led.enabled || desk.look.led.visualMode !== 'custom';
  const playing = screen.playing || (screen.kind === 'video' && hidden && media.customVideoEl && media.screenWantsPlay);
  // A running desk clip starts at show zero. A paused clip keeps its held position.
  const base = { ...desk, screen: playing ? { ...screen, playing: true, offsetSeconds: 0 } : screen };
  const readFrame = take?.events.length ? createTakeFrameCursor(take, base) : null;
  const restorePreview = input.suspendCuePreview();
  let renderLook = base.look;
  let frame: ResolvedTakeFrame | undefined;
  const applyFrameLevels = () => {
    if (frame) engine.setBumpState(frame.bump);
    const levels = frame?.resolvedCuePreview?.levels;
    if (levels) engine.setCuePreviewLevels(levels.beamIntensity, levels.washIntensity);
    else engine.clearCuePreviewLevels();
  };
  const setMissingScreen = (look: ShowState, screen: ScreenRef) => {
    engine.setMissingScreen(screen.kind !== 'none' && !look.led.customMediaUrl ? screen.name : null);
  };
  return {
    apply(showMs: number) {
      frame = readFrame?.(showMs, true);
      const screen = frame?.screen ?? base.screen;
      renderLook = frame ? wallLook(frame.look, screen) : base.look;
      if (media.currentState !== renderLook) engine.setShowState(renderLook);
      if (frame) setMissingScreen(renderLook, screen);
      applyFrameLevels();
      const { led } = renderLook;
      if (!led.enabled || led.visualMode !== 'custom' || !led.customMediaUrl) return;
      if (led.customMediaType === 'image') return { imageUrl: led.customMediaUrl };
      if (led.customMediaType !== 'video') return;
      const video = media.customVideoEl;
      if (!video) throw new Error('The bound LED wall video could not open for offline export.');
      // The take cursor resolves event ordering at integer milliseconds. Keep the
      // fractional interval when seeking decoded video between those events.
      const clipDeltaMs = frame && take ? Math.min(showMs, take.durationMs) - frame.atMs : showMs;
      const clipMs = (screen.offsetSeconds ?? 0) * 1000 + (screen.playing ? clipDeltaMs : 0);
      return { video, clipMs };
    },
    markVideoTextureDirty(video: HTMLVideoElement) {
      if (media.customVideoEl !== video) throw new Error('The LED wall video changed during offline export.');
      if (media.customTex) media.customTex.needsUpdate = true;
    },
    finishMediaFrame() {
      // A controller can update the desk while the current frame waits for decoding.
      if (media.currentState !== renderLook) engine.setShowState(renderLook);
      applyFrameLevels();
    },
    async waitForImage(url: string, signal?: AbortSignal) {
      const deadline = performance.now() + OFFLINE_LED_IMAGE_LOAD_TIMEOUT_MS;
      while (true) {
        throwIfAborted(signal);
        if (media.lastCustomUrl !== url) throw new Error('The LED wall image changed during offline export.');
        if (media.customTex) return;
        if (performance.now() >= deadline) throw new Error('Timed out loading the LED wall image during offline export.');
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
    },
    restore() {
      try {
        const latest = readDesk();
        engine.setShowState(latest.look);
        engine.setBumpState(latest.bump);
        setMissingScreen(wallLook(latest.look, latest.screen), latest.screen);
        if (latest.screen !== desk.screen || latest.look.led.customMediaUrl !== desk.look.led.customMediaUrl) return latest.screen;
      } finally {
        restorePreview();
      }
    },
  };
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

function evaluateOfflineDimensionsLedger(
  stillHost: StillCaptureHost,
  width: number,
  height: number,
  label: string,
): OfflineResolutionLedgerCheck {
  const limits = readStillHardwareLimits(stillHost);
  const report = evaluateStillResolutionCapability({
    width,
    height,
    bloomActive: limits.bloomActive,
    maxTextureSize: limits.maxTextureSize,
    maxRenderbufferSize: limits.maxRenderbufferSize,
    maxExtraRtBytes: STILL_MAX_EXTRA_RT_BYTES,
  });
  const notices: string[] = [];
  const origSettings = stillHost.getRenderSettings();
  const is4k = width * height > 1920 * 1080;
  let disableCinematicDepth = false;

  if (!report.allowed) {
    return {
      allowed: false,
      width,
      height,
      estimatedRtBytes: report.estimatedRtBytes,
      bloomMode: 'off',
      disableCinematicDepth: false,
      notices,
      reason: report.reason ?? `Cannot export ${label} on this GPU.`,
    };
  }

  if (is4k) {
    // EL8 locked downgrade order: Contact AO & Depth FX first, then MSAA -> FXAA, then Bloom.
    disableCinematicDepth = true;
    notices.push('4K export stepped down: Contact AO & Depth FX off to stay within the 256 MiB VRAM cap.');
  }
  if (origSettings.aa === 'msaa') {
    notices.push(`${label} export uses FXAA (MSAA off) to stay within the 256 MiB VRAM cap.`);
  }
  if (limits.bloomActive && report.bloomMode === 'off') {
    notices.push(`${label} export stepped down: Bloom off to stay within the 256 MiB VRAM cap.`);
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

/**
 * Evaluate `EL8` unified 256 MiB render-target ledger for an offline export resolution.
 * Steps down `Contact AO -> Depth FX -> MSAA -> Bloom` deterministically with honest notices.
 */
export function evaluateOfflineResolutionLedger(
  stillHost: StillCaptureHost,
  preset: OfflineResolutionPreset,
): OfflineResolutionLedgerCheck {
  const dims = OFFLINE_RESOLUTION_DIMENSIONS[preset];
  const label = preset === 'vertical' ? '9:16' : preset.toUpperCase();
  return evaluateOfflineDimensionsLedger(stillHost, dims.width, dims.height, label);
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
  const rawSec = Math.max(0, nowMs / 1000);
  if (!video.paused) video.pause();
  const clipTime = () => {
    const duration = video.duration;
    return Number.isFinite(duration) && duration > 0
      ? (video.loop ? rawSec % duration : Math.min(rawSec, Math.max(0, duration - 1e-3)))
      : rawSec;
  };
  if (video.readyState >= 2 && !video.seeking && !video.error && Math.abs(video.currentTime - clipTime()) <= 0.002) return;

  await new Promise<void>((resolve, reject) => {
    const readyEvents = ['loadedmetadata', 'loadeddata', 'seeked'];
    let targetSec: number | undefined;
    let awaitingSeek = false;
    let seekCompleted = false;
    let presentationTimer: ReturnType<typeof setTimeout> | undefined;
    let frameCallback: number | undefined;
    const finish = (error?: unknown) => {
      clearTimeout(timer);
      clearTimeout(presentationTimer);
      for (const event of readyEvents) video.removeEventListener(event, checkReady);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      if (frameCallback !== undefined) video.cancelVideoFrameCallback?.(frameCallback);
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => finish(new DOMException('Offline export canceled.', 'AbortError'));
    const onError = () => finish(new Error('LED wall video failed to load or seek during offline export.'));
    const checkReady = (event?: Event) => {
      if (video.error) return onError();
      if (event?.type === 'seeked') seekCompleted = true;
      if (video.readyState < 1) return;
      if (targetSec === undefined) {
        targetSec = clipTime();
        if (Math.abs(video.currentTime - targetSec) > 0.002) {
          awaitingSeek = true;
          try { video.currentTime = targetSec; } catch (error) { finish(error); }
          return;
        }
        awaitingSeek = video.seeking;
      }
      if (video.seeking || video.readyState < 2 || frameCallback !== undefined) return;
      if (awaitingSeek && !seekCompleted) return;
      if (awaitingSeek && video.requestVideoFrameCallback) {
        // A detached LED video may have already presented its decoded frame.
        presentationTimer = setTimeout(() => finish(), 120);
        frameCallback = video.requestVideoFrameCallback(() => finish());
      } else finish();
    };
    const timer = setTimeout(() => {
      finish(new Error(`Timed out preparing LED wall video at ${(targetSec ?? rawSec).toFixed(2)}s during offline export.`));
    }, timeoutMs);

    for (const event of readyEvents) video.addEventListener(event, checkReady);
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    checkReady();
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
  /** Wait (abortable, bounded) for queued writes to land. After this resolves only `finalize` remains. */
  readonly drain: (signal?: AbortSignal, timeoutMs?: number) => Promise<void>;
  readonly finalize: (mimeType: string) => Promise<{ readonly totalBytes: number; readonly blob?: Blob }>;
  readonly abort: () => Promise<void>;
}

const SINK_ABORT_SETTLE_MS = 5_000;

/** Race a promise against abort and a timeout so a stuck encoder or disk write can never hang finalization. */
export function raceAbortOrTimeout<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      cleanup();
      fn();
    };
    const onAbort = () => finish(() => reject(new DOMException('Offline export canceled.', 'AbortError')));
    const timer = setTimeout(
      () => finish(() => reject(new Error(`${label} did not finish within ${Math.round(timeoutMs / 1000)} s. The export was stopped and nothing was saved.`))),
      timeoutMs,
    );
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    work.then((v) => finish(() => resolve(v)), (e) => finish(() => reject(e)));
  });
}

export function createSerializedStreamSink(params: {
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
    drain: async (signal, timeoutMs = 60_000) => {
      await raceAbortOrTimeout(chain, signal, timeoutMs, 'Writing the export to disk');
      if (fatalError) throw fatalError;
    },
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
      // A hung write must not block cleanup forever: give queued writes a bounded chance to settle.
      await raceAbortOrTimeout(chain.catch(() => {}), undefined, SINK_ABORT_SETTLE_MS, 'Stopping disk writes').catch(() => {});
      await params.abortStream().catch(() => {});
    },
  };
}

const MEMORY_SINK_PAGE_BYTES = 4 * 1024 * 1024;

/** Reserve the actual sidecar size before creating any output buffers. The video sink enforces the remaining cap on writes. */
export function checkOfflineBlobBudget(params: {
  readonly sinkKind: OutputSink['kind'];
  readonly durationMs: number;
  readonly videoBitrate: number;
  readonly muxedAudioBitrate: number;
  readonly aacPaddingMs: number;
  readonly wavBytes: number;
}): number {
  const { sinkKind, durationMs, videoBitrate, muxedAudioBitrate, aacPaddingMs } = params;
  // Desktop writes any WAV directly to disk. A browser file-picker stream still builds its WAV as a Blob.
  if (sinkKind === 'desktop-stream') return OFFLINE_WEB_BLOB_MAX_BYTES;
  const { wavBytes } = params;
  const videoBytes = sinkKind === 'memory-blob'
    ? projectOfflineOutputBytes(videoBitrate, muxedAudioBitrate, durationMs)
      + projectOfflineOutputBytes(0, muxedAudioBitrate, aacPaddingMs)
    : 0;
  if (videoBytes + wavBytes > OFFLINE_WEB_BLOB_MAX_BYTES) {
    const output = wavBytes > 0
      ? (sinkKind === 'memory-blob' ? 'The video and separate WAV together exceed' : 'The separate WAV exceeds')
      : 'The in-memory video exceeds';
    const resolution = sinkKind === 'memory-blob' && videoBytes > 0 ? ' or choose a lower video resolution' : '';
    throw new Error(`${output} the 512 MiB in-memory export limit. Shorten the export${resolution}, or use StageForge Desktop.`);
  }
  return OFFLINE_WEB_BLOB_MAX_BYTES - wavBytes;
}

/**
 * Bounded in-memory sink for the web fallback. Muxers write through a positional `StreamTarget`
 * into lazily allocated 4 MiB pages, and every write is checked against `maxBytes` BEFORE any
 * page is allocated, so the write phase holds the real file size plus at most one page (no doubling
 * backing store). Finalizing wraps pages into Blobs in groups and frees each group right after, so the
 * copy `Blob` makes of its parts is bounded to one group rather than doubling the whole file.
 */
export function createBoundedMemoryBlobSink(
  displayName: string,
  maxBytes: number = OFFLINE_WEB_BLOB_MAX_BYTES,
  pageBytes: number = MEMORY_SINK_PAGE_BYTES,
): OutputSink & { readonly getAllocatedBytes: () => number } {
  const pages = new Map<number, Uint8Array>();
  let maxEnd = 0;
  let fatalError: Error | null = null;
  const onData = (data: Uint8Array, position: number) => {
    if (fatalError || data.byteLength === 0) return;
    const end = position + data.byteLength;
    if (!Number.isSafeInteger(end) || end > maxBytes) {
      fatalError = new Error(
        `In-memory export exceeded its ${Math.round(maxBytes / (1024 * 1024))} MiB limit. Choose a shorter duration or a lower resolution, or use StageForge Desktop or a file-picker browser.`,
      );
      pages.clear();
      return;
    }
    let cursor = 0;
    while (cursor < data.byteLength) {
      const abs = position + cursor;
      const pageIndex = Math.floor(abs / pageBytes);
      const inPage = abs - pageIndex * pageBytes;
      const n = Math.min(pageBytes - inPage, data.byteLength - cursor);
      let page = pages.get(pageIndex);
      if (!page) {
        page = new Uint8Array(pageBytes);
        pages.set(pageIndex, page);
      }
      page.set(data.subarray(cursor, cursor + n), inPage);
      cursor += n;
    }
    if (end > maxEnd) maxEnd = end;
  };
  return {
    kind: 'memory-blob',
    displayName,
    getWrittenBytes: () => maxEnd,
    getAllocatedBytes: () => pages.size * pageBytes,
    createMp4Target: () => new Mp4Muxer.StreamTarget({ onData, chunked: true, chunkSize: 2 * 1024 * 1024 }),
    createWebmTarget: () => new WebmMuxer.StreamTarget({ onData, chunked: true, chunkSize: 2 * 1024 * 1024 }),
    waitBackpressure: async () => {
      if (fatalError) throw fatalError;
    },
    getFatalError: () => fatalError,
    drain: async () => {
      if (fatalError) throw fatalError;
    },
    finalize: async (mimeType: string) => {
      if (fatalError) throw fatalError;
      if (maxEnd === 0) {
        throw new Error('Offline export muxer produced an empty video buffer.');
      }
      const lastPage = Math.floor((maxEnd - 1) / pageBytes);
      const groupPages = 16;
      const groups: Blob[] = [];
      for (let start = 0; start <= lastPage; start += groupPages) {
        const parts: Uint8Array<ArrayBuffer>[] = [];
        const stop = Math.min(lastPage, start + groupPages - 1);
        for (let i = start; i <= stop; i++) {
          const page = (pages.get(i) ?? new Uint8Array(pageBytes)) as Uint8Array<ArrayBuffer>;
          parts.push(i === lastPage ? (page.subarray(0, maxEnd - i * pageBytes) as Uint8Array<ArrayBuffer>) : page);
          pages.delete(i);
        }
        groups.push(new Blob(parts));
      }
      const blob = new Blob(groups, { type: mimeType });
      pages.clear();
      return { totalBytes: blob.size, blob };
    },
    abort: async () => {
      pages.clear();
    },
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
 * Stream a PCM track directly to a WAV sidecar file through Desktop positional-write IPC using a single
 * reusable `<= 4 MiB` scratch buffer (`R4-M4`: never allocates a full-duration contiguous WAV ArrayBuffer).
 */
export async function streamPcmWavSidecarViaDesktopStream(
  bridge: DesktopExportStreamClient,
  track: Pick<OfflinePcmTrack, 'channels' | 'numberOfChannels' | 'sampleRate' | 'length'>,
  maxDurationMs: number | undefined,
  startOffsetMs: number,
  suggestedName: string,
  testTargetPath?: string,
): Promise<{ readonly saved: true; readonly displayName: string; readonly totalBytes: number } | { readonly saved: false; readonly canceled: true }> {
  const layout = resolveWavEncodeLayout(track, maxDurationMs, startOffsetMs);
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
    const header = encodeWavHeader(layout);
    await bridge.exportStream({ type: 'writeAt', handleId, offset: 0, chunk: header });
    const framesPerChunk = Math.max(1, Math.floor(WAV_STREAM_CHUNK_BYTES / layout.blockAlign));
    const scratchBytes = Math.min(layout.dataBytes, framesPerChunk * layout.blockAlign);
    const scratch = scratchBytes > 0 ? new Uint8Array(scratchBytes) : undefined;
    let fileOffset = header.byteLength;
    for (let frameStart = 0; frameStart < layout.frameCount; frameStart += framesPerChunk) {
      const count = Math.min(framesPerChunk, layout.frameCount - frameStart);
      const chunk = encodePcmChunkToInt16Bytes(
        track,
        frameStart,
        count,
        layout.sampleShift,
        layout.numChannels,
        scratch,
      );
      await bridge.exportStream({ type: 'writeAt', handleId, offset: fileOffset, chunk });
      fileOffset += chunk.byteLength;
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

/** Build a WAV `Blob` in bounded `<= 4 MiB` chunks so Web sidecar fallback avoids one huge contiguous ArrayBuffer (`R4-M4`). */
function createChunkedWavBlob(
  track: Pick<OfflinePcmTrack, 'channels' | 'numberOfChannels' | 'sampleRate' | 'length'>,
  maxDurationMs: number | undefined,
  startOffsetMs: number,
): Blob {
  const layout = resolveWavEncodeLayout(track, maxDurationMs, startOffsetMs);
  if (layout.totalBytes <= WAV_STREAM_CHUNK_BYTES) {
    return new Blob([encodePcmTrackToWavBytes(track, maxDurationMs, startOffsetMs) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
  }
  // Blob parts compose without retaining a second set of all PCM byte arrays.
  const parts: Blob[] = [new Blob([encodeWavHeader(layout) as Uint8Array<ArrayBuffer>])];
  const framesPerChunk = Math.max(1, Math.floor(WAV_STREAM_CHUNK_BYTES / layout.blockAlign));
  for (let frameStart = 0; frameStart < layout.frameCount; frameStart += framesPerChunk) {
    const count = Math.min(framesPerChunk, layout.frameCount - frameStart);
    const chunk = encodePcmChunkToInt16Bytes(track, frameStart, count, layout.sampleShift, layout.numChannels);
    parts.push(new Blob([chunk as Uint8Array<ArrayBuffer>]));
  }
  return new Blob(parts, { type: 'audio/wav' });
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

interface ExportViewportSnapshot {
  readonly stillHost: StillCaptureHost;
  readonly renderer: StillCaptureHost['renderer'];
  readonly origCamera: StillCaptureHost['camera'];
  readonly exportCamera: THREE.Camera;
  readonly post: StillCaptureHost['post'];
  readonly origSettings: RenderSettings;
  readonly tier: ReturnType<StillCaptureHost['getRenderTier']>;
  readonly reducedMotion: boolean;
  readonly bloomStrength: number;
  readonly origCssWidth: number;
  readonly origCssHeight: number;
  readonly origPixelRatio: number;
  readonly origIsOrtho: boolean;
  readonly switchedOrthoToPersp: boolean;
  readonly origPerspAspect: number;
  readonly origPerspFov: number | null;
  readonly origPerspPose: {
    readonly position: [number, number, number];
    readonly target: [number, number, number];
    readonly fov: number;
    readonly projection: 'perspective';
    readonly viewMode: 'perspective';
    readonly zoom: number;
  } | null;
  readonly origOrthoLeft: number;
  readonly origOrthoRight: number;
  readonly origOrthoZoom: number;
  readonly origPostCamera: THREE.Camera | undefined;
  readonly highlight: THREE.Object3D | null;
  readonly origHighlightVisible: boolean | undefined;
  readonly camBindings: EngineCaptureBindingsLike | null;
  readonly origCamPose: ReturnType<typeof readEngineCameraShotPose> | null;
}

/**
 * Snapshot live viewport, post-processing, and BOTH perspective & orthographic camera state (`M2`),
 * switch to perspective BEFORE sizing when a perspective camera track starts from an ortho view,
 * and apply the offline resolution & ledger-derived render settings.
 */
function configureExportViewportAndCamera(
  stillHost: StillCaptureHost,
  camBindings: EngineCaptureBindingsLike | null,
  width: number,
  height: number,
  ledger: Pick<OfflineResolutionLedgerCheck, 'bloomMode' | 'disableCinematicDepth'>,
  useCameraTrack: boolean,
): ExportViewportSnapshot {
  const { renderer, camera: origCamera, post } = stillHost;
  const srcCanvas = renderer.domElement;
  const origSettings = stillHost.getRenderSettings();
  const tier = stillHost.getRenderTier();
  const reducedMotion = stillHost.getPrefersReducedMotion();
  const bloomStrength = stillHost.getBloomStrength();
  const origPixelRatio = renderer.getPixelRatio();
  const origCssWidth = Math.max(1, stillHost.container.clientWidth || Math.round(srcCanvas.width / Math.max(0.5, origPixelRatio)));
  const origCssHeight = Math.max(1, stillHost.container.clientHeight || Math.round(srcCanvas.height / Math.max(0.5, origPixelRatio)));
  const origIsOrtho = 'isOrthographicCamera' in origCamera && Boolean((origCamera as THREE.OrthographicCamera).isOrthographicCamera);
  const perspCam = (camBindings?.perspectiveCamera ?? (!origIsOrtho ? origCamera : null)) as THREE.PerspectiveCamera | null;
  const origPerspAspect = perspCam ? perspCam.aspect : origCssWidth / Math.max(1, origCssHeight);
  const origPerspFov = perspCam ? perspCam.fov : null;
  const origPerspPose = camBindings
    ? {
        position: [
          camBindings.perspectiveCamera.position.x,
          camBindings.perspectiveCamera.position.y,
          camBindings.perspectiveCamera.position.z,
        ] as [number, number, number],
        target: [
          camBindings.perspectiveControls.target.x,
          camBindings.perspectiveControls.target.y,
          camBindings.perspectiveControls.target.z,
        ] as [number, number, number],
        fov: camBindings.perspectiveCamera.fov,
        projection: 'perspective' as const,
        viewMode: 'perspective' as const,
        zoom: camBindings.perspectiveCamera.zoom,
      }
    : null;
  const origOrthoCam = origIsOrtho ? (origCamera as THREE.OrthographicCamera) : null;
  const origOrthoLeft = origOrthoCam ? origOrthoCam.left : -1;
  const origOrthoRight = origOrthoCam ? origOrthoCam.right : 1;
  const origOrthoZoom = origOrthoCam ? origOrthoCam.zoom : 1;
  const origPostCamera = post?.camera;
  const highlight = stillHost.getLinkedHighlight();
  const origHighlightVisible = highlight?.visible;
  const origCamPose = camBindings ? readEngineCameraShotPose(camBindings) : null;

  // M2: If exporting a perspective camera track from an orthographic view, switch to perspective BEFORE
  // sizing the active camera so perspectiveCamera gets the exact export aspect and ortho bounds stay intact.
  const switchedOrthoToPersp = Boolean(useCameraTrack && origIsOrtho && camBindings);
  const exportCamera: THREE.Camera = switchedOrthoToPersp && camBindings
    ? (camBindings.perspectiveCamera as unknown as THREE.Camera)
    : origCamera;
  const exportIsOrtho = 'isOrthographicCamera' in exportCamera && Boolean((exportCamera as THREE.OrthographicCamera).isOrthographicCamera);

  // M1: Construct restore snapshot BEFORE any setup mutations so partial setup failures (e.g. post.applySettings)
  // immediately roll back viewport size, DPR, highlight visibility, post-processing, and camera state.
  const snap: ExportViewportSnapshot = {
    stillHost,
    renderer,
    origCamera,
    exportCamera,
    post,
    origSettings,
    tier,
    reducedMotion,
    bloomStrength,
    origCssWidth,
    origCssHeight,
    origPixelRatio,
    origIsOrtho,
    switchedOrthoToPersp,
    origPerspAspect,
    origPerspFov,
    origPerspPose,
    origOrthoLeft,
    origOrthoRight,
    origOrthoZoom,
    origPostCamera,
    highlight,
    origHighlightVisible,
    camBindings,
    origCamPose,
  };

  try {
    if (switchedOrthoToPersp && camBindings) {
      camBindings.setViewMode('perspective');
    }
    if (highlight) highlight.visible = false;
    const exportSettings: RenderSettings = {
      ...origSettings,
      aa: origSettings.aa === 'none' ? 'none' : 'fxaa',
      bloom: ledger.bloomMode === 'off' ? 'off' : origSettings.bloom === 'off' ? 'off' : 'half',
      ...(ledger.disableCinematicDepth
        ? { depthFx: false, contactAo: false, heroShadows: false }
        : {}),
    };

    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    if (!exportIsOrtho) {
      const expPersp = exportCamera as THREE.PerspectiveCamera;
      expPersp.aspect = width / height;
      if (height > width && origPerspFov !== null) {
        expPersp.fov = Math.max(origPerspFov, Math.min(75, origPerspFov * 1.3));
      }
      expPersp.updateProjectionMatrix();
    } else {
      const ortho = exportCamera as THREE.OrthographicCamera;
      const halfH = Math.abs(ortho.top - ortho.bottom) * 0.5;
      const halfW = halfH * (width / height);
      ortho.left = -halfW;
      ortho.right = halfW;
      ortho.updateProjectionMatrix();
    }
    if (post) {
      post.camera = exportCamera;
      post.applySettings(width, height, 1, exportSettings, tier, reducedMotion, bloomStrength);
      post.setSize(width, height, 1);
    }
    stillHost.setViewportHeight(height);
  } catch (err) {
    try { restoreExportViewportAndCamera(snap); } catch { /* preserve original setup failure */ }
    throw err;
  }

  return snap;
}

/** Restore viewport, post-processing, and BOTH perspective & orthographic cameras cleanly (`M1`/`M2`). */
function restoreExportViewportAndCamera(r: ExportViewportSnapshot): void {
  let firstError: unknown = null;
  const recordErr = (err: unknown) => {
    if (firstError === null) firstError = err;
  };

  try {
    if (r.highlight && r.origHighlightVisible !== undefined) r.highlight.visible = r.origHighlightVisible;
  } catch (err) { recordErr(err); }
  try {
    if (r.post && r.origPostCamera !== undefined) r.post.camera = r.origPostCamera;
  } catch (err) { recordErr(err); }
  try {
    r.renderer.setPixelRatio(r.origPixelRatio);
    r.renderer.setSize(r.origCssWidth, r.origCssHeight, false);
  } catch (err) { recordErr(err); }

  // Restore perspective aspect (whether started in perspective or switched from ortho) and ortho bounds.
  try {
    const perspCam = (r.camBindings?.perspectiveCamera ?? (!r.origIsOrtho ? r.origCamera : null)) as THREE.PerspectiveCamera | null;
    if (perspCam) {
      perspCam.aspect = r.origPerspAspect;
      if (r.origPerspFov !== null) {
        perspCam.fov = r.origPerspFov;
      }
      perspCam.updateProjectionMatrix();
    }
    if (r.origIsOrtho) {
      const ortho = r.origCamera as THREE.OrthographicCamera;
      ortho.left = r.origOrthoLeft;
      ortho.right = r.origOrthoRight;
      ortho.zoom = r.origOrthoZoom;
      ortho.updateProjectionMatrix();
    }
  } catch (err) { recordErr(err); }

  if (r.post) {
    // Shrink targets BEFORE restoring MSAA / full bloom so memory never spikes (mirrors stillCapture.ts).
    try { r.post.setSize(r.origCssWidth, r.origCssHeight, r.origPixelRatio); } catch (err) { recordErr(err); }
    try {
      r.post.applySettings(
        r.origCssWidth,
        r.origCssHeight,
        r.origPixelRatio,
        r.origSettings,
        r.tier,
        r.reducedMotion,
        r.bloomStrength,
      );
    } catch (err) { recordErr(err); }
  }

  // M1: Isolate restoreViewport() so a throw here NEVER skips restoring the operator's camera mode/pose.
  try {
    r.stillHost.restoreViewport();
  } catch (err) { recordErr(err); }

  try {
    if (r.camBindings && r.origCamPose) {
      // M2: When returning from a perspective camera-track export back to an orthographic view,
      // restore the original operator perspective pose FIRST so `setViewMode(ortho)` saves the
      // original perspective return pose instead of the last exported frame's camera pose!
      if (r.switchedOrthoToPersp && r.origPerspPose) {
        applyEngineCameraShotPose(r.camBindings, r.origPerspPose);
      }
      applyEngineCameraShotPose(r.camBindings, r.origCamPose);
      // M2: Re-apply exact snapshotted live ortho zoom & frustum bounds AFTER applyEngineCameraShotPose
      // so live orthographic zooms up to 60 are never clamped to the authored-shot ceiling of 20.
      if (r.origIsOrtho) {
        const ortho = r.origCamera as THREE.OrthographicCamera;
        ortho.left = r.origOrthoLeft;
        ortho.right = r.origOrthoRight;
        ortho.zoom = r.origOrthoZoom;
        ortho.updateProjectionMatrix();
      }
    }
  } catch (err) { recordErr(err); }

  if (firstError !== null) throw firstError;
}

interface PreparedAudioSegment {
  readonly mediaStartMs: number;
  readonly mediaEndMs: number;
  readonly spec: OfflineAudioSourceSpec;
  readonly startStep: number;
  readonly srcOffsetMs: number;
  readonly sourceDurationMs?: number;
}

interface PreparedOfflineAudio {
  readonly pcmTrack: OfflinePcmTrack | null;
  readonly audioAnalyzer: OfflineAudioAnalyzer | null;
  readonly ltcResolveShowTimeMs: ((mediaMs: number) => number) | null;
  readonly effectiveStartStep: number;
  readonly effectiveAudioOffsetMs: number;
  /** Original source offset for beat/section lighting analysis (`R11-M4`: preserved when single-cue PCM is rebased). */
  readonly analysisOffsetMs: number;
  /** True when single-cue PCM was rebased to `[0..durationMs)` so FFT reads `tick.nowMs` while beats use `analysisOffsetMs`. */
  readonly pcmRebased?: boolean;
  /** Original un-rebased source duration in ms when single-cue PCM was rebased (`R11-M4`). */
  readonly sourceDurationMs?: number;
  /** Effective audio spec for single-segment analyzer sampling (`R12-M7`: reflects resolved DemoScore tempo). */
  readonly resolvedAudioSpec?: OfflineAudioSourceSpec;
  /** Live caller-owned PCM backing bytes resident outside `pcmTrack` (`R12-M4`: enforced in boom bank preflight). */
  readonly retainedCallerPcmBytes?: number;
  readonly effectiveAudioKind: OfflineAudioSourceSpec['kind'];
  readonly preScaledGain: boolean;
  readonly audioSegments?: readonly PreparedAudioSegment[];
}

interface TimelineAudioEventLike {
  readonly atMs: number;
  readonly music?: { readonly kind?: string; readonly playing?: boolean };
  readonly volume?: number;
  readonly look?: { readonly bpm?: number };
}

/** Pre-cut history window scanned for outgoing LTC cues so range exports starting on a cue cut match full-export boom tails (`R9-M3`). */
const OFFLINE_PRE_ROLL_HISTORY_MS = 5_000;

interface TimelineAudioContext {
  readonly events: readonly TimelineAudioEventLike[];
  readonly transitions: number[];
  readonly musicTransitions: number[];
  /** Mid-window tempo-only or tempo-carrying look cues (`R12-M7`) that split active DemoScore segments. */
  readonly bpmTransitions: number[];
  readonly hasPlayingLaterCue: boolean;
  readonly openingCueStartMs: number;
  readonly preStartMs: number;
  readonly hasPreCutMusicChange: boolean;
  readonly preCutBounds: number[];
}

/**
 * R12-M3 / R13-M1: Snapshot and cache `host.getAudioSourceSpec(atMs)` per rounded timestamp so accounting, LTC
 * decoding, codec probing, and stitching operate on the EXACT SAME immutable cue snapshot even when a host mutates
 * and reuses one descriptor object across timestamps.
 */
function snapshotAudioSourceSpec(spec: OfflineAudioSourceSpec): OfflineAudioSourceSpec {
  if (spec.kind === 'pcm') {
    return {
      ...spec,
      track: {
        ...spec.track,
        channels: [...spec.track.channels],
      },
    };
  }
  return { ...spec };
}

function createAudioSpecResolver(host: OfflineExportHost): (atMs: number) => OfflineAudioSourceSpec {
  const cache = new Map<number, OfflineAudioSourceSpec>();
  return (atMs: number) => {
    const key = Math.round(atMs);
    let hit = cache.get(key);
    if (!hit) {
      hit = snapshotAudioSourceSpec(host.getAudioSourceSpec(atMs));
      cache.set(key, hit);
    }
    return hit;
  };
}

/**
 * R12-M7: Compute exact DemoScore `(bpm, startStep)` at timeline time `atMs`, integrating every intermediate
 * `event.look.bpm` change from the active cue's origin identically to `resolveTakeFrame` (`src/data/showClock.ts:65`).
 */
function resolveTimelineDemoState(
  events: readonly TimelineAudioEventLike[],
  spec: Extract<OfflineAudioSourceSpec, { kind: 'demo' }>,
  atMs: number,
  getAudioSpec?: (tMs: number) => OfflineAudioSourceSpec,
): { readonly bpm: number; readonly startStep: number } {
  if (spec.rangeOffsetApplied) {
    return { bpm: spec.bpm, startStep: spec.startStep ?? 0 };
  }
  const originMs = findCueOriginTimelineMs(events, atMs);
  const hasBpmCue = events.some((ev) => ev.atMs <= atMs && typeof ev.look?.bpm === 'number' && Number.isFinite(ev.look.bpm) && ev.look.bpm > 0);
  const originSpec = hasBpmCue && originMs < atMs && getAudioSpec ? getAudioSpec(originMs) : spec;
  let curBpm = originSpec.kind === 'demo' ? originSpec.bpm : spec.bpm;
  let step = spec.startStep ?? 0;
  let cursorMs = originMs;
  for (const ev of events) {
    if (ev.atMs > atMs) break;
    const evBpm = ev.look?.bpm;
    const hasBpm = typeof evBpm === 'number' && Number.isFinite(evBpm) && evBpm > 0;
    if (ev.atMs < originMs) {
      if (hasBpm) curBpm = evBpm;
      continue;
    }
    if (hasBpm) {
      if (ev.atMs > cursorMs) {
        step += ((ev.atMs - cursorMs) / 1000) * (curBpm / 15);
        cursorMs = ev.atMs;
      }
      curBpm = evBpm;
    }
  }
  if (atMs > cursorMs) {
    step += ((atMs - cursorMs) / 1000) * (curBpm / 15);
  }
  return { bpm: curBpm, startStep: step };
}

function findCueOriginTimelineMs(events: readonly TimelineAudioEventLike[], atMs: number): number {
  let latest = 0;
  for (const ev of events) {
    if (ev.music !== undefined && ev.atMs <= atMs) {
      const rounded = Math.max(0, Math.round(ev.atMs));
      if (rounded > latest) latest = rounded;
    }
  }
  return latest;
}

function listMidWindowAudioTransitions(
  host: OfflineExportHost,
  startMs: number,
  durationMs: number,
): TimelineAudioContext {
  const tl = host.getCameraTrack?.()?.timeline as { readonly events?: readonly TimelineAudioEventLike[] } | undefined;
  const events = tl?.events ?? [];
  const preStartMs = Math.max(0, startMs - OFFLINE_PRE_ROLL_HISTORY_MS);
  if (!events.length) {
    return {
      events,
      transitions: [],
      musicTransitions: [],
      bpmTransitions: [],
      hasPlayingLaterCue: false,
      openingCueStartMs: 0,
      preStartMs,
      hasPreCutMusicChange: false,
      preCutBounds: [],
    };
  }
  const endMs = startMs + durationMs;
  const set = new Set<number>();
  const musicSet = new Set<number>();
  const bpmSet = new Set<number>();
  const preInteriorMusicSet = new Set<number>();
  let hasPlayingLaterCue = false;
  let hasPreCutMusicChange = false;
  for (const ev of events) {
    if (ev.atMs > startMs && ev.atMs < endMs) {
      if (ev.music !== undefined || ev.volume !== undefined) {
        set.add(Math.round(ev.atMs));
      }
      if (ev.music !== undefined) {
        musicSet.add(Math.round(ev.atMs));
      }
      if (typeof ev.look?.bpm === 'number' && Number.isFinite(ev.look.bpm) && ev.look.bpm > 0) {
        bpmSet.add(Math.round(ev.atMs));
      }
      if (ev.music && ev.music.playing !== false && ev.music.kind && ev.music.kind !== 'none' && ev.music.kind !== 'live') {
        hasPlayingLaterCue = true;
      }
    } else if (startMs > 0 && ev.music !== undefined && ev.atMs > preStartMs && ev.atMs <= startMs) {
      hasPreCutMusicChange = true;
      if (ev.atMs < startMs) preInteriorMusicSet.add(Math.round(ev.atMs));
    }
  }
  const openingCueStartMs = findCueOriginTimelineMs(events, startMs);
  // R10-M3: Only partition pre-cut cues that ended at or before `openingCueStartMs`; `[openingCueStartMs, startMs)`
  // belongs to the opening cue itself so ranges starting 1 ms after a cut never create an unlockable 1 ms fragment.
  const preCutEndMs = Math.min(startMs, openingCueStartMs);
  const preCutBounds = hasPreCutMusicChange && preCutEndMs > preStartMs
    ? [preStartMs, ...[...preInteriorMusicSet].filter((t) => t > preStartMs && t < preCutEndMs).sort((a, b) => a - b), preCutEndMs]
    : [];
  return {
    events,
    transitions: [...set].sort((a, b) => a - b),
    musicTransitions: [...musicSet].sort((a, b) => a - b),
    bpmTransitions: [...bpmSet].sort((a, b) => a - b),
    hasPlayingLaterCue,
    openingCueStartMs,
    preStartMs,
    hasPreCutMusicChange,
    preCutBounds,
  };
}

interface ProgramLtcCueSegment {
  readonly spec: Extract<OfflineAudioSourceSpec, { kind: 'file' | 'pcm' }>;
  readonly segStartMs: number;
  readonly segEndMs: number;
}

/** R6-H2 / R7-M1 / R8-M4 / R12-M3: Enumerate ALL file/PCM cue segments in `[startMs, startMs + durationMs)` using the cached cue snapshot. */
function listOfflineProgramLtcCues(
  getAudioSpec: (atMs: number) => OfflineAudioSourceSpec,
  rawAudioSpec: OfflineAudioSourceSpec,
  audioLtc: AudioLtcConfig | undefined,
  startMs: number,
  durationMs: number,
  musicTransitions: readonly number[],
): ProgramLtcCueSegment[] {
  if (!audioLtc || audioLtc.source !== 'program-audio-channel') return [];
  const bounds = [startMs, ...musicTransitions, startMs + durationMs];
  const out: ProgramLtcCueSegment[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const segStartMs = bounds[i];
    const segEndMs = bounds[i + 1];
    if (segEndMs <= segStartMs) continue;
    const segSpec = i === 0 ? rawAudioSpec : getAudioSpec(segStartMs);
    if (segSpec.kind === 'file' || segSpec.kind === 'pcm') {
      out.push({ spec: segSpec, segStartMs, segEndMs });
    }
  }
  return out;
}

interface LockedLtcSegment {
  mediaStartMs: number;
  mediaEndMs: number;
  readonly resolve: (mediaMs: number) => number;
  readonly allowPreRoll?: boolean;
}

type CompositeTimeMapResolver = ((mediaMs: number) => number) & {
  readonly segments: readonly LockedLtcSegment[];
};

/**
 * R7-M1 / R8-M1 / R8-M3 / R8-M4 / R9-M3: Combine one or more locked LTC cue segments (including optional pre-cut
 * history in `[preRollStartMediaMs, 0)` when a range export starts at or right after a cue cut) into a complete
 * piecewise export-window time resolver over `[preRollStartMediaMs, durationMs]`. Any unlocked/non-LTC opening,
 * middle, or trailing cue stays on the media clock (`mediaMs + startMs`), contiguous segments sharing the same LTC
 * map coalesce into one entry, and `resolver.segments` exposes exact monotonic intervals for jump-free boom inversion.
 */
function buildCompositeLtcResolver(
  segments: readonly LockedLtcSegment[],
  startMs: number,
  durationMs: number,
  preRollStartMediaMs = 0,
  allowOpeningPreRoll = startMs > 0,
): CompositeTimeMapResolver | null {
  if (segments.length === 0) return null;
  const sorted = [...segments].sort((a, b) => a.mediaStartMs - b.mediaStartMs);
  // R8-M4: Coalesce contiguous segments that reuse the exact same LTC map (e.g. volume automation on one track).
  const merged: LockedLtcSegment[] = [];
  for (const seg of sorted) {
    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    if (prev && prev.resolve === seg.resolve && Math.abs(prev.mediaEndMs - seg.mediaStartMs) <= 1e-3) {
      prev.mediaEndMs = Math.max(prev.mediaEndMs, seg.mediaEndMs);
    } else {
      merged.push({
        mediaStartMs: seg.mediaStartMs,
        mediaEndMs: seg.mediaEndMs,
        resolve: seg.resolve,
        allowPreRoll: seg.allowPreRoll,
      });
    }
  }
  // R8-M1 / R8-M3 / R9-M3: Partition `[preRollStartMediaMs, durationMs]` so unlocked/non-LTC spans keep media clock.
  const mediaClock = (mediaMs: number) => mediaMs + startMs;
  const allSegments: LockedLtcSegment[] = [];
  let cursor = Math.min(0, preRollStartMediaMs);
  for (const seg of merged) {
    if (seg.mediaStartMs > cursor + 1e-3) {
      allSegments.push({
        mediaStartMs: cursor,
        mediaEndMs: seg.mediaStartMs,
        resolve: mediaClock,
        allowPreRoll: cursor === 0 ? allowOpeningPreRoll : false,
      });
    }
    allSegments.push({
      mediaStartMs: seg.mediaStartMs,
      mediaEndMs: seg.mediaEndMs,
      resolve: seg.resolve,
      allowPreRoll: seg.mediaStartMs === 0 && allSegments.length === 0
        ? (seg.allowPreRoll ?? allowOpeningPreRoll)
        : false,
    });
    cursor = Math.max(cursor, seg.mediaEndMs);
  }
  if (durationMs > cursor + 1e-3) {
    allSegments.push({
      mediaStartMs: cursor,
      mediaEndMs: durationMs,
      resolve: mediaClock,
      allowPreRoll: cursor === 0 && allSegments.length === 0 ? allowOpeningPreRoll : false,
    });
  }
  const fn = ((mediaMs: number) => {
    if (mediaMs < allSegments[0].mediaStartMs) return allSegments[0].resolve(mediaMs);
    for (let i = 0; i < allSegments.length; i++) {
      const seg = allSegments[i];
      if (mediaMs >= seg.mediaStartMs && (mediaMs < seg.mediaEndMs || i === allSegments.length - 1)) {
        return seg.resolve(mediaMs);
      }
    }
    return allSegments[allSegments.length - 1].resolve(mediaMs);
  }) as CompositeTimeMapResolver;
  Object.defineProperty(fn, 'segments', { value: allSegments, enumerable: false, configurable: false, writable: false });
  return fn;
}

/** R7-M4 / R8-M5 / R9-M5: Exact resident backing-buffer byte footprint of an `OfflinePcmTrack` (unique backing ArrayBuffers). */
export function totalPcmTrackBytes(track: Pick<OfflinePcmTrack, 'channels' | 'mono' | 'length' | 'numberOfChannels'>): number {
  const seenBuffers = new Set<ArrayBufferLike>();
  let bytes = 0;
  const addBacking = (arr: Float32Array | undefined) => {
    if (!arr || seenBuffers.has(arr.buffer)) return;
    seenBuffers.add(arr.buffer);
    bytes += arr.buffer.byteLength;
  };
  for (const ch of track.channels) addBacking(ch);
  addBacking(track.mono);
  return bytes;
}

/** R8-M5: Zero-copy LTC strip for export-owned tracks (reuses kept channel arrays & updates mono in place without doubling resident PCM). */
function stripOwnedLtcChannelInPlace(pcm: OfflinePcmTrack, ltcChannel: number): OfflinePcmTrack {
  if (!Number.isInteger(ltcChannel) || ltcChannel < 0 || ltcChannel >= pcm.numberOfChannels) {
    throw new Error(
      `Audio LTC channel ${ltcChannel} is out of bounds for this ${pcm.numberOfChannels}-channel audio track (valid: 0..${pcm.numberOfChannels - 1}).`,
    );
  }
  const kept: Float32Array[] = [];
  for (let c = 0; c < pcm.numberOfChannels; c++) {
    if (c !== ltcChannel) kept.push(pcm.channels[c]);
  }
  let channels: Float32Array[];
  let mono: Float32Array;
  if (kept.length === 0) {
    // Reuse the owned buffer zeroed out to avoid allocating a second buffer.
    const silent = pcm.channels[0];
    silent.fill(0);
    channels = [silent];
    mono = silent;
  } else if (kept.length === 1) {
    channels = [kept[0]];
    mono = kept[0];
  } else {
    channels = kept;
    mono = pcm.mono !== kept[0] && pcm.mono.length === pcm.length ? pcm.mono : new Float32Array(pcm.length);
    const inv = 1 / kept.length;
    for (let i = 0; i < pcm.length; i++) {
      let sum = 0;
      for (let c = 0; c < kept.length; c++) sum += kept[c][i];
      mono[i] = sum * inv;
    }
  }
  return {
    sampleRate: pcm.sampleRate,
    numberOfChannels: channels.length,
    length: pcm.length,
    durationMs: pcm.durationMs,
    channels,
    mono,
    byteLength: totalPcmTrackBytes({ channels, mono, length: pcm.length, numberOfChannels: channels.length }),
  };
}

function isPcmMemoryCeilingError(err: unknown): boolean {
  return err instanceof Error && /memory ceiling/i.test(err.message);
}

/**
 * R11-M1: Count unique live underlying `ArrayBuffer` byte lengths across caller-owned `kind: 'pcm'` specs
 * (including sub-views backed by a larger shared buffer, counting each backing buffer at most once).
 */
function uniqueLivePcmBackingBytes(specs: readonly (OfflineAudioSourceSpec | null | undefined)[]): number {
  const seen = new Set<ArrayBufferLike>();
  let total = 0;
  const countArr = (arr: Float32Array | undefined) => {
    if (!arr || !arr.buffer || seen.has(arr.buffer)) return;
    seen.add(arr.buffer);
    total += arr.buffer.byteLength;
  };
  for (const spec of specs) {
    if (!spec || spec.kind !== 'pcm') continue;
    for (const ch of spec.track.channels) countArr(ch);
    countArr(spec.track.mono);
  }
  return total;
}

/**
 * R12-M4: Compute caller-owned live PCM backing bytes NOT already owned/counted inside `ownTrack` so the acoustic
 * boom bank preflight (`pcmTrack.byteLength + reservedPcmBytes + bankBytes <= 256 MiB`) never drops caller memory
 * or double-counts shared buffers.
 */
function uniqueRetainedCallerPcmBytes(
  specs: readonly (OfflineAudioSourceSpec | null | undefined)[],
  ownTrack: OfflinePcmTrack | null,
): number {
  const seen = new Set<ArrayBufferLike>();
  if (ownTrack) {
    for (const ch of ownTrack.channels) {
      if (ch?.buffer) seen.add(ch.buffer);
    }
    if (ownTrack.mono?.buffer) seen.add(ownTrack.mono.buffer);
  }
  let total = 0;
  const countArr = (arr: Float32Array | undefined) => {
    if (!arr || !arr.buffer || seen.has(arr.buffer)) return;
    seen.add(arr.buffer);
    total += arr.buffer.byteLength;
  };
  for (const spec of specs) {
    if (!spec || spec.kind !== 'pcm') continue;
    for (const ch of spec.track.channels) countArr(ch);
    countArr(spec.track.mono);
  }
  return total;
}

/**
 * R12-M1: Exact byte count that `clonePcmTrackOwned(src)` allocates (sum of each copied channel view's byteLength,
 * plus `mono.byteLength` ONLY when `mono` receives a separate allocation).
 */
function clonePcmOwnedAllocationBytes(src: Pick<OfflinePcmTrack, 'channels' | 'mono'>): number {
  let bytes = 0;
  for (const ch of src.channels) bytes += ch.byteLength;
  if (src.channels.length !== 1 && src.mono !== src.channels[0]) {
    bytes += src.mono.byteLength;
  }
  return bytes;
}

/** R11-M3: Treat a retained-but-cleared spectacle runtime (`isActive() === false`) as inactive. */
function isSpectacleRuntimeActive(spectacle: OfflineSessionHost['spectacle']): boolean {
  if (!spectacle) return false;
  return typeof spectacle.isActive === 'function' ? Boolean(spectacle.isActive()) : true;
}

/** Read the whole export window so preflight and the click-time picker use the same audio selection as rendering. */
export function resolveOfflineExportAudio(
  host: OfflineExportHost,
  startMs: number,
  durationMs: number,
  includeAudio: boolean,
  hasSpectacle = isSpectacleRuntimeActive(host.getOfflineSessionHost()?.spectacle),
) {
  const getAudioSpec = createAudioSpecResolver(host);
  const rawAudioSpec = getAudioSpec(startMs);
  const audioSpec = includeAudio ? rawAudioSpec : { kind: 'none' as const };
  const ltcCfg = host.getOfflineLtc?.();
  const audioLtc = ltcCfg?.config;
  const tlCtx = listMidWindowAudioTransitions(host, startMs, durationMs);
  const ltcCues = listOfflineProgramLtcCues(getAudioSpec, rawAudioSpec, audioLtc, startMs, durationMs, tlCtx.musicTransitions);
  const useOfflineProgramLtc = ltcCues.length > 0;
  const wantAudio = includeAudio && (rawAudioSpec.kind !== 'none' || tlCtx.hasPlayingLaterCue || hasSpectacle);
  const pcm = rawAudioSpec.kind === 'pcm' ? rawAudioSpec : (ltcCues[0]?.spec.kind === 'pcm' ? ltcCues[0].spec : null);
  const rawChannels = pcm?.track.numberOfChannels ?? 2;
  const probeChannels = pcm && !tlCtx.transitions.length && !hasSpectacle
    ? Math.max(1, Math.min(2, rawChannels - (useOfflineProgramLtc ? 1 : 0)))
    : 2;
  return {
    getAudioSpec, rawAudioSpec, audioSpec, ltcCfg, audioLtc, tlCtx, ltcCues, useOfflineProgramLtc, wantAudio,
    codecAudio: {
      includeAudio: wantAudio,
      sampleRate: pcm?.track.sampleRate ?? OFFLINE_DEFAULT_SAMPLE_RATE,
      strictSampleRate: Boolean(pcm),
      numberOfChannels: probeChannels,
    },
  };
}

/** Throw a consistent 256 MiB PCM memory ceiling error when live + new bytes exceed `OFFLINE_PCM_MAX_BYTES`. */
function assertPcmBudgetFits(liveBytes: number, allocBytes: number, context: string): void {
  if (liveBytes + allocBytes > OFFLINE_PCM_MAX_BYTES) {
    const reqMiB = ((liveBytes + allocBytes) / (1024 * 1024)).toFixed(1);
    const capMiB = (OFFLINE_PCM_MAX_BYTES / (1024 * 1024)).toFixed(0);
    throw new Error(
      `${context} (${reqMiB} MiB incl. live caller & analysis buffers) exceeds the ${capMiB} MiB memory ceiling. Trim the export range or disable audio.`,
    );
  }
}

/** R7-M2: Clone a caller-owned `OfflinePcmTrack` into export-owned buffers so acoustic boom mixing never mutates caller samples. */
function clonePcmTrackOwned(src: OfflinePcmTrack): OfflinePcmTrack {
  const channels = src.channels.map((ch) => new Float32Array(ch));
  const mono = channels.length === 1
    ? channels[0]
    : (src.mono === src.channels[0] ? channels[0] : new Float32Array(src.mono));
  return {
    sampleRate: src.sampleRate,
    numberOfChannels: channels.length,
    length: src.length,
    durationMs: src.durationMs,
    channels,
    mono,
    byteLength: totalPcmTrackBytes({ channels, mono, length: src.length, numberOfChannels: channels.length }),
  };
}

/** Materialize a range-aligned `[0..durationMs)` PCM track when the source file ends before `durationMs` (`R5-M5`/`R6-M4`/`R9-M5`). */
export function alignPcmTrackToExportWindow(
  src: OfflinePcmTrack,
  durationMs: number,
  offsetMs: number,
  gain = 1,
  maxBytes = OFFLINE_PCM_MAX_BYTES,
  liveResidentBytes = totalPcmTrackBytes(src),
): OfflinePcmTrack | null {
  const sr = src.sampleRate;
  const numCh = src.numberOfChannels;
  const outLen = Math.max(1, Math.round((durationMs / 1000) * sr));
  const totalAllocBytes = outLen * (numCh > 1 ? numCh + 1 : 1) * Float32Array.BYTES_PER_ELEMENT;
  if (totalAllocBytes > maxBytes || liveResidentBytes + totalAllocBytes > maxBytes) return null;
  const shift = Math.round((offsetMs / 1000) * sr);
  const channels: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) {
    const srcCh = src.channels[c] ?? src.channels[0];
    const dst = new Float32Array(outLen);
    const dstStart = shift < 0 ? Math.min(outLen, -shift) : 0;
    const srcStart = Math.max(0, shift);
    const avail = Math.max(0, Math.min(outLen - dstStart, srcCh.length - srcStart));
    if (avail > 0 && gain !== 0) {
      if (gain === 1) {
        dst.set(srcCh.subarray(srcStart, srcStart + avail), dstStart);
      } else {
        for (let i = 0; i < avail; i++) dst[dstStart + i] = srcCh[srcStart + i] * gain;
      }
    }
    channels.push(dst);
  }
  let mono: Float32Array;
  if (numCh === 1) {
    mono = channels[0];
  } else {
    mono = new Float32Array(outLen);
    const inv = 1 / numCh;
    for (let i = 0; i < outLen; i++) {
      let s = 0;
      for (let c = 0; c < numCh; c++) s += channels[c][i];
      mono[i] = s * inv;
    }
  }
  return {
    sampleRate: sr,
    numberOfChannels: numCh,
    length: outLen,
    durationMs: (outLen / sr) * 1000,
    channels,
    mono,
    byteLength: totalAllocBytes,
  };
}

/** Shared audio PCM decode / DemoScore render + timeline segment stitch + offline LTC extraction (`H2`/`R5-M2`/`R5-M5`/`R6-H2`/`R7-M1..M5`). */
async function prepareOfflineAudioAndLtc(params: {
  readonly host: OfflineExportHost;
  readonly getAudioSpec: (atMs: number) => OfflineAudioSourceSpec;
  readonly tlCtx: TimelineAudioContext;
  readonly rawAudioSpec: OfflineAudioSourceSpec;
  readonly audioSpec: OfflineAudioSourceSpec;
  readonly wantAudio: boolean;
  readonly useOfflineProgramLtc: boolean;
  readonly ltcCues?: readonly ProgramLtcCueSegment[];
  readonly hasSpectacle?: boolean;
  readonly audioLtc: AudioLtcConfig | undefined;
  readonly ltcCfg: ReturnType<NonNullable<OfflineExportHost['getOfflineLtc']>> | undefined;
  readonly durationMs: number;
  readonly startMs: number;
  readonly targetSampleRate: number;
  readonly signal?: AbortSignal;
  readonly notices: string[];
  readonly onStage?: (detail: string) => void;
}): Promise<PreparedOfflineAudio> {
  const {
    getAudioSpec, tlCtx, rawAudioSpec, audioSpec, wantAudio, useOfflineProgramLtc, ltcCues, hasSpectacle, audioLtc, ltcCfg,
    durationMs, startMs, targetSampleRate, signal, notices, onStage,
  } = params;
  const decodeSource: OfflineAudioSourceSpec = wantAudio ? audioSpec : { kind: 'none' as const };
  let pcmTrack: OfflinePcmTrack | null = null;
  let audioAnalyzer: OfflineAudioAnalyzer | null = null;
  let ltcResolveShowTimeMs: ((mediaMs: number) => number) | null = null;
  let effectiveStartStep = decodeSource.kind === 'demo' ? (decodeSource.startStep ?? 0) : 0;
  let effectiveAudioOffsetMs = computeEffectiveAudioOffsetMs(audioSpec, startMs);
  const analysisOffsetMs = effectiveAudioOffsetMs;
  let pcmRebased = false;
  let sourceDurationMs: number | undefined;
  let resolvedAudioSpec: OfflineAudioSourceSpec = audioSpec;
  let effectiveAudioKind: OfflineAudioSourceSpec['kind'] = audioSpec.kind;
  let preScaledGain = false;

  // R12-M7 / R13-M5 / R14-M3: Keep explicit `ev.music` cuts, and include volume / `look.bpm` boundaries ONLY when they
  // actually change the audible cue (kind, source, normalized volume, or effective DemoScore BPM), so cues restating
  // the current volume and/or BPM stay on the single-track path and preserve full 256 MiB headroom!
  let transitions: number[] = [];
  if (wantAudio && (tlCtx.transitions.length > 0 || tlCtx.bpmTransitions.length > 0)) {
    const musicSet = new Set<number>(tlCtx.musicTransitions);
    const normVol = (s: OfflineAudioSourceSpec): number => {
      if (s.kind === 'none') return 0;
      const fallback = s.kind === 'demo' ? 0.72 : 1;
      const raw = s.volume !== undefined && Number.isFinite(s.volume) ? s.volume : fallback;
      return Math.max(0, Math.min(1, raw));
    };
    // R15-M3: Compare complete track format, ALL channels, mono reference, and audio-origin continuity before
    // suppressing a non-music cue boundary so changing any channel (e.g. R channel on shared L) or offset always splits!
    const audioOriginMs = (s: Extract<OfflineAudioSourceSpec, { kind: 'file' | 'pcm' }>, atMs: number): number => (
      s.rangeOffsetApplied ? (s.audioOffsetMs ?? 0) - atMs : (s.audioOffsetMs ?? 0)
    );
    const sameSource = (a: OfflineAudioSourceSpec, atA: number, b: OfflineAudioSourceSpec, atB: number): boolean => {
      if (a.kind !== b.kind) return false;
      if (a.kind === 'file' && b.kind === 'file') {
        return a.source === b.source && Math.abs(audioOriginMs(a, atA) - audioOriginMs(b, atB)) <= 1.5;
      }
      if (a.kind === 'pcm' && b.kind === 'pcm') {
        if (
          a.track.sampleRate !== b.track.sampleRate
          || a.track.numberOfChannels !== b.track.numberOfChannels
          || a.track.length !== b.track.length
          || a.track.channels.length !== b.track.channels.length
          || a.track.mono !== b.track.mono
          || Math.abs(audioOriginMs(a, atA) - audioOriginMs(b, atB)) > 1.5
        ) {
          return false;
        }
        for (let c = 0; c < a.track.channels.length; c++) {
          if (a.track.channels[c] !== b.track.channels[c]) return false;
        }
        return true;
      }
      if (a.kind === 'demo' && b.kind === 'demo') {
        return (a.trackName ?? '') === (b.trackName ?? '');
      }
      return true;
    };
    const candidates = [...new Set<number>([...tlCtx.transitions, ...tlCtx.bpmTransitions])].sort((a, b) => a - b);
    let curSpec: OfflineAudioSourceSpec = audioSpec;
    let curAtMs = startMs;
    let curVol = normVol(audioSpec);
    let curBpm = audioSpec.kind === 'demo'
      ? resolveTimelineDemoState(tlCtx.events, audioSpec, startMs, getAudioSpec).bpm
      : NaN;
    for (const t of candidates) {
      if (musicSet.has(t)) {
        const nextSpec = getAudioSpec(t);
        transitions.push(t);
        curSpec = nextSpec;
        curAtMs = t;
        curVol = normVol(nextSpec);
        curBpm = nextSpec.kind === 'demo'
          ? resolveTimelineDemoState(tlCtx.events, nextSpec, t, getAudioSpec).bpm
          : NaN;
        continue;
      }
      const nextSpec = getAudioSpec(t);
      const nextVol = normVol(nextSpec);
      const nextBpm = nextSpec.kind === 'demo'
        ? resolveTimelineDemoState(tlCtx.events, nextSpec, t, getAudioSpec).bpm
        : NaN;
      const sourceChanged = !sameSource(curSpec, curAtMs, nextSpec, t);
      const volChanged = curSpec.kind !== 'none' && Math.abs(nextVol - curVol) > 1e-6;
      const bpmChanged = curSpec.kind === 'demo' && nextSpec.kind === 'demo'
        && Number.isFinite(nextBpm) && Number.isFinite(curBpm)
        && Math.abs(nextBpm - curBpm) > 1e-6;
      if (sourceChanged || volChanged || bpmChanged) {
        transitions.push(t);
        curSpec = nextSpec;
        curAtMs = t;
        curVol = nextVol;
        curBpm = nextBpm;
      }
    }
  }
  const preRollStartMediaMs = tlCtx.hasPreCutMusicChange ? tlCtx.preStartMs - startMs : 0;
  // R10-M3: When a range starts after a cue cut inside the opening cue (`openingCueStartMs < startMs`), extend the
  // opening cue's time-map segment back to `max(preRollStartMediaMs, openingCueStartMs - startMs)` so booms firing
  // between the cut and `startMs` invert cleanly without an unlockable short pre-cut fragment.
  const openingSegMediaStartMs = tlCtx.hasPreCutMusicChange
    ? Math.max(preRollStartMediaMs, tlCtx.openingCueStartMs - startMs)
    : 0;

  // R11-M1 / R12-M2 / R12-M3: Snapshot ALL cue specs ONCE via `getAudioSpec` across pre-cut, opening, and in-window
  // bounds and enforce live caller PCM backing bytes against `OFFLINE_PCM_MAX_BYTES` BEFORE any LTC decode or allocation.
  const preCutCallerSpecs: OfflineAudioSourceSpec[] = [];
  for (let i = 0; i + 1 < tlCtx.preCutBounds.length; i++) {
    if (tlCtx.preCutBounds[i + 1] > tlCtx.preCutBounds[i]) {
      preCutCallerSpecs.push(getAudioSpec(tlCtx.preCutBounds[i]));
    }
  }
  const inWindowCallerSpecs: OfflineAudioSourceSpec[] = [rawAudioSpec, audioSpec];
  if (ltcCues) {
    for (const c of ltcCues) inWindowCallerSpecs.push(c.spec);
  }
  const resolvedStitchedSegs: Array<{ segStartMs: number; segEndMs: number; segSpec: OfflineAudioSourceSpec }> = [];
  if (transitions.length > 0) {
    const segBounds = [startMs, ...transitions, startMs + durationMs];
    for (let i = 0; i + 1 < segBounds.length; i++) {
      const segStartMs = segBounds[i];
      const segEndMs = segBounds[i + 1];
      if (segEndMs > segStartMs) {
        const segSpec = i === 0 ? audioSpec : getAudioSpec(segStartMs);
        inWindowCallerSpecs.push(segSpec);
        resolvedStitchedSegs.push({ segStartMs, segEndMs, segSpec });
      }
    }
  }
  const allCallerSpecs: OfflineAudioSourceSpec[] = [...preCutCallerSpecs, ...inWindowCallerSpecs];
  const callerLivePcmBytes = uniqueLivePcmBackingBytes(allCallerSpecs);
  const callerBudgetRemaining = Math.max(0, OFFLINE_PCM_MAX_BYTES - callerLivePcmBytes);
  const hasProgramLtcWork = Boolean(
    audioLtc
    && audioLtc.source === 'program-audio-channel'
    && ((useOfflineProgramLtc && ltcCues && ltcCues.length > 0) || tlCtx.hasPreCutMusicChange),
  );
  // R12-M2: Reject over-budget caller PCM BEFORE entering any pre-cut or opening PCM LTC decode (even video-only!).
  if (wantAudio || hasProgramLtcWork) {
    assertPcmBudgetFits(callerLivePcmBytes, 0, 'Caller-supplied offline PCM audio');
  }

  /**
   * R9-M3 / R10-M3 / R10-M7 / R12-M2 / R12-M3: Decode pre-cut LTC cue segments in `[tlCtx.preStartMs, min(startMs, openingCueStartMs))`
   * BEFORE allocating output PCM or decoding incoming files, using the cached cue snapshot & respecting `maxDecodeBytes`.
   */
  const collectPreCutLockedLtcSegments = async (
    rawFrameCache: Map<object, { readonly frames: readonly LtcDecodedFrame[]; readonly sampleRate: number; readonly numberOfChannels: number }>,
    maxDecodeBytes = OFFLINE_PCM_MAX_BYTES,
  ): Promise<LockedLtcSegment[]> => {
    if (!tlCtx.hasPreCutMusicChange || !audioLtc || audioLtc.source !== 'program-audio-channel') return [];
    assertPcmBudgetFits(callerLivePcmBytes, 0, 'Pre-cut offline Audio LTC decode');
    const out: LockedLtcSegment[] = [];
    for (let i = 0; i < tlCtx.preCutBounds.length - 1; i++) {
      const pStart = tlCtx.preCutBounds[i];
      const pEnd = tlCtx.preCutBounds[i + 1];
      if (pEnd <= pStart) continue;
      throwIfAborted(signal);
      const pSpec = getAudioSpec(pStart);
      if (pSpec.kind !== 'file' && pSpec.kind !== 'pcm') continue;
      const pMediaStart = pStart - startMs;
      const pMediaEnd = pEnd - startMs;
      const pSrcOffMs = pSpec.rangeOffsetApplied
        ? (pSpec.audioOffsetMs ?? 0)
        : (pSpec.audioOffsetMs ?? 0) + pStart;
      const pOriginMs = pSrcOffMs - pMediaStart;
      const trackKey: object = pSpec.kind === 'pcm'
        ? (pSpec.track.channels[audioLtc.channel] ?? pSpec.track)
        : pSpec.source;
      let cachedFrames = rawFrameCache.get(trackKey);
      if (!cachedFrames) {
        if (pSpec.kind === 'file' && maxDecodeBytes <= 0) {
          assertPcmBudgetFits(OFFLINE_PCM_MAX_BYTES, 1, 'Pre-cut offline Audio LTC decode');
        }
        const rawSrcPcm = pSpec.kind === 'pcm'
          ? pSpec.track
          : await decodeAudioBytesToPcm(pSpec.source, {
              sampleRate: targetSampleRate,
              maxBytes: maxDecodeBytes,
              expectedDurationSec: pSpec.expectedDurationSec,
            });
        if (!Number.isInteger(audioLtc.channel) || audioLtc.channel < 0 || audioLtc.channel >= rawSrcPcm.numberOfChannels) {
          throw new Error(
            `Audio LTC channel ${audioLtc.channel} is out of bounds for this ${rawSrcPcm.numberOfChannels}-channel audio track (valid: 0..${rawSrcPcm.numberOfChannels - 1}).`,
          );
        }
        cachedFrames = {
          frames: decodeLtcChannel(rawSrcPcm.channels[audioLtc.channel], rawSrcPcm.sampleRate, audioLtc.frameRate),
          sampleRate: rawSrcPcm.sampleRate,
          numberOfChannels: rawSrcPcm.numberOfChannels,
        };
        rawFrameCache.set(trackKey, cachedFrames);
      }
      const pCueOriginMs = findCueOriginTimelineMs(tlCtx.events, pStart);
      const stubPcm = {
        sampleRate: cachedFrames.sampleRate,
        numberOfChannels: cachedFrames.numberOfChannels,
        length: 0,
        durationMs: 0,
        channels: [],
        mono: new Float32Array(0),
        byteLength: 0,
      } as unknown as OfflinePcmTrack;
      const ltcMap = buildOfflineLtcTrackMap(stubPcm, audioLtc, {
        timecodeOffsetMs: ltcCfg?.timecodeOffsetMs,
        freewheelMs: ltcCfg?.freewheelMs,
        audioOffsetMs: pOriginMs,
        predecodedFrames: cachedFrames.frames,
        windowStartMs: pCueOriginMs - startMs,
        windowEndMs: pMediaEnd,
      });
      if (ltcMap.locked) {
        out.push({ mediaStartMs: pMediaStart, mediaEndMs: pMediaEnd, resolve: ltcMap.resolveShowTimeMs, allowPreRoll: false });
      }
    }
    return out;
  };

  /** Coalesce contiguous file/PCM cue segments sharing `(trackKey, originKey)` so `windowEndMs` spans volume automation (`R8-M4`/`R9-M1`). */
  const coalesceContiguousLtcSpans = (
    items: ReadonlyArray<{ readonly segStartMs: number; readonly segEndMs: number; readonly spec: Extract<OfflineAudioSourceSpec, { kind: 'file' | 'pcm' }> }>,
    ltcCh: number,
  ): Array<{
    spec: Extract<OfflineAudioSourceSpec, { kind: 'file' | 'pcm' }>;
    segStartMs: number;
    segEndMs: number;
    trackKey: object;
    trackOriginMs: number;
    originKey: number;
  }> => {
    const spans: Array<{
      spec: Extract<OfflineAudioSourceSpec, { kind: 'file' | 'pcm' }>;
      segStartMs: number;
      segEndMs: number;
      trackKey: object;
      trackOriginMs: number;
      originKey: number;
    }> = [];
    for (const item of items) {
      const mediaStartMs = item.segStartMs - startMs;
      const srcOffMs = item.spec.rangeOffsetApplied
        ? (item.spec.audioOffsetMs ?? 0)
        : (item.spec.audioOffsetMs ?? 0) + item.segStartMs;
      const trackOriginMs = srcOffMs - mediaStartMs;
      const originKey = Math.round(trackOriginMs * 1000);
      const trackKey: object = item.spec.kind === 'pcm'
        ? (item.spec.track.channels[ltcCh] ?? item.spec.track)
        : item.spec.source;
      const prev = spans.length > 0 ? spans[spans.length - 1] : null;
      if (prev && prev.trackKey === trackKey && prev.originKey === originKey && Math.abs(prev.segEndMs - item.segStartMs) <= 1e-3) {
        prev.segEndMs = Math.max(prev.segEndMs, item.segEndMs);
      } else {
        spans.push({ spec: item.spec, segStartMs: item.segStartMs, segEndMs: item.segEndMs, trackKey, trackOriginMs, originKey });
      }
    }
    return spans;
  };

  // R7-M1 / R8-M1 / R8-M4 / R9-M1 / R9-M3: Video-only (`!wantAudio`) program-audio LTC extraction scans ALL file/PCM
  // cue spans scoped strictly to each cue's played interval `[windowStartMs, windowEndMs)` while deduplicating decodes.
  if (!wantAudio && audioLtc && audioLtc.source === 'program-audio-channel' && ((useOfflineProgramLtc && ltcCues && ltcCues.length > 0) || tlCtx.hasPreCutMusicChange)) {
    onStage?.('Decoding offline Audio LTC track…');
    const lockedSegments: LockedLtcSegment[] = [];
    const ltcMapCache = new Map<object, Map<string, OfflineLtcTrackMap>>();
    const rawFrameCache = new Map<object, { readonly frames: readonly LtcDecodedFrame[]; readonly sampleRate: number; readonly numberOfChannels: number }>();
    try {
      const preCutLocked = await collectPreCutLockedLtcSegments(rawFrameCache, callerBudgetRemaining);
      lockedSegments.push(...preCutLocked);
      const spans = ltcCues && ltcCues.length > 0 ? coalesceContiguousLtcSpans(ltcCues, audioLtc.channel) : [];
      for (const span of spans) {
        throwIfAborted(signal);
        const mediaStartMs = span.segStartMs - startMs;
        const mediaEndMs = span.segEndMs - startMs;
        const windowStartMs = span.segStartMs === startMs ? (tlCtx.openingCueStartMs - startMs) : mediaStartMs;
        const windowEndMs = mediaEndMs;
        const mapKey = `${span.originKey}:${Math.round(windowStartMs)}:${Math.round(windowEndMs)}`;
        let byKey = ltcMapCache.get(span.trackKey);
        let ltcMap = byKey?.get(mapKey);
        if (!ltcMap) {
          let cachedFrames = rawFrameCache.get(span.trackKey);
          if (!cachedFrames) {
            if (span.spec.kind === 'file' && callerBudgetRemaining <= 0) {
              assertPcmBudgetFits(OFFLINE_PCM_MAX_BYTES, 1, 'Offline Audio LTC decode');
            }
            const rawSrcPcm = span.spec.kind === 'pcm'
              ? span.spec.track
              : await decodeAudioBytesToPcm(span.spec.source, {
                  sampleRate: targetSampleRate,
                  maxBytes: callerBudgetRemaining,
                  expectedDurationSec: span.spec.expectedDurationSec,
                });
            if (!Number.isInteger(audioLtc.channel) || audioLtc.channel < 0 || audioLtc.channel >= rawSrcPcm.numberOfChannels) {
              throw new Error(
                `Audio LTC channel ${audioLtc.channel} is out of bounds for this ${rawSrcPcm.numberOfChannels}-channel audio track (valid: 0..${rawSrcPcm.numberOfChannels - 1}).`,
              );
            }
            cachedFrames = {
              frames: decodeLtcChannel(rawSrcPcm.channels[audioLtc.channel], rawSrcPcm.sampleRate, audioLtc.frameRate),
              sampleRate: rawSrcPcm.sampleRate,
              numberOfChannels: rawSrcPcm.numberOfChannels,
            };
            rawFrameCache.set(span.trackKey, cachedFrames);
          }
          const stubPcm = {
            sampleRate: cachedFrames.sampleRate,
            numberOfChannels: cachedFrames.numberOfChannels,
            length: 0,
            durationMs: 0,
            channels: [],
            mono: new Float32Array(0),
            byteLength: 0,
          } as unknown as OfflinePcmTrack;
          ltcMap = buildOfflineLtcTrackMap(stubPcm, audioLtc, {
            timecodeOffsetMs: ltcCfg?.timecodeOffsetMs,
            freewheelMs: ltcCfg?.freewheelMs,
            audioOffsetMs: span.trackOriginMs,
            predecodedFrames: cachedFrames.frames,
            windowStartMs,
            windowEndMs,
          });
          if (!byKey) {
            byKey = new Map();
            ltcMapCache.set(span.trackKey, byKey);
          }
          byKey.set(mapKey, ltcMap);
        }
        if (ltcMap.locked) {
          const segMediaStartMs = span.segStartMs === startMs ? openingSegMediaStartMs : mediaStartMs;
          lockedSegments.push({ mediaStartMs: segMediaStartMs, mediaEndMs, resolve: ltcMap.resolveShowTimeMs });
        }
      }
    } finally {
      rawFrameCache.clear();
      ltcMapCache.clear();
    }
    ltcResolveShowTimeMs = buildCompositeLtcResolver(
      lockedSegments,
      startMs,
      durationMs,
      preRollStartMediaMs,
      !tlCtx.hasPreCutMusicChange && startMs > 0,
    );
    if (!ltcResolveShowTimeMs) {
      notices.push(`Audio LTC configured on channel ${audioLtc.channel}, but no SMPTE LTC lock was found; exported using media clock.`);
    }
    return { pcmTrack: null, audioAnalyzer: null, ltcResolveShowTimeMs, effectiveStartStep, effectiveAudioOffsetMs, analysisOffsetMs, effectiveAudioKind, preScaledGain };
  }

  // R5-M2 / R6-H2 / R6-M2 / R6-M3 / R6-M4 / R7-M1 / R7-M4 / R7-M5 / R8-M1 / R8-M4 / R8-M5 / R9-M1 / R9-M3 / R9-M4 / R11-M1:
  // Multi-cue / volume-automated timeline stitching.
  if (wantAudio && transitions.length > 0) {
    onStage?.('Preparing timeline-synced deterministic audio PCM…');
    throwIfAborted(signal);
    const sr = targetSampleRate;
    const outLen = Math.max(1, Math.round((durationMs / 1000) * sr));
    const stereoBytes = outLen * 2 * Float32Array.BYTES_PER_ELEMENT;
    // R6-M4 / R11-M1: Account honestly for live caller backing PCM + stereo output + mono analysis buffer against 256 MiB.
    const totalStitchedBytes = outLen * 3 * Float32Array.BYTES_PER_ELEMENT;
    if (callerLivePcmBytes + totalStitchedBytes > OFFLINE_PCM_MAX_BYTES) {
      const reqMiB = ((callerLivePcmBytes + totalStitchedBytes) / (1024 * 1024)).toFixed(1);
      const capMiB = (OFFLINE_PCM_MAX_BYTES / (1024 * 1024)).toFixed(0);
      throw new Error(
        `Timeline-stitched offline audio (${reqMiB} MiB incl. live caller & mono analysis buffers) exceeds the ${capMiB} MiB memory ceiling. Trim the export range or simplify mid-window audio cues.`,
      );
    }
    // R10-M7 / R11-M1: Decode pre-cut LTC cues BEFORE allocating `outL`/`outR`, respecting live caller backing PCM.
    const decodedFiles = new Map<object, { raw: OfflinePcmTrack; bytes: number }>();
    const ltcMapCache = new Map<object, Map<string, OfflineLtcTrackMap>>();
    const rawFrameCache = new Map<object, { readonly frames: readonly LtcDecodedFrame[]; readonly sampleRate: number; readonly numberOfChannels: number }>();
    let preCutLockedEarly: LockedLtcSegment[] = [];
    try {
      preCutLockedEarly = await collectPreCutLockedLtcSegments(rawFrameCache, callerBudgetRemaining);
    } catch (err) {
      rawFrameCache.clear();
      throw err;
    }
    const outL = new Float32Array(outLen);
    const outR = new Float32Array(outLen);
    // R12-M3: Reuse the exact cue snapshots already accounted for in `callerLivePcmBytes`.
    const resolvedSegs = resolvedStitchedSegs;
    // Pre-compute contiguous LTC span bounds per segment index so volume automation shares ONE span (`R8-M4`)
    // while each distinct cue stays strictly bounded to its own played source window `[windowStartMs, windowEndMs)` (`R9-M1`).
    const spanBySegIdx = new Map<number, { windowStartMs: number; windowEndMs: number; trackKey: object; trackOriginMs: number; originKey: number }>();
    if (audioLtc && audioLtc.source === 'program-audio-channel') {
      let curSpan: { segIndices: number[]; segStartMs: number; segEndMs: number; trackKey: object; trackOriginMs: number; originKey: number } | null = null;
      const flushSpan = () => {
        if (!curSpan) return;
        const windowStartMs = curSpan.segStartMs === startMs ? (tlCtx.openingCueStartMs - startMs) : (curSpan.segStartMs - startMs);
        const windowEndMs = curSpan.segEndMs - startMs;
        for (const idx of curSpan.segIndices) {
          spanBySegIdx.set(idx, {
            windowStartMs,
            windowEndMs,
            trackKey: curSpan.trackKey,
            trackOriginMs: curSpan.trackOriginMs,
            originKey: curSpan.originKey,
          });
        }
        curSpan = null;
      };
      for (let i = 0; i < resolvedSegs.length; i++) {
        const { segStartMs, segEndMs, segSpec } = resolvedSegs[i];
        if (segSpec.kind !== 'file' && segSpec.kind !== 'pcm') {
          flushSpan();
          continue;
        }
        const mediaStartMs = segStartMs - startMs;
        const srcOffMs = segSpec.rangeOffsetApplied
          ? (segSpec.audioOffsetMs ?? 0)
          : (segSpec.audioOffsetMs ?? 0) + segStartMs;
        const trackOriginMs = srcOffMs - mediaStartMs;
        const originKey = Math.round(trackOriginMs * 1000);
        const trackKey: object = segSpec.kind === 'pcm'
          ? (segSpec.track.channels[audioLtc.channel] ?? segSpec.track)
          : segSpec.source;
        if (curSpan && curSpan.trackKey === trackKey && curSpan.originKey === originKey && Math.abs(curSpan.segEndMs - segStartMs) <= 1e-3) {
          curSpan.segEndMs = Math.max(curSpan.segEndMs, segEndMs);
          curSpan.segIndices.push(i);
        } else {
          flushSpan();
          curSpan = { segIndices: [i], segStartMs, segEndMs, trackKey, trackOriginMs, originKey };
        }
      }
      flushSpan();
    }

    let cachedBytes = 0;
    let sawActiveKind: OfflineAudioSourceSpec['kind'] = audioSpec.kind;
    let sawProgramLtcSegment = false;
    const lockedLtcSegments: LockedLtcSegment[] = [];
    const audioSegments: PreparedAudioSegment[] = [];
    const remainingBudget = () => Math.max(0, OFFLINE_PCM_MAX_BYTES - callerLivePcmBytes - stereoBytes - cachedBytes);
    const evictUnusedFiles = (fromSegIdx: number) => {
      if (decodedFiles.size === 0) return;
      const neededLater = new Set<object>();
      for (let j = fromSegIdx; j < resolvedSegs.length; j++) {
        const s = resolvedSegs[j].segSpec;
        if (s.kind === 'file') neededLater.add(s.source);
      }
      for (const [key, entry] of decodedFiles) {
        if (!neededLater.has(key)) {
          decodedFiles.delete(key);
          cachedBytes = Math.max(0, cachedBytes - entry.bytes);
        }
      }
    };
    const canProvablyFitRemaining = async (source: ArrayBuffer | Uint8Array | Blob, expectedDurationSec?: number): Promise<boolean> => {
      const rem = remainingBudget();
      const srcBytes = source instanceof Blob ? source.size : source.byteLength;
      if (srcBytes > rem) return false;
      const hdr = await probeAudioSourceHeader(source);
      const ch = hdr?.numberOfChannels ?? 8;
      const hdrDur = hdr?.durationSec !== undefined && Number.isFinite(hdr.durationSec) && hdr.durationSec > 0 ? hdr.durationSec : null;
      const expDur = expectedDurationSec !== undefined && Number.isFinite(expectedDurationSec) && expectedDurationSec > 0 ? expectedDurationSec : null;
      const dur = hdrDur !== null && expDur !== null ? Math.max(hdrDur, expDur) : (hdrDur ?? expDur);
      if (dur === null || dur <= 0) return false;
      const estBytes = residentPcmBufferCount(ch) * Math.ceil(dur * sr) * Float32Array.BYTES_PER_ELEMENT;
      return estBytes <= rem;
    };
    try {
      if (preCutLockedEarly.length > 0) {
        sawProgramLtcSegment = true;
        lockedLtcSegments.push(...preCutLockedEarly);
      }
      for (let segIdx = 0; segIdx < resolvedSegs.length; segIdx++) {
        const { segStartMs, segEndMs, segSpec } = resolvedSegs[segIdx];
        const segDurMs = segEndMs - segStartMs;
        if (segDurMs <= 0) continue;
        throwIfAborted(signal);
        const mediaStartMs = segStartMs - startMs;
        const mediaEndMs = segEndMs - startMs;
        if (segSpec.kind === 'none') {
          audioSegments.push({ mediaStartMs, mediaEndMs, spec: { kind: 'none' }, startStep: 0, srcOffsetMs: 0 });
          continue;
        }
        if (sawActiveKind === 'none') sawActiveKind = segSpec.kind;
        const vol = segSpec.volume !== undefined
          ? Math.max(0, Math.min(1, Number.isFinite(segSpec.volume) ? segSpec.volume : (segSpec.kind === 'demo' ? 0.72 : 1)))
          : (segSpec.kind === 'demo' ? 0.72 : 1);
        const dstStart = Math.max(0, Math.round((mediaStartMs / 1000) * sr));
        const dstEnd = Math.min(outLen, Math.round((mediaEndMs / 1000) * sr));
        const segLen = dstEnd - dstStart;
        if (segLen <= 0) continue;
        if (segSpec.kind === 'demo') {
          // R6-M2 / R12-M7: Integrate exact DemoScore tempo changes (`look.bpm`) across timeline cuts matching `showClock.ts`.
          const demoState = resolveTimelineDemoState(tlCtx.events, segSpec, segStartMs, getAudioSpec);
          const effectiveSegSpec: Extract<OfflineAudioSourceSpec, { kind: 'demo' }> =
            demoState.bpm === segSpec.bpm ? segSpec : { ...segSpec, bpm: demoState.bpm };
          const segStep = demoState.startStep;
          audioSegments.push({
            mediaStartMs,
            mediaEndMs,
            spec: vol > 0 ? effectiveSegSpec : { kind: 'none' },
            startStep: segStep,
            srcOffsetMs: 0,
          });
          if (vol <= 0) continue;
          evictUnusedFiles(segIdx + 1);
          const renderDemoSeg = (budget: number) => renderDemoScoreOffline({
            durationMs: segDurMs,
            bpm: demoState.bpm,
            startStep: segStep,
            volume: vol,
            sampleRate: sr,
            maxBytes: Math.max(1, budget),
          });
          let rendered: OfflinePcmTrack;
          try {
            rendered = await renderDemoSeg(remainingBudget());
          } catch (err) {
            if (cachedBytes > 0 && isPcmMemoryCeilingError(err)) {
              decodedFiles.clear();
              cachedBytes = 0;
              rendered = await renderDemoSeg(remainingBudget());
            } else {
              throw err;
            }
          }
          const copyLen = Math.min(segLen, rendered.length);
          outL.set(rendered.channels[0].subarray(0, copyLen), dstStart);
          outR.set((rendered.channels[1] ?? rendered.channels[0]).subarray(0, copyLen), dstStart);
        } else {
          // R6-M2: When `rangeOffsetApplied` is false, anchor file/PCM offset at show origin 0 (not `startMs`).
          const srcOffMs = segSpec.rangeOffsetApplied
            ? (segSpec.audioOffsetMs ?? 0)
            : (segSpec.audioOffsetMs ?? 0) + segStartMs;
          let rawSrcPcm: OfflinePcmTrack;
          if (segSpec.kind === 'pcm') {
            rawSrcPcm = segSpec.track;
          } else {
            const cached = decodedFiles.get(segSpec.source);
            if (cached) {
              rawSrcPcm = cached.raw;
            } else {
              // R8-M5 / R9-M4: Evict unused cache entries AND clear cache BEFORE invoking native `decodeAudioData`
              // whenever the uncached file is not provably within `remainingBudget()`.
              evictUnusedFiles(segIdx + 1);
              if (cachedBytes > 0 && !(await canProvablyFitRemaining(segSpec.source, segSpec.expectedDurationSec))) {
                decodedFiles.clear();
                cachedBytes = 0;
              }
              rawSrcPcm = await decodeAudioBytesToPcm(segSpec.source, {
                sampleRate: sr,
                maxBytes: Math.max(1, remainingBudget()),
                expectedDurationSec: segSpec.expectedDurationSec,
              });
              const rawBytes = totalPcmTrackBytes(rawSrcPcm);
              const neededAgain = resolvedSegs.slice(segIdx + 1).some((s) => s.segSpec.kind === 'file' && s.segSpec.source === segSpec.source);
              if (neededAgain && stereoBytes + cachedBytes + rawBytes <= OFFLINE_PCM_MAX_BYTES) {
                decodedFiles.set(segSpec.source, { raw: rawSrcPcm, bytes: rawBytes });
                cachedBytes += rawBytes;
              }
            }
          }
          let keptChannels: readonly Float32Array[] = rawSrcPcm.channels;
          // R6-H2 / R7-M1 / R8-M4 / R8-M5 / R9-M1: Evaluate program-audio LTC ONCE per contiguous span, scoped strictly
          // to `[windowStartMs, windowEndMs)`, and read non-LTC channels directly without allocating duplicate tracks.
          if (audioLtc && audioLtc.source === 'program-audio-channel') {
            sawProgramLtcSegment = true;
            if (!Number.isInteger(audioLtc.channel) || audioLtc.channel < 0 || audioLtc.channel >= rawSrcPcm.numberOfChannels) {
              throw new Error(
                `Audio LTC channel ${audioLtc.channel} is out of bounds for this ${rawSrcPcm.numberOfChannels}-channel audio track (valid: 0..${rawSrcPcm.numberOfChannels - 1}).`,
              );
            }
            const spanInfo = spanBySegIdx.get(segIdx);
            const trackOriginMs = spanInfo ? spanInfo.trackOriginMs : (srcOffMs - mediaStartMs);
            const originKey = spanInfo ? spanInfo.originKey : Math.round(trackOriginMs * 1000);
            const windowStartMs = spanInfo ? spanInfo.windowStartMs : (segStartMs === startMs ? (tlCtx.openingCueStartMs - startMs) : mediaStartMs);
            const windowEndMs = spanInfo ? spanInfo.windowEndMs : mediaEndMs;
            const trackKey: object = spanInfo
              ? spanInfo.trackKey
              : (segSpec.kind === 'pcm' ? (segSpec.track.channels[audioLtc.channel] ?? segSpec.track) : segSpec.source);
            const mapKey = `${originKey}:${Math.round(windowStartMs)}:${Math.round(windowEndMs)}`;
            let byKey = ltcMapCache.get(trackKey);
            let ltcMap = byKey?.get(mapKey);
            if (!ltcMap) {
              onStage?.('Decoding offline Audio LTC track…');
              throwIfAborted(signal);
              let predecoded = rawFrameCache.get(trackKey);
              if (!predecoded) {
                predecoded = {
                  frames: decodeLtcChannel(rawSrcPcm.channels[audioLtc.channel], rawSrcPcm.sampleRate, audioLtc.frameRate),
                  sampleRate: rawSrcPcm.sampleRate,
                  numberOfChannels: rawSrcPcm.numberOfChannels,
                };
                rawFrameCache.set(trackKey, predecoded);
              }
              ltcMap = buildOfflineLtcTrackMap(rawSrcPcm, audioLtc, {
                timecodeOffsetMs: ltcCfg?.timecodeOffsetMs,
                freewheelMs: ltcCfg?.freewheelMs,
                audioOffsetMs: trackOriginMs,
                predecodedFrames: predecoded.frames,
                windowStartMs,
                windowEndMs,
              });
              if (!byKey) {
                byKey = new Map();
                ltcMapCache.set(trackKey, byKey);
              }
              byKey.set(mapKey, ltcMap);
            }
            if (ltcMap.locked) {
              const segMediaStartMs = segStartMs === startMs ? openingSegMediaStartMs : mediaStartMs;
              lockedLtcSegments.push({ mediaStartMs: segMediaStartMs, mediaEndMs, resolve: ltcMap.resolveShowTimeMs });
            }
            keptChannels = rawSrcPcm.channels.filter((_, c) => c !== audioLtc.channel);
          }
          audioSegments.push({
            mediaStartMs,
            mediaEndMs,
            spec: vol > 0 ? segSpec : { kind: 'none' },
            startStep: 0,
            srcOffsetMs: srcOffMs,
            sourceDurationMs: rawSrcPcm.durationMs,
          });
          if (vol <= 0 || keptChannels.length === 0) continue;
          const sL = keptChannels[0];
          const sR = keptChannels[1] ?? sL;
          if (rawSrcPcm.sampleRate === sr) {
            const srcShift = Math.round((srcOffMs / 1000) * sr);
            const validStart = srcShift < 0 ? Math.min(segLen, -srcShift) : 0;
            const readStart = Math.max(0, srcShift);
            const avail = Math.max(0, Math.min(segLen - validStart, rawSrcPcm.length - readStart));
            for (let i = 0; i < avail; i++) {
              outL[dstStart + validStart + i] = sL[readStart + i] * vol;
              outR[dstStart + validStart + i] = sR[readStart + i] * vol;
            }
          } else {
            // R7-M5: Linearly resample mixed-rate PCM cues (e.g., 44.1 kHz into 48 kHz output) so speed & duration stay exact.
            const ratio = rawSrcPcm.sampleRate / sr;
            const baseSrcPos = (srcOffMs / 1000) * rawSrcPcm.sampleRate;
            for (let i = 0; i < segLen; i++) {
              const pos = baseSrcPos + i * ratio;
              if (pos < 0 || pos >= rawSrcPcm.length) continue;
              const idx0 = Math.floor(pos);
              const idx1 = Math.min(rawSrcPcm.length - 1, idx0 + 1);
              const frac = pos - idx0;
              outL[dstStart + i] = (sL[idx0] + (sL[idx1] - sL[idx0]) * frac) * vol;
              outR[dstStart + i] = (sR[idx0] + (sR[idx1] - sR[idx0]) * frac) * vol;
            }
          }
        }
      }
    } finally {
      decodedFiles.clear();
      rawFrameCache.clear();
      ltcMapCache.clear();
    }
    if (sawProgramLtcSegment && audioLtc) {
      ltcResolveShowTimeMs = buildCompositeLtcResolver(
        lockedLtcSegments,
        startMs,
        durationMs,
        preRollStartMediaMs,
        !tlCtx.hasPreCutMusicChange && startMs > 0,
      );
      if (!ltcResolveShowTimeMs) {
        notices.push(`Audio LTC configured on channel ${audioLtc.channel}, but no SMPTE LTC lock was found; exported using media clock.`);
      }
    }
    const mono = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) mono[i] = 0.5 * (outL[i] + outR[i]);
    pcmTrack = {
      sampleRate: sr,
      numberOfChannels: 2,
      length: outLen,
      durationMs: (outLen / sr) * 1000,
      channels: [outL, outR],
      mono,
      byteLength: totalStitchedBytes,
    };
    effectiveAudioOffsetMs = 0;
    effectiveAudioKind = sawActiveKind;
    preScaledGain = true;
    audioAnalyzer = new OfflineAudioAnalyzer(pcmTrack);
    return {
      pcmTrack,
      audioAnalyzer,
      ltcResolveShowTimeMs,
      effectiveStartStep,
      effectiveAudioOffsetMs,
      analysisOffsetMs,
      resolvedAudioSpec,
      retainedCallerPcmBytes: uniqueRetainedCallerPcmBytes(allCallerSpecs, pcmTrack),
      effectiveAudioKind,
      preScaledGain,
      audioSegments,
    };
  }

  if (decodeSource.kind !== 'none') {
    onStage?.(wantAudio ? 'Preparing deterministic audio PCM…' : 'Decoding offline Audio LTC track…');
    throwIfAborted(signal);
    const singleRawFrameCache = new Map<object, { readonly frames: readonly LtcDecodedFrame[]; readonly sampleRate: number; readonly numberOfChannels: number }>();
    try {
      // R10-M7 / R11-M1: Decode pre-cut LTC cues FIRST respecting live caller backing PCM so simultaneous resident
      // PCM never exceeds the 256 MiB ceiling!
      const preCutLocked = await collectPreCutLockedLtcSegments(singleRawFrameCache, callerBudgetRemaining);

      let ownsPcmTrack = false;
      if (decodeSource.kind === 'pcm') {
        pcmTrack = decodeSource.track;
      } else if (decodeSource.kind === 'demo') {
        // R4-M2 / R5-M2 / R12-M7: Resolve exact accumulated DemoScore step & active tempo across prior `look.bpm` cues!
        const demoState = resolveTimelineDemoState(tlCtx.events, decodeSource, startMs, getAudioSpec);
        effectiveStartStep = demoState.startStep;
        resolvedAudioSpec = demoState.bpm === decodeSource.bpm ? decodeSource : { ...decodeSource, bpm: demoState.bpm };
        if (callerBudgetRemaining <= 0) {
          assertPcmBudgetFits(callerLivePcmBytes, 1, 'Offline DemoScore audio');
        }
        pcmTrack = await renderDemoScoreOffline({
          durationMs,
          bpm: demoState.bpm,
          startStep: effectiveStartStep,
          volume: decodeSource.volume ?? 0.72,
          sampleRate: targetSampleRate,
          maxBytes: callerBudgetRemaining,
        });
        ownsPcmTrack = true;
        preScaledGain = true;
      } else if (decodeSource.kind === 'file') {
        if (callerBudgetRemaining <= 0) {
          assertPcmBudgetFits(callerLivePcmBytes, 1, 'Offline file audio decode');
        }
        pcmTrack = await decodeAudioBytesToPcm(decodeSource.source, {
          sampleRate: targetSampleRate,
          maxBytes: callerBudgetRemaining,
          expectedDurationSec: decodeSource.expectedDurationSec,
        });
        ownsPcmTrack = true;
      }
      const singleLocked: LockedLtcSegment[] = [...preCutLocked];
      if (pcmTrack && useOfflineProgramLtc && audioLtc) {
        onStage?.('Decoding offline Audio LTC track…');
        throwIfAborted(signal);
        // R6-M5 / R9-M1 / R10-M3: Scope single-cue LTC extraction strictly to `[openingCueStartMs - startMs, durationMs)`.
        const cueSrcOffMs = decodeSource.kind === 'file' || decodeSource.kind === 'pcm'
          ? (decodeSource.rangeOffsetApplied ? (decodeSource.audioOffsetMs ?? 0) : (decodeSource.audioOffsetMs ?? 0) + startMs)
          : 0;
        const predecodedForCue = decodeSource.kind === 'file'
          ? singleRawFrameCache.get(decodeSource.source)?.frames
          : decodeSource.kind === 'pcm'
            ? singleRawFrameCache.get(decodeSource.track.channels[audioLtc.channel] ?? decodeSource.track)?.frames
            : undefined;
        const ltcMap = buildOfflineLtcTrackMap(pcmTrack, audioLtc, {
          timecodeOffsetMs: ltcCfg?.timecodeOffsetMs,
          freewheelMs: ltcCfg?.freewheelMs,
          audioOffsetMs: cueSrcOffMs,
          ...(predecodedForCue ? { predecodedFrames: predecodedForCue } : {}),
          windowStartMs: tlCtx.openingCueStartMs - startMs,
          windowEndMs: durationMs,
        });
        if (ltcMap.locked) {
          singleLocked.push({ mediaStartMs: openingSegMediaStartMs, mediaEndMs: durationMs, resolve: ltcMap.resolveShowTimeMs });
        } else if (preCutLocked.length === 0) {
          notices.push(`Audio LTC configured on channel ${audioLtc.channel}, but no SMPTE LTC lock was found; exported using media clock.`);
        }
        if (wantAudio) {
          if (ownsPcmTrack) {
            pcmTrack = stripOwnedLtcChannelInPlace(pcmTrack, audioLtc.channel);
          } else {
            const keptCh = Math.max(1, pcmTrack.numberOfChannels - 1);
            const stripAllocBytes = pcmTrack.length * (keptCh > 1 ? keptCh + 1 : 1) * Float32Array.BYTES_PER_ELEMENT;
            assertPcmBudgetFits(callerLivePcmBytes, stripAllocBytes, 'LTC channel strip');
            pcmTrack = stripLtcChannelFromPcm(pcmTrack, audioLtc.channel);
          }
        } else {
          pcmTrack = null;
        }
        ownsPcmTrack = true;
      } else if (!wantAudio) {
        pcmTrack = null;
      }
      if (singleLocked.length > 0) {
        ltcResolveShowTimeMs = buildCompositeLtcResolver(
          singleLocked,
          startMs,
          durationMs,
          preRollStartMediaMs,
          !tlCtx.hasPreCutMusicChange && startMs > 0,
        );
      }
      // R5-M2 / R6-M1 / R11-M1: Apply explicit authored gain consistently while respecting caller live PCM budget.
      if (pcmTrack && wantAudio && (decodeSource.kind === 'file' || decodeSource.kind === 'pcm') && decodeSource.volume !== undefined && decodeSource.volume !== 1) {
        const vol = Math.max(0, Math.min(1, Number.isFinite(decodeSource.volume) ? decodeSource.volume : 1));
        if (vol !== 1) {
          if (ownsPcmTrack) {
            for (const ch of pcmTrack.channels) {
              if (vol === 0) ch.fill(0);
              else for (let i = 0; i < ch.length; i++) ch[i] *= vol;
            }
            if (pcmTrack.mono !== pcmTrack.channels[0]) {
              if (vol === 0) pcmTrack.mono.fill(0);
              else for (let i = 0; i < pcmTrack.mono.length; i++) pcmTrack.mono[i] *= vol;
            }
          } else {
            // Never mutate caller-owned `kind: 'pcm'` channel arrays in place; reserve gain clone against 256 MiB cap.
            const gainAllocBytes = pcmTrack.length * (pcmTrack.channels.length === 1 ? 1 : pcmTrack.channels.length + 1) * Float32Array.BYTES_PER_ELEMENT;
            assertPcmBudgetFits(callerLivePcmBytes, gainAllocBytes, 'Offline gain scaling');
            const scaledChannels = pcmTrack.channels.map((ch) => {
              const out = new Float32Array(ch.length);
              if (vol !== 0) for (let i = 0; i < ch.length; i++) out[i] = ch[i] * vol;
              return out;
            });
            const scaledMono = scaledChannels.length === 1
              ? scaledChannels[0]
              : (() => {
                  const out = new Float32Array(pcmTrack.mono.length);
                  if (vol !== 0) for (let i = 0; i < out.length; i++) out[i] = pcmTrack.mono[i] * vol;
                  return out;
                })();
            pcmTrack = {
              ...pcmTrack,
              channels: scaledChannels,
              mono: scaledMono,
              byteLength: totalPcmTrackBytes({
                channels: scaledChannels,
                mono: scaledMono,
                length: pcmTrack.length,
                numberOfChannels: scaledChannels.length,
              }),
            };
            ownsPcmTrack = true;
          }
          preScaledGain = true;
        }
      }
      // R10-M4 / R11-M1 / R11-M4: When spectacle is active (stereo firework booms) and the surviving track is mono,
      // up-mix to 2-channel stereo aligned to `[0..durationMs)` while preserving `analysisOffsetMs` & `sourceDurationMs`!
      if (pcmTrack && wantAudio && hasSpectacle && pcmTrack.numberOfChannels === 1) {
        const srMono = pcmTrack.sampleRate;
        const outLen = Math.max(1, Math.round((durationMs / 1000) * srMono));
        const stereoTotalBytes = outLen * 3 * Float32Array.BYTES_PER_ELEMENT;
        const liveResident = ownsPcmTrack
          ? callerLivePcmBytes + totalPcmTrackBytes(pcmTrack)
          : Math.max(callerLivePcmBytes, totalPcmTrackBytes(pcmTrack));
        assertPcmBudgetFits(liveResident, stereoTotalBytes, 'Stereo spectacle audio alignment');
        sourceDurationMs = pcmTrack.durationMs;
        const outL = new Float32Array(outLen);
        const outR = new Float32Array(outLen);
        const mono = new Float32Array(outLen);
        const srcCh = pcmTrack.channels[0];
        const shift = Math.round((effectiveAudioOffsetMs / 1000) * srMono);
        const dstStart = shift < 0 ? Math.min(outLen, -shift) : 0;
        const srcStart = Math.max(0, shift);
        const avail = Math.max(0, Math.min(outLen - dstStart, srcCh.length - srcStart));
        if (avail > 0) {
          const slice = srcCh.subarray(srcStart, srcStart + avail);
          outL.set(slice, dstStart);
          outR.set(slice, dstStart);
          mono.set(slice, dstStart);
        }
        pcmTrack = {
          sampleRate: srMono,
          numberOfChannels: 2,
          length: outLen,
          durationMs: (outLen / srMono) * 1000,
          channels: [outL, outR],
          mono,
          byteLength: stereoTotalBytes,
        };
        effectiveAudioOffsetMs = 0;
        pcmRebased = true;
        ownsPcmTrack = true;
      }
      // R5-M5 / R7-M4 / R11-M1 / R11-M4: If the decoded track does not cover `[effectiveAudioOffsetMs, effectiveAudioOffsetMs + durationMs)`,
      // materialize a range-aligned zero-padded PCM buffer within the 256 MiB PCM budget while preserving `analysisOffsetMs`!
      if (pcmTrack && wantAudio && decodeSource.kind !== 'demo') {
        const neededSamples = Math.round((durationMs / 1000) * pcmTrack.sampleRate);
        const shiftSamples = Math.round((effectiveAudioOffsetMs / 1000) * pcmTrack.sampleRate);
        if (shiftSamples < 0 || shiftSamples + neededSamples > pcmTrack.length) {
          const liveResident = ownsPcmTrack
            ? callerLivePcmBytes + totalPcmTrackBytes(pcmTrack)
            : Math.max(callerLivePcmBytes, totalPcmTrackBytes(pcmTrack));
          const aligned = alignPcmTrackToExportWindow(pcmTrack, durationMs, effectiveAudioOffsetMs, 1, OFFLINE_PCM_MAX_BYTES, liveResident);
          if (aligned) {
            if (sourceDurationMs === undefined) sourceDurationMs = pcmTrack.durationMs;
            pcmTrack = aligned;
            effectiveAudioOffsetMs = 0;
            pcmRebased = true;
            ownsPcmTrack = true;
          } else if (hasSpectacle) {
            const reqBytes = Math.max(1, Math.round((durationMs / 1000) * pcmTrack.sampleRate))
              * (pcmTrack.numberOfChannels > 1 ? pcmTrack.numberOfChannels + 1 : 1)
              * Float32Array.BYTES_PER_ELEMENT;
            const reqMiB = ((liveResident + reqBytes) / (1024 * 1024)).toFixed(1);
            const capMiB = (OFFLINE_PCM_MAX_BYTES / (1024 * 1024)).toFixed(0);
            throw new Error(
              `Export-window audio alignment (${reqMiB} MiB incl. live caller & mono analysis buffers) exceeds the ${capMiB} MiB memory ceiling; post-track spectacle acoustics cannot be mixed. Trim the export range or disable audio.`,
            );
          } else {
            notices.push(
              'Audio track ends before the export duration and full-length PCM padding exceeds the 256 MiB memory ceiling; audio after the track ends will be silent.',
            );
          }
        }
      }
      // R7-M2 / R11-M1 / R12-M1: Clone caller-owned `kind: 'pcm'` tracks charging live unique caller backing bytes
      // PLUS the exact per-view bytes that `clonePcmTrackOwned` allocates (so aliased stereo channels cannot exceed
      // 256 MiB and small sub-views over a large backing buffer are not double-charged!).
      if (pcmTrack && wantAudio && !ownsPcmTrack) {
        const cloneBytes = clonePcmOwnedAllocationBytes(pcmTrack);
        assertPcmBudgetFits(callerLivePcmBytes, cloneBytes, 'Offline PCM ownership clone');
        pcmTrack = clonePcmTrackOwned(pcmTrack);
        ownsPcmTrack = true;
      }
      if (pcmTrack && wantAudio) {
        audioAnalyzer = new OfflineAudioAnalyzer(pcmTrack);
      }
    } finally {
      singleRawFrameCache.clear();
    }
  } else {
    // R9-M3 / R10-M2 / R11-M1: Silent incoming cue — collect outgoing pre-cut LTC segments & materialize silent stereo PCM.
    if (tlCtx.hasPreCutMusicChange && audioLtc && audioLtc.source === 'program-audio-channel') {
      const preRawFrameCache = new Map<object, { readonly frames: readonly LtcDecodedFrame[]; readonly sampleRate: number; readonly numberOfChannels: number }>();
      try {
        const preCutLocked = await collectPreCutLockedLtcSegments(preRawFrameCache, callerBudgetRemaining);
        if (preCutLocked.length > 0) {
          ltcResolveShowTimeMs = buildCompositeLtcResolver(
            preCutLocked,
            startMs,
            durationMs,
            preRollStartMediaMs,
            false,
          );
        }
      } finally {
        preRawFrameCache.clear();
      }
    }
    if (wantAudio && hasSpectacle) {
      const srSilent = targetSampleRate;
      const outLen = Math.max(1, Math.round((durationMs / 1000) * srSilent));
      const totalSilentBytes = outLen * 3 * Float32Array.BYTES_PER_ELEMENT;
      assertPcmBudgetFits(callerLivePcmBytes, totalSilentBytes, 'Spectacle acoustic audio buffer');
      const outL = new Float32Array(outLen);
      const outR = new Float32Array(outLen);
      const mono = new Float32Array(outLen);
      pcmTrack = {
        sampleRate: srSilent,
        numberOfChannels: 2,
        length: outLen,
        durationMs: (outLen / srSilent) * 1000,
        channels: [outL, outR],
        mono,
        byteLength: totalSilentBytes,
      };
      effectiveAudioOffsetMs = 0;
      pcmRebased = true;
      audioAnalyzer = new OfflineAudioAnalyzer(pcmTrack);
    }
  }
  return {
    pcmTrack,
    audioAnalyzer,
    ltcResolveShowTimeMs,
    effectiveStartStep,
    effectiveAudioOffsetMs,
    analysisOffsetMs,
    pcmRebased,
    sourceDurationMs,
    resolvedAudioSpec,
    retainedCallerPcmBytes: uniqueRetainedCallerPcmBytes(allCallerSpecs, pcmTrack),
    effectiveAudioKind,
    preScaledGain,
  };
}

/** Compute effective PCM track offset for both range starts (`startMs > 0`) and source audio offsets (`M4`/`R5-M2`). */
function computeEffectiveAudioOffsetMs(audioSpec: OfflineAudioSourceSpec, startMs: number): number {
  if (audioSpec.kind === 'file' || audioSpec.kind === 'pcm') {
    return audioSpec.rangeOffsetApplied
      ? (audioSpec.audioOffsetMs ?? 0)
      : (audioSpec.audioOffsetMs ?? 0) + startMs;
  }
  // DemoScore offline PCM is rendered starting at `effectiveStartStep` corresponding to `startMs`.
  return 0;
}

/** Shared camera-track option resolver used identically by BOTH `runOfflineExport` and `qualifyOfflineFrameSequence` (`H2`). */
function resolveOfflineCameraTrackOption(
  host: OfflineExportHost,
  camBindings: EngineCaptureBindingsLike | null,
  useShowCameraTrack?: boolean,
): { readonly cameraTrack: CameraTrackShowLike | null; readonly useCameraTrack: boolean } {
  const cameraTrack = useShowCameraTrack === true ? host.getCameraTrack?.() ?? null : null;
  return {
    cameraTrack,
    useCameraTrack: Boolean(cameraTrack && camBindings && hasAuthoredCameraTrack(cameraTrack)),
  };
}

/** Shared deterministic per-frame audio analysis (`H2`/`M4`/`R6-M3`: identical in `runOfflineExport` and `qualifyOfflineFrameSequence`). */
function sampleOfflineFrameAudio(
  audioAnalyzer: OfflineAudioAnalyzer | null,
  audioSpec: OfflineAudioSourceSpec,
  nowMs: number,
  dtSec: number,
  effectiveStartStep: number,
  effectiveAudioOffsetMs: number,
  silentAudio: AudioMetrics,
  preScaledGain = false,
  pcmTimeMs?: number,
  segmentDurationMs?: number,
): AudioMetrics {
  if (!audioAnalyzer || audioSpec.kind === 'none') return silentAudio;
  if (audioSpec.kind === 'demo') {
    return audioAnalyzer.sampleAt(nowMs, dtSec, {
      source: 'synth',
      playing: true,
      trackName: audioSpec.trackName ?? 'Arena Anthem',
      bpm: audioSpec.bpm,
      demoStartStep: effectiveStartStep,
      volume: 1, // DemoScore offline PCM is already scaled by volume during OfflineAudioContext render.
      ...(pcmTimeMs !== undefined ? { pcmTimeMs } : {}),
    });
  }
  if (audioSpec.kind === 'file') {
    return audioAnalyzer.sampleAt(nowMs, dtSec, {
      source: 'file',
      playing: true,
      trackName: audioSpec.trackName,
      bpm: audioSpec.bpm,
      volume: preScaledGain ? 1 : (audioSpec.volume ?? 0.72),
      beatGrid: audioSpec.beatGrid ?? null,
      demoTrackMap: audioSpec.trackMap ?? undefined,
      audioOffsetMs: effectiveAudioOffsetMs,
      ...(pcmTimeMs !== undefined ? { pcmTimeMs } : {}),
      ...(segmentDurationMs !== undefined ? { segmentDurationMs } : {}),
    });
  }
  return audioAnalyzer.sampleAt(nowMs, dtSec, {
    source: 'file',
    playing: true,
    trackName: audioSpec.trackName ?? 'Audio',
    bpm: audioSpec.bpm ?? 128,
    volume: preScaledGain ? 1 : (audioSpec.volume ?? 1),
    beatGrid: audioSpec.beatGrid ?? null,
    demoTrackMap: audioSpec.trackMap ?? undefined,
    audioOffsetMs: effectiveAudioOffsetMs,
    ...(pcmTimeMs !== undefined ? { pcmTimeMs } : {}),
    ...(segmentDurationMs !== undefined ? { segmentDurationMs } : {}),
  });
}

interface SharedOfflineFramePumpParams {
  readonly host: OfflineExportHost;
  readonly stillHost: StillCaptureHost;
  readonly sessionHost: OfflineSessionHost;
  readonly camBindings: EngineCaptureBindingsLike | null;
  readonly useShowCameraTrack?: boolean;
  readonly filmLook?: boolean;
  readonly notices?: string[];
  readonly width: number;
  readonly height: number;
  readonly ledger: Pick<OfflineResolutionLedgerCheck, 'bloomMode' | 'disableCinematicDepth'>;
  readonly clock: OfflineClock;
  readonly fpsSpec: { readonly num: number; readonly den: number };
  readonly startMs: number;
  readonly audioSpec: OfflineAudioSourceSpec;
  readonly preparedAudio: PreparedOfflineAudio;
  readonly effectiveAudioOffsetMs: number;
  readonly silentLabel: string;
  readonly spectacleReadyAlready?: boolean;
  readonly signal?: AbortSignal;
  readonly onPreEncodeFrame?: OfflinePreEncodeFrameHook;
  readonly onBeforeFrame?: (tick: NonNullable<ReturnType<OfflineClock['next']>>) => Promise<void>;
  readonly onAfterRenderFrame?: (tick: NonNullable<ReturnType<OfflineClock['next']>>) => Promise<void>;
}

/**
 * Single authoritative offline pre-encode frame pump shared by BOTH `runOfflineExport` and `qualifyOfflineFrameSequence`
 * (`H2`, `M1`, `M2`, `M4`): identical option resolution, session lifecycle, viewport/camera setup & rollback, time-map &
 * LTC composition, boom audio prep, governor prewarm, show-state eval, LED video seek at show time, v23 camera track,
 * per-frame audio analysis, `renderOfflineFrame`, synchronous pre-encode readback, and guaranteed outer-`finally` release.
 */
async function executeOfflineFramePump(params: SharedOfflineFramePumpParams): Promise<{
  readonly frameCount: number;
  readonly boomMixReport: OfflineExportResult['boomMixReport'];
}> {
  const {
    host, stillHost, sessionHost, camBindings, useShowCameraTrack, width, height, ledger,
    clock, fpsSpec, startMs, audioSpec, preparedAudio, effectiveAudioOffsetMs, silentLabel,
    spectacleReadyAlready, signal, onPreEncodeFrame, onBeforeFrame, onAfterRenderFrame,
  } = params;
  const { pcmTrack, audioAnalyzer, ltcResolveShowTimeMs, effectiveStartStep } = preparedAudio;
  const { cameraTrack, useCameraTrack } = resolveOfflineCameraTrackOption(host, camBindings, useShowCameraTrack);

  let offlineSession: ReturnType<typeof beginOfflineRenderSession> | null = null;
  let takeVisuals: ReturnType<typeof beginOfflineTakeVisuals> | undefined;
  let screenOverride: ScreenRef | undefined;
  let restoreCtx: ExportViewportSnapshot | null = null;
  let timeMapInstalled = false;
  let ownShow: ReturnType<NonNullable<OfflineExportHost['getOwnShow']>> = null;
  let ownShowPick: ((pos: NonNullable<AudioMetrics['demo']>, rig: RigConfig, still: boolean) => CameraPreset) | null = null;
  let ownShowLastPreset: CameraPreset | null = null;
  let filmAcc: import('./motionBlurAccumulator').MotionBlurAccumulator | null = null;
  let filmSteps: readonly number[] | null = null;

  try {
    if (!spectacleReadyAlready) {
      await host.prepareSpectacleReady?.();
    }
    const spectacle = () => sessionHost.spectacle;
    // R14-M4: Check live `isActive()` dynamically on every frame/hook rather than caching once up front so a
    // spectacle runtime cleared mid-export stops altering show time immediately.
    const isSpectacleActive = () => isSpectacleRuntimeActive(sessionHost.spectacle);
    // R6-M5 / R13-M6 / R14-M4: `ltcResolveShowTimeMs` is already anchored to export-window `mediaMs` (0..durationMs);
    // never consult or mutate an inactive/cleared spectacle runtime's time mapper (`isActive() === false`).
    const effectiveTimeMapHook = ltcResolveShowTimeMs
      ?? (startMs > 0 ? (mediaMs: number) => mediaMs + startMs : null);
    const showTimeMs = (ms: number) => (
      effectiveTimeMapHook
        ? effectiveTimeMapHook(ms)
        : (isSpectacleActive() ? (spectacle()?.resolveShowTimeMs?.(ms) ?? ms) : ms)
    );
    const initialShowMs = Math.max(0, showTimeMs(clock.nowMs));

    // R4-M10: Seed engine `elapsed` / `lastPoolTime` / `ildaPlayTime` at the opening show timestamp so
    // StageEngine time-driven animation matches the corresponding frame of a full-show export.
    offlineSession = beginOfflineRenderSession(sessionHost, { initialElapsedSec: initialShowMs / 1000 });
    const visualsInput = host.getTakeVisuals?.();
    if (visualsInput) takeVisuals = beginOfflineTakeVisuals(visualsInput);
    restoreCtx = configureExportViewportAndCamera(stillHost, camBindings, width, height, ledger, useCameraTrack);

    if (params.filmLook) {
      try {
        const mod = await import('./motionBlurAccumulator');
        filmAcc = mod.createMotionBlurAccumulator(stillHost.renderer, width, height);
        filmSteps = mod.FILM_STEPS;
      } catch {
        filmAcc = null;
        filmSteps = null;
        params.notices?.push('Film look is off: graphics memory setup failed.');
      }
    }

    if (effectiveTimeMapHook && isSpectacleActive()) {
      spectacle()?.setTimeMapHook?.(effectiveTimeMapHook);
      timeMapInstalled = true;
    }
    // R12-M4 / R12-M8: Gate spectacle audio hook on `isSpectacleActive()` (inactive/cleared runtimes receive 0 calls)
    // and forward retained caller-owned PCM bytes into the boom bank's 256 MiB preflight.
    if (pcmTrack && isSpectacleActive()) {
      await spectacle()?.prepareAudio?.(pcmTrack, {
        audioOffsetMs: effectiveAudioOffsetMs,
        exportDurationMs: clock.durationMs,
        reservedPcmBytes: preparedAudio.retainedCallerPcmBytes,
      });
    }
    if (isSpectacleActive()) {
      spectacle()?.prewarmGovernor?.(initialShowMs, fpsSpec.num / fpsSpec.den);
    }

    const fallbackPose = restoreCtx.origPerspPose
      ? { position: restoreCtx.origPerspPose.position, target: restoreCtx.origPerspPose.target, fov: restoreCtx.origPerspPose.fov }
      : restoreCtx.origCamPose
        ? { position: restoreCtx.origCamPose.position, target: restoreCtx.origCamPose.target, fov: restoreCtx.origCamPose.fov }
        : { position: [0, 8, 26] as [number, number, number], target: [0, 4, 0] as [number, number, number], fov: 50 };
    const readCameraPose = useCameraTrack && cameraTrack && createCameraPoseCursor(cameraTrack, fallbackPose);
    if (!useCameraTrack) {
      ownShow = host.getOwnShow?.() ?? null;
      if (ownShow) {
        const mod = await import('../data/ownShowCamera');
        ownShowPick = mod.ownShowCamera;
      }
    }
    const preEncodePixels = onPreEncodeFrame ? new Uint8Array(width * height * 4) : null;
    const gl = onPreEncodeFrame ? stillHost.renderer.getContext() : null;
    const silentAudio = makeSilentAudioMetrics(silentLabel);

    const audioSegments = preparedAudio.audioSegments;
    let segCursor = 0;
    let prevShowMs = initialShowMs;
    let prevMusicClock: AudioMetrics['musicClock'] | undefined;
    let frameCount = 0;
    await sessionHost.avHost?.waitForRecordedFallbacksReady?.(2000, signal);
    while (!clock.done) {
      const tick = clock.next()!;
      throwIfAborted(signal);
      if (onBeforeFrame) await onBeforeFrame(tick);
      if (stillHost.isContextLost()) {
        throw new Error('WebGL graphics context was lost during offline export.');
      }

      const showMs = showTimeMs(tick.nowMs);
      // R5-M9 / R6-M6 / R15-M4: Advance StageEngine time-driven animation by exact mapped show-time delta whenever LTC
      // is active OR `showMs` jumps discontinuously (e.g., spectacle runtime cleared mid-export), keeping engine
      // `elapsed`, `lastPoolTime`, and `ildaPlayTime` aligned with `showMs` while FL5 flash stays on output time!
      let renderDtSec = tick.dtSec;
      let targetOutputFlashClockMs: number | null = null;
      const expectedDeltaMs = frameCount === 0 ? 0 : tick.dtSec * 1000;
      const clockDiscontinuous = Math.abs((showMs - prevShowMs) - expectedDeltaMs) > 1e-3;
      if (ltcResolveShowTimeMs || clockDiscontinuous) {
        const targetSec = Math.max(0, showMs / 1000);
        // R16-M2: On non-LTC discontinuities (e.g. clearing a small 20 ms spectacle offset where frame 0 already
        // advanced `sessionHost.elapsed` by `tick.dtSec`), compute the delta from the LIVE `sessionHost.elapsed` to
        // `targetSec` so StageEngine draws at exact `targetSec` rather than adding a small positive delta on top!
        const rawDeltaSec = ltcResolveShowTimeMs
          ? ((frameCount === 0 && !clockDiscontinuous) ? 0 : (showMs - prevShowMs) / 1000)
          : (targetSec - sessionHost.elapsed);
        if (rawDeltaSec < 0) {
          // R8-M2 / R15-M4 / R16-M2: Backward jump or engine clock ahead of `targetSec`: reseed engine clocks to `targetSec`.
          renderDtSec = 0;
          sessionHost.elapsed = targetSec;
          if ('lastPoolTime' in sessionHost) sessionHost.lastPoolTime = targetSec;
          if ('ildaPlayTime' in sessionHost) sessionHost.ildaPlayTime = targetSec;
        } else {
          renderDtSec = rawDeltaSec;
          if (rawDeltaSec > 0.08) {
            const preTargetSec = Math.max(0, targetSec - 0.08);
            sessionHost.elapsed = preTargetSec;
            if ('lastPoolTime' in sessionHost) sessionHost.lastPoolTime = preTargetSec;
            if ('ildaPlayTime' in sessionHost) sessionHost.ildaPlayTime = preTargetSec;
          }
        }
        // R6-H1: Keep FL5 flash governors strictly on OUTPUT video time (`tick.nowMs + tick.dtSec * 1000`) even
        // during 1.25x varispeed, held LTC, or backward jumps by cancelling StageEngine's `audioDt` addition.
        targetOutputFlashClockMs = tick.nowMs + tick.dtSec * 1000;
        const expectedEngineFlashAddMs = Math.min(0.5, Math.max(0, renderDtSec)) * 1000;
        const preClockMs = targetOutputFlashClockMs - expectedEngineFlashAddMs;
        sessionHost.previewFlashState.clockMs = preClockMs;
        sessionHost.previewFlashState.budgetClock.clockMs = preClockMs;
      }
      prevShowMs = showMs;

      const frameVideo = takeVisuals?.apply(showMs);
      // Alternate hosts can supply their own look and media transport.
      host.applyShowStateAtMs?.(showMs, renderDtSec);
      if (frameVideo?.video) {
        await seekLedVideoToFrame(frameVideo.video, frameVideo.clipMs, OFFLINE_LED_VIDEO_SEEK_TIMEOUT_MS, signal);
        takeVisuals!.markVideoTextureDirty(frameVideo.video);
        takeVisuals!.finishMediaFrame();
      } else if (frameVideo?.imageUrl) {
        await takeVisuals!.waitForImage(frameVideo.imageUrl, signal);
        takeVisuals!.finishMediaFrame();
      } else if (!takeVisuals) {
        const video = host.getLedVideoElement?.();
        if (video) {
          await seekLedVideoToFrame(video, showMs, OFFLINE_LED_VIDEO_SEEK_TIMEOUT_MS, signal);
          host.markLedVideoTextureDirty?.();
        }
      }
      const avVideos = host.getAvOfflineExportVideos?.(showMs / 1000);
      if (avVideos?.length) {
        for (const av of avVideos) {
          await seekLedVideoToFrame(av.video, av.targetSeconds * 1000, OFFLINE_LED_VIDEO_SEEK_TIMEOUT_MS, signal);
          av.texture.needsUpdate = true;
        }
      }

      if (readCameraPose && camBindings) {
        const pose = readCameraPose(showMs);
        if (pose.hasPose) {
          const frameFov = height > width
            ? Math.max(pose.fov, Math.min(75, pose.fov * 1.3))
            : pose.fov;
          applyEngineCameraShotPose(camBindings, {
            position: pose.position,
            target: pose.target,
            fov: frameFov,
            projection: 'perspective',
            viewMode: 'perspective',
            zoom: 1,
          });
        }
      }

      let frameAudio: AudioMetrics;
      if (audioSegments && audioSegments.length > 0) {
        while (segCursor + 1 < audioSegments.length && tick.nowMs >= audioSegments[segCursor + 1].mediaStartMs) {
          segCursor++;
        }
        const seg = audioSegments[segCursor];
        const segLocalMs = Math.max(0, tick.nowMs - seg.mediaStartMs);
        frameAudio = sampleOfflineFrameAudio(
          audioAnalyzer,
          seg.spec,
          segLocalMs,
          tick.dtSec,
          seg.startStep,
          seg.srcOffsetMs,
          silentAudio,
          preparedAudio.preScaledGain,
          tick.nowMs,
          seg.sourceDurationMs,
        );
      } else {
        frameAudio = sampleOfflineFrameAudio(
          audioAnalyzer,
          preparedAudio.resolvedAudioSpec ?? audioSpec,
          tick.nowMs,
          tick.dtSec,
          effectiveStartStep,
          preparedAudio.analysisOffsetMs,
          silentAudio,
          preparedAudio.preScaledGain,
          preparedAudio.pcmRebased ? tick.nowMs : undefined,
          preparedAudio.sourceDurationMs,
        );
      }

      if (ownShow && ownShowPick && frameAudio.demo) {
        const nextPreset = ownShowPick(frameAudio.demo, ownShow.rig, ownShow.reducedMotion);
        if (nextPreset !== ownShowLastPreset) {
          ownShowLastPreset = nextPreset;
          ownShow.setCameraPreset(nextPreset);
          if (height > width && nextPreset !== 'foh') {
            const cam = stillHost.camera as THREE.PerspectiveCamera;
            if (cam.isPerspectiveCamera) {
              cam.fov = Math.max(cam.fov, Math.min(75, cam.fov * 1.3));
              cam.updateProjectionMatrix();
            }
          }
        }
      }

      const curClock = frameAudio.musicClock;
      const bothNoClock = !prevMusicClock && !curClock;
      const bothValidClocks = Boolean(
        prevMusicClock &&
        curClock &&
        curClock.revision === prevMusicClock.revision &&
        curClock.beat >= prevMusicClock.beat &&
        (curClock.beat - prevMusicClock.beat) <= 1,
      );
      if (
        filmAcc &&
        filmSteps &&
        frameCount > 0 &&
        targetOutputFlashClockMs === null &&
        renderDtSec > 0 &&
        (bothNoClock || bothValidClocks)
      ) {
        const steps = filmSteps;
        const stepCount = steps.length;
        const weight = 1 / stepCount;
        let done = 0;
        filmAcc.begin();
        for (let s = 0; s < stepCount; s++) {
          const fraction = steps[s];
          const isLast = s === stepCount - 1;
          done = isLast ? 1 : done + fraction;
          const stepNowMs = tick.nowMs - (1 - done) * renderDtSec * 1000;
          const stepDtSec = fraction * renderDtSec;
          const audioForStep: AudioMetrics = {
            ...frameAudio,
            beat: s === 0 ? frameAudio.beat : false,
            ...(bothValidClocks && prevMusicClock && curClock
              ? {
                musicClock: {
                  ...curClock,
                  beat: isLast
                    ? curClock.beat
                    : prevMusicClock.beat + (curClock.beat - prevMusicClock.beat) * done,
                },
              }
              : {}),
          };
          const ok = offlineSession.renderFrame(stepNowMs, audioForStep, stepDtSec);
          if (!ok && stillHost.isContextLost()) {
            throw new Error('WebGL graphics context was lost during offline export.');
          }
          filmAcc.add(weight);
        }
        filmAcc.resolve();
      } else {
        offlineSession.renderFrame(tick.nowMs, frameAudio, renderDtSec);
      }
      prevMusicClock = curClock ? { ...curClock } : undefined;
      if (targetOutputFlashClockMs !== null) {
        sessionHost.previewFlashState.clockMs = targetOutputFlashClockMs;
        sessionHost.previewFlashState.budgetClock.clockMs = targetOutputFlashClockMs;
      }
      if (onPreEncodeFrame && preEncodePixels && gl) {
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, preEncodePixels);
        await onPreEncodeFrame({
          frameIndex: tick.frameIndex,
          nowMs: tick.nowMs,
          width,
          height,
          pixels: preEncodePixels,
        });
      }
      if (onAfterRenderFrame) await onAfterRenderFrame(tick);
      frameCount++;
    }

    // R4-M5 / R12-M8 / R14-M4: Silent exports & inactive/cleared spectacle runtimes never report a cached boom mix.
    const boomMixReport = pcmTrack && isSpectacleActive()
      ? ((spectacle() as { getBoomMixReport?(): OfflineExportResult['boomMixReport'] } | null)?.getBoomMixReport?.() ?? null)
      : null;
    return { frameCount, boomMixReport };
  } finally {
    // M1: outer finally guarantees `offlineSession.end()` ALWAYS executes even if viewport/post restore throws.
    if (filmAcc) {
      try { filmAcc.dispose(); } catch { /* ignore */ }
      filmAcc = null;
    }
    try {
      if (timeMapInstalled) {
        try { sessionHost.spectacle?.setTimeMapHook?.(null); } catch { /* ignore */ }
      }
      try { screenOverride = takeVisuals?.restore(); } catch { /* ignore */ }
      try { host.restoreShowStateAfterExport?.(); } catch { /* ignore */ }
      if (ownShow) {
        try { ownShow.setCameraPreset(ownShow.camera); } catch { /* ignore */ }
      }
      if (restoreCtx) {
        restoreExportViewportAndCamera(restoreCtx);
      }
    } finally {
      if (offlineSession?.active) {
        try { offlineSession.end(screenOverride); } catch { /* ignore */ }
      }
    }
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

  let containerForCancel: OfflineContainer = 'mp4';
  let mimeTypeForCancel = 'video/mp4';
  let widthForCancel = 0;
  let heightForCancel = 0;
  let videoCodecForCancel = '';
  let audioModeForCancel: OfflineCodecProbeResult['audioMode'] = 'none';
  let notices: string[] = [];
  let durationMs = 0;
  const startMs = options.startMs !== undefined && Number.isFinite(options.startMs) && options.startMs > 0
    ? Math.round(options.startMs)
    : 0;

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

    // 3. Prepare spectacle readiness BEFORE probing codecs & deciding audio channels (`R8-M6`/`R10-M2`/`R10-M4`/`R11-M3`).
    await host.prepareSpectacleReady?.();
    throwIfAborted(signal);
    const hasSpectacle = isSpectacleRuntimeActive(sessionHost.spectacle);

    // Probe WebCodecs via `isConfigSupported` (`EL10`, zero UA sniffing) using a single cue snapshot (`R12-M3`).
    const {
      getAudioSpec, rawAudioSpec, audioSpec, ltcCfg, audioLtc, tlCtx, ltcCues, useOfflineProgramLtc, wantAudio, codecAudio,
    } = resolveOfflineExportAudio(host, startMs, durationMs, options.includeAudio !== false, hasSpectacle);
    const codecCap = await probeOfflineExportCodecs({
      width: ledger.width,
      height: ledger.height,
      fpsPreset: options.fpsPreset,
      ...codecAudio,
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
      // Web in-memory Blob fallback strictly capped at <= 1080p pixel count and <= 10 min (`EL10`).
      if (codecCap.width * codecCap.height > 1920 * OFFLINE_WEB_BLOB_MAX_HEIGHT) {
        throw new Error(
          '4K offline export requires streaming disk output (StageForge Desktop or a browser supporting showSaveFilePicker). Choose 1080p or 720p for in-memory web export.',
        );
      }
      // Check the minimum viable output now, then reserve the actual audio format after calibration.
      const projectedBytes = projectOfflineOutputBytes(codecCap.videoBitrate, 0, durationMs);
      const allowedMs = maxWebBlobDurationMs(codecCap.videoBitrate, 0);
      if (durationMs > allowedMs || projectedBytes > OFFLINE_WEB_BLOB_MAX_BYTES) {
        const projectedMiB = Math.round(projectedBytes / (1024 * 1024));
        const limitMiB = Math.round(OFFLINE_WEB_BLOB_MAX_BYTES / (1024 * 1024));
        throw new Error(
          `In-memory web export is limited to about ${Math.max(1, Math.floor(allowedMs / 1000))} s at this resolution (projected ${projectedMiB} MiB exceeds the ${limitMiB} MiB limit). Choose a shorter duration or a lower resolution, or use StageForge Desktop or a file-picker browser for longer exports.`,
        );
      }
    }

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
        writtenBytes: sink?.getWrittenBytes() ?? 0,
        detail,
      });
    };

    let encoderFatalError: Error | null = null;
    const { renderer } = stillHost;
    const srcCanvas = renderer.domElement;
    const camBindings = host.getCameraBindings?.() ?? null;

    // 5. Prepare deterministic program audio (`E4a` `offlineAudio.ts`, `<= 256 MiB` PCM cap) via shared helper (`H2`).
    const preparedAudio = await prepareOfflineAudioAndLtc({
      host,
      getAudioSpec,
      tlCtx,
      rawAudioSpec,
      audioSpec,
      wantAudio,
      useOfflineProgramLtc,
      ltcCues,
      hasSpectacle,
      audioLtc,
      ltcCfg,
      durationMs,
      startMs,
      targetSampleRate: codecCap.audioSampleRate || OFFLINE_DEFAULT_SAMPLE_RATE,
      signal,
      notices,
      onStage: (detail) => emitProgress('preparing', 0, 0, detail),
    });
    const { pcmTrack, effectiveAudioOffsetMs } = preparedAudio;

    throwIfAborted(signal);

    // 6. Initialize vendored MIT muxer + WebCodecs VideoEncoder (& optional AudioEncoder).
    const audioChannels = pcmTrack ? Math.max(1, Math.min(2, pcmTrack.numberOfChannels)) : 2;
    const audioSampleRate = pcmTrack ? pcmTrack.sampleRate : codecCap.audioSampleRate;
    let activeAudioMode: OfflineCodecProbeResult['audioMode'] = pcmTrack ? codecCap.audioMode : 'none';
    let activeAudioCodec = codecCap.audioCodec;
    let activeAudioBitrate = codecCap.audioBitrate;
    let activeAudioNotice = pcmTrack && codecCap.audioMode === 'wav-sidecar'
      ? 'WebCodecs could not embed audio in this video format.'
      : pcmTrack ? codecCap.audioNotice : undefined;
    if (pcmTrack && (audioChannels !== codecAudio.numberOfChannels || audioSampleRate !== codecCap.audioSampleRate) && (activeAudioMode === 'aac' || activeAudioMode === 'opus')) {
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
        activeAudioNotice = activeAudioMode === 'wav-sidecar'
          ? 'WebCodecs could not embed audio in this video format.'
          : reprobed.audioNotice;
      } else {
        // Never retain an audio codec rejected for the stripped PCM channel count / sample rate;
        // keep the already-opened video container and fall back cleanly to a synchronized WAV sidecar.
        activeAudioMode = 'wav-sidecar';
        activeAudioCodec = null;
        audioModeForCancel = activeAudioMode;
        activeAudioNotice = `Muxed ${codecCap.audioMode.toUpperCase()} (${audioChannels} ch @ ${audioSampleRate} Hz) is unavailable for the prepared audio. The video has no embedded audio.`;
      }
    }
    const audioSr = pcmTrack?.sampleRate ?? audioSampleRate;
    const totalAudioSamples = pcmTrack ? Math.round((durationMs / 1000) * audioSr) : 0;
    let aacMediaStart: number | null = null;
    if (pcmTrack && activeAudioMode === 'aac') {
      emitProgress('preparing', 0, 0, 'Checking MP4 audio timing…');
      if (activeAudioCodec && totalAudioSamples > 0) {
        aacMediaStart = await calibrateAacPresentation({
          codec: activeAudioCodec, sampleRate: audioSampleRate, numberOfChannels: audioChannels, bitrate: activeAudioBitrate,
        }, signal);
      }
      throwIfAborted(signal);
      if (aacMediaStart === null) {
        activeAudioMode = 'wav-sidecar';
        activeAudioCodec = null;
        audioModeForCancel = activeAudioMode;
        activeAudioNotice = 'MP4 audio timing could not be verified. The video has no embedded audio.';
      }
    }
    if (activeAudioNotice) notices.push(activeAudioNotice);
    const useMuxedAudio = Boolean(pcmTrack && (activeAudioMode === 'aac' || activeAudioMode === 'opus'));
    const maxVideoBlobBytes = checkOfflineBlobBudget({
      sinkKind: sink?.kind ?? 'memory-blob',
      durationMs,
      videoBitrate: codecCap.videoBitrate,
      muxedAudioBitrate: useMuxedAudio ? activeAudioBitrate : 0,
      aacPaddingMs: aacMediaStart === null ? 0 : ((AAC_LEAD_SAMPLES + AAC_TAIL_SAMPLES + AAC_BLOCK_SAMPLES) * 1000) / audioSr,
      wavBytes: pcmTrack && activeAudioMode === 'wav-sidecar' && !desktopBridge
        ? resolveWavEncodeLayout(pcmTrack, durationMs, effectiveAudioOffsetMs).totalBytes : 0,
    });
    sink ??= createBoundedMemoryBlobSink(suggestedFileName, maxVideoBlobBytes);
    const activeSink = sink;

    let addVideoChunk: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
    let addAudioChunk: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void;
    let finalizeMuxer: () => void;

    if (codecCap.container === 'mp4') {
      if (activeSink.kind === 'memory-blob') {
        notices.push('Web fallback MP4 is not fast-start (index at the end of the file): download it fully before streaming or uploading it for progressive playback.');
      }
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
        fastStart: false,
        firstTimestampBehavior: 'strict',
        ...(aacMediaStart === null ? {} : {
          audioPresentation: { mediaStartSamples: aacMediaStart, durationSamples: totalAudioSamples },
        }),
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

    // 7 & 8. Execute the single shared offline pre-encode frame pump (`H2`/`M1`/`M2`/`M4`) feeding WebCodecs encoders.
    const keyframeIntervalFrames = Math.max(1, Math.round((fpsSpec.num / fpsSpec.den) * OFFLINE_KEYFRAME_INTERVAL_SEC));
    const sampleShift = Math.round((effectiveAudioOffsetMs / 1000) * audioSr);
    const audioLeadSamples = aacMediaStart === null ? 0 : AAC_LEAD_SAMPLES;
    const audioTailSamples = aacMediaStart === null ? 0 : AAC_TAIL_SAMPLES;
    const audioEncodeSamples = audioLeadSamples + totalAudioSamples + audioTailSamples;
    let nextAudioSample = 0;

    const encodeAudioUpToSample = async (targetSample: number) => {
      if (!audioEncoder || !pcmTrack) return;
      const limit = Math.min(audioEncodeSamples, targetSample);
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

        const count = Math.min(AAC_BLOCK_SAMPLES, audioEncodeSamples - nextAudioSample);
        const planar = new Float32Array(count * audioChannels);
        const programStart = nextAudioSample - audioLeadSamples;
        const srcStart = programStart + sampleShift;
        for (let c = 0; c < audioChannels; c++) {
          const srcCh = pcmTrack.channels[c] ?? pcmTrack.channels[0];
          const dstBase = c * count;
          const first = Math.max(0, -programStart, -srcStart);
          const last = Math.min(count, totalAudioSamples - programStart, srcCh.length - srcStart);
          if (last > first) {
            planar.set(srcCh.subarray(srcStart + first, srcStart + last), dstBase + first);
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

    let useFilmLook = Boolean(options.filmLook);
    if (useFilmLook) {
      const { filmLookFits } = await import('./motionBlurAccumulator');
      if (!filmLookFits(ledger.estimatedRtBytes, codecCap.width, codecCap.height)) {
        useFilmLook = false;
        notices.push('Film look is off: this size needs too much graphics memory.');
      }
    }

    const pumpResult = await executeOfflineFramePump({
      host,
      stillHost,
      sessionHost,
      camBindings,
      useShowCameraTrack: options.useShowCameraTrack,
      filmLook: useFilmLook,
      notices,
      width: codecCap.width,
      height: codecCap.height,
      ledger,
      clock,
      fpsSpec,
      startMs,
      audioSpec,
      preparedAudio,
      effectiveAudioOffsetMs,
      silentLabel: options.showTitle || 'Offline Export',
      spectacleReadyAlready: true,
      signal,
      onPreEncodeFrame: options.onPreEncodeFrame,
      onBeforeFrame: async () => {
        if (encoderFatalError) throw encoderFatalError;
        const sinkErr = activeSink.getFatalError();
        if (sinkErr) throw sinkErr;
        await waitForEncoderQueue(videoEncoder!, OFFLINE_VIDEO_MAX_QUEUE_SIZE, signal, () => encoderFatalError ?? activeSink.getFatalError());
        await activeSink.waitBackpressure(signal);
      },
      onAfterRenderFrame: async (tick) => {
        const frame = new VideoFrame(srcCanvas, {
          timestamp: tick.timestampUs,
          duration: tick.durationUs,
        });
        try {
          const keyFrame = tick.frameIndex === 0 || tick.frameIndex % keyframeIntervalFrames === 0;
          videoEncoder!.encode(frame, { keyFrame });
        } finally {
          frame.close();
        }
        if (audioEncoder && pcmTrack) {
          const targetSample = Math.ceil(((tick.timestampUs + tick.durationUs) / 1_000_000) * audioSr);
          await encodeAudioUpToSample(Math.min(totalAudioSamples, targetSample) + audioLeadSamples);
        }
        emitProgress('rendering', tick.frameIndex + 1, tick.nowMs);
        if (tick.frameIndex % 2 === 1) {
          await yieldMacrotask();
        }
      },
    });

    // 9. Encode remaining program audio and the AAC exit padding.
    if (audioEncoder && pcmTrack && nextAudioSample < audioEncodeSamples) {
      emitProgress('encoding-audio', totalFrames, durationMs, 'Finishing audio track…');
      await encodeAudioUpToSample(audioEncodeSamples);
    }

    // 10. Flush encoders, finalize muxer, flush disk stream (fsync + atomic rename).
    emitProgress('finalizing', totalFrames, durationMs, 'Finalizing container…');
    throwIfAborted(signal);
    const finalizeTimeoutMs = Math.max(1, options.finalizeTimeoutMs ?? 60_000);
    // Each flush is abortable and bounded; a stuck encoder is closed by the `finally` below.
    await raceAbortOrTimeout(videoEncoder.flush(), signal, finalizeTimeoutMs, 'The video encoder flush');
    if (audioEncoder) await raceAbortOrTimeout(audioEncoder.flush(), signal, finalizeTimeoutMs, 'The audio encoder flush');
    if (encoderFatalError) throw encoderFatalError;
    throwIfAborted(signal);

    finalizeMuxer();
    // Let queued disk writes land (abortable), then recheck cancel before the point of no return.
    await activeSink.drain(signal, finalizeTimeoutMs);
    throwIfAborted(signal);
    // Committing: Cancel is refused from here until the file is renamed into place.
    emitProgress('committing', totalFrames, durationMs, 'Saving file…');
    const finalSink = await activeSink.finalize(codecCap.mimeType);
    finalizedOk = true;

    if (finalSink.blob && !options.skipAutoDownload) {
      triggerBlobDownload(finalSink.blob, activeSink.displayName);
    }

    // Optional WAV sidecar when WebCodecs audio encoder was unavailable (`EL10`, `M4`, `R4-M4` streaming <= 4 MiB peak).
    let wavSidecarBlob: Blob | undefined;
    let wavSidecarDisplayName: string | undefined;
    if (activeAudioMode === 'wav-sidecar' && pcmTrack) {
      const suggestedWavName = activeSink.displayName.replace(/\.(mp4|webm)$/i, '') + '.wav';
      if (desktopBridge) {
        const testWavPath = options.desktopTestTargetPath
          ? options.desktopTestTargetPath.replace(/\.(mp4|webm)$/i, '.wav')
          : undefined;
        try {
          const wavRes = await streamPcmWavSidecarViaDesktopStream(
            desktopBridge,
            pcmTrack,
            durationMs,
            effectiveAudioOffsetMs,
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
        wavSidecarBlob = createChunkedWavBlob(pcmTrack, durationMs, effectiveAudioOffsetMs);
        wavSidecarDisplayName = suggestedWavName;
        if (!options.skipAutoDownload) {
          triggerBlobDownload(wavSidecarBlob, wavSidecarDisplayName);
        }
      }
    }

    const boomMixReport = pumpResult.boomMixReport;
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
      boomMixReport,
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
  }
}

export interface OfflineQualificationOptions {
  readonly durationMs: number;
  readonly fpsPreset: OfflineFpsPresetId;
  readonly width: number;
  readonly height: number;
  readonly startMs?: number;
  readonly resolutionPreset?: OfflineResolutionPreset;
  /** Default `true` so qualification exercises the exact production audio + boom-mix + analyzer loop (`H2`). */
  readonly includeAudio?: boolean;
  readonly useShowCameraTrack?: boolean;
  readonly filmLook?: boolean;
  readonly signal?: AbortSignal;
  readonly onPreEncodeFrame: OfflinePreEncodeFrameHook;
}

/**
 * Execute the EXACT production pre-encode offline frame loop (`H2`: resolution ledger + audio PCM/DemoScore +
 * LTC channel map + boom mix + OfflineClock + prepareSpectacleReady + beginOfflineRenderSession + prewarmGovernor +
 * applyShowStateAtMs + LED video seek + v23 camera track + per-frame OfflineAudioAnalyzer + full-scene
 * renderOfflineFrame + synchronous pre-encode RGBA readback) without running VideoEncoder/muxer.
 * Lives in the lazy offlineExport chunk (`0 B` in startup closures).
 */
export async function qualifyOfflineFrameSequence(
  host: OfflineExportHost,
  options: OfflineQualificationOptions,
): Promise<{
  readonly frameCount: number;
  readonly width: number;
  readonly height: number;
  readonly audioKind: OfflineAudioSourceSpec['kind'];
  readonly boomMixReport: OfflineExportResult['boomMixReport'];
  readonly notices: readonly string[];
}> {
  const durationMs = Math.round(options.durationMs);
  if (!Number.isFinite(durationMs) || durationMs < OFFLINE_MIN_DURATION_MS || durationMs > OFFLINE_MAX_DURATION_MS) {
    throw new Error(`Invalid qualification duration: ${durationMs} ms.`);
  }
  const fpsSpec = OFFLINE_FPS_PRESETS[options.fpsPreset];
  if (!fpsSpec) throw new Error(`Unsupported fpsPreset: ${String(options.fpsPreset)}.`);
  const startMs = options.startMs !== undefined && Number.isFinite(options.startMs) && options.startMs > 0
    ? Math.round(options.startMs)
    : 0;

  const liveBlock = host.getLiveInputBlockingReason();
  if (liveBlock) throw new Error(liveBlock);

  const stillHost = host.getStillHost();
  const sessionHost = host.getOfflineSessionHost();
  if (!stillHost || !sessionHost) throw new Error('Stage viewport is not ready for offline qualification.');
  if (stillHost.isContextLost()) throw new Error('WebGL context is lost.');

  const width = Math.max(16, Math.round(options.width));
  const height = Math.max(16, Math.round(options.height));
  // R4-M11: Validate the ACTUAL caller-supplied `width x height` against GPU limits & 256 MiB RT ledger.
  const ledger = evaluateOfflineDimensionsLedger(stillHost, width, height, `${width}x${height}`);
  if (!ledger.allowed) {
    throw new Error(ledger.reason ?? `Cannot qualify ${width}x${height} on this GPU.`);
  }

  // R8-M6 / R10-M2 / R11-M3: Await lazy spectacle readiness BEFORE evaluating `wantAudio` and `hasSpectacle`!
  await host.prepareSpectacleReady?.();
  throwIfAborted(options.signal);
  const hasSpectacle = isSpectacleRuntimeActive(sessionHost.spectacle);

  const getAudioSpec = createAudioSpecResolver(host);
  const rawAudioSpec = getAudioSpec(startMs);
  const includeAudio = options.includeAudio !== false;
  const audioSpec = includeAudio ? rawAudioSpec : { kind: 'none' as const };
  const ltcCfg = host.getOfflineLtc?.();
  const audioLtc = ltcCfg?.config;
  const tlCtx = listMidWindowAudioTransitions(host, startMs, durationMs);
  const { musicTransitions, hasPlayingLaterCue, hasPreCutMusicChange } = tlCtx;
  const ltcCues = listOfflineProgramLtcCues(getAudioSpec, rawAudioSpec, audioLtc, startMs, durationMs, musicTransitions);
  const useOfflineProgramLtc = ltcCues.length > 0;
  const wantAudio = includeAudio && (audioSpec.kind !== 'none' || hasPlayingLaterCue || (hasSpectacle && hasPreCutMusicChange) || hasSpectacle);
  const notices: string[] = [];

  const preparedAudio = await prepareOfflineAudioAndLtc({
    host,
    getAudioSpec,
    tlCtx,
    rawAudioSpec,
    audioSpec,
    wantAudio,
    useOfflineProgramLtc,
    ltcCues,
    hasSpectacle,
    audioLtc,
    ltcCfg,
    durationMs,
    startMs,
    targetSampleRate: rawAudioSpec.kind === 'pcm'
      ? rawAudioSpec.track.sampleRate
      : (ltcCues[0]?.spec.kind === 'pcm' ? ltcCues[0].spec.track.sampleRate : OFFLINE_DEFAULT_SAMPLE_RATE),
    signal: options.signal,
    notices,
  });
  const camBindings = host.getCameraBindings?.() ?? null;
  const { effectiveAudioOffsetMs, effectiveAudioKind } = preparedAudio;
  const clock = new OfflineClock(durationMs, fpsSpec);
  let useFilmLook = Boolean(options.filmLook);
  if (useFilmLook) {
    const { filmLookFits } = await import('./motionBlurAccumulator');
    if (!filmLookFits(ledger.estimatedRtBytes, width, height)) {
      useFilmLook = false;
      notices.push('Film look is off: this size needs too much graphics memory.');
    }
  }
  const pumpResult = await executeOfflineFramePump({
    host,
    stillHost,
    sessionHost,
    camBindings,
    useShowCameraTrack: options.useShowCameraTrack,
    filmLook: useFilmLook,
    notices,
    width,
    height,
    ledger,
    clock,
    fpsSpec,
    startMs,
    audioSpec,
    preparedAudio,
    effectiveAudioOffsetMs,
    silentLabel: 'Offline Qualification',
    spectacleReadyAlready: true,
    signal: options.signal,
    onPreEncodeFrame: options.onPreEncodeFrame,
  });
  return {
    frameCount: pumpResult.frameCount,
    width,
    height,
    audioKind: effectiveAudioKind,
    boomMixReport: pumpResult.boomMixReport,
    notices,
  };
}
