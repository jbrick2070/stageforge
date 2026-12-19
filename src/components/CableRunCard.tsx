import React from 'react';
import { Trash2 } from 'lucide-react';
import type {
  CableInstallation,
  CableRuleProfile,
  CableRun,
  CableStockTable,
} from '../types/cableBookTypes';
import {
  CABLE_INSTALLATION_LABELS,
  CABLE_INSTALLATION_OPTIONS,
  type DiagnosedCableRun,
  type RunLengthEstimate,
} from '../data/cableDiagnostics';
import { CABLE_SIGNAL_LABELS } from '../data/cableBook';
import { BlurNumberInput, BlurTextInput, EndpointSummary, diagClassFor, slugifyPortId } from './cableBookControls';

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


export interface CableRunCardProps {
  entry: DiagnosedCableRun;
  isExpanded: boolean;
  readOnly: boolean;
  stockTables: readonly CableStockTable[];
  profiles: readonly CableRuleProfile[];
  defaultSlackM: number;
  onToggle: (runId: string) => void;
  onUpdate: (runId: string, update: (run: CableRun) => CableRun) => void;
  onRemove: (runId: string) => void;
}

/** One cable run card. Memoised: props are stable unless this run's data changes. */
export const CableRunCard = React.memo(function CableRunCard({
  entry,
  isExpanded,
  readOnly,
  stockTables,
  profiles,
  defaultSlackM,
  onToggle,
  onUpdate,
  onRemove,
}: CableRunCardProps) {
  const { resolved: rRun, length, electrical, diagnostics } = entry;
  const { run, from, to, hasDangling } = rRun;
  const pullBadge = formatLengthBadge(length);
  const totalDrops = length.manualDropFromM + length.manualDropToM + length.autoDropFromM + length.autoDropToM;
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
                onUpdate(run.id, (r) => ({
                    ...r,
                    label: next || undefined,
                  }));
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
              onClick={() => onToggle(run.id)}
              className="cb-btn-link"
            >
              {isExpanded ? 'Hide route & specs' : 'Route & specs'}
            </button>
            {!readOnly && (
              <button
                type="button"
                aria-label={`Delete cable run ${run.label ?? run.id.slice(0, 8)}`}
                onClick={() => {
                  onRemove(run.id);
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
                    onUpdate(run.id, (r) => ({ ...r, dropFromM: val }));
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
                    onUpdate(run.id, (r) => ({ ...r, dropToM: val }));
                  }}
                  className="cb-input"
                />
              </label>
              <label className="cb-field">
                <span>Slack (m, once)</span>
                <BlurNumberInput
                  ariaLabel={`Slack ${run.id.slice(0, 8)}`}
                  value={run.slackM}
                  placeholder={String(defaultSlackM)}
                  min={0}
                  max={500}
                  disabled={readOnly}
                  onCommit={(val) => {
                    onUpdate(run.id, (r) => ({ ...r, slackM: val }));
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
                    onUpdate(run.id, (r) => ({ ...r, lengthOverrideM: val }));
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
                    const nextId = e.target.value || undefined;
                    onUpdate(run.id, (r) => ({ ...r, stockTableId: nextId }));
                  }}
                  className="cb-input"
                >
                  <option value="">Default ({length.stockTableName ?? 'built-in'})</option>
                  {stockTables.map((t) => (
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
                    const nextId = e.target.value || undefined;
                    onUpdate(run.id, (r) => ({ ...r, profileId: nextId }));
                  }}
                  className="cb-input"
                >
                  <option value="">Auto by signal</option>
                  {profiles.map((p) => (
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
                    const next = (e.target.value || undefined) as CableInstallation | undefined;
                    onUpdate(run.id, (r) => ({ ...r, installation: next }));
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
                    const kind = e.target.value as '' | 'ring' | 'backup';
                    onUpdate(run.id, (r) => ({
                        ...r,
                        redundancy: kind ? { id: r.redundancy?.id ?? 'ring-1', kind } : undefined,
                      }));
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
                      if (!run.redundancy) return;
                      const cleaned = slugifyPortId(val || 'ring-1', new Set());
                      onUpdate(run.id, (r) => ({
                          ...r,
                          redundancy: r.redundancy ? { ...r.redundancy, id: cleaned } : undefined,
                        }));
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
                    onUpdate(run.id, (r) => ({ ...r, gaugeAwg: val }));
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
                    onUpdate(run.id, (r) => ({ ...r, maxAmps: val }));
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
                    onUpdate(run.id, (r) => ({ ...r, media: val || undefined }));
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
                    const p0 = from.status === 'connected' && from.position ? from.position : { x: 0, y: 0, z: 0 };
                    const last = run.waypoints?.at(-1) ?? p0;
                    onUpdate(run.id, (r) => ({
                        ...r,
                        waypoints: [...(r.waypoints ?? []), { x: last.x, y: last.y, z: last.z }],
                      }));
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
                          if (val === undefined) return;
                          onUpdate(run.id, (r) => ({
                              ...r,
                              waypoints: (r.waypoints ?? []).map((pt, i) =>
                                i === wpIdx ? { ...pt, [axis]: val } : pt,
                              ),
                            }));
                        }}
                        className="cb-input"
                      />
                    ))}
                    {!readOnly && (
                      <button
                        type="button"
                        aria-label={`Remove waypoint ${wpIdx + 1}`}
                        onClick={() => {
                          onUpdate(run.id, (r) => {
                              const nextWps = (r.waypoints ?? []).filter((_, i) => i !== wpIdx);
                              return { ...r, waypoints: nextWps.length ? nextWps : undefined };
                            });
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
});
