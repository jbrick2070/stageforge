import type { MusicRef, ShowState } from '../types/show';
import type { ShowTimeline, SmpteFrameRate, TimelineEvent } from '../data/showFile';
import { cloneConcertOptics, DEFAULT_CONCERT_OPTICS, isDefaultConcertOptics } from '../data/concertOptics';
import { resolveTakeFrame, type ResolvedTakeFrame, type TransportFrame } from '../data/showClock';
import { isFullLookSnapshot } from '../data/cueLook';
import type { CueFadeDescriptor } from '../data/cueFade';

export type DeskFrame = Required<Omit<TimelineEvent, 'atMs' | 'look' | 'cueFade' | 'shot' | 'spectacle'>> & {
  look: ShowState;
  cueModified: boolean;
};

export type TransportMode = 'idle' | 'recording' | 'playing';
export type PlaybackTarget = 'take' | 'source';

export interface TakeSnapshot {
  timeline?: ShowTimeline;
  base?: TransportFrame;
}

export interface ShowTransportSnapshot {
  timeline?: ShowTimeline;
  mode: TransportMode;
  timeMs: number;
  canResume: boolean;
}

export interface ShowTransportCallbacks {
  sample: () => DeskFrame;
  apply: (event: TimelineEvent | ResolvedTakeFrame, lateMs: number) => void;
  endReplay: (preserveLiveBumps: boolean) => void;
  minDurationMs?: () => number;
  onStateChange?: (snap: ShowTransportSnapshot) => void;
  onSyncAudioFile?: (expectedOffsetSeconds: number, trackName: string) => void;
}

export const RECORD_COALESCE_WINDOW_MS = 50;
export const TRANSPORT_UI_PUBLISH_MS = 100;
export const AUDIO_DRIFT_CHECK_INTERVAL_MS = 500;
const SUSPENSION_JUMP_MS = 500;

const CONTINUOUS_SCALAR_LOOK_KEYS: ReadonlySet<keyof ShowState> = new Set([
  'masterDimmer',
  'beamIntensity',
  'washIntensity',
  'beamZoom',
  'movementSpeed',
  'movementSpread',
  'manualPan',
  'manualTilt',
  'strobeRate',
  'blinderLevel',
  'bloomStrength',
]);

function changed(a: unknown, b: unknown) {
  return a !== b && JSON.stringify(a) !== JSON.stringify(b);
}

function mediaChanged(a: DeskFrame['music'] | DeskFrame['screen'], b: typeof a, elapsedMs: number, bpm: number) {
  if (a.name !== b.name || a.kind !== b.kind || a.playing !== b.playing) return true;
  const seconds = a.playing ? elapsedMs / 1000 : 0;
  if ('demoStep' in a && 'demoStep' in b && a.demoStep !== undefined && b.demoStep !== undefined) {
    return Math.abs(b.demoStep - a.demoStep - seconds * bpm / 15) > 1.5;
  }
  return a.offsetSeconds !== undefined && b.offsetSeconds !== undefined &&
    Math.abs(b.offsetSeconds - a.offsetSeconds - seconds) > 0.4;
}

