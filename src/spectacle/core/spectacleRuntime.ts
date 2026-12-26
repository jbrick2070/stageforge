import * as THREE from 'three';
import type { AssetBundleReference } from '../../data/bundleAssets';
import type { OfflinePcmTrack } from '../../capture/offlineAudio';
import type { CrowdSpillLobe } from '../../engine/crowdLighting';
import { withExportRole } from '../../engine/exportRole';
import type { SpectacleDocument, SpectacleDroneGroupInfo, SpectacleFixtureKind, SpectacleFixtureRef, SpectacleVec3 } from '../../types/spectacleTypes';
import { enforceSpectacleBlackout, isSpectacleBlackedOut } from './blackoutGate';
import { resolveActivePrograms } from './programScheduler';
import {
  clearRoomFlashChannels,
  createRoomFlashChannels,
  RoomFlashGovernor,
  SPECTACLE_EDGE_THRESHOLD,
  type RoomFlashChannels,
} from './roomFlashGovernor';
import type { BoomAudioPrepOptions, BoomMixReport, LiveBoomAudioContext, LiveBoomScheduler, PlannedBoom } from '../audio/boomMix';
import type { FireworkSystem } from '../fireworks/fireworkSystem';
import type { DroneSwarmSystem } from '../drones/droneSwarm';
import type { LagoonVenueSubsystem } from '../venue/lagoonVenue';
import type {
  FountainDanceStyle,
  SpectacleAudioPrepHook,
  SpectacleFireworkPreviewOptions,
  SpectacleFlashRequest,
  SpectacleFrame,
  SpectacleHostBridge,
  SpectaclePreviewState,
  SpectacleRuntime,
  SpectacleScheduleView,
  SpectacleSessionSnapshot,
  SpectacleStats,
  SpectacleSubsystem,
  SpectacleTestStub,
  SpectacleTestStubOptions,
  SpectacleTimeMapHook,
} from './spectacleTypes';
import { XrAdmissionGuard, xrLevelCost } from './xrAdmission';

/**
 * Wave F shared lazy spectacle runtime (`0 B` in `index.html` / `xr-show.html` startup closures).
 *
 * Owns ONE `THREE.Group` on the engine scene, a plug-in subsystem map (F2 flames, F3 fountains/underwater light,
 * F4 fireworks, F6 drones), Studio wireframe placement markers for every placed fixture (hidden on blackout,
 * during offline capture, and in XR), the single room flash governor (`FL5`), the blackout gate (`FL4`) and the
 * XR-lite admission guard (`FL3`). VIRTUAL PREVIEW ONLY: it never touches DMX, network output or device APIs.
 */
export const SPECTACLE_RUNTIME_SENTINEL = 'stageforge.spectacle.runtime.v1';

const PREWARM_MS = 2000;
/** F2 Studio preview pulses expire after this long on the preview clock (flame burst ≈ 1 s, fountain dance 8 s). */
const PREVIEW_PULSE_TTL_MS = 10_000;
/** F2 auto-loaded subsystems (lazy chunks, imported only when the document places flames / fountains / lights). */
const AUTO_FLAMES = 'flames';
const AUTO_FOUNTAINS = 'fountains';
/** F3 sky fireworks (lazy chunk, imported only when the document places racks or authors firework events). */
const AUTO_FIREWORKS = 'fireworks';
/** F3 Test Launch shells expire after this long on the preview clock (lift ≤ ~10 s + willow ≤ 6 s). */
const PREVIEW_FIREWORK_TTL_MS = 20_000;
const PREVIEW_FIREWORK_MAX = 12;
/** F4 drone swarm (lazy chunk, imported only when the document places drone groups). */
const AUTO_DRONES = 'drones';
const FIREWORK_FAMILY_SET = new Set(['peony', 'chrysanthemum', 'willow', 'brocade', 'crossette', 'mine', 'comet', 'ring', 'palm']);
type BoomModule = typeof import('../audio/boomMix');
export const SPECTACLE_FAR_CLIP_DEFAULT_M = 220;
export const SPECTACLE_FAR_CLIP_MAX_M = 1500;

/** Local twin of `hasMeaningfulSpectacle` (kept here so this lazy chunk never shares a chunk with the schema reader). */
function hasContent(doc: SpectacleDocument | null): boolean {
  if (!doc) return false;
  if (doc.environment || doc.acoustics) return true;
  for (const list of [doc.flames, doc.fountains, doc.waterLights, doc.fireworkRacks, doc.droneGroups, doc.programs, doc.assets, doc.previewBindings]) {
    if (list && list.length > 0) return true;
  }
  return false;
}

const MARKER_COLORS: Record<SpectacleFixtureKind, number> = {
  flame: 0xff7a1a,
  fountain: 0x38bdf8,
  waterLight: 0x22d3ee,
  fireworkRack: 0xf472b6,
  droneGroup: 0xa3e635,
};

interface MarkerKit {
  geometry: Record<SpectacleFixtureKind, THREE.BufferGeometry>;
  material: Record<SpectacleFixtureKind, THREE.MeshBasicMaterial>;
}

function createMarkerKit(): MarkerKit {
  const geometry: Record<SpectacleFixtureKind, THREE.BufferGeometry> = {
    flame: new THREE.ConeGeometry(0.35, 0.9, 6, 1, true),
    fountain: new THREE.CylinderGeometry(0.15, 0.45, 0.5, 8, 1, true),
    waterLight: new THREE.OctahedronGeometry(0.35, 0),
    fireworkRack: new THREE.BoxGeometry(0.9, 0.6, 0.9),
    droneGroup: new THREE.OctahedronGeometry(0.6, 0),
  };
  const material = {} as Record<SpectacleFixtureKind, THREE.MeshBasicMaterial>;
  for (const kind of Object.keys(MARKER_COLORS) as SpectacleFixtureKind[]) {
    material[kind] = new THREE.MeshBasicMaterial({
      color: MARKER_COLORS[kind], wireframe: true, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false,
    });
  }
  return { geometry, material };
}

interface PlacedMarker {
  ref: SpectacleFixtureRef;
  positionM: SpectacleVec3;
  yawDeg: number;
  pitchDeg: number;
}

