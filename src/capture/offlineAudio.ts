import type { AudioMetrics } from '../types/show';
import {
  analyserSmoothingForDt,
  computeAudioMetrics,
  createAudioMetricsState,
  resetAudioMetricsState,
  type AudioMetricsContext,
  type AudioMetricsState,
} from '../audio/audioMetrics';
import { DemoScore } from '../audio/demoScore';
import { DEMO_TOTAL_STEPS, getDemoPosition } from '../data/demoShow';
import { getDemoTrackPosition, type DemoTrackMap } from '../data/demoTrack';
import type { BeatGrid } from '../audio/tempoEngine';

/**
 * Wave E4a (`EL8` / `EL10`): Deterministic offline audio preparation & pure-JS Web Audio FFT analyzer.
 *
 * - Enforces an explicit decoded-PCM memory ceiling (`<= 256 MiB`, ~10 min stereo f32 @ 48 kHz) BEFORE
 *   allocating buffers so long exports fail honestly instead of OOMing.
 * - Pre-schedules the seeded-LCG `DemoScore` on an `OfflineAudioContext` for deterministic offline synth audio,
 *   or decodes uploaded/setlist audio bytes via `decodeAudioData`.
 * - Runs a pure-JS W3C Web Audio-spec Blackman/512-FFT analyzer (`minDecibels = -100`, `maxDecibels = -30`,
 *   exact `analyserSmoothingForDt(dt)` temporal smoothing) directly over decoded PCM at exact frame timestamps,
 *   eliminating `128`-sample `OfflineAudioContext.suspend()` quantum jitter while matching Chromium `AnalyserNode`
 *   byte bins within `±1`.
 * - Strictly capture-only (0 B in `xr-show.html` and `index.html` static closures).
 */

export const OFFLINE_AUDIO_SENTINEL = 'stageforge.offlineAudio.v1';
export const OFFLINE_PCM_MAX_BYTES = 256 * 1024 * 1024;
export const OFFLINE_DEFAULT_SAMPLE_RATE = 48_000;
export const OFFLINE_FFT_SIZE = 512;
export const OFFLINE_BIN_COUNT = OFFLINE_FFT_SIZE >> 1; // 256
export const OFFLINE_MIN_DECIBELS = -100;
export const OFFLINE_MAX_DECIBELS = -30;

export interface OfflinePcmTrack {
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly length: number;
  readonly durationMs: number;
  readonly channels: readonly Float32Array[];
  readonly mono: Float32Array;
  readonly byteLength: number;
}

/** Resident Float32 buffer count for an OfflinePcmTrack (1-ch shares `mono === channels[0]`; multi-ch allocates `channels + mono`). */
export function residentPcmBufferCount(numberOfChannels: number): number {
  const ch = Math.max(0, Math.floor(numberOfChannels));
  return ch > 1 ? ch + 1 : ch;
}

/** Exact Float32 PCM byte footprint for `(channels, frameCount)`. */
export function estimatePcmBytes(numberOfChannels: number, frameCount: number): number {
  const ch = Math.max(0, Math.floor(numberOfChannels));
  const frames = Math.max(0, Math.ceil(frameCount));
  return ch * frames * Float32Array.BYTES_PER_ELEMENT;
}

/** Fail honestly BEFORE allocating PCM buffers that would exceed the 256 MiB offline audio cap. */
export function assertPcmMemoryBudget(
  numberOfChannels: number,
  frameCount: number,
  maxBytes = OFFLINE_PCM_MAX_BYTES,
): number {
  if (!Number.isFinite(numberOfChannels) || numberOfChannels < 1 || !Number.isFinite(frameCount) || frameCount < 1) {
    throw new Error('Offline audio track must have at least 1 channel and 1 sample.');
  }
  const bytes = estimatePcmBytes(numberOfChannels, frameCount);
  if (bytes > maxBytes) {
    const reqMiB = (bytes / (1024 * 1024)).toFixed(1);
    const capMiB = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(
      `Decoded offline audio (${reqMiB} MiB) exceeds the ${capMiB} MiB memory ceiling. Trim the show duration or use a shorter audio clip.`,
    );
  }
  return bytes;
}

function buildMonoMixdown(channels: readonly Float32Array[], length: number): Float32Array {
  if (channels.length === 1) {
    return channels[0];
  }
  const mono = new Float32Array(length);
  const inv = 1 / channels.length;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let c = 0; c < channels.length; c++) sum += channels[c][i];
    mono[i] = sum * inv;
  }
  return mono;
}

/** Build a validated `OfflinePcmTrack` with Web Audio mono average downmix from raw Float32 channels. */
export function createOfflinePcmTrackFromChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
  maxBytes = OFFLINE_PCM_MAX_BYTES,
): OfflinePcmTrack {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new Error(`Invalid offline audio sample rate: ${sampleRate}`);
  }
  if (channels.length === 0 || channels[0].length === 0) {
    throw new Error('Offline audio track has no PCM samples.');
  }
  const length = channels[0].length;
  for (let c = 1; c < channels.length; c++) {
    if (channels[c].length !== length) {
      throw new Error('All offline audio channels must have equal sample length.');
    }
  }
  const byteLength = assertPcmMemoryBudget(residentPcmBufferCount(channels.length), length, maxBytes);
  const copied: Float32Array[] = channels.map((ch) => new Float32Array(ch));
  const mono = buildMonoMixdown(copied, length);
  return {
    sampleRate,
    numberOfChannels: copied.length,
    length,
    durationMs: (length / sampleRate) * 1000,
    channels: copied,
    mono,
    byteLength,
  };
}

/**
 * Convert a decoded Web Audio `AudioBuffer` into a budget-checked `OfflinePcmTrack`.
 * Reuses `AudioBuffer.getChannelData` views directly (avoiding a redundant 2× channel copy, L1).
 */
export function decodeAudioBufferToPcm(
  buffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  maxBytes = OFFLINE_PCM_MAX_BYTES,
): OfflinePcmTrack {
  const byteLength = assertPcmMemoryBudget(residentPcmBufferCount(buffer.numberOfChannels), buffer.length, maxBytes);
  const channels: Float32Array[] = [];
  const seenBuffers = new Set<ArrayBufferLike>();
  let backingBytes = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    channels.push(ch);
    if (!seenBuffers.has(ch.buffer)) {
      seenBuffers.add(ch.buffer);
      backingBytes += ch.buffer.byteLength;
    }
  }
  // R9-M5: Account for full retained backing ArrayBuffer bytes + mono allocation before creating mono mixdown.
  const monoBytes = channels.length > 1 ? buffer.length * Float32Array.BYTES_PER_ELEMENT : 0;
  const totalResidentBytes = Math.max(byteLength, backingBytes + monoBytes);
  if (totalResidentBytes > maxBytes) {
    const reqMiB = (totalResidentBytes / (1024 * 1024)).toFixed(1);
    const capMiB = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(
      `Decoded offline audio (${reqMiB} MiB) exceeds the ${capMiB} MiB memory ceiling. Trim the show duration or use a shorter audio clip.`,
    );
  }
  const mono = buildMonoMixdown(channels, buffer.length);
  return {
    sampleRate: buffer.sampleRate,
    numberOfChannels: channels.length,
    length: buffer.length,
    durationMs: (buffer.length / buffer.sampleRate) * 1000,
    channels,
    mono,
    byteLength: totalResidentBytes,
  };
}

export interface WavHeaderProbe {
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly sampleCount: number;
  readonly durationSec: number;
}

/**
 * Zero-allocation RIFF/WAVE header parser so uncompressed WAV files exceeding the 256 MiB
 * decoded PCM ceiling are rejected BEFORE `decodeAudioData` allocates (H1).
 */
export function probeWavHeader(bytes: Uint8Array): WavHeaderProbe | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // 'RIFF' (0x52494646) and 'WAVE' (0x57415645)
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return null;
  }
  let offset = 12;
  let channels = 0;
  let sampleRate = 0;
  let blockAlign = 0;
  let dataBytes = -1;
  while (offset + 8 <= bytes.byteLength) {
    const id = view.getUint32(offset, false);
    const size = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    if (id === 0x666d7420 && payload + 16 <= bytes.byteLength) {
      // 'fmt '
      channels = view.getUint16(payload + 2, true);
      sampleRate = view.getUint32(payload + 4, true);
      blockAlign = view.getUint16(payload + 12, true);
    } else if (id === 0x64617461) {
      // 'data'
      dataBytes = size;
      break;
    }
    const next = payload + size + (size & 1);
    if (next <= offset) break;
    offset = next;
  }
  if (channels < 1 || sampleRate < 8000 || blockAlign < 1 || dataBytes <= 0) return null;
  const sampleCount = Math.floor(dataBytes / blockAlign);
  if (sampleCount <= 0) return null;
  return {
    sampleRate,
    numberOfChannels: channels,
    sampleCount,
    durationSec: sampleCount / sampleRate,
  };
}

