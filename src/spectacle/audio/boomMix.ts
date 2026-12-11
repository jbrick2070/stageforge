import type { OfflinePcmTrack } from '../../capture/offlineAudio';
import type { ShowTimeline } from '../../data/showFile';
import type { ShowCue } from '../../types/show';
import type { SpectacleDocument, SpectacleVec3 } from '../../types/spectacleTypes';
import { compileFireworkDocument, listShowBursts, type ShowBurst } from '../fireworks/shellCompiler';
import {
  ACOUSTICS_SENTINEL,
  acousticDelayMs,
  acousticGain,
  BOOM_BANK_BYTES,
  BOOM_BANK_SEED,
  BOOM_GRAIN_SECONDS,
  clampSpeedOfSound,
  DEFAULT_LISTENING_POSITION_M,
  grainIndexFor,
  hash32,
  synthesizeBoomBank,
  type BoomBank,
} from './boomBank';

/**
 * Wave F3 acoustic speed-of-sound boom mixer (lazy chunk).
 *
 *  - OFFLINE: a deterministic in-place PCM mix. Preflight (`FL13`) checks `pcmBytes + boomBankBytes <= 256 MiB`
 *    BEFORE any allocation; every scheduled break is heard at `t_sound = burstMs + delayMs` from the listening
 *    position (`environment.listeningPositionM ?? [0, 2, 25]`), grain chosen by `hash32(showSeed, event.id)`, mixed
 *    into the front L/R pair of `pcm.channels` with a soft saturation clamp to `[-1, 1]`. Show times are mapped back
 *    to media / track time through the inverse of the runtime's media → show map (LTC chase / time map, `H1`), and
 *    booms that fall outside the track are counted in `droppedOutOfRange`. Registered by the spectacle runtime as its
 *    acoustic audio-prep hook so Wave E's offline exporter mixes booms into the exported audio when `acoustics.enabled`.
 *  - LIVE: a WebAudio scheduler (`AudioBufferSourceNode.start(ctx.currentTime + delaySec)`) that only plays on a
 *    running, user-gesture-activated `AudioContext`, and is strictly silent on blackout, offline export and in XR.
 * The delay shifts AUDIO ONLY; visual break times are never touched. VIRTUAL PREVIEW ONLY.
 */
export { ACOUSTICS_SENTINEL, acousticDelayMs, acousticGain, grainIndexFor };
export { clampCaliberMm, sizeFromCaliberMm, solveLiftTimeMs } from '../fireworks/effectLibrary';

export const BOOM_MIX_MAX_BYTES = 256 * 1024 * 1024;
/** Mix level of a boom at the 50 m reference distance. */
export const BOOM_MIX_LEVEL = 0.5;
/** Soft saturation knee (`|x| > knee` is compressed smoothly towards 1). */
export const BOOM_SOFT_KNEE = 0.8;
export const LIVE_BOOM_LOOKAHEAD_MS = 200;
export const LIVE_BOOM_MAX_VOICES = 32;
/** `L8`: backward show-clock movement up to this much is treated as jitter, not a seek. */
export const LIVE_BOOM_JITTER_MS = 30;
/** Forward jumps larger than this are treated as a seek. */
export const LIVE_BOOM_SEEK_MS = 500;

export interface PlannedBoom {
  key: string;
  eventId: string;
  /** Visual break (take ms) — unchanged by acoustics. */
  burstShowMs: number;
  /** Heard at `burstShowMs + delayMs`. */
  soundShowMs: number;
  delayMs: number;
  distanceM: number;
  gain: number;
  grain: number;
}

const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function listeningPosition(doc: SpectacleDocument | null | undefined): SpectacleVec3 {
  const p = doc?.environment?.listeningPositionM;
  return p && p.every(Number.isFinite) ? [p[0], p[1], p[2]] : [...DEFAULT_LISTENING_POSITION_M] as SpectacleVec3;
}