function placedMarkers(doc: SpectacleDocument | null): PlacedMarker[] {
  if (!doc) return [];
  const out: PlacedMarker[] = [];
  for (const f of doc.flames ?? []) out.push({ ref: { kind: 'flame', id: f.id }, positionM: f.positionM, yawDeg: f.yawDeg, pitchDeg: f.pitchDeg });
  for (const f of doc.fountains ?? []) out.push({ ref: { kind: 'fountain', id: f.id }, positionM: f.positionM, yawDeg: f.yawDeg, pitchDeg: 0 });
  for (const f of doc.waterLights ?? []) out.push({ ref: { kind: 'waterLight', id: f.id }, positionM: f.positionM, yawDeg: f.yawDeg, pitchDeg: 0 });
  for (const f of doc.fireworkRacks ?? []) out.push({ ref: { kind: 'fireworkRack', id: f.id }, positionM: f.positionM, yawDeg: 0, pitchDeg: 0 });
  for (const f of doc.droneGroups ?? []) out.push({ ref: { kind: 'droneGroup', id: f.id }, positionM: f.originM, yawDeg: f.yawDeg, pitchDeg: 0 });
  return out;
}

/** Deterministic test emitter used by F1 `FL4`/`FL5`/`FL12` receipts (one unlit quad, governed like any subsystem). */
class StubEmitter implements SpectacleSubsystem {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly base: THREE.Color;
  private intensity: number;
  private readonly strobeHz: number;
  private level = 0;

