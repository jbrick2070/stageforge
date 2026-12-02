import { isSignalTower } from '../data/signalTower';
import { canMoveHoistHeight, usesMotorPatternSpeed } from '../data/trussMotors';
import { buildDmxPatch } from '../data/dmxPatch';
import { hasExtendedDmx } from '../data/dmxUniverses';
import { getCatalogEntry } from '../data/equipmentCatalog';
import { applyDeskPatch, headLook } from '../data/movingGroups';
import type {
  ColorSplitMode, HeadGroup, HeadLook, LaserPattern, LedVisualMode, MotorMode, MovementMode, RigConfig, ShowCue, ShowState,
} from '../types/show';

export const APC_LIFT_ID = 'deep-house-lift';
const rigAnchor = (group: { id: string; type: string }) =>
  (group.id === 'deep-house-beams' && group.type === 'beam') ||
  (group.id === 'deep-house-wash' && group.type === 'wash');

// APC40 mkII pad colours come in fours: pale, full, dim, dimmest. A pad rests at the dim shade of its
// colour and shows the full shade when it is the selected choice, so what is active reads at a glance.
// (A paler shade for "selected" was tried first and looked like a fault on the real controller.)
const colors = [
  { name: 'Red', hex: '#ff243f', led: 6, selectedLed: 5 },
  { name: 'Amber', hex: '#ff931a', led: 10, selectedLed: 9 },
  { name: 'Yellow', hex: '#ffe644', led: 14, selectedLed: 13 },
  { name: 'Green', hex: '#25ee75', led: 22, selectedLed: 21 },
  { name: 'Cyan', hex: '#20e7f8', led: 38, selectedLed: 37 },
  { name: 'Blue', hex: '#397aff', led: 42, selectedLed: 41 },
  { name: 'Violet', hex: '#b15aff', led: 50, selectedLed: 49 },
  { name: 'White', hex: '#ffffff', led: 2, selectedLed: 3 },
] as const;

export type ApcPatch =
  | { kind: 'lighting'; primary: string; accent: string }
  | { kind: 'laserColor'; primary: string }
  | { kind: 'wall'; mode: LedVisualMode }
  | { kind: 'movement'; mode: MovementMode }
  | { kind: 'laserPattern'; pattern: LaserPattern }
  | { kind: 'split'; mode: ColorSplitMode }
  | { kind: 'truss'; mode: MotorMode }
  | { kind: 'toggle'; what: 'prism' | 'beatSync' }
  | { kind: 'cue'; id: string };
type ApcPad = { name: string; hex: string; accent?: string; led: number; selectedLed: number; action: ApcPatch };

const palettes = [
  ['Ember', 0, 1], ['Afterglow', 1, 6], ['Acid Garden', 2, 3], ['Lagoon', 3, 4],
  ['Blue Hour', 4, 5], ['Ultraviolet', 5, 6], ['Orchid', 6, 0], ['Daybreak', 7, 1],
] as const;
const wallLooks = [
  ['Wall Tunnel', 'tunnel'], ['Wall Grid', 'cybergrid'], ['Wall Spectrum', 'spectrum'],
  ['Wall Plasma', 'plasma'], ['Wall Mandala', 'mandala'], ['Wall Deep House', 'tour_text'],
] as const;
const cueLooks = [
  ['Intro', 5], ['Groove', 4], ['Build', 6], ['Peak', 0],
  ['Close', 1], ['Smoke Blue', 5], ['Acid Break', 3], ['White Room', 7],
] as const;

export const APC_CUE_IDS = cueLooks.map(([name]) => 'deep-house-' + name.toLowerCase().replaceAll(' ', '-'));
const cuePads: ApcPad[] = cueLooks.map(([name, color], index) => ({
  ...colors[color], name, action: { kind: 'cue', id: APC_CUE_IDS[index] },
}));
export const APC_ROWS: readonly { name: string; pads: readonly ApcPad[] }[] = [
  { name: 'Lighting color', pads: colors.map(color => ({
    ...color, action: { kind: 'lighting', primary: color.hex, accent: color.hex },
  })) },
  { name: 'Virtual laser color', pads: colors.map(color => ({
    ...color, action: { kind: 'laserColor', primary: color.hex },
  })) },
  { name: 'Lighting palettes', pads: palettes.map(([name, first, second]) => ({
    ...colors[first], name, accent: colors[second].hex,
    action: { kind: 'lighting', primary: colors[first].hex, accent: colors[second].hex },
  })) },
  { name: 'Wall and movement', pads: [
    ...wallLooks.map(([name, mode], index): ApcPad => ({
      ...colors[index], name, action: { kind: 'wall', mode },
    })),
    { ...colors[6], name: 'Movement Circle', action: { kind: 'movement', mode: 'circle' } },
    { ...colors[7], name: 'Movement Fan', action: { kind: 'movement', mode: 'fan' } },
  ] },
  { name: 'Cue looks', pads: cuePads },
];
export const APC_PADS = APC_ROWS.flatMap(row => row.pads);
export const APC_SCENES = cuePads.slice(0, 5);

