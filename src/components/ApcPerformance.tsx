import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react';
import { Grid3x3 } from 'lucide-react';
import { stageDownloadFilename } from '../data/rigImport';
import {
  APC_BUTTON_GROUPS, APC_FADERS, APC_KNOBS, APC_ROWS, APC_SCENES, APC_STOPS, apcButtonLit, apcCue, apcFaderValue, apcPadSelected, apcTempoBpm,
  type ApcAction, type ApcButton, type ApcDeskState, type ApcDial, type ApcFader, type ApcRig,
} from '../input/apc40Pack';
import {
  BLACKOUT_CONTROL_ID, MAX_PRESET_NAME, TEMPO_FINE_CONTROL_ID, controlById, controlDestination, describeBinding, faderControlId, isLightsOnly, knobControlId,
  padControlId, sceneControlId, shortBinding, stopControlId, type ControlDestination, type ControlId,
} from '../input/controllerPresets';
import { isControllerOutput, isVideoPageControl } from '../input/resolumeMidi';
import type { useApc40 } from '../input/useApc40';
import type { ShowCue, ShowState } from '../types/show';

const KNOB_BANKS = [
  ['Knobs above the faders', APC_KNOBS.slice(0, 8)], ['Knobs on the right', APC_KNOBS.slice(8, 16)],
  ['Crossfader and tempo', APC_KNOBS.slice(16)],
] as const;
const LINK_TEXT = {
  off: 'No controller connected', connecting: 'Connecting…',
  apc: 'APC40 mkII connected', controller: 'Controller connected, no lights',
  'apc-lost': 'APC40 mkII disconnected', 'controller-lost': 'Controller disconnected',
} as const;
/** Safari on iPhone and iPad (and some other browsers) have no Web MIDI, so no controller can connect there. */
const midiSupported = () => typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
/** Buttons that are on or off, as opposed to ones that just do something when pressed. */
const hasState = (action: ApcAction) => action.kind !== 'command' || action.command === 'play' || action.command === 'autoLd';

/** A button that acts for as long as it is held, with the mouse, a finger or the keyboard. */
function HoldButton({ active, disabled, onDown, onUp, children }: {
  active: boolean; disabled: boolean; onDown: () => void; onUp: () => void; children: ReactNode;
}) {
  const held = useRef(false);
  const onUpRef = useRef(onUp);
  onUpRef.current = onUp;
  const release = useRef(() => {
    if (!held.current) return;
    held.current = false;
    onUpRef.current();
  }).current;
  useLayoutEffect(() => () => release(), [release]);
  useLayoutEffect(() => { if (disabled || !active) release(); }, [disabled, active, release]);
  const start = () => {
    if (held.current || disabled) return;
    held.current = true;
    onDown();
  };
  return <button type="button" className="transport-btn" aria-pressed={active} disabled={disabled}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      start();
    }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
    onKeyDown={event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) start();
    }}
    onKeyUp={event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      release();
    }}
    onBlur={release}>{children}</button>;
}

