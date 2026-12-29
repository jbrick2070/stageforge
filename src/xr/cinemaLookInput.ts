import {
  CINEMA_LOOK_MAX_PITCH_RAD,
  CINEMA_LOOK_MIN_PITCH_RAD,
  clampCinemaPitch,
} from './xrShowInput';

export { CINEMA_LOOK_MAX_PITCH_RAD, CINEMA_LOOK_MIN_PITCH_RAD, clampCinemaPitch };
export const CINEMA_LOOK_STICK_DEADZONE = 0.16;
export const CINEMA_LOOK_YAW_RAD_PER_PX = 0.0042;
export const CINEMA_LOOK_PITCH_RAD_PER_PX = 0.0036;
export const CINEMA_LOOK_STICK_YAW_SPEED = 1.65;
export const CINEMA_LOOK_STICK_PITCH_SPEED = 1.25;
export const CINEMA_WALK_SPEED_MPS = 9.0;
export const CINEMA_WALK_SPRINT_MULTIPLIER = 2.2;
export const CINEMA_WHEEL_METERS_PER_PX = 0.022;
export const CINEMA_PAN_METERS_PER_PX = 0.032;
export const CINEMA_PINCH_METERS_PER_PX = 0.045;
export const CINEMA_MAX_STEP_DT_S = 0.05;

const IGNORED_HUD_SELECTOR =
  '[data-xr-hud], .xr-hud, .xr-landing, .xr-spatial-hint, .xr-show-tab, .xr-retry, button, a, input, select, textarea, [role="button"]';

const CINEMA_WALK_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export interface CinemaWalkOffset {
  readonly x: number;
  readonly y: number;
  readonly z: number;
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

/**
 * Convert local horizontal-plane move deltas (forward, right, up) into StageForge world XZ/Y deltas
 * matching `viewpointHeadPose` (`yaw = 0` faces `-Z`, `+yaw` turns clockwise toward `+X`).
 */
export function cinemaLocalToWorldDelta(
  totalYawRad: number,
  forward: number,
  right: number,
  up: number,
): CinemaWalkOffset {
  const safeYaw = Number.isFinite(totalYawRad) ? totalYawRad : 0;
  const sinY = Math.sin(safeYaw);
  const cosY = Math.cos(safeYaw);
  return {
    x: forward * sinY + right * cosY,
    y: up,
    z: -forward * cosY + right * sinY,
  };
}

export interface CinemaLookInputOptions {
  readonly target: HTMLElement;
  readonly isActive: () => boolean;
  readonly isXrActive: () => boolean;
  readonly onLookChange: (yawRad: number, pitchRad: number) => void;
  readonly onMoveChange?: (offset: CinemaWalkOffset) => void;
  readonly getYawRad?: () => number;
  readonly clampOffset?: (next: CinemaWalkOffset) => CinemaWalkOffset;
  readonly onResetView?: () => void;
  readonly basePitchRad?: () => number;
  readonly yawRadPerPx?: number;
  readonly pitchRadPerPx?: number;
  readonly stickYawSpeed?: number;
  readonly stickPitchSpeed?: number;
  readonly walkSpeedMps?: number;
  readonly deadzone?: number;
}

export interface CinemaLookGamepadLike {
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes?: readonly number[];
}

function isHudEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  return (target as Element).closest(IGNORED_HUD_SELECTOR) !== null;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = target as HTMLElement;
  return Boolean(el.isContentEditable || el.closest('input, textarea, select, [role="textbox"]'));
}

/**
 * Lazy-loaded non-VR Cinema 3D look + Planet Zoo free-roam movement controller:
 * - Left-drag / single-finger touch: continuous 360° yaw + bounded pitch ([-42 deg, +52 deg]).
 * - Right-drag / Middle-drag: Planet Zoo horizontal floor pan (`Shift + drag`: vertical lift).
 * - Mouse wheel / trackpad scroll & two-finger touch pinch: smooth forward/back dolly along gaze.
 * - Keyboard WASD / Arrow keys (no mouse hold needed) + Q/E elevation + Shift sprint + R reset.
 * - Standard gamepad left stick: free walk/strafe; right stick: smooth look (deadzone 0.16).
 * - Strictly disabled while WebXR is active (`isXrActive()`) and ignores HUD targets.
 */