/** Probe compressed audio duration via `<audio preload="metadata">` BEFORE full PCM decode (H1). */
async function probeMediaElementDurationSec(blob: Blob, timeoutMs = 4000): Promise<number | null> {
  if (typeof Audio === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  const url = URL.createObjectURL(blob);
  const el = new Audio();
  el.preload = 'metadata';
  return await new Promise<number | null>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (dur: number | null) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      el.removeEventListener('loadedmetadata', onMeta);
      el.removeEventListener('error', onErr);
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    const onMeta = () => finish(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null);
    const onErr = () => finish(null);
    el.addEventListener('loadedmetadata', onMeta, { once: true });
    el.addEventListener('error', onErr, { once: true });
    timer = setTimeout(() => finish(null), timeoutMs);
    el.src = url;
  });
}

export interface AudioContainerHeaderProbe {
  readonly numberOfChannels: number;
  readonly durationSec?: number;
}

const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MP3_RATES_V1 = [44100, 48000, 32000];
const MP3_RATES_V2 = [22050, 24000, 16000];
const MP3_RATES_V25 = [11025, 12000, 8000];

/** Read `nBits` (1..24) big-endian unsigned integer from `buf` starting at `bitOffset`. */
function readBitsBe(buf: Uint8Array, bitOffset: number, nBits: number): number {
  let out = 0;
  for (let i = 0; i < nBits; i++) {
    const bitIdx = bitOffset + i;
    const byteIdx = bitIdx >> 3;
    if (byteIdx >= buf.byteLength) return -1;
    const bit = (buf[byteIdx] >> (7 - (bitIdx & 7))) & 1;
    out = (out << 1) | bit;
  }
  return out;
}

/** Parse ISO 14496-1 expandable descriptor length (1..4 bytes). */
function readIsoDescLen(buf: Uint8Array, start: number, end: number): { len: number; next: number } | null {
  let len = 0;
  let pos = start;
  for (let i = 0; i < 4; i++) {
    if (pos >= end) return null;
    const b = buf[pos++];
    len = (len << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return { len, next: pos };
  }
  return null;
}

/** Parse ISO 14496-3 AudioSpecificConfig channel count (`null` when indeterminate or in-band PCE `chCfg=0`). */
function parseAacAudioSpecificConfigChannels(buf: Uint8Array, start: number, len: number): number | null {
  if (len < 2 || start + len > buf.byteLength) return null;
  let bitPos = start * 8;
  const endBit = (start + len) * 8;
  if (bitPos + 13 > endBit) return null;
  const aot = readBitsBe(buf, bitPos, 5);
  bitPos += 5;
  if (aot < 0) return null;
  if (aot === 31) {
    if (bitPos + 6 > endBit) return null;
    bitPos += 6;
  }
  if (bitPos + 4 > endBit) return null;
  const sfIdx = readBitsBe(buf, bitPos, 4);
  bitPos += 4;
  if (sfIdx === 15) {
    if (bitPos + 24 > endBit) return null;
    bitPos += 24;
  }
  if (bitPos + 4 > endBit) return null;
  const chCfg = readBitsBe(buf, bitPos, 4);
  if (chCfg >= 1 && chCfg <= 6) return chCfg;
  if (chCfg === 7 || chCfg === 12 || chCfg === 14) return 8;
  if (chCfg === 11) return 7;
  // chCfg === 0 uses an in-band Program Config Element (arbitrary surround); return null for conservative fallback.
  return null;
}

/**
 * Walk ISO 14496-1 `esds` descriptor tree (`0x03 ES_Descriptor` -> `0x04 DecoderConfigDescriptor` [+13B fixed fields]
 * -> `0x05 DecoderSpecificInfo` AudioSpecificConfig) so bitrate bytes like `0x05` (e.g. 384 kb/s = `0x0005DC00`)
 * are NEVER mistaken for tag `0x05` (`R11-M2`).
 */
function parseEsdsChannels(buf: Uint8Array, payloadStart: number, payloadEnd: number): number | null {
  let pos = payloadStart;
  while (pos + 2 <= payloadEnd) {
    const tag = buf[pos++];
    const dl = readIsoDescLen(buf, pos, payloadEnd);
    if (!dl) return null;
    const descStart = dl.next;
    const descEnd = Math.min(payloadEnd, descStart + dl.len);
    if (tag === 0x03) {
      // ES_Descriptor: ES_ID (2B) + flags (1B) + optional fields, then nested descriptors.
      let p = descStart + 2;
      if (p >= descEnd) return null;
      const flags = buf[p++];
      if (flags & 0x80) p += 2; // streamDependenceFlag -> dependsOn_ES_ID
      if (flags & 0x40) {       // URL_Flag -> URLlength (1B) + URLstring
        if (p >= descEnd) return null;
        p += 1 + buf[p];
      }
      if (flags & 0x20) p += 2; // OCRstreamFlag -> OCR_ES_Id
      while (p + 2 <= descEnd) {
        const subTag = buf[p++];
        const subDl = readIsoDescLen(buf, p, descEnd);
        if (!subDl) return null;
        const subStart = subDl.next;
        const subEnd = Math.min(descEnd, subStart + subDl.len);
        if (subTag === 0x04) {
          // DecoderConfigDescriptor: 13 bytes fixed fields (objectTypeIndication 1 + streamType 1 + bufferSizeDB 3
          // + maxBitrate 4 + avgBitrate 4) BEFORE nested DecoderSpecificInfo (`0x05`).
          if (subStart + 13 > subEnd) return null;
          // R13-M3: Only MPEG-4 Audio (0x40) and MPEG-2 AAC (0x66..0x68) carry an AAC AudioSpecificConfig in tag 0x05;
          // non-AAC codecs inside mp4a/esds (e.g. Vorbis 0xDD, MP3 0x6B/0x69) must return null for conservative fallback.
          const objectTypeIndication = buf[subStart];
          if (
            objectTypeIndication !== 0x40
            && objectTypeIndication !== 0x66
            && objectTypeIndication !== 0x67
            && objectTypeIndication !== 0x68
          ) {
            return null;
          }
          let d = subStart + 13;
          while (d + 2 <= subEnd) {
            const dTag = buf[d++];
            const dDl = readIsoDescLen(buf, d, subEnd);
            if (!dDl) return null;
            const dStart = dDl.next;
            const dEnd = Math.min(subEnd, dStart + dDl.len);
            if (dTag === 0x05) {
              return parseAacAudioSpecificConfigChannels(buf, dStart, dEnd - dStart);
            }
            d = dEnd;
          }
          return null;
        }
        p = subEnd;
      }
      return null;
    }
    pos = descEnd;
  }
  return null;
}

function readIsoFourCc(buf: Uint8Array, pos: number): string {
  return String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]);
}

const MAX_BOUNDED_MOOV_BYTES = 2 * 1024 * 1024;
const MAX_TOP_LEVEL_ISO_BOXES = 512;

function readIsoBox(
  buf: Uint8Array,
  pos: number,
  limit: number,
  totalFileBytes = limit,
): { readonly type: string; readonly payloadStart: number; readonly end: number; readonly complete: boolean } | null {
  if (pos + 8 > limit) return null;
  const size32 = ((buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3]) >>> 0;
  const type = readIsoFourCc(buf, pos + 4);
  let headerSize = 8;
  let boxSize = size32;
  if (size32 === 1) {
    if (pos + 16 > limit) return null;
    const hi = ((buf[pos + 8] << 24) | (buf[pos + 9] << 16) | (buf[pos + 10] << 8) | buf[pos + 11]) >>> 0;
    const lo = ((buf[pos + 12] << 24) | (buf[pos + 13] << 16) | (buf[pos + 14] << 8) | buf[pos + 15]) >>> 0;
    boxSize = hi * 4294967296 + lo;
    headerSize = 16;
  } else if (size32 === 0) {
    // R14-M1: An EOF-sized box (`size32 === 0`) extends to the true end of the file, NOT the end of a partial slice!
    boxSize = Math.max(limit, totalFileBytes) - pos;
  }
  if (!Number.isFinite(boxSize) || boxSize < headerSize) return null;
  const rawEnd = pos + boxSize;
  return {
    type,
    payloadStart: pos + headerSize,
    end: Math.min(limit, rawEnd),
    complete: rawEnd <= limit,
  };
}

/**
 * Walk the ISO 14496-12 container hierarchy (`moov → trak → mdia(hdlr=soun) → minf → stbl → stsd → mp4a/enca → esds`)
 * so unused sample entries hidden inside `free`/`skip`/`mdat`/`udta` boxes can NEVER masquerade as the audio track's
 * channel count (`R10-M6`/`R11-M2`/`R12-M5`/`R14-M1`). Returns `null` whenever the bounded slice cannot establish every
 * audio track's channel count (or hits PCE `chCfg === 0` or > 512 top-level boxes), so callers fall back to 8 channels.
 */
