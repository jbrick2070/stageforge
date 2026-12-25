import type { AudioMetrics, MusicRef } from '../types/show';
import { DEMO_TOTAL_STEPS, getDemoPosition, type DemoSectionId } from '../data/demoShow';
import { demoTrackMsForStep, demoTrackStepAtMs, getDemoTrackPosition, type DemoTrackMap } from '../data/demoTrack';

export interface SongTimelinePart {
  index: number;
  role: DemoSectionId;
  label: string;
  startMs: number;
  endMs: number;
}
import {
  analyserSmoothingForDt,
  computeAudioMetrics,
  createAudioMetricsState,
  resetAudioMetricsState,
  type AudioMetricsState,
} from './audioMetrics';
import { DemoScore } from './demoScore';
import {
  createLiveBpmHandle,
  type BeatGrid,
  type LiveBpmHandle,
} from './tempoEngine';

interface ScheduledStep {
  step: number;
  time: number;
  duration: number;
}

interface FileSource {
  file: File;
  element: HTMLAudioElement;
  node: MediaElementAudioSourceNode;
  url: string;
  abort: AbortController;
  demoTrack?: DemoTrackMap;
}

function releaseFile(file: FileSource) {
  file.abort.abort();
  file.node.disconnect();
  file.element.pause();
  file.element.removeAttribute('src');
  file.element.load();
  URL.revokeObjectURL(file.url);
}

export function normalizeMediaOffset(offsetSeconds: number, durationSeconds: number, looping: boolean): number {
  const time = Number.isFinite(offsetSeconds) ? Math.max(0, offsetSeconds) : 0;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return time;
  return looping ? time % durationSeconds : Math.min(time, durationSeconds);
}

export function mediaDriftSeconds(
  actualSeconds: number,
  expectedSeconds: number,
  durationSeconds: number,
  looping: boolean,
): number {
  const target = normalizeMediaOffset(expectedSeconds, durationSeconds, looping);
  const actual = Number.isFinite(actualSeconds) ? Math.max(0, actualSeconds) : 0;
  if (looping && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    const diff = Math.abs((actual % durationSeconds) - target);
    return Math.min(diff, durationSeconds - diff);
  }
  return Math.abs(actual - target);
}

function seekMediaOffset(element: HTMLMediaElement, offset: number) {
  const target = normalizeMediaOffset(offset, element.duration, element.loop);
  if (Math.abs(element.currentTime - target) > 0.015) element.currentTime = target;
}

function fileMetadata(file: FileSource) {
  const { element, abort } = file;
  return new Promise<void>((resolve, reject) => {
    if (abort.signal.aborted) return reject(new DOMException('Source changed', 'AbortError'));
    if (element.readyState >= 1) return resolve();
    const clean = () => {
      element.removeEventListener('loadedmetadata', ready);
      element.removeEventListener('error', failed);
      abort.signal.removeEventListener('abort', cancelled);
    };
    const ready = () => { clean(); resolve(); };
    const failed = () => { clean(); reject(new Error('The selected audio file could not be decoded.')); };
    const cancelled = () => { clean(); reject(new DOMException('Source changed', 'AbortError')); };
    element.addEventListener('loadedmetadata', ready);
    element.addEventListener('error', failed);
    abort.signal.addEventListener('abort', cancelled);
  });
}

// 46-byte silent 1-sample 8 kHz 16-bit mono PCM WAV for CSP-safe blob: media-element gesture unlock (iOS Safari).
const SILENT_WAV_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x26, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
  0x66, 0x6d, 0x74, 0x20, 0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
  0x40, 0x1f, 0x00, 0x00, 0x80, 0x3e, 0x00, 0x00, 0x02, 0x00, 0x10, 0x00,
  0x64, 0x61, 0x74, 0x61, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

export interface PreparedPlaybackElement {
  element: HTMLAudioElement;
  cleanup: () => void;
}

interface AudioFileLoadResult {
  trackName: string;
  playing: boolean;
  generation: number;
}

export interface DemoTrackLoadResult extends AudioFileLoadResult {
  autoplayBlocked: boolean;
}
const SCHEDULE_AHEAD = 0.15; // Audio seconds; covers main-thread rendering jitter.
const PUMP_INTERVAL_MS = 25;

/** What a live input asks of the browser: the sound as it is, with none of the processing meant for calls. */
const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as const;
/**
 * Browsers refuse a share of sound alone, so the picture is asked for too and given up as soon as it arrives.
 * `systemAudio` asks for the whole computer's sound to be offered, and the captured sound keeps playing
 * through the speakers as it was.
 */
const SHARE_SOUND = {
  video: true, audio: { ...RAW_AUDIO, suppressLocalAudioPlayback: false }, systemAudio: 'include',
} as DisplayMediaStreamOptions;
/** Recording devices that carry what the computer is playing. The names are those the owner's LogBlaster project looks for. */
const LOOPBACK_NAME = /stereo ?mix|what u hear|wave out mix|loopback|monitor of|blackhole|soundflower/i;

/** Browsers only name recording devices after microphone access. */
async function listAudioInputs(media: MediaDevices | undefined): Promise<MediaDeviceInfo[]> {
  try {
    return (await media?.enumerateDevices() ?? []).filter(device => device.kind === 'audioinput');
  } catch {
    return [];
  }
}