/** Plan every boom of `bursts` (sorted by `soundShowMs`, then key). Pure. */
export function planBooms(bursts: readonly ShowBurst[], doc: SpectacleDocument | null | undefined): PlannedBoom[] {
  const listener = listeningPosition(doc);
  const c = clampSpeedOfSound(doc?.acoustics?.speedOfSoundMps);
  const seed = doc?.seed ?? 0;
  return bursts.map((b) => {
    const d = distance(b.burstM, listener);
    const delayMs = acousticDelayMs(d, c);
    return {
      key: b.key, eventId: b.eventId, burstShowMs: b.showMs, soundShowMs: b.showMs + delayMs, delayMs, distanceM: d,
      gain: acousticGain(d), grain: grainIndexFor(b.family, b.sizeM, hash32(seed, b.eventId)),
    };
  }).sort((a, b) => a.soundShowMs - b.soundShowMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Plan the booms of a document's take schedule (compiles the document; pure). */
export function planDocumentBooms(
  doc: SpectacleDocument | null | undefined, timeline: ShowTimeline | undefined, cues: readonly ShowCue[] = [],
): PlannedBoom[] {
  if (!doc?.programs?.length || !timeline) return [];
  const compiled = compileFireworkDocument(doc);
  return planBooms(listShowBursts(compiled, timeline, cues, doc.programs), doc);
}

export interface BoomMixOptions {
  /** Show time (ms) of PCM sample 0 (default 0). Ignored when `showToPcmMs` is supplied. */
  pcmOffsetMs?: number;
  /**
   * `H1`: maps a boom's show time (ms) to its PCM-relative time (ms) — the inverse of the runtime's media → show map
   * plus the analyzer's audio offset. A non-finite result means "outside the track" (counted, never mixed).
   */
  showToPcmMs?: (showMs: number) => number;
  /**
   * `R8-M3`: maps a boom's show time (ms) to ALL matching PCM-relative times (ms) across piecewise LTC cues
   * (empty when unplayed across a jump; multiple entries if repeated across backward cuts).
   */
  showToPcmMsAll?: (showMs: number) => readonly number[];
  bankSeed?: number;
  /** Reuse an already synthesized bank (tests). */
  bank?: BoomBank;
  /** R12-M4: Additional live caller-owned PCM bytes already resident alongside `pcm`, enforced in the 256 MiB preflight. */
  reservedPcmBytes?: number;
  /** R12-L1: Exported PCM sample interval `[fromSample, toSample)` so booms whose entire tail falls outside the excerpt are never mixed or counted. */
  sampleWindow?: readonly [number, number];
}

export interface BoomMixReport {
  enabled: boolean;
  booms: number;
  mixed: number;
  /** `H1`: booms whose sound time maps outside the PCM track (reported, never silently lost). */
  droppedOutOfRange: number;
  bankBytes: number;
}

export class BoomMixBudgetError extends Error {
  constructor(readonly requiredBytes: number) {
    super(`Acoustic boom mix needs ${requiredBytes} B (PCM + boom bank), over the ${BOOM_MIX_MAX_BYTES} B (256 MiB) budget; export without Speed-of-Sound Delay or shorten the audio.`);
    this.name = 'BoomMixBudgetError';
  }
}

/** `FL13` / `R12-M4` preflight: throws BEFORE any allocation when `pcmBytes + reservedBytes + bank > 256 MiB`. */
export function preflightBoomMix(pcmBytes: number, reservedBytes = 0): number {
  const base = Math.max(0, Number.isFinite(pcmBytes) ? pcmBytes : Infinity);
  const extra = Math.max(0, Number.isFinite(reservedBytes) ? reservedBytes : Infinity);
  const required = base + extra + BOOM_BANK_BYTES;
  if (!(required <= BOOM_MIX_MAX_BYTES)) throw new BoomMixBudgetError(required);
  return required;
}

/** Smooth saturation: identity below the knee, `tanh` compression above it, always inside `(-1, 1)`. */
export function softSaturate(x: number): number {
  const a = Math.abs(x);
  if (a <= BOOM_SOFT_KNEE) return x;
  const room = 1 - BOOM_SOFT_KNEE;
  return Math.sign(x) * (BOOM_SOFT_KNEE + room * Math.tanh((a - BOOM_SOFT_KNEE) / room));
}

const disabledReport = (): BoomMixReport => ({ enabled: false, booms: 0, mixed: 0, droppedOutOfRange: 0, bankBytes: 0 });

/**
 * Mix planned booms in place into `pcm.channels` (deterministic). Stereo grains go to the front L/R pair only
 * (channels 0 and 1, `L9`); centre / LFE / surround channels (`>= 2`) are never touched. Mono tracks get L+R / 2.
 */
export function mixBoomsIntoPcm(pcm: OfflinePcmTrack, booms: readonly PlannedBoom[], options: BoomMixOptions = {}): BoomMixReport {
  preflightBoomMix(pcm.byteLength, options.reservedPcmBytes);
  if (booms.length === 0) return { enabled: true, booms: 0, mixed: 0, droppedOutOfRange: 0, bankBytes: 0 };
  const bank = options.bank ?? synthesizeBoomBank(options.bankSeed ?? BOOM_BANK_SEED);
  const sr = pcm.sampleRate;
  const ratio = bank.sampleRate / sr;
  const offset = options.pcmOffsetMs ?? 0;
  const toPcmMs = options.showToPcmMs ?? ((showMs: number) => showMs - offset);
  const toPcmMsAll = options.showToPcmMsAll;
  const channels = pcm.channels;
  const mixChannels = Math.min(2, channels.length);
  const mono = channels.length === 1;
  const length = pcm.length;
  const winFrom = options.sampleWindow ? Math.max(0, Math.min(length, options.sampleWindow[0])) : 0;
  const winTo = options.sampleWindow ? Math.max(winFrom, Math.min(length, options.sampleWindow[1])) : length;
  const touched: Array<[number, number]> = [];
  let mixed = 0;
  let droppedOutOfRange = 0;
  for (const boom of booms) {
    const grain = bank.grains[boom.grain];
    if (!grain) continue;
    const pcmTimes = toPcmMsAll ? toPcmMsAll(boom.soundShowMs) : [toPcmMs(boom.soundShowMs)];
    let mixedAny = false;
    for (const pcmMs of pcmTimes) {
      if (!Number.isFinite(pcmMs)) continue;
      // R5-L1: Align onset to `round(showSample) - round(cutSample)` so range cuts at non-integer-sample
      // boundaries (e.g. 44.1 kHz at 284,005 ms) match a literal slice of the full-show mix bit-for-bit.
      const start = Math.round((boom.soundShowMs / 1000) * sr) - Math.round(((boom.soundShowMs - pcmMs) / 1000) * sr);
      const frames = Math.floor((grain.left.length - 1) / ratio);
      const from = Math.max(winFrom, start);
      const to = Math.min(winTo, start + frames);
      if (to <= from) continue;
      const amp = boom.gain * BOOM_MIX_LEVEL;
      for (let c = 0; c < mixChannels; c++) {
        const ch = channels[c];
        const src = c === 0 ? grain.left : grain.right;
        for (let i = from; i < to; i++) {
          const pos = (i - start) * ratio;
          const j = Math.floor(pos);
          const f = pos - j;
          const s = mono
            ? 0.5 * ((grain.left[j] + grain.right[j]) * (1 - f) + (grain.left[j + 1] + grain.right[j + 1]) * f)
            : src[j] * (1 - f) + src[j + 1] * f;
          ch[i] += s * amp;
        }
      }
      touched.push([from, to]);
      mixed++;
      mixedAny = true;
    }
    if (!mixedAny) droppedOutOfRange++;
  }
  // Soft-saturate every touched sample of the mixed channels once (merged ranges).
  touched.sort((a, b) => a[0] - b[0]);
  let cur: [number, number] | null = null;
  const apply = (r: [number, number]) => {
    for (let c = 0; c < mixChannels; c++) {
      const ch = channels[c];
      for (let i = r[0]; i < r[1]; i++) ch[i] = softSaturate(ch[i]);
    }
  };
  for (const r of touched) {
    if (cur && r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]);
    else {
      if (cur) apply(cur);
      cur = [r[0], r[1]];
    }
  }
  if (cur) apply(cur);
  return { enabled: true, booms: booms.length, mixed, droppedOutOfRange, bankBytes: bank.byteLength };
}

/**
 * Offline entry: when `doc.acoustics.enabled`, mix every scheduled break's acoustically delayed boom into `pcm`.
 * Rejects (throws) before allocating when the 256 MiB budget would be exceeded.
 */
export function mixFireworkBoomsIntoPcm(
  pcm: OfflinePcmTrack, doc: SpectacleDocument | null | undefined, timeline: ShowTimeline | undefined,
  cues: readonly ShowCue[] = [], options: BoomMixOptions = {},
): BoomMixReport {
  if (!doc?.acoustics?.enabled) return disabledReport();
  preflightBoomMix(pcm.byteLength, options.reservedPcmBytes);
  return mixBoomsIntoPcm(pcm, planDocumentBooms(doc, timeline, cues), options);
}

/** Monotonic piecewise time-map segment attached to composite LTC hooks (`R8-M3`/`R9-M2`/`R9-M3`). */
export interface ShowTimeMapSegment {
  readonly mediaStartMs: number;
  readonly mediaEndMs: number;
  readonly resolve: (mediaMs: number) => number;
  /** R9-M3: When `false`, segment 0 does not extrapolate backward before `mediaStartMs` into unplayed pre-cut time. */
  readonly allowPreRoll?: boolean;
}

export type PiecewiseShowTimeMap = ((mediaMs: number) => number) & {
  readonly segments?: readonly ShowTimeMapSegment[];
};

/** Show time → media time (ms) inside `[minMediaMs, pcmDurationMs]`; non-finite when the show time is outside the window. */
export type ShowToMediaMs = (showMs: number, pcmDurationMs: number, minMediaMs?: number) => number;
/** Show time → ALL matching media times (ms) across piecewise LTC segments (`R8-M3`). */
export type ShowToMediaMsAll = (showMs: number, pcmDurationMs: number, minMediaMs?: number) => readonly number[];

/** Invert a monotonic continuous map over an arbitrary finite interval `[loMs, hiMs]`, rejecting jump discontinuities (`R8-M3`). */
function invertMonotonicRange(
  map: (mediaMs: number) => number,
  showMs: number,
  loMs: number,
  hiMs: number,
): number {
  if (!Number.isFinite(showMs) || !Number.isFinite(loMs) || !Number.isFinite(hiMs) || hiMs < loMs) return NaN;
  const fLo = map(loMs);
  const fHi = map(hiMs);
  if (!(showMs >= fLo && showMs <= fHi)) return NaN;
  if (hiMs === loMs) return Math.abs(fLo - showMs) <= 1 ? loMs : NaN;
  let lo = loMs;
  let hi = hiMs;
  for (let i = 0; i < 64 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    if (map(mid) < showMs) lo = mid;
    else hi = mid;
  }
  const a = map(lo);
  const b = map(hi);
  // R8-M3: Reject jump discontinuities where `showMs` sits in an unplayed gap skipped by a sudden cue cut or re-lock jump.
  if (Math.min(Math.abs(a - showMs), Math.abs(b - showMs)) > 1) return NaN;
  if (hi > lo && (b - a) / (hi - lo) > 10) return NaN;
  return b > a ? lo + ((showMs - a) / (b - a)) * (hi - lo) : hi;
}

/**
 * `H1` / `R4-M3` / `R8-M3`: invert a media → show map over `[minMediaMs, pcmDurationMs]`, returning ALL matching
 * media times across piecewise monotonic segments (empty when unplayed; handles both forward jumps and backward cuts).
 */
export function invertShowTimeMapAll(
  map: PiecewiseShowTimeMap,
  showMs: number,
  pcmDurationMs: number,
  minMediaMs = 0,
): number[] {
  const hiMs = Number.isFinite(pcmDurationMs) ? Math.max(0, pcmDurationMs) : 0;
  const loMs = Number.isFinite(minMediaMs) ? Math.min(0, minMediaMs) : 0;
  if (!Number.isFinite(showMs)) return [];
  const segs = map.segments;
  if (segs && segs.length > 0) {
    const out: number[] = [];
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      // R9-M3: Only extrapolate segment 0 backward into `loMs` when it is continuous across `mediaMs = 0` (`allowPreRoll !== false`).
      const segLo = (i === 0 && seg.mediaStartMs === 0 && seg.allowPreRoll !== false)
        ? loMs
        : Math.max(loMs, seg.mediaStartMs);
      const segHi = Math.min(hiMs, seg.mediaEndMs);
      if (segHi < segLo) continue;
      const t = invertMonotonicRange(seg.resolve, showMs, segLo, segHi);
      if (Number.isFinite(t)) {
        // R9-M2 / R10-L1: Every segment has half-open domain `[mediaStartMs, mediaEndMs)` and strictly `< hiMs` so
        // booms at an excluded cue cut or the exact export end never fire or spill past the exported window.
        if (t >= seg.mediaEndMs - 1e-6 || t >= hiMs - 1e-6) continue;
        if (out.length === 0 || Math.abs(t - out[out.length - 1]) > 1e-3) out.push(t);
      }
    }
    return out;
  }
  const single = invertMonotonicRange(map, showMs, loMs, hiMs);
  return Number.isFinite(single) && single < hiMs - 1e-6 ? [single] : [];
}

