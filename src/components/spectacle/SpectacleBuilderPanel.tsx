import React, { useEffect, useMemo, useRef, useState } from 'react';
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

const S = {
  root: { display: 'flex', flexDirection: 'column', gap: 8, padding: 8, fontSize: 11, color: '#d4d4d8' },
  banner: {
    padding: '4px 8px', borderRadius: 4, border: '1px solid rgba(251,191,36,0.7)', background: 'rgba(245,158,11,0.18)',
    color: '#fde68a', fontWeight: 700, letterSpacing: '0.06em', textAlign: 'center',
  },
  row: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  cols: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)', gap: 8 },
  box: { border: '1px solid rgba(255,255,255,0.1)', borderRadius: 4, padding: 6, minWidth: 0 },
  head: { fontWeight: 700, color: '#a1a1aa', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' },
  btn: {
    padding: '2px 6px', borderRadius: 3, border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.06)',
    color: '#e4e4e7', cursor: 'pointer', fontSize: 11,
  },
  // Full `border` shorthand (never `borderColor`): React warns when a toggled longhand mixes with the base shorthand.
  on: { border: '1px solid rgba(251,191,36,0.8)', background: 'rgba(245,158,11,0.25)' },
  item: { display: 'block', width: '100%', textAlign: 'left', padding: '2px 4px', borderRadius: 3, cursor: 'pointer', background: 'transparent', color: 'inherit', border: '1px solid transparent' },
  num: { width: 58, background: 'rgba(0,0,0,0.35)', color: '#e4e4e7', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 3, padding: '1px 3px', fontSize: 11 },
  text: { width: '100%', background: 'rgba(0,0,0,0.35)', color: '#e4e4e7', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 3, padding: '1px 3px', fontSize: 11 },
  dim: { color: '#71717a' },
  err: { color: '#fca5a5' },
} satisfies Record<string, React.CSSProperties>;

const round = (v: number) => Math.round(v * 100) / 100;
const keyOf = (ref: SpectacleFixtureRef) => `spectacle:${ref.kind}:${ref.id}`;

