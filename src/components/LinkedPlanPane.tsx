import { useId, useMemo, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { formatDmxLabel } from '../data/dmxPatch';
import { specToSvgPath, symbolForHardware } from '../data/equipmentSymbols';
import { linkedSelectionKey, type LinkedSelectionObject, type LinkedSelectionTarget } from '../data/linkedSelection';
import type { PlanPoint } from '../types/show';
import './LinkedPlanPane.css';

interface LinkedPlanPaneProps {
  objects: readonly LinkedSelectionObject[];
  selected: LinkedSelectionTarget | null;
  onSelect: (target: LinkedSelectionTarget | null) => void;
}

function planBounds(objects: readonly LinkedSelectionObject[]) {
  let left = -2, right = 2, up = -2, down = 2;
  for (const { outline } of objects) {
    for (const point of outline) {
      left = Math.min(left, point.x);
      right = Math.max(right, point.x);
      up = Math.min(up, point.z);
      down = Math.max(down, point.z);
    }
  }
  const margin = Math.max(1, Math.max(right - left, down - up) * 0.08);
  return { x: (left + right) / 2, z: (up + down) / 2, width: right - left + 2 * margin, height: down - up + 2 * margin };
}

function lineHitArea(outline: readonly PlanPoint[], radius: number) {
  return outline.slice(1).map((end, index) => {
    const start = outline[index];
    const dx = end.x - start.x, dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (length === 0) return '';
    const x = -dz * radius / length, z = dx * radius / length;
    return `M ${start.x + x} ${start.z + z} L ${end.x + x} ${end.z + z} ${end.x - x} ${end.z - z} ${start.x - x} ${start.z - z} Z`;
  }).join(' ');
}

function PlanShape({ object, hitRadius }: { object: LinkedSelectionObject; hitRadius: number }) {
  const { fixture, outline, position, target } = object;
  if (fixture) {
    const glyph = symbolForHardware(fixture.group.type, fixture.group.catalogId);
    const magnification = Math.max(1, hitRadius / Math.max(glyph.size.w, glyph.size.d));
    const bearing = -fixture.yaw * 180 / Math.PI;
    return (
      <g transform={`translate(${position.x} ${position.z})`}>
        <circle className="linked-plan-hit" r={hitRadius} />
        <circle className="linked-plan-ring" r={hitRadius * 0.88} />
        <g transform={`rotate(${bearing}) scale(${magnification})`}>
          {glyph.plan.map((spec, index) => (
            <path key={index} d={specToSvgPath(spec, false)} data-fill={spec.fill} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
      </g>
    );
  }
  const points = outline.map(point => `${point.x},${point.z}`).join(' ');
  if (target.kind === 'truss' || target.kind === 'wall') {
    return (
      <>
        <path className="linked-plan-hit" d={lineHitArea(outline, hitRadius)} />
        <polyline className="linked-plan-line" points={points} vectorEffect="non-scaling-stroke" />
      </>
    );
  }
  return <polygon points={points} vectorEffect="non-scaling-stroke" />;
}

export function LinkedPlanPane({ objects, selected, onSelect }: LinkedPlanPaneProps) {
  const grid = useId();
  const extent = useMemo(() => planBounds(objects), [objects]);
  const [view, setView] = useState<{ zoom: number; center?: PlanPoint }>({ zoom: 1 });
  const { zoom } = view;
  const selectedKey = selected && linkedSelectionKey(selected);
  const selectedObject = objects.find(entry => entry.organizationKey === selectedKey);
  const focus = view.center ?? extent;
  const width = extent.width / zoom;
  const height = extent.height / zoom;
  const gridStep = Math.max(1, 10 ** Math.floor(Math.log10(Math.max(width, height) / 8)));
  const hitRadius = Math.max(width, height) * 0.015;
  const changeZoom = (factor: number) => {
    const next = Math.max(1, Math.min(8, zoom * factor));
    const center = selectedObject?.position ?? focus;
    setView({ zoom: next, center: next === 1 ? undefined : center });
  };
  return (
    <section className="linked-plan-pane" aria-label="Linked 2D Plan" data-testid="linked-plan-pane">
      <header className="linked-plan-tools">
        <span>2D Plan</span>
        <div>
          <button type="button" aria-label="Zoom plan out" title="Zoom plan out" disabled={zoom === 1}
            onClick={() => changeZoom(1 / 1.5)}><Minus size={14} /></button>
          <button type="button" aria-label="Zoom plan in" title="Zoom plan in" disabled={zoom === 8}
            onClick={() => changeZoom(1.5)}><Plus size={14} /></button>
          <button type="button" aria-label="Fit linked plan" title="Fit linked plan" onClick={() => setView({ zoom: 1 })}><Maximize size={13} /></button>
        </div>
      </header>
      <svg aria-label="Stage plan, upstage at the top" viewBox={`${focus.x - width / 2} ${focus.z - height / 2} ${width} ${height}`}
        onClick={() => onSelect(null)}>
        <defs>
          <pattern id={grid} width={gridStep} height={gridStep} patternUnits="userSpaceOnUse">
            <path d={`M ${gridStep} 0 H 0 V ${gridStep}`} fill="none" stroke="#324252" strokeWidth="1"
              vectorEffect="non-scaling-stroke" />
          </pattern>
        </defs>
        <rect x={focus.x - width / 2} y={focus.z - height / 2} width={width} height={height} fill={`url(#${grid})`} />
        {objects.map(object => {
          const { target, locked, label, organizationKey } = object;
          const active = object === selectedObject;
          return (
            <g key={organizationKey} className="linked-plan-object" role="button" tabIndex={locked ? undefined : 0}
              aria-label={label} aria-pressed={active} aria-disabled={locked || undefined} data-locked={locked || undefined}
              data-kind={target.kind} data-id={target.id} data-object-id={target.id} data-organization-key={organizationKey} data-selected={active}
              onClick={event => {
                event.stopPropagation();
                if (!locked) onSelect(target);
              }}
              onKeyDown={event => {
                if (locked || (event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                onSelect(target);
              }}>
              <title>{label}</title>
              <PlanShape object={object} hitRadius={hitRadius} />
            </g>
          );
        })}
        {selectedObject && (
          <g className="linked-plan-object linked-plan-selection" data-kind={selectedObject.target.kind} data-selected="true" aria-hidden="true">
            <PlanShape object={selectedObject} hitRadius={hitRadius} />
          </g>
        )}
      </svg>
      <footer>↑ Upstage · {gridStep} m grid</footer>
    </section>
  );
}

const coordinate = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

export function LinkedSelectionInspector({ selection, onEdit }: {
  selection: LinkedSelectionObject | null;
  onEdit: (target: LinkedSelectionTarget) => void;
}) {
  const fixture = selection?.fixture;
  return (
    <section className="linked-selection-inspector" aria-label="Linked selection inspector" data-testid="linked-selection-inspector"
      data-object-id={selection?.target.id} data-id={selection?.target.id}>
      {selection ? (
        <>
          <div className="linked-selection-heading">
            <strong>{selection.label}</strong>
            {selection.locked && <span>Locked</span>}
            {!selection.organizationKey.startsWith('scenery:') && (
              <button type="button" disabled={selection.locked} onClick={() => onEdit(selection.target)}>Edit in Stage Designer</button>
            )}
          </div>
          <dl>
            <div><dt>ID</dt><dd>{selection.target.id}</dd></div>
            {fixture && <div><dt>Patch</dt><dd>{formatDmxLabel(fixture.universe, fixture.address)}{!fixture.patched && ' (unpatched)'}</dd></div>}
            <div><dt>Position</dt><dd>{(['x', 'y', 'z'] as const).map(axis => `${axis.toUpperCase()} ${coordinate.format(selection.position[axis])}`).join(' · ')} m</dd></div>
            <div><dt>Layer</dt><dd>{selection.layer ?? 'Unassigned'}</dd></div>
            <div><dt>Classes</dt><dd>{selection.classes.length ? selection.classes.join(', ') : 'Unassigned'}</dd></div>
          </dl>
        </>
      ) : <span>No object selected</span>}
    </section>
  );
}
