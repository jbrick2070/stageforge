import type { DemoPosition, DemoSectionId, DemoTimeline } from './demoShow';

export const DANCE = {
  offsetMs: 40,
  jumpM: 0.24,
  bounceM: 0.11,
  seated: 0.65,
  seatedPivotM: 0.60,
  frontBoost: 0.18,
  bounceStart: 0.16,
  bounceFull: 0.56,
  jumpStart: 0.60,
  jumpBlend: 0.22,
  jumpVariation: 0.26,
  jumperBoost: 0.10,
  jumpBounceReduction: 0.65,
  bounceStyles: [1, 0.73, 0.94, 0.73],
  otherSway: 0.55,
  otherNod: 0.45,
  beatWidth: 0.44,
  doubleBeatWidth: 0.24,
  barWidth: 0.58,
  sway: 0.010,
  nod: 0.008,
  idleHz: 0.36,
} as const;

export const DANCE_STYLES = ['bouncer', 'swayer', 'jumper', 'nodder'] as const;
export const CROWD_BANDS = ['low', 'mid', 'high'] as const;
export const CROWD_RHYTHMS = ['beat', 'double', 'half'] as const;

export type CrowdDanceBand = (typeof CROWD_BANDS)[number];
export type CrowdDanceRhythm = (typeof CROWD_RHYTHMS)[number];
export type CrowdDanceMode = 'auto' | 'organic' | 'wave-lr' | 'ripple' | 'sync';
export type CrowdDanceActivePattern = Exclude<CrowdDanceMode, 'auto'>;
export type CrowdWaveRate = 'slow' | 'medium' | 'fast';

export const CROWD_DANCE_MODES: readonly CrowdDanceMode[] = ['auto', 'organic', 'wave-lr', 'ripple', 'sync'];
export const CROWD_WAVE_RATES: readonly CrowdWaveRate[] = ['slow', 'medium', 'fast'];

export const CROWD_DANCE_MODE_LABELS: Record<CrowdDanceMode, string> = {
  auto: 'Auto',
  organic: 'H/M/L',
  'wave-lr': 'Wave L→R',
  ripple: 'Ripple',
  sync: 'Sync',
};

/** Spatial wave frequency in beats per metre for left-to-right and circular ripple modes. */
export const CROWD_WAVE_RATE_FREQ: Record<CrowdWaveRate, number> = {
  slow: 0.06,
  medium: 0.11,
  fast: 0.18,
};

export function nextCrowdDanceMode(current: CrowdDanceMode): CrowdDanceMode {
  const idx = CROWD_DANCE_MODES.indexOf(current);
  return CROWD_DANCE_MODES[(idx + 1) % CROWD_DANCE_MODES.length];
}

const sectionEnergy: Record<DemoSectionId, number> = {
  intro: 0.10, build: 0.24, groove: 0.56, drop: 0.94,
  breakdown: 0.13, rebuild: 0.39, finale: 1, outro: 0.18,
};

const sectionPattern: Record<DemoSectionId, CrowdDanceActivePattern> = {
  intro: 'organic',
  build: 'wave-lr',
  groove: 'organic',
  drop: 'organic',
  breakdown: 'ripple',
  rebuild: 'wave-lr',
  finale: 'organic',
  outro: 'ripple',
};

const FREE_AUTO_ROTATION: readonly CrowdDanceActivePattern[] = ['organic', 'wave-lr', 'ripple'];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const clampRange = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
const fract = (x: number) => x - Math.floor(x);
const smooth = (x: number) => {
  const f = clamp01(x);
  return f * f * (3 - 2 * f);
};

const isPeak = (role: DemoSectionId) => role === 'drop' || role === 'finale';

export function demoDanceEnergy(position: DemoPosition, timeline: DemoTimeline) {
  const { sectionId, sectionIndex, stepInSection, sectionBars } = position;
  const target = sectionEnergy[sectionId];
  const previous = timeline.sections[sectionIndex - 1]?.role;
  const next = timeline.sections[sectionIndex + 1]?.role;
  const start = previous && !isPeak(sectionId) ? sectionEnergy[previous] : target;
  const level = start + (target - start) * smooth(stepInSection / 16);
  // Prepare the jump in the bar leading into a drop or finale.
  return next && isPeak(next)
    ? level + (sectionEnergy[next] - level) * smooth(1 - (sectionBars * 16 - stepInSection) / 16)
    : level;
}

