import type { OfflinePcmTrack } from './offlineAudio';
import { OFFLINE_FPS_PRESETS, type OfflineFpsPresetId } from './offlineClock';

/**
 * Wave E4b (`EL10`): Pure WebCodecs capability probing (`isConfigSupported` only — NEVER UA sniffing).
 *
 * Probe order:
 * - Video: `avc1.640033` (4K) / `avc1.640028` (`<= 1080p`) → MP4, else `vp09.00.41.08` → WebM.
 * - Audio: `mp4a.40.2` (AAC) for MP4; if unavailable and VP9 + Opus are supported, switches to
 *   WebM (VP9 + Opus) so the user gets muxed audio; otherwise exports video-only + WAV sidecar
 *   with an explicit honest notice.
 * - If WebCodecs (`VideoEncoder`) is unavailable, returns `available: false` and points the user
 *   to D4 Real-Time Recording / PNG stills.
 *
 * Strictly capture-only (`0 B` in `xr-show.html` and `index.html` static closures).
 */

export type OfflineResolutionPreset = '720p' | '1080p' | '4k' | 'vertical';

export const OFFLINE_RESOLUTION_DIMENSIONS: Readonly<
  Record<OfflineResolutionPreset, { readonly width: number; readonly height: number; readonly bitrate: number; readonly label: string }>
> = Object.freeze({
  '720p': Object.freeze({ width: 1280, height: 720, bitrate: 8_000_000, label: '720p (1280×720)' }),
  '1080p': Object.freeze({ width: 1920, height: 1080, bitrate: 14_000_000, label: '1080p (1920×1080)' }),
  '4k': Object.freeze({ width: 3840, height: 2160, bitrate: 35_000_000, label: '4K (3840×2160)' }),
  'vertical': Object.freeze({ width: 1080, height: 1920, bitrate: 14_000_000, label: '9:16 phone (1080×1920)' }),
});

export const OFFLINE_DEFAULT_AUDIO_BITRATE = 192_000;
export const OFFLINE_WEB_BLOB_MAX_HEIGHT = 1080;
export const OFFLINE_WEB_BLOB_MAX_DURATION_MS = 10 * 60 * 1000; // 10 min
/** Hard cap on in-memory web output bytes (actual offsets are checked before any allocation). */
export const OFFLINE_WEB_BLOB_MAX_BYTES = 512 * 1024 * 1024;
/** Safety factor applied to target bitrate when projecting output size (encoders overshoot on busy scenes). */
export const OFFLINE_WEB_BLOB_BITRATE_OVERSHOOT = 1.25;

/** Projected output bytes for a target bitrate and duration, including the VBR overshoot allowance. */
export function projectOfflineOutputBytes(
  videoBitrate: number,
  audioBitrate: number,
  durationMs: number,
): number {
  const bitsPerSecond = Math.max(0, videoBitrate) + Math.max(0, audioBitrate);
  return Math.ceil((bitsPerSecond / 8) * (Math.max(0, durationMs) / 1000) * OFFLINE_WEB_BLOB_BITRATE_OVERSHOOT);
}

/** Longest in-memory web export (ms) whose projected size fits the byte cap and the duration cap. */
export function maxWebBlobDurationMs(videoBitrate: number, audioBitrate: number): number {
  const bytesPerSecond = ((Math.max(0, videoBitrate) + Math.max(0, audioBitrate)) / 8) * OFFLINE_WEB_BLOB_BITRATE_OVERSHOOT;
  if (bytesPerSecond <= 0) return OFFLINE_WEB_BLOB_MAX_DURATION_MS;
  const byBytes = Math.floor((OFFLINE_WEB_BLOB_MAX_BYTES / bytesPerSecond) * 1000);
  return Math.max(0, Math.min(OFFLINE_WEB_BLOB_MAX_DURATION_MS, byBytes));
}

export type OfflineContainer = 'mp4' | 'webm';
export type OfflineVideoCodecString =
  | 'avc1.640034'
  | 'avc1.640033'
  | 'avc1.64002a'
  | 'avc1.640028'
  | 'vp09.00.41.08';
export type OfflineAudioMode = 'aac' | 'opus' | 'wav-sidecar' | 'none';

export interface OfflineCodecProbeRequest {
  readonly width: number;
  readonly height: number;
  readonly fpsPreset: OfflineFpsPresetId;
  readonly includeAudio?: boolean;
  readonly sampleRate?: number;
  readonly strictSampleRate?: boolean;
  readonly numberOfChannels?: number;
  readonly videoBitrate?: number;
  readonly audioBitrate?: number;
}

