import * as THREE from 'three';
import { withExportRole } from '../../engine/exportRole';
import type { SpectacleDocument, SpectacleFlame, SpectacleLevelKey, SpectaclePreviewBinding } from '../../types/spectacleTypes';
import { acquireSharedNoiseAtlas, ensureEmitterDepthFxRegistered, releaseSharedNoiseAtlas } from '../core/emitterDepthHook';
import { resolveActivePrograms } from '../core/programScheduler';
import { clampRange, DEG, hashString, kelvinToLinearRgb, rotateYaw } from '../core/spectacleMath';
import type {
  SpectacleCost,
  SpectacleFlashRequest,
  SpectacleFrame,
  SpectacleScheduleView,
  SpectacleSubsystem,
  SpectacleXrLevel,
} from '../core/spectacleTypes';
import { selectXrDroneIndices } from '../core/xrAdmission';
import { createFlameRxState, isValidFlameFireBinding, stepFlameRxInterlock, type FlameRxState, type FlameRxStep } from './flameRxPreview';
import {
  createFlameDecalGeometry,
  createFlameDecalMaterial,
  createFlamePlumeGeometry,
  createFlamePlumeMaterial,
  FLAME_DECAL_RADIUS_PER_HEIGHT,
  FLAME_PALETTES,
  FLAME_RELEASE_S,
  FLAME_SLICES_DESKTOP,
  FLAME_SLICES_XR,
  flameBurstEnvelope,
  flameFlicker,
} from './flameShader';

/**
 * Wave F2 stage-flame subsystem (lazy chunk, channel `'flames'`). VIRTUAL PREVIEW ONLY — never an ignition system.
 *
 * Pools (plan §5.8 / §5.6):
 *  - desktop: 2 draws — 1 instanced plume draw (`<= 64` nozzles × 12 slices = 1,536 tris) + 1 instanced floor-decal
 *    draw (`<= 64` quads = 128 tris) = 1,664 tris max;
 *  - XR-lite: 1 draw — `<= 16` nozzles × 4 slices = 128 tris at L0–L2 (`<= 8` nozzles = 64 tris at L3–L4), no decals.
 * Every value is a closed-form function of `frame.showMs` + active programs (+ optional Studio preview triggers on the
 * preview clock, + optional RX-only DMX preview), so linear playback and direct seeks produce identical buffers.
 * 0 `THREE.Light`s (`FL12`): room light goes through the governor request and the crowd warm-spill lobes.
 */
export const FLAMES_SENTINEL = 'stageforge.spectacle.flames.v1';

export const FLAME_POOL = Object.freeze({
  desktopMaxNozzles: 64,
  desktopSlices: FLAME_SLICES_DESKTOP,
  xrMaxNozzlesL0: 16,
  xrMaxNozzlesL3: 8,
  xrSlices: FLAME_SLICES_XR,
});

/** Studio test burst (s) and the default palette temperature (K). */
export const FLAME_PREVIEW_BURST_S = 0.6;
export const FLAME_DEFAULT_KELVIN = 1800;
/** Per-nozzle raw linear room request at full height (before the 0.35 room weight). */
export const FLAME_ROOM_PER_NOZZLE = 0.08;
/** Per-nozzle crowd warm-spill strength at full height (governed). */
export const FLAME_SPILL_PER_NOZZLE = 0.05;

export function flameXrNozzleCap(level: SpectacleXrLevel): number {
  if (level === 'suppressed') return 0;
  return level <= 2 ? FLAME_POOL.xrMaxNozzlesL0 : FLAME_POOL.xrMaxNozzlesL3;
}

/** Exact pool arithmetic for `nozzles` expanded nozzles (`'desktop'` or an XR-lite level). */
export function flamePoolCost(mode: 'desktop' | SpectacleXrLevel, nozzles: number = FLAME_POOL.desktopMaxNozzles): SpectacleCost {
  const total = Math.max(0, Math.floor(nozzles));
  if (mode === 'desktop') {
    const n = Math.min(total, FLAME_POOL.desktopMaxNozzles);
    return { drawCalls: n > 0 ? 2 : 0, triangles: n * FLAME_POOL.desktopSlices * 2 + n * 2 };
  }
  const n = Math.min(total, flameXrNozzleCap(mode));
  return { drawCalls: n > 0 ? 1 : 0, triangles: n * FLAME_POOL.xrSlices * 2 };
}