export class CinemaLookInput {
  private yawRad = 0;
  private pitchOffsetRad = 0;
  private moveX = 0;
  private moveY = 0;
  private moveZ = 0;
  private activePointerId: number | null = null;
  private activePointerType: string | null = null;
  private dragMode: 'look' | 'pan' | 'lift' = 'look';
  private lastClientX = 0;
  private lastClientY = 0;
  private readonly activeTouches = new Map<number, { x: number; y: number }>();
  private lastPinchDistance: number | null = null;
  private readonly heldKeys = new Set<string>();
  private shiftHeld = false;
  private disposed = false;

  private readonly yawRadPerPx: number;
  private readonly pitchRadPerPx: number;
  private readonly stickYawSpeed: number;
  private readonly stickPitchSpeed: number;
  private readonly walkSpeedMps: number;
  private readonly deadzone: number;

  private readonly onPointerDownBound: (event: PointerEvent) => void;
  private readonly onPointerMoveBound: (event: PointerEvent) => void;
  private readonly onPointerEndBound: (event: PointerEvent) => void;
  private readonly onLostPointerCaptureBound: (event: PointerEvent) => void;
  private readonly onWheelBound: (event: WheelEvent) => void;
  private readonly onMouseDownBound: (event: MouseEvent) => void;
  private readonly onAuxClickBound: (event: MouseEvent) => void;
  private readonly onContextMenuBound: (event: MouseEvent) => void;
  private readonly onKeyDownBound: (event: KeyboardEvent) => void;
  private readonly onKeyUpBound: (event: KeyboardEvent) => void;
  private readonly onWindowBlurBound: () => void;

