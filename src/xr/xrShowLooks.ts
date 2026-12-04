import { evaluateCueFade, makeCueFadeDescriptor, type CueFadeDescriptor } from '../data/cueFade';
import { cueLook } from '../data/cueLook';
import { clampXrShowState } from '../data/demoLooks';
import type { DemoPosition } from '../data/demoShow';
import type { RigConfig, ShowCue, ShowState } from '../types/show';
import { applyXrShowChoreography } from './xrShowChoreography';

export interface XrLookEntry {
  id: string;
  label: string;
  mode: 'auto' | 'static';
  state?: ShowState;
  fadeMs: number;
}

export interface XrLookDeckState {
  looks: readonly XrLookEntry[];
  index: number;
  fade: { descriptor: CueFadeDescriptor; startedAtMs: number } | null;
  lastLevels: { beamIntensity: number; washIntensity: number };
}

/**
 * Build the ordered list of looks available inside the XR / 360° Cinema walkthrough.
 * Every static/user cue is passed through `clampXrShowState` immediately AND again on evaluation
 * so strobe, audience scan, CO2, and high blinders can never bypass XR comfort caps.
 */
export function buildXrLookDeck(
  isCustom: boolean,
  initialState: ShowState,
  cues: readonly ShowCue[],
): XrLookEntry[] {
  const looks: XrLookEntry[] = [
    { id: 'auto', label: 'Auto Show', mode: 'auto', fadeMs: 900 },
  ];
  if (isCustom) {
    looks.push({
      id: 'stage-look',
      label: 'Stage Look',
      mode: 'static',
      state: clampXrShowState({
        ...initialState,
        led: { ...initialState.led, customMediaUrl: null, customMediaType: null },
      }),
      fadeMs: 900,
    });
  }
  for (const cue of cues) {
    const merged = cueLook(initialState, cue, false);
    const fadeMs = Math.round(Math.min(2.5, Math.max(0.3, cue.fadeSeconds ?? 1)) * 1000);
    looks.push({
      id: cue.id,
      label: cue.name?.trim() || 'Cue Look',
      mode: 'static',
      state: clampXrShowState({
        ...merged,
        led: { ...merged.led, customMediaUrl: null, customMediaType: null },
      }),
      fadeMs,
    });
  }
  return looks;
}

export function createXrLookDeckState(
  isCustom: boolean,
  initialState: ShowState,
  cues: readonly ShowCue[],
): XrLookDeckState {
  const looks = buildXrLookDeck(isCustom, initialState, cues);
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
  deck.fade = {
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
): ShowState {
  const active = deck.looks[deck.index] ?? deck.looks[0];
  let evaluated: ShowState;
  if (active.mode === 'static' && active.state) {
    evaluated = clampXrShowState({
      ...active.state,
      led: { ...active.state.led, customMediaUrl: null, customMediaType: null },
    });
  } else {
    evaluated = applyXrShowChoreography(baseState, pos, signalTowerOrRig);
  }

  if (deck.fade) {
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
