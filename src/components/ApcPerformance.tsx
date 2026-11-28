import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  APC_FADERS, APC_ROWS, APC_SCENES, APC_STOPS, apcFaderValue, apcPadSelected,
  type ApcAction, type ApcFader, type ApcRig,
} from '../input/apc40Pack';
import type { useApc40 } from '../input/useApc40';
import type { ShowState } from '../types/show';

export function ApcPerformance({ open, toggle, look, rig, cueId, available, send, midi, stopped, spotlight }: {
  open: boolean;
  toggle: () => void;
  look: ShowState;
  rig: ApcRig;
  cueId: string | null;
  available: (action: ApcAction) => boolean;
  send: (action: ApcAction) => void;
  midi: ReturnType<typeof useApc40>;
  /** Whether a column's channel is currently held out by its stop button. */
  stopped: (fader: ApcFader) => boolean;
  spotlight?: ReactNode;
}) {
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [compact, setCompact] = useState(false);
  const blocked = !available({ kind: 'blackout' });
  const suspended = !blocked && !available({ kind: 'fader', fader: 'masterDimmer', value: 0 });
  return (
    <aside className="apc-performance" data-compact={compact} aria-label="APC40 mkII Deep House performance">
      <button type="button" className="transport-btn apc-toggle" onClick={toggle} aria-expanded={open}>
        {open ? 'Close APC40 desk' : 'APC40 performance'}
      </button>
      {open && <div className="apc-desk">
        <header>
          <h2>Deep House</h2>
          <button type="button" className="transport-btn apc-layout-toggle" aria-pressed={compact}
            onClick={() => setCompact(value => !value)}>Compact view</button>
        </header>
        {blocked && <p role="status">Available on the Deep House U3 rehearsal stage in the editor with physical output off.</p>}
        {suspended && <p role="status">Playback owns the desk. Blackout is available.</p>}
        <div className="apc-launch-bank">
          <div className="apc-pads">
            {APC_ROWS.map(row => <div className="apc-row" role="group" aria-label={row.name} key={row.name}>
              <h3>{row.name}</h3>
              <div>
                {row.pads.map(pad => {
                  const selected = apcPadSelected(pad.action, look, cueId);
                  return <button type="button" key={pad.name} aria-label={row.name + ' ' + pad.name}
                    aria-pressed={selected} disabled={!available(pad.action)} onClick={() => send(pad.action)}
                    style={{ '--pad-primary': pad.hex, '--pad-accent': pad.accent ?? pad.hex } as CSSProperties}>
                    <span className="apc-color-strip" aria-hidden="true" />
                    <span>{pad.name}</span>
                    {selected && <span className="apc-selected" aria-hidden="true">✓</span>}
                  </button>;
                })}
              </div>
            </div>)}
          </div>
          <div className="apc-scenes" role="group" aria-label="Scene buttons">
            {APC_SCENES.map(scene => <button type="button" key={scene.name} aria-pressed={apcPadSelected(scene.action, look, cueId)}
              disabled={!available(scene.action)} onClick={() => send(scene.action)} className="transport-btn">
              {scene.name}
            </button>)}
          </div>
          <button type="button" className="transport-btn apc-stop" aria-label="Latch blackout"
            disabled={blocked} onClick={() => send({ kind: 'blackout' })}>
            <span className="apc-stop-hardware" aria-hidden="true">Stop All Clips</span>
            <span>Latch blackout</span>
          </button>
        </div>
        <div className="apc-stops" role="group" aria-label="Channel stops">
          <h3>Channel stops</h3>
          {APC_FADERS.slice(0, 8).map(([fader]) => {
            const stop = APC_STOPS.find(([name]) => name === fader);
            // Lift, movement speed and beam width have nothing to stop; the column stays empty, and dark on the controller.
            if (!stop) return <span key={fader} aria-hidden="true" />;
            const action = { kind: 'stop', fader } as const;
            return <button type="button" key={fader} className="transport-btn" aria-pressed={stopped(fader)}
              disabled={!available(action)} onClick={() => send(action)}>{stop[1]}</button>;
          })}
        </div>
        <div className="apc-faders" role="group" aria-label="Performance faders">
          {APC_FADERS.map(([fader, label]) => {
            const value = apcFaderValue(look, fader, rig);
            const allowed = available({ kind: 'fader', fader, value });
            return <label key={fader}>
              <span>{label}</span>
              <input type="range" min="0" max="1" step="0.01" value={value} aria-label={label}
                disabled={!allowed} onChange={event => send({ kind: 'fader', fader, value: Number(event.target.value) })} />
              <span>{allowed ? Math.round(value * 100) + '%' : 'Unavailable'}</span>
            </label>;
          })}
        </div>
        {spotlight}
        <details className="apc-midi">
          <summary>MIDI controller connection</summary>
          <p role="status">{midi.status}</p>
          <p>Built for the Akai APC40 mkII, which also gets pad lights. Any other MIDI controller can be tried: it connects
            without lights and uses the APC40 mkII’s note and fader numbers.</p>
          {!midi.ports ? <button type="button" className="transport-btn" disabled={blocked || midi.requesting} onClick={() => void midi.enable()}>
            {midi.requesting ? 'Requesting MIDI…' : 'Enable MIDI access'}
          </button> : <div>
            <label>MIDI input<select aria-label="Controller MIDI input" value={input} onChange={event => {
              const id = event.target.value;
              if (midi.connected) midi.disconnect();
              setInput(id);
              // A controller's own output usually carries the same name. Offer it, and leave the choice open.
              const name = midi.ports?.inputs.find(port => port.id === id)?.name;
              const twins = name ? midi.ports?.outputs.filter(port => port.name === name) ?? [] : [];
              if (twins.length === 1) setOutput(twins[0].id);
            }}>
              <option value="">Select input</option>
              {midi.ports.inputs.map(port => <option key={port.id} value={port.id}>{port.name}</option>)}
            </select></label>
            <label>MIDI output<select aria-label="Controller MIDI output" value={output} onChange={event => {
              if (midi.connected) midi.disconnect();
              setOutput(event.target.value);
            }}>
              <option value="">No output (no pad lights)</option>
              {midi.ports.outputs.map(port => <option key={port.id} value={port.id}>{port.name}</option>)}
            </select></label>
            {midi.connected ? <button type="button" className="transport-btn" onClick={midi.disconnect}>Disconnect controller</button>
              : <button type="button" className="transport-btn" disabled={blocked || !input} onClick={() => midi.connect(input, output)}>Connect controller</button>}
          </div>}
          {midi.lastMessage && <p className="apc-midi-monitor">Last message: <code>{midi.lastMessage}</code></p>}
        </details>
      </div>}
    </aside>
  );
}
