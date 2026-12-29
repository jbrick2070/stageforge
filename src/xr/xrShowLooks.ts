import { evaluateCueFade, makeCueFadeDescriptor, type CueFadeDescriptor } from '../data/cueFade';
import { cueLook } from '../data/cueLook';
import { clampXrShowState } from '../data/demoLooks';
import { LIVE_WALL_URL } from '../data/liveWall';
import type { DemoPosition } from '../data/demoShow';
import type { RigConfig, ShowCue, ShowState } from '../types/show';
import { applyXrShowChoreography, clampXrNonTowerLaser } from './xrShowChoreography';

export interface XrLookEntry {
  id: string;
  label: string;
  mode: 'take' | 'auto' | 'static';
  state?: ShowState;
  fadeMs: number;
  /** True only for StageForge-authored built-in looks (safe to include in copied visit reports). */
  builtIn?: true;
}

export interface XrLookDeckState {
  looks: readonly XrLookEntry[];
  index: number;
  fade: { descriptor: CueFadeDescriptor; startedAtMs: number } | null;
  lastLevels: { beamIntensity: number; washIntensity: number };
}

/**
 * Strip custom/live LED media URLs (remapping `custom` / `LIVE_WALL_URL` to procedural `spectrum`
 * while preserving non-custom procedural LED modes) and enforce `clampXrShowState`.
 */
export function sanitizeXrLookState(state: ShowState): ShowState {
  const usesCustomOrLive = state.led.visualMode === 'custom'
    || state.led.customMediaUrl === LIVE_WALL_URL;
  return clampXrShowState({
    ...state,
    led: {
      ...state.led,
      visualMode: usesCustomOrLive ? 'spectrum' : state.led.visualMode,
      customMediaUrl: null,
      customMediaType: null,
    },
  });
}

/**
 * Build the ordered list of looks available inside the XR / 360° Cinema walkthrough.
 * When `hasTake` is true, places `Recorded take` at index `0` followed by `Auto Show`,
 * `Stage Look` (if custom), and all serialized cues. Without a take, deck order is unchanged.
 * Every static/user cue is passed through `clampXrShowState` immediately AND again on evaluation
 * so strobe, audience scan, CO2, and high blinders can never bypass XR comfort caps.
 */
export function buildXrLookDeck(
  isCustom: boolean,
  initialState: ShowState,
  cues: readonly ShowCue[],
  hasTake = false,
  extraLooks: readonly XrLookEntry[] = [],
): XrLookEntry[] {
  const looks: XrLookEntry[] = [];
  if (hasTake) {
    looks.push({ id: 'recorded-take', label: 'Recorded take', mode: 'take', fadeMs: 300, builtIn: true });
  }
  looks.push({ id: 'auto', label: 'Auto Show', mode: 'auto', fadeMs: 900, builtIn: true });
  if (isCustom) {
    looks.push({
      id: 'stage-look',
      label: 'Stage Look',
      mode: 'static',
      state: sanitizeXrLookState(initialState),
      fadeMs: 900,
      builtIn: true,
    });
  }
  for (const extra of extraLooks) {
    looks.push(
      extra.mode === 'static' && extra.state
        ? {
            ...extra,
            state: sanitizeXrLookState({
              ...extra.state,
              laser: clampXrNonTowerLaser(extra.state.laser),
            }),
          }
        : { ...extra },
    );
  }
  for (const cue of cues) {
    const merged = cueLook(initialState, cue, false);
    const fadeMs = Math.round(Math.min(2.5, Math.max(0.3, cue.fadeSeconds ?? 1)) * 1000);
    looks.push({
      id: cue.id,
      label: cue.name?.trim() || 'Cue Look',
      mode: 'static',
      state: sanitizeXrLookState(merged),
      fadeMs,
    });
  }
  return looks;
}

export function createXrLookDeckState(
  isCustom: boolean,
  initialState: ShowState,
  cues: readonly ShowCue[],
  hasTake = false,
  extraLooks: readonly XrLookEntry[] = [],
): XrLookDeckState {
  const looks = buildXrLookDeck(isCustom, initialState, cues, hasTake, extraLooks);
  return {
    looks,
    index: 0,
    fade: null,
    lastLevels: {
      beamIntensity: initialState.beamIntensity,
      washIntensity: initialState.washIntensity,
    },
  };
}

/** Step to previous or next look with a smooth fade envelope. */
export function stepXrLookDeck(deck: XrLookDeckState, delta: -1 | 1, nowMs: number): XrLookEntry {
  if (deck.looks.length <= 1) return deck.looks[0];
  const nextIndex = (deck.index + delta + deck.looks.length) % deck.looks.length;
  const target = deck.looks[nextIndex];
  const toLevels = target.mode === 'static' && target.state
    ? { beamIntensity: target.state.beamIntensity, washIntensity: target.state.washIntensity }
    : { beamIntensity: 0.72, washIntensity: 0.55 };
  deck.index = nextIndex;
  deck.fade = target.mode === 'take'
    ? null
    : {
        descriptor: makeCueFadeDescriptor(deck.lastLevels, toLevels, target.fadeMs),
        startedAtMs: nowMs,
      };
  return target;
}

/**
 * Evaluate the active XR look for the current frame, applying smooth cue fade envelopes
 * and ALWAYS enforcing `clampXrShowState` as the final safety gate.
 */
export function evaluateXrLookDeck(
  deck: XrLookDeckState,
  baseState: ShowState,
  pos: DemoPosition,
  signalTowerOrRig: boolean | RigConfig,
  nowMs: number,
  takeState?: ShowState,
): ShowState {
  const active = deck.looks[deck.index] ?? deck.looks[0];
  let evaluated: ShowState;
  if (active.mode === 'take') {
    evaluated = sanitizeXrLookState(takeState ?? baseState);
  } else if (active.mode === 'static' && active.state) {
    evaluated = sanitizeXrLookState(active.state);
  } else {
    evaluated = applyXrShowChoreography(baseState, pos, signalTowerOrRig);
  }

  if (deck.fade && active.mode !== 'take') {
    const elapsed = Math.max(0, nowMs - deck.fade.startedAtMs);
    const levels = evaluateCueFade(deck.fade.descriptor, elapsed);
    if (elapsed >= deck.fade.descriptor.durationMs) {
      deck.fade = null;
    } else if (active.mode === 'static') {
      evaluated = clampXrShowState({
        ...evaluated,
        beamIntensity: levels.beamIntensity,
        washIntensity: levels.washIntensity,
      });
    } else {
      const mix = deck.fade.descriptor.durationMs > 0
        ? Math.min(1, elapsed / deck.fade.descriptor.durationMs)
        : 1;
      evaluated = clampXrShowState({
        ...evaluated,
        beamIntensity: deck.fade.descriptor.from.beamIntensity + (evaluated.beamIntensity - deck.fade.descriptor.from.beamIntensity) * mix,
        washIntensity: deck.fade.descriptor.from.washIntensity + (evaluated.washIntensity - deck.fade.descriptor.from.washIntensity) * mix,
      });
    }
  }

  deck.lastLevels = {
    beamIntensity: evaluated.beamIntensity,
    washIntensity: evaluated.washIntensity,
  };
  return evaluated;
}
