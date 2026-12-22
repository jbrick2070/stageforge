import {
  resolveDemoPhrase,
  type DemoLaserColorMode,
  type DemoMovementMode,
  type DemoPhraseSpec,
  type NegativeSpaceProfile,
  type ResolvedDemoPhrase,
  type SecondaryWallPolicy,
} from './demoLooks';
import type { DemoPosition } from './demoShow';
import type { ColorSplitMode, LaserPattern, LedVisualMode, RigConfig } from '../types/show';

export interface ConcertSectionCueOverride {
  readonly paletteTier: 'mono' | 'mid' | 'split' | 'peak' | 'bookend';
  readonly negativeSpace: NegativeSpaceProfile;
  readonly colorSplitMode?: ColorSplitMode;
  readonly beamScale?: number;
  readonly washScale?: number;
  readonly floorScale?: number;
  readonly ledScale?: number;
  readonly ledMode?: LedVisualMode;
  readonly secondaryWalls?: SecondaryWallPolicy;
  readonly zoom?: number;
  readonly prism?: boolean;
  readonly movementMode?: DemoMovementMode;
  readonly movementSpeed?: number;
  readonly laser?: LaserPattern | null;
  readonly laserLevel?: number;
  readonly laserColorMode?: DemoLaserColorMode;
  readonly blinderLevel?: number;
  readonly fullSpectrum?: boolean;
  readonly allowCo2Downbeat?: boolean;
  readonly scenicScale?: number;
}

export interface ConcertActLightingProfile {
  readonly actId: string;
  readonly label: string;
  /** Whole-concert macro ceiling so early Acts hold back and Act 7 earns the true 100% peak. */
  readonly macroIntensityScale: number;
  /** Distinct 4-tier color world for this Act (plus warm tungsten bookend for Act 7 Curtain Call). */
  readonly palettes: {
    readonly mono: readonly [string, string];
    readonly mid: readonly [string, string];
    readonly split: readonly [string, string];
    readonly peak: readonly [string, string];
    readonly bookend?: readonly [string, string];
  };
  readonly defaultLedMode: LedVisualMode;
  readonly defaultZoom: number;
  readonly defaultColorSplitMode: ColorSplitMode;
  readonly lasersAllowed: boolean;
  readonly maxBlinder: number;
  readonly tourText: string;
  /** Per-section cue map keyed by exact section label for surgical fixture-family isolation. */
  readonly sections: Readonly<Record<string, ConcertSectionCueOverride>>;
}

type CueExtra = {
  split?: ColorSplitMode;
  ledMode?: LedVisualMode;
  walls?: SecondaryWallPolicy;
  prism?: boolean;
  move?: DemoMovementMode;
  speed?: number;
  laser?: LaserPattern | null;
  laserLvl?: number;
  laserColor?: DemoLaserColorMode;
  blind?: number;
  full?: boolean;
  co2?: boolean;
};

function c(
  tier: ConcertSectionCueOverride['paletteTier'],
  neg: NegativeSpaceProfile,
  beam: number,
  wash: number,
  floor: number,
  led: number,
  zoom: number,
  scenic: number,
  extra: CueExtra = {},
): ConcertSectionCueOverride {
  return Object.freeze({
    paletteTier: tier,
    negativeSpace: neg,
    beamScale: beam,
    washScale: wash,
    floorScale: floor,
    ledScale: led,
    zoom,
    scenicScale: scenic,
    colorSplitMode: extra.split,
    ledMode: extra.ledMode,
    secondaryWalls: extra.walls,
    prism: extra.prism ?? false,
    movementMode: extra.move ?? 'manual',
    movementSpeed: extra.speed ?? 0,
    laser: extra.laser ?? null,
    laserLevel: extra.laserLvl,
    laserColorMode: extra.laserColor,
    blinderLevel: extra.blind ?? 0,
    fullSpectrum: extra.full ?? false,
    allowCo2Downbeat: extra.co2 ?? false,
  });
}

function makeSections(entries: ReadonlyArray<readonly [string, ConcertSectionCueOverride]>) {
  const record: Record<string, ConcertSectionCueOverride> = {};
  for (const [name, spec] of entries) record[name] = spec;
  return Object.freeze(record);
}

/**
 * Whole-concert 7-Act lighting architecture for "Detroit — 7-Act VR Concert".
 *
 * Macro arc across the 34-minute show:
 *  Act 1 (Theatre, 0.68):   Warm 2800K tungsten & deep velvet indigo — intimate overture, zero lasers.
 *  Act 2 (Warehouse, 0.80): Concrete cold white, industrial sodium amber & crimson — dark Laser Tunnel solo.
 *  Act 3 (Club, 0.82):      Electric hot magenta & acid cyan — tight club wash/beam isolation, late laser fan.
 *  Act 4 (Tower, 0.86):     Ultraviolet & liquid teal — LED monolith debut & serene Liquid Sky breakdown.
 *  Act 5 (Festival, 0.92):  Acid emerald & electric cobalt — 3 single-family breakdowns & Mega Halo Ring.
 *  Act 6 (Arena, 0.82):     Soulful pullback — burnished cognac gold, royal indigo & smoky rose warmth.
 *  Act 7 (Encore, 1.00):    Moonlit cyan & abyssal violet → Dub Laser Cathedral → ONLY full-spectrum climax
 *                           → dissolves back to Act 1's exact two warm tungsten opening beams.
 */
