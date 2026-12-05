import type { DemoPosition } from './demoShow';
import type {
  ColorSplitMode,
  HeadLook,
  LaserColorMode,
  LaserPattern,
  LedVisualMode,
  MotorMode,
  MovementMode,
  ShowState,
} from '../types/show';

export const DEMO_BLACKOUT_STEPS = 32;
export const XR_SHOW_MAX_BLINDER = 0.55;
export const XR_SHOW_MAX_SMOKE = 0.12;
export const XR_SHOW_MAX_LED_SPEED = 0.35;

export type DemoPaletteId =
  | 'tungsten_mono'
  | 'steel_mono'
  | 'ice_mono'
  | 'warm_cool_split'
  | 'vivid_gold_cyan';

/**
 * Five-step concert color restraint ladder:
 * 1. tungsten_mono   (T): Muted 2700K tungsten monochrome (opening & outro return)
 * 2. steel_mono      (S): Rosco-64-style cool steel monochrome (rising & early kick solos)
 * 3. ice_mono        (I): Restrained cool ice monochrome (Broadcast Grid solos & blackout laser solo)
 * 4. warm_cool_split (C): Soft amber / steel sculptural split (lift, main drop & rebuild)
 * 5. vivid_gold_cyan (V): Earned vivid gold / cyan contrast (second drop & climax)
 */
export const DEMO_PALETTES: Readonly<Record<DemoPaletteId, readonly [string, string]>> = Object.freeze({
  tungsten_mono: Object.freeze(['#D6C3AC', '#D6C3AC'] as const),
  steel_mono: Object.freeze(['#B8C3CB', '#B8C3CB'] as const),
  ice_mono: Object.freeze(['#9FB8C8', '#9FB8C8'] as const),
  warm_cool_split: Object.freeze(['#CBB18F', '#8FAABC'] as const),
  vivid_gold_cyan: Object.freeze(['#FFB547', '#36D6FF'] as const),
});

export type DemoLookKey =
  | 'intro'
  | 'rising'
  | 'kick'
  | 'opening_groove'
  | 'groove'
  | 'build_solo'
  | 'lift'
  | 'first_drop'
  | 'main'
  | 'breakdown'
  | 'rebuild'
  | 'second'
  | 'finale'
  | 'finale_arc'
  | 'outro';

export type NegativeSpaceProfile =
  | 'overhead_pair'
  | 'overhead_rising'
  | 'overhead_six'
  | 'overhead_eight'
  | 'overhead_sixteen'
  | 'floor_beam_solo'
  | 'wash_solo'
  | 'led_solo'
  | 'laser_solo'
  | 'layered_beam_wash'
  | 'layered_contrast'
  | 'ensemble_held'
  | 'climax_full'
  | 'outro_shed_to_quad'
  | 'outro_shed_to_pair';

export type SecondaryWallPolicy =
  | 'off'
  | 'header_only'
  | 'monochrome_arch'
  | 'vivid_staged'
  | 'climax_full';

export type DemoLaserColorMode = Extract<LaserColorMode, 'primary' | 'dual' | 'rainbow'>;

/** Strictly concert-restrained movement modes (no sawtooth flyout, ballyhoo, or frantic wave). */
export type DemoMovementMode = Extract<MovementMode, 'manual' | 'fan' | 'sweep' | 'circle' | 'figure8'>;

export interface DemoHeadSpec {
  readonly movementMode: DemoMovementMode;
  /**
   * Musical speed in cycles per bar:
   * - 0     = static architectural hold
   * - 0.125 = 1 cycle every 8 bars
   * - 0.25  = 1 cycle every 4 bars
   */
  readonly movementSpeed: number;
  readonly movementSpread: number;
  readonly manualPan?: number;
  readonly manualTilt?: number;
  /** Applied only when `isSignalTower(rig)` is true. */
  readonly signalTowerFocusMarkId?: string;
}

export interface DemoPhraseSpec {
  readonly id: string;
  /** Normalized section progress bounds in [0, 1]. */
  readonly start: number;
  readonly end: number;
  readonly palette: DemoPaletteId;
  /** True ONLY for the brief 4-bar full-spectrum climax release. */
  readonly fullSpectrum?: boolean;
  readonly negativeSpace: NegativeSpaceProfile;
  readonly overheadBeam: readonly [number, number];
  readonly wash: readonly [number, number];
  readonly floorBeam: readonly [number, number];
  readonly led: readonly [number, number];
  readonly ledMode: LedVisualMode;
  readonly secondaryWalls: SecondaryWallPolicy;
  readonly scenicGain: readonly [number, number];
  readonly zoom: readonly [number, number];
  readonly colorSplitMode?: ColorSplitMode;
  readonly tourTextOverride?: string;
  readonly beamHead: DemoHeadSpec;
  readonly washHead: DemoHeadSpec;
  readonly laser?: LaserPattern;
  readonly laserLevel: readonly [number, number];
  readonly laserColorMode: DemoLaserColorMode;
  readonly laserBeamCount: number;
  readonly laserSpeed: number;
  /** Smooth tungsten audience blinder swell peak (always <= XR_SHOW_MAX_BLINDER). */
  readonly blinderPeak: number;
  /** Optional ending fraction [0..1] of blinderPeak carried into the next phrase's blinderDecayFrom. */
  readonly blinderCarryOut?: number;
  /** Optional smooth decay-only blinder tail at outro entry (warm amber drift to 0). */
  readonly blinderDecayFrom?: number;
  readonly prism?: boolean;
  readonly motor: MotorMode;
  readonly motorSpeed: number;
  /** Optional Signal Tower normalized canopy height [0..1] across the phrase. */
  readonly canopyAscent?: readonly [number, number];
  readonly haze: readonly [number, number];
  readonly smoke: number;
  /** Main-app Signal Tower downbeat CO2 accent; stripped by clampXrShowState in XR. */
  readonly allowCo2Downbeat?: boolean;
  /** Opening intro blackout/reveal curve (step 32 -> 64). */
  readonly openingReveal?: boolean;
  /** Smooth ramp-in over the first N sixteenth steps of this phrase. */
  readonly fadeInSteps?: number;
  /** Smooth ramp-out over the final N sixteenth steps of this phrase. */
  readonly fadeOutSteps?: number;
  /** Smooth 1-beat blackout breath at the very end of a build/lift phrase. */
  readonly preDropBreath?: boolean;
  /** Smooth tungsten-to-steel palette crossfade flag (Rising bar 8..15). */
  readonly paletteShiftToSteel?: boolean;
}