export interface CrowdDancer {
  style: number;
  offsetMs: number;
  drive: number; // A negative drive marks a seated dancer in the packed GPU attribute.
  variation: number;
  /** Audio band segment affinity: 0 = low (bass), 1 = mid, 2 = high. */
  band: 0 | 1 | 2;
  /** Rhythmic subdivision: 0 = on-beat (1x), 1 = double-beat (2x), 2 = half-time (0.5x). */
  rhythm: 0 | 1 | 2;
  /** Individual lateral sway polarity (+1 or -1) so neighbors do not tilt in unison. */
  swaySign: 1 | -1;
  /** World X coordinate (m) used by left-to-right and circular wave patterns. */
  x: number;
  /** World Z coordinate (m) used by circular radial ripple patterns. */
  z: number;
}

/** Pack integer per-dancer traits (0..71) exactly into float32 `crowdDancer.x` with zero extra GPU bytes. */
export function packCrowdDancerCode(dancer: Pick<CrowdDancer, 'style' | 'band' | 'rhythm' | 'swaySign'>): number {
  return (dancer.style & 3) + dancer.band * 4 + dancer.rhythm * 12 + (dancer.swaySign < 0 ? 36 : 0);
}

export function crowdDancer(id: string, z: number, stageFront: number, seated: boolean, x = 0): CrowdDancer {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;

  // Independent secondary mix for rhythm subdivision, H/M/L band affinity, and sway polarity.
  let mix2 = Math.imul(hash ^ 0x9e3779b9, 0xc2b2ae35);
  mix2 ^= mix2 >>> 16;
  const bandBucket = (mix2 >>> 0) % 100;
  const band: 0 | 1 | 2 = bandBucket < 40 ? 0 : bandBucket < 75 ? 1 : 2;
  const rhythmBucket = ((mix2 >>> 8) & 0xffff) % 100;
  const rhythm: 0 | 1 | 2 = rhythmBucket < 60 ? 0 : rhythmBucket < 85 ? 1 : 2;
  const swaySign: 1 | -1 = (mix2 & (1 << 25)) ? -1 : 1;

  const front = 1 - clamp01((z - stageFront) / 16);
  return {
    style: hash & 3,
    offsetMs: (((hash >>> 2) & 1023) / 1023 * 2 - 1) * DANCE.offsetMs,
    drive: (seated ? -DANCE.seated : 1) * (1 + front * DANCE.frontBoost),
    variation: (hash >>> 12) / 1048576,
    band,
    rhythm,
    swaySign,
    x,
    z,
  };
}

export interface CrowdDancePatternState {
  mode: CrowdDanceMode;
  activePattern: CrowdDanceActivePattern;
  waveRate: CrowdWaveRate;
  organicWeight: number;
  waveLrWeight: number;
  rippleWeight: number;
  spatialFreq: number;
  low: number;
  mid: number;
  high: number;
  stageFrontZ: number;
}

export interface CrowdDanceFrame {
  barBeat: number;
  beatsPerMs: number;
  energy: number;
  idleCycle: number;
  strength: number;
  musicMix: number;
  pattern?: CrowdDancePatternState;
}

export interface CrowdBandLevels {
  low: number;
  mid: number;
  high: number;
}

interface DanceClock {
  beat: number;
  bpm: number;
  sectionEnergy?: number;
  revision: number;
}

export interface CrowdChoreographyInput {
  mode?: CrowdDanceMode;
  waveRate?: CrowdWaveRate;
  sectionId?: DemoSectionId;
  bands?: CrowdBandLevels;
  stageFrontZ?: number;
}

const wrapBeat = (beat: number) => ((beat % 4) + 4) % 4;

export function resolveAutoCrowdPattern(sectionId?: DemoSectionId, totalBeats = 0): CrowdDanceActivePattern {
  if (sectionId) return sectionPattern[sectionId];
  const barBlock = Math.floor(Math.max(0, totalBeats) / 32); // Rotate every 8 bars (32 beats)
  return FREE_AUTO_ROTATION[barBlock % FREE_AUTO_ROTATION.length];
}

