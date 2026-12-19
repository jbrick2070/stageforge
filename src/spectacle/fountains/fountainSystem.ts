import * as THREE from 'three';
import { withExportRole } from '../../engine/exportRole';
import type {
  SpectacleDocument,
  SpectacleFountain,
  SpectacleFountainPattern,
  SpectacleLevelKey,
  SpectaclePreviewBinding,
  SpectacleProgram,
  SpectacleWaterLight,
  SpectacleWaterLightKey,
} from '../../types/spectacleTypes';
import { acquireSharedNoiseAtlas, ensureEmitterDepthFxRegistered, releaseSharedNoiseAtlas } from '../core/emitterDepthHook';
import { resolveActivePrograms, type ActiveSpectacleProgram } from '../core/programScheduler';
import { clamp01, clampRange, DEG, hash01, hashString, rotateYaw, sampleLevelKeys } from '../core/spectacleMath';
import type {
  FountainDanceStyle,
  SpectacleCost,
  SpectacleDmxSlotReader,
  SpectacleFlashRequest,
  SpectacleFrame,
  SpectaclePreviewState,
  SpectacleScheduleView,
  SpectacleSubsystem,
  SpectacleXrLevel,
} from '../core/spectacleTypes';
import { selectXrDroneIndices } from '../core/xrAdmission';
import {
  applyValveLag,
  createValveLagTexture,
  FOUNTAIN_DEFAULT_VALVE_LAG_MS,
  fountainPatternLevel,
  fountainSweepYaw,
  jetFlightTimeSec,
  periodMsToBpm,
  rgbwToLinearRgb,
  schemaPatternToStyle,
  VALVE_STEP_MS,
  VALVE_TEX_ROWS,
  VALVE_TEX_WIDTH,
  valveWarmupSamples,
} from './fountainPatterns';
import {
  createConeGeometry,
  createConeMaterial,
  createDropletGeometry,
  createDropletMaterial,
  createJetGeometry,
  createJetMaterial,
  createMistGeometry,
  createMistMaterial,
  createWaterLightUniforms,
  JET_SPANS_DESKTOP,
  JET_SPANS_XR,
  WATER_LIGHT_SLOTS,
  type WaterShaderShared,
} from './waterShader';

/**
 * Wave F2 dancing water fountains + underwater RGBW lights (lazy chunk, channel `'waterLights'`).
 * VIRTUAL PREVIEW ONLY — never a valve, pump or DMX control system.
 *
 * Pools (plan §5.8 / §5.6):
 *  - desktop: 4 draws — jets (`<= 96 × 24` spans = 4,608 tris) + droplets (`<= 4,096` quads = 8,192 tris) + mist
 *    (`<= 256` quads = 512 tris) + underwater cones (`<= 32 × 16` = 512 tris) = 13,824 tris max;
 *  - XR-lite: 1 draw — jets only (`<= 16 × 8` spans = 256 tris at L0, `<= 8 × 8` = 128 tris at L1–L4).
 * Jet heights come from programs (`fountainTracks` smooth, `fountainPatterns`), Studio preview dances and optional
 * RX-only DMX preview, through the exact valve-lag solver into the shared `96 × 512` float valve texture.
 */
export const FOUNTAINS_SENTINEL = 'stageforge.spectacle.fountains.v1';

export const FOUNTAIN_POOL = Object.freeze({
  desktopMaxJets: 96,
  desktopSpans: JET_SPANS_DESKTOP,
  maxDroplets: 4096,
  maxDropletsPerJet: 64,
  maxMist: 256,
  mistPerMistFountain: 32,
  maxCones: WATER_LIGHT_SLOTS,
  coneTris: 16,
  xrMaxJetsL0: 16,
  xrMaxJetsL1: 8,
  xrSpans: JET_SPANS_XR,
});

/** Studio preview dance length (s) and tempo. */
export const FOUNTAIN_PREVIEW_DANCE_S = 8;
export const FOUNTAIN_PREVIEW_BPM = 120;
/** Underwater cone length (m) and raw room request per light at full intensity. */
export const WATER_LIGHT_CONE_M = 1.6;
export const WATER_LIGHT_ROOM = 0.12;

export function fountainXrJetCap(level: SpectacleXrLevel): number {
  if (level === 'suppressed') return 0;
  return level === 0 ? FOUNTAIN_POOL.xrMaxJetsL0 : FOUNTAIN_POOL.xrMaxJetsL1;
}

/** Exact pool arithmetic for `'desktop'` (jets, droplets, mist puffs, cones) or an XR-lite level (jets only). */
export function fountainPoolCost(
  mode: 'desktop' | SpectacleXrLevel,
  counts: { jets?: number; droplets?: number; mist?: number; cones?: number } = {},
): SpectacleCost {
  const jets = Math.max(0, Math.floor(counts.jets ?? FOUNTAIN_POOL.desktopMaxJets));
  if (mode === 'desktop') {
    const j = Math.min(jets, FOUNTAIN_POOL.desktopMaxJets);
    const d = Math.min(Math.max(0, Math.floor(counts.droplets ?? FOUNTAIN_POOL.maxDroplets)), FOUNTAIN_POOL.maxDroplets);
    const m = Math.min(Math.max(0, Math.floor(counts.mist ?? FOUNTAIN_POOL.maxMist)), FOUNTAIN_POOL.maxMist);
    const c = Math.min(Math.max(0, Math.floor(counts.cones ?? FOUNTAIN_POOL.maxCones)), FOUNTAIN_POOL.maxCones);
    const pools = [j, d, m, c].filter((n) => n > 0).length;
    return { drawCalls: pools, triangles: j * FOUNTAIN_POOL.desktopSpans * 2 + d * 2 + m * 2 + c * FOUNTAIN_POOL.coneTris };
  }
  const j = Math.min(jets, fountainXrJetCap(mode));
  return { drawCalls: j > 0 ? 1 : 0, triangles: j * FOUNTAIN_POOL.xrSpans * 2 };
}