export const APC_FADERS = [
  ['beamIntensity', 'Beam level'], ['washIntensity', 'Wash level'], ['laser', 'Virtual laser level'],
  ['wall', 'LED wall brightness'], ['haze', 'Haze level'], ['lift', 'Simulated lift height'],
  ['movementSpeed', 'Movement speed'], ['beamZoom', 'Beam width'], ['masterDimmer', 'Master dimmer'],
] as const;
export type ApcFader = (typeof APC_FADERS)[number][0];
/** The five columns that are a level: what flash, solo and all-flash act on. */
export const APC_LEVELS = ['beamIntensity', 'washIntensity', 'laser', 'wall', 'haze'] as const satisfies readonly ApcFader[];

/**
 * Continuous controls beyond the faders. On the desk every one runs 0..1, whatever range the show keeps.
 * The first eight are the knobs above the faders: each shapes the column it sits over. The next eight are
 * the knobs on the right: knob N is column N's speed where that column has one, and the rest shape the laser.
 * Both rows are live at once, so a column's shape and speed can be played together, one hand each.
 */
export const APC_KNOBS = [
  ['beamSpread', 'Beam spread'], ['washSpread', 'Wash spread'], ['laserTilt', 'Laser tilt'], ['wallSpeed', 'Wall speed'],
  ['smoke', 'Smoke level'], ['liftTilt', 'Lift tilt'], ['strobeRate', 'Strobe rate'], ['blinder', 'Blinder level'],
  ['beamSpeed', 'Beam speed'], ['washSpeed', 'Wash speed'], ['laserSpeed', 'Laser speed'], ['laserRotation', 'Laser rotation'],
  ['laserWidth', 'Laser width'], ['trussSpeed', 'Truss speed'], ['laserHeight', 'Laser height'], ['laserStrobe', 'Laser strobe'],
  ['glow', 'Glow'], ['tempo', 'Tempo'],
] as const;
export type ApcKnob = (typeof APC_KNOBS)[number][0];
/** Anything with a 0..1 value on the desk: a fader or a knob. */
export type ApcDial = ApcFader | ApcKnob;
/** Knobs whose middle is "none": drawn from the centre on the controller's light ring. */
export const APC_CENTRED_KNOBS: readonly ApcKnob[] = ['laserTilt', 'liftTilt'];
const TEMPO_MIN = 70;
const TEMPO_SPAN = 110;
/** One BPM, as a share of the tempo knob's whole travel. */
export const APC_TEMPO_STEP = 1 / TEMPO_SPAN;
export const apcTempoBpm = (value: number) => Math.round((TEMPO_MIN + Math.max(0, Math.min(1, value)) * TEMPO_SPAN) * 10) / 10;

/**
 * The Clip Stop button under a column takes that column's fader to zero, and brings it back at the level it
 * had when pressed again. For a level that is a stop. For the other three it is the low end of the fader:
 * the lift at its lowest trim, the slowest movement (the heads still drift at zero) and the narrowest beam.
 */
export const APC_STOPS = [
  ['beamIntensity', 'Stop beams'], ['washIntensity', 'Stop washes'], ['laser', 'Stop laser'],
  ['wall', 'Stop wall'], ['haze', 'Stop haze'], ['lift', 'Lower lift'], ['movementSpeed', 'Slow movement'],
  ['beamZoom', 'Narrow beams'],
] as const satisfies readonly (readonly [ApcFader, string])[];

/** Which moving heads the colour pads, movement looks and colour split address. */
export type ApcHeads = 'all' | HeadGroup;
export type ApcBump = 'blinder' | 'strobe' | 'co2' | 'smoke' | 'laser' | 'motorDrop';
/** Something that lasts only while its button is held. */
export type ApcHoldId = `flash:${ApcFader}` | `solo:${ApcFader}` | `bump:${ApcBump}` | 'movement' | 'prism' | 'all';
export type ApcCommand = 'play' | 'prevCue' | 'nextCue' | 'firstCue' | 'prevCamera' | 'nextCamera' |
  'tapTempo' | 'nudgeEarlier' | 'nudgeLater' | 'autoLd' | 'clear';
export type ApcAction = ApcPatch
  | { kind: 'fader'; fader: ApcDial; value: number }
  | { kind: 'stop'; fader: ApcFader }
  | { kind: 'hold'; id: ApcHoldId; down: boolean }
  | { kind: 'command'; command: ApcCommand }
  | { kind: 'heads'; heads: ApcHeads }
  | { kind: 'blackout' };

