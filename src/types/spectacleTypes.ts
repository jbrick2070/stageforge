/**
 * Wave F (Show v24) spectacle document types — pure type-only definitions.
 *
 * The spectacle layer is a VIRTUAL PREVIEW and never a firing, ignition, valve or flight-control
 * system. These shapes mirror `show-v24.schema.json` `$defs/sf*` exactly; cross-field rules live in
 * `src/data/spectacleSemantics.ts`.
 */

export type SpectacleVec3 = [number, number, number];
export type SpectacleRgb = [number, number, number];
export type SpectacleRgbw = [number, number, number, number];
export type SpectacleQuaternion = [number, number, number, number];

export interface SpectacleEnvironment {
  kind: 'lagoon-night';
  seed?: number;
  widthM: number;
  depthM: number;
  waterLevelM: number;
  listeningPositionM?: SpectacleVec3;
  farClipM?: number;
}

export type FlameKind = 'projector' | 'bar';
export type FlamePalette = 'natural' | 'warm' | 'blue' | 'green';

export interface SpectacleFlame {
  id: string;
  label?: string;
  kind: FlameKind;
  positionM: SpectacleVec3;
  yawDeg: number;
  pitchDeg: number;
  nozzleCount: number;
  lengthM: number;
  maxHeightM: number;
  radiusM: number;
  palette: FlamePalette;
  kelvin?: number;
}

export type FountainKind = 'arc' | 'shooter' | 'mist' | 'fan';

export interface SpectacleFountain {
  id: string;
  label?: string;
  kind: FountainKind;
  positionM: SpectacleVec3;
  yawDeg: number;
  pitchDeg: number;
  maxHeightM: number;
  fanCount?: number;
  valveLagMs?: number;
  waterLightIds?: string[];
}

export interface SpectacleWaterLight {
  id: string;
  label?: string;
  positionM: SpectacleVec3;
  yawDeg: number;
  pitchDeg: number;
  coneHalfAngleDeg: number;
  rgbw: SpectacleRgbw;
  intensity: number;
}

export interface SpectacleRack {
  id: string;
  label?: string;
  positionM: SpectacleVec3;
  quaternion: SpectacleQuaternion;
}

export type DroneFormationShape = 'grid' | 'ring' | 'sphere' | 'heart' | 'star' | 'arch' | 'text';

export interface SpectacleFormationKey {
  atMs: number;
  shape: DroneFormationShape;
  text?: string;
  centerM: SpectacleVec3;
  sizeM: number;
  yawDeg: number;
  transitionMs: number;
  rgb: SpectacleRgb;
}

export interface SpectacleFormation {
  algorithm: 'sf-formations-1';
  seed: number;
  keys: SpectacleFormationKey[];
}

export interface SpectacleDroneGroup {
  id: string;
  label?: string;
  count: number;
  source: 'procedural' | 'asset';
  assetId?: string;
  originM: SpectacleVec3;
  yawDeg: number;
  scale: number;
  minClearanceM: number;
  startMs: number;
  formation?: SpectacleFormation;
}

export interface SpectacleTrajectoryAsset {
  id: string;
  role: 'drone-trajectory';
  sha256: string;
  bytes: number;
  format: 'sf-trajectory';
  version: 1;
  droneCount: number;
  durationMs: number;
}

export interface SpectacleLevelKey {
  atMs: number;
  level: number;
}

export interface SpectacleFlameTrack {
  flameId: string;
  keys: SpectacleLevelKey[];
}

export interface SpectacleFountainTrack {
  fountainId: string;
  keys: SpectacleLevelKey[];
}

export type FountainPatternKind = 'unison' | 'chase' | 'wave' | 'pulse';

export interface SpectacleFountainPattern {
  id: string;
  label?: string;
  pattern: FountainPatternKind;
  fountainIds: string[];
  startMs: number;
  durationMs: number;
  periodMs: number;
  level: number;
}

export interface SpectacleWaterLightKey {
  atMs: number;
  rgbw: SpectacleRgbw;
  intensity: number;
}

export interface SpectacleWaterLightTrack {
  waterLightId: string;
  keys: SpectacleWaterLightKey[];
}

export type FireworkFamily =
  | 'peony' | 'chrysanthemum' | 'willow' | 'brocade' | 'crossette' | 'mine' | 'comet' | 'ring' | 'palm';

export interface SpectacleFireworkEvent {
  id: string;
  rackId: string;
  family: FireworkFamily;
  launchMs: number;
  burstMs: number;
  direction: SpectacleVec3;
  burstHeightM: number;
  sizeM: number;
  rgb: SpectacleRgb;
  seed?: number;
}

export interface SpectacleDroneKey {
  atMs: number;
  brightness: number;
}

