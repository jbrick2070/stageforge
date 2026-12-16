import { useEffect, useMemo, useState } from 'react';
import type { RigConfig } from '../types/show';
import type {
  VenueArchitecture,
  VenueAccessEdge,
  VenueDrape,
  VenueDrapeFabric,
  VenueDrapeKind,
  VenueHandrails,
  VenueRamp,
  VenueStair,
} from '../types/venueTypes';
import type { CrowdLayout } from '../data/crowdPlacement';
import type { NativeStage } from '../data/showFile';
import { getPlatforms } from '../data/stageDesign';
import { ensureNativeStage, layoutObjects, pruneNativeStage, pruneVenueArchitecture } from '../data/studioGeometry';
import {
  drapeOccludesSightlines,
  resolveDrapeFabric,
  validateVenueSchema,
  VENUE_V4_LIMITS,
} from '../data/venueArchitecture';
import {
  createDefaultVenueDrape,
  createDefaultVenueRamp,
  createDefaultVenueStair,
  DRAPE_DEFAULT_COLORS,
  evaluateVenueAccessAndDrapes,
  type UnresolvedVenueAccess,
} from '../data/venueAccessDrapes';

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

function AdNumInput({
  label,
  value,
  min,
  max,
  integer = false,
  unit = 'm',
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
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

const DECK_EDGES: ReadonlyArray<{ value: VenueAccessEdge; label: string }> = [
  { value: 'front', label: 'Front (+Z)' },
  { value: 'back', label: 'Back (−Z)' },
  { value: 'left', label: 'Left (−X)' },
  { value: 'right', label: 'Right (+X)' },
];

const HANDRAIL_MODES: ReadonlyArray<{ value: VenueHandrails; label: string }> = [
  { value: 'both', label: 'Both sides' },
  { value: 'left', label: 'Left only' },
  { value: 'right', label: 'Right only' },
  { value: 'none', label: 'None' },
];

const DRAPE_FABRICS_BY_KIND: Readonly<Record<VenueDrapeKind, ReadonlyArray<{ value: VenueDrapeFabric; label: string }>>> = {
  backdrop: [
    { value: 'velvet', label: 'Pleated velvet' },
    { value: 'commando', label: 'Commando cloth' },
    { value: 'cyclorama', label: 'Matte cyclorama' },
  ],
  leg: [
    { value: 'velvet', label: 'Pleated velvet' },
    { value: 'commando', label: 'Commando cloth' },
  ],
  border: [
    { value: 'velvet', label: 'Pleated velvet' },
    { value: 'commando', label: 'Commando cloth' },
  ],
  traveler: [
    { value: 'velvet', label: 'Pleated velvet' },
    { value: 'commando', label: 'Commando cloth' },
  ],
  masking: [
    { value: 'commando', label: 'Commando cloth' },
    { value: 'velvet', label: 'Pleated velvet' },
  ],
  cyclorama: [
    { value: 'cyclorama', label: 'Matte cyclorama' },
  ],
  scrim: [
    { value: 'scrim_black', label: 'Black sharkstooth scrim' },
    { value: 'scrim_white', label: 'White sharkstooth scrim' },
    { value: 'scrim_silver', label: 'Silver projection gauze' },
  ],
};

export interface VenueAccessDrapesEditorProps {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  onCommitStage: (nextStage: NativeStage | undefined) => void;
  onStatus?: (msg: string) => void;
}

export function VenueAccessDrapesEditor({
  rig,
  stage,
  crowd,
  onCommitStage,
  onStatus,
}: VenueAccessDrapesEditorProps) {
  const [error, setError] = useState<string | null>(null);
  const venue = stage?.venue;
  const stairs = venue?.stairs ?? [];
  const ramps = venue?.ramps ?? [];
  const drapes = venue?.drapes ?? [];
  const replaceAutoAccess = venue?.replaceAutoAccess === true;
  const platforms = useMemo(() => getPlatforms(rig), [rig]);
  const report = useMemo(() => evaluateVenueAccessAndDrapes(rig, stage), [rig, stage]);

  const applyVenuePatch = (patch: Partial<VenueArchitecture>, statusMsg?: string): boolean => {
    const nextVenue = pruneVenueArchitecture({
      ...(stage?.venue ?? {}),
      ...patch,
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
        setError(err instanceof Error ? err.message : 'Invalid access or drape edit.');
        return false;
      }
    }
    setError(null);
    onCommitStage(pruned);
    if (statusMsg) onStatus?.(statusMsg);
    return true;
  };

  const addStair = (mode: 'deck' | 'free') => {
    if (stairs.length >= VENUE_V4_LIMITS.MAX_STAIRS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_STAIRS} stairs reached.`);
      return;
    }
    const created = createDefaultVenueStair(rig, collectUsedIds(rig, stage), mode, stairs.length);
    applyVenuePatch({ stairs: [...stairs, created] }, `Added "${created.label}".`);
  };

  const updateStair = (id: string, patch: Partial<VenueStair>) => {
    const next = stairs.map((s) => (s.id === id ? { ...s, ...patch } : s));
    applyVenuePatch({ stairs: next });
  };

  const removeStair = (id: string) => {
    const next = stairs.filter((s) => s.id !== id);
    applyVenuePatch({ stairs: next.length ? next : undefined }, 'Removed stair.');
  };

  const addRamp = (mode: 'deck' | 'free') => {
    if (ramps.length >= VENUE_V4_LIMITS.MAX_RAMPS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_RAMPS} ramps reached.`);
      return;
    }
    const created = createDefaultVenueRamp(rig, collectUsedIds(rig, stage), mode, ramps.length);
    applyVenuePatch({ ramps: [...ramps, created] }, `Added "${created.label}".`);
  };

  const updateRamp = (id: string, patch: Partial<VenueRamp>) => {
    const next = ramps.map((r) => (r.id === id ? { ...r, ...patch } : r));
    applyVenuePatch({ ramps: next });
  };

  const removeRamp = (id: string) => {
    const next = ramps.filter((r) => r.id !== id);
    applyVenuePatch({ ramps: next.length ? next : undefined }, 'Removed ramp.');
  };

  const repairUnresolved = (item: UnresolvedVenueAccess, action: 'reattach' | 'fixed' | 'delete') => {
    if (action === 'delete') {
      if (item.kind === 'stair') removeStair(item.id);
      else removeRamp(item.id);
      return;
    }
    if (action === 'reattach') {
      const targetDeck = platforms[0];
      if (!targetDeck) {
        setError('No stage deck available to reattach — convert to free-standing or delete.');
        return;
      }
      if (item.kind === 'stair') {
        const next = stairs.map((s) =>
          s.id === item.id
            ? {
                id: s.id,
                label: s.label,
                deckId: targetDeck.id,
                edge: s.edge ?? 'front',
                offsetAlongEdgeM: 0,
                widthM: s.widthM,
                maxRiserM: s.maxRiserM,
                treadDepthM: s.treadDepthM,
                handrails: s.handrails,
              }
            : s,
        );
        applyVenuePatch({ stairs: next }, `Reattached "${item.label}" to ${targetDeck.name}.`);
      } else {
        const next = ramps.map((r) =>
          r.id === item.id
            ? {
                id: r.id,
                label: r.label,
                deckId: targetDeck.id,
                edge: r.edge ?? 'left',
                offsetAlongEdgeM: 0,
                widthM: r.widthM,
                slopeRatio: r.slopeRatio,
                maxRisePerRunM: r.maxRisePerRunM,
                intermediateLandingM: r.intermediateLandingM,
                bottomLandingM: r.bottomLandingM,
                curbHeightM: r.curbHeightM,
                handrails: r.handrails,
              }
            : r,
        );
        applyVenuePatch({ ramps: next }, `Reattached "${item.label}" to ${targetDeck.name}.`);
      }
      return;
    }
    // Convert to free-standing
    if (item.kind === 'stair') {
      const next = stairs.map((s) =>
        s.id === item.id
          ? {
              id: s.id,
              label: s.label,
              origin: { x: 0, y: 0, z: Number((rig.stageDepth * 0.5 + 2).toFixed(2)) },
              yawDeg: 0,
              topY: Number(Math.max(0.8, rig.stageHeight).toFixed(2)),
              topLandingM: 1.2,
              widthM: s.widthM,
              maxRiserM: s.maxRiserM,
              treadDepthM: s.treadDepthM,
              handrails: s.handrails,
            }
          : s,
      );
      applyVenuePatch({ stairs: next }, `Converted "${item.label}" to free-standing stairs.`);
    } else {
      const next = ramps.map((r) =>
        r.id === item.id
          ? {
              id: r.id,
              label: r.label,
              origin: { x: 0, y: 0, z: Number((rig.stageDepth * 0.5 + 4).toFixed(2)) },
              yawDeg: 0,
              topY: Number(Math.max(0.6, rig.stageHeight).toFixed(2)),
              widthM: r.widthM,
              slopeRatio: r.slopeRatio,
              maxRisePerRunM: r.maxRisePerRunM,
              intermediateLandingM: r.intermediateLandingM,
              topLandingM: 1.5,
              bottomLandingM: r.bottomLandingM ?? 1.5,
              curbHeightM: r.curbHeightM,
              handrails: r.handrails,
            }
          : r,
      );
      applyVenuePatch({ ramps: next }, `Converted "${item.label}" to free-standing ramp.`);
    }
  };

  const addDrape = (kind: VenueDrapeKind) => {
    if (drapes.length >= VENUE_V4_LIMITS.MAX_DRAPES) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_DRAPES} drapes reached.`);
      return;
    }
    const created = createDefaultVenueDrape(rig, collectUsedIds(rig, stage), kind, drapes.length);
    applyVenuePatch({ drapes: [...drapes, created] }, `Added "${created.label}".`);
  };

  const updateDrape = (id: string, patch: Partial<VenueDrape>) => {
    const next = drapes.map((d) => {
      if (d.id !== id) return d;
      const merged = { ...d, ...patch };
      // Keep fabric & curveDepthM valid when kind changes
      if (patch.kind && patch.kind !== d.kind) {
        const validFabrics = DRAPE_FABRICS_BY_KIND[patch.kind].map((f) => f.value);
        if (!merged.fabric || !validFabrics.includes(merged.fabric)) {
          merged.fabric = resolveDrapeFabric(patch.kind);
          merged.color = DRAPE_DEFAULT_COLORS[merged.fabric];
        }
        if (patch.kind !== 'cyclorama' && patch.kind !== 'backdrop') {
          delete merged.curveDepthM;
        }
      }
      return merged;
    });
    applyVenuePatch({ drapes: next });
  };

  const removeDrape = (id: string) => {
    const next = drapes.filter((d) => d.id !== id);
    applyVenuePatch({ drapes: next.length ? next : undefined }, 'Removed drape.');
  };

  const resolvedStairMap = useMemo(() => new Map(report.stairs.map((s) => [s.id, s])), [report.stairs]);
  const resolvedRampMap = useMemo(() => new Map(report.ramps.map((r) => [r.id, r])), [report.ramps]);

  return (
    <div className="sd-venue-editor" data-testid="venue-access-drapes-editor">
      <div className="sd-venue-header">
        <strong>Access &amp; Soft Goods (V5)</strong>
        <span className="sd-muted">
          {stairs.length} stair{stairs.length === 1 ? '' : 's'} · {ramps.length} ramp{ramps.length === 1 ? '' : 's'} · {drapes.length} drape{drapes.length === 1 ? '' : 's'}
        </span>
      </div>

      {error && (
        <p className="sd-venue-error" role="alert" data-testid="venue-access-error">
          {error}
        </p>
      )}

      <div className="sd-venue-card">
        <label className="sd-checkbox">
          <input
            type="checkbox"
            data-testid="venue-replace-auto-access"
            checked={replaceAutoAccess}
            onChange={(e) => applyVenuePatch({ replaceAutoAccess: e.target.checked || undefined }, e.target.checked ? 'Replaced automatic deck stairs.' : 'Restored automatic deck stairs.')}
          />
          <span>Replace automatic deck stairs</span>
        </label>
        <p className="sd-note">{report.planningNote}</p>
      </div>

      {report.unresolved.length > 0 && (
        <div className="sd-venue-card" data-testid="venue-access-unresolved">
          <strong>Unresolved Deck References ({report.unresolved.length})</strong>
          {report.unresolved.map((u) => (
            <div key={u.id} className="sd-venue-opening">
              <div className="sd-venue-header">
                <span>{u.label}</span>
              </div>
              <p className="sd-note">{u.reason}</p>
              <div className="sd-venue-actions">
                <button type="button" onClick={() => repairUnresolved(u, 'reattach')}>Reattach</button>
                <button type="button" onClick={() => repairUnresolved(u, 'fixed')}>Convert to fixed</button>
                <button type="button" className="sd-danger" onClick={() => repairUnresolved(u, 'delete')}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {report.conflicts.length > 0 && (
        <div className="sd-venue-card" data-testid="venue-access-conflicts">
          <strong>Landing &amp; Clear-Width Competition ({report.conflicts.length})</strong>
          <ul className="sd-sl-list">
            {report.conflicts.map((c, idx) => (
              <li key={`${c.accessId}-${c.code}-${idx}`} className="sd-sl-row is-grazing" data-testid={`access-conflict-${c.code}`}>
                <span className="sd-sl-badge">{c.code}</span>
                <span className="sd-note">{c.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Parametric Stairs */}
      <div className="sd-venue-card">
        <div className="sd-venue-header">
          <strong>Stairs ({stairs.length}/{VENUE_V4_LIMITS.MAX_STAIRS})</strong>
        </div>
        <div className="sd-venue-actions">
          <button type="button" data-testid="venue-add-deck-stair" onClick={() => addStair('deck')} disabled={!platforms.length}>
            + Deck stair
          </button>
          <button type="button" data-testid="venue-add-free-stair" onClick={() => addStair('free')}>
            + Free-standing stair
          </button>
        </div>
        {stairs.map((st, idx) => {
          const res = resolvedStairMap.get(st.id);
          return (
            <div key={st.id} className="sd-venue-opening" data-testid={`venue-stair-${idx}`}>
              <div className="sd-venue-header">
                <span>{st.label}</span>
                <button type="button" className="sd-danger" onClick={() => removeStair(st.id)}>Delete</button>
              </div>
              {res && (
                <p className="sd-note">
                  {res.risers} risers @ {(res.actualRiserM * 1000).toFixed(0)} mm · run {res.runM.toFixed(2)} m · rise {res.riseM.toFixed(2)} m
                </p>
              )}
              <label className="sd-field">
                <span>Label</span>
                <input
                  type="text"
                  aria-label={`Stair ${idx + 1} label`}
                  maxLength={120}
                  value={st.label}
                  onChange={(e) => { if (e.target.value.trim()) updateStair(st.id, { label: e.target.value }); }}
                />
              </label>
              {st.deckId !== undefined ? (
                <div className="sd-venue-grid-2">
                  <label className="sd-field">
                    <span>Host deck</span>
                    <select
                      aria-label={`Stair ${idx + 1} deck`}
                      value={st.deckId}
                      onChange={(e) => updateStair(st.id, { deckId: e.target.value })}
                    >
                      {platforms.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                      {!platforms.some((p) => p.id === st.deckId) && (
                        <option value={st.deckId}>{st.deckId} (missing)</option>
                      )}
                    </select>
                  </label>
                  <label className="sd-field">
                    <span>Edge</span>
                    <select
                      aria-label={`Stair ${idx + 1} edge`}
                      value={st.edge ?? 'front'}
                      onChange={(e) => updateStair(st.id, { edge: e.target.value as VenueAccessEdge })}
                    >
                      {DECK_EDGES.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
                    </select>
                  </label>
                  <AdNumInput label={`Stair ${idx + 1} offset`} value={st.offsetAlongEdgeM ?? 0} min={-50} max={50} onCommit={(offsetAlongEdgeM) => updateStair(st.id, { offsetAlongEdgeM })} />
                  <AdNumInput label={`Stair ${idx + 1} width`} value={st.widthM} min={0.6} max={6} onCommit={(widthM) => updateStair(st.id, { widthM })} />
                </div>
              ) : (
                <div className="sd-venue-grid-2">
                  <AdNumInput label={`Stair ${idx + 1} X`} value={st.origin?.x ?? 0} min={-150} max={150} onCommit={(x) => updateStair(st.id, { origin: { ...(st.origin ?? { x: 0, y: 0, z: 0 }), x } })} />
                  <AdNumInput label={`Stair ${idx + 1} Z`} value={st.origin?.z ?? 0} min={-150} max={150} onCommit={(z) => updateStair(st.id, { origin: { ...(st.origin ?? { x: 0, y: 0, z: 0 }), z } })} />
                  <AdNumInput label={`Stair ${idx + 1} bottom Y`} value={st.origin?.y ?? 0} min={0} max={20} onCommit={(y) => updateStair(st.id, { origin: { ...(st.origin ?? { x: 0, y: 0, z: 0 }), y } })} />
                  <AdNumInput label={`Stair ${idx + 1} top Y`} value={st.topY ?? 1.2} min={0.15} max={25} onCommit={(topY) => updateStair(st.id, { topY })} />
                  <AdNumInput label={`Stair ${idx + 1} yaw`} value={st.yawDeg ?? 0} min={-180} max={180} unit="°" onCommit={(yawDeg) => updateStair(st.id, { yawDeg })} />
                  <AdNumInput label={`Stair ${idx + 1} top landing`} value={st.topLandingM ?? 0} min={0} max={6} onCommit={(topLandingM) => updateStair(st.id, { topLandingM: topLandingM > 0 ? topLandingM : undefined })} />
                  <AdNumInput label={`Stair ${idx + 1} width`} value={st.widthM} min={0.6} max={6} onCommit={(widthM) => updateStair(st.id, { widthM })} />
                </div>
              )}
              <div className="sd-venue-grid-2">
                <AdNumInput label={`Stair ${idx + 1} max riser`} value={st.maxRiserM ?? 0.18} min={0.1} max={0.25} onCommit={(maxRiserM) => updateStair(st.id, { maxRiserM })} />
                <AdNumInput label={`Stair ${idx + 1} tread`} value={st.treadDepthM ?? 0.28} min={0.2} max={0.45} onCommit={(treadDepthM) => updateStair(st.id, { treadDepthM })} />
                <label className="sd-field">
                  <span>Handrails</span>
                  <select
                    aria-label={`Stair ${idx + 1} handrails`}
                    value={st.handrails ?? 'both'}
                    onChange={(e) => updateStair(st.id, { handrails: e.target.value as VenueHandrails })}
                  >
                    {HANDRAIL_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {/* Straight Ramps */}
      <div className="sd-venue-card">
        <div className="sd-venue-header">
          <strong>Straight Ramps ({ramps.length}/{VENUE_V4_LIMITS.MAX_RAMPS})</strong>
        </div>
        <div className="sd-venue-actions">
          <button type="button" data-testid="venue-add-deck-ramp" onClick={() => addRamp('deck')} disabled={!platforms.length}>
            + Deck ramp
          </button>
          <button type="button" data-testid="venue-add-free-ramp" onClick={() => addRamp('free')}>
            + Free-standing ramp
          </button>
        </div>
        {ramps.map((rm, idx) => {
          const res = resolvedRampMap.get(rm.id);
          return (
            <div key={rm.id} className="sd-venue-opening" data-testid={`venue-ramp-${idx}`}>
              <div className="sd-venue-header">
                <span>{rm.label}</span>
                <button type="button" className="sd-danger" onClick={() => removeRamp(rm.id)}>Delete</button>
              </div>
              {res && (
                <p className="sd-note">
                  1:{res.slopeRatio} · slope run {res.totalSlopeRunM.toFixed(2)} m · total {res.totalLengthM.toFixed(2)} m ({res.segments.filter((s) => s.kind === 'slope').length} flight{res.segments.filter((s) => s.kind === 'slope').length === 1 ? '' : 's'})
                </p>
              )}
              <label className="sd-field">
                <span>Label</span>
                <input
                  type="text"
                  aria-label={`Ramp ${idx + 1} label`}
                  maxLength={120}
                  value={rm.label}
                  onChange={(e) => { if (e.target.value.trim()) updateRamp(rm.id, { label: e.target.value }); }}
                />
              </label>
              {rm.deckId !== undefined ? (
                <div className="sd-venue-grid-2">
                  <label className="sd-field">
                    <span>Host deck</span>
                    <select
                      aria-label={`Ramp ${idx + 1} deck`}
                      value={rm.deckId}
                      onChange={(e) => updateRamp(rm.id, { deckId: e.target.value })}
                    >
                      {platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <label className="sd-field">
                    <span>Edge</span>
                    <select
                      aria-label={`Ramp ${idx + 1} edge`}
                      value={rm.edge ?? 'left'}
                      onChange={(e) => updateRamp(rm.id, { edge: e.target.value as VenueAccessEdge })}
                    >
                      {DECK_EDGES.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
                    </select>
                  </label>
                  <AdNumInput label={`Ramp ${idx + 1} offset`} value={rm.offsetAlongEdgeM ?? 0} min={-50} max={50} onCommit={(offsetAlongEdgeM) => updateRamp(rm.id, { offsetAlongEdgeM })} />
                  <AdNumInput label={`Ramp ${idx + 1} width`} value={rm.widthM} min={0.9} max={6} onCommit={(widthM) => updateRamp(rm.id, { widthM })} />
                </div>
              ) : (
                <div className="sd-venue-grid-2">
                  <AdNumInput label={`Ramp ${idx + 1} X`} value={rm.origin?.x ?? 0} min={-150} max={150} onCommit={(x) => updateRamp(rm.id, { origin: { ...(rm.origin ?? { x: 0, y: 0, z: 0 }), x } })} />
                  <AdNumInput label={`Ramp ${idx + 1} Z`} value={rm.origin?.z ?? 0} min={-150} max={150} onCommit={(z) => updateRamp(rm.id, { origin: { ...(rm.origin ?? { x: 0, y: 0, z: 0 }), z } })} />
                  <AdNumInput label={`Ramp ${idx + 1} bottom Y`} value={rm.origin?.y ?? 0} min={0} max={20} onCommit={(y) => updateRamp(rm.id, { origin: { ...(rm.origin ?? { x: 0, y: 0, z: 0 }), y } })} />
                  <AdNumInput label={`Ramp ${idx + 1} top Y`} value={rm.topY ?? 1.2} min={0.1} max={25} onCommit={(topY) => updateRamp(rm.id, { topY })} />
                  <AdNumInput label={`Ramp ${idx + 1} yaw`} value={rm.yawDeg ?? 0} min={-180} max={180} unit="°" onCommit={(yawDeg) => updateRamp(rm.id, { yawDeg })} />
                  <AdNumInput label={`Ramp ${idx + 1} width`} value={rm.widthM} min={0.9} max={6} onCommit={(widthM) => updateRamp(rm.id, { widthM })} />
                </div>
              )}
              <div className="sd-venue-grid-2">
                <AdNumInput label={`Ramp ${idx + 1} slope ratio`} value={rm.slopeRatio} min={6} max={20} unit=":1" onCommit={(slopeRatio) => updateRamp(rm.id, { slopeRatio })} />
                <AdNumInput label={`Ramp ${idx + 1} max rise/run`} value={rm.maxRisePerRunM ?? 0.75} min={0.3} max={4} onCommit={(maxRisePerRunM) => updateRamp(rm.id, { maxRisePerRunM })} />
                <AdNumInput label={`Ramp ${idx + 1} mid landing`} value={rm.intermediateLandingM ?? 1.5} min={0} max={6} onCommit={(intermediateLandingM) => updateRamp(rm.id, { intermediateLandingM: intermediateLandingM > 0 ? intermediateLandingM : undefined })} />
                <AdNumInput label={`Ramp ${idx + 1} bottom landing`} value={rm.bottomLandingM ?? 1.5} min={0} max={6} onCommit={(bottomLandingM) => updateRamp(rm.id, { bottomLandingM: bottomLandingM > 0 ? bottomLandingM : undefined })} />
                <label className="sd-field">
                  <span>Handrails</span>
                  <select
                    aria-label={`Ramp ${idx + 1} handrails`}
                    value={rm.handrails ?? 'both'}
                    onChange={(e) => updateRamp(rm.id, { handrails: e.target.value as VenueHandrails })}
                  >
                    {HANDRAIL_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {/* Soft-Goods Drapes */}
      <div className="sd-venue-card">
        <div className="sd-venue-header">
          <strong>Soft-Goods Drapes ({drapes.length}/{VENUE_V4_LIMITS.MAX_DRAPES})</strong>
        </div>
        <div className="sd-venue-actions">
          <button type="button" data-testid="venue-add-drape-backdrop" onClick={() => addDrape('backdrop')}>+ Backdrop</button>
          <button type="button" data-testid="venue-add-drape-leg" onClick={() => addDrape('leg')}>+ Leg</button>
          <button type="button" data-testid="venue-add-drape-cyc" onClick={() => addDrape('cyclorama')}>+ Cyclorama</button>
          <button type="button" data-testid="venue-add-drape-scrim" onClick={() => addDrape('scrim')}>+ Scrim</button>
        </div>
        {drapes.map((dr, idx) => {
          const effFabric = resolveDrapeFabric(dr.kind, dr.fabric);
          const effOccludes = drapeOccludesSightlines(dr.kind, dr.fabric, dr.occludesSightlines);
          const chordLen = Math.hypot(dr.x2 - dr.x1, dr.z2 - dr.z1);
          const maxCurve = Number(Math.max(0, chordLen * 0.5 - 0.01).toFixed(2));
          return (
            <div key={dr.id} className="sd-venue-opening" data-testid={`venue-drape-${idx}`}>
              <div className="sd-venue-header">
                <span>{dr.label}</span>
                <button type="button" className="sd-danger" onClick={() => removeDrape(dr.id)}>Delete</button>
              </div>
              <label className="sd-field">
                <span>Label</span>
                <input
                  type="text"
                  aria-label={`Drape ${idx + 1} label`}
                  maxLength={120}
                  value={dr.label}
                  onChange={(e) => { if (e.target.value.trim()) updateDrape(dr.id, { label: e.target.value }); }}
                />
              </label>
              <div className="sd-venue-grid-2">
                <label className="sd-field">
                  <span>Kind</span>
                  <select
                    aria-label={`Drape ${idx + 1} kind`}
                    value={dr.kind}
                    onChange={(e) => updateDrape(dr.id, { kind: e.target.value as VenueDrapeKind })}
                  >
                    <option value="backdrop">Backdrop</option>
                    <option value="leg">Leg</option>
                    <option value="border">Border</option>
                    <option value="traveler">Traveler</option>
                    <option value="masking">Masking</option>
                    <option value="cyclorama">Cyclorama</option>
                    <option value="scrim">Scrim</option>
                  </select>
                </label>
                <label className="sd-field">
                  <span>Fabric</span>
                  <select
                    aria-label={`Drape ${idx + 1} fabric`}
                    value={effFabric}
                    onChange={(e) => updateDrape(dr.id, { fabric: e.target.value as VenueDrapeFabric })}
                  >
                    {DRAPE_FABRICS_BY_KIND[dr.kind].map((f) => (
                      <option key={f.value} value={f.value}>{f.label}</option>
                    ))}
                  </select>
                </label>
                <AdNumInput label={`Drape ${idx + 1} X1`} value={dr.x1} min={-150} max={150} onCommit={(x1) => updateDrape(dr.id, { x1 })} />
                <AdNumInput label={`Drape ${idx + 1} Z1`} value={dr.z1} min={-150} max={150} onCommit={(z1) => updateDrape(dr.id, { z1 })} />
                <AdNumInput label={`Drape ${idx + 1} X2`} value={dr.x2} min={-150} max={150} onCommit={(x2) => updateDrape(dr.id, { x2 })} />
                <AdNumInput label={`Drape ${idx + 1} Z2`} value={dr.z2} min={-150} max={150} onCommit={(z2) => updateDrape(dr.id, { z2 })} />
                <AdNumInput label={`Drape ${idx + 1} bottom Y`} value={dr.bottomY} min={0} max={40} onCommit={(bottomY) => updateDrape(dr.id, { bottomY })} />
                <AdNumInput label={`Drape ${idx + 1} height`} value={dr.heightM} min={0.5} max={30} onCommit={(heightM) => updateDrape(dr.id, { heightM })} />
                <AdNumInput label={`Drape ${idx + 1} fullness`} value={dr.fullness ?? 1.5} min={1.0} max={2.5} unit="×" onCommit={(fullness) => updateDrape(dr.id, { fullness })} />
                {(dr.kind === 'cyclorama' || dr.kind === 'backdrop') && (
                  <AdNumInput label={`Drape ${idx + 1} curve depth`} value={dr.curveDepthM ?? 0} min={0} max={Math.max(0, maxCurve)} onCommit={(curveDepthM) => updateDrape(dr.id, { curveDepthM: curveDepthM > 0 ? curveDepthM : undefined })} />
                )}
                <label className="sd-field">
                  <span>Color</span>
                  <input
                    type="color"
                    aria-label={`Drape ${idx + 1} color`}
                    value={dr.color ?? DRAPE_DEFAULT_COLORS[effFabric]}
                    onChange={(e) => updateDrape(dr.id, { color: e.target.value })}
                  />
                </label>
              </div>
              <label className="sd-checkbox">
                <input
                  type="checkbox"
                  checked={effOccludes}
                  onChange={(e) => updateDrape(dr.id, { occludesSightlines: e.target.checked })}
                />
                <span>Occludes sightlines (never affects Measure or Laser Safety)</span>
              </label>
            </div>
          );
        })}
      </div>
    </div>
  );
}
