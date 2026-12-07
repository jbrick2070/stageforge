import {
  clampCameraShotFov,
  clampCameraShotMoveMs,
  createCameraPoseScratch,
  isCameraShotEase,
  type CameraShotBinding,
  type CameraShotEase,
  type ResolvedCameraPose,
  type ShowCameraShot,
} from '../data/cameraShotTypes';
import {
  easeCameraShotT,
  resolveCameraPose,
  type CameraTrackShowLike,
} from '../data/cameraTrack';

/** Minimal perspective camera bindings matching `StageEngine.getCaptureBindings()` (0 B XR). */
export interface DirectorCameraBindings {
  readonly perspectiveCamera: {
    position: { readonly x: number; readonly y: number; readonly z: number };
    fov: number;
    zoom: number;
    updateProjectionMatrix(): void;
  };
  readonly perspectiveControls: {
    readonly target: { readonly x: number; readonly y: number; readonly z: number };
    enableDamping: boolean;
  };
  readonly getViewMode: () => 'perspective' | 'ortho-top' | 'ortho-front' | 'ortho-side';
  readonly setViewMode: (mode: 'perspective' | 'ortho-top' | 'ortho-front' | 'ortho-side') => void;
  readonly setPose: (pos: [number, number, number], target: [number, number, number]) => void;
  readonly isLocked: () => boolean;
}

export interface DirectorViewStatus {
  readonly enabled: boolean;
  readonly pausedByOrbit: boolean;
  readonly activeShotId: string | null;
}

interface LiveCueTransition {
  active: boolean;
  fromPos: [number, number, number];
  fromTarget: [number, number, number];
  fromFov: number;
  toPos: [number, number, number];
  toTarget: [number, number, number];
  toFov: number;
  startMs: number;
  durationMs: number;
  ease: CameraShotEase;
  shotId: string;
}

/**
 * Apply a perspective pose through the same D4 camera-shot path (`getCaptureBindings()`),
 * disabling OrbitControls damping for the exact setPose call so there is zero trailing lag.
 * Reuses preallocated scratch tuples so frame ticks allocate zero objects.
 */
export function applyDirectorPerspectivePose(
  bindings: DirectorCameraBindings,
  position: [number, number, number],
  target: [number, number, number],
  fov: number,
): boolean {
  if (bindings.isLocked()) return false;
  if (bindings.getViewMode() !== 'perspective') {
    bindings.setViewMode('perspective');
  }
  const safeFov = clampCameraShotFov(fov);
  if (Math.abs(bindings.perspectiveCamera.fov - safeFov) > 1e-4 || Math.abs(bindings.perspectiveCamera.zoom - 1) > 1e-4) {
    bindings.perspectiveCamera.fov = safeFov;
    bindings.perspectiveCamera.zoom = 1;
    bindings.perspectiveCamera.updateProjectionMatrix();
  }
  const prevDamping = bindings.perspectiveControls.enableDamping;
  if (prevDamping) bindings.perspectiveControls.enableDamping = false;
  try {
    bindings.setPose(position, target);
  } finally {
    if (prevDamping) bindings.perspectiveControls.enableDamping = true;
  }
  return true;
}

/**
 * Wave E3 Studio Director View controller (EL9).
 *
 * - Drives the Studio perspective camera from `resolveCameraPose(timeMs, show)` during take replay
 *   or scrubbing, and from cue-bound `cue.shot` transitions during live cue playback.
 * - Immediately exits Director View on manual user camera orbit/pan/flight (`onManualOrbit()`),
 *   exposing `pausedByOrbit = true` for one-click `resume()`.
 * - Guards against re-entrant `onManualOrbit` callbacks triggered by our own `applyDirectorPerspectivePose`.
 * - Strictly 0 B in `xr-show.html` and no-ops whenever `bindings.isLocked()` (e.g. active WebXR session).
 */
export class CameraDirector {
  private enabled = false;
  private pausedByOrbit = false;
  private activeShotId: string | null = null;
  private applyingPose = false;

