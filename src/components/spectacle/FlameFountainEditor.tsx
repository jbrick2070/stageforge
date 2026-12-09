import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { SpectacleEditResult } from '../../data/spectacleEdit';
import type {
  FlameKind,
  FlamePalette,
  FountainKind,
  FountainPatternKind,
  SpectacleDanceStyle,
  SpectacleDocument,
  SpectacleFixtureRef,
  SpectacleFlame,
  SpectacleFountain,
  SpectaclePanelEngine,
  SpectaclePreviewBinding,
  SpectaclePreviewParameter,
  SpectacleProgram,
  SpectacleRgbw,
  SpectacleWaterLight,
} from '../../types/spectacleTypes';
import type { SpectacleUi } from './spectacleUi';

/** Class map handed in by the panel (a value import would make the panel chunk re-export it). */
const UiContext = createContext<SpectacleUi>({} as SpectacleUi);
const useUi = () => useContext(UiContext);

/**
 * F2 Flames & Dancing Fountains editor (lazy chunk, mounted in the Spectacle tab's `f2-flames-fountains` slot).
 * Edits the selected flame / fountain / underwater light, its program bursts / dance patterns / RGBW keys, and the
 * READ-ONLY RX preview bindings. Every change is one undoable `run` edit; test buttons drive the virtual preview only.
 *
 * VIRTUAL PREVIEW ONLY — never a firing / valve system; RX bindings READ live input and NEVER transmit (zero TX).
 */

type SpectacleEditApi = typeof import('../../data/spectacleEdit');

export interface FlameFountainEditorProps {
  api: SpectacleEditApi;
  doc: SpectacleDocument | undefined;
  selected: SpectacleFixtureRef | null;
  program: SpectacleProgram | undefined;
  engine: SpectaclePanelEngine;
  /** Shared Tailwind class map (`SPECTACLE_UI`). */
  ui: SpectacleUi;
  run(label: string, mutate: (base: SpectacleDocument) => SpectacleDocument | SpectacleEditResult): boolean;
  onError(message: string | null): void;
}

export const RX_PREVIEW_BADGE = 'RX Preview Only — Zero TX';
const FLAME_KINDS: FlameKind[] = ['projector', 'bar'];
const FLAME_PALETTES: FlamePalette[] = ['natural', 'warm', 'blue', 'green'];
const FOUNTAIN_KINDS: FountainKind[] = ['arc', 'shooter', 'mist', 'fan'];
/** Frozen v24 schema pattern kinds (persisted). */
const PATTERN_KINDS: FountainPatternKind[] = ['unison', 'chase', 'wave', 'pulse'];
/** All seven preview dance styles (`breathe` / `shoot` / `fan-sweep` are preview-only in the frozen v24 schema). */
const DANCE_STYLES: SpectacleDanceStyle[] = ['wave', 'chase', 'pulse', 'breathe', 'shoot', 'fan-sweep', 'all-high'];
const RX_PARAMETERS: SpectaclePreviewParameter[] = ['flameFire', 'fountainHeight', 'waterLightRgbw'];
const RGBW_LABELS = ['R', 'G', 'B', 'W'] as const;

const r2 = (v: number) => Math.round(v * 100) / 100;
const toSec = (ms: number) => r2(ms / 1000);
const fromSec = (sec: string, fallback: number) => {
  const v = Number(sec);
  return sec.trim() !== '' && Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : fallback;
};