export function frameDelta(before: DeskFrame, after: DeskFrame, atMs: number, elapsedMs: number) {
  const event: TimelineEvent = { atMs };
  if (before.look !== after.look) {
    const patch: Partial<ShowState> = {};
    for (const key of Object.keys(after.look) as (keyof ShowState)[]) {
      if (changed(before.look[key], after.look[key])) Object.assign(patch, { [key]: after.look[key] });
    }
    // Preserve explicit removal of the last audio mapping as `{ mappings: [] }` so replay & seek clear it.
    const hadAudioMap = (before.look.audioMap?.mappings?.length ?? 0) > 0;
    const hasAudioMap = (after.look.audioMap?.mappings?.length ?? 0) > 0;
    if (hadAudioMap && !hasAudioMap) {
      patch.audioMap = { mappings: [] };
    }
    // Preserve explicit non-default -> default concertOptics reset sentinel so partial replay & seek clear it.
    const hadOptics = !isDefaultConcertOptics(before.look.concertOptics);
    const hasOptics = !isDefaultConcertOptics(after.look.concertOptics);
    if (hadOptics && !hasOptics) {
      patch.concertOptics = cloneConcertOptics(DEFAULT_CONCERT_OPTICS);
    } else if (!hadOptics && !hasOptics) {
      delete patch.concertOptics;
    }
    // If the changed keys happen to satisfy isFullLookSnapshot (laser, motors, atmo, led),
    // promote the delta to a complete snapshot so replay/seek never drops unchanged optional fields
    // like movingGroups, focusMarkId, or audioMap.
    if (isFullLookSnapshot(patch)) {
      for (const key of Object.keys(after.look) as (keyof ShowState)[]) {
        if (patch[key] === undefined && after.look[key] !== undefined) {
          Object.assign(patch, { [key]: after.look[key] });
        }
      }
    }
    if (Object.keys(patch).length) event.look = patch;
  }
  // A refire can restore the current cue without changing its ID.
  if (before.cueId !== after.cueId || (before.cueModified && !after.cueModified)) event.cueId = after.cueId;
  if (before.camera !== after.camera) event.camera = after.camera;
  if (before.volume !== after.volume) event.volume = after.volume;
  if (changed(before.bump, after.bump)) event.bump = after.bump;
  if (mediaChanged(before.music, after.music, elapsedMs, after.look.bpm)) event.music = after.music;
  if (mediaChanged(before.screen, after.screen, elapsedMs, after.look.bpm)) event.screen = after.screen;
  return Object.keys(event).length > 1 ? event : null;
}

function isContinuousSubObjectChange(before: ShowState, after: ShowState, key: 'laser' | 'motors' | 'atmo' | 'led'): boolean {
  if (key === 'laser') {
    const a = before.laser;
    const b = after.laser;
    return a.enabled === b.enabled
      && a.pattern === b.pattern
      && a.colorMode === b.colorMode
      && a.patternSegments === b.patternSegments
      && a.colorA === b.colorA
      && a.colorB === b.colorB
      && a.audienceScan === b.audienceScan
      && !changed(a.projectors, b.projectors);
  }
  if (key === 'motors') {
    return before.motors.mode === after.motors.mode;
  }
  if (key === 'atmo') {
    return before.atmo.co2Active === after.atmo.co2Active
      && before.atmo.co2AutoOnDrop === after.atmo.co2AutoOnDrop;
  }
  const a = before.led;
  const b = after.led;
  return a.enabled === b.enabled
    && a.visualMode === b.visualMode
    && a.tourText === b.tourText
    && a.customMediaUrl === b.customMediaUrl
    && a.customMediaType === b.customMediaType;
}

function isCoalescibleLookDelta(before: ShowState, after: ShowState, patch: Partial<ShowState>): boolean {
  if (isFullLookSnapshot(patch)) return false;
  const keys = Object.keys(patch) as (keyof ShowState)[];
  if (keys.length === 0) return false;
  for (const key of keys) {
    if (CONTINUOUS_SCALAR_LOOK_KEYS.has(key)) continue;
    if (key === 'laser' || key === 'motors' || key === 'atmo' || key === 'led') {
      if (!isContinuousSubObjectChange(before, after, key)) return false;
      continue;
    }
    return false;
  }
  return true;
}

function hasOnlyCoalescibleEventKeys(event: TimelineEvent): boolean {
  for (const key of Object.keys(event)) {
    if (key !== 'atMs' && key !== 'look' && key !== 'volume') return false;
  }
  return event.look !== undefined || event.volume !== undefined;
}

export const isPlayableTake = (take?: ShowTimeline): take is ShowTimeline =>
  !!take && (take.events.length > 0 || take.durationMs > 0);

interface ActiveFileMusicState {
  name: string;
  offsetSeconds: number;
  atMs: number;
  playing: boolean;
}

interface RecordingSession {
  mode: 'recording';
  anchorNow: number;
  events: TimelineEvent[];
  previous: DeskFrame;
  sampledMs: number;
  lastUiNow: number;
  coalesceAnchorMs: number | null;
  priorSnapshot: TakeSnapshot;
  priorHeldPosition: number;
  priorCanResume: boolean;
  frameRate?: SmpteFrameRate;
  timecodeOffsetMs?: number;
}