interface FlameNozzle {
  flame: number;
  x: number;
  y: number;
  z: number;
  ax: number;
  ay: number;
  az: number;
  radius: number;
  seed: number;
}

interface CompiledFlame {
  id: string;
  maxHeightM: number;
  kelvin: number;
  palette: number;
  rgb: [number, number, number];
  first: number;
  count: number;
}

/** One burst: a run of consecutive `level > 0` keys under step interpolation. */
export interface FlameRun {
  startMs: number;
  /** Key time the level dropped to 0 (`Infinity` = holds until the program ends). */
  endMs: number;
  keys: SpectacleLevelKey[];
}

/** Compile ordered flame-track keys into bursts (pure). */
export function compileFlameRuns(keys: readonly SpectacleLevelKey[] | undefined): FlameRun[] {
  const runs: FlameRun[] = [];
  let current: FlameRun | null = null;
  for (const key of keys ?? []) {
    const on = key.level > 0.001;
    if (on && !current) {
      current = { startMs: key.atMs, endMs: Infinity, keys: [key] };
      runs.push(current);
    } else if (on && current) {
      current.keys.push(key);
    } else if (!on && current) {
      current.endMs = key.atMs;
      current = null;
    }
  }
  return runs;
}

/** Closed-form burst envelope × step level of compiled runs at program time `ms` (0..1). */
export function flameRunsLevel(runs: readonly FlameRun[] | undefined, ms: number): number {
  if (!runs || runs.length === 0 || !Number.isFinite(ms)) return 0;
  let run: FlameRun | undefined;
  for (let i = runs.length - 1; i >= 0; i--) {
    if (runs[i].startMs <= ms) {
      run = runs[i];
      break;
    }
  }
  if (!run) return 0;
  const tau = (ms - run.startMs) / 1000;
  const dur = (run.endMs - run.startMs) / 1000;
  const env = flameBurstEnvelope(tau, dur);
  if (env <= 0) return 0;
  let level = run.keys[0].level;
  for (const key of run.keys) {
    if (key.atMs <= ms) level = key.level;
    else break;
  }
  return Math.min(1, Math.max(0, level)) * env;
}

function paletteIndex(palette: string | undefined): number {
  const i = FLAME_PALETTES.indexOf((palette ?? 'natural') as (typeof FLAME_PALETTES)[number]);
  return i < 0 ? 0 : i;
}

/** Expand `doc.flames` into nozzles (projector = 1; bar = `nozzleCount` spaced along `lengthM`), capped at 64. */
export function expandFlameNozzles(flames: readonly SpectacleFlame[] | undefined, cap: number = FLAME_POOL.desktopMaxNozzles): {
  flames: CompiledFlame[];
  nozzles: FlameNozzle[];
} {
  const out: CompiledFlame[] = [];
  const nozzles: FlameNozzle[] = [];
  const axis: [number, number, number] = [0, 0, 0];
  const along: [number, number, number] = [0, 0, 0];
  for (const flame of flames ?? []) {
    const bar = flame.kind === 'bar';
    const want = bar ? Math.round(clampRange(flame.nozzleCount, 1, 12, 6)) : 1;
    const count = Math.max(0, Math.min(want, cap - nozzles.length));
    const kelvin = clampRange(flame.kelvin ?? FLAME_DEFAULT_KELVIN, 1200, 2400, FLAME_DEFAULT_KELVIN);
    const compiled: CompiledFlame = {
      id: flame.id,
      maxHeightM: clampRange(flame.maxHeightM, 0.5, 12, bar ? 4 : 6),
      kelvin,
      palette: paletteIndex(flame.palette),
      rgb: kelvinToLinearRgb(kelvin),
      first: nozzles.length,
      count,
    };
    out.push(compiled);
    const yaw = clampRange(flame.yawDeg, -180, 180, 0) * DEG;
    const pitch = clampRange(flame.pitchDeg, -30, 30, 0) * DEG;
    rotateYaw(0, Math.cos(pitch), Math.sin(pitch), yaw, axis);
    rotateYaw(1, 0, 0, yaw, along);
    const length = clampRange(flame.lengthM, 0.3, 6, bar ? 2 : 0.6);
    const radius = clampRange(flame.radiusM, 0.02, 2, bar ? 0.1 : 0.15);
    const p = flame.positionM ?? [0, 0, 0];
    const seedBase = hashString(flame.id);
    for (let i = 0; i < count; i++) {
      const off = bar && count > 1 ? (i / (count - 1) - 0.5) * length : 0;
      nozzles.push({
        flame: out.length - 1,
        x: (p[0] ?? 0) + along[0] * off,
        y: p[1] ?? 0,
        z: (p[2] ?? 0) + along[2] * off,
        ax: axis[0],
        ay: axis[1],
        az: axis[2],
        radius,
        seed: ((seedBase + i * 7919) % 1000) / 1000 * 17.0,
      });
    }
    if (nozzles.length >= cap) break;
  }
  return { flames: out, nozzles };
}

