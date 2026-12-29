/**
 * Wave D4 (DL10-DL11): Real-Time Recording capability probing.
 * Identical capability-first probe order across Electron, Chrome, Safari 18.4+, and Firefox —
 * NEVER sniffs browser names or User-Agent strings.
 *
 * Probe priority order:
 *  1. H.264/AAC MP4 (only if `isTypeSupported` + short real encode + real playback decode check succeed)
 *  2. VP8/Opus WebM (only if `isTypeSupported` + short real encode succeed)
 *  3. Browser-selected MediaRecorder default after short real encode probe, deriving extension
 *     from the actual resulting MIME/container
 *  4. Unavailable -> PNG stills remain fully usable
 */

export type RecordingFormatTier = 'mp4-h264' | 'webm-vp8' | 'browser-default' | 'unavailable';

export interface RecordingCapabilityResult {
  readonly available: boolean;
  readonly tier: RecordingFormatTier;
  readonly mimeType: string;
  readonly extension: string;
  readonly label: string;
  readonly reason?: string;
}

export const MP4_H264_CANDIDATES: readonly string[] = Object.freeze([
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
]);

export const WEBM_VP8_CANDIDATES: readonly string[] = Object.freeze([
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp8',
  'video/webm',
]);

export function extensionForVideoMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase().split(';')[0].trim();
  if (normalized === 'video/mp4' || normalized === 'application/mp4') return 'mp4';
  if (normalized === 'video/webm') return 'webm';
  if (normalized === 'video/x-matroska') return 'mkv';
  if (normalized === 'video/ogg') return 'ogv';
  if (normalized === 'video/quicktime') return 'mov';
  return 'webm';
}

function parseCodecsParam(mimeType: string): string {
  const m = /codecs\s*=\s*["']?([^;"']+)/i.exec(mimeType);
  return m ? m[1].toLowerCase() : '';
}

/**
 * Honest format label derived strictly from the actually verified MIME/codecs string.
 * Never claims H.264/AAC or VP8/Opus unless those codecs were explicitly confirmed.
 */
export function formatLabelForRecording(
  tier: RecordingFormatTier,
  mimeType: string,
  probedWithAudio = true,
): string {
  const codecs = parseCodecsParam(mimeType);
  if (tier === 'mp4-h264') {
    const hasAvc = /\bavc1|\bh264/.test(codecs);
    const hasAac = /\bmp4a/.test(codecs);
    if (hasAvc && hasAac && probedWithAudio) return 'H.264 / AAC MP4';
    if (hasAvc) return 'H.264 MP4';
    return 'MP4 (browser-selected codecs)';
  }
  if (tier === 'webm-vp8') {
    const hasVp8 = /\bvp8\b/.test(codecs);
    const hasOpus = /\bopus\b/.test(codecs);
    if (hasVp8 && hasOpus && probedWithAudio) return 'VP8 / Opus WebM';
    if (hasVp8) return 'VP8 WebM';
    return 'WebM (browser-selected codecs)';
  }
  if (tier === 'browser-default') {
    const ext = extensionForVideoMime(mimeType).toUpperCase();
    return mimeType ? `Browser default (${ext})` : 'Browser default video';
  }
  return 'Unavailable';
}

export interface RealEncodeProbeOutcome {
  readonly ok: boolean;
  readonly actualMimeType: string;
  readonly bytes: number;
  readonly probedWithAudio?: boolean;
  readonly decodedOk?: boolean;
}

export interface RecordingProbeEnvironment {
  readonly hasMediaRecorder: boolean;
  readonly hasCaptureStream: boolean;
  readonly isTypeSupported: (mimeType: string) => boolean;
  readonly canPlayType: (mimeType: string) => boolean;
  readonly runEncodeProbe: (mimeType: string | null) => Promise<RealEncodeProbeOutcome>;
}

async function verifyBlobDecodesInVideo(blob: Blob): Promise<boolean> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return true;
  }
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'metadata';
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        video.onloadedmetadata = null;
        video.onerror = null;
        resolve(ok);
      };
      video.onloadedmetadata = () => finish(video.videoWidth > 0 && video.videoHeight > 0);
      video.onerror = () => finish(false);
      timer = setTimeout(() => finish(false), 1000);
      video.src = url;
    });
  } finally {
    if (timer) clearTimeout(timer);
    video.removeAttribute('src');
    try { video.load(); } catch { /* ignore */ }
    URL.revokeObjectURL(url);
  }
}