/** How a button's light is driven on an APC40 mkII: one colour, either shade of the two-colour A/B light, or no light. */
type ApcLamp = 'mono' | 'yellow' | 'orange' | 'none';
export type ApcButton = {
  id: string; label: string; action: ApcAction;
  /** The APC40 mkII note, and the track channel for the per-column buttons (null: the channel is ignored). */
  note: number; channel: number | null; lamp: ApcLamp;
};
const hold = (id: ApcHoldId): ApcAction => ({ kind: 'hold', id, down: true });
const column = (prefix: string, note: number, lamp: ApcLamp, items: readonly (readonly [string, string, ApcAction])[]): ApcButton[] =>
  items.map(([id, label, action], channel) => ({ id: prefix + id, label, action, note, channel, lamp }));
const single = (id: string, label: string, action: ApcAction, note: number, lamp: ApcLamp = 'mono'): ApcButton =>
  ({ id, label, action, note, channel: null, lamp });
const flashNames = ['Flash beams', 'Flash washes', 'Flash laser', 'Flash wall', 'Flash haze', 'Raise lift', 'Fast movement', 'Wide beams'];
const movementLooks = [
  ['fan', 'Move Fan'], ['sweep', 'Move Sweep'], ['circle', 'Move Circle'], ['figure8', 'Move Figure 8'],
  ['flyout', 'Move Flyout'], ['wave', 'Move Wave'], ['ballyhoo', 'Move Ballyhoo'], ['crowd_scan', 'Move Crowd scan'],
] as const satisfies readonly (readonly [MovementMode, string])[];
const laserPatterns = [
  ['liquid_sky', 'Laser Liquid Sky'], ['tunnel', 'Laser Tunnel'], ['fan', 'Laser Beam Fan'], ['wave', 'Laser Sine Wave'],
  ['matrix', 'Laser Matrix Cage'], ['starburst', 'Laser Starburst'], ['horizon', 'Laser Horizon Scan'], ['dual_cones', 'Laser Dual Vortex'],
] as const satisfies readonly (readonly [LaserPattern, string])[];
const splits = [
  ['solid', 'Split Solid'], ['alternate', 'Split Alternate'], ['gradient', 'Split Gradient'], ['rainbow', 'Split Rainbow'],
] as const satisfies readonly (readonly [ColorSplitMode, string])[];
const trussModes = [
  ['manual', 'Truss Manual hoists'], ['high', 'Truss High roof'], ['low', 'Truss Low intimate'], ['wave', 'Truss Kinetic wave'],
] as const satisfies readonly (readonly [MotorMode, string])[];

/**
 * Every button beyond the pads, scenes and Clip Stop row, grouped the way the controller is laid out.
 * Each row of per-column buttons does one kind of thing, and the column says which fixture.
 * Akai APC40 Mk2 Communications Protocol v1.2, pages 15–17 and 30–33, for the notes and lights.
 */