export const DETROIT_CONCERT_LIGHTING_PROFILES: Readonly<Record<string, ConcertActLightingProfile>> = Object.freeze({
  'detroit-act-1': Object.freeze({
    actId: 'detroit-act-1',
    label: 'Theatre Overture — Warm Tungsten & Velvet Indigo',
    macroIntensityScale: 0.68,
    palettes: Object.freeze({
      mono: ['#FFB969', '#FFB969'] as const,
      mid: ['#E8B078', '#3B4DA8'] as const,
      split: ['#FFB969', '#2E4099'] as const,
      peak: ['#FFD08A', '#4358BD'] as const,
    }),
    defaultLedMode: 'plasma',
    defaultZoom: 0.36,
    defaultColorSplitMode: 'gradient',
    lasersAllowed: false,
    maxBlinder: 0,
    tourText: 'DETROIT // ACT I — INTRO',
    sections: makeSections([
      ['Arp Overture', c('mono', 'overhead_pair', 0.56, 0, 0, 0, 0.28, 0.10)],
      ['Mirror Ball', c('mono', 'overhead_pair', 0.80, 0, 0, 0, 0.20, 0.05)],
      ['First Pulse', c('mid', 'wash_solo', 0, 0.66, 0, 0, 0.44, 0.15, { move: 'fan', speed: 0.125 })],
      ['Moving Patterns', c('split', 'overhead_six', 0.84, 0, 0, 0, 0.40, 0.05, { move: 'sweep', speed: 0.125 })],
      ['Marquee', c('peak', 'wash_solo', 0, 0, 0, 0, 0.30, 0.95)],
      ['Phone Stars', c('mono', 'wash_solo', 0, 0.12, 0, 0, 0.30, 0.05)],
      ['Horizon Swell', c('split', 'overhead_six', 0.68, 0.48, 0, 0, 0.34, 0.45, { move: 'sweep', speed: 0.125 })],
      ['Sparkle', c('mid', 'wash_solo', 0, 0.40, 0, 0, 0.36, 0.10)],
      ['Layer Up', c('split', 'layered_beam_wash', 0.78, 0.56, 0, 0, 0.36, 0.50, { prism: true, move: 'figure8', speed: 0.16 })],
      ['Held Breath', c('mono', 'overhead_pair', 0.30, 0, 0, 0, 0.24, 0.05)],
      ['Soaring Lead', c('peak', 'layered_beam_wash', 0.88, 0.62, 0, 0, 0.38, 0.72, { prism: true, move: 'figure8', speed: 0.18 })],
      ['Breath', c('mono', 'overhead_pair', 0.48, 0.14, 0, 0, 0.24, 0.22)],
      ['Second Wave', c('split', 'overhead_eight', 0.78, 0.56, 0, 0, 0.36, 0.66, { prism: true, move: 'sweep', speed: 0.16 })],
      ['Curtain Rise', c('peak', 'layered_contrast', 0.94, 0.74, 0, 0, 0.4, 0.8, { prism: true, move: 'fan', speed: 0.18 })],
      ['Fade to Dark', c('mono', 'outro_shed_to_pair', 0.42, 0.18, 0, 0, 0.3, 0.2)],
    ]),
  }),

  'detroit-act-2': Object.freeze({
    actId: 'detroit-act-2',
    label: 'Underground Warehouse — Concrete White, Sodium Amber & Crimson',
    macroIntensityScale: 0.8,
    palettes: Object.freeze({
      mono: ['#D6E4F2', '#D6E4F2'] as const,
      mid: ['#FF6A1A', '#C8D8E8'] as const,
      split: ['#E61938', '#D6E4F2'] as const,
      peak: ['#FF3326', '#FF8C1A'] as const,
    }),
    defaultLedMode: 'cybergrid',
    defaultZoom: 0.14,
    defaultColorSplitMode: 'solid',
    lasersAllowed: true,
    maxBlinder: 0.24,
    tourText: 'DETROIT // ACT II — WAREHOUSE',
    sections: makeSections([
      ['Steel Floor', c('mono', 'overhead_pair', 0.58, 0, 0, 0, 0.12, 0.18)],
      ['Pressure Rise', c('mono', 'overhead_six', 0.68, 0, 0, 0.32, 0.14, 0.35, { ledMode: 'cybergrid', move: 'fan', speed: 0.18 })],
      ['Warehouse Drop', c('mid', 'layered_contrast', 0.88, 0, 0, 0.52, 0.14, 0.55, { split: 'alternate', ledMode: 'cybergrid', move: 'sweep', speed: 0.25, co2: true })],
      ['Sub Pocket', c('mono', 'led_solo', 0, 0, 0, 0.46, 0.14, 0.28, { ledMode: 'cybergrid' })],
      ['Machine Pulse', c('split', 'overhead_sixteen', 0.92, 0, 0, 0.44, 0.13, 0.58, { split: 'solid', ledMode: 'spectrum', move: 'circle', speed: 0.24 })],
      ['Laser Tunnel', c('mono', 'laser_solo', 0, 0, 0, 0, 0.12, 0.08, { laser: 'tunnel', laserLvl: 0.86, laserColor: 'primary' })],
      ['Second Impact', c('split', 'layered_contrast', 0.94, 0, 0, 0.58, 0.14, 0.64, { split: 'alternate', ledMode: 'cybergrid', move: 'sweep', speed: 0.25, laser: 'fan', laserLvl: 0.62, laserColor: 'primary', co2: true })],
      ['Reset Pull', c('mono', 'overhead_pair', 0.54, 0, 0, 0, 0.12, 0.16)],
      ['Concrete Drive', c('peak', 'ensemble_held', 0.96, 0, 0, 0.62, 0.13, 0.68, { split: 'alternate', ledMode: 'cybergrid', move: 'circle', speed: 0.25, laser: 'fan', laserLvl: 0.68, laserColor: 'dual', blind: 0.12 })],
      ['Flash Cut', c('split', 'laser_solo', 0, 0, 0, 0, 0.12, 0.1, { laser: 'horizon', laserLvl: 0.82, laserColor: 'primary' })],
      ['Final Climb', c('mid', 'overhead_eight', 0.86, 0, 0, 0.42, 0.16, 0.54, { ledMode: 'cybergrid', prism: true, move: 'fan', speed: 0.22, laser: 'tunnel', laserLvl: 0.58, laserColor: 'primary', blind: 0.14 })],
      ['Detroit Peak', c('peak', 'ensemble_held', 1, 0, 0, 0.72, 0.14, 0.74, { split: 'alternate', ledMode: 'cybergrid', prism: true, move: 'circle', speed: 0.25, laser: 'tunnel', laserLvl: 0.78, laserColor: 'dual', blind: 0.24, co2: true })],
      ['Blackout', c('mono', 'outro_shed_to_pair', 0.22, 0, 0, 0, 0.12, 0.1)],
    ]),
  }),

  'detroit-act-3': Object.freeze({
    actId: 'detroit-act-3',
    label: 'Club Stage — Electric Magenta & Acid Cyan',
    macroIntensityScale: 0.82,
    palettes: Object.freeze({
      mono: ['#26E6FF', '#26E6FF'] as const,
      mid: ['#FF2E88', '#FF2E88'] as const,
      split: ['#FF2E88', '#26E6FF'] as const,
      peak: ['#FF45A0', '#3AF0FF'] as const,
    }),
    defaultLedMode: 'spectrum',
    defaultZoom: 0.17,
    defaultColorSplitMode: 'alternate',
    lasersAllowed: true,
    maxBlinder: 0.28,
    tourText: 'DETROIT // ACT III — LOVE FOR SALE',
    sections: makeSections([
      ['Count-In', c('mono', 'overhead_pair', 0.76, 0, 0, 0, 0.14, 0.3, { split: 'solid' })],
      ['Mall Floor', c('mid', 'wash_solo', 0, 0.74, 0, 0.44, 0.22, 0.5, { split: 'solid', ledMode: 'spectrum', move: 'fan', speed: 0.18 })],
      ['Neon Chorus', c('split', 'layered_contrast', 0.9, 0.56, 0, 0.58, 0.16, 0.66, { split: 'alternate', ledMode: 'spectrum', move: 'sweep', speed: 0.24 })],
      ['Bridge Lift', c('mono', 'overhead_pair', 0.68, 0.16, 0, 0.18, 0.15, 0.36, { split: 'solid', ledMode: 'plasma', move: 'fan', speed: 0.14 })],
      ['Second Chorus', c('split', 'layered_beam_wash', 0.92, 0.66, 0, 0.62, 0.18, 0.7, { split: 'alternate', ledMode: 'plasma', prism: true, move: 'circle', speed: 0.24, blind: 0.12 })],
      ['Guitar Break', c('mid', 'wash_solo', 0, 0.68, 0, 0, 0.28, 0.34, { split: 'solid' })],
      ['Crowd Climb', c('split', 'overhead_six', 0.86, 0.48, 0, 0.52, 0.17, 0.64, { split: 'alternate', ledMode: 'spectrum', prism: true, move: 'sweep', speed: 0.22, blind: 0.16 })],
      ['Club Rush', c('peak', 'ensemble_held', 0.96, 0.72, 0, 0.68, 0.16, 0.76, { split: 'alternate', ledMode: 'spectrum', prism: true, move: 'circle', speed: 0.25, blind: 0.2 })],
      ['Last Call', c('peak', 'ensemble_held', 1, 0.8, 0, 0.76, 0.18, 0.84, { split: 'alternate', ledMode: 'spectrum', prism: true, move: 'figure8', speed: 0.25, laser: 'fan', laserLvl: 0.72, laserColor: 'dual', blind: 0.28 })],
    ]),
  }),

  'detroit-act-4': Object.freeze({
    actId: 'detroit-act-4',
    label: 'Signal Tower Arena — Ultraviolet, Liquid Teal & Starlight Ice',
    macroIntensityScale: 0.86,
    palettes: Object.freeze({
      mono: ['#C7D2FE', '#C7D2FE'] as const,
      mid: ['#2DD4BF', '#2DD4BF'] as const,
      split: ['#8B5CF6', '#2DD4BF'] as const,
      peak: ['#A78BFA', '#38F2D8'] as const,
    }),
    defaultLedMode: 'mandala',
    defaultZoom: 0.32,
    defaultColorSplitMode: 'gradient',
    lasersAllowed: true,
    maxBlinder: 0.24,
    tourText: 'DETROIT // ACT IV — VIDEOLAND',
    sections: makeSections([
      ['Signal Open', c('split', 'led_solo', 0, 0, 0, 0.56, 0.34, 0.52, { ledMode: 'mandala', walls: 'monochrome_arch' })],
      ['Chasing Light', c('mid', 'wash_solo', 0, 0.66, 0, 0.42, 0.38, 0.58, { ledMode: 'mandala', walls: 'header_only', move: 'fan', speed: 0.125 })],
      ['First Horizon', c('mono', 'overhead_six', 0.76, 0.42, 0, 0.54, 0.36, 0.68, { ledMode: 'mandala', walls: 'monochrome_arch', move: 'sweep', speed: 0.14 })],
      ['Real Time', c('split', 'floor_beam_solo', 0, 0.18, 0.78, 0.34, 0.26, 0.52, { ledMode: 'plasma', walls: 'header_only', move: 'fan', speed: 0.16 })],
      ['Videoland', c('split', 'layered_beam_wash', 0.86, 0.64, 0.56, 0.68, 0.34, 0.78, { split: 'gradient', ledMode: 'plasma', walls: 'vivid_staged', move: 'figure8', speed: 0.18 })],
      ['Starlight', c('mono', 'led_solo', 0, 0.22, 0, 0.6, 0.38, 0.56, { ledMode: 'mandala', walls: 'monochrome_arch' })],
      ['Tower Peak', c('peak', 'layered_contrast', 0.92, 0.7, 0.68, 0.74, 0.3, 0.84, { split: 'gradient', ledMode: 'mandala', walls: 'vivid_staged', prism: true, move: 'figure8', speed: 0.2, laser: 'horizon', laserLvl: 0.54, laserColor: 'dual', blind: 0.12 })],
      ['Midnight Laser', c('mid', 'laser_solo', 0, 0, 0, 0, 0.24, 0.12, { walls: 'off', laser: 'liquid_sky', laserLvl: 0.84, laserColor: 'primary' })],
      ['Afterglow', c('peak', 'ensemble_held', 0.94, 0.74, 0.72, 0.78, 0.32, 0.86, { split: 'gradient', ledMode: 'plasma', walls: 'vivid_staged', prism: true, move: 'figure8', speed: 0.2, laser: 'liquid_sky', laserLvl: 0.66, laserColor: 'dual', blind: 0.18 })],
      ['Final Lift', c('mono', 'overhead_pair', 0.66, 0.24, 0, 0.36, 0.28, 0.44, { ledMode: 'mandala', walls: 'header_only', prism: true, move: 'fan', speed: 0.14 })],
      ['Signal Climax', c('peak', 'ensemble_held', 0.96, 0.78, 0.78, 0.82, 0.3, 0.88, { split: 'gradient', ledMode: 'mandala', walls: 'vivid_staged', prism: true, move: 'circle', speed: 0.22, laser: 'wave', laserLvl: 0.72, laserColor: 'dual', blind: 0.24 })],
    ]),
  }),

  'detroit-act-5': Object.freeze({
    actId: 'detroit-act-5',
    label: 'Festival Mainstage — Acid Emerald, Electric Cobalt & Crisp White',
    macroIntensityScale: 0.92,
    palettes: Object.freeze({
      mono: ['#EEF7FF', '#EEF7FF'] as const,
      mid: ['#1D6FFF', '#1D6FFF'] as const,
      split: ['#10FF88', '#1D6FFF'] as const,
      peak: ['#2BFF9A', '#3B8CFF'] as const,
    }),
    defaultLedMode: 'tunnel',
    defaultZoom: 0.16,
    defaultColorSplitMode: 'alternate',
    lasersAllowed: true,
    maxBlinder: 0.42,
    tourText: 'DETROIT // ACT V — MOVEMENT',
    sections: makeSections([
      ['Arp Ignition', c('mono', 'overhead_pair', 0.72, 0, 0, 0, 0.14, 0.24, { split: 'solid' })],
      ['Hart Plaza', c('mid', 'floor_beam_solo', 0, 0, 0.84, 0.36, 0.16, 0.52, { split: 'solid', ledMode: 'tunnel', move: 'fan', speed: 0.2 })],
      ['Mainstage Drive', c('split', 'layered_contrast', 0.9, 0, 0.74, 0.64, 0.15, 0.72, { split: 'alternate', ledMode: 'tunnel', move: 'sweep', speed: 0.24, co2: true })],
      ['Skyline Breath', c('split', 'laser_solo', 0, 0, 0, 0, 0.14, 0.1, { laser: 'fan', laserLvl: 0.84, laserColor: 'primary' })],
      ['Second Surge', c('split', 'overhead_eight', 0.86, 0, 0.52, 0.52, 0.16, 0.68, { split: 'alternate', ledMode: 'cybergrid', move: 'circle', speed: 0.24, blind: 0.12 })],
      ['Laser Sweep', c('mono', 'overhead_pair', 0.82, 0, 0, 0, 0.2, 0.26, { split: 'solid', prism: true, move: 'figure8', speed: 0.16 })],
      ['Movement Peak', c('peak', 'ensemble_held', 0.96, 0, 0.86, 0.76, 0.15, 0.84, { split: 'alternate', ledMode: 'tunnel', prism: true, move: 'circle', speed: 0.25, laser: 'wave', laserLvl: 0.78, laserColor: 'dual', blind: 0.24, co2: true })],
      ['Dark Horizon', c('split', 'laser_solo', 0, 0, 0, 0, 0.14, 0.08, { laser: 'matrix', laserLvl: 0.88, laserColor: 'primary' })],
      ['Festival Climb', c('mid', 'floor_beam_solo', 0, 0, 0.9, 0.58, 0.18, 0.72, { split: 'solid', ledMode: 'tunnel', prism: true, move: 'sweep', speed: 0.22, laser: 'horizon', laserLvl: 0.62, laserColor: 'dual', blind: 0.18 })],
      ['Overdrive', c('peak', 'ensemble_held', 0.98, 0, 0.9, 0.82, 0.15, 0.88, { split: 'alternate', ledMode: 'tunnel', prism: true, move: 'circle', speed: 0.25, laser: 'tunnel', laserLvl: 0.84, laserColor: 'dual', blind: 0.3, co2: true })],
      ['Final Lift', c('mono', 'overhead_six', 0.84, 0, 0.4, 0.4, 0.18, 0.56, { split: 'solid', ledMode: 'cybergrid', prism: true, move: 'fan', speed: 0.18, blind: 0.14 })],
      ['Mega Climax', c('peak', 'ensemble_held', 1, 0, 0.96, 0.88, 0.16, 0.92, { split: 'alternate', ledMode: 'tunnel', prism: true, move: 'figure8', speed: 0.25, laser: 'dual_cones', laserLvl: 0.88, laserColor: 'dual', blind: 0.42, co2: true })],
      ['Night Air', c('mid', 'outro_shed_to_quad', 0.48, 0, 0.3, 0.26, 0.24, 0.34, { split: 'solid', ledMode: 'plasma', move: 'fan', speed: 0.125 })],
    ]),
  }),

  'detroit-act-6': Object.freeze({
    actId: 'detroit-act-6',
    label: 'Arena Blues Pullback — Burnished Gold, Royal Indigo & Smoky Rose',
    macroIntensityScale: 0.82,
    palettes: Object.freeze({
      mono: ['#F59E0B', '#F59E0B'] as const,
      mid: ['#2E46C8', '#F59E0B'] as const,
      split: ['#F59E0B', '#E85D75'] as const,
      peak: ['#FFBA42', '#D94B72'] as const,
    }),
    defaultLedMode: 'plasma',
    defaultZoom: 0.44,
    defaultColorSplitMode: 'gradient',
    lasersAllowed: true,
    maxBlinder: 0.46,
    tourText: 'DETROIT // ACT VI — ARENA BLUES',
    sections: makeSections([
      ['Smoky Brass', c('mid', 'wash_solo', 0, 0.64, 0, 0.24, 0.48, 0.42, { split: 'gradient', ledMode: 'plasma' })],
      ['Slow Burn', c('mono', 'overhead_pair', 0.62, 0.48, 0, 0.32, 0.46, 0.52, { split: 'solid', ledMode: 'plasma', move: 'sweep', speed: 0.125 })],
      ['Hits the Floor', c('mid', 'layered_beam_wash', 0.84, 0.72, 0.46, 0.56, 0.44, 0.7, { split: 'gradient', ledMode: 'plasma', move: 'figure8', speed: 0.16, blind: 0.14 })],
      ['Velvet Pocket', c('mid', 'wash_solo', 0, 0.68, 0, 0.3, 0.48, 0.44, { ledMode: 'plasma' })],
      ['Arena Groove', c('split', 'layered_contrast', 0.88, 0.74, 0.56, 0.62, 0.42, 0.76, { split: 'gradient', ledMode: 'plasma', prism: true, move: 'figure8', speed: 0.18, blind: 0.18 })],
      ['Midnight Blues', c('mono', 'overhead_pair', 0.56, 0.24, 0, 0, 0.36, 0.24, { split: 'solid' })],
      ['Soul Surge', c('split', 'layered_beam_wash', 0.9, 0.78, 0.64, 0.68, 0.44, 0.8, { split: 'gradient', ledMode: 'mandala', prism: true, move: 'sweep', speed: 0.18, blind: 0.24 })],
      ['Solo Beam', c('mono', 'floor_beam_solo', 0, 0.2, 0.76, 0.18, 0.32, 0.36, { split: 'solid', ledMode: 'plasma', move: 'fan', speed: 0.125 })],
      ['Deep Ride', c('mid', 'overhead_eight', 0.86, 0.7, 0.52, 0.58, 0.44, 0.74, { split: 'gradient', ledMode: 'plasma', prism: true, move: 'circle', speed: 0.16, laser: 'horizon', laserLvl: 0.42, laserColor: 'primary', blind: 0.2 })],
      ['Final Breath', c('mono', 'overhead_pair', 0.5, 0.22, 0, 0.16, 0.38, 0.26, { ledMode: 'plasma' })],
      ['Arena Finale', c('peak', 'ensemble_held', 0.96, 0.86, 0.76, 0.76, 0.42, 0.86, { split: 'gradient', ledMode: 'plasma', prism: true, move: 'figure8', speed: 0.2, laser: 'horizon', laserLvl: 0.52, laserColor: 'dual', blind: 0.46 })],
      ['Warm Resolve', c('mono', 'outro_shed_to_pair', 0.44, 0.28, 0, 0.14, 0.4, 0.24, { split: 'solid', ledMode: 'plasma' })],
    ]),
  }),

  'detroit-act-7': Object.freeze({
    actId: 'detroit-act-7',
    label: 'Signal Tower Encore — Moonlit Cyan & Abyssal Violet → Earned Full-Spectrum Climax',
    macroIntensityScale: 1,
    palettes: Object.freeze({
      mono: ['#5CE1E6', '#5CE1E6'] as const,
      mid: ['#5CE1E6', '#5B21B6'] as const,
      split: ['#36E2FF', '#9333EA'] as const,
      peak: ['#FFB547', '#36E2FF'] as const,
      bookend: ['#FFB969', '#FFB969'] as const,
    }),
    defaultLedMode: 'mandala',
    defaultZoom: 0.26,
    defaultColorSplitMode: 'gradient',
    lasersAllowed: true,
    maxBlinder: 0.55,
    tourText: 'DETROIT // ACT VII — THE TRAIL',
    sections: makeSections([
      ['Operatic Veil', c('mono', 'overhead_pair', 0.6, 0.2, 0, 0.16, 0.28, 0.34, { split: 'solid', ledMode: 'mandala', walls: 'header_only' })],
      ['Echo Climb', c('mid', 'led_solo', 0, 0.24, 0, 0.62, 0.3, 0.56, { ledMode: 'mandala', walls: 'monochrome_arch', move: 'fan', speed: 0.14 })],
      ['The Trail', c('mid', 'layered_beam_wash', 0.84, 0.62, 0.54, 0.64, 0.26, 0.72, { split: 'gradient', ledMode: 'plasma', walls: 'vivid_staged', move: 'sweep', speed: 0.18, laser: 'horizon', laserLvl: 0.52, laserColor: 'primary' })],
      ['Dub Space', c('split', 'floor_beam_solo', 0, 0.22, 0.82, 0.38, 0.24, 0.52, { ledMode: 'mandala', walls: 'header_only', move: 'fan', speed: 0.16 })],
      ['Cathedral Wave', c('split', 'layered_contrast', 0.9, 0.7, 0.7, 0.74, 0.26, 0.82, { split: 'gradient', ledMode: 'mandala', walls: 'vivid_staged', prism: true, move: 'figure8', speed: 0.2, laser: 'wave', laserLvl: 0.68, laserColor: 'dual', blind: 0.16 })],
      ['Dub Laser Solo', c('split', 'laser_solo', 0, 0, 0, 0, 0.22, 0.1, { walls: 'off', laser: 'dual_cones', laserLvl: 0.92, laserColor: 'dual' })],
      ['Encore Rise', c('split', 'overhead_eight', 0.88, 0.52, 0.56, 0.58, 0.24, 0.76, { split: 'gradient', ledMode: 'tunnel', walls: 'vivid_staged', prism: true, move: 'fan', speed: 0.22, laser: 'tunnel', laserLvl: 0.66, laserColor: 'dual', blind: 0.22 })],
      ['Encore Surge', c('peak', 'ensemble_held', 0.96, 0.8, 0.84, 0.84, 0.24, 0.9, { split: 'alternate', ledMode: 'tunnel', walls: 'vivid_staged', prism: true, move: 'circle', speed: 0.24, laser: 'tunnel', laserLvl: 0.84, laserColor: 'dual', blind: 0.36, co2: true })],
      ['Final Ascent', c('split', 'overhead_sixteen', 0.92, 0.64, 0.72, 0.72, 0.26, 0.84, { split: 'gradient', ledMode: 'mandala', walls: 'vivid_staged', prism: true, move: 'sweep', speed: 0.22, laser: 'wave', laserLvl: 0.74, laserColor: 'dual', blind: 0.3 })],
      ['Grand Encore', c('peak', 'climax_full', 1, 0.94, 1, 0.96, 0.28, 1, { split: 'alternate', ledMode: 'tunnel', walls: 'climax_full', prism: true, move: 'figure8', speed: 0.25, laser: 'starburst', laserLvl: 0.96, laserColor: 'rainbow', blind: 0.55, full: true, co2: true })],
      ['Curtain Call', c('bookend', 'outro_shed_to_pair', 0.44, 0.16, 0, 0, 0.28, 0.22, { split: 'solid', walls: 'off' })],
    ]),
  }),
});