async function createSilentProbeAudioTrack(): Promise<{
  readonly track: MediaStreamTrack;
  readonly cleanup: () => void;
} | null> {
  const Ctor = typeof AudioContext !== 'undefined'
    ? AudioContext
    : (typeof window !== 'undefined'
      ? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined);
  if (!Ctor) return null;
  let ctx: AudioContext | null = null;
  try {
    ctx = new Ctor();
    if (ctx.state === 'suspended') {
      await Promise.race([
        ctx.resume().catch(() => {}),
        new Promise<void>((r) => setTimeout(r, 80)),
      ]);
    }
    if (ctx.state !== 'running' || typeof ctx.createMediaStreamDestination !== 'function') {
      void ctx.close().catch(() => {});
      return null;
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(gain);
    gain.connect(dest);
    osc.start();
    const track = dest.stream.getAudioTracks()[0];
    if (!track) {
      osc.stop();
      void ctx.close().catch(() => {});
      return null;
    }
    return {
      track,
      cleanup: () => {
        try { osc.stop(); } catch { /* ignore */ }
        try { osc.disconnect(); } catch { /* ignore */ }
        try { gain.disconnect(); } catch { /* ignore */ }
        for (const t of dest.stream.getTracks()) {
          try { t.stop(); } catch { /* ignore */ }
        }
        void ctx?.close().catch(() => {});
      },
    };
  } catch {
    void ctx?.close().catch(() => {});
    return null;
  }
}

async function runBrowserShortEncodeProbe(mimeType: string | null): Promise<RealEncodeProbeOutcome> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    return { ok: false, actualMimeType: '', bytes: 0 };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    return { ok: false, actualMimeType: '', bytes: 0 };
  }
  ctx.fillStyle = '#142030';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(16, 16, 32, 32);

  let videoStream: MediaStream | null = null;
  let silentAudio: { readonly track: MediaStreamTrack; readonly cleanup: () => void } | null = null;
  let recorder: MediaRecorder | null = null;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  let hardFailTimer: ReturnType<typeof setTimeout> | null = null;
  let paintTimer: ReturnType<typeof setTimeout> | null = null;
  let paintInterval: ReturnType<typeof setInterval> | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  let totalBytes = 0;
  let stopScheduled = false;
  let minPaintDone = false;
  let paintFlip = false;

  const paintFrame = () => {
    paintFlip = !paintFlip;
    ctx.fillStyle = paintFlip ? '#f472b6' : '#38bdf8';
    ctx.fillRect(20, 20, 24, 24);
    try {
      const vt = videoStream?.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
      vt?.requestFrame?.();
    } catch { /* ignore */ }
  };

  const scheduleStop = (delayMs: number) => {
    if (stopScheduled) return;
    stopScheduled = true;
    if (paintInterval) {
      clearInterval(paintInterval);
      paintInterval = null;
    }
    stopTimer = setTimeout(() => {
      try {
        if (recorder && recorder.state !== 'inactive') {
          recorder.requestData();
          recorder.stop();
        }
      } catch {
        // Handled by safety/hardFail timers or onerror.
      }
    }, delayMs);
  };

  try {
    videoStream = canvas.captureStream(10);
    const wantsAudio = mimeType === null || /mp4a|opus/i.test(mimeType) || !/codecs=/i.test(mimeType);
    if (wantsAudio) {
      silentAudio = await createSilentProbeAudioTrack();
    }
    const stream = silentAudio
      ? new MediaStream([...videoStream.getVideoTracks(), silentAudio.track])
      : videoStream;
    const probedWithAudio = Boolean(silentAudio);

    const options: MediaRecorderOptions = mimeType ? { mimeType } : {};
    recorder = new MediaRecorder(stream, options);
    const chunks: Blob[] = [];
    let resolvedMime = recorder.mimeType || mimeType || '';

    const stopped = new Promise<{
      readonly ok: boolean;
      readonly actualMimeType: string;
      readonly bytes: number;
      readonly blob: Blob | null;
    }>((resolve) => {
      let settled = false;
      const done = (outcome: { ok: boolean; actualMimeType: string; bytes: number; blob: Blob | null }) => {
        if (settled) return;
        settled = true;
        if (paintInterval) {
          clearInterval(paintInterval);
          paintInterval = null;
        }
        resolve(outcome);
      };
      recorder!.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
          totalBytes += ev.data.size;
          if (ev.data.type) resolvedMime = ev.data.type;
          // Wait past header/init-only or tiny audio slices before stopping early.
          if (minPaintDone && (totalBytes >= 2048 || (totalBytes >= 1024 && chunks.length >= 2))) {
            scheduleStop(80);
          }
        }
      };
      recorder!.onerror = () => done({ ok: false, actualMimeType: resolvedMime, bytes: 0, blob: null });
      recorder!.onstop = () => {
        const finalBytes = chunks.reduce((sum, b) => sum + b.size, 0);
        const firstType = chunks.find((c) => c.type)?.type ?? '';
        const finalMime = firstType || recorder!.mimeType || resolvedMime;
        const blob = finalBytes > 0 ? new Blob(chunks, { type: finalMime || undefined }) : null;
        done({ ok: finalBytes > 0, actualMimeType: finalMime, bytes: finalBytes, blob });
      };
      // Safety ceiling: allow Chrome captureStream warm-up (~1.2s when display is idle) before forcing stop.
      safetyTimer = setTimeout(() => {
        try {
          if (recorder && recorder.state !== 'inactive') recorder.stop();
        } catch {
          done({ ok: false, actualMimeType: resolvedMime, bytes: 0, blob: null });
        }
        hardFailTimer = setTimeout(() => {
          done({ ok: false, actualMimeType: resolvedMime, bytes: 0, blob: null });
        }, 300);
      }, 2200);
    });

    recorder.start(40);
    // Paint a second frame so encoders flush at least one video packet.
    paintTimer = setTimeout(() => {
      paintFrame();
      minPaintDone = true;
      if (totalBytes >= 2048 || (totalBytes >= 1024 && chunks.length >= 2)) scheduleStop(80);
      else {
        paintInterval = setInterval(() => {
          if (recorder && recorder.state === 'recording') paintFrame();
        }, 120);
      }
    }, 45);

    const encoded = await stopped;
    if (!encoded.ok || !encoded.blob) {
      return { ok: false, actualMimeType: encoded.actualMimeType, bytes: 0, probedWithAudio, decodedOk: false };
    }
    const decodedOk = await verifyBlobDecodesInVideo(encoded.blob);
    return {
      ok: true,
      actualMimeType: encoded.actualMimeType,
      bytes: encoded.bytes,
      probedWithAudio,
      decodedOk,
    };
  } catch {
    return { ok: false, actualMimeType: '', bytes: 0, decodedOk: false };
  } finally {
    if (paintTimer) clearTimeout(paintTimer);
    if (paintInterval) clearInterval(paintInterval);
    if (stopTimer) clearTimeout(stopTimer);
    if (safetyTimer) clearTimeout(safetyTimer);
    if (hardFailTimer) clearTimeout(hardFailTimer);
    if (videoStream) {
      for (const track of videoStream.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
    }
    silentAudio?.cleanup();
  }
}