interface Jet {
  fountain: number;
  /** Index among the fountain's jets (fan expansion). */
  sub: number;
  row: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  shooter: boolean;
  mist: boolean;
  maxH: number;
  lagMs: number;
  lights: [number, number, number, number];
}

interface CompiledFountain {
  id: string;
  kind: SpectacleFountain['kind'];
  firstJet: number;
  jetCount: number;
}

interface CompiledLight {
  id: string;
  x: number;
  y: number;
  z: number;
  dir: [number, number, number];
  cosInner: number;
  cosOuter: number;
  tanHalf: number;
  base: [number, number, number];
  linkedJets: number[];
}

interface CompiledPattern {
  pattern: SpectacleFountainPattern;
  style: FountainDanceStyle;
  bpm: number;
  /** jet row → index inside the pattern's expanded jet list. */
  index: Map<number, number>;
  count: number;
}

interface CompiledProgram {
  durationMs: number;
  /** jet row → fountain track keys. */
  tracks: Map<number, SpectacleLevelKey[]>;
  patterns: CompiledPattern[];
  lightTracks: Map<string, SpectacleWaterLightKey[]>;
}

/** Expand `doc.fountains` (fan = `fanCount` jets) into valve rows, capped at 96. */
export function expandFountainJets(
  fountains: readonly SpectacleFountain[] | undefined,
  lights: readonly SpectacleWaterLight[] | undefined,
  cap: number = FOUNTAIN_POOL.desktopMaxJets,
): { fountains: CompiledFountain[]; jets: Jet[] } {
  const out: CompiledFountain[] = [];
  const jets: Jet[] = [];
  const lightIndex = new Map((lights ?? []).slice(0, WATER_LIGHT_SLOTS).map((l, i) => [l.id, i]));
  const lightPos = (lights ?? []).slice(0, WATER_LIGHT_SLOTS).map((l) => l.positionM ?? [0, 0, 0]);
  for (const fountain of fountains ?? []) {
    const fan = fountain.kind === 'fan';
    const want = fan ? Math.round(clampRange(fountain.fanCount ?? 5, 1, 9, 5)) : 1;
    const count = Math.max(0, Math.min(want, cap - jets.length));
    out.push({ id: fountain.id, kind: fountain.kind, firstJet: jets.length, jetCount: count });
    const p = fountain.positionM ?? [0, 0, 0];
    const yaw = clampRange(fountain.yawDeg, -180, 180, 0) * DEG;
    const pitch = clampRange(fountain.pitchDeg, 0, 90, 60) * DEG;
    const maxH = clampRange(fountain.maxHeightM, 0.5, 40, 8);
    const lagMs = Math.round(clampRange(fountain.valveLagMs ?? FOUNTAIN_DEFAULT_VALVE_LAG_MS, 0, 1000, 0));
    // Up to 4 stably selected underwater sources: linked lights first (author order), then nearest (index tiebreak).
    const linked = (fountain.waterLightIds ?? []).map((id) => lightIndex.get(id)).filter((i): i is number => i !== undefined);
    const nearest = lightPos
      .map((lp, i) => ({ i, d: Math.hypot((lp[0] ?? 0) - (p[0] ?? 0), (lp[2] ?? 0) - (p[2] ?? 0)) }))
      .filter((e) => !linked.includes(e.i) && e.d < 12)
      .sort((a, b) => a.d - b.d || a.i - b.i)
      .map((e) => e.i);
    const picked = [...linked, ...nearest].slice(0, 4);
    const lightsIdx: [number, number, number, number] = [picked[0] ?? -1, picked[1] ?? -1, picked[2] ?? -1, picked[3] ?? -1];
    for (let i = 0; i < count; i++) {
      const spread = fan && count > 1 ? (i / (count - 1) - 0.5) * 60 * DEG : 0;
      jets.push({
        fountain: out.length - 1,
        sub: i,
        row: jets.length,
        x: p[0] ?? 0,
        y: p[1] ?? 0,
        z: p[2] ?? 0,
        yaw: yaw + spread,
        pitch,
        shooter: fountain.kind === 'shooter',
        mist: fountain.kind === 'mist',
        maxH,
        lagMs,
        lights: lightsIdx,
      });
    }
    if (jets.length >= cap) break;
  }
  return { fountains: out, jets };
}

function sampleLightKeys(keys: readonly SpectacleWaterLightKey[], ms: number, out: [number, number, number, number, number]): boolean {
  if (keys.length === 0 || !Number.isFinite(ms) || ms < keys[0].atMs) return false;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].atMs <= ms) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const t = b ? (ms - a.atMs) / Math.max(1e-6, b.atMs - a.atMs) : 0;
  for (let c = 0; c < 4; c++) out[c] = a.rgbw[c] + ((b ? b.rgbw[c] : a.rgbw[c]) - a.rgbw[c]) * t;
  out[4] = a.intensity + ((b ? b.intensity : a.intensity) - a.intensity) * t;
  return true;
}

/** Stateless program resolution with a validity window (`resolveActivePrograms` re-run only at boundaries). */
/** Consecutive identical show-clock frames before live DMX switches to the preview clock. */
const LIVE_PAUSE_FRAMES = 6;

class ScheduleCursor {
  private origins: { programId: string; startedAtMs: number; originMs: number }[] = [];
  private validFrom = Infinity;
  private validUntil = -Infinity;
  private readonly scratch: ActiveSpectacleProgram[] = [];

  constructor(private readonly view: SpectacleScheduleView | null) {}