export interface OfflineCodecProbeResult {
  readonly available: boolean;
  readonly reason?: string;
  readonly container: OfflineContainer | null;
  readonly extension: OfflineContainer | '';
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
  readonly videoCodec: OfflineVideoCodecString | null;
  readonly muxerVideoCodec: 'avc' | 'V_VP9' | null;
  readonly videoHardwareAcceleration?: HardwareAcceleration;
  readonly videoBitrate: number;
  readonly audioMode: OfflineAudioMode;
  readonly audioCodec: 'mp4a.40.2' | 'opus' | null;
  readonly muxerAudioCodec: 'aac' | 'A_OPUS' | null;
  readonly audioSampleRate: number;
  readonly audioChannels: number;
  readonly audioBitrate: number;
  readonly audioNotice?: string;
  readonly label: string;
}

export interface WebCodecsProbeEnv {
  readonly VideoEncoder?: typeof VideoEncoder;
  readonly VideoFrame?: typeof VideoFrame;
  readonly AudioEncoder?: typeof AudioEncoder;
  readonly AudioData?: typeof AudioData;
}

function defaultBitrateForDimensions(width: number, height: number): number {
  const px = width * height;
  if (px > 1920 * 1080) return OFFLINE_RESOLUTION_DIMENSIONS['4k'].bitrate;
  if (px > 1280 * 720) return OFFLINE_RESOLUTION_DIMENSIONS['1080p'].bitrate;
  return OFFLINE_RESOLUTION_DIMENSIONS['720p'].bitrate;
}

/**
 * Select the H.264 High Profile AVC level string that covers both macroblock count AND frame rate
 * per ITU-T H.264 Table A-1 (EL10):
 * - >8,192 MBs (`3840x2160`) @ >30 fps:           Level 5.2 (`avc1.640034`, 2,073,600 MB/s)
 * - >8,192 MBs (`3840x2160`) <=30 fps:            Level 5.1 (`avc1.640033`,   983,040 MB/s)
 * - >3,600 MBs (`1920x1080` / `1080x1920`) >30fps: Level 4.2 (`avc1.64002a`,   522,240 MB/s)
 * - <=8,192 MBs <=30 fps & <=3,600 MBs 60 fps:    Level 4.0 (`avc1.640028`,   245,760 MB/s)
 */
export function selectH264CodecForDimensions(
  width: number,
  height: number,
  framerate = 30,
): 'avc1.640034' | 'avc1.640033' | 'avc1.64002a' | 'avc1.640028' {
  const highFps = Number.isFinite(framerate) && framerate > 30.5;
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  if (mbs > 8192) {
    return highFps ? 'avc1.640034' : 'avc1.640033';
  }
  if (mbs > 3600 && highFps) {
    return 'avc1.64002a';
  }
  return 'avc1.640028';
}

function makeEvenDimension(v: number): number {
  const n = Math.max(2, Math.floor(v));
  return n - (n % 2);
}

async function isVideoConfigSupported(
  VE: typeof VideoEncoder,
  config: VideoEncoderConfig,
): Promise<{ readonly supported: boolean; readonly hardwareAcceleration?: HardwareAcceleration }> {
  const modes: readonly (HardwareAcceleration | undefined)[] = [undefined, 'prefer-software'];
  for (const hw of modes) {
    try {
      const candidate: VideoEncoderConfig = hw ? { ...config, hardwareAcceleration: hw } : config;
      const support = await VE.isConfigSupported(candidate);
      if (support?.supported) {
        return { supported: true, hardwareAcceleration: hw };
      }
    } catch {
      // Try next probe candidate cleanly.
    }
  }
  return { supported: false };
}

async function isAudioConfigSupported(
  AE: typeof AudioEncoder | undefined,
  config: AudioEncoderConfig,
): Promise<boolean> {
  if (!AE || typeof AE.isConfigSupported !== 'function') return false;
  try {
    const support = await AE.isConfigSupported(config);
    return Boolean(support?.supported);
  } catch {
    return false;
  }
}

/**
 * Probe WebCodecs video & audio encoder support purely through `isConfigSupported()`.
 */
