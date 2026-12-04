import { useEffect, useMemo, useState } from 'react';
import { formatDmxLabel } from '../data/dmxPatch';
import {
  applyAutoPlace,
  catalogOptionsForFixtureType,
  countReplacedIdentities,
  MAX_AUTO_PLACE_COUNT,
  MIN_AUTO_PLACE_SPACING_M,
  previewAutoPlace,
  type AutoPlaceAction,
  type AutoPlaceAim,
  type AutoPlaceMode,
  type AutoPlacePreview,
  type AutoPlaceSymmetry,
} from '../data/fixtureAutoPlace';
import { formatMetresOrFeet } from '../data/fixtureDrag';
import type { NativeStage } from '../data/showFile';
import { convertLayoutTruss } from '../data/stagePlan';
import type { FixtureType, RigConfig, TrussPodConfig } from '../types/show';

interface FixtureAutoPlacePanelProps {
  rig: RigConfig;
  stage?: NativeStage;
  pod?: TrussPodConfig;
  spanIndex?: number;
  replaced: boolean;
  displayUnit: 'm' | 'ft';
  onPreviewChange?: (preview: AutoPlacePreview | null) => void;
  onApply: (nextRig: RigConfig, nextStage: NativeStage | undefined, message: string, selectPodId?: string) => void;
  onError: (message: string) => void;
}

const FIXTURE_TYPE_OPTIONS: ReadonlyArray<{ value: FixtureType; label: string }> = [
  { value: 'beam', label: 'Moving Beam' },
  { value: 'wash', label: 'Moving Wash' },
  { value: 'strobe', label: 'LED Strobe' },
  { value: 'blinder', label: 'Audience Blinder' },
  { value: 'laser', label: 'Laser Projector' },
];