  at(t: number): readonly ActiveSpectacleProgram[] {
    const view = this.view;
    if (!view || !view.timeline) return [];
    if (!(t >= this.validFrom && t < this.validUntil)) {
      const list = resolveActivePrograms(t, view.timeline, view.cues, view.programs);
      this.origins = list.map((p) => ({ programId: p.programId, startedAtMs: p.startedAtMs, originMs: t - p.programMs }));
      const events = view.timeline.events;
      let lo = 0;
      let hi = events.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (events[mid].atMs <= t) lo = mid + 1;
        else hi = mid;
      }
      let until = lo < events.length ? events[lo].atMs : Infinity;
      let from = lo > 0 ? events[lo - 1].atMs : -Infinity;
      for (const o of this.origins) {
        const duration = view.programs.find((p) => p.id === o.programId)?.durationMs ?? Infinity;
        until = Math.min(until, o.originMs + duration);
        from = Math.max(from, o.originMs);
      }
      // Program-end boundaries of programs that ENDED before `t` cannot restart without an event, so `from` is safe.
      this.validFrom = from;
      this.validUntil = until;
    }
    const out = this.scratch;
    out.length = this.origins.length;
    for (let i = 0; i < this.origins.length; i++) {
      const o = this.origins[i];
      out[i] = { programId: o.programId, startedAtMs: o.startedAtMs, programMs: t - o.originMs };
    }
    return out;
  }
}

const RING = 4096;

const fnv = (h: number, n: number) => Math.imul(h ^ n, 16777619);
const fnvStr = (h: number, str: string | null) => {
  if (str === null) return fnv(h, 0x7fffffff);
  for (let i = 0; i < str.length; i++) h = fnv(h, str.charCodeAt(i));
  return fnv(h, str.length);
};

/** Allocation-free 32-bit FNV hash of the doc revision + preview triggers (`L8`: replaces per-frame `JSON.stringify`). */
export function previewKeyHash(docRevision: number, preview: SpectaclePreviewState | null): number {
  let h = fnv(0x811c9dc5, docRevision | 0);
  if (!preview) return h >>> 0;
  const program = preview.program;
  h = program ? fnv(fnvStr(h, program.programId), Math.round(program.startClockMs * 16) | 0) : fnv(h, 1);
  for (const p of preview.pulses) h = fnv(fnvStr(fnvStr(fnvStr(h, p.kind), p.targetId), p.style), Math.round(p.startClockMs * 16) | 0);
  return fnv(h, preview.pulses.length) >>> 0;
}

export class FountainSystem implements SpectacleSubsystem {
  readonly id = 'fountains';
  readonly channel = 'waterLights' as const;
  readonly group = new THREE.Group();
  readonly jetMaterial: THREE.ShaderMaterial;
  readonly dropletMaterial: THREE.ShaderMaterial;
  readonly mistMaterial: THREE.ShaderMaterial;
  readonly coneMaterial: THREE.ShaderMaterial;
  readonly jetMesh: THREE.Mesh;
  readonly xrJetMesh: THREE.Mesh;
  readonly dropletMesh: THREE.Mesh;
  readonly mistMesh: THREE.Mesh;
  readonly coneMesh: THREE.Mesh;
  readonly valveTexture: THREE.DataTexture;
  readonly valveData: Float32Array;
  private readonly shared: WaterShaderShared;
  private readonly jetGeometry: THREE.InstancedBufferGeometry;
  private readonly xrJetGeometry: THREE.InstancedBufferGeometry;
  private readonly dropletGeometry: THREE.InstancedBufferGeometry;
  private readonly mistGeometry: THREE.InstancedBufferGeometry;
  private readonly coneGeometry: THREE.InstancedBufferGeometry;
  private fountains: CompiledFountain[] = [];
  private jets: Jet[] = [];
  private visibleJets: number[] = [];
  private lights: CompiledLight[] = [];
  private programs = new Map<string, CompiledProgram>();
  private heightBindings: SpectaclePreviewBinding[] = [];
  private rgbwBindings: SpectaclePreviewBinding[] = [];
  private schedule: SpectacleScheduleView | null = null;
  private master = 1;
  private xr = false;
  private xrLevel: SpectacleXrLevel = 0;
  private counts = { jets: 0, droplets: 0, mist: 0, cones: 0 };
  private disposed = false;
  private docRevision = 0;
  /** Command ring per row, keyed by absolute grid index (pure function of the drive axis → safe to reuse). */
  private readonly ring = new Float32Array(VALVE_TEX_ROWS * RING);
  private readonly ringYaw = new Float32Array(VALVE_TEX_ROWS * RING);
  private ringFrom = 0;
  private ringTo = -1;
  /** Primitive ring cache key (`L2`/`L8`): doc revision + preview hash, RX flag and rounded preview time offset. */
  private ringKey = Number.NaN;
  private ringRx = false;
  private ringOffset = 0;
  private lastGridEnd = Number.NaN;
  private readonly tMap = new Float32Array(VALVE_TEX_ROWS);
  private readonly rowLive = new Uint8Array(VALVE_TEX_ROWS);
  private readonly lightRgb = new Float32Array(WATER_LIGHT_SLOTS * 3);
  private active = false;
  private readonly scratchRgbw: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  private readonly scratchRgb: [number, number, number] = [0, 0, 0];