/**
 * `H1` / `R4-M3` / `R8-M3`: invert a media → show map over `[minMediaMs, pcmDurationMs]` (default `minMediaMs = 0`;
 * negative `minMediaMs` preserves pre-cut boom tails whose audio decays across the range start). Returns `NaN` when
 * `showMs` lies outside played segments or inside an unplayed jump discontinuity.
 */
export function invertShowTimeMap(
  map: PiecewiseShowTimeMap,
  showMs: number,
  pcmDurationMs: number,
  minMediaMs = 0,
): number {
  const matches = invertShowTimeMapAll(map, showMs, pcmDurationMs, minMediaMs);
  return matches.length > 0 ? matches[0] : NaN;
}

export interface BoomAudioPrepOptions {
  /** Track time = media time + `audioOffsetMs` (the offline analyzer's convention). */
  audioOffsetMs?: number;
  /** Requested export window duration in ms (`R11-L1`: upper half-open bound so booms after the excerpt are excluded). */
  exportDurationMs?: number;
  /** R12-M4: Additional live caller-owned PCM bytes already resident alongside `pcm`. */
  reservedPcmBytes?: number;
}

/**
 * The runtime's acoustic audio-prep hook (reads the CURRENT document / take at export time). `showToMediaMs` inverts
 * the runtime's media → show map (identity when absent). Each PCM track is mixed at most once (`L9`: exporting the
 * same caller-supplied track twice never stacks the booms).
 */
