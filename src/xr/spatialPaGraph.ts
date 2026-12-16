import type { RigConfig, VenueType } from '../types/show';
import { defaultSpeakerHangs, type SpeakerHang } from '../data/studioGeometryCore';
import { GRID_HEIGHT } from '../data/stageEquipment';
import { mulberry32 } from '../engine/prng';
import type { XrAudioOutputExtension } from './xrShowAudio';

/**
 * Sprint B4 Lazy Bounded Spatial PA Graph (`src/xr/spatialPaGraph.ts`).
 *
 * Locked audio topology (inserted strictly BEFORE `XrShowAudio`'s existing master `GainNode`):
 *   analyser -> explicit stereo upmix -> ChannelSplitter(2)
 *     L -> 2x Butterworth 120 Hz HPF (Q = sqrt(0.5)) -> mono HRTF Panner (left hang)  ┐
 *     R -> 2x Butterworth 120 Hz HPF (Q = sqrt(0.5)) -> mono HRTF Panner (right hang) ├-> spatialMix
 *     (L + R) * 0.5 -> 2x Butterworth 120 Hz LPF (Q = sqrt(0.5)), mono                ┘
 *     shared room send -> single stereo ConvolverNode ────────────────────────────────┘
 *     optional unlocalized stereo crowd bed (<= -14 dB, zero 3rd HRTF) ───────────────┘
 *   spatialMix -> distance high-shelf (30 Hz smoothed) -> DynamicsCompressor (-6 dB, 20:1) -> master GainNode -> destination
 */

export const SPATIAL_PA_CROSSOVER_HZ = 120;
export const SPATIAL_PA_BUTTERWORTH_Q = Math.SQRT1_2; // linear Q = sqrt(0.5)
/** W3C Web Audio `BiquadFilterNode.Q` is expressed in dB for `lowpass`/`highpass`: 20*log10(sqrt(0.5)) = -3.0103 dB. */
export const SPATIAL_PA_BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);
export const SPATIAL_PA_MAX_IR_FRAMES = 76_800;
export const SPATIAL_PA_MAX_IR_BYTES = SPATIAL_PA_MAX_IR_FRAMES * 2 * 4; // 614,400 B
export const SPATIAL_PA_XR_MAX_RT60_S = 1.6;
export const SPATIAL_PA_IR_TAPER_S = 0.02; // final 20 ms taper
export const SPATIAL_PA_EQ_UPDATE_INTERVAL_MS = 1000 / 30; // 30 Hz smoothed updates
export const SPATIAL_PA_CROWD_BED_MAX_GAIN = Math.pow(10, -14 / 20); // <= -14 dB (~0.1995)

export const SPATIAL_PA_PANNER_CONFIG = Object.freeze({
  panningModel: 'HRTF' as PanningModelType,
  distanceModel: 'inverse' as DistanceModelType,
  refDistance: 4,
  maxDistance: 80,
  rolloffFactor: 0.5,
  coneInnerAngle: 360,
  coneOuterAngle: 360,
  coneOuterGain: 1,
});

export const SPATIAL_PA_COMPRESSOR_CONFIG = Object.freeze({
  threshold: -6,
  knee: 0,
  ratio: 20,
  attack: 0.003,
  release: 0.25,
});

export const VENUE_RT60_SECONDS: Readonly<Record<VenueType, number>> = Object.freeze({
  club: 0.8,
  theatre: 1.4,
  warehouse: 1.5,
  arena: 1.6,
  festival: 1.2,
});

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SpatialPaHangPair {
  readonly left: Vec3Like;
  readonly right: Vec3Like;
  readonly center: Vec3Like;
}

export interface DeterministicRoomIrData {
  readonly sampleRate: number;
  readonly frames: number;
  readonly rt60Seconds: number;
  readonly byteLength: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
}

