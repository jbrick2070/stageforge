import type { ColorSplitMode, LaserPattern, LedVisualMode, MovementMode, ShowState } from '../types/show';
import { easyLookPatch } from './easyBuild';

export interface EasyLookPreset {
  id: string;
  title: string;
  mood: number;
  haze: number;
  beam: number;
  wash: number;
  zoom: number;
  move: MovementMode;
  speed: number;
  spread: number;
  split: ColorSplitMode;
  prism: boolean;
  laser: LaserPattern | 'off';
  laserLevel: number;
  led: Exclude<LedVisualMode, 'strobe_bars' | 'tour_text' | 'custom'>;
}

export interface EasyLookPatches {
  state: Partial<ShowState>;
  atmo: Partial<ShowState['atmo']>;
  led: Partial<ShowState['led']>;
}

export const EASY_LOOK_PRESETS: readonly EasyLookPreset[] = [
  { id: 'liquid-sky', title: 'Liquid Sky', mood: 0, haze: 0.6, beam: 0.8, wash: 0.45, zoom: 0.2, move: 'fan', speed: 0.25, spread: 0.7, split: 'alternate', prism: false, laser: 'liquid_sky', laserLevel: 0.5, led: 'tunnel' },
  { id: 'jade-tunnel', title: 'Jade Tunnel', mood: 1, haze: 0.7, beam: 0.7, wash: 0.35, zoom: 0.15, move: 'circle', speed: 0.5, spread: 0.6, split: 'alternate', prism: true, laser: 'tunnel', laserLevel: 0.65, led: 'tunnel' },
  { id: 'ember-sweep', title: 'Ember Sweep', mood: 2, haze: 0.55, beam: 0.8, wash: 0.6, zoom: 0.35, move: 'sweep', speed: 0.35, spread: 0.7, split: 'gradient', prism: false, laser: 'off', laserLevel: 0, led: 'plasma' },
  { id: 'warm-tungsten', title: 'Warm Tungsten', mood: 3, haze: 0.35, beam: 0.4, wash: 0.7, zoom: 0.7, move: 'fan', speed: 0.1, spread: 0.5, split: 'solid', prism: false, laser: 'off', laserLevel: 0, led: 'mandala' },
  { id: 'violet-waves', title: 'Violet Waves', mood: 4, haze: 0.65, beam: 0.7, wash: 0.5, zoom: 0.25, move: 'wave', speed: 0.35, spread: 0.7, split: 'gradient', prism: false, laser: 'wave', laserLevel: 0.5, led: 'plasma' },
  { id: 'crimson-matrix', title: 'Crimson Matrix', mood: 5, haze: 0.6, beam: 0.75, wash: 0.4, zoom: 0.15, move: 'figure8', speed: 0.45, spread: 0.6, split: 'alternate', prism: false, laser: 'matrix', laserLevel: 0.55, led: 'cybergrid' },
  { id: 'tidal-drift', title: 'Tidal Drift', mood: 6, haze: 0.5, beam: 0.55, wash: 0.65, zoom: 0.5, move: 'wave', speed: 0.2, spread: 0.8, split: 'gradient', prism: false, laser: 'horizon', laserLevel: 0.4, led: 'spectrum' },
  { id: 'afterglow', title: 'Afterglow', mood: 7, haze: 0.45, beam: 0.6, wash: 0.7, zoom: 0.55, move: 'sweep', speed: 0.2, spread: 0.6, split: 'alternate', prism: false, laser: 'off', laserLevel: 0, led: 'mandala' },
  { id: 'sky-burst', title: 'Sky Burst', mood: 4, haze: 0.7, beam: 0.9, wash: 0.4, zoom: 0.2, move: 'flyout', speed: 0.5, spread: 0.85, split: 'alternate', prism: true, laser: 'starburst', laserLevel: 0.6, led: 'spectrum' },
  { id: 'twin-cones', title: 'Twin Cones', mood: 6, haze: 0.7, beam: 0.6, wash: 0.4, zoom: 0.3, move: 'circle', speed: 0.3, spread: 0.5, split: 'solid', prism: false, laser: 'dual_cones', laserLevel: 0.6, led: 'cybergrid' },
];

export const EASY_COMING_SOON: ReadonlyArray<{ id: string; title: string }> = [
  { id: 'snowfall', title: 'Snowfall' },
  { id: 'bubble-storm', title: 'Bubble storm' },
  { id: 'kabuki-drop', title: 'Kabuki drop' },
  { id: 'water-screen', title: 'Water screen' },
  { id: 'hologram-dj', title: 'Hologram DJ' },
  { id: 'stage-lifts', title: 'Stage lifts' },
];

export function easyLookToPatches(preset: EasyLookPreset, current: ShowState): EasyLookPatches {
  const laser: ShowState['laser'] = preset.laser === 'off'
    ? {
        ...current.laser,
        enabled: false,
        strobe: 0,
        audienceScan: false,
      }
    : {
        ...current.laser,
        enabled: true,
        pattern: preset.laser,
        intensity: preset.laserLevel,
        strobe: 0,
        audienceScan: false,
      };
  const led: Partial<ShowState['led']> =
    current.led.visualMode === 'tour_text' || current.led.visualMode === 'custom'
      ? {}
      : { visualMode: preset.led };
  return {
    state: {
      ...easyLookPatch({ mood: preset.mood }),
      movingGroups: {},
      beamIntensity: preset.beam,
      washIntensity: preset.wash,
      beamZoom: preset.zoom,
      movementMode: preset.move,
      movementSpeed: preset.speed,
      movementSpread: preset.spread,
      colorSplitMode: preset.split,
      goboPrism: preset.prism,
      strobeRate: 0,
      blinderLevel: 0,
      laser,
    },
    atmo: { hazeLevel: preset.haze },
    led,
  };
}
