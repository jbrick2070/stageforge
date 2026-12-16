import { useEffect, useMemo, useState } from 'react';
import type { RigConfig } from '../types/show';
import type {
  VenueAisleKind,
  VenueArchitecture,
  VenueSeating,
  VenueSeatingAisle,
  VenueSeatingBlock,
  VenueSeatingMaterialStyle,
  VenueWheelchairSpot,
} from '../types/venueTypes';
import type { NativeStage } from '../data/showFile';
import { ensureNativeStage, layoutObjects, pruneNativeStage, pruneVenueArchitecture } from '../data/studioGeometry';
import {
  allocateVenueUuid,
  computeSeatingInventory,
  createDefaultSeatingBlock,
  seatingInventoryCsv,
  validateVenueSchema,
  VENUE_V4_LIMITS,
} from '../data/venueArchitecture';

const MATERIAL_STYLES: ReadonlyArray<{ value: VenueSeatingMaterialStyle; label: string }> = [
  { value: 'arena', label: 'Arena (Sprint 88 slate)' },
  { value: 'theatre', label: 'Theatre (Sprint 88 crimson)' },
  { value: 'club', label: 'Club (dark matte)' },
];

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

function SeatNumInput({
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
          step={integer ? 1 : step}
          value={text}
          onChange={(e) => {
            const raw = e.target.value;
            setText(raw);
            const parsed = Number(raw);
            if (raw !== '' && raw !== '-' && Number.isFinite(parsed)) {
              const norm = integer ? Math.round(parsed) : Math.round(parsed * 1000) / 1000;
              if (norm >= min && norm <= max && norm !== value) onCommit(norm);
            }
          }}
          onBlur={(e) => commit(e.target.value)}
        />
        {unit && <span>{unit}</span>}
      </div>
    </label>
  );
}

export interface VenueSeatingEditorProps {
  rig: RigConfig;
  stage?: NativeStage;
  selectedBlockId: string | null;
  onSelectBlock: (id: string | null) => void;
  onCommitStage: (nextStage: NativeStage | undefined) => void;
  onStatus?: (msg: string) => void;
}

