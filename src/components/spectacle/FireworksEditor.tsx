import React, { createContext, useContext, useRef, useState } from 'react';
import type { SpectacleEditResult } from '../../data/spectacleEdit';
import type {
  FireworkFamily,
  SpectacleDocument,
  SpectacleFixtureRef,
  SpectaclePanelEngine,
  SpectacleProgram,
  SpectacleRack,
  SpectacleRgb,
} from '../../types/spectacleTypes';
import type { FireworkImportResult } from '../../importers/finale3d/finale3dImport';
import { clampCaliberMm, FIREWORK_FAMILIES, solveLiftTimeMs } from '../../spectacle/fireworks/effectLibrary';
import type { SpectacleUi } from './spectacleUi';

/** Class map handed in by the panel (a value import would make the panel chunk re-export it). */
const UiContext = createContext<SpectacleUi>({} as SpectacleUi);
const useUi = () => useContext(UiContext);

/**
 * F3 Sky Fireworks editor (lazy chunk, mounted in the Spectacle tab's `f3-fireworks` slot): Rack Inspector (position,
 * Yaw° / Tilt°, Test Launch), manual shell & volley sequencer, StageForge / Finale 3D CSV import with an Import Report
 * and an atomic "Commit to Show", and the speed-of-sound acoustic delay. Every change is one undoable `run` edit.
 *
 * VIRTUAL PREVIEW ONLY — never a firing system: no export, no transmit, no device output of any kind.
 */

type SpectacleEditApi = typeof import('../../data/spectacleEdit');

export interface FireworksEditorProps {
  api: SpectacleEditApi;
  doc: SpectacleDocument | undefined;
  selected: SpectacleFixtureRef | null;
  program: SpectacleProgram | undefined;
  engine: SpectaclePanelEngine;
  /** Shared Tailwind class map (`SPECTACLE_UI`). */
  ui: SpectacleUi;
  run(label: string, mutate: (base: SpectacleDocument) => SpectacleDocument | SpectacleEditResult): boolean;
  onError(message: string | null): void;
  onSelectProgram(programId: string): void;
  onSelectFixture?: (ref: SpectacleFixtureRef) => void;
}

const FAMILIES = FIREWORK_FAMILIES as readonly FireworkFamily[];
/** Same 8 MiB cap as the importer (checked against `File.size` before reading, `L1`). */
const CSV_MAX_BYTES = 8 * 1024 * 1024;
const r2 = (v: number) => Math.round(v * 100) / 100;
const hex = (rgb: readonly number[]) => `#${rgb.slice(0, 3).map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`;
const fromHex = (h: string): SpectacleRgb => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h);
  return m ? [1, 2, 3].map((i) => r2(parseInt(m[i], 16) / 255)) as SpectacleRgb : [1, 1, 1];
};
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

function FamilyPick({ value, onPick, testId }: { value: FireworkFamily; onPick: (v: FireworkFamily) => void; testId: string }) {
  const C = useUi();
  return (
    <label className={C.label}>
      <span className={C.dim}>Family</span>
      <select value={value} data-testid={testId} className={C.select} onChange={(e) => onPick(e.currentTarget.value as FireworkFamily)}>
        {FAMILIES.map((f) => <option key={f} value={f}>{f}</option>)}
      </select>
    </label>
  );
}

function ColorPick({ value, onPick, testId }: { value: string; onPick: (v: string) => void; testId: string }) {
  const C = useUi();
  return (
    <label className={C.label}>
      <span className={C.dim}>Color</span>
      <input type="color" value={value} data-testid={testId} className="inline-block h-4 w-4 rounded border border-white/15" onChange={(e) => onPick(e.currentTarget.value)} />
    </label>
  );
}

