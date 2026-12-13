import { evaluateCueFade, type CueFadeDescriptor } from '../data/cueFade';
import { applyTimelineLookPatch } from '../data/cueLook';
import type { ResolvedTakeFrame, TransportFrame } from '../data/showClock';
import type { ShowMedia, ShowTimeline, TimelineEvent } from '../data/showFile';
import { EMPTY_BUMP_STATE } from '../input/bumpLedger';
import { ShowTransport, isPlayableTake, type DeskFrame } from '../input/showTransport';
import type { BumpState, MusicRef, ScreenRef, ShowCue, ShowState } from '../types/show';
import type { HydratedXrAudioAsset } from './xrHandoff';
import { sanitizeXrLookState } from './xrShowLooks';
import type {
  PreparedAuthoredAudio,
  PreparedSilentAudio,
  PreparedTrack,
  XrShowAudioSource,
  XrShowAudioState,
} from './xrShowAudio';

export const XR_TAKE_MISSING_AUDIO_NOTICE = 'Recorded audio unavailable; playing the lighting take silently.';

export interface XrTakeAudioDriver {
  readonly source: XrShowAudioSource;
  readonly state: XrShowAudioState;
  readonly audioRetryNeeded: boolean;
  readonly muted: boolean;
  readonly orientationFadeComplete: boolean;
  readonly authoredTrackName: string | null;
  loadAuthoredAudio(
    init: PreparedAuthoredAudio | PreparedSilentAudio,
    options?: { offsetSeconds?: number; playing?: boolean; volume?: number },
  ): void;
  setAuthoredTransport(options: { playing: boolean; offsetSeconds?: number; volume?: number }): void;
  syncAuthoredTime(expectedSeconds: number, nowMs?: number): void;
  setAuthoredVolume(volume: number): void;
  pauseForIntermission(): void;
  retry(): void;
  togglePlayback?: () => void;
  loadPreparedTrack?: (track: PreparedTrack | null, autoplay?: boolean) => void;
  seekToSeconds?: (seconds: number) => void;
}

export interface XrTakePlayerStatus {
  readonly playing: boolean;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly timeMs: number;
  readonly durationMs: number;
  readonly progress: number;
  readonly label: string;
  readonly audioUnavailable: boolean;
  readonly audioMode: 'authored-file' | 'silent' | 'demo';
  readonly state: XrShowAudioState;
}

export interface XrTakePlayerConfig {
  timeline: ShowTimeline;
  baseLook: ShowState;
  baseMedia?: ShowMedia;
  baseVolume?: number;
  baseCueId?: string | null;
  cues: readonly ShowCue[];
  audioAssets: ReadonlyMap<string, HydratedXrAudioAsset>;
  audio: XrTakeAudioDriver;
  /** Optional bundled demo track ONLY when the recorded take explicitly contains `music.kind === 'demo'`. */
  demoTrack?: PreparedTrack | null;
  onApplyBump: (bump: BumpState) => void;
  onStatusChange?: () => void;
  onNotice?: (message: string) => void;
  now?: () => number;
}

const DEFAULT_MUSIC_REF: MusicRef = { kind: 'none', name: '', playing: false };
const DEFAULT_SCREEN_REF: ScreenRef = { target: 'main-led', kind: 'none', name: '', playing: false };

/**
 * Strip custom/live LED wall sources (mapping `custom` / `LIVE_WALL_URL` to procedural `spectrum`
 * while preserving non-custom procedural LED modes) and enforce `clampXrShowState`.
 */
export function sanitizeXrTakeLook(look: ShowState): ShowState {
  return sanitizeXrLookState(look);
}

/** Check whether a show's timeline actually references the built-in Signal Tower demo track. */
export function takeExplicitlyUsesDemoMusic(timeline?: ShowTimeline, baseMedia?: ShowMedia): boolean {
  if (!isPlayableTake(timeline)) return false;
  if (timeline.events.some(event => event.music?.kind === 'demo')) return true;
  const openingHasMusic = timeline.events.some(event => event.atMs === 0 && event.music !== undefined);
  return !openingHasMusic && baseMedia?.music?.kind === 'demo';
}

