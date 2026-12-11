import { APC_BUTTONS, APC_CENTRED_KNOBS, APC_KNOBS, APC_PADS, APC_SCENES, apcTempoBpm, type ApcAction, type ApcDial } from './apc40Pack';
import { APC40_PRESET, APC_CLIP_STOP_NOTE, compilePreset, reverseGridRows, type ControlId, type MidiDecoder, type MidiIntent } from './controllerPresets';
import { isControllerOutput, isVideoPageControl, resolumeMidiMessage } from './resolumeMidi';

// Akai APC40 Mk2 Communications Protocol v1.2, pages 5–9, 11, 14–20 and 30–35.
export const APC_INQUIRY = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7];
export const APC_MODE = [0xf0, 0x47, 0x7f, 0x29, 0x60, 0x00, 0x04, 0x42, 0x01, 0x00, 0x00, 0xf7];
export const APC_READY = 'APC40 mkII ready';
export const CONTROLLER_READY =
  'Controller connected. It did not identify as an APC40 mkII, so it plays the desk through the selected controller preset, without pad lights.';
const SCENE = 0x52;
const CROSSFADER = 0x0f;
/** Lights the desk drives: 40 pads, 5 scene buttons, the 8 Clip Stop buttons, then every other button in desk order. */
const SCENE_LED = APC_PADS.length;
const STOP_LED = SCENE_LED + APC_SCENES.length;
const BUTTON_LED = STOP_LED + 8;
export const APC_LED_COUNT = BUTTON_LED + APC_BUTTONS.length;
/** The sixteen knobs with a light ring: track knobs 1–8 (controls 0x30–0x37), then device knobs 1–8 (0x10–0x17). */
export const APC_RING_COUNT = 16;
const ringControl = (index: number) => index < 8 ? 0x30 + index : 0x10 + index - 8;
/** After a knob is turned, the desk leaves its ring alone for this long, so a late update cannot pull the knob back. */
const RING_HOLD_MS = 250;
/** Time allowed for the selected ports to open. */
const OPEN_MS = 2000;
/** Time allowed for an APC40 mkII identity reply before the device is treated as another controller. */
export const APC_IDENTIFY_MS = 700;
/** Time allowed for an identified APC40 mkII to acknowledge the mode message before lights are sent anyway. */
const HANDSHAKE_MS = 2000;
/** After the mode message a real APC40 mkII reports where its faders are. Those positions seed pickup; they never move the desk. */
const SETTLE_MS = 150;
const VIDEO_PAGE_LED = 41; // Blue on the top-left pad; the scene row still signals blackout.
const LED_INTERVAL_MS = 30;
/**
 * Stop All Clips has no light of its own (Akai's document says so, and a physical controller confirmed it),
 * so the scene buttons beside it flash amber when the blackout is switched from the controller.
 */
export const APC_BLIP_MS = 320;
const BLIP_COLOR = 9;
/**
 * Sent once on connect, before any light is lit. Every single-colour button light is switched off, because
 * the controller keeps whatever state it was left in, and each knob ring is given its style: a bar from
 * the left for a level (2), or a bar from the centre for a knob whose middle is "none" (3).
 * Akai APC40 Mk2 Communications Protocol v1.2, pages 15–17 and 23–25.
 */
export const APC_CONNECT_SETUP: readonly number[][] = [
  ...Array.from({ length: 8 }, (_, channel) => [0x90 | channel, APC_CLIP_STOP_NOTE, 0]),
  ...APC_BUTTONS.filter(button => button.lamp !== 'none').map(button => [0x90 | (button.channel ?? 0), button.note, 0]),
  ...APC_KNOBS.slice(0, APC_RING_COUNT).map(([knob], index) => [0xb0, ringControl(index) + 8, APC_CENTRED_KNOBS.includes(knob) ? 3 : 2]),
];
const now = () => performance.now();