export class CrowdDanceTransport {
  readonly frame: CrowdDanceFrame = {
    barBeat: 0,
    beatsPerMs: 0,
    energy: 0,
    idleCycle: 0,
    strength: 0,
    musicMix: 0,
    pattern: {
      mode: 'auto',
      activePattern: 'organic',
      waveRate: 'medium',
      organicWeight: 1,
      waveLrWeight: 0,
      rippleWeight: 0,
      spatialFreq: CROWD_WAVE_RATE_FREQ.medium,
      low: 0,
      mid: 0,
      high: 0,
      stageFrontZ: 0,
    },
  };
  private revision: number | undefined;
  private remaining = 0;
  private beatOffset = 0;
  private energyOffset = 0;
  private liveEnergy = 0;
  private elapsedBeats = 0;

  get settling(): boolean {
    return this.remaining > 0;
  }

  private updatePattern(choreo: CrowdChoreographyInput | undefined, advanceBeats: number, dt: number) {
    const pattern = this.frame.pattern!;
    const mode = choreo?.mode ?? pattern.mode;
    const waveRate = choreo?.waveRate ?? pattern.waveRate;
    const activePattern: CrowdDanceActivePattern = mode === 'auto'
      ? resolveAutoCrowdPattern(choreo?.sectionId, this.elapsedBeats)
      : mode;

    pattern.mode = mode;
    pattern.activePattern = activePattern;
    pattern.waveRate = waveRate;
    pattern.spatialFreq = CROWD_WAVE_RATE_FREQ[waveRate];
    if (choreo?.stageFrontZ !== undefined && Number.isFinite(choreo.stageFrontZ)) {
      pattern.stageFrontZ = choreo.stageFrontZ;
    }

    const targetOrganic = activePattern === 'organic' ? 1 : 0;
    const targetWaveLr = activePattern === 'wave-lr' ? 1 : 0;
    const targetRipple = activePattern === 'ripple' ? 1 : 0;

    // Crossfade choreography weights over ~1 bar (or ~1.2 s when paused) so switching modes never snaps.
    const step = advanceBeats > 0 ? clamp01(advanceBeats / 3.5) : clamp01(dt * 2.5);
    const alpha = step > 0 ? -Math.expm1(-step * 3.0) : 0;
    const moveToward = (cur: number, tgt: number) => Math.abs(tgt - cur) < 1e-4 ? tgt : cur + (tgt - cur) * alpha;
    pattern.organicWeight = moveToward(pattern.organicWeight, targetOrganic);
    pattern.waveLrWeight = moveToward(pattern.waveLrWeight, targetWaveLr);
    pattern.rippleWeight = moveToward(pattern.rippleWeight, targetRipple);

    // Smooth Low / Mid / High frequency band envelopes cleanly (fast attack, smooth release).
    const bandStep = Math.max(0, dt);
    const smoothBand = (cur: number, raw: number) => {
      const target = clamp01(raw);
      if (bandStep <= 0) return cur;
      const rate = target >= cur ? 18 : 7;
      return cur + (target - cur) * -Math.expm1(-bandStep * rate);
    };
    const bands = choreo?.bands;
    pattern.low = smoothBand(pattern.low, bands ? bands.low : this.frame.energy);
    pattern.mid = smoothBand(pattern.mid, bands ? bands.mid : this.frame.energy);
    pattern.high = smoothBand(pattern.high, bands ? bands.high : this.frame.energy);
  }

