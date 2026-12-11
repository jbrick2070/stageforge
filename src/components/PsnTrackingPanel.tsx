import { useEffect, useState } from 'react';
import type { LayoutProp } from '../data/studioGeometry';
import { useLive } from '../state/liveTelemetry';
import { PSN_AXIS_PRESETS, type PsnCalibration } from '../tracking/psnPreview';
import type { PsnInputApi } from '../tracking/usePsnInput';

type BoundScenicProp = LayoutProp & { id: string };
type Vector = PsnCalibration['originOffsetM'];
export interface PsnPropTransforms {
  visualPosition: Vector | null;
  visualRotation: Vector | null;
  authoredPosition: Vector | null;
  authoredRotation: Vector | null;
}

const AXES = ['x', 'y', 'z'] as const;
const ROTATION_AXES = ['rx', 'ry', 'rz'] as const;
const CHANNELS = ['x', '-x', 'y', '-y', 'z', '-z'] as const;
const STATUSES = { off: 'Off', listening: 'Listening', tracking: 'Tracking', 'tracking-lost': 'Tracking lost' };
const control = 'max-w-full rounded border border-white/20 bg-zinc-900 px-1.5 py-1 text-zinc-100';
const row = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2';
const fieldset = 'space-y-2 rounded border border-white/10 p-2';

