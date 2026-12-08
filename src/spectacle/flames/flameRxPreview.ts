import type { SpectaclePreviewBinding } from '../../types/spectacleTypes';
import type { SpectacleDmxSlotReader } from '../core/spectacleTypes';

/**
 * Wave F2 RX-ONLY DMX/sACN preview binding evaluator for `parameter === 'flameFire'`.
 *
 * Reads ONLY through a read-only `readDmxSlot(universe, slot) → 0..1` callback (present only while RX preview is
 * enabled — OFF by default) and NEVER writes any DMX buffer or transmits anything. Two-channel interlock:
 *  - the ARM slot must read `> 0.5`, otherwise fire is blocked (and an active plume is cut);
 *  - a plume starts only on a RISING edge of the FIRE slot to `>= threshold`;
 *  - repeated high packets never retrigger an active plume;
 *  - the trigger re-arms only after FIRE releases below `threshold - hysteresis`.
 * VIRTUAL PREVIEW ONLY — this is not an ignition interface.
 */

export const FLAME_RX_ARM_LEVEL = 0.5;
/** Longest plume one held fire signal may preview (s); the burst then releases on its own. */
export const FLAME_RX_MAX_HOLD_S = 3;
export const FLAME_RX_MIN_HOLD_S = 0.25;

export interface FlameRxState {
  /** `true` once FIRE released below `threshold - hysteresis` (initially armed only after a low reading). */
  armed: boolean;
  /** Preview-clock start of the active plume, or `-1`. */
  startMs: number;
  /** Preview-clock release of the active plume (`Infinity` while FIRE is held), or `-1`. */
  endMs: number;
  /** Rising edges admitted so far (diagnostics / tests). */
  fires: number;
  /** `true` while ARM is low: any plume was cut on the spot (no release tail) and FIRE is blocked. */
  cut: boolean;
}

export function createFlameRxState(): FlameRxState {
  return { armed: false, startMs: -1, endMs: -1, fires: 0, cut: false };
}

export interface FlameRxStep {
  /** A new plume started on this step. */
  fired: boolean;
  /** A plume is active (burning or releasing) at `clockMs`. */
  active: boolean;
  /** Seconds since the plume started (`-1` when idle). */
  tauSec: number;
  /** Plume hold duration in seconds (`>= FLAME_RX_MIN_HOLD_S`). */
  durSec: number;
}

const read01 = (reader: SpectacleDmxSlotReader, universe: number, slot: number) => {
  const v = reader(universe, slot);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
};

/** True when a binding is a usable two-channel `flameFire` interlock (distinct ARM slot required). */
export function isValidFlameFireBinding(binding: SpectaclePreviewBinding): boolean {
  return binding.parameter === 'flameFire' && binding.armSlot !== undefined && binding.armSlot !== binding.slot;
}

/**
 * Step one `flameFire` binding at preview-clock `clockMs`. Pure apart from the caller-owned `state`; reads exactly
 * the ARM and FIRE slots through `reader` and writes nothing else.
 */
export function stepFlameRxInterlock(
  state: FlameRxState,
  binding: SpectaclePreviewBinding,
  reader: SpectacleDmxSlotReader,
  clockMs: number,
  releaseSec = 0.35,
  out: FlameRxStep = { fired: false, active: false, tauSec: -1, durSec: FLAME_RX_MIN_HOLD_S },
): FlameRxStep {
  out.fired = false;
  if (!isValidFlameFireBinding(binding)) {
    out.active = false;
    out.tauSec = -1;
    return out;
  }
  const arm = read01(reader, binding.universe, binding.armSlot!);
  const fire = read01(reader, binding.universe, binding.slot);
  const threshold = Math.min(1, Math.max(0, binding.threshold));
  const release = Math.max(0, threshold - Math.max(0, binding.hysteresis));
  const armedChannel = arm > FLAME_RX_ARM_LEVEL;

  state.cut = !armedChannel;
  if (!armedChannel) {
    // ARM low: block and cut any plume IMMEDIATELY (no release tail). FIRE held high while disarmed disarms the
    // trigger, so raising ARM later never fires; only FIRE dropping below release re-arms it for a fresh edge.
    state.startMs = -1;
    state.endMs = -1;
    if (fire >= threshold) state.armed = false;
    else if (fire < release) state.armed = true;
  } else if (fire >= threshold) {
    const burning = state.startMs >= 0 && state.endMs === Infinity;
    if (state.armed && !burning) {
      state.armed = false;
      state.startMs = clockMs;
      state.endMs = Infinity;
      state.fires++;
      out.fired = true;
    }
  } else if (fire < release) {
    state.armed = true;
    if (state.startMs >= 0 && state.endMs === Infinity) state.endMs = Math.max(clockMs, state.startMs + FLAME_RX_MIN_HOLD_S * 1000);
  }

  if (state.startMs >= 0 && state.endMs === Infinity && clockMs - state.startMs >= FLAME_RX_MAX_HOLD_S * 1000) {
    state.endMs = state.startMs + FLAME_RX_MAX_HOLD_S * 1000;
  }
  if (state.startMs < 0) {
    out.active = false;
    out.tauSec = -1;
    return out;
  }
  const tau = (clockMs - state.startMs) / 1000;
  const dur = state.endMs === Infinity ? Math.max(FLAME_RX_MIN_HOLD_S, tau + 1) : Math.max(0, (state.endMs - state.startMs) / 1000);
  out.tauSec = tau;
  out.durSec = dur;
  out.active = tau <= dur + releaseSec;
  if (!out.active && state.endMs !== Infinity) {
    state.startMs = -1;
    state.endMs = -1;
  }
  return out;
}