export class FlameSystem implements SpectacleSubsystem {
  readonly id = 'flames';
  readonly channel = 'flames' as const;
  readonly group = new THREE.Group();
  readonly plumeMaterial: THREE.ShaderMaterial;
  readonly decalMaterial: THREE.ShaderMaterial;
  readonly plumeMesh: THREE.Mesh;
  readonly xrMesh: THREE.Mesh;
  readonly decalMesh: THREE.Mesh;
  private readonly plumeGeometry: THREE.InstancedBufferGeometry;
  private readonly xrGeometry: THREE.InstancedBufferGeometry;
  private readonly decalGeometry: THREE.InstancedBufferGeometry;
  private flames: CompiledFlame[] = [];
  private nozzles: FlameNozzle[] = [];
  private runs = new Map<string, Map<string, FlameRun[]>>();
  private durations = new Map<string, number>();
  private bindings: SpectaclePreviewBinding[] = [];
  private readonly rx = new Map<string, FlameRxState>();
  private readonly rxStep: FlameRxStep = { fired: false, active: false, tauSec: -1, durSec: 0.25 };
  private readonly level = new Float32Array(64);
  private schedule: SpectacleScheduleView | null = null;
  private master = 1;
  private xr = false;
  private xrLevel: SpectacleXrLevel = 0;
  private active = false;
  private animPreviewing = false;
  private animOffset = 0;
  private lastAnimSec = 0;
  private readonly spillRaw = new Float64Array(12);
  private readonly spill: number[] = new Array(12).fill(0);
  private spillLive = false;
  private disposed = false;

