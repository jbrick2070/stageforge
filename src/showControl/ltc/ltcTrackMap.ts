import type { OfflinePcmTrack } from '../../capture/offlineAudio';
import type { AudioLtcConfig } from '../../types/spectacleTypes';
import { frameDurationMs } from '../timecode';
import { decodeLtcChannel, LTC_SENTINEL, smpteDayDurationMs, type LtcDecodedFrame, type LtcFrameRate } from './ltcDecoder';

/**
 * Wave F5 deterministic offline Audio LTC track mapper & channel excluder (`0 B` in startup & XR).
 *
 * Decodes the configured LTC channel of a program audio `OfflinePcmTrack` ONCE before offline frame 0 into a
 * deterministic, strictly monotonic piecewise map `mediaMs → showMs = max(0, tcMs − timecodeOffsetMs)`:
 *  - Requires `<= 4` consecutive forward frames (`LOCK_CONSECUTIVE = 2`, matching `ChaseEngine`) to lock.
 *  - Handles 24-hour midnight rollover (`23:59:59:xx → 00:00:00:00`) monotonically without jumping backward.
 *  - Mirrors `ChaseEngine.freewheelMs` (default `1,000 ms`) across dropouts/gaps, advancing smoothly for up to
 *    `freewheelMs` and then holding steady until LTC re-locks.
 *  - `stripLtcChannelFromPcm()` removes the LTC channel from `channels[]` and rebuilds `mono` strictly from the
 *    non-LTC program channels so LTC never contaminates program audio, FFT audio analysis, or exported audio mixes.
 */

export const LTC_TRACK_MAP_SENTINEL = LTC_SENTINEL;

export interface LtcAnchorPoint {
  readonly mediaMs: number;
  readonly showMs: number;
  readonly rawTcMs: number;
  readonly kind: 'lock' | 'freewheel-end' | 'clamped';
}

export interface OfflineLtcTrackMap {
  readonly locked: boolean;
  readonly frameRate: LtcFrameRate;
  readonly channel: number;
  readonly decodedFrames: number;
  readonly dropoutCount: number;
  readonly rolloverCount: number;
  readonly anchors: readonly LtcAnchorPoint[];
  /** Deterministic monotonic map `mediaMs → showMs` (exact ±0 frame accuracy on locked segments). */
  resolveShowTimeMs(mediaMs: number): number;
}

export interface OfflineLtcMapOptions {
  readonly timecodeOffsetMs?: number;
  readonly freewheelMs?: number;
  /** Audio track offset (`trackTimeMs = mediaMs + audioOffsetMs`), default `0`. */
  readonly audioOffsetMs?: number;
  /** R8-M4: Optional pre-decoded LTC frames for reusing one full-channel decode across repeated cue segments. */
  readonly predecodedFrames?: readonly LtcDecodedFrame[];
  /** R9-M1: Optional inclusive lower bound (export-window mediaMs) of played source interval. */
  readonly windowStartMs?: number;
  /** R9-M1: Optional exclusive upper bound (export-window mediaMs) of played source interval. */
  readonly windowEndMs?: number;
}

const DEFAULT_FREEWHEEL_MS = 1000;
const LOCK_FRAMES = 2; // matches ChaseEngine consistentCount >= 2 (<= 4 frames total incl. initial sync)

/**
 * Exclude the LTC channel from an `OfflinePcmTrack` and recompute `mono` strictly from the remaining channels.
 * Guarantees LTC audio never reaches program speakers, `OfflineAudioAnalyzer` FFT bins, or exported AAC/Opus/WAV.
 */
export function stripLtcChannelFromPcm(pcm: OfflinePcmTrack, ltcChannel: number): OfflinePcmTrack {
  if (!Number.isInteger(ltcChannel) || ltcChannel < 0 || ltcChannel >= pcm.numberOfChannels) {
    throw new Error(
      `Audio LTC channel ${ltcChannel} is out of bounds for this ${pcm.numberOfChannels}-channel audio track (valid: 0..${pcm.numberOfChannels - 1}).`,
    );
  }
  const kept: Float32Array[] = [];
  for (let c = 0; c < pcm.numberOfChannels; c++) {
    if (c !== ltcChannel) kept.push(new Float32Array(pcm.channels[c]));
  }

  let channels: Float32Array[];
  let mono: Float32Array;
  if (kept.length === 0) {
    // Track was 1-channel LTC-only: program audio is bit-exact silence.
    const silent = new Float32Array(pcm.length);
    channels = [silent];
    mono = silent;
  } else if (kept.length === 1) {
    channels = [kept[0]];
    mono = kept[0];
  } else {
    channels = kept;
    mono = new Float32Array(pcm.length);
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
    byteLength: (channels.length > 1 ? channels.length + 1 : 1) * pcm.length * Float32Array.BYTES_PER_ELEMENT,
  };
}

/**
 * Decode the configured LTC channel of `pcm` once before offline frame 0 into a deterministic monotonic piecewise map.
 */
