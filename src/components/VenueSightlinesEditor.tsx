import { useEffect, useMemo, useState } from 'react';
import type { RigConfig } from '../types/show';
import type {
  VenueArchitecture,
  VenueDisplayUnits,
  VenueSightlineCriteria,
  VenueSightlinePosture,
  VenueSightlines,
  VenueSightlineTarget,
  VenueSightlineTargetKind,
  VenueSightlineViewpoint,
} from '../types/venueTypes';
import type { CrowdLayout } from '../data/crowdPlacement';
import type { NativeStage } from '../data/showFile';
import { ensureNativeStage, layoutObjects, pruneNativeStage, pruneVenueArchitecture } from '../data/studioGeometry';
import { allocateVenueUuid, resolveSeatingBlock, validateVenueSchema, VENUE_V4_LIMITS } from '../data/venueArchitecture';
import {
  createSightlineTargetPreset,
  DEFAULT_SIGHTLINE_CRITERIA,
  evaluateVenueSightlines,
  formatSightlineDistance,
  sightlinesCsv,
  type UnresolvedSightlineViewpoint,
} from '../data/venueSightlines';

function collectUsedIds(rig: RigConfig, stage?: NativeStage): Set<string> {
  const ids = new Set<string>();
  for (const g of [...rig.floorFx, ...rig.trussPods.flatMap((p) => p.fixtures)]) {
    for (const u of g.unitOverrides ?? []) {
      if (u.unitId) ids.add(u.unitId.toUpperCase());
    }
  }
  if (stage?.layout) {
    for (const item of layoutObjects(stage.layout)) {
      if (item.id) ids.add(item.id.toUpperCase());
    }
  }
  if (stage?.organization) {
    for (const l of stage.organization.layers) ids.add(l.id.toUpperCase());
    for (const c of stage.organization.classes) ids.add(c.id.toUpperCase());
  }
  const v = stage?.venue;
  for (const w of v?.shell?.walls ?? []) {
    ids.add(w.id.toUpperCase());
    for (const op of w.openings ?? []) ids.add(op.id.toUpperCase());
  }
  for (const b of v?.seating?.blocks ?? []) {
    ids.add(b.id.toUpperCase());
    for (const a of b.aisles ?? []) ids.add(a.id.toUpperCase());
    for (const s of b.wheelchairSpots ?? []) ids.add(s.id.toUpperCase());
  }
  for (const t of v?.sightlines?.targets ?? []) ids.add(t.id.toUpperCase());
  for (const vp of v?.sightlines?.viewpoints ?? []) ids.add(vp.id.toUpperCase());
  for (const s of v?.stairs ?? []) ids.add(s.id.toUpperCase());
  for (const r of v?.ramps ?? []) ids.add(r.id.toUpperCase());
  for (const d of v?.drapes ?? []) ids.add(d.id.toUpperCase());
  return ids;
}

function SlNumInput({
  label,
  value,
  min,
  max,
  step = 0.05,
  integer = false,
  unit = 'm',
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  unit?: string;
  onCommit: (next: number) => void;
}) {
  const fmt = (v: number) => String(integer ? Math.round(v) : Number(v.toFixed(3)));
  const [text, setText] = useState(fmt(value));
  useEffect(() => {
    setText(fmt(value));
  }, [value, integer]);

  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setText(fmt(value));
      return;
    }
    const norm = integer ? Math.round(parsed) : Math.round(parsed * 1000) / 1000;
    const clamped = Math.max(min, Math.min(max, norm));
    setText(fmt(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <label className="sd-field">
      <span>{label}</span>
      <div className="sd-input-unit">
        <input
          type="number"
          aria-label={label}
          min={min}
          max={max}
          step={integer ? 1 : 'any'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(e.currentTarget.value);
            }
          }}
        />
        {unit && <span>{unit}</span>}
      </div>
    </label>
  );
}

export interface VenueSightlinesEditorProps {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  onCommitStage: (nextStage: NativeStage | undefined) => void;
  onStatus?: (msg: string) => void;
}