  constructor() {
    ensureEmitterDepthFxRegistered();
    this.group.name = 'stageforge-spectacle-flames';
    this.plumeMaterial = createFlamePlumeMaterial(acquireSharedNoiseAtlas());
    this.decalMaterial = createFlameDecalMaterial();
    this.plumeGeometry = createFlamePlumeGeometry(FLAME_POOL.desktopSlices, FLAME_POOL.desktopMaxNozzles);
    this.xrGeometry = createFlamePlumeGeometry(FLAME_POOL.xrSlices, FLAME_POOL.xrMaxNozzlesL0);
    this.decalGeometry = createFlameDecalGeometry(FLAME_POOL.desktopMaxNozzles);
    this.plumeMesh = this.mesh(this.plumeGeometry, this.plumeMaterial, 'flame-plumes', 3);
    // The XR-lite pool shares the plume material: same program, so XR entry compiles nothing new (`FL12`).
    this.xrMesh = this.mesh(this.xrGeometry, this.plumeMaterial, 'flame-plumes-xr', 3);
    this.decalMesh = this.mesh(this.decalGeometry, this.decalMaterial, 'flame-decals', 2);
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
    const { flames, nozzles } = expandFlameNozzles(doc.flames);
    this.flames = flames;
    this.nozzles = nozzles;
    this.runs = new Map();
    this.durations = new Map();
    for (const program of doc.programs ?? []) {
      this.durations.set(program.id, program.durationMs);
      const byFlame = new Map<string, FlameRun[]>();
      for (const track of program.flameTracks ?? []) byFlame.set(track.flameId, compileFlameRuns(track.keys));
      if (byFlame.size) this.runs.set(program.id, byFlame);
    }
    this.bindings = (doc.previewBindings ?? []).filter(isValidFlameFireBinding);
    for (const id of [...this.rx.keys()]) if (!this.bindings.some((b) => b.id === id)) this.rx.delete(id);
    let planeY = Infinity;
    for (const n of nozzles) planeY = Math.min(planeY, n.y);
    (this.plumeMaterial.uniforms.uSfEmitterPlaneY as THREE.IUniform<number>).value = Number.isFinite(planeY) ? planeY : 0;
    // Static per-nozzle attributes (positions / axes / seeds) never change per frame.
    const base = this.plumeGeometry.getAttribute('iBase') as THREE.InstancedBufferAttribute;
    const axis = this.plumeGeometry.getAttribute('iAxis') as THREE.InstancedBufferAttribute;
    (base.array as Float32Array).fill(0);
    (axis.array as Float32Array).fill(0);
    nozzles.forEach((n, i) => {
      base.setXYZW(i, n.x, n.y, n.z, n.seed);
      axis.setXYZW(i, n.ax, n.ay, n.az, n.radius);
    });
    base.needsUpdate = true;
    axis.needsUpdate = true;
    this.plumeGeometry.instanceCount = nozzles.length;
    this.decalGeometry.instanceCount = nozzles.length;
    this.level.fill(0);
    this.active = false;
  }

  /** Raw 0..1 level of every flame at show time `showMs` from programs only (pure; offline prewarm / tests). */
  private programLevel(flameId: string, programs: readonly { programId: string; programMs: number }[]): number {
    let level = 0;
    for (const p of programs) {
      const runs = this.runs.get(p.programId)?.get(flameId);
      if (runs) level = Math.max(level, flameRunsLevel(runs, p.programMs));
    }
    return level;
  }

  private computeLevels(frame: SpectacleFrame): void {
    const clock = frame.flash?.clockMs ?? 0;
    const programs = frame.programs ?? [];
    const preview = frame.offline ? null : frame.preview;
    const previewProgram = preview?.program;
    const previewMs = previewProgram ? clock - previewProgram.startClockMs : -1;
    const previewDuration = previewProgram ? this.durations.get(previewProgram.programId) ?? 0 : 0;
    const reader = frame.readDmx ?? null;
    // `M2`: RX off / offline / no reader → interlock state is dropped, so re-enabling needs a fresh observed edge.
    if (!reader && this.rx.size) this.rx.clear();
    for (let f = 0; f < this.flames.length; f++) {
      const flame = this.flames[f];
      let level = this.programLevel(flame.id, programs);
      if (previewProgram && previewMs >= 0 && previewMs < previewDuration) {
        const runs = this.runs.get(previewProgram.programId)?.get(flame.id);
        if (runs) level = Math.max(level, flameRunsLevel(runs, previewMs));
      }
      for (const pulse of preview?.pulses ?? []) {
        if (pulse.kind !== 'flame' || (pulse.targetId !== null && pulse.targetId !== flame.id)) continue;
        level = Math.max(level, flameBurstEnvelope((clock - pulse.startClockMs) / 1000, FLAME_PREVIEW_BURST_S));
      }
      if (reader) {
        for (const binding of this.bindings) {
          if (binding.targetId !== flame.id) continue;
          let state = this.rx.get(binding.id);
          if (!state) this.rx.set(binding.id, (state = createFlameRxState()));
          const step = stepFlameRxInterlock(state, binding, reader, clock, FLAME_RELEASE_S, this.rxStep);
          if (step.active) level = Math.max(level, flameBurstEnvelope(step.tauSec, step.durSec));
        }
      }
      for (let i = flame.first; i < flame.first + flame.count; i++) this.level[i] = level;
    }
  }