export interface ResolvedDemoPhrase {
  readonly key: DemoLookKey;
  readonly phrase: DemoPhraseSpec;
  readonly localProgress: number;
  readonly localEase: number;
  readonly stepInPhrase: number;
  readonly phraseSteps: number;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly overheadBeamLevel: number;
  readonly floorBeamLevel: number;
  readonly beamBusLevel: number;
  readonly washLevel: number;
  readonly ledLevel: number;
  readonly laserLevel: number;
  readonly blinderLevel: number;
  readonly scenicGain: number;
  readonly hazeLevel: number;
  readonly smokeLevel: number;
  readonly zoom: number;
  readonly canopyAscent: number | null;
}

function head(
  movementMode: DemoMovementMode,
  movementSpeed: number,
  movementSpread: number,
  extra?: Pick<DemoHeadSpec, 'manualPan' | 'manualTilt' | 'signalTowerFocusMarkId'>,
): DemoHeadSpec {
  return Object.freeze({
    movementMode,
    movementSpeed,
    movementSpread,
    ...(extra ?? {}),
  });
}

function phrase(spec: DemoPhraseSpec): DemoPhraseSpec {
  return Object.freeze(spec);
}

function smoothstep(value: number, start: number, end: number): number {
  if (end <= start) return value >= end ? 1 : 0;
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const STATIC_NARROW_FAN = head('fan', 0, 0.36);
const STATIC_WIDE_WASH = head('fan', 0, 0.62);

/**
 * Single shared incremental rock-and-roll phrase table driving BOTH the main studio demo
 * and `xr-show.html`. Holds back fixture count, spatial trim, saturation, prisms, lasers,
 * and audience blinders so each solo breathes and the 4-bar climax genuinely pays off.
 */
export const DEMO_SHOW_PHRASES: Readonly<Record<DemoLookKey, readonly DemoPhraseSpec[]>> = Object.freeze({
  // 1. Walk-on (0-7): Blackout through step 32 -> 2 center tungsten beams ONLY.
  intro: Object.freeze([
    phrase({
      id: 'walk-on-pair',
      start: 0,
      end: 1,
      palette: 'tungsten_mono',
      negativeSpace: 'overhead_pair',
      overheadBeam: [0, 0.30],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.14, 0.16],
      beamHead: head('fan', 0, 0.34),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.08, 0.08],
      haze: [0.36, 0.44],
      smoke: 0,
      openingReveal: true,
    }),
  ]),

  // 2. Rising (8-15): Overhead ACL beams ONLY (2 -> 4 -> 6 shafts), tungsten -> cool steel.
  rising: Object.freeze([
    phrase({
      id: 'rising-acl-count-in',
      start: 0,
      end: 1,
      palette: 'steel_mono',
      paletteShiftToSteel: true,
      negativeSpace: 'overhead_rising',
      overheadBeam: [0.30, 0.40],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.16, 0.14],
      beamHead: head('fan', 0, 0.42),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.08, 0.14],
      haze: [0.44, 0.46],
      smoke: 0,
      fadeOutSteps: 6,
    }),
  ]),

  // 3. Kick enters (16-31, shipped): Subtractive hand-off -> Floor-beam solo -> 8-shaft ACL overhead solo.
  kick: Object.freeze([
    phrase({
      id: 'kick-floor-solo',
      start: 0,
      end: 0.5,
      palette: 'steel_mono',
      negativeSpace: 'floor_beam_solo',
      overheadBeam: [0, 0],
      wash: [0, 0],
      floorBeam: [0.44, 0.48],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.14, 0.16],
      beamHead: head('fan', 0, 0.52),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.14, 0.20],
      haze: [0.46, 0.48],
      smoke: 0,
      fadeInSteps: 6,
      fadeOutSteps: 6,
    }),
    phrase({
      id: 'kick-acl-eight-solo',
      start: 0.5,
      end: 1,
      palette: 'steel_mono',
      negativeSpace: 'overhead_eight',
      overheadBeam: [0.46, 0.50],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.14, 0.16],
      beamHead: head('fan', 0, 0.48),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.20, 0.28],
      haze: [0.48, 0.48],
      smoke: 0,
      fadeInSteps: 6,
      fadeOutSteps: 6,
    }),
  ]),

  // Synth First Groove (8-15): Floor silhouettes solo -> 6-shaft ACL beam solo.
  opening_groove: Object.freeze([
    phrase({
      id: 'synth-groove-floor-solo',
      start: 0,
      end: 0.5,
      palette: 'steel_mono',
      negativeSpace: 'floor_beam_solo',
      overheadBeam: [0, 0],
      wash: [0, 0],
      floorBeam: [0.40, 0.44],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.14, 0.16],
      beamHead: head('fan', 0, 0.50),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.12, 0.22],
      haze: [0.44, 0.46],
      smoke: 0,
      fadeInSteps: 6,
      fadeOutSteps: 6,
    }),
    phrase({
      id: 'synth-groove-acl-six-solo',
      start: 0.5,
      end: 1,
      palette: 'steel_mono',
      negativeSpace: 'overhead_six',
      overheadBeam: [0.42, 0.46],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.14, 0.16],
      beamHead: head('fan', 0, 0.46),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.22, 0.34],
      haze: [0.46, 0.48],
      smoke: 0,
      fadeInSteps: 6,
      fadeOutSteps: 6,
    }),
  ]),

  // 4. Broadcast Grid (32-63, shipped): Four distinct 8-bar solos/statements in monochrome Ice.
  groove: Object.freeze([
    phrase({
      id: 'grid-wash-solo',
      start: 0,
      end: 0.25,
      palette: 'ice_mono',
      negativeSpace: 'wash_solo',
      overheadBeam: [0, 0],
      wash: [0.28, 0.32],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.36, 0.38],
      beamHead: STATIC_NARROW_FAN,
      washHead: head('manual', 0, 0.50, { manualPan: 0, manualTilt: 0.16 }),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.28, 0.34],
      haze: [0.46, 0.48],
      smoke: 0,
      fadeInSteps: 6,
      fadeOutSteps: 8,
    }),
    phrase({
      id: 'grid-beam-cage-eight',
      start: 0.25,
      end: 0.5,
      palette: 'ice_mono',
      negativeSpace: 'overhead_eight',
      overheadBeam: [0.44, 0.50],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.14, 0.16],
      beamHead: head('sweep', 0.125, 0.48),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'breathe',
      motorSpeed: 0.10,
      canopyAscent: [0.34, 0.44],
      haze: [0.48, 0.48],
      smoke: 0,
      fadeInSteps: 8,
      fadeOutSteps: 8,
    }),
    phrase({
      id: 'grid-led-arch-solo',
      start: 0.5,
      end: 0.75,
      palette: 'ice_mono',
      negativeSpace: 'led_solo',
      overheadBeam: [0, 0],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0.16, 0.20],
      ledMode: 'tunnel',
      secondaryWalls: 'header_only',
      scenicGain: [0.10, 0.16],
      zoom: [0.18, 0.18],
      beamHead: STATIC_NARROW_FAN,
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'breathe',
      motorSpeed: 0.10,
      canopyAscent: [0.44, 0.54],
      haze: [0.46, 0.48],
      smoke: 0,
      fadeInSteps: 8,
      fadeOutSteps: 8,
    }),
    phrase({
      id: 'grid-beam-cage-sixteen',
      start: 0.75,
      end: 1,
      palette: 'ice_mono',
      negativeSpace: 'overhead_sixteen',
      overheadBeam: [0.42, 0.52],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0.12, 0.14],
      ledMode: 'tunnel',
      secondaryWalls: 'header_only',
      scenicGain: [0.14, 0.20],
      zoom: [0.15, 0.16],
      beamHead: head('circle', 0.125, 0.56),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'breathe',
      motorSpeed: 0.12,
      canopyAscent: [0.54, 0.68],
      haze: [0.48, 0.50],
      smoke: 0.02,
      fadeInSteps: 8,
    }),
  ]),

  // Synth Build (16-23): Wash-only soft pool solo -> monochrome LED + narrow rising beams + 1-beat breath.
  build_solo: Object.freeze([
    phrase({
      id: 'synth-build-wash-solo',
      start: 0,
      end: 0.5,
      palette: 'ice_mono',
      negativeSpace: 'wash_solo',
      overheadBeam: [0, 0],
      wash: [0.26, 0.30],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.36, 0.34],
      beamHead: STATIC_NARROW_FAN,
      washHead: head('manual', 0, 0.48, { manualPan: 0, manualTilt: 0.18 }),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'breathe',
      motorSpeed: 0.12,
      canopyAscent: [0.34, 0.56],
      haze: [0.48, 0.50],
      smoke: 0,
      fadeInSteps: 6,
      fadeOutSteps: 6,
    }),
    phrase({
      id: 'synth-build-rise-led',
      start: 0.5,
      end: 1,
      palette: 'warm_cool_split',
      negativeSpace: 'overhead_eight',
      overheadBeam: [0.36, 0.56],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0.14, 0.18],
      ledMode: 'tunnel',
      secondaryWalls: 'header_only',
      scenicGain: [0.14, 0.24],
      zoom: [0.22, 0.13],
      beamHead: head('manual', 0, 0.34, {
        manualPan: 0,
        manualTilt: 0.22,
        signalTowerFocusMarkId: 'platform:p-upstage',
      }),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.16,
      blinderPeak: 0,
      motor: 'high',
      motorSpeed: 0.14,
      canopyAscent: [0.56, 0.86],
      haze: [0.50, 0.52],
      smoke: 0.03,
      fadeInSteps: 6,
      preDropBreath: true,
    }),
  ]),

  // 5. Lift (64-71, shipped): First warm/cool split, rising narrow beams + subtle selected wash + 1-beat breath.
  lift: Object.freeze([
    phrase({
      id: 'lift-warm-cool-rise',
      start: 0,
      end: 1,
      palette: 'warm_cool_split',
      negativeSpace: 'layered_beam_wash',
      overheadBeam: [0.50, 0.68],
      wash: [0.0, 0.22],
      floorBeam: [0, 0],
      led: [0.14, 0.22],
      ledMode: 'tunnel',
      secondaryWalls: 'header_only',
      scenicGain: [0.20, 0.30],
      zoom: [0.22, 0.12],
      beamHead: head('manual', 0, 0.32, {
        manualPan: 0,
        manualTilt: 0.22,
        signalTowerFocusMarkId: 'platform:p-upstage',
      }),
      washHead: head('fan', 0, 0.46),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.16,
      blinderPeak: 0,
      motor: 'high',
      motorSpeed: 0.14,
      canopyAscent: [0.68, 0.90],
      haze: [0.50, 0.52],
      smoke: 0.03,
      preDropBreath: true,
    }),
  ]),

  // Synth First Drop (24-31): Warm/cool layered ensemble (lasers 0%, blinders 0%, prism OFF).
  first_drop: Object.freeze([
    phrase({
      id: 'first-drop-beam-wash',
      start: 0,
      end: 0.5,
      palette: 'warm_cool_split',
      negativeSpace: 'layered_beam_wash',
      overheadBeam: [0.64, 0.68],
      wash: [0.26, 0.30],
      floorBeam: [0, 0],
      led: [0.20, 0.22],
      ledMode: 'tunnel',
      secondaryWalls: 'monochrome_arch',
      scenicGain: [0.32, 0.40],
      zoom: [0.18, 0.20],
      beamHead: head('fan', 0, 0.68),
      washHead: head('fan', 0, 0.72),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.18,
      blinderPeak: 0,
      motor: 'high',
      motorSpeed: 0.14,
      canopyAscent: [0.86, 0.90],
      haze: [0.50, 0.52],
      smoke: 0.05,
    }),
    phrase({
      id: 'first-drop-add-floor',
      start: 0.5,
      end: 1,
      palette: 'warm_cool_split',
      negativeSpace: 'layered_contrast',
      overheadBeam: [0.68, 0.72],
      wash: [0.30, 0.34],
      floorBeam: [0.0, 0.50],
      led: [0.22, 0.24],
      ledMode: 'tunnel',
      secondaryWalls: 'monochrome_arch',
      scenicGain: [0.40, 0.48],
      zoom: [0.20, 0.18],
      beamHead: head('sweep', 0.125, 0.72),
      washHead: head('fan', 0, 0.76),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.18,
      blinderPeak: 0,
      motor: 'v_tilt',
      motorSpeed: 0.14,
      haze: [0.52, 0.54],
      smoke: 0.06,
      fadeOutSteps: 4,
    }),
  ]),

  // 6. Main drop (72-107, shipped): 3 breathing 12-bar waves in Warm/Cool split (NO lasers, NO blinders, NO prism).
  main: Object.freeze([
    phrase({
      id: 'main-wave-1-fan',
      start: 0,
      end: 1 / 3,
      palette: 'warm_cool_split',
      negativeSpace: 'layered_beam_wash',
      overheadBeam: [0.64, 0.70],
      wash: [0.28, 0.32],
      floorBeam: [0, 0],
      led: [0.20, 0.24],
      ledMode: 'tunnel',
      secondaryWalls: 'monochrome_arch',
      scenicGain: [0.32, 0.42],
      zoom: [0.18, 0.20],
      beamHead: head('fan', 0, 0.72),
      washHead: head('fan', 0, 0.76),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.18,
      blinderPeak: 0,
      motor: 'high',
      motorSpeed: 0.14,
      canopyAscent: [0.90, 0.90],
      haze: [0.50, 0.52],
      smoke: 0.05,
    }),
    phrase({
      id: 'main-wave-2-subtractive-floor',
      start: 1 / 3,
      end: 2 / 3,
      palette: 'warm_cool_split',
      negativeSpace: 'layered_contrast',
      overheadBeam: [0.70, 0.56],
      wash: [0.32, 0.12],
      floorBeam: [0.0, 0.52],
      led: [0.24, 0.18],
      ledMode: 'tunnel',
      secondaryWalls: 'monochrome_arch',
      scenicGain: [0.42, 0.34],
      zoom: [0.20, 0.16],
      beamHead: head('sweep', 0.125, 0.68),
      washHead: head('fan', 0, 0.60),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.18,
      blinderPeak: 0,
      motor: 'high',
      motorSpeed: 0.14,
      canopyAscent: [0.90, 0.86],
      haze: [0.52, 0.52],
      smoke: 0.04,
    }),
    phrase({
      id: 'main-wave-3-layered-surge',
      start: 2 / 3,
      end: 1,
      palette: 'warm_cool_split',
      negativeSpace: 'layered_contrast',
      overheadBeam: [0.56, 0.76],
      wash: [0.12, 0.38],
      floorBeam: [0.52, 0.56],
      led: [0.18, 0.28],
      ledMode: 'spectrum',
      secondaryWalls: 'monochrome_arch',
      scenicGain: [0.34, 0.52],
      zoom: [0.16, 0.20],
      beamHead: head('figure8', 0.125, 0.74),
      washHead: head('fan', 0, 0.78),
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.18,
      blinderPeak: 0,
      motor: 'v_tilt',
      motorSpeed: 0.16,
      haze: [0.52, 0.54],
      smoke: 0.06,
      fadeOutSteps: 4,
    }),
  ]),

  // 7. Breakdown (108-115 shipped / 32-39 synth): HARD BLACKOUT -> MONOCHROME LASER SOLO!
  breakdown: Object.freeze([
    phrase({
      id: 'breakdown-monochrome-laser-solo',
      start: 0,
      end: 1,
      palette: 'ice_mono',
      negativeSpace: 'laser_solo',
      overheadBeam: [0, 0],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.14, 0.14],
      beamHead: head('fan', 0, 0.34),
      washHead: STATIC_WIDE_WASH,
      laser: 'horizon',
      laserLevel: [0.36, 0.46],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.18, 0.08],
      haze: [0.52, 0.54],
      smoke: 0,
    }),
  ]),

  // 8. Rebuild (116-127 shipped / 40-47 synth): Laser escalation in dark -> Floor silhouettes + rising beams.
  rebuild: Object.freeze([
    phrase({
      id: 'rebuild-laser-escalation',
      start: 0,
      end: 0.5,
      palette: 'warm_cool_split',
      negativeSpace: 'laser_solo',
      overheadBeam: [0, 0],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.16, 0.16],
      beamHead: head('fan', 0, 0.44),
      washHead: STATIC_WIDE_WASH,
      laser: 'tunnel',
      laserLevel: [0.46, 0.56],
      laserColorMode: 'dual',
      laserBeamCount: 14,
      laserSpeed: 0.20,
      blinderPeak: 0,
      motor: 'high',
      motorSpeed: 0.12,
      canopyAscent: [0.08, 0.52],
      haze: [0.52, 0.54],
      smoke: 0,
    }),
    phrase({
      id: 'rebuild-silhouette-layer',
      start: 0.5,
      end: 1,
      palette: 'warm_cool_split',
      negativeSpace: 'layered_contrast',
      overheadBeam: [0.0, 0.58],
      wash: [0, 0],
      floorBeam: [0.0, 0.56],
      led: [0.0, 0.18],
      ledMode: 'tunnel',
      secondaryWalls: 'monochrome_arch',
      scenicGain: [0.0, 0.45],
      zoom: [0.22, 0.14],
      beamHead: head('figure8', 0.125, 0.62),
      washHead: STATIC_WIDE_WASH,
      laser: 'wave',
      laserLevel: [0.56, 0.44],
      laserColorMode: 'dual',
      laserBeamCount: 14,
      laserSpeed: 0.22,
      blinderPeak: 0,
      motor: 'high',
      motorSpeed: 0.14,
      canopyAscent: [0.52, 0.96],
      haze: [0.54, 0.56],
      smoke: 0.04,
    }),
  ]),

  // 9. Second drop (128-139, shipped): Vivid gold/cyan + multi-facet prisms + dual lasers (blinders STILL 0%).
  second: Object.freeze([
    phrase({
      id: 'second-drop-vivid-prisms',
      start: 0,
      end: 1,
      palette: 'vivid_gold_cyan',
      negativeSpace: 'ensemble_held',
      overheadBeam: [0.82, 0.86],
      wash: [0.46, 0.50],
      floorBeam: [0.60, 0.64],
      led: [0.36, 0.40],
      ledMode: 'spectrum',
      secondaryWalls: 'vivid_staged',
      scenicGain: [0.70, 0.78],
      zoom: [0.18, 0.20],
      beamHead: head('sweep', 0.25, 0.82),
      washHead: head('fan', 0.125, 0.82),
      laser: 'starburst',
      laserLevel: [0.50, 0.54],
      laserColorMode: 'dual',
      laserBeamCount: 18,
      laserSpeed: 0.24,
      blinderPeak: 0,
      prism: true,
      motor: 'v_tilt',
      motorSpeed: 0.18,
      haze: [0.54, 0.56],
      smoke: 0.10,
    }),
  ]),

  // 10. Full Spectrum (140-147, shipped): Blinder reveal (140-143) -> 4-bar 100% full-rig full-spectrum climax (144-147)!
  finale: Object.freeze([
    phrase({
      id: 'finale-blinder-reveal',
      start: 0,
      end: 0.5,
      palette: 'vivid_gold_cyan',
      negativeSpace: 'ensemble_held',
      overheadBeam: [0.88, 0.92],
      wash: [0.54, 0.58],
      floorBeam: [0.70, 0.74],
      led: [0.44, 0.48],
      ledMode: 'tour_text',
      secondaryWalls: 'vivid_staged',
      scenicGain: [0.82, 0.90],
      zoom: [0.20, 0.22],
      beamHead: head('circle', 0.25, 0.86),
      washHead: head('circle', 0.125, 0.84),
      laser: 'dual_cones',
      laserLevel: [0.54, 0.58],
      laserColorMode: 'dual',
      laserBeamCount: 18,
      laserSpeed: 0.24,
      blinderPeak: 0.42,
      prism: true,
      motor: 'wave',
      motorSpeed: 0.20,
      haze: [0.56, 0.58],
      smoke: 0.12,
    }),
    phrase({
      id: 'finale-full-spectrum-climax',
      start: 0.5,
      end: 1,
      palette: 'vivid_gold_cyan',
      fullSpectrum: true,
      negativeSpace: 'climax_full',
      overheadBeam: [0.94, 1.0],
      wash: [0.62, 0.70],
      floorBeam: [0.78, 0.85],
      led: [0.54, 0.65],
      ledMode: 'plasma',
      secondaryWalls: 'climax_full',
      scenicGain: [0.94, 1.0],
      zoom: [0.24, 0.28],
      beamHead: head('circle', 0.25, 0.88),
      washHead: head('circle', 0.25, 0.88),
      laser: 'dual_cones',
      laserLevel: [0.58, 0.60],
      laserColorMode: 'rainbow',
      laserBeamCount: 18,
      laserSpeed: 0.26,
      blinderPeak: 0.50,
      blinderCarryOut: 0.68,
      prism: true,
      motor: 'wave',
      motorSpeed: 0.24,
      haze: [0.58, 0.60],
      smoke: 0.18,
      allowCo2Downbeat: true,
    }),
  ]),

  // Synth Finale (48-59, 12 bars): Vivid prisms (48-51) -> Blinder reveal (52-55) -> 4-bar climax (56-59)!
  finale_arc: Object.freeze([
    phrase({
      id: 'synth-finale-vivid-prisms',
      start: 0,
      end: 1 / 3,
      palette: 'vivid_gold_cyan',
      negativeSpace: 'ensemble_held',
      overheadBeam: [0.82, 0.86],
      wash: [0.46, 0.50],
      floorBeam: [0.60, 0.64],
      led: [0.36, 0.40],
      ledMode: 'spectrum',
      secondaryWalls: 'vivid_staged',
      scenicGain: [0.70, 0.78],
      zoom: [0.18, 0.20],
      beamHead: head('sweep', 0.25, 0.82),
      washHead: head('fan', 0.125, 0.82),
      laser: 'starburst',
      laserLevel: [0.50, 0.54],
      laserColorMode: 'dual',
      laserBeamCount: 18,
      laserSpeed: 0.24,
      blinderPeak: 0,
      prism: true,
      motor: 'v_tilt',
      motorSpeed: 0.18,
      haze: [0.54, 0.56],
      smoke: 0.10,
    }),
    phrase({
      id: 'synth-finale-blinder-reveal',
      start: 1 / 3,
      end: 2 / 3,
      palette: 'vivid_gold_cyan',
      negativeSpace: 'ensemble_held',
      overheadBeam: [0.88, 0.92],
      wash: [0.54, 0.58],
      floorBeam: [0.70, 0.74],
      led: [0.44, 0.48],
      ledMode: 'tour_text',
      secondaryWalls: 'vivid_staged',
      scenicGain: [0.82, 0.90],
      zoom: [0.20, 0.22],
      beamHead: head('circle', 0.25, 0.86),
      washHead: head('circle', 0.125, 0.84),
      laser: 'dual_cones',
      laserLevel: [0.54, 0.58],
      laserColorMode: 'dual',
      laserBeamCount: 18,
      laserSpeed: 0.24,
      blinderPeak: 0.42,
      prism: true,
      motor: 'wave',
      motorSpeed: 0.20,
      haze: [0.56, 0.58],
      smoke: 0.12,
    }),
    phrase({
      id: 'synth-finale-full-spectrum-climax',
      start: 2 / 3,
      end: 1,
      palette: 'vivid_gold_cyan',
      fullSpectrum: true,
      negativeSpace: 'climax_full',
      overheadBeam: [0.94, 1.0],
      wash: [0.62, 0.70],
      floorBeam: [0.78, 0.85],
      led: [0.54, 0.65],
      ledMode: 'plasma',
      secondaryWalls: 'climax_full',
      scenicGain: [0.94, 1.0],
      zoom: [0.24, 0.28],
      beamHead: head('circle', 0.25, 0.88),
      washHead: head('circle', 0.25, 0.88),
      laser: 'dual_cones',
      laserLevel: [0.58, 0.60],
      laserColorMode: 'rainbow',
      laserBeamCount: 18,
      laserSpeed: 0.26,
      blinderPeak: 0.50,
      blinderCarryOut: 0.68,
      prism: true,
      motor: 'wave',
      motorSpeed: 0.24,
      haze: [0.58, 0.60],
      smoke: 0.18,
      allowCo2Downbeat: true,
    }),
  ]),

  // 11. End Transmission / Curtain Call: Intentional rock-button release on beat 1 —
  // lasers & floor cut cleanly while the warm tungsten blinder carries seamlessly from 0.34 -> 0,
  // then washes/LED shed and the rig strips back to the exact 2 opening tungsten beams -> black.
  outro: Object.freeze([
    phrase({
      id: 'outro-shed-layers',
      start: 0,
      end: 0.3,
      palette: 'tungsten_mono',
      negativeSpace: 'outro_shed_to_quad',
      overheadBeam: [0.44, 0.30],
      wash: [0.16, 0],
      floorBeam: [0, 0],
      led: [0.14, 0],
      ledMode: 'tour_text',
      secondaryWalls: 'header_only',
      scenicGain: [0.35, 0],
      zoom: [0.24, 0.20],
      beamHead: head('fan', 0, 0.46),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      blinderDecayFrom: 0.34,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.82, 0.52],
      haze: [0.48, 0.44],
      smoke: 0,
    }),
    phrase({
      id: 'outro-narrow-to-pair',
      start: 0.3,
      end: 0.6,
      palette: 'tungsten_mono',
      negativeSpace: 'outro_shed_to_pair',
      overheadBeam: [0.30, 0.22],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.20, 0.16],
      beamHead: head('fan', 0, 0.38),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.52, 0.20],
      haze: [0.44, 0.40],
      smoke: 0,
    }),
    phrase({
      id: 'outro-resolve-to-black',
      start: 0.6,
      end: 1,
      palette: 'tungsten_mono',
      negativeSpace: 'overhead_pair',
      overheadBeam: [0.22, 0],
      wash: [0, 0],
      floorBeam: [0, 0],
      led: [0, 0],
      ledMode: 'tunnel',
      secondaryWalls: 'off',
      scenicGain: [0, 0],
      zoom: [0.16, 0.14],
      beamHead: head('fan', 0, 0.34),
      washHead: STATIC_WIDE_WASH,
      laserLevel: [0, 0],
      laserColorMode: 'primary',
      laserBeamCount: 8,
      laserSpeed: 0.14,
      blinderPeak: 0,
      motor: 'low',
      motorSpeed: 0.10,
      canopyAscent: [0.20, 0.08],
      haze: [0.40, 0.36],
      smoke: 0,
    }),
  ]),
});

