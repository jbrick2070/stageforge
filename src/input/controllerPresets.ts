import {
  APC_BUTTONS, APC_FADERS, APC_KNOBS, APC_ROWS, APC_SCENES, APC_STOPS, APC_TEMPO_STEP,
  type ApcAction, type ApcDial, type ApcFader, type ApcKnob,
} from './apc40Pack';

/**
 * Controller presets: a named map from each control on the performance desk to the MIDI message
 * that plays it. The APC40 mkII map is built in. Anyone can copy it, re-teach any control from
 * their own hardware, and export the result as a small JSON file to share.
 *
 * Presets are device-local (localStorage `stageforge.controllers.v1`). They are never written
 * into show files or bundles. Routing is stored by desk control so it survives re-learning the input.
 */
export const CONTROLLER_PRESET_VERSION = 2;
export const CONTROLLER_PRESET_FORMAT = 'stageforge-controller-preset';
export const CONTROLLER_PRESETS_STORAGE_KEY = 'stageforge.controllers.v1';
export const APC40_PRESET_ID = 'akai-apc40-mk2';
export const MAX_USER_PRESETS = 16;
export const MAX_PRESET_NAME = 48;
/** A preset file is a few kilobytes. Anything much larger is not one. */
export const MAX_PRESET_FILE_BYTES = 64 * 1024;

/**
 * `channel` is 0–15, or null when the control answers on any channel.
 * `step` marks an endless knob that reports how far it turned rather than where it is: each click
 * moves its fader or knob by that share of the whole travel. Bindings taught on the desk have none.
 */
export type MidiBinding = { kind: 'note' | 'control'; number: number; channel: number | null; step?: number };
export type ControlId = string;
export type ControlDestination = 'lights' | 'resolume' | 'both';
type ControlDestinations = Partial<Record<ControlId, ControlDestination>>;
export type ControllerPreset = {
  format: typeof CONTROLLER_PRESET_FORMAT; version: typeof CONTROLLER_PRESET_VERSION; id: string; name: string;
  bindings: Record<ControlId, MidiBinding>;
  targets: ControlDestinations;
};
export type ControlTarget =
  | { id: ControlId; label: string; kind: 'button'; action: ApcAction }
  | { id: ControlId; label: string; kind: 'fader'; fader: ApcDial };

export type MidiIntent = { id: ControlId; destination: ControlDestination } & (
  | { kind: 'note'; key: number; pressed: boolean; action: ApcAction }
  | { kind: 'continuous'; fader: ApcDial; value: number }
  /** An endless knob turned: move the fader or knob by this much of its travel, up or down. */
  | { kind: 'relative'; fader: ApcDial; delta: number });
export type MidiDecoder = (bytes: ArrayLike<number>) => MidiIntent | null;

export const padControlId = (index: number): ControlId => 'pad:' + index;
export const sceneControlId = (index: number): ControlId => 'scene:' + index;
export const BLACKOUT_CONTROL_ID: ControlId = 'blackout';
export const stopControlId = (fader: ApcFader): ControlId => 'stop:' + fader;
export const faderControlId = (fader: ApcFader): ControlId => 'fader:' + fader;
export const knobControlId = (knob: ApcKnob): ControlId => 'knob:' + knob;
/** A second, finer tempo control: the APC40 mkII has two endless knobs, and both are put on tempo. */
export const TEMPO_FINE_CONTROL_ID: ControlId = 'knob:tempoFine';

const LIGHTS_ONLY = new Set([BLACKOUT_CONTROL_ID, 'do:clear', faderControlId('masterDimmer')]);
export const isLightsOnly = (id: ControlId) => LIGHTS_ONLY.has(id);
export const controlDestination = (preset: ControllerPreset, id: ControlId): ControlDestination =>
  !isLightsOnly(id) && Object.hasOwn(preset.targets, id) ? preset.targets[id] ?? 'lights' : 'lights';

export function assignDestination(preset: ControllerPreset, id: ControlId, destination: ControlDestination): ControllerPreset {
  if (!controlById(id) || isLightsOnly(id) || controlDestination(preset, id) === destination) return preset;
  const targets = { ...preset.targets };
  if (destination === 'lights') delete targets[id];
  else targets[id] = destination;
  return { ...preset, targets };
}