function NumberField({ label, value, onChange, min, max, step = 'any', direction = false }: {
  label: string;
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number | 'any';
  direction?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className={direction ? 'flex min-w-0 flex-col gap-1' : row}>
    <span>{label}</span>
    <input aria-label={label} className={`${control} w-full`} type="number" min={min} max={max} step={step} value={draft ?? value}
      onChange={event => {
        setDraft(event.target.value);
        if (event.target.validity.valid && Number.isFinite(event.target.valueAsNumber)) {
          onChange(event.target.valueAsNumber);
        }
      }} onBlur={() => setDraft(null)} />
  </label>;
}

function formatVector(value: Vector | null | undefined, suffix: string) {
  if (!value) return '—';
  return AXES.map(axis => `${axis.toUpperCase()} ${value[axis].toFixed(3)}${suffix}`).join(' · ');
}

export function PsnTrackingPanel({ input, props, readTransforms }: {
  input: PsnInputApi;
  props: readonly BoundScenicProp[];
  readTransforms(propId: string | null): PsnPropTransforms | undefined;
}) {
  const snapshot = useLive(input.store);
  const { phase, diagnostics, calibration } = snapshot;
  const [address, setAddress] = useState(snapshot.config?.address ?? '127.0.0.1');
  const [port, setPort] = useState(String(snapshot.config?.port ?? 56565));
  const [multicast, setMulticast] = useState(snapshot.config?.multicast ?? false);
  const [interfaces, setInterfaces] = useState<{ name: string; address: string }[]>([]);
  const [interfaceError, setInterfaceError] = useState<string | null>(null);
  const [marker, setMarker] = useState<Vector>({ x: 0, y: 0, z: 0 });
  const [customMap, setCustomMap] = useState(false);
  const numericPort = Number(port);
  const portValid = port !== '' && Number.isInteger(numericPort) && numericPort >= 0 && numericPort <= 65535;
  const activePreset = Object.keys(PSN_AXIS_PRESETS).find(preset =>
    AXES.every(axis => PSN_AXIS_PRESETS[preset as keyof typeof PSN_AXIS_PRESETS][axis] === calibration.axisMap[axis]));
  const preset = customMap ? 'custom' : activePreset ?? 'custom';
  const transforms = readTransforms(diagnostics.propId);
  const update = (patch: Partial<PsnCalibration>) => input.setCalibration({ ...calibration, ...patch });

  useEffect(() => {
    let active = true;
    void window.stageforgeDesktop?.psnInput({ type: 'listInterfaces' }).then(next => {
      if (active) setInterfaces(next.filter(item => item.address !== '127.0.0.1'));
    }, error => {
      if (active) setInterfaceError(String(error?.message ?? error));
    });
    return () => { active = false; };
  }, []);

  return <section aria-label="PosiStageNet tracking preview" className="min-h-0 flex-1 space-y-2 overflow-auto bg-black/50 p-3 text-xs text-zinc-200">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold text-white">PosiStageNet (PSN)</h3>
      <button type="button" className="transport-btn"
        disabled={phase === 'stopping' || (phase === 'off' && !portValid)}
        onClick={() => phase === 'off' ? input.start({ address, port: numericPort, multicast }) : input.stop()}>
        {phase === 'off' ? 'Start listening' : 'Stop listening'}
      </button>
    </div>
    <p role="note" className="text-[10px] text-zinc-400">
      Preview only — tracked poses never enter saved shows, rigging loads, or physical DMX.
      Verified in CI with synthetic and loopback PSN v2.03 packets. Third-party vendor peer capture remains deferred.
    </p>
    <div className="flex items-center gap-2">
      <p role="status" data-testid="psn-tracking-status" className="rounded bg-cyan-400/10 px-2 py-1 font-semibold text-cyan-100">
        {phase === 'starting' ? 'Starting…' : phase === 'stopping' ? 'Stopping…' : STATUSES[diagnostics.status]}
      </p>
      {snapshot.port !== null && <p className="font-mono-tech text-zinc-300">UDP {address}:<span data-testid="psn-listen-port">{snapshot.port}</span></p>}
    </div>
    {(snapshot.error || interfaceError) && <p role="alert" className="text-amber-300">{snapshot.error ?? interfaceError}</p>}

    <fieldset disabled={phase !== 'off'} className={`${fieldset} disabled:opacity-70`}>
      <legend className="px-1 text-zinc-300">Receive settings</legend>
      <label className={row}>PSN interface
        <select aria-label="PSN interface" className={control} value={address} onChange={event => setAddress(event.target.value)}>
          <option value="127.0.0.1">Loopback (127.0.0.1)</option>
          {interfaces.map(item => <option key={item.address} value={item.address}>{item.name} ({item.address})</option>)}
        </select>
      </label>
      <label className={row}>PSN port
        <input aria-label="PSN port" className={control} type="number" min={0} max={65535} step={1} value={port}
          onChange={event => setPort(event.target.value)} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={multicast} onChange={event => setMulticast(event.target.checked)} />
        Join PSN multicast (236.10.10.10)
      </label>
    </fieldset>

    <fieldset className={fieldset}>
      <legend className="px-1 text-zinc-300">Scenic binding</legend>
      <label className={row}>Tracker
        <select aria-label="Tracker" className={control} value={diagnostics.trackerId ?? ''}
          onChange={event => input.selectTracker(event.target.value === '' ? null : Number(event.target.value))}>
          <option value="">Choose a discovered tracker</option>
          {diagnostics.trackerId !== null && !diagnostics.trackers.some(item => item.id === diagnostics.trackerId) &&
            <option value={diagnostics.trackerId}>Tracker {diagnostics.trackerId}</option>}
          {diagnostics.trackers.map(item => <option key={item.id} value={item.id}>
            {item.name ? `${item.name} (#${item.id})` : `Tracker ${item.id}`}
          </option>)}
        </select>
      </label>
      <label className={row}>Scenic prop
        <select aria-label="Scenic prop" className={control} value={diagnostics.propId ?? ''}
          onChange={event => input.selectProp(event.target.value || null)}>
          <option value="">Choose a scenic prop</option>
          {props.map((prop, index) => <option key={prop.id} value={prop.id}>
            Scenic {index + 1} · X {prop.x} m · Z {prop.z} m
          </option>)}
        </select>
      </label>
      {props.length === 0 && <p className="text-zinc-400">Add a scenic prop in Stage Plan to preview a tracker.</p>}
    </fieldset>

    <fieldset className={fieldset}>
      <legend className="px-1 text-zinc-300">Calibration</legend>
      <label className={row}>Units
        <select aria-label="Units" className={control} value={calibration.units}
          onChange={event => update({ units: event.target.value as PsnCalibration['units'] })}>
          {(['m', 'cm', 'mm', 'ft', 'in'] as const).map(unit => <option key={unit} value={unit}>{unit}</option>)}
        </select>
      </label>
      <label className={row}>Axis preset
        <select aria-label="Axis preset" className={control} value={preset} onChange={event => {
          const value = event.target.value;
          setCustomMap(value === 'custom');
          if (value !== 'custom') update({ axisMap: PSN_AXIS_PRESETS[value as keyof typeof PSN_AXIS_PRESETS] });
        }}>
          <option value="psn-yup">PSN Y-up (X, Y, Z)</option>
          <option value="psn-zup">PSN Z-up (X, Z, −Y)</option>
          <option value="custom">Custom axis map</option>
        </select>
      </label>
      {preset === 'custom' && <div className="grid grid-cols-3 gap-1.5">
        {AXES.map(axis => <label key={axis} className="flex min-w-0 flex-col gap-1">
          Stage {axis.toUpperCase()} source
          <select aria-label={`Stage ${axis.toUpperCase()} source`} className={control} value={calibration.axisMap[axis]} onChange={event => {
            const channel = event.target.value as typeof CHANNELS[number];
            const axisMap = { ...calibration.axisMap };
            const swap = AXES.find(key => key !== axis && axisMap[key].at(-1) === channel.at(-1));
            if (swap) axisMap[swap] = axisMap[axis];
            axisMap[axis] = channel;
            update({ axisMap });
          }}>
            {CHANNELS.map(channel => <option key={channel} value={channel}>{channel.toUpperCase()}</option>)}
          </select>
        </label>)}
      </div>}
      <div className="grid grid-cols-3 gap-1.5">
        {AXES.map(axis => <NumberField key={axis} label={`Origin ${axis.toUpperCase()} (m)`} direction
          value={calibration.originOffsetM[axis]} onChange={value => update({ originOffsetM: { ...calibration.originOffsetM, [axis]: value } })} />)}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {AXES.map(axis => <NumberField key={axis} label={`Marker ${axis.toUpperCase()} (m)`} direction
          value={marker[axis]} onChange={value => setMarker(current => ({ ...current, [axis]: value }))} />)}
      </div>
      <button type="button" className="transport-btn" disabled={diagnostics.status !== 'tracking'}
        onClick={() => input.calibrateToStageMarker(marker)}>Calibrate to stage marker</button>
      <label className={row}>Orientation mode
        <select aria-label="Orientation mode" className={control} value={calibration.orientationMode}
          onChange={event => update({ orientationMode: event.target.value as PsnCalibration['orientationMode'] })}>
          <option value="ignore">Keep authored rotation</option>
          <option value="euler-rad">Interpret as Euler radians</option>
          <option value="euler-deg">Interpret as Euler degrees</option>
        </select>
      </label>
      {calibration.orientationMode !== 'ignore' && <div className="grid grid-cols-3 gap-1.5">
        {ROTATION_AXES.map(axis => <NumberField key={axis} label={`Rotation ${axis[1].toUpperCase()} (°)`} direction
          value={calibration.orientationOffsetDeg[axis]}
          onChange={value => update({ orientationOffsetDeg: { ...calibration.orientationOffsetDeg, [axis]: value } })} />)}
      </div>}
      <label className={row}>Timebase
        <select aria-label="Timebase" className={control} value={calibration.timebaseMode}
          onChange={event => update({ timebaseMode: event.target.value as PsnCalibration['timebaseMode'] })}>
          <option value="packet-timestamp">Packet timestamp</option>
          <option value="local-receive">Local receive</option>
        </select>
      </label>
      <NumberField label="Stale timeout (ms)" value={calibration.staleTimeoutMs} min={200} max={10000} step={1}
        onChange={value => update({ staleTimeoutMs: value })} />
    </fieldset>

    {diagnostics.status === 'tracking-lost' && <p className="text-amber-300">{diagnostics.lastTimestampUs === null
      ? 'Waiting for the first valid tracker sample.'
      : 'Holding the last valid sample until tracking resumes or you stop listening.'}</p>}
    <dl className="space-y-1 font-mono-tech text-[10px] text-zinc-300">
      <div><dt className="inline text-zinc-400">Visual position </dt><dd className="inline">{formatVector(transforms?.visualPosition, ' m')}</dd></div>
      <div><dt className="inline text-zinc-400">Authored position </dt><dd className="inline">{formatVector(transforms?.authoredPosition, ' m')}</dd></div>
      <div><dt className="inline text-zinc-400">Visual rotation </dt><dd className="inline">{formatVector(transforms?.visualRotation, '°')}</dd></div>
      <div><dt className="inline text-zinc-400">Authored rotation </dt><dd className="inline">{formatVector(transforms?.authoredRotation, '°')}</dd></div>
    </dl>
    <p className="font-mono-tech text-[10px] text-zinc-300" data-testid="psn-packet-counters">
      Accepted {diagnostics.accepted} · Reordered {diagnostics.droppedReordered} · Expired {diagnostics.droppedExpired} ·
      Invalid {snapshot.droppedInvalid} · Capacity {snapshot.droppedCapacity}
    </p>
  </section>;
}