export const APC_BUTTON_GROUPS: readonly { name: string; hardware: string; buttons: readonly ApcButton[] }[] = [
  { name: 'Flash', hardware: 'Track Select: full while held', buttons:
    column('flash:', 0x33, 'mono', APC_FADERS.slice(0, 8).map(([fader], index) =>
      [fader, flashNames[index], hold(`flash:${fader}`)] as const)) },
  // Under Stop All Clips on the controller. The blackout there hides the look and gives it back;
  // this one takes every level to zero for good and blacks the stage out, to be built up again by hand.
  { name: 'Clear', hardware: 'Master: everything dark, rebuilt from zero', buttons: [
    single('do:clear', 'Clear to dark', { kind: 'command', command: 'clear' }, 0x50),
  ] },
  { name: 'Solo and specials', hardware: 'Solo: while held', buttons: column('', 0x31, 'mono', [
    ...APC_LEVELS.map((fader, index) =>
      ['solo:' + fader, 'Solo ' + ['beams', 'washes', 'laser', 'wall', 'haze'][index], hold(`solo:${fader}`)] as const),
    ['bump:motorDrop', 'Truss drop', hold('bump:motorDrop')], ['hold:movement', 'Hold movement', hold('movement')],
    ['hold:prism', 'Prism', hold('prism')],
  ]) },
  { name: 'Movement look', hardware: 'Activator 1–8', buttons: column('move:', 0x32, 'mono',
    movementLooks.map(([mode, label]) => [mode, label, { kind: 'movement', mode }] as const)) },
  { name: 'Laser pattern', hardware: 'Record Arm 1–8', buttons: column('laser:', 0x30, 'mono',
    laserPatterns.map(([pattern, label]) => [pattern, label, { kind: 'laserPattern', pattern }] as const)) },
  { name: 'Colour split and truss', hardware: 'A/B 1–8', buttons: [
    ...column('split:', 0x42, 'yellow', splits.map(([mode, label]) => [mode, label, { kind: 'split', mode }] as const)),
    ...column('truss:', 0x42, 'orange', trussModes.map(([mode, label]) => [mode, label, { kind: 'truss', mode }] as const))
      .map((button, index) => ({ ...button, channel: 4 + index })),
  ] },
  { name: 'Effects', hardware: 'The eight buttons under the right-hand knobs', buttons: [
    single('bump:blinder', 'Blinders', hold('bump:blinder'), 0x3a), single('bump:strobe', 'Strobe', hold('bump:strobe'), 0x3b),
    single('bump:co2', 'CO2', hold('bump:co2'), 0x3c), single('bump:smoke', 'Smoke', hold('bump:smoke'), 0x3d),
    single('bump:laser', 'Laser burst', hold('bump:laser'), 0x3e), single('toggle:prism', 'Prism on', { kind: 'toggle', what: 'prism' }, 0x3f),
    single('truss:v_tilt', 'Truss V-chevron', { kind: 'truss', mode: 'v_tilt' }, 0x40),
    single('truss:breathe', 'Truss Breathe', { kind: 'truss', mode: 'breathe' }, 0x41),
  ] },
  { name: 'Pads address', hardware: 'Pan, Sends, User', buttons: [
    single('heads:all', 'All heads', { kind: 'heads', heads: 'all' }, 0x57),
    single('heads:beam', 'Beams only', { kind: 'heads', heads: 'beam' }, 0x58),
    single('heads:wash', 'Washes only', { kind: 'heads', heads: 'wash' }, 0x59),
  ] },
  { name: 'Music and tempo', hardware: 'Play, Record, Session, Metronome, Tap Tempo, Nudge', buttons: [
    single('do:play', 'Play or pause music', { kind: 'command', command: 'play' }, 0x5b),
    single('wall:strobe_bars', 'Wall Strobe bars', { kind: 'wall', mode: 'strobe_bars' }, 0x5d),
    single('do:autoLd', 'Auto-LD', { kind: 'command', command: 'autoLd' }, 0x66),
    single('toggle:beatSync', 'Beat sync', { kind: 'toggle', what: 'beatSync' }, 0x5a),
    single('do:tapTempo', 'Tap tempo', { kind: 'command', command: 'tapTempo' }, 0x63, 'none'),
    // Keep the binding IDs used by saved controller presets.
    single('do:halfTime', 'Nudge −', { kind: 'command', command: 'nudgeEarlier' }, 0x64, 'none'),
    single('do:doubleTime', 'Nudge +', { kind: 'command', command: 'nudgeLater' }, 0x65, 'none'),
  ] },
  { name: 'Cues and cameras', hardware: 'Arrows, Shift, Bank', buttons: [
    single('do:prevCue', 'Previous cue', { kind: 'command', command: 'prevCue' }, 0x61, 'none'),
    single('do:nextCue', 'Next cue', { kind: 'command', command: 'nextCue' }, 0x60, 'none'),
    single('do:prevCamera', 'Previous camera', { kind: 'command', command: 'prevCamera' }, 0x5e, 'none'),
    single('do:nextCamera', 'Next camera', { kind: 'command', command: 'nextCamera' }, 0x5f, 'none'),
    single('hold:all', 'All flash', hold('all'), 0x62, 'none'),
    single('do:firstCue', 'First cue', { kind: 'command', command: 'firstCue' }, 0x67, 'none'),
  ] },
];
export const APC_BUTTONS = APC_BUTTON_GROUPS.flatMap(group => group.buttons);

export function resolveApcRig(rig: RigConfig) {
  const groups = [...rig.trussPods.flatMap(pod => pod.fixtures), ...rig.floorFx];
  const showcase = isSignalTower(rig);
  const recognized = showcase || groups.some(rigAnchor);
  if (!recognized) return { showcase, recognized, eligible: false, rgb: false, lift: undefined, hasMotorizedPods: false, wall: false };
  const atU3 = hasExtendedDmx(rig) && groups.every(group => group.dmxUniverse === 3);
  const units = atU3 || showcase ? buildDmxPatch(rig).units : [];
  const eligible = units.length === groups.reduce((count, group) => count + group.count, 0) &&
    units.length > 0 &&
    units.every(unit => unit.effectiveStart > 0 && !unit.conflict && !unit.overflow && !unit.unsupportedUniverse);
  const lasers = groups.filter(group => group.type === 'laser' || group.type === 'floor_laser');
  const projector = lasers.length === 1 && lasers[0].count === 1 ? lasers[0] : undefined;
  const rgb = showcase
    ? lasers.length > 0 && lasers.every(group => getCatalogEntry(group.catalogId)?.laser?.colorType === 'rgb')
    : !!projector && (!projector.catalogId || getCatalogEntry(projector.catalogId)?.laser?.colorType === 'rgb');
  const lift = rig.trussPods.find(pod => pod.id === (showcase ? 'pod-halo' : APC_LIFT_ID) && canMoveHoistHeight(pod));
  const hasMotorizedPods = rig.trussPods.some(canMoveHoistHeight);
  return { showcase, recognized, eligible, rgb, lift, hasMotorizedPods, wall: rig.ledWall.enabled };
}
export type ApcRig = ReturnType<typeof resolveApcRig>;