function probeMp4AudioChannels(slice: Uint8Array, totalFileBytes = slice.byteLength): number | null {
  const limit = slice.byteLength;
  let maxChannels = 0;
  let foundAudioEntry = false;

  const parseAudioSampleEntry = (entryStart: number, entryEnd: number): number | null => {
    // AudioSampleEntry v0 fixed header is 28 bytes: 6 reserved zeros + 2 data_ref_idx + 2 version + ...
    if (entryEnd - entryStart < 28) return null;
    if (
      slice[entryStart] !== 0 || slice[entryStart + 1] !== 0 || slice[entryStart + 2] !== 0
      || slice[entryStart + 3] !== 0 || slice[entryStart + 4] !== 0 || slice[entryStart + 5] !== 0
    ) {
      return null;
    }
    const soundVersion = (slice[entryStart + 8] << 8) | slice[entryStart + 9];
    if (soundVersion > 2) return null;
    const childStart = entryStart + (soundVersion === 1 ? 44 : soundVersion === 2 ? 64 : 28);
    let pos = childStart;
    while (pos + 8 <= entryEnd) {
      const child = readIsoBox(slice, pos, entryEnd);
      if (!child || child.end <= pos) break;
      if (child.type === 'esds') {
        if (!child.complete || child.end - child.payloadStart < 6) return null;
        // `esds` is a FullBox: 4-byte version/flags followed by ES_Descriptor.
        return parseEsdsChannels(slice, child.payloadStart + 4, child.end);
      }
      pos = child.end;
    }
    return null;
  };

  let topPos = 0;
  for (let topIter = 0; topIter < MAX_TOP_LEVEL_ISO_BOXES && topPos + 8 <= limit; topIter++) {
    const top = readIsoBox(slice, topPos, limit, totalFileBytes);
    if (!top || top.end <= topPos) break;
    if (top.type === 'moov') {
      // R13-M2 / R14-M1: Never return a definitive channel count from a truncated or partial EOF-sized `moov`.
      if (!top.complete) return null;
      let trakPos = top.payloadStart;
      while (trakPos + 8 <= top.end) {
        const trak = readIsoBox(slice, trakPos, top.end);
        if (!trak || !trak.complete || trak.end <= trakPos) return null;
        if (trak.type === 'trak') {
          let mdiaPos = trak.payloadStart;
          while (mdiaPos + 8 <= trak.end) {
            const mdia = readIsoBox(slice, mdiaPos, trak.end);
            if (!mdia || !mdia.complete || mdia.end <= mdiaPos) return null;
            if (mdia.type === 'mdia') {
              let handlerType: string | null = null;
              let minfBox: { payloadStart: number; end: number; complete: boolean } | null = null;
              let cPos = mdia.payloadStart;
              while (cPos + 8 <= mdia.end) {
                const c = readIsoBox(slice, cPos, mdia.end);
                if (!c || !c.complete || c.end <= cPos) return null;
                if (c.type === 'hdlr' && c.end - c.payloadStart >= 12) {
                  handlerType = readIsoFourCc(slice, c.payloadStart + 8);
                } else if (c.type === 'minf') {
                  minfBox = c;
                }
                cPos = c.end;
              }
              // Only inspect audio tracks (`hdlr === 'soun'`); skip video/subtitle/metadata tracks cleanly.
              if (handlerType === 'soun') {
                if (!minfBox || !minfBox.complete) return null;
                let stblBox: { payloadStart: number; end: number; complete: boolean } | null = null;
                let mPos = minfBox.payloadStart;
                while (mPos + 8 <= minfBox.end) {
                  const m = readIsoBox(slice, mPos, minfBox.end);
                  if (!m || !m.complete || m.end <= mPos) return null;
                  if (m.type === 'stbl') {
                    stblBox = m;
                    break;
                  }
                  mPos = m.end;
                }
                if (!stblBox || !stblBox.complete) return null;
                let stsdBox: { payloadStart: number; end: number; complete: boolean } | null = null;
                let sPos = stblBox.payloadStart;
                while (sPos + 8 <= stblBox.end) {
                  const s = readIsoBox(slice, sPos, stblBox.end);
                  if (!s || !s.complete || s.end <= sPos) return null;
                  if (s.type === 'stsd') {
                    stsdBox = s;
                    break;
                  }
                  sPos = s.end;
                }
                if (!stsdBox || !stsdBox.complete || stsdBox.end - stsdBox.payloadStart < 8) return null;
                const entryCount = (
                  (slice[stsdBox.payloadStart + 4] << 24)
                  | (slice[stsdBox.payloadStart + 5] << 16)
                  | (slice[stsdBox.payloadStart + 6] << 8)
                  | slice[stsdBox.payloadStart + 7]
                ) >>> 0;
                if (entryCount === 0) return null;
                let ePos = stsdBox.payloadStart + 8;
                let parsedEntries = 0;
                while (parsedEntries < entryCount && ePos + 8 <= stsdBox.end) {
                  const entry = readIsoBox(slice, ePos, stsdBox.end);
                  if (!entry || !entry.complete || entry.end <= ePos) return null;
                  if (entry.type === 'mp4a' || entry.type === 'enca') {
                    const ch = parseAudioSampleEntry(entry.payloadStart, entry.end);
                    if (ch === null) return null;
                    foundAudioEntry = true;
                    if (ch > maxChannels) maxChannels = ch;
                  } else {
                    // Non-AAC audio codec inside `soun` track (e.g. ec-3 / Opus / FLAC / ALAC): fall back conservatively.
                    return null;
                  }
                  parsedEntries++;
                  ePos = entry.end;
                }
                if (parsedEntries < entryCount) return null;
              }
            }
            mdiaPos = mdia.end;
          }
        }
        trakPos = trak.end;
      }
    }
    topPos = top.end;
  }
  return foundAudioEntry && maxChannels > 0 ? maxChannels : null;
}

/**
 * Zero-allocation container header parser (WAV / FLAC / OGG Opus & Vorbis / MP3 / MP4-AAC) so `decodeAudioBytesToPcm`
 * knows exact channel counts (and durations where available) BEFORE invoking native `decodeAudioData` (`R9-M4`).
 */