export async function probeOfflineExportCodecs(
  request: OfflineCodecProbeRequest,
  env?: WebCodecsProbeEnv,
): Promise<OfflineCodecProbeResult> {
  const g = (env ?? globalThis) as WebCodecsProbeEnv;
  const width = makeEvenDimension(request.width);
  const height = makeEvenDimension(request.height);
  const fpsSpec = OFFLINE_FPS_PRESETS[request.fpsPreset];
  const videoBitrate = request.videoBitrate ?? defaultBitrateForDimensions(width, height);
  const includeAudio = request.includeAudio !== false;
  const audioSampleRate = request.sampleRate ?? 48_000;
  const opusSampleRate = request.strictSampleRate ? audioSampleRate : 48_000;
  const audioChannels = Math.max(1, Math.min(2, Math.floor(request.numberOfChannels ?? 2)));
  const audioBitrate = request.audioBitrate ?? OFFLINE_DEFAULT_AUDIO_BITRATE;

  const unavailableBase = (reason: string): OfflineCodecProbeResult => ({
    available: false,
    reason,
    container: null,
    extension: '',
    mimeType: '',
    width,
    height,
    videoCodec: null,
    muxerVideoCodec: null,
    videoBitrate,
    audioMode: 'none',
    audioCodec: null,
    muxerAudioCodec: null,
    audioSampleRate,
    audioChannels,
    audioBitrate,
    label: 'Unavailable',
  });

  if (!fpsSpec) {
    return unavailableBase(`Unsupported offline export frame rate preset: ${String(request.fpsPreset)}.`);
  }
  const framerate = fpsSpec.num / fpsSpec.den;

  const VE = g.VideoEncoder;
  const VF = g.VideoFrame;
  if (typeof VE !== 'function' || typeof VF !== 'function' || typeof VE.isConfigSupported !== 'function') {
    return unavailableBase(
      'Offline frame-accurate export requires WebCodecs (VideoEncoder). Use Real-Time Recording or PNG stills instead.',
    );
  }

  const h264Codec = selectH264CodecForDimensions(width, height, framerate);
  const h264Config: VideoEncoderConfig = {
    codec: h264Codec,
    width,
    height,
    bitrate: videoBitrate,
    framerate,
    avc: { format: 'avc' },
  };
  const vp9Config: VideoEncoderConfig = {
    codec: 'vp09.00.41.08',
    width,
    height,
    bitrate: videoBitrate,
    framerate,
  };

  const h264Support = await isVideoConfigSupported(VE, h264Config);
  let vp9Support: { readonly supported: boolean; readonly hardwareAcceleration?: HardwareAcceleration } | null = null;
  const checkVp9 = async () => {
    if (vp9Support === null) {
      vp9Support = await isVideoConfigSupported(VE, vp9Config);
    }
    return vp9Support;
  };

  const AE = g.AudioEncoder;
  const AD = g.AudioData;
  const hasAudioWebCodecs = typeof AE === 'function' && typeof AD === 'function' && typeof AE.isConfigSupported === 'function';

  // 1. Primary path: H.264 -> MP4
  if (h264Support.supported) {
    if (!includeAudio) {
      return {
        available: true,
        container: 'mp4',
        extension: 'mp4',
        mimeType: 'video/mp4',
        width,
        height,
        videoCodec: h264Codec,
        muxerVideoCodec: 'avc',
        videoHardwareAcceleration: h264Support.hardwareAcceleration,
        videoBitrate,
        audioMode: 'none',
        audioCodec: null,
        muxerAudioCodec: null,
        audioSampleRate,
        audioChannels,
        audioBitrate,
        label: 'MP4 (H.264 · video only)',
      };
    }

    const aacSupported = hasAudioWebCodecs && await isAudioConfigSupported(AE, {
      codec: 'mp4a.40.2',
      sampleRate: audioSampleRate,
      numberOfChannels: audioChannels,
      bitrate: audioBitrate,
    });
    if (aacSupported) {
      return {
        available: true,
        container: 'mp4',
        extension: 'mp4',
        mimeType: 'video/mp4',
        width,
        height,
        videoCodec: h264Codec,
        muxerVideoCodec: 'avc',
        videoHardwareAcceleration: h264Support.hardwareAcceleration,
        videoBitrate,
        audioMode: 'aac',
        audioCodec: 'mp4a.40.2',
        muxerAudioCodec: 'aac',
        audioSampleRate,
        audioChannels,
        audioBitrate,
        label: 'MP4 (H.264 + AAC)',
      };
    }

    // AAC unavailable: if VP9 + Opus are both supported, prefer muxed WebM (VP9 + Opus) per EL10.
    const opusSupported = hasAudioWebCodecs && await isAudioConfigSupported(AE, {
      codec: 'opus',
      sampleRate: opusSampleRate,
      numberOfChannels: audioChannels,
      bitrate: audioBitrate,
    });
    if (opusSupported) {
      const vp9 = await checkVp9();
      if (vp9.supported) {
        return {
          available: true,
          container: 'webm',
          extension: 'webm',
          mimeType: 'video/webm',
          width,
          height,
          videoCodec: 'vp09.00.41.08',
          muxerVideoCodec: 'V_VP9',
          videoHardwareAcceleration: vp9.hardwareAcceleration,
          videoBitrate,
          audioMode: 'opus',
          audioCodec: 'opus',
          muxerAudioCodec: 'A_OPUS',
          audioSampleRate: opusSampleRate,
          audioChannels,
          audioBitrate,
          audioNotice: 'AAC audio encoding is unavailable here; using WebM (VP9 + Opus) for muxed audio.',
          label: 'WebM (VP9 + Opus)',
        };
      }
    }

    // Fallback: H.264 MP4 video-only + synchronized WAV sidecar with honest notice.
    return {
      available: true,
      container: 'mp4',
      extension: 'mp4',
      mimeType: 'video/mp4',
      width,
      height,
      videoCodec: h264Codec,
      muxerVideoCodec: 'avc',
      videoHardwareAcceleration: h264Support.hardwareAcceleration,
      videoBitrate,
      audioMode: 'wav-sidecar',
      audioCodec: null,
      muxerAudioCodec: null,
      audioSampleRate,
      audioChannels,
      audioBitrate,
      audioNotice: 'WebCodecs audio encoding is unavailable in this browser; saving video-only MP4 plus a synchronized WAV audio sidecar.',
      label: 'MP4 (H.264) + WAV audio',
    };
  }

  // 2. Fallback video path: VP9 -> WebM
  const vp9 = await checkVp9();
  if (vp9.supported) {
    if (!includeAudio) {
      return {
        available: true,
        container: 'webm',
        extension: 'webm',
        mimeType: 'video/webm',
        width,
        height,
        videoCodec: 'vp09.00.41.08',
        muxerVideoCodec: 'V_VP9',
        videoHardwareAcceleration: vp9.hardwareAcceleration,
        videoBitrate,
        audioMode: 'none',
        audioCodec: null,
        muxerAudioCodec: null,
        audioSampleRate: 48_000,
        audioChannels,
        audioBitrate,
        label: 'WebM (VP9 · video only)',
      };
    }

    const opusSupported = hasAudioWebCodecs && await isAudioConfigSupported(AE, {
      codec: 'opus',
      sampleRate: opusSampleRate,
      numberOfChannels: audioChannels,
      bitrate: audioBitrate,
    });
    if (opusSupported) {
      return {
        available: true,
        container: 'webm',
        extension: 'webm',
        mimeType: 'video/webm',
        width,
        height,
        videoCodec: 'vp09.00.41.08',
        muxerVideoCodec: 'V_VP9',
        videoHardwareAcceleration: vp9.hardwareAcceleration,
        videoBitrate,
        audioMode: 'opus',
        audioCodec: 'opus',
        muxerAudioCodec: 'A_OPUS',
        audioSampleRate: opusSampleRate,
        audioChannels,
        audioBitrate,
        label: 'WebM (VP9 + Opus)',
      };
    }

    return {
      available: true,
      container: 'webm',
      extension: 'webm',
      mimeType: 'video/webm',
      width,
      height,
      videoCodec: 'vp09.00.41.08',
      muxerVideoCodec: 'V_VP9',
      videoHardwareAcceleration: vp9.hardwareAcceleration,
      videoBitrate,
      audioMode: 'wav-sidecar',
      audioCodec: null,
      muxerAudioCodec: null,
      audioSampleRate,
      audioChannels,
      audioBitrate,
      audioNotice: 'WebCodecs audio encoding is unavailable in this browser; saving video-only WebM plus a synchronized WAV audio sidecar.',
      label: 'WebM (VP9) + WAV audio',
    };
  }

  return unavailableBase(
    `No supported H.264 (${h264Codec}) or VP9 (vp09.00.41.08) WebCodecs encoder was reported for ${width}×${height}. Use Real-Time Recording or PNG stills instead.`,
  );
}

