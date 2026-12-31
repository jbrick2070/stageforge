import type { XrPoint3, XrQuaternion } from './audienceExperience';

export type XrShowViewpointId = 'front-row' | 'foh' | 'on-stage' | 'balcony' | 'crowd' | 'spot';
export type XrShowInputTier = 'gaze-dwell' | 'transient-pointer' | 'tracked-pointer' | 'host';
export type XrShowControlId = `seat:${XrShowViewpointId}` | 'spot:pick' | 'build:mirror-wing' | `build:${string}` | 'snap:left' | 'snap:right' | 'reset' | 'vignette'
  | 'eye:seated' | 'eye:standing' | 'spatial-audio' | 'crowd-bed' | 'dismiss-spatial-hint'
  | 'prev-section' | 'play-pause' | 'next-section' | 'restart' | 'mute' | 'retry-audio'
  | 'prev-look' | 'next-look' | 'seek:-15' | 'seek:+15' | 'crowd-dance'
  | 'prev-act' | 'next-act' | `act:${1 | 2 | 3 | 4 | 5 | 6 | 7}`
  | 'hide-hud' | 'show-hud' | 'exit' | 'seat:next' | 'menu:more' | 'menu:back';
export type XrShowActionId = XrShowControlId | 'viewpoint:previous' | 'viewpoint:next' | 'hud:toggle' | 'fullscreen';

interface XrShowControl {
  id: XrShowControlId;
  label: string;
}

export const XR_SHOW_CONTROL_ROWS: readonly (readonly XrShowControl[])[] = [
  [
    { id: 'seat:front-row', label: 'FRONT ROW' },
    { id: 'seat:foh', label: 'FOH' },
    { id: 'seat:on-stage', label: 'ON-STAGE' },
    { id: 'seat:balcony', label: 'BALCONY' },
    { id: 'seat:crowd', label: 'CROWD' },
  ],
  [
    { id: 'snap:left', label: 'SNAP -30°' },
    { id: 'reset', label: 'RESET VIEW' },
    { id: 'snap:right', label: 'SNAP +30°' },
    { id: 'vignette', label: 'VIGNETTE' },
  ],
  [
    { id: 'eye:seated', label: 'SEATED 1.2 m' },
    { id: 'eye:standing', label: 'STANDING 1.6 m' },
    { id: 'spatial-audio', label: 'SPATIAL AUDIO' },
  ],
  [
    { id: 'prev-section', label: 'PREV SECTION' },
    { id: 'play-pause', label: 'PLAY / PAUSE' },
    { id: 'next-section', label: 'NEXT SECTION' },
    { id: 'restart', label: 'RESTART' },
    { id: 'mute', label: 'MUTE' },
  ],
  [
    { id: 'prev-look', label: 'PREV LOOK' },
    { id: 'next-look', label: 'NEXT LOOK' },
    { id: 'seek:-15', label: '-15s' },
    { id: 'seek:+15', label: '+15s' },
    { id: 'crowd-dance', label: 'CROWD: AUTO' },
  ],
  [
    { id: 'hide-hud', label: 'HIDE HUD' },
    { id: 'exit', label: 'EXIT SHOW' },
  ],
];
export const XR_SHOW_CONCERT_ACTS_ROW: readonly XrShowControl[] = [
  { id: 'prev-act', label: 'PREV ACT' },
  { id: 'act:1', label: '1' },
  { id: 'act:2', label: '2' },
  { id: 'act:3', label: '3' },
  { id: 'act:4', label: '4' },
  { id: 'act:5', label: '5' },
  { id: 'act:6', label: '6' },
  { id: 'act:7', label: '7' },
  { id: 'next-act', label: 'NEXT ACT' },
];
export const XR_SHOW_CONCERT_CONTROL_ROW: readonly XrShowControl[] = [
  { id: 'prev-act', label: 'PREV ACT' },
  { id: 'next-act', label: 'NEXT ACT' },
  { id: 'hide-hud', label: 'HIDE HUD' },
  { id: 'exit', label: 'EXIT SHOW' },
];
export const XR_SHOW_RETRY_CONTROL: XrShowControl = { id: 'retry-audio', label: 'TAP TO UNMUTE / RETRY AUDIO' };
export const XR_SHOW_SHOW_HUD_CONTROL: XrShowControl = { id: 'show-hud', label: 'SHOW HUD' };
export const XR_SHOW_SAFETY_LABEL = 'SAFETY LIMIT ≤3/s ACTIVE';
export const XR_SHOW_SPATIAL_HINT_LABEL = 'Headphones? Turn on Spatial Audio';
export const CINEMA_LOOK_MIN_PITCH_RAD = (-42 * Math.PI) / 180;
export const CINEMA_LOOK_MAX_PITCH_RAD = (52 * Math.PI) / 180;

