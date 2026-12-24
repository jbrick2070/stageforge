/**
 * Planet Zoo / CAD-style 3D viewport navigation controller for Studio & Pitch Viewer.
 *
 * Strictly imported only by the main Studio/Viewer app (never by `xr-show.html`)
 * so the XR startup bundle stays lean.
 *
 * Controls over the 3D stage viewport:
 *  - Direct keyboard flight (no mouse button required): WASD or Up/Down arrows glide forward,
 *    back, left, and right across the venue; Q / E move straight down / straight up in 3D space;
 *    Shift boosts speed 2.5x (while keeping Shift+S Strobe, Shift+D Motor Drop, and Left/Right
 *    arrow cue navigation untouched when no mouse nav button is held).
 *  - Middle-mouse drag: free 3D orbit (yaw + pitch) around the look pivot (auto-scroll suppressed).
 *  - Shift + Middle-mouse drag: screen-space vertical/horizontal pan (elevation lift).
 *  - Right-mouse drag: horizontal ground-plane pan across the venue floor.
 *  - Shift + Right-mouse drag: vertical/screen-space elevation pan.
 *  - Scroll wheel: zoom toward cursor (`OrbitControls.zoomToCursor`).
 *  - Left-mouse drag: classic orbit (preserved for touch/trackpad & existing workflows).
 *  - Holding Middle or Right mouse button also unlocks Left/Right arrow strafing and
 *    Shift+S / Shift+D sprint flight.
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

/** Keys that glide the 3D camera directly without holding a mouse button. */
const DIRECT_FLIGHT_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
]);

export function isNavFlightKey(code: string): boolean {
  return DIRECT_FLIGHT_CODES.has(code) || code === 'ArrowLeft' || code === 'ArrowRight';
}