export interface WavEncodeLayout {
  readonly numChannels: number;
  readonly sampleRate: number;
  readonly sampleShift: number;
  readonly frameCount: number;
  readonly blockAlign: number;
  readonly dataBytes: number;
  readonly totalBytes: number;
}

/** Resolve deterministic 16-bit PCM RIFF/WAVE framing metadata without allocating sample buffers (`R4-M4`). */
export function resolveWavEncodeLayout(
  track: Pick<OfflinePcmTrack, 'numberOfChannels' | 'sampleRate' | 'length'>,
  maxDurationMs?: number,
  startOffsetMs = 0,
): WavEncodeLayout {
  const numChannels = Math.max(1, Math.min(2, track.numberOfChannels));
  const sampleRate = Math.max(8000, Math.round(track.sampleRate));
  const sampleShift = Number.isFinite(startOffsetMs) ? Math.round((startOffsetMs / 1000) * sampleRate) : 0;
  const availableAfterShift = Math.max(0, track.length - Math.max(0, sampleShift));
  const maxFrames = maxDurationMs !== undefined && Number.isFinite(maxDurationMs) && maxDurationMs > 0
    ? Math.round((maxDurationMs / 1000) * sampleRate)
    : availableAfterShift;
  const frameCount = Math.max(0, maxFrames);
  const blockAlign = numChannels * 2;
  const dataBytes = frameCount * blockAlign;
  return { numChannels, sampleRate, sampleShift, frameCount, blockAlign, dataBytes, totalBytes: 44 + dataBytes };
}