export default function FireworksEditor(props: FireworksEditorProps) {
  const { doc, selected } = props;
  const racks = doc?.fireworkRacks ?? [];
  const [rackPick, setRackPick] = useState<string>('');
  const fromSelection = selected?.kind === 'fireworkRack' ? racks.find((r) => r.id === selected.id) : undefined;
  const rack = fromSelection ?? racks.find((r) => r.id === rackPick) ?? racks[0];
  const C = props.ui;
  return (
    <UiContext.Provider value={C}>
    <div className="flex flex-col gap-2" data-testid="f3-editor">
      <div className={C.row}>
        <span className={C.dim}>Rack</span>
        <select
          value={rack?.id ?? ''}
          className={C.select}
          data-testid="f3-rack-pick"
          disabled={racks.length === 0}
          onChange={(e) => {
            const id = e.currentTarget.value;
            setRackPick(id);
            if (id) props.onSelectFixture?.({ kind: 'fireworkRack', id });
          }}
        >
          {racks.map((r) => <option key={r.id} value={r.id}>{r.label ?? r.id}</option>)}
        </select>
        <span className={C.dim}>{racks.length === 0 ? 'Place a firework rack from the palette to start.' : `${racks.length} rack(s)`}</span>
      </div>
      {rack && <RackInspector key={rack.id} {...props} rack={rack} />}
      {rack && <ShellSequencer {...props} rack={rack} />}
      <CsvImporter {...props} />
      <Acoustics {...props} />
    </div>
    </UiContext.Provider>
  );
}

function RackInspector({ api, engine, run, rack, onError }: FireworksEditorProps & { rack: SpectacleRack }) {
  const C = useUi();
  const { yawDeg, tiltDeg } = api.rackOrientationDeg(rack);
  const ref: SpectacleFixtureRef = { kind: 'fireworkRack', id: rack.id };
  const [family, setFamily] = useState<FireworkFamily>('peony');
  const [color, setColor] = useState('#ff3020');
  const move = (axis: 0 | 1 | 2, v: number) => {
    const p = [...rack.positionM];
    p[axis] = v;
    run('Firework rack moved', (d) => api.transformSpectacleFixture(d, ref, p));
  };
  return (
    <div className={C.card} data-testid="f3-rack-inspector">
      <div className={C.head}>Rack Inspector · {rack.label ?? rack.id}</div>
      <div className={C.row}>
        <Num label="X m" value={rack.positionM[0]} testId="f3-rack-x" onCommit={(v) => move(0, v)} />
        <Num label="Y m" value={rack.positionM[1]} testId="f3-rack-y" onCommit={(v) => move(1, v)} />
        <Num label="Z m" value={rack.positionM[2]} testId="f3-rack-z" onCommit={(v) => move(2, v)} />
        <Num label="Yaw°" step={1} value={yawDeg} testId="f3-rack-yaw" onCommit={(v) => run('Firework rack yaw', (d) => api.updateRackOrientation(d, rack.id, v, tiltDeg))} />
        <Num label="Tilt°" step={1} value={tiltDeg} testId="f3-rack-tilt" onCommit={(v) => run('Firework rack tilt', (d) => api.updateRackOrientation(d, rack.id, yawDeg, v))} />
      </div>
      <div className={`${C.row} mt-1`}>
        <FamilyPick value={family} onPick={setFamily} testId="f3-test-family" />
        <ColorPick value={color} onPick={setColor} testId="f3-test-color" />
        <button
          type="button"
          className={C.amber}
          data-testid="f3-test-launch"
          onClick={() => {
            engine.armLiveBoomAudio();
            onError(engine.triggerPreviewFirework(rack.id, family, fromHex(color)) ? null : 'Test Launch is unavailable (blackout, offline render or no rack).');
          }}
        >
          ▶ Test Launch
        </button>
      </div>
    </div>
  );
}

