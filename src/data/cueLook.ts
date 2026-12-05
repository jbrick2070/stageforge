import type { ScreenRef, ShowCue, ShowState } from '../types/show';
import {
  cloneConcertOptics,
  isDefaultConcertOptics,
  normalizeConcertOptics,
} from './concertOptics';
import { applyDeskPatch } from './movingGroups';

/**
 * Shared predicate identifying a full look snapshot (as opposed to a partial cue or timeline delta).
 * All full captured cues, built-in scene cues, and recording t=0 snapshots populate these subsystems.
 */
export function isFullLookSnapshot(state: Partial<ShowState>): state is ShowState {
  return (
    state.laser !== undefined &&
    state.motors !== undefined &&
    state.atmo !== undefined &&
    state.led !== undefined
  );
}

/** Normalize live look state so empty `audioMap` markers and all-default `concertOptics` are omitted. */
export function normalizeLookAudioMap(look: ShowState): ShowState {
  const dropAudio = Boolean(look.audioMap && look.audioMap.mappings.length === 0);
  const dropOptics = look.concertOptics !== undefined && isDefaultConcertOptics(look.concertOptics);
  if (dropAudio || dropOptics) {
    const copy = { ...look };
    if (dropAudio) delete copy.audioMap;
    if (dropOptics) delete copy.concertOptics;
    return copy;
  }
  return look;
}

/**
 * Apply a timeline event's look snapshot or partial patch cleanly:
 * - Full snapshots replace the look; an absent or empty `audioMap` clears any prior mappings.
 * - Partial patches inherit `audioMap` when omitted, replace it when non-empty, and clear it when `{ mappings: [] }`.
 */
export function applyTimelineLookPatch(prior: ShowState, patch: Partial<ShowState>): ShowState {
  // Distinguish a genuine full timeline snapshot (which carries the complete historical ShowState
  // scalar field set alongside the 4 subsystems, allowing legacy v1-v7 omission of `bpm`) from
  // partial deltas (including historical 8-key captured-cue deltas) so unchanged optional fields
  // (`movingGroups`, `focusMarkId`, `audioMap`) survive replay and seek (Codex review-04 R3).
  const full =
    isFullLookSnapshot(patch) &&
    patch.masterDimmer !== undefined &&
    patch.blackout !== undefined &&
    patch.autoDirector !== undefined &&
    patch.audioReactive !== undefined &&
    patch.beamIntensity !== undefined &&
    patch.washIntensity !== undefined &&
    patch.beamZoom !== undefined &&
    patch.goboPrism !== undefined &&
    patch.primaryColor !== undefined &&
    patch.accentColor !== undefined &&
    patch.colorSplitMode !== undefined &&
    patch.movementMode !== undefined &&
    patch.movementSpeed !== undefined &&
    patch.movementSpread !== undefined &&
    patch.manualPan !== undefined &&
    patch.manualTilt !== undefined &&
    patch.strobeRate !== undefined &&
    patch.blinderLevel !== undefined &&
    patch.bloomStrength !== undefined;
  // Always merge over `prior` so legacy v1-v7 snapshots missing required fields (e.g. bpm) never drop them to undefined,
  // while clearing optional top-level fields omitted by a full snapshot so stale live overrides cannot leak across seeks.
  const next: ShowState = { ...prior, ...patch };
  if (full) {
    if (patch.movingGroups === undefined) delete next.movingGroups;
    if (patch.focusMarkId === undefined) delete next.focusMarkId;
    if (patch.audioMap && patch.audioMap.mappings.length > 0) {
      next.audioMap = structuredClone(patch.audioMap);
    } else {
      delete next.audioMap;
    }
    if (patch.concertOptics !== undefined && !isDefaultConcertOptics(patch.concertOptics)) {
      next.concertOptics = cloneConcertOptics(normalizeConcertOptics(patch.concertOptics));
    } else {
      delete next.concertOptics;
    }
  } else {
    if (Object.prototype.hasOwnProperty.call(patch, 'audioMap')) {
      if (patch.audioMap && patch.audioMap.mappings.length > 0) {
        next.audioMap = structuredClone(patch.audioMap);
      } else {
        delete next.audioMap;
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'concertOptics')) {
      if (patch.concertOptics !== undefined && !isDefaultConcertOptics(patch.concertOptics)) {
        next.concertOptics = cloneConcertOptics(normalizeConcertOptics(patch.concertOptics));
      } else {
        delete next.concertOptics;
      }
    }
  }
  return next;
}

