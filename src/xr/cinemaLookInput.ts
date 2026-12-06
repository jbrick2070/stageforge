export const CINEMA_LOOK_MIN_PITCH_RAD = (-42 * Math.PI) / 180;
export const CINEMA_LOOK_MAX_PITCH_RAD = (52 * Math.PI) / 180;
export const CINEMA_LOOK_STICK_DEADZONE = 0.16;
export const CINEMA_LOOK_YAW_RAD_PER_PX = 0.0042;
export const CINEMA_LOOK_PITCH_RAD_PER_PX = 0.0036;
export const CINEMA_LOOK_STICK_YAW_SPEED = 1.65;
export const CINEMA_LOOK_STICK_PITCH_SPEED = 1.25;

const IGNORED_HUD_SELECTOR =
  '[data-xr-hud], .xr-hud, .xr-landing, .xr-spatial-hint, .xr-show-tab, .xr-retry, button, a, input, select, textarea, [role="button"]';

export function clampCinemaPitch(pitchRad: number): number {
  if (!Number.isFinite(pitchRad)) return 0;
  if (pitchRad < CINEMA_LOOK_MIN_PITCH_RAD) return CINEMA_LOOK_MIN_PITCH_RAD;
  if (pitchRad > CINEMA_LOOK_MAX_PITCH_RAD) return CINEMA_LOOK_MAX_PITCH_RAD;
  return pitchRad;
}

export function wrapCinemaYaw(yawRad: number): number {
  if (!Number.isFinite(yawRad)) return 0;
  const twoPi = Math.PI * 2;
  let wrapped = (yawRad + Math.PI) % twoPi;
  if (wrapped < 0) wrapped += twoPi;
  return wrapped - Math.PI;
}

export function applyStickDeadzone(axis: number, deadzone = CINEMA_LOOK_STICK_DEADZONE): number {
  if (!Number.isFinite(axis)) return 0;
  const abs = Math.abs(axis);
  if (abs <= deadzone) return 0;
  const norm = Math.min(1, (abs - deadzone) / Math.max(1e-6, 1 - deadzone));
  return Math.sign(axis) * norm;
}

export interface CinemaLookInputOptions {
  readonly target: HTMLElement;
  readonly isActive: () => boolean;
  readonly isXrActive: () => boolean;
  readonly onLookChange: (yawRad: number, pitchRad: number) => void;
  readonly basePitchRad?: () => number;
  readonly yawRadPerPx?: number;
  readonly pitchRadPerPx?: number;
  readonly stickYawSpeed?: number;
  readonly stickPitchSpeed?: number;
  readonly deadzone?: number;
}

export interface CinemaLookGamepadLike {
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
}

function isHudEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  return (target as Element).closest(IGNORED_HUD_SELECTOR) !== null;
}

/**
 * Lazy-loaded fixed-seat Cinema look-around controller:
 * - Pointer drag yaw (continuous) + bounded pitch ([-42 deg, +52 deg]).
 * - Standard gamepad right-stick smooth look with deadzone (0.16).
 * - Ignores pointer interactions starting inside HUD/interactive controls.
 * - Strictly disabled while WebXR is active (`isXrActive()`).
 */
export class CinemaLookInput {
  private yawRad = 0;
  private pitchOffsetRad = 0;
  private activePointerId: number | null = null;
  private lastClientX = 0;
  private lastClientY = 0;
  private disposed = false;

  private readonly yawRadPerPx: number;
  private readonly pitchRadPerPx: number;
  private readonly stickYawSpeed: number;
  private readonly stickPitchSpeed: number;
  private readonly deadzone: number;

  private readonly onPointerDownBound: (event: PointerEvent) => void;
  private readonly onPointerMoveBound: (event: PointerEvent) => void;
  private readonly onPointerEndBound: (event: PointerEvent) => void;

  constructor(private readonly options: CinemaLookInputOptions) {
    this.yawRadPerPx = options.yawRadPerPx ?? CINEMA_LOOK_YAW_RAD_PER_PX;
    this.pitchRadPerPx = options.pitchRadPerPx ?? CINEMA_LOOK_PITCH_RAD_PER_PX;
    this.stickYawSpeed = options.stickYawSpeed ?? CINEMA_LOOK_STICK_YAW_SPEED;
    this.stickPitchSpeed = options.stickPitchSpeed ?? CINEMA_LOOK_STICK_PITCH_SPEED;
    this.deadzone = options.deadzone ?? CINEMA_LOOK_STICK_DEADZONE;

    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerEndBound = (e) => this.handlePointerEnd(e);

    const el = options.target;
    el.addEventListener('pointerdown', this.onPointerDownBound);
    el.addEventListener('pointermove', this.onPointerMoveBound);
    el.addEventListener('pointerup', this.onPointerEndBound);
    el.addEventListener('pointercancel', this.onPointerEndBound);
    el.addEventListener('lostpointercapture', this.onPointerEndBound);
  }