export function ApcPerformance({ open, phone, hideIdleLink, toggle, look, rig, cues, cueId, available, send, midi, stopped, desk, blackout, spotlight, showName, focusRequest }: {
  showName: string;
  open: boolean;
  phone: boolean;
  hideIdleLink?: boolean;
  toggle: () => void;
  look: ShowState;
  rig: ApcRig;
  cues: readonly ShowCue[];
  cueId: string | null;
  available: (action: ApcAction) => boolean;
  send: (action: ApcAction) => void;
  midi: ReturnType<typeof useApc40>;
  /** Whether a column's fader is currently held at zero by its stop button. */
  stopped: (fader: ApcFader) => boolean;
  /** Which heads the pads address, what is held and whether music is playing. */
  desk: ApcDeskState;
  /** Whether the operator blackout is on. */
  blackout: boolean;
  spotlight?: ReactNode;
  focusRequest?: number;
}) {
  const [dragging, setDragging] = useState<ApcDial | null>(null);
  useEffect(() => { if (!open) setDragging(null); }, [open]);
  const dragRange = (dial: ApcDial, allowed: boolean): InputHTMLAttributes<HTMLInputElement> => ({
    disabled: !allowed && dragging !== dial,
    onPointerDown: event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(dial);
    },
    onLostPointerCapture: () => setDragging(null),
    onPointerUp: () => setDragging(null),
    onPointerCancel: () => setDragging(null),
  });
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [compact, setCompact] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [draftName, setDraftName] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const importPicker = useRef<HTMLInputElement>(null);
  const blocked = !available({ kind: 'blackout' });
  const suspended = !blocked && !available({ kind: 'fader', fader: 'masterDimmer', value: 0 });
  // The connection panel shows the ports in use, including when the desk's own Connect picked them.
  const boundInput = midi.bound?.input, boundOutput = midi.bound?.output;
  useEffect(() => {
    if (boundInput === undefined || boundOutput === undefined) return;
    setInput(boundInput);
    setOutput(boundOutput);
  }, [boundInput, boundOutput]);

  // Controller presets. While a preset is being mapped, a desk control is picked to be taught instead of played.
  const map = midi.presets;
  const mapping = map.mapping;
  const bound = (id: ControlId) => Object.hasOwn(map.active.bindings, id) ? map.active.bindings[id] : undefined;
  const onVideoPage = (id: ControlId) => !mapping && midi.videoPage && isVideoPageControl(id);
  const press = (id: ControlId, action: ApcAction) => () => {
    if (mapping) map.pick(id);
    else if (onVideoPage(id)) midi.playVideoControl(id);
    else send(action);
  };
  const padName = (pad: (typeof APC_SCENES)[number]) => {
    if (!rig.showcase) return pad.name;
    if (pad.action.kind === 'cue') return apcCue(pad.action.id, rig, cues)?.name ?? 'Empty cue';
    if (pad.action.kind === 'wall' && pad.action.mode === 'tour_text') return 'Wall Signal Tower';
    return pad.name;
  };
  const off = (action: ApcAction, id?: ControlId) =>
    id && onVideoPage(id) ? blocked || !midi.resolumeReady : !mapping && !available(action);
  const lit = (id: ControlId, state: boolean) => mapping ? map.target === id : onVideoPage(id) ? false : state;
  const tag = (id: ControlId) => mapping ? <span className="apc-binding" aria-hidden="true">{shortBinding(bound(id))}</span> : null;
  const pick = (id: ControlId, label: string) => mapping && <button type="button" className="transport-btn apc-map-pick"
    aria-label={'Map ' + label} aria-pressed={map.target === id} onClick={() => map.pick(id)}>{shortBinding(bound(id))}</button>;
  const target = mapping && map.target ? controlById(map.target) : undefined;

  const extra = (button: ApcButton) => {
    const { id, label, action } = button;
    const on = apcButtonLit(action, look, desk);
    // A hold is played by holding. While mapping it is picked with a plain press, like everything else.
    if (action.kind === 'hold' && !mapping) {
      return <HoldButton key={id} active={on} disabled={off(action)} onDown={() => send(action)}
        onUp={() => send({ ...action, down: false })}>{label}</HoldButton>;
    }
    return <button type="button" key={id} className="transport-btn" disabled={off(action)} onClick={press(id, action)}
      aria-pressed={mapping ? map.target === id : hasState(action) ? on : undefined}>{label}{tag(id)}</button>;
  };

  // Whether a controller is playing the desk, and one press to get it back. With the panel closed it shows
  // only where a controller can connect, and phones hide it (in CSS) until one does: controllers are rare there.
  const needsSecureContext = globalThis.isSecureContext === false;
  const canConnect = !needsSecureContext && midiSupported();
  const unavailable = needsSecureContext ? 'MIDI requires HTTPS' : 'No MIDI in this browser';
  const lost = midi.link === 'apc-lost' || midi.link === 'controller-lost';
  const link = <div className="apc-link" data-link={midi.link}>
    <span role="status" aria-label="Controller connection">
      {midi.link === 'off' && !canConnect ? unavailable : LINK_TEXT[midi.link]}
    </span>
    {lost && <small>Select Connect now to bind again.</small>}
    {!open && midi.connected && <button type="button" className="transport-btn" onClick={midi.disconnect}>Disconnect</button>}
    {(midi.link === 'off' || lost) && canConnect && <button type="button" className="transport-btn" disabled={blocked || midi.requesting}
      onClick={() => void midi.quickConnect()}>Connect now</button>}
  </div>;

  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (open ? closeRef : toggleRef).current?.focus();
  }, [open]);

  useEffect(() => {
    if (open && focusRequest) {
      (phone ? closeRef : toggleRef).current?.focus();
    }
  }, [open, phone, focusRequest]);

  const togglePhoneDesk = () => {
    moveFocus.current = phone;
    toggle();
  };

  return (
    <aside className="apc-performance" data-compact={compact} data-mapping={mapping} aria-label={`APC40 mkII ${showName} performance`}>
      {(!phone || !open) && <div className="apc-bar">
        <button ref={toggleRef} type="button" className="transport-btn apc-toggle" onClick={togglePhoneDesk} aria-expanded={open}>
          {open ? 'Hide desk' : <><Grid3x3 size={14} aria-hidden="true" /><span className="apc-toggle-label">Show desk</span></>}
        </button>
        {!open && (canConnect || midi.link !== 'off') && !(hideIdleLink && midi.link === 'off') && link}
      </div>}
      {open && <div className="apc-desk">
        <header>
          <h2>{showName}</h2>
          {link}
          <button type="button" className="transport-btn apc-video-page" aria-pressed={midi.videoPage}
            disabled={blocked || mapping} onClick={midi.toggleVideoPage}>Video page</button>
          <button type="button" className="transport-btn apc-layout-toggle" aria-pressed={compact}
            onClick={() => setCompact(value => !value)}>Compact view</button>
          {phone && <button ref={closeRef} type="button" className="transport-btn apc-toggle apc-close"
            aria-label="Hide desk" title="Close APC40 desk" onClick={togglePhoneDesk}>Close</button>}
        </header>
        <div className="apc-desk-body">
          {blocked && <p role="status">The controller needs a valid patch in the editor and physical output off.</p>}
          {suspended && <p role="status">Playback owns the desk. Blackout is available.</p>}
          {midi.videoPage && <p role="status">Video page on{!midi.resolumeOutput
            ? ' · Select a Send to Resolume port to play video controls.'
            : !midi.resolumeReady && ' · Opening Resolume MIDI output…'}</p>}
          {mapping && <div className="apc-mapping" role="group" aria-label="Controller mapping">
            <p role="status">{target
              ? `${target.label}: ${describeBinding(bound(target.id))}. ${target.kind === 'fader'
                ? 'Move a fader or knob on your controller.' : 'Press a pad or button on your controller.'}`
              : 'Select a pad, button or fader below, then use the control you want for it on your controller.'}</p>
            {target && <label>Target<select aria-label="Control target" value={controlDestination(map.active, target.id)}
              disabled={isLightsOnly(target.id)} onChange={event => map.setDestination(target.id, event.target.value as ControlDestination)}>
              <option value="lights">Lights</option>
              <option value="resolume">Resolume</option>
              <option value="both">Both</option>
            </select></label>}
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
                    const selected = apcPadSelected(pad.action, look, cueId, desk.heads);
                    return <button type="button" key={pad.name} aria-label={row.name + ' ' + padName(pad)}
                      aria-pressed={lit(id, selected)} disabled={off(pad.action, id)} onClick={press(id, pad.action)}
                      style={{ '--pad-primary': pad.hex, '--pad-accent': pad.accent ?? pad.hex } as CSSProperties}>
                      <span className="apc-color-strip" aria-hidden="true" />
                      <span>{padName(pad)}</span>
                      {mapping ? tag(id) : !onVideoPage(id) && selected && <span className="apc-selected" aria-hidden="true">✓</span>}
                    </button>;
                  })}
                </div>
              </div>)}
            </div>
            <div className="apc-scenes" role="group" aria-label="Scene buttons">
              {APC_SCENES.map((scene, index) => {
                const id = sceneControlId(index);
                return <button type="button" key={scene.name} aria-pressed={lit(id, apcPadSelected(scene.action, look, cueId))}
                  disabled={off(scene.action, id)} onClick={press(id, scene.action)} className="transport-btn">
                  {padName(scene)}{tag(id)}
                </button>;
              })}
            </div>
            {/* As on the controller: the Clip Stop row runs under the pads and ends at Stop All Clips. */}
            <div className="apc-stops" role="group" aria-label="Channel stops">
              <h3>Channel stops</h3>
              {APC_STOPS.map(([fader, label]) => {
                const id = stopControlId(fader);
                const action = { kind: 'stop', fader } as const;
                return <button type="button" key={fader} className="transport-btn" aria-pressed={lit(id, stopped(fader))}
                  disabled={off(action)} onClick={press(id, action)}>{label}{tag(id)}</button>;
              })}
            </div>
            <button type="button" className="transport-btn apc-stop" aria-label="Blackout"
              aria-pressed={mapping ? map.target === BLACKOUT_CONTROL_ID : blackout}
              disabled={!mapping && blocked} onClick={press(BLACKOUT_CONTROL_ID, { kind: 'blackout' })}>
              <span className="apc-stop-hardware" aria-hidden="true">Stop All Clips</span>
              <span>{blackout && !mapping ? 'End blackout' : 'Blackout'}</span>
              {tag(BLACKOUT_CONTROL_ID)}
            </button>
          </div>
          <div className="apc-faders" role="group" aria-label="Performance faders">
            {APC_FADERS.map(([fader, label]) => {
              const id = faderControlId(fader);
              const video = onVideoPage(id);
              const value = video ? midi.videoLevels[id] ?? 0 : apcFaderValue(look, fader, rig);
              const allowed = video ? !blocked && midi.resolumeReady : available({ kind: 'fader', fader, value });
              return <label key={fader}>
                <span>{label}</span>
                <input type="range" min="0" max="1" step="0.01" value={value} aria-label={label}
                  {...dragRange(fader, allowed)}
                  onChange={event => {
                    const value = Number(event.target.value);
                    if (video) midi.playVideoControl(id, value);
                    else send({ kind: 'fader', fader, value });
                  }} />
                {pick(id, label)}
                <span>{allowed ? Math.round(value * 100) + '%' : 'Unavailable'}</span>
              </label>;
            })}
          </div>
          <details className="apc-more" open={moreOpen || mapping} onToggle={event => setMoreOpen(event.currentTarget.open)}>
            <summary>More controls</summary>
            {rig.showcase && (!look.laser.enabled || !look.led.enabled) &&
              <p>Raise the virtual laser or wall level before flashing or soloing that channel. All flash uses the channels that are on.</p>}
            <p>The rest of the controller: every button and knob, laid out the way the APC40 mkII is. Buttons marked
              “while held” act for as long as you hold them.</p>
            {APC_BUTTON_GROUPS.map(group => <div className="apc-extra" role="group" aria-label={group.name} key={group.name}>
              <h3>{group.name}<small>{group.hardware}</small></h3>
              <div>{group.buttons.map(extra)}</div>
            </div>)}
            {KNOB_BANKS.map(([name, knobs]) => <div className="apc-extra apc-knobs" role="group" aria-label={name} key={name}>
              <h3>{name}</h3>
              <div>
                {knobs.map(([knob, label]) => {
                  const value = apcFaderValue(look, knob, rig);
                  const allowed = available({ kind: 'fader', fader: knob, value });
                  return <label key={knob}>
                    <span>{label}</span>
                    <input type="range" min="0" max="1" step="0.01" value={value} aria-label={label}
                      {...dragRange(knob, allowed)} onChange={event => send({ kind: 'fader', fader: knob, value: Number(event.target.value) })} />
                    {pick(knobControlId(knob), label)}
                    <span>{!allowed ? 'Unavailable' : knob === 'tempo' ? apcTempoBpm(value) + ' BPM' : Math.round(value * 100) + '%'}</span>
                  </label>;
                })}
                {name === 'Crossfader and tempo' && pick(TEMPO_FINE_CONTROL_ID, 'Tempo fine')}
              </div>
            </div>)}
          </details>
          {spotlight}
          <details className="apc-midi">
            <summary>MIDI controller connection</summary>
            {!lost && <p role="status">{midi.status}</p>}
            <p>Built for the Akai APC40 mkII, which also gets pad lights. Any other MIDI controller can be tried: it connects
              without lights. Make a controller preset below to teach the desk your own pads, buttons and faders.</p>
            {needsSecureContext && <p>Web MIDI requires a secure connection. Open StageForge over HTTPS to connect a controller in a browser that supports Web MIDI.</p>}
            {!needsSecureContext && !canConnect && <p>This browser has no Web MIDI, so a controller cannot connect here. Safari on iPhone and iPad
              has none, but a browser app with Web MIDI support can connect a controller through a MIDI interface. Every
              control on this desk works by touch or mouse.</p>}
            {!midi.ports ? <button type="button" className="transport-btn" disabled={blocked || midi.requesting || !canConnect}
              onClick={() => void midi.enable()}>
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
              <label>Send to Resolume<select value={midi.resolumeOutput} disabled={blocked}
                onChange={event => midi.selectResolume(event.target.value)}>
                <option value="">No forwarding</option>
                {midi.ports.outputs.filter(port => !isControllerOutput(port,
                  midi.ports?.inputs.find(port => port.id === boundInput) ?? null,
                  midi.ports?.outputs.find(port => port.id === boundOutput) ?? null))
                  .map(port => <option key={port.id} value={port.id}>{port.name}</option>)}
              </select></label>
              {midi.connected ? <button type="button" className="transport-btn" onClick={midi.disconnect}>Disconnect controller</button>
                : <button type="button" className="transport-btn" disabled={blocked || !input} onClick={() => midi.connect(input, output)}>Connect controller</button>}
            </div>}
            {midi.resolumeNote && <p role="status">{midi.resolumeNote}</p>}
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
              <button type="button" className="transport-btn" onClick={() => {
                const blob = new Blob([map.exportText()], { type: 'application/json' });
                const filename = stageDownloadFilename(map.active.name, 'stageforge-controller.json');
                setExportNote(null);
                // Lazy chunk: desktop saves confirm completion, the browser anchor only confirms initiation.
                void import('../capture/captureSession').then((mod) => mod.saveCaptureBlob(blob, filename)).then((outcome) => {
                  setExportNote(outcome.status === 'saved' ? `Saved ${outcome.displayName}`
                    : outcome.status === 'canceled' ? 'Preset export canceled.'
                      : `Download started: ${filename}`);
                }, (err) => setExportNote(`Preset export failed: ${err instanceof Error ? err.message : String(err)}`));
              }}>Export preset</button>
              <button type="button" className="transport-btn" disabled={blocked} onClick={() => importPicker.current?.click()}>Import preset</button>
              <input type="file" hidden ref={importPicker} accept=".json,application/json" aria-label="Import controller preset" onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void map.importFile(file);
              }} />
              {!map.builtIn && !map.canMap && <p>Connect your controller to edit this preset’s mapping.</p>}
              {map.note && <p role="status">{map.note}</p>}
              {exportNote && <p role="status">{exportNote}</p>}
            </div>
          </details>
        </div>
      </div>}
    </aside>
  );
}
