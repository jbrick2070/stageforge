import { DemoScore } from '../audio/demoScore';
import { DEFAULT_DEMO_TIMELINE, getDemoPosition, type DemoPosition } from '../data/demoShow';
import {
  demoTrackMsForStep,
  fetchDemoTrackAudio,
  getDemoTrackPosition,
  probeDemoTrack,
  type DemoTrackMap,
} from '../data/demoTrack';
import type { AudioMetrics } from '../types/show';

export const XR_ORIENTATION_FADE_S = 1.5;
const GAIN_RAMP_S = 0.25;
const FILE_SECTION_SEEK_OFFSET_MS = 5;
const FALLBACK_BPM = 122;
const SCHEDULE_AHEAD_S = 0.15;
const SCHEDULE_INTERVAL_MS = 25;

export type XrShowAudioState = 'ready' | 'orienting' | 'playing' | 'paused' | 'retry-needed' | 'ended';

export interface PreparedTrack {
  readonly map: DemoTrackMap;
  readonly file: Blob;
}

/**
 * Optional processing extension inserted strictly between `analyser` and the existing master `gain`
 * node so orientation fade, mute, retry silence, and intermission gain own every dry/wet/crowd route.
 */
export interface XrAudioOutputExtension {
  readonly input: AudioNode;
  readonly output: AudioNode;
  disconnect(): void;
}

export async function prepareXrShowAudio(baseUrl: string, baseHref: string, signal?: AbortSignal): Promise<XrShowAudio> {
  const track = await probeDemoTrack(baseUrl, baseHref, signal);
  const file = track && await fetchDemoTrackAudio(track, signal).catch(() => null);
  signal?.throwIfAborted();
  return new XrShowAudio(track && file ? { map: track.map, file } : null);
}

/** Owns one gesture-unlocked graph and one reusable media element for the lifetime of the show entry. */
export class XrShowAudio {
  private readonly ctx: AudioContext;
  private readonly gain: GainNode;
  private readonly analyser: AnalyserNode;
  private outputExtension: XrAudioOutputExtension | null = null;
  private pendingExtension: XrAudioOutputExtension | null | undefined = undefined;
  private pendingExtensionTimer: ReturnType<typeof setTimeout> | null = null;
  private gainTarget = 0;
  private gainRampEndTime = 0;
  private media: HTMLAudioElement | null;
  private mediaNode: MediaElementAudioSourceNode | null;
  private mediaUrl: string | null;
  private map: DemoTrackMap | null;
  private timeline;
  private bpm: number;
  private stepSeconds: number;
  private readonly frequency = new Uint8Array(256);
  private readonly metrics: AudioMetrics;
  private readonly clock: NonNullable<AudioMetrics['musicClock']>;
  private attached = false;
  private orientationElapsed = 0;
  private wantsPlayback = false;
  private retryNeeded = false;
  private resuming = false;
  private attempt = 0;
  private disposed = false;
  private isMuted = false;
  private lastBeat = -1;
  private score: DemoScore | null = null;
  private scoreTimer: ReturnType<typeof setInterval> | null = null;
  private scoreStart = 0;
  private scoreOffset = 0;
  private nextSynthStep = 0;
  private heldSeconds = 0;
  private onTrackEnded: (() => void) | null = null;
  private readonly handleMediaEnded = () => {
    if (this.disposed || !this.attached || this.source !== 'file') return;
    this.position = this.readPosition(this.playbackSeconds);
    if (this.wantsPlayback) this.pause();
    this.onTrackEnded?.();
  };

  source: 'file' | 'synth';
  trackBytes: number;
  position: DemoPosition;