export function resolveDemoLookKey(pos: DemoPosition): DemoLookKey {
  if (pos.sectionId === 'groove') {
    return pos.isOpeningTransition ? 'opening_groove' : 'groove';
  }
  if (pos.sectionId === 'build') {
    if (pos.followsOpeningIntro) return 'rising';
    return pos.sectionIndex <= 2 ? 'build_solo' : 'lift';
  }
  if (pos.sectionId === 'drop') {
    if (pos.roleOccurrence <= 1) {
      return pos.sectionIndex <= 2 ? 'kick' : 'first_drop';
    }
    if (pos.roleOccurrence === 2) {
      return pos.sectionBars >= 24 ? 'main' : 'second';
    }
    return 'second';
  }
  if (pos.sectionId === 'finale') {
    return pos.sectionBars >= 12 ? 'finale_arc' : 'finale';
  }
  return pos.sectionId;
}

/**
 * Evaluate classic DWE tungsten filament blinder swell:
 * smooth ~2-beat attack -> warm glowing hold -> amber-drifting filament decay
 * (or smooth carry-out tail when handing off directly into Outro's tungsten decay).
 */
function tungstenBlinderEnvelope(
  stepInPhrase: number,
  phraseSteps: number,
  carryOut = 0,
): number {
  if (phraseSteps <= 0 || stepInPhrase < 0) return 0;
  const attackEnd = Math.min(8, phraseSteps * 0.15);
  if (carryOut > 0) {
    const holdEnd = phraseSteps * 0.72;
    if (stepInPhrase < attackEnd) return smoothstep(stepInPhrase, 0, attackEnd);
    if (stepInPhrase < holdEnd) return 1;
    return lerp(1, carryOut, smoothstep(stepInPhrase, holdEnd, phraseSteps));
  }
  const holdEnd = Math.min(28, phraseSteps * 0.45);
  const decayEnd = Math.min(52, phraseSteps * 0.85);
  if (stepInPhrase < attackEnd) {
    return smoothstep(stepInPhrase, 0, attackEnd);
  }
  if (stepInPhrase < holdEnd) {
    return 1;
  }
  if (stepInPhrase < decayEnd) {
    const d = 1 - smoothstep(stepInPhrase, holdEnd, decayEnd);
    return d * d;
  }
  return 0;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function resolveDemoPhrase(pos: DemoPosition): ResolvedDemoPhrase {
  const key = resolveDemoLookKey(pos);
  const phrases = DEMO_SHOW_PHRASES[key];
  const progress = Math.max(0, Math.min(1, finiteOr(pos.sectionProgress, 0)));

  let activePhrase = phrases[phrases.length - 1];
  for (let i = 0; i < phrases.length; i++) {
    const candidate = phrases[i];
    if (progress < candidate.end || i === phrases.length - 1) {
      activePhrase = candidate;
      break;
    }
  }

  const span = Math.max(1e-6, activePhrase.end - activePhrase.start);
  const localProgress = Math.max(0, Math.min(1, (progress - activePhrase.start) / span));
  const localEase = localProgress * localProgress * (3 - 2 * localProgress);

  const safeSectionBars = Math.max(1, finiteOr(pos.sectionBars, 1));
  const sectionSteps = Math.max(16, safeSectionBars * 16);
  const fallbackStepInSection = finiteOr(pos.barInSection, 0) * 16 + finiteOr(pos.stepInBar, 0);
  const stepInSection = Math.max(0, Math.min(sectionSteps, finiteOr(pos.stepInSection, fallbackStepInSection)));
  const phraseStartStep = activePhrase.start * sectionSteps;
  const phraseSteps = Math.max(1, span * sectionSteps);
  const stepInPhrase = Math.max(0, Math.min(phraseSteps, stepInSection - phraseStartStep));

  const paletteId: DemoPaletteId = activePhrase.paletteShiftToSteel && localProgress < 0.35
    ? 'tungsten_mono'
    : activePhrase.palette;
  const [primaryColor, accentColor] = DEMO_PALETTES[paletteId];

  const active = !pos.beforeDownbeat && !pos.finished;

  // Opening intro obeys the 2-bar blackout (step 32) then blossoms smoothly over bars 2..4.
  const openingStep = Math.max(0, finiteOr(pos.openingStep, finiteOr(pos.step, 0)));
  const isOpeningIntro = key === 'intro' && (pos.isOpening ?? pos.sectionIndex === 0);
  const introStep = isOpeningIntro ? openingStep : (stepInSection * 128) / sectionSteps;
  const openingGain = activePhrase.openingReveal
    ? smoothstep(introStep, DEMO_BLACKOUT_STEPS, 64)
    : 1;

  // Smooth internal phrase entry/exit fades keep subtractive hand-offs crisp with zero pops.
  const fadeIn = activePhrase.fadeInSteps
    ? smoothstep(stepInPhrase, 0, Math.min(activePhrase.fadeInSteps, phraseSteps * 0.45))
    : 1;
  const fadeOut = activePhrase.fadeOutSteps
    ? 1 - smoothstep(stepInPhrase, Math.max(0, phraseSteps - activePhrase.fadeOutSteps), phraseSteps)
    : 1;
  const preDropBreath = activePhrase.preDropBreath
    ? 1 - 0.92 * smoothstep(stepInSection, sectionSteps - 4, sectionSteps - 0.25)
    : 1;

  const envelope = active ? openingGain * fadeIn * fadeOut * preDropBreath : 0;

  const overheadBeamLevel = activePhrase.openingReveal
    ? activePhrase.overheadBeam[1] * envelope
    : lerp(activePhrase.overheadBeam[0], activePhrase.overheadBeam[1], localEase) * envelope;
  const floorBeamLevel = lerp(activePhrase.floorBeam[0], activePhrase.floorBeam[1], localEase) * envelope;
  const beamBusLevel = Math.max(overheadBeamLevel, floorBeamLevel);
  const washLevel = lerp(activePhrase.wash[0], activePhrase.wash[1], localEase) * envelope;
  const ledLevel = lerp(activePhrase.led[0], activePhrase.led[1], localEase) * envelope;
  const laserLevel = active && activePhrase.laser
    ? lerp(activePhrase.laserLevel[0], activePhrase.laserLevel[1], localEase) * fadeIn * fadeOut * preDropBreath
    : 0;

  let blinderLevel = 0;
  if (active && activePhrase.blinderPeak > 0) {
    blinderLevel = Math.min(
      XR_SHOW_MAX_BLINDER,
      activePhrase.blinderPeak * tungstenBlinderEnvelope(stepInPhrase, phraseSteps, activePhrase.blinderCarryOut ?? 0),
    );
  } else if (active && activePhrase.blinderDecayFrom && activePhrase.blinderDecayFrom > 0) {
    const tail = 1 - smoothstep(localProgress, 0, 0.72);
    blinderLevel = Math.min(XR_SHOW_MAX_BLINDER, activePhrase.blinderDecayFrom * tail * tail);
  }

  const scenicGain = active
    ? lerp(activePhrase.scenicGain[0], activePhrase.scenicGain[1], localEase) * fadeIn * fadeOut * preDropBreath
    : 0;
  const hazeScale = activePhrase.openingReveal ? smoothstep(introStep, DEMO_BLACKOUT_STEPS, 48) : 1;
  const hazeLevel = lerp(activePhrase.haze[0], activePhrase.haze[1], localEase) * hazeScale;
  const smokeLevel = active ? activePhrase.smoke * fadeIn * fadeOut : 0;
  const zoom = lerp(activePhrase.zoom[0], activePhrase.zoom[1], localEase);
  const canopyAscent = activePhrase.canopyAscent
    ? lerp(activePhrase.canopyAscent[0], activePhrase.canopyAscent[1], localEase)
    : null;

  return {
    key,
    phrase: activePhrase,
    localProgress,
    localEase,
    stepInPhrase,
    phraseSteps,
    primaryColor,
    accentColor,
    overheadBeamLevel,
    floorBeamLevel,
    beamBusLevel,
    washLevel,
    ledLevel,
    laserLevel,
    blinderLevel,
    scenicGain,
    hazeLevel,
    smokeLevel,
    zoom,
    canopyAscent,
  };
}

export function resolveHeadSpec(
  spec: DemoHeadSpec,
  primaryColor: string,
  accentColor: string,
  signalTower: boolean,
): Partial<HeadLook> {
  return {
    movementMode: spec.movementMode,
    movementSpeed: spec.movementSpeed,
    movementSpread: spec.movementSpread,
    manualPan: spec.manualPan ?? 0,
    manualTilt: spec.manualTilt ?? 0,
    focusMarkId: signalTower && spec.signalTowerFocusMarkId ? spec.signalTowerFocusMarkId : null,
    primaryColor,
    accentColor,
    colorSplitMode: 'solid',
  };
}

/**
 * Pure XR comfort & safety clamp reused by both the Signal Tower XR show and
 * Sprint 4 custom-stage user cues. Enforces zero strobe, zero audience laser scan,
 * capped blinder level (<= 0.55), CO2 jets off, and no LED strobe_bars mode.
 */
export function clampXrShowState(state: ShowState): ShowState {
  const safeBlinder = Number.isFinite(state.blinderLevel)
    ? Math.max(0, Math.min(XR_SHOW_MAX_BLINDER, state.blinderLevel))
    : 0;
  const safeSmoke = Number.isFinite(state.atmo.smokeOutput)
    ? Math.max(0, Math.min(XR_SHOW_MAX_SMOKE, state.atmo.smokeOutput))
    : 0;
  const safeLedSpeed = Number.isFinite(state.led.speed)
    ? Math.max(0, Math.min(XR_SHOW_MAX_LED_SPEED, state.led.speed))
    : 0;
  const safeLedMode: LedVisualMode = state.led.visualMode === 'strobe_bars'
    ? 'spectrum'
    : state.led.visualMode;

  return {
    ...state,
    autoDirector: false,
    audioMap: undefined,
    strobeRate: 0,
    blinderLevel: safeBlinder,
    laser: {
      ...state.laser,
      strobe: 0,
      audienceScan: false,
    },
    atmo: {
      ...state.atmo,
      smokeOutput: safeSmoke,
      co2Active: false,
      co2AutoOnDrop: false,
    },
    led: {
      ...state.led,
      visualMode: safeLedMode,
      speed: safeLedSpeed,
    },
  };
}
