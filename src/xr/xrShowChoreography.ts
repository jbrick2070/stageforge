import { applyDemoLighting, demoFade } from '../data/demoLighting';
import type { DemoPosition } from '../data/demoShow';
import { floorFixturePose } from '../data/fixturePlacement';
import { SIGNAL_TOWER, signalTowerLaser } from '../data/signalTower';
import { SPEAKER_PROFILES } from '../data/speakerProfiles';
import { stageSurfaceHeight } from '../data/stageDesign';
import { monitorPositions } from '../data/stageEquipment';
import { AUDIENCE_LANDING_RADIUS_M, computeVenueBounds } from '../data/venueBounds';
import type { HeadLook, LaserPattern, LedVisualMode, MotorMode, RigConfig, ShowState } from '../types/show';
import {
  deriveAudienceViewpoints,
  landingClear,
  XR_STANDING_EYE_HEIGHT_M,
  yawToward,
  type XrAudienceObstacle,
  type XrFohFrame,
  type XrPoint3,
  type XrViewpoint,
} from './audienceExperience';
import type { XrShowViewpointId } from './xrShowInput';

export type { XrShowViewpointId } from './xrShowInput';

export const XR_SHOW_MAX_BLINDER = 0.55;

type SpatialHead = Pick<HeadLook, 'movementMode' | 'movementSpeed' | 'movementSpread'>;

interface XrShowLook {
  colors: readonly [string, string];
  beam: SpatialHead;
  wash: SpatialHead;
  zoom: number;
  motor: MotorMode;
  screen: LedVisualMode;
  laser: LaserPattern;
  laserLevel: readonly [number, number];
  blinder?: number;
  prism?: boolean;
}

function head(movementMode: SpatialHead['movementMode'], movementSpeed: number, movementSpread: number): SpatialHead {
  return { movementMode, movementSpeed, movementSpread };
}

const looks = {
  // Warm, open columns reveal the arena as the cathedral fan emerges.
  intro: {
    colors: ['#ffb674', '#ffe1ba'], beam: head('fan', 0.08, 0.62), wash: head('fan', 0.05, 0.86),
    zoom: 0.37, motor: 'high', screen: 'cybergrid', laser: 'horizon', laserLevel: [0, 0],
  },
  rising: {
    colors: ['#3998ff', '#ffb76b'], beam: head('sweep', 0.27, 0.77), wash: head('figure8', 0.17, 0.62),
    zoom: 0.29, motor: 'high', screen: 'cybergrid', laser: 'wave', laserLevel: [0, 0.26],
  },
  kick: {
    colors: ['#17d9ff', '#a763f0'], beam: head('fan', 0.29, 0.91), wash: head('circle', 0.19, 0.76),
    zoom: 0.22, motor: 'v_tilt', screen: 'spectrum', laser: 'dual_cones', laserLevel: [0.34, 0.46], blinder: 0.21,
  },
  // In show mode the renderer drives these two circle groups in opposite azimuth directions.
  groove: {
    colors: ['#2fe7d5', '#497fff'], beam: head('circle', 0.29, 0.87), wash: head('circle', 0.19, 0.68),
    zoom: 0.27, motor: 'breathe', screen: 'mandala', laser: 'liquid_sky', laserLevel: [0.40, 0.50],
  },
  lift: {
    colors: ['#e8dcff', '#7e65ff'], beam: head('manual', 0.12, 0.23), wash: head('fan', 0.13, 0.38),
    zoom: 0.13, motor: 'high', screen: 'tunnel', laser: 'horizon', laserLevel: [0.18, 0.32], prism: true,
  },
  main: {
    colors: ['#1bc5ff', '#ff693d'], beam: head('wave', 0.39, 0.86), wash: head('sweep', 0.26, 0.87),
    zoom: 0.21, motor: 'wave', screen: 'tunnel', laser: 'tunnel', laserLevel: [0.47, 0.57], blinder: 0.32,
  },
  breakdown: {
    colors: ['#3e4ab9', '#7772d7'], beam: head('fan', 0.05, 0.41), wash: head('fan', 0.05, 0.55),
    zoom: 0.45, motor: 'manual', screen: 'plasma', laser: 'horizon', laserLevel: [0, 0],
  },
  rebuild: {
    colors: ['#9c5cf9', '#60eaff'], beam: head('figure8', 0.24, 0.69), wash: head('wave', 0.20, 0.74),
    zoom: 0.25, motor: 'manual', screen: 'mandala', laser: 'wave', laserLevel: [0.14, 0.44],
  },
  second: {
    colors: ['#63eaff', '#f48cfb'], beam: head('flyout', 0.35, 0.84), wash: head('wave', 0.26, 0.83),
    zoom: 0.19, motor: 'v_tilt', screen: 'spectrum', laser: 'starburst', laserLevel: [0.44, 0.54],
    prism: true, blinder: 0.28,
  },
  finale: {
    colors: ['#ffc05c', '#f755b6'], beam: head('circle', 0.31, 0.93), wash: head('circle', 0.24, 0.94),
    zoom: 0.28, motor: 'wave', screen: 'tunnel', laser: 'dual_cones', laserLevel: [0.42, 0.55],
    prism: true, blinder: XR_SHOW_MAX_BLINDER,
  },
  outro: {
    colors: ['#ffb55e', '#e98a4f'], beam: head('fan', 0.06, 0.53), wash: head('fan', 0.05, 0.68),
    zoom: 0.37, motor: 'breathe', screen: 'tour_text', laser: 'liquid_sky', laserLevel: [0.23, 0],
  },
} satisfies Record<string, XrShowLook>;

