import React, { useMemo, useState } from 'react';
import { AlertTriangle, Cable, Link2, Plus, Trash2, Unlink } from 'lucide-react';
import type {
  CableBookDocument,
  CableConnector,
  CableDevice,
  CableEndpoint,
  CablePhase,
  CablePort,
  CablePortDirection,
  CableSignal,
} from '../types/cableBookTypes';
import type { RigConfig } from '../types/show';
import type { NativeStage } from '../data/showFile';
import {
  addCableDevice,
  addCableRun,
  CABLE_BOOK_SENTINEL,
  CABLE_CATEGORY_LABELS,
  CABLE_CONNECTOR_LABELS,
  CABLE_CONNECTOR_OPTIONS,
  CABLE_DEVICE_PRESETS,
  CABLE_DIRECTION_LABELS,
  CABLE_DIRECTION_OPTIONS,
  CABLE_PHASE_OPTIONS,
  CABLE_ROLE_LABELS,
  CABLE_SIGNAL_LABELS,
  CABLE_SIGNAL_OPTIONS,
  cableBookSizeError,
  ensureCableEndpointTarget,
  mintCableUuid,
  removeCableDevice,
  removeCableRun,
  resolveCableBook,
  updateCableDevice,
  updateCableRun,
  type CableDevicePresetId,
  type ResolvedCableEndpoint,
  type ResolvedCableTarget,
} from '../data/cableBook';
import './cableBookPanel.css';

export interface CableBookCommit {
  cableBook: CableBookDocument | undefined;
  rig?: RigConfig;
  stage?: NativeStage;
}

export interface CableBookPanelProps {
  rig: RigConfig;
  stage?: NativeStage;
  cableBook?: CableBookDocument;
  readOnly?: boolean;
  onCommit?: (commit: CableBookCommit) => void;
  onNotify?: (message: string) => void;
}

function formatPos(pos: { x: number; y: number; z: number } | null): string {
  if (!pos) return 'Unplaced';
  return `(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(2)}) m`;
}