export interface SpatialPaStats {
  readonly venue: VenueType;
  readonly isXr: boolean;
  readonly irFrames: number;
  readonly irBytes: number;
  readonly rt60Seconds: number;
  readonly irGenerationCount: number;
  readonly crowdBedEnabled: boolean;
  readonly crowdBedGain: number;
  readonly listenerUpdates: number;
  readonly eqUpdates: number;
  readonly disposed: boolean;
}

/** Resolve left/right PA hang world coordinates from authored hangs when available, else `defaultSpeakerHangs(rig)`. */
export function resolveSpatialPaHangs(
  rig: RigConfig,
  authoredHangs?: readonly SpeakerHang[],
): SpatialPaHangPair {
  const candidates = authoredHangs && authoredHangs.length >= 2
    ? authoredHangs
    : defaultSpeakerHangs(rig);

  if (candidates.length >= 2) {
    const sorted = [...candidates].sort((a, b) => a.x - b.x);
    const l = sorted[0];
    const r = sorted[sorted.length - 1];
    return {
      left: { x: l.x, y: l.y, z: l.z },
      right: { x: r.x, y: r.y, z: r.z },
      center: { x: (l.x + r.x) * 0.5, y: (l.y + r.y) * 0.5, z: (l.z + r.z) * 0.5 },
    };
  }

  const roofY = GRID_HEIGHT[rig.venue] ?? 12;
  const y = Math.min(roofY - 1.65, 11.65);
  const z = rig.stageDepth / 2 - 0.4;
  const halfX = rig.stageWidth / 2 + 1.35;
  return {
    left: { x: -halfX, y, z },
    right: { x: halfX, y, z },
    center: { x: 0, y, z },
  };
}

/** Resolve bounded RT60 seconds for a venue (strictly <= 1.6 s in XR). */
export function resolveVenueRt60(venue: VenueType, isXr: boolean): number {
  const base = VENUE_RT60_SECONDS[venue] ?? 1.4;
  return isXr ? Math.min(SPATIAL_PA_XR_MAX_RT60_S, base) : Math.min(1.6, base);
}

/**
 * Generate one deterministic seeded stereo Float32 room impulse response:
 * - Frames `N = min(ceil(sampleRate * rt60), 76_800)` -> PCM storage strictly `<= 614,400 B`.
 * - Effective RT60 is bounded to `min(requestedRt60, N / sampleRate)` so sample rates > 48 kHz
 *   still decay smoothly to -60 dB before the buffer ends and report accurate `rt60Seconds`.
 * - Normalized to unit L2 convolution energy (`sqrt(sum(h^2)) <= 1.0`, `peak <= 0.9`) so
 *   `convolver.normalize = false` yields 0 dB unity wet gain before `roomSend` attenuation.
 */