  update(clock: DanceClock | undefined, liveTarget: number, dt: number, choreo?: CrowdChoreographyInput) {
    const frame = this.frame;
    frame.idleCycle = fract(frame.idleCycle + dt * DANCE.idleHz);
    if (!clock) {
      const advance = dt * frame.beatsPerMs * 1000;
      frame.barBeat = wrapBeat(frame.barBeat + advance);
      const nextMix = clamp01(frame.musicMix - advance / 4);
      if (frame.musicMix > 0) frame.energy *= nextMix / frame.musicMix;
      frame.musicMix = nextMix;
      if (frame.musicMix === 0) {
        frame.beatsPerMs = 0;
        frame.energy = 0;
      }
      this.revision = undefined;
      this.updatePattern(choreo, advance, dt);
      return;
    }

    const advance = dt * clock.bpm / 60;
    this.elapsedBeats = Number.isFinite(clock.beat) ? Math.max(0, clock.beat) : this.elapsedBeats + advance;
    const changed = this.revision !== clock.revision;
    if (changed) this.liveEnergy = frame.energy;
    this.revision = clock.revision;
    if (clock.sectionEnergy === undefined) {
      // Three time constants bring the response within five percent after one bar.
      this.liveEnergy += (clamp01(liveTarget) - this.liveEnergy) * -Math.expm1(-advance * 0.75);
    }
    const targetEnergy = clock.sectionEnergy ?? this.liveEnergy;
    if (changed) {
      this.remaining = 1;
      // Preserve the displayed pose at a transport discontinuity, taking the shortest path around the bar.
      this.beatOffset = frame.musicMix > 0 ? wrapBeat(frame.barBeat - clock.beat + 2) - 2 : 0;
      this.energyOffset = frame.energy - targetEnergy;
    } else {
      this.remaining = clamp01(this.remaining - advance / 4);
    }
    const blend = smooth(this.remaining);
    frame.barBeat = wrapBeat(clock.beat + this.beatOffset * blend);
    frame.energy = clamp01(targetEnergy + this.energyOffset * blend);
    frame.beatsPerMs = clock.bpm / 60000;
    frame.musicMix = clamp01(frame.musicMix + advance / 4);
    this.updatePattern(choreo, advance, dt);
  }
}

// The pulse reaches its apex at the grid marker and returns to the floor between beats.
export function dancePulse(beat: number, period: number, width: number) {
  const distance = Math.abs(fract(beat / period + 0.5) - 0.5) * period;
  return smooth(1 - distance / width);
}