export function probeAudioContainerHeader(bytes: Uint8Array, totalSourceBytes = bytes.byteLength): AudioContainerHeaderProbe | null {
  // RIFF / WAVE: never fall through to MP3 scanner (`R10-M6`).
  if (bytes.byteLength >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    const wav = probeWavHeader(bytes);
    return wav ? { numberOfChannels: wav.numberOfChannels, durationSec: wav.durationSec } : null;
  }

  // FLAC: 'fLaC' followed by STREAMINFO block (type 0, 34 bytes); never fall through to MP3.
  if (bytes.byteLength >= 4 && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    if (bytes.byteLength >= 42 && (bytes[4] & 0x7f) === 0) {
      const sr = (bytes[18] << 12) | (bytes[19] << 4) | (bytes[20] >> 4);
      const ch = ((bytes[20] >> 1) & 0x07) + 1;
      const totalSamplesHi = bytes[21] & 0x0f;
      const totalSamplesLo = ((bytes[22] << 24) >>> 0) + (bytes[23] << 16) + (bytes[24] << 8) + bytes[25];
      const totalSamples = totalSamplesHi * 4294967296 + totalSamplesLo;
      return sr > 0 && totalSamples > 0
        ? { numberOfChannels: ch, durationSec: totalSamples / sr }
        : { numberOfChannels: ch };
    }
    return null;
  }

  // OGG: 'OggS' with OpusHead or \x01vorbis identification header in first page; never fall through to MP3.
  if (bytes.byteLength >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    if (bytes.byteLength >= 40) {
      const segCount = bytes[26];
      const dataStart = 27 + segCount;
      if (dataStart + 12 <= bytes.byteLength) {
        if (
          bytes[dataStart] === 0x4f && bytes[dataStart + 1] === 0x70 && bytes[dataStart + 2] === 0x75 && bytes[dataStart + 3] === 0x73
          && bytes[dataStart + 4] === 0x48 && bytes[dataStart + 5] === 0x65 && bytes[dataStart + 6] === 0x61 && bytes[dataStart + 7] === 0x64
        ) {
          const ch = bytes[dataStart + 9];
          if (ch >= 1) return { numberOfChannels: ch };
        }
        if (
          bytes[dataStart] === 0x01 && bytes[dataStart + 1] === 0x76 && bytes[dataStart + 2] === 0x6f
          && bytes[dataStart + 3] === 0x72 && bytes[dataStart + 4] === 0x62 && bytes[dataStart + 5] === 0x69 && bytes[dataStart + 6] === 0x73
        ) {
          const ch = bytes[dataStart + 11];
          if (ch >= 1) return { numberOfChannels: ch };
        }
      }
    }
    return null;
  }

  // WebM / Matroska EBML header: never fall through to MP3.
  if (bytes.byteLength >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return null;
  }

  // MP4 / M4A: 'ftyp' box at offset 4 — inspect 'mp4a' / 'esds' and ALWAYS return (never fall through to MP3 sync scan; `R10-M6`/`R14-M1`).
  if (bytes.byteLength >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const mp4Ch = probeMp4AudioChannels(bytes, totalSourceBytes);
    return mp4Ch !== null ? { numberOfChannels: mp4Ch } : null;
  }

  // Optional ID3v2 prefix shared by MP3 and raw ADTS AAC streams.
  let streamOff = 0;
  if (bytes.byteLength >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const tagSize = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    streamOff = 10 + tagSize;
  }

  // R14-M2 / R15-M1: Detect raw ADTS AAC (`0xFFF` sync + `layer === 00`) BEFORE MP3 scanning so multi-channel ADTS AAC
  // streams NEVER match incidental `0xFF 0xFB` payload bytes as 2-channel MP3, counting exact raw data blocks per frame
  // (`(b6 & 0x03) + 1`) and returning `durationSec` ONLY when the walk covers the entire stream cleanly!
  const ADTS_SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const ADTS_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 8];
  const parseAdtsFrame = (pos: number): { readonly frameLen: number; readonly channels: number; readonly sampleRate: number; readonly samples: number } | null => {
    if (pos + 7 > bytes.byteLength) return null;
    if (bytes[pos] !== 0xff || (bytes[pos + 1] & 0xf6) !== 0xf0) return null;
    const srIdx = (bytes[pos + 2] >> 2) & 0x0f;
    if (srIdx >= ADTS_SAMPLE_RATES.length) return null;
    const chCfg = ((bytes[pos + 2] & 0x01) << 2) | ((bytes[pos + 3] >> 6) & 0x03);
    const frameLen = ((bytes[pos + 3] & 0x03) << 11) | (bytes[pos + 4] << 3) | ((bytes[pos + 5] >> 5) & 0x07);
    const hdrLen = (bytes[pos + 1] & 0x01) ? 7 : 9;
    if (frameLen < hdrLen) return null;
    const rawDataBlocks = (bytes[pos + 6] & 0x03) + 1;
    return { frameLen, channels: ADTS_CHANNELS[chCfg] ?? 0, sampleRate: ADTS_SAMPLE_RATES[srIdx], samples: rawDataBlocks * 1024 };
  };
  const isTrailingId3v1 = (pos: number): boolean => (
    pos === bytes.byteLength
    || (pos + 128 === bytes.byteLength && bytes[pos] === 0x54 && bytes[pos + 1] === 0x41 && bytes[pos + 2] === 0x47)
  );
  const firstAdts = parseAdtsFrame(streamOff);
  if (firstAdts) {
    const nextOff = streamOff + firstAdts.frameLen;
    const secondAdts = nextOff + 7 <= bytes.byteLength ? parseAdtsFrame(nextOff) : null;
    const confirmedAdts = (nextOff === totalSourceBytes || (bytes.byteLength === totalSourceBytes && isTrailingId3v1(nextOff)))
      || (secondAdts !== null && secondAdts.sampleRate === firstAdts.sampleRate && nextOff + secondAdts.frameLen <= totalSourceBytes);
    if (confirmedAdts) {
      if (firstAdts.channels <= 0) return null; // PCE (`chCfg === 0`): fall back conservatively to 8 channels
      if (bytes.byteLength === totalSourceBytes) {
        let pos = streamOff;
        let totalSamples = 0;
        let maxCh = firstAdts.channels;
        let rateMismatch = false;
        while (pos + 7 <= bytes.byteLength) {
          const f = parseAdtsFrame(pos);
          if (!f || pos + f.frameLen > bytes.byteLength) break;
          if (f.channels <= 0) return null;
          if (f.sampleRate !== firstAdts.sampleRate) {
            rateMismatch = true;
            break;
          }
          if (f.channels > maxCh) maxCh = f.channels;
          totalSamples += f.samples;
          pos += f.frameLen;
        }
        // R15-M1: Return exact duration ONLY when the entire stream (up to optional trailing ID3v1) was accounted for!
        if (!rateMismatch && totalSamples > 0 && firstAdts.sampleRate > 0 && isTrailingId3v1(pos)) {
          return { numberOfChannels: maxCh, durationSec: totalSamples / firstAdts.sampleRate };
        }
        return { numberOfChannels: maxCh };
      }
      return { numberOfChannels: firstAdts.channels };
    }
  }

  // MP3: optional ID3v2 header + MPEG Layer III frame sync (strictly 1 or 2 channels).
  // R14-M2 / R15-M2: Confirm MP3 via Xing/VBRI header, OR single-frame EOF ONLY at `i === streamOff`, OR a valid
  // consecutive second MPEG Layer III frame whose full length fits inside `totalSourceBytes` with matching version & SR.
  const parseMp3Frame = (pos: number): { readonly verBits: number; readonly sr: number; readonly ch: number; readonly spf: number; readonly frameLen: number } | null => {
    if (pos + 4 > bytes.byteLength) return null;
    if (bytes[pos] !== 0xff || (bytes[pos + 1] & 0xe0) !== 0xe0) return null;
    const verBits = (bytes[pos + 1] >> 3) & 0x03;
    const layerBits = (bytes[pos + 1] >> 1) & 0x03;
    const brIdx = (bytes[pos + 2] >> 4) & 0x0f;
    const srIdx = (bytes[pos + 2] >> 2) & 0x03;
    const pad = (bytes[pos + 2] >> 1) & 0x01;
    const chMode = (bytes[pos + 3] >> 6) & 0x03;
    if (verBits === 1 || layerBits !== 1 || brIdx === 0 || brIdx === 15 || srIdx >= 3) return null;
    const kbps = verBits === 3 ? MP3_BITRATES_V1_L3[brIdx] : MP3_BITRATES_V2_L3[brIdx];
    const sr = verBits === 3 ? MP3_RATES_V1[srIdx] : verBits === 2 ? MP3_RATES_V2[srIdx] : MP3_RATES_V25[srIdx];
    const spf = verBits === 3 ? 1152 : 576;
    const frameLen = Math.floor(((spf / 8) * kbps * 1000) / sr) + pad;
    if (frameLen < 4 || sr <= 0) return null;
    return { verBits, sr, ch: chMode === 3 ? 1 : 2, spf, frameLen };
  };
  const isZeroPaddingBefore = (endPos: number): boolean => {
    for (let k = streamOff; k < endPos; k++) {
      if (bytes[k] !== 0) return false;
    }
    return true;
  };
  const scanLimit = Math.min(bytes.byteLength - 4, streamOff + 4096);
  for (let i = streamOff; i >= 0 && i <= scanLimit; i++) {
    const f0 = parseMp3Frame(i);
    if (!f0) continue;
    const { verBits, sr, ch, spf: samplesPerFrame, frameLen: firstFrameLen } = f0;
    const atStreamStart = isZeroPaddingBefore(i);
    // Check Xing / Info VBR frame count header if present
    const sideInfoLen = verBits === 3 ? (ch === 1 ? 17 : 32) : (ch === 1 ? 9 : 17);
    const xingOff = i + 4 + sideInfoLen;
    if (xingOff + 12 <= bytes.byteLength) {
      const isXing = (bytes[xingOff] === 0x58 && bytes[xingOff + 1] === 0x69 && bytes[xingOff + 2] === 0x6e && bytes[xingOff + 3] === 0x67)
        || (bytes[xingOff] === 0x49 && bytes[xingOff + 1] === 0x6e && bytes[xingOff + 2] === 0x66 && bytes[xingOff + 3] === 0x6f);
      if (isXing && (bytes[xingOff + 7] & 0x01) !== 0) {
        const frameCount = ((bytes[xingOff + 8] << 24) >>> 0) + (bytes[xingOff + 9] << 16) + (bytes[xingOff + 10] << 8) + bytes[xingOff + 11];
        if (frameCount > 0 && sr > 0) {
          return atStreamStart
            ? { numberOfChannels: ch, durationSec: (frameCount * samplesPerFrame) / sr }
            : { numberOfChannels: ch };
        }
      }
    }
    // Check Fraunhofer VBRI header (`i + 4 + 32 = 'VBRI'`, u32 BE frames at `+14`)
    const vbriOff = i + 36;
    if (
      vbriOff + 18 <= bytes.byteLength
      && bytes[vbriOff] === 0x56 && bytes[vbriOff + 1] === 0x42 && bytes[vbriOff + 2] === 0x52 && bytes[vbriOff + 3] === 0x49
    ) {
      const frameCount = ((bytes[vbriOff + 14] << 24) >>> 0) + (bytes[vbriOff + 15] << 16) + (bytes[vbriOff + 16] << 8) + bytes[vbriOff + 17];
      if (frameCount > 0 && sr > 0) {
        return atStreamStart
          ? { numberOfChannels: ch, durationSec: (frameCount * samplesPerFrame) / sr }
          : { numberOfChannels: ch };
      }
    }
    // R14-M2 / R15-M2: Restrict single-frame EOF confirmation strictly to `i === streamOff`, and require the second
    // confirming frame to fit completely within `totalSourceBytes`!
    const f1Off = i + firstFrameLen;
    const f1 = f1Off + 4 <= bytes.byteLength ? parseMp3Frame(f1Off) : null;
    const confirmedMp3 = (i === streamOff && (f1Off === totalSourceBytes || (bytes.byteLength === totalSourceBytes && isTrailingId3v1(f1Off))))
      || (f1 !== null && f1.verBits === verBits && f1.sr === sr && f1Off + f1.frameLen <= totalSourceBytes);
    if (!confirmedMp3) continue;
    // R10-M5 / R15-M1 / R16-M1: Never guess VBR MP3 duration from frame-0 bitrate; only return frame-counted duration
    // when the walk covers the ENTIRE audio stream from `streamOff` (only optional zero padding before `i`) cleanly to
    // EOF (up to optional trailing ID3v1 tag), never returning a partial suffix duration when an earlier frame was skipped!
    if (atStreamStart && bytes.byteLength === totalSourceBytes && sr > 0) {
      let pos = i;
      let exactSamples = 0;
      let maxCh = ch;
      let rateMismatch = false;
      while (pos + 4 <= bytes.byteLength) {
        const f = parseMp3Frame(pos);
        if (!f || pos + f.frameLen > bytes.byteLength) break;
        if (f.sr !== sr) {
          rateMismatch = true;
          break;
        }
        exactSamples += f.spf;
        if (f.ch > maxCh) maxCh = f.ch;
        pos += f.frameLen;
      }
      if (!rateMismatch && exactSamples > 0 && isTrailingId3v1(pos)) {
        return { numberOfChannels: maxCh, durationSec: exactSamples / sr };
      }
    }
    return { numberOfChannels: ch };
  }
  return null;
}