export function generateDeterministicRoomIr(
  sampleRate: number,
  venue: VenueType,
  isXr: boolean,
  seed = 0x50a71a1,
): DeterministicRoomIrData {
  const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48_000;
  const requestedRt60 = resolveVenueRt60(venue, isXr);
  const frames = Math.max(64, Math.min(Math.ceil(sr * requestedRt60), SPATIAL_PA_MAX_IR_FRAMES));
  const effectiveRt60 = Math.min(requestedRt60, frames / sr);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);

  const venueHash = venue.split('').reduce((acc, ch) => (Math.imul(acc, 31) + ch.charCodeAt(0)) >>> 0, seed);
  const rand = mulberry32(venueHash);
  const decayK = Math.log(1000) / Math.max(0.05, effectiveRt60);
  const taperFrames = Math.min(frames, Math.max(1, Math.round(sr * SPATIAL_PA_IR_TAPER_S)));
  const taperStart = frames - taperFrames;

  let sumSq = 0;
  let peak = 0;
  // Early reflections (deterministic subtle stage/wall bounce taps) + diffuse tail.
  const preDelayFrames = Math.min(frames - 1, Math.round(sr * (venue === 'club' ? 0.008 : 0.015)));

  for (let i = 0; i < frames; i++) {
    const t = i / sr;
    const env = i < preDelayFrames ? 0 : Math.exp(-decayK * t);
    const taper = i >= taperStart
      ? Math.max(0, 1 - (i - taperStart) / Math.max(1, taperFrames - 1))
      : 1;
    const w = env * taper;
    const nl = (rand() * 2 - 1) * w;
    const nr = (rand() * 2 - 1) * w;
    left[i] = nl;
    right[i] = nr;
    sumSq += nl * nl + nr * nr;
    const p = Math.max(Math.abs(nl), Math.abs(nr));
    if (p > peak) peak = p;
  }

  // Unit L2-energy normalization per channel: convolution gain for stationary audio is 1.0 (0 dB)
  // before `roomSend` scaling, preventing +19 dB wet blowup with `convolver.normalize = false`.
  const meanChannelEnergyL2 = Math.sqrt(sumSq / 2);
  const norm = meanChannelEnergyL2 > 1e-6 ? Math.min(1 / meanChannelEnergyL2, 0.9 / Math.max(peak, 1e-6)) : 0;
  if (norm > 0 && norm !== 1) {
    for (let i = 0; i < frames; i++) {
      left[i] *= norm;
      right[i] *= norm;
    }
  }
  // Guarantee exact zero endpoint after final 20 ms taper.
  left[frames - 1] = 0;
  right[frames - 1] = 0;

  return {
    sampleRate: sr,
    frames,
    rt60Seconds: effectiveRt60,
    byteLength: frames * 2 * 4,
    left,
    right,
  };
}

function setParamSmooth(
  param: AudioParam | undefined,
  value: number,
  nowSec: number,
  timeConstant = 0.05,
): void {
  if (!param) return;
  if (typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(value, nowSec, timeConstant);
  } else {
    param.value = value;
  }
}

function setPannerPosition(panner: PannerNode, pos: Vec3Like, nowSec: number): void {
  if (panner.positionX && panner.positionY && panner.positionZ) {
    if (typeof panner.positionX.setValueAtTime === 'function') {
      panner.positionX.setValueAtTime(pos.x, nowSec);
      panner.positionY.setValueAtTime(pos.y, nowSec);
      panner.positionZ.setValueAtTime(pos.z, nowSec);
    } else {
      panner.positionX.value = pos.x;
      panner.positionY.value = pos.y;
      panner.positionZ.value = pos.z;
    }
  } else if (typeof panner.setPosition === 'function') {
    panner.setPosition(pos.x, pos.y, pos.z);
  }
}

function setAudioListenerPose(
  listener: AudioListener,
  pos: Vec3Like,
  forward: Vec3Like,
  up: Vec3Like,
  nowSec: number,
): void {
  if (listener.positionX && listener.positionY && listener.positionZ) {
    if (typeof listener.positionX.setValueAtTime === 'function') {
      listener.positionX.setValueAtTime(pos.x, nowSec);
      listener.positionY.setValueAtTime(pos.y, nowSec);
      listener.positionZ.setValueAtTime(pos.z, nowSec);
    } else {
      listener.positionX.value = pos.x;
      listener.positionY.value = pos.y;
      listener.positionZ.value = pos.z;
    }
  } else if (typeof listener.setPosition === 'function') {
    listener.setPosition(pos.x, pos.y, pos.z);
  }

  if (listener.forwardX && listener.forwardY && listener.forwardZ && listener.upX && listener.upY && listener.upZ) {
    if (typeof listener.forwardX.setValueAtTime === 'function') {
      listener.forwardX.setValueAtTime(forward.x, nowSec);
      listener.forwardY.setValueAtTime(forward.y, nowSec);
      listener.forwardZ.setValueAtTime(forward.z, nowSec);
      listener.upX.setValueAtTime(up.x, nowSec);
      listener.upY.setValueAtTime(up.y, nowSec);
      listener.upZ.setValueAtTime(up.z, nowSec);
    } else {
      listener.forwardX.value = forward.x;
      listener.forwardY.value = forward.y;
      listener.forwardZ.value = forward.z;
      listener.upX.value = up.x;
      listener.upY.value = up.y;
      listener.upZ.value = up.z;
    }
  } else if (typeof listener.setOrientation === 'function') {
    listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
  }
}

