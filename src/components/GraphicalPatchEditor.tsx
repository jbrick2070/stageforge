import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { RigConfig } from '../types/show';
import { buildDmxPatch, formatDmxLabel } from '../data/dmxPatch';
import { isLogicalDmxUniverse, LOGICAL_DMX_UNIVERSES, type LogicalDmxUniverse } from '../data/dmxUniverses';
import { commitPatchDraft, firstFitPatch, patchDraftIssues, patchUnitKey, proposePatchAddress,
  type PatchAddress, type PatchDraft } from '../data/graphicalPatch';
import { organizationView, type LayerView, type StageOrganization } from '../data/stageOrganization';
import './graphicalPatchEditor.css';

interface Props {
  rig: RigConfig;
  legacyUuids?: Readonly<Record<string, string>>;
  organization?: StageOrganization;
  layerView: LayerView;
  outputLive?: boolean;
  outputArmed?: boolean;
  onStopOutput?: () => void;
  onApply: (base: RigConfig, next: RigConfig) => string | undefined;
  onClose: () => void;
}

const slots = Array.from({ length: 512 }, (_, i) => i + 1);
const columns = 16;
const scrollEdge = 40;
const maxScrollPixelsPerMs = 0.96;
const staleMessage = 'The active rig changed. Reopen the patch editor to continue.';
const protectedMessage = 'Show and unlock the affected fixtures before editing their patch.';
const rangeLabel = (universe: LogicalDmxUniverse, start: number, width: number) =>
  formatDmxLabel(universe, start) + (width > 1 ? '–' + String(start + width - 1).padStart(3, '0') : '');