/** Every control a preset can bind, in desk order. */
export const CONTROLS: readonly ControlTarget[] = [
  ...APC_ROWS.flatMap((row, rowIndex) => row.pads.map((pad, column): ControlTarget => ({
    id: padControlId(rowIndex * 8 + column), label: row.name + ' ' + pad.name, kind: 'button', action: pad.action,
  }))),
  ...APC_SCENES.map((scene, index): ControlTarget => ({ id: sceneControlId(index), label: 'Scene ' + scene.name, kind: 'button', action: scene.action })),
  { id: BLACKOUT_CONTROL_ID, label: 'Blackout', kind: 'button', action: { kind: 'blackout' } },
  ...APC_STOPS.map(([fader, label]): ControlTarget => ({ id: stopControlId(fader), label, kind: 'button', action: { kind: 'stop', fader } })),
  ...APC_FADERS.map(([fader, label]): ControlTarget => ({ id: faderControlId(fader), label, kind: 'fader', fader })),
  ...APC_BUTTONS.map(({ id, label, action }): ControlTarget => ({ id, label, kind: 'button', action })),
  ...APC_KNOBS.map(([knob, label]): ControlTarget => ({ id: knobControlId(knob), label, kind: 'fader', fader: knob })),
  { id: TEMPO_FINE_CONTROL_ID, label: 'Tempo fine', kind: 'fader', fader: 'tempo' },
];
const CONTROL_BY_ID = new Map(CONTROLS.map(control => [control.id, control]));
export const controlById = (id: ControlId) => CONTROL_BY_ID.get(id);

/** The APC40 mkII numbers its 5 × 8 pads from the bottom-left; the desk lists them from the top-left. */
export const reverseGridRows = (index: number) => (4 - Math.floor(index / 8)) * 8 + index % 8;
const APC_SCENE_NOTE = 0x52;
const APC_STOP_ALL_NOTE = 0x51;
/** Clip Stop is one note on each track's own channel. */
export const APC_CLIP_STOP_NOTE = 0x34;
export const APC_CROSSFADER = 0x0f;

// Akai APC40 Mk2 Communications Protocol v1.2. The pad, scene and Stop All Clips buttons ignore the MIDI channel.
export const APC40_PRESET: ControllerPreset = Object.freeze({
  format: CONTROLLER_PRESET_FORMAT, version: CONTROLLER_PRESET_VERSION, id: APC40_PRESET_ID, name: 'Akai APC40 mkII',
  targets: Object.freeze({}),
  bindings: Object.freeze(Object.fromEntries<MidiBinding>([
    ...APC_ROWS.flatMap(row => row.pads).map((_, index): [ControlId, MidiBinding] =>
      [padControlId(index), { kind: 'note', number: reverseGridRows(index), channel: null }]),
    ...APC_SCENES.map((_, index): [ControlId, MidiBinding] => [sceneControlId(index), { kind: 'note', number: APC_SCENE_NOTE + index, channel: null }]),
    [BLACKOUT_CONTROL_ID, { kind: 'note', number: APC_STOP_ALL_NOTE, channel: null }],
    ...APC_STOPS.map(([fader]): [ControlId, MidiBinding] =>
      [stopControlId(fader), { kind: 'note', number: APC_CLIP_STOP_NOTE, channel: APC_FADERS.findIndex(([name]) => name === fader) }]),
    ...APC_FADERS.map(([fader], index): [ControlId, MidiBinding] =>
      [faderControlId(fader), index < 8 ? { kind: 'control', number: 0x07, channel: index } : { kind: 'control', number: 0x0e, channel: 0 }]),
    ...APC_BUTTONS.map(({ id, note, channel }): [ControlId, MidiBinding] => [id, { kind: 'note', number: note, channel }]),
    // Track knobs 1–8 are controls 0x30–0x37 and device knobs 1–8 are 0x10–0x17; the crossfader is 0x0F.
    ...APC_KNOBS.slice(0, 16).map(([knob], index): [ControlId, MidiBinding] =>
      [knobControlId(knob), { kind: 'control', number: index < 8 ? 0x30 + index : 0x10 + index - 8, channel: null }]),
    [knobControlId('glow'), { kind: 'control', number: APC_CROSSFADER, channel: null }],
    // The Tempo knob and the Cue Level knob are endless: one click is one BPM, or a tenth of one.
    [knobControlId('tempo'), { kind: 'control', number: 0x0d, channel: null, step: APC_TEMPO_STEP }],
    [TEMPO_FINE_CONTROL_ID, { kind: 'control', number: 0x2f, channel: null, step: APC_TEMPO_STEP / 10 }],
  ])),
});