/**
 * Bounded Web Audio Spatial PA extension graph inserted strictly before `XrShowAudio`'s master `GainNode`.
 */
export class SpatialPaGraph implements XrAudioOutputExtension {
  readonly input: GainNode;
  readonly output: GainNode;

  private readonly ctx: AudioContext;
  private readonly splitter: ChannelSplitterNode;
  private readonly hpfL1: BiquadFilterNode;
  private readonly hpfL2: BiquadFilterNode;
  private readonly hpfR1: BiquadFilterNode;
  private readonly hpfR2: BiquadFilterNode;
  private readonly pannerL: PannerNode;
  private readonly pannerR: PannerNode;
  private readonly subSumL: GainNode;
  private readonly subSumR: GainNode;
  private readonly lpfSub1: BiquadFilterNode;
  private readonly lpfSub2: BiquadFilterNode;
  private readonly roomSend: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly spatialMix: GainNode;
  private readonly distanceShelf: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;

  // Optional unlocalized stereo crowd bed (strictly <= -14 dB, zero 3rd HRTF panner).
  private readonly crowdBedGain: GainNode;
  private crowdBedBuffer: AudioBuffer | null = null;
  private crowdBedSource: AudioBufferSourceNode | null = null;
  private crowdBedEnabled = false;

  private hangs: SpatialPaHangPair;
  private venue: VenueType;
  private isXr: boolean;
  private irFrames = 0;
  private irBytes = 0;
  private rt60Seconds = 0;
  private irGenerationCount = 0;
  private listenerUpdates = 0;
  private eqUpdates = 0;
  private lastEqUpdateMs = -Infinity;
  private disposed = false;

  constructor(
    ctx: AudioContext,
    rig: RigConfig,
    options?: { isXr?: boolean; authoredHangs?: readonly SpeakerHang[]; crowdBed?: boolean },
  ) {
    this.ctx = ctx;
    this.venue = rig.venue;
    this.isXr = Boolean(options?.isXr);
    this.hangs = resolveSpatialPaHangs(rig, options?.authoredHangs);

    // Explicit stereo upmix before splitting so mono sources distribute identically across L/R PA.
    this.input = ctx.createGain();
    this.input.gain.value = 1;
    this.input.channelCount = 2;
    this.input.channelCountMode = 'explicit';
    this.input.channelInterpretation = 'speakers';

    this.splitter = ctx.createChannelSplitter(2);
    this.input.connect(this.splitter);

    // 2nd-order cascaded Butterworth 120 Hz HPF per L/R top hang (Web Audio Q in dB = -3.0103 dB -> linear Q = sqrt(0.5)).
    const makeFilter = (type: BiquadFilterType, freq: number, qDb: number): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = qDb;
      return f;
    };

    this.hpfL1 = makeFilter('highpass', SPATIAL_PA_CROSSOVER_HZ, SPATIAL_PA_BUTTERWORTH_Q_DB);
    this.hpfL2 = makeFilter('highpass', SPATIAL_PA_CROSSOVER_HZ, SPATIAL_PA_BUTTERWORTH_Q_DB);
    this.hpfR1 = makeFilter('highpass', SPATIAL_PA_CROSSOVER_HZ, SPATIAL_PA_BUTTERWORTH_Q_DB);
    this.hpfR2 = makeFilter('highpass', SPATIAL_PA_CROSSOVER_HZ, SPATIAL_PA_BUTTERWORTH_Q_DB);