export function apcCue(id: string, rig: ApcRig, cues: readonly ShowCue[]) {
  return rig.showcase ? cues[APC_CUE_IDS.indexOf(id)] : cues.find(cue => cue.id === id);
}

const unit = (value: number) => Math.max(0, Math.min(1, value));
const centred = (value: number) => unit((value + 1) / 2);

export function apcFaderValue(state: ShowState, fader: ApcDial, rig: ApcRig): number {
  switch (fader) {
    case 'laser': return state.laser.intensity;
    case 'wall': return state.led.brightness;
    case 'haze': return state.atmo.hazeLevel;
    case 'lift': {
      const pod = rig.lift;
      if (!pod) return 0;
      return state.motors.podTargets[pod.id]?.height ??
        unit((pod.baseY - pod.motorMinY) / (pod.motorMaxY - pod.motorMinY));
    }
    case 'beamSpread': return headLook(state, 'beam').movementSpread;
    case 'washSpread': return headLook(state, 'wash').movementSpread;
    case 'beamSpeed': return headLook(state, 'beam').movementSpeed;
    case 'washSpeed': return headLook(state, 'wash').movementSpeed;
    case 'laserTilt': return centred(state.laser.tilt);
    case 'laserSpeed': return state.laser.speed;
    case 'laserRotation': return state.laser.rotation;
    case 'laserWidth': return unit((state.laser.spreadX - 0.1) / 0.9);
    case 'laserHeight': return unit((state.laser.spreadY - 0.1) / 0.9);
    case 'laserStrobe': return state.laser.strobe;
    case 'wallSpeed': return state.led.speed;
    case 'smoke': return state.atmo.smokeOutput;
    case 'liftTilt': return centred(rig.lift ? state.motors.podTargets[rig.lift.id]?.tilt ?? 0 : 0);
    case 'trussSpeed': return state.motors.speed;
    case 'strobeRate': return state.strobeRate;
    case 'blinder': return state.blinderLevel;
    case 'glow': return unit(state.bloomStrength / 2);
    case 'tempo': return unit((state.bpm - TEMPO_MIN) / TEMPO_SPAN);
    default: return state[fader];
  }
}

const laserDials: readonly ApcDial[] = ['laser', 'laserTilt', 'laserSpeed', 'laserRotation', 'laserWidth', 'laserHeight', 'laserStrobe'];

export type ApcAvailability = {
  suspended: boolean;
  suspensionReason?: string;
  motorDrop: boolean;
  laserClip: boolean;
  demoTrackActive?: boolean;
};

