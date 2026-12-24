import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import type { ShowCameraShot } from '../data/cameraShotTypes';
import type { ResolvedCameraFrustum } from '../engine/avCameraFrustums';
import { Maximize, Minus, Plus } from 'lucide-react';
import { formatDmxLabel } from '../data/dmxPatch';
import { specToSvgPath, symbolForHardware } from '../data/equipmentSymbols';
import { linkedSelectionKey, type LinkedSelectionObject, type LinkedSelectionTarget } from '../data/linkedSelection';
import {
  matchesSelectionFilter,
  SELECTION_FILTER_OPTIONS,
  type SelectionFilterCategory,
} from '../data/selectionFilter';
import { isGizmoTargetKey, type GizmoCapabilities, type GizmoMode } from '../data/viewportTransform';
import { buildStageOverlay, type StageOverlayMode } from '../data/stageOverlay';
import type { NativeStage } from '../data/showFile';
import type { PlanPoint, RigConfig } from '../types/show';
import './LinkedPlanPane.css';

interface LinkedPlanPaneProps {
  objects: readonly LinkedSelectionObject[];
  selected: LinkedSelectionTarget | null;
  filter?: SelectionFilterCategory;
  onFilterChange?: (next: SelectionFilterCategory) => void;
  onSelect: (target: LinkedSelectionTarget | null) => void;
  rig: RigConfig;
  stage?: NativeStage;
  overlayMode?: StageOverlayMode;
  cameraShots?: readonly ShowCameraShot[];
  showCameraFrustums?: boolean;
  activeCameraShotId?: string | null;
}