function sysex(bytes: ArrayLike<number>, size: number, prefix: number[]): boolean {
  if (bytes.length !== size || bytes[0] !== 0xf0 || bytes[size - 1] !== 0xf7) return false;
  for (let i = 1; i < size - 1; i++) {
    const byte = bytes[i];
    if (!Number.isInteger(byte) || byte < 0 || byte > 0x7f) return false;
  }
  return prefix.every((value, index) => value < 0 || bytes[index + 1] === value);
}

export const isApcIdentity = (bytes: ArrayLike<number>) =>
  sysex(bytes, 35, [0x7e, -1, 0x06, 0x02, 0x47, 0x29, 0x00, 0x19]);
// The documented response declares 04 yet lists all nine fader bytes (17 bytes total).
// A physical APC40 mkII (checked 2026-11-28) does not send it: see isApcControlDump.
export const isApcIntroduction = (bytes: ArrayLike<number>) =>
  sysex(bytes, 17, [0x47, 0x7f, 0x29, 0x61, 0x00, 0x04]);

/** How the built-in APC40 mkII preset reads a message. A session can be given another preset's decoder. */
export const decodeApcMidi: MidiDecoder = compilePreset(APC40_PRESET);

/**
 * What a physical APC40 mkII sends in answer to the mode message: the current position of each
 * track fader (B0..B7 07 vv), the master (B0 0E vv) and the crossfader (B0 0F vv), as ordinary
 * control changes. Any one of them shows the controller accepted the mode.
 */
export function isApcControlDump(bytes: ArrayLike<number>): boolean {
  if (bytes.length !== 3 || !Number.isInteger(bytes[2]) || bytes[2] < 0 || bytes[2] > 0x7f) return false;
  const channel = bytes[0] - 0xb0;
  return bytes[1] === 0x07 ? channel >= 0 && channel <= 7 : channel === 0 && (bytes[1] === 0x0e || bytes[1] === CROSSFADER);
}

export function apcLedMessage(index: number, color: number): number[] | null {
  if (index >= BUTTON_LED) {
    const button = APC_BUTTONS[index - BUTTON_LED];
    return button && button.lamp !== 'none' ? [0x90 | (button.channel ?? 0), button.note, color] : null;
  }
  // Clip Stop lights are single-colour (0 off, 1 on) and live on each track's own channel.
  if (index >= STOP_LED) return [0x90 | (index - STOP_LED), APC_CLIP_STOP_NOTE, color];
  return [0x90, index < SCENE_LED ? reverseGridRows(index) : SCENE + index - SCENE_LED, color];
}

/** Which ringed knob a message from an APC40 mkII came from, or -1. */
function ringIndex(bytes: ArrayLike<number>): number {
  if (bytes.length !== 3 || (bytes[0] & 0xf0) !== 0xb0) return -1;
  if (bytes[1] >= 0x30 && bytes[1] <= 0x37) return bytes[1] - 0x30;
  return bytes[1] >= 0x10 && bytes[1] <= 0x17 ? 8 + bytes[1] - 0x10 : -1;
}

const matchingName = (port: MIDIPort) => {
  const name = port.name?.toLowerCase().replace(/[^a-z0-9]+/g, '') ?? '';
  return /^apc40(?:mkii|mk2)(?:midi\d*)?$/.test(name) ? name.replace('mk2', 'mkii') : '';
};
/** True when the port is named like an APC40 mkII. Used to list those ports first, never to refuse another controller. */
export const isApcCandidate = (port: MIDIPort) => port.state === 'connected' && !!matchingName(port);

/**
 * The ports the user chose. An input is required. An output is optional: without one the
 * controller still plays the desk, it just cannot be identified or lit.
 */
export function selectMidiPair(inputs: readonly MIDIInput[], outputs: readonly MIDIOutput[], inputId: string, outputId: string) {
  const input = inputs.find(port => port.id === inputId && port.state === 'connected');
  if (!input) return null;
  if (!outputId) return { input, output: null };
  const output = outputs.find(port => port.id === outputId && port.state === 'connected');
  return output ? { input, output } : null;
}