export function GraphicalPatchEditor({ rig, legacyUuids, organization, layerView, outputLive = false, outputArmed = false, onStopOutput, onApply, onClose }: Props) {
  const [base] = useState(rig);
  const patch = useMemo(() => buildDmxPatch(base), [base]);
  // Protected fixtures still occupy their authored slots.
  const fixtures = useMemo(() => {
    const { hidden, locked } = organizationView(organization, layerView);
    return patch.rows.flatMap(row => row.units.map(unit => {
      const object = 'fixture:' + unit.unitId;
      const name = `${row.location} · ${unit.label ?? row.group.modelName} #${unit.ordinal + 1}`;
      return {
        unit, key: patchUnitKey(unit),
        name: hidden.has(object) ? 'Hidden fixture' : locked.has(object) ? name + ' (locked)' : name,
        editable: !hidden.has(object) && !locked.has(object),
      };
    }));
  }, [patch, organization, layerView]);
  const editableFixtures = useMemo(() => fixtures.filter(fixture => fixture.editable), [fixtures]);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const footer = useRef<HTMLElement>(null);
  const scrollFrame = useRef<number | undefined>(undefined);
  const scrollCarry = useRef(0);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      if (scrollFrame.current !== undefined) cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = undefined;
      node?.close();
    };
  }, []);

  const [universe, setUniverse] = useState<LogicalDmxUniverse>(1);
  const [cursor, setCursor] = useState(1);
  const [selected, setSelected] = useState('');
  const [batch, setBatch] = useState<ReadonlySet<string>>(() => new Set());
  const [allowed, setAllowed] = useState<LogicalDmxUniverse[]>([1, 2]);
  const [draft, setDraft] = useState<PatchDraft>(() => new Map());
  const [placementStart, setPlacementStart] = useState<string>();
  const [message, setMessage] = useState('');
  const drag = useRef<{
    pointer: number; key: string; from: PatchAddress; universe: LogicalDmxUniverse; moved: boolean;
    position?: { x: number; y: number };
  } | null>(null);
  const active = editableFixtures.find(fixture => fixture.key === selected);
  const address = active && (draft.get(active.key) ?? active.unit);
  const targetStart = placementStart ? Number(placementStart) : undefined;
  const error = useMemo(() => active && targetStart !== undefined
    ? proposePatchAddress(patch, draft, active.unit, { universe, start: targetStart }).reason
    : undefined, [active, targetStart, universe, patch, draft]);
  const stale = rig !== base;
  const protectedDraft = fixtures.some(fixture => !fixture.editable && draft.has(fixture.key));
  const allocationKeys = new Set(editableFixtures.filter(fixture => batch.has(fixture.key)).map(fixture => fixture.key));

  const occupancy = useMemo(() => {
    const occupied: (typeof fixtures)[] = Array.from({ length: 513 }, () => []);
    for (const fixture of fixtures) {
      const address = draft.get(fixture.key) ?? fixture.unit;
      if (address.universe !== universe) continue;
      for (let n = Math.max(1, Math.ceil(address.start)); n <= Math.min(512, address.start + fixture.unit.width - 1); n++) {
        occupied[n].push(fixture);
      }
    }
    return occupied;
  }, [fixtures, draft, universe]);
  const issues = useMemo(() => patchDraftIssues(patch, draft), [patch, draft]);

  function choose(fixture: NonNullable<typeof active>) {
    const address = draft.get(fixture.key) ?? fixture.unit;
    setSelected(fixture.key);
    setPlacementStart(undefined);
    setMessage('');
    if (isLogicalDmxUniverse(address.universe)) setUniverse(address.universe);
    setCursor(Math.max(1, Math.min(512, Math.trunc(address.start) || 1)));
  }

  function point(address: PatchAddress) {
    setUniverse(address.universe);
    setCursor(address.start);
    setPlacementStart(String(address.start));
    setMessage('');
  }

  function stage(key: string, address: PatchAddress) {
    const fixture = editableFixtures.find(item => item.key === key);
    if (!fixture) return;
    const result = proposePatchAddress(patch, draft, fixture.unit, address);
    setMessage(result.reason ?? '');
    setUniverse(address.universe);
    if (Number.isInteger(address.start)) setCursor(Math.max(1, Math.min(512, address.start)));
    setPlacementStart(undefined);
    if ('draft' in result) setDraft(result.draft);
  }

  function keyboard(event: KeyboardEvent<HTMLButtonElement>, slot: number) {
    const movement: Record<string, number> = {
      ArrowRight: slot + 1, ArrowLeft: slot - 1, ArrowDown: slot + columns, ArrowUp: slot - columns,
      Home: event.ctrlKey ? 1 : slot - (slot - 1) % columns,
      End: event.ctrlKey ? 512 : slot + columns - 1 - (slot - 1) % columns,
    };
    const next = movement[event.key];
    if (next !== undefined) {
      event.preventDefault();
      const start = Math.max(1, Math.min(512, next));
      point({ universe, start });
      grid.current?.querySelector<HTMLButtonElement>(`[data-slot="${start}"]`)?.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!active && occupancy[slot].length === 1 && occupancy[slot][0].editable) choose(occupancy[slot][0]);
      else if (active) stage(active.key, { universe, start: slot });
    }
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, start: number) {
    if (!event.isPrimary || event.button !== 0) return;
    const owners = occupancy[start];
    const fixture = owners.length === 1 ? owners[0] : owners.find(item => item.key === selected);
    if (!fixture?.editable) {
      point({ universe, start });
      if (owners.length > 1 && !active) setMessage('Choose one of the overlapping fixtures from the fixture list.');
      return;
    }
    choose(fixture);
    drag.current = { pointer: event.pointerId, key: fixture.key, from: { universe, start }, universe, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function slotUnder(element: Element | null) {
    const slot = element?.closest<HTMLElement>('[data-slot]');
    return slot && grid.current?.contains(slot) ? Number(slot.dataset.slot) : undefined;
  }

  function previewDragSlot(current: NonNullable<typeof drag.current>, element: Element | null) {
    const start = slotUnder(element);
    current.moved ||= start !== undefined && (start !== current.from.start || current.universe !== current.from.universe);
    if (start !== undefined && current.moved) point({ universe: current.universe, start });
    else setPlacementStart(undefined);
  }

  function refreshDragPreview() {
    const current = drag.current;
    if (current?.position) {
      previewDragSlot(current, document.elementFromPoint(current.position.x, current.position.y));
    }
  }

  function scrollDuringDrag(now: number, previousFrame?: number) {
    scrollFrame.current = undefined;
    const node = dialog.current;
    const position = drag.current?.position;
    if (!node || !position) {
      scrollCarry.current = 0;
      return;
    }
    const bounds = node.getBoundingClientRect();
    const top = Math.max(bounds.top, header.current?.getBoundingClientRect().bottom ?? bounds.top);
    const bottom = Math.min(bounds.bottom, footer.current?.getBoundingClientRect().top ?? bounds.bottom);
    const { x, y } = position;
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) {
      scrollCarry.current = 0;
      return;
    }
    const pressure = Math.max(0, y - (bottom - scrollEdge)) - Math.max(0, top + scrollEdge - y);
    if (!pressure) {
      scrollCarry.current = 0;
      return;
    }
    const dir = Math.sign(pressure);
    if (scrollCarry.current !== 0 && Math.sign(scrollCarry.current) !== dir) scrollCarry.current = 0;
    const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
    if ((dir < 0 && node.scrollTop <= 0) || (dir > 0 && node.scrollTop >= maxScroll)) {
      scrollCarry.current = 0;
      return;
    }
    // Keep scroll speed frame-rate-independent when preview frames are slow or high-refresh. Cap after a long stall.
    const elapsed = previousFrame === undefined ? 1000 / 60 : Math.min(now - previousFrame, 100);
    const speed = maxScrollPixelsPerMs * Math.min(1, Math.abs(pressure) / scrollEdge);
    const delta = dir * elapsed * speed + scrollCarry.current;
    const step = Math.trunc(delta);
    scrollCarry.current = delta - step;
    if (step !== 0) node.scrollTop += step;
    if ((dir < 0 && node.scrollTop > 0) || (dir > 0 && node.scrollTop < maxScroll)) {
      scrollFrame.current = requestAnimationFrame(nextFrame => scrollDuringDrag(nextFrame, now));
    }
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    current.position = { x: event.clientX, y: event.clientY };
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const tab = Number(element?.closest<HTMLElement>('[data-patch-universe]')?.dataset.patchUniverse);
    if (isLogicalDmxUniverse(tab) && dialog.current?.contains(element)) {
      current.universe = tab;
      setUniverse(tab);
      setPlacementStart(undefined);
      current.moved ||= tab !== current.from.universe;
    } else previewDragSlot(current, element);
    if (scrollFrame.current === undefined) {
      scrollFrame.current = requestAnimationFrame(now => scrollDuringDrag(now));
    }
  }

  function cancelDrag(pointer: number) {
    if (drag.current?.pointer !== pointer) return;
    drag.current = null;
    if (scrollFrame.current !== undefined) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = undefined;
    scrollCarry.current = 0;
    setPlacementStart(undefined);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    const start = slotUnder(document.elementFromPoint(event.clientX, event.clientY));
    cancelDrag(event.pointerId);
    if (start !== undefined && (current.moved || start !== current.from.start || current.universe !== current.from.universe)) {
      stage(current.key, { universe: current.universe, start });
    }
  }

  function allocate() {
    const result = firstFitPatch(patch, draft, allocationKeys, allowed);
    setPlacementStart(undefined);
    if ('reason' in result) { setMessage(result.reason); return; }
    setDraft(result.draft);
    const fixture = editableFixtures.find(item => allocationKeys.has(item.key));
    if (fixture) {
      const address = result.draft.get(fixture.key) ?? fixture.unit;
      setSelected(fixture.key);
      setUniverse(address.universe);
      setCursor(address.start);
    }
    setMessage('First-fit allocation preview ready.');
  }

  function apply() {
    if (stale || protectedDraft || !draft.size) return;
    try {
      const rejection = onApply(base, commitPatchDraft(patch, draft, legacyUuids));
      if (rejection) setMessage(rejection);
      else onClose();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Could not apply the patch.');
    }
  }

  const preview = targetStart === undefined ? address : { universe, start: targetStart };
  const issueCount = [...issues.values()].filter(item => item.conflict || item.overflow || item.unsupportedUniverse).length;

  return (
    <dialog ref={dialog} className="patch-editor" aria-labelledby={titleId} onScroll={refreshDragPreview}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
      <header ref={header}>
        <h2 id={titleId}>Graphical patch editor</h2>
        {(outputLive || outputArmed) && onStopOutput && (
          <button type="button" className="patch-stop-dmx" onClick={onStopOutput}>
            {outputLive ? 'Blackout & stop' : 'Disarm output'}
          </button>
        )}
      </header>
      <div className="patch-editor-body">
        <section aria-label="Universe occupancy">
          <div className="patch-universes" role="group" aria-label="View universe">
            {LOGICAL_DMX_UNIVERSES.map(u => (
              <button key={u} type="button" data-patch-universe={u} aria-pressed={u === universe} onClick={() => {
                setUniverse(u);
                setPlacementStart(address && u !== address.universe ? String(address.start) : undefined);
                setMessage('');
              }}>U{u}</button>
            ))}
          </div>
          <p id={titleId + '-instructions'}>Drag a fixture to a start slot. Hold near the top or bottom edge to scroll, or over a universe button to switch. Use arrows to preview a slot and Enter to stage it.</p>
          <div className="patch-grid" ref={grid} role="group" aria-label={`U${universe} slots`}
            aria-describedby={titleId + '-instructions'} onPointerMove={moveDrag} onPointerUp={endDrag}
            onPointerCancel={event => cancelDrag(event.pointerId)}
            onLostPointerCapture={event => cancelDrag(event.pointerId)}>
            {slots.map(slot => {
              const owners = occupancy[slot];
              const preview = active && targetStart !== undefined && slot >= targetStart && slot < targetStart + active.unit.width;
              const start = owners.some(owner => (draft.get(owner.key) ?? owner.unit).start === slot);
              const state = preview ? error ? 'invalid' : 'preview' : owners.length > 1 ? 'conflict'
                : owners.some(owner => owner.key === selected) ? 'selected' : owners.length ? 'occupied' : 'free';
              const label = `${formatDmxLabel(universe, slot)} · ${owners.map(owner => owner.name).join(', ') || 'Free'}`;
              return (
                <button key={slot} type="button" data-slot={slot} data-state={state} aria-label={label} title={label}
                  tabIndex={cursor === slot ? 0 : -1} onKeyDown={event => keyboard(event, slot)}
                  onClick={event => { if (event.detail === 0) point({ universe, start: slot }); }}
                  onPointerDown={event => startDrag(event, slot)}>
                  {start || (slot - 1) % columns === 0 || slot === 512 ? String(slot).padStart(3, '0') : ''}
                </button>
              );
            })}
          </div>
          <p className="patch-legend">
            <span data-state="free">Free</span><span data-state="occupied">Occupied</span><span data-state="selected">Selected</span>
            <span data-state="preview">Proposed</span><span data-state="conflict">Overlap</span>
          </p>
        </section>
        <section aria-label="Fixture placement">
          <p>{issueCount ? `${issueCount} fixtures with patch issues. Select a fixture to repair it.` : 'No patch issues in the staged layout.'}</p>
          <div className="patch-fixtures" role="group" aria-label="Fixtures">
            {editableFixtures.map(fixture => {
              const { unit, key, name } = fixture;
              const moved = draft.get(key);
              const here = moved ?? unit;
              const issue = issues.get(key);
              return <div className="patch-fixture" key={key}>
                <input type="checkbox" aria-label={`Allocate ${name}`} checked={batch.has(key)} onChange={event => {
                  const next = new Set(batch);
                  if (event.target.checked) next.add(key);
                  else next.delete(key);
                  setBatch(next);
                }} />
                <button type="button" aria-pressed={selected === key} onClick={() => choose(fixture)}>
                  {name}<span>{rangeLabel(here.universe, here.start, unit.width)} · {unit.width} ch
                    {moved && ` · was ${formatDmxLabel(unit.universe, unit.start)}`}
                    {issue?.conflict && ' · Overlap'}{issue?.overflow && ' · Overflow'}{issue?.unsupportedUniverse && ' · Unsupported universe'}
                  </span>
                </button>
              </div>;
            })}
            {!fixtures.length && <p>No fixtures are patched.</p>}
            {fixtures.length > 0 && !editableFixtures.length && <p>All fixtures are hidden or locked.</p>}
          </div>
          {active && address && (
            <div className="patch-placement">
              <label>Start slot
                <input type="number" min="1" max="512" step="1" value={placementStart ?? address.start}
                  onChange={event => {
                    setPlacementStart(event.target.value);
                    setMessage('');
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && targetStart !== undefined) {
                      event.preventDefault();
                      stage(active.key, { universe, start: targetStart });
                    }
                  }} />
              </label>
              <button type="button" disabled={targetStart === undefined || Boolean(error)} onClick={() => {
                if (targetStart !== undefined) stage(active.key, { universe, start: targetStart });
              }}>Stage placement</button>
              <output>{active.name}{placementStart !== '' && preview && ` · ${rangeLabel(preview.universe, preview.start, active.unit.width)}`}</output>
            </div>
          )}
          <fieldset className="patch-allocation">
            <legend>First-fit universes</legend>
            {LOGICAL_DMX_UNIVERSES.map(u => (
              <label key={u}><input type="checkbox" checked={allowed.includes(u)} onChange={event => {
                setAllowed(event.target.checked ? [...allowed, u] : allowed.filter(value => value !== u));
              }} /> U{u}</label>
            ))}
          </fieldset>
          <button type="button" disabled={!allocationKeys.size} onClick={allocate}>First-fit selected fixtures</button>
        </section>
      </div>
      <footer ref={footer}>
        <p role="status">{stale ? staleMessage : protectedDraft ? protectedMessage
          : error ?? (message || `${draft.size} fixture address changes staged.`)}</p>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="button" disabled={stale || protectedDraft || !draft.size} onClick={apply}>Apply patch</button>
      </footer>
    </dialog>
  );
}