export function apcRefusalReason(action: ApcAction, rig: ApcRig, state: ShowState, cues: readonly ShowCue[],
  options: ApcAvailability): string | null {
  // A release only restores a hold and never produces a refusal.
  if (action.kind === 'hold' && !action.down) return null;
  if (!rig.eligible) return 'This rig needs a valid APC40 patch';
  if (action.kind === 'blackout') return null;
  if (options.demoTrackActive && (
    (action.kind === 'fader' && action.fader === 'tempo') ||
    (action.kind === 'command' && ['tapTempo', 'nudgeEarlier', 'nudgeLater'].includes(action.command))
  )) return 'The demo track sets its own tempo';
  if (options.suspended) return options.suspensionReason ?? 'Playback owns the desk';

  const dial = (fader: ApcDial) => apcRefusalReason({ kind: 'fader', fader, value: 0 }, rig, state, cues, options);
  const wall = (mustBeOn: boolean) => {
    if (!rig.wall) return 'This rig has no LED wall';
    if (!mustBeOn || state.led.enabled) return null;
    return options.demoTrackActive && state.autoDirector
      ? 'The demo has the LED wall off' : 'Turn the LED wall on first';
  };
  const laser = (mustBeOn: boolean) => !rig.rgb ? 'This rig needs an RGB laser'
    : options.laserClip ? 'An ILDA clip owns the laser'
    : Object.keys(state.laser.projectors ?? {}).length ? 'Individual projector settings own the laser'
    : mustBeOn && !state.laser.enabled ? 'Turn the laser on first' : null;
  const motor = () => !rig.hasMotorizedPods ? 'This rig has no moving truss'
    : options.motorDrop ? 'Release Truss drop first' : null;

  switch (action.kind) {
    case 'cue': return apcCue(action.id, rig, cues) ? null : 'No cue is assigned here';
    case 'command':
      return ['firstCue', 'prevCue', 'nextCue'].includes(action.command) && !cues.length ? 'There are no show cues' : null;
    case 'stop': return APC_STOPS.some(([fader]) => fader === action.fader) ? dial(action.fader) : 'This channel has no Clip Stop';
    case 'wall': return wall(!rig.showcase);
    case 'laserColor': case 'laserPattern': return dial('laser');
    case 'truss': return motor();
    case 'hold': {
      const [type, target] = action.id.split(':');
      if (type === 'flash' || type === 'solo') {
        if (target === 'laser') return laser(true);
        if (target === 'wall') return wall(true);
        return dial(target as ApcFader);
      }
      if (action.id === 'bump:laser') return dial('laser');
      if (action.id === 'bump:motorDrop' && !rig.hasMotorizedPods) return 'This rig has no moving truss';
      return null;
    }
    case 'fader':
      if (action.fader === 'trussSpeed') return motor() ??
        (usesMotorPatternSpeed(state.motors.mode) ? null : 'Select a moving truss pattern first');
      if (action.fader === 'wall' || action.fader === 'wallSpeed') return wall(!rig.showcase);
      if (laserDials.includes(action.fader)) return laser(!rig.showcase);
      if (action.fader === 'lift' || action.fader === 'liftTilt') {
        if (!rig.lift) return 'This rig has no desk-controlled lift';
        if (options.motorDrop) return 'Release Truss drop first';
        return state.motors.mode === 'manual' ? null : 'Select Manual truss mode first';
      }
      return null;
    default: return null;
  }
}

export function apcActionAvailable(action: ApcAction, rig: ApcRig, state: ShowState, cues: readonly ShowCue[],
  options: ApcAvailability): boolean {
  return apcRefusalReason(action, rig, state, cues, options) === null;
}

const headGroups = (heads: ApcHeads): readonly HeadGroup[] => heads === 'all' ? ['beam', 'wash'] : [heads];
const groupPatch = (state: ShowState, group: HeadGroup, patch: Partial<HeadLook>): ShowState =>
  ({ ...state, movingGroups: { ...state.movingGroups, [group]: { ...state.movingGroups?.[group], ...patch } } });
/** An edit to the heads the pads address: both groups together, or one group on its own. */
const headPatch = (state: ShowState, heads: ApcHeads, patch: Partial<HeadLook>): ShowState =>
  heads === 'all' ? applyDeskPatch(state, patch) : groupPatch(state, heads, patch);

type ApcLook = Exclude<ApcAction, { kind: 'cue' | 'blackout' | 'stop' | 'hold' | 'command' | 'heads' }>;
/** Whether an action is a plain change to the look, with nothing else to do. */
export const isApcLook = (action: ApcAction): action is ApcLook =>
  !['cue', 'blackout', 'stop', 'hold', 'command', 'heads'].includes(action.kind);

