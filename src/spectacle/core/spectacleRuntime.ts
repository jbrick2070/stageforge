import * as THREE from 'three';
import type { AssetBundleReference } from '../../data/bundleAssets';
import type { OfflinePcmTrack } from '../../capture/offlineAudio';
import { withExportRole } from '../../engine/exportRole';
import type { SpectacleDocument, SpectacleFixtureKind, SpectacleFixtureRef, SpectacleVec3 } from '../../types/spectacleTypes';
import { enforceSpectacleBlackout, isSpectacleBlackedOut } from './blackoutGate';
import {
  clearRoomFlashChannels,
  createRoomFlashChannels,
  RoomFlashGovernor,
  SPECTACLE_EDGE_THRESHOLD,
  type RoomFlashChannels,
} from './roomFlashGovernor';
import type {
  SpectacleAudioPrepHook,
  SpectacleFlashRequest,
  SpectacleFrame,
  SpectacleHostBridge,
  SpectacleRuntime,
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
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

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
    return !this.disposed && (hasContent(this.doc) || this.subsystems.size > 0);
  }

  isEmitting(): boolean {
    if (this.disposed || this.blackedOut || this.subsystems.size === 0) return false;
    const r = this.governor.result;
    return Math.max(r.rawR, r.rawG, r.rawB) > SPECTACLE_EDGE_THRESHOLD;
  }

  prepare(doc: SpectacleDocument | null = null, assets: AssetBundleReference | null = null): Promise<void> {
    if (this.disposed) return this.pending;
    // New content during XR is re-admitted against the measured base scene before it draws (`FL3`).
    this.xrAdmitted = false;
    this.doc = doc;
    this.assets = assets;
    this.applyFarClip(doc?.environment?.farClipM);
    this.rebuildMarkers();
    const subsystems = [...this.subsystems.values()];
    const run = async () => {
      if (doc) for (const subsystem of subsystems) await subsystem.prepare?.(doc, assets);
      this.prepared++;
    };
    this.pending = this.pending.then(run, run);
    return this.pending;
  }

  ready(): Promise<void> {
    return this.pending;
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
    if (this.farClipM && this.farClipM !== target && camera.isPerspectiveCamera && camera.far === this.farClipM) {
      camera.far = this.savedFarClipM ?? SPECTACLE_FAR_CLIP_DEFAULT_M;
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
      const run = async () => { await subsystem.prepare?.(doc, this.assets); };
      this.pending = this.pending.then(run, run);
    }
  }

  unregisterSubsystem(id: string): void {
    const existing = this.subsystems.get(id);
    if (!existing) return;
    this.subsystems.delete(id);
    this.root.remove(existing.group);
    existing.dispose();
  }

  setAudioPrepHook(hook: SpectacleAudioPrepHook | null): void {
    this.audioHook = hook;
  }

  setTimeMapHook(hook: SpectacleTimeMapHook | null): void {
    this.timeHook = hook;
  }

  async prepareAudio(pcm: OfflinePcmTrack): Promise<void> {
    await this.audioHook?.(pcm);
  }

  resolveShowTimeMs(nowMs: number): number {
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
    if (suppressed) {
      // Record the instant fall on the shared clock so the next rise still honours the refractory window.
      clearRoomFlashChannels(this.channels);
      this.governor.step(host.previewFlashState, this.channels, true);
      return;
    }

    clearRoomFlashChannels(this.channels);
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
    for (const subsystem of this.subsystems.values()) subsystem.applyGain(result.gain);
  }

  prewarmGovernor(rangeStartMs: number, fps: number): void {
    const rate = Number.isFinite(fps) && fps > 0 ? fps : 60;
    const stepMs = 1000 / rate;
    const ticks = Math.ceil((PREWARM_MS * rate) / 1000);
    const start = Number.isFinite(rangeStartMs) ? rangeStartMs : 0;
    const req: SpectacleFlashRequest = { channel: 'flames', r: 0, g: 0, b: 0 };
    const flash = this.host.previewFlashState;
    const master = this.master();
    // Offline sessions start the preview clock at 0; prewarm ticks land at negative times ending just before frame 0.
    this.governor.prewarm(ticks, stepMs, (tMs, channels) => {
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
    for (const [id, subsystem] of this.subsystems) if (subsystem.snapshot) subsystems[id] = subsystem.snapshot();
    return { governor: this.governor.snapshot(), subsystems, markersVisible: this.markerGroup.visible, evaluations: this.evaluations };
  }

  beginOfflineSession(): void {
    this.governor.reset();
    this.xrGuard.reset(0);
    this.xrAdmitted = false;
    this.markerGroup.visible = false;
    for (const subsystem of this.subsystems.values()) subsystem.reset?.();
  }

  restoreSession(snapshot: unknown): void {
    if (!snapshot || typeof snapshot !== 'object') return;
    const snap = snapshot as Partial<SpectacleSessionSnapshot>;
    this.governor.restore(snap.governor);
    for (const [id, state] of Object.entries(snap.subsystems ?? {})) this.subsystems.get(id)?.restore?.(state);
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
    return {
      active: this.isActive(),
      fixtures: placedMarkers(this.doc).length,
      markers: this.markerGroup.children.length,
      markersVisible: this.markerGroup.visible && this.root.visible,
      subsystems: [...this.subsystems.keys()],
      drawCalls,
      triangles,
      governorGain: this.governor.result.gain,
      blackedOut: this.blackedOut,
      xrLevel: this.frame.xrLevel,
      evaluations: this.evaluations,
      prepared: this.prepared,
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
    for (const id of [...this.subsystems.keys()]) this.unregisterSubsystem(id);
    this.applyFarClip(undefined);
    this.root.removeFromParent();
    for (const geometry of Object.values(this.markerKit.geometry)) geometry.dispose();
    for (const material of Object.values(this.markerKit.material)) material.dispose();
    this.markerGroup.clear();
    this.doc = null;
    this.assets = null;
  }
}

export function createSpectacleRuntime(host: SpectacleHostBridge): SpectacleRuntime {
  return new SpectacleRuntimeImpl(host);
}