  constructor(private readonly options: CinemaLookInputOptions) {
    this.yawRadPerPx = options.yawRadPerPx ?? CINEMA_LOOK_YAW_RAD_PER_PX;
    this.pitchRadPerPx = options.pitchRadPerPx ?? CINEMA_LOOK_PITCH_RAD_PER_PX;
    this.stickYawSpeed = options.stickYawSpeed ?? CINEMA_LOOK_STICK_YAW_SPEED;
    this.stickPitchSpeed = options.stickPitchSpeed ?? CINEMA_LOOK_STICK_PITCH_SPEED;
    this.walkSpeedMps = options.walkSpeedMps ?? CINEMA_WALK_SPEED_MPS;
    this.deadzone = options.deadzone ?? CINEMA_LOOK_STICK_DEADZONE;

    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerEndBound = (e) => this.handlePointerEnd(e);
    this.onLostPointerCaptureBound = (e) => this.handleLostPointerCapture(e);
    this.onWheelBound = (e) => this.handleWheel(e);
    this.onMouseDownBound = (e) => {
      if (this.isAllowed() && e.button === 1 && !isHudEventTarget(e.target)) e.preventDefault();
    };
    this.onAuxClickBound = (e) => {
      if (this.isAllowed() && e.button === 1 && !isHudEventTarget(e.target)) e.preventDefault();
    };
    this.onContextMenuBound = (e) => {
      if (this.isAllowed() && !isHudEventTarget(e.target)) e.preventDefault();
    };
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onWindowBlurBound = () => {
      this.heldKeys.clear();
      this.shiftHeld = false;
      this.clearGestureState();
    };

    const el = options.target;
    el.addEventListener('pointerdown', this.onPointerDownBound);
    el.addEventListener('pointermove', this.onPointerMoveBound);
    el.addEventListener('pointerup', this.onPointerEndBound);
    el.addEventListener('pointercancel', this.onPointerEndBound);
    el.addEventListener('lostpointercapture', this.onLostPointerCaptureBound);
    el.addEventListener('wheel', this.onWheelBound, { passive: false });
    el.addEventListener('mousedown', this.onMouseDownBound);
    el.addEventListener('auxclick', this.onAuxClickBound);
    el.addEventListener('contextmenu', this.onContextMenuBound);
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound);
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('blur', this.onWindowBlurBound);
    }
  }

  private isAllowed(): boolean {
    return !this.disposed && this.options.isActive() && !this.options.isXrActive();
  }

  private clampPitchOffset(nextOffset: number): number {
    const base = this.options.basePitchRad?.() ?? 0;
    const clampedTotal = clampCinemaPitch(base + nextOffset);
    return clampedTotal - base;
  }

  private currentTotalYaw(): number {
    return this.options.getYawRad ? this.options.getYawRad() : this.yawRad;
  }

  private applyLocalMove(forward: number, right: number, up: number): boolean {
    if (!this.options.onMoveChange) return false;
    if (forward === 0 && right === 0 && up === 0) return false;
    const delta = cinemaLocalToWorldDelta(this.currentTotalYaw(), forward, right, up);
    const candidate: CinemaWalkOffset = {
      x: this.moveX + delta.x,
      y: this.moveY + delta.y,
      z: this.moveZ + delta.z,
    };
    const clamped = this.options.clampOffset ? this.options.clampOffset(candidate) : candidate;
    if (clamped.x === this.moveX && clamped.y === this.moveY && clamped.z === this.moveZ) return false;
    this.moveX = clamped.x;
    this.moveY = clamped.y;
    this.moveZ = clamped.z;
    this.options.onMoveChange({ x: this.moveX, y: this.moveY, z: this.moveZ });
    return true;
  }

  private computeTouchDistance(): number | null {
    if (this.activeTouches.size < 2) return null;
    const iter = this.activeTouches.values();
    const a = iter.next().value;
    const b = iter.next().value;
    if (!a || !b) return null;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  private clearGestureState(): void {
    if (this.activePointerId !== null) this.releasePointer(this.activePointerId);
    this.activePointerId = null;
    this.activePointerType = null;
    this.dragMode = 'look';
    this.activeTouches.clear();
    this.lastPinchDistance = null;
  }

  private handleLostPointerCapture(event: PointerEvent): void {
    if (event.target !== this.options.target || this.activePointerId === null || event.pointerId !== this.activePointerId) {
      return;
    }
    this.activePointerId = null;
    this.activePointerType = null;
    this.dragMode = 'look';
  }

  private handlePointerDown(event: PointerEvent): void {
    if (!this.isAllowed()) {
      this.clearGestureState();
      return;
    }
    // Primary touch means no other finger is down: purge stale touch entries even when landing on HUD.
    if (
      event.pointerType === 'touch'
      && event.isPrimary
      && !this.activeTouches.has(event.pointerId)
      && (this.activeTouches.size > 0 || this.activePointerType === 'touch')
    ) {
      this.clearGestureState();
    }
    if (isHudEventTarget(event.target)) return;

    if (event.pointerType === 'touch') {
      this.activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.activeTouches.size >= 2) {
        // Transition cleanly from 1-finger look to 2-finger pinch dolly.
        // Keep touch pointer capture so Touch 1 keeps receiving terminal events; release non-touch drags cleanly.
        if (this.activePointerId !== null) {
          if (this.activePointerType === 'touch') {
            this.activePointerId = null;
            this.activePointerType = null;
            this.dragMode = 'look';
          } else {
            this.releasePointer(this.activePointerId);
          }
        }
        this.lastPinchDistance = this.computeTouchDistance();
        return;
      }
    } else if (this.activeTouches.size > 0) {
      return;
    }

    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    if (this.activePointerId !== null) return;

    this.activePointerId = event.pointerId;
    this.activePointerType = event.pointerType;
    if (event.pointerType === 'mouse' && (event.button === 1 || event.button === 2)) {
      this.dragMode = event.shiftKey ? 'lift' : 'pan';
    } else {
      this.dragMode = 'look';
    }
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    try {
      this.options.target.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic PointerEvents or browsers without capture support fall back cleanly.
    }
  }

  private handlePointerMove(event: PointerEvent): void {
    if (event.pointerType === 'touch' && this.activeTouches.has(event.pointerId)) {
      if (!this.isAllowed()) {
        this.clearGestureState();
        return;
      }
      this.activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.activeTouches.size >= 2) {
        const dist = this.computeTouchDistance();
        if (
          dist !== null
          && this.lastPinchDistance !== null
          && Number.isFinite(dist)
          && Number.isFinite(this.lastPinchDistance)
        ) {
          const deltaPx = dist - this.lastPinchDistance;
          if (Math.abs(deltaPx) > 0.25) {
            this.applyLocalMove(deltaPx * CINEMA_PINCH_METERS_PER_PX, 0, 0);
          }
        }
        this.lastPinchDistance = dist;
        return;
      }
    }

    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    if (!this.isAllowed()) {
      this.clearGestureState();
      return;
    }
    const dx = event.clientX - this.lastClientX;
    const dy = event.clientY - this.lastClientY;
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    if (dx === 0 && dy === 0) return;

    if (this.dragMode === 'pan') {
      // Planet Zoo grab-pan: dragging left pulls the stage left (camera pans right); dragging down pulls closer.
      this.applyLocalMove(dy * CINEMA_PAN_METERS_PER_PX, -dx * CINEMA_PAN_METERS_PER_PX, 0);
      return;
    }
    if (this.dragMode === 'lift') {
      this.applyLocalMove(0, -dx * CINEMA_PAN_METERS_PER_PX, dy * CINEMA_PAN_METERS_PER_PX);
      return;
    }

    // Dragging right pans view right (negative yaw around +Y); dragging up tilts view up (positive pitch).
    this.yawRad = wrapCinemaYaw(this.yawRad - dx * this.yawRadPerPx);
    this.pitchOffsetRad = this.clampPitchOffset(this.pitchOffsetRad - dy * this.pitchRadPerPx);
    this.options.onLookChange(this.yawRad, this.pitchOffsetRad);
  }

  private handlePointerEnd(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      this.activeTouches.delete(event.pointerId);
      try {
        if (this.options.target.hasPointerCapture?.(event.pointerId)) {
          this.options.target.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors on detached elements.
      }
      if (this.activeTouches.size >= 2) {
        this.lastPinchDistance = this.computeTouchDistance();
      } else {
        this.lastPinchDistance = null;
      }
    }
    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    this.releasePointer(event.pointerId);
  }

  private handleWheel(event: WheelEvent): void {
    if (!this.isAllowed() || !this.options.onMoveChange) return;
    if (isHudEventTarget(event.target)) return;
    if (!Number.isFinite(event.deltaY) || event.deltaY === 0) return;
    event.preventDefault();
    // Normalize pixel / line / page scroll deltas cleanly.
    const unitPx = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 240 : 1;
    const clampedPx = Math.max(-220, Math.min(220, event.deltaY * unitPx));
    // Scroll up (negative deltaY) glides forward toward stage; scroll down pulls back.
    const step = -clampedPx * CINEMA_WHEEL_METERS_PER_PX * (event.shiftKey ? CINEMA_WALK_SPRINT_MULTIPLIER : 1);
    this.applyLocalMove(step, 0, 0);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (!this.isAllowed()) return;
    if (event.key === 'Shift') {
      this.shiftHeld = true;
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableElement(event.target)) return;
    if (event.code === 'KeyR' && !event.repeat && this.options.onResetView) {
      event.preventDefault();
      this.options.onResetView();
      return;
    }
    if (!CINEMA_WALK_CODES.has(event.code)) return;
    event.preventDefault();
    this.heldKeys.add(event.code);
  }

  private handleKeyUp(event: KeyboardEvent): void {
    if (event.key === 'Shift') {
      this.shiftHeld = false;
    }
    this.heldKeys.delete(event.code);
  }

  private releasePointer(pointerId: number): void {
    this.activePointerId = null;
    this.activePointerType = null;
    this.dragMode = 'look';
    try {
      if (this.options.target.hasPointerCapture?.(pointerId)) {
        this.options.target.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore release errors on detached elements.
    }
  }

  /** Advance smooth keyboard WASD/Arrow/QE walk each animation frame while active in Cinema mode. */
  public stepWalk(dtSec: number): boolean {
    if (!this.isAllowed() || this.heldKeys.size === 0 || !Number.isFinite(dtSec) || dtSec <= 0) return false;
    const dt = Math.min(CINEMA_MAX_STEP_DT_S, dtSec);
    let forward = 0;
    let right = 0;
    let up = 0;
    if (this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp')) forward += 1;
    if (this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown')) forward -= 1;
    if (this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight')) right += 1;
    if (this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft')) right -= 1;
    if (this.heldKeys.has('KeyE')) up += 1;
    if (this.heldKeys.has('KeyQ')) up -= 1;
    const horizLen = Math.hypot(forward, right);
    if (horizLen > 1) {
      forward /= horizLen;
      right /= horizLen;
    }
    const speed = this.walkSpeedMps * (this.shiftHeld ? CINEMA_WALK_SPRINT_MULTIPLIER : 1);
    return this.applyLocalMove(forward * speed * dt, right * speed * dt, up * speed * 0.72 * dt);
  }

  /**
   * Poll standard gamepads' left stick (`axes[0/1]` = free walk/strafe) and right stick
   * (`axes[2/3]` = smooth look). Strictly disabled when WebXR is active.
   */
  public pollGamepads(
    gamepads: ArrayLike<CinemaLookGamepadLike | null>,
    dtSec: number,
  ): boolean {
    if (!this.isAllowed() || !Number.isFinite(dtSec) || dtSec <= 0) return false;
    const dt = Math.min(0.1, dtSec);
    let moveStickX = 0;
    let moveStickY = 0;
    let lookStickX = 0;
    let lookStickY = 0;
    for (let i = 0; i < gamepads.length; i++) {
      const pad = gamepads[i];
      if (!pad?.connected || pad.mapping !== 'standard' || !pad.axes || pad.axes.length < 4) continue;
      const lx = applyStickDeadzone(pad.axes[0], this.deadzone);
      const ly = applyStickDeadzone(pad.axes[1], this.deadzone);
      const rx = applyStickDeadzone(pad.axes[2], this.deadzone);
      const ry = applyStickDeadzone(pad.axes[3], this.deadzone);
      if (Math.abs(lx) > Math.abs(moveStickX)) moveStickX = lx;
      if (Math.abs(ly) > Math.abs(moveStickY)) moveStickY = ly;
      if (Math.abs(rx) > Math.abs(lookStickX)) lookStickX = rx;
      if (Math.abs(ry) > Math.abs(lookStickY)) lookStickY = ry;
    }

    let changed = false;
    if (moveStickX !== 0 || moveStickY !== 0) {
      changed = this.applyLocalMove(
        -moveStickY * this.walkSpeedMps * dt,
        moveStickX * this.walkSpeedMps * dt,
        0,
      ) || changed;
    }
    if (lookStickX !== 0 || lookStickY !== 0) {
      const nextYaw = wrapCinemaYaw(this.yawRad - lookStickX * this.stickYawSpeed * dt);
      const nextPitch = this.clampPitchOffset(this.pitchOffsetRad - lookStickY * this.stickPitchSpeed * dt);
      if (nextYaw !== this.yawRad || nextPitch !== this.pitchOffsetRad) {
        this.yawRad = nextYaw;
        this.pitchOffsetRad = nextPitch;
        this.options.onLookChange(this.yawRad, this.pitchOffsetRad);
        changed = true;
      }
    }
    return changed;
  }

  public getOffsets(): { yawRad: number; pitchOffsetRad: number } {
    return { yawRad: this.yawRad, pitchOffsetRad: this.pitchOffsetRad };
  }

  public getMoveOffset(): CinemaWalkOffset {
    return { x: this.moveX, y: this.moveY, z: this.moveZ };
  }

  public setOffsets(yawRad: number, pitchOffsetRad: number, notify = false): void {
    this.yawRad = wrapCinemaYaw(yawRad);
    this.pitchOffsetRad = this.clampPitchOffset(pitchOffsetRad);
    if (notify && !this.disposed) {
      this.options.onLookChange(this.yawRad, this.pitchOffsetRad);
    }
  }

  public reset(notify = true): void {
    this.clearGestureState();
    this.heldKeys.clear();
    this.shiftHeld = false;
    this.yawRad = 0;
    this.pitchOffsetRad = 0;
    this.moveX = 0;
    this.moveY = 0;
    this.moveZ = 0;
    if (notify && !this.disposed) {
      this.options.onLookChange(0, 0);
      this.options.onMoveChange?.({ x: 0, y: 0, z: 0 });
    }
  }

  public isDragging(): boolean {
    return this.activePointerId !== null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearGestureState();
    this.heldKeys.clear();
    this.shiftHeld = false;
    const el = this.options.target;
    el.removeEventListener('pointerdown', this.onPointerDownBound);
    el.removeEventListener('pointermove', this.onPointerMoveBound);
    el.removeEventListener('pointerup', this.onPointerEndBound);
    el.removeEventListener('pointercancel', this.onPointerEndBound);
    el.removeEventListener('lostpointercapture', this.onLostPointerCaptureBound);
    el.removeEventListener('wheel', this.onWheelBound);
    el.removeEventListener('mousedown', this.onMouseDownBound);
    el.removeEventListener('auxclick', this.onAuxClickBound);
    el.removeEventListener('contextmenu', this.onContextMenuBound);
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('blur', this.onWindowBlurBound);
    }
  }
}