export function isEasyStageRig(rig: Pick<RigConfig, 'name'> | null | undefined): boolean {
  return rig?.name === 'Easy Build stage';
}

const EASY_PLACEHOLDER_PAIR = ['#FFFFFF', '#FFFFFF'] as const;
const EASY_LBW: NegativeSpaceProfile = 'layered_beam_wash';
const EASY_EH: NegativeSpaceProfile = 'ensemble_held';
export const EASY_STAGE_PROFILE: ConcertActLightingProfile = Object.freeze({
  actId: 'easy-stage',
  label: 'easy-stage',
  macroIntensityScale: 1,
  palettes: Object.freeze({ mono: EASY_PLACEHOLDER_PAIR, mid: EASY_PLACEHOLDER_PAIR, split: EASY_PLACEHOLDER_PAIR, peak: EASY_PLACEHOLDER_PAIR }),
  defaultLedMode: 'spectrum',
  defaultZoom: 0.3,
  defaultColorSplitMode: 'alternate',
  lasersAllowed: true,
  maxBlinder: 0.55,
  tourText: '',
  sections: makeSections((
    [
      ['intro', 'mid', EASY_LBW, 0.55, 0.50, 0.35, 0.55, 0.30, 0.55, 'sweep', 0.14],
      ['groove', 'mid', EASY_LBW, 0.65, 0.55, 0.45, 0.60, 0.26, 0.60, 'sweep', 0.18],
      ['build', 'mid', EASY_LBW, 0.75, 0.55, 0.50, 0.62, 0.22, 0.65, 'fan', 0.20, 'fan', 0.45, 'primary'],
      ['drop', 'peak', EASY_EH, 0.95, 0.70, 0.80, 0.80, 0.16, 0.85, 'circle', 0.24, 'fan', 0.78, 'dual', 0.30, true],
      ['breakdown', 'split', EASY_LBW, 0.45, 0.55, 0.30, 0.55, 0.34, 0.50, 'fan', 0.125],
      ['rebuild', 'mid', EASY_LBW, 0.75, 0.55, 0.50, 0.62, 0.22, 0.65, 'fan', 0.20, 'fan', 0.60, 'primary', 0.12],
      ['finale', 'peak', EASY_EH, 1, 0.78, 0.90, 0.85, 0.16, 0.90, 'circle', 0.24, 'wave', 0.85, 'dual', 0.40, true],
      ['outro', 'mono', EASY_LBW, 0.50, 0.50, 0.30, 0.50, 0.30, 0.50, 'sweep', 0.12],
    ] as const
  ).map(([role, tier, neg, beam, wash, floor, led, zoom, scenic, move, speed, laser, laserLvl, laserColor, blind, prism]) =>
    [role, c(tier, neg, beam, wash, floor, led, zoom, scenic, { move, speed, laser, laserLvl, laserColor, blind, prism })] as const,
  )),
});