  private readonly poseScratch: ResolvedCameraPose = createCameraPoseScratch();
  private readonly fallbackPos: [number, number, number] = [0, 4, 24];
  private readonly fallbackTarget: [number, number, number] = [0, 2, 0];
  private readonly fallbackScratch: {
    position: [number, number, number];
    target: [number, number, number];
    fov: number;
  };
  private hasFallback = false;

  // Dirty-tracking avoids redundant `setProbeCameraPose` (detailedHumans invalidation / lit puff sync)
  // on settled timeline frames where the pose hasn't moved (M2).
  private hasLastApplied = false;
  private readonly lastAppliedPos: [number, number, number] = [0, 0, 0];
  private readonly lastAppliedTarget: [number, number, number] = [0, 0, 0];
  private lastAppliedFov = 52;

  private readonly liveTransition: LiveCueTransition = {
    active: false,
    fromPos: [0, 4, 24],
    fromTarget: [0, 2, 0],
    fromFov: 52,
    toPos: [0, 4, 24],
    toTarget: [0, 2, 0],
    toFov: 52,
    startMs: 0,
    durationMs: 0,
    ease: 'cut',
    shotId: '',
  };

  private readonly onStatusChange?: (status: DirectorViewStatus) => void;

  constructor(onStatusChange?: (status: DirectorViewStatus) => void) {
    this.onStatusChange = onStatusChange;
    this.fallbackScratch = {
      position: this.fallbackPos,
      target: this.fallbackTarget,
      fov: 52,
    };
  }

  /** Zero-allocation enabled check for per-frame render hooks (M2). */
  public isEnabled(): boolean {
    return this.enabled;
  }

  public getStatus(): DirectorViewStatus {
    return {
      enabled: this.enabled,
      pausedByOrbit: this.pausedByOrbit,
      activeShotId: this.activeShotId,
    };
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }

  private captureCurrentPoseAsFallback(bindings: DirectorCameraBindings | null): void {
    if (!bindings) return;
    const p = bindings.perspectiveCamera.position;
    const t = bindings.perspectiveControls.target;
    this.fallbackPos[0] = p.x;
    this.fallbackPos[1] = p.y;
    this.fallbackPos[2] = p.z;
    this.fallbackTarget[0] = t.x;
    this.fallbackTarget[1] = t.y;
    this.fallbackTarget[2] = t.z;
    this.fallbackScratch.fov = clampCameraShotFov(bindings.perspectiveCamera.fov);
    this.hasFallback = true;
  }

  private isPoseUnchanged(
    bindings: DirectorCameraBindings,
    position: readonly [number, number, number],
    target: readonly [number, number, number],
    fov: number,
  ): boolean {
    if (!this.hasLastApplied || bindings.getViewMode() !== 'perspective') return false;
    const eps = 1e-5;
    return (
      Math.abs(this.lastAppliedPos[0] - position[0]) <= eps
      && Math.abs(this.lastAppliedPos[1] - position[1]) <= eps
      && Math.abs(this.lastAppliedPos[2] - position[2]) <= eps
      && Math.abs(this.lastAppliedTarget[0] - target[0]) <= eps
      && Math.abs(this.lastAppliedTarget[1] - target[1]) <= eps
      && Math.abs(this.lastAppliedTarget[2] - target[2]) <= eps
      && Math.abs(this.lastAppliedFov - fov) <= 1e-4
    );
  }

  private recordAppliedPose(
    position: readonly [number, number, number],
    target: readonly [number, number, number],
    fov: number,
  ): void {
    this.lastAppliedPos[0] = position[0];
    this.lastAppliedPos[1] = position[1];
    this.lastAppliedPos[2] = position[2];
    this.lastAppliedTarget[0] = target[0];
    this.lastAppliedTarget[1] = target[1];
    this.lastAppliedTarget[2] = target[2];
    this.lastAppliedFov = fov;
    this.hasLastApplied = true;
  }

