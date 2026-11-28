import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { downloadStageFile } from '../data/rigImport';
import {
  APC_FADERS, APC_ROWS, APC_SCENES, APC_STOPS, apcFaderValue, apcPadSelected,
  type ApcAction, type ApcFader, type ApcRig,
} from '../input/apc40Pack';
import {
  BLACKOUT_CONTROL_ID, MAX_PRESET_NAME, controlById, describeBinding, faderControlId, padControlId, sceneControlId,
  shortBinding, stopControlId, type ControlId,
} from '../input/controllerPresets';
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
  const [draftName, setDraftName] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const importPicker = useRef<HTMLInputElement>(null);
  const blocked = !available({ kind: 'blackout' });
  const suspended = !blocked && !available({ kind: 'fader', fader: 'masterDimmer', value: 0 });

  // Controller presets. While a preset is being mapped, a desk control is picked to be taught instead of played.
  const map = midi.presets;
  const mapping = map.mapping;
  const bound = (id: ControlId) => Object.hasOwn(map.active.bindings, id) ? map.active.bindings[id] : undefined;
  const press = (id: ControlId, action: ApcAction) => () => { if (mapping) map.pick(id); else send(action); };
  const off = (action: ApcAction) => !mapping && !available(action);
  const lit = (id: ControlId, state: boolean) => mapping ? map.target === id : state;
  const tag = (id: ControlId) => mapping ? <span className="apc-binding" aria-hidden="true">{shortBinding(bound(id))}</span> : null;
  const target = mapping && map.target ? controlById(map.target) : undefined;

  return (
    <aside className="apc-performance" data-compact={compact} data-mapping={mapping} aria-label="APC40 mkII Deep House performance">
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
        {mapping && <div className="apc-mapping" role="group" aria-label="Controller mapping">
          <p role="status">{target
            ? `${target.label}: ${describeBinding(bound(target.id))}. ${target.kind === 'fader'
              ? 'Move a fader or knob on your controller.' : 'Press a pad or button on your controller.'}`
            : 'Select a pad, button or fader below, then use the control you want for it on your controller.'}</p>
          <button type="button" className="transport-btn" disabled={!target || !bound(target.id)} onClick={map.clear}>Clear this control</button>
          <button type="button" className="transport-btn" onClick={() => map.setMapping(false)}>Done mapping</button>
        </div>}
        <div className="apc-launch-bank">
          <div className="apc-pads">
            {APC_ROWS.map((row, rowIndex) => <div className="apc-row" role="group" aria-label={row.name} key={row.name}>
              <h3>{row.name}</h3>
              <div>
                {row.pads.map((pad, column) => {
                  const id = padControlId(rowIndex * 8 + column);
                  const selected = apcPadSelected(pad.action, look, cueId);
                  return <button type="button" key={pad.name} aria-label={row.name + ' ' + pad.name}
                    aria-pressed={lit(id, selected)} disabled={off(pad.action)} onClick={press(id, pad.action)}
                    style={{ '--pad-primary': pad.hex, '--pad-accent': pad.accent ?? pad.hex } as CSSProperties}>
                    <span className="apc-color-strip" aria-hidden="true" />
                    <span>{pad.name}</span>
                    {mapping ? tag(id) : selected && <span className="apc-selected" aria-hidden="true">✓</span>}
                  </button>;
                })}
              </div>
            </div>)}
          </div>
          <div className="apc-scenes" role="group" aria-label="Scene buttons">
            {APC_SCENES.map((scene, index) => {
              const id = sceneControlId(index);
              return <button type="button" key={scene.name} aria-pressed={lit(id, apcPadSelected(scene.action, look, cueId))}
                disabled={off(scene.action)} onClick={press(id, scene.action)} className="transport-btn">
                {scene.name}{tag(id)}
              </button>;
            })}
          </div>
          {/* As on the controller: the Clip Stop row runs under the pads and ends at Stop All Clips. */}
          <div className="apc-stops" role="group" aria-label="Channel stops">
            <h3>Channel stops</h3>
            {APC_FADERS.slice(0, 8).map(([fader]) => {
              const stop = APC_STOPS.find(([name]) => name === fader);
              // Lift, movement speed and beam width have nothing to stop; the column stays empty, and dark on the controller.
              if (!stop) return <span key={fader} aria-hidden="true" />;
              const id = stopControlId(fader);
              const action = { kind: 'stop', fader } as const;
              return <button type="button" key={fader} className="transport-btn" aria-pressed={lit(id, stopped(fader))}
                disabled={off(action)} onClick={press(id, action)}>{stop[1]}{tag(id)}</button>;
            })}
          </div>
          <button type="button" className="transport-btn apc-stop" aria-label="Latch blackout"
            aria-pressed={mapping ? map.target === BLACKOUT_CONTROL_ID : undefined}
            disabled={!mapping && blocked} onClick={press(BLACKOUT_CONTROL_ID, { kind: 'blackout' })}>
            <span className="apc-stop-hardware" aria-hidden="true">Stop All Clips</span>
            <span>Latch blackout</span>
            {tag(BLACKOUT_CONTROL_ID)}
          </button>
        </div>
        <div className="apc-faders" role="group" aria-label="Performance faders">
          {APC_FADERS.map(([fader, label]) => {
            const id = faderControlId(fader);
            const value = apcFaderValue(look, fader, rig);
            const allowed = available({ kind: 'fader', fader, value });
            return <label key={fader}>
              <span>{label}</span>
              <input type="range" min="0" max="1" step="0.01" value={value} aria-label={label}
                disabled={!allowed} onChange={event => send({ kind: 'fader', fader, value: Number(event.target.value) })} />
              {mapping && <button type="button" className="transport-btn apc-map-pick" aria-label={'Map ' + label}
                aria-pressed={map.target === id} onClick={() => map.pick(id)}>{shortBinding(bound(id))}</button>}
              <span>{allowed ? Math.round(value * 100) + '%' : 'Unavailable'}</span>
            </label>;
          })}
        </div>
        {spotlight}
        <details className="apc-midi">
          <summary>MIDI controller connection</summary>
          <p role="status">{midi.status}</p>
          <p>Built for the Akai APC40 mkII, which also gets pad lights. Any other MIDI controller can be tried: it connects
            without lights. Make a controller preset below to teach the desk your own pads, buttons and faders.</p>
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
          <div className="apc-presets" role="group" aria-label="Controller presets">
            <label>Controller preset<select aria-label="Controller preset" value={map.active.id} disabled={blocked} onChange={event => {
              setDraftName(null);
              setConfirmDelete(false);
              map.select(event.target.value);
            }}>
              {map.list.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
            </select></label>
            {!map.builtIn && <label>Name<input type="text" aria-label="Controller preset name" maxLength={MAX_PRESET_NAME} disabled={blocked}
              value={draftName ?? map.active.name} onChange={event => setDraftName(event.target.value)}
              onBlur={() => { if (draftName !== null) map.rename(draftName); setDraftName(null); }}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>}
            <button type="button" className="transport-btn" disabled={blocked} onClick={map.duplicate}>Duplicate preset</button>
            <button type="button" className="transport-btn" disabled={blocked} onClick={map.createEmpty}>New empty preset</button>
            {!map.builtIn && <>
              <button type="button" className="transport-btn" aria-pressed={mapping} disabled={!map.canMap}
                onClick={() => map.setMapping(!mapping)}>Edit mapping</button>
              <button type="button" className="transport-btn" disabled={blocked} onBlur={() => setConfirmDelete(false)} onClick={() => {
                if (!confirmDelete) { setConfirmDelete(true); return; }
                setConfirmDelete(false);
                map.remove();
              }}>{confirmDelete ? 'Confirm delete' : 'Delete preset'}</button>
            </>}
            <button type="button" className="transport-btn" onClick={() => downloadStageFile(map.active.name, 'stageforge-controller.json',
              new Blob([map.exportText()], { type: 'application/json' }))}>Export preset</button>
            <button type="button" className="transport-btn" disabled={blocked} onClick={() => importPicker.current?.click()}>Import preset</button>
            <input type="file" hidden ref={importPicker} accept=".json,application/json" aria-label="Import controller preset" onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void map.importFile(file);
            }} />
            {!map.builtIn && !map.canMap && <p>Connect your controller to edit this preset’s mapping.</p>}
            {map.note && <p role="status">{map.note}</p>}
          </div>
        </details>
      </div>}
    </aside>
  );
}