interface PlayingSession {
  mode: 'playing';
  timeline: ShowTimeline;
  anchorMs: number;
  anchorNow: number;
  durationMs: number;
  index: number;
  lastTickMs: number;
  lastUiNow: number;
  lastAudioSyncNow: number;
  activeFileMusic: ActiveFileMusicState | null;
}

type ActiveSession = RecordingSession | PlayingSession;

function fileMusicStateFrom(music: MusicRef | undefined, atMs: number): ActiveFileMusicState | null {
  if (!music || music.kind !== 'file' || !music.playing) return null;
  return {
    name: music.name,
    offsetSeconds: music.offsetSeconds ?? 0,
    atMs,
    playing: true,
  };
}

/**
 * DOM-free, React-free authoritative take transport engine.
 * Used by Studio/Pitch Viewer (`useShowTimeline`) and designed for direct reuse in XR take playback.
 */
export class ShowTransport {
  private callbacks: ShowTransportCallbacks;
  private readonly now: () => number;
  private timeline: ShowTimeline | undefined;
  private baseline: TransportFrame | undefined;
  private mode: TransportMode = 'idle';
  private timeMs = 0;
  private canResume = false;
  private heldPosition = 0;
  private chaseIndex = 0;
  private chaseNeedsSeek = true;
  private chaseLastUiNow = 0;
  private session: ActiveSession | null = null;

  constructor(callbacks: ShowTransportCallbacks, clock: () => number = () => performance.now()) {
    this.callbacks = callbacks;
    this.now = clock;
  }

  public setCallbacks(callbacks: ShowTransportCallbacks) {
    this.callbacks = callbacks;
  }

  public getSnapshot(): ShowTransportSnapshot {
    return {
      timeline: this.timeline,
      mode: this.mode,
      timeMs: this.timeMs,
      canResume: this.canResume,
    };
  }

  public read(): ShowTimeline | undefined {
    return this.timeline;
  }

  public readTakeSnapshot(): TakeSnapshot {
    if (this.session?.mode === 'recording') {
      return this.session.priorSnapshot;
    }
    return {
      timeline: this.timeline,
      base: this.baseline,
    };
  }

  public getMode(): TransportMode {
    return this.mode;
  }

  public isPlaying(): boolean {
    return this.session?.mode === 'playing';
  }

  public isRecording(): boolean {
    return this.session?.mode === 'recording';
  }

  public playhead(now = this.now()): number {
    const run = this.session;
    if (!run) return this.heldPosition;
    if (run.mode === 'recording') return Math.max(0, now - run.anchorNow);
    return Math.min(run.durationMs, Math.max(0, run.anchorMs + (now - run.anchorNow)));
  }

