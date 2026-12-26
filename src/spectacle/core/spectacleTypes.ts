import type * as THREE from 'three';
import type { AssetBundleReference } from '../../data/bundleAssets';
import type { OfflinePcmTrack } from '../../capture/offlineAudio';
import type { PreviewFlashState } from '../../engine/previewFlash';
import type { ShowTimeline } from '../../data/showFile';
import type { ShowCue } from '../../types/show';
import type { FireworkFamily, SpectacleDocument, SpectacleFixtureRef, SpectacleProgram, SpectacleRgb } from '../../types/spectacleTypes';
import type { ActiveSpectacleProgram } from './programScheduler';

/**
 * Wave F shared lazy spectacle core contracts (`src/spectacle/core/**`, `0 B` in startup closures).
 * F2 (flames), F3 (fountains + underwater light), F4 (fireworks) and F6 (drones) plug in as `SpectacleSubsystem`s.
 * VIRTUAL PREVIEW ONLY — no subsystem may reach DMX, Art-Net/sACN/OSC/MTC output, desktop send IPC or device APIs.
 */

/** XR-lite admission level: L0 (richest) .. L4 (leanest), or fully suppressed. */
export type SpectacleXrLevel = 0 | 1 | 2 | 3 | 4 | 'suppressed';

/** Room flash channels summed by the single room governor (`FL5`). */
export type SpectacleFlashChannel = 'flames' | 'fireworks' | 'drones' | 'waterLights';

/** One subsystem's raw (pre-governor) linear-RGB room light contribution for this frame. */
export interface SpectacleFlashRequest {
  channel: SpectacleFlashChannel;
  r: number;
  g: number;
  b: number;
}

/** F2: the seven fountain dance styles (schema `unison` maps to `all-high`; the rest are Studio preview styles). */
export type FountainDanceStyle = 'wave' | 'chase' | 'pulse' | 'breathe' | 'shoot' | 'fan-sweep' | 'all-high';

/** F2 Studio test-fire pulse, anchored on the engine preview clock (`frame.flash.clockMs`), never wall-clock. */
export interface SpectaclePreviewPulse {
  kind: 'flame' | 'fountain';
  /** `null` = every flame / fountain. */
  targetId: string | null;
  startClockMs: number;
  style: FountainDanceStyle;
}

/** F3 Studio "Test Launch" shell on a rack, anchored on the preview clock (never wall-clock). */
export interface SpectacleFireworkPreviewShot {
  rackId: string;
  family: FireworkFamily;
  rgb: SpectacleRgb;
  heightM: number;
  caliberMm: number;
  startClockMs: number;
}

/** F3 Test Launch options (defaults: peony, white, 90 m, 100 mm). */
export interface SpectacleFireworkPreviewOptions {
  family?: FireworkFamily;
  rgb?: SpectacleRgb;
  heightM?: number;
  caliberMm?: number;
}

/** F2 Studio preview triggers (auto-cleared on blackout and offline export). */
export interface SpectaclePreviewState {
  program: { programId: string; startClockMs: number } | null;
  pulses: SpectaclePreviewPulse[];
  /** F3 Test Launch shells (auto-cleared on blackout and offline export). */
  fireworks?: SpectacleFireworkPreviewShot[];
  /** F4 "Preview Swarm": a group (`null` = every group) flies its trajectory from 0 on the preview clock. */
  drones?: { groupId: string | null; startClockMs: number } | null;
}

/** F2 read-only schedule view so subsystems can resolve programs at OTHER show times (valve-lag history). */
export interface SpectacleScheduleView {
  readonly timeline: ShowTimeline | undefined;
  readonly cues: readonly ShowCue[];
  readonly programs: readonly SpectacleProgram[];
}

/** F2 read-only DMX/sACN RX preview reader (`0..1`); `null` when RX preview is off (the default). ZERO TX. */
export type SpectacleDmxSlotReader = (universe: number, slot: number) => number;

export interface SpectacleFrame {
  /** Authoritative show clock the engine feeds (live: take playhead; offline: exact media time). */
  nowMs: number;
  // No `dtSec` (`FL7`): subsystems are pure functions of `showMs`, so they cannot integrate frame deltas.
  /** Authoritative show time after any time-map hook (LTC chase, offline range start). */
  showMs: number;
  /** `blackoutActive || darkOpening || master <= 0.001` (`FL4`). */
  blackedOut: boolean;
  master: number;
  flash: PreviewFlashState;
  camera: THREE.Camera;
  tier: string;
  offline: boolean;
  xr: boolean;
  xrLevel: SpectacleXrLevel;
  /** F2: programs running at `showMs` (`resolveActivePrograms` over the take timeline + cue bindings). */
  programs?: readonly ActiveSpectacleProgram[];
  /** F2: schedule view for resolving programs at other show times (`null` when no timeline / programs). */
  schedule?: SpectacleScheduleView | null;
  /** F2: Studio preview triggers (`null` during offline export and blackout). */
  preview?: SpectaclePreviewState | null;
  /** F2: read-only RX preview reader, present ONLY when RX preview is enabled. */
  readDmx?: SpectacleDmxSlotReader | null;
}

