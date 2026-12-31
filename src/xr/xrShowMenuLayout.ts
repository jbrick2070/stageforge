import type { XrMenuRect } from './audienceExperience';
import type { XrShowControlId } from './xrShowInput';

/** The pieces of the headset menu that are not the full panel: the closed view and the quick menu. */
export interface XrShowPageButton extends XrMenuRect {
  id: XrShowControlId;
  label: string;
  font?: number;
  /** Drawn with the quick menu labels (PAUSE, SOUND OFF, SEAT: BALCONY ...). */
  quick?: boolean;
}

export type XrShowNextId = 'next-act' | 'next-section' | 'next-look';

export const XR_SHOW_HINT_LABEL = 'Trigger or pinch for the menu';
export const XR_SHOW_SPOT_HINT_LABEL = 'Point where you want to stand';
export const XR_SHOW_HINT_SECONDS = 8;
/** The MENU button shows when the wearer looks down past 15 degrees and stays until they look up past 8. */
export const XR_SHOW_LOOK_DOWN_ON = Math.sin((15 * Math.PI) / 180);
export const XR_SHOW_LOOK_DOWN_OFF = Math.sin((8 * Math.PI) / 180);
/** With the menu closed the plane sits lower, so its button lands about 30 degrees below eye level. */
export const XR_SHOW_CLOSED_OFFSET_Y_M = -0.56;

export const XR_SHOW_QUICK_PANEL = { x: 12, y: 12, width: 1000, height: 590 };
export const XR_SHOW_BUILD_BOUNDS: readonly XrMenuRect[] = [{ id: 'build-panel', x: 12, y: 300, width: 1000, height: 378 }];
export const XR_SHOW_HINT_RECT = { x: 272, y: 424, width: 480, height: 56 };

const closedRetry: XrShowPageButton = { id: 'retry-audio', label: 'TAP FOR SOUND', x: 322, y: 498, width: 380, height: 64, font: 30, quick: true };
const closedTab: XrShowPageButton = { id: 'show-hud', label: 'MENU', x: 382, y: 592, width: 260, height: 64, font: 30, quick: true };

/** Button lists for the closed view, indexed by (sound blocked ? 1 : 0) | (looking down ? 2 : 0). */
export const XR_SHOW_CLOSED_SETS: readonly (readonly XrShowPageButton[])[] = [
  [], [closedRetry], [closedTab], [closedRetry, closedTab],
];

const NEXT_LABELS: Record<XrShowNextId, string> = { 'next-act': 'NEXT ACT', 'next-section': 'NEXT SECTION', 'next-look': 'NEXT LOOK' };
const MARGIN = 28;
const GUTTER = 16;

function row(y: number, height: number, font: number, items: readonly [XrShowControlId, string][]): XrShowPageButton[] {
  const width = (1024 - MARGIN * 2 - GUTTER * (items.length - 1)) / items.length;
  return items.map(([id, label], index) => ({ id, label, x: MARGIN + index * (width + GUTTER), y, width, height, font, quick: true }));
}

/** Four big buttons in two rows, then MORE, CLOSE and EXIT. Slot four turns into TAP FOR SOUND while the sound is blocked. */
export function buildQuickControls(
  next: XrShowNextId,
  soundBlocked: boolean,
  spots = false,
  build = false,
  buildDisabled = false,
): readonly XrShowPageButton[] {
  const firstRow: [XrShowControlId, string][] = spots
    ? [[next, NEXT_LABELS[next]], ['spot:pick', 'MOVE'], ['seat:next', 'SEAT']]
    : [[next, NEXT_LABELS[next]], ['seat:next', 'SEAT']];
  const secondRight: [XrShowControlId, string] = soundBlocked ? ['retry-audio', 'TAP FOR SOUND'] : ['mute', 'SOUND OFF'];
  const secondRow: [XrShowControlId, string][] = build
    ? [['play-pause', 'PLAY'], secondRight, ['build:start', buildDisabled ? 'NO BUILD' : 'BUILD']]
    : [['play-pause', 'PLAY'], secondRight];
  return [
    ...row(214, 122, spots ? 30 : 34, firstRow),
    ...row(352, 122, build ? 30 : 34, secondRow),
    ...row(494, 84, 28, [['menu:more', 'MORE'], ['hide-hud', 'CLOSE'], ['exit', 'EXIT']]),
  ];
}

/** Lower-half build panel buttons (3 rows, 84 px high, 12 px apart from y 358). */
export function buildStageBuildControls(): readonly XrShowPageButton[] {
  return [
    ...row(358, 84, 20, [
      ['build:add-b', 'BLOCK'],
      ['build:add-w', 'WING'],
      ['build:add-c', 'CATWALK'],
      ['build:add-r', 'RISER'],
      ['build:add-m', 'MARQUEE'],
      ['build:add-a', 'ARCH'],
      ['build:add-s', 'STAR'],
      ['build:add-t', 'TENTACLE'],
    ]),
    ...row(454, 84, 24, [
      ['build:undo', 'UNDO'],
      ['build:turn', 'TURN'],
      ['build:lower', 'LOWER'],
      ['build:higher', 'HIGHER'],
      ['build:smaller', 'SMALLER'],
      ['build:bigger', 'BIGGER'],
      ['build:copy', 'COPY'],
      ['build:delete', 'DELETE'],
    ]),
    ...row(550, 84, 26, [
      ['build:done', 'DONE'],
      ['spot:pick', 'MOVE'],
      ['build:mirror-wing', 'MIRROR WING'],
      ['build:cancel', 'CANCEL'],
    ]),
  ];
}

/** Words on a quick or closed button. `seatLabel` names where SEAT goes. */
export function quickButtonLabel(
  button: XrShowPageButton,
  status: { playing: boolean; muted: boolean },
  seatLabel: string,
): string {
  switch (button.id) {
    case 'play-pause': return status.playing ? 'PAUSE' : 'PLAY';
    case 'mute': return status.muted ? 'SOUND ON' : 'SOUND OFF';
    case 'seat:next': return seatLabel;
    default: return button.label;
  }
}

const DEFERRED_AUDIO_CONTROLS = new Set<string>(['retry-audio', 'play-pause', 'restart', 'spatial-audio']);
const DEFERRED_CONFIRM_CONTROLS = new Set<string>(['build:delete', 'build:undo', 'build:done', 'build:mirror-wing', 'build:cancel', 'exit']);
const DWELL_BLOCKED_BUILD_CONTROLS = new Set<string>(['build:cancel', 'build:delete']);

/** Audio controls that need WebXR transient activation from the completed `select` event. */
export function isDeferredAudioControl(id: string): boolean {
  return DEFERRED_AUDIO_CONTROLS.has(id);
}

/** Destructive or committing controls that wait for completed `select` instead of firing on `selectstart`. */
export function isDeferredConfirmControl(id: string): boolean {
  return DEFERRED_CONFIRM_CONTROLS.has(id);
}

/** Build controls excluded from gaze dwell even without a connected controller. */
export function isDwellBlockedBuildControl(id: string): boolean {
  return DWELL_BLOCKED_BUILD_CONTROLS.has(id);
}