  private publish(force = false) {
    if (!force && !this.callbacks.onStateChange) return;
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  private setTime(nextMs: number, emit = true) {
    const clamped = Math.max(0, Math.round(nextMs));
    if (clamped !== this.timeMs) {
      this.timeMs = clamped;
      if (emit) this.publish();
    }
  }

  public sampleChange(now = this.now()) {
    const run = this.session;
    if (!run || run.mode !== 'recording') return;
    const atMs = Math.max(run.sampledMs, Math.round(now - run.anchorNow));
    const current = this.callbacks.sample();
    const delta = frameDelta(run.previous, current, atMs, atMs - run.sampledMs);
    if (delta) {
      const coalescible = hasOnlyCoalescibleEventKeys(delta)
        && (!delta.look || isCoalescibleLookDelta(run.previous.look, current.look, delta.look));
      const lastIndex = run.events.length - 1;
      const last = lastIndex > 0 ? run.events[lastIndex] : undefined;
      if (
        coalescible
        && last
        && run.coalesceAnchorMs !== null
        && atMs - run.coalesceAnchorMs < RECORD_COALESCE_WINDOW_MS
        && hasOnlyCoalescibleEventKeys(last)
        && (!last.look || !isFullLookSnapshot(last.look))
      ) {
        const mergedLook = last.look || delta.look
          ? { ...(last.look ?? {}), ...(delta.look ?? {}) }
          : undefined;
        if (!mergedLook || !isFullLookSnapshot(mergedLook)) {
          last.atMs = atMs;
          if (mergedLook) last.look = mergedLook;
          if (delta.volume !== undefined) last.volume = delta.volume;
        } else {
          run.coalesceAnchorMs = null;
          run.events.push(delta);
        }
      } else {
        run.coalesceAnchorMs = coalescible ? atMs : null;
        run.events.push(delta);
      }
    }
    run.previous = current;
    run.sampledMs = atMs;
  }

  public publishCueTransition(
    next: { look: ShowState; cueId: string; screen?: DeskFrame['screen'] },
    cueFade?: CueFadeDescriptor,
    now = this.now(),
  ) {
    const run = this.session;
    if (!run || run.mode !== 'recording') return;
    // Preserve every mutation before GO, then break coalescing window and append GO monotonically.
    this.sampleChange(now);
    const active = this.session;
    if (!active || active.mode !== 'recording') return;
    active.coalesceAnchorMs = null;
    const atMs = Math.max(active.sampledMs, Math.round(now - active.anchorNow));
    const after: DeskFrame = {
      ...active.previous,
      look: next.look,
      cueId: next.cueId,
      cueModified: false,
      ...(next.screen ? { screen: next.screen } : {}),
    };
    const delta = frameDelta(active.previous, after, atMs, atMs - active.sampledMs) ?? { atMs };
    if (cueFade) delta.cueFade = structuredClone(cueFade);
    if (Object.keys(delta).length > 1) active.events.push(delta);
    active.previous = after;
    active.sampledMs = atMs;
  }

  public publishCueFadeInterruption(cueFade: CueFadeDescriptor, now = this.now()) {
    const run = this.session;
    if (!run || run.mode !== 'recording') return;
    this.sampleChange(now);
    const active = this.session;
    if (!active || active.mode !== 'recording') return;
    active.coalesceAnchorMs = null;
    const atMs = Math.max(active.sampledMs, Math.round(now - active.anchorNow));
    active.events.push({ atMs, cueFade: structuredClone(cueFade) });
    active.sampledMs = atMs;
  }

  public tick(now = this.now()): boolean {
    const run = this.session;
    if (!run) return false;
    if (run.mode === 'recording') {
      this.sampleChange(now);
      if (now - run.lastUiNow >= TRANSPORT_UI_PUBLISH_MS) {
        run.lastUiNow = now;
        this.setTime(Math.max(0, Math.round(now - run.anchorNow)));
      }
      return true;
    }

    const atMs = Math.min(run.durationMs, Math.max(0, Math.round(run.anchorMs + (now - run.anchorNow))));
    const jumpedMs = atMs - run.lastTickMs;
    run.lastTickMs = atMs;

    // Count how many events fall due on this tick.
    let dueEnd = run.index;
    while (dueEnd < run.timeline.events.length && run.timeline.events[dueEnd].atMs <= atMs) {
      dueEnd++;
    }
    const dueCount = dueEnd - run.index;

    let hasSkippedBump = false;
    if (dueCount > 1 && jumpedMs > SUSPENSION_JUMP_MS) {
      for (let i = run.index; i < dueEnd - 1; i++) {
        if (run.timeline.events[i].bump !== undefined) {
          hasSkippedBump = true;
          break;
        }
      }
    }

    if (dueCount > 1 && (hasSkippedBump || jumpedMs > 2000)) {
      // Tab/headset was suspended across multiple events (or skipped expired bump pulses):
      // reconstruct target frame directly so expired bump pulses never flash on return.
      const base = this.baseline ?? this.callbacks.sample();
      this.baseline ??= base;
      const resolved = resolveTakeFrame(run.timeline, atMs, base, atMs < run.durationMs);
      run.index = dueEnd;
      run.activeFileMusic = fileMusicStateFrom(resolved.music, atMs);
      this.callbacks.apply(resolved, 0);
    } else {
      while (run.index < dueEnd) {
        const event = run.timeline.events[run.index++];
        if (event.music) {
          run.activeFileMusic = fileMusicStateFrom(event.music, event.atMs);
        }
        this.callbacks.apply(event, Math.max(0, atMs - event.atMs));
      }
    }

    if (atMs >= run.durationMs) {
      this.timeMs = run.durationMs;
      this.stop({ preserveLiveBumps: true }, now);
      return false;
    }

    if (
      this.callbacks.onSyncAudioFile
      && run.activeFileMusic
      && run.activeFileMusic.playing
      && now - run.lastAudioSyncNow >= AUDIO_DRIFT_CHECK_INTERVAL_MS
    ) {
      run.lastAudioSyncNow = now;
      const expectedSec = run.activeFileMusic.offsetSeconds + Math.max(0, atMs - run.activeFileMusic.atMs) / 1000;
      this.callbacks.onSyncAudioFile(expectedSec, run.activeFileMusic.name);
    }

    if (now - run.lastUiNow >= TRANSPORT_UI_PUBLISH_MS) {
      run.lastUiNow = now;
      this.setTime(atMs);
    }
    return true;
  }

  public record(meta?: { frameRate?: SmpteFrameRate; timecodeOffsetMs?: number }, now = this.now()) {
    if (this.session) return;
    const priorSnapshot: TakeSnapshot = { timeline: this.timeline, base: this.baseline };
    const priorHeldPosition = this.heldPosition;
    const priorCanResume = this.canResume;
    const frame = this.callbacks.sample();
    this.baseline = frame;
    this.heldPosition = 0;
    const { cueModified: _modified, ...snapshot } = frame;
    this.session = {
      mode: 'recording',
      anchorNow: now,
      events: [{ atMs: 0, ...snapshot }],
      previous: frame,
      sampledMs: 0,
      lastUiNow: now,
      coalesceAnchorMs: null,
      priorSnapshot,
      priorHeldPosition,
      priorCanResume,
      frameRate: meta?.frameRate,
      timecodeOffsetMs: meta?.timecodeOffsetMs,
    };
    this.mode = 'recording';
    this.timeMs = 0;
    this.canResume = false;
    this.publish();
    this.tick(now);
  }

  public cancelRecording(): boolean {
    const run = this.session;
    if (!run || run.mode !== 'recording') return false;
    this.session = null;
    this.timeline = run.priorSnapshot.timeline;
    this.baseline = run.priorSnapshot.base;
    this.heldPosition = run.priorHeldPosition;
    this.timeMs = run.priorHeldPosition;
    this.canResume = run.priorCanResume;
    this.mode = 'idle';
    this.publish();
    return true;
  }

  public play(resume = false, now = this.now()) {
    const take = this.timeline;
    if (!isPlayableTake(take) || this.session) return;
    this.baseline ??= this.callbacks.sample();
    const startMs = resume ? Math.max(0, Math.min(this.heldPosition, take.durationMs)) : 0;
    let index = 0;
    let activeFileMusic: ActiveFileMusicState | null = null;
    if (take.events.length) {
      const resolved = resolveTakeFrame(take, startMs, this.baseline, startMs < take.durationMs);
      activeFileMusic = fileMusicStateFrom(resolved.music, startMs);
      this.callbacks.apply(resolved, 0);
      while (index < take.events.length && take.events[index].atMs <= startMs) index++;
    }
    this.session = {
      mode: 'playing',
      timeline: take,
      anchorMs: startMs,
      anchorNow: now,
      durationMs: take.durationMs,
      index,
      lastTickMs: startMs,
      lastUiNow: now,
      lastAudioSyncNow: now,
      activeFileMusic,
    };
    this.mode = 'playing';
    this.timeMs = startMs;
    this.canResume = false;
    this.publish();
    this.tick(now);
  }

  public stop({ preserveLiveBumps = false } = {}, now = this.now()) {
    const run = this.session;
    if (!run) return;
    if (run.mode === 'recording') {
      this.sampleChange(now);
      const minDur = Math.round(this.callbacks.minDurationMs?.() ?? 0);
      this.timeline = {
        durationMs: Math.max(run.sampledMs, minDur),
        events: run.events,
        ...(run.frameRate !== undefined ? { frameRate: run.frameRate } : {}),
        ...(run.timecodeOffsetMs !== undefined ? { timecodeOffsetMs: run.timecodeOffsetMs } : {}),
      };
      this.heldPosition = run.sampledMs;
      this.timeMs = run.sampledMs;
      this.chaseIndex = 0;
      this.chaseNeedsSeek = true;
      this.canResume = false;
      this.session = null;
      this.mode = 'idle';
      this.publish();
      return;
    }

    const pos = Math.min(run.durationMs, Math.max(0, Math.round(run.anchorMs + (now - run.anchorNow))));
    this.heldPosition = pos;
    this.timeMs = pos;
    this.canResume = false;
    this.session = null;
    this.mode = 'idle';
    this.callbacks.endReplay(preserveLiveBumps);
    this.publish();
  }

  public seek(requestedMs: number, hold = false, now = this.now()) {
    const take = this.timeline;
    if (!isPlayableTake(take) || this.session?.mode === 'recording') return;
    const ms = Math.max(0, Math.min(take.durationMs, Math.round(requestedMs)));
    const run = this.session;
    const running = !!run && !hold && ms < take.durationMs;
    this.baseline ??= this.callbacks.sample();
    if (run && !running) {
      this.stop({ preserveLiveBumps: true }, now);
    }
    let activeFileMusic: ActiveFileMusicState | null = null;
    if (take.events.length) {
      const resolved = resolveTakeFrame(take, ms, this.baseline, running);
      activeFileMusic = fileMusicStateFrom(resolved.music, ms);
      this.callbacks.apply(resolved, 0);
    }
    if (run && running) {
      run.anchorMs = ms;
      run.anchorNow = now;
      run.lastTickMs = ms;
      run.lastUiNow = now;
      run.lastAudioSyncNow = now;
      run.activeFileMusic = activeFileMusic;
      const nextIndex = take.events.findIndex(event => event.atMs > ms);
      run.index = nextIndex < 0 ? take.events.length : nextIndex;
    }
    this.heldPosition = ms;
    this.timeMs = ms;
    this.canResume = !running && ms < take.durationMs;
    this.publish();
  }

  public pause(now = this.now()) {
    const run = this.session;
    if (run?.mode === 'playing') {
      this.seek(this.playhead(now), true, now);
    }
  }

  public clearResume() {
    if (this.session || !this.canResume) return;
    this.canResume = false;
    this.publish();
  }

  public replace(next?: ShowTimeline, base?: TransportFrame | 'keep') {
    this.stop();
    if (base !== 'keep') this.baseline = base;
    this.heldPosition = 0;
    this.chaseIndex = 0;
    this.chaseNeedsSeek = true;
    this.canResume = false;
    this.timeline = next;
    this.timeMs = 0;
    this.publish();
  }

  public replaceTakeSnapshot(snap: TakeSnapshot) {
    this.replace(snap.timeline, snap.base);
  }

  public chaseSeek(requestedMs: number, running: boolean) {
    const take = this.timeline;
    if (!isPlayableTake(take) || this.session?.mode === 'recording') return;
    if (this.session) this.stop({ preserveLiveBumps: true });
    const ms = Math.max(0, Math.min(take.durationMs, Math.round(requestedMs)));
    this.baseline ??= this.callbacks.sample();
    if (take.events.length) {
      this.callbacks.apply(resolveTakeFrame(take, ms, this.baseline, running && ms < take.durationMs), 0);
    }
    let idx = 0;
    while (idx < take.events.length && take.events[idx].atMs <= ms) idx++;
    this.chaseIndex = idx;
    this.chaseNeedsSeek = false;
    this.heldPosition = ms;
    this.timeMs = ms;
    this.canResume = false;
    this.publish();
  }

  public chaseAdvance(requestedMs: number, now = this.now()) {
    const take = this.timeline;
    if (!isPlayableTake(take) || this.session?.mode === 'recording') return;
    if (this.chaseNeedsSeek) {
      this.chaseSeek(requestedMs, true);
      return;
    }
    if (this.session) this.stop({ preserveLiveBumps: true }, now);
    const ms = Math.max(0, Math.min(take.durationMs, Math.round(requestedMs)));
    while (this.chaseIndex < take.events.length && take.events[this.chaseIndex].atMs <= ms) {
      const event = take.events[this.chaseIndex++];
      this.callbacks.apply(event, Math.max(0, ms - event.atMs));
    }
    this.heldPosition = ms;
    if (now - this.chaseLastUiNow >= TRANSPORT_UI_PUBLISH_MS || ms >= take.durationMs) {
      this.chaseLastUiNow = now;
      this.setTime(ms);
    }
  }

  public resolveFrameAt(requestedMs: number, running: boolean): ResolvedTakeFrame | null {
    const take = this.timeline;
    if (!isPlayableTake(take) || !take.events.length) return null;
    const ms = Math.max(0, Math.min(take.durationMs, Math.round(requestedMs)));
    this.baseline ??= this.callbacks.sample();
    return resolveTakeFrame(take, ms, this.baseline, running && ms < take.durationMs);
  }

  public resetChase() {
    this.chaseIndex = 0;
    this.chaseNeedsSeek = true;
  }

  public setMetadata(meta: { frameRate?: SmpteFrameRate; timecodeOffsetMs?: number }) {
    const run = this.session;
    if (run?.mode === 'recording') {
      if ('frameRate' in meta) run.frameRate = meta.frameRate;
      if ('timecodeOffsetMs' in meta) run.timecodeOffsetMs = meta.timecodeOffsetMs;
      return;
    }
    const prev = this.timeline;
    if (prev) {
      const next: ShowTimeline = { durationMs: prev.durationMs, events: prev.events };
      const fr = 'frameRate' in meta ? meta.frameRate : prev.frameRate;
      const off = 'timecodeOffsetMs' in meta ? meta.timecodeOffsetMs : prev.timecodeOffsetMs;
      if (fr !== undefined) next.frameRate = fr;
      if (off !== undefined) next.timecodeOffsetMs = off;
      this.timeline = next;
      this.publish();
    }
  }

  public syncWallDuration(ms: number, hasWallEvents: boolean, allowShrink = false) {
    const target = Math.max(0, Math.round(ms));
    const current = this.timeline;
    if (!current || current.events.length === 0) {
      if (!hasWallEvents) {
        if (allowShrink) {
          if (this.session?.mode === 'playing') this.stop();
          this.heldPosition = 0;
          this.canResume = false;
          this.timeMs = 0;
          this.timeline = undefined;
          this.publish();
        }
        return;
      }
      const nextDuration = allowShrink ? target : Math.max(current?.durationMs ?? 0, target);
      if (nextDuration < this.heldPosition) {
        this.heldPosition = nextDuration;
        this.timeMs = nextDuration;
        this.canResume = false;
      }
      this.chaseIndex = 0;
      this.chaseNeedsSeek = true;
      const next = nextDuration > 0 ? {
        durationMs: nextDuration,
        events: [],
        ...(current?.frameRate !== undefined ? { frameRate: current.frameRate } : {}),
        ...(current?.timecodeOffsetMs !== undefined ? { timecodeOffsetMs: current.timecodeOffsetMs } : {}),
      } : undefined;
      this.timeline = next;
      if (this.session?.mode === 'playing') {
        this.session.durationMs = nextDuration;
        if (next) this.session.timeline = next;
      }
      this.publish();
      return;
    }
    if (target > current.durationMs) {
      const next = { ...current, durationMs: target };
      this.timeline = next;
      if (this.session?.mode === 'playing') {
        this.session.durationMs = target;
        this.session.timeline = next;
      }
      this.publish();
    }
  }

  public remapLooks(remap: <T extends Partial<ShowState>>(look: T) => T) {
    const remapEvents = (events: TimelineEvent[]) => events.map(event => {
      const look = event.look && remap(event.look);
      return look === event.look ? event : { ...event, look };
    });
    const run = this.session;
    if (run?.mode === 'recording') {
      run.events = remapEvents(run.events);
      run.previous = { ...run.previous, look: remap(run.previous.look) };
    } else if (run?.mode === 'playing') {
      run.timeline = { ...run.timeline, events: remapEvents(run.timeline.events) };
    }
    if (this.baseline) this.baseline = { ...this.baseline, look: remap(this.baseline.look) };
    if (this.timeline) {
      this.timeline = { ...this.timeline, events: remapEvents(this.timeline.events) };
      this.publish();
    }
  }

  public snapshot(now = this.now()): ShowTimeline | undefined {
    const run = this.session;
    if (!run || run.mode !== 'recording') return this.timeline;
    this.sampleChange(now);
    return {
      durationMs: run.sampledMs,
      events: structuredClone(run.events),
      ...(run.frameRate !== undefined ? { frameRate: run.frameRate } : {}),
      ...(run.timecodeOffsetMs !== undefined ? { timecodeOffsetMs: run.timecodeOffsetMs } : {}),
    };
  }
}
