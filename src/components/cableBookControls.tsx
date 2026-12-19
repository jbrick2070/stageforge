import React, { useRef, useState } from 'react';
import type { CableDiagnostic } from '../data/cableDiagnostics';
import { AlertTriangle, Unlink } from 'lucide-react';
import {
  CABLE_CONNECTOR_LABELS,
  CABLE_DIRECTION_LABELS,
  sanitizeCableText,
  type ResolvedCableEndpoint,
} from '../data/cableBook';

export function formatPos(pos: { x: number; y: number; z: number } | null): string {
  if (!pos) return 'Unplaced';
  return `(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(2)}) m`;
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
export const BlurTextInput: React.FC<BlurTextInputProps> = ({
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

export const BlurNumberInput: React.FC<BlurNumberInputProps> = ({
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

export function EndpointSummary({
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

export function slugifyPortId(raw: string, existingIds: ReadonlySet<string>): string {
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

export function diagClassFor(severity: CableDiagnostic['severity']): string {
  return severity === 'error'
    ? 'cb-diag-item cb-diag-item--error'
    : severity === 'warn'
      ? 'cb-diag-item cb-diag-item--warn'
      : 'cb-diag-item cb-diag-item--info';
}