export function createBoomAudioHook(
  getDoc: () => SpectacleDocument | null,
  getSchedule: () => { timeline: ShowTimeline | undefined; cues: readonly ShowCue[] },
  showToMediaMs: ShowToMediaMs = (showMs, maxMs = Infinity, minMs = 0) => (showMs >= minMs && showMs < maxMs ? showMs : NaN),
  onReport?: (report: BoomMixReport) => void,
  showToMediaMsAll?: ShowToMediaMsAll,
): (pcm: OfflinePcmTrack, options?: BoomAudioPrepOptions) => BoomMixReport {
  // R5-L2: Cache the report per mixed PCM buffer (`L9`: never double-mix, yet still publish the report on re-export).
  const mixedReports = new WeakMap<object, BoomMixReport>();
  return (pcm: OfflinePcmTrack, options: BoomAudioPrepOptions = {}) => {
    const existing = mixedReports.get(pcm.channels);
    if (existing) {
      onReport?.(existing);
      return existing;
    }
    const { timeline, cues } = getSchedule();
    const offset = typeof options.audioOffsetMs === 'number' && Number.isFinite(options.audioOffsetMs) ? options.audioOffsetMs : 0;
    // R11-L1 / R12-L1: Bound boom search AND sample mixing strictly to the exported `[offset, offset + maxMediaMs)` window
    // so booms whose entire tail precedes the excerpt (or start at/after the excerpt end) are neither mixed nor counted.
    const maxMediaMs = typeof options.exportDurationMs === 'number' && Number.isFinite(options.exportDurationMs) && options.exportDurationMs > 0
      ? options.exportDurationMs
      : Math.max(0, pcm.durationMs - offset);
    const minMediaMs = -(BOOM_GRAIN_SECONDS * 1000);
    // R13-L1: Compute sample window as `[rawFrom, rawFrom + round(maxMediaMs * sr))` matching the offline audio
    // encoder's separate rounding of `sampleShift` and `totalAudioSamples` so boundary samples stay bit-exact at 44.1 kHz.
    const rawFrom = Math.round((offset / 1000) * pcm.sampleRate);
    const winFrom = Math.max(0, rawFrom);
    const winTo = Math.min(pcm.length, Math.max(winFrom, rawFrom + Math.round((maxMediaMs / 1000) * pcm.sampleRate)));
    const sampleWindow: readonly [number, number] = [winFrom, winTo];
    const reservedPcmBytes = options.reservedPcmBytes;
    const report = mixFireworkBoomsIntoPcm(pcm, getDoc(), timeline, cues, showToMediaMsAll
      ? {
          showToPcmMsAll: (showMs) => showToMediaMsAll(showMs, maxMediaMs, minMediaMs).map((m) => m + offset),
          sampleWindow,
          reservedPcmBytes,
        }
      : {
          showToPcmMs: (showMs) => showToMediaMs(showMs, maxMediaMs, minMediaMs) + offset,
          sampleWindow,
          reservedPcmBytes,
        });
    if (report.enabled) mixedReports.set(pcm.channels, report);
    onReport?.(report);
    return report;
  };
}

