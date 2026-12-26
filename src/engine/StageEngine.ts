import {
  EDITOR_VR_MAX_STEREO_CALLS,
  EDITOR_VR_MAX_STEREO_TRIS,
  XR_SHOW_MAX_CALLS_PER_VIEW,
  XR_SHOW_MAX_TRIS_PER_VIEW,
} from '../data/concertOptics';
import { EMPTY_LAYER_VIEW, organizationView, trussOrganizationKey, type LayerView } from '../data/stageOrganization';
import { linkedLayoutIds, linkedSelectionKey, linkedSelectionObjects, resolveLinkedSelection, type LinkedSelectionTarget } from '../data/linkedSelection';
import { withExportRole } from './exportRole';
import { LED_MODE_INDEX } from './ledModes';
import { isSignalTower, SIGNAL_TOWER_STAGE } from '../data/signalTower';
import { LIVE_WALL_URL } from '../data/liveWall';
import * as THREE from 'three';
import {
  LinkedViewState, sectionClipPlane,
  type LinkedViewMode, type OrthoViewMode, type PerspectiveCameraPose, type SectionClipState,
} from './linkedViewState';
import type { CinematicEngineBindings, EnginePostPipelineLike, StageEngineRuntime, ViewControlsLike } from './engineRuntime';
import type { AvRuntimeHost } from './avRuntimeHost';
import type { ShowCameraShot } from '../data/cameraShotTypes';

import {
  AudioMetrics,
  AudioTargetGroup,
  BumpState,
  CameraPreset,
  LaserColorMode,
  LaserResolution,
  LaserPattern,
  LedVisualMode,
  RigConfig,
  ShowState,
  TrussPodConfig,
} from '../types/show';
import {
  LASER_CONE_FRAG,
  LASER_CONE_VERT,
  LASER_SHEET_FRAG,
  LASER_SHEET_VERT,
  LED_WALL_FRAG,
  LED_WALL_VERT,
  VOLUMETRIC_BEAM_FRAG,
  VOLUMETRIC_BEAM_VERT,
} from './shaders';
import { LED_ANGULAR_DEFINE } from './ledWallResponse';
import { DeckSheenController, type DeckSheenStats } from './deckSheen';
import {
  buildStageEnvironment,
  setWetDeckMaterial,
  type WetDeckEnvironmentStats,
} from './wetDeck';
import { NeonFrameController, type NeonFrameStats } from './neonFrame';
import { AtmosphereLookController } from './atmosphereLook';
import {
  GLARE_STYLE_BEAM,
  GLARE_STYLE_STROBE,
  GLARE_STYLE_TUNGSTEN,
  GLARE_STYLE_WASH,
  GlareAndHaloSystem,
} from './glareAndHaloSystem';
import {
  createTungstenFilamentState,
  resetTungstenFilamentState,
  stepTungstenFilament,
  TUNGSTEN_PRESETS,
} from './fixtureOpticsModel';
import {
  CrowdLightingController,
  createCrowdFrameInputs,
  type CrowdFrameInputs,
  type CrowdLightingStats,
} from './crowdLighting';
import {
  SharedMaterials,
  buildPlatformDeck,
  buildTrussGeometry,
  buildVenueArchitecture,
  LEGACY_CROWD_SEED,
  createChainHoistUnit,
  createAuthoredLineArray,
  createDjBooth,
  createLineArray,
  createMonitorWedge,
  createSubwoofer,
  createSharedMaterials,
  disposeSharedMaterials,
  setCrowdObjectMatrix,
  type CrowdRenderBatch,
  type CrowdPlacementBinding,
  type VenueRoom,
} from './geometryBuilders';
import { crowdModel, crowdResourceAdmission, type CrowdPresentation, type CrowdResourceAdmission } from '../data/crowdModels';
import { FixtureModelCache, type FixtureGearTarget, type FixtureMotion } from './fixtureModels';
import { detectRenderTier, maxPixelRatioForTier, type RenderTier } from './hardwareMaterials';
import { FocusMark, PAN_LIMIT, TILT_LIMIT, aimAngles, aimTiltOnly, axisDmx, fixtureDefaultFocus, focusMarks, lookFocusPoint, reachablePan, type Vec3 } from './focusAim';
import {
  aimSpotlightAxis, createSpotlightPose, pickSpotlightPoint, returnSpotlightToCue, stepSpotlightPose, sweepSpotlight,
  type SpotlightPickPoint, type SpotlightPose,
} from './previewSpotlight';
import { AUDIENCE_FRONT_RAILS, VENUE_WALL_THICKNESS, clubStandingArea, computeVenueBounds, type Vec3Tuple } from '../data/venueBounds';
import {
  CROWD_BANDS,
  CROWD_RHYTHMS,
  DANCE_STYLES,
  CrowdDanceTransport,
  crowdDancer,
  evaluateCrowdDance,
  type CrowdDanceMode,
  type CrowdWaveRate,
} from '../data/crowdDance';
import { CrowdDanceUniforms, crowdDanceAttribute, expandCrowdDanceBounds, writeCrowdDancer } from './crowdDanceShader';
import type { DetailedHumans, DetailedHumanDisplay } from './detailedHumans';
import type { CrowdNeighbours } from './crowdNeighbours';
import { headLook } from '../data/movingGroups';
import { buildDmxPatch, fixtureInterchangeKey, fixtureScope, FLOOR_FIXTURE_SCOPE, writeDmxChannels, type DmxPatch, type FixturePatchUnit } from '../data/dmxPatch';
import {
  classifyPhysicalGroup,
  writePhysicalUnitBytes,
  type PhysicalGroup,
  type PhysicalGroupClassification,
  type PhysicalUnitState,
} from '../dmx/physicalDmx';
import { floorFixturePose, hungFixtureMounts, resolvedPatchSnapshot } from '../data/fixturePlacement';
import { isPhysicalDmxUniverse, type LogicalDmxUniverse } from '../data/dmxUniverses';
import { getPlatforms, stageSurfaceHeight } from '../data/stageDesign';
import type { RigLoadsReport } from '../data/rigLoads';
import type { MvrInterchange, NativeStage } from '../data/showFile';
import type { PsnPreviewController, PsnResolvedPose } from '../tracking/psnPreview';
import { defaultAudienceCrowd, resolveCrowdLayout, type CrowdCastMode, type CrowdLayout } from '../data/crowdPlacement';
import { authoredWallSurface, hasVenueContent, isCustomMainWall, resolveStudioGeometry, resolveWallFrame, stockWingPose } from '../data/studioGeometryCore';
import { createAuthoredProp } from './authoredScenery';
import { DJ_BOOTH_Z, ledPlacement, monitorPositions, stageBayWidth, subwooferPositions, type LedSurface } from '../data/stageEquipment';
import { selectBeamDecks, type BeamDeckUniforms } from './beamDecks';
import { AtmosphericParticles, type ParticleLightingUpdate } from './ParticleSystem';
import type { LitPuffsStats } from './litPuffs';
import { laserGeometry } from './laserGeometry';
import type { BakedIldaClip, IldaRenderMode } from './ildaRenderer';
import type { IldaScanEnergyProjector } from './ildaScanEnergy';
import type { CinematicDepthFlags, QualityPresentationExtras } from './qualityPolicy';
import type {
  MutableFixtureProxySpotParams,
  MutableShowCoupledFillOutput,
  ShowCoupledFillEnvelope,
  StageKeyPose, SurfaceLightingRuntime,
} from './surfaceLighting';
import type { IldaClip } from '../data/ilda';
import { getCatalogEntry, getCatalogMode, type CatalogDmxMode, type CatalogLaserSpec } from '../data/equipmentCatalog';
import { encodeLaserDmxChannels, ildaScanTangents, LASER_ILDA_ROLL_SCALE, LASER_SHEET_ROLL_SCALE, laserPitch, laserPowerPresence } from '../data/laserAim';
import { flickerIntensityMultiplier, laserRefreshHz } from '../data/laserScan';
import { DEFAULT_LASER_COLORS, DEFAULT_LASER_RESOLUTION, laserProjectorKeys, projectorValue } from '../data/laserProjectors';
import { BeamPools, type BeamPoolsStats } from './beamPools';
import { applyPreviewDimmerCurve, usesSquareLawPreviewDimmer } from './fixtureDimmer';
import { prismPhase, resolvePrismTopology, type PrismTopology } from './prismPattern';
import {
  aerialGain, beamZoomScale, createCalibratedFrustum, effectiveBeamAngleDeg, evaluateCalibratedZoom, resolveMovingFixtureOptics,
  type CalibratedFrustum,
} from '../data/fixtureOptics';
import type {
  EngineHeadSample,
  MeasureSnapshot,
  ReachMapResult,
  SceneRaySurfaces,
  buildMeasureSnapshot,
  buildSceneRaySurfaces,
  castRayToScene,
  computeReachMap,
  evaluateLaserZones,
} from '../data/measure';
import type {
  MeasureOverlay3D,
  MeasureOverlayOptions,
} from './measureOverlay';
import type { SightlineLineBuffers } from '../data/venueSightlines';

import type {
  buildLuxOccluders,
  buildLuxReceiverGrid,
  LuxFixture,
  LuxOccluder,
} from '../data/luxOverlay';
import type {
  emptyLuxOverlaySummary,
  LuxOverlaySummary,
  LuxOverlayView,
} from './luxOverlayView';

export interface StageLuxRuntime {
  readonly buildLuxOccluders: typeof buildLuxOccluders;
  readonly buildLuxReceiverGrid: typeof buildLuxReceiverGrid;
  readonly emptyLuxOverlaySummary: typeof emptyLuxOverlaySummary;
  readonly LuxOverlayView: typeof LuxOverlayView;
}

export interface StageMeasureRuntime {
  readonly buildMeasureSnapshot: typeof buildMeasureSnapshot;
  readonly buildSceneRaySurfaces: typeof buildSceneRaySurfaces;
  readonly castRayToScene: typeof castRayToScene;
  readonly computeReachMap: typeof computeReachMap;
  readonly evaluateLaserZones: typeof evaluateLaserZones;
  readonly MeasureOverlay3D: typeof MeasureOverlay3D;
  readonly buildLuxOccluders?: typeof buildLuxOccluders;
  readonly buildLuxReceiverGrid?: typeof buildLuxReceiverGrid;
  readonly emptyLuxOverlaySummary?: typeof emptyLuxOverlaySummary;
  readonly LuxOverlayView?: typeof LuxOverlayView;
  readonly loadLuxRuntime?: () => Promise<StageLuxRuntime>;
}

const DEFAULT_STAGE_MEASURE_OPTIONS: MeasureOverlayOptions = Object.freeze({
  enabled: false,
  showRays: true,
  showAudienceZone: false,
  showLaserNohd: false,
  showReachMap: false,
  showCenterOfGravity: false,
  showSightlines: false,
  selectedUnitId: null,
});

function isStageMeasureActive(opts: MeasureOverlayOptions): boolean {
  return opts.enabled || opts.showAudienceZone || opts.showLaserNohd || opts.showReachMap || opts.showCenterOfGravity || opts.showSightlines;
}
import { fitAuthoredFoh, fitAuthoredOverhead, fitTheatreConcertFoh, LED_DISPLAY_MATERIAL_NAME } from './fohFraming';
import type { WebXrAudienceScene, XrAudienceSceneConfig } from '../xr/audienceScene';
import type { XrPacing } from './xrPacing';
import type { XrPose } from '../xr/audienceExperience';
import { buildScenicPiece, joinScenicParts, ScenicPiece } from './scenicProps';
import { UserModelManager, type ModelBytesResolver, type UserModelLoadStatus } from './userModels';
import type { XrAdmissionDecision, XrAdmissionMode } from '../xr/xrAssetAdmission';
import { matchesSelectionFilter, type SelectionFilterCategory } from '../data/selectionFilter';
import { computeDraggedFixturePose, type FixtureWorldPose } from '../data/fixtureDrag';
import { localFixturePose, type FixturePlacement } from '../data/fixturePlacement';
import type { GizmoCapabilities, GizmoMode, GizmoStartPose } from '../data/viewportTransform';
import type { SpectacleRuntime } from '../spectacle/core/spectacleTypes';
import type { SpectacleDocument } from '../types/spectacleTypes';
import type { AssetBundleReference } from '../data/bundleAssets';
import type {
  GizmoCommitPayload,
  GizmoDiagnosticsSnapshot,
  ViewportTransformController,
} from './ViewportTransformController';
import { SPEAKER_PROFILES } from '../data/speakerProfiles';
import { PROP_CATALOG } from '../data/stageProps';
import { nameFixtureUnit } from './fixtureNaming';
import { BATCH_HIDDEN_LAYER, registerCompoundBatch, RenderBatcher } from './renderBatcher';
import { attachBeamFieldProfileHook, VOLUMETRIC_BEAM_VARIANT, volumetricBeamProxy } from './beamProxy';
import type { VerifiedFixtureProfile } from '../data/verifiedFixtureCatalog';
import type { OpticalSceneryPresetId } from './opticalScenerySystem';
import type { CurtainBladeBarInput } from './curtainBladeBatch';
import type { PixelCellLayoutId } from './pixelFxEngine';
import { ConcertOpticsDirector } from './concertOpticsDirector';
import { XrRoomTint } from './xrRoomTint';
import type { LedWallGlow } from './ledWallGlow';
import { buildLocalCellLayout, MultiCellFaceBatch, type LocalCellDescriptor } from './multiCellFaces';
import { createMissingMediaSlate, WallPlayer, type SecondaryScreenState, type StageScreen } from './StageScreens';
import { applyDemoLighting, DEMO_BLACKOUT_STEPS, demoFade, easyShowPosition, isDemoOpeningBlack } from '../data/demoLighting';
import { isEasyStageRig, resolveActiveDemoPhrase } from '../data/concertLighting';
import {
  computeDemoPairRanks,
  computeDemoRigCapabilities,
  demoFallbackBusIntensity,
  demoFixtureGain,
  FULL_RIG_CAPABILITIES,
  resolveDemoSecondaryWall,
  type DemoFallbackBus,
  type DemoRigCapabilities,
  type DemoSecondaryWallOutput,
} from '../data/demoDirector';
import {
  computeDemoHeadTarget,
  createGroupPhaseState,
  createHeadMotionState,
  resetGroupPhaseState,
  stepGroupPhase,
  stepHeadMotion,
  stepManualHeadMotion,
  syncHeadMotionPose,
  type DemoHeadTarget,
  type GroupPhaseState,
  type HeadMotionState,
} from './headMotion';
import {
  createAudioModulationFrame,
  createAudioModulationState,
  evaluateAudioModulation,
  getOrCreateUnitRgbGov,
  rawManualStrobeOscillator,
  stepCombinedStrobeGate,
  stepDeliveredBrightness,
  stepDeliveredStrobeGate,
  stepDeliveredUnitRgb,
  type AudioModulationFrame,
  type AudioModulationState,
  type DeliveredUnitRgbResult,
  type RgbGovernorState,
} from './audioModulation';
import {
  createPreviewFlashOutput,
  createPreviewFlashState,
  evaluatePreviewFlash,
  getOrCreatePreviewFixtureGov,
  getOrCreatePreviewLaserGov,
  stepPreviewDeliveredGate,
  stepPreviewFixtureUnit,
  stepPreviewLaserUnit,
  type PreviewFlashOutput,
  type PreviewFlashState,
  type PreviewLaserGovernorEntry,
} from './previewFlash';
import { BlinderPreviewBank, resolveBlinderPreviewBinding, type BlinderPreviewBinding } from './blinderPreview';
import {
  clampXrRenderBlinder,
  clampXrRenderBumpInto,
  clampXrRenderCo2,
  clampXrRenderLedMode,
  clampXrRenderSmoke,
  clampXrRenderStateInto,
  clampXrRenderStrobe,
  createXrRenderBumpScratch,
  createXrRenderStateScratch,
  type XrRenderStateScratch,
} from './xrRenderClamp';
import type { SbsFrameStats, SbsStereoMode, SbsStereoView } from '../xr/sbsStereoView';
import type { StillCaptureHost } from '../capture/stillCapture';
import type { OfflineSessionHost } from '../capture/offlineSession';
import type { ArtNetPreviewLevels } from '../dmx/artNetPreviewLevels';
import type { GdtfPersonalityBinding } from '../dmx/gdtfPlayback';
import { createGdtfReadout, evaluateCompiledGdtfChannels, GdtfAttributeMask, type GdtfReadout } from '../dmx/gdtfEval';
import { createScalarGovernorState, stepFinalPreviewScalar, type ScalarGovernorState } from './flashGovernor';
import {
  DEFAULT_RENDER_SETTINGS,
  estimateRenderTargetBytes,
  parseRenderSettings,
  resolveEffectiveBloomScale,
  resolveEffectiveAa,
  resolveEffectiveAtmosphere,
  resolveEffectiveLookOutput,
  type RenderSettings,
} from './renderSettings';
import { FramePacing, type FramePacingBypass } from './framePacing';
import { GpuTimerRing } from './gpuTimer';
import type {
  FrameLuminanceGrid,
  FrameMeasureReport,
  FrameProfilerSession,
} from './renderProbe';

function createNullViewControls(): ViewControlsLike {
  return {
    enabled: false,
    enableDamping: false,
    dampingFactor: 0.06,
    maxPolarAngle: Math.PI * 0.495,
    minDistance: 2,
    maxDistance: 95,
    screenSpacePanning: false,
    zoomToCursor: false,
    panSpeed: 1,
    rotateSpeed: 1,
    zoomSpeed: 1,
    enableRotate: false,
    minZoom: 0.08,
    maxZoom: 60,
    mouseButtons: {},
    touches: {},
    target: new THREE.Vector3(),
    update: () => false,
    connect: () => {},
    disconnect: () => {},
    addEventListener: () => {},
    dispose: () => {},
  };
}

/** Bake local transforms that stay fixed even while an ancestor moves. */
export function freezeLocalTransforms(root: THREE.Object3D) {
  root.traverse(node => {
    node.updateMatrix();
    node.matrixAutoUpdate = false;
  });
}

interface StagePropTransform {
  root: THREE.Object3D;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  quaternion: THREE.Quaternion;
}

interface MovingFixtureInstance {
  gear: FixtureGearTarget;
  unitId: string;
  groupKey: string;
  fixtureNumber: number;
  groupId: string;
  podId: string | null;
  positionName: string;
  label: string;
  defaultFocus: FocusMark | null;
  modelName: string;
  catalogId?: string;
  localCells: readonly LocalCellDescriptor[];
  localCellKeys: readonly string[];
  type: 'beam' | 'wash';
  opticalSetup: ReturnType<typeof resolveMovingFixtureOptics>;
  optics: ReturnType<typeof resolveMovingFixtureOptics>['optics'];
  frustum?: CalibratedFrustum;
  /** Render-only widest-cutoff support envelope (strictly separate from fx.frustum used by lux/pools). */
  aerialSupport: { nearRadius: number; farRadius: number; length: number };
  /** Per-fixture memoized beam-profile cache (zero per-frame allocations). */
  beamProfileCache: {
    loaded: boolean;
    zoomQ: number;
    authoredQ: number;
    legacyQ: number;
    beamRatio: number;
    fieldRatio: number;
    exponent: number;
    cutoffSlope: number;
    active: boolean;
  };
  prismTopology: PrismTopology;
  squareLawPreviewDimmer: boolean;
  isCurtainBar: boolean;
  barWidthM: number;
  useCurtainBlade: boolean;
  lensOffsetY: number;
  appliedDimmer: number;
  lastZoomScale: number;
  lastPoolIntensity: number;
  lastPreviewIntensity: number;
  lastPreviewR: number;
  lastPreviewG: number;
  lastPreviewB: number;
  lastWorldX: number;
  lastWorldY: number;
  lastWorldZ: number;
  lastAimX: number;
  lastAimY: number;
  lastAimZ: number;
  isFloor: boolean;
  index: number;
  fanPosition: number;
  openingStep: number;
  pairRank: number;
  familyPairCount: number;
  directedDimmer: number;
  pivotY: number;
  motion: FixtureMotion;
  root: THREE.Group;
  yoke: THREE.Group;
  head: THREE.Group;
  lensMat: THREE.MeshBasicMaterial;
  beamMesh: THREE.Mesh;
  beamMat: THREE.ShaderMaterial;
  mountYaw: number;
  currentPan: number;
  currentTilt: number;
  headMotion: HeadMotionState;
  dmxUniverse: LogicalDmxUniverse;
  dmxStart: number;
  dmxWidth: number;
  physicalClass: PhysicalGroupClassification;
  gdtf?: GdtfPreviewUnit;
  previewRgbGov: RgbGovernorState;
  physRgbGov: RgbGovernorState;
}

interface SpotlightLease {
  unit: MovingFixtureInstance;
  pose: SpotlightPose;
  current: () => boolean;
  revoked: () => void;
  returned: () => void;
}

export interface LaserUnitInstance {
  key: string;
  ordinalKey: string;
  index: number;
  isFloor: boolean;
  root: THREE.Group;
  apertureMat: THREE.MeshBasicMaterial;
  sheetMesh: THREE.Mesh;
  sheetMat: THREE.ShaderMaterial;
  coneMesh: THREE.Mesh;
  coneMat: THREE.ShaderMaterial;
  innerConeMesh: THREE.Mesh;
  innerConeMat: THREE.ShaderMaterial;
  ildaMesh?: THREE.LineSegments;
  ildaMat?: THREE.LineBasicMaterial;
  ildaRibbon?: IldaScanEnergyProjector;
  ildaLastFrame?: number;
  ildaLastMode?: IldaRenderMode;
  ildaLastScaleX?: number;
  ildaLastScaleY?: number;
  ildaLastRoll?: number;
  ildaLastGain?: number;
  ildaLastHaze?: number;
  ildaLastVisible?: boolean;
  catalogId?: string;
  dmxMode?: string;
  laserSpec?: CatalogLaserSpec;
  singleColor?: THREE.Color;
  resolvedMode?: CatalogDmxMode;
  dmxScratch: number[];
  dmxUniverse: LogicalDmxUniverse;
  dmxStart: number;
  dmxWidth: number;
  physicalClass: PhysicalGroupClassification;
  gdtf?: GdtfPreviewUnit;
  previewLaserGov: PreviewLaserGovernorEntry;
  physRgbGov: RgbGovernorState;
}

type WebXrPreviewScene = Pick<WebXrAudienceScene, 'setVisible' | 'update' | 'activateForTest' | 'dispose'> & {
  diagnostics(): object;
  /** Trades sharpness for speed during the visit. Without it the picture keeps its size. */
  readonly pacing?: XrPacing;
};

export type WebXrSessionConfig = {
  referenceSpaceType: XRReferenceSpaceType;
  framebufferScale: number;
  foveation: number;
  onEnded?: (reason: 'system-exit' | 'requested-exit' | 'error' | 'context-loss' | 'dispose') => void;
  onXrVisibility?: (state: XRVisibilityState) => void;
} & ({
  audience: Omit<XrAudienceSceneConfig, 'viewpoints'>;
  createScene?: never;
} | {
  audience?: never;
  createScene: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    session: XRSession,
    referenceSpace: XRReferenceSpace,
  ) => WebXrPreviewScene;
});

interface WebXrLease {
  session: XRSession;
  onEnded?: WebXrSessionConfig['onEnded'];
  onXrVisibility?: WebXrSessionConfig['onXrVisibility'];
  endReason: 'system-exit' | 'requested-exit' | 'error' | 'context-loss' | 'dispose';
  endListener: () => void;
  visibilityListener: () => void;
  rendererPixelRatio: number;
  rendererSize: THREE.Vector2;
  cameraPosition: THREE.Vector3;
  cameraQuaternion: THREE.Quaternion;
  cameraScale: THREE.Vector3;
  cameraUp: THREE.Vector3;
  cameraFov: number;
  cameraAspect: number;
  cameraNear: number;
  cameraFar: number;
  cameraZoom: number;
  controlsEnabled: boolean;
  controlsTarget: THREE.Vector3;
  cameraLerpActive: boolean;
  orbitAuto: boolean;
  fitCameraOnResize: boolean;
  litPuffs: boolean;
  xrEnabled: boolean;
  audience: WebXrPreviewScene | null;
  baseReferenceSpace: XRReferenceSpace | null;
  restored: boolean;
}

interface DmxOutput {
  buffer: Uint8Array;
  physBuffer: Uint8Array;
  start: number;
  width?: number;
  physicalClass: PhysicalGroupClassification;
  gdtf?: GdtfPreviewUnit;
}

interface GdtfPreviewUnit {
  binding: GdtfPersonalityBinding;
  patch: FixturePatchUnit;
  label: string;
  readout: GdtfReadout;
  rendered: { intensity: number; panRad: number; tiltRad: number; r: number; g: number; b: number };
  changedAt: number;
  priorAuthority: DmxAuthorityBridge | null;
  priorSequence: number;
  ready: boolean;
  reason?: string;
  declaresDimmer: boolean;
  declaresColor: boolean;
  levelGovernor: ScalarGovernorState;
  rgbGovernor: RgbGovernorState;
  active: boolean;
}

interface GdtfTarget {
  patch: FixturePatchUnit;
  key: string;
  group: PhysicalGroup;
  target: Pick<DmxOutput, 'physicalClass' | 'gdtf'>;
  optical: boolean;
}

const GDTF_RGB_MASK = GdtfAttributeMask.Red | GdtfAttributeMask.Green | GdtfAttributeMask.Blue;

interface StrobeInstance extends DmxOutput {
  root: THREE.Object3D;
  lensMat: THREE.MeshBasicMaterial;
  index: number;
  unitKey: string;
  catalogId?: string;
  localCells: readonly LocalCellDescriptor[];
  localCellKeys: readonly string[];
  faceDepthZ: number;
}

interface BlinderInstance extends DmxOutput {
  root: THREE.Object3D;
  lensMat: THREE.MeshBasicMaterial;
  lenses: THREE.Mesh[];
  binding: BlinderPreviewBinding;
}

interface TrussPodRuntime {
  config: TrussPodConfig;
  group: THREE.Group;
  currentY: number;
  currentTiltZ: number;
  currentTiltX: number;
  hoists: { anchorLocal: THREE.Vector3; chainMesh: THREE.Mesh; root: THREE.Group }[];
}

const CAMERA_FOV = 42;
const ORTHO_DIRECTION: Record<OrthoViewMode, THREE.Vector3> = {
  'ortho-top': new THREE.Vector3(0, 1, 0),
  'ortho-front': new THREE.Vector3(0, 0, 1),
  'ortho-side': new THREE.Vector3(1, 0, 0),
};
type LinkedObject = ReturnType<typeof linkedSelectionObjects>[number];

const PATTERN_INDEX: Record<LaserPattern, number> = {
  liquid_sky: 0,
  tunnel: 1,
  fan: 2,
  wave: 3,
  matrix: 4,
  starburst: 5,
  horizon: 6,
  dual_cones: 7,
};

const BROADCAST_WALL_ORDER = new Map(SIGNAL_TOWER_STAGE.walls.slice(1).map((wall, index) => [wall.id, index]));

export class StageEngine {
  private standby = true;
  private liveWallWokeViewport = false;
  private psnWokeViewport = false;
  private directedStep?: number;
  private manualFadeStart?: number;
  private houseAmbient = withExportRole(new THREE.HemisphereLight(0x929faf, 0x302723, 0.36), 'preview');
  /** Warm house lights for the Detroit theatre opening (0 = the normal room light). Set by the headset page. */
  private houseLightsWanted = 0;
  private houseLightsEased = 0;
  private houseLightsApplied = 0;
  private readonly houseLightsUp = new THREE.HemisphereLight(0xffe2c0, 0x8a6a48, 10);
  private readonly houseLightsDown = this.houseAmbient.clone();
  private houseColors: { color: THREE.Color; full: THREE.Color }[] = [];
  private backgroundColor = new THREE.Color(0x030408);
  private fogColor = new THREE.Color(0x04060c);
  private fog!: THREE.FogExp2;
  private atmosphereLook = new AtmosphereLookController(this.fogColor.r, this.fogColor.g, this.fogColor.b);
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: ViewControlsLike;
  private readonly linkedView = new LinkedViewState();
  private readonly orthoViews = new Map<OrthoViewMode, { camera: THREE.OrthographicCamera; controls: ViewControlsLike }>();
  private readonly viewportClip = new THREE.Plane();
  private readonly viewportClippingPlanes = [this.viewportClip];
  private sectionPlane: THREE.Plane | null = null;
  private linkedViewportActive = false;
  private linkedFrameAwake = false;
  private linkedAudioPlaying = false;
  private venueRoot?: THREE.Group;
  private linkedSelection: LinkedSelectionTarget | null = null;
  private linkedHighlight?: THREE.Box3Helper;
  private linkedObjects?: Map<string, LinkedObject>;
  private readonly linkedLegacyRoots = new Map<THREE.Object3D, string>();
  private linkedMeshes?: { keys: Map<THREE.Mesh, string>; objects: Map<string, THREE.Mesh[]> };
  private readonly linkedBounds = new THREE.Box3();
  private readonly linkedMeshBounds = new THREE.Box3();
  private readonly linkedRay = new THREE.Raycaster();
  private readonly linkedPointer = new THREE.Vector2();
  private readonly linkedHitView = new THREE.Vector3();
  private readonly fixtureDragPlane = new THREE.Plane();
  private readonly fixtureDragHit = new THREE.Vector3();
  private fixtureDrag3D: {
    unitKey: string;
    root: THREE.Object3D;
    originalLocal: THREE.Vector3;
    planeY: number;
    savedControlsEnabled: boolean;
    savedOrthoControlsEnabled?: boolean;
  } | null = null;
  private transformGizmo: ViewportTransformController | null = null;
  private transformGizmoPromise: Promise<ViewportTransformController> | null = null;
  private transformGizmoRequestId = 0;
  // Target of an attach still waiting for the gizmo code to load.
  private transformGizmoPendingKey: string | null = null;
  private rigRebuildCount = 0;
  private gizmoOrbitSaved: { main: boolean; ortho?: boolean } | null = null;
  private gizmoListener?: {
    onCommit: (payload: GizmoCommitPayload) => boolean;
    onCancel?: () => void;
    onDetached?: () => void;
  };
  private userModels: UserModelManager;
  private userModelBytesResolver: ModelBytesResolver = () => undefined;
  private readonly runtime: StageEngineRuntime | null;
  private post: EnginePostPipelineLike | null = null;
  private renderSettings: RenderSettings = { ...DEFAULT_RENDER_SETTINGS };
  private prefersReducedMotion = false;
  private effectiveFullRateStrobe = false;
  private contextAntialias = false;
  private contextLost = false;
  private disposed = false;
  private onContextLossChange?: (lost: boolean) => void;
  private handleContextLostBound?: (event: Event) => void;
  private handleContextRestoredBound?: () => void;
  private gpuTimer: GpuTimerRing | null = null;
  private lastGpuSampleMs: number | null = null;
  private lastGpuDisjointCount = 0;
  private lastGpuWasDisjoint = false;
  private profiler: FrameProfilerSession | null = null;
  private profilerLoading = false;
  private profilerUseGpu = true;
  private readPixelsBuf: Uint8Array | null = null;
  private readPixelsW = 0;
  private readPixelsH = 0;
  private renderTier: RenderTier;
  private modelCache: FixtureModelCache;
  private mats: SharedMaterials;
  private deckSheen!: DeckSheenController;
  private neonFrame!: NeonFrameController;
  private glareSystem!: GlareAndHaloSystem;
  private ledWallGlow: LedWallGlow | null = null;
  private ledWallGlowParams: [number, number, number, number, number, number] | null = null;
  private glareUserEnabled = true;
  private multiCellFaces!: MultiCellFaceBatch;
  private opticsDirector!: ConcertOpticsDirector;
  private readonly blinderTungsten = createTungstenFilamentState();
  private beamDecks!: BeamDeckUniforms;
  private readonly beamBackWallPlane = new THREE.Vector4(0, 0, 1, 200);
  private readonly pixelFxAudioScratch = { energy: 0, bass: 0, mid: 0, high: 0 };
  private readonly pixelFxInputScratch = {
    fixtureKey: '',
    cellCount: 0,
    cellLayout: 'single' as PixelCellLayoutId,
    config: {
      effect: 'off' as const,
      direction: 'forward' as const,
      speedHz: 1,
      width: 0.25,
      colorMode: 'fixture' as const,
      target: 'all' as const,
    },
    timeSec: 0,
    clockMs: 0,
    fixtureR: 1,
    fixtureG: 1,
    fixtureB: 1,
    accentR: 1,
    accentG: 1,
    accentB: 1,
    baseIntensity: 0,
    audio: { energy: 0, bass: 0, mid: 0, high: 0 },
    blackout: false,
    isXr: false,
    flashLimited: true,
    sharedClock: null as import('./flashGovernor').FlashBudgetClock | null,
    fixturePhaseOffset: 0,
  };
  private readonly curtainBarScratch: CurtainBladeBarInput = {
    originX: 0, originY: 0, originZ: 0,
    rightX: 1, rightY: 0, rightZ: 0,
    dirX: 0, dirY: -1, dirZ: 0,
    nearWidthScale: 1, farWidthScale: 1.5, softness: 1.5, haze: 0.78,
    colorR: 1, colorG: 1, colorB: 1,
    intensity: 0, seed: 0, timeSec: 0,
    zones: new Float32Array(4),
    packedCells0: new Float32Array(4),
    packedCells1: new Float32Array(4),
  };
  private readonly tungstenColorScratch = new THREE.Color();
  private crowdLighting!: CrowdLightingController;
  private detailedHumans: DetailedHumans | null = null;
  private crowdNeighbours: CrowdNeighbours | null = null;
  private pendingCrowdNeighbours: CrowdNeighbours | null = null;
  private crowdNeighboursLoading = false;
  private crowdSeat: { x: number; z: number } | null = null;
  private crowdNeighboursShown = false;
  private detailedCrowdLighting: CrowdLightingController;
  private detailedRenderer = '';
  private detailedRendererOverride = false;
  private readonly suppressedCrowdMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private lastCrowdFrameInputs: CrowdFrameInputs = createCrowdFrameInputs();
  private environmentTarget: THREE.WebGLRenderTarget | null = null;
  private wetDeckEnvironmentStats!: Omit<WetDeckEnvironmentStats, 'sceneOwnsTargetTexture'>;
  private currentRig?: RigConfig;
  private signalTower = false;
  private resolvedDmxPatch?: DmxPatch;
  private lastRebuildSource?: RigConfig;
  private lastRebuildStage?: NativeStage;
  private lastRebuildCrowd?: CrowdLayout;
  private currentCrowd?: CrowdLayout;
  private crowdCastMode: CrowdCastMode = 'mixed';
  private lastBuiltCrowdCastMode: CrowdCastMode = 'mixed';
  private defaultAudienceCache?: { key: string; layout?: CrowdLayout; resolved: ReturnType<typeof resolveCrowdLayout> | undefined };
  private beamPools?: BeamPools;
  private lastPoolTime = 0;
  private spillFluxGain = 1;
  private scenicPieces = new Map<string, ScenicPiece & { kind: string; phase: number; tier: RenderTier }>();
  private readonly stagePropMeshes = new Map<string, StagePropTransform>();
  private psnPreview: PsnPreviewController | null = null;
  private activePsnProp: StagePropTransform | null = null;
  private readonly psnPose: PsnResolvedPose = { position: { x: 0, y: 0, z: 0 }, rotationDeg: null };
  private readonly psnTargetPosition = new THREE.Vector3();
  private readonly psnTargetRotation = new THREE.Euler();
  private readonly psnTargetQuaternion = new THREE.Quaternion();
  private deckTrim: THREE.MeshBasicMaterial | null = null;
  private scenicKey: THREE.SpotLight;
  private stageKeyPose: StageKeyPose | null = null;
  private placedStageKeyPose: StageKeyPose | null = null;
  private sideFills: THREE.SpotLight[] = [];
  private readonly surfaceLightingRuntime: SurfaceLightingRuntime | null;
  private qualityPresentation: QualityPresentationExtras = {
    fixtureProxies: false,
    showCoupledFill: false,
    ledHdrGain: false,
    contactGrounding: false,
  };
  private readonly boundFixtureProxies: [MovingFixtureInstance | null, MovingFixtureInstance | null] = [null, null];
  private readonly proxySpotScratch: MutableFixtureProxySpotParams | null;
  private readonly showFillEnvelope: ShowCoupledFillEnvelope | null;
  private readonly showFillOut: MutableShowCoupledFillOutput | null;
  private legacySideFillPoses: Array<{ pos: [number, number, number]; target: [number, number, number] }> = [];
  private fixtureProxiesApplied = false;
  private lastWorkLightEnvIntensity = 0;
  private activeView: CameraPreset = 'foh';

  // Dynamic rig root so rebuilding templates is clean & leak-free
  private rigGroup = new THREE.Group();
  private layerView: LayerView = EMPTY_LAYER_VIEW;
  private layerAccess = organizationView();
  private stageOverlay?: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private organizationRoots = new Map<THREE.Object3D, string>();
  private platformDeck?: THREE.Group;
  private deckAssembly?: THREE.Group;
  private stageDetail?: typeof import('./stageDetail') | null;
  private stageDetailPromise?: Promise<void>;
  private venueShellMod?: typeof import('./venueShellMesh');
  private pendingVenueShellLoad: Promise<void> | null = null;
  private filteredDeckKey = '';
  private particleEmitters: { type: 'smoke' | 'co2'; position: THREE.Vector3; key: string }[] = [];
  private previewHasBeam = true;
  private previewHasWash = true;
  private previewHasStrobes = true;
  private previewHasBlinders = true;
  private previewHasMainWall = true;

  /** Instances repeated opaque rig parts so each part type costs one draw call. */
  private batcher?: RenderBatcher;
  private geometryLayout?: NativeStage['layout'];
  private geometryKey?: string;
  private geometrySource?: RigConfig;
  private geometryCache?: ReturnType<typeof resolveStudioGeometry>;
  private focusLocal = new THREE.Vector3();
  private focusMarkCache?: { rig: RigConfig; marks: FocusMark[] };
  private particles: AtmosphericParticles;

  // Dynamic scene references
  private roofY = 15.8;
  private overheadDeck?: THREE.Object3D;
  private overheadScreen?: THREE.Mesh;
  private trussPods: TrussPodRuntime[] = [];
  private movingFixtures: MovingFixtureInstance[] = [];
  private laserUnits: LaserUnitInstance[] = [];
  private readonly laserProjectorAliases = new Map<string, string>();
  private laserShapes = new Map<LaserResolution, ReturnType<typeof laserGeometry>>();
  private laserShapeGeometries = new Set<THREE.BufferGeometry>();
  private activeIldaClip: IldaClip | null = null;
  private bakedIlda: BakedIldaClip | null = null;
  private ildaRenderMode: IldaRenderMode = 'both';
  private ildaFps = 30;
  private ildaPlayTime = 0;
  private ildaDrawRangeScratch = { start: 0, count: 0 };
  private laserDmxScratchValues = {
    enabled: false,
    intensity: 0,
    patternIndex: 0,
    spreadX: 0,
    spreadY: 0,
    speed: 0,
    rotation: 0,
    tilt: 0,
    beamCount: 1,
    strobe: 0,
    colorR: 0,
    colorG: 0,
    colorB: 0,
    colorModeIndex: 0 as 0 | 1 | 2,
    scanRateNorm: 0,
  };
  private strobes: StrobeInstance[] = [];
  private blinders: BlinderInstance[] = [];
  private artNetPreview: ArtNetPreviewLevels | null = null;
  private gdtfTargets: GdtfTarget[] = [];
  private gdtfBindings: ReadonlyMap<string, GdtfPersonalityBinding> = new Map();
  private gdtfSpecs: MvrInterchange['fixtureSpecs'];
  private gdtfUnits: GdtfPreviewUnit[] = [];
  private blinderPreview = new BlinderPreviewBank();
  private atmosphereDmx: (DmxOutput & { type: 'hazer' | 'smoke' | 'co2' })[] = [];
  private djStripMat: THREE.MeshBasicMaterial | null = null;
  private djPerformer: ReturnType<typeof import('./djPerformer').createDjPerformer> | null = null;
  private djLoading = false;
  private djSilhouette: THREE.Group | null = null;
  /** Reused every frame so the headset loop allocates nothing for the DJ. */
  private readonly djFrame: { t: number; dt: number; beat: number; pos: import('../data/demoShow').DemoPosition | undefined; reduced: boolean } = { t: 0, dt: 0, beat: 0, pos: undefined, reduced: false };
  private sideCam: import('./avCameraPip').AvSideScreenCamera | null = null;
  private sideCamLoading = false;
  private sideCamWing: THREE.ShaderMaterial | null = null;
  private sideCamTarget: THREE.ShaderMaterial | null = null;
  private sideCamBaseY: number | null = null;
  private sideCamLive = false;
  private sideCamGraphicsMode = 0;
  private readonly sideCamHide: Array<THREE.Object3D | null | undefined> = [];
  private crowdMesh: THREE.InstancedMesh | null = null;
  private readonly crowdDance = new CrowdDanceUniforms();
  private readonly crowdDanceTransport = new CrowdDanceTransport();
  private crowdBatches: CrowdRenderBatch[] = [];
  private crowdBaseTransforms: CrowdRenderBatch['transforms'] = [];
  private crowdPlacementBindings: CrowdPlacementBinding[] = [];
  private crowdResourceAdmission: CrowdResourceAdmission | null = null;
  private crowdSeated = false;
  private crowdPresentation: CrowdPresentation;
  private preDetroitCrowdPresentation: CrowdPresentation | null = null;
  private lastBuiltCrowdPresentation: CrowdPresentation = 'library';
  private crowdPresentationGen = 0;
  private concertArmLiftOverride: number | null = null;
  private readonly detroitArmMotionScratch = { lift: 0, wave: 0 };
  /** Interior of a small room (theatre, club); null for arena/warehouse/festival framing. */
  private room: VenueRoom | null = null;
  private crowdTransform = new THREE.Object3D();
  private crowdPoseFrozenForTest = false;

  // LED Wall
  private ledWallMats: THREE.ShaderMaterial[] = [];
  private allLedMaterials: THREE.ShaderMaterial[] = [];
  private screenLayout?: StageScreen[];
  private secondaryPlayers = new Map<string, WallPlayer>();
  private textCanvas: HTMLCanvasElement;
  private textTex: THREE.CanvasTexture;
  private lastTourText = '';
  private hasTourSubtitle = false;
  private customTex: THREE.Texture | null = null;
  private missingScreenTex: THREE.CanvasTexture | null = null;
  private customVideoEl: HTMLVideoElement | null = null;
  /** Session-only video texture for the main wall. */
  private liveScreenTexture: THREE.VideoTexture | null = null;
  /** Borrowed shared texture from lazy `AvRuntimeHost` (never disposed by `StageEngine`). */
  private mainBorrowedTex: THREE.Texture | null = null;
  private mainBorrowedIsVideo = false;
  private avHost: AvRuntimeHost | null = null;
  private avOverlayAllowed = true;
  private stillCaptureActive = false;
  private avCameraShots: readonly ShowCameraShot[] = [];
  private avCameraFrustumsEnabled = false;
  private avPipShotId: string | null = null;
  private avMediaResolver?: (mediaName: string) => { kind: 'video' | 'image'; url: string } | null;
  private avLiveStopCallback?: () => void;
  private pendingAvMappingStates: { states: Readonly<Record<string, SecondaryScreenState>>; anchoredAtMs: number } | null = null;
  private avSyncGen = 0;
  private screenWantsPlay = true;
  private screenRunning = false;
  private onScreenPlayingChange?: (playing: boolean) => void;
  private pendingScreenOffset?: number;
  private heldScreenOffset?: number;
  private screenSeekClock = 0;
  private videoPlayRequest?: Promise<void>;
  private lastCustomUrl: string | null = null;
  private mediaGeneration = 0;

  // Dynamic Stage Spill Lights (kept few for blazing 60 FPS WebGL performance!)
  private stagePrimaryLight: THREE.PointLight;
  private stageAccentLight: THREE.PointLight;
  private blinderLight: THREE.PointLight;
  private strobeLight: THREE.PointLight;
  private ledSpillLight: THREE.PointLight;

  // Camera transition state
  private cameraTargetPos = new THREE.Vector3(2.5, 6.2, 24.5);
  private cameraTargetLook = new THREE.Vector3(0, 5.35, -0.6);
  private cameraLerpActive = false;
  private orbitAuto = false;

  // DMX Universe buffers:
  // - dmxUniverse1/2 hold StageForge's simulation / monitor buffers (unchanged for legacy ?probe & monitor).
  // - physicalDmxU1/U2 hold outgoing physical wire buffers (strictly datasheet-verified personalities only; all generic & unimplemented modes = 0).
  // - serialPhysicalDmxU1/U2 hold Web Serial wire buffers (strictly passive non-strobing LED personalities only; atmospherics/blinders/lasers = 0).
  public dmxUniverse1 = new Uint8Array(512);
  public dmxUniverse2 = new Uint8Array(512);
  private readonly extendedSimDmx = new Map<LogicalDmxUniverse, Uint8Array>();
  private readonly unavailableDmx = new Uint8Array(0);

  private simulatedDmxBuffer(universe: LogicalDmxUniverse): Uint8Array {
    if (universe === 1) return this.dmxUniverse1;
    if (universe === 2) return this.dmxUniverse2;
    return this.extendedSimDmx.get(universe) ?? this.unavailableDmx;
  }

  private physicalDmxBuffer(universe: LogicalDmxUniverse, serial = false): Uint8Array {
    if (universe === 1) return serial ? this.serialPhysicalDmxU1 : this.physicalDmxU1;
    if (universe === 2) return serial ? this.serialPhysicalDmxU2 : this.physicalDmxU2;
    return this.unavailableDmx;
  }

  public copyExtendedSimDmx(): Partial<Record<LogicalDmxUniverse, Uint8Array>> {
    return Object.fromEntries([...this.extendedSimDmx].map(([universe, bytes]) => [universe, bytes.slice()]));
  }

  private clearExtendedSimDmx() {
    for (const bytes of this.extendedSimDmx.values()) bytes.fill(0);
  }
  public physicalDmxU1 = new Uint8Array(512);
  public physicalDmxU2 = new Uint8Array(512);
  public serialPhysicalDmxU1 = new Uint8Array(512);
  public serialPhysicalDmxU2 = new Uint8Array(512);
  private operatorBlackout = false;
  private dmxFrameListener?: (
    u1: Uint8Array,
    u2: Uint8Array,
    u1Changed: boolean,
    u2Changed: boolean,
    serialU1: Uint8Array,
    serialU2: Uint8Array,
  ) => void;
  private dmxAccum = 0;
  private lastDmxU1 = new Uint8Array(512);
  private lastDmxU2 = new Uint8Array(512);
  private readonly movingDmxBytes = new Uint8Array(8);
  private readonly strobeDmxBytes = new Uint8Array(2);
  private physicalDmxScratch: number[] = [];
  private physicalUnitScratch: PhysicalUnitState = { blackout: false };

  // Audio-reactive modulation & preview-only flash limiter state (preallocated for zero per-frame allocations)
  private audioModState: AudioModulationState = createAudioModulationState();
  private audioModFrame: AudioModulationFrame = createAudioModulationFrame();
  private combinedStrobeScratch = { gate: 1.0, flashOn: false, limited: false };
  private deliveredRgbScratch: DeliveredUnitRgbResult = { rgbDimmer: 0, r: 0, g: 0, b: 0, limited: false };
  private previewFlashState: PreviewFlashState = createPreviewFlashState();
  private previewFlashOut: PreviewFlashOutput = createPreviewFlashOutput();
  private primaryColorScratch = new THREE.Color();
  private accentColorScratch = new THREE.Color();
  private beamPrimaryScratch = new THREE.Color();
  private beamAccentScratch = new THREE.Color();
  private washPrimaryScratch = new THREE.Color();
  private washAccentScratch = new THREE.Color();
  private tempColScratch = new THREE.Color();
  private previewTempColScratch = new THREE.Color();
  private governedLaserColorA = new THREE.Color();
  private governedLaserColorB = new THREE.Color();
  private warmAmberColor = new THREE.Color(0xffbe55);
  private readonly blinderDeepAmberColor = new THREE.Color(0xff6a18);
  private readonly blinderWarmTungstenColor = new THREE.Color(0xffdfa8);
  private readonly blinderRedshiftColor = new THREE.Color(0xffbe55);
  private demoRigCaps: DemoRigCapabilities = FULL_RIG_CAPABILITIES;
  private readonly demoFallbackScratch: DemoFallbackBus = { beam: 0, wash: 0 };
  private readonly demoWallScratch: DemoSecondaryWallOutput = { mode: 'tunnel', brightness: 0 };
  private lastDemoRoomGain = 1;
  private lastDemoScenicGain = 1;
  private whiteColor = new THREE.Color(0xffffff);
  private stageTintScratch = new THREE.Color();
  private hoistWorldPosScratch = new THREE.Vector3();
  private cameraFwdScratch = new THREE.Vector3(0, -0.1, -0.995);
  private navRightScratch = new THREE.Vector3(1, 0, 0);
  private navMoveScratch = new THREE.Vector3();
  private particleLightingScratch: ParticleLightingUpdate = {
    beams: [],
    blackout: false,
    master: 1,
    roomGain: 1,
    camPosX: 0,
    camPosY: 4.5,
    camPosZ: 26,
    camFwdX: 0,
    camFwdY: -0.1,
    camFwdZ: -0.995,
  };
  private beamPhaseState: GroupPhaseState = createGroupPhaseState();
  private washPhaseState: GroupPhaseState = createGroupPhaseState();
  private motorPhaseOffset = 0;
  private demoHeadTargetScratch: DemoHeadTarget = { pan: 0, tilt: 0 };
  private lastDemoPrimary = '';
  private lastDemoAccent = '';
  private ledPhaseOffset = 0;
  private laserSpeedPhaseOffsets: number[] = [];
  private laserRotPhaseOffsets: number[] = [];
  private inhibitedLaserKeys = new Set<string>();
  private measureRuntime: StageMeasureRuntime | null = null;
  private measureOptions: MeasureOverlayOptions = DEFAULT_STAGE_MEASURE_OPTIONS;
  private measureOverlay: MeasureOverlay3D | null = null;
  private sightlineData: SightlineLineBuffers | null = null;
  private measureListener?: (snapshot: MeasureSnapshot) => void;
  private liveSafetyMonitorEnabled = false;
  private measureSurfacesCache: SceneRaySurfaces | null = null;
  private measureReachCache: ReachMapResult | null = null;
  private lastNohdKey = '';
  private lastNohdZones: ReturnType<typeof evaluateLaserZones>['zones'] = [];
  private ildaClipRevision = 0;
  private measureRigRevision = 0;
  private spotlight: SpotlightLease | null = null;
  private spotlightRay?: THREE.Raycaster;
  private spotlightPointer?: THREE.Vector2;
  private lastMeasureTickMs = -Infinity;
  private measureOriginScratch = new THREE.Vector3();
  private measureDirScratch = new THREE.Vector3();
  private measureMountScratch = new THREE.Vector3();
  private measureProjScratch = new THREE.Vector3();
  private luxOverlay: {
    phone: boolean;
    view: LuxOverlayView | null;
    receiverKey: string;
    sceneDirty: boolean;
    occluders: readonly LuxOccluder[];
    lastTickMs: number;
  } | null = null;
  private luxRuntime: StageLuxRuntime | null = null;
  private luxRuntimeLoading = false;
  private luxSampleCount = 0;
  private luxListener?: (summary: LuxOverlaySummary) => void;
  private appliedLaserProjectorKeys: string[] = [];
  private appliedLaserProjectorCount = 0;
  private appliedParams = {
    master: 0,
    legacyBoost: 0,
    beam: {
      dimmer: 0,
      zoom: 0,
      colorMix: 0,
      speed: 0,
      tiltOffset: 0,
      spread: 0,
      strobe: { mode: 'unmapped' as 'unmapped' | 'mapped', rate: 0, envelope: 0, gateOn: false, lastFlashMs: -Infinity, limited: false },
    },
    wash: {
      dimmer: 0,
      zoom: 0,
      colorMix: 0,
      speed: 0,
      tiltOffset: 0,
      spread: 0,
      strobe: { mode: 'unmapped' as 'unmapped' | 'mapped', rate: 0, envelope: 0, gateOn: false, lastFlashMs: -Infinity, limited: false },
    },
    blinder: { dimmer: 0, limited: false },
    strobe: {
      dimmer: 0,
      limited: false,
      strobe: { mode: 'unmapped' as 'unmapped' | 'mapped', rate: 0, envelope: 0, gateOn: false, lastFlashMs: -Infinity, limited: false },
    },
    ledWall: { enabled: false, brightness: 0, speed: 0 },
    laser: {
      enabled: false,
      audienceScan: false,
      intensity: 0,
      speed: 0,
      rotation: 0,
      spreadX: 0,
      spreadY: 0,
      strobe: { mode: 'unmapped' as 'unmapped' | 'mapped', rate: 0, envelope: 0, gateOn: false, lastFlashMs: -Infinity, limited: false },
      projectors: Object.create(null) as Record<string, { intensity: number; speed: number; rotation: number; spreadX: number; spreadY: number; strobeGateOn: boolean }>,
    },
    haze: { level: 0 },
    atmo: { haze: 0, smoke: 0, co2: false },
  };

  // Animation & decoupled control-loop state
  private rafId: number | null = null;
  private controlTimerId: ReturnType<typeof setInterval> | null = null;
  private controlLoopSeq = 0;
  private lastControlTickMs = 0;
  private lastRafTickMs = 0;
  private framePacing = new FramePacing();
  private framePacingBypass?: () => FramePacingBypass | undefined;
  private lastFrameTime = 0;
  private offlineAudio: AudioMetrics | null = null;
  private offlineSession = false;
  // Wave F: lazy spectacle runtime (`src/spectacle/core`, 0 B in startup closures). See setSpectacleDocument.
  // `declare` (no emitted initializers): these cost 0 B in the startup closures until a spectacle is installed.
  /** Loaded runtime (read-only for callers; tests and the Spectacle panel read stats through it). */
  public declare spectacle?: SpectacleRuntime;
  /** Spectacle master fader `0..1`; unset means 1 (clamped by the runtime each frame). */
  public declare spectacleMaster?: number;
  public spectacleEasy = false;
  /** Authoritative live show clock (App: its take ref; read via `.current.playhead()`). Offline frames use media time (`FL6`). */
  public declare spectacleShowClock?: { readonly current: { playhead(): number } };
  /** F2: App's cue-list ref; the lazy adapter reads `cue.spectacle` bindings through it (read-only, 0 B emitted). */
  public declare spectacleCues?: { readonly current: readonly import('../types/show').ShowCue[] };
  /** Latest `[document, bundle assets]` the lazy adapter prepares (a load in flight always picks up the newest). */
  private declare spectacleInput?: [SpectacleDocument | null | undefined, AssetBundleReference | null | undefined];
  private deferredSceneTime = 0;
  private pendingPreviewBeat: AudioMetrics | null = null;
  private elapsed = 0;
  private lightClockOffsetMs = 0;
  private lightingBeatPulse = 0;
  private currentState: ShowState;
  // Cue fades are a render-only override. Authored/simulation/physical DMX stays on currentState.
  private cuePreviewBeamIntensity: number | null = null;
  private cuePreviewWashIntensity: number | null = null;
  private currentBump: BumpState = {
    blinder: false,
    strobe: false,
    co2: false,
    smoke: false,
    laser: false,
    motorDrop: false,
  };
  private xrRenderStateScratch: XrRenderStateScratch;
  private xrRenderBumpScratch: BumpState = createXrRenderBumpScratch();
  private audioGetter: (dt: number) => AudioMetrics;
  private onFrameTelemetry?: (metrics: AudioMetrics, fps: number) => void;
  private onFrameRendered?: (crowd?: Pick<ConcertOpticsDirector, 'preloadConcertCrowd'>) => void;
  private frameCounter = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private telemetryAccum = 0;
  private resizeObserver: ResizeObserver;
  private webXrLease: WebXrLease | null = null;
  /** Installing a festival lighting director permanently selects simulation-only XR show mode. */
  private readonly xrShowLighting?: typeof applyDemoLighting;
  private readonly xrRoomTint: XrRoomTint | null;
  /** Optional in-memory ambience scalars for custom-stage XR walks (undefined for Studio & Signal Tower). */
  private xrCustomAmbience?: {
    readonly ambientGain: number;
    readonly orientationFloor: number;
    readonly fogScale: number;
    readonly keyFloor: number;
  };
  private webXrPhysicalOutputInterlock = false;
  private capturePhysicalOutputInterlock = false;
  private captureFrameObserver: ((canvas: HTMLCanvasElement) => void) | null = null;
  private lastFrameRenderedScene = true;
  private webXrVisibility: XRVisibilityState = 'visible';
  private webXrEntries = 0;
  private webXrExits = 0;
  private webXrFrames = 0;
  private webXrLastViews = 0;
  private webXrLastCalls = 0;
  private webXrLastTriangles = 0;
  private webXrPeakViews = 0;
  private webXrPeakCalls = 0;
  private webXrPeakPerViewCalls = 0;
  private webXrPeakTriangles = 0;
  private webXrPeakPerViewTriangles = 0;
  private webXrPeakTextures = 0;
  private webXrLastEyeCalls: [number, number] = [0, 0];
  private webXrLastEyeTriangles: [number, number] = [0, 0];
  private webXrMaxEyeCalls = 0;
  private webXrMaxEyeTriangles = 0;
  private webXrPeakMaxEyeCalls = 0;
  private webXrPeakMaxEyeTriangles = 0;
  private webXrEyeMeasureActive = false;
  private webXrFrameLeftCalls = 0;
  private webXrFrameLeftTris = 0;
  private webXrFrameRightCalls = 0;
  private webXrFrameRightTris = 0;
  private webXrFrameSharedCalls = 0;
  private webXrFrameSharedTris = 0;
  private originalRenderBufferDirect: THREE.WebGLRenderer['renderBufferDirect'] | null = null;
  private webXrLastLayerTargetPreserved = false;
  private sbsMode: SbsStereoMode = 'off';
  private sbsStereoView: SbsStereoView | null = null;
  private sbsLoadGen = 0;
  private sbsIpdM = 0.063;
  private readonly sbsStageTarget = { x: 0, y: 2.2, z: 0 };

  constructor(
    container: HTMLElement,
    initialRig: RigConfig,
    initialState: ShowState,
    audioGetter: (dt: number) => AudioMetrics,
    onFrameTelemetry?: (metrics: AudioMetrics, fps: number) => void,
    private onMediaError?: (message: string) => void,
    options?: {
      renderSettings?: Partial<RenderSettings>;
      qualityPresentation?: QualityPresentationExtras;
      cinematicFlags?: CinematicDepthFlags;
      xrAntialias?: boolean;
      fullRateStrobePreview?: boolean;
      xrShowLighting?: typeof applyDemoLighting;
      xrCustomAmbience?: {
        readonly ambientGain: number;
        readonly orientationFloor: number;
        readonly fogScale: number;
        readonly keyFloor: number;
      };
      prefersReducedMotion?: boolean;
      operatorBlackout?: boolean;
      stage?: NativeStage;
      crowd?: CrowdLayout;
      concertCrowd?: typeof import('./concertCrowdArchetypes') | null;
      onManualOrbit?: () => void;
      onPreviewRig?: () => void;
      onContextLossChange?: (lost: boolean) => void;
      onScreenPlayingChange?: (playing: boolean) => void;
      onDetailedHumanDisplay?: (state: DetailedHumanDisplay) => void;
      onFrameRendered?: (crowd?: Pick<ConcertOpticsDirector, 'preloadConcertCrowd'>) => void;
      framePacingBypass?: () => FramePacingBypass | undefined;
      measureRuntime?: StageMeasureRuntime;
      runtime?: StageEngineRuntime;
      /** Picks the quality level instead of guessing it from the device. */
      renderTier?: RenderTier;
    },
  ) {
    this.container = container;
    this.runtime = options?.runtime ?? null;
    this.surfaceLightingRuntime = this.runtime?.surfaceLighting ?? null;
    this.proxySpotScratch = this.surfaceLightingRuntime?.createMutableFixtureProxySpotParams() ?? null;
    this.showFillEnvelope = this.surfaceLightingRuntime?.createShowCoupledFillEnvelope() ?? null;
    this.showFillOut = this.surfaceLightingRuntime?.createMutableShowCoupledFillOutput() ?? null;
    this.qualityPresentation = options?.qualityPresentation
      ? { ...options.qualityPresentation }
      : { fixtureProxies: false, showCoupledFill: false, ledHdrGain: false, contactGrounding: false };
    this.currentState = initialState;
    this.xrRenderStateScratch = createXrRenderStateScratch(initialState);
    this.operatorBlackout = Boolean(options?.operatorBlackout);
    this.measureRuntime = options?.measureRuntime ?? null;
    this.audioGetter = audioGetter;
    this.onFrameTelemetry = onFrameTelemetry;
    this.onFrameRendered = options?.onFrameRendered;
    this.framePacingBypass = options?.framePacingBypass;
    this.onContextLossChange = options?.onContextLossChange;
    this.onManualOrbit = options?.onManualOrbit;
    this.onPreviewRig = options?.onPreviewRig;
    this.onScreenPlayingChange = options?.onScreenPlayingChange;
    this.renderSettings = parseRenderSettings(options?.renderSettings);
    this.xrShowLighting = options?.xrShowLighting;
    this.xrRoomTint = this.xrShowLighting ? new XrRoomTint() : null;
    this.crowdPresentation = this.xrShowLighting ? 'posed' : 'library';
    this.xrCustomAmbience = options?.xrShowLighting ? options?.xrCustomAmbience : undefined;
    this.webXrPhysicalOutputInterlock = Boolean(this.xrShowLighting);
    this.setFullRateStrobePreview(Boolean(options?.fullRateStrobePreview));
    this.prefersReducedMotion = Boolean(options?.prefersReducedMotion);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    try {
    this.renderTier = options?.renderTier ?? detectRenderTier();
    this.modelCache = new FixtureModelCache(this.renderTier);

    // Desktop Studio keeps canvas MSAA off (EffectComposer + FXAA); XR-capable surfaces opt in
    // before context creation so Three.js r187 projection layers get hardware MSAA.
    this.contextAntialias = Boolean(options?.xrAntialias);
    this.renderer = new THREE.WebGLRenderer({
      antialias: this.contextAntialias,
      powerPreference: 'high-performance',
      alpha: false,
    });
    // Zero-GC per-eye draw/triangle attribution hook for WebXR frames (restored on dispose).
    this.originalRenderBufferDirect = this.renderer.renderBufferDirect;
    const origRenderBufferDirect = this.originalRenderBufferDirect;
    this.renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      if (!this.webXrEyeMeasureActive) {
        origRenderBufferDirect.call(this.renderer, camera, scene, geometry, material, object, group);
        return;
      }
      const infoRender = this.renderer.info.render;
      const beforeCalls = infoRender.calls;
      const beforeTris = infoRender.triangles;
      origRenderBufferDirect.call(this.renderer, camera, scene, geometry, material, object, group);
      const dCalls = infoRender.calls - beforeCalls;
      const dTris = infoRender.triangles - beforeTris;
      if (dCalls <= 0 && dTris <= 0) return;
      const cams = this.renderer.xr.getCamera().cameras;
      if (cams.length > 0 && camera === cams[0]) {
        this.webXrFrameLeftCalls += dCalls;
        this.webXrFrameLeftTris += dTris;
      } else if (cams.length > 1 && camera === cams[1]) {
        this.webXrFrameRightCalls += dCalls;
        this.webXrFrameRightTris += dTris;
      } else {
        // Non-eye/shared work (shadows, reflection captures, etc.) is conservatively charged to both eyes.
        this.webXrFrameSharedCalls += dCalls;
        this.webXrFrameSharedTris += dTris;
      }
    };
    if (!this.xrShowLighting && this.renderTier === 'high' && this.runtime?.readHumanRenderer) {
      this.detailedRenderer = this.runtime.readHumanRenderer(this.renderer.getContext());
    }
    this.detailedCrowdLighting = new CrowdLightingController(this.renderTier);
    this.detailedCrowdLighting.setEnabled(true);
    this.detailedHumans = !this.xrShowLighting && this.runtime?.createDetailedHumans
      ? this.runtime.createDetailedHumans(
          options?.onDetailedHumanDisplay ?? (() => {}),
          () => this.restoreProceduralCrowd(),
          () => this.bindDetailedCrowdLighting(),
          this.crowdDance,
        )
      : null;
    this.syncDetailedHumanPolicy();
    this.setCrowdDanceChoreography(this.renderSettings.crowdDanceMode, this.renderSettings.crowdWaveRate);
    this.renderer.setSize(width, height);
    const dpr = Math.min(window.devicePixelRatio || 1, maxPixelRatioForTier(this.renderTier));
    this.renderer.setPixelRatio(dpr);
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Count a whole frame (scene plus every bloom and output pass), not just the last pass.
    this.renderer.info.autoReset = false;
    container.appendChild(this.renderer.domElement);

    let lostDuringXr = false;
    this.handleContextLostBound = (event: Event) => {
      event.preventDefault();
      this.markContextLost();
      this.detachTransformGizmo(true, true);
      lostDuringXr = this.webXrLease !== null;
      this.releaseLostContextBindings();
      if (this.webXrLease) void this.exitWebXrSession('context-loss');
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.stopControlFallbackTimer();
      this.avHost?.onContextLost();
      this.sideCam?.onContextLost();
      this.gpuTimer?.onContextLost();
      this.lastGpuSampleMs = null;
      this.lastGpuWasDisjoint = false;
      if (this.profiler) {
        const p = this.profiler;
        this.profiler = null;
        this.batcher?.setSyncObserver(null);
        p.finish(this.gpuTimer);
      }
      this.onContextLossChange?.(true);
    };
    this.handleContextRestoredBound = () => {
      this.contextLost = false;
      this.clearExtendedSimDmx();
      if (this.gpuTimer) {
        this.gpuTimer.onContextRestored(this.renderer.getContext());
      }
      this.updateTourTextTexture(this.lastTourText);
      this.deckSheen?.onContextRestored(this.mats?.stageDeck);
      const wetDeckDesired = this.renderSettings.lookWetDeck && this.renderTier === 'high';
      this.restoreStageEnvironment(lostDuringXr ? wetDeckDesired : undefined);
      this.neonFrame?.onContextRestored();
      this.glareSystem?.onContextRestored();
      this.opticsDirector?.onContextRestored();
      resetTungstenFilamentState(this.blinderTungsten);
      this.crowdLighting?.onContextRestored();
      this.detailedCrowdLighting.onContextRestored();
      this.particles?.onContextRestored();
      this.bakedIlda?.onContextRestored();
      if (this.currentRig && this.beamPools) this.rebuildBeamPools(true, this.beamPools);
      this.onContextLossChange?.(false);
      if (!this.disposed && !this.webXrLease && this.rafId === null) this.startLoop();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestoredBound);

    // Scene & deep arena atmosphere
    this.scene = new THREE.Scene();
    // These identity roots never move. Keep them from forcing a world-matrix
    // rebuild on static descendants on every render.
    this.scene.matrixAutoUpdate = false;
    this.rigGroup.matrixAutoUpdate = false;
    this.batcher = new RenderBatcher(this.scene);
    if (this.xrShowLighting) {
      this.batcher.mergeStage = true;
      this.batcher.onMerge = () => { this.opticsDirector?.syncMirrorBallReceivers(); };
    }
    if (!this.xrShowLighting && this.renderTier !== 'low') {
      this.modelCache.gear = this.runtime?.createGearPreview?.(this.batcher, this);
    }
    this.batcher.registerShaderProxy(volumetricBeamProxy);
    this.neonFrame = new NeonFrameController(this.scene, this.renderTier, this.renderer.domElement.height);
    this.glareSystem = new GlareAndHaloSystem(this.scene);
    this.glareSystem.setHeadset(Boolean(this.xrShowLighting));
    if (this.xrShowLighting) {
      void import('./ledWallGlow').then(({ LedWallGlow }) => {
        if (this.disposed) return;
        const glow = new LedWallGlow(this.scene);
        if (this.ledWallGlowParams) glow.place(...this.ledWallGlowParams);
        this.ledWallGlow = glow;
      }).catch(() => {});
    }
    this.multiCellFaces = new MultiCellFaceBatch();
    this.scene.add(this.multiCellFaces.mesh);
    this.scene.background = this.backgroundColor.clone();
    this.fog = new THREE.FogExp2(this.fogColor, 0.015);
    this.scene.fog = this.fog;
    this.syncAtmospherePolicy();

    // One construction-time PMREM target. Sprint 23C replaces its source composition rather than
    // retaining a second environment or rebuilding it during normal runtime.
    const environment = buildStageEnvironment(
      this.renderer,
      this.renderSettings.lookWetDeck && this.renderTier === 'high',
    );
    this.environmentTarget = environment.target;
    this.wetDeckEnvironmentStats = environment.stats;
    this.scene.environment = this.environmentTarget.texture;
    this.scene.environmentIntensity = 0.55;

    // Camera & OrbitControls (Planet Zoo / CAD-friendly 3D navigation: Middle/Left orbit, Right ground-plane pan, cursor zoom)
    this.camera = withExportRole(new THREE.PerspectiveCamera(CAMERA_FOV, width / height, 0.18, 220), 'preview');
    this.camera.position.copy(this.cameraTargetPos);
    this.controls = this.runtime?.createOrbitControls
      ? this.runtime.createOrbitControls(this.camera, this.renderer.domElement)
      : createNullViewControls();
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 95;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    this.controls.panSpeed = 1.15;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 1.1;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.target.copy(this.cameraTargetLook);
    this.controls.addEventListener('start', () => this.beginManualOrbit());

    // Post-processing: injected by desktop Studio kit; xr-show omits it and renders direct hardware-MSAA output.
    this.post = this.runtime?.createPostPipeline
      ? this.runtime.createPostPipeline(this.renderer, this.scene, this.camera, dpr, {
          getCinematicBindings: () => this.getCinematicBindings(),
          onToast: this.onMediaError,
        })
      : null;
    if (options?.cinematicFlags) {
      this.post?.setCinematicFlags?.(options.cinematicFlags);
    }
    this.applyOutputPipeline(width, height, dpr, initialState.bloomStrength);

    // Subtle ambient fill + dramatic real-time stage lights
    this.scene.add(this.houseAmbient);
    this.scenicKey = withExportRole(new THREE.SpotLight(0xffe6d1, 280, 33, 0.80, 0.76, 1.65), 'preview');
    this.scenicKey.position.set(-3, 12, 10);
    this.scenicKey.target.position.set(0, 2.8, -0.5);
    this.scene.add(this.scenicKey, withExportRole(this.scenicKey.target, 'preview'));
    for (let fillIndex = 0; fillIndex < 2; fillIndex++) {
      const fill = withExportRole(new THREE.SpotLight(0xffdad0, 0, 27, 0.68, 0.85, 1.55), 'preview');
      this.scene.add(fill, withExportRole(fill.target, 'preview'));
      this.sideFills.push(fill);
    }

    this.stagePrimaryLight = withExportRole(new THREE.PointLight(0x00f0ff, 22, 42, 1.35), 'preview');
    this.stagePrimaryLight.position.set(-4, 8.5, 4);
    this.scene.add(this.stagePrimaryLight);

    this.stageAccentLight = withExportRole(new THREE.PointLight(0xff00aa, 18, 42, 1.35), 'preview');
    this.stageAccentLight.position.set(4, 8.5, 4);
    this.scene.add(this.stageAccentLight);

    this.blinderLight = withExportRole(new THREE.PointLight(0xffbe55, 0, 58, 1.2), 'preview');
    this.blinderLight.position.set(0, 9.5, 9.5);
    this.scene.add(this.blinderLight);

    this.strobeLight = withExportRole(new THREE.PointLight(0xffffff, 0, 52, 1.15), 'preview');
    this.strobeLight.position.set(0, 10.0, 4.0);
    this.scene.add(this.strobeLight);

    this.ledSpillLight = withExportRole(new THREE.PointLight(0x4488ff, 12, 34, 1.4), 'preview');
    this.ledSpillLight.position.set(0, 5.5, -2.5);
    this.scene.add(this.ledSpillLight);

    this.mats = createSharedMaterials({
      tier: this.renderTier,
      maxAnisotropy: this.renderer.capabilities.getMaxAnisotropy(),
    });
    this.opticsDirector = new ConcertOpticsDirector({
      scene: this.scene,
      renderer: this.renderer,
      fog: this.fog,
      renderTier: this.renderTier,
      mats: this.mats,
      isDisposed: () => this.disposed,
      isContextLost: () => this.contextLost,
      getCurrentRig: () => this.currentRig,
      getRoofY: () => this.roofY,
      getCrowdBaseTransforms: () => this.crowdBaseTransforms,
      isMainAppWebXrActive: () => this.webXrLease !== null && !this.xrShowLighting,
      hasWebXrLease: () => Boolean(this.webXrLease),
      useLegacyContactLayout: () => Boolean(this.xrShowLighting || this.webXrLease),
      getMovingFixtures: () => this.movingFixtures,
      rebuildRigBatcher: () => { this.batcher?.rebuild(this.rigGroup); },
      rebuildBeamPools: () => { this.rebuildBeamPools(true); },
      onPixelFxSystemsLoaded: () => { this.syncCurtainBladeMode(); },
      getVenueRoot: () => this.venueRoot,
      isXrShowEngine: () => Boolean(this.xrShowLighting),
      getMergedSurfaces: () => this.batcher?.mergedSurfaces() ?? null,
      getReflectionCaptureBaseExclusions: () => {
        const out: THREE.Object3D[] = [this.glareSystem.mesh, this.multiCellFaces.mesh];
        if (this.beamPools) out.push(this.beamPools.group);
        return out;
      },
    }, options?.concertCrowd);
    this.deckSheen = new DeckSheenController(
      this.renderTier,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    if (this.renderSettings.deckSheen && !this.xrShowLighting) {
      this.deckSheen.apply(this.mats.stageDeck, true);
    }
    setWetDeckMaterial(
      this.mats.stageDeck,
      this.renderSettings.lookWetDeck && this.renderTier === 'high',
    );
    this.crowdLighting = new CrowdLightingController(this.renderTier);
    if (this.renderSettings.crowdLighting) {
      this.crowdLighting.setEnabled(true);
    }

    // Tour text offscreen texture for LED wall mode 6
    this.textCanvas = document.createElement('canvas');
    this.textCanvas.width = 1024;
    this.textCanvas.height = 1024;
    this.textTex = new THREE.CanvasTexture(this.textCanvas);
    this.updateTourTextTexture(initialState.led.tourText);
    void document.fonts.ready.then(() => {
      if (this.renderer.domElement.parentElement === this.container) this.updateTourTextTexture(this.lastTourText);
    });

    this.scene.add(this.rigGroup);
    this.userModels = new UserModelManager(() => {
      this.applyOrganizationView();
      this.invalidateLinkedGeometry();
      this.setLinkedSelection(this.linkedSelection);
      this.invalidateLuxScene();
    }, this.renderer);
    if (this.xrShowLighting) {
      this.userModels.setDeferMountForXrAdmission(true);
    }
    this.scene.add(this.userModels.group);
    this.particles = new AtmosphericParticles(this.renderTier);
    this.particles.setFallingCo2(this.renderSettings.fallingCo2);
    if (this.renderSettings.litPuffs) {
      this.particles.setLitPuffs(true);
    }
    this.scene.add(this.particles.group);

    this.rebuildRig(initialRig, options?.stage, options?.crowd);
    this.syncQualityPresentation();
    if (this.renderTier !== 'low') {
      void this.preloadBeamProfileResolver();
    }
    this.setShowState(initialState);
    this.setCameraPreset('foh');
    this.camera.position.copy(this.cameraTargetPos);
    this.controls.target.copy(this.cameraTargetLook);

    // Handle container resize cleanly
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.startLoop();
    } catch (error) {
      try { this.dispose(); } catch { /* preserve original constructor failure */ }
      throw error;
    }
  }

  private applyOutputPipeline(width: number, height: number, dpr: number, bloomStrength: number) {
    this.post?.applySettings(
      width,
      height,
      dpr,
      this.renderSettings,
      this.renderTier,
      this.prefersReducedMotion,
      bloomStrength,
    );
  }

  public setRenderSettings(partial: Partial<RenderSettings>) {
    const next = parseRenderSettings({ ...this.renderSettings, ...partial });
    const prev = this.renderSettings;
    this.renderSettings = next;
    if (next.phoneFrameRate === 'full') this.framePacing.forceFull(performance.now(), 'always-full-rate');
    if (prev.reducedEffects !== next.reducedEffects) this.syncCrowdDanceStrength();
    if (prev.crowdDanceMode !== next.crowdDanceMode || prev.crowdWaveRate !== next.crowdWaveRate) {
      this.setCrowdDanceChoreography(next.crowdDanceMode, next.crowdWaveRate);
    }
    this.syncDetailedHumanPolicy();
    this.syncAtmospherePolicy();
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const dpr = this.renderer.getPixelRatio();
    if (
      prev.bloom !== next.bloom ||
      prev.aa !== next.aa ||
      prev.lookOutput !== next.lookOutput ||
      prev.trueColour !== next.trueColour ||
      prev.reducedEffects !== next.reducedEffects
    ) {
      this.applyOutputPipeline(w, h, dpr, this.currentState.bloomStrength);
    }
    if (prev.fallingCo2 !== next.fallingCo2) {
      this.particles.setFallingCo2(next.fallingCo2);
    }
    if (prev.videoSrgbDecode !== next.videoSrgbDecode || prev.lookOutput !== next.lookOutput) {
      this.bindScreenTexture();
      const decodeVideo = resolveEffectiveLookOutput(next, this.renderTier, this.prefersReducedMotion).videoSrgbDecode;
      for (const player of this.secondaryPlayers.values()) {
        player.setVideoSrgbDecode(decodeVideo);
      }
    }
    if (prev.prismPools !== next.prismPools && this.currentRig) {
      this.rebuildBeamPools(true);
    }
    if (prev.ledAngularResponse !== next.ledAngularResponse) {
      this.applyLedAngularResponse(next.ledAngularResponse);
    }
    if (prev.deckSheen !== next.deckSheen && !this.webXrLease && !this.xrShowLighting) {
      this.deckSheen.apply(this.mats.stageDeck, next.deckSheen);
    }
    if (prev.lookWetDeck !== next.lookWetDeck) {
      // The PMREM composition is construction-only to guarantee one persistent target. This live
      // path still isolates the zero-texture material cost for probe measurements.
      setWetDeckMaterial(this.mats.stageDeck, next.lookWetDeck && this.renderTier === 'high');
    }
    if (prev.crowdLighting !== next.crowdLighting) {
      this.crowdLighting.setEnabled(next.crowdLighting);
      if (next.crowdLighting) {
        this.syncCrowdLightingFromCommittedState();
      }
    }
    if (prev.litPuffs !== next.litPuffs) {
      if (next.litPuffs) {
        this.refreshCommittedFixtureWorldTransforms();
        this.particles.setLitPuffs(true, this.buildParticleLightingUpdate());
      } else {
        this.particles.setLitPuffs(false);
      }
    }
    if (prev.ildaScanEnergy !== next.ildaScanEnergy && this.activeIldaClip) {
      this.syncIldaScanEnergyResources(next.ildaScanEnergy);
    }
    if (prev.lookNeonFrame !== next.lookNeonFrame || prev.trueColour !== next.trueColour) {
      this.neonFrame.setPolicy(next.lookNeonFrame, next.trueColour);
    }
    this.syncQualityPresentation();
    if (this.webXrLease) this.applyWebXrVisualSuppression();
  }

  /** Wave E1/E2: Minimal read-only bindings exposed to the desktop Cinematic pipeline (~60 B). */
  public getCinematicBindings(): CinematicEngineBindings {
    return {
      batchGroup: this.batcher?.group ?? null,
      sideFills: this.sideFills,
    };
  }

  /** Wave D3/E1: Apply device-local quality presentation extras without mutating authored ShowState. */
  public setQualityPresentation(presentation: QualityPresentationExtras, cinematic?: CinematicDepthFlags) {
    this.qualityPresentation = {
      fixtureProxies: Boolean(presentation.fixtureProxies),
      showCoupledFill: Boolean(presentation.showCoupledFill),
      ledHdrGain: Boolean(presentation.ledHdrGain),
      contactGrounding: Boolean(presentation.contactGrounding),
    };
    if (cinematic) {
      this.post?.setCinematicFlags?.(cinematic);
    }
    this.syncQualityPresentation();
  }

  private getEffectiveLedEmissiveGain(): number {
    if (!this.surfaceLightingRuntime) return 1.0;
    return this.surfaceLightingRuntime.resolveLedEmissiveGain({
      ledHdrGain: this.qualityPresentation.ledHdrGain,
      tier: this.renderTier,
      xrActive: this.webXrLease !== null || Boolean(this.xrShowLighting),
      trueColour: this.renderSettings.trueColour,
      reducedEffects: this.renderSettings.reducedEffects,
      prefersReducedMotion: this.prefersReducedMotion,
    });
  }

  /** The two side lights follow the brightest beams on a desktop and in the headset show, but not in Studio VR. */
  private isFixtureProxiesEffective(): boolean {
    return (
      this.surfaceLightingRuntime !== null &&
      this.qualityPresentation.fixtureProxies &&
      this.renderTier === 'high' &&
      (this.webXrLease === null || Boolean(this.xrShowLighting)) &&
      !this.renderSettings.trueColour
    );
  }

  /** The front key light comes with the show-coupled fill on a desktop, and with the side lights in the headset show. */
  private isStageKeyEffective(): boolean {
    return this.isShowCoupledFillEffective() || (Boolean(this.xrShowLighting) && this.isFixtureProxiesEffective());
  }

  private isShowCoupledFillEffective(): boolean {
    return (
      this.surfaceLightingRuntime !== null &&
      this.qualityPresentation.showCoupledFill &&
      this.renderTier === 'high' &&
      this.webXrLease === null &&
      !this.xrShowLighting &&
      !this.renderSettings.trueColour
    );
  }

  /** Puts the neutral key light out front, sized to this stage, or back at its old fixed spot. */
  private placeStageKey(focused: boolean) {
    const rig = this.currentRig;
    if (focused && !this.stageKeyPose && rig) {
      this.stageKeyPose = this.surfaceLightingRuntime!.resolveStageKeyPose(rig.stageWidth, rig.stageDepth, rig.stageHeight);
    }
    const pose = focused ? this.stageKeyPose : null;
    if (pose === this.placedStageKeyPose) return;
    this.placedStageKeyPose = pose;
    const key = this.scenicKey;
    if (pose) {
      key.position.set(...pose.position);
      key.target.position.set(...pose.target);
    } else {
      key.position.set(-3, 12, 10);
      key.target.position.set(0, 2.8, -0.5);
    }
    key.angle = pose ? pose.angle : 0.80;
    key.penumbra = pose ? this.surfaceLightingRuntime!.stageKey.penumbra : 0.76;
    key.distance = pose ? 0 : 33;
    key.decay = pose ? 0 : 1.65;
    key.target.updateMatrixWorld();
  }

  private isPresetContactGroundingEffective(): boolean {
    return (
      this.surfaceLightingRuntime !== null &&
      this.qualityPresentation.contactGrounding &&
      this.renderTier === 'high' &&
      this.webXrLease === null &&
      !this.xrShowLighting &&
      !this.renderSettings.trueColour
    );
  }

  private syncQualityPresentation() {
    const gain = this.getEffectiveLedEmissiveGain();
    for (const mat of this.allLedMaterials) {
      if (mat.uniforms.uEmissiveGain) {
        mat.uniforms.uEmissiveGain.value = gain;
      }
    }
    if (!this.isFixtureProxiesEffective() && this.fixtureProxiesApplied) {
      this.restoreLegacySideFills();
    }
    if (this.surfaceLightingRuntime) {
      void this.opticsDirector.setDesktopPresetContactGrounding(this.isPresetContactGroundingEffective());
    }
  }

  private restoreSingleLegacySideFill(index: number) {
    const light = this.sideFills[index];
    const pose = this.legacySideFillPoses[index];
    if (!light) return;
    if (pose) {
      light.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
      light.target.position.set(pose.target[0], pose.target[1], pose.target[2]);
      light.target.updateMatrixWorld();
    }
    light.color.setHex(0xffdad0);
    light.distance = 27;
    light.angle = 0.68;
    light.penumbra = 0.85;
    light.decay = 1.55;
  }

  private restoreLegacySideFills() {
    for (let i = 0; i < this.sideFills.length; i++) {
      this.restoreSingleLegacySideFill(i);
    }
    this.fixtureProxiesApplied = false;
    this.boundFixtureProxies.fill(null);
  }

  /** Update the system accessibility signal without changing the stored device preference. */
  public setPrefersReducedMotion(enabled: boolean) {
    const next = Boolean(enabled);
    if (next === this.prefersReducedMotion) return;
    this.prefersReducedMotion = next;
    this.syncCrowdDanceStrength();
    this.syncAtmospherePolicy();
    this.syncQualityPresentation();
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.applyOutputPipeline(w, h, this.renderer.getPixelRatio(), this.currentState.bloomStrength);
  }

  private syncAtmospherePolicy() {
    this.atmosphereLook.setPolicy(
      resolveEffectiveAtmosphere(this.renderSettings, this.renderTier, this.prefersReducedMotion),
    );
  }

  private refreshCommittedFixtureWorldTransforms() {
    for (let i = 0; i < this.movingFixtures.length; i++) {
      const fx = this.movingFixtures[i];
      if (fx.lastPreviewIntensity <= 0.001) continue;
      fx.head.updateWorldMatrix(true, false);
      const he = fx.head.matrixWorld.elements;
      const sign = fx.isFloor ? 1 : -1;
      const ax = he[4] * sign;
      const ay = he[5] * sign;
      const az = he[6] * sign;
      const lenSq = ax * ax + ay * ay + az * az;
      const invLen = lenSq > 1e-12 ? 1 / Math.sqrt(lenSq) : 0;
      fx.lastWorldX = he[12];
      fx.lastWorldY = he[13];
      fx.lastWorldZ = he[14];
      fx.lastAimX = invLen > 0 ? ax * invLen : 0;
      fx.lastAimY = invLen > 0 ? ay * invLen : -1;
      fx.lastAimZ = invLen > 0 ? az * invLen : 0;
    }
  }

  private buildParticleLightingUpdate(): ParticleLightingUpdate {
    const camera = this.viewportCamera;
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.cameraFwdScratch);
    const pl = this.particleLightingScratch;
    pl.beams = this.movingFixtures;
    pl.blackout = this.lastCrowdFrameInputs.blackout;
    pl.master = this.lastCrowdFrameInputs.master;
    pl.roomGain = this.lastCrowdFrameInputs.roomGain;
    pl.camPosX = camera.position.x;
    pl.camPosY = camera.position.y;
    pl.camPosZ = camera.position.z;
    pl.camFwdX = this.cameraFwdScratch.x;
    pl.camFwdY = this.cameraFwdScratch.y;
    pl.camFwdZ = this.cameraFwdScratch.z;
    return pl;
  }

  /**
   * Refresh crowd show-light uniforms from the most recent committed preview-light snapshot
   * without advancing simulation time or re-entering stateful flash governors.
   */
  private syncCrowdLightingFromCommittedState() {
    if (!this.crowdLighting?.isActive() && !this.detailedCrowdLighting.isActive()) return;
    this.refreshCommittedFixtureWorldTransforms();
    this.crowdLighting.updateFromScene(this.movingFixtures, this.lastCrowdFrameInputs);
    this.detailedCrowdLighting.updateFromScene(this.movingFixtures, this.lastCrowdFrameInputs);
  }

  private applyLedAngularResponse(enabled: boolean) {
    for (const mat of this.allLedMaterials) {
      const currentlyOn = mat.defines?.[LED_ANGULAR_DEFINE] === 1;
      if (currentlyOn === enabled) continue;
      mat.defines = enabled ? { [LED_ANGULAR_DEFINE]: 1 } : {};
      mat.needsUpdate = true;
    }
  }

  /**
   * Dispose and rebuild `BeamPools` with current `renderSettings.prismPools` and `renderTier`.
   * When `refill` is true (e.g. toggling `prismPools` at a frozen frame), synchronously
   * repopulates pool instances from the committed fixture state without advancing simulation time.
   */
  private rebuildBeamPools(refill: boolean, restoreFrom?: BeamPools) {
    this.beamPools?.dispose();
    const rig = this.currentRig;
    if (!rig) return;
    const gl = this.renderer.getContext();
    // Three.js 0.187.0 emits GLSL ES 3.00 core `dFdx`/`dFdy` on WebGL2 and removed WebGL1 `extensions.derivatives`;
    // require a real WebGL2 context before compiling `POOL_FRAGMENT_PRISM`, falling back to `POOL_FRAGMENT_BASE` otherwise.
    const derivativesSupported = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    this.beamPools = new BeamPools(
      this.movingFixtures.length,
      rig.stageWidth,
      rig.stageDepth,
      rig.stageHeight,
      rig.platforms,
      {
        prism: this.renderSettings.prismPools,
        gobo: this.opticsDirector.isGoboActive(),
        goboTextures: this.opticsDirector.getGoboTextures(),
        tier: this.renderTier,
        derivativesSupported,
        restoreFrom,
      },
    );
    this.scene.add(this.beamPools.group);
    if (refill) {
      this.beamPools.begin();
      const t = this.lastPoolTime;
      for (const fx of this.movingFixtures) {
        if (!fx.root.visible || fx.lastPoolIntensity <= 0.001) continue;
        const prismMix = fx.type === 'beam' ? Number(fx.beamMat.uniforms.uPrism.value) : 0;
        const phase = prismMix > 0.001 ? prismPhase(t, Number(fx.beamMat.uniforms.uSeed.value)) : 0;
        const gVec = fx.beamMat.uniforms.uGobo?.value as THREE.Vector4 | undefined;
        this.beamPools.add(
          fx.beamMesh,
          fx.type,
          fx.isFloor,
          fx.beamMat.uniforms.uColor.value as THREE.Color,
          fx.lastPoolIntensity,
          fx.optics,
          prismMix,
          phase,
          fx.frustum,
          fx.prismTopology,
          gVec ? gVec.x : 0,
          gVec ? gVec.y : 0,
          gVec ? gVec.z : 0,
          gVec ? gVec.w : 0,
        );
      }
      this.beamPools.finish();
    }
  }

  public getRenderSettings(): RenderSettings {
    return { ...this.renderSettings };
  }

  private applyWebXrVisualSuppression() {
    // Sprint 1b restored atmosphereLook & wetDeck; Sprint 2 restored neonFrame;
    // Sprint 6 restores stereo-validated litPuffs on high-tier XR (<= 24 puffs/batch cap)
    // while keeping low-tier standalone XR suppressed for mobile GPU fill-rate headroom.
    this.neonFrame.setPolicy(this.renderSettings.lookNeonFrame, this.renderSettings.trueColour);
    this.syncAtmospherePolicy();
    // XR surface restriction (Wave D DL5/D3): release desktop deckSheen textures and disable
    // desktop presentation extras while WebXR owns the renderer.
    this.deckSheen.apply(this.mats.stageDeck, false);
    this.syncDeckDetail();
    this.syncQualityPresentation();
    setWetDeckMaterial(this.mats.stageDeck, this.renderSettings.lookWetDeck && this.renderTier === 'high');
    const allowXrLitPuffs = this.renderSettings.litPuffs && this.renderTier === 'high';
    this.particles.setXrPuffCap(allowXrLitPuffs ? 24 : null);
    if (this.particles.isLitPuffsEnabled() !== allowXrLitPuffs) {
      if (allowXrLitPuffs) {
        this.refreshCommittedFixtureWorldTransforms();
        this.particles.setLitPuffs(true, this.buildParticleLightingUpdate());
      } else {
        this.particles.setLitPuffs(false);
      }
    }
  }

  public setGlareEnabled(enabled: boolean): void {
    this.glareUserEnabled = Boolean(enabled);
    this.glareSystem?.setEnabled(this.glareUserEnabled);
  }

  /** Preload lazy Sprint 3 gobo generator module without allocating GPU textures until enabled. */
  public preloadGoboAtlas(): Promise<void> {
    return this.opticsDirector.preloadGoboAtlas();
  }

  /** Preload lazy 9-profile primary-source touring fixture catalog outside startup closure. */
  public preloadVerifiedFixtureCatalog(): Promise<readonly VerifiedFixtureProfile[]> {
    return this.opticsDirector.preloadVerifiedFixtureCatalog();
  }

  public getVerifiedFixtureProfileSync(catalogId: string | undefined): VerifiedFixtureProfile | null {
    return this.opticsDirector.getVerifiedFixtureProfileSync(catalogId);
  }

  /** Preload lazy B1 touring beam profile resolver outside startup closure and widen initial aerialSupport cones if needed. */
  public async preloadBeamProfileResolver(): Promise<void> {
    const wasLoaded = this.opticsDirector.isBeamProfileResolverLoaded();
    await this.opticsDirector.preloadBeamProfileResolver();
    if (!this.disposed && !wasLoaded) {
      this.refreshBeamAerialSupport();
    }
  }

  /** Preload lazy B2 pixel FX engine + aerial curtain blade batch outside startup closure. */
  public async preloadPixelFxSystems(): Promise<void> {
    await this.opticsDirector.preloadPixelFxSystems();
    if (!this.disposed) {
      this.syncCurtainBladeMode(!this.webXrLease);
    }
  }

  /**
   * Synchronize exclusive blade/cone ownership for multi-cell pixel bars (`X4 Bar 20`, `PXL Bar 16`).
   * Structurally excludes hidden cones from `RenderBatcher` ONLY on rig build or initial PixelFX load;
   * mid-WebXR budget step-down suppresses `CurtainBladeBatch` directly via
   * `isCurtainBladesAllowedInCurrentMode()` without rebuilding the batcher or recompiling shaders.
   */
  private syncCurtainBladeMode(rebuildBatcher = true): void {
    const batch = this.opticsDirector.getCurtainBladeBatch();
    const allowBlades =
      this.renderTier === 'high' &&
      batch !== null &&
      this.opticsDirector.isCurtainBladesAllowedInCurrentMode();
    const cap = batch?.capacity ?? 0;
    let assigned = 0;
    let changed = false;
    for (let i = 0; i < this.movingFixtures.length; i++) {
      const fx = this.movingFixtures[i];
      const nextUse = allowBlades && fx.isCurtainBar && assigned < cap;
      if (nextUse) assigned++;
      if (fx.useCurtainBlade !== nextUse) {
        fx.useCurtainBlade = nextUse;
        fx.beamMesh.userData.noBatch = nextUse;
        if (nextUse) fx.beamMesh.visible = false;
        changed = true;
      }
    }
    if (batch && this.beamDecks) {
      batch.syncVenueBounds(this.beamDecks, this.beamBackWallPlane);
    }
    if (changed && rebuildBatcher) {
      this.batcher?.rebuild(this.rigGroup);
    }
  }

  /**
   * Re-evaluate non-calibrated catalog fixtures' render-only `aerialSupport` cone envelopes once
   * the lazy `beamProfileResolver` lands, rebuilding the rig batcher only if any cone widened.
   */
  private refreshBeamAerialSupport(): void {
    if (this.renderTier === 'low' || !this.opticsDirector.isBeamProfileResolverLoaded()) return;
    let widened = false;
    for (const fx of this.movingFixtures) {
      if (fx.frustum || !fx.catalogId) continue;
      const wideSlope = this.opticsDirector.resolveWidestAerialCutoffSlopeSync(fx.catalogId, fx.type);
      if (wideSlope === null) continue;
      const topR = fx.aerialSupport.nearRadius;
      const beamLen = fx.aerialSupport.length;
      const targetFarR = topR + beamLen * Math.min(2.2, wideSlope);
      if (targetFarR <= fx.aerialSupport.farRadius + 1e-4) continue;

      const nextGeo = new THREE.CylinderGeometry(
        fx.isFloor ? targetFarR : topR,
        fx.isFloor ? topR : targetFarR,
        beamLen,
        20,
        1,
        true,
      );
      nextGeo.translate(0, (fx.isFloor ? 1 : -1) * (beamLen / 2 + fx.lensOffsetY), 0);
      if (fx.isFloor) {
        const uv = nextGeo.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
      }
      const prevGeo = fx.beamMesh.geometry;
      fx.beamMesh.geometry = nextGeo;
      prevGeo.dispose();
      fx.aerialSupport.farRadius = targetFarR;
      fx.beamProfileCache.loaded = false;
      widened = true;
    }
    if (widened) {
      this.batcher?.rebuild(this.rigGroup);
    }
  }

  /**
   * Enable or disable shared air + floor gobo projections.
   * Lazily allocates the engine-owned gobo texture singleton ONLY when enabled (0 textures when off).
   */
  public setGoboProjection(enabled: boolean, slot = 1, focusLod = 0.25): Promise<void> {
    return this.opticsDirector.setGoboProjection(enabled, slot, focusLod);
  }

  /** Preload lazy Sprint 4 optical scenery module at show load (0 GPU resources until preset active). */
  public preloadOpticalScenery(): Promise<void> {
    return this.opticsDirector.preloadOpticalScenery();
  }

  /** Activate a preset-driven concert optical scenery configuration ('none' restores 0-cost Arena baseline). */
  public setOpticalSceneryPreset(presetId: OpticalSceneryPresetId): Promise<void> {
    return this.opticsDirector.setOpticalSceneryPreset(presetId);
  }

  /**
   * Activate iconic Detroit Concert act optics — per-act gobos, optical scenery, venue grounding,
   * exponential height haze, ballad phones (Acts 1/6/7), and mirror ball + static probe (Acts 1/3).
   * Passing `null`/`undefined` cleanly resets all session optics back to baseline (zero schema change).
   */
  /**
   * Preload and switch crowd presentation to `'concert'` BEFORE calling `rebuildRig` for a Detroit
   * act so entry builds the venue once instead of rebuilding twice after async module load.
   */
  public async prepareDetroitConcertCrowd(): Promise<void> {
    if (this.preDetroitCrowdPresentation === null) {
      this.preDetroitCrowdPresentation = this.crowdPresentation;
    }
    await this.setCrowdPresentation('concert', { skipRebuild: true });
  }

  public async setDetroitActOpticalScenery(
    actId: string | null | undefined,
    options?: { skipCrowdRebuild?: boolean },
  ) {
    let crowdReady: Promise<void> | undefined;
    if (actId) {
      if (this.preDetroitCrowdPresentation === null) {
        this.preDetroitCrowdPresentation = this.crowdPresentation;
      }
      void this.preloadBeamProfileResolver();
      crowdReady = this.setCrowdPresentation('concert', { skipRebuild: options?.skipCrowdRebuild });
    } else if (this.preDetroitCrowdPresentation !== null) {
      const restore = this.preDetroitCrowdPresentation;
      this.preDetroitCrowdPresentation = null;
      crowdReady = this.setCrowdPresentation(restore, { skipRebuild: options?.skipCrowdRebuild });
    }
    const [optics, crowd] = await Promise.allSettled([
      this.opticsDirector.setDetroitActOpticalScenery(actId),
      crowdReady,
    ]);
    if (optics.status === 'rejected') throw optics.reason;
    if (crowd.status === 'rejected') throw crowd.reason;
    return optics.value;
  }

  public releaseDetroitOpticsOverride(reapplyAuthored = true, options?: { skipCrowdRebuild?: boolean }) {
    if (this.preDetroitCrowdPresentation !== null) {
      const restore = this.preDetroitCrowdPresentation;
      this.preDetroitCrowdPresentation = null;
      void this.setCrowdPresentation(restore, { skipRebuild: options?.skipCrowdRebuild });
    }
    this.opticsDirector.releaseDetroitOpticsOverride(reapplyAuthored);
  }

  /** Preload lazy Sprint 5 modules at XR show load (0 GPU textures allocated until enabled). */
  public preloadSprint5Systems(): Promise<void> {
    return this.opticsDirector.preloadSprint5Systems();
  }

  public preloadConfettiSystem(): Promise<void> {
    return this.opticsDirector.preloadConfettiSystem();
  }

  public setTimelineConfettiBurst(
    burst: import('../data/showClock').ResolvedConfettiBurst | undefined,
    running = false,
  ): void {
    this.opticsDirector.setTimelineConfettiBurst(burst, running);
  }

  /** Enable or disable Sprint 5 venue grounding (contact shadows + optional lazy 256x256 RGBA8 trim sheets). */
  public setVenueGroundingEnabled(enabled: boolean, withTrimSheets = false): Promise<void> {
    return this.opticsDirector.setVenueGroundingEnabled(enabled, withTrimSheets);
  }

  /** Enable or disable stable exponential height haze (single haze owner: swaps scene.fog cleanly). */
  public setHeightHazeEnabled(enabled: boolean): void {
    this.opticsDirector.setHeightHazeEnabled(enabled);
  }

  /** Enable or disable optional ballad phone/lighter emitters (<=300 quads, gated OFF in main-app VR). */
  public setBalladPhonesEnabled(enabled: boolean): Promise<void> {
    return this.opticsDirector.setBalladPhonesEnabled(enabled);
  }

  /** Enable or disable beam-driven disco mirror ball + analytic room dots + optional static 128x128 cubemap probe. */
  public setMirrorBallEnabled(
    enabled: boolean,
    options?: { rpm?: number; aerialSparkleFan?: boolean; staticProbe?: boolean },
  ): Promise<void> {
    return this.opticsDirector.setMirrorBallEnabled(enabled, options);
  }

  private buildWebXrFohFrame() {
    const rig = this.currentRig;
    if (!rig) return undefined;
    const rearLimit = this.room
      ? this.room.rearZ - 1.5
      : rig.venue === 'warehouse'
        ? 32
        : rig.venue === 'arena'
          ? 45
          : 60;
    const eyeCeiling = this.room ? this.room.ceilingY : this.roofY;
    const subjects = [...this.rigGroup.children.slice(1), ...Array.from(this.scenicPieces.values(), (piece) => piece.root)];
    const frame = fitAuthoredFoh(subjects, this.ledWallMats, this.camera.aspect, eyeCeiling, rearLimit, CAMERA_FOV);
    return {
      position: { x: frame.position.x, y: frame.position.y, z: frame.position.z },
      target: { x: frame.target.x, y: frame.target.y, z: frame.target.z },
    };
  }

  public getWebXrViewpointContext() {
    const obstacles = this.crowdBaseTransforms.map((person) => {
      const pose = crowdModel(person.modelId ?? 'stageforge-human-v1')
        .poses[person.pose ?? (this.crowdSeated ? 'seated' : 'standing')];
      const envelopeSafe = person.generatorVersion === 2;
      return {
        x: person.x, y: person.y, z: person.z,
        // Older motion applies hop and roll without the per-pose envelope clamp.
        radius: envelopeSafe ? pose.clearanceRadiusM : Math.max(pose.clearanceRadiusM, pose.submittedRadiusM) + 0.16,
        height: envelopeSafe ? pose.maxHeightM : Math.max(pose.maxHeightM, pose.submittedHeightM * person.scaleY) + 0.32,
      };
    });
    return { foh: this.buildWebXrFohFrame(), obstacles };
  }

  public setXrShowCinemaView(pose: XrPose, pitchRad: number) {
    if (!this.xrShowLighting || this.webXrLease || this.disposed) return;
    this.controls.enabled = false;
    this.cameraLerpActive = false;
    this.orbitAuto = false;
    this.fitCameraOnResize = false;
    const { position, orientation } = pose;
    this.camera.position.set(position.x, position.y, position.z);
    this.camera.quaternion.set(orientation.x, orientation.y, orientation.z, orientation.w);
    this.camera.rotateX(pitchRad);
    this.camera.updateMatrixWorld(true);
  }

  /** Zero-allocation camera pose readout (position, forward -Z, up +Y) for spatial audio listener sync. */
  public getCameraPoseForAudio(
    posOut: { x: number; y: number; z: number },
    fwdOut: { x: number; y: number; z: number },
    upOut: { x: number; y: number; z: number },
  ): void {
    const p = this.camera.position;
    posOut.x = p.x;
    posOut.y = p.y;
    posOut.z = p.z;
    const e = this.camera.matrixWorld.elements;
    // Column 2 negated = world forward (-Z); column 1 = world up (+Y).
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fwdOut.x = fx / fl;
    fwdOut.y = fy / fl;
    fwdOut.z = fz / fl;
    const ux = e[4], uy = e[5], uz = e[6];
    const ul = Math.hypot(ux, uy, uz) || 1;
    upOut.x = ux / ul;
    upOut.y = uy / ul;
    upOut.z = uz / ul;
  }

  /** Enable or disable lazy direct Side-by-Side (SBS) 3D stereo rendering (default off). */
  public async setSbsMode(mode: SbsStereoMode): Promise<SbsStereoMode> {
    if (mode === 'off' || this.disposed || this.webXrLease) {
      this.sbsLoadGen++;
      this.sbsMode = 'off';
      this.sbsStereoView?.setMode('off', this.renderer);
      if (!this.disposed && !this.webXrLease) this.handleResize();
      return 'off';
    }
    const gen = ++this.sbsLoadGen;
    const mod = await import('../xr/sbsStereoView');
    if (this.disposed || this.webXrLease || gen !== this.sbsLoadGen) {
      return this.sbsMode;
    }
    if (!this.sbsStereoView) {
      this.sbsStereoView = new mod.SbsStereoView('off', this.sbsIpdM);
    }
    this.sbsStereoView.setIpd(this.sbsIpdM);
    this.sbsStereoView.setMode(mode, this.renderer);
    this.sbsMode = mode;
    this.sbsStageTarget.y = (this.currentRig?.stageHeight ?? 1.5) + 1.2;
    this.neonFrame.setViewportHeight(1080);
    return mode;
  }

  public getSbsMode(): SbsStereoMode {
    return this.sbsMode;
  }

  public setSbsIpd(ipdM: number): number {
    const safe = Number.isFinite(ipdM) ? Math.max(0.055, Math.min(0.072, ipdM)) : 0.063;
    this.sbsIpdM = safe;
    if (this.sbsStereoView) return this.sbsStereoView.setIpd(safe);
    return safe;
  }

  public getSbsStereoStats(): SbsFrameStats | null {
    return this.sbsStereoView ? this.sbsStereoView.getStats() : null;
  }

  public getControlLoopSeq(): number {
    return this.controlLoopSeq;
  }

  /** Acquire the renderer's single animation-loop lease for an already-requested immersive session. */
  public async enterWebXrSession(session: XRSession, config: WebXrSessionConfig): Promise<void> {
    if (this.disposed || this.contextLost) throw new Error('The 3D renderer is unavailable.');
    if (this.dmxFrameListener) throw new Error('VR cannot start while physical output is live.');
    if (this.webXrLease) throw new Error('A VR session is already pending or active.');
    if (this.sbsMode !== 'off' || this.sbsStereoView) {
      this.sbsLoadGen++;
      this.sbsMode = 'off';
      this.sbsStereoView?.setMode('off', this.renderer);
      this.handleResize();
    }
    this.detachTransformGizmo(true, true);
    this.setWebXrPhysicalOutputInterlock(true);

    const rendererSize = this.renderer.getSize(new THREE.Vector2());
    const lease: WebXrLease = {
      session,
      onEnded: config.onEnded,
      onXrVisibility: config.onXrVisibility,
      endReason: 'system-exit',
      endListener: () => queueMicrotask(() => this.restoreWebXrLease(lease.endReason)),
      visibilityListener: () => {
        this.webXrVisibility = session.visibilityState;
        this.webXrLease?.audience?.setVisible(session.visibilityState === 'visible');
        lease.onXrVisibility?.(session.visibilityState);
      },
      rendererPixelRatio: this.renderer.getPixelRatio(),
      rendererSize,
      cameraPosition: this.camera.position.clone(),
      cameraQuaternion: this.camera.quaternion.clone(),
      cameraScale: this.camera.scale.clone(),
      cameraUp: this.camera.up.clone(),
      cameraFov: this.camera.fov,
      cameraAspect: this.camera.aspect,
      cameraNear: this.camera.near,
      cameraFar: this.camera.far,
      cameraZoom: this.camera.zoom,
      controlsEnabled: this.controls.enabled,
      controlsTarget: this.controls.target.clone(),
      cameraLerpActive: this.cameraLerpActive,
      orbitAuto: this.orbitAuto,
      fitCameraOnResize: this.fitCameraOnResize,
      litPuffs: this.particles.isLitPuffsEnabled(),
      xrEnabled: this.renderer.xr.enabled,
      audience: null,
      baseReferenceSpace: null,
      restored: false,
    };
    this.webXrLease = lease;
    this.opticsDirector.onWebXrEnter();
    this.setLuxOverlayEnabled(false);
    this.avLiveStopCallback?.();
    this.avHost?.clearAllLiveStreams();
    this.avHost?.hideOverlay();
    this.avHost?.disposePip();
    try {
      session.addEventListener('end', lease.endListener);
      session.addEventListener('visibilitychange', lease.visibilityListener);
      this.modelCache.gear?.suspend();
      this.framePacing.forceFull(performance.now(), 'inactive');
      this.syncDetailedHumanPolicy();
      this.syncAuthoredVenueShellForXr();
      this.syncStageModels();
      this.webXrLastLayerTargetPreserved = false;
      this.webXrVisibility = session.visibilityState;
      lease.onXrVisibility?.(session.visibilityState);

      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.stopControlFallbackTimer();
      this.controls.enabled = false;
      this.cameraLerpActive = false;
      this.orbitAuto = false;
      this.fitCameraOnResize = false;
      this.effectiveFullRateStrobe = false;
      this.camera.position.set(0, 0, 18);
      this.camera.quaternion.identity();
      this.camera.scale.set(1, 1, 1);
      this.camera.up.set(0, 1, 0);
      this.camera.updateMatrixWorld(true);
      this.applyWebXrVisualSuppression();
      // Stereo frames render straight to the XR layer, so the desktop composer/bloom targets are idle for the whole
      // session. Free their GPU allocations (three re-creates them lazily when desktop rendering resumes after exit).
      this.post?.releaseLostContextBindings();

      this.renderer.xr.enabled = true;
      this.renderer.xr.setReferenceSpaceType(config.referenceSpaceType);
      this.renderer.xr.setFramebufferScaleFactor(config.framebufferScale);
      this.renderer.xr.setFoveation(config.foveation);
      this.lastFrameTime = performance.now();
      this.renderer.setAnimationLoop((time: number, frame?: XRFrame) => {
        if (this.disposed || this.contextLost || this.webXrLease !== lease) return;
        this.lastRafTickMs = performance.now();
        if (this.webXrVisibility !== 'visible') {
          // Do not spend simulation or optional-effect work while the headset is hidden/system-blurred.
          this.lastFrameTime = time;
          return;
        }
        const xrCamera = this.renderer.xr.getCamera();
        if (this.xrShowLighting && !lease.audience) {
          this.clearStage(true);
          return;
        }
        const pacing = lease.audience?.pacing;
        const workStart = pacing ? performance.now() : 0;
        pacing?.begin(time, frame, xrCamera);
        lease.audience?.update(frame, time / 1000, xrCamera);
        const layerTarget = this.renderer.getRenderTarget();
        this.webXrFrameLeftCalls = 0;
        this.webXrFrameLeftTris = 0;
        this.webXrFrameRightCalls = 0;
        this.webXrFrameRightTris = 0;
        this.webXrFrameSharedCalls = 0;
        this.webXrFrameSharedTris = 0;
        this.webXrEyeMeasureActive = true;
        try {
          this.runControlTick(time, 'draw', 'xr');
        } finally {
          this.webXrEyeMeasureActive = false;
        }
        this.webXrLastLayerTargetPreserved = layerTarget !== null && this.renderer.getRenderTarget() === layerTarget;
        this.webXrFrames++;
        this.webXrLastViews = xrCamera.cameras.length;
        this.webXrLastCalls = this.renderer.info.render.calls;
        this.webXrLastTriangles = this.renderer.info.render.triangles;
        if (this.webXrLastCalls > 0) {
          const views = Math.max(1, this.webXrLastViews);
          const leftCalls = this.webXrFrameLeftCalls + this.webXrFrameSharedCalls;
          const leftTris = this.webXrFrameLeftTris + this.webXrFrameSharedTris;
          const rightCalls = views > 1 ? this.webXrFrameRightCalls + this.webXrFrameSharedCalls : 0;
          const rightTris = views > 1 ? this.webXrFrameRightTris + this.webXrFrameSharedTris : 0;
          this.webXrLastEyeCalls[0] = leftCalls;
          this.webXrLastEyeCalls[1] = rightCalls;
          this.webXrLastEyeTriangles[0] = leftTris;
          this.webXrLastEyeTriangles[1] = rightTris;
          const maxEyeCalls = views > 1 ? Math.max(leftCalls, rightCalls) : leftCalls;
          const maxEyeTris = views > 1 ? Math.max(leftTris, rightTris) : leftTris;
          this.webXrMaxEyeCalls = maxEyeCalls;
          this.webXrMaxEyeTriangles = maxEyeTris;
          if (maxEyeCalls > this.webXrPeakMaxEyeCalls) this.webXrPeakMaxEyeCalls = maxEyeCalls;
          if (maxEyeTris > this.webXrPeakMaxEyeTriangles) this.webXrPeakMaxEyeTriangles = maxEyeTris;
          const perViewCalls = Math.ceil(this.webXrLastCalls / views);
          const perViewTriangles = Math.ceil(this.webXrLastTriangles / views);
          const textures = this.renderer.info.memory.textures;
          if (views > this.webXrPeakViews) this.webXrPeakViews = views;
          if (this.webXrLastCalls > this.webXrPeakCalls) this.webXrPeakCalls = this.webXrLastCalls;
          if (perViewCalls > this.webXrPeakPerViewCalls) this.webXrPeakPerViewCalls = perViewCalls;
          if (this.webXrLastTriangles > this.webXrPeakTriangles) this.webXrPeakTriangles = this.webXrLastTriangles;
          if (perViewTriangles > this.webXrPeakPerViewTriangles) this.webXrPeakPerViewTriangles = perViewTriangles;
          if (textures > this.webXrPeakTextures) this.webXrPeakTextures = textures;
          const visibleFrame = this.webXrVisibility === 'visible';
          if (this.xrShowLighting) {
            this.opticsDirector.recordXrBudgetFrame(
              maxEyeCalls,
              maxEyeTris,
              XR_SHOW_MAX_CALLS_PER_VIEW,
              XR_SHOW_MAX_TRIS_PER_VIEW,
              visibleFrame,
            );
          } else {
            this.opticsDirector.recordXrBudgetFrame(
              this.webXrLastCalls,
              this.webXrLastTriangles,
              EDITOR_VR_MAX_STEREO_CALLS,
              EDITOR_VR_MAX_STEREO_TRIS,
              visibleFrame,
            );
          }
        }
        pacing?.end(performance.now() - workStart);
      });
      await this.renderer.xr.setSession(session);
      if (this.webXrLease !== lease || lease.restored) throw new Error('VR session ended during startup.');
      // Three has now attached its listeners/render target and acquired its own reference space.
      // Keep the audience origin explicit, and make failures exercise the real attached-session teardown.
      lease.baseReferenceSpace = await session.requestReferenceSpace(config.referenceSpaceType);
      if (this.webXrLease !== lease || lease.restored) throw new Error('VR session ended during reference-space setup.');
      if (config.createScene) {
        lease.audience = config.createScene(this.renderer, this.scene, session, lease.baseReferenceSpace);
      } else {
        const [{ WebXrAudienceScene }, { deriveAudienceViewpoints }] = await Promise.all([
          import('../xr/audienceScene'),
          import('../xr/audienceExperience'),
        ]);
        if (this.webXrLease !== lease || lease.restored) throw new Error('VR session ended during audience setup.');
        const { foh, obstacles } = this.getWebXrViewpointContext();
        lease.audience = new WebXrAudienceScene(this.renderer, this.scene, lease.baseReferenceSpace, {
          ...config.audience,
          viewpoints: deriveAudienceViewpoints(this.currentRig ?? {
            venue: 'arena',
            stageWidth: 22,
            stageDepth: 11,
          }, foh, obstacles),
        });
      }
      lease.audience.setVisible(this.webXrVisibility === 'visible');
      this.webXrEntries++;
      this.resetWebXrBudgetPeak();
    } catch (error) {
      lease.endReason = 'error';
      try {
        await session.end();
        // A fulfilled end() is authoritative even if a non-conforming runtime omitted the event.
        if (this.webXrLease === lease) this.restoreWebXrLease('error');
      } catch {
        // Do not restore ownership or release the physical-output latch without confirmed session end.
      }
      throw error;
    }
  }

  public async exitWebXrSession(
    reason: WebXrLease['endReason'] = 'requested-exit',
  ): Promise<void> {
    const lease = this.webXrLease;
    if (!lease || lease.restored) return;
    lease.endReason = reason;
    try {
      await lease.session.end();
    } catch {
      // Stay fail-closed until the session later emits `end` (or the page is reloaded).
      lease.endReason = 'error';
      return;
    }
    // Standards-compliant sessions dispatch `end`; keep fake/quirky runtimes fail-safe.
    if (this.webXrLease === lease) this.restoreWebXrLease(reason);
  }

  private restoreWebXrLease(reason: WebXrLease['endReason']) {
    const lease = this.webXrLease;
    if (!lease || lease.restored) return;
    lease.restored = true;
    this.webXrLease = null;
    this.webXrPhysicalOutputInterlock = this.disposed || Boolean(this.xrShowLighting);
    lease.session.removeEventListener('end', lease.endListener);
    lease.session.removeEventListener('visibilitychange', lease.visibilityListener);
    if (lease.baseReferenceSpace) this.renderer.xr.setReferenceSpace(lease.baseReferenceSpace);
    lease.audience?.dispose();
    lease.audience = null;
    lease.baseReferenceSpace = null;
    this.renderer.setAnimationLoop(null);
    if (this.disposed) {
      // Disposal releases owned scene/listener/loop resources, but it cannot restore output
      // authority when the runtime has not authoritatively ended the headset session.
      this.effectiveFullRateStrobe = false;
      this.webXrVisibility = 'visible';
      this.webXrExits++;
      lease.onEnded?.(reason);
      return;
    }
    this.renderer.xr.enabled = lease.xrEnabled;

    this.camera.position.copy(lease.cameraPosition);
    this.syncDetailedHumanPolicy();
    this.syncAuthoredVenueShellForXr();
    this.modelCache.gear?.setTargets(this.movingFixtures);
    this.syncStageAv();
    this.camera.quaternion.copy(lease.cameraQuaternion);
    this.camera.scale.copy(lease.cameraScale);
    this.camera.up.copy(lease.cameraUp);
    this.camera.fov = lease.cameraFov;
    this.camera.aspect = lease.cameraAspect;
    this.camera.near = lease.cameraNear;
    this.camera.far = lease.cameraFar;
    this.camera.zoom = lease.cameraZoom;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.controls.target.copy(lease.controlsTarget);
    this.controls.enabled = lease.controlsEnabled;
    this.cameraLerpActive = lease.cameraLerpActive;
    this.orbitAuto = lease.orbitAuto;
    this.fitCameraOnResize = lease.fitCameraOnResize;
    // Session-only full-rate opt-in is intentionally not re-armed after a VR warning cycle.
    this.effectiveFullRateStrobe = false;

    this.renderer.setPixelRatio(lease.rendererPixelRatio);
    this.renderer.setSize(lease.rendererSize.x, lease.rendererSize.y, false);
    this.post?.setSize(lease.rendererSize.x, lease.rendererSize.y, lease.rendererPixelRatio);
    this.neonFrame.setViewportHeight(this.renderer.domElement.height);
    this.neonFrame.setPolicy(this.renderSettings.lookNeonFrame, this.renderSettings.trueColour);
    this.syncAtmospherePolicy();
    if (!this.xrShowLighting) {
      this.deckSheen.apply(this.mats.stageDeck, this.renderSettings.deckSheen);
      this.syncDeckDetail();
    }
    setWetDeckMaterial(this.mats.stageDeck, this.renderSettings.lookWetDeck && this.renderTier === 'high');
    if (
      !this.contextLost && this.renderSettings.lookWetDeck && this.renderTier === 'high' &&
      this.wetDeckEnvironmentStats.composition !== 'wet-neutral'
    ) {
      this.restoreStageEnvironment(true);
    }
    this.particles.setXrPuffCap(null);
    if (lease.litPuffs && this.renderSettings.litPuffs) {
      this.refreshCommittedFixtureWorldTransforms();
      this.particles.setLitPuffs(true, this.buildParticleLightingUpdate());
    }
    this.opticsDirector.onWebXrExit();
    this.syncQualityPresentation();
    if (!this.xrShowLighting) {
      this.userModels.clearXrAdmission();
      this.syncStageModels();
      this.loadDj();
      this.applyOrganizationView();
    }
    this.webXrVisibility = 'visible';
    this.webXrExits++;
    this.lastFrameTime = performance.now();
    if (!this.disposed && !this.contextLost && this.rafId === null) this.startLoop();
    if (this.dmxFrameListener) this.startControlFallbackTimer();
    lease.onEnded?.(reason);
  }

  public resetWebXrBudgetPeak(): void {
    this.webXrPeakViews = 0;
    this.webXrPeakCalls = 0;
    this.webXrPeakPerViewCalls = 0;
    this.webXrPeakTriangles = 0;
    this.webXrPeakPerViewTriangles = 0;
    this.webXrPeakTextures = 0;
    this.webXrLastEyeCalls[0] = 0;
    this.webXrLastEyeCalls[1] = 0;
    this.webXrLastEyeTriangles[0] = 0;
    this.webXrLastEyeTriangles[1] = 0;
    this.webXrMaxEyeCalls = 0;
    this.webXrMaxEyeTriangles = 0;
    this.webXrPeakMaxEyeCalls = 0;
    this.webXrPeakMaxEyeTriangles = 0;
  }

  /** How many steps of XR_BUDGET_FALLBACK_ORDER are switched off. Cheap, for the visit report. */
  public xrFallbackStep(): number {
    return this.opticsDirector.getXrBudgetFallbackStep();
  }

  public webXrDiagnostics() {
    const lease = this.webXrLease;
    const rendererSize = this.renderer.getSize(new THREE.Vector2());
    return {
      active: Boolean(lease),
      visibility: this.webXrVisibility,
      loopOwner: lease ? 'webxr-setAnimationLoop' : this.rafId !== null ? 'window-requestAnimationFrame' : 'none',
      entries: this.webXrEntries,
      exits: this.webXrExits,
      frames: this.webXrFrames,
      lastViews: this.webXrLastViews,
      lastCalls: this.webXrLastCalls,
      lastTriangles: this.webXrLastTriangles,
      lastEyeCalls: [this.webXrLastEyeCalls[0], this.webXrLastEyeCalls[1]] as [number, number],
      lastEyeTriangles: [this.webXrLastEyeTriangles[0], this.webXrLastEyeTriangles[1]] as [number, number],
      maxEyeCalls: this.webXrMaxEyeCalls,
      maxEyeTriangles: this.webXrMaxEyeTriangles,
      peakMaxEyeCalls: this.webXrPeakMaxEyeCalls,
      peakMaxEyeTriangles: this.webXrPeakMaxEyeTriangles,
      budgetPeak: {
        views: this.webXrPeakViews,
        calls: this.webXrPeakCalls,
        perViewCalls: this.webXrPeakPerViewCalls,
        triangles: this.webXrPeakTriangles,
        perViewTriangles: this.webXrPeakPerViewTriangles,
        maxEyeCalls: this.webXrPeakMaxEyeCalls,
        maxEyeTriangles: this.webXrPeakMaxEyeTriangles,
        textures: this.webXrPeakTextures,
      },
      lastLayerTargetPreserved: Boolean(lease) && this.webXrLastLayerTargetPreserved,
      sessionListeners: lease ? 2 : 0,
      controlsEnabled: this.controls.enabled,
      rendererPixelRatio: this.renderer.getPixelRatio(),
      rendererSize: rendererSize.toArray(),
      rendererXrEnabled: this.renderer.xr.enabled,
      renderTier: this.renderTier,
      memory: {
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        programs: this.renderer.info.programs?.length ?? 0,
      },
      audience: lease?.audience?.diagnostics() ?? null,
      pacing: lease?.audience?.pacing?.diagnostics() ?? null,
      camera: {
        position: this.camera.position.toArray(),
        quaternion: this.camera.quaternion.toArray(),
        scale: this.camera.scale.toArray(),
        up: this.camera.up.toArray(),
        fov: this.camera.fov,
        aspect: this.camera.aspect,
        near: this.camera.near,
        far: this.camera.far,
        zoom: this.camera.zoom,
      },
      controlsTarget: this.controls.target.toArray(),
      composerPasses: this.post?.describePasses() ?? [],
      directRendering: Boolean(lease) || !this.post,
      physicalOutputInterlocked: this.webXrPhysicalOutputInterlock,
      physicalOutputListenerAttached: Boolean(this.dmxFrameListener),
    };
  }

  public isWebXrSessionActive(): boolean {
    return Boolean(this.webXrLease);
  }

  public activateWebXrMenuForTest(action: string) {
    this.webXrLease?.audience?.activateForTest(action);
  }

  public isWebXrPhysicalOutputInterlocked(): boolean {
    return this.webXrPhysicalOutputInterlock;
  }

  public setWebXrPhysicalOutputInterlock(active: boolean) {
    if (!active && (this.xrShowLighting || this.webXrLease || this.disposed)) return;
    this.webXrPhysicalOutputInterlock = active;
    if (active) {
      this.clearPreviewSpotlight();
      this.dmxFrameListener = undefined;
      this.stopControlFallbackTimer();
    }
  }

  public isCapturePhysicalOutputInterlocked(): boolean {
    return this.capturePhysicalOutputInterlock;
  }

  public setCaptureOutputInterlock(active: boolean) {
    if (!active && this.disposed) return;
    this.capturePhysicalOutputInterlock = active;
    if (active) {
      this.effectiveFullRateStrobe = false;
      this.dmxFrameListener = undefined;
      this.stopControlFallbackTimer();
    }
  }

  public setCaptureFrameObserver(observer: ((canvas: HTMLCanvasElement) => void) | null) {
    this.captureFrameObserver = observer;
  }

  public getCaptureBindings(): {
    readonly stillHost: StillCaptureHost;
    readonly perspectiveCamera: THREE.PerspectiveCamera;
    readonly perspectiveControls: ViewControlsLike;
    readonly getOrthoView: () => { readonly camera: THREE.OrthographicCamera; readonly controls: ViewControlsLike } | undefined;
    readonly getViewMode: () => LinkedViewMode;
    readonly setViewMode: (mode: LinkedViewMode) => void;
    readonly setPose: (pos: [number, number, number], target: [number, number, number]) => void;
    readonly isLocked: () => boolean;
  } {
    const redraw = () => {
      if (this.disposed || this.isContextLost() || this.isViewportInStandby()) return;
      if (this.lastFrameRenderedScene) this.renderViewport(0);
      else this.clearStage();
    };
    return {
      stillHost: {
        renderer: this.renderer,
        scene: this.scene,
        camera: this.viewportCamera,
        post: this.post,
        container: this.container,
        getRenderSettings: () => this.renderSettings,
        getRenderTier: () => this.renderTier,
        getPrefersReducedMotion: () => this.prefersReducedMotion,
        getBloomStrength: () => this.currentState.bloomStrength,
        isViewportInStandby: () => this.isViewportInStandby(),
        isContextLost: () => this.isContextLost(),
        getCaptureBlockedReason: () => (
          this.webXrLease
            ? 'Capture is unavailable while VR is active.'
            : this.sbsMode !== 'off'
              ? 'Exit Side-by-Side 3D stereo mode before capturing.'
              : null
        ),
        getLinkedHighlight: () => this.linkedHighlight ?? null,
        getAvOverlayGroup: () => this.avHost?.getOverlayGroup() ?? null,
        getAvOverlayGroups: () => this.avHost?.getPlanningOverlayGroups() ?? [],
        setViewportHeight: (h: number) => this.neonFrame.setViewportHeight(h),
        renderCurrentFrame: () => {
          this.stillCaptureActive = true;
          try { redraw(); } finally { this.stillCaptureActive = false; }
        },
        restoreViewport: () => this.handleResize(),
      },
      perspectiveCamera: this.camera,
      perspectiveControls: this.controls,
      getOrthoView: () => this.orthoView,
      getViewMode: () => this.linkedView.viewMode,
      setViewMode: (m) => this.setViewMode(m),
      setPose: (pos, target) => this.setProbeCameraPose(pos, target),
      isLocked: () => this.disposed || Boolean(this.webXrLease),
    };
  }

  /**
   * Toggle preview-only full-rate strobe opt-in (already policy-resolved against reduced-motion / viewer / XR).
   * Never affects physical DMX output buffers or AudioModulationState.
   */
  public setFullRateStrobePreview(enabled: boolean) {
    this.effectiveFullRateStrobe = !this.xrShowLighting && !this.capturePhysicalOutputInterlock && enabled;
  }

  public getFullRateStrobePreview(): boolean {
    return this.effectiveFullRateStrobe;
  }

  public setLinkedWorkspaceActive(active: boolean) {
    this.linkedViewportActive = active;
    if (!active) this.linkedFrameAwake = false;
  }

  private perspectivePose(): PerspectiveCameraPose {
    return {
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      zoom: this.camera.zoom,
    };
  }

  private get orthoView() {
    const viewMode = this.linkedView?.viewMode;
    return !viewMode || viewMode === 'perspective' ? undefined : this.orthoViews.get(viewMode);
  }

  private get viewportCamera() {
    return this.webXrLease ? this.camera : this.orthoView?.camera ?? this.camera;
  }

  public setViewMode(mode: LinkedViewMode) {
    if (this.linkedView.viewMode === mode || this.disposed || this.webXrLease) return;
    const previousOrtho = this.orthoView;
    const restore = this.linkedView.setViewMode(mode, this.perspectivePose());
    (previousOrtho?.controls ?? this.controls).disconnect();
    if (!previousOrtho) {
      // Settle pending damping while preserving the saved pose for the return to Perspective.
      this.controls.enableDamping = false;
      this.controls.update();
      this.controls.enableDamping = true;
      this.cameraLerpActive = false;
      this.orbitAuto = false;
      this.fitCameraOnResize = false;
    }
    if (mode === 'perspective') {
      if (restore) {
        this.camera.position.fromArray(restore.position);
        this.controls.target.fromArray(restore.target);
        this.cameraTargetPos.copy(this.camera.position);
        this.cameraTargetLook.copy(this.controls.target);
        this.camera.zoom = restore.zoom;
        this.camera.lookAt(this.controls.target);
        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld();
      }
      this.cameraLerpActive = false;
      this.orbitAuto = false;
      this.fitCameraOnResize = false;
      this.controls.connect(this.renderer.domElement);
    } else {
      let ortho = this.orthoViews.get(mode);
      if (!ortho) {
        const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.01, 220);
        if (mode === 'ortho-top') camera.up.set(0, 0, -1);
        camera.position.copy(ORTHO_DIRECTION[mode]).multiplyScalar(20);
        const controls = this.runtime?.createOrbitControls
          ? this.runtime.createOrbitControls(camera)
          : createNullViewControls();
        controls.enableRotate = false;
        controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
        controls.touches.ONE = THREE.TOUCH.PAN;
        controls.minZoom = 0.08;
        controls.maxZoom = 60;
        ortho = { camera, controls };
        this.orthoViews.set(mode, ortho);
        this.frameStage();
      }
      ortho.controls.connect(this.renderer.domElement);
    }
    if (this.post) this.post.camera = this.viewportCamera;
    this.syncViewportClip();
    if (this.transformGizmo?.isAttached()) {
      this.transformGizmo.cancelDrag();
      if (this.transformGizmo.getMode() === 'rotate' && (mode === 'ortho-front' || mode === 'ortho-side')) {
        this.detachTransformGizmo(true, true);
      } else {
        this.transformGizmo.setCamera(this.viewportCamera);
      }
    }
  }

  public setSectionClip(mode: LinkedViewMode, clip: SectionClipState) {
    this.linkedView.setSectionClip(mode, clip);
    if (mode === this.linkedView.viewMode) this.syncViewportClip();
  }

  private syncViewportClip() {
    const clip = sectionClipPlane(this.linkedView.sectionClip());
    this.sectionPlane = clip ? this.viewportClip.set(this.viewportClip.normal.fromArray(clip.normal), clip.constant) : null;
  }

  private renderViewport(deltaTime?: number) {
    this.refreshLinkedHighlight();
    const markers = this.stageOverlay;
    if (markers) markers.visible = this.canDrawStageOverlay();
    const hl = this.captureFrameObserver ? this.linkedHighlight : undefined;
    const hlv = hl?.visible;
    if (hl) hl.visible = false;
    const avOverlays = this.captureFrameObserver ? this.avHost?.getPlanningOverlayGroups() : undefined;
    const avOvVis = avOverlays?.map((g) => g.visible);
    if (avOverlays) for (const g of avOverlays) g.visible = false;
    let pipWorkLight = false;
    try {
      const ortho = this.orthoView;
      const idle = this.isLinkedViewportDrawing() && this.lastCrowdFrameInputs.master < 0.05 &&
        !this.operatorBlackout && !this.currentState.blackout && !this.linkedAudioPlaying && !this.dmxFrameListener;
      const playback = idle ? this.framePacingBypass?.() : undefined;
      const workLight = idle && playback !== 'replay' && playback !== 'recording';
      pipWorkLight = workLight;
      if (!ortho && !this.sectionPlane && !workLight) {
        this.lastWorkLightEnvIntensity = 0;
        if (this.post) this.post.render(deltaTime);
        else this.renderer.render(this.scene, this.viewportCamera);
      } else {
        const previousPlanes = this.renderer.clippingPlanes;
        const venue = ortho && this.venueRoot;
        const previousFog = this.scene.fog;
        const ambientIntensity = this.houseAmbient.intensity;
        const scenicIntensity = this.scenicKey.intensity;
        const envIntensity = this.scene.environmentIntensity;
        const venueWasVisible = venue?.visible;
        if (venue) venue.visible = false;
        if (ortho) this.scene.fog = null;
        if (workLight) {
          this.houseAmbient.intensity = Math.max(ambientIntensity, 1.4);
          this.scenicKey.intensity = Math.max(scenicIntensity, this.placedStageKeyPose ? this.surfaceLightingRuntime!.stageKey.workLight : 320);
          this.scene.environmentIntensity = Math.max(envIntensity, 0.55);
          this.lastWorkLightEnvIntensity = this.scene.environmentIntensity;
        } else {
          this.lastWorkLightEnvIntensity = 0;
        }
        if (this.sectionPlane) this.renderer.clippingPlanes = this.viewportClippingPlanes;
        try {
          if (this.post) this.post.render(deltaTime);
          else this.renderer.render(this.scene, this.viewportCamera);
        } finally {
          this.renderer.clippingPlanes = previousPlanes;
          this.scene.fog = previousFog;
          this.houseAmbient.intensity = ambientIntensity;
          this.scenicKey.intensity = scenicIntensity;
          this.scene.environmentIntensity = envIntensity;
          if (venue) venue.visible = venueWasVisible!;
        }
      }
    } finally {
      if (markers) markers.visible = false;
      if (hl && hlv !== undefined) hl.visible = hlv;
      if (avOverlays && avOvVis) for (let i = 0; i < avOverlays.length; i++) avOverlays[i].visible = avOvVis[i];
    }
    if (
      this.avHost &&
      this.avPipShotId &&
      !this.offlineSession &&
      !this.webXrLease &&
      !this.xrShowLighting &&
      !this.captureFrameObserver &&
      !this.stillCaptureActive &&
      this.avOverlayAllowed &&
      this.sbsMode === 'off'
    ) {
      const pipBlackout = this.operatorBlackout || Boolean(this.currentState.blackout);
      const ai = this.houseAmbient.intensity;
      const si = this.scenicKey.intensity;
      const ei = this.scene.environmentIntensity;
      if (pipWorkLight && !pipBlackout) {
        this.houseAmbient.intensity = Math.max(ai, 1.4);
        this.scenicKey.intensity = Math.max(si, this.placedStageKeyPose ? this.surfaceLightingRuntime!.stageKey.workLight : 320);
        this.scene.environmentIntensity = Math.max(ei, 0.55);
      }
      try {
        this.avHost.renderPipIfActive(this.renderer, this.scene, pipBlackout, performance.now(), [this.linkedHighlight]);
      } finally {
        if (pipWorkLight && !pipBlackout) {
          this.houseAmbient.intensity = ai;
          this.scenicKey.intensity = si;
          this.scene.environmentIntensity = ei;
        }
      }
    }
    if (this.sideCam && this.sideCamTarget && this.sideCam.shot >= 0 && this.sideCamEligible()) {
      // The crowd stands behind the side camera, so hiding it saves most of the cost.
      const hide = this.sideCamHide;
      hide.length = 0;
      hide.push(this.linkedHighlight); // crowdMesh is already one of crowdBatches
      for (const b of this.crowdBatches) hide.push(b.mesh, b.phonesMesh);
      if (this.detailedHumans) for (const b of this.detailedHumans.batches) hide.push(b.mesh);
      this.sideCam.render({
        renderer: this.renderer,
        scene: this.scene,
        wing: this.sideCamTarget,
        blackout: this.operatorBlackout || Boolean(this.currentState.blackout),
        nowMs: performance.now(),
        hide,
        large: this.sideCamTarget === this.ledWallMats[0],
      });
    }
  }

  private sideCamEligible(): boolean {
    return this.renderTier === 'high' && !this.xrShowLighting && !this.webXrLease && !this.offlineSession
      && !this.captureFrameObserver && !this.stillCaptureActive && this.sbsMode === 'off'
      && !this.prefersReducedMotion && !this.disposed && this.opticsDirector.sideCamerasAllowed();
  }

  private updateSideCamera(demo: import('./avCameraPip').SideCameraPosition | undefined, brightness: number, ownStage = false) {
    const target = ownStage
      ? ((this.customTex || this.missingScreenTex)
        ? null
        : (this.sideCamWing ?? ((this.liveScreenTexture || this.mainBorrowedTex) ? null : (this.ledWallMats[0] ?? null))))
      : this.sideCamWing;
    if (target !== this.sideCamTarget) {
      if (this.sideCam) {
        this.sideCam.shot = -1;
        this.sideCam.live = false;
      }
      this.sideCamLive = false;
      this.bindScreenTexture();
      this.sideCamTarget = target;
    }
    const inAct = Boolean(demo?.lightingProfileId?.startsWith('detroit-act-'));
    if (this.sideCamEligible() && (inAct || ownStage) && target && this.sideCamBaseY !== null) {
      if (!this.sideCam) {
        if (!this.sideCamLoading) {
          this.sideCamLoading = true;
          void import('./avCameraPip').then(({ AvSideScreenCamera }) => {
            if (!this.disposed) this.sideCam ??= new AvSideScreenCamera();
          }).catch(() => {});
        }
        return;
      }
      this.sideCamGraphicsMode = Number(target.uniforms.uMode.value);
      const live = this.sideCam.tick({
        pos: demo, wing: target, baseY: this.sideCamBaseY, nowMs: performance.now(), brightness,
        graphicsMode: this.sideCamGraphicsMode, ownStage,
      });
      if (this.sideCamLive && !live) this.bindScreenTexture();
      this.sideCamLive = live;
    } else if (this.sideCam && (this.sideCam.shot >= 0 || this.sideCam.live || this.sideCamLive)) {
      this.sideCam.shot = -1;
      this.sideCam.live = false;
      this.sideCamLive = false;
      this.bindScreenTexture();
    }
  }

  /** The Studio's own headset preview has no DJ figure. The headset show page has one. */
  private djHiddenInEditorVr(): boolean {
    return this.webXrLease !== null && !this.xrShowLighting;
  }

  private loadDj() {
    const sil = this.djSilhouette;
    const strip = this.djStripMat;
    if (this.djHiddenInEditorVr() || this.djPerformer || this.djLoading || !sil?.parent || !strip) return;
    this.djLoading = true;
    void import('./djPerformer').then(({ createDjPerformer }) => {
      this.djLoading = false;
      if (this.disposed || this.djSilhouette !== sil || this.djHiddenInEditorVr() || !sil.parent) return;
      this.djPerformer = createDjPerformer(strip);
      sil.parent.add(this.djPerformer.group);
    }).catch(() => {});
  }

  private getLinkedObjects() {
    if (!this.linkedObjects) {
      const source = this.lastRebuildSource;
      const objects = source ? linkedSelectionObjects(source, this.lastRebuildStage, this.layerView) : [];
      this.linkedObjects = new Map(objects.map(object => [object.organizationKey, object]));
    }
    return this.linkedObjects;
  }

  private getLinkedMeshes() {
    return this.linkedMeshes ??= this.runtime?.collectLinkedMeshes?.(
      this.getLinkedObjects(), this.organizationRoots, this.linkedLegacyRoots, this.scenicPieces,
      this.userModels?.getRoots(), this.deckAssembly, this.overheadDeck, this.platformDeck,
    ) ?? { keys: new Map(), objects: new Map() };
  }

  private linkedObjectFor(target: LinkedSelectionTarget) {
    const objects = this.getLinkedObjects();
    if ((target.kind !== 'truss' && target.kind !== 'prop') || target.organizationKind) {
      return objects.get(linkedSelectionKey(target));
    }
    const source = this.lastRebuildSource;
    return source ? resolveLinkedSelection(target, source, this.lastRebuildStage, this.layerView) : null;
  }

  public setLinkedSelection(selection: LinkedSelectionTarget | null) {
    const object = selection && this.linkedObjectFor(selection);
    this.linkedSelection = object ? object.target : null;
    if (!object) this.disposeLinkedHighlight();
    else if (!this.linkedHighlight) {
      const highlight = withExportRole(new THREE.Box3Helper(new THREE.Box3(), 0x67e8f9), 'preview');
      highlight.name = 'Linked view selection';
      const material = highlight.material as THREE.LineBasicMaterial;
      material.depthTest = false;
      material.depthWrite = false;
      material.transparent = true;
      material.opacity = 0.85;
      highlight.renderOrder = 90;
      this.scene.add(highlight);
      this.linkedHighlight = highlight;
    }
    this.refreshLinkedHighlight();
  }

  private invalidateLinkedGeometry() {
    this.linkedMeshes = undefined;
    this.linkedObjects = undefined;
  }

  private disposeLinkedHighlight() {
    this.linkedHighlight?.removeFromParent();
    this.linkedHighlight?.dispose();
    this.linkedHighlight = undefined;
  }

  private refreshLinkedHighlight() {
    const highlight = this.linkedHighlight;
    if (!highlight || !this.linkedSelection) return;
    const object = this.linkedObjectFor(this.linkedSelection);
    if (!object) {
      this.linkedSelection = null;
      this.disposeLinkedHighlight();
      return;
    }
    this.getLinkedBounds(object, highlight.box).expandByScalar(0.075);
  }

  private platformAt(point: THREE.Vector3, normal?: THREE.Vector3) {
    const tolerance = 1e-5;
    const objects = this.getLinkedObjects();
    let owner: LinkedObject | undefined;
    let ownerHeight = -Infinity;
    for (const deck of this.currentRig?.platforms ?? []) {
      const object = objects.get('deck:' + deck.id);
      if (!object || deck.height <= ownerHeight || Math.abs(deck.x - point.x) > deck.width / 2 + tolerance ||
        Math.abs(deck.z - point.z) > deck.depth / 2 + tolerance || point.y > deck.height + tolerance) continue;
      // Match the exposed top or fascia, even where several footprints overlap.
      const surfaceDistance = !normal || Math.abs(normal.y) > 0.5 ? Math.abs(deck.height - point.y)
        : Math.abs(normal.x) > 0.5 ? Math.abs(deck.x + normal.x * deck.width / 2 - point.x)
        : Math.abs(deck.z + normal.z * deck.depth / 2 - point.z);
      if (surfaceDistance <= tolerance) {
        owner = object;
        ownerHeight = deck.height;
      }
    }
    return owner;
  }

  public pickLinkedSelection(
    clientX: number,
    clientY: number,
    filter: SelectionFilterCategory = 'all',
  ): LinkedSelectionTarget | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (this.webXrLease || !rect.width || !rect.height || clientX < rect.left || clientX > rect.right ||
      clientY < rect.top || clientY > rect.bottom) return null;
    this.linkedPointer.set(2 * (clientX - rect.left) / rect.width - 1, 1 - 2 * (clientY - rect.top) / rect.height);
    const object = this.linkedObjectAt(this.linkedPointer, filter);
    return object?.locked ? this.linkedSelection : object?.target ?? null;
  }

  private linkedObjectAt(pointer: THREE.Vector2, filter: SelectionFilterCategory = 'all') {
    const camera = this.viewportCamera;
    camera.updateMatrixWorld();
    const ray = this.linkedRay;
    ray.layers.mask = camera.layers.mask;
    ray.layers.enable(BATCH_HIDDEN_LAYER);
    ray.setFromCamera(pointer, camera);
    const { keys } = this.getLinkedMeshes();
    const objects = this.getLinkedObjects();
    this.rigGroup.updateMatrixWorld();
    for (const piece of this.scenicPieces.values()) piece.root.updateMatrixWorld();
    this.userModels?.group.updateMatrixWorld(true);
    for (const hit of ray.intersectObjects([...keys.keys()], false)) {
      if (this.sectionPlane && this.sectionPlane.distanceToPoint(hit.point) < 0) continue;
      const depth = -this.linkedHitView.copy(hit.point).applyMatrix4(camera.matrixWorldInverse).z;
      if (depth < camera.near || depth > camera.far) continue;
      const mesh = hit.object as THREE.Mesh;
      const material = Array.isArray(mesh.material) ? mesh.material[hit.face?.materialIndex ?? 0] : mesh.material;
      if (!material?.visible) continue;
      const key = keys.get(mesh)!;
      const object = key === 'platforms' ? this.platformAt(hit.point, hit.face?.normal) : objects.get(key);
      if (!object) continue;
      // Skip non-matching categories BEFORE checking locked state so a locked matching hit still blocks (Fable).
      if (!matchesSelectionFilter(filter, object.organizationKey)) continue;
      return object;
    }
    return null;
  }

  private syncStageModels() {
    if (!this.currentRig) return;
    const models = this.lastRebuildStage?.layout?.models ?? [];
    this.userModels?.sync(this.currentRig, this.xrShowLighting || this.webXrLease
      ? models.filter(model => model.role !== 'performer') : models, this.userModelBytesResolver);
  }

  public setUserModelBytesResolver(resolver: ModelBytesResolver) {
    this.userModelBytesResolver = resolver;
    this.detailedHumans?.refreshCustomAssets();
    if (this.currentRig) {
      this.syncStageModels();
      this.applyOrganizationView();
      this.invalidateLinkedGeometry();
    }
  }

  public hasXrModelCandidates(): boolean {
    return this.userModels.hasXrCandidates();
  }

  public userModelDiagnostics() {
    return {
      entries: this.userModels.getEntryCount(),
      cachedTemplates: this.userModels.getCachedTemplateCount(),
    };
  }

  public userModelLoadStatus(): UserModelLoadStatus {
    return this.userModels.getLoadStatus();
  }

  public onUserModelStatusChange(listener: (status: UserModelLoadStatus) => void): () => void {
    return this.userModels.onStatusChange(listener);
  }

  public waitForUserModelsSettled(signal?: AbortSignal): Promise<UserModelLoadStatus> {
    return this.userModels.waitForModelsSettled(signal);
  }

  public abortPendingUserModels(): UserModelLoadStatus {
    return this.userModels.abortPendingLoads();
  }

  /**
   * Deterministically measure direct base venue render cost from the canonical FOH audience camera,
   * with procedural gear and without custom user models, detailed humans or selection helpers, so the
   * measurement never depends on desktop zoom/orbit or skipped frames.
   */
  private measureBaseVenueCostForXrAdmission(): { calls: number; triangles: number } {
    const foh = this.buildWebXrFohFrame();
    const probeCam = this.camera.clone();
    // Use a conservative Quest-3-like wide square eye projection rather than desktop narrow aspect.
    probeCam.fov = 95;
    probeCam.aspect = 1.0;
    const pos = foh?.position ?? { x: 0, y: 3.2, z: 22 };
    const tgt = foh?.target ?? { x: 0, y: (this.currentRig?.stageHeight ?? 1.5) + 1.4, z: 0 };
    probeCam.position.set(pos.x, pos.y, pos.z);
    probeCam.up.set(0, 1, 0);
    probeCam.lookAt(tgt.x, tgt.y, tgt.z);
    probeCam.updateProjectionMatrix();
    probeCam.updateMatrixWorld(true);

    const hidden = [this.userModels.group, this.linkedHighlight,
      ...this.detailedHumans?.batches.map(({ mesh }) => mesh) ?? []].filter(node => node?.visible);
    const prevTarget = this.renderer.getRenderTarget();
    const restoreGear = this.modelCache.gear?.showProcedural();
    let restoreVenue: (() => void) | undefined;
    let restoreStageDetail: (() => void) | undefined;
    try {
      restoreVenue = this.spectacle?.showXrBaseVenue();
      restoreStageDetail = this.runtime?.showProceduralStage?.(this.mats.stageDeck, this.stageDetail, this.deckAssembly, this.rigGroup, this.batcher);
      for (const node of hidden) node!.visible = false;
      this.renderer.setRenderTarget(null);
      this.renderer.info.reset();
      this.renderer.render(this.scene, probeCam);
      return {
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
      };
    } finally {
      for (const node of hidden) node!.visible = true;
      try {
        this.renderer.setRenderTarget(prevTarget);
      } finally {
        try {
          restoreStageDetail?.();
        } finally {
          try {
            restoreVenue?.();
          } finally {
            restoreGear?.();
          }
        }
      }
    }
  }

  /**
   * Deterministically admit or downgrade custom GLB models against actual base venue cost + VR ceiling.
   * For `xr-show`, uses single-eye direct scene counts; for `editor-vr`, uses stereo total (2x single-view scene).
   */
  public applyXrModelBudgetAdmission(mode: XrAdmissionMode): XrAdmissionDecision {
    const baseSingle = this.measureBaseVenueCostForXrAdmission();
    const mult = mode === 'editor-vr' ? 2 : 1;
    const decision = this.userModels.applyXrAdmission(mode, {
      calls: baseSingle.calls * mult,
      triangles: baseSingle.triangles * mult,
    });
    if (!this.webXrLease && !this.disposed && !this.contextLost) {
      this.renderer.info.reset();
      this.renderViewport(0);
    }
    return decision;
  }

  public clearXrModelBudgetAdmission(): void {
    this.userModels.clearXrAdmission();
  }

  public beginFixtureDrag3D(unitId: string, planeY: number): boolean {
    if (this.webXrLease || this.spotlight) return false;
    this.detachTransformGizmo(true, true);
    const key = 'fixture:' + unitId;
    if (this.layerAccess.locked.has(key) || this.layerAccess.hidden.has(key)) return false;
    let targetRoot: THREE.Object3D | undefined;
    for (const [root, orgKey] of this.organizationRoots) {
      if (orgKey === key) {
        targetRoot = root;
        break;
      }
    }
    if (!targetRoot) return false;
    this.endFixtureDrag3D(true);
    const savedControlsEnabled = this.controls.enabled;
    const savedOrthoControlsEnabled = this.orthoView?.controls.enabled;
    this.controls.enabled = false;
    if (this.orthoView) this.orthoView.controls.enabled = false;
    this.fixtureDrag3D = {
      unitKey: key,
      root: targetRoot,
      originalLocal: targetRoot.position.clone(),
      planeY,
      savedControlsEnabled,
      savedOrthoControlsEnabled,
    };
    return true;
  }

  public previewFixtureDrag3D(
    clientX: number,
    clientY: number,
    rig: RigConfig,
    unit: FixturePlacement,
    snapStep = 0.1,
  ): FixtureWorldPose | null {
    const active = this.fixtureDrag3D;
    if (!active || this.webXrLease) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.linkedPointer.set(2 * (clientX - rect.left) / rect.width - 1, 1 - 2 * (clientY - rect.top) / rect.height);
    const camera = this.viewportCamera;
    camera.updateMatrixWorld();
    this.linkedRay.setFromCamera(this.linkedPointer, camera);
    if (Math.abs(this.linkedRay.ray.direction.y) >= 0.15) {
      this.fixtureDragPlane.set(new THREE.Vector3(0, 1, 0), -active.planeY);
    } else {
      // Camera is looking nearly horizontally; intersect a camera-facing vertical plane through the fixture.
      const normal = new THREE.Vector3();
      camera.getWorldDirection(normal);
      normal.y = 0;
      if (normal.lengthSq() < 1e-4) return null;
      normal.normalize();
      this.fixtureDragPlane.setFromNormalAndCoplanarPoint(
        normal,
        new THREE.Vector3(unit.position.x, unit.position.y, unit.position.z),
      );
    }
    if (!this.linkedRay.ray.intersectPlane(this.fixtureDragPlane, this.fixtureDragHit)) return null;
    if (this.sectionPlane && this.sectionPlane.distanceToPoint(this.fixtureDragHit) < 0) return null;

    const worldPose = computeDraggedFixturePose(rig, unit, {
      x: this.fixtureDragHit.x,
      z: this.fixtureDragHit.z,
    }, {
      constrainToTruss: !unit.floor,
      snapStep,
    });
    let localPose: ReturnType<typeof localFixturePose>;
    try {
      localPose = localFixturePose(rig, unit, worldPose);
    } catch {
      return null;
    }
    if (unit.floor) {
      active.root.position.set(worldPose.x, worldPose.y, worldPose.z);
    } else {
      active.root.position.set(localPose.x, localPose.y, localPose.z);
    }
    active.root.updateMatrixWorld(true);
    this.refreshLinkedHighlight();
    return worldPose;
  }

  public endFixtureDrag3D(revert = false): void {
    const active = this.fixtureDrag3D;
    if (!active) return;
    this.fixtureDrag3D = null;
    if (revert) {
      active.root.position.copy(active.originalLocal);
      active.root.updateMatrixWorld(true);
      this.refreshLinkedHighlight();
    }
    if (!this.webXrLease) {
      this.controls.enabled = active.savedControlsEnabled;
      if (this.orthoView && active.savedOrthoControlsEnabled !== undefined) {
        this.orthoView.controls.enabled = active.savedOrthoControlsEnabled;
      }
    }
  }

  public setGizmoListener(listener?: {
    onCommit: (payload: GizmoCommitPayload) => boolean;
    onCancel?: () => void;
    onDetached?: () => void;
  }): void {
    this.gizmoListener = listener;
  }

  private resolveGizmoRoot(organizationKey: string): THREE.Object3D | undefined {
    if (organizationKey.startsWith('model:')) {
      return this.userModels.getRoots().get(organizationKey.slice(6));
    }
    if (organizationKey.startsWith('fixture:')) {
      for (const [root, key] of this.organizationRoots) {
        if (key === organizationKey) return root;
      }
    }
    return undefined;
  }

  private getGizmoPreviewBounds(startPose: GizmoStartPose): THREE.Box3 {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    const addStageMeshes = (root: THREE.Object3D) => {
      root.updateWorldMatrix(true, true);
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (mesh.userData.gizmoHelper || mesh.userData.exportRole === 'preview') return;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (mat && mat.transparent && mat.depthWrite === false) return;
        tmp.setFromObject(mesh);
        if (!tmp.isEmpty()) box.union(tmp);
      });
    };

    if (startPose.kind === 'truss') {
      const livePod = this.trussPods.find((p) => p.config.id === startPose.targetId);
      if (livePod) {
        addStageMeshes(livePod.group);
        // Align live motorized Y back to authored baseY so preview never captures live motor offset.
        const dy = startPose.y - livePod.currentY;
        if (!box.isEmpty() && Math.abs(dy) > 1e-4) {
          box.min.y += dy;
          box.max.y += dy;
        }
        return box;
      }
    }

    if (startPose.kind === 'scenery') {
      const piece = this.scenicPieces.get(startPose.targetId);
      if (piece) {
        addStageMeshes(piece.root);
        return box;
      }
    }

    const meshes = this.getLinkedMeshes();
    for (const mesh of meshes.objects.get(startPose.organizationKey) ?? []) {
      if (mesh.userData.gizmoHelper || mesh.userData.exportRole === 'preview') continue;
      mesh.updateWorldMatrix(true, false);
      tmp.setFromObject(mesh);
      if (!tmp.isEmpty()) box.union(tmp);
    }
    return box;
  }

  private setGizmoOrbitLocked(locked: boolean): void {
    if (locked) {
      if (!this.gizmoOrbitSaved) {
        this.gizmoOrbitSaved = {
          main: this.controls.enabled,
          ortho: this.orthoView?.controls.enabled,
        };
      }
      this.controls.enabled = false;
      if (this.orthoView) this.orthoView.controls.enabled = false;
      return;
    }
    const saved = this.gizmoOrbitSaved;
    if (!saved) return;
    this.gizmoOrbitSaved = null;
    if (!this.webXrLease && !this.fixtureDrag3D) {
      this.controls.enabled = saved.main;
      if (this.orthoView && saved.ortho !== undefined) {
        this.orthoView.controls.enabled = saved.ortho;
      }
    }
  }

  private detachTransformGizmo(revert = true, notify = false): void {
    const wasAttached = this.transformGizmo?.isAttached() ?? false;
    this.transformGizmoRequestId++;
    this.transformGizmoPendingKey = null;
    this.transformGizmo?.detach(revert);
    if (revert) this.userModels?.syncPlaceholderVisibility();
    this.setGizmoOrbitLocked(false);
    if (notify && wasAttached) {
      this.gizmoListener?.onDetached?.();
    }
  }

  private loadTransformGizmo(): Promise<ViewportTransformController> {
    if (this.transformGizmo) return Promise.resolve(this.transformGizmo);
    if (!this.transformGizmoPromise) {
      this.transformGizmoPromise = import('./ViewportTransformController').then(({ ViewportTransformController: Ctor }) => {
        const controller = new Ctor(this.scene, this.viewportCamera, this.renderer.domElement, {
          onOrbitLockChange: (locked) => this.setGizmoOrbitLocked(locked),
          onPreviewChanged: () => {
            this.userModels?.syncPlaceholderVisibility();
            this.refreshLinkedHighlight();
          },
          onCommit: (payload) => this.gizmoListener?.onCommit(payload) ?? false,
          onCancel: () => {
            this.userModels?.syncPlaceholderVisibility();
            this.gizmoListener?.onCancel?.();
          },
          isClipped: (worldPos) => Boolean(this.sectionPlane && this.sectionPlane.distanceToPoint(worldPos) < 0),
        });
        if (this.disposed) {
          controller.dispose();
        } else {
          this.transformGizmo = controller;
        }
        return controller;
      });
    }
    return this.transformGizmoPromise;
  }

  public setTransformGizmo(
    mode: GizmoMode | null,
    startPose: GizmoStartPose | null,
    caps: GizmoCapabilities | null,
    docRevision: number,
  ): boolean {
    const requestId = ++this.transformGizmoRequestId;
    this.transformGizmoPendingKey = null;
    if (!mode || !startPose || !caps || this.disposed || this.contextLost || this.webXrLease || this.spotlight || !this.currentRig) {
      this.transformGizmo?.detach(true);
      this.setGizmoOrbitLocked(false);
      return false;
    }
    const key = startPose.organizationKey;
    if (this.layerAccess.locked.has(key) || this.layerAccess.hidden.has(key)) {
      this.transformGizmo?.detach(true);
      this.setGizmoOrbitLocked(false);
      return false;
    }
    if (!caps.supported || (mode === 'translate' ? !caps.translate : !caps.rotate)) {
      this.transformGizmo?.detach(true);
      this.setGizmoOrbitLocked(false);
      return false;
    }
    const needsRoot = startPose.previewKind === 'root';
    const initialRoot = needsRoot ? this.resolveGizmoRoot(key) : undefined;
    if (needsRoot && !initialRoot) {
      this.transformGizmo?.detach(true);
      this.setGizmoOrbitLocked(false);
      return false;
    }

    const rig = this.lastRebuildSource ?? this.currentRig;
    const attachNow = (controller: ViewportTransformController) => {
      if (this.disposed || this.contextLost || this.webXrLease || this.spotlight || requestId !== this.transformGizmoRequestId) {
        return;
      }
      this.transformGizmoPendingKey = null;
      if (this.layerAccess.locked.has(key) || this.layerAccess.hidden.has(key)) {
        controller.detach(true);
        return;
      }
      const liveRoot = needsRoot ? this.resolveGizmoRoot(key) : undefined;
      if (needsRoot && !liveRoot) {
        controller.detach(true);
        return;
      }
      const previewBounds = startPose.previewKind === 'bounds'
        ? this.getGizmoPreviewBounds(startPose)
        : undefined;
      this.endFixtureDrag3D(true);
      controller.attach({
        camera: this.viewportCamera,
        mode,
        caps,
        targetRoot: liveRoot,
        previewBounds,
        startPose,
        rig,
        docRevision,
      });
    };

    if (this.transformGizmo) {
      attachNow(this.transformGizmo);
    } else {
      this.transformGizmoPendingKey = key;
      void this.loadTransformGizmo().then(attachNow, () => {
        if (requestId === this.transformGizmoRequestId) this.transformGizmoPendingKey = null;
      });
    }
    return true;
  }

  public cancelTransformGizmo(detach = false): boolean {
    if (!this.transformGizmo) return false;
    if (detach) {
      const wasDragging = this.transformGizmo.isDragging();
      this.detachTransformGizmo(true);
      return wasDragging;
    }
    return this.transformGizmo.cancelDrag();
  }

  public isGizmoPointerActive(): boolean {
    return this.transformGizmo?.isPointerActive() ?? false;
  }

  public gizmoDiagnostics(): GizmoDiagnosticsSnapshot {
    if (!this.transformGizmo) {
      return {
        attached: false,
        mode: null,
        dragging: false,
        axis: null,
        targetKey: null,
        pendingTargetKey: this.transformGizmoPendingKey,
        previewKind: null,
        boundsPreviewVisible: false,
        helperInScene: false,
        pivotScreen: null,
        handlesScreen: {},
        rigRebuildCount: this.rigRebuildCount,
      };
    }
    return {
      ...this.transformGizmo.diagnostics(this.viewportCamera),
      rigRebuildCount: this.rigRebuildCount,
    };
  }

  private getLinkedBounds(object: LinkedObject | undefined, box = this.linkedBounds) {
    box.makeEmpty();
    const platformId = object?.target.kind === 'deck' ? object.target.id : undefined;
    const deck = platformId && this.currentRig?.platforms?.find(platform => platform.id === platformId);
    if (deck) {
      box.min.set(deck.x - deck.width / 2, 0, deck.z - deck.depth / 2);
      box.max.set(deck.x + deck.width / 2, deck.height, deck.z + deck.depth / 2);
      return box;
    }
    const meshes = this.getLinkedMeshes();
    for (const mesh of object ? meshes.objects.get(object.organizationKey) ?? [] : meshes.keys.keys()) {
      const shape = mesh instanceof THREE.InstancedMesh ? mesh : mesh.geometry;
      if (!shape.boundingBox) shape.computeBoundingBox();
      if (!shape.boundingBox) continue;
      mesh.updateWorldMatrix(true, false);
      box.union(this.linkedMeshBounds.copy(shape.boundingBox).applyMatrix4(mesh.matrixWorld));
    }
    if (box.isEmpty()) {
      const { x, y, z } = object?.position ?? { x: 0, y: 0, z: 0 };
      box.min.set(x - 0.2, y - 0.2, z - 0.2);
      box.max.set(x + 0.2, y + 0.2, z + 0.2);
    }
    return box;
  }

  public frameSelection() {
    if (!this.linkedSelection || this.webXrLease) return false;
    const object = this.linkedObjectFor(this.linkedSelection);
    if (!object) return false;
    this.frameLinkedBounds(this.getLinkedBounds(object));
    return true;
  }

  public frameStage() {
    if (!this.webXrLease) this.frameLinkedBounds(this.getLinkedBounds(undefined));
  }

  private frameLinkedBounds(box: THREE.Box3) {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const mode = this.linkedView.viewMode;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    const aspect = width && height ? width / height : this.camera.aspect;
    if (mode !== 'perspective') {
      const ortho = this.orthoView;
      if (!ortho) return;
      const { camera, controls } = ortho;
      const width = mode === 'ortho-side' ? size.z : size.x;
      const height = mode === 'ortho-top' ? size.z : size.y;
      const depth = mode === 'ortho-top' ? size.y : mode === 'ortho-side' ? size.x : size.z;
      const halfHeight = Math.max(0.45, 0.60 * Math.max(height, width / aspect));
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.far = Math.max(220, depth + 10);
      camera.zoom = 1;
      camera.position.copy(center).addScaledVector(ORTHO_DIRECTION[mode], depth / 2 + 8);
      controls.target.copy(center);
      camera.updateProjectionMatrix();
      controls.update();
      camera.updateMatrixWorld();
      return;
    }
    const camera = this.camera;
    const controls = this.controls;
    camera.aspect = aspect;
    this.linkedFrameAwake = true;
    const direction = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
    if (!direction.lengthSq()) direction.set(0, 0, 1);
    const tangent = Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2) * Math.min(1, aspect);
    const radius = size.length() / 2;
    const distance = Math.max(controls.minDistance, 1.12 * radius / Math.sin(Math.atan(tangent)));
    controls.maxDistance = Math.max(controls.maxDistance, distance);
    this.cameraLerpActive = false;
    this.orbitAuto = false;
    this.fitCameraOnResize = false;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, distance);
    camera.far = Math.max(camera.far, distance + radius + 1);
    camera.updateProjectionMatrix();
    camera.lookAt(center);
    camera.updateMatrixWorld();
  }

  private selectedScreenPoint(object: LinkedObject) {
    const camera = this.viewportCamera;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    camera.updateMatrixWorld();
    const projectHit = (point: THREE.Vector3) => {
      point.project(camera);
      if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) return null;
      this.linkedPointer.set(point.x, point.y);
      if (this.linkedObjectAt(this.linkedPointer)?.organizationKey !== object.organizationKey) return null;
      return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
    };
    const point = this.getLinkedBounds(object).getCenter(new THREE.Vector3());
    const centerHit = projectHit(point);
    if (centerHit) return centerHit;
    // The center of an assembly can be empty, such as the gap inside a moving-head yoke.
    const meshes = this.getLinkedMeshes().objects.get(object.organizationKey) ?? [];
    for (const mesh of meshes.slice(0, 16)) {
      const bounds = (mesh instanceof THREE.InstancedMesh ? mesh : mesh.geometry).boundingBox;
      if (!bounds) continue;
      const hit = projectHit(bounds.getCenter(point).applyMatrix4(mesh.matrixWorld));
      if (hit) return hit;
    }
    return null;
  }

  public linkedViewDiagnostics(splitOpen: boolean) {
    const selected = this.linkedSelection;
    const visible = selected && this.linkedObjectFor(selected);
    const { geometries, textures } = this.renderer.info.memory;
    return {
      viewMode: this.linkedView.viewMode,
      splitOpen,
      perspectiveCamera: this.linkedView.perspectiveCamera(this.perspectivePose()),
      activeCameraType: this.viewportCamera.type,
      sectionClip: this.linkedView.sectionClip(),
      sectionPlane: this.sectionPlane ? { normal: this.sectionPlane.normal.toArray(), constant: this.sectionPlane.constant } : null,
      selected: selected ? { ...selected } : null,
      visibleSelected: visible ? { ...visible.target } : null,
      selectedScreenPoint: visible ? this.selectedScreenPoint(visible) : null,
      rendererMemory: { geometries, textures, programs: this.renderer.info.programs?.length ?? 0 },
    };
  }

  private handleResize() {
    if (this.webXrLease) return;
    if (this.sbsMode !== 'off' && this.sbsStereoView) {
      this.sbsStereoView.updateSavedSize(this.container.clientWidth, this.container.clientHeight);
      return;
    }
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    const aspectChanged = Math.abs(this.camera.aspect - w / h) > 0.01;
    this.camera.aspect = w / h;
    if (aspectChanged && this.fitCameraOnResize && !this.orthoView &&
      !this.linkedViewportActive) this.setCameraPreset(this.activeView);
    this.camera.updateProjectionMatrix();
    for (const { camera } of this.orthoViews?.values() ?? []) {
      camera.left = -camera.top * w / h;
      camera.right = -camera.left;
      camera.updateProjectionMatrix();
    }
    const dpr = Math.min(window.devicePixelRatio || 1, maxPixelRatioForTier(this.renderTier));
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.post?.setSize(w, h, dpr);
    this.neonFrame.setViewportHeight(this.renderer.domElement.height);
  }

  /**
   * Read-only GPU/memory stats exposed via `?probe` for Playwright budget & leak assertions.
   * `calls` and `triangles` cover the whole last frame (scene, bloom and output passes).
   * `visibleMeshes` counts meshes whose full ancestor chain is visible AND whose layer intersects `camera.layers`
   * (excluding hidden layer-31 batch originals, while remaining an eligible-mesh count prior to frustum culling).
   */
  public renderStats() {
    let objects = 0, meshes = 0, visibleMeshes = 0, autoUpdating = 0;
    const camLayers = this.viewportCamera.layers;
    const walk = (node: THREE.Object3D, ancestorVisible: boolean) => {
      objects++;
      if (node.matrixAutoUpdate) autoUpdating++;
      const selfVisible = ancestorVisible && node.visible;
      if ((node as THREE.Mesh).isMesh) {
        meshes++;
        if (selfVisible && node.layers.test(camLayers)) visibleMeshes++;
      }
      for (let i = 0; i < node.children.length; i++) {
        walk(node.children[i], selfVisible);
      }
    };
    walk(this.scene, true);
    return {
      tier: this.renderTier,
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
      gearMeshes: this.modelCache.gear?.housingCount ?? 0,
      objects,
      meshes,
      visibleMeshes,
      autoUpdating,
      batching: this.batcher?.stats() ?? null,
    };
  }

  /**
   * Comprehensive Sprint 15 graphics configuration & resource snapshot (probe only).
   * Reports drawing-buffer/CSS sizes, DPR, tier, backend, AA/bloom settings, active passes,
   * particle counts/caps, ILDA segment counts, and estimated offscreen render-target bytes.
   */
  public getRenderDiagnostics() {
    const stats = this.renderStats();
    const gl = this.renderer.getContext();
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const drawW = this.renderer.domElement.width;
    const drawH = this.renderer.domElement.height;
    const cssW = Math.max(1, this.container.clientWidth);
    const cssH = Math.max(1, this.container.clientHeight);
    const maxSamples = isWebGL2 ? Number(gl.getParameter(gl.MAX_SAMPLES)) : 0;
    const effectiveSamples = isWebGL2 ? Math.min(this.post?.samples ?? 0, maxSamples) : 0;

    // Count eligible meshes that pass camera frustum culling right now (on-demand only).
    const frustum = new THREE.Frustum();
    const projScreen = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    const camLayers = this.camera.layers;
    let submittedMeshes = 0;
    const walkSubmitted = (node: THREE.Object3D, ancestorVisible: boolean) => {
      const selfVisible = ancestorVisible && node.visible;
      if (!selfVisible) return;
      if ((node as THREE.Mesh).isMesh && node.layers.test(camLayers)) {
        const m = node as THREE.Mesh;
        if (!m.frustumCulled || frustum.intersectsObject(m)) submittedMeshes++;
      }
      for (let i = 0; i < node.children.length; i++) walkSubmitted(node.children[i], true);
    };
    walkSubmitted(this.scene, true);

    const activePasses = this.post?.activePassNames() ?? [];

    const lookOutput = resolveEffectiveLookOutput(this.renderSettings, this.renderTier, this.prefersReducedMotion);
    const bloomScale = resolveEffectiveBloomScale(this.renderSettings, this.renderTier, this.prefersReducedMotion);
    const bloomAllocated = this.post?.bloomAllocated ?? false;
    const bloomActive = this.post?.bloomActive ?? false;

    let ildaActiveProjectors = 0;
    let ildaVisibleSegments = 0;
    let ildaBakedSegments = 0;
    let ildaRibbonProjectors = 0;
    let ildaFallbackProjectors = 0;
    let ildaRibbonSegments = 0;
    let ildaRibbonCapacitySegments = 0;
    let ildaScanEnergyExtraBufferBytes = 0;
    let ildaScanEnergyUploadBytes = 0;
    if (this.bakedIlda) {
      ildaBakedSegments = Math.floor(this.bakedIlda.positionAttr.count / 2);
      for (const l of this.laserUnits) {
        const ribbonStats = l.ildaRibbon?.getStats();
        if (ribbonStats) {
          ildaRibbonCapacitySegments += ribbonStats.capacitySegments;
          ildaScanEnergyExtraBufferBytes += ribbonStats.extraBufferBytes;
          ildaScanEnergyUploadBytes += ribbonStats.uploadBytes;
          if (l.ildaRibbon?.mesh.visible) {
            ildaRibbonProjectors++;
            ildaRibbonSegments += ribbonStats.segments;
          } else if (l.ildaMesh?.visible && ribbonStats.fallback) {
            ildaFallbackProjectors++;
          }
        }
        if (l.ildaRibbon?.mesh.visible) {
          ildaActiveProjectors++;
          ildaVisibleSegments += ribbonStats?.segments ?? 0;
        } else if (l.ildaMesh?.visible) {
          ildaActiveProjectors++;
          ildaVisibleSegments += Math.floor(l.ildaMesh.geometry.drawRange.count / 2);
        }
      }
    }

    let debugRenderer: string | null = null;
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) debugRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
    } catch { /* ignore */ }

    const particles = this.particles.getStats();
    const prismPools: BeamPoolsStats = this.beamPools?.getStats() ?? {
      requested: this.renderSettings.prismPools,
      allocated: false,
      active: false,
      suppressedReason: this.renderSettings.prismPools ? 'memory-budget' : 'disabled',
      receiverCount: 0,
      totalInstances: 0,
      activePrismInstances: 0,
      maxReceiverPrismInstances: 0,
      receiverPrismCounts: [],
      extraBufferBytes: 0,
      uploadBytes: 0,
    };
    const renderTargetBytesEstimate = this.post?.estimateRenderTargetBytes
      ? this.post.estimateRenderTargetBytes(drawW, drawH, bloomAllocated ? bloomScale : 0, bloomAllocated)
      : estimateRenderTargetBytes({
          drawingWidth: drawW,
          drawingHeight: drawH,
          samples: effectiveSamples,
          bloomScale: bloomAllocated ? bloomScale : 0,
          bloomAllocated,
        });
    const authoredMainScreen = this.screenLayout?.find((s) => s.id === 'main-led');
    let primaryCenter: [number, number, number] | null = null;
    if (this.currentRig) {
      if (isCustomMainWall(authoredMainScreen) && authoredMainScreen) {
        const p = resolveWallFrame(this.currentRig, authoredMainScreen);
        primaryCenter = [p.x, p.y, p.z];
      } else if (this.currentRig.ledWall.enabled) {
        const w = ledPlacement(this.currentRig);
        if (w.height > 0) primaryCenter = [w.x, w.y, w.z];
      }
    }
    const ledWalls = {
      angularResponseRequested: this.renderSettings.ledAngularResponse,
      angularResponseActive:
        this.allLedMaterials.length > 0 &&
        this.allLedMaterials.every((m) => m.defines?.[LED_ANGULAR_DEFINE] === 1),
      materialCount: this.allLedMaterials.length,
      primaryAndWingMaterialCount: this.ledWallMats.length,
      secondaryMaterialCount: Math.max(0, this.allLedMaterials.length - this.ledWallMats.length),
      primaryVideoDecodeActive: this.ledWallMats.some((m) => (m.uniforms.uCustomTexDecode?.value ?? 0) > 0.5),
      videoDecodeActiveMaterialCount: this.allLedMaterials.reduce(
        (count, m) => count + ((m.uniforms.uCustomTexDecode?.value ?? 0) > 0.5 ? 1 : 0),
        0,
      ),
      emissiveGain: this.getEffectiveLedEmissiveGain(),
      fogEnabled: this.allLedMaterials.length > 0 && this.allLedMaterials.every((m) => m.fog === true),
      primaryCenter,
      sideCamera: this.sideCam?.diagnostics() ?? null,
    };
    const deckSheen: DeckSheenStats = this.deckSheen.getStats();
    const wetDeck: WetDeckEnvironmentStats = {
      ...this.wetDeckEnvironmentStats,
      requested: this.renderSettings.lookWetDeck,
      persistentTargetCount: this.environmentTarget ? 1 : 0,
      active:
        this.environmentTarget !== null &&
        this.renderSettings.lookWetDeck &&
        this.renderTier === 'high' &&
        this.wetDeckEnvironmentStats.composition === 'wet-neutral',
      sceneOwnsTargetTexture: this.environmentTarget !== null && this.scene.environment === this.environmentTarget.texture,
    };
    const neonFrame: NeonFrameStats = this.neonFrame.getStats();
    const atmosphere = this.atmosphereLook.getStats();
    const crowd: CrowdLightingStats = this.crowdLighting.getStats();
    const litPuffs: LitPuffsStats = this.particles.getLitPuffsStats();

    return {
      schemaVersion: 1 as const,
      backend: isWebGL2 ? 'webgl2' : 'webgl1',
      tier: this.renderTier,
      ...this.framePacing.diagnostics,
      stats,
      submittedMeshes,
      cssSize: { width: cssW, height: cssH },
      drawingBufferSize: { width: drawW, height: drawH },
      devicePixelRatio: typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1,
      rendererPixelRatio: this.renderer.getPixelRatio(),
      contextAntialias: Boolean(gl?.getContextAttributes()?.antialias ?? this.contextAntialias),
      contextAntialiasRequested: this.contextAntialias,
      composerSamplesRequested: this.post?.samples ?? 0,
      composerSamplesEffective: effectiveSamples,
      maxSamples,
      aaEffective: resolveEffectiveAa(this.renderSettings.aa),
      bloomAllocated,
      bloomActive,
      bloomScale,
      bloomStrength: this.currentState.bloomStrength,
      lookOutput,
      activePasses,
      fullRateStrobePreview: this.effectiveFullRateStrobe,
      previewFlashLimiting: this.previewFlashOut.activeLimiting,
      settings: this.getRenderSettings(),
      webXr: this.webXrDiagnostics(),
      particles,
      litPuffs,
      prismPools,
      ledWalls,
      djPerformer: this.djPerformer?.diagnostics() ?? null,
      djShown: Boolean(this.djPerformer?.group.visible) && !(this.djSilhouette?.visible ?? false),
      deckSheen,
      deckDetailActive: this.deckAssembly?.getObjectByName('Deck detail')?.visible ?? false,
      trussDetailActive: this.stageDetail?.trussDetailActive(this.trussPods, this.venueRoot) ?? false,
      wetDeck,
      neonFrame,
      glare: this.glareSystem.getStats(),
      ...this.opticsDirector.getDiagnostics(),
      multiCell: this.multiCellFaces.getStats(),
      tungsten: {
        heat: this.blinderTungsten.heat,
        kelvin: this.blinderTungsten.kelvin,
        luminance: this.blinderTungsten.luminance,
      },
      venueMerge: this.batcher?.venueMergeStats() ?? { batches: 0, sources: 0, drawsSaved: 0 },
      batcher: this.batcher?.stats() ?? { batches: 0, instances: 0, released: 0, proxied: 0 },
      cinematic: this.post?.getCinematicDiagnostics?.() ?? null,
      atmosphere: {
        ...atmosphere,
        fog: [this.fog.color.r, this.fog.color.g, this.fog.color.b] as [number, number, number],
        density: this.fog.density,
        sceneOwnsFog: this.scene.fog === this.fog,
      },
      surfaceLighting: {
        shadowMapEnabled: this.renderer.shadowMap.enabled,
        spotLightCount: 1 + this.sideFills.length,
        fixtureProxiesActive: this.fixtureProxiesApplied && this.boundFixtureProxies.some(Boolean),
        boundProxyUnitIds: this.boundFixtureProxies.flatMap(fx => fx ? [fx.unitId] : []),
        proxyTargets: this.boundFixtureProxies.flatMap((fx, i) =>
          fx ? [{ unitId: fx.unitId, point: this.sideFills[i].target.position.toArray() }] : []),
        showCoupledFillActive: this.showFillOut?.active ?? false,
        showCoupledFillEnvelope: this.showFillOut?.envelope ?? 1,
        houseAmbientIntensity: this.houseAmbient.intensity,
        environmentIntensity: this.scene.environmentIntensity,
        workLightEnvironmentIntensity: this.lastWorkLightEnvIntensity,
        ledEmissiveGain: this.getEffectiveLedEmissiveGain(),
        contactGroundingPresetRequested: this.isPresetContactGroundingEffective(),
      },
      crowd,
      detailedHumans: this.detailedHumanDiagnostics(),
      ilda: {
        activeProjectors: ildaActiveProjectors,
        visibleSegments: ildaVisibleSegments,
        bakedSegments: ildaBakedSegments,
        scanEnergy: {
          requested: this.renderSettings.ildaScanEnergy,
          allocated: ildaRibbonCapacitySegments > 0,
          active: ildaRibbonProjectors > 0,
          ribbonProjectors: ildaRibbonProjectors,
          fallbackProjectors: ildaFallbackProjectors,
          activeSegments: ildaRibbonSegments,
          activeTriangles: ildaRibbonSegments * 2,
          capacitySegments: ildaRibbonCapacitySegments,
          capacityTriangles: ildaRibbonCapacitySegments * 2,
          extraBufferBytes: ildaScanEnergyExtraBufferBytes,
          uploadBytes: ildaScanEnergyUploadBytes,
        },
      },
      resources: {
        renderTargetBytesEstimate,
        prismPoolExtraBufferBytes: prismPools.extraBufferBytes,
        deckSheenExtraTextureBytes: deckSheen.extraTextureBytes,
        litPuffsExtraBufferBytes: litPuffs.extraBufferBytes,
        ildaScanEnergyExtraBufferBytes,
        lookOutputExtraGpuBytes: 0,
        neonFrameExtraBufferBytes: neonFrame.extraBufferBytes,
        wetDeckExtraGpuBytes: wetDeck.extraGpuBytes,
        atmosphereExtraGpuBytes: atmosphere.extraGpuBytes,
        sprint23ExtraGpuBytes: neonFrame.extraBufferBytes + wetDeck.extraGpuBytes + atmosphere.extraGpuBytes,
      },
      gpuTimerStatus: this.getGpuTimerStatus(),
      gpuTimerPending: this.gpuTimer?.pendingCount() ?? 0,
      contextLost: this.contextLost,
      debugRenderer,
    };
  }

  /** Lightweight read-only display diagnostics for the Display Settings popover (Wave D DL6). */
  public getDisplayDiagnostics(): {
    tier: RenderTier;
    gpuTimerStatus: import('./renderProbe').GpuTimerStatus;
    lastGpuMs: number | null;
    disjoint: boolean;
  } {
    const gpuTimerStatus = this.contextLost ? 'lost' : this.getGpuTimerStatus();
    const disjoint = this.lastGpuWasDisjoint;
    const lastGpuMs = gpuTimerStatus === 'ok' && !disjoint && typeof this.lastGpuSampleMs === 'number' && Number.isFinite(this.lastGpuSampleMs) && this.lastGpuSampleMs > 0
      ? this.lastGpuSampleMs
      : null;
    return {
      tier: this.renderTier,
      gpuTimerStatus,
      lastGpuMs,
      disjoint,
    };
  }

  private getGpuTimerStatus(): import('./renderProbe').GpuTimerStatus {
    if (this.gpuTimer) return this.gpuTimer.getStatus();
    const gl = this.renderer.getContext();
    return typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext &&
      gl.getExtension('EXT_disjoint_timer_query_webgl2') ? 'ok' : 'unsupported';
  }

  /**
   * Warmed per-frame CPU-phase + async GPU-timer benchmark (probe only; zero overhead when idle).
   */
  public async measureFrames(options?: { warmupFrames?: number; sampleFrames?: number; gpu?: boolean }): Promise<FrameMeasureReport> {
    if (this.profiler || this.profilerLoading) {
      throw new Error('A frame measurement session is already running.');
    }
    if (this.contextLost) {
      throw new Error('Cannot measure frames while WebGL context is lost.');
    }
    if (this.standby) {
      throw new Error('Cannot measure frames while StageEngine is in standby.');
    }
    const warmup = options?.warmupFrames ?? 60;
    const frames = options?.sampleFrames ?? 240;
    const useGpu = options?.gpu !== false;
    this.profilerLoading = true;
    let FrameProfilerSessionCtor: typeof import('./renderProbe').FrameProfilerSession;
    try {
      const mod = await import('./renderProbe');
      FrameProfilerSessionCtor = mod.FrameProfilerSession;
    } finally {
      this.profilerLoading = false;
    }
    if (this.disposed || this.contextLost) {
      throw new Error('Cannot measure frames while WebGL context is unavailable.');
    }
    if (this.standby) {
      throw new Error('Cannot measure frames while StageEngine is in standby.');
    }
    this.profilerUseGpu = useGpu;
    if (useGpu && !this.gpuTimer) {
      this.gpuTimer = new GpuTimerRing(this.renderer.getContext());
    }
    const session = new FrameProfilerSessionCtor(warmup, frames);
    this.profiler = session;
    this.batcher?.setSyncObserver((ms, uploadBytes) => {
      const p = this.profiler;
      if (!p) return;
      p.curBatchSyncMs += ms;
      p.curUploadBytes += uploadBytes;
    });
    return session.promise;
  }

  /** Reset particle RNG streams and pools to a deterministic seed (probe only). */
  public resetParticles(seed?: number) {
    this.particles.reset(seed);
  }

  /**
   * Deterministic presentation-step + post-bloom luminance readback hook (`?probe` only).
   * Advances simulation by `dtMs`, renders synchronously through the full output chain,
   * and returns an 8×8 WCAG luminance/red grid alongside current physical DMX bytes.
   * The development probe can supply a deterministic audio frame to the same scene evaluator.
   */
  public stepAndReadLuminance(dtMs: number, audioFrame?: AudioMetrics, elapsedMs?: number): {
    elapsedMs: number;
    grid: FrameLuminanceGrid;
    previewFlashLimiting: boolean;
    physicalDmxU1: number[];
    physicalDmxU2: number[];
  } {
    if (this.standby) throw new Error('stepAndReadLuminance called while StageEngine is in standby');
    if (elapsedMs !== undefined && (
      !Number.isFinite(elapsedMs) || elapsedMs < 0 || this.rafId !== null || this.dmxFrameListener || this.webXrLease
    )) {
      throw new Error('Fixed-time capture requires a paused, isolated preview and a nonnegative time.');
    }
    const safeDtMs = Math.max(1, Math.min(250, Number.isFinite(dtMs) ? dtMs : 16.667));
    const dt = safeDtMs / 1000;
    this.elapsed = elapsedMs === undefined ? this.elapsed + dt : elapsedMs / 1000;
    const audio = audioFrame ?? this.audioGetter(dt);
    this.renderer.info.reset();
    if (this.updateScene(dt, audio, dt, elapsedMs)) this.renderViewport(0);
    else this.clearStage();
    this.controlLoopSeq++;
    this.lastControlTickMs = performance.now();

    const gl = this.renderer.getContext();
    const w = Math.max(1, this.renderer.domElement.width);
    const h = Math.max(1, this.renderer.domElement.height);
    if (!this.readPixelsBuf || this.readPixelsW !== w || this.readPixelsH !== h) {
      this.readPixelsBuf = new Uint8Array(w * h * 4);
      this.readPixelsW = w;
      this.readPixelsH = h;
    }
    const computeGrid = this.runtime?.computeFrameLuminanceGrid;
    if (!computeGrid) {
      throw new Error('stepAndReadLuminance requires Studio runtime kit.');
    }
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.readPixelsBuf);
    return {
      elapsedMs: this.elapsed * 1000,
      // WebGL readPixels is bottom-up; flipY aligns row 0 with the top of the viewport.
      grid: computeGrid(this.readPixelsBuf, w, h, 8, 8, true),
      previewFlashLimiting: this.previewFlashOut.activeLimiting,
      physicalDmxU1: Array.from(this.physicalDmxU1),
      physicalDmxU2: Array.from(this.physicalDmxU2),
    };
  }

  /** Turn draw-call batching off or on (probe and A/B checks). */
  public setBatching(enabled: boolean, options?: { proxies?: boolean }) {
    this.batcher?.setMode(enabled, options?.proxies ?? true);
  }

  /** Render the current scene state without advancing simulation time and capture the canvas PNG (probe only). */
  public redrawAndCapture(options?: { hideBeams?: boolean; hidePools?: boolean; hideParticles?: boolean; hidePackedCrowd?: boolean; hideDetailedHumans?: boolean; hideProceduralCrowd?: boolean }): string {
    if (this.isViewportInStandby()) throw new Error('redrawAndCapture called while StageEngine is in standby');
    const savedVisibility = options?.hideBeams
      ? this.movingFixtures.map((fx) => {
        const prev = fx.beamMesh.visible;
        fx.beamMesh.visible = false;
        return prev;
      })
      : null;
    const savedPoolsVisible = options?.hidePools && this.beamPools ? this.beamPools.group.visible : null;
    if (options?.hidePools && this.beamPools) {
      this.beamPools.group.visible = false;
    }
    const savedParticlesVisible = options?.hideParticles ? this.particles.group.visible : null;
    if (options?.hideParticles) {
      this.particles.group.visible = false;
    }
    const hiddenCrowd = this.crowdBatches.flatMap(({ mesh, phonesMesh, packed }) => {
      if (!options?.hideProceduralCrowd && !(options?.hidePackedCrowd && packed)) return [];
      const hidden = [{ mesh, visible: mesh.visible }];
      if (options.hideProceduralCrowd && phonesMesh) hidden.push({ mesh: phonesMesh, visible: phonesMesh.visible });
      return hidden;
    });
    if (options?.hideDetailedHumans && this.detailedHumans) {
      hiddenCrowd.push(...this.detailedHumans.batches.map(({ mesh }) => ({ mesh, visible: mesh.visible })));
    }
    hiddenCrowd.forEach(({ mesh }) => { mesh.visible = false; });
    try {
      this.renderer.info.reset();
      this.renderViewport(0);
      return this.renderer.domElement.toDataURL('image/png');
    } finally {
      hiddenCrowd.forEach(({ mesh, visible }) => { mesh.visible = visible; });
      if (savedVisibility) {
        this.movingFixtures.forEach((fx, i) => {
          fx.beamMesh.visible = savedVisibility[i];
        });
      }
      if (savedPoolsVisible !== null && this.beamPools) {
        this.beamPools.group.visible = savedPoolsVisible;
      }
      if (savedParticlesVisible !== null) {
        this.particles.group.visible = savedParticlesVisible;
      }
    }
  }

  /** Probe only. Sample the installed lamps and optional deck spill on the presented framebuffer. */
  public blinderPreviewPixelsForTest(includeRoom = false) {
    if (this.standby) throw new Error('Blinder pixels are unavailable in standby.');
    this.renderViewport(0);
    const gl = this.renderer.getContext();
    const { width, height } = this.renderer.domElement;
    const spillLevel = this.blinderLight.intensity / 75;
    const projected = new THREE.Vector3();
    const pixels = new Uint8Array(9 * 9 * 4);
    const samplePixel = (radius: number) => {
      if (projected.z < -1 || projected.z > 1) return [];
      const x = Math.floor((1 + projected.x) * width / 2);
      const y = Math.floor((1 + projected.y) * height / 2);
      if (x < radius || x >= width - radius || y < radius || y >= height - radius) return [];
      const size = radius * 2 + 1;
      gl.readPixels(x - radius, y - radius, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let sum = 0;
      for (let i = 0; i < size * size * 4; i += 4) sum += pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
      return [{ x, y: height - 1 - y, luminance: sum / (size * size * 255) }];
    };
    const lenses = this.blinders.map(blinder => ({
      unitId: blinder.binding.unitId,
      address: blinder.binding.address,
      deliveredLevel: blinder.gdtf?.active ? blinder.gdtf.rendered.intensity
        : this.artNetPreview ? this.blinderPreview.level(blinder.binding.unitId) : spillLevel,
      lenses: blinder.lenses.flatMap(lens => {
        lens.getWorldPosition(projected).project(this.camera);
        return samplePixel(1);
      }),
    }));
    const rig = includeRoom ? this.currentRig : undefined;
    const room = rig ? [-0.30, -0.14, 0.02].flatMap(depth =>
      [-0.13, -0.06, 0, 0.06, 0.13].flatMap(widthRatio => {
        const x = rig.stageWidth * widthRatio;
        const z = rig.stageDepth * depth;
        projected.set(x, stageSurfaceHeight(rig, x, z) + 0.015, z).project(this.camera);
        return samplePixel(4);
      })) : [];
    return { lenses, room, spillLevel };
  }

  private captureCanvas: HTMLCanvasElement | null = null;

  /**
   * Render the committed scene state synchronously and copy to a bounded 2D canvas
   * before encoding to JPEG (for AI bridge `capture_frame`; never invokes probe or animation loop).
   */
  public async captureJpeg(options?: { maxWidth?: number; quality?: number; maxBytes?: number }): Promise<{
    base64: string;
    width: number;
    height: number;
    byteLength: number;
  }> {
    if (this.isViewportInStandby()) {
      throw new Error('Viewport is paused (window hidden or minimised).');
    }
    const gl = this.renderer.getContext();
    if (typeof gl?.isContextLost === 'function' && gl.isContextLost()) {
      throw new Error('WebGL context is lost.');
    }
    const srcCanvas = this.renderer.domElement;
    const srcW = srcCanvas.width;
    const srcH = srcCanvas.height;
    if (srcW <= 0 || srcH <= 0) {
      throw new Error('Viewport canvas has zero dimensions.');
    }
    const targetMaxW = Math.max(160, Math.min(1280, Math.round(options?.maxWidth ?? 1280)));
    const initialQuality = Math.max(0.3, Math.min(0.95, options?.quality ?? 0.8));
    const maxBytes = Math.max(32_768, Math.min(1024 * 1024, options?.maxBytes ?? 512 * 1024));

    const encodeAt = async (maxW: number, quality: number) => {
      const scale = Math.min(1, maxW / srcW);
      const outW = Math.max(1, Math.round(srcW * scale));
      const outH = Math.max(1, Math.round(srcH * scale));
      if (!this.captureCanvas) {
        this.captureCanvas = document.createElement('canvas');
      }
      this.captureCanvas.width = outW;
      this.captureCanvas.height = outH;
      const ctx = this.captureCanvas.getContext('2d');
      if (!ctx) throw new Error('Could not acquire 2D canvas context for JPEG capture.');
      // Render and drawImage synchronously in the same task so preserveDrawingBuffer is not needed.
      // AI frame capture includes the authored wall only.
      const primary = this.ledWallMats[0];
      const excludeLive = this.liveScreenTexture && primary;
      const mode = primary?.uniforms.uMode.value;
      if (excludeLive) {
        this.bindScreenTexture(false);
        primary.uniforms.uMode.value = LED_MODE_INDEX[this.currentState.led.visualMode];
      }
      const viewportCamera = this.post?.camera ?? this.viewportCamera;
      const highlight = this.linkedHighlight;
      const highlightVisible = highlight?.visible;
      const avOverlays = this.avHost?.getPlanningOverlayGroups() ?? [];
      const avOverlayVis = avOverlays.map((o) => o.visible);
      const maskAvLive = Boolean(this.avHost?.hasActiveLiveCapture());
      if (maskAvLive) this.avHost?.setLiveCaptureMasked(true);
      if (this.post) this.post.camera = this.camera;
      if (highlight) highlight.visible = false;
      for (const o of avOverlays) o.visible = false;
      try {
        this.renderer.info.reset();
        if (this.post) this.post.render(0);
        else this.renderer.render(this.scene, this.camera);
        ctx.drawImage(srcCanvas, 0, 0, srcW, srcH, 0, 0, outW, outH);
      } finally {
        if (this.post) this.post.camera = viewportCamera;
        if (highlight) highlight.visible = highlightVisible!;
        for (let i = 0; i < avOverlays.length; i++) avOverlays[i].visible = avOverlayVis[i];
        if (maskAvLive) this.avHost?.setLiveCaptureMasked(false);
        if (excludeLive) {
          this.bindScreenTexture();
          primary.uniforms.uMode.value = mode;
        }
      }

      const dataUrl = this.captureCanvas.toDataURL('image/jpeg', quality);
      const prefix = 'data:image/jpeg;base64,';
      if (!dataUrl.startsWith(prefix)) {
        throw new Error('Canvas JPEG encoding failed.');
      }
      const base64 = dataUrl.slice(prefix.length);
      const byteLength = Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
      return { base64, width: outW, height: outH, byteLength };
    };

    let attempt = await encodeAt(targetMaxW, initialQuality);
    if (attempt.byteLength > maxBytes) {
      attempt = await encodeAt(targetMaxW, Math.min(initialQuality, 0.6));
    }
    if (attempt.byteLength > maxBytes) {
      attempt = await encodeAt(Math.min(targetMaxW, 960), 0.55);
    }
    if (attempt.byteLength > maxBytes) {
      attempt = await encodeAt(Math.min(targetMaxW, 640), 0.5);
    }
    if (attempt.byteLength > maxBytes) {
      throw new Error(`Captured JPEG exceeded ${maxBytes} byte budget.`);
    }
    return attempt;
  }

  public getRenderTier(): RenderTier {
    return this.renderTier;
  }

  /** Load or clear an in-session ILDA (.ild) clip on all laser projectors in the rig. */
  public setIldaClip(clip: IldaClip | null) {
    this.detachIldaMeshes();
    this.activeIldaClip = clip;
    this.ildaClipRevision++;
    this.ildaPlayTime = 0;
    if (clip) this.attachIldaToLaserUnits();
  }

  /** Configure ILDA playback render mode ('both' | 'beam' | 'graphic') and frame rate (fps). */
  public setIldaSettings(mode: IldaRenderMode, fps: number) {
    this.ildaRenderMode = mode;
    this.ildaFps = Math.max(1, Math.min(120, Number.isFinite(fps) ? fps : 30));
  }

  private detachIldaMeshes() {
    for (const l of this.laserUnits ?? []) {
      if (l.ildaMesh) {
        l.ildaMesh.removeFromParent();
        l.ildaMesh = undefined;
      }
      if (l.ildaMat) {
        l.ildaMat.dispose();
        l.ildaMat = undefined;
      }
      if (l.ildaRibbon) {
        l.ildaRibbon.mesh.removeFromParent();
        l.ildaRibbon = undefined;
      }
    }
    this.bakedIlda?.dispose();
    this.bakedIlda = null;
  }

  private attachIldaToLaserUnits() {
    const ilda = this.runtime?.ilda;
    if (!ilda || !this.activeIldaClip || this.laserUnits.length === 0) return;
    const baked = new ilda.BakedIldaClip(this.activeIldaClip);
    this.bakedIlda = baked;
    for (const l of this.laserUnits) {
      const singleColor = l.laserSpec?.colorType === 'single';
      const geo = baked.createProjectorGeometry(singleColor);
      const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const mesh = withExportRole(new THREE.LineSegments(geo, mat), 'preview');
      mesh.name = 'ILDA laser projection';
      mesh.frustumCulled = false;
      mesh.visible = false;
      l.root.add(mesh);
      l.ildaMesh = mesh;
      l.ildaMat = mat;
    }
    this.syncIldaScanEnergyResources(this.renderSettings.ildaScanEnergy);
  }

  /** Toggle only optional ribbons; legacy shared line buffers/materials retain exact identity and pixels. */
  private syncIldaScanEnergyResources(enabled: boolean) {
    const baked = this.bakedIlda;
    if (!baked) return;
    for (const l of this.laserUnits) {
      const restoreLine = Boolean(l.ildaRibbon?.mesh.visible);
      if (l.ildaRibbon) l.ildaRibbon.mesh.removeFromParent();
      l.ildaRibbon = undefined;
      if (restoreLine && l.ildaMesh && l.ildaMesh.geometry.drawRange.count > 0) l.ildaMesh.visible = true;
    }
    baked.disposeScanEnergyProjectors();
    const budgetFor = this.runtime?.ilda?.ildaScanEnergyBudget;
    if (!enabled || !budgetFor) return;
    const ribbonBudget = budgetFor(this.renderTier, this.laserUnits.length);
    if (ribbonBudget.segmentsPerProjector <= 0) return;
    for (const l of this.laserUnits) {
      const ribbon = baked.createScanEnergyProjector(
        ribbonBudget.segmentsPerProjector,
        l.laserSpec?.colorType === 'single',
      );
      l.root.add(ribbon.mesh);
      l.ildaRibbon = ribbon;
      if (l.ildaLastFrame !== undefined && l.ildaLastMode) {
        const state = ribbon.updateFrame(l.ildaLastFrame, l.ildaLastMode);
        ribbon.mesh.scale.set(l.ildaLastScaleX ?? 1, l.ildaLastScaleY ?? 1, 1);
        ribbon.mesh.rotation.z = l.ildaLastRoll ?? 0;
        ribbon.setAppearance(l.ildaLastGain ?? 0, l.ildaLastHaze ?? 0, l.singleColor);
        if (l.ildaLastVisible && state.active) this.selectIldaPath(l, 'ribbon');
      }
    }
  }

  /** Select exactly one ILDA preview path so the optional ribbon always replaces the legacy line draw. */
  private selectIldaPath(laser: LaserUnitInstance, path: 'line' | 'ribbon' | 'none') {
    if (laser.ildaMesh) laser.ildaMesh.visible = false;
    if (laser.ildaRibbon) laser.ildaRibbon.mesh.visible = false;
    if (path === 'line' && laser.ildaMesh) laser.ildaMesh.visible = true;
    if (path === 'ribbon' && laser.ildaRibbon) laser.ildaRibbon.mesh.visible = true;
  }

  /** Force a full rig teardown + rebuild (used by `?probe` leak tests). */
  public forceRebuildCurrentRig() {
    if (!this.lastRebuildSource) return;
    this.currentRig = undefined;
    this.geometryKey = undefined;
    this.rebuildRig(this.lastRebuildSource, this.lastRebuildStage, this.lastRebuildCrowd);
  }

  private readonly onPreviewRig?: () => void;

  public previewRig() {
    if (!this.standby) return;
    this.standby = false;
    this.onPreviewRig?.();
  }

  public beginDemo(opening: ShowState, initialOpeningStep = 0) {
    this.previewRig();
    this.manualFadeStart = undefined;
    this.directedStep = initialOpeningStep;
    this.lastDemoRoomGain = 1;
    this.lastDemoScenicGain = 1;
    resetGroupPhaseState(this.beamPhaseState);
    resetGroupPhaseState(this.washPhaseState);
    this.motorPhaseOffset = 0;
    this.lastDemoPrimary = '';
    this.lastDemoAccent = '';
    this.showFillEnvelope?.reset();
    this.xrRoomTint?.reset();
    this.setShowState(opening);
    // The XR frame clears the layer once Three binds its target for that frame.
    if (!this.webXrLease) this.clearStage();
  }

  private clearStage(preserveTarget = false) {
    if (!preserveTarget) this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear();
  }

  public setShowState(state: ShowState) {
    if (state.autoDirector && !this.currentState.autoDirector) this.manualFadeStart = undefined;
    if (!state.autoDirector) {
      this.lastDemoPrimary = '';
      this.lastDemoAccent = '';
    }
    if (state.blackout && !this.currentState.blackout) this.clearPhysicalDmxBuffers();
    this.currentState = state;
    this.neonFrame?.setPalette(state.primaryColor, state.accentColor);
    if (this.post) {
      const look = resolveEffectiveLookOutput(this.renderSettings, this.renderTier, this.prefersReducedMotion);
      this.post.setBloomStrength(state.bloomStrength * look.bloomStrengthScale);
    }
    if (state.led.tourText !== this.lastTourText) {
      this.updateTourTextTexture(state.led.tourText);
    }
    if (state.led.customMediaUrl !== this.lastCustomUrl) {
      this.updateCustomLedMedia(state.led.customMediaUrl, state.led.customMediaType);
    }
    this.opticsDirector.applyAuthoredFromShowState(state.concertOptics);
    this.syncScreenPlayback();
  }

  public setOperatorBlackout(active: boolean) {
    if (active === this.operatorBlackout) return;
    this.operatorBlackout = active;
    if (active) {
      // Attaching an armed listener can publish these buffers before the next control tick.
      this.clearPhysicalDmxBuffers();
      this.dmxUniverse1.fill(0);
      this.dmxUniverse2.fill(0);
      this.clearExtendedSimDmx();
      if (this.artNetPreview && (this.artNetPreview.source === 'external' || this.blinderPreview.hasExternalOrHandoff())) {
        this.blinderPreview.blackout(this.previewFlashState);
        for (const blinder of this.blinders) blinder.lensMat.color.setRGB(0, 0, 0);
        this.blinderLight.intensity = 0;
        this.scenicKey.intensity = 0;
        for (const light of this.sideFills) light.intensity = 0;
      }
    }
  }

  public setArtNetPreview(preview: ArtNetPreviewLevels): void {
    this.artNetPreview = preview;
    this.reconcileBlinderPreview();
  }

  public setPsnPreview(preview: PsnPreviewController | null): void {
    if (this.psnPreview !== preview) this.restorePsnProp();
    this.psnPreview = preview;
    this.updatePsnProp(0);
  }

  private restorePsnProp(): void {
    const prop = this.activePsnProp;
    if (!prop) return;
    prop.root.position.copy(prop.position);
    prop.root.rotation.copy(prop.rotation);
    prop.root.updateMatrix();
    this.activePsnProp = null;
    if (this.luxOverlay && prop.root.userData.kind === 'scenic') this.luxOverlay.sceneDirty = true;
  }

  private updatePsnProp(dt: number): void {
    const preview = this.psnPreview;
    const id = preview?.propId;
    const prop = id ? this.stagePropMeshes.get(id) : undefined;
    if (this.activePsnProp !== prop) this.restorePsnProp();
    if (!preview || !id || !prop || !preview.samplePropPose(id, performance.now(), this.psnPose)) {
      this.restorePsnProp();
      return;
    }
    if (dt <= 0) return;
    this.activePsnProp = prop;
    this.psnWokeViewport = true;
    const { position, rotationDeg } = this.psnPose;
    const target = this.psnTargetPosition.set(position.x, position.y, position.z);
    const alpha = -Math.expm1(-dt / 0.035);
    const root = prop.root;
    root.position.lerp(target, root.position.distanceToSquared(target) < 2.5e-9 ? 1 : alpha);
    if (rotationDeg) {
      const toRadians = THREE.MathUtils.degToRad;
      this.psnTargetRotation.set(toRadians(rotationDeg.x), toRadians(rotationDeg.y), toRadians(rotationDeg.z));
      this.psnTargetQuaternion.setFromEuler(this.psnTargetRotation);
      const angle = root.quaternion.angleTo(this.psnTargetQuaternion);
      root.quaternion.slerp(this.psnTargetQuaternion, angle < 0.00008 ? 1 : alpha);
    } else if (!root.rotation.equals(prop.rotation)) {
      root.rotation.copy(prop.rotation);
    }
    // Authored stage groups use frozen local matrices. Update only this moving root.
    root.updateMatrix();
    if (this.luxOverlay && root.userData.kind === 'scenic') this.luxOverlay.sceneDirty = true;
  }

  public psnPropTransforms(propId: string | null) {
    const prop = propId ? this.stagePropMeshes.get(propId) : undefined;
    if (!prop) return { visualPosition: null, visualRotation: null, authoredPosition: null, authoredRotation: null };
    const { root } = prop;
    const authoredPosition = prop.position.clone();
    const authoredQuaternion = prop.quaternion.clone();
    if (root.parent) {
      root.parent.localToWorld(authoredPosition);
      authoredQuaternion.premultiply(root.parent.getWorldQuaternion(new THREE.Quaternion()));
    }
    const asDegrees = (q: THREE.Quaternion) => {
      const { x, y, z } = new THREE.Euler().setFromQuaternion(q);
      const toDegrees = THREE.MathUtils.radToDeg;
      return { x: toDegrees(x), y: toDegrees(y), z: toDegrees(z) };
    };
    const asPoint = ({ x, y, z }: THREE.Vector3) => ({ x, y, z });
    return {
      visualPosition: asPoint(root.getWorldPosition(new THREE.Vector3())),
      visualRotation: asDegrees(root.getWorldQuaternion(new THREE.Quaternion())),
      authoredPosition: asPoint(authoredPosition),
      authoredRotation: asDegrees(authoredQuaternion),
    };
  }

  public setGdtfPersonalities(bindings: ReadonlyMap<string, GdtfPersonalityBinding>,
    fixtureSpecs?: MvrInterchange['fixtureSpecs']): void {
    if (this.gdtfBindings === bindings && this.gdtfSpecs === fixtureSpecs) return;
    this.gdtfBindings = bindings;
    this.gdtfSpecs = fixtureSpecs;
    // A route can change between control ticks. Clear any previously verified bytes immediately.
    this.clearPhysicalDmxBuffers();
    this.reconcileGdtfPreview();
    this.reconcileBlinderPreview();
  }

  private trackGdtfTarget(patch: FixturePatchUnit, group: PhysicalGroup, target: GdtfTarget['target'], optical: boolean): void {
    const key = fixtureInterchangeKey(patch.scope, patch.groupId, patch.ordinal);
    this.gdtfTargets.push({ patch, key, group, target, optical });
  }

  private reconcileGdtfPreview(): void {
    const previous = new Map(this.gdtfUnits.map(unit => [unit.patch.unitId, unit]));
    const next: GdtfPreviewUnit[] = [];
    const input = this.artNetPreview;
    const now = performance.now();
    for (const { patch, key, group, target, optical } of this.gdtfTargets) {
      const spec = this.gdtfSpecs && Object.hasOwn(this.gdtfSpecs, key) ? this.gdtfSpecs[key] : undefined;
      const binding = this.gdtfBindings.get(key) ?? (spec && {
        ...spec, status: 'missing' as const, supportedAttributes: [], omittedFeatures: [],
        reason: 'The profile is unavailable. Relink the GDTF file in Show files.',
      });
      target.physicalClass = classifyPhysicalGroup({ ...group, dmxUniverse: patch.universe, importedPersonality: !!binding });
      target.gdtf = undefined;
      if (!binding) continue;
      const old = previous.get(patch.unitId);
      const sameBinding = old && old.binding.spec === binding.spec && old.binding.mode === binding.mode &&
        old.binding.digest === binding.digest && old.binding.status === binding.status && old.binding.compiled === binding.compiled;
      const samePatch = old && old.patch.universe === patch.universe && old.patch.effectiveStart === patch.effectiveStart &&
        old.patch.width === patch.width;
      let reason: string | undefined;
      const compiled = binding.compiled;
      const playable = binding.status === 'supported' || binding.status === 'partial';
      if (compiled && playable) {
        if (!optical) reason = 'This fixture type has no GDTF optical preview.';
        else if (!patch.effectiveStart || compiled.footprint > patch.width) {
          reason = 'The resolved DMX patch cannot fit the selected GDTF mode.';
        }
      }
      const runtime: GdtfPreviewUnit = {
        binding, patch, label: patch.label ?? group.modelName, reason, ready: !!compiled && playable && !reason,
        readout: createGdtfReadout(),
        rendered: { intensity: 0, panRad: 0, tiltRad: 0, r: 0, g: 0, b: 0 },
        changedAt: sameBinding && samePatch ? old.changedAt : now,
        priorAuthority: sameBinding && samePatch ? old.priorAuthority : input?.authority ?? null,
        priorSequence: sameBinding && samePatch ? old.priorSequence : input?.latestSequence(patch.universe) ?? 0,
        declaresDimmer: compiled?.declaresDimmer ?? false,
        declaresColor: compiled?.declaresColor ?? false,
        levelGovernor: old?.levelGovernor ?? createScalarGovernorState(),
        rgbGovernor: old?.rgbGovernor ?? getOrCreatePreviewFixtureGov(this.previewFlashState, patch.unitId),
        active: false,
      };
      runtime.readout.status = reason ? 'fallback' : binding.status;
      target.gdtf = runtime;
      next.push(runtime);
    }
    this.gdtfUnits = next;
  }

  private evaluateGdtfPreview(input: ArtNetPreviewLevels | null, now: number): void {
    for (let i = 0; i < this.gdtfUnits.length; i++) {
      const unit = this.gdtfUnits[i];
      const wasExternal = unit.active;
      unit.active = input?.source === 'external';
      const compiled = unit.binding.compiled;
      if (compiled && unit.ready && (unit.active || wasExternal)) {
        const { patch } = unit;
        const base = patch.effectiveStart - 1;
        const frame = unit.active ? input!.fixtureFrame(patch.universe, base, compiled.footprint, now,
          unit.changedAt, unit.priorAuthority, unit.priorSequence) : null;
        evaluateCompiledGdtfChannels(compiled, frame, base, unit.readout);
      }
    }
  }

  private gdtfLight(unit: GdtfPreviewUnit, color: THREE.Color, master: number, blackout: boolean): number {
    const read = unit.readout;
    const dimmer = (read.activeMask & GdtfAttributeMask.Dimmer) ? read.dimmer
      : (!unit.declaresDimmer && (read.activeMask & GDTF_RGB_MASK)) ? 1 : 0;
    const dark = blackout || !dimmer || !master ||
      (unit.declaresColor && (!(read.activeMask & GDTF_RGB_MASK) || Math.max(read.r, read.g, read.b) === 0));
    if (unit.declaresColor) color.setRGB(read.r, read.g, read.b);
    else color.copy(this.whiteColor);
    const state = this.previewFlashState;
    const governed = stepFinalPreviewScalar(unit.levelGovernor, state.budgetClock, state.clockMs, dimmer * master, dark);
    if (governed.limited) this.previewFlashOut.activeLimiting = true;
    const intensity = stepPreviewFixtureUnit(state, unit.rgbGovernor, true, dark, governed.value, color, color);
    const rendered = unit.rendered;
    rendered.intensity = intensity;
    rendered.r = color.r;
    rendered.g = color.g;
    rendered.b = color.b;
    return intensity;
  }

  public gdtfPersonalityDiagnostics() {
    return {
      units: this.gdtfUnits.map(({ binding, patch, label, readout, rendered, reason, active }) => ({
        unitId: patch.unitId, groupKey: patch.groupKey, label, universe: patch.universe, start: patch.effectiveStart,
        spec: binding.spec, mode: binding.mode, digest: binding.digest,
        status: readout.status, supportedAttributes: binding.supportedAttributes, omittedFeatures: binding.omittedFeatures,
        reason: reason ?? readout.reason ?? binding.reason, physicalDmxEligible: false as const,
        active, readout: { ...readout }, rendered: active ? { ...rendered } : null,
      })),
    };
  }

  private reconcileBlinderPreview(): void {
    if (this.artNetPreview) this.blinderPreview.reconcile(this.blinders.map(unit => unit.gdtf
      ? { ...unit.binding, address: null, externalOwner: true } : unit.binding),
      this.artNetPreview, this.previewFlashState, performance.now());
  }

  private clearPhysicalDmxBuffers() {
    this.physicalDmxU1.fill(0);
    this.physicalDmxU2.fill(0);
    this.serialPhysicalDmxU1.fill(0);
    this.serialPhysicalDmxU2.fill(0);
  }

  public setBumpState(bump: BumpState) {
    if (Object.values(bump).some(Boolean)) this.previewRig();
    this.currentBump = bump;
  }

  /** Focus points follow the stage plan, so they are re-derived whenever the design changes. */
  private getFocusMarks(): FocusMark[] {
    const rig = this.currentRig;
    if (!rig) return [];
    if (this.focusMarkCache?.rig !== rig) this.focusMarkCache = { rig, marks: focusMarks(rig) };
    return this.focusMarkCache.marks;
  }

  /** Test probe & UI telemetry: current audio-modulation envelopes, values and flash-limiter state. */
  public getAudioModulationSnapshot() {
    const f = this.audioModFrame;
    const entries = [];
    for (let i = 0; i < f.entryCount; i++) {
      const e = f.entries[i];
      entries.push({
        id: e.id,
        name: e.name,
        enabled: e.enabled,
        group: e.group,
        param: e.param,
        ...(e.projectorKey ? { projectorKey: e.projectorKey } : {}),
        raw: e.raw,
        envelope: e.envelope,
        modulatedValue: e.modulatedValue,
      });
    }
    return {
      active: f.active,
      flashLimited: f.flashLimited,
      entries,
    };
  }

  /** Test probe: effective parameters applied by the engine on the last frame (per group or all groups). */
  public getFixtureParams(group?: AudioTargetGroup) {
    const p = this.appliedParams;
    const copyAll = () => ({
      master: p.master,
      legacyBoost: p.legacyBoost,
      beam: { ...p.beam, strobe: { ...p.beam.strobe } },
      wash: { ...p.wash, strobe: { ...p.wash.strobe } },
      blinder: { ...p.blinder },
      strobe: { ...p.strobe, strobe: { ...p.strobe.strobe } },
      ledWall: { ...p.ledWall },
      laser: {
        ...p.laser,
        strobe: { ...p.laser.strobe },
        projectors: Object.fromEntries(
          Object.entries(p.laser.projectors).map(([k, v]) => [k, { ...v }]),
        ),
      },
      haze: { ...p.haze },
      atmo: { ...p.atmo },
    });
    if (!group) return copyAll();
    const all = copyAll();
    return { master: all.master, legacyBoost: all.legacyBoost, ...all[group] };
  }

  /** Set the session-inhibited laser projector keys whose physical DMX channels are forced to 0 (no cue/bump bypass). */
  public setInhibitedLasers(keys: readonly string[]) {
    this.inhibitedLaserKeys.clear();
    for (const k of keys) this.inhibitedLaserKeys.add(k);
  }

  /** Configure the 3D Measure & Safety Zones overlay. Lazy-allocates on enable and removes+disposes when all off. */
  public setMeasureOverlay(options: MeasureOverlayOptions, loads: RigLoadsReport) {
    this.measureOptions = options;
    const active = isStageMeasureActive(options);
    if (!active) {
      if (this.measureOverlay) {
        this.scene.remove(this.measureOverlay.group);
        this.measureOverlay.dispose();
        this.measureOverlay = null;
      }
      return;
    }
    const rt = this.measureRuntime;
    if (!rt) return;
    if (!this.measureOverlay) {
      this.measureOverlay = new rt.MeasureOverlay3D();
      this.scene.add(this.measureOverlay.group);
    }
    if (this.currentRig) {
      this.measureOverlay.updateCenterOfGravity(this.currentRig, options.showCenterOfGravity ? loads : null);
    }
    this.measureOverlay.updateSightlines(options.showSightlines ? this.sightlineData : null);
    // Force immediate refresh on next tick (or right now if already initialized).
    this.lastMeasureTickMs = -Infinity;
    this.refreshMeasureOverlayAndSnapshot(performance.now());
  }

  public setSightlineData(data: SightlineLineBuffers | null) {
    this.sightlineData = data;
    this.measureOverlay?.updateSightlines(this.measureOptions.showSightlines ? data : null);
  }

  public sightlineDiagnostics() {
    const enabled = this.measureOptions.showSightlines;
    return { enabled, ...(enabled && this.measureOverlay ? this.measureOverlay.sightlines() : { active: false, summary: null, rayCount: 0, rays: [] }) };
  }

  public centerOfGravity() {
    const enabled = this.measureOptions.showCenterOfGravity;
    const snapshot = enabled ? this.measureOverlay?.centerOfGravity() : undefined;
    return {
      enabled,
      ...(snapshot ?? { coverage: null, unknownReasons: [], markers: [] }),
    };
  }

  /** Register a throttled (<=10 Hz) MeasureSnapshot subscriber (HUD or live safety monitor). */
  public setMeasureListener(listener?: (snapshot: MeasureSnapshot) => void) {
    this.measureListener = listener;
    if (listener) {
      this.lastMeasureTickMs = -Infinity;
    }
  }

  private resolveLuxRuntime(): StageLuxRuntime | null {
    if (this.luxRuntime) return this.luxRuntime;
    const rt = this.measureRuntime;
    if (rt?.buildLuxOccluders && rt.buildLuxReceiverGrid && rt.emptyLuxOverlaySummary && rt.LuxOverlayView) {
      this.luxRuntime = {
        buildLuxOccluders: rt.buildLuxOccluders,
        buildLuxReceiverGrid: rt.buildLuxReceiverGrid,
        emptyLuxOverlaySummary: rt.emptyLuxOverlaySummary,
        LuxOverlayView: rt.LuxOverlayView,
      };
      return this.luxRuntime;
    }
    return null;
  }

  public setLuxOverlayEnabled(enabled: boolean, { phone = false }: { phone?: boolean } = {}) {
    const active = enabled && !this.disposed && !this.webXrLease && !this.xrShowLighting;
    if (active && this.luxOverlay?.phone === phone) return;
    this.luxOverlay?.view?.dispose();
    this.luxOverlay = active ? {
      phone, view: null, receiverKey: '', sceneDirty: true, occluders: [], lastTickMs: -Infinity,
    } : null;
    if (active && !this.resolveLuxRuntime() && !this.luxRuntimeLoading && this.measureRuntime?.loadLuxRuntime) {
      this.luxRuntimeLoading = true;
      void this.measureRuntime.loadLuxRuntime().then((loaded) => {
        this.luxRuntimeLoading = false;
        if (this.disposed) return;
        this.luxRuntime = loaded;
        if (this.luxOverlay) {
          this.luxOverlay.sceneDirty = true;
          this.luxOverlay.lastTickMs = -Infinity;
        }
      }).catch(() => { this.luxRuntimeLoading = false; });
    }
  }

  public setLuxOverlayListener(listener?: (summary: LuxOverlaySummary) => void) {
    this.luxListener = listener;
  }

  public getLuxOverlaySummary(): LuxOverlaySummary {
    const overlay = this.luxOverlay;
    if (overlay?.view) return overlay.view.summary(overlay.phone, this.luxSampleCount);
    const luxRt = this.resolveLuxRuntime();
    if (luxRt) {
      return luxRt.emptyLuxOverlaySummary(Boolean(overlay), overlay?.phone ?? false, this.luxSampleCount);
    }
    return {
      enabled: Boolean(overlay),
      phone: overlay?.phone ?? false,
      sampleCount: this.luxSampleCount,
      grid: null,
      scaleMaxLux: 0,
      textureCount: 0,
      geometryCount: 0,
      exportRole: null,
      maxLux: 0,
      meanLitLux: 0,
      peakCell: null,
      litCells: 0,
      outOfBeamCells: 0,
      unknownOnlyCells: 0,
      mixedUnknownCells: 0,
      characterizedFixtures: 0,
      unknownLumensFixtures: 0,
      occludedRays: 0,
      assumptions: 'Uniform cone · cos(α) ≥ 0.05 · throw ≥ 0.5 m · direct only · deck & scenic AABB occlusion',
    };
  }

  public sampleLuxAtWorldPoint(point: Vec3Tuple) {
    return this.luxOverlay?.view?.sampleAt(point) ?? null;
  }

  public pickLuxCell(clientX: number, clientY: number) {
    const view = this.luxOverlay?.view;
    if (!view) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height || clientX < rect.left || clientX > rect.right ||
      clientY < rect.top || clientY > rect.bottom) return null;
    const camera = this.viewportCamera;
    camera.updateMatrixWorld();
    this.linkedPointer.set(2 * (clientX - rect.left) / rect.width - 1, 1 - 2 * (clientY - rect.top) / rect.height);
    this.linkedRay.layers.mask = camera.layers.mask;
    this.linkedRay.setFromCamera(this.linkedPointer, camera);
    return view.pick(this.linkedRay, this.sectionPlane);
  }

  private invalidateLuxScene() {
    if (!this.luxOverlay) return;
    this.luxOverlay.sceneDirty = true;
    this.luxOverlay.lastTickMs = -Infinity;
  }

  private buildLuxSceneOccluders(rig: RigConfig): LuxOccluder[] {
    const luxRt = this.resolveLuxRuntime();
    if (!luxRt) return [];
    const occluders = luxRt.buildLuxOccluders(this.lastRebuildSource ?? rig, this.lastRebuildStage, { hidden: this.layerAccess.hidden });
    const box = new THREE.Box3();
    const addScenicBoxes = (root: THREE.Object3D) => root.traverseVisible(object => {
      if (!(object instanceof THREE.Mesh) || !(object.geometry instanceof THREE.BoxGeometry)) return;
      const geometry = object.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingBox) return;
      object.updateWorldMatrix(true, false);
      box.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld);
      occluders.push({ minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z });
    });
    for (const { root } of this.stagePropMeshes.values()) {
      if (root.userData.kind === 'scenic') addScenicBoxes(root);
    }
    for (const [root, key] of this.linkedLegacyRoots) {
      if (key.startsWith('prop:') && root.userData.kind === 'scenic') addScenicBoxes(root);
    }
    for (const piece of this.scenicPieces.values()) {
      if (piece.kind === 'riser' || piece.kind === 'marquee') addScenicBoxes(piece.root);
    }
    return occluders;
  }

  private refreshLuxOverlay(nowMs: number) {
    const overlay = this.luxOverlay;
    const rig = this.currentRig;
    const rt = this.resolveLuxRuntime();
    if (!overlay || !rig || !rt || nowMs - overlay.lastTickMs < (overlay.phone ? 200 : 125)) return;
    overlay.lastTickMs = nowMs;

    if (overlay.sceneDirty) {
      const platforms = getPlatforms(rig).filter(platform => !this.layerAccess.hidden.has('deck:' + platform.id));
      const receiverKey = JSON.stringify(platforms.map(({ id, x, z, width, depth, height }) => [id, x, z, width, depth, height]));
      if (!overlay.view || receiverKey !== overlay.receiverKey) {
        overlay.view?.dispose();
        overlay.view = new rt.LuxOverlayView(rt.buildLuxReceiverGrid({ ...rig, platforms }, { phone: overlay.phone }), this.scene);
        overlay.receiverKey = receiverKey;
      }
      overlay.occluders = this.buildLuxSceneOccluders(rig);
      overlay.sceneDirty = false;
    }

    const fixtures: LuxFixture[] = [];
    const samples = this.sampleMeasureHeads(false);
    for (const [index, head] of samples.entries()) {
      if (!this.movingFixtures[index].root.visible || !head.emittedVisible || head.appliedDimmer <= 0) continue;
      fixtures.push({
        lensOrigin: head.lensOrigin, direction: head.direction,
        beamAngleDeg: head.frustum?.beamAngleDeg ?? effectiveBeamAngleDeg(head.optics, head.zoomScale),
        dimmer: head.appliedDimmer, lumens: head.configuredLumens, visible: true, maxThrowM: head.frustum?.length,
      });
    }
    if (overlay.view?.update(fixtures, overlay.occluders)) {
      this.luxSampleCount++;
      this.luxListener?.(overlay.view.summary(overlay.phone, this.luxSampleCount));
    }
  }

  /** Enable continuous <=10 Hz measurement snapshots while live DMX is active, independent of overlay visibility. */
  public setLiveSafetyMonitor(enabled: boolean) {
    this.liveSafetyMonitorEnabled = enabled;
    if (enabled) {
      this.framePacing.forceFull(performance.now(), 'physical-output');
      this.lastMeasureTickMs = -Infinity;
    }
  }

  private getMeasureSurfaces(): SceneRaySurfaces | null {
    if (!this.currentRig || !this.measureRuntime) return null;
    if (!this.measureSurfacesCache) {
      this.measureSurfacesCache = this.measureRuntime.buildSceneRaySurfaces(this.currentRig, this.lastRebuildStage);
    }
    return this.measureSurfacesCache;
  }

  private isSpotlightUnit(unit: MovingFixtureInstance): boolean {
    return unit.type === 'beam' && unit.motion === 'pan-tilt' && (this.signalTower || unit.dmxUniverse === 3) && unit.dmxStart > 0;
  }

  private canPickOrganizationFixture(unit: MovingFixtureInstance) {
    return unit.root.visible && (!this.layerAccess.locked.size || !this.layerAccess.locked.has('fixture:' + unit.unitId));
  }

  public previewSpotlightFixtures() {
    return this.movingFixtures.filter(unit => this.isSpotlightUnit(unit) && this.canPickOrganizationFixture(unit)).map(({ unitId, label }) => ({ unitId, label }));
  }

  public previewSpotlightPickPoints(): SpotlightPickPoint[] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return [];
    const camera = this.viewportCamera;
    camera.updateMatrixWorld();
    const projected = this.measureProjScratch;
    const points: SpotlightPickPoint[] = [];
    for (const unit of this.movingFixtures) {
      if (!this.isSpotlightUnit(unit) || !this.canPickOrganizationFixture(unit)) continue;
      unit.head.updateWorldMatrix(true, false);
      projected.set(0, (unit.isFloor ? 1 : -1) * unit.lensOffsetY, 0)
        .applyMatrix4(unit.head.matrixWorld);
      if (this.sectionPlane && this.sectionPlane.distanceToPoint(projected) < 0) continue;
      projected.applyMatrix4(camera.matrixWorldInverse);
      if (projected.z >= 0) continue;
      projected.applyMatrix4(camera.projectionMatrix);
      if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) continue;
      points.push({ unitId: unit.unitId, x: rect.left + (projected.x + 1) * rect.width / 2,
        y: rect.top + (1 - projected.y) * rect.height / 2, depth: projected.z });
    }
    return points;
  }

  public pickPreviewSpotlight(clientX: number, clientY: number): string | null {
    return pickSpotlightPoint(this.previewSpotlightPickPoints(), clientX, clientY);
  }

  public projectPreviewSpotlightPoint(x: number, y: number, z: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const camera = this.viewportCamera;
    camera.updateMatrixWorld();
    const projected = this.measureProjScratch.set(x, y, z).project(camera);
    return { x: rect.left + (projected.x + 1) * rect.width / 2, y: rect.top + (1 - projected.y) * rect.height / 2 };
  }

  public selectPreviewSpotlight(unitId: string, current: () => boolean, revoked: () => void, returned: () => void) {
    if (!current() || this.contextLost || this.disposed || this.webXrPhysicalOutputInterlock || this.dmxFrameListener) return null;
    const unit = this.movingFixtures.find(candidate => candidate.unitId === unitId && this.isSpotlightUnit(candidate) && this.canPickOrganizationFixture(candidate));
    if (!unit) return null;
    if (this.currentPreviewSpotlight()?.unit === unit) return this.previewSpotlightState();
    this.clearPreviewSpotlight(false);
    this.spotlight = {
      unit, current, revoked, returned, pose: createSpotlightPose(unit.currentPan, unit.currentTilt),
    };
    return this.previewSpotlightState();
  }

  public clearPreviewSpotlight(notify = true) {
    const lease = this.spotlight;
    if (!lease) return;
    this.spotlight = null;
    lease.unit.yoke.rotation.y = lease.unit.currentPan;
    lease.unit.head.rotation.x = lease.unit.currentTilt;
    if (notify) lease.revoked();
  }

  private currentPreviewSpotlight() {
    const lease = this.spotlight;
    if (lease && (!lease.current() || !this.isSpotlightUnit(lease.unit) || this.contextLost || this.disposed ||
        this.webXrPhysicalOutputInterlock || this.dmxFrameListener)) {
      this.clearPreviewSpotlight();
      return null;
    }
    return lease;
  }

  public previewSpotlightState() {
    const lease = this.spotlight;
    if (!lease) return null;
    const { unit, pose } = lease;
    const aiming = pose.mode === 'aim';
    return { unitId: unit.unitId, mode: pose.mode, pan: aiming ? pose.centerPan : pose.pan,
      tilt: aiming ? pose.centerTilt : pose.tilt, sweeping: pose.sweeping, speed: pose.speed };
  }

  private resolvePreviewSpotlightPoint(lease: SpotlightLease): boolean {
    const { unit, pose } = lease;
    if (!pose.point) return false;
    unit.root.updateWorldMatrix(true, false);
    const point = unit.root.worldToLocal(this.focusLocal.set(pose.point.x, pose.point.y, pose.point.z));
    const sign = unit.isFloor ? 1 : -1;
    const rise = point.y - sign * unit.pivotY;
    const distance = Math.hypot(point.x, rise, point.z);
    if (distance < 1e-6 || sign * rise < distance * Math.cos(TILT_LIMIT) - 1e-6) return false;
    const { pan, tilt } = aimAngles(point, unit.isFloor, pose.pan, pose.tilt, unit.pivotY);
    pose.centerPan = reachablePan(pan, pose.pan);
    pose.centerTilt = tilt;
    return true;
  }

  public aimPreviewSpotlightAt(clientX: number, clientY: number) {
    const lease = this.currentPreviewSpotlight();
    if (!lease) return null;
    const surfaces = this.getMeasureSurfaces();
    if (!surfaces) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height || clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    const ray = this.spotlightRay ??= new THREE.Raycaster();
    const pointer = this.spotlightPointer ??= new THREE.Vector2();
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    const camera = this.viewportCamera;
    camera.updateMatrixWorld();
    ray.setFromCamera(pointer, camera);
    const { point } = this.measureRuntime!.castRayToScene(ray.ray.origin, ray.ray.direction, surfaces, camera.far, true);
    if (!point) return null;
    const previous = lease.pose.point;
    lease.pose.point = point;
    if (!this.resolvePreviewSpotlightPoint(lease)) {
      lease.pose.point = previous;
      return null;
    }
    lease.pose.mode = 'aim';
    return this.previewSpotlightState();
  }

  public adjustPreviewSpotlight(action: { axis: 'pan' | 'tilt'; radians: number } |
    { sweeping: boolean } | { speed: number } | 'cue') {
    const lease = this.currentPreviewSpotlight();
    if (!lease) return null;
    const { unit, pose } = lease;
    if (action === 'cue') {
      returnSpotlightToCue(pose, unit.currentPan, unit.currentTilt);
    } else if ('axis' in action) aimSpotlightAxis(pose, action.axis, action.radians);
    else if ('sweeping' in action) sweepSpotlight(pose, action.sweeping);
    else if (Number.isFinite(action.speed)) pose.speed = THREE.MathUtils.clamp(action.speed, 0, 1);
    return this.previewSpotlightState();
  }

  private sampleMeasureHeads(projectToScreen: boolean): EngineHeadSample[] {
    const out: EngineHeadSample[] = new Array(this.movingFixtures.length);
    const origin = this.measureOriginScratch;
    const dir = this.measureDirScratch;
    const mount = this.measureMountScratch;
    const proj = this.measureProjScratch;
    const camera = this.viewportCamera;
    for (let i = 0; i < this.movingFixtures.length; i++) {
      const fx = this.movingFixtures[i];
      const sign = fx.isFloor ? 1 : -1;
      fx.root.updateWorldMatrix(true, false);
      fx.head.updateWorldMatrix(true, false);
      fx.root.getWorldPosition(mount);
      // Lens origin matches BeamPools.add (local (0, sign * lensOffsetY, 0) in head/beam frame).
      origin.set(0, sign * fx.lensOffsetY, 0).applyMatrix4(fx.head.matrixWorld);
      dir.set(0, sign, 0).transformDirection(fx.head.matrixWorld).normalize();
      let screenX: number | null = null;
      let screenY: number | null = null;
      let inView = false;
      if (projectToScreen) {
        proj.copy(origin).project(camera);
        inView = proj.z >= -1 && proj.z <= 1 && Math.abs(proj.x) <= 1.05 && Math.abs(proj.y) <= 1.05;
        screenX = (proj.x + 1) * 0.5;
        screenY = (1 - proj.y) * 0.5;
      }
      out[i] = {
        unitId: fx.unitId,
        groupKey: fx.groupKey,
        fixtureNumber: fx.fixtureNumber,
        groupId: fx.groupId,
        podId: fx.podId,
        positionName: fx.positionName,
        label: fx.label,
        modelName: fx.modelName,
        type: fx.type,
        motion: fx.motion,
        isFloor: fx.isFloor,
        mountPosition: { x: mount.x, y: mount.y, z: mount.z },
        lensOrigin: { x: origin.x, y: origin.y, z: origin.z },
        direction: { x: dir.x, y: dir.y, z: dir.z },
        panRad: fx.yoke.rotation.y,
        tiltRad: fx.head.rotation.x,
        cuePanRad: fx.currentPan,
        cueTiltRad: fx.currentTilt,
        zoomScale: fx.lastZoomScale,
        optics: fx.optics,
        configuredLumens: fx.opticalSetup.configuredLumens,
        hasAuthoredLumens: fx.opticalSetup.hasAuthoredLumens,
        frustum: fx.frustum,
        appliedDimmer: fx.appliedDimmer,
        emittedVisible: fx.beamMesh.visible,
        screenX,
        screenY,
        inView,
      };
    }
    return out;
  }

  /** Compute a fresh immutable MeasureSnapshot on demand (used by `?probe` and 10 Hz HUD/monitor). */
  public getMeasureSnapshot(projectHitPoints = false): MeasureSnapshot | null {
    if (!this.currentRig || !this.measureRuntime) return null;
    const surfaces = this.getMeasureSurfaces();
    if (!surfaces) return null;
    const samples = this.sampleMeasureHeads(false);
    const snap = this.measureRuntime.buildMeasureSnapshot(samples, this.currentRig, surfaces, performance.now());
    if (!projectHitPoints) return snap;

    const proj = this.measureProjScratch;
    const camera = this.viewportCamera;
    const withScreen = snap.units.map((u) => {
      const target = u.hitPoint ?? u.lensOrigin;
      proj.set(target.x, target.y, target.z).project(camera);
      const inView = proj.z >= -1 && proj.z <= 1 && Math.abs(proj.x) <= 1.0 && Math.abs(proj.y) <= 1.0;
      return {
        ...u,
        screenX: inView ? (proj.x + 1) * 0.5 : null,
        screenY: inView ? (1 - proj.y) * 0.5 : null,
        inView,
      };
    });
    return { ...snap, units: withScreen };
  }

  private refreshMeasureOverlayAndSnapshot(nowMs: number) {
    const rt = this.measureRuntime;
    const overlayActive = isStageMeasureActive(this.measureOptions);
    if (!rt || (!overlayActive && !this.liveSafetyMonitorEnabled)) return;
    if (nowMs - this.lastMeasureTickMs < 100) return; // <= 10 Hz cap
    this.lastMeasureTickMs = nowMs;

    if (!this.currentRig) return;
    const snap = this.getMeasureSnapshot(this.measureOptions.enabled);
    if (!snap) return;

    if (this.measureOverlay && overlayActive) {
      const opts = this.measureOptions;
      this.measureOverlay.updateRays(snap.units, opts.enabled && opts.showRays, opts.selectedUnitId);
      this.measureOverlay.updateAudienceZone(snap.bounds, opts.showAudienceZone);
      if (opts.showLaserNohd) {
        const s = this.currentState.laser;
        const projKey = s.projectors ? JSON.stringify(s.projectors) : '';
        const nohdKey = `${this.measureRigRevision}:${this.ildaClipRevision}:${s.pattern}:${s.beamCount}:${s.speed.toFixed(3)}:${s.spreadX.toFixed(2)}:${s.spreadY.toFixed(2)}:${s.tilt.toFixed(2)}:${s.rotation.toFixed(2)}:${s.audienceScan}:${projKey}`;
        if (nohdKey !== this.lastNohdKey) {
          this.lastNohdKey = nohdKey;
          this.lastNohdZones = rt.evaluateLaserZones(this.currentRig, { ...s, enabled: true, intensity: 1 }, {
            stage: this.lastRebuildStage,
            ildaClip: this.activeIldaClip,
          }).zones;
        }
        this.measureOverlay.updateLaserNohd(this.lastNohdZones, true, nohdKey);
      } else {
        this.measureOverlay.updateLaserNohd([], false, '');
      }
      if (opts.showReachMap) {
        if (!this.measureReachCache) {
          this.measureReachCache = rt.computeReachMap(this.currentRig, this.lastRebuildStage);
        }
        this.measureOverlay.updateReachMap(
          this.measureReachCache,
          opts.selectedUnitId,
          true,
          String(this.measureRigRevision),
        );
      } else {
        this.measureOverlay.updateReachMap({ deckY: 0, areas: [], unionPolygon: [] }, null, false, '');
      }
    }

    if (this.measureListener) {
      this.measureListener(snap);
    }
  }

  motorizedPodHeightsForTest() {
    return Object.fromEntries(this.trussPods.filter(pod => pod.config.motorized)
      .map(pod => [pod.config.id, pod.group.position.y]));
  }

  /** Test probe: each moving head's beam axis in world space (origin at the tilt pivot). */
  public beamAxes() {
    const origin = new THREE.Vector3(),
      tip = new THREE.Vector3();
    return this.movingFixtures.map((fx) => {
      fx.head.updateWorldMatrix(true, false);
      fx.head.getWorldPosition(origin);
      tip.set(0, fx.isFloor ? 1 : -1, 0).applyMatrix4(fx.head.matrixWorld);
      const dir = tip.sub(origin).normalize();
      const buffer = this.simulatedDmxBuffer(fx.dmxUniverse);
      return { origin: origin.toArray(), dir: dir.toArray(), isFloor: fx.isFloor, group: fx.type,
        rgb: fx.beamMat.uniforms.uColor.value.getHexString(),
        optics: { lumens: fx.optics.lumens, farRadius: fx.optics.farRadius,
          emitted: fx.beamMat.uniforms.uIntensity.value, dimmer: fx.dmxStart ? buffer[fx.dmxStart + 1] : 0 } };
    });
  }

  public beamFrustaForTest() {
    return this.movingFixtures.flatMap((fx) => {
      if (!fx.frustum) return [];
      const { attributes, boundingSphere } = fx.beamMesh.geometry;
      return [{
        unitId: fx.unitId,
        frustum: { ...fx.frustum },
        localPositions: Array.from(attributes.position.array),
        localUvs: Array.from(attributes.uv.array),
        scale: fx.beamMesh.scale.toArray(),
        endRadiusDelta: Number(fx.beamMat.uniforms.uEndRadiusDelta.value),
        bounds: boundingSphere && { center: boundingSphere.center.toArray(), radius: boundingSphere.radius },
      }];
    });
  }

  public poolFrustaForTest() {
    return this.beamPools?.frustaForTest() ?? [];
  }

  public resolvedPatchForTest() {
    return this.resolvedDmxPatch ? resolvedPatchSnapshot(this.resolvedDmxPatch) : [];
  }

  public beamPrismsForTest() {
    return this.movingFixtures.map((fx) => ({
      unitId: fx.unitId,
      topology: Number(fx.beamMat.uniforms.uPrismTopology.value),
      mix: Number(fx.beamMat.uniforms.uPrism.value),
      phase: prismPhase(Number(fx.beamMat.uniforms.uTime.value), Number(fx.beamMat.uniforms.uSeed.value)),
    }));
  }

  public beamLevelsForTest() {
    return this.movingFixtures.map((fx) => ({
      unitId: fx.unitId,
      appliedDimmer: fx.appliedDimmer,
      squareLaw: fx.squareLawPreviewDimmer,
      preview: fx.lastPreviewIntensity,
      aerial: Number(fx.beamMat.uniforms.uIntensity.value),
      pool: fx.lastPoolIntensity,
      lens: fx.lensMat.color.toArray(),
      visible: fx.beamMesh.visible,
    }));
  }

  private updateHoistChains(pod: TrussPodRuntime) {
    if (!pod.hoists.length) return;
    // Compute anchor heights without walking the fixture and truss meshes before rendering.
    pod.group.updateWorldMatrix(true, false);
    for (const hoist of pod.hoists) {
      const worldY = this.hoistWorldPosScratch.copy(hoist.anchorLocal).applyMatrix4(pod.group.matrixWorld).y;
      hoist.chainMesh.scale.y = Math.max(0.5, this.roofY - worldY - 0.32);
      hoist.root.rotation.z = -pod.currentTiltZ;
      hoist.root.rotation.x = -pod.currentTiltX;
    }
  }

  public trussPositions() {
    return this.trussPods.map(({ config, group }) => ({
      id: config.id, y: group.position.y, pitch: group.rotation.x, roll: group.rotation.z,
      minY: config.motorMinY, range: config.motorized ? config.motorMaxY - config.motorMinY : 0,
    }));
  }

  public showcaseVisualsForTest() {
    const wall = this.ledWallMats[0]?.uniforms;
    return {
      cameraPosition: this.camera.position.toArray(),
      cameraPresetPosition: this.cameraTargetPos.toArray(),
      wallMode: wall?.uMode.value,
      wallBrightness: wall?.uBrightness.value,
      particles: this.particles.getStats(),
      props: [...this.scenicPieces.values()].filter(piece => piece.root.visible).length,
    };
  }

  public laserPreviewColorsForTest() {
    return this.runtime?.laserPreviewColors?.(this.laserUnits) ?? [];
  }

  public nudgeLightClock(deltaMs: number) {
    this.lightClockOffsetMs += deltaMs;
  }

  public getLightClockOffsetMs() {
    return this.lightClockOffsetMs;
  }

  public lightingBeatForTest() {
    return { elapsedSeconds: this.elapsed, pulse: this.lightingBeatPulse };
  }

  public crowdLightSourcesForTest() {
    const { hasLedWalls, strobeBarBright } = this.lastCrowdFrameInputs;
    return { hasLedWalls, strobeBarBright };
  }

  public releaseDirector(crossfade: boolean) {
    if (!crossfade) {
      this.manualFadeStart = undefined;
      this.directedStep = undefined;
      this.lastDemoRoomGain = 1;
      this.lastDemoScenicGain = 1;
      return;
    }
    const needsFade = this.directedStep !== undefined && (
      this.directedStep < 384 || this.lastDemoRoomGain < 0.999 || this.lastDemoScenicGain < 0.999
    );
    this.manualFadeStart = needsFade ? this.elapsed : undefined;
  }

  private readonly onManualOrbit?: () => void;
  private orbitOffset = new THREE.Vector3();
  private orbitAngles = new THREE.Spherical();

  private beginManualOrbit() {
    this.onManualOrbit?.();
    if (!this.linkedViewportActive) this.previewRig();
    this.fitCameraOnResize = false;
    this.cameraLerpActive = false;
    this.orbitAuto = false;
  }

  public isOrthoOrXrActive(): boolean {
    return Boolean(this.orthoView || this.webXrLease || this.xrShowLighting || !this.controls.enabled);
  }

  public setOrbitDragModifiers(shiftLift: boolean) {
    if (this.orthoView || this.webXrLease || this.xrShowLighting) return;
    // Three.js OrbitControls swaps ROTATE<->PAN whenever event.shiftKey is held, so keeping
    // MIDDLE=ROTATE and setting RIGHT=ROTATE while Shift is held routes both Shift+Middle and
    // Shift+Right into vertical/screen-space PAN, while normal Middle=ORBIT and Right=floor PAN.
    this.controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;
    this.controls.mouseButtons.RIGHT = shiftLift ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    this.controls.screenSpacePanning = shiftLift;
  }

  public flyCamera(forwardDelta: number, rightDelta: number, upDelta: number) {
    if (this.isOrthoOrXrActive()) return;
    if (!Number.isFinite(forwardDelta) || !Number.isFinite(rightDelta) || !Number.isFinite(upDelta)) return;
    this.beginManualOrbit();
    this.camera.getWorldDirection(this.cameraFwdScratch);
    this.cameraFwdScratch.y = 0;
    if (this.cameraFwdScratch.lengthSq() < 1e-6) this.cameraFwdScratch.set(0, 0, -1);
    else this.cameraFwdScratch.normalize();
    this.navRightScratch.set(-this.cameraFwdScratch.z, 0, this.cameraFwdScratch.x);
    this.navMoveScratch
      .copy(this.cameraFwdScratch)
      .multiplyScalar(forwardDelta)
      .addScaledVector(this.navRightScratch, rightDelta);
    // Clamp vertical motion only in the direction of travel so horizontal flight while zoomed
    // high above the ceiling never snaps or teleports downward.
    let clampedUp = 0;
    if (upDelta > 0) {
      const headroom = Math.min(72 - this.camera.position.y, 65 - this.controls.target.y);
      clampedUp = headroom > 0 ? Math.min(upDelta, headroom) : 0;
    } else if (upDelta < 0) {
      const floorRoom = Math.max(0.4 - this.camera.position.y, -this.controls.target.y);
      clampedUp = floorRoom < 0 ? Math.max(upDelta, floorRoom) : 0;
    }
    this.navMoveScratch.y = clampedUp;
    this.camera.position.add(this.navMoveScratch);
    this.controls.target.add(this.navMoveScratch);
    const targetDist = Math.hypot(this.controls.target.x, this.controls.target.z);
    if (targetDist > 110) {
      const pull = 110 / targetDist;
      const dx = this.controls.target.x * (pull - 1);
      const dz = this.controls.target.z * (pull - 1);
      this.controls.target.x += dx;
      this.controls.target.z += dz;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
    }
    this.cameraTargetPos.copy(this.camera.position);
    this.cameraTargetLook.copy(this.controls.target);
    this.detailedHumans?.invalidate();
    this.controls.update();
  }

  public getCameraPose(preset = false): { position: [number, number, number]; target: [number, number, number] } {
    return {
      position: (preset ? this.cameraTargetPos : this.camera.position).toArray(),
      target: (preset ? this.cameraTargetLook : this.controls.target).toArray(),
    };
  }

  public orbitBy(horizontal: number, vertical: number) {
    if (this.orthoView) return;
    this.beginManualOrbit();
    this.orbitOffset.subVectors(this.camera.position, this.controls.target);
    this.orbitAngles.setFromVector3(this.orbitOffset);
    this.orbitAngles.theta += horizontal;
    this.orbitAngles.phi = THREE.MathUtils.clamp(this.orbitAngles.phi + vertical, 0.05, this.controls.maxPolarAngle);
    this.camera.position.copy(this.controls.target).add(this.orbitOffset.setFromSpherical(this.orbitAngles));
    this.detailedHumans?.invalidate();
    this.controls.update();
  }

  /**
   * Frame the perspective camera on a world pose without changing standby or resize-refit state.
   */
  public frameCameraOn(pos: [number, number, number], target: [number, number, number], probe = false) {
    if (!probe && (this.orthoView || this.webXrLease || this.xrShowLighting)) return;
    this.cameraLerpActive = false;
    this.orbitAuto = false;
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.detailedHumans?.invalidate();
    this.controls.target.set(target[0], target[1], target[2]);
    this.cameraTargetPos.copy(this.camera.position);
    this.cameraTargetLook.copy(this.controls.target);
    this.controls.update();
    this.camera.updateMatrixWorld(true);
    if (this.particles.isLitPuffsEnabled()) {
      this.refreshCommittedFixtureWorldTransforms();
      this.particles.syncLitFromCommittedState(this.buildParticleLightingUpdate());
    }
  }

  /**
   * Test-only hook (`?probe`): set exact deterministic camera position and target without lerp lag.
   */
  public setProbeCameraPose(pos: [number, number, number], target: [number, number, number]) {
    this.previewRig();
    this.fitCameraOnResize = false;
    this.frameCameraOn(pos, target, true);
  }

  public setCameraPreset(preset: CameraPreset) {
    // Demo and document updates must leave the resting Perspective camera untouched during an ortho edit.
    if (this.orthoView && !this.webXrLease) return;
    this.detailedHumans?.invalidate();
    if (!this.webXrLease && this.controls?.enableDamping) {
      // Clear pending orbit and pan deltas without moving the start of the preset transition.
      const position = this.camera.position.clone();
      const target = this.controls.target.clone();
      this.controls.enableDamping = false;
      this.controls.update();
      this.controls.enableDamping = true;
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.camera.lookAt(target);
    }
    this.activeView = preset;
    this.fitCameraOnResize = preset === 'foh' || preset === 'overhead';
    this.orbitAuto = preset === 'orbit';
    this.cameraLerpActive = preset !== 'orbit';
    let fov = CAMERA_FOV;
    switch (preset) {
      case 'foh':
        {
          const rig = this.currentRig;
          const room = this.room;
          // Keep the eye inside the room: in front of the rear wall and under the ceiling.
          const rearLimit = room ? room.rearZ - 1.5 : rig?.venue === 'warehouse' ? 32 : rig?.venue === 'arena' ? 45 : 60;
          const eyeCeiling = room ? room.ceilingY : this.roofY;
          if (rig?.venue === 'theatre' && !this.xrShowLighting && this.opticsDirector.getActiveDetroitActId() === 'detroit-act-1') {
            const frame = fitTheatreConcertFoh(rig.stageWidth, rig.stageDepth / 2, rig.stageHeight,
              this.camera.aspect, rearLimit, CAMERA_FOV);
            this.cameraTargetPos.copy(frame.position);
            this.cameraTargetLook.copy(frame.target);
            this.controls.maxDistance = 95;
            this.camera.far = 220;
            fov = frame.fov;
            this.camera.updateProjectionMatrix();
            break;
          }
          const easyFestival = Boolean(rig && rig.venue === 'festival' && isEasyStageRig(rig) && !this.xrShowLighting && !this.webXrLease);
          if (!easyFestival && rig && (this.screenLayout?.some(w => w.id !== 'main-led' || isCustomMainWall(w)) || rig.platforms !== undefined || rig.trussPods.some(pod => pod.shape === 'path'))) {
            // The first rig child is the venue shell. Remaining children are stage equipment.
            const subjects = [...this.rigGroup.children.slice(1), ...Array.from(this.scenicPieces.values(), p => p.root)];
            const frame = fitAuthoredFoh(subjects, this.ledWallMats, this.camera.aspect, eyeCeiling, rearLimit, CAMERA_FOV);
            this.cameraTargetPos.copy(frame.position);
            this.cameraTargetLook.copy(frame.target);
            this.controls.maxDistance = Math.max(95, frame.distance * 1.2);
            this.camera.far = frame.far;
            this.camera.fov = frame.fov;
            this.camera.updateProjectionMatrix();
            return;
          }
          this.controls.maxDistance = 95;
          if (this.camera.far !== 220) {
            this.camera.far = 220;
            this.camera.updateProjectionMatrix();
          }
          const wall = rig?.ledWall.enabled ? ledPlacement(rig) : null;
          const screenWidth = wall ? wall.width + (wall.wing.width > 0 ? 2 * (wall.wing.width + wall.wingGap) : 0) : 0;
          const width = Math.max((this.currentRig?.stageWidth ?? 22) + 8, screenWidth + 1);
          const halfAngle = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
          const stageFront = (this.currentRig?.stageDepth ?? 11) / 2;
          const fitZ = 1 + width / (2 * halfAngle * this.camera.aspect);
          // Arenas frame from at least 25 m; a small room frames the stage from a mix-position distance.
          const desiredZ = room
            ? Math.max(stageFront + 8, fitZ, stageFront + 0.6 * (room.rearZ - stageFront))
            : easyFestival
              ? Math.max(stageFront + 23, fitZ)
              : Math.max(25, fitZ);
          // Keep FOH under the roof (rear edge at z=35 in the warehouse, 51 in the arena).
          const z = Math.min(desiredZ, rearLimit);
          fov = THREE.MathUtils.radToDeg(2 * Math.atan(halfAngle * (desiredZ - stageFront) / (z - stageFront)));
          if (room) {
            // Mid-house (theatre) or just ahead of the mix position (club), at audience eye height.
            // Aim a little down so the nearest heads sit along the bottom of the frame.
            this.cameraTargetPos.set(1.2, Math.min(6.6, room.ceilingY * 0.45 + 1), z);
            this.cameraTargetLook.set(0, (rig?.stageHeight ?? 1) + room.ceilingY * 0.15, -0.6);
          } else {
            this.cameraTargetPos.set(3.8, 6.6, z);
            this.cameraTargetLook.set(0, 5.8, -0.6);
          }
        }
        break;
      case 'front_row':
        this.cameraTargetPos.set(0, 2.5, 11.4);
        this.cameraTargetLook.set(0, this.room ? Math.min(6.2, this.room.ceilingY * 0.55) : 6.2, -2.5);
        break;
      case 'wide_arena':
        if (this.room) {
          this.cameraTargetPos.set(this.room.halfWidth * 0.75, this.room.ceilingY * 0.82, this.room.rearZ - 1.2);
          this.cameraTargetLook.set(0, this.room.ceilingY * 0.35, 0);
        } else if (this.currentRig?.venue === 'warehouse') {
          this.cameraTargetPos.set(13, 7.5, 26);
          this.cameraTargetLook.set(0, 4.5, 0);
        } else {
          this.cameraTargetPos.set(22, 12.8, 30.5);
          this.cameraTargetLook.set(0, 5.2, 0);
        }
        break;
      case 'stage_side':
        if (this.signalTower && !this.room) {
          // Frame the deck from the audience wing, outside the downstage fixture and speaker line.
          const rig = this.currentRig;
          const x = rig?.venue === 'warehouse'
            ? Math.max(-17, -stageBayWidth(rig.venue, rig.stageWidth) / 2 + 1.2)
            : -17;
          this.cameraTargetPos.set(x, 7.5, 18);
          this.cameraTargetLook.set(0, 6, 0);
        } else if (this.room) {
          const x = -Math.min(14.5, this.room.halfWidth - 0.8);
          const rig = this.currentRig;
          const front = rig ? rig.stageDepth / 2 : 5.5;
          // Stand just upstage of the flown stack, looking across the deck.
          const sideZ = rig?.audioRig.lineArrays ? Math.min(5.5, front - 2.4) : 5.5;
          this.cameraTargetPos.set(x, Math.min(4.6, this.room.ceilingY - 0.8), sideZ);
          this.cameraTargetLook.set(2.5, Math.min(5.5, this.room.ceilingY * 0.55), Math.min(3.5, sideZ));
        } else if (this.currentRig?.venue === 'warehouse') {
          this.cameraTargetPos.set(-10, 4.6, 11);
          this.cameraTargetLook.set(2, 4, 0);
        } else {
          this.cameraTargetPos.set(-14.5, 4.6, 5.5);
          this.cameraTargetLook.set(2.5, 5.5, 3.5);
        }
        break;
      case 'pa_closeup': {
        const rig = this.currentRig;
        if (!rig) break;
        const x = -rig.stageWidth / 2 - 1.35;
        const z = rig.stageDepth / 2 - 0.4;
        const hang = this.geometryLayout?.hangs?.[0];
        if (hang) {
          const height = SPEAKER_PROFILES[rig.audioRig.speakerProfile ?? 'touring'].array.height;
          const lookY = hang.y - hang.count * height / 2;
          const sideInward = hang.x === 0 ? -1 : -Math.sign(hang.x);
          const rawX = hang.x + sideInward * 2.4;
          const camX = this.room ? THREE.MathUtils.clamp(rawX, -this.room.halfWidth + 0.8, this.room.halfWidth - 0.8) : rawX;
          const camZ = this.room ? Math.min(this.room.rearZ - 1.0, hang.z + 5.0) : hang.z + 5.0;
          this.cameraTargetLook.set(hang.x, lookY, hang.z);
          this.cameraTargetPos.set(camX, lookY + 0.45, camZ);
        } else if (rig.audioRig.lineArrays) {
          const y = Math.min(this.roofY - 1.65, 11.65) - (rig.audioRig.boxesPerSide ?? 9) * 0.185;
          this.cameraTargetPos.set(x - 2.4, y - 0.6, z + 6.1);
          this.cameraTargetLook.set(x + 0.55, y, z);
        } else {
          const [monitor] = monitorPositions(rig);
          const speakerX = monitor?.x ?? 0;
          const speakerZ = monitor?.z ?? rig.stageDepth / 2 + 0.6;
          const speakerY = monitor ? monitor.y + 0.25 : (rig.audioRig.subWall ? 0.5 : 0);
          this.cameraTargetPos.set(speakerX - 2.4, speakerY + 1.3, speakerZ + 4.7);
          this.cameraTargetLook.set(speakerX, speakerY, speakerZ);
        }
        break;
      }
      case 'overhead': {
        const rig = this.currentRig;
        if (!rig || !this.overheadDeck) break;
        const venue = rig.venue;
        // Festival bracing spans hang lower than the arena and warehouse cross beams.
        const ceilingY = this.room ? this.room.ceilingY - (venue === 'club' ? 0.08 : 0)
          : this.roofY - (venue === 'festival' ? 0.48 : 0.21);
        const trussBounds = new THREE.Box3();
        let trussTop = -Infinity;
        for (const { group, config } of this.trussPods) {
          const structure = group.getObjectByName('Truss structure');
          if (!structure) continue;
          group.updateWorldMatrix(true, false);
          const currentTop = trussBounds.setFromObject(structure).max.y;
          const travel = config.motorized ? Math.max(0, config.motorMaxY - group.position.y) : 0;
          trussTop = Math.max(trussTop, currentTop + travel);
        }
        const screenBounds = new THREE.Box3();
        if (this.overheadScreen) {
          this.overheadScreen.updateWorldMatrix(true, false);
          screenBounds.setFromObject(this.overheadScreen);
        }
        const frame = fitAuthoredOverhead(this.overheadDeck, screenBounds, this.camera.aspect, ceilingY, trussTop, fov, rig);
        this.cameraTargetPos.copy(frame.position);
        this.cameraTargetLook.copy(frame.target);
        fov = frame.fov;
        break;
      }
      case 'orbit':
        this.cameraTargetLook.set(0, this.room ? Math.min(5.6, this.room.ceilingY * 0.45) : 5.6, 0);
        break;
    }
    if (this.camera.fov !== fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private fitCameraOnResize = true;

  private updateTourTextTexture(text: string) {
    this.lastTourText = text;
    const ctx = this.textCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, this.textCanvas.width, this.textCanvas.height);

    const [title, ...subtitles] = (text || 'STAGEFORGE 3D').toUpperCase().split('//').map(s => s.trim());
    const subtitle = subtitles.join(' // ');
    this.hasTourSubtitle = Boolean(subtitle);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Main and wing content occupy separate halves of the same texture.
    ctx.font = '900 120px "Space Grotesk", Arial, sans-serif';
    ctx.fillText(title, 512, subtitle ? 717 : 768, 900);
    if (subtitle) {
      ctx.font = '700 46px "JetBrains Mono", monospace';
      ctx.fillText(subtitle, 512, 830, 880);
      ctx.font = '900 146px "Space Grotesk", Arial, sans-serif';
      ctx.fillText(subtitle, 512, 256, 900);
    }
    this.textTex.needsUpdate = true;
  }

  /** Replace the wall picture only after the candidate starts playing. The caller owns the tracks. */
  public async playLiveScreen(
    stream: MediaStream, track: MediaStreamTrack, signal: AbortSignal,
    { onCommit, onFailure }: { onCommit: () => void; onFailure: () => void },
  ) {
    signal.throwIfAborted();
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    try {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timeout);
          signal.removeEventListener('abort', fail);
          video.removeEventListener('error', fail);
          track.removeEventListener('ended', fail);
        };
        const fail = () => {
          cleanup();
          reject(new DOMException('Live video could not play', 'OperationError'));
        };
        const timeout = setTimeout(fail, 10_000);
        signal.addEventListener('abort', fail, { once: true });
        video.addEventListener('error', fail, { once: true });
        track.addEventListener('ended', fail, { once: true });
        try {
          video.srcObject = stream;
          void video.play().then(() => { cleanup(); resolve(); }, fail);
        } catch {
          fail();
        }
      });
      signal.throwIfAborted();
      if (video.error || track.readyState !== 'live') throw new DOMException('Live video could not play', 'OperationError');
    } catch (error) {
      video.pause();
      video.srcObject = null;
      throw error;
    }
    const texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    // Playback may have presented its first frame before VideoTexture registered its callback.
    texture.needsUpdate = true;
    video.addEventListener('error', () => {
      if (this.liveScreenTexture === texture) onFailure();
    }, { once: true });
    this.replaceLiveScreen(texture);
    // Publish stream ownership before yielding so Stop and ended events can clear the texture.
    onCommit();
  }

  public clearLiveScreen() {
    this.replaceLiveScreen(null);
  }

  private replaceLiveScreen(texture: THREE.VideoTexture | null) {
    const previous = this.liveScreenTexture;
    if (!previous && !texture) return;
    this.liveScreenTexture = texture;
    if (texture) this.liveWallWokeViewport = true;
    if (previous) {
      const video = previous.image as HTMLVideoElement;
      video.pause();
      video.srcObject = null;
      previous.dispose();
    }
    this.bindScreenTexture();
    const primary = this.ledWallMats[0];
    if (primary) primary.uniforms.uMode.value = texture ? LED_MODE_INDEX.custom : LED_MODE_INDEX[this.currentState.led.visualMode];
    if (!this.disposed) this.syncScreenPlayback();
  }

  public liveScreenTransport(): { playing: boolean; offsetSeconds: number } {
    const video = this.liveScreenTexture?.image as HTMLVideoElement | undefined;
    // A committed feed can briefly wait for its next frame without being paused.
    return { playing: !!video && !video.paused, offsetSeconds: video?.currentTime ?? 0 };
  }

  public setMissingScreen(name: string | null) {
    if ((this.missingScreenTex?.name ?? null) === name) return;
    this.missingScreenTex?.dispose();
    this.missingScreenTex = name ? createMissingMediaSlate(name) : null;
    this.bindScreenTexture();
  }

  private bindScreenTexture(includeLive = true) {
    const videoDecode = resolveEffectiveLookOutput(this.renderSettings, this.renderTier, this.prefersReducedMotion).videoSrgbDecode;
    for (const material of this.ledWallMats) {
      const live = includeLive && material === this.ledWallMats[0] ? this.liveScreenTexture : null;
      const borrowed = material === this.ledWallMats[0] ? this.mainBorrowedTex : null;
      const texture = live ?? borrowed ?? this.customTex ?? this.missingScreenTex;
      const decodeVideo = videoDecode && (live || (borrowed && this.mainBorrowedIsVideo) || (!borrowed && this.customTex && this.customVideoEl));
      material.uniforms.uCustomTex.value = texture ?? this.textTex;
      material.uniforms.uHasCustom.value = texture ? 1 : 0;
      if (material.uniforms.uCustomTexDecode) {
        material.uniforms.uCustomTexDecode.value = decodeVideo ? 1.0 : 0.0;
      }
    }
  }

  public screenTransport(includeSuspended = false): { playing: boolean; offsetSeconds: number } {
    const video = this.customVideoEl;
    if (!video) return { playing: false, offsetSeconds: 0 };
    const loadingTime = this.screenRunning ? (performance.now() - this.screenSeekClock) / 1000 : 0;
    const offsetSeconds = this.pendingScreenOffset === undefined
      ? this.heldScreenOffset ?? video.currentTime
      : this.pendingScreenOffset + loadingTime;
    return { playing: this.screenRunning || (includeSuspended && !!this.liveScreenTexture && this.screenWantsPlay), offsetSeconds };
  }

  public restoreScreenTransport(playing: boolean, offsetSeconds?: number) {
    if (!this.customVideoEl) return;
    const now = performance.now();
    this.screenWantsPlay = playing;
    if (offsetSeconds !== undefined && Number.isFinite(offsetSeconds)) {
      this.pendingScreenOffset = Math.max(0, offsetSeconds);
      this.screenSeekClock = now;
    }
    this.syncScreenPlayback(now);
  }

  private setScreenRunning(playing: boolean) {
    if (this.screenRunning === playing) return;
    this.screenRunning = playing;
    this.onScreenPlayingChange?.(playing);
  }

  private syncScreenPlayback(now = performance.now()) {
    const video = this.customVideoEl;
    if (!video) return;
    if (this.offlineSession || this.offlineAudio) {
      if (!video.paused) video.pause();
      this.videoPlayRequest = undefined;
      return;
    }
    if (this.pendingScreenOffset !== undefined && this.screenRunning) {
      this.pendingScreenOffset += (now - this.screenSeekClock) / 1000;
    }
    this.screenSeekClock = now;
    const led = this.currentState.led;
    // A bare {id:'main-led'} entry follows the rig; only a custom frame builds a wall on its own.
    const hasAuthoredPrimary = isCustomMainWall(this.screenLayout?.find(wall => wall.id === 'main-led'));
    const hasPrimary = hasAuthoredPrimary || !!this.currentRig?.ledWall.enabled;
    this.setScreenRunning(!this.liveScreenTexture && hasPrimary && led.enabled && led.visualMode === 'custom' && this.screenWantsPlay);
    if (this.screenRunning) this.heldScreenOffset = undefined;
    if (video.readyState < 1) return;
    if (this.pendingScreenOffset !== undefined) {
      const offset = this.pendingScreenOffset;
      const target = Number.isFinite(video.duration) && video.duration > 0 ? offset % video.duration : offset;
      // A paused hold keeps its authored position even if the decoder rounds the seek.
      if (!this.screenRunning) this.heldScreenOffset = target;
      if (Math.abs(video.currentTime - target) > 0.015) {
        video.addEventListener('seeked', () => {
          if (this.customTex) this.customTex.needsUpdate = true;
        }, { once: true });
        video.currentTime = target;
      } else if (this.customTex) {
        this.customTex.needsUpdate = true;
      }
      this.pendingScreenOffset = undefined;
    }
    if (!this.screenRunning) {
      if (!video.paused) video.pause();
      this.videoPlayRequest = undefined;
    } else if (video.paused && !this.videoPlayRequest) {
      const play = video.play();
      this.videoPlayRequest = play;
      void play.catch(error => {
        if (this.customVideoEl !== video || this.videoPlayRequest !== play || error?.name === 'AbortError') return;
        this.screenWantsPlay = false;
        this.setScreenRunning(false);
        this.onMediaError?.('The LED video could not play. Try playing it again or choose another file.');
      }).finally(() => {
        if (this.videoPlayRequest === play) this.videoPlayRequest = undefined;
      });
    }
  }

  private updateCustomLedMedia(url: string | null, type: 'image' | 'video' | null) {
    const generation = ++this.mediaGeneration;
    this.lastCustomUrl = url;
    this.screenWantsPlay = true;
    this.setScreenRunning(false);
    this.pendingScreenOffset = undefined;
    this.heldScreenOffset = undefined;
    this.videoPlayRequest = undefined;
    if (this.customVideoEl) {
      this.customVideoEl.pause();
      this.customVideoEl.srcObject = null;
      this.customVideoEl.removeAttribute('src');
      this.customVideoEl.load();
      this.customVideoEl = null;
    }
    if (this.customTex) {
      this.customTex.dispose();
      this.customTex = null;
    }
    this.bindScreenTexture();

    if (!url || !type || url === LIVE_WALL_URL) return;
    const failed = () => {
      if (generation !== this.mediaGeneration) return;
      this.updateCustomLedMedia(null, null);
      this.lastCustomUrl = url;
      this.onMediaError?.(`The LED wall could not open that ${type}. Choose another file.`);
    };

    if (type === 'video') {
      const video = document.createElement('video');
      this.customVideoEl = video;
      video.preload = 'auto';
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      video.addEventListener('error', failed, { once: true });
      video.addEventListener('loadedmetadata', () => {
        if (generation === this.mediaGeneration) this.syncScreenPlayback();
      }, { once: true });
      video.src = url;
      const vTex = new THREE.VideoTexture(video);
      vTex.colorSpace = THREE.SRGBColorSpace;
      this.customTex = vTex;
      this.bindScreenTexture();
    } else {
      new THREE.TextureLoader().load(url, (tex) => {
        if (generation !== this.mediaGeneration) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        this.customTex = tex;
        this.bindScreenTexture();
      }, undefined, failed);
    }
  }

  private releaseGroup(group: THREE.Object3D) {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const shared = new Set<THREE.Material>(Object.values(this.mats ?? {}));
    const sharedCache = this.modelCache?.sharedResources;
    group.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.geometry) return;
      if (
        !this.laserShapeGeometries.has(mesh.geometry) &&
        !sharedCache?.has(mesh.geometry) &&
        !this.bakedIlda?.ownsGeometry(mesh.geometry)
      ) {
        geometries.add(mesh.geometry);
      }
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!shared.has(material) && !sharedCache?.has(material)) materials.add(material);
      }
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    group.clear();
  }

  private syncScenery(rig: RigConfig) {
    const props = rig.props ?? [];
    const desired = new Map(props.map(p => [p.id, p]));
    for (const [id, old] of this.scenicPieces) {
      if (desired.get(id)?.kind === old.kind && old.tier === this.renderTier) continue;
      old.root.removeFromParent();
      this.releaseGroup(old.root);
      this.scenicPieces.delete(id);
    }
    for (const [i, prop] of props.entries()) {
      let piece = this.scenicPieces.get(prop.id);
      if (!piece) {
        const built = buildScenicPiece(prop, this.mats.fixtureBody, this.renderTier);
        piece = {
          ...(this.xrShowLighting ? joinScenicParts(built) : built),
          kind: prop.kind,
          phase: i * 1.91,
          tier: this.renderTier,
        };
        this.scenicPieces.set(prop.id, piece);
        piece.root.name = PROP_CATALOG[prop.kind].label;
        piece.root.userData = { kind: prop.kind, id: prop.id, scenicProp: prop, scenicTier: this.renderTier };
        this.scene.add(piece.root);
      } else {
        piece.root.userData.scenicProp = prop;
      }
      piece.root.position.set(prop.x, stageSurfaceHeight(rig, prop.x, prop.z) + 0.003, prop.z);
      piece.root.rotation.y = THREE.MathUtils.degToRad(prop.rotation);
      piece.root.scale.setScalar(prop.scale);
      piece.fabric.color.set(prop.color);
      if (piece.lamps) {
        piece.lamps.color.set(prop.color);
        piece.lamps.emissive.set(prop.color);
      }
    }
  }

  public missingExportRolesForTest(): string[] {
    return this.runtime?.missingExportRoles?.(this.scene) ?? [];
  }

  public async exportCurrentStageGlb(withRoom = true): Promise<Blob> {
    if (!this.currentRig || this.disposed) throw new Error('There is no stage to export.');
    if (withRoom) {
      while (this.pendingVenueShellLoad) {
        const pending = this.pendingVenueShellLoad;
        await pending;
        if (this.pendingVenueShellLoad === pending) break;
      }
      if (this.lastRebuildStage?.venue && hasVenueContent(this.lastRebuildStage.venue) && !this.venueShellMod) {
        try {
          const mod = await import('./venueShellMesh');
          this.venueShellMod = mod;
          if (this.venueRoot && !this.venueRoot.children.some(c => c.userData.kind === 'authoredVenueShell')) {
            const shellGroup = mod.buildAuthoredVenueShellGroup(this.lastRebuildStage.venue, {
              xr: Boolean(this.xrShowLighting || this.webXrLease),
              rig: this.currentRig,
              mats: this.mats,
            });
            if (shellGroup) this.venueRoot.add(shellGroup);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Authored venue geometry failed to load.';
          throw new Error(`Authored venue geometry failed to load before GLB export: ${msg}`);
        }
      }
    }
    const { exportStageGlb } = await import('./stageGlb');
    if (!this.currentRig || this.disposed) throw new Error('There is no stage to export.');
    const allRoots = [...this.rigGroup.children, ...Array.from(this.scenicPieces.values(), piece => piece.root)];
    const roots = withRoom ? allRoots : allRoots.filter(r => r.userData?.kind !== 'venue');
    return exportStageGlb(
      this.currentRig,
      roots,
      this.mats,
      this.activePsnProp ?? undefined,
      this.spotlight?.unit,
      withRoom ? this.lastRebuildStage?.venue : undefined,
    );
  }

  private setStageScreens(walls?: StageScreen[]) {
    if (this.screenLayout === walls) return;
    this.screenLayout = walls;
    const ids = new Set(walls?.filter(w => w.id !== 'main-led').map(w => w.id));
    for (const [id, player] of this.secondaryPlayers) {
      if (!ids.has(id)) { player.dispose(); this.secondaryPlayers.delete(id); }
    }
    for (const id of ids) {
      if (!this.secondaryPlayers.has(id)) {
        const player = new WallPlayer(id, this.textTex, this.onMediaError);
        player.setVideoSrgbDecode(
          resolveEffectiveLookOutput(this.renderSettings, this.renderTier, this.prefersReducedMotion).videoSrgbDecode,
        );
        this.secondaryPlayers.set(id, player);
      }
    }
  }

  public syncSecondaryScreens(states: Readonly<Record<string, SecondaryScreenState>>) {
    for (const [id, player] of this.secondaryPlayers) player.apply(Object.hasOwn(states, id) ? states[id] : undefined);
    const anchoredAtMs = performance.now();
    this.pendingAvMappingStates = { states: { ...states }, anchoredAtMs };
    if (!this.xrShowLighting) this.avHost?.syncSecondaryStates(states, anchoredAtMs);
  }

  public setAvMediaResolver(resolver?: (mediaName: string) => { kind: 'video' | 'image'; url: string } | null): void {
    this.avMediaResolver = resolver;
    if (!this.xrShowLighting && this.lastRebuildStage?.av?.videoMappings?.length) this.syncStageAv();
  }

  public setAvProjectorOverlayAllowed(allowed: boolean): void {
    this.avOverlayAllowed = allowed;
    if (this.xrShowLighting) return;
    if (this.avHost || (allowed && (this.lastRebuildStage?.av?.projectors?.length || this.avCameraFrustumsEnabled || this.avPipShotId))) {
      this.syncStageAv();
    }
  }

  public setAvCameraTools(shots: readonly ShowCameraShot[], frustumsEnabled: boolean, pipShotId: string | null): void {
    this.avCameraShots = shots;
    this.avCameraFrustumsEnabled = frustumsEnabled;
    this.avPipShotId = pipShotId;
    if (this.xrShowLighting) return;
    if (this.avHost) {
      const allow = !this.webXrLease && !this.offlineSession && this.avOverlayAllowed;
      this.avHost.syncCameraTools(this.avCameraShots, this.avCameraFrustumsEnabled, this.avPipShotId, allow);
      return;
    }
    if (frustumsEnabled || pipShotId) this.syncStageAv();
  }

  public setAvLiveStopCallback(cb?: () => void): void {
    this.avLiveStopCallback = cb;
  }

  public getAvHost(): AvRuntimeHost | null {
    return this.avHost;
  }

  public async ensureAvHost(): Promise<AvRuntimeHost | null> {
    if (this.disposed || this.xrShowLighting) return null;
    if (this.avHost) return this.avHost;
    return this.loadAvHost(null);
  }

  private async loadAvHost(gen: number | null): Promise<AvRuntimeHost | null> {
    const { AvRuntimeHost } = await import('./avRuntimeHost');
    if (this.disposed || this.xrShowLighting || (gen !== null && gen !== this.avSyncGen)) return null;
    if (!this.avHost) {
      this.avHost = new AvRuntimeHost(this.scene, {
        getLedMaterialForWall: (wallId) =>
          wallId === 'main-led' ? this.ledWallMats[0] : this.secondaryPlayers.get(wallId)?.getMaterial(),
        setWallBorrowedTexture: (wallId, texture, isVideo) => {
          if (wallId === 'main-led') {
            this.mainBorrowedTex = texture;
            this.mainBorrowedIsVideo = Boolean(texture && isVideo);
            this.bindScreenTexture();
          } else {
            this.secondaryPlayers.get(wallId)?.setBorrowedTexture(texture, isVideo);
          }
        },
        resolveMediaByName: (name) => this.avMediaResolver?.(name) ?? null,
        onError: (msg) => this.onMediaError?.(msg),
        onLiveCaptureActive: () => { this.liveWallWokeViewport = true; },
        onStopLiveCapture: () => { this.avLiveStopCallback?.(); },
      });
    }
    const allow = !this.webXrLease && !this.offlineSession && this.avOverlayAllowed;
    this.avHost.sync(this.currentRig, this.lastRebuildStage, allow);
    if (this.pendingAvMappingStates) {
      this.avHost.syncSecondaryStates(this.pendingAvMappingStates.states, this.pendingAvMappingStates.anchoredAtMs);
    }
    this.avHost.syncCameraTools(this.avCameraShots, this.avCameraFrustumsEnabled, this.avPipShotId, allow);
    return this.avHost;
  }

  private syncStageAv(): void {
    const gen = ++this.avSyncGen;
    if (this.xrShowLighting) {
      if (this.avHost) {
        this.avHost.dispose();
        this.avHost = null;
      }
      return;
    }
    const av = this.lastRebuildStage?.av;
    const allow = !this.webXrLease && !this.offlineSession && this.avOverlayAllowed;
    if (this.avHost) {
      this.avHost.sync(this.currentRig, this.lastRebuildStage, allow);
      this.avHost.syncCameraTools(this.avCameraShots, this.avCameraFrustumsEnabled, this.avPipShotId, allow);
      return;
    }
    if (!av?.videoMappings?.length && !av?.projectors?.length && !this.avCameraFrustumsEnabled && !this.avPipShotId) return;
    void this.loadAvHost(gen).catch(() => {});
  }

  public screenDiagnostics() {
    return Array.from(this.secondaryPlayers.values(), player => player.diagnostics());
  }

  public linkedMediaTextureCount() {
    let count = Number(this.customTex !== null && this.lastCustomUrl?.startsWith('blob:') === true);
    for (const player of this.secondaryPlayers.values()) if (player.hasLinkedTexture()) count++;
    return count;
  }

  public hangDiagnostics() {
    return this.runtime?.hangDiagnostics?.(this.rigGroup) ?? [];
  }

  /** Read-only browser acceptance evidence; authored IDs remain in the pure resolver, not Three userData. */
  public setCrowdPoseFrozenForTest(frozen: boolean): void {
    this.crowdPoseFrozenForTest = frozen;
    this.syncCrowdDanceStrength();
  }

  private syncCrowdDanceStrength() {
    const frame = this.crowdDanceTransport.frame;
    frame.strength = this.crowdPoseFrozenForTest || this.prefersReducedMotion || this.renderSettings.reducedEffects ? 0 : 1;
    this.crowdDance.update(frame);
  }

  public setCrowdDanceChoreography(mode?: CrowdDanceMode, waveRate?: CrowdWaveRate) {
    const nextMode = mode ?? this.renderSettings.crowdDanceMode;
    const nextRate = waveRate ?? this.renderSettings.crowdWaveRate;
    this.renderSettings = {
      ...this.renderSettings,
      crowdDanceMode: nextMode,
      crowdWaveRate: nextRate,
    };
    const p = this.crowdDanceTransport.frame.pattern;
    if (p) {
      p.mode = nextMode;
      p.waveRate = nextRate;
    }
    this.syncCrowdDanceStrength();
  }

  public getCrowdDanceMode(): CrowdDanceMode {
    return this.renderSettings.crowdDanceMode;
  }

  public crowdDanceForTest() {
    const frame = this.crowdDanceTransport.frame;
    const stageFront = (this.currentRig?.stageDepth ?? 0) / 2;
    return {
      ...frame,
      pattern: frame.pattern ? { ...frame.pattern } : undefined,
      settling: this.crowdDanceTransport.settling,
      matrixVersions: [
        ...this.crowdBatches.map(batch => batch.mesh.instanceMatrix.version),
        ...(this.detailedHumans?.batches ?? []).map(batch => batch.mesh.instanceMatrix.version),
      ],
      people: this.crowdBaseTransforms.slice(0, 50).map(person => {
        const seated = person.pose === 'seated' || Boolean(person.supportedHumanSeat);
        const dancer = crowdDancer(person.placementId!, person.z, stageFront, seated, person.x);
        return {
          id: person.placementId,
          seated,
          x: person.x,
          z: person.z,
          style: DANCE_STYLES[dancer.style],
          band: CROWD_BANDS[dancer.band],
          rhythm: CROWD_RHYTHMS[dancer.rhythm],
          swaySign: dancer.swaySign,
          ...evaluateCrowdDance(dancer, frame),
        };
      }),
    };
  }

  public crowdDiagnostics() {
    const rig = this.currentRig;
    return {
      rig: rig ? {
        venue: rig.venue,
        stageWidth: rig.stageWidth,
        stageDepth: rig.stageDepth,
        crowdDensity: rig.audioRig.crowdDensity,
      } : null,
      authored: Boolean(this.currentCrowd),
      count: this.crowdBatches.reduce((total, batch) => total + batch.mesh.count, 0),
      transforms: this.crowdBaseTransforms.map((item) => ({ ...item })),
      batches: this.crowdBatches.map(batch => ({
        modelId: batch.modelId,
        modelIds: [...batch.modelIds],
        packed: batch.packed,
        batchIndex: batch.batchIndex,
        count: batch.mesh.count,
        phoneCount: batch.phonesMesh?.count ?? 0,
        placementIds: [...batch.placementIds],
      })),
      placementBindings: this.crowdPlacementBindings.map(binding => ({ ...binding })),
      resourceAdmission: this.crowdResourceAdmission ? structuredClone(this.crowdResourceAdmission) : null,
      seated: this.crowdSeated,
      detailedHumans: this.detailedHumanDiagnostics(),
      phoneMatricesShared: this.crowdBatches.every(batch =>
        !batch.phonesMesh || batch.phonesMesh.instanceMatrix === batch.mesh.instanceMatrix),
      phones: this.crowdLighting?.getStats().phoneCount ?? 0,
    };
  }

  private detailedHumanDiagnostics() {
    if (!this.detailedHumans) {
      return {
        requested: this.renderSettings.detailedHumans,
        suppression: null,
        manifest: 'idle' as const,
        warning: null,
        versions: {},
        promoted: 0,
        fallback: {},
        batches: {},
        promotions: [],
        triangles: 0,
        draws: 0,
        textureBytes: 0,
        lighting: this.detailedCrowdLighting.getStats(),
      };
    }
    return {
      ...this.detailedHumans.diagnostics(this.crowdBaseTransforms.length, this.camera.position),
      lighting: this.detailedCrowdLighting.getStats(),
    };
  }

  /** Exposed only by the explicit browser probe. */
  public detailedHumanMatricesForTest() {
    const matrix = new THREE.Matrix4();
    return {
      detailed: this.detailedHumans?.matricesForTest() ?? [],
      hiddenProcedural: this.crowdBatches.flatMap(batch => batch.transforms.flatMap((person, index) => {
        batch.mesh.getMatrixAt(index, matrix);
        return matrix.elements[0] === 0 && matrix.elements[5] === 0 && matrix.elements[10] === 0
          ? [person.placementId] : [];
      })),
    };
  }

  public allowDetailedHumansOnSoftwareForTest(allow: boolean) {
    this.detailedRendererOverride = allow;
    this.syncDetailedHumanPolicy();
  }

  private syncDetailedHumanPolicy() {
    if (!this.detailedHumans || !this.runtime?.humanSuppression) return;
    this.detailedHumans.setPolicy(this.renderSettings.detailedHumans,
      this.runtime.humanSuppression(this.renderTier, this.detailedRenderer, Boolean(this.webXrLease), this.detailedRendererOverride));
  }

  private bindCrowdDance(stageFront: number) {
    for (const { mesh, phonesMesh, transforms } of this.crowdBatches) {
      const attribute = crowdDanceAttribute(transforms.length);
      transforms.forEach((person, index) => {
        writeCrowdDancer(
          attribute,
          index,
          crowdDancer(person.placementId!, person.z, stageFront, person.pose === 'seated' || Boolean(person.supportedHumanSeat), person.x),
        );
      });
      mesh.geometry.setAttribute('crowdDancer', attribute);
      this.crowdDance.bind(mesh.material as THREE.Material);
      expandCrowdDanceBounds(mesh);
      if (phonesMesh) {
        phonesMesh.geometry.setAttribute('crowdDancer', attribute);
        this.crowdDance.bind(phonesMesh.material as THREE.Material);
        expandCrowdDanceBounds(phonesMesh);
      }
    }
  }

  public setConcertArmLiftOverride(lift: number | null): void {
    this.concertArmLiftOverride = lift === null ? null : Math.max(0, Math.min(1, lift));
  }

  private updateCrowdDance(audio: AudioMetrics, dt: number) {
    const stageFrontZ = (this.currentRig?.stageDepth ?? 0) / 2;
    this.crowdDanceTransport.update(
      audio.playing ? audio.musicClock : undefined,
      audio.energy * 1.25 + audio.bass * 0.30,
      dt,
      {
        mode: this.renderSettings.crowdDanceMode,
        waveRate: this.renderSettings.crowdWaveRate,
        sectionId: audio.demo?.sectionId,
        bands: { low: audio.bass, mid: audio.mid, high: audio.high },
        stageFrontZ,
      },
    );
    this.syncCrowdDanceStrength();
    const frozenOrReduced = this.crowdPoseFrozenForTest || this.prefersReducedMotion || this.renderSettings.reducedEffects;
    let armLift = 0;
    let armWave = 0;
    if (!frozenOrReduced) {
      if (this.concertArmLiftOverride !== null) {
        armLift = this.concertArmLiftOverride;
        armWave = audio.playing ? Math.min(1, 0.35 + audio.energy * 0.65) : 0.25;
      } else if (
        this.opticsDirector.evaluateDetroitArmMotion(
          audio.playing,
          audio.energy,
          audio.bass,
          audio.drop,
          audio.demo?.sectionId,
          this.detroitArmMotionScratch,
        )
      ) {
        armLift = this.detroitArmMotionScratch.lift;
        armWave = this.detroitArmMotionScratch.wave;
      } else {
        armLift = Math.max(0, Math.min(1, audio.playing ? audio.energy * 0.72 + audio.bass * 0.28 : 0.12));
        armWave = audio.playing ? Math.min(1, 0.35 + audio.energy * 0.65) : 0.25;
      }
    }
    this.crowdDance.setConcertArmMotion(armLift, armWave);
  }

  private bindCrowdLighting() {
    this.crowdLighting.bindVenue({
      crowdMesh: this.crowdMesh,
      phonesMesh: null,
      batches: this.crowdBatches,
      transforms: this.crowdBaseTransforms,
      seated: this.crowdSeated,
      stageDepth: this.currentRig?.stageDepth ?? 0,
    });
  }

  public crowdNeighbourCount() {
    return this.crowdNeighbours?.batches.length ?? 0;
  }

  public setCrowdSeat(seat: { x: number; z: number } | null) {
    if (!this.xrShowLighting || this.renderTier !== 'high' || this.disposed) return;
    this.crowdSeat = seat ? { x: seat.x, z: seat.z } : null;
    if (!seat || this.crowdSeated) return this.syncCrowdNeighbours(true, false);
    if (this.crowdNeighbours) return this.syncCrowdNeighbours(true, true);
    if (this.crowdNeighboursLoading) return;
    this.crowdNeighboursLoading = true;
    void import('./crowdNeighbours').then(async ({ createCrowdNeighbours }) => {
      if (this.disposed || !this.crowdSeat || this.crowdSeated) { this.crowdNeighboursLoading = false; return; }
      const n = createCrowdNeighbours({ parent: this.scene, dance: this.crowdDance, baseUrl: import.meta.env.BASE_URL, pageUrl: window.location.href });
      this.pendingCrowdNeighbours = n;
      const ok = await n.load();
      this.pendingCrowdNeighbours = null;
      this.crowdNeighboursLoading = false;
      if (!ok || this.disposed) { n.dispose(); return; }
      this.crowdNeighbours = n;
      if (this.crowdSeat && !this.crowdSeated) this.syncCrowdNeighbours(false, true);
    }).catch(() => { this.crowdNeighboursLoading = false; });
  }

  private syncCrowdNeighbours(restore: boolean, show: boolean) {
    if (this.crowdNeighboursShown) { this.detailedCrowdLighting.unbindVenue(); this.crowdNeighboursShown = false; }
    const n = this.crowdNeighbours;
    if (!n) return;
    if (!show || !this.crowdSeat || this.crowdSeated) { n.hide(restore); return; }
    n.show(this.crowdSeat, this.crowdBatches, (this.currentRig?.stageDepth ?? 0) / 2, restore);
    if ((this.crowdNeighboursShown = n.batches.length > 0)) {
      this.detailedCrowdLighting.bindVenue({ crowdMesh: null, phonesMesh: null, batches: n.batches, transforms: n.people, seated: false, stageDepth: this.currentRig?.stageDepth ?? 0 });
      this.syncCrowdLightingFromCommittedState();
    }
  }

  private restoreProceduralCrowd() {
    this.detailedCrowdLighting.unbindVenue();
    if (!this.detailedHumans?.hasPromotions()) return;
    for (const batch of this.crowdBatches) {
      batch.transforms.forEach((person, index) => {
        if (!this.detailedHumans?.isPromoted(person.placementId)) return;
        setCrowdObjectMatrix(this.crowdTransform, person);
        batch.mesh.setMatrixAt(index, this.crowdTransform.matrix);
        batch.mesh.instanceMatrix.needsUpdate = true;
      });
    }
  }

  private bindDetailedCrowdLighting() {
    if (!this.detailedHumans) return;
    this.detailedCrowdLighting.bindVenue({
      crowdMesh: null, phonesMesh: null, batches: this.detailedHumans.batches,
      transforms: this.crowdBaseTransforms, seated: false, stageDepth: this.currentRig?.stageDepth ?? 0,
    });
    this.syncCrowdLightingFromCommittedState();
  }

  private bindDetailedVenue(group: THREE.Group, rig: RigConfig, layout?: CrowdLayout) {
    if (!this.detailedHumans) return;
    const bounds = computeVenueBounds(rig);
    const front = rig.stageDepth / 2;
    const floor = rig.venue === 'club' ? clubStandingArea(bounds.halfWidth, front) : null;
    const rail = rig.venue === 'theatre' ? AUDIENCE_FRONT_RAILS.theatre : AUDIENCE_FRONT_RAILS.concert;
    const railHalfWidth = rig.venue === 'theatre' ? bounds.halfWidth - 1
      : (rig.stageWidth + (rig.venue === 'warehouse' ? 2 : 6)) / 2;
    const exclusions = (layout?.exclusions ?? []).map(item => item.rect);
    if (floor) {
      const half = floor.columnSize / 2;
      for (const column of floor.columns) exclusions.push({
        minX: column.x - half, maxX: column.x + half, minZ: column.z - half, maxZ: column.z + half,
      });
    } else {
      exclusions.push({
        minX: -railHalfWidth, maxX: railHalfWidth,
        minZ: front + rail.offset - rail.depth / 2, maxZ: front + rail.offset + rail.depth / 2,
      });
    }
    const customPeople = new Map(layout?.placements.flatMap(person => person.customPerson
      ? [[`explicit:${person.id}` as string, person.customPerson] as const] : []));
    const people = this.crowdBaseTransforms.map(person => {
      const model = crowdModel(person.modelId ?? 'stageforge-human-v1');
      const pose = person.pose ?? (this.crowdSeated ? 'seated' : 'standing');
      return {
        id: person.placementId!, x: person.x, y: person.y, z: person.z, rotY: person.rotY,
        seated: pose === 'seated', standing: pose === 'standing', human: model.family === 'human', modelId: model.id,
        phone: person.phone === true || person.embeddedPhone === true, detailedVariant: person.detailedVariant, proceduralRadius: model.poses[pose].clearanceRadiusM,
        customPerson: customPeople.get(person.placementId!),
      };
    });
    const wallInset = VENUE_WALL_THICKNESS[rig.venue] / 2;
    const rearInset = rig.venue === 'club' || rig.venue === 'theatre' ? wallInset : 0;
    const zone = floor?.floor ?? bounds.audienceZone;
    this.detailedHumans.setVenue(group, people, layout?.seed ?? LEGACY_CROWD_SEED, {
      minX: Math.max(zone.minX, -bounds.halfWidth + wallInset),
      maxX: Math.min(zone.maxX, bounds.halfWidth - wallInset),
      minZ: zone.minZ,
      maxZ: Math.min(zone.maxZ, bounds.rearZ - rearInset),
      ceiling: bounds.ceilingY ?? Infinity, exclusions,
    }, front, digest => this.userModelBytesResolver(digest));
  }

  public getCrowdPresentation(): CrowdPresentation {
    return this.crowdPresentation;
  }

  public async setCrowdPresentation(
    presentation: CrowdPresentation,
    options?: { skipRebuild?: boolean },
  ): Promise<void> {
    // Always bump generation BEFORE any early return so a restore (e.g. leaving Detroit)
    // immediately invalidates an in-flight async `preloadConcertCrowd()` load.
    const gen = ++this.crowdPresentationGen;
    const needsModule = presentation === 'concert' && !this.opticsDirector.getConcertCrowdModuleSync();
    if (this.crowdPresentation === presentation && !needsModule) return;
    if (needsModule) {
      await this.opticsDirector.preloadConcertCrowd();
      if (this.disposed || gen !== this.crowdPresentationGen) return;
    }
    const prev = this.crowdPresentation;
    this.crowdPresentation = presentation;
    if (!options?.skipRebuild && (prev !== presentation || this.lastBuiltCrowdPresentation !== presentation) &&
      this.lastRebuildSource) {
      this.rebuildRig(this.lastRebuildSource, this.lastRebuildStage, this.lastRebuildCrowd);
    }
  }

  public getCrowdCastMode(): CrowdCastMode {
    return this.crowdCastMode;
  }

  public setCrowdCastMode(mode: CrowdCastMode): void {
    const next: CrowdCastMode = mode === 'humans-only' ? 'humans-only' : 'mixed';
    if (this.crowdCastMode === next) return;
    this.crowdCastMode = next;
    this.defaultAudienceCache = undefined;
    if (this.lastRebuildSource) {
      this.rebuildRig(this.lastRebuildSource, this.lastRebuildStage, this.lastRebuildCrowd);
    }
  }

  private defaultAudience(rig: RigConfig, effectivePresentation: CrowdPresentation) {
    const castMode = this.crowdCastMode;
    const key = JSON.stringify([rig.venue, rig.stageWidth, rig.stageDepth, rig.audioRig.crowdDensity, this.renderTier, effectivePresentation, castMode]);
    if (this.defaultAudienceCache?.key === key) return this.defaultAudienceCache.resolved;
    let resolved: ReturnType<typeof resolveCrowdLayout> | undefined;
    let layout: CrowdLayout | undefined;
    try {
      // A slightly leaner generated house leaves the standalone admission reserve for show effects.
      layout = defaultAudienceCrowd(rig, effectivePresentation, castMode, this.xrShowLighting ? 0.965 : 1);
      if (layout) {
        const candidate = resolveCrowdLayout(rig, layout);
        if (crowdResourceAdmission(candidate.placements, this.renderTier, undefined, effectivePresentation).admitted) resolved = candidate;
      }
    } catch {
      // Some custom venue dimensions leave no valid space for a generated crowd.
    }
    this.defaultAudienceCache = { key, resolved, layout: resolved ? layout : undefined };
    return resolved;
  }

  public mountStageOverlay(points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>) {
    this.clearStageOverlay();
    this.stageOverlay = points;
    if (this.disposed || this.xrShowLighting) {
      this.clearStageOverlay();
    } else {
      points.visible = false;
      this.scene.add(points);
    }
    return () => {
      if (this.stageOverlay === points) this.clearStageOverlay();
    };
  }

  private clearStageOverlay() {
    const points = this.stageOverlay;
    if (!points) return;
    this.stageOverlay = undefined;
    points.removeFromParent();
    points.geometry.dispose();
    points.material.dispose();
  }

  private canDrawStageOverlay() {
    return !this.offlineAudio && !this.captureFrameObserver && !this.webXrLease &&
      !this.renderer.xr.isPresenting && !this.isViewportInStandby() && !this.operatorBlackout && !this.currentState.blackout &&
      !(this.currentState.autoDirector && this.directedStep !== undefined && this.directedStep <= DEMO_BLACKOUT_STEPS);
  }

  public setLayerView(view: LayerView) {
    this.layerView = view;
    this.applyOrganizationView();
    this.invalidateLuxScene();
    this.invalidateLinkedGeometry();
    this.setLinkedSelection(this.linkedSelection);
  }

  private applyOrganizationView(rebuilding = false) {
    const organization = this.lastRebuildStage?.organization;
    if (!organization && !this.layerAccess?.members.size && !this.layerAccess?.hidden.size && !this.layerAccess?.locked.size) {
      if (rebuilding && this.currentRig) this.applyParticleEmitters(this.currentRig);
      this.previewHasBeam = this.previewHasWash = this.previewHasStrobes = this.previewHasBlinders = this.previewHasMainWall = true;
      return;
    }
    const previousHidden = this.layerAccess?.hidden;
    this.layerAccess = organizationView(organization, this.layerView);
    const { hidden } = this.layerAccess;
    for (const [root, key] of this.organizationRoots) root.visible = !hidden.has(key);
    for (const [id, piece] of this.scenicPieces) piece.root.visible = !hidden.has('scenery:' + id);
    for (const [id, root] of this.userModels?.getRoots() ?? []) root.visible = !hidden.has('model:' + id);
    this.userModels?.syncPlaceholderVisibility();
    if (this.spotlight && !this.canPickOrganizationFixture(this.spotlight.unit)) this.clearPreviewSpotlight();
    const gizmoKey = this.transformGizmo?.getTargetKey();
    if (gizmoKey && (hidden.has(gizmoKey) || this.layerAccess.locked.has(gizmoKey))) {
      this.detachTransformGizmo(true, true);
    }
    const rig = this.currentRig;
    const deck = this.platformDeck;
    if (!rig) return;
    const changed = (key: string) => previousHidden?.has(key) !== hidden.has(key);
    if (rebuilding || this.particleEmitters.some(emitter => changed(emitter.key))) this.applyParticleEmitters(rig);
    if (!rebuilding && [...(previousHidden ?? []), ...hidden].some(key =>
      (key.startsWith('deck:') || key.startsWith('wall:')) && changed(key))) this.applyNeonLayout(rig);
    this.previewHasBeam = !this.movingFixtures.some(fx => fx.type === 'beam') ||
      this.movingFixtures.some(fx => fx.type === 'beam' && fx.root.visible);
    this.previewHasWash = !this.movingFixtures.some(fx => fx.type === 'wash') ||
      this.movingFixtures.some(fx => fx.type === 'wash' && fx.root.visible);
    this.previewHasStrobes = !this.strobes.length || this.strobes.some(st => st.root.visible);
    this.previewHasBlinders = !this.blinders.length || this.blinders.some(bl => bl.root.visible);
    this.previewHasMainWall = !hidden.has('wall:main-led');
    if (!rig.platforms || !deck) return;
    const platforms = rig.platforms.filter(platform => !hidden.has('deck:' + platform.id));
    const key = platforms.length === rig.platforms.length ? '' : JSON.stringify(platforms.map(platform => platform.id));
    if (key === this.filteredDeckKey) return;
    this.filteredDeckKey = key;
    if (!rebuilding) this.batcher?.clear();
    this.releaseGroup(deck);
    const next = buildPlatformDeck({ ...rig, platforms }, this.mats);
    next.name = deck.name;
    next.userData = deck.userData;
    freezeLocalTransforms(next);
    const parent = deck.parent;
    deck.removeFromParent();
    parent?.add(next);
    this.platformDeck = next;
    this.overheadDeck = next;
    if (!rebuilding) {
      this.syncDeckDetail(false);
      this.batcher?.rebuild(this.rigGroup);
    }
  }

  private syncAuthoredVenueShellForXr() {
    if (this.venueShellMod?.syncAuthoredVenueShellForXr(this.venueRoot, this.lastRebuildStage?.venue, {
      xr: Boolean(this.xrShowLighting || this.webXrLease),
      rig: this.currentRig,
      mats: this.mats,
    })) {
      this.batcher?.rebuild(this.rigGroup);
    }
  }

  public loadDeckDetail(): Promise<void> {
    if (this.stageDetail || this.disposed) return Promise.resolve();
    if (this.stageDetailPromise) return this.stageDetailPromise;
    this.stageDetail = null;
    this.stageDetailPromise = import('./stageDetail').then(detail => {
      if (this.disposed) return;
      this.stageDetail = detail;
      this.syncDeckDetail();
    }).catch(console.warn);
    return this.stageDetailPromise;
  }

  private syncDeckDetail(rebuildBatcher = true) {
    if (!this.stageDetail || !this.currentRig || (this.xrShowLighting && !isEasyStageRig(this.currentRig))) return;
    const xrOwn = Boolean(this.xrShowLighting);
    const trussChanged = this.stageDetail.updateStageDetail(this.currentRig, this.mats, xrOwn ? true : !this.webXrLease,
      xrOwn ? false : this.renderTier === 'high', this.deckAssembly, this.platformDeck,
      this.filteredDeckKey ? this.layerAccess.hidden : undefined,
      this.trussPods, xrOwn ? undefined : this.venueRoot, this.lastRebuildStage?.venue);
    if ((trussChanged || xrOwn) && rebuildBatcher) this.batcher?.rebuild(this.rigGroup);
    this.linkedMeshes = undefined;
  }

  private applyNeonLayout(rig: RigConfig) {
    const hidden = this.layerAccess.hidden;
    if (!hidden.size) {
      this.neonFrame.setLayout(rig, this.screenLayout);
      return;
    }
    const platforms = rig.platforms?.filter(platform => !hidden.has('deck:' + platform.id)) ??
      (hidden.has('deck:main-deck') ? [] : undefined);
    const ledWall = hidden.has('wall:main-led') ? { ...rig.ledWall, enabled: false } : rig.ledWall;
    this.neonFrame.setLayout({ ...rig, platforms, ledWall },
      this.screenLayout?.filter(screen => !hidden.has('wall:' + screen.id)));
  }

  private applyParticleEmitters(rig: RigConfig) {
    const smoke: THREE.Vector3[] = [], co2: THREE.Vector3[] = [];
    for (const { type, position, key } of this.particleEmitters) {
      if (!this.layerAccess.hidden.has(key)) (type === 'smoke' ? smoke : co2).push(position);
    }
    this.particles.setEmitters(smoke, co2, rig.stageHeight);
  }

  public layerVisibilityForTest() {
    const objects = new Map([...this.organizationRoots].map(([root, key]) => [key, root.visible]));
    for (const [id, piece] of this.scenicPieces) objects.set('scenery:' + id, piece.root.visible);
    for (const [id, root] of this.userModels?.getRoots() ?? []) objects.set('model:' + id, root.visible);
    for (const platform of this.currentRig?.platforms ?? []) {
      const key = 'deck:' + platform.id;
      objects.set(key, !this.layerAccess.hidden.has(key));
    }
    return Object.fromEntries(objects);
  }

  /** Update XR custom-stage ambience when a multi-act XR concert switches venues mid-session. */
  public setXrCustomAmbience(ambience?: {
    readonly ambientGain: number;
    readonly orientationFloor: number;
    readonly fogScale: number;
    readonly keyFloor: number;
  }) {
    if (!this.xrShowLighting) return;
    this.xrCustomAmbience = ambience;
  }

  /** Warm theatre house lights, 0 to 1. Only the XR show page uses it; blackout and the master level still win. */
  public setHouseLights(level: number) {
    this.houseLightsWanted = this.xrShowLighting && level > 0 ? Math.min(1, level) : 0;
  }

  public getHouseLightsApplied(): number { return this.houseLightsApplied; }

  public rebuildRig(sourceRig: RigConfig, stage?: NativeStage, crowd?: CrowdLayout) {
    // Validate authored crowds before recording rebuild state or changing Three resources.
    const hideProceduralSeating = stage?.venue?.seating?.replaceProcedural === true;
    const authoredCrowd = crowd ? resolveCrowdLayout(sourceRig, crowd, { hideProceduralSeating }) : undefined;
    this.setStageScreens(stage?.walls);
    this.lastRebuildSource = sourceRig;
    this.lastRebuildStage = stage;
    this.lastRebuildCrowd = crowd;
    this.invalidateLinkedGeometry();
    // Screen-event and custom-model edits clone the stage; compare physical rig/layout without models
    // so custom 3D model changes diff-sync through UserModelManager without rebuilding rigGroup.
    const layoutWithoutModels = stage?.layout
      ? { ...stage.layout, models: undefined }
      : null;
    const layoutKey = stage?.venue
      ? JSON.stringify([layoutWithoutModels, this.screenLayout ?? null, stage.venue])
      : JSON.stringify([layoutWithoutModels, this.screenLayout ?? null]);
    const sameLayout = layoutKey === this.geometryKey;
    const geometry = sameLayout && this.geometrySource === sourceRig && this.geometryCache
      ? this.geometryCache : resolveStudioGeometry(sourceRig, stage?.layout);
    const { rig } = geometry;
    this.geometryKey = layoutKey;
    this.geometrySource = sourceRig;
    this.geometryCache = geometry;
    this.geometryLayout = stage?.layout;
    const old = this.currentRig;
    const oldCrowd = this.currentCrowd;
    const concertMod = this.opticsDirector?.getConcertCrowdModuleSync() ?? null;
    const effectivePresentation = !concertMod || (this.crowdPresentation === 'posed' && (crowd || rig.venue === 'theatre'))
      ? 'library' : this.crowdPresentation;
    const oldPresentation: CrowdPresentation = this.lastBuiltCrowdPresentation ?? 'library';
    this.currentRig = rig;
    this.signalTower = isSignalTower(rig);
    this.currentCrowd = crowd;
    this.syncScreenPlayback();
    this.syncScenery(rig);
    this.syncStageModels();
    this.invalidateLuxScene();
    if (sameLayout && old && old.stageWidth === rig.stageWidth && old.stageHeight === rig.stageHeight &&
      old.platforms === rig.platforms && oldCrowd === crowd && oldPresentation === effectivePresentation &&
      this.lastBuiltCrowdCastMode === this.crowdCastMode &&
      old.stageDepth === rig.stageDepth && old.venue === rig.venue && old.audioRig === rig.audioRig &&
      old.ledWall === rig.ledWall && old.trussPods === rig.trussPods && old.floorFx === rig.floorFx) {
      this.applyOrganizationView();
      this.setLinkedSelection(this.linkedSelection);
      this.syncStageAv();
      return;
    }
    this.lastBuiltCrowdPresentation = effectivePresentation;
    this.lastBuiltCrowdCastMode = this.crowdCastMode;
    // The fallback audience is only drawn. Keep it out of the authored state and saved show.
    this.rigRebuildCount++;
    const suppressTheatreCrowd = hideProceduralSeating && rig.venue === 'theatre';
    const resolvedCrowd = authoredCrowd ?? (suppressTheatreCrowd ? undefined : this.defaultAudience(rig, effectivePresentation));
    this.clearPreviewSpotlight();
    this.beamPools?.dispose();
    this.measureSurfacesCache = null;
    this.measureReachCache = null;
    this.lastNohdKey = '';
    this.lastNohdZones = [];
    this.measureRigRevision++;
    this.lastMeasureTickMs = -Infinity;
    this.detachIldaMeshes();
    this.batcher?.clear();
    this.modelCache.gear?.clearTargets();
    this.detailedHumans?.clearVenue();
    this.crowdLighting?.unbindVenue();
    this.endFixtureDrag3D(false);
    this.detachTransformGizmo(false);
    this.restorePsnProp();
    this.stagePropMeshes.clear();
    this.disposeLinkedHighlight();
    this.releaseGroup(this.rigGroup);
    this.organizationRoots.clear();
    this.linkedLegacyRoots.clear();
    this.platformDeck = undefined;
    this.filteredDeckKey = '';
    this.modelCache.beginRebuild();
    try {
    this.dmxUniverse1.fill(0);
    this.dmxUniverse2.fill(0);
    this.clearPhysicalDmxBuffers();
    this.trussPods = [];
    this.movingFixtures = [];
    this.laserUnits = [];
    this.laserProjectorAliases.clear();
    this.strobes = [];
    this.blinders = [];
    this.atmosphereDmx = [];
    this.gdtfTargets = [];
    const patch = this.resolvedDmxPatch = buildDmxPatch(rig);
    this.clearExtendedSimDmx();
    this.extendedSimDmx.clear();
    for (const universe of patch.universes) {
      if (!isPhysicalDmxUniverse(universe)) this.extendedSimDmx.set(universe, new Uint8Array(512));
    }
    this.ledWallMats = [];
    this.ledWallGlowParams = null;
    this.ledWallGlow?.clear();
    this.overheadScreen = undefined;
    this.allLedMaterials = [];
    this.djStripMat = null;
    this.djPerformer?.dispose();
    this.djPerformer = null;
    this.djLoading = false;
    this.djSilhouette = null;
    this.sideCamWing = null;
    this.sideCamTarget = null;
    this.sideCamLive = false;
    if (this.sideCam) {
      this.sideCam.shot = -1;
      this.sideCam.live = false;
    }
    this.sideCamBaseY = null;

    // 1. Venue architecture + animated arena crowd
    const legacyDensity = (resolvedCrowd || suppressTheatreCrowd) ? 0 : rig.audioRig.crowdDensity;
    const omitConcertFootprints = Boolean(
      this.xrShowLighting && effectivePresentation === 'concert' && this.crowdCastMode === 'mixed',
    );
    const venueMainWall = (stage?.walls ?? []).find(w => w.id === 'main-led');
    const mainScreenOn = isCustomMainWall(venueMainWall) || (rig.ledWall.enabled && rig.ledWall.height > 0);
    const hideProceduralShell = stage?.venue?.shell?.replaceProcedural === true;
    const venueBuild = buildVenueArchitecture(rig.venue, legacyDensity, this.mats, rig.stageWidth,
      rig.stageDepth, rig.stageHeight, resolvedCrowd, this.renderTier, effectivePresentation,
      concertMod, this.opticsDirector?.getConcertPhoneGlowUniform(), omitConcertFootprints,
      undefined, { mainScreenOn, hideProceduralShell, hideProceduralSeating });
    venueBuild.group.name = 'Venue';
    this.venueRoot = venueBuild.group;
    this.rigGroup.add(venueBuild.group);
    this.pendingVenueShellLoad = null;
    if (stage?.venue && hasVenueContent(stage.venue)) {
      const venueData = stage.venue;
      const gen = this.rigRebuildCount;
      const attachShell = (mod: typeof import('./venueShellMesh')) => {
        if (this.disposed || this.rigRebuildCount !== gen || this.venueRoot !== venueBuild.group) return;
        const shellGroup = mod.buildAuthoredVenueShellGroup(venueData, {
          xr: Boolean(this.xrShowLighting || this.webXrLease),
          rig,
          mats: this.mats,
        });
        if (shellGroup) venueBuild.group.add(shellGroup);
      };
      if (this.venueShellMod) {
        attachShell(this.venueShellMod);
      } else {
        const load = import('./venueShellMesh').then(mod => {
          this.venueShellMod = mod;
          if (this.disposed || this.rigRebuildCount !== gen || this.venueRoot !== venueBuild.group) return;
          attachShell(mod);
          this.measureSurfacesCache = null;
          this.batcher?.rebuild(this.rigGroup);
        }).catch(err => {
          console.warn('StageForge: failed to load authored venue mesh module:', err);
        }).finally(() => {
          if (this.pendingVenueShellLoad === load) this.pendingVenueShellLoad = null;
        });
        this.pendingVenueShellLoad = load;
      }
    }
    this.houseColors = venueBuild.practicals.map(material => ({ color: material.color, full: material.color.clone() }));
    this.crowdMesh = venueBuild.crowdMesh;
    this.crowdBatches = venueBuild.crowdBatches;
    this.crowdBaseTransforms = venueBuild.crowdBaseTransforms;
    this.crowdPlacementBindings = venueBuild.placementBindings;
    this.crowdResourceAdmission = venueBuild.resourceAdmission;
    this.crowdSeated = venueBuild.seated;
    if (this.crowdNeighbours) {
      this.syncCrowdNeighbours(false, Boolean(this.crowdSeat && !this.crowdSeated && this.renderTier === 'high'));
    } else if (this.crowdSeat && !this.crowdSeated && this.renderTier === 'high') {
      this.setCrowdSeat(this.crowdSeat);
    }
    this.bindCrowdDance(rig.stageDepth / 2);
    this.bindCrowdLighting();
    const detailedLayout = crowd ?? (suppressTheatreCrowd ? undefined : this.defaultAudienceCache?.layout);
    if (this.renderTier === 'high') this.bindDetailedVenue(venueBuild.group, rig, detailedLayout);
    this.lastCrowdFrameInputs.stageWidth = rig.stageWidth;
    this.lastCrowdFrameInputs.stageDepth = rig.stageDepth;
    this.room = venueBuild.room;
    this.roofY = venueBuild.roofY;
    resetTungstenFilamentState(this.blinderTungsten);
    // Scene-global finite analytic soft-intersection planes shared across all instanced & plain beams.
    this.beamDecks = selectBeamDecks(rig, Boolean(this.xrShowLighting));
    const backWallOffset = rig.venue === 'festival'
      ? 200
      : rig.venue === 'theatre' || rig.venue === 'club'
        ? rig.stageDepth * 0.5 + 3.2
        : 16;
    this.beamBackWallPlane.set(0, 0, 1, backWallOffset);
    this.opticsDirector.onRigRebuilt(rig, this.roofY);
    this.legacySideFillPoses = [];
    this.stageKeyPose = null;
    this.sideFills.forEach((light, i) => {
      const x = (i === 0 ? -1 : 1) * (rig.stageWidth / 2 + 1.35);
      const pos: [number, number, number] = [x * 0.82, 8.0, rig.stageDepth / 2 + 8.5];
      const target: [number, number, number] = [x, Math.min(this.roofY - 2.3, 8.1), rig.stageDepth / 2];
      this.legacySideFillPoses.push({ pos, target });
      light.position.set(pos[0], pos[1], pos[2]);
      light.target.position.set(target[0], target[1], target[2]);
      light.target.updateMatrixWorld();
      light.color.setHex(0xffdad0);
      light.distance = 27;
      light.angle = 0.68;
      light.penumbra = 0.85;
      light.decay = 1.55;
    });
    this.fixtureProxiesApplied = false;

    // 2. Main Concert Stage Deck + Stairs + Edge Trim
    const stageGroup = new THREE.Group();
    stageGroup.name = 'Stage and PA';
    const deckAssembly = this.deckAssembly = new THREE.Group();
    deckAssembly.name = 'Stage deck';
    deckAssembly.userData.kind = 'deckAssembly';
    stageGroup.add(deckAssembly);
    this.deckTrim = null;
    if (rig.platforms !== undefined) {
      const platforms = buildPlatformDeck(rig, this.mats);
      platforms.name = 'Platforms';
      platforms.userData.kind = 'platforms';
      deckAssembly.add(platforms);
      this.platformDeck = platforms;
      this.overheadDeck = platforms;
    } else {
      const deck = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(rig.stageWidth, rig.stageHeight, rig.stageDepth), this.mats.stageDeck), 'stage');
      deck.position.y = rig.stageHeight / 2;
      deck.name = 'Main stage deck';
      const fallback = new THREE.Group();
      fallback.userData.staticDeck = true;
      deckAssembly.add(fallback);
      fallback.add(deck);
      this.overheadDeck = deck;

      const frontTrim = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(rig.stageWidth + 0.1, 0.14, 0.12), this.mats.aluminumTruss), 'preview');
      frontTrim.position.set(0, rig.stageHeight - 0.06, rig.stageDepth / 2 + 0.04);
      frontTrim.name = 'Front deck trim';
      frontTrim.userData.noBatch = !this.xrShowLighting;
      fallback.add(frontTrim);

      this.deckTrim = new THREE.MeshBasicMaterial();
      const edgeGlow = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(rig.stageWidth - 0.6, 0.04, 0.04), this.deckTrim), 'stage');
      edgeGlow.position.set(0, rig.stageHeight - 0.16, rig.stageDepth / 2 + 0.05);
      edgeGlow.name = 'Deck edge strip';
      stageGroup.add(edgeGlow);

      if (!stage?.venue?.replaceAutoAccess) {
        const sideTaken = (side: -1 | 1) => {
          const edge = side < 0 ? 'left' : 'right';
          return (stage?.venue?.stairs ?? []).some(st => st.deckId === 'main-deck' && st.edge === edge) ||
            (stage?.venue?.ramps ?? []).some(rm => rm.deckId === 'main-deck' && rm.edge === edge);
        };
        for (const side of [-1, 1] as const) {
          if (sideTaken(side)) continue;
          for (let s = 0; s < 4; s++) {
            const step = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.35, 0.45), this.mats.darkSteel), 'preview');
            step.name = `Stair ${side < 0 ? 'audience left' : 'audience right'} ${s + 1}`;
            step.position.set(side * (rig.stageWidth / 2 + 0.72), 0.18 + s * (rig.stageHeight / 4),
              rig.stageDepth / 2 - 1.2 - s * 0.45);
            fallback.add(step);
          }
        }
      }
    }

    if (rig.platforms === undefined) {
      for (const child of stageGroup.children) this.organizationRoots.set(child, 'deck:main-deck');
    }

    // DJ / Live Console Booth
    if (rig.audioRig.djBooth) {
      const dj = createDjBooth(this.mats);
      dj.group.name = 'DJ booth';
      dj.group.position.set(0, stageSurfaceHeight(rig, 0, DJ_BOOTH_Z), DJ_BOOTH_Z);
      stageGroup.add(dj.group);
      this.djStripMat = dj.stripMat;
      this.djSilhouette = dj.silhouette;
      this.sideCamBaseY = stageSurfaceHeight(rig, 0, DJ_BOOTH_Z);
      this.loadDj();
    }

    // Hanging L-Acoustics Style Curved Line Arrays
    const speakerProfile = rig.audioRig.speakerProfile ?? 'touring';
    const gearDetail = this.xrShowLighting ? 'headset' : 'full';
    if (geometry.hangs) {
      const linkedHangIds = linkedLayoutIds(geometry.hangs);
      for (const [index, hang] of geometry.hangs.entries()) {
        const array = createAuthoredLineArray(hang, this.mats, speakerProfile, gearDetail);
        array.name = `Speaker hang ${index + 1}`;
        stageGroup.add(array);
        if (hang.id) this.organizationRoots.set(array, 'hang:' + hang.id);
        else this.linkedLegacyRoots.set(array, 'hang:' + linkedHangIds[index]);
      }
    } else if (rig.audioRig.lineArrays) {
      const hangY = Math.min(this.roofY - 1.65, 11.65);
      for (const side of [-1, 1] as const) {
        const array = createLineArray(side, this.mats, rig.audioRig.boxesPerSide ?? 9, this.roofY - hangY, speakerProfile,
          undefined, gearDetail);
        array.name = `Line array — audience ${side < 0 ? 'left' : 'right'}`;
        array.userData = { kind: 'lineArray', model: SPEAKER_PROFILES[speakerProfile].array.label, cabinets: rig.audioRig.boxesPerSide ?? 9 };
        array.position.set(side * (rig.stageWidth / 2 + 1.35), hangY, rig.stageDepth / 2 - 0.4);
        stageGroup.add(array);
      }
    }

    const linkedPropIds = linkedLayoutIds(geometry.props);
    geometry.props.forEach((prop, index) => {
      const root = createAuthoredProp(prop, index, rig, this.mats);
      stageGroup.add(root);
      if (prop.id) {
        this.stagePropMeshes.set(prop.id, {
          root, position: root.position.clone(), rotation: root.rotation.clone(), quaternion: root.quaternion.clone(),
        });
        this.organizationRoots.set(root, 'prop:' + prop.id);
      } else this.linkedLegacyRoots.set(root, 'prop:' + linkedPropIds[index]);
    });

    // Front-of-Stage Subwoofer Wall (SB28 twin-18" concert subs)
    for (const [i, { x, y, z }] of subwooferPositions(rig).entries()) {
      const subGroup = createSubwoofer(this.mats, speakerProfile, gearDetail);
      subGroup.name = `Subwoofer ${i + 1}`;
      subGroup.userData = { kind: 'subwoofer', model: SPEAKER_PROFILES[speakerProfile].sub.label };
      subGroup.position.set(x, y, z);
      stageGroup.add(subGroup);
    }

    for (const [i, { x, y, z, rotationY }] of monitorPositions(rig).entries()) {
      const wedge = createMonitorWedge(this.mats, speakerProfile);
      wedge.name = `Monitor wedge ${i + 1}`;
      wedge.userData = { kind: 'monitor', model: SPEAKER_PROFILES[speakerProfile].monitor.label };
      wedge.position.set(x, y, z);
      wedge.rotation.y = rotationY;
      stageGroup.add(wedge);
    }
    freezeLocalTransforms(stageGroup);
    this.rigGroup.add(stageGroup);

    // 3. Giant Concert LED Video Wall + Side IMAG Wings + Authored Secondary Walls
    const wall = ledPlacement(rig);
    const authoredMain = this.screenLayout?.find(screen => screen.id === 'main-led');
    const hasCustomMain = isCustomMainWall(authoredMain);
    const buildAuthoredScreen = (screen: StageScreen, primary: boolean) => {
      const placement = resolveWallFrame(rig, screen);
      const { width, height } = placement;
      const surface = authoredWallSurface(rig, placement);
      const cabinetGrid = surface.cabinets;
      const material = this.createLedMaterial(surface, cabinetGrid);
      const mount = new THREE.Group();
      mount.position.set(placement.x, placement.y, placement.z);
      if (placement.pitch || placement.roll) {
        mount.rotation.order = 'YXZ';
        mount.rotation.set(
          THREE.MathUtils.degToRad(placement.pitch ?? 0),
          THREE.MathUtils.degToRad(placement.yaw),
          THREE.MathUtils.degToRad(placement.roll ?? 0),
        );
      } else {
        mount.rotation.y = THREE.MathUtils.degToRad(placement.yaw);
      }
      mount.name = screen.label || screen.id;
      mount.userData = {
        kind: 'screen', screenId: screen.id, width, height, yaw: placement.yaw,
        ...(placement.pitch ? { pitch: placement.pitch } : {}),
        ...(placement.roll ? { roll: placement.roll } : {}),
        ...(cabinetGrid ? { cabinetGrid: [surface.columns, surface.rows], canvasPixels: [surface.pixelsWide, surface.pixelsHigh] } : {}),
      };
      const panel = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(width, height), material), 'stage');
      panel.name = 'LED surface ' + screen.id;
      const frame = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(width + 0.10, height + 0.10, 0.12), this.mats.darkSteel), 'stage');
      frame.position.z = -0.075;
      mount.add(panel, frame);
      if (cabinetGrid) {
        const backs = this.createLedCabinetBacks(surface, -0.008);
        if (backs) mount.add(backs);
      }
      freezeLocalTransforms(mount);
      this.rigGroup.add(mount);
      this.organizationRoots.set(mount, 'wall:' + screen.id);
      if (primary) {
        this.ledWallMats.push(material);
        this.overheadScreen = panel;
        if (this.xrShowLighting && !this.signalTower && !placement.pitch && !placement.roll) {
          const yawRad = THREE.MathUtils.degToRad(placement.yaw);
          this.ledWallGlowParams = [placement.x, placement.y, placement.z, yawRad, width, height];
          this.ledWallGlow?.place(placement.x, placement.y, placement.z, yawRad, width, height);
        }
      }
      else {
        material.uniforms.uMode.value = LED_MODE_INDEX.custom;
        material.uniforms.uBrightness.value = 0;
        this.secondaryPlayers.get(screen.id)?.bind(material);
      }
    };
    if (this.screenLayout?.length) {
      for (const screen of this.screenLayout) {
        if (screen.id !== 'main-led') buildAuthoredScreen(screen, false);
      }
    }
    if (hasCustomMain && authoredMain) {
      buildAuthoredScreen(authoredMain, true);
    } else if (rig.ledWall.enabled && wall.height > 0) {
      const firstWallChild = this.rigGroup.children.length;
      const { y: wallY, z: wallZ } = wall;
      const ledMat = this.createLedMaterial(wall, !!rig.ledWall.cabinets);
      const cabinetMetadata = (face: LedSurface) => rig.ledWall.cabinets ? {
        cabinetGrid: [face.columns, face.rows], canvasPixels: [face.pixelsWide, face.pixelsHigh],
      } : {};
      this.ledWallMats.push(ledMat);

      let wallGeo: THREE.BufferGeometry;
      if (rig.ledWall.curved) {
        // Gentle arena concave curve wrapping the upstage!
        // Keep the rack on the rear of the deck, behind the upstage truss.
        const radius = wall.width * 6;
        const thetaLen = wall.width / radius;
        wallGeo = new THREE.CylinderGeometry(
          radius,
          radius,
          wall.height,
          36,
          1,
          true,
          Math.PI - thetaLen / 2,
          thetaLen
        );
        // Flip UVs horizontally so text reads left-to-right from audience
        const uv = wallGeo.attributes.uv;
        for (let i = 0; i < uv.count; i++) {
          uv.setX(i, 1 - uv.getX(i));
        }
        const wallMesh = withExportRole(new THREE.Mesh(wallGeo, ledMat), 'stage');
        wallMesh.material.side = THREE.BackSide;
        wallMesh.name = 'Curved LED wall';
        Object.assign(wallMesh.userData, cabinetMetadata(wall));
        wallMesh.position.set(wall.x, wallY, wallZ + radius);
        this.rigGroup.add(wallMesh);
        this.overheadScreen = wallMesh;

        // A closed annular section forms the dark back, narrow bezel and end caps.
        const profile = new THREE.Shape();
        const halfArc = thetaLen / 2 + 0.10 / radius;
        const start = Math.PI / 2 - halfArc;
        const end = Math.PI / 2 + halfArc;
        profile.absarc(0, 0, radius + 0.035, start, end, false);
        profile.absarc(0, 0, radius + 0.29, end, start, true);
        profile.closePath();
        const housing = withExportRole(new THREE.Mesh(new THREE.ExtrudeGeometry(profile, {
          depth: wall.height + 0.20, bevelEnabled: false, curveSegments: 36,
        }), this.mats.darkSteel), 'stage');
        housing.rotation.x = -Math.PI / 2;
        housing.name = 'Curved LED wall housing';
        housing.position.set(wall.x, wallY - wall.height / 2 - 0.10, wallMesh.position.z);
        this.rigGroup.add(housing);
      } else {
        wallGeo = new THREE.PlaneGeometry(wall.width, wall.height);
        const wallMesh = withExportRole(new THREE.Mesh(wallGeo, ledMat), 'stage');
        wallMesh.position.set(wall.x, wallY, wallZ);
        wallMesh.name = 'LED wall';
        Object.assign(wallMesh.userData, cabinetMetadata(wall));
        this.rigGroup.add(wallMesh);
        this.overheadScreen = wallMesh;
        if (this.xrShowLighting && !this.signalTower) {
          this.ledWallGlowParams = [wall.x, wallY, wallZ, 0, wall.width, wall.height];
          this.ledWallGlow?.place(wall.x, wallY, wallZ, 0, wall.width, wall.height);
        }

        if (rig.ledWall.cabinets) {
          const backs = this.createLedCabinetBacks(wall, -0.01);
          if (backs) {
            backs.position.set(wall.x, wallY, wallZ);
            this.rigGroup.add(backs);
          }
          // Slim structural spine behind instanced LED cabinets
          const spine = withExportRole(new THREE.Mesh(
            new THREE.BoxGeometry(wall.width + 0.14, wall.height + 0.14, 0.06),
            this.mats.darkSteel,
          ), 'stage');
          spine.position.set(wall.x, wallY, wallZ - 0.13);
          spine.name = 'LED wall housing';
          this.rigGroup.add(spine);
        } else {
          // Dark rear structural frame behind flat LED wall
          const frame = withExportRole(new THREE.Mesh(
            new THREE.BoxGeometry(wall.width + 0.5, wall.height + 0.5, 0.35),
            this.mats.darkSteel
          ), 'stage');
          frame.position.set(wall.x, wallY, wallZ - 0.22);
          frame.name = 'LED wall housing';
          this.rigGroup.add(frame);
        }
      }

      // Optional Side IMAG Wings flanking the main stage
      if (wall.wing.width > 0) {
        const { width: wingW, height: wingH } = wall.wing;
        const wingMat = this.createLedMaterial(wall.wing, !!rig.ledWall.cabinets);
        wingMat.uniforms.uTextRegion.value = 0.5;
        this.ledWallMats.push(wingMat);
        this.sideCamWing = wingMat;

        for (const side of [-1, 1] as const) {
          const wingPose = stockWingPose(rig, side);
          if (!wingPose) continue;
          const wingGroup = new THREE.Group();
          wingGroup.name = `LED wing — audience ${side < 0 ? 'left' : 'right'}`;
          wingGroup.userData = cabinetMetadata(wall.wing);
          const screen = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(wingW, wingH), wingMat), 'stage');
          const backing = withExportRole(new THREE.Mesh(
            new THREE.BoxGeometry(wingW + (rig.ledWall.cabinets ? 0.12 : 0.3), wingH + (rig.ledWall.cabinets ? 0.12 : 0.3), rig.ledWall.cabinets ? 0.06 : 0.26),
            this.mats.darkSteel
          ), 'stage');
          backing.position.z = rig.ledWall.cabinets ? -0.13 : -0.16;
          wingGroup.add(screen, backing);
          if (rig.ledWall.cabinets) {
            const wingBacks = this.createLedCabinetBacks(wall.wing, -0.01);
            if (wingBacks) wingGroup.add(wingBacks);
          }
          wingGroup.position.set(wingPose.x, wingPose.y, wingPose.z);
          wingGroup.rotation.y = wingPose.yawRad;
          this.rigGroup.add(wingGroup);
        }
      }
      for (const child of this.rigGroup.children.slice(firstWallChild)) this.organizationRoots.set(child, 'wall:main-led');
    }

    if (this.liveScreenTexture) this.bindScreenTexture();

    // 4. Overhead Truss Pods + Kinetic Chain Hoist Motors + Mounted Fixtures
    let globalMovingIndex = 0;
    let globalLaserIndex = 0;
    let globalStrobeIndex = 0;

    const spans = stage?.layout?.trusses ?? [];
    const linkedSpanIds = linkedLayoutIds(spans);
    const legacySpanKeys = new Map<string, string>();
    let spanPodIndex = stage?.layout?.replace ? 0 : sourceRig.trussPods.length;
    for (const [index, span] of spans.entries()) {
      if (span.x === span.endX && span.z === span.endZ) continue;
      const pod = rig.trussPods[spanPodIndex++];
      if (!span.id) legacySpanKeys.set(pod.id, 'span:' + linkedSpanIds[index]);
    }
    rig.trussPods.forEach((pod) => {
      const podGroup = new THREE.Group();
      podGroup.name = pod.name;
      podGroup.userData = { kind: 'truss', id: pod.id, shape: pod.shape };
      podGroup.position.set(pod.x, pod.baseY, pod.z);
      podGroup.rotation.y = pod.rotationY;

      const fixtureCount = pod.fixtures.reduce((count, group) => count + group.count, 0);
      const built = buildTrussGeometry(
        pod.shape,
        pod.width,
        this.mats,
        pod.path,
        fixtureCount,
        pod.trussProfileId,
        pod.hoistCount,
      );
      built.group.name = 'Truss structure';
      freezeLocalTransforms(built.group);
      podGroup.add(built.group);
      const organizationKey = trussOrganizationKey(pod.id, stage?.layout, sourceRig);
      const legacySpanKey = legacySpanKeys.get(pod.id);
      this.organizationRoots.set(built.group, organizationKey);
      if (legacySpanKey) this.linkedLegacyRoots.set(built.group, legacySpanKey);

      // Attach CM Lodestar / Kinesys Chain Hoist Motors at every anchor point
      const hoists: { anchorLocal: THREE.Vector3; chainMesh: THREE.Mesh; root: THREE.Group }[] = [];
      for (const anchor of built.anchorPoints) {
        const hoist = createChainHoistUnit(this.mats);
        hoist.root.name = `Chain hoist ${hoists.length + 1}`;
        hoist.root.position.copy(anchor);
        podGroup.add(hoist.root);
        this.organizationRoots.set(hoist.root, organizationKey);
        if (legacySpanKey) this.linkedLegacyRoots.set(hoist.root, legacySpanKey);
        hoists.push({ anchorLocal: anchor.clone(), chainMesh: hoist.chainMesh, root: hoist.root });
      }

      const movingOptics = new Map(pod.fixtures
        .filter((group) => group.type === 'beam' || group.type === 'wash')
        .map((group) => [group, resolveMovingFixtureOptics(group)] as const));
      const scope = fixtureScope(pod.id);
      hungFixtureMounts(pod, built.mountSlots).forEach(({ group: fg, index: i, position, yaw, authored }) => {
        const patchUnit = patch.unitFor(fg, i, scope)!;
        const { effectiveStart: start, width, universe, unitId, groupKey } = patchUnit;
        const buffer = this.simulatedDmxBuffer(universe);
        const physBuffer = this.physicalDmxBuffer(universe);
        const physicalClass = classifyPhysicalGroup({ ...fg, dmxUniverse: universe });
        if (fg.type === 'beam' || fg.type === 'wash') {
          const lateral = position.x * Math.cos(pod.rotationY) + position.z * Math.sin(pod.rotationY);
          const inst = this.createMovingFixture(
            fg.type,
            fg.type,
            false,
            globalMovingIndex++,
            lateral / Math.max(2, pod.width / 2),
            universe,
            start,
            width,
            physicalClass,
            movingOptics.get(fg)!,
            fg.catalogId,
            {
              unitId,
              groupKey,
              fixtureNumber: globalMovingIndex,
              groupId: fg.id,
              podId: pod.id,
              positionName: pod.name,
              label: patchUnit.label ?? `${pod.name} · ${fg.modelName} #${i + 1}`,
              focusMarkId: patchUnit.focusMarkId,
              modelName: fg.modelName,
            },
          );
          inst.root.position.copy(position);
          inst.root.rotation.y = yaw;
          inst.mountYaw = pod.rotationY + yaw;
          podGroup.add(nameFixtureUnit(inst.root, fg, patchUnit));
          this.movingFixtures.push(inst);
          this.trackGdtfTarget(patchUnit, fg, inst, true);
        } else if (fg.type === 'laser') {
          const laser = this.createLaserProjector(
            laserProjectorKeys(pod.id, fg, i), globalLaserIndex++,
            false,
            universe,
            start,
            width,
            physicalClass,
            fg.catalogId,
            fg.dmxMode
          );
          const drop = (laser.root.userData.mountOffsetY as number | undefined) ?? 0.22;
          laser.root.position.set(position.x, position.y - drop, position.z);
          laser.root.rotation.y = yaw;
          if (authored) laser.root.translateZ(0.12);
          else laser.root.position.z += 0.12;
          podGroup.add(nameFixtureUnit(laser.root, fg, patchUnit));
          this.laserUnits.push(laser);
          this.trackGdtfTarget(patchUnit, fg, laser, false);
        } else if (fg.type === 'strobe') {
          const st = this.createStrobeBar(globalStrobeIndex++, fg.catalogId);
          const drop = (st.mesh.userData.mountOffsetY as number | undefined) ?? 0.20;
          st.mesh.position.copy(position);
          st.mesh.rotation.y = yaw;
          st.mesh.translateY(-drop).translateZ(0.24);
          podGroup.add(nameFixtureUnit(st.mesh, fg, patchUnit));
          const strobe: StrobeInstance = {
            root: st.mesh,
            lensMat: st.lensMat,
            index: st.index,
            unitKey: `strobe:${st.index}`,
            catalogId: fg.catalogId,
            localCells: st.localCells,
            localCellKeys: st.localCells.map((cell) => `strobe:${st.index}:${cell.cellIndex}`),
            faceDepthZ: st.faceDepthZ,
            buffer,
            physBuffer,
            start,
            width,
            physicalClass,
          };
          this.strobes.push(strobe);
          this.trackGdtfTarget(patchUnit, fg, strobe, true);
        } else if (fg.type === 'blinder') {
          const bl = this.createBlinderBank(fg.catalogId);
          const drop = (bl.group.userData.mountOffsetY as number | undefined) ?? 0.28;
          bl.group.position.copy(position);
          bl.group.rotation.y = yaw;
          bl.group.translateY(-drop).translateZ(0.28);
          podGroup.add(nameFixtureUnit(bl.group, fg, patchUnit));
          const blinder = { root: bl.group, lensMat: bl.lensMat, lenses: bl.lenses, binding: resolveBlinderPreviewBinding(fg, patchUnit),
            buffer, physBuffer, start, width, physicalClass };
          this.blinders.push(blinder);
          this.trackGdtfTarget(patchUnit, fg, blinder, true);
        }
      });

      this.rigGroup.add(podGroup);
      this.trussPods.push({
        config: pod,
        group: podGroup,
        currentY: pod.baseY,
        currentTiltZ: 0,
        currentTiltX: 0,
        hoists,
      });
    });

    // 5. Floor FX Hardware (Smoke Machines, Hazers, CO2 Cannons, Floor Lasers & Floor Beams)
    this.particleEmitters = [];

    for (const fx of rig.floorFx) {
      const movingOptics = fx.type === 'floor_beam' ? resolveMovingFixtureOptics(fx) : undefined;
      for (let i = 0; i < fx.count; i++) {
        const { x: px, y: py, z: pz, yaw } = floorFixturePose(rig, fx, i);

        const patchUnit = patch.unitFor(fx, i, FLOOR_FIXTURE_SCOPE)!;
        const { effectiveStart: start, width, universe, unitId, groupKey } = patchUnit;
        const physicalClass = classifyPhysicalGroup({ ...fx, dmxUniverse: universe });
        if (fx.type === 'co2' || fx.type === 'smoke' || fx.type === 'hazer') {
          const atmosphere = {
            type: fx.type,
            start,
            width,
            buffer: this.simulatedDmxBuffer(universe),
            physBuffer: this.physicalDmxBuffer(universe),
            physicalClass,
          };
          if (start) this.atmosphereDmx.push(atmosphere);
          this.trackGdtfTarget(patchUnit, fx, atmosphere, false);
        }
        if (fx.type === 'co2') {
          const jet = this.createCo2JetUnit(fx.catalogId);
          jet.position.set(px, py, pz);
          jet.rotation.y = yaw;
          this.rigGroup.add(nameFixtureUnit(jet, fx, patchUnit));
          this.particleEmitters.push({ type: 'co2', position: new THREE.Vector3(px, py + 0.38, pz), key: 'fixture:' + unitId });
        } else if (fx.type === 'smoke') {
          const sm = this.createSmokeMachineUnit(fx.catalogId);
          sm.position.set(px, py, pz);
          sm.rotation.y = yaw;
          this.rigGroup.add(nameFixtureUnit(sm, fx, patchUnit));
          this.particleEmitters.push({ type: 'smoke', position: new THREE.Vector3(px, py + 0.32, pz), key: 'fixture:' + unitId });
        } else if (fx.type === 'hazer') {
          const hz = this.createHazerUnit(fx.catalogId);
          hz.position.set(px, py, pz);
          hz.rotation.y = yaw;
          this.rigGroup.add(nameFixtureUnit(hz, fx, patchUnit));
        } else if (fx.type === 'floor_laser') {
          const fl = this.createLaserProjector(
            laserProjectorKeys(null, fx, i), globalLaserIndex++,
            true,
            universe,
            start,
            width,
            physicalClass,
            fx.catalogId,
            fx.dmxMode
          );
          const halfH = (fl.root.userData.bodyHeight as number | undefined ?? 0.28) / 2 + 0.02;
          fl.root.position.set(px, py + halfH, pz);
          fl.root.rotation.y = yaw;
          this.rigGroup.add(nameFixtureUnit(fl.root, fx, patchUnit));
          this.laserUnits.push(fl);
          this.trackGdtfTarget(patchUnit, fx, fl, false);
        } else if (fx.type === 'floor_beam') {
          const fb = this.createMovingFixture(
            'beam',
            'floor_beam',
            true,
            globalMovingIndex++,
            px / Math.max(2, rig.stageWidth / 2),
            universe,
            start,
            width,
            physicalClass,
            movingOptics!,
            fx.catalogId,
            {
              unitId,
              groupKey,
              fixtureNumber: globalMovingIndex,
              groupId: fx.id,
              podId: null,
              positionName: 'Stage floor',
              label: patchUnit.label ?? `Floor · ${fx.modelName} #${i + 1}`,
              focusMarkId: patchUnit.focusMarkId,
              modelName: fx.modelName,
            },
          );
          fb.root.position.set(px, py, pz);
          fb.root.rotation.y = yaw;
          fb.mountYaw = yaw;
          this.rigGroup.add(nameFixtureUnit(fb.root, fx, patchUnit));
          this.movingFixtures.push(fb);
          this.trackGdtfTarget(patchUnit, fx, fb, true);
        }
      }
    }

    this.rigGroup.traverse(object => {
      const unitId: unknown = object.userData.unitId;
      if (typeof unitId === 'string') this.organizationRoots.set(object, 'fixture:' + unitId);
    });
    this.applyOrganizationView(true);
    this.syncDeckDetail(false);
    this.initializeFixtureFocus();
    this.boundFixtureProxies.fill(null);
    this.reconcileGdtfPreview();
    this.reconcileBlinderPreview();
    this.demoRigCaps = computeDemoRigCapabilities(rig);
    this.assignOpeningGroups(rig.stageWidth);
    this.laserSpeedPhaseOffsets = new Array(this.laserUnits.length).fill(0);
    this.laserRotPhaseOffsets = new Array(this.laserUnits.length).fill(0);
    if (this.activeIldaClip) this.attachIldaToLaserUnits();
    this.rebuildBeamPools(false);
    this.spillFluxGain = this.movingFixtures.reduce((total, fx) => total + fx.optics.fluxRatio, 0)
      / Math.max(1, this.movingFixtures.length);
    if ((old && old.venue !== rig.venue) || this.fitCameraOnResize || this.activeView === 'pa_closeup') {
      this.setCameraPreset(this.activeView);
    }
    // Prepare exclusive blade/cone assignment before rebuilding the rig batcher, and kick off
    // lazy Pixel FX + Curtain Blade preload whenever the rig contains multi-cell fixtures.
    this.syncCurtainBladeMode(false);
    // A new rig starts with its still parts joined, even if a moved part had split the last one.
    if (this.batcher && this.xrShowLighting) this.batcher.mergeStage = true;
    this.batcher?.rebuild(this.rigGroup);
    if (!this.webXrLease) this.modelCache.gear?.setTargets(this.movingFixtures);
    if (
      this.movingFixtures.some((fx) => fx.localCells.length > 0) ||
      this.strobes.some((st) => st.localCells.length > 0)
    ) {
      void this.preloadPixelFxSystems();
    }
    this.setLinkedSelection(this.linkedSelection);
    this.applyNeonLayout(rig);
    this.neonFrame.setPalette(this.currentState.primaryColor, this.currentState.accentColor);
    this.neonFrame.setPolicy(this.renderSettings.lookNeonFrame, this.renderSettings.trueColour);
    if (this.crowdLighting?.isActive()) {
      this.syncCrowdLightingFromCommittedState();
    }
    this.syncQualityPresentation();
    this.syncStageAv();
    } finally {
      this.modelCache.endRebuild();
    }
  }

  private fixtureFocusAngles(fixture: MovingFixtureInstance, focus: Vec3) {
    const local = fixture.root.worldToLocal(this.focusLocal.set(focus.x, focus.y, focus.z));
    return fixture.motion === 'tilt'
      ? { pan: 0, tilt: aimTiltOnly(local, fixture.isFloor, fixture.pivotY) }
      : aimAngles(local, fixture.isFloor, fixture.currentPan, fixture.currentTilt, fixture.pivotY);
  }

  private initializeFixtureFocus() {
    const focusFor = (type: 'beam' | 'wash') => {
      const look = headLook(this.currentState, type);
      return look.focusMarkId ? lookFocusPoint(this.getFocusMarks(), look) : null;
    };
    const explicitFocus = { beam: focusFor('beam'), wash: focusFor('wash') };
    // New mounts should already point at their focus when the rebuilt rig becomes visible.
    for (const fixture of this.movingFixtures) {
      const focus = explicitFocus[fixture.type] ?? fixture.defaultFocus;
      if (!focus) continue;
      const { pan, tilt } = this.fixtureFocusAngles(fixture, focus);
      fixture.yoke.rotation.y = fixture.currentPan = reachablePan(pan, fixture.currentPan);
      fixture.head.rotation.x = fixture.currentTilt = tilt;
      if (fixture.headMotion) syncHeadMotionPose(fixture.headMotion, fixture.currentPan, fixture.currentTilt);
    }
  }

  private assignOpeningGroups(stageWidth: number) {
    // Choose the first two lanterns by mounting position so custom patches keep their symmetry.
    const fixtures = this.movingFixtures.map(fx => ({ fx, at: fx.root.getWorldPosition(new THREE.Vector3()) }));
    const beams = fixtures.filter(({ fx }) => fx.type === 'beam');
    const overhead = beams.filter(({ fx }) => !fx.isFloor);
    const candidates = [...(overhead.length >= 2 ? overhead : beams.length ? beams : fixtures)];
    const upstage = Math.min(...candidates.map(({ at }) => at.z));
    const pair = new Set<MovingFixtureInstance>();
    for (const side of [-1, 1]) {
      const targetX = side * stageWidth * 0.20;
      const distance = (at: THREE.Vector3) => 3 * Math.abs(at.z - upstage) + Math.abs(at.x - targetX);
      candidates.sort((a, b) => distance(a.at) - distance(b.at));
      const next = candidates.shift();
      if (next) {
        next.fx.openingStep = DEMO_BLACKOUT_STEPS;
        pair.add(next.fx);
      }
    }
    for (const type of ['beam', 'wash'] as const) {
      const rest = fixtures.filter(({ fx }) => fx.type === type && !pair.has(fx));
      rest.sort((a, b) => a.at.z - b.at.z || Math.abs(a.at.x) - Math.abs(b.at.x));
      const start = type === 'beam' ? 64 : 96;
      const span = type === 'beam' ? 40 : 16;
      const lastPair = Math.max(1, Math.floor((rest.length - 1) / 2));
      rest.forEach(({ fx }, i) => { fx.openingStep = start + span * Math.floor(i / 2) / lastPair; });
    }

    // Assign stage-space symmetric pair ranks per fixture family so incremental ACL/solo
    // escalation (2 -> 4 -> 6 -> 8 -> 16 -> held -> full) works identically on any rig.
    const ranked = computeDemoPairRanks(fixtures.map(({ fx, at }) => ({
      type: fx.type,
      isFloor: fx.isFloor,
      worldX: at.x,
      worldZ: at.z,
      isOpener: pair.has(fx),
    })));
    for (let i = 0; i < fixtures.length; i++) {
      fixtures[i].fx.pairRank = ranked[i].pairRank;
      fixtures[i].fx.familyPairCount = ranked[i].familyPairCount;
    }
  }

  private createLedMaterial(surface: LedSurface, useCabinets: boolean): THREE.ShaderMaterial {
    const material = new THREE.ShaderMaterial({
      name: LED_DISPLAY_MATERIAL_NAME,
      clipping: true,
      fog: true,
      defines: this.renderSettings.ledAngularResponse ? { [LED_ANGULAR_DEFINE]: 1 } : {},
      vertexShader: LED_WALL_VERT,
      fragmentShader: LED_WALL_FRAG,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uTime: { value: 0 },
        uPhaseOffset: { value: 0 },
        uMode: { value: 0 },
        uBrightness: { value: 0.85 },
        uEmissiveGain: { value: this.getEffectiveLedEmissiveGain() },
        uSpeed: { value: 0.5 },
        uColorA: { value: new THREE.Color(0x00f0ff) },
        uColorB: { value: new THREE.Color(0xff00aa) },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uHigh: { value: 0 },
        uBeatPulse: { value: 0 },
        uCustomTex: { value: this.customTex ?? this.missingScreenTex ?? this.textTex },
        uTextTex: { value: this.textTex },
        uTextRegion: { value: 0 },
        uHasCustom: { value: (this.customTex || this.missingScreenTex) ? 1 : 0 },
        uCustomTexDecode: {
          value: (
            this.customTex && this.customVideoEl &&
            resolveEffectiveLookOutput(this.renderSettings, this.renderTier, this.prefersReducedMotion).videoSrgbDecode
          ) ? 1.0 : 0.0,
        },
        uFlashLimited: { value: this.effectiveFullRateStrobe ? 0.0 : 1.0 },
        uAspect: { value: surface.width / surface.height },
        uCanvasPixels: { value: new THREE.Vector2(surface.pixelsWide, surface.pixelsHigh) },
        uCabinetGrid: { value: new THREE.Vector2(surface.columns, surface.rows) },
        uPixelSnap: { value: useCabinets },
      },
    });
    this.allLedMaterials.push(material);
    return material;
  }

  private createLedCabinetBacks(surface: LedSurface, zOffset: number): THREE.InstancedMesh | null {
    // Every headset seat faces the front of the walls, and the housing box still closes the back.
    if (this.xrShowLighting) return null;
    const cols = surface.columns;
    const rows = surface.rows;
    const count = cols * rows;
    if (count <= 0 || count > 4096) return null;
    const tileW = surface.width / cols;
    const tileH = surface.height / rows;
    if (tileW <= 0.02 || tileH <= 0.02) return null;

    const backGeo = this.modelCache.getLedCabinetBack(tileW, tileH);
    const mesh = withExportRole(new THREE.InstancedMesh(backGeo, this.mats.hardwareBody, count), 'stage');
    mesh.name = 'LED cabinet backs';
    Object.assign(mesh.userData, { kind: 'ledCabinetBacks', columns: cols, rows });
    const matrix = new THREE.Matrix4();
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      const cy = -surface.height / 2 + (r + 0.5) * tileH;
      for (let c = 0; c < cols; c++) {
        const cx = -surface.width / 2 + (c + 0.5) * tileW;
        matrix.makeTranslation(cx, cy, zOffset);
        mesh.setMatrixAt(idx++, matrix);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    return mesh;
  }

  private createMovingFixture(
    type: 'beam' | 'wash',
    hardwareType: 'beam' | 'wash' | 'floor_beam',
    isFloor: boolean,
    index: number,
    fanPosition: number,
    dmxUniverse: LogicalDmxUniverse,
    dmxStart: number,
    dmxWidth: number,
    physicalClass: PhysicalGroupClassification,
    opticalSetup: ReturnType<typeof resolveMovingFixtureOptics>,
    catalogId?: string,
    meta?: {
      unitId: string;
      groupKey: string;
      fixtureNumber: number;
      groupId: string;
      podId: string | null;
      positionName: string;
      label: string;
      focusMarkId?: string;
      modelName: string;
    },
  ): MovingFixtureInstance {
    const root = new THREE.Group();
    const dir = isFloor ? 1 : -1;
    const parts = this.modelCache.getMoving(hardwareType, catalogId, isFloor);
    root.userData.pivotY = parts.spec.pivotY;
    root.userData.motion = parts.spec.motion;

    // Base housing + separate clamp (hung) or rubber feet (floor).
    // Both originals stay in the scene graph for GLB export & unbatched parity; RenderBatcher
    // instances their shared compound geometry as one draw per model type.
    const base = withExportRole(new THREE.Mesh(parts.baseGeo, this.mats.hardwareBody), 'stage');
    base.name = 'Base housing';
    const mount = withExportRole(new THREE.Mesh(parts.mountGeo, this.mats.hardwareBody), 'stage');
    mount.name = isFloor ? 'Rubber feet' : 'Truss clamp';
    registerCompoundBatch(base, mount, parts.baseMountGeo);
    root.add(base, mount);

    // Pan Yoke
    const yoke = new THREE.Group();
    yoke.name = 'Pan yoke';
    yoke.position.y = dir * parts.yokeY;
    root.add(yoke);

    const yokeMesh = withExportRole(new THREE.Mesh(parts.yokeGeo, this.mats.hardwareBody), 'stage');
    yokeMesh.name = 'Yoke arms';
    yoke.add(yokeMesh);

    // Tilt Head (origin sits strictly on the tilt axis at dir * parts.spec.pivotY from root)
    const head = new THREE.Group();
    head.name = 'Tilt head';
    head.position.y = dir * parts.headY;
    yoke.add(head);

    const headBody = withExportRole(new THREE.Mesh(parts.headGeo, this.mats.hardwareBody), 'stage');
    headBody.name = 'Head housing';
    const headGlass = withExportRole(new THREE.Mesh(parts.glassGeo, this.mats.hardwareGlass), 'stage');
    headGlass.name = 'Lens bezel';
    head.add(headBody, headGlass);

    // Per-fixture glowing optical lens on emission end (never shared across units)
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    const lensGeo = parts.lensShape.kind === 'rect'
      ? new THREE.PlaneGeometry(parts.lensShape.width, parts.lensShape.height)
      : new THREE.CircleGeometry(parts.lensShape.radius, 16);
    const lens = withExportRole(new THREE.Mesh(lensGeo, lensMat), 'stage');
    lens.name = 'Optical lens';
    lens.position.y = dir * (parts.lensOffsetY + 0.005);
    lens.rotation.x = isFloor ? -Math.PI / 2 : Math.PI / 2;
    head.add(lens);

    // Volumetric Light Cone (origin right at lens face, extending along `dir * Y`)
    const { optics, calibration } = opticalSetup;
    const beamLen = optics.length;
    const frustum = calibration && parts.lensShape.kind === 'circle'
      ? evaluateCalibratedZoom(calibration, optics, 0, createCalibratedFrustum(optics, parts.lensShape.radius))
      : undefined;
    const topR = frustum?.nearRadius ?? optics.nearRadius;
    const baseBotR = frustum && calibration ? topR + beamLen * calibration.wideSlope : optics.farRadius;
    const widestCutoffSlope = !frustum && catalogId
      ? this.opticsDirector.resolveWidestAerialCutoffSlopeSync(catalogId, type)
      : null;
    const botR = widestCutoffSlope !== null
      ? Math.max(baseBotR, topR + beamLen * Math.min(2.2, widestCutoffSlope))
      : baseBotR;
    const aerialSupport = { nearRadius: topR, farRadius: botR, length: beamLen };
    const beamGeo = new THREE.CylinderGeometry(
      isFloor ? botR : topR,
      isFloor ? topR : botR,
      beamLen,
      20,
      1,
      true
    );
    // Shift so aperture sits on the lens face and beam shoots along `dir * Y`
    beamGeo.translate(0, dir * (beamLen / 2 + parts.lensOffsetY), 0);
    if (frustum) {
      // RenderBatcher copies this local envelope before either shader narrows the cone.
      beamGeo.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(0, dir * (beamLen / 2 + parts.lensOffsetY), 0),
        Math.hypot(beamLen / 2, botR) + 1e-5, // Include float32 ring rounding.
      );
    }
    if (isFloor) {
      // Flip uv.y so uv.y = 1 is ALWAYS at lens aperture for shader consistency!
      const uv = beamGeo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setY(i, 1 - uv.getY(i));
      }
    }

    const unitId = meta?.unitId ?? `head:${index}`;
    const cellFaceW = parts.lensShape.kind === 'rect' ? parts.lensShape.width : parts.lensShape.radius * 2;
    const cellFaceH = parts.lensShape.kind === 'rect' ? parts.lensShape.height : parts.lensShape.radius * 2;
    const localCells = buildLocalCellLayout(catalogId, cellFaceW, cellFaceH);
    const localCellKeys = localCells.map((cell) => `${unitId}:${cell.cellIndex}`);
    const isCurtainBar = catalogId === 'glp-impression-x4-bar-20' || catalogId === 'chauvet-colorado-pxl-bar-16';

    const prismTopology = resolvePrismTopology(hardwareType, catalogId);
    const beamMat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: VOLUMETRIC_BEAM_VERT,
      fragmentShader: VOLUMETRIC_BEAM_FRAG,
      defines: { DECK_COUNT: this.beamDecks.uDeckRects.value.length },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      uniforms: {
        uLensOffset: { value: parts.lensOffsetY },
        uEndRadiusDelta: { value: frustum?.endRadiusDelta ?? 0 },
        uColor: { value: new THREE.Color(0x00f0ff) },
        uIntensity: { value: 0.8 },
        uHaze: { value: 0.78 },
        uTime: { value: 0 },
        uPrism: { value: 0 },
        uPrismTopology: { value: prismTopology },
        uSoftness: { value: type === 'wash' ? 2.4 : 1.55 },
        uSeed: { value: index * 0.731 },
        uFloorY: { value: 0 },
        ...this.beamDecks,
        uBackWallPlane: { value: this.beamBackWallPlane },
        uScrimCenter: { value: this.opticsDirector.beamScrimCenter },
        uScrimNormalT: { value: this.opticsDirector.beamScrimNormalT },
        uScrimRightHW: { value: this.opticsDirector.beamScrimRightHW },
        uScrimUpHH: { value: this.opticsDirector.beamScrimUpHH },
        uGobo: { value: new THREE.Vector4(0, 0, 0, 0) },
        uOptic: { value: new THREE.Vector4(0, 0, 2, 0) },
        uZones: { value: new THREE.Vector4(1, 1, 1, 1) },
        uCells0: { value: new THREE.Vector4(0, 0, 0, 0) },
        uCells1: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
    });
    if (this.renderTier !== 'low' || localCells.length > 0) {
      attachBeamFieldProfileHook(beamMat);
    }
    if (this.opticsDirector.isGoboActive()) {
      this.opticsDirector.applyGoboDefinesToBeamMaterial(beamMat);
    }
    beamMat.userData.instancedVariant = VOLUMETRIC_BEAM_VARIANT;
    beamMat.userData.roundBeamVolume = parts.lensShape.kind === 'circle' && !isCurtainBar;

    const beamMesh = withExportRole(new THREE.Mesh(beamGeo, beamMat), 'preview');
    beamMesh.userData.lensOffsetY = parts.lensOffsetY;
    beamMesh.frustumCulled = false;
    head.add(beamMesh);

    for (const part of [base, mount, yokeMesh, headBody, headGlass, lens]) {
      freezeLocalTransforms(part);
    }

    return {
      unitId,
      groupKey: meta?.groupKey ?? unitId,
      fixtureNumber: meta?.fixtureNumber ?? index + 1,
      groupId: meta?.groupId ?? `group:${index}`,
      podId: meta?.podId ?? null,
      positionName: meta?.positionName ?? (isFloor ? 'Stage floor' : 'Truss'),
      label: meta?.label ?? `${type} #${index + 1}`,
      defaultFocus: meta?.focusMarkId ? fixtureDefaultFocus(this.getFocusMarks(), meta.focusMarkId) : null,
      modelName: meta?.modelName ?? type,
      catalogId,
      localCells,
      localCellKeys,
      type,
      opticalSetup,
      optics,
      frustum,
      aerialSupport,
      beamProfileCache: {
        loaded: false,
        zoomQ: -1,
        authoredQ: -1,
        legacyQ: -1,
        beamRatio: 0,
        fieldRatio: 0,
        exponent: 2,
        cutoffSlope: 0,
        active: false,
      },
      prismTopology,
      squareLawPreviewDimmer: usesSquareLawPreviewDimmer(hardwareType, catalogId),
      isCurtainBar,
      barWidthM: Math.max(0.35, cellFaceW),
      useCurtainBlade: false,
      lensOffsetY: parts.lensOffsetY,
      appliedDimmer: 0,
      lastZoomScale: 1,
      lastPoolIntensity: 0,
      lastPreviewIntensity: 0,
      lastPreviewR: 0,
      lastPreviewG: 0,
      lastPreviewB: 0,
      lastWorldX: 0,
      lastWorldY: 8.5,
      lastWorldZ: 0,
      lastAimX: 0,
      lastAimY: isFloor ? 1 : -1,
      lastAimZ: 0,
      isFloor,
      index,
      fanPosition,
      openingStep: DEMO_BLACKOUT_STEPS,
      pairRank: 0,
      familyPairCount: 1,
      directedDimmer: 0,
      pivotY: parts.spec.pivotY,
      motion: parts.spec.motion,
      gear: { parts, isFloor, base, mount, yoke: yokeMesh, head: headBody },
      root,
      yoke,
      head,
      lensMat,
      beamMesh,
      beamMat,
      mountYaw: 0,
      currentPan: 0,
      currentTilt: 0,
      headMotion: createHeadMotionState(0, 0),
      dmxUniverse,
      dmxStart,
      dmxWidth,
      physicalClass,
      previewRgbGov: getOrCreatePreviewFixtureGov(this.previewFlashState, unitId),
      physRgbGov: getOrCreateUnitRgbGov(this.audioModState, unitId),
    };
  }

  private laserShape(segments: LaserResolution) {
    let shapes = this.laserShapes.get(segments);
    if (!shapes) {
      shapes = laserGeometry(segments);
      this.laserShapes.set(segments, shapes);
      this.laserShapeGeometries.add(shapes.sheet);
      this.laserShapeGeometries.add(shapes.cone);
    }
    return shapes;
  }

  private createLaserProjector(
    { key, ordinalKey }: ReturnType<typeof laserProjectorKeys>,
    index: number,
    isFloor: boolean,
    dmxUniverse: LogicalDmxUniverse,
    dmxStart: number,
    dmxWidth: number,
    physicalClass: PhysicalGroupClassification,
    catalogId?: string,
    dmxMode?: string
  ): LaserUnitInstance {
    if (key !== ordinalKey) this.laserProjectorAliases.set(ordinalKey, key);
    const entry = getCatalogEntry(catalogId);
    const laserSpec = entry?.laser;
    const singleColor = laserSpec?.colorType === 'single'
      ? new THREE.Color(laserSpec.singleColorHex ?? '#00ff3c')
      : undefined;
    const resolvedMode = entry ? getCatalogMode(entry, dmxMode) : undefined;
    const root = new THREE.Group();
    // Apply pitch (X) in the projector's own forward plane after yaw (Y), matching laserSafety.ts.
    root.rotation.order = 'YXZ';
    const parts = this.modelCache.getStatic(isFloor ? 'floor_laser' : 'laser', catalogId, isFloor);
    root.userData.bodyHeight = parts.spec.base.h;
    root.userData.mountOffsetY = parts.mountOffsetY;

    const body = withExportRole(new THREE.Mesh(parts.bodyGeo, this.mats.hardwareBody), 'stage');
    body.name = 'Laser chassis';
    root.add(body);
    if (parts.glassGeo) {
      const bezel = withExportRole(new THREE.Mesh(parts.glassGeo, this.mats.hardwareGlass), 'stage');
      bezel.name = 'Aperture bezel';
      root.add(bezel);
    }

    const apertureMat = new THREE.MeshBasicMaterial({ color: 0x00ff88 });
    const apertureSpec = parts.lenses[0];
    const aperture = withExportRole(new THREE.Mesh(
      new THREE.PlaneGeometry(
        apertureSpec && apertureSpec.kind === 'rect' ? apertureSpec.w : 0.16,
        apertureSpec && apertureSpec.kind === 'rect' ? apertureSpec.h : 0.055,
      ),
      apertureMat,
    ), 'stage');
    aperture.name = 'Laser aperture';
    aperture.position.set(0, 0, apertureSpec ? apertureSpec.z : 0.305);
    root.add(aperture);

    const { sheet: sheetGeo, cone: coneGeo } = this.laserShape(DEFAULT_LASER_RESOLUTION);
    const sheetMat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: LASER_SHEET_VERT,
      fragmentShader: LASER_SHEET_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      uniforms: {
        uColorA: { value: new THREE.Color(0x00f0ff) },
        uColorB: { value: new THREE.Color(0xff00aa) },
        uColorMode: { value: 1 },
        uIntensity: { value: 0.9 },
        uHaze: { value: 0.8 },
        uTime: { value: 0 },
        uPhaseOffset: { value: 0 },
        uPattern: { value: 0 },
        uBeamCount: { value: 18 },
        uSpeed: { value: 0.5 },
        uSpreadX: { value: 0.8 },
        uSpreadY: { value: 0.45 },
        uStrobe: { value: 0 },
        uAudioPulse: { value: 0 },
        uSeed: { value: index * 1.13 },
      },
    });
    const sheetMesh = withExportRole(new THREE.Mesh(sheetGeo, sheetMat), 'preview');
    sheetMesh.frustumCulled = false;
    root.add(sheetMesh);

    const makeConeMat = (seedOffset: number) =>
      new THREE.ShaderMaterial({
        clipping: true,
        vertexShader: LASER_CONE_VERT,
        fragmentShader: LASER_CONE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: {
          uColorA: { value: new THREE.Color(0x00ff66) },
          uColorB: { value: new THREE.Color(0x00aaff) },
          uColorMode: { value: 1 },
          uIntensity: { value: 0.9 },
          uHaze: { value: 0.8 },
          uTime: { value: 0 },
          uPhaseOffset: { value: 0 },
          uRotOffset: { value: 0 },
          uBeamCount: { value: 20 },
          uSpeed: { value: 0.5 },
          uSpreadX: { value: 0.78 },
          uSpreadY: { value: 0.72 },
          uRotation: { value: 0.5 },
          uStrobe: { value: 0 },
          uAudioPulse: { value: 0 },
          uSeed: { value: index * 0.91 + seedOffset },
        },
      });

    const coneMat = makeConeMat(0);
    const coneMesh = withExportRole(new THREE.Mesh(coneGeo, coneMat), 'preview');
    coneMesh.frustumCulled = false;
    coneMesh.visible = false;
    root.add(coneMesh);

    const innerConeMat = makeConeMat(3.7);
    const innerConeMesh = withExportRole(new THREE.Mesh(coneGeo, innerConeMat), 'preview');
    innerConeMesh.scale.set(0.55, 0.55, 1.0);
    innerConeMesh.frustumCulled = false;
    innerConeMesh.visible = false;
    root.add(innerConeMesh);

    return {
      key, ordinalKey,
      index,
      isFloor,
      root,
      apertureMat,
      sheetMesh,
      sheetMat,
      coneMesh,
      coneMat,
      innerConeMesh,
      innerConeMat,
      catalogId,
      dmxMode,
      laserSpec,
      singleColor,
      resolvedMode,
      dmxScratch: [],
      dmxUniverse,
      dmxStart,
      dmxWidth,
      physicalClass,
      previewLaserGov: getOrCreatePreviewLaserGov(this.previewFlashState, key),
      physRgbGov: getOrCreateUnitRgbGov(this.audioModState, `laser:${key}`),
    };
  }

  private createStrobeBar(index: number, catalogId?: string) {
    const group = new THREE.Group();
    const parts = this.modelCache.getStatic('strobe', catalogId, false);
    group.userData.mountOffsetY = parts.mountOffsetY;
    const housing = withExportRole(new THREE.Mesh(parts.bodyGeo, this.mats.hardwareBody), 'stage');
    housing.name = 'Strobe housing';
    group.add(housing);
    if (parts.glassGeo) {
      const bezel = withExportRole(new THREE.Mesh(parts.glassGeo, this.mats.hardwareGlass), 'stage');
      bezel.name = 'Strobe bezel';
      group.add(bezel);
    }
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
    for (const [i, lens] of parts.lenses.entries()) {
      if (lens.kind !== 'rect') continue;
      const tube = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(lens.w, lens.h), lensMat), 'stage');
      tube.name = i === 0 ? 'Strobe tube' : `Strobe plate ${i}`;
      tube.position.set(lens.x, lens.y, lens.z);
      group.add(tube);
    }
    const faceW = parts.spec.head.width ?? 0.42;
    const faceH = parts.spec.head.len;
    const faceDepthZ = parts.spec.head.dia * 0.5 + 0.015;
    const localCells = buildLocalCellLayout(catalogId, faceW, faceH);
    return { mesh: group, lensMat, index, localCells, faceDepthZ };
  }

  private createBlinderBank(catalogId?: string) {
    const group = new THREE.Group();
    const parts = this.modelCache.getStatic('blinder', catalogId, false);
    group.userData.mountOffsetY = parts.mountOffsetY;
    const housing = withExportRole(new THREE.Mesh(parts.bodyGeo, this.mats.hardwareBody), 'stage');
    housing.name = 'Blinder housing';
    group.add(housing);
    if (parts.glassGeo) {
      const reflectors = withExportRole(new THREE.Mesh(parts.glassGeo, this.mats.hardwareGlass), 'stage');
      reflectors.name = 'Blinder reflectors';
      group.add(reflectors);
    }
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x181208 });
    const lenses: THREE.Mesh[] = [];
    for (const [i, lens] of parts.lenses.entries()) {
      if (lens.kind !== 'circle') continue;
      const pod = withExportRole(new THREE.Mesh(new THREE.CircleGeometry(lens.r, 14), lensMat), 'stage');
      pod.name = `Blinder lamp ${i + 1}`;
      pod.position.set(lens.x, lens.y, lens.z);
      group.add(pod);
      lenses.push(pod);
    }
    return { group, lensMat, lenses };
  }

  private createCo2JetUnit(catalogId?: string): THREE.Group {
    const g = new THREE.Group();
    const parts = this.modelCache.getStatic('co2', catalogId, true);
    const mesh = withExportRole(new THREE.Mesh(parts.bodyGeo, this.mats.hardwareBody), 'stage');
    mesh.name = 'CO2 jet body';
    g.add(mesh);
    return g;
  }

  private createSmokeMachineUnit(catalogId?: string): THREE.Group {
    const g = new THREE.Group();
    const parts = this.modelCache.getStatic('smoke', catalogId, true);
    const mesh = withExportRole(new THREE.Mesh(parts.bodyGeo, this.mats.hardwareBody), 'stage');
    mesh.name = 'Fogger chassis';
    g.add(mesh);
    return g;
  }

  private createHazerUnit(catalogId?: string): THREE.Group {
    const g = new THREE.Group();
    const parts = this.modelCache.getStatic('hazer', catalogId, true);
    const mesh = withExportRole(new THREE.Mesh(parts.bodyGeo, this.mats.hardwareBody), 'stage');
    mesh.name = 'Hazer chassis';
    g.add(mesh);
    return g;
  }

  /**
   * Allocation-free laser color resolution honoring single-color diode hardware constraints.
   */
  private applyLaserColors(
    singleColor: THREE.Color | undefined,
    mode: LaserColorMode,
    primary: THREE.Color,
    accent: THREE.Color,
    colorA: string | undefined,
    colorB: string | undefined,
    a: THREE.Color,
    b: THREE.Color,
  ): 0 | 1 | 2 {
    if (singleColor) {
      a.copy(singleColor);
      b.copy(singleColor);
      return 0;
    }
    switch (mode) {
      case 'custom':
        a.set(colorA ?? DEFAULT_LASER_COLORS[0]);
        b.copy(a);
        return 0;
      case 'custom_dual':
        a.set(colorA ?? DEFAULT_LASER_COLORS[0]);
        b.set(colorB ?? DEFAULT_LASER_COLORS[1]);
        return 1;
      case 'primary': a.copy(primary); b.copy(primary); return 0;
      case 'dual': a.copy(primary); b.copy(accent); return 1;
      case 'rainbow': a.copy(primary); b.copy(accent); return 2;
      case 'cyan_magenta': a.setHex(0x00f0ff); b.setHex(0xff00aa); return 1;
      case 'emerald_gold': a.setHex(0x00ff66); b.setHex(0xffcc00); return 1;
      case 'crimson_ice': a.setHex(0xff0044); b.setHex(0x55d8ff); return 1;
    }
  }

  public isContextLost(): boolean {
    const gl = this.renderer?.getContext?.();
    const glLost = typeof gl?.isContextLost === 'function' ? gl.isContextLost() : false;
    return this.contextLost || glLost;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public setPreviewFramesPausedForTest(paused: boolean) {
    if (this.dmxFrameListener || this.webXrLease || this.isContextLost() || this.disposed) {
      throw new Error('Cannot change preview frame scheduling now.');
    }
    if (paused && this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    } else if (!paused) {
      this.lastFrameTime = 0;
      this.detailedHumans?.invalidate();
      this.startLoop();
    }
  }

  /** Live control-loop health snapshot inspected by `useLiveDmxOutput` before renewing DMX heartbeats. */
  public getControlLoopHealth(): {
    seq: number;
    lastTickMs: number;
    standby: boolean;
    contextLost: boolean;
    disposed: boolean;
  } {
    return {
      seq: this.controlLoopSeq,
      lastTickMs: this.lastControlTickMs,
      standby: this.standby,
      contextLost: this.isContextLost(),
      disposed: this.disposed,
    };
  }

  private markContextLost() {
    this.contextLost = true;
    this.framePacing.forceFull(performance.now(), 'inactive');
    this.deferredSceneTime = 0;
    this.pendingPreviewBeat = null;
    this.clearPreviewSpotlight();
  }

  /**
   * Test-only hook (`?probe`): deterministically simulate WebGL context loss/restore across SwiftShader
   * and headless Chromium without relying on driver-specific `WEBGL_lose_context` timing.
   */
  public simulateContextLossForTest(lost: boolean): void {
    if (lost) {
      if (this.contextLost) return;
      this.markContextLost();
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.stopControlFallbackTimer();
      this.avHost?.onContextLost();
      this.sideCam?.onContextLost();
      this.gpuTimer?.onContextLost();
      this.lastGpuSampleMs = null;
      this.lastGpuWasDisjoint = false;
      if (this.profiler) {
        const p = this.profiler;
        this.profiler = null;
        this.batcher?.setSyncObserver(null);
        p.finish(this.gpuTimer);
      }
      this.onContextLossChange?.(true);
    } else {
      if (!this.contextLost) return;
      this.contextLost = false;
      this.clearExtendedSimDmx();
      if (this.gpuTimer) {
        this.gpuTimer.onContextRestored(this.renderer.getContext());
      }
      this.updateTourTextTexture(this.lastTourText);
      this.deckSheen?.onContextRestored(this.mats?.stageDeck);
      this.scene.environment = this.environmentTarget?.texture ?? null;
      this.neonFrame?.onContextRestored();
      this.glareSystem?.onContextRestored();
      this.opticsDirector?.onContextRestored();
      resetTungstenFilamentState(this.blinderTungsten);
      this.crowdLighting?.onContextRestored();
      this.detailedCrowdLighting.onContextRestored();
      this.particles?.onContextRestored();
      this.bakedIlda?.onContextRestored();
      if (this.currentRig && this.beamPools) this.rebuildBeamPools(true, this.beamPools);
      this.onContextLossChange?.(false);
      if (!this.disposed && !this.webXrLease && this.rafId === null) this.startLoop();
    }
  }

  public setCuePreviewLevels(beamIntensity: number, washIntensity: number) {
    this.cuePreviewBeamIntensity = THREE.MathUtils.clamp(beamIntensity, 0, 1);
    this.cuePreviewWashIntensity = THREE.MathUtils.clamp(washIntensity, 0, 1);
  }

  public clearCuePreviewLevels() {
    this.cuePreviewBeamIntensity = null;
    this.cuePreviewWashIntensity = null;
  }

  /** Read-only probe value; authored state and DMX buffers never consult this accessor. */
  public getCuePreviewLevels() {
    return this.cuePreviewBeamIntensity === null || this.cuePreviewWashIntensity === null
      ? null
      : { beamIntensity: this.cuePreviewBeamIntensity, washIntensity: this.cuePreviewWashIntensity };
  }

  private releaseLostContextBindings(): void {
    this.clearStageEnvironment();
    // Three recreates its GL managers on restore. Notify the old managers while their context is lost.
    const geometries = new Set<THREE.BufferGeometry>(this.laserShapeGeometries);
    const materials = new Set<THREE.Material>(Object.values(this.mats));
    const textures = new Set<THREE.Texture>();
    const addTexture = (value: unknown) => {
      if (value instanceof THREE.Texture && !value.isRenderTargetTexture && !(value instanceof THREE.ExternalTexture)) {
        textures.add(value);
      }
    };
    this.modelCache.forEachGeometry(geometry => geometries.add(geometry));
    this.scene.traverse((object) => {
      const { geometry, material } = object as THREE.Mesh;
      if (geometry) geometries.add(geometry);
      if (material) {
        if (Array.isArray(material)) material.forEach(entry => materials.add(entry));
        else materials.add(material);
      }
      if (object instanceof THREE.InstancedMesh) {
        // Keep the CPU instance and morph data available for upload on the next render.
        object.dispatchEvent({ type: 'dispose' });
        addTexture(object.morphTexture);
      }
    });
    addTexture(this.textTex);
    addTexture(this.customTex);
    addTexture(this.missingScreenTex);
    this.secondaryPlayers.forEach(player => player.forEachTexture(addTexture));
    materials.forEach(material => {
      Object.values(material).forEach(addTexture);
      if (material instanceof THREE.ShaderMaterial) {
        Object.values(material.uniforms).forEach(({ value }) => {
          if (Array.isArray(value)) value.forEach(addTexture);
          else addTexture(value);
        });
      }
    });
    geometries.forEach(geometry => geometry.dispose());
    // Release renderer bindings without stopping the video frame callbacks or replacing media.
    textures.forEach(texture => texture.dispatchEvent({ type: 'dispose' }));

    this.post?.releaseLostContextBindings();
  }

  private clearStageEnvironment(): void {
    this.scene.environment = null;
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
  }

  private restoreStageEnvironment(wetDeckOverride?: boolean): void {
    const previousBuildCount = this.wetDeckEnvironmentStats.buildCount;
    const wetDeck = wetDeckOverride ?? this.wetDeckEnvironmentStats.composition === 'wet-neutral';
    this.clearStageEnvironment();
    const environment = buildStageEnvironment(this.renderer, wetDeck);
    this.environmentTarget = environment.target;
    this.wetDeckEnvironmentStats = {
      ...environment.stats,
      buildCount: previousBuildCount + 1,
    };
    this.scene.environment = this.environmentTarget.texture;
  }

  private stopControlFallbackTimer() {
    if (this.controlTimerId !== null) {
      clearInterval(this.controlTimerId);
      this.controlTimerId = null;
    }
  }

  private startControlFallbackTimer() {
    this.stopControlFallbackTimer();
    if (this.disposed || this.isContextLost() || !this.dmxFrameListener) return;
    this.controlTimerId = setInterval(() => {
      if (this.disposed || this.isContextLost() || !this.dmxFrameListener) {
        this.stopControlFallbackTimer();
        return;
      }
      const now = performance.now();
      // Step simulation & DMX emission without WebGL rendering whenever rAF is throttled/occluded (> 100 ms).
      if (now - this.lastRafTickMs > 100) {
        this.runControlTick(now, 'output-only');
      }
    }, 33);
  }

  /**
   * Register or clear the live DMX output frame listener.
   * Only active while live DMX output is enabled; pushes changed universe buffers at <= 44 Hz
   * without touching React state, exits `standby`, and arms a ~33 ms non-rendering fallback timer
   * so backgrounded/occluded windows continue advancing blackout, bumps, and cues cleanly.
   */
  public setDmxFrameListener(
    listener?: (
      u1: Uint8Array,
      u2: Uint8Array,
      u1Changed: boolean,
      u2Changed: boolean,
      serialU1: Uint8Array,
      serialU2: Uint8Array,
    ) => void
  ) {
    if (listener && (this.disposed || this.webXrLease || this.webXrPhysicalOutputInterlock)) {
      // Renderer-level safety authority: never emit physical frames while XR owns the camera/loop.
      this.dmxFrameListener = undefined;
      this.stopControlFallbackTimer();
      return;
    }
    if (listener && this.capturePhysicalOutputInterlock) {
      // DL13: never emit physical DMX frames while capture or recording holds the interlock.
      this.dmxFrameListener = undefined;
      this.stopControlFallbackTimer();
      return;
    }
    if (listener) this.clearPreviewSpotlight();
    this.dmxFrameListener = listener;
    if (listener) this.framePacing.forceFull(performance.now(), 'physical-output');
    this.dmxAccum = 0;
    if (!listener) {
      this.stopControlFallbackTimer();
      return;
    }
    this.previewRig();
    if (!this.disposed && !this.isContextLost() && this.controlLoopSeq === 0) {
      this.runControlTick(performance.now(), 'output-only');
    }
    this.lastDmxU1.set(this.physicalDmxU1);
    this.lastDmxU2.set(this.physicalDmxU2);
    listener(
      this.physicalDmxU1,
      this.physicalDmxU2,
      true,
      true,
      this.serialPhysicalDmxU1,
      this.serialPhysicalDmxU2,
    );
    this.startControlFallbackTimer();
  }

  private pushDmxFrame(dt: number) {
    const listener = this.dmxFrameListener;
    if (!listener || this.webXrPhysicalOutputInterlock || this.capturePhysicalOutputInterlock) return;
    const period = 1 / 44;
    this.dmxAccum = Math.min(period * 2, this.dmxAccum + dt);
    if (this.dmxAccum < period) return;
    this.dmxAccum -= period;

    let u1Changed = false;
    let u2Changed = false;
    for (let i = 0; i < 512; i++) {
      if (this.physicalDmxU1[i] !== this.lastDmxU1[i]) {
        u1Changed = true;
        break;
      }
    }
    for (let i = 0; i < 512; i++) {
      if (this.physicalDmxU2[i] !== this.lastDmxU2[i]) {
        u2Changed = true;
        break;
      }
    }
    if (!u1Changed && !u2Changed) return;
    if (u1Changed) this.lastDmxU1.set(this.physicalDmxU1);
    if (u2Changed) this.lastDmxU2.set(this.physicalDmxU2);
    listener(
      this.physicalDmxU1,
      this.physicalDmxU2,
      u1Changed,
      u2Changed,
      this.serialPhysicalDmxU1,
      this.serialPhysicalDmxU2,
    );
  }

  private runControlTick(
    now: number,
    mode: 'draw' | 'paced-skip' | 'output-only',
    renderMode: 'composer' | 'xr' | 'sbs' = 'composer',
    pacingStartedAt?: number,
    offlineDtSec?: number,
  ) {
    if (this.disposed || this.isContextLost()) return;
    const offline = Boolean(this.offlineAudio);
    const allowRender = mode === 'draw';
    const elapsed = offline
      ? Math.max(0, offlineDtSec!)
      : (this.lastFrameTime ? Math.max(0, (now - this.lastFrameTime) / 1000) : 1 / 60);
    if (!offline) this.lastFrameTime = now;
    const dt = Math.min(0.08, elapsed);
    // Audio analysis, envelopes, and the <= 3/s flash timer track real elapsed time (capped at 0.5 s across tab stalls).
    const audioDt = Math.min(0.5, Math.max(0, elapsed));
    this.elapsed += dt;

    if (!offline) {
      if (mode === 'output-only' || elapsed >= 0.5) {
        this.fpsAccum = 0;
        this.frameCounter = 0;
      }
      if (mode !== 'output-only') this.fpsAccum += elapsed >= 0.5 ? 1 / 60 : elapsed;
      if (allowRender) {
        this.frameCounter++;
        if (this.fpsAccum >= 0.5) {
          this.currentFps = Math.round(this.frameCounter / this.fpsAccum);
          this.frameCounter = 0;
          this.fpsAccum = 0;
        }
      }
    }

    const prof = allowRender && !offline ? this.profiler : null;
    const recordGpu = Boolean(prof && this.profilerUseGpu && prof.isRecording());
    if (prof) {
      prof.beginFrame(performance.now());
      if (this.profilerUseGpu && this.gpuTimer) {
        const beforeDisjoint = this.gpuTimer.disjointEvents;
        this.gpuTimer.poll((gpuMs) => {
          if (Number.isFinite(gpuMs) && gpuMs > 0) {
            this.lastGpuSampleMs = gpuMs;
            this.lastGpuWasDisjoint = false;
          }
          prof.recordGpuSample(gpuMs);
        });
        if (this.gpuTimer.disjointEvents > beforeDisjoint || this.gpuTimer.disjointEvents > this.lastGpuDisjointCount) {
          this.lastGpuDisjointCount = this.gpuTimer.disjointEvents;
          this.lastGpuSampleMs = null;
          this.lastGpuWasDisjoint = true;
        }
      }
    }

    const audio = this.offlineAudio ?? this.audioGetter(audioDt);
    let shouldRenderScene = false;
    if (mode === 'paced-skip') {
      this.deferredSceneTime += elapsed;
      if (audio.beat) this.pendingPreviewBeat = audio;
    } else {
      if (allowRender) this.renderer.info.reset();
      const sceneElapsed = elapsed + this.deferredSceneTime;
      const pending = this.pendingPreviewBeat;
      // Consume a recent skipped beat once in the preview, before the flash governors.
      const carryBeat = pacingStartedAt !== undefined && pending && sceneElapsed <= 0.08 &&
        audio.playing && audio.source === pending.source && audio.trackName === pending.trackName &&
        audio.musicClock?.revision === pending.musicClock?.revision;
      this.pendingPreviewBeat = null;
      this.deferredSceneTime = 0;
      const sceneAudio = carryBeat && !audio.beat ? { ...audio, beat: true } : audio;
      const simStart = prof ? performance.now() : 0;
      shouldRenderScene = this.updateScene(Math.min(0.08, sceneElapsed), sceneAudio, Math.min(0.5, sceneElapsed), now);
      if (prof) {
        // Subtract crowd and particle sub-phases so simMs does not double-count them.
        prof.curSimMs = Math.max(0, performance.now() - simStart - prof.curCrowdMs - prof.curParticlesMs);
      }
    }

    // Control-loop liveness & DMX emission run independently of WebGL rendering and dark/blackout scenes.
    if (!offline && !this.standby && !this.disposed && !this.isContextLost()) {
      this.controlLoopSeq++;
      this.lastControlTickMs = performance.now();
      this.pushDmxFrame(dt);
    }

    if (allowRender) {
      shouldRenderScene ||= Boolean(this.stageOverlay && this.canDrawStageOverlay());
      const renderStart = prof ? performance.now() : 0;
      const gpuStarted = recordGpu && shouldRenderScene ? (this.gpuTimer?.beginFrame() ?? false) : false;
      this.lastFrameRenderedScene = shouldRenderScene;
      try {
        if (shouldRenderScene) {
          if (renderMode === 'xr') this.renderer.render(this.scene, this.camera);
          else if (renderMode === 'sbs' && this.sbsStereoView) {
            this.sbsStageTarget.y = (this.currentRig?.stageHeight ?? 1.5) + 1.2;
            this.sbsStereoView.renderPair(this.renderer, this.scene, this.camera, this.sbsStageTarget);
          } else this.renderViewport();
          if (this.stageDetail === undefined && !this.xrShowLighting && !this.webXrLease && !offline) {
            void this.loadDeckDetail();
          }
        } else {
          // Three binds the XR layer before this callback. Keep it bound for the clear-only frame.
          if (renderMode === 'sbs' && this.sbsStereoView) {
            this.sbsStereoView.clearPair(this.renderer);
          } else {
            this.clearStage(renderMode === 'xr');
          }
        }
      } finally {
        if (gpuStarted) this.gpuTimer?.endFrame();
      }
      if (prof) {
        // batchSyncMs ran inside Scene.onBeforeRender during composer.render(); subtract to avoid double-counting.
        prof.curRenderSubmitMs = Math.max(0, performance.now() - renderStart - prof.curBatchSyncMs);
        prof.curUploadBytes += this.particles.getStats().uploadBytes;
      }
      if (!offline) {
        this.onFrameRendered?.(shouldRenderScene && !this.webXrLease && !this.currentCrowd &&
          this.preDetroitCrowdPresentation === null && !this.fixtureDrag3D && !this.transformGizmo?.isDragging()
          ? this.opticsDirector : undefined);
        this.captureFrameObserver?.(this.renderer.domElement);
      }
    }

    if (!offline) {
      this.telemetryAccum += dt;
      if (this.onFrameTelemetry && this.telemetryAccum >= 0.05) {
        this.telemetryAccum = 0;
        this.onFrameTelemetry(audio, this.currentFps);
      }
    }

    if (prof || pacingStartedAt !== undefined) {
      const finishedAt = performance.now();
      const cycleCpuMs = pacingStartedAt === undefined
        ? undefined : this.framePacing.endFrame(finishedAt - pacingStartedAt, allowRender);
      if (prof?.endFrame(
        finishedAt,
        this.renderer.info.render.calls,
        this.renderer.info.render.triangles,
        this.profilerUseGpu ? this.gpuTimer : null,
        cycleCpuMs,
      )) {
        this.profiler = null;
        this.batcher?.setSyncObserver(null);
        if (this.profilerUseGpu) this.gpuTimer?.clearPending();
      }
    }
  }

  /**
   * Wave E4a (`EL10`): Render a single deterministic offline frame at media clock `nowMs` with
   * externally analyzed `audio`, locking the `<= 3 Hz` flash governor to media time without
   * mutating live `standby` or emitting DMX/live observers.
   */
  public renderOfflineFrame(nowMs: number, audio: AudioMetrics, dtSec = 1 / 60): boolean {
    if (this.disposed || this.webXrLease || !Number.isFinite(nowMs) || this.isContextLost()) return false;
    const prevStandby = this.standby;
    this.standby = false;
    this.offlineAudio = audio;
    try {
      this.runControlTick(nowMs, 'draw', 'composer', undefined, dtSec);
      return this.lastFrameRenderedScene;
    } finally {
      this.offlineAudio = null;
      this.standby = prevStandby;
    }
  }

  /** Wave E4a (`EL10`): Compact host bridge for lazy `offlineSession.ts` (keeps XR static closure <= +1.5 KiB). */
  public getOfflineSessionHost(): OfflineSessionHost {
    return this as unknown as OfflineSessionHost;
  }

  /**
   * Wave F: install the preview-only spectacle layer. `null` with no runtime loaded is a pure no-op (zero lazy load).
   * The lazy engine-side adapter creates the runtime with a NARROW frozen facade (never `this`) and always prepares
   * the LATEST document/assets. No-op after dispose.
   */
  public async setSpectacleDocument(doc?: SpectacleDocument | null, assets?: AssetBundleReference | null): Promise<void> {
    if (this.disposed) return;
    this.spectacleInput = [doc, assets];
    if (doc || this.spectacle) await import('./spectacleHost').then((m) => m.default(this));
  }

  private startLoop() {
    if (this.webXrLease || this.rafId !== null || this.disposed) return;
    const animate = (now: number) => {
      if (this.disposed || this.contextLost) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(animate);
      const startedAt = performance.now();
      this.lastRafTickMs = startedAt;
      const renderMode = this.sbsMode !== 'off' && this.sbsStereoView ? 'sbs' : 'composer';
      if (this.renderTier !== 'low') {
        this.runControlTick(now, 'draw', renderMode);
        return;
      }
      const bypass = this.dmxFrameListener || this.liveSafetyMonitorEnabled ? 'physical-output'
        : this.renderSettings.phoneFrameRate === 'full' ? 'always-full-rate'
        : this.framePacingBypass?.() ?? (this.isViewportInStandby() || document.hidden ? 'inactive' : undefined);
      const draw = this.framePacing.beginFrame(now, this.renderTier, bypass);
      this.runControlTick(now, draw ? 'draw' : 'paced-skip', renderMode, bypass ? undefined : startedAt);
    };
    this.rafId = requestAnimationFrame(animate);
  }

  private advancePreviewCamera(dt: number, time: number, presetDt: number) {
    if (this.xrShowLighting) return;
    if (!this.webXrLease && this.orthoView) {
      this.orthoView.controls.update();
      return;
    }
    if (!this.webXrLease && this.orbitAuto) {
      // Small rooms orbit inside their walls and under the ceiling.
      const room = this.room;
      const radius = room ? Math.max(3, room.halfWidth - 1.2) : 29;
      const angle = time * 0.16;
      this.camera.position.x = Math.sin(angle) * radius;
      this.camera.position.z = Math.cos(angle) * radius * 0.72 + 12;
      this.camera.position.y = room
        ? room.ceilingY * 0.6 + Math.sin(time * 0.28) * room.ceilingY * 0.15
        : 7.5 + Math.sin(time * 0.28) * 3.4;
      this.controls.target.lerp(this.cameraTargetLook, dt * 3);
    } else if (!this.webXrLease && this.cameraLerpActive) {
      const blend = -Math.expm1(-presetDt * 4.5);
      this.camera.position.lerp(this.cameraTargetPos, blend);
      this.controls.target.lerp(this.cameraTargetLook, blend);
      if (this.camera.position.distanceTo(this.cameraTargetPos) < 0.08) {
        this.cameraLerpActive = false;
        this.detailedHumans?.invalidate();
      }
    }
    if (!this.webXrLease) {
      this.controls.update();
      if (this.controls.target.y < 0) {
        const lift = -this.controls.target.y;
        this.controls.target.y = 0;
        this.camera.position.y = Math.max(0.4, this.camera.position.y + lift);
      }
    }
  }

  private isViewportInStandby() {
    // A live feed wakes the viewport and leaves the authored scene visible after it stops.
    return this.standby && !this.liveWallWokeViewport && !this.psnWokeViewport && !this.isLinkedViewportDrawing();
  }

  private isLinkedViewportDrawing() {
    return !this.webXrLease && (this.linkedViewportActive || this.linkedFrameAwake || Boolean(this.luxOverlay) ||
      (!!this.linkedView && this.linkedView.viewMode !== 'perspective') || !!this.sectionPlane);
  }

  private updateScene(dt: number, audio: AudioMetrics, audioDt = dt, nowMs = performance.now()) {
    const offline = Boolean(this.offlineAudio);
    this.linkedAudioPlaying = audio.playing;
    if (!offline && (this.psnPreview?.propId || this.activePsnProp)) this.updatePsnProp(dt);
    const spotlight = this.currentPreviewSpotlight();
    if (this.standby && this.artNetPreview?.source === 'external') this.previewRig();
    if (this.isViewportInStandby()) {
      this.glareSystem.finishFrame(true);
      this.ledWallGlow?.update(this.whiteColor, this.whiteColor, 0, true);
      this.multiCellFaces.beginFrame();
      this.multiCellFaces.commit();
      this.opticsDirector.updateStandby(this.lastPoolTime, this.whiteColor);
      this.showFillEnvelope?.reset();
      this.xrRoomTint?.reset();
      resetTungstenFilamentState(this.blinderTungsten);
      return false;
    }
    const rawDemo = this.currentState.autoDirector || this.xrShowLighting ? audio.demo : undefined;
    const easy = Boolean(rawDemo && isEasyStageRig(this.currentRig) && !rawDemo.lightingProfileId);
    const demo = rawDemo && easy ? easyShowPosition(rawDemo) : rawDemo;
    const demoOpeningStep = demo ? (demo.beforeDownbeat ? 0 : demo.openingStep) : undefined;
    const demoResolved = demo ? resolveActiveDemoPhrase(demo, easy) : null;
    const demoFallback = demoResolved
      ? demoFallbackBusIntensity(demoResolved, this.demoRigCaps, this.demoFallbackScratch)
      : null;
    // Evaluate demo and XR choreography every frame on the audio clock (no 4 Hz stepping).
    const xrRenderClampActive = this.webXrLease !== null || Boolean(this.xrShowLighting);
    const rawState = demo && this.xrShowLighting
      ? this.xrShowLighting(this.currentState, demo, this.signalTower)
      : demo
        ? applyDemoLighting(this.currentState, demo, easy ? this.currentRig : this.signalTower)
        : this.currentState;
    const s = xrRenderClampActive
      ? clampXrRenderStateInto(rawState, this.xrRenderStateScratch)
      : rawState;
    if (demo && s.led.tourText !== this.lastTourText) this.updateTourTextTexture(s.led.tourText);
    if (demo && (s.primaryColor !== this.lastDemoPrimary || s.accentColor !== this.lastDemoAccent)) {
      this.lastDemoPrimary = s.primaryColor;
      this.lastDemoAccent = s.accentColor;
      this.neonFrame?.setPalette(s.primaryColor, s.accentColor);
    }
    const b = xrRenderClampActive
      ? clampXrRenderBumpInto(this.currentBump, this.xrRenderBumpScratch)
      : this.currentBump;
    const t = this.elapsed;
    if (demo) {
      this.directedStep = demoOpeningStep;
    } else if (
      this.directedStep !== undefined
      && this.manualFadeStart === undefined
      && (this.lastDemoRoomGain < 0.999 || this.lastDemoScenicGain < 0.999)
    ) {
      this.manualFadeStart = t;
    }
    const manualMix = demo ? 0 : this.manualFadeStart === undefined ? 1 : demoFade(t - this.manualFadeStart, 0, 0.8);
    if (manualMix === 1) {
      this.manualFadeStart = undefined;
      this.directedStep = undefined;
      this.lastDemoRoomGain = 1;
      this.lastDemoScenicGain = 1;
    }
    const openingStep = this.directedStep;

    // Effective master blackout / dimmer
    const blackoutActive = this.operatorBlackout || Boolean(s.blackout);
    const darkOpening = !this.xrShowLighting && isDemoOpeningBlack(demo);
    const spectacleActive = !!this.spectacle?.isActive();
    // `M1`: fixture units join the shared room budget clock ONLY while Wave F actually emits light (an unlit placed
    // marker never couples per-fixture rainbow/chase phases onto the global clock).
    const spectacleEmitting = spectacleActive && this.spectacle!.isEmitting();
    const master = blackoutActive || darkOpening ? 0 : s.masterDimmer;
    const encodePhysical = !this.standby && !this.xrShowLighting && !this.webXrLease;
    // Clear physical buffers before encoding so repatched, generic, or simulation-only ranges always stay neutral 0.
    this.clearPhysicalDmxBuffers();
    const amb = this.xrCustomAmbience;
    const orientationLight = this.xrShowLighting ? (amb ? amb.orientationFloor : 0.26) : 0;
    const isDarkLaserSolo = demoResolved?.phrase.negativeSpace === 'laser_solo' && this.demoRigCaps.hasLasers;
    let roomGain: number;
    let demoScenicGain: number;
    if (demo && demoResolved) {
      const theatreFill = !xrRenderClampActive && !blackoutActive && !darkOpening && this.currentRig?.venue === 'theatre' &&
        this.opticsDirector.getActiveDetroitActId() === 'detroit-act-1' ? 0.16 : 0;
      const openingRoom = Math.max(orientationLight, theatreFill, demoFade(demoOpeningStep!, 96, 208));
      roomGain = isDarkLaserSolo ? Math.max(orientationLight, Math.min(openingRoom, 0.28)) : openingRoom;
      demoScenicGain = Math.max(demoResolved.scenicGain, orientationLight);
      this.lastDemoRoomGain = roomGain;
      this.lastDemoScenicGain = demoScenicGain;
    } else if (manualMix < 1) {
      roomGain = THREE.MathUtils.lerp(this.lastDemoRoomGain, 1, manualMix);
      demoScenicGain = THREE.MathUtils.lerp(this.lastDemoScenicGain, 1, manualMix);
    } else {
      roomGain = 1;
      demoScenicGain = 1;
    }
    this.neonFrame.setBlackout(blackoutActive || darkOpening);
    this.neonFrame.setMasterDimmer(master * demoScenicGain);
    const ambientGain = amb ? amb.ambientGain : 1;
    (this.scene.background as THREE.Color).copy(this.backgroundColor).multiplyScalar(roomGain);
    this.fog.color.copy(this.fogColor).multiplyScalar(roomGain);
    for (const lamp of this.houseColors) lamp.color.copy(lamp.full).multiplyScalar(roomGain);

    // Evaluate per-mapping audio modulation once per frame BEFORE rendering and DMX output.
    const mod = evaluateAudioModulation(s, audio, this.audioModState, audioDt, this.audioModFrame, this.laserProjectorAliases);
    // Keep accumulated phase offsets intact across disables/cue switches so animations never jump;
    // when never mapped they remain 0 (exact + 0.0 parity).
    // Suppress legacy global boost whenever explicit audio mappings are active so targets don't double-react
    // and laser intensity stays strictly <= look.laser.intensity.
    const reactsToAudio = s.audioReactive && audio.playing;
    // A grid can shift its own pulse. Gridless audio uses the desk pulse while a clock nudge is applied.
    const useAudioPulse = reactsToAudio && (audio.gridDrivenBeat || this.lightClockOffsetMs === 0);
    const lightClockSeconds = t - this.lightClockOffsetMs / 1000;
    const beatPulse = useAudioPulse ? audio.beatPulse
      : 0.15 * Math.max(0, Math.sin(lightClockSeconds * (s.bpm / 60) * Math.PI));
    this.lightingBeatPulse = beatPulse;
    const audioBoost = mod.active ? 0 : (reactsToAudio ? beatPulse * 0.45 + audio.bass * 0.35 : 0);
    const effHaze = blackoutActive ? 0 : (mod.active && mod.haze.mapped ? mod.haze.level : s.atmo.hazeLevel);
    this.atmosphereLook.beginFrame();

    const primaryColor = this.primaryColorScratch.set(s.primaryColor);
    const accentColor = this.accentColorScratch.set(s.accentColor);
    const tempCol = this.tempColScratch;
    const previewTempCol = this.previewTempColScratch;

    // Global Strobe gate (enforces <= 3 flashes/s across mappings, manual strobeRate, and strobe bump
    // before both rendering and physical DMX encoding via shared audioModState.lastGlobalStrobeEdgeMs).
    // NEVER depends on fullRateStrobePreview so physical DMX output is byte-for-byte invariant.
    const effectiveStrobe = b.strobe ? 0.92 : s.strobeRate;
    const combinedStrobe = stepCombinedStrobeGate(
      this.audioModState,
      effectiveStrobe,
      t,
      blackoutActive,
      this.combinedStrobeScratch,
    );
    const strobeGate = combinedStrobe.gate;
    const strobeFlashOn = combinedStrobe.flashOn;
    if (combinedStrobe.limited) {
      mod.flashLimited = true;
    }

    // Preview-only flash governor (Sprint 15 + Sprint 24 hardening): caps visual strobe, laser blanking,
    // laser on/off/bump/color flips, ILDA shimmer, LED strobe_bars & spectrum/audio bands, blinder mashing,
    // blackout recovery, and rapid cue/group-color/ramp flips at <= 3/s by default without touching DMX buffers.
    const previewLimited = xrRenderClampActive || offline || !this.effectiveFullRateStrobe;
    // Wave F (`FL5`): while a spectacle is active, full-rate strobe is blocked for EVERY room source (global flash,
    // LED wall, blinders, lasers, desk blinder preview, fixtures) so all rises register on the shared budget clock.
    const roomLimited = previewLimited || spectacleActive;
    const rawEffBlinder = clampXrRenderBlinder(
      (b.blinder ? 1.0 : (mod.active && mod.blinder.mapped ? mod.blinder.dimmer : s.blinderLevel)) * master,
      xrRenderClampActive,
    );
    const effLedBrightRaw = mod.active && mod.ledWall.brightnessMapped ? mod.ledWall.brightness : s.led.brightness;
    const rawLedBright = s.led.enabled ? effLedBrightRaw * master : 0;
    const rawBeamIntBase = this.cuePreviewBeamIntensity ?? (mod.active && mod.beam.dimmerMapped ? mod.beam.dimmer : s.beamIntensity);
    const rawWashIntBase = this.cuePreviewWashIntensity ?? (mod.active && mod.wash.dimmerMapped ? mod.wash.dimmer : s.washIntensity);
    const rawUnmappedLaserStrobe = mod.active && mod.laser.strobe.mapped ? 0 : s.laser.strobe;
    const beamHeadLook = headLook(s, 'beam');
    const washHeadLook = headLook(s, 'wash');
    const rawBeamPrimary = beamHeadLook.primaryColor === s.primaryColor ? primaryColor : this.beamPrimaryScratch.set(beamHeadLook.primaryColor);
    const rawBeamAccent = beamHeadLook.accentColor === s.accentColor ? accentColor : this.beamAccentScratch.set(beamHeadLook.accentColor);
    const rawWashPrimary = washHeadLook.primaryColor === s.primaryColor ? primaryColor : this.washPrimaryScratch.set(washHeadLook.primaryColor);
    const rawWashAccent = washHeadLook.accentColor === s.accentColor ? accentColor : this.washAccentScratch.set(washHeadLook.accentColor);
    const rawBeamColorMix = mod.active && mod.beam.colorMixMapped ? mod.beam.colorMix : 0;
    const rawWashColorMix = mod.active && mod.wash.colorMixMapped ? mod.wash.colorMix : 0;
    const rawLedBass = s.audioReactive && audio.playing ? audio.bass : 0.35 + 0.2 * Math.sin(t * 3.1);
    const rawLedMid = s.audioReactive && audio.playing ? audio.mid : 0.35 + 0.2 * Math.cos(t * 2.4);
    const rawLedHigh = s.audioReactive && audio.playing ? audio.high : 0.28 + 0.2 * Math.sin(t * 4.5);
    const artNetPreview = offline ? null : this.artNetPreview;
    if (this.gdtfUnits.length) this.evaluateGdtfPreview(artNetPreview, nowMs);
    const deskBlinderVisible = artNetPreview ? this.blinderPreview.prepare(artNetPreview, this.previewFlashState,
      this.previewFlashState.clockMs + audioDt * 1000, roomLimited) : true;
    const previewFlash = evaluatePreviewFlash(
      this.previewFlashState,
      {
        dtSec: audioDt,
        tSec: t,
        limited: roomLimited,
        blackout: blackoutActive || darkOpening,
        master,
        blinder: rawEffBlinder,
        blinderVisible: deskBlinderVisible,
        ledBright: rawLedBright,
        beatPulse,
        bass: rawLedBass,
        mid: rawLedMid,
        high: rawLedHigh,
        beamIntensity: rawBeamIntBase,
        washIntensity: rawWashIntBase,
        beamColorMix: rawBeamColorMix,
        washColorMix: rawWashColorMix,
        goboPrism: s.goboPrism,
        laserStrobe: rawUnmappedLaserStrobe,
        primaryColor,
        accentColor,
        beamPrimaryColor: rawBeamPrimary,
        beamAccentColor: rawBeamAccent,
        washPrimaryColor: rawWashPrimary,
        washAccentColor: rawWashAccent,
      },
      this.previewFlashOut,
    );
    const previewMaster = previewFlash.master;
    const previewPrimaryColor = previewFlash.primaryColor;
    const previewAccentColor = previewFlash.accentColor;
    const rawPreviewFlashOn = !roomLimited && effectiveStrobe > 0.03 ? rawManualStrobeOscillator(effectiveStrobe, t) : strobeFlashOn;
    const previewStrobeGate = !roomLimited && effectiveStrobe > 0.03 ? (rawPreviewFlashOn ? 1.35 : 0.06) : strobeGate;

    // 1. Update Kinetic Chain Hoist Motors & Truss Positions
    const mSpeed = 0.45 + s.motors.speed * 2.2;
    this.motorPhaseOffset = (this.motorPhaseOffset + dt * mSpeed) % (Math.PI * 2 * 1000);
    const motorPhase = this.motorPhaseOffset;
    this.trussPods.forEach((pod, idx) => {
      const cfg = pod.config;
      let targetY = cfg.baseY;
      let targetTiltZ = 0;
      let targetTiltX = 0;

      if (cfg.motorized) {
        const motorMode = b.motorDrop ? 'drop' : s.motors.mode;
        const spanY = cfg.motorMaxY - cfg.motorMinY;

        if (motorMode === 'manual') {
          const custom = s.motors.podTargets[cfg.id];
          const hNorm = custom ? custom.height : (cfg.baseY - cfg.motorMinY) / Math.max(0.1, spanY);
          targetY = cfg.motorMinY + hNorm * spanY;
          targetTiltZ = (custom ? custom.tilt : 0) * 0.28;
        } else if (motorMode === 'high') {
          targetY = cfg.motorMaxY;
        } else if (motorMode === 'low') {
          targetY = cfg.motorMinY + spanY * 0.12;
        } else if (motorMode === 'drop') {
          targetY = cfg.motorMinY;
          targetTiltZ = (idx % 2 === 0 ? 1 : -1) * 0.16;
        } else if (motorMode === 'v_tilt') {
          targetY = cfg.motorMinY + spanY * (0.45 + (idx % 2) * 0.25);
          targetTiltZ = cfg.x < -1 ? 0.26 : cfg.x > 1 ? -0.26 : Math.sin(motorPhase) * 0.12;
        } else if (motorMode === 'wave') {
          const w = 0.5 + 0.5 * Math.sin(motorPhase + idx * 1.15);
          targetY = cfg.motorMinY + spanY * (0.18 + w * 0.72);
          targetTiltZ = Math.cos(motorPhase * 0.8 + idx) * 0.14;
          targetTiltX = Math.sin(motorPhase * 0.6 + idx) * 0.08;
        } else if (motorMode === 'breathe') {
          const w = 0.5 + 0.5 * Math.sin(motorPhase * 0.55);
          targetY = cfg.motorMinY + spanY * (0.35 + w * 0.45);
        }
      }

      // Keep showcase hoists responsive at low frame rates while limiting catch-up after a stall.
      const response = b.motorDrop ? 7.5 : 3.2;
      const lerpRate = this.signalTower
        ? -Math.expm1(-Math.min(0.25, audioDt) * response)
        : Math.min(1, dt * response);
      if (!Number.isFinite(pod.currentY)) pod.currentY = cfg.baseY;
      if (!Number.isFinite(pod.currentTiltZ)) pod.currentTiltZ = 0;
      if (!Number.isFinite(pod.currentTiltX)) pod.currentTiltX = 0;
      if (Number.isFinite(targetY)) pod.currentY = THREE.MathUtils.lerp(pod.currentY, targetY, lerpRate);
      if (Number.isFinite(targetTiltZ)) pod.currentTiltZ = THREE.MathUtils.lerp(pod.currentTiltZ, targetTiltZ, lerpRate);
      if (Number.isFinite(targetTiltX)) pod.currentTiltX = THREE.MathUtils.lerp(pod.currentTiltX, targetTiltX, lerpRate);

      pod.group.position.y = pod.currentY;
      pod.group.rotation.z = pod.currentTiltZ;
      pod.group.rotation.x = pod.currentTiltX;
      this.updateHoistChains(pod);
    });

    // 2. Update Moving Head Beams & Washes (Articulated Pan/Tilt + Volumetric Shaders)
    const demoMode = Boolean(demo);
    const opticsLook = (kind: 'beam' | 'wash') => {
      const look = headLook(s, kind);
      const focus = look.focusMarkId ? lookFocusPoint(this.getFocusMarks(), look) : null;
      const gMod = mod.active ? (kind === 'beam' ? mod.beam : mod.wash) : null;
      const effSpeedNorm = gMod?.speedMapped ? gMod.speed : look.movementSpeed;
      const phaseState = kind === 'beam' ? this.beamPhaseState : this.washPhaseState;
      const movePhase = stepGroupPhase(phaseState, dt, effSpeedNorm, {
        demoMode,
        musicClock: audio.musicClock,
        playing: audio.playing,
      });
      const effZoom = gMod?.zoomMapped ? gMod.zoom : s.beamZoom;
      const colorMix = gMod?.colorMixMapped ? gMod.colorMix : 0;
      const tiltOffset = gMod?.tiltMapped ? gMod.tiltOffset : 0;
      const strobeMapped = Boolean(gMod?.strobe.mapped);
      const rawGroupStrobeGate = strobeMapped
        ? (b.strobe ? strobeGate : (gMod!.strobe.gateOn ? 1.35 : 0.06))
        : strobeGate;
      const groupStrobeGate = stepDeliveredStrobeGate(
        this.audioModState,
        kind,
        rawGroupStrobeGate,
        blackoutActive,
      );
      if (groupStrobeGate < 0.5 && rawGroupStrobeGate >= 0.5) {
        mod.flashLimited = true;
      }
      // Final composed DMX brightness limiter (Codex review-05 R1): tracks composed brightness across
      // ducking dimmer mappings, audioReactive toggles, and blackout recovery so DMX stays <= 3/s.
      const baseGroupDimmer = gMod?.dimmerMapped
        ? gMod.dimmer
        : (kind === 'beam' ? s.beamIntensity : s.washIntensity);
      const rawComposedBright = Math.min(1.6, baseGroupDimmer * master * groupStrobeGate * (1.0 + audioBoost * 0.48));
      const deliveredComposedBright = stepDeliveredBrightness(
        this.audioModState,
        kind,
        rawComposedBright,
        blackoutActive || darkOpening,
      );
      const composedBrightSuppressed =
        !blackoutActive && !darkOpening && deliveredComposedBright < rawComposedBright - 1e-4;
      if (composedBrightSuppressed) {
        mod.flashLimited = true;
      }
      const composedBrightScale = composedBrightSuppressed
        ? (rawComposedBright > 1e-6 ? deliveredComposedBright / rawComposedBright : 0)
        : 1;
      const groupDmxStrobe = strobeMapped || b.strobe ? 0 : Math.round(effectiveStrobe * 255);
      const rawPreviewGroupStrobeGate = roomLimited
        ? groupStrobeGate
        : (strobeMapped ? (b.strobe ? previewStrobeGate : groupStrobeGate) : previewStrobeGate);
      const previewGroupStrobeGate = stepPreviewDeliveredGate(
        this.previewFlashState,
        kind,
        rawPreviewGroupStrobeGate,
        blackoutActive || darkOpening,
        roomLimited,
      );
      const groupPrimary = kind === 'beam' ? rawBeamPrimary : rawWashPrimary;
      const groupAccent = kind === 'beam' ? rawBeamAccent : rawWashAccent;
      const previewGroupPrimary = kind === 'beam' ? previewFlash.beamPrimaryColor : previewFlash.washPrimaryColor;
      const previewGroupAccent = kind === 'beam' ? previewFlash.beamAccentColor : previewFlash.washAccentColor;
      const previewColorMix = kind === 'beam' ? previewFlash.beamColorMix : previewFlash.washColorMix;
      return {
        look, focus, movePhase, effSpeedNorm, spread: 0.25 + look.movementSpread * 1.15,
        effZoom, colorMix, previewColorMix, tiltOffset, gMod, strobeMapped, groupStrobeGate, composedBrightScale, previewGroupStrobeGate, groupDmxStrobe,
        primary: groupPrimary,
        accent: groupAccent,
        previewPrimary: previewGroupPrimary,
        previewAccent: previewGroupAccent,
      };
    };
    const groups = { beam: opticsLook('beam'), wash: opticsLook('wash') };
    const counterRotateDemo = demoMode &&
      groups.beam.look.movementMode === 'circle' &&
      groups.wash.look.movementMode === 'circle';
    this.lastPoolTime = t;
    this.beamPools?.begin();
    let gdtfSpill = 0;
    let gdtfFlux = 0;
    let demoBeamWeightSum = 0;
    let demoBeamCount = 0;
    let demoWashWeightSum = 0;
    let demoWashCount = 0;
    const patternZoom = !xrRenderClampActive && isEasyStageRig(this.currentRig) &&
      this.opticsDirector.isGoboActive() && this.opticsDirector.getDefaultGoboSlot() > 0
      ? 0.85
      : 0;
    for (const fx of this.movingFixtures) {
      const {
        look, focus: explicitFocus, movePhase, effSpeedNorm, spread, effZoom, colorMix, previewColorMix, tiltOffset,
        gMod, groupStrobeGate, composedBrightScale, previewGroupStrobeGate, groupDmxStrobe, primary, accent, previewPrimary, previewAccent,
      } = groups[fx.type];
      const focus = explicitFocus ?? fx.defaultFocus;
      const i = fx.index;
      const count = Math.max(1, this.movingFixtures.length);
      const norm = i / count;
      const gdtf = fx.gdtf?.active ? fx.gdtf : undefined;

      let targetPan = 0;
      let targetTilt = 0.28;

      if (focus) {
        ({ pan: targetPan, tilt: targetTilt } = this.fixtureFocusAngles(fx, focus));
      } else if (fx.motion === 'fixed') {
        if (look.movementMode === 'manual') {
          targetPan = look.manualPan * 1.45 - fx.mountYaw;
          targetTilt = (fx.isFloor ? 1 : -1) * look.manualTilt * 1.15;
        } else {
          // Fixed PARs hold static rigging orientation during automated moving-head chases.
          targetPan = 0;
          targetTilt = 0;
        }
      } else {
      if (demoMode) {
        const target = computeDemoHeadTarget(
          look.movementMode,
          movePhase,
          spread,
          effSpeedNorm,
          fx.fanPosition,
          fx.type,
          counterRotateDemo,
          look.manualPan,
          look.manualTilt,
          this.demoHeadTargetScratch,
        );
        targetPan = target.pan;
        targetTilt = target.tilt;
      } else {
        switch (look.movementMode) {
          case 'manual':
            targetPan = look.manualPan * 1.45;
            targetTilt = look.manualTilt * 1.15;
            break;
          case 'fan':
            // Fan each bar symmetrically using its physical mounting position.
            targetPan = Math.PI * 0.5;
            targetTilt = -fx.fanPosition * (0.48 + Math.sin(movePhase * 0.55) * 0.24) * spread;
            break;
          case 'sweep':
            targetPan = Math.sin(movePhase + i * 0.22) * 1.1 * spread;
            targetTilt = 0.42 + Math.cos(movePhase * 0.5) * 0.35 * spread;
            break;
          case 'circle':
            targetPan = Math.sin(movePhase + i * 0.35) * 0.95 * spread;
            targetTilt = 0.45 + Math.cos(movePhase + i * 0.35) * 0.48 * spread;
            break;
          case 'figure8':
            targetPan = Math.sin(movePhase + i * 0.25) * 1.15 * spread;
            targetTilt = 0.4 + Math.sin(movePhase * 2.0 + i * 0.25) * 0.42 * spread;
            break;
          case 'flyout': {
            targetPan = ((i % 2 === 0 ? -1 : 1) * 0.4 + (norm - 0.5)) * spread;
            const rawFly = (movePhase * 0.55 + (i % 4) * 0.25) % 1.0;
            targetTilt = 0.1 + (rawFly < 0 ? rawFly + 1.0 : rawFly) * 1.15;
            break;
          }
          case 'wave':
            targetPan = (norm - 0.5) * 1.4 * spread;
            targetTilt = 0.42 + Math.sin(movePhase * 1.4 - norm * 5.2) * 0.58 * spread;
            break;
          case 'ballyhoo':
            targetPan = Math.sin(movePhase * 1.3 + i * 1.7) * 1.35 * spread;
            targetTilt = 0.35 + Math.cos(movePhase * 1.7 + i * 2.3) * 0.65 * spread;
            break;
          case 'crowd_scan':
            targetPan = Math.sin(movePhase * 0.9 + i * 0.4) * 0.85 * spread;
            targetTilt = 0.72 + Math.sin(movePhase * 1.8 + i * 0.3) * 0.26 * spread;
            break;
        }
      }

      // Pan is relative to the audience (+Z), even on a radial or rotated mount.
      // A ceiling head emits along local −Y, while its floor counterpart emits along +Y.
      if (fx.motion === 'tilt') {
        targetPan = 0;
        if (!fx.isFloor) targetTilt = -targetTilt;
      } else {
        targetPan -= fx.mountYaw;
        if (look.movementMode === 'fan') {
          if (fx.isFloor) targetTilt = -targetTilt;
        } else {
          if (!fx.isFloor) targetTilt = -targetTilt;
          else if (look.movementMode !== 'manual') targetTilt = Math.abs(targetTilt) * 0.65 + 0.15;
        }
      }
      }
      if (tiltOffset !== 0 && fx.motion !== 'fixed') {
        targetTilt = THREE.MathUtils.clamp(targetTilt + tiltOffset, -TILT_LIMIT, TILT_LIMIT);
      }

      const negSpaceGain = demo ? demoFixtureGain(demo, fx, this.demoRigCaps, demoResolved!) : 1;
      const fallbackInt = demoFallback ? (fx.type === 'beam' ? demoFallback.beam : demoFallback.wash) : 0;
      const baseInt = gMod?.dimmerMapped
        ? gMod.dimmer
        : Math.max(fx.type === 'beam' ? s.beamIntensity : s.washIntensity, fallbackInt);
      const previewBaseInt = Math.max(
        fx.type === 'beam' ? previewFlash.beamIntensity : previewFlash.washIntensity,
        fallbackInt,
      );

      if (demoMode) {
        const currentlyDark = blackoutActive || darkOpening || (negSpaceGain * baseInt <= 0.01);
        stepHeadMotion(fx.headMotion, targetPan, targetTilt, dt, { currentlyDark });
      } else {
        stepManualHeadMotion(fx.headMotion, targetPan, targetTilt, dt);
      }
      fx.currentPan = fx.headMotion.pan;
      fx.currentTilt = fx.headMotion.tilt;
      if (gdtf) {
        const read = gdtf.readout;
        if (read.activeMask & GdtfAttributeMask.Pan) fx.yoke.rotation.y = THREE.MathUtils.degToRad(read.panDeg);
        if (read.activeMask & GdtfAttributeMask.Tilt) fx.head.rotation.x = THREE.MathUtils.degToRad(read.tiltDeg);
        gdtf.rendered.panRad = fx.yoke.rotation.y;
        gdtf.rendered.tiltRad = fx.head.rotation.x;
      } else if (spotlight?.unit === fx) {
        this.resolvePreviewSpotlightPoint(spotlight);
        const returning = spotlight.pose.mode === 'returning';
        stepSpotlightPose(spotlight.pose, fx.currentPan, fx.currentTilt, dt);
        fx.yoke.rotation.y = spotlight.pose.pan;
        fx.head.rotation.x = spotlight.pose.tilt;
        if (returning && spotlight.pose.mode === 'cue') spotlight.returned();
      } else {
        fx.yoke.rotation.y = fx.currentPan;
        fx.head.rotation.x = fx.currentTilt;
      }

      // Fixture color resolution (DMX uses authored color; preview uses flash-governed color)
      if (look.colorSplitMode === 'solid') {
        tempCol.copy(primary);
        previewTempCol.copy(previewPrimary);
      } else if (look.colorSplitMode === 'alternate') {
        tempCol.copy(i % 2 === 0 ? primary : accent);
        previewTempCol.copy(i % 2 === 0 ? previewPrimary : previewAccent);
      } else if (look.colorSplitMode === 'gradient') {
        tempCol.copy(primary).lerp(accent, norm);
        previewTempCol.copy(previewPrimary).lerp(previewAccent, norm);
      } else {
        tempCol.setHSL((norm + t * 0.12) % 1, 0.96, 0.55);
        previewTempCol.copy(tempCol);
      }
      if (colorMix > 0) {
        tempCol.lerp(accent, colorMix);
      }
      if (previewColorMix > 0) {
        previewTempCol.lerp(previewAccent, previewColorMix);
      }

      // Release each lantern from its last rendered level, including fixtures dimmed by negative space or MIB.
      const mibGain = demoMode ? fx.headMotion.mibGain : 1;
      const fixtureGain = demo ? negSpaceGain * mibGain : 1;
      if (demo) {
        if (fx.type === 'beam') {
          demoBeamWeightSum += fixtureGain;
          demoBeamCount++;
        } else {
          demoWashWeightSum += fixtureGain;
          demoWashCount++;
        }
      }
      if (demo) fx.directedDimmer = fixtureGain * baseInt;
      const dimmer = demo
        ? fx.directedDimmer
        : (manualMix < 1 ? THREE.MathUtils.lerp(fx.directedDimmer, baseInt, manualMix) : baseInt);
      const previewDimmer = demo
        ? fixtureGain * previewBaseInt
        : (manualMix < 1 ? THREE.MathUtils.lerp(fx.directedDimmer, previewBaseInt, manualMix) : previewBaseInt);
      if (!gdtf) this.atmosphereLook.addFixture(tempCol.r, tempCol.g, tempCol.b, dimmer, master);
      const finalInt = Math.min(1.6, dimmer * master * groupStrobeGate * (1.0 + audioBoost * 0.48)) * composedBrightScale;
      const previewLevel = applyPreviewDimmerCurve(previewDimmer * previewMaster, fx.squareLawPreviewDimmer);
      const rawPreviewFinalInt =
        Math.min(1.6, previewLevel * previewGroupStrobeGate * (1.0 + audioBoost * 0.48)) *
        (roomLimited ? composedBrightScale : 1);
      const previewFinalInt = gdtf
        ? this.gdtfLight(gdtf, previewTempCol, previewMaster, blackoutActive || darkOpening)
        : stepPreviewFixtureUnit(
        this.previewFlashState,
        fx.previewRgbGov,
        roomLimited,
        blackoutActive || darkOpening,
        rawPreviewFinalInt,
        previewTempCol,
        previewTempCol,
        spectacleEmitting,
      );
      if (gdtf) {
        gdtfFlux += fx.optics.fluxRatio;
        gdtfSpill += previewFinalInt * fx.optics.fluxRatio * (fx.type === 'beam' ? 0.55 : 0.72);
      }

      fx.beamMat.uniforms.uColor.value.copy(previewTempCol);
      const { calibration } = fx.opticalSetup;
      const frustum = fx.frustum;
      const widenPattern = patternZoom > 0 && fx.type === 'beam' && !fx.isFloor && !gdtf && !gMod?.zoomMapped;
      const visualZoom = gdtf ? 0.5 : (widenPattern ? Math.max(effZoom, patternZoom) : effZoom);
      if (calibration && frustum) evaluateCalibratedZoom(calibration, fx.optics, visualZoom, frustum);
      const zoomScale = frustum ? 1 : beamZoomScale(fx.type, visualZoom);
      fx.lastZoomScale = zoomScale;
      const clampedFinalInt = THREE.MathUtils.clamp(finalInt, 0, 1);
      fx.appliedDimmer = clampedFinalInt;
      const emitted = previewFinalInt * (frustum?.gain ?? aerialGain(fx.optics, zoomScale));
      const previewPrismMix = !gdtf && !widenPattern && fx.type === 'beam' ? previewFlash.prismMix : 0;
      const fxSeed = Number(fx.beamMat.uniforms.uSeed.value);
      fx.beamMat.uniforms.uIntensity.value = emitted;
      fx.beamMat.uniforms.uHaze.value = effHaze;
      fx.beamMat.uniforms.uTime.value = t;
      fx.beamMat.uniforms.uPrism.value = previewPrismMix;
      const opticVec = fx.beamMat.uniforms.uOptic.value as THREE.Vector4;
      let endRadiusDelta = frustum?.endRadiusDelta ?? 0;
      if (this.renderTier !== 'low') {
        const resolverLoaded = this.opticsDirector.isBeamProfileResolverLoaded();
        if (resolverLoaded) {
          const authoredBeamDeg = calibration && frustum
            ? 2 * THREE.MathUtils.radToDeg(Math.atan(Math.max(1e-4, frustum.slope)))
            : undefined;
          const legacyBeamDeg = !calibration && !fx.catalogId
            ? effectiveBeamAngleDeg(fx.optics, zoomScale)
            : undefined;
          const zoomQ = Math.round(visualZoom * 10000);
          const authoredQ = authoredBeamDeg !== undefined ? Math.round(authoredBeamDeg * 1000) : -1;
          const legacyQ = legacyBeamDeg !== undefined ? Math.round(legacyBeamDeg * 1000) : -1;
          const cache = fx.beamProfileCache;
          if (!cache.loaded || cache.zoomQ !== zoomQ || cache.authoredQ !== authoredQ || cache.legacyQ !== legacyQ) {
            cache.active = this.opticsDirector.resolveBeamProfileIntoSync(
              fx.catalogId,
              fx.type,
              visualZoom,
              authoredBeamDeg,
              legacyBeamDeg,
              cache,
            );
            cache.loaded = cache.active;
            cache.zoomQ = zoomQ;
            cache.authoredQ = authoredQ;
            cache.legacyQ = legacyQ;
          }
          if (cache.active) {
            opticVec.set(cache.beamRatio, cache.fieldRatio, cache.exponent, 1.0);
            if (!frustum && fx.catalogId) {
              const cutoffFarR = fx.aerialSupport.nearRadius + fx.aerialSupport.length * cache.cutoffSlope;
              const localCutoffFarR = cutoffFarR / Math.max(0.25, zoomScale);
              const maxDelta = Math.max(0, fx.aerialSupport.farRadius - fx.aerialSupport.nearRadius - 0.01);
              endRadiusDelta = THREE.MathUtils.clamp(fx.aerialSupport.farRadius - localCutoffFarR, 0, maxDelta);
            }
          } else {
            opticVec.set(0, 0, 2, 0);
          }
        } else {
          opticVec.set(0, 0, 2, 0);
        }
      } else {
        opticVec.set(0, 0, 2, 0);
      }
      fx.beamMat.uniforms.uEndRadiusDelta.value = endRadiusDelta;
      const goboSlot = this.opticsDirector.isGoboActive() && fx.type === 'beam' && this.opticsDirector.getDefaultGoboSlot() > 0
        ? this.opticsDirector.getDefaultGoboSlot()
        : 0;
      const goboRot = goboSlot > 0 ? t * 0.28 + fxSeed : 0;
      const goboFocus = goboSlot > 0 ? this.opticsDirector.getDefaultGoboFocusLod() : 0;
      const goboMix = goboSlot > 0 ? 1.0 : 0.0;
      (fx.beamMat.uniforms.uGobo.value as THREE.Vector4).set(goboSlot, goboRot, goboFocus, goboMix);

      // Live Beam Zoom (narrow razor beam vs wide flood).
      // Exclusive display ownership: pixel bars handled by CurtainBladeBatch keep beamMesh hidden.
      fx.beamMesh.scale.set(zoomScale, 1, zoomScale);
      fx.beamMesh.visible = !fx.useCurtainBlade && emitted > 0.001;
      // The pool shader already spreads incident power across the footprint.
      const poolIntensity = fx.root.visible ? previewFinalInt * fx.optics.fluxRatio : 0;
      fx.lastPoolIntensity = poolIntensity;
      this.beamPools?.add(
        fx.beamMesh,
        fx.type,
        fx.isFloor,
        previewTempCol,
        poolIntensity,
        fx.optics,
        previewPrismMix,
        previewPrismMix > 0.001 ? prismPhase(t, fxSeed) : 0,
        frustum,
        fx.prismTopology,
        goboSlot,
        goboRot,
        goboFocus,
        goboMix,
      );
      fx.lastPreviewIntensity = fx.root.visible ? previewFinalInt : 0;
      fx.lastPreviewR = previewTempCol.r;
      fx.lastPreviewG = previewTempCol.g;
      fx.lastPreviewB = previewTempCol.b;
      if (previewFinalInt > 0.001) {
        if (!this.beamPools || poolIntensity <= 0.001) {
          fx.head.updateWorldMatrix(true, false);
        }
        const he = fx.head.matrixWorld.elements;
        const sign = fx.isFloor ? 1 : -1;
        const ax = he[4] * sign;
        const ay = he[5] * sign;
        const az = he[6] * sign;
        const lenSq = ax * ax + ay * ay + az * az;
        const invLen = lenSq > 1e-12 ? 1 / Math.sqrt(lenSq) : 0;
        fx.lastWorldX = he[12];
        fx.lastWorldY = he[13];
        fx.lastWorldZ = he[14];
        fx.lastAimX = invLen > 0 ? ax * invLen : 0;
        fx.lastAimY = invLen > 0 ? ay * invLen : -1;
        fx.lastAimZ = invLen > 0 ? az * invLen : 0;
      }

      // Glowing optical fixture lens
      fx.lensMat.color.copy(previewTempCol).multiplyScalar(previewFinalInt * fx.optics.fluxRatio * 2.6);

      // Invalid or conflicting fixture footprints have start 0 and make no writes.
      // Clamp writes strictly to fx.dmxWidth so narrow catalogue modes (e.g. 1–6 ch PARs) never overwrite neighbours.
      const uBuf = this.simulatedDmxBuffer(fx.dmxUniverse);
      const physBuf = this.physicalDmxBuffer(fx.dmxUniverse);
      const serialPhysBuf = this.physicalDmxBuffer(fx.dmxUniverse, true);
      if (fx.dmxStart > 0) {
        const bytes = this.movingDmxBytes;
        bytes[0] = axisDmx(fx.currentPan, PAN_LIMIT);
        bytes[1] = axisDmx(fx.currentTilt, TILT_LIMIT);
        bytes[2] = Math.round(THREE.MathUtils.clamp(finalInt * 255, 0, 255));
        bytes[3] = Math.round(tempCol.r * 255);
        bytes[4] = Math.round(tempCol.g * 255);
        bytes[5] = Math.round(tempCol.b * 255);
        bytes[6] = Math.round(effZoom * 255);
        bytes[7] = groupDmxStrobe;
        writeDmxChannels(uBuf, fx.dmxStart, fx.dmxWidth, bytes);
        if (encodePhysical && fx.physicalClass.status === 'implemented') {
          const unitRgb = stepDeliveredUnitRgb(
            this.audioModState,
            fx.physRgbGov,
            clampedFinalInt,
            tempCol.r,
            tempCol.g,
            tempCol.b,
            blackoutActive || darkOpening,
            this.deliveredRgbScratch,
          );
          if (unitRgb.limited) {
            mod.flashLimited = true;
          }
          const ps = this.physicalUnitScratch;
          ps.blackout = blackoutActive;
          if (fx.physicalClass.personalityKey === 'etc-colorsource-par::1-Ch') {
            ps.dimmer = clampedFinalInt;
            ps.r = tempCol.r;
            ps.g = tempCol.g;
            ps.b = tempCol.b;
          } else {
            ps.dimmer = unitRgb.rgbDimmer;
            ps.r = unitRgb.r;
            ps.g = unitRgb.g;
            ps.b = unitRgb.b;
          }
          writePhysicalUnitBytes(physBuf, uBuf, fx.dmxStart, fx.dmxWidth, fx.physicalClass, ps, this.physicalDmxScratch, false);
          writePhysicalUnitBytes(serialPhysBuf, uBuf, fx.dmxStart, fx.dmxWidth, fx.physicalClass, ps, this.physicalDmxScratch, true);
        }
      }
    }

    const poolUploadBytes = this.beamPools?.finish() ?? 0;
    if (this.profiler) {
      this.profiler.curUploadBytes += poolUploadBytes;
    }
    this.atmosphereLook.step(dt, effHaze, master, roomGain, blackoutActive, darkOpening);
    this.fog.color.setRGB(
      this.atmosphereLook.getAppliedR(),
      this.atmosphereLook.getAppliedG(),
      this.atmosphereLook.getAppliedB(),
    );

    // 3. Update Volumetric RGB / Single-Color Laser Projectors & ILDA Playback
    const laserEnabled = (s.laser.enabled || b.laser) && master > 0.01;
    const globalLaserStrobeGate = mod.active && mod.laser.strobe.mapped ? (mod.laser.strobe.gateOn ? 1 : 0) : 1;
    const globalLaserBaseInt = mod.active && mod.laser.intensityMapped ? mod.laser.intensity : s.laser.intensity;
    const baseLaserInt = laserEnabled
      ? Math.min(1.5, (b.laser ? 1.0 : globalLaserBaseInt) * master * (1.0 + audioBoost * 0.38) * (b.laser ? 1 : globalLaserStrobeGate))
      : 0;
    const patIdx = PATTERN_INDEX[s.laser.pattern];
    const isConePattern = s.laser.pattern === 'tunnel' || s.laser.pattern === 'dual_cones';
    const ildaActive = Boolean(this.bakedIlda && this.bakedIlda.frameRanges.length > 0);
    if (ildaActive && laserEnabled) {
      this.ildaPlayTime += dt;
    }
    const ildaFrameIdx = ildaActive
      ? Math.floor(this.ildaPlayTime * this.ildaFps) % this.bakedIlda!.frameRanges.length
      : 0;

    let maxPreviewLaserInt = 0;
    const appliedLaserProjectors = this.appliedParams.laser.projectors;
    if (this.appliedLaserProjectorCount > 0) {
      for (let pk = 0; pk < this.appliedLaserProjectorCount; pk++) {
        delete appliedLaserProjectors[this.appliedLaserProjectorKeys[pk]];
      }
      this.appliedLaserProjectorCount = 0;
    }

    for (let ui = 0; ui < this.laserUnits.length; ui++) {
      const l = this.laserUnits[ui];
      const gdtfExternal = l.gdtf?.active === true;
      const override = projectorValue(s.laser.projectors, l);
      const count = override?.beamCount ?? s.laser.beamCount;
      const projectorMod = mod.active ? mod.laser.projectors[l.key] : undefined;
      const lMod = projectorMod ?? (mod.active ? mod.laser : null);
      const unitStrobeGate = lMod?.strobe.mapped && !b.laser ? (lMod.strobe.gateOn ? 1 : 0) : 1;
      const unitEffIntBase = lMod?.intensityMapped ? lMod.intensity : s.laser.intensity;
      const unitBaseLaserInt = laserEnabled
        ? Math.min(1.5, (b.laser ? 1.0 : unitEffIntBase) * master * (1.0 + audioBoost * 0.38) * unitStrobeGate)
        : 0;

      const effSpreadX = lMod?.spreadMapped ? lMod.spreadX : s.laser.spreadX;
      const effSpreadY = lMod?.spreadMapped ? lMod.spreadY : s.laser.spreadY;
      const effSpeed = lMod?.speedMapped ? lMod.speed : s.laser.speed;
      const effRotation = lMod?.rotationMapped ? lMod.rotation : s.laser.rotation;
      // DMX strobe rate: zero when audio-mapped, raw look strobe otherwise (invariant of preview setting).
      const effLaserStrobe = lMod?.strobe.mapped ? 0 : s.laser.strobe;
      // Preview laser blanking + emission governor (Codex review-06 R5): governs `s.laser.enabled`,
      // `b.laser`, `s.laser.intensity` ramps, and custom/preset `colorA/B` flips to <= 3/s while keeping off/blackout instant.
      const previewLaserEnabled = (s.laser.enabled || b.laser) && previewMaster > 0.01;
      const previewLaserGate =
        roomLimited && !lMod?.strobe.mapped && !b.laser ? previewFlash.laserStrobeMultiplier : 1;
      const rawPreviewUnitBaseLaserInt = previewLaserEnabled
        ? Math.min(1.5, (b.laser ? 1.0 : unitEffIntBase) * previewMaster * (1.0 + audioBoost * 0.38) * unitStrobeGate * previewLaserGate)
        : 0;
      const rawPreviewUnitInt = Math.min(1.5, rawPreviewUnitBaseLaserInt * laserPowerPresence(l.laserSpec));
      const previewShaderLaserStrobe = previewFlash.bypassLaserShaderStrobe ? 0 : effLaserStrobe;

      if (lMod?.speedMapped) {
        this.laserSpeedPhaseOffsets[ui] = (this.laserSpeedPhaseOffsets[ui] ?? 0) + dt * ((0.45 + effSpeed * 2.6) - (0.45 + s.laser.speed * 2.6));
      }
      if (lMod?.rotationMapped) {
        this.laserRotPhaseOffsets[ui] = (this.laserRotPhaseOffsets[ui] ?? 0) + dt * (effRotation - s.laser.rotation);
      }
      const speedPhaseOff = this.laserSpeedPhaseOffsets[ui] ?? 0;
      const rotPhaseOff = this.laserRotPhaseOffsets[ui] ?? 0;

      if (projectorMod) {
        appliedLaserProjectors[l.key] = {
          intensity: Math.min(1, unitBaseLaserInt),
          speed: effSpeed,
          rotation: effRotation,
          spreadX: effSpreadX,
          spreadY: effSpreadY,
          strobeGateOn: unitStrobeGate > 0,
        };
        this.appliedLaserProjectorKeys[this.appliedLaserProjectorCount++] = l.key;
      }

      // Single source of truth for laser pitch (shared with laserSafety.ts; always uses base s.laser).
      if (!gdtfExternal) l.root.rotation.x = laserPitch(l.isFloor, s.laser, t, l.index);

      // Single-color diode constraints + preview flash governor enforced with zero per-frame allocations.
      const su = l.sheetMat.uniforms;
      const shaderColorMode = this.applyLaserColors(
        l.singleColor,
        override?.colorMode ?? s.laser.colorMode,
        previewPrimaryColor,
        previewAccentColor,
        override?.colorA ?? s.laser.colorA,
        override?.colorB ?? s.laser.colorB,
        this.governedLaserColorA,
        this.governedLaserColorB,
      );
      const governedLaser = stepPreviewLaserUnit(
        this.previewFlashState,
        l.previewLaserGov,
        roomLimited,
        blackoutActive || darkOpening || gdtfExternal,
        gdtfExternal ? 0 : rawPreviewUnitInt,
        this.governedLaserColorA,
        this.governedLaserColorB,
        su.uColorA.value,
        su.uColorB.value,
      );
      const previewUnitInt = governedLaser.intensity;
      const previewLaserVisible = previewUnitInt > 0.001;
      if (l.root.visible && previewUnitInt > maxPreviewLaserInt) maxPreviewLaserInt = previewUnitInt;
      this.previewFlashOut.activeLimiting =
        this.previewFlashOut.activeLimiting || governedLaser.limited;
      su.uColorMode.value = shaderColorMode;

      if (ildaActive && this.bakedIlda && l.ildaMesh && l.ildaMat) {
        // Hide procedural sheet/cone meshes while ILDA frame clip is active.
        l.sheetMesh.visible = false;
        l.coneMesh.visible = false;
        l.innerConeMesh.visible = false;

        const effectiveMode: IldaRenderMode =
          l.laserSpec?.capability === 'beam' && this.ildaRenderMode === 'graphic'
            ? 'beam'
            : this.ildaRenderMode;
        const dr = this.bakedIlda.drawRangeFor(ildaFrameIdx, effectiveMode, this.ildaDrawRangeScratch);
        const frameRange = this.bakedIlda.frameRanges[ildaFrameIdx];
        const refreshHz = laserRefreshHz(l.laserSpec?.scanSpeedKpps, frameRange.sourcePointCount);
        const flicker = flickerIntensityMultiplier(refreshHz, t, roomLimited);

        l.ildaMesh.geometry.setDrawRange(dr.start, dr.count);
        const tangents = ildaScanTangents(l.laserSpec?.maxScanAngleDeg, effSpreadX, effSpreadY);
        l.ildaMesh.scale.set(tangents.scaleX, tangents.scaleY, 1);
        const ildaRoll = effRotation * Math.sin(t * (0.4 + s.laser.speed * 1.4) + speedPhaseOff * 0.54 + l.index) * LASER_ILDA_ROLL_SCALE;
        l.ildaMesh.rotation.z = ildaRoll;

        const hazeGain = 0.35 + 0.65 * effHaze;
        const ildaGain = Math.min(1.5, previewUnitInt * flicker * hazeGain);
        if (l.singleColor) {
          l.ildaMat.color.copy(l.singleColor).multiplyScalar(ildaGain);
        } else {
          l.ildaMat.color.setRGB(ildaGain, ildaGain, ildaGain);
        }
        l.ildaLastFrame = ildaFrameIdx;
        l.ildaLastMode = effectiveMode;
        l.ildaLastScaleX = tangents.scaleX;
        l.ildaLastScaleY = tangents.scaleY;
        l.ildaLastRoll = ildaRoll;
        l.ildaLastGain = Math.min(1.5, previewUnitInt * flicker);
        l.ildaLastHaze = effHaze;
        l.ildaLastVisible = previewLaserVisible && dr.count > 0;
        let selectedPath: 'line' | 'ribbon' | 'none' = previewLaserVisible && dr.count > 0 ? 'line' : 'none';
        if (this.renderSettings.ildaScanEnergy && l.ildaRibbon) {
          const ribbon = l.ildaRibbon;
          const ribbonFrame = ribbon.updateFrame(ildaFrameIdx, effectiveMode);
          ribbon.mesh.scale.set(tangents.scaleX, tangents.scaleY, 1);
          ribbon.mesh.rotation.z = ildaRoll;
          ribbon.setAppearance(Math.min(1.5, previewUnitInt * flicker), effHaze, l.singleColor);
          if (previewLaserVisible && ribbonFrame.active) selectedPath = 'ribbon';
          else if (!ribbonFrame.fallback) selectedPath = 'none';
        }
        // The legacy GL line has no per-eye near fade. Keep only the audited ribbon path in XR.
        if ((this.webXrLease || this.xrShowLighting) && selectedPath === 'line') selectedPath = 'none';
        this.selectIldaPath(l, selectedPath);
        l.apertureMat.color.copy(su.uColorA.value).multiplyScalar(previewUnitInt * flicker * 2.6);
      } else {
        l.ildaLastVisible = false;
        this.selectIldaPath(l, 'none');
        const shapes = this.laserShape(override?.patternSegments ?? s.laser.patternSegments ?? DEFAULT_LASER_RESOLUTION);
        l.sheetMesh.geometry = shapes.sheet;
        l.coneMesh.geometry = shapes.cone;
        l.innerConeMesh.geometry = shapes.cone;
        l.sheetMesh.visible = previewLaserVisible && !isConePattern;
        l.coneMesh.visible = previewLaserVisible && isConePattern;
        // Wave C3 (L12 Step 2): collapse dual_cones inner shell in xr-show and assign full beam count to outer shell
        // so Signal Tower Section 9 stays strictly <= 165 calls / 420k triangles per eye.
        l.innerConeMesh.visible = previewLaserVisible && s.laser.pattern === 'dual_cones' && count > 1 && !this.xrShowLighting;

        // Subtle roll rotation on sheet patterns when rotation slider > 0 (phase-continuous under modulation)
        const rotPhase = t * s.laser.rotation + rotPhaseOff;
        const rollAngle = isConePattern
          ? 0
          : s.laser.pattern === 'matrix'
            ? (l.index % 2 === 0 ? 0.0 : Math.PI / 2) + rotPhase * 0.65
            : Math.sin(rotPhase * 1.4 + l.index) * effRotation * LASER_SHEET_ROLL_SCALE;
        l.sheetMesh.rotation.z = rollAngle;

        // Update sheet uniforms
        su.uIntensity.value = previewUnitInt;
        su.uHaze.value = effHaze;
        su.uTime.value = t;
        su.uPhaseOffset.value = speedPhaseOff;
        su.uPattern.value = patIdx;
        su.uBeamCount.value = count;
        su.uSpeed.value = s.laser.speed;
        su.uSpreadX.value = effSpreadX;
        su.uSpreadY.value = effSpreadY;
        su.uStrobe.value = previewShaderLaserStrobe;
        su.uAudioPulse.value = previewFlash.beatPulse;

        // Update cone / dual cone uniforms
        for (let pass = 0; pass < 2; pass++) {
          const mesh = pass === 0 ? l.coneMesh : l.innerConeMesh;
          if (!mesh.visible) continue;
          const dirMult = pass === 0 ? 1 : -1.45;
          const cu = (pass === 0 ? l.coneMat : l.innerConeMat).uniforms;
          cu.uColorA.value.copy(dirMult < 0 ? su.uColorB.value : su.uColorA.value);
          cu.uColorB.value.copy(dirMult < 0 ? su.uColorA.value : su.uColorB.value);
          cu.uColorMode.value = su.uColorMode.value;
          cu.uIntensity.value = previewUnitInt;
          cu.uHaze.value = effHaze;
          cu.uTime.value = t;
          cu.uPhaseOffset.value = speedPhaseOff;
          cu.uRotOffset.value = rotPhaseOff * dirMult;
          cu.uBeamCount.value = s.laser.pattern === 'dual_cones' && !this.xrShowLighting
            ? (dirMult < 0 ? Math.floor(count / 2) : Math.ceil(count / 2)) : count;
          cu.uSpeed.value = s.laser.speed;
          cu.uSpreadX.value = effSpreadX;
          cu.uSpreadY.value = effSpreadY;
          cu.uRotation.value = s.laser.rotation * dirMult;
          cu.uStrobe.value = previewShaderLaserStrobe;
          cu.uAudioPulse.value = previewFlash.beatPulse;
        }

        l.apertureMat.color.copy(su.uColorA.value).multiplyScalar(previewUnitInt * 2.6);
      }

      // Write Laser DMX Universe channels using unscaled authored unitBaseLaserInt & authored colors
      // (never preview flash slew or visual power presence), clamped strictly to l.dmxWidth.
      const uBuf = this.simulatedDmxBuffer(l.dmxUniverse);
      const physBuf = this.physicalDmxBuffer(l.dmxUniverse);
      if (l.dmxStart > 0) {
        const dmxColorMode = this.applyLaserColors(
          l.singleColor,
          override?.colorMode ?? s.laser.colorMode,
          primaryColor,
          accentColor,
          override?.colorA ?? s.laser.colorA,
          override?.colorB ?? s.laser.colorB,
          tempCol,
          previewTempCol,
        );
        const dv = this.laserDmxScratchValues;
        dv.enabled = laserEnabled;
        dv.intensity = Math.min(1, unitBaseLaserInt);
        dv.patternIndex = patIdx;
        dv.spreadX = effSpreadX;
        dv.spreadY = effSpreadY;
        dv.speed = effSpeed;
        dv.rotation = effRotation;
        dv.tilt = s.laser.tilt;
        dv.beamCount = count;
        dv.strobe = effLaserStrobe;
        dv.colorR = tempCol.r;
        dv.colorG = tempCol.g;
        dv.colorB = tempCol.b;
        dv.colorModeIndex = dmxColorMode;
        dv.scanRateNorm = l.laserSpec ? Math.min(1, l.laserSpec.scanSpeedKpps / 40) : 0;
        const dmxBytes = encodeLaserDmxChannels(l.resolvedMode, dv, l.dmxScratch);
        writeDmxChannels(uBuf, l.dmxStart, l.dmxWidth, dmxBytes);
        const ps = this.physicalUnitScratch;
        ps.blackout = blackoutActive;
        if (this.inhibitedLaserKeys.has(l.key)) {
          // Session-inhibited laser projector: force physical DMX to neutral 0 with no cue/bump bypass.
          const ch = l.dmxStart - 1;
          const clampedW = Math.min(l.dmxWidth, physBuf.length - ch);
          if (ch >= 0 && clampedW > 0) physBuf.fill(0, ch, ch + clampedW);
        } else if (encodePhysical) {
          writePhysicalUnitBytes(physBuf, uBuf, l.dmxStart, l.dmxWidth, l.physicalClass, ps, this.physicalDmxScratch);
        }
      }
    }
    const laserInt = this.laserUnits.length ? maxPreviewLaserInt : (roomLimited ? 0 : baseLaserInt);

    // 4. Update Audience Blinders & LED Strobes (governed via stepDeliveredBrightness for review-06 R3)
    const effBlinder = stepDeliveredBrightness(
      this.audioModState,
      'blinder',
      rawEffBlinder,
      blackoutActive || darkOpening,
    );
    const blinderGovLimited = !blackoutActive && !darkOpening && effBlinder < rawEffBlinder - 1e-4;
    if (blinderGovLimited) {
      mod.flashLimited = true;
    }
    const governedPreviewBlinder = clampXrRenderBlinder(
      artNetPreview
        ? this.blinderPreview.deliver(artNetPreview, this.previewFlashState, nowMs,
          previewFlash.blinder, rawEffBlinder, previewMaster, blackoutActive || darkOpening, roomLimited)
        : previewFlash.blinder,
      xrRenderClampActive,
    );
    const deskPreviewBlinder = this.previewHasBlinders ? governedPreviewBlinder : 0;
    if (artNetPreview && this.blinderPreview.limited) previewFlash.activeLimiting = true;
    // Both desktop Studio and XR (including Editor-VR, guarded by complete render-domain XR clamp
    // in B4 Commit 3 and the XR budget fallback ladder) render coronas when enabled.
    const glareAllowed = this.glareUserEnabled && this.opticsDirector.isGlareAllowedInCurrentMode();
    this.glareSystem.beginFrame();

    const blinderTintLevel = Math.pow(THREE.MathUtils.clamp(deskPreviewBlinder / 0.55, 0, 1), 0.65);
    // Visual-only first-order halogen filament response on desk/demo blinders (never feeds DMX).
    stepTungstenFilament(
      this.blinderTungsten,
      artNetPreview ? 0 : deskPreviewBlinder,
      dt,
      blackoutActive || darkOpening || previewMaster <= 0.001,
      TUNGSTEN_PRESETS['fast-dwe'],
    );
    const tungstenLevel = clampXrRenderBlinder(
      artNetPreview ? deskPreviewBlinder : this.blinderTungsten.luminance,
      xrRenderClampActive,
    );
    const warmAmber = artNetPreview
      ? (demo
          ? this.blinderRedshiftColor.copy(this.blinderDeepAmberColor).lerp(this.blinderWarmTungstenColor, blinderTintLevel)
          : this.warmAmberColor)
      : this.tungstenColorScratch.setRGB(this.blinderTungsten.r, this.blinderTungsten.g, this.blinderTungsten.b);
    let gdtfBlinder = 0;
    for (const bl of this.blinders) {
      let visualLevel = 0;
      if (bl.gdtf?.active) {
        const level = clampXrRenderBlinder(
          this.gdtfLight(bl.gdtf, previewTempCol, previewMaster, blackoutActive || darkOpening),
          xrRenderClampActive,
        );
        if (xrRenderClampActive) bl.gdtf.rendered.intensity = level;
        if (bl.root.visible) gdtfBlinder = Math.max(gdtfBlinder, level);
        bl.lensMat.color.copy(previewTempCol).multiplyScalar(level * 4.2);
        visualLevel = level;
      } else {
        const level = clampXrRenderBlinder(
          artNetPreview ? this.blinderPreview.level(bl.binding.unitId) : tungstenLevel,
          xrRenderClampActive,
        );
        bl.lensMat.color.copy(warmAmber).multiplyScalar(level * 4.2);
        visualLevel = level;
      }
      if (glareAllowed && bl.root.visible && visualLevel > 0.02) {
        const be = bl.root.matrixWorld.elements;
        const c = bl.gdtf?.active ? previewTempCol : warmAmber;
        this.glareSystem.addEmitter(
          be[12], be[13], be[14],
          0, -0.22, 0.975,
          4.8,
          c.r, c.g, c.b,
          visualLevel * 1.45,
          0.44,
          GLARE_STYLE_TUNGSTEN,
        );
      }
      if (bl.start) {
        bl.buffer[bl.start - 1] = Math.round(THREE.MathUtils.clamp(effBlinder, 0, 1) * 255);
        const ps = this.physicalUnitScratch;
        ps.blackout = blackoutActive;
        ps.blinder = THREE.MathUtils.clamp(effBlinder, 0, 1);
        if (encodePhysical) writePhysicalUnitBytes(bl.physBuffer, bl.buffer, bl.start, bl.width ?? 1, bl.physicalClass, ps, this.physicalDmxScratch);
      }
    }
    const previewBlinder = clampXrRenderBlinder(Math.max(tungstenLevel, gdtfBlinder), xrRenderClampActive);
    this.blinderLight.color.copy(warmAmber);
    this.blinderLight.intensity = previewBlinder * 75;

    const strobeBarAudioMapped = mod.active && (mod.strobeBar.strobe.mapped || mod.strobeBar.dimmerMapped);
    const rawStrobeBarBright = xrRenderClampActive
      ? 0
      : strobeBarAudioMapped
        ? (b.strobe && strobeFlashOn
            ? 3.8 * master
            : Math.max(mod.strobeBar.strobe.mapped && mod.strobeBar.strobe.gateOn ? 1 : 0, mod.strobeBar.dimmerMapped ? mod.strobeBar.dimmer : 0) * 3.8 * master)
        : (effectiveStrobe > 0.03 && strobeFlashOn
            ? 3.8 * master
            : !demo && s.audioReactive && audio.beat && master > 0.2
              ? 2.2 * master * (openingStep === undefined ? 1 : THREE.MathUtils.lerp(demoFade(openingStep, 256, 384), 1, manualMix))
              : 0);
    const rawBarGate = rawStrobeBarBright > 0.01 ? 1.0 : 0.06;
    const deliveredBarGate = stepDeliveredStrobeGate(this.audioModState, 'bar', rawBarGate, blackoutActive);
    const barGateLimited = deliveredBarGate < 0.5 && rawBarGate >= 0.5;
    if (barGateLimited) {
      mod.flashLimited = true;
    }
    const strobeBarBrightBeforeCap = barGateLimited ? 0 : rawStrobeBarBright;
    const strobeBarBright = stepDeliveredBrightness(
      this.audioModState,
      'bar',
      strobeBarBrightBeforeCap / 3.8,
      blackoutActive || darkOpening,
    ) * 3.8;
    if (!blackoutActive && !darkOpening && strobeBarBright < strobeBarBrightBeforeCap - 0.01) {
      mod.flashLimited = true;
    }
    const strobeBarDmxRate = strobeBarAudioMapped || b.strobe ? 0 : Math.round(255 * effectiveStrobe);
    const strobeBarFlash = !barGateLimited && (strobeBarAudioMapped ? strobeBarBright > 0.01 : (effectiveStrobe > 0.03 && strobeFlashOn));
    const previewBarDeliveredGate = stepPreviewDeliveredGate(
      this.previewFlashState,
      'bar',
      roomLimited ? deliveredBarGate : (effectiveStrobe > 0.03 ? (rawPreviewFlashOn ? 1.0 : 0.06) : deliveredBarGate),
      blackoutActive || darkOpening,
      roomLimited,
    );
    const previewBarSuppressed = roomLimited && previewBarDeliveredGate < 0.5 && deliveredBarGate >= 0.5;
    const previewStrobeBarFlash = xrRenderClampActive
      ? false
      : roomLimited
        ? (!previewBarSuppressed && strobeBarFlash && strobeBarBright > 0.01)
        : (strobeBarAudioMapped ? (b.strobe ? rawPreviewFlashOn : strobeBarFlash) : (effectiveStrobe > 0.03 && rawPreviewFlashOn));
    const previewStrobeBarBright = xrRenderClampActive
      ? 0
      : roomLimited
        ? ((barGateLimited || previewBarSuppressed) ? 0 : (master > 1e-4 ? strobeBarBright * (previewMaster / master) : 0))
        : (effectiveStrobe > 0.03
            ? (rawPreviewFlashOn ? 3.8 * previewMaster : 0)
            : strobeBarBright);
    let hasDeskStrobe = this.strobes.length === 0;
    let gdtfStrobe = 0;
    for (const st of this.strobes) {
      if (st.start) {
        const w = st.width ?? 2;
        const bytes = this.strobeDmxBytes;
        bytes[0] = Math.round(255 * strobeBarBright / 3.8);
        bytes[1] = strobeBarDmxRate;
        writeDmxChannels(st.buffer, st.start, w, bytes);
        const ps = this.physicalUnitScratch;
        ps.blackout = blackoutActive;
        if (encodePhysical) writePhysicalUnitBytes(st.physBuffer, st.buffer, st.start, w, st.physicalClass, ps, this.physicalDmxScratch);
      }
      const strobeLensWhite = roomLimited
        ? (strobeBarAudioMapped
            ? (b.strobe && strobeFlashOn) || (mod.strobeBar.strobe.mapped && mod.strobeBar.strobe.gateOn)
            : strobeFlashOn)
        : (strobeBarAudioMapped
            ? (b.strobe && rawPreviewFlashOn) || (mod.strobeBar.strobe.mapped && mod.strobeBar.strobe.gateOn)
            : rawPreviewFlashOn);
      if (st.gdtf?.active) {
        const level = clampXrRenderStrobe(
          this.gdtfLight(st.gdtf, previewTempCol, previewMaster, blackoutActive || darkOpening || xrRenderClampActive),
          xrRenderClampActive,
        );
        if (xrRenderClampActive) st.gdtf.rendered.intensity = 0;
        if (st.root.visible) gdtfStrobe = Math.max(gdtfStrobe, level);
        st.lensMat.color.copy(previewTempCol).multiplyScalar(level * 3.8);
        if (glareAllowed && st.root.visible && level > 0.02) {
          const se = st.root.matrixWorld.elements;
          this.glareSystem.addEmitter(se[12], se[13], se[14], 0, -0.15, 0.988, 5.2, previewTempCol.r, previewTempCol.g, previewTempCol.b, level * 1.4, 0.38, GLARE_STYLE_STROBE);
        }
      } else {
        hasDeskStrobe = true;
        const stColor = strobeLensWhite ? this.whiteColor : previewPrimaryColor;
        st.lensMat.color.copy(stColor).multiplyScalar(previewStrobeBarBright);
        if (glareAllowed && st.root.visible && previewStrobeBarBright > 0.05) {
          const se = st.root.matrixWorld.elements;
          this.glareSystem.addEmitter(se[12], se[13], se[14], 0, -0.15, 0.988, 5.2, stColor.r, stColor.g, stColor.b, Math.min(2.0, previewStrobeBarBright * 0.45), 0.38, GLARE_STYLE_STROBE);
        }
      }
    }
    if (glareAllowed && !blackoutActive && !darkOpening && previewMaster > 0.001) {
      for (let i = 0; i < this.movingFixtures.length; i++) {
        const fx = this.movingFixtures[i];
        const intensity = fx.lastPreviewIntensity;
        if (intensity <= 0.02 || !fx.root.visible) continue;
        const isWash = fx.type === 'wash';
        const ox = fx.lastWorldX + fx.lastAimX * fx.lensOffsetY;
        const oy = fx.lastWorldY + fx.lastAimY * fx.lensOffsetY;
        const oz = fx.lastWorldZ + fx.lastAimZ * fx.lensOffsetY;
        this.glareSystem.addEmitter(
          ox, oy, oz,
          fx.lastAimX, fx.lastAimY, fx.lastAimZ,
          isWash ? 5.5 : 18.0,
          fx.lastPreviewR, fx.lastPreviewG, fx.lastPreviewB,
          Math.min(2.4, intensity * fx.optics.fluxRatio * (isWash ? 0.72 : 1.15)),
          isWash ? 0.34 : 0.28,
          isWash ? GLARE_STYLE_WASH : GLARE_STYLE_BEAM,
        );
      }
    }
    this.glareSystem.finishFrame(blackoutActive || darkOpening || previewMaster <= 0.001 || !glareAllowed);
    // Batched multi-cell emissive faces + governed Pixel FX + exclusive Aerial Curtain Blades.
    // Replaces legacy per-cell sine modulation with flash-governed PixelFxEngine output.
    // Strictly gated by previewMaster and instant hard blackout; MAC Aura XB has 0 localCells.
    const multiCellBlackout = blackoutActive || darkOpening || previewMaster <= 0.001;
    this.multiCellFaces.beginFrame();
    this.opticsDirector.beginPixelFxFrame();
    const pixelFxCfg = this.opticsDirector.getActivePixelFx();
    const pixelFxLoaded = this.opticsDirector.isPixelFxLoaded();
    const isXrSession = this.renderer.xr.isPresenting || Boolean(this.webXrLease);
    const curtainBatch = this.opticsDirector.getCurtainBladeBatch();
    const pxAudio = this.pixelFxAudioScratch;
    pxAudio.energy = audio.energy;
    pxAudio.bass = previewFlash.bass;
    pxAudio.mid = previewFlash.mid;
    pxAudio.high = previewFlash.high;
    const pxIn = this.pixelFxInputScratch;
    pxIn.audio = pxAudio;
    pxIn.config = pixelFxCfg as typeof pxIn.config;
    pxIn.timeSec = t;
    pxIn.clockMs = this.previewFlashState.clockMs;
    pxIn.accentR = previewAccentColor.r;
    pxIn.accentG = previewAccentColor.g;
    pxIn.accentB = previewAccentColor.b;
    pxIn.blackout = multiCellBlackout;
    pxIn.isXr = isXrSession;
    pxIn.flashLimited = roomLimited;
    pxIn.sharedClock = this.previewFlashState.budgetClock;

    for (let i = 0; i < this.movingFixtures.length; i++) {
      const fx = this.movingFixtures[i];
      if (!fx.localCells.length) continue;
      const uZones = fx.beamMat.uniforms.uZones.value as THREE.Vector4;
      const uCells0 = fx.beamMat.uniforms.uCells0.value as THREE.Vector4;
      const uCells1 = fx.beamMat.uniforms.uCells1.value as THREE.Vector4;
      const visibleLit = !multiCellBlackout && fx.root.visible && fx.lastPreviewIntensity > 0.01;

      let governedOut: import('./pixelFxEngine').PixelFxEvalOutput | null = null;
      if (pixelFxLoaded) {
        pxIn.fixtureKey = fx.unitId;
        pxIn.cellCount = fx.localCells.length;
        pxIn.cellLayout = this.opticsDirector.resolvePixelCellLayoutSync(fx.catalogId);
        pxIn.fixtureR = fx.lastPreviewR;
        pxIn.fixtureG = fx.lastPreviewG;
        pxIn.fixtureB = fx.lastPreviewB;
        pxIn.baseIntensity = visibleLit ? fx.lastPreviewIntensity : 0;
        pxIn.blackout = multiCellBlackout || !visibleLit;
        pxIn.fixturePhaseOffset = (fx.index * 0.13) % 1;
        governedOut = this.opticsDirector.evaluatePixelFxSync(pxIn);
      }

      if (!visibleLit) {
        uZones.set(0, 0, 0, 0);
        uCells0.set(0, 0, 0, 0);
        uCells1.set(0, 0, 0, 0);
        continue;
      }

      const he = fx.head.matrixWorld.elements;
      const sign = fx.isFloor ? 1 : -1;
      const rx = he[0], ry = he[1], rz = he[2];
      const ux = he[8], uy = he[9], uz = he[10];
      const nx = he[4] * sign, ny = he[5] * sign, nz = he[6] * sign;
      const faceOffset = fx.lensOffsetY + 0.008;
      const fxCx = he[12] + nx * faceOffset;
      const fxCy = he[13] + ny * faceOffset;
      const fxCz = he[14] + nz * faceOffset;
      const faceGain = fx.optics.fluxRatio * 2.2;

      for (let c = 0; c < fx.localCells.length; c++) {
        const cell = fx.localCells[c];
        const isAura = cell.group === 'aura';
        const auraTrim = isAura ? 0.85 : 1.0;
        let cr: number;
        let cg: number;
        let cb: number;
        let gain: number;
        if (governedOut && governedOut.active) {
          cr = governedOut.deliveredRgb[c * 3];
          cg = governedOut.deliveredRgb[c * 3 + 1];
          cb = governedOut.deliveredRgb[c * 3 + 2];
          // `deliveredRgb` carries clamped `clamp01(lastPreviewIntensity)`; preserve >1.0 audio-boost headroom and aura trim.
          gain = Math.max(1.0, fx.lastPreviewIntensity) * faceGain * auraTrim;
        } else {
          cr = isAura ? previewAccentColor.r : fx.lastPreviewR;
          cg = isAura ? previewAccentColor.g : fx.lastPreviewG;
          cb = isAura ? previewAccentColor.b : fx.lastPreviewB;
          gain = fx.lastPreviewIntensity * faceGain * auraTrim;
        }
        this.multiCellFaces.pushCell(
          fx.localCellKeys[c],
          fxCx + rx * cell.localX + ux * cell.localY + nx * cell.localZ,
          fxCy + ry * cell.localX + uy * cell.localY + ny * cell.localZ,
          fxCz + rz * cell.localX + uz * cell.localY + nz * cell.localZ,
          rx, ry, rz,
          ux, uy, uz,
          cell.halfWidth,
          cell.halfHeight,
          cell.roundness,
          gain,
          cr, cg, cb,
        );
      }

      if (governedOut && governedOut.active) {
        uZones.set(
          governedOut.deliveredZones[0],
          governedOut.deliveredZones[1],
          governedOut.deliveredZones[2],
          governedOut.deliveredZones[3],
        );
        if (this.renderTier === 'low') {
          // Low tier uses 4 governed macro-zones fallback (`uCells1.w = 4`).
          uCells0.set(0, 0, 0, 0);
          uCells1.set(0, 0, 0, 4);
        } else {
          uCells0.set(
            governedOut.packedCells0[0],
            governedOut.packedCells0[1],
            governedOut.packedCells0[2],
            governedOut.packedCells0[3],
          );
          uCells1.set(
            governedOut.packedCells1[0],
            governedOut.packedCells1[1],
            governedOut.packedCells1[2],
            governedOut.packedCells1[3],
          );
        }
      } else {
        uZones.set(1, 1, 1, 1);
        uCells0.set(0, 0, 0, 0);
        uCells1.set(0, 0, 0, 0);
      }

      // High-tier exclusive Aerial Curtain Blade for pixel bars (X4 Bar 20, PXL Bar 16).
      if (fx.useCurtainBlade && curtainBatch && governedOut && this.opticsDirector.isCurtainBladesAllowedInCurrentMode()) {
        const bar = this.curtainBarScratch;
        const throwLen = fx.aerialSupport.length;
        bar.originX = fxCx;
        bar.originY = fxCy;
        bar.originZ = fxCz;
        bar.rightX = rx * fx.barWidthM;
        bar.rightY = ry * fx.barWidthM;
        bar.rightZ = rz * fx.barWidthM;
        bar.dirX = nx * throwLen;
        bar.dirY = ny * throwLen;
        bar.dirZ = nz * throwLen;
        bar.nearWidthScale = 0.94;
        bar.farWidthScale = Math.max(1.05, 1.0 + fx.lastZoomScale * 1.15);
        bar.softness = Number(fx.beamMat.uniforms.uSoftness.value);
        bar.haze = effHaze;
        bar.colorR = fx.lastPreviewR;
        bar.colorG = fx.lastPreviewG;
        bar.colorB = fx.lastPreviewB;
        // `deliveredIntensity` is normalized relative to the fixture's peak emitted RGB,
        // so passing `uIntensity` directly preserves exact brightness parity with zero dimmer/color squaring.
        bar.intensity = Number(fx.beamMat.uniforms.uIntensity.value);
        bar.seed = Number(fx.beamMat.uniforms.uSeed.value);
        bar.timeSec = t;
        bar.zones = governedOut.deliveredZones;
        bar.packedCells0 = governedOut.packedCells0;
        bar.packedCells1 = governedOut.packedCells1;
        if (!governedOut.active) {
          // Uniform curtain across all cells when pixelFx is 'off'
          const uniformCount = Math.min(20, fx.localCells.length);
          for (let ci = 0; ci < uniformCount; ci++) {
            governedOut.deliveredIntensity[ci] = 1.0;
          }
          bar.zones[0] = 1; bar.zones[1] = 1; bar.zones[2] = 1; bar.zones[3] = 1;
          bar.packedCells0[0] = 16_777_215;
          bar.packedCells0[1] = 16_777_215;
          bar.packedCells0[2] = 16_777_215;
          bar.packedCells0[3] = 16_777_215;
          bar.packedCells1[0] = 16_777_215;
          bar.packedCells1[1] = uniformCount >= 18 ? 16_777_215 : 255; // cell 15 = 255 (16-cell PXL Bar 16)
          bar.packedCells1[2] = uniformCount >= 20 ? (255 + 256 * 255) : 0;
          bar.packedCells1[3] = uniformCount;
        }
        curtainBatch.pushBar(bar);
      }
    }

    for (let i = 0; i < this.strobes.length; i++) {
      const st = this.strobes[i];
      if (!st.localCells.length) continue;
      const tubeLevel = multiCellBlackout ? 0 : Math.min(3.4, previewStrobeBarBright);
      const plateLevel = tubeLevel > 0.01 ? Math.min(2.4, previewStrobeBarBright * 0.45) : 0;
      const lit = !multiCellBlackout && st.root.visible && (plateLevel > 0.01 || tubeLevel > 0.01);

      let strobeOut: import('./pixelFxEngine').PixelFxEvalOutput | null = null;
      if (pixelFxLoaded) {
        pxIn.fixtureKey = st.unitKey;
        pxIn.cellCount = st.localCells.length;
        pxIn.cellLayout = this.opticsDirector.resolvePixelCellLayoutSync(st.catalogId);
        pxIn.fixtureR = previewPrimaryColor.r;
        pxIn.fixtureG = previewPrimaryColor.g;
        pxIn.fixtureB = previewPrimaryColor.b;
        pxIn.baseIntensity = lit ? Math.min(1, plateLevel / 2.4) : 0;
        pxIn.blackout = multiCellBlackout || !lit;
        pxIn.fixturePhaseOffset = (st.index * 0.19) % 1;
        strobeOut = this.opticsDirector.evaluatePixelFxSync(pxIn);
      }
      if (!lit) continue;

      const se = st.root.matrixWorld.elements;
      const rx = se[0], ry = se[1], rz = se[2];
      const ux = se[4], uy = se[5], uz = se[6];
      const nx = se[8], ny = se[9], nz = se[10];
      const cx0 = se[12] + nx * st.faceDepthZ;
      const cy0 = se[13] + ny * st.faceDepthZ;
      const cz0 = se[14] + nz * st.faceDepthZ;
      for (let c = 0; c < st.localCells.length; c++) {
        const cell = st.localCells[c];
        const isTube = cell.group === 'strobe-tube';
        let cr: number;
        let cg: number;
        let cb: number;
        let gain: number;
        if (strobeOut && strobeOut.active && !isTube) {
          cr = strobeOut.deliveredRgb[c * 3];
          cg = strobeOut.deliveredRgb[c * 3 + 1];
          cb = strobeOut.deliveredRgb[c * 3 + 2];
          // `plateLevel` is pre-capped to <= 2.4 above, so `baseIntensity = plateLevel / 2.4 <= 1` and `deliveredRgb * 2.4 === color * plateLevel`.
          gain = 2.4;
        } else {
          gain = isTube ? tubeLevel : plateLevel;
          cr = isTube ? 1.0 : previewPrimaryColor.r;
          cg = isTube ? 1.0 : previewPrimaryColor.g;
          cb = isTube ? 1.0 : previewPrimaryColor.b;
        }
        if (gain <= 0.01) continue;
        this.multiCellFaces.pushCell(
          st.localCellKeys[c],
          cx0 + rx * cell.localX + ux * cell.localY + nx * cell.localZ,
          cy0 + ry * cell.localX + uy * cell.localY + ny * cell.localZ,
          cz0 + rz * cell.localX + uz * cell.localY + nz * cell.localZ,
          rx, ry, rz,
          ux, uy, uz,
          cell.halfWidth,
          cell.halfHeight,
          cell.roundness,
          gain,
          cr, cg, cb,
        );
      }
    }
    this.multiCellFaces.commit();
    this.opticsDirector.commitCurtainBlades(multiCellBlackout);
    const deskStrobeLight = this.previewHasStrobes && hasDeskStrobe && previewStrobeBarFlash
      ? 65 * previewMaster * Math.min(1, previewStrobeBarBright / Math.max(0.01, 3.8 * previewMaster))
      : 0;
    this.strobeLight.intensity = Math.max(deskStrobeLight, gdtfStrobe * 65);

    // 5. Update Concert LED Video Wall Shaders
    const ledBright = rawLedBright;
    const previewLedBright = previewFlash.ledBright;
    const effLedSpeed = mod.active && mod.ledWall.speedMapped ? mod.ledWall.speed : s.led.speed;
    if (mod.active && mod.ledWall.speedMapped) {
      this.ledPhaseOffset += dt * ((0.4 + effLedSpeed * 2.2) - (0.4 + s.led.speed * 2.2));
    }
    for (const player of this.secondaryPlayers.values()) {
      const index = BROADCAST_WALL_ORDER.get(player.id);
      if (index !== undefined) {
        let mode: LedVisualMode;
        let wallBright: number;
        if (demo && demoResolved) {
          const wallOut = resolveDemoSecondaryWall(
            demoResolved.phrase.secondaryWalls,
            index,
            s.led.visualMode,
            s.led.enabled,
            previewLedBright,
            this.demoWallScratch,
          );
          mode = wallOut.mode;
          wallBright = wallOut.brightness;
        } else {
          mode = index === 0 && s.led.visualMode !== 'custom' ? s.led.visualMode
            : index < 3 ? 'cybergrid' : index < 5 ? 'spectrum' : 'plasma';
          wallBright = s.led.enabled ? previewLedBright : 0;
        }
        mode = clampXrRenderLedMode(mode, xrRenderClampActive);
        player.setProcedural(LED_MODE_INDEX[mode], wallBright,
          t, index, s.led.speed, previewPrimaryColor, previewAccentColor, previewFlash);
      }
      player.setMaster((blackoutActive || darkOpening) ? 0 : previewMaster, index !== undefined);
    }
    const ledModeNum = LED_MODE_INDEX[s.led.visualMode];
    const useProceduralWings = ledModeNum === LED_MODE_INDEX.tour_text && !this.hasTourSubtitle;
    const ledFlashLimitedUniform = previewFlash.ledFlashLimited ? 1.0 : 0.0;
    for (const m of this.ledWallMats) {
      m.uniforms.uTime.value = t;
      m.uniforms.uPhaseOffset.value = this.ledPhaseOffset;
      m.uniforms.uMode.value = useProceduralWings && m.uniforms.uTextRegion.value ? LED_MODE_INDEX.tunnel : ledModeNum;
      m.uniforms.uBrightness.value = previewLedBright;
      m.uniforms.uSpeed.value = s.led.speed;
      m.uniforms.uColorA.value.copy(previewPrimaryColor);
      m.uniforms.uColorB.value.copy(previewAccentColor);
      m.uniforms.uBass.value = previewFlash.bass;
      m.uniforms.uMid.value = previewFlash.mid;
      m.uniforms.uHigh.value = previewFlash.high;
      m.uniforms.uBeatPulse.value = previewFlash.beatPulse;
      if (m.uniforms.uFlashLimited) m.uniforms.uFlashLimited.value = ledFlashLimitedUniform;
    }
    this.ledWallGlow?.update(previewPrimaryColor, previewAccentColor, previewLedBright, blackoutActive || darkOpening || previewMaster <= 0.001 || !glareAllowed || !this.previewHasMainWall);
    const own = audio.playing && !this.xrShowLighting && audio.demo && !audio.demo.lightingProfileId && isEasyStageRig(this.currentRig)
      ? audio.demo
      : undefined;
    this.updateSideCamera(own ?? demo, previewLedBright, Boolean(own));
    if ((this.liveScreenTexture || this.mainBorrowedTex) && this.ledWallMats[0]) {
      this.ledWallMats[0].uniforms.uMode.value = LED_MODE_INDEX.custom;
      if (this.mainBorrowedTex && !this.liveScreenTexture) {
        this.ledWallMats[0].uniforms.uBrightness.value = (blackoutActive || darkOpening) ? 0 : previewMaster;
      }
    }
    this.avHost?.setMasterLevel((blackoutActive || darkOpening) ? 0 : previewMaster);
    const customSource = this.customVideoEl ?? (this.customTex?.image as HTMLImageElement | HTMLCanvasElement | undefined) ?? null;
    this.opticsDirector.updateOpticalScenery({
      timeSec: t,
      ledMode: ledModeNum,
      ledBrightness: previewLedBright,
      ledSpeed: s.led.speed,
      ledPhaseOffset: this.ledPhaseOffset,
      primaryColor: previewPrimaryColor,
      accentColor: previewAccentColor,
      bass: previewFlash.bass,
      mid: previewFlash.mid,
      high: previewFlash.high,
      beatPulse: previewFlash.beatPulse,
      previewMaster,
      blackout: blackoutActive || darkOpening,
      backdropGain: demo ? Math.min(1.2, demoScenicGain * 2) : 1,
      beams: this.movingFixtures,
      lasers: this.laserUnits,
      customMediaSource: customSource,
    });

    // 6. Stage Dynamic Spill Lights & DJ Booth Strip
    const rigHasLight = this.movingFixtures.length > 0;
    const demoBeamSpillMask = demo && demoBeamCount > 0 ? demoBeamWeightSum / demoBeamCount : 1;
    const demoWashSpillMask = demo && demoWashCount > 0 ? demoWashWeightSum / demoWashCount : 1;
    const effBeamIntSpill = this.previewHasBeam
      ? Math.max(previewFlash.beamIntensity, demoFallback?.beam ?? 0) * demoBeamSpillMask
      : 0;
    const effWashIntSpill = this.previewHasWash
      ? Math.max(previewFlash.washIntensity, demoFallback?.wash ?? 0) * demoWashSpillMask
      : 0;
    const spillStrobeGate = roomLimited
      ? (!b.strobe && mod.active && (mod.strobeBar.strobe.mapped || mod.strobeBar.dimmerMapped || (mod.beam.strobe.mapped && mod.wash.strobe.mapped))
          ? (mod.strobeBar.strobe.mapped
              ? (previewStrobeBarFlash ? 1.35 : 0.06)
              : (mod.beam.strobe.mapped && mod.wash.strobe.mapped
                  ? (groups.beam.previewGroupStrobeGate >= 0.5 || groups.wash.previewGroupStrobeGate >= 0.5 ? 1.35 : 0.06)
                  : 1.0))
          : Math.max(groups.beam.previewGroupStrobeGate, groups.wash.previewGroupStrobeGate))
      : Math.max(groups.beam.previewGroupStrobeGate, groups.wash.previewGroupStrobeGate);
    const lightCount = Math.max(1, this.movingFixtures.length);
    const deskFlux = Math.max(0, this.spillFluxGain - gdtfFlux / lightCount);
    const activeLightPower = (((rigHasLight ? (effBeamIntSpill * 0.55 + effWashIntSpill * 0.72) * deskFlux : 0) +
      (this.laserUnits.length ? laserInt * 0.09 : 0)) * previewMaster * spillStrobeGate + gdtfSpill / lightCount) * roomGain;
    this.stagePrimaryLight.color.copy(previewPrimaryColor);
    this.stagePrimaryLight.intensity = activeLightPower * (24 + previewFlash.beatPulse * 14);
    this.stageAccentLight.color.copy(previewAccentColor);
    this.stageAccentLight.intensity = activeLightPower * (20 + previewFlash.beatPulse * 12);
    this.ledSpillLight.color.copy(previewPrimaryColor).lerp(previewAccentColor, 0.5);
    this.ledSpillLight.intensity = this.previewHasMainWall && this.ledWallMats.length ? previewLedBright * (16 + previewFlash.beatPulse * 10) : 0;
    const customKeyFloor = amb && !blackoutActive && !darkOpening ? amb.keyFloor * roomGain * previewMaster : 0;
    const isShowDark = blackoutActive || darkOpening || previewMaster <= 0.001;
    const stageKey = this.isStageKeyEffective() ? this.surfaceLightingRuntime!.stageKey : null;
    this.placeStageKey(stageKey !== null);
    this.scenicKey.intensity = isShowDark ? 0 : stageKey
      ? Math.max(Math.min(stageKey.max * previewMaster, activeLightPower * stageKey.gain) + previewBlinder * stageKey.blinder,
        customKeyFloor * stageKey.floorScale)
      : Math.max(activeLightPower * 168 + previewBlinder * 80, customKeyFloor);

    // Wave D3 DL19: Show-coupled ambient & IBL fill preserving clear-only true blackouts (no 0.06 floor).
    if (this.showFillEnvelope && this.showFillOut) {
      this.showFillEnvelope.step({
        dt,
        enabled: this.isShowCoupledFillEffective(),
        blackout: blackoutActive || darkOpening,
        previewMaster,
        activeLightPower,
        previewLedBright: this.previewHasMainWall && this.ledWallMats.length ? previewLedBright : 0,
        previewBlinder,
        previewStrobeBarBright: Math.max(this.previewHasStrobes && hasDeskStrobe ? previewStrobeBarBright : 0, gdtfStrobe * 3.8),
        roomGain,
        ambientGain,
        hasCustomAmbience: Boolean(amb),
      }, this.showFillOut);
      this.houseAmbient.intensity = this.showFillOut.ambientIntensity;
      this.scene.environmentIntensity = this.showFillOut.environmentIntensity;
    } else {
      const legacyScale = isShowDark && !amb ? 0 : roomGain * ambientGain;
      this.houseAmbient.intensity = 0.36 * legacyScale;
      this.scene.environmentIntensity = 0.55 * legacyScale;
    }
    if (this.xrRoomTint) {
      const tintLed = this.previewHasMainWall && this.ledWallMats.length ? previewLedBright : 0;
      this.xrRoomTint.step({
        dt,
        dark: isShowDark,
        power: activeLightPower,
        led: tintLed,
        blinder: previewBlinder,
        primary: previewPrimaryColor,
        accent: previewAccentColor,
      }, this.houseLightsDown.color, this.houseLightsDown.groundColor);
      this.houseAmbient.color.copy(this.xrRoomTint.sky);
      this.houseAmbient.groundColor.copy(this.xrRoomTint.ground);
      this.houseAmbient.intensity *= this.xrRoomTint.lift;
    }

    // House lights up: a brighter, warmer room, down to the normal room light. Blackout and master win at once.
    // Coming up takes at least a second, so Restart or a jump back in the music can't flash the room.
    this.houseLightsEased = blackoutActive ? 0
      : this.houseLightsEased + Math.max(-2 * dt, Math.min(dt, this.houseLightsWanted - this.houseLightsEased));
    const houseLevel = this.houseLightsEased * Math.min(1, master);
    if (houseLevel > 0 || this.houseLightsApplied > 0) {
      this.houseLightsApplied = houseLevel;
      const ambient = this.houseAmbient;
      ambient.intensity += (this.houseLightsUp.intensity - ambient.intensity) * houseLevel;
      ambient.color.lerpColors(this.xrRoomTint ? this.xrRoomTint.sky : this.houseLightsDown.color, this.houseLightsUp.color, houseLevel);
      ambient.groundColor.lerpColors(this.xrRoomTint ? this.xrRoomTint.ground : this.houseLightsDown.groundColor, this.houseLightsUp.groundColor, houseLevel);
    }

    // Steer the two existing non-shadowing side fills with the brightest preview fixtures.
    const slRuntime = this.surfaceLightingRuntime;
    const spotScratch = this.proxySpotScratch;
    if (slRuntime && spotScratch && this.isFixtureProxiesEffective() && this.movingFixtures.length > 0) {
      this.fixtureProxiesApplied = true;
      slRuntime.selectFixtureProxies(this.movingFixtures, this.boundFixtureProxies, this.beamDecks);
      const noLanding = !this.boundFixtureProxies[0] && !this.boundFixtureProxies[1];
      for (let i = 0; i < this.sideFills.length; i++) {
        const light = this.sideFills[i];
        const fx = this.boundFixtureProxies[i];
        if (!fx) {
          this.restoreSingleLegacySideFill(i);
          light.intensity = isShowDark ? 0 : (noLanding ? activeLightPower * 100 : 0) + previewBlinder * 70 * roomGain;
          continue;
        }
        slRuntime.computeFixtureProxySpotParams({
          visible: fx.root.visible,
          type: fx.type,
          worldX: fx.lastWorldX,
          worldY: fx.lastWorldY,
          worldZ: fx.lastWorldZ,
          aimX: fx.lastAimX,
          aimY: fx.lastAimY,
          aimZ: fx.lastAimZ,
          lensOffsetY: fx.lensOffsetY,
          opticsLength: fx.optics.length,
          opticsFarRadius: fx.optics.farRadius,
          fluxRatio: fx.optics.fluxRatio,
          zoomScale: fx.lastZoomScale,
          previewR: fx.lastPreviewR,
          previewG: fx.lastPreviewG,
          previewB: fx.lastPreviewB,
          previewIntensity: fx.lastPreviewIntensity,
          previewMaster,
          previewBlinder,
          roomGain,
          blackout: blackoutActive || darkOpening,
        }, spotScratch, this.beamDecks);
        light.position.set(spotScratch.posX, spotScratch.posY, spotScratch.posZ);
        light.target.position.set(spotScratch.targetX, spotScratch.targetY, spotScratch.targetZ);
        light.target.updateMatrixWorld();
        light.color.setRGB(spotScratch.r, spotScratch.g, spotScratch.b);
        light.angle = spotScratch.angle;
        light.penumbra = spotScratch.penumbra;
        light.distance = spotScratch.distance;
        light.decay = spotScratch.decay;
        light.intensity = spotScratch.intensity;
      }
    } else {
      if (this.fixtureProxiesApplied) this.restoreLegacySideFills();
      const legacySideInt = isShowDark ? 0 : activeLightPower * 113 + previewBlinder * 70;
      for (const light of this.sideFills) light.intensity = legacySideInt;
    }
    this.deckTrim?.color.copy(previewAccentColor).multiplyScalar(previewMaster * roomGain * demoScenicGain * 0.42);

    if (this.djStripMat) {
      this.djStripMat.color.copy(previewPrimaryColor).multiplyScalar(previewMaster * roomGain * demoScenicGain * (1.2 + previewFlash.beatPulse * 0.9));
    }

    if (this.djSilhouette) {
      const inVr = this.djHiddenInEditorVr();
      this.djSilhouette.visible = inVr || !this.djPerformer;
      if (this.djPerformer) {
        this.djPerformer.group.visible = !inVr;
        if (!inVr) {
          const frame = this.djFrame;
          frame.t = t; frame.dt = dt; frame.beat = audio.musicClock?.beat ?? t; frame.pos = demo;
          frame.reduced = this.prefersReducedMotion || this.renderSettings.reducedEffects;
          this.djPerformer.update(frame);
        }
      }
    }

    for (const piece of this.scenicPieces.values()) {
      if (piece.air) {
        const travel = piece.kind === 'arch' ? 0.003 : 0.012;
        piece.air.rotation.z = Math.sin(t * 0.72 + piece.phase) * travel;
        piece.air.scale.z = 1 + Math.sin(t * 0.98 + piece.phase) * 0.007;
      }
      if (piece.lamps) piece.lamps.emissiveIntensity = previewMaster * roomGain * demoScenicGain * (1.35 + previewFlash.beatPulse * 0.38);
    }

    // 8. Animated Silhouetted Arena Crowd Bounce & Optional Show-Light Response!
    const cf = this.lastCrowdFrameInputs;
    cf.blackout = blackoutActive || darkOpening;
    cf.master = previewMaster;
    cf.roomGain = roomGain;
    cf.blinder = previewBlinder;
    cf.strobeBarBright = Math.max(this.previewHasStrobes && hasDeskStrobe ? previewStrobeBarBright : 0, gdtfStrobe * 3.8);
    cf.ledBright = previewLedBright;
    cf.hasLedWalls = this.previewHasMainWall && this.ledWallMats.length > 0;
    cf.laserInt = laserInt;
    cf.hasLasers = this.laserUnits.length > 0;
    cf.primaryR = previewPrimaryColor.r;
    cf.primaryG = previewPrimaryColor.g;
    cf.primaryB = previewPrimaryColor.b;
    cf.accentR = previewAccentColor.r;
    cf.accentG = previewAccentColor.g;
    cf.accentB = previewAccentColor.b;
    cf.stageWidth = this.currentRig?.stageWidth ?? 22;
    cf.stageDepth = this.currentRig?.stageDepth ?? 11;
    cf.ledZones = this.opticsDirector.getActiveLedZones(blackoutActive || darkOpening, previewMaster);

    // B5: Runtime-only Detroit section choreography (explicit Act 7 drop/finale confetti enable/disable).
    let sectionElapsedSec = 0;
    if (audio.demo) {
      const bpm = audio.musicClock?.bpm && audio.musicClock.bpm > 0 ? audio.musicClock.bpm : 125;
      sectionElapsedSec = audio.demo.sectionProgress * audio.demo.sectionBars * (240 / bpm);
      this.opticsDirector.updateDetroitSectionDynamics(audio.demo.sectionId, sectionElapsedSec, audio.demo.label);
    } else if (audio.playing) {
      this.opticsDirector.clearDetroitSectionEffects(); // another source took over from the demo track
    }
    this.opticsDirector.setOwnStageSection(
      audio.demo && !audio.demo.lightingProfileId && isEasyStageRig(this.currentRig) && !this.xrShowLighting && !this.webXrLease
        ? (audio.demo.sectionId === 'drop' || audio.demo.sectionId === 'finale' ? sectionElapsedSec : 14)
        : null,
    );

    // Sprint 5 height haze, ballad phones, confetti & beam-driven mirror ball updates (strictly blackout & main-app-VR gated).
    this.opticsDirector.updateEnvironmentAndEmitters({
      dt,
      timeSec: t,
      effHaze,
      previewMaster,
      blackout: blackoutActive || darkOpening,
      beams: this.movingFixtures,
      stagePower: activeLightPower,
      primaryR: previewPrimaryColor.r,
      primaryG: previewPrimaryColor.g,
      primaryB: previewPrimaryColor.b,
      accentR: previewAccentColor.r,
      accentG: previewAccentColor.g,
      accentB: previewAccentColor.b,
      ambientGain: roomGain * previewMaster,
      reducedMotion: this.prefersReducedMotion || this.renderSettings.reducedEffects,
      beat: audio.playing ? audio.musicClock?.beat : undefined,
    });
    // `FL6`: the spectacle runs on the AUTHORITATIVE show clock (take playhead live, media time offline), never wall-clock.
    this.spectacle?.evaluate(offline ? nowMs : this.spectacleShowClock?.current.playhead() ?? 0, dt, blackoutActive || darkOpening);
    cf.spectacleSpill = this.spectacle?.getCrowdSpill(); // F2 warm flame spill → existing crowd light slots (0 new lights)

    // Let preset transitions catch up when rendering runs below the simulation rate.
    this.advancePreviewCamera(dt, t, audioDt);

    const prof = this.profiler;
    const crowdStart = prof ? performance.now() : 0;
    if (this.crowdBatches.length > 0) {
      this.updateCrowdDance(audio, audioDt);
      if (this.renderTier === 'high' && this.detailedHumans) {
        const previous = this.detailedHumans.evaluate(nowMs, this.camera.position);
        if (previous) {
          for (const batch of this.crowdBatches) {
            batch.transforms.forEach((person, index) => {
              const promoted = this.detailedHumans!.isPromoted(person.placementId);
              if (promoted === previous.has(person.placementId!)) return;
              if (promoted) {
                batch.mesh.setMatrixAt(index, this.suppressedCrowdMatrix);
              } else {
                setCrowdObjectMatrix(this.crowdTransform, person);
                batch.mesh.setMatrixAt(index, this.crowdTransform.matrix);
              }
              batch.mesh.instanceMatrix.needsUpdate = true;
            });
          }
        }
      }
    }
    if (this.detailedHumans?.hasPromotions() || this.crowdNeighboursShown) {
      this.detailedCrowdLighting.updateFromScene(this.movingFixtures, cf);
    }
    if (this.crowdLighting.isActive()) {
      this.crowdLighting.updateFromScene(this.movingFixtures, cf);
    }
    if (prof) prof.curCrowdMs = performance.now() - crowdStart;

    // 10. Smoke Machines, Haze, & CO2 Cryo Cannons
    // Emergency blackout suppresses CO2, smoke, and haze after all modulation and bumps (preserving programmed levels underneath).
    const effSmoke = blackoutActive ? 0 : clampXrRenderSmoke(b.smoke ? 1.0 : s.atmo.smokeOutput, xrRenderClampActive);
    const effCo2 = blackoutActive ? false : clampXrRenderCo2(b.co2 || s.atmo.co2Active || (s.atmo.co2AutoOnDrop && audio.drop && s.audioReactive), xrRenderClampActive);
    for (const fx of this.atmosphereDmx) {
      const output = fx.type === 'co2' ? Number(effCo2) : fx.type === 'smoke' ? effSmoke : effHaze;
      fx.buffer[fx.start - 1] = Math.round(output * 255);
      const ps = this.physicalUnitScratch;
      ps.blackout = blackoutActive;
      ps.smoke = effSmoke;
      if (encodePhysical) writePhysicalUnitBytes(fx.physBuffer, fx.buffer, fx.start, fx.width ?? 1, fx.physicalClass, ps, this.physicalDmxScratch);
    }
    const particlesStart = prof ? performance.now() : 0;
    const stageTint = this.stageTintScratch.copy(previewPrimaryColor).lerp(previewAccentColor, 0.35);
    this.particles.group.visible = roomGain > 0 || effSmoke > 0 || effCo2;
    const pl = this.particles.isLitPuffsEnabled() ? this.buildParticleLightingUpdate() : undefined;
    this.particles.update(dt, t, effHaze, effSmoke, effCo2, stageTint, activeLightPower, pl);
    if (prof) prof.curParticlesMs = performance.now() - particlesStart;

    // Update arena fog slightly with haze density for rich depth
    const fogScale = amb ? amb.fogScale : 1;
    this.fog.density = (0.008 + effHaze * 0.015) * fogScale;

    // Record applied per-group parameters for `?probe` `fixtureParams(group)` (zero per-frame allocations).
    const ap = this.appliedParams;
    ap.master = master;
    ap.legacyBoost = audioBoost;
    const bGrp = groups.beam;
    ap.beam.dimmer = Math.min(1.6, (bGrp.gMod?.dimmerMapped ? bGrp.gMod.dimmer : s.beamIntensity) * master * bGrp.groupStrobeGate * (1.0 + audioBoost * 0.48));
    ap.beam.zoom = bGrp.effZoom;
    ap.beam.colorMix = bGrp.colorMix;
    ap.beam.speed = bGrp.effSpeedNorm;
    ap.beam.tiltOffset = bGrp.tiltOffset;
    ap.beam.spread = bGrp.spread;
    ap.beam.strobe.mode = bGrp.strobeMapped ? 'mapped' : 'unmapped';
    ap.beam.strobe.rate = bGrp.strobeMapped || b.strobe ? 0 : effectiveStrobe;
    ap.beam.strobe.envelope = bGrp.gMod?.strobe.envelope ?? 0;
    ap.beam.strobe.gateOn = bGrp.strobeMapped && !b.strobe ? (bGrp.gMod?.strobe.gateOn ?? false) : strobeFlashOn;
    ap.beam.strobe.lastFlashMs = bGrp.gMod?.strobe.lastFlashMs ?? -Infinity;
    ap.beam.strobe.limited = (bGrp.gMod?.strobe.limited ?? false) || (effectiveStrobe > 0.03 && combinedStrobe.limited);

    const wGrp = groups.wash;
    ap.wash.dimmer = Math.min(1.6, (wGrp.gMod?.dimmerMapped ? wGrp.gMod.dimmer : s.washIntensity) * master * wGrp.groupStrobeGate * (1.0 + audioBoost * 0.48));
    ap.wash.zoom = wGrp.effZoom;
    ap.wash.colorMix = wGrp.colorMix;
    ap.wash.speed = wGrp.effSpeedNorm;
    ap.wash.tiltOffset = wGrp.tiltOffset;
    ap.wash.spread = wGrp.spread;
    ap.wash.strobe.mode = wGrp.strobeMapped ? 'mapped' : 'unmapped';
    ap.wash.strobe.rate = wGrp.strobeMapped || b.strobe ? 0 : effectiveStrobe;
    ap.wash.strobe.envelope = wGrp.gMod?.strobe.envelope ?? 0;
    ap.wash.strobe.gateOn = wGrp.strobeMapped && !b.strobe ? (wGrp.gMod?.strobe.gateOn ?? false) : strobeFlashOn;
    ap.wash.strobe.lastFlashMs = wGrp.gMod?.strobe.lastFlashMs ?? -Infinity;
    ap.wash.strobe.limited = (wGrp.gMod?.strobe.limited ?? false) || (effectiveStrobe > 0.03 && combinedStrobe.limited);

    ap.blinder.dimmer = effBlinder;
    ap.blinder.limited = (mod.active && mod.blinder.limited) || blinderGovLimited;

    ap.strobe.dimmer = strobeBarBright / 3.8;
    ap.strobe.limited = (mod.active && (mod.strobeBar.dimmerLimited || mod.strobeBar.strobe.limited)) || (effectiveStrobe > 0.03 && combinedStrobe.limited);
    ap.strobe.strobe.mode = mod.active && mod.strobeBar.strobe.mapped ? 'mapped' : 'unmapped';
    ap.strobe.strobe.rate = strobeBarDmxRate / 255;
    ap.strobe.strobe.envelope = mod.active ? mod.strobeBar.strobe.envelope : 0;
    ap.strobe.strobe.gateOn = mod.active && mod.strobeBar.strobe.mapped && !b.strobe ? mod.strobeBar.strobe.gateOn : strobeFlashOn;
    ap.strobe.strobe.lastFlashMs = mod.active ? mod.strobeBar.strobe.lastFlashMs : -Infinity;
    ap.strobe.strobe.limited = (mod.active && mod.strobeBar.strobe.limited) || (effectiveStrobe > 0.03 && combinedStrobe.limited);

    ap.ledWall.enabled = s.led.enabled;
    ap.ledWall.brightness = ledBright;
    ap.ledWall.speed = effLedSpeed;

    ap.laser.enabled = laserEnabled;
    ap.laser.audienceScan = s.laser.audienceScan;
    ap.laser.intensity = Math.min(1, baseLaserInt);
    ap.laser.speed = mod.active && mod.laser.speedMapped ? mod.laser.speed : s.laser.speed;
    ap.laser.rotation = mod.active && mod.laser.rotationMapped ? mod.laser.rotation : s.laser.rotation;
    ap.laser.spreadX = mod.active && mod.laser.spreadMapped ? mod.laser.spreadX : s.laser.spreadX;
    ap.laser.spreadY = mod.active && mod.laser.spreadMapped ? mod.laser.spreadY : s.laser.spreadY;
    ap.laser.strobe.mode = mod.active && mod.laser.strobe.mapped ? 'mapped' : 'unmapped';
    ap.laser.strobe.rate = mod.active && mod.laser.strobe.mapped ? 0 : s.laser.strobe;
    ap.laser.strobe.envelope = mod.active ? mod.laser.strobe.envelope : 0;
    ap.laser.strobe.gateOn = mod.active && mod.laser.strobe.mapped ? mod.laser.strobe.gateOn : false;
    ap.laser.strobe.lastFlashMs = mod.active ? mod.laser.strobe.lastFlashMs : -Infinity;
    ap.laser.strobe.limited = mod.active && mod.laser.strobe.limited;

    ap.haze.level = effHaze;
    ap.atmo.haze = effHaze;
    ap.atmo.smoke = effSmoke;
    ap.atmo.co2 = effCo2;

    this.refreshMeasureOverlayAndSnapshot(performance.now());
    if (this.luxOverlay) this.refreshLuxOverlay(performance.now());
    return previewMaster > 0 || (spectacleActive && !(blackoutActive || darkOpening) && (this.spectacleMaster ?? 1) > 0.001) || Boolean(this.xrShowLighting && this.webXrLease?.audience) || this.isLinkedViewportDrawing();
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearStageOverlay();
    this.spectacle?.dispose();
    this.djPerformer?.dispose();
    this.djPerformer = null;
    this.djLoading = false;
    this.djSilhouette = null;
    this.setLuxOverlayEnabled(false);
    this.luxListener = undefined;
    this.endFixtureDrag3D(false);
    this.transformGizmoRequestId++;
    this.transformGizmoPendingKey = null;
    this.transformGizmo?.dispose();
    this.transformGizmo = null;
    this.transformGizmoPromise = null;
    this.gizmoListener = undefined;
    this.gizmoOrbitSaved = null;
    this.userModels?.dispose();
    if (this.userModels?.group) this.scene.remove(this.userModels.group);
    this.restorePsnProp();
    this.psnPreview = null;
    this.stagePropMeshes?.clear();
    this.clearPreviewSpotlight();
    if (this.webXrLease) {
      const lease = this.webXrLease;
      lease.endReason = 'dispose';
      void lease.session.end().catch(() => {});
      this.restoreWebXrLease('dispose');
      // A disposed engine can no longer establish output authority. Keep its independent latch
      // fail-closed even when a non-conforming runtime rejects or omits session termination.
      this.webXrPhysicalOutputInterlock = true;
    }
    this.stopControlFallbackTimer();
    this.captureFrameObserver = null;
    this.dmxFrameListener = undefined;
    this.avSyncGen++;
    this.pendingAvMappingStates = null;
    this.avLiveStopCallback?.();
    this.avLiveStopCallback = undefined;
    this.avHost?.dispose();
    this.avHost = null;
    this.sideCam?.dispose();
    this.sideCam = null;
    this.sideCamLive = false;
    this.mainBorrowedTex = null;
    this.mainBorrowedIsVideo = false;
    for (const player of this.secondaryPlayers.values()) player.dispose();
    this.secondaryPlayers.clear();
    this.allLedMaterials = [];
    this.mediaGeneration++;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.profiler) {
      const p = this.profiler;
      this.profiler = null;
      this.batcher?.setSyncObserver(null);
      p.finish(this.gpuTimer);
    }
    this.gpuTimer?.dispose();
    this.gpuTimer = null;
    if (this.renderer?.domElement) {
      if (this.handleContextLostBound) {
        this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLostBound);
      }
      if (this.handleContextRestoredBound) {
        this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);
      }
    }
    this.readPixelsBuf = null;
    this.resizeObserver?.disconnect();
    for (const ortho of this.orthoViews?.values() ?? []) ortho.controls.dispose();
    this.orthoViews?.clear();
    this.controls?.dispose();
    this.disposeLinkedHighlight();
    this.invalidateLinkedGeometry();
    this.linkedLegacyRoots?.clear();
    if (this.measureOverlay) {
      this.scene.remove(this.measureOverlay.group);
      this.measureOverlay.dispose();
      this.measureOverlay = null;
    }
    this.measureListener = undefined;
    this.liveSafetyMonitorEnabled = false;
    this.beamPools?.dispose();
    this.measureSurfacesCache = null;
    this.measureReachCache = null;
    this.lastNohdKey = '';
    this.lastNohdZones = [];
    this.measureRigRevision++;
    this.lastMeasureTickMs = -Infinity;
    this.detachIldaMeshes();
    this.activeIldaClip = null;
    this.batcher?.dispose();
    this.modelCache?.gear?.clearTargets();
    this.neonFrame?.dispose();
    this.sbsLoadGen++;
    this.sbsMode = 'off';
    this.sbsStereoView?.dispose(this.renderer);
    this.sbsStereoView = null;
    this.glareSystem?.dispose();
    this.ledWallGlowParams = null;
    this.ledWallGlow?.dispose();
    this.ledWallGlow = null;
    this.opticsDirector?.dispose();
    this.multiCellFaces?.dispose();
    this.pendingCrowdNeighbours?.dispose();
    this.pendingCrowdNeighbours = null;
    this.syncCrowdNeighbours(false, false);
    this.crowdNeighbours?.dispose();
    this.crowdNeighbours = null;
    this.detailedHumans?.clearVenue();
    this.crowdLighting?.dispose();
    this.detailedCrowdLighting?.dispose();
    this.releaseGroup(this.rigGroup);
    this.laserShapeGeometries.forEach(geometry => geometry.dispose());
    this.laserShapeGeometries.clear();
    this.laserShapes.clear();
    for (const piece of this.scenicPieces.values()) this.releaseGroup(piece.root);
    this.scenicPieces.clear();
    this.modelCache?.dispose();
    this.deckSheen?.dispose(this.mats?.stageDeck);
    disposeSharedMaterials(this.mats);
    this.environmentTarget?.dispose();
    this.post?.dispose();
    this.post = null;
    this.particles?.dispose();
    this.textTex?.dispose();
    this.missingScreenTex?.dispose();
    this.clearLiveScreen();
    if (this.customTex) this.customTex.dispose();
    if (this.customVideoEl) {
      this.customVideoEl.pause();
      this.customVideoEl.srcObject = null;
      this.customVideoEl.removeAttribute('src');
      this.customVideoEl.load();
    }
    if (this.renderer) {
      if (this.originalRenderBufferDirect) {
        this.renderer.renderBufferDirect = this.originalRenderBufferDirect;
        this.originalRenderBufferDirect = null;
      }
      this.renderer.forceContextLoss();
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
    }
  }
}