function ShellSequencer({ api, program, run, rack, onSelectProgram, doc }: FireworksEditorProps & { rack: SpectacleRack }) {
  const C = useUi();
  const [atSec, setAtSec] = useState('4');
  const [family, setFamily] = useState<FireworkFamily>('peony');
  const [caliber, setCaliber] = useState('100');
  const [height, setHeight] = useState('120');
  const [color, setColor] = useState('#ffb030');
  const shells = api.listFireworkShellEvents(program);
  const rackLabel = (id: string) => doc?.fireworkRacks?.find((r) => r.id === id)?.label ?? id;
  const input = () => {
    const caliberMm = clampCaliberMm(num(caliber, 100, 25, 300));
    const heightM = num(height, 120, 5, 400);
    return {
      rackId: rack.id,
      family,
      atMs: Math.round(num(atSec, 4, 0, 3590) * 1000),
      caliberMm,
      heightM,
      rgb: fromHex(color),
      liftMs: family === 'mine' ? 0 : solveLiftTimeMs(heightM, caliberMm),
    };
  };
  const preview = input();
  // `L6`: a break earlier than the solved lift shortens the lift (the compiler then needs an unrealistic launch speed).
  const liftShort = family !== 'mine' && preview.atMs < preview.liftMs;
  /** Author into the selected program, or create "Fireworks N" in the same undoable edit when none is selected. */
  const author = (label: string, add: (d: SpectacleDocument, programId: string) => SpectacleEditResult) => {
    const programId = program?.id ?? api.nextSpectacleProgramId(doc);
    const ok = run(label, (d) => {
      const base = program ? d : api.upsertSpectacleProgram(d, { id: programId, label: `Fireworks ${(d.programs?.length ?? 0) + 1}`, durationMs: 30000 });
      return add(base, programId);
    });
    if (ok && !program) onSelectProgram(programId);
  };
  return (
    <div className={C.card} data-testid="f3-shell-sequencer">
      <div className={C.head}>Shells & Volleys {program ? `in “${program.label ?? program.id}”` : '(a new program is created)'} ({shells.length})</div>
      <div className={C.row}>
        <Field label="Break s" step="0.1" value={atSec} onChange={setAtSec} testId="f3-shell-at" />
        <FamilyPick value={family} onPick={setFamily} testId="f3-shell-family" />
        <Field label="Caliber mm" value={caliber} onChange={setCaliber} testId="f3-shell-caliber" />
        <Field label="Height m" value={height} onChange={setHeight} testId="f3-shell-height" />
        <ColorPick value={color} onPick={setColor} testId="f3-shell-color" />
      </div>
      <div className={`${C.row} mt-1`}>
        <button type="button" className={C.btnPrimary} data-testid="f3-add-shell" onClick={() => author('Firework shell added', (d, id) => api.addFireworkShellEvent(d, id, input()))}>
          + Add Shell
        </button>
        <button type="button" className={C.btnPrimary} data-testid="f3-add-volley" onClick={() => author('Firework volley added', (d, id) => api.addFireworkVolley(d, id, input()))}>
          + Add 5-Shell Fan Volley
        </button>
        <span className={C.dim}>Launch = break − lift (solved from height & caliber).</span>
      </div>
      {liftShort && (
        <div className={C.err} role="status" data-testid="f3-lift-warning">
          ⚠ Break at {(preview.atMs / 1000).toFixed(2)}s is earlier than the {(preview.liftMs / 1000).toFixed(2)}s lift: the lift is shortened, so the shell rises unrealistically fast.
        </div>
      )}
      {shells.length > 0 && (
        <div className="max-h-24 overflow-y-auto" data-testid="f3-shell-list">
          {shells.map((s) => (
            <div key={s.id} className={C.row} data-testid={`f3-shell-${s.id}`}>
              <span className="inline-block h-4 w-4 rounded border border-white/15" style={{ background: hex(s.rgb) }} />
              <span className="font-mono-tech">{(s.burstMs / 1000).toFixed(2)}s</span>
              <span>{s.family} {s.caliberMm}mm @ {r2(s.heightM)}m</span>
              <span className={C.dim}>{rackLabel(s.rackId)} · lift {((s.burstMs - s.launchMs) / 1000).toFixed(2)}s</span>
              <button
                type="button"
                className={`${C.btnDanger} ml-auto`}
                data-testid={`f3-remove-${s.id}`}
                aria-label={`Remove ${s.family} shell at ${(s.burstMs / 1000).toFixed(2)}s`}
                title="Remove shell"
                onClick={() => program && run('Firework shell removed', (d) => api.removeFireworkShellEvent(d, program.id, s.id))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CsvImporter({ api, run, doc, onSelectProgram }: FireworksEditorProps) {
  const C = useUi();
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [result, setResult] = useState<FireworkImportResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const inputRevRef = useRef(0);
  const analysisRevRef = useRef(0);
  const analyze = async (input: string | Uint8Array) => {
    if (loadingSample) return;
    const inRev = inputRevRef.current;
    const rev = ++analysisRevRef.current;
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      const mod = await import('../../importers/finale3d/finale3dImport');
      const free = api.SPECTACLE_FIXTURE_CAPS.racks - (doc?.fireworkRacks?.length ?? 0);
      const res = await mod.importFireworkCsv(input, { maxRacks: Math.max(0, free) });
      if (analysisRevRef.current !== rev || inputRevRef.current !== inRev) return;
      // `L2`: the show-level SPECTACLE_LIMITS caps are checked here, not only at Commit.
      const capProblem = api.fireworkImportCapProblem(doc, res.racks.length, res.events.length);
      if (capProblem) setProblem(capProblem);
      else setResult(res);
    } catch (err) {
      if (analysisRevRef.current !== rev || inputRevRef.current !== inRev) return;
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      if (analysisRevRef.current === rev) setBusy(false);
    }
  };
  const loadSample = async () => {
    const rev = ++inputRevRef.current;
    analysisRevRef.current += 1;
    setBusy(false);
    setLoadingSample(true);
    // R12-M6: Clear prior CSV & analysis BEFORE awaiting the lazy module so Analyze/Commit can never act on stale input.
    setText('');
    setBytes(null);
    setFileName(null);
    setResult(null);
    setProblem(null);
    try {
      const mod = await import('../../importers/finale3d/finale3dImport');
      if (inputRevRef.current !== rev) return;
      setText(mod.FINALE_GENERIC_SAMPLE_CSV);
    } catch (err) {
      if (inputRevRef.current !== rev) return;
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      if (inputRevRef.current === rev) setLoadingSample(false);
    }
  };
  const commit = () => {
    if (!result) return;
    let programId: string | null = null;
    const ok = run('Firework CSV imported', (d) => {
      const out = api.applyFinale3dImport(d, result);
      programId = out.programId;
      return out;
    });
    if (ok && programId) {
      onSelectProgram(programId);
      setResult(null);
    }
  };
  const report = result?.report;
  return (
    <div className={C.card} data-testid="f3-csv-importer">
      <div className={C.head}>Import Asset · StageForge Simple / Finale 3D CSV (max 8 MiB)</div>
      <div className={C.row}>
        <input
          type="file"
          accept=".csv,.txt,text/csv"
          data-testid="f3-csv-file"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            if (!file) return;
            const rev = ++inputRevRef.current;
            analysisRevRef.current += 1;
            setBusy(false);
            setLoadingSample(false);
            setResult(null);
            setText('');
            setBytes(null);
            // `L1`: reject oversize files BEFORE reading a single byte into memory.
            if (file.size > CSV_MAX_BYTES) {
              setFileName(null);
              setProblem(`${file.name} is ${file.size} bytes; the limit is ${CSV_MAX_BYTES} bytes (8 MiB).`);
              return;
            }
            setProblem(null);
            setFileName(file.name);
            const buf = new Uint8Array(await file.arrayBuffer());
            if (inputRevRef.current !== rev) return;
            setBytes(buf);
          }}
        />
        <button type="button" className={C.btn} data-testid="f3-csv-sample" onClick={loadSample}>Load sample</button>
      </div>
      <textarea
        rows={4}
        value={text}
        placeholder="…or paste CSV text here"
        className={`${C.text} font-mono-tech mt-1`}
        data-testid="f3-csv-text"
        onChange={(e) => {
          inputRevRef.current += 1;
          analysisRevRef.current += 1;
          setBusy(false);
          setLoadingSample(false);
          setText(e.currentTarget.value);
          setBytes(null);
          setFileName(null);
          setResult(null);
          setProblem(null);
        }}
      />
      <div className={`${C.row} mt-1`}>
        <button
          type="button"
          className={C.btn}
          disabled={busy || loadingSample || (!bytes && !text.trim())}
          data-testid="f3-csv-analyze"
          onClick={() => void analyze(bytes ?? text)}
        >
          {busy ? 'Reading…' : loadingSample ? 'Loading sample…' : `Analyze ${fileName ?? 'pasted CSV'}`}
        </button>
        <button type="button" className={C.amber} disabled={!result || loadingSample} data-testid="f3-csv-commit" onClick={commit}>
          ✓ Commit to Show
        </button>
      </div>
      {problem && <div className={C.err} role="alert" data-testid="f3-csv-error">{problem}</div>}
      {report && result && (
        <div className="max-h-24 overflow-y-auto" data-testid="f3-import-report">
          <div className={C.row}>
            <span className={C.badge} data-testid="f3-report-dialect">{report.dialect}</span>
            <span data-testid="f3-report-counts">{result.events.length} shells · {result.racks.length} racks · timing {report.timing}</span>
          </div>
          {report.discarded.length > 0 && (
            <div className={C.dim} data-testid="f3-report-discarded">Discarded (firing data, never exported): {report.discarded.join(', ')}</div>
          )}
          {report.approximations.map((a) => <div key={a} className={C.dim}>≈ {a}</div>)}
          {report.warnings.map((w, i) => <div key={i} className={C.err}>⚠ {w}</div>)}
        </div>
      )}
    </div>
  );
}

function Acoustics({ api, doc, run, engine }: FireworksEditorProps) {
  const C = useUi();
  const acoustics = doc?.acoustics ?? { enabled: false, speedOfSoundMps: 343 };
  const [live, setLive] = useState<number | null>(null);
  const speed = live ?? acoustics.speedOfSoundMps;
  const commit = (v: number) => {
    setLive(null);
    if (v !== acoustics.speedOfSoundMps) run('Speed of sound', (d) => api.updateSpectacleAcoustics(d, { speedOfSoundMps: v }));
  };
  return (
    <div className={C.card} data-testid="f3-acoustics">
      <div className={C.head}>Acoustics</div>
      <div className={C.row}>
        <label className={C.label}>
          <input
            type="checkbox"
            checked={acoustics.enabled}
            data-testid="f3-acoustics-enabled"
            onChange={(e) => {
              const enabled = e.currentTarget.checked;
              if (enabled) engine.armLiveBoomAudio();
              run(enabled ? 'Acoustic delay on' : 'Acoustic delay off', (d) => api.updateSpectacleAcoustics(d, { enabled }));
            }}
          />
          <span data-testid="f3-acoustics-label">Speed-of-Sound Delay ({speed} m/s)</span>
        </label>
        <label className={C.label}>
          <input
            type="range"
            min={330}
            max={350}
            step={1}
            value={speed}
            disabled={!acoustics.enabled}
            className="console-slider w-20"
            data-testid="f3-acoustics-speed"
            onChange={(e) => setLive(Number(e.currentTarget.value))}
            onPointerUp={(e) => commit(Number(e.currentTarget.value))}
            onKeyUp={(e) => commit(Number(e.currentTarget.value))}
          />
          <span className={C.dim}>{speed} m/s</span>
        </label>
        <span className={C.dim}>Delays the boom audio only; breaks stay on time.</span>
      </div>
    </div>
  );
}