  public setEnabled(next: boolean, bindings: DirectorCameraBindings | null = null): void {
    const target = Boolean(next);
    const prevEnabled = this.enabled;
    const prevPaused = this.pausedByOrbit;
    this.hasLastApplied = false;
    if (target) {
      this.captureCurrentPoseAsFallback(bindings);
      this.pausedByOrbit = false;
    } else {
      this.pausedByOrbit = false;
      this.liveTransition.active = false;
    }
    this.enabled = target;
    if (prevEnabled !== target || prevPaused !== this.pausedByOrbit) {
      this.emitStatus();
    }
  }

  /** True when Director View is actively interpolating a live cue-bound camera move. */
  public isAnimating(): boolean {
    return this.enabled && this.liveTransition.active;
  }

  /** Immediately evaluate and apply the authored camera track at a scrubbed timeline position. */
  public scrubToTimeline(
    bindings: DirectorCameraBindings | null,
    show: CameraTrackShowLike,
    timeMs: number,
  ): boolean {
    return this.tick(bindings, show, { useTimeline: true, timelineMs: timeMs, nowMs: 0 });
  }

  /** One-click resume after manual orbit exited Director View. */
  public resume(bindings: DirectorCameraBindings | null = null): void {
    this.captureCurrentPoseAsFallback(bindings);
    this.hasLastApplied = false;
    this.enabled = true;
    this.pausedByOrbit = false;
    this.emitStatus();
  }

  /** Called by Studio's `onManualOrbit` hook whenever the user drags/flies the camera manually. */
  public onManualOrbit(): void {
    if (this.applyingPose) return;
    if (!this.enabled) return;
    this.enabled = false;
    this.pausedByOrbit = true;
    this.hasLastApplied = false;
    this.liveTransition.active = false;
    this.emitStatus();
  }

  /** Reset Director state when opening a new show document. */
  public resetForNewDocument(): void {
    const changed = this.enabled || this.pausedByOrbit || this.activeShotId !== null;
    this.enabled = false;
    this.pausedByOrbit = false;
    this.activeShotId = null;
    this.hasFallback = false;
    this.hasLastApplied = false;
    this.liveTransition.active = false;
    if (changed) this.emitStatus();
  }

  /** Preview-jump immediately to a specific authored show shot (used by CameraTrackPanel Jump). */
  public jumpToShot(bindings: DirectorCameraBindings | null, shot: ShowCameraShot): boolean {
    if (!bindings) return false;
    this.liveTransition.active = false;
    this.hasLastApplied = false;
    this.poseScratch.position[0] = shot.position[0];
    this.poseScratch.position[1] = shot.position[1];
    this.poseScratch.position[2] = shot.position[2];
    this.poseScratch.target[0] = shot.target[0];
    this.poseScratch.target[1] = shot.target[1];
    this.poseScratch.target[2] = shot.target[2];
    this.poseScratch.fov = shot.fov;
    this.applyingPose = true;
    let ok = false;
    try {
      ok = applyDirectorPerspectivePose(
        bindings,
        this.poseScratch.position,
        this.poseScratch.target,
        shot.fov,
      );
    } finally {
      this.applyingPose = false;
    }
    if (ok && this.activeShotId !== shot.id) {
      this.activeShotId = shot.id;
      this.emitStatus();
    }
    return ok;
  }

  /** Trigger a smooth or cut transition to a cue-bound shot during live cue playback. */
  public triggerCueShot(
    bindings: DirectorCameraBindings | null,
    binding: CameraShotBinding | undefined,
    shots: readonly ShowCameraShot[],
    nowMs: number,
  ): boolean {
    if (!this.enabled || !bindings || !binding || bindings.isLocked()) return false;
    const targetShot = shots.find((s) => s.id === binding.id);
    if (!targetShot) return false;

    const p = bindings.perspectiveCamera.position;
    const t = bindings.perspectiveControls.target;
    const lt = this.liveTransition;
    lt.fromPos[0] = p.x;
    lt.fromPos[1] = p.y;
    lt.fromPos[2] = p.z;
    lt.fromTarget[0] = t.x;
    lt.fromTarget[1] = t.y;
    lt.fromTarget[2] = t.z;
    lt.fromFov = clampCameraShotFov(bindings.perspectiveCamera.fov);
    lt.toPos[0] = targetShot.position[0];
    lt.toPos[1] = targetShot.position[1];
    lt.toPos[2] = targetShot.position[2];
    lt.toTarget[0] = targetShot.target[0];
    lt.toTarget[1] = targetShot.target[1];
    lt.toTarget[2] = targetShot.target[2];
    lt.toFov = targetShot.fov;
    lt.startMs = nowMs;
    lt.durationMs = binding.ease === 'cut' ? 0 : clampCameraShotMoveMs(binding.moveMs);
    lt.ease = isCameraShotEase(binding.ease) ? binding.ease : 'smooth';
    lt.shotId = targetShot.id;
    lt.active = true;
    this.hasLastApplied = false;

    // Immediately apply cut or frame-0 pose without waiting for next RAF tick.
    return this.stepLiveCueTransition(bindings, nowMs);
  }