export function createBrowserRecordingProbeEnv(): RecordingProbeEnvironment {
  const hasMediaRecorder = typeof MediaRecorder !== 'undefined';
  const hasCaptureStream = typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function';
  let probeVideo: HTMLVideoElement | null = null;
  const getVideo = () => {
    if (!probeVideo && typeof document !== 'undefined') {
      probeVideo = document.createElement('video');
    }
    return probeVideo;
  };
  return {
    hasMediaRecorder,
    hasCaptureStream,
    isTypeSupported: (mime) => {
      if (!hasMediaRecorder || typeof MediaRecorder.isTypeSupported !== 'function') return false;
      try {
        return MediaRecorder.isTypeSupported(mime);
      } catch {
        return false;
      }
    },
    canPlayType: (mime) => {
      const video = getVideo();
      if (!video || typeof video.canPlayType !== 'function') return false;
      try {
        const res = video.canPlayType(mime);
        return res === 'probably' || res === 'maybe';
      } catch {
        return false;
      }
    },
    runEncodeProbe: runBrowserShortEncodeProbe,
  };
}

let cachedDefaultProbePromise: Promise<RecordingCapabilityResult> | null = null;

export function clearCachedRecordingProbe(): void {
  cachedDefaultProbePromise = null;
}

/**
 * Probe Real-Time Recording support in strict DL11 priority order without UA sniffing.
 * Caches successful default browser probe results at module scope (L8), while allowing
 * failed/unavailable probes to retry cleanly on the next open (Round 2 L3).
 */