type MidiMessage = { kind: 'note' | 'control'; number: number; channel: number; value: number; on: boolean };

/** A three-byte note or control-change message, or null for anything else (SysEx, clock, malformed). */
export function readMidiMessage(bytes: ArrayLike<number>): MidiMessage | null {
  if (bytes.length !== 3) return null;
  const [status, number, value] = [bytes[0], bytes[1], bytes[2]];
  if (![status, number, value].every(Number.isInteger) || number < 0 || number > 0x7f || value < 0 || value > 0x7f) return null;
  const channel = status & 0x0f;
  if (status >= 0xb0 && status <= 0xbf) return { kind: 'control', number, channel, value, on: value > 0 };
  if (status >= 0x80 && status <= 0x9f) return { kind: 'note', number, channel, value, on: status >= 0x90 && value > 0 };
  return null;
}

const slot = (kind: MidiBinding['kind'], number: number, channel: number | null) =>
  (kind === 'note' ? 'n' : 'c') + number + '/' + (channel ?? '*');
/** A fader needs a control change (a value that travels). A button takes a note or a control change. */
const fits = (control: ControlTarget, binding: MidiBinding) => control.kind === 'button' || binding.kind === 'control';
/** True when both bindings would answer to one and the same incoming message. */
export const sameMessage = (a: MidiBinding, b: MidiBinding) =>
  a.kind === b.kind && a.number === b.number && (a.channel === null || b.channel === null || a.channel === b.channel);

/** Turn a preset into a function from incoming MIDI bytes to what the desk should do. */
export function compilePreset(preset: ControllerPreset): MidiDecoder {
  const table = new Map<string, { control: ControlTarget; destination: ControlDestination; step?: number }>();
  for (const control of CONTROLS) {
    const binding = Object.hasOwn(preset.bindings, control.id) ? preset.bindings[control.id] : undefined;
    if (binding && fits(control, binding)) table.set(slot(binding.kind, binding.number, binding.channel), { control, destination: controlDestination(preset, control.id), step: binding.step });
  }
  return bytes => {
    const message = readMidiMessage(bytes);
    if (!message) return null;
    const entry = table.get(slot(message.kind, message.number, message.channel)) ?? table.get(slot(message.kind, message.number, null));
    if (!entry) return null;
    const { control, step, destination } = entry;
    const route = { id: control.id, destination };
    if (control.kind === 'fader' && step) {
      // 1 to 63 is that many clicks up; 127 down to 64 is one to 64 clicks down; 0 is no movement.
      const clicks = message.value < 64 ? message.value : message.value - 128;
      return clicks ? { ...route, kind: 'relative', fader: control.fader, delta: clicks * step } : null;
    }
    if (control.kind === 'fader') return { ...route, kind: 'continuous', fader: control.fader, value: message.value / 127 };
    // One held-key id per physical button, so a press is acted on once until its release.
    return { ...route, kind: 'note', key: (message.kind === 'note' ? 0 : 0x800) | (message.channel << 7) | message.number, pressed: message.on, action: control.action };
  };
}

/** What a control would be bound to if this message taught it: a press for a button, any movement for a fader. */
export function bindingFromMessage(control: ControlTarget, bytes: ArrayLike<number>): MidiBinding | null {
  const message = readMidiMessage(bytes);
  if (!message) return null;
  if (control.kind === 'fader') return message.kind === 'control' ? { kind: 'control', number: message.number, channel: message.channel } : null;
  return message.on ? { kind: message.kind, number: message.number, channel: message.channel } : null;
}

/** Bind one control. A message plays one control, so it is taken away from any other control that had it. */
export function assignBinding(preset: ControllerPreset, id: ControlId, binding: MidiBinding): ControllerPreset {
  const control = CONTROL_BY_ID.get(id);
  if (!control || !fits(control, binding)) return preset;
  const bindings: Record<ControlId, MidiBinding> = {};
  for (const other of CONTROLS) {
    const existing = Object.hasOwn(preset.bindings, other.id) ? preset.bindings[other.id] : undefined;
    if (existing && other.id !== id && !sameMessage(existing, binding)) bindings[other.id] = existing;
  }
  bindings[id] = { kind: binding.kind, number: binding.number, channel: binding.channel };
  return { ...preset, bindings };
}

