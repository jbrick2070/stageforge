import type { DemoPosition } from './demoShow';
import type {
  HeadLook,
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

export type DemoPaletteId = 'warm_steel' | 'ice_indigo' | 'gold_ice';

/**
 * Three disciplined two-color concert palettes across the entire demo show.
 * Zero rainbow soup; beams and washes separate cleanly on primary vs accent.
 */
export const DEMO_PALETTES: Readonly<Record<DemoPaletteId, readonly [string, string]>> = Object.freeze({
  warm_steel: Object.freeze(['#ffad5c', '#4c8cff'] as const),
  ice_indigo: Object.freeze(['#38d9ff', '#2e47b8'] as const),
  gold_ice: Object.freeze(['#ffb84d', '#5ee7ff'] as const),
});

export type DemoLookKey =
  | 'intro'
  | 'rising'
  | 'kick'
  | 'groove'
  | 'lift'
  | 'main'
  | 'breakdown'
  | 'rebuild'
  | 'second'
  | 'finale'
  | 'outro';

export type NegativeSpaceProfile =
  | 'sparse_intro'
  | 'verse_sparse'
  | 'breakdown_minimal'
  | 'build_progressive'
  | 'chorus_full'
  | 'outro_resolve';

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

export interface DemoShowLook {
  readonly key: DemoLookKey;
  readonly palette: DemoPaletteId;
  readonly beamLevel: readonly [number, number];
  readonly washLevel: readonly [number, number];
  readonly zoom: readonly [number, number];
  readonly beam: DemoHeadSpec;
  readonly beamSecondHalf?: DemoHeadSpec;
  readonly wash: DemoHeadSpec;
  readonly washSecondHalf?: DemoHeadSpec;
  readonly negativeSpace: NegativeSpaceProfile;
  readonly motor: MotorMode;
  readonly motorSecondHalf?: MotorMode;
  readonly motorSpeed: number;
  readonly screen: LedVisualMode;
  readonly screenSecondHalf?: LedVisualMode;
  readonly screenBrightnessScale: number;
  /** Defined ONLY for drop and finale sections. */
  readonly laser?: LaserPattern;
  readonly laserSecondHalf?: LaserPattern;
  readonly laserLevel: readonly [number, number];
  readonly laserSpeed: number;
  /** Smooth downbeat phrase swell peak (always <= XR_SHOW_MAX_BLINDER). */
  readonly blinderPeak: number;
  readonly prism?: boolean | 'secondHalf';
  readonly haze: readonly [number, number];
  readonly smoke: number;
  /** Main-app Signal Tower downbeat CO2 accent; stripped by clampXrShowState in XR. */
  readonly allowCo2Downbeat?: boolean;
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

function freezeLook(def: DemoShowLook): DemoShowLook {
  return Object.freeze(def);
}

/**
 * Single shared concert-LD look table driving BOTH the main studio demo and `xr-show.html`.
 * Every section holds intentional architectural geometry for 4-8+ bars, enforces negative space
 * in verses/breakdowns, reserves lasers strictly for drops/finale, and keeps strobe at zero.
 */
export const DEMO_SHOW_LOOKS: Readonly<Record<DemoLookKey, DemoShowLook>> = Object.freeze({
  intro: freezeLook({
    key: 'intro',
    palette: 'warm_steel',
    beamLevel: [0, 0.44],
    washLevel: [0, 0.18],
    zoom: [0.18, 0.30],
    beam: head('fan', 0, 0.48),
    wash: head('fan', 0, 0.66),
    negativeSpace: 'sparse_intro',
    motor: 'low',
    motorSpeed: 0.14,
    screen: 'cybergrid',
    screenBrightnessScale: 0.25,
    laserLevel: [0, 0],
    laserSpeed: 0.16,
    blinderPeak: 0,
    haze: [0.42, 0.48],
    smoke: 0,
  }),
  rising: freezeLook({
    key: 'rising',
    palette: 'warm_steel',
    beamLevel: [0.36, 0.70],
    washLevel: [0.18, 0.34],
    zoom: [0.38, 0.16],
    beam: head('sweep', 0.125, 0.58),
    wash: head('fan', 0, 0.62),
    negativeSpace: 'build_progressive',
    motor: 'high',
    motorSpeed: 0.18,
    screen: 'cybergrid',
    screenBrightnessScale: 0.52,
    laserLevel: [0, 0],
    laserSpeed: 0.18,
    blinderPeak: 0,
    haze: [0.46, 0.52],
    smoke: 0.05,
  }),
  kick: freezeLook({
    key: 'kick',
    palette: 'warm_steel',
    beamLevel: [0.88, 0.82],
    washLevel: [0.54, 0.50],
    zoom: [0.20, 0.22],
    beam: head('fan', 0, 0.78),
    beamSecondHalf: head('fan', 0.125, 0.86),
    wash: head('fan', 0, 0.80),
    negativeSpace: 'chorus_full',
    motor: 'v_tilt',
    motorSecondHalf: 'wave',
    motorSpeed: 0.22,
    screen: 'spectrum',
    screenSecondHalf: 'tour_text',
    screenBrightnessScale: 0.68,
    laser: 'dual_cones',
    laserLevel: [0.42, 0.54],
    laserSpeed: 0.22,
    blinderPeak: 0.38,
    haze: [0.52, 0.56],
    smoke: 0.16,
    allowCo2Downbeat: true,
  }),
  groove: freezeLook({
    key: 'groove',
    palette: 'ice_indigo',
    beamLevel: [0.48, 0.56],
    washLevel: [0.26, 0.34],
    zoom: [0.28, 0.26],
    beam: head('fan', 0, 0.56),
    beamSecondHalf: head('circle', 0.125, 0.68),
    wash: head('manual', 0, 0.48, { manualPan: 0, manualTilt: 0.16 }),
    washSecondHalf: head('circle', 0.125, 0.60),
    negativeSpace: 'verse_sparse',
    motor: 'breathe',
    motorSpeed: 0.16,
    screen: 'cybergrid',
    screenSecondHalf: 'mandala',
    screenBrightnessScale: 0.54,
    laserLevel: [0, 0],
    laserSpeed: 0.18,
    blinderPeak: 0,
    prism: 'secondHalf',
    haze: [0.48, 0.52],
    smoke: 0.06,
  }),
  lift: freezeLook({
    key: 'lift',
    palette: 'ice_indigo',
    beamLevel: [0.44, 0.76],
    washLevel: [0.18, 0.32],
    zoom: [0.36, 0.12],
    beam: head('manual', 0, 0.28, {
      manualPan: 0,
      manualTilt: 0.22,
      signalTowerFocusMarkId: 'platform:p-upstage',
    }),
    wash: head('fan', 0, 0.42),
    negativeSpace: 'build_progressive',
    motor: 'high',
    motorSpeed: 0.18,
    screen: 'tunnel',
    screenBrightnessScale: 0.58,
    laserLevel: [0, 0],
    laserSpeed: 0.20,
    blinderPeak: 0,
    prism: true,
    haze: [0.50, 0.56],
    smoke: 0.06,
  }),
  main: freezeLook({
    key: 'main',
    palette: 'gold_ice',
    beamLevel: [0.94, 0.88],
    washLevel: [0.62, 0.56],
    zoom: [0.18, 0.21],
    beam: head('sweep', 0.25, 0.82),
    beamSecondHalf: head('figure8', 0.25, 0.78),
    wash: head('fan', 0, 0.86),
    negativeSpace: 'chorus_full',
    motor: 'v_tilt',
    motorSecondHalf: 'wave',
    motorSpeed: 0.24,
    screen: 'tunnel',
    screenSecondHalf: 'tour_text',
    screenBrightnessScale: 0.72,
    laser: 'tunnel',
    laserSecondHalf: 'wave',
    laserLevel: [0.48, 0.60],
    laserSpeed: 0.26,
    blinderPeak: 0.42,
    prism: 'secondHalf',
    haze: [0.54, 0.58],
    smoke: 0.20,
    allowCo2Downbeat: true,
  }),
  breakdown: freezeLook({
    key: 'breakdown',
    palette: 'ice_indigo',
    beamLevel: [0.18, 0.24],
    washLevel: [0.10, 0.14],
    zoom: [0.44, 0.42],
    beam: head('fan', 0, 0.38),
    wash: head('fan', 0, 0.50),
    negativeSpace: 'breakdown_minimal',
    motor: 'low',
    motorSpeed: 0.14,
    screen: 'plasma',
    screenBrightnessScale: 0.28,
    laserLevel: [0, 0],
    laserSpeed: 0.14,
    blinderPeak: 0,
    haze: [0.44, 0.46],
    smoke: 0.03,
  }),
  rebuild: freezeLook({
    key: 'rebuild',
    palette: 'ice_indigo',
    beamLevel: [0.28, 0.74],
    washLevel: [0.16, 0.36],
    zoom: [0.40, 0.16],
    beam: head('figure8', 0.125, 0.58),
    wash: head('fan', 0, 0.64),
    negativeSpace: 'build_progressive',
    motor: 'high',
    motorSpeed: 0.18,
    screen: 'mandala',
    screenBrightnessScale: 0.56,
    laserLevel: [0, 0],
    laserSpeed: 0.18,
    blinderPeak: 0,
    haze: [0.46, 0.54],
    smoke: 0.05,
  }),
  second: freezeLook({
    key: 'second',
    palette: 'gold_ice',
    beamLevel: [0.92, 0.86],
    washLevel: [0.58, 0.54],
    zoom: [0.18, 0.20],
    beam: head('sweep', 0.25, 0.84),
    wash: head('fan', 0.125, 0.82),
    negativeSpace: 'chorus_full',
    motor: 'v_tilt',
    motorSpeed: 0.24,
    screen: 'spectrum',
    screenBrightnessScale: 0.70,
    laser: 'starburst',
    laserLevel: [0.46, 0.58],
    laserSpeed: 0.26,
    blinderPeak: 0.38,
    prism: true,
    haze: [0.54, 0.58],
    smoke: 0.18,
    allowCo2Downbeat: true,
  }),
  finale: freezeLook({
    key: 'finale',
    palette: 'gold_ice',
    beamLevel: [0.92, 1.0],
    washLevel: [0.64, 0.72],
    zoom: [0.24, 0.28],
    beam: head('circle', 0.25, 0.88),
    wash: head('circle', 0.25, 0.88),
    negativeSpace: 'chorus_full',
    motor: 'wave',
    motorSpeed: 0.24,
    screen: 'tunnel',
    screenSecondHalf: 'tour_text',
    screenBrightnessScale: 0.74,
    laser: 'dual_cones',
    laserLevel: [0.48, 0.60],
    laserSpeed: 0.26,
    blinderPeak: 0.50,
    prism: true,
    haze: [0.56, 0.60],
    smoke: 0.24,
    allowCo2Downbeat: true,
  }),
  outro: freezeLook({
    key: 'outro',
    palette: 'warm_steel',
    beamLevel: [0.52, 0],
    washLevel: [0.28, 0],
    zoom: [0.34, 0.42],
    beam: head('fan', 0, 0.52),
    wash: head('fan', 0, 0.62),
    negativeSpace: 'outro_resolve',
    motor: 'breathe',
    motorSpeed: 0.14,
    screen: 'tour_text',
    screenBrightnessScale: 0.50,
    laserLevel: [0, 0],
    laserSpeed: 0.14,
    blinderPeak: 0,
    haze: [0.48, 0.38],
    smoke: 0,
  }),
});

export function resolveDemoLookKey(pos: DemoPosition): DemoLookKey {
  if (pos.sectionId === 'build') {
    return pos.followsOpeningIntro ? 'rising' : 'lift';
  }
  if (pos.sectionId === 'drop') {
    if (pos.roleOccurrence <= 1) return 'kick';
    return pos.roleOccurrence === 2 ? 'main' : 'second';
  }
  return pos.sectionId;
}

export function resolveDemoLook(pos: DemoPosition): DemoShowLook {
  return DEMO_SHOW_LOOKS[resolveDemoLookKey(pos)];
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