/** Commit-on-blur numeric field (one undo entry per edit, never per keystroke). */
function Num({ label, value, onCommit, testId, step = 0.1, width }: {
  label: string; value: number; onCommit: (v: number) => void; testId?: string; step?: number; width?: string;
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
        className={width ? `${C.num} ${width}` : C.num}
        onBlur={(e) => {
          const v = Number(e.currentTarget.value);
          if (Number.isFinite(v) && v !== r2(value)) onCommit(v);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
    </label>
  );
}

function Pick<T extends string>({ label, value, options, onPick, testId }: {
  label: string; value: T; options: readonly T[]; onPick: (v: T) => void; testId?: string;
}) {
  const C = useUi();
  return (
    <label className={C.label}>
      <span className={C.dim}>{label}</span>
      <select value={value} data-testid={testId} className={C.select} onChange={(e) => onPick(e.currentTarget.value as T)}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

/** Commit-on-release slider (pointer up / key up), so a drag is ONE undoable edit. */
function Slider({ label, value, min, max, step, onCommit, testId }: {
  label: string; value: number; min: number; max: number; step: number; onCommit: (v: number) => void; testId?: string;
}) {
  const C = useUi();
  const [live, setLive] = useState<number | null>(null);
  const shown = live ?? value;
  const done = (v: number) => {
    setLive(null);
    if (v !== value) onCommit(v);
  };
  return (
    <label className={C.label}>
      <span className={`${C.dim} w-4`}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        className="console-slider w-20"
        data-testid={testId}
        onChange={(e) => setLive(Number(e.currentTarget.value))}
        onPointerUp={(e) => done(Number(e.currentTarget.value))}
        onKeyUp={(e) => done(Number(e.currentTarget.value))}
        onBlur={(e) => { if (live !== null) done(Number(e.currentTarget.value)); }}
      />
      <span className={`${C.dim} w-8`}>{r2(shown)}</span>
    </label>
  );
}

export default function FlameFountainEditor(props: FlameFountainEditorProps) {
  const { doc, selected } = props;
  const flame = selected?.kind === 'flame' ? doc?.flames?.find((f) => f.id === selected.id) : undefined;
  const fountain = selected?.kind === 'fountain' ? doc?.fountains?.find((f) => f.id === selected.id) : undefined;
  const light = selected?.kind === 'waterLight' ? doc?.waterLights?.find((l) => l.id === selected.id) : undefined;
  const C = props.ui;
  return (
    <UiContext.Provider value={C}>
    <div className="flex flex-col gap-2" data-testid="f2-editor">
      <ProgramPreview {...props} />
      {/* `L7`: keyed by fixture id so burst / pattern form values never carry over to another fixture. */}
      {flame && <FlameEditor key={flame.id} {...props} flame={flame} />}
      {fountain && <FountainEditor key={fountain.id} {...props} fountain={fountain} />}
      {light && <WaterLightEditor key={light.id} {...props} light={light} />}
      {!flame && !fountain && !light && (
        <div className={C.dim}>Select a flame, fountain or underwater light to edit it, or place one from the palette.</div>
      )}
      <RxBindings {...props} />
    </div>
    </UiContext.Provider>
  );
}

function ProgramPreview({ program, engine }: FlameFountainEditorProps) {
  const C = useUi();
  return (
    <div className={C.row}>
      <button type="button" className={C.amber} disabled={!program} data-testid="f2-preview-program" onClick={() => program && engine.triggerPreviewProgram(program.id)}>
        ▶ Preview program{program ? ` “${program.label ?? program.id}”` : ''}
      </button>
      <button type="button" className={C.btn} data-testid="f2-preview-stop" onClick={() => engine.triggerPreviewProgram(null)}>■ Stop preview</button>
      <span className={C.dim}>Preview clock only — the take timeline is untouched.</span>
    </div>
  );
}

function FlameEditor({ api, program, engine, run, flame }: FlameFountainEditorProps & { flame: SpectacleFlame }) {
  const C = useUi();
  const ref: SpectacleFixtureRef = { kind: 'flame', id: flame.id };
  const set = (label: string, patch: Partial<SpectacleFlame>) => run(`Flame ${label}`, (d) => api.updateSpectacleFixture(d, ref, patch));
  const [atSec, setAtSec] = useState('0');
  const [durSec, setDurSec] = useState(String(api.F2_DEFAULT_BURST_MS / 1000));
  const bursts = api.listFlameBursts(program, flame.id);
  return (
    <div className={C.card} data-testid="f2-flame-editor">
      <div className={C.head}>Stage flame · {flame.label ?? flame.id}</div>
      <div className={C.row}>
        <Pick label="Kind" value={flame.kind} options={FLAME_KINDS} testId="f2-flame-kind" onPick={(kind) => set('kind', { kind })} />
        <Num label="Nozzles" step={1} value={flame.nozzleCount} testId="f2-flame-nozzles" onCommit={(nozzleCount) => set('nozzles', { nozzleCount })} />
        <Num label="Length m" value={flame.lengthM} testId="f2-flame-length" onCommit={(lengthM) => set('length', { lengthM })} />
        <Num label="Max height m" value={flame.maxHeightM} testId="f2-flame-height" onCommit={(maxHeightM) => set('height', { maxHeightM })} />
        <Num label="Pitch°" step={1} value={flame.pitchDeg} testId="f2-flame-pitch" onCommit={(pitchDeg) => set('pitch', { pitchDeg })} />
        <Pick label="Palette" value={flame.palette} options={FLAME_PALETTES} testId="f2-flame-palette" onPick={(palette) => set('palette', { palette })} />
        <Num label="Kelvin" step={50} value={flame.kelvin ?? 1800} testId="f2-flame-kelvin" onCommit={(kelvin) => set('kelvin', { kelvin })} />
        <button type="button" className={C.amber} data-testid="f2-test-flame" onClick={() => engine.triggerPreviewPulse('flame', flame.id)}>
          ▶ Test Flame Burst
        </button>
      </div>
      <div className={`${C.head} mt-1.5`}>Bursts {program ? `in “${program.label ?? program.id}”` : ''} ({bursts.length})</div>
      {!program ? <div className={C.dim}>Select or add a program to author bursts.</div> : (
        <>
          <div className={C.row}>
            <label className={C.label}><span className={C.dim}>At s</span>
              <input type="number" min={0} step="0.1" value={atSec} className={C.num} data-testid="f2-burst-at" onChange={(e) => setAtSec(e.currentTarget.value)} />
            </label>
            <label className={C.label}><span className={C.dim}>Dur s</span>
              <input type="number" min={0.05} step="0.05" value={durSec} className={C.num} data-testid="f2-burst-dur" onChange={(e) => setDurSec(e.currentTarget.value)} />
            </label>
            <button
              type="button"
              className={C.btnPrimary}
              data-testid="f2-add-burst"
              onClick={() => run('Flame burst added', (d) => api.addFlameBurst(d, program.id, flame.id, fromSec(atSec, 0), fromSec(durSec, api.F2_DEFAULT_BURST_MS)))}
            >
              + Burst
            </button>
          </div>
          <div className="max-h-24 overflow-y-auto" data-testid="f2-burst-list">
            {bursts.map((b) => (
              <div key={b.startMs} className={C.row} data-testid={`f2-burst-${b.startMs}`}>
                <span className="font-mono-tech">{toSec(b.startMs)}s → {toSec(b.endMs)}s</span>
                <span className={C.dim}>level {r2(b.level)}</span>
                <button type="button" className={`${C.btnDanger} ml-auto`} aria-label={`Remove flame burst at ${toSec(b.startMs)} s`} onClick={() => run('Flame burst removed', (d) => api.removeFlameBurst(d, program.id, flame.id, b.startMs))}>Remove</button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function FountainEditor({ api, doc, program, engine, run, onError, fountain }: FlameFountainEditorProps & { fountain: SpectacleFountain }) {
  const C = useUi();
  const ref: SpectacleFixtureRef = { kind: 'fountain', id: fountain.id };
  const set = (label: string, patch: Partial<SpectacleFountain>) => run(`Fountain ${label}`, (d) => api.updateSpectacleFixture(d, ref, patch));
  const [style, setStyle] = useState<SpectacleDanceStyle>('wave');
  const [kind, setKind] = useState<FountainPatternKind>('wave');
  const [bpm, setBpm] = useState('120');
  const [startSec, setStartSec] = useState('0');
  const [durSec, setDurSec] = useState('8');
  const linked = fountain.waterLightIds ?? [];
  const lights = doc?.waterLights ?? [];
  const patterns = (program?.fountainPatterns ?? []).filter((p) => p.fountainIds.includes(fountain.id));
  const toggleLight = (id: string) => {
    const next = linked.includes(id) ? linked.filter((x) => x !== id) : [...linked, id].slice(0, 4);
    set('lights linked', { waterLightIds: next });
  };
  const addPattern = () => {
    if (!program) return;
    const b = Number(bpm);
    if (!Number.isFinite(b) || b <= 0) { onError('Enter a BPM above 0.'); return; }
    run('Fountain pattern added', (d) => api.upsertFountainPattern(d, program.id, {
      id: api.nextFountainPatternId(program),
      pattern: kind,
      fountainIds: [fountain.id],
      startMs: fromSec(startSec, 0),
      durationMs: Math.max(1, fromSec(durSec, 8000)),
      periodMs: Math.round(60000 / b),
      level: 1,
    }));
  };
  return (
    <div className={C.card} data-testid="f2-fountain-editor">
      <div className={C.head}>Dancing fountain · {fountain.label ?? fountain.id}</div>
      <div className={C.row}>
        <Pick label="Kind" value={fountain.kind} options={FOUNTAIN_KINDS} testId="f2-fountain-kind" onPick={(k) => set('kind', { kind: k })} />
        {fountain.kind === 'fan' && (
          <Num label="Fan jets" step={1} value={fountain.fanCount ?? 1} testId="f2-fountain-fan" onCommit={(fanCount) => set('fan count', { fanCount })} />
        )}
        <Num label="Max height m" value={fountain.maxHeightM} testId="f2-fountain-height" onCommit={(maxHeightM) => set('height', { maxHeightM })} />
        <Num label="Pitch°" step={1} value={fountain.pitchDeg} testId="f2-fountain-pitch" onCommit={(pitchDeg) => set('pitch', { pitchDeg })} />
        <Num label="Valve lag ms" step={10} value={fountain.valveLagMs ?? api.DEFAULT_FOUNTAIN_VALVE_LAG_MS} testId="f2-fountain-lag" onCommit={(valveLagMs) => set('valve lag', { valveLagMs })} />
      </div>
      <div className={`${C.row} mt-1`}>
        <span className={C.dim}>Underwater lights ({linked.length}/4)</span>
        {lights.length === 0 && <span className={C.dim}>— place an underwater light to link it.</span>}
        {lights.map((l) => (
          <button key={l.id} type="button" className={linked.includes(l.id) ? C.btnOn : C.btn} data-testid={`f2-fountain-light-${l.id}`} onClick={() => toggleLight(l.id)}>
            {l.label ?? l.id}
          </button>
        ))}
      </div>
      <div className={`${C.row} mt-1`}>
        <Pick label="Dance" value={style} options={DANCE_STYLES} testId="f2-dance-style" onPick={setStyle} />
        <button type="button" className={C.amber} data-testid="f2-preview-fountain" onClick={() => engine.triggerPreviewPulse('fountain', fountain.id, style)}>
          ▶ Preview Fountain Dance
        </button>
      </div>
      <div className={`${C.head} mt-1.5`}>Dance patterns {program ? `in “${program.label ?? program.id}”` : ''} ({patterns.length})</div>
      {!program ? <div className={C.dim}>Select or add a program to author dance patterns.</div> : (
        <>
          <div className={C.row}>
            <Pick label="Pattern" value={kind} options={PATTERN_KINDS} testId="f2-pattern-kind" onPick={setKind} />
            <label className={C.label}><span className={C.dim}>BPM</span>
              <input type="number" min={1} step={1} value={bpm} className={C.num} data-testid="f2-pattern-bpm" onChange={(e) => setBpm(e.currentTarget.value)} />
            </label>
            <label className={C.label}><span className={C.dim}>Start s</span>
              <input type="number" min={0} step="0.1" value={startSec} className={C.num} data-testid="f2-pattern-start" onChange={(e) => setStartSec(e.currentTarget.value)} />
            </label>
            <label className={C.label}><span className={C.dim}>Dur s</span>
              <input type="number" min={0.1} step="0.1" value={durSec} className={C.num} data-testid="f2-pattern-dur" onChange={(e) => setDurSec(e.currentTarget.value)} />
            </label>
            <button type="button" className={C.btnPrimary} data-testid="f2-add-pattern" onClick={addPattern}>+ Pattern</button>
          </div>
          <div className="max-h-24 overflow-y-auto" data-testid="f2-pattern-list">
            {patterns.map((p) => (
              <div key={p.id} className={C.row} data-testid={`f2-pattern-${p.id}`}>
                <span className="font-mono-tech">{p.pattern}</span>
                <span className={C.dim}>{Math.round(60000 / p.periodMs)} BPM · {toSec(p.startMs)}s +{toSec(p.durationMs)}s</span>
                <button type="button" className={`${C.btnDanger} ml-auto`} aria-label={`Remove ${p.pattern} pattern ${p.id}`} onClick={() => run('Fountain pattern removed', (d) => api.removeFountainPattern(d, program.id, p.id))}>Remove</button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function WaterLightEditor({ api, program, run, light }: FlameFountainEditorProps & { light: SpectacleWaterLight }) {
  const C = useUi();
  const ref: SpectacleFixtureRef = { kind: 'waterLight', id: light.id };
  const set = (label: string, patch: Partial<SpectacleWaterLight>) => run(`Underwater light ${label}`, (d) => api.updateSpectacleFixture(d, ref, patch));
  const [atSec, setAtSec] = useState('0');
  const keys = program?.waterLightTracks?.find((t) => t.waterLightId === light.id)?.keys ?? [];
  const setChannel = (i: number, v: number) => {
    const rgbw = [...light.rgbw] as SpectacleRgbw;
    rgbw[i] = v;
    set('colour', { rgbw });
  };
  const swatch = `rgb(${light.rgbw.slice(0, 3).map((c, i) => Math.round(Math.min(1, c + light.rgbw[3] * [1, 0.93, 0.85][i]) * 255)).join(',')})`;
  return (
    <div className={C.card} data-testid="f2-light-editor">
      <div className={C.head}>Underwater RGBW light · {light.label ?? light.id}</div>
      <div className={C.row}>
        <span className="inline-block h-4 w-4 rounded border border-white/15" style={{ background: swatch }} data-testid="f2-light-swatch" />
        {RGBW_LABELS.map((l, i) => (
          <Slider key={l} label={l} min={0} max={1} step={0.01} value={light.rgbw[i]} testId={`f2-light-${l.toLowerCase()}`} onCommit={(v) => setChannel(i, v)} />
        ))}
      </div>
      <div className={C.row}>
        <Slider label="I" min={0} max={1} step={0.01} value={light.intensity} testId="f2-light-intensity" onCommit={(intensity) => set('intensity', { intensity })} />
        <Num label="Cone°" step={1} value={light.coneHalfAngleDeg} testId="f2-light-cone" onCommit={(coneHalfAngleDeg) => set('cone', { coneHalfAngleDeg })} />
        <Num label="Pitch°" step={1} value={light.pitchDeg} testId="f2-light-pitch" onCommit={(pitchDeg) => set('pitch', { pitchDeg })} />
      </div>
      <div className={`${C.head} mt-1.5`}>Colour keys {program ? `in “${program.label ?? program.id}”` : ''} ({keys.length})</div>
      {!program ? <div className={C.dim}>Select or add a program to author colour keys.</div> : (
        <>
          <div className={C.row}>
            <label className={C.label}><span className={C.dim}>At s</span>
              <input type="number" min={0} step="0.1" value={atSec} className={C.num} data-testid="f2-light-key-at" onChange={(e) => setAtSec(e.currentTarget.value)} />
            </label>
            <button
              type="button"
              className={C.btnPrimary}
              data-testid="f2-add-light-key"
              onClick={() => run('Underwater light key added', (d) => api.addWaterLightKey(d, program.id, light.id, { atMs: fromSec(atSec, 0), rgbw: [...light.rgbw] as SpectacleRgbw, intensity: light.intensity }))}
            >
              + Key (current colour)
            </button>
          </div>
          <div className="max-h-24 overflow-y-auto" data-testid="f2-light-key-list">
            {keys.map((k) => (
              <div key={k.atMs} className={C.row} data-testid={`f2-light-key-${k.atMs}`}>
                <span className="font-mono-tech">{toSec(k.atMs)}s</span>
                <span className={C.dim}>RGBW {k.rgbw.map(r2).join(' / ')} · I {r2(k.intensity)}</span>
                <button type="button" className={`${C.btnDanger} ml-auto`} aria-label={`Remove colour key at ${toSec(k.atMs)} s`} onClick={() => run('Underwater light key removed', (d) => api.removeWaterLightKey(d, program.id, light.id, k.atMs))}>Remove</button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function RxBindings({ api, doc, engine, run, onError }: FlameFountainEditorProps) {
  const C = useUi();
  // `M3`: the checkbox mirrors the runtime flag (which a show / document load resets) and RX switches off on unmount.
  const [enabled, setEnabled] = useState(() => engine.isRxPreviewEnabled());
  const seed = useRef(doc?.seed);
  useEffect(() => {
    // A different show (or none) switches RX off here too, independent of when the async runtime `prepare` lands.
    const changed = !doc || doc.seed !== seed.current;
    seed.current = doc?.seed;
    setEnabled(changed ? engine.setRxPreviewEnabled(false) : engine.isRxPreviewEnabled());
  }, [engine, doc]);
  useEffect(() => () => { engine.setRxPreviewEnabled(false); }, [engine]);
  const [parameter, setParameter] = useState<SpectaclePreviewParameter>('flameFire');
  const [targetId, setTargetId] = useState('');
  const [universe, setUniverse] = useState('1');
  const [slot, setSlot] = useState('1');
  const [armSlot, setArmSlot] = useState('2');
  const [threshold, setThreshold] = useState('0.5');
  const [hysteresis, setHysteresis] = useState('0.1');
  const bindings = doc?.previewBindings ?? [];
  const targets = (parameter === 'flameFire' ? doc?.flames : parameter === 'fountainHeight' ? doc?.fountains : doc?.waterLights) ?? [];
  const target = targets.some((t) => t.id === targetId) ? targetId : targets[0]?.id ?? '';
  const armClash = parameter === 'flameFire' && Number(armSlot) === Number(slot);
  const add = () => {
    if (!target) return;
    if (armClash) { onError('Flame fire bindings need a separate arm slot (two-channel interlock).'); return; }
    const binding: SpectaclePreviewBinding = {
      id: api.nextPreviewBindingId(doc),
      parameter,
      targetId: target,
      universe: Number(universe) || 1,
      slot: Number(slot) || 1,
      threshold: Number(threshold) || 0,
      hysteresis: Number(hysteresis) || 0,
      ...(parameter === 'flameFire' ? { armSlot: Number(armSlot) || 1 } : {}),
    };
    run('RX preview binding added', (d) => api.upsertPreviewBinding(d, binding));
  };
  return (
    <div className={C.card} data-testid="f2-rx-bindings">
      <div className={`${C.row} mb-1`}>
        <span className={C.head}>RX preview bindings ({bindings.length})</span>
        <span className={C.badge} data-testid="f2-rx-badge">{RX_PREVIEW_BADGE}</span>
        <label className={`${C.label} ml-auto`}>
          <input type="checkbox" checked={enabled} data-testid="f2-rx-enable" onChange={(e) => setEnabled(engine.setRxPreviewEnabled(e.currentTarget.checked))} />
          <span className={C.dim}>Follow live DMX/sACN input (read-only)</span>
        </label>
      </div>
      <div className={C.row}>
        <Pick label="Param" value={parameter} options={RX_PARAMETERS} testId="f2-rx-parameter" onPick={setParameter} />
        <label className={C.label}><span className={C.dim}>Target</span>
          <select value={target} className={C.num} data-testid="f2-rx-target" onChange={(e) => setTargetId(e.currentTarget.value)}>
            {targets.length === 0 && <option value="">—</option>}
            {targets.map((t) => <option key={t.id} value={t.id}>{t.label ?? t.id}</option>)}
          </select>
        </label>
        <label className={C.label}><span className={C.dim}>Univ</span>
          <input type="number" min={1} step={1} value={universe} className={C.num} data-testid="f2-rx-universe" onChange={(e) => setUniverse(e.currentTarget.value)} />
        </label>
        <label className={C.label}><span className={C.dim}>{parameter === 'waterLightRgbw' ? 'Slot (R)' : 'Slot'}</span>
          <input type="number" min={1} max={512} step={1} value={slot} className={C.num} data-testid="f2-rx-slot" onChange={(e) => setSlot(e.currentTarget.value)} />
        </label>
        {parameter === 'flameFire' && (
          <label className={C.label}><span className={C.dim}>Arm slot</span>
            <input type="number" min={1} max={512} step={1} value={armSlot} className={C.num} data-testid="f2-rx-arm" onChange={(e) => setArmSlot(e.currentTarget.value)} />
          </label>
        )}
        <label className={C.label}><span className={C.dim}>Thresh</span>
          <input type="number" min={0} max={1} step={0.05} value={threshold} className={C.num} data-testid="f2-rx-threshold" onChange={(e) => setThreshold(e.currentTarget.value)} />
        </label>
        <label className={C.label}><span className={C.dim}>Hyst</span>
          <input type="number" min={0} max={0.5} step={0.05} value={hysteresis} className={C.num} data-testid="f2-rx-hysteresis" onChange={(e) => setHysteresis(e.currentTarget.value)} />
        </label>
        <button type="button" className={C.btn} disabled={!target || armClash} data-testid="f2-rx-add" onClick={add}>+ Binding</button>
      </div>
      {armClash && <div className={C.err} data-testid="f2-rx-arm-error">Arm slot must differ from the fire slot.</div>}
      <div className="max-h-24 overflow-y-auto" data-testid="f2-rx-list">
        {bindings.map((b) => (
          <div key={b.id} className={C.row} data-testid={`f2-rx-${b.id}`}>
            <span className="font-mono-tech">{b.parameter}</span>
            <span className={C.dim}>
              → {b.targetId} · U{b.universe}/{b.slot}{b.armSlot !== undefined ? ` arm ${b.armSlot}` : ''} · ≥{b.threshold} (±{b.hysteresis})
            </span>
            <button type="button" className={C.btn} aria-label={`Remove RX binding ${b.id} (${b.parameter})`} onClick={() => run('RX preview binding removed', (d) => api.deletePreviewBinding(d, b.id))}>Remove</button>
          </div>
        ))}
      </div>
    </div>
  );
}