  evaluate(frame: SpectacleFrame, out: SpectacleFlashRequest): void {
    this.master = frame.master;
    this.xr = frame.xr;
    this.xrLevel = frame.xrLevel;
    this.schedule = frame.schedule ?? null;
    if (this.nozzles.length === 0) {
      this.active = false;
      this.hideAll();
      return;
    }
    this.computeLevels(frame);
    const sec = frame.showMs / 1000;
    const previewing = Boolean(!frame.offline && frame.preview && (frame.preview.program || frame.preview.pulses.length));
    const rawAnim = previewing ? sec + (frame.flash?.clockMs ?? 0) / 1000 : sec;
    // `L3`: keep the live noise / flicker phase continuous when a Studio preview starts or stops (offline stays pure).
    if (previewing !== this.animPreviewing) {
      this.animPreviewing = previewing;
      this.animOffset = frame.offline ? 0 : this.lastAnimSec - rawAnim;
    }
    const animSec = frame.offline ? sec : rawAnim + this.animOffset;
    this.lastAnimSec = animSec;
    const flicker = flameFlicker(animSec);
    (this.plumeMaterial.uniforms.uAnimSec as THREE.IUniform<number>).value = animSec;
    (this.plumeMaterial.uniforms.uFlicker as THREE.IUniform<number>).value = flicker;
    (this.decalMaterial.uniforms.uFlicker as THREE.IUniform<number>).value = flicker;

    const state = this.plumeGeometry.getAttribute('iState') as THREE.InstancedBufferAttribute;
    const decal = this.decalGeometry.getAttribute('iDecal') as THREE.InstancedBufferAttribute;
    const decalColor = this.decalGeometry.getAttribute('iDecalColor') as THREE.InstancedBufferAttribute;
    const raw = this.spillRaw;
    raw.fill(0);
    let wl = 0;
    let wr = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let any = false;
    for (let i = 0; i < this.nozzles.length; i++) {
      const n = this.nozzles[i];
      const flame = this.flames[n.flame];
      const level = this.level[i];
      const height = flame.maxHeightM * level;
      state.setXYZW(i, height, level, flame.kelvin, flame.palette);
      decal.setXYZW(i, n.x, n.y, n.z, FLAME_DECAL_RADIUS_PER_HEIGHT * height);
      decalColor.setXYZW(i, flame.rgb[0], flame.rgb[1], flame.rgb[2], level);
      if (level <= 0.001) continue;
      any = true;
      // Room light / spill follow the steady burst envelope (the <= 2.5 Hz flicker is visual only, never a governed edge).
      const e = level;
      r += flame.rgb[0] * e * FLAME_ROOM_PER_NOZZLE;
      g += flame.rgb[1] * e * FLAME_ROOM_PER_NOZZLE;
      b += flame.rgb[2] * e * FLAME_ROOM_PER_NOZZLE;
      const o = n.x < 0 ? 0 : 6;
      const s = e * FLAME_SPILL_PER_NOZZLE;
      raw[o] += n.x * s;
      raw[o + 1] += (n.y + height * 0.5) * s;
      raw[o + 2] += n.z * s;
      raw[o + 3] += flame.rgb[0] * s;
      raw[o + 4] += flame.rgb[1] * s;
      raw[o + 5] += flame.rgb[2] * s;
      if (o === 0) wl += s;
      else wr += s;
    }
    // Position lobes: weighted centroids (the colour sums stay additive).
    for (const [o, w] of [[0, wl], [6, wr]] as const) {
      if (w > 1e-9) {
        raw[o] /= w;
        raw[o + 1] /= w;
        raw[o + 2] /= w;
      }
    }
    state.needsUpdate = true;
    decal.needsUpdate = true;
    decalColor.needsUpdate = true;
    this.active = any;
    if (this.xr) this.fillXrPool();
    this.plumeMesh.visible = any && !this.xr;
    this.decalMesh.visible = any && !this.xr;
    this.xrMesh.visible = any && this.xr && this.xrLevel !== 'suppressed';
    out.r = r * this.master;
    out.g = g * this.master;
    out.b = b * this.master;
  }