    const makePanner = (pos: Vec3Like): PannerNode => {
      const p = ctx.createPanner();
      p.panningModel = SPATIAL_PA_PANNER_CONFIG.panningModel;
      p.distanceModel = SPATIAL_PA_PANNER_CONFIG.distanceModel;
      p.refDistance = SPATIAL_PA_PANNER_CONFIG.refDistance;
      p.maxDistance = SPATIAL_PA_PANNER_CONFIG.maxDistance;
      p.rolloffFactor = SPATIAL_PA_PANNER_CONFIG.rolloffFactor;
      p.coneInnerAngle = SPATIAL_PA_PANNER_CONFIG.coneInnerAngle;
      p.coneOuterAngle = SPATIAL_PA_PANNER_CONFIG.coneOuterAngle;
      p.coneOuterGain = SPATIAL_PA_PANNER_CONFIG.coneOuterGain;
      p.channelCount = 1;
      p.channelCountMode = 'explicit';
      setPannerPosition(p, pos, ctx.currentTime);
      return p;
    };

    this.pannerL = makePanner(this.hangs.left);
    this.pannerR = makePanner(this.hangs.right);

    // Mono sub sum: (L + R) * 0.5 -> 2x cascaded Butterworth 120 Hz LPF (zero full-range parallel bypass!).
    this.subSumL = ctx.createGain();
    this.subSumR = ctx.createGain();
    this.subSumL.gain.value = 0.5;
    this.subSumR.gain.value = 0.5;
    this.lpfSub1 = makeFilter('lowpass', SPATIAL_PA_CROSSOVER_HZ, SPATIAL_PA_BUTTERWORTH_Q_DB);
    this.lpfSub2 = makeFilter('lowpass', SPATIAL_PA_CROSSOVER_HZ, SPATIAL_PA_BUTTERWORTH_Q_DB);

    // Shared room send -> single stereo ConvolverNode.
    this.roomSend = ctx.createGain();
    this.roomSend.gain.value = this.defaultWetGain(this.venue);
    this.convolver = ctx.createConvolver();
    this.convolver.normalize = false;

    // Spatial mix -> distance air-absorption high-shelf -> safety limiter compressor -> output (before master gain).
    this.spatialMix = ctx.createGain();
    this.spatialMix.gain.value = 1;

    this.distanceShelf = ctx.createBiquadFilter();
    this.distanceShelf.type = 'highshelf';
    this.distanceShelf.frequency.value = 3800;
    this.distanceShelf.gain.value = -1.2;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = SPATIAL_PA_COMPRESSOR_CONFIG.threshold;
    this.compressor.knee.value = SPATIAL_PA_COMPRESSOR_CONFIG.knee;
    this.compressor.ratio.value = SPATIAL_PA_COMPRESSOR_CONFIG.ratio;
    this.compressor.attack.value = SPATIAL_PA_COMPRESSOR_CONFIG.attack;
    this.compressor.release.value = SPATIAL_PA_COMPRESSOR_CONFIG.release;

    this.output = ctx.createGain();
    this.output.gain.value = 1;

    // Optional unlocalized stereo crowd ambience bed (<= -14 dB, routed into spatialMix before compressor & master gain).
    this.crowdBedGain = ctx.createGain();
    this.crowdBedGain.gain.value = 0;

    // Wire L/R crossover branches
    this.splitter.connect(this.hpfL1, 0);
    this.hpfL1.connect(this.hpfL2);
    this.hpfL2.connect(this.pannerL);
    this.pannerL.connect(this.spatialMix);

    this.splitter.connect(this.hpfR1, 1);
    this.hpfR1.connect(this.hpfR2);
    this.hpfR2.connect(this.pannerR);
    this.pannerR.connect(this.spatialMix);

    // Wire mono sub crossover branch
    this.splitter.connect(this.subSumL, 0);
    this.splitter.connect(this.subSumR, 1);
    this.subSumL.connect(this.lpfSub1);
    this.subSumR.connect(this.lpfSub1);
    this.lpfSub1.connect(this.lpfSub2);
    this.lpfSub2.connect(this.spatialMix);

    // Wire shared stereo room reverb send (no dry parallel bypass!)
    this.input.connect(this.roomSend);
    this.roomSend.connect(this.convolver);
    this.convolver.connect(this.spatialMix);