function lookForPosition(pos: DemoPosition): keyof typeof looks {
  if (pos.sectionId === 'build') return pos.followsOpeningIntro ? 'rising' : 'lift';
  if (pos.sectionId === 'drop') {
    if (pos.roleOccurrence === 1) return 'kick';
    return pos.roleOccurrence === 2 ? 'main' : 'second';
  }
  return pos.sectionId;
}

function canopyHeights(ascent: number): ShowState['motors']['podTargets'] {
  return Object.fromEntries(SIGNAL_TOWER.trussPods.map(pod => {
    const bottom = pod.id === 'pod-halo' ? 0 : pod.id === 'pod-skyline' ? 0.28 : 0.14;
    return [pod.id, {
      height: bottom + (1 - bottom) * ascent,
      tilt: -Math.sign(pod.x) * 0.30 * (1 - ascent),
    }];
  }));
}

/** Author stage looks from the audible timeline. Camera controls are owned by viewer input. */
export function applyXrShowChoreography(state: ShowState, pos: DemoPosition): ShowState {
  const base = applyDemoLighting(state, pos, true);
  const key = lookForPosition(pos);
  const look: XrShowLook = looks[key];
  const ease = demoFade(pos.sectionProgress, 0, 1);
  const reveal = demoFade(pos.stepInSection, 0, 80);
  const veil = key === 'outro' ? 1 - demoFade(pos.sectionProgress, 0.12, 1) : 1;
  const breath = 0.5 - 0.5 * Math.cos(pos.stepInSection * (Math.PI / 32));
  const active = !pos.beforeDownbeat && !pos.finished;
  const laserLevel = active ? look.laserLevel[0] + (look.laserLevel[1] - look.laserLevel[0]) * ease : 0;
  const beam = key === 'intro' ? 0.46 * reveal : key === 'breakdown' ? 0.12 + breath * 0.08 : base.beamIntensity;
  const wash = key === 'intro' ? 0.29 * reveal : key === 'breakdown' ? 0.11 + breath * 0.05 : base.washIntensity;
  const ledBrightness = key === 'intro' ? 0.18 * demoFade(pos.stepInSection, 48, 128) : base.led.brightness;
  const blinderEnvelope = demoFade(pos.stepInSection, 0, 16)
    * (1 - demoFade(pos.stepInSection, pos.sectionBars * 16 - 16, pos.sectionBars * 16));

  return {
    ...base,
    autoDirector: false,
    audioMap: undefined,
    primaryColor: look.colors[0],
    accentColor: look.colors[1],
    beamIntensity: active ? beam * veil : 0,
    washIntensity: active ? wash * veil : 0,
    beamZoom: look.zoom,
    goboPrism: Boolean(look.prism),
    movingGroups: {
      beam: { ...look.beam, focusMarkId: key === 'lift' ? 'platform:p-upstage' : null, manualPan: 0, manualTilt: 0 },
      wash: { ...look.wash, focusMarkId: null, manualPan: 0, manualTilt: 0 },
    },
    strobeRate: 0,
    blinderLevel: active ? Math.min(XR_SHOW_MAX_BLINDER, (look.blinder ?? 0) * blinderEnvelope) : 0,
    laser: signalTowerLaser({
      ...base.laser,
      enabled: laserLevel > 0,
      intensity: laserLevel,
      pattern: look.laser,
      beamCount: 16,
      spreadX: 0.84,
      spreadY: 0.34,
      speed: key === 'main' || key === 'second' ? 0.36 : 0.22,
      strobe: 0,
    }),
    motors: {
      mode: look.motor,
      speed: key === 'main' ? 0.33 : 0.18,
      podTargets: look.motor === 'manual' ? canopyHeights(key === 'rebuild' ? ease : 0) : {},
    },
    atmo: {
      ...base.atmo,
      smokeOutput: active ? Math.min(0.12, base.atmo.smokeOutput) * veil : 0,
      co2Active: false,
      co2AutoOnDrop: false,
    },
    led: {
      ...base.led,
      enabled: active && ledBrightness > 0,
      visualMode: look.screen,
      brightness: active ? ledBrightness * 0.78 * veil : 0,
      speed: Math.min(0.35, base.led.speed),
      customMediaUrl: null,
      customMediaType: null,
    },
  };
}