function slugifyPortId(raw: string, existingIds: ReadonlySet<string>): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 56);
  const base = cleaned || 'port';
  if (!existingIds.has(base)) return base;
  let n = 2;
  while (existingIds.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

interface BlurTextInputProps {
  value: string;
  placeholder?: string;
  ariaLabel: string;
  disabled?: boolean;
  maxLength?: number;
  className?: string;
  onCommit: (next: string) => void;
}

/** Commit text edits on blur or Enter so D2 undo history never records per-keystroke edits. */
const BlurTextInput: React.FC<BlurTextInputProps> = ({
  value,
  placeholder,
  ariaLabel,
  disabled,
  maxLength = 80,
  className,
  onCommit,
}) => {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const shown = editing ? draft : value;

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed !== value) onCommit(trimmed);
  };

  return (
    <input
      type="text"
      aria-label={ariaLabel}
      value={shown}
      placeholder={placeholder}
      maxLength={maxLength}
      disabled={disabled}
      onFocus={() => {
        setDraft(value);
        setEditing(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(value);
          setEditing(false);
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};

interface BlurNumberInputProps {
  value: number | undefined;
  placeholder?: string;
  ariaLabel: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  onCommit: (next: number | undefined) => void;
}

const BlurNumberInput: React.FC<BlurNumberInputProps> = ({
  value,
  placeholder,
  ariaLabel,
  disabled,
  min,
  max,
  step = 0.1,
  className,
  onCommit,
}) => {
  const formatted = value === undefined ? '' : String(value);
  const [draft, setDraft] = useState(formatted);
  const [editing, setEditing] = useState(false);
  const shown = editing ? draft : formatted;

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed) {
      if (value !== undefined) onCommit(undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    const clamped =
      (min !== undefined && parsed < min) ? min : (max !== undefined && parsed > max) ? max : parsed;
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <input
      type="number"
      aria-label={ariaLabel}
      value={shown}
      placeholder={placeholder}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onFocus={() => {
        setDraft(formatted);
        setEditing(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          setDraft(formatted);
          setEditing(false);
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};

function EndpointSummary({
  side,
  resolved,
}: {
  side: 'From' | 'To';
  resolved: ResolvedCableEndpoint;
}) {
  if (resolved.status === 'open') {
    return (
      <div
        className="cb-endpoint cb-endpoint--open"
        data-cable-endpoint={side.toLowerCase()}
        data-cable-open="true"
      >
        <span className="cb-endpoint-side">{side}</span>
        <div className="cb-row">
          <Unlink size={12} aria-hidden="true" />
          <span>Open / unconnected</span>
        </div>
      </div>
    );
  }
  if (resolved.status === 'dangling-target' || resolved.status === 'dangling-port') {
    const isTarget = resolved.status === 'dangling-target';
    return (
      <div
        role="status"
        data-cable-endpoint={side.toLowerCase()}
        data-cable-dangling={isTarget ? 'target' : 'port'}
        className="cb-endpoint cb-endpoint--dangling"
      >
        <div className="cb-row cb-row--between">
          <span className="cb-endpoint-side">{side}</span>
          <span className="cb-badge cb-badge--warn font-mono-tech">
            <AlertTriangle size={11} aria-hidden="true" />
            {isTarget ? 'DANGLING ENDPOINT' : 'PORT MISSING'}
          </span>
        </div>
        <div>
          <strong>{resolved.endpoint.labelSnapshot ?? resolved.endpoint.target}</strong> ·{' '}
          <span className="font-mono-tech">{resolved.endpoint.portId}</span>
        </div>
        <div className="cb-subtle cb-warn-text">{resolved.message}</div>
      </div>
    );
  }
  return (
    <div
      data-cable-endpoint={side.toLowerCase()}
      data-cable-connected="true"
      className="cb-endpoint cb-endpoint--connected"
    >
      <div className="cb-row cb-row--between">
        <span className="cb-endpoint-side">{side}</span>
        <span className="font-mono-tech cb-muted">{formatPos(resolved.position)}</span>
      </div>
      <div><strong>{resolved.target.displayLabel}</strong></div>
      <div className="cb-subtle">
        {resolved.port.label} ({CABLE_CONNECTOR_LABELS[resolved.port.connector]} · {CABLE_DIRECTION_LABELS[resolved.port.direction]})
      </div>
    </div>
  );
}

export const CableBookPanel: React.FC<CableBookPanelProps> = ({
  rig,
  stage,
  cableBook,
  readOnly = false,
  onCommit,
  onNotify,
}) => {
  const [subView, setSubView] = useState<'runs' | 'devices' | 'targets'>('runs');
  const [presetId, setPresetId] = useState<CableDevicePresetId>('power_distro');
  const [newDeviceName, setNewDeviceName] = useState('');

  const [newRunSignal, setNewRunSignal] = useState<CableSignal>('dmx512');
  const [newRunLabel, setNewRunLabel] = useState('');
  const [fromTargetKey, setFromTargetKey] = useState('');
  const [fromPortId, setFromPortId] = useState('');
  const [toTargetKey, setToTargetKey] = useState('');
  const [toPortId, setToPortId] = useState('');

  const [addingPortForDevice, setAddingPortForDevice] = useState<string | null>(null);
  const [newPortLabel, setNewPortLabel] = useState('');
  const [newPortConnector, setNewPortConnector] = useState<CableConnector>('xlr5_f');
  const [newPortSignal, setNewPortSignal] = useState<CableSignal>('dmx512');
  const [newPortDirection, setNewPortDirection] = useState<CablePortDirection>('out');
  const [newPortPhase, setNewPortPhase] = useState<CablePhase | ''>('');
  const [newPortCircuits, setNewPortCircuits] = useState('');
  const [newPortMaxAmps, setNewPortMaxAmps] = useState('');

  const resolved = useMemo(() => resolveCableBook(rig, stage, cableBook), [rig, stage, cableBook]);

  const attachableTargets = useMemo(
    () => resolved.targets.filter((t) => t.ports.length > 0),
    [resolved.targets],
  );

  const selectedFromTarget = fromTargetKey ? resolved.targetByKey.get(fromTargetKey) : undefined;
  const selectedToTarget = toTargetKey ? resolved.targetByKey.get(toTargetKey) : undefined;

  const commitBook = (next: CableBookDocument | undefined, nextRig?: RigConfig, nextStage?: NativeStage): boolean => {
    if (readOnly || !onCommit) return false;
    const sizeErr = cableBookSizeError(next);
    if (sizeErr) {
      onNotify?.(sizeErr);
      return false;
    }
    onCommit({ cableBook: next, rig: nextRig, stage: nextStage });
    return true;
  };

  const handleAddDevice = () => {
    if (readOnly) return;
    const preset = CABLE_DEVICE_PRESETS.find((p) => p.id === presetId) ?? CABLE_DEVICE_PRESETS[0];
    const device = preset.create();
    const customName = newDeviceName.trim();
    if (customName) device.name = customName.slice(0, 80);
    const nextBook = addCableDevice(cableBook, device);
    if (!commitBook(nextBook)) return;
    setNewDeviceName('');
    setSubView('devices');
    onNotify?.(`Added cable device "${device.name}".`);
  };

  const handleDeleteDevice = (device: CableDevice) => {
    if (readOnly || !cableBook) return;
    const nextBook = removeCableDevice(cableBook, device.id);
    if (!commitBook(nextBook)) return;
    onNotify?.(`Removed "${device.name}". Any connected runs now show dangling endpoint warnings (close Gear to Undo).`);
  };

  const handleAddPortToDevice = (device: CableDevice) => {
    if (readOnly || !cableBook) return;
    const label = newPortLabel.trim();
    if (!label) return;
    const existingIds = new Set(device.ports.map((p) => p.id));
    const id = slugifyPortId(label, existingIds);
    const circuitsNum = newPortCircuits.trim() ? Math.round(Number(newPortCircuits)) : undefined;
    const maxAmpsNum = newPortMaxAmps.trim() ? Number(newPortMaxAmps) : undefined;
    const port: CablePort = {
      id,
      label: label.slice(0, 80),
      connector: newPortConnector,
      ...(newPortConnector === 'other' ? { connectorLabel: 'Custom' } : {}),
      signal: newPortSignal,
      direction: newPortDirection,
      ...(newPortPhase ? { phase: newPortPhase } : {}),
      ...(circuitsNum && Number.isInteger(circuitsNum) && circuitsNum >= 1 && circuitsNum <= 36 ? { circuits: circuitsNum } : {}),
      ...(maxAmpsNum && Number.isFinite(maxAmpsNum) && maxAmpsNum > 0 && maxAmpsNum <= 2000
        ? { electrical: { maxAmps: maxAmpsNum } }
        : {}),
    };
    const nextBook = updateCableDevice(cableBook, device.id, (d) => ({
      ...d,
      ports: [...d.ports, port],
    }));
    if (!commitBook(nextBook)) return;
    setAddingPortForDevice(null);
    setNewPortLabel('');
    setNewPortPhase('');
    setNewPortCircuits('');
    setNewPortMaxAmps('');
  };

  const handleRemovePortFromDevice = (device: CableDevice, portId: string) => {
    if (readOnly || !cableBook) return;
    const nextBook = updateCableDevice(cableBook, device.id, (d) => {
      const nextInternals = d.internals?.filter((l) => l.fromPortId !== portId && l.toPortId !== portId);
      return {
        ...d,
        ports: d.ports.filter((p) => p.id !== portId),
        ...(nextInternals && nextInternals.length ? { internals: nextInternals } : { internals: undefined }),
      };
    });
    commitBook(nextBook);
  };

  const handleSelectTarget = (side: 'from' | 'to', key: string) => {
    const target: ResolvedCableTarget | undefined = key ? resolved.targetByKey.get(key) : undefined;
    const defaultPort = target?.ports[0]?.id ?? '';
    if (side === 'from') {
      setFromTargetKey(key);
      setFromPortId(defaultPort);
      if (target?.ports[0]) setNewRunSignal(target.ports[0].signal);
    } else {
      setToTargetKey(key);
      setToPortId(defaultPort);
    }
  };

  const handleAddRun = () => {
    if (readOnly) return;
    let nextRig = rig;
    let nextStage = stage;
    let fromEndpoint: CableEndpoint | undefined;
    let toEndpoint: CableEndpoint | undefined;

    try {
      if (selectedFromTarget) {
        const chosenPort = fromPortId || selectedFromTarget.ports[0]?.id;
        if (!chosenPort) return;
        const ensured = ensureCableEndpointTarget(nextRig, nextStage, selectedFromTarget);
        nextRig = ensured.rig;
        nextStage = ensured.stage;
        fromEndpoint = {
          target: ensured.target,
          portId: chosenPort,
          labelSnapshot: ensured.labelSnapshot,
        };
      }
      if (selectedToTarget) {
        const chosenPort = toPortId || selectedToTarget.ports[0]?.id;
        if (!chosenPort) return;
        const ensured = ensureCableEndpointTarget(nextRig, nextStage, selectedToTarget);
        nextRig = ensured.rig;
        nextStage = ensured.stage;
        toEndpoint = {
          target: ensured.target,
          portId: chosenPort,
          labelSnapshot: ensured.labelSnapshot,
        };
      }
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : 'Could not attach cable endpoint.');
      return;
    }

    const label = newRunLabel.trim();
    const runId = mintCableUuid();
    const nextBook = addCableRun(cableBook, {
      id: runId,
      ...(label ? { label: label.slice(0, 120) } : {}),
      signal: newRunSignal,
      ...(fromEndpoint ? { from: fromEndpoint } : {}),
      ...(toEndpoint ? { to: toEndpoint } : {}),
    });
    if (!commitBook(nextBook, nextRig !== rig ? nextRig : undefined, nextStage !== stage ? nextStage : undefined)) {
      return;
    }
    setNewRunLabel('');
    setFromTargetKey('');
    setFromPortId('');
    setToTargetKey('');
    setToPortId('');
    setSubView('runs');
    onNotify?.(`Added cable run${label ? ` "${label}"` : ''}.`);
  };

  return (
    <div className="cb-root" data-cable-book-sentinel={CABLE_BOOK_SENTINEL}>
      <div className="cb-bar">
        <div className="cb-row">
          <span className="cb-row">
            <Cable size={14} aria-hidden="true" />
            <strong>Cable Book</strong>
          </span>
          <span className="cb-badge font-mono-tech">Devices: {resolved.summary.deviceCount}</span>
          <span className="cb-badge font-mono-tech">Runs: {resolved.summary.runCount}</span>
          {resolved.summary.danglingEndpointCount > 0 ? (
            <span
              role="status"
              data-cable-dangling-summary={resolved.summary.danglingEndpointCount}
              className="cb-badge cb-badge--warn font-mono-tech"
            >
              <AlertTriangle size={12} aria-hidden="true" />
              Dangling endpoints: {resolved.summary.danglingEndpointCount}
            </span>
          ) : (
            <span className="cb-badge cb-badge--ok font-mono-tech">0 dangling</span>
          )}
        </div>
        <div className="cb-row cb-muted">
          {readOnly ? (
            <span className="cb-badge cb-badge--info">Read-only (Pitch Viewer)</span>
          ) : (
            <span>Close Gear to undo (Ctrl+Z).</span>
          )}
        </div>
      </div>

      <div className="cb-notice">
        <span>
          Electrical load ratings entered on infrastructure devices are advisory only and never added to Rigging &amp; power totals.
        </span>
        {resolved.hasUnauthoredStockHangs && (
          <span className="cb-warn-text">
            Stock speaker hangs need durable IDs — convert them to authored hangs in Stage Designer to attach cables.
          </span>
        )}
      </div>

      <div className="cb-subnav">
        <button
          type="button"
          onClick={() => setSubView('runs')}
          className={`cb-subtab${subView === 'runs' ? ' cb-subtab--active' : ''}`}
        >
          Cable runs ({resolved.summary.runCount})
        </button>
        <button
          type="button"
          onClick={() => setSubView('devices')}
          className={`cb-subtab${subView === 'devices' ? ' cb-subtab--active' : ''}`}
        >
          Infrastructure &amp; adapters ({resolved.summary.deviceCount})
        </button>
        <button
          type="button"
          onClick={() => setSubView('targets')}
          className={`cb-subtab${subView === 'targets' ? ' cb-subtab--active' : ''}`}
        >
          Stage &amp; rig targets ({resolved.targets.length - resolved.summary.deviceCount})
        </button>
      </div>

      <div className="cb-body">
        {subView === 'runs' && (
          <>
            {!readOnly && (
              <section aria-label="Add cable run" className="cb-card">
                <div className="cb-row">
                  <Link2 size={14} aria-hidden="true" />
                  <strong>New cable run</strong>
                </div>
                <div className="cb-grid-4">
                  <label className="cb-field">
                    <span>Signal</span>
                    <select
                      aria-label="New run signal"
                      value={newRunSignal}
                      onChange={(e) => setNewRunSignal(e.target.value as CableSignal)}
                      className="cb-input"
                    >
                      {CABLE_SIGNAL_OPTIONS.map((sig) => (
                        <option key={sig} value={sig}>{CABLE_SIGNAL_LABELS[sig]}</option>
                      ))}
                    </select>
                  </label>
                  <label className="cb-field">
                    <span>Run label (optional)</span>
                    <input
                      type="text"
                      aria-label="New run label"
                      value={newRunLabel}
                      onChange={(e) => setNewRunLabel(e.target.value)}
                      placeholder="e.g. DMX-101 or PWR-FOH"
                      maxLength={120}
                      className="cb-input"
                    />
                  </label>
                  <label className="cb-field">
                    <span>From target</span>
                    <select
                      aria-label="From target"
                      value={fromTargetKey}
                      onChange={(e) => handleSelectTarget('from', e.target.value)}
                      className="cb-input"
                    >
                      <option value="">(Open / unconnected)</option>
                      {attachableTargets.map((t) => (
                        <option key={t.target} value={t.target}>
                          {t.displayLabel} ({t.source})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="cb-field">
                    <span>From port</span>
                    <select
                      aria-label="From port"
                      value={fromPortId}
                      disabled={!selectedFromTarget}
                      onChange={(e) => setFromPortId(e.target.value)}
                      className="cb-input"
                    >
                      {!selectedFromTarget && <option value="">—</option>}
                      {selectedFromTarget?.ports.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} ({CABLE_CONNECTOR_LABELS[p.connector]} · {CABLE_DIRECTION_LABELS[p.direction]})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="cb-field">
                    <span>To target</span>
                    <select
                      aria-label="To target"
                      value={toTargetKey}
                      onChange={(e) => handleSelectTarget('to', e.target.value)}
                      className="cb-input"
                    >
                      <option value="">(Open / unconnected)</option>
                      {attachableTargets.map((t) => (
                        <option key={t.target} value={t.target}>
                          {t.displayLabel} ({t.source})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="cb-field">
                    <span>To port</span>
                    <select
                      aria-label="To port"
                      value={toPortId}
                      disabled={!selectedToTarget}
                      onChange={(e) => setToPortId(e.target.value)}
                      className="cb-input"
                    >
                      {!selectedToTarget && <option value="">—</option>}
                      {selectedToTarget?.ports.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} ({CABLE_CONNECTOR_LABELS[p.connector]} · {CABLE_DIRECTION_LABELS[p.direction]})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="cb-field cb-row--end">
                    <button type="button" onClick={handleAddRun} className="cb-btn-primary">
                      <Plus size={14} aria-hidden="true" />
                      Add cable run
                    </button>
                  </div>
                </div>
              </section>
            )}

            {resolved.runs.length === 0 ? (
              <div className="cb-empty">
                No cable runs authored yet. Add an infrastructure device or connect any fixture, LED wall, or adapter above.
              </div>
            ) : (
              <div className="cb-body" style={{ padding: 0 }} data-cable-runs-list>
                {resolved.runs.map(({ run, from, to, hasDangling }) => (
                  <article
                    key={run.id}
                    data-cable-run-id={run.id}
                    className={`cb-card${hasDangling ? ' cb-card--dangling' : ''}`}
                  >
                    <div className="cb-row cb-row--between">
                      <div className="cb-row">
                        <BlurTextInput
                          ariaLabel={`Cable run label ${run.id.slice(0, 8)}`}
                          value={run.label ?? ''}
                          placeholder={`Run #${run.id.slice(0, 6)}`}
                          disabled={readOnly}
                          maxLength={120}
                          onCommit={(next) => {
                            if (!cableBook) return;
                            commitBook(
                              updateCableRun(cableBook, run.id, (r) => ({
                                ...r,
                                label: next || undefined,
                              })),
                            );
                          }}
                          className="cb-input cb-input--name"
                        />
                        <span className="cb-badge cb-badge--signal font-mono-tech">
                          {CABLE_SIGNAL_LABELS[run.signal]}
                        </span>
                        <span className="cb-subtle font-mono-tech">#{run.id.slice(0, 8)}</span>
                      </div>
                      {!readOnly && (
                        <button
                          type="button"
                          aria-label={`Delete cable run ${run.label ?? run.id.slice(0, 8)}`}
                          onClick={() => {
                            if (!cableBook) return;
                            commitBook(removeCableRun(cableBook, run.id));
                          }}
                          className="cb-btn-danger"
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          Delete
                        </button>
                      )}
                    </div>
                    <div className="cb-grid-2">
                      <EndpointSummary side="From" resolved={from} />
                      <EndpointSummary side="To" resolved={to} />
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}

        {subView === 'devices' && (
          <>
            {!readOnly && (
              <section aria-label="Add infrastructure device" className="cb-card">
                <div className="cb-row cb-row--end">
                  <label className="cb-field">
                    <span>Device, adapter, or fanout preset</span>
                    <select
                      aria-label="Device preset"
                      value={presetId}
                      onChange={(e) => setPresetId(e.target.value as CableDevicePresetId)}
                      className="cb-input"
                    >
                      {CABLE_DEVICE_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="cb-field">
                    <span>Device name (optional)</span>
                    <input
                      type="text"
                      aria-label="New device name"
                      value={newDeviceName}
                      onChange={(e) => setNewDeviceName(e.target.value)}
                      placeholder="Override default name"
                      maxLength={80}
                      className="cb-input"
                    />
                  </label>
                  <button type="button" onClick={handleAddDevice} className="cb-btn-primary">
                    <Plus size={14} aria-hidden="true" />
                    Add device
                  </button>
                </div>
              </section>
            )}

            {(cableBook?.devices.length ?? 0) === 0 ? (
              <div className="cb-empty">
                No manually placed infrastructure devices, adapters, or fanouts yet.
              </div>
            ) : (
              <div className="cb-body" style={{ padding: 0 }} data-cable-devices-list>
                {cableBook!.devices.map((device) => {
                  const targetKey = `device:${device.id}`;
                  const resolvedTarget = resolved.targetByKey.get(targetKey);
                  return (
                    <article key={device.id} data-cable-device-id={device.id} className="cb-card">
                      <div className="cb-row cb-row--between">
                        <div className="cb-row">
                          <BlurTextInput
                            ariaLabel={`Device name ${device.id.slice(0, 8)}`}
                            value={device.name}
                            disabled={readOnly}
                            maxLength={80}
                            onCommit={(next) => {
                              if (!next || !cableBook) return;
                              commitBook(updateCableDevice(cableBook, device.id, (d) => ({ ...d, name: next })));
                            }}
                            className="cb-input cb-input--name"
                          />
                          <span className="cb-badge">{CABLE_ROLE_LABELS[device.role]}</span>
                          <span className="cb-badge cb-muted">{CABLE_CATEGORY_LABELS[device.category]}</span>
                          <span className="cb-subtle font-mono-tech">#{device.id.slice(0, 8)}</span>
                          {resolvedTarget && resolvedTarget.displayLabel !== device.name && (
                            <span className="cb-badge cb-badge--info font-mono-tech">
                              Distinct as {resolvedTarget.displayLabel}
                            </span>
                          )}
                        </div>
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={`Delete device ${device.name}`}
                            onClick={() => handleDeleteDevice(device)}
                            className="cb-btn-danger"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            Delete device
                          </button>
                        )}
                      </div>

                      <div className="cb-grid-4">
                        {(['x', 'y', 'z'] as const).map((axis) => (
                          <label key={axis} className="cb-field">
                            <span>Pos {axis.toUpperCase()} (m)</span>
                            <BlurNumberInput
                              ariaLabel={`${device.name} position ${axis}`}
                              value={device.position?.[axis]}
                              placeholder="0"
                              min={axis === 'y' ? -1000 : -10000}
                              max={axis === 'y' ? 1000 : 10000}
                              disabled={readOnly}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(
                                  updateCableDevice(cableBook, device.id, (d) => {
                                    const base = d.position ?? { x: 0, y: 0, z: 0 };
                                    if (val === undefined) return { ...d, position: undefined };
                                    return { ...d, position: { ...base, [axis]: val } };
                                  }),
                                );
                              }}
                              className="cb-input"
                            />
                          </label>
                        ))}
                        <label className="cb-field">
                          <span>Load W (not in power report)</span>
                          <BlurNumberInput
                            ariaLabel={`${device.name} advisory load watts`}
                            value={device.electrical?.loadWatts}
                            placeholder="Unknown"
                            min={0}
                            max={1000000}
                            step={10}
                            disabled={readOnly}
                            onCommit={(val) => {
                              if (!cableBook) return;
                              commitBook(
                                updateCableDevice(cableBook, device.id, (d) => {
                                  const nextElec = { ...d.electrical, loadWatts: val };
                                  const hasAny = Object.values(nextElec).some((v) => v !== undefined);
                                  return { ...d, electrical: hasAny ? nextElec : undefined };
                                }),
                              );
                            }}
                            className="cb-input"
                          />
                        </label>
                      </div>

                      <div className="cb-row cb-row--between">
                        <strong>Ports ({device.ports.length})</strong>
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() =>
                              setAddingPortForDevice(addingPortForDevice === device.id ? null : device.id)
                            }
                            className="cb-btn-link"
                          >
                            {addingPortForDevice === device.id ? 'Cancel port' : '+ Add port'}
                          </button>
                        )}
                      </div>

                      {addingPortForDevice === device.id && !readOnly && (
                        <div className="cb-port-form">
                          <input
                            type="text"
                            aria-label="New port label"
                            placeholder="Port label"
                            value={newPortLabel}
                            onChange={(e) => setNewPortLabel(e.target.value)}
                            className="cb-input"
                          />
                          <select
                            aria-label="New port connector"
                            value={newPortConnector}
                            onChange={(e) => setNewPortConnector(e.target.value as CableConnector)}
                            className="cb-input"
                          >
                            {CABLE_CONNECTOR_OPTIONS.map((c) => (
                              <option key={c} value={c}>{CABLE_CONNECTOR_LABELS[c]}</option>
                            ))}
                          </select>
                          <select
                            aria-label="New port signal"
                            value={newPortSignal}
                            onChange={(e) => setNewPortSignal(e.target.value as CableSignal)}
                            className="cb-input"
                          >
                            {CABLE_SIGNAL_OPTIONS.map((s) => (
                              <option key={s} value={s}>{CABLE_SIGNAL_LABELS[s]}</option>
                            ))}
                          </select>
                          <select
                            aria-label="New port direction"
                            value={newPortDirection}
                            onChange={(e) => setNewPortDirection(e.target.value as CablePortDirection)}
                            className="cb-input"
                          >
                            {CABLE_DIRECTION_OPTIONS.map((d) => (
                              <option key={d} value={d}>{CABLE_DIRECTION_LABELS[d]}</option>
                            ))}
                          </select>
                          <select
                            aria-label="New port phase"
                            value={newPortPhase}
                            onChange={(e) => setNewPortPhase(e.target.value as CablePhase | '')}
                            className="cb-input"
                          >
                            <option value="">Phase (optional)</option>
                            {CABLE_PHASE_OPTIONS.map((ph) => (
                              <option key={ph} value={ph}>{ph}</option>
                            ))}
                          </select>
                          <input
                            type="number"
                            aria-label="New port circuits"
                            placeholder="Circuits (opt)"
                            min={1}
                            max={36}
                            value={newPortCircuits}
                            onChange={(e) => setNewPortCircuits(e.target.value)}
                            className="cb-input"
                          />
                          <input
                            type="number"
                            aria-label="New port max amps"
                            placeholder="Max A (opt)"
                            min={0.1}
                            max={2000}
                            step={1}
                            value={newPortMaxAmps}
                            onChange={(e) => setNewPortMaxAmps(e.target.value)}
                            className="cb-input"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddPortToDevice(device)}
                            className="cb-btn-primary"
                          >
                            Save port
                          </button>
                        </div>
                      )}

                      <div className="cb-row">
                        {device.ports.map((port) => (
                          <span key={port.id} className="cb-port-chip">
                            <strong>{port.label}</strong>
                            <span className="cb-muted">
                              {CABLE_CONNECTOR_LABELS[port.connector]} · {CABLE_SIGNAL_LABELS[port.signal]} · {CABLE_DIRECTION_LABELS[port.direction]}
                              {port.phase ? ` · ${port.phase}` : ''}
                              {port.circuits ? ` · ${port.circuits} ckts` : ''}
                              {port.electrical?.maxAmps ? ` · ${port.electrical.maxAmps}A` : ''}
                            </span>
                            {!readOnly && (
                              <button
                                type="button"
                                aria-label={`Remove port ${port.label}`}
                                onClick={() => handleRemovePortFromDevice(device, port.id)}
                                className="cb-btn-link cb-muted"
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                      </div>

                      {device.internals && device.internals.length > 0 && (
                        <div className="cb-muted">
                          <strong>Internal routing: </strong>
                          {device.internals.map((link, idx) => (
                            <span key={`${link.fromPortId}-${link.toPortId}-${idx}`} className="font-mono-tech">
                              {link.fromPortId}
                              {link.fromCircuit ? `[c${link.fromCircuit}]` : ''}
                              {' → '}
                              {link.toPortId}
                              {link.toCircuit ? `[c${link.toCircuit}]` : ''}
                              {link.phase ? ` (${link.phase})` : ''}{' '}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {subView === 'targets' && (
          <div className="cb-table-wrap">
            <table className="cb-table">
              <thead>
                <tr>
                  <th>Target</th>
                  <th>Kind</th>
                  <th>Coordinates</th>
                  <th>Per-unit load</th>
                  <th>Default ports</th>
                </tr>
              </thead>
              <tbody>
                {resolved.targets
                  .filter((t) => t.source !== 'device')
                  .map((target) => (
                    <tr key={target.target}>
                      <td>
                        <div><strong>{target.displayLabel}</strong></div>
                        {target.sublabel && <div className="cb-subtle">{target.sublabel}</div>}
                      </td>
                      <td className="cb-muted cb-cap">{target.source}</td>
                      <td className="font-mono-tech cb-muted">{formatPos(target.position)}</td>
                      <td className="font-mono-tech cb-muted">
                        {target.watts !== null ? `${target.watts} W` : 'Unknown'}
                      </td>
                      <td className="cb-subtle">
                        {target.ports.length ? target.ports.map((p) => p.id).join(', ') : '—'}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default CableBookPanel;