  constructor() {
    ensureEmitterDepthFxRegistered();
    this.group.name = 'stageforge-spectacle-fountains';
    const valve = createValveLagTexture();
    this.valveTexture = valve.texture;
    this.valveData = valve.data;
    this.shared = {
      valve: this.valveTexture,
      noise: acquireSharedNoiseAtlas(),
      lights: createWaterLightUniforms(),
      valveGrid: { value: new THREE.Vector4(0, VALVE_STEP_MS, 0, 0) },
      roomGain: { value: 0 },
    };
    this.jetMaterial = createJetMaterial(this.shared);
    this.dropletMaterial = createDropletMaterial(this.shared);
    this.mistMaterial = createMistMaterial(this.shared);
    this.coneMaterial = createConeMaterial(this.shared);
    this.jetGeometry = createJetGeometry(FOUNTAIN_POOL.desktopSpans, FOUNTAIN_POOL.desktopMaxJets);
    this.xrJetGeometry = createJetGeometry(FOUNTAIN_POOL.xrSpans, FOUNTAIN_POOL.xrMaxJetsL0);
    this.dropletGeometry = createDropletGeometry(FOUNTAIN_POOL.maxDroplets);
    this.mistGeometry = createMistGeometry(FOUNTAIN_POOL.maxMist);
    this.coneGeometry = createConeGeometry(FOUNTAIN_POOL.coneTris, FOUNTAIN_POOL.maxCones);
    this.jetMesh = this.mesh(this.jetGeometry, this.jetMaterial, 'fountain-jets', 3);
    // XR-lite jets share the jet material (same program → 0 compiles on XR entry, `FL12`).
    this.xrJetMesh = this.mesh(this.xrJetGeometry, this.jetMaterial, 'fountain-jets-xr', 3);
    this.dropletMesh = this.mesh(this.dropletGeometry, this.dropletMaterial, 'fountain-droplets', 4);
    this.mistMesh = this.mesh(this.mistGeometry, this.mistMaterial, 'fountain-mist', 5);
    this.coneMesh = this.mesh(this.coneGeometry, this.coneMaterial, 'fountain-cones', 2);
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, name: string, order: number): THREE.Mesh {
    const mesh = withExportRole(new THREE.Mesh(geometry, material), 'stage');
    mesh.name = `stageforge-spectacle-${name}`;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = order;
    mesh.visible = false;
    this.group.add(mesh);
    return mesh;
  }

  prepare(doc: SpectacleDocument): void {
    if (this.disposed) return;
    this.docRevision++;
    const { fountains, jets } = expandFountainJets(doc.fountains, doc.waterLights);
    this.fountains = fountains;
    this.jets = jets;
    this.visibleJets = jets.filter((j) => !j.mist).map((j) => j.row);
    const byId = new Map(fountains.map((f) => [f.id, f]));
    // Underwater lights.
    this.lights = (doc.waterLights ?? []).slice(0, WATER_LIGHT_SLOTS).map((light) => {
      const yaw = clampRange(light.yawDeg, -180, 180, 0) * DEG;
      const pitch = clampRange(light.pitchDeg, -90, 90, 90) * DEG;
      const dir = rotateYaw(0, Math.sin(pitch), Math.cos(pitch), yaw);
      const half = clampRange(light.coneHalfAngleDeg, 1, 80, 20) * DEG;
      const base = rgbwToLinearRgb(light.rgbw ?? [0, 0, 0, 0], light.intensity ?? 0);
      const linkedJets: number[] = [];
      for (const f of doc.fountains ?? []) {
        if (!(f.waterLightIds ?? []).includes(light.id)) continue;
        const cf = byId.get(f.id);
        if (cf) for (let j = cf.firstJet; j < cf.firstJet + cf.jetCount; j++) linkedJets.push(j);
      }
      const p = light.positionM ?? [0, 0, 0];
      return {
        id: light.id, x: p[0] ?? 0, y: p[1] ?? 0, z: p[2] ?? 0, dir,
        cosInner: Math.cos(half * 0.7), cosOuter: Math.cos(half), tanHalf: Math.tan(half), base, linkedJets,
      };
    });
    // Programs → per-row tracks / patterns / light tracks.
    this.programs = new Map();
    for (const program of doc.programs ?? []) this.programs.set(program.id, this.compileProgram(program, byId));
    const bindings = doc.previewBindings ?? [];
    this.heightBindings = bindings.filter((b) => b.parameter === 'fountainHeight');
    this.rgbwBindings = bindings.filter((b) => b.parameter === 'waterLightRgbw');
    let planeY = Infinity;
    for (const j of jets) planeY = Math.min(planeY, j.y);
    (this.mistMaterial.uniforms.uSfEmitterPlaneY as THREE.IUniform<number>).value = Number.isFinite(planeY) ? planeY : 0;
    this.writeStaticInstances();
    this.ringKey = Number.NaN;
    this.lastGridEnd = Number.NaN;
    this.active = false;
  }

  private compileProgram(program: SpectacleProgram, byId: Map<string, CompiledFountain>): CompiledProgram {
    const tracks = new Map<number, SpectacleLevelKey[]>();
    for (const track of program.fountainTracks ?? []) {
      const f = byId.get(track.fountainId);
      if (f) for (let j = f.firstJet; j < f.firstJet + f.jetCount; j++) tracks.set(j, track.keys);
    }
    const patterns: CompiledPattern[] = [];
    for (const pattern of program.fountainPatterns ?? []) {
      const index = new Map<number, number>();
      for (const id of pattern.fountainIds) {
        const f = byId.get(id);
        if (f) for (let j = f.firstJet; j < f.firstJet + f.jetCount; j++) index.set(j, index.size);
      }
      patterns.push({ pattern, style: schemaPatternToStyle(pattern.pattern), bpm: periodMsToBpm(pattern.periodMs), index, count: index.size });
    }
    const lightTracks = new Map<string, SpectacleWaterLightKey[]>();
    for (const track of program.waterLightTracks ?? []) lightTracks.set(track.waterLightId, track.keys);
    return { durationMs: program.durationMs, tracks, patterns, lightTracks };
  }

