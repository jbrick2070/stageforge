import type { NativeStage, ShowTimeline, TimelineEvent } from './showFile';
import { applyTimelineLookPatch } from './cueLook';
import { DEMO_TOTAL_STEPS } from './demoShow';
import type { BumpState, CameraPreset, MusicRef, ScreenRef, ShowState } from '../types/show';
import { resolveCuePreview, type CueFadeDescriptor, type ResolvedCuePreview } from './cueFade';
import { EMPTY_BUMP_STATE } from '../input/bumpLedger';

export interface TransportFrame {
  look: ShowState;
  cueId: string | null;
  camera: CameraPreset;
  volume: number;
  bump: BumpState;
  music: MusicRef;
  screen: ScreenRef;
}

export interface ResolvedConfettiBurst {
  readonly active: boolean;
  readonly activatedAtMs: number;
  readonly ageSeconds: number;
  readonly burstIndex: number;
  readonly seed: number;
}

export interface ResolvedTakeFrame extends TimelineEvent {
  bump: BumpState;
  look: ShowState;
  screen: ScreenRef;
  /** Runtime-only marker distinguishing reconstructed take frames from raw timeline delta events. Never serialized. */
  readonly resolvedTake: true;
  /** Runtime-only preview state. Never serialized into a show file. */
  resolvedCuePreview?: ResolvedCuePreview;
  /** Runtime-only deterministic confetti burst activation metadata reconstructed from `confetti.enabled` transitions. Never serialized. */
  resolvedConfettiBurst?: ResolvedConfettiBurst;
}

function deriveConfettiBurstSeed(burstIndex: number, activatedAtMs: number): number {
  let h = (Math.imul(burstIndex | 0, 0x9e3779b1) ^ Math.imul(activatedAtMs | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) || 1;
}

function advanceMusic(music: MusicRef, seconds: number, bpm: number): MusicRef {
  if (!music.playing || seconds <= 0) return music;
  if (music.kind === 'demo') return { ...music, demoStep: Math.min(DEMO_TOTAL_STEPS, (music.demoStep ?? 0) + seconds * bpm / 15) };
  if (music.kind === 'file') return { ...music, offsetSeconds: (music.offsetSeconds ?? 0) + seconds };
  return music;
}

// Each reader folds recorded deltas in order, including events at the same timestamp.
function createTakeFrameReader(take: ShowTimeline, base: TransportFrame) {
  const frame = { ...base, look: { ...base.look }, bump: EMPTY_BUMP_STATE };
  let musicAt = 0;
  let screenAt = 0;
  let activeCueFade: { descriptor: CueFadeDescriptor; atMs: number } | undefined;
  let confettiEnabled = Boolean(frame.look.concertOptics?.confetti?.enabled);
  let confettiBurstIndex = confettiEnabled ? 1 : 0;
  let confettiActivatedAtMs = 0;
  let confettiSeed = confettiEnabled ? deriveConfettiBurstSeed(1, 0) : 0;
  let eventIndex = 0;

  return (atMs: number, running: boolean): ResolvedTakeFrame => {
    while (eventIndex < take.events.length) {
      const event = take.events[eventIndex];
      if (event.atMs > atMs) break;
      eventIndex += 1;
      if (event.music || event.look?.bpm !== undefined) {
        frame.music = event.music ?? advanceMusic(frame.music, (event.atMs - musicAt) / 1000, frame.look.bpm);
        musicAt = event.atMs;
      }
      if (event.screen) { frame.screen = event.screen; screenAt = event.atMs; }
      if (event.look) {
        frame.look = applyTimelineLookPatch(frame.look, event.look);
        if (!event.cueFade) activeCueFade = undefined;
        const nextConfetti = Boolean(frame.look.concertOptics?.confetti?.enabled);
        if (!confettiEnabled && nextConfetti) {
          confettiBurstIndex += 1;
          confettiActivatedAtMs = event.atMs;
          confettiSeed = deriveConfettiBurstSeed(confettiBurstIndex, event.atMs);
        }
        confettiEnabled = nextConfetti;
      }
      if (event.cueFade) {
        activeCueFade = event.cueFade.durationMs > 0
          ? { descriptor: event.cueFade, atMs: event.atMs }
          : undefined;
      }
      if (event.cueId !== undefined) frame.cueId = event.cueId;
      if (event.camera !== undefined) frame.camera = event.camera;
      if (event.bump !== undefined) frame.bump = event.bump;
      if (event.volume !== undefined) frame.volume = event.volume;
    }
    const music = advanceMusic(frame.music, (atMs - musicAt) / 1000, frame.look.bpm);
    const screen = { ...frame.screen };
    if (screen.kind === 'video' && screen.playing) screen.offsetSeconds = (screen.offsetSeconds ?? 0) + (atMs - screenAt) / 1000;
    screen.playing = running && screen.playing;
    const resolvedCuePreview = activeCueFade
      ? resolveCuePreview(activeCueFade.descriptor, atMs - activeCueFade.atMs, running)
      : undefined;
    const resolvedConfettiBurst: ResolvedConfettiBurst | undefined = confettiEnabled
      ? {
          active: true,
          activatedAtMs: confettiActivatedAtMs,
          ageSeconds: Math.max(0, (atMs - confettiActivatedAtMs) / 1000),
          burstIndex: confettiBurstIndex,
          seed: confettiSeed,
        }
      : undefined;
    return {
      ...frame,
      atMs,
      resolvedTake: true as const,
      bump: running && atMs < take.durationMs ? frame.bump : EMPTY_BUMP_STATE,
      music: { ...music, playing: running && music.playing },
      screen,
      ...(resolvedCuePreview ? { resolvedCuePreview } : {}),
      ...(resolvedConfettiBurst ? { resolvedConfettiBurst } : {}),
    };
  };
}

function takeFrameTime(take: ShowTimeline, requestedMs: number): number {
  const safeRequested = Number.isFinite(requestedMs) ? requestedMs : requestedMs === Infinity ? take.durationMs : 0;
  return Math.round(Math.max(0, Math.min(safeRequested, take.durationMs)));
}

export function resolveTakeFrame(take: ShowTimeline, requestedMs: number, base: TransportFrame, running: boolean): ResolvedTakeFrame {
  return createTakeFrameReader(take, base)(takeFrameTime(take, requestedMs), running);
}

export function createTakeFrameCursor(take: ShowTimeline, base: TransportFrame) {
  let read = createTakeFrameReader(take, base);
  let previousMs = 0;
  return (requestedMs: number, running: boolean): ResolvedTakeFrame => {
    const atMs = takeFrameTime(take, requestedMs);
    if (atMs < previousMs) read = createTakeFrameReader(take, base);
    previousMs = atMs;
    return read(atMs, running);
  };
}

export function secondaryScreensAt(stage: NativeStage, timeMs: number, running: boolean,
  findUrl: (kind: string, name: string) => string | undefined) {
  const refs = new Map<string, NativeStage['screenEvents'][number]>();
  for (const event of stage.screenEvents) {
    if (event.atMs > timeMs) break;
    refs.set(event.target, event);
  }
  return Object.fromEntries([...refs].map(([id, ref]) => [id, {
    kind: ref.kind, name: ref.name, playing: running && ref.playing,
    url: findUrl(ref.kind, ref.name),
    offsetSeconds: (ref.offsetSeconds ?? 0) + (ref.playing ? (timeMs - ref.atMs) / 1000 : 0),
  }]));
}