export interface SpectacleCost {
  drawCalls: number;
  triangles: number;
}

export interface SpectacleSubsystem {
  readonly id: string;
  readonly channel: SpectacleFlashChannel;
  readonly group: THREE.Object3D;
  /** `options.xr`: the host is inside a WebXR session (F4 `M4`: oversize assets are not decoded). */
  prepare?(doc: SpectacleDocument, assets: AssetBundleReference | null, options?: { xr?: boolean }): Promise<void> | void;
  /** Write this frame's raw linear-RGB room contribution into `out` (before the room governor). */
  evaluate(frame: SpectacleFrame, out: SpectacleFlashRequest): void;
  /** Deterministic raw contribution at a show time (offline governor prewarm). */
  sampleRaw?(showMs: number, out: SpectacleFlashRequest): void;
  /** Apply `master * governorGain` to every emissive output. */
  applyGain(gain: number): void;
  /** Force zero emission (blackout gate). */
  zeroEmission(): void;
  setXrLevel?(level: SpectacleXrLevel): void;
  getCost?(level: SpectacleXrLevel): SpectacleCost;
  snapshot?(): unknown;
  restore?(snapshot: unknown): void;
  reset?(): void;
  /** F2 (`M2`): drop RX preview interlock / history state (RX toggled, new document). */
  clearRx?(): void;
  /** F2: schedule view for `sampleRaw` (offline governor prewarm runs before the first evaluated frame). */
  setSchedule?(schedule: SpectacleScheduleView | null): void;
  /** F2 (`FL12`): governed `[lx,ly,lz,lr,lg,lb, rx,ry,rz,rr,rg,rb]` warm spill lobes for crowd lighting, or `null`. */
  getWarmSpillLobes?(): readonly number[] | null;
  dispose(): void;
}

export interface SpectacleSessionSnapshot {
  governor: unknown;
  subsystems: Record<string, unknown>;
  subsystemVisible?: Record<string, boolean>;
  venue?: unknown;
  venueVisible?: boolean | null;
  blackedOut?: boolean;
  frameBlackedOut?: boolean;
  markersVisible: boolean;
  evaluations: number;
}

/** Previous XR frame's per-eye maximum draw calls / triangles (never stereo totals, never post-reset zeros). */
export interface SpectacleXrEyeStats {
  readonly calls: number;
  readonly tris: number;
}

/**
 * NARROW frozen engine facade the runtime reads (`FL1`), built engine-side by `src/engine/spectacleHost.ts`.
 * It exposes ONLY these read paths: no engine methods, no output buffers, no network/desktop senders.
 */
export interface SpectacleHostBridge {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  readonly previewFlashState: PreviewFlashState;
  /** Master fader `0..1`; `undefined` = 1 (the engine declares it without an initializer). */
  readonly spectacleMaster?: number;
  readonly spectacleEasy?: boolean;
  readonly renderTier?: string;
  readonly webXrLease?: boolean;
  readonly xrShowMode?: boolean;
  readonly offlineSession?: boolean;
  /** Previous XR frame's per-eye max cost, captured before `renderer.info.reset()` (`FL3`). */
  readonly xrPerEyeStats?: SpectacleXrEyeStats;
  /** Authoritative live show playhead (`FL6`); 0 when no take is loaded. */
  readonly showPlayheadMs?: number;
  /** F2: the take timeline (read-only) the program scheduler resolves against. */
  readonly timeline?: ShowTimeline;
  /** F2: the cue list (read-only) whose `cue.spectacle` bindings timeline events fire. */
  readonly cues?: readonly ShowCue[];
  /**
   * F2: read ONE slot (`1..512`) of the EXISTING live DMX RX input buffer as `0..1` (0 when no live input). Read-only:
   * it never writes any buffer and never transmits; the runtime calls it only while RX preview is enabled.
   */
  readPreviewDmxSlot?(universe: number, slot: number): number;
}

/** F5 hook: analyze program audio (for example an LTC channel) before offline frame 0. */
export type SpectacleAudioPrepHook = (pcm: OfflinePcmTrack) => Promise<void> | void;

/** F5 hook: map engine/media time to authoritative show time (LTC chase, offline range offsets). */
export type SpectacleTimeMapHook = (nowMs: number) => number;