  constructor(track: PreparedTrack | null) {
    this.map = track?.map ?? null;
    this.timeline = this.map?.timeline ?? DEFAULT_DEMO_TIMELINE;
    this.source = track ? 'file' : 'synth';
    this.trackBytes = track?.file.size ?? 0;
    this.bpm = this.map?.bpm ?? FALLBACK_BPM;
    this.stepSeconds = 15 / this.bpm;
    this.position = this.readPosition(0);
    this.clock = { beat: 0, bpm: this.bpm, revision: 0 };
    this.metrics = {
      source: this.source,
      trackName: this.map?.title ?? 'StageForge synth score',
      demoTrackTitle: this.map?.title,
      energy: 0, bass: 0, mid: 0, high: 0,
      playing: false, beat: false, beatPulse: 0, drop: false, gridDrivenBeat: true,
      spectrum: new Float32Array(32),
      musicClock: this.clock,
      demo: this.position,
    };
    this.ctx = new AudioContext();
    this.gain = this.ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(this.ctx.destination);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = this.frequency.length * 2;
    this.analyser.smoothingTimeConstant = 0.78;
    this.analyser.connect(this.gain);
    this.media = track ? new Audio() : null;
    this.mediaNode = this.media ? this.ctx.createMediaElementSource(this.media) : null;
    this.mediaNode?.connect(this.analyser);
    this.mediaUrl = track ? URL.createObjectURL(track.file) : null;
    if (this.media && this.mediaUrl) {
      this.media.addEventListener?.('ended', this.handleMediaEnded);
      this.media.preload = 'auto';
      this.media.src = this.mediaUrl;
    }
  }

  setOnTrackEnded(cb: (() => void) | null): void {
    this.onTrackEnded = cb;
  }

  getAudioContext(): AudioContext {
    return this.ctx;
  }

  hasOutputExtension(): boolean {
    return this.outputExtension !== null;
  }

  private cancelPendingExtension(keepExtension?: XrAudioOutputExtension | null): void {
    if (this.pendingExtensionTimer !== null) {
      clearTimeout(this.pendingExtensionTimer);
      this.pendingExtensionTimer = null;
    }
    const pending = this.pendingExtension;
    this.pendingExtension = undefined;
    if (pending && pending !== keepExtension && pending !== this.outputExtension) {
      try {
        pending.disconnect();
      } catch {
        // Ignore teardown errors on superseded pending extension.
      }
    }
  }

  private flushPendingExtension(): void {
    if (this.pendingExtensionTimer === null) return;
    clearTimeout(this.pendingExtensionTimer);
    this.pendingExtensionTimer = null;
    const pending = this.pendingExtension;
    this.pendingExtension = undefined;
    if (pending !== undefined && !this.disposed) {
      try {
        this.commitOutputExtension(pending);
      } catch {
        // commitOutputExtension already restores the direct analyser -> gain path on error.
      }
    }
  }

