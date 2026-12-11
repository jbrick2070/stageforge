import type { AudioLtcConfig } from '../../types/spectacleTypes';
import type { TimecodeEvent } from '../midiShowControl';
import { frameDurationMs, msToSmpte, type SmpteFrameRate } from '../timecode';
import { LTC_SENTINEL, smpteDayDurationMs, type LtcFrameRate } from './ltcDecoder';
import type { LtcWorkletHandle } from './ltcWorklet';
import type { LtcWorkletFrameMessage } from './ltcWorkletProcessor';

/**
 * Wave F5 live Audio LTC host-clock adapter (`ltcHostClock.ts` — the SOLE documented live-only purity exemption in
 * `tests/f1-spectacle-purity.test.mjs`, and strictly lazy: `0 B` in startup & XR).
 *
 * Maps the AudioWorklet's `sampleFrame` into `ChaseEngine`'s monotonic host-clock domain (`performance.now()`) via
 * `AudioContext.getOutputTimestamp()` minus `latencyCompensationMs` — NEVER raw message-arrival time.
 *
 * Session-only & receive-only:
 *  - Never persisted, never auto-armed on show load, never monitored to speakers.
 *  - In `'program-audio-channel'` mode, registers into `AudioEngine`'s file-routing lifecycle and detects the file's
 *    actual channel count (RIFF/WAVE `fmt ` probe or bounded `decodeAudioData`) so `ChannelSplitterNode` +
 *    `ChannelMergerNode` route ONLY `ltcChannel` to the silent decoder and ONLY non-LTC channels to speakers/analyser,
 *    including cleanly rebinding whenever a replacement file is loaded while armed.
 *  - Cancellable startup (`AbortSignal`) and shared teardown promises keep the offline export guard locked until every
 *    acquired stream, worklet node, splitter bridge, and `AudioContext` has completely torn down.
 */

export const LTC_HOST_CLOCK_SENTINEL = LTC_SENTINEL;

/** Strict decoded-PCM memory ceiling for fallback `decodeAudioData` channel probes (`32 MiB` float32). */
const MAX_PROBE_DECODED_PCM_BYTES = 32 * 1024 * 1024;
/** Web Audio spec maximum channels per `AudioBuffer` (used for conservative worst-case PCM preflight). */
const MAX_WEB_AUDIO_CHANNELS = 32;
/** Maximum `moov` box size read during zero-decode MP4/M4A header probing (`2 MiB`). */
const MAX_MP4_MOOV_BYTES = 2 * 1024 * 1024;

/**
 * Per-`AudioContext` fallback `decodeAudioData()` serialization tail (R4-2): guarantees at most ONE fallback decode
 * runs concurrently on any given `AudioContext`, even across rapid stop/restart session generations.
 */
const contextDecodeTail = new WeakMap<AudioContext, Promise<void>>();

export interface AudioTimestampLike {
  readonly contextTime?: number;
  readonly performanceTime?: number;
}

export type ProgramFileRouteHook = (
  ctx: AudioContext,
  node: AudioNode,
  masterGain: AudioNode,
  file: Blob | File,
  durationSec?: number,
) => void;

/** Existing `AudioEngine` file playback graph for live program-channel separation without speaker/analyser LTC leakage. */
export interface ProgramAudioGraphRef {
  readonly ctx: AudioContext;
  readonly node: AudioNode;
  readonly masterGain: AudioNode;
  /** Backing file/blob of the active program track so actual media channel count is probed accurately (R2-2). */
  readonly file?: Blob | File | null;
  /** Optional media duration hint (seconds) to preflight decoded PCM memory before fallback `decodeAudioData` (R3-2). */
  readonly durationSec?: number;
  /** Registers a routing hook on `AudioEngine` so replacement files are separated BEFORE becoming audible (R2-1). */
  readonly setRoute?: (fn: ProgramFileRouteHook | null) => void;
  /** Optional explicit channel count override (for tests or pre-probed streams). */
  readonly channelCount?: number;
}

/**
 * Map a decoded LTC audio sample index (`sampleFrame`) into the monotonic host clock (`performance.now()` ms) using
 * `AudioContext.getOutputTimestamp()`, compensating for hardware/interface latency.
 */
export function mapSampleFrameToHostMs(
  sampleFrame: number,
  sampleRate: number,
  outputTimestamp: AudioTimestampLike | null | undefined,
  latencyCompensationMs = 0,
  fallbackPerfNowMs = 0,
  fallbackContextTimeSec = 0,
): number {
  const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48_000;
  const lat = Number.isFinite(latencyCompensationMs) ? Math.max(-1000, Math.min(1000, latencyCompensationMs)) : 0;
  const frameTimeSec = sampleFrame / sr;

  const ctxT = outputTimestamp?.contextTime;
  const perfT = outputTimestamp?.performanceTime;
  if (
    typeof ctxT === 'number'
    && typeof perfT === 'number'
    && Number.isFinite(ctxT)
    && Number.isFinite(perfT)
    && ctxT > 0
    && perfT > 0
  ) {
    return perfT + (frameTimeSec - ctxT) * 1000 - lat;
  }

  return fallbackPerfNowMs + (frameTimeSec - fallbackContextTimeSec) * 1000 - lat;
}

/** Advance a decoded forward LTC frame time by 1 frame, wrapping cleanly on the exact rate-aware 24h boundary. */
export function advanceLtcFrameEndMs(frameStartMs: number, fps: LtcFrameRate, reverse: boolean): number {
  if (reverse) return frameStartMs;
  const dayMs = smpteDayDurationMs(fps);
  const next = frameStartMs + frameDurationMs(fps);
  return ((next % dayMs) + dayMs) % dayMs;
}

export interface LtcLiveFrameEvent {
  readonly ms: number;
  readonly fps: LtcFrameRate;
  readonly dropFrame: boolean;
  readonly reverse: boolean;
  /** Host monotonic timestamp (`performance.now()` ms) mapped from the sample clock. */
  readonly hostMs: number;
  readonly signalDb: number;
}

export interface LtcLiveSessionOptions {
  readonly source: 'external-input' | 'program-audio-channel';
  readonly channel: number;
  readonly frameRate: LtcFrameRate | 'auto';
  readonly latencyCompensationMs?: number;
  /** Optional externally provided `MediaStream` (caller-owned; never stopped by this session). */
  readonly mediaStream?: MediaStream;
  /** Live `AudioEngine` file playback graph for clean channel separation (excludes LTC from speakers & analyser). */
  readonly programAudioGraph?: ProgramAudioGraphRef | null;
  /** Optional standalone `<audio>` element fallback using `captureStream()` only (never `createMediaElementSource`). */
  readonly programAudioElement?: HTMLMediaElement | null;
  /** Optional `AbortSignal` to cancel pending acquisition (`getUserMedia` / worklet load) immediately. */
  readonly signal?: AbortSignal;
  /** Internal callback invoked synchronously when teardown begins so callers can await real `ctx.close()`. */
  readonly onTeardown?: (promise: Promise<void>) => void;
  readonly onFrame: (event: LtcLiveFrameEvent) => void;
  readonly onError?: (message: string) => void;
}