export function applyApcLook(state: ShowState, action: ApcLook, context: { heads?: ApcHeads; rig?: ApcRig; wake?: boolean; podTargets?: ShowState['motors']['podTargets'] } = {}): ShowState {
  const heads = context.heads ?? 'all';
  const wake = context.rig?.showcase && context.wake;
  const laser = (patch: Partial<ShowState['laser']>) => ({
    ...state, laser: { ...state.laser, ...patch },
  });
  const wall = (patch: Partial<ShowState['led']>) => ({
    ...state, led: { ...state.led, ...patch },
  });
  switch (action.kind) {
    case 'lighting':
      return headPatch(state, heads, { primaryColor: action.primary, accentColor: action.accent,
        colorSplitMode: action.primary === action.accent ? 'solid' : 'alternate' });
    case 'laserColor':
      return laser({ colorMode: 'custom', colorA: action.primary });
    case 'wall':
      return wall({
        visualMode: action.mode,
        ...(wake ? { enabled: true, brightness: state.led.brightness >= 0.05 ? state.led.brightness : 0.63 } : {}),
      });
    case 'movement':
      return headPatch(state, heads, { movementMode: action.mode });
    case 'split':
      return headPatch(state, heads, { colorSplitMode: action.mode });
    case 'laserPattern':
      return laser({ pattern: action.pattern });
    case 'truss':
      return { ...state, motors: { ...state.motors, mode: action.mode, podTargets: context.podTargets ?? state.motors.podTargets } };
    case 'toggle':
      return action.what === 'prism' ? { ...state, goboPrism: !state.goboPrism } : { ...state, audioReactive: !state.audioReactive };
    case 'fader': {
      if (!Number.isFinite(action.value)) return state;
      const value = unit(action.value);
      const lift = (patch: { height?: number; tilt?: number }) => {
        const id = context.rig?.lift?.id ?? APC_LIFT_ID;
        const now = state.motors.podTargets[id];
        const height = patch.height ?? now?.height ?? (context.rig ? apcFaderValue(state, 'lift', context.rig) : 0);
        return { ...state, motors: { ...state.motors, podTargets: { ...state.motors.podTargets,
          [id]: { height, tilt: patch.tilt ?? now?.tilt ?? 0 } } } };
      };
      switch (action.fader) {
        case 'laser': return laser({ intensity: value, ...(wake ? { enabled: value > 0.01 } : {}) });
        case 'wall': return wall({ brightness: value, ...(wake ? { enabled: value > 0 } : {}) });
        case 'haze': return { ...state, atmo: { ...state.atmo, hazeLevel: value } };
        case 'lift': return lift({ height: value });
        case 'liftTilt': return lift({ tilt: value * 2 - 1 });
        case 'beamSpread': return groupPatch(state, 'beam', { movementSpread: value });
        case 'washSpread': return groupPatch(state, 'wash', { movementSpread: value });
        case 'beamSpeed': return groupPatch(state, 'beam', { movementSpeed: value });
        case 'washSpeed': return groupPatch(state, 'wash', { movementSpeed: value });
        case 'laserTilt': return laser({ tilt: value * 2 - 1 });
        case 'laserSpeed': return laser({ speed: value });
        case 'laserRotation': return laser({ rotation: value });
        case 'laserWidth': return laser({ spreadX: 0.1 + value * 0.9 });
        case 'laserHeight': return laser({ spreadY: 0.1 + value * 0.9 });
        case 'laserStrobe': return laser({ strobe: value });
        case 'wallSpeed': return wall({ speed: value });
        case 'smoke': return { ...state, atmo: { ...state.atmo, smokeOutput: value } };
        case 'trussSpeed': return { ...state, motors: { ...state.motors, speed: value } };
        case 'strobeRate': return { ...state, strobeRate: value };
        case 'blinder': return { ...state, blinderLevel: value };
        case 'glow': return { ...state, bloomStrength: value * 2 };
        case 'tempo': return { ...state, bpm: apcTempoBpm(value) };
        default: return applyDeskPatch(state, { [action.fader]: value });
      }
    }
  }
}

export function apcPadSelected(action: ApcPatch, state: ShowState, cueId: string | null, heads: ApcHeads = 'all'): boolean {
  switch (action.kind) {
    case 'cue': return cueId === action.id;
    case 'laserColor': return state.laser.colorMode === 'custom' && state.laser.colorA === action.primary;
    case 'wall': return state.led.visualMode === action.mode;
    case 'laserPattern': return state.laser.pattern === action.pattern;
    case 'truss': return state.motors.mode === action.mode;
    case 'toggle': return action.what === 'prism' ? state.goboPrism : state.audioReactive;
    case 'movement': return headGroups(heads).every(group => headLook(state, group).movementMode === action.mode);
    case 'split': return headGroups(heads).every(group => headLook(state, group).colorSplitMode === action.mode);
    case 'lighting':
      return headGroups(heads).every(group => {
        const look = headLook(state, group);
        return look.primaryColor === action.primary && (action.primary === action.accent
          ? look.colorSplitMode === 'solid'
          : look.colorSplitMode === 'alternate' && look.accentColor === action.accent);
      });
  }
}

/** What the desk knows beyond the look itself: which heads the pads address, what is held, whether music plays. */
export type ApcDeskState = { cueId: string | null; heads: ApcHeads; held: ReadonlySet<ApcHoldId>; playing: boolean; hasMotorizedPods: boolean; dark: boolean };

/** Whether a button shows as on: on screen, and as its light on the controller. */
export function apcButtonLit(action: ApcAction, state: ShowState, desk: ApcDeskState): boolean {
  switch (action.kind) {
    case 'hold': return desk.held.has(action.id);
    case 'truss': return desk.hasMotorizedPods && apcPadSelected(action, state, desk.cueId, desk.heads);
    case 'heads': return desk.heads === action.heads;
    case 'command':
      return action.command === 'play' ? desk.playing : action.command === 'autoLd' ? state.autoDirector
        : action.command === 'clear' && desk.dark;
    case 'fader': case 'stop': case 'blackout': return false;
    default: return apcPadSelected(action, state, desk.cueId, desk.heads);
  }
}