/** Resolve the initial authored audio file (if any) at `t = 0` so `XrShowAudio` can unlock it inside the entry click. */
export function resolveInitialTakeAudio(
  timeline: ShowTimeline,
  baseMedia: ShowMedia | undefined,
  baseLook: ShowState,
  audioAssets: ReadonlyMap<string, HydratedXrAudioAsset>,
): PreparedAuthoredAudio | PreparedSilentAudio {
  const durationSec = Math.max(0, timeline.durationMs / 1000);
  const firstMusic = timeline.events.find(e => e.atMs === 0 && e.music)?.music ?? baseMedia?.music;
  if (firstMusic?.kind === 'file' && firstMusic.name) {
    const asset = audioAssets.get(firstMusic.name);
    if (asset) {
      return {
        kind: 'authored-file',
        name: asset.name,
        file: asset.blob,
        bpm: baseLook.bpm,
        durationSec,
        loop: false,
      };
    }
  }
  const hasLaterFileAudio = audioAssets.size > 0 && timeline.events.some(
    e => e.music?.kind === 'file' && Boolean(e.music.name) && audioAssets.has(e.music.name),
  );
  // If hydrated file audio starts later in the take, pre-wire the media element while booting silent.
  return {
    kind: 'silent',
    title: 'Silent lighting take',
    bpm: baseLook.bpm,
    durationSec,
    preloadMediaElement: hasLaterFileAudio,
  };
}

/**
 * Lazy-loaded authored take player for `xr-show.html`, powered by Wave C1's DOM-free `ShowTransport`.
 * - Ignores recorded `camera` events (user owns VR head/viewpoint) and `live` audio (never opens mic/capture).
 * - Sanitizes every look (custom/live LED walls -> procedural `spectrum`, mandatory `clampXrShowState`).
 * - Routes recorded bumps through `onApplyBump` (`StageEngine.setBumpState` enforces XR clamps on every frame)
 *   and clears replay bumps on pause, seek, end, deactivation, and disposal.
 * - Plays lighting silently whenever authored audio is missing or `live`/`none` — never falls back to Signal Tower.
 */
export class XrTakePlayer {
  private readonly transport: ShowTransport;
  private readonly timeline: ShowTimeline;
  private readonly audioAssets: ReadonlyMap<string, HydratedXrAudioAsset>;
  private readonly audio: XrTakeAudioDriver;
  private readonly demoTrack: PreparedTrack | null;
  private readonly cueNames: ReadonlyMap<string, string>;
  private readonly now: () => number;
  private readonly onApplyBump: (bump: BumpState) => void;
  private readonly onStatusChange?: () => void;
  private readonly onNotice?: (message: string) => void;

  private look: ShowState;
  private cueId: string | null;
  private volume: number;
  private bump: BumpState = EMPTY_BUMP_STATE;
  private music: MusicRef;
  private activeFade: { descriptor: CueFadeDescriptor; startedAtMs: number; fromOffsetMs: number } | null = null;
  private active = true;
  private startedOnEntry = false;
  private startingPlay = false;
  private ended = false;
  private audioUnavailable = false;
  private audioMode: 'authored-file' | 'silent' | 'demo' = 'silent';
  private disposed = false;

