import * as THREE from 'three';
import type { AssetBundleReference } from '../../data/bundleAssets';
import { withExportRole } from '../../engine/exportRole';
import type { SpectacleDocument, SpectacleDroneGroup, SpectacleDroneGroupInfo, SpectacleDroneTrack, SpectacleProgram } from '../../types/spectacleTypes';
import { createEmitterBaseUniforms, EMITTER_BASE_PARS_GLSL, EMITTER_FADE_BLOCK_GLSL, ensureEmitterDepthFxRegistered } from '../core/emitterDepthHook';
import { resolveActivePrograms } from '../core/programScheduler';
import type {
  SpectacleCost,
  SpectacleFlashRequest,
  SpectacleFrame,
  SpectacleScheduleView,
  SpectacleSubsystem,
  SpectacleXrLevel,
} from '../core/spectacleTypes';
import { selectXrDroneIndices } from '../core/xrAdmission';
import { formationCacheKey, type FormationCompileReport } from './formationPlanner';
import { compileFormationAsync, isTransientFormationError } from './formationRunner';
import {
  createTrajectoryCursors,
  decodeSfTrajectory,
  evaluateTrajectory,
  SFTJ_MAX_BYTES_DESKTOP,
  SFTJ_MAX_BYTES_XR,
  SFTJ_MAX_DRONES,
  srgbLinearLut,
  type SfTrajectory,
} from './sfTrajectory';

/**
 * Wave F4 drone-swarm subsystem (lazy chunk, channel `'drones'`). VIRTUAL PREVIEW ONLY — never a flight controller:
 * no flight-plan export, no MAVLink / radio / DMX / network / device / IPC path exists anywhere in this module graph.
 *
 *  - desktop: 2 draws — octahedron light cores (8 tris) + additive camera-facing halos (2 tris) per drone,
 *    `<= 2,048 × 10 = 20,480` tris; projected pixel sizes are clamped so far drones never vanish or bloat;
 *  - XR-lite: 1 draw of halo quads — `256` quads (512 tris) at L0–L3, `128` at L4, 0 suppressed — a deterministic
 *    stride subset (`selectXrDroneIndices`); trajectory assets above 16 MiB — group assets AND `droneTracks[]`
 *    `trajectoryAssetId` overrides — are never decoded (prepared in XR) nor drawn (XR entered later) in XR (`M4`);
 *  - procedural formations compile OFF the main thread (`formationRunner` worker, `M5`) during `prepare()`; a newer
 *    `prepare()` supersedes an older one (generation guard + abort), and `getDroneGroupInfo` hands Studio the compiled
 *    trajectory, planner warnings, compile error and remaining clearance violations (`M6`);
 *  - ONE shared `Float32Array(2048 × 3)` position attribute + ONE normalized `Uint8Array(2048 × 4)` sRGB + brightness
 *    attribute (`32,768 B` of instance data in total) feed every draw, uploaded with `addUpdateRange`.
 *
 * Every buffer is a pure function of `frame.showMs` (group `startMs`, active `droneTracks`) or, for the Studio
 * "Preview Swarm" trigger, of the preview clock — so a seek equals a linear playthrough bit for bit. Zero
 * `THREE.Light`s (`FL12`): the swarm adds `Σ linear(rgb) × brightness / 2048` to the `'drones'` channel of the single
 * room flash governor (`FL5`), which limits strobing light shows to `<= 3 Hz`.
 */
export const SPECTACLE_DRONES_SENTINEL = 'stageforge.spectacle.drones.v1';

export const DRONE_MAX = SFTJ_MAX_DRONES;
export const DRONE_CORE_TRIS = 8;
export const DRONE_HALO_TRIS = 2;
export const DRONE_POSITION_BYTES = DRONE_MAX * 3 * 4;
export const DRONE_COLOR_BYTES = DRONE_MAX * 4;
/** Total instance-buffer bytes shared by the core, halo and XR draws. */
export const DRONE_GPU_BUFFER_BYTES = DRONE_POSITION_BYTES + DRONE_COLOR_BYTES;
/** Frame-average linear light one full-white drone contributes to the room channel. */
export const DRONE_FRAME_LUMA = 1 / 2048;
export const DRONE_CORE_M = 0.18;
export const DRONE_HALO_M = 1.4;
export const DRONE_MIN_CORE_PX = 1.5;
export const DRONE_MIN_HALO_PX = 3;
export const DRONE_MAX_HALO_PX = 42;

export function droneXrQuadCap(level: SpectacleXrLevel): number {
  if (level === 'suppressed') return 0;
  return level === 4 ? 128 : 256;
}

