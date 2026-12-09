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
 * Wave F1–F6 Spectacle Builder (lazy; `0 B` in the startup closures). Planet Zoo / Planet Coaster–style authoring
 * workspace following one unified studio flow: Browse → Place → Select → Transform → Customize → Sequence → Preview.
 * Every edit is one undoable `applyDocumentEdit`.
 *
 * VIRTUAL PREVIEW ONLY — this panel never reaches DMX, Art-Net/sACN/OSC/MTC output, desktop send IPC or devices.
 */

export const SPECTACLE_PREVIEW_BANNER = 'VIRTUAL PREVIEW — NOT A FIRING / FLIGHT SYSTEM';

/** Subsystem editor slots (clean studio labels; IDs preserved for E2E & unit contracts). */
export const SPECTACLE_PANEL_SLOTS = Object.freeze([
  { id: 'f2-flames-fountains', label: 'Flames & Dancing Fountains' },
  { id: 'f3-fireworks', label: 'Sky Fireworks & Finale3D Import' },
  { id: 'f4-drones', label: 'Drone Swarm & Skybrush Import' },
  { id: 'f5-ltc', label: 'Show Timecode (Audio LTC)' },
]);

const GIZMO_CAPS: GizmoCapabilities = { supported: true, translate: true, rotate: true, axes: { x: true, y: true, z: true } };

const C = SPECTACLE_UI;
import LtcEditor from './LtcEditor';
const FlameFountainEditor = React.lazy(() => import('./FlameFountainEditor'));
const FireworksEditor = React.lazy(() => import('./FireworksEditor'));
const DroneEditor = React.lazy(() => import('./DroneEditor'));

const KIND_META: Record<SpectacleFixtureRef['kind'], { readonly label: string; readonly color: string; readonly slotIndex: 0 | 1 | 2 }> = {
  flame: { label: 'Flame', color: '#f59e0b', slotIndex: 0 },
  fountain: { label: 'Fountain', color: '#22d3ee', slotIndex: 0 },
  waterLight: { label: 'Light', color: '#34d399', slotIndex: 0 },
  fireworkRack: { label: 'Fireworks', color: '#fb7185', slotIndex: 1 },
  droneGroup: { label: 'Drones', color: '#a78bfa', slotIndex: 2 },
};

