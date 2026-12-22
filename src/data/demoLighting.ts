import { isSignalTower, SIGNAL_TOWER, signalTowerLaser } from './signalTower';
import { OPENING_DONE_STEP, type DemoPosition, type DemoSectionId } from './demoShow';
import {
  DEMO_BLACKOUT_STEPS,
  resolveHeadSpec,
} from './demoLooks';
import { isEasyStageRig, resolveActiveDemoPhrase } from './concertLighting';
import type { CameraPreset, RigConfig, ShowState } from '../types/show';

export { DEMO_BLACKOUT_STEPS };

const signalTowerCameras: Partial<Record<DemoSectionId, CameraPreset>> = {
  groove: 'stage_side', drop: 'wide_arena', breakdown: 'front_row', rebuild: 'stage_side', finale: 'wide_arena',
};

export function signalTowerCamera(position: DemoPosition): CameraPreset {
  if (position.sectionId === 'drop' && position.roleOccurrence === 3) return 'overhead';
  return position.isOpeningTransition ? 'foh' : signalTowerCameras[position.sectionId] ?? 'foh';
}

const detroitCameras: Readonly<Record<string, Readonly<Record<string, CameraPreset>>>> = Object.freeze({
  'detroit-act-1': Object.freeze({ 'Mirror Ball': 'wide_arena', 'Phone Stars': 'wide_arena', 'Second Wave': 'wide_arena' }),
  'detroit-act-2': Object.freeze({ 'Laser Tunnel': 'wide_arena', 'Detroit Peak': 'wide_arena', 'Warehouse Drop': 'stage_side', 'Concrete Drive': 'stage_side', 'Pressure Rise': 'front_row', 'Reset Pull': 'front_row', 'Final Climb': 'front_row' }),
  'detroit-act-3': Object.freeze({ 'Neon Chorus': 'wide_arena', 'Crowd Climb': 'wide_arena', 'Last Call': 'wide_arena', 'Mall Floor': 'stage_side', 'Guitar Break': 'stage_side', 'Bridge Lift': 'front_row' }),
  'detroit-act-5': Object.freeze({ 'Mainstage Drive': 'wide_arena', 'Laser Sweep': 'wide_arena', 'Movement Peak': 'wide_arena', 'Overdrive': 'wide_arena', 'Mega Climax': 'wide_arena', 'Skyline Breath': 'front_row', 'Dark Horizon': 'front_row', 'Final Lift': 'front_row' }),
  'detroit-act-6': Object.freeze({ 'Hits the Floor': 'wide_arena', 'Midnight Blues': 'wide_arena', 'Deep Ride': 'wide_arena', 'Arena Finale': 'wide_arena', 'Solo Beam': 'front_row' }),
});

export function detroitActCamera(position: DemoPosition): CameraPreset {
  return detroitCameras[position.lightingProfileId ?? '']?.[position.label] ?? 'foh';
}

export function easyShowPosition(pos: DemoPosition): DemoPosition {
  return {
    ...pos,
    beforeDownbeat: false,
    openingStep: OPENING_DONE_STEP,
    isOpening: false,
    followsOpeningIntro: false,
    isOpeningTransition: false,
  };
}

export function isDemoOpeningBlack(position: DemoPosition | undefined | null, rig?: Pick<RigConfig, 'name'> | null): boolean {
  if (position && isEasyStageRig(rig) && !position.lightingProfileId) return false;
  return !!position && (position.beforeDownbeat || position.openingStep <= DEMO_BLACKOUT_STEPS);
}

export function demoFade(step: number, startStep: number, endStep: number): number {
  if (endStep <= startStep) return step >= endStep ? 1 : 0;
  const t = Math.max(0, Math.min(1, (step - startStep) / (endStep - startStep)));
  return t * t * (3 - 2 * t);
}

/** Signal Tower motorized canopy hoist positions across the letterbox-to-apex concert arc. */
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
let demoCalm = false;

export function setDemoCalm(on: boolean): void {
  demoCalm = on;
}

