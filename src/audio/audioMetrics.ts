import type { AudioMetrics } from '../types/show';
import { demoDanceEnergy } from '../data/crowdDance';
import { DEFAULT_DEMO_TIMELINE } from '../data/demoShow';
import type { DemoTrackMap } from '../data/demoTrack';
import { beatGridPhase, beatGridPosition, type BeatGrid } from './tempoEngine';

/**
 * Stateful analysis accumulator shared by live `AudioEngine` and deterministic `OfflineAudioAnalyzer` (EL10).
 * Keeps zero hidden `performance.now()` dependencies so live and offline audio metrics stay bit-identical
 * given identical FFT byte bins and timestamps.
 */
export interface AudioMetricsState {
  bassHistory: number[];
  lastBeatTimeMs: number;
  beatPulse: number;
  lastDemoBeat: number;
  lastGridBeatIndex: number | null;
  liveTempoAnchorSec: number;
  liveTempoAligned: boolean;
  livePhaseCorrection: number;
  livePhaseTime: number;
  musicClockRevision: number;
  readonly spectrum32: Float32Array;
}

export interface AudioMetricsContext {
  readonly playing: boolean;
  readonly source: 'none' | 'synth' | 'file' | 'mic';
  readonly liveInput?: 'mic' | 'system';
  readonly trackName: string;
  readonly bpm: number;
  readonly playbackMs: number;
  readonly demo?: AudioMetrics['demo'];
  readonly trackMap?: DemoTrackMap;
  readonly trackMapDetected?: boolean;
  readonly audibleStep?: number;
  readonly demoStarted?: boolean;
  readonly beatGrid?: BeatGrid | null;
  readonly fileTempoOffsetMs?: number;
  readonly liveClockSec?: number;
}

export function createAudioMetricsState(): AudioMetricsState {
  return {
    bassHistory: [],
    lastBeatTimeMs: -Infinity,
    beatPulse: 0,
    lastDemoBeat: -1,
    lastGridBeatIndex: null,
    liveTempoAnchorSec: 0,
    liveTempoAligned: false,
    livePhaseCorrection: 0,
    livePhaseTime: 0,
    musicClockRevision: 0,
    spectrum32: new Float32Array(32),
  };
}

export function resetAudioMetricsState(state: AudioMetricsState): void {
  state.bassHistory.length = 0;
  state.lastBeatTimeMs = -Infinity;
  state.beatPulse = 0;
  state.lastDemoBeat = -1;
  state.lastGridBeatIndex = null;
}

/**
 * Exact frame-rate-compensated AnalyserNode `smoothingTimeConstant` formula (exact `0.78` at 60 fps).
 * Shared by live `AudioEngine` and deterministic offline FFT analysis.
 */
export function analyserSmoothingForDt(dt: number): number {
  const smoothFrames = Number.isFinite(dt) && dt > 0 ? Math.max(0.5, dt * 60) : 1;
  return Math.max(0.05, Math.min(0.9, Math.pow(0.78, smoothFrames)));
}

/**
 * Pure audio metrics evaluator taking raw 0..255 frequency bins, frame delta `dt`, mutable `state`,
 * and explicit `mediaMs` clock (replacing wall-clock `performance.now()` in onset/beat cooldown).
 */
