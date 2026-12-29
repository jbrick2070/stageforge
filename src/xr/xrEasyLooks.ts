import { EASY_LOOK_PRESETS, easyLookToPatches } from '../data/easyLooks';
import type { ShowState } from '../types/show';
import { clampXrNonTowerLaser } from './xrShowChoreography';
import { sanitizeXrLookState, type XrLookEntry } from './xrShowLooks';

const EASY_XR_LOOK_FADE_MS = 900;

/**
 * Build the ten curated Easy Build look entries for the VR look deck.
 * Lives in a strictly lazy module so `xr-show.html` startup never imports `easyLooks` or `easyBuild`.
 * Each preset merges `state`, `atmo`, and `led` independently from the immutable `baseState`,
 * enforces non-Signal-Tower laser clearance BEFORE `sanitizeXrLookState()`, and preserves `tour_text`
 * and stage identity fields.
 */
export function buildEasyXrLookEntries(baseState: ShowState): XrLookEntry[] {
  return EASY_LOOK_PRESETS.map((preset) => {
    const patches = easyLookToPatches(preset, baseState);
    const rawLaser = patches.state.laser ?? baseState.laser;
    const safeLaser = clampXrNonTowerLaser({
      ...baseState.laser,
      ...rawLaser,
    });
    const merged: ShowState = {
      ...baseState,
      ...patches.state,
      atmo: { ...baseState.atmo, ...patches.atmo },
      led: { ...baseState.led, ...patches.led },
      laser: safeLaser,
      strobeRate: 0,
      blinderLevel: 0,
    };
    return {
      id: `easy-look:${preset.id}`,
      label: preset.title,
      mode: 'static',
      state: sanitizeXrLookState(merged),
      fadeMs: EASY_XR_LOOK_FADE_MS,
      builtIn: true,
    };
  });
}
