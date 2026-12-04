import { SIGNAL_TOWER, signalTowerLaser } from './signalTower';
import type { DemoPosition, DemoSectionId } from './demoShow';
import {
  DEMO_BLACKOUT_STEPS,
  DEMO_PALETTES,
  XR_SHOW_MAX_BLINDER,
  resolveDemoLook,
  resolveHeadSpec,
} from './demoLooks';
import type { CameraPreset, ShowState } from '../types/show';

export { DEMO_BLACKOUT_STEPS };

const signalTowerCameras: Partial<Record<DemoSectionId, CameraPreset>> = {
  groove: 'stage_side', drop: 'wide_arena', breakdown: 'front_row', rebuild: 'stage_side', finale: 'wide_arena',
};

export function signalTowerCamera(position: DemoPosition): CameraPreset {
  if (position.sectionId === 'drop' && position.roleOccurrence === 3) return 'overhead';
  return position.isOpeningTransition ? 'foh' : signalTowerCameras[position.sectionId] ?? 'foh';
}

export function isDemoOpeningBlack(position: DemoPosition | undefined | null): boolean {
  return !!position && (position.beforeDownbeat || position.openingStep <= DEMO_BLACKOUT_STEPS);
}

export function demoFade(step: number, startStep: number, endStep: number): number {
  if (endStep <= startStep) return step >= endStep ? 1 : 0;
  const t = Math.max(0, Math.min(1, (step - startStep) / (endStep - startStep)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Signal Tower motorized canopy hoist positions for breakdown/rebuild (only used when isSignalTower is true). */
export function signalTowerCanopyTargets(ascent: number): ShowState['motors']['podTargets'] {
  const clamped = Math.max(0, Math.min(1, ascent));
  return Object.fromEntries(SIGNAL_TOWER.trussPods.map(pod => {
    const bottom = pod.id === 'pod-halo' ? 0 : pod.id === 'pod-skyline' ? 0.28 : 0.14;
    const tilt = pod.x < -1 ? 0.36 : pod.x > 1 ? -0.36 : 0;
    return [pod.id, { height: bottom + (1 - bottom) * clamped, tilt: tilt * (1 - clamped) }];
  }));
}

// The director owns show fixtures. The operator keeps the master, blackout, camera and media.
// Section timing metadata (sectionBars, stepInSection, openingStep, beforeDownbeat) is carried on `pos` by getDemoPosition().
export function applyDemoLighting(state: ShowState, pos: DemoPosition, signalTower = false): ShowState {
  const id = pos.sectionId;
  const look = resolveDemoLook(pos);
  const [primaryColor, accentColor] = DEMO_PALETTES[look.palette];

  if (pos.beforeDownbeat) {
    const beamGroup = resolveHeadSpec(look.beam, primaryColor, accentColor, signalTower);
    const washGroup = resolveHeadSpec(look.wash, accentColor, primaryColor, false);
    const opening: ShowState = {
      ...state,
      movingGroups: { beam: beamGroup, wash: washGroup },
      primaryColor,
      accentColor,
      colorSplitMode: 'solid',
      beamIntensity: 0,
      washIntensity: 0,
      beamZoom: look.zoom[0],
      movementMode: look.beam.movementMode,
      movementSpeed: look.beam.movementSpeed,
      movementSpread: look.beam.movementSpread,
      manualPan: look.beam.manualPan ?? 0,
      manualTilt: look.beam.manualTilt ?? 0,
      focusMarkId: null,
      goboPrism: false,
      strobeRate: 0,
      blinderLevel: 0,
      laser: {
        enabled: false,
        intensity: 0,
        pattern: look.laser ?? 'horizon',
        colorMode: 'dual',
        beamCount: 16,
        spreadX: 0.52,
        spreadY: 0.34,
        speed: look.laserSpeed,
        tilt: 0.20,
        rotation: 0.20,
        strobe: 0,
        audienceScan: false,
      },
      motors: { ...state.motors, mode: look.motor, speed: look.motorSpeed, podTargets: {} },
      atmo: { ...state.atmo, hazeLevel: 0, smokeOutput: 0, co2Active: false, co2AutoOnDrop: false },
      led: {
        ...state.led,
        enabled: false,
        visualMode: look.screen,
        brightness: 0,
        speed: 0.12,
        ...(signalTower ? { tourText: 'SIGNAL TOWER // LIVE FEED' } : {}),
      },
    };
    if (signalTower) opening.laser = signalTowerLaser(opening.laser);
    return opening;
  }

  const active = !pos.finished;
  const progress = Math.max(0, Math.min(1, pos.sectionProgress));
  const ease = progress * progress * (3 - 2 * progress);
  const halfway = progress >= 0.5;
  const intro = id === 'intro';
  const groove = id === 'groove';
  const lift = id === 'build' || id === 'rebuild';
  const openingStep = pos.openingStep ?? pos.step;
  const stepInSection = pos.stepInSection ?? (pos.barInSection * 16 + pos.stepInBar);
  const sectionSteps = Math.max(16, pos.sectionBars * 16);
  const isOpeningIntro = intro && (pos.isOpening ?? pos.sectionIndex === 0);
  const isOpeningGroove = groove && (pos.isOpeningTransition ?? (pos.sectionIndex === 1 && openingStep < 1_000_000));
  const introStep = isOpeningIntro ? openingStep : (stepInSection * 128) / sectionSteps;
  const wingFade = demoFade(introStep, 64, 128);
  const washFade = demoFade(introStep, 96, 128);
  const ledFade = isOpeningIntro || isOpeningGroove ? demoFade(openingStep, 128, 224) : 1;

  // Smooth continuous 1-beat pre-drop breath dip instead of an abrupt 4 Hz step.
  const preDropDip = lift
    ? 1 - 0.88 * demoFade(stepInSection, sectionSteps - 4, sectionSteps - 0.5)
    : 1;

  const rawBeam = intro
    ? 0.30 * demoFade(introStep, DEMO_BLACKOUT_STEPS, 56) + 0.14 * wingFade
    : lerp(look.beamLevel[0], look.beamLevel[1], ease);
  const rawWash = intro
    ? look.washLevel[1] * washFade
    : lerp(look.washLevel[0], look.washLevel[1], ease);

  const beamIntensity = active ? rawBeam * preDropDip : 0;
  const washIntensity = active ? rawWash * preDropDip : 0;
  const beamZoom = lerp(look.zoom[0], look.zoom[1], ease);

  const beamSpec = halfway && look.beamSecondHalf ? look.beamSecondHalf : look.beam;
  const washSpec = halfway && look.washSecondHalf ? look.washSecondHalf : look.wash;
  const beamGroup = resolveHeadSpec(beamSpec, primaryColor, accentColor, signalTower);
  const washGroup = resolveHeadSpec(washSpec, accentColor, primaryColor, false);

  // Lasers are strictly reserved for drops and finale (never verses, builds, or breakdowns).
  const laserPattern = halfway && look.laserSecondHalf ? look.laserSecondHalf : look.laser;
  const laserIntensity = active && laserPattern
    ? lerp(look.laserLevel[0], look.laserLevel[1], ease) * preDropDip
    : 0;
  const baseLaser: ShowState['laser'] = {
    enabled: laserIntensity > 0,
    intensity: laserIntensity,
    pattern: laserPattern ?? 'horizon',
    colorMode: 'dual',
    beamCount: id === 'finale' || id === 'drop' ? 18 : 16,
    spreadX: laserPattern ? 0.82 : 0.52,
    spreadY: 0.34,
    speed: look.laserSpeed,
    tilt: 0.20,
    rotation: 0.22,
    strobe: 0,
    audienceScan: false,
  };
  const laser = signalTower ? signalTowerLaser(baseLaser) : baseLaser;

  // Smooth downbeat phrase swell for warm blinders (never abrupt, always <= 0.55).
  const phraseStartStep = Math.floor(pos.barInSection / 8) * 128;
  const stepInPhrase = stepInSection - phraseStartStep;
  const blinderEnv = look.blinderPeak > 0 && stepInPhrase >= 0 && stepInPhrase < 10
    ? demoFade(stepInPhrase, 0, 2) * (1 - demoFade(stepInPhrase, 2, 10))
    : 0;
  const blinderLevel = active ? Math.min(XR_SHOW_MAX_BLINDER, look.blinderPeak * blinderEnv) : 0;

  const goboPrism = look.prism === true || (look.prism === 'secondHalf' && halfway);

  let motorMode = halfway && look.motorSecondHalf ? look.motorSecondHalf : look.motor;
  let podTargets: ShowState['motors']['podTargets'] = {};
  if (signalTower && (id === 'breakdown' || id === 'rebuild')) {
    motorMode = 'manual';
    podTargets = signalTowerCanopyTargets(id === 'rebuild' ? ease : 0);
  }

  let visualMode = halfway && look.screenSecondHalf ? look.screenSecondHalf : look.screen;
  if (look.key === 'kick') {
    visualMode = pos.barInSection >= 4 ? 'tour_text' : 'spectrum';
  }
  const ledGate = isOpeningIntro || isOpeningGroove ? ledFade : intro ? 0 : 1;
  const ledBrightness = active ? rawBeam * look.screenBrightnessScale * ledGate : 0;
  const ledEnabled = active && !intro && (!isOpeningGroove || ledFade > 0) && ledBrightness > 0;

  const hazeLevel = lerp(look.haze[0], look.haze[1], ease) * (intro ? demoFade(introStep, DEMO_BLACKOUT_STEPS, 48) : 1);
  const smokeOutput = active ? look.smoke * (isOpeningGroove ? ledFade : 1) : 0;
  const co2Active = Boolean(active && signalTower && look.allowCo2Downbeat && stepInSection < 12);

  const tourText = signalTower
    ? (id === 'outro' ? 'SIGNAL TOWER // END TRANSMISSION'
      : id === 'finale' ? 'SIGNAL TOWER // FULL SPECTRUM' : 'SIGNAL TOWER // LIVE FEED')
    : state.led.tourText;

  return {
    ...state,
    movingGroups: { beam: beamGroup, wash: washGroup },
    primaryColor,
    accentColor,
    colorSplitMode: 'solid',
    beamIntensity,
    washIntensity,
    beamZoom,
    movementMode: beamSpec.movementMode,
    movementSpeed: beamSpec.movementSpeed,
    movementSpread: beamSpec.movementSpread,
    manualPan: beamSpec.manualPan ?? 0,
    manualTilt: beamSpec.manualTilt ?? 0,
    focusMarkId: null,
    goboPrism,
    strobeRate: 0,
    blinderLevel,
    laser,
    motors: { ...state.motors, mode: motorMode, speed: look.motorSpeed, podTargets },
    atmo: {
      ...state.atmo,
      hazeLevel,
      smokeOutput,
      co2Active,
      co2AutoOnDrop: false,
    },
    led: {
      ...state.led,
      enabled: ledEnabled,
      visualMode,
      brightness: ledBrightness,
      speed: 0.10 + rawBeam * 0.24,
      tourText,
    },
  };
}