export function clampCinemaPitch(pitchRad: number): number {
  if (!Number.isFinite(pitchRad)) return 0;
  if (pitchRad < CINEMA_LOOK_MIN_PITCH_RAD) return CINEMA_LOOK_MIN_PITCH_RAD;
  if (pitchRad > CINEMA_LOOK_MAX_PITCH_RAD) return CINEMA_LOOK_MAX_PITCH_RAD;
  return pitchRad;
}

export const XR_SHOW_DWELL_MS = 1200;
// A complete fade-out and fade-in spans at least one flash governor interval.
export const XR_SHOW_SNAP_FADE_MS = 175;
export const XR_SHOW_INTERMISSION_FADE_MS = 400;
export const XR_SHOW_INTERMISSION_HOLD_MS = 1200;
export const XR_SHOW_INTERMISSION_WATCHDOG_MS = 8000;
const DWELL_COOLDOWN_MS = 350;

export interface GazeDwellState {
  target: string | null;
  startedAt: number;
  progress: number;
  fired: boolean;
  nextAllowedAt: number;
}

export function createGazeDwellState(): GazeDwellState {
  return { target: null, startedAt: 0, progress: 0, fired: false, nextAllowedAt: -Infinity };
}

export function stepGazeDwell(
  state: GazeDwellState,
  target: string | null,
  nowMs: number,
  trackedPointerAiming = false,
): string | null {
  const available = trackedPointerAiming || !Number.isFinite(nowMs) ? null : target;
  if (state.target !== available || nowMs < state.startedAt) {
    state.target = available;
    state.startedAt = nowMs;
    state.progress = 0;
    state.fired = false;
  }
  if (!available || state.fired) return null;
  state.progress = Math.min(1, (nowMs - state.startedAt) / XR_SHOW_DWELL_MS);
  if (state.progress < 1 || nowMs < state.nextAllowedAt) return null;
  finishGazeDwell(state, available, nowMs);
  return available;
}

/** A pinch or trigger can consume the current dwell without activating twice. */
export function finishGazeDwell(state: GazeDwellState, target: string, nowMs: number) {
  state.target = target;
  state.startedAt = nowMs;
  state.progress = 1;
  state.fired = true;
  state.nextAllowedAt = nowMs + DWELL_COOLDOWN_MS;
}

export function xrRayForward(orientation: XrQuaternion, out: XrPoint3): XrPoint3 {
  const { x, y, z, w } = orientation;
  out.x = -2 * (x * z + w * y);
  out.y = -2 * (y * z - w * x);
  out.z = 2 * (x * x + y * y) - 1;
  return out;
}

export function xrRayUp(orientation: XrQuaternion, out: XrPoint3): XrPoint3 {
  const { x, y, z, w } = orientation;
  out.x = 2 * (x * y - w * z);
  out.y = 1 - 2 * (x * x + z * z);
  out.z = 2 * (y * z + w * x);
  return out;
}