function NumField({ label, value, onCommit, testId }: { label: string; value: number; onCommit: (v: number) => void; testId?: string }) {
  return (
    <label style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}>
      <span style={S.dim}>{label}</span>
      <input
        key={value}
        type="number"
        step="0.1"
        defaultValue={round(value)}
        data-testid={testId}
        style={S.num}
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
    <div style={S.root} data-testid="spectacle-panel-loading">
      <div style={S.banner} role="note">{SPECTACLE_PREVIEW_BANNER}</div>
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
    <div style={S.root} data-testid="spectacle-panel">
      <div style={S.banner} role="note" data-testid="spectacle-preview-banner">{SPECTACLE_PREVIEW_BANNER}</div>

      <div style={S.row}>
        {palette.map((p) => (
          <button key={p.testId} type="button" style={S.btn} data-testid={p.testId} onClick={() => run(`Spectacle ${p.label.slice(2)} placed`, p.add)}>
            {p.label}{p.count && <span style={S.dim}> {p.count}</span>}
          </button>
        ))}
        <span style={{ marginLeft: 'auto' }} data-testid="spectacle-badge">
          {stats ? `${stats.fixtures} fixtures · ${stats.markers} markers · gain ${stats.governorGain.toFixed(2)}` : `${fixtures.length} fixtures`}
        </span>
      </div>
      {error && <div style={S.err} role="alert" data-testid="spectacle-error">{error}</div>}

      <div style={S.cols}>
        <div style={S.box}>
          <div style={S.head}>Fixtures ({fixtures.length})</div>
          <div style={{ maxHeight: 160, overflowY: 'auto' }} data-testid="spectacle-fixture-list">
            {fixtures.length === 0 && <div style={S.dim}>Place fixtures from the palette — on any venue.</div>}
            {fixtures.map((f) => (
              <button
                key={keyOf(f.ref)}
                type="button"
                data-testid={`spectacle-fixture-${f.ref.id}`}
                style={{ ...S.item, ...(sameFixtureRef(f.ref, selected) ? S.on : null) }}
                onClick={() => setSelected(f.ref)}
              >
                {f.label} <span style={S.dim}>{f.variant}</span>
              </button>
            ))}
          </div>
        </div>

        <div style={S.box} data-testid="spectacle-inspector">
          <div style={S.head}>Inspector</div>
          {!selectedFixture || !ref ? <div style={S.dim}>Select a fixture.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <input
                key={`${keyOf(ref)}:${selectedFixture.label}`}
                style={S.text}
                defaultValue={selectedFixture.label}
                aria-label="Fixture label"
                onBlur={(e) => {
                  const label = e.currentTarget.value.trim().slice(0, 128);
                  if (label && label !== selectedFixture.label) run('Spectacle fixture renamed', (d) => updateSpectacleFixture(d, ref, { label }));
                }}
              />
              <div style={S.row}>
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
              <div style={S.row}>
                <button type="button" style={{ ...S.btn, ...(gizmoMode === 'translate' ? S.on : null) }} data-testid="spectacle-gizmo-move" onClick={() => setGizmoMode((m) => (m === 'translate' ? null : 'translate'))}>Move gizmo</button>
                <button type="button" style={{ ...S.btn, ...(gizmoMode === 'rotate' ? S.on : null) }} data-testid="spectacle-gizmo-rotate" onClick={() => setGizmoMode((m) => (m === 'rotate' ? null : 'rotate'))}>Rotate gizmo</button>
                <button type="button" style={S.btn} data-testid="spectacle-duplicate" onClick={() => run('Spectacle fixture duplicated', (d) => duplicateSpectacleFixture(d, ref))}>Duplicate</button>
                <button
                  type="button"
                  style={S.btn}
                  data-testid="spectacle-delete"
                  onClick={() => { run('Spectacle fixture deleted', (d) => deleteSpectacleFixture(d, ref)); setSelected(null); }}
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={S.box} data-testid="spectacle-programs">
          <div style={S.head}>Programs ({programs.length})</div>
          <div style={S.row}>
            <button
              type="button"
              style={S.btn}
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
              <button key={p.id} type="button" style={{ ...S.btn, ...(p.id === programId ? S.on : null) }} onClick={() => setProgramId(p.id)}>{p.label ?? p.id}</button>
            ))}
          </div>
          {program && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
              <div style={S.row}>
                <NumField
                  label="Length s"
                  value={program.durationMs / 1000}
                  onCommit={(v) => run('Spectacle program length', (d) => upsertSpectacleProgram(d, { ...program, durationMs: Math.round(v * 1000) }))}
                />
                <button type="button" style={S.btn} onClick={removeProgram}>Delete program</button>
              </div>
              <div style={S.row}>
                <select value={cueId} onChange={(e) => setCueId(e.currentTarget.value)} style={S.num} aria-label="Cue">
                  <option value="">Cue…</option>
                  {host.cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <button type="button" style={S.btn} disabled={!cueId} onClick={() => bindCue('start')}>Start on cue</button>
                <button type="button" style={S.btn} disabled={!cueId} onClick={() => bindCue('stop')}>Stop on cue</button>
                <button type="button" style={S.btn} disabled={!cueId} onClick={() => bindCue('remove')}>Unbind</button>
              </div>
              <div style={S.row}>
                <button type="button" style={S.btn} data-testid="spectacle-start-playhead" onClick={() => bindTake('start')}>
                  Start at playhead {formatSequencerTime(take.timeMs)}
                </button>
                <button type="button" style={S.btn} data-testid="spectacle-stop-playhead" onClick={() => bindTake('stop')}>Stop at playhead</button>
                <button type="button" style={S.btn} onClick={() => bindTake('remove')}>Unbind at playhead</button>
              </div>
              <div style={S.row}>
                <label style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}>
                  <span style={S.dim}>At (s)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    value={atSec}
                    style={S.num}
                    data-testid="spectacle-at-seconds"
                    onChange={(e) => setAtSec(e.currentTarget.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') addAt(); }}
                  />
                </label>
                <button type="button" style={S.btn} data-testid="spectacle-add-to-timeline" onClick={addAt}>Add to timeline</button>
              </div>
            </div>
          )}
          <div style={{ ...S.head, marginTop: 6 }}>Timeline Sequencer ({sequence.length})</div>
          <div style={{ maxHeight: 120, overflowY: 'auto' }} data-testid="spectacle-sequencer">
            {sequence.length === 0 && <div style={S.dim}>No program cues yet — pick a program and add it at a time, even on a blank timeline.</div>}
            {sequence.map((entry) => (
              <div key={entry.atMs} style={S.row} data-testid={`spectacle-seq-${entry.atMs}`}>
                <span style={{ fontFamily: 'monospace' }}>{formatSequencerTime(entry.atMs)}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  {entry.starts.map((s) => `▶ ${programLabel(s.programId)}`).concat(entry.stops.map((id) => `■ ${programLabel(id)}`)).join(' · ')}
                </span>
                <button type="button" style={S.btn} title="Jump the playhead here" onClick={() => take.seek(entry.atMs)}>Jump</button>
                <button type="button" style={S.btn} title="Remove these program cues" onClick={() => unbindAt(entry.atMs)}>Unbind</button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={S.row}>
        <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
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
          <span style={S.dim}>{Math.round(master * 100)}%</span>
        </label>
        {SPECTACLE_PANEL_SLOTS.map((slot) => (
          <span key={slot.id} data-spectacle-slot={slot.id} style={{ ...S.box, ...S.dim, padding: '2px 6px' }}>{slot.label}</span>
        ))}
      </div>
    </div>
  );
}
