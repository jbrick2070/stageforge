import { useCallback, useEffect, useRef, useState } from 'react';
import { APC_READY, ApcMidiSession, isApcCandidate, selectMidiPair } from './apc40Midi';
import type { ApcAction, ApcDial } from './apc40Pack';
import {
  APC40_PRESET, APC40_PRESET_ID, CONTROLS, MAX_PRESET_FILE_BYTES, MAX_USER_PRESETS, assignBinding, assignDestination, bindingFromMessage,
  clearBinding, compilePreset, controlById, loadControllerStore, makePreset, newPresetId, parseControllerPreset, sameMessage,
  saveControllerStore, serializeControllerPreset, uniquePresetName,
  type ControlDestination, type ControlId, type ControllerPreset, type ControllerStore, type MidiBinding,
} from './controllerPresets';
import { isControllerOutput } from './resolumeMidi';

const CLOSED = 'MIDI disconnected';
/** What the desk shows at a glance: binding, ready, disconnected, or no controller. */
export type ApcLink = 'off' | 'connecting' | 'apc' | 'controller' | 'apc-lost' | 'controller-lost';
const MONITOR_INTERVAL_MS = 150;
/** Every connected port. APC40 mkII ports are listed first, and no controller is left out because of its name. */
const connectedPorts = <T extends MIDIPort>(list: Iterable<T>) => [...list]
  .filter(port => port.state === 'connected')
  .sort((a, b) => Number(isApcCandidate(b)) - Number(isApcCandidate(a)));
const ports = (access: MIDIAccess) => ({
  inputs: connectedPorts(access.inputs.values()), outputs: connectedPorts(access.outputs.values()),
});
type Ports = ReturnType<typeof ports>;