export function computeAudioMetrics(
  bins: Uint8Array | null,
  dt: number,
  state: AudioMetricsState,
  mediaMs: number,
  ctx: AudioMetricsContext,
): AudioMetrics {
  state.beatPulse = Math.max(0, state.beatPulse - dt * 3.8);

  if (!bins || !ctx.playing) {
    state.spectrum32.fill(0);
    return {
      playing: false,
      demo: ctx.demo,
      demoTrackTitle: ctx.trackMapDetected ? undefined : ctx.trackMap?.title,
      source: ctx.source,
      liveInput: ctx.source === 'mic' ? ctx.liveInput : undefined,
      trackName: ctx.trackName,
      energy: 0,
      bass: 0,
      mid: 0,
      high: 0,
      beat: false,
      beatPulse: state.beatPulse,
      drop: false,
      spectrum: state.spectrum32,
    };
  }

  const len = bins.length;
  let bassSum = 0;
  const bassEnd = Math.min(10, len);
  for (let i = 0; i < bassEnd; i++) bassSum += bins[i];
  const bass = bassEnd > 0 ? bassSum / (bassEnd * 255) : 0;

  let midSum = 0;
  const midEnd = Math.min(55, len);
  for (let i = bassEnd; i < midEnd; i++) midSum += bins[i];
  const mid = midSum / (Math.max(1, midEnd - bassEnd) * 255);

  let highSum = 0;
  const highEnd = Math.min(150, len);
  for (let i = midEnd; i < highEnd; i++) highSum += bins[i];
  const high = highSum / (Math.max(1, highEnd - midEnd) * 255);

  const energy = bass * 0.5 + mid * 0.35 + high * 0.15;

  // 32-band spectrum downsampling
  const step = Math.max(1, Math.floor(128 / 32));
  for (let b = 0; b < 32; b++) {
    let acc = 0;
    for (let j = 0; j < step; j++) {
      acc += bins[b * step + j] || 0;
    }
    state.spectrum32[b] = acc / (step * 255);
  }

  let beat = false;
  let drop = false;
  let gridDrivenBeat = false;
  const demo = ctx.demo;

  if (demo && ctx.audibleStep !== undefined) {
    const beatIndex = Math.floor(ctx.audibleStep / 4);
    const started = ctx.demoStarted !== false;
    beat = started && beatIndex !== state.lastDemoBeat;
    if (beat) {
      state.lastDemoBeat = beatIndex;
      // Keep the musical pulse even on a soft opening; let louder attacks carry more light.
      state.beatPulse = Math.min(1, 0.22 + bass * 1.15);
    }
    drop = (demo.sectionId === 'drop' || demo.sectionId === 'finale') &&
      demo.barInSection === 0 && demo.stepInBar < 4;
  } else if (ctx.source === 'file' && ctx.beatGrid) {
    gridDrivenBeat = true;
    // Phase-locked beat pulse driven by the analyzed / nudged offline beat grid or authoritative track map.
    if (demo?.beforeDownbeat) {
      state.lastGridBeatIndex = null;
      beat = false;
      drop = false;
    } else {
      const { beatIndex, isDownbeat } = beatGridPhase(ctx.beatGrid, ctx.playbackMs);
      if (state.lastGridBeatIndex !== null && beatIndex !== state.lastGridBeatIndex) {
        beat = true;
        state.beatPulse = isDownbeat ? 1 : Math.min(1, 0.55 + bass * 0.45);
      }
      state.lastGridBeatIndex = beatIndex;
      drop = demo
        ? (demo.sectionId === 'drop' || demo.sectionId === 'finale') && demo.barInSection === 0 && demo.stepInBar < 4
        : bass > 0.72 && energy > 0.52;
    }
  } else {
    state.bassHistory.push(bass);
    if (state.bassHistory.length > 42) state.bassHistory.shift();
    let avgSum = 0;
    for (let i = 0; i < state.bassHistory.length; i++) avgSum += state.bassHistory[i];
    const avgBass = avgSum / state.bassHistory.length;
    if (bass > 0.36 && bass > avgBass * 1.24 && mediaMs - state.lastBeatTimeMs > 260) {
      beat = true;
      state.lastBeatTimeMs = mediaMs;
      state.beatPulse = 1;
    }
    drop = bass > 0.72 && energy > 0.52;
  }

  const bpm = ctx.bpm;
  const liveClock = ctx.liveClockSec ?? 0;
  if (ctx.source === 'mic') {
    const elapsedBeats = Math.max(0, liveClock - state.livePhaseTime) * bpm / 60;
    state.livePhaseTime = liveClock;
    const correction = Math.sign(state.livePhaseCorrection) *
      Math.min(Math.abs(state.livePhaseCorrection), elapsedBeats * 0.5);
    state.liveTempoAnchorSec += correction * 60 / bpm;
    state.livePhaseCorrection -= correction;
    if (beat) {
      if (state.liveTempoAligned) {
        const predicted = (liveClock - state.liveTempoAnchorSec) * bpm / 60;
        // Slew toward the nearest beat without resetting the bar count.
        state.livePhaseCorrection = (predicted - Math.round(predicted)) * 0.75;
      } else {
        state.liveTempoAnchorSec = liveClock;
        state.liveTempoAligned = true;
        state.musicClockRevision++;
      }
    }
  }

  const beatPosition = ctx.audibleStep !== undefined
    ? ctx.audibleStep / 4
    : ctx.source === 'mic'
      ? (liveClock - state.liveTempoAnchorSec) * bpm / 60
      : beatGridPosition(
          bpm,
          ctx.trackMap?.firstDownbeatMs ?? ctx.beatGrid?.offsetMs ?? ctx.fileTempoOffsetMs ?? 0,
          ctx.playbackMs,
        );
  const timeline = ctx.trackMap?.timeline ?? DEFAULT_DEMO_TIMELINE;
  const sectionEnergy = demo && demoDanceEnergy(demo, timeline);

  return {
    playing: true,
    musicClock: { beat: beatPosition, bpm, sectionEnergy, revision: state.musicClockRevision },
    demo,
    demoTrackTitle: ctx.trackMapDetected ? undefined : ctx.trackMap?.title,
    source: ctx.source,
    liveInput: ctx.source === 'mic' ? ctx.liveInput : undefined,
    trackName: ctx.trackName,
    energy,
    bass,
    mid,
    high,
    beat,
    beatPulse: state.beatPulse,
    gridDrivenBeat,
    drop,
    spectrum: state.spectrum32,
  };
}
