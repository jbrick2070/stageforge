import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { SPECTACLE_UI } from './spectacleUi';
import type { SpectacleEditResult } from '../../data/spectacleEdit';
import type {
  SpectacleDocument,
  SpectacleFixtureRef,
  SpectacleGizmoCommit,
  SpectaclePanelHost,
  SpectaclePanelStats,
  SpectacleShowFields,
} from '../../types/spectacleTypes';
import type { ShowCue } from '../../types/show';
import type { ShowTimeline } from '../../data/showFile';
import type { GizmoCapabilities, GizmoMode, GizmoStartPose } from '../../data/viewportTransform';

/**
 * Wave F1 Spectacle builder (lazy; `0 B` in the startup closures). Planet-Coaster-style authoring infrastructure:
 * place / move / duplicate / delete flame, fountain, underwater light, firework rack and drone fixtures on ANY venue,
 * author programs and bind them to cues or take events. Every edit is one undoable `applyDocumentEdit`.
 *
 * VIRTUAL PREVIEW ONLY — this panel never reaches DMX, Art-Net/sACN/OSC/MTC output, desktop send IPC or devices.
 */

export const SPECTACLE_PREVIEW_BANNER = 'VIRTUAL PREVIEW — NOT A FIRING / FLIGHT SYSTEM';

/** Future-wave mount points; F2–F5 replace these placeholders with their editors. */
export const SPECTACLE_PANEL_SLOTS = Object.freeze([
  { id: 'f2-flames-fountains', label: 'F2 · Flames & Dancing Fountains' },
  { id: 'f3-fireworks', label: 'F3 · Sky Fireworks & Finale3D CSV' },
  { id: 'f4-drones', label: 'F4 · Drone Swarm & Skybrush Import' },
  { id: 'f5-ltc', label: 'F5 · Audio LTC Decode & Chase' },
]);

const GIZMO_CAPS: GizmoCapabilities = { supported: true, translate: true, rotate: true, axes: { x: true, y: true, z: true } };

const C = SPECTACLE_UI;
import LtcEditor from './LtcEditor';
const FlameFountainEditor = React.lazy(() => import('./FlameFountainEditor'));
const FireworksEditor = React.lazy(() => import('./FireworksEditor'));
const DroneEditor = React.lazy(() => import('./DroneEditor'));

/** `L7`: a failed lazy load / render of the F2 editor stays inside its slot (Retry remounts it). */
class EditorBoundary extends React.Component<{ className: string; children: React.ReactNode; name?: string; testId?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(`[StageForge:${this.props.testId ?? 'f2-editor-error'}]`, error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={this.props.className} data-testid={this.props.testId ?? "f2-editor-error"}>
        {this.props.name ?? 'Flame & fountain'} editor failed to load.{' '}
        <button type="button" className="underline" onClick={() => this.setState({ failed: false })}>Retry</button>
      </div>
    );
  }
}

const round = (v: number) => Math.round(v * 100) / 100;
const keyOf = (ref: SpectacleFixtureRef) => `spectacle:${ref.kind}:${ref.id}`;