  constructor(readonly id: string, readonly channel: SpectacleFlashRequest['channel'], options: SpectacleTestStubOptions) {
    const rgb = options.rgb ?? [1, 1, 1];
    this.base = new THREE.Color(rgb[0], rgb[1], rgb[2]);
    this.intensity = Math.max(0, options.intensity ?? 1);
    this.strobeHz = Math.max(0, options.strobeHz ?? 0);
    const size = Math.max(0.1, options.sizeM ?? 4);
    this.material = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, side: 2 /* THREE.DoubleSide */ });
    this.mesh = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.material), 'stage');
    const p = options.positionM ?? [0, 4, 0];
    this.mesh.position.set(p[0], p[1], p[2]);
    this.group.name = `spectacle-stub-${id}`;
    this.group.add(this.mesh);
  }

  setIntensity(value: number) {
    this.intensity = Math.max(0, Number.isFinite(value) ? value : 0);
  }

  private levelAt(showMs: number) {
    if (this.strobeHz <= 0) return this.intensity;
    const phase = ((showMs / 1000) * this.strobeHz) % 1;
    return phase < 0.5 ? this.intensity : 0;
  }

  sampleRaw(showMs: number, out: SpectacleFlashRequest) {
    const level = this.levelAt(showMs);
    out.r = this.base.r * level;
    out.g = this.base.g * level;
    out.b = this.base.b * level;
  }

  evaluate(frame: SpectacleFrame, out: SpectacleFlashRequest) {
    this.level = this.levelAt(frame.showMs) * frame.master;
    out.r = this.base.r * this.level;
    out.g = this.base.g * this.level;
    out.b = this.base.b * this.level;
  }

  applyGain(gain: number) {
    const k = Math.min(1, this.level * gain);
    this.material.color.setRGB(this.base.r * k, this.base.g * k, this.base.b * k);
  }

  zeroEmission() {
    this.level = 0;
    this.material.color.setRGB(0, 0, 0);
  }

  getCost() {
    return { drawCalls: 1, triangles: 2 };
  }

  dispose() {
    this.group.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

class SpectacleRuntimeImpl implements SpectacleRuntime {
  private readonly root = new THREE.Group();
  private readonly markerGroup = new THREE.Group();
  private readonly markerKit = createMarkerKit();
  private readonly markerRefs = new WeakMap<THREE.Object3D, SpectacleFixtureRef>();
  private readonly subsystems = new Map<string, SpectacleSubsystem>();
  /** F6 lazy outdoor Lagoon venue (base scene geometry, hidden on blackout FL4, kept visible during XR frame-0 admission). */
  private venue: LagoonVenueSubsystem | null = null;
  private readonly governor = new RoomFlashGovernor();
  private readonly channels: RoomFlashChannels = createRoomFlashChannels();
  private readonly request: SpectacleFlashRequest = { channel: 'flames', r: 0, g: 0, b: 0 };
  private readonly xrGuard = new XrAdmissionGuard(0);
  private readonly frame: SpectacleFrame;
  private doc: SpectacleDocument | null = null;
  private assets: AssetBundleReference | null = null;
  private pending: Promise<void> = Promise.resolve();
  private audioHook: SpectacleAudioPrepHook | null = null;
  private timeHook: SpectacleTimeMapHook | null = null;
  private stubCount = 0;
  private evaluations = 0;
  private prepared = 0;
  private blackedOut = false;
  private disposed = false;
  private farClipM = 0;
  /** Engine-owned far clip captured just before the runtime last raised `camera.far` (`FL11`). */
  private savedFarClipM: number | null = null;
  /** `FL3`: pre-draw XR admission done for this lease / document (re-armed by `prepare` and XR exit). */
  private xrAdmitted = false;
  /** F2: ids of subsystems the runtime auto-loaded for the document (removed again when the document drops them). */
  private readonly autoIds = new Set<string>();
  /** F2: Studio preview triggers on the preview clock (auto-cleared on blackout and offline export). */
  private readonly preview: SpectaclePreviewState = { program: null, pulses: [] };
  private rxPreview = false;
  private schedule: SpectacleScheduleView | null = null;
  /** `[left, right]` governed spill lobes `[x,y,z,r,g,b]`, preallocated once (crowd lighting spreads them per frame). */
  private readonly crowdSpill: [number, number, number, number, number, number][] = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
  private crowdSpillLive = false;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  /** F3 acoustics: the lazily loaded boom mixer (only while `doc.acoustics.enabled`) and its offline audio-prep hook. */
  private boomMod: BoomModule | null = null;
  private acousticHook: ((pcm: OfflinePcmTrack, options?: BoomAudioPrepOptions) => BoomMixReport) | null = null;
  /** `H1`: summary of the last offline boom mix (`droppedOutOfRange` = booms outside the exported track). */
  private boomReport: BoomMixReport | null = null;
  /** F3 live boom scheduler on a user-gesture `AudioContext` (never offline / XR / blackout). */
  private liveContext: LiveBoomAudioContext | null = null;
  private liveBooms: LiveBoomScheduler | null = null;
  private livePlan: { bursts: unknown; plan: PlannedBoom[] } | null = null;

  constructor(private readonly host: SpectacleHostBridge) {
    this.root.name = 'stageforge-spectacle';
    this.markerGroup.name = 'stageforge-spectacle-markers';
    this.root.add(this.markerGroup);
    host.scene.add(this.root);
    this.frame = {
      nowMs: 0, showMs: 0, blackedOut: false, master: 1, flash: host.previewFlashState,
      camera: host.camera, tier: host.renderTier ?? 'high', offline: false, xr: false, xrLevel: 0,
    };
  }

  isActive(): boolean {
    return !this.disposed && (hasContent(this.doc) || this.subsystems.size > 0 || Boolean(this.venue));
  }

  isEmitting(): boolean {
    if (this.disposed || this.blackedOut || (this.subsystems.size === 0 && !this.venue)) return false;
    const r = this.governor.result;
    return Math.max(r.rawR, r.rawG, r.rawB) > SPECTACLE_EDGE_THRESHOLD;
  }

  prepare(doc: SpectacleDocument | null = null, assets: AssetBundleReference | null = null): Promise<void> {
    if (this.disposed) return this.pending;
    // New content during XR is re-admitted against the measured base scene before it draws (`FL3`).
    this.xrAdmitted = false;
    if (doc !== this.doc) {
      // `M2`/`M3`: a new document drops RX interlock state; a different show (or none) also switches RX preview off.
      if (!doc || !this.doc || doc.seed !== this.doc.seed) this.rxPreview = false;
      this.clearSubsystemRx();
    }
    this.doc = doc;
    // `M3`: the runtime OWNS a retained copy of the bundle reference for as long as it prepares / renders from it, so a
    // caller releasing its own reference mid-`prepare()` (e.g. App's `installBundleAssets`) can never invalidate the
    // reads. The previous copy is released when the next queued pass starts (or on dispose), never while in use.
    const held = assets?.retain() ?? null;
    this.applyFarClip(this.resolveEnvironmentFarClip(doc?.environment));
    this.rebuildMarkers();
    const run = async () => {
      if (this.disposed) {
        held?.release();
        return;
      }
      if (this.assets !== held) {
        this.assets?.release();
        this.assets = held;
      }
      await this.syncAutoSubsystems(doc);
      if (this.disposed) return;
      const options = { xr: Boolean(this.host.webXrLease || this.host.xrShowMode) };
      if (doc) {
        if (this.venue) await this.venue.prepare?.(doc, held, options);
        for (const subsystem of [...this.subsystems.values()]) await subsystem.prepare?.(doc, held, options);
      }
      // H4: load optional desktop acoustics AFTER venue & visual effects are prepared, and skip completely in XR
      // (acoustics are always silent in XR and must never block offline XR shell readiness).
      if (!options.xr) {
        await this.syncAcoustics(doc).catch(() => {
          this.acousticHook = null;
        });
      } else {
        this.acousticHook = null;
        this.liveBooms?.dispose();
        this.liveBooms = null;
        this.livePlan = null;
      }
      this.prepared++;
    };
    this.pending = this.pending.then(run, run);
    return this.pending;
  }

  ready(): Promise<void> {
    return this.pending;
  }

  /**
   * F2: lazily import the flame / fountain subsystems ONLY when the document places them (dynamic `import()` keeps
   * every F2 renderer, shader and pattern out of the startup closures), and drop them when the document no longer does.
   */
  private async syncAutoSubsystems(doc: SpectacleDocument | null): Promise<void> {
    const wantFlames = Boolean(doc?.flames?.length);
    const wantFountains = Boolean(doc?.fountains?.length || doc?.waterLights?.length);
    if (wantFlames && !this.subsystems.has(AUTO_FLAMES)) {
      const { createFlameSystem } = await import('../flames/flameSystem');
      if (!this.disposed && !this.subsystems.has(AUTO_FLAMES)) this.attachAuto(createFlameSystem());
    } else if (!wantFlames && this.autoIds.has(AUTO_FLAMES)) {
      this.unregisterSubsystem(AUTO_FLAMES);
    }
    if (wantFountains && !this.subsystems.has(AUTO_FOUNTAINS)) {
      const { createFountainSystem } = await import('../fountains/fountainSystem');
      if (!this.disposed && !this.subsystems.has(AUTO_FOUNTAINS)) this.attachAuto(createFountainSystem());
    } else if (!wantFountains && this.autoIds.has(AUTO_FOUNTAINS)) {
      this.unregisterSubsystem(AUTO_FOUNTAINS);
    }
    const wantFireworks = Boolean(doc?.fireworkRacks?.length || doc?.programs?.some((p) => p.fireworkEvents?.length));
    if (wantFireworks && !this.subsystems.has(AUTO_FIREWORKS)) {
      const { createFireworkSystem } = await import('../fireworks/fireworkSystem');
      if (!this.disposed && !this.subsystems.has(AUTO_FIREWORKS)) this.attachAuto(createFireworkSystem());
    } else if (!wantFireworks && this.autoIds.has(AUTO_FIREWORKS)) {
      this.unregisterSubsystem(AUTO_FIREWORKS);
    }
    const wantDrones = Boolean(doc?.droneGroups?.length);
    if (wantDrones && !this.subsystems.has(AUTO_DRONES)) {
      const { createDroneSwarmSystem } = await import('../drones/droneSwarm');
      if (!this.disposed && !this.subsystems.has(AUTO_DRONES)) this.attachAuto(createDroneSwarmSystem());
    } else if (!wantDrones && this.autoIds.has(AUTO_DRONES)) {
      this.unregisterSubsystem(AUTO_DRONES);
    }
    const wantVenue = doc?.environment?.kind === 'lagoon-night';
    if (wantVenue && !this.venue) {
      const { createLagoonVenueSystem } = await import('../venue/lagoonVenue');
      if (!this.disposed && !this.venue) {
        this.venue = createLagoonVenueSystem(this.host.scene);
        this.root.add(this.venue.group);
      }
    } else if (!wantVenue && this.venue) {
      this.root.remove(this.venue.group);
      this.venue.dispose();
      this.venue = null;
    }
  }

  /**
   * F3: load the boom mixer ONLY while `doc.acoustics.enabled`; it becomes the runtime's acoustic audio-prep hook, so
   * Wave E's offline exporter (`prepareAudio`) mixes the speed-of-sound delayed booms into the exported audio.
   */
  private async syncAcoustics(doc: SpectacleDocument | null): Promise<void> {
    if (!doc?.acoustics?.enabled) {
      this.acousticHook = null;
      this.liveBooms?.dispose();
      this.liveBooms = null;
      this.livePlan = null;
      return;
    }
    if (!this.boomMod) this.boomMod = await import('../audio/boomMix');
    if (this.disposed) return;
    const host = this.host;
    this.acousticHook ??= this.boomMod.createBoomAudioHook(
      () => this.doc,
      () => ({ timeline: host.timeline, cues: host.cues ?? [] }),
      (showMs, pcmDurationMs, minMediaMs) => this.showToMediaMs(showMs, pcmDurationMs, minMediaMs),
      (report) => { this.boomReport = report; },
      (showMs, pcmDurationMs, minMediaMs) => this.showToMediaMsAll(showMs, pcmDurationMs, minMediaMs),
    );
    if (this.liveContext && !this.liveBooms) this.liveBooms = new this.boomMod.LiveBoomScheduler(this.liveContext);
  }

  /**
   * `H1` / `R4-M3` / `R8-M3` / `R11-L1`: inverse of `resolveShowTimeMs` returning ALL matching media times across
   * piecewise monotonic segments (enforcing half-open `[minMediaMs, pcmDurationMs)` on the identity path too).
   */
  showToMediaMsAll(showMs: number, pcmDurationMs: number, minMediaMs = 0): number[] {
    if (!this.timeHook) {
      if (!Number.isFinite(showMs)) return [];
      const hi = Number.isFinite(pcmDurationMs) ? pcmDurationMs : Infinity;
      return showMs >= minMediaMs - 1e-6 && showMs < hi - 1e-6 ? [showMs] : [];
    }
    const mod = this.boomMod;
    if (!mod) return [];
    const hook = this.timeHook as ((mediaMs: number) => number) & { segments?: readonly { mediaStartMs: number; mediaEndMs: number; resolve: (mediaMs: number) => number }[] };
    if (hook.segments?.length) {
      return mod.invertShowTimeMapAll(hook, showMs, pcmDurationMs, minMediaMs);
    }
    return mod.invertShowTimeMapAll((mediaMs) => this.resolveShowTimeMs(mediaMs), showMs, pcmDurationMs, minMediaMs);
  }

  /**
   * `H1` / `R4-M3` / `R8-M3`: inverse of `resolveShowTimeMs` — identity without a time-map hook, otherwise piecewise
   * monotonic inversion over `[minMediaMs, pcmDurationMs]` (`NaN` when the show time lies outside played segments).
   */
  showToMediaMs(showMs: number, pcmDurationMs: number, minMediaMs = 0): number {
    const matches = this.showToMediaMsAll(showMs, pcmDurationMs, minMediaMs);
    return matches.length > 0 ? matches[0] : NaN;
  }

  /** Last offline acoustic boom mix summary (`null` before any export with acoustics on). */
  getBoomMixReport(): BoomMixReport | null {
    return this.boomReport ? { ...this.boomReport } : null;
  }

  private fireworks(): FireworkSystem | undefined {
    return this.subsystems.get(AUTO_FIREWORKS) as FireworkSystem | undefined;
  }

  /** F3: advance the live boom scheduler on the authoritative show clock (silent unless a running context exists). */
  private updateLiveBooms(gated: boolean, showMs: number): void {
    const live = this.liveBooms;
    if (!live) return;
    const fireworks = this.fireworks();
    if (gated || !fireworks || !this.boomMod || !this.doc?.acoustics?.enabled) {
      live.update({ showMs, gated: true });
      return;
    }
    const bursts = fireworks.getShowBursts(this.schedule);
    if (!this.livePlan || this.livePlan.bursts !== bursts) this.livePlan = { bursts, plan: this.boomMod.planBooms(bursts, this.doc) };
    live.setPlan(this.livePlan.plan);
    live.update({ showMs, gated: false, master: this.frame.master });
  }

  /** Attach without queueing a separate prepare (the running `prepare` pass prepares it with the same document). */
  private attachAuto(subsystem: SpectacleSubsystem): void {
    this.subsystems.set(subsystem.id, subsystem);
    this.autoIds.add(subsystem.id);
    this.root.add(subsystem.group);
  }

  /**
   * FL11 / R6-M11: Derive required perspective far clip from explicit `environment.farClipM`, or for a Lagoon
   * waterfront environment omitting the optional field, compute a bounds-derived fallback covering the Lagoon
   * footprint + 520 m sky dome (`>= 690 m`).
   */
  private resolveEnvironmentFarClip(env: SpectacleDocument['environment']): number | undefined {
    if (!env) return undefined;
    if (typeof env.farClipM === 'number' && Number.isFinite(env.farClipM)) return env.farClipM;
    if (env.kind === 'lagoon-night') {
      const w = typeof env.widthM === 'number' && Number.isFinite(env.widthM) ? Math.max(40, env.widthM) : 180;
      const d = typeof env.depthM === 'number' && Number.isFinite(env.depthM) ? Math.max(40, env.depthM) : 120;
      return Math.min(SPECTACLE_FAR_CLIP_MAX_M, Math.max(690, Math.ceil(Math.hypot(w * 0.5, d) + 520)));
    }
    return undefined;
  }

  /**
   * Spectacle environments may extend the perspective far clip to (220, 1500] m (0 = not managed). The engine keeps
   * its own 220 m venue logic untouched; the runtime only RAISES `camera.far` back to the target each frame (camera
   * presets may lower it). The engine-owned value seen just before each raise is saved and restored on clear (only
   * if the far clip is still the value the runtime set), so authored-venue FOH far clips above 220 m survive.
   */
  private applyFarClip(farM: number | undefined): void {
    const want = typeof farM === 'number' && Number.isFinite(farM)
      ? Math.min(SPECTACLE_FAR_CLIP_MAX_M, Math.max(SPECTACLE_FAR_CLIP_DEFAULT_M, farM))
      : 0;
    const target = want > SPECTACLE_FAR_CLIP_DEFAULT_M ? want : 0;
    const camera = this.host.camera as THREE.PerspectiveCamera;
    // R15-L3: Only restore `camera.far` when the runtime actually raised it (`savedFarClipM !== null`); never
    // overwrite an engine-owned far clip (e.g. 690 m) back to 220 m when Lagoon did not modify the camera!
    if (this.farClipM && this.farClipM !== target && camera.isPerspectiveCamera && camera.far === this.farClipM && this.savedFarClipM !== null) {
      camera.far = this.savedFarClipM;
      camera.updateProjectionMatrix();
    }
    if (this.farClipM !== target) this.savedFarClipM = null;
    this.farClipM = target;
    this.syncFarClip();
  }

  private syncFarClip(): void {
    const camera = this.host.camera as THREE.PerspectiveCamera;
    if (this.farClipM && camera.isPerspectiveCamera && camera.far < this.farClipM) {
      this.savedFarClipM = camera.far;
      camera.far = this.farClipM;
      camera.updateProjectionMatrix();
    }
  }

  private master(): number {
    const m = this.host.spectacleMaster ?? 1;
    return Number.isFinite(m) ? Math.min(1, Math.max(0, m)) : 0;
  }

  private rebuildMarkers() {
    for (const child of [...this.markerGroup.children]) this.markerGroup.remove(child);
    if (this.host.spectacleEasy) return;
    for (const marker of placedMarkers(this.doc)) {
      const mesh = withExportRole(
        new THREE.Mesh(this.markerKit.geometry[marker.ref.kind], this.markerKit.material[marker.ref.kind]),
        'preview',
      );
      mesh.name = `spectacle-marker:${marker.ref.kind}:${marker.ref.id}`;
      mesh.position.set(marker.positionM[0], marker.positionM[1], marker.positionM[2]);
      mesh.rotation.set(marker.pitchDeg * (Math.PI / 180), marker.yawDeg * (Math.PI / 180), 0, 'YXZ');
      mesh.renderOrder = 2;
      mesh.userData.spectacleMarker = true;
      this.markerRefs.set(mesh, marker.ref);
      this.markerGroup.add(mesh);
    }
  }

  getMarkerRef(object: THREE.Object3D | null): SpectacleFixtureRef | null {
    for (let node = object; node; node = node.parent) {
      const ref = this.markerRefs.get(node);
      if (ref) return { ...ref };
    }
    return null;
  }

  pickMarker(ndcX: number, ndcY: number): SpectacleFixtureRef | null {
    if (this.disposed || !this.markerGroup.visible || !Number.isFinite(ndcX) || !Number.isFinite(ndcY)) return null;
    this.ndc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndc, this.host.camera);
    const hits = this.raycaster.intersectObjects(this.markerGroup.children, false);
    return hits.length > 0 ? this.getMarkerRef(hits[0].object) : null;
  }

  registerSubsystem(subsystem: SpectacleSubsystem): void {
    this.unregisterSubsystem(subsystem.id);
    this.subsystems.set(subsystem.id, subsystem);
    this.root.add(subsystem.group);
    if (this.doc) {
      const doc = this.doc;
      const run = async () => { await subsystem.prepare?.(doc, this.assets, { xr: Boolean(this.host.webXrLease) }); };
      this.pending = this.pending.then(run, run);
    }
  }

  unregisterSubsystem(id: string): void {
    const existing = this.subsystems.get(id);
    if (!existing) return;
    this.subsystems.delete(id);
    this.autoIds.delete(id);
    this.root.remove(existing.group);
    existing.dispose();
  }

  setAudioPrepHook(hook: SpectacleAudioPrepHook | null): void {
    this.audioHook = hook;
  }

  setTimeMapHook(hook: SpectacleTimeMapHook | null): void {
    this.timeHook = hook;
  }

  async prepareAudio(pcm: OfflinePcmTrack, options: BoomAudioPrepOptions = {}): Promise<void> {
    await this.audioHook?.(pcm);
    // F3: acoustic booms are mixed AFTER any analysis hook (LTC decode sees the untouched program audio), at the
    // track time of each boom's show time (`H1`: inverse time map + audio offset).
    if (this.doc?.acoustics?.enabled) this.acousticHook?.(pcm, options);
  }

  resolveShowTimeMs(nowMs: number): number {
    // R14-M4: An inactive/cleared runtime never applies a stale time map to show clock evaluation.
    if (!this.isActive()) return nowMs;
    const mapped = this.timeHook ? this.timeHook(nowMs) : nowMs;
    return Number.isFinite(mapped) ? mapped : nowMs;
  }

  // The engine's frame delta is accepted for interface stability but deliberately unused (`FL7`: time = show clock).
  evaluate(showClockMs: number, _frameDeltaSec: number, dark: boolean): void {
    if (this.disposed) return;
    const host = this.host;
    const master = this.master();
    const xr = Boolean(host.webXrLease);
    const offline = Boolean(host.offlineSession);
    const frame = this.frame;
    const clockMs = Number.isFinite(showClockMs) ? showClockMs : 0;
    frame.nowMs = clockMs;
    frame.showMs = this.resolveShowTimeMs(clockMs);
    frame.master = master;
    frame.flash = host.previewFlashState;
    frame.camera = host.camera;
    frame.tier = host.renderTier ?? 'high';
    frame.offline = offline;
    frame.xr = xr;
    this.syncFarClip();
    frame.blackedOut = isSpectacleBlackedOut(dark, false, master);
    this.blackedOut = frame.blackedOut;
    this.evaluations++;
    this.prepareFrameSchedule(frame);

    if (xr) {
      // `FL3`: the engine records the PREVIOUS XR frame's per-eye maximum (before `renderer.info.reset()`), which is
      // what the 165-call / 420k-triangle per-eye budget is defined against. Until one real measurement exists the
      // spectacle stays suppressed, so the first measured frame is the pure base scene for pre-draw admission.
      const eye = host.xrPerEyeStats;
      const measured = Boolean(eye && eye.calls > 0);
      if (!this.xrAdmitted) {
        // Re-admission after `prepare` subtracts what the spectacle itself drew last frame (0 when suppressed).
        const own = this.subsystems.size > 0 ? xrLevelCost(frame.xrLevel) : { drawCalls: 0, triangles: 0 };
        frame.xrLevel = measured
          ? this.xrGuard.admit(Math.max(0, eye!.calls - own.drawCalls), Math.max(0, eye!.tris - own.triangles))
          : 'suppressed';
        this.xrAdmitted = measured;
      } else if (measured) {
        frame.xrLevel = this.xrGuard.update(eye!.calls, eye!.tris);
      }
      for (const subsystem of this.subsystems.values()) subsystem.setXrLevel?.(frame.xrLevel);
    } else if (this.xrAdmitted || frame.xrLevel !== 0) {
      this.xrGuard.reset(0);
      this.xrAdmitted = false;
      frame.xrLevel = 0;
    }

    const suppressed = frame.blackedOut || (xr && frame.xrLevel === 'suppressed');
    enforceSpectacleBlackout(suppressed, this.subsystems.values(), this.markerGroup, !xr && !offline);
    if (this.venue) {
      if (frame.blackedOut) {
        this.venue.group.visible = false;
        this.venue.zeroEmission();
      } else {
        this.venue.group.visible = true;
      }
    }
    if (suppressed || offline) this.clearPreview(frame.blackedOut || offline);
    this.updateLiveBooms(suppressed || offline || xr, frame.showMs);
    if (frame.blackedOut) {
      this.crowdSpillLive = false;
      // Record the instant fall on the shared clock so the next rise still honours the refractory window.
      clearRoomFlashChannels(this.channels);
      this.governor.step(host.previewFlashState, this.channels, true);
      return;
    }
    if (suppressed) {
      this.crowdSpillLive = false;
      clearRoomFlashChannels(this.channels);
      if (this.venue) {
        const req = this.request;
        req.channel = this.venue.channel;
        req.r = req.g = req.b = 0;
        this.venue.evaluate(frame, req);
        const ch = this.channels[this.venue.channel];
        ch.r += req.r;
        ch.g += req.g;
        ch.b += req.b;
      }
      const res = this.governor.step(host.previewFlashState, this.channels, !this.venue);
      this.venue?.applyGain(res.gain);
      return;
    }

    clearRoomFlashChannels(this.channels);
    if (this.venue) {
      const req = this.request;
      req.channel = this.venue.channel;
      req.r = req.g = req.b = 0;
      this.venue.evaluate(frame, req);
      const ch = this.channels[this.venue.channel];
      ch.r += req.r;
      ch.g += req.g;
      ch.b += req.b;
    }
    for (const subsystem of this.subsystems.values()) {
      const req = this.request;
      req.channel = subsystem.channel;
      req.r = req.g = req.b = 0;
      subsystem.evaluate(frame, req);
      const channel = this.channels[subsystem.channel];
      channel.r += req.r;
      channel.g += req.g;
      channel.b += req.b;
    }
    const result = this.governor.step(host.previewFlashState, this.channels, false);
    this.venue?.applyGain(result.gain);
    for (const subsystem of this.subsystems.values()) subsystem.applyGain(result.gain);
    this.collectCrowdSpill();
  }

  /** F2: resolve programs at `frame.showMs`, publish the schedule view, preview triggers and the RX reader. */
  private prepareFrameSchedule(frame: SpectacleFrame): void {
    const doc = this.doc;
    const host = this.host;
    const programs = doc?.programs ?? [];
    const timeline = host.timeline;
    const cues = host.cues ?? [];
    const s = this.schedule;
    if (!programs.length || !timeline) {
      this.schedule = null;
    } else if (!s || s.timeline !== timeline || s.cues !== cues || s.programs !== programs) {
      this.schedule = Object.freeze({ timeline, cues, programs });
    }
    frame.schedule = this.schedule;
    frame.programs = this.schedule ? resolveActivePrograms(frame.showMs, timeline, cues, programs) : [];
    // Expire finished preview triggers on the preview clock (pure bookkeeping, no wall clock).
    const clock = host.previewFlashState.clockMs;
    const preview = this.preview;
    if (preview.pulses.length) preview.pulses = preview.pulses.filter((p) => clock - p.startClockMs < PREVIEW_PULSE_TTL_MS && clock >= p.startClockMs);
    if (preview.fireworks?.length) {
      preview.fireworks = preview.fireworks.filter((p) => clock - p.startClockMs < PREVIEW_FIREWORK_TTL_MS && clock >= p.startClockMs);
    }
    if (preview.program) {
      const duration = programs.find((p) => p.id === preview.program!.programId)?.durationMs ?? 0;
      if (clock - preview.program.startClockMs >= duration + 1000 || clock < preview.program.startClockMs) preview.program = null;
    }
    if (preview.drones) {
      const swarm = this.subsystems.get(AUTO_DRONES) as DroneSwarmSystem | undefined;
      const duration = swarm?.previewDurationMs(preview.drones.groupId) ?? 0;
      if (clock - preview.drones.startClockMs >= duration + 1000 || clock < preview.drones.startClockMs) preview.drones = null;
    }
    frame.preview = preview.program || preview.pulses.length || preview.fireworks?.length || preview.drones ? preview : null;
    const reader = host.readPreviewDmxSlot;
    frame.readDmx = this.rxPreview && !frame.offline && reader ? (universe: number, slot: number) => reader.call(host, universe, slot) : null;
  }

  private clearPreview(all: boolean): void {
    if (!all) return;
    this.preview.program = null;
    if (this.preview.pulses.length) this.preview.pulses = [];
    if (this.preview.fireworks?.length) this.preview.fireworks = [];
    this.preview.drones = null;
    this.frame.preview = null;
  }

  /** F2: sum every subsystem's governed 12-float warm spill lobes (flames) into the `[left, right]` crowd lobes. */
  private collectCrowdSpill(): void {
    const [left, right] = this.crowdSpill;
    let live = false;
    let wl = 0;
    let wr = 0;
    left.fill(0);
    right.fill(0);
    for (const subsystem of this.subsystems.values()) {
      const lobes = subsystem.getWarmSpillLobes?.();
      if (!lobes) continue;
      for (let side = 0; side < 2; side++) {
        const o = side * 6;
        const out = side ? right : left;
        const w = Math.max(lobes[o + 3], lobes[o + 4], lobes[o + 5]);
        if (!(w > 1e-6)) continue;
        live = true;
        for (let c = 0; c < 3; c++) out[c] += lobes[o + c] * w;
        for (let c = 3; c < 6; c++) out[c] += lobes[o + c];
        if (side) wr += w;
        else wl += w;
      }
    }
    if (wl > 1e-9) for (let c = 0; c < 3; c++) left[c] /= wl;
    if (wr > 1e-9) for (let c = 0; c < 3; c++) right[c] /= wr;
    this.crowdSpillLive = live;
  }

  getCrowdSpill(): readonly CrowdSpillLobe[] | null {
    return this.crowdSpillLive && !this.blackedOut && !this.disposed ? this.crowdSpill : null;
  }

  triggerPreviewProgram(programId: string | null): void {
    if (this.disposed || this.host.offlineSession) return;
    const known = programId !== null && (this.doc?.programs ?? []).some((p) => p.id === programId);
    this.preview.program = known ? { programId: programId!, startClockMs: this.host.previewFlashState.clockMs } : null;
  }

  triggerPreviewPulse(kind: 'flame' | 'fountain', targetId?: string, style: FountainDanceStyle = 'wave'): void {
    if (this.disposed || this.host.offlineSession || (kind !== 'flame' && kind !== 'fountain')) return;
    const startClockMs = this.host.previewFlashState.clockMs;
    const id = typeof targetId === 'string' && targetId ? targetId : null;
    this.preview.pulses = [
      ...this.preview.pulses.filter((p) => !(p.kind === kind && p.targetId === id)),
      { kind, targetId: id, startClockMs, style },
    ].slice(-16);
  }

  triggerPreviewDroneSwarm(groupId?: string): boolean {
    // Refused during blackout / offline export, like Test Launch (the swarm would never be shown).
    if (this.disposed || this.host.offlineSession || this.blackedOut) return false;
    const id = typeof groupId === 'string' && groupId ? groupId : null;
    const groups = this.doc?.droneGroups ?? [];
    if (!groups.length || (id !== null && !groups.some((g) => g.id === id))) return false;
    this.preview.drones = { groupId: id, startClockMs: this.host.previewFlashState.clockMs };
    return true;
  }

  getDroneGroupInfo(groupId: string): SpectacleDroneGroupInfo | null {
    if (this.disposed || typeof groupId !== 'string') return null;
    return (this.subsystems.get(AUTO_DRONES) as DroneSwarmSystem | undefined)?.getDroneGroupInfo(groupId) ?? null;
  }

  triggerPreviewFirework(rackId: string, options: SpectacleFireworkPreviewOptions = {}): boolean {
    // `L7`: refused during blackout (the shell would never be shown, so the click must not report success).
    if (this.disposed || this.host.offlineSession || this.blackedOut) return false;
    const rack = this.doc?.fireworkRacks?.find((r) => r.id === rackId);
    if (!rack) return false;
    const num = (v: number | undefined, lo: number, hi: number, fallback: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
    const family = options.family && FIREWORK_FAMILY_SET.has(options.family) ? options.family : 'peony';
    const rgb = (options.rgb ?? [1, 1, 1]).slice(0, 3).map((c) => num(c, 0, 1, 1)) as [number, number, number];
    const shot = {
      rackId, family, rgb,
      heightM: num(options.heightM, 5, 400, 90),
      caliberMm: num(options.caliberMm, 25, 300, 100),
      startClockMs: this.host.previewFlashState.clockMs,
    };
    this.preview.fireworks = [...(this.preview.fireworks ?? []), shot].slice(-PREVIEW_FIREWORK_MAX);
    this.schedulePreviewBoom(shot);
    return true;
  }

  /**
   * F3: the Test Launch boom, heard after lift + the speed-of-sound delay (live context only; audio only). `L7`: the
   * burst point, lift and caliber come from the SAME compiled preview shell the visual system draws (rack quaternion
   * and caliber rounding included).
   */
  private schedulePreviewBoom(shot: { rackId: string; family: string; rgb: [number, number, number]; heightM: number; caliberMm: number; startClockMs: number }): void {
    const mod = this.boomMod;
    const live = this.liveBooms;
    const doc = this.doc;
    const fireworks = this.fireworks();
    if (!mod || !live || !fireworks || !doc?.acoustics?.enabled || this.blackedOut || this.host.webXrLease) return;
    const burst = fireworks.previewBurst(shot as Parameters<FireworkSystem['previewBurst']>[0]);
    if (!burst) return;
    const listener = mod.listeningPosition(doc);
    const p = burst.burstM;
    const d = Math.hypot(p[0] - listener[0], p[1] - listener[1], p[2] - listener[2]);
    live.schedulePreview(
      mod.grainIndexFor(burst.family, burst.sizeM, burst.seed),
      mod.acousticGain(d),
      (burst.liftMs + mod.acousticDelayMs(d, doc.acoustics?.speedOfSoundMps)) / 1000,
      this.master(),
    );
  }

  setLiveAudioContext(context: unknown): void {
    const ctx = context && typeof context === 'object' && 'createBufferSource' in context ? (context as LiveBoomAudioContext) : null;
    if (ctx === this.liveContext) return;
    this.liveBooms?.dispose();
    this.liveBooms = null;
    this.livePlan = null;
    this.liveContext = ctx;
    if (ctx && this.boomMod && this.doc?.acoustics?.enabled) this.liveBooms = new this.boomMod.LiveBoomScheduler(ctx);
  }

  setRxPreviewEnabled(enabled: boolean): void {
    this.rxPreview = Boolean(enabled);
    // `M2`: toggling never fires on an edge nobody observed — every subsystem restarts from fresh RX state.
    this.clearSubsystemRx();
  }

  private clearSubsystemRx(): void {
    for (const subsystem of this.subsystems.values()) subsystem.clearRx?.();
  }

  isRxPreviewEnabled(): boolean {
    return this.rxPreview;
  }

  getSubsystem(id: string): SpectacleSubsystem | undefined {
    if (id === 'venue' && this.venue) return this.venue;
    return this.subsystems.get(id);
  }

  prewarmGovernor(rangeStartMs: number, fps: number): void {
    const rate = Number.isFinite(fps) && fps > 0 ? fps : 60;
    const stepMs = 1000 / rate;
    const ticks = Math.ceil((PREWARM_MS * rate) / 1000);
    const start = Number.isFinite(rangeStartMs) ? rangeStartMs : 0;
    const req: SpectacleFlashRequest = { channel: 'flames', r: 0, g: 0, b: 0 };
    const flash = this.host.previewFlashState;
    const master = this.master();
    // F2: hand subsystems the current schedule view so `sampleRaw` resolves programs before frame 0. `L1`: the frame
    // is marked offline first so prewarm never publishes the live RX reader or live preview triggers.
    this.frame.offline = true;
    this.frame.showMs = start;
    this.prepareFrameSchedule(this.frame);
    for (const subsystem of this.subsystems.values()) subsystem.setSchedule?.(this.schedule);
    // Offline sessions start the preview clock at 0; prewarm ticks land at negative times ending just before frame 0.
    this.governor.prewarm(ticks, stepMs, (tMs, channels) => {
      if (this.venue?.sampleRaw) {
        req.r = req.g = req.b = 0;
        this.venue.sampleRaw(start + tMs, req);
        const ch = channels[this.venue.channel];
        ch.r += req.r * master;
        ch.g += req.g * master;
        ch.b += req.b * master;
      }
      for (const subsystem of this.subsystems.values()) {
        if (!subsystem.sampleRaw) continue;
        req.r = req.g = req.b = 0;
        subsystem.sampleRaw(start + tMs, req);
        const channel = channels[subsystem.channel];
        channel.r += req.r * master;
        channel.g += req.g * master;
        channel.b += req.b * master;
      }
    }, flash.budgetClock, 0);
    if (flash.budgetClock.lastAdmittedRiseMs > flash.lastGlobalEdgeMs) flash.lastGlobalEdgeMs = flash.budgetClock.lastAdmittedRiseMs;
  }

  snapshotSession(): SpectacleSessionSnapshot {
    const subsystems: Record<string, unknown> = {};
    const subsystemVisible: Record<string, boolean> = {};
    for (const [id, subsystem] of this.subsystems) {
      if (subsystem.snapshot) subsystems[id] = subsystem.snapshot();
      subsystemVisible[id] = subsystem.group.visible;
    }
    return {
      governor: this.governor.snapshot(),
      subsystems,
      subsystemVisible,
      venue: this.venue?.snapshot?.() ?? null,
      venueVisible: this.venue ? this.venue.group.visible : null,
      blackedOut: this.blackedOut,
      frameBlackedOut: this.frame.blackedOut,
      markersVisible: this.markerGroup.visible,
      evaluations: this.evaluations,
    };
  }

  beginOfflineSession(): void {
    this.boomReport = null;
    this.governor.reset();
    this.xrGuard.reset(0);
    this.xrAdmitted = false;
    this.blackedOut = false;
    this.frame.blackedOut = false;
    this.markerGroup.visible = false;
    this.clearPreview(true);
    for (const subsystem of this.subsystems.values()) subsystem.reset?.();
  }

  restoreSession(snapshot: unknown): void {
    if (!snapshot || typeof snapshot !== 'object') return;
    const snap = snapshot as Partial<SpectacleSessionSnapshot>;
    this.governor.restore(snap.governor);
    for (const [id, state] of Object.entries(snap.subsystems ?? {})) this.subsystems.get(id)?.restore?.(state);
    for (const [id, vis] of Object.entries(snap.subsystemVisible ?? {})) {
      const sub = this.subsystems.get(id);
      if (sub && typeof vis === 'boolean') sub.group.visible = vis;
    }
    if (this.venue) {
      if (snap.venue !== undefined && snap.venue !== null) this.venue.restore?.(snap.venue);
      if (typeof snap.venueVisible === 'boolean') this.venue.group.visible = snap.venueVisible;
    }
    if (typeof snap.blackedOut === 'boolean') this.blackedOut = snap.blackedOut;
    if (typeof snap.frameBlackedOut === 'boolean') this.frame.blackedOut = snap.frameBlackedOut;
    this.markerGroup.visible = snap.markersVisible ?? true;
  }

  getStats(): SpectacleStats {
    let drawCalls = 0;
    let triangles = 0;
    for (const subsystem of this.subsystems.values()) {
      const cost = subsystem.getCost?.(this.frame.xrLevel);
      if (cost) {
        drawCalls += cost.drawCalls;
        triangles += cost.triangles;
      }
    }
    if (this.frame.xr && this.subsystems.size > 0) {
      const lite = xrLevelCost(this.frame.xrLevel);
      drawCalls = Math.min(drawCalls, lite.drawCalls);
      triangles = Math.min(triangles, lite.triangles);
    }
    const venueCost = this.venue?.getCost?.(this.frame.xrLevel);
    if (venueCost) {
      drawCalls += venueCost.drawCalls;
      triangles += venueCost.triangles;
    }
    const subsystemIds = [...this.subsystems.keys()];
    if (this.venue) subsystemIds.unshift('venue');
    const activePrograms = this.schedule
      ? resolveActivePrograms(this.frame.showMs, this.schedule.timeline, this.schedule.cues, this.schedule.programs)
        .map((p) => p.programId)
      : [];
    return {
      active: this.isActive(),
      fixtures: placedMarkers(this.doc).length,
      markers: this.markerGroup.children.length,
      markersVisible: this.markerGroup.visible && this.root.visible,
      subsystems: subsystemIds,
      activePrograms,
      drawCalls,
      triangles,
      governorGain: this.governor.result.gain,
      blackedOut: this.blackedOut,
      xrLevel: this.frame.xrLevel,
      evaluations: this.evaluations,
      prepared: this.prepared,
      hydratedDrones: (this.subsystems.get(AUTO_DRONES) as { hydratedDroneCount?: number } | undefined)?.hydratedDroneCount ?? 0,
      drawnDrones: (this.subsystems.get(AUTO_DRONES) as { drawnDroneCount?: number } | undefined)?.drawnDroneCount ?? 0,
    };
  }

  showXrBaseVenue(): () => void {
    const venue = this.venue;
    const venueVisible = venue?.group.visible;
    const previousXrGeometry = venue?.setXrGeometry(true);
    if (venue) venue.group.visible = true;
    const hidden = this.root.children.filter(child => child !== venue?.group && child.visible);
    for (const child of hidden) child.visible = false;
    return () => {
      for (const child of hidden) child.visible = true;
      if (venue && previousXrGeometry !== undefined) {
        venue.setXrGeometry(previousXrGeometry);
        venue.group.visible = Boolean(venueVisible);
      }
    };
  }

  getGroup(): THREE.Group {
    return this.root;
  }

  registerTestStubEmitter(options: SpectacleTestStubOptions = {}): SpectacleTestStub {
    const id = `stub-${++this.stubCount}`;
    const stub = new StubEmitter(id, options.channel ?? 'fireworks', options);
    this.registerSubsystem(stub);
    return {
      id,
      mesh: stub.mesh,
      setIntensity: (value: number) => stub.setIntensity(value),
      dispose: () => this.unregisterSubsystem(id),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // `M3`: detach the (shared, page-level) AudioContext so this runtime never holds it after teardown.
    this.setLiveAudioContext(null);
    this.acousticHook = null;
    for (const id of [...this.subsystems.keys()]) this.unregisterSubsystem(id);
    if (this.venue) {
      this.root.remove(this.venue.group);
      this.venue.dispose();
      this.venue = null;
    }
    this.applyFarClip(undefined);
    this.root.removeFromParent();
    for (const geometry of Object.values(this.markerKit.geometry)) geometry.dispose();
    for (const material of Object.values(this.markerKit.material)) material.dispose();
    this.markerGroup.clear();
    this.doc = null;
    this.assets?.release();
    this.assets = null;
  }
}

export function createSpectacleRuntime(host: SpectacleHostBridge): SpectacleRuntime {
  return new SpectacleRuntimeImpl(host);
}
