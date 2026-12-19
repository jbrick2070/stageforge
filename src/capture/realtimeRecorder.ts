import {
  extensionForVideoMime,
  type RecordingCapabilityResult,
} from './recordingCapabilities';

/** Hard DL12 Real-Time Recording caps. */
export const MAX_VIDEO_WIDTH = 1920;
export const MAX_VIDEO_HEIGHT = 1080;
export const TARGET_VIDEO_FPS = 30;
export const MAX_RECORDING_DURATION_MS = 120_000;
export const MAX_RECORDING_BYTES = 256 * 1024 * 1024;
export const DEFAULT_VIDEO_BITS_PER_SECOND = 6_000_000;

export type RecordingStopReason = 'user' | 'cancel' | 'max-duration' | 'max-bytes' | 'error';

export interface RealtimeRecordingProgress {
  readonly elapsedMs: number;
  readonly encodedBytes: number;
  readonly width: number;
  readonly height: number;
  readonly hasAudio: boolean;
}

export interface RealtimeRecordingResult {
  readonly cancelled: boolean;
  readonly reason: RecordingStopReason;
  readonly blob: Blob | null;
  readonly mimeType: string;
  readonly extension: string;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  readonly byteLength: number;
  readonly hasAudio: boolean;
  /** Human-readable failure detail when `reason` is `error` (for example the size limit). */
  readonly error?: string;
}

export interface RealtimeRecorderHost {
  readonly getSourceCanvas: () => HTMLCanvasElement | null;
  readonly setFrameObserver: (observer: ((canvas: HTMLCanvasElement) => void) | null) => void;
  readonly acquireProgramAudioStream: () => { readonly stream: MediaStream; readonly release: () => void } | null;
  readonly redrawOnce?: () => void;
  readonly getCaptureBlockedReason?: () => string | null;
  readonly getLinkedHighlight?: () => { visible: boolean } | null;
}

/**
 * Clamp recording dimensions strictly into `<= 1920x1080`, preserving aspect ratio and
 * rounding down to even integers (`>= 2`) required by H.264 / VP8 macroblock encoders.
 */
export function computeBoundedRecordingDimensions(
  sourceWidth: number,
  sourceHeight: number,
): { readonly width: number; readonly height: number } {
  const safeW = Number.isFinite(sourceWidth) && sourceWidth > 1 ? sourceWidth : 1280;
  const safeH = Number.isFinite(sourceHeight) && sourceHeight > 1 ? sourceHeight : 720;
  const scale = Math.min(1, MAX_VIDEO_WIDTH / safeW, MAX_VIDEO_HEIGHT / safeH);
  const rawW = Math.max(2, Math.floor(safeW * scale));
  const rawH = Math.max(2, Math.floor(safeH * scale));
  return {
    width: Math.max(2, rawW - (rawW % 2)),
    height: Math.max(2, rawH - (rawH % 2)),
  };
}

export interface ActiveRealtimeRecorder {
  readonly width: number;
  readonly height: number;
  readonly mimeType: string;
  readonly extension: string;
  readonly hasAudio: boolean;
  readonly finished: Promise<RealtimeRecordingResult>;
  stop: () => void;
  cancel: () => void;
}

function candidateMimeTypesForStream(
  capability: RecordingCapabilityResult,
  hasAudio: boolean,
): readonly (string | null)[] {
  if (capability.tier === 'browser-default') return [null];
  const list: (string | null)[] = [];
  const add = (m: string | null) => {
    if (m === null || (m.length > 0 && !list.includes(m))) list.push(m);
  };
  if (capability.tier === 'mp4-h264') {
    if (hasAudio) {
      add(capability.mimeType);
      add('video/mp4;codecs=avc1.42E01E,mp4a.40.2');
      add('video/mp4');
    } else {
      add(capability.mimeType);
      add('video/mp4;codecs=avc1.42E01E');
      add('video/mp4');
    }
    add(null);
    return list;
  }
  if (capability.tier === 'webm-vp8') {
    if (hasAudio) {
      add('video/webm;codecs=vp8,opus');
      add(capability.mimeType);
      add('video/webm');
    } else {
      add(capability.mimeType);
      add('video/webm;codecs=vp8');
      add('video/webm');
    }
    add(null);
    return list;
  }
  add(capability.mimeType || null);
  add(null);
  return list;
}

