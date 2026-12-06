/**
 * Planet Zoo / CAD-style 3D viewport navigation controller for Studio & Pitch Viewer.
 *
 * Strictly imported only by the main Studio/Viewer app (never by `xr-show.html`)
 * so the XR startup bundle stays lean.
 *
 * Controls over the 3D stage viewport:
 *  - Middle-mouse drag: free 3D orbit (yaw + pitch) around the look pivot (auto-scroll suppressed).
 *  - Shift + Middle-mouse drag: screen-space vertical/horizontal pan (elevation lift).
 *  - Right-mouse drag: horizontal ground-plane pan across the venue floor.
 *  - Shift + Right-mouse drag: vertical/screen-space elevation pan.
 *  - Scroll wheel: zoom toward cursor (`OrbitControls.zoomToCursor`).
 *  - Left-mouse drag: classic orbit (preserved for touch/trackpad & existing workflows).
 *  - While holding Middle or Right mouse button: WASD / Arrow keys glide horizontally across
 *    the venue, Q / E glide down / up in altitude, and Shift boosts flight speed 2.5x.
 */

export interface ViewportNavEngine {
  isOrthoOrXrActive(): boolean;
  setOrbitDragModifiers(shiftLift: boolean): void;
  flyCamera(forwardDelta: number, rightDelta: number, upDelta: number): void;
}

export interface ViewportNavController {
  isNavigationButtonHeld(): boolean;
  dispose(): void;
}

const BASE_FLY_SPEED_MPS = 16;
const SPRINT_MULTIPLIER = 2.5;
const MAX_FRAME_DT_S = 0.05;