// ---------- live WebAudio scheduler ----------

interface LiveBoomNode {
  connect(node: unknown): unknown;
  disconnect(): void;
}

/** Minimal structural WebAudio surface (an `AudioContext`). */
export interface LiveBoomAudioContext {
  readonly state: string;
  readonly currentTime: number;
  readonly destination: unknown;
  createBuffer(channels: number, length: number, sampleRate: number): { copyToChannel(data: Float32Array, channel: number): void };
  createBufferSource(): LiveBoomNode & {
    buffer: unknown;
    start(when?: number): void;
    stop(when?: number): void;
    onended: (() => void) | null;
  };
  createGain(): LiveBoomNode & { gain: { value: number } };
}

export interface LiveBoomState {
  showMs: number;
  /** Blackout / offline / XR / acoustics off / no running context → silent, everything pending is stopped. */
  gated: boolean;
  /** `L9`: spectacle master level `0..1` (default 1); scales every boom voice. */
  master?: number;
}

type Source = ReturnType<LiveBoomAudioContext['createBufferSource']>;
type GainNode = ReturnType<LiveBoomAudioContext['createGain']>;
interface Voice { gain: GainNode; level: number }

const clampMaster = (m: number | undefined) => (typeof m === 'number' && Number.isFinite(m) ? Math.min(1, Math.max(0, m)) : 1);