export interface LtcLiveSession {
  readonly active: boolean;
  readonly source: 'external-input' | 'program-audio-channel';
  configure(patch: { channel?: number; frameRate?: LtcFrameRate | 'auto'; latencyCompensationMs?: number }): void;
  stop(): Promise<void>;
}

function clampChannel(ch: number): number {
  return Number.isFinite(ch) ? Math.max(0, Math.min(31, Math.floor(ch))) : 0;
}

function clampLatency(ms: number): number {
  return Number.isFinite(ms) ? Math.max(-1000, Math.min(1000, Math.round(ms))) : 0;
}

function stopMediaTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const t of stream.getTracks()) {
    try { t.stop(); } catch { /* ignore */ }
  }
}

function makeAbortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('Audio LTC startup cancelled.', 'AbortError')
    : Object.assign(new Error('Audio LTC startup cancelled.'), { name: 'AbortError' });
}

/** Zero-decode RIFF/WAVE channel-count probe (`1..32`), supporting PCM, float, odd chunks & WAVEFORMATEXTENSIBLE. */
function probeWavChannelCount(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 36) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) return null;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = view.getUint32(offset, false);
    const size = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    if (id === 0x666d7420 && payload + 4 <= bytes.byteLength) {
      const ch = view.getUint16(payload + 2, true);
      return ch >= 1 && ch <= 32 ? ch : null;
    }
    const next = payload + size + (size & 1);
    if (next <= offset) break;
    offset = next;
  }
  return null;
}

/** Zero-decode FLAC STREAMINFO channel-count probe (`1..8`). */
function probeFlacChannelCount(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 26) return null;
  if (bytes[0] !== 0x66 || bytes[1] !== 0x4c || bytes[2] !== 0x61 || bytes[3] !== 0x43) return null; // 'fLaC'
  if ((bytes[4] & 0x7f) !== 0) return null; // STREAMINFO must be first block
  const ch = ((bytes[20] >> 1) & 0x07) + 1;
  return ch >= 1 && ch <= 8 ? ch : null;
}

/** Zero-decode Ogg Vorbis / Ogg Opus first-page channel-count probe (`1..32`). */
function probeOggChannelCount(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 48) return null;
  if (bytes[0] !== 0x4f || bytes[1] !== 0x67 || bytes[2] !== 0x67 || bytes[3] !== 0x53) return null; // 'OggS'
  const segCount = bytes[26];
  const off = 27 + segCount;
  if (off + 12 <= bytes.byteLength
    && bytes[off] === 1
    && bytes[off + 1] === 0x76 && bytes[off + 2] === 0x6f && bytes[off + 3] === 0x72
    && bytes[off + 4] === 0x62 && bytes[off + 5] === 0x69 && bytes[off + 6] === 0x73) {
    const ch = bytes[off + 11];
    return ch >= 1 && ch <= 32 ? ch : null;
  }
  if (off + 10 <= bytes.byteLength
    && bytes[off] === 0x4f && bytes[off + 1] === 0x70 && bytes[off + 2] === 0x75 && bytes[off + 3] === 0x73
    && bytes[off + 4] === 0x48 && bytes[off + 5] === 0x65 && bytes[off + 6] === 0x61 && bytes[off + 7] === 0x64) {
    const ch = bytes[off + 9];
    return ch >= 1 && ch <= 32 ? ch : null;
  }
  return null;
}

const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MP3_SR_V1 = [44100, 48000, 32000];
const MP3_SR_V2 = [22050, 24000, 16000];
const MP3_SR_V25 = [11025, 12000, 8000];