const NAV_FLIGHT_CODES = new Set([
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

export function isNavFlightKey(code: string): boolean {
  return NAV_FLIGHT_CODES.has(code);
}

export interface FlyVelocity {
  forward: number;
  right: number;
  up: number;
}

/**
 * Pure helper mapping held keyboard codes + Shift sprint to meters/second velocity.
 * Opposing keys cancel cleanly and horizontal diagonal motion is normalized.
 */
export function computeFlyVelocity(heldCodes: ReadonlySet<string>, shiftHeld: boolean): FlyVelocity {
  let forward = 0;
  let right = 0;
  let up = 0;
  if (heldCodes.has('KeyW') || heldCodes.has('ArrowUp')) forward += 1;
  if (heldCodes.has('KeyS') || heldCodes.has('ArrowDown')) forward -= 1;
  if (heldCodes.has('KeyD') || heldCodes.has('ArrowRight')) right += 1;
  if (heldCodes.has('KeyA') || heldCodes.has('ArrowLeft')) right -= 1;
  if (heldCodes.has('KeyE')) up += 1;
  if (heldCodes.has('KeyQ')) up -= 1;

  const horizLen = Math.hypot(forward, right);
  if (horizLen > 1) {
    forward /= horizLen;
    right /= horizLen;
  }

  const speed = BASE_FLY_SPEED_MPS * (shiftHeld ? SPRINT_MULTIPLIER : 1);
  return {
    forward: forward * speed,
    right: right * speed,
    up: up * speed * 0.75,
  };
}

function isEditableTarget(target: EventTarget | null): boolean {
  return typeof HTMLElement !== 'undefined' && target instanceof HTMLElement && (
    target.isContentEditable
    || Boolean(target.closest('textarea,input:not([type=button]),select,[role=textbox]'))
  );
}

export function createViewportNav3d(
  container: HTMLElement,
  engine: ViewportNavEngine,
): ViewportNavController {
  let middleDown = false;
  let rightDown = false;
  let shiftDown = false;
  let dragShiftLift = false;
  let disposed = false;
  let rafId = 0;
  let lastFrameMs = 0;
  const heldKeys = new Set<string>();

  const isNavActive = () => middleDown || rightDown;

  const syncDragModifiers = (shiftLift: boolean) => {
    dragShiftLift = shiftLift;
    if (disposed) return;
    engine.setOrbitDragModifiers(shiftLift);
  };

  const stopFlightLoop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameMs = 0;
  };

  const clearState = () => {
    middleDown = false;
    rightDown = false;
    shiftDown = false;
    heldKeys.clear();
    stopFlightLoop();
    syncDragModifiers(false);
  };

  const stepFlight = (nowMs: number) => {
    rafId = 0;
    if (disposed || !isNavActive() || heldKeys.size === 0 || engine.isOrthoOrXrActive()) {
      lastFrameMs = 0;
      return;
    }
    const dt = lastFrameMs > 0
      ? Math.min(MAX_FRAME_DT_S, Math.max(0, (nowMs - lastFrameMs) / 1000))
      : 1 / 60;
    lastFrameMs = nowMs;
    const vel = computeFlyVelocity(heldKeys, shiftDown);
    if (vel.forward !== 0 || vel.right !== 0 || vel.up !== 0) {
      engine.flyCamera(vel.forward * dt, vel.right * dt, vel.up * dt);
    }
    rafId = requestAnimationFrame(stepFlight);
  };

  const ensureFlightLoop = () => {
    if (disposed || rafId || !isNavActive() || heldKeys.size === 0 || engine.isOrthoOrXrActive()) return;
    lastFrameMs = performance.now();
    rafId = requestAnimationFrame(stepFlight);
  };

  // Prevent Windows/Chromium middle-button auto-scroll icon from hijacking middle-drag orbit.
  const onMouseDown = (e: MouseEvent) => {
    if (e.button === 1 && !engine.isOrthoOrXrActive()) {
      e.preventDefault();
    }
  };
  const onAuxClick = (e: MouseEvent) => {
    if (e.button === 1 && !engine.isOrthoOrXrActive()) {
      e.preventDefault();
    }
  };

  // Capture phase so OrbitControls sees updated mouseButtons & screenSpacePanning on the exact press.
  // Lock dragShiftLift for the duration of the drag so pressing Shift mid-drag for flight sprint
  // never switches an in-progress ground-plane pan into vertical screen-space motion.
  const onPointerDownCapture = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || engine.isOrthoOrXrActive()) return;
    if (e.button !== 1 && e.button !== 2) return;
    const wasActive = isNavActive();
    if (e.button === 1) middleDown = true;
    if (e.button === 2) rightDown = true;
    shiftDown = e.shiftKey;
    if (!wasActive) syncDragModifiers(e.shiftKey);
    ensureFlightLoop();
  };

  const onWindowPointerUp = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (e.button === 1) middleDown = false;
    if (e.button === 2) rightDown = false;
    if (!isNavActive()) {
      heldKeys.clear();
      stopFlightLoop();
      shiftDown = false;
      if (dragShiftLift) syncDragModifiers(false);
    }
  };

  const onWindowMouseUp = (e: MouseEvent) => {
    if (e.button === 1) middleDown = false;
    if (e.button === 2) rightDown = false;
    if (!isNavActive()) {
      heldKeys.clear();
      stopFlightLoop();
      shiftDown = false;
      if (dragShiftLift) syncDragModifiers(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (
      disposed
      || !isNavActive()
      || engine.isOrthoOrXrActive()
      || isEditableTarget(e.target)
      || (typeof document !== 'undefined' && typeof document.querySelector === 'function' && Boolean(document.querySelector('dialog[open],[aria-modal=true]')))
    ) return;
    if (e.key === 'Shift') {
      shiftDown = true;
      return;
    }
    if (!isNavFlightKey(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    heldKeys.add(e.code);
    ensureFlightLoop();
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Shift') {
      shiftDown = false;
    }
    if (heldKeys.delete(e.code) && heldKeys.size === 0) {
      stopFlightLoop();
    }
  };

  const onVisibilityChange = () => {
    if (document.hidden) clearState();
  };

  container.addEventListener('mousedown', onMouseDown);
  container.addEventListener('auxclick', onAuxClick);
  container.addEventListener('pointerdown', onPointerDownCapture, true);
  window.addEventListener('pointerup', onWindowPointerUp);
  window.addEventListener('pointercancel', clearState);
  window.addEventListener('mouseup', onWindowMouseUp);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearState);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    isNavigationButtonHeld: () => !disposed && isNavActive() && !engine.isOrthoOrXrActive(),
    dispose() {
      disposed = true;
      clearState();
      container.removeEventListener('mousedown', onMouseDown);
      container.removeEventListener('auxclick', onAuxClick);
      container.removeEventListener('pointerdown', onPointerDownCapture, true);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', clearState);
      window.removeEventListener('mouseup', onWindowMouseUp);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearState);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}