export async function probeRecordingCapabilities(
  env?: RecordingProbeEnvironment,
  force = false,
): Promise<RecordingCapabilityResult> {
  if (!env) {
    if (!force && cachedDefaultProbePromise) return cachedDefaultProbePromise;
    const promise = probeRecordingCapabilitiesInternal(createBrowserRecordingProbeEnv()).then((res) => {
      if (!res.available && cachedDefaultProbePromise === promise) {
        cachedDefaultProbePromise = null;
      }
      return res;
    });
    cachedDefaultProbePromise = promise;
    return promise;
  }
  return probeRecordingCapabilitiesInternal(env);
}

async function probeRecordingCapabilitiesInternal(
  env: RecordingProbeEnvironment,
): Promise<RecordingCapabilityResult> {
  if (!env.hasMediaRecorder || !env.hasCaptureStream) {
    return {
      available: false,
      tier: 'unavailable',
      mimeType: '',
      extension: '',
      label: formatLabelForRecording('unavailable', ''),
      reason: 'Real-Time Recording is unavailable in this runtime (MediaRecorder or canvas captureStream is unsupported). PNG stills remain available.',
    };
  }

  // 1. H.264/AAC MP4 (requires isTypeSupported + short real encode + playback & decode check)
  for (const candidate of MP4_H264_CANDIDATES) {
    if (!env.isTypeSupported(candidate)) continue;
    const probe = await env.runEncodeProbe(candidate);
    if (!probe.ok || probe.bytes <= 0) continue;
    if (probe.decodedOk === false) continue;
    const actualMime = probe.actualMimeType || candidate;
    if (extensionForVideoMime(actualMime) !== 'mp4') continue;
    if (!env.canPlayType(actualMime) && !env.canPlayType(candidate)) continue;
    return {
      available: true,
      tier: 'mp4-h264',
      mimeType: actualMime,
      extension: 'mp4',
      label: formatLabelForRecording('mp4-h264', actualMime, probe.probedWithAudio ?? true),
    };
  }

  // 2. VP8/Opus WebM (requires isTypeSupported + short real encode probe)
  for (const candidate of WEBM_VP8_CANDIDATES) {
    if (!env.isTypeSupported(candidate)) continue;
    const probe = await env.runEncodeProbe(candidate);
    if (!probe.ok || probe.bytes <= 0) continue;
    if (probe.decodedOk === false) continue;
    const actualMime = probe.actualMimeType || candidate;
    const ext = extensionForVideoMime(actualMime);
    return {
      available: true,
      tier: 'webm-vp8',
      mimeType: actualMime,
      extension: ext,
      label: formatLabelForRecording('webm-vp8', actualMime, probe.probedWithAudio ?? true),
    };
  }

  // 3. Browser-selected default recorder format after short real encode probe
  const fallback = await env.runEncodeProbe(null);
  if (fallback.ok && fallback.bytes > 0 && fallback.decodedOk !== false) {
    const actualMime = fallback.actualMimeType || 'video/webm';
    const ext = extensionForVideoMime(actualMime);
    return {
      available: true,
      tier: 'browser-default',
      mimeType: actualMime,
      extension: ext,
      label: formatLabelForRecording('browser-default', actualMime, fallback.probedWithAudio ?? true),
    };
  }

  // 4. Unavailable (PNG stills remain fully usable)
  return {
    available: false,
    tier: 'unavailable',
    mimeType: '',
    extension: '',
    label: formatLabelForRecording('unavailable', ''),
    reason: 'Real-Time Recording encoder probe failed in this runtime. PNG stills remain available.',
  };
}