/**
 * R13-M4: Follow top-level ISO BMFF box offsets from byte 0 (reading only 16-byte box headers until `moov`) so
 * non-faststart MP4/M4A files whose `moov` sits after a large `mdat` locate the exact `moov` boundary without
 * slicing mid-`mdat` or loading the full file into memory.
 */
async function probeMp4SourceMoovChannels(
  source: ArrayBuffer | Uint8Array | Blob,
  sourceBytes: number,
): Promise<number | null> {
  const readRange = async (start: number, len: number): Promise<Uint8Array> => {
    const end = Math.min(sourceBytes, start + len);
    if (source instanceof Blob) {
      return new Uint8Array(await source.slice(start, end).arrayBuffer());
    }
    const view = source instanceof Uint8Array ? source : new Uint8Array(source);
    return view.subarray(start, end);
  };
  let pos = 0;
  for (let iter = 0; iter < MAX_TOP_LEVEL_ISO_BOXES && pos + 8 <= sourceBytes; iter++) {
    const hdr = await readRange(pos, Math.min(16, sourceBytes - pos));
    if (hdr.byteLength < 8) return null;
    const size32 = ((hdr[0] << 24) | (hdr[1] << 16) | (hdr[2] << 8) | hdr[3]) >>> 0;
    const type = readIsoFourCc(hdr, 4);
    let headerSize = 8;
    let boxSize = size32;
    if (size32 === 1) {
      if (hdr.byteLength < 16) return null;
      const hi = ((hdr[8] << 24) | (hdr[9] << 16) | (hdr[10] << 8) | hdr[11]) >>> 0;
      const lo = ((hdr[12] << 24) | (hdr[13] << 16) | (hdr[14] << 8) | hdr[15]) >>> 0;
      boxSize = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size32 === 0) {
      boxSize = sourceBytes - pos;
    }
    if (!Number.isFinite(boxSize) || boxSize < headerSize || pos + boxSize > sourceBytes) return null;
    if (type === 'moov') {
      if (boxSize > MAX_BOUNDED_MOOV_BYTES) return null;
      const moovBytes = await readRange(pos, boxSize);
      return probeMp4AudioChannels(moovBytes);
    }
    pos += boxSize;
  }
  return null;
}

/**
 * Bounded async container probe used by both `decodeAudioBytesToPcm` and stitched-export preflight (`R13-M4`):
 * inspects the initial 64 KiB slice and, for non-faststart ISO BMFF (`ftyp`) files, follows top-level box offsets
 * directly to `moov` before reading a bounded slice of `moov`.
 */
export async function probeAudioSourceHeader(
  source: ArrayBuffer | Uint8Array | Blob,
): Promise<AudioContainerHeaderProbe | null> {
  const sourceBytes = source instanceof Blob ? source.size : source.byteLength;
  const HEADER_SCAN_BYTES = 65_536;
  let headerSlice: Uint8Array;
  if (source instanceof Blob) {
    headerSlice = new Uint8Array(await source.slice(0, Math.min(source.size, HEADER_SCAN_BYTES)).arrayBuffer());
  } else {
    const view = source instanceof Uint8Array ? source : new Uint8Array(source);
    headerSlice = view.subarray(0, Math.min(view.byteLength, HEADER_SCAN_BYTES));
  }
  const containerHdr = probeAudioContainerHeader(headerSlice, sourceBytes);
  if (containerHdr) return containerHdr;
  if (
    sourceBytes > HEADER_SCAN_BYTES
    && headerSlice.byteLength >= 12
    && headerSlice[4] === 0x66 && headerSlice[5] === 0x74 && headerSlice[6] === 0x79 && headerSlice[7] === 0x70
  ) {
    const moovCh = await probeMp4SourceMoovChannels(source, sourceBytes);
    if (moovCh !== null) return { numberOfChannels: moovCh };
  }
  return null;
}

/**
 * Decode uploaded or setlist audio bytes (`WAV` / `MP3` / `OGG` / `AAC`) via `OfflineAudioContext.decodeAudioData`
 * into a budget-checked `OfflinePcmTrack`. Checks the 256 MiB PCM cap BEFORE calling `decodeAudioData` (`H1`/`R9-M4`)
 * using container headers, explicit duration, or `<audio preload="metadata">`, plus a post-decode guard.
 */