export function getConcertLightingProfile(profileId?: string): ConcertActLightingProfile | undefined {
  if (!profileId) return undefined;
  return DETROIT_CONCERT_LIGHTING_PROFILES[profileId];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function defaultTierForSection(sectionId: DemoPosition['sectionId']): ConcertSectionCueOverride['paletteTier'] {
  switch (sectionId) {
    case 'intro':
    case 'outro':
      return 'mono';
    case 'groove':
    case 'build':
      return 'mid';
    case 'drop':
    case 'breakdown':
    case 'rebuild':
      return 'split';
    case 'finale':
      return 'peak';
  }
}

/**
 * Resolve the demo lighting phrase for either the standalone Signal Tower show (100% unchanged)
 * or a Detroit 7-Act Concert Act (distinct per-Act palette, fixture isolation, and macro intensity arc).
 */
export function resolveActiveDemoPhrase(pos: DemoPosition, easy = false): ResolvedDemoPhrase {
  const base = resolveDemoPhrase(pos);
  const profile = getConcertLightingProfile(pos.lightingProfileId) ?? (easy && !pos.lightingProfileId ? EASY_STAGE_PROFILE : undefined);
  if (!profile) return base;

  const cue = profile === EASY_STAGE_PROFILE ? profile.sections[pos.sectionId] : profile.sections[pos.label];
  const tier = cue?.paletteTier ?? defaultTierForSection(pos.sectionId);
  const pair = (tier === 'bookend' ? profile.palettes.bookend : undefined)
    ?? profile.palettes[tier === 'bookend' ? 'mono' : tier];
  const [primaryColor, accentColor] = pair;
  const macro = profile.macroIntensityScale;

  // Smooth fade-in over the first 2 bars of an Act's opening intro (gentle curtain lift).
  const openingRamp = pos.sectionId === 'intro' && pos.isOpening
    ? clamp01(pos.stepInSection / 32)
    : 1;
  // Gentle fade-out across the last 2 bars of an Act's outro.
  const outroFade = pos.sectionId === 'outro'
    ? clamp01(1 - pos.sectionProgress * 0.72)
    : 1;
  const envelope = openingRamp * outroFade;

  const overheadBeamLevel = clamp01(
    (cue?.beamScale !== undefined ? cue.beamScale : base.overheadBeamLevel) * macro * envelope,
  );
  const washLevel = clamp01(
    (cue?.washScale !== undefined ? cue.washScale : base.washLevel) * macro * envelope,
  );
  const floorBeamLevel = clamp01(
    (cue?.floorScale !== undefined ? cue.floorScale : base.floorBeamLevel) * macro * envelope,
  );
  const beamBusLevel = Math.max(overheadBeamLevel, floorBeamLevel);
  const ledLevel = clamp01(
    (cue?.ledScale !== undefined ? cue.ledScale : base.ledLevel) * macro * envelope,
  );

  const laserPattern = profile.lasersAllowed
    ? (cue && 'laser' in cue ? cue.laser : base.phrase.laser)
    : null;
  const laserLevel = profile.lasersAllowed && laserPattern
    ? clamp01((cue?.laserLevel ?? base.laserLevel) * macro * envelope)
    : 0;
  const laserColorMode: DemoLaserColorMode = cue?.fullSpectrum
    ? 'rainbow'
    : (cue?.laserColorMode ?? (base.phrase.laserColorMode === 'rainbow' ? 'dual' : base.phrase.laserColorMode));

  const blinderLevel = Math.min(
    profile.maxBlinder,
    clamp01((cue?.blinderLevel ?? base.blinderLevel) * envelope),
  );
  const scenicGain = clamp01(
    (cue?.scenicScale !== undefined ? cue.scenicScale : base.scenicGain) * Math.max(0.45, macro) * (0.35 + 0.65 * envelope),
  );

  const movementMode = cue?.movementMode ?? base.phrase.beamHead.movementMode;
  const movementSpeed = cue?.movementSpeed ?? base.phrase.beamHead.movementSpeed;
  const negativeSpace = cue?.negativeSpace ?? base.phrase.negativeSpace;
  const ledMode = cue?.ledMode ?? profile.defaultLedMode;
  const secondaryWalls = cue?.secondaryWalls ?? base.phrase.secondaryWalls;
  const fullSpectrum = Boolean(cue?.fullSpectrum);
  const zoom = cue?.zoom ?? profile.defaultZoom;

  const phrase: DemoPhraseSpec = {
    ...base.phrase,
    fullSpectrum,
    negativeSpace,
    ledMode,
    secondaryWalls,
    prism: cue?.prism ?? base.phrase.prism,
    laser: laserPattern ?? undefined,
    laserColorMode,
    allowCo2Downbeat: Boolean(cue?.allowCo2Downbeat),
    colorSplitMode: cue?.colorSplitMode ?? profile.defaultColorSplitMode,
    tourTextOverride: profile.tourText,
    beamHead: {
      ...base.phrase.beamHead,
      movementMode,
      movementSpeed,
    },
    washHead: {
      ...base.phrase.washHead,
      movementMode: movementMode === 'circle' ? 'sweep' : movementMode,
      movementSpeed: Math.min(0.18, movementSpeed),
    },
  };

  return {
    ...base,
    phrase,
    primaryColor,
    accentColor,
    overheadBeamLevel,
    washLevel,
    floorBeamLevel,
    beamBusLevel,
    ledLevel,
    laserLevel,
    blinderLevel,
    scenicGain,
    zoom,
  };
}