type Pickup = { software: number; last: number; latched: boolean };
const PICKUP_TOLERANCE = 2 / 127;
/** Allow for floating-point noise in continuous values. */
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;


function lastIndexNear(values: readonly number[], target: number, matches: (a: number, b: number) => boolean): number {
  for (let i = values.length - 1; i >= 0; i--) if (matches(values[i], target)) return i;
  return -1;
}

export function advanceApcPickup(previous: Pickup | undefined, software: number, value: number): Pickup {
  const sameTarget = previous && same(previous.software, software);
  const crossed = sameTarget && (previous.last - software) * (value - software) <= 0;
  return { software, last: value, latched: !!(sameTarget && previous.latched || crossed || Math.abs(value - software) <= PICKUP_TOLERANCE) };
}

type ApcPhase = 'opening' | 'identifying' | 'initializing' | 'ready';
export type ApcLinkState = 'connecting' | 'ready' | 'closed' | 'apc-lost' | 'controller-lost';
type Binding = {
  input: MIDIInput; output: MIDIOutput | null; epoch: number; phase: ApcPhase;
  /** The device answered the identity inquiry as an APC40 mkII. Only then are mode and light messages sent to it. */
  verified: boolean;
  /** SysEx may be sent on this MIDI access. Without it the device cannot be identified. */
  sysex: boolean;
  settleUntil: number;
  lateReport?: { messages: Map<number, MIDIMessageEvent>; timer: ReturnType<typeof setTimeout> };
  listener: (event: MIDIMessageEvent) => void; timer?: ReturnType<typeof setTimeout>; ledTimer?: ReturnType<typeof setTimeout>;
  blipTimer?: ReturnType<typeof setTimeout>;
  ringRetryTimer?: ReturnType<typeof setTimeout>;
  lastLeds: number[]; lastRings: number[]; ringBusy: number[]; ringStatus: number[];
  held: Set<number>;
  /** Buttons being held whose release has to be passed on, by key. */
  holds: Map<number, Extract<ApcAction, { kind: 'hold' }>>;
  pickup: Map<ApcDial, { observed: Pickup; pending: number[] }>;
  relative: Map<ApcDial, { software: number; target: number; pending: number[] }>;
  claims: Map<MIDIPort, { opened: boolean }>;
};

export class ApcMidiSession {
  private binding: Binding | null = null;
  private feedback: readonly number[] = [];
  private rings: readonly number[] = [];
  private decode: MidiDecoder = decodeApcMidi;
  private learn: ((bytes: ArrayLike<number>) => void) | null = null;
  private videoPage = false;
  private resolume: { port: MIDIOutput; ready: boolean; opened: boolean } | null = null;
  private readonly videoLevels = new Map<ControlId, number>();
  private readonly videoHolds = new Map<number, ControlId>();
  private readonly portWork = new WeakMap<MIDIPort, Promise<void>>();

  constructor(private readonly desk: {
    current: (epoch: number) => boolean;
    read: (fader: ApcDial) => number | null;
    unavailable?: (fader: ApcDial, epoch: number) => void;
    send: (action: ApcAction, epoch: number) => boolean;
    status: (status: string, state: ApcLinkState) => void;
    /** Every message received once the controller is connected, and whether the desk has a control for it. */
    monitor?: (bytes: ArrayLike<number>, mapped: boolean) => void;
    videoLevel?: (id: ControlId, value: number) => void;
    resolumeReady?: () => void;
    resolumeUnavailable?: () => void;
  }) {}

  get pair() { return this.binding; }
  get resolumePort() { return this.resolume?.port ?? null; }

