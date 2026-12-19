import type { BumpState } from '../types/show';
import { resolveGlobalHotkey, type Capabilities, type GlobalHotkeyAction } from '../viewer/capabilities';

/**
 * Physical keys whose bump action requires a held Shift modifier in Editor mode (`DL18`)
 * to prevent accidental strobe flashes or truss motor drops from single stray letters.
 */
export const SHIFT_GATED_BUMP_CODES: ReadonlySet<string> = new Set(['KeyS', 'KeyD']);

export interface HotkeyResolveInput {
  readonly code: string;
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly repeat?: boolean;
  readonly spaceAction?: 'blackout' | 'playPause';
}

export function resolveSpaceAction(uiDensity: 'focused' | 'full', liveOutputActive: boolean): 'blackout' | 'playPause' {
  return uiDensity === 'focused' && !liveOutputActive ? 'playPause' : 'blackout';
}

export type ExtendedHotkeyAction =
  | GlobalHotkeyAction
  | { readonly type: 'fitStage' }
  | { readonly type: 'toggleShortcuts' };

/**
 * Determine whether the focused element owns activation/navigation keys (`DL18`):
 * buttons, links, sliders, selects, marker controls, dialogs, text editors, and ARIA composite widgets.
 */
export function isInteractiveControlTarget(target: EventTarget | null, code: string, actionType?: string): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = target as Element;
  if (el.closest('select,[role=listbox],[role=combobox],[role=menu],[role=menuitem],[role=tab],[role=tablist],[role=tree],#pro-tools-menu,#sound-settings,#shows-picker-menu')) {
    return true;
  }
  if ((code === 'ArrowLeft' || code === 'ArrowRight' || code === 'PageUp' || code === 'PageDown' || code === 'Home' || code === 'End')
    && el.closest('input[type=range],[role=slider],[aria-label="Take markers"]')) {
    return true;
  }
  if (code === 'Space') {
    const control = el.closest('button,[role=button],summary,input[type=button],input[type=color],input[type=checkbox],a');
    if (
      control
      && !(actionType === 'blackout' && control.matches('button[data-editor-blackout-space]'))
      && !(actionType === 'playPause' && control.matches('button.cue-go'))
    ) {
      return true;
    }
  }
  if (code === 'Enter') {
    if (el.closest('button,[role=button],summary,a,input,select,textarea,[contenteditable="true"],[role=slider],[role=checkbox],[role=switch]')) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve keyboard input under Wave D `DL18` safety policy:
 * - `?` toggles the shortcut overlay (Shift + `/` on US layouts, or direct `?`).
 * - `Shift+F` fits/frames the stage or current selection in 3D view.
 * - `KeyS` (strobe) and `KeyD` (motor drop) require `shiftKey === true` in Editor mode.
 * - `B`, `C`, `F` (without Shift), `L` stay single-key momentary bumps.
 * - `Enter`, `ArrowRight`, `PageDown` = GO and `ArrowLeft`, `PageUp` = Back in BOTH Editor and Viewer.
 * - `Space` stays operator blackout in Editor (ignored if Shift held) and play/pause in Viewer.
 */
export function resolveStageForgeHotkey(
  input: HotkeyResolveInput,
  capabilities: Capabilities,
): ExtendedHotkeyAction | null {
  if (input.ctrlKey || input.metaKey || input.altKey) return null;

  if (input.key === '?' && !input.repeat) {
    return { type: 'toggleShortcuts' };
  }

  if (input.code === 'KeyF' && input.shiftKey && !input.repeat) {
    return { type: 'fitStage' };
  }

  if (input.code === 'KeyK' && !input.shiftKey && capabilities.mutatingHotkeys) {
    return { type: 'blackout' };
  }

  const base = resolveGlobalHotkey(input.code, capabilities, { shiftKey: input.shiftKey });
  if (!base) return null;
  if (base.type === 'blackout' && input.shiftKey) return null;
  if (input.code === 'Space' && base.type === 'blackout' && input.spaceAction === 'playPause') {
    return { type: 'playPause' };
  }
  if (base.type === 'gizmo' && input.shiftKey) return null;
  if (base.type === 'bump' && !SHIFT_GATED_BUMP_CODES.has(input.code) && input.shiftKey) return null;
  return base;
}

export interface PhysicalBumpTracker {
  press(code: string, bumpKey: keyof BumpState): void;
  releaseCode(code: string): keyof BumpState | null;
  releaseAll(): (keyof BumpState)[];
  hasActive(): boolean;
}

/**
 * Tracks accepted momentary keyboard bumps by physical `KeyboardEvent.code` so releasing
 * Shift before S/D (or S/D before Shift) ALWAYS cleanly releases the bump on keyup (`DL18`).
 */
export function createPhysicalBumpTracker(): PhysicalBumpTracker {
  const activeByCode = new Map<string, keyof BumpState>();
  return {
    press(code, bumpKey) {
      activeByCode.set(code, bumpKey);
    },
    releaseCode(code) {
      const key = activeByCode.get(code);
      if (!key) return null;
      activeByCode.delete(code);
      return key;
    },
    releaseAll() {
      const keys = Array.from(new Set(activeByCode.values()));
      activeByCode.clear();
      return keys;
    },
    hasActive() {
      return activeByCode.size > 0;
    },
  };
}

export interface ShortcutEntry {
  readonly keys: string;
  readonly label: string;
  readonly mode?: 'both' | 'editor' | 'viewer' | 'cinema';
}

export interface ShortcutSection {
  readonly id: string;
  readonly title: string;
  readonly entries: readonly ShortcutEntry[];
}

/** Single authoritative shortcut catalog shared by the `?` Shortcut Overlay and Help docs. */
export const SHORTCUT_SECTIONS: readonly ShortcutSection[] = Object.freeze([
  {
    id: 'nav3d',
    title: '3D World Navigation (Planet Zoo Style)',
    entries: [
      { keys: 'WASD / ↑↓', label: 'Move forward, back, left & right (no mouse hold · Shift fast)', mode: 'both' },
      { keys: 'Q / E', label: 'Move straight down / straight up in 3D space (Shift fast)', mode: 'both' },
      { keys: 'Middle-drag / Left-drag', label: 'Orbit around stage pivot', mode: 'both' },
      { keys: 'Right-drag', label: 'Pan horizontally across venue floor', mode: 'both' },
      { keys: 'Shift + Right / Middle-drag', label: 'Lift / lower elevation vertically', mode: 'both' },
      { keys: 'Scroll wheel', label: 'Zoom smoothly toward cursor', mode: 'both' },
      { keys: 'Hold Middle/Right + ←/→', label: 'Strafe left / right (or Shift+S/D sprint while orbiting)', mode: 'both' },
      { keys: 'Shift + F', label: 'Fit stage or frame current selection', mode: 'both' },
      { keys: '1 – 7', label: 'Jump to camera presets (FOH, Front row, Wide, Side, Overhead, Orbit, PA)', mode: 'both' },
    ],
  },
  {
    id: 'cinema3d',
    title: 'Non-VR 360° Cinema Show Mode',
    entries: [
      { keys: 'WASD / Arrow keys', label: 'Walk forward, back & strafe freely (Q/E height, Shift sprint)', mode: 'cinema' },
      { keys: 'Scroll wheel / 2-finger pinch', label: 'Smooth dolly forward & backward along gaze', mode: 'cinema' },
      { keys: 'Left-drag / Right-drag', label: 'Look 360° (Left) · Floor pan (Right/Middle) · Shift lift', mode: 'cinema' },
      { keys: 'Gamepad Left / Right stick', label: 'Walk & strafe (Left) · Smooth look (Right)', mode: 'cinema' },
      { keys: 'R / 1–4 / H', label: 'Reset to seat (R) · Seat teleport (1–4) · Hide/Show HUD (H)', mode: 'cinema' },
    ],
  },
  {
    id: 'cues',
    title: 'Cue Stack, Playback & Editing',
    entries: [
      { keys: 'Enter / → / PageDown', label: 'GO (advance to next cue)', mode: 'both' },
      { keys: '← / PageUp', label: 'Back (previous cue)', mode: 'both' },
      { keys: 'Space', label: 'Operator Blackout (Pro) · Play / Pause (Watch, Lights, Build and Pitch Viewer)', mode: 'both' },
      { keys: 'K', label: 'Operator Blackout (every level)', mode: 'editor' },
      { keys: 'H', label: 'Toggle HUD / Cinema clean viewport', mode: 'both' },
      { keys: 'Ctrl/Cmd + Z · Shift + Z', label: 'Undo / Redo document edits', mode: 'editor' },
      { keys: '?', label: 'Show / hide this shortcut reference', mode: 'both' },
    ],
  },
  {
    id: 'fx',
    title: 'Live FX Bumps, Timing & Stage Tools',
    entries: [
      { keys: 'B / C / F / L', label: 'Hold momentary Blinders, CO₂ Cryo, Smoke, Lasers', mode: 'editor' },
      { keys: 'Shift + S / Shift + D', label: 'Hold Strobe (Shift+S) · Hold Truss Motor Drop (Shift+D)', mode: 'editor' },
      { keys: 'T', label: 'Tap tempo BPM', mode: 'editor' },
      { keys: 'M', label: 'Toggle 3D Measure & safety overlay', mode: 'editor' },
      { keys: 'G / R', label: '3D transform gizmo Move / Rotate (when fixture/prop selected)', mode: 'editor' },
    ],
  },
]);