  private writeStaticInstances(): void {
    const jetAttr = this.jetGeometry.getAttribute('iJet') as THREE.InstancedBufferAttribute;
    const params = this.jetGeometry.getAttribute('iJetParams') as THREE.InstancedBufferAttribute;
    const lights = this.jetGeometry.getAttribute('iJetLights') as THREE.InstancedBufferAttribute;
    this.visibleJets.forEach((row, i) => {
      const j = this.jets[row];
      jetAttr.setXYZW(i, j.x, j.y, j.z, j.row);
      params.setXYZW(i, 0, j.shooter ? 1 : 0, 1, j.maxH);
      lights.setXYZW(i, ...j.lights);
    });
    jetAttr.needsUpdate = params.needsUpdate = lights.needsUpdate = true;
    this.jetGeometry.instanceCount = this.visibleJets.length;

    // Droplets: deterministic birth slots hashed per (jet, birthIndex).
    const dJet = this.dropletGeometry.getAttribute('iDropJet') as THREE.InstancedBufferAttribute;
    const dParams = this.dropletGeometry.getAttribute('iDropParams') as THREE.InstancedBufferAttribute;
    const dLights = this.dropletGeometry.getAttribute('iDropLights') as THREE.InstancedBufferAttribute;
    const perJet = this.visibleJets.length
      ? Math.min(FOUNTAIN_POOL.maxDropletsPerJet, Math.floor(FOUNTAIN_POOL.maxDroplets / this.visibleJets.length))
      : 0;
    let d = 0;
    for (const row of this.visibleJets) {
      const j = this.jets[row];
      const period = jetFlightTimeSec(j.maxH) * 1.05;
      for (let k = 0; k < perJet; k++) {
        dJet.setXYZW(d, j.x, j.y, j.z, j.row);
        dParams.setXYZW(d, hash01(row, k), 0, j.shooter ? 1 : 0, period);
        dLights.setXYZW(d, ...j.lights);
        d++;
      }
    }
    dJet.needsUpdate = dParams.needsUpdate = dLights.needsUpdate = true;
    this.dropletGeometry.instanceCount = d;

    // Mist: mist-kind fountains first (32 puffs each), then 2 splash puffs at other jets' bases, capped at 256.
    const mist = this.mistGeometry.getAttribute('iMist') as THREE.InstancedBufferAttribute;
    const mParams = this.mistGeometry.getAttribute('iMistParams') as THREE.InstancedBufferAttribute;
    const mLights = this.mistGeometry.getAttribute('iMistLights') as THREE.InstancedBufferAttribute;
    let m = 0;
    const order = [...this.jets.filter((j) => j.mist), ...this.jets.filter((j) => !j.mist)];
    for (const j of order) {
      const puffs = j.mist ? FOUNTAIN_POOL.mistPerMistFountain : 2;
      for (let k = 0; k < puffs && m < FOUNTAIN_POOL.maxMist; k++) {
        const h1 = hash01(j.row + 101, k);
        const h2 = hash01(j.row + 211, k);
        const spread = j.mist ? j.maxH * 0.55 : 0.4;
        const cy = j.mist ? j.maxH * (0.15 + 0.5 * hash01(j.row + 307, k)) : 0.25;
        mist.setXYZW(m, j.x + (h1 - 0.5) * 2 * spread, j.y + cy, j.z + (h2 - 0.5) * 2 * spread, j.mist ? 0.6 + j.maxH * 0.25 : 0.5);
        mParams.setXYZW(m, hash01(j.row + 401, k), 3 + 3 * h1, 0.12 + 0.2 * h2, j.row);
        mLights.setXYZW(m, j.lights[0], j.lights[1], -1, -1);
        m++;
      }
    }
    mist.needsUpdate = mParams.needsUpdate = mLights.needsUpdate = true;
    this.mistGeometry.instanceCount = m;

    // Cones (one per underwater light).
    const cPos = this.coneGeometry.getAttribute('iConePos') as THREE.InstancedBufferAttribute;
    const cDir = this.coneGeometry.getAttribute('iConeDir') as THREE.InstancedBufferAttribute;
    this.lights.forEach((l, i) => {
      cPos.setXYZW(i, l.x, l.y, l.z, WATER_LIGHT_CONE_M);
      cDir.setXYZW(i, l.dir[0], l.dir[1], l.dir[2], l.tanHalf);
    });
    cPos.needsUpdate = cDir.needsUpdate = true;
    this.coneGeometry.instanceCount = this.lights.length;
    this.counts = { jets: this.visibleJets.length, droplets: d, mist: m, cones: this.lights.length };
  }

  // ---------- command evaluation ----------

  private patternAndTrackLevel(program: CompiledProgram, row: number, programMs: number, yawOut: { yaw: number }): number {
    if (programMs < 0 || programMs >= program.durationMs) return 0;
    let level = 0;
    const keys = program.tracks.get(row);
    if (keys) level = sampleLevelKeys(keys, programMs, 'smooth');
    for (const p of program.patterns) {
      const i = p.index.get(row);
      if (i === undefined) continue;
      const local = programMs - p.pattern.startMs;
      if (local < 0 || local >= p.pattern.durationMs) continue;
      const sec = local / 1000;
      level = Math.max(level, clamp01(p.pattern.level) * fountainPatternLevel(p.style, sec, i, p.count, p.bpm));
      yawOut.yaw += fountainSweepYaw(p.style, sec, i, p.count, p.bpm);
    }
    return level;
  }

  /** Commanded level (0..1) + yaw offset of valve row `row` at drive-axis time `axisMs`. */
  private command(
    row: number, showT: number, previewT: number, cursor: ScheduleCursor, preview: SpectaclePreviewState | null,
    rx: SpectacleDmxSlotReader | null, yawOut: { yaw: number },
  ): number {
    yawOut.yaw = 0;
    let level = 0;
    for (const p of cursor.at(showT)) {
      const program = this.programs.get(p.programId);
      if (program) level = Math.max(level, this.patternAndTrackLevel(program, row, p.programMs, yawOut));
    }
    if (preview) {
      if (preview.program) {
        const program = this.programs.get(preview.program.programId);
        if (program) level = Math.max(level, this.patternAndTrackLevel(program, row, previewT - preview.program.startClockMs, yawOut));
      }
      const jet = this.jets[row];
      const fountain = this.fountains[jet.fountain];
      for (const pulse of preview.pulses) {
        if (pulse.kind !== 'fountain' || (pulse.targetId !== null && pulse.targetId !== fountain.id)) continue;
        const sec = (previewT - pulse.startClockMs) / 1000;
        if (sec < 0 || sec >= FOUNTAIN_PREVIEW_DANCE_S) continue;
        const span = pulse.targetId === null ? this.jets.length : fountain.jetCount;
        const i = pulse.targetId === null ? row : jet.sub;
        const fade = Math.min(1, sec / 0.3, (FOUNTAIN_PREVIEW_DANCE_S - sec) / 0.6);
        level = Math.max(level, fade * fountainPatternLevel(pulse.style, sec, i, span, FOUNTAIN_PREVIEW_BPM));
        yawOut.yaw += fountainSweepYaw(pulse.style, sec, i, span, FOUNTAIN_PREVIEW_BPM);
      }
    }
    if (rx) {
      const fountainId = this.fountains[this.jets[row].fountain].id;
      for (const b of this.heightBindings) if (b.targetId === fountainId) level = Math.max(level, clamp01(rx(b.universe, b.slot)));
    }
    return clamp01(level);
  }