  connect(input: MIDIInput, output: MIDIOutput | null, epoch: number, options: { sysex?: boolean } = {}) {
    this.disconnect();
    if (this.resolume && isControllerOutput(this.resolume.port, input, output)) this.setResolumeOutput(null);
    const binding: Binding = {
      input, output, epoch, phase: 'opening', verified: false, sysex: options.sysex !== false, settleUntil: 0,
      listener: event => this.onMessage(binding, event), lastLeds: [], lastRings: [], ringBusy: [], ringStatus: [],
      held: new Set(), holds: new Map(), pickup: new Map(), relative: new Map(), claims: new Map(),
    };
    this.binding = binding;
    input.addEventListener('midimessage', binding.listener);
    this.desk.status('Checking the selected controller…', 'connecting');
    binding.timer = setTimeout(() => {
      if (this.binding === binding) this.disconnect('The selected MIDI ports did not open in time.');
    }, OPEN_MS);
    void this.open(binding);
  }

  private async open(binding: Binding) {
    try {
      await this.openPort(binding, binding.input);
      if (!this.current(binding)) return;
      if (binding.output) await this.openPort(binding, binding.output);
    } catch {
      if (this.binding === binding) this.disconnect('The selected MIDI ports could not be opened.');
      return;
    }
    if (!this.current(binding)) return;
    clearTimeout(binding.timer);
    // Without an output, or without SysEx, the device cannot be asked what it is. Let it play the desk anyway.
    if (!binding.output || !binding.sysex) { this.ready(binding, false); return; }
    binding.phase = 'identifying';
    if (!this.transmit(binding, APC_INQUIRY)) return;
    binding.timer = setTimeout(() => {
      if (this.binding === binding && binding.phase === 'identifying') this.ready(binding, false);
    }, APC_IDENTIFY_MS);
  }

  private queuePort(port: MIDIPort, work: () => Promise<void>): Promise<void> {
    const operation = (this.portWork.get(port) ?? Promise.resolve()).then(work);
    this.portWork.set(port, operation.catch(() => {}));
    return operation;
  }

  private openPort(binding: Binding, port: MIDIPort): Promise<void> {
    return this.queuePort(port, async () => {
      if (!this.current(binding) || port.connection === 'open') return;
      const claim = { opened: false };
      binding.claims.set(port, claim);
      await port.open();
      claim.opened = true;
    });
  }

  setResolumeOutput(port: MIDIOutput | null) {
    const previous = this.resolume;
    if ((previous?.port ?? null) === port) return;
    if (previous?.ready) this.releaseVideoButtons();
    else this.videoHolds.clear();
    this.resolume = null;
    this.videoLevels.clear();
    if (previous) void this.queuePort(previous.port, async () => {
      if (previous.opened) await previous.port.close();
    }).catch(() => {});
    if (!port || (this.binding && isControllerOutput(port, this.binding.input, this.binding.output))) return;
    const output = { port, ready: false, opened: false };
    this.resolume = output;
    void this.queuePort(port, async () => {
      if (this.resolume !== output) return;
      if (port.connection !== 'open') {
        await port.open();
        output.opened = true;
      }
      if (this.resolume !== output) return;
      if (port.state !== 'connected') { this.loseResolume(); return; }
      output.ready = true;
      this.desk.resolumeReady?.();
    }).catch(() => {
      if (this.resolume === output) this.loseResolume();
    });
  }

  setVideoPage(on: boolean) {
    if (this.videoPage === on) return;
    this.videoPage = on;
    this.releaseVideoButtons(isVideoPageControl);
    this.rearm();
    if (this.binding?.phase === 'ready') this.queueLeds(this.binding);
  }

  playVideoControl(id: ControlId, value?: number) {
    if (this.learn || !this.videoPage || !isVideoPageControl(id)) return;
    if (value !== undefined) this.sendVideoLevel(id, value);
    else if (![...this.videoHolds.values()].includes(id) && this.transmitResolume(id, 1)) this.transmitResolume(id, 0);
  }

  private transmitResolume(id: ControlId, value: number): boolean {
    const output = this.resolume;
    if (!output?.ready || output.port.state !== 'connected') return false;
    const message = resolumeMidiMessage(id, value);
    if (!message) return false;
    try {
      output.port.send(message);
      return true;
    } catch {
      output.ready = false;
      queueMicrotask(() => { if (this.resolume === output) this.loseResolume(); });
      return false;
    }
  }

