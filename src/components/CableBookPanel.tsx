import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cable, Link2, Plus, Trash2, Unlink } from 'lucide-react';
import type {
  CableBookDocument,
  CableBookSettings,
  CableConnector,
  CableDevice,
  CableEndpoint,
  CableInstallation,
  CablePhase,
  CablePort,
  CablePortDirection,
  CableRuleProfile,
  CableSignal,
  CableStockTable,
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
  createEmptyCableBook,
  ensureCableEndpointTarget,
  mintCableUuid,
  normalizeCableBook,
  removeCableDevice,
  removeCableRun,
  sanitizeCableText,
  updateCableDevice,
  updateCableRun,
  type CableDevicePresetId,
  type ResolvedCableEndpoint,
  type ResolvedCableTarget,
} from '../data/cableBook';
import {
  BUILTIN_RULE_PROFILES,
  BUILTIN_STOCK_TABLES,
  CABLE_DIAGNOSTICS_SENTINEL,
  CABLE_INSTALLATION_LABELS,
  CABLE_INSTALLATION_OPTIONS,
  DEFAULT_SLACK_M,
  diagnoseCableBook,
  type CableDiagnostic,
  type RunLengthEstimate,
} from '../data/cableDiagnostics';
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
  legacyFixtureUuids?: Readonly<Record<string, string>>;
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
  const cancellingRef = useRef(false);
  const shown = editing ? draft : value;

  const commit = () => {
    setEditing(false);
    if (cancellingRef.current) {
      cancellingRef.current = false;
      setDraft(value);
      return;
    }
    const cleaned = sanitizeCableText(draft, maxLength);
    if (cleaned !== value) onCommit(cleaned);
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
        cancellingRef.current = false;
        setDraft(value);
        setEditing(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          cancellingRef.current = true;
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
  const cancellingRef = useRef(false);
  const shown = editing ? draft : formatted;

  const commit = () => {
    setEditing(false);
    if (cancellingRef.current) {
      cancellingRef.current = false;
      setDraft(formatted);
      return;
    }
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
        cancellingRef.current = false;
        setDraft(formatted);
        setEditing(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          cancellingRef.current = true;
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

function formatLengthBadge(length: RunLengthEstimate): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (length.stockStatus === 'rounded' && length.rentalPullLengthM !== null) {
    return { text: `Rental pull: ${length.rentalPullLengthM.toFixed(1)} m`, tone: 'ok' };
  }
  if (length.stockStatus === 'empty-stock-table') {
    return { text: 'Rental pull: N/A (empty stock table)', tone: 'warn' };
  }
  if (length.stockStatus === 'exceeds-longest-stock') {
    return { text: `Exceeds longest stock (max ${length.longestStockM} m)`, tone: 'warn' };
  }
  if (length.stockStatus === 'missing-stock-table') {
    return { text: 'Missing stock table', tone: 'warn' };
  }
  return { text: 'Unpositioned', tone: 'muted' };
}

function diagClassFor(severity: CableDiagnostic['severity']): string {
  return severity === 'error'
    ? 'cb-diag-item cb-diag-item--error'
    : severity === 'warn'
      ? 'cb-diag-item cb-diag-item--warn'
      : 'cb-diag-item cb-diag-item--info';
}

export const CableBookPanel: React.FC<CableBookPanelProps> = ({
  rig,
  stage,
  cableBook,
  legacyFixtureUuids,
  readOnly = false,
  onCommit,
  onNotify,
}) => {
  const [subView, setSubView] = useState<'runs' | 'devices' | 'rules' | 'targets'>('runs');
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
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

  // G2 Stock table & profile creation forms.
  const [newStockName, setNewStockName] = useState('');
  const [newStockLengths, setNewStockLengths] = useState('3, 5, 10, 15, 25, 30');
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileSignal, setNewProfileSignal] = useState<CableSignal>('power_ac_1p');
  const [newProfileMaxLen, setNewProfileMaxLen] = useState('50');
  const [newProfileDropWarn, setNewProfileDropWarn] = useState('3');
  const [newProfileDropFail, setNewProfileDropFail] = useState('5');

  const report = useMemo(() => diagnoseCableBook(rig, stage, cableBook), [rig, stage, cableBook]);
  const resolved = report.resolved;

  const allStockTables = useMemo(
    () => [...(cableBook?.stockTables ?? []), ...BUILTIN_STOCK_TABLES],
    [cableBook?.stockTables],
  );
  const allProfiles = useMemo(
    () => [...(cableBook?.profiles ?? []), ...BUILTIN_RULE_PROFILES],
    [cableBook?.profiles],
  );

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
    const customName = sanitizeCableText(newDeviceName, 80);
    if (customName) device.name = customName;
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
    const label = sanitizeCableText(newPortLabel, 80);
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
        const ensured = ensureCableEndpointTarget(nextRig, nextStage, selectedFromTarget, legacyFixtureUuids);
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
        const ensured = ensureCableEndpointTarget(nextRig, nextStage, selectedToTarget, legacyFixtureUuids);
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

    const label = sanitizeCableText(newRunLabel, 120);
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

  const updateSettings = (patch: Partial<CableBookSettings>) => {
    if (readOnly) return;
    const base = cableBook ?? createEmptyCableBook();
    const merged: CableBookSettings = { ...base.settings, ...patch };
    const clean = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined)) as CableBookSettings;
    const nextBook = normalizeCableBook({
      ...base,
      settings: Object.keys(clean).length ? clean : undefined,
    });
    commitBook(nextBook);
  };

  const handleAddStockTable = () => {
    if (readOnly) return;
    const name = sanitizeCableText(newStockName, 80);
    if (!name) return;
    const base = cableBook ?? createEmptyCableBook();
    const existingIds = new Set([...(base.stockTables ?? []), ...BUILTIN_STOCK_TABLES].map((t) => t.id));
    const id = slugifyPortId(name, existingIds);
    const trimmed = newStockLengths.trim();
    const lengthsM = trimmed
      ? trimmed
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0 && n <= 10000)
          .slice(0, 64)
      : [];
    const table: CableStockTable = { id, name: name.slice(0, 80), lengthsM };
    const nextBook = { ...base, stockTables: [...(base.stockTables ?? []), table] };
    if (!commitBook(nextBook)) return;
    setNewStockName('');
    onNotify?.(`Added stock table "${table.name}" (${lengthsM.length} lengths).`);
  };

  const handleAddRuleProfile = () => {
    if (readOnly) return;
    const name = sanitizeCableText(newProfileName, 80);
    if (!name) return;
    const base = cableBook ?? createEmptyCableBook();
    const existingIds = new Set([...(base.profiles ?? []), ...BUILTIN_RULE_PROFILES].map((p) => p.id));
    const id = slugifyPortId(name, existingIds);
    const maxLen = newProfileMaxLen.trim() ? Number(newProfileMaxLen) : undefined;
    const dropWarn = newProfileDropWarn.trim() ? Number(newProfileDropWarn) : undefined;
    const dropFail = newProfileDropFail.trim() ? Number(newProfileDropFail) : undefined;
    const safeWarn = dropWarn && Number.isFinite(dropWarn) && dropWarn > 0 && dropWarn <= 50 ? dropWarn : undefined;
    const safeFail =
      dropFail && Number.isFinite(dropFail) && dropFail > 0 && dropFail <= 50
        ? Math.max(safeWarn ?? 0, dropFail)
        : undefined;
    const profile: CableRuleProfile = {
      id,
      name: name.slice(0, 80),
      signal: newProfileSignal,
      ...(maxLen && Number.isFinite(maxLen) && maxLen > 0 && maxLen <= 10000 ? { maxRunLengthM: maxLen } : {}),
      ...(safeWarn !== undefined ? { maxVoltageDropWarnPct: safeWarn } : {}),
      ...(safeFail !== undefined ? { maxVoltageDropFailPct: safeFail } : {}),
    };
    const nextBook = { ...base, profiles: [...(base.profiles ?? []), profile] };
    if (!commitBook(nextBook)) return;
    setNewProfileName('');
    onNotify?.(`Added rule profile "${profile.name}".`);
  };

  return (
    <div
      className="cb-root"
      data-cable-book-sentinel={CABLE_BOOK_SENTINEL}
      data-cable-diagnostics-sentinel={CABLE_DIAGNOSTICS_SENTINEL}
    >
      <div className="cb-bar">
        <div className="cb-row">
          <span className="cb-row">
            <Cable size={14} aria-hidden="true" />
            <strong>Cable Book</strong>
          </span>
          <span className="cb-badge font-mono-tech">Devices: {resolved.summary.deviceCount}</span>
          <span className="cb-badge font-mono-tech">Runs: {resolved.summary.runCount}</span>
          {report.totals.positionedRunCount > 0 && (
            <span className="cb-badge font-mono-tech" data-cable-total-lengths>
              Geo: {report.totals.geometricLengthM.toFixed(1)} m · Pull: {report.totals.rentalPullLengthM.toFixed(1)} m
              {report.totals.positionedRunCount > report.totals.roundedRunCount
                ? ` (+${report.totals.positionedRunCount - report.totals.roundedRunCount} unrounded)`
                : ''}
            </span>
          )}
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
          {report.totals.errorCount > 0 && (
            <span className="cb-badge cb-badge--error font-mono-tech" data-cable-error-count={report.totals.errorCount}>
              {report.totals.errorCount} error{report.totals.errorCount === 1 ? '' : 's'}
            </span>
          )}
          {report.totals.warnCount > 0 && (
            <span className="cb-badge cb-badge--warn font-mono-tech" data-cable-warn-count={report.totals.warnCount}>
              {report.totals.warnCount} warn
            </span>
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
          onClick={() => setSubView('rules')}
          className={`cb-subtab${subView === 'rules' ? ' cb-subtab--active' : ''}`}
        >
          Rules &amp; diagnostics ({report.diagnostics.length})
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
                {report.runs.map(({ resolved: rRun, length, electrical, diagnostics }) => {
                  const { run, from, to, hasDangling } = rRun;
                  const pullBadge = formatLengthBadge(length);
                  const isExpanded = expandedRunId === run.id;
                  const totalDrops =
                    length.manualDropFromM + length.manualDropToM + length.autoDropFromM + length.autoDropToM;
                  const runDiags = diagnostics.filter(
                    (d) => d.code !== 'DANGLING_TARGET' && d.code !== 'DANGLING_PORT' && d.code !== 'OPEN_ENDPOINT',
                  );
                  return (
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
                      <div className="cb-row">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={`Route & specs for ${run.label ?? run.id.slice(0, 8)}`}
                          onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                          className="cb-btn-link"
                        >
                          {isExpanded ? 'Hide route & specs' : 'Route & specs'}
                        </button>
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
                    </div>
                    <div className="cb-grid-2">
                      <EndpointSummary side="From" resolved={from} />
                      <EndpointSummary side="To" resolved={to} />
                    </div>

                    {/* G2 Route length breakdown strip */}
                    <div className="cb-length-strip font-mono-tech" data-cable-run-length={run.id}>
                      {length.geometricLengthM !== null ? (
                        <>
                          <span>
                            Geometric: <strong>{length.geometricLengthM.toFixed(2)} m</strong>
                            {length.source === 'override'
                              ? length.slackM > 0
                                ? ' (override + slack)'
                                : ' (override)'
                              : totalDrops > 0
                                ? ` (poly ${length.polylineLengthM?.toFixed(2)} + drops ${totalDrops.toFixed(2)})`
                                : ''}
                          </span>
                          <span className="cb-muted">Slack: +{length.slackM.toFixed(2)} m</span>
                          <span>Required: {length.requiredLengthM?.toFixed(2)} m</span>
                        </>
                      ) : (
                        <span className="cb-muted">Geometric: —</span>
                      )}
                      <span
                        data-cable-stock-status={length.stockStatus}
                        className={`cb-badge${
                          pullBadge.tone === 'ok'
                            ? ' cb-badge--ok'
                            : pullBadge.tone === 'warn'
                              ? ' cb-badge--warn'
                              : ''
                        }`}
                      >
                        {pullBadge.text}
                      </span>
                      {electrical.isPowerSignal && electrical.estimatedAmps !== null && (
                        <span className="cb-muted">
                          {electrical.hasUnknownDownstreamLoad ? '≥ ' : ''}
                          {electrical.downstreamWatts} W · {electrical.hasUnknownDownstreamLoad ? '≥ ' : ''}
                          {electrical.estimatedAmps.toFixed(1)} A
                          {electrical.voltageDropPct !== null
                            ? ` · ΔV ${electrical.hasUnknownDownstreamLoad ? '≥ ' : ''}${electrical.voltageDropPct.toFixed(2)}%`
                            : ''}
                        </span>
                      )}
                    </div>

                    {/* G2 Advisory diagnostics on this run */}
                    {runDiags.length > 0 && (
                      <div className="cb-diag-list">
                        {runDiags.map((diag, idx) => (
                          <div
                            key={`${diag.code}-${idx}`}
                            data-cable-diag-code={diag.code}
                            className={diagClassFor(diag.severity)}
                          >
                            <strong className="font-mono-tech">{diag.code}</strong>
                            <span>{diag.message}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Expandable G2 Route, Waypoints, Stock, Profile & Installation editor */}
                    {isExpanded && (
                      <div className="cb-route-drawer">
                        <div className="cb-grid-4">
                          <label className="cb-field">
                            <span>Drop from (m, opt)</span>
                            <BlurNumberInput
                              ariaLabel={`Drop from ${run.id.slice(0, 8)}`}
                              value={run.dropFromM}
                              placeholder="Auto"
                              min={0}
                              max={500}
                              disabled={readOnly}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, dropFromM: val })));
                              }}
                              className="cb-input"
                            />
                          </label>
                          <label className="cb-field">
                            <span>Drop to (m, opt)</span>
                            <BlurNumberInput
                              ariaLabel={`Drop to ${run.id.slice(0, 8)}`}
                              value={run.dropToM}
                              placeholder="Auto"
                              min={0}
                              max={500}
                              disabled={readOnly}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, dropToM: val })));
                              }}
                              className="cb-input"
                            />
                          </label>
                          <label className="cb-field">
                            <span>Slack (m, once)</span>
                            <BlurNumberInput
                              ariaLabel={`Slack ${run.id.slice(0, 8)}`}
                              value={run.slackM}
                              placeholder={String(cableBook?.settings?.defaultSlackM ?? DEFAULT_SLACK_M)}
                              min={0}
                              max={500}
                              disabled={readOnly}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, slackM: val })));
                              }}
                              className="cb-input"
                            />
                          </label>
                          <label className="cb-field">
                            <span>Length override (m)</span>
                            <BlurNumberInput
                              ariaLabel={`Length override ${run.id.slice(0, 8)}`}
                              value={run.lengthOverrideM}
                              placeholder="Computed"
                              min={0}
                              max={10000}
                              disabled={readOnly}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, lengthOverrideM: val })));
                              }}
                              className="cb-input"
                            />
                          </label>
                          <label className="cb-field">
                            <span>Stock table</span>
                            <select
                              aria-label={`Stock table ${run.id.slice(0, 8)}`}
                              value={run.stockTableId ?? ''}
                              disabled={readOnly}
                              onChange={(e) => {
                                if (!cableBook) return;
                                const nextId = e.target.value || undefined;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, stockTableId: nextId })));
                              }}
                              className="cb-input"
                            >
                              <option value="">Default ({length.stockTableName ?? 'built-in'})</option>
                              {allStockTables.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name} ({t.lengthsM.length ? `${t.lengthsM.join(', ')} m` : 'empty'})
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="cb-field">
                            <span>Rule profile</span>
                            <select
                              aria-label={`Rule profile ${run.id.slice(0, 8)}`}
                              value={run.profileId ?? ''}
                              disabled={readOnly}
                              onChange={(e) => {
                                if (!cableBook) return;
                                const nextId = e.target.value || undefined;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, profileId: nextId })));
                              }}
                              className="cb-input"
                            >
                              <option value="">Auto by signal</option>
                              {allProfiles.map((p) => (
                                <option key={p.id} value={p.id}>{p.name}</option>
                              ))}
                            </select>
                          </label>
                          <label className="cb-field">
                            <span>Installation</span>
                            <select
                              aria-label={`Installation ${run.id.slice(0, 8)}`}
                              value={run.installation ?? ''}
                              disabled={readOnly}
                              onChange={(e) => {
                                if (!cableBook) return;
                                const next = (e.target.value || undefined) as CableInstallation | undefined;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, installation: next })));
                              }}
                              className="cb-input"
                            >
                              <option value="">Default ({CABLE_INSTALLATION_LABELS[electrical.installation]})</option>
                              {CABLE_INSTALLATION_OPTIONS.map((inst) => (
                                <option key={inst} value={inst}>{CABLE_INSTALLATION_LABELS[inst]}</option>
                              ))}
                            </select>
                          </label>
                          <label className="cb-field">
                            <span>Redundancy</span>
                            <select
                              aria-label={`Redundancy ${run.id.slice(0, 8)}`}
                              value={run.redundancy?.kind ?? ''}
                              disabled={readOnly}
                              onChange={(e) => {
                                if (!cableBook) return;
                                const kind = e.target.value as '' | 'ring' | 'backup';
                                commitBook(
                                  updateCableRun(cableBook, run.id, (r) => ({
                                    ...r,
                                    redundancy: kind ? { id: r.redundancy?.id ?? 'ring-1', kind } : undefined,
                                  })),
                                );
                              }}
                              className="cb-input"
                            >
                              <option value="">None</option>
                              <option value="ring">Network ring</option>
                              <option value="backup">Backup path</option>
                            </select>
                          </label>
                          {run.redundancy && (
                            <label className="cb-field">
                              <span>Redundancy group ID</span>
                              <BlurTextInput
                                ariaLabel={`Redundancy group ${run.id.slice(0, 8)}`}
                                value={run.redundancy.id}
                                disabled={readOnly}
                                maxLength={64}
                                onCommit={(val) => {
                                  if (!cableBook || !run.redundancy) return;
                                  const cleaned = slugifyPortId(val || 'ring-1', new Set());
                                  commitBook(
                                    updateCableRun(cableBook, run.id, (r) => ({
                                      ...r,
                                      redundancy: r.redundancy ? { ...r.redundancy, id: cleaned } : undefined,
                                    })),
                                  );
                                }}
                                className="cb-input"
                              />
                            </label>
                          )}
                          <label className="cb-field">
                            <span>Gauge (AWG, opt)</span>
                            <BlurNumberInput
                              ariaLabel={`Gauge AWG ${run.id.slice(0, 8)}`}
                              value={run.gaugeAwg}
                              placeholder="Unrated"
                              min={0.5}
                              max={40}
                              step={1}
                              disabled={readOnly}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, gaugeAwg: val })));
                              }}
                              className="cb-input"
                            />
                          </label>
                          <label className="cb-field">
                            <span>Max amps (A, opt)</span>
                            <BlurNumberInput
                              ariaLabel={`Max amps ${run.id.slice(0, 8)}`}
                              value={run.maxAmps}
                              placeholder="Unrated"
                              min={0.1}
                              max={2000}
                              step={1}
                              disabled={readOnly}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, maxAmps: val })));
                              }}
                              className="cb-input"
                            />
                          </label>
                          <label className="cb-field">
                            <span>Media description</span>
                            <BlurTextInput
                              ariaLabel={`Media ${run.id.slice(0, 8)}`}
                              value={run.media ?? ''}
                              placeholder="e.g. 12AWG SOOW / Cat6A"
                              disabled={readOnly}
                              maxLength={80}
                              onCommit={(val) => {
                                if (!cableBook) return;
                                commitBook(updateCableRun(cableBook, run.id, (r) => ({ ...r, media: val || undefined })));
                              }}
                              className="cb-input"
                            />
                          </label>
                        </div>

                        {/* Metric 3D Waypoints */}
                        <div className="cb-row cb-row--between">
                          <strong>Waypoints ({run.waypoints?.length ?? 0} / 64)</strong>
                          {!readOnly && (run.waypoints?.length ?? 0) < 64 && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!cableBook) return;
                                const p0 = from.status === 'connected' && from.position ? from.position : { x: 0, y: 0, z: 0 };
                                const last = run.waypoints?.at(-1) ?? p0;
                                commitBook(
                                  updateCableRun(cableBook, run.id, (r) => ({
                                    ...r,
                                    waypoints: [...(r.waypoints ?? []), { x: last.x, y: last.y, z: last.z }],
                                  })),
                                );
                              }}
                              className="cb-btn-link"
                            >
                              + Add waypoint
                            </button>
                          )}
                        </div>
                        {(run.waypoints?.length ?? 0) > 0 && (
                          <div className="cb-diag-list">
                            {run.waypoints!.map((wp, wpIdx) => (
                              <div key={wpIdx} className="cb-wp-row">
                                <span className="font-mono-tech cb-muted">WP{wpIdx + 1}</span>
                                {(['x', 'y', 'z'] as const).map((axis) => (
                                  <BlurNumberInput
                                    key={axis}
                                    ariaLabel={`Waypoint ${wpIdx + 1} ${axis}`}
                                    value={wp[axis]}
                                    min={axis === 'y' ? -1000 : -10000}
                                    max={axis === 'y' ? 1000 : 10000}
                                    disabled={readOnly}
                                    onCommit={(val) => {
                                      if (!cableBook || val === undefined) return;
                                      commitBook(
                                        updateCableRun(cableBook, run.id, (r) => ({
                                          ...r,
                                          waypoints: (r.waypoints ?? []).map((pt, i) =>
                                            i === wpIdx ? { ...pt, [axis]: val } : pt,
                                          ),
                                        })),
                                      );
                                    }}
                                    className="cb-input"
                                  />
                                ))}
                                {!readOnly && (
                                  <button
                                    type="button"
                                    aria-label={`Remove waypoint ${wpIdx + 1}`}
                                    onClick={() => {
                                      if (!cableBook) return;
                                      commitBook(
                                        updateCableRun(cableBook, run.id, (r) => {
                                          const nextWps = (r.waypoints ?? []).filter((_, i) => i !== wpIdx);
                                          return { ...r, waypoints: nextWps.length ? nextWps : undefined };
                                        }),
                                      );
                                    }}
                                    className="cb-btn-danger"
                                  >
                                    ×
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                  );
                })}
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

        {subView === 'rules' && (
          <>
            <section aria-label="Cable book route defaults" className="cb-card">
              <strong>Route &amp; stock defaults</strong>
              <div className="cb-grid-4">
                <label className="cb-field">
                  <span>Default slack (m, applied once)</span>
                  <BlurNumberInput
                    ariaLabel="Default slack metres"
                    value={cableBook?.settings?.defaultSlackM}
                    placeholder={String(DEFAULT_SLACK_M)}
                    min={0}
                    max={500}
                    disabled={readOnly}
                    onCommit={(val) => updateSettings({ defaultSlackM: val })}
                    className="cb-input"
                  />
                </label>
                <label className="cb-field">
                  <span>Automatic vertical drop</span>
                  <select
                    aria-label="Automatic vertical drop"
                    value={cableBook?.settings?.autoVerticalDrop === false ? 'off' : 'on'}
                    disabled={readOnly}
                    onChange={(e) => updateSettings({ autoVerticalDrop: e.target.value === 'off' ? false : undefined })}
                    className="cb-input"
                  >
                    <option value="on">Enabled (only where drops absent)</option>
                    <option value="off">Disabled (direct 3D)</option>
                  </select>
                </label>
                <label className="cb-field">
                  <span>Default stock table</span>
                  <select
                    aria-label="Default stock table"
                    value={cableBook?.settings?.defaultStockTableId ?? ''}
                    disabled={readOnly}
                    onChange={(e) => updateSettings({ defaultStockTableId: e.target.value || undefined })}
                    className="cb-input"
                  >
                    <option value="">Auto by signal</option>
                    {allStockTables.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </label>
                <label className="cb-field">
                  <span>Default installation</span>
                  <select
                    aria-label="Default installation"
                    value={cableBook?.settings?.defaultInstallation ?? ''}
                    disabled={readOnly}
                    onChange={(e) =>
                      updateSettings({ defaultInstallation: (e.target.value || undefined) as CableInstallation | undefined })
                    }
                    className="cb-input"
                  >
                    <option value="">Free air (1.00×)</option>
                    {CABLE_INSTALLATION_OPTIONS.map((inst) => (
                      <option key={inst} value={inst}>{CABLE_INSTALLATION_LABELS[inst]}</option>
                    ))}
                  </select>
                </label>
              </div>
            </section>

            <section aria-label="Custom stock tables" className="cb-card">
              <strong>Custom stock tables</strong>
              {!readOnly && (
                <div className="cb-row cb-row--end">
                  <label className="cb-field">
                    <span>Stock table name</span>
                    <input
                      type="text"
                      aria-label="New stock table name"
                      placeholder="e.g. Rental DMX Stock"
                      value={newStockName}
                      onChange={(e) => setNewStockName(e.target.value)}
                      className="cb-input"
                    />
                  </label>
                  <label className="cb-field">
                    <span>Lengths in metres (comma-separated, blank for empty)</span>
                    <input
                      type="text"
                      aria-label="New stock table lengths"
                      placeholder="3, 5, 10, 15, 25"
                      value={newStockLengths}
                      onChange={(e) => setNewStockLengths(e.target.value)}
                      className="cb-input"
                    />
                  </label>
                  <button type="button" onClick={handleAddStockTable} className="cb-btn-primary">
                    <Plus size={14} aria-hidden="true" />
                    Add stock table
                  </button>
                </div>
              )}
              {(cableBook?.stockTables?.length ?? 0) > 0 && (
                <div className="cb-diag-list">
                  {cableBook!.stockTables!.map((table) => (
                    <div key={table.id} className="cb-row cb-row--between">
                      <span>
                        <strong>{table.name}</strong>{' '}
                        <span className="font-mono-tech cb-muted">
                          [{table.lengthsM.length ? table.lengthsM.join(', ') : 'empty'}] m
                        </span>
                      </span>
                      {!readOnly && (
                        <button
                          type="button"
                          aria-label={`Delete stock table ${table.name}`}
                          onClick={() => {
                            const nextTables = cableBook!.stockTables!.filter((t) => t.id !== table.id);
                            commitBook(
                              normalizeCableBook({
                                ...cableBook!,
                                stockTables: nextTables.length ? nextTables : undefined,
                              }),
                            );
                          }}
                          className="cb-btn-danger"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section aria-label="Custom rule profiles" className="cb-card">
              <strong>Custom rule profiles</strong>
              {!readOnly && (
                <div className="cb-grid-4">
                  <label className="cb-field">
                    <span>Profile name</span>
                    <input
                      type="text"
                      aria-label="New profile name"
                      placeholder="e.g. Touring 120V Strict"
                      value={newProfileName}
                      onChange={(e) => setNewProfileName(e.target.value)}
                      className="cb-input"
                    />
                  </label>
                  <label className="cb-field">
                    <span>Signal</span>
                    <select
                      aria-label="New profile signal"
                      value={newProfileSignal}
                      onChange={(e) => setNewProfileSignal(e.target.value as CableSignal)}
                      className="cb-input"
                    >
                      {CABLE_SIGNAL_OPTIONS.map((sig) => (
                        <option key={sig} value={sig}>{CABLE_SIGNAL_LABELS[sig]}</option>
                      ))}
                    </select>
                  </label>
                  <label className="cb-field">
                    <span>Max length (m)</span>
                    <input
                      type="number"
                      aria-label="New profile max length"
                      value={newProfileMaxLen}
                      onChange={(e) => setNewProfileMaxLen(e.target.value)}
                      className="cb-input"
                    />
                  </label>
                  <label className="cb-field">
                    <span>Drop warn / fail (%)</span>
                    <div className="cb-row">
                      <input
                        type="number"
                        aria-label="New profile drop warn"
                        value={newProfileDropWarn}
                        onChange={(e) => setNewProfileDropWarn(e.target.value)}
                        className="cb-input"
                        style={{ width: 64 }}
                      />
                      <input
                        type="number"
                        aria-label="New profile drop fail"
                        value={newProfileDropFail}
                        onChange={(e) => setNewProfileDropFail(e.target.value)}
                        className="cb-input"
                        style={{ width: 64 }}
                      />
                      <button type="button" onClick={handleAddRuleProfile} className="cb-btn-primary">
                        Add
                      </button>
                    </div>
                  </label>
                </div>
              )}
              {(cableBook?.profiles?.length ?? 0) > 0 && (
                <div className="cb-diag-list">
                  {cableBook!.profiles!.map((profile) => (
                    <div key={profile.id} className="cb-row cb-row--between">
                      <span>
                        <strong>{profile.name}</strong>{' '}
                        <span className="font-mono-tech cb-muted">
                          {profile.signal ? `${CABLE_SIGNAL_LABELS[profile.signal]} · ` : ''}
                          {profile.maxRunLengthM ? `max ${profile.maxRunLengthM} m · ` : ''}
                          {profile.maxVoltageDropWarnPct ? `ΔV ${profile.maxVoltageDropWarnPct}/${profile.maxVoltageDropFailPct ?? 5}%` : ''}
                        </span>
                      </span>
                      {!readOnly && (
                        <button
                          type="button"
                          aria-label={`Delete rule profile ${profile.name}`}
                          onClick={() => {
                            const nextProfiles = cableBook!.profiles!.filter((p) => p.id !== profile.id);
                            commitBook(
                              normalizeCableBook({
                                ...cableBook!,
                                profiles: nextProfiles.length ? nextProfiles : undefined,
                              }),
                            );
                          }}
                          className="cb-btn-danger"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section aria-label="Diagnostics summary" className="cb-card" data-cable-diagnostics-board>
              <strong>Diagnostics ({report.diagnostics.length})</strong>
              {report.diagnostics.length === 0 ? (
                <div className="cb-muted">No diagnostics reported.</div>
              ) : (
                <div className="cb-diag-list">
                  {report.diagnostics.map((diag, idx) => (
                    <div
                      key={`${diag.code}-${idx}`}
                      data-cable-board-diag={diag.code}
                      className={diagClassFor(diag.severity)}
                    >
                      <strong className="font-mono-tech">{diag.code}</strong>
                      <span>{diag.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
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