export class LiveBoomScheduler {
  private bank: BoomBank | null = null;
  private buffers: unknown[] = [];
  private readonly voices = new Map<Source, Voice>();
  private readonly scheduled = new Set<string>();
  private lastShowMs: number | null = null;
  private plan: readonly PlannedBoom[] = [];
  private master = 1;

  constructor(private readonly ctx: LiveBoomAudioContext) {}

  /**
   * `M2`: a new plan (document edit, render-tier switch) keeps every already-triggered key that is still planned and
   * pre-marks everything already inside the played / look-ahead window, so no boom is ever started twice.
   */
  setPlan(plan: readonly PlannedBoom[]): void {
    if (plan === this.plan) return;
    const keys = new Set(plan.map((b) => b.key));
    for (const key of [...this.scheduled]) if (!keys.has(key)) this.scheduled.delete(key);
    const last = this.lastShowMs;
    if (last !== null && last >= 0) {
      for (const b of plan) if (b.soundShowMs <= last + LIVE_BOOM_LOOKAHEAD_MS) this.scheduled.add(b.key);
    }
    this.plan = plan;
  }

  private buffer(grain: number): unknown {
    if (!this.bank) {
      this.bank = synthesizeBoomBank();
      this.buffers = this.bank.grains.map((g) => {
        const b = this.ctx.createBuffer(2, g.left.length, this.bank!.sampleRate);
        b.copyToChannel(g.left, 0);
        b.copyToChannel(g.right, 1);
        return b;
      });
    }
    return this.buffers[grain];
  }