  private loseResolume() {
    this.setResolumeOutput(null);
    this.desk.resolumeUnavailable?.();
  }

  private sendVideoLevel(id: ControlId, value: number) {
    if (!this.transmitResolume(id, value)) return;
    this.videoLevels.set(id, value);
    if (isVideoPageControl(id)) this.desk.videoLevel?.(id, value);
  }

  private releaseVideoButton(key: number) {
    const id = this.videoHolds.get(key);
    if (id === undefined) return;
    this.videoHolds.delete(key);
    if (![...this.videoHolds.values()].includes(id)) this.transmitResolume(id, 0);
  }

  private releaseVideoButtons(matches: (id: ControlId) => boolean = () => true) {
    for (const [key, id] of this.videoHolds) if (matches(id)) this.releaseVideoButton(key);
  }

  disconnect(status?: string, state: 'closed' | 'apc-lost' | 'controller-lost' = 'closed') {
    const binding = this.binding;
    this.releaseVideoButtons();
    if (binding) this.releaseHolds(binding);
    this.binding = null;
    if (binding) {
      binding.input.removeEventListener('midimessage', binding.listener);
      clearTimeout(binding.timer);
      clearTimeout(binding.ledTimer);
      clearTimeout(binding.ringRetryTimer);
      clearTimeout(binding.blipTimer);
      clearTimeout(binding.lateReport?.timer);
      for (const [port, claim] of binding.claims) {
        void this.queuePort(port, async () => { if (claim.opened) await port.close(); }).catch(() => {});
      }
    }
    if (status) this.desk.status(status, state);
  }

  /** The bound device went away, or the desk it was bound to did. Rebinding is always an explicit Connect. */
  lost() {
    const binding = this.binding;
    if (binding) this.disconnect((binding.verified ? 'APC40 mkII' : 'Controller') + ' disconnected. Select Connect to bind again.',
      binding.verified ? 'apc-lost' : 'controller-lost');
  }

  rearm() {
    this.binding?.pickup.clear();
    this.binding?.relative.clear();
  }

  /** Let go of everything the controller is holding down. Nothing held is ever left behind. */
  private releaseHolds(binding: Binding) {
    const holds = [...binding.holds.values()];
    binding.holds.clear();
    for (const action of holds) this.desk.send({ ...action, down: false }, binding.epoch);
  }

  private forget(binding: Binding | null) {
    if (!binding) return;
    this.releaseVideoButtons();
    this.releaseHolds(binding);
    clearTimeout(binding.lateReport?.timer);
    binding.lateReport = undefined;
    binding.held.clear();
    binding.pickup.clear();
    binding.relative.clear();
  }

  /** Read incoming messages with this preset from now on. */
  setDecoder(decode: MidiDecoder) {
    this.decode = decode;
    this.forget(this.binding);
    if (this.binding?.phase === 'ready') this.queueLeds(this.binding);
  }

  private destination(intent: MidiIntent) {
    return this.videoPage && isVideoPageControl(intent.id) ? 'resolume' : intent.destination;
  }

  /**
   * While a preset is being taught, every message goes to the teacher and nothing reaches the show,
   * so pads and faders can be pressed freely. Pass null to play the desk again.
   */
  setLearn(learn: ((bytes: ArrayLike<number>) => void) | null) {
    this.learn = learn;
    this.forget(this.binding);
  }

  setFeedback(values: readonly number[]) {
    this.feedback = values;
    if (this.binding?.phase === 'ready') this.queueLeds(this.binding);
  }

  /** Where each ringed knob stands, 0 to 127: track knobs 1–8, then device knobs 1–8. */
  setRings(values: readonly number[]) {
    this.rings = values;
    if (this.binding?.phase === 'ready') this.queueLeds(this.binding);
  }

