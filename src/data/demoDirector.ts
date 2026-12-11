import type { DemoPosition } from './demoShow';
import {
  DEMO_BLACKOUT_STEPS,
  type ResolvedDemoPhrase,
  type SecondaryWallPolicy,
} from './demoLooks';
import { resolveActiveDemoPhrase } from './concertLighting';
import type { LedVisualMode, RigConfig } from '../types/show';

/** Gain at or below this threshold counts as dark / low-glow for negative space metrics. */
export const DEMO_DARK_GAIN_THRESHOLD = 0.12;

export interface DemoFixtureDescriptor {
  readonly type: 'beam' | 'wash';
  readonly index: number;
  readonly fanPosition: number;
  readonly isFloor: boolean;
  readonly openingStep?: number;
  /**
   * Optional 0-based symmetric pair rank within the fixture's family (overhead beam, floor beam, or wash),
   * computed from stage-space symmetry at rig rebuild (`0` = innermost/opening pair).
   */
  readonly pairRank?: number;
  /** Optional total symmetric pair count in this fixture's family (used to hold back the outermost bank). */
  readonly familyPairCount?: number;
}

export interface DemoRigCapabilities {
  readonly hasOverheadBeams: boolean;
  readonly hasFloorBeams: boolean;
  readonly hasWashes: boolean;
  readonly hasLasers: boolean;
  readonly hasLedWall: boolean;
}

export const FULL_RIG_CAPABILITIES: DemoRigCapabilities = Object.freeze({
  hasOverheadBeams: true,
  hasFloorBeams: true,
  hasWashes: true,
  hasLasers: true,
  hasLedWall: true,
});

export interface PositionedDemoFixture {
  readonly type: 'beam' | 'wash';
  readonly isFloor: boolean;
  readonly worldX: number;
  readonly worldZ: number;
  readonly isOpener: boolean;
}

/**
 * Assign deterministic stage-space symmetric pair ranks (`0 = center/opening pair`) and
 * family pair counts independently for overhead beams, floor beams, and washes.
 * Shared by StageEngine rig rebuild and unit tests so spatial selection stays exact.
 */
export function computeDemoPairRanks(
  items: readonly PositionedDemoFixture[],
): { readonly pairRank: number; readonly familyPairCount: number }[] {
  const out = items.map(() => ({ pairRank: 0, familyPairCount: 1 }));
  const indexed = items.map((item, idx) => ({ item, idx }));
  const families = [
    indexed.filter(({ item }) => item.type === 'beam' && !item.isFloor),
    indexed.filter(({ item }) => item.type === 'beam' && item.isFloor),
    indexed.filter(({ item }) => item.type === 'wash'),
  ];

  const byCenter = (a: { item: PositionedDemoFixture }, b: { item: PositionedDemoFixture }) =>
    Math.abs(a.item.worldX) - Math.abs(b.item.worldX) || a.item.worldZ - b.item.worldZ;

  for (const fam of families) {
    if (fam.length === 0) continue;
    let rank = 0;
    const openers = fam.filter(({ item }) => item.isOpener);
    if (openers.length > 0) {
      for (const entry of openers) out[entry.idx] = { pairRank: rank, familyPairCount: 1 };
      rank++;
    }
    const remaining = fam.filter(({ item }) => !item.isOpener);
    const center = remaining.filter(({ item }) => Math.abs(item.worldX) <= 0.15).sort(byCenter);
    const left = remaining.filter(({ item }) => item.worldX < -0.15).sort(byCenter);
    const right = remaining.filter(({ item }) => item.worldX > 0.15).sort(byCenter);
    for (let c = 0; c < center.length; c += 2) {
      out[center[c].idx] = { pairRank: rank, familyPairCount: 1 };
      if (center[c + 1]) out[center[c + 1].idx] = { pairRank: rank, familyPairCount: 1 };
      rank++;
    }
    const maxSide = Math.max(left.length, right.length);
    for (let sIdx = 0; sIdx < maxSide; sIdx++) {
      if (left[sIdx]) out[left[sIdx].idx] = { pairRank: rank, familyPairCount: 1 };
      if (right[sIdx]) out[right[sIdx].idx] = { pairRank: rank, familyPairCount: 1 };
      rank++;
    }
    const totalPairs = Math.max(1, rank);
    for (const entry of fam) {
      out[entry.idx] = { pairRank: out[entry.idx].pairRank, familyPairCount: totalPairs };
    }
  }
  return out;
}