export function dronePoolCost(mode: 'desktop' | SpectacleXrLevel, droneCount: number): SpectacleCost {
  const n = Math.max(0, Math.min(DRONE_MAX, Math.floor(droneCount)));
  if (n === 0) return { drawCalls: 0, triangles: 0 };
  if (mode === 'desktop') return { drawCalls: 2, triangles: n * (DRONE_CORE_TRIS + DRONE_HALO_TRIS) };
  const cap = droneXrQuadCap(mode);
  return cap === 0 ? { drawCalls: 0, triangles: 0 } : { drawCalls: 1, triangles: Math.min(cap, n) * DRONE_HALO_TRIS };
}

const COMMON_VERTEX = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iRgb;
uniform float uGain;
uniform vec2 uViewport;
uniform float uSfEmitterPlaneY;
varying vec3 vColor;
varying float vPlane;
vec3 sfSrgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
float sfPxPerMetre(float viewDepth) {
  float k = projectionMatrix[1][1] * 0.5 * uViewport.y;
  return projectionMatrix[3][3] > 0.5 ? k : k / max(1e-3, viewDepth);
}
`;

const CORE_VERTEX = /* glsl */ `${COMMON_VERTEX}
uniform float uCoreM;
uniform float uMinPx;
void main() {
  float b = iRgb.a;
  if (b <= 0.0 || uGain <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec3(0.0); vPlane = 1.0; return; }
  vec4 centre = modelViewMatrix * vec4(iPos, 1.0);
  float size = max(uCoreM, uMinPx / max(1e-6, sfPxPerMetre(-centre.z)));
  vec4 world = modelMatrix * vec4(iPos + position * size, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
  vColor = sfSrgbToLinear(iRgb.rgb) * b * uGain;
  vPlane = world.y - uSfEmitterPlaneY;
}`;

const HALO_VERTEX = /* glsl */ `${COMMON_VERTEX}
uniform float uHaloM;
uniform float uMinPx;
uniform float uMaxPx;
varying vec2 vUv;
void main() {
  float b = iRgb.a;
  vUv = position.xy;
  if (b <= 0.0 || uGain <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec3(0.0); vPlane = 1.0; return; }
  vec4 centre = modelViewMatrix * vec4(iPos, 1.0);
  float ppm = max(1e-6, sfPxPerMetre(-centre.z));
  float size = clamp(uHaloM, uMinPx / ppm, uMaxPx / ppm);
  centre.xy += position.xy * size;
  gl_Position = projectionMatrix * centre;
  vColor = sfSrgbToLinear(iRgb.rgb) * b * uGain;
  vPlane = (modelMatrix * vec4(iPos, 1.0)).y - uSfEmitterPlaneY;
}`;

const CORE_FRAGMENT = /* glsl */ `
${EMITTER_BASE_PARS_GLSL}
varying vec3 vColor;
varying float vPlane;
void main() {
  float sfPlaneDist = vPlane;
  ${EMITTER_FADE_BLOCK_GLSL}
  gl_FragColor = vec4(vColor * 1.6 * sfEmitterSoft, 1.0);
}`;

const HALO_FRAGMENT = /* glsl */ `
${EMITTER_BASE_PARS_GLSL}
varying vec3 vColor;
varying float vPlane;
varying vec2 vUv;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;
  float sfPlaneDist = vPlane;
  ${EMITTER_FADE_BLOCK_GLSL}
  float f = exp(-5.0 * r2) * (1.0 - r2);
  gl_FragColor = vec4(vColor * 0.55 * f * sfEmitterSoft, 1.0);
}`;

interface PreparedGroup {
  group: SpectacleDroneGroup;
  /** First slot of this group in the shared buffers. */
  base: number;
  count: number;
  traj: SfTrajectory | null;
  bytes: number;
  cursors: { seg: Uint32Array; light: Uint32Array } | null;
  sampleCursors: { seg: Uint32Array; light: Uint32Array } | null;
  report: FormationCompileReport | null;
  warnings: string[];
  /** Compile / decode failure (`null` when ready or merely deferred). */
  error: string | null;
  /** `formationCacheKey` of the compiled formation (procedural groups). */
  cacheKey: string | null;
  cos: number;
  sin: number;
}

interface CompileEntry {
  traj: SfTrajectory | null;
  report: FormationCompileReport | null;
  error: string | null;
}

interface TrackOverride {
  traj: SfTrajectory;
  bytes: number;
  cursors: { seg: Uint32Array; light: Uint32Array };
  sampleCursors: { seg: Uint32Array; light: Uint32Array };
}

export interface DroneGroupInfo {
  id: string;
  count: number;
  source: 'procedural' | 'asset';
  durationMs: number;
  ready: boolean;
  warnings: string[];
  report: FormationCompileReport | null;
}

/** Brightness of a track's keys at `ms` (linear between keys, held outside; `1` without keys). */
export function droneTrackBrightness(track: SpectacleDroneTrack, ms: number): number {
  const keys = track.keys;
  if (!keys?.length) return 1;
  if (ms <= keys[0].atMs) return clamp01(keys[0].brightness);
  for (let i = 1; i < keys.length; i++) {
    if (ms < keys[i].atMs) {
      const a = keys[i - 1];
      const b = keys[i];
      const f = (ms - a.atMs) / Math.max(1e-9, b.atMs - a.atMs);
      return clamp01(a.brightness + (b.brightness - a.brightness) * f);
    }
  }
  return clamp01(keys[keys.length - 1].brightness);
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

export class DroneSwarmSystem implements SpectacleSubsystem {
  readonly id = 'drones';
  readonly channel = 'drones' as const;
  readonly group = new THREE.Group();
  /** The ONE shared world-position instance attribute (`Float32Array(2048 × 3)`). */
  readonly positions: THREE.InstancedBufferAttribute;
  /** The ONE shared normalized sRGB + brightness instance attribute (`Uint8Array(2048 × 4)`). */
  readonly colors: THREE.InstancedBufferAttribute;
  readonly coreGeometry: THREE.InstancedBufferGeometry;
  readonly haloGeometry: THREE.InstancedBufferGeometry;
  readonly xrGeometry: THREE.InstancedBufferGeometry;
  readonly coreMaterial: THREE.ShaderMaterial;
  readonly haloMaterial: THREE.ShaderMaterial;
  readonly coreMesh: THREE.Mesh;
  readonly haloMesh: THREE.Mesh;
  readonly xrMesh: THREE.Mesh;
  private readonly posArray: Float32Array;
  private readonly rgbArray: Uint8Array;
  /** Trajectory-frame scratch (CPU only) before the per-group origin / yaw / scale transform. */
  private readonly localPos = new Float32Array(DRONE_MAX * 3);
  private readonly localRgb = new Uint8Array(DRONE_MAX * 4);
  private readonly brightness = new Float32Array(DRONE_MAX);
  private readonly visibleSlot = new Uint8Array(DRONE_MAX);
  private readonly lut = srgbLinearLut();
  private readonly viewport = new THREE.Vector4();
  private doc: SpectacleDocument | null = null;
  private groups: PreparedGroup[] = [];
  private overrides = new Map<string, TrackOverride>();
  private programs = new Map<string, SpectacleProgram>();
  private readonly compileCache = new Map<string, CompileEntry>();
  /** `M-R2-2`: transient worker errors (timeout / abort / crash) are displayed for the current prepare, never cached. */
  private readonly transientErrors = new Map<string, string>();
  private assets: AssetBundleReference | null = null;
  private prepareGen = 0;
  private compileAbort: AbortController | null = null;
  /** Built for an XR session (oversize assets skipped); `xrDeferred` = something was skipped and needs a desktop rebuild. */
  private builtXr = false;
  private xrDeferred = false;
  private total = 0;
  private schedule: SpectacleScheduleView | null = null;
  private master = 1;
  private blackedOut = false;
  private xr = false;
  private drawn = 0;
  /** R15-L2: Total GPU slots submitted & uploaded this frame (including dark slots inside the submitted range). */
  private submitted = 0;
  private disposed = false;
  private readonly rawScratch: SpectacleFlashRequest = { channel: 'drones', r: 0, g: 0, b: 0 };

  constructor() {
    this.group.name = 'stageforge-spectacle-drones';
    this.posArray = new Float32Array(DRONE_MAX * 3);
    this.rgbArray = new Uint8Array(DRONE_MAX * 4);
    this.positions = new THREE.InstancedBufferAttribute(this.posArray, 3);
    this.positions.setUsage(THREE.DynamicDrawUsage);
    this.colors = new THREE.InstancedBufferAttribute(this.rgbArray, 4, true);
    this.colors.setUsage(THREE.DynamicDrawUsage);
    ensureEmitterDepthFxRegistered();
    const shared = { uGain: { value: 0 }, uViewport: { value: new THREE.Vector2(1920, 1080) } };
    const material = (vertexShader: string, fragmentShader: string, extra: Record<string, THREE.IUniform>) => {
      const m = new THREE.ShaderMaterial({
        uniforms: { ...shared, ...createEmitterBaseUniforms(0), ...extra },
        vertexShader,
        fragmentShader,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        toneMapped: false,
      });
      m.userData.sfDepthFxKind = 'emitter';
      return m;
    };
    this.coreMaterial = material(CORE_VERTEX, CORE_FRAGMENT, { uCoreM: { value: DRONE_CORE_M }, uMinPx: { value: DRONE_MIN_CORE_PX } });
    this.haloMaterial = material(HALO_VERTEX, HALO_FRAGMENT, {
      uHaloM: { value: DRONE_HALO_M }, uMinPx: { value: DRONE_MIN_HALO_PX }, uMaxPx: { value: DRONE_MAX_HALO_PX },
    });
    // uGain / uViewport objects are shared by both programs (one write drives both).
    this.haloMaterial.uniforms.uGain = this.coreMaterial.uniforms.uGain;
    this.haloMaterial.uniforms.uViewport = this.coreMaterial.uniforms.uViewport;
    const octa = new THREE.OctahedronGeometry(1, 0);
    this.coreGeometry = this.instanced(octa);
    const quad = new THREE.PlaneGeometry(2, 2);
    this.haloGeometry = this.instanced(quad);
    this.xrGeometry = this.instanced(quad);
    octa.dispose();
    quad.dispose();
    this.coreMesh = this.mesh(this.coreGeometry, this.coreMaterial, 'drone-cores', 7);
    this.haloMesh = this.mesh(this.haloGeometry, this.haloMaterial, 'drone-halos', 8);
    // XR-lite reuses the halo program (XR entry compiles nothing new).
    this.xrMesh = this.mesh(this.xrGeometry, this.haloMaterial, 'drone-xr', 8);
  }

  private instanced(src: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', src.getAttribute('position'));
    if (src.index) g.setIndex(src.index);
    g.setAttribute('iPos', this.positions);
    g.setAttribute('iRgb', this.colors);
    g.instanceCount = 0;
    return g;
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, name: string, order: number): THREE.Mesh {
    const mesh = withExportRole(new THREE.Mesh(geometry, material), 'stage');
    mesh.name = `stageforge-spectacle-${name}`;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = order;
    mesh.visible = false;
    mesh.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(this.viewport);
      if (this.viewport.z > 0 && this.viewport.w > 0) (this.coreMaterial.uniforms.uViewport.value as THREE.Vector2).set(this.viewport.z, this.viewport.w);
    };
    this.group.add(mesh);
    return mesh;
  }

  /**
   * Prepare a document: compile every procedural formation not yet cached (off the main thread), then build the
   * groups. Superseded calls (a newer `prepare` started while compiling) return without touching any state.
   * `options.xr`: the host is in a WebXR session — assets above `SFTJ_MAX_BYTES_XR` are not decoded (`M4`).
   */
  async prepare(doc: SpectacleDocument, assets: AssetBundleReference | null = null, options: { xr?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    const gen = ++this.prepareGen;
    this.compileAbort?.abort();
    const controller = new AbortController();
    this.compileAbort = controller;
    const jobs = new Map<string, SpectacleDroneGroup>();
    for (const group of doc.droneGroups ?? []) {
      if (group.source === 'asset' || !group.formation?.keys?.length) continue;
      const key = formationCacheKey(group);
      if (!this.compileCache.has(key) && !jobs.has(key)) jobs.set(key, group);
    }
    this.transientErrors.clear();
    if (jobs.size) {
      const results = await Promise.all([...jobs].map(async ([key, group]) => {
        try {
          const compiled = await compileFormationAsync(group, { signal: controller.signal });
          return { key, transient: false, entry: { traj: compiled.trajectory, report: compiled.report, error: null } as CompileEntry };
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          return { key, transient: isTransientFormationError(error), entry: { traj: null, report: null, error: msg } as CompileEntry };
        }
      }));
      if (gen !== this.prepareGen || this.disposed || controller.signal.aborted) return;
      for (const { key, transient, entry } of results) {
        if (transient) this.transientErrors.set(key, entry.error ?? 'Formation compile did not finish.');
        else this.compileCache.set(key, entry);
      }
    }
    if (this.compileAbort === controller) this.compileAbort = null;
    this.build(doc, assets, Boolean(options.xr));
  }

  /** Synchronous group assembly from the compile cache + bundle assets (asset reads never throw out of here). */
  private build(doc: SpectacleDocument, assets: AssetBundleReference | null, xr: boolean): void {
    if (this.disposed) return;
    this.doc = doc;
    this.assets = assets;
    this.xrDeferred = false;
    this.programs = new Map((doc.programs ?? []).map((p) => [p.id, p]));
    // R5-M6: Deduplicate decoded `SfTrajectory` objects by SHA-256 digest across alias groups and program track overrides
    // so multiple groups referencing aliases of the same trajectory share one decoded trajectory in memory.
    const digestById = new Map<string, string>();
    for (const e of assets?.entries ?? []) {
      if (e.role === 'drone-trajectory') digestById.set(e.id, e.sha256);
    }
    const decodedCache = new Map<string, { traj: SfTrajectory | null; bytes: number } | string>();
    const readAsset = (id: string | undefined): { traj: SfTrajectory | null; bytes: number } | string => {
      if (!id) return 'No trajectory asset is referenced.';
      const cacheKey = digestById.get(id) ?? `id:${id}`;
      const hit = decodedCache.get(cacheKey);
      if (hit !== undefined) return hit;
      let result: { traj: SfTrajectory | null; bytes: number } | string;
      try {
        // `M3`: `read` itself throws on a released reference — keep it inside the try.
        const raw = assets?.read('drone-trajectory', id);
        if (!raw) result = `Trajectory asset "${id}" is missing from the show bundle.`;
        else if (xr && raw.byteLength > SFTJ_MAX_BYTES_XR) {
          // `M4`: never decoded in XR; decoded on XR exit (see `evaluate`).
          this.xrDeferred = true;
          result = { traj: null, bytes: raw.byteLength };
        } else {
          result = { traj: decodeSfTrajectory(raw, { maxBytes: xr ? SFTJ_MAX_BYTES_XR : SFTJ_MAX_BYTES_DESKTOP }), bytes: raw.byteLength };
        }
      } catch (error) {
        result = `Trajectory asset "${id}" is invalid: ${error instanceof Error ? error.message : String(error)}`;
      }
      decodedCache.set(cacheKey, result);
      return result;
    };
    const groups: PreparedGroup[] = [];
    const usedKeys = new Set<string>();
    let base = 0;
    for (const group of doc.droneGroups ?? []) {
      const count = Math.max(0, Math.min(DRONE_MAX - base, Math.floor(group.count)));
      const yaw = ((Number.isFinite(group.yawDeg) ? group.yawDeg : 0) * Math.PI) / 180;
      const prepared: PreparedGroup = {
        group, base, count, traj: null, bytes: 0, cursors: null, sampleCursors: null, report: null, warnings: [], error: null, cacheKey: null,
        cos: Math.cos(yaw), sin: Math.sin(yaw),
      };
      if (count < Math.floor(group.count)) prepared.warnings.push(`Only ${count} of ${group.count} drones fit the 2,048-drone swarm limit.`);
      if (group.source === 'asset') {
        const res = readAsset(group.assetId);
        if (typeof res === 'string') {
          prepared.warnings.push(res);
          prepared.error = res;
        } else {
          prepared.traj = res.traj;
          prepared.bytes = res.bytes;
          if (!res.traj) prepared.warnings.push(`Trajectory asset "${group.assetId}" exceeds the 16 MiB XR limit and stays dark in XR.`);
          else if (res.traj.droneCount < count) prepared.warnings.push(`Trajectory has ${res.traj.droneCount} drones; ${count - res.traj.droneCount} stay dark.`);
        }
      } else if (group.formation?.keys?.length) {
        const key = formationCacheKey(group);
        usedKeys.add(key);
        prepared.cacheKey = key;
        const hit = this.compileCache.get(key);
        const transient = this.transientErrors.get(key);
        if (transient) {
          prepared.warnings.push(transient);
          prepared.error = transient;
        } else if (!hit) prepared.warnings.push('Formation is still compiling.');
        else if (hit.error !== null) {
          prepared.warnings.push(hit.error);
          prepared.error = hit.error;
        } else {
          prepared.traj = hit.traj;
          prepared.report = hit.report;
          prepared.warnings.push(...hit.report!.warnings);
        }
      } else {
        prepared.warnings.push('Procedural group has no formation keys.');
      }
      if (prepared.traj) {
        prepared.cursors = createTrajectoryCursors(prepared.traj);
        prepared.sampleCursors = createTrajectoryCursors(prepared.traj);
      }
      groups.push(prepared);
      base += count;
    }
    for (const key of [...this.compileCache.keys()]) if (!usedKeys.has(key)) this.compileCache.delete(key);
    // Program track overrides (`droneTracks[].trajectoryAssetId`), one decoded copy per asset id.
    const overrides = new Map<string, TrackOverride>();
    for (const program of doc.programs ?? []) {
      for (const track of program.droneTracks ?? []) {
        const id = track.trajectoryAssetId;
        if (!id || overrides.has(id)) continue;
        const res = readAsset(id);
        if (typeof res === 'string' || !res.traj) continue;
        overrides.set(id, { traj: res.traj, bytes: res.bytes, cursors: createTrajectoryCursors(res.traj), sampleCursors: createTrajectoryCursors(res.traj) });
      }
    }
    this.groups = groups;
    this.overrides = overrides;
    this.total = base;
    this.builtXr = xr;
    this.reset();
  }

  /** Diagnostics / Studio: per-group readiness, duration, compile report and warnings. */
  getGroupInfo(): DroneGroupInfo[] {
    return this.groups.map((g) => ({
      id: g.group.id, count: g.count, source: g.group.source, durationMs: g.traj?.durationMs ?? 0, ready: Boolean(g.traj),
      warnings: [...g.warnings], report: g.report,
    }));
  }

  /**
   * `M6` Studio diagnostics for one group: readiness, planner warnings, compile / decode error, remaining clearance
   * violations and the compiled trajectory (Clearance QA reuses it instead of recompiling on the UI thread).
   */
  getDroneGroupInfo(groupId: string): SpectacleDroneGroupInfo | null {
    const g = this.groups.find((x) => x.group.id === groupId);
    if (!g) return null;
    return {
      id: g.group.id, source: g.group.source, count: g.count, ready: Boolean(g.traj), durationMs: g.traj?.durationMs ?? 0,
      warnings: [...g.warnings], error: g.error, remainingViolations: g.report?.remainingViolations ?? 0, cacheKey: g.cacheKey,
      trajectory: g.traj, compiledBytes: g.bytes,
    };
  }

  /** Compiled / decoded trajectory of a group (tests, clearance QA). */
  getTrajectory(groupId: string): SfTrajectory | null {
    return this.groups.find((g) => g.group.id === groupId)?.traj ?? null;
  }

  /** Longest Studio preview run (ms) for `groupId` (all groups when `null`), `0` when nothing can play. */
  previewDurationMs(groupId: string | null): number {
    let ms = 0;
    for (const g of this.groups) if (g.traj && (groupId === null || g.group.id === groupId)) ms = Math.max(ms, g.traj.durationMs);
    return ms;
  }

  get droneCount(): number {
    return this.total;
  }

  /**
   * Evaluate every group into the trajectory-frame scratch, apply active `droneTracks` (brightness keys, trajectory
   * overrides) and return the room contribution (`Σ linear rgb × brightness × DRONE_FRAME_LUMA`, pre-master).
   */
  private evaluateAt(
    showMs: number, preview: { groupId: string | null; ms: number } | null, programs: readonly { programId: string; programMs: number }[],
    sampling: boolean, out: SpectacleFlashRequest, xr = false,
  ): void {
    out.r = out.g = out.b = 0;
    const pos = this.localPos;
    const rgb = this.localRgb;
    const bright = this.brightness;
    const vis = this.visibleSlot;
    for (const g of this.groups) {
      // `Low 1`: an oversize (> 16 MiB) asset hidden in XR must also emit zero room-flash light.
      const xrHidden = xr && g.bytes > SFTJ_MAX_BYTES_XR;
      const traj = xrHidden ? null : g.traj;
      const cursors = sampling ? g.sampleCursors : g.cursors;
      const usePreview = preview && (preview.groupId === null || preview.groupId === g.group.id);
      const t = usePreview ? preview!.ms : showMs - (Number.isFinite(g.group.startMs) ? g.group.startMs : 0);
      const n = traj ? Math.min(g.count, traj.droneCount) : 0;
      if (traj && cursors && n > 0) {
        evaluateTrajectory(traj, Math.min(traj.durationMs, Math.max(0, t)), pos, rgb, cursors.seg, cursors.light, { first: 0, count: n, outOffset: g.base });
      }
      for (let i = 0; i < g.count; i++) {
        vis[g.base + i] = i < n ? 1 : 0;
        bright[g.base + i] = g.group.id === 'easy-drones' ? 0 : 1;
      }
    }
    // Program drone tracks: later programs / tracks win on overlapping ranges.
    for (const p of programs) {
      const program = this.programs.get(p.programId);
      for (const track of program?.droneTracks ?? []) {
        const g = this.groups.find((x) => x.group.id === track.droneGroupId);
        // `L-R3-1`: an oversized (> 16 MiB) group hidden in XR is excluded from overrides and room-flash light too.
        if (!g || (xr && g.bytes > SFTJ_MAX_BYTES_XR)) continue;
        const from = Math.max(0, Math.floor(track.startIndex));
        const to = Math.min(g.count, from + Math.max(0, Math.floor(track.count)));
        if (to <= from) continue;
        const level = droneTrackBrightness(track, p.programMs);
        const ov = track.trajectoryAssetId ? this.overrides.get(track.trajectoryAssetId) : undefined;
        // `M4`: a > 16 MiB override is never drawn in XR (the group's own trajectory keeps flying).
        if (ov && !(xr && ov.bytes > SFTJ_MAX_BYTES_XR)) {
          const c = sampling ? ov.sampleCursors : ov.cursors;
          const n = Math.min(to - from, ov.traj.droneCount);
          if (n > 0) {
            evaluateTrajectory(ov.traj, Math.min(ov.traj.durationMs, Math.max(0, p.programMs)), pos, rgb, c.seg, c.light, { first: 0, count: n, outOffset: g.base + from });
            for (let i = 0; i < n; i++) vis[g.base + from + i] = 1;
          }
        }
        for (let i = from; i < to; i++) bright[g.base + i] = level;
      }
    }
    const lut = this.lut;
    let r = 0, gg = 0, b = 0;
    for (let s = 0; s < this.total; s++) {
      if (!vis[s]) continue;
      const k = bright[s] * (rgb[s * 4 + 3] / 255);
      if (k <= 0) continue;
      r += lut[rgb[s * 4]] * k;
      gg += lut[rgb[s * 4 + 1]] * k;
      b += lut[rgb[s * 4 + 2]] * k;
    }
    out.r = r * DRONE_FRAME_LUMA;
    out.g = gg * DRONE_FRAME_LUMA;
    out.b = b * DRONE_FRAME_LUMA;
  }

  /** World position of slot `s` from the trajectory-frame scratch (group origin + yaw about +Y + scale). Returns true if visibly lit (`alpha > 0`). */
  private writeSlot(g: PreparedGroup, s: number, dst: number): boolean {
    const scale = Number.isFinite(g.group.scale) ? g.group.scale : 1;
    const o = g.group.originM;
    const x = this.localPos[s * 3] * scale;
    const y = this.localPos[s * 3 + 1] * scale;
    const z = this.localPos[s * 3 + 2] * scale;
    this.posArray[dst * 3] = o[0] + x * g.cos + z * g.sin;
    this.posArray[dst * 3 + 1] = o[1] + y;
    this.posArray[dst * 3 + 2] = o[2] - x * g.sin + z * g.cos;
    const level = this.visibleSlot[s] ? Math.round(this.brightness[s] * this.localRgb[s * 4 + 3]) : 0;
    this.rgbArray[dst * 4] = this.localRgb[s * 4];
    this.rgbArray[dst * 4 + 1] = this.localRgb[s * 4 + 1];
    this.rgbArray[dst * 4 + 2] = this.localRgb[s * 4 + 2];
    this.rgbArray[dst * 4 + 3] = level;
    return level > 0;
  }

  evaluate(frame: SpectacleFrame, out: SpectacleFlashRequest): void {
    this.master = frame.master;
    this.blackedOut = frame.blackedOut;
    this.xr = frame.xr;
    this.schedule = frame.schedule ?? null;
    out.r = out.g = out.b = 0;
    if (this.disposed || this.total === 0 || frame.blackedOut) {
      this.hide();
      return;
    }
    // `M4`: oversize assets skipped while prepared in XR are decoded once the session ends.
    if (!frame.xr && this.builtXr && this.xrDeferred && this.doc) this.build(this.doc, this.assets, false);
    const previewState = frame.offline ? null : frame.preview?.drones;
    const preview = previewState ? { groupId: previewState.groupId, ms: Math.max(0, (frame.flash?.clockMs ?? 0) - previewState.startClockMs) } : null;
    this.evaluateAt(frame.showMs, preview, frame.programs ?? [], false, out, frame.xr);
    let count = 0;
    let litCount = 0;
    if (!frame.xr) {
      for (const g of this.groups) {
        for (let i = 0; i < g.count; i++) {
          if (this.writeSlot(g, g.base + i, g.base + i)) litCount++;
        }
      }
      count = this.total;
    } else if (frame.xrLevel !== 'suppressed') {
      const picks = selectXrDroneIndices(this.total, droneXrQuadCap(frame.xrLevel));
      let gi = 0;
      for (let k = 0; k < picks.length; k++) {
        const s = picks[k];
        while (gi < this.groups.length - 1 && s >= this.groups[gi].base + this.groups[gi].count) gi++;
        const g = this.groups[gi];
        // 16 MiB XR asset cap: oversize assets stay dark in XR.
        if (g.bytes > SFTJ_MAX_BYTES_XR) {
          this.posArray.fill(0, count * 3, count * 3 + 3);
          this.rgbArray.fill(0, count * 4, count * 4 + 4);
        } else if (this.writeSlot(g, s, count)) {
          litCount++;
        }
        count++;
      }
    }
    this.drawn = litCount;
    this.submitted = count;
    this.positions.clearUpdateRanges();
    this.colors.clearUpdateRanges();
    if (count > 0) {
      this.positions.addUpdateRange(0, count * 3);
      this.colors.addUpdateRange(0, count * 4);
      this.positions.needsUpdate = true;
      this.colors.needsUpdate = true;
    }
    this.coreGeometry.instanceCount = frame.xr ? 0 : count;
    this.haloGeometry.instanceCount = frame.xr ? 0 : count;
    this.xrGeometry.instanceCount = frame.xr ? count : 0;
    this.coreMesh.visible = !frame.xr && count > 0;
    this.haloMesh.visible = !frame.xr && count > 0;
    this.xrMesh.visible = frame.xr && count > 0;
    const m = Number.isFinite(frame.master) ? Math.max(0, Math.min(1, frame.master)) : 0;
    out.r *= m;
    out.g *= m;
    out.b *= m;
  }

  /** Deterministic raw room contribution at a show time (governor prewarm; never the preview clock). */
  sampleRaw(showMs: number, out: SpectacleFlashRequest): void {
    out.r = out.g = out.b = 0;
    if (this.total === 0) return;
    const s = this.schedule;
    const programs = s ? resolveActivePrograms(showMs, s.timeline, s.cues, s.programs) : [];
    this.evaluateAt(showMs, null, programs, true, this.rawScratch);
    out.r = this.rawScratch.r;
    out.g = this.rawScratch.g;
    out.b = this.rawScratch.b;
  }

  /** `master × governorGain` on the core and halo programs; exactly 0 on blackout or master `<= 0.001`. */
  applyGain(gain: number): void {
    const g = Math.max(0, Math.min(1, Number.isFinite(gain) ? gain : 0));
    const raw = Number.isFinite(this.master) ? this.master : 0;
    const m = this.blackedOut || raw <= 0.001 ? 0 : Math.min(1, raw);
    (this.coreMaterial.uniforms.uGain as THREE.IUniform<number>).value = m * g;
  }

  /** Current shader gain (shared by core + halo programs). */
  getGain(): number {
    return (this.coreMaterial.uniforms.uGain as THREE.IUniform<number>).value;
  }

  private hide(): void {
    this.coreMesh.visible = false;
    this.haloMesh.visible = false;
    this.xrMesh.visible = false;
    this.drawn = 0;
    this.submitted = 0;
  }

  zeroEmission(): void {
    this.blackedOut = true;
    (this.coreMaterial.uniforms.uGain as THREE.IUniform<number>).value = 0;
    this.hide();
  }

  setSchedule(schedule: SpectacleScheduleView | null): void {
    this.schedule = schedule;
  }

  /** The XR level is read per frame from `SpectacleFrame.xrLevel` in `evaluate`; nothing to retain here. */
  setXrLevel(_level: SpectacleXrLevel): void {}

  getCost(level: SpectacleXrLevel): SpectacleCost {
    return dronePoolCost(this.xr ? level : 'desktop', this.total);
  }

  /** Actual visible/drawn GPU drone instances on the latest evaluated frame (`R5-L5`). */
  get drawnDroneCount(): number {
    return (this.xr ? this.xrMesh.visible : (this.coreMesh.visible || this.haloMesh.visible)) ? this.drawn : 0;
  }

  /** Total drones whose trajectory asset or compiled formation is actually hydrated and renderable (`R4-L4`). */
  get hydratedDroneCount(): number {
    let n = 0;
    for (const g of this.groups) {
      if (g.traj && (!this.xr || g.bytes <= SFTJ_MAX_BYTES_XR)) {
        n += Math.min(g.count, g.traj.droneCount);
      }
    }
    return n;
  }

  /** Canonical copy of everything the GPU sees this frame (seek ≡ playthrough receipts; `R15-L2` covers all submitted slots). */
  snapshotLive(): { count: number; positions: number[]; colors: number[]; visible: boolean[] } {
    return {
      count: this.submitted,
      positions: Array.from(this.posArray.subarray(0, this.submitted * 3)),
      colors: Array.from(this.rgbArray.subarray(0, this.submitted * 4)),
      visible: [this.coreMesh.visible, this.haloMesh.visible, this.xrMesh.visible],
    };
  }

  /** Exact bytes queued for GPU instance attribute upload this frame (`R15-L2`: includes dark slots in submitted range). */
  uploadBytes(): number {
    return this.submitted * (3 * 4 + 4);
  }

  reset(): void {
    for (const g of this.groups) {
      g.cursors?.seg.fill(0);
      g.cursors?.light.fill(0);
    }
    for (const o of this.overrides.values()) {
      o.cursors.seg.fill(0);
      o.cursors.light.fill(0);
    }
    this.hide();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    for (const g of [this.coreGeometry, this.haloGeometry, this.xrGeometry]) g.dispose();
    this.coreMaterial.dispose();
    this.haloMaterial.dispose();
    this.compileAbort?.abort();
    this.compileAbort = null;
    this.groups = [];
    this.overrides.clear();
    this.compileCache.clear();
    this.assets = null;
    this.doc = null;
  }
}

export function createDroneSwarmSystem(): DroneSwarmSystem {
  return new DroneSwarmSystem();
}

export default createDroneSwarmSystem;