  private current(binding: Binding): boolean {
    if (this.binding !== binding) return false;
    if (binding.input.state !== 'connected' || (binding.output && binding.output.state !== 'connected') || !this.desk.current(binding.epoch)) {
      this.lost();
      return false;
    }
    return true;
  }

  private transmit(binding: Binding, bytes: number[]): boolean {
    if (!binding.output || !this.current(binding)) return false;
    try {
      binding.output.send(bytes);
      return true;
    } catch {
      if (this.binding === binding) this.lost();
      return false;
    }
  }

  private ready(binding: Binding, verified: boolean) {
    clearTimeout(binding.timer);
    binding.timer = undefined;
    binding.phase = 'ready';
    binding.verified = verified;
    this.desk.status(verified ? APC_READY : CONTROLLER_READY, 'ready');
    if (verified) {
      for (const message of APC_CONNECT_SETUP) if (!this.transmit(binding, message)) return;
      // Those lights were just switched off, so they are already known to be dark.
      for (let i = STOP_LED; i < APC_LED_COUNT; i++) binding.lastLeds[i] = 0;
    }
    this.queueLeds(binding);
  }

  /** The device is an APC40 mkII: put it in the host-controlled mode and wait for it to answer. */
  private identified(binding: Binding) {
    clearTimeout(binding.timer);
    binding.verified = true;
    binding.phase = 'initializing';
    if (!this.transmit(binding, APC_MODE)) return;
    // An APC40 mkII that has identified itself is trusted even if the acknowledgement is lost.
    binding.timer = setTimeout(() => {
      if (this.binding === binding && binding.phase === 'initializing') this.ready(binding, true);
    }, HANDSHAKE_MS);
  }

  private finishLateReport(binding: Binding, complete = false) {
    const report = binding.lateReport;
    if (!report) return;
    clearTimeout(report.timer);
    binding.lateReport = undefined;
    for (const event of report.messages.values()) this.onMessage(binding, event, complete);
  }