  constructor(config: XrTakePlayerConfig) {
    this.timeline = config.timeline;
    this.audioAssets = config.audioAssets;
    this.audio = config.audio;
    this.demoTrack = config.demoTrack ?? null;
    this.now = config.now ?? (() => performance.now());
    this.onApplyBump = config.onApplyBump;
    this.onStatusChange = config.onStatusChange;
    this.onNotice = config.onNotice;
    this.cueNames = new Map(config.cues.map(c => [c.id, c.name?.trim() || 'Cue']));

    this.look = sanitizeXrTakeLook(config.baseLook);
    this.cueId = config.baseCueId ?? null;
    this.volume = Number.isFinite(config.baseVolume) ? Math.max(0, Math.min(1, config.baseVolume!)) : 1;
    this.music = config.baseMedia?.music ?? DEFAULT_MUSIC_REF;

    const baseFrame: TransportFrame = {
      look: this.look,
      cueId: this.cueId,
      camera: 'foh',
      volume: this.volume,
      bump: EMPTY_BUMP_STATE,
      music: this.music,
      screen: DEFAULT_SCREEN_REF,
    };

    this.transport = new ShowTransport({
      sample: (): DeskFrame => ({
        look: this.look,
        cueId: this.cueId,
        cueModified: false,
        camera: 'foh',
        volume: this.volume,
        bump: this.bump,
        music: this.music,
        screen: DEFAULT_SCREEN_REF,
      }),
      apply: (event, lateMs) => this.applyEvent(event, lateMs),
      endReplay: () => this.handleEndReplay(),
      onStateChange: () => this.onStatusChange?.(),
      onSyncAudioFile: (expectedOffsetSeconds, trackName) => {
        if (!this.active || this.disposed) return;
        if (this.audio.source === 'authored-file' && this.audio.authoredTrackName === trackName) {
          this.audio.syncAuthoredTime(expectedOffsetSeconds, this.now());
        }
      },
    }, this.now);

    this.transport.replace(config.timeline, baseFrame);
    // Apply t=0 look immediately (held/paused) so the stage preview matches the take's opening frame.
    const opening = this.transport.resolveFrameAt(0, false);
    if (opening) {
      this.applyLookFromEvent(opening, false);
    }
    this.clearBumps();
  }

  private isResolvedFrame(event: TimelineEvent | ResolvedTakeFrame): event is ResolvedTakeFrame {
    return 'resolvedTake' in event && event.resolvedTake === true;
  }

  private clearBumps(): void {
    this.bump = EMPTY_BUMP_STATE;
    this.onApplyBump(EMPTY_BUMP_STATE);
  }

  private applyLookFromEvent(event: TimelineEvent | ResolvedTakeFrame, running: boolean, lateMs = 0): void {
    if (event.look) {
      const next = applyTimelineLookPatch(this.look, event.look);
      this.look = sanitizeXrTakeLook(next);
    }
    if (this.isResolvedFrame(event)) {
      if (event.resolvedCuePreview && event.resolvedCuePreview.remainingMs > 0) {
        if (running && event.resolvedCuePreview.running) {
          this.activeFade = {
            descriptor: {
              from: event.resolvedCuePreview.levels,
              to: event.resolvedCuePreview.target,
              durationMs: event.resolvedCuePreview.remainingMs,
            },
            startedAtMs: this.now(),
            fromOffsetMs: 0,
          };
        } else {
          this.activeFade = null;
          this.look = sanitizeXrTakeLook({
            ...this.look,
            beamIntensity: event.resolvedCuePreview.levels.beamIntensity,
            washIntensity: event.resolvedCuePreview.levels.washIntensity,
          });
        }
      } else {
        this.activeFade = null;
      }
    } else if (event.cueFade && event.cueFade.durationMs > 0) {
      this.activeFade = {
        descriptor: event.cueFade,
        startedAtMs: this.now(),
        fromOffsetMs: lateMs,
      };
    } else if (event.cueFade || event.look) {
      this.activeFade = null;
    }
    if (event.cueId !== undefined) this.cueId = event.cueId;
  }