export function evaluateCrowdDance(person: CrowdDancer, frame: CrowdDanceFrame) {
  const { style, drive, variation } = person;
  const pattern = frame.pattern;
  const organicW = pattern?.organicWeight ?? 0;
  const waveLrW = pattern?.waveLrWeight ?? 0;
  const rippleW = pattern?.rippleWeight ?? 0;
  const spatialFreq = pattern?.spatialFreq ?? 0;
  const uniqueW = clamp01(organicW + (waveLrW + rippleW) * 0.55);

  const stageFrontZ = pattern?.stageFrontZ ?? 0;
  const radialDist = Math.hypot(person.x, person.z - stageFrontZ);
  const spatialDelay = (person.x * waveLrW + radialDist * rippleW) * spatialFreq;
  const beat = frame.barBeat - person.offsetMs * frame.beatsPerMs - spatialDelay;
  const energy = frame.energy;

  // Per-dancer H/M/L band responsiveness normalized around current band average so overall drop energy stays faithful.
  const low = pattern?.low ?? energy;
  const mid = pattern?.mid ?? energy;
  const high = pattern?.high ?? energy;
  const avgBand = (low + mid + high) / 3;
  const bandLevel = person.band === 0 ? low : person.band === 1 ? mid : high;
  const bandScale = clampRange(1 + (bandLevel - avgBand) * 0.85 * uniqueW, 0.55, 1.45);
  const bandHopBias = 1 + (person.band === 0 ? 0.12 : person.band === 2 ? -0.06 : 0) * uniqueW;
  const bandSwayBias = 1 + (person.band === 1 ? 0.28 : person.band === 0 ? -0.08 : 0.08) * uniqueW;
  const bandNodBias = 1 + (person.band === 2 ? 0.34 : person.band === 1 ? 0.10 : 0) * uniqueW;

  // Rhythm subdivisions: 0 = on-beat (1x), 1 = double-beat (2x), 2 = half-time (0.5x).
  // In organic mode (Auto / H/M/L), widen natural reaction timing (+-140 ms) and stagger Mid/High bounces
  // and FFT-band jump slots across the 4-beat bar so pockets jump on different beats & FFT transients instead
  // of rising in robotic unison. Sync mode (organicW === 0) preserves exact beat-locked unison.
  const organicTimeSpread = person.offsetMs * frame.beatsPerMs * 2.5 * organicW;
  const bandBounceShift = (person.band === 1 ? 0.22 : person.band === 2 ? 0.44 : 0) * organicW;
  const bounceBeat = beat - organicTimeSpread - bandBounceShift;

  const pulse1 = dancePulse(beat, 1, DANCE.beatWidth);
  const pulse2 = dancePulse(beat, 0.5, DANCE.doubleBeatWidth) * 0.78 + pulse1 * 0.22;
  const pulseHalf = dancePulse(beat, 2, DANCE.beatWidth);
  const rhythmSplit = clamp01(organicW + (waveLrW + rippleW) * 0.35);
  const targetPulse = person.rhythm === 1 ? pulse2 : person.rhythm === 2 ? pulseHalf : pulse1;
  const beatPulse = pulse1 + (targetPulse - pulse1) * rhythmSplit;

  const hopPulse1 = dancePulse(bounceBeat, 1, DANCE.beatWidth);
  const hopPulse2 = dancePulse(bounceBeat, 0.5, DANCE.doubleBeatWidth) * 0.78 + hopPulse1 * 0.22;
  const hopPulseHalf = dancePulse(bounceBeat, 2, DANCE.beatWidth);
  const hopTargetPulse = person.rhythm === 1 ? hopPulse2 : person.rhythm === 2 ? hopPulseHalf : hopPulse1;
  const hopBeatPulse = hopPulse1 + (hopTargetPulse - hopPulse1) * rhythmSplit;
  const waveCrest = 1 + 0.16 * (waveLrW + rippleW) * pulse1;

  // FFT-band-staggered jump beat slot + spatial neighborhood pocket + human anticipation/follow jitter.
  const jumpSlot = person.band === 0
    ? (variation < 0.5 ? 0 : 2)
    : person.band === 1
      ? (variation < 0.5 ? 1 : 3)
      : (Math.floor(variation * 4) % 4) + 0.5;
  const pocketShift = Math.sin(person.x * 0.43 + person.z * 0.31) * 0.16;
  const jumpJitter = (variation - 0.5) * 0.42;
  const jumpBeat = beat - organicTimeSpread - (jumpSlot + jumpJitter + pocketShift) * organicW;
  const jumpPeriod = 4 + ((person.band === 2 ? 2 : 4) - 4) * organicW;
  const jumpWidth = DANCE.barWidth + ((person.band === 2 ? 0.42 : 0.52) - DANCE.barWidth) * organicW;
  const effectiveJumpEnergy = clamp01(energy + (bandLevel - energy) * 0.55 * organicW);

  const bounce = smooth((energy - DANCE.bounceStart) / (DANCE.bounceFull - DANCE.bounceStart));
  const jump = smooth((effectiveJumpEnergy - DANCE.jumpStart - variation * DANCE.jumpVariation +
    (style === 2 ? DANCE.jumperBoost : 0)) / DANCE.jumpBlend);
  const bounceStyle = DANCE.bounceStyles[style];
  const hop = drive < 0 ? 0 : (DANCE.bounceM * bounce * bounceStyle * (1 - jump * DANCE.jumpBounceReduction) * hopBeatPulse
    + DANCE.jumpM * jump * dancePulse(jumpBeat, jumpPeriod, jumpWidth)) * bandScale * bandHopBias * waveCrest * drive * frame.strength * frame.musicMix;

  const swayDir = 1 + (person.swaySign - 1) * uniqueW;
  const halfSwayGain = 1 + (person.rhythm === 2 ? 0.22 : 0) * rhythmSplit;
  const swayFreq = person.rhythm === 2 ? 0.25 : 0.5;
  const activeSwayFreq = 0.5 + (swayFreq - 0.5) * rhythmSplit;
  const idlePhase = (frame.idleCycle + variation) * Math.PI * 2;
  const dancePhase = (beat * activeSwayFreq + variation) * Math.PI * 2;
  const mix = smooth(frame.musicMix);
  const sway = (Math.sin(idlePhase) * (1 - mix) + Math.sin(dancePhase) * swayDir * bandScale * bandSwayBias * halfSwayGain * mix)
    * DANCE.sway * (style === 1 ? 1 : DANCE.otherSway);
  const nod = (Math.cos(idlePhase) * (1 - mix) + beatPulse * bandScale * bandNodBias * mix)
    * DANCE.nod * (style === 3 ? 1 : DANCE.otherNod);
  const lean = Math.abs(drive) * frame.strength;
  return { hop, sway: sway * lean, nod: nod * lean };
}
