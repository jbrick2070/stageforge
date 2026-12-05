import { applyDemoLighting, demoFade } from '../data/demoLighting';
import {
  clampXrShowState,
  DEMO_SHOW_LOOKS,
  resolveDemoLookKey,
  XR_SHOW_MAX_BLINDER,
} from '../data/demoLooks';
import type { DemoPosition } from '../data/demoShow';
import { floorFixturePose } from '../data/fixturePlacement';
import { isSignalTower, SIGNAL_TOWER, signalTowerLaser } from '../data/signalTower';
import { SPEAKER_PROFILES } from '../data/speakerProfiles';
import { stageSurfaceHeight } from '../data/stageDesign';
import { monitorPositions } from '../data/stageEquipment';
import { AUDIENCE_LANDING_RADIUS_M, computeVenueBounds } from '../data/venueBounds';
import type { RigConfig, ShowState } from '../types/show';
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
export { clampXrShowState, XR_SHOW_MAX_BLINDER };

/**
 * Author stage looks from the shared real-LD timeline and enforce the extracted XR safety clamp.
 * Signal Tower-specific pod IDs, focus marks, and laser presets are gated strictly behind `isSignalTower`.
 */
export function applyXrShowChoreography(
  state: ShowState,
  pos: DemoPosition,
  signalTowerOrRig: boolean | RigConfig = true,
): ShowState {
  const signalTower = typeof signalTowerOrRig === 'boolean'
    ? signalTowerOrRig
    : isSignalTower(signalTowerOrRig);
  const base = applyDemoLighting(state, pos, signalTower);
  const key = resolveDemoLookKey(pos);
  const look = DEMO_SHOW_LOOKS[key];
  const active = !pos.beforeDownbeat && !pos.finished;
  const reveal = demoFade(pos.stepInSection, 0, 80);
  const veil = key === 'outro' ? 1 - demoFade(pos.sectionProgress, 0.12, 1) : 1;
  const breath = 0.5 - 0.5 * Math.cos(pos.stepInSection * (Math.PI / 32));

  // In XR, the intro emerges immediately after headset orientation fade and breakdown breathes softly.
  const beamIntensity = !active ? 0
    : key === 'intro' ? 0.44 * reveal
    : key === 'breakdown' ? 0.14 + breath * 0.08
    : base.beamIntensity * veil;
  const washIntensity = !active ? 0
    : key === 'intro' ? 0.22 * reveal
    : key === 'breakdown' ? 0.10 + breath * 0.05
    : base.washIntensity * veil;
  const ledBrightness = !active ? 0
    : key === 'intro' ? 0.16 * demoFade(pos.stepInSection, 48, 128)
    : base.led.brightness * 0.82 * veil;

  const laserIntensity = active ? base.laser.intensity * veil : 0;
  const safeLaser = signalTower
    ? signalTowerLaser({
      ...base.laser,
      enabled: laserIntensity > 0,
      intensity: laserIntensity,
      beamCount: 16,
      spreadX: 0.84,
      spreadY: 0.34,
      strobe: 0,
    })
    : {
      ...base.laser,
      enabled: laserIntensity > 0,
      intensity: laserIntensity,
      tilt: Math.max(0.66, base.laser.tilt),
      spreadY: Math.min(0.34, base.laser.spreadY),
      strobe: 0,
      audienceScan: false,
    };

  return clampXrShowState({
    ...base,
    beamIntensity,
    washIntensity,
    laser: safeLaser,
    motors: {
      ...base.motors,
      mode: key === 'intro' ? 'high' : base.motors.mode,
      speed: Math.min(0.26, base.motors.speed),
    },
    atmo: {
      ...base.atmo,
      smokeOutput: active ? base.atmo.smokeOutput * veil : 0,
    },
    led: {
      ...base.led,
      enabled: active && ledBrightness > 0,
      visualMode: key === 'intro' ? look.screen : base.led.visualMode,
      brightness: ledBrightness,
      customMediaUrl: null,
      customMediaType: null,
    },
  });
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

/** Signal Tower arena bleacher aisle landing (only applied when `isSignalTower(rig)` is true). */
function signalTowerArenaBalcony(rig: RigConfig, obstacles: readonly XrAudienceObstacle[]) {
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

/**
 * Synthesize a guaranteed-clear FOH viewpoint from the venue bounds whenever all standard
 * audience landings are blocked (e.g., dense custom props/decks in small rooms).
 */
export function synthesizeFallbackFohViewpoint(
  rig: RigConfig,
  foh?: XrFohFrame,
): XrShowViewpoint {
  const bounds = computeVenueBounds(rig);
  const stageFrontZ = rig.stageDepth / 2;
  const preferredZ = foh?.position.z ?? Math.max(stageFrontZ + 4.5, bounds.backZ * 0.65);
  const clampedZ = Math.min(bounds.backZ - 0.8, Math.max(stageFrontZ + 2.2, preferredZ));
  const target = foh?.target ?? { x: 0, y: Math.max(2.6, rig.stageHeight + 2.2), z: 0 };
  return aim(
    'foh',
    'FOH',
    { x: 0, z: Number.isFinite(clampedZ) ? clampedZ : stageFrontZ + 6, floorY: 0, blocked: false, virtualTier: true },
    target,
  );
}

/**
 * Guarantee at least one clear viewpoint for XR/Cinema entry by replacing the blocked
 * FOH slot with a synthesized venue-bounds FOH viewpoint when every landing is obstructed.
 */
export function ensureClearXrViewpoints(
  views: readonly XrShowViewpoint[],
  rig: RigConfig,
  foh?: XrFohFrame,
): XrShowViewpoint[] {
  if (views.some(v => !v.blocked)) return [...views];
  const fallback = synthesizeFallbackFohViewpoint(rig, foh);
  const fohIdx = views.findIndex(v => v.id === 'foh');
  if (fohIdx >= 0) {
    const next = [...views];
    next[fohIdx] = fallback;
    return next;
  }
  return [fallback, ...views];
}

export function deriveXrShowViewpoints(
  rig: RigConfig = SIGNAL_TOWER,
  foh?: XrFohFrame,
  obstacles: readonly XrAudienceObstacle[] = [],
): XrShowViewpoint[] {
  const signalTower = isSignalTower(rig);
  const [front, , , defaultBalcony, frontOfHouse] = deriveAudienceViewpoints(rig, foh, obstacles);
  const onStage = onStageLanding(rig, obstacles);
  const balcony = signalTower && rig.venue === 'arena'
    ? signalTowerArenaBalcony(rig, obstacles)
    : defaultBalcony;
  const frontTarget = signalTower
    ? { x: 0, y: 5.1, z: 0.6 }
    : { x: 0, y: Math.max(2.6, rig.stageHeight + 2.4), z: 0 };
  const fohTarget = foh?.target ?? (signalTower
    ? { x: 0, y: 5.4, z: 0 }
    : { x: 0, y: Math.max(2.8, rig.stageHeight + 2.6), z: 0 });
  const stageTarget = signalTower
    ? { x: 0, y: 5, z: rig.stageDepth * 1.5 }
    : { x: 0, y: Math.max(2.6, rig.stageHeight + 2.2), z: rig.stageDepth * 1.5 };
  const balconyTarget = signalTower
    ? { x: 0, y: 3.4, z: 0 }
    : { x: 0, y: Math.max(2.0, rig.stageHeight + 1.4), z: 0 };

  return [
    aim('front-row', 'Front Row', front, frontTarget),
    aim('foh', 'FOH', frontOfHouse, fohTarget),
    aim('on-stage', 'On-Stage', onStage, stageTarget),
    aim('balcony', 'Balcony', balcony, balconyTarget),
  ];
}

export interface XrCustomAmbience {
  readonly ambientGain: number;
  readonly orientationFloor: number;
  readonly fogScale: number;
  readonly keyFloor: number;
}

export const IDENTITY_XR_AMBIENCE: XrCustomAmbience = Object.freeze({
  ambientGain: 1,
  orientationFloor: 0.26,
  fogScale: 1,
  keyFloor: 0,
});

/**
 * Derive in-memory renderer-only ambience scalars for custom-stage VR walks from venue bounds.
 * Returns exact identity for Signal Tower (including renamed copies) and never mutates or persists show data.
 */
export function deriveXrCustomAmbience(
  rig: RigConfig,
  isCustom = true,
): XrCustomAmbience {
  if (!isCustom || isSignalTower(rig)) return IDENTITY_XR_AMBIENCE;
  const bounds = computeVenueBounds(rig);
  const width = Number.isFinite(bounds.halfWidth) ? Math.max(8, bounds.halfWidth * 2) : 20;
  const depth = Number.isFinite(bounds.rearZ) && Number.isFinite(bounds.backZ)
    ? Math.max(10, bounds.rearZ - bounds.backZ)
    : 24;
  const span = Math.max(width, depth);
  const sizeRatio = Math.max(0, Math.min(1, (span - 16) / 60));
  const fohDistance = Number.isFinite(bounds.rearZ) ? Math.max(18, bounds.rearZ * 0.72) : 24;

  const ambientGain = Number((1.04 + sizeRatio * 0.18).toFixed(3));
  const fogScale = Number(Math.max(0.55, Math.min(1, 32 / fohDistance)).toFixed(3));
  return Object.freeze({
    ambientGain,
    orientationFloor: 0.32,
    fogScale,
    keyFloor: 12,
  });
}

/**
 * Resolve the next unblocked viewpoint after `currentId` (skipping blocked entries and current).
 * Returns `null` if no other clear viewpoint exists.
 */
export function nextClearXrViewpoint(
  viewpoints: readonly XrShowViewpoint[],
  currentId: string | undefined,
): XrShowViewpoint | null {
  if (viewpoints.length <= 1) return null;
  const start = currentId ? viewpoints.findIndex(v => v.id === currentId) : -1;
  const base = start >= 0 ? start : 0;
  for (let offset = 1; offset < viewpoints.length; offset++) {
    const candidate = viewpoints[(base + offset) % viewpoints.length];
    if (!candidate.blocked && candidate.id !== currentId) return candidate;
  }
  return null;
}