  private applyMusicRef(music: MusicRef, lateMs: number, running: boolean): void {
    this.music = music;
    const playNow = running && music.playing;
    if (music.kind === 'file' && music.name) {
      const asset = this.audioAssets.get(music.name);
      if (!asset) {
        if (!this.audioUnavailable) {
          this.audioUnavailable = true;
          this.onNotice?.(XR_TAKE_MISSING_AUDIO_NOTICE);
        }
        this.audioMode = 'silent';
        if (this.audio.source !== 'silent') {
          this.audio.loadAuthoredAudio(
            { kind: 'silent', title: 'Silent lighting take', bpm: this.look.bpm, durationSec: this.timeline.durationMs / 1000 },
            { playing: false, offsetSeconds: 0 },
          );
        } else {
          this.audio.setAuthoredTransport({ playing: false });
        }
        return;
      }
      this.audioMode = 'authored-file';
      const offsetSeconds = Math.max(0, (music.offsetSeconds ?? 0) + (playNow ? Math.max(0, lateMs) / 1000 : 0));
      if (this.audio.source === 'authored-file' && this.audio.authoredTrackName === asset.name) {
        this.audio.setAuthoredTransport({
          playing: playNow,
          offsetSeconds,
          volume: this.volume,
        });
      } else {
        this.audio.loadAuthoredAudio(
          {
            kind: 'authored-file',
            name: asset.name,
            file: asset.blob,
            bpm: this.look.bpm,
            durationSec: this.timeline.durationMs / 1000,
            loop: false,
          },
          { playing: playNow, offsetSeconds, volume: this.volume },
        );
      }
      return;
    }

    if (music.kind === 'demo') {
      if (this.demoTrack && this.audio.loadPreparedTrack) {
        this.audioMode = 'demo';
        if (this.audio.source !== 'file') {
          this.audio.loadPreparedTrack(this.demoTrack, playNow);
        } else if (playNow && this.audio.state === 'paused') {
          this.audio.togglePlayback?.();
        }
        const bpm = this.demoTrack.map.bpm || this.look.bpm || 122;
        const stepSeconds = 15 / bpm;
        const offsetSeconds = Math.max(
          0,
          (music.demoStep ?? 0) * stepSeconds + (this.demoTrack.map.firstDownbeatMs / 1000) + (playNow ? Math.max(0, lateMs) / 1000 : 0),
        );
        if (playNow) {
          this.audio.seekToSeconds?.(offsetSeconds);
        } else {
          this.audio.pauseForIntermission();
          this.audio.seekToSeconds?.(offsetSeconds);
        }
        return;
      }
      if (!this.audioUnavailable) {
        this.audioUnavailable = true;
        this.onNotice?.(XR_TAKE_MISSING_AUDIO_NOTICE);
      }
    }

    // `kind === 'live'` (never opens mic/capture), `kind === 'none'`, or unavailable demo -> strictly silent.
    this.audioMode = 'silent';
    if (this.audio.source !== 'silent') {
      this.audio.loadAuthoredAudio(
        { kind: 'silent', title: 'Silent lighting take', bpm: this.look.bpm, durationSec: this.timeline.durationMs / 1000 },
        { playing: false, offsetSeconds: 0 },
      );
    } else {
      this.audio.setAuthoredTransport({ playing: false });
    }
  }

  private applyEvent(event: TimelineEvent | ResolvedTakeFrame, lateMs: number): void {
    if (this.disposed) return;
    const isResolved = this.isResolvedFrame(event);
    const transportRunning = this.startingPlay || this.transport.getSnapshot().mode === 'playing';
    const running = isResolved ? transportRunning : true;
    // Recorded `camera` and `screen` events are intentionally ignored in XR (user owns viewpoint; walls map to spectrum).
    this.applyLookFromEvent(event, running, lateMs);
    if (event.volume !== undefined) {
      this.volume = Math.max(0, Math.min(1, event.volume));
      this.audio.setAuthoredVolume(this.volume);
    }
    if (event.bump !== undefined) {
      // `resolveTakeFrame` already clears bumps when paused/ended; double-guard with `running && active`.
      this.bump = this.active && running ? event.bump : EMPTY_BUMP_STATE;
      this.onApplyBump(this.bump);
    }
    if (event.music !== undefined) {
      this.applyMusicRef(event.music, lateMs, running);
    }
  }

  private handleEndReplay(): void {
    this.activeFade = null;
    this.clearBumps();
    this.audio.pauseForIntermission();
    const snap = this.transport.getSnapshot();
    this.ended = snap.timeMs >= this.timeline.durationMs && this.timeline.durationMs > 0;
    this.onStatusChange?.();
  }

