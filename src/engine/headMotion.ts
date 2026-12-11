import { PAN_LIMIT, TILT_LIMIT, reachablePan } from './focusAim';
import type { HeadGroup, MovementMode } from '../types/show';

/**
 * Real concert moving-head motion limits for demo and XR choreography.
 * Caps are chosen so heads sweep with authoritative touring-fixture weight
 * and never whip, step, or snap across look or speed transitions.
 */
export const DEMO_MAX_PAN_SPEED_RAD_S = 1.65;
export const DEMO_MAX_TILT_SPEED_RAD_S = 1.25;
export const DEMO_MAX_PAN_ACCEL_RAD_S2 = 5.5;
export const DEMO_MAX_TILT_ACCEL_RAD_S2 = 4.4;

/** Frame-rate-independent smoothing rate for operator manual/desk mode. */
export const MANUAL_SMOOTH_RATE = 8;

/**
 * Move-in-Black (MIB) thresholds and fade rates (demo and XR modes).
 * When a fixture receives a large target jump (> MIB_ENTER_ERROR_RAD),
 * its dimmer smoothly fades to dark before swinging, then fades back up
 * once settled within MIB_EXIT_ERROR_RAD.
 */
export const MIB_ENTER_ERROR_RAD = 0.42;
export const MIB_EXIT_ERROR_RAD = 0.10;
export const MIB_FADE_OUT_RATE = 12.0;
export const MIB_FADE_IN_RATE = 4.5;
export const MIB_DARK_MOVE_THRESHOLD = 0.05;

/** Nominal fallback BPM used only if demo mode runs without a musicClock. */
const FALLBACK_DEMO_BPM = 122;

/**
 * Phase wrap modulus: 1000 full turns is divisible by 2, 4, 5, 8, 10, 20, 25,
 * 40, 50, 100, and 200 so fractional phase multipliers stay continuous while
 * preventing floating-point precision loss over long runtimes.
 */
const PHASE_WRAP_RAD = Math.PI * 2 * 1000;

/** Linear proportional capture gain near the target to eliminate root-braking chatter and sweep lag. */
const AXIS_CAPTURE_GAIN = 24;

export interface GroupMusicClock {
  readonly beat: number;
  readonly bpm: number;
  readonly revision: number;
}

export interface GroupPhaseState {
  phase: number;
  lastClockBeat: number | null;
  lastClockRevision: number | null;
}

export interface StepGroupPhaseOptions {
  readonly demoMode: boolean;
  readonly musicClock?: GroupMusicClock;
  readonly playing?: boolean;
}

export interface HeadMotionState {
  pan: number;
  tilt: number;
  panVel: number;
  tiltVel: number;
  mibActive: boolean;
  mibGain: number;
}