export interface SpectacleStats {
  active: boolean;
  fixtures: number;
  markers: number;
  markersVisible: boolean;
  subsystems: string[];
  activePrograms: string[];
  drawCalls: number;
  triangles: number;
  governorGain: number;
  blackedOut: boolean;
  xrLevel: SpectacleXrLevel;
  evaluations: number;
  prepared: number;
  hydratedDrones?: number;
  drawnDrones?: number;
}

export interface SpectacleTestStubOptions {
  channel?: SpectacleFlashChannel;
  rgb?: [number, number, number];
  intensity?: number;
  positionM?: [number, number, number];
  sizeM?: number;
  /** Raw strobe frequency for governor tests (0 = steady). */
  strobeHz?: number;
}

export interface SpectacleTestStub {
  readonly id: string;
  readonly mesh: THREE.Mesh;
  setIntensity(value: number): void;
  dispose(): void;
}

export interface SpectacleRuntime {
  isActive(): boolean;
  /** True only while at least one subsystem actually emits room light above the edge threshold (`FL5`). */
  isEmitting(): boolean;
  prepare(doc?: SpectacleDocument | null, assets?: AssetBundleReference | null): Promise<void>;
  /**
   * Called once per engine frame after the optics emitters. `showClockMs` is the AUTHORITATIVE show clock
   * (live: the take playhead; offline: exact media time), never wall-clock. `dark` = `blackoutActive || darkOpening`.
   */
  evaluate(showClockMs: number, frameDeltaSec: number, dark: boolean): void;
  ready(): Promise<void>;
  registerSubsystem(subsystem: SpectacleSubsystem): void;
  unregisterSubsystem(id: string): void;
  setAudioPrepHook(hook: SpectacleAudioPrepHook | null): void;
  setTimeMapHook(hook: SpectacleTimeMapHook | null): void;
  /** `H1`: `audioOffsetMs` = track time − media time (the offline analyzer's convention, default 0). */
  prepareAudio(pcm: OfflinePcmTrack, options?: { audioOffsetMs?: number }): Promise<void>;
  resolveShowTimeMs(nowMs: number): number;
  prewarmGovernor(rangeStartMs: number, fps: number): void;
  snapshotSession(): SpectacleSessionSnapshot;
  beginOfflineSession(): void;
  restoreSession(snapshot: unknown): void;
  getStats(): SpectacleStats;
  getGroup(): THREE.Group;
  /** Temporarily match the XR base frame used for spectacle's own admission. */
  showXrBaseVenue(): () => void;
  getMarkerRef(object: THREE.Object3D | null): SpectacleFixtureRef | null;
  /** Raycast the visible Studio placement markers at normalized device coordinates (`-1..1`). */
  pickMarker(ndcX: number, ndcY: number): SpectacleFixtureRef | null;
  registerTestStubEmitter(options?: SpectacleTestStubOptions): SpectacleTestStub;
  /** F2 (`FL12`): governed left/right warm flame spill for `crowdLighting` (`null` when nothing emits / blackout). */
  getCrowdSpill(): readonly import('../../engine/crowdLighting').CrowdSpillLobe[] | null;
  /** F2: Studio test-run a program from its start on the preview clock (`null` stops it). */
  triggerPreviewProgram(programId: string | null): void;
  /** F2: Studio test-fire a flame burst / fountain dance (all targets when `targetId` is omitted). */
  triggerPreviewPulse(kind: 'flame' | 'fountain', targetId?: string, style?: FountainDanceStyle): void;
  /** F2: enable the read-only DMX/sACN RX preview bindings (OFF by default; ZERO TX). */
  setRxPreviewEnabled(enabled: boolean): void;
  isRxPreviewEnabled(): boolean;
  /** F3: Studio "Test Launch" one shell from a rack on the preview clock (`false` when the rack is unknown). */
  triggerPreviewFirework(rackId: string, options?: SpectacleFireworkPreviewOptions): boolean;
  /** F4: Studio "Preview Swarm" — fly a drone group (all groups when omitted) from 0 on the preview clock. */
  triggerPreviewDroneSwarm?(groupId?: string): boolean;
  /** F4 (`M6`): diagnostics of one drone group (`null` when unknown / drones not loaded). */
  getDroneGroupInfo?(groupId: string): import('../../types/spectacleTypes').SpectacleDroneGroupInfo | null;
  /**
   * F3: hand the runtime a user-gesture-created `AudioContext` for the live acoustic boom scheduler (`null` detaches).
   * Booms only ever play on a running context and never on blackout, offline export or in XR.
   */
  setLiveAudioContext(context: unknown): void;
  /** F2 diagnostics: a registered subsystem by id (tests / Studio). */
  getSubsystem(id: string): SpectacleSubsystem | undefined;
  getBoomMixReport?(): { enabled: boolean; booms: number; mixed: number; droppedOutOfRange: number; bankBytes: number } | null;
  dispose(): void;
}
