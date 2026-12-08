import type * as THREE from 'three';
import type { AssetBundleReference } from '../../data/bundleAssets';
import type { OfflinePcmTrack } from '../../capture/offlineAudio';
import type { PreviewFlashState } from '../../engine/previewFlash';
import type { SpectacleDocument, SpectacleFixtureRef } from '../../types/spectacleTypes';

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
}

export interface SpectacleCost {
  drawCalls: number;
  triangles: number;
}

export interface SpectacleSubsystem {
  readonly id: string;
  readonly channel: SpectacleFlashChannel;
  readonly group: THREE.Object3D;
  prepare?(doc: SpectacleDocument, assets: AssetBundleReference | null): Promise<void> | void;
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
  dispose(): void;
}

export interface SpectacleSessionSnapshot {
  governor: unknown;
  subsystems: Record<string, unknown>;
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
  readonly renderTier?: string;
  readonly webXrLease?: boolean;
  readonly offlineSession?: boolean;
  /** Previous XR frame's per-eye max cost, captured before `renderer.info.reset()` (`FL3`). */
  readonly xrPerEyeStats?: SpectacleXrEyeStats;
  /** Authoritative live show playhead (`FL6`); 0 when no take is loaded. */
  readonly showPlayheadMs?: number;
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
  drawCalls: number;
  triangles: number;
  governorGain: number;
  blackedOut: boolean;
  xrLevel: SpectacleXrLevel;
  evaluations: number;
  prepared: number;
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
  prepareAudio(pcm: OfflinePcmTrack): Promise<void>;
  resolveShowTimeMs(nowMs: number): number;
  prewarmGovernor(rangeStartMs: number, fps: number): void;
  snapshotSession(): SpectacleSessionSnapshot;
  beginOfflineSession(): void;
  restoreSession(snapshot: unknown): void;
  getStats(): SpectacleStats;
  getGroup(): THREE.Group;
  getMarkerRef(object: THREE.Object3D | null): SpectacleFixtureRef | null;
  /** Raycast the visible Studio placement markers at normalized device coordinates (`-1..1`). */
  pickMarker(ndcX: number, ndcY: number): SpectacleFixtureRef | null;
  registerTestStubEmitter(options?: SpectacleTestStubOptions): SpectacleTestStub;
  dispose(): void;
}