export interface StepHeadMotionOptions {
  /** True when the fixture's pre-MIB dimmer is already dark (can reposition immediately). */
  readonly currentlyDark?: boolean;
  readonly maxPanSpeed?: number;
  readonly maxTiltSpeed?: number;
  readonly maxPanAccel?: number;
  readonly maxTiltAccel?: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function wrapPhase(phase: number): number {
  if (!Number.isFinite(phase)) return 0;
  if (Math.abs(phase) < PHASE_WRAP_RAD) return phase;
  const wrapped = phase % PHASE_WRAP_RAD;
  return wrapped < 0 ? wrapped + PHASE_WRAP_RAD : wrapped;
}

export function createGroupPhaseState(): GroupPhaseState {
  return { phase: 0, lastClockBeat: null, lastClockRevision: null };
}

export function resetGroupPhaseState(state: GroupPhaseState): void {
  state.phase = 0;
  state.lastClockBeat = null;
  state.lastClockRevision = null;
}

/**
 * Convert a normalized speed [0, 1] into musical angular speed (rad/beat) for demo & XR.
 * Because 1 bar = 4 beats, `speed * (pi / 2)` advances `speed * 2pi` radians per bar:
 * - 0     -> static architectural hold (0 cycles/bar)
 * - 0.125 -> 1 full cycle every 8 bars
 * - 0.25  -> 1 full cycle every 4 bars
 * - 0.50  -> 1 full cycle every 2 bars
 * - 1.00  -> 1 full cycle per bar
 */
export function demoRadPerBeat(speedNorm: number): number {
  const s = Number.isFinite(speedNorm) ? clamp(speedNorm, 0, 1) : 0;
  return s * (Math.PI * 0.5);
}

/** Manual-mode angular velocity in rad/s matching existing desk range without elapsed*speed jumps. */
export function manualRadPerSecond(speedNorm: number): number {
  const s = Number.isFinite(speedNorm) ? clamp(speedNorm, 0, 1) : 0;
  return 0.35 + s * 3.1;
}

/**
 * Advance a fixture group's integrated phase without ever multiplying `elapsed * speed`.
 * In demo & XR mode, phase advances from `musicClock.beat` deltas so motion cycles align
 * cleanly to whole bars and changing speed never jumps phase regardless of uptime.
 */
export function stepGroupPhase(
  state: GroupPhaseState,
  dt: number,
  speedNorm: number,
  options: StepGroupPhaseOptions,
): number {
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (options.demoMode) {
    const radPerBeat = demoRadPerBeat(speedNorm);
    const clock = options.musicClock;
    if (clock && Number.isFinite(clock.beat)) {
      if (state.lastClockBeat === null || state.lastClockRevision !== clock.revision) {
        state.lastClockBeat = clock.beat;
        state.lastClockRevision = clock.revision;
      } else {
        const deltaBeat = clock.beat - state.lastClockBeat;
        state.lastClockBeat = clock.beat;
        // Ignore backward seeks or large discontinuities without a revision bump.
        if (deltaBeat > 0 && deltaBeat <= 2 && radPerBeat > 0) {
          state.phase = wrapPhase(state.phase + deltaBeat * radPerBeat);
        }
      }
    } else if (options.playing && safeDt > 0 && radPerBeat > 0) {
      const bpm = clock && Number.isFinite(clock.bpm) && clock.bpm > 0 ? clock.bpm : FALLBACK_DEMO_BPM;
      state.phase = wrapPhase(state.phase + safeDt * (bpm / 60) * radPerBeat);
    }
    return state.phase;
  }

  state.lastClockBeat = null;
  state.lastClockRevision = null;
  if (safeDt > 0) {
    state.phase = wrapPhase(state.phase + safeDt * manualRadPerSecond(speedNorm));
  }
  return state.phase;
}

export function createHeadMotionState(pan = 0, tilt = 0): HeadMotionState {
  return {
    pan: Number.isFinite(pan) ? clamp(pan, -PAN_LIMIT, PAN_LIMIT) : 0,
    tilt: Number.isFinite(tilt) ? clamp(tilt, -TILT_LIMIT, TILT_LIMIT) : 0,
    panVel: 0,
    tiltVel: 0,
    mibActive: false,
    mibGain: 1,
  };
}

export function syncHeadMotionPose(state: HeadMotionState, pan: number, tilt: number): void {
  state.pan = Number.isFinite(pan) ? clamp(pan, -PAN_LIMIT, PAN_LIMIT) : 0;
  state.tilt = Number.isFinite(tilt) ? clamp(tilt, -TILT_LIMIT, TILT_LIMIT) : 0;
  state.panVel = 0;
  state.tiltVel = 0;
  state.mibActive = false;
  state.mibGain = 1;
}

interface AxisStepResult {
  pos: number;
  vel: number;
}

const axisScratch: AxisStepResult = { pos: 0, vel: 0 };

function stepBoundedAxis(
  pos: number,
  vel: number,
  target: number,
  dt: number,
  maxVel: number,
  maxAccel: number,
  limit: number,
): AxisStepResult {
  const err = target - pos;
  const dist = Math.abs(err);
  const maxDv = maxAccel * dt;

  if (dist < 1e-5 && Math.abs(vel) <= maxDv) {
    axisScratch.pos = clamp(target, -limit, limit);
    axisScratch.vel = 0;
    return axisScratch;
  }

  const brakeSpeed = Math.sqrt(2 * maxAccel * dist);
  const captureSpeed = dist * AXIS_CAPTURE_GAIN;
  const stepCap = dist / dt;
  const desiredSpeed = Math.min(maxVel, brakeSpeed, captureSpeed, stepCap);
  const desiredVel = err >= 0 ? desiredSpeed : -desiredSpeed;

  const nextVel = clamp(clamp(desiredVel, vel - maxDv, vel + maxDv), -maxVel, maxVel);
  let nextPos = pos + nextVel * dt;
  let finalVel = nextVel;

  if (nextPos > limit) {
    nextPos = limit;
    if (finalVel > 0) finalVel = 0;
  } else if (nextPos < -limit) {
    nextPos = -limit;
    if (finalVel < 0) finalVel = 0;
  }

  axisScratch.pos = nextPos;
  axisScratch.vel = finalVel;
  return axisScratch;
}

function decelerateAxis(
  pos: number,
  vel: number,
  dt: number,
  maxVel: number,
  maxAccel: number,
  limit: number,
): AxisStepResult {
  const maxDv = maxAccel * dt;
  const nextVel = clamp(clamp(0, vel - maxDv, vel + maxDv), -maxVel, maxVel);
  let nextPos = pos + nextVel * dt;
  let finalVel = nextVel;
  if (nextPos > limit) {
    nextPos = limit;
    if (finalVel > 0) finalVel = 0;
  } else if (nextPos < -limit) {
    nextPos = -limit;
    if (finalVel < 0) finalVel = 0;
  }
  axisScratch.pos = nextPos;
  axisScratch.vel = finalVel;
  return axisScratch;
}

/**
 * Velocity- and acceleration-limited pan/tilt step with Move-in-Black (MIB) for demo & XR.
 * Guarantees |delta pan| <= maxPanSpeed * dt and |delta tilt| <= maxTiltSpeed * dt on every frame.
 */
export function stepHeadMotion(
  state: HeadMotionState,
  targetPan: number,
  targetTilt: number,
  dt: number,
  options?: StepHeadMotionOptions,
): void {
  if (!Number.isFinite(state.pan)) state.pan = 0;
  if (!Number.isFinite(state.tilt)) state.tilt = 0;
  if (!Number.isFinite(state.panVel)) state.panVel = 0;
  if (!Number.isFinite(state.tiltVel)) state.tiltVel = 0;
  if (!Number.isFinite(state.mibGain)) state.mibGain = 1;

  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (safeDt === 0) return;

  const maxPanVel = options?.maxPanSpeed ?? DEMO_MAX_PAN_SPEED_RAD_S;
  const maxTiltVel = options?.maxTiltSpeed ?? DEMO_MAX_TILT_SPEED_RAD_S;
  const maxPanAcc = options?.maxPanAccel ?? DEMO_MAX_PAN_ACCEL_RAD_S2;
  const maxTiltAcc = options?.maxTiltAccel ?? DEMO_MAX_TILT_ACCEL_RAD_S2;
  const currentlyDark = Boolean(options?.currentlyDark);

  const safeTargetPan = Number.isFinite(targetPan)
    ? clamp(reachablePan(targetPan, state.pan), -PAN_LIMIT, PAN_LIMIT)
    : state.pan;
  const safeTargetTilt = Number.isFinite(targetTilt)
    ? clamp(targetTilt, -TILT_LIMIT, TILT_LIMIT)
    : state.tilt;

  const error = Math.hypot(safeTargetPan - state.pan, safeTargetTilt - state.tilt);

  if (!state.mibActive && error > MIB_ENTER_ERROR_RAD) {
    state.mibActive = true;
    if (currentlyDark) state.mibGain = 0;
  }

  if (state.mibActive) {
    if (currentlyDark) {
      state.mibGain = 0;
    } else {
      state.mibGain = Math.max(0, state.mibGain - safeDt * MIB_FADE_OUT_RATE);
    }

    if (state.mibGain > MIB_DARK_MOVE_THRESHOLD) {
      // Finish fading out in place while smoothly arresting residual velocity.
      const panStop = decelerateAxis(state.pan, state.panVel, safeDt, maxPanVel, maxPanAcc, PAN_LIMIT);
      state.pan = panStop.pos;
      state.panVel = panStop.vel;
      const tiltStop = decelerateAxis(state.tilt, state.tiltVel, safeDt, maxTiltVel, maxTiltAcc, TILT_LIMIT);
      state.tilt = tiltStop.pos;
      state.tiltVel = tiltStop.vel;
      return;
    }

    const panStep = stepBoundedAxis(state.pan, state.panVel, safeTargetPan, safeDt, maxPanVel, maxPanAcc, PAN_LIMIT);
    state.pan = panStep.pos;
    state.panVel = panStep.vel;
    const tiltStep = stepBoundedAxis(state.tilt, state.tiltVel, safeTargetTilt, safeDt, maxTiltVel, maxTiltAcc, TILT_LIMIT);
    state.tilt = tiltStep.pos;
    state.tiltVel = tiltStep.vel;

    const settledError = Math.hypot(safeTargetPan - state.pan, safeTargetTilt - state.tilt);
    if (settledError <= MIB_EXIT_ERROR_RAD) {
      state.mibActive = false;
    }
    return;
  }

  const panStep = stepBoundedAxis(state.pan, state.panVel, safeTargetPan, safeDt, maxPanVel, maxPanAcc, PAN_LIMIT);
  state.pan = panStep.pos;
  state.panVel = panStep.vel;
  const tiltStep = stepBoundedAxis(state.tilt, state.tiltVel, safeTargetTilt, safeDt, maxTiltVel, maxTiltAcc, TILT_LIMIT);
  state.tilt = tiltStep.pos;
  state.tiltVel = tiltStep.vel;

  state.mibGain = Math.min(1, state.mibGain + safeDt * MIB_FADE_IN_RATE);
}

/**
 * Frame-rate-independent exponential smoothing for operator manual / DMX mode.
 * Preserves live console responsiveness without imposing demo MIB fade-outs.
 */
export function stepManualHeadMotion(
  state: HeadMotionState,
  targetPan: number,
  targetTilt: number,
  dt: number,
): void {
  if (!Number.isFinite(state.pan)) state.pan = 0;
  if (!Number.isFinite(state.tilt)) state.tilt = 0;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const blend = safeDt > 0 ? -Math.expm1(-safeDt * MANUAL_SMOOTH_RATE) : 0;
  if (Number.isFinite(targetPan)) {
    const reachable = reachablePan(targetPan, state.pan);
    state.pan = clamp(state.pan + (reachable - state.pan) * blend, -PAN_LIMIT, PAN_LIMIT);
  }
  if (Number.isFinite(targetTilt)) {
    const clampedTarget = clamp(targetTilt, -TILT_LIMIT, TILT_LIMIT);
    state.tilt = clamp(state.tilt + (clampedTarget - state.tilt) * blend, -TILT_LIMIT, TILT_LIMIT);
  }
  state.panVel = 0;
  state.tiltVel = 0;
  state.mibActive = false;
  state.mibGain = 1;
}

export interface DemoHeadTarget {
  pan: number;
  tilt: number;
}

/**
 * Compute symmetrical, bar-aligned raw pan/tilt targets for demo & XR choreography.
 * Uses only rig-agnostic fixture attributes (`type`, `fanPosition`) so looks work on any stage.
 */
export function computeDemoHeadTarget(
  mode: MovementMode,
  movePhase: number,
  spread: number,
  speedNorm: number,
  fanPosition: number,
  type: HeadGroup,
  counterRotate: boolean,
  manualPan: number,
  manualTilt: number,
  out: DemoHeadTarget = { pan: 0, tilt: 0 },
): DemoHeadTarget {
  const clampedFan = clamp(Number.isFinite(fanPosition) ? fanPosition : 0, -1, 1);
  const absFan = Math.abs(clampedFan);
  const mirrorSign = clampedFan < -1e-4 ? -1 : 1;
  const staticHold = !Number.isFinite(speedNorm) || speedNorm <= 1e-4;

  switch (mode) {
    case 'manual':
      out.pan = manualPan * 1.45;
      out.tilt = manualTilt * 1.15;
      return out;
    case 'fan': {
      // Held architectural fan when speedNorm === 0; slow bar-aligned breath otherwise.
      const breath = staticHold ? 0 : Math.sin(movePhase) * 0.16;
      out.pan = Math.PI * 0.5;
      out.tilt = -clampedFan * (0.52 + breath) * spread;
      return out;
    }
    case 'circle': {
      const baseAngle = counterRotate && type === 'wash' ? -movePhase : movePhase;
      const angle = baseAngle - absFan * 0.55;
      out.pan = mirrorSign * Math.sin(angle) * 0.80 * spread;
      out.tilt = 0.48 + Math.cos(angle) * 0.24 * spread;
      return out;
    }
    case 'figure8': {
      const phase = movePhase - absFan * 0.50;
      out.pan = mirrorSign * Math.sin(phase) * 0.78 * spread;
      out.tilt = 0.46 + Math.sin(phase * 2) * 0.22 * spread;
      return out;
    }
    case 'sweep':
    default: {
      // Smooth mirror-symmetric sweep (also safe fallback if a non-LD mode is ever passed).
      const phase = movePhase - absFan * 0.60;
      const centerScale = absFan < 1e-4 ? 0.35 : 0.72;
      out.pan = mirrorSign * Math.sin(phase) * centerScale * spread;
      out.tilt = 0.44 + Math.cos(phase) * 0.22 * spread;
      return out;
    }
  }
}
