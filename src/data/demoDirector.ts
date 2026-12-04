import type { DemoPosition } from './demoShow';
import { DEMO_BLACKOUT_STEPS, resolveDemoLook } from './demoLooks';

/** Gain at or below this threshold counts as dark / low-glow for negative space metrics. */
export const DEMO_DARK_GAIN_THRESHOLD = 0.12;

export interface DemoFixtureDescriptor {
  readonly type: 'beam' | 'wash';
  readonly index: number;
  readonly fanPosition: number;
  readonly isFloor: boolean;
  readonly openingStep?: number;
}

function smoothstep(value: number, start: number, end: number): number {
  if (end <= start) return value >= end ? 1 : 0;
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/**
 * Pure per-fixture negative space multiplier in [0, 1] driven strictly from
 * rig-agnostic fixture properties (`type`, `index`, `fanPosition`, `isFloor`, `openingStep`).
 *
 * Sculpted for real concert dynamic range:
 * - Intro / Verse (groove) / Breakdown: 65-75% of the rig stays dark for architectural depth.
 * - Builds (rising / lift / rebuild): smoothly opens from center core outward to outer wings.
 * - Drops & Finale: full rig engaged for maximum chorus contrast.
 * - Outro: closes symmetrically from outer wings inward into final blackout.
 */
export function demoFixtureGain(pos: DemoPosition, fx: DemoFixtureDescriptor): number {
  if (pos.beforeDownbeat || pos.finished) return 0;

  const look = resolveDemoLook(pos);
  const absFan = Math.min(1, Math.abs(Number.isFinite(fx.fanPosition) ? fx.fanPosition : 0));
  const isFirstPair = fx.openingStep === DEMO_BLACKOUT_STEPS;
  const isBeamCenter = isFirstPair || (fx.type === 'beam' && !fx.isFloor && absFan <= 0.36);
  const isCenterCore = isFirstPair || (!fx.isFloor && absFan <= 0.36);
  const isMidWing = !fx.isFloor && absFan > 0.36 && absFan <= 0.72;
  const isOuterWing = !fx.isFloor && absFan > 0.72;
  const isOuterFrame = (fx.type === 'beam' && isOuterWing) || (fx.type === 'wash' && !fx.isFloor && absFan <= 0.20);

  switch (look.negativeSpace) {
    case 'sparse_intro':
      return isBeamCenter ? 1 : 0;

    case 'breakdown_minimal':
      return isFirstPair || (fx.type === 'beam' && !fx.isFloor && absFan <= 0.28) ? 1 : 0;

    case 'verse_sparse': {
      // Alternate cleanly between center architectural beams and outer framing beams every 8 bars,
      // crossfading smoothly over 2 beats (8 sixteenth steps) at each phrase boundary.
      const phraseIndex = Math.floor(pos.barInSection / 8);
      const isOuterPhrase = phraseIndex % 2 === 1;
      const centerLevel = isBeamCenter ? 1 : 0;
      const outerLevel = isOuterFrame ? 1 : 0;
      if (phraseIndex === 0) return centerLevel;
      const stepInPhrase = pos.stepInSection - phraseIndex * 128;
      const blend = smoothstep(stepInPhrase, 0, 8);
      return isOuterPhrase
        ? centerLevel * (1 - blend) + outerLevel * blend
        : outerLevel * (1 - blend) + centerLevel * blend;
    }

    case 'build_progressive': {
      const p = pos.sectionProgress;
      if (isCenterCore) return 1;
      if (isMidWing) return smoothstep(p, 0.25, 0.55);
      if (isOuterWing) return smoothstep(p, 0.55, 0.82);
      // Floor beams join late for the final pre-drop surge.
      return smoothstep(p, 0.62, 0.88);
    }

    case 'outro_resolve': {
      const p = pos.sectionProgress;
      if (fx.isFloor) return 1 - smoothstep(p, 0.05, 0.30);
      if (isOuterWing) return 1 - smoothstep(p, 0.10, 0.42);
      if (isMidWing) return 1 - smoothstep(p, 0.32, 0.68);
      return 1 - smoothstep(p, 0.65, 1.0);
    }

    case 'chorus_full':
    default:
      return 1;
  }
}

/** Fraction of fixtures whose negative-space gain is at or below DEMO_DARK_GAIN_THRESHOLD. */
export function computeDemoDarkFraction(
  pos: DemoPosition,
  fixtures: readonly DemoFixtureDescriptor[],
): number {
  if (!fixtures.length) return 1;
  let dark = 0;
  for (const fx of fixtures) {
    if (demoFixtureGain(pos, fx) <= DEMO_DARK_GAIN_THRESHOLD) dark++;
  }
  return dark / fixtures.length;
}
