import React, { useCallback, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cable, Plus, Trash2 } from 'lucide-react';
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
  CableRun,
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
} from '../data/cableBook';
import {
  BUILTIN_RULE_PROFILES,
  BUILTIN_STOCK_TABLES,
  CABLE_DIAGNOSTICS_SENTINEL,
  CABLE_INSTALLATION_LABELS,
  CABLE_INSTALLATION_OPTIONS,
  DEFAULT_SLACK_M,
  diagnoseCableBook,
} from '../data/cableDiagnostics';
import { BlurNumberInput, BlurTextInput, diagClassFor, formatPos, slugifyPortId } from './cableBookControls';
import { CableRunCard } from './CableRunCard';
import { NewCableRunForm, type NewCableRunDraft } from './NewCableRunForm';
import './cableBookPanel.css';

/** Run cards rendered at once; the full list stays in the document and exports. */
export const RUNS_PAGE_SIZE = 50;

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
  const [runPageRaw, setRunPage] = useState(0);
  const [presetId, setPresetId] = useState<CableDevicePresetId>('power_distro');
  const [newDeviceName, setNewDeviceName] = useState('');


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

  const runPageCount = Math.max(1, Math.ceil(report.runs.length / RUNS_PAGE_SIZE));
  const runPage = Math.min(runPageRaw, runPageCount - 1);
  const pagedRuns = useMemo(
    () => report.runs.slice(runPage * RUNS_PAGE_SIZE, (runPage + 1) * RUNS_PAGE_SIZE),
    [report.runs, runPage],
  );

  const attachableTargets = useMemo(
    () => resolved.targets.filter((t) => t.ports.length > 0),
    [resolved.targets],
  );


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

  const handleAddRun = (draft: NewCableRunDraft): boolean => {
    if (readOnly) return false;
    let nextRig = rig;
    let nextStage = stage;
    let fromEndpoint: CableEndpoint | undefined;
    let toEndpoint: CableEndpoint | undefined;

    try {
      if (draft.from) {
        const selectedFromTarget = draft.from.target;
        const chosenPort = draft.from.portId;
        if (!chosenPort) return false;
        const ensured = ensureCableEndpointTarget(nextRig, nextStage, selectedFromTarget, legacyFixtureUuids);
        nextRig = ensured.rig;
        nextStage = ensured.stage;
        fromEndpoint = {
          target: ensured.target,
          portId: chosenPort,
          labelSnapshot: ensured.labelSnapshot,
        };
      }
      if (draft.to) {
        const selectedToTarget = draft.to.target;
        const chosenPort = draft.to.portId;
        if (!chosenPort) return false;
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
      return false;
    }

    const label = sanitizeCableText(draft.label, 120);
    const runId = mintCableUuid();
    const nextBook = addCableRun(cableBook, {
      id: runId,
      ...(label ? { label: label.slice(0, 120) } : {}),
      signal: draft.signal,
      ...(fromEndpoint ? { from: fromEndpoint } : {}),
      ...(toEndpoint ? { to: toEndpoint } : {}),
    });
    if (!commitBook(nextBook, nextRig !== rig ? nextRig : undefined, nextStage !== stage ? nextStage : undefined)) {
      return false;
    }
    setSubView('runs');
    onNotify?.(`Added cable run${label ? ` "${label}"` : ''}.`);
    return true;
  };

  const bookRef = useRef({ cableBook, readOnly, onCommit, onNotify });
  bookRef.current = { cableBook, readOnly, onCommit, onNotify };
  // Stable handlers for memoised run cards: they read the latest book from a ref.
  const updateRun = useCallback((runId: string, update: (run: CableRun) => CableRun) => {
    const { cableBook: book, readOnly: ro, onCommit: commit } = bookRef.current;
    if (ro || !commit || !book) return;
    const next = updateCableRun(book, runId, update);
    const sizeErr = cableBookSizeError(next);
    if (sizeErr) {
      bookRef.current.onNotify?.(sizeErr);
      return;
    }
    commit({ cableBook: next });
  }, []);
  const removeRun = useCallback((runId: string) => {
    const { cableBook: book, readOnly: ro, onCommit: commit } = bookRef.current;
    if (ro || !commit || !book) return;
    commit({ cableBook: removeCableRun(book, runId) });
  }, []);
  const toggleRun = useCallback((runId: string) => {
    setExpandedRunId((cur) => (cur === runId ? null : runId));
  }, []);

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
              <NewCableRunForm
                targets={attachableTargets}
                targetByKey={resolved.targetByKey}
                onSubmit={handleAddRun}
              />
            )}

            {resolved.runs.length === 0 ? (
              <div className="cb-empty">
                No cable runs authored yet. Add an infrastructure device or connect any fixture, LED wall, or adapter above.
              </div>
            ) : (
              <div className="cb-body" style={{ padding: 0 }} data-cable-runs-list>
                {pagedRuns.map((entry) => (
                  <CableRunCard
                    key={entry.resolved.run.id}
                    entry={entry}
                    isExpanded={expandedRunId === entry.resolved.run.id}
                    readOnly={readOnly}
                    stockTables={allStockTables}
                    profiles={allProfiles}
                    defaultSlackM={cableBook?.settings?.defaultSlackM ?? DEFAULT_SLACK_M}
                    onToggle={toggleRun}
                    onUpdate={updateRun}
                    onRemove={removeRun}
                  />
                ))}
                {report.runs.length > RUNS_PAGE_SIZE && (
                  <nav className="cb-row cb-row--between" aria-label="Cable run pages" data-cable-runs-pager>
                    <button
                      type="button"
                      className="cb-btn-link"
                      disabled={runPage <= 0}
                      onClick={() => setRunPage(runPage - 1)}
                    >
                      Previous {RUNS_PAGE_SIZE}
                    </button>
                    <span className="cb-subtle font-mono-tech" aria-live="polite">
                      Runs {runPage * RUNS_PAGE_SIZE + 1}–{Math.min(report.runs.length, (runPage + 1) * RUNS_PAGE_SIZE)} of {report.runs.length}
                    </span>
                    <button
                      type="button"
                      className="cb-btn-link"
                      disabled={runPage >= runPageCount - 1}
                      onClick={() => setRunPage(runPage + 1)}
                    >
                      Next {RUNS_PAGE_SIZE}
                    </button>
                  </nav>
                )}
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