export interface SpectacleDroneTrack {
  droneGroupId: string;
  startIndex: number;
  count: number;
  trajectoryAssetId?: string;
  keys: SpectacleDroneKey[];
}

export interface SpectacleProgram {
  id: string;
  label?: string;
  durationMs: number;
  flameTracks?: SpectacleFlameTrack[];
  fountainTracks?: SpectacleFountainTrack[];
  fountainPatterns?: SpectacleFountainPattern[];
  waterLightTracks?: SpectacleWaterLightTrack[];
  fireworkEvents?: SpectacleFireworkEvent[];
  droneTracks?: SpectacleDroneTrack[];
}

export type SpectaclePreviewParameter = 'flameFire' | 'fountainHeight' | 'waterLightRgbw';

export interface SpectaclePreviewBinding {
  id: string;
  parameter: SpectaclePreviewParameter;
  targetId: string;
  universe: number;
  slot: number;
  armSlot?: number;
  threshold: number;
  hysteresis: number;
}

export interface SpectacleProgramStart {
  programId: string;
  offsetMs: number;
}

/** Optional cue / timeline-event binding (`cue.spectacle`, `event.spectacle`). */
export interface SpectacleBinding {
  starts?: SpectacleProgramStart[];
  stops?: string[];
}

export interface SpectacleAcoustics {
  enabled: boolean;
  speedOfSoundMps: number;
}

export interface SpectacleDocument {
  mode: 'preview-only';
  version: 1;
  seed: number;
  environment?: SpectacleEnvironment;
  flames?: SpectacleFlame[];
  fountains?: SpectacleFountain[];
  waterLights?: SpectacleWaterLight[];
  fireworkRacks?: SpectacleRack[];
  droneGroups?: SpectacleDroneGroup[];
  programs?: SpectacleProgram[];
  assets?: SpectacleTrajectoryAsset[];
  previewBindings?: SpectaclePreviewBinding[];
  acoustics?: SpectacleAcoustics;
}

export type AudioLtcFrameRate = 24 | 25 | 29.97 | 30;

export interface AudioLtcConfig {
  source: 'program-audio-channel' | 'external-input';
  channel: number;
  frameRate: AudioLtcFrameRate;
  latencyCompensationMs?: number;
}

export type SpectacleFixtureKind = 'flame' | 'fountain' | 'waterLight' | 'fireworkRack' | 'droneGroup';

/** Stable reference to one placed spectacle fixture (UI selection, 3D gizmo, inspector). */
export interface SpectacleFixtureRef {
  kind: SpectacleFixtureKind;
  id: string;
}

/** Root show-file spectacle pair carried by App, history, recovery and save paths. */
export interface SpectacleShowFields {
  spectacle?: SpectacleDocument;
  audioLtc?: AudioLtcConfig;
}

/** Runtime status the Spectacle tab shows (plus the engine gizmo's current target key, `null` when detached). */
export interface SpectaclePanelStats {
  active: boolean;
  fixtures: number;
  markers: number;
  governorGain: number;
  gizmoKey: string | null;
}

/**
 * NARROW frozen engine facade the lazy Spectacle tab drives (`FL1`), built by `src/engine/spectaclePanelEngine.ts`.
 * Exactly these calls (F1 five + F2 preview triggers / RX preview toggle); the panel never holds the engine (or its
 * output senders).
 */
export interface SpectaclePanelEngine {
  getSpectacleMaster(): number;
  setSpectacleMaster(level: number): void;
  getSpectacleStats(): SpectaclePanelStats | null;
  setTransformGizmo(
    mode: import('../data/viewportTransform').GizmoMode | null,
    pose: import('../data/viewportTransform').GizmoStartPose | null,
    caps: import('../data/viewportTransform').GizmoCapabilities | null,
    docRevision: number,
  ): boolean;
  /** Detach the transform gizmo ONLY if it is currently attached to `organizationKey` (`L1`). */
  detachTransformGizmoIfTarget(organizationKey: string): void;
  /** Pick a placed fixture's Studio marker under a viewport client point (`null` = nothing / outside canvas). */
  getSpectacleMarkerAt(clientX: number, clientY: number): SpectacleFixtureRef | null;
  /** F2: Studio test-run a program from its start on the preview clock (`null` stops). Preview only. */
  triggerPreviewProgram(programId: string | null): void;
  /** F2: Studio test-fire a flame burst / preview a fountain dance style (all targets when `targetId` is omitted). */
  triggerPreviewPulse(kind: 'flame' | 'fountain', targetId?: string, style?: SpectacleDanceStyle): void;
  /** F2: toggle the READ-ONLY DMX/sACN RX preview bindings (off by default; zero TX). Returns the new state. */
  setRxPreviewEnabled(enabled: boolean): boolean;
  /** F2 (`M3`): the runtime's current RX preview flag (the editor checkbox mirrors it). */
  isRxPreviewEnabled(): boolean;
  /** F3: Studio "Test Launch" one shell from a rack (virtual preview only; cleared on blackout / offline export). */
  triggerPreviewFirework(rackId: string, family: FireworkFamily, rgb: SpectacleRgb, heightM?: number, caliberMm?: number): boolean;
  /** F3: create / resume the live boom `AudioContext` inside a user gesture (returns whether it is running). */
  armLiveBoomAudio(): boolean;
  /** F4: Studio "Preview Swarm" — fly one drone group (all when omitted) on the preview clock; cleared on blackout / offline. */
  triggerPreviewDroneSwarm?(groupId?: string): void;
  /** F4 (`M6`): planner warnings, compile error, remaining violations and the compiled trajectory of one drone group. */
  getDroneGroupInfo?(groupId: string): SpectacleDroneGroupInfo | null;
}