export interface XrShowViewpoint extends Omit<XrViewpoint, 'id'> {
  id: XrShowViewpointId;
  /** Initial pitch for the mono camera. Headset pitch always comes from the viewer pose. */
  pitchRad: number;
}

type Landing = Pick<XrShowViewpoint, 'x' | 'z' | 'floorY'>;

function stageObstacles(rig: RigConfig): XrAudienceObstacle[] {
  const monitor = SPEAKER_PROFILES[rig.audioRig.speakerProfile ?? 'touring'].monitor;
  const obstacles: XrAudienceObstacle[] = monitorPositions(rig).map(position => ({
    ...position, radius: Math.hypot(monitor.width, monitor.depth) / 2, height: monitor.height,
  }));
  for (const group of rig.floorFx) {
    for (let i = 0; i < group.count; i++) {
      obstacles.push({ ...floorFixturePose(rig, group, i), radius: 0.55, height: 0.85 });
    }
  }
  for (const prop of rig.props ?? []) {
    obstacles.push({
      x: prop.x, z: prop.z, y: stageSurfaceHeight(rig, prop.x, prop.z),
      radius: prop.scale * 1.8, height: prop.scale * 4,
    });
  }
  if (rig.audioRig.djBooth) {
    obstacles.push({ x: 0, z: 0.6, y: stageSurfaceHeight(rig, 0, 0.6), radius: 2.1, height: 1.3 });
  }
  return obstacles;
}

function hasDeckClearance(rig: RigConfig, { x, z, floorY }: Landing): boolean {
  const margin = AUDIENCE_LANDING_RADIUS_M + 0.20;
  return floorY > 0
    && stageSurfaceHeight(rig, x - margin, z - margin) === floorY
    && stageSurfaceHeight(rig, x + margin, z - margin) === floorY
    && stageSurfaceHeight(rig, x - margin, z + margin) === floorY
    && stageSurfaceHeight(rig, x + margin, z + margin) === floorY;
}

function onStageLanding(rig: RigConfig, obstacles: readonly XrAudienceObstacle[]) {
  const preferredZ = rig.stageDepth / 2 - 2.4;
  const occupants = [...obstacles, ...stageObstacles(rig)];
  const preferred = { x: 0, z: preferredZ, floorY: stageSurfaceHeight(rig, 0, preferredZ) };
  for (const dz of [0, 0.4, -0.4, 0.8, -0.8]) {
    for (const x of [0, -0.6, 0.6, -1.2, 1.2]) {
      const z = preferredZ + dz;
      const candidate = { x, z, floorY: stageSurfaceHeight(rig, x, z) };
      if (hasDeckClearance(rig, candidate) && landingClear(candidate, occupants)) return candidate;
    }
  }
  return { ...preferred, blocked: true };
}

function arenaBalcony(rig: RigConfig, obstacles: readonly XrAudienceObstacle[]) {
  // The top bleacher in geometryBuilders has aisles at z = 11, 22, and 33 m between seat banks.
  const upperTierX = computeVenueBounds(rig).halfWidth - 1.5;
  const preferred = { x: -upperTierX, z: 22, floorY: 0.85 + 4 * 0.86 };
  for (const x of [-upperTierX, upperTierX]) {
    for (const z of [22, 33, 11]) {
      const candidate = { ...preferred, x, z };
      if (landingClear(candidate, obstacles)) return candidate;
    }
  }
  return { ...preferred, blocked: true };
}

function aim(
  id: XrShowViewpointId,
  label: string,
  landing: Landing & { blocked?: boolean; virtualTier?: boolean },
  target: XrPoint3,
): XrShowViewpoint {
  const distance = Math.hypot(target.x - landing.x, target.z - landing.z);
  return {
    ...landing,
    id,
    label,
    virtualTier: landing.virtualTier ?? false,
    yawRad: yawToward(landing, target),
    pitchRad: Math.atan2(target.y - landing.floorY - XR_STANDING_EYE_HEIGHT_M, distance),
  };
}

export function deriveXrShowViewpoints(
  rig: RigConfig = SIGNAL_TOWER,
  foh?: XrFohFrame,
  obstacles: readonly XrAudienceObstacle[] = [],
): XrShowViewpoint[] {
  const [front, , , defaultBalcony, frontOfHouse] = deriveAudienceViewpoints(rig, foh, obstacles);
  const onStage = onStageLanding(rig, obstacles);
  const balcony = rig.venue === 'arena' ? arenaBalcony(rig, obstacles) : defaultBalcony;
  return [
    aim('front-row', 'Front Row', front, { x: 0, y: 5.1, z: 0.6 }),
    aim('foh', 'FOH', frontOfHouse, foh?.target ?? { x: 0, y: 5.4, z: 0 }),
    aim('on-stage', 'On-Stage', onStage, { x: 0, y: 5, z: rig.stageDepth * 1.5 }),
    aim('balcony', 'Balcony', balcony, { x: 0, y: 3.4, z: 0 }),
  ];
}
