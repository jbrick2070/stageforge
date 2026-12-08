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
  bankSeed?: number;
  /** Reuse an already synthesized bank (tests). */
  bank?: BoomBank;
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

/** `FL13` preflight: throws BEFORE any allocation when `pcmBytes + bank > 256 MiB`. */
export function preflightBoomMix(pcmBytes: number): number {
  const required = Math.max(0, Number.isFinite(pcmBytes) ? pcmBytes : Infinity) + BOOM_BANK_BYTES;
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
  preflightBoomMix(pcm.byteLength);
  if (booms.length === 0) return { enabled: true, booms: 0, mixed: 0, droppedOutOfRange: 0, bankBytes: 0 };
  const bank = options.bank ?? synthesizeBoomBank(options.bankSeed ?? BOOM_BANK_SEED);
  const sr = pcm.sampleRate;
  const ratio = bank.sampleRate / sr;
  const offset = options.pcmOffsetMs ?? 0;
  const toPcmMs = options.showToPcmMs ?? ((showMs: number) => showMs - offset);
  const channels = pcm.channels;
  const mixChannels = Math.min(2, channels.length);
  const mono = channels.length === 1;
  const length = pcm.length;
  const touched: Array<[number, number]> = [];
  let mixed = 0;
  let droppedOutOfRange = 0;
  for (const boom of booms) {
    const grain = bank.grains[boom.grain];
    if (!grain) continue;
    const pcmMs = toPcmMs(boom.soundShowMs);
    if (!Number.isFinite(pcmMs)) {
      droppedOutOfRange++;
      continue;
    }
    const start = Math.round((pcmMs / 1000) * sr);
    const frames = Math.floor((grain.left.length - 1) / ratio);
    const from = Math.max(0, start);
    const to = Math.min(length, start + frames);
    if (to <= from) {
      droppedOutOfRange++;
      continue;
    }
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
  preflightBoomMix(pcm.byteLength);
  return mixBoomsIntoPcm(pcm, planDocumentBooms(doc, timeline, cues), options);
}

/** Show time → media time (ms) inside `[0, pcmDurationMs]`; non-finite when the show time is outside the track. */
export type ShowToMediaMs = (showMs: number, pcmDurationMs: number) => number;

/**
 * `H1`: invert a monotonic (non-decreasing) media → show map by fixed-iteration bisection over `[0, pcmDurationMs]`.
 * Returns `NaN` when `showMs` lies outside `[map(0), map(pcmDurationMs)]`. Deterministic (≤ 64 iterations, then one
 * linear refinement inside the final bracket — exact for piecewise-linear LTC / time maps).
 */
export function invertShowTimeMap(map: (mediaMs: number) => number, showMs: number, pcmDurationMs: number): number {
  const hiMs = Number.isFinite(pcmDurationMs) ? Math.max(0, pcmDurationMs) : 0;
  if (!Number.isFinite(showMs)) return NaN;
  if (!(showMs >= map(0) && showMs <= map(hiMs))) return NaN;
  let lo = 0;
  let hi = hiMs;
  for (let i = 0; i < 64 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    if (map(mid) < showMs) lo = mid;
    else hi = mid;
  }
  const a = map(lo);
  const b = map(hi);
  return b > a ? lo + ((showMs - a) / (b - a)) * (hi - lo) : hi;
}

export interface BoomAudioPrepOptions {
  /** Track time = media time + `audioOffsetMs` (the offline analyzer's convention). */
  audioOffsetMs?: number;
}

/**
 * The runtime's acoustic audio-prep hook (reads the CURRENT document / take at export time). `showToMediaMs` inverts
 * the runtime's media → show map (identity when absent). Each PCM track is mixed at most once (`L9`: exporting the
 * same caller-supplied track twice never stacks the booms).
 */
export function createBoomAudioHook(
  getDoc: () => SpectacleDocument | null,
  getSchedule: () => { timeline: ShowTimeline | undefined; cues: readonly ShowCue[] },
  showToMediaMs: ShowToMediaMs = (showMs) => showMs,
  onReport?: (report: BoomMixReport) => void,
): (pcm: OfflinePcmTrack, options?: BoomAudioPrepOptions) => BoomMixReport {
  const mixedTracks = new WeakSet<object>();
  return (pcm: OfflinePcmTrack, options: BoomAudioPrepOptions = {}) => {
    if (mixedTracks.has(pcm.channels)) return disabledReport();
    const { timeline, cues } = getSchedule();
    const offset = typeof options.audioOffsetMs === 'number' && Number.isFinite(options.audioOffsetMs) ? options.audioOffsetMs : 0;
    const report = mixFireworkBoomsIntoPcm(pcm, getDoc(), timeline, cues, {
      showToPcmMs: (showMs) => showToMediaMs(showMs, pcm.durationMs) + offset,
    });
    if (report.enabled) mixedTracks.add(pcm.channels);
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