// Pass the rig (not just the Signal Tower flag) so a named Easy Build stage keeps its name on the wall.
export function applyDemoLighting(
  state: ShowState,
  pos: DemoPosition,
  signalTowerOrRig: boolean | RigConfig | null | undefined = false,
): ShowState {
  const rig = signalTowerOrRig && typeof signalTowerOrRig === 'object' ? signalTowerOrRig : null;
  const signalTower = rig ? isSignalTower(rig) : signalTowerOrRig === true;
  const easy = isEasyStageRig(rig) && !pos.lightingProfileId;
  const p = easy ? easyShowPosition(pos) : pos;
  const resolved = resolveActiveDemoPhrase(p, easy);
  const { phrase } = resolved;
  const primaryColor = easy ? state.primaryColor : resolved.primaryColor;
  const accentColor = easy ? state.accentColor : resolved.accentColor;
  const calmScale = demoCalm ? 0.6 : 1;
  const calmGroup = <T extends { movementSpeed?: number }>(group: T): T => (
    demoCalm ? { ...group, movementSpeed: (group.movementSpeed ?? 0) * calmScale } : group
  );
  const beamGroup = calmGroup(resolveHeadSpec(phrase.beamHead, primaryColor, accentColor, signalTower));
  const washGroup = calmGroup(resolveHeadSpec(phrase.washHead, accentColor, primaryColor, false));
  const moveSpeed = phrase.beamHead.movementSpeed * calmScale;
  // App feeds this function's output back in as the next frame's state, so with a rig the choice comes
  // from the rig and the name text, never from led.visualMode (that latched the wall on text after the
  // first tour_text phrase). 'Easy Build stage' is the rig name buildRigFromRecipe() gives (easyBuild.ts).
  // Callers that pass only the Signal Tower flag (the frozen StageEngine) render from App's state, not
  // their own output, so following its visualMode there is safe and mirrors App's choice.
  const keepCustomTourText =
    !phrase.tourTextOverride
    && !signalTower
    && (rig ? isEasyStageRig(rig) : state.led.visualMode === 'tour_text')
    && Boolean(state.led.tourText.trim())
    && state.led.tourText !== 'STAGEFORGE // WORLD TOUR';
  const ledVisualMode = keepCustomTourText ? 'tour_text' : phrase.ledMode;

  if (p.beforeDownbeat) {
    const openingTourText = phrase.tourTextOverride
      ? phrase.tourTextOverride
      : signalTower
        ? 'SIGNAL TOWER // LIVE FEED'
        : state.led.tourText;
    const opening: ShowState = {
      ...state,
      movingGroups: { beam: beamGroup, wash: washGroup },
      primaryColor,
      accentColor,
      colorSplitMode: phrase.colorSplitMode ?? 'solid',
      beamIntensity: 0,
      washIntensity: 0,
      beamZoom: phrase.zoom[0],
      movementMode: phrase.beamHead.movementMode,
      movementSpeed: moveSpeed,
      movementSpread: phrase.beamHead.movementSpread,
      manualPan: phrase.beamHead.manualPan ?? 0,
      manualTilt: phrase.beamHead.manualTilt ?? 0,
      focusMarkId: null,
      goboPrism: false,
      strobeRate: 0,
      blinderLevel: 0,
      laser: {
        enabled: false,
        intensity: 0,
        pattern: phrase.laser ?? 'horizon',
        colorMode: phrase.laserColorMode,
        beamCount: phrase.laserBeamCount,
        spreadX: 0.52,
        spreadY: 0.34,
        speed: phrase.laserSpeed,
        tilt: 0.20,
        rotation: 0.16,
        strobe: 0,
        audienceScan: false,
      },
      motors: {
        ...state.motors,
        mode: signalTower && resolved.canopyAscent !== null ? 'manual' : phrase.motor,
        speed: phrase.motorSpeed,
        podTargets: signalTower && resolved.canopyAscent !== null
          ? signalTowerCanopyTargets(resolved.canopyAscent)
          : {},
      },
      atmo: { ...state.atmo, hazeLevel: 0, smokeOutput: 0, co2Active: false, co2AutoOnDrop: false },
      led: {
        ...state.led,
        enabled: false,
        visualMode: ledVisualMode,
        brightness: 0,
        speed: 0.12,
        tourText: openingTourText,
      },
    };
    if (signalTower) opening.laser = signalTowerLaser(opening.laser);
    return opening;
  }

  const active = !p.finished;
  const laserEnabled = active && resolved.laserLevel > 0 && Boolean(phrase.laser);
  const baseLaser: ShowState['laser'] = {
    enabled: laserEnabled,
    intensity: laserEnabled ? resolved.laserLevel : 0,
    pattern: phrase.laser ?? 'horizon',
    colorMode: phrase.laserColorMode,
    beamCount: phrase.laserBeamCount,
    spreadX: laserEnabled ? (phrase.negativeSpace === 'laser_solo' ? 0.72 : 0.82) : 0.52,
    spreadY: 0.34,
    speed: phrase.laserSpeed,
    tilt: 0.20,
    rotation: phrase.negativeSpace === 'laser_solo' ? 0.14 : 0.22,
    strobe: 0,
    audienceScan: false,
  };
  const laser = signalTower ? signalTowerLaser(baseLaser) : baseLaser;

  let motorMode = phrase.motor;
  let podTargets: ShowState['motors']['podTargets'] = {};
  if (signalTower && resolved.canopyAscent !== null) {
    motorMode = 'manual';
    podTargets = signalTowerCanopyTargets(resolved.canopyAscent);
  }

  const ledBrightness = active ? resolved.ledLevel : 0;
  const ledEnabled = active && ledBrightness > 0;
  const ledSpeed = Math.min(0.35, 0.10 + Math.max(resolved.beamBusLevel, resolved.ledLevel) * 0.22);

  const co2Active = Boolean(
    !demoCalm && active && (signalTower || p.lightingProfileId) && phrase.allowCo2Downbeat && resolved.stepInPhrase < 12,
  );
  const rawBlinder = active ? resolved.blinderLevel : 0;

  const tourText = phrase.tourTextOverride
    ? phrase.tourTextOverride
    : signalTower
      ? (p.sectionId === 'outro' ? 'SIGNAL TOWER // END TRANSMISSION'
        : phrase.fullSpectrum ? 'SIGNAL TOWER // FULL SPECTRUM' : 'SIGNAL TOWER // LIVE FEED')
      : state.led.tourText;

  return {
    ...state,
    movingGroups: { beam: beamGroup, wash: washGroup },
    primaryColor,
    accentColor,
    colorSplitMode: phrase.colorSplitMode ?? 'solid',
    beamIntensity: active ? resolved.beamBusLevel : 0,
    washIntensity: active ? resolved.washLevel : 0,
    beamZoom: resolved.zoom,
    movementMode: phrase.beamHead.movementMode,
    movementSpeed: moveSpeed,
    movementSpread: phrase.beamHead.movementSpread,
    manualPan: phrase.beamHead.manualPan ?? 0,
    manualTilt: phrase.beamHead.manualTilt ?? 0,
    focusMarkId: null,
    goboPrism: Boolean(active && phrase.prism),
    strobeRate: 0,
    blinderLevel: demoCalm ? Math.min(0.15, rawBlinder) : rawBlinder,
    laser,
    motors: { ...state.motors, mode: motorMode, speed: phrase.motorSpeed, podTargets },
    atmo: {
      ...state.atmo,
      hazeLevel: easy ? state.atmo.hazeLevel : resolved.hazeLevel,
      smokeOutput: active ? resolved.smokeLevel : 0,
      co2Active,
      co2AutoOnDrop: false,
    },
    led: {
      ...state.led,
      enabled: ledEnabled,
      visualMode: ledVisualMode,
      brightness: ledBrightness,
      speed: ledSpeed,
      tourText,
    },
  };
}