function createAndStartMediaRecorderWithFallback(
  videoStream: MediaStream,
  audioTracks: MediaStreamTrack[],
  capability: RecordingCapabilityResult,
  wireHandlers: (recorder: MediaRecorder) => void,
): { readonly recorder: MediaRecorder; readonly hasAudio: boolean } {
  const tryStream = (stream: MediaStream, hasAudio: boolean): MediaRecorder | null => {
    for (const mime of candidateMimeTypesForStream(capability, hasAudio)) {
      if (mime && typeof MediaRecorder.isTypeSupported === 'function' && !MediaRecorder.isTypeSupported(mime)) {
        continue;
      }
      let rec: MediaRecorder | null = null;
      try {
        const recOptions: MediaRecorderOptions = {
          videoBitsPerSecond: DEFAULT_VIDEO_BITS_PER_SECOND,
        };
        if (mime) recOptions.mimeType = mime;
        rec = new MediaRecorder(stream, recOptions);
        wireHandlers(rec);
        rec.start(500);
        return rec;
      } catch {
        if (rec) {
          rec.ondataavailable = null;
          rec.onerror = null;
          rec.onstop = null;
          try { if (rec.state !== 'inactive') rec.stop(); } catch { /* ignore */ }
        }
      }
    }
    return null;
  };

  if (audioTracks.length > 0) {
    const combined = new MediaStream([...videoStream.getVideoTracks(), ...audioTracks]);
    const rec = tryStream(combined, true);
    if (rec) return { recorder: rec, hasAudio: true };
  }
  const videoOnlyRec = tryStream(videoStream, false);
  if (videoOnlyRec) return { recorder: videoOnlyRec, hasAudio: false };
  throw new Error('Failed to initialize MediaRecorder for this stream.');
}

/**
 * DL10-DL12: Honest Real-Time Recording of the live StageForge canvas + program audio mix only
 * (never captures microphone or system audio). Enforces max 1080p, 30 fps, 2 min, and 256 MiB caps
 * and cleans up every observer, audio tap, stream track, and timer unconditionally in `finally`.
 */