export function VenueSeatingEditor({
  rig,
  stage,
  selectedBlockId,
  onSelectBlock,
  onCommitStage,
  onStatus,
}: VenueSeatingEditorProps) {
  const [error, setError] = useState<string | null>(null);
  const [removeRow, setRemoveRow] = useState(1);
  const [removeSeat, setRemoveSeat] = useState(1);

  const seating = stage?.venue?.seating;
  const blocks = seating?.blocks ?? [];
  const inventory = useMemo(() => computeSeatingInventory(seating), [seating]);
  const selectedBlock = useMemo(
    () => (selectedBlockId ? blocks.find((b) => b.id === selectedBlockId) ?? null : null),
    [selectedBlockId, blocks],
  );

  const applySeating = (nextSeating: VenueSeating | undefined, statusMsg?: string): boolean => {
    const nextVenue: VenueArchitecture | undefined = pruneVenueArchitecture({
      ...(stage?.venue ?? {}),
      seating: nextSeating,
    });
    const base = ensureNativeStage(rig, stage);
    const candidate: NativeStage = nextVenue
      ? { ...base, venue: nextVenue }
      : (({ venue: _drop, ...rest }) => rest)(base);
    const pruned = pruneNativeStage(candidate);

    if (pruned?.venue) {
      try {
        validateVenueSchema({ rig, stage: pruned }, (path, msg) => {
          throw new Error(`${path}: ${msg}`);
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Invalid seating edit.');
        return false;
      }
    }
    setError(null);
    onCommitStage(pruned);
    if (statusMsg) onStatus?.(statusMsg);
    return true;
  };

  const addBlock = () => {
    if (blocks.length >= VENUE_V4_LIMITS.MAX_SEATING_BLOCKS) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_SEATING_BLOCKS} seating blocks reached.`);
      return;
    }
    const block = createDefaultSeatingBlock(rig, collectUsedIds(rig, stage), blocks.length);
    const nextSeating: VenueSeating = {
      ...(seating ?? { blocks: [] }),
      blocks: [...blocks, block],
    };
    if (applySeating(nextSeating, `Added ${block.label}.`)) {
      onSelectBlock(block.id);
    }
  };

  const updateBlock = (blockId: string, patch: Partial<VenueSeatingBlock>) => {
    const nextBlocks = blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b));
    applySeating({ ...(seating ?? { blocks: [] }), blocks: nextBlocks });
  };

  const deleteBlock = (blockId: string) => {
    const nextBlocks = blocks.filter((b) => b.id !== blockId);
    const nextSeating: VenueSeating | undefined = nextBlocks.length || seating?.replaceProcedural
      ? { ...(seating?.replaceProcedural ? { replaceProcedural: true } : {}), blocks: nextBlocks }
      : undefined;
    if (applySeating(nextSeating, 'Removed seating block.')) {
      onSelectBlock(nextBlocks[0]?.id ?? null);
    }
  };

  const clearSeating = () => {
    if (applySeating(undefined, 'Cleared authored seating.')) {
      onSelectBlock(null);
    }
  };

  const addAisle = (block: VenueSeatingBlock, kind: VenueAisleKind) => {
    const existing = block.aisles ?? [];
    if (existing.length >= VENUE_V4_LIMITS.MAX_AISLES_PER_BLOCK) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_AISLES_PER_BLOCK} aisles per block.`);
      return;
    }
    const limitMax = kind === 'vertical' ? block.seatsPerRow - 1 : block.rows - 1;
    if (limitMax < 1) {
      setError(`Need at least 2 ${kind === 'vertical' ? 'seats per row' : 'rows'} to add a ${kind} aisle.`);
      return;
    }
    const usedAfter = new Set(existing.filter((a) => a.kind === kind).map((a) => a.afterIndex));
    const preferred = Math.max(1, Math.min(limitMax, Math.floor((limitMax + 1) / 2)));
    let afterIndex: number | null = usedAfter.has(preferred) ? null : preferred;
    if (afterIndex === null) {
      for (let i = 1; i <= limitMax; i++) {
        if (!usedAfter.has(i)) {
          afterIndex = i;
          break;
        }
      }
    }
    if (afterIndex === null) {
      setError(`No open ${kind} aisle index left.`);
      return;
    }
    const aisle: VenueSeatingAisle = {
      id: allocateVenueUuid(collectUsedIds(rig, stage)),
      kind,
      afterIndex,
      widthM: 1.2,
    };
    updateBlock(block.id, { aisles: [...existing, aisle] });
  };

  const updateAisle = (block: VenueSeatingBlock, aisleId: string, patch: Partial<VenueSeatingAisle>) => {
    const nextAisles = (block.aisles ?? []).map((a) => (a.id === aisleId ? { ...a, ...patch } : a));
    updateBlock(block.id, { aisles: nextAisles });
  };

  const removeAisle = (block: VenueSeatingBlock, aisleId: string) => {
    const nextAisles = (block.aisles ?? []).filter((a) => a.id !== aisleId);
    const nextBlocks = blocks.map((b) => {
      if (b.id !== block.id) return b;
      if (nextAisles.length) return { ...b, aisles: nextAisles };
      const { aisles: _drop, ...rest } = b;
      return rest;
    });
    applySeating({ ...(seating ?? { blocks: [] }), blocks: nextBlocks });
  };

  const addWheelchairSpot = (block: VenueSeatingBlock) => {
    const existing = block.wheelchairSpots ?? [];
    if (existing.length >= VENUE_V4_LIMITS.MAX_WHEELCHAIR_SPOTS_PER_BLOCK) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_WHEELCHAIR_SPOTS_PER_BLOCK} wheelchair spots per block.`);
      return;
    }
    const verticalAisles = new Set((block.aisles ?? []).filter((a) => a.kind === 'vertical').map((a) => a.afterIndex));
    const occupied = new Set<string>();
    for (const s of existing) {
      for (let dr = 0; dr < (s.spanRows ?? 1); dr++) {
        for (let ds = 0; ds < s.spanSeats; ds++) occupied.add(`${s.row + dr}:${s.seat + ds}`);
      }
    }
    for (const r of block.removedSeats ?? []) occupied.add(`${r.row}:${r.seat}`);

    // Find first open 2-seat (or 1-seat fallback) span not crossing a vertical aisle.
    let found: { row: number; seat: number; spanSeats: number } | null = null;
    for (const spanSeats of [2, 1]) {
      if (found) break;
      for (let r = 1; r <= block.rows && !found; r++) {
        for (let s = 1; s + spanSeats - 1 <= block.seatsPerRow && !found; s++) {
          let ok = true;
          for (let ds = 0; ds < spanSeats; ds++) {
            if (occupied.has(`${r}:${s + ds}`)) ok = false;
            if (ds < spanSeats - 1 && verticalAisles.has(s + ds)) ok = false;
          }
          if (ok) found = { row: r, seat: s, spanSeats };
        }
      }
    }
    if (!found) {
      setError('No clear seat span available for a new wheelchair spot.');
      return;
    }
    const spot: VenueWheelchairSpot = {
      id: allocateVenueUuid(collectUsedIds(rig, stage)),
      row: found.row,
      seat: found.seat,
      spanSeats: found.spanSeats,
      label: `ADA ${existing.length + 1}`,
    };
    updateBlock(block.id, { wheelchairSpots: [...existing, spot] });
  };

  const updateWheelchairSpot = (block: VenueSeatingBlock, spotId: string, patch: Partial<VenueWheelchairSpot>) => {
    const nextSpots = (block.wheelchairSpots ?? []).map((s) => (s.id === spotId ? { ...s, ...patch } : s));
    updateBlock(block.id, { wheelchairSpots: nextSpots });
  };

  const removeWheelchairSpot = (block: VenueSeatingBlock, spotId: string) => {
    const nextSpots = (block.wheelchairSpots ?? []).filter((s) => s.id !== spotId);
    const nextBlocks = blocks.map((b) => {
      if (b.id !== block.id) return b;
      if (nextSpots.length) return { ...b, wheelchairSpots: nextSpots };
      const { wheelchairSpots: _drop, ...rest } = b;
      return rest;
    });
    applySeating({ ...(seating ?? { blocks: [] }), blocks: nextBlocks });
  };

  const addRemovedSeat = (block: VenueSeatingBlock) => {
    const existing = block.removedSeats ?? [];
    if (existing.length >= VENUE_V4_LIMITS.MAX_REMOVED_SEATS_PER_BLOCK) {
      setError(`Maximum of ${VENUE_V4_LIMITS.MAX_REMOVED_SEATS_PER_BLOCK} removed seats per block.`);
      return;
    }
    updateBlock(block.id, { removedSeats: [...existing, { row: removeRow, seat: removeSeat }] });
  };

  const restoreRemovedSeat = (block: VenueSeatingBlock, row: number, seat: number) => {
    const nextRemoved = (block.removedSeats ?? []).filter((r) => !(r.row === row && r.seat === seat));
    const nextBlocks = blocks.map((b) => {
      if (b.id !== block.id) return b;
      if (nextRemoved.length) return { ...b, removedSeats: nextRemoved };
      const { removedSeats: _drop, ...rest } = b;
      return rest;
    });
    applySeating({ ...(seating ?? { blocks: [] }), blocks: nextBlocks });
  };

  const exportCsv = () => {
    const csv = seatingInventoryCsv(seating, rig.name);
    const slug = (rig.name || 'stageforge').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'stageforge';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.seating-inventory.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onStatus?.('Exported seating inventory CSV.');
  };

  return (
    <section className="sd-venue-shell" aria-label="Venue seating" data-testid="venue-seating-editor">
      <div className="sd-venue-header">
        <strong>Venue seating</strong>
        <span className="sd-note">
          {blocks.length} block{blocks.length === 1 ? '' : 's'} · {inventory.regularSeats} seats · {inventory.wheelchairSpots} ADA
        </span>
      </div>

      <div className="sd-venue-actions">
        <button type="button" onClick={addBlock} data-testid="venue-add-seating-block">
          Add seating block
        </button>
        {blocks.length > 0 && (
          <button type="button" onClick={exportCsv} data-testid="venue-export-seating-csv">
            Export seating CSV
          </button>
        )}
        {(blocks.length > 0 || seating?.replaceProcedural) && (
          <button type="button" className="sd-delete" onClick={clearSeating} data-testid="venue-clear-seating">
            Clear seating
          </button>
        )}
      </div>

      <label className="sd-check">
        <input
          type="checkbox"
          aria-label="Replace procedural seating"
          data-testid="venue-replace-procedural-seating"
          checked={seating?.replaceProcedural === true}
          onChange={(e) => {
            const nextSeating: VenueSeating | undefined = e.target.checked
              ? { replaceProcedural: true, blocks }
              : blocks.length
                ? { blocks }
                : undefined;
            applySeating(nextSeating);
          }}
        />
        <span>Replace procedural seating</span>
      </label>

      {error && (
        <p className="sd-venue-error" role="alert" data-testid="venue-seating-error">
          {error}
        </p>
      )}

      {blocks.length > 0 && (
        <div className="sd-venue-inventory" data-testid="venue-seating-inventory">
          <div className="sd-venue-inv-grid">
            <span>Regular seats</span><strong data-testid="inv-regular-seats">{inventory.regularSeats}</strong>
            <span>Wheelchair spots</span><strong data-testid="inv-wheelchair-spots">{inventory.wheelchairSpots}</strong>
            <span>Removed seats</span><strong data-testid="inv-removed-seats">{inventory.removedSeats}</strong>
            <span>Total capacity</span><strong data-testid="inv-total-capacity">{inventory.totalCapacity}</strong>
            <span>Grid cells</span><span>{inventory.gridCells} / {VENUE_V4_LIMITS.MAX_TOTAL_GRID_SEATS}</span>
          </div>
          <p className="sd-note">{inventory.planningNote}</p>
        </div>
      )}

      {blocks.length > 0 && (
        <div className="sd-venue-wall-list" role="list" aria-label="Authored seating blocks">
          {blocks.map((b, idx) => {
            const active = b.id === selectedBlock?.id;
            const bInv = inventory.blocks[idx];
            return (
              <button
                key={b.id}
                type="button"
                role="listitem"
                aria-pressed={active}
                data-testid={`venue-seating-block-${idx}`}
                className={`sd-venue-wall-item${active ? ' is-selected' : ''}`}
                onClick={() => onSelectBlock(active ? null : b.id)}
              >
                <span>{b.label}</span>
                <small>
                  {bInv?.regularSeats ?? 0} seats
                  {bInv?.wheelchairSpots ? ` · ${bInv.wheelchairSpots} ADA` : ''}
                  {b.risePerRowM > 0 ? ` · +${b.risePerRowM}m/row` : ''}
                </small>
              </button>
            );
          })}
        </div>
      )}

      {selectedBlock && (
        <div className="sd-venue-selected" data-testid="venue-seating-inspector">
          <label className="sd-field">
            <span>Block label</span>
            <input
              type="text"
              aria-label="Block label"
              maxLength={120}
              value={selectedBlock.label}
              onChange={(e) => {
                if (e.target.value.trim()) updateBlock(selectedBlock.id, { label: e.target.value });
              }}
            />
          </label>
          <div className="sd-fields">
            <SeatNumInput label="Block X" value={selectedBlock.origin.x} min={-70} max={70} onCommit={(x) => updateBlock(selectedBlock.id, { origin: { ...selectedBlock.origin, x } })} />
            <SeatNumInput label="Block Y" value={selectedBlock.origin.y} min={0} max={30} onCommit={(y) => updateBlock(selectedBlock.id, { origin: { ...selectedBlock.origin, y } })} />
            <SeatNumInput label="Block Z" value={selectedBlock.origin.z} min={-70} max={70} onCommit={(z) => updateBlock(selectedBlock.id, { origin: { ...selectedBlock.origin, z } })} />
            <SeatNumInput label="Block yaw" value={selectedBlock.yawDeg} min={-180} max={180} step={1} unit="°" onCommit={(yawDeg) => updateBlock(selectedBlock.id, { yawDeg })} />
            <SeatNumInput label="Rows" value={selectedBlock.rows} min={1} max={80} integer unit="" onCommit={(rows) => updateBlock(selectedBlock.id, { rows })} />
            <SeatNumInput label="Seats per row" value={selectedBlock.seatsPerRow} min={1} max={120} integer unit="" onCommit={(seatsPerRow) => updateBlock(selectedBlock.id, { seatsPerRow })} />
            <SeatNumInput label="Row pitch" value={selectedBlock.rowPitchM} min={0.6} max={3} onCommit={(rowPitchM) => updateBlock(selectedBlock.id, { rowPitchM })} />
            <SeatNumInput label="Seat pitch" value={selectedBlock.seatPitchM} min={0.42} max={1.5} onCommit={(seatPitchM) => updateBlock(selectedBlock.id, { seatPitchM })} />
            <SeatNumInput label="Rise per row (rake)" value={selectedBlock.risePerRowM} min={0} max={1.2} onCommit={(risePerRowM) => updateBlock(selectedBlock.id, { risePerRowM })} />
            <label className="sd-field">
              <span>Seat material</span>
              <select
                aria-label="Seat material"
                value={selectedBlock.materialStyle ?? 'arena'}
                onChange={(e) => updateBlock(selectedBlock.id, { materialStyle: e.target.value as VenueSeatingMaterialStyle })}
              >
                {MATERIAL_STYLES.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="sd-venue-openings">
            <div className="sd-venue-subheader">
              <strong>Aisles</strong>
              <div className="sd-venue-actions">
                <button type="button" onClick={() => addAisle(selectedBlock, 'vertical')} data-testid="venue-add-vertical-aisle">
                  + Vertical
                </button>
                <button type="button" onClick={() => addAisle(selectedBlock, 'cross')} data-testid="venue-add-cross-aisle">
                  + Cross
                </button>
              </div>
            </div>
            {(selectedBlock.aisles ?? []).map((aisle, ai) => (
              <div key={aisle.id} className="sd-venue-opening-card" data-testid={`venue-aisle-${ai}`}>
                <div className="sd-venue-subheader">
                  <span>{aisle.kind === 'vertical' ? 'Vertical aisle' : 'Cross aisle'}</span>
                  <button type="button" className="sd-delete" onClick={() => removeAisle(selectedBlock, aisle.id)}>
                    Remove
                  </button>
                </div>
                <div className="sd-fields">
                  <SeatNumInput
                    label={`Aisle ${ai + 1} after ${aisle.kind === 'vertical' ? 'seat' : 'row'}`}
                    value={aisle.afterIndex}
                    min={1}
                    max={aisle.kind === 'vertical' ? Math.max(1, selectedBlock.seatsPerRow - 1) : Math.max(1, selectedBlock.rows - 1)}
                    integer
                    unit=""
                    onCommit={(afterIndex) => updateAisle(selectedBlock, aisle.id, { afterIndex })}
                  />
                  <SeatNumInput
                    label={`Aisle ${ai + 1} width`}
                    value={aisle.widthM}
                    min={0.4}
                    max={6}
                    onCommit={(widthM) => updateAisle(selectedBlock, aisle.id, { widthM })}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="sd-venue-openings">
            <div className="sd-venue-subheader">
              <strong>Wheelchair spots</strong>
              <button type="button" onClick={() => addWheelchairSpot(selectedBlock)} data-testid="venue-add-wheelchair">
                + ADA spot
              </button>
            </div>
            {(selectedBlock.wheelchairSpots ?? []).map((spot, wi) => (
              <div key={spot.id} className="sd-venue-opening-card" data-testid={`venue-wheelchair-${wi}`}>
                <div className="sd-venue-subheader">
                  <span>{spot.label || `ADA ${wi + 1}`}</span>
                  <button type="button" className="sd-delete" onClick={() => removeWheelchairSpot(selectedBlock, spot.id)}>
                    Remove
                  </button>
                </div>
                <div className="sd-fields">
                  <SeatNumInput label={`ADA ${wi + 1} row`} value={spot.row} min={1} max={selectedBlock.rows} integer unit="" onCommit={(row) => updateWheelchairSpot(selectedBlock, spot.id, { row })} />
                  <SeatNumInput label={`ADA ${wi + 1} seat`} value={spot.seat} min={1} max={selectedBlock.seatsPerRow} integer unit="" onCommit={(seat) => updateWheelchairSpot(selectedBlock, spot.id, { seat })} />
                  <SeatNumInput label={`ADA ${wi + 1} span seats`} value={spot.spanSeats} min={1} max={6} integer unit="" onCommit={(spanSeats) => updateWheelchairSpot(selectedBlock, spot.id, { spanSeats })} />
                  <SeatNumInput label={`ADA ${wi + 1} span rows`} value={spot.spanRows ?? 1} min={1} max={4} integer unit="" onCommit={(spanRows) => updateWheelchairSpot(selectedBlock, spot.id, { spanRows })} />
                </div>
              </div>
            ))}
          </div>

          <div className="sd-venue-openings">
            <div className="sd-venue-subheader">
              <strong>Removed seats ({selectedBlock.removedSeats?.length ?? 0})</strong>
            </div>
            <div className="sd-fields">
              <SeatNumInput label="Remove row" value={removeRow} min={1} max={selectedBlock.rows} integer unit="" onCommit={setRemoveRow} />
              <SeatNumInput label="Remove seat" value={removeSeat} min={1} max={selectedBlock.seatsPerRow} integer unit="" onCommit={setRemoveSeat} />
            </div>
            <button type="button" onClick={() => addRemovedSeat(selectedBlock)} data-testid="venue-remove-seat-btn">
              Remove seat R{removeRow}S{removeSeat}
            </button>
            {(selectedBlock.removedSeats?.length ?? 0) > 0 && (
              <div className="sd-venue-removed-chips">
                {selectedBlock.removedSeats!.map((rem) => (
                  <button
                    key={`${rem.row}:${rem.seat}`}
                    type="button"
                    className="sd-venue-chip"
                    title="Click to restore seat"
                    onClick={() => restoreRemovedSeat(selectedBlock, rem.row, rem.seat)}
                  >
                    R{rem.row}S{rem.seat} ×
                  </button>
                ))}
              </div>
            )}
          </div>

          <button type="button" className="sd-delete" onClick={() => deleteBlock(selectedBlock.id)} data-testid="venue-delete-seating-block">
            Delete seating block
          </button>
        </div>
      )}

      <p className="sd-note">
        Ray proxy: raised tiers add solid steps and 3.0 m keep-out volumes above each tier top in Measure, Pre-flight, and Laser Safety.
      </p>
    </section>
  );
}