export function VenueSightlinesEditor({
  rig,
  stage,
  crowd,
  onCommitStage,
  onStatus,
}: VenueSightlinesEditorProps) {
  const [error, setError] = useState<string | null>(null);
  const sightlines = stage?.venue?.sightlines;
  const targets = sightlines?.targets ?? [];
  const viewpoints = sightlines?.viewpoints ?? [];
  const blocks = stage?.venue?.seating?.blocks ?? [];
  const units: VenueDisplayUnits = sightlines?.units ?? 'm';
  const criteria = sightlines?.criteria ?? {};

  const report = useMemo(() => evaluateVenueSightlines(rig, stage), [rig, stage]);

  const applySightlines = (nextSightlines: VenueSightlines | undefined, statusMsg?: string): boolean => {
    const nextVenue: VenueArchitecture | undefined = pruneVenueArchitecture({
      ...(stage?.venue ?? {}),
      sightlines: nextSightlines,
    });
    const base = ensureNativeStage(rig, stage);
    const candidate: NativeStage = nextVenue
      ? { ...base, venue: nextVenue }
      : (({ venue: _drop, ...rest }) => rest)(base);
    const pruned = pruneNativeStage(candidate);

    if (pruned?.venue) {
      try {
        validateVenueSchema({ rig, stage: pruned, crowd }, (path, msg) => {
          throw new Error(`${path}: ${msg}`);
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Invalid sightline edit.');
        return false;
      }
    }
    setError(null);
    onCommitStage(pruned);
    if (statusMsg) onStatus?.(statusMsg);
    return true;
  };

  const updateCriteria = (patch: Partial<VenueSightlineCriteria>) => {
    const nextCriteria = { ...criteria, ...patch };
    applySightlines({ ...(sightlines ?? {}), criteria: nextCriteria });
  };

  const addTarget = (kind: VenueSightlineTargetKind) => {
    if (targets.length >= VENUE_V4_LIMITS.MAX_SIGHTLINE_TARGETS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_SIGHTLINE_TARGETS} sightline targets reached.`);
      return;
    }
    const target = createSightlineTargetPreset(kind, rig, stage, collectUsedIds(rig, stage));
    applySightlines({ ...(sightlines ?? {}), targets: [...targets, target] }, `Added sightline target "${target.label}".`);
  };

  const updateTarget = (id: string, patch: Partial<VenueSightlineTarget>) => {
    const nextTargets = targets.map((t) => (t.id === id ? { ...t, ...patch } : t));
    applySightlines({ ...(sightlines ?? {}), targets: nextTargets });
  };

  const removeTarget = (id: string) => {
    const nextTargets = targets.filter((t) => t.id !== id);
    applySightlines({ ...(sightlines ?? {}), targets: nextTargets.length ? nextTargets : undefined }, 'Removed sightline target.');
  };

  const addFloorViewpoint = () => {
    if (viewpoints.length >= VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS} sightline viewpoints reached.`);
      return;
    }
    const id = allocateVenueUuid(collectUsedIds(rig, stage));
    const vp: VenueSightlineViewpoint = {
      id,
      label: `Floor viewpoint ${viewpoints.length + 1}`,
      posture: 'standing',
      position: { x: 0, y: 0, z: Number((rig.stageDepth / 2 + 8).toFixed(2)) },
    };
    applySightlines({ ...(sightlines ?? {}), viewpoints: [...viewpoints, vp] }, `Added "${vp.label}".`);
  };

  const addSeatViewpoint = () => {
    if (!blocks.length) {
      setError('Add an authored seating block first to attach a seat viewpoint.');
      return;
    }
    if (viewpoints.length >= VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS} sightline viewpoints reached.`);
      return;
    }
    const block = blocks[0];
    const resolved = resolveSeatingBlock(block);
    const chosen = resolved.seats[resolved.seats.length - 1] ?? { row: block.rows, seat: Math.ceil(block.seatsPerRow / 2) };
    const id = allocateVenueUuid(collectUsedIds(rig, stage));
    const vp: VenueSightlineViewpoint = {
      id,
      label: `${block.label} R${chosen.row} S${chosen.seat}`,
      posture: 'seated',
      seatRef: { blockId: block.id, row: chosen.row, seat: chosen.seat },
    };
    applySightlines({ ...(sightlines ?? {}), viewpoints: [...viewpoints, vp] }, `Added "${vp.label}".`);
  };

  const addWheelchairViewpoint = () => {
    const spotEntry = blocks.flatMap((b) => (b.wheelchairSpots ?? []).map((s) => ({ block: b, spot: s })))[0];
    if (!spotEntry) {
      setError('Add a wheelchair spot in Venue → Seating first.');
      return;
    }
    if (viewpoints.length >= VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_SIGHTLINE_VIEWPOINTS} sightline viewpoints reached.`);
      return;
    }
    const id = allocateVenueUuid(collectUsedIds(rig, stage));
    const vp: VenueSightlineViewpoint = {
      id,
      label: `${spotEntry.block.label} ${spotEntry.spot.label ?? 'ADA'}`,
      posture: 'wheelchair',
      wheelchairSpotId: spotEntry.spot.id,
    };
    applySightlines({ ...(sightlines ?? {}), viewpoints: [...viewpoints, vp] }, `Added "${vp.label}".`);
  };

  const updateViewpoint = (id: string, patch: Partial<VenueSightlineViewpoint>) => {
    const nextVps = viewpoints.map((vp) => (vp.id === id ? { ...vp, ...patch } : vp));
    applySightlines({ ...(sightlines ?? {}), viewpoints: nextVps });
  };

  const removeViewpoint = (id: string) => {
    const nextVps = viewpoints.filter((vp) => vp.id !== id);
    applySightlines({ ...(sightlines ?? {}), viewpoints: nextVps.length ? nextVps : undefined }, 'Removed sightline viewpoint.');
  };

  const repairReattach = (unres: UnresolvedSightlineViewpoint) => {
    if (unres.source.wheelchairSpotId) {
      const spot = blocks.flatMap((b) => b.wheelchairSpots ?? [])[0];
      if (!spot) {
        setError('No wheelchair spot available to reattach. Convert to a fixed position or delete.');
        return;
      }
      const nextVps = viewpoints.map((vp) =>
        vp.id === unres.id ? { id: vp.id, label: vp.label, posture: 'wheelchair' as const, wheelchairSpotId: spot.id } : vp,
      );
      applySightlines({ ...(sightlines ?? {}), viewpoints: nextVps }, `Reattached "${unres.label}" to wheelchair spot.`);
      return;
    }
    const block = blocks[0];
    if (!block) {
      setError('No seating block available to reattach. Convert to a fixed position or delete.');
      return;
    }
    const resolved = resolveSeatingBlock(block);
    const firstSeat = resolved.seats[0];
    if (!firstSeat) {
      setError('No valid seat available to reattach. Convert to a fixed position or delete.');
      return;
    }
    const nextVps = viewpoints.map((vp) =>
      vp.id === unres.id
        ? { id: vp.id, label: vp.label, posture: vp.posture, seatRef: { blockId: block.id, row: firstSeat.row, seat: firstSeat.seat } }
        : vp,
    );
    applySightlines({ ...(sightlines ?? {}), viewpoints: nextVps }, `Reattached "${unres.label}" to ${block.label} R${firstSeat.row} S${firstSeat.seat}.`);
  };

  const repairConvertToFixed = (unres: UnresolvedSightlineViewpoint) => {
    const nextVps = viewpoints.map((vp) =>
      vp.id === unres.id
        ? {
            id: vp.id,
            label: vp.label,
            posture: vp.posture,
            position: { x: 0, y: 0, z: Number((rig.stageDepth / 2 + 8).toFixed(2)) },
          }
        : vp,
    );
    applySightlines({ ...(sightlines ?? {}), viewpoints: nextVps }, `Converted "${unres.label}" to fixed floor position.`);
  };

  const exportCsv = () => {
    const slug = (rig.name || 'stageforge').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'stageforge';
    const blob = new Blob([sightlinesCsv(report, rig.name)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.sightlines.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onStatus?.('Exported sightlines CSV.');
  };

  const clearSightlines = () => {
    applySightlines(undefined, 'Cleared authored sightline settings.');
  };

  return (
    <div className="sd-venue-editor" data-testid="venue-sightlines-editor">
      <div className="sd-venue-header">
        <strong>Sightlines &amp; Obstructions (V5)</strong>
        <span className="sd-muted">
          {report.summary.clear} clear · {report.summary.grazing} grazing · {report.summary.obstructed} obstructed
        </span>
      </div>

      {error && (
        <p className="sd-venue-error" role="alert" data-testid="venue-sightlines-error">
          {error}
        </p>
      )}

      <div className="sd-venue-inventory" data-testid="venue-sightlines-summary">
        <div className="sd-venue-inv-grid">
          <span>Clear rays</span><strong>{report.summary.clear}</strong>
          <span>Grazing rays</span><strong>{report.summary.grazing}</strong>
          <span>Obstructed rays</span><strong>{report.summary.obstructed}</strong>
          <span>Unresolved refs</span><strong>{report.summary.unresolved}</strong>
          <span>Angle warnings</span><strong>{report.summary.withAngleWarnings}</strong>
        </div>
        <p className="sd-note">{report.planningNote}</p>
        <div className="sd-venue-actions">
          <button type="button" data-testid="venue-export-sightlines-csv" onClick={exportCsv}>
            Export sightlines CSV
          </button>
          {sightlines && (
            <button type="button" className="sd-danger" onClick={clearSightlines}>
              Reset V5 sightlines
            </button>
          )}
        </div>
      </div>

      {report.unresolvedViewpoints.length > 0 && (
        <div className="sd-venue-card" data-testid="venue-sightlines-unresolved">
          <strong>Unresolved Viewpoint References ({report.unresolvedViewpoints.length})</strong>
          {report.unresolvedViewpoints.map((u) => (
            <div key={u.id} className="sd-venue-opening">
              <div className="sd-venue-header">
                <span>{u.label}</span>
              </div>
              <p className="sd-note">{u.reason}</p>
              <div className="sd-venue-actions">
                <button type="button" data-testid={`sl-repair-reattach-${u.id}`} onClick={() => repairReattach(u)}>
                  Reattach
                </button>
                <button type="button" data-testid={`sl-repair-fixed-${u.id}`} onClick={() => repairConvertToFixed(u)}>
                  Convert to fixed
                </button>
                <button type="button" className="sd-danger" data-testid={`sl-repair-delete-${u.id}`} onClick={() => removeViewpoint(u.id)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="sd-venue-card">
        <strong>Design Criteria (persisted)</strong>
        <label className="sd-field">
          <span>Report display units</span>
          <select
            aria-label="Sightline display units"
            data-testid="venue-sightline-units"
            value={units}
            onChange={(e) => applySightlines({ ...(sightlines ?? {}), units: e.target.value as VenueDisplayUnits })}
          >
            <option value="m">Metres (m)</option>
            <option value="ft">Feet (ft)</option>
          </select>
        </label>
        <div className="sd-venue-grid-2">
          <SlNumInput
            label="Seated eye height"
            value={criteria.eyeHeightSeatedM ?? DEFAULT_SIGHTLINE_CRITERIA.eyeHeightSeatedM}
            min={0.6}
            max={2.0}
            step={0.05}
            onCommit={(v) => updateCriteria({ eyeHeightSeatedM: v })}
          />
          <SlNumInput
            label="Standing eye height"
            value={criteria.eyeHeightStandingM ?? DEFAULT_SIGHTLINE_CRITERIA.eyeHeightStandingM}
            min={1.0}
            max={2.2}
            step={0.05}
            onCommit={(v) => updateCriteria({ eyeHeightStandingM: v })}
          />
          <SlNumInput
            label="Wheelchair eye height"
            value={criteria.eyeHeightWheelchairM ?? DEFAULT_SIGHTLINE_CRITERIA.eyeHeightWheelchairM}
            min={0.6}
            max={1.8}
            step={0.05}
            onCommit={(v) => updateCriteria({ eyeHeightWheelchairM: v })}
          />
          <SlNumInput
            label="Head above eye"
            value={criteria.headAboveEyeM ?? DEFAULT_SIGHTLINE_CRITERIA.headAboveEyeM}
            min={0.05}
            max={0.3}
            step={0.01}
            onCommit={(v) => updateCriteria({ headAboveEyeM: v })}
          />
          <SlNumInput
            label="Grazing margin"
            value={criteria.grazingMarginM ?? DEFAULT_SIGHTLINE_CRITERIA.grazingMarginM}
            min={0}
            max={1.0}
            step={0.02}
            onCommit={(v) => updateCriteria({ grazingMarginM: v })}
          />
          <SlNumInput
            label="Max down angle"
            value={criteria.maxDownAngleDeg ?? DEFAULT_SIGHTLINE_CRITERIA.maxDownAngleDeg}
            min={5}
            max={80}
            step={1}
            unit="°"
            onCommit={(v) => updateCriteria({ maxDownAngleDeg: v })}
          />
          <SlNumInput
            label="Max up angle"
            value={criteria.maxUpAngleDeg ?? DEFAULT_SIGHTLINE_CRITERIA.maxUpAngleDeg}
            min={5}
            max={80}
            step={1}
            unit="°"
            onCommit={(v) => updateCriteria({ maxUpAngleDeg: v })}
          />
          <SlNumInput
            label="Max horizontal angle"
            value={criteria.maxHorizontalAngleDeg ?? DEFAULT_SIGHTLINE_CRITERIA.maxHorizontalAngleDeg}
            min={15}
            max={85}
            step={1}
            unit="°"
            onCommit={(v) => updateCriteria({ maxHorizontalAngleDeg: v })}
          />
        </div>
      </div>

      <div className="sd-venue-card">
        <div className="sd-venue-header">
          <strong>Stage Targets ({targets.length || `${report.targets.length} default`})</strong>
        </div>
        <div className="sd-venue-actions">
          <button type="button" data-testid="venue-sl-add-lip" onClick={() => addTarget('stage_lip')}>
            + Stage lip
          </button>
          <button type="button" data-testid="venue-sl-add-performer" onClick={() => addTarget('performer')}>
            + Performer
          </button>
          <button type="button" data-testid="venue-sl-add-led" onClick={() => addTarget('led_center')}>
            + LED center
          </button>
          <button type="button" data-testid="venue-sl-add-custom" onClick={() => addTarget('custom')}>
            + Custom
          </button>
        </div>
        {targets.map((t, idx) => (
          <div key={t.id} className="sd-venue-opening" data-testid={`venue-sl-target-${idx}`}>
            <div className="sd-venue-header">
              <span>{t.label}</span>
              <button type="button" className="sd-danger" onClick={() => removeTarget(t.id)}>
                Delete
              </button>
            </div>
            <label className="sd-field">
              <span>Target label</span>
              <input
                type="text"
                aria-label={`Target ${idx + 1} label`}
                maxLength={120}
                value={t.label}
                onChange={(e) => {
                  if (e.target.value.trim()) updateTarget(t.id, { label: e.target.value });
                }}
              />
            </label>
            <div className="sd-venue-grid-2">
              <SlNumInput label={`Target ${idx + 1} X`} value={t.x} min={-200} max={200} step={0.25} onCommit={(x) => updateTarget(t.id, { x })} />
              <SlNumInput label={`Target ${idx + 1} Y`} value={t.y} min={0} max={50} step={0.1} onCommit={(y) => updateTarget(t.id, { y })} />
              <SlNumInput label={`Target ${idx + 1} Z`} value={t.z} min={-200} max={200} step={0.25} onCommit={(z) => updateTarget(t.id, { z })} />
            </div>
          </div>
        ))}
      </div>

      <div className="sd-venue-card">
        <div className="sd-venue-header">
          <strong>Audience Viewpoints ({viewpoints.length || `${report.viewpoints.length} sampled`})</strong>
        </div>
        <div className="sd-venue-actions">
          <button type="button" data-testid="venue-sl-add-floor-vp" onClick={addFloorViewpoint}>
            + Floor point
          </button>
          <button type="button" data-testid="venue-sl-add-seat-vp" onClick={addSeatViewpoint} disabled={!blocks.length}>
            + From seating
          </button>
          <button
            type="button"
            data-testid="venue-sl-add-wc-vp"
            onClick={addWheelchairViewpoint}
            disabled={!blocks.some((b) => (b.wheelchairSpots?.length ?? 0) > 0)}
          >
            + Wheelchair spot
          </button>
        </div>
        {viewpoints.map((vp, idx) => (
          <div key={vp.id} className="sd-venue-opening" data-testid={`venue-sl-vp-${idx}`}>
            <div className="sd-venue-header">
              <span>{vp.label}</span>
              <button type="button" className="sd-danger" onClick={() => removeViewpoint(vp.id)}>
                Delete
              </button>
            </div>
            <label className="sd-field">
              <span>Posture</span>
              <select
                aria-label={`Viewpoint ${idx + 1} posture`}
                value={vp.posture}
                onChange={(e) => updateViewpoint(vp.id, { posture: e.target.value as VenueSightlinePosture })}
              >
                <option value="seated">Seated</option>
                <option value="standing">Standing</option>
                <option value="wheelchair">Wheelchair</option>
              </select>
            </label>
            {vp.position && (
              <div className="sd-venue-grid-2">
                <SlNumInput
                  label={`Viewpoint ${idx + 1} X`}
                  value={vp.position.x}
                  min={-200}
                  max={200}
                  step={0.25}
                  onCommit={(x) => updateViewpoint(vp.id, { position: { ...vp.position!, x } })}
                />
                <SlNumInput
                  label={`Viewpoint ${idx + 1} Y (floor)`}
                  value={vp.position.y}
                  min={0}
                  max={40}
                  step={0.1}
                  onCommit={(y) => updateViewpoint(vp.id, { position: { ...vp.position!, y } })}
                />
                <SlNumInput
                  label={`Viewpoint ${idx + 1} Z`}
                  value={vp.position.z}
                  min={-200}
                  max={200}
                  step={0.25}
                  onCommit={(z) => updateViewpoint(vp.id, { position: { ...vp.position!, z } })}
                />
              </div>
            )}
            {vp.seatRef && (
              <div className="sd-venue-grid-2">
                <SlNumInput
                  label={`Viewpoint ${idx + 1} row`}
                  value={vp.seatRef.row}
                  min={1}
                  max={80}
                  integer
                  unit=""
                  onCommit={(row) => updateViewpoint(vp.id, { seatRef: { ...vp.seatRef!, row } })}
                />
                <SlNumInput
                  label={`Viewpoint ${idx + 1} seat`}
                  value={vp.seatRef.seat}
                  min={1}
                  max={120}
                  integer
                  unit=""
                  onCommit={(seat) => updateViewpoint(vp.id, { seatRef: { ...vp.seatRef!, seat } })}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="sd-venue-card" data-testid="venue-sightlines-rays">
        <strong>Evaluated Sightlines ({report.rays.length})</strong>
        <ul className="sd-sl-list">
          {report.rays.slice(0, 32).map((ray) => (
            <li key={ray.id} className={`sd-sl-row is-${ray.status}`} data-testid={`sl-ray-status-${ray.status}`}>
              <span className="sd-sl-badge">{ray.status.toUpperCase()}</span>
              <div>
                <strong>{ray.viewpointLabel} → {ray.targetLabel}</strong>
                <div className="sd-note">
                  {ray.reason}
                  {ray.clearanceM !== null && ray.status !== 'obstructed' ? ` · ${formatSightlineDistance(ray.clearanceM, units)}` : ''}
                  {` · ${formatSightlineDistance(ray.distanceM, units)}`}
                  {ray.angleWarnings.length > 0 ? ` · ${ray.angleWarnings.join(', ')}` : ''}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
