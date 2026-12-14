import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
// Static (not dynamic) import: `bundleAssets` already exports this from its own chunk, so the lazy editor adds 0 B there.
import { bundleAssetPath, createBundleAsset, verifyBundleAssetInputs, type AssetBundleReference, type BundleAssetInput } from '../../data/bundleAssets';
import type { SpectacleEditResult } from '../../data/spectacleEdit';
import type {
  DroneFormationShape,
  SpectacleAppHost,
  SpectacleDocument,
  SpectacleDroneGroup,
  SpectacleDroneGroupInfo,
  SpectacleFixtureRef,
  SpectacleFormationKey,
  SpectaclePanelEngine,
  SpectacleRgb,
  SpectacleTrajectoryAsset,
} from '../../types/spectacleTypes';
import type { DroneImportResult } from '../../importers/droneImportCommon';
import type { ClearanceQaReport } from '../../spectacle/drones/clearanceQa';
import type { SpectacleUi } from './spectacleUi';

/** Class map handed in by the panel (a value import would make the panel chunk re-export it). */
const UiContext = createContext<SpectacleUi>({} as SpectacleUi);
const useUi = () => useContext(UiContext);

/**
 * F4 Drone Swarm editor (lazy chunk, mounted in the Spectacle tab's `f4-drones` slot): Group Inspector (count, origin,
 * Yaw°, scale, clearance, start, Preview Swarm), procedural formation key sequencer, continuous Clearance QA (preview
 * only — never flight certification) and the Skybrush `.skyc` / `.skyb` / CSV importer with an Import Report and an
 * atomic "Commit to Show" (trajectory bundle asset + spectacle patch in ONE undoable edit).
 *
 * VIRTUAL PREVIEW ONLY — never a flight system: no flight-plan export, no upload, no radio, no device output.
 */

type SpectacleEditApi = typeof import('../../data/spectacleEdit');

export interface DroneEditorProps {
  api: SpectacleEditApi;
  doc: SpectacleDocument | undefined;
  selected: SpectacleFixtureRef | null;
  engine: SpectaclePanelEngine;
  /** Shared Tailwind class map (`SPECTACLE_UI`). */
  ui: SpectacleUi;
  run(label: string, mutate: (base: SpectacleDocument) => SpectacleDocument | SpectacleEditResult): boolean;
  /** Bundle assets + document change in ONE undoable edit (`false` when rejected). */
  commitWithAssets(label: string, mutate: (base: SpectacleDocument) => SpectacleEditResult, assets: readonly BundleAssetInput[]): boolean;
  readBundleAssets?: SpectacleAppHost['readBundleAssets'];
  onError(message: string | null): void;
  onSelectFixture?: (ref: SpectacleFixtureRef) => void;
}

const SHAPES: readonly DroneFormationShape[] = ['grid', 'ring', 'sphere', 'heart', 'star', 'arch', 'text'];
/** Largest single import file read into memory (`.skyc` / ZIP archives are capped at 64 MiB by the importer). */
const IMPORT_MAX_BYTES = 64 * 1024 * 1024;
const IMPORT_PROVENANCE_AT = '2000-01-01T00:00:00Z';
const r2 = (v: number) => Math.round(v * 100) / 100;
const hex = (rgb: readonly number[]) => `#${rgb.slice(0, 3).map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`;
const fromHex = (h: string): SpectacleRgb => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h);
  return m ? [1, 2, 3].map((i) => r2(parseInt(m[i], 16) / 255)) as SpectacleRgb : [1, 1, 1];
};
/** `L2`: abort every controller a component still holds when it unmounts. */
function useAbortOnUnmount(...refs: React.MutableRefObject<AbortController | null>[]) {
  useEffect(() => () => { for (const ref of refs) ref.current?.abort(); }, []);
}
/** Everything a Clearance QA result depends on (`M1`: a change remounts the panel, dropping a stale report). */
const qaKey = (g: SpectacleDroneGroup) => JSON.stringify([g.id, g.count, g.minClearanceM, g.originM, g.yawDeg, g.scale, g.formation ?? null]);
const num = (text: string, fallback: number, lo: number, hi: number) => {
  const v = Number(text);
  return text.trim() !== '' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
};

