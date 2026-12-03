// Evaluated on page creation. No native MIDI, IPC, or real port is touched.
export function installApcMidiMock() {
  const calls = [];
  const priorSync = { events: 0 };
  // What a physical APC40 mkII answered to the mode message on 2026-11-28 (Windows 11, Chrome 158):
  // no SysEx, just where its eight track faders, master and crossfader are, as control changes.
  const faderReport = () => [
    [0xb0, 0x07, 0], [0xb1, 0x07, 127], [0xb2, 0x07, 127], [0xb3, 0x07, 127], [0xb4, 0x07, 127],
    [0xb5, 0x07, 127], [0xb6, 0x07, 127], [0xb7, 0x07, 127], [0xb0, 0x0e, 127], [0xb0, 0x0f, 0],
  ];
  // The reply Akai's protocol document describes. Kept so the documented path stays covered.
  const documentedIntroduction = () => [0xf0, 0x47, 0x7f, 0x29, 0x61, 0, 4, ...Array(9).fill(0), 0xf7];
  class Port extends EventTarget {
    constructor(id, name = 'APC40 mkII') {
      super();
      this.id = id;
      this.name = name;
      this.state = 'connected';
      this.connection = 'closed';
    }
    async open() { calls.push(['open', this.id]); this.connection = 'open'; return this; }
    async close() { calls.push(['close', this.id]); this.connection = 'closed'; return this; }
    emit(bytes) {
      const event = new Event('midimessage');
      Object.defineProperty(event, 'data', { value: Uint8Array.from(bytes) });
      this.dispatchEvent(event);
    }
    send(bytes) {
      calls.push(['send', this.id, Array.from(bytes)]);
      if (bytes[0] !== 0xf0 || this.id !== 'out-a') return;
      if (bytes[1] === 0x7e && !mock.deferIdentity) queueMicrotask(() => first.emit(identity()));
      if (bytes[1] === 0x47) queueMicrotask(() => {
        if (mock.documentedIntroduction) first.emit(documentedIntroduction());
        else for (const message of faderReport()) first.emit(message);
      });
    }
  }
  const identity = () => [0xf0, 0x7e, 0, 0x06, 0x02, 0x47, 0x29, 0, 0x19, ...Array(25).fill(0), 0xf7];
  const first = new Port('in-a');
  const output = new Port('out-a');
  const unrelated = new Port('in-other', 'Unrelated controller');
  // A second device with an output that is not an APC40: it must never be sent pad lights or a mode message.
  const unrelatedOutput = new Port('out-other', 'Unrelated controller');
  const virtualOutput = new Port('out-video', 'StageForge video bus');
  const virtualInput = new Port('in-video', virtualOutput.name);
  unrelated.addEventListener('midimessage', () => { priorSync.events++; });
  const access = new EventTarget();
  Object.assign(access, { inputs: new Map([[first.id, first], [unrelated.id, unrelated]]),
    outputs: new Map([[output.id, output], [unrelatedOutput.id, unrelatedOutput], [virtualOutput.id, virtualOutput]]), sysexEnabled: true });
  const mock = {
    calls, priorSync, deferIdentity: false, deny: false, denySysex: false, documentedIntroduction: false,
    emit: (bytes, id = 'in-a') => access.inputs.get(id)?.emit(bytes),
    burst: messages => { for (const bytes of messages) first.emit(bytes); },
    identity: () => first.emit(identity()),
    addDuplicate: () => { access.inputs.set('in-b', new Port('in-b')); access.dispatchEvent(new Event('statechange')); },
    addVideoInput: () => { access.inputs.set(virtualInput.id, virtualInput); access.dispatchEvent(new Event('statechange')); },
    unplugOther: () => { unrelated.state = 'disconnected'; unrelatedOutput.state = 'disconnected'; access.dispatchEvent(new Event('statechange')); },
    replugOther: () => { unrelated.state = 'connected'; unrelatedOutput.state = 'connected'; access.dispatchEvent(new Event('statechange')); },
    unplugOther: () => { unrelated.state = 'disconnected'; access.dispatchEvent(new Event('statechange')); },
    replugOther: () => { unrelated.state = 'connected'; access.dispatchEvent(new Event('statechange')); },
    unplugVideo: () => { virtualOutput.state = 'disconnected'; access.dispatchEvent(new Event('statechange')); },
    replugVideo: () => { virtualOutput.state = 'connected'; access.dispatchEvent(new Event('statechange')); },
    unplug: () => { first.state = 'disconnected'; access.dispatchEvent(new Event('statechange')); },
    replug: () => { first.state = 'connected'; access.dispatchEvent(new Event('statechange')); },
  };
  Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async options => {
    const sysex = Boolean(options?.sysex);
    calls.push(['access', sysex]);
    if (mock.deny || (mock.denySysex && sysex)) throw new DOMException('Denied', 'NotAllowedError');
    access.sysexEnabled = sysex;
    return access;
  } });
  window.apcTest = mock;
}