export async function decodeAudioBytesToPcm(
  source: ArrayBuffer | Uint8Array | Blob,
  options?: {
    readonly sampleRate?: number;
    readonly maxBytes?: number;
    readonly expectedDurationSec?: number;
    readonly expectedChannels?: number;
  },
): Promise<OfflinePcmTrack> {
  const sampleRate = options?.sampleRate ?? OFFLINE_DEFAULT_SAMPLE_RATE;
  const maxBytes = options?.maxBytes ?? OFFLINE_PCM_MAX_BYTES;
  const explicitChannels = options?.expectedChannels !== undefined && Number.isFinite(options.expectedChannels)
    ? Math.max(1, Math.floor(options.expectedChannels))
    : undefined;

  const sourceBytes = source instanceof Blob ? source.size : source.byteLength;
  if (sourceBytes === 0) {
    throw new Error('Cannot decode empty audio source.');
  }
  if (sourceBytes > maxBytes) {
    const reqMiB = (sourceBytes / (1024 * 1024)).toFixed(1);
    const capMiB = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(
      `Audio source (${reqMiB} MiB) exceeds the ${capMiB} MiB offline audio memory ceiling.`,
    );
  }

  // Pre-check container headers (WAV / FLAC / OGG / MP4 via exact top-level box offsets / MP3) BEFORE decoding (`H1`/`R9-M4`/`R13-M4`).
  const containerHdr = await probeAudioSourceHeader(source);
  // R9-M4 / R10-M5 / R10-M6: Use exact header channel count or caller-specified channels; when neither is known for
  // compressed audio, bound conservatively at 8 channels (7.1 surround) so multichannel tracks cannot slip past preflight.
  const preflightChannels = containerHdr?.numberOfChannels ?? explicitChannels ?? 8;
  const headerDur = containerHdr?.durationSec !== undefined && Number.isFinite(containerHdr.durationSec) && containerHdr.durationSec > 0
    ? containerHdr.durationSec
    : null;
  const explicitDur = options?.expectedDurationSec !== undefined && Number.isFinite(options.expectedDurationSec) && options.expectedDurationSec > 0
    ? options.expectedDurationSec
    : null;
  // R10-M5: Never let an estimated header duration undercut a longer caller-supplied duration.
  let preflightDurationSec: number | null = headerDur !== null && explicitDur !== null
    ? Math.max(headerDur, explicitDur)
    : (headerDur ?? explicitDur);

  if (preflightDurationSec === null) {
    if (source instanceof Blob) {
      preflightDurationSec = await probeMediaElementDurationSec(source);
    } else if (typeof Blob !== 'undefined') {
      const view = source instanceof Uint8Array ? source : new Uint8Array(source);
      preflightDurationSec = await probeMediaElementDurationSec(
        new Blob([view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer]),
      );
    }
  }

  if (preflightDurationSec !== null && preflightDurationSec > 0) {
    assertPcmMemoryBudget(residentPcmBufferCount(preflightChannels), Math.ceil(preflightDurationSec * sampleRate), maxBytes);
  } else {
    // R9-M4: Never invoke native `decodeAudioData` blindly when duration metadata is completely absent.
    const capMiB = (maxBytes / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Cannot determine offline audio duration before decode to verify the ${capMiB} MiB memory ceiling. Use a standard WAV/MP3/OGG/FLAC/M4A file or supply duration metadata.`,
    );
  }

  const rawBuffer = source instanceof Blob
    ? await source.arrayBuffer()
    : source instanceof Uint8Array
      ? source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)
      : source.slice(0);

  const Ctor = (globalThis as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  }).OfflineAudioContext ?? (globalThis as unknown as {
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  }).webkitOfflineAudioContext;
  if (!Ctor) {
    throw new Error('OfflineAudioContext is unavailable in this environment.');
  }
  // Tiny 1-frame OfflineAudioContext purely for Web Audio decoding at target sampleRate.
  const ctx = new Ctor(2, 128, sampleRate);
  const decoded = await ctx.decodeAudioData(rawBuffer as ArrayBuffer);
  return decodeAudioBufferToPcm(decoded, maxBytes);
}

export interface RenderDemoScoreOfflineOptions {
  readonly durationMs: number;
  readonly bpm?: number;
  readonly startStep?: number;
  readonly volume?: number;
  readonly sampleRate?: number;
  readonly maxBytes?: number;
}

/**
 * Deterministically render StageForge's built-in seeded-LCG `DemoScore` synth offline on an
 * `OfflineAudioContext` with all steps pre-scheduled up front (zero timer jitter).
 */
export async function renderDemoScoreOffline(
  options: RenderDemoScoreOfflineOptions,
): Promise<OfflinePcmTrack> {
  const sampleRate = options.sampleRate ?? OFFLINE_DEFAULT_SAMPLE_RATE;
  const maxBytes = options.maxBytes ?? OFFLINE_PCM_MAX_BYTES;
  const bpm = Math.max(70, Math.min(180, Number.isFinite(options.bpm) ? options.bpm! : 128));
  const startStep = Math.max(0, Math.min(DEMO_TOTAL_STEPS, Number.isFinite(options.startStep) ? options.startStep! : 0));
  const volume = Math.max(0, Math.min(1, Number.isFinite(options.volume) ? options.volume! : 0.72));
  if (!Number.isFinite(options.durationMs) || options.durationMs <= 0) {
    throw new Error(`Offline demo durationMs must be > 0 (got ${options.durationMs}).`);
  }

  const stepSeconds = 15 / bpm;
  const durationSec = options.durationMs / 1000;
  // R5-M3 / R7-M6 / R8-M7: Pre-roll up to 32 integer steps (2 bars) anchored on an EXACT integer-second origin
  // (`originSample = preRollOriginSec * sampleRate`). Every scheduled Web Audio time is translated from exact
  // absolute `fullWhen` via `toLocalTime(fullWhen)` so `Math.round(localWhen * sr) - skipSamples ===
  // Math.round(fullWhen * sr) - fullCutSample` AND percussion noise-buffer offsets stay bit-exact across ALL
  // supported BPMs and sample rates (including half-integer boundaries like 80 BPM / 44.1 kHz).
  const preRollStartStep = startStep > 0 ? Math.max(0, Math.floor(startStep - 32)) : 0;
  const originSample = preRollStartStep > 0 ? Math.floor(preRollStartStep * stepSeconds * sampleRate) : 0;
  const preRollOriginSec = originSample / sampleRate;
  const fullCutSample = startStep > 0 ? Math.round(startStep * stepSeconds * sampleRate) : 0;
  const skipSamples = Math.max(0, fullCutSample - originSample);
  const frameCount = Math.max(1, Math.ceil(durationSec * sampleRate));
  const totalRenderFrames = skipSamples + frameCount;
  // R8-M5: Charge full resident Float32 footprint (stereo channels + mono analysis mixdown) BEFORE allocating.
  const copyOutPeakBytes = (totalRenderFrames * 2 + frameCount * 3) * Float32Array.BYTES_PER_ELEMENT;
  const compactPeakBytes = (totalRenderFrames * 2 + frameCount) * Float32Array.BYTES_PER_ELEMENT;
  if (skipSamples <= 0) {
    assertPcmMemoryBudget(3, totalRenderFrames, maxBytes);
  } else if (compactPeakBytes > maxBytes) {
    const reqMiB = (compactPeakBytes / (1024 * 1024)).toFixed(1);
    const capMiB = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(
      `Decoded offline audio (${reqMiB} MiB) exceeds the ${capMiB} MiB memory ceiling. Trim the show duration or use a shorter audio clip.`,
    );
  }

  const Ctor = (globalThis as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  }).OfflineAudioContext ?? (globalThis as unknown as {
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  }).webkitOfflineAudioContext;
  if (!Ctor) {
    throw new Error('OfflineAudioContext is unavailable in this environment.');
  }

  const ctx = new Ctor(2, totalRenderFrames, sampleRate);
  const masterGain = ctx.createGain();
  masterGain.gain.value = volume;
  masterGain.connect(ctx.destination);

  // Intercept multi-input fan-in to DemoScore's compressor (`mix`) and delay (`echo`) so we can combine
  // voice outputs in a deterministic 2-input pairwise binary tree of GainNodes before `startRendering()`.
  // Because IEEE-754 float32 addition is strictly commutative (`a + b === b + a`) for <= 2 inputs, this
  // eliminates Chromium Blink's unordered `HeapHashSet` pointer-order ULP jitter (`~3e-7`) across runs
  // without caching PCM buffers or adding bytes to `demoScore.ts` / startup bundles.
  let mixNode: AudioNode | null = null;
  let echoNode: AudioNode | null = null;
  const mixInputs: AudioNode[] = [];
  const echoInputs: AudioNode[] = [];
  const treeNodes: AudioNode[] = [];
  const createdNodes: AudioNode[] = [];

  const origCreateGain = ctx.createGain.bind(ctx);
  const origCreateStereoPanner = ctx.createStereoPanner.bind(ctx);
  const origCreateCompressor = ctx.createDynamicsCompressor.bind(ctx);
  const origCreateDelay = ctx.createDelay.bind(ctx);
  const origCreateBiquadFilter = ctx.createBiquadFilter.bind(ctx);
  const origCreateBufferSource = ctx.createBufferSource.bind(ctx);
  const origCreateOscillator = ctx.createOscillator.bind(ctx);
  let echoRepeatNode: AudioNode | null = null;

  const toLocalTime = (fullWhen: number): number => {
    const local = fullWhen - preRollOriginSec;
    const expected = Math.round(fullWhen * sampleRate) - originSample;
    const rounded = Math.round(local * sampleRate);
    if (rounded === expected) return Math.max(0, local);
    const dir = expected > rounded ? 1 : -1;
    return Math.max(0, local + dir * (1e-6 / sampleRate));
  };

  const wrapAudioParam = (param: AudioParam | undefined): void => {
    if (!param || preRollOriginSec <= 0) return;
    if (typeof param.setValueAtTime === 'function') {
      const orig = param.setValueAtTime.bind(param);
      param.setValueAtTime = (value: number, startTime: number) => orig(value, toLocalTime(startTime));
    }
    if (typeof param.linearRampToValueAtTime === 'function') {
      const orig = param.linearRampToValueAtTime.bind(param);
      param.linearRampToValueAtTime = (value: number, endTime: number) => orig(value, toLocalTime(endTime));
    }
    if (typeof param.exponentialRampToValueAtTime === 'function') {
      const orig = param.exponentialRampToValueAtTime.bind(param);
      param.exponentialRampToValueAtTime = (value: number, endTime: number) => orig(value, toLocalTime(endTime));
    }
    if (typeof param.setTargetAtTime === 'function') {
      const orig = param.setTargetAtTime.bind(param);
      param.setTargetAtTime = (target: number, startTime: number, tc: number) => orig(target, toLocalTime(startTime), tc);
    }
  };

  const wrapConnect = <T extends AudioNode>(node: T): T => {
    const rawConnect = node.connect.bind(node);
    (node as unknown as { connect: (...args: unknown[]) => unknown }).connect = (
      dest: unknown,
      ...rest: unknown[]
    ) => {
      if (dest === mixNode && rest.length === 0) {
        mixInputs.push(node);
        return dest;
      }
      if (dest === echoNode && node !== echoRepeatNode && rest.length === 0) {
        echoInputs.push(node);
        return dest;
      }
      return (rawConnect as (...a: unknown[]) => unknown)(dest, ...rest);
    };
    return node;
  };

  let createdGainCount = 0;
  ctx.createDynamicsCompressor = () => {
    const c = origCreateCompressor();
    createdNodes.push(c);
    if (!mixNode) mixNode = c;
    return c;
  };
  ctx.createDelay = (maxDelayTime?: number) => {
    const d = maxDelayTime !== undefined ? origCreateDelay(maxDelayTime) : origCreateDelay();
    createdNodes.push(d);
    if (!echoNode) echoNode = d;
    wrapAudioParam(d.delayTime);
    return d;
  };
  ctx.createBiquadFilter = () => {
    const f = origCreateBiquadFilter();
    createdNodes.push(f);
    wrapAudioParam(f.frequency);
    wrapAudioParam(f.Q);
    return f;
  };
  ctx.createGain = () => {
    const g = origCreateGain();
    createdNodes.push(g);
    createdGainCount++;
    // DemoScore constructor creates `this.repeat` as its very first GainNode (feedback loop into `echo`).
    if (createdGainCount === 1) echoRepeatNode = g;
    wrapAudioParam(g.gain);
    return wrapConnect(g);
  };
  ctx.createStereoPanner = () => {
    const p = origCreateStereoPanner();
    createdNodes.push(p);
    return wrapConnect(p);
  };
  // R6-M7 / R8-M7: Translate exact absolute DemoScore event times to local pre-roll sample-exact times while
  // preserving DemoScore's bit-exact `(fullAt * 0.73) % noise.duration` percussion offset untouched.
  if (preRollOriginSec > 0) {
    ctx.createBufferSource = () => {
      const src = origCreateBufferSource();
      createdNodes.push(src);
      const origStart = src.start.bind(src);
      const origStop = typeof src.stop === 'function' ? src.stop.bind(src) : null;
      src.start = (when?: number, offset?: number, duration?: number) => {
        const localWhen = when !== undefined ? toLocalTime(when) : when;
        return duration !== undefined
          ? origStart(localWhen, offset, duration)
          : offset !== undefined
            ? origStart(localWhen, offset)
            : origStart(localWhen);
      };
      if (origStop) {
        src.stop = (when?: number) => origStop(when !== undefined ? toLocalTime(when) : when);
      }
      return src;
    };
    ctx.createOscillator = () => {
      const osc = origCreateOscillator();
      createdNodes.push(osc);
      wrapAudioParam(osc.frequency);
      wrapAudioParam(osc.detune);
      const origStart = osc.start.bind(osc);
      const origStop = typeof osc.stop === 'function' ? osc.stop.bind(osc) : null;
      osc.start = (when?: number) => origStart(when !== undefined ? toLocalTime(when) : when);
      if (origStop) {
        osc.stop = (when?: number) => origStop(when !== undefined ? toLocalTime(when) : when);
      }
      return osc;
    };
  }

  const rawNodeConnect = AudioNode.prototype.connect as (this: AudioNode, dest: AudioNode) => AudioNode;
  const connectPairwiseTree = (inputs: AudioNode[], target: AudioNode | null): void => {
    if (!target || inputs.length === 0) return;
    let level = inputs;
    while (level.length > 1) {
      const next: AudioNode[] = [];
      for (let i = 0; i < level.length; i += 2) {
        if (i + 1 < level.length) {
          const sum = origCreateGain();
          treeNodes.push(sum);
          rawNodeConnect.call(level[i], sum);
          rawNodeConnect.call(level[i + 1], sum);
          next.push(sum);
        } else {
          next.push(level[i]);
        }
      }
      level = next;
    }
    rawNodeConnect.call(level[0], target);
  };

  let score: DemoScore | null = null;
  try {
    score = new DemoScore(ctx, masterGain);
    const totalRenderSec = totalRenderFrames / sampleRate;
    let step = preRollStartStep;
    let fullAt = step * stepSeconds;
    while (step < DEMO_TOTAL_STEPS && fullAt - preRollOriginSec < totalRenderSec) {
      score.schedule(step, fullAt, stepSeconds);
      step++;
      fullAt = step * stepSeconds;
    }

    connectPairwiseTree(echoInputs, echoNode);
    connectPairwiseTree(mixInputs, mixNode);

    const rendered = await ctx.startRendering();
    if (skipSamples <= 0) return decodeAudioBufferToPcm(rendered, maxBytes);
    const endSample = Math.min(rendered.length, skipSamples + frameCount);
    const avail = Math.max(0, endSample - skipSamples);
    const slicedChannels: Float32Array[] = [];
    const useExactCopy = copyOutPeakBytes <= maxBytes;
    for (let c = 0; c < rendered.numberOfChannels; c++) {
      const rawCh = rendered.getChannelData(c);
      if (useExactCopy) {
        const out = new Float32Array(frameCount);
        if (avail > 0) out.set(rawCh.subarray(skipSamples, endSample), 0);
        slicedChannels.push(out);
      } else {
        if (avail > 0) rawCh.copyWithin(0, skipSamples, endSample);
        if (avail < frameCount) rawCh.fill(0, avail, frameCount);
        slicedChannels.push(rawCh.subarray(0, frameCount));
      }
    }
    const mono = buildMonoMixdown(slicedChannels, frameCount);
    const residentBytes = useExactCopy
      ? residentPcmBufferCount(slicedChannels.length) * frameCount * Float32Array.BYTES_PER_ELEMENT
      : (rendered.numberOfChannels * rendered.length + (slicedChannels.length > 1 ? frameCount : 0)) * Float32Array.BYTES_PER_ELEMENT;
    return {
      sampleRate: rendered.sampleRate,
      numberOfChannels: slicedChannels.length,
      length: frameCount,
      durationMs: (frameCount / rendered.sampleRate) * 1000,
      channels: slicedChannels,
      mono,
      byteLength: residentBytes,
    };
  } finally {
    try { score?.dispose(); } catch { /* ignore */ }
    for (const node of createdNodes) {
      try { node.disconnect(); } catch { /* ignore */ }
    }
    for (const node of treeNodes) {
      try { node.disconnect(); } catch { /* ignore */ }
    }
    try { masterGain.disconnect(); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Pure JS W3C Web Audio-spec Blackman / 512-FFT Analyzer (0 DOM dependencies)
// ---------------------------------------------------------------------------

// W3C Web Audio API AnalyserNode Blackman window (alpha = 0.16, denominator = N matching Blink RealtimeAnalyser).
const BLACKMAN_512 = (() => {
  const n = OFFLINE_FFT_SIZE;
  const w = new Float64Array(n);
  const a0 = 0.42;
  const a1 = 0.5;
  const a2 = 0.08;
  const twoPiOverN = (2 * Math.PI) / n;
  const fourPiOverN = (4 * Math.PI) / n;
  for (let i = 0; i < n; i++) {
    w[i] = a0 - a1 * Math.cos(twoPiOverN * i) + a2 * Math.cos(fourPiOverN * i);
  }
  return w;
})();

// Precomputed radix-2 bit-reversal & twiddle tables for N = 512 (zero per-frame allocations).
const FFT_BIT_REV_512 = (() => {
  const n = OFFLINE_FFT_SIZE;
  const rev = new Uint16Array(n);
  const bits = 9; // log2(512)
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    rev[i] = r;
  }
  return rev;
})();

const FFT_COS_512 = (() => {
  const half = OFFLINE_FFT_SIZE >> 1;
  const cos = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    cos[k] = Math.cos((-2 * Math.PI * k) / OFFLINE_FFT_SIZE);
  }
  return cos;
})();

const FFT_SIN_512 = (() => {
  const half = OFFLINE_FFT_SIZE >> 1;
  const sin = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    sin[k] = Math.sin((-2 * Math.PI * k) / OFFLINE_FFT_SIZE);
  }
  return sin;
})();

/** In-place 512-point radix-2 Cooley-Tukey forward FFT (`X[k] = sum x[n] e^{-i 2 pi k n / N}`). */
function fft512InPlace(re: Float64Array, im: Float64Array): void {
  const n = OFFLINE_FFT_SIZE;
  for (let i = 0; i < n; i++) {
    const j = FFT_BIT_REV_512[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      let twIdx = 0;
      for (let k = 0; k < half; k++) {
        const wr = FFT_COS_512[twIdx];
        const wi = FFT_SIN_512[twIdx];
        twIdx += step;
        const even = start + k;
        const odd = even + half;
        const or = re[odd] * wr - im[odd] * wi;
        const oi = re[odd] * wi + im[odd] * wr;
        re[odd] = re[even] - or;
        im[odd] = im[even] - oi;
        re[even] += or;
        im[even] += oi;
      }
    }
  }
}

/**
 * Pure-JS W3C Web Audio `AnalyserNode` equivalent (fftSize = 512, Blackman window,
 * temporal smoothing, `-100 .. -30 dB` → `Uint8Array(256)`).
 */
export class OfflineFftAnalyzer {
  public readonly minDecibels: number;
  public readonly maxDecibels: number;
  private readonly re = new Float64Array(OFFLINE_FFT_SIZE);
  private readonly im = new Float64Array(OFFLINE_FFT_SIZE);
  private readonly smoothedMag = new Float64Array(OFFLINE_BIN_COUNT);
  private readonly bins = new Uint8Array(OFFLINE_BIN_COUNT);

  constructor(options?: { readonly minDecibels?: number; readonly maxDecibels?: number }) {
    this.minDecibels = options?.minDecibels ?? OFFLINE_MIN_DECIBELS;
    this.maxDecibels = options?.maxDecibels ?? OFFLINE_MAX_DECIBELS;
  }

  public reset(): void {
    this.smoothedMag.fill(0);
    this.bins.fill(0);
  }

  /**
   * Analyze a 512-sample mono window ending at `endSampleExclusive` (matching how Chromium
   * `AnalyserNode` reads the most recent `fftSize` samples up to the current playback position).
   * Applies linear `gain` (matching live `masterGain` before `AnalyserNode`, M4).
   * Samples before index 0 or past `mono.length` are zero-padded.
   */
  public analyzeWindow(
    mono: Float32Array,
    endSampleExclusive: number,
    smoothingTimeConstant: number,
    gain = 1,
  ): Uint8Array {
    const n = OFFLINE_FFT_SIZE;
    const s = Math.max(0, Math.min(0.9999, Number.isFinite(smoothingTimeConstant) ? smoothingTimeConstant : 0.78));
    const safeGain = Number.isFinite(gain) ? Math.max(0, gain) : 1;
    const oneMinusS = 1 - s;
    const startSample = Math.floor(endSampleExclusive) - n;
    const monoLen = mono.length;

    for (let i = 0; i < n; i++) {
      const idx = startSample + i;
      const sample = idx >= 0 && idx < monoLen ? mono[idx] * safeGain : 0;
      this.re[i] = sample * BLACKMAN_512[i];
      this.im[i] = 0;
    }

    fft512InPlace(this.re, this.im);

    const invN = 1 / n;
    const minDb = this.minDecibels;
    const invRangeDb = 1 / (this.maxDecibels - minDb);
    const binCount = OFFLINE_BIN_COUNT;

    for (let k = 0; k < binCount; k++) {
      // Blink `RealtimeAnalyser::DoFFTAnalysis`: DC has imag = 0, bins 0..N/2-1 scaled by 1/N.
      const reK = this.re[k];
      const imK = k === 0 ? 0 : this.im[k];
      const mag = Math.hypot(reK, imK) * invN;
      let sm = s * this.smoothedMag[k] + oneMinusS * mag;
      if (!Number.isFinite(sm) || sm < 0) sm = 0;
      this.smoothedMag[k] = sm;

      if (sm <= 0) {
        this.bins[k] = 0;
      } else {
        const db = 20 * Math.log10(sm);
        const scaled = 255 * (db - minDb) * invRangeDb;
        this.bins[k] = scaled <= 0 ? 0 : scaled >= 255 ? 255 : Math.floor(scaled);
      }
    }

    return this.bins;
  }
}

export interface OfflineAudioFrameOptions {
  readonly source: 'none' | 'synth' | 'file';
  readonly playing: boolean;
  readonly trackName: string;
  readonly bpm: number;
  /** Linear gain applied to file PCM before FFT (matches live `masterGain`, default 0.72 for file, 1 for pre-scaled synth, M4). */
  readonly volume?: number;
  readonly audioOffsetMs?: number;
  readonly demoStartStep?: number;
  readonly demoTrackMap?: DemoTrackMap;
  readonly beatGrid?: BeatGrid | null;
  readonly fileTempoOffsetMs?: number;
  /** Optional PCM read timestamp (ms) when `track` is a stitched export-window buffer (`R6-M3`). */
  readonly pcmTimeMs?: number;
  /** Optional underlying source duration (ms) for segment-ended detection on stitched tracks (`R6-M3`). */
  readonly segmentDurationMs?: number;
}

/**
 * Deterministic per-frame audio analyzer feeding `StageEngine.renderOfflineFrame(nowMs, audioMetrics)`.
 * Combines `OfflineFftAnalyzer` over decoded PCM with the exact shared `computeAudioMetrics(...)` math.
 */
export class OfflineAudioAnalyzer {
  private readonly fft = new OfflineFftAnalyzer();
  private readonly metricsState: AudioMetricsState = createAudioMetricsState();
  private readonly track: OfflinePcmTrack | null;

  constructor(track: OfflinePcmTrack | null) {
    this.track = track;
  }

  public reset(): void {
    this.fft.reset();
    resetAudioMetricsState(this.metricsState);
  }

  /** Compute deterministic `AudioMetrics` at exact media timestamp `mediaMs` and frame step `dtSec`. */
  public sampleAt(
    mediaMs: number,
    dtSec: number,
    opts: OfflineAudioFrameOptions,
  ): AudioMetrics {
    const audioOffsetMs = opts.audioOffsetMs ?? 0;
    const rawTrackMs = mediaMs + audioOffsetMs;
    const trackTimeMs = Math.max(0, rawTrackMs);
    const bpm = Math.max(70, Math.min(180, Number.isFinite(opts.bpm) ? opts.bpm : 128));

    let audibleStep: number | undefined;
    let demo: AudioMetrics['demo'];
    let effectivePlaying = opts.playing && rawTrackMs >= 0;

    const sourceDurationMs = opts.segmentDurationMs ?? this.track?.durationMs ?? 0;
    if (opts.source === 'synth') {
      const startStep = opts.demoStartStep ?? 0;
      const step = Math.min(DEMO_TOTAL_STEPS, startStep + (trackTimeMs / 1000) * (bpm / 15));
      audibleStep = step;
      demo = getDemoPosition(step);
      if (step >= DEMO_TOTAL_STEPS) {
        effectivePlaying = false;
        this.metricsState.beatPulse = 0;
      }
    } else if (opts.source === 'file' && opts.demoTrackMap) {
      const ended = sourceDurationMs > 0 ? trackTimeMs >= sourceDurationMs : false;
      demo = getDemoTrackPosition(opts.demoTrackMap, trackTimeMs, ended);
      if (ended) effectivePlaying = false;
    } else if (opts.source === 'file' && sourceDurationMs > 0 && trackTimeMs >= sourceDurationMs) {
      effectivePlaying = false;
    }

    let bins: Uint8Array | null = null;
    if (effectivePlaying && this.track) {
      const fftReadMs = opts.pcmTimeMs !== undefined ? Math.max(0, opts.pcmTimeMs) : trackTimeMs;
      const endSample = Math.floor((fftReadMs / 1000) * this.track.sampleRate);
      const smoothing = analyserSmoothingForDt(dtSec);
      const gain = opts.source === 'file' ? (opts.volume ?? 0.72) : (opts.volume ?? 1);
      bins = this.fft.analyzeWindow(this.track.mono, endSample, smoothing, gain);
    }

    const effectiveBpm = opts.demoTrackMap?.bpm ?? opts.beatGrid?.bpm ?? bpm;
    const ctx: AudioMetricsContext = {
      playing: effectivePlaying,
      source: opts.source,
      trackName: opts.trackName,
      bpm: effectiveBpm,
      playbackMs: trackTimeMs,
      demo,
      trackMap: opts.demoTrackMap,
      audibleStep,
      demoStarted: audibleStep !== undefined ? rawTrackMs >= 0 : undefined,
      beatGrid: opts.source === 'file' ? (opts.beatGrid ?? null) : null,
      fileTempoOffsetMs: opts.fileTempoOffsetMs ?? 0,
    };

    // R7-M3: Pass monotonic export-window clock (`pcmTimeMs ?? mediaMs`) into `computeAudioMetrics` so beat onset
    // cooldown never resets or jumps backward across stitched cue / volume boundaries.
    return computeAudioMetrics(bins, dtSec, this.metricsState, opts.pcmTimeMs ?? mediaMs, ctx);
  }
}