/** Every usable level is at zero. */
export const apcDark = (state: ShowState, rig: ApcRig, usable: (fader: ApcFader) => boolean) =>
  APC_LEVELS.every(fader => !usable(fader) || apcFaderValue(state, fader, rig) === 0);

/**
 * Clear to dark: every level the desk can reach goes to zero, with the blinders, strobe and smoke.
 * Nothing is remembered. Colours, looks and positions stay as they are, ready for the levels to come up.
 */
export function apcClearLook(state: ShowState, usable: (fader: ApcFader) => boolean): ShowState {
  return apcClearDials(usable).reduce<ShowState>((look, fader) =>
    applyApcLook(look, { kind: 'fader', fader, value: 0 }), state);
}

/** The controls zeroed by Clear that can bring the stage back up. */
export const apcClearDials = (usable: (fader: ApcFader) => boolean): readonly ApcDial[] => [
  ...APC_LEVELS.filter(fader => usable(fader)), 'blinder', 'strobeRate', 'smoke', ...(usable('laser') ? ['laserStrobe' as const] : []),
];

/** The light value an APC40 mkII button takes: 1 is on (yellow on an A/B button), 2 is that button's orange. */
export const apcLampValue = (button: ApcButton, lit: boolean) => !lit ? 0 : button.lamp === 'orange' ? 2 : 1;

/** Level holds share the original level until the last overlapping hold ends. */
export class ApcLevelHolds {
  private readonly levels = new Map<ApcDial, { base: number; applied: number; holds: Map<ApcHoldId, number> }>();

  clear() { this.levels.clear(); }

  commit(fader: ApcFader) { this.levels.delete(fader); }

  lastingValue(state: ShowState, fader: ApcDial, rig: ApcRig) {
    const value = apcFaderValue(state, fader, rig);
    const level = this.levels.get(fader);
    return level && value === level.applied ? level.base : value;
  }

  start(id: ApcHoldId, state: ShowState, rig: ApcRig, usable: (fader: ApcFader) => boolean): ShowState | null {
    const [type, target] = id.split(':');
    const faders = type === 'flash' ? [target as ApcFader]
      : type === 'solo' ? APC_LEVELS.filter(fader => fader !== target) : id === 'all' ? APC_LEVELS.filter(fader =>
        (fader !== 'laser' || state.laser.enabled) && (fader !== 'wall' || state.led.enabled)) : null;
    if (!faders) return null;
    const value = type === 'solo' ? 0 : 1;
    for (const fader of faders.filter(usable)) {
      const current = apcFaderValue(state, fader, rig);
      const previous = this.levels.get(fader);
      const level = previous && current === previous.applied
        ? previous : { base: current, applied: current, holds: new Map<ApcHoldId, number>() };
      level.holds.set(id, value);
      level.applied = value;
      this.levels.set(fader, level);
      if (current !== value) state = applyApcLook(state, { kind: 'fader', fader, value }, { rig });
    }
    return state;
  }

  end(id: ApcHoldId, state: ShowState, rig: ApcRig): ShowState {
    for (const [fader, level] of this.levels) {
      if (!level.holds.delete(id)) continue;
      const remaining = [...level.holds.values()].at(-1);
      if (apcFaderValue(state, fader, rig) !== level.applied) {
        this.levels.delete(fader);
        continue;
      }
      if (remaining === undefined) this.levels.delete(fader);
      const value = remaining ?? level.base;
      if (value !== level.applied) state = applyApcLook(state, { kind: 'fader', fader, value }, { rig });
      level.applied = value;
    }
    return state;
  }
}

/** Restore movement and prism on release if the operator has left the held setting in place. */
export function apcHoldEffect(id: ApcHoldId, state: ShowState):
  { apply: (state: ShowState) => ShowState; undo: (state: ShowState) => ShowState } | null {
  if (id !== 'prism' && id !== 'movement') return null;
  if (id === 'prism') {
    return state.goboPrism ? { apply: look => look, undo: look => look }
      : { apply: look => ({ ...look, goboPrism: true }), undo: look => look.goboPrism ? { ...look, goboPrism: false } : look };
  }
  // Hold movement: the heads stop where the Position look puts them, and take up their looks again on release.
  const modes = (['beam', 'wash'] as const).map(group => headLook(state, group).movementMode);
  const still = (look: ShowState) => (['beam', 'wash'] as const).every(group => headLook(look, group).movementMode === 'manual');
  return {
    apply: look => applyDeskPatch(look, { movementMode: 'manual' }),
    undo: look => {
      if (!still(look)) return look;
      const next = applyDeskPatch(look, { movementMode: modes[0] });
      return modes[1] === modes[0] ? next : groupPatch(next, 'wash', { movementMode: modes[1] });
    },
  };
}
