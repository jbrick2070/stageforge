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
  barWidth: 0.58,
  sway: 0.010,
  nod: 0.008,
  idleHz: 0.36,
} as const;

export const DANCE_STYLES = ['bouncer', 'swayer', 'jumper', 'nodder'] as const;

const sectionEnergy: Record<DemoSectionId, number> = {
  intro: 0.10, build: 0.24, groove: 0.56, drop: 0.94,
  breakdown: 0.13, rebuild: 0.39, finale: 1, outro: 0.18,
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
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
}

export function crowdDancer(id: string, z: number, stageFront: number, seated: boolean): CrowdDancer {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  const front = 1 - clamp01((z - stageFront) / 16);
  return {
    style: hash & 3,
    offsetMs: (((hash >>> 2) & 1023) / 1023 * 2 - 1) * DANCE.offsetMs,
    drive: (seated ? -DANCE.seated : 1) * (1 + front * DANCE.frontBoost),
    variation: (hash >>> 12) / 1048576,
  };
}

export interface CrowdDanceFrame {
  barBeat: number;
  beatsPerMs: number;
  energy: number;
  idleCycle: number;
  strength: number;
  musicMix: number;
}

interface DanceClock {
  beat: number;
  bpm: number;
  sectionEnergy?: number;
  revision: number;
}

const wrapBeat = (beat: number) => ((beat % 4) + 4) % 4;

export class CrowdDanceTransport {
  readonly frame: CrowdDanceFrame = {
    barBeat: 0, beatsPerMs: 0, energy: 0, idleCycle: 0, strength: 0, musicMix: 0,
  };
  private revision: number | undefined;
  private remaining = 0;
  private beatOffset = 0;
  private energyOffset = 0;
  private liveEnergy = 0;

  get settling(): boolean {
    return this.remaining > 0;
  }

  update(clock: DanceClock | undefined, liveTarget: number, dt: number) {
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
      return;
    }

    const advance = dt * clock.bpm / 60;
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
  }
}

// The pulse reaches its apex at the grid marker and returns to the floor between beats.
export function dancePulse(beat: number, period: number, width: number) {
  const distance = Math.abs(fract(beat / period + 0.5) - 0.5) * period;
  return smooth(1 - distance / width);
}

export function evaluateCrowdDance(person: CrowdDancer, frame: CrowdDanceFrame) {
  const { style, drive, variation } = person;
  const beat = frame.barBeat - person.offsetMs * frame.beatsPerMs;
  const energy = frame.energy;
  const bounce = smooth((energy - DANCE.bounceStart) / (DANCE.bounceFull - DANCE.bounceStart));
  const jump = smooth((energy - DANCE.jumpStart - variation * DANCE.jumpVariation +
    (style === 2 ? DANCE.jumperBoost : 0)) / DANCE.jumpBlend);
  const bounceStyle = DANCE.bounceStyles[style];
  const hop = drive < 0 ? 0 : (DANCE.bounceM * bounce * bounceStyle * (1 - jump * DANCE.jumpBounceReduction) * dancePulse(beat, 1, DANCE.beatWidth)
    + DANCE.jumpM * jump * dancePulse(beat, 4, DANCE.barWidth)) * drive * frame.strength * frame.musicMix;
  const idlePhase = (frame.idleCycle + variation) * Math.PI * 2;
  const dancePhase = (beat / 2 + variation) * Math.PI * 2;
  const mix = smooth(frame.musicMix);
  const sway = (Math.sin(idlePhase) * (1 - mix) + Math.sin(dancePhase) * mix)
    * DANCE.sway * (style === 1 ? 1 : DANCE.otherSway);
  const nod = (Math.cos(idlePhase) * (1 - mix) + dancePulse(beat, 1, DANCE.beatWidth) * mix)
    * DANCE.nod * (style === 3 ? 1 : DANCE.otherNod);
  const lean = Math.abs(drive) * frame.strength;
  return { hop, sway: sway * lean, nod: nod * lean };
}
