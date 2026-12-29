import { isEasyStageRig } from '../data/concertLighting';
import { applyDemoLighting, easyShowPosition } from '../data/demoLighting';
import {
  clampXrShowState,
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

export const XR_NON_TOWER_MIN_LASER_TILT = 0.66;
export const XR_NON_TOWER_MAX_LASER_SPREAD_Y = 0.34;

export function clampXrNonTowerLaser(laser: ShowState['laser']): ShowState['laser'] {
  return {
    ...laser,
    tilt: Math.max(XR_NON_TOWER_MIN_LASER_TILT, laser.tilt),
    spreadY: Math.min(XR_NON_TOWER_MAX_LASER_SPREAD_Y, laser.spreadY),
    strobe: 0,
    audienceScan: false,
  };
}

/**
 * Author stage looks from the shared real-LD timeline and enforce the extracted XR safety clamp.
 * Signal Tower-specific pod IDs, focus marks, and laser presets are gated strictly behind `isSignalTower`.
 */
export function applyXrShowChoreography(
  state: ShowState,
  pos: DemoPosition,
  signalTowerOrRig: boolean | RigConfig = true,
): ShowState {
  if (typeof signalTowerOrRig === 'object' && isEasyStageRig(signalTowerOrRig) && !pos.lightingProfileId) {
    pos = easyShowPosition(pos);
  }
  const signalTower = typeof signalTowerOrRig === 'boolean'
    ? signalTowerOrRig
    : isSignalTower(signalTowerOrRig);
  const base = applyDemoLighting(state, pos, typeof signalTowerOrRig === 'boolean' ? signalTower : signalTowerOrRig);
  const active = !pos.beforeDownbeat && !pos.finished;

  // Preserve every authored zero (including dark-stage solos and the blackout Laser Solo)
  // while applying gentle XR LED comfort attenuation and strict laser clearance geometry.
  const beamIntensity = active ? base.beamIntensity : 0;
  const washIntensity = active ? base.washIntensity : 0;
  const ledBrightness = active && base.led.brightness > 0
    ? base.led.brightness * 0.85
    : 0;
  const laserIntensity = active ? base.laser.intensity : 0;

  const safeLaser = signalTower
    ? signalTowerLaser({
      ...base.laser,
      enabled: laserIntensity > 0,
      intensity: laserIntensity,
      spreadY: Math.min(0.34, base.laser.spreadY),
      strobe: 0,
    })
    : clampXrNonTowerLaser({
      ...base.laser,
      enabled: laserIntensity > 0,
      intensity: laserIntensity,
    });

  return clampXrShowState({
    ...base,
    beamIntensity,
    washIntensity,
    laser: safeLaser,
    motors: {
      ...base.motors,
      speed: Math.min(0.26, base.motors.speed),
    },
    atmo: {
      ...base.atmo,
      smokeOutput: active ? base.atmo.smokeOutput : 0,
    },
    led: {
      ...base.led,
      enabled: active && ledBrightness > 0,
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

function stageBaseObstacles(rig: RigConfig): XrAudienceObstacle[] {
  const monitor = SPEAKER_PROFILES[rig.audioRig.speakerProfile ?? 'touring'].monitor;
  const obstacles: XrAudienceObstacle[] = monitorPositions(rig).map(position => ({
    ...position, radius: Math.hypot(monitor.width, monitor.depth) / 2, height: monitor.height,
  }));
  for (const group of rig.floorFx) {
    for (let i = 0; i < group.count; i++) {
      obstacles.push({ ...floorFixturePose(rig, group, i), radius: 0.55, height: 0.85 });
    }
  }
  if (rig.audioRig.djBooth) {
    obstacles.push({ x: 0, z: 0.6, y: stageSurfaceHeight(rig, 0, 0.6), radius: 2.1, height: 1.3 });
  }
  return obstacles;
}

function stageObstacles(rig: RigConfig): XrAudienceObstacle[] {
  const obstacles = stageBaseObstacles(rig);
  for (const prop of rig.props ?? []) {
    obstacles.push({
      x: prop.x, z: prop.z, y: stageSurfaceHeight(rig, prop.x, prop.z),
      radius: prop.scale * 1.8, height: prop.scale * 4,
    });
  }
  return obstacles;
}

/** Obstacle circles for an Easy Build stage, matching each scenery piece's real feet. */
export function easyStageObstacles(rig: RigConfig): XrAudienceObstacle[] {
  const obstacles = stageBaseObstacles(rig);
  for (const prop of rig.props ?? []) {
    const s = prop.scale;
    const h = 6 * s;
    const rad = (prop.rotation * Math.PI) / 180;
    const c = Math.cos(rad);
    const sn = Math.sin(rad);
    const push = (x: number, z: number, radius: number, height = h) => {
      obstacles.push({ x, z, y: stageSurfaceHeight(rig, x, z), radius, height });
    };
    const foot = (o: number, radius: number) => push(prop.x + o * c, prop.z - o * sn, radius);
    if (prop.kind === 'tentacle') {
      push(prop.x, prop.z, 1.31 * s);
    } else if (prop.kind === 'marquee') {
      push(prop.x, prop.z, 0.9 * s);
    } else if (prop.kind === 'arch') {
      foot(-3.5 * s, 0.92 * s);
      foot(3.5 * s, 0.92 * s);
      if (s < 0.6) push(prop.x, prop.z, 3.5 * s);
    } else if (prop.kind === 'star') {
      foot(-1.12 * s, 0.3 * s);
      foot(1.12 * s, 0.3 * s);
      push(prop.x, prop.z, 1.8 * s);
    } else {
      push(prop.x, prop.z, 1.8 * s, 4 * s);
    }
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

/** True when a 0.9 m standing square is level across every platform seam and clears overhead trusses by 2.9 m. */
export function easyStandingClear(rig: RigConfig, landing: Landing): boolean {
  if (!hasDeckClearance(rig, landing)) return false;
  for (const pod of rig.trussPods ?? []) {
    if (pod.baseY < landing.floorY + 2.9 - 1e-6) return false;
  }
  const { x, z, floorY } = landing;
  const half = AUDIENCE_LANDING_RADIUS_M + 0.20;
  const minX = x - half;
  const maxX = x + half;
  const minZ = z - half;
  const maxZ = z + half;
  const xs = [minX, maxX];
  const zs = [minZ, maxZ];
  for (const p of rig.platforms ?? []) {
    for (const px of [p.x - p.width / 2, p.x + p.width / 2]) {
      if (px > minX + 1e-6 && px < maxX - 1e-6) xs.push(px);
    }
    for (const pz of [p.z - p.depth / 2, p.z + p.depth / 2]) {
      if (pz > minZ + 1e-6 && pz < maxZ - 1e-6) zs.push(pz);
    }
  }
  const dedupe = (vals: number[]) => {
    vals.sort((a, b) => a - b);
    const out = [vals[0]];
    for (let i = 1; i < vals.length; i++) {
      if (vals[i] - out[out.length - 1] > 1e-6) out.push(vals[i]);
    }
    return out;
  };
  const ux = dedupe(xs);
  const uz = dedupe(zs);
  for (let i = 0; i + 1 < ux.length; i++) {
    const mx = (ux[i] + ux[i + 1]) / 2;
    for (let j = 0; j + 1 < uz.length; j++) {
      const mz = (uz[j] + uz[j + 1]) / 2;
      if (Math.abs(stageSurfaceHeight(rig, mx, mz) - floorY) > 1e-6) return false;
    }
  }
  return true;
}

/** Find the nearest clear, level standing spot on an Easy Build stage. */
export function easyOnStageLanding(rig: RigConfig, obstacles: readonly XrAudienceObstacle[]) {
  const platforms = rig.platforms ?? [];
  const main = platforms[0];
  const wishZ = main ? main.z + main.depth / 2 - 1.2 : rig.stageDepth / 2 - 2.4;
  const wish: Landing = { x: 0, z: wishZ, floorY: stageSurfaceHeight(rig, 0, wishZ) };
  const occupants = [...obstacles, ...easyStageObstacles(rig)];
  const seen = new Set<number>();
  const candidates: Landing[] = [];
  const push = (x: number, z: number) => {
    if (candidates.length >= 4000 || x * x + z * z > 400 + 1e-6) return;
    const key = Math.round(x * 2) * 1000 + Math.round(z * 2) + 500000;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ x, z, floorY: stageSurfaceHeight(rig, x, z) });
  };
  if (
    wishZ * wishZ <= 400 + 1e-6 &&
    platforms.some(p => Math.abs(-p.x) <= p.width / 2 + 1e-6 && Math.abs(wishZ - p.z) <= p.depth / 2 + 1e-6)
  ) {
    if (Math.abs(wishZ * 2 - Math.round(wishZ * 2)) <= 1e-6) seen.add(Math.round(wishZ * 2) + 500000);
    candidates.push(wish);
  }
  const wishIz = Math.max(-40, Math.min(40, Math.round(wishZ * 2)));
  for (const p of platforms) {
    if (candidates.length >= 4000) break;
    const minIx = Math.max(-40, Math.ceil((p.x - p.width / 2) * 2 - 1e-6));
    const maxIx = Math.min(40, Math.floor((p.x + p.width / 2) * 2 + 1e-6));
    const minIz = Math.max(-40, Math.ceil((p.z - p.depth / 2) * 2 - 1e-6));
    const maxIz = Math.min(40, Math.floor((p.z + p.depth / 2) * 2 + 1e-6));
    if (minIx > maxIx || minIz > maxIz) continue;
    const izs: number[] = [];
    for (let iz = minIz; iz <= maxIz; iz++) izs.push(iz);
    izs.sort((a, b) => Math.abs(a - wishIz) - Math.abs(b - wishIz));
    for (const iz of izs) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        push(ix * 0.5, iz * 0.5);
        if (candidates.length >= 4000) break;
      }
      if (candidates.length >= 4000) break;
    }
  }
  candidates.sort((a, b) => (a.x * a.x + (a.z - wishZ) ** 2) - (b.x * b.x + (b.z - wishZ) ** 2));
  for (const candidate of candidates) {
    if (easyStandingClear(rig, candidate) && landingClear(candidate, occupants)) return candidate;
  }
  return { ...wish, blocked: true };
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
  const preferredZ = foh?.position.z ?? Math.max(stageFrontZ + 4.5, bounds.rearZ * 0.65);
  const clampedZ = Math.min(bounds.rearZ - 0.8, Math.max(stageFrontZ + 2.2, preferredZ));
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
  const [front, floor, , defaultBalcony, frontOfHouse] = deriveAudienceViewpoints(rig, foh, obstacles);
  const onStage = isEasyStageRig(rig) && (rig.platforms?.length ?? 0) > 0
    ? easyOnStageLanding(rig, obstacles)
    : onStageLanding(rig, obstacles);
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
    aim('crowd', 'In the Crowd', floor, frontTarget),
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
  if (currentId && start < 0) {
    return viewpoints.find(v => !v.blocked) ?? null;
  }
  const base = start >= 0 ? start : 0;
  for (let offset = 1; offset < viewpoints.length; offset++) {
    const candidate = viewpoints[(base + offset) % viewpoints.length];
    if (!candidate.blocked && candidate.id !== currentId) return candidate;
  }
  return null;
}
