import { useEffect, useMemo, useState } from 'react';
import type { RigConfig } from '../types/show';
import type {
  VenueArchitecture,
  VenueCeiling,
  VenueOpeningKind,
  VenueShell,
  VenueWallMaterial,
  VenueWallOpening,
  VenueWallSegment,
} from '../types/venueTypes';
import type { NativeStage } from '../data/showFile';
import type { CrowdLayout } from '../data/crowdPlacement';
import { ensureNativeStage, layoutObjects, pruneNativeStage, pruneVenueArchitecture } from '../data/studioGeometry';
import { computeVenueBounds } from '../data/venueBounds';
import {
  allocateVenueUuid,
  createRectangularRoomShell,
  inferCeilingBoundsFromWalls,
  validateVenueSchema,
  VENUE_V4_LIMITS,
  VENUE_WALL_MATERIALS,
  wallLength,
} from '../data/venueArchitecture';

const OPENING_KINDS: ReadonlyArray<{ value: VenueOpeningKind; label: string }> = [
  { value: 'single_door', label: 'Single door' },
  { value: 'double_door', label: 'Double door' },
  { value: 'loading_door', label: 'Loading door' },
  { value: 'opening', label: 'Opening' },
];

const MATERIAL_LABELS: Readonly<Record<VenueWallMaterial, string>> = {
  plaster: 'Plaster',
  concrete: 'Concrete',
  acoustic: 'Acoustic panel',
  dark: 'Dark matte',
  wood: 'Wood',
};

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
  for (const w of stage?.venue?.shell?.walls ?? []) {
    ids.add(w.id.toUpperCase());
    for (const op of w.openings ?? []) ids.add(op.id.toUpperCase());
  }
  for (const b of stage?.venue?.seating?.blocks ?? []) {
    ids.add(b.id.toUpperCase());
    for (const a of b.aisles ?? []) ids.add(a.id.toUpperCase());
    for (const s of b.wheelchairSpots ?? []) ids.add(s.id.toUpperCase());
  }
  return ids;
}

function NumInput({
  label,
  value,
  min,
  max,
  step = 0.1,
  unit = 'm',
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onCommit: (next: number) => void;
}) {
  const [text, setText] = useState(String(Number(value.toFixed(3))));
  useEffect(() => {
    setText(String(Number(value.toFixed(3))));
  }, [value]);

  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setText(String(Number(value.toFixed(3))));
      return;
    }
    const clamped = Math.max(min, Math.min(max, Math.round(parsed * 1000) / 1000));
    setText(String(clamped));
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
          step={step}
          value={text}
          onChange={(e) => {
            const raw = e.target.value;
            setText(raw);
            const parsed = Number(raw);
            if (raw !== '' && raw !== '-' && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
              const rounded = Math.round(parsed * 1000) / 1000;
              if (rounded !== value) onCommit(rounded);
            }
          }}
          onBlur={(e) => commit(e.target.value)}
        />
        {unit && <span>{unit}</span>}
      </div>
    </label>
  );
}

export interface VenueShellEditorProps {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  selectedWallId: string | null;
  onSelectWall: (id: string | null) => void;
  onCommitStage: (nextStage: NativeStage | undefined) => void;
  onStatus?: (msg: string) => void;
}