  private onMessage(binding: Binding, event: MIDIMessageEvent, startupReport?: boolean) {
    if ((startupReport === undefined && event.currentTarget !== binding.input) || !event.data || !this.current(binding)) return;
    const dump = isApcControlDump(event.data);
    const report = binding.lateReport;
    if (report) {
      const control = event.data[0] * 128 + event.data[1];
      if (dump && !report.messages.has(control)) {
        report.messages.set(control, event);
        if (report.messages.size === 10) this.finishLateReport(binding, true);
        return;
      }
      this.finishLateReport(binding);
      if (this.binding !== binding) return;
    }
    const decoded = this.decode(event.data);
    // Release accepted buttons even while setup is in progress, including taught CC buttons.
    if (!startupReport && decoded?.kind === 'note' && !decoded.pressed) {
      this.releaseVideoButton(decoded.key);
      binding.held.delete(decoded.key);
      const hold = binding.holds.get(decoded.key);
      if (hold && binding.holds.delete(decoded.key)) this.desk.send({ ...hold, down: false }, binding.epoch);
    }
    if (binding.phase === 'opening') return;
    if (binding.phase === 'identifying') {
      if (isApcIdentity(event.data)) this.identified(binding);
      return;
    }
    if (binding.phase === 'initializing') {
      const introduced = isApcIntroduction(event.data);
      if (!introduced && !dump) return;
      this.ready(binding, true);
      if (this.binding !== binding || introduced) return;
      binding.settleUntil = now() + SETTLE_MS;
    } else if (!binding.verified && binding.output && binding.sysex && isApcIdentity(event.data)) {
      // A slow APC40 mkII answered after it had been accepted as another controller.
      binding.verified = true;
      // Only a complete burst identifies a report after the controls are already live.
      // Replay a partial burst after a short window so a hand moving one fader still works.
      binding.lateReport = {
        messages: new Map(),
        timer: setTimeout(() => this.finishLateReport(binding), 40),
      };
      if (this.transmit(binding, APC_MODE)) this.ready(binding, true);
      return;
    }
    const settlingDump = startupReport || (dump && now() < binding.settleUntil);
    this.desk.monitor?.(event.data, decoded !== null);
    const ring = binding.verified ? ringIndex(event.data) : -1;
    if (ring >= 0) {
      // The controller's rings are lit by the desk. Show the knob where it now is at once, and hold off
      // the desk's own, slightly later, update so it cannot pull the knob back mid-turn.
      binding.ringBusy[ring] = now() + RING_HOLD_MS;
      binding.ringStatus[ring] = event.data[0];
      if (binding.lastRings[ring] !== event.data[2] && this.transmit(binding, [0xb0, ringControl(ring), event.data[2]])) {
        binding.lastRings[ring] = event.data[2];
      }
      if (this.binding !== binding) return;
      this.queueLeds(binding);
    }
    if (this.learn) { this.learn(event.data); return; }
    if (!decoded) return;
    const destination = this.destination(decoded);
    if (decoded.kind === 'note') {
      if (!decoded.pressed || settlingDump) return;
      if (binding.held.has(decoded.key)) return;
      binding.held.add(decoded.key);
      if (destination !== 'lights' &&
        ([...this.videoHolds.values()].includes(decoded.id) || this.transmitResolume(decoded.id, 1))) {
        this.videoHolds.set(decoded.key, decoded.id);
      }
      if (destination !== 'resolume' && this.desk.send(decoded.action, binding.epoch)) {
        binding.pickup.clear();
        binding.relative.clear();
        if (decoded.action.kind === 'hold') binding.holds.set(decoded.key, decoded.action);
        if (decoded.action.kind === 'blackout') this.blip(binding);
      }
      return;
    }
    if (!settlingDump && destination !== 'lights') {
      const value = decoded.kind === 'continuous' ? decoded.value :
        Math.max(0, Math.min(1, (this.videoLevels.get(decoded.id) ?? 0) + decoded.delta));
      this.sendVideoLevel(decoded.id, value);
    }
    if (destination === 'resolume') return;
    const { fader } = decoded;
    // Compare sent tempo values on the desk's rounded scale. Two adjacent desk
    // values are distinct targets even when their normalized distance rounds down.
    const matches = fader === 'tempo'
      ? (a: number, b: number) => apcTempoBpm(a) === apcTempoBpm(b)
      : same;
    const software = this.desk.read(fader);
    if (settlingDump) {
      // Startup positions seed absolute pickup without changing the relative target.
      if (decoded.kind === 'continuous' && software !== null) {
        binding.pickup.set(fader, { observed: advanceApcPickup(undefined, software, decoded.value), pending: [] });
      }
      return;
    }
    if (software === null) {
      binding.pickup.delete(fader);
      binding.relative.delete(fader);
      this.desk.unavailable?.(fader, binding.epoch);
      return;
    }
    if (decoded.kind === 'relative') {
      const previous = binding.relative.get(fader);
      const unchanged = previous && matches(previous.software, software);
      const echo = previous && !unchanged ? lastIndexNear(previous.pending, software, matches) : -1;
      const continuing = previous && (unchanged || echo >= 0);
      const pending = continuing ? previous.pending.slice(echo + 1) : [];
      const from = continuing ? previous.target : software;
      const value = Math.max(0, Math.min(1, from + decoded.delta));
      if (this.desk.send({ kind: 'fader', fader, value }, binding.epoch)) {
        binding.pickup.delete(fader);
        const applied = this.desk.read(fader);
        if (applied === null) {
          binding.relative.delete(fader);
        } else {
          // Keep the unrounded target even when the desk has already rounded and applied it.
          if (!matches(from, value)) pending.push(value);
          const appliedEcho = matches(software, applied) ? -1 : lastIndexNear(pending, applied, matches);
          binding.relative.set(fader, {
            software: applied, target: value, pending: pending.slice(Math.max(appliedEcho + 1, pending.length - 128)),
          });
        }
      }
      return;
    }
    binding.relative.delete(fader);
    const { value } = decoded;
    const previous = binding.pickup.get(fader);
    const echo = previous ? lastIndexNear(previous.pending, software, matches) : -1;
    const unchanged = !!previous && matches(previous.observed.software, software);
    const observed = advanceApcPickup(previous && (echo >= 0 || unchanged)
      ? { ...previous.observed, software } : undefined, software, value);
    const pending = echo >= 0 && previous ? previous.pending.slice(echo + 1) : unchanged && previous ? previous.pending : [];
    if (observed.latched && this.desk.send({ kind: 'fader', fader, value }, binding.epoch)) {
      const applied = this.desk.read(fader);
      if (applied !== null && matches(value, applied)) {
        binding.pickup.set(fader, { observed: { ...observed, software: applied }, pending: [] });
        return;
      }
      if (!matches(value, software) && pending.at(-1) !== value) {
        pending.push(value);
        if (pending.length > 128) pending.shift();
      }
    }
    binding.pickup.set(fader, { observed, pending });
  }