  /** Called every frame while `mode !== 'landing'` and `lookMode === 'take'`. */
  public tick(nowMs = this.now()): void {
    if (this.disposed || !this.active) return;
    if (!this.audio.orientationFadeComplete) return;
    if (!this.startedOnEntry) {
      this.startedOnEntry = true;
      this.ended = false;
      this.startingPlay = true;
      try {
        this.transport.play(false, nowMs);
      } finally {
        this.startingPlay = false;
      }
      return;
    }
    this.transport.tick(nowMs);
  }

  /** Return the current sanitized, XR-clamped lighting look (including any active cue fade). */
  public currentLook(nowMs = this.now()): ShowState {
    if (!this.activeFade) return this.look;
    const elapsed = this.activeFade.fromOffsetMs + Math.max(0, nowMs - this.activeFade.startedAtMs);
    if (elapsed >= this.activeFade.descriptor.durationMs) {
      this.activeFade = null;
      return this.look;
    }
    const levels = evaluateCueFade(this.activeFade.descriptor, elapsed);
    return sanitizeXrTakeLook({
      ...this.look,
      beamIntensity: levels.beamIntensity,
      washIntensity: levels.washIntensity,
    });
  }

  public currentBump(): BumpState {
    return this.active ? this.bump : EMPTY_BUMP_STATE;
  }

  public isActive(): boolean {
    return this.active;
  }

  public play(resume = true, nowMs = this.now()): void {
    if (this.disposed || !this.active) return;
    const snap = this.transport.getSnapshot();
    if (snap.mode === 'playing') return;
    this.startedOnEntry = true;
    const shouldResume = resume && snap.canResume && snap.timeMs < this.timeline.durationMs;
    this.ended = false;
    this.startingPlay = true;
    try {
      this.transport.play(shouldResume, nowMs);
    } finally {
      this.startingPlay = false;
    }
  }

  public pause(nowMs = this.now()): void {
    if (this.disposed) return;
    this.activeFade = null;
    if (this.transport.getSnapshot().mode === 'playing') {
      this.transport.pause(nowMs);
    }
    this.clearBumps();
    this.audio.pauseForIntermission();
    this.onStatusChange?.();
  }

  public togglePlayback(nowMs = this.now()): void {
    if (this.disposed || !this.active) return;
    if (this.audio.audioRetryNeeded) {
      this.audio.retry();
      return;
    }
    const snap = this.transport.getSnapshot();
    if (snap.mode === 'playing') {
      this.pause(nowMs);
    } else {
      const atEnd = this.ended || (this.timeline.durationMs > 0 && snap.timeMs >= this.timeline.durationMs);
      this.play(!atEnd, nowMs);
    }
  }

  public restart(nowMs = this.now()): void {
    if (this.disposed || !this.active) return;
    this.startedOnEntry = true;
    this.ended = false;
    this.activeFade = null;
    this.clearBumps();
    this.transport.stop({ preserveLiveBumps: false }, nowMs);
    this.transport.seek(0, true, nowMs);
    this.startingPlay = true;
    try {
      this.transport.play(false, nowMs);
    } finally {
      this.startingPlay = false;
    }
  }

  public seekMs(targetMs: number, nowMs = this.now()): void {
    if (this.disposed || !Number.isFinite(targetMs)) return;
    const clamped = Math.max(0, Math.min(this.timeline.durationMs, Math.round(targetMs)));
    const wasPlaying = this.transport.getSnapshot().mode === 'playing';
    const targetEnded = clamped >= this.timeline.durationMs && this.timeline.durationMs > 0;
    this.clearBumps();
    this.transport.seek(clamped, !wasPlaying, nowMs);
    // Assign `ended` AFTER `transport.seek` so `handleEndReplay` cannot overwrite it with pre-seek playhead.
    this.ended = targetEnded;
    if (!wasPlaying || this.ended) {
      this.clearBumps();
      this.audio.pauseForIntermission();
    }
    this.onStatusChange?.();
  }

  public seekBySeconds(deltaSeconds: number, nowMs = this.now()): void {
    const currentMs = this.transport.playhead(nowMs);
    this.seekMs(currentMs + deltaSeconds * 1000, nowMs);
  }