export function buildOfflineLtcTrackMap(
  pcm: OfflinePcmTrack,
  config: AudioLtcConfig,
  options: OfflineLtcMapOptions = {},
): OfflineLtcTrackMap {
  const ch = config.channel;
  if (!Number.isInteger(ch) || ch < 0 || ch >= pcm.numberOfChannels) {
    throw new Error(
      `Audio LTC channel ${ch} is out of bounds for this ${pcm.numberOfChannels}-channel audio track (valid: 0..${pcm.numberOfChannels - 1}).`,
    );
  }
  const timecodeOffsetMs = Number.isFinite(options.timecodeOffsetMs) ? Math.max(0, options.timecodeOffsetMs!) : 0;
  const freewheelMs = Number.isFinite(options.freewheelMs) ? Math.max(0, Math.min(2000, options.freewheelMs!)) : DEFAULT_FREEWHEEL_MS;
  const audioOffsetMs = Number.isFinite(options.audioOffsetMs) ? options.audioOffsetMs! : 0;
  const latencyCompMs = Number.isFinite(config.latencyCompensationMs) ? config.latencyCompensationMs! : 0;

  const rawFrames = options.predecodedFrames ?? decodeLtcChannel(pcm.channels[ch], pcm.sampleRate, config.frameRate);
  const frameMs = frameDurationMs(config.frameRate);
  const dayMs = smpteDayDurationMs(config.frameRate);
  const winStart = typeof options.windowStartMs === 'number' && Number.isFinite(options.windowStartMs)
    ? options.windowStartMs
    : -Infinity;
  const winEnd = typeof options.windowEndMs === 'number' && Number.isFinite(options.windowEndMs)
    ? options.windowEndMs
    : Infinity;
  // Forward frames only, scoped strictly to frames whose full 80-bit span lies inside `[windowStartMs, windowEndMs]`
  // (`R9-M1`/`R10-M1`) so a cue never locks using samples past its cut boundary.
  const forwardFrames: LtcDecodedFrame[] = rawFrames.filter((f) => {
    if (f.reverse) return false;
    const frameStartMs = (f.frameStartSample / pcm.sampleRate) * 1000 - audioOffsetMs;
    const frameEndMs = (f.frameEndSample / pcm.sampleRate) * 1000 - audioOffsetMs;
    return frameStartMs >= winStart - 1e-3 && frameEndMs <= winEnd + 1e-3;
  });

  const anchors: LtcAnchorPoint[] = [];
  let rolloverOffset = 0;
  let rolloverCount = 0;
  let dropoutCount = 0;
  let prevRawMs = -1;
  let prevUnwrappedMs = -1;
  let consecutive = 0;
  let lastLockedMediaMs = -Infinity;
  let lastLockedShowMs = 0;
  let lastLockedRawMs = 0;
  let lastFrameMediaMs = frameMs;
  let speedRatio = 1.0; // Estimated validated playback speed (`dShow / dMedia`), tracks 0.8–1.25× varispeed
  let maxShowMs = 0;
  let lockedEver = false;

  // Candidate buffer while verifying `LOCK_FRAMES` consecutive forward frames.
  let pendingFirst: { mediaMs: number; showMs: number; rawTcMs: number } | null = null;

  for (let i = 0; i < forwardFrames.length; i++) {
    const f = forwardFrames[i];
    const mediaMs = (f.frameStartSample / pcm.sampleRate) * 1000 - audioOffsetMs - latencyCompMs;

    // Detect 24-hour midnight rollover using the EXACT rate-aware SMPTE day duration (86,399,913.6 ms for 29.97 DF!).
    if (prevRawMs >= 0 && prevRawMs > dayMs - 5000 && f.ms < 5000) {
      rolloverOffset += dayMs;
      rolloverCount++;
    }
    const unwrappedTcMs = f.ms + rolloverOffset;
    const rawShowMs = Math.max(0, unwrappedTcMs - timecodeOffsetMs);

    const stepTc = prevUnwrappedMs >= 0 ? unwrappedTcMs - prevUnwrappedMs : 0;
    const isForwardStep = prevUnwrappedMs >= 0 && stepTc > 0 && stepTc <= frameMs * 4.5;
    prevRawMs = f.ms;
    prevUnwrappedMs = unwrappedTcMs;

    if (!isForwardStep) {
      consecutive = 1;
      pendingFirst = { mediaMs, showMs: rawShowMs, rawTcMs: unwrappedTcMs };
      continue;
    }

    consecutive++;
    if (consecutive < LOCK_FRAMES) {
      continue;
    }

    // Check if there was a dropout gap since the previous locked anchor.
    const gapAnchorMediaMs = pendingFirst ? pendingFirst.mediaMs : mediaMs;
    const relockRawShowMs = pendingFirst ? pendingFirst.showMs : rawShowMs;
    const gapMediaSpan = gapAnchorMediaMs - lastLockedMediaMs;
    if (lockedEver && gapMediaSpan > lastFrameMediaMs * 3.5) {
      dropoutCount++;
      // Only insert a freewheel-end + hold plateau when the gap actually exceeds `lastFrameMediaMs + freewheelMs`.
      // Shorter gaps interpolate directly at validated speed to the exact authoritative re-lock anchor (`0 ms` error).
      const fwEndMedia = lastLockedMediaMs + lastFrameMediaMs + freewheelMs;
      if (gapAnchorMediaMs > fwEndMedia + 1e-3) {
        const projectedShow = lastLockedShowMs + (lastFrameMediaMs + freewheelMs) * speedRatio;
        const cappedShow = relockRawShowMs >= lastLockedShowMs
          ? Math.min(projectedShow, relockRawShowMs)
          : lastLockedShowMs;
        const fwEndShow = Math.max(maxShowMs, cappedShow);
        anchors.push({
          mediaMs: fwEndMedia,
          showMs: fwEndShow,
          rawTcMs: lastLockedRawMs + (fwEndShow - lastLockedShowMs),
          kind: 'freewheel-end',
        });
        anchors.push({
          mediaMs: gapAnchorMediaMs - 1e-3,
          showMs: fwEndShow,
          rawTcMs: lastLockedRawMs + (fwEndShow - lastLockedShowMs),
          kind: 'freewheel-end',
        });
        maxShowMs = Math.max(maxShowMs, fwEndShow);
      }
    }

    if (pendingFirst) {
      const clamped0 = pendingFirst.showMs < maxShowMs;
      const s0 = clamped0 ? maxShowMs : pendingFirst.showMs;
      if (anchors.length === 0 || pendingFirst.mediaMs > anchors[anchors.length - 1].mediaMs + 1e-6) {
        anchors.push({
          mediaMs: pendingFirst.mediaMs,
          showMs: s0,
          rawTcMs: pendingFirst.rawTcMs,
          kind: clamped0 ? 'clamped' : 'lock',
        });
      }
      maxShowMs = s0;
      lastLockedMediaMs = pendingFirst.mediaMs;
      lastLockedShowMs = s0;
      lastLockedRawMs = pendingFirst.rawTcMs;
      pendingFirst = null;
    }

    const dMedia = mediaMs - lastLockedMediaMs;
    const dShow = rawShowMs - lastLockedShowMs;
    if (dMedia > 1 && dShow > 0) {
      const ratio = dShow / dMedia;
      if (ratio >= 0.5 && ratio <= 2.0) {
        speedRatio = speedRatio * 0.5 + ratio * 0.5;
        lastFrameMediaMs = frameMs / speedRatio;
      }
    }

    const clamped = rawShowMs < maxShowMs;
    const monoShow = clamped ? maxShowMs : rawShowMs;
    if (anchors.length === 0 || mediaMs > anchors[anchors.length - 1].mediaMs + 1e-6) {
      anchors.push({
        mediaMs,
        showMs: monoShow,
        rawTcMs: unwrappedTcMs,
        kind: clamped ? 'clamped' : 'lock',
      });
    }
    maxShowMs = monoShow;
    lastLockedMediaMs = mediaMs;
    lastLockedShowMs = monoShow;
    lastLockedRawMs = unwrappedTcMs;
    lockedEver = true;
  }

  // Trailing freewheel after the final decoded frame (mirroring ChaseEngine at validated speed, then hold).
  if (lockedEver && anchors.length > 0) {
    const last = anchors[anchors.length - 1];
    const tailMediaSpan = lastFrameMediaMs + freewheelMs;
    const tailShowSpan = tailMediaSpan * speedRatio;
    anchors.push({
      mediaMs: last.mediaMs + tailMediaSpan,
      showMs: last.showMs + tailShowSpan,
      rawTcMs: last.rawTcMs + tailShowSpan,
      kind: 'freewheel-end',
    });
  }

  const leadInOriginMs = Number.isFinite(winStart) ? winStart : 0;
  const resolveShowTimeMs = (mediaMs: number): number => {
    if (!Number.isFinite(mediaMs)) return 0;
    if (!lockedEver || anchors.length === 0) return Math.max(0, mediaMs);
    const first = anchors[0];
    if (mediaMs <= first.mediaMs) {
      // Strictly monotonic lead-in: if LTC locked right at cue start (within <= 4.5 frames of window origin),
      // extrapolate smoothly back at validated speed; if there was longer leading silence before lock, hold flat.
      if (first.mediaMs - leadInOriginMs <= lastFrameMediaMs * 4.5) {
        return Math.max(0, first.showMs - (first.mediaMs - mediaMs) * speedRatio);
      }
      return first.showMs;
    }
    const last = anchors[anchors.length - 1];
    if (mediaMs >= last.mediaMs) {
      return last.showMs;
    }
    // Binary search for enclosing segment `[anchors[lo], anchors[lo + 1]]`
    let lo = 0;
    let hi = anchors.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid].mediaMs <= mediaMs) lo = mid;
      else hi = mid;
    }
    const a = anchors[lo];
    const b = anchors[lo + 1];
    const span = b.mediaMs - a.mediaMs;
    if (span <= 1e-9) return b.showMs;
    const u = (mediaMs - a.mediaMs) / span;
    return a.showMs + (b.showMs - a.showMs) * u;
  };

  return {
    locked: lockedEver,
    frameRate: config.frameRate,
    channel: ch,
    decodedFrames: forwardFrames.length,
    dropoutCount,
    rolloverCount,
    anchors,
    resolveShowTimeMs,
  };
}