  private release(src: Source, voice: Voice): void {
    this.voices.delete(src);
    src.onended = null;
    try { src.disconnect(); } catch { /* already disconnected */ }
    try { voice.gain.disconnect(); } catch { /* already disconnected */ }
  }

  /** Start one voice; `false` when the 32-voice cap is reached (`L8`: the caller does NOT mark it played). */
  private play(grain: number, level: number, whenSec: number): boolean {
    if (this.voices.size >= LIVE_BOOM_MAX_VOICES) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer(grain);
    const g = this.ctx.createGain();
    g.gain.value = level * this.master;
    src.connect(g);
    g.connect(this.ctx.destination);
    const voice: Voice = { gain: g, level };
    src.onended = () => { this.release(src, voice); };
    this.voices.set(src, voice);
    src.start(this.ctx.currentTime + Math.max(0, whenSec));
    return true;
  }

  private setMaster(master: number): void {
    if (master === this.master) return;
    this.master = master;
    for (const v of this.voices.values()) v.gain.gain.value = v.level * master;
  }

  /** Advance on the authoritative show clock; schedules booms entering the look-ahead window. */
  update(state: LiveBoomState): number {
    const master = clampMaster(state.master);
    if (state.gated || master <= 0.001 || this.ctx.state !== 'running' || !Number.isFinite(state.showMs)) {
      this.stopAll();
      this.lastShowMs = null;
      return 0;
    }
    this.setMaster(master);
    let now = state.showMs;
    const last = this.lastShowMs;
    if (last !== null && now < last && now >= last - LIVE_BOOM_JITTER_MS) {
      // `L8`: small backward clock jitter — keep playing booms and evaluate at the furthest time already reached.
      now = last;
    } else if (last === null || now < last || now - last > LIVE_BOOM_SEEK_MS) {
      // Seek / loop / first frame: drop anything pending; never replay booms whose sound time already passed.
      this.stopAll();
      this.scheduled.clear();
      for (const b of this.plan) if (b.soundShowMs <= now) this.scheduled.add(b.key);
    }
    this.lastShowMs = now;
    let started = 0;
    const plan = this.plan;
    let lo = 0;
    let hi = plan.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (plan[mid].soundShowMs <= now) lo = mid + 1;
      else hi = mid;
    }
    for (let i = Math.max(0, lo - 4); i < plan.length && plan[i].soundShowMs <= now + LIVE_BOOM_LOOKAHEAD_MS; i++) {
      const b = plan[i];
      if (this.scheduled.has(b.key) || b.soundShowMs < now - 50) continue;
      if (!this.play(b.grain, b.gain * BOOM_MIX_LEVEL, (b.soundShowMs - now) / 1000)) continue;
      this.scheduled.add(b.key);
      started++;
    }
    return started;
  }

  /** Studio Test Launch boom: heard `delaySec` after the trigger (lift + acoustic delay). */
  schedulePreview(grain: number, gain: number, delaySec: number, master = 1): boolean {
    const m = clampMaster(master);
    if (this.ctx.state !== 'running' || m <= 0.001) return false;
    this.setMaster(m);
    return this.play(grain, gain * BOOM_MIX_LEVEL, delaySec);
  }

  /** Stop and disconnect every voice (`M3`: both the source and its gain node). */
  stopAll(): void {
    for (const [src, voice] of [...this.voices]) {
      try { src.stop(); } catch { /* already stopped */ }
      this.release(src, voice);
    }
    this.voices.clear();
  }

  getVoiceCount(): number {
    return this.voices.size;
  }

  dispose(): void {
    this.stopAll();
    this.scheduled.clear();
    this.lastShowMs = null;
    this.buffers = [];
    this.bank = null;
  }
}