  /** Jump to the previous cue marker in the take, or step back -15 s if no earlier cue marker exists. */
  public prevMarkerOrStep(nowMs = this.now()): void {
    if (this.disposed || !this.active) return;
    const currentMs = this.transport.playhead(nowMs);
    let prevCueAt: number | null = null;
    for (let i = this.timeline.events.length - 1; i >= 0; i--) {
      const ev = this.timeline.events[i];
      if (ev.cueId !== undefined && ev.atMs < currentMs - 1500) {
        prevCueAt = ev.atMs;
        break;
      }
    }
    if (prevCueAt !== null) {
      this.seekMs(prevCueAt, nowMs);
    } else {
      this.seekMs(currentMs - 15_000, nowMs);
    }
  }

  /** Jump to the next cue marker in the take, or advance by +15 s if no later cue marker exists. */
  public nextMarkerOrStep(nowMs = this.now()): void {
    if (this.disposed || !this.active) return;
    const currentMs = this.transport.playhead(nowMs);
    const nextCueEvent = this.timeline.events.find(e => e.cueId !== undefined && e.atMs > currentMs + 250);
    if (nextCueEvent) {
      this.seekMs(nextCueEvent.atMs, nowMs);
    } else {
      this.seekMs(currentMs + 15_000, nowMs);
    }
  }

  /** Pause the take and clear bumps when the user switches away from Look 0 (`Recorded take`). */
  public deactivate(nowMs = this.now()): void {
    if (!this.active) return;
    this.active = false;
    this.pause(nowMs);
  }

  /** Resume the take when the user returns to Look 0 (`Recorded take`). */
  public activate(nowMs = this.now()): void {
    if (this.active || this.disposed) return;
    this.active = true;
    if (this.audio.orientationFadeComplete) {
      const snap = this.transport.getSnapshot();
      const atEnd = this.ended || (this.timeline.durationMs > 0 && snap.timeMs >= this.timeline.durationMs);
      this.play(!atEnd, nowMs);
    }
    this.onStatusChange?.();
  }

  /** Reset back to landing state (`t = 0`, paused, bumps cleared). */
  public reset(nowMs = this.now()): void {
    if (this.disposed) return;
    this.active = true;
    this.startedOnEntry = false;
    this.ended = false;
    this.activeFade = null;
    this.transport.stop({ preserveLiveBumps: false }, nowMs);
    this.transport.seek(0, true, nowMs);
    this.clearBumps();
    this.audio.pauseForIntermission();
    this.onStatusChange?.();
  }

  public getStatus(nowMs = this.now()): XrTakePlayerStatus {
    const snap = this.transport.getSnapshot();
    const timeMs = snap.mode === 'playing' ? this.transport.playhead(nowMs) : snap.timeMs;
    const durationMs = this.timeline.durationMs;
    const progress = durationMs > 0 ? Math.max(0, Math.min(1, timeMs / durationMs)) : 0;
    const playing = snap.mode === 'playing';
    const ended = !playing && (this.ended || (durationMs > 0 && timeMs >= durationMs));
    const cueLabel = this.cueId ? this.cueNames.get(this.cueId) : undefined;
    const state: XrShowAudioState = this.audio.audioRetryNeeded
      ? 'retry-needed'
      : !this.audio.orientationFadeComplete
        ? this.audio.state
        : ended
          ? 'ended'
          : playing
            ? 'playing'
            : 'paused';
    return {
      playing,
      paused: !playing && !ended,
      ended,
      timeMs,
      durationMs,
      progress,
      label: cueLabel ? `Recorded take · ${cueLabel}` : 'Recorded take',
      audioUnavailable: this.audioUnavailable,
      audioMode: this.audioMode,
      state,
    };
  }

  public dispose(nowMs = this.now()): void {
    if (this.disposed) return;
    this.active = false;
    this.activeFade = null;
    this.transport.stop({ preserveLiveBumps: false }, nowMs);
    this.clearBumps();
    this.audio.pauseForIntermission();
    this.disposed = true;
  }
}