/** Encode the 44-byte RIFF/WAVE PCM header for streaming WAV output (`R4-M4`). */
export function encodeWavHeader(layout: Pick<WavEncodeLayout, 'numChannels' | 'sampleRate' | 'blockAlign' | 'dataBytes'>): Uint8Array {
  const out = new ArrayBuffer(44);
  const view = new DataView(out);
  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + layout.dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, layout.numChannels, true);
  view.setUint32(24, layout.sampleRate, true);
  view.setUint32(28, layout.sampleRate * layout.blockAlign, true);
  view.setUint16(32, layout.blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, layout.dataBytes, true);
  return new Uint8Array(out);
}

/** Encode a bounded slice `[frameStart, frameStart + frameCount)` of interleaved 16-bit PCM samples (`R4-M4`). */
export function encodePcmChunkToInt16Bytes(
  track: Pick<OfflinePcmTrack, 'channels' | 'length'>,
  frameStart: number,
  frameCount: number,
  sampleShift: number,
  numChannels: number,
  scratch?: Uint8Array,
): Uint8Array {
  const byteLen = Math.max(0, frameCount) * numChannels * 2;
  const buf = scratch && scratch.byteLength >= byteLen
    ? scratch.subarray(0, byteLen)
    : new Uint8Array(byteLen);
  const view = new DataView(buf.buffer, buf.byteOffset, byteLen);
  let pos = 0;
  for (let i = 0; i < frameCount; i++) {
    const srcIdx = frameStart + i + sampleShift;
    for (let c = 0; c < numChannels; c++) {
      const s = srcIdx >= 0 && srcIdx < track.length ? (track.channels[c]?.[srcIdx] ?? 0) : 0;
      const clamped = s < -1 ? -1 : s > 1 ? 1 : s;
      const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      view.setInt16(pos, int16, true);
      pos += 2;
    }
  }
  return buf;
}

/**
 * Pure zero-dependency 16-bit PCM RIFF/WAVE encoder for the honest WAV sidecar fallback.
 */
export function encodePcmTrackToWavBytes(
  track: Pick<OfflinePcmTrack, 'channels' | 'numberOfChannels' | 'sampleRate' | 'length'>,
  maxDurationMs?: number,
  startOffsetMs = 0,
): Uint8Array {
  const layout = resolveWavEncodeLayout(track, maxDurationMs, startOffsetMs);
  const out = new Uint8Array(layout.totalBytes);
  out.set(encodeWavHeader(layout), 0);
  if (layout.frameCount > 0) {
    encodePcmChunkToInt16Bytes(
      track,
      0,
      layout.frameCount,
      layout.sampleShift,
      layout.numChannels,
      out.subarray(44),
    );
  }
  return out;
}