    // Wire crowd bed -> spatialMix -> distanceShelf -> compressor -> output
    this.crowdBedGain.connect(this.spatialMix);
    this.spatialMix.connect(this.distanceShelf);
    this.distanceShelf.connect(this.compressor);
    this.compressor.connect(this.output);

    this.rebuildRoomIr(this.venue, this.isXr);
    if (options?.crowdBed) {
      this.setCrowdBedEnabled(true);
    }
  }

  private defaultWetGain(venue: VenueType): number {
    if (venue === 'festival') return 0.12;
    if (venue === 'club') return 0.16;
    if (venue === 'theatre') return 0.20;
    return 0.24;
  }

  private rebuildRoomIr(venue: VenueType, isXr: boolean): void {
    const ir = generateDeterministicRoomIr(this.ctx.sampleRate, venue, isXr);
    const buffer = this.ctx.createBuffer(2, ir.frames, ir.sampleRate);
    buffer.getChannelData(0).set(ir.left);
    buffer.getChannelData(1).set(ir.right);
    this.convolver.buffer = buffer;
    this.irFrames = ir.frames;
    this.irBytes = ir.byteLength;
    this.rt60Seconds = ir.rt60Seconds;
    this.irGenerationCount++;
  }

  /** Reconfigure hang coordinates and room IR on venue/act change (never called inside a render tick). */
  public configureVenue(rig: RigConfig, options?: { isXr?: boolean; authoredHangs?: readonly SpeakerHang[] }): void {
    if (this.disposed) return;
    const nextIsXr = options?.isXr ?? this.isXr;
    this.hangs = resolveSpatialPaHangs(rig, options?.authoredHangs);
    const now = this.ctx.currentTime;
    setPannerPosition(this.pannerL, this.hangs.left, now);
    setPannerPosition(this.pannerR, this.hangs.right, now);

    if (rig.venue !== this.venue || nextIsXr !== this.isXr || !this.convolver.buffer) {
      this.venue = rig.venue;
      this.isXr = nextIsXr;
      this.rebuildRoomIr(this.venue, this.isXr);
      setParamSmooth(this.roomSend.gain, this.defaultWetGain(this.venue), now, 0.08);
    }
  }

  /** Enable or disable optional unlocalized stereo crowd bed, strictly capped <= -14 dB relative to PA. */
  public setCrowdBedEnabled(enabled: boolean, linearGain = SPATIAL_PA_CROWD_BED_MAX_GAIN * 0.7): void {
    if (this.disposed) return;
    const want = Boolean(enabled);
    const safeGain = want ? Math.max(0, Math.min(SPATIAL_PA_CROWD_BED_MAX_GAIN, linearGain)) : 0;
    this.crowdBedEnabled = want;
    setParamSmooth(this.crowdBedGain.gain, safeGain, this.ctx.currentTime, 0.08);

    if (want && !this.crowdBedSource) {
      if (!this.crowdBedBuffer) {
        // Deterministic seamless 2-second filtered stereo murmur loop (unlocalized, zero HRTF cost),
        // crossfaded across the loop boundary and cached across toggles until disconnect().
        const sr = Number.isFinite(this.ctx.sampleRate) && this.ctx.sampleRate > 0 ? this.ctx.sampleRate : 48_000;
        const frames = Math.max(256, Math.min(Math.round(sr * 2), 96_000));
        const xfade = Math.min(4096, Math.floor(frames / 8));
        const buf = this.ctx.createBuffer(2, frames, sr);
        const rand = mulberry32(0xc00db3d);
        const total = frames + xfade;
        for (let ch = 0; ch < 2; ch++) {
          const data = buf.getChannelData(ch);
          let lp = 0;
          const tail = new Float32Array(xfade);
          for (let i = 0; i < total; i++) {
            lp = lp * 0.96 + (rand() * 2 - 1) * 0.04;
            const sample = lp * 0.45;
            if (i < frames) data[i] = sample;
            else tail[i - frames] = sample;
          }
          for (let i = 0; i < xfade; i++) {
            const t = i / Math.max(1, xfade);
            data[i] = data[i] * t + tail[i] * (1 - t);
          }
        }
        this.crowdBedBuffer = buf;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = this.crowdBedBuffer;
      src.loop = true;
      src.connect(this.crowdBedGain);
      src.start();
      this.crowdBedSource = src;
    } else if (!want && this.crowdBedSource) {
      try {
        this.crowdBedSource.stop();
      } catch {
        // Ignore already-stopped source.
      }
      try {
        this.crowdBedSource.disconnect();
      } catch {
        // Ignore disconnect error.
      }
      this.crowdBedSource = null;
    }
  }

  /**
   * Update listener pose once per presented frame from the centre headset or Cinema camera,
   * and smooth distance air-absorption high-shelf & room wet send at 30 Hz.
   */
  public updateListenerPose(pos: Vec3Like, forward: Vec3Like, up: Vec3Like, nowMs: number): void {
    if (this.disposed) return;
    const nowSec = this.ctx.currentTime;
    setAudioListenerPose(this.ctx.listener, pos, forward, up, nowSec);
    this.listenerUpdates++;

    if (nowMs - this.lastEqUpdateMs >= SPATIAL_PA_EQ_UPDATE_INTERVAL_MS) {
      this.lastEqUpdateMs = nowMs;
      const dx = pos.x - this.hangs.center.x;
      const dy = pos.y - this.hangs.center.y;
      const dz = pos.z - this.hangs.center.z;
      const dist = Math.hypot(dx, dy, dz);
      // Air absorption high-shelf: 0 dB near (<= 6 m) down to -5.5 dB far (>= 42 m).
      const distNorm = Math.max(0, Math.min(1, (dist - 6) / 36));
      const shelfDb = -5.5 * distNorm;
      const baseWet = this.defaultWetGain(this.venue);
      const wetGain = Math.min(0.42, baseWet * (0.75 + 0.65 * distNorm));
      setParamSmooth(this.distanceShelf.gain, shelfDb, nowSec, 0.06);
      setParamSmooth(this.roomSend.gain, wetGain, nowSec, 0.06);
      this.eqUpdates++;
    }
  }

  public getStats(): SpatialPaStats {
    return {
      venue: this.venue,
      isXr: this.isXr,
      irFrames: this.convolver.buffer ? this.irFrames : 0,
      irBytes: this.convolver.buffer ? this.irBytes : 0,
      rt60Seconds: this.rt60Seconds,
      irGenerationCount: this.irGenerationCount,
      crowdBedEnabled: this.crowdBedEnabled,
      crowdBedGain: this.crowdBedGain.gain.value,
      listenerUpdates: this.listenerUpdates,
      eqUpdates: this.eqUpdates,
      disposed: this.disposed,
    };
  }

  /** Disconnect every node and clear convolver IR buffer immediately. */
  public disconnect(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.crowdBedEnabled = false;
    if (this.crowdBedSource) {
      try { this.crowdBedSource.stop(); } catch { /* ignore */ }
      try { this.crowdBedSource.disconnect(); } catch { /* ignore */ }
      this.crowdBedSource = null;
    }
    this.crowdBedBuffer = null;
    this.convolver.buffer = null;
    this.irFrames = 0;
    this.irBytes = 0;
    const nodes: AudioNode[] = [
      this.input,
      this.splitter,
      this.hpfL1,
      this.hpfL2,
      this.hpfR1,
      this.hpfR2,
      this.pannerL,
      this.pannerR,
      this.subSumL,
      this.subSumR,
      this.lpfSub1,
      this.lpfSub2,
      this.roomSend,
      this.convolver,
      this.crowdBedGain,
      this.spatialMix,
      this.distanceShelf,
      this.compressor,
      this.output,
    ];
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected mock or native nodes.
      }
    }
  }

  public dispose(): void {
    this.disconnect();
  }
}