export function isDirectFlightKey(code: string, shiftKey: boolean): boolean {
  if (!DIRECT_FLIGHT_CODES.has(code)) return false;
  // Shift+S (Strobe) and Shift+D (Motor Drop) stay reserved for DL18 live bumps unless holding mouse nav.
  return !(shiftKey && (code === 'KeyS' || code === 'KeyD'));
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

const DIALOG_SELECTOR = 'dialog[open],[role=dialog],[aria-modal=true]';
const MOUSE_BLOCKED_SELECTOR = `textarea,input:not([type=button]),select,[role=textbox],${DIALOG_SELECTOR}`;
const DIRECT_BLOCKED_SELECTOR =
  `textarea,input:not([type=range]):not([type=color]):not([type=checkbox]):not([type=button]),select,[role=textbox],[role=listbox],[role=combobox],[role=menu],[role=menuitem],[role=tree],[data-no-fly],${DIALOG_SELECTOR},#pro-tools-menu,#sound-settings,#shows-picker-menu`;
const ARROW_BLOCKED_SELECTOR = 'input[type=range],[role=slider],[role=tab],[role=tablist]';

function hasBlockingDialog(): boolean {
  return typeof document !== 'undefined' && typeof document.querySelector === 'function' && Boolean(document.querySelector(DIALOG_SELECTOR));
}

function isBlockedNavTarget(target: EventTarget | null, code: string, navMouseHeld: boolean): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (navMouseHeld) return Boolean(target.closest(MOUSE_BLOCKED_SELECTOR));
  return Boolean(
    target.closest(DIRECT_BLOCKED_SELECTOR)
    || ((code === 'ArrowUp' || code === 'ArrowDown') && target.closest(ARROW_BLOCKED_SELECTOR)),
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

  const stopKeys = () => {
    heldKeys.clear();
    stopFlightLoop();
  };

  const clearState = () => {
    middleDown = false;
    rightDown = false;
    shiftDown = false;
    stopKeys();
    syncDragModifiers(false);
  };

  const pruneBlockedKeys = (target: EventTarget | null) => {
    if (heldKeys.size === 0) return;
    if (hasBlockingDialog()) {
      stopKeys();
      return;
    }
    const navMouseHeld = isNavActive();
    for (const code of [...heldKeys]) {
      if (isBlockedNavTarget(target, code, navMouseHeld)) heldKeys.delete(code);
    }
    if (heldKeys.size === 0) stopFlightLoop();
  };

  const stepFlight = (nowMs: number) => {
    rafId = 0;
    const activeTarget = typeof document !== 'undefined' ? (document.activeElement ?? null) : null;
    pruneBlockedKeys(activeTarget);
    if (disposed || heldKeys.size === 0 || engine.isOrthoOrXrActive()) {
      heldKeys.clear();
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
    if (disposed || rafId || heldKeys.size === 0 || engine.isOrthoOrXrActive()) return;
    lastFrameMs = performance.now();
    rafId = requestAnimationFrame(stepFlight);
  };

  const releaseMouseNav = () => {
    if (!isNavActive()) {
      heldKeys.delete('ArrowLeft');
      heldKeys.delete('ArrowRight');
      if (heldKeys.size === 0) {
        stopFlightLoop();
        shiftDown = false;
      }
      if (dragShiftLift) syncDragModifiers(false);
    }
  };

  // Prevent Windows/Chromium middle-button auto-scroll icon from hijacking middle-drag orbit.
  const preventMiddle = (e: MouseEvent) => {
    if (e.button === 1 && !engine.isOrthoOrXrActive()) e.preventDefault();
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
    releaseMouseNav();
  };

  const onWindowMouseUp = (e: MouseEvent) => {
    if (e.button === 1) middleDown = false;
    if (e.button === 2) rightDown = false;
    releaseMouseNav();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (disposed || engine.isOrthoOrXrActive() || hasBlockingDialog()) {
      if (heldKeys.size > 0) stopKeys();
      return;
    }
    if (e.key === 'Shift') {
      shiftDown = true;
      return;
    }
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    // R11-M6: Admit flight keys ONLY on their initial non-repeat press so holding Shift+S / Shift+D
    // and releasing Shift first never steals ownership from an active Strobe or Motor Drop bump.
    if (e.repeat) {
      if (heldKeys.has(e.code)) e.preventDefault();
      return;
    }
    const navMouseHeld = isNavActive();
    const accepted = navMouseHeld ? isNavFlightKey(e.code) : isDirectFlightKey(e.code, e.shiftKey);
    if (!accepted || isBlockedNavTarget(e.target, e.code, navMouseHeld)) return;
    e.preventDefault();
    shiftDown = Boolean(e.shiftKey);
    heldKeys.add(e.code);
    ensureFlightLoop();
  };

  const onFocusIn = (e: FocusEvent) => {
    pruneBlockedKeys(e.target);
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

  const listeners: ReadonlyArray<readonly [EventTarget, string, EventListener, boolean?]> = [
    [container, 'mousedown', preventMiddle as EventListener],
    [container, 'auxclick', preventMiddle as EventListener],
    [container, 'pointerdown', onPointerDownCapture as EventListener, true],
    [window, 'pointerup', onWindowPointerUp as EventListener],
    [window, 'pointercancel', clearState],
    [window, 'mouseup', onWindowMouseUp as EventListener],
    [window, 'keydown', onKeyDown as EventListener, true],
    [window, 'keyup', onKeyUp as EventListener],
    [window, 'blur', clearState],
    [document, 'focusin', onFocusIn as EventListener],
    [document, 'visibilitychange', onVisibilityChange],
  ];
  for (const [el, ev, fn, cap] of listeners) el.addEventListener(ev, fn, cap);

  return {
    isNavigationButtonHeld: () => !disposed && isNavActive() && !engine.isOrthoOrXrActive(),
    dispose() {
      disposed = true;
      clearState();
      for (const [el, ev, fn, cap] of listeners) el.removeEventListener(ev, fn, cap);
    },
  };
}