  private fillXrPool(): void {
    const picks = selectXrDroneIndices(this.nozzles.length, flameXrNozzleCap(this.xrLevel));
    const src = ['iBase', 'iAxis', 'iState'].map((n) => this.plumeGeometry.getAttribute(n) as THREE.InstancedBufferAttribute);
    const dst = ['iBase', 'iAxis', 'iState'].map((n) => this.xrGeometry.getAttribute(n) as THREE.InstancedBufferAttribute);
    for (let a = 0; a < 3; a++) {
      const from = src[a].array as Float32Array;
      const to = dst[a].array as Float32Array;
      for (let k = 0; k < picks.length; k++) to.set(from.subarray(picks[k] * 4, picks[k] * 4 + 4), k * 4);
      dst[a].needsUpdate = true;
    }
    this.xrGeometry.instanceCount = picks.length;
  }

  sampleRaw(showMs: number, out: SpectacleFlashRequest): void {
    const s = this.schedule;
    const programs = s ? resolveActivePrograms(showMs, s.timeline, s.cues, s.programs) : [];
    out.r = out.g = out.b = 0;
    for (const flame of this.flames) {
      const level = this.programLevel(flame.id, programs) * flame.count * FLAME_ROOM_PER_NOZZLE;
      out.r += flame.rgb[0] * level;
      out.g += flame.rgb[1] * level;
      out.b += flame.rgb[2] * level;
    }
  }

  applyGain(gain: number): void {
    const k = Math.max(0, Math.min(1, this.master * (Number.isFinite(gain) ? gain : 0)));
    (this.plumeMaterial.uniforms.uRoomGain as THREE.IUniform<number>).value = k;
    (this.decalMaterial.uniforms.uRoomGain as THREE.IUniform<number>).value = k;
    let live = false;
    for (let o = 0; o < 12; o += 6) {
      this.spill[o] = this.spillRaw[o];
      this.spill[o + 1] = this.spillRaw[o + 1];
      this.spill[o + 2] = this.spillRaw[o + 2];
      for (let c = 3; c < 6; c++) {
        this.spill[o + c] = this.spillRaw[o + c] * k;
        if (this.spill[o + c] > 1e-5) live = true;
      }
    }
    this.spillLive = live && this.active;
  }

  zeroEmission(): void {
    (this.plumeMaterial.uniforms.uRoomGain as THREE.IUniform<number>).value = 0;
    (this.decalMaterial.uniforms.uRoomGain as THREE.IUniform<number>).value = 0;
    this.spillLive = false;
    this.spill.fill(0);
    // `M2`: blackout drops the RX interlock — a held FIRE never re-lights after blackout without a fresh edge.
    this.rx.clear();
    this.hideAll();
  }

  /** F2 (`M2`): drop RX interlock state (RX preview toggled / new document). */
  clearRx(): void {
    this.rx.clear();
  }

  private hideAll(): void {
    this.plumeMesh.visible = false;
    this.decalMesh.visible = false;
    this.xrMesh.visible = false;
    this.spillLive = false;
  }

  getWarmSpillLobes(): readonly number[] | null {
    return this.spillLive ? this.spill : null;
  }

  setSchedule(schedule: SpectacleScheduleView | null): void {
    this.schedule = schedule;
  }

  setXrLevel(level: SpectacleXrLevel): void {
    this.xrLevel = level;
  }

  getCost(level: SpectacleXrLevel): SpectacleCost {
    return flamePoolCost(this.xr ? level : 'desktop', this.nozzles.length);
  }

  /** Diagnostics: expanded nozzle count and whether any plume is lit. */
  getInfo(): { nozzles: number; active: boolean; rxFires: number } {
    let rxFires = 0;
    for (const s of this.rx.values()) rxFires += s.fires;
    return { nozzles: this.nozzles.length, active: this.active, rxFires };
  }

  reset(): void {
    this.rx.clear();
    this.level.fill(0);
    this.animPreviewing = false;
    this.animOffset = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    this.plumeGeometry.dispose();
    this.xrGeometry.dispose();
    this.decalGeometry.dispose();
    this.plumeMaterial.dispose();
    this.decalMaterial.dispose();
    releaseSharedNoiseAtlas();
  }
}

export function createFlameSystem(): FlameSystem {
  return new FlameSystem();
}

export default createFlameSystem;