export function cueLook(previous: ShowState, cue: ShowCue, automatic = false): ShowState {
  const state = cue.state;
  const fullScene = isFullLookSnapshot(state);
  const captured = state.masterDimmer !== undefined;
  // A focus-only cue selects manual aim even when the previous look was running a chase.
  const patch = state.focusMarkId && state.movementMode === undefined ? { ...state, movementMode: 'manual' as const } : state;
  const next: ShowState = {
    ...applyDeskPatch(previous, patch),
    ...(state.movementMode !== undefined && captured && !state.movingGroups
      && previous.movingGroups ? { movingGroups: {} } : {}),
    autoDirector: automatic && previous.autoDirector,
    bpm: state.bpm ?? previous.bpm,
    masterDimmer: state.masterDimmer ?? previous.masterDimmer,
    blackout: state.blackout ?? false,
    laser: state.laser ?? previous.laser,
    motors: state.motors ? {
      ...previous.motors, ...state.motors,
      podTargets: captured || Object.keys(state.motors.podTargets).length ? state.motors.podTargets : previous.motors.podTargets,
    } : previous.motors,
    atmo: state.atmo ? { ...previous.atmo, ...state.atmo } : previous.atmo,
    led: state.led ? {
      ...previous.led, ...state.led,
      tourText: captured ? state.led.tourText : previous.led.tourText,
      customMediaUrl: previous.led.customMediaUrl,
      customMediaType: previous.led.customMediaType,
    } : previous.led,
  };
  for (const kind of ['beam', 'wash'] as const) {
    const aim = state.movingGroups?.[kind];
    if (aim?.focusMarkId && aim.movementMode === undefined) {
      next.movingGroups = { ...next.movingGroups, [kind]: { ...aim, movementMode: 'manual' } };
    }
  }
  if (state.audioMap !== undefined) {
    if (state.audioMap.mappings.length > 0) {
      next.audioMap = structuredClone(state.audioMap);
    } else {
      delete next.audioMap;
    }
  } else if (fullScene && 'audioMap' in next) {
    // Full cues (captured or built-in presets) without audioMap clear previous live mappings (delete key so sameValue matches).
    delete next.audioMap;
  }
  if (state.concertOptics !== undefined) {
    if (!isDefaultConcertOptics(state.concertOptics)) {
      next.concertOptics = cloneConcertOptics(normalizeConcertOptics(state.concertOptics));
    } else {
      delete next.concertOptics;
    }
  } else if (fullScene && 'concertOptics' in next) {
    // Full cues without concertOptics clear previous live concertOptics to default.
    delete next.concertOptics;
  }
  return next;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const fields = Object.entries(a);
  return fields.length === Object.keys(b).length &&
    fields.every(([key, value]) => Object.hasOwn(b, key) && sameValue(value, (b as Record<string, unknown>)[key]));
}

// A v1 file stores the live look and stack position. Inherited fields on a
// partial cue and session-only media URLs do not indicate an operator edit.
export function differsFromCue(look: ShowState, cue: ShowCue | undefined, screen: ScreenRef) {
  if (!cue) return false;
  if (cue.screen && (cue.screen.kind !== screen.kind || cue.screen.name !== screen.name)) return true;
  const normalized = normalizeLookAudioMap(look);
  return !sameValue(normalized, cueLook(normalized, cue, normalized.autoDirector));
}
