import React, { useState } from 'react';
import { Link2, Plus } from 'lucide-react';
import type { CableSignal } from '../types/cableBookTypes';
import {
  CABLE_CONNECTOR_LABELS,
  CABLE_DIRECTION_LABELS,
  CABLE_SIGNAL_LABELS,
  CABLE_SIGNAL_OPTIONS,
  resolveNewRunSignal,
  type ResolvedCableTarget,
} from '../data/cableBook';

export interface NewCableRunDraft {
  signal: CableSignal;
  label: string;
  from?: { target: ResolvedCableTarget; portId: string };
  to?: { target: ResolvedCableTarget; portId: string };
}

export interface NewCableRunFormProps {
  targets: readonly ResolvedCableTarget[];
  targetByKey: ReadonlyMap<string, ResolvedCableTarget>;
  /** Returns true when the run was committed; the draft is then reset. */
  onSubmit: (draft: NewCableRunDraft) => boolean;
}

/**
 * New-run form. Owns its own draft state so typing a label never re-renders the
 * (potentially thousand-card) run list in the parent panel.
 */
export const NewCableRunForm: React.FC<NewCableRunFormProps> = ({ targets, targetByKey, onSubmit }) => {
  const [signalOverride, setSignalOverride] = useState<CableSignal | null>(null);
  const [label, setLabel] = useState('');
  const [fromTargetKey, setFromTargetKey] = useState('');
  const [fromPortId, setFromPortId] = useState('');
  const [toTargetKey, setToTargetKey] = useState('');
  const [toPortId, setToPortId] = useState('');

  const fromTarget = fromTargetKey ? targetByKey.get(fromTargetKey) : undefined;
  const toTarget = toTargetKey ? targetByKey.get(toTargetKey) : undefined;
  const fromPort = fromTarget
    ? (fromTarget.ports.find((p) => p.id === fromPortId) ?? fromTarget.ports[0])
    : undefined;
  const signal = resolveNewRunSignal(fromPort, signalOverride);

  const selectTarget = (side: 'from' | 'to', key: string) => {
    const defaultPort = (key ? targetByKey.get(key) : undefined)?.ports[0]?.id ?? '';
    // A different target drops any manual signal choice so the default follows the active port.
    setSignalOverride(null);
    if (side === 'from') {
      setFromTargetKey(key);
      setFromPortId(defaultPort);
    } else {
      setToTargetKey(key);
      setToPortId(defaultPort);
    }
  };

  const submit = () => {
    const ok = onSubmit({
      signal,
      label,
      ...(fromTarget ? { from: { target: fromTarget, portId: fromPortId || fromTarget.ports[0]?.id || '' } } : {}),
      ...(toTarget ? { to: { target: toTarget, portId: toPortId || toTarget.ports[0]?.id || '' } } : {}),
    });
    if (!ok) return;
    setSignalOverride(null);
    setLabel('');
    setFromTargetKey('');
    setFromPortId('');
    setToTargetKey('');
    setToPortId('');
  };

  const targetOptions = targets.map((t) => (
    <option key={t.target} value={t.target}>
      {t.displayLabel} ({t.source})
    </option>
  ));
  const portOptions = (target: ResolvedCableTarget | undefined) =>
    target?.ports.map((p) => (
      <option key={p.id} value={p.id}>
        {p.label} ({CABLE_CONNECTOR_LABELS[p.connector]} · {CABLE_DIRECTION_LABELS[p.direction]})
      </option>
    ));

  return (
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
            value={signal}
            onChange={(e) => setSignalOverride(e.target.value as CableSignal)}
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
            value={label}
            onChange={(e) => setLabel(e.target.value)}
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
            onChange={(e) => selectTarget('from', e.target.value)}
            className="cb-input"
          >
            <option value="">(Open / unconnected)</option>
            {targetOptions}
          </select>
        </label>
        <label className="cb-field">
          <span>From port</span>
          <select
            aria-label="From port"
            value={fromPort?.id ?? ''}
            disabled={!fromTarget}
            onChange={(e) => setFromPortId(e.target.value)}
            className="cb-input"
          >
            {!fromTarget && <option value="">—</option>}
            {portOptions(fromTarget)}
          </select>
        </label>
        <label className="cb-field">
          <span>To target</span>
          <select
            aria-label="To target"
            value={toTargetKey}
            onChange={(e) => selectTarget('to', e.target.value)}
            className="cb-input"
          >
            <option value="">(Open / unconnected)</option>
            {targetOptions}
          </select>
        </label>
        <label className="cb-field">
          <span>To port</span>
          <select
            aria-label="To port"
            value={toPortId}
            disabled={!toTarget}
            onChange={(e) => setToPortId(e.target.value)}
            className="cb-input"
          >
            {!toTarget && <option value="">—</option>}
            {portOptions(toTarget)}
          </select>
        </label>
        <div className="cb-field cb-row--end">
          <button type="button" onClick={submit} className="cb-btn-primary">
            <Plus size={14} aria-hidden="true" />
            Add cable run
          </button>
        </div>
      </div>
    </section>
  );
};
