import {
  XR_SHOW_MAX_BLINDER,
  XR_SHOW_MAX_LED_SPEED,
  XR_SHOW_MAX_SMOKE,
} from '../data/demoLooks';
import type { BumpState, LedVisualMode, ShowState } from '../types/show';

export const XR_RENDER_MAX_BLINDER = XR_SHOW_MAX_BLINDER;
export const XR_RENDER_MAX_SMOKE = XR_SHOW_MAX_SMOKE;
export const XR_RENDER_MAX_LED_SPEED = XR_SHOW_MAX_LED_SPEED;

function clampFinite(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export interface XrRenderStateScratch {
  state: ShowState;
  laser: ShowState['laser'];
  atmo: ShowState['atmo'];
  led: ShowState['led'];
}

export function createXrRenderStateScratch(initial: ShowState): XrRenderStateScratch {
  const laser = { ...initial.laser };
  const atmo = { ...initial.atmo };
  const led = { ...initial.led };
  const state: ShowState = {
    ...initial,
    laser,
    atmo,
    led,
  };
  return { state, laser, atmo, led };
}

export function createXrRenderBumpScratch(): BumpState {
  return {
    blinder: false,
    strobe: false,
    co2: false,
    smoke: false,
    laser: false,
    motorDrop: false,
  };
}

export function clampXrRenderBlinder(level: number, active: boolean): number {
  if (!active) return level;
  return clampFinite(level, 0, XR_RENDER_MAX_BLINDER);
}

export function clampXrRenderStrobe(level: number, active: boolean): number {
  return active ? 0 : level;
}

export function clampXrRenderSmoke(level: number, active: boolean): number {
  if (!active) return level;
  return clampFinite(level, 0, XR_RENDER_MAX_SMOKE);
}

export function clampXrRenderCo2(co2Active: boolean, xrActive: boolean): boolean {
  return xrActive ? false : co2Active;
}

export function clampXrRenderLedSpeed(speed: number, active: boolean): number {
  if (!active) return speed;
  return clampFinite(speed, 0, XR_RENDER_MAX_LED_SPEED);
}

export function clampXrRenderLedMode(mode: LedVisualMode, active: boolean): LedVisualMode {
  return active && mode === 'strobe_bars' ? 'spectrum' : mode;
}

/**
 * Zero-allocation render-domain XR safety clamp for `ShowState`.
 * Never mutates `src` (authored ShowState and physical DMX semantics stay intact).
 * Enforces: no audioMap overrides, zero strobe, blinder <= 0.55, zero laser strobe &
 * audience scan, smoke <= 0.12, CO2 off, LED speed <= 0.35, and no `strobe_bars`.
 */
export function clampXrRenderStateInto(
  src: ShowState,
  scratch: XrRenderStateScratch,
): ShowState {
  const dst = scratch.state;
  dst.movingGroups = undefined;
  dst.focusMarkId = undefined;
  dst.audioMap = undefined;
  dst.concertOptics = undefined;
  Object.assign(dst, src);

  const laser = scratch.laser;
  laser.projectors = undefined;
  laser.patternSegments = undefined;
  laser.colorA = undefined;
  laser.colorB = undefined;
  Object.assign(laser, src.laser);
  laser.strobe = 0;
  laser.audienceScan = false;

  const atmo = scratch.atmo;
  Object.assign(atmo, src.atmo);
  atmo.smokeOutput = clampFinite(src.atmo.smokeOutput, 0, XR_RENDER_MAX_SMOKE);
  atmo.co2Active = false;
  atmo.co2AutoOnDrop = false;

  const led = scratch.led;
  Object.assign(led, src.led);
  led.visualMode = clampXrRenderLedMode(src.led.visualMode, true);
  led.speed = clampFinite(src.led.speed, 0, XR_RENDER_MAX_LED_SPEED);

  dst.audioMap = undefined;
  dst.strobeRate = 0;
  dst.blinderLevel = clampFinite(src.blinderLevel, 0, XR_RENDER_MAX_BLINDER);
  dst.laser = laser;
  dst.atmo = atmo;
  dst.led = led;
  return dst;
}

/**
 * Zero-allocation render-domain XR safety clamp for momentary `BumpState`.
 * Suppresses strobe and CO2 bumps directly; blinder and smoke bumps remain bounded
 * downstream by `clampXrRenderBlinder` (<= 0.55) and `clampXrRenderSmoke` (<= 0.12).
 */
export function clampXrRenderBumpInto(
  src: BumpState,
  scratch: BumpState,
): BumpState {
  scratch.blinder = src.blinder;
  scratch.strobe = false;
  scratch.co2 = false;
  scratch.smoke = src.smoke;
  scratch.laser = src.laser;
  scratch.motorDrop = src.motorDrop;
  return scratch;
}
