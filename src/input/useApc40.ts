import { useCallback, useEffect, useRef, useState } from 'react';
import { ApcMidiSession, isApcCandidate, selectMidiPair } from './apc40Midi';
import type { ApcAction, ApcFader } from './apc40Pack';

const CLOSED = 'MIDI disconnected';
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
  current: (epoch: number) => boolean;
  read: (fader: ApcFader) => number | null;
  send: (action: ApcAction, epoch: number) => boolean;
}) {
  const latest = useRef(options);
  latest.current = options;
  const [status, setStatus] = useState(CLOSED);
  const [availablePorts, setPorts] = useState<Ports | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState('');
  const request = useRef(0);
  const active = useRef<{ access: MIDIAccess; listener: () => void } | null>(null);
  const monitor = useRef<{ text: string; timer?: ReturnType<typeof setTimeout> }>({ text: '' });
  const [session] = useState(() => new ApcMidiSession({
    current: epoch => latest.current.open && latest.current.current(epoch),
    read: fader => latest.current.read(fader),
    send: (action, epoch) => latest.current.send(action, epoch),
    status: (message, state) => {
      setStatus(message);
      setConnected(state !== 'closed');
      if (state !== 'closed') return;
      clearTimeout(monitor.current.timer);
      monitor.current = { text: '' };
      setLastMessage('');
    },
    // A fader sends a message for every step. Show the newest one a few times a second.
    monitor: (bytes, mapped) => {
      const slot = monitor.current;
      slot.text = describeMidiMessage(bytes, mapped);
      slot.timer ??= setTimeout(() => { slot.timer = undefined; setLastMessage(slot.text); }, MONITOR_INTERVAL_MS);
    },
  }));

  const revoke = useCallback(() => {
    request.current++;
    const bound = active.current;
    active.current = null;
    bound?.access.removeEventListener('statechange', bound.listener);
    session.disconnect();
    clearTimeout(monitor.current.timer);
    monitor.current = { text: '' };
  }, [session]);
  const invalidate = useCallback(() => {
    revoke();
    setPorts(null);
    setRequesting(false);
    setConnected(false);
    setLastMessage('');
    setStatus(CLOSED);
  }, [revoke]);

  useEffect(() => {
    if (!options.open || !options.eligible) invalidate();
  }, [options.open, options.eligible, invalidate]);
  useEffect(() => {
    window.addEventListener('pagehide', revoke);
    return () => { window.removeEventListener('pagehide', revoke); revoke(); };
  }, [revoke]);
  useEffect(() => { session.setFeedback(options.feedback); }, [options.feedback, session]);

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
    session.connect(pair.input, pair.output, epoch, { sysex: access.sysexEnabled });
  };

  return {
    status, ports: availablePorts, requesting, connected, lastMessage, enable, connect, invalidate,
    disconnect: () => session.disconnect(CLOSED), rearm: () => session.rearm(),
  };
}