/** `L7`: a failed lazy load / render of a lazy editor stays inside its slot (Retry remounts it). */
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
      <div className={this.props.className} data-testid={this.props.testId ?? 'f2-editor-error'}>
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
    setSpectacleEnvironment, SPECTACLE_FIXTURE_CAPS, spectacleFixtureCounts, transformSpectacleFixture, unbindTimelineSpectacleAt,
    updateSpectacleFixture, upsertSpectacleProgram,
  } = api;
  const doc = host.fx.spectacle;
  const [selected, setSelected] = useState<SpectacleFixtureRef | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'flame' | 'fountain' | 'waterLight' | 'fireworkRack' | 'droneGroup'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [launchingShow, setLaunchingShow] = useState(false);
  const [programId, setProgramId] = useState<string | null>(null);
  const [cueId, setCueId] = useState<string>('');
  const [gizmoMode, setGizmoMode] = useState<GizmoMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [master, setMaster] = useState(() => host.engine.getSpectacleMaster());
  const [stats, setStats] = useState<SpectaclePanelStats | null>(null);
  const [atSec, setAtSec] = useState('');

  const rootRef = useRef<HTMLDivElement>(null);
  const fixtures = useMemo(() => listSpectacleFixtures(doc), [doc]);
  const filteredFixtures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fixtures.filter((f) => {
      if (categoryFilter !== 'all' && f.ref.kind !== categoryFilter) return false;
      if (q && !f.label.toLowerCase().includes(q) && !f.variant.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [fixtures, categoryFilter, searchQuery]);
  const counts = useMemo(() => spectacleFixtureCounts(doc), [doc]);
  const selectedFixture = selected ? fixtures.find((f) => sameFixtureRef(f.ref, selected)) : undefined;
  const activeSlotIndex = selectedFixture ? KIND_META[selectedFixture.ref.kind].slotIndex : null;
  const lagoonEnv = doc?.environment?.kind === 'lagoon-night' ? doc.environment : null;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const jumpToSection = (selector: string) => {
    const target = rootRef.current?.querySelector<HTMLElement>(selector);
    target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const launchLagoonShow = async (kind: 'lagoon-nocturne' | 'blank-lagoon') => {
    if (!host.openShowFile || launchingShow) return;
    setLaunchingShow(true);
    setError(null);
    try {
      // Reserve App's open-request token synchronously BEFORE the lazy module import starts (`M3`).
      await host.openShowFile(() =>
        import('../../spectacle/shows/lagoonNocturne/lagoonShow').then((m) => m.createLagoonShowFile(kind)),
      );
      if (mountedRef.current) {
        setSelected(null);
        setProgramId(null);
        setSearchQuery('');
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to open Lagoon show.');
      }
    } finally {
      if (mountedRef.current) setLaunchingShow(false);
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('stageforge-spectacle-open-settled', { detail: { kind } }));
      }
    }
  };
  const programs = doc?.programs ?? [];
  const program = programs.find((p) => p.id === programId);

  const take = host.take.current;
  const sequence = useMemo(() => listTimelineSpectacleBindings(take.timeline), [take.timeline, listTimelineSpectacleBindings]);
  const programLabel = (id: string) => programs.find((p) => p.id === id)?.label ?? id;
  const timelineSpanMs = useMemo(() => {
    const lastSeq = sequence.length > 0 ? sequence[sequence.length - 1].atMs : 0;
    return Math.max(1000, take.timeline?.durationMs ?? 0, lastSeq, take.timeMs);
  }, [sequence, take.timeline?.durationMs, take.timeMs]);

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

  const catalogGroups: Array<{
    readonly title: string;
    readonly color: string;
    readonly primary: { label: string; testId: string; count: string; add: (d: SpectacleDocument) => SpectacleEditResult };
    readonly secondary?: { label: string; testId: string; add: (d: SpectacleDocument) => SpectacleEditResult };
  }> = [
    {
      title: 'Flames',
      color: KIND_META.flame.color,
      primary: { label: '+ Flame', testId: 'spectacle-add-flame', count: `${counts.flameNozzles}/${SPECTACLE_FIXTURE_CAPS.flames}`, add: (d) => addFlameFixture(d, 'projector', [0, 0, 2]) },
      secondary: { label: '+ Row ×6', testId: 'spectacle-add-flame-row', add: (d) => addFlameRow(d, 6, 10, 3, 0) },
    },
    {
      title: 'Fountains',
      color: KIND_META.fountain.color,
      primary: { label: '+ Fountain', testId: 'spectacle-add-fountain', count: `${counts.fountainJets}/${SPECTACLE_FIXTURE_CAPS.fountains}`, add: (d) => addFountainFixture(d, 'arc', [0, 0, 6]) },
      secondary: { label: '+ Row ×8', testId: 'spectacle-add-fountain-row', add: (d) => addFountainRow(d, 8, 14, 6, 0) },
    },
    {
      title: 'Water Lights',
      color: KIND_META.waterLight.color,
      primary: { label: '+ Underwater light', testId: 'spectacle-add-water-light', count: `${counts.waterLights}/${SPECTACLE_FIXTURE_CAPS.waterLights}`, add: (d) => addWaterLightFixture(d, [0, -0.2, 6]) },
    },
    {
      title: 'Fireworks',
      color: KIND_META.fireworkRack.color,
      primary: { label: '+ Firework rack', testId: 'spectacle-add-rack', count: `${counts.racks}/${SPECTACLE_FIXTURE_CAPS.racks}`, add: (d) => addFireworkRack(d, [0, 0, -12]) },
      secondary: { label: '+ Row ×5', testId: 'spectacle-add-rack-row', add: (d) => addFireworkRackRow(d, 5, 24, -12, 0) },
    },
    {
      title: 'Drone Swarm',
      color: KIND_META.droneGroup.color,
      primary: { label: '+ Drones ×100', testId: 'spectacle-add-drones', count: `${counts.drones}/${SPECTACLE_FIXTURE_CAPS.drones}`, add: (d) => addDroneGroup(d, [0, 40, -30], 100) },
    },
  ];

  const ref = selectedFixture?.ref;
  const setMasterLevel = (v: number) => {
    const level = Math.min(1, Math.max(0, v)) || 0;
    setMaster(level);
    host.engine.setSpectacleMaster(level);
  };

  const activeCueId = host.cues.some((c) => c.id === cueId) ? cueId : '';
  const bindCue = (action: 'start' | 'stop' | 'remove') => {
    if (!program || !activeCueId) return;
    try {
      commit(`Spectacle ${action === 'remove' ? 'unbound from' : 'bound to'} cue`, { cues: bindProgramToCue(host.cues, activeCueId, program.id, action) });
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
    <div ref={rootRef} className={C.root} data-testid="spectacle-panel">
      {/* Studio status header: Virtual-preview badge + Spectacle Master (session preview) + live runtime telemetry */}
      <div className={`${C.card} flex flex-wrap items-center justify-between gap-2`}>
        <div className={C.banner} role="note" data-testid="spectacle-preview-banner">{SPECTACLE_PREVIEW_BANNER}</div>
        <div className="flex flex-wrap items-center gap-2">
          <label className={C.label} title="Session preview master level">
            <span className="font-mono-tech text-[10px] uppercase tracking-wider text-zinc-400">Master</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={master}
              className="console-slider w-20"
              data-testid="spectacle-master"
              onChange={(e) => setMasterLevel(Number(e.currentTarget.value))}
            />
            <span className="font-mono-tech text-[10px] text-zinc-300 w-8">{Math.round(master * 100)}%</span>
          </label>
          <span className="font-mono-tech text-[10px] text-zinc-400" data-testid="spectacle-badge">
            {stats ? `${stats.fixtures} fixtures · ${stats.markers} markers · gain ${stats.governorGain.toFixed(2)}` : `${fixtures.length} fixtures`}
          </span>
        </div>
      </div>

      {/* Show environment & quick workspace jump strip */}
      <div className={`${C.card} flex flex-wrap items-center justify-between gap-1.5`} data-testid="spectacle-environment-bar">
        <div className={C.row}>
          <span className={C.pill}>Venue &amp; Show</span>
          <button
            type="button"
            className={lagoonEnv ? C.btnOn : C.btn}
            data-testid="spectacle-toggle-lagoon"
            onClick={() => run(lagoonEnv ? 'Lagoon waterfront disabled' : 'Lagoon waterfront enabled', (d) =>
              setSpectacleEnvironment(d, lagoonEnv ? null : { kind: 'lagoon-night' }))}
          >
            {lagoonEnv ? 'Lagoon Waterfront: ON' : 'Enable Lagoon Waterfront'}
          </button>
          {lagoonEnv && (
            <>
              <NumField
                label="Water m"
                testId="spectacle-lagoon-water-level"
                value={lagoonEnv.waterLevelM}
                onCommit={(v) => run('Lagoon water level updated', (d) => setSpectacleEnvironment(d, { waterLevelM: v }))}
              />
              <NumField
                label="Far clip m"
                testId="spectacle-lagoon-far-clip"
                value={lagoonEnv.farClipM ?? 690}
                onCommit={(v) => run('Lagoon far clip updated', (d) => setSpectacleEnvironment(d, { farClipM: v }))}
              />
            </>
          )}
          {host.openShowFile && (
            <>
              <button
                type="button"
                className={C.btn}
                disabled={launchingShow}
                data-testid="spectacle-launch-blank-lagoon"
                onClick={() => { void launchLagoonShow('blank-lagoon'); }}
              >
                Blank Lagoon Canvas
              </button>
              <button
                type="button"
                className={C.btnPrimary}
                disabled={launchingShow}
                data-testid="spectacle-launch-lagoon-nocturne"
                onClick={() => { void launchLagoonShow('lagoon-nocturne'); }}
              >
                Lagoon Nocturne (360 s)
              </button>
            </>
          )}
        </div>
        <div className={C.row} aria-label="Jump to workspace section">
          <button type="button" className={C.btn} onClick={() => jumpToSection('[data-testid="spectacle-programs"]')}>Timeline</button>
          <button type="button" className={C.btn} onClick={() => jumpToSection('[data-spectacle-slot="f2-flames-fountains"]')}>Flames/Water</button>
          <button type="button" className={C.btn} onClick={() => jumpToSection('[data-spectacle-slot="f3-fireworks"]')}>Fireworks</button>
          <button type="button" className={C.btn} onClick={() => jumpToSection('[data-spectacle-slot="f4-drones"]')}>Drones</button>
          <button type="button" className={C.btn} onClick={() => jumpToSection('[data-spectacle-slot="f5-ltc"]')}>Timecode</button>
        </div>
      </div>

      {/* Build Catalog: Planet Zoo / Planet Coaster grouped placement tiles */}
      <div
        className={C.card}
        data-testid="spectacle-catalog"
      >
        <div className={C.head}>Build Catalog · Place on any venue</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 205px), 1fr))', gap: '0.375rem' }}>
          {catalogGroups.map((g) => (
            <div
              key={g.title}
              className="rounded border border-white/10 bg-white/5 p-1.5 flex flex-col gap-1"
            >
              <div className="flex items-center gap-1.5 font-mono-tech text-[10px] font-semibold text-zinc-200">
                <span style={{ width: 7, height: 7, borderRadius: '9999px', background: g.color, flexShrink: 0 }} aria-hidden="true" />
                <span>{g.title}</span>
              </div>
              <div className={C.row}>
                <button
                  type="button"
                  className={C.btnPrimary}
                  data-testid={g.primary.testId}
                  onClick={() => run(`Spectacle ${g.primary.label.slice(2)} placed`, g.primary.add)}
                >
                  {g.primary.label} <span className="text-zinc-400">{g.primary.count}</span>
                </button>
                {g.secondary && (
                  <button
                    type="button"
                    className={C.btn}
                    data-testid={g.secondary.testId}
                    onClick={() => run(`Spectacle ${g.title.toLowerCase()} row placed`, g.secondary!.add)}
                  >
                    {g.secondary.label}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {error && <div className={C.err} role="alert" data-testid="spectacle-error">{error}</div>}

      {/* Main 2-column authoring workspace: Placed Fixture Browser (left) + Unified Inspector (right) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '0.5rem' }}>
        <div className={C.card}>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className={C.head} style={{ marginBottom: 0 }}>
              Placed Fixtures ({filteredFixtures.length}{filteredFixtures.length !== fixtures.length ? `/${fixtures.length}` : ''})
            </div>
            <input
              type="text"
              value={searchQuery}
              aria-label="Filter fixtures by name"
              placeholder="Search…"
              onChange={(e) => setSearchQuery(e.currentTarget.value)}
              className="rounded border border-white/15 bg-black/70 px-1.5 py-0.5 text-[10px] text-zinc-100 w-28"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1 mb-1" role="tablist" aria-label="Filter spectacle fixtures">
            {([
              ['all', 'All'],
              ['flame', 'Flames'],
              ['fountain', 'Fountains'],
              ['waterLight', 'Lights'],
              ['fireworkRack', 'Fireworks'],
              ['droneGroup', 'Drones'],
            ] as const).map(([cat, label]) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={categoryFilter === cat}
                data-testid={`spectacle-filter-${cat}`}
                className={categoryFilter === cat ? C.btnOn : C.btn}
                style={{ paddingLeft: '0.4rem', paddingRight: '0.4rem' }}
                onClick={() => setCategoryFilter(cat)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="max-h-40 overflow-y-auto" data-testid="spectacle-fixture-list">
            {filteredFixtures.length === 0 && (
              <div className={C.dim}>
                {fixtures.length === 0 ? 'Place fixtures from the catalog above — works on any venue.' : 'No fixtures match this filter.'}
              </div>
            )}
            {filteredFixtures.map((f) => {
              const meta = KIND_META[f.ref.kind];
              return (
                <button
                  key={keyOf(f.ref)}
                  type="button"
                  title={`${f.label} (${meta.label} · ${f.variant})`}
                  data-testid={`spectacle-fixture-${f.ref.id}`}
                  className={sameFixtureRef(f.ref, selected) ? C.itemOn : C.item}
                  onClick={() => setSelected(f.ref)}
                >
                  <span style={{ width: 6, height: 6, borderRadius: '9999px', background: meta.color, flexShrink: 0 }} aria-hidden="true" />
                  <span className="truncate flex-1">{f.label}</span>
                  <span className="font-mono-tech text-[9px] text-zinc-400 shrink-0">{f.variant}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={C.card} data-testid="spectacle-inspector">
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className={C.head} style={{ marginBottom: 0 }}>Fixture Inspector</div>
            {selectedFixture && (
              <div className="flex items-center gap-1.5">
                <span className={C.pill}>{KIND_META[selectedFixture.ref.kind].label}</span>
                <button
                  type="button"
                  className={C.btn}
                  onClick={() => jumpToSection(`[data-spectacle-slot="${SPECTACLE_PANEL_SLOTS[KIND_META[selectedFixture.ref.kind].slotIndex].id}"]`)}
                >
                  Edit details ↓
                </button>
              </div>
            )}
          </div>
          {!selectedFixture || !ref ? (
            <div className={C.dim}>Select a fixture from the list or click its 3D marker in the viewport to inspect &amp; transform.</div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {/* Identity */}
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
              {/* Transform */}
              <div className={C.row}>
                {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                  <NumField
                    key={axis}
                    label={`${axis} m`}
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
              {/* Actions */}
              <div className={C.row}>
                <button type="button" className={gizmoMode === 'translate' ? C.btnOn : C.btn} data-testid="spectacle-gizmo-move" onClick={() => setGizmoMode((m) => (m === 'translate' ? null : 'translate'))}>Move gizmo</button>
                <button type="button" className={gizmoMode === 'rotate' ? C.btnOn : C.btn} data-testid="spectacle-gizmo-rotate" onClick={() => setGizmoMode((m) => (m === 'rotate' ? null : 'rotate'))}>Rotate gizmo</button>
                <button type="button" className={C.btn} data-testid="spectacle-duplicate" onClick={() => run('Spectacle fixture duplicated', (d) => duplicateSpectacleFixture(d, ref))}>Duplicate</button>
                <button
                  type="button"
                  className={`${C.btnDanger} ml-auto`}
                  data-testid="spectacle-delete"
                  onClick={() => { run('Spectacle fixture deleted', (d) => deleteSpectacleFixture(d, ref)); setSelected(null); }}
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Dedicated full-width Programs & Show Timeline Sequencer workspace */}
      <div className={C.card} data-testid="spectacle-programs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <div className={C.head} style={{ marginBottom: 0 }}>
            Show Programs ({programs.length}) &amp; Timeline Sequencer ({sequence.length})
          </div>
          <div className="font-mono-tech text-[10px] text-zinc-400">
            Playhead {formatSequencerTime(take.timeMs)}
            {(take.timeline?.durationMs ?? 0) > 0 ? ` / ${formatSequencerTime(take.timeline!.durationMs)}` : ''}
          </div>
        </div>

        <div className={C.row}>
          <button
            type="button"
            className={C.btnPrimary}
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
            <button key={p.id} type="button" className={p.id === programId ? C.btnOn : C.btn} onClick={() => setProgramId(p.id)}>
              {p.label ?? p.id}
            </button>
          ))}
        </div>

        {program && (
          <div className="mt-1.5 rounded border border-white/10 bg-white/5 p-1.5 flex flex-col gap-1.5">
            <div className={C.row}>
              <span className={C.pill}>{program.label ?? program.id}</span>
              <NumField
                label="Length s"
                value={program.durationMs / 1000}
                onCommit={(v) => run('Spectacle program length', (d) => upsertSpectacleProgram(d, { ...program, durationMs: Math.round(v * 1000) }))}
              />
              <select value={activeCueId} onChange={(e) => setCueId(e.currentTarget.value)} className={C.select} aria-label="Cue">
                <option value="">Bind to cue…</option>
                {host.cues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <button type="button" className={C.btn} disabled={!activeCueId} onClick={() => bindCue('start')}>Start on cue</button>
              <button type="button" className={C.btn} disabled={!activeCueId} onClick={() => bindCue('stop')}>Stop on cue</button>
              <button type="button" className={C.btnDanger} disabled={!activeCueId} onClick={() => bindCue('remove')}>Unbind</button>
              <button type="button" className={`${C.btnDanger} ml-auto`} onClick={removeProgram}>Delete program</button>
            </div>
            <div className={C.row}>
              <button type="button" className={C.btnPrimary} data-testid="spectacle-start-playhead" onClick={() => bindTake('start')}>
                Start at playhead {formatSequencerTime(take.timeMs)}
              </button>
              <button type="button" className={C.btn} data-testid="spectacle-stop-playhead" onClick={() => bindTake('stop')}>Stop at playhead</button>
              <button type="button" className={C.btnDanger} onClick={() => bindTake('remove')}>Unbind at playhead</button>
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
              <button type="button" className={C.btnPrimary} data-testid="spectacle-add-to-timeline" onClick={addAt}>Add to timeline</button>
            </div>
          </div>
        )}

        {/* Lightweight derived visual timeline ruler showing playhead and clickable sequence markers */}
        {sequence.length > 0 && (
          <div className="mt-1.5" aria-label="Spectacle timeline overview">
            <div
              style={{
                position: 'relative',
                height: 16,
                borderRadius: 4,
                background: 'rgba(255,255,255,0.05)',
                border: '1px solid rgba(255,255,255,0.1)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  width: 2,
                  background: '#99edd8',
                  left: `${Math.min(100, Math.max(0, (take.timeMs / timelineSpanMs) * 100))}%`,
                }}
              />
              {sequence.map((entry) => {
                const pct = Math.min(99, Math.max(1, (entry.atMs / timelineSpanMs) * 100));
                const isStart = entry.starts.length > 0;
                return (
                  <button
                    key={`bar-${entry.atMs}`}
                    type="button"
                    title={`${formatSequencerTime(entry.atMs)} · ${entry.starts.map((s) => programLabel(s.programId)).concat(entry.stops.map((id) => `Stop ${programLabel(id)}`)).join(', ')}`}
                    onClick={() => (host.seekTake ?? take.seek)(entry.atMs)}
                    style={{
                      position: 'absolute',
                      top: 3,
                      width: 10,
                      height: 10,
                      borderRadius: '9999px',
                      left: `calc(${pct}% - 5px)`,
                      background: isStart ? '#f59e0b' : '#fb7185',
                      border: '1px solid rgba(0,0,0,0.6)',
                      cursor: 'pointer',
                    }}
                  />
                );
              })}
            </div>
          </div>
        )}

        {sequence.length > 1 && (
          <div className={`${C.row} mt-1.5`} data-testid="spectacle-seq-chapters">
            {sequence.filter((e) => e.starts.length > 0).map((entry) => (
              <button
                key={`ch-${entry.atMs}`}
                type="button"
                className={Math.abs(take.timeMs - entry.atMs) < 500 ? C.btnOn : C.btn}
                data-testid={`spectacle-chapter-${entry.atMs}`}
                onClick={() => (host.seekTake ?? take.seek)(entry.atMs)}
              >
                {formatSequencerTime(entry.atMs)} {programLabel(entry.starts[0].programId)}
              </button>
            ))}
          </div>
        )}

        <div className="max-h-32 overflow-y-auto mt-1.5 flex flex-col gap-1" data-testid="spectacle-sequencer">
          {sequence.length === 0 && (
            <div className={C.dim}>No program cues yet — pick or create a program above and add it at a time, even on a blank timeline.</div>
          )}
          {sequence.map((entry) => (
            <div key={entry.atMs} className={`${C.row} rounded border border-white/10 bg-white/5 px-1.5 py-0.5`} data-testid={`spectacle-seq-${entry.atMs}`}>
              <span className="font-mono-tech text-zinc-200">{formatSequencerTime(entry.atMs)}</span>
              <span className="min-w-0 flex-1 truncate">
                {entry.starts.map((s) => `▶ ${programLabel(s.programId)}`).concat(entry.stops.map((id) => `■ ${programLabel(id)}`)).join(' · ')}
              </span>
              <button type="button" className={C.btn} title="Jump the playhead here" onClick={() => (host.seekTake ?? take.seek)(entry.atMs)}>Jump</button>
              <button type="button" className={C.btnDanger} title="Remove these program cues" onClick={() => unbindAt(entry.atMs)}>Unbind</button>
            </div>
          ))}
        </div>
      </div>

      {/* Responsive 2-column grid for the 4 specialized subsystem editors (all mounted & visible; active selection highlighted) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))', gap: '0.5rem', alignItems: 'start' }}>
        <div className={activeSlotIndex === 0 ? C.cardActive : C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[0].id}>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className={C.head} style={{ marginBottom: 0 }}>{SPECTACLE_PANEL_SLOTS[0].label}</div>
            {activeSlotIndex === 0 && <span className={C.badge}>Selected</span>}
          </div>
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

        <div className={activeSlotIndex === 1 ? C.cardActive : C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[1].id}>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className={C.head} style={{ marginBottom: 0 }}>{SPECTACLE_PANEL_SLOTS[1].label}</div>
            {activeSlotIndex === 1 && <span className={C.badge}>Selected</span>}
          </div>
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
              onSelectFixture={setSelected}
            />
          </Suspense>
          </EditorBoundary>
        </div>

        <div className={activeSlotIndex === 2 ? C.cardActive : C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[2].id}>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className={C.head} style={{ marginBottom: 0 }}>{SPECTACLE_PANEL_SLOTS[2].label}</div>
            {activeSlotIndex === 2 && <span className={C.badge}>Selected</span>}
          </div>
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
              onSelectFixture={setSelected}
            />
          </Suspense>
          </EditorBoundary>
        </div>

        <div className={C.card} data-spectacle-slot={SPECTACLE_PANEL_SLOTS[3].id}>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className={C.head} style={{ marginBottom: 0 }}>{SPECTACLE_PANEL_SLOTS[3].label}</div>
            <span className={C.pill}>Show Setting</span>
          </div>
          <LtcEditor
            ui={C}
            audioLtc={host.fx.audioLtc}
            onChange={(label, next) => commit(label, { fx: { ...host.fx, audioLtc: next } })}
          />
        </div>
      </div>
    </div>
  );
}