function planBounds(
  objects: readonly LinkedSelectionObject[],
  frustums: readonly ResolvedCameraFrustum[] = [],
) {
  let left = -2, right = 2, up = -2, down = 2;
  for (const { outline } of objects) {
    for (const point of outline) {
      left = Math.min(left, point.x);
      right = Math.max(right, point.x);
      up = Math.min(up, point.z);
      down = Math.max(down, point.z);
    }
  }
  for (const f of frustums) {
    for (const pt of f.planWedge) {
      left = Math.min(left, pt.x);
      right = Math.max(right, pt.x);
      up = Math.min(up, pt.z);
      down = Math.max(down, pt.z);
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

export function LinkedPlanPane({
  objects, selected, filter = 'all', onFilterChange, onSelect, rig, stage, overlayMode = 'off',
  cameraShots, showCameraFrustums = false, activeCameraShotId = null,
}: LinkedPlanPaneProps) {
  const [planFrustums, setPlanFrustums] = useState<readonly ResolvedCameraFrustum[]>([]);
  useEffect(() => {
    if (!showCameraFrustums || !cameraShots?.length) {
      setPlanFrustums([]);
      return;
    }
    let cancelled = false;
    void import('../engine/avCameraFrustums').then(({ computeCameraShotFrustum }) => {
      if (!cancelled) setPlanFrustums(cameraShots.map(computeCameraShotFrustum));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [showCameraFrustums, cameraShots]);
  const grid = useId();
  const extent = useMemo(() => planBounds(objects, planFrustums), [objects, planFrustums]);
  const overlayColors = useMemo(() => {
    const overlay = buildStageOverlay(objects, stage?.organization, overlayMode, rig, stage);
    return overlay && new Map(overlay.markers.map(marker => [marker.organizationKey, marker.color]));
  }, [objects, rig, stage, overlayMode]);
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
        {onFilterChange && (
          <div className="linked-filter-pills" role="group" aria-label="Linked selection filter" data-testid="linked-selection-filter">
            {SELECTION_FILTER_OPTIONS.map(opt => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={filter === opt.id}
                onClick={() => onFilterChange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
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
          const filteredOut = !matchesSelectionFilter(filter, organizationKey);
          const overlayColor = overlayColors?.get(organizationKey);
          return (
            <g key={organizationKey} className="linked-plan-object" role="button" tabIndex={locked ? undefined : 0}
              aria-label={label} aria-pressed={active} aria-disabled={locked || undefined} data-locked={locked || undefined}
              data-filtered-out={filteredOut || undefined}
              style={overlayColor ? { '--overlay-color': overlayColor } as CSSProperties : undefined}
              data-kind={target.kind} data-id={target.id} data-object-id={target.id} data-organization-key={organizationKey} data-selected={active}
              onClick={event => {
                event.stopPropagation();
                if (!locked && !filteredOut) onSelect(target);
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
        {planFrustums.length > 0 && (
          <g data-testid="plan-camera-frustums" aria-label="Camera frustums" pointerEvents="none">
            {planFrustums.map((f) => {
              const isAct = f.shotId === activeCameraShotId;
              const [o, fl, fr] = f.planWedge;
              return (
                <g key={f.shotId}>
                  <polygon
                    points={`${o.x},${o.z} ${fl.x},${fl.z} ${fr.x},${fr.z}`}
                    fill={isAct ? 'rgba(245, 158, 11, 0.16)' : 'rgba(34, 211, 238, 0.12)'}
                    stroke={isAct ? '#f59e0b' : '#22d3ee'}
                    strokeWidth={1.4}
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle
                    cx={o.x}
                    cy={o.z}
                    r={hitRadius * 0.45}
                    fill={isAct ? '#f59e0b' : '#22d3ee'}
                  />
                </g>
              );
            })}
          </g>
        )}
      </svg>
      <footer>↑ Upstage · {gridStep} m grid</footer>
    </section>
  );
}

const coordinate = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

export function LinkedSelectionInspector({
  selection,
  onEdit,
  selectionFilter = 'all',
  onFilterChange,
  moveFixtureActive = false,
  onToggleMoveFixture,
  gizmoMode = null,
  gizmoCaps,
  onSelectGizmoMode,
  showFilterBar = false,
}: {
  selection: LinkedSelectionObject | null;
  onEdit: (target: LinkedSelectionTarget) => void;
  selectionFilter?: SelectionFilterCategory;
  onFilterChange?: (next: SelectionFilterCategory) => void;
  moveFixtureActive?: boolean;
  onToggleMoveFixture?: () => void;
  gizmoMode?: GizmoMode | null;
  gizmoCaps?: GizmoCapabilities;
  onSelectGizmoMode?: (mode: GizmoMode | null) => void;
  showFilterBar?: boolean;
}) {
  const fixture = selection?.fixture;
  return (
    <section className="linked-selection-inspector" aria-label="Linked selection inspector" data-testid="linked-selection-inspector"
      data-object-id={selection?.target.id} data-id={selection?.target.id}>
      {showFilterBar && onFilterChange && (
        <div className="linked-filter-row">
          <span className="linked-filter-label">Filter</span>
          <div className="linked-filter-pills" role="group" aria-label="3D selection filter" data-testid="viewport-selection-filter">
            {SELECTION_FILTER_OPTIONS.map(opt => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={selectionFilter === opt.id}
                onClick={() => onFilterChange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {selection ? (
        <>
          <div className="linked-selection-heading">
            <strong>{selection.label}</strong>
            {selection.locked && <span>Locked</span>}
            {onSelectGizmoMode && gizmoCaps && isGizmoTargetKey(selection.organizationKey) && (
              <>
                <button
                  type="button"
                  aria-pressed={gizmoMode === 'translate'}
                  data-testid="gizmo-translate"
                  disabled={!gizmoCaps.translate}
                  title={gizmoCaps.translate ? 'Move in 3D with transform handles (G)' : gizmoCaps.reason}
                  onClick={() => onSelectGizmoMode(gizmoMode === 'translate' ? null : 'translate')}
                >
                  Move (G)
                </button>
                <button
                  type="button"
                  aria-pressed={gizmoMode === 'rotate'}
                  data-testid="gizmo-rotate"
                  disabled={!gizmoCaps.rotate}
                  title={gizmoCaps.rotate ? 'Rotate yaw in 3D with transform ring (R)' : (gizmoCaps.rotateReason ?? gizmoCaps.reason)}
                  onClick={() => onSelectGizmoMode(gizmoMode === 'rotate' ? null : 'rotate')}
                >
                  Rotate (R)
                </button>
                {gizmoMode !== null && (
                  <button
                    type="button"
                    data-testid="gizmo-done"
                    onClick={() => onSelectGizmoMode(null)}
                  >
                    Done
                  </button>
                )}
              </>
            )}
            {fixture && !selection.locked && onToggleMoveFixture && (
              <button
                type="button"
                aria-pressed={moveFixtureActive}
                data-testid="toggle-move-fixture-3d"
                onClick={onToggleMoveFixture}
              >
                {moveFixtureActive ? 'Done moving fixture' : 'Move fixture'}
              </button>
            )}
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