function Num({ label, value, onCommit, testId, step = 0.1 }: {
  label: string; value: number; onCommit: (v: number) => void; testId?: string; step?: number;
}) {
  const C = useUi();
  return (
    <label className={C.label}>
      <span className={C.dim}>{label}</span>
      <input
        key={value}
        type="number"
        step={step}
        defaultValue={r2(value)}
        data-testid={testId}
        className={C.num}
        onBlur={(e) => {
          const v = Number(e.currentTarget.value);
          if (Number.isFinite(v) && v !== r2(value)) onCommit(v);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
    </label>
  );
}

function Field({ label, value, onChange, testId, step = '1' }: {
  label: string; value: string; onChange: (v: string) => void; testId: string; step?: string;
}) {
  const C = useUi();
  return (
    <label className={C.label}>
      <span className={C.dim}>{label}</span>
      <input type="number" step={step} value={value} className={C.num} data-testid={testId} onChange={(e) => onChange(e.currentTarget.value)} />
    </label>
  );
}

export default function DroneEditor(props: DroneEditorProps) {
  const { doc, selected } = props;
  const groups = doc?.droneGroups ?? [];
  const [pick, setPick] = useState('');
  const fromSelection = selected?.kind === 'droneGroup' ? groups.find((g) => g.id === selected.id) : undefined;
  const group = fromSelection ?? groups.find((g) => g.id === pick) ?? groups[0];
  const C = props.ui;
  return (
    <UiContext.Provider value={C}>
    <div className="flex flex-col gap-2" data-testid="f4-editor">
      <div className={C.row}>
        <span className={C.dim}>Swarm</span>
        <select
          value={group?.id ?? ''}
          className={C.select}
          data-testid="f4-group-pick"
          disabled={groups.length === 0}
          onChange={(e) => {
            const id = e.currentTarget.value;
            setPick(id);
            if (id) props.onSelectFixture?.({ kind: 'droneGroup', id });
          }}
        >
          {groups.map((g) => <option key={g.id} value={g.id}>{g.label ?? g.id}</option>)}
        </select>
        <span className={C.dim} data-testid="f4-group-count">
          {groups.length === 0 ? 'Place a drone swarm from the palette or import a Skybrush show.' : `${groups.length} swarm(s) · ${groups.reduce((n, g) => n + g.count, 0)} drones`}
        </span>
      </div>
      {group && <GroupInspector key={group.id} {...props} group={group} />}
      {group?.source === 'procedural' && <FormationSequencer key={`${group.id}-keys`} {...props} group={group} />}
      {group?.source === 'procedural' && <ClearancePanel key={qaKey(group)} {...props} group={group} />}
      <DroneImporter {...props} />
    </div>
    </UiContext.Provider>
  );
}

function GroupInspector({ api, run, engine, group, doc, onError }: DroneEditorProps & { group: SpectacleDroneGroup }) {
  const C = useUi();
  const asset = group.source === 'asset' ? doc?.assets?.find((a) => a.id === group.assetId) : undefined;
  const maxCount = asset ? Math.min(2048, asset.droneCount) : 2048;
  const patch = (label: string, p: Parameters<SpectacleEditApi['updateDroneGroup']>[2]) => run(label, (d) => api.updateDroneGroup(d, group.id, p));
  // `M6`: the runtime compiles off-thread, so poll its read-only diagnostics (set only when they change).
  const [info, setInfo] = useState<SpectacleDroneGroupInfo | null>(null);
  const infoSig = useRef('');
  useEffect(() => {
    const read = () => {
      const next = engine.getDroneGroupInfo?.(group.id) ?? null;
      const sig = next ? JSON.stringify([next.ready, next.warnings, next.error, next.remainingViolations, next.cacheKey]) : '';
      if (sig !== infoSig.current) {
        infoSig.current = sig;
        setInfo(next);
      }
    };
    read();
    const timer = setInterval(read, 500);
    return () => clearInterval(timer);
  }, [engine, group.id]);
  const move = (axis: 0 | 1 | 2, v: number) => {
    const o = [...group.originM] as [number, number, number];
    o[axis] = v;
    patch('Drone swarm moved', { originM: o });
  };
  return (
    <div className={C.card} data-testid="f4-group-inspector">
      <div className={C.head}>Group Inspector · {group.label ?? group.id} · {group.source === 'asset' ? `imported (${asset?.droneCount ?? '?'} drones)` : 'procedural'}</div>
      <div className={C.row}>
        <Num label="Count" step={1} value={group.count} testId="f4-count" onCommit={(v) => patch('Drone count', { count: Math.round(Math.min(maxCount, Math.max(1, v))) })} />
        <Num label="X m" value={group.originM[0]} testId="f4-origin-x" onCommit={(v) => move(0, v)} />
        <Num label="Y m" value={group.originM[1]} testId="f4-origin-y" onCommit={(v) => move(1, v)} />
        <Num label="Z m" value={group.originM[2]} testId="f4-origin-z" onCommit={(v) => move(2, v)} />
        <Num label="Yaw°" step={1} value={group.yawDeg} testId="f4-yaw" onCommit={(v) => patch('Drone swarm yaw', { yawDeg: v })} />
        <Num label="Scale" value={group.scale} testId="f4-scale" onCommit={(v) => patch('Drone swarm scale', { scale: v })} />
        <Num label="Min Clearance m" value={group.minClearanceM} testId="f4-clearance" onCommit={(v) => patch('Drone clearance', { minClearanceM: v })} />
        <Num label="Start s" value={group.startMs / 1000} testId="f4-start" onCommit={(v) => patch('Drone start', { startMs: Math.round(v * 1000) })} />
      </div>
      <div className={`${C.row} mt-1`}>
        <button
          type="button"
          className={C.amber}
          data-testid="f4-preview"
          onClick={() => {
            engine.triggerPreviewDroneSwarm?.(group.id);
            onError(engine.triggerPreviewDroneSwarm ? null : 'Preview Swarm is unavailable in this view.');
          }}
        >
          ▶ Preview Swarm
        </button>
        <span className={C.dim}>Flies the swarm from its first key on the preview clock (stops on blackout).</span>
      </div>
      {info && (
        <div className="max-h-24 overflow-y-auto" data-testid="f4-group-diagnostics">
          <div className={C.row}>
            {info.remainingViolations > 0
              ? <span className={C.err} data-testid="f4-group-verdict">FAIL · {info.remainingViolations} pair(s) closer than {group.minClearanceM} m after repair</span>
              : <span className={C.badge} data-testid="f4-group-verdict">{info.error ? 'ERROR' : info.ready ? 'READY' : group.source === 'asset' ? 'SKIPPED' : 'COMPILING…'}</span>}
          </div>
          {info.error && <div className={C.err} role="alert" data-testid="f4-group-error">{info.error}</div>}
          {info.warnings.filter((w) => w !== info.error).map((w, i) => <div key={i} className={C.dim} data-testid="f4-group-warning">⚠ {w}</div>)}
        </div>
      )}
    </div>
  );
}

function FormationSequencer({ api, run, group }: DroneEditorProps & { group: SpectacleDroneGroup }) {
  const C = useUi();
  const keys = group.formation?.keys ?? [];
  const last = keys[keys.length - 1];
  const [shape, setShape] = useState<DroneFormationShape>('ring');
  const [text, setText] = useState('LAGOON');
  const [atSec, setAtSec] = useState(String(last ? r2(last.atMs / 1000 + 10) : 0));
  const [cx, setCx] = useState(String(last?.centerM[0] ?? group.originM[0]));
  const [cy, setCy] = useState(String(last?.centerM[1] ?? group.originM[1] + 60));
  const [cz, setCz] = useState(String(last?.centerM[2] ?? group.originM[2]));
  const [size, setSize] = useState(String(last?.sizeM ?? 40));
  const [yaw, setYaw] = useState('0');
  const [transition, setTransition] = useState('4');
  const [color, setColor] = useState('#40c0ff');
  const textOk = shape !== 'text' || api.normalizeFormationText(text) !== null;
  const add = () => {
    const key: Partial<SpectacleFormationKey> = {
      atMs: Math.round(num(atSec, 0, 0, 3600) * 1000),
      shape,
      ...(shape === 'text' ? { text: api.normalizeFormationText(text) ?? 'HELLO' } : {}),
      centerM: [num(cx, 0, -2000, 2000), num(cy, 60, -2000, 2000), num(cz, 0, -2000, 2000)],
      sizeM: num(size, 40, 1, 500),
      yawDeg: num(yaw, 0, -180, 180),
      transitionMs: Math.round(num(transition, 4, 0.5, 60) * 1000),
      rgb: fromHex(color),
    };
    if (run('Formation key added', (d) => api.addFormationKey(d, group.id, key).doc)) setAtSec(String(r2(num(atSec, 0, 0, 3600) + 10)));
  };
  return (
    <div className={C.card} data-testid="f4-formation-sequencer">
      <div className={C.head}>Formation Keys ({keys.length}/{api.DRONE_FORMATION_KEY_MAX}) · sf-formations-1 · seed {group.formation?.seed ?? 1}</div>
      <div className={C.row}>
        <label className={C.label}>
          <span className={C.dim}>Shape</span>
          <select value={shape} data-testid="f4-key-shape" className={C.select} onChange={(e) => setShape(e.currentTarget.value as DroneFormationShape)}>
            {SHAPES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        {shape === 'text' && (
          <label className={C.label}>
            <span className={C.dim}>Text</span>
            <input type="text" maxLength={24} value={text} data-testid="f4-key-text" className={C.num} onChange={(e) => setText(e.currentTarget.value.toUpperCase())} />
          </label>
        )}
        <Field label="At s" step="0.1" value={atSec} onChange={setAtSec} testId="f4-key-at" />
        <Field label="Center X" value={cx} onChange={setCx} testId="f4-key-cx" />
        <Field label="Y" value={cy} onChange={setCy} testId="f4-key-cy" />
        <Field label="Z" value={cz} onChange={setCz} testId="f4-key-cz" />
        <Field label="Size m" value={size} onChange={setSize} testId="f4-key-size" />
        <Field label="Yaw°" value={yaw} onChange={setYaw} testId="f4-key-yaw" />
        <Field label="Transition s" step="0.5" value={transition} onChange={setTransition} testId="f4-key-transition" />
        <label className={C.label}>
          <span className={C.dim}>Color</span>
          <input type="color" value={color} data-testid="f4-key-color" className="inline-block h-4 w-4 rounded border border-white/15" onChange={(e) => setColor(e.currentTarget.value)} />
        </label>
        <button type="button" className={C.btnPrimary} disabled={!textOk || keys.length >= api.DRONE_FORMATION_KEY_MAX} data-testid="f4-add-key" onClick={add}>+ Add Key</button>
      </div>
      {!textOk && <div className={C.err} data-testid="f4-text-warning">Text must be 1–24 characters A–Z, 0–9 or space.</div>}
      <div className="max-h-24 overflow-y-auto" data-testid="f4-key-list">
        {keys.map((k, i) => (
          <div key={`${k.atMs}-${i}`} className={C.row} data-testid={`f4-key-${i}`}>
            <span className="inline-block h-4 w-4 rounded border border-white/15" style={{ background: hex(k.rgb) }} />
            <span className="font-mono-tech">{(k.atMs / 1000).toFixed(2)}s</span>
            <span>{k.shape}{k.text ? ` “${k.text}”` : ''} · {r2(k.sizeM)} m</span>
            <span className={C.dim}>@ {k.centerM.map(r2).join(', ')} · yaw {r2(k.yawDeg)}° · {(k.transitionMs / 1000).toFixed(1)}s move</span>
            <button
              type="button"
              className={`${C.btnDanger} ml-auto`}
              data-testid={`f4-remove-key-${i}`}
              disabled={keys.length <= 1}
              aria-label={`Remove ${k.shape} key at ${(k.atMs / 1000).toFixed(2)}s`}
              title="Remove key"
              onClick={() => run('Formation key removed', (d) => api.removeFormationKey(d, group.id, i))}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function QaReportView({ report, testPrefix }: { report: ClearanceQaReport; testPrefix: string }) {
  const C = useUi();
  return (
    <div data-testid={`${testPrefix}-result`}>
      <div className={C.banner} role="note" data-testid={`${testPrefix}-disclaimer`}>{report.disclaimer}</div>
      <div className={`${C.row} mt-1`}>
        <span className={report.passed ? C.badge : C.err} data-testid={`${testPrefix}-verdict`}>{report.passed ? 'PASS' : 'FAIL'}</span>
        <span data-testid={`${testPrefix}-worst`}>worst {Number.isFinite(report.worstClearanceM) ? `${r2(report.worstClearanceM)} m` : '—'} (min {report.minClearanceM} m)</span>
        <span data-testid={`${testPrefix}-violations`}>{report.violationCount} violation(s)</span>
        <span className={C.dim}>{report.checkedPairs} pair checks</span>
      </div>
      {report.worstPairs.length > 0 && (
        <div className="max-h-24 overflow-y-auto" data-testid={`${testPrefix}-pairs`}>
          {report.worstPairs.slice(0, 16).map((p) => (
            <div key={`${p.droneA}-${p.droneB}`} className={C.dim}>
              #{p.droneA} ↔ #{p.droneB} · {r2(p.distanceM)} m at {(p.atMs / 1000).toFixed(2)}s
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ClearancePanel({ group, engine }: DroneEditorProps & { group: SpectacleDroneGroup }) {
  const C = useUi();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ClearanceQaReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useAbortOnUnmount(abort);
  const runQa = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setProblem(null);
    setReport(null);
    try {
      const [{ formationCacheKey }, { compileFormationAsync }, { runClearanceQaAsync }] = await Promise.all([
        import('../../spectacle/drones/formationPlanner'),
        import('../../spectacle/drones/formationRunner'),
        import('../../spectacle/drones/clearanceRunner'),
      ]);
      // `M5`: reuse the runtime's already-compiled trajectory; otherwise compile in the formation worker (never here).
      const info = engine.getDroneGroupInfo?.(group.id);
      const trajectory = info?.trajectory && info.cacheKey === formationCacheKey(group)
        ? info.trajectory
        : (await compileFormationAsync(group, { signal: controller.signal })).trajectory;
      if (controller.signal.aborted) return;
      const res = await runClearanceQaAsync(trajectory, { minClearanceM: group.minClearanceM, scale: group.scale, maxPairs: 16, signal: controller.signal });
      if (!controller.signal.aborted) setReport(res);
    } catch (err) {
      if (!controller.signal.aborted) setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  };
  return (
    <div className={C.card} data-testid="f4-clearance-qa">
      <div className={C.head}>Clearance QA · continuous Bézier check at {group.minClearanceM} m{group.scale !== 1 ? ` (scale ×${r2(group.scale)})` : ''}</div>
      <div className={C.row}>
        <button type="button" className={C.btn} disabled={busy} data-testid="f4-qa-run" onClick={() => void runQa()}>{busy ? 'Checking…' : 'Run Clearance QA'}</button>
        <span className={C.dim}>Catches crossings between 10 Hz samples. Preview QA only — not flight certification.</span>
      </div>
      {problem && <div className={C.err} role="alert" data-testid="f4-qa-error">{problem}</div>}
      {report && <QaReportView report={report} testPrefix="f4-qa" />}
    </div>
  );
}

function findTrajectoryRepairs(
  doc: SpectacleDocument | undefined, result: DroneImportResult,
  bundle: Pick<AssetBundleReference, 'entries' | 'availableDigests'> | undefined,
) {
  const contentKey = (asset: SpectacleTrajectoryAsset) => `${asset.sha256}:${asset.bytes}`;
  const imported = new Map(result.spectaclePatch.assets.map(asset => [contentKey(asset), asset.id]));
  const entries = new Map(bundle?.entries.filter(entry => entry.role === 'drone-trajectory').map(entry => [entry.id, entry]));
  const available = new Set(bundle?.availableDigests);
  const missingReferencedContent = new Set<string>();
  const repairs: { sourceId: string; asset: SpectacleTrajectoryAsset }[] = [];
  for (const asset of doc?.assets ?? []) {
    const key = contentKey(asset);
    const sourceId = imported.get(key);
    if (!sourceId) continue;
    const entry = entries.get(asset.id);
    if (entry?.sha256 === asset.sha256 && entry.bytes === asset.bytes && available.has(entry.sha256)) continue;
    if (doc?.droneGroups?.some(group => group.assetId === asset.id)
      || doc?.programs?.some(program => program.droneTracks?.some(track => track.trajectoryAssetId === asset.id))) {
      missingReferencedContent.add(key);
    }
    repairs.push({ sourceId, asset });
  }
  return { repairs, restoreOnly: repairs.length > 0 && missingReferencedContent.size === imported.size };
}

function DroneImporter({ api, doc, commitWithAssets, readBundleAssets }: DroneEditorProps) {
  const C = useUi();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DroneImportResult | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [qa, setQa] = useState<ClearanceQaReport | null>(null);
  const [qaBusy, setQaBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const abort = useRef<AbortController | null>(null);
  /** `M2`: the importer's Clearance QA has its own controller (aborted on a new import, a re-click or unmount). */
  const qaAbort = useRef<AbortController | null>(null);
  const resultRef = useRef<DroneImportResult | null>(null);
  resultRef.current = result;
  const docRef = useRef<SpectacleDocument | undefined>(doc);
  docRef.current = doc;
  const commitRef = useRef(commitWithAssets);
  commitRef.current = commitWithAssets;
  const mountedRef = useRef(true);
  // `M-R4-1`: set `true` in effect setup as well as clearing on cleanup so React StrictMode replay stays live.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const committingRef = useRef(false);
  useAbortOnUnmount(abort, qaAbort);
  const analyze = async (files: File[]) => {
    abort.current?.abort();
    qaAbort.current?.abort();
    qaAbort.current = null;
    setQaBusy(false);
    const controller = new AbortController();
    abort.current = controller;
    setResult(null);
    setQa(null);
    setProblem(null);
    const big = files.find((f) => f.size > IMPORT_MAX_BYTES);
    // Oversize files are rejected BEFORE a single byte is read into memory.
    if (big) {
      setProblem(`${big.name} is ${big.size} bytes; the limit is ${IMPORT_MAX_BYTES} bytes (64 MiB).`);
      return;
    }
    setBusy(true);
    setNames(files.map((f) => f.name));
    try {
      const input = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
      const { runDroneImportAsync } = await import('../../importers/droneImportRunner');
      const res = await runDroneImportAsync(input, { signal: controller.signal, originM: [0, 0, -30] });
      if (controller.signal.aborted) return;
      const { restoreOnly } = findTrajectoryRepairs(docRef.current, res, readBundleAssets?.());
      if (!restoreOnly) api.applyDroneImport(docRef.current ?? api.createEmptySpectacle(), res.spectaclePatch);
      setResult(res);
    } catch (err) {
      if (!controller.signal.aborted) setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  };
  const runQa = async () => {
    const target = result;
    if (!target) return;
    qaAbort.current?.abort();
    const controller = new AbortController();
    qaAbort.current = controller;
    setQaBusy(true);
    setQa(null);
    const current = () => !controller.signal.aborted && resultRef.current === target;
    try {
      const { runClearanceQaAsync } = await import('../../spectacle/drones/clearanceRunner');
      const res = await runClearanceQaAsync(target.trajectory, {
        minClearanceM: target.spectaclePatch.droneGroups[0]?.minClearanceM, maxPairs: 16, signal: controller.signal,
      });
      if (current()) setQa(res);
    } catch (err) {
      if (current()) setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      if (qaAbort.current === controller) {
        qaAbort.current = null;
        setQaBusy(false);
      }
    }
  };
  const commit = async () => {
    // `L2` / `M-R3-5`: single-flight commit; abort if unmounted, result replaced, or document edited while hashing.
    const picked = result;
    const docAtStart = docRef.current;
    if (!picked || committingRef.current) return;
    committingRef.current = true;
    setCommitting(true);
    try {
      const bundleAtStart = readBundleAssets?.();
      const { repairs, restoreOnly } = findTrajectoryRepairs(docAtStart, picked, bundleAtStart);
      const metadata = (id: string) => ({
        id, role: 'drone-trajectory' as const, name: `${id}.sf-trajectory`, mime: 'application/octet-stream', required: true,
        provenance: { source: `skybrush-import:${picked.report.dialect}`, importedAt: IMPORT_PROVENANCE_AT, originalName: (names[0] ?? `${id}.skyc`).slice(0, 255) },
      });
      const sourceBytes = new Map(repairs.map(({ sourceId, asset }) => [asset.id, picked.assetBytes.get(sourceId)]));
      const repairEntries = repairs.map(({ asset }) => ({
        ...metadata(asset.id), path: bundleAssetPath(asset.sha256), sha256: asset.sha256, bytes: asset.bytes,
      }));
      const inputs = [...await verifyBundleAssetInputs(repairEntries, entry => sourceBytes.get(entry.id))];
      if (!restoreOnly) {
        const preview = api.applyDroneImport(docAtStart ?? api.createEmptySpectacle(), picked.spectaclePatch);
        for (const [sourceId, bytes] of picked.assetBytes) {
          const id = preview.assetIds.get(sourceId) ?? sourceId;
          if (!sourceBytes.has(id)) inputs.push(await createBundleAsset(metadata(id), bytes));
        }
      }
      if (!mountedRef.current || resultRef.current !== picked || docRef.current !== docAtStart) return;
      if (repairs.length > 0 && readBundleAssets?.() !== bundleAtStart) {
        setProblem('Show attachments changed while reading. Review the import and try again.');
        return;
      }
      if (commitRef.current(
        restoreOnly ? 'Restored missing drone trajectories' : 'Drone show imported',
        (d) => restoreOnly ? { doc: d, refs: [] } : api.applyDroneImport(d, picked.spectaclePatch), inputs,
      )) {
        qaAbort.current?.abort();
        setResult(null);
        setQa(null);
      }
    } catch (err) {
      if (mountedRef.current && resultRef.current === picked) setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      committingRef.current = false;
      if (mountedRef.current) setCommitting(false);
    }
  };
  const report = result?.report;
  const restoresTrajectories = result && findTrajectoryRepairs(doc, result, readBundleAssets?.()).restoreOnly;
  return (
    <div className={C.card} data-testid="f4-importer">
      <div className={C.head}>Import Asset · Skybrush (.skyc / .skyb / CSV ZIP) &amp; Drone CSV (max 64 MiB)</div>
      <div className={C.row}>
        <input
          type="file"
          multiple
          accept=".csv,.zip,.skyc,.skyb"
          data-testid="f4-import-file"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            if (files.length) void analyze(files);
          }}
        />
        {busy && <span className={C.dim} data-testid="f4-import-busy">Reading…</span>}
        <button type="button" className={C.btn} disabled={!result || qaBusy} data-testid="f4-import-qa" onClick={() => void runQa()}>{qaBusy ? 'Checking…' : 'Run Clearance QA'}</button>
        <button type="button" className={C.amber} disabled={!result || committing} data-testid="f4-import-commit" onClick={() => void commit()}>
          {committing ? 'Committing…' : restoresTrajectories ? 'Restore missing trajectories' : '✓ Commit to Show'}
        </button>
      </div>
      {problem && <div className={C.err} role="alert" data-testid="f4-import-error">{problem}</div>}
      {report && (
        <div className="max-h-24 overflow-y-auto" data-testid="f4-import-report">
          <div className={C.row}>
            <span className={C.badge} data-testid="f4-report-dialect">{report.dialect}</span>
            <span data-testid="f4-report-counts">{report.droneCount} drones · {(report.durationMs / 1000).toFixed(1)} s · {names.join(', ')}</span>
          </div>
          {report.discarded.length > 0 && (
            <div className={C.dim} data-testid="f4-report-discarded">Discarded (flight / pyro data, never exported): {report.discarded.join(' ')}</div>
          )}
          {report.approximations.map((a) => <div key={a} className={C.dim}>≈ {a}</div>)}
          {report.warnings.map((w, i) => <div key={i} className={C.err}>⚠ {w}</div>)}
        </div>
      )}
      {qa && <QaReportView report={qa} testPrefix="f4-import-qa" />}
    </div>
  );
}