/** Event frames expose a target ray pose even when the input source is absent from the session's inputSources. */
export function hitTestXrShowPointer<T>(
  frame: Pick<XRFrame, 'getPose'>,
  source: Pick<XRInputSource, 'targetRayMode' | 'targetRaySpace'>,
  referenceSpace: XRReferenceSpace,
  hitTest: (origin: XrPoint3, direction: XrPoint3) => T | null,
  direction: XrPoint3,
): T | null {
  if (source.targetRayMode !== 'transient-pointer' && source.targetRayMode !== 'gaze' && source.targetRayMode !== 'tracked-pointer') {
    return null;
  }
  const pose = frame.getPose(source.targetRaySpace, referenceSpace);
  if (!pose) return null;
  return hitTest(pose.transform.position, xrRayForward(pose.transform.orientation, direction));
}

export function xrShowKeyboardAction(key: string): XrShowActionId | null {
  switch (key.toLowerCase()) {
    case ' ': return 'play-pause';
    case '1': return 'seat:front-row';
    case '2': return 'seat:foh';
    case '3': return 'seat:on-stage';
    case '4': return 'seat:balcony';
    case '5': return 'seat:crowd';
    case 'p': return 'prev-section';
    case 'n': return 'next-section';
    case 'j': return 'seek:-15';
    case 'l': return 'seek:+15';
    case '[': return 'prev-look';
    case ']': return 'next-look';
    case ',':
    case 'pageup': return 'prev-act';
    case '.':
    case 'pagedown': return 'next-act';
    case 'c': return 'crowd-dance';
    case 'h': return 'hud:toggle';
    case 'm': return 'mute';
    case 'f': return 'fullscreen';
    case 'escape': return 'exit';
    default: return null;
  }
}