export function computeDemoRigCapabilities(rig: RigConfig): DemoRigCapabilities {
  let hasOverheadBeams = false;
  let hasWashes = false;
  let hasLasers = false;
  for (const pod of rig.trussPods) {
    for (const fg of pod.fixtures) {
      if (fg.count <= 0) continue;
      if (fg.type === 'beam') hasOverheadBeams = true;
      else if (fg.type === 'wash') hasWashes = true;
      else if (fg.type === 'laser') hasLasers = true;
    }
  }
  let hasFloorBeams = false;
  for (const fx of rig.floorFx) {
    if (fx.count <= 0) continue;
    if (fx.type === 'floor_beam') hasFloorBeams = true;
    else if (fx.type === 'floor_laser') hasLasers = true;
  }
  const hasLedWall = Boolean(rig.ledWall?.enabled);
  return Object.freeze({
    hasOverheadBeams,
    hasFloorBeams,
    hasWashes,
    hasLasers,
    hasLedWall,
  });
}

function smoothstep(value: number, start: number, end: number): number {
  if (end <= start) return value >= end ? 1 : 0;
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/**
 * Resolve symmetric pair rank for a fixture: prefers stage-space `pairRank` when assigned
 * by rig rebuild, otherwise falls back cleanly to opening-pair flag and pod `fanPosition`.
 */
function effectivePairRank(fx: DemoFixtureDescriptor): number {
  if (typeof fx.pairRank === 'number' && Number.isFinite(fx.pairRank) && fx.pairRank >= 0) {
    return fx.pairRank;
  }
  if (fx.openingStep === DEMO_BLACKOUT_STEPS) return 0;
  const absFan = Math.min(1, Math.abs(Number.isFinite(fx.fanPosition) ? fx.fanPosition : 0));
  if (absFan <= 0.22) return 0;
  if (absFan <= 0.36) return 1;
  if (absFan <= 0.50) return 2;
  if (absFan <= 0.64) return 3;
  if (absFan <= 0.80) return 5;
  return 8;
}

function isOutermostPair(fx: DemoFixtureDescriptor, rank: number): boolean {
  if (typeof fx.familyPairCount === 'number' && fx.familyPairCount >= 1) {
    return rank === fx.familyPairCount - 1;
  }
  const absFan = Math.min(1, Math.abs(Number.isFinite(fx.fanPosition) ? fx.fanPosition : 0));
  return rank >= 8 || absFan > 0.72;
}

function isOutermostBank(fx: DemoFixtureDescriptor, rank: number): boolean {
  if (typeof fx.familyPairCount === 'number' && fx.familyPairCount >= 3) {
    return rank >= fx.familyPairCount - 1;
  }
  const absFan = Math.min(1, Math.abs(Number.isFinite(fx.fanPosition) ? fx.fanPosition : 0));
  return rank >= 8 || absFan > 0.84;
}

/**
 * Pure per-fixture negative-space and family-isolation multiplier in [0, 1].
 *
 * Enforces strict family exclusion BEFORE spatial selection:
 * - Opening-pair flags can NEVER relight overhead beams during a floor, wash, LED, or laser solo.
 * - Separates overhead beams vs floor beams on the shared `beamIntensity` bus via zero-safe ratios.
 * - Escalates ACL overhead symmetry incrementally (2 -> 4 -> 6 -> 8 -> 16 -> held -> full climax).
 * - Gracefully substitutes a single quiet available family on custom rigs missing lasers/floor/wash/LED.
 */
export function demoFixtureGain(
  pos: DemoPosition,
  fx: DemoFixtureDescriptor,
  caps: DemoRigCapabilities = FULL_RIG_CAPABILITIES,
  preResolved?: ResolvedDemoPhrase,
): number {
  if (pos.beforeDownbeat || pos.finished) return 0;

  const resolved = preResolved ?? resolveActiveDemoPhrase(pos);
  const { phrase, localProgress, overheadBeamLevel, floorBeamLevel, beamBusLevel } = resolved;
  const isOverheadBeam = fx.type === 'beam' && !fx.isFloor;
  const isFloorBeam = fx.type === 'beam' && fx.isFloor;
  const isWash = fx.type === 'wash';
  const rank = effectivePairRank(fx);

  // Zero-safe separation of overhead beams vs floor beams on the shared `beamIntensity` bus.
  const overheadBusScale = beamBusLevel > 1e-6 ? Math.min(1, overheadBeamLevel / beamBusLevel) : 0;
  const floorBusScale = beamBusLevel > 1e-6 ? Math.min(1, floorBeamLevel / beamBusLevel) : 0;

  // Custom-rig graceful fallback when a solo's primary family does not exist on the rig.
  if (phrase.negativeSpace === 'laser_solo' && !caps.hasLasers) {
    if (caps.hasFloorBeams) return isFloorBeam && rank === 0 ? 0.55 : 0;
    if (caps.hasOverheadBeams) return isOverheadBeam && rank === 0 ? 0.45 : 0;
    return isWash && rank === 0 ? 0.45 : 0;
  }
  if (phrase.negativeSpace === 'floor_beam_solo' && !caps.hasFloorBeams) {
    if (caps.hasOverheadBeams) return isOverheadBeam && isOutermostPair(fx, rank) ? 0.72 : 0;
    return isWash && rank === 0 ? 0.70 : 0;
  }
  if (phrase.negativeSpace === 'wash_solo' && !caps.hasWashes) {
    return isOverheadBeam && rank === 0 ? 0.55 : 0;
  }
  if (phrase.negativeSpace === 'led_solo' && !caps.hasLedWall) {
    if (caps.hasOverheadBeams) return isOverheadBeam && rank <= 1 ? 0.55 : 0;
    return isWash && rank === 0 ? 0.55 : 0;
  }
  if (
    (phrase.negativeSpace === 'overhead_pair'
      || phrase.negativeSpace === 'overhead_rising'
      || phrase.negativeSpace === 'overhead_six'
      || phrase.negativeSpace === 'overhead_eight'
      || phrase.negativeSpace === 'overhead_sixteen')
    && !caps.hasOverheadBeams
  ) {
    if (caps.hasFloorBeams) return isFloorBeam && rank === 0 ? 0.75 : 0;
    return isWash && rank === 0 ? 0.75 : 0;
  }

  switch (phrase.negativeSpace) {
    case 'overhead_pair':
      return isOverheadBeam && rank === 0 ? overheadBusScale : 0;

    case 'overhead_rising': {
      if (!isOverheadBeam) return 0;
      if (rank === 0) return overheadBusScale;
      if (rank === 1) return overheadBusScale * smoothstep(localProgress, 0.0, 0.25);
      if (rank === 2) return overheadBusScale * smoothstep(localProgress, 0.50, 0.75);
      return 0;
    }

    case 'overhead_six':
      return isOverheadBeam && rank <= 2 ? overheadBusScale : 0;

    case 'overhead_eight':
      return isOverheadBeam && rank <= 3 ? overheadBusScale : 0;

    case 'overhead_sixteen':
      return isOverheadBeam && rank <= 7 ? overheadBusScale : 0;

    case 'floor_beam_solo':
      return isFloorBeam ? floorBusScale : 0;

    case 'wash_solo':
      return isWash && rank <= 1 ? 1 : 0;

    case 'led_solo':
    case 'laser_solo':
      return 0;

    case 'layered_beam_wash': {
      if (isOverheadBeam) return rank <= 7 ? overheadBusScale : 0;
      if (isWash) return rank <= 3 ? 1 : 0;
      return 0;
    }

    case 'layered_contrast': {
      if (isOverheadBeam) return rank <= 9 ? overheadBusScale : 0;
      if (isFloorBeam) return floorBusScale;
      if (isWash) return rank <= 3 ? 1 : 0;
      return 0;
    }

    case 'ensemble_held': {
      if (isOverheadBeam) return isOutermostBank(fx, rank) ? 0 : overheadBusScale;
      if (isFloorBeam) return floorBusScale;
      if (isWash) return 1;
      return 0;
    }

    case 'outro_shed_to_quad': {
      if (isOverheadBeam) {
        if (rank <= 1) return overheadBusScale;
        if (rank <= 5) return overheadBusScale * (1 - smoothstep(localProgress, 0.15, 0.90));
        return overheadBusScale * (1 - smoothstep(localProgress, 0.0, 0.45));
      }
      if (isWash) return rank <= 2 ? 1 : 0;
      return 0;
    }

    case 'outro_shed_to_pair': {
      if (!isOverheadBeam) return 0;
      if (rank === 0) return overheadBusScale;
      if (rank === 1) return overheadBusScale * (1 - smoothstep(localProgress, 0.0, 0.85));
      return 0;
    }

    case 'climax_full':
    default: {
      if (isOverheadBeam) return overheadBusScale;
      if (isFloorBeam) return floorBusScale;
      return 1;
    }
  }
}

export interface DemoFallbackBus {
  beam: number;
  wash: number;
}

/**
 * Quiet bus intensity floors supplied ONLY when a custom rig physically lacks the
 * primary family of an active solo (e.g. a rig without lasers during `laser_solo`).
 * Writes into an optional scratch object to avoid per-frame allocations.
 */
export function demoFallbackBusIntensity(
  resolved: ResolvedDemoPhrase,
  caps: DemoRigCapabilities = FULL_RIG_CAPABILITIES,
  out: DemoFallbackBus = { beam: 0, wash: 0 },
): DemoFallbackBus {
  out.beam = 0;
  out.wash = 0;
  const ns = resolved.phrase.negativeSpace;
  if (ns === 'laser_solo' && !caps.hasLasers && resolved.laserLevel > 0) {
    const level = Math.min(0.45, resolved.laserLevel * 0.9);
    if (caps.hasFloorBeams || caps.hasOverheadBeams) { out.beam = level; return out; }
    if (caps.hasWashes) { out.wash = level * 0.85; return out; }
  }
  if (ns === 'led_solo' && !caps.hasLedWall && resolved.ledLevel > 0) {
    const level = Math.min(0.45, resolved.ledLevel * 2.2);
    if (caps.hasOverheadBeams) { out.beam = level; return out; }
    if (caps.hasWashes) { out.wash = level * 0.85; return out; }
  }
  if (ns === 'wash_solo' && !caps.hasWashes && resolved.washLevel > 0) {
    if (caps.hasOverheadBeams) { out.beam = resolved.washLevel; return out; }
  }
  if (ns === 'floor_beam_solo' && !caps.hasFloorBeams && !caps.hasOverheadBeams && caps.hasWashes && resolved.floorBeamLevel > 0) {
    out.wash = resolved.floorBeamLevel * 0.8;
    return out;
  }
  if (
    (ns === 'overhead_pair'
      || ns === 'overhead_rising'
      || ns === 'overhead_six'
      || ns === 'overhead_eight'
      || ns === 'overhead_sixteen')
    && !caps.hasOverheadBeams && !caps.hasFloorBeams && caps.hasWashes && resolved.overheadBeamLevel > 0
  ) {
    out.wash = resolved.overheadBeamLevel;
    return out;
  }
  return out;
}

export interface DemoSecondaryWallOutput {
  mode: LedVisualMode;
  brightness: number;
}

/**
 * Pure secondary LED wall policy resolver shared by StageEngine and unit tests.
 * Prevents rogue early `plasma` rainbow on secondary screens outside the 4-bar climax.
 */
export function resolveDemoSecondaryWall(
  policy: SecondaryWallPolicy,
  wallIndex: number,
  mainVisualMode: LedVisualMode,
  ledEnabled: boolean,
  previewLedBright: number,
  out: DemoSecondaryWallOutput = { mode: 'tunnel', brightness: 0 },
): DemoSecondaryWallOutput {
  const safeMain: LedVisualMode = mainVisualMode !== 'custom' ? mainVisualMode : 'tunnel';
  if (policy === 'off' || !ledEnabled || previewLedBright <= 0) {
    out.mode = 'tunnel';
    out.brightness = 0;
    return out;
  }
  if (policy === 'header_only') {
    out.mode = safeMain;
    out.brightness = wallIndex === 0 ? previewLedBright : 0;
    return out;
  }
  if (policy === 'monochrome_arch') {
    out.mode = wallIndex === 0 ? safeMain : 'tunnel';
    out.brightness = wallIndex === 0 ? previewLedBright : wallIndex < 5 ? previewLedBright * 0.65 : 0;
    return out;
  }
  if (policy === 'vivid_staged') {
    out.mode = wallIndex === 0 ? safeMain : wallIndex < 3 ? 'tunnel' : 'spectrum';
    out.brightness = previewLedBright * (wallIndex < 5 ? 0.85 : 0.72);
    return out;
  }
  out.mode = wallIndex === 0 ? safeMain : wallIndex < 3 ? 'cybergrid' : wallIndex < 5 ? 'spectrum' : 'plasma';
  out.brightness = previewLedBright;
  return out;
}

/**
 * Fraction of fixtures whose effective demo intensity (negative-space gain * bus level)
 * is at or below DEMO_DARK_GAIN_THRESHOLD.
 */
export function computeDemoDarkFraction(
  pos: DemoPosition,
  fixtures: readonly DemoFixtureDescriptor[],
  caps: DemoRigCapabilities = FULL_RIG_CAPABILITIES,
): number {
  if (!fixtures.length) return 1;
  const resolved = resolveActiveDemoPhrase(pos);
  const fallback = demoFallbackBusIntensity(resolved, caps);
  let dark = 0;
  for (const fx of fixtures) {
    const gain = demoFixtureGain(pos, fx, caps, resolved);
    const bus = fx.type === 'beam'
      ? Math.max(resolved.beamBusLevel, fallback.beam)
      : Math.max(resolved.washLevel, fallback.wash);
    // Count a fixture as dark if its spatial mask is dark OR its family bus is off.
    if (gain <= DEMO_DARK_GAIN_THRESHOLD || gain * bus <= 0.01) dark++;
  }
  return dark / fixtures.length;
}
