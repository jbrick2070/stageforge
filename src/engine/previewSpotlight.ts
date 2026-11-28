import { PAN_LIMIT, TILT_LIMIT, reachablePan, type Vec3 } from './focusAim';

export type SpotlightMode = 'cue' | 'aim' | 'returning';
export interface SpotlightPose {
  mode: SpotlightMode;
  pan: number;
  tilt: number;
  centerPan: number;
  centerTilt: number;
  point: Vec3 | null;
  sweeping: boolean;
  speed: number;
  phase: number;
  releaseElapsed: number;
  releasePan: number;
  releaseTilt: number;
}

export function createSpotlightPose(pan: number, tilt: number): SpotlightPose {
  return { mode: 'cue', pan, tilt, centerPan: pan, centerTilt: tilt, point: null, sweeping: false, speed: 0.45, phase: 0,
    releaseElapsed: 0, releasePan: 0, releaseTilt: 0 };
}

const TAU = Math.PI * 2;
const SWEEP_ARC = Math.PI / 6;
const RELEASE_SECONDS = 0.32;
const clampAxis = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

export function aimSpotlightAxis(pose: SpotlightPose, axis: 'pan' | 'tilt', radians: number): boolean {
  if (!Number.isFinite(radians)) return false;
  if (pose.mode !== 'aim') {
    pose.centerPan = pose.pan;
    pose.centerTilt = pose.tilt;
  }
  pose.mode = 'aim';
  pose.point = null;
  if (axis === 'pan') pose.centerPan = clampAxis(radians, PAN_LIMIT);
  else pose.centerTilt = clampAxis(radians, TILT_LIMIT);
  return true;
}

export function sweepSpotlight(pose: SpotlightPose, active: boolean): void {
  if (active && !pose.sweeping) {
    if (pose.mode !== 'aim') {
      pose.centerPan = pose.pan;
      pose.centerTilt = pose.tilt;
    }
    pose.mode = 'aim';
    pose.phase = 0;
  }
  pose.sweeping = active;
}

export function returnSpotlightToCue(pose: SpotlightPose, authoredPan: number, authoredTilt: number): void {
  pose.point = null;
  pose.sweeping = false;
  if (pose.mode === 'aim') {
    pose.mode = 'returning';
    pose.releaseElapsed = 0;
    pose.releasePan = pose.pan - reachablePan(authoredPan, pose.pan);
    pose.releaseTilt = pose.tilt - authoredTilt;
  }
}

export function stepSpotlightPose(pose: SpotlightPose, authoredPan: number, authoredTilt: number, dt: number): void {
  if (pose.mode === 'cue') {
    pose.pan = authoredPan;
    pose.tilt = authoredTilt;
    return;
  }
  const elapsed = Number.isFinite(dt) ? Math.max(0, Math.min(0.125, dt)) : 0;
  if (pose.mode === 'returning') {
    pose.releaseElapsed = Math.min(RELEASE_SECONDS, pose.releaseElapsed + elapsed);
    if (pose.releaseElapsed === RELEASE_SECONDS) {
      pose.mode = 'cue';
      pose.pan = authoredPan;
      pose.tilt = authoredTilt;
    } else {
      const progress = pose.releaseElapsed / RELEASE_SECONDS;
      const weight = 1 - progress * progress * (3 - 2 * progress);
      pose.pan = clampAxis(reachablePan(authoredPan, pose.pan) + pose.releasePan * weight, PAN_LIMIT);
      pose.tilt = clampAxis(authoredTilt + pose.releaseTilt * weight, TILT_LIMIT);
    }
    return;
  }
  if (pose.sweeping) pose.phase = (pose.phase + elapsed * TAU * (0.12 + pose.speed * 0.8)) % TAU;
  const targetPan = clampAxis(pose.centerPan + (pose.sweeping ? Math.sin(pose.phase) * SWEEP_ARC : 0), PAN_LIMIT);
  const fraction = Math.min(1, elapsed * 8);
  pose.pan += (targetPan - pose.pan) * fraction;
  pose.tilt += (pose.centerTilt - pose.tilt) * fraction;
}

export interface SpotlightPickPoint { unitId: string; x: number; y: number; depth: number }

/** Nearest screen point wins. Depth then scoped identity make overlapping points deterministic. */
export function pickSpotlightPoint(points: readonly SpotlightPickPoint[], x: number, y: number): string | null {
  let best: SpotlightPickPoint | undefined;
  let bestDistance = 18 ** 2;
  for (const point of points) {
    const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (!Number.isFinite(distance) || !Number.isFinite(point.depth) || distance > bestDistance) continue;
    if (distance < bestDistance || !best || point.depth < best.depth ||
        (point.depth === best.depth && point.unitId < best.unitId)) {
      best = point;
      bestDistance = distance;
    }
  }
  return best?.unitId ?? null;
}