  /** Flash the five scene buttons amber, then let the normal feedback put their colours back. */
  private blip(binding: Binding) {
    if (!binding.verified || binding.phase !== 'ready') return;
    for (let i = SCENE_LED; i < STOP_LED; i++) {
      if (!this.transmit(binding, [0x90, SCENE + i - SCENE_LED, BLIP_COLOR])) return;
      binding.lastLeds[i] = BLIP_COLOR;
    }
    clearTimeout(binding.blipTimer);
    binding.blipTimer = setTimeout(() => {
      binding.blipTimer = undefined;
      clearTimeout(binding.ledTimer);
      binding.ledTimer = undefined;
      this.flushLeds(binding);
    }, APC_BLIP_MS);
  }

  private queueLeds(binding: Binding) {
    // Pad lights are note-on messages. They are only ever sent to a device that identified as an APC40 mkII.
    if (!binding.verified || binding.ledTimer !== undefined) return;
    binding.ledTimer = setTimeout(() => {
      binding.ledTimer = undefined;
      this.flushLeds(binding);
    }, LED_INTERVAL_MS);
  }

  private flushLeds(binding: Binding) {
    if (!this.current(binding) || binding.blipTimer !== undefined) return;
    const count = Math.min(this.feedback.length, APC_LED_COUNT);
    for (let i = 0; i < count; i++) {
      const color = this.videoPage && i === 0 ? VIDEO_PAGE_LED : this.feedback[i];
      if (binding.lastLeds[i] === color) continue;
      const message = apcLedMessage(i, color);
      if (message && !this.transmit(binding, message)) return;
      binding.lastLeds[i] = color;
    }
    // Knob rings. Sending a ring its value also moves the knob to it, so the next turn starts from the show.
    let waiting = 0;
    for (let i = 0; i < Math.min(this.rings.length, APC_RING_COUNT); i++) {
      const value = this.rings[i];
      if (binding.lastRings[i] === value) continue;
      // Check the active binding for this hardware knob before writing a lighting value to it.
      const intent = this.decode([binding.ringStatus[i] ?? 0xb0, ringControl(i), 1]);
      if (intent) {
        const destination = this.destination(intent);
        if (destination === 'resolume' ||
          (destination === 'both' && (intent.kind === 'note' || this.desk.read(intent.fader) === null))) continue;
      }
      const busy = (binding.ringBusy[i] ?? 0) - now();
      if (busy > 0) { waiting = Math.max(waiting, busy); continue; }
      if (!this.transmit(binding, [0xb0, ringControl(i), value])) return;
      binding.lastRings[i] = value;
    }
    // A knob that was just turned is brought into line with the show once it has come to rest.
    // A retry for a busy ring must not delay new button feedback.
    clearTimeout(binding.ringRetryTimer);
    binding.ringRetryTimer = waiting > 0 ? setTimeout(() => {
      binding.ringRetryTimer = undefined;
      this.queueLeds(binding);
    }, waiting + 5) : undefined;
  }
}