  private stepLiveCueTransition(bindings: DirectorCameraBindings, nowMs: number): boolean {
    const lt = this.liveTransition;
    if (!lt.active) return false;
    const rawT = lt.durationMs <= 0 || lt.ease === 'cut'
      ? 1
      : Math.max(0, Math.min(1, (nowMs - lt.startMs) / lt.durationMs));
    const k = easeCameraShotT(rawT, lt.ease);

    const out = this.poseScratch;
    out.position[0] = lt.fromPos[0] + (lt.toPos[0] - lt.fromPos[0]) * k;
    out.position[1] = lt.fromPos[1] + (lt.toPos[1] - lt.fromPos[1]) * k;
    out.position[2] = lt.fromPos[2] + (lt.toPos[2] - lt.fromPos[2]) * k;
    out.target[0] = lt.fromTarget[0] + (lt.toTarget[0] - lt.fromTarget[0]) * k;
    out.target[1] = lt.fromTarget[1] + (lt.toTarget[1] - lt.fromTarget[1]) * k;
    out.target[2] = lt.fromTarget[2] + (lt.toTarget[2] - lt.fromTarget[2]) * k;
    out.fov = lt.fromFov + (lt.toFov - lt.fromFov) * k;

    this.applyingPose = true;
    let ok = false;
    try {
      ok = applyDirectorPerspectivePose(bindings, out.position, out.target, out.fov);
    } finally {
      this.applyingPose = false;
    }
    if (rawT >= 1) {
      lt.active = false;
    }
    if (this.activeShotId !== lt.shotId) {
      this.activeShotId = lt.shotId;
      this.emitStatus();
    }
    return ok;
  }

  /**
   * Per-frame Director tick (zero allocations).
   * - When a recorded timeline is playing/scrubbing (`useTimeline === true`), solves `resolveCameraPose(timeMs, show)`.
   * - Otherwise advances any active live cue-shot transition.
   */
  public tick(
    bindings: DirectorCameraBindings | null,
    show: CameraTrackShowLike,
    options: {
      readonly useTimeline: boolean;
      readonly timelineMs: number;
      readonly nowMs: number;
    },
  ): boolean {
    if (!this.enabled || !bindings || bindings.isLocked()) return false;

    if (options.useTimeline) {
      this.liveTransition.active = false;
      const fallback = this.hasFallback ? this.fallbackScratch : undefined;
      const pose = resolveCameraPose(options.timelineMs, show, this.poseScratch, fallback);
      if (!pose.hasPose) return false;
      let ok = true;
      if (!this.isPoseUnchanged(bindings, pose.position, pose.target, pose.fov)) {
        this.applyingPose = true;
        try {
          ok = applyDirectorPerspectivePose(bindings, pose.position, pose.target, pose.fov);
          if (ok) this.recordAppliedPose(pose.position, pose.target, pose.fov);
        } finally {
          this.applyingPose = false;
        }
      }
      if (this.activeShotId !== pose.activeShotId) {
        this.activeShotId = pose.activeShotId;
        this.emitStatus();
      }
      return ok;
    }

    if (this.liveTransition.active) {
      return this.stepLiveCueTransition(bindings, options.nowMs);
    }
    return false;
  }
}