export function FixtureAutoPlacePanel({
  rig,
  stage,
  pod,
  spanIndex,
  replaced,
  displayUnit,
  onPreviewChange,
  onApply,
  onError,
}: FixtureAutoPlacePanelProps) {
  const [open, setOpen] = useState(false);
  const [fixtureType, setFixtureType] = useState<FixtureType>('beam');
  const [catalogId, setCatalogId] = useState('');
  const [mode, setMode] = useState<AutoPlaceMode>('count');
  const [count, setCount] = useState(6);
  const [spacingM, setSpacingM] = useState(1.5);
  const [insetM, setInsetM] = useState(0.5);
  const [symmetry, setSymmetry] = useState<AutoPlaceSymmetry>('center_even');
  const [aim, setAim] = useState<AutoPlaceAim>('downstage');
  const [action, setAction] = useState<AutoPlaceAction>('add');
  const [confirmReplace, setConfirmReplace] = useState(false);

  const catalogOptions = useMemo(() => catalogOptionsForFixtureType(fixtureType), [fixtureType]);

  // If a layout span is selected, simulate converting it to compute exact preview coordinates.
  const simulated = useMemo(() => {
    if (pod) return { rig, stage, podId: pod.id, converted: false };
    if (spanIndex !== undefined && spanIndex >= 0 && !replaced) {
      const converted = convertLayoutTruss(rig, stage, spanIndex);
      if (converted) {
        const newPod = converted.rig.trussPods[converted.rig.trussPods.length - 1];
        return { rig: converted.rig, stage: converted.stage, podId: newPod.id, converted: true };
      }
    }
    return null;
  }, [pod, spanIndex, rig, stage, replaced]);

  const preview = useMemo(() => {
    if (!open || replaced || !simulated) return null;
    return previewAutoPlace(simulated.rig, {
      podId: simulated.podId,
      fixtureType,
      catalogId: catalogId || undefined,
      mode,
      count,
      spacingM,
      insetM,
      symmetry,
      aim,
      action: simulated.converted ? 'add' : action,
    });
  }, [open, replaced, simulated, fixtureType, catalogId, mode, count, spacingM, insetM, symmetry, aim, action]);

  useEffect(() => {
    onPreviewChange?.(preview);
    return () => onPreviewChange?.(null);
  }, [preview, onPreviewChange]);

  useEffect(() => {
    setConfirmReplace(false);
  }, [pod?.id, spanIndex, action, fixtureType, count, spacingM]);

  const replaceImpact = useMemo(
    () => (pod && action === 'replace' ? countReplacedIdentities(rig, stage, pod.id) : null),
    [rig, stage, pod, action],
  );

  if (!pod && (spanIndex === undefined || spanIndex < 0)) return null;

  const runApply = (forceReplace = false) => {
    if (replaced || !simulated) {
      onError('Turn off "Replace rig layout" before placing fixtures on a truss.');
      return;
    }
    if (!simulated.converted && action === 'replace' && replaceImpact && replaceImpact.existingFixtures > 0 && !forceReplace) {
      setConfirmReplace(true);
      return;
    }
    try {
      const result = applyAutoPlace(simulated.rig, {
        podId: simulated.podId,
        fixtureType,
        catalogId: catalogId || undefined,
        mode,
        count,
        spacingM,
        insetM,
        symmetry,
        aim,
        action: simulated.converted ? 'add' : action,
      });
      const dmxSummary = result.preview.dmxSlices
        .map(s => `${formatDmxLabel(s.dmxUniverse, s.dmxStartChannel)}–${String(s.endChannel).padStart(3, '0')}`)
        .join(', ');
      const verb = simulated.converted
        ? `Converted layout truss and placed ${result.preview.count}`
        : action === 'replace'
          ? `Replaced truss fixtures with ${result.preview.count}`
          : `Placed ${result.preview.count}`;
      setConfirmReplace(false);
      onApply(
        result.rig,
        simulated.converted ? simulated.stage : stage,
        `${verb} × ${result.preview.modelName} (${dmxSummary}).`,
        simulated.converted ? simulated.podId : undefined,
      );
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not auto-place fixtures on this truss.');
    }
  };

  return (
    <details
      open={open}
      onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="sd-auto-place rounded bg-white/5 px-2 py-1 text-xs"
      data-testid="auto-place-panel"
    >
      <summary className="cursor-pointer font-medium">Auto-place fixtures on truss</summary>
      {replaced ? (
        <p className="sd-note">Turn off &ldquo;Replace rig layout&rdquo; to place fixtures on this truss.</p>
      ) : (
        <div className="space-y-2 py-1">
          {simulated?.converted && (
            <p className="sd-note">Placing fixtures converts this layout truss to a rig truss in one undoable step.</p>
          )}
          <label className="sd-field">
            <span>Fixture type</span>
            <select
              aria-label="Auto-place fixture type"
              value={fixtureType}
              onChange={e => {
                setFixtureType(e.target.value as FixtureType);
                setCatalogId('');
              }}
            >
              {FIXTURE_TYPE_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
          <label className="sd-field">
            <span>Fixture model</span>
            <select
              aria-label="Auto-place fixture model"
              value={catalogId}
              onChange={e => setCatalogId(e.target.value)}
            >
              <option value="">StageForge default</option>
              {catalogOptions.map(entry => (
                <option key={entry.id} value={entry.id}>
                  {entry.manufacturer} {entry.model}
                </option>
              ))}
            </select>
          </label>
          <div className="sd-fields">
            <label className="sd-field">
              <span>Distribute by</span>
              <select
                aria-label="Distribution mode"
                value={mode}
                onChange={e => setMode(e.target.value as AutoPlaceMode)}
              >
                <option value="count">Count</option>
                <option value="spacing">Spacing (m)</option>
              </select>
            </label>
            {mode === 'count' ? (
              <label className="sd-field">
                <span>Fixture count</span>
                <input
                  type="number"
                  aria-label="Auto-place fixture count"
                  min={1}
                  max={MAX_AUTO_PLACE_COUNT}
                  step={1}
                  value={count}
                  onChange={e => setCount(Math.max(1, Math.min(MAX_AUTO_PLACE_COUNT, Math.round(Number(e.target.value) || 1))))}
                />
              </label>
            ) : (
              <label className="sd-field">
                <span>Spacing (m)</span>
                <input
                  type="number"
                  aria-label="Auto-place spacing (m)"
                  min={MIN_AUTO_PLACE_SPACING_M}
                  max={25}
                  step={0.1}
                  value={spacingM}
                  onChange={e => setSpacingM(Math.max(MIN_AUTO_PLACE_SPACING_M, Number(e.target.value) || MIN_AUTO_PLACE_SPACING_M))}
                />
              </label>
            )}
          </div>
          <div className="sd-fields">
            {!preview?.closed && (
              <label className="sd-field">
                <span>End inset (m)</span>
                <input
                  type="number"
                  aria-label="Auto-place end inset (m)"
                  min={0}
                  max={20}
                  step={0.1}
                  value={insetM}
                  onChange={e => setInsetM(Math.max(0, Number(e.target.value) || 0))}
                />
              </label>
            )}
            <label className="sd-field">
              <span>Symmetry</span>
              <select
                aria-label="Auto-place symmetry"
                value={symmetry}
                onChange={e => setSymmetry(e.target.value as AutoPlaceSymmetry)}
              >
                <option value="center_even">Center even</option>
                <option value="left_to_right">Left to right</option>
                <option value="mirrored_pairs">Mirrored pairs</option>
              </select>
            </label>
          </div>
          <div className="sd-fields">
            <label className="sd-field">
              <span>Default aim</span>
              <select
                aria-label="Auto-place default aim"
                value={aim}
                onChange={e => setAim(e.target.value as AutoPlaceAim)}
              >
                <option value="downstage">Downstage</option>
                <option value="center">Center stage</option>
                <option value="fan_out">Fan out</option>
                <option value="fan_in">Fan in</option>
                <option value="perpendicular">Perpendicular to truss</option>
              </select>
            </label>
            {!simulated?.converted && (
              <label className="sd-field">
                <span>Placement mode</span>
                <select
                  aria-label="Auto-place action"
                  value={action}
                  onChange={e => setAction(e.target.value as AutoPlaceAction)}
                >
                  <option value="add">Add to truss</option>
                  <option value="replace">Replace existing</option>
                </select>
              </label>
            )}
          </div>

          {preview && (
            <div className="sd-auto-summary" data-testid="auto-place-summary">
              <p className="sd-note">
                <strong>{preview.count}</strong> {preview.count === 1 ? 'fixture' : 'fixtures'}
                {preview.count > 1 && ` · ${formatMetresOrFeet(preview.effectiveSpacingM, displayUnit)} spacing`}
                {' · '}truss {formatMetresOrFeet(preview.totalLengthM, displayUnit)}
              </p>
              {preview.clamped && (
                <p className="sd-note text-amber-300">
                  {preview.requestedCount > MAX_AUTO_PLACE_COUNT
                    ? `Clamped from ${preview.requestedCount} to ${MAX_AUTO_PLACE_COUNT} fixtures.`
                    : 'Inset exceeds truss length; placing 1 fixture at centre.'}
                </p>
              )}
              {preview.rigCapOverflow ? (
                <p className="sd-note text-amber-300" role="alert">
                  Exceeds the 1,024-fixture rig limit ({preview.remainingRigCapacity} remaining).
                </p>
              ) : preview.dmxOverflow ? (
                <p className="sd-note text-amber-300" role="alert">
                  Not enough free DMX channels across universes 1–16.
                </p>
              ) : (
                <p className="sd-note">
                  DMX: {preview.dmxSlices.map(s => `${formatDmxLabel(s.dmxUniverse, s.dmxStartChannel)}–${String(s.endChannel).padStart(3, '0')}`).join(', ')}
                </p>
              )}
            </div>
          )}

          {confirmReplace && replaceImpact ? (
            <div role="group" aria-label="Confirm replace fixtures" className="rounded border border-amber-400/40 bg-amber-950/40 p-2 space-y-1">
              <p className="sd-note text-amber-200">
                Replacing removes {replaceImpact.existingFixtures} existing {replaceImpact.existingFixtures === 1 ? 'fixture' : 'fixtures'}
                {replaceImpact.customOverrides > 0 ? ` (${replaceImpact.customOverrides} custom overrides` : ''}
                {replaceImpact.focusMarks > 0 ? `${replaceImpact.customOverrides > 0 ? ', ' : ' ('}${replaceImpact.focusMarks} focus marks` : ''}
                {replaceImpact.organizationMembers > 0 ? `${replaceImpact.customOverrides > 0 || replaceImpact.focusMarks > 0 ? ', ' : ' ('}${replaceImpact.organizationMembers} layer/class links` : ''}
                {replaceImpact.customOverrides > 0 || replaceImpact.focusMarks > 0 || replaceImpact.organizationMembers > 0 ? ')' : ''}.
              </p>
              <div className="sd-path-actions">
                <button type="button" className="sd-positive" onClick={() => runApply(true)}>Confirm replace</button>
                <button type="button" onClick={() => setConfirmReplace(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="sd-positive"
              disabled={!preview || preview.dmxOverflow || preview.rigCapOverflow}
              onClick={() => runApply(false)}
            >
              {simulated?.converted ? 'Convert & place fixtures' : 'Place fixtures'}
            </button>
          )}
        </div>
      )}
    </details>
  );
}