  private commitOutputExtension(extension: XrAudioOutputExtension | null): void {
    if (extension === this.outputExtension) return;
    const prev = this.outputExtension;
    this.outputExtension = null;
    try {
      this.analyser.disconnect();
    } catch {
      // Ignore disconnect errors on mock or already-detached nodes.
    }
    if (prev) {
      try {
        prev.disconnect();
      } catch {
        // Best-effort teardown of outgoing extension.
      }
    }
    if (!extension) {
      this.analyser.connect(this.gain);
      return;
    }
    try {
      this.analyser.connect(extension.input);
      extension.output.connect(this.gain);
      this.outputExtension = extension;
    } catch (error) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore cleanup errors.
      }
      try {
        extension.disconnect();
      } catch {
        // Ignore cleanup errors.
      }
      this.analyser.connect(this.gain);
      throw error;
    }
  }

  /**
   * Insert or remove an output processing extension strictly before the existing master `GainNode`.
   * Default routing (`analyser -> gain -> destination`) is untouched until an extension is attached;
   * passing `null` disconnects the extension and restores the single direct `analyser -> gain` edge.
   * When audio is running at steady-state outside an in-flight gain ramp, dips gain to 0 over 10 ms,
   * defers rewiring until silence (~12 ms), and ramps cleanly back up to `gainTarget`.
   */
  attachOutputExtension(extension: XrAudioOutputExtension | null): void {
    if (this.disposed) {
      extension?.disconnect();
      return;
    }
    if (this.pendingExtensionTimer === null && extension === this.outputExtension) return;
    const hadPending = this.pendingExtensionTimer !== null;
    this.cancelPendingExtension(extension);
    if (hadPending && extension === this.outputExtension) {
      if (!this.isMuted && this.gainTarget > 0) this.setGain(this.gainTarget, 0.012);
      return;
    }

    const gainParam = this.gain.gain;
    const now = this.ctx.currentTime;
    const rampInFlight = now < this.gainRampEndTime - 1e-4;
    const shouldDipAndDefer =
      !rampInFlight &&
      this.ctx.state === 'running' &&
      !this.isMuted &&
      this.gainTarget > 1e-4 &&
      typeof gainParam.setValueAtTime === 'function' &&
      typeof gainParam.linearRampToValueAtTime === 'function';

    if (!shouldDipAndDefer) {
      this.commitOutputExtension(extension);
      return;
    }

    const dipSeconds = 0.01;
    gainParam.cancelScheduledValues?.(now);
    gainParam.setValueAtTime(this.gainTarget, now);
    gainParam.linearRampToValueAtTime(0, now + dipSeconds);
    this.pendingExtension = extension;
    this.pendingExtensionTimer = setTimeout(() => {
      this.pendingExtensionTimer = null;
      const targetExt = this.pendingExtension;
      this.pendingExtension = undefined;
      if (this.disposed || targetExt === undefined) {
        if (targetExt && targetExt !== this.outputExtension) {
          try { targetExt.disconnect(); } catch { /* ignore */ }
        }
        return;
      }
      try {
        this.commitOutputExtension(targetExt);
      } finally {
        if (!this.disposed && !this.isMuted && this.gainTarget > 0) {
          const t = this.ctx.currentTime;
          const gp = this.gain.gain;
          gp.cancelScheduledValues?.(t);
          gp.setValueAtTime(0, t);
          gp.linearRampToValueAtTime(this.gainTarget, t + 0.012);
          this.gainRampEndTime = t + 0.012;
        }
      }
    }, 12);
  }

  get audioRetryNeeded(): boolean { return this.retryNeeded; }
  get muted(): boolean { return this.isMuted; }
  get orientationFadeProgress(): number { return this.orientationElapsed / XR_ORIENTATION_FADE_S; }
  get orientationFadeComplete(): boolean { return this.orientationElapsed >= XR_ORIENTATION_FADE_S; }
  get playbackSeconds(): number {
    if (!this.orientationFadeComplete) return 0;
    if (this.source === 'file' && this.media) return this.media.currentTime;
    if (!this.score) return this.heldSeconds;
    return Math.min(this.timeline.totalSteps * this.stepSeconds,
      this.scoreOffset + Math.max(0, this.outputTime() - this.scoreStart));
  }
  get state(): XrShowAudioState {
    if (this.retryNeeded) return 'retry-needed';
    if (!this.attached) return 'ready';
    if (!this.orientationFadeComplete) return 'orienting';
    if (this.position.finished) return 'ended';
    return this.wantsPlayback ? 'playing' : 'paused';
  }

  /** Call directly in the activation handler, before requesting WebXR or fullscreen. */
  unlock(): void {
    if (this.disposed || this.attached) return;
    this.requestPlayback();
  }

  attach(): void {
    if (this.disposed || this.attached) return;
    this.attached = true;
    this.checkInterruption();
  }

  private requestPlayback(): void {
    this.wantsPlayback = true;
    this.retryNeeded = false;
    this.resuming = true;
    const attempt = ++this.attempt;
    let activationFailed = false;
    const failed = () => {
      if (attempt !== this.attempt) return;
      activationFailed = true;
      this.retryNeeded = true;
      this.setGain(0);
    };
    const recoverPendingActivation = () => {
      const fileMedia = this.source === 'file' ? this.media : null;
      if (attempt !== this.attempt || activationFailed || !this.retryNeeded ||
          fileMedia?.paused || fileMedia?.error || this.ctx.state !== 'running') return;
      this.retryNeeded = false;
      if (this.orientationFadeComplete) {
        this.startSynth();
        if (!this.isMuted) this.setGain(1, GAIN_RAMP_S);
      }
    };
    const resumed = () => {
      if (attempt === this.attempt) this.resuming = false;
    };
    try {
      // Keep both browser activation calls on this stack. The element stays unmuted on iOS.
      const resume = this.ctx.resume();
      void resume.then(() => { resumed(); recoverPendingActivation(); }, () => { resumed(); failed(); });
    } catch {
      resumed();
      failed();
    }
    this.setGain(0);
    try {
      void (this.source === 'file' ? this.media : null)?.play().then(() => {
        // A late result from an earlier entry or prior act must never interfere with newer playback.
        if (!this.wantsPlayback) this.media?.pause();
        if (attempt !== this.attempt) return;
        recoverPendingActivation();
      }, failed);
    } catch {
      failed();
    }
    if (this.orientationFadeComplete && !this.retryNeeded) {
      this.startSynth();
      if (!this.isMuted) this.setGain(1, GAIN_RAMP_S);
    }
  }

  private setGain(value: number, rampSeconds = 0): void {
    this.flushPendingExtension();
    const now = this.ctx.currentTime;
    this.gainTarget = value;
    this.gainRampEndTime = now + Math.max(0, rampSeconds);
    this.gain.gain.cancelScheduledValues(now);
    if (rampSeconds > 0) {
      this.gain.gain.setValueAtTime(this.gain.gain.value, now);
      this.gain.gain.linearRampToValueAtTime(value, now + rampSeconds);
    } else {
      this.gain.gain.setValueAtTime(value, now);
    }
  }

  private checkInterruption(): void {
    const fileMedia = this.source === 'file' ? this.media : null;
    if (!this.wantsPlayback || this.retryNeeded || fileMedia?.ended) return;
    const contextBlocked = this.ctx.state !== 'running' && (!this.resuming || this.orientationFadeComplete);
    if (fileMedia?.paused || fileMedia?.error || contextBlocked) {
      this.retryNeeded = true;
      this.setGain(0);
    }
  }

  private finishOrientation(): void {
    this.checkInterruption();
    this.seek(0);
    if (!this.wantsPlayback || this.retryNeeded) return;
    this.startSynth();
    if (!this.isMuted) this.setGain(1, GAIN_RAMP_S);
  }

  retry(): void {
    if (!this.attached || !this.retryNeeded) return;
    this.requestPlayback();
  }

  togglePlayback(): void {
    if (!this.attached) return;
    if (this.retryNeeded) {
      this.retry();
    } else if (this.wantsPlayback) {
      this.pause();
    } else {
      if (this.position.finished) this.seek(0);
      this.requestPlayback();
    }
  }

  toggleMute(): void {
    this.isMuted = !this.isMuted;
    if (this.orientationFadeComplete && this.wantsPlayback && !this.retryNeeded) {
      this.setGain(this.isMuted ? 0 : 1, 0.04);
    }
  }

  nextSection(): void {
    const index = this.position.sectionIndex + 1;
    if (index < this.timeline.sections.length) this.jumpToSection(index);
  }

  jumpToSection(index: number): void {
    if (!this.orientationFadeComplete || !Number.isInteger(index)) return;
    const section = this.timeline.sections[index];
    if (!section) return;
    // Seek slightly past the boundary so media timestamp rounding cannot leave a paused show in the prior section.
    const seconds = this.map
      ? (demoTrackMsForStep(this.map, section.startStep) + FILE_SECTION_SEEK_OFFSET_MS) / 1000
      : section.startStep * this.stepSeconds;
    this.seek(seconds);
    if (this.wantsPlayback && !this.retryNeeded) this.startSynth();
  }

  restart(): void {
    if (!this.orientationFadeComplete) return;
    this.seek(0);
    this.requestPlayback();
  }

  /** Pause cleanly during a multi-act blackout intermission without resetting orientation or audio unlock. */
  pauseForIntermission(): void {
    if (this.disposed) return;
    this.pause();
  }

  /** Swap the loaded track on the single gesture-unlocked media element + AudioContext (multi-act concerts). */
  loadPreparedTrack(track: PreparedTrack | null, autoplay = false): void {
    if (this.disposed) return;
    this.pause();
    this.retryNeeded = false;

    const oldUrl = this.mediaUrl;
    this.mediaUrl = null;
    if (this.media) {
      this.media.removeAttribute('src');
      this.media.load();
    }
    if (oldUrl) URL.revokeObjectURL(oldUrl);

    this.map = track?.map ?? null;
    this.timeline = this.map?.timeline ?? DEFAULT_DEMO_TIMELINE;
    this.source = track ? 'file' : 'synth';
    this.trackBytes = track?.file.size ?? 0;
    this.bpm = this.map?.bpm ?? FALLBACK_BPM;
    this.stepSeconds = 15 / this.bpm;
    this.clock.bpm = this.bpm;
    this.metrics.source = this.source;
    this.metrics.trackName = this.map?.title ?? 'StageForge synth score';
    this.metrics.demoTrackTitle = this.map?.title;

    if (track) {
      if (!this.media) {
        this.media = new Audio();
        this.media.addEventListener?.('ended', this.handleMediaEnded);
        this.mediaNode = this.ctx.createMediaElementSource(this.media);
        this.mediaNode.connect(this.analyser);
      }
      this.mediaUrl = URL.createObjectURL(track.file);
      this.media.preload = 'auto';
      this.media.src = this.mediaUrl;
      if (this.media.readyState > 0) this.media.currentTime = 0;
    }

    this.heldSeconds = 0;
    this.lastBeat = -1;
    this.metrics.beatPulse = 0;
    this.clock.revision++;
    this.position = this.readPosition(0);

    if (autoplay && this.attached) {
      this.requestPlayback();
    }
  }

  /** Seek playback position in seconds (used by automated concert verification). */
  seekToSeconds(seconds: number): void {
    if (!this.orientationFadeComplete || !Number.isFinite(seconds) || seconds < 0) return;
    const maxSeconds = this.timeline.totalSteps * this.stepSeconds + (this.map?.firstDownbeatMs ?? 0) / 1000;
    this.seek(Math.min(maxSeconds, seconds));
    if (this.wantsPlayback && !this.retryNeeded) this.startSynth();
  }

  private seek(seconds: number): void {
    this.stopSynth();
    if (this.source === 'file' && this.media) this.media.currentTime = seconds;
    this.heldSeconds = seconds;
    this.lastBeat = -1;
    this.metrics.beatPulse = 0;
    this.clock.revision++;
    this.position = this.readPosition(seconds);
  }

  private pause(): void {
    this.heldSeconds = this.playbackSeconds;
    this.wantsPlayback = false;
    this.resuming = false;
    this.attempt++;
    this.media?.pause();
    this.stopSynth();
    this.setGain(0);
  }

  reset(): void {
    if (this.disposed) return;
    this.pause();
    this.attached = false;
    this.orientationElapsed = 0;
    this.retryNeeded = false;
    this.isMuted = false;
    this.seek(0);
  }

  private startSynth(): void {
    if (this.source !== 'synth' || this.score) return;
    this.score = new DemoScore(this.ctx, this.analyser);
    this.scoreOffset = this.heldSeconds;
    this.scoreStart = this.ctx.currentTime + 0.04;
    this.nextSynthStep = Math.ceil(this.scoreOffset / this.stepSeconds - 1e-8);
    this.scoreTimer = setInterval(() => this.scheduleSynth(), SCHEDULE_INTERVAL_MS);
    this.scheduleSynth();
  }

  private scheduleSynth(): void {
    if (!this.score) return;
    const now = this.ctx.currentTime;
    // Skip notes missed during a long main-thread stall instead of playing them all at once.
    this.nextSynthStep = Math.max(this.nextSynthStep, Math.ceil((now - this.scoreStart + this.scoreOffset) / this.stepSeconds));
    while (this.nextSynthStep < this.timeline.totalSteps) {
      const start = this.scoreStart + this.nextSynthStep * this.stepSeconds - this.scoreOffset;
      if (start > now + SCHEDULE_AHEAD_S) break;
      this.score.schedule(this.nextSynthStep++, start, this.stepSeconds);
    }
  }

  private stopSynth(): void {
    if (this.scoreTimer !== null) clearInterval(this.scoreTimer);
    this.scoreTimer = null;
    this.score?.dispose();
    this.score = null;
  }

  private outputTime(): number {
    const stamp = this.ctx.getOutputTimestamp?.().contextTime;
    return stamp && stamp > 0 ? stamp : this.ctx.currentTime;
  }

  private readPosition(seconds: number): DemoPosition {
    if (this.map) return getDemoTrackPosition(this.map, seconds * 1000, this.media?.ended);
    const steps = seconds / this.stepSeconds;
    // Normalize sub-sample roundoff when converting an exact synth section seek back to steps.
    return getDemoPosition(steps + steps * Number.EPSILON, this.timeline);
  }

  tick(dt: number): void {
    if (!this.attached || this.disposed) return;
    this.checkInterruption();
    if (!this.orientationFadeComplete) {
      this.orientationElapsed = Math.min(XR_ORIENTATION_FADE_S, this.orientationElapsed + Math.max(0, dt));
      if (this.orientationFadeComplete) this.finishOrientation();
      return;
    }
    this.position = this.readPosition(this.playbackSeconds);
    if (this.position.finished && this.wantsPlayback) this.pause();
  }

  getMetrics(dt: number): AudioMetrics {
    this.tick(dt);
    const metrics = this.metrics;
    const playing = this.orientationFadeComplete && this.wantsPlayback && !this.retryNeeded;
    metrics.demo = this.position;
    metrics.playing = playing;
    metrics.beat = false;
    metrics.drop = false;
    this.clock.beat = this.position.step / 4;
    if (!playing) {
      metrics.bass = metrics.mid = metrics.high = metrics.energy = metrics.beatPulse = 0;
      metrics.spectrum.fill(0);
      return metrics;
    }
    this.analyser.getByteFrequencyData(this.frequency);
    metrics.bass = averageBand(this.frequency, 0, 9);
    metrics.mid = averageBand(this.frequency, 9, 48);
    metrics.high = averageBand(this.frequency, 48, 150);
    metrics.energy = metrics.bass * 0.5 + metrics.mid * 0.35 + metrics.high * 0.15;
    for (let band = 0; band < metrics.spectrum.length; band++) {
      metrics.spectrum[band] = averageBand(this.frequency, band * 4, (band + 1) * 4);
    }
    const beat = Math.floor(this.clock.beat);
    metrics.beat = !this.position.beforeDownbeat && beat !== this.lastBeat;
    if (!this.position.beforeDownbeat) this.lastBeat = beat;
    metrics.beatPulse = metrics.beat ? Math.min(1, 0.24 + metrics.bass * 0.7) : Math.max(0, metrics.beatPulse - dt * 3.8);
    metrics.drop = (this.position.sectionId === 'drop' || this.position.sectionId === 'finale') && this.position.stepInSection < 4;
    return metrics;
  }

  dispose(): void {
    if (this.disposed) return;
    this.reset();
    this.disposed = true;
    this.onTrackEnded = null;
    this.media?.removeEventListener?.('ended', this.handleMediaEnded);
    this.mediaNode?.disconnect();
    if (this.media && this.mediaUrl) {
      this.media.removeAttribute('src');
      this.media.load();
      URL.revokeObjectURL(this.mediaUrl);
    }
    this.cancelPendingExtension();
    if (this.outputExtension) {
      try {
        this.outputExtension.disconnect();
      } catch {
        // Ignore teardown errors on close.
      }
      this.outputExtension = null;
    }
    this.analyser.disconnect();
    this.gain.disconnect();
    void this.ctx.close().catch(() => {});
  }
}

function averageBand(bins: Uint8Array, start: number, end: number): number {
  let sum = 0;
  for (let index = start; index < end; index++) sum += bins[index];
  return sum / ((end - start) * 255);
}