const hex = (bytes: ArrayLike<number>) => Array.from(bytes, byte => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
/** A short, readable line for the last message a controller sent, so anyone can see what their device does. */
export function describeMidiMessage(bytes: ArrayLike<number>, mapped: boolean): string {
  const [status = 0, first = 0, second = 0] = [bytes[0], bytes[1], bytes[2]];
  const channel = (status & 0x0f) + 1;
  const kind = status >= 0xf0 ? 'system message'
    : status >= 0xb0 && status <= 0xbf ? `control ${first} = ${second}, channel ${channel}`
    : status >= 0x90 && status <= 0x9f && second > 0 ? `note ${first} on, channel ${channel}`
    : status >= 0x80 && status <= 0x9f ? `note ${first} off, channel ${channel}`
    : `status ${status.toString(16).toUpperCase()}, channel ${channel}`;
  return `${hex(Array.from(bytes).slice(0, 3))}${bytes.length > 3 ? ' …' : ''} · ${kind} · ${mapped ? 'used by the desk' : 'not used by the desk'}`;
}

export function useApc40(options: {
  open: boolean; eligible: boolean; epoch: number; feedback: readonly number[];
  /** Where each of the controller's sixteen ringed knobs stands, 0 to 127. */
  rings: readonly number[];
  current: (epoch: number) => boolean;
  read: (fader: ApcDial) => number | null;
  unavailable: (fader: ApcDial, epoch: number) => void;
  send: (action: ApcAction, epoch: number) => boolean;
}) {
  const latest = useRef(options);
  latest.current = options;
  const [status, setStatus] = useState(CLOSED);
  const [availablePorts, setPorts] = useState<Ports | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [link, setLink] = useState<ApcLink>('off');
  /** The ports in use, so the connection panel shows them however the controller was connected. */
  const [bound, setBound] = useState<{ input: string; output: string } | null>(null);
  /** The names of the ports last connected. Names survive a replug and a dropped binding; ids may not. */
  const lastPorts = useRef<{ input: string; output: string } | null>(null);
  const [lastMessage, setLastMessage] = useState('');
  const [resolumeOutput, setResolumeOutput] = useState('');
  const [resolumeReady, setResolumeReady] = useState(false);
  const [resolumeNote, setResolumeNote] = useState('');
  const [videoPage, setVideoPage] = useState(false);
  const [videoLevels, setVideoLevels] = useState<Partial<Record<ControlId, number>>>({});
  // Controller presets live on this device only. They are never part of a show file.
  const [store, setStore] = useState<ControllerStore>(() => loadControllerStore());
  const storeRef = useRef(store);
  const [presetNote, setPresetNote] = useState('');
  const [mapping, setMappingOn] = useState(false);
  const [target, setTarget] = useState<ControlId | null>(null);
  /** The control waiting to be taught, and the message that taught the one before it. */
  const learn = useRef<{ target: ControlId | null; skip: MidiBinding | null }>({ target: null, skip: null });
  const request = useRef(0);
  const active = useRef<{ access: MIDIAccess; listener: () => void } | null>(null);
  const monitor = useRef<{ text: string; timer?: ReturnType<typeof setTimeout> }>({ text: '' });
  const [session] = useState(() => new ApcMidiSession({
    current: epoch => latest.current.open && latest.current.current(epoch),
    read: fader => latest.current.read(fader),
    unavailable: (fader, epoch) => latest.current.unavailable(fader, epoch),
    send: (action, epoch) => latest.current.send(action, epoch),
    status: (message, state) => {
      setStatus(message);
      setConnected(state === 'connecting' || state === 'ready');
      setLink(state === 'closed' ? 'off' : state === 'ready' ? (message === APC_READY ? 'apc' : 'controller') : state);
      if (state === 'connecting' || state === 'ready') return;
      setBound(null);
      clearTimeout(monitor.current.timer);
      monitor.current = { text: '' };
      setLastMessage('');
    },
    videoLevel: (id, value) => setVideoLevels(previous => previous[id] === value ? previous : { ...previous, [id]: value }),
    resolumeReady: () => setResolumeReady(true),
    resolumeUnavailable: () => {
      setResolumeReady(false);
      setResolumeOutput('');
      setVideoLevels({});
      setResolumeNote('The Resolume MIDI output could not be used. Select it again to reconnect.');
    },
    // A fader sends a message for every step. Show the newest one a few times a second.
    monitor: (bytes, mapped) => {
      const slot = monitor.current;
      slot.text = describeMidiMessage(bytes, mapped);
      slot.timer ??= setTimeout(() => { slot.timer = undefined; setLastMessage(slot.text); }, MONITOR_INTERVAL_MS);
    },
  }));

  const chooseResolume = useCallback((port: MIDIOutput | null) => {
    if (session.resolumePort === port) return;
    setResolumeReady(false);
    session.setResolumeOutput(port);
    setResolumeOutput(session.resolumePort?.id ?? '');
    setVideoLevels({});
    setResolumeNote('');
  }, [session]);

  const revoke = useCallback(() => {
    request.current++;
    const bound = active.current;
    active.current = null;
    bound?.access.removeEventListener('statechange', bound.listener);
    session.disconnect();
    session.setResolumeOutput(null);
    session.setVideoPage(false);
    clearTimeout(monitor.current.timer);
    monitor.current = { text: '' };
  }, [session]);
  const invalidate = useCallback(() => {
    revoke();
    setPorts(null);
    setResolumeReady(false);
    setResolumeOutput('');
    setResolumeNote('');
    setVideoPage(false);
    setVideoLevels({});
    setRequesting(false);
    setConnected(false);
    setBound(null);
    setLink('off');
    setLastMessage('');
    setStatus(CLOSED);
  }, [revoke]);

  useEffect(() => {
    if (!options.open || !options.eligible) invalidate();
  }, [options.open, options.eligible, invalidate]);
  useEffect(() => {
    window.addEventListener('pagehide', invalidate);
    return () => { window.removeEventListener('pagehide', invalidate); revoke(); };
  }, [invalidate, revoke]);
  useEffect(() => { session.setFeedback(options.feedback); }, [options.feedback, session]);
  useEffect(() => { session.setRings(options.rings); }, [options.rings, session]);

  const activePreset = store.presets.find(preset => preset.id === store.activeId) ?? APC40_PRESET;
  const builtIn = activePreset.id === APC40_PRESET_ID;
  useEffect(() => { session.setDecoder(compilePreset(activePreset)); }, [activePreset, session]);
  const commit = useCallback((next: ControllerStore, note = '') => {
    storeRef.current = next;
    setStore(next);
    setPresetNote(saveControllerStore(next) ? note : 'This browser would not save the preset, so it lasts until the page is closed.');
  }, []);
  const aim = useCallback((id: ControlId | null, skip: MidiBinding | null = null) => {
    learn.current = { target: id, skip };
    setTarget(id);
  }, []);
  const editable = () => {
    const current = storeRef.current;
    return current.presets.find(preset => preset.id === current.activeId);
  };
  const replace = useCallback((preset: ControllerPreset, next: ControllerPreset, note = '') => {
    const current = storeRef.current;
    commit({ ...current, presets: current.presets.map(item => item === preset ? next : item) }, note);
  }, [commit]);
  // Mapping needs a connected controller and a preset of the user's own; the built-in map is never edited.
  const canMap = connected && !builtIn;
  useEffect(() => {
    if (canMap) return;
    setMappingOn(false);
    aim(null);
  }, [canMap, aim]);
  useEffect(() => {
    if (!mapping) return;
    // While mapping, the controller teaches the preset and plays nothing.
    session.setLearn(bytes => {
      const { target: id, skip } = learn.current;
      const current = storeRef.current;
      const preset = current.presets.find(item => item.id === current.activeId);
      const control = id ? controlById(id) : undefined;
      if (!preset || !control) return;
      const binding = bindingFromMessage(control, bytes);
      // A fader that is still moving after it was learned must not teach the next control as well.
      if (!binding || (skip && sameMessage(skip, binding))) return;
      replace(preset, assignBinding(preset, control.id, binding));
      // Carry on with the next control in desk order, so a whole controller can be taught in one pass.
      aim(CONTROLS[CONTROLS.findIndex(item => item.id === control.id) + 1]?.id ?? null, binding);
    });
    return () => session.setLearn(null);
  }, [mapping, session, replace, aim]);

  const addPreset = (bindings: ControllerPreset['bindings'], wanted: string, note: (name: string) => string,
    targets?: ControllerPreset['targets']) => {
    const current = storeRef.current;
    if (current.presets.length >= MAX_USER_PRESETS) {
      setPresetNote(`This device holds up to ${MAX_USER_PRESETS} controller presets. Delete one to make room.`);
      return;
    }
    const preset = makePreset(newPresetId(current.presets.map(item => item.id)),
      uniquePresetName(wanted, [APC40_PRESET.name, ...current.presets.map(item => item.name)]), bindings, targets);
    commit({ presets: [...current.presets, preset], activeId: preset.id }, note(preset.name));
  };
  const presets = {
    list: [{ id: APC40_PRESET_ID, name: APC40_PRESET.name + ' (built in)' }, ...store.presets.map(({ id, name }) => ({ id, name }))],
    active: activePreset, builtIn, note: presetNote, canMap, mapping, target,
    select: (id: string) => {
      const current = storeRef.current;
      aim(null);
      commit({ ...current, activeId: current.presets.some(preset => preset.id === id) ? id : APC40_PRESET_ID });
    },
    /** A copy of the preset in use, ready to be re-taught. */
    duplicate: () => addPreset(activePreset.bindings, builtIn ? 'My controller' : activePreset.name + ' copy',
      name => `Made “${name}” as a copy of ${activePreset.name}.`, activePreset.targets),
    /** A preset with nothing mapped, for a controller that shares nothing with the APC40 mkII. */
    createEmpty: () => addPreset({}, 'My controller', name => `Made “${name}” with nothing mapped yet.`),
    rename: (name: string) => {
      const preset = editable();
      if (!preset) return;
      const others = storeRef.current.presets.filter(item => item !== preset).map(item => item.name);
      const next = uniquePresetName(name, [APC40_PRESET.name, ...others]);
      if (next !== preset.name) replace(preset, { ...preset, name: next });
    },
    remove: () => {
      const preset = editable();
      if (!preset) return;
      commit({ presets: storeRef.current.presets.filter(item => item !== preset), activeId: APC40_PRESET_ID }, `Deleted “${preset.name}”.`);
    },
    exportText: () => serializeControllerPreset(activePreset),
    importFile: async (file: Blob) => {
      // A preset is a few kilobytes. Something far larger is not one, so it is not read at all.
      if (file.size > MAX_PRESET_FILE_BYTES) { setPresetNote('That file is too large to be a controller preset.'); return; }
      let parsed: unknown;
      try { parsed = JSON.parse(await file.text()); } catch { setPresetNote('That file is not a StageForge controller preset.'); return; }
      try {
        const preset = parseControllerPreset(parsed, 'incoming');
        addPreset(preset.bindings, preset.name, name => `Imported “${name}”.`, preset.targets);
      } catch (error) {
        setPresetNote(error instanceof Error ? error.message : 'That file is not a StageForge controller preset.');
      }
    },
    setMapping: (on: boolean) => { aim(null); setMappingOn(on && canMap); },
    pick: (id: ControlId) => aim(id),
    setDestination: (id: ControlId, destination: ControlDestination) => {
      const preset = editable();
      if (preset) replace(preset, assignDestination(preset, id, destination));
    },
    clear: () => {
      const preset = editable();
      if (preset && target) replace(preset, clearBinding(preset, target));
    },
  };

  const enable = async () => {
    const { epoch, current } = latest.current;
    if (!latest.current.open || !current(epoch) || active.current) return;
    if (typeof navigator.requestMIDIAccess !== 'function') {
      setStatus('Web MIDI is unavailable here. Use the on-screen controls.');
      return;
    }
    const id = ++request.current;
    setRequesting(true);
    try {
      // SysEx identifies an APC40 mkII and lights its pads. A controller can still play the desk without it.
      const access = await navigator.requestMIDIAccess({ sysex: true })
        .catch(() => navigator.requestMIDIAccess({ sysex: false }));
      if (id !== request.current) return;
      if (!latest.current.open || !latest.current.current(epoch)) { invalidate(); return; }
      const listener = () => {
        if (active.current?.access !== access) return;
        setPorts(ports(access));
        if (session.resolumePort?.state === 'disconnected') {
          chooseResolume(null);
          setResolumeNote('The Resolume MIDI output disconnected. Select an output to forward again.');
        }
        const pair = session.pair;
        // Another device arriving or leaving never unbinds a controller that is still plugged in.
        if (pair && (pair.input.state !== 'connected' || (pair.output && pair.output.state !== 'connected'))) session.lost();
      };
      active.current = { access, listener };
      access.addEventListener('statechange', listener);
      const available = ports(access);
      setPorts(available);
      setStatus(!available.inputs.length ? 'No MIDI input is connected.'
        : access.sysexEnabled ? 'Select your controller’s MIDI input. Select its output as well if it is an APC40 mkII.'
        : 'Select your controller’s MIDI input. SysEx is off, so an APC40 mkII cannot be identified or lit.');
    } catch {
      if (id === request.current) setStatus('MIDI access was denied or is unavailable. Use the on-screen controls.');
    } finally {
      if (id === request.current) setRequesting(false);
    }
  };

  const connect = (inputId: string, outputId: string) => {
    const { epoch, current } = latest.current;
    if (!latest.current.open || !current(epoch) || !active.current) return;
    const { access } = active.current;
    const available = ports(access);
    const pair = selectMidiPair(available.inputs, available.outputs, inputId, outputId);
    if (!pair) {
      session.disconnect('A selected MIDI port is no longer connected. Select the ports again.');
      return;
    }
    if (session.resolumePort && isControllerOutput(session.resolumePort, pair.input, pair.output)) chooseResolume(null);
    lastPorts.current = { input: pair.input.name ?? '', output: pair.output?.name ?? '' };
    setBound({ input: pair.input.id, output: pair.output?.id ?? '' });
    session.connect(pair.input, pair.output, epoch, { sysex: access.sysexEnabled });
  };

  /**
   * Connect in one step from the desk: ask for MIDI if that has not been done, then bind the controller
   * used last, or else the APC40 mkII, or else the only controller plugged in. With several other
   * controllers and nothing to go on, the choice is left to the connection panel.
   */
  const quickConnect = async () => {
    if (link === 'apc-lost' || link === 'controller-lost') session.disconnect(CLOSED);
    if (!active.current) await enable();
    const granted = active.current;
    if (!granted) return;
    const available = ports(granted.access);
    const video = session.resolumePort;
    const inputs = available.inputs.filter(port => !video || !isControllerOutput(video, port, null));
    const last = lastPorts.current;
    const input = (last && inputs.find(port => port.name === last.input)) ||
      inputs.find(isApcCandidate) || (inputs.length === 1 ? inputs[0] : undefined);
    if (!input) {
      setStatus(inputs.length ? 'More than one MIDI controller is plugged in. Choose yours under MIDI controller connection.'
        : 'No MIDI input is connected.');
      return;
    }
    const named = available.outputs.filter(port =>
      port.id !== video?.id && port.name === (last?.input === input.name ? last.output : input.name));
    connect(input.id, named.length === 1 ? named[0].id : '');
  };

  return {
    status, ports: availablePorts, requesting, connected, link, bound, lastMessage, presets, enable, connect, quickConnect, invalidate,
    resolumeOutput, resolumeReady, resolumeNote, videoPage, videoLevels,
    selectResolume: (id: string) => {
      const { epoch, current, open } = latest.current;
      if (!open || !current(epoch)) return;
      const port = active.current?.access.outputs.get(id);
      chooseResolume(port?.state === 'connected' ? port : null);
    },
    toggleVideoPage: () => {
      const { epoch, current, open } = latest.current;
      if (!open || !current(epoch)) return;
      session.setVideoPage(!videoPage);
      setVideoPage(!videoPage);
    },
    playVideoControl: (id: ControlId, value?: number) => {
      const { epoch, current, open } = latest.current;
      if (open && current(epoch) && !mapping) session.playVideoControl(id, value);
    },
    disconnect: () => session.disconnect(CLOSED), rearm: () => session.rearm(),
  };
}