/** Zero-decode MPEG-1/2/2.5 Layer III (MP3) channel-count probe (`1` or `2`), verified on two consecutive frames. */
async function probeMp3ChannelCount(
  file: Blob,
  headBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<number | null> {
  let scanBuf = headBytes;
  let start = 0;
  if (
    headBytes.byteLength >= 10
    && headBytes[0] === 0x49 && headBytes[1] === 0x44 && headBytes[2] === 0x33 // 'ID3'
    && (headBytes[6] & 0x80) === 0 && (headBytes[7] & 0x80) === 0
    && (headBytes[8] & 0x80) === 0 && (headBytes[9] & 0x80) === 0
  ) {
    const tagSize = ((headBytes[6] & 0x7f) << 21) | ((headBytes[7] & 0x7f) << 14) | ((headBytes[8] & 0x7f) << 7) | (headBytes[9] & 0x7f);
    const footer = (headBytes[5] & 0x10) ? 10 : 0;
    const afterId3 = 10 + tagSize + footer;
    if (afterId3 >= file.size) return null;
    if (afterId3 + 16 <= headBytes.byteLength) {
      start = afterId3;
    } else {
      if (signal?.aborted) return null;
      scanBuf = new Uint8Array(await file.slice(afterId3, Math.min(file.size, afterId3 + 8192)).arrayBuffer());
      if (signal?.aborted) return null;
      start = 0;
    }
  }
  const limit = Math.min(scanBuf.byteLength - 4, start + 4096);
  for (let i = start; i <= limit; i++) {
    if (scanBuf[i] !== 0xff || (scanBuf[i + 1] & 0xe0) !== 0xe0) continue;
    const ver = (scanBuf[i + 1] >> 3) & 3;
    const layer = (scanBuf[i + 1] >> 1) & 3;
    const brIdx = (scanBuf[i + 2] >> 4) & 0x0f;
    const srIdx = (scanBuf[i + 2] >> 2) & 3;
    if (ver === 1 || layer !== 1 || brIdx === 0 || brIdx === 0x0f || srIdx === 3) continue;
    const pad = (scanBuf[i + 2] >> 1) & 1;
    const br = ver === 3 ? MP3_BITRATES_V1_L3[brIdx] : MP3_BITRATES_V2_L3[brIdx];
    const sr = ver === 3 ? MP3_SR_V1[srIdx] : (ver === 2 ? MP3_SR_V2[srIdx] : MP3_SR_V25[srIdx]);
    const frameLen = Math.floor(((ver === 3 ? 144000 : 72000) * br) / sr) + pad;
    if (frameLen < 24) continue;
    // Require a matching second frame sync when it fits inside the header window (or exact end-of-file for 1-frame clips).
    if (i + frameLen + 2 <= scanBuf.byteLength) {
      if (scanBuf[i + frameLen] !== 0xff || (scanBuf[i + frameLen + 1] & 0xe0) !== 0xe0) continue;
    } else if (i !== start) {
      continue;
    }
    const mode = (scanBuf[i + 3] >> 6) & 3;
    return mode === 3 ? 1 : 2;
  }
  return null;
}

const AAC_CHANNEL_CONFIG_MAP = [0, 1, 2, 3, 4, 5, 6, 8];

/** Parse MPEG-4 `esds` AudioSpecificConfig channelConfiguration (supports 1..8 ch, e.g. 5.1/6-ch AAC). */
function parseEsdsChannels(bytes: Uint8Array, start: number, end: number): number | null {
  // FullBox: 4 bytes version/flags, then ES_Descriptor (tag 0x03) -> DecoderConfig (0x04) -> DecoderSpecificInfo (0x05)
  let pos = start + 4;
  const readSize = (): number => {
    let size = 0;
    for (let k = 0; k < 4 && pos < end; k++) {
      const b = bytes[pos++];
      size = (size << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return size;
  };
  let steps = 0;
  while (pos + 2 < end && steps++ < 16) {
    const tag = bytes[pos++];
    const len = readSize();
    const payloadEnd = Math.min(end, pos + len);
    if (tag === 0x03) {
      if (pos + 3 > payloadEnd) break;
      const flags = bytes[pos + 2];
      pos += 3;
      if (flags & 0x80) pos += 2;
      if (flags & 0x40) {
        if (pos >= payloadEnd) break;
        pos += 1 + bytes[pos];
      }
      if (flags & 0x20) pos += 2;
    } else if (tag === 0x04) {
      pos += 13; // objectTypeIndication(1) + streamType(1) + bufferSizeDB(3) + maxBitrate(4) + avgBitrate(4)
    } else if (tag === 0x05) {
      if (pos + 2 > payloadEnd) break;
      // AudioSpecificConfig: audioObjectType (5 bits; if 31 then +6 bits), samplingFreqIdx (4 bits; if 15 then +24 bits), channelConfig (4 bits)
      let bitPos = 0;
      const readBits = (n: number): number => {
        let v = 0;
        for (let b = 0; b < n; b++) {
          const byteIdx = pos + (bitPos >> 3);
          if (byteIdx >= payloadEnd) return -1;
          const bit = (bytes[byteIdx] >> (7 - (bitPos & 7))) & 1;
          v = (v << 1) | bit;
          bitPos++;
        }
        return v;
      };
      let aot = readBits(5);
      if (aot === 31) aot = 32 + readBits(6);
      const freqIdx = readBits(4);
      if (freqIdx === 15) readBits(24);
      const chCfg = readBits(4);
      if (chCfg >= 1 && chCfg < AAC_CHANNEL_CONFIG_MAP.length) {
        return AAC_CHANNEL_CONFIG_MAP[chCfg];
      }
      return null;
    } else {
      pos = payloadEnd;
    }
  }
  return null;
}

/** Zero-decode ISO-BMFF / MP4 / M4A audio track channel-count probe (`moov -> trak(soun) -> stsd[/esds]`). */
async function probeMp4ChannelCount(
  file: Blob,
  headBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<number | null> {
  if (headBytes.byteLength < 12) return null;
  if (headBytes[4] !== 0x66 || headBytes[5] !== 0x74 || headBytes[6] !== 0x79 || headBytes[7] !== 0x70) return null; // 'ftyp'

  const readTopHeader = async (offset: number): Promise<{ type: number; headerLen: number; size: number } | null> => {
    if (offset + 8 > file.size || signal?.aborted) return null;
    const hdr = offset + 16 <= headBytes.byteLength
      ? headBytes.subarray(offset, offset + 16)
      : new Uint8Array(await file.slice(offset, Math.min(file.size, offset + 16)).arrayBuffer());
    if (hdr.byteLength < 8 || signal?.aborted) return null;
    const dv = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
    const size32 = dv.getUint32(0, false);
    const type = dv.getUint32(4, false);
    if (size32 === 0) return { type, headerLen: 8, size: file.size - offset };
    if (size32 === 1) {
      if (hdr.byteLength < 16) return null;
      const hi = dv.getUint32(8, false);
      const lo = dv.getUint32(12, false);
      const size64 = hi * 4294967296 + lo;
      return size64 >= 16 ? { type, headerLen: 16, size: size64 } : null;
    }
    return size32 >= 8 ? { type, headerLen: 8, size: size32 } : null;
  };

  let moovOffset = -1;
  let moovSize = 0;
  let offset = 0;
  for (let i = 0; i < 64 && offset + 8 <= file.size; i++) {
    const box = await readTopHeader(offset);
    if (!box) break;
    if (box.type === 0x6d6f6f76) { // 'moov'
      moovOffset = offset + box.headerLen;
      moovSize = box.size - box.headerLen;
      break;
    }
    if (box.size <= 0 || offset + box.size <= offset) break;
    offset += box.size;
  }
  if (moovOffset < 0 || moovSize < 8 || moovSize > MAX_MP4_MOOV_BYTES || signal?.aborted) return null;

  const moov = new Uint8Array(await file.slice(moovOffset, Math.min(file.size, moovOffset + moovSize)).arrayBuffer());
  if (signal?.aborted) return null;
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);

  const iterBoxes = (start: number, end: number, fn: (type: number, pStart: number, pEnd: number) => boolean | void) => {
    let p = start;
    let count = 0;
    while (p + 8 <= end && count++ < 512) {
      let sz = view.getUint32(p, false);
      const type = view.getUint32(p + 4, false);
      let hdrLen = 8;
      if (sz === 0) sz = end - p;
      else if (sz === 1) {
        if (p + 16 > end) break;
        sz = view.getUint32(p + 8, false) * 4294967296 + view.getUint32(p + 12, false);
        hdrLen = 16;
      }
      if (sz < hdrLen || p + sz > end) break;
      if (fn(type, p + hdrLen, p + sz) === true) return;
      p += sz;
    }
  };

  let foundChannels: number | null = null;
  iterBoxes(0, moov.byteLength, (type, trakS, trakE) => {
    if (type !== 0x7472616b) return; // 'trak'
    iterBoxes(trakS, trakE, (t2, mdiaS, mdiaE) => {
      if (t2 !== 0x6d646961) return; // 'mdia'
      let isSound = false;
      let minfRange: [number, number] | null = null;
      iterBoxes(mdiaS, mdiaE, (t3, s3, e3) => {
        if (t3 === 0x68646c72 && s3 + 12 <= e3) { // 'hdlr'
          isSound = view.getUint32(s3 + 8, false) === 0x736f756e; // 'soun'
        } else if (t3 === 0x6d696e66) { // 'minf'
          minfRange = [s3, e3];
        }
      });
      if (!isSound || !minfRange) return;
      iterBoxes(minfRange[0], minfRange[1], (t4, stblS, stblE) => {
        if (t4 !== 0x7374626c) return; // 'stbl'
        iterBoxes(stblS, stblE, (t5, stsdS, stsdE) => {
          if (t5 !== 0x73747364 || stsdS + 16 > stsdE) return; // 'stsd'
          const entryStart = stsdS + 8; // skip version/flags(4) + entryCount(4)
          if (entryStart + 28 > stsdE) return;
          const entrySize = view.getUint32(entryStart, false);
          const entryType = view.getUint32(entryStart + 4, false);
          const entryEnd = Math.min(stsdE, entryStart + entrySize);
          if (entrySize < 28 || entryStart + 28 > entryEnd) return;
          const version = view.getUint16(entryStart + 16, false);
          let stsdCh = 0;
          let childStart = entryStart + 36;
          if (version === 0) {
            if (entryStart + 36 > entryEnd) return true;
            stsdCh = view.getUint16(entryStart + 24, false);
          } else if (version === 1) {
            if (entryStart + 52 > entryEnd) return true;
            stsdCh = view.getUint16(entryStart + 24, false);
            childStart = entryStart + 52;
          } else if (version === 2) {
            // R6-2: QuickTime Sound Sample Description v2 stores `always3` at +24, float64 sampleRate at +40..47,
            // and authoritative `numAudioChannels` (u32 BE) at +48..51; never fall back to legacy +24.
            if (entryStart + 72 > entryEnd) return true;
            const v2Ch = view.getUint32(entryStart + 48, false);
            stsdCh = v2Ch >= 1 && v2Ch <= 32 ? v2Ch : 0;
            childStart = entryStart + 72;
          } else {
            return true;
          }
          // R5-1: For AAC (`mp4a`), `stsd.channelcount` is often a legacy stereo placeholder (even for 5.1/PCE streams).
          // Require an authoritative `esds` AudioSpecificConfig `channelConfiguration` (1..7); if missing or 0 (PCE),
          // leave unresolved (`null`) so bounded decode fallback or safe rejection handles it instead of truncating to 2ch.
          if (entryType === 0x6d703461) { // 'mp4a'
            let esdsCh: number | null = null;
            if (childStart + 8 <= entryEnd) {
              iterBoxes(childStart, entryEnd, (ct, cs, ce) => {
                if (ct === 0x65736473) { // 'esds'
                  esdsCh = parseEsdsChannels(moov, cs, ce);
                  return true;
                }
              });
            }
            if (esdsCh !== null && esdsCh >= 1 && esdsCh <= 32) {
              foundChannels = esdsCh;
            }
            return true;
          }
          // Uncompressed PCM sample entries (`lpcm`, `sowt`, `twos`, `fl32`, `fl64`, `in24`, `in32`, `raw `) carry authoritative stsd counts.
          const isUncompressedPcm = entryType === 0x6c70636d || entryType === 0x736f7774 || entryType === 0x74776f73
            || entryType === 0x666c3332 || entryType === 0x666c3634 || entryType === 0x696e3234
            || entryType === 0x696e3332 || entryType === 0x72617720;
          if (isUncompressedPcm && stsdCh >= 1 && stsdCh <= 32) {
            foundChannels = stsdCh;
            return true;
          }
        });
        return foundChannels !== null;
      });
      return foundChannels !== null;
    });
    return foundChannels !== null;
  });

  return foundChannels;
}

/**
 * Determine the ACTUAL media channel count (`1..32`) of a program audio file without relying on `AudioNode.channelCount`
 * (which the Web Audio spec fixes to 2 on `MediaElementAudioSourceNode` regardless of underlying media width).
 *
 * Uses zero-decode container header probes (WAV/FLAC/Ogg/MP3/MP4) first. Fallback `decodeAudioData()` requires a
 * trustworthy finite duration establishing `duration * sampleRate * 32ch * 4B <= 32 MiB` (mathematical ceiling across
 * ALL Web Audio channel counts, R4-1) and serializes per `AudioContext` across session restarts (R4-2).
 */
export async function detectMediaChannelCount(
  file: Blob | File | null | undefined,
  ctx: AudioContext,
  signal?: AbortSignal,
  durationSec?: number,
): Promise<number | null> {
  if (!file || signal?.aborted) return null;
  try {
    const headerSlice = new Uint8Array(await file.slice(0, Math.min(file.size, 8192)).arrayBuffer());
    if (signal?.aborted) return null;
    const wavCh = probeWavChannelCount(headerSlice);
    if (wavCh !== null) return wavCh;
    const flacCh = probeFlacChannelCount(headerSlice);
    if (flacCh !== null) return flacCh;
    const oggCh = probeOggChannelCount(headerSlice);
    if (oggCh !== null) return oggCh;
    const mp3Ch = await probeMp3ChannelCount(file, headerSlice, signal);
    if (signal?.aborted) return null;
    if (mp3Ch !== null) return mp3Ch;
    const mp4Ch = await probeMp4ChannelCount(file, headerSlice, signal);
    if (signal?.aborted) return null;
    if (mp4Ch !== null) return mp4Ch;

    if (file.size > 0 && typeof ctx.decodeAudioData === 'function') {
      // R4-1: Require finite positive duration & bound worst-case supported-channel (32-ch float32) PCM <= 32 MiB.
      const hasDuration = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
      if (!hasDuration) return null;
      const sr = Number.isFinite(ctx.sampleRate) && ctx.sampleRate > 0 ? ctx.sampleRate : 48_000;
      const worstCasePcmBytes = durationSec * sr * MAX_WEB_AUDIO_CHANNELS * 4;
      if (worstCasePcmBytes > MAX_PROBE_DECODED_PCM_BYTES || file.size > MAX_PROBE_DECODED_PCM_BYTES) {
        return null;
      }

      // R4-2: Strictly serialize fallback `decodeAudioData()` per `AudioContext` across session stop/restart generations.
      const prevTail = contextDecodeTail.get(ctx) ?? Promise.resolve();
      let releaseTurn!: () => void;
      const myTurn = new Promise<void>((r) => { releaseTurn = r; });
      const nextTail = prevTail.then(() => myTurn);
      contextDecodeTail.set(ctx, nextTail);

      try {
        await prevTail;
        if (signal?.aborted) return null;
        const buf = await file.arrayBuffer();
        if (signal?.aborted) return null;
        const decoded = await ctx.decodeAudioData(buf);
        if (signal?.aborted) return null;
        const ch = decoded?.numberOfChannels;
        return typeof ch === 'number' && Number.isInteger(ch) && ch >= 1 && ch <= 32 ? ch : null;
      } finally {
        releaseTurn();
        if (contextDecodeTail.get(ctx) === nextTail) {
          contextDecodeTail.delete(ctx);
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Separate `ltcChannel` out of a live `AudioEngine` program playback graph:
 *  - Routes ONLY `splitter[ltcChannel]` → `workletNode` (input 0, channel 0) when `ltcChannel < mediaChannelCount`.
 *  - Routes ONLY remaining non-LTC channels `0..mediaChannelCount-1` → `merger` → `masterGain` (1 kept channel mirrors
 *    to L/R mono; 0 kept channels = LTC-only mono file → silent at speakers & live FFT analyser).
 *  - Rebinds cleanly when `AudioEngine` loads a replacement file while armed, keeping replacement LTC off `masterGain`.
 *  - Retains the latest committed `(node, masterGain)` immediately during pending/failed probes so `restore()` NEVER
 *    leaves program audio permanently silent (R3-3).
 */
interface ProgramSplitterBridge {
  rewire(nextLtcChannel: number): void;
  attachSource(node: AudioNode, masterGain: AudioNode, mediaChannelCount: number, isReplacement?: boolean): void;
  setPendingSource(node: AudioNode, masterGain: AudioNode): void;
  isAttached(): boolean;
  restore(): void;
}

function createProgramChannelSeparator(
  ctx: AudioContext,
  workletNode: AudioNode,
  initialChannel: number,
): ProgramSplitterBridge {
  let currentNode: AudioNode | null = null;
  let currentMaster: AudioNode | null = null;
  let currentMediaChannels = 0;
  let ltcCh = clampChannel(initialChannel);
  let splitter: ChannelSplitterNode | null = null;
  let merger: ChannelMergerNode | null = null;
  let detached = false;

  const disconnectSplitter = () => {
    if (splitter) {
      if (currentNode) {
        try { currentNode.disconnect(splitter); } catch { /* ignore */ }
      }
      try { splitter.disconnect(); } catch { /* ignore */ }
      splitter = null;
    }
    if (merger) {
      try { merger.disconnect(); } catch { /* ignore */ }
      merger = null;
    }
  };

  const wireCurrent = () => {
    disconnectSplitter();
    if (detached || !currentNode || !currentMaster || currentMediaChannels < 1) return;
    const width = Math.min(32, Math.max(1, currentMediaChannels));
    const splitterOutputs = Math.min(32, Math.max(width, ltcCh + 1));
    splitter = ctx.createChannelSplitter(splitterOutputs);
    try {
      currentNode.channelInterpretation = 'discrete';
    } catch { /* some nodes/mocks are read-only */ }
    currentNode.connect(splitter);

    // Route ONLY the selected LTC channel into the silent decoder (input 0, channel 0) if present in the file.
    if (ltcCh < width) {
      splitter.connect(workletNode, ltcCh, 0);
    }

    // Route ONLY remaining non-LTC channels `0..width-1` to `masterGain` (speakers + live FFT analyser).
    const kept: number[] = [];
    for (let c = 0; c < width; c++) {
      if (c !== ltcCh) kept.push(c);
    }
    if (kept.length === 1) {
      merger = ctx.createChannelMerger(2);
      splitter.connect(merger, kept[0], 0);
      splitter.connect(merger, kept[0], 1);
      merger.connect(currentMaster);
    } else if (kept.length >= 2) {
      merger = ctx.createChannelMerger(kept.length);
      for (let out = 0; out < kept.length; out++) {
        splitter.connect(merger, kept[out], out);
      }
      merger.connect(currentMaster);
    }
    // kept.length === 0 (1-channel LTC-only): nothing connects to `masterGain` -> bit-exact silence at speakers & FFT!
  };

  return {
    attachSource(node, masterGain, mediaChannelCount, isReplacement = false) {
      if (detached) return;
      disconnectSplitter();
      currentNode = node;
      currentMaster = masterGain;
      currentMediaChannels = Math.max(1, Math.min(32, Math.floor(mediaChannelCount)));
      // For an existing file already connected to masterGain, remove its direct link; replacements arrive unconnected.
      if (!isReplacement) {
        try { node.disconnect(masterGain); } catch { /* ignore */ }
      }
      wireCurrent();
    },
    setPendingSource(node, masterGain) {
      if (detached) return;
      disconnectSplitter();
      // Disconnect any direct path on reused-element swaps (R3-4), while retaining `(node, masterGain)` so `restore()`
      // always reconnects the latest committed file if RX stops mid-probe or if probing fails (R3-3).
      try { node.disconnect(masterGain); } catch { /* ignore */ }
      currentNode = node;
      currentMaster = masterGain;
      currentMediaChannels = 0;
    },
    isAttached() {
      return !detached && splitter !== null;
    },
    rewire(nextLtcChannel) {
      ltcCh = clampChannel(nextLtcChannel);
      if (!detached) wireCurrent();
    },
    restore() {
      if (detached) return;
      detached = true;
      disconnectSplitter();
      if (currentNode && currentMaster) {
        try { currentNode.connect(currentMaster); } catch { /* ignore if file was already released */ }
      }
      currentNode = null;
      currentMaster = null;
      currentMediaChannels = 0;
    },
  };
}

/**
 * Start a session-only receive-only Audio LTC listener.
 * Always called from an explicit user click (OFF by default, never persisted, never auto-armed).
 */
export async function startLtcLiveSession(options: LtcLiveSessionOptions): Promise<LtcLiveSession> {
  const signal = options.signal;
  if (signal?.aborted) throw makeAbortError();

  const Ctor = (globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  }).AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  const useProgramGraph = options.source === 'program-audio-channel' && Boolean(options.programAudioGraph);
  if (options.source === 'program-audio-channel' && !useProgramGraph && !options.programAudioElement) {
    throw new Error('Load a program audio file first to decode LTC from a program audio channel.');
  }
  if (!useProgramGraph && !Ctor) {
    throw new Error('Web Audio AudioContext is unavailable in this environment.');
  }

  interface PendingProgramSource {
    readonly node: AudioNode;
    readonly masterGain: AudioNode;
    readonly file: Blob | File | null | undefined;
    readonly durationSec?: number;
    readonly explicitChannelCount?: number;
    readonly isReplacement: boolean;
    readonly version: number;
  }

  let currentChannel = clampChannel(options.channel);
  let latencyCompensationMs = clampLatency(options.latencyCompensationMs ?? 0);
  let active = true;
  let cleanedUp = false;
  let cleanupPromise: Promise<void> | null = null;
  let routeGen = 0;
  let ownedCtx: AudioContext | null = null;
  let ownedStream: MediaStream | null = null;
  let sourceNode: AudioNode | null = null;
  let programBridge: ProgramSplitterBridge | null = null;
  let worklet: LtcWorkletHandle | null = null;
  let routeSetter: ProgramAudioGraphRef['setRoute'] | null = null;
  let activeProbeAbort: AbortController | null = null;
  let activeProbePromise: Promise<unknown> | null = null;
  let ownsDirectRestore = false;
  let probeRunning = false;
  let queuedProbe: PendingProgramSource | null = null;
  let attachedNode: AudioNode | null = null;
  let attachedFile: Blob | File | null | undefined = null;
  let latestProgramSource: PendingProgramSource | null = useProgramGraph
    ? {
        node: options.programAudioGraph!.node,
        masterGain: options.programAudioGraph!.masterGain,
        file: options.programAudioGraph!.file,
        durationSec: options.programAudioGraph!.durationSec,
        explicitChannelCount: options.programAudioGraph!.channelCount,
        isReplacement: false,
        version: 0,
      }
    : null;

  const ctx: AudioContext = useProgramGraph ? options.programAudioGraph!.ctx : new Ctor!();
  if (!useProgramGraph) ownedCtx = ctx;

  /** Run a tracked channel probe so `cleanup()` always awaits any in-flight decode before releasing `busy` (R4-2). */
  const runTrackedProbe = (
    file: Blob | File | null | undefined,
    probeCtx: AudioContext,
    probeSignal: AbortSignal,
    durationSec?: number,
  ): Promise<number | null> => {
    const p = detectMediaChannelCount(file, probeCtx, probeSignal, durationSec);
    activeProbePromise = p;
    void p.finally(() => {
      if (activeProbePromise === p) activeProbePromise = null;
    });
    return p;
  };

  // R3-2: Serialize & coalesce replacement probes so rapid replacements NEVER launch concurrent `decodeAudioData()` calls.
  const drainReplacementProbes = async () => {
    if (probeRunning) return;
    probeRunning = true;
    try {
      while (!cleanedUp && active && programBridge && queuedProbe) {
        const req = queuedProbe;
        queuedProbe = null;
        const probeAc = new AbortController();
        activeProbeAbort = probeAc;
        const chCount = await runTrackedProbe(req.file, ctx, probeAc.signal, req.durationSec);
        if (activeProbeAbort === probeAc) activeProbeAbort = null;
        if (cleanedUp || !active || !programBridge) return;
        // Skip stale result if a newer replacement arrived while awaiting; loop to probe the latest queued source.
        if (req.version !== routeGen || queuedProbe) continue;
        if (chCount !== null) {
          attachedNode = req.node;
          attachedFile = req.file;
          programBridge.attachSource(req.node, req.masterGain, chCount, true);
          worklet?.configure({ channel: 0, reset: true });
        } else if (!Number.isNaN(req.durationSec)) {
          options.onError?.('Loaded audio file channel count could not be determined; LTC separation kept speakers muted.');
        }
      }
    } finally {
      probeRunning = false;
      if (!cleanedUp && active && programBridge && queuedProbe) {
        void drainReplacementProbes();
      }
    }
  };

  // R2-5 & R4-2: Restore routing synchronously, then return a shared cleanup promise tracking BOTH `ctx.close()` AND
  // any in-flight `decodeAudioData()` probe so `stop()` keeps `busy: true` until resources actually settle.
  const cleanup = (): Promise<void> => {
    if (cleanupPromise) return cleanupPromise;
    cleanedUp = true;
    active = false;
    routeGen++;
    queuedProbe = null;
    if (activeProbeAbort) {
      const ac = activeProbeAbort;
      activeProbeAbort = null;
      ac.abort();
    }
    if (routeSetter) {
      try { routeSetter(null); } catch { /* ignore */ }
      routeSetter = null;
    }
    if (programBridge) {
      programBridge.restore();
      programBridge = null;
      ownsDirectRestore = false;
    } else if (ownsDirectRestore && latestProgramSource) {
      // R7-2 / R3-1 / R3-3: Restore direct `node -> masterGain` if startup aborted/failed after muting initial or replacement source.
      ownsDirectRestore = false;
      try { latestProgramSource.node.connect(latestProgramSource.masterGain); } catch { /* ignore */ }
    }
    latestProgramSource = null;
    try { sourceNode?.disconnect(); } catch { /* ignore */ }
    sourceNode = null;
    worklet?.dispose();
    worklet = null;
    if (ownedStream) {
      stopMediaTracks(ownedStream);
      ownedStream = null;
    }
    const toClose = ownedCtx;
    ownedCtx = null;
    const waitList: Promise<void>[] = [];
    if (activeProbePromise) {
      waitList.push(activeProbePromise.then(() => {}, () => {}));
    }
    if (toClose && toClose.state !== 'closed') {
      waitList.push(toClose.close().catch(() => {}));
    }
    cleanupPromise = waitList.length > 0 ? Promise.all(waitList).then(() => {}) : Promise.resolve();
    options.onTeardown?.(cleanupPromise);
    return cleanupPromise;
  };

  const onAbort = () => {
    void cleanup();
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const checkAborted = async () => {
    if (signal?.aborted || cleanedUp) {
      await cleanup();
      throw makeAbortError();
    }
  };

  // R7-2 & R3-1: Synchronously isolate the initial program source AND register replacement interception BEFORE the
  // first `await` so neither the initial file nor any startup replacement ever leaks raw LTC to speakers/analyser.
  if (useProgramGraph) {
    const g = options.programAudioGraph!;
    try { g.node.disconnect(g.masterGain); } catch { /* ignore */ }
    ownsDirectRestore = true;
    if (g.setRoute) {
      routeSetter = g.setRoute;
      g.setRoute((nextCtx, nextNode, nextMaster, nextFile, nextDurationSec) => {
        if (!active || cleanedUp || nextCtx !== ctx) {
          try { nextNode.connect(nextMaster); } catch { /* ignore */ }
          return;
        }
        // R5-2: Ignore post-metadata follow-up notification when the exact same `(node, file)` already attached via header probe.
        if (programBridge?.isAttached() && attachedNode === nextNode && attachedFile === nextFile) {
          return;
        }
        const nextVersion = ++routeGen;
        const nextReq: PendingProgramSource = {
          node: nextNode,
          masterGain: nextMaster,
          file: nextFile,
          durationSec: nextDurationSec,
          isReplacement: true,
          version: nextVersion,
        };
        latestProgramSource = nextReq;
        attachedNode = null;
        attachedFile = null;
        // Abort any in-flight initial or replacement probe immediately (coalescing rapid replacements).
        if (activeProbeAbort) {
          const ac = activeProbeAbort;
          activeProbeAbort = null;
          ac.abort();
        }
        if (programBridge) {
          // R3-3 / R3-4: Detach old splitter, silence reused-element direct path, and retain `(nextNode, nextMaster)` for restore().
          programBridge.setPendingSource(nextNode, nextMaster);
          worklet?.configure({ channel: 0, reset: true });
          queuedProbe = nextReq;
          void drainReplacementProbes();
        } else {
          // Replacement arrived during startup before `programBridge` exists: keep muted until startup attaches.
          try { nextNode.disconnect(nextMaster); } catch { /* ignore */ }
          ownsDirectRestore = true;
        }
      });
    }
  }

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    await checkAborted();

    let workletChannel = currentChannel;

    if (options.source === 'external-input') {
      let stream = options.mediaStream ?? null;
      if (!stream) {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Audio input capture (getUserMedia) is unavailable in this browser context.');
        }
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: { ideal: Math.max(2, Math.min(32, currentChannel + 1)) },
          },
          video: false,
        });
        if (signal?.aborted || cleanedUp) {
          stopMediaTracks(acquired);
          await cleanup();
          throw makeAbortError();
        }
        stream = acquired;
        ownedStream = acquired;
      }
      sourceNode = ctx.createMediaStreamSource(stream);
    } else if (useProgramGraph) {
      workletChannel = 0;
    } else {
      const el = options.programAudioElement;
      if (!el) {
        throw new Error('Load a program audio file first to decode LTC from a program audio channel.');
      }
      const captureFn = (el as HTMLMediaElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream }).captureStream
        ?? (el as HTMLMediaElement & { mozCaptureStream?: () => MediaStream }).mozCaptureStream;
      if (typeof captureFn !== 'function') {
        throw new Error('Live program-audio LTC channel capture is unsupported without an active AudioEngine graph or captureStream().');
      }
      const captured = captureFn.call(el);
      if (signal?.aborted || cleanedUp) {
        stopMediaTracks(captured);
        await cleanup();
        throw makeAbortError();
      }
      ownedStream = captured;
      sourceNode = ctx.createMediaStreamSource(captured);
    }

    await checkAborted();

    const onWorkletFrame = (msg: LtcWorkletFrameMessage) => {
      if (!active || cleanedUp) return;
      const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
      const tcAtEndMs = advanceLtcFrameEndMs(msg.ms, msg.fps, msg.reverse);
      const hostMs = mapSampleFrameToHostMs(
        msg.frameEndSample,
        ctx.sampleRate,
        ts,
        latencyCompensationMs,
        performance.now(),
        ctx.currentTime,
      );
      options.onFrame({
        ms: tcAtEndMs,
        fps: msg.fps,
        dropFrame: msg.dropFrame,
        reverse: msg.reverse,
        hostMs,
        signalDb: msg.signalDb,
      });
    };

    const { createLtcWorkletHandle } = await import('./ltcWorklet');
    await checkAborted();

    // R2-3: Hold returned worklet handle locally until post-await cancellation is verified; dispose immediately if aborted!
    const createdWorklet = await createLtcWorkletHandle(ctx, {
      channel: workletChannel,
      frameRate: options.frameRate,
      signal,
      onFrame: onWorkletFrame,
    });
    if (signal?.aborted || cleanedUp) {
      createdWorklet.dispose();
      await cleanup();
      throw makeAbortError();
    }
    worklet = createdWorklet;

    if (useProgramGraph) {
      // R3-1 / R2-2: Probe and attach the LATEST committed source (looping if a file swap occurs mid-probe).
      while (true) {
        await checkAborted();
        const target = latestProgramSource!;
        let chCount: number | null;
        if (
          typeof target.explicitChannelCount === 'number'
          && Number.isInteger(target.explicitChannelCount)
          && target.explicitChannelCount >= 1
          && target.explicitChannelCount <= 32
        ) {
          chCount = target.explicitChannelCount;
        } else {
          const probeAc = new AbortController();
          activeProbeAbort = probeAc;
          chCount = await runTrackedProbe(target.file, ctx, probeAc.signal, target.durationSec);
          if (activeProbeAbort === probeAc) activeProbeAbort = null;
        }
        await checkAborted();
        // If a newer replacement arrived during the probe, loop cleanly and attach ONLY the latest source.
        if (target.version !== routeGen) continue;
        // R7-1 / R6-1: If a reused-element swap is still loading metadata (`durationSec = NaN`), keep the session
        // armed in a muted pending state with `setRoute` retained (never timing out into unseparated speaker audio);
        // follow-up `fileRoute(..., element.duration)` will probe & attach, and explicit disarm restores direct audio.
        if (chCount === null && Number.isNaN(target.durationSec)) {
          programBridge = createProgramChannelSeparator(ctx, worklet.node, currentChannel);
          ownsDirectRestore = false;
          programBridge.setPendingSource(target.node, target.masterGain);
          break;
        }
        if (chCount === null) {
          throw new Error('Unable to determine the channel count of the loaded program audio file for safe LTC channel separation.');
        }
        programBridge = createProgramChannelSeparator(ctx, worklet.node, currentChannel);
        ownsDirectRestore = false;
        attachedNode = target.node;
        attachedFile = target.file;
        programBridge.attachSource(target.node, target.masterGain, chCount, true);
        break;
      }
    } else if (sourceNode) {
      sourceNode.connect(worklet.node);
    }
  } catch (err) {
    signal?.removeEventListener('abort', onAbort);
    await cleanup();
    throw err;
  }

  signal?.removeEventListener('abort', onAbort);

  return {
    get active() {
      return active && !cleanedUp;
    },
    source: options.source,
    configure(patch) {
      if (!active || cleanedUp) return;
      if (patch.latencyCompensationMs !== undefined && Number.isFinite(patch.latencyCompensationMs)) {
        latencyCompensationMs = clampLatency(patch.latencyCompensationMs);
      }
      if (patch.channel !== undefined && Number.isFinite(patch.channel)) {
        const nextCh = clampChannel(patch.channel);
        if (nextCh !== currentChannel) {
          currentChannel = nextCh;
          if (programBridge) {
            programBridge.rewire(nextCh);
            worklet?.configure({ channel: 0, reset: true, frameRate: patch.frameRate });
            return;
          }
        }
      }
      worklet?.configure({
        ...(patch.channel !== undefined && !programBridge ? { channel: currentChannel } : {}),
        ...(patch.frameRate !== undefined ? { frameRate: patch.frameRate } : {}),
      });
    },
    stop() {
      return cleanup();
    },
  };
}

export type LtcLivePhase = 'off' | 'starting' | 'active' | 'stopping';

export interface LtcLiveUiState {
  readonly phase: LtcLivePhase;
  readonly enabled: boolean;
  /** True while starting, active, or stopping (blocks offline export until teardown fully completes). */
  readonly busy: boolean;
  readonly source: AudioLtcConfig['source'];
  /** True while live LTC is starting or active on the program audio channel (must never seek/stop itself). */
  readonly audioMaster: boolean;
  /** Exact active live session configuration while armed/starting so reopening the drawer stays synced. */
  readonly config: AudioLtcConfig | null;
  readonly error: string | null;
  readonly signalDb: number | null;
}

export interface LtcLiveController {
  setEnabled(
    enabled: boolean,
    config?: Partial<AudioLtcConfig>,
    opts?: {
      mediaStream?: MediaStream;
      programAudioGraph?: ProgramAudioGraphRef | null;
      programAudioElement?: HTMLMediaElement | null;
    },
  ): Promise<void>;
  configure(patch: Partial<AudioLtcConfig>): void;
  stop(): Promise<void>;
}

/**
 * Lazy session-only Audio LTC controller shared between `ShowControlDrawer` and `useShowControl`.
 * Owns cancellable startup, shared teardown promises, pending-config reconciliation, and `TimecodeEvent` formatting.
 */
export function createLtcLiveController(deps: {
  readonly isShowControlEnabled: () => boolean;
  readonly getDefaultFrameRate: () => SmpteFrameRate;
  readonly onTimecode: (event: TimecodeEvent) => void;
  readonly onState: (state: LtcLiveUiState) => void;
}): LtcLiveController {
  let session: LtcLiveSession | null = null;
  let pendingAbort: AbortController | null = null;
  let pendingStartPromise: Promise<void> | null = null;
  let teardownPromise: Promise<void> | null = null;
  let gen = 0;
  let lastDbUiMs = 0;
  let activeConfig: AudioLtcConfig | null = null;
  let currentSource: AudioLtcConfig['source'] = 'external-input';

  const emit = (
    phase: LtcLivePhase,
    source: AudioLtcConfig['source'],
    config: AudioLtcConfig | null,
    error: string | null,
    signalDb: number | null,
  ) => {
    const enabled = phase === 'active';
    const busy = phase !== 'off';
    deps.onState({
      phase,
      enabled,
      busy,
      source,
      audioMaster: (phase === 'starting' || phase === 'active') && source === 'program-audio-channel',
      config,
      error,
      signalDb,
    });
  };

  /** Begin or join teardown of any active session or in-flight teardown, keeping `teardownPromise` accurate (R2-5). */
  const trackTeardown = (p: Promise<void>) => {
    const prevTd = teardownPromise;
    const combined = prevTd ? Promise.all([prevTd, p]).then(() => {}) : p.catch(() => {});
    teardownPromise = combined;
    void combined.finally(() => {
      if (teardownPromise === combined) teardownPromise = null;
    });
    return combined;
  };

  const drainTeardown = (): Promise<void> => {
    if (pendingAbort) {
      const ac = pendingAbort;
      pendingAbort = null;
      // Aborting fires `onAbort -> cleanup() -> onTeardown -> trackTeardown(cleanupPromise)` synchronously!
      ac.abort();
    }
    const prev = session;
    session = null;
    if (prev) {
      trackTeardown(prev.stop().catch(() => {}));
    }
    return teardownPromise ?? Promise.resolve();
  };

  const stop = async () => {
    const myGen = ++gen;
    const hadWork = Boolean(session || teardownPromise || pendingAbort);
    activeConfig = null;
    if (hadWork) {
      emit('stopping', currentSource, null, null, null);
    }
    const pending = drainTeardown();
    await pending;
    // R2-5 & #2: Only publish `off` if no newer generation started AND no other teardown is still in flight.
    if (myGen === gen && !teardownPromise && !session) {
      emit('off', currentSource, null, null, null);
    }
  };

  return {
    async setEnabled(enabled, config, opts) {
      const myGen = ++gen;
      if (!enabled || !deps.isShowControlEnabled()) {
        activeConfig = null;
        if (session || teardownPromise || pendingAbort) {
          emit('stopping', currentSource, null, null, null);
        }
        await drainTeardown();
        if (myGen === gen && !teardownPromise && !session) {
          emit('off', currentSource, null, null, null);
        }
        return;
      }

      // Initiate synchronous teardown (disconnect nodes, restore program bridge, stop tracks, start ctx.close())
      // without blocking a new session start on a prior external context's slow close(); `teardownPromise` still
      // tracks that close so any subsequent `stop()` awaits every outstanding context (`R2-5` + `R1 #2`).
      void drainTeardown();
      if (myGen !== gen || !deps.isShowControlEnabled()) return;

      const resolved: AudioLtcConfig = {
        source: config?.source ?? 'external-input',
        channel: clampChannel(config?.channel ?? 0),
        frameRate: config?.frameRate ?? deps.getDefaultFrameRate(),
        latencyCompensationMs: clampLatency(config?.latencyCompensationMs ?? 0),
      };
      currentSource = resolved.source;
      activeConfig = resolved;

      const ac = new AbortController();
      pendingAbort = ac;
      emit('starting', resolved.source, resolved, null, null);

      const startWork = (async () => {
        try {
          const created = await startLtcLiveSession({
            source: resolved.source,
            channel: resolved.channel,
            frameRate: resolved.frameRate,
            latencyCompensationMs: resolved.latencyCompensationMs,
            mediaStream: opts?.mediaStream,
            programAudioGraph: opts?.programAudioGraph,
            programAudioElement: opts?.programAudioElement,
            signal: ac.signal,
            onTeardown: (p) => { trackTeardown(p); },
            onFrame: (ev) => {
              if (myGen !== gen || !deps.isShowControlEnabled()) return;
              const nowUi = performance.now();
              if (nowUi - lastDbUiMs >= 200) {
                lastDbUiMs = nowUi;
                emit('active', resolved.source, activeConfig, null, Math.round(ev.signalDb));
              }
              const tc = msToSmpte(ev.ms, ev.fps);
              deps.onTimecode({
                source: 'ltc',
                kind: 'timecode',
                ms: ev.ms,
                fps: ev.fps,
                hours: tc.hours,
                minutes: tc.minutes,
                seconds: tc.seconds,
                frames: tc.frames,
                reverse: ev.reverse || undefined,
                hostMs: ev.hostMs,
                at: Date.now(),
              });
            },
            onError: (msg) => {
              if (myGen === gen) emit('active', resolved.source, activeConfig, msg, null);
            },
          });
          if (pendingAbort === ac) pendingAbort = null;
          if (myGen !== gen || !deps.isShowControlEnabled()) {
            await created.stop();
            return;
          }
          // R2-4: Apply any channel/rate/latency edits made while startup was pending BEFORE publishing active!
          const desired = activeConfig ?? resolved;
          if (
            desired.channel !== resolved.channel
            || desired.frameRate !== resolved.frameRate
            || (desired.latencyCompensationMs ?? 0) !== (resolved.latencyCompensationMs ?? 0)
          ) {
            created.configure({
              channel: desired.channel,
              frameRate: desired.frameRate,
              latencyCompensationMs: desired.latencyCompensationMs,
            });
          }
          session = created;
          emit('active', desired.source, desired, null, null);
        } catch (err) {
          if (pendingAbort === ac) pendingAbort = null;
          if (myGen === gen) {
            activeConfig = null;
            const isAbort = err instanceof Error && err.name === 'AbortError';
            const msg = isAbort ? null : (err instanceof Error ? err.message : 'Failed to start Audio LTC input.');
            // R3-5: Keep `stopping`/`busy: true` while any older tracked teardown is still closing, then emit `off`.
            if (teardownPromise) {
              emit('stopping', resolved.source, null, msg, null);
              while (myGen === gen && teardownPromise) {
                await teardownPromise;
              }
            }
            if (myGen === gen && !teardownPromise && !session) {
              emit('off', resolved.source, null, msg, null);
            }
          }
        }
      })();
      pendingStartPromise = startWork;
      await startWork;
      if (pendingStartPromise === startWork) pendingStartPromise = null;
    },
    configure(patch) {
      if (!activeConfig) return;
      const next: AudioLtcConfig = {
        ...activeConfig,
        ...(patch.channel !== undefined ? { channel: clampChannel(patch.channel) } : {}),
        ...(patch.frameRate !== undefined ? { frameRate: patch.frameRate } : {}),
        ...(patch.latencyCompensationMs !== undefined ? { latencyCompensationMs: clampLatency(patch.latencyCompensationMs) } : {}),
      };
      activeConfig = next;
      session?.configure({
        channel: patch.channel,
        frameRate: patch.frameRate,
        latencyCompensationMs: patch.latencyCompensationMs,
      });
      if (session?.active) {
        emit('active', next.source, next, null, null);
      } else if (pendingAbort) {
        emit('starting', next.source, next, null, null);
      }
    },
    stop,
  };
}
