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
  const byteLength = assertPcmMemoryBudget(channels.length, length, maxBytes);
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
  const byteLength = assertPcmMemoryBudget(buffer.numberOfChannels, buffer.length, maxBytes);
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  const mono = buildMonoMixdown(channels, buffer.length);
  return {
    sampleRate: buffer.sampleRate,
    numberOfChannels: channels.length,
    length: buffer.length,
    durationMs: (buffer.length / buffer.sampleRate) * 1000,
    channels,
    mono,
    byteLength,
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

/**
 * Decode uploaded or setlist audio bytes (`WAV` / `MP3` / `OGG` / `AAC`) via `OfflineAudioContext.decodeAudioData`
 * into a budget-checked `OfflinePcmTrack`. Checks the 256 MiB PCM cap BEFORE calling `decodeAudioData` (H1)
 * using explicit duration, WAV header parsing, or `<audio preload="metadata">`, plus a post-decode guard.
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
  const expectedChannels = Math.max(1, Math.floor(options?.expectedChannels ?? 2));

  // Pre-check 1: explicit caller-known duration (e.g. HTMLAudioElement.duration in Studio) BEFORE copying or decoding.
  if (options?.expectedDurationSec !== undefined && Number.isFinite(options.expectedDurationSec) && options.expectedDurationSec > 0) {
    assertPcmMemoryBudget(expectedChannels, Math.ceil(options.expectedDurationSec * sampleRate), maxBytes);
  }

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

  // Pre-check 2 & 3 BEFORE copying the full payload into a new ArrayBuffer (H1/L3).
  if (source instanceof Blob) {
    const headerSlice = new Uint8Array(await source.slice(0, Math.min(source.size, 1024)).arrayBuffer());
    const wavHdr = probeWavHeader(headerSlice);
    if (wavHdr) {
      assertPcmMemoryBudget(wavHdr.numberOfChannels, Math.ceil(wavHdr.durationSec * sampleRate), maxBytes);
    } else if (options?.expectedDurationSec === undefined) {
      const metaDur = await probeMediaElementDurationSec(source);
      if (metaDur !== null) {
        assertPcmMemoryBudget(expectedChannels, Math.ceil(metaDur * sampleRate), maxBytes);
      }
    }
  } else {
    const view = source instanceof Uint8Array ? source : new Uint8Array(source);
    const wavHdr = probeWavHeader(view);
    if (wavHdr) {
      assertPcmMemoryBudget(wavHdr.numberOfChannels, Math.ceil(wavHdr.durationSec * sampleRate), maxBytes);
    } else if (options?.expectedDurationSec === undefined && typeof Blob !== 'undefined') {
      const metaDur = await probeMediaElementDurationSec(new Blob([view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer]));
      if (metaDur !== null) {
        assertPcmMemoryBudget(expectedChannels, Math.ceil(metaDur * sampleRate), maxBytes);
      }
    }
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

  const frameCount = Math.max(1, Math.ceil((options.durationMs / 1000) * sampleRate));
  assertPcmMemoryBudget(2, frameCount, maxBytes);

  const Ctor = (globalThis as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  }).OfflineAudioContext ?? (globalThis as unknown as {
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  }).webkitOfflineAudioContext;
  if (!Ctor) {
    throw new Error('OfflineAudioContext is unavailable in this environment.');
  }

  const ctx = new Ctor(2, frameCount, sampleRate);
  const masterGain = ctx.createGain();
  masterGain.gain.value = volume;
  masterGain.connect(ctx.destination);

  const score = new DemoScore(ctx, masterGain);
  const stepSeconds = 15 / bpm;
  const durationSec = options.durationMs / 1000;
  const firstIntegerStep = Math.ceil(startStep);
  let step = firstIntegerStep;
  let at = (firstIntegerStep - startStep) * stepSeconds;
  while (step < DEMO_TOTAL_STEPS && at < durationSec) {
    score.schedule(step, at, stepSeconds);
    step++;
    at = (step - startStep) * stepSeconds;
  }

  try {
    const rendered = await ctx.startRendering();
    return decodeAudioBufferToPcm(rendered, maxBytes);
  } finally {
    score.dispose();
    masterGain.disconnect();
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
      const ended = this.track ? trackTimeMs >= this.track.durationMs : false;
      demo = getDemoTrackPosition(opts.demoTrackMap, trackTimeMs, ended);
      if (ended) effectivePlaying = false;
    } else if (opts.source === 'file' && this.track && trackTimeMs >= this.track.durationMs) {
      effectivePlaying = false;
    }

    let bins: Uint8Array | null = null;
    if (effectivePlaying && this.track) {
      const endSample = Math.floor((trackTimeMs / 1000) * this.track.sampleRate);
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

    return computeAudioMetrics(bins, dtSec, this.metricsState, mediaMs, ctx);
  }
}