function NumField({ label, value, onCommit, testId }: { label: string; value: number; onCommit: (v: number) => void; testId?: string }) {
  return (
    <label className={C.label}>
      <span className={C.dim}>{label}</span>
      <input
        key={value}
        type="number"
        step="0.1"
        defaultValue={round(value)}
        data-testid={testId}
        className={C.num}
        onBlur={(e) => {
          const v = Number(e.currentTarget.value);
          if (Number.isFinite(v) && v !== round(value)) onCommit(v);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
    </label>
  );
}

type SpectacleEditApi = typeof import('../../data/spectacleEdit');

/** One undoable authoring change (every field optional; applied inside ONE `applyDocumentEdit`). */
interface PanelChange {
  fx?: SpectacleShowFields;
  cues?: ShowCue[];
  timeline?: ShowTimeline;
}

/** Lazy entry: the authoring API (`spectacleEdit`) loads only when the Spectacle tab first opens. */
export default function SpectacleBuilderPanel({ host }: { host: SpectaclePanelHost }) {
  const [api, setApi] = useState<SpectacleEditApi | null>(null);
  useEffect(() => {
    let live = true;
    void import('../../data/spectacleEdit').then((m) => { if (live) setApi(m); });
    return () => { live = false; };
  }, []);
  if (api) return <SpectacleBuilder host={host} api={api} />;
  return (
    <div className={C.root} data-testid="spectacle-panel-loading">
      <div className={C.banner} role="note">{SPECTACLE_PREVIEW_BANNER}</div>
    </div>
  );
}

function SpectacleBuilder({ host, api }: { host: SpectaclePanelHost; api: SpectacleEditApi }) {
  const {
    addDroneGroup, addFireworkRack, addFireworkRackRow, addFlameFixture, addFlameRow, addFountainFixture, addFountainRow,
    addWaterLightFixture, bindProgramToCue, bindProgramToTimelineEvent, createEmptySpectacle, deleteSpectacleFixture,
    deleteSpectacleProgram, duplicateSpectacleFixture, findSpectacleFixture, formatSequencerTime, listSpectacleFixtures,
    listTimelineSpectacleBindings, nextSpectacleProgramId, removeProgramFromCues, removeProgramFromTimeline, sameFixtureRef,
    SPECTACLE_FIXTURE_CAPS, spectacleFixtureCounts, transformSpectacleFixture, unbindTimelineSpectacleAt,
    updateSpectacleFixture, upsertSpectacleProgram,
  } = api;
  const doc = host.fx.spectacle;
  const [selected, setSelected] = useState<SpectacleFixtureRef | null>(null);
  const [programId, setProgramId] = useState<string | null>(null);
  const [cueId, setCueId] = useState<string>('');
  const [gizmoMode, setGizmoMode] = useState<GizmoMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [master, setMaster] = useState(() => host.engine.getSpectacleMaster());
  const [stats, setStats] = useState<SpectaclePanelStats | null>(null);
  const [atSec, setAtSec] = useState('');

  const fixtures = useMemo(() => listSpectacleFixtures(doc), [doc]);
  const counts = useMemo(() => spectacleFixtureCounts(doc), [doc]);
  const selectedFixture = selected ? fixtures.find((f) => sameFixtureRef(f.ref, selected)) : undefined;
  const programs = doc?.programs ?? [];
  const program = programs.find((p) => p.id === programId);

  const take = host.take.current;
  const sequence = useMemo(() => listTimelineSpectacleBindings(take.timeline), [take.timeline, listTimelineSpectacleBindings]);
  const programLabel = (id: string) => programs.find((p) => p.id === id)?.label ?? id;
  const commit = (label: string, change: PanelChange) => {
    host.apply(label, () => {
      if (change.cues) host.setCues(change.cues);
      if (change.fx) host.setFx(change.fx);
      if (change.timeline) host.take.current.replace(change.timeline, 'keep');
    });
    setError(null);
  };
  /** One undoable document mutation; returns `false` (and shows the reason) when the edit was rejected. */
  const run = (label: string, mutate: (base: SpectacleDocument) => SpectacleDocument | SpectacleEditResult): boolean => {
    try {
      const out = mutate(doc ?? createEmptySpectacle());
      const next = 'refs' in out ? out.doc : out;
      commit(label, { fx: { ...host.fx, spectacle: next } });
      if ('refs' in out && out.refs.length > 0) setSelected(out.refs[out.refs.length - 1]);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };
  /** F4: imported trajectory bundle assets + the spectacle patch in ONE undoable edit (atomic: assets first). */
  const commitWithAssets = (label: string, mutate: (base: SpectacleDocument) => SpectacleEditResult, assets: readonly import('../../data/bundleAssets').BundleAssetInput[]): boolean => {
    try {
      const out = mutate(doc ?? createEmptySpectacle());
      if (assets.length && !host.addAssets) throw new Error('This view cannot store imported drone trajectories.');
      host.apply(label, () => {
        if (assets.length) host.addAssets!(assets);
        host.setFx({ ...host.fx, spectacle: out.doc });
      });
      setError(null);
      if (out.refs.length > 0) setSelected(out.refs[out.refs.length - 1]);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  // Gizmo commits for `spectacle:` organization keys are routed here by App's single gizmo listener.
  const latest = useRef({ doc, host, run });
  latest.current = { doc, host, run };
  useEffect(() => {
    const gizmo = host.gizmo;
    gizmo.current = (c: SpectacleGizmoCommit) => {
      const { doc: d } = latest.current;
      const [scope, kind, ...rest] = c.start.organizationKey.split(':');
      if (scope !== 'spectacle') return false;
      const ref = { kind, id: rest.join(':') } as SpectacleFixtureRef;
      if (!d || !findSpectacleFixture(d, ref)) return false;
      latest.current.run(c.mode === 'rotate' ? 'Spectacle fixture rotated' : 'Spectacle fixture moved', (base) =>
        transformSpectacleFixture(base, ref, [c.next.x, c.next.y, c.next.z], c.mode === 'rotate' ? c.next.yawDeg : undefined));
      return true;
    };
    return () => { if (gizmo.current) gizmo.current = null; };
  }, [host.gizmo, findSpectacleFixture, transformSpectacleFixture]);

  // (Re)attach the transform gizmo to the selected fixture's live pose.
  useEffect(() => {
    const engine = host.engine;
    if (!gizmoMode || !selectedFixture) {
      if (gizmoMode && !selectedFixture) setGizmoMode(null);
      return;
    }
    const [x, y, z] = selectedFixture.positionM;
    const pose: GizmoStartPose = {
      kind: 'model', previewKind: 'bounds', organizationKey: keyOf(selectedFixture.ref), targetId: selectedFixture.ref.id,
      x, y, z, yawRad: (selectedFixture.yawDeg * Math.PI) / 180, authoredY: y,
    };
    if (!engine.setTransformGizmo(gizmoMode, pose, GIZMO_CAPS, 0)) setGizmoMode(null);
    return () => { engine.detachTransformGizmoIfTarget(pose.organizationKey); };
  }, [gizmoMode, selectedFixture, host.engine]);

  // Status badge: runtime stats (lazy runtime loads on the first non-empty document).
  useEffect(() => {
    const tick = () => setStats(host.engine.getSpectacleStats());
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [host.engine]);

  // `L6`: App (selection change, blocked edit, another gizmo) may detach the engine gizmo; mirror it in the toggle.
  const selectedKey = selectedFixture ? keyOf(selectedFixture.ref) : null;
  useEffect(() => {
    if (gizmoMode && stats && stats.gizmoKey !== selectedKey) setGizmoMode(null);
    // Only re-check when a fresh stats sample arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats]);

  // `L6`: click a placed fixture's marker in the 3D viewport to select it (a drag never selects).
  useEffect(() => {
    const engine = host.engine;
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      down = e.button === 0 && e.target instanceof HTMLCanvasElement ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      const start = down;
      down = null;
      if (!start || !(e.target instanceof HTMLCanvasElement) || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return;
      const hit = engine.getSpectacleMarkerAt(e.clientX, e.clientY);
      if (hit) setSelected(hit);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
    };
  }, [host.engine]);

  const palette: { label: string; testId: string; count: string; add: (d: SpectacleDocument) => SpectacleEditResult }[] = [
    { label: '+ Flame', testId: 'spectacle-add-flame', count: `${counts.flameNozzles}/${SPECTACLE_FIXTURE_CAPS.flames}`, add: (d) => addFlameFixture(d, 'projector', [0, 0, 2]) },
    { label: '+ Flame row ×6', testId: 'spectacle-add-flame-row', count: '', add: (d) => addFlameRow(d, 6, 10, 3, 0) },
    { label: '+ Fountain', testId: 'spectacle-add-fountain', count: `${counts.fountainJets}/${SPECTACLE_FIXTURE_CAPS.fountains}`, add: (d) => addFountainFixture(d, 'arc', [0, 0, 6]) },
    { label: '+ Fountain row ×8', testId: 'spectacle-add-fountain-row', count: '', add: (d) => addFountainRow(d, 8, 14, 6, 0) },
    { label: '+ Underwater light', testId: 'spectacle-add-water-light', count: `${counts.waterLights}/${SPECTACLE_FIXTURE_CAPS.waterLights}`, add: (d) => addWaterLightFixture(d, [0, -0.2, 6]) },
    { label: '+ Firework rack', testId: 'spectacle-add-rack', count: `${counts.racks}/${SPECTACLE_FIXTURE_CAPS.racks}`, add: (d) => addFireworkRack(d, [0, 0, -12]) },
    { label: '+ Rack row ×5', testId: 'spectacle-add-rack-row', count: '', add: (d) => addFireworkRackRow(d, 5, 24, -12, 0) },
    { label: '+ Drones ×100', testId: 'spectacle-add-drones', count: `${counts.drones}/${SPECTACLE_FIXTURE_CAPS.drones}`, add: (d) => addDroneGroup(d, [0, 40, -30], 100) },
  ];

  const ref = selectedFixture?.ref;
  const setMasterLevel = (v: number) => {
    const level = Math.min(1, Math.max(0, v)) || 0;
    setMaster(level);
    host.engine.setSpectacleMaster(level);
  };

  const bindCue = (action: 'start' | 'stop' | 'remove') => {
    if (!program || !cueId) return;
    try {
      commit(`Spectacle ${action === 'remove' ? 'unbound from' : 'bound to'} cue`, { cues: bindProgramToCue(host.cues, cueId, program.id, action) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  /**
   * Bind the selected program on the take at `atMs` (default: the playhead). Works from a BLANK timeline too: the
   * current desk frame seeds Event 0 so an entire show can be sequenced from scratch (`H5`).
   */
  const bindTake = (action: 'start' | 'stop' | 'remove', atMs = take.playhead?.() ?? take.timeMs) => {
    if (!program) return;
    try {
      const blank = !take.timeline?.events.length;
      commit(`Spectacle ${action === 'remove' ? 'unbound from' : 'bound to'} take`, {
        timeline: bindProgramToTimelineEvent(take.timeline, atMs, program.id, action, blank ? take.sample() : undefined, program.durationMs),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const addAt = () => {
    const sec = Number(atSec);
    if (atSec.trim() === '' || !Number.isFinite(sec) || sec < 0) {
      setError('Enter a start time in seconds (0 or more).');
      return;
    }
    bindTake('start', Math.round(sec * 1000));
  };
  const unbindAt = (atMs: number) => {
    if (!take.timeline) return;
    try {
      commit('Spectacle unbound from take', { timeline: unbindTimelineSpectacleAt(take.timeline, atMs) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const removeProgram = () => {
    if (!program || !doc) return;
    try {
      commit('Spectacle program deleted', {
        fx: { ...host.fx, spectacle: deleteSpectacleProgram(doc, program.id) },
        cues: removeProgramFromCues(host.cues, program.id),
        ...(take.timeline ? { timeline: removeProgramFromTimeline(take.timeline, program.id) } : {}),
      });
      setProgramId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={C.root} data-testid="spectacle-panel">
      <div className={C.banner} role="note" data-testid="spectacle-preview-banner">{SPECTACLE_PREVIEW_BANNER}</div>

      <div className={C.row}>
        {palette.map((p) => (
          <button key={p.testId} type="button" className={C.btn} data-testid={p.testId} onClick={() => run(`Spectacle ${p.label.slice(2)} placed`, p.add)}>
            {p.label}{p.count && <span className={C.dim}>{p.count}</span>}
          </button>
        ))}
        <span className="ml-auto font-mono-tech text-[10px] text-zinc-400" data-testid="spectacle-badge">
          {stats ? `${stats.fixtures} fixtures · ${stats.markers} markers · gain ${stats.governorGain.toFixed(2)}` : `${fixtures.length} fixtures`}
        </span>
      </div>
      {error && <div className={C.err} role="alert" data-testid="spectacle-error">{error}</div>}

      <div className={C.cols}>
        <div className={C.card}>
          <div className={C.head}>Fixtures ({fixtures.length})</div>
          <div className="max-h-40 overflow-y-auto" data-testid="spectacle-fixture-list">
            {fixtures.length === 0 && <div className={C.dim}>Place fixtures from the palette — on any venue.</div>}
            {fixtures.map((f) => (
              <button
                key={keyOf(f.ref)}
                type="button"
                data-testid={`spectacle-fixture-${f.ref.id}`}
                className={sameFixtureRef(f.ref, selected) ? C.itemOn : C.item}
                onClick={() => setSelected(f.ref)}
              >
                {f.label} <span className={C.dim}>{f.variant}</span>
              </button>
            ))}
          </div>
        </div>

        <div className={C.card} data-testid="spectacle-inspector">
          <div className={C.head}>Inspector</div>
          {!selectedFixture || !ref ? <div className={C.dim}>Select a fixture.</div> : (
            <div className="flex flex-col gap-1">
              <input
                key={`${keyOf(ref)}:${selectedFixture.label}`}
                className={C.text}
                defaultValue={selectedFixture.label}
                aria-label="Fixture label"
                onBlur={(e) => {
                  const label = e.currentTarget.value.trim().slice(0, 128);
                  if (label && label !== selectedFixture.label) run('Spectacle fixture renamed', (d) => updateSpectacleFixture(d, ref, { label }));
                }}
              />
              <div className={C.row}>
                {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                  <NumField
                    key={axis}
                    label={axis}
                    testId={`spectacle-pos-${axis.toLowerCase()}`}
                    value={selectedFixture.positionM[i]}
                    onCommit={(v) => run('Spectacle fixture moved', (d) => {
                      const p = [...selectedFixture.positionM];
                      p[i] = v;
                      return transformSpectacleFixture(d, ref, p);
                    })}
                  />
                ))}
                <NumField label="Yaw°" value={selectedFixture.yawDeg} onCommit={(v) => run('Spectacle fixture rotated', (d) => transformSpectacleFixture(d, ref, selectedFixture.positionM, v))} />
              </div>
              <div className={C.row}>
                <button type="button" className={gizmoMode === 'translate' ? C.btnOn : C.btn} data-testid="spectacle-gizmo-move" onClick={() => setGizmoMode((m) => (m === 'translate' ? null : 'translate'))}>Move gizmo</button>
                <button type="button" className={gizmoMode === 'rotate' ? C.btnOn : C.btn} data-testid="spectacle-gizmo-rotate" onClick={() => setGizmoMode((m) => (m === 'rotate' ? null : 'rotate'))}>Rotate gizmo</button>
                <button type="button" className={C.btn} data-testid="spectacle-duplicate" onClick={() => run('Spectacle fixture duplicated', (d) => duplicateSpectacleFixture(d, ref))}>Duplicate</button>
                <button
                  type="button"
                  className={C.btn}
                  data-testid="spectacle-delete"
                  onClick={() => { run('Spectacle fixture deleted', (d) => deleteSpectacleFixture(d, ref)); setSelected(null); }}
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>

        <div className={C.card} data-testid="spectacle-programs">
          <div className={C.head}>Programs ({programs.length})</div>
          <div className={C.row}>
            <button
              type="button"
              className={C.btn}
              data-testid="spectacle-add-program"
              onClick={() => {
                const id = nextSpectacleProgramId(doc);
                if (run('Spectacle program added', (d) => upsertSpectacleProgram(d, { id, label: `Program ${programs.length + 1}`, durationMs: 30000 }))) {
                  setProgramId(id);
                }
              }}
            >
              + Program
            </button>
            {programs.map((p) => (
              <button key={p.id} type="button" className={p.id === programId ? C.btnOn : C.btn} onClick={() => setProgramId(p.id)}>{p.label ?? p.id}</button>
            ))}
          </div>
          {program && (
            <div className="mt-1 flex flex-col gap-1">
              <div className={C.row}>
                <NumField
                  label="Length s"
                  value={program.durationMs / 1000}
                  onCommit={(v) => run('Spectacle program length', (d) => upsertSpectacleProgram(d, { ...program, durationMs: Math.round(v * 1000) }))}
                />
                <button type="button" className={C.btn} onClick={removeProgram}>Delete program</button>
              </div>
              <div className={C.row}>
                <select value={cueId} onChange={(e) => setCueId(e.currentTarget.value)} className={C.num} aria-label="Cue">
                  <option value="">Cue…</option>
                  {host.cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <button type="button" className={C.btn} disabled={!cueId} onClick={() => bindCue('start')}>Start on cue</button>
                <button type="button" className={C.btn} disabled={!cueId} onClick={() => bindCue('stop')}>Stop on cue</button>
                <button type="button" className={C.btn} disabled={!cueId} onClick={() => bindCue('remove')}>Unbind</button>
              </div>
              <div className={C.row}>
                <button type="button" className={C.btn} data-testid="spectacle-start-playhead" onClick={() => bindTake('start')}>
                  Start at playhead {formatSequencerTime(take.timeMs)}
                </button>
                <button type="button" className={C.btn} data-testid="spectacle-stop-playhead" onClick={() => bindTake('stop')}>Stop at playhead</button>
                <button type="button" className={C.btn} onClick={() => bindTake('remove')}>Unbind at playhead</button>
              </div>
              <div className={C.row}>
                <label className={C.label}>
                  <span className={C.dim}>At (s)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={atSec}
                    className={C.num}
                    data-testid="spectacle-at-seconds"
                    onChange={(e) => setAtSec(e.currentTarget.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') addAt(); }}
                  />
                </label>
                <button type="button" className={C.btn} data-testid="spectacle-add-to-timeline" onClick={addAt}>Add to timeline</button>
              </div>
            </div>
          )}
          <div className={`${C.head} mt-1.5`}>Timeline Sequencer ({sequence.length})</div>
          <div className="max-h-32 overflow-y-auto" data-testid="spectacle-sequencer">
            {sequence.length === 0 && <div className={C.dim}>No program cues yet — pick a program and add it at a time, even on a blank timeline.</div>}
            {sequence.map((entry) => (
              <div key={entry.atMs} className={C.row} data-testid={`spectacle-seq-${entry.atMs}`}>
                <span className="font-mono-tech">{formatSequencerTime(entry.atMs)}</span>
                <span className="min-w-0 flex-1">
                  {entry.starts.map((s) => `▶ ${programLabel(s.programId)}`).concat(entry.stops.map((id) => `■ ${programLabel(id)}`)).join(' · ')}
                </span>
                <button type="button" className={C.btn} title="Jump the playhead here" onClick={() => take.seek(entry.atMs)}>Jump</button>
                <button type="button" className={C.btn} title="Remove these program cues" onClick={() => unbindAt(entry.atMs)}>Unbind</button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className={C.row}>
        <label className={C.label}>
          <span>Spectacle master</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={master}
            data-testid="spectacle-master"
            onChange={(e) => setMasterLevel(Number(e.currentTarget.value))}
          />
          <span className={C.dim}>{Math.round(master * 100)}%</span>
        </label>
      </div>

      <div className={C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[0].id}>
        <div className={C.head}>{SPECTACLE_PANEL_SLOTS[0].label}</div>
        <EditorBoundary className={C.err}>
        <Suspense fallback={<div className={C.dim} data-testid="f2-editor-loading">Loading flame &amp; fountain editor…</div>}>
          <FlameFountainEditor
            api={api}
            ui={C}
            doc={doc}
            selected={selectedFixture?.ref ?? null}
            program={program}
            engine={host.engine}
            run={run}
            onError={setError}
          />
        </Suspense>
        </EditorBoundary>
      </div>

      <div className={C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[1].id}>
        <div className={C.head}>{SPECTACLE_PANEL_SLOTS[1].label}</div>
        <EditorBoundary className={C.err} name="Fireworks" testId="f3-editor-error">
        <Suspense fallback={<div className={C.dim} data-testid="f3-editor-loading">Loading fireworks editor…</div>}>
          <FireworksEditor
            api={api}
            ui={C}
            doc={doc}
            selected={selectedFixture?.ref ?? null}
            program={program}
            engine={host.engine}
            run={run}
            onError={setError}
            onSelectProgram={setProgramId}
          />
        </Suspense>
        </EditorBoundary>
      </div>

      <div className={C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[2].id}>
        <div className={C.head}>{SPECTACLE_PANEL_SLOTS[2].label}</div>
        <EditorBoundary className={C.err} name="Drone swarm" testId="f4-editor-error">
        <Suspense fallback={<div className={C.dim} data-testid="f4-editor-loading">Loading drone swarm editor…</div>}>
          <DroneEditor
            api={api}
            ui={C}
            doc={doc}
            selected={selectedFixture?.ref ?? null}
            engine={host.engine}
            run={run}
            commitWithAssets={commitWithAssets}
            onError={setError}
          />
        </Suspense>
        </EditorBoundary>
      </div>

      <div className={C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[3].id}>
        <div className={C.head}>{SPECTACLE_PANEL_SLOTS[3].label}</div>
        <LtcEditor
          ui={C}
          audioLtc={host.fx.audioLtc}
          onChange={(label, next) => commit(label, { fx: { ...host.fx, audioLtc: next } })}
        />
      </div>
    </div>
  );
}