  /**
   * True once the show clock has held still for a few frames while live DMX is bound AND the preview clock keeps
   * advancing; offline stays deterministic and a frozen preview clock changes nothing.
   */
  private liveInputWhilePaused(frame: SpectacleFrame): boolean {
    if (frame.offline || !frame.readDmx || this.heightBindings.length === 0) {
      this.frozenShowFrames = 0;
      this.lastShowMs = Number.NaN;
      return false;
    }
    const clock = frame.flash?.clockMs ?? 0;
    if (frame.showMs === this.lastShowMs) {
      this.frozenShowFrames++;
      if (clock !== this.lastClockMs) this.clockAdvanced = true;
    } else {
      this.frozenShowFrames = 0;
      this.clockAdvanced = false;
    }
    this.lastShowMs = frame.showMs;
    this.lastClockMs = clock;
    return this.frozenShowFrames >= LIVE_PAUSE_FRAMES && this.clockAdvanced;
  }

  private previewActive(frame: SpectacleFrame): SpectaclePreviewState | null {
    const p = frame.offline ? null : frame.preview;
    return p && (p.program || p.pulses.some((x) => x.kind === 'fountain')) ? p : null;
  }

  /** Recompute the valve texture for the grid ending at/after the drive time (pure function of the drive axis). */
  private compileValves(frame: SpectacleFrame, nowAxis: number, preview: SpectaclePreviewState | null, previewAxis: boolean): number {
    const gridEnd = Math.ceil(nowAxis / VALVE_STEP_MS - 1e-9);
    const t0Index = gridEnd - (VALVE_TEX_WIDTH - 1);
    const rx = frame.readDmx ?? null;
    const schedule = frame.schedule ?? null;
    const key = previewKeyHash(this.docRevision, preview);
    const hasRx = rx !== null;
    // Preview drives the axis by the preview clock: the show-time offset baked into ring slots is part of the key.
    // (Live DMX with the show stopped also rides the preview clock but keeps its history: no offset in the key.)
    const offset = preview ? Math.round((frame.showMs - nowAxis) / VALVE_STEP_MS) : 0;
    const scheduleKey = schedule ? schedule.timeline : null;
    const cuesRef = schedule?.cues ?? null;
    const programsRef = schedule?.programs ?? null;
    if (
      key !== this.ringKey || previewAxis !== this.ringPreviewAxis || hasRx !== this.ringRx || offset !== this.ringOffset || scheduleKey !== this.lastScheduleRef ||
      this.lastCues !== cuesRef || this.lastProgramsRef !== programsRef
    ) {
      this.ringKey = key;
      this.ringRx = hasRx;
      this.ringPreviewAxis = previewAxis;
      this.ringOffset = offset;
      this.lastScheduleRef = scheduleKey;
      this.lastCues = cuesRef;
      this.lastProgramsRef = programsRef;
      this.ringFrom = 0;
      this.ringTo = -1;
      this.lastGridEnd = Number.NaN;
    }
    // RX history is live state: a grid already compiled keeps its RX samples; anything else is a pure recompute.
    if (gridEnd === this.lastGridEnd) return t0Index;
    this.lastGridEnd = gridEnd;
    let maxLag = 0;
    for (const j of this.jets) maxLag = Math.max(maxLag, j.lagMs);
    const warm = valveWarmupSamples(maxLag);
    const from = t0Index - warm;
    if (from < this.ringFrom || from > this.ringTo + 1 || gridEnd - this.ringFrom >= RING) {
      this.ringFrom = from;
      this.ringTo = from - 1;
    }
    const cursor = new ScheduleCursor(schedule);
    const yaw = { yaw: 0 };
    const offsetShow = frame.showMs - nowAxis;
    const offsetPreview = (frame.flash?.clockMs ?? 0) - nowAxis;
    const anyCommand = this.programs.size > 0 || preview !== null || (rx !== null && this.heightBindings.length > 0);
    for (let g = Math.max(this.ringTo + 1, from); g <= gridEnd; g++) {
      const axis = g * VALVE_STEP_MS;
      const slot = ((g % RING) + RING) % RING;
      for (let row = 0; row < this.jets.length; row++) {
        const c = anyCommand ? this.command(row, axis + offsetShow, axis + offsetPreview, cursor, preview, rx, yaw) : 0;
        this.ring[row * RING + slot] = c;
        this.ringYaw[row * RING + slot] = anyCommand ? yaw.yaw : 0;
      }
    }
    this.ringTo = gridEnd;
    this.ringFrom = Math.max(this.ringFrom, gridEnd - RING + 1);

    const span = warm + VALVE_TEX_WIDTH;
    const cmd = this.cmdScratch.length >= span ? this.cmdScratch : (this.cmdScratch = new Float64Array(span));
    const lagged = this.lagScratch.length >= span ? this.lagScratch : (this.lagScratch = new Float64Array(span));
    const data = this.valveData;
    this.active = false;
    for (let row = 0; row < this.jets.length; row++) {
      const jet = this.jets[row];
      const rowWarm = valveWarmupSamples(jet.lagMs);
      const start = t0Index - rowWarm;
      const n = rowWarm + VALVE_TEX_WIDTH;
      let anyLevel = false;
      for (let k = 0; k < n; k++) {
        const slot = (((start + k) % RING) + RING) % RING;
        cmd[k] = this.ring[row * RING + slot];
        if (cmd[k] > 0) anyLevel = true;
      }
      const base = row * VALVE_TEX_WIDTH * 4;
      if (!anyLevel) {
        data.fill(0, base, base + VALVE_TEX_WIDTH * 4);
        this.rowLive[row] = 0;
        this.tMap[row] = 0;
        continue;
      }
      applyValveLag(cmd, VALVE_STEP_MS, jet.lagMs, lagged, n);
      let hMax = 0;
      for (let c = 0; c < VALVE_TEX_WIDTH; c++) {
        const y = Math.max(0, lagged[rowWarm + c]);
        const slot = (((t0Index + c) % RING) + RING) % RING;
        const i = base + c * 4;
        data[i] = y * jet.maxH;
        data[i + 1] = y;
        data[i + 2] = jet.yaw + this.ringYaw[row * RING + slot];
        data[i + 3] = jet.pitch;
        hMax = Math.max(hMax, y * jet.maxH);
      }
      this.rowLive[row] = hMax > 0.02 ? 1 : 0;
      this.tMap[row] = Math.min(jetFlightTimeSec(hMax), (VALVE_TEX_WIDTH - 2) * VALVE_STEP_MS / 1000);
      if (this.rowLive[row]) this.active = true;
    }
    this.valveTexture.needsUpdate = true;
    return t0Index;
  }