export function shouldHandleXrShowKey(
  event: { key: string; repeat?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  mode: string,
): XrShowActionId | null {
  if (mode !== 'cinema' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return null;
  return xrShowKeyboardAction(event.key);
}

interface XrShowGamepadState {
  buttonsDown: number;
}

const gamepadButtons = [0, 4, 5, 2, 1] as const;
const gamepadActions: readonly XrShowActionId[] = ['play-pause', 'viewpoint:previous', 'viewpoint:next', 'next-section', 'hud:toggle'];

export function createXrShowGamepadState(): XrShowGamepadState {
  return { buttonsDown: 0 };
}

export function pollXrShowGamepads(
  state: XrShowGamepadState,
  gamepads: ArrayLike<Pick<Gamepad, 'connected' | 'mapping' | 'buttons'> | null>,
  activate: (action: XrShowActionId) => void,
) {
  let buttonsDown = 0;
  for (let index = 0; index < gamepads.length; index++) {
    const pad = gamepads[index];
    if (!pad?.connected || pad.mapping !== 'standard') continue;
    for (let button = 0; button < gamepadButtons.length; button++) {
      if (pad.buttons[gamepadButtons[button]]?.pressed) buttonsDown |= 1 << button;
    }
  }
  const pressed = buttonsDown & ~state.buttonsDown;
  state.buttonsDown = buttonsDown;
  for (let index = 0; index < gamepadActions.length; index++) {
    if (pressed & (1 << index)) activate(gamepadActions[index]);
  }
}

/** Bits returned by `stepXrShowPad`. */
export const XR_SHOW_PAD_LEFT = 1;
export const XR_SHOW_PAD_RIGHT = 2;
export const XR_SHOW_PAD_MENU = 4;
export const XR_SHOW_PAD_PLAY = 8;
const PAD_STICK_ON = 0.65;
const PAD_STICK_OFF = 0.35;

export interface XrShowPadState {
  /** One bit per input source: the stick is still held past the release point. */
  latched: number;
  /** A (or X) is bit 0, B (or Y) is bit 1. */
  down: number;
}

type XrShowPadSource = { gamepad?: Pick<Gamepad, 'axes' | 'buttons' | 'mapping'> | null };

export function createXrShowPadState(): XrShowPadState {
  return { latched: 0, down: 0 };
}

/**
 * Headset controllers. Call once per frame. While `enabled` is false nothing fires, but a held
 * stick or button is still remembered, so it cannot fire the moment input comes back.
 * A stick fires once when it passes 0.65 and needs to come back inside 0.35 before it fires again.
 */
export function stepXrShowPad(state: XrShowPadState, sources: ArrayLike<XrShowPadSource>, enabled: boolean): number {
  let latched = 0;
  let down = 0;
  let out = 0;
  for (let index = 0; index < sources.length && index < 8; index++) {
    const pad = sources[index]?.gamepad;
    if (!pad || pad.mapping !== 'xr-standard') continue;
    const raw = pad.axes?.[2];
    const x = typeof raw === 'number' && raw === raw ? raw : 0;
    const bit = 1 << index;
    if (Math.abs(x) >= PAD_STICK_ON || (state.latched & bit && Math.abs(x) > PAD_STICK_OFF)) {
      latched |= bit;
      if (!(state.latched & bit)) out |= x < 0 ? XR_SHOW_PAD_LEFT : XR_SHOW_PAD_RIGHT;
    }
    if (pad.buttons?.[4]?.pressed) down |= 1;
    if (pad.buttons?.[5]?.pressed) down |= 2;
  }
  const pressed = down & ~state.down;
  if (pressed & 1) out |= XR_SHOW_PAD_MENU;
  if (pressed & 2) out |= XR_SHOW_PAD_PLAY;
  state.latched = latched;
  state.down = down;
  if (!enabled) return 0;
  // Two sticks pushed in opposite directions cancel out.
  return (out & 3) === 3 ? out & ~3 : out;
}

export interface XrHeldStickState {
  latchedX: boolean;
  latchedY: boolean;
}

export function createXrHeldStickState(): XrHeldStickState {
  return { latchedX: false, latchedY: false };
}

/**
 * Reads only the controller currently holding a piece in Build mode.
 * Left/right turns (`axes[2]`), up/down raises/lowers (`axes[3]`, up is negative).
 */
export function stepXrHeldStick(
  state: XrHeldStickState,
  source: XrShowPadSource | null | undefined,
): { turn: -1 | 0 | 1; lift: -1 | 0 | 1 } {
  const pad = source?.gamepad;
  if (!pad || pad.mapping !== 'xr-standard') {
    state.latchedX = false;
    state.latchedY = false;
    return { turn: 0, lift: 0 };
  }
  const rawX = pad.axes?.[2];
  const rawY = pad.axes?.[3];
  const x = typeof rawX === 'number' && rawX === rawX ? rawX : 0;
  const y = typeof rawY === 'number' && rawY === rawY ? rawY : 0;
  let turn: -1 | 0 | 1 = 0;
  let lift: -1 | 0 | 1 = 0;
  if (Math.abs(x) >= PAD_STICK_ON || (state.latchedX && Math.abs(x) > PAD_STICK_OFF)) {
    if (!state.latchedX) turn = x < 0 ? -1 : 1;
    state.latchedX = true;
  } else {
    state.latchedX = false;
  }
  if (Math.abs(y) >= PAD_STICK_ON || (state.latchedY && Math.abs(y) > PAD_STICK_OFF)) {
    if (!state.latchedY) lift = y < 0 ? 1 : -1;
    state.latchedY = true;
  } else {
    state.latchedY = false;
  }
  return { turn, lift };
}

const ignoreHapticError = () => {};

/** A short buzz, only when the controller has one. Never throws. */
export function pulseXrShowHaptic(source: XrShowPadSource | null | undefined, strong: boolean) {
  try {
    const actuator = (source?.gamepad as { hapticActuators?: readonly { pulse?: (value: number, ms: number) => unknown }[] } | null | undefined)
      ?.hapticActuators?.[0];
    const result = actuator?.pulse?.(strong ? 0.25 : 0.12, strong ? 18 : 12) as Promise<unknown> | undefined;
    result?.catch?.(ignoreHapticError);
  } catch { /* a missing or broken motor is not an error */ }
}