export function clearBinding(preset: ControllerPreset, id: ControlId): ControllerPreset {
  if (!Object.hasOwn(preset.bindings, id)) return preset;
  const bindings = { ...preset.bindings };
  delete bindings[id];
  return { ...preset, bindings };
}

export function describeBinding(binding: MidiBinding | undefined): string {
  if (!binding) return 'Not set';
  return (binding.kind === 'note' ? 'Note ' : 'CC ') + binding.number + (binding.channel === null ? '' : ' · ch ' + (binding.channel + 1)) +
    (binding.step ? ' · endless' : '');
}

/** The same, small enough to print on a pad: N32, C7·1, or a dash when nothing is bound. */
export function shortBinding(binding: MidiBinding | undefined): string {
  if (!binding) return '–';
  return (binding.kind === 'note' ? 'N' : 'C') + binding.number + (binding.channel === null ? '' : '·' + (binding.channel + 1));
}

const fail = (message: string): never => { throw new Error(message); };
const cleanName = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_PRESET_NAME) : '';

/**
 * Validate an untrusted preset (an imported file, or what was read back from storage).
 * Unknown controls, out-of-range numbers and two controls sharing one message are all refused
 * with a message the user can act on. The result holds only validated fields.
 */
export function parseControllerPreset(input: unknown, id: string): ControllerPreset {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('That file is not a StageForge controller preset.');
  const source = input as Record<string, unknown>;
  if (source.format !== CONTROLLER_PRESET_FORMAT) fail('That file is not a StageForge controller preset.');
  if (source.version !== 1 && source.version !== CONTROLLER_PRESET_VERSION) fail('This controller preset was made by a newer StageForge.');
  const name = cleanName(source.name);
  if (!name) fail('The controller preset has no name.');
  const raw = source.bindings;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('The controller preset has no control map.');
  const taken: MidiBinding[] = [];
  const bindings: Record<ControlId, MidiBinding> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const control = CONTROL_BY_ID.get(key);
    if (!control) fail(`The preset maps "${key.slice(0, 40)}", which is not a control on this desk.`);
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`The mapping for ${control!.label} is not valid.`);
    const { kind, number, channel, step } = value as Record<string, unknown>;
    if (kind !== 'note' && kind !== 'control') fail(`The mapping for ${control!.label} must be a note or a control change.`);
    if (!Number.isInteger(number) || (number as number) < 0 || (number as number) > 127) fail(`The mapping for ${control!.label} needs a number from 0 to 127.`);
    if (channel !== null && (!Number.isInteger(channel) || (channel as number) < 0 || (channel as number) > 15)) fail(`The mapping for ${control!.label} needs a channel from 1 to 16, or any.`);
    const binding: MidiBinding = { kind: kind as MidiBinding['kind'], number: number as number, channel: channel as number | null };
    if (!fits(control!, binding)) fail(`${control!.label} is a fader and needs a control change, not a note.`);
    if (step !== undefined) {
      if (control!.kind !== 'fader' || typeof step !== 'number' || !(step > 0 && step <= 1)) fail(`The mapping for ${control!.label} has a step that is not valid.`);
      binding.step = step as number;
    }
    if (taken.some(other => sameMessage(other, binding))) fail(`${describeBinding(binding)} is mapped to more than one control.`);
    taken.push(binding);
    bindings[control!.id] = binding;
  }
  const targets: ControlDestinations = {};
  if (source.version === CONTROLLER_PRESET_VERSION && source.targets !== undefined) {
    if (!source.targets || typeof source.targets !== 'object' || Array.isArray(source.targets)) fail('The controller preset has invalid targets.');
    for (const [key, value] of Object.entries(source.targets as Record<string, unknown>)) {
      const control = controlById(key);
      if (!control) fail(`The preset targets "${key.slice(0, 40)}", which is not a control on this desk.`);
      if (value !== 'lights' && value !== 'resolume' && value !== 'both') fail(`The target for ${control!.label} is invalid.`);
      if (value !== 'lights' && !isLightsOnly(key)) targets[key] = value as ControlDestination;
    }
  }
  return { format: CONTROLLER_PRESET_FORMAT, version: CONTROLLER_PRESET_VERSION, id, name, bindings, targets };
}