  private lastScheduleRef: unknown = null;
  private ringPreviewAxis = false;
  private lastShowMs = Number.NaN;
  private frozenShowFrames = 0;
  private lastClockMs = 0;
  private clockAdvanced = false;
  private lastCues: unknown = null;
  private lastProgramsRef: unknown = null;
  private cmdScratch = new Float64Array(0);
  private lagScratch = new Float64Array(0);

  private updateLights(frame: SpectacleFrame, preview: SpectaclePreviewState | null): number {
    const u = this.shared.lights;
    const programs = frame.programs ?? [];
    const clock = frame.flash?.clockMs ?? 0;
    const rx = frame.readDmx ?? null;
    const cColor = this.coneGeometry.getAttribute('iConeColor') as THREE.InstancedBufferAttribute;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < WATER_LIGHT_SLOTS; i++) {
      const light = this.lights[i];
      const rgb = this.scratchRgb;
      rgb[0] = rgb[1] = rgb[2] = 0;
      if (light) {
        let found = false;
        let latest = -Infinity;
        for (const p of programs) {
          const keys = this.programs.get(p.programId)?.lightTracks.get(light.id);
          if (keys && p.startedAtMs >= latest && sampleLightKeys(keys, p.programMs, this.scratchRgbw)) {
            latest = p.startedAtMs;
            found = true;
          }
        }
        if (preview?.program) {
          const program = this.programs.get(preview.program.programId);
          const ms = clock - preview.program.startClockMs;
          const keys = program?.lightTracks.get(light.id);
          if (program && keys && ms >= 0 && ms < program.durationMs && sampleLightKeys(keys, ms, this.scratchRgbw)) found = true;
        }
        if (rx) {
          for (const bnd of this.rgbwBindings) {
            if (bnd.targetId !== light.id) continue;
            for (let c = 0; c < 4; c++) this.scratchRgbw[c] = clamp01(rx(bnd.universe, Math.min(512, bnd.slot + c)));
            this.scratchRgbw[4] = 1;
            found = true;
          }
        }
        if (found) {
          rgbwToLinearRgb(this.scratchRgbw, this.scratchRgbw[4], rgb);
        } else if (light.linkedJets.length) {
          // No track: a linked light glows with its fountain's water (base colour × live flow).
          let flow = 0;
          for (const row of light.linkedJets) if (this.rowLive[row]) flow = Math.max(flow, this.valveData[row * VALVE_TEX_WIDTH * 4 + (VALVE_TEX_WIDTH - 1) * 4 + 1]);
          rgb[0] = light.base[0] * flow;
          rgb[1] = light.base[1] * flow;
          rgb[2] = light.base[2] * flow;
        }
        u.uWaterLightPos.value[i].set(light.x, light.y, light.z);
        u.uWaterLightDir.value[i].set(light.dir[0], light.dir[1], light.dir[2]);
        u.uWaterLightCone.value[i].set(light.cosInner, light.cosOuter, 6, 1);
      } else {
        u.uWaterLightCone.value[i].set(1, 1, 1, 0);
      }
      u.uWaterLightColor.value[i].set(rgb[0] * 2.4, rgb[1] * 2.4, rgb[2] * 2.4);
      this.lightRgb[i * 3] = rgb[0];
      this.lightRgb[i * 3 + 1] = rgb[1];
      this.lightRgb[i * 3 + 2] = rgb[2];
      if (light) cColor.setXYZW(i, rgb[0], rgb[1], rgb[2], Math.max(rgb[0], rgb[1], rgb[2]));
      r += rgb[0] * WATER_LIGHT_ROOM;
      g += rgb[1] * WATER_LIGHT_ROOM;
      b += rgb[2] * WATER_LIGHT_ROOM;
    }
    cColor.needsUpdate = true;
    this.lightRoom[0] = r;
    this.lightRoom[1] = g;
    this.lightRoom[2] = b;
    return Math.max(r, g, b);
  }

  private readonly lightRoom = [0, 0, 0];

  evaluate(frame: SpectacleFrame, out: SpectacleFlashRequest): void {
    this.master = frame.master;
    this.xr = frame.xr;
    this.xrLevel = frame.xrLevel;
    this.schedule = frame.schedule ?? null;
    if (this.jets.length === 0 && this.lights.length === 0) {
      this.hideAll();
      return;
    }
    const preview = this.previewActive(frame);
    // Live DMX input while the show clock is stopped has no show time to ride on: use the progressing preview clock.
    const livePaused = this.liveInputWhilePaused(frame);
    const previewAxis = preview !== null || livePaused;
    const nowAxis = previewAxis ? frame.flash?.clockMs ?? 0 : frame.showMs;
    const t0Index = this.compileValves(frame, nowAxis, preview, previewAxis);
    this.shared.valveGrid.value.set(t0Index * VALVE_STEP_MS, VALVE_STEP_MS, nowAxis, 0);
    const params = this.jetGeometry.getAttribute('iJetParams') as THREE.InstancedBufferAttribute;
    this.visibleJets.forEach((row, i) => params.setX(i, this.tMap[row]));
    params.needsUpdate = true;
    const lit = this.updateLights(frame, preview);
    if (this.xr) this.fillXrPool();
    const water = this.active;
    this.jetMesh.visible = water && !this.xr && this.counts.jets > 0;
    this.dropletMesh.visible = water && !this.xr && this.counts.droplets > 0;
    this.mistMesh.visible = water && !this.xr && this.counts.mist > 0;
    this.coneMesh.visible = lit > 1e-5 && !this.xr && this.counts.cones > 0;
    this.xrJetMesh.visible = water && this.xr && this.xrLevel !== 'suppressed';
    out.r = this.lightRoom[0] * this.master;
    out.g = this.lightRoom[1] * this.master;
    out.b = this.lightRoom[2] * this.master;
  }

  private fillXrPool(): void {
    const picks = selectXrDroneIndices(this.visibleJets.length, fountainXrJetCap(this.xrLevel));
    for (const name of ['iJet', 'iJetParams', 'iJetLights']) {
      const from = (this.jetGeometry.getAttribute(name) as THREE.InstancedBufferAttribute).array as Float32Array;
      const dst = this.xrJetGeometry.getAttribute(name) as THREE.InstancedBufferAttribute;
      const to = dst.array as Float32Array;
      for (let k = 0; k < picks.length; k++) to.set(from.subarray(picks[k] * 4, picks[k] * 4 + 4), k * 4);
      dst.needsUpdate = true;
    }
    this.xrJetGeometry.instanceCount = picks.length;
  }

  sampleRaw(showMs: number, out: SpectacleFlashRequest): void {
    const s = this.schedule;
    const programs = s ? resolveActivePrograms(showMs, s.timeline, s.cues, s.programs) : [];
    out.r = out.g = out.b = 0;
    for (const light of this.lights) {
      let latest = -Infinity;
      let found = false;
      for (const p of programs) {
        const keys = this.programs.get(p.programId)?.lightTracks.get(light.id);
        if (keys && p.startedAtMs >= latest && sampleLightKeys(keys, p.programMs, this.scratchRgbw)) {
          latest = p.startedAtMs;
          found = true;
        }
      }
      if (!found) continue;
      rgbwToLinearRgb(this.scratchRgbw, this.scratchRgbw[4], this.scratchRgb);
      out.r += this.scratchRgb[0] * WATER_LIGHT_ROOM;
      out.g += this.scratchRgb[1] * WATER_LIGHT_ROOM;
      out.b += this.scratchRgb[2] * WATER_LIGHT_ROOM;
    }
  }

  applyGain(gain: number): void {
    this.shared.roomGain.value = Math.max(0, Math.min(1, this.master * (Number.isFinite(gain) ? gain : 0)));
  }

  zeroEmission(): void {
    this.shared.roomGain.value = 0;
    this.hideAll();
  }

  private hideAll(): void {
    this.jetMesh.visible = false;
    this.xrJetMesh.visible = false;
    this.dropletMesh.visible = false;
    this.mistMesh.visible = false;
    this.coneMesh.visible = false;
  }

  setSchedule(schedule: SpectacleScheduleView | null): void {
    this.schedule = schedule;
  }

  setXrLevel(level: SpectacleXrLevel): void {
    this.xrLevel = level;
  }

  getCost(level: SpectacleXrLevel): SpectacleCost {
    return fountainPoolCost(this.xr ? level : 'desktop', this.counts);
  }

  /** Diagnostics for tests / Studio. */
  getInfo(): { jets: number; droplets: number; mist: number; cones: number; active: boolean } {
    return { ...this.counts, active: this.active };
  }

  /** Lagged jet height (m) of valve row `row` at texture column `col` (tests). */
  readValve(row: number, col: number): { heightM: number; flow: number; yawRad: number; pitchRad: number } {
    const i = (row * VALVE_TEX_WIDTH + col) * 4;
    return { heightM: this.valveData[i], flow: this.valveData[i + 1], yawRad: this.valveData[i + 2], pitchRad: this.valveData[i + 3] };
  }

  reset(): void {
    this.ringKey = Number.NaN;
    this.lastGridEnd = Number.NaN;
    this.ringFrom = 0;
    this.ringTo = -1;
  }

  /** F2 (`M2`): drop RX-derived valve history so a re-enabled RX preview starts from fresh samples. */
  clearRx(): void {
    this.ringKey = Number.NaN;
    this.lastGridEnd = Number.NaN;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    for (const g of [this.jetGeometry, this.xrJetGeometry, this.dropletGeometry, this.mistGeometry, this.coneGeometry]) g.dispose();
    for (const m of [this.jetMaterial, this.dropletMaterial, this.mistMaterial, this.coneMaterial]) m.dispose();
    this.valveTexture.dispose();
    releaseSharedNoiseAtlas();
  }
}

export function createFountainSystem(): FountainSystem {
  return new FountainSystem();
}

export default createFountainSystem;

/** Seconds of history the valve texture holds (`511 × 12 ms`). */
export const FOUNTAIN_VALVE_WINDOW_S = ((VALVE_TEX_WIDTH - 1) * VALVE_STEP_MS) / 1000;