export function startRealtimeRecording(
  host: RealtimeRecorderHost,
  capability: RecordingCapabilityResult,
  options?: {
    readonly onProgress?: (progress: RealtimeRecordingProgress) => void;
    readonly maxDurationMs?: number;
    readonly maxBytes?: number;
  },
): ActiveRealtimeRecorder {
  if (!capability.available) {
    throw new Error(capability.reason ?? 'Real-Time Recording is unavailable in this runtime.');
  }
  const blocked = host.getCaptureBlockedReason?.();
  if (blocked) {
    throw new Error(blocked);
  }
  const srcCanvas = host.getSourceCanvas();
  if (!srcCanvas || srcCanvas.width <= 0 || srcCanvas.height <= 0) {
    throw new Error('Stage viewport is not ready for recording.');
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is unavailable in this runtime.');
  }

  const maxDurationMs = Math.min(MAX_RECORDING_DURATION_MS, Math.max(1000, options?.maxDurationMs ?? MAX_RECORDING_DURATION_MS));
  const maxBytes = Math.min(MAX_RECORDING_BYTES, Math.max(65_536, options?.maxBytes ?? MAX_RECORDING_BYTES));
  // Trigger clean stop at 95% of maxBytes so the final container trailer/flush chunk stays intact (L2).
  const softStopBytes = Math.floor(maxBytes * 0.95);
  const { width, height } = computeBoundedRecordingDimensions(srcCanvas.width, srcCanvas.height);

  const recCanvas = document.createElement('canvas');
  recCanvas.width = width;
  recCanvas.height = height;
  const ctx = recCanvas.getContext('2d');
  if (!ctx || typeof recCanvas.captureStream !== 'function') {
    throw new Error('Could not initialize bounded recording canvas.');
  }

  // Hide linked selection wireframe during recording (including newly selected highlights) for parity with PNG stills.
  const suppressedHighlights = new Map<{ visible: boolean }, boolean>();
  const suppressCurrentHighlight = () => {
    const h = host.getLinkedHighlight?.() ?? null;
    if (h && !suppressedHighlights.has(h)) {
      suppressedHighlights.set(h, h.visible);
    }
    if (h && h.visible) h.visible = false;
  };
  const restoreSuppressedHighlights = () => {
    for (const [h, wasVisible] of suppressedHighlights) {
      h.visible = wasVisible;
    }
    suppressedHighlights.clear();
  };
  suppressCurrentHighlight();

  // Aspect-preserving contain draw prevents stretching if the viewport resizes mid-recording (L6).
  const drawFrame = (source: HTMLCanvasElement) => {
    if (source.width <= 0 || source.height <= 0) return;
    const srcAspect = source.width / source.height;
    const dstAspect = width / height;
    if (Math.abs(srcAspect - dstAspect) < 0.01) {
      ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, width, height);
      return;
    }
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    let drawW = width;
    let drawH = height;
    if (srcAspect > dstAspect) {
      drawH = Math.round(width / srcAspect);
    } else {
      drawW = Math.round(height * srcAspect);
    }
    const dx = Math.floor((width - drawW) / 2);
    const dy = Math.floor((height - drawH) / 2);
    ctx.drawImage(source, 0, 0, source.width, source.height, dx, dy, drawW, drawH);
  };

  // Seed frame 0 synchronously before starting the stream so MediaRecorder never opens on an empty frame.
  try {
    host.redrawOnce?.();
    drawFrame(srcCanvas);
  } catch {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
  }

  const videoStream = recCanvas.captureStream(TARGET_VIDEO_FPS);
  let programAudio = host.acquireProgramAudioStream();
  const audioTracks = programAudio?.stream.getAudioTracks() ?? [];

  const startedAt = performance.now();
  let lastDrawMs = 0;
  const minFrameIntervalMs = 1000 / (TARGET_VIDEO_FPS + 2);
  let encodedBytes = 0;
  let stopReason: RecordingStopReason = 'user';
  let stopping = false;
  let cleanedUp = false;
  let failureMessage: string | null = null;
  const chunks: Blob[] = [];
  let actualMime = capability.mimeType || 'video/webm';
  let hasAudio = false;
  let recorder!: MediaRecorder;

  let progressTimer: ReturnType<typeof setInterval> | null = null;
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let settleFinished: ((result: RealtimeRecordingResult) => void) | null = null;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    host.setFrameObserver(null);
    restoreSuppressedHighlights();
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    if (stopWatchdogTimer) {
      clearTimeout(stopWatchdogTimer);
      stopWatchdogTimer = null;
    }
    for (const track of videoStream.getTracks()) {
      try { track.stop(); } catch { /* ignore */ }
    }
    programAudio?.release();
  };

  const triggerStop = (reason: RecordingStopReason) => {
    if (stopping) return;
    stopping = true;
    stopReason = reason;
    // Watchdog guarantees `finished` settles and interlock releases even if a broken encoder never fires `onstop` (L3).
    stopWatchdogTimer = setTimeout(() => {
      settleFinished?.({
        cancelled: true,
        reason: reason === 'cancel' ? 'cancel' : 'error',
        blob: null,
        mimeType: actualMime,
        extension: extensionForVideoMime(actualMime),
        width,
        height,
        durationMs: Math.max(0, performance.now() - startedAt),
        byteLength: 0,
        hasAudio,
      });
    }, 5_000);
    try {
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      } else {
        const failed = failureMessage !== null;
        settleFinished?.({
          cancelled: reason === 'cancel' || failed,
          reason,
          ...(failed ? { error: failureMessage as string } : {}),
          blob: reason === 'cancel' || failed || chunks.length === 0 ? null : new Blob(chunks, { type: actualMime }),
          mimeType: actualMime,
          extension: extensionForVideoMime(actualMime),
          width,
          height,
          durationMs: Math.max(0, performance.now() - startedAt),
          byteLength: reason === 'cancel' || failureMessage ? 0 : encodedBytes,
          hasAudio,
        });
      }
    } catch {
      settleFinished?.({
        cancelled: true,
        reason: reason === 'cancel' ? 'cancel' : 'error',
        blob: null,
        mimeType: actualMime,
        extension: extensionForVideoMime(actualMime),
        width,
        height,
        durationMs: Math.max(0, performance.now() - startedAt),
        byteLength: 0,
        hasAudio,
      });
    }
  };

  let onDataHandler!: (ev: BlobEvent) => void;
  let onErrorHandler!: () => void;
  let onStopHandler!: () => void;

  const finished = new Promise<RealtimeRecordingResult>((resolve) => {
    let settled = false;
    const settle = (result: RealtimeRecordingResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    settleFinished = settle;

    onDataHandler = (ev) => {
      if (!ev.data || ev.data.size <= 0) return;
      if (ev.data.type) actualMime = ev.data.type;
      if (stopReason === 'cancel' || failureMessage) return;
      // Every chunk, including the final flush after stop(), must fit the hard cap. A chunk that does
      // not fit would leave a truncated container, so fail once and discard the partial recording.
      if (encodedBytes + ev.data.size > maxBytes) {
        failureMessage = `Recording exceeded the ${Math.round(maxBytes / (1024 * 1024))} MiB size limit and was discarded.`;
        chunks.length = 0;
        encodedBytes = 0;
        triggerStop('error');
        return;
      }
      chunks.push(ev.data);
      encodedBytes += ev.data.size;
      if (!stopping && encodedBytes >= softStopBytes) {
        triggerStop('max-bytes');
      }
      options?.onProgress?.({
        elapsedMs: Math.max(0, performance.now() - startedAt),
        encodedBytes,
        width,
        height,
        hasAudio,
      });
    };

    onErrorHandler = () => {
      stopReason = 'error';
      settle({
        cancelled: true,
        reason: 'error',
        blob: null,
        mimeType: actualMime,
        extension: extensionForVideoMime(actualMime),
        width,
        height,
        durationMs: Math.max(0, performance.now() - startedAt),
        byteLength: 0,
        hasAudio,
      });
    };

    onStopHandler = () => {
      const durationMs = Math.max(0, performance.now() - startedAt);
      if (stopReason === 'cancel') {
        settle({
          cancelled: true,
          reason: 'cancel',
          blob: null,
          mimeType: actualMime,
          extension: extensionForVideoMime(actualMime),
          width,
          height,
          durationMs,
          byteLength: 0,
          hasAudio,
        });
        return;
      }
      if (failureMessage) {
        settle({
          cancelled: true,
          reason: 'error',
          blob: null,
          mimeType: actualMime,
          extension: extensionForVideoMime(actualMime),
          width,
          height,
          durationMs,
          byteLength: 0,
          hasAudio,
          error: failureMessage,
        });
        return;
      }
      const chunkMime = chunks.find((c) => c.type)?.type ?? '';
      const finalMime = chunkMime || recorder.mimeType || actualMime;
      const blob = new Blob(chunks, { type: finalMime });
      settle({
        cancelled: false,
        reason: stopReason,
        blob,
        mimeType: finalMime,
        extension: extensionForVideoMime(finalMime),
        width,
        height,
        durationMs,
        byteLength: blob.size,
        hasAudio,
      });
    };
  });

  // Construct AND start MediaRecorder inside fallback loop so audio+video start() errors retry video-only cleanly (Round 2 L4).
  try {
    const initialized = createAndStartMediaRecorderWithFallback(
      videoStream,
      audioTracks,
      capability,
      (rec) => {
        rec.ondataavailable = onDataHandler;
        rec.onerror = onErrorHandler;
        rec.onstop = onStopHandler;
      },
    );
    recorder = initialized.recorder;
    hasAudio = initialized.hasAudio;
    actualMime = recorder.mimeType || actualMime;
    if (!hasAudio && programAudio) {
      programAudio.release();
      programAudio = null;
    }
  } catch (err) {
    cleanup();
    throw err instanceof Error ? err : new Error('Failed to start MediaRecorder.');
  }

  // Sync rendered WebGL frames directly into the bounded 2D canvas without needing preserveDrawingBuffer.
  host.setFrameObserver((canvas) => {
    if (stopping || cleanedUp) return;
    suppressCurrentHighlight();
    const now = performance.now();
    if (now - lastDrawMs < minFrameIntervalMs) return;
    lastDrawMs = now;
    try {
      drawFrame(canvas);
    } catch {
      // Ignore transient frame copy errors during context teardown.
    }
  });

  progressTimer = setInterval(() => {
    if (stopping || cleanedUp) return;
    const elapsedMs = Math.max(0, performance.now() - startedAt);
    options?.onProgress?.({ elapsedMs, encodedBytes, width, height, hasAudio });
    if (elapsedMs >= maxDurationMs) {
      triggerStop('max-duration');
    }
  }, 250);

  maxDurationTimer = setTimeout(() => triggerStop('max-duration'), maxDurationMs);

  return {
    width,
    height,
    mimeType: actualMime,
    extension: extensionForVideoMime(actualMime),
    hasAudio,
    finished,
    stop: () => triggerStop('user'),
    cancel: () => triggerStop('cancel'),
  };
}