  private isAllowed(): boolean {
    return !this.disposed && this.options.isActive() && !this.options.isXrActive();
  }

  private clampPitchOffset(nextOffset: number): number {
    const base = this.options.basePitchRad?.() ?? 0;
    const clampedTotal = clampCinemaPitch(base + nextOffset);
    return clampedTotal - base;
  }

  private handlePointerDown(event: PointerEvent): void {
    if (!this.isAllowed()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (this.activePointerId !== null) return;
    if (isHudEventTarget(event.target)) return;

    this.activePointerId = event.pointerId;
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    try {
      this.options.target.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic PointerEvents or browsers without capture support fall back cleanly.
    }
  }

  private handlePointerMove(event: PointerEvent): void {
    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    if (!this.isAllowed()) {
      this.releasePointer(event.pointerId);
      return;
    }
    const dx = event.clientX - this.lastClientX;
    const dy = event.clientY - this.lastClientY;
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    if (dx === 0 && dy === 0) return;

    // Dragging right pans view right (negative yaw around +Y); dragging up tilts view up (positive pitch).
    this.yawRad = wrapCinemaYaw(this.yawRad - dx * this.yawRadPerPx);
    this.pitchOffsetRad = this.clampPitchOffset(this.pitchOffsetRad - dy * this.pitchRadPerPx);
    this.options.onLookChange(this.yawRad, this.pitchOffsetRad);
  }

  private handlePointerEnd(event: PointerEvent): void {
    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    this.releasePointer(event.pointerId);
  }

  private releasePointer(pointerId: number): void {
    this.activePointerId = null;
    try {
      if (this.options.target.hasPointerCapture?.(pointerId)) {
        this.options.target.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore release errors on detached elements.
    }
  }

  /**
   * Poll standard gamepads' right stick (`axes[2]` = horizontal look, `axes[3]` = vertical look).
   * Returns `true` when orientation changed. Strictly disabled when WebXR is active.
   */
  public pollGamepads(
    gamepads: ArrayLike<CinemaLookGamepadLike | null>,
    dtSec: number,
  ): boolean {
    if (!this.isAllowed() || !Number.isFinite(dtSec) || dtSec <= 0) return false;
    const dt = Math.min(0.1, dtSec);
    let stickX = 0;
    let stickY = 0;
    for (let i = 0; i < gamepads.length; i++) {
      const pad = gamepads[i];
      if (!pad?.connected || pad.mapping !== 'standard' || pad.axes.length < 4) continue;
      const rx = applyStickDeadzone(pad.axes[2], this.deadzone);
      const ry = applyStickDeadzone(pad.axes[3], this.deadzone);
      if (Math.abs(rx) > Math.abs(stickX)) stickX = rx;
      if (Math.abs(ry) > Math.abs(stickY)) stickY = ry;
    }
    if (stickX === 0 && stickY === 0) return false;

    const nextYaw = wrapCinemaYaw(this.yawRad - stickX * this.stickYawSpeed * dt);
    const nextPitch = this.clampPitchOffset(this.pitchOffsetRad - stickY * this.stickPitchSpeed * dt);
    if (nextYaw === this.yawRad && nextPitch === this.pitchOffsetRad) return false;
    this.yawRad = nextYaw;
    this.pitchOffsetRad = nextPitch;
    this.options.onLookChange(this.yawRad, this.pitchOffsetRad);
    return true;
  }

  public getOffsets(): { yawRad: number; pitchOffsetRad: number } {
    return { yawRad: this.yawRad, pitchOffsetRad: this.pitchOffsetRad };
  }

  public setOffsets(yawRad: number, pitchOffsetRad: number, notify = false): void {
    this.yawRad = wrapCinemaYaw(yawRad);
    this.pitchOffsetRad = this.clampPitchOffset(pitchOffsetRad);
    if (notify && !this.disposed) {
      this.options.onLookChange(this.yawRad, this.pitchOffsetRad);
    }
  }

  public reset(notify = true): void {
    if (this.activePointerId !== null) this.releasePointer(this.activePointerId);
    this.yawRad = 0;
    this.pitchOffsetRad = 0;
    if (notify && !this.disposed) {
      this.options.onLookChange(0, 0);
    }
  }

  public isDragging(): boolean {
    return this.activePointerId !== null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.activePointerId !== null) this.releasePointer(this.activePointerId);
    const el = this.options.target;
    el.removeEventListener('pointerdown', this.onPointerDownBound);
    el.removeEventListener('pointermove', this.onPointerMoveBound);
    el.removeEventListener('pointerup', this.onPointerEndBound);
    el.removeEventListener('pointercancel', this.onPointerEndBound);
    el.removeEventListener('lostpointercapture', this.onPointerEndBound);
  }
}