export class AudioEngine {
  constructor(private readonly onLiveInputChange?: (status: Pick<AudioMetrics,
    'source' | 'playing' | 'trackName' | 'liveInput'>) => void) {}

  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));

  private activeFile: FileSource | null = null;
  private pendingFile: FileSource | null = null;
  private fileRoute: ((ctx: AudioContext, node: MediaElementAudioSourceNode, master: GainNode, file: File, durationSec?: number) => void) | null = null;
  private shareOnNextClick = false;
  private requestedLoopbackPermission = false;
  private loopbackPermissionProbe: MediaStream | null = null;
  private micStream: MediaStream | null = null;
  private micSrc: MediaStreamAudioSourceNode | null = null;
  /** Which live input is in use while the source is 'mic': a microphone or line-in, or what the computer is playing. */
  private liveInput: 'mic' | 'system' = 'mic';
  private onDemoTrackEnded: (() => void) | null = null;
  private sourceGeneration = 0;
  private activeSourceGeneration: number | null = null;
  private lastDriftCorrectMs = -Infinity;

  private score: DemoScore | null = null;
  private synthTimer: number | null = null;
  private nextStep = 0;
  private nextStepTime = 0;
  private scheduled: ScheduledStep[] = [];
  private heldStep = 0;
  private pendingSuspend: Promise<void> | null = null;
  private bpm = 128;
  private fileTempoOffsetMs = 0;

  private source: 'none' | 'synth' | 'file' | 'mic' = 'none';
  private playing = false;
  private trackName = 'No Audio Loaded';
  private volume = 0.72;

  // Shared pure audio metrics & beat/tempo accumulator (EL10)
  private readonly ms: AudioMetricsState = createAudioMetricsState();


  // Offline beat grid (loaded file path only) & live BPM analyzer
  private beatGrid: BeatGrid | null = null;
  private songMapDetected = false;
  private songMapOriginal: DemoTrackMap | null = null;
  private liveBpmEnabled = false;
  private liveBpmGen = 0;
  private liveBpmHandle: LiveBpmHandle | null = null;
  private liveBpmSourceNode: AudioNode | null = null;
  private liveBpmCallbacks: {
    onReading: (bpm: number, locked: boolean) => void;
    onUnavailable: (reason: string) => void;
  } | null = null;

  public getMetrics(dt: number): AudioMetrics {
    const audibleStep = this.source === 'synth' ? this.currentDemoStep() : undefined;
    if (audibleStep === DEMO_TOTAL_STEPS && this.playing) this.finishDemo();
    const trackMap = this.source === 'file' ? this.activeFile?.demoTrack : undefined;
    const playbackMs = this.getPlaybackMs();
    const demo = audibleStep !== undefined
      ? getDemoPosition(audibleStep)
      : trackMap && this.activeFile
        ? getDemoTrackPosition(trackMap, playbackMs, this.activeFile.element.ended)
        : undefined;

    let bins: Uint8Array | null = null;
    if (this.analyser && this.playing) {
      this.analyser.smoothingTimeConstant = analyserSmoothingForDt(dt);
      this.analyser.getByteFrequencyData(this.freqData);
      bins = this.freqData;
    }

    const grid = this.source === 'file' ? this.beatGrid : null;
    const bpm = trackMap?.bpm ?? grid?.bpm ?? this.bpm;
    const demoStarted = audibleStep !== undefined
      ? this.scheduled.length > 0 && this.outputTime() >= this.scheduled[0].time
      : undefined;

    return computeAudioMetrics(bins, dt, this.ms, performance.now(), {
      playing: this.playing,
      source: this.source,
      liveInput: this.source === 'mic' ? this.liveInput : undefined,
      trackName: this.trackName,
      bpm,
      playbackMs,
      demo,
      trackMap,
      trackMapDetected: this.songMapDetected,
      audibleStep,
      demoStarted,
      beatGrid: this.source === 'file' && this.activeFile ? this.beatGrid : null,
      fileTempoOffsetMs: this.fileTempoOffsetMs,
      liveClockSec: this.ctx?.currentTime ?? 0,
    });
  }

  public getSampleRate(): number {
    return this.ctx?.sampleRate ?? 48_000;
  }

  private ensureContext(resume = true): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.78;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.analyser);
      this.masterGain.connect(this.ctx.destination);
    }
    const ctx = this.ctx;
    if (resume && (ctx.state === 'suspended' || this.pendingSuspend)) {
      void ctx.resume().catch(() => {});
      // A rapid pause/resume or source change can race a queued suspend command.
      void this.pendingSuspend?.then(() => {
        if (this.ctx === ctx && ctx.state === 'suspended' && (this.source !== 'synth' || this.playing)) {
          void ctx.resume().catch(() => {});
        }
      });
    }
    return this.ctx;
  }

  public setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  public setBpm(bpm: number) {
    if (!Number.isFinite(bpm)) return;
    const next = Math.max(70, Math.min(180, bpm));
    if (this.source === 'mic' && this.ctx && next !== this.bpm) {
      const now = this.ctx.currentTime;
      this.ms.liveTempoAnchorSec = now - (now - this.ms.liveTempoAnchorSec) * this.bpm / next;
    } else if (this.source === 'file' && this.activeFile && !this.activeFile.demoTrack && !this.beatGrid && next !== this.bpm) {
      const now = this.getPlaybackMs();
      this.fileTempoOffsetMs = now - (now - this.fileTempoOffsetMs) * this.bpm / next;
    }
    this.bpm = next;
  }

  public stopAll() {
    this.cancelPendingSource();
    this.releaseActiveSource();
  }

  public isSourceGenerationActive(generation: number) {
    return this.activeSourceGeneration === generation;
  }

  public stopSourceGeneration(generation: number) {
    if (this.isSourceGenerationActive(generation)) this.releaseActiveSource();
  }

  public cancelPendingSource() {
    this.shareOnNextClick = false;
    this.loopbackPermissionProbe?.getTracks().forEach(track => track.stop());
    this.loopbackPermissionProbe = null;
    if (this.pendingFile) releaseFile(this.pendingFile);
    this.pendingFile = null;
    return ++this.sourceGeneration;
  }

  private releaseActiveSource(notify = true) {
    const wasLive = this.source === 'mic';
    this.detachLiveBpm();
    this.activeSourceGeneration = null;
    this.ms.musicClockRevision++;
    this.fileTempoOffsetMs = 0;
    this.playing = false;
    this.source = 'none';
    this.trackName = 'No Audio Loaded';
    resetAudioMetricsState(this.ms);
    this.beatGrid = null;
    this.songMapDetected = false;
    this.songMapOriginal = null;
    this.releaseScore();
    this.heldStep = 0;
    if (this.activeFile) releaseFile(this.activeFile);
    this.activeFile = null;
    if (this.micSrc) {
      this.micSrc.disconnect();
      this.micSrc = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (wasLive && notify) this.onLiveInputChange?.({
      source: this.source, playing: this.playing, trackName: this.trackName,
    });
  }

  public startDemoSynth(bpm = this.bpm) {
    this.restoreDemo(0, bpm, true);
  }

  private restoreDemo(step: number, bpm: number, playing: boolean) {
    this.stopAll();
    this.setBpm(bpm);
    this.source = 'synth';
    this.trackName = 'Arena Anthem';
    this.heldStep = Math.max(0, Math.min(DEMO_TOTAL_STEPS, step));
    this.playing = playing && this.heldStep < DEMO_TOTAL_STEPS;
    if (!this.playing) return;
    const ctx = this.ensureContext();
    this.score = new DemoScore(ctx, this.masterGain!);
    const duration = 15 / this.bpm;
    const origin = ctx.currentTime + 0.025;
    this.nextStep = Math.ceil(this.heldStep);
    this.nextStepTime = origin + (this.nextStep - this.heldStep) * duration;
    this.scheduled.push({ step: this.heldStep, time: origin, duration });
    this.startPump();
    if (this.liveBpmEnabled) void this.attachLiveBpm();
  }

  private outputTime() {
    const ctx = this.ctx!;
    const stamp = ctx.getOutputTimestamp?.();
    if (stamp?.contextTime !== undefined && stamp.performanceTime) {
      return Math.min(ctx.currentTime, stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000);
    }
    return Math.max(0, ctx.currentTime - (ctx.outputLatency || 0));
  }

  private currentDemoStep() {
    if (!this.playing || this.scheduled.length === 0) return this.heldStep;
    const now = this.outputTime();
    // Keep the currently audible sixteenth even when a tempo change is already queued.
    while (this.scheduled.length > 1 && this.scheduled[1].time <= now) this.scheduled.shift();
    const event = this.scheduled[0];
    return Math.max(this.heldStep, Math.min(DEMO_TOTAL_STEPS, event.step + (now - event.time) / event.duration));
  }

  private startPump() {
    this.stopPump();
    this.scheduleAhead();
    if (this.playing) this.synthTimer = window.setInterval(() => this.scheduleAhead(), PUMP_INTERVAL_MS);
  }

  private stopPump() {
    if (this.synthTimer !== null) window.clearInterval(this.synthTimer);
    this.synthTimer = null;
  }

  private scheduleAhead() {
    if (!this.ctx || !this.score || !this.playing) return;
    const now = this.ctx.currentTime;
    const stepSeconds = 15 / this.bpm;
    // When a tab wakes late, catch the next sixteenth rather than firing missed notes together.
    if (this.nextStepTime < now - 0.025) {
      const missed = Math.min(DEMO_TOTAL_STEPS - this.nextStep, Math.ceil((now - this.nextStepTime) / stepSeconds));
      this.nextStep += missed;
      this.nextStepTime += missed * stepSeconds;
    }
    while (this.nextStep < DEMO_TOTAL_STEPS && this.nextStepTime < now + SCHEDULE_AHEAD) {
      this.score.schedule(this.nextStep, this.nextStepTime, stepSeconds);
      this.scheduled.push({ step: this.nextStep, time: this.nextStepTime, duration: stepSeconds });
      this.nextStep++;
      this.nextStepTime += stepSeconds;
    }
    this.currentDemoStep();
    if (this.nextStep === DEMO_TOTAL_STEPS && this.outputTime() >= this.nextStepTime) this.finishDemo();
  }

  private releaseScore() {
    this.stopPump();
    this.score?.dispose();
    this.score = null;
    this.scheduled.length = 0;
  }

  private finishDemo() {
    this.playing = false;
    this.heldStep = DEMO_TOTAL_STEPS;
    this.ms.beatPulse = 0;
    this.releaseScore();
  }

  /**
   * Synchronously unlock an Audio element inside a user gesture via a tiny silent blob: WAV
   * (compatible with Electron's `media-src 'self' blob:` CSP) without resuming a paused synth context.
   */
  public preparePlaybackGesture(): PreparedPlaybackElement {
    this.ensureContext(this.source !== 'synth' || this.playing);
    const element = new Audio();
    element.preload = 'auto';
    element.muted = true;
    const silentUrl = URL.createObjectURL(new Blob([SILENT_WAV_BYTES], { type: 'audio/wav' }));
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (element.src === silentUrl) {
        element.pause();
        element.removeAttribute('src');
        element.load();
        element.muted = false;
      }
      URL.revokeObjectURL(silentUrl);
    };
    element.src = silentUrl;
    try {
      const p = element.play();
      if (p && typeof p.then === 'function') {
        void p.then(cleanup, cleanup);
      }
    } catch {
      cleanup();
    }
    return { element, cleanup };
  }

  public async loadAudioFile(file: File): Promise<string> {
    return (await this.loadFileSource(file)).trackName;
  }

  public loadFileSource(file: File): Promise<AudioFileLoadResult> {
    return this.openAudioFile(file, true);
  }

  public async loadDemoTrack(
    file: File,
    demoTrack: DemoTrackMap,
    prepared?: PreparedPlaybackElement,
    signal?: AbortSignal,
    beforeCommit?: () => boolean,
    reuseUnlockedElement = false,
  ): Promise<DemoTrackLoadResult> {
    if (reuseUnlockedElement && this.activeFile) {
      prepared?.cleanup();
      return this.swapActiveDemoTrack(file, demoTrack, signal, beforeCommit);
    }
    prepared?.cleanup();
    const result = await this.openAudioFile(file, true, undefined, {
      demoTrack,
      element: prepared?.element,
      allowAutoplayFallback: true,
      signal,
      beforeCommit,
    });
    return { ...result, autoplayBlocked: !result.playing };
  }

  private rFile(n: MediaElementAudioSourceNode, f: File, d?: number) {
    if (this.fileRoute && this.ctx && this.masterGain) this.fileRoute(this.ctx, n, this.masterGain, f, d);
  }

  private commitFileState(generation: number, trackName: string, playing: boolean, demoTrack?: DemoTrackMap) {
    this.songMapDetected = false;
    this.songMapOriginal = null;
    this.activeSourceGeneration = generation;
    this.source = 'file';
    this.trackName = trackName;
    this.playing = playing;
    if (demoTrack) {
      this.setBpm(demoTrack.bpm);
      this.setBeatGrid({ bpm: demoTrack.bpm, offsetMs: demoTrack.firstDownbeatMs, source: 'manual' });
    }
    if (playing) this.ensureContext();
    if (this.liveBpmEnabled) void this.attachLiveBpm();
  }

  /**
   * Swap the next multi-act concert track onto the already gesture-unlocked HTMLAudioElement
   * so automatic Act 1 -> Act 7 transitions never hit browser autoplay blocks on mobile/Safari/desktop.
   */
  private async swapActiveDemoTrack(
    file: File,
    demoTrack: DemoTrackMap,
    signal?: AbortSignal,
    beforeCommit?: () => boolean,
  ): Promise<DemoTrackLoadResult> {
    const active = this.activeFile;
    if (!active) {
      const fallback = await this.openAudioFile(file, true, undefined, {
        demoTrack,
        allowAutoplayFallback: true,
        signal,
        beforeCommit,
      });
      return { ...fallback, autoplayBlocked: !fallback.playing };
    }
    if (signal?.aborted) throw new DOMException('Source changed', 'AbortError');
    const generation = this.cancelPendingSource();
    const nextUrl = URL.createObjectURL(file);
    const oldUrl = active.url;
    active.abort.abort();
    active.abort = new AbortController();
    active.file = file;
    active.demoTrack = demoTrack;
    active.url = nextUrl;

    const element = active.element;
    element.pause();
    element.muted = false;
    element.loop = false;
    element.preload = 'auto';
    element.src = nextUrl;
    URL.revokeObjectURL(oldUrl);
    this.rFile(active.node, file, NaN);

    element.addEventListener('ended', () => {
      if (this.activeFile === active) {
        this.playing = false;
        this.ms.beatPulse = 0;
        this.onDemoTrackEnded?.();
      }
    }, { signal: active.abort.signal });

    let actuallyPlaying = true;
    try {
      await element.play();
    } catch (playErr) {
      if (playErr instanceof DOMException && playErr.name === 'NotAllowedError') {
        await fileMetadata(active).catch(() => {});
        actuallyPlaying = false;
      } else {
        throw playErr;
      }
    }
    if (!(element.duration > 0)) await fileMetadata(active).catch(() => {});
    if (signal?.aborted || generation !== this.sourceGeneration || (beforeCommit && !beforeCommit())) {
      element.pause();
      throw new DOMException('Source changed', 'AbortError');
    }
    this.rFile(active.node, file, element.duration);
    this.commitFileState(generation, demoTrack.title, actuallyPlaying, demoTrack);
    return {
      generation,
      playing: actuallyPlaying,
      trackName: demoTrack.title,
      autoplayBlocked: !actuallyPlaying,
    };
  }

  public setOnDemoTrackEnded(cb: (() => void) | null) {
    this.onDemoTrackEnded = cb;
  }

  public isDemoTrackActive(): boolean {
    return this.source === 'file' && !this.songMapDetected && !!this.activeFile?.demoTrack;
  }

  public getActiveDemoTrackMap(): DemoTrackMap | null {
    return this.source === 'file' && !this.songMapDetected ? (this.activeFile?.demoTrack ?? null) : null;
  }

  private async openAudioFile(
    file: File,
    playing: boolean,
    position?: () => number,
    options?: {
      demoTrack?: DemoTrackMap;
      element?: HTMLAudioElement;
      allowAutoplayFallback?: boolean;
      signal?: AbortSignal;
      beforeCommit?: () => boolean;
    },
  ): Promise<AudioFileLoadResult> {
    const signal = options?.signal;
    if (signal?.aborted) throw new DOMException('Source changed', 'AbortError');
    const generation = this.cancelPendingSource();
    const ctx = this.ensureContext(playing && (this.source !== 'synth' || this.playing));
    const demoTrack = options?.demoTrack;
    const element = options?.element ?? new Audio();
    element.muted = false;
    element.loop = !demoTrack;
    element.preload = 'auto';
    const node = ctx.createMediaElementSource(element);
    const candidate: FileSource = {
      file,
      element,
      node,
      url: URL.createObjectURL(file),
      abort: new AbortController(),
      demoTrack,
    };
    if (demoTrack) {
      element.addEventListener('ended', () => {
        if (this.activeFile === candidate) {
          this.playing = false;
          this.ms.beatPulse = 0;
          this.onDemoTrackEnded?.();
        }
      }, { signal: candidate.abort.signal });
    }
    this.pendingFile = candidate;
    const stillPending = () => this.pendingFile === candidate && generation === this.sourceGeneration && !signal?.aborted;
    const cancelCandidate = () => {
      if (this.pendingFile === candidate) this.cancelPendingSource();
    };
    signal?.addEventListener('abort', cancelCandidate, { once: true });
    let actuallyPlaying = playing;
    try {
      // The disconnected source stays silent until the browser accepts the file.
      element.src = candidate.url;
      if (position) {
        await fileMetadata(candidate);
        if (!stillPending()) throw new DOMException('Source changed', 'AbortError');
        seekMediaOffset(element, position());
      }
      if (playing) {
        const target = position ? position() : 0;
        const alreadyEnded = !element.loop && Number.isFinite(element.duration) && element.duration > 0 && target >= element.duration;
        if (alreadyEnded) {
          seekMediaOffset(element, element.duration);
          element.pause();
          actuallyPlaying = false;
        } else {
          try {
            await element.play();
          } catch (playErr) {
            if (
              options?.allowAutoplayFallback &&
              playErr instanceof DOMException &&
              playErr.name === 'NotAllowedError'
            ) {
              // Keep the decoded track loaded in paused state so a single tap plays immediately without re-fetching.
              await fileMetadata(candidate);
              if (!stillPending()) throw new DOMException('Source changed', 'AbortError');
              actuallyPlaying = false;
            } else {
              throw playErr;
            }
          }
        }
      }
      if (!stillPending()) throw new DOMException('Source changed', 'AbortError');
      if (position) {
        const afterTarget = position();
        if (actuallyPlaying && !element.loop && Number.isFinite(element.duration) && element.duration > 0 && afterTarget >= element.duration) {
          seekMediaOffset(element, element.duration);
          element.pause();
          actuallyPlaying = false;
        } else {
          seekMediaOffset(element, afterTarget);
        }
      }
      if (!stillPending()) throw new DOMException('Source changed', 'AbortError');
      if (options?.beforeCommit && !options.beforeCommit()) throw new DOMException('Source changed', 'AbortError');
      if (this.fileRoute) this.rFile(node, file, element.duration);
      else node.connect(this.masterGain!);
      if (!stillPending()) throw new DOMException('Source changed', 'AbortError');
    } catch (error) {
      const current = stillPending();
      cancelCandidate();
      if (!current) throw new DOMException('Source changed', 'AbortError');
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancelCandidate);
    }
    this.pendingFile = null;
    this.releaseActiveSource();
    this.activeFile = candidate;
    this.commitFileState(generation, demoTrack ? demoTrack.title : file.name.replace(/\.[^/.]+$/, ''), actuallyPlaying, demoTrack);
    return { trackName: this.trackName, playing: actuallyPlaying, generation };
  }

  public setBeatGrid(grid: BeatGrid | null) {
    if (this.songMapDetected) {
      if (this.activeFile) this.activeFile.demoTrack = undefined;
      this.songMapDetected = false;
      this.songMapOriginal = null;
    }
    if (this.beatGrid && !grid) {
      const now = this.getPlaybackMs();
      this.fileTempoOffsetMs = now - (now - this.beatGrid.offsetMs) * this.beatGrid.bpm / this.bpm;
    }
    this.beatGrid = grid;
    this.ms.musicClockRevision++;
    this.ms.lastGridBeatIndex = null;
  }

  public getBeatGrid(): BeatGrid | null {
    return this.beatGrid;
  }

  public attachSongMap(map: DemoTrackMap): boolean {
    if (this.source !== 'file' || !this.activeFile || this.activeFile.demoTrack !== undefined) {
      return false;
    }
    this.setBeatGrid({ bpm: map.bpm, offsetMs: map.firstDownbeatMs, source: 'offline' });
    this.activeFile.demoTrack = map;
    this.songMapDetected = true;
    this.songMapOriginal = map;
    return true;
  }

  public getSongMap(): DemoTrackMap | null {
    return this.source === 'file' && this.songMapDetected ? (this.activeFile?.demoTrack ?? null) : null;
  }

  public replaceSongMap(map: DemoTrackMap): boolean {
    const cur = this.getSongMap();
    if (!cur || !this.activeFile) return false;
    if (
      map.bpm !== cur.bpm
      || map.firstDownbeatMs !== cur.firstDownbeatMs
      || map.timeline.totalSteps !== cur.timeline.totalSteps
    ) {
      return false;
    }
    this.activeFile.demoTrack = map;
    return true;
  }

  public resetSongMap(): boolean {
    return this.songMapOriginal ? this.replaceSongMap(this.songMapOriginal) : false;
  }

  public originalPartRole(index: number): DemoSectionId | undefined {
    const cur = this.getSongMap();
    const orig = this.songMapOriginal;
    if (!cur || !orig) return undefined;
    const target = cur.timeline.sections[index];
    if (!target) return undefined;
    const step = target.startStep;
    const hit = orig.timeline.sections.find((s) => step >= s.startStep && step < s.startStep + s.steps);
    return hit?.role;
  }

  public getDetectedSongMap(): { title: string; bpm: number; roles: string[] } | null {
    if (this.source !== 'file' || !this.songMapDetected || !this.activeFile?.demoTrack) {
      return null;
    }
    const m = this.activeFile.demoTrack;
    return { title: m.title, bpm: m.bpm, roles: m.sections.map((s) => s.role) };
  }

  public getSongTimeline(): readonly SongTimelinePart[] | null {
    const m = this.source === 'file' && this.songMapDetected ? this.activeFile?.demoTrack : undefined;
    if (!m) return null;
    return m.timeline.sections.map((s) => ({
      index: s.index,
      role: s.role,
      label: s.label,
      startMs: demoTrackMsForStep(m, s.startStep),
      endMs: demoTrackMsForStep(m, s.startStep + s.steps),
    }));
  }

  public isSeeking(): boolean {
    return this.source === 'file' && this.activeFile?.element.seeking === true;
  }

  public getPlaybackMs(): number {
    if (this.source === 'file' && this.activeFile) {
      return this.activeFile.element.currentTime * 1000;
    }
    return 0;
  }

  private detachLiveBpm() {
    this.liveBpmGen++;
    if (this.liveBpmSourceNode && this.liveBpmHandle) {
      try { this.liveBpmSourceNode.disconnect(this.liveBpmHandle.input); } catch { /* ignore */ }
    }
    this.liveBpmSourceNode = null;
    if (this.liveBpmHandle) {
      this.liveBpmHandle.stop();
      this.liveBpmHandle = null;
    }
  }

  private async attachLiveBpm() {
    this.detachLiveBpm();
    if (!this.liveBpmEnabled || !this.liveBpmCallbacks || !this.ctx) return;
    const sourceNode = this.source === 'mic' ? this.micSrc : this.masterGain;
    if (!sourceNode) return;
    const liveTrack = this.source === 'mic' ? this.micStream?.getAudioTracks()[0] : undefined;
    const gen = ++this.liveBpmGen;
    const handle = await createLiveBpmHandle(this.ctx, {
      liveTrack,
      onReading: this.liveBpmCallbacks.onReading,
      onUnavailable: this.liveBpmCallbacks.onUnavailable,
    });
    if (!handle) return;
    if (gen !== this.liveBpmGen || !this.liveBpmEnabled || !this.ctx) {
      handle.stop();
      return;
    }
    try {
      sourceNode.connect(handle.input);
      this.liveBpmSourceNode = sourceNode;
      this.liveBpmHandle = handle;
    } catch {
      handle.stop();
      this.liveBpmCallbacks.onUnavailable('Could not connect audio source to live BPM analyzer.');
    }
  }

  public setLiveBpmAnalysis(
    enabled: boolean,
    callbacks?: {
      onReading: (bpm: number, locked: boolean) => void;
      onUnavailable: (reason: string) => void;
    },
  ) {
    this.liveBpmEnabled = enabled;
    this.liveBpmCallbacks = callbacks ?? null;
    if (!enabled) {
      this.detachLiveBpm();
      return;
    }
    if (this.ctx && (this.source === 'mic' || this.source === 'file' || this.source === 'synth')) {
      void this.attachLiveBpm();
    }
  }

  public trackDuration() {
    const duration = this.activeFile?.element.duration;
    return duration !== undefined && Number.isFinite(duration) ? duration : 0;
  }

  public seekTrack(seconds: number) {
    if (this.activeFile && Number.isFinite(seconds)) {
      this.activeFile.element.currentTime = Math.max(0, Math.min(seconds, this.trackDuration()));
      this.ms.musicClockRevision++;
      this.ms.lastGridBeatIndex = null;
    }
  }

  public timelineMusic(): MusicRef {
    if (this.source === 'file' && this.activeFile) {
      return { kind: 'file', name: this.activeFile.file.name, playing: this.playing,
        offsetSeconds: this.activeFile.element.currentTime };
    }
    if (this.source === 'synth') return { kind: 'demo', name: this.trackName, playing: this.playing, demoStep: this.currentDemoStep() };
    if (this.source === 'mic') {
      return { kind: 'live', name: this.liveInput === 'system' ? 'Computer audio' : 'Mic input', playing: this.playing };
    }
    return { kind: 'none', name: '', playing: false };
  }

  public matchesLiveInput(ref: MusicRef) {
    const input = ref.name.startsWith('Computer audio') ? 'system' : 'mic';
    return this.source === 'mic' && this.playing && this.liveInput === input;
  }

  public async restoreTimelineMusic(
    ref: MusicRef,
    file: File | undefined,
    bpm: number,
    lateMs: number,
    demoTrack?: DemoTrackMap,
    signal?: AbortSignal,
  ) {
    if (signal?.aborted) throw new DOMException('Source changed', 'AbortError');
    this.setBpm(bpm);
    const late = Number.isFinite(lateMs) ? Math.max(0, lateMs) / 1000 : 0;
    if (ref.kind === 'live' || ref.kind === 'none') {
      if (ref.kind === 'live' && ref.playing && this.matchesLiveInput(ref)) this.cancelPendingSource();
      else this.stopAll();
      return;
    }
    if (ref.kind === 'demo') {
      const step = Math.min(DEMO_TOTAL_STEPS, (ref.demoStep ?? 0) + (ref.playing ? late * this.bpm / 15 : 0));
      if (this.source === 'synth' && this.playing === ref.playing && Math.abs(this.currentDemoStep() - step) < 0.15) {
        this.cancelPendingSource();
        return;
      }
      this.restoreDemo(step, this.bpm, ref.playing);
      return;
    }
    const active = this.activeFile;
    const selected = file ?? (active?.file.name === ref.name ? active.file : undefined);
    if (!selected) {
      this.stopAll();
      throw new Error(`Relink “${ref.name}” to play the recorded music.`);
    }
    const started = performance.now();
    const position = () => (ref.offsetSeconds ?? 0) + (ref.playing ? late + (performance.now() - started) / 1000 : 0);
    if (active?.file !== selected || (this.songMapDetected ? undefined : active?.demoTrack) !== demoTrack) {
      this.stopAll();
      return this.openAudioFile(selected, ref.playing, position, { demoTrack, signal });
    }
    const generation = this.cancelPendingSource();
    this.activeSourceGeneration = generation;
    const element = active.element;
    const targetSec = position();
    const pastNonLoopEnd = !element.loop && Number.isFinite(element.duration) && element.duration > 0 && targetSec >= element.duration;
    seekMediaOffset(element, targetSec);
    this.playing = ref.playing && !pastNonLoopEnd;
    if (!this.playing) element.pause();
    else {
      this.ensureContext();
      if (element.paused) {
        try {
          await element.play();
          if (generation !== this.sourceGeneration || signal?.aborted) throw new DOMException('Source changed', 'AbortError');
          const afterSec = position();
          if (!element.loop && Number.isFinite(element.duration) && element.duration > 0 && afterSec >= element.duration) {
            seekMediaOffset(element, element.duration);
            element.pause();
            this.playing = false;
          } else {
            seekMediaOffset(element, afterSec);
          }
        } catch (error) {
          if (generation !== this.sourceGeneration || signal?.aborted) throw new DOMException('Source changed', 'AbortError');
          this.playing = false;
          throw error;
        }
      }
    }
  }

  /**
   * Correct drift on an actively playing take-owned audio file without disturbing buffering or seeking.
   * Only corrects matching source generation when drift exceeds 80 ms, rate-limited to once per 1000 ms.
   */
  public syncTimelineFile(expectedSeconds: number, expectedFileName?: string): boolean {
    if (this.source !== 'file' || !this.playing || !this.activeFile) return false;
    if (this.activeSourceGeneration === null || this.activeSourceGeneration !== this.sourceGeneration) return false;
    if (expectedFileName && this.activeFile.file.name !== expectedFileName) return false;
    const element = this.activeFile.element;
    if (element.paused || element.seeking || element.ended || element.readyState < 3) return false;
    const now = performance.now();
    if (now - this.lastDriftCorrectMs < 1000) return false;
    const duration = element.duration;
    if (!element.loop && Number.isFinite(duration) && duration > 0 && expectedSeconds >= duration) {
      element.pause();
      if (Math.abs(element.currentTime - duration) > 0.015) element.currentTime = duration;
      this.playing = false;
      this.lastDriftCorrectMs = now;
      this.ms.musicClockRevision++;
      return true;
    }
    const drift = mediaDriftSeconds(element.currentTime, expectedSeconds, duration, element.loop);
    if (drift <= 0.08) return false;
    const target = normalizeMediaOffset(expectedSeconds, duration, element.loop);
    element.currentTime = target;
    this.lastDriftCorrectMs = now;
    this.ms.musicClockRevision++;
    return true;
  }

  public togglePlayPause(): boolean {
    if (this.source === 'none') {
      this.startDemoSynth(this.bpm);
      return true;
    }
    if (this.source === 'synth') {
      if (this.playing) {
        this.heldStep = this.currentDemoStep();
        this.playing = false;
        this.ms.beatPulse = 0;
        this.stopPump();
        // Suspending keeps sustained chords, delay tails and pre-scheduled attacks in place.
        const suspended = this.ctx!.suspend().catch(() => {});
        this.pendingSuspend = suspended;
        void suspended.then(() => {
          if (this.pendingSuspend === suspended) this.pendingSuspend = null;
        });
      } else if (this.heldStep >= DEMO_TOTAL_STEPS) {
        this.startDemoSynth(this.bpm);
      } else if (!this.score) {
        this.restoreDemo(this.heldStep, this.bpm, true);
      } else {
        this.playing = true;
        this.ensureContext();
        this.startPump();
      }
      return this.playing;
    }
    if (this.source === 'file' && this.activeFile) {
      const { element, demoTrack } = this.activeFile;
      if (this.playing) {
        element.pause();
        this.playing = false;
      } else {
        if (element.ended || (demoTrack && !this.songMapDetected && demoTrackStepAtMs(demoTrack, element.currentTime * 1000) >= demoTrack.timeline.totalSteps)) {
          element.currentTime = 0;
          this.ms.lastGridBeatIndex = null;
        }
        this.ensureContext();
        this.playing = true;
        void element.play().catch(() => {
          if (this.activeFile?.element === element && element.paused) this.playing = false;
        });
      }
      return this.playing;
    }
    if (this.source === 'mic') {
      this.stopAll();
      return false;
    }
    return this.playing;
  }

  /**
   * Pause active playback in place without unloading the loaded audio file or synth score
   * (used by Chase TC stationary-timecode hold so media can resume cleanly when TC advances).
   */
  public pausePlayback(): void {
    this.cancelPendingSource();
    if (this.source === 'synth' && this.playing) {
      this.heldStep = this.currentDemoStep();
      this.playing = false;
      this.ms.beatPulse = 0;
      this.stopPump();
      const suspended = this.ctx?.suspend().catch(() => {}) ?? null;
      if (suspended) {
        this.pendingSuspend = suspended;
        void suspended.then(() => {
          if (this.pendingSuspend === suspended) this.pendingSuspend = null;
        });
      }
      return;
    }
    if (this.source === 'file' && this.activeFile) {
      this.activeFile.element.pause();
      this.playing = false;
      this.ms.beatPulse = 0;
    }
  }

  public async startMicInput(): Promise<number> {
    const generation = this.cancelPendingSource();
    const ctx = this.ensureContext(this.source !== 'synth' || this.playing);
    let stream: MediaStream | undefined;
    let node: MediaStreamAudioSourceNode | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...RAW_AUDIO } });
      if (generation !== this.sourceGeneration) throw new DOMException('Source changed', 'AbortError');
      if (!stream.getAudioTracks().some(track => track.readyState === 'live')) {
        throw new DOMException('Microphone disconnected', 'NotReadableError');
      }
      node = ctx.createMediaStreamSource(stream);
      node.connect(this.analyser!);
    } catch (error) {
      node?.disconnect();
      stream?.getTracks().forEach(track => track.stop());
      if (generation !== this.sourceGeneration) throw new DOMException('Source changed', 'AbortError');
      throw error;
    }
    return this.adoptLiveInput(generation, stream, node, 'mic', 'Live Mic / Line-In');
  }

  /**
   * Listen to what this computer is playing, so the lights can follow any music source: another app,
   * a browser tab, a DJ deck. A loopback recording device (Stereo Mix, BlackHole, a PulseAudio monitor)
   * is used when available. Desktop can request microphone access to find it. The browser's share
   * dialog supplies the sound when a loopback device cannot be used. Only the sound is kept: the picture that comes with a share is given up
   * at once, nothing is recorded, and the sound goes to the analyser alone, never back out to the speakers.
   */
  public async startSystemAudio(options: { picker?: boolean } = {}): Promise<number> {
    const shareDirectly = this.shareOnNextClick && options.picker !== false;
    const generation = this.cancelPendingSource();
    const ctx = this.ensureContext(this.source !== 'synth' || this.playing);
    let stream: MediaStream | undefined;
    let node: MediaStreamAudioSourceNode | undefined;
    let name = 'Computer audio';
    try {
      const media = navigator.mediaDevices;
      const canShare = options.picker !== false && typeof media?.getDisplayMedia === 'function';
      const hasShareActivation = () => navigator.userActivation?.isActive !== false;
      const checkCurrent = () => {
        if (generation !== this.sourceGeneration) throw new DOMException('Source changed', 'AbortError');
      };
      const inputs = shareDirectly ? [] : await listAudioInputs(media);
      checkCurrent();
      let loopback = inputs.find(device => LOOPBACK_NAME.test(device.label));
      if (!loopback && options.picker === false && media?.getUserMedia &&
          !this.requestedLoopbackPermission && inputs.length > 0 && !inputs.some(device => device.label)) {
        // Electron can report permission before the OS has granted microphone access.
        let probe: MediaStream;
        try {
          probe = await media.getUserMedia({ audio: true });
        } catch (error) {
          const name = (error as DOMException | null)?.name;
          if (name === 'NotAllowedError' || name === 'SecurityError') throw error;
          throw new DOMException('The default microphone could not be opened', 'RecordingDeviceProbeError');
        }
        try {
          checkCurrent();
          this.loopbackPermissionProbe = probe;
          loopback = (await listAudioInputs(media)).find(device => LOOPBACK_NAME.test(device.label));
        } finally {
          probe.getTracks().forEach(track => track.stop());
          if (this.loopbackPermissionProbe === probe) this.loopbackPermissionProbe = null;
        }
        checkCurrent();
        this.requestedLoopbackPermission = true;
      }
      if (loopback) {
        try {
          stream = await media.getUserMedia({ audio: { ...RAW_AUDIO, deviceId: { exact: loopback.deviceId } } });
          checkCurrent();
          if (!stream.getAudioTracks().some(track => track.readyState === 'live')) {
            throw new DOMException('The loopback device has no audio', 'NotFoundError');
          }
          name = 'Computer audio · ' + loopback.label;
        } catch (error) {
          if (!canShare) throw error;
          stream?.getTracks().forEach(track => track.stop());
          stream = undefined;
          checkCurrent();
        }
      }
      if (!stream) {
        if (!canShare) throw new DOMException('Computer audio capture is not available here', 'NotSupportedError');
        // A slow device open can outlast the browser's transient activation.
        if (!hasShareActivation()) {
          this.shareOnNextClick = true;
          throw new DOMException('Screen sharing needs a fresh click', 'ShareNeedsClick');
        }
        try {
          stream = await media.getDisplayMedia(SHARE_SOUND);
        } catch (error) {
          checkCurrent();
          if ((error as DOMException | null)?.name !== 'InvalidStateError' ||
              hasShareActivation()) throw error;
          this.shareOnNextClick = true;
          throw new DOMException('Screen sharing needs a fresh click', 'ShareNeedsClick');
        }
        for (const track of stream.getVideoTracks()) track.stop();
      }
      if (generation !== this.sourceGeneration) throw new DOMException('Source changed', 'AbortError');
      if (!stream.getAudioTracks().some(track => track.readyState === 'live')) {
        throw new DOMException('No audio was shared', 'NotFoundError');
      }
      node = ctx.createMediaStreamSource(stream);
      node.connect(this.analyser!);
    } catch (error) {
      node?.disconnect();
      stream?.getTracks().forEach(track => track.stop());
      if (generation !== this.sourceGeneration) throw new DOMException('Source changed', 'AbortError');
      throw error;
    }
    return this.adoptLiveInput(generation, stream, node, 'system', name);
  }

  /** Make a live stream the source. It feeds the analyser only, so a live input is never played back. */
  private adoptLiveInput(generation: number, stream: MediaStream, node: MediaStreamAudioSourceNode,
    input: 'mic' | 'system', name: string) {
    this.releaseActiveSource(false);
    this.activeSourceGeneration = generation;
    this.micStream = stream;
    this.micSrc = node;
    for (const track of stream.getAudioTracks()) {
      // Unplugged, or sharing stopped from the browser's own bar.
      track.addEventListener('ended', () => {
        if (stream === this.micStream) this.releaseActiveSource();
      }, { once: true });
    }
    this.source = 'mic';
    this.liveInput = input;
    this.trackName = name;
    this.playing = true;
    this.ms.liveTempoAnchorSec = this.ensureContext().currentTime;
    this.ms.liveTempoAligned = false;
    this.ms.livePhaseCorrection = 0;
    this.ms.livePhaseTime = this.ms.liveTempoAnchorSec;
    this.onLiveInputChange?.({ source: this.source, playing: this.playing, trackName: name, liveInput: input });
    if (this.liveBpmEnabled) void this.attachLiveBpm();
    return generation;
  }

  public getStatus() {
    const activeTrack = this.source === 'file' && !this.songMapDetected ? this.activeFile?.demoTrack : undefined;
    const demoTrackFinished = !!activeTrack && !this.playing && !!this.activeFile && (
      this.activeFile.element.ended ||
      demoTrackStepAtMs(activeTrack, this.activeFile.element.currentTime * 1000) >= activeTrack.timeline.totalSteps
    );
    return {
      demoFinished: this.source === 'synth' && !this.playing && this.heldStep >= DEMO_TOTAL_STEPS,
      demoTrackActive: !!activeTrack,
      demoTrackFinished,
      playing: this.playing,
      source: this.source,
      liveInput: this.source === 'mic' ? this.liveInput : null,
      trackName: this.trackName,
      volume: this.volume,
    };
  }

  /** DL12: Expose running program-audio master gain (never mic/system) for lazy capture tap. */
  public getProgramAudioTap(): { readonly ctx: AudioContext; readonly gain: GainNode } | null {
    return this.source !== 'mic' && this.ctx && this.masterGain && this.ctx.state === 'running'
      ? { ctx: this.ctx, gain: this.masterGain }
      : null;
  }

  /** Wave E4b (`EL10`): Expose active program audio metadata & file handle for deterministic offline export (0 B XR). */
  public getOfflineAudioInfo(): {
    readonly source: 'none' | 'synth' | 'file' | 'mic';
    readonly liveInput: 'mic' | 'system' | null;
    readonly trackName: string;
    readonly bpm: number;
    readonly volume: number;
    readonly sampleRate: number;
    readonly file: File | null;
    readonly ltcGraph: {
      readonly ctx: AudioContext;
      readonly node: AudioNode;
      readonly masterGain: AudioNode;
      readonly file: File;
      readonly durationSec?: number;
      readonly setRoute: (fn: ((ctx: AudioContext, node: MediaElementAudioSourceNode, master: GainNode, file: File, durationSec?: number) => void) | null) => void;
    } | null;
    readonly durationSec: number | undefined;
    readonly beatGrid: BeatGrid | null;
    readonly demoTrackMap: DemoTrackMap | null;
  } {
    const f = this.source === 'file' ? this.activeFile : null;
    const c = this.ctx;
    const m = this.masterGain;
    const raw = f?.element.duration;
    const d = raw && raw > 0 && Number.isFinite(raw) ? raw : undefined;
    return {
      source: this.source,
      liveInput: this.source === 'mic' ? this.liveInput : null,
      trackName: this.trackName,
      bpm: this.bpm,
      volume: this.volume,
      sampleRate: this.getSampleRate(),
      file: f?.file ?? null,
      ltcGraph: f && c && m
        ? { ctx: c, node: f.node, masterGain: m, file: f.file, durationSec: raw, setRoute: (fn) => { this.fileRoute = fn; } }
        : null,
      durationSec: d,
      beatGrid: f ? this.beatGrid : null,
      demoTrackMap: f?.demoTrack ?? null,
    };
  }

  public dispose() {
    this.liveBpmEnabled = false;
    this.detachLiveBpm();
    this.stopAll();
    this.fileRoute = null;
    this.masterGain?.disconnect();
    this.masterGain = null;
    this.analyser?.disconnect();
    this.analyser = null;
    if (this.ctx) {
      this.ctx.close();
      this.ctx = null;
    }
  }
}