export function serializeControllerPreset(preset: ControllerPreset): string {
  // Desk order, so two exports of the same map are the same file.
  const bindings: Record<ControlId, MidiBinding> = {};
  const targets: ControlDestinations = {};
  for (const { id } of CONTROLS) {
    if (Object.hasOwn(preset.bindings, id)) bindings[id] = preset.bindings[id];
    const target = controlDestination(preset, id);
    if (target !== 'lights') targets[id] = target;
  }
  return JSON.stringify({ format: CONTROLLER_PRESET_FORMAT, version: CONTROLLER_PRESET_VERSION, name: preset.name, bindings, targets }, null, 2) + '\n';
}

export type ControllerStore = { presets: ControllerPreset[]; activeId: string };
const EMPTY_STORE: ControllerStore = { presets: [], activeId: APC40_PRESET_ID };
/** Reading `localStorage` itself can throw (a sandboxed frame, storage blocked), so it is never a bare default. */
const deviceStorage = (): Storage | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

/** A new preset holding a copy of these bindings. */
export function makePreset(id: string, name: string, bindings: Readonly<Record<ControlId, MidiBinding>> = {},
  targets: Readonly<ControlDestinations> = {}): ControllerPreset {
  const copy: Record<ControlId, MidiBinding> = {};
  for (const control of CONTROLS) {
    if (Object.hasOwn(bindings, control.id)) copy[control.id] = { ...bindings[control.id] };
  }
  return { format: CONTROLLER_PRESET_FORMAT, version: CONTROLLER_PRESET_VERSION, id, name: cleanName(name) || 'My controller', bindings: copy, targets: { ...targets } };
}
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value) && value !== APC40_PRESET_ID;

export function newPresetId(taken: readonly string[]): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    const id = 'preset-' + Math.random().toString(36).slice(2, 10).padEnd(8, '0');
    if (!taken.includes(id)) return id;
  }
  return 'preset-' + Date.now().toString(36);
}

/** A name not already in use: "Name", then "Name 2", "Name 3"… */
export function uniquePresetName(wanted: string, taken: readonly string[]): string {
  const base = cleanName(wanted) || 'My controller';
  if (!taken.includes(base)) return base;
  for (let n = 2; n < 100; n++) {
    const candidate = (base.slice(0, MAX_PRESET_NAME - 4) + ' ' + n).trim();
    if (!taken.includes(candidate)) return candidate;
  }
  return base;
}

/** Read the device's saved presets. Anything damaged is dropped; this never throws. */
export function loadControllerStore(storage: Pick<Storage, 'getItem'> | undefined = deviceStorage()): ControllerStore {
  try {
    const text = storage?.getItem(CONTROLLER_PRESETS_STORAGE_KEY);
    if (!text || text.length > MAX_USER_PRESETS * MAX_PRESET_FILE_BYTES) return { ...EMPTY_STORE };
    const parsed = JSON.parse(text) as { presets?: unknown; activeId?: unknown } | null;
    const presets: ControllerPreset[] = [];
    for (const entry of Array.isArray(parsed?.presets) ? parsed!.presets : []) {
      if (presets.length >= MAX_USER_PRESETS) break;
      const id = (entry as { id?: unknown } | null)?.id;
      if (!validId(id) || presets.some(preset => preset.id === id)) continue;
      try { presets.push(parseControllerPreset(entry, id)); } catch { /* a damaged preset is left out */ }
    }
    const activeId = parsed?.activeId;
    return { presets, activeId: typeof activeId === 'string' && presets.some(preset => preset.id === activeId) ? activeId : APC40_PRESET_ID };
  } catch {
    return { ...EMPTY_STORE };
  }
}

/** Save the presets. False when the browser refuses (private window, storage full). */
export function saveControllerStore(store: ControllerStore, storage: Pick<Storage, 'setItem'> | undefined = deviceStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(CONTROLLER_PRESETS_STORAGE_KEY, JSON.stringify({ presets: store.presets, activeId: store.activeId }));
    return true;
  } catch {
    return false;
  }
}