export function VenueShellEditor({
  rig,
  stage,
  crowd,
  selectedWallId,
  onSelectWall,
  onCommitStage,
  onStatus,
}: VenueShellEditorProps) {
  const [error, setError] = useState<string | null>(null);
  const shell = stage?.venue?.shell;
  const walls = shell?.walls ?? [];
  const ceiling = shell?.ceiling;
  const selectedWall = useMemo(
    () => (selectedWallId ? walls.find((w) => w.id === selectedWallId) ?? null : null),
    [selectedWallId, walls],
  );

  const applyShell = (nextShell: VenueShell | undefined, statusMsg?: string): boolean => {
    const nextVenue: VenueArchitecture | undefined = pruneVenueArchitecture({
      ...(stage?.venue ?? {}),
      shell: nextShell,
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
        setError(err instanceof Error ? err.message : 'Invalid venue shell edit.');
        return false;
      }
    }
    setError(null);
    onCommitStage(pruned);
    if (statusMsg) onStatus?.(statusMsg);
    return true;
  };

  const createRoomShell = () => {
    const bounds = computeVenueBounds(rig);
    const halfW = bounds.hasPhysicalWalls ? Math.min(bounds.halfWidth, 35) : Math.max(12, rig.stageWidth / 2 + 6);
    const minZ = bounds.hasPhysicalWalls ? Math.max(bounds.backZ, -35) : -(rig.stageDepth / 2 + 4);
    const maxZ = bounds.hasPhysicalWalls ? Math.min(bounds.rearZ, 35) : rig.stageDepth / 2 + 16;
    const heightM = bounds.ceilingY ?? 10;
    const nextShell = createRectangularRoomShell({
      minX: -halfW,
      maxX: halfW,
      minZ,
      maxZ,
      heightM,
      replaceProcedural: shell?.replaceProcedural ?? bounds.hasPhysicalWalls,
      usedIds: collectUsedIds(rig, stage),
    });
    if (applyShell(nextShell, 'Created 4-wall room shell with rear doors and ceiling.')) {
      onSelectWall(nextShell.walls?.[0]?.id ?? null);
    }
  };

  const addWall = () => {
    if (walls.length >= VENUE_V4_LIMITS.MAX_WALLS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_WALLS} venue walls reached.`);
      return;
    }
    const id = allocateVenueUuid(collectUsedIds(rig, stage));
    const zPos = Math.min(VENUE_V4_LIMITS.COORD_MAX - 1, Math.round((rig.stageDepth / 2 + 6 + walls.length * 1.5) * 100) / 100);
    const newWall: VenueWallSegment = {
      id,
      label: `Wall ${walls.length + 1}`,
      x1: -6,
      z1: zPos,
      x2: 6,
      z2: zPos,
      baseY: 0,
      height: 6,
      thickness: VENUE_V4_LIMITS.DEFAULT_WALL_THICKNESS,
      material: 'plaster',
    };
    const nextShell: VenueShell = {
      ...(shell ?? {}),
      walls: [...walls, newWall],
    };
    if (applyShell(nextShell, `Added ${newWall.label}.`)) {
      onSelectWall(id);
    }
  };

  const updateWall = (wallId: string, patch: Partial<VenueWallSegment>) => {
    const nextWalls = walls.map((w) => (w.id === wallId ? { ...w, ...patch } : w));
    applyShell({ ...(shell ?? {}), walls: nextWalls });
  };

  const deleteWall = (wallId: string) => {
    const nextWalls = walls.filter((w) => w.id !== wallId);
    const nextShell: VenueShell = { ...(shell ?? {}) };
    if (nextWalls.length) nextShell.walls = nextWalls;
    else delete nextShell.walls;
    if (applyShell(nextShell, 'Removed venue wall.')) {
      onSelectWall(nextWalls[0]?.id ?? null);
    }
  };

  const addOpening = (wall: VenueWallSegment) => {
    const len = wallLength(wall);
    const existing = wall.openings ?? [];
    if (existing.length >= VENUE_V4_LIMITS.MAX_OPENINGS_PER_WALL) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_OPENINGS_PER_WALL} openings per wall.`);
      return;
    }
    const widthM = Math.min(2.0, Math.max(0.8, Math.round((len * 0.25) * 100) / 100));
    const heightM = Math.min(2.4, Math.max(0.8, Math.round((wall.height - 0.4) * 100) / 100));
    if (len < widthM + 0.05 || wall.height < heightM) {
      setError('Wall is too small for a door opening.');
      return;
    }
    // Find the first non-overlapping startOffsetM (preferring wall centre first).
    const sorted = [...existing].sort((a, b) => a.startOffsetM - b.startOffsetM);
    const candidates = [Math.max(0, Math.round(((len - widthM) * 0.5) * 100) / 100), 0];
    for (const op of sorted) {
      candidates.push(Math.round((op.startOffsetM + op.widthM + 0.1) * 100) / 100);
    }
    const chosen = candidates.find((start) => {
      if (start < 0 || start + widthM > len + 1e-6) return false;
      return sorted.every((op) => start + widthM <= op.startOffsetM + 1e-5 || start >= op.startOffsetM + op.widthM - 1e-5);
    });
    if (chosen === undefined) {
      setError('No open wall span left for another door opening.');
      return;
    }
    const op: VenueWallOpening = {
      id: allocateVenueUuid(collectUsedIds(rig, stage)),
      kind: widthM >= 1.6 ? 'double_door' : 'single_door',
      startOffsetM: chosen,
      widthM,
      heightM,
      sillM: 0,
      label: `Door ${existing.length + 1}`,
    };
    updateWall(wall.id, { openings: [...existing, op] });
    onStatus?.(`Added ${op.label} to ${wall.label || 'wall'}.`);
  };

  const updateOpening = (wall: VenueWallSegment, openingId: string, patch: Partial<VenueWallOpening>) => {
    const nextOpenings = (wall.openings ?? []).map((op) => (op.id === openingId ? { ...op, ...patch } : op));
    updateWall(wall.id, { openings: nextOpenings });
  };

  const removeOpening = (wall: VenueWallSegment, openingId: string) => {
    const nextOpenings = (wall.openings ?? []).filter((op) => op.id !== openingId);
    const nextWalls = walls.map((w) => {
      if (w.id !== wall.id) return w;
      if (nextOpenings.length) return { ...w, openings: nextOpenings };
      const { openings: _drop, ...rest } = w;
      return rest;
    });
    applyShell({ ...(shell ?? {}), walls: nextWalls }, 'Removed wall opening.');
  };

  const toggleCeiling = (enabled: boolean) => {
    if (!enabled) {
      if (!shell) return;
      const { ceiling: _drop, ...rest } = shell;
      applyShell(rest, 'Removed authored ceiling.');
      return;
    }
    const inferred = inferCeilingBoundsFromWalls(walls);
    const bounds = computeVenueBounds(rig);
    const nextCeiling: VenueCeiling = inferred
      ? { ...inferred, material: 'dark' }
      : {
          heightM: bounds.ceilingY ?? 10,
          minX: bounds.hasPhysicalWalls ? -Math.min(bounds.halfWidth, 35) : -12,
          maxX: bounds.hasPhysicalWalls ? Math.min(bounds.halfWidth, 35) : 12,
          minZ: bounds.hasPhysicalWalls ? Math.max(bounds.backZ, -35) : -8,
          maxZ: bounds.hasPhysicalWalls ? Math.min(bounds.rearZ, 35) : 16,
          material: 'dark',
        };
    applyShell({ ...(shell ?? {}), ceiling: nextCeiling }, 'Enabled authored ceiling.');
  };

  const updateCeiling = (patch: Partial<VenueCeiling>) => {
    if (!ceiling) return;
    applyShell({ ...(shell ?? {}), ceiling: { ...ceiling, ...patch } });
  };

  const fitCeilingToWalls = () => {
    const inferred = inferCeilingBoundsFromWalls(walls);
    if (!inferred) {
      setError('Add at least two walls spanning X and Z to fit ceiling bounds.');
      return;
    }
    applyShell({
      ...(shell ?? {}),
      ceiling: { ...inferred, heightM: ceiling?.heightM ?? inferred.heightM, material: ceiling?.material ?? 'dark' },
    }, 'Fitted ceiling bounds to authored walls.');
  };

  const clearShell = () => {
    if (applyShell(undefined, 'Cleared authored venue shell.')) {
      onSelectWall(null);
    }
  };

  const totalOpenings = walls.reduce((sum, w) => sum + (w.openings?.length ?? 0), 0);

  return (
    <section className="sd-venue-shell" aria-label="Venue shell" data-testid="venue-shell-editor">
      <div className="sd-venue-header">
        <strong>Venue shell</strong>
        <span className="sd-note">
          {walls.length} wall{walls.length === 1 ? '' : 's'} · {totalOpenings} opening{totalOpenings === 1 ? '' : 's'}
          {ceiling ? ` · Ceiling ${ceiling.heightM} m` : ''}
        </span>
      </div>

      <div className="sd-venue-actions">
        <button type="button" onClick={createRoomShell} data-testid="venue-create-room">
          Create room shell
        </button>
        <button type="button" onClick={addWall} data-testid="venue-add-wall">
          Add wall
        </button>
        {(walls.length > 0 || ceiling || shell?.replaceProcedural) && (
          <button type="button" className="sd-delete" onClick={clearShell} data-testid="venue-clear-shell">
            Clear shell
          </button>
        )}
      </div>

      <label className="sd-check">
        <input
          type="checkbox"
          aria-label="Replace procedural venue shell"
          data-testid="venue-replace-procedural"
          checked={shell?.replaceProcedural === true}
          onChange={(e) => {
            const nextShell: VenueShell = { ...(shell ?? {}) };
            if (e.target.checked) nextShell.replaceProcedural = true;
            else delete nextShell.replaceProcedural;
            applyShell(nextShell);
          }}
        />
        <span>Replace procedural shell</span>
      </label>

      {error && (
        <p className="sd-venue-error" role="alert" data-testid="venue-shell-error">
          {error}
        </p>
      )}

      {walls.length > 0 && (
        <div className="sd-venue-wall-list" role="list" aria-label="Authored venue walls">
          {walls.map((w, idx) => {
            const active = w.id === selectedWall?.id;
            const len = wallLength(w);
            return (
              <button
                key={w.id}
                type="button"
                role="listitem"
                aria-pressed={active}
                data-testid={`venue-wall-item-${idx}`}
                className={`sd-venue-wall-item${active ? ' is-selected' : ''}`}
                onClick={() => onSelectWall(active ? null : w.id)}
              >
                <span>{w.label?.trim() || `Wall ${idx + 1}`}</span>
                <small>
                  {len.toFixed(1)} m × {w.height.toFixed(1)} m
                  {w.openings?.length ? ` · ${w.openings.length} door${w.openings.length === 1 ? '' : 's'}` : ''}
                </small>
              </button>
            );
          })}
        </div>
      )}

      {selectedWall && (
        <div className="sd-venue-selected" data-testid="venue-wall-inspector">
          <div className="sd-venue-subheader">
            <strong>{selectedWall.label?.trim() || 'Selected wall'}</strong>
            <span className="sd-note">Length {wallLength(selectedWall).toFixed(2)} m</span>
          </div>
          <label className="sd-field">
            <span>Wall label</span>
            <input
              type="text"
              aria-label="Wall label"
              maxLength={120}
              value={selectedWall.label ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                updateWall(selectedWall.id, { label: v.trim() ? v : undefined });
              }}
            />
          </label>
          <div className="sd-fields">
            <NumInput label="Wall X1" value={selectedWall.x1} min={-70} max={70} onCommit={(x1) => updateWall(selectedWall.id, { x1 })} />
            <NumInput label="Wall Z1" value={selectedWall.z1} min={-70} max={70} onCommit={(z1) => updateWall(selectedWall.id, { z1 })} />
            <NumInput label="Wall X2" value={selectedWall.x2} min={-70} max={70} onCommit={(x2) => updateWall(selectedWall.id, { x2 })} />
            <NumInput label="Wall Z2" value={selectedWall.z2} min={-70} max={70} onCommit={(z2) => updateWall(selectedWall.id, { z2 })} />
            <NumInput label="Wall base Y" value={selectedWall.baseY ?? 0} min={0} max={40} onCommit={(baseY) => updateWall(selectedWall.id, { baseY })} />
            <NumInput label="Wall height" value={selectedWall.height} min={0.5} max={40} onCommit={(height) => updateWall(selectedWall.id, { height })} />
            <NumInput
              label="Wall thickness"
              value={selectedWall.thickness ?? VENUE_V4_LIMITS.DEFAULT_WALL_THICKNESS}
              min={0.05}
              max={3}
              step={0.05}
              onCommit={(thickness) => updateWall(selectedWall.id, { thickness })}
            />
            <label className="sd-field">
              <span>Wall material</span>
              <select
                aria-label="Wall material"
                value={selectedWall.material ?? 'plaster'}
                onChange={(e) => updateWall(selectedWall.id, { material: e.target.value as VenueWallMaterial })}
              >
                {VENUE_WALL_MATERIALS.map((mat) => (
                  <option key={mat} value={mat}>{MATERIAL_LABELS[mat]}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="sd-venue-openings">
            <div className="sd-venue-subheader">
              <strong>Doors &amp; openings</strong>
              <button type="button" onClick={() => addOpening(selectedWall)} data-testid="venue-add-opening">
                Add door
              </button>
            </div>
            {(selectedWall.openings ?? []).map((op, oi) => (
              <div key={op.id} className="sd-venue-opening-card" data-testid={`venue-opening-${oi}`}>
                <div className="sd-venue-subheader">
                  <span>{op.label?.trim() || `Opening ${oi + 1}`}</span>
                  <button type="button" className="sd-delete" onClick={() => removeOpening(selectedWall, op.id)}>
                    Remove
                  </button>
                </div>
                <div className="sd-fields">
                  <label className="sd-field">
                    <span>Opening kind</span>
                    <select
                      aria-label={`Opening ${oi + 1} kind`}
                      value={op.kind}
                      onChange={(e) => updateOpening(selectedWall, op.id, { kind: e.target.value as VenueOpeningKind })}
                    >
                      {OPENING_KINDS.map((k) => (
                        <option key={k.value} value={k.value}>{k.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="sd-field">
                    <span>Opening label</span>
                    <input
                      type="text"
                      aria-label={`Opening ${oi + 1} label`}
                      maxLength={120}
                      value={op.label ?? ''}
                      onChange={(e) => updateOpening(selectedWall, op.id, { label: e.target.value.trim() ? e.target.value : undefined })}
                    />
                  </label>
                  <NumInput
                    label={`Opening ${oi + 1} offset`}
                    value={op.startOffsetM}
                    min={0}
                    max={Math.max(0, wallLength(selectedWall) - op.widthM)}
                    onCommit={(startOffsetM) => updateOpening(selectedWall, op.id, { startOffsetM })}
                  />
                  <NumInput
                    label={`Opening ${oi + 1} width`}
                    value={op.widthM}
                    min={0.5}
                    max={Math.min(20, wallLength(selectedWall))}
                    onCommit={(widthM) => updateOpening(selectedWall, op.id, { widthM })}
                  />
                  <NumInput
                    label={`Opening ${oi + 1} height`}
                    value={op.heightM}
                    min={0.5}
                    max={Math.min(20, selectedWall.height)}
                    onCommit={(heightM) => updateOpening(selectedWall, op.id, { heightM })}
                  />
                  <NumInput
                    label={`Opening ${oi + 1} sill`}
                    value={op.sillM ?? 0}
                    min={0}
                    max={Math.max(0, selectedWall.height - op.heightM)}
                    onCommit={(sillM) => updateOpening(selectedWall, op.id, { sillM })}
                  />
                </div>
              </div>
            ))}
          </div>

          <button type="button" className="sd-delete" onClick={() => deleteWall(selectedWall.id)} data-testid="venue-delete-wall">
            Delete venue wall
          </button>
        </div>
      )}

      <div className="sd-venue-ceiling">
        <label className="sd-check">
          <input
            type="checkbox"
            aria-label="Authored ceiling"
            data-testid="venue-ceiling-toggle"
            checked={ceiling !== undefined}
            onChange={(e) => toggleCeiling(e.target.checked)}
          />
          <span>Authored ceiling</span>
        </label>
        {ceiling && (
          <>
            <div className="sd-fields">
              <NumInput label="Ceiling height" value={ceiling.heightM} min={1.5} max={45} onCommit={(heightM) => updateCeiling({ heightM })} />
              <label className="sd-field">
                <span>Ceiling material</span>
                <select
                  aria-label="Ceiling material"
                  value={ceiling.material ?? 'dark'}
                  onChange={(e) => updateCeiling({ material: e.target.value as VenueWallMaterial })}
                >
                  {VENUE_WALL_MATERIALS.map((mat) => (
                    <option key={mat} value={mat}>{MATERIAL_LABELS[mat]}</option>
                  ))}
                </select>
              </label>
              <NumInput label="Ceiling min X" value={ceiling.minX} min={-70} max={70} onCommit={(minX) => updateCeiling({ minX })} />
              <NumInput label="Ceiling max X" value={ceiling.maxX} min={-70} max={70} onCommit={(maxX) => updateCeiling({ maxX })} />
              <NumInput label="Ceiling min Z" value={ceiling.minZ} min={-70} max={70} onCommit={(minZ) => updateCeiling({ minZ })} />
              <NumInput label="Ceiling max Z" value={ceiling.maxZ} min={-70} max={70} onCommit={(maxZ) => updateCeiling({ maxZ })} />
            </div>
            {walls.length > 0 && (
              <button type="button" onClick={fitCeilingToWalls}>
                Fit ceiling to walls
              </button>
            )}
          </>
        )}
      </div>

      <p className="sd-note">
        Ray proxy: walls occlude Measure rays at authored thickness; openings pass rays as open; lasers are never occluded by walls.
      </p>
    </section>
  );
}