/** F4 (`M6`) runtime diagnostics of one drone group (read-only snapshot; `trajectory` is shared, never mutate it). */
export interface SpectacleDroneGroupInfo {
  id: string;
  source: 'procedural' | 'asset';
  count: number;
  /** A trajectory is compiled / decoded and flying. */
  ready: boolean;
  durationMs: number;
  /** Planner / decode warnings (extended transitions, late keys, spread slots, dark drones…). */
  warnings: string[];
  /** Compile or decode failure (`null` when none). */
  error: string | null;
  /** Drone pairs still closer than the group clearance after the planner's repair (0 = clean). */
  remainingViolations: number;
  /** `formationCacheKey` the trajectory was compiled for (procedural groups; `null` otherwise). */
  cacheKey: string | null;
  /** The compiled / decoded trajectory (Clearance QA reuses it instead of recompiling on the UI thread). */
  trajectory: import('../spectacle/drones/sfTrajectory').SfTrajectory | null;
  /** Asset byte length (asset groups; 0 for procedural). */
  compiledBytes: number;
}

/** F2 fountain dance styles (schema `unison` = `all-high`; `breathe` / `shoot` / `fan-sweep` are preview styles). */
export type SpectacleDanceStyle = 'wave' | 'chase' | 'pulse' | 'breathe' | 'shoot' | 'fan-sweep' | 'all-high';

/** Gizmo commit App offers the Spectacle tab first; `true` = committed as a spectacle edit, else App handles it. */
export interface SpectacleGizmoCommit {
  start: { organizationKey: string };
  next: { x: number; y: number; z: number; yawDeg: number };
  mode: string;
}

/** Take transport surface (App's `useShowTimeline` result). */
export interface SpectaclePanelTake {
  readonly timeline?: import('../data/showFile').ShowTimeline;
  readonly timeMs: number;
  playhead?(): number;
  replace(next: import('../data/showFile').ShowTimeline, base: 'keep'): void;
  /** Seek the take (Timeline Sequencer "jump to"). */
  seek(ms: number): void;
  /** Current desk frame; seeds Event 0 when sequencing a show from a blank timeline. */
  sample(): Omit<import('../data/showFile').TimelineEvent, 'atMs'> & { cueModified?: boolean };
}

/** Raw props App hands the lazy console chunk (engine ref stays on the App/engine side of the boundary). */
export interface SpectacleAppHost {
  fx: SpectacleShowFields;
  cues: readonly import('./show').ShowCue[];
  engine: { readonly current: object | null };
  take: { readonly current: SpectaclePanelTake };
  gizmo: { current: ((commit: SpectacleGizmoCommit) => boolean) | null };
  apply(reason: string, mutate: () => void): unknown;
  setFx(next: SpectacleShowFields): void;
  setCues(next: import('./show').ShowCue[]): void;
  /** F4: merge bundle assets (imported drone trajectories) into the show bundle inside the same `apply` (Undo/Redo). */
  addAssets?(inputs: readonly import('../data/bundleAssets').BundleAssetInput[]): void;
  readBundleAssets?(): Pick<import('../data/bundleAssets').AssetBundleReference, 'entries' | 'availableDigests'> | undefined;
  /** F6: open a generated `.stageforge.show.json` File or lazy loader (reserves App's open-request token synchronously). */
  openShowFile?(file: File | (() => Promise<File>)): Promise<void>;
  /** F6 (`M6`): Studio full seek callback (updates take playhead, LED wall clock, and Director View camera). */
  seekTake?(ms: number): void;
}

/**
 * Host the lazy `SpectacleBuilderPanel` receives: App's raw callbacks plus the NARROW frozen engine facade (built in
 * the lazy console chunk, never the raw engine ref). Every change is ONE `apply` (`applyDocumentEdit`) for Undo/Redo.
 */
export interface SpectaclePanelHost extends Omit<SpectacleAppHost, 'engine'> {
  engine: SpectaclePanelEngine;
}
