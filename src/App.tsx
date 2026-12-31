import { isSignalTower, signalTowerLaser, SIGNAL_TOWER_STAGE } from './data/signalTower';
import { createPortal, flushSync } from 'react-dom';
import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StageEngine } from './engine/StageEngine';
import { createStudioEngineRuntime } from './engine/engineStudioKit';
import type { EnginePostPipelineLike, StageEngineRuntime } from './engine/engineRuntime';
import { createViewportNav3d, isNavFlightKey, type ViewportNavController } from './engine/viewportNav3d';
import type { LuxOverlaySummary } from './engine/luxOverlayView';
import { DEFAULT_SECTION_CLIP_STATE, type LinkedViewMode, type SectionClipState } from './engine/linkedViewState';
import type { StillCaptureHost } from './capture/stillCapture';
import type { DetailedHumanDisplay } from './engine/detailedHumans';
import type { SecondaryScreenState } from './engine/StageScreens';
import {
  resolveEffectiveFullRateStrobe,
  resolveEffectiveLookOutput,
  saveRenderSettings,
  type RenderSettings,
} from './engine/renderSettings';
import {
  applyQualityRenderEdit,
  dismissBalancedUpgradeOffer,
  isAutoQuietNotice,
  loadInitialQualityState,
  resolveEffectiveQuality,
  saveQualityRecord,
  selectQualityPreset,
  shouldOfferBalancedUpgrade,
  shouldRunAutoStepUp,
  type QualityPolicyState,
  type QualityPreset,
} from './engine/qualityPolicy';
import { detectRenderTier } from './engine/hardwareMaterials';
import type { XrAudienceActions } from './xr/audienceScene';
import type { XrQualityProfile } from './xr/audienceExperience';
import type { OfflineResolutionPreset } from './capture/codecProbe';
import { AudioEngine } from './audio/AudioEngine';
import {
  analyzeFileSong,
  doubleTimeBpm,
  foldBpm,
  halfTimeBpm,
  LiveBpmStabilizer,
  nudgeBeatGrid,
  retimeBeatGrid,
  setBeatGridDownbeat,
  SONG_ENVELOPE_HOP_MS,
  TapTempoTracker,
  type BeatGridStatus,
  type LiveBpmStatus,
} from './audio/tempoEngine';
import { CAMERAS, TopBar, type TempoControlProps } from './components/TopBar';
import { LinkedViewsBar } from './components/LinkedViewsBar';
import { linkedFixtureTarget, linkedSelectionKey, linkedSelectionObjects, type LinkedSelectionObject, type LinkedSelectionTarget } from './data/linkedSelection';
import { placeFixtures } from './data/fixturePlacement';
import { LINKED_SPLIT_MIN_WIDTH, linkedWorkspaceLayout, type LinkedPane } from './data/linkedWorkspace';
import { useViewportResolution } from './hooks/useViewportResolution';
import { ShowOverlay } from './components/ShowOverlay';
import { ClockBadge } from './components/ClockBadge';
import { allows, createChaseTransportHandlers, type ClockMode } from './showControl/clockOwner';
import { useShowControl, type ShowControlApi } from './showControl/useShowControl';

function isShowControlBusy(sc: Pick<ShowControlApi, 'clockMode' | 'runtime'>): boolean {
  const r = sc.runtime;
  return (
    sc.clockMode !== 'master' ||
    r.oscRxEnabled || r.oscTxActive || r.oscWsState === 'connected' ||
    r.midiMtcRxEnabled || r.midiMscRxEnabled || r.midiMtcTxEnabled ||
    r.artnetTcRxEnabled || r.artnetTcTxEnabled
  );
}
import { useShowGamepad } from './input/useShowGamepad';
import { BumpLedger, EMPTY_BUMP_STATE as EMPTY_BUMP, sameBumpState, type BumpSourceClass } from './input/bumpLedger';
import { applyTimelineLookPatch, cueLook, differsFromCue, isFullLookSnapshot } from './data/cueLook';
import { resolveTakeFrame, type ResolvedTakeFrame } from './data/showClock';
import type { OfflineExportHost, OfflineExportOptions } from './capture/offlineExport';
import {
  cueFadeLevels,
  evaluateCueFade,
  makeCueFadeDescriptor,
  type CueFadeDescriptor,
  type CueFadeLevels,
  type ResolvedCuePreview,
} from './data/cueFade';
import { isEasyStageRig } from './data/concertLighting';
import { isEasySky } from './data/easySkyId';
import type { EasySkyClock, EasySkyKind } from './data/easySky';
import { applyDemoLighting, isDemoOpeningBlack, detroitActCamera, signalTowerCamera, setDemoCalm } from './data/demoLighting';
import { getDemoPosition } from './data/demoShow';
import {
  demoTrackMsForStep,
  fetchDemoTrackAudio,
  getDemoTrackPosition,
  probeDemoTrack,
  type AvailableDemoTrack,
  type DemoTrackMap,
} from './data/demoTrack';
import { normalizeDesign } from './data/stageDesign';
import { downloadRig, downloadStageFile, stageDownloadFilename, standaloneRigExportIssue } from './data/rigImport';
import { makeDesignRecoveryShowAsync, peekSavedDesignSchemaVersions, readSavedDesign, SAVED_DESIGN_KEY, savedDesignRecordSchemaVersions, writeSavedDesign, type SavedDesignRecord } from './data/savedDesign';
import { cloneConcertOptics, isDefaultConcertOptics, type ConcertOptics } from './data/concertOptics';
import { useConcertOptics } from './input/useConcertOptics';
import { LayerViewportMenu } from './components/LayerViewportMenu';
import type { StageOverlayMode } from './data/stageOverlay';
import {
  changeLayerView, LAYER_VIEW_KEY, protectedOrganizationObjectChanged, pruneOrganization, readLayerView,
  type LayerViewAction,
} from './data/stageOrganization';
import { avMappingMediaNames, ensureShowSchemas, estimateShowFileVersion, formatLocalDesignNotice, isShowSchemaLoadingError, makeShowFile, makeShowFileAsync, MAX_SHOW_JSON_BYTES, MVR_IMPORT_SCHEMA_VERSIONS, MVR_XCHANGE_SCHEMA_VERSIONS, normalizeInterchange, parseShowFile, parseShowFileAsync, planShowFileVersions, pruneInterchangeFixtureSpecs, pruneRemovedFixtureInterchange, pruneRemovedLayoutInterchange, referencedFiles, retireSupersededFixtureFocus, SAVED_DESIGN_SCHEMA_VERSIONS, showSchemasReady, warmShowSchemasInPairs, withShowSchemas, type DesignContent, type NativeStage, type ShowInterchange, type ShowTimeline } from './data/showFile';
import { addCrowdAssetDigests, crowdLayoutResizeError, type CrowdCastMode, type CrowdLayout } from './data/crowdPlacement';
import { ledPlacement } from './data/stageEquipment';
import { hasCatalogFixtures } from './data/equipmentCatalog';
import { summarizePhysicalDrive } from './dmx/physicalDmx';
import { DEMO_ILDA_PRESETS, ILDA_MAX_BYTES, type DemoIldaKind, type IldaClip } from './data/ildaCore';
import type { IldaRenderMode } from './engine/ildaRenderer';
import type { MusicRef, ScreenRef, TimelineEvent } from './data/showFile';
import type { BundleAsset } from './data/showBundle';
import { laserReferenceTransition, remapLaserReferences, restoreLaserReferences } from './data/laserProjectors';
import { identifyStageLayout, isCustomMainWall, MAX_WALL_CUE_MS, pruneNativeStage, removeSecondaryScreenEvent, resolveStudioGeometry, upsertSecondaryScreenEvent, type SecondaryScreenEvent } from './data/studioGeometry';
import type { FileAction, ShowExample } from './components/ShowFiles';
import type { MvrReportRecord } from './components/MvrImportReport';
import type { MvrImport } from './interchange/mvr/importMvr';
import type { MvrXchangeDesk, MvrXchangeProposal } from './interchange/mvr/mvrXchangeReview';
import { useMvrXchange, type MvrXchangeOffer } from './interchange/mvr/useMvrXchange';
import { DocumentHistory, documentHistoryShortcut, HistoryAssets } from './data/documentHistory';
import {
  BundleAssetStore, bundleMvrResources, createBundleAsset, gdtfSpecKey, hasBundleAssetData, isGdtfBundleAsset, mvrBundleAssets, portableBundleName,
  type AssetBundleReference, type BundleAssetInput, type BundleAssetManifestEntry,
} from './data/bundleAssets';
import { getCachedAsset } from './data/assetCache';
import { commitDraggedFixturePose, findFixtureBySelectionKey, fixtureSelectionKey, type FixtureWorldPose } from './data/fixtureDrag';
import type { GizmoCapabilities, GizmoMode } from './data/viewportTransform';
import type { GizmoCommitPayload } from './engine/ViewportTransformController';
import type { CableBookDocument } from './types/cableBookTypes';
import type { SpectacleGizmoCommit, SpectacleShowFields } from './types/spectacleTypes';
import { matchesSelectionFilter, type SelectionFilterCategory } from './data/selectionFilter';
import { createModelGlbBundleAsset } from './data/stageModels';
import { useShowTimeline, type TakeSnapshot } from './input/useShowTimeline';
import type { PlaybackTarget } from './input/showTransport';
import type { TransportFrame } from './data/showClock';
import { defaultTakeRecoveryStore, type TakeAdoptedIdentity, type TakeOwnershipMatch, type TakeRecoveryEnvelope } from './data/takeRecovery';
import {
  acquireRecoveryTabLease,
  defaultSessionRecoveryStore,
  loadCrowdCastMode,
  saveCrowdCastMode,
  type SessionAdoptedIdentity,
  type SessionOwnershipMatch,
  type SessionRecoveryEnvelope,
  type SessionRecoveryMediaMeta,
} from './data/sessionRecovery';
import { deriveShowShotDocumentId } from './data/shotDocumentId';
import { createFileCommitQueue, type FileCommitOutcome } from './data/fileCommitQueue';
import {
  beginDocumentReplacement,
  openWebSavePicker,
  reconfirmTwoStepReplacement,
  revalidateDocumentReplacement,
  stageArchiveExtension,
  type DocumentReplacementConsent,
  type DocumentReplacementKind,
  type DocumentReplacementSnapshot,
  type WebSavePickerWindow,
} from './data/documentReplacement';
import {
  createPhysicalBumpTracker,
  isInteractiveControlTarget,
  resolveStageForgeHotkey,
  resolveSpaceAction,
} from './input/hotkeyPolicy';
import { useWallClock } from './input/useWallClock';
import { GUIDED_SHOW_KEY, markGuidedShowDone, shouldShowGuidedShow } from './data/guidedShow';
import type { SongSectionsStatus } from './audio/songSections';
import { buildDmxPatch, fixtureInterchangeKey } from './data/dmxPatch';
import { GdtfPlayback, type GdtfAttachment, type GdtfProfileRead } from './dmx/gdtfPlayback';
import { BUNDLED_GDTF_PROFILES } from './dmx/gdtfPersonality';
import { BottomConsole } from './components/BottomConsole';
import type { CameraTrackPanelProps } from './components/CameraTrackPanel';
import {
  promoteLocalShotToShowShot,
  type CameraShotBinding,
  type ShowCameraShot,
} from './data/cameraShotTypes';
import {
  addShowCameraShot,
  bindCueCameraShot,
  hasAuthoredCameraTrack,
  removeShowCameraShot,
  setTimelineCameraShotAt,
} from './data/cameraTrack';
import {
  CameraDirector,
  type DirectorCameraBindings,
  type DirectorViewStatus,
} from './engine/cameraDirector';
import { allowsNegativeAmount, EMPTY_AUDIO_MOD_TELEMETRY, type AudioModulationTelemetry } from './engine/audioModulation';
import type { DmxSnapshot } from './components/DmxMonitorDrawer';
import { LiveDmxBadge } from './components/LiveDmxBadge';
import { LevelSourceControl } from './components/LevelSourceControl';
import { AiProposalBanner } from './components/AiProposalBanner';
import { useAiBridge, type AiBridgeApi, type AiLocalDesignUndo, type AiRevertSnapshot } from './aiBridge/useAiBridge';
import {
  AUDIENCE_SCAN_ERROR,
  createAiRevertSnapshot,
  cueEnablesAudienceScan,
  cueOrFollowChainEnablesAudienceScan,
  resolveAcceptedCueActiveId,
  timelineEnablesAudienceScan,
  type AiProposalCandidate,
} from './aiBridge/aiBridgeProtocol';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { SightlineLineBuffers } from './data/venueSightlines';
import {
  DEFAULT_MEASURE_OVERLAY_OPTIONS,
  isMeasureOverlayActive,
  MeasureOverlay3D,
  type MeasureOverlayOptions,
} from './engine/measureOverlay';
import {
  buildMeasureSnapshot,
  buildSceneRaySurfaces,
  castRayToScene,
  computeReachMap,
  evaluateLaserZones,
  LASER_LSO_NOTICE,
  type MeasureSnapshot,
} from './data/measure';
import { LASER_SAFETY_DISCLAIMER } from './data/laserSafety';
import {
  EMPTY_PREFLIGHT_ACKS,
  evaluatePreflight,
  type PreflightAcknowledgementState,
  type PreflightRow,
} from './data/preflight';
import { computePowerReport, riggingPowerCsv } from './data/powerReport';
import { evaluateRigLoads } from './data/rigLoads';
import { loadShopStockState, saveShopStockState, type ShopStockState } from './data/shopStock';
import { useLiveDmxOutput } from './dmx/useLiveDmxOutput';
import { useArtNetInput } from './dmx/useArtNetInput';
import { usePsnInput } from './tracking/usePsnInput';
import type { PsnPreviewController } from './tracking/psnPreview';
import {
  CapabilitiesProvider,
  capabilitiesForMode,
  isViewerUrlSearch,
  VIEWER_CAPABILITIES,
  EDITOR_CAPABILITIES,
} from './viewer/capabilities';
import type { ParsedViewerDocument } from './viewer/parseViewer';

interface StoredLocalDesign {
  source: string | null;
  record?: SavedDesignRecord;
}

interface LocalDesignWrite {
  before: StoredLocalDesign;
  source: string;
  record: SavedDesignRecord;
}

interface QueuedLocalDesign extends SavedDesignRecord {
  retainRecoveredBase: boolean;
  onSaved?: (write: LocalDesignWrite) => void;
  expected?: string;
  awaitingRetry?: boolean;
}

type PendingLocalDesign = QueuedLocalDesign | {
  expected: string;
  restore: StoredLocalDesign | { source?: never; record: SavedDesignRecord };
};

import type { HelpLaunchResult, HelpLaunchTarget, HelpLiveContext } from './components/HelpTutorialModal';
import type { GearTab } from './components/CostEstimatorModal';
const loadCostEstimatorModal = () => import('./components/CostEstimatorModal');
const preloadCostEstimatorModal = () => loadCostEstimatorModal().catch(() => loadCostEstimatorModal());
const createLazyCostEstimatorModal = () => lazy(loadCostEstimatorModal);
// Panels and drawers load on demand when opened (deferredComponent), keeping them out of the
// initial startup download and parse path. Their ErrorBoundaries catch any chunk load failure.
/** Suppress the unload prompt only for the VR navigation we start; never leave it suppressed if the page stays. */
function approveVrLeave(ref: { current: boolean }, approved: boolean) {
  ref.current = approved;
  if (!approved) return;
  const reset = () => { ref.current = false; window.removeEventListener('pageshow', reset); };
  window.addEventListener('pageshow', reset);
  window.setTimeout(reset, 5000);
}
const loadShowBundle = () => import('./data/showBundle');
const loadShowPaperwork = () => import('./data/showPaperwork');
const loadCaptureSession = () => import('./capture/captureSession');
const ShowFiles = deferredComponent(() => Promise.all([
  import('./components/ShowFiles'),
  loadShowBundle(),
  Promise.race([
    warmShowSchemasInPairs([4, 6, 18, 19, 20, 21]).catch(() => {}),
    new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
  ]),
]).then(([m]) => m.ShowFiles));
const LooseAssetRelink = deferredComponent(() => import('./components/ShowFiles').then((m) => m.LooseAssetRelink));
const PitchViewer = deferredComponent(() => import('./components/PitchViewer').then((m) => m.PitchViewer));
const MvrImportReportDialog = deferredComponent(() => import('./components/MvrImportReport').then((m) => m.MvrImportReport));
const MvrXchangePanel = deferredComponent(() => import('./components/MvrXchangePanel').then(m => m.MvrXchangePanel));
const MvrXchangeReviewHost = deferredComponent(() => import('./components/MvrXchangePanel').then(m => m.MvrXchangeReviewHost));
const CueListEditor = deferredComponent(() => import('./components/CueListEditor').then((m) => m.CueListEditor));
const StageDesigner = deferredComponent(() => import('./components/StageDesigner').then((m) => m.StageDesigner));
const EasyBuildPanel = deferredComponent(() => import('./components/EasyBuildPanel').then((m) => m.EasyBuildPanel));
const PHONE_LAYOUT = '(pointer: coarse) and (max-width: 700px), (pointer: coarse) and (max-height: 500px)';

const RigBuilderDrawer = deferredComponent(() => import('./components/RigBuilderDrawer').then((m) => m.RigBuilderDrawer));
const DmxMonitorDrawer = deferredComponent(() => import('./components/DmxMonitorDrawer').then((m) => m.DmxMonitorDrawer));
const ShowControlDrawer = deferredComponent(() => import('./components/ShowControlDrawer').then((m) => m.ShowControlDrawer));
const MeasureOverlayHud = deferredComponent(() => import('./components/MeasureOverlayHud').then((m) => m.MeasureOverlayHud));
const LuxOverlayLegend = deferredComponent(() => import('./components/LuxOverlayLegend').then((m) => m.LuxOverlayLegend));
const ViewportStageOverlay = deferredComponent(() => import('./components/ViewportStageOverlay').then((m) => m.ViewportStageOverlay));
const loadLinkedPlanPane = () => import('./components/LinkedPlanPane');
const LinkedPlanPane = deferredComponent(() => loadLinkedPlanPane().then((m) => m.LinkedPlanPane));
const LinkedSelectionInspector = deferredComponent(() => loadLinkedPlanPane().then((m) => m.LinkedSelectionInspector));
const ShortcutOverlay = deferredComponent(() => import('./components/ShortcutOverlay').then((m) => m.ShortcutOverlay));
const PreflightPanel = deferredComponent(() => import('./components/PreflightPanel').then((m) => m.PreflightPanel));
const HelpTutorialModal = deferredComponent(() => import('./components/HelpTutorialModal').then((m) => m.HelpTutorialModal));
const CaptureExportModal = deferredComponent(() => import('./components/CaptureExportModal').then((m) => m.CaptureExportModal));
const AvOutputPreviewModal = deferredComponent(() => import('./components/AvOutputPreviewModal').then((m) => m.AvOutputPreviewModal));
const AvPixelMapPreviewModal = deferredComponent(() => import('./components/AvPixelMapEditor').then((m) => m.AvPixelMapPreviewModal));
const AvLiveCaptureDock = deferredComponent(() => import('./components/AvLiveCaptureDock').then((m) => m.AvLiveCaptureDock));
import { createLiveStore } from './state/liveTelemetry';
import { deferredComponent } from './components/deferred';
import { RIG_TEMPLATES } from './data/presets';
import { INITIAL_SHOW_STATE, SHOW_CUES } from './data/showSeed';
import {
  clampConcertActIndex,
  DETROIT_CONCERT_ACTS,
  DETROIT_CONCERT_ID,
  fetchConcertActAudio,
  getConcertAct,
  parseConcertUrlParams,
  resolveConcertActStage,
} from './data/concertSetlist';
import { calculateProductionEstimate, formatUSD } from './data/productionEstimator';
import { applyDeskPatch } from './data/movingGroups';
import type { EasyLookPatches } from './data/easyLooks';
import { ApcPerformance } from './components/ApcPerformance';
import { PreviewSpotlight } from './components/PreviewSpotlight';
import {
  APC_BUTTONS, APC_CUE_IDS, APC_FADERS, APC_KNOBS, APC_PADS, APC_SCENES, apcActionAvailable, apcButtonLit, apcClearDials, apcClearLook, apcCue, apcDark, ApcLevelHolds, apcFaderValue, apcHoldEffect,
  apcLampValue, apcPadSelected, apcRefusalReason, apcTempoBpm, applyApcLook, resolveApcRig,
  type ApcAction, type ApcDeskState, type ApcDial, type ApcFader, type ApcHeads, type ApcHoldId,
} from './input/apc40Pack';
import { useApc40 } from './input/useApc40';
import {
  LIVE_WALL_URL, listedCameras, loadCameraChoice, openLiveCamera, rememberedCamera, saveCameraChoice, stripLegacyLiveWall,
  type LiveCamera, type LiveWallSource,
} from './data/liveWall';
import {
  helpTargetNeedsPro,
  isProAllowed,
  PRO_ON_PHONE_NOTICE,
  readStoredUiDensity,
  resolveInitialUiDensity,
  shownUiDensity,
  writeStoredUiDensity,
  type UiDensity,
} from './data/uiDensity';
import {
  AudioMapConfig,
  AudioMetrics,
  AudioTargetGroup,
  BumpState,
  CameraPreset,
  RigConfig,
  ShowCue,
  ShowState,
} from './types/show';

const StartPanel = deferredComponent(() => import('./components/StartPanel').then((m) => m.StartPanel));
const WatchView = deferredComponent(() => import('./components/WatchView').then((m) => m.WatchView));
const LdiVegasSplash = deferredComponent(() => import('./components/LdiVegasSplash').then((m) => m.LdiVegasSplash));
const LDI_SPLASH_DISMISSED_KEY = 'stageforge.ldiSplashDismissed.v1';
const START_PANEL_DISMISSED_KEY = 'stageforge.startPanelDismissed.v1';

function readStartPanelDontShow(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(START_PANEL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function shouldOpenLdiSplashOnBoot(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.has('ldi') && !isViewerUrlSearch(window.location.search);
}

function stripUrlParams(...keys: string[]): void {
  const params = new URLSearchParams(window.location.search);
  let changed = false;
  for (const k of keys) {
    if (params.has(k)) {
      params.delete(k);
      changed = true;
    }
  }
  if (!changed) return;
  const qs = params.toString();
  try {
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
  } catch { /* ignore */ }
}

function shouldOpenStartPanelOnBoot(): boolean {
  if (typeof window === 'undefined') return false;
  const s = window.location.search;
  const params = new URLSearchParams(s);
  if (
    params.has('ldi')
    || params.has('probe')
    || params.has('build')
    || parseConcertUrlParams(s).showId === DETROIT_CONCERT_ID
    || isViewerUrlSearch(s)
    || Boolean(typeof navigator !== 'undefined' && navigator.webdriver)
  ) {
    return false;
  }
  try {
    if (window.localStorage.getItem(START_PANEL_DISMISSED_KEY) === '1') return false;
    if (window.sessionStorage.getItem(START_PANEL_DISMISSED_KEY) === '1') return false;
    if (window.sessionStorage.getItem(LDI_SPLASH_DISMISSED_KEY) === '1') return false;
    return true;
  } catch {
    return true;
  }
}

function hasZipContainerMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  return (
    bytes[0] === 0x50
    && bytes[1] === 0x4b
    && (
      (bytes[2] === 0x03 && bytes[3] === 0x04)
      || (bytes[2] === 0x05 && bytes[3] === 0x06)
      || (bytes[2] === 0x07 && bytes[3] === 0x08)
    )
  );
}

const EMPTY_AUDIO: AudioMetrics = {
  playing: false,
  source: 'none',
  trackName: 'No Audio Loaded',
  energy: 0,
  bass: 0,
  mid: 0,
  high: 0,
  beat: false,
  beatPulse: 0,
  drop: false,
  spectrum: new Float32Array(32),
};

type WebXrPhase = 'disabled' | 'checking' | 'ready' | 'warning' | 'requesting' | 'active' | 'exiting';
type WebXrModule = typeof import('./xr/webXrAudience');

interface WebXrPageLatch {
  token: number;
  owner: StageEngine;
  session: XRSession | null;
  sessionEndListener: (() => void) | null;
  subscribers: Set<(active: boolean) => void>;
}

let nextWebXrPageLatchToken = 0;
let webXrPageLatch: WebXrPageLatch | null = null;

function isWebXrPageInterlocked(): boolean {
  return webXrPageLatch !== null;
}

function acquireWebXrPageLatch(owner: StageEngine): number {
  if (webXrPageLatch) throw new Error('A VR session request is already unresolved on this page.');
  const token = ++nextWebXrPageLatchToken;
  webXrPageLatch = {
    token,
    owner,
    session: null,
    sessionEndListener: null,
    subscribers: new Set(),
  };
  return token;
}

function releaseWebXrPageLatch(token: number, session?: XRSession): boolean {
  const latch = webXrPageLatch;
  if (!latch || latch.token !== token || (session && latch.session !== session)) return false;
  if (latch.session && latch.sessionEndListener) {
    latch.session.removeEventListener('end', latch.sessionEndListener);
  }
  webXrPageLatch = null;
  latch.owner.setWebXrPhysicalOutputInterlock(false);
  for (const subscriber of latch.subscribers) subscriber(false);
  latch.subscribers.clear();
  return true;
}

function bindWebXrPageLatchSession(token: number, session: XRSession) {
  const latch = webXrPageLatch;
  let endingBeforeAttach = false;
  let ended = false;
  const onEnd = () => {
    ended = true;
    if (!endingBeforeAttach) releaseWebXrPageLatch(token, session);
  };
  if (latch?.token === token) {
    latch.session = session;
    latch.sessionEndListener = onEnd;
    session.addEventListener('end', onEnd);
  }
  return async () => {
    endingBeforeAttach = true;
    try {
      await session.end();
      ended = true;
    } finally {
      endingBeforeAttach = false;
      if (ended) releaseWebXrPageLatch(token, session);
    }
  };
}

function subscribeWebXrPageLatch(subscriber: (active: boolean) => void): () => void {
  const latch = webXrPageLatch;
  if (!latch) {
    subscriber(false);
    return () => {};
  }
  latch.subscribers.add(subscriber);
  return () => latch.subscribers.delete(subscriber);
}

/** Probe-only evidence for the real page-lifetime owner; production UI never calls this. */
export function webXrPageLatchDiagnostics() {
  const latch = webXrPageLatch;
  return {
    interlocked: Boolean(latch),
    sessionBound: Boolean(latch?.session),
    owner: latch ? {
      disposed: latch.owner.isDisposed(),
      ...latch.owner.webXrDiagnostics(),
    } : null,
  };
}

function webXrBlocksPhysicalOutput(phase: WebXrPhase): boolean {
  return phase === 'requesting' || phase === 'active' || phase === 'exiting';
}

const REPLAY_BUMP_SOURCE = 'replay';

const NO_MUSIC: MusicRef = { kind: 'none', name: '', playing: false };
const SONG_NONE: SongSectionsStatus = { state: 'none' };
const NO_SCREEN: ScreenRef = { target: 'main-led', kind: 'none', name: '', playing: false };

function presetLook(rig: RigConfig): ShowState {
  const look = structuredClone(INITIAL_SHOW_STATE);
  const podIds = new Set(rig.trussPods.map(pod => pod.id));
  look.motors.podTargets = Object.fromEntries(
    Object.entries(look.motors.podTargets).filter(([id]) => podIds.has(id)),
  );
  if (!isSignalTower(rig)) return look;
  look.laser = signalTowerLaser(look.laser);
  look.led.tourText = 'SIGNAL TOWER // LIVE FEED';
  return look;
}

function presetCues(rig: RigConfig): ShowCue[] {
  const cues = structuredClone(SHOW_CUES);
  if (isSignalTower(rig)) {
    for (const cue of cues) {
      if (cue.state.laser) cue.state.laser = signalTowerLaser(cue.state.laser);
      if (cue.state.led) cue.state.led.tourText = 'SIGNAL TOWER // LIVE FEED';
    }
  }
  return cues;
}

const PRESET_JSON = new Set(Object.values(RIG_TEMPLATES).map((t) => JSON.stringify(t)));
const isPristinePreset = (rig: RigConfig) => PRESET_JSON.has(JSON.stringify(rig));

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv|mkv)$/i;
const EMPTY_DMX: DmxSnapshot = { u1: new Uint8Array(512), u2: new Uint8Array(512) };
const INITIAL_DISCRETE_AUDIO = {
  source: EMPTY_AUDIO.source as AudioMetrics['source'],
  playing: false,
  openingBlack: false,
  openingBar: undefined as number | undefined,
  openingTotalBars: undefined as number | undefined,
  openingBeforeDownbeat: false,
};

type WallMediaSlot = { kind: 'image' | 'video'; name: string };
type ShowcaseLookDefaults = { tilt: ShowState['laser']['tilt']; tourText: string };
type BundleAssetSelection = Pick<AssetBundleReference, 'entries' | 'availableDigests' | 'corruptDigests'>;
type PendingMvr = {
  result: Omit<MvrImport, 'resources'>; bundleAssets?: AssetBundleReference; normalized: RigConfig; request: number; fileName: string;
  consent: DocumentReplacementConsent;
  gdtf?: { reads: ReadonlyMap<string, GdtfProfileRead>; budget: { remaining: number; opsRemaining: number }; parseCount: number };
  desktopOpenToken?: string;
};

interface ConfirmedSaveOwnership {
  readonly session: SessionOwnershipMatch;
  readonly take: TakeOwnershipMatch;
}

type ShowSaveFormat = 'sfshow' | 'bundle' | 'show' | 'loose-show';
const CONCERT_SAVE_MESSAGE = 'Exit Detroit Concert before saving the show.';
const STOP_CAPTURE_MESSAGE = 'Stop video capture first.';
const hasCustomGlbs = ({ stage, crowd }: Pick<DesignContent, 'stage' | 'crowd'>) =>
  Boolean(stage?.layout?.models?.length || crowd?.placements.some(person => person.customPerson));

type AuthoredDocument = {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  interchange?: ShowInterchange;
  bundleAssets?: BundleAssetSelection;
  wallMedia?: WallMediaSlot & { fileId?: number };
  mvrReport: MvrReportRecord | null;
  cues: ShowCue[];
  cameraShots?: ShowCameraShot[];
  fx?: SpectacleShowFields;
  cableBook?: CableBookDocument;
  takeSnapshot?: TakeSnapshot;
  look?: ShowState;
  screen?: ScreenRef;
  expectedMusic?: MusicRef;
  activeCueId?: string | null;
  showcaseLookDefaults?: ShowcaseLookDefaults;
  projectors?: ShowState['laser']['projectors'];
  audioMap?: ShowState['audioMap'];
  concertOptics?: ShowState['concertOptics'];
};

interface DeskSessionSnapshot {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  interchange?: ShowInterchange;
  bundleAssets?: AssetBundleReference;
  cues: ShowCue[];
  cameraShots: ShowCameraShot[];
  /** Show v24 spectacle fields (spread, like the AI desk snapshot). */
  spectacle?: SpectacleShowFields['spectacle'];
  audioLtc?: SpectacleShowFields['audioLtc'];
  /** Show v27 cable book (devices, ports, runs). */
  cableBook?: CableBookDocument;
  activeCueId: string | null;
  cueModified: boolean;
  showState: ShowState;
  screen: ScreenRef;
  captureVideoPosition: boolean;
  activeCamera: CameraPreset;
  volume: number;
  take: TakeSnapshot;
  playbackTarget: PlaybackTarget;
  designMode: 'attached' | 'document' | 'preset';
  expectedMusic: MusicRef;
  mediaFiles: BundleAsset[];
  ildaClip: IldaClip | null;
  ildaMode: IldaRenderMode;
  ildaFps: number;
  lastMvrReport: MvrReportRecord | null;
  cinemaMode: boolean;
  takeMetaExplicit: boolean;
}

let viewerModeIpcQueue: Promise<unknown> = Promise.resolve();
let mvrShowSequence = 0;
const nextMvrShowId = () => `mvr-show-${++mvrShowSequence}`;

function syncDesktopViewerMode(active: boolean): Promise<boolean> {
  const bridge = window.stageforgeDesktop;
  if (!bridge?.setViewerMode) return Promise.resolve(true);
  const task = viewerModeIpcQueue.then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await bridge.setViewerMode(active);
        return true;
      } catch {
        // Retry once in case the main-process IPC handler raced with startup or focus.
      }
    }
    return false;
  });
  viewerModeIpcQueue = task.catch(() => {});
  return task;
}

export const App: React.FC = () => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<StageEngine | null>(null);
  const viewportNavRef = useRef<ViewportNavController | null>(null);
  const audioEngineRef = useRef<AudioEngine | null>(null);

  const [viewerMode, setViewerMode] = useState<boolean>(() => isViewerUrlSearch(window.location.search));
  const artNetInput = useArtNetInput(!viewerMode);
  const { invalidateDocument: invalidateArtNetDocument, stop: stopArtNetInput } = artNetInput;
  const viewerModeRef = useRef(viewerMode);
  const deskSnapshotRef = useRef<DeskSessionSnapshot | null>(null);
  viewerModeRef.current = viewerMode;
  const pendingViewerEntriesRef = useRef(0);
  const syncPsnPreview = useCallback((preview: PsnPreviewController) => engineRef.current?.setPsnPreview(preview), []);
  const editorInputAllowed = useCallback(() => !viewerModeRef.current && pendingViewerEntriesRef.current === 0 &&
    !isViewerUrlSearch(window.location.search), []);
  const psnInput = usePsnInput(!viewerMode, syncPsnPreview, editorInputAllowed);
  const psnBusy = useSyncExternalStore(psnInput.store.subscribe, () => psnInput.store.get().phase !== 'off');
  const { invalidateDocument: invalidatePsnDocument } = psnInput;
  const [mvrXchangeOpen, setMvrXchangeOpen] = useState(false);
  const [remoteMvr, setRemoteMvr] = useState<{
    proposal: MvrXchangeProposal;
    resolve: typeof import('./interchange/mvr/mvrXchangeReview').resolveMvrXchangeProposal;
    assets: Awaited<ReturnType<typeof mvrBundleAssets>>;
  } | null>(null);
  const remoteMvrRef = useRef(remoteMvr);
  const installRemoteMvr = useCallback((next: typeof remoteMvr) => {
    remoteMvrRef.current = next;
    setRemoteMvr(next);
  }, []);
  const clearRemoteMvr = useCallback(() => installRemoteMvr(null), [installRemoteMvr]);
  const [mvrShowId, setMvrShowId] = useState(nextMvrShowId);
  const mvrShowIdRef = useRef(mvrShowId);
  const mvrRevision = useRef(0);
  const [, refreshMvrReview] = useState(0);
  const markMvrEdit = useCallback(() => {
    mvrRevision.current++;
    if (remoteMvrRef.current) refreshMvrReview(mvrRevision.current);
  }, []);
  type RemoteMvrDelivery = (offer: MvrXchangeOffer, bytes: Uint8Array, digest: string, isCurrent: () => boolean) => Promise<void>;
  const prepareRemoteMvr = useRef<RemoteMvrDelivery>(async () => {});
  const deliverRemoteMvr = useCallback<RemoteMvrDelivery>((...args) => prepareRemoteMvr.current(...args), []);
  const deskExchangeAllowed = useCallback(() => editorInputAllowed() && !deskSnapshotRef.current, [editorInputAllowed]);
  const mvrXchange = useMvrXchange(!viewerMode, deskExchangeAllowed, deliverRemoteMvr, clearRemoteMvr);
  const mvrBusy = useSyncExternalStore(mvrXchange.store.subscribe, () => mvrXchange.store.get().phase !== 'off');
  const resetMvrDocument = () => {
    mvrXchange.invalidateDocument();
    mvrShowIdRef.current = nextMvrShowId();
    setMvrShowId(mvrShowIdRef.current);
    setMvrXchangeOpen(false);
  };

  // Device-local renderer & quality preset preferences (Sprint 15 + Wave D DL4-DL6: never serialized into show files)
  const renderTier = useMemo(() => detectRenderTier(), []);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const prefersReducedMotionRef = useRef(prefersReducedMotion);
  const [detailedHumanDisplay, setDetailedHumanDisplay] = useState<DetailedHumanDisplay>({ suppression: 'tier', warning: false });
  const [qualityState, setQualityState] = useState<QualityPolicyState>(() => loadInitialQualityState());
  const qualityStateRef = useRef(qualityState);
  const resolvedQuality = useMemo(
    () => resolveEffectiveQuality({
      preset: qualityState.preset,
      baseSettings: qualityState.baseSettings,
      tier: renderTier,
      prefersReducedMotion,
      xrSurface: false,
      presentationBase: qualityState.presentationBase,
      cinematicFlags: qualityState.cinematicFlags,
      autoLevel: qualityState.autoLevel,
    }),
    [qualityState, renderTier, prefersReducedMotion],
  );
  const resolvedQualityRef = useRef(resolvedQuality);
  const renderSettings = resolvedQuality.effectiveSettings;
  const renderSettingsRef = useRef(renderSettings);
  const showBalancedOffer = shouldOfferBalancedUpgrade(qualityState, renderTier);
  const [crowdCastMode, setCrowdCastMode] = useState<CrowdCastMode>(() => loadCrowdCastMode());
  const crowdCastModeRef = useRef(crowdCastMode);
  crowdCastModeRef.current = crowdCastMode;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [navHintDismissed, setNavHintDismissed] = useState<boolean>(() => {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem('stageforge.navHintDismissed.v1') === '1';
    } catch {
      return false;
    }
  });
  const dismissNavHint = useCallback(() => {
    setNavHintDismissed(true);
    try {
      localStorage.setItem('stageforge.navHintDismissed.v1', '1');
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
  }, []);
  const handleChangeCrowdCastMode = useCallback((mode: CrowdCastMode) => {
    crowdCastModeRef.current = mode;
    if (!viewerModeRef.current) saveCrowdCastMode(mode);
    engineRef.current?.setCrowdCastMode(mode);
    setCrowdCastMode(mode);
  }, []);
  const [webXrPhase, setWebXrPhase] = useState<WebXrPhase>('disabled');
  const webXrPhaseRef = useRef<WebXrPhase>('disabled');
  webXrPhaseRef.current = webXrPhase;
  const [webXrPageInterlocked, setWebXrPageInterlocked] = useState(isWebXrPageInterlocked);
  const webXrModuleRef = useRef<WebXrModule | null>(null);
  const webXrRequestGenerationRef = useRef(0);
  const webXrWarningAcknowledgedRef = useRef(false);
  const requestWebXrExitRef = useRef<() => void>(() => {});
  // Loaded only after an immersive session has been granted so the default-off/non-XR path
  // performs no XR preference read or resource allocation.
  const webXrQualityProfileRef = useRef<XrQualityProfile | null>(null);
  const webXrAudienceActionsRef = useRef<XrAudienceActions>({
    goCue: () => {}, backCue: () => {}, setHaze: () => {}, toggleDemo: () => {}, toggleMute: () => {},
    setQualityProfile: () => {}, requestExit: () => {},
    getStatus: () => ({
      cueLabel: 'No cue', hazeLevel: 0, demoPlaying: false, muted: false,
      preflightLabel: 'Not checked', laserLabel: 'Lasers: simulated visualization only',
    }),
  });
  // Desktop session-only opt-in. XR entry forces this off; the in-world menu owns a separate
  // warning-acknowledged, non-persistent override and clears it on hide/exit.
  const [fullRateStrobeOptIn, setFullRateStrobeOptIn] = useState(false);
  const [calmLights, setCalmLights] = useState(false);
  useEffect(() => {
    setDemoCalm(calmLights);
    return () => setDemoCalm(false);
  }, [calmLights]);
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureStart, setCaptureStart] = useState<{
    tab: 'offline';
    resolution: OfflineResolutionPreset;
    easyClip?: { dropMs: number | null; songMs: number | null };
  } | null>(null);
  const [easyBuildOpen, setEasyBuildOpen] = useState(false);
  const easyBuildOpenRef = useRef(false);
  easyBuildOpenRef.current = easyBuildOpen;
  const ownShowShotRef = useRef<CameraPreset | null>(null);
  const ownShowCameraRef = useRef<((pos: ReturnType<typeof getDemoPosition>, rig: RigConfig, still: boolean) => CameraPreset) | null>(null);
  const [easyBuildStartInPicker, setEasyBuildStartInPicker] = useState(false);
  const [buildLabel, setBuildLabel] = useState<'Build' | 'Remix' | 'Change stage'>('Build');
  const buildLabelRef = useRef<'Build' | 'Remix' | 'Change stage'>('Build');
  const updateBuildLabel = (next: 'Build' | 'Remix' | 'Change stage') => {
    buildLabelRef.current = next;
    setBuildLabel(next);
  };
  const closeEasyBuild = () => {
    ownShowShotRef.current = null;
    setEasyBuildOpen(false);
  };
  const toggleCinemaMode = () => {
    setEasyBuildOpen(false);
    setCinemaMode((v) => !v);
  };
  const [captureRecordingActive, setCaptureRecordingActive] = useState(false);
  const captureRecordingActiveRef = useRef(false);
  captureRecordingActiveRef.current = captureRecordingActive;
  const [captureInterlockActive, setCaptureInterlockActive] = useState(false);
  const captureInterlockRef = useRef(false);
  const studioRuntimeRef = useRef<StageEngineRuntime | null>(null);
  const studioPostRef = useRef<EnginePostPipelineLike | null>(null);

  const applyPrefersReducedMotion = useCallback((matches: boolean) => {
    const next = Boolean(matches);
    prefersReducedMotionRef.current = next;
    const nextResolved = resolveEffectiveQuality({
      preset: qualityStateRef.current.preset,
      baseSettings: qualityStateRef.current.baseSettings,
      tier: renderTier,
      prefersReducedMotion: next,
      xrSurface: false,
      presentationBase: qualityStateRef.current.presentationBase,
      cinematicFlags: qualityStateRef.current.cinematicFlags,
      autoLevel: qualityStateRef.current.autoLevel,
    });
    resolvedQualityRef.current = nextResolved;
    renderSettingsRef.current = nextResolved.effectiveSettings;
    if (next) {
      engineRef.current?.setFullRateStrobePreview(false);
    }
    engineRef.current?.setPrefersReducedMotion(next);
    engineRef.current?.setQualityPresentation(nextResolved.presentation, nextResolved.cinematic);
    setPrefersReducedMotion(next);
  }, [renderTier]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => applyPrefersReducedMotion(e.matches);
    applyPrefersReducedMotion(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [applyPrefersReducedMotion]);

  const webXrOutputBlocked = webXrPageInterlocked || webXrBlocksPhysicalOutput(webXrPhase);
  const effectiveFullRateStrobe = resolveEffectiveFullRateStrobe({
    userOptIn: fullRateStrobeOptIn && !captureInterlockActive,
    prefersReducedMotion,
    xrPresenting: webXrOutputBlocked || captureInterlockActive,
    viewerMode,
  });
  const effectiveFullRateStrobeRef = useRef(effectiveFullRateStrobe);
  effectiveFullRateStrobeRef.current = effectiveFullRateStrobe;
  const effectiveLookOutput = resolveEffectiveLookOutput(renderSettings, renderTier, prefersReducedMotion);

  useEffect(() => {
    if (!webXrPageInterlocked) return;
    return subscribeWebXrPageLatch((active) => {
      setWebXrPageInterlocked(active);
      engineRef.current?.setWebXrPhysicalOutputInterlock(active);
    });
  }, [webXrPageInterlocked]);

  useEffect(() => {
    let cancelled = false;
    const xr = navigator.xr;
    const eligible = renderSettings.webxrAudience && !viewerMode && !window.stageforgeDesktop && Boolean(xr?.isSessionSupported);
    if (!eligible || !xr) {
      const engine = engineRef.current;
      if (webXrBlocksPhysicalOutput(webXrPhaseRef.current) || engine?.isWebXrSessionActive()) {
        if (webXrPhaseRef.current === 'requesting') webXrRequestGenerationRef.current++;
        webXrPhaseRef.current = 'exiting';
        setWebXrPhase('exiting');
        if (engine?.isWebXrSessionActive()) void engine.exitWebXrSession();
        return;
      }
      webXrPhaseRef.current = 'disabled';
      setWebXrPhase('disabled');
      return;
    }
    // A slow session.end() remains fail-closed. Its completion callback chooses ready/disabled.
    if (webXrPhaseRef.current === 'exiting') return;
    webXrPhaseRef.current = 'checking';
    setWebXrPhase('checking');
    void xr.isSessionSupported('immersive-vr').then((supported) => {
      if (cancelled) return;
      const next: WebXrPhase = supported ? 'ready' : 'disabled';
      webXrPhaseRef.current = next;
      setWebXrPhase(next);
    }).catch(() => {
      if (cancelled) return;
      webXrPhaseRef.current = 'disabled';
      setWebXrPhase('disabled');
    });
    return () => { cancelled = true; };
  }, [renderSettings.webxrAudience, viewerMode]);

  const updateRenderSettings = useCallback((patch: Partial<RenderSettings>, persist = true) => {
    const nextState = { ...applyQualityRenderEdit(qualityStateRef.current, patch, renderTier), autoLevel: qualityStateRef.current.autoLevel };
    const nextResolved = resolveEffectiveQuality({
      preset: nextState.preset,
      baseSettings: nextState.baseSettings,
      tier: renderTier,
      prefersReducedMotion: prefersReducedMotionRef.current,
      xrSurface: false,
      presentationBase: nextState.presentationBase,
      cinematicFlags: nextState.cinematicFlags,
      autoLevel: nextState.autoLevel,
    });
    qualityStateRef.current = nextState;
    resolvedQualityRef.current = nextResolved;
    renderSettingsRef.current = nextResolved.effectiveSettings;
    // Never write localStorage in read-only Pitch Viewer mode or from `?probe` test helpers.
    if (persist && !viewerModeRef.current) {
      saveRenderSettings(nextState.baseSettings);
      saveQualityRecord(nextState);
    }
    engineRef.current?.setRenderSettings(nextResolved.effectiveSettings);
    engineRef.current?.setQualityPresentation(nextResolved.presentation, nextResolved.cinematic);
    setQualityState(nextState);
  }, [renderTier]);

  const commitQualityState = useCallback((nextState: QualityPolicyState, persist: boolean) => {
    const nextResolved = resolveEffectiveQuality({
      preset: nextState.preset,
      baseSettings: nextState.baseSettings,
      tier: renderTier,
      prefersReducedMotion: prefersReducedMotionRef.current,
      xrSurface: false,
      presentationBase: nextState.presentationBase,
      cinematicFlags: nextState.cinematicFlags,
      autoLevel: nextState.autoLevel,
    });
    qualityStateRef.current = nextState;
    resolvedQualityRef.current = nextResolved;
    renderSettingsRef.current = nextResolved.effectiveSettings;
    if (persist && !viewerModeRef.current) {
      if (nextState.preset === 'custom') saveRenderSettings(nextState.baseSettings);
      saveQualityRecord(nextState);
    }
    engineRef.current?.setRenderSettings(nextResolved.effectiveSettings);
    engineRef.current?.setQualityPresentation(nextResolved.presentation, nextResolved.cinematic);
    setQualityState(nextState);
  }, [renderTier]);

  const handleSelectQualityPreset = useCallback((preset: QualityPreset, persist = true) => {
    const nextState = { ...selectQualityPreset(qualityStateRef.current, preset, renderTier), autoLevel: qualityStateRef.current.autoLevel };
    commitQualityState(nextState, persist);
  }, [renderTier, commitQualityState]);

  const applyAutoLevel = useCallback((level: 'cinematic' | 'balanced') => {
    commitQualityState({ ...qualityStateRef.current, autoLevel: level === 'cinematic' ? 'cinematic' : undefined }, false);
  }, [commitQualityState]);

  const handleDismissBalancedOffer = useCallback(() => {
    const nextState = dismissBalancedUpgradeOffer(qualityStateRef.current);
    qualityStateRef.current = nextState;
    if (!viewerModeRef.current) {
      saveQualityRecord(nextState);
    }
    setQualityState(nextState);
  }, []);

  const getDisplayDiagnostics = useCallback(() => {
    const diag = engineRef.current?.getDisplayDiagnostics() ?? null;
    if (!diag) return null;
    return {
      ...diag,
      cinematic: studioPostRef.current?.getCinematicDiagnostics?.() ?? null,
    };
  }, []);

  // Clear the session-only full-rate opt-in whenever reduced-motion turns on or Pitch Viewer is entered
  // so leaving Pitch Viewer or disabling reduced-motion never silently re-arms full-rate flashing.
  useEffect(() => {
    if (prefersReducedMotion || viewerMode || webXrOutputBlocked || captureInterlockActive) {
      setFullRateStrobeOptIn(false);
    }
    if (prefersReducedMotion || captureInterlockActive) {
      engineRef.current?.setFullRateStrobePreview(false);
    }
  }, [prefersReducedMotion, viewerMode, webXrOutputBlocked, captureInterlockActive]);

  useEffect(() => {
    engineRef.current?.setFullRateStrobePreview(effectiveFullRateStrobe);
  }, [effectiveFullRateStrobe]);
  useEffect(() => {
    engineRef.current?.setPrefersReducedMotion(prefersReducedMotion);
  }, [prefersReducedMotion]);
  const capabilities = useMemo(() => capabilitiesForMode(viewerMode ? 'viewer' : 'editor'), [viewerMode]);
  const capabilitiesRef = useRef(capabilities);
  capabilitiesRef.current = capabilities;
  const sessionEpochRef = useRef(0);
  const apcEpoch = useRef(0);
  const apcInvalidate = useRef<() => void>(() => {});
  const apcRearm = useRef<() => void>(() => {});
  const apcDocumentRequest = useRef<number | null>(null);
  const [, setApcDocumentPending] = useState(false);
  const apcModalRef = useRef(false);
  const [apcOpen, setApcOpen] = useState(false);
  const apcOpenRef = useRef(false);
  // Whether the desk's panel is showing. Closing the panel only gets it out of the way of the stage:
  // a connected controller keeps playing, as it does in Cinema mode.
  const [apcPanel, setApcPanel] = useState(true);
  // Levels held by the desk's channel stops, so a second press brings each one back. Never saved with the show.
  const [apcStops, setApcStops] = useState<Partial<Record<ApcFader, number>>>({});
  const apcStopsRef = useRef(apcStops);
  // Which heads the colour pads address, and what is being held down on the desk or the controller.
  // Like the stops, neither is part of the show.
  const [apcHeads, setApcHeads] = useState<ApcHeads>('all');
  const apcHeadsRef = useRef<ApcHeads>('all');
  const [apcHeld, setApcHeld] = useState<ReadonlySet<ApcHoldId>>(() => new Set());
  // The levels Clear to dark took to zero, while the blackout it switched on is still on.
  const [apcCleared, setApcCleared] = useState<readonly ApcDial[] | null>(null);
  const apcLevelHolds = useRef(new ApcLevelHolds());
  const apcHoldsRef = useRef(new Map<ApcHoldId, { sources: Set<'midi' | 'screen'>; undo?: (state: ShowState) => ShowState }>());
  const apcDocumentEpoch = useRef(0);
  const apcResetRig = useRef<(resetDesk: boolean, replaceLook: boolean) => void>(() => {});
  const spotlightRevoke = useRef<() => void>(() => {});
  const fenceApc = useCallback(() => {
    apcEpoch.current++;
    apcInvalidate.current();
    spotlightRevoke.current();
  }, []);
  const beginApcDocumentRequest = (request: number) => {
    apcDocumentRequest.current = request;
    setApcDocumentPending(true);
    fenceApc();
  };
  const finishApcDocumentRequest = (request: number) => {
    if (apcDocumentRequest.current !== request) return;
    apcDocumentRequest.current = null;
    setApcDocumentPending(false);
  };

  const [savedDesign, setSavedDesign] = useState(readSavedDesign);
  const savedDesignRef = useRef(savedDesign);
  const initialDesign = !viewerMode && savedDesign.status === 'ready' ? savedDesign.record.current : undefined;
  const localDesignMode = useRef<'attached' | 'document' | 'preset'>(initialDesign ? 'attached' : 'preset');
  const [designSaveFailed, setDesignSaveFailed] = useState(false);
  const designSaveFailedRef = useRef(false);
  designSaveFailedRef.current = designSaveFailed;
  const [initialStage] = useState(() => initialDesign ? initialDesign.stage : structuredClone(SIGNAL_TOWER_STAGE));
  const nativeStage = useRef<NativeStage | undefined>(initialStage);
  const crowdRef = useRef<CrowdLayout | undefined>(initialDesign?.crowd);
  const interchangeRef = useRef<ShowInterchange | undefined>(undefined);
  const [bundleAssetStore] = useState(() => new BundleAssetStore());
  const [gdtfPlayback] = useState(() => new GdtfPlayback());
  const activeBundleAssets = useRef<AssetBundleReference | undefined>(undefined);
  const activeBundleSelection = useRef<BundleAssetSelection | undefined>(undefined);
  const capturedAiProbe = useRef<{ capturedAt: number; reference: AssetBundleReference } | undefined>(undefined);
  const exportedLayouts = useRef(new WeakMap<NonNullable<NativeStage['layout']>, NonNullable<NativeStage['layout']>>());
  const mvrOfferedLayouts = useRef(new WeakMap<NonNullable<NativeStage['layout']>, NonNullable<NativeStage['layout']>>());
  const stageWithExportedIds = (stage?: NativeStage) => {
    const layout = stage?.layout && exportedLayouts.current.get(stage.layout);
    return stage && layout && layout !== stage.layout ? { ...stage, layout } : stage;
  };
  const stageForExchange = (stage?: NativeStage) => {
    const withSavedIds = stageWithExportedIds(stage);
    const offeredLayout = stage?.layout && mvrOfferedLayouts.current.get(stage.layout);
    return offeredLayout && stage && withSavedIds === stage ? { ...stage, layout: offeredLayout } : withSavedIds;
  };
  const [documentHistory] = useState(() => new DocumentHistory<AuthoredDocument>(undefined, ({ bundleAssets }) => {
    if (!bundleAssets) return;
    const reference = bundleAssetStore.retainEntries(bundleAssets.entries, bundleAssets.availableDigests, bundleAssets.corruptDigests);
    return () => reference.release();
  }));
  const [, refreshHistoryControls] = useState(0);
  const [historyMedia] = useState(() => new HistoryAssets<File>(file => file.size));
  const historyActionRef = useRef<(direction: 'undo' | 'redo') => boolean>(() => false);
  const [deskLayerView, setDeskLayerView] = useState(readLayerView);
  const [viewerLayerView, setViewerLayerView] = useState<typeof deskLayerView>();
  const [deskOverlayMode, setDeskOverlayMode] = useState<StageOverlayMode>('off');
  const [viewerOverlayMode, setViewerOverlayMode] = useState<StageOverlayMode>('off');
  const overlayMode = viewerMode ? viewerOverlayMode : deskOverlayMode;
  const layerView = viewerMode ? viewerLayerView ?? deskLayerView : deskLayerView;
  const currentLayerView = useRef(layerView);
  currentLayerView.current = layerView;
  const setLocalLayerView: LayerViewAction = (id, flag, value) => {
    const next = changeLayerView(currentLayerView.current, id, flag, value);
    currentLayerView.current = next;
    if (viewerModeRef.current) {
      setViewerLayerView(next);
      return;
    }
    setDeskLayerView(next);
    try { localStorage.setItem(LAYER_VIEW_KEY, JSON.stringify(next)); } catch { /* The current session still works. */ }
  };
  const checkLayerEdit = (nextRig: RigConfig, nextStage: NativeStage | undefined) => {
    if (!protectedOrganizationObjectChanged(rigRef.current, nativeStage.current, nextRig, nextStage, currentLayerView.current)) return true;
    showToast('Show and unlock the affected objects before editing them.');
    return false;
  };
  const [studioStage, setStudioStage] = useState(nativeStage.current);
  const psnScenicProps = useMemo(() => (studioStage?.layout?.props ?? []).filter(
    (prop): prop is typeof prop & { id: string } => prop.type === 'scenic' && Boolean(prop.id),
  ), [studioStage]);
  const readPsnTransforms = useCallback((propId: string | null) => engineRef.current?.psnPropTransforms(propId), []);
  const [studioCrowd, setStudioCrowd] = useState<CrowdLayout | undefined>(initialDesign?.crowd);
  const setStageDirect = (stage?: NativeStage) => {
    const trackedId = psnInput.preview.propId;
    if (trackedId && !stage?.layout?.props?.some(prop => prop.type === 'scenic' && prop.id === trackedId)) {
      psnInput.selectProp(null);
    }
    nativeStage.current = stage;
    setStudioStage(stage);
  };
  const hasMainWall = (next: RigConfig, stage?: NativeStage) =>
    next.ledWall.enabled || isCustomMainWall(stage?.walls.find(wall => wall.id === 'main-led'));
  const installStage = (stage?: NativeStage, nextRig = rigRef.current) => {
    if (!capabilitiesRef.current.edit) return;
    stage = stageWithExportedIds(stage);
    const prevGeo = JSON.stringify({ walls: nativeStage.current?.walls ?? null, layout: nativeStage.current?.layout ?? null });
    const nextGeo = JSON.stringify({ walls: stage?.walls ?? null, layout: stage?.layout ?? null });
    if (prevGeo !== nextGeo) {
      interchangeRef.current = pruneRemovedLayoutInterchange(interchangeRef.current, nextRig, stage, nativeStage.current);
    }
    if (!hasMainWall(nextRig, stage)) stopLiveWallRef.current();
    setStageDirect(stage);
  };
  const setCrowdDirect = (crowd?: CrowdLayout) => {
    crowdRef.current = crowd;
    setStudioCrowd(crowd);
  };
  const installCrowd = (crowd?: CrowdLayout) => {
    if (!capabilitiesRef.current.edit) return;
    setCrowdDirect(crowd);
  };
  const installBundleAssets = (reference?: AssetBundleReference) => {
    const next = reference?.retain();
    activeBundleAssets.current?.release();
    activeBundleAssets.current = next;
    activeBundleSelection.current = next && {
      entries: next.entries, availableDigests: next.availableDigests, corruptDigests: next.corruptDigests,
    };
    engineRef.current?.setUserModelBytesResolver(digest => activeBundleAssets.current?.readByDigest('venue-prop-glb', digest));
    syncSpectacle();
  };
  const mergeBundleAssets = (list: readonly BundleAssetInput[]) => {
    const current = activeBundleAssets.current?.readAll() ?? [];
    const key = ({ entry }: BundleAssetInput) => `${entry.role}:${entry.id}`;
    const byKey = new Map(current.map(input => [key(input), input]));
    let changed = false;
    for (const input of list) {
      const previous = byKey.get(key(input));
      if (previous?.entry.sha256 === input.entry.sha256 && hasBundleAssetData(previous)) continue;
      byKey.set(key(input), input);
      changed = true;
    }
    if (!changed) return;
    const held = bundleAssetStore.retain([...byKey.values()]);
    try { installBundleAssets(held); } finally { held.release(); }
  };
  const installInterchange = (interchange?: ShowInterchange, reference?: AssetBundleReference) => {
    installBundleAssets(reference);
    interchangeRef.current = interchange;
  };
  const isShowAttachment = (entry: BundleAssetManifestEntry) =>
    entry.role !== 'mvr-resource' && entry.role !== 'gdtf-profile';
  const retainRigReplacementAssets = (stage?: NativeStage, imported?: AssetBundleReference, nextShow?: SpectacleShowFields & { crowd?: CrowdLayout }) => {
    const current = activeBundleAssets.current;
    const models = addCrowdAssetDigests(new Set(stage?.layout?.models?.map(model => model.assetSha256)), nextShow?.crowd);
    const trajectories = new Map(nextShow?.spectacle?.assets?.map(asset => [asset.id, asset.sha256]));
    const entries = (current?.entries ?? []).filter(entry => isShowAttachment(entry) &&
      (entry.role !== 'venue-prop-glb' || models.has(entry.sha256)) &&
      (!nextShow || entry.role !== 'drone-trajectory' || trajectories.get(entry.id) === entry.sha256));
    if (!entries.length) return imported?.retain();
    entries.push(...imported?.entries ?? []);
    const digests = new Set(entries.map(entry => entry.sha256));
    const available = new Set([...(current?.availableDigests ?? []), ...(imported?.availableDigests ?? [])]);
    return bundleAssetStore.retainEntries(entries, [...available].filter(digest => digests.has(digest)), current?.corruptDigests);
  };
  const clearRigInterchange = () => {
    const reference = retainRigReplacementAssets();
    try { installInterchange(undefined, reference); }
    finally { reference?.release(); }
  };
  // Replacing the rig drops authored walls, hangs, wall cues, crowd, and cable book; never do that silently.
  const confirmDiscardStage = (desk?: DeskSessionSnapshot | null) => {
    const stage = pruneNativeStage(desk ? desk.stage : nativeStage.current);
    const crowd = desk ? desk.crowd : crowdRef.current;
    const cables = desk ? desk.cableBook : cableBookRef.current;
    if (!stage && !crowd && !cables) return true;
    if (!crowd && !cables && (desk?.designMode ?? localDesignMode.current) === 'preset' &&
      JSON.stringify(stage) === JSON.stringify(SIGNAL_TOWER_STAGE)) return true;
    const parts = [
      stage?.walls.some(w => w.id !== 'main-led') && 'secondary screens',
      stage?.screenEvents.length && `${stage.screenEvents.length} wall cues`,
      stage?.layout?.hangs && 'aimed speaker hangs',
      (stage?.layout?.trusses?.length || stage?.layout?.props?.length || stage?.layout?.models?.length) && 'authored trusses, props and 3D models',
      crowd && 'the authored crowd',
      cables && 'the cable book',
    ].filter(Boolean);
    return window.confirm(`Replacing the rig discards ${parts.length ? parts.join(', ') : 'the authored stage layout'}. Continue?`);
  };
  const [rig, setRig] = useState<RigConfig>(() =>
    initialDesign?.rig ?? structuredClone(RIG_TEMPLATES.signal_tower)
  );
  const rigRef = useRef(rig);
  rigRef.current = rig;
  const fixtureSpecs = interchangeRef.current?.mvr?.fixtureSpecs;
  const gdtfBundle = activeBundleAssets.current;
  const gdtfBindings = useMemo(() => gdtfPlayback.reconcile(fixtureSpecs, gdtfBundle), [gdtfPlayback, fixtureSpecs, gdtfBundle]);
  const cancelCuePreviewRef = useRef<(record?: boolean) => void>(() => {});
  const [showState, setShowStateRaw] = useState<ShowState>(() => {
    const base = presetLook(rig);
    if (!initialDesign && isSignalTower(rig)) base.led.visualMode = 'tour_text';
    const savedOptics = initialDesign?.look?.concertOptics;
    return savedOptics && !isDefaultConcertOptics(savedOptics)
      ? { ...base, concertOptics: cloneConcertOptics(savedOptics) }
      : base;
  });
  const showStateRef = useRef(showState);
  showStateRef.current = showState;
  const operatorBlackoutRef = useRef(false);
  const [operatorBlackout, setOperatorBlackout] = useState(false);
  const effectiveBlackout = showState.blackout || (!viewerMode && operatorBlackout);
  // Every ordinary authored mutation terminates an active cue preview transition first.
  // Cue fire and deterministic take replay use setShowStateRaw directly, then install their one evaluator.
  const setShowState = useCallback<React.Dispatch<React.SetStateAction<ShowState>>>((action) => {
    cancelCuePreviewRef.current(true);
    markMvrEdit();
    setShowStateRaw(action);
  }, [markMvrEdit]);
  type CuePreviewRuntime =
    | { kind: 'running'; descriptor: CueFadeDescriptor; startedAt: number }
    | { kind: 'held'; levels: CueFadeLevels };
  const cuePreviewRef = useRef<CuePreviewRuntime | null>(null);
  const cuePreviewRafRef = useRef(0);
  const publishCueFadeInterruptionRef = useRef<(descriptor: CueFadeDescriptor) => void>(() => {});
  const publishCueTransitionRef = useRef<(
    next: { look: ShowState; cueId: string; screen?: ScreenRef },
    descriptor?: CueFadeDescriptor,
  ) => void>(() => {});
  const currentCuePreviewLevels = useCallback((now = performance.now()): CueFadeLevels => {
    const active = cuePreviewRef.current;
    if (active?.kind === 'running') return evaluateCueFade(active.descriptor, now - active.startedAt);
    if (active?.kind === 'held') return active.levels;
    return cueFadeLevels(showStateRef.current);
  }, []);
  const clearCuePreview = useCallback(() => {
    cancelAnimationFrame(cuePreviewRafRef.current);
    cuePreviewRafRef.current = 0;
    cuePreviewRef.current = null;
    engineRef.current?.clearCuePreviewLevels();
  }, []);
  const installCuePreview = useCallback((descriptor: CueFadeDescriptor, elapsedMs: number, running: boolean) => {
    clearCuePreview();
    const elapsed = Math.max(0, Math.min(descriptor.durationMs, elapsedMs));
    const levels = evaluateCueFade(descriptor, elapsed);
    if (elapsed >= descriptor.durationMs) return;
    engineRef.current?.setCuePreviewLevels(levels.beamIntensity, levels.washIntensity);
    if (!running) {
      cuePreviewRef.current = { kind: 'held', levels };
      return;
    }
    cuePreviewRef.current = { kind: 'running', descriptor, startedAt: performance.now() - elapsed };
    const step = (now: number) => {
      const active = cuePreviewRef.current;
      if (!active || active.kind !== 'running' || active.descriptor !== descriptor) return;
      const next = evaluateCueFade(descriptor, now - active.startedAt);
      engineRef.current?.setCuePreviewLevels(next.beamIntensity, next.washIntensity);
      if (now - active.startedAt >= descriptor.durationMs) {
        clearCuePreview();
      } else {
        cuePreviewRafRef.current = requestAnimationFrame(step);
      }
    };
    cuePreviewRafRef.current = requestAnimationFrame(step);
  }, [clearCuePreview]);
  const installResolvedCuePreview = useCallback((resolved?: ResolvedCuePreview) => {
    if (!resolved) {
      clearCuePreview();
      return;
    }
    if (!resolved.running) {
      clearCuePreview();
      cuePreviewRef.current = { kind: 'held', levels: resolved.levels };
      engineRef.current?.setCuePreviewLevels(resolved.levels.beamIntensity, resolved.levels.washIntensity);
      return;
    }
    installCuePreview(
      makeCueFadeDescriptor(resolved.levels, resolved.target, resolved.remainingMs),
      0,
      true,
    );
  }, [clearCuePreview, installCuePreview]);
  const cancelCuePreview = useCallback((record = true) => {
    const active = cuePreviewRef.current;
    if (!active) return;
    const from = currentCuePreviewLevels();
    const to = cueFadeLevels(showStateRef.current);
    clearCuePreview();
    if (record && (Math.abs(from.beamIntensity - to.beamIntensity) > 1e-6 || Math.abs(from.washIntensity - to.washIntensity) > 1e-6)) {
      publishCueFadeInterruptionRef.current(makeCueFadeDescriptor(from, to, 0));
    }
  }, [clearCuePreview, currentCuePreviewLevels]);
  cancelCuePreviewRef.current = cancelCuePreview;
  useEffect(() => () => clearCuePreview(), [clearCuePreview]);
  const bumpLedgerRef = useRef(new BumpLedger());
  const bumpExpiryTimerRef = useRef<number | null>(null);
  const [liveBump, setLiveBump] = useState<BumpState>(EMPTY_BUMP);
  const liveBumpRef = useRef<BumpState>(EMPTY_BUMP);
  const syncLiveBump = useCallback(() => {
    if (bumpExpiryTimerRef.current !== null) {
      window.clearTimeout(bumpExpiryTimerRef.current);
      bumpExpiryTimerRef.current = null;
    }
    const now = performance.now();
    const canEdit = capabilitiesRef.current.edit;
    const resolved = bumpLedgerRef.current.resolve({
      laserDeskEnabled: showStateRef.current.laser.enabled,
      // Pitch Viewer can play authored takes. Its playback never consumes live input owners.
      onlySource: canEdit ? undefined : REPLAY_BUMP_SOURCE,
    }, now).effective;
    if (!sameBumpState(liveBumpRef.current, resolved)) {
      liveBumpRef.current = resolved;
      engineRef.current?.setBumpState(resolved);
      setLiveBump(resolved);
    }
    const nextExpiry = canEdit ? bumpLedgerRef.current.nextExpiryMs(now) : null;
    if (nextExpiry !== null) {
      bumpExpiryTimerRef.current = window.setTimeout(() => {
        bumpExpiryTimerRef.current = null;
        syncLiveBump();
      }, Math.max(10, Math.ceil(nextExpiry - performance.now()) + 1));
    }
  }, []);
  const live = useMemo(() => ({
    fps: createLiveStore(60),
    audio: createLiveStore<AudioMetrics>(EMPTY_AUDIO),
    audioMod: createLiveStore<AudioModulationTelemetry>(EMPTY_AUDIO_MOD_TELEMETRY),
    dmx: createLiveStore<DmxSnapshot>(EMPTY_DMX),
    measure: createLiveStore<MeasureSnapshot | null>(null),
    lux: createLiveStore<LuxOverlaySummary | null>(null),
  }), []);
  const takeDeskRef = useRef<() => void>(() => {});
  const setSourceBump = useCallback((sourceId: string, sourceClass: BumpSourceClass, key: keyof BumpState, active: boolean) => {
    if (active && sourceClass !== 'remote' && isSignalTower(rigRef.current)) {
      const demo = live.audio.get().demo;
      if (autoDirRef.current && isDemoOpeningBlack(demo)) {
        takeDeskRef.current();
      }
    }
    bumpLedgerRef.current.setHold(sourceId, sourceClass, key, active, performance.now());
    syncLiveBump();
  }, [live, syncLiveBump]);
  const clearSourceBumps = useCallback((prefix: string) => {
    if (bumpLedgerRef.current.clearSourcePrefix(prefix)) syncLiveBump();
  }, [syncLiveBump]);
  const clearReplayBumps = useCallback(() => {
    if (bumpLedgerRef.current.clearSource(REPLAY_BUMP_SOURCE)) syncLiveBump();
  }, [syncLiveBump]);
  const clearAllBumps = useCallback(() => {
    if (bumpLedgerRef.current.clearAll()) syncLiveBump();
  }, [syncLiveBump]);
  useEffect(() => {
    syncLiveBump();
  }, [showState.laser.enabled, capabilities.edit, syncLiveBump]);
  useEffect(() => () => {
    if (bumpExpiryTimerRef.current !== null) window.clearTimeout(bumpExpiryTimerRef.current);
  }, []);
  const [cues, setCues] = useState<ShowCue[]>(() => presetCues(rig));
  const [cameraShots, setCameraShots] = useState<ShowCameraShot[]>([]);
  const cameraShotsRef = useRef<ShowCameraShot[]>(cameraShots);
  // Show v24 preview-only spectacle layer, authored in the lazy Spectacle console tab.
  // Ref only: every path that replaces it (panel edits via applyDocumentEdit, undo/redo, open/restore) re-renders App.
  const fxRef = useRef<SpectacleShowFields>({});
  const [, setFxVersion] = useState(0);
  const easySkyClockRef = useRef<EasySkyClock | null>(null);
  const easySkyModRef = useRef<typeof import('./data/easySky') | null>(null);
  const easySkyReadyRef = useRef<Promise<void> | null>(null);
  const [cableBook, setCableBook] = useState<CableBookDocument | undefined>(undefined);
  const cableBookRef = useRef<CableBookDocument | undefined>(cableBook);
  cableBookRef.current = cableBook;
  const cableBookWallIds = useMemo(() => {
    const ids = new Set<string>();
    if (!cableBook) return ids;
    for (const run of cableBook.runs) {
      if (run.from?.target.startsWith('wall:')) ids.add(run.from.target.slice(5));
      if (run.to?.target.startsWith('wall:')) ids.add(run.to.target.slice(5));
    }
    for (const entry of cableBook.unitPorts ?? []) {
      if (entry.target.startsWith('wall:')) ids.add(entry.target.slice(5));
    }
    return ids;
  }, [cableBook]);
  const spectacleGizmoRef = useRef<((commit: SpectacleGizmoCommit) => boolean) | null>(null);
  cameraShotsRef.current = cameraShots;
  const [directorStatus, setDirectorStatus] = useState<DirectorViewStatus>({
    enabled: false,
    pausedByOrbit: false,
    activeShotId: null,
  });
  const cameraDirectorRef = useRef<CameraDirector | null>(null);
  if (!cameraDirectorRef.current) {
    cameraDirectorRef.current = new CameraDirector((status) => {
      setDirectorStatus(status);
    });
  }
  // Cached once per StageEngine lifetime + reusable scratch objects for 0-alloc per-frame ticks (M2).
  const directorBindingsRef = useRef<DirectorCameraBindings | null>(null);
  const directorShowRef = useRef<{
    cameraShots: readonly ShowCameraShot[];
    timeline: ShowTimeline | undefined;
    cues: readonly ShowCue[];
  }>({ cameraShots: [], timeline: undefined, cues: [] });
  const directorTickOptsRef = useRef<{ useTimeline: boolean; timelineMs: number; nowMs: number }>({
    useTimeline: false,
    timelineMs: 0,
    nowMs: 0,
  });
  const handleToggleDirectorViewRef = useRef<(enabled: boolean) => void>(() => {});
  const [activeCueId, setActiveCueId] = useState<string | null>(null);
  const [cueModified, setCueModified] = useState(false);

  const [audioDiscrete, setAudioDiscrete] = useState(INITIAL_DISCRETE_AUDIO);
  const [volume, setVolume] = useState(0.72);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const webXrUnmutedVolumeRef = useRef(0.72);
  const [activeCamera, setActiveCamera] = useState<CameraPreset>('foh');
  const activeCameraRef = useRef(activeCamera);
  const demoCameraManual = useRef(false);
  const takeManualCamera = () => {
    demoCameraManual.current = true;
    cameraDirectorRef.current?.onManualOrbit();
  };
  const ownShowMap = () =>
    isEasyStageRig(rigRef.current)
    && concertActIndexRef.current === null
    && cameraShotsRef.current.length === 0
    && !demoCameraManual.current
    && !cameraDirectorRef.current?.isEnabled()
    && autoDirRef.current
    && directorArmed.current
    && timelineRef.current.mode === 'idle'
    && allows(clockModeRef.current, 'autoLD', 'auto_ld')
      ? audioEngineRef.current?.getSongMap() ?? null
      : null;
  const updateDemoCamera = (position: ReturnType<typeof getDemoPosition>, engine: StageEngine | null, restart = false) => {
    if (demoCameraManual.current || cameraDirectorRef.current?.isEnabled()) return;
    const still = prefersReducedMotionRef.current || window.innerHeight > window.innerWidth;
    let camera: CameraPreset;
    if (ownShowCameraRef.current && !easyBuildOpenRef.current && ownShowMap()) {
      camera = ownShowCameraRef.current(position, rigRef.current, still);
      if (!restart && camera === ownShowShotRef.current) return;
      ownShowShotRef.current = camera;
    } else {
      const tower = isSignalTower(rigRef.current);
      if (!tower && !position.lightingProfileId?.startsWith('detroit-act-')) return;
      camera = tower ? signalTowerCamera(position) : still ? 'foh' : detroitActCamera(position);
      if (!restart && camera === activeCameraRef.current) return;
    }
    activeCameraRef.current = camera;
    setActiveCamera(camera);
    engine?.setCameraPreset(camera);
  };
  activeCameraRef.current = activeCamera;
  const [rigDrawer, setRigDrawer] = useState<'closed' | 'rig' | 'patch'>('closed');
  const rigDrawerOpen = rigDrawer !== 'closed';
  const patchEditorOpen = rigDrawer === 'patch';
  const [rigSheetStatus, setRigSheetStatus] = useState<HTMLDivElement | null>(null);
  const [dmxDrawerOpen, setDmxDrawerOpen] = useState(false);
  const [dmxPane, setDmxPane] = useState<'dmx' | 'artnet' | 'psn'>('dmx');
  const [showControlOpen, setShowControlOpen] = useState(false);
  const [costModalOpen, setCostModalOpen] = useState(false);
  const [costInitialTab, setCostInitialTab] = useState<GearTab | undefined>(undefined);
  const [costModalRetry, setCostModalRetry] = useState(0);
  const [showFilesFocusAction, setShowFilesFocusAction] = useState<'open' | undefined>(undefined);
  const [helpOpen, setHelpOpen] = useState(false);
  const [startPanelOpen, setStartPanelOpen] = useState<boolean>(shouldOpenStartPanelOnBoot);
  const [guidedShow, setGuidedShow] = useState<boolean>(() => {
    let s: string | null = null;
    try { s = localStorage.getItem(GUIDED_SHOW_KEY); } catch {}
    return shouldShowGuidedShow(location.search, { webdriver: Boolean(navigator.webdriver), viewer: viewerMode, stored: s });
  });
  useEffect(() => {
    if (!guidedShow || !audioDiscrete.playing) return;
    void import('./data/guideProgress').then((m) => m.setGuideFlag('played')).catch(() => {});
  }, [guidedShow, audioDiscrete.playing]);
  const [startPanelDontShow, setStartPanelDontShow] = useState<boolean>(readStartPanelDontShow);
  const [desktopRecentFiles, setDesktopRecentFiles] = useState<DesktopRecentFileBridge[]>([]);
  const [ldiSplashOpen, setLdiSplashOpen] = useState<boolean>(shouldOpenLdiSplashOnBoot);
  const [uiDensity, setUiDensity] = useState<UiDensity>(() => resolveInitialUiDensity(
    typeof window !== 'undefined' ? window.location.search : '',
    {
      webdriver: typeof navigator !== 'undefined' && Boolean(navigator.webdriver),
      stored: readStoredUiDensity(),
    },
  ));
  const uiDensityRef = useRef(uiDensity);
  const proAllowedRef = useRef(true);
  const handleChangeUiDensity = useCallback((next: UiDensity) => {
    if (next === 'full' && !proAllowedRef.current) return;
    setEasyBuildOpen(false);
    setUiDensity(next);
    writeStoredUiDensity(next);
  }, []);
  const helpOpenRef = useRef(false);
  helpOpenRef.current = helpOpen;
  const helpTriggerRef = useRef<HTMLButtonElement | null>(null);
  const helpLaunchEpochRef = useRef(0);
  const [audioOpenRequest, setAudioOpenRequest] = useState(0);
  const [apcFocusRequest, setApcFocusRequest] = useState(0);
  const [dmxFocusRequest, setDmxFocusRequest] = useState(0);
  const [showControlFocusRequest, setShowControlFocusRequest] = useState(0);
  const [preflightFocusRequest, setPreflightFocusRequest] = useState(0);
  const [measureOptions, setMeasureOptions] = useState<MeasureOverlayOptions>(DEFAULT_MEASURE_OVERLAY_OPTIONS);
  const measureOptionsRef = useRef(measureOptions);
  measureOptionsRef.current = measureOptions;
  const handleSightlineData = useCallback((data: SightlineLineBuffers | null) => {
    engineRef.current?.setSightlineData(data);
  }, []);
  const [preflightOpen, setPreflightOpen] = useState(false);
  const preflightOpenRef = useRef(preflightOpen);
  preflightOpenRef.current = preflightOpen;
  const [preflightAcks, setPreflightAcks] = useState<PreflightAcknowledgementState>(EMPTY_PREFLIGHT_ACKS);
  const [liveSafetyViolation, setLiveSafetyViolation] = useState<string | null>(null);
  const CostEstimatorModal = useMemo(() => createLazyCostEstimatorModal(), [costModalRetry]);
  // Notify desktop main process if booted directly in `?view` mode.
  useEffect(() => {
    if (viewerMode) {
      void syncDesktopViewerMode(true).then((ok) => {
        if (!ok) showToast('Warning: could not lock desktop menus for pitch viewer mode.');
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [shopStock, setShopStock] = useState<ShopStockState>(loadShopStockState);
  const updateShopStock = useCallback((next: ShopStockState) => {
    if (!capabilitiesRef.current.edit) return;
    setShopStock(next);
    saveShopStockState(next);
  }, []);
  const [ildaClip, setIldaClip] = useState<IldaClip | null>(null);
  const [ildaMode, setIldaMode] = useState<IldaRenderMode>('both');
  const [ildaFps, setIldaFps] = useState(30);
  const [beatGridStatus, setBeatGridStatus] = useState<BeatGridStatus>({ state: 'idle' });
  const [songSections, setSongSections] = useState<SongSectionsStatus>(SONG_NONE);
  const [availableDemoTrack, setAvailableDemoTrack] = useState<AvailableDemoTrack | null>(null);
  // An already discovered bundled map also supports explicitly referenced music in saved takes.
  const availableDemoTrackRef = useRef<AvailableDemoTrack | null>(null);
  type DemoTrackProbe = { abort: AbortController; result: Promise<AvailableDemoTrack | null>; available?: AvailableDemoTrack | null };
  const demoTrackProbeRef = useRef<DemoTrackProbe | null>(null);
  const discardDemoTrackProbe = useCallback(() => {
    demoTrackProbeRef.current?.abort.abort();
    demoTrackProbeRef.current = null;
  }, []);
  const getDemoTrack = useCallback(() => {
    if (demoTrackProbeRef.current) return demoTrackProbeRef.current.result;
    const abort = new AbortController();
    const result = probeDemoTrack(import.meta.env.BASE_URL, document.baseURI, abort.signal).then(found => {
      if (demoTrackProbeRef.current?.abort === abort && capabilitiesRef.current.edit) {
        demoTrackProbeRef.current.available = found;
        availableDemoTrackRef.current = found;
        setAvailableDemoTrack(found);
      }
      return found;
    });
    demoTrackProbeRef.current = { abort, result };
    return result;
  }, []);
  // Idle discovery shares the editor probe with Play, but never starts an audio fetch.
  useEffect(() => {
    if (viewerMode) return;
    let idleId: number | undefined;
    let timerId: number | undefined;
    const runProbe = () => { if (capabilitiesRef.current.edit) void getDemoTrack(); };
    const scheduleProbe = () => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(runProbe, { timeout: 3000 });
      } else {
        timerId = window.setTimeout(runProbe, 1500);
      }
    };
    if (document.readyState === 'complete') scheduleProbe();
    else window.addEventListener('load', scheduleProbe, { once: true });
    return () => {
      discardDemoTrackProbe();
      window.removeEventListener('load', scheduleProbe);
      if (idleId !== undefined && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [viewerMode, discardDemoTrackProbe, getDemoTrack]);
  const [demoTrackLoading, setDemoTrackLoading] = useState(false);
  const [demoTrackProgress, setDemoTrackProgress] = useState<number | null>(null);
  type DemoPlayIntent = {
    abort: AbortController;
    prepared?: ReturnType<AudioEngine['preparePlaybackGesture']>;
    isConcert?: boolean;
  };
  const demoPlayRef = useRef<DemoPlayIntent | null>(null);
  const replayDemoAbortRef = useRef<AbortController | null>(null);
  const demoTrackFilesRef = useRef(new WeakMap<File, DemoTrackMap>());
  const [concertActIndex, setConcertActIndex] = useState<number | null>(null);
  const concertActIndexRef = useRef<number | null>(null);
  concertActIndexRef.current = concertActIndex;
  const commitAuthoredConcertOpticsRef = useRef<(next: ConcertOptics | undefined, releaseDetroitOverride: boolean, keepDirector?: boolean) => void>(() => {});
  const handleCommitAuthoredConcertOptics = useCallback((next: ConcertOptics | undefined, releaseDetroitOverride: boolean) => {
    commitAuthoredConcertOpticsRef.current(next, releaseDetroitOverride);
  }, []);
  const handleChangeSessionGlare = useCallback((enabled: boolean) => {
    engineRef.current?.setGlareEnabled(enabled);
  }, []);
  const {
    state: concertOpticsState,
    onChange: handleChangeConcertOptics,
    setDetroitRuntimeOverlay,
  } = useConcertOptics({
    authoredOptics: showState.concertOptics,
    onCommitAuthoredOptics: handleCommitAuthoredConcertOptics,
    onChangeSessionGlare: handleChangeSessionGlare,
  });
  const [concertAutoAdvance, setConcertAutoAdvance] = useState(true);
  const concertAutoAdvanceRef = useRef(true);
  concertAutoAdvanceRef.current = concertAutoAdvance;
  const concertAutoAdvancedRef = useRef<number | null>(null);
  const concertEditedRef = useRef(false);
  const concertAutoAdvanceRetryAtRef = useRef<number>(0);
  const concertPrefetchAbortRef = useRef<AbortController | null>(null);
  const concertPrefetchActIdRef = useRef<string | null>(null);
  const concertPrefetchFailedAtRef = useRef(new Map<string, number>());
  const concertFileCacheRef = useRef(new Map<string, { map: DemoTrackMap; file: File }>());
  const startConcertActRef = useRef<(actIndex: number, isAutoAdvance?: boolean, skipConfirm?: boolean, fromUrlBoot?: boolean) => Promise<void>>(async () => {});
  const prefetchConcertActRef = useRef<(actIndex: number) => void>(() => {});
  const applyConcertStageRef = useRef<(bundle: ReturnType<typeof resolveConcertActStage>) => void>(() => {});
  const triggerConcertAutoAdvanceRef = useRef<(actIdx?: number | null) => void>(() => {});
  const clearConcertSession = useCallback((skipCrowdRebuild = false) => {
    concertPrefetchAbortRef.current?.abort();
    concertPrefetchAbortRef.current = null;
    concertPrefetchActIdRef.current = null;
    concertPrefetchFailedAtRef.current.clear();
    concertAutoAdvancedRef.current = null;
    concertAutoAdvanceRetryAtRef.current = 0;
    concertActIndexRef.current = null;
    concertEditedRef.current = false;
    setConcertActIndex(null);
    setDetroitRuntimeOverlay(null);
    void engineRef.current?.setDetroitActOpticalScenery(null, { skipCrowdRebuild });
  }, [setDetroitRuntimeOverlay]);
  const cancelDemoTrackLoad = useCallback((includeConcert = false) => {
    const intent = demoPlayRef.current;
    if (!intent) return;
    if (intent.isConcert && !includeConcert) return;
    demoPlayRef.current = null;
    intent.abort.abort();
    intent.prepared?.cleanup();
    setDemoTrackLoading(false);
    setDemoTrackProgress(null);
  }, []);
  const cancelReplayDemoLoad = useCallback(() => {
    replayDemoAbortRef.current?.abort();
    replayDemoAbortRef.current = null;
  }, []);
  const cancelDemoLoads = useCallback(() => {
    cancelDemoTrackLoad(true);
    cancelReplayDemoLoad();
  }, [cancelDemoTrackLoad, cancelReplayDemoLoad]);
  const [liveBpmStatus, setLiveBpmStatus] = useState<LiveBpmStatus>({ state: 'off' });
  const [followLiveBpm, setFollowLiveBpm] = useState(false);
  const followLiveBpmRef = useRef(false);
  followLiveBpmRef.current = followLiveBpm;
  const tapTrackerRef = useRef(new TapTempoTracker());
  const liveBpmStabilizerRef = useRef(new LiveBpmStabilizer());
  const beatGridAbortRef = useRef<AbortController | null>(null);
  const takeMetaExplicitRef = useRef(false);
  const bpmRef = useRef(showState.bpm);
  bpmRef.current = showState.bpm;
  const activeCueIdRef = useRef(activeCueId);
  activeCueIdRef.current = activeCueId;
  const clockModeRef = useRef<ClockMode>('master');
  const [designerRig, setDesignerRig] = useState<RigConfig | null>(null);
  const [modelLoadErrors, setModelLoadErrors] = useState<Readonly<Record<string, string>>>();
  useEffect(() => {
    if (!designerRig) return;
    const engine = engineRef.current;
    setModelLoadErrors(engine?.userModelLoadStatus().loadErrors);
    return engine?.onUserModelStatusChange(status => setModelLoadErrors(status.loadErrors));
  }, [designerRig]);
  const [designerSavedDraft, setDesignerSavedDraft] = useState<SavedDesignRecord['current'] | null>(null);
  const [designerLinkedTarget, setDesignerLinkedTarget] = useState<LinkedSelectionTarget | null>(null);
  const closeDesigner = () => { setDesignerSavedDraft(null); setDesignerRig(null); setDesignerLinkedTarget(null); setAvOutputPreview(null); setAvPixelMapPreview(null); };
  const designerOpenRef = useRef(false);
  const wasDesignerOpen = designerOpenRef.current;
  designerOpenRef.current = !!designerRig;
  const openRequestRef = useRef(0);
  const [filesOpen, setFilesOpen] = useState(false);
  const filesOpenRef = useRef(false);
  filesOpenRef.current = filesOpen;
  const restoreDesignSeqRef = useRef(0);
  useEffect(() => {
    if (!filesOpen) {
      restoreDesignSeqRef.current += 1;
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    let active = true;
    void warmShowSchemasInPairs(undefined, () => active).catch(() => {});
    return () => { active = false; };
  }, [filesOpen]);
  const [pendingMvr, setPendingMvrState] = useState<PendingMvr | null>(null);
  const pendingMvrRef = useRef<PendingMvr | null>(null);
  const desktopDocEpochRef = useRef(0);
  const designerMountEpochRef = useRef({ session: 0, openReq: 0, docEpoch: 0 });
  if (designerOpenRef.current && !wasDesignerOpen) {
    designerMountEpochRef.current = {
      session: sessionEpochRef.current,
      openReq: openRequestRef.current,
      docEpoch: desktopDocEpochRef.current,
    };
  }
  const detachDesktopDocument = useCallback(() => {
    desktopDocEpochRef.current += 1;
    void window.stageforgeDesktop?.documentAction?.({ type: 'markUntitled' })?.catch(() => {});
  }, []);
  const ackDesktopOpen = useCallback((
    openToken: string | undefined,
    ok: boolean,
    title?: string,
    restrictDirectSave?: boolean,
    resolvedSaveFormat?: 'sfshow' | 'bundle' | 'show' | 'loose-show',
  ) => {
    if (!openToken) return;
    if (ok) desktopDocEpochRef.current += 1;
    const installedEpoch = desktopDocEpochRef.current;
    void window.stageforgeDesktop?.documentAction?.({
      type: 'ackOpen',
      openToken,
      ok,
      ...(title ? { title: title.slice(0, 128) } : {}),
      ...(restrictDirectSave ? { restrictDirectSave: true } : {}),
      ...(resolvedSaveFormat ? { resolvedSaveFormat } : {}),
    })?.then((result) => {
      if (ok && (result as { accepted?: boolean })?.accepted === false &&
          desktopDocEpochRef.current === installedEpoch) detachDesktopDocument();
    }).catch(() => {});
  }, [detachDesktopDocument]);
  const setPendingMvr = (next: PendingMvr | null) => {
    const prev = pendingMvrRef.current;
    if (prev && prev !== next && prev.desktopOpenToken) {
      ackDesktopOpen(prev.desktopOpenToken, false);
    }
    prev?.bundleAssets?.release();
    pendingMvrRef.current = next;
    setPendingMvrState(next);
  };
  const [pendingLooseShow, setPendingLooseShowState] = useState<{
    show: ReturnType<typeof parseShowFile>;
    entries: readonly BundleAssetManifestEntry[];
    request: number;
    consent: DocumentReplacementConsent;
    desktopOpenToken?: string;
  } | null>(null);
  const pendingLooseShowRef = useRef(pendingLooseShow);
  const setPendingLooseShow = (next: typeof pendingLooseShow) => {
    const prev = pendingLooseShowRef.current;
    if (prev && prev !== next && prev.desktopOpenToken) {
      ackDesktopOpen(prev.desktopOpenToken, false);
    }
    pendingLooseShowRef.current = next;
    setPendingLooseShowState(next);
  };
  const [lastMvrReport, setLastMvrReport] = useState<MvrReportRecord | null>(null);
  const lastMvrReportRef = useRef(lastMvrReport);
  const [viewingMvrReport, setViewingMvrReport] = useState(false);
  const [cueEditor, setCueEditor] = useState(false);
  const [follow, setFollow] = useState<number | 'held' | null>(null);
  const [screen, setScreenState] = useState<ScreenRef>(NO_SCREEN);
  const screenRef = useRef(screen);
  const setScreen = (next: ScreenRef) => {
    screenRef.current = next;
    setScreenState(next);
  };
  const [screenPlaying, setScreenPlaying] = useState(false);
  // A live picture on the LED wall: a shared window or a camera. Only this session holds it; a show never does.
  const [liveWall, setLiveWall] = useState<LiveWallSource | null>(null);
  const liveWallStream = useRef<MediaStream | null>(null);
  const [liveWallOpening, setLiveWallOpening] = useState(false);
  const openingWallCamera = useRef<LiveCamera | null>(null);
  const liveWallRequest = useRef<AbortController | null>(null);
  const activeWallCamera = useRef<LiveCamera | null>(null);
  const cameraListRequest = useRef(0);
  const stopLiveWallRef = useRef<() => boolean>(() => false);
  const avLiveManagerRef = useRef<import('./engine/avLiveCapture').AvLiveCaptureManager | null>(null);
  const stopAllAvLiveRef = useRef<() => void>(() => { avLiveManagerRef.current?.stopAll(); });
  const registerAvLiveManager = useCallback((mgr: import('./engine/avLiveCapture').AvLiveCaptureManager | null) => {
    avLiveManagerRef.current = mgr;
  }, []);
  // The cameras this browser can open, by name, and the one picked for the wall. A browser only names its
  // cameras once one has been allowed, so the picker appears after the first use.
  const [liveCameras, setLiveCameras] = useState<LiveCamera[]>([]);
  const liveCamerasRef = useRef(liveCameras);
  const [liveCameraId, setLiveCameraId] = useState<string | null>(null);
  const liveCameraIdRef = useRef(liveCameraId);
  const [captureVideoPosition, setCaptureVideoPosition] = useState(false);
  const [linkedVersion, setLinkedVersion] = useState(0);
  const assets = useRef(new Map<string, { file: File; url?: string }>());
  const transportPlayheadRef = useRef<() => number | null>(() => null);
  const wallClock = useWallClock(engineRef, nativeStage, assets, () => transportPlayheadRef.current());
  const [playbackTarget, setPlaybackTargetState] = useState<PlaybackTarget>('take');
  const playbackTargetRef = useRef<PlaybackTarget>('take');
  const setPlaybackTarget = useCallback((next: PlaybackTarget) => {
    playbackTargetRef.current = next;
    setPlaybackTargetState(next);
  }, []);
  const mediaUrls = useRef(new Set<string>());
  const retiredMediaUrls = useRef(new Map<string, number>());
  const expectedMusic = useRef<MusicRef>(NO_MUSIC);
  const replaying = useRef(false);
  const directorArmed = useRef(true);
  const replayLook = useRef(showState);
  const replayScreen = useRef<ScreenRef>(NO_SCREEN);
  const replayScreenClock = useRef(0);
  const replayMusicClock = useRef(0);
  const pendingDesign = useRef<PendingLocalDesign | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_LAYOUT).matches);
  useEffect(() => {
    const query = window.matchMedia(PHONE_LAYOUT);
    const updatePhone = () => setPhone(query.matches);
    query.addEventListener('change', updatePhone);
    updatePhone();
    return () => query.removeEventListener('change', updatePhone);
  }, []);
  const [cinemaMode, setCinemaMode] = useState(phone);
  const [viewMode, setViewMode] = useState<LinkedViewMode>('perspective');
  const [sections, setSections] = useState<Partial<Record<LinkedViewMode, SectionClipState>>>({});
  const [linkedEnabled, setLinkedEnabled] = useState(false);
  const [luxEnabled, setLuxEnabled] = useState(false);
  const [luxCell, setLuxCell] = useState<ReturnType<StageEngine['pickLuxCell']>>(null);
  const [avOutputPreview, setAvOutputPreview] = useState<{
    stage?: NativeStage;
    projectorId?: string;
    mappingId?: string;
  } | null>(null);
  const [avPixelMapPreview, setAvPixelMapPreview] = useState<{
    stage?: NativeStage;
    pixelMapId?: string;
  } | null>(null);
  const [avLiveActiveCount, setAvLiveActiveCount] = useState(0);
  const [cameraFrustumsVisible, setCameraFrustumsVisible] = useState(false);
  const [cameraPipShotId, setCameraPipShotId] = useState<string | null>(null);
  const [narrowPane, setNarrowPane] = useState<LinkedPane>('stage');
  const { width: linkedViewportWidth, height: linkedViewportHeight } = useViewportResolution();
  const [linkedTarget, setLinkedTarget] = useState<LinkedSelectionTarget | null>(null);
  const [selectionFilter, setSelectionFilter] = useState<SelectionFilterCategory>('all');
  const [moveFixture3D, setMoveFixture3D] = useState(false);
  const [gizmoMode, setGizmoMode] = useState<GizmoMode | null>(null);
  const gizmoModeRef = useRef(gizmoMode);
  gizmoModeRef.current = gizmoMode;
  const gizmoDocRevRef = useRef({ rig, stage: studioStage, rev: 0 });
  if (gizmoDocRevRef.current.rig !== rig || gizmoDocRevRef.current.stage !== studioStage) {
    gizmoDocRevRef.current = { rig, stage: studioStage, rev: gizmoDocRevRef.current.rev + 1 };
  }
  const gizmoDocRevision = gizmoDocRevRef.current.rev;
  const viewportPress = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const fixtureDrag3DRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    unit: NonNullable<LinkedSelectionObject['fixture']>;
    lastPose: FixtureWorldPose | null;
  } | null>(null);
  const section = sections[viewMode] ?? DEFAULT_SECTION_CLIP_STATE;
  const linkedDesk = !viewerMode && !cinemaMode && !webXrOutputBlocked;
  const linkedWorkspaceActive = linkedDesk && linkedEnabled;
  const workspaceLayout = linkedWorkspaceLayout(linkedViewportWidth, linkedWorkspaceActive, narrowPane);
  const luxActive = luxEnabled && linkedDesk && workspaceLayout !== 'plan' && !webglContextLost;
  const luxPhone = phone || linkedViewportWidth <= 700 || linkedViewportHeight <= 500;
  const splitOpen = workspaceLayout === 'split';
  const splitOpenRef = useRef(splitOpen);
  splitOpenRef.current = splitOpen;
  const linkedObjects = useMemo(
    () => linkedDesk && (linkedEnabled || section.enabled) ? linkedSelectionObjects(rig, studioStage, layerView) : [],
    [linkedDesk, linkedEnabled, section.enabled, rig, studioStage, layerView],
  );
  const linkedKey = linkedTarget ? linkedSelectionKey(linkedTarget) : null;
  const linkedSelection = linkedKey ? linkedObjects.find(object => linkedSelectionKey(object.target) === linkedKey) ?? null : null;
  const [vtMod, setVtMod] = useState<typeof import('./data/viewportTransform') | null>(null);
  const vtModRef = useRef<typeof import('./data/viewportTransform') | null>(null);
  useEffect(() => {
    if (!linkedSelection || vtMod) return;
    let live = true;
    void import('./data/viewportTransform').then((m) => {
      vtModRef.current = m;
      if (live) setVtMod(m);
    }).catch(() => {});
    return () => { live = false; };
  }, [linkedSelection, vtMod]);
  const selectedGizmoCaps = useMemo<GizmoCapabilities>(
    () => (linkedSelection && vtMod
      ? vtMod.gizmoCapabilities(linkedSelection, rig, studioStage, viewMode, layerView)
      : { supported: false, translate: false, rotate: false, axes: { x: false, y: false, z: false } }),
    [linkedSelection, vtMod, rig, studioStage, viewMode, layerView],
  );
  const selectedGizmoStartPose = useMemo(
    () => (linkedSelection && vtMod ? vtMod.resolveGizmoTarget(linkedSelection, rig, studioStage, layerView) : null),
    [linkedSelection, vtMod, rig, studioStage, layerView],
  );
  const sectionRange = useMemo(() => {
    const axis = section.axis;
    const extent = Math.max(10, axis === 'x' ? rig.stageWidth : axis === 'z' ? rig.stageDepth : 0);
    let min = Math.min(-extent, section.positionM), max = Math.max(extent, section.positionM);
    for (const object of linkedObjects) {
      min = Math.min(min, object.position[axis]);
      max = Math.max(max, object.position[axis]);
      if (axis !== 'y') for (const point of object.outline) {
        min = Math.min(min, point[axis]);
        max = Math.max(max, point[axis]);
      }
    }
    return { min: Math.floor(min), max: Math.ceil(max) };
  }, [linkedObjects, rig.stageWidth, rig.stageDepth, section.axis, section.positionM]);
  useEffect(() => {
    if (linkedWorkspaceActive && linkedTarget && !linkedSelection) setLinkedTarget(null);
  }, [linkedWorkspaceActive, linkedTarget, linkedSelection]);
  useEffect(() => {
    if (!linkedWorkspaceActive || !linkedSelection?.fixture || linkedSelection.locked) {
      setMoveFixture3D(false);
      if (fixtureDrag3DRef.current) {
        fixtureDrag3DRef.current = null;
        engineRef.current?.endFixtureDrag3D(true);
      }
    }
  }, [linkedWorkspaceActive, linkedKey, linkedSelection?.locked, linkedSelection?.fixture]);
  useEffect(() => {
    if (!moveFixture3D) return;
    const cancel = () => {
      if (fixtureDrag3DRef.current) {
        fixtureDrag3DRef.current = null;
        engineRef.current?.endFixtureDrag3D(true);
      }
      setMoveFixture3D(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', cancel);
    };
  }, [moveFixture3D]);
  useEffect(() => {
    if (!capabilitiesRef.current.edit) return;
    let cancelled = false;
    const epoch = sessionEpochRef.current;
    const missing = [...addCrowdAssetDigests(new Set(studioStage?.layout?.models?.map(m => m.assetSha256)), studioCrowd)]
      .filter(digest => !activeBundleAssets.current?.availableDigests.includes(digest));
    if (!missing.length) return;
    void (async () => {
      try {
        const inputs: BundleAssetInput[] = [];
        for (const digest of missing) {
          const cached = await getCachedAsset(digest);
          if (cancelled || epoch !== sessionEpochRef.current) return;
          if (cached) inputs.push(await createModelGlbBundleAsset(cached.name, cached.bytes, digest));
        }
        if (cancelled || epoch !== sessionEpochRef.current || !inputs.length) return;
        mergeBundleAssets(inputs);
      } catch {
        // Leave IndexedDB fallback active if storage or retained bundle budget fails.
      }
    })();
    return () => { cancelled = true; };
  }, [studioStage, studioCrowd, bundleAssetStore]);
  useEffect(() => {
    if (!dmxDrawerOpen || cinemaMode) setDmxPane('dmx');
  }, [dmxDrawerOpen, cinemaMode]);
  type ToastEntry = { id: number; message: string; action?: { label: string; onClick: () => void }; durationMs?: number };
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const toastSeqRef = useRef(0);
  const toastTimersRef = useRef<Map<number, number>>(new Map());
  const [recoverableTake, setRecoverableTake] = useState<TakeRecoveryEnvelope | null>(null);
  const recoverableTakeRef = useRef<TakeRecoveryEnvelope | null>(null);
  recoverableTakeRef.current = recoverableTake;
  const [recoverableSession, setRecoverableSession] = useState<SessionRecoveryEnvelope | null>(null);
  const recoverableSessionRef = useRef<SessionRecoveryEnvelope | null>(null);
  recoverableSessionRef.current = recoverableSession;
  const pendingSessionOfferRef = useRef<SessionRecoveryEnvelope | null>(null);
  const sessionBootLoadInFlightRef = useRef(false);
  // True once the user moved to another document while an unclaimed recovery stayed on offer: that offer no longer
  // pauses checkpoints, and the new document checkpoints beside it (QA D2).
  const retainedSessionOfferRef = useRef(false);
  const hasPendingSessionOffer = () => Boolean(
    (recoverableSessionRef.current && !retainedSessionOfferRef.current)
    || pendingSessionOfferRef.current
    || sessionBootLoadInFlightRef.current,
  );
  const [fileDirty, setFileDirty] = useState(false);
  const fileDirtyRef = useRef(false);
  fileDirtyRef.current = fileDirty;
  const [sessionStatus, setSessionStatus] = useState<'idle' | 'saving' | 'saved' | 'conflict' | 'failed'>('idle');
  const [sessionStatusMsg, setSessionStatusMsg] = useState<string | null>(null);
  const sessionTabIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const sessionDocIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `doc-${Date.now()}`,
  );
  // Stable per-show Saved Camera Shots key: invariant across cue/rig edits, browser restarts, and
  // save/reopen cycles (and carries shots forward lazily if the rig is renamed in-place).
  // Derived from the active rig so Undo/Redo and every document replacement restore the key with the rig (QA S2).
  const shotDocumentId = useMemo(() => deriveShowShotDocumentId(rig), [rig]);
  const ownedSessionDocIdsRef = useRef<Set<string>>(new Set([sessionDocIdRef.current]));
  const sessionRevisionRef = useRef(0);
  const takeRevisionRef = useRef(0);
  const adoptedSessionRef = useRef<SessionAdoptedIdentity | null>(null);
  const adoptedTakeRef = useRef<TakeAdoptedIdentity | null>(null);
  const sessionDirtyMutationRevRef = useRef(0);
  const webSaveSeqRef = useRef(0);
  const desktopDocumentRevisionRef = useRef(0);
  const desktopSaveRequestRef = useRef(0);
  const desktopBindingSavesRef = useRef(0);
  const desktopSavePreparationRef = useRef(Promise.resolve());
  // Viewer changes native file admission without changing the authored recovery snapshot.
  const publishDesktopDocument = useCallback((dirty: boolean, advanceRevision = false) => {
    if (advanceRevision) desktopDocumentRevisionRef.current += 1;
    window.stageforgeDesktop?.setDocumentDirty?.(dirty, desktopDocumentRevisionRef.current);
  }, []);
  useEffect(() => acquireRecoveryTabLease(sessionTabIdRef.current), []);
  const sessionTimerRef = useRef<number | undefined>(undefined);
  const clearSessionTimer = useCallback(() => {
    window.clearTimeout(sessionTimerRef.current);
    sessionTimerRef.current = undefined;
  }, []);
  const sessionSaveLoopPromiseRef = useRef<Promise<void> | null>(null);
  const savedCheckpointRef = useRef<{ id: string; revision: number } | undefined>(undefined);
  const scheduleSessionCheckpointRef = useRef<() => void>(() => {});
  const sessionRecoveryEpochRef = useRef(0);
  const physicalBumpTrackerRef = useRef(createPhysicalBumpTracker());
  const recoveryTimerRef = useRef<number | undefined>(undefined);
  const recoveryEpochRef = useRef(0);
  const draftSaveInFlightRef = useRef(false);
  const historyEditRevisionRef = useRef(0);
  const replacedPriorTakeRef = useRef(false);
  const clearToasts = useCallback(() => {
    for (const timer of toastTimersRef.current.values()) window.clearTimeout(timer);
    toastTimersRef.current.clear();
    setToasts([]);
  }, []);
  const clearActionToasts = useCallback(() => {
    setToasts(prev => {
      const next: ToastEntry[] = [];
      for (const item of prev) {
        if (item.action) {
          const timer = toastTimersRef.current.get(item.id);
          if (timer !== undefined) {
            window.clearTimeout(timer);
            toastTimersRef.current.delete(item.id);
          }
        } else {
          next.push(item);
        }
      }
      return next;
    });
  }, []);
  const markHistoryMutated = useCallback((dismissRecovery: boolean) => {
    historyEditRevisionRef.current += 1;
    clearActionToasts();
    if (dismissRecovery) setRecoverableTake(null);
  }, [clearActionToasts]);

  const dmxOpenRef = useRef(false);
  dmxOpenRef.current = dmxDrawerOpen;

  const autoDirRef = useRef(false);
  autoDirRef.current = showState.autoDirector;
  const cuesRef = useRef(cues);
  cuesRef.current = cues;
  const autoCueIndexRef = useRef(0);
  const lastAutoSwitchRef = useRef(0);
  const lastDemoTick = useRef(-1);
  const [hasPreviewedRig, setHasPreviewedRig] = useState(false);
  const replacementWakeScope = useRef<RigConfig | null>(null);
  const obsoleteWakeRig = useRef<RigConfig | null>(null);
  const previewRig = useCallback(() => {
    if (replacementWakeScope.current) {
      obsoleteWakeRig.current ??= replacementWakeScope.current;
    } else {
      obsoleteWakeRig.current = null;
      engineRef.current?.previewRig();
    }
    setHasPreviewedRig(true);
  }, []);
  const publishDmxMonitor = useCallback((engine: StageEngine) => {
    if (!dmxOpenRef.current) return;
    live.dmx.set({
      u1: new Uint8Array(engine.dmxUniverse1),
      u2: new Uint8Array(engine.dmxUniverse2),
      extended: engine.copyExtendedSimDmx(),
      physU1: new Uint8Array(engine.physicalDmxU1),
      physU2: new Uint8Array(engine.physicalDmxU2),
    });
  }, [live]);
  const isBlackout = () => showStateRef.current.blackout || (capabilitiesRef.current.edit && operatorBlackoutRef.current);
  const applyOperatorBlackout = useCallback((active?: boolean) => {
    if (capabilitiesRef.current.edit) {
      const next = active ?? !operatorBlackoutRef.current;
      operatorBlackoutRef.current = next;
      if (!next) setApcCleared(null);
      const engine = engineRef.current;
      if (engine) {
        engine.setOperatorBlackout(next);
        publishDmxMonitor(engine);
      }
      setOperatorBlackout(next);
    }
    return isBlackout();
  }, [publishDmxMonitor]);

  const showToast = useCallback((message: string, action?: { label: string; onClick: () => void }, durationMs?: number) => {
    const id = ++toastSeqRef.current;
    const ttl = durationMs ?? (action ? 6000 : 2200);
    setToasts(prev => {
      const deduped: ToastEntry[] = [];
      for (const item of prev) {
        if (item.message === message) {
          const existingTimer = toastTimersRef.current.get(item.id);
          if (existingTimer !== undefined) {
            window.clearTimeout(existingTimer);
            toastTimersRef.current.delete(item.id);
          }
        } else {
          deduped.push(item);
        }
      }
      const next = [...deduped, { id, message, ...(action ? { action } : {}), ...(durationMs !== undefined ? { durationMs } : {}) }];
      while (next.length > 3) {
        const evicted = next.shift()!;
        const evictedTimer = toastTimersRef.current.get(evicted.id);
        if (evictedTimer !== undefined) {
          window.clearTimeout(evictedTimer);
          toastTimersRef.current.delete(evicted.id);
        }
      }
      return next;
    });
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts(prev => prev.filter(item => item.id !== id));
    }, ttl);
    toastTimersRef.current.set(id, timer);
  }, []);

  const preflightRef = useRef<(() => ReturnType<typeof evaluatePreflight>) | null>(null);
  const preflightEvaluationCount = useRef(0);
  const aiBridgeRef = useRef<AiBridgeApi | null>(null);
  const aiSnapshotProbeRef = useRef<{
    capture: () => AiRevertSnapshot;
    restore: (snapshot: AiRevertSnapshot) => void;
  } | null>(null);
  const [aiBridgeSuspendOutbound, setAiBridgeSuspendOutbound] = useState(false);
  const liveDmx = useLiveDmxOutput(
    engineRef,
    showToast,
    capabilities.liveOutput,
    clearAllBumps,
    () => {
      if (
        captureInterlockRef.current ||
        engineRef.current?.isCapturePhysicalOutputInterlocked()
      ) {
        return {
          allowed: false,
          reason: 'Live DMX output is locked while capture or recording is active.',
        };
      }
      if (
        webXrPageInterlocked || webXrBlocksPhysicalOutput(webXrPhaseRef.current) ||
        engineRef.current?.isWebXrPhysicalOutputInterlocked()
      ) {
        return {
          allowed: false,
          reason: 'Cannot arm physical output while VR is pending or active.',
        };
      }
      if (engineRef.current?.isContextLost() || engineRef.current?.isDisposed()) {
        return {
          allowed: false,
          reason: 'Cannot arm or start live DMX output while the 3D graphics context is lost.',
        };
      }
      const bridge = aiBridgeRef.current;
      if (bridge && (bridge.enabled || bridge.pendingProposals.length > 0)) {
        return {
          allowed: false,
          reason: 'Disable the AI bridge before arming or starting live DMX output.',
        };
      }
      const rep = preflightRef.current?.();
      if (!rep) return { allowed: false, reason: 'Run pre-flight check before starting live DMX output.' };
      return { allowed: rep.canArm, reason: rep.blockingReasons[0], revision: rep.configRevision };
    },
    rigRef,
  );
  const liveDmxRef = useRef(liveDmx);
  liveDmxRef.current = liveDmx;
  const { clearDiscovery } = liveDmx;
  const advanceInputDocument = useCallback(() => {
    invalidateArtNetDocument();
    invalidatePsnDocument();
    clearDiscovery();
  }, [invalidateArtNetDocument, invalidatePsnDocument, clearDiscovery]);

  const beginWebXrRequest = useCallback((mod: WebXrModule) => {
    if (captureInterlockRef.current) {
      showToast('Stop capture or recording before entering VR.');
      return;
    }
    const dmx = liveDmxRef.current;
    if (dmx.armed || dmx.isLive) {
      showToast('VR is blocked while physical output is armed or live.');
      return;
    }
    if (webXrBlocksPhysicalOutput(webXrPhaseRef.current) || isWebXrPageInterlocked()) return;

    const requestOwner = engineRef.current;
    if (!requestOwner) {
      showToast('The 3D stage is still loading.');
      return;
    }

    // Keep this request first after synchronous interlock checks: the warning-confirm click owns activation.
    const sessionPromise = mod.requestAudienceSession();
    const pageLatchToken = acquireWebXrPageLatch(requestOwner);
    requestOwner.setWebXrPhysicalOutputInterlock(true);
    setWebXrPageInterlocked(true);
    const generation = ++webXrRequestGenerationRef.current;
    webXrWarningAcknowledgedRef.current = true;
    webXrPhaseRef.current = 'requesting';
    setWebXrPhase('requesting');
    setFullRateStrobeOptIn(false);
    engineRef.current?.setFullRateStrobePreview(false);

    const restoreIdle = () => {
      if (requestOwner.isDisposed()) return;
      if (generation !== webXrRequestGenerationRef.current && webXrPhaseRef.current !== 'exiting') return;
      const next: WebXrPhase =
        renderSettingsRef.current.webxrAudience && !viewerModeRef.current && !window.stageforgeDesktop
          ? 'ready'
          : 'disabled';
      webXrPhaseRef.current = next;
      setWebXrPhase(next);
    };
    const markExiting = () => {
      if (requestOwner.isDisposed()) return;
      webXrPhaseRef.current = 'exiting';
      setWebXrPhase('exiting');
    };
    const reportUnconfirmedEnd = () => {
      if (!requestOwner.isDisposed()) {
        showToast('VR could not confirm that the session ended. Physical output remains blocked; reload after leaving VR.');
      }
    };
    const endUnattachedSession = async (endSession: () => Promise<void>): Promise<boolean> => {
      markExiting();
      try {
        await endSession();
      } catch {
        if (webXrPageLatch?.token === pageLatchToken) {
          reportUnconfirmedEnd();
          subscribeWebXrPageLatch(restoreIdle);
          return false;
        }
      }
      return true;
    };

    let endSessionBeforeAttach: (() => Promise<void>) | undefined;
    let rendererOwnsSession = false;
    void sessionPromise.then(async (session) => {
      endSessionBeforeAttach = bindWebXrPageLatchSession(pageLatchToken, session);
      if (
        generation !== webXrRequestGenerationRef.current ||
        requestOwner.isDisposed() ||
        liveDmxRef.current.armed || liveDmxRef.current.isLive ||
        !renderSettingsRef.current.webxrAudience
      ) {
        if (await endUnattachedSession(endSessionBeforeAttach)) restoreIdle();
        return;
      }
      const quality = webXrQualityProfileRef.current ?? mod.loadXrQualityProfile();
      webXrQualityProfileRef.current = quality;
      const qualitySettings = mod.xrSessionQuality(quality);
      // EL7 / EL12: Synchronously disable Cinematic shadows/depthFx and precompile non-shadow shaders
      // BEFORE StageEngine attaches the XR session (0 B added to StageEngine / xr-show.html).
      await studioPostRef.current?.prepareForXrEntry?.();
      if (
        generation !== webXrRequestGenerationRef.current
        || requestOwner.isDisposed()
        || liveDmxRef.current.armed || liveDmxRef.current.isLive
        || !renderSettingsRef.current.webxrAudience
      ) {
        studioPostRef.current?.restoreAfterXrExit?.();
        if (await endUnattachedSession(endSessionBeforeAttach)) restoreIdle();
        return;
      }
      if (requestOwner.hasXrModelCandidates()) {
        const admission = requestOwner.applyXrModelBudgetAdmission('editor-vr');
        if (!admission.entryAllowed) {
          requestOwner.clearXrModelBudgetAdmission();
          studioPostRef.current?.restoreAfterXrExit?.();
          if (await endUnattachedSession(endSessionBeforeAttach)) restoreIdle();
          if (admission.notice) showToast(admission.notice);
          return;
        }
        if (admission.notice) showToast(admission.notice);
      }
      const entering = requestOwner.enterWebXrSession(session, {
        referenceSpaceType: mod.WEBXR_REFERENCE_SPACE,
        framebufferScale: qualitySettings.framebufferScale,
        foveation: qualitySettings.foveation,
        audience: {
          eyeMode: 'standing',
          qualityProfile: quality,
          actions: webXrAudienceActionsRef.current,
        },
        onEnded: (reason) => {
          studioPostRef.current?.restoreAfterXrExit?.();
          if (reason !== 'dispose') releaseWebXrPageLatch(pageLatchToken, session);
          requestOwner.setFullRateStrobePreview(false);
          restoreIdle();
          if (generation !== webXrRequestGenerationRef.current) return;
          setFullRateStrobeOptIn(false);
          if (reason === 'system-exit') showToast('VR session ended by the headset.');
        },
      });
      // StageEngine acquires the lease synchronously before setting up the XR renderer.
      rendererOwnsSession = requestOwner.isWebXrSessionActive();
      await entering;
      if (generation !== webXrRequestGenerationRef.current) {
        await requestOwner.exitWebXrSession();
        return;
      }
      webXrPhaseRef.current = 'active';
      setWebXrPhase('active');
    }).catch(async (error) => {
      if (!rendererOwnsSession && !requestOwner.isDisposed()) {
        studioPostRef.current?.restoreAfterXrExit?.();
        requestOwner.clearXrModelBudgetAdmission();
      }
      if (!endSessionBeforeAttach) {
        releaseWebXrPageLatch(pageLatchToken);
      } else if (!rendererOwnsSession) {
        if (!await endUnattachedSession(endSessionBeforeAttach)) return;
      } else if (webXrPageLatch?.token === pageLatchToken) {
        markExiting();
        reportUnconfirmedEnd();
        return;
      }
      restoreIdle();
      if (!requestOwner.isDisposed() && generation === webXrRequestGenerationRef.current) {
        showToast(mod.webXrErrorMessage(error));
      }
    });
  }, [showToast]);

  const handleWebXrEntry = useCallback(() => {
    if (liveDmxRef.current.armed || liveDmxRef.current.isLive) {
      showToast('VR is blocked while physical output is armed or live.');
      return;
    }
    const loaded = webXrModuleRef.current;
    if (loaded) {
      if (webXrWarningAcknowledgedRef.current) beginWebXrRequest(loaded);
      else {
        webXrPhaseRef.current = 'warning';
        setWebXrPhase('warning');
      }
      return;
    }
    void import('./xr/webXrAudience').then((mod) => {
      webXrModuleRef.current = mod;
      if (webXrPhaseRef.current !== 'ready') return;
      webXrPhaseRef.current = 'warning';
      setWebXrPhase('warning');
    }).catch(() => showToast('VR entry code could not be loaded.'));
  }, [beginWebXrRequest, showToast]);

  const cancelWebXrRequest = useCallback(() => {
    if (webXrPhaseRef.current !== 'requesting') return;
    webXrRequestGenerationRef.current++;
    // requestSession has no abort API: remain interlocked until the browser settles the promise.
    webXrPhaseRef.current = 'exiting';
    setWebXrPhase('exiting');
  }, []);

  const exitWebXr = useCallback(() => {
    if (webXrPhaseRef.current !== 'active') return;
    webXrPhaseRef.current = 'exiting';
    setWebXrPhase('exiting');
    void engineRef.current?.exitWebXrSession();
  }, []);
  requestWebXrExitRef.current = exitWebXr;

  // Synchronous fail-closed barrier (Codex qa-04 R1): detach StageEngine's DMX frame listener and initiate
  // emergency blackout/shutdown BEFORE any document/rig/stage/MVR/ILDA/cue/ack mutation touches StageEngine.
  // Saving a take keeps APC40 connected for operator blackout during replay when physical output is inactive.
  const stopLiveOutputBeforeStructuralChange = useCallback(
    (reason: string, takeOnly = false) => {
      if (!takeOnly || liveDmxRef.current.hasOutputActivity()) fenceApc();
      const dmx = liveDmxRef.current;
      if (dmx.isLive || dmx.busy) {
        setLiveSafetyViolation(reason);
        clearAllBumps();
        engineRef.current?.setDmxFrameListener(undefined);
        void dmx.emergencyStopOnFault(`Output stopped: ${reason}`);
      } else {
        dmx.disarm();
      }
    },
    [clearAllBumps, fenceApc],
  );

  // Memoize heavy static rigging/power reports on rig + stage layout only so console faders never recompute them.
  const preflightLoads = useMemo(() => evaluateRigLoads(rig, studioStage, { applyD8Derate: true }), [rig, studioStage]);
  const preflightPower = useMemo(() => computePowerReport(rig, studioStage), [rig, studioStage]);
  // Only safety-relevant aim/laser fields feed pre-flight (using full output so dimming never hides a beam hazard).
  const preflightShowSnapshot = useMemo<ShowState>(
    () => ({
      ...INITIAL_SHOW_STATE,
      focusMarkId: showState.focusMarkId,
      movementMode: showState.movementMode,
      manualPan: showState.manualPan,
      manualTilt: showState.manualTilt,
      beamZoom: showState.beamZoom,
      movingGroups: showState.movingGroups,
      laser: showState.laser,
      beamIntensity: 1,
      washIntensity: 1,
      masterDimmer: 1,
      blackout: false,
    }),
    [
      showState.focusMarkId,
      showState.movementMode,
      showState.manualPan,
      showState.manualTilt,
      showState.beamZoom,
      showState.movingGroups,
      showState.laser,
    ],
  );

  // Unarmed Cinema playback has no pre-flight badge. Defer the work until a
  // report is displayed or requested, while evaluating the current inputs on every safety read.
  const readPreflightReport = useMemo(() => {
    let report: ReturnType<typeof evaluatePreflight> | undefined;
    return () => {
      if (!report) {
        report = evaluatePreflight({
          rig,
          fixtureSpecs,
          stage: studioStage,
          cues,
          showState: preflightShowSnapshot,
          ildaClip,
          dmxSettings: liveDmx.settings,
          loads: preflightLoads,
          power: preflightPower,
          acks: preflightAcks,
        });
        preflightEvaluationCount.current++;
      }
      return report;
    };
  }, [rig, fixtureSpecs, studioStage, cues, preflightShowSnapshot, ildaClip, liveDmx.settings, preflightLoads, preflightPower, preflightAcks]);
  const preflightReport = !cinemaMode || preflightOpen || costModalOpen || liveDmx.armed || liveDmx.isLive || liveDmx.busy
    ? readPreflightReport()
    : null;
  preflightRef.current = readPreflightReport;

  // Session-sticky physical DMX 0 laser inhibit list (plus live fail-safe auto-inhibit for any laser
  // that becomes unassessed, breaching, audience-scanning, or unacknowledged while live DMX output is active).
  const effectiveInhibitedLasers = useMemo(() => {
    const keys = new Set(Object.keys(preflightAcks.inhibitedLasers).filter(key => preflightAcks.inhibitedLasers[key]));
    if (liveDmx.isLive && preflightReport) {
      for (const row of preflightReport.rows) {
        if (!row.isLaser || !row.projectorKey) continue;
        const currentlyAcked =
          preflightReport.checked &&
          !preflightReport.stale &&
          !row.requiresLaserInhibit &&
          !row.hardBlock &&
          preflightAcks.acknowledgedLasers[row.projectorKey] === row.rowFingerprint;
        if (row.requiresLaserInhibit || row.hardBlock || !currentlyAcked) {
          keys.add(row.projectorKey);
        }
      }
    }
    return Array.from(keys);
  }, [preflightReport, preflightAcks.acknowledgedLasers, preflightAcks.inhibitedLasers, liveDmx.isLive]);
  const effectiveInhibitedLasersRef = useRef<readonly string[]>(effectiveInhibitedLasers);
  effectiveInhibitedLasersRef.current = effectiveInhibitedLasers;

  // Enforce session-inhibited laser physical DMX zeroing in StageEngine (no cue/bump bypass).
  useEffect(() => {
    engineRef.current?.setInhibitedLasers(effectiveInhibitedLasers);
  }, [effectiveInhibitedLasers]);

  // Continuous live monitoring while physical DMX output is active (re-evaluates even when overlay is off).
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const overlayOn = isMeasureOverlayActive(measureOptions);
    engine.setLiveSafetyMonitor(liveDmx.isLive);
    if (!overlayOn && !liveDmx.isLive) {
      engine.setMeasureListener(undefined);
      return;
    }
    engine.setMeasureListener((snap) => {
      if (isMeasureOverlayActive(measureOptionsRef.current)) {
        live.measure.set(snap);
      }
      if (liveDmxRef.current.isLive) {
        const rep = preflightRef.current?.();
        if (rep && !rep.canArm) {
          const reason =
            rep.blockingReasons[0] ?? 'Pre-flight safety check is no longer eligible while live output is active.';
          setLiveSafetyViolation(reason);
          clearAllBumps();
          void liveDmxRef.current.emergencyStopOnFault(`Output stopped: ${reason}`);
        } else if (snap.audienceBreachCount > 0) {
          setLiveSafetyViolation(
            `${snap.audienceBreachCount} beam(s) entered the audience keep-out volume (< 3.0 m) while output is live.`,
          );
        }
      }
    });
    return () => {
      engine.setMeasureListener(undefined);
    };
  }, [clearAllBumps, live.measure, liveDmx.isLive, measureOptions]);

  // Fail-closed live TOCTOU enforcement (SF-M1 & qa-04 R2): if `!preflightReport.canArm` becomes true for ANY reason
  // while output is live (stale revision, hard block, revoked warning ack, un-inhibited laser, audienceScan),
  // immediately blackout, stop, and disarm.
  useEffect(() => {
    if (!liveDmx.isLive) {
      setLiveSafetyViolation(null);
      return;
    }
    if (!preflightReport?.canArm) {
      const reason =
        preflightReport?.blockingReasons[0] ??
        'Pre-flight safety check is no longer eligible while live output is active.';
      setLiveSafetyViolation(reason);
      clearAllBumps();
      void liveDmxRef.current.emergencyStopOnFault(`Output stopped: ${reason}`);
    }
  }, [clearAllBumps, liveDmx.isLive, preflightReport]);

  const laserZonesForHud = useMemo(() => {
    if (!measureOptions.showLaserNohd) return [];
    return evaluateLaserZones(rig, { ...showState.laser, enabled: true, intensity: 1 }, {
      stage: studioStage,
      ildaClip,
    }).zones;
  }, [measureOptions.showLaserNohd, rig, showState.laser, studioStage, ildaClip]);

  const toggleMeasureOverlay = useCallback(() => {
    setMeasureOptions((prev) => {
      const nextEnabled = !prev.enabled;
      if (!nextEnabled) {
        return { ...DEFAULT_MEASURE_OVERLAY_OPTIONS };
      }
      return { ...prev, enabled: true };
    });
  }, []);

  const handleRunPreflightCheck = useCallback(() => {
    const report = preflightRef.current?.();
    const rev = report?.configRevision ?? null;
    setPreflightAcks((prev) => {
      // Preserve still-valid per-row fingerprints while locking checkedRevision to current config.
      return {
        ...prev,
        checked: true,
        checkedRevision: rev,
      };
    });
    if (report && report.overallStatus !== 'blocked') {
      setLiveSafetyViolation(null);
    }
  }, []);

  const handleToggleRowAck = useCallback((row: PreflightRow, checked: boolean) => {
    if (!checked) {
      stopLiveOutputBeforeStructuralChange('Pre-flight warning acknowledgement was revoked while live output was active.');
    }
    setPreflightAcks((prev) => {
      const nextRows = { ...prev.acknowledgedRows };
      if (checked) nextRows[row.id] = row.rowFingerprint;
      else delete nextRows[row.id];
      return { ...prev, acknowledgedRows: nextRows };
    });
  }, [stopLiveOutputBeforeStructuralChange]);

  const handleToggleLaserAck = useCallback((projectorKey: string, checked: boolean) => {
    const row = preflightRef.current?.().rows.find((r) => r.isLaser && r.projectorKey === projectorKey);
    if (!row) return;
    if (!checked) {
      stopLiveOutputBeforeStructuralChange('Laser pre-flight acknowledgement was revoked while live output was active.');
    }
    setPreflightAcks((prev) => {
      const nextLasers = { ...prev.acknowledgedLasers };
      if (checked) nextLasers[projectorKey] = row.rowFingerprint;
      else delete nextLasers[projectorKey];
      return { ...prev, acknowledgedLasers: nextLasers };
    });
  }, [stopLiveOutputBeforeStructuralChange]);

  const handleToggleLaserInhibit = useCallback((projectorKey: string, inhibited: boolean) => {
    const rev = preflightRef.current?.().configRevision;
    if (!rev) return;
    if (!inhibited) {
      stopLiveOutputBeforeStructuralChange('Laser physical DMX inhibit was removed while live output was active.');
    }
    setPreflightAcks((prev) => {
      const nextInhibited = { ...prev.inhibitedLasers };
      const nextAcked = { ...prev.acknowledgedLasers };
      if (inhibited) {
        nextInhibited[projectorKey] = rev;
        delete nextAcked[projectorKey];
      } else {
        delete nextInhibited[projectorKey];
      }
      return { ...prev, inhibitedLasers: nextInhibited, acknowledgedLasers: nextAcked };
    });
  }, [stopLiveOutputBeforeStructuralChange]);

  useEffect(() => {
    engineRef.current?.setIldaSettings(ildaMode, ildaFps);
  }, [ildaMode, ildaFps]);

  const applyLoadedIlda = useCallback((clip: IldaClip) => {
    if (!capabilitiesRef.current.edit) return;
    stopLiveOutputBeforeStructuralChange('ILDA laser clip changed while live output was active — re-run pre-flight.');
    setIldaClip(clip);
    engineRef.current?.setIldaClip(clip);
    previewRig();
    setShowState((s) => {
      const next = {
        ...s,
        laser: {
          ...s.laser,
          enabled: true,
          intensity: s.laser.intensity < 0.2 ? 0.9 : s.laser.intensity,
        },
      };
      showStateRef.current = next;
      return next;
    });
    markSessionDirtyRef.current();
    const warnSuffix = clip.warnings.length ? ` (${clip.warnings[0]})` : '';
    showToast(`Loaded ILDA: ${clip.name} (${clip.frames.length} frames)${warnSuffix}`);
  }, [previewRig, showToast]);

  const handleLoadDemoIlda = useCallback((kind: DemoIldaKind) => {
    if (!capabilitiesRef.current.edit) return;
    const epoch = sessionEpochRef.current;
    void import('./data/ilda')
      .then(({ generateDemoIlda, parseIlda }) => {
        if (epoch !== sessionEpochRef.current || !capabilitiesRef.current.edit) return;
        const preset = DEMO_ILDA_PRESETS.find((p) => p.id === kind);
        const bytes = generateDemoIlda(kind);
        const tier = engineRef.current?.getRenderTier() ?? 'high';
        const clip = parseIlda(bytes, { name: preset?.label ?? kind, tier });
        applyLoadedIlda(clip);
      })
      .catch((error) => {
        showToast(error instanceof Error ? error.message : 'Could not load demo ILDA clip.');
      });
  }, [applyLoadedIlda, showToast]);

  const handleUploadIlda = useCallback(async (file: File) => {
    if (!capabilitiesRef.current.edit) return;
    const epoch = sessionEpochRef.current;
    try {
      if (file.size > ILDA_MAX_BYTES) {
        throw new Error(`ILDA file is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB; limit is ${ILDA_MAX_BYTES / (1024 * 1024)} MB).`);
      }
      const [buffer, { parseIlda }] = await Promise.all([file.arrayBuffer(), import('./data/ilda')]);
      if (epoch !== sessionEpochRef.current || !capabilitiesRef.current.edit) return;
      const tier = engineRef.current?.getRenderTier() ?? 'high';
      const clip = parseIlda(buffer, { name: file.name, tier });
      applyLoadedIlda(clip);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not parse ILDA file.');
    }
  }, [applyLoadedIlda, showToast]);

  const handleClearIlda = useCallback(() => {
    if (!capabilitiesRef.current.edit) return;
    stopLiveOutputBeforeStructuralChange('ILDA laser clip changed while live output was active — re-run pre-flight.');
    setIldaClip(null);
    engineRef.current?.setIldaClip(null);
    showToast('Unloaded ILDA clip (back to procedural laser patterns).');
  }, [showToast, stopLiveOutputBeforeStructuralChange]);

  // Revoke after a grace period so a renderer still holding the old URL can swap first.
  const releaseUrl = (url: string) => {
    if (!mediaUrls.current.delete(url)) return;
    const timer = window.setTimeout(() => {
      retiredMediaUrls.current.delete(url);
      URL.revokeObjectURL(url);
    }, 5000);
    retiredMediaUrls.current.set(url, timer);
  };
  const flushRetiredMediaUrls = () => {
    for (const [url, timer] of retiredMediaUrls.current) {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
    }
    retiredMediaUrls.current.clear();
  };
  const registerAsset = (kind: 'file' | 'image' | 'video', file: File) => {
    const key = kind + ':' + file.name;
    const previous = assets.current.get(key);
    if (previous?.file === file) return previous;
    const url = kind === 'file' ? undefined : URL.createObjectURL(file);
    if (url) mediaUrls.current.add(url);
    const asset = { file, url };
    assets.current.set(key, asset);
    if (previous?.url) {
      // Keep the main LED wall on the replacement file instead of a soon-revoked URL.
      if (kind !== 'file' && screenRef.current.kind === kind && screenRef.current.name === file.name)
        editDeskLook(s => s.led.customMediaUrl === previous.url ? { ...s, led: { ...s.led, customMediaUrl: url! } } : s, false);
      releaseUrl(previous.url);
    }
    setLinkedVersion(v => v + 1);
    return asset;
  };
  const resolveAvMedia = (name: string): { kind: 'video' | 'image'; url: string } | null => {
    const v = assets.current.get('video:' + name);
    if (v?.url) return { kind: 'video', url: v.url };
    const i = assets.current.get('image:' + name);
    return i?.url ? { kind: 'image', url: i.url } : null;
  };
  useEffect(() => { engineRef.current?.setAvMediaResolver(resolveAvMedia); }, [linkedVersion]);
  useEffect(() => {
    if (studioStage?.av?.videoMappings?.some((m) => m.receivers.some((r) => r.wallId === 'main-led'))) {
      stopLiveWallRef.current();
    }
  }, [studioStage]);
  useEffect(() => { engineRef.current?.setAvProjectorOverlayAllowed(!viewerMode); }, [viewerMode]);
  useEffect(() => {
    const activePip = !viewerMode && !captureRecordingActive && cameraPipShotId && cameraShots.some((s) => s.id === cameraPipShotId)
      ? cameraPipShotId
      : null;
    engineRef.current?.setAvCameraTools(cameraShots, !viewerMode && !captureRecordingActive && cameraFrustumsVisible, activePip);
  }, [cameraShots, cameraFrustumsVisible, cameraPipShotId, viewerMode, captureRecordingActive]);
  useEffect(() => () => {
    flushRetiredMediaUrls();
    mediaUrls.current.forEach(url => URL.revokeObjectURL(url));
    mediaUrls.current.clear();
    assets.current.clear();
    deskSnapshotRef.current?.bundleAssets?.release();
    deskSnapshotRef.current = null;
    capturedAiProbe.current?.reference.release();
    capturedAiProbe.current = undefined;
    pendingMvrRef.current?.bundleAssets?.release();
    pendingMvrRef.current = null;
    documentHistory.clear();
    historyMedia.retain(new Set());
    installBundleAssets();
  }, []);
  const wallLook = (look: ShowState, ref: ScreenRef): ShowState => ({
    ...look, led: { ...look.led, customMediaUrl: assets.current.get(ref.kind + ':' + ref.name)?.url ?? null,
      customMediaType: ref.kind === 'none' ? null : ref.kind,
      visualMode: ref.kind === 'none' && look.led.customMediaUrl === LIVE_WALL_URL && look.led.visualMode === 'custom'
        ? 'tunnel' : look.led.visualMode },
  });
  const readMusic = (): MusicRef => {
    const actual = audioEngineRef.current?.timelineMusic();
    return actual && actual.kind !== 'none' ? actual : { ...expectedMusic.current, playing: false };
  };
  const readScreen = (): ScreenRef => {
    const current = screenRef.current;
    // A replacement may have been assigned before React has installed its transport.
    if (current !== screen || current.kind !== 'video' || !showState.led.customMediaUrl) return current;
    const hasWall = hasMainWall(rigRef.current, nativeStage.current);
    const active = showState.led.enabled && showState.led.visualMode === 'custom' && hasWall;
    const transport = engineRef.current?.screenTransport(true);
    return { ...current, ...transport, playing: !!(active && transport?.playing) };
  };
  const readScreenRef = useRef(readScreen);
  readScreenRef.current = readScreen;
  /**
   * ONE desk show-file builder for every save / export / validation path: the shared document layers (exported stage
   * ids, interchange, crowd, camera shots and the Wave F spectacle fields) are attached here and nowhere else.
   */
  // It also drops a dangling active cue id and defaults the desk camera/volume controls (every caller did both).
  type ShowFileArgs = Parameters<typeof makeShowFile>;
  const deskShowFileArgs = (
    rig: ShowFileArgs[0], cues: ShowFileArgs[1], look: ShowFileArgs[2], activeCueId: ShowFileArgs[3],
    take: ShowFileArgs[5], media: ShowFileArgs[6] = { music: readMusic(), screen: readScreen() },
    stage = nativeStage.current, controls: ShowFileArgs[4] = { camera: activeCamera, volume: volumeRef.current },
    omitCableBook = false,
  ): ShowFileArgs => [
    rig, cues, look, cues.some((c) => c.id === activeCueId) ? activeCueId : null, controls, take, media,
    stageWithExportedIds(stage), interchangeRef.current, crowdRef.current, cameraShotsRef.current,
    omitCableBook && isEasySky(fxRef.current.spectacle) ? { ...fxRef.current, spectacle: undefined } : fxRef.current,
    omitCableBook ? undefined : cableBookRef.current,
  ];
  const deskShowFile = (
    rig: ShowFileArgs[0], cues: ShowFileArgs[1], look: ShowFileArgs[2], activeCueId: ShowFileArgs[3],
    take: ShowFileArgs[5], media?: ShowFileArgs[6], stage?: NativeStage, controls?: ShowFileArgs[4],
  ) => makeShowFile(...deskShowFileArgs(rig, cues, look, activeCueId, take, media, stage, controls));
  const deskShowFileVersions = (
    rig: ShowFileArgs[0], cues: ShowFileArgs[1], look: ShowFileArgs[2], activeCueId: ShowFileArgs[3],
    take: ShowFileArgs[5], media?: ShowFileArgs[6], stage?: NativeStage, controls?: ShowFileArgs[4],
  ) => planShowFileVersions(...deskShowFileArgs(rig, cues, look, activeCueId, take, media, stage, controls));
  const deskShowFileAsync = (
    rig: ShowFileArgs[0], cues: ShowFileArgs[1], look: ShowFileArgs[2], activeCueId: ShowFileArgs[3],
    take: ShowFileArgs[5], media?: ShowFileArgs[6], stage?: NativeStage, controls?: ShowFileArgs[4],
    omitCableBook = false,
  ) => makeShowFileAsync(...deskShowFileArgs(rig, cues, look, activeCueId, take, media, stage, controls, omitCableBook));
  // The queued save loops outlive the render that started them.
  const deskShowFileAsyncRef = useRef(deskShowFileAsync);
  deskShowFileAsyncRef.current = deskShowFileAsync;
  const cueScreen = (): ScreenRef => {
    const ref = readScreen();
    return ref.kind === 'video' && !captureVideoPosition ? { ...ref, offsetSeconds: 0 } : ref;
  };
  const replayScreenOffset = () => (replayScreen.current.offsetSeconds ?? 0) +
    (replayScreen.current.playing ? (performance.now() - replayScreenClock.current) / 1000 : 0);
  const liveMusicNotice = (ref: MusicRef) => viewerModeRef.current
    ? 'Live audio input is disabled in pitch viewer mode.'
    : `Select ${ref.name.startsWith('Computer audio') ? 'Computer audio' : 'Mic input'} in Audio settings to use the live input.`;
  const restoreReplayMusic = (ref: MusicRef, lateMs: number) => {
    const ae = audioEngineRef.current;
    if (!ae) return;
    if (ref.kind === 'live' && ref.playing && !ae.matchesLiveInput(ref)) showToast(liveMusicNotice(ref));
    const epoch = sessionEpochRef.current;
    cancelDemoLoads();
    const available = availableDemoTrackRef.current;
    const cachedFile = assets.current.get('file:' + ref.name)?.file;
    // Only treat a cached file as the mapped demo track if it was actually fetched as the demo track
    // (never hijack a user-uploaded file that happens to share the filename).
    const shouldFetchDemoTrack = !cachedFile && ref.kind === 'file' && !!available && ref.name === available.map.file;
    const map = cachedFile ? demoTrackFilesRef.current.get(cachedFile) : shouldFetchDemoTrack ? available.map : undefined;
    const replayAbort = new AbortController();
    replayDemoAbortRef.current = replayAbort;
    const isCurrent = () => !replayAbort.signal.aborted && replayDemoAbortRef.current === replayAbort && epoch === sessionEpochRef.current;
    const requestedAt = performance.now();
    const run = async () => {
      const file = shouldFetchDemoTrack ? await fetchDemoTrackAudio(available, replayAbort.signal) : cachedFile;
      if (!isCurrent()) return;
      const elapsedLateMs = ref.playing
        ? lateMs + Math.max(0, performance.now() - requestedAt)
        : lateMs;
      const committed = await ae.restoreTimelineMusic(ref, file, replayLook.current.bpm, elapsedLateMs, map, replayAbort.signal);
      if (!isCurrent()) {
        if (committed) ae.stopSourceGeneration(committed.generation);
      } else if (committed && ae.isSourceGenerationActive(committed.generation) && shouldFetchDemoTrack && file && map) {
        demoTrackFilesRef.current.set(file, map);
        registerAsset('file', file);
      }
    };
    void run().catch(e => {
      if (isCurrent() && e?.name !== 'AbortError') {
        showToast(e instanceof Error ? e.message : 'Audio could not play.');
      }
    }).finally(() => {
      if (replayDemoAbortRef.current === replayAbort) {
        replayDemoAbortRef.current = null;
      }
    });
  };
  const isLtcAudioMaster = () => Boolean(showControlRef.current.runtime.ltc?.audioMaster);
  const timeline = useShowTimeline(
    () => ({ look: showState, cueId: activeCueId, cueModified: !!activeCueId && cueModified,
      camera: activeCamera, volume, bump: liveBump, music: readMusic(), screen: readScreen() }),
    (event: TimelineEvent | ResolvedTakeFrame, lateMs) => {
      const ae = audioEngineRef.current, engine = engineRef.current;
      const resolvedPreview = 'resolvedCuePreview' in event ? event.resolvedCuePreview : undefined;
      const isResolvedTake = 'resolvedTake' in event && event.resolvedTake === true;
      if (event.screen) {
        stopLiveWallRef.current();
        replayScreen.current = event.screen;
        replayScreenClock.current = performance.now() - lateMs;
        setScreen(event.screen);
      }
      const fullLook = !!(event.look && isFullLookSnapshot(event.look));
      if (event.look || event.screen) {
        const merged = event.look ? applyTimelineLookPatch(replayLook.current, event.look) : replayLook.current;
        const next = wallLook(merged, replayScreen.current);
        replayLook.current = next; autoDirRef.current = next.autoDirector;
        showStateRef.current = next;
        setShowStateRaw(next); engine?.setShowState(next); ae?.setBpm(next.bpm);
      }
      if (isResolvedTake) {
        engine?.setTimelineConfettiBurst(event.resolvedConfettiBurst, replaying.current);
      }
      if (resolvedPreview !== undefined) installResolvedCuePreview(resolvedPreview);
      else if (event.cueFade) installCuePreview(event.cueFade, lateMs, true);
      else if (event.look) clearCuePreview();
      if (event.screen) engine?.restoreScreenTransport(event.screen.playing, replayScreenOffset());
      if (event.music && !isLtcAudioMaster()) {
        expectedMusic.current = event.music;
        replayMusicClock.current = performance.now() - lateMs;
        restoreReplayMusic(event.music, lateMs);
      }
      if (event.cueId !== undefined) {
        setActiveCueId(event.cueId);
        const cue = cues.find(c => c.id === event.cueId);
        // Full frames (the take's first event, or a seek/resume reconstruction) can land
        // on a cue whose look was edited after it fired; partial cue events cannot.
        setCueModified(fullLook && differsFromCue(replayLook.current, cue, replayScreen.current));
      } else if (event.look) setCueModified(true);
      const { bump } = event;
      // A recorded cue can carry a complete look while leaving the current bump unchanged.
      if (bump !== undefined) {
        const ledger = bumpLedgerRef.current;
        ledger.clearSource(REPLAY_BUMP_SOURCE);
        for (const key of Object.keys(bump) as (keyof BumpState)[]) {
          if (bump[key]) ledger.setHold(REPLAY_BUMP_SOURCE, 'local', key, true);
        }
      }
      if (event.look || bump !== undefined) syncLiveBump();
      if (event.camera) {
        setActiveCamera(event.camera);
        const directorOwnsCamera = Boolean(
          cameraDirectorRef.current?.isEnabled()
          && hasAuthoredCameraTrack({
            cameraShots: cameraShotsRef.current,
            timeline: timelineRef.current.read(),
            cues: cuesRef.current,
          }),
        );
        if (!directorOwnsCamera) engine?.setCameraPreset(event.camera);
      }
      if (event.volume !== undefined) { setVolume(event.volume); ae?.setVolume(event.volume); }
    },
    (preserveLiveBumps) => {
      cancelCuePreview(false);
      cancelReplayDemoLoad();
      wallClock.set(wallClock.position(), false);
      replaying.current = false; directorArmed.current = false;
      engineRef.current?.setTimelineConfettiBurst(undefined, false);
      const music = readMusic();
      expectedMusic.current = { ...music, playing: false };
      audioEngineRef.current?.stopAll();
      engineRef.current?.restoreScreenTransport(false);
      const ref = replayScreen.current;
      if (ref.kind === 'video') {
        const linked = assets.current.has('video:' + ref.name);
        const offsetSeconds = linked ? engineRef.current?.screenTransport().offsetSeconds : replayScreenOffset();
        setScreen({ ...ref, playing: false, offsetSeconds });
      }
      if (preserveLiveBumps || !capabilitiesRef.current.edit) clearReplayBumps();
      else clearAllBumps();
    },
    () => nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0,
    (expectedOffsetSeconds, trackName) => {
      if (replaying.current && !isLtcAudioMaster()) {
        audioEngineRef.current?.syncTimelineFile(expectedOffsetSeconds, trackName);
      }
    },
  );
  transportPlayheadRef.current = () => (timeline.isPlaying() ? timeline.playhead() : null);
  publishCueFadeInterruptionRef.current = timeline.publishCueFadeInterruption;
  publishCueTransitionRef.current = timeline.publishCueTransition;

  const flushDesign = useCallback((trigger?: Event | 'retry') => {
    window.clearTimeout(saveTimer.current);
    const pending = pendingDesign.current;
    if (!capabilitiesRef.current.autosave || !pending) return;
    if ('awaitingRetry' in pending && pending.awaitingRetry && trigger !== 'retry') return;
    const neededSchemas = [
      ...peekSavedDesignSchemaVersions(),
      ...('restore' in pending
        ? (pending.restore.record ? savedDesignRecordSchemaVersions(pending.restore.record) : [])
        : savedDesignRecordSchemaVersions(pending)),
    ];
    if (!showSchemasReady(neededSchemas)) {
      void ensureShowSchemas(neededSchemas).then(
        () => flushDesign(trigger),
        () => {
          designSaveFailedRef.current = true;
          setDesignSaveFailed(true);
        },
      );
      return;
    }
    // Preserve opaque data even if a different tab changed the slot after this desk opened.
    let source: string | null = null;
    const disk = readSavedDesign({ getItem: (key) => (source = localStorage.getItem(key)) });
    if (pending.expected !== undefined && disk.status !== 'inaccessible' && source !== pending.expected) {
      // Cancel a stale undo. A later manual draft stays queued for deliberate Retry against the latest save.
      pendingDesign.current = 'restore' in pending ? null : {
        ...pending, expected: undefined, awaitingRetry: true, retainRecoveredBase: true,
      };
      if ('restore' in pending && localDesignMode.current === 'attached') localDesignMode.current = 'document';
      savedDesignRef.current = disk;
      setSavedDesign(disk);
      setDesignSaveFailed(Boolean(pendingDesign.current));
      return;
    }
    if (disk.status !== 'ready' && disk.status !== 'missing') {
      savedDesignRef.current = disk;
      setSavedDesign(disk);
      setDesignSaveFailed(true);
      return;
    }
    try {
      let design: SavedDesignRecord | undefined;
      if ('restore' in pending) {
        design = pending.restore.record;
        const restoreSource = pending.restore.source;
        if (restoreSource === null) localStorage.removeItem(SAVED_DESIGN_KEY);
        else if (restoreSource !== undefined) localStorage.setItem(SAVED_DESIGN_KEY, restoreSource);
        else if (design) writeSavedDesign(design);
      } else {
        const { current, previous, retainRecoveredBase, onSaved } = pending;
        // A denied initial read gave this edit no base. Preserve the current draft if it is now readable.
        const saved = { current, previous: retainRecoveredBase && disk.status === 'ready' ? disk.record.current : previous };
        writeSavedDesign(saved, onSaved && { setItem: (key, json) => {
          localStorage.setItem(key, json);
          onSaved({ before: { source, record: disk.status === 'ready' ? disk.record : undefined }, source: json, record: saved });
        } });
        design = saved;
      }
      pendingDesign.current = null;
      const saved = design ? { status: 'ready' as const, record: design } : { status: 'missing' as const };
      savedDesignRef.current = saved;
      setSavedDesign(saved);
      setDesignSaveFailed(false);
    } catch {
      // setItem is atomic. Keep the previous record and this exact queued revision.
      savedDesignRef.current = disk;
      setSavedDesign(disk);
      setDesignSaveFailed(true);
    }
  }, []);

  const queueDesign = useCallback((next: RigConfig, immediate = false, adopt = false, onSaved?: QueuedLocalDesign['onSaved']) => {
    if (!capabilitiesRef.current.autosave || deskSnapshotRef.current) return;
    const detached = localDesignMode.current !== 'attached';
    let pending = pendingDesign.current;
    if (detached && pending && !('restore' in pending)) {
      // This edit belongs to the open show. Let the first draft reach disk before attaching it.
      const pendingSchemas = [...peekSavedDesignSchemaVersions(), ...savedDesignRecordSchemaVersions(pending)];
      const schemasWereReady = showSchemasReady(pendingSchemas);
      flushDesign();
      pending = pendingDesign.current;
      if (pending && (schemasWereReady || designSaveFailedRef.current || ('awaitingRetry' in pending && pending.awaitingRetry))) {
        showToast('An earlier local design is waiting. Retry or download it in Show files. Save Show JSON to keep changes to the open show.');
        return;
      }
    }
    const saved = savedDesignRef.current;
    if (saved.status === 'corrupt' || saved.status === 'newer' || saved.status === 'schema-unavailable') return;
    const base = pending ? ('restore' in pending ? pending.restore.record : pending)
      : (saved.status === 'ready' ? saved.record : undefined);
    const authoredOptics = showStateRef.current.concertOptics;
    const current: DesignContent = {
      rig: next,
      stage: pruneNativeStage(nativeStage.current),
      crowd: crowdRef.current,
      ...(authoredOptics && !isDefaultConcertOptics(authoredOptics)
        ? { look: { concertOptics: cloneConcertOptics(authoredOptics) } }
        : {}),
    };
    const preserveDiskCurrent = onSaved !== undefined && (detached || (adopt && !pending));
    const queued: QueuedLocalDesign = {
      current,
      previous: adopt || detached ? base?.current : base?.previous,
      expected: pending?.expected,
      awaitingRetry: pending && 'awaitingRetry' in pending ? pending.awaitingRetry : undefined,
      retainRecoveredBase: preserveDiskCurrent ||
        (pending ? 'retainRecoveredBase' in pending && pending.retainRecoveredBase : saved.status === 'inaccessible'),
      onSaved,
    };
    pendingDesign.current = queued;
    localDesignMode.current = 'attached';
    void ensureShowSchemas(SAVED_DESIGN_SCHEMA_VERSIONS).catch(() => {});
    window.clearTimeout(saveTimer.current);
    if (immediate) flushDesign();
    else saveTimer.current = window.setTimeout(flushDesign, 250);
    return queued;
  }, [flushDesign, showToast]);

  const prepareAiLocalDesignChange = useCallback(() => {
    if (pendingDesign.current) flushDesign();
    return pendingDesign.current === null;
  }, [flushDesign]);

  const captureAiLocalDesignUndo = useCallback((): AiLocalDesignUndo => {
    const originalMode = localDesignMode.current;
    let originalSource: string | null | undefined;
    try { originalSource = localStorage.getItem(SAVED_DESIGN_KEY); } catch { /* storage is unavailable */ }
    let queuedByAi: QueuedLocalDesign | undefined;
    let savedByAi: LocalDesignWrite | undefined;
    let savedReplacement = false;
    let canRotateBack = originalMode === 'attached';
    return {
      save(replace) {
        const queued = queueDesign(rigRef.current, replace, replace, (write) => {
          savedReplacement ||= replace;
          if (savedByAi && savedByAi.source === write.before.source) {
            savedByAi = { ...write, before: savedByAi.before };
          } else {
            if (savedByAi || write.before.source !== originalSource) canRotateBack = false;
            savedByAi = write;
          }
        });
        if (queued) queuedByAi = queued;
      },
      restore() {
        if (!queuedByAi) return;
        localDesignMode.current = originalMode;
        if (pendingDesign.current && pendingDesign.current !== queuedByAi) return;
        window.clearTimeout(saveTimer.current);
        if (!savedByAi) {
          // Approval never reached disk. Cancel its queued write.
          pendingDesign.current = null;
          setDesignSaveFailed(false);
          return;
        }
        // A detached desk never becomes the saved design as a side effect of Revert.
        // An attached whole-show Revert keeps the displaced AI design as its recovery copy.
        const restore = canRotateBack && savedReplacement ? { record: {
          current: { rig: rigRef.current, stage: pruneNativeStage(nativeStage.current), crowd: crowdRef.current },
          previous: savedByAi.record.current,
        } } : savedByAi.before;
        pendingDesign.current = { expected: savedByAi.source, restore };
        flushDesign();
      },
    };
  }, [flushDesign, queueDesign]);

  useEffect(() => {
    const stage = nativeStage.current;
    if (stage?.screenEvents.length) {
      const duration = stage.screenEvents.at(-1)!.atMs;
      wallClock.set(0, false, duration);
      timeline.syncWallDuration(duration, true);
    }
    // Hydrate the wall-only take exactly once, before any editor action can replace it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) flushDesign();
    };
    window.addEventListener('pagehide', flushDesign);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushDesign);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushDesign();
    };
  }, [flushDesign]);

  useEffect(() => () => {
    for (const timer of toastTimersRef.current.values()) window.clearTimeout(timer);
    toastTimersRef.current.clear();
  }, []);

  const followInitiatedByAiRef = useRef(false);

  const pendingApcTakeover = useRef<{ current: () => boolean; manual: boolean; release: boolean; persistDirty: boolean }[]>([]);
  const pendingApcBpm = useRef<{ bpm: number; current: () => boolean; authoring: boolean } | null>(null);
  // Trigger a show cue cleanly preserving user's custom media/text/master
  const triggerCue = useCallback((
    cue: ShowCue,
    automatic = false,
    source: 'manual' | 'autoLD' | 'follow' | 'ai' | 'osc' | 'msc' = automatic ? 'autoLD' : 'manual',
    { fromFollow = false } = {},
  ) => {
    const mode = clockModeRef.current;
    if (automatic && !allows(mode, source, source === 'follow' ? 'cue_follow' : 'auto_ld')) {
      if (source !== 'follow') followInitiatedByAiRef.current = false;
      return;
    }
    if (!automatic && !allows(mode, source, 'go')) {
      if (source !== 'follow') followInitiatedByAiRef.current = false;
      return;
    }
    if (!automatic) {
      if (!fromFollow) {
        cancelDemoTrackLoad();
        if (source === 'manual' && autoDirRef.current) showToast(`Desk took over · ${cue.name}`);
      }
      previewRig();
      engineRef.current?.releaseDirector(false);
      autoDirRef.current = false;
    }
    const index = cuesRef.current.findIndex(c => c.id === cue.id);
    const allowFollow = !automatic && allows(mode, 'follow', 'cue_follow');
    const armingFollow = Boolean(allowFollow && cue.followSeconds && index >= 0 && index + 1 < cuesRef.current.length);
    if (source === 'ai') {
      followInitiatedByAiRef.current = armingFollow;
    } else if (source !== 'follow') {
      followInitiatedByAiRef.current = false;
    }
    setFollow(armingFollow
      ? performance.now() + cue.followSeconds! * 1000 : null);
    pendingApcBpm.current = null;
    pendingApcTakeover.current = [];
    const origin = currentCuePreviewLevels();
    const hadPreview = cuePreviewRef.current !== null;
    const nextScreen = cue.screen ? { ...cue.screen } : undefined;
    const target = cue.screen
      ? wallLook(cueLook(showStateRef.current, cue, automatic), cue.screen)
      : cueLook(showStateRef.current, cue, automatic);
    const durationMs = Math.round(Math.max(0, Math.min(3600, cue.fadeSeconds ?? 0)) * 1000);
    const descriptor = durationMs > 0 || hadPreview
      ? makeCueFadeDescriptor(origin, target, durationMs)
      : undefined;
    publishCueTransitionRef.current({ look: target, cueId: cue.id, ...(nextScreen ? { screen: nextScreen } : {}) }, descriptor);
    if (nextScreen || target.led.customMediaUrl !== showStateRef.current.led.customMediaUrl) stopLiveWallRef.current();
    if (nextScreen) setScreen(nextScreen);
    if (target.bpm !== showStateRef.current.bpm) audioEngineRef.current?.setBpm(target.bpm);
    activeCueIdRef.current = cue.id;
    setActiveCueId(cue.id);
    setCueModified(false);
    // Cue levels are authored even when they happen to match a held flash.
    if (cue.state.beamIntensity !== undefined) apcLevelHolds.current.commit('beamIntensity');
    if (cue.state.washIntensity !== undefined) apcLevelHolds.current.commit('washIntensity');
    if (cue.state.laser !== undefined) apcLevelHolds.current.commit('laser');
    if (cue.state.led?.brightness !== undefined) apcLevelHolds.current.commit('wall');
    if (cue.state.atmo?.hazeLevel !== undefined) apcLevelHolds.current.commit('haze');
    if (cue.state.movementSpeed !== undefined) apcLevelHolds.current.commit('movementSpeed');
    if (cue.state.beamZoom !== undefined) apcLevelHolds.current.commit('beamZoom');
    if (cue.state.motors) {
      const lift = resolveApcRig(rigRef.current).lift;
      if (lift && Object.hasOwn(cue.state.motors.podTargets, lift.id)) apcLevelHolds.current.commit('lift');
    }
    showStateRef.current = target;
    setShowStateRaw(target);
    engineRef.current?.setShowState(target);
    if (descriptor && descriptor.durationMs > 0) installCuePreview(descriptor, 0, true);
    else clearCuePreview();
    if (!timelineRef.current.isPlaying() && cue.shot && cameraDirectorRef.current?.isEnabled()) {
      cameraDirectorRef.current.triggerCueShot(
        directorBindingsRef.current,
        cue.shot,
        cameraShotsRef.current,
        performance.now(),
      );
    }
  }, [cancelDemoTrackLoad, clearCuePreview, currentCuePreviewLevels, installCuePreview, previewRig, showToast]);
  const currentIndex = cues.findIndex(c => c.id === activeCueId);
  const followingCue = cues[currentIndex + 1];
  const nextCue = followingCue ?? cues[0];
  const previousCue = cues[currentIndex > 0 ? currentIndex - 1 : cues.length - 1];
  useEffect(() => {
    if (follow === null) {
      followInitiatedByAiRef.current = false;
      return;
    }
    if (typeof follow !== 'number' || !followingCue || replaying.current || !allows(clockModeRef.current, 'follow', 'cue_follow')) return;
    const id = window.setTimeout(() => {
      if (!replaying.current && allows(clockModeRef.current, 'follow', 'cue_follow')) {
        // Re-check audienceScan if this follow chain was initiated by an AI run command (H1).
        if (followInitiatedByAiRef.current && cueEnablesAudienceScan(followingCue)) {
          followInitiatedByAiRef.current = false;
          setFollow(null);
          showToast(AUDIENCE_SCAN_ERROR);
          return;
        }
        triggerCue(followingCue, false, followInitiatedByAiRef.current ? 'ai' : 'manual', { fromFollow: true });
      }
    }, Math.max(0, follow - performance.now()));
    return () => window.clearTimeout(id);
  }, [follow, followingCue, showToast, triggerCue]);

  const retimeDeskAudio = useCallback((bpm: number) => {
    setSongSections(SONG_NONE);
    audioEngineRef.current?.setBpm(bpm);
    const currentGrid = audioEngineRef.current?.getBeatGrid();
    if (currentGrid) {
      const updated = retimeBeatGrid(currentGrid, bpm);
      audioEngineRef.current?.setBeatGrid(updated);
      setBeatGridStatus({ state: 'ready', grid: updated });
    }
  }, []);
  useLayoutEffect(() => {
    const pending = pendingApcBpm.current;
    pendingApcBpm.current = null;
    if (pending && pending.bpm === showState.bpm && pending.current()) {
      retimeDeskAudio(pending.bpm);
      if (pending.authoring) {
        markSessionDirtyRef.current();
      }
    }
  });

  const applyDeskBpm = useCallback((nextBpm: number, current?: () => boolean, authoring = true) => {
    if (!capabilitiesRef.current.edit) return;
    if (audioEngineRef.current?.isDemoTrackActive()) return;
    const clamped = Math.round(Math.max(70, Math.min(180, nextBpm)) * 10) / 10;
    const changed = Math.abs(showStateRef.current.bpm - clamped) > 1e-6;
    setCueModified(true);
    bpmRef.current = clamped;
    showStateRef.current = { ...showStateRef.current, bpm: clamped };
    const priorAuthoring = pendingApcBpm.current?.authoring ?? false;
    pendingApcBpm.current = current ? { bpm: clamped, current, authoring: priorAuthoring || (authoring && changed) } : null;
    setShowState(s => !current || current() ? { ...s, bpm: clamped } : s);
    if (!current) {
      retimeDeskAudio(clamped);
      if (authoring && changed) {
        markSessionDirtyRef.current();
      }
    }
  }, [retimeDeskAudio]);

  const handleTapTempo = useCallback((current?: () => boolean) => {
    if (!capabilitiesRef.current.edit) return;
    if (audioEngineRef.current?.isDemoTrackActive()) {
      showToast('Tempo is locked to the demo track map.');
      return;
    }
    const { bpm: tapped } = tapTrackerRef.current.tap(performance.now());
    if (tapped !== null) {
      applyDeskBpm(tapped, current);
      showToast(`Tap tempo: ${tapped} BPM`);
    } else {
      showToast('Tap again to set tempo');
    }
  }, [applyDeskBpm, showToast]);

  const handleHalfTime = useCallback((current?: () => boolean) => {
    if (!capabilitiesRef.current.edit) return;
    if (audioEngineRef.current?.isDemoTrackActive()) return;
    const next = halfTimeBpm(bpmRef.current);
    if (next !== null) applyDeskBpm(next, current);
  }, [applyDeskBpm]);

  const handleDoubleTime = useCallback((current?: () => boolean) => {
    if (!capabilitiesRef.current.edit) return;
    if (audioEngineRef.current?.isDemoTrackActive()) return;
    const next = doubleTimeBpm(bpmRef.current);
    if (next !== null) applyDeskBpm(next, current);
  }, [applyDeskBpm]);

  const handleNudgeGrid = useCallback((deltaMs: number) => {
    if (!capabilitiesRef.current.edit) return;
    if (audioEngineRef.current?.isDemoTrackActive()) return;
    const current = audioEngineRef.current?.getBeatGrid();
    if (!current) return;
    setSongSections(SONG_NONE);
    const nudged = nudgeBeatGrid(current, deltaMs);
    audioEngineRef.current?.setBeatGrid(nudged);
    setBeatGridStatus({ state: 'ready', grid: nudged });
  }, []);

  const handleSetDownbeat = useCallback(() => {
    if (!capabilitiesRef.current.edit) return;
    if (audioEngineRef.current?.isDemoTrackActive()) return;
    const current = audioEngineRef.current?.getBeatGrid();
    if (!current || !audioEngineRef.current) return;
    setSongSections(SONG_NONE);
    const anchored = setBeatGridDownbeat(current, audioEngineRef.current.getPlaybackMs());
    audioEngineRef.current.setBeatGrid(anchored);
    setBeatGridStatus({ state: 'ready', grid: anchored });
    showToast(`Downbeat set (${anchored.offsetMs.toFixed(0)} ms)`);
  }, [showToast]);

  const handleToggleFollowLiveBpm = useCallback(() => {
    if (!capabilitiesRef.current.edit) return;
    const next = !followLiveBpmRef.current;
    followLiveBpmRef.current = next;
    setFollowLiveBpm(next);
    liveBpmStabilizerRef.current.reset();
    if (!next) {
      audioEngineRef.current?.setLiveBpmAnalysis(false);
      setLiveBpmStatus({ state: 'off' });
      return;
    }
    setLiveBpmStatus({ state: 'starting' });
    audioEngineRef.current?.setLiveBpmAnalysis(true, {
      onReading: (rawBpm, locked) => {
        if (!capabilitiesRef.current.edit) return;
        const { medianBpm, applyBpm } = liveBpmStabilizerRef.current.observe(
          rawBpm,
          bpmRef.current,
          followLiveBpmRef.current,
          Date.now(),
        );
        if (medianBpm !== null) {
          setLiveBpmStatus(locked
            ? { state: 'locked', candidateBpm: medianBpm }
            : { state: 'listening', candidateBpm: medianBpm });
        }
        if (applyBpm !== null) {
          applyDeskBpm(applyBpm, undefined, false);
        }
      },
      onUnavailable: (reason) => {
        setLiveBpmStatus({ state: 'unavailable', reason });
        setFollowLiveBpm(false);
        followLiveBpmRef.current = false;
        showToast(reason);
      },
    });
  }, [applyDeskBpm, showToast]);

  const pendingOscAmountsRef = useRef<Map<string, number>>(new Map());
  const oscAmountRafRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (oscAmountRafRef.current !== null) cancelAnimationFrame(oscAmountRafRef.current);
  }, []);

  const chaseHeldMediaRef = useRef<{ audio: boolean; screen: boolean }>({ audio: false, screen: false });
  const chaseTransportHandlers = createChaseTransportHandlers({
    held: chaseHeldMediaRef.current,
    getEndMs: () => Math.max(timeline.timeline?.durationMs ?? 0, nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0),
    setReplaying: (running) => { replaying.current = running; },
    clearFollow: () => setFollow(null),
    prepareSeek: () => {
      cancelDemoTrackLoad();
      replayLook.current = showState;
      engineRef.current?.releaseDirector(false);
      previewRig();
    },
    chaseSeekTimeline: (takeMs, running) => timeline.chaseSeek(takeMs, running),
    chaseAdvanceTimeline: (takeMs) => timeline.chaseAdvance(takeMs),
    resolveTimelineFrame: (takeMs) => timeline.resolveFrameAt(takeMs, true),
    restoreTimelineMusic: (music) => {
      expectedMusic.current = music as MusicRef;
      replayMusicClock.current = performance.now();
      restoreReplayMusic(music as MusicRef, 0);
    },
    restoreTimelineScreen: (screen) => {
      stopLiveWallRef.current();
      replayScreen.current = screen as ScreenRef;
      replayScreenClock.current = performance.now();
      engineRef.current?.restoreScreenTransport(true, screen.offsetSeconds ?? 0);
    },
    isAudioPlaying: () => Boolean(audioEngineRef.current?.getStatus().playing),
    pauseAudio: () => { audioEngineRef.current?.pausePlayback(); },
    resumeAudio: () => { audioEngineRef.current?.togglePlayPause(); },
    stopAudio: () => {
      cancelDemoLoads();
      audioEngineRef.current?.stopAll();
    },
    isScreenVideoPlaying: () => {
      const s = readScreen();
      return s.kind === 'video' && s.playing;
    },
    setScreenPlaying: (playing) => { engineRef.current?.restoreScreenTransport(playing); },
    setWallClock: (posMs, running, endMs) => wallClock.set(posMs, running, endMs),
    getWallClockPos: () => wallClock.position(),
    clearReplayBumps,
    isAudioClockMaster: isLtcAudioMaster,
  });

  const stopDeskPlayback = () => {
    cancelDemoLoads();
    setFollow(null);
    followInitiatedByAiRef.current = false;
    // Disarm Auto-LD unconditionally even when no recorded take is running so stopping demo
    // playback never enters the automatic cue-cycling branch (Codex review-04 R4).
    directorArmed.current = false;
    if (autoDirRef.current) {
      engineRef.current?.releaseDirector(true);
      autoDirRef.current = false;
      setShowState(s => (s.autoDirector ? { ...s, autoDirector: false } : s));
    }
    stopTakeTransport();
    replaying.current = false;
    wallClock.set(timelineRef.current.playhead(), false);
    beatGridAbortRef.current?.abort();
    beatGridAbortRef.current = null;
    setSongSections(SONG_NONE);
    audioEngineRef.current?.stopAll();
    engineRef.current?.restoreScreenTransport(false);
  };

  const showControl = useShowControl({
    getCues: () => cuesRef.current,
    getActiveCueId: () => activeCueIdRef.current,
    getTakePlayheadMs: () => timeline.playhead(),
    isTakePlaying: () => timeline.mode === 'playing',
    onModeReset: (nextMode) => {
      apcRearm.current();
      cancelDemoLoads();
      cancelCuePreview();
      clockModeRef.current = nextMode;
      chaseHeldMediaRef.current = { audio: false, screen: false };
      setFollow(null);
      clearAllBumps();
      // Unconditionally clear chase/replay state & freeze wallClock when switching modes (H3).
      if (timeline.isPlaying()) {
        timeline.stop();
      }
      timeline.resetChase();
      replaying.current = false;
      wallClock.set(timeline.playhead(), false);
      if (nextMode !== 'master' && autoDirRef.current) {
        engineRef.current?.releaseDirector(true);
        autoDirRef.current = false;
        setShowState((s) => (s.autoDirector ? { ...s, autoDirector: false } : s));
      }
    },
    onTriggerCue: (cue) => {
      setFollow(null);
      triggerCue(cue, false, 'osc');
    },
    onNextCue: () => {
      const list = cuesRef.current;
      if (!list.length) return;
      const idx = list.findIndex((c) => c.id === activeCueIdRef.current);
      const next = list[idx + 1] ?? list[0];
      if (next) {
        setFollow(null);
        triggerCue(next, false, 'osc');
      }
    },
    onPrevCue: () => {
      const list = cuesRef.current;
      if (!list.length) return;
      const idx = list.findIndex((c) => c.id === activeCueIdRef.current);
      const prev = list[idx > 0 ? idx - 1 : list.length - 1];
      if (prev) {
        setFollow(null);
        triggerCue(prev, false, 'osc');
      }
    },
    onResetCue: () => {
      if (cuesRef.current[0]) {
        setFollow(null);
        triggerCue(cuesRef.current[0], false, 'osc');
      }
    },
    onStopPlayback: () => {
      stopDeskPlayback();
    },
    onResumePlayback: () => {
      if (audioEngineRef.current && !audioEngineRef.current.getStatus().playing) {
        audioEngineRef.current.togglePlayPause();
      }
    },
    onSetBlackout: applyOperatorBlackout,
    onSetMaster: (value) => {
      if (!capabilitiesRef.current.edit) return;
      const clamped = Math.max(0, Math.min(1, value));
      const changed = Math.abs(showStateRef.current.masterDimmer - clamped) > 1e-6;
      previewRig();
      setCueModified(true);
      editDeskLook((s) => ({ ...s, masterDimmer: clamped }), changed);
    },
    onSetBump: (key, active, sourceId) => {
      setSourceBump(sourceId ?? 'osc:default', 'remote', key, active);
    },
    onClearBumpSource: (prefix) => {
      clearSourceBumps(prefix);
    },
    onTempoTap: handleTapTempo,
    onTempoSetBpm: (raw) => {
      const folded = foldBpm(raw);
      if (folded !== null) applyDeskBpm(folded);
    },
    onTempoHalf: handleHalfTime,
    onTempoDouble: handleDoubleTime,
    onSetAudioReactive: (active) => {
      if (!capabilitiesRef.current.edit) return;
      if (showStateRef.current.audioReactive === active) return;
      previewRig();
      setCueModified(true);
      editDeskLook((s) => (s.audioReactive === active ? s : { ...s, audioReactive: active }));
    },
    onSetAudioMappingAmount: (mappingId, amount) => {
      if (!capabilitiesRef.current.edit) return;
      const curList = showStateRef.current.audioMap?.mappings;
      if (!curList) return;
      const existing = curList.find((m) => m.id === mappingId);
      if (!existing) return;
      const min = allowsNegativeAmount(existing.target.group, existing.target.param) ? -1 : 0;
      const clamped = Math.max(min, Math.min(1, amount));
      if (Math.abs(existing.amount - clamped) < 1e-6 && !pendingOscAmountsRef.current.has(mappingId)) return;
      pendingOscAmountsRef.current.set(mappingId, clamped);
      if (oscAmountRafRef.current !== null) return;
      oscAmountRafRef.current = requestAnimationFrame(() => {
        oscAmountRafRef.current = null;
        if (!capabilitiesRef.current.edit || pendingOscAmountsRef.current.size === 0) {
          pendingOscAmountsRef.current.clear();
          return;
        }
        const batch = new Map(pendingOscAmountsRef.current);
        pendingOscAmountsRef.current.clear();
        const latestList = showStateRef.current.audioMap?.mappings;
        if (!latestList) return;
        let changed = false;
        const nextMappings = latestList.map((m) => {
          const rawNext = batch.get(m.id);
          if (rawNext === undefined) return m;
          const mMin = allowsNegativeAmount(m.target.group, m.target.param) ? -1 : 0;
          const nextClamped = Math.max(mMin, Math.min(1, rawNext));
          if (Math.abs(m.amount - nextClamped) < 1e-6) return m;
          changed = true;
          return { ...m, amount: nextClamped };
        });
        if (!changed) return;
        previewRig();
        setCueModified(true);
        editDeskLook((s) => (s.audioMap ? { ...s, audioMap: { mappings: nextMappings } } : s));
      });
    },
    onChaseSeek: chaseTransportHandlers.onChaseSeek,
    onChaseAdvance: chaseTransportHandlers.onChaseAdvance,
    onChaseHold: chaseTransportHandlers.onChaseHold,
    onChaseStop: chaseTransportHandlers.onChaseStop,
    onUpdateTakeMeta: (meta) => {
      if (!capabilitiesRef.current.edit) return;
      const update = () => {
        takeMetaExplicitRef.current = true;
        timeline.setMetadata(meta);
      };
      const take = timeline.read();
      if (timeline.isRecording() || !take) update();
      else if (take.frameRate !== meta.frameRate || take.timecodeOffsetMs !== meta.timecodeOffsetMs) {
        applyDocumentEdit('Take timecode changed', update, { takeOnly: true });
      }
    },
    onToast: showToast,
  }, capabilities.showControl, aiBridgeSuspendOutbound || captureInterlockActive);
  const showControlRef = useRef(showControl);
  showControlRef.current = showControl;
  clockModeRef.current = showControl.clockMode;

  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  // Some local authoring paths (media, mixer and desk focus) do not create D2 history entries.
  // Observe committed values as well so a nonmodal remote review fences those edits too.
  const mvrEditInputs = useRef<readonly unknown[] | undefined>(undefined);
  useLayoutEffect(() => {
    const inputs = [rig, studioStage, studioCrowd, cues, timeline.timeline, interchangeRef.current,
      activeBundleSelection.current, showState, screen, expectedMusic.current, linkedVersion, ildaClip,
      captureVideoPosition, volume, activeCamera, activeCueId];
    if (!viewerMode && mvrEditInputs.current && inputs.some((value, index) => value !== mvrEditInputs.current?.[index])) {
      markMvrEdit();
    }
    mvrEditInputs.current = inputs;
  });

  // Send optional OSC state feedback whenever active cue, BPM, or clock mode changes.
  useEffect(() => {
    if (!capabilities.showControl) return;
    const activeCue = cues.find((c) => c.id === activeCueId);
    showControl.sendFeedback({
      cue: activeCue ? activeCue.name : '',
      bpm: showState.bpm,
      clock: showControl.clockMode,
    });
  }, [capabilities.showControl, activeCueId, cues, showState.bpm, showControl.clockMode, showControl.sendFeedback]);

  const tempoProps: TempoControlProps = useMemo(() => ({
    trackLocked: audioEngineRef.current?.isDemoTrackActive() ?? false,
    hasAudio: audioDiscrete.source !== 'none',
    canHalfTime: halfTimeBpm(showState.bpm) !== null,
    canDoubleTime: doubleTimeBpm(showState.bpm) !== null,
    onTapTempo: () => handleTapTempo(),
    onHalfTime: handleHalfTime,
    onDoubleTime: handleDoubleTime,
    beatGridStatus,
    onNudgeGrid: handleNudgeGrid,
    onSetDownbeat: handleSetDownbeat,
    liveBpmStatus,
    followLiveBpm,
    onToggleFollowLiveBpm: handleToggleFollowLiveBpm,
  }), [
    showState.bpm,
    audioDiscrete,
    handleTapTempo,
    handleHalfTime,
    handleDoubleTime,
    beatGridStatus,
    handleNudgeGrid,
    handleSetDownbeat,
    liveBpmStatus,
    followLiveBpm,
    handleToggleFollowLiveBpm,
  ]);

  // Mount Three.js StageEngine + AudioEngine once
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const audio = new AudioEngine(status => {
      live.audio.set({ ...EMPTY_AUDIO, ...status });
      setAudioDiscrete({ ...INITIAL_DISCRETE_AUDIO, source: status.source, playing: status.playing });
    });
    audio.setOnDemoTrackEnded(() => {
      triggerConcertAutoAdvanceRef.current();
    });
    audioEngineRef.current = audio;
    const query = new URLSearchParams(window.location.search);
    const probe = query.has('probe');
    const loadCrowdPoses = !probe || !query.has('look-sheet') || query.has('posed-crowd');
    let framePlaybackTime: number | null = null;
    let renderedPlaybackTime: number | null = null;
    let frameMusicBeat: number | null = null;
    let idleMetrics: AudioMetrics | undefined;
    let crowdPoses: 'unrequested' | 'loading' | 'ready' | 'settled' = loadCrowdPoses ? 'unrequested' : 'settled';

    let engine: StageEngine;
    try {
      engine = new StageEngine(
        container,
        rig,
        showState,
        (dt) => {
          const metrics = audio.getMetrics(dt);
          if (probe) framePlaybackTime = audio.isSeeking() ? null : audio.getPlaybackMs() / 1000;
          if (probe) frameMusicBeat = metrics.musicClock?.beat ?? null;
          return metrics;
        },
        (metrics, curFps) => {
          live.fps.set(curFps);
          if (metrics.playing || !idleMetrics || idleMetrics.source !== metrics.source ||
            idleMetrics.trackName !== metrics.trackName || idleMetrics.demo?.step !== metrics.demo?.step ||
            idleMetrics.demo?.beforeDownbeat !== metrics.demo?.beforeDownbeat ||
            idleMetrics.demo?.finished !== metrics.demo?.finished) {
            live.audio.set({ ...metrics, spectrum: new Float32Array(metrics.spectrum) });
          }
          idleMetrics = metrics.playing ? undefined : metrics;
          const openingBeforeDownbeat = !!metrics.demo?.beforeDownbeat;
          const openingBlack = isDemoOpeningBlack(metrics.demo, rigRef.current);
          const openingBar = openingBlack && !openingBeforeDownbeat ? Math.min(metrics.demo!.bar + 1, metrics.demo!.openingBlackoutBars) : undefined;
          const openingTotalBars = openingBlack && !openingBeforeDownbeat ? metrics.demo!.openingBlackoutBars : undefined;
          setAudioDiscrete(prev =>
            prev.source === metrics.source && prev.playing === metrics.playing &&
            prev.openingBlack === openingBlack && prev.openingBar === openingBar &&
            prev.openingTotalBars === openingTotalBars && prev.openingBeforeDownbeat === openingBeforeDownbeat
              ? prev
              : { source: metrics.source, playing: metrics.playing, openingBlack, openingBar, openingTotalBars, openingBeforeDownbeat }
          );
          publishDmxMonitor(engine);
          const modSnap = engine.getAudioModulationSnapshot();
          if (modSnap.active || live.audioMod.get().active) {
            live.audioMod.set(modSnap);
          }
          // Detroit 7-Act Concert prefetch & auto-advance stays active even if the user manually
          // triggers cues or adjusts desk lighting (never gated on directorArmed / Auto-LD).
          const activeActIdx = concertActIndexRef.current;
          if (
            metrics.demo
            && audioEngineRef.current?.isDemoTrackActive()
            && activeActIdx !== null
            && concertAutoAdvanceRef.current
            && activeActIdx + 1 < DETROIT_CONCERT_ACTS.length
            && !replaying.current
            && capabilitiesRef.current.edit
            && timelineRef.current.mode === 'idle'
            && !designerOpenRef.current
          ) {
            const position = metrics.demo;
            const nearEnd = position.sectionId === 'finale' || position.sectionId === 'outro'
              || position.bar >= Math.max(0, position.totalBars - 12);
            if (nearEnd) prefetchConcertActRef.current(activeActIdx + 1);
            if (position.finished) {
              triggerConcertAutoAdvanceRef.current(activeActIdx);
            }
          }
          if (replaying.current || !directorArmed.current || !allows(clockModeRef.current, 'autoLD', 'auto_ld')) return;
          if (metrics.demo) {
            const position = metrics.demo;
            const tick = position.beforeDownbeat ? -2 : Math.floor(position.step / 2);
            if (autoDirRef.current && (metrics.playing || position.finished) && tick !== lastDemoTick.current) {
              updateDemoCamera(position, engine);
              lastDemoTick.current = tick;
              setActiveCueId(null);
              setShowState(s => s.autoDirector ? applyDemoLighting(s, position, rigRef.current) : s);
            }
          } else if (autoDirRef.current && cuesRef.current.length > 0) {
            const now = performance.now();
            const intervalMs = metrics.playing ? 7500 : 6500;
            if (now - lastAutoSwitchRef.current > intervalMs && (!metrics.playing || metrics.beat || now - lastAutoSwitchRef.current > intervalMs + 2000)) {
              lastAutoSwitchRef.current = now;
              autoCueIndexRef.current = (autoCueIndexRef.current + 1) % cuesRef.current.length;
              const cue = cuesRef.current[autoCueIndexRef.current];
              const keepOptics = isEasyStageRig(rigRef.current) && !cue.state.concertOptics && showStateRef.current.concertOptics;
              triggerCue(keepOptics ? { ...cue, state: { ...cue.state, concertOptics: showStateRef.current.concertOptics } } : cue, true);
            }
          }
        },
        (m) => {
          if (qualityStateRef.current.autoLevel === 'cinematic' && qualityStateRef.current.preset === 'auto' && isAutoQuietNotice(m)) return;
          showToast(m);
        },
        {
          renderSettings: renderSettingsRef.current,
          qualityPresentation: resolvedQualityRef.current.presentation,
          cinematicFlags: resolvedQualityRef.current.cinematic,
          fullRateStrobePreview: effectiveFullRateStrobeRef.current,
          prefersReducedMotion,
          operatorBlackout: capabilitiesRef.current.edit && operatorBlackoutRef.current,
          stage: studioStage,
          crowd: studioCrowd,
          onPreviewRig: () => setHasPreviewedRig(true),
          onManualOrbit: takeManualCamera,
          onScreenPlayingChange: setScreenPlaying,
          onDetailedHumanDisplay: setDetailedHumanDisplay,
          onFrameRendered: crowd => {
            // Import after the preview draws. Apply on the next eligible live frame so
            // the completed import cannot change a replacement or offline venue.
            if (crowd && crowdPoses !== 'settled' && engine.getCrowdPresentation() === 'library' &&
              rigRef.current.venue !== 'theatre' && timelineRef.current.mode === 'idle' &&
              !captureRecordingActiveRef.current && !captureInterlockRef.current &&
              !liveDmxRef.current.hasOutputActivity()) {
              if (crowdPoses === 'unrequested') {
                crowdPoses = 'loading';
                void crowd.preloadConcertCrowd().then(
                  module => { crowdPoses = module ? 'ready' : 'settled'; },
                  () => { crowdPoses = 'settled'; },
                );
              } else if (crowdPoses === 'ready' && !gizmoModeRef.current && !engine.previewSpotlightState()) {
                crowdPoses = 'settled';
                void engine.setCrowdPresentation('posed');
              }
            }
            if (probe) renderedPlaybackTime = framePlaybackTime;
            if (timelineRef.current.isPlaying() || timelineRef.current.isRecording()) {
              try {
                timelineRef.current.tick();
              } catch (err) {
                console.error('StageForge timeline tick error:', err);
              }
            }
            const director = cameraDirectorRef.current;
            if (director?.isEnabled()) {
              const playing = timelineRef.current.isPlaying();
              if (playing || director.isAnimating()) {
                const bindings = directorBindingsRef.current;
                if (bindings) {
                  const showScratch = directorShowRef.current;
                  showScratch.cameraShots = cameraShotsRef.current;
                  showScratch.timeline = timelineRef.current.read();
                  showScratch.cues = cuesRef.current;
                  const optsScratch = directorTickOptsRef.current;
                  optsScratch.useTimeline = playing;
                  optsScratch.timelineMs = playing ? timelineRef.current.playhead() : 0;
                  optsScratch.nowMs = performance.now();
                  director.tick(bindings, showScratch, optsScratch);
                }
              }
            }
          },
          measureRuntime: {
            buildMeasureSnapshot,
            buildSceneRaySurfaces,
            castRayToScene,
            computeReachMap,
            evaluateLaserZones,
            MeasureOverlay3D,
            loadLuxRuntime: () => Promise.all([
              import('./data/luxOverlay'),
              import('./engine/luxOverlayView'),
            ]).then(([lux, view]) => ({
              buildLuxOccluders: lux.buildLuxOccluders,
              buildLuxReceiverGrid: lux.buildLuxReceiverGrid,
              emptyLuxOverlaySummary: view.emptyLuxOverlaySummary,
              LuxOverlayView: view.LuxOverlayView,
            })),
          },
          framePacingBypass: () => {
            if (liveDmxRef.current.isLive) return 'physical-output';
            if (timelineRef.current.isRecording()) return 'recording';
            if (captureRecordingActiveRef.current) return 'capture';
            if (replaying.current || timelineRef.current.isPlaying()) return 'replay';
            if (cameraDirectorRef.current?.isAnimating()) return 'replay';
            if (preflightOpenRef.current) return 'preflight';
          },
          onContextLossChange: (lost) => {
            setWebglContextLost(lost);
            if (lost) {
              clearAllBumps();
              void liveDmxRef.current.emergencyStopOnFault('Output stopped: graphics context lost');
              const quality = qualityStateRef.current;
              if (quality.autoLevel === 'cinematic') {
                autoQualityLostRef.current?.(quality.preset === 'auto' && document.visibilityState === 'visible');
              }
            } else {
              // Never go straight back to the level that may have caused it.
              if (qualityStateRef.current.autoLevel === 'cinematic') applyAutoLevel('balanced');
              showToast('Graphics context restored');
            }
          },
          runtime: (() => {
            const rt = createStudioEngineRuntime({
              onPostPipelineCreated: (pipeline) => {
                studioPostRef.current = pipeline;
              },
            });
            studioRuntimeRef.current = rt;
            return rt;
          })(),
        },
      );
    } catch (error) {
      audio.dispose();
      audioEngineRef.current = null;
      throw error;
    }
    if (probe && query.has('look-sheet')) engine.setPreviewFramesPausedForTest(true);
    engineRef.current = engine;
    engine.spectacleShowClock = { get current() { return easySkyClockRef.current ?? timelineRef.current; } };
    engine.spectacleCues = cuesRef;
    const rawDirectorBindings = engine.getCaptureBindings();
    directorBindingsRef.current = {
      perspectiveCamera: rawDirectorBindings.perspectiveCamera,
      perspectiveControls: rawDirectorBindings.perspectiveControls,
      getViewMode: rawDirectorBindings.getViewMode,
      setViewMode: (mode) => {
        setViewMode(mode);
        rawDirectorBindings.setViewMode(mode);
      },
      setPose: rawDirectorBindings.setPose,
      isLocked: rawDirectorBindings.isLocked,
    };
    const viewportNav = createViewportNav3d(container, engine);
    viewportNavRef.current = viewportNav;
    engine.setUserModelBytesResolver(digest => activeBundleAssets.current?.readByDigest('venue-prop-glb', digest));
    engine.setAvMediaResolver(resolveAvMedia);
    engine.setAvProjectorOverlayAllowed(!viewerModeRef.current);
    engine.setAvLiveStopCallback(() => stopAllAvLiveRef.current());
    engine.setGdtfPersonalities(gdtfBindings, fixtureSpecs);
    if (typeof window.stageforgeDesktop?.artNetInput === 'function') engine.setArtNetPreview(artNetInput.preview);
    engine.setPsnPreview(psnInput.preview);
    engine.setBumpState(liveBumpRef.current);
    if (isWebXrPageInterlocked()) engine.setWebXrPhysicalOutputInterlock(true);
    // Apply initial safety and overlay bindings immediately after engine construction.
    engine.setLayerView(currentLayerView.current);
    engine.setCrowdCastMode(crowdCastModeRef.current);
    engine.setInhibitedLasers(effectiveInhibitedLasersRef.current);
    engine.setMeasureOverlay(measureOptionsRef.current, preflightLoads);
    engine.setLiveSafetyMonitor(liveDmxRef.current.isLive);
    // Read-only probe for browser tests: `?probe` exposes each head's beam axis & render metrics.
    if (probe) (window as unknown as { stageforgeProbe?: unknown }).stageforgeProbe = {
      linkedViewDiagnostics: () => engine.linkedViewDiagnostics(splitOpenRef.current),
      gizmoDiagnostics: () => engine.gizmoDiagnostics(),
      mvrXchangeDiagnostics: () => {
        const { proposal } = remoteMvrRef.current ?? {};
        const { phase, port, offers } = mvrXchange.store.get();
        const showId = mvrShowIdRef.current;
        const localDocumentRevision = mvrRevision.current;
        return structuredClone({ phase, port, offers, showId, localDocumentRevision, proposal: proposal && {
          proposalId: proposal.proposalId, showId: proposal.showId, localDocumentRevision: proposal.localDocumentRevision,
          peerSessionId: proposal.peerSessionId, commitUuid: proposal.commitUuid, fileName: proposal.fileName,
          comment: proposal.comment, fileSize: proposal.fileSize, digestSha256: proposal.digestSha256,
          stale: proposal.showId !== showId || proposal.localDocumentRevision !== localDocumentRevision,
        } });
      },
      psnTrackingDiagnostics: () => {
        const diagnostics = psnInput.preview.diagnostics(performance.now());
        return { ...diagnostics, ...engine.psnPropTransforms(diagnostics.propId) };
      },
      beamAxes: () => engine.beamAxes(),
      layerVisibility: () => engine.layerVisibilityForTest(),
      crowdLightSources: () => engine.crowdLightSourcesForTest(),
      motorizedPodHeights: () => engine.motorizedPodHeightsForTest(),
      beamFrusta: () => engine.beamFrustaForTest(),
      beamPrisms: () => engine.beamPrismsForTest(),
      sightlines: () => engine.sightlineDiagnostics(),
      beamLevels: () => engine.beamLevelsForTest(),
      trussPositions: () => engine.trussPositions(),
      showcaseVisuals: () => engine.showcaseVisualsForTest(),
      laserPreviewColors: () => engine.laserPreviewColorsForTest(),
      ...(import.meta.env.DEV && {
        spotlightPickPoints: () => engine.previewSpotlightPickPoints(),
        spotlightProjectPoint: (x: number, y: number, z: number) => engine.projectPreviewSpotlightPoint(x, y, z),
      }),
      blinderLensPixels: () => engine.blinderPreviewPixelsForTest().lenses,
      blinderPreviewPixels: () => engine.blinderPreviewPixelsForTest(true),
      poolFrusta: () => engine.poolFrustaForTest(),
      measureSnapshot: () => engine.getMeasureSnapshot(false),
      luxOverlay: () => engine.getLuxOverlaySummary(),
      sampleLuxAtWorldPoint: (point: { x: number; y: number; z: number }) => engine.sampleLuxAtWorldPoint(point),
      centerOfGravity: () => engine.centerOfGravity(),
      preflightReport: () => preflightRef.current?.(),
      preflightEvaluationCount: () => preflightEvaluationCount.current,
      audioModulation: () => engine.getAudioModulationSnapshot(),
      fixtureParams: (group?: AudioTargetGroup) => engine.getFixtureParams(group),
      dmxSnapshot: () => ({ u1: Array.from(engine.dmxUniverse1), u2: Array.from(engine.dmxUniverse2) }),
      patchOccupancy: (context: 'authored' | 'resolved' = 'authored') => ({
        context,
        units: context === 'resolved'
          ? engine.resolvedPatchForTest()
          : buildDmxPatch(rigRef.current).units.map((unit) => ({ ...unit, scope: [...unit.scope] })),
      }),
      ...(import.meta.env.DEV && { simulatedDmxSnapshot: () => Object.fromEntries(
        Object.entries(engine.copyExtendedSimDmx()).map(([universe, bytes]) => [universe, Array.from(bytes)]),
      ) }),
      physicalDmxSnapshot: () => ({ u1: Array.from(engine.physicalDmxU1), u2: Array.from(engine.physicalDmxU2) }),
      gdtfPersonalityDiagnostics: () => ({
        parseCount: gdtfPlayback.parseCount,
        units: engine.gdtfPersonalityDiagnostics().units.map(unit => ({ ...unit, digest: unit.digest ?? gdtfPlayback.digest(unit.spec) })),
      }),
      ...(import.meta.env.DEV && { serialDmxSnapshot: () => ({ u1: Array.from(engine.serialPhysicalDmxU1), u2: Array.from(engine.serialPhysicalDmxU2) }) }),
      cuePreview: () => engine.getCuePreviewLevels(),
      lightClockOffsetMs: () => engine.getLightClockOffsetMs(),
      lightingBeat: () => engine.lightingBeatForTest(),
      beatGrid: () => audio.getBeatGrid(),
      songMap: () => audio.getDetectedSongMap(),
      audioPlaybackTime: () => (audioEngineRef.current?.getPlaybackMs() ?? 0) / 1000,
      renderedPlaybackTime: () => renderedPlaybackTime,
      previewTiming: () => ({ controlTime: framePlaybackTime, renderedTime: renderedPlaybackTime, musicBeat: frameMusicBeat }),
      demoPosition: () => live.audio.get().demo ?? null,
      demoTrackAvailable: () => demoTrackProbeRef.current?.available?.map ?? null,
      seekTrack: (seconds: number) => handleSeekTrackRef.current(seconds),
      jumpDemoSection: (delta: -1 | 1) => handleJumpDemoSectionRef.current(delta),
      screens: () => engine.screenDiagnostics(),
      avMappings: () => engine.getAvHost()?.diagnostics() ?? [],
      avProjectors: () => engine.getAvHost()?.projectorSnapshot() ?? null,
      avProjectorOverlayVisible: () => engine.getAvHost()?.getOverlayGroup().visible ?? false,
      avCameraFrustums: () => engine.getAvHost()?.frustumSnapshot() ?? null,
      avCameraPip: () => engine.getAvHost()?.pipDiagnostics() ?? null,
      avLiveCapture: () => avLiveManagerRef.current?.getSnapshot() ?? { activeCount: 0, openingMappingId: null, sessions: [] },
      bundleAssetsDiagnostics: () => ({
        ...bundleAssetStore.diagnostics(),
        activeAssets: activeBundleAssets.current?.entries ?? [],
        suspendedAssets: deskSnapshotRef.current?.bundleAssets?.entries ?? [],
        gpuHandles: engine.linkedMediaTextureCount(),
        objectUrls: mediaUrls.current.size + retiredMediaUrls.current.size,
        viewer: viewerModeRef.current,
        userModels: engine.userModelDiagnostics(),
        userModelStatus: engine.userModelLoadStatus(),
      }),
      setSecondaryScreenStates: (states: Readonly<Record<string, SecondaryScreenState>>) =>
        engine.syncSecondaryScreens(states),
      primaryScreen: () => engine.screenTransport(),
      mainWallPlacement: () => ledPlacement(rigRef.current),
      liveScreen: () => engine.liveScreenTransport(),
      ...(import.meta.env.DEV && {
        captureAiFrame: () => engine.captureJpeg({ maxWidth: 320 }),
        captureAiSnapshot: () => aiSnapshotProbeRef.current?.capture(),
        restoreAiSnapshot: (snapshot: AiRevertSnapshot) => aiSnapshotProbeRef.current?.restore(snapshot),
      }),
      setPreviewFramesPaused: (paused: boolean) => engine.setPreviewFramesPausedForTest(paused),
      setPrimaryScreenTransport: (playing: boolean, offsetSeconds?: number) =>
        engine.restoreScreenTransport(playing, offsetSeconds),
      hangs: () => engine.hangDiagnostics(),
      crowd: () => engine.crowdDiagnostics(),
      crowdDance: () => engine.crowdDanceForTest(),
      allowDetailedHumansOnSoftware: (allow: boolean) => engine.allowDetailedHumansOnSoftwareForTest(allow),
      detailedHumanMatrices: () => engine.detailedHumanMatricesForTest(),
      renderStats: () => engine.renderStats(),
      missingExportRoles: () => engine.missingExportRolesForTest(),
      graphicsProbe: () => ({
        ...engine.getRenderDiagnostics(),
        quality: {
          preset: qualityStateRef.current.preset,
          effectivePreset: resolvedQualityRef.current.effectivePreset,
          migratedFromLegacy: qualityStateRef.current.migratedFromLegacy,
          showBalancedOffer: shouldOfferBalancedUpgrade(qualityStateRef.current, renderTier),
          presentation: { ...resolvedQualityRef.current.presentation },
          cinematic: { ...resolvedQualityRef.current.cinematic },
        },
      }),
      measureFrames: async (options?: { warmupFrames?: number; sampleFrames?: number; gpu?: boolean }) => {
        const deferredCheckpoint = sessionTimerRef.current !== undefined;
        if (deferredCheckpoint) {
          clearSessionTimer();
        }
        try {
          if (sessionSaveLoopPromiseRef.current) {
            await sessionSaveLoopPromiseRef.current;
          }
          return await engine.measureFrames(options);
        } finally {
          if (
            deferredCheckpoint
            && engineRef.current === engine
            && fileDirtyRef.current
            && capabilitiesRef.current.edit
            && !viewerModeRef.current
          ) {
            scheduleSessionCheckpointRef.current();
          }
        }
      },
      setRenderSettings: (patch: Partial<RenderSettings>) => updateRenderSettings(patch, false),
      setQualityPreset: (preset: QualityPreset, persist = false) => handleSelectQualityPreset(preset, persist),
      setPrefersReducedMotion: (enabled: boolean) => applyPrefersReducedMotion(Boolean(enabled)),
      setFullRateStrobePreview: (enabled: boolean) => {
        const nextOptIn = Boolean(enabled) && !captureInterlockRef.current;
        setFullRateStrobeOptIn(nextOptIn);
        const eff = resolveEffectiveFullRateStrobe({
          userOptIn: nextOptIn,
          prefersReducedMotion: typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
            : false,
          xrPresenting: isWebXrPageInterlocked() || webXrBlocksPhysicalOutput(webXrPhaseRef.current) || captureInterlockRef.current,
          viewerMode: viewerModeRef.current,
        });
        effectiveFullRateStrobeRef.current = eff;
        engine.setFullRateStrobePreview(eff);
      },
      getFullRateStrobePreview: () => engine.getFullRateStrobePreview(),
      openCapture: () => {
        setCaptureStart(null);
        setCaptureOpen(true);
      },
      captureInterlockActive: () => captureInterlockRef.current,
      getCameraShotPose: () => {
        const b = engine.getCaptureBindings();
        const ortho = b.getOrthoView();
        const cam = ortho?.camera ?? b.perspectiveCamera;
        const target = (ortho?.controls ?? b.perspectiveControls).target;
        return {
          position: [cam.position.x, cam.position.y, cam.position.z],
          target: [target.x, target.y, target.z],
          fov: b.perspectiveCamera.fov,
          projection: ortho ? 'orthographic' : 'perspective',
          viewMode: ortho ? b.getViewMode() : 'perspective',
          zoom: cam.zoom,
        };
      },
      setCaptureViewMode: (mode: LinkedViewMode) => {
        setViewMode(mode);
        engine.setViewMode(mode);
      },
      setOrthoZoomForTest: (zoom: number) => {
        const ortho = engine.getCaptureBindings().getOrthoView();
        if (ortho) {
          ortho.camera.zoom = zoom;
          ortho.camera.updateProjectionMatrix();
        }
      },
      dmxArmAttempt: () => liveDmxRef.current.arm(),
      showControlOutboundTx: () => ({
        midiMtcTxEnabled: showControlRef.current.runtime.midiMtcTxEnabled,
        artnetTcTxEnabled: showControlRef.current.runtime.artnetTcTxEnabled,
        oscTxActive: showControlRef.current.runtime.oscTxActive,
      }),
      setMidiMtcTxEnabled: (enabled: boolean) => showControlRef.current.setMidiMtcTxEnabled(enabled),
      setOscWsFeedbackEnabled: (enabled: boolean) => showControlRef.current.setOscWsFeedbackEnabled(enabled),
      resetParticles: (seed?: number) => engine.resetParticles(seed),
      stepAndReadLuminance: (dtMs: number, audioFrame?: AudioMetrics, elapsedMs?: number) =>
        engine.stepAndReadLuminance(dtMs, import.meta.env.DEV ? audioFrame : undefined, elapsedMs),
      patchShowState: (patch: Partial<ShowState>) => {
        const prev = showStateRef.current;
        const next: ShowState = {
          ...prev,
          ...patch,
          laser: patch.laser ? { ...prev.laser, ...patch.laser } : prev.laser,
          led: patch.led ? { ...prev.led, ...patch.led } : prev.led,
          atmo: patch.atmo ? { ...prev.atmo, ...patch.atmo } : prev.atmo,
          motors: patch.motors ? { ...prev.motors, ...patch.motors } : prev.motors,
        };
        showStateRef.current = next;
        engine.setShowState(next);
        setShowState(next);
      },
      setProbeBump: (patch: Partial<BumpState>) => {
        engine.setBumpState({
          blinder: Boolean(patch.blinder),
          strobe: Boolean(patch.strobe),
          co2: Boolean(patch.co2),
          smoke: Boolean(patch.smoke),
          laser: Boolean(patch.laser),
          motorDrop: Boolean(patch.motorDrop),
        });
      },
      loadIldaClip: (clip: IldaClip | null) => engine.setIldaClip(clip),
      rig: () => structuredClone(rigRef.current),
      capabilities: () => ({ ...capabilitiesRef.current }),
      viewerMode: () => viewerModeRef.current,
      activeCueId: () => activeCueIdRef.current,
      camera: () => activeCameraRef.current,
      audioMap: () => structuredClone(showStateRef.current.audioMap),
      concertOptics: () => structuredClone(showStateRef.current.concertOptics),
      laserProjectorSettings: () => structuredClone(showStateRef.current.laser.projectors),
      showStateSummary: () => ({
        blackout: isBlackout(),
        authoredBlackout: showStateRef.current.blackout,
        operatorBlackout: capabilitiesRef.current.edit && operatorBlackoutRef.current,
        masterDimmer: showStateRef.current.masterDimmer,
        bpm: showStateRef.current.bpm,
        primaryColor: showStateRef.current.primaryColor,
        accentColor: showStateRef.current.accentColor,
        beamIntensity: showStateRef.current.beamIntensity,
        washIntensity: showStateRef.current.washIntensity,
        movementMode: showStateRef.current.movementMode,
        motorMode: showStateRef.current.motors.mode,
        motorSpeed: showStateRef.current.motors.speed,
        tourText: showStateRef.current.led.tourText,
      }),
      autoLightLevels: (step: number) => {
        const res = applyDemoLighting({ ...showStateRef.current, autoDirector: true }, getDemoPosition(step), true);
        return {
          blinderLevel: res.blinderLevel,
          movementSpeed: res.movingGroups?.beam?.movementSpeed ?? res.movementSpeed,
          co2Active: res.atmo.co2Active,
        };
      },
      takeState: () => {
        const tl = timelineRef.current;
        const durationMs = Math.max(tl.timeline?.durationMs ?? 0, nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0);
        return { mode: tl.mode, timeMs: tl.playhead(), durationMs };
      },
      dmxLive: () => liveDmxRef.current.isLive,
      dmxArmed: () => liveDmxRef.current.armed,
      authoredDocument: () => structuredClone({
        stage: nativeStage.current, cues: cuesRef.current, timeline: timelineRef.current.read(),
        interchange: interchangeRef.current, cameraShots: cameraShotsRef.current, cableBook: cableBookRef.current,
      }),
      cameraTrackState: () => {
        const version = estimateShowFileVersion(...deskShowFileArgs(
          rigRef.current, cuesRef.current, showStateRef.current, activeCueIdRef.current,
          timelineRef.current.read(), undefined, undefined, { camera: activeCameraRef.current, volume: volumeRef.current },
        ));
        return structuredClone({
          shots: cameraShotsRef.current,
          director: cameraDirectorRef.current?.getStatus() ?? { enabled: false, pausedByOrbit: false, activeShotId: null },
          version,
        });
      },
      setDirectorView: (enabled: boolean) => handleToggleDirectorViewRef.current(Boolean(enabled)),
      showControlActive: () => isShowControlBusy(showControlRef.current),
      setBatching: (enabled: boolean, options?: { proxies?: boolean }) => engine.setBatching(enabled, options),
      setGlareEnabled: (enabled: boolean) => engine.setGlareEnabled(enabled),
      setGoboProjection: (enabled: boolean, slot?: number, focusLod?: number) =>
        engine.setGoboProjection(enabled, slot, focusLod),
      setOpticalSceneryPreset: (presetId: import('./engine/opticalScenerySystem').OpticalSceneryPresetId) =>
        engine.setOpticalSceneryPreset(presetId),
      setVenueGroundingEnabled: (enabled: boolean, withTrimSheets?: boolean) =>
        engine.setVenueGroundingEnabled(enabled, withTrimSheets),
      setHeightHazeEnabled: (enabled: boolean) => engine.setHeightHazeEnabled(enabled),
      setBalladPhonesEnabled: (enabled: boolean) => engine.setBalladPhonesEnabled(enabled),
      setMirrorBallEnabled: (enabled: boolean, opts?: { rpm?: number; aerialSparkleFan?: boolean; staticProbe?: boolean }) =>
        engine.setMirrorBallEnabled(enabled, opts),
      preloadVerifiedFixtureCatalog: () => engine.preloadVerifiedFixtureCatalog(),
      preloadPixelFxSystems: () => engine.preloadPixelFxSystems(),
      preloadConfettiSystem: () => engine.preloadConfettiSystem(),
      setCrowdPresentation: (presentation: import('./data/crowdModels').CrowdPresentation) =>
        engine.setCrowdPresentation(presentation),
      setConcertArmLiftOverride: (lift: number | null) => engine.setConcertArmLiftOverride(lift),
      setCameraPose: (pos: [number, number, number], target: [number, number, number]) =>
        engine.setProbeCameraPose(pos, target),
      cameraPose: (preset?: boolean) => engine.getCameraPose(preset),
      renderOfflineFrame: (nowMs: number, audioMetrics: AudioMetrics, dtSec?: number) =>
        engine.renderOfflineFrame(nowMs, audioMetrics, dtSec),
      getOfflineSessionHost: () => engine.getOfflineSessionHost(),
      setFullRateStrobeForTest: (enabled: boolean) => engine.setFullRateStrobePreview(enabled),
      getFullRateStrobeForTest: () => engine.getFullRateStrobePreview(),
      armMockDmxListenerForTest: () => {
        let count = 0;
        engine.setDmxFrameListener(() => { count++; });
        return {
          getCount: () => count,
          clear: () => engine.setDmxFrameListener(undefined),
        };
      },
      loadOfflineAudioKit: () => Promise.all([
        import('./capture/offlineClock'),
        import('./capture/offlineAudio'),
        import('./capture/offlineSession'),
      ]).then(([clock, audio, session]) => ({ clock, audio, session })),
      loadOfflineExportKit: () => Promise.all([
        import('./capture/codecProbe'),
        import('./capture/offlineExport'),
        loadCaptureSession(),
      ]).then(([codecProbe, offlineExport, captureSession]) => ({ codecProbe, offlineExport, captureSession })),
      createOfflineExportHostForTest: (hostOverrides?: Partial<OfflineExportHost>) => createOfflineExportHost(hostOverrides),
      runOfflineExportForTest: async (
        options: OfflineExportOptions,
        hostOverrides?: Partial<OfflineExportHost>,
      ) => {
        const { CaptureSessionCoordinator } = await loadCaptureSession();
        const coord = new CaptureSessionCoordinator(createCaptureInterlock());
        return await coord.runOfflineExport(createOfflineExportHost(hostOverrides), options);
      },
      redrawAndCapture: (options?: Parameters<StageEngine['redrawAndCapture']>[0]) => engine.redrawAndCapture(options),
      rebuildRig: () => engine.forceRebuildCurrentRig(),
      controlLoopHealth: () => engine.getControlLoopHealth(),
      webXr: () => ({ phase: webXrPhaseRef.current, ...engine.webXrDiagnostics() }),
      webXrMenuAction: (action: string) => engine.activateWebXrMenuForTest(action),
      setCrowdPoseFrozen: (frozen: boolean) => engine.setCrowdPoseFrozenForTest(frozen),
      attemptWebXrDmxListener: () => {
        engine.setDmxFrameListener(() => {});
        return engine.webXrDiagnostics();
      },
      disposeWebXrEngineForTest: () => engine.dispose(),
      simulateContextLoss: (lost: boolean) => engine.simulateContextLossForTest(Boolean(lost)),
      concertState: () => ({
        active: concertActIndexRef.current !== null,
        actIndex: concertActIndexRef.current,
        autoAdvance: concertAutoAdvanceRef.current,
        rigVenue: rigRef.current.venue,
        rigName: rigRef.current.name,
      }),
      startConcertAct: (index: number) => startConcertActRef.current(index),
      seekConcertTrack: (seconds: number) => audioEngineRef.current?.seekTrack(seconds),
    };

    return () => {
      webXrRequestGenerationRef.current++;
      const intent = demoPlayRef.current;
      demoPlayRef.current = null;
      intent?.abort.abort();
      intent?.prepared?.cleanup();
      setDemoTrackLoading(false);
      setDemoTrackProgress(null);
      concertPrefetchAbortRef.current?.abort();
      concertPrefetchAbortRef.current = null;
      cancelReplayDemoLoad();
      if (probe) delete (window as unknown as { stageforgeProbe?: unknown }).stageforgeProbe;
      stopLiveWallRef.current();
      viewportNav.dispose();
      viewportNavRef.current = null;
      engine.dispose();
      directorBindingsRef.current = null;
      studioPostRef.current = null;
      audio.setOnDemoTrackEnded(null);
      audio.dispose();
      engineRef.current = null;
      audioEngineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync show state to Three.js engine every change
  useEffect(() => {
    engineRef.current?.setShowState(showState);
  }, [showState]);

  useEffect(() => {
    if (viewerModeRef.current || !capabilitiesRef.current.edit) return;
    const urlConcert = parseConcertUrlParams(window.location.search);
    if (urlConcert.showId !== DETROIT_CONCERT_ID) return;
    void startConcertActRef.current(urlConcert.actIndex, false, true, true);
  }, []);

  const autoQualityLostRef = useRef<((block: boolean) => void) | null>(null);
  // Sprint 97: on a capable desktop Auto steps up to Cinematic, and back to Balanced once if it cannot keep up.
  useEffect(() => {
    if (viewerModeRef.current || !capabilitiesRef.current.edit) return;
    const query = new URLSearchParams(window.location.search);
    const coarsePointer = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (!shouldRunAutoStepUp({
      preset: qualityStateRef.current.preset,
      tier: renderTier,
      coarsePointer,
      automated: Boolean(navigator.webdriver) || query.has('probe'),
      optIn: query.has('autoq'),
    })) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void import('./engine/autoQualityGovernor').then(async ({ startAutoQualityGovernor, createAutoQualityGuard }) => {
      // This small file can arrive before the stage engine exists.
      while (!cancelled && !engineRef.current) await new Promise((resolve) => { setTimeout(resolve, 500); });
      const engine = engineRef.current;
      if (cancelled || !engine) return;
      const guard = createAutoQualityGuard();
      if (guard.blocked()) return;
      const unwatch = guard.watch();
      const stopGovernor = startAutoQualityGovernor({
        engine,
        gpuName: engine.getRenderDiagnostics().debugRenderer ?? '',
        eligible: () => qualityStateRef.current.preset === 'auto'
          && !viewerModeRef.current
          && document.visibilityState === 'visible'
          && !engine.getControlLoopHealth().standby
          && !captureInterlockRef.current
          && !captureRecordingActiveRef.current
          && !liveDmxRef.current.armed
          && !liveDmxRef.current.isLive
          && !liveDmxRef.current.hasOutputActivity()
          && !timelineRef.current.isRecording()
          && !engine.isWebXrSessionActive()
          && !webXrBlocksPhysicalOutput(webXrPhaseRef.current),
        isPlaying: () => Boolean(audioEngineRef.current?.getStatus().playing),
        cinematicReady: () => Boolean(studioPostRef.current?.getCinematicDiagnostics?.().active),
        applyLevel: applyAutoLevel,
        onTrying: guard.trying,
        onSettled: guard.settled,
      });
      autoQualityLostRef.current = (block) => { stopGovernor(); if (block) guard.lost(); else guard.settled(); };
      stop = () => { stopGovernor(); guard.settled(); unwatch(); };
    }).catch(() => { /* lazy chunk failed: stay on Balanced */ });
    return () => { cancelled = true; stop?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const missingScreen = screen.kind !== 'none' && !assets.current.has(screen.kind + ':' + screen.name);
    engineRef.current?.setMissingScreen(missingScreen ? screen.name : null);
  }, [screen, linkedVersion]);

  useEffect(() => {
    if (replaying.current) return;
    if (screen.kind === 'video' && showState.led.enabled && showState.led.visualMode === 'custom') {
      engineRef.current?.restoreScreenTransport(screen.playing, screen.offsetSeconds);
    }
  }, [screen, showState.led.customMediaUrl]);

  // Rebuild 3D rig whenever user edits stage/trusses/fixtures/templates
  useLayoutEffect(() => {
    engineRef.current?.setGdtfPersonalities(gdtfBindings, fixtureSpecs);
  }, [fixtureSpecs, gdtfBindings]);
  const firstRigMount = useRef(true);
  useEffect(() => {
    if (firstRigMount.current) {
      firstRigMount.current = false;
      return;
    }
    const engine = engineRef.current;
    engine?.rebuildRig(rig, studioStage, studioCrowd);
    if (engine && obsoleteWakeRig.current && rig !== obsoleteWakeRig.current) {
      obsoleteWakeRig.current = null;
      engine.previewRig();
    }
    wallClock.refresh();
  }, [rig, studioStage, studioCrowd, wallClock.refresh]);
  // Sync overlays after the rig rebuild so the authored load report and deck geometry match.
  useEffect(() => {
    engineRef.current?.setMeasureOverlay(measureOptions, preflightLoads);
    if (!isMeasureOverlayActive(measureOptions)) live.measure.set(null);
  }, [measureOptions, preflightLoads, live.measure]);
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setLuxOverlayListener(luxActive ? live.lux.set : undefined);
    engine.setLuxOverlayEnabled(luxActive, { phone: luxPhone });
    live.lux.set(luxActive ? engine.getLuxOverlaySummary() : null);
    setLuxCell(null);
  }, [luxActive, luxPhone, live.lux]);
  useEffect(() => { engineRef.current?.setLayerView(layerView); }, [layerView]);
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const mode = linkedDesk ? viewMode : 'perspective';
    engine.setLinkedWorkspaceActive(linkedWorkspaceActive && workspaceLayout !== 'plan');
    engine.setSectionClip(mode, linkedDesk ? section : DEFAULT_SECTION_CLIP_STATE);
    engine.setViewMode(mode);
    engine.setLinkedSelection(linkedWorkspaceActive ? linkedSelection?.target ?? null : null);
  }, [linkedDesk, linkedWorkspaceActive, workspaceLayout, linkedSelection, section, viewMode]);
  useEffect(() => { wallClock.refresh(); }, [linkedVersion, wallClock.refresh]);

  // Global keyboard live show hotkeys (when not typing in a text box)
  const hotkeyHandlerRef = useRef<{
    toggleViewerPlay: () => void;
    go: () => void;
    back: () => void;
    camera: (cam: CameraPreset) => void;
    toggleGizmo: (mode: GizmoMode) => void;
    fitStage: () => void;
    toggleShortcuts: () => void;
  }>({
    toggleViewerPlay: () => {},
    go: () => {},
    back: () => {},
    camera: () => {},
    toggleGizmo: () => {},
    fitStage: () => {},
    toggleShortcuts: () => {},
  });

  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement && (target.isContentEditable || !!target.closest(
        'textarea,input:not([type=range]):not([type=color]):not([type=checkbox]):not([type=button])'
      ));

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || document.querySelector('dialog[open],[aria-modal=true]')) return;
      const historyAction = documentHistoryShortcut(e);
      if (historyAction && historyActionRef.current(historyAction)) {
        e.preventDefault();
        return;
      }
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (viewportNavRef.current?.isNavigationButtonHeld() && isNavFlightKey(e.code)) return;

      const liveNow = liveDmxRef.current;
      const liveOutputNow = liveNow.armed || liveNow.isLive || liveNow.busy || liveNow.hasOutputActivity();
      const action = resolveStageForgeHotkey({
        code: e.code,
        key: e.key,
        shiftKey: e.shiftKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        repeat: e.repeat,
        spaceAction: resolveSpaceAction(uiDensityRef.current, liveOutputNow),
      }, capabilitiesRef.current);
      if (!action || (e.repeat && action.type !== 'blackout')) return;
      if (isInteractiveControlTarget(e.target, e.code, action.type)) return;

      switch (action.type) {
        case 'toggleShortcuts':
          e.preventDefault();
          hotkeyHandlerRef.current.toggleShortcuts();
          break;
        case 'fitStage':
          e.preventDefault();
          hotkeyHandlerRef.current.fitStage();
          break;
        case 'blackout':
          e.preventDefault();
          if (!e.repeat) applyOperatorBlackout();
          break;
        case 'bump':
          physicalBumpTrackerRef.current.press(e.code, action.key);
          setSourceBump('keyboard', 'local', action.key, true);
          break;
        case 'tapTempo':
          handleTapTempo();
          break;
        case 'measure':
          toggleMeasureOverlay();
          break;
        case 'gizmo':
          if (e.shiftKey || e.repeat) break;
          hotkeyHandlerRef.current.toggleGizmo(action.mode);
          break;
        case 'cinema':
          setCinemaMode((v) => !v);
          break;
        case 'camera':
          hotkeyHandlerRef.current.camera(action.preset);
          break;
        case 'playPause':
          e.preventDefault();
          hotkeyHandlerRef.current.toggleViewerPlay();
          break;
        case 'go':
          e.preventDefault();
          hotkeyHandlerRef.current.go();
          break;
        case 'back':
          e.preventDefault();
          hotkeyHandlerRef.current.back();
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const released = physicalBumpTrackerRef.current.releaseCode(e.code);
      if (released) {
        setSourceBump('keyboard', 'local', released, false);
      }
    };

    const releaseKeyboardBumps = () => {
      for (const key of physicalBumpTrackerRef.current.releaseAll()) {
        setSourceBump('keyboard', 'local', key, false);
      }
      clearAllBumps();
    };
    const onVisibilityChange = () => {
      if (document.hidden) releaseKeyboardBumps();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseKeyboardBumps);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseKeyboardBumps);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [applyOperatorBlackout, clearAllBumps, handleTapTempo, setSourceBump, toggleMeasureOverlay]);

  // Release any held keyboard bumps cleanly on mode transitions (DL18).
  useEffect(() => {
    for (const key of physicalBumpTrackerRef.current.releaseAll()) {
      setSourceBump('keyboard', 'local', key, false);
    }
  }, [viewerMode, cinemaMode, setSourceBump]);

  const handleCamera = (cam: CameraPreset) => {
    setViewMode('perspective');
    takeManualCamera();
    previewRig();
    setActiveCamera(cam);
    const engine = engineRef.current;
    engine?.setViewMode('perspective');
    engine?.setCameraPreset(cam);
  };

  const restoreStageFromConcert = (confirmDiscard = true) => {
    if (concertActIndexRef.current === null) return true;
    if (confirmDiscard && captureRecordingActiveRef.current) {
      showToast(STOP_CAPTURE_MESSAGE);
      return false;
    }
    if (confirmDiscard && concertEditedRef.current && !window.confirm('Leave Detroit Concert and discard its temporary preview changes?')) return false;
    cancelDemoLoads();
    audioEngineRef.current?.stopAll();
    beatGridAbortRef.current?.abort();
    beatGridAbortRef.current = null;
    setBeatGridStatus({ state: 'idle' });
    setSongSections(SONG_NONE);
    stopLiveOutputBeforeStructuralChange('Exited Detroit Concert — re-run pre-flight.');
    invalidatePreflight();
    advanceInputDocument();
    clearConcertSession(true);
    sessionEpochRef.current++;
    publishDesktopDocument(fileDirtyRef.current, true);
    resumeDeskSession();
    if (fileDirtyRef.current) scheduleSessionCheckpointRef.current();
    return true;
  };

  const exitConcert = () => {
    if (!capabilitiesRef.current.edit || concertActIndexRef.current === null) return;
    if (timelineRef.current.mode !== 'idle' || designerOpenRef.current) {
      showToast('Stop the active take or close Stage Designer before exiting Detroit Concert.');
      return;
    }
    if (restoreStageFromConcert()) showToast('Exited Detroit Concert and restored the prior show.');
  };

  const startDemo = () => {
    if (!capabilitiesRef.current.edit) return;
    const ae = audioEngineRef.current;
    if (!ae) return;
    if (timelineRef.current.mode === 'recording' && concertActIndexRef.current !== null) {
      showToast('Stop recording first.');
      return;
    }
    if (timelineRef.current.mode === 'playing') {
      showToast('Stop the take first.');
      return;
    }
    if (concertActIndexRef.current !== null && designerOpenRef.current) {
      showToast('Close Stage Designer before leaving Detroit Concert.');
      return;
    }
    if (!restoreStageFromConcert()) return;
    if (timelineRef.current.mode === 'idle') {
      setPlaybackTarget('source');
      timelineRef.current.clearResume();
    }
    cancelDemoTrackLoad(true);
    cancelReplayDemoLoad();
    beatGridAbortRef.current?.abort();
    beatGridAbortRef.current = null;
    setBeatGridStatus({ state: 'idle' });
    setSongSections(SONG_NONE);
    directorArmed.current = true; expectedMusic.current = NO_MUSIC; setFollow(null);
    const look = showStateRef.current;
    ae.startDemoSynth(look.bpm);
    const demo = getDemoPosition(0);
    demoCameraManual.current = false;
    updateDemoCamera(demo, engineRef.current, true);
    const opening = applyDemoLighting({ ...look, autoDirector: true }, demo, rigRef.current);
    engineRef.current?.beginDemo(opening, demo.openingStep);
    autoDirRef.current = true;
    clearAllBumps();
    lastDemoTick.current = -1;
    setActiveCueId(null);
    setShowState(opening);
    live.audio.set({ ...EMPTY_AUDIO, playing: true, source: 'synth', trackName: ae.getStatus().trackName, demo });
    setAudioDiscrete({
      source: 'synth',
      playing: true,
      openingBlack: isDemoOpeningBlack(demo, rigRef.current),
      openingBar: demo.bar + 1,
      openingTotalBars: demo.openingBlackoutBars,
      openingBeforeDownbeat: false,
    });
    if (timelineRef.current.isRecording()) timelineRef.current.sampleNow();
    clearToasts();
  };

  const startDemoTrack = async (primary: boolean, requireSafeDemo = false) => {
    const ae = audioEngineRef.current;
    if (!ae || !capabilitiesRef.current.edit || demoPlayRef.current) return;
    if (timelineRef.current.mode === 'recording' && (!primary || concertActIndexRef.current !== null)) {
      showToast('Stop recording first.');
      return;
    }
    if (timelineRef.current.mode === 'playing') {
      showToast('Stop the take first.');
      return;
    }
    if (concertActIndexRef.current !== null && designerOpenRef.current) {
      showToast('Close Stage Designer before leaving Detroit Concert.');
      return;
    }
    if (!restoreStageFromConcert()) return;
    if (timelineRef.current.mode === 'idle') {
      setPlaybackTarget('source');
      timelineRef.current.clearResume();
    }
    const epoch = sessionEpochRef.current;
    const abort = new AbortController();
    const intent: DemoPlayIntent = { abort };
    demoPlayRef.current = intent;
    if (primary) setFollow(null);
    const isCurrent = () => demoPlayRef.current === intent && !abort.signal.aborted &&
      epoch === sessionEpochRef.current && capabilitiesRef.current.edit;
    setDemoTrackLoading(true);
    setDemoTrackProgress(null);
    try {
      // Reserve and prepare in the user gesture even if the idle metadata probe has not started.
      intent.prepared = ae.preparePlaybackGesture();
      ae.cancelPendingSource();
      cancelReplayDemoLoad();
      const pending = getDemoTrack();
      const discovered = demoTrackProbeRef.current?.available;
      const available = discovered === undefined ? await pending : discovered;
      if (!isCurrent()) return;
      if (!available) throw new Error('The bundled demo recording is unavailable.');
      const cachedCandidate = assets.current.get('file:' + available.map.file)?.file;
      const cached = cachedCandidate && demoTrackFilesRef.current.get(cachedCandidate)?.file === available.map.file
        ? cachedCandidate : undefined;
      const file = cached ?? await fetchDemoTrackAudio(available, abort.signal, (loaded, total) => {
        if (isCurrent()) {
          setDemoTrackProgress(total ? Math.min(1, loaded / total) : null);
        }
      });
      if (!isCurrent()) return;
      const canCommitDemo = () => !requireSafeDemo
        || (!liveDmxRef.current.hasOutputActivity() && allows(clockModeRef.current, 'autoLD', 'auto_ld'));
      if (!canCommitDemo()) return;
      const loadResult = await ae.loadDemoTrack(file, available.map, intent.prepared, abort.signal, () => isCurrent() && canCommitDemo());
      if (!isCurrent() || !ae.isSourceGenerationActive(loadResult.generation) || !canCommitDemo()) {
        ae.stopSourceGeneration(loadResult.generation);
        return;
      }
      demoTrackFilesRef.current.set(file, available.map);
      if (!cached) registerAsset('file', file);
      // Abort any prior upload's beat-grid analysis only once the demo track has taken over.
      beatGridAbortRef.current?.abort();
      beatGridAbortRef.current = null;
      setSongSections(SONG_NONE);
      const map = available.map;
      const grid = { bpm: map.bpm, offsetMs: map.firstDownbeatMs, source: 'manual' as const };
      setBeatGridStatus({ state: 'ready', grid });
      directorArmed.current = true;
      expectedMusic.current = { kind: 'file', name: file.name, playing: loadResult.playing, offsetSeconds: 0 };
      setFollow(null);
      const demo = getDemoTrackPosition(map, ae.getPlaybackMs(), false);
      demoCameraManual.current = false;
      updateDemoCamera(demo, engineRef.current, true);
      const opening = applyDemoLighting({ ...showStateRef.current, bpm: map.bpm, autoDirector: true }, demo, rigRef.current);
      engineRef.current?.beginDemo(opening, demo.beforeDownbeat ? 0 : demo.openingStep);
      autoDirRef.current = true;
      clearAllBumps();
      lastDemoTick.current = demo.beforeDownbeat ? -2 : Math.floor(demo.step / 2);
      setActiveCueId(null);
      setShowState(opening);
      live.audio.set({ ...EMPTY_AUDIO, playing: loadResult.playing, source: 'file', trackName: loadResult.trackName, demoTrackTitle: map.title, demo });
      const openingBeforeDownbeat = !!demo.beforeDownbeat;
      const openingBlack = isDemoOpeningBlack(demo, rigRef.current);
      setAudioDiscrete({
        source: 'file',
        playing: loadResult.playing,
        openingBlack,
        openingBar: openingBlack && !openingBeforeDownbeat ? Math.min(demo.bar + 1, demo.openingBlackoutBars) : undefined,
        openingTotalBars: openingBlack && !openingBeforeDownbeat ? demo.openingBlackoutBars : undefined,
        openingBeforeDownbeat,
      });
      if (loadResult.autoplayBlocked) showToast('Demo track ready — tap Play track to start.');
      else clearToasts();
    } catch (error) {
      if (!isCurrent() || (error instanceof DOMException && error.name === 'AbortError')) return;
      const reason = error instanceof Error ? error.message : 'Could not load demo track.';
      if (primary) {
        startDemo();
        showToast(`${reason} Falling back to built-in synth demo.`);
      } else showToast(reason);
    } finally {
      intent.prepared?.cleanup();
      if (demoPlayRef.current === intent) {
        demoPlayRef.current = null;
        setDemoTrackLoading(false);
        setDemoTrackProgress(null);
      }
    }
  };

  const cacheConcertActAudio = (actId: string, entry: { map: DemoTrackMap; file: File }, keepAlsoId?: string) => {
    const cache = concertFileCacheRef.current;
    cache.set(actId, entry);
    if (cache.size > 2) {
      for (const key of cache.keys()) {
        if (key !== actId && key !== keepAlsoId) {
          cache.delete(key);
          if (cache.size <= 2) break;
        }
      }
    }
  };

  const prefetchConcertAct = (targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= DETROIT_CONCERT_ACTS.length) return;
    const act = getConcertAct(targetIndex);
    if (concertFileCacheRef.current.has(act.id) || concertPrefetchActIdRef.current === act.id) return;
    const lastFail = concertPrefetchFailedAtRef.current.get(act.id);
    if (lastFail !== undefined && performance.now() - lastFail < 15_000) return;
    concertPrefetchAbortRef.current?.abort();
    const controller = new AbortController();
    concertPrefetchAbortRef.current = controller;
    concertPrefetchActIdRef.current = act.id;
    const currentId = concertActIndexRef.current !== null ? getConcertAct(concertActIndexRef.current).id : undefined;
    void fetchConcertActAudio(import.meta.env.BASE_URL, location.href, act, controller.signal)
      .then((entry) => {
        if (controller.signal.aborted) return;
        concertPrefetchFailedAtRef.current.delete(act.id);
        cacheConcertActAudio(act.id, entry, currentId);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          concertPrefetchFailedAtRef.current.set(act.id, performance.now());
        }
      })
      .finally(() => {
        if (concertPrefetchAbortRef.current === controller) {
          concertPrefetchAbortRef.current = null;
          concertPrefetchActIdRef.current = null;
        }
      });
  };
  prefetchConcertActRef.current = prefetchConcertAct;

  const startConcertAct = async (targetIndex: number, isAutoAdvance = false, skipConfirm = false, fromUrlBoot = false) => {
    const ae = audioEngineRef.current;
    if (!ae || !capabilitiesRef.current.edit) return;
    if (timelineRef.current.mode === 'recording') {
      showToast('Stop recording first.');
      return;
    }
    if (timelineRef.current.mode !== 'idle') {
      showToast('Stop the take first.');
      return;
    }
    const firstAct = concertActIndexRef.current === null;
    if (firstAct && captureRecordingActiveRef.current) {
      showToast(STOP_CAPTURE_MESSAGE);
      return;
    }
    if (designerOpenRef.current) {
      showToast('Close Stage Designer before starting Detroit Concert.');
      return;
    }
    if (
      !skipConfirm
      && !isAutoAdvance
      && firstAct
      && localDesignMode.current === 'attached'
      && !isPristinePreset(rigRef.current)
      && !window.confirm('Starting Detroit Concert will switch the stage across each Act venue (your saved design stays safe). Continue?')
    ) {
      return;
    }
    const clamped = clampConcertActIndex(targetIndex);
    const act = getConcertAct(clamped);
    const epoch = sessionEpochRef.current;
    const dirtyRevision = sessionDirtyMutationRevRef.current;
    cancelDemoTrackLoad(true);
    cancelReplayDemoLoad();
    concertPrefetchAbortRef.current?.abort();
    concertPrefetchAbortRef.current = null;
    concertPrefetchActIdRef.current = null;

    const abort = new AbortController();
    const intent: DemoPlayIntent = { abort, isConcert: true };
    demoPlayRef.current = intent;
    setFollow(null);
    const isCurrent = () => demoPlayRef.current === intent && !abort.signal.aborted &&
      epoch === sessionEpochRef.current && capabilitiesRef.current.edit
      && !designerOpenRef.current && timelineRef.current.mode === 'idle'
      && (!firstAct || (!captureRecordingActiveRef.current && dirtyRevision === sessionDirtyMutationRevRef.current));
    setDemoTrackLoading(true);
    setDemoTrackProgress(null);
    let committed = false;
    let suspended = false;
    try {
      // Reuse the already gesture-unlocked media element on automatic Act 1->7 transitions so
      // browsers (Safari/iOS/mobile/desktop) never autoplay-block the next act.
      // Skip preparePlaybackGesture() during gesture-less URL boot so audio degrades cleanly to autoplay-blocked.
      if (!isAutoAdvance && !fromUrlBoot) {
        intent.prepared = ae.preparePlaybackGesture();
      }
      ae.cancelPendingSource();
      const cached = concertFileCacheRef.current.get(act.id);
      const loaded = cached ?? await fetchConcertActAudio(
        import.meta.env.BASE_URL,
        location.href,
        act,
        abort.signal,
        (bytesLoaded, total) => {
          if (isCurrent()) setDemoTrackProgress(total ? Math.min(1, bytesLoaded / total) : null);
        },
      );
      if (!isCurrent()) return;
      concertPrefetchFailedAtRef.current.delete(act.id);
      if (!cached) cacheConcertActAudio(act.id, loaded);
      if (firstAct && !await flushSessionCheckpoint()) {
        showToast('Save the show or resolve the recovery banner before starting Detroit Concert.');
        return;
      }
      if (!isCurrent()) return;

      // Commit audio first so a fetch/decode failure or supersede never desyncs stage vs act state.
      const loadResult = await ae.loadDemoTrack(
        loaded.file,
        loaded.map,
        intent.prepared,
        abort.signal,
        () => isCurrent(),
        isAutoAdvance,
      );
      if (!isCurrent() || !ae.isSourceGenerationActive(loadResult.generation)) {
        ae.stopSourceGeneration(loadResult.generation);
        return;
      }

      // Preload single-batch concert crowd before rebuilding so Detroit Act 1 builds once (not twice).
      await engineRef.current?.prepareDetroitConcertCrowd();
      if (!isCurrent() || !ae.isSourceGenerationActive(loadResult.generation)) {
        if (concertActIndexRef.current === null) {
          engineRef.current?.releaseDetroitOpticsOverride(false, { skipCrowdRebuild: true });
        }
        ae.stopSourceGeneration(loadResult.generation);
        return;
      }

      const bundle = resolveConcertActStage(act);
      if (firstAct) {
        deskSnapshotRef.current = captureDeskSession();
        suspended = true;
        concertActIndexRef.current = clamped;
        resetMvrDocument();
        sessionEpochRef.current++;
        publishDesktopDocument(fileDirtyRef.current, true);
        revokeSessionMedia();
        timelineRef.current.replace();
        installCues(presetCues(bundle.rig));
        installDocLayers();
        installMvrReport(null);
        setScreen(NO_SCREEN);
        wallClock.set(0, false);
      }
      setPlaybackTarget('source');
      applyConcertStageRef.current(bundle);
      void engineRef.current?.setDetroitActOpticalScenery(act.id, { skipCrowdRebuild: true }).then((applied) => {
        if (applied && concertActIndexRef.current === clamped) {
          setDetroitRuntimeOverlay(applied);
        }
      });
      if (act.id === 'detroit-act-1' && viewMode === 'perspective' && (firstAct || activeCameraRef.current === 'foh')) {
        activeCameraRef.current = 'foh';
        setActiveCamera('foh');
        engineRef.current?.setCameraPreset('foh');
      }

      demoTrackFilesRef.current.set(loaded.file, loaded.map);
      registerAsset('file', loaded.file);
      beatGridAbortRef.current?.abort();
      beatGridAbortRef.current = null;
      setSongSections(SONG_NONE);
      const grid = { bpm: loaded.map.bpm, offsetMs: loaded.map.firstDownbeatMs, source: 'manual' as const };
      setBeatGridStatus({ state: 'ready', grid });
      directorArmed.current = true;
      expectedMusic.current = { kind: 'file', name: loaded.file.name, playing: loadResult.playing, offsetSeconds: 0 };
      setFollow(null);
      const demo = getDemoTrackPosition(loaded.map, ae.getPlaybackMs(), false);
      demoCameraManual.current = false;
      updateDemoCamera(demo, engineRef.current, true);
      const opening = applyDemoLighting(
        { ...wallLook(showStateRef.current, screenRef.current), bpm: loaded.map.bpm, autoDirector: true },
        demo,
        bundle.rig,
      );
      engineRef.current?.beginDemo(opening, demo.beforeDownbeat ? 0 : demo.openingStep);
      autoDirRef.current = true;
      clearAllBumps();
      lastDemoTick.current = demo.beforeDownbeat ? -2 : Math.floor(demo.step / 2);
      concertAutoAdvancedRef.current = null;
      concertAutoAdvanceRetryAtRef.current = 0;
      concertActIndexRef.current = clamped;
      setConcertActIndex(clamped);
      committed = true;
      if (fromUrlBoot) stripUrlParams('concert', 'show', 'act');
      setActiveCueId(null);
      setShowState(opening);
      live.audio.set({
        ...EMPTY_AUDIO,
        playing: loadResult.playing,
        source: 'file',
        trackName: loadResult.trackName,
        demoTrackTitle: loaded.map.title,
        demo,
      });
      const openingBeforeDownbeat = !!demo.beforeDownbeat;
      const openingBlack = isDemoOpeningBlack(demo, rigRef.current);
      setAudioDiscrete({
        source: 'file',
        playing: loadResult.playing,
        openingBlack,
        openingBar: openingBlack && !openingBeforeDownbeat ? Math.min(demo.bar + 1, demo.openingBlackoutBars) : undefined,
        openingTotalBars: openingBlack && !openingBeforeDownbeat ? demo.openingBlackoutBars : undefined,
        openingBeforeDownbeat,
      });
      showToast(
        loadResult.autoplayBlocked
          ? `Act ${act.actNumber}/7 ready (${act.venueLabel}) — tap Play track to start.`
          : `Act ${act.actNumber}/7 · ${act.title} — ${act.venueLabel}`,
      );
      if (firstAct) showToast('Detroit Concert is a preview. Changes here are temporary.');
    } catch (error) {
      if (suspended && !committed) restoreStageFromConcert(false);
      else if (!isCurrent() || (error instanceof DOMException && error.name === 'AbortError')) return;
      showToast(error instanceof Error ? error.message : `Could not load Act ${act.actNumber}.`);
    } finally {
      intent.prepared?.cleanup();
      if (demoPlayRef.current === intent) {
        if (!committed && firstAct && epoch === sessionEpochRef.current && dirtyRevision !== sessionDirtyMutationRevRef.current) {
          showToast('Detroit Concert cancelled because the show changed while loading.');
        }
        if (isAutoAdvance && !committed) {
          concertAutoAdvancedRef.current = null;
          concertAutoAdvanceRetryAtRef.current = performance.now() + 3000;
        }
        demoPlayRef.current = null;
        setDemoTrackLoading(false);
        setDemoTrackProgress(null);
      }
    }
  };
  startConcertActRef.current = startConcertAct;
  triggerConcertAutoAdvanceRef.current = (explicitActIdx?: number | null) => {
    const activeActIdx = explicitActIdx !== undefined ? explicitActIdx : concertActIndexRef.current;
    if (
      activeActIdx === null
      || !concertAutoAdvanceRef.current
      || activeActIdx + 1 >= DETROIT_CONCERT_ACTS.length
      || replaying.current
      || !capabilitiesRef.current.edit
      || timelineRef.current.mode !== 'idle'
      || designerOpenRef.current
      || demoPlayRef.current
      || concertAutoAdvancedRef.current === activeActIdx
      || performance.now() < concertAutoAdvanceRetryAtRef.current
    ) {
      return;
    }
    concertAutoAdvancedRef.current = activeActIdx;
    void startConcertActRef.current(activeActIdx + 1, true);
  };

  const handleSeekTrack = useCallback((seconds: number) => {
    const ae = audioEngineRef.current;
    if (!ae) return;
    const currentMusic = readMusic();
    if (currentMusic.kind !== 'file') return;
    ae.seekTrack(seconds);
    const actualSec = ae.getPlaybackMs() / 1000;
    expectedMusic.current = { ...currentMusic, offsetSeconds: actualSec };
    const metrics = ae.getMetrics(0);
    live.audio.set({ ...metrics, spectrum: new Float32Array(metrics.spectrum) });
    if (metrics.demo) {
      const position = metrics.demo;
      if (!position.finished) {
        concertAutoAdvancedRef.current = null;
        concertAutoAdvanceRetryAtRef.current = 0;
      }
      const openingBeforeDownbeat = !!position.beforeDownbeat;
      const openingBlack = isDemoOpeningBlack(position, rigRef.current);
      const openingBar = openingBlack && !openingBeforeDownbeat ? Math.min(position.bar + 1, position.openingBlackoutBars) : undefined;
      const openingTotalBars = openingBlack && !openingBeforeDownbeat ? position.openingBlackoutBars : undefined;
      setAudioDiscrete(prev => ({
        ...prev,
        source: metrics.source,
        playing: metrics.playing,
        openingBlack,
        openingBar,
        openingTotalBars,
        openingBeforeDownbeat,
      }));
      if (autoDirRef.current && !replaying.current && directorArmed.current && allows(clockModeRef.current, 'autoLD', 'auto_ld')) {
        updateDemoCamera(position, engineRef.current);
        lastDemoTick.current = position.beforeDownbeat ? -2 : Math.floor(position.step / 2);
        setActiveCueId(null);
        setShowState(s => (s.autoDirector ? applyDemoLighting(s, position, rigRef.current) : s));
      }
    }
  }, [live]);

  const handleJumpDemoSection = useCallback((delta: -1 | 1) => {
    const ae = audioEngineRef.current;
    const map = ae?.getActiveDemoTrackMap();
    if (!ae || !map) return;
    const pos = getDemoTrackPosition(map, ae.getPlaybackMs(), false);
    const sections = map.timeline.sections;
    if (delta > 0 && !pos.beforeDownbeat && pos.sectionIndex >= sections.length - 1) return;
    if (delta < 0 && (pos.beforeDownbeat || (pos.sectionIndex === 0 && pos.stepInSection < 16))) return;
    const targetIdx = pos.beforeDownbeat
      ? 0
      : Math.max(0, Math.min(sections.length - 1, pos.sectionIndex + delta));
    // +30 ms clears MP3 frame-quantized seek boundaries (~26 ms per 44.1 kHz frame).
    const targetMs = demoTrackMsForStep(map, sections[targetIdx].startStep) + 30;
    handleSeekTrack(targetMs / 1000);
  }, [handleSeekTrack]);

  const handleSeekTrackRef = useRef(handleSeekTrack);
  handleSeekTrackRef.current = handleSeekTrack;
  const handleJumpDemoSectionRef = useRef(handleJumpDemoSection);
  handleJumpDemoSectionRef.current = handleJumpDemoSection;

  const handleTogglePlay = () => {
    const ae = audioEngineRef.current;
    if (!ae || demoPlayRef.current) return;
    if (timelineRef.current.mode === 'idle') {
      setPlaybackTarget('source');
      timelineRef.current.clearResume();
    }
    const status = ae.getStatus();
    if (status.source === 'none' && expectedMusic.current.kind === 'demo') {
      if (!viewerModeRef.current) directorArmed.current = true;
      void ae.restoreTimelineMusic({ ...expectedMusic.current, playing: true }, undefined, showState.bpm, 0)
        .catch(e => showToast(e instanceof Error ? e.message : 'Could not resume the score.'));
      return;
    }
    if (status.source === 'none' && expectedMusic.current.kind === 'live') {
      showToast(liveMusicNotice(expectedMusic.current));
      return;
    }
    if (status.source === 'none' && expectedMusic.current.kind === 'file') {
      const ref = expectedMusic.current;
      const file = assets.current.get('file:' + ref.name)?.file;
      if (!file) {
        if (viewerModeRef.current) showToast(`Missing audio file (${ref.name}) · use Relink.`);
        else setFilesOpen(true);
        return;
      }
      const mappedDemo = demoTrackFilesRef.current.get(file);
      void ae.restoreTimelineMusic({ ...ref, playing: true }, file, showState.bpm, 0, mappedDemo)
        .catch(e => showToast(e instanceof Error ? e.message : 'Could not play linked music.'));
      return;
    }
    if (status.source === 'none') {
      if (viewerModeRef.current) {
        showToast('No audio track or recorded take in this show.');
        return;
      }
      void startDemoTrack(true);
      return;
    }
    if (status.demoFinished) {
      if (!viewerModeRef.current) startDemo();
      else showToast('No audio track or recorded take in this show.');
      return;
    }
    const playing = ae.togglePlayPause();
    const map = ae.getActiveDemoTrackMap();
    if (playing && status.demoTrackFinished && map) {
      concertAutoAdvancedRef.current = null;
      concertAutoAdvanceRetryAtRef.current = 0;
      demoCameraManual.current = false;
      lastDemoTick.current = -1;
      const demo = ae.getMetrics(0).demo;
      if (demo && !viewerModeRef.current && (isSignalTower(rigRef.current) || concertActIndexRef.current !== null) &&
          allows(clockModeRef.current, 'autoLD', 'auto_ld')) {
        directorArmed.current = true;
        autoDirRef.current = true;
        clearAllBumps();
        setFollow(null);
        updateDemoCamera(demo, engineRef.current, true);
        const opening = applyDemoLighting({ ...showStateRef.current, bpm: map.bpm, autoDirector: true }, demo, rigRef.current);
        engineRef.current?.beginDemo(opening, demo.beforeDownbeat ? 0 : demo.openingStep);
        setActiveCueId(null);
        setShowState(opening);
      } else {
        setShowState(state => ({ ...state, bpm: map.bpm }));
      }
    }
    showToast(playing ? `Playing: ${ae.getStatus().trackName}` : 'Audio Paused');
  };

  webXrAudienceActionsRef.current = {
    goCue: () => {
      const list = cuesRef.current;
      if (!list.length) return;
      const index = list.findIndex((cue) => cue.id === activeCueIdRef.current);
      triggerCue(list[index >= 0 && index + 1 < list.length ? index + 1 : 0]);
    },
    backCue: () => {
      const list = cuesRef.current;
      if (!list.length) return;
      const index = list.findIndex((cue) => cue.id === activeCueIdRef.current);
      triggerCue(list[index > 0 ? index - 1 : list.length - 1]);
    },
    setHaze: (level) => {
      const clamped = Math.max(0, Math.min(1, level));
      const current = showStateRef.current;
      const changed = Math.abs(current.atmo.hazeLevel - clamped) > 1e-6;
      const next = { ...current, atmo: { ...current.atmo, hazeLevel: clamped } };
      showStateRef.current = next;
      engineRef.current?.setShowState(next);
      setShowState(next);
      setCueModified(true);
      if (changed) markSessionDirtyRef.current();
    },
    toggleDemo: handleTogglePlay,
    toggleMute: () => {
      const prevVolume = volumeRef.current;
      const muted = prevVolume <= 0.001;
      const next = muted ? Math.max(0.05, webXrUnmutedVolumeRef.current) : 0;
      if (!muted) webXrUnmutedVolumeRef.current = prevVolume;
      volumeRef.current = next;
      setVolume(next);
      audioEngineRef.current?.setVolume(next);
      if (Math.abs(prevVolume - next) > 1e-6) markSessionDirtyRef.current();
    },
    setQualityProfile: (profile) => {
      webXrQualityProfileRef.current = profile;
      webXrModuleRef.current?.saveXrQualityProfile(profile);
    },
    getStatus: () => {
      const active = cuesRef.current.find((cue) => cue.id === activeCueIdRef.current);
      const audio = audioEngineRef.current?.getStatus();
      const preflight = preflightRef.current?.();
      return {
        cueLabel: active ? `Cue: ${active.name}` : 'Cue: none',
        hazeLevel: showStateRef.current.atmo.hazeLevel,
        demoPlaying: Boolean(audio?.playing),
        muted: volumeRef.current <= 0.001,
        preflightLabel: preflight?.badgeLabel ?? 'Not checked',
        laserLabel: 'Lasers: simulated visualization only · pre-flight/LSO required',
      };
    },
    requestExit: () => requestWebXrExitRef.current(),
  };

  const handleUploadAudio = async (file: File, opts?: { announce?: boolean }): Promise<boolean | null> => {
    if (!capabilitiesRef.current.edit) return false;
    const ae = audioEngineRef.current;
    if (!ae) return false;
    if (timelineRef.current.mode === 'playing') {
      showToast('Stop the take first.');
      return false;
    }
    const announce = Boolean(opts?.announce);
    const epoch = sessionEpochRef.current;
    cancelDemoLoads();
    beatGridAbortRef.current?.abort();
    beatGridAbortRef.current = null;
    setSongSections(SONG_NONE);
    try {
      const loaded = await ae.loadFileSource(file);
      if (epoch !== sessionEpochRef.current || !capabilitiesRef.current.edit) {
        ae.stopSourceGeneration(loaded.generation);
        return null;
      }
      if (!ae.isSourceGenerationActive(loaded.generation)) return null;
      const name = loaded.trackName;
      registerAsset('file', file);
      expectedMusic.current = { kind: 'file', name: file.name, playing: true };
      markSessionDirtyRef.current();
      if (timelineRef.current.isRecording()) {
        timelineRef.current.sampleNow();
      } else {
        setPlaybackTarget('source');
        timelineRef.current.clearResume();
      }
      previewRig();
      showToast(`Loaded Track: ${name}`);
      // Compute offline beat grid asynchronously with size/duration caps; cancel on track change.
      const abort = new AbortController();
      beatGridAbortRef.current = abort;
      const uploadBpm = bpmRef.current;
      const uploadDirtyRev = sessionDirtyMutationRevRef.current;
      const uploadedName = file.name;
      const isLiveUpload = () =>
        !abort.signal.aborted
        && beatGridAbortRef.current === abort
        && epoch === sessionEpochRef.current;
      const loadSongSections = () => import('./audio/songSections');
      const notFound = (reason: string) => {
        const status = { state: 'not-found' as const, name, reason };
        setSongSections(status);
        if (announce) {
          void loadSongSections()
            .then(({ songStatusText }) => {
              if (isLiveUpload()) showToast(songStatusText(status));
            })
            .catch(() => {});
        }
      };
      setBeatGridStatus({ state: 'analyzing', trackName: name });
      setSongSections({ state: 'reading', name });
      void analyzeFileSong(file, abort.signal).then(({ status: result, envelope, durationMs }) => {
        const stillCurrent = () =>
          isLiveUpload()
          && capabilitiesRef.current.edit
          && audioEngineRef.current?.timelineMusic().kind === 'file'
          && audioEngineRef.current?.timelineMusic().name === uploadedName;
        if (!stillCurrent()) return;
        setBeatGridStatus(result);
        if (result.state === 'ready') {
          const grid = bpmRef.current === uploadBpm ? result.grid : { ...result.grid, bpm: bpmRef.current };
          audioEngineRef.current?.setBeatGrid(grid);
          // Only update desk BPM if the user hasn't manually tapped/edited BPM during analysis (M11),
          // and skip marking the cue modified if BPM is already identical.
          if (bpmRef.current === uploadBpm && result.grid.bpm !== bpmRef.current) {
            applyDeskBpm(result.grid.bpm, undefined, false);
          }
          showToast(`Beat grid ready: ${result.grid.bpm} BPM`);
          if (envelope && durationMs !== undefined) {
            void loadSongSections().then(({ detectSongSections, formatSongSectionsToast, ownShowCamera }) => {
              if (!stillCurrent()) return;
              if (concertActIndexRef.current !== null) {
                setSongSections(SONG_NONE);
                return;
              }
              const activeGrid = audioEngineRef.current?.getBeatGrid();
              if (!activeGrid || Math.abs(activeGrid.bpm - result.grid.bpm) >= 0.05) {
                setSongSections(SONG_NONE);
                return;
              }
              const map = detectSongSections(envelope, SONG_ENVELOPE_HOP_MS, activeGrid, durationMs, uploadedName);
              if (map && audioEngineRef.current?.attachSongMap(map)) {
                ownShowShotRef.current = null;
                demoCameraManual.current = false;
                ownShowCameraRef.current = ownShowCamera;
                setSongSections({ state: 'found', name, parts: map.sections.length });
                const attachedGrid = audioEngineRef.current?.getBeatGrid();
                if (attachedGrid) setBeatGridStatus({ state: 'ready', grid: attachedGrid });
                const canAutoStartLd =
                  allows(clockModeRef.current, 'autoLD', 'auto_ld')
                  && timelineRef.current.mode === 'idle'
                  && concertActIndexRef.current === null
                  && !liveDmxRef.current.hasOutputActivity()
                  && (autoDirRef.current || sessionDirtyMutationRevRef.current === uploadDirtyRev);
                if (canAutoStartLd) {
                  if (!autoDirRef.current) toggleDirector();
                  else directorArmed.current = true;
                }
                if (autoDirRef.current && allows(clockModeRef.current, 'autoLD', 'auto_ld')) {
                  showToast(formatSongSectionsToast(map.sections.length));
                }
              } else {
                notFound('');
              }
            }).catch(() => {
              if (stillCurrent()) {
                notFound('');
              }
            });
          } else {
            notFound('');
          }
        } else {
          notFound('reason' in result ? result.reason : '');
        }
      }).catch(() => {
        if (isLiveUpload()) {
          const msg = 'Beat grid analysis failed.';
          setBeatGridStatus({ state: 'unavailable', reason: msg });
          notFound(msg);
        }
      });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      showToast('Could not play audio file');
      return false;
    }
  };

  const handleToggleMic = async () => {
    if (!capabilitiesRef.current.edit) return;
    const ae = audioEngineRef.current;
    if (!ae) return;
    if (timelineRef.current.mode === 'playing') {
      showToast('Stop the take first.');
      return;
    }
    const micActive = ae.getStatus().liveInput === 'mic';
    if (!micActive && !navigator.mediaDevices?.getUserMedia) {
      showToast('Microphone input is unavailable.');
      return;
    }
    cancelDemoLoads();
    if (micActive) {
      beatGridAbortRef.current?.abort();
      beatGridAbortRef.current = null;
      setSongSections(SONG_NONE);
      ae.stopAll();
      expectedMusic.current = NO_MUSIC;
      if (timelineRef.current.isRecording()) timelineRef.current.sampleNow();
      showToast('Live Mic Stopped');
      return;
    }
    const epoch = sessionEpochRef.current;
    try {
      const generation = await ae.startMicInput();
      if (epoch !== sessionEpochRef.current || !capabilitiesRef.current.edit) {
        ae.stopSourceGeneration(generation);
        return;
      }
      if (!ae.isSourceGenerationActive(generation)) return;
      beatGridAbortRef.current?.abort();
      beatGridAbortRef.current = null;
      setSongSections(SONG_NONE);
      if (timelineRef.current.isRecording()) {
        timelineRef.current.sampleNow();
      } else {
        setPlaybackTarget('source');
        timelineRef.current.clearResume();
      }
      previewRig();
      showToast('Live Mic / Room Audio Sync Active');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      showToast('Microphone permission denied');
    }
  };

  // Lights that follow whatever this computer is playing: another app, a browser tab, a DJ deck.
  const handleToggleSystemAudio = async () => {
    if (!capabilitiesRef.current.edit) return;
    const ae = audioEngineRef.current;
    if (!ae) return;
    if (timelineRef.current.mode === 'playing') {
      showToast('Stop the take first.');
      return;
    }
    cancelDemoLoads();
    const status = ae.getStatus();
    if (status.source === 'mic' && status.liveInput === 'system') {
      beatGridAbortRef.current?.abort();
      beatGridAbortRef.current = null;
      setSongSections(SONG_NONE);
      ae.stopAll();
      expectedMusic.current = NO_MUSIC;
      if (timelineRef.current.isRecording()) timelineRef.current.sampleNow();
      showToast('Computer audio stopped');
      return;
    }
    const desktop = !!window.stageforgeDesktop;
    const epoch = sessionEpochRef.current;
    try {
      // The desktop app has no share dialog for sound, so there it needs a loopback recording device.
      const generation = await ae.startSystemAudio({ picker: !desktop });
      if (epoch !== sessionEpochRef.current || !capabilitiesRef.current.edit) {
        ae.stopSourceGeneration(generation);
        return;
      }
      if (!ae.isSourceGenerationActive(generation)) return;
      beatGridAbortRef.current?.abort();
      beatGridAbortRef.current = null;
      setSongSections(SONG_NONE);
      if (timelineRef.current.isRecording()) {
        timelineRef.current.sampleNow();
      } else {
        setPlaybackTarget('source');
        timelineRef.current.clearResume();
      }
      previewRig();
      showToast('Computer audio on: the lights follow what this computer plays');
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'AbortError' || epoch !== sessionEpochRef.current || !capabilitiesRef.current.edit) return;
      showToast(desktop
        ? name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Computer audio could not access recording devices. Check microphone permission in system settings.'
          : name === 'NotSupportedError'
            ? 'Computer audio in the desktop app needs a loopback device such as Stereo Mix or BlackHole.'
            : name === 'RecordingDeviceProbeError'
              ? 'Computer audio could not open the default microphone to find recording devices. Check that it is available.'
              : 'Computer audio could not open the loopback device. Check that it is enabled and available.'
        : name === 'ShareNeedsClick' ? 'Select Computer audio again to open the share dialog.'
        : name === 'NotFoundError' ? 'No sound was shared. Choose Entire screen or a tab, and switch on “Also share audio”.'
        : name !== 'NotSupportedError' ? 'Computer audio was not shared.'
        : 'Computer audio is not available in this browser. Chrome and Edge can share it.');
    }
  };

  const clearActiveLiveWall = () => {
    const stream = liveWallStream.current;
    if (!stream) return;
    liveWallStream.current = null;
    activeWallCamera.current = null;
    stream.getTracks().forEach(track => track.stop());
    engineRef.current?.clearLiveScreen();
    setLiveWall(null);
  };

  const stopLiveWall = () => {
    const request = liveWallRequest.current;
    const hadStream = !!liveWallStream.current;
    liveWallRequest.current = null;
    request?.abort();
    clearActiveLiveWall();
    if (request) {
      setLiveWallOpening(false);
      openingWallCamera.current = null;
    }
    return !!request || hadStream;
  };
  stopLiveWallRef.current = stopLiveWall;

  const selectWallCamera = (id: string | null) => {
    liveCameraIdRef.current = id;
    setLiveCameraId(id);
  };

  const publishWallCameras = (list: LiveCamera[]) => {
    liveCamerasRef.current = list;
    setLiveCameras(list);
  };

  const chooseWallCamera = (camera: LiveCamera) => {
    selectWallCamera(camera.id);
    saveCameraChoice(camera.label);
  };

  const handleLiveWall = async (source: LiveWallSource | null, picked?: LiveCamera) => {
    if (!capabilitiesRef.current.edit) return;
    if (!source) {
      if (stopLiveWall()) showToast('Live video stopped');
      return;
    }
    if (liveWallRequest.current) return;
    if (nativeStage.current?.av?.videoMappings?.some((m) => m.receivers.some((r) => r.wallId === 'main-led'))) {
      showToast('Main LED wall is driven by a video mapping; use Live Inputs to feed it.');
      return;
    }
    const media = navigator.mediaDevices;
    if (!media || (source === 'window' ? !media.getDisplayMedia : !media.getUserMedia)) {
      showToast(source === 'window' ? 'Live window sharing is unavailable in this browser.'
        : 'Live camera capture is unavailable in this browser.');
      return;
    }

    const request = new AbortController();
    liveWallRequest.current = request;
    setLiveWallOpening(true);
    openingWallCamera.current = source === 'camera'
      ? picked ?? liveCamerasRef.current.find(camera => camera.id === liveCameraIdRef.current) ?? null
      : null;
    let stream: MediaStream | undefined;
    try {
      let camera: LiveCamera | null = null;
      let cameras: LiveCamera[] | undefined;
      let listRequest = 0;
      if (source === 'window') {
        stream = await media.getDisplayMedia({ video: true, audio: false });
      } else {
        const opened = await openLiveCamera({
          getUserMedia: options => media.getUserMedia(options),
          enumerateDevices: () => {
            listRequest = ++cameraListRequest.current;
            return media.enumerateDevices();
          },
        }, picked?.id ?? liveCameraIdRef.current, loadCameraChoice(), { signal: request.signal, switchTo: picked });
        ({ stream, camera, cameras } = opened);
      }
      request.signal.throwIfAborted();
      openingWallCamera.current = camera;
      const track = stream.getVideoTracks().find(item => item.readyState === 'live');
      if (!track) throw new DOMException('No live video track', 'NotFoundError');
      const engine = engineRef.current;
      if (!engine || !capabilitiesRef.current.edit) return;

      const adopted = stream;
      await engine.playLiveScreen(adopted, track, request.signal, {
        onFailure: () => {
          if (liveWallStream.current !== adopted) return;
          clearActiveLiveWall();
          showToast('Live video stopped because the wall could not play the feed.');
        },
        onCommit: () => {
          const previous = liveWallStream.current;
          liveWallStream.current = adopted;
          activeWallCamera.current = camera;
          stream = undefined;
          track.addEventListener('ended', () => {
            if (liveWallStream.current === adopted) clearActiveLiveWall();
          }, { once: true });
          previous?.getTracks().forEach(item => item.stop());
          // A newer device refresh owns the picker list even if capture is still playing.
          if (cameras?.length && listRequest === cameraListRequest.current) publishWallCameras(cameras);
          setLiveWall(source);
          setHasPreviewedRig(true);
          if (camera && liveCamerasRef.current.some(item => item.id === camera.id)) chooseWallCamera(camera);
          showToast(source === 'window' ? 'Live video on the wall: only the picture is used, nothing is recorded'
            : camera ? 'Camera on the wall: ' + camera.label : 'Camera on the wall');
        },
      });
    } catch (error) {
      if (request.signal.aborted) return;
      const active = activeWallCamera.current;
      if (active && liveCamerasRef.current.some(item => item.id === active.id)) selectWallCamera(active.id);
      const name = (error as { name?: string } | null)?.name;
      showToast(name === 'OperationError' ? 'The wall could not play the new feed.'
        : source === 'window' ? 'Nothing was shared, so the wall is unchanged.'
        : name === 'NotAllowedError' || name === 'SecurityError' ? 'Camera permission was refused.'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'The requested camera was not found.'
        : name === 'NotReadableError' || name === 'TrackStartError' ? 'The camera is busy or could not be read.'
        : 'No camera could be opened.');
    } finally {
      stream?.getTracks().forEach(track => track.stop());
      if (liveWallRequest.current === request) {
        liveWallRequest.current = null;
        setLiveWallOpening(false);
        openingWallCamera.current = null;
      }
    }
  };
  const handleLiveCamera = (id: string) => {
    const picked = liveCameras.find(item => item.id === id);
    if (!picked || !capabilitiesRef.current.edit || liveWallRequest.current) return;
    if (liveWall === 'camera') void handleLiveWall('camera', picked);
    else chooseWallCamera(picked);
  };
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    const refresh = () => {
      const request = ++cameraListRequest.current;
      media.enumerateDevices().then(devices => {
        if (request !== cameraListRequest.current) return;
        const list = listedCameras(devices);
        if (!list.length && devices.some(device => device.kind === 'videoinput' && !device.label)) return;
        const camera = list.find(item => item.id === openingWallCamera.current?.id)
          ?? list.find(item => item.id === activeWallCamera.current?.id)
          ?? list.find(item => item.id === liveCameraIdRef.current)
          ?? rememberedCamera(list, loadCameraChoice())
          ?? (liveCameraIdRef.current ? list[0] : undefined);
        publishWallCameras(list);
        selectWallCamera(camera?.id ?? null);
      }).catch(() => { /* Live camera can still open the browser's choice. */ });
    };
    refresh();
    media.addEventListener?.('devicechange', refresh);
    return () => {
      cameraListRequest.current++;
      media.removeEventListener?.('devicechange', refresh);
    };
  }, []);

  const handleSaveCue = (cueId: string) => {
    if (!capabilitiesRef.current.edit) return;
    const targetIndex = cuesRef.current.findIndex(c => c.id === cueId);
    const targetName = targetIndex >= 0 ? cuesRef.current[targetIndex].name : 'Cue';
    applyDocumentEdit('Cue list changed', () => {
      previewRig();
      installCues(cuesRef.current.map(c => c.id === cueId ? {
        ...c, tag: 'USER', accent: showState.primaryColor, state: structuredClone(showState), screen: cueScreen(),
      } : c));
    });
    setActiveCueId(cueId);
    setCueModified(false);
    if (cueId !== activeCueId) setFollow(null);
    showToast(
      targetIndex >= 0
        ? `Stored → Cue ${targetIndex + 1} "${targetName}"`
        : `Stored → "${targetName}"`,
    );
  };

  const handleStoreNextCue = () => {
    if (!capabilitiesRef.current.edit) return;
    const liveLook = showStateRef.current;
    const existingNames = new Set(cuesRef.current.map(c => c.name));
    let num = cuesRef.current.length + 1;
    while (existingNames.has(`Cue ${num}`)) num += 1;
    const nextNumber = cuesRef.current.length + 1;
    const nextCueEntry: ShowCue = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `cue-${Date.now()}-${nextNumber}`,
      name: `Cue ${num}`,
      tag: 'USER',
      accent: liveLook.primaryColor,
      state: structuredClone(liveLook),
      screen: cueScreen(),
    };
    applyDocumentEdit('Cue list changed', () => {
      previewRig();
      installCues([...cuesRef.current, nextCueEntry]);
    });
    setActiveCueId(nextCueEntry.id);
    setCueModified(false);
    setFollow(null);
    showToast(`Stored → Cue ${nextNumber} "${nextCueEntry.name}"`);
  };

  const counts = useMemo(() => {
    let fixtures = 0;
    let lasers = 0;
    for (const p of rig.trussPods) {
      for (const f of p.fixtures) {
        fixtures += f.count;
        if (f.type === 'laser') lasers += f.count;
      }
    }
    for (const fx of rig.floorFx) {
      fixtures += fx.count;
      if (fx.type === 'floor_laser') lasers += fx.count;
    }
    return { fixtures, lasers };
  }, [rig]);

  const oneNightCostLabel = useMemo(() => {
    const est = calculateProductionEstimate(rig, studioStage);
    return `${formatUSD(est.oneNightShowTotal)}/NT`;
  }, [rig, studioStage]);

  const manualDirectorLook = (state: ShowState, opening: AudioMetrics['demo']): ShowState => {
    if (!state.autoDirector) return state;
    const reveal = opening && opening.openingStep < 96 && isSignalTower(rigRef.current);
    return {
      ...state,
      ...(reveal ? { beamIntensity: INITIAL_SHOW_STATE.beamIntensity, washIntensity: INITIAL_SHOW_STATE.washIntensity } : {}),
      autoDirector: false,
    };
  };
  const toggleDirector = () => {
    if (!capabilitiesRef.current.edit) return;
    if (!allows(clockModeRef.current, 'autoLD', 'auto_ld')) {
      showToast(`Auto-LD is disabled in ${clockModeRef.current} mode.`);
      return;
    }
    directorArmed.current = true; setFollow(null);
    previewRig();
    const next = !autoDirRef.current;
    if (!next) {
      cancelDemoTrackLoad();
      engineRef.current?.releaseDirector(true);
    }
    autoDirRef.current = next;
    lastDemoTick.current = -1;
    lastAutoSwitchRef.current = performance.now();
    const position = live.audio.get().demo;
    if (next && position) setActiveCueId(null);
    editDeskLook(s => {
      if (!next) return manualDirectorLook(s, position);
      const enabled = { ...s, autoDirector: true };
      return position ? applyDemoLighting(enabled, position, rigRef.current) : enabled;
    });
    showToast(next ? 'Auto-LD on' : 'Manual lighting control');
  };
  // Keep the event-time look current for MIDI holds arriving before React renders.
  const editDeskLook = (update: (state: ShowState) => ShowState, markDirty = true) => {
    showStateRef.current = update(showStateRef.current);
    setShowState(update);
    if (markDirty && capabilitiesRef.current.edit && !viewerModeRef.current) {
      markSessionDirtyRef.current();
    }
  };
  const takeDesk = () => {
    if (!capabilitiesRef.current.edit) return;
    cancelDemoTrackLoad();
    previewRig();
    setCueModified(true);
    if (autoDirRef.current) {
      engineRef.current?.releaseDirector(true);
      showToast('Desk took over from Auto-LD');
    }
    autoDirRef.current = false;
    const opening = live.audio.get().demo;
    editDeskLook(s => manualDirectorLook(s, opening));
  };
  takeDeskRef.current = takeDesk;
  const resumeAutoLights = () => {
    if (autoDirRef.current) return;
    if (timelineRef.current.mode !== 'idle') {
      showToast('Stop the take first.');
      return;
    }
    if (liveDmxRef.current.hasOutputActivity()) {
      showToast('Live output is on. Turn it off in Pro to let the lights follow the music.');
      return;
    }
    toggleDirector();
  };
  const installCues = (next: ShowCue[]) => {
    cuesRef.current = next;
    setCues(next);
  };
  // The spectacle runtime always gets the latest document AND the active bundle assets (drone trajectories).
  const syncSpectacle = () => {
    const doc = fxRef.current.spectacle;
    if (engineRef.current) engineRef.current.spectacleEasy = isEasySky(doc);
    return engineRef.current?.setSpectacleDocument(doc, activeBundleAssets.current);
  };
  const loadEasySky = () => (easySkyModRef.current ? Promise.resolve(easySkyModRef.current) : import('./data/easySky').then((m) => (easySkyModRef.current = m)));
  const installFx = (next?: SpectacleShowFields) => {
    fxRef.current = { spectacle: next?.spectacle, audioLtc: next?.audioLtc };
    setFxVersion((v) => v + 1);
    void syncSpectacle();
    const spec = next?.spectacle;
    if (!isEasySky(spec)) { easySkyClockRef.current = null; easySkyReadyRef.current = null; return; }
    const p: Promise<void> = loadEasySky()
      .then((m) => {
        if (fxRef.current.spectacle !== spec) return;
        m.syncLoadedEasySky(spec, {
          getRig: () => rigRef.current,
          getSpec: () => fxRef.current.spectacle,
          setSpec: (s) => { fxRef.current = { ...fxRef.current, spectacle: s }; setFxVersion((v) => v + 1); },
          sync: syncSpectacle,
          clear: () => installFx({ ...fxRef.current, spectacle: undefined }),
          setClock: (c) => { easySkyClockRef.current = c; },
          readClockState: () => {
            const ae = audioEngineRef.current, tm = ae?.timelineMusic();
            return { map: ae?.getSongMap() ?? ae?.getActiveDemoTrackMap() ?? null, demoStep: tm?.kind === 'demo' ? tm.demoStep : null, bpm: showStateRef.current.bpm || 128, playbackMs: ae?.getPlaybackMs() ?? 0, liveInput: tm?.kind === 'live', hasTake: Boolean(timelineRef.current.read()?.events?.length), doc: fxRef.current.spectacle };
          },
        });
      }).catch(() => { if (easySkyReadyRef.current === p) easySkyReadyRef.current = null; });
    easySkyReadyRef.current = p;
  };
  const toggleEasySky = async (kind: EasySkyKind) => {
    const m = await loadEasySky();
    const cur = fxRef.current.spectacle;
    if (cur && !isEasySky(cur)) return;
    applyDocumentEdit('Effects changed', () => installFx({ ...fxRef.current, spectacle: m.toggleEasySkyDoc(rigRef.current, cur, kind) }));
  };
  const installCableBook = (next?: CableBookDocument) => {
    const copy = next ? structuredClone(next) : undefined;
    cableBookRef.current = copy;
    setCableBook(copy);
  };
  /** New/opened/restored document: camera shots, Wave F spectacle fields, and v27 cable book, then a fresh camera director. */
  const installDocLayers = (
    doc?: { cameraShots?: readonly ShowCameraShot[]; cableBook?: CableBookDocument } & SpectacleShowFields,
    restoringDesk = false,
  ) => {
    if (!restoringDesk) (viewerModeRef.current ? setViewerOverlayMode : setDeskOverlayMode)('off');
    installCameraShots(doc?.cameraShots ?? []);
    installFx(doc);
    installCableBook(doc?.cableBook);
    cameraDirectorRef.current?.resetForNewDocument();
  };
  const installCameraShots = (next: readonly ShowCameraShot[]) => {
    const copy = structuredClone([...next]);
    cameraShotsRef.current = copy;
    setCameraShots(copy);
  };
  const getDirectorBindings = (): DirectorCameraBindings | null => directorBindingsRef.current;
  const syncDirectorImmediately = () => {
    const director = cameraDirectorRef.current;
    const bindings = getDirectorBindings();
    if (!director || !director.isEnabled() || !bindings) return;
    const tl = timelineRef.current.read();
    if (timelineRef.current.isPlaying() || (tl && (tl.events.length > 0 || tl.durationMs > 0) && playbackTarget === 'take')) {
      director.scrubToTimeline(
        bindings,
        { cameraShots: cameraShotsRef.current, timeline: tl, cues: cuesRef.current },
        timelineRef.current.playhead(),
      );
      return;
    }
    const activeCue = activeCueIdRef.current
      ? cuesRef.current.find(c => c.id === activeCueIdRef.current)
      : undefined;
    if (activeCue?.shot) {
      director.triggerCueShot(bindings, activeCue.shot, cameraShotsRef.current, performance.now());
    }
  };
  const handleToggleDirectorView = (enabled: boolean) => {
    const director = cameraDirectorRef.current;
    if (!director) return;
    const bindings = getDirectorBindings();
    director.setEnabled(enabled, bindings);
    if (enabled) {
      demoCameraManual.current = true;
      syncDirectorImmediately();
      showToast('Director View ON — drag viewport anytime to take manual control.');
    } else {
      showToast('Director View OFF');
    }
  };
  handleToggleDirectorViewRef.current = handleToggleDirectorView;
  const handleResumeDirectorView = () => {
    const director = cameraDirectorRef.current;
    if (!director) return;
    const bindings = getDirectorBindings();
    director.resume(bindings);
    demoCameraManual.current = true;
    syncDirectorImmediately();
    showToast('Director View resumed');
  };
  const handleCaptureShowCameraShot = (name: string) => {
    if (!capabilitiesRef.current.edit) return;
    const bindings = getDirectorBindings();
    if (!bindings) {
      showToast('Camera view is not ready yet.');
      return;
    }
    if (bindings.getViewMode() !== 'perspective') {
      showToast('Switch to Perspective view to save a show camera shot.');
      return;
    }
    const p = bindings.perspectiveCamera.position;
    const t = bindings.perspectiveControls.target;
    const res = addShowCameraShot(cameraShotsRef.current, {
      name,
      position: [p.x, p.y, p.z],
      target: [t.x, t.y, t.z],
      fov: bindings.perspectiveCamera.fov,
      zoom: bindings.perspectiveCamera.zoom,
    });
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    applyDocumentEdit('Added show camera shot', () => {
      installCameraShots(res.shots);
    });
    showToast(`Saved show camera shot "${res.added.name}" (v23)`);
  };
  function createCaptureInterlock() {
    return {
      acquireCaptureInterlock: async () => {
        captureInterlockRef.current = true;
        setCaptureInterlockActive(true);
        setFullRateStrobeOptIn(false);
        effectiveFullRateStrobeRef.current = false;
        engineRef.current?.setCaptureOutputInterlock(true);
        engineRef.current?.setFullRateStrobePreview(false);
        // H2: Explicitly disarm all outbound network & timecode transmit toggles so they never auto-rearm afterward.
        showControlRef.current.setMidiMtcTxEnabled(false);
        await Promise.all([
          liveDmxRef.current.disable(),
          showControlRef.current.setArtnetTcTxEnabled(false),
          showControlRef.current.setOscTxEnabled(false),
        ]);
        liveDmxRef.current.disarm();
      },
      releaseCaptureInterlock: () => {
        captureInterlockRef.current = false;
        setCaptureInterlockActive(false);
        engineRef.current?.setCaptureOutputInterlock(false);
      },
    };
  }

  function createOfflineExportHost(overrides?: Partial<OfflineExportHost>): OfflineExportHost {
    const baseFrame = (look: ShowState, volume = 0.72) => ({
      cueId: '', camera: 'foh' as const, volume, bump: EMPTY_BUMP, look, music: NO_MUSIC,
      screen: { target: 'main-led' as const, kind: 'none' as const, name: '', playing: false, offsetSeconds: 0 },
    });
    return {
      getOfflineSessionHost: () => engineRef.current?.getOfflineSessionHost() ?? null,
      getStillHost: () => engineRef.current?.getCaptureBindings().stillHost ?? null,
      getCameraBindings: () => {
        const b = engineRef.current?.getCaptureBindings();
        if (!b) return null;
        return {
          ...b,
          setViewMode: (mode) => {
            setViewMode(mode);
            b.setViewMode(mode);
          },
        };
      },
      getCameraTrack: () => ({
        cameraShots: cameraShotsRef.current,
        cues: cuesRef.current,
        timeline: timelineRef.current.read(),
      }),
      getLiveInputBlockingReason: () => {
        if (webXrPhaseRef.current !== 'disabled') {
          return 'Exit VR before starting offline video export.';
        }
        if (showControlRef.current.runtime.ltc?.busy) {
          return 'Stop live Audio LTC before export.';
        }
        const info = audioEngineRef.current?.getOfflineAudioInfo();
        if (info?.source === 'mic') {
          return 'Offline video export cannot run while live microphone or system audio input is active. Switch to a loaded audio file or built-in synth first.';
        }
        if (
          showStateRef.current.led.enabled
          && showStateRef.current.led.visualMode === 'custom'
          && showStateRef.current.led.customMediaUrl === LIVE_WALL_URL
        ) {
          return 'Offline video export cannot run while a live camera feed is assigned to the LED wall. Switch to a video file or visual mode first.';
        }
        return null;
      },
      getAudioSourceSpec: (atMs = 0) => {
        const info = audioEngineRef.current?.getOfflineAudioInfo();
        const st = showStateRef.current;
        const take = timelineRef.current.read();
        let hasM = false, hasV = false, hasB = false;
        for (const e of take?.events ?? []) {
          if (e.atMs > atMs) break;
          if (e.music) hasM = true;
          if (e.volume !== undefined) hasV = true;
          if (e.look?.bpm !== undefined) hasB = true;
        }
        const src = info?.source;
        const initMusic = src === 'file' && info?.file
          ? { kind: 'file' as const, name: info.file.name, playing: true }
          : src === 'synth'
            ? { kind: 'demo' as const, name: info!.trackName, playing: true }
            : st.autoDirector
              ? { kind: 'demo' as const, name: 'Arena Anthem', playing: true }
              : expectedMusic.current;
        const initLook = src === 'synth' && info?.bpm ? { ...st, bpm: info.bpm } : st;
        const res = (hasM || hasV || hasB) && take
          ? resolveTakeFrame(take, atMs, { ...baseFrame(initLook, info?.volume ?? 0.72), music: initMusic }, true)
          : null;
        const vol = res ? res.volume : (info?.volume ?? 0.72);
        const bpm = res?.look?.bpm || initLook.bpm || 120;
        const cue = (hasM || hasB) && res ? res.music : initMusic;
        if (!cue || cue.playing === false || cue.kind === 'none' || cue.kind === 'live') return { kind: 'none' };
        const off = cue.offsetSeconds || 0;
        const applied = (hasM || hasB) && atMs > 0;
        if (cue.kind === 'demo') {
          const b = (hasM || hasB) ? bpm : src === 'synth' ? info!.bpm : st.autoDirector ? (st.bpm || 128) : bpm;
          const step = cue.demoStep ?? off * b / 15;
          return { kind: 'demo', bpm: b, volume: vol, trackName: cue.name || 'Demo Score', ...(step ? { startStep: step } : {}), ...(applied ? { rangeOffsetApplied: true } : {}) };
        }
        const same = src === 'file' && info?.file && (info.file.name === cue.name || info.trackName === cue.name);
        const f = same ? info.file : cue.name && assets.current.get('file:' + cue.name)?.file;
        return f ? {
          kind: 'file', source: f, trackName: cue.name || f.name, bpm: same ? info.bpm : bpm, volume: vol,
          ...(same ? { beatGrid: info.beatGrid, trackMap: info.demoTrackMap, expectedDurationSec: info.durationSec } : {}),
          ...(off ? { audioOffsetMs: Math.round(off * 1000) } : {}),
          ...(applied ? { rangeOffsetApplied: true } : {}),
        } : { kind: 'none' };
      },
      getTakeVisuals: () => {
        const engine = engineRef.current;
        if (!engine) return;
        return {
          engine, take: timelineRef.current.read(), wallLook,
          readDesk: (sampleScreen) => ({ ...baseFrame(showStateRef.current),
            screen: sampleScreen ? readScreenRef.current() : screenRef.current, bump: liveBumpRef.current }),
          suspendCuePreview: () => {
            const preview = cuePreviewRef.current;
            const levels = engine.getCuePreviewLevels();
            const now = performance.now();
            cancelAnimationFrame(cuePreviewRafRef.current);
            return () => {
              if (engineRef.current !== engine) return;
              const active = cuePreviewRef.current;
              if (active === preview && active?.kind === 'running') {
                installCuePreview(active.descriptor, now - active.startedAt, true);
              } else {
                const current = active === preview ? levels : active && currentCuePreviewLevels();
                if (current) engine.setCuePreviewLevels(current.beamIntensity, current.washIntensity);
                else engine.clearCuePreviewLevels();
              }
            };
          },
        };
      },
      // Wave F (FL11/FL15): runtime ready with the latest doc, LTC audio prep, governor prewarm, show-time map.
      prepareSpectacleReady: async () => {
        await easySkyReadyRef.current;
        await syncSpectacle();
      },
      getOfflineLtc: () => ({ config: fxRef.current.audioLtc, ...showControlRef.current.settings }),
      getAvOfflineExportVideos: (showSeconds) => engineRef.current?.getAvHost()?.getOfflineExportVideos(showSeconds) ?? [],
      getOwnShow: () => {
        const eng = engineRef.current;
        if (
          !eng
          || !ownShowMap()
          || eng.getCaptureBindings().getViewMode() !== 'perspective'
          || eng.isWebXrSessionActive()
        ) return null;
        return {
          rig: rigRef.current,
          reducedMotion: prefersReducedMotionRef.current,
          camera: activeCameraRef.current,
          setCameraPreset: (p) => eng.setCameraPreset(p),
        };
      },
      ...overrides,
    };
  }

  const handlePromoteLocalShotToShow = (shot: {
    readonly name: string;
    readonly position: readonly [number, number, number];
    readonly target: readonly [number, number, number];
    readonly fov: number;
    readonly zoom?: number;
    readonly projection: 'perspective' | 'orthographic';
  }): { readonly ok: boolean; readonly error?: string; readonly name?: string } => {
    if (!capabilitiesRef.current.edit) {
      return { ok: false, error: 'Show editing is disabled in read-only mode.' };
    }
    const res = promoteLocalShotToShowShot(cameraShotsRef.current, shot);
    if (!res.ok) return { ok: false, error: res.error };
    applyDocumentEdit('Added show camera shot', () => {
      installCameraShots(res.shots);
    });
    return { ok: true, name: res.added.name };
  };
  const handleJumpShowCameraShot = (shot: ShowCameraShot) => {
    const bindings = getDirectorBindings();
    if (!bindings) return;
    demoCameraManual.current = true;
    previewRig();
    const ok = cameraDirectorRef.current?.jumpToShot(bindings, shot) ?? false;
    showToast(ok ? `Jumped to "${shot.name}"` : 'Camera jump is unavailable while VR is active.');
  };
  const handleUpdateShowCameraShot = (updated: ShowCameraShot): boolean => {
    if (!capabilitiesRef.current.edit) return false;
    if (timelineRef.current.mode !== 'idle') {
      showToast('Stop take recording or playback before editing camera shot lenses.');
      return false;
    }
    if (!cameraShotsRef.current.some((s) => s.id === updated.id)) return false;
    applyDocumentEdit('Updated camera shot lens', () => {
      installCameraShots(cameraShotsRef.current.map((s) => (s.id === updated.id ? updated : s)));
    });
    return true;
  };
  const handleDeleteShowCameraShot = (shotId: string) => {
    if (!capabilitiesRef.current.edit) return;
    if (timelineRef.current.mode !== 'idle') {
      showToast('Stop take recording or playback before deleting a show camera shot.');
      return;
    }
    const existing = cameraShotsRef.current.find(s => s.id === shotId);
    if (!existing) return;
    const currentTimeline = timelineRef.current.read();
    const pruned = removeShowCameraShot(cameraShotsRef.current, cuesRef.current, currentTimeline, shotId);
    applyDocumentEdit('Removed show camera shot', () => {
      installCameraShots(pruned.shots);
      installCues(pruned.cues);
      if (pruned.timeline !== currentTimeline) timelineRef.current.replace(pruned.timeline, 'keep');
    });
    showToast(`Removed show camera shot "${existing.name}"`);
  };
  const handleBindCueCameraShot = (cueId: string, binding: CameraShotBinding | null) => {
    if (!capabilitiesRef.current.edit) return;
    if (binding && !cameraShotsRef.current.some(s => s.id === binding.id)) {
      showToast('Selected camera shot no longer exists.');
      return;
    }
    const nextCues = bindCueCameraShot(cuesRef.current, cueId, binding);
    applyDocumentEdit('Updated cue camera shot', () => {
      installCues(nextCues);
    });
    const cue = nextCues.find(c => c.id === cueId);
    if (binding) {
      const shotName = cameraShotsRef.current.find(s => s.id === binding.id)?.name ?? binding.id;
      showToast(`Bound "${shotName}" to ${cue?.name ?? 'cue'}`);
    } else {
      showToast(`Unbound camera shot from ${cue?.name ?? 'cue'}`);
    }
  };
  const handleSetTimelineCameraShot = (atMs: number, binding: CameraShotBinding | null) => {
    if (!capabilitiesRef.current.edit) return;
    if (timelineRef.current.mode !== 'idle') {
      showToast('Pause or stop take playback before editing camera markers.');
      return;
    }
    const currentTimeline = timelineRef.current.read();
    if (!currentTimeline || currentTimeline.events.length === 0) {
      showToast('Record or open a take before placing timeline camera markers.');
      return;
    }
    if (binding && !cameraShotsRef.current.some(s => s.id === binding.id)) {
      showToast('Selected camera shot no longer exists.');
      return;
    }
    const clampedAtMs = Math.max(0, Math.min(currentTimeline.durationMs, Math.round(atMs)));
    const nextTimeline = setTimelineCameraShotAt(currentTimeline, clampedAtMs, binding);
    applyDocumentEdit('Updated camera track marker', () => {
      timelineRef.current.replace(nextTimeline, 'keep');
      if (clampedAtMs > 0) timelineRef.current.seek(clampedAtMs);
    }, { takeOnly: true });
    if (binding && cameraDirectorRef.current?.isEnabled()) {
      cameraDirectorRef.current.scrubToTimeline(
        getDirectorBindings(),
        { cameraShots: cameraShotsRef.current, timeline: nextTimeline, cues: cuesRef.current },
        clampedAtMs,
      );
    }
    showToast(binding ? `Placed camera marker at ${(clampedAtMs / 1000).toFixed(1)}s` : 'Removed camera marker');
  };
  const readAuthoredDocument = (media?: WallMediaSlot, replaceLook = false, resetShowcaseLook = false): AuthoredDocument => ({
    rig: rigRef.current,
    stage: stageWithExportedIds(nativeStage.current),
    crowd: crowdRef.current,
    interchange: interchangeRef.current,
    bundleAssets: activeBundleSelection.current,
    wallMedia: media && {
      ...media,
      fileId: historyMedia.track(assets.current.get(media.kind + ':' + media.name)?.file),
    },
    mvrReport: lastMvrReportRef.current,
    cues: cuesRef.current,
    cameraShots: cameraShotsRef.current,
    fx: fxRef.current,
    cableBook: cableBookRef.current,
    takeSnapshot: timelineRef.current.readTakeSnapshot(),
    ...(resetShowcaseLook ? { showcaseLookDefaults: {
      tilt: showStateRef.current.laser.tilt,
      tourText: showStateRef.current.led.tourText,
    } } : {}),
    ...(replaceLook ? {
      look: { ...showStateRef.current, led: { ...stripLegacyLiveWall(showStateRef.current).led, customMediaUrl: null } },
      screen: screenRef.current,
      expectedMusic: expectedMusic.current,
      activeCueId: activeCueIdRef.current,
    } : {
      projectors: showStateRef.current.laser.projectors,
      audioMap: showStateRef.current.audioMap,
      concertOptics: showStateRef.current.concertOptics,
    }),
  });
  const updateHistoryControls = () => {
    const retainedMedia = new Set<number | undefined>();
    documentHistory.forEachState(state => {
      retainedMedia.add(state.wallMedia?.fileId);
    });
    historyMedia.retain(retainedMedia);
    refreshHistoryControls(count => count + 1);
  };
  const invalidatePreflight = () => setPreflightAcks(prev => ({
    ...prev, checkedRevision: null, acknowledgedRows: {}, acknowledgedLasers: {},
  }));
  const documentMediaBytes = (state: Partial<AuthoredDocument>) => {
    const entries = new Map<string, number>();
    const available = new Set(state.bundleAssets?.availableDigests);
    for (const asset of state.bundleAssets?.entries ?? []) {
      if (available.has(asset.sha256)) entries.set(asset.sha256, asset.bytes);
    }
    const fileId = state.wallMedia?.fileId;
    if (fileId !== undefined) entries.set('wall:' + fileId, historyMedia.bytes(fileId));
    return entries;
  };
  const recordDirectDocumentHistory = (before: AuthoredDocument, after: AuthoredDocument) => {
    documentHistory.record(before, after, documentMediaBytes);
    markHistoryMutated(true);
    updateHistoryControls();
    aiBridgeRef.current?.notifyDocumentChanged();
    if (localDesignMode.current !== 'document') queueDesign(rigRef.current);
  };
  const applyDocumentEdit = (
    reason: string, apply: () => void,
    { mode = 'edit', wallMedia, replaceLook, resetShowcaseLook, gesture, takeOnly, preserveSession }: {
      mode?: 'edit' | 'switch' | 'restore'; wallMedia?: WallMediaSlot; replaceLook?: boolean; gesture?: symbol;
      resetShowcaseLook?: boolean; takeOnly?: boolean; preserveSession?: boolean;
    } = {},
  ): boolean => {
    if (!capabilitiesRef.current.edit) return false;
    const trackEdit = mode === 'edit' && !deskSnapshotRef.current;
    const previousBundle = trackEdit ? activeBundleAssets.current?.retain() : undefined;
    let recorded = false;
    try {
      const before = trackEdit ? readAuthoredDocument(wallMedia, replaceLook, resetShowcaseLook) : undefined;
      const prevRig = rigRef.current;
      const prevSpec = fxRef.current.spectacle;
      stopLiveOutputBeforeStructuralChange(`${reason} — re-run pre-flight.`, takeOnly);
      invalidatePreflight();
      apply();
      if (mode !== 'restore' && rigRef.current !== prevRig && fxRef.current.spectacle === prevSpec && easySkyModRef.current && isEasySky(prevSpec)) {
        const r = easySkyModRef.current.rebuildEasySkyOnRigChange(prevSpec, rigRef.current);
        if (r.changed) installFx({ ...fxRef.current, spectacle: r.next });
      }
      markMvrEdit();
      if (deskSnapshotRef.current) {
        markSessionDirtyRef.current();
        return false;
      }
      if (mode === 'switch') {
        resetMvrDocument();
        documentHistory.clear();
        capturedAiProbe.current?.reference.release();
        capturedAiProbe.current = undefined;
        resetSessionForSwitchRef.current(Boolean(preserveSession));
      } else {
        markSessionDirtyRef.current();
      }
      markHistoryMutated(mode === 'edit');
      if (before) {
        recorded = documentHistory.record(before, readAuthoredDocument(wallMedia, replaceLook, resetShowcaseLook), documentMediaBytes, gesture);
      }
      if (mode !== 'restore') updateHistoryControls();
      return recorded;
    } finally {
      previousBundle?.release();
    }
  };
  const restoreWallMedia = ({ kind, name, fileId }: NonNullable<AuthoredDocument['wallMedia']>, fromId?: number) => {
    const key = kind + ':' + name;
    const current = assets.current.get(key);
    // An unrelated upload may have replaced this name since the history entry.
    if (current?.file !== historyMedia.get(fromId)) return;
    const file = historyMedia.get(fileId);
    if (file) {
      registerAsset(kind, file);
      return;
    }
    const referenced = referencedFiles({ music: expectedMusic.current, screen: screenRef.current },
      cuesRef.current, timelineRef.current.read(), nativeStage.current, assetKey => assets.current.has(assetKey));
    if (referenced.has(key) || !current) return;
    assets.current.delete(key);
    if (current.url) releaseUrl(current.url);
    setLinkedVersion(v => v + 1);
  };
  const remapRigInhibits = useCallback((keys?: ReadonlyMap<string, string>) => {
    if (!keys) return;
    setPreflightAcks(prev => ({
      ...prev,
      inhibitedLasers: Object.fromEntries(Object.entries(prev.inhibitedLasers).flatMap(([key, revision]) => {
        const retained = keys.get(key);
        return retained ? [[retained, revision]] : [];
      })),
    }));
  }, []);
  const stepDocumentHistory = (direction: 'undo' | 'redo') => {
    if (!capabilitiesRef.current.edit || deskSnapshotRef.current || designerOpenRef.current || timelineRef.current.isRecording() ||
        document.querySelector('dialog[open],[aria-modal=true]')) return false;
    const stepped = documentHistory.step(direction, (change, from) => applyDocumentEdit(
      direction === 'undo' ? 'Document edit undone' : 'Document edit redone', () => {
        const designChanged = 'rig' in change || 'stage' in change || 'crowd' in change;
        if (change.rig) {
          remapRigInhibits(laserReferenceTransition(rigRef.current, change.rig));
          rigRef.current = change.rig;
          setRig(change.rig);
          apcResetRig.current(false, false);
        }
        if ('stage' in change) setStageDirect(change.stage);
        if ('crowd' in change) setCrowdDirect(change.crowd);
        if ('interchange' in change) interchangeRef.current = change.interchange;
        if ('bundleAssets' in change) {
          const selection = change.bundleAssets;
          const reference = selection && bundleAssetStore.retainEntries(selection.entries, selection.availableDigests, selection.corruptDigests);
          try { installBundleAssets(reference); }
          finally { reference?.release(); }
        }
        if ('mvrReport' in change) installMvrReport(change.mvrReport ?? null);
        if (change.cues) {
          installCues(change.cues);
          if (!change.cues.some(cue => cue.id === activeCueIdRef.current)) {
            activeCueIdRef.current = null;
            setActiveCueId(null);
            setCueModified(false);
          }
          setFollow(null);
        }
        if (change.cameraShots) {
          installCameraShots(change.cameraShots);
        }
        if ('fx' in change) installFx(change.fx);
        if ('cableBook' in change) installCableBook(change.cableBook);
        if ('takeSnapshot' in change) {
          const nextSnap = change.takeSnapshot ?? {};
          timelineRef.current.replaceTakeSnapshot(nextSnap);
          takeMetaExplicitRef.current = nextSnap.timeline?.frameRate !== undefined || nextSnap.timeline?.timecodeOffsetMs !== undefined;
          showControlRef.current.syncFromShowTimeline(nextSnap.timeline);
          if (nextSnap.timeline && (nextSnap.timeline.events.length > 0 || nextSnap.timeline.durationMs > 0)) {
            setPlaybackTarget('take');
          }
        }
        if (change.wallMedia) restoreWallMedia(change.wallMedia, from.wallMedia?.fileId);
        if (change.expectedMusic) {
          audioEngineRef.current?.stopAll();
          expectedMusic.current = change.expectedMusic;
        }
        if (change.screen) setScreen(change.screen);
        if (change.look || change.screen) {
          stopLiveWallRef.current();
          const look = wallLook(change.look ?? showStateRef.current, screenRef.current);
          editDeskLook(() => look);
          replayLook.current = look;
          autoDirRef.current = look.autoDirector;
          engineRef.current?.releaseDirector(false);
          audioEngineRef.current?.setBpm(look.bpm);
        }
        if ('activeCueId' in change) {
          activeCueIdRef.current = change.activeCueId ?? null;
          setActiveCueId(activeCueIdRef.current);
        }
        if (change.look || change.screen || 'activeCueId' in change) {
          setCueModified(differsFromCue(showStateRef.current,
            cuesRef.current.find(cue => cue.id === activeCueIdRef.current), screenRef.current));
        }
        if ('projectors' in change || 'audioMap' in change) {
          const restoreReferences = <T extends Partial<ShowState>>(look: T) => restoreLaserReferences(look, from, change);
          showStateRef.current = restoreReferences(showStateRef.current);
          setShowStateRaw(restoreReferences);
          replayLook.current = restoreReferences(replayLook.current);
        }
        if ('concertOptics' in change) {
          const restoredOptics = change.concertOptics && !isDefaultConcertOptics(change.concertOptics)
            ? cloneConcertOptics(change.concertOptics)
            : undefined;
          const applyOptics = <T extends Partial<ShowState>>(look: T): T => {
            const copy = { ...look };
            if (restoredOptics) copy.concertOptics = cloneConcertOptics(restoredOptics);
            else delete copy.concertOptics;
            return copy;
          };
          showStateRef.current = applyOptics(showStateRef.current);
          setShowStateRaw(applyOptics);
          replayLook.current = applyOptics(replayLook.current);
          setDetroitRuntimeOverlay(null);
          engineRef.current?.releaseDetroitOpticsOverride(false);
          engineRef.current?.setShowState(showStateRef.current);
          setCueModified(differsFromCue(showStateRef.current,
            cuesRef.current.find(cue => cue.id === activeCueIdRef.current), screenRef.current));
          if (localDesignMode.current === 'attached') queueDesign(rigRef.current);
        }
        if (change.showcaseLookDefaults) applyShowcaseLookDefaults(change.showcaseLookDefaults);
        if (!hasMainWall(rigRef.current, nativeStage.current)) stopLiveWallRef.current();
        if ('takeSnapshot' in change) {
          const lastWallMs = nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0;
          wallClock.set(0, false, Math.max(change.takeSnapshot?.timeline?.durationMs ?? 0, lastWallMs));
          scheduleTakeRecoveryRef.current(1000);
        } else if ('stage' in change) wallClock.refresh();
        if (designChanged) {
          if (localDesignMode.current === 'attached') queueDesign(rigRef.current);
          previewRig();
        }
      }, { mode: 'restore' },
    ));
    if (stepped) {
      aiBridgeRef.current?.notifyDocumentChanged();
      updateHistoryControls();
    }
    return stepped;
  };
  historyActionRef.current = stepDocumentHistory;
  commitAuthoredConcertOpticsRef.current = (nextOptics, releaseDetroitOverride, keepDirector) => {
    if (!capabilitiesRef.current.edit) return;
    const before = readAuthoredDocument();
    if (!(keepDirector && autoDirRef.current && isEasyStageRig(rigRef.current))) takeDesk();
    if (releaseDetroitOverride) engineRef.current?.releaseDetroitOpticsOverride(false);
    const applyNext = (s: ShowState): ShowState => {
      const copy = { ...s };
      if (nextOptics && !isDefaultConcertOptics(nextOptics)) {
        copy.concertOptics = cloneConcertOptics(nextOptics);
      } else {
        delete copy.concertOptics;
      }
      return copy;
    };
    editDeskLook(applyNext);
    replayLook.current = applyNext(replayLook.current);
    engineRef.current?.setShowState(showStateRef.current);
    const after = readAuthoredDocument();
    if (deskSnapshotRef.current) return;
    recordDirectDocumentHistory(before, after);
  };
  const installMvrReport = (report: MvrReportRecord | null) => {
    lastMvrReportRef.current = report;
    setLastMvrReport(report);
  };

  const applyRig = useCallback((
    next: RigConfig, saveNow = false, mode: 'edit' | 'document' | 'preset' | 'replace' | 'transient' | 'concert' = 'edit', retainUnits = mode === 'edit',
  ) => {
    if (!capabilitiesRef.current.edit) return;
    apcResetRig.current(mode !== 'edit', mode === 'document' || mode === 'transient' ||
      ((mode === 'preset' || mode === 'concert') && isSignalTower(next)));
    const replacing = mode === 'document' || mode === 'preset' || mode === 'replace' || mode === 'concert';
    if (replacing) updateBuildLabel('Build');
    if (replacing || !hasMainWall(next, nativeStage.current)) stopLiveWallRef.current();
    if (replacing) stopAllAvLiveRef.current();
    if (replacing) advanceInputDocument();
    if (mode === 'edit' && !deskSnapshotRef.current) {
      // Only a deliberate rename/venue edit carries saved shots to the new key; history and replacements just re-derive it.
      const prevShotDocId = deriveShowShotDocumentId(rigRef.current);
      const nextShotDocId = deriveShowShotDocumentId(next);
      if (nextShotDocId !== prevShotDocId) {
        void import('./data/savedShots')
          .then((m) => m.migrateSavedShotsDocumentKey(prevShotDocId, nextShotDocId))
          .catch(() => {});
      }
    }
    if (mode !== 'concert') cancelDemoTrackLoad();
    if (mode !== 'document' && mode !== 'transient') {
      const keys = retainUnits ? laserReferenceTransition(rigRef.current, next) : new Map<string, string>();
      remapRigInhibits(keys);
      if (keys) {
        const remap = <T extends Partial<ShowState>>(look: T) => remapLaserReferences(look, keys);
        showStateRef.current = remap(showStateRef.current);
        setShowStateRaw(remap);
        replayLook.current = remap(replayLook.current);
        const remapCues = (list: ShowCue[]) => list.map(cue => {
          const state = remap(cue.state);
          return state === cue.state ? cue : { ...cue, state };
        });
        installCues(remapCues(cuesRef.current));
        timelineRef.current.remapLooks(remap);
      }
    }
    if (retainUnits) {
      const retained = pruneRemovedFixtureInterchange(interchangeRef.current, next);
      interchangeRef.current = retireSupersededFixtureFocus(retained, rigRef.current, next);
    }
    if (mode === 'document' || mode === 'preset' || mode === 'concert') {
      flushDesign();
      localDesignMode.current = mode === 'concert' ? 'preset' : mode;
    } else {
      if (next.schemaVersion !== 1 && !isPristinePreset(next)) next = { ...next, schemaVersion: 1 };
      if (mode !== 'transient') {
        const stage = pruneOrganization(next, nativeStage.current);
        if (stage !== nativeStage.current) setStageDirect(stage);
        queueDesign(next, saveNow, mode === 'replace');
      }
    }
    rigRef.current = next;
    setRig(next);
  }, [flushDesign, queueDesign, cancelDemoTrackLoad, advanceInputDocument, remapRigInhibits]);

  applyConcertStageRef.current = (bundle) => {
    stopLiveOutputBeforeStructuralChange('Switched venue for Detroit Concert — re-run pre-flight.');
    invalidatePreflight();
    installInterchange(undefined, undefined);
    setCrowdDirect(undefined);
    applyRig(bundle.rig, false, 'concert', false);
    installStage(bundle.stage, bundle.rig);
    engineRef.current?.rebuildRig(bundle.rig, bundle.stage, undefined);
    engineRef.current?.previewRig();
  };

  const gizmoBlocked = liveDmx.armed || liveDmx.isLive || liveDmx.busy || liveDmx.hasOutputActivity()
    || webXrOutputBlocked || Boolean(designerRig) || timeline.mode !== 'idle';
  const gizmoCommitStateRef = useRef({
    gizmoBlocked,
    gizmoDocRevision,
    linkedWorkspaceActive,
    selectedGizmoCaps,
    linkedSelection,
    selectionFilter,
    applyDocumentEdit,
    applyRig,
    installStage,
    previewRig,
    checkLayerEdit,
  });
  gizmoCommitStateRef.current = {
    gizmoBlocked,
    gizmoDocRevision,
    linkedWorkspaceActive,
    selectedGizmoCaps,
    linkedSelection,
    selectionFilter,
    applyDocumentEdit,
    applyRig,
    installStage,
    previewRig,
    checkLayerEdit,
  };

  const handleToggleGizmoMode = (requestedMode: GizmoMode) => {
    const state = gizmoCommitStateRef.current;
    if (!state.linkedWorkspaceActive || !capabilitiesRef.current.edit || state.gizmoBlocked) return;
    if (!state.linkedSelection || !matchesSelectionFilter(state.selectionFilter, state.linkedSelection.organizationKey)) return;
    const caps = state.selectedGizmoCaps;
    if (!caps.supported) return;
    if (requestedMode === 'translate' && !caps.translate) return;
    if (requestedMode === 'rotate' && !caps.rotate) return;
    setMoveFixture3D(false);
    setGizmoMode((prev) => (prev === requestedMode ? null : requestedMode));
  };

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setGizmoListener({
      onDetached: () => setGizmoMode((prev) => (prev === null ? prev : null)),
      onCommit: (payload: GizmoCommitPayload) => {
        const state = gizmoCommitStateRef.current;
        if (!capabilitiesRef.current.edit || state.gizmoBlocked || designerOpenRef.current) {
          engine.cancelTransformGizmo(true);
          setGizmoMode((prev) => (prev === null ? prev : null));
          return false;
        }
        if (spectacleGizmoRef.current?.(payload)) return true;
        if (payload.docRevision !== state.gizmoDocRevision) {
          engine.cancelTransformGizmo(true);
          setGizmoMode((prev) => (prev === null ? prev : null));
          return false;
        }
        try {
          const selKey = payload.start.fixture ? fixtureSelectionKey(payload.start.fixture) : undefined;
          const legacyUuid = selKey ? interchangeRef.current?.mvr?.uuids?.[selKey] : undefined;
          const commit = vtModRef.current?.commitGizmoPose;
          if (!commit) return false;
          const result = commit(
            rigRef.current,
            nativeStage.current,
            payload.start,
            payload.next,
            payload.mode,
            legacyUuid,
          );
          if (result.kind === 'fixture') {
            if (!state.checkLayerEdit(result.rig, nativeStage.current)) {
              engine.cancelTransformGizmo(true);
              setGizmoMode((prev) => (prev === null ? prev : null));
              return false;
            }
            const movedUnit = findFixtureBySelectionKey(placeFixtures(result.rig), result.selectionKey);
            state.applyDocumentEdit(payload.mode === 'rotate' ? 'Fixture rotated' : 'Fixture moved', () => {
              state.applyRig(result.rig, true, localDesignMode.current === 'preset' ? 'replace' : 'edit', true);
              state.previewRig();
            });
            if (movedUnit) setLinkedTarget(linkedFixtureTarget(movedUnit));
            return true;
          } else if (result.kind === 'truss' || result.kind === 'scenery') {
            if (!state.checkLayerEdit(result.rig, nativeStage.current)) {
              engine.cancelTransformGizmo(true);
              setGizmoMode((prev) => (prev === null ? prev : null));
              return false;
            }
            const label = result.kind === 'truss'
              ? (payload.mode === 'rotate' ? 'Truss rotated' : 'Truss moved')
              : (payload.mode === 'rotate' ? 'Scenic prop rotated' : 'Scenic prop moved');
            state.applyDocumentEdit(label, () => {
              state.applyRig(result.rig, true, localDesignMode.current === 'preset' ? 'replace' : 'edit', true);
              state.previewRig();
            });
            setLinkedTarget(
              result.kind === 'truss'
                ? { kind: 'truss', id: result.podId, organizationKind: 'truss' }
                : { kind: 'prop', id: result.propId, organizationKind: 'scenery' },
            );
            return true;
          } else {
            if (!state.checkLayerEdit(rigRef.current, result.stage)) {
              engine.cancelTransformGizmo(true);
              setGizmoMode((prev) => (prev === null ? prev : null));
              return false;
            }
            const label = result.kind === 'model'
              ? (payload.mode === 'rotate' ? '3D model rotated' : '3D model moved')
              : result.kind === 'span'
                ? 'Truss span moved'
                : 'Stage prop moved';
            state.applyDocumentEdit(label, () => {
              state.installStage(result.stage, rigRef.current);
              state.previewRig();
            });
            if (result.kind === 'model') {
              setLinkedTarget({ kind: 'model', id: result.modelId });
            } else if (result.kind === 'span') {
              setLinkedTarget({ kind: 'truss', id: result.spanId, organizationKind: 'span' });
            } else {
              setLinkedTarget({ kind: 'prop', id: result.propId, organizationKind: 'prop' });
            }
            return true;
          }
        } catch (error) {
          engine.cancelTransformGizmo(true);
          setGizmoMode((prev) => (prev === null ? prev : null));
          showToast(error instanceof Error ? error.message : 'Could not apply 3D transform.');
          return false;
        }
      },
    });
    return () => {
      engine.setGizmoListener(undefined);
    };
  }, [showToast]);

  useEffect(() => {
    const engine = engineRef.current;
    const canAttach = Boolean(
      gizmoMode
      && linkedWorkspaceActive
      && capabilities.edit
      && !gizmoBlocked
      && linkedSelection
      && selectedGizmoStartPose
      && !linkedSelection.locked
      && matchesSelectionFilter(selectionFilter, linkedSelection.organizationKey)
      && selectedGizmoCaps.supported
      && (gizmoMode === 'translate' ? selectedGizmoCaps.translate : selectedGizmoCaps.rotate),
    );
    if (!canAttach) {
      if (gizmoMode !== null) setGizmoMode(null);
      engine?.setTransformGizmo(null, null, null, gizmoDocRevision);
      return;
    }
    const ok = engine?.setTransformGizmo(gizmoMode, selectedGizmoStartPose, selectedGizmoCaps, gizmoDocRevision);
    if (ok === false) setGizmoMode(null);
  }, [
    gizmoMode,
    linkedWorkspaceActive,
    capabilities.edit,
    gizmoBlocked,
    linkedSelection,
    selectedGizmoStartPose,
    selectedGizmoCaps,
    gizmoDocRevision,
    viewMode,
    selectionFilter,
  ]);

  useEffect(() => {
    if (!gizmoMode) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        const revertedDrag = engineRef.current?.cancelTransformGizmo(false) ?? false;
        if (!revertedDrag) setGizmoMode(null);
      }
    };
    const onBlur = () => {
      engineRef.current?.cancelTransformGizmo(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [gizmoMode]);

  // Always-fresh ref mirror for snapshot fields so async viewer entry never captures stale render-closure state (H1).
  const deskLiveStateRef = useRef({
    cueModified,
    captureVideoPosition,
    ildaClip,
    ildaMode,
    ildaFps,
    cinemaMode,
  });
  deskLiveStateRef.current = {
    cueModified,
    captureVideoPosition,
    ildaClip,
    ildaMode,
    ildaFps,
    cinemaMode,
  };

  const captureDeskSession = (): DeskSessionSnapshot => {
    const liveDesk = deskLiveStateRef.current;
    return {
      ...structuredClone({
        rig: rigRef.current, stage: nativeStage.current, crowd: crowdRef.current, interchange: interchangeRef.current,
        cues: cuesRef.current, cameraShots: cameraShotsRef.current, ...fxRef.current, cableBook: cableBookRef.current,
        showState: showStateRef.current, screen: readScreenRef.current(), take: timelineRef.current.readTakeSnapshot(),
        expectedMusic: expectedMusic.current,
      }),
      bundleAssets: activeBundleAssets.current?.retain(),
      activeCueId: activeCueIdRef.current,
      cueModified: liveDesk.cueModified,
      captureVideoPosition: liveDesk.captureVideoPosition,
      activeCamera: activeCameraRef.current,
      volume: volumeRef.current,
      playbackTarget: playbackTargetRef.current,
      designMode: localDesignMode.current,
      mediaFiles: [...assets.current].map(([key, { file }]) => ({
        kind: key.slice(0, key.indexOf(':')) as BundleAsset['kind'], file,
      })),
      ildaClip: liveDesk.ildaClip,
      ildaMode: liveDesk.ildaMode,
      ildaFps: liveDesk.ildaFps,
      lastMvrReport: lastMvrReportRef.current,
      cinemaMode: liveDesk.cinemaMode,
      takeMetaExplicit: takeMetaExplicitRef.current,
    };
  };

  const restoreDeskSession = (snap: DeskSessionSnapshot) => {
    localDesignMode.current = snap.designMode;
    for (const { kind, file } of snap.mediaFiles) registerAsset(kind, file);
    setLinkedVersion(v => v + 1);
    setStageDirect(snap.stage);
    setCrowdDirect(snap.crowd);
    installInterchange(snap.interchange, snap.bundleAssets);
    takeMetaExplicitRef.current = snap.takeMetaExplicit;
    const pausedMusic: MusicRef = { ...snap.expectedMusic, playing: false };
    const pausedScreen: ScreenRef = snap.screen.kind === 'video' ? { ...snap.screen, playing: false } : { ...snap.screen };
    expectedMusic.current = pausedMusic;
    const deskLook = wallLook(snap.showState, pausedScreen);
    timelineRef.current.replaceTakeSnapshot(snap.take);
    showControl.syncFromShowTimeline(snap.take.timeline);
    setPlaybackTarget(snap.playbackTarget);
    wallClock.set(0, false);
    setFollow(null);
    replaying.current = false;
    directorArmed.current = false;
    autoDirRef.current = snap.showState.autoDirector;
    replayLook.current = deskLook;
    replayScreen.current = pausedScreen;
    replayScreenClock.current = 0;
    replayMusicClock.current = 0;
    live.audio.set(EMPTY_AUDIO);
    setAudioDiscrete(INITIAL_DISCRETE_AUDIO);
    clearAllBumps();
    rigRef.current = snap.rig;
    setRig(snap.rig);
    installCues(snap.cues);
    installDocLayers(snap, true);
    activeCueIdRef.current = snap.activeCueId;
    setActiveCueId(snap.activeCueId);
    setCueModified(snap.cueModified);
    showStateRef.current = deskLook;
    setShowState(deskLook);
    setScreen(pausedScreen);
    setCaptureVideoPosition(snap.captureVideoPosition);
    activeCameraRef.current = snap.activeCamera;
    volumeRef.current = snap.volume;
    setActiveCamera(snap.activeCamera);
    setVolume(snap.volume);
    setIldaClip(snap.ildaClip);
    setIldaMode(snap.ildaMode);
    setIldaFps(snap.ildaFps);
    installMvrReport(snap.lastMvrReport);
    setCinemaMode(snap.cinemaMode);
    audioEngineRef.current?.setBpm(snap.showState.bpm);
    audioEngineRef.current?.setVolume(snap.volume);
    engineRef.current?.setIldaClip(snap.ildaClip);
    engineRef.current?.setIldaSettings(snap.ildaMode, snap.ildaFps);
    engineRef.current?.releaseDirector(false);
    engineRef.current?.setShowState(deskLook);
    engineRef.current?.setBumpState(EMPTY_BUMP);
    engineRef.current?.setCameraPreset(snap.activeCamera);
    if (pausedScreen.kind === 'video') {
      engineRef.current?.restoreScreenTransport(false, pausedScreen.offsetSeconds);
    }
    previewRig();
  };

  const revokeSessionMedia = () => {
    flushRetiredMediaUrls();
    for (const url of mediaUrls.current) URL.revokeObjectURL(url);
    mediaUrls.current.clear();
    assets.current.clear();
  };

  const resumeDeskSession = () => {
    const snap = deskSnapshotRef.current;
    deskSnapshotRef.current = null;
    stopLiveWallRef.current();
    stopAllAvLiveRef.current();
    revokeSessionMedia();
    if (!snap) return false;
    try { restoreDeskSession(snap); }
    finally { snap.bundleAssets?.release(); }
    return true;
  };

  const applyViewerDocument = (doc: ParsedViewerDocument, reference?: AssetBundleReference) => {
    cancelDemoLoads();
    timeline.stop();
    audioEngineRef.current?.stopAll();
    beatGridAbortRef.current?.abort();
    beatGridAbortRef.current = null;
    setBeatGridStatus({ state: 'idle' });
    setSongSections(SONG_NONE);
    setFollow(null);
    replaying.current = false;
    directorArmed.current = false;
    autoDirRef.current = false;
    stopLiveOutputBeforeStructuralChange('Entered Pitch Viewer while live output was active.');
    clearAllBumps();
    setIldaClip(null);
    engineRef.current?.setIldaClip(null);
    live.audio.set(EMPTY_AUDIO);
    setAudioDiscrete(INITIAL_DISCRETE_AUDIO);
    revokeSessionMedia();
    const engine = engineRef.current;
    engine?.setLinkedWorkspaceActive(false);
    engine?.setLinkedSelection(null);
    engine?.setSectionClip('perspective', DEFAULT_SECTION_CLIP_STATE);
    engine?.setViewMode('perspective');

    if (doc.kind === 'rig') {
      setStageDirect(undefined);
      setCrowdDirect(undefined);
      installInterchange(undefined, undefined);
      expectedMusic.current = NO_MUSIC;
      const look = structuredClone(INITIAL_SHOW_STATE);
      look.autoDirector = false;
      timeline.replace(undefined);
      wallClock.set(0, false);
      setRig(doc.rig);
      setCues([]);
      installDocLayers();
      setActiveCueId(null);
      setCueModified(false);
      setShowState(look);
      setScreen(NO_SCREEN);
      setActiveCamera('foh');
      setVolume(0.72);
      setLinkedVersion(v => v + 1);
      audioEngineRef.current?.setBpm(look.bpm);
      audioEngineRef.current?.setVolume(0.72);
      engineRef.current?.releaseDirector(false);
      engineRef.current?.setShowState(look);
      engineRef.current?.setBumpState(EMPTY_BUMP);
      engineRef.current?.setCameraPreset('foh');
      previewRig();
      showToast(`Viewing ${doc.rig.name} (read-only).`);
      return;
    }

    const { file, nextRig, bundledMedia } = doc;
    const bundledKeys = new Set(bundledMedia.map(item => item.kind + ':' + item.file.name));
    const referenced = referencedFiles(file.media, file.cues, file.timeline, file.stage, key => bundledKeys.has(key));
    const wall = file.media?.screen ?? NO_SCREEN;
    for (const { kind, file: medium } of bundledMedia) registerAsset(kind, medium);
    const look = { ...wallLook(file.look, wall), autoDirector: false };
    const camera = file.controls?.camera ?? 'foh';
    const vol = file.controls?.volume ?? 0.72;
    const music = file.media?.music ?? NO_MUSIC;
    timeline.replace(file.timeline, {
      look, cueId: file.activeCueId, camera, volume: vol, bump: EMPTY_BUMP, screen: wall, music,
    });
    setPlaybackTarget(file.timeline && (file.timeline.events.length > 0 || file.timeline.durationMs > 0) ? 'take' : 'source');
    setStageDirect(file.stage);
    setCrowdDirect(file.crowd);
    installInterchange(file.interchange, reference);
    wallClock.set(0, false);
    expectedMusic.current = music;
    replayLook.current = look;
    replayScreen.current = wall;
    replayScreenClock.current = 0;
    replayMusicClock.current = 0;
    rigRef.current = nextRig;
    setRig(nextRig);
    setCues(file.cues);
    installDocLayers(file);
    setActiveCueId(file.activeCueId);
    setCueModified(false);
    setShowState(look);
    setScreen(wall);
    setCaptureVideoPosition(false);
    setVolume(vol);
    setActiveCamera(camera);
    setLinkedVersion(v => v + 1);
    audioEngineRef.current?.setBpm(look.bpm);
    audioEngineRef.current?.setVolume(vol);
    engineRef.current?.releaseDirector(false);
    engineRef.current?.setShowState(look);
    engineRef.current?.setBumpState(EMPTY_BUMP);
    previewRig();
    if (wall.kind === 'video') engineRef.current?.restoreScreenTransport(wall.playing, wall.offsetSeconds);
    engineRef.current?.setCameraPreset(camera);
    const missingCount = [...referenced].filter(key => !assets.current.has(key)).length;
    const warning = missingCount ? ` · ${missingCount} missing media ${missingCount === 1 ? 'file' : 'files'}` : '';
    showToast(`Viewing ${file.rig.name} · ${file.cues.length} cues${warning}${doc.warnings?.length ? ' · ' + doc.warnings.join(' ') : ''}`);
  };

  const openVerifiedViewerPayload = async (
    source: File | string | Uint8Array,
    request: number,
    startEpoch: number,
  ): Promise<boolean> => {
    const startedOutsideViewer = !viewerModeRef.current;
    const startDirtyRev = sessionDirtyMutationRevRef.current;
    const startDocEpoch = desktopDocEpochRef.current;
    const checkViewerEntryStale = (): boolean => {
      if (
        request !== openRequestRef.current
        || startEpoch !== sessionEpochRef.current
        || (startedOutsideViewer && viewerModeRef.current)
      ) {
        return true;
      }
      if (!startedOutsideViewer) return false;
      if (designerOpenRef.current) {
        showToast('Viewer open cancelled because Stage Designer opened while loading.');
        return true;
      }
      if (captureRecordingActiveRef.current || timelineRef.current.isRecording()) {
        showToast('Viewer open cancelled because recording started while loading.');
        return true;
      }
      if (sessionDirtyMutationRevRef.current !== startDirtyRev || desktopDocEpochRef.current !== startDocEpoch) {
        showToast('Viewer open cancelled because the current show changed while loading.');
        return true;
      }
      return false;
    };
    // Parse and verify purely in memory before entering viewer mode or touching the desk.
    const { parseViewerSource } = await import('./viewer/parseViewer');
    const parsed = await parseViewerSource(source, { checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries) });
    // Have the viewer controls ready when the editor unmounts.
    await PitchViewer.preload();
    if (checkViewerEntryStale()) return false;
    const reference = parsed.kind === 'show' && parsed.bundledAssets?.length ? bundleAssetStore.retain(parsed.bundledAssets) : undefined;
    try { return await enterVerifiedViewer(parsed, checkViewerEntryStale, reference); }
    finally { reference?.release(); }
  };

  const enterVerifiedViewer = async (
    parsed: ParsedViewerDocument,
    checkViewerEntryStale: () => boolean,
    reference?: AssetBundleReference,
  ): Promise<boolean> => {
    if (!viewerModeRef.current) {
      if (checkViewerEntryStale()) return false;
      // Preserve the desk's pending recovery before Viewer suspends writes.
      const checkpointed = await flushSessionCheckpoint();
      if (checkViewerEntryStale()) return false;
      if (!checkpointed) throw new Error('Pitch Viewer needs a current local checkpoint. Save the show or resolve the recovery banner.');
      if (pendingDesign.current) {
        await ensureShowSchemas(SAVED_DESIGN_SCHEMA_VERSIONS).catch(() => {});
        if (checkViewerEntryStale()) return false;
      }
      setPendingMvr(null);
      setPendingLooseShow(null);
      stopArtNetInput();
      invalidatePsnDocument();
      resetMvrDocument();
      clearDiscovery();
      // Stop any live/armed physical DMX output synchronously BEFORE locking menus or applying viewer state (qa-07 R1).
      stopLiveOutputBeforeStructuralChange('Entered Pitch Viewer while live output was active.');
      // Lock desktop main-process menus & output gates BEFORE switching renderer state (fail-closed, H2 & L3).
      // Track in-flight viewer entries + serialize IPC so overlapping opens never unlock a newer viewer open.
      pendingViewerEntriesRef.current++;
      let locked = false;
      try {
        locked = await syncDesktopViewerMode(true);
      } finally {
        pendingViewerEntriesRef.current = Math.max(0, pendingViewerEntriesRef.current - 1);
      }
      if (!locked) {
        throw new Error('Could not lock desktop menus and outputs for pitch viewer mode.');
      }
      if (checkViewerEntryStale()) {
        if (!viewerModeRef.current && pendingViewerEntriesRef.current === 0) {
          void syncDesktopViewerMode(false);
        }
        return false;
      }

      cancelDemoLoads();
      discardDemoTrackProbe();
      setAvailableDemoTrack(null);
      flushDesign();
      stopTakeTransport();
      audioEngineRef.current?.stopAll();
      beatGridAbortRef.current?.abort();
      beatGridAbortRef.current = null;
      audioEngineRef.current?.setLiveBpmAnalysis(false);
      setFollowLiveBpm(false);
      followLiveBpmRef.current = false;
      setLiveBpmStatus({ state: 'off' });
      setBeatGridStatus({ state: 'idle' });
      setSongSections(SONG_NONE);
      stopLiveWallRef.current();
      stopAllAvLiveRef.current();
      deskSnapshotRef.current = captureDeskSession();
      // Close every editor drawer/modal and clear momentary bumps.
      setRigDrawer('closed');
      setDmxDrawerOpen(false);
      setShowControlOpen(false);
      setCostModalOpen(false);
      setCostInitialTab(undefined);
      setShowFilesFocusAction(undefined);
      helpLaunchEpochRef.current += 1;
      setHelpOpen(false);
      setStartPanelOpen(false);
      setLdiSplashOpen(false);
      setPreflightOpen(false);
      setMeasureOptions(DEFAULT_MEASURE_OVERLAY_OPTIONS);
      setFilesOpen(false);
      setCueEditor(false);
      closeDesigner();
      setAvOutputPreview(null);
      setAvPixelMapPreview(null);
      setViewingMvrReport(false);
      setCinemaMode(false);
      clearAllBumps();
      sessionEpochRef.current++;
      publishDesktopDocument(fileDirtyRef.current, true);
      viewerModeRef.current = true;
      capabilitiesRef.current = VIEWER_CAPABILITIES;
      engineRef.current?.setOperatorBlackout(false);
      setViewerMode(true);
    } else {
      sessionEpochRef.current++;
    }

    applyViewerDocument(parsed, reference);
    return true;
  };
  const openViewerPayload = async (source: File | string | Uint8Array): Promise<boolean> => {
    if (!viewerModeRef.current) {
      if (deskSnapshotRef.current) {
        showToast('Exit Detroit Concert before opening Pitch Viewer.');
        return false;
      }
      if (designerOpenRef.current) {
        showToast('Apply or cancel the open stage plan before opening a show in the viewer.');
        return false;
      }
      if (captureRecordingActiveRef.current || timelineRef.current.isRecording()) {
        showToast('Stop recording before opening a show in the viewer.');
        return false;
      }
    }
    const request = ++openRequestRef.current;
    beginApcDocumentRequest(request);
    try {
      return await openVerifiedViewerPayload(source, request, sessionEpochRef.current);
    } finally {
      finishApcDocumentRequest(request);
    }
  };

  const exitViewer = () => {
    if (!viewerModeRef.current) return;
    cancelDemoLoads();
    sessionEpochRef.current++;
    publishDesktopDocument(fileDirtyRef.current, true);
    openRequestRef.current++;
    timeline.stop();
    audioEngineRef.current?.stopAll();
    beatGridAbortRef.current?.abort();
    beatGridAbortRef.current = null;
    setSongSections(SONG_NONE);
    void syncDesktopViewerMode(false).then((ok) => {
      if (!ok) showToast('Could not unlock desktop menus — reload the window to restore File menu items.');
    });

    // Strip `?view` from the URL bar without triggering a reload (preserving `?probe` etc.).
    stripUrlParams('view');

    engineRef.current?.setOperatorBlackout(operatorBlackoutRef.current);
    viewerModeRef.current = false;
    capabilitiesRef.current = EDITOR_CAPABILITIES;
    setViewerLayerView(undefined);
    setViewerMode(false);

    if (resumeDeskSession()) {
      showToast('Returned to StageForge desk.');
      return;
    }

    // Booted directly via `?view`: hydrate the editor desk read-only from storage or default preset.
    setLinkedVersion(v => v + 1);
    const stored = readSavedDesign();
    savedDesignRef.current = stored;
    setSavedDesign(stored);
    const design = stored.status === 'ready' ? stored.record.current : undefined;
    localDesignMode.current = design ? 'attached' : 'preset';
    const nextRig = design?.rig ?? structuredClone(RIG_TEMPLATES.signal_tower);
    const baseFresh = presetLook(nextRig);
    const freshLook = design?.look?.concertOptics && !isDefaultConcertOptics(design.look.concertOptics)
      ? { ...baseFresh, concertOptics: cloneConcertOptics(design.look.concertOptics) }
      : baseFresh;
    setStageDirect(design ? design.stage : structuredClone(SIGNAL_TOWER_STAGE));
    setCrowdDirect(design?.crowd);
    installInterchange(undefined, undefined);
    expectedMusic.current = NO_MUSIC;
    const wallEnd = design?.stage?.screenEvents.at(-1)?.atMs ?? 0;
    timeline.replace(wallEnd ? { durationMs: wallEnd, events: [] } : undefined);
    wallClock.set(0, false, wallEnd || Infinity);
    setFollow(null);
    replaying.current = false;
    directorArmed.current = true;
    autoDirRef.current = freshLook.autoDirector;
    live.audio.set(EMPTY_AUDIO);
    setAudioDiscrete(INITIAL_DISCRETE_AUDIO);
    clearAllBumps();
    setRig(nextRig);
    setCues(presetCues(nextRig));
    installDocLayers();
    setActiveCueId(null);
    setCueModified(false);
    setShowState(freshLook);
    setScreen(NO_SCREEN);
    setActiveCamera('foh');
    setVolume(0.72);
    setCinemaMode(false);
    audioEngineRef.current?.setBpm(freshLook.bpm);
    audioEngineRef.current?.setVolume(0.72);
    engineRef.current?.setIldaClip(null);
    engineRef.current?.releaseDirector(false);
    engineRef.current?.setShowState(freshLook);
    engineRef.current?.setBumpState(EMPTY_BUMP);
    engineRef.current?.setCameraPreset('foh');
    previewRig();
    showToast('Returned to StageForge desk.');
  };

  const updatePresetCues = (current: RigConfig, next: RigConfig) => {
    if (JSON.stringify(cuesRef.current) !== JSON.stringify(presetCues(current))) return;
    const nextCues = presetCues(next);
    installCues(nextCues);
  };

  const applyShowcaseLookDefaults = ({ tilt, tourText }: ShowcaseLookDefaults) => {
    const update = (state: ShowState): ShowState => ({
      ...state,
      laser: { ...state.laser, tilt },
      led: { ...state.led, tourText },
    });
    editDeskLook(update);
    replayLook.current = update(replayLook.current);
    engineRef.current?.setShowState(showStateRef.current);
  };
  const clearShowcaseLookDefaults = () => applyShowcaseLookDefaults({
    tilt: INITIAL_SHOW_STATE.laser.tilt,
    tourText: INITIAL_SHOW_STATE.led.tourText,
  });

  const openDocument = (doc: ReturnType<typeof import('./data/showBundle').parseImportedShowJson>, bundledMedia: BundleAsset[] = [], fromDesktopPipeline = false): 'rig' | 'show' | null => {
    if (!capabilitiesRef.current.edit) return null;
    if (doc.kind === 'rig') {
      const next = normalizeDesign(doc.rig);
      restoreStageFromConcert(false);
      const current = rigRef.current;
      const resetShowcaseLook = isSignalTower(current) && !isSignalTower(next);
      if (!fromDesktopPipeline) detachDesktopDocument();
      applyDocumentEdit('Imported a rig', () => {
        setDeskOverlayMode('off');
        resetMvrDocument();
        cancelDemoLoads();
        stopLiveWallRef.current();
        stopAllAvLiveRef.current();
        setPendingMvr(null);
        installMvrReport(null);
        aiBridgeRef.current?.notifyDocumentChanged();
        installStage();
        installCrowd();
        installCableBook(undefined);
        clearRigInterchange();
        wallClock.set(0, false);
        timeline.stop();
        timeline.syncWallDuration(0, false, true);
        if (resetShowcaseLook) updatePresetCues(current, next);
        applyRig(next, true, 'replace');
        if (resetShowcaseLook) clearShowcaseLookDefaults();
        previewRig(); showToast(`Opened ${next.name}.`);
      }, { resetShowcaseLook });
      return 'rig';
    }
    // Parse and normalize everything fallible before mutating any live desk state or assets.
    installShowDocument(doc.show, bundledMedia, undefined, [], { fromDesktopPipeline });
    return 'show';
  };
  const installShowDocument = (file: ReturnType<typeof parseShowFile>, bundledMedia: BundleAsset[] = [],
    reference?: AssetBundleReference, warnings: string[] = [],
    options?: { preserveRecovery?: boolean; recoveryBase?: TransportFrame; preserveSession?: boolean; fromDesktopPipeline?: boolean; fromTemplate?: boolean },
  ) => {
    const nextRig = normalizeDesign(file.rig);
    const bundledKeys = new Set(bundledMedia.map(item => item.kind + ':' + item.file.name));
    const referenced = referencedFiles(file.media, file.cues, file.timeline, file.stage, key => bundledKeys.has(key));
    const wall = file.media?.screen ?? NO_SCREEN;
    // H1: Any document open outside the desktop main-process openToken pipeline (drag-drop, file input,
    // example, restore, recovery, New Show) MUST detach main's prior file path so Ctrl+S never overwrites it.
    if (!options?.fromDesktopPipeline) detachDesktopDocument();

    applyDocumentEdit('Opened a show file', () => {
      sessionEpochRef.current++;
      cancelDemoLoads();
      if (concertActIndexRef.current !== null) {
        clearConcertSession(true);
        deskSnapshotRef.current?.bundleAssets?.release();
        deskSnapshotRef.current = null;
      }
      stopLiveWallRef.current();
      stopAllAvLiveRef.current();
      setPendingMvr(null);
      installMvrReport(null);
      aiBridgeRef.current?.notifyDocumentChanged();
      revokeSessionMedia();
      for (const { kind, file: medium } of bundledMedia) registerAsset(kind, medium);
      const look = wallLook(file.look, wall);
      timeline.replace(file.timeline, options?.recoveryBase ?? {
        look: file.look, cueId: file.activeCueId, camera: file.controls?.camera ?? 'foh',
        volume: file.controls?.volume ?? 0.72, bump: EMPTY_BUMP,
        screen: wall, music: file.media?.music ?? NO_MUSIC,
      });
      setPlaybackTarget(file.timeline && (file.timeline.events.length > 0 || file.timeline.durationMs > 0) ? 'take' : 'source');
      if (!options?.preserveRecovery) {
        const outgoingTake: TakeOwnershipMatch = {
          ownerTabId: sessionTabIdRef.current,
          documentId: sessionDocIdRef.current,
          maxRevision: takeRevisionRef.current,
          adopted: adoptedTakeRef.current,
        };
        // Only the outgoing document's own checkpoint is consumed here. A recovery offer still on screen belongs to
        // another (closed) document: it stays presented and stored until explicitly dismissed or adopted (QA D2).
        window.clearTimeout(recoveryTimerRef.current);
        takeSavePendingRef.current = { requested: false, nonDraftRequested: false };
        recoveryEpochRef.current += 1;
        takeRevisionRef.current = 0;
        adoptedTakeRef.current = null;
        void defaultTakeRecoveryStore.clearOwned(outgoingTake);
      }
      if (!options?.preserveSession) {
        const outgoingSession: SessionOwnershipMatch = {
          ownerTabId: sessionTabIdRef.current,
          documentId: sessionDocIdRef.current,
          // Replacing this document also discards any save already queued for its ID.
          maxRevision: Number.MAX_SAFE_INTEGER,
          adopted: adoptedSessionRef.current,
        };
        adoptedSessionRef.current = null;
        if (recoverableSessionRef.current) retainedSessionOfferRef.current = true;
        void defaultSessionRecoveryStore.clearOwned(outgoingSession);
      }
      installStage(file.stage);
      installCrowd(file.crowd);
      installInterchange(file.interchange, reference);
      takeMetaExplicitRef.current = file.timeline?.frameRate !== undefined || file.timeline?.timecodeOffsetMs !== undefined;
      showControl.syncFromShowTimeline(file.timeline);
      beatGridAbortRef.current?.abort();
      setBeatGridStatus({ state: 'idle' });
      setSongSections(SONG_NONE);
      wallClock.set(0, false);
      setFollow(null); directorArmed.current = false;
      audioEngineRef.current?.stopAll();
      live.audio.set(EMPTY_AUDIO);
      setAudioDiscrete(INITIAL_DISCRETE_AUDIO);
      clearAllBumps();
      expectedMusic.current = file.media?.music ?? NO_MUSIC;
      applyRig(nextRig, false, 'document');
      installCues(file.cues); setActiveCueId(file.activeCueId);
      installDocLayers(file);
      setCueModified(differsFromCue(look, file.cues.find(c => c.id === file.activeCueId), wall));
      setShowState(look); autoDirRef.current = look.autoDirector;
      setScreen(wall); setCaptureVideoPosition(false); setVolume(file.controls?.volume ?? 0.72); setActiveCamera(file.controls?.camera ?? 'foh');
      audioEngineRef.current?.setBpm(look.bpm); audioEngineRef.current?.setVolume(file.controls?.volume ?? 0.72);
      engineRef.current?.releaseDirector(false); engineRef.current?.setShowState(look); previewRig();
      if (wall.kind === 'video') engineRef.current?.restoreScreenTransport(wall.playing, wall.offsetSeconds);
      engineRef.current?.setCameraPreset(file.controls?.camera ?? 'foh');
      flushRetiredMediaUrls();
      const missingCount = [...referenced].filter(key => !assets.current.has(key)).length;
      const warning = missingCount ? ` · ${missingCount} missing media ${missingCount === 1 ? 'file' : 'files'}` : '';
      const baseToast = options?.fromTemplate
        ? `New show from template "${file.rig.name}" · ${file.cues.length} cues — save with a new name.${warnings.length ? ' ' + warnings.join(' ') : ''}`
        : `Opened ${file.rig.name} · ${file.cues.length} cues${warning}.${warnings.length ? ' ' + warnings.join(' ') : ''}`;
      showToast(baseToast);
      const mdls = file.stage?.layout?.models;
      const audienceDigests = addCrowdAssetDigests(new Set(), file.crowd, 'standing');
      if (mdls?.length || audienceDigests.size) {
        const ep = sessionEpochRef.current;
        const request = openRequestRef.current;
        const installedModels = nativeStage.current?.layout?.models;
        const installedCrowd = crowdRef.current;
        const stillOpen = () => sessionEpochRef.current === ep && openRequestRef.current === request
          && nativeStage.current?.layout?.models === installedModels && crowdRef.current === installedCrowd;
        void (async () => {
          const notices: string[] = [];
          if (mdls?.length) {
            const { summarizeStageModelsHealth } = await import('./data/userGlbLoader');
            if (!stillOpen()) return;
            const notice = await summarizeStageModelsHealth(mdls, d => stillOpen()
              ? activeBundleAssets.current?.readByDigest('venue-prop-glb', d) : undefined);
            if (notice) notices.push(notice);
          }
          for (const digest of audienceDigests) {
            if (!stillOpen()) return;
            if (activeBundleAssets.current?.availableDigests.includes(digest) || await getCachedAsset(digest)) continue;
            notices.push('Some custom audience GLBs are missing. Affected placements use procedural figures when their GLB is unavailable.');
            break;
          }
          if (notices.length && stillOpen()) showToast(`${baseToast} ${notices.join(' ')}`);
        })().catch(() => {});
      }
    }, { mode: 'switch', preserveSession: options?.preserveSession });
  };
  const installShowDocumentRef = useRef(installShowDocument);
  installShowDocumentRef.current = installShowDocument;
  const readReplacementSnapshot = (): DocumentReplacementSnapshot => ({
    canEdit: capabilitiesRef.current.edit,
    viewerMode: viewerModeRef.current,
    designerOpen: designerOpenRef.current,
    recordingActive: Boolean(captureRecordingActiveRef.current || timelineRef.current.isRecording()),
    fileDirty: fileDirtyRef.current || concertEditedRef.current,
    dirtyRevision: sessionDirtyMutationRevRef.current,
    docEpoch: desktopDocEpochRef.current,
    sessionEpoch: sessionEpochRef.current,
  });
  const startReplacement = (
    kind: DocumentReplacementKind,
    options?: { label?: string; preconfirmed?: boolean; customConfirm?: () => boolean },
  ): DocumentReplacementConsent | null => {
    const res = beginDocumentReplacement({
      kind,
      snapshot: readReplacementSnapshot(),
      allocateRequest: () => ++openRequestRef.current,
      confirm: (message) => window.confirm(message),
      ...options,
    });
    if (!res.ok) {
      if (res.message) showToast(res.message);
      return null;
    }
    return res.consent;
  };
  const replacementCancelled = (consent: DocumentReplacementConsent): boolean => {
    const res = revalidateDocumentReplacement(consent, readReplacementSnapshot(), openRequestRef.current);
    if (!res.ok) {
      if (res.message) showToast(res.message);
      return true;
    }
    return false;
  };
  const openBundleBytes = async (
    bytes: Uint8Array,
    consent: DocumentReplacementConsent,
    fromDesktopPipeline = false,
  ): Promise<'show' | 'template' | false> => {
    if (!capabilitiesRef.current.edit) return false;
    const { MAX_BUNDLE_BYTES, openShowBundle, cacheOpenedVenueProps } = await loadShowBundle();
    if (bytes.byteLength > MAX_BUNDLE_BYTES) throw new Error('This show exceeds the 512 MiB in-memory bundle limit.');
    if (!hasZipContainerMagic(bytes)) throw new Error('This StageForge show file is not a valid ZIP archive.');
    // Fully verified (hashes, paths, schema) before any desk state changes.
    const bundle = await openShowBundle(bytes, {
      checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries),
      allowTemplate: true,
    });
    if (replacementCancelled(consent)) return false;
    const isTemplate = bundle.manifestFormat === 'stageforge-template';
    let showToInstall = bundle.show;
    if (isTemplate) {
      const { remapProductionTemplateShow } = await import('./data/productionTemplate');
      const { show: remapped } = remapProductionTemplateShow(bundle.show);
      showToInstall = await parseShowFileAsync(JSON.stringify(remapped));
      if (replacementCancelled(consent)) return false;
    }
    const reference = bundle.assets.length ? bundleAssetStore.retain(bundle.assets) : undefined;
    cacheOpenedVenueProps(bundle.assets);
    try {
      installShowDocument(showToInstall, isTemplate ? [] : bundle.files, reference, bundle.warnings, {
        fromDesktopPipeline,
        fromTemplate: isTemplate,
      });
      // Instantiated template copies are new unsaved documents: enable discard prompts and recovery checkpoints.
      if (isTemplate) markSessionDirtyRef.current();
    } finally { reference?.release(); }
    return isTemplate ? 'template' : 'show';
  };
  const openLooseOrDocument = async (
    text: string,
    consent: DocumentReplacementConsent,
    desktopOpenToken?: string,
  ): Promise<'show' | 'loose' | 'rig' | 'pending-loose' | 'cancelled'> => {
    const { parseDocumentJsonAsync } = await loadShowBundle();
    const parsed = await parseDocumentJsonAsync(text);
    if (replacementCancelled(consent)) return 'cancelled';
    const fromDesktopPipeline = Boolean(desktopOpenToken);
    if (parsed.kind === 'loose') {
      if (parsed.entries.length) {
        setPendingLooseShow({ show: parsed.show, entries: parsed.entries, request: consent.request, consent, desktopOpenToken });
        setFilesOpen(false);
        return 'pending-loose';
      }
      installShowDocument(parsed.show, [], undefined, [], { fromDesktopPipeline });
      return 'loose';
    }
    const kind = openDocument(parsed, [], fromDesktopPipeline);
    return kind ?? 'cancelled';
  };
  const finishLooseRelink = async (pending: NonNullable<typeof pendingLooseShow>, files: File[]) => {
    const { cacheOpenedVenueProps, relinkBundleAssets } = await loadShowBundle();
    if (pendingLooseShowRef.current !== pending) return;
    const linked = await relinkBundleAssets(pending.entries, files, { checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries) });
    if (pendingLooseShowRef.current !== pending) return;
    const recheck = reconfirmTwoStepReplacement(
      pending.consent,
      readReplacementSnapshot(),
      openRequestRef.current,
      (message) => window.confirm(message),
    );
    if (!recheck.ok) {
      if (recheck.reason === 'designer-open' || recheck.reason === 'recording-active') {
        throw new Error(recheck.message ?? 'Close the stage plan before opening a file.');
      }
      setPendingLooseShow(null);
      if (recheck.message) showToast(recheck.message);
      return;
    }
    const reference = bundleAssetStore.retain(linked.assets);
    cacheOpenedVenueProps(linked.assets);
    const token = pending.desktopOpenToken;
    pending.desktopOpenToken = undefined;
    try { installShowDocument(pending.show, [], reference, linked.warnings, { fromDesktopPipeline: Boolean(token) }); }
    finally { reference.release(); }
    setPendingLooseShow(null);
    // M5: Tell main this document is a loose-show manifest so Ctrl+S preserves its attached asset entries.
    ackDesktopOpen(token, true, pending.show.rig.name, false, 'loose-show');
  };
  const restoreLocalDesign = async (which: 'current' | 'previous') => {
    if (!capabilitiesRef.current.edit || designerOpenRef.current) return false;
    const saved = savedDesignRef.current;
    const content = saved.status === 'ready' ? saved.record[which] : undefined;
    if (!content) return false;
    const pendingWarning = pendingDesign.current ? '\n\nThe unsaved local design waiting to be saved will be discarded.' : '';
    const consent = startReplacement('restore-local-design', {
      label: content.rig.name,
      customConfirm: () => window.confirm(
        `Restore "${content.rig.name}"? This replaces the current rig, stage and crowd and clears the current cue list, take and show media assignments. Media used by the restored design may need relinking.${pendingWarning}`,
      ),
    });
    if (!consent) return false;
    const restoreSeq = ++restoreDesignSeqRef.current;
    const recoveryShow = await makeDesignRecoveryShowAsync(content);
    const [{ parseImportedShowJson }] = await Promise.all([loadShowBundle(), ensureShowSchemas([recoveryShow.version])]);
    if (restoreSeq !== restoreDesignSeqRef.current || !filesOpenRef.current) {
      return false;
    }
    if (replacementCancelled(consent)) return false;
    const doc = parseImportedShowJson(JSON.stringify(recoveryShow));
    pendingDesign.current = null;
    setDesignSaveFailed(false);
    openDocument(doc);
    if (which === 'previous') queueDesign(rigRef.current, true, true);
    else localDesignMode.current = 'attached';
    showToast(`Restored ${content.rig.name}. Linked media can be relinked in Show files.`);
    return true;
  };

  const appMountedRef = useRef(true);
  useEffect(() => {
    appMountedRef.current = true;
    return () => { appMountedRef.current = false; };
  }, []);
  const deferredDesignBootHandledRef = useRef(false);

  const reloadDeferredSavedDesign = async (toastOnError: boolean, isCancelled?: () => boolean) => {
    const needed = peekSavedDesignSchemaVersions();
    if (needed.length === 0) return;
    const startEpoch = sessionEpochRef.current;
    const startReq = openRequestRef.current;
    const startDocEpoch = desktopDocEpochRef.current;
    const startDirtyRev = sessionDirtyMutationRevRef.current;
    try {
      await ensureShowSchemas(needed);
    } catch (error) {
      if (toastOnError) showToast(error instanceof Error ? error.message : 'Could not load the local design format.');
      return;
    }
    if (!appMountedRef.current || isCancelled?.()) return;
    const next = readSavedDesign();
    savedDesignRef.current = next;
    setSavedDesign(next);
    if (next.status !== 'ready') return;
    const autoConsent: DocumentReplacementConsent = {
      kind: 'auto-restore-design',
      request: startReq,
      approvedDirtyRevision: startDirtyRev,
      startDocEpoch,
      startSessionEpoch: startEpoch,
    };
    const canAutoRestore = () => appMountedRef.current
      && !isCancelled?.()
      && localDesignMode.current === 'preset'
      && !fileDirtyRef.current
      && timelineRef.current.mode === 'idle'
      && revalidateDocumentReplacement(autoConsent, readReplacementSnapshot(), openRequestRef.current).ok;
    if (canAutoRestore()) {
      try {
        const recoveryShow = await makeDesignRecoveryShowAsync(next.record.current);
        await ensureShowSchemas([recoveryShow.version]);
        if (!canAutoRestore()) {
          showToast('Saved local design loaded — restore it in Show files.');
          return;
        }
        installShowDocument(recoveryShow, [], undefined, [], { preserveRecovery: true, preserveSession: true });
        localDesignMode.current = 'attached';
        showToast(`Restored ${next.record.current.rig.name}.`);
      } catch {
        showToast('Saved local design loaded — restore it in Show files.');
      }
    } else {
      showToast('Saved local design loaded — restore it in Show files.');
    }
  };
  const reloadDeferredSavedDesignRef = useRef(reloadDeferredSavedDesign);
  reloadDeferredSavedDesignRef.current = reloadDeferredSavedDesign;

  useEffect(() => {
    if (savedDesign.status !== 'schema-unavailable' || deferredDesignBootHandledRef.current) return;
    deferredDesignBootHandledRef.current = true;
    void reloadDeferredSavedDesignRef.current(false, () => !appMountedRef.current);
  }, [savedDesign.status]);

  const rigExportIssue = standaloneRigExportIssue(rig);
  useEffect(() => {
    window.stageforgeDesktop?.setRigExportState?.(Boolean(rigExportIssue));
  }, [rigExportIssue]);
  const downloadDesignRecovery = async (design: DesignContent) => {
    try {
      const file = await makeDesignRecoveryShowAsync(design);
      const { serializeShowJson } = await loadShowBundle();
      downloadStageFile(design.rig.name, 'stageforge.show.json', new Blob([serializeShowJson(file)], { type: 'application/json' }));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not export recovery show.');
    }
  };
  const recoveryExports = {
    onExportRig: () => downloadRig(rig),
    rigExportIssue,
    onExportShow: () => {
      void downloadDesignRecovery({
        rig,
        stage: nativeStage.current,
        crowd: crowdRef.current,
        ...(showStateRef.current.concertOptics && !isDefaultConcertOptics(showStateRef.current.concertOptics)
          ? { look: { concertOptics: cloneConcertOptics(showStateRef.current.concertOptics) } }
          : {}),
      });
    },
  };
  const pendingLocalEdit = designSaveFailed && pendingDesign.current && 'current' in pendingDesign.current
    ? pendingDesign.current : undefined;
  const localDesignNotice = formatLocalDesignNotice(
    savedDesign.status,
    Boolean(pendingLocalEdit?.awaitingRetry),
    Boolean(pendingLocalEdit && localDesignMode.current !== 'attached'),
    designSaveFailed,
  );
  // Closing the window does not cancel a load already picked; an edit or a newer load still does.
  const closeShowFilesModal = () => {
    setShowFilesFocusAction(undefined);
    setFilesOpen(false);
  };
  const localDesignControls = {
    notice: localDesignNotice,
    restore: savedDesign.status === 'ready' && (localDesignMode.current !== 'attached' || designSaveFailed) ? () => restoreLocalDesign('current') : undefined,
    previous: savedDesign.status === 'ready' && savedDesign.record.previous ? () => restoreLocalDesign('previous') : undefined,
    adopt: localDesignMode.current !== 'attached' && (savedDesign.status === 'ready' || savedDesign.status === 'missing')
      ? () => queueDesign(rigRef.current, true, true) : undefined,
    retry: savedDesign.status === 'schema-unavailable'
      ? () => { void reloadDeferredSavedDesign(true); }
      : (designSaveFailed ? () => flushDesign('retry') : undefined),
    recoveryDownload: pendingLocalEdit && { name: pendingLocalEdit.current.rig.name, download: () => downloadDesignRecovery(pendingLocalEdit.current) },
  };
  prepareRemoteMvr.current = async (offer, bytes, digestSha256, isCurrent) => {
    if (remoteMvrRef.current) throw new Error('Finish reviewing the current revision first.');
    const source = { ...offer, showId: mvrShowIdRef.current, localDocumentRevision: mvrRevision.current, digestSha256 };
    const local: MvrXchangeDesk = {
      rig: rigRef.current, stage: stageForExchange(nativeStage.current), interchange: interchangeRef.current,
      crowd: crowdRef.current,
      cues: cuesRef.current, timeline: timelineRef.current.read(), look: showStateRef.current, screen: screenRef.current,
      resourceNames: activeBundleAssets.current?.entries.filter(entry => entry.role === 'mvr-resource' || isGdtfBundleAsset(entry)).map(entry => entry.name),
    };
    const [{ createMvrXchangeProposal, resolveMvrXchangeProposal }] = await Promise.all([
      import('./interchange/mvr/mvrXchangeReview'),
      ensureShowSchemas(MVR_XCHANGE_SCHEMA_VERSIONS),
    ]);
    if (!isCurrent()) return;
    const proposal = await createMvrXchangeProposal(bytes, source, local);
    if (!isCurrent()) return;
    const remoteAssets = await mvrBundleAssets(proposal.resources, offer.fileName, undefined, {
      checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries),
    });
    if (!isCurrent()) return;
    installRemoteMvr({ proposal: { ...proposal, resources: undefined }, resolve: resolveMvrXchangeProposal, assets: remoteAssets });
    setMvrXchangeOpen(false);
  };
  const acceptRemoteMvr = (remaps: Readonly<Record<string, string>>) => {
    const pending = remoteMvrRef.current;
    if (!pending || !deskExchangeAllowed()) return;
    if (designerOpenRef.current || timelineRef.current.isRecording() || timeline.mode === 'playing') {
      throw new Error('Close the stage plan and stop take recording or playback before accepting.');
    }
    const { proposal, resolve, assets: remoteAssets } = pending;
    const currentLook = showStateRef.current;
    const currentScreen = screenRef.current;
    const next = resolve(proposal, mvrShowIdRef.current, mvrRevision.current, { ...remaps }, {
      look: currentLook, screen: currentScreen, cableBook: cableBookRef.current,
    });
    if (protectedOrganizationObjectChanged(rigRef.current, nativeStage.current, next.rig, next.stage, currentLayerView.current)) {
      throw new Error('Show and unlock the affected objects before accepting this revision.');
    }
    const lookChanged = next.look !== currentLook && JSON.stringify(next.look) !== JSON.stringify(currentLook);
    const screenChanged = next.screen !== currentScreen && JSON.stringify(next.screen) !== JSON.stringify(currentScreen);
    const report = { fileName: proposal.fileName, rigName: next.rig.name, report: proposal.report, importedAt: new Date().toISOString() };
    const imported = remoteAssets.length ? bundleAssetStore.retain(remoteAssets) : undefined;
    let combined: AssetBundleReference | undefined;
    try {
      if (imported) {
        const local = activeBundleSelection.current;
        combined = bundleAssetStore.retainEntries(
          [...local?.entries ?? [], ...imported.entries],
          [...new Set([...local?.availableDigests ?? [], ...imported.availableDigests])],
          local?.corruptDigests,
        );
      }
      const replaceLook = lookChanged || screenChanged;
      const before = readAuthoredDocument(undefined, replaceLook);
      const beforeSnap = before.takeSnapshot;
      const nextTakeSnapshot: TakeSnapshot = { timeline: next.timeline, base: beforeSnap?.base };
      const after = { ...before, rig: next.rig, stage: next.stage, interchange: next.interchange, mvrReport: report,
        cues: next.cues, takeSnapshot: nextTakeSnapshot, cableBook: next.cableBook,
        ...(combined && { bundleAssets: { entries: combined.entries, availableDigests: combined.availableDigests, corruptDigests: combined.corruptDigests } }),
        ...(lookChanged && next.look && { look: { ...next.look, led: { ...stripLegacyLiveWall(next.look).led, customMediaUrl: null } } }),
        ...(screenChanged && { screen: next.screen }),
      };
      if (!documentHistory.canRecord(before, after)) throw new Error('This revision exceeds the undo history limit.');

      applyDocumentEdit('Accepted an MVR-xchange revision', () => {
        const previousRig = rigRef.current;
        remapRigInhibits(laserReferenceTransition(previousRig, next.rig));
        rigRef.current = next.rig;
        setRig(next.rig);
        apcResetRig.current(false, false);
        setStageDirect(next.stage);
        interchangeRef.current = next.interchange;
        if (next.cableBook !== cableBookRef.current) installCableBook(next.cableBook);
        if (combined) installBundleAssets(combined);
        if (next.cues !== before.cues) installCues(next.cues);
        if (JSON.stringify(next.timeline) !== JSON.stringify(beforeSnap?.timeline)) {
          timelineRef.current.replace(next.timeline, beforeSnap?.base);
          showControlRef.current.syncFromShowTimeline(next.timeline);
        }
        if (screenChanged && next.screen) setScreen(next.screen);
        if (lookChanged && next.look) {
          // Apply only the resolver's reference changes using the desk's current look.
          const look = next.look;
          showStateRef.current = look;
          setShowStateRaw(look);
          replayLook.current = look;
          engineRef.current?.setShowState(look);
        }
        if (!hasMainWall(next.rig, next.stage)) stopLiveWallRef.current();
        wallClock.refresh();
        if (localDesignMode.current === 'attached') queueDesign(next.rig);
        previewRig();
        installMvrReport(report);
        aiBridgeRef.current?.notifyDocumentChanged();
        clearRemoteMvr();
      }, { replaceLook });
    } finally {
      combined?.release();
      imported?.release();
    }
    showToast(`Accepted ${proposal.fileName} · local cues, takes, and media preserved.`);
  };
  const offerRemoteMvr = async (comment: string) => {
    const currentRig = rigRef.current;
    const interchange = interchangeRef.current;
    const authoredStage = nativeStage.current;
    const resources = bundleMvrResources(activeBundleAssets.current);
    await mvrXchange.offer(async () => {
      const [{ exportMvrDocument }, { version }] = await Promise.all([import('./interchange/mvr/exportMvr'), import('../package.json')]);
      const stage = identifyStageLayout(stageForExchange(authoredStage), currentRig, interchange?.mvr?.uuids);
      if (authoredStage?.layout && stage?.layout) mvrOfferedLayouts.current.set(authoredStage.layout, stage.layout);
      const { bytes } = exportMvrDocument(currentRig, stage && { ...stage, screenEvents: [] }, version, interchange, resources);
      const fileName = (currentRig.name.replace(/[^\p{L}\p{N} ._-]/gu, '-').trim().slice(0, 96) || 'StageForge') + '.mvr';
      return { fileName, comment, bytes };
    });
  };
  // MVR (DIN SPEC 15801) rigs from StageForge or other tools. Parse purely first; clean
  // StageForge round trips commit directly, while foreign MVRs or StageForge MVRs with
  // merge/loss findings open the preflight dialog so nothing changes silently.
  const commitMvr = (pending: PendingMvr) => {
    if (!capabilitiesRef.current.edit) return;
    const recheck = reconfirmTwoStepReplacement(
      pending.consent,
      readReplacementSnapshot(),
      openRequestRef.current,
      (message) => window.confirm(message),
      'This MVR import was superseded by a newer file open.',
    );
    if (!recheck.ok) {
      if (pendingMvrRef.current === pending && recheck.reason !== 'designer-open' && recheck.reason !== 'recording-active') {
        setPendingMvr(null);
      }
      if (recheck.message) showToast(recheck.message);
      return;
    }
    const { rig: next, stage, interchange, report } = pending.result;
    restoreStageFromConcert(false);
    const reference = retainRigReplacementAssets(stage, pending.bundleAssets);
    const openToken = pending.desktopOpenToken;
    pending.desktopOpenToken = undefined;
    try {
      applyDocumentEdit('Imported an MVR scene', () => {
        setDeskOverlayMode('off');
        resetMvrDocument();
        cancelDemoLoads();
        setPendingMvr(null);
        aiBridgeRef.current?.notifyDocumentChanged();
        installStage(stage);
        installCrowd();
        installCableBook(undefined);
        installInterchange(interchange, reference);
        if (pending.gdtf) {
          const { reads, budget, parseCount } = pending.gdtf;
          gdtfPlayback.seed(activeBundleAssets.current, reads, budget, parseCount);
        }
        wallClock.set(0, false);
        timeline.stop();
        const lastWallMs = stage?.screenEvents.at(-1)?.atMs ?? 0;
        timeline.syncWallDuration(lastWallMs, (stage?.screenEvents.length ?? 0) > 0, true);
        applyRig(pending.normalized, true, 'replace');
        previewRig();
        installMvrReport({
          fileName: pending.fileName,
          rigName: next.name,
          report,
          importedAt: new Date().toISOString(),
        });
      });
    } finally {
      reference?.release();
    }
    if (openToken) {
      ackDesktopOpen(openToken, true, pending.normalized.name, true);
    } else {
      // H1: Renderer-side MVR import (drag-drop / ShowFiles file picker) detaches any prior desktop save path.
      detachDesktopDocument();
    }
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    // Keep the toast readable: a hostile or huge file can produce long names and many notes.
    const notes = report.notes.join(' ');
    const brief = notes.length > 240 ? `${[...notes].slice(0, 239).join('').trimEnd()}…` : notes;
    showToast(`Opened ${next.name} from MVR · ${count(report.fixtures, 'fixture', 'fixtures')} · ${count(report.trusses, 'truss', 'trusses')}${brief ? ' · ' + brief : ''}`);
  };
  const openMvrBytes = async (
    bytes: Uint8Array,
    consent: DocumentReplacementConsent,
    fileName = 'scene.mvr',
    desktopOpenToken?: string,
  ): Promise<'committed' | 'pending' | 'cancelled'> => {
    if (!capabilitiesRef.current.edit) return 'cancelled';
    if (!hasZipContainerMagic(bytes)) throw new Error('This .mvr file is not a valid ZIP archive.');
    const [{ importMvr }] = await Promise.all([
      import('./interchange/mvr/importMvr'),
      ensureShowSchemas(MVR_IMPORT_SCHEMA_VERSIONS),
    ]);
    let gdtf: PendingMvr['gdtf'];
    const { resources, ...result } = importMvr(bytes, {
      onGdtfProfiles: (reads, budget, parseCount) => { gdtf = { reads, budget, parseCount }; },
    });
    const normalized = normalizeDesign(result.rig);
    const assets = await mvrBundleAssets(resources, fileName, undefined, { checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries) });
    if (replacementCancelled(consent)) return 'cancelled';
    const bundleAssets = assets.length ? bundleAssetStore.retain(assets) : undefined;
    const pending: PendingMvr = {
      result,
      bundleAssets,
      normalized,
      request: consent.request,
      consent: { ...consent, label: fileName },
      fileName,
      gdtf,
      desktopOpenToken,
    };
    if (result.report.source === 'stageforge' && result.report.findings.length === 0) {
      try { commitMvr(pending); }
      finally { bundleAssets?.release(); }
      return 'committed';
    }
    setViewingMvrReport(false);
    setPendingMvr(pending);
    return 'pending';
  };
  const openFile = async (
    input: File | (() => Promise<File>),
    label?: string,
    existingConsent?: DocumentReplacementConsent,
  ): Promise<boolean> => {
    const fileLabel = label ?? (typeof input === 'function' ? undefined : input.name);
    const consent = existingConsent ?? startReplacement('open-file', { label: fileLabel });
    if (!consent) return false;
    const request = consent.request;
    beginApcDocumentRequest(request);
    try {
      setPendingMvr(null);
      setPendingLooseShow(null);
      const file = typeof input === 'function' ? await input() : input;
      if (replacementCancelled(consent)) return false;
      const effectiveConsent = consent.label ? consent : { ...consent, label: file.name };
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.mvr')) {
        const { MAX_ARCHIVE_BYTES } = await import('./interchange/mvr/archive');
        if (file.size > MAX_ARCHIVE_BYTES) throw new Error('This MVR file exceeds the 512 MiB limit.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (replacementCancelled(effectiveConsent)) return false;
        const outcome = await openMvrBytes(bytes, effectiveConsent, file.name);
        return outcome !== 'cancelled';
      }
      if (lower.endsWith('.zip') || lower.endsWith('.sfshow')) {
        const { MAX_BUNDLE_BYTES } = await loadShowBundle();
        if (file.size > MAX_BUNDLE_BYTES) throw new Error('This show exceeds the 512 MiB in-memory bundle limit.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (replacementCancelled(effectiveConsent)) return false;
        return Boolean(await openBundleBytes(bytes, effectiveConsent, false));
      }
      if (!lower.endsWith('.json')) {
        throw new Error('Choose a StageForge show (.sfshow, .stageforge.zip, .stageforge.show.json), production template (.stageforge.template.zip), rig (.stageforge.json), or MVR scene (.mvr).');
      }
      if (file.size > MAX_SHOW_JSON_BYTES) throw new Error('This JSON file exceeds the 32 MiB limit.');
      const text = await file.text();
      if (replacementCancelled(effectiveConsent)) return false;
      const outcome = await openLooseOrDocument(text, effectiveConsent);
      return outcome !== 'cancelled';
    } finally {
      finishApcDocumentRequest(request);
    }
  };
  const walkInVrBusyRef = useRef(false);
  const takeSaveSeqRef = useRef(0);
  const takeSaveLoopPromiseRef = useRef<Promise<void> | null>(null);
  const takeSavePendingRef = useRef<{ requested: boolean; nonDraftRequested: boolean }>({ requested: false, nonDraftRequested: false });
  const sessionSaveSeqRef = useRef(0);
  const sessionSavePendingRef = useRef<{ requested: boolean; forceOverwrite: boolean }>({ requested: false, forceOverwrite: false });
  const saveTakeRecoveryNow = useCallback((isDraft = false): Promise<void> => {
    if (!capabilitiesRef.current.edit || deskSnapshotRef.current) return Promise.resolve();
    if (!isDraft) {
      window.clearTimeout(recoveryTimerRef.current);
      takeSavePendingRef.current.nonDraftRequested = true;
    } else if (draftSaveInFlightRef.current && !takeSavePendingRef.current.nonDraftRequested) {
      return takeSaveLoopPromiseRef.current ?? Promise.resolve();
    }
    takeSavePendingRef.current.requested = true;
    if (takeSaveLoopPromiseRef.current) return takeSaveLoopPromiseRef.current;
    const loop = (async () => {
      try {
        while (takeSavePendingRef.current.requested) {
          const runIsDraft = !takeSavePendingRef.current.nonDraftRequested;
          takeSavePendingRef.current = { requested: false, nonDraftRequested: false };
          if (!capabilitiesRef.current.edit || deskSnapshotRef.current) return;
          const epoch = recoveryEpochRef.current;
          const saveSeq = ++takeSaveSeqRef.current;
          const snapDirtyRev = sessionDirtyMutationRevRef.current;
          const snapHistoryRev = historyEditRevisionRef.current;
          const snapDocId = sessionDocIdRef.current;
          const take = runIsDraft ? timelineRef.current.snapshot() : timelineRef.current.read();
          if (!take || (take.events.length === 0 && take.durationMs <= 0)) {
            if (!runIsDraft) {
              await defaultTakeRecoveryStore.clearOwned({
                ownerTabId: sessionTabIdRef.current,
                documentId: snapDocId,
                maxRevision: takeRevisionRef.current,
                adopted: adoptedTakeRef.current,
              }).catch(() => {});
            }
            continue;
          }
          const musicRef = readMusic();
          const screenRefVal = readScreenRef.current();
          const mediaBindings = new Map(assets.current);
          const base = runIsDraft ? undefined : timelineRef.current.readTakeSnapshot().base;
          if (runIsDraft) draftSaveInFlightRef.current = true;
          try {
            const trajectoryCache = fxRef.current.spectacle?.assets?.length ? cacheRecoverableTrajectories() : undefined;
            const showFile = await deskShowFileAsyncRef.current(rigRef.current, cuesRef.current, showStateRef.current, activeCueIdRef.current, take, { music: musicRef, screen: screenRefVal });
            if (trajectoryCache) await trajectoryCache;
            if (epoch !== recoveryEpochRef.current) continue;
            if (runIsDraft && !timelineRef.current.isRecording()) continue;
            if (!runIsDraft && (saveSeq !== takeSaveSeqRef.current || sessionDirtyMutationRevRef.current !== snapDirtyRev || historyEditRevisionRef.current !== snapHistoryRev)) {
              window.clearTimeout(recoveryTimerRef.current);
              takeSavePendingRef.current = { requested: true, nonDraftRequested: true };
              continue;
            }
            const referenced = referencedFiles(showFile.media, showFile.cues, showFile.timeline, showFile.stage, key => mediaBindings.has(key));
            const mediaFiles: { kind: 'file' | 'image' | 'video'; file: File }[] = [];
            for (const key of referenced) {
              const asset = mediaBindings.get(key);
              if (!asset?.file) continue;
              const sep = key.indexOf(':');
              const kind = key.slice(0, sep);
              if (kind === 'file' || kind === 'image' || kind === 'video') {
                mediaFiles.push({ kind, file: asset.file });
              }
            }
            const showJson = JSON.stringify(showFile);
            const nextTakeRevision = ++takeRevisionRef.current;
            const res = await defaultTakeRecoveryStore.save({
              showJson,
              base,
              isDraft: runIsDraft,
              mediaFiles,
              ownerTabId: sessionTabIdRef.current,
              documentId: snapDocId,
              revision: nextTakeRevision,
            });
            if (epoch !== recoveryEpochRef.current) continue;
            if (!runIsDraft && (sessionDirtyMutationRevRef.current !== snapDirtyRev || historyEditRevisionRef.current !== snapHistoryRev)) {
              window.clearTimeout(recoveryTimerRef.current);
              takeSavePendingRef.current = { requested: true, nonDraftRequested: true };
              continue;
            }
            if (!res.ok && (res.reason === 'too-large' || res.reason === 'conflict') && !runIsDraft) {
              showToast(res.message);
            }
          } catch {
            // Non-fatal local storage error.
          } finally {
            if (runIsDraft) draftSaveInFlightRef.current = false;
          }
        }
      } finally {
        takeSaveLoopPromiseRef.current = null;
      }
    })();
    takeSaveLoopPromiseRef.current = loop;
    return loop;
  }, [activeCamera, volume, showToast]);

  const saveTakeRecoveryNowRef = useRef(saveTakeRecoveryNow);
  saveTakeRecoveryNowRef.current = saveTakeRecoveryNow;

  const scheduleTakeRecovery = useCallback((delayMs = 1000) => {
    window.clearTimeout(recoveryTimerRef.current);
    recoveryTimerRef.current = window.setTimeout(() => {
      void saveTakeRecoveryNowRef.current(false);
    }, delayMs);
  }, []);

  const scheduleTakeRecoveryRef = useRef(scheduleTakeRecovery);
  scheduleTakeRecoveryRef.current = scheduleTakeRecovery;

  const flushTakeRecovery = useCallback(async (timeoutMs = 1500) => {
    window.clearTimeout(recoveryTimerRef.current);
    const take = timelineRef.current.isRecording() ? timelineRef.current.snapshot() : timelineRef.current.read();
    if (!take || (take.events.length === 0 && take.durationMs <= 0)) return;
    const work = saveTakeRecoveryNowRef.current(timelineRef.current.isRecording());
    await Promise.race([
      work,
      new Promise<void>(resolve => window.setTimeout(resolve, timeoutMs)),
    ]);
  }, []);

  // Check once on mount for an unsaved recovered take (never auto-applied).
  useEffect(() => {
    if (!capabilities.edit || viewerMode) return;
    let cancelled = false;
    const startEpoch = recoveryEpochRef.current;
    void defaultTakeRecoveryStore.readLatest().then(envelope => {
      if (cancelled || !envelope || recoveryEpochRef.current !== startEpoch) return;
      const currentTake = timelineRef.current.read();
      if (currentTake && (currentTake.events.length > 0 || currentTake.durationMs > 0)) return;
      setRecoverableTake(envelope);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [capabilities.edit, viewerMode]);

  // Checkpoint active recordings at most once per second while keeping committed take in `previous`.
  useEffect(() => {
    if (timeline.mode !== 'recording') return;
    const id = window.setInterval(() => {
      void saveTakeRecoveryNowRef.current(true);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timeline.mode]);

  useEffect(() => () => {
    window.clearTimeout(recoveryTimerRef.current);
  }, []);

  const [pendingDraftPromote, setPendingDraftPromote] = useState(0);
  const pendingDraftPromoteEpochRef = useRef(0);

  useEffect(() => {
    if (!pendingDraftPromote) return;
    if (pendingDraftPromoteEpochRef.current !== recoveryEpochRef.current) return;
    void saveTakeRecoveryNowRef.current(false);
  }, [pendingDraftPromote]);

  const cacheRecoverableTrajectories = async () => {
    const reference = activeBundleAssets.current;
    if (!reference) return;
    const lease = reference.retain();
    try {
      const { cacheCheckpointTrajectories } = await loadShowBundle();
      await cacheCheckpointTrajectories(reference, lease);
    } catch { /* Keep the local snapshot available for relinking. */ }
    finally { lease.release(); }
  };
  const restoreTrajectoryLease = async (file: ReturnType<typeof parseShowFile>) => {
    if (!file.spectacle?.assets?.length) return;
    try {
      const { recoverCheckpointTrajectories } = await loadShowBundle();
      return await recoverCheckpointTrajectories(file, bundleAssetStore);
    } catch { return undefined; }
  };
  const handleRestoreRecoveredTake = useCallback(async () => {
    const env = recoverableTakeRef.current;
    if (!env || !capabilitiesRef.current.edit || viewerModeRef.current || designerOpenRef.current || timelineRef.current.mode !== 'idle') return;
    const consent = startReplacement('restore-take');
    if (!consent) return;
    const epoch = recoveryEpochRef.current;
    let reference: AssetBundleReference | undefined;
    try {
      const parsed = await parseShowFileAsync(env.showJson);
      const hydrated = await defaultTakeRecoveryStore.hydrateMediaFiles(env);
      reference = await restoreTrajectoryLease(parsed);
      if (epoch !== recoveryEpochRef.current || timelineRef.current.mode !== 'idle') return;
      if (replacementCancelled(consent)) return;
      if (recoverableTakeRef.current !== env) return;
      const bundled: BundleAsset[] = hydrated.files.map(item => ({ kind: item.kind, file: item.file }));
      const warnings = hydrated.missing.length
        ? [`Missing cached media: ${hydrated.missing.join(', ')}.`]
        : [];
      recoverableTakeRef.current = null;
      setRecoverableTake(null);
      installShowDocumentRef.current(parsed, bundled, reference, warnings, {
        preserveRecovery: true,
        recoveryBase: env.base,
      });
      adoptedTakeRef.current = {
        ownerTabId: env.ownerTabId,
        documentId: env.documentId,
        revision: env.revision,
        showSha256: env.showSha256,
        savedAt: env.savedAt,
      };
      // A restored take has not been written to a show file yet; protect it against unprompted replacement/close.
      markSessionDirtyRef.current();
      if (env.isDraft) {
        pendingDraftPromoteEpochRef.current = recoveryEpochRef.current;
        setPendingDraftPromote(n => n + 1);
      }
      showToast(env.isDraft ? 'Recovered recording draft (stopped).' : 'Recovered saved take.');
    } catch (error) {
      if (epoch !== recoveryEpochRef.current) return;
      if (isShowSchemaLoadingError(error)) {
        showToast(error.message);
        return;
      }
      recoverableTakeRef.current = null;
      setRecoverableTake(null);
      void defaultTakeRecoveryStore.clearPresented({
        requesterTabId: sessionTabIdRef.current,
        envelope: {
          ownerTabId: env.ownerTabId,
          documentId: env.documentId,
          revision: env.revision,
          showSha256: env.showSha256,
          savedAt: env.savedAt,
        },
      });
      showToast('Recovered take data was invalid and could not be restored.');
    }
    finally { reference?.release(); }
  }, [recoverableTake, showToast]);

  const handleDismissRecoveredTake = useCallback(() => {
    const dismissed = recoverableTakeRef.current;
    window.clearTimeout(recoveryTimerRef.current);
    takeSavePendingRef.current = { requested: false, nonDraftRequested: false };
    recoveryEpochRef.current += 1;
    recoverableTakeRef.current = null;
    setRecoverableTake(null);
    if (dismissed) {
      void defaultTakeRecoveryStore.clearPresented({
        requesterTabId: sessionTabIdRef.current,
        envelope: {
          ownerTabId: dismissed.ownerTabId,
          documentId: dismissed.documentId,
          revision: dismissed.revision,
          showSha256: dismissed.showSha256,
          savedAt: dismissed.savedAt,
        },
      });
    }
  }, []);

  // --- Wave D DL7-DL9: Transactional IndexedDB session recovery (stageforge.session.v1) ---
  // Assigned on every render (no stale closure over readScreen / activeCamera / volume, QA H3); single-writer loop coalesces overlapping edits/transactions (qa-80 R2).
  const saveSessionCheckpointNow = (forceOverwrite = false): Promise<void> => {
    clearSessionTimer();
    if (!capabilitiesRef.current.edit || deskSnapshotRef.current) return Promise.resolve();
    if (!forceOverwrite && (!fileDirtyRef.current || hasPendingSessionOffer())) return Promise.resolve();
    sessionSavePendingRef.current.requested = true;
    if (forceOverwrite) sessionSavePendingRef.current.forceOverwrite = true;
    if (sessionSaveLoopPromiseRef.current) return sessionSaveLoopPromiseRef.current;
    const loop = (async () => {
      try {
        while (sessionSavePendingRef.current.requested) {
          const runForce = sessionSavePendingRef.current.forceOverwrite;
          sessionSavePendingRef.current = { requested: false, forceOverwrite: false };
          if (!capabilitiesRef.current.edit || deskSnapshotRef.current) return;
          // Re-check undecided boot recovery offer before and after async serialization (QA L1, Wave-1 M2).
          if (!runForce && (!fileDirtyRef.current || hasPendingSessionOffer())) return;
          const epoch = sessionRecoveryEpochRef.current;
          const saveSeq = ++sessionSaveSeqRef.current;
          const snapDirtyRev = sessionDirtyMutationRevRef.current;
          const snapDocId = sessionDocIdRef.current;
          const snapRigName = rigRef.current.name;
          const snapCueCount = cuesRef.current.length;
          const mediaMeta: SessionRecoveryMediaMeta[] = [];
          for (const [key, item] of assets.current.entries()) {
            const colon = key.indexOf(':');
            const kind = colon > 0 ? key.slice(0, colon) : '';
            const name = colon > 0 ? key.slice(colon + 1) : key;
            if ((kind === 'file' || kind === 'image' || kind === 'video') && name) {
              mediaMeta.push({ kind, name, byteLength: item.file.size });
            }
          }
          let showJson: string;
          try {
            const trajectoryCache = fxRef.current.spectacle?.assets?.length ? cacheRecoverableTrajectories() : undefined;
            const showFile = await deskShowFileAsyncRef.current(rigRef.current, cuesRef.current, showStateRef.current, activeCueIdRef.current, timelineRef.current.read());
            if (trajectoryCache) await trajectoryCache;
            if (epoch !== sessionRecoveryEpochRef.current || snapDocId !== sessionDocIdRef.current || (!runForce && (!fileDirtyRef.current || hasPendingSessionOffer()))) continue;
            if (saveSeq !== sessionSaveSeqRef.current || sessionDirtyMutationRevRef.current !== snapDirtyRev) {
              clearSessionTimer();
              sessionSavePendingRef.current.requested = true;
              if (runForce) sessionSavePendingRef.current.forceOverwrite = true;
              continue;
            }
            showJson = JSON.stringify(showFile);
          } catch (err) {
            if (epoch !== sessionRecoveryEpochRef.current || snapDocId !== sessionDocIdRef.current) continue;
            if (saveSeq !== sessionSaveSeqRef.current || sessionDirtyMutationRevRef.current !== snapDirtyRev) {
              clearSessionTimer();
              sessionSavePendingRef.current.requested = true;
              if (runForce) sessionSavePendingRef.current.forceOverwrite = true;
              continue;
            }
            if (sessionSavePendingRef.current.requested) continue;
            setSessionStatus('failed');
            setSessionStatusMsg(err instanceof Error ? err.message : 'Unable to serialize local recovery snapshot.');
            return;
          }
          const expectedRevision = sessionRevisionRef.current;
          const nextRevision = expectedRevision + 1;
          setSessionStatus('saving');
          const result = await defaultSessionRecoveryStore.save({
            documentId: snapDocId,
            ownerTabId: sessionTabIdRef.current,
            ownedDocumentIds: ownedSessionDocIdsRef.current,
            adopted: adoptedSessionRef.current,
            expectedRevision,
            nextRevision,
            rigName: snapRigName,
            cueCount: snapCueCount,
            showJson,
            mediaMeta,
            forceOverwrite: runForce,
            retainForeignOffer: retainedSessionOfferRef.current && Boolean(recoverableSessionRef.current),
          });
          if (epoch !== sessionRecoveryEpochRef.current || snapDocId !== sessionDocIdRef.current) continue;
          if (result.ok) {
            ownedSessionDocIdsRef.current.add(result.envelope.documentId);
            sessionRevisionRef.current = result.envelope.revision;
            savedCheckpointRef.current = { id: snapDocId, revision: snapDirtyRev };
            // Once we have written our own checkpoint for this document, we own the latest envelope directly;
            // keep any dead-owner lineage captured via `clearOwned` by updating `adoptedSessionRef` only if none.
            if (fileDirtyRef.current && sessionDirtyMutationRevRef.current !== snapDirtyRev) {
              clearSessionTimer();
              sessionSavePendingRef.current.requested = true;
              continue;
            }
            setSessionStatus('saved');
            setSessionStatusMsg(null);
          } else if (result.reason === 'conflict' || result.reason === 'incompatible') {
            setSessionStatus('conflict');
            setSessionStatusMsg(result.message);
          } else {
            setSessionStatus('failed');
            setSessionStatusMsg(result.message);
          }
        }
      } finally {
        sessionSaveLoopPromiseRef.current = null;
      }
    })();
    sessionSaveLoopPromiseRef.current = loop;
    return loop;
  };

  const saveSessionCheckpointNowRef = useRef(saveSessionCheckpointNow);
  saveSessionCheckpointNowRef.current = saveSessionCheckpointNow;

  const scheduleSessionCheckpoint = useCallback(() => {
    if (!capabilitiesRef.current.edit || deskSnapshotRef.current) return;
    // Pause checkpoint writes while an undecided boot recovery offer is still displayed or loading (QA H2, Wave-1 M2)
    // so stray edits never hide or clobber the crash checkpoint before Restore/Dismiss.
    if (hasPendingSessionOffer()) return;
    clearSessionTimer();
    sessionTimerRef.current = window.setTimeout(() => {
      sessionTimerRef.current = undefined;
      void saveSessionCheckpointNowRef.current(false);
    }, 750);
  }, [clearSessionTimer]);
  scheduleSessionCheckpointRef.current = scheduleSessionCheckpoint;

  const captureCurrentSaveOwnership = useCallback((): ConfirmedSaveOwnership => ({
    session: {
      ownerTabId: sessionTabIdRef.current,
      documentId: sessionDocIdRef.current,
      maxRevision: sessionRevisionRef.current,
      adopted: adoptedSessionRef.current,
    },
    take: {
      ownerTabId: sessionTabIdRef.current,
      documentId: sessionDocIdRef.current,
      maxRevision: takeRevisionRef.current,
      adopted: adoptedTakeRef.current,
    },
  }), []);

  const markSessionDirty = useCallback(() => {
    if (!capabilitiesRef.current.edit) return;
    sessionDirtyMutationRevRef.current += 1;
    publishDesktopDocument(true, true);
    if (deskSnapshotRef.current) {
      concertEditedRef.current = true;
      return;
    }
    fileDirtyRef.current = true;
    setFileDirty(true);
    scheduleSessionCheckpoint();
  }, [publishDesktopDocument, scheduleSessionCheckpoint]);
  const markSessionDirtyRef = useRef(markSessionDirty);
  markSessionDirtyRef.current = markSessionDirty;

  const markConfirmedDiskSave = useCallback((ownership?: ConfirmedSaveOwnership) => {
    const resolved = ownership ?? captureCurrentSaveOwnership();
    const recordingTake = timelineRef.current.isRecording();
    clearSessionTimer();
    sessionSavePendingRef.current = { requested: false, forceOverwrite: false };
    sessionBootLoadInFlightRef.current = false;
    sessionRecoveryEpochRef.current += 1;
    if (!recordingTake) {
      window.clearTimeout(recoveryTimerRef.current);
      takeSavePendingRef.current = { requested: false, nonDraftRequested: false };
      recoveryEpochRef.current += 1;
    }
    if (resolved.session.documentId === sessionDocIdRef.current) {
      adoptedSessionRef.current = null;
      if (!recordingTake) adoptedTakeRef.current = null;
    }
    fileDirtyRef.current = false;
    publishDesktopDocument(false);
    setFileDirty(false);
    setSessionStatus('idle');
    setSessionStatusMsg(null);
    // Callers only invoke `markConfirmedDiskSave` after verifying `sessionDirtyMutationRevRef` and `sessionDocIdRef`
    // did not advance during the save, so any autosave checkpoint written while the Save dialog was open represents
    // the exact saved state and must also be cleared (Sonnet QA H1).
    void defaultSessionRecoveryStore.clearOwned({
      ...resolved.session,
      maxRevision: Number.MAX_SAFE_INTEGER,
    });
    void defaultTakeRecoveryStore.clearOwned({
      ...resolved.take,
      maxRevision: recordingTake ? resolved.take.maxRevision : Number.MAX_SAFE_INTEGER,
    });
  }, [captureCurrentSaveOwnership, publishDesktopDocument]);

  const flushSessionCheckpoint = useCallback(async (timeoutMs = 1500) => {
    clearSessionTimer();
    if (!fileDirtyRef.current || deskSnapshotRef.current) return true;
    let timer: number | undefined;
    try {
      await Promise.race([
        saveSessionCheckpointNowRef.current(false),
        new Promise<void>(resolve => { timer = window.setTimeout(resolve, timeoutMs); }),
      ]);
      const saved = savedCheckpointRef.current;
      return !fileDirtyRef.current || (saved?.id === sessionDocIdRef.current && saved.revision === sessionDirtyMutationRevRef.current);
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  const resetSessionForSwitch = useCallback((preservePendingOffer = false) => {
    clearSessionTimer();
    sessionSavePendingRef.current = { requested: false, forceOverwrite: false };
    sessionSaveSeqRef.current += 1;
    if (!preservePendingOffer) {
      sessionRecoveryEpochRef.current += 1;
      pendingSessionOfferRef.current = null;
      sessionBootLoadInFlightRef.current = false;
    }
    const nextDocId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `doc-${Date.now()}`;
    sessionDocIdRef.current = nextDocId;
    ownedSessionDocIdsRef.current.add(nextDocId);
    sessionRevisionRef.current = 0;
    adoptedSessionRef.current = null;
    fileDirtyRef.current = false;
    publishDesktopDocument(false, true);
    setFileDirty(false);
    setSessionStatus('idle');
    setSessionStatusMsg(null);
  }, [publishDesktopDocument]);
  const resetSessionForSwitchRef = useRef(resetSessionForSwitch);
  resetSessionForSwitchRef.current = resetSessionForSwitch;

  // Check once on mount for an unsaved local session checkpoint (never auto-applied, DL8).
  useEffect(() => {
    if (!capabilities.edit || viewerMode) return;
    let cancelled = false;
    const startEpoch = sessionRecoveryEpochRef.current;
    const startDocId = sessionDocIdRef.current;
    // An offer presented after another show was opened must not pause checkpoints for that newer document.
    const retainIfDocumentChanged = () => {
      if (sessionDocIdRef.current !== startDocId) retainedSessionOfferRef.current = true;
    };
    sessionBootLoadInFlightRef.current = true;
    void defaultSessionRecoveryStore.load().then(async result => {
      if (cancelled || sessionRecoveryEpochRef.current !== startEpoch) {
        sessionBootLoadInFlightRef.current = false;
        return;
      }
      if (result.warning) showToast(result.warning);
      const ownDesk = result.current?.ownerTabId === sessionTabIdRef.current
        && result.current.documentId === sessionDocIdRef.current;
      if (!result.current || ownDesk) {
        sessionBootLoadInFlightRef.current = false;
        if (fileDirtyRef.current && capabilitiesRef.current.edit && !viewerModeRef.current) {
          scheduleSessionCheckpoint();
        }
        return;
      }
      const offer = result.current;
      pendingSessionOfferRef.current = offer;
      sessionBootLoadInFlightRef.current = false;
      try {
        await parseShowFileAsync(offer.showJson);
      } catch (error) {
        if (cancelled || sessionRecoveryEpochRef.current !== startEpoch) {
          if (pendingSessionOfferRef.current === offer) pendingSessionOfferRef.current = null;
          return;
        }
        if (isShowSchemaLoadingError(error)) {
          retainIfDocumentChanged();
          recoverableSessionRef.current = offer;
          if (pendingSessionOfferRef.current === offer) pendingSessionOfferRef.current = null;
          setRecoverableSession(offer);
          showToast(error.message);
          return;
        }
        if (pendingSessionOfferRef.current === offer) pendingSessionOfferRef.current = null;
        if (recoverableSessionRef.current === offer) recoverableSessionRef.current = null;
        showToast('Ignored corrupt local session checkpoint.');
        if (fileDirtyRef.current && capabilitiesRef.current.edit && !viewerModeRef.current) {
          scheduleSessionCheckpoint();
        }
        return;
      }
      if (cancelled || sessionRecoveryEpochRef.current !== startEpoch) {
        if (pendingSessionOfferRef.current === offer) pendingSessionOfferRef.current = null;
        return;
      }
      retainIfDocumentChanged();
      recoverableSessionRef.current = offer;
      if (pendingSessionOfferRef.current === offer) pendingSessionOfferRef.current = null;
      setRecoverableSession(offer);
    }).catch(() => {
      sessionBootLoadInFlightRef.current = false;
      pendingSessionOfferRef.current = null;
    });
    return () => {
      cancelled = true;
      sessionBootLoadInFlightRef.current = false;
      pendingSessionOfferRef.current = null;
    };
  }, [capabilities.edit, viewerMode, showToast, scheduleSessionCheckpoint]);

  useEffect(() => () => {
    clearSessionTimer();
  }, [clearSessionTimer]);

  // A temporary Viewer session may still have a dirty desk behind it.
  const hasDirtyDesk = fileDirty && (capabilities.edit || (viewerMode && !!deskSnapshotRef.current));
  useEffect(() => {
    if (!hasDirtyDesk && concertActIndex === null) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!fileDirtyRef.current && !concertEditedRef.current) return;
      if (vrLeaveApprovedRef.current) return;
      if (window.stageforgeDesktop && !deskSnapshotRef.current) {
        // Desktop shows its native Stay/Leave box only when armed: arm just while no checkpoint covers this revision.
        const saved = savedCheckpointRef.current;
        if (saved?.id === sessionDocIdRef.current && saved.revision === sessionDirtyMutationRevRef.current) return;
      }
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasDirtyDesk, concertActIndex]);

  const handleRestoreRecoveredSession = useCallback(async () => {
    const env = recoverableSessionRef.current;
    if (!env || !capabilitiesRef.current.edit || viewerModeRef.current || designerOpenRef.current || timelineRef.current.mode !== 'idle') return;
    const consent = startReplacement('restore-session');
    if (!consent) return;
    const startRecoveryEpoch = sessionRecoveryEpochRef.current;
    let reference: AssetBundleReference | undefined;
    try {
      const parsed = await parseShowFileAsync(env.showJson);
      reference = await restoreTrajectoryLease(parsed);
      if (startRecoveryEpoch !== sessionRecoveryEpochRef.current || timelineRef.current.mode !== 'idle') return;
      if (replacementCancelled(consent)) return;
      if (recoverableSessionRef.current !== env) return;
      recoverableSessionRef.current = null;
      retainedSessionOfferRef.current = false;
      setRecoverableSession(null);
      installShowDocumentRef.current(parsed, [], reference, [], {
        preserveRecovery: true,
        preserveSession: true,
      });
      // Adopt recovered document identity & revision; only treat foreign-tab envelopes as adopted via `adoptedSessionRef`.
      sessionDocIdRef.current = env.documentId;
      if (!env.ownerTabId || env.ownerTabId === sessionTabIdRef.current) {
        ownedSessionDocIdsRef.current.add(env.documentId);
      }
      adoptedSessionRef.current = {
        ownerTabId: env.ownerTabId,
        documentId: env.documentId,
        revision: env.revision,
        contentHash: env.contentHash,
      };
      sessionRevisionRef.current = env.revision;
      fileDirtyRef.current = true;
      publishDesktopDocument(true);
      setFileDirty(true);
      setSessionStatus('saved');
      setSessionStatusMsg(null);
      const missingMediaNames = env.mediaMeta
        .filter(m => !assets.current.has(`${m.kind}:${m.name}`))
        .map(m => m.name);
      const mediaNote = missingMediaNames.length
        ? ` · Relink media: ${missingMediaNames.slice(0, 3).join(', ')}${missingMediaNames.length > 3 ? ` (+${missingMediaNames.length - 3})` : ''}`
        : '';
      showToast(`Recovered unsaved session (${parsed.cues.length} cues${mediaNote}).`);
    } catch (error) {
      if (startRecoveryEpoch !== sessionRecoveryEpochRef.current) return;
      if (isShowSchemaLoadingError(error)) {
        showToast(error.message);
        return;
      }
      recoverableSessionRef.current = null;
      setRecoverableSession(null);
      void defaultSessionRecoveryStore.clearPresented({
        requesterTabId: sessionTabIdRef.current,
        envelope: env,
      });
      showToast('Recovered session data was invalid and could not be restored.');
    }
    finally { reference?.release(); }
  }, [showToast]);

  const handleDismissRecoveredSession = useCallback(() => {
    const dismissed = recoverableSessionRef.current ?? pendingSessionOfferRef.current;
    clearSessionTimer();
    sessionSavePendingRef.current = { requested: false, forceOverwrite: false };
    sessionBootLoadInFlightRef.current = false;
    sessionRecoveryEpochRef.current += 1;
    pendingSessionOfferRef.current = null;
    recoverableSessionRef.current = null;
    retainedSessionOfferRef.current = false;
    setRecoverableSession(null);
    const clearWork = dismissed
      ? defaultSessionRecoveryStore.clearPresented({
          requesterTabId: sessionTabIdRef.current,
          envelope: dismissed,
        })
      : Promise.resolve({ cleared: false });
    void clearWork.then(() => {
      if (fileDirtyRef.current && capabilitiesRef.current.edit && !viewerModeRef.current) {
        scheduleSessionCheckpoint();
      }
    });
  }, [scheduleSessionCheckpoint]);

  // One checked transition for every route into the XR page (QA D3). Desktop skips the browser unload prompt,
  // so the renderer itself must prove the current revision is checkpointed or that the user chose to discard it.
  const vrLeaveApprovedRef = useRef(false);
  const deskCoveredForLeave = useCallback((discardedRevision: number | null): boolean => {
    if (!fileDirtyRef.current || deskSnapshotRef.current) return true;
    const saved = savedCheckpointRef.current;
    if (saved?.id === sessionDocIdRef.current && saved.revision === sessionDirtyMutationRevRef.current) return true;
    return discardedRevision === sessionDirtyMutationRevRef.current;
  }, []);

  /** Flush recovery, then require a matching checkpoint or an explicit discard. Resolves the approved discard revision, or `false` to stay. */
  const prepareDeskForVrLeave = useCallback(async (): Promise<{ discardedRevision: number | null } | false> => {
    await Promise.all([flushTakeRecovery(1500), flushSessionCheckpoint(1500)]);
    if (deskCoveredForLeave(null)) return { discardedRevision: null };
    const revision = sessionDirtyMutationRevRef.current;
    const leave = window.confirm(
      'StageForge could not save a local recovery copy of your unsaved changes. Leave the editor for VR and discard them?',
    );
    return leave ? { discardedRevision: revision } : false;
  }, [flushTakeRecovery, flushSessionCheckpoint, deskCoveredForLeave]);

  const handleNavigateVrLink = useCallback((href: string) => {
    if (timelineRef.current.isRecording()) {
      showToast('Stop recording first.');
      return;
    }
    if (walkInVrBusyRef.current) return;
    walkInVrBusyRef.current = true;
    const startDocEpoch = desktopDocEpochRef.current;
    const startOpenReq = openRequestRef.current;
    void (async () => {
      try {
        const prepared = await prepareDeskForVrLeave();
        if (!prepared) return;
        if (
          desktopDocEpochRef.current !== startDocEpoch
          || openRequestRef.current !== startOpenReq
          || timelineRef.current.isRecording()
          || !deskCoveredForLeave(prepared.discardedRevision)
        ) {
          showToast('VR navigation cancelled because the current show changed.');
          return;
        }
        approveVrLeave(vrLeaveApprovedRef, prepared.discardedRevision !== null);
        window.location.assign(href);
      } finally {
        walkInVrBusyRef.current = false;
      }
    })();
  }, [prepareDeskForVrLeave, deskCoveredForLeave, showToast]);

  const handleWalkInVr = useCallback(async (options?: { preferRecordedTake?: boolean }) => {
    if (walkInVrBusyRef.current) return;
    if (timelineRef.current.isRecording()) {
      showToast('Stop recording first.');
      return;
    }
    const liveOutputActive =
      liveDmxRef.current.hasOutputActivity()
      || clockModeRef.current !== 'master'
      || Boolean(aiBridgeRef.current?.enabled);
    if (liveOutputActive) {
      const ok = window.confirm(
        'Opening Walk in VR will stop active DMX, Show Control, and AI Bridge output in this window. Continue?',
      );
      if (!ok) return;
    }
    walkInVrBusyRef.current = true;
    const startSessionEpoch = sessionEpochRef.current;
    const startDocEpoch = desktopDocEpochRef.current;
    const startOpenReq = openRequestRef.current;
    const startDirtyRev = sessionDirtyMutationRevRef.current;
    const walkStale = () => {
      if (
        sessionEpochRef.current !== startSessionEpoch
        || desktopDocEpochRef.current !== startDocEpoch
        || openRequestRef.current !== startOpenReq
        || viewerModeRef.current
        || designerOpenRef.current
        || timelineRef.current.isRecording()
      ) {
        return true;
      }
      if (sessionDirtyMutationRevRef.current !== startDirtyRev) {
        showToast('Walk in VR cancelled because the current show changed while loading.');
        return true;
      }
      return false;
    };
    try {
      const prepared = await prepareDeskForVrLeave();
      if (!prepared) return;
      const { discardedRevision } = prepared;
      if (walkStale()) return;
      if (concertActIndexRef.current !== null && !options?.preferRecordedTake) {
        approveVrLeave(vrLeaveApprovedRef, discardedRevision !== null);
        window.location.assign(
          `${import.meta.env.BASE_URL}xr-show.html?concert=detroit&act=${concertActIndexRef.current + 1}`,
        );
        return;
      }
      // Strip cableBook from XR handoff so VR never bumps to v27 or spends the 4 MiB handoff budget.
      const file = await deskShowFileAsync(
        rigRef.current, cuesRef.current, showStateRef.current, activeCueIdRef.current,
        timelineRef.current.snapshot(), undefined, undefined, undefined, true,
      );
      if (walkStale()) return;
      const { saveCustomStageForXrWalk } = await import('./xr/xrHandoff');
      const saved = await saveCustomStageForXrWalk({
        showFile: file,
        resolveModelBytes: digest => activeBundleAssets.current?.readByDigest('venue-prop-glb', digest),
        resolveTrajectoryBytes: id => activeBundleAssets.current?.read('drone-trajectory', id),
        resolveAudioFile: name => assets.current.get('file:' + name)?.file,
      });
      if (walkStale()) return;
      if (!saved.ok || !saved.id) {
        showToast(saved.reason ?? 'Could not prepare custom stage VR handoff.');
        return;
      }
      if (!deskCoveredForLeave(discardedRevision)) {
        showToast('Walk in VR cancelled because the current show changed while loading.');
        return;
      }
      if (saved.warnings?.length) showToast(saved.warnings[0]);
      approveVrLeave(vrLeaveApprovedRef, discardedRevision !== null);
      window.location.assign(`${import.meta.env.BASE_URL}xr-show.html?walk=${encodeURIComponent(saved.id)}`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not open Walk in VR.');
    } finally {
      walkInVrBusyRef.current = false;
    }
  }, [rig, cues, showState, activeCueId, activeCamera, volume, timeline, showToast, prepareDeskForVrLeave, deskCoveredForLeave]);

  const serializeCurrentShow = async (
    format: ShowSaveFormat,
    isStale: () => boolean,
  ) => {
    const rigName = rig.name;
    const bundledMedia = new Map(assets.current);
    const looseEntries = [...(activeBundleAssets.current?.entries ?? [])];
    const reference = (format === 'sfshow' || format === 'bundle') ? activeBundleAssets.current?.retain() : undefined;
    try {
      const file = await deskShowFileAsync(rig, cues, showState, activeCueId, timeline.snapshot());
      if (isStale()) return null;
      const { serializeShowSave } = await loadShowBundle();
      if (isStale()) return null;
      const serialized = await serializeShowSave(format, file, bundledMedia, looseEntries, reference);
      return isStale() ? null : { ...serialized, file, rigName };
    } finally {
      reference?.release();
    }
  };

  const [webFileCommitQueue] = useState(createFileCommitQueue);
  const STALE_SAVE_MSG = 'The active show changed while saving; save again.';

  const captureSave = () => {
    const dirtyRev = sessionDirtyMutationRevRef.current;
    const docEpoch = desktopDocEpochRef.current;
    const sessionEpoch = sessionEpochRef.current;
    const openReq = openRequestRef.current;
    const docId = sessionDocIdRef.current;
    const ownership = captureCurrentSaveOwnership();
    // Identity-only staleness: the document/session/open request was replaced. A plain edit does not count.
    const isDocumentReplaced = () =>
      desktopDocEpochRef.current !== docEpoch
      || sessionEpochRef.current !== sessionEpoch
      || openRequestRef.current !== openReq
      || sessionDocIdRef.current !== docId;
    const isStale = () => sessionDirtyMutationRevRef.current !== dirtyRev || isDocumentReplaced();
    return { ownership, isStale, isDocumentReplaced };
  };

  const handleDesktopSave = async (type: 'saveCurrent' | 'saveAs' = 'saveCurrent', requestedFormat: ShowSaveFormat = 'sfshow') => {
    if (!capabilitiesRef.current.save) return;
    if (deskSnapshotRef.current) throw new Error(CONCERT_SAVE_MESSAGE);
    const bridge = window.stageforgeDesktop;
    if (!bridge?.documentAction) {
      await saveDocument(requestedFormat);
      return;
    }
    const saveCopy = type === 'saveAs' && requestedFormat !== 'sfshow';
    const saveRequest = saveCopy ? desktopSaveRequestRef.current : ++desktopSaveRequestRef.current;
    const copyCanConfirm = desktopBindingSavesRef.current === 0;
    const documentRevision = desktopDocumentRevisionRef.current;
    const save = captureSave();
    const superseded = () => !saveCopy && desktopSaveRequestRef.current !== saveRequest;
    const isStale = () => superseded() || save.isStale();
    // Submit in invocation order even when formats serialize at different speeds.
    // The next preparation can proceed while main waits for a dialog or disk I/O.
    const preparation = desktopSavePreparationRef.current.then(async () => {
      if (isStale()) return null;
      const docState = type === 'saveCurrent' ? await bridge.documentAction({ type: 'getState' }) : undefined;
      if (isStale()) return null;
      const format = (docState?.canDirectSave && docState.saveFormat) || requestedFormat;
      const serialized = await serializeCurrentShow(format, isStale);
      if (!serialized || isStale()) return null;
      const { blob, text, file, rigName } = serialized;
      const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
      if (isStale()) return null;
      const result = bridge.documentAction({
        type,
        format,
        suggestedName: saveCopy
          ? stageDownloadFilename(rigName.slice(0, 224), stageArchiveExtension(format))
          : rigName.slice(0, 128),
        title: rigName.slice(0, 128),
        documentRevision,
        expectedDocGeneration: docState?.canDirectSave ? (docState.docGeneration ?? null) : null,
        ...(bytes ? { bytes } : { text }),
      });
      return { format, file, rigName, result };
    });
    desktopSavePreparationRef.current = preparation.then(() => {}, () => {});
    if (!saveCopy) desktopBindingSavesRef.current += 1;
    try {
      const submitted = await preparation;
      const res = await submitted?.result;
      if (superseded()) return;
      if (res?.cancelled) {
        if (!saveCopy && !copyCanConfirm) showToast('Save cancelled. Save again to write the current show.');
        return;
      }
      if (!submitted || res?.stale || isStale()) {
        showToast(STALE_SAVE_MSG);
      } else if (res?.saved) {
        if (!saveCopy || (copyCanConfirm && desktopSaveRequestRef.current === saveRequest)) {
          markConfirmedDiskSave(save.ownership);
        }
        const { format, file, rigName } = submitted;
        const saved = `Saved ${res.displayName || rigName}.`;
        showToast(format === 'show' && hasCustomGlbs(file)
          ? saved + ' Custom 3D GLB files travel in Show Bundles (.sfshow / .stageforge.zip).'
          : saved);
      }
    } finally {
      if (!saveCopy) desktopBindingSavesRef.current -= 1;
    }
  };

  const handleNewShow = (): boolean => {
    const consent = startReplacement('new-show');
    if (!consent) return false;
    void (async () => {
      try {
        const nextRig = structuredClone(RIG_TEMPLATES.signal_tower);
        const nextStage = structuredClone(SIGNAL_TOWER_STAGE);
        const nextLook: ShowState = {
          ...structuredClone(INITIAL_SHOW_STATE),
          laser: signalTowerLaser(INITIAL_SHOW_STATE.laser),
          led: { ...INITIAL_SHOW_STATE.led, tourText: 'SIGNAL TOWER // LIVE FEED' },
        };
        const fresh = await makeShowFileAsync(
          nextRig,
          presetCues(nextRig),
          nextLook,
          null,
          { camera: 'foh', volume: 0.72 },
          undefined,
          { music: NO_MUSIC, screen: NO_SCREEN },
          nextStage,
        );
        if (replacementCancelled(consent)) return;
        stopLiveOutputBeforeStructuralChange('Started a new show');
        installShowDocument(fresh, [], undefined, []);
        void window.stageforgeDesktop?.documentAction?.({ type: 'markUntitled' })?.catch(() => {});
        showToast('Started a new show.');
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not start a new show.');
      }
    })();
    return true;
  };

  const saveDocument = async (action: FileAction, visibleOnly = false) => {
    if (!capabilitiesRef.current.save) return;
    if (action === 'rig') return downloadRig(rig);
    if (action === 'template') {
      if (deskSnapshotRef.current) throw new Error(CONCERT_SAVE_MESSAGE);
      const { isStale } = captureSave();
      // Capture every document field synchronously before any await so concurrent edits cannot tear the snapshot.
      const snapshot = {
        rig,
        cues,
        look: showState,
        activeCueId: cues.some((c) => c.id === activeCueId) ? activeCueId : null,
        controls: { camera: activeCamera, volume: volumeRef.current },
        stage: stageWithExportedIds(nativeStage.current),
        interchange: interchangeRef.current,
        crowd: crowdRef.current,
        cameraShots: cameraShotsRef.current,
        spectacle: fxRef.current.spectacle,
        cableBook: cableBookRef.current,
      };
      const reference = activeBundleAssets.current?.retain();
      try {
        const { createProductionTemplate, PRODUCTION_TEMPLATE_SUFFIX } = await import('./data/productionTemplate');
        if (isStale() || deskSnapshotRef.current || !capabilitiesRef.current.save) {
          showToast(STALE_SAVE_MSG);
          return;
        }
        const artifact = await createProductionTemplate({ ...snapshot, bundleAssets: reference });
        if (isStale() || deskSnapshotRef.current || !capabilitiesRef.current.save) {
          showToast(STALE_SAVE_MSG);
          return;
        }
        downloadStageFile(snapshot.rig.name, PRODUCTION_TEMPLATE_SUFFIX, artifact.blob);
        if (artifact.droppedPassthrough) {
          showToast('Production template omitted imported MVR passthrough XML so template copies stay independent.');
        }
      } finally {
        reference?.release();
      }
      return;
    }
    if (action === 'sfshow' || action === 'show' || action === 'loose-show' || action === 'bundle') {
      if (deskSnapshotRef.current) throw new Error(CONCERT_SAVE_MESSAGE);
      const bridge = window.stageforgeDesktop;
      if (bridge?.documentAction) return handleDesktopSave('saveAs', action);
      const { isStale: isEditedOrReplaced, isDocumentReplaced, ownership } = captureSave();

      // On the web, open the File System Access picker synchronously in the click gesture before any await
      // so real disk writes can be acknowledged, while unacknowledged `<a download>` retains recovery.
      const webPicker = bridge
        ? ({ mode: 'fallback-download' } as const)
        : await openWebSavePicker(window as unknown as WebSavePickerWindow, rig.name, action);
      if (webPicker.mode === 'cancelled') return;
      // A picked save writes the snapshot captured at click time, so later edits must not abort it: only a replaced
      // document or a newer picked save request does. Edits made meanwhile stay dirty (markConfirmedDiskSave).
      const pickedSeq = webPicker.mode === 'picked' ? ++webSaveSeqRef.current : 0;
      const isStale = webPicker.mode === 'picked'
        ? () => isDocumentReplaced() || webSaveSeqRef.current !== pickedSeq
        : isEditedOrReplaced;
      if (isStale()) {
        showToast(STALE_SAVE_MSG);
        return;
      }

      const serialized = await serializeCurrentShow(action, isStale);
      if (!serialized || isStale()) {
        showToast(STALE_SAVE_MSG);
        return;
      }

      if (webPicker.mode === 'picked') {
        let outcome: FileCommitOutcome;
        try {
          // Per-file serialized queue: a slow older writer can neither close after a newer one nor clear dirty state.
          outcome = await webFileCommitQueue.commit(webPicker.handle, serialized.blob ?? serialized.text!, isStale);
        } catch (err) {
          if ((err as { name?: string } | null)?.name === 'AbortError') return;
          throw err;
        }
        const savedLabel = webPicker.handle.name || `${serialized.rigName}.${stageArchiveExtension(action)}`;
        if (outcome === 'aborted') {
          showToast(STALE_SAVE_MSG);
          return;
        }
        if (isEditedOrReplaced()) {
          showToast(`${STALE_SAVE_MSG} ${savedLabel} holds the earlier version; newer edits remain unsaved.`);
          return;
        }
        markConfirmedDiskSave(ownership);
        if (action === 'show' && hasCustomGlbs(serialized.file)) {
          showToast(`Saved ${savedLabel}. Custom 3D GLB files travel in Show Bundles (.sfshow / .stageforge.zip).`);
        } else {
          showToast(`Saved ${savedLabel}.`);
        }
        return;
      }

      const ext = stageArchiveExtension(action);
      const downloadBlob = serialized.blob ?? new Blob([serialized.text!], { type: 'application/json' });
      downloadStageFile(serialized.rigName, ext, downloadBlob);
      if (action === 'show' && hasCustomGlbs(serialized.file)) {
        showToast('Saved show JSON. Custom 3D GLB files travel in Show Bundles (.sfshow / .stageforge.zip).');
      }
      // Browser `<a download>` provides no write completion acknowledgement (Finding 2):
      // retain `fileDirty`, D2 Undo/Redo history, and recovery checkpoints until an acknowledged save completes.
      return;
    } else if (action === 'glb' || action === 'glbStage') {
      if (!engineRef.current) throw new Error('The 3D stage is still loading.');
      const withRoom = action === 'glb';
      downloadStageFile(rig.name, withRoom ? 'glb' : 'stage.glb', await engineRef.current.exportCurrentStageGlb(withRoom));
    } else if (action === 'dxf' || action === 'svg' || action === 'fieldsCsv' || (action === 'mvr' && visibleOnly)) {
      const { stageDrawingDownload } = await import('./data/stageDrawingDownload');
      if (rigRef.current !== rig || !capabilitiesRef.current.save) return;
      const authoredStage = nativeStage.current;
      const stage = action === 'mvr'
        ? identifyStageLayout(stageForExchange(authoredStage), rig, interchangeRef.current?.mvr?.uuids)
        : studioStage;
      // Share layout IDs with full MVR without promoting the native show on a scoped export.
      if (action === 'mvr' && authoredStage?.layout && stage?.layout && authoredStage.layout !== stage.layout) {
        mvrOfferedLayouts.current.set(authoredStage.layout, stage.layout);
      }
      const drawing = await stageDrawingDownload(action, rig, stage, visibleOnly ? layerView : undefined,
        interchangeRef.current, action === 'mvr' ? bundleMvrResources(activeBundleAssets.current) : undefined);
      if (rigRef.current !== rig || !capabilitiesRef.current.save) return;
      downloadStageFile(rig.name, drawing.extension, drawing.blob);
      if (drawing.notes?.length) showToast(`Exported MVR · ${drawing.notes.join(' ')}`);
    } else if (action === 'mvr') {
      const [{ exportMvrDocument }, { version }] = await Promise.all([import('./interchange/mvr/exportMvr'), import('../package.json')]);
      if (rigRef.current !== rig || !capabilitiesRef.current.save) return;
      const prev = retireSupersededFixtureFocus(interchangeRef.current, rig);
      const stage = identifyStageLayout(stageForExchange(nativeStage.current), rig, prev?.mvr?.uuids);
      const exported = exportMvrDocument(rig, stage, version, prev, bundleMvrResources(activeBundleAssets.current));
      // Preserve unrelated source passthrough even if this export omitted unsupported fragments.
      const nextInterchange = prev?.mvr?.passthrough
        ? { mvr: { ...exported.interchange.mvr, passthrough: prev.mvr.passthrough } }
        : exported.interchange;
      // Reuse exported IDs on later saves without replacing the live, pre-flighted layout.
      const liveLayout = nativeStage.current?.layout;
      if (liveLayout && stage?.layout) exportedLayouts.current.set(liveLayout, stage.layout);
      interchangeRef.current = nextInterchange;
      downloadStageFile(rig.name, 'mvr', new Blob([exported.bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
      if (exported.notes.length) showToast(`Exported MVR · ${exported.notes.join(' ')}`);
    } else if (action === 'inventoryCsv') {
      const { equipmentInventoryCsv } = await import('./data/equipmentInventory');
      downloadStageFile(rig.name, 'equipment.csv', new Blob([equipmentInventoryCsv(rig, studioStage, shopStock)], { type: 'text/csv;charset=utf-8' }));
    } else if (action === 'riggingPowerCsv') {
      downloadStageFile(rig.name, 'rigging-power.csv', new Blob([riggingPowerCsv(rig, studioStage)], { type: 'text/csv;charset=utf-8' }));
    } else if (action === 'patchSheetCsv') {
      const { buildShowPaperwork, patchSheetCsv } = await loadShowPaperwork();
      const pw = buildShowPaperwork(rig, studioStage, cues, timeline.snapshot());
      downloadStageFile(rig.name, 'patch-sheet.csv', new Blob([patchSheetCsv(pw)], { type: 'text/csv;charset=utf-8' }));
    } else if (action === 'instrumentScheduleCsv') {
      const [{ buildShowPaperwork, instrumentScheduleCsv }, { loadFixtureLabelToken }] = await Promise.all([
        loadShowPaperwork(), import('./data/fixtureLabel'),
      ]);
      const pw = buildShowPaperwork(rig, studioStage, cues, timeline.snapshot());
      const csv = instrumentScheduleCsv(pw, loadFixtureLabelToken(), studioStage);
      downloadStageFile(rig.name, 'instrument-schedule.csv', new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    } else if (action === 'channelHookupCsv') {
      const { buildShowPaperwork, channelHookupCsv } = await loadShowPaperwork();
      const pw = buildShowPaperwork(rig, studioStage, cues, timeline.snapshot());
      downloadStageFile(rig.name, 'channel-hookup.csv', new Blob([channelHookupCsv(pw)], { type: 'text/csv;charset=utf-8' }));
    } else if (action === 'cueSheetCsv') {
      const { buildShowPaperwork, cueSheetCsv } = await loadShowPaperwork();
      const pw = buildShowPaperwork(rig, studioStage, cues, timeline.snapshot());
      downloadStageFile(rig.name, 'cue-sheet.csv', new Blob([cueSheetCsv(pw)], { type: 'text/csv;charset=utf-8' }));
    } else if (action === 'cableScheduleCsv' || action === 'cableDiagramsSvg') {
      const currentCableBook = cableBookRef.current;
      const { buildCableSchedule, cableScheduleCsv, exportCableDiagramsSvg } = await import('./data/cableDiagrams');
      if (rigRef.current !== rig || cableBookRef.current !== currentCableBook || !capabilitiesRef.current.save) return;
      if (action === 'cableScheduleCsv') {
        const schedule = buildCableSchedule(rig, studioStage, currentCableBook);
        downloadStageFile(rig.name, 'cable-schedule.csv', new Blob([cableScheduleCsv(schedule)], { type: 'text/csv;charset=utf-8' }));
      } else {
        const svg = exportCableDiagramsSvg(rig, studioStage, currentCableBook, {
          hasCommissioning: Boolean(readPreflightReport()),
        });
        downloadStageFile(rig.name, 'cable-diagrams.svg', new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
      }
    } else {
      const { patchCsv } = await import('./data/patchCsv');
      downloadStageFile(rig.name, 'patch.csv', new Blob([patchCsv(rig)], { type: 'text/csv;charset=utf-8' }));
    }
  };
  const openExample = async (name: ShowExample): Promise<boolean> => {
    const exampleLabels: Record<ShowExample, string> = {
      'amber-walk-on': 'Amber Walk-on',
      'split-rig': 'Split Rig rehearsal',
      'steamboat-willie': 'Steamboat Willie',
      'deep-house': 'Deep House rehearsal',
    };
    const consent = startReplacement('open-example', { label: exampleLabels[name] });
    if (!consent) return false;
    setPendingMvr(null);
    const { fetchShowExample } = await loadShowBundle();
    const { document, media } = await fetchShowExample(name);
    if (replacementCancelled(consent)) return false;
    const opened = openDocument(document, media);
    if (!opened) return false;
    if (name === 'deep-house') { apcOpenRef.current = true; setApcOpen(true); setApcPanel(true); }
    return true;
  };
  const media = { music: readMusic(), screen: readScreen() };
  const referencedMedia = useMemo(() => referencedFiles(media, cues, timeline.timeline, studioStage, key => assets.current.has(key)),
    // `linkedVersion` changes whenever a file is linked or unlinked, which can change which mapping clip resolves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [studioStage, cues, timeline.timeline, media.music.name, media.music.kind, media.screen.name, media.screen.kind, linkedVersion]);
  const missing = useMemo(() => [...referencedMedia].filter(k => !assets.current.has(k)).map(k => k.slice(k.indexOf(':') + 1)), [referencedMedia, linkedVersion]);
  const onRelink = (files: File[]) => {
    let count = 0;
    for (const f of files) {
      for (const kind of ['file','video','image'] as const) {
        const key = kind + ':' + f.name;
        // A mapping-only clip is registered under exactly one kind, chosen from the picked file's MIME type.
        const mappingClip = kind === (f.type.startsWith('video/') ? 'video' : 'image') && avMappingMediaNames(studioStage).has(f.name);
        if ((!referencedMedia.has(key) && !mappingClip) || assets.current.has(key)) continue;
        const asset = registerAsset(kind, f);
        if (replaying.current && replayMusicClock.current > 0 && kind === 'file' && expectedMusic.current.kind === 'file' && expectedMusic.current.name === f.name) {
          restoreReplayMusic(expectedMusic.current, performance.now() - replayMusicClock.current);
        } else if (replaying.current && kind === replayScreen.current.kind && replayScreen.current.name === f.name) {
          stopLiveWallRef.current();
          const ref = replayScreen.current;
          const look = wallLook(replayLook.current, ref);
          replayLook.current = look;
          setShowState(look);
          engineRef.current?.setShowState(look);
          engineRef.current?.restoreScreenTransport(ref.playing, replayScreenOffset());
        } else if (!replaying.current && kind !== 'file' && kind === screen.kind && screen.name === f.name) {
          stopLiveWallRef.current();
          const next = { ...showState, led: { ...showState.led, customMediaType: kind, customMediaUrl: asset.url! } };
          setShowState(next);
          engineRef.current?.setShowState(next);
          if (kind === 'video') engineRef.current?.restoreScreenTransport(screen.playing, screen.offsetSeconds);
        }
        count++;
      }
    }
    if (count) {
      wallClock.refresh();
      markSessionDirtyRef.current();
    }
    return count ? `Relinked ${count} media reference${count === 1 ? '' : 's'}.` : 'Choose media with the filenames listed in this show.';
  };
  const replaceAttachedAsset = async (entry: BundleAssetManifestEntry, file: File, relink: boolean) => {
    if (!capabilitiesRef.current.edit) return;
    if (entry.role === 'venue-prop-glb' && !relink) throw new Error('Import a new model in Stage Designer to change a GLB.');
    const current = activeBundleAssets.current;
    const matches = (asset: BundleAssetManifestEntry) => asset.role === entry.role && asset.id === entry.id;
    const trajectory = entry.role === 'drone-trajectory';
    if (trajectory) {
      const sameContent = (asset: { sha256: string; bytes: number }) => asset.sha256 === entry.sha256 && asset.bytes === entry.bytes;
      const declared = fxRef.current.spectacle?.assets?.find(asset => asset.id === entry.id);
      if (declared ? !sameContent(declared) : !current?.entries.some(asset => matches(asset) && sameContent(asset))) return;
      relink = true;
    } else if (!current?.entries.some(matches)) return;
    const epoch = sessionEpochRef.current;
    let replacement: BundleAssetInput;
    let gdtf: GdtfAttachment['summary'] | undefined;
    let cacheOpenedVenueProps: Awaited<ReturnType<typeof loadShowBundle>>['cacheOpenedVenueProps'] | undefined;
    if (relink) {
      const bundleTools = await loadShowBundle();
      const { relinkBundleAssets } = bundleTools;
      if (entry.role === 'venue-prop-glb') cacheOpenedVenueProps = bundleTools.cacheOpenedVenueProps;
      const linked = await relinkBundleAssets([entry], [new File([file], entry.name, { type: file.type })], {
        checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries),
      });
      replacement = linked.assets[0];
      if (!hasBundleAssetData(replacement)) throw new Error(`Could not relink ${entry.name}. Choose the original file.`);
    } else {
      bundleAssetStore.checkPotentialCapacity(file.size);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (isGdtfBundleAsset(entry)) gdtf = gdtfPlayback.readAttachment(bytes);
      replacement = await createBundleAsset({
        id: entry.id, role: entry.role, name: entry.name, mime: file.type || entry.mime, required: entry.required,
        provenance: { source: 'replaced', importedAt: new Date().toISOString(), originalName: file.name },
      }, bytes, { checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries) });
    }
    if (epoch !== sessionEpochRef.current || !capabilitiesRef.current.edit || activeBundleAssets.current !== current) return;
    const inputs = (current?.readAll() ?? []).map(asset => matches(asset.entry) ? replacement : asset);
    if (!current?.entries.some(matches)) inputs.push(replacement);
    const reference = bundleAssetStore.retain(inputs);
    try {
      applyDocumentEdit(relink ? 'Relinked an attached asset' : 'Replaced an attached asset', () => {
        installBundleAssets(reference);
        if (gdtf) gdtfPlayback.rememberAttachment(activeBundleAssets.current, replacement.entry.sha256, gdtf);
      });
      void cacheOpenedVenueProps?.([replacement]);
    }
    finally { reference.release(); }
  };
  const prepareGdtfAttachment = async (file: File): Promise<GdtfAttachment> => {
    const bundle = activeBundleAssets.current;
    const epoch = sessionEpochRef.current;
    if (!portableBundleName(file.name) || !/\.gdtf$/iu.test(file.name) || file.name.length > 255) {
      throw new Error('Choose a .gdtf file with a portable filename.');
    }
    const occupied = new Set(bundle?.entries.filter(isGdtfBundleAsset).map(entry => gdtfSpecKey(entry.name)));
    for (const profile of BUNDLED_GDTF_PROFILES) occupied.add(gdtfSpecKey(profile.spec));
    let name = file.name;
    const stem = name.slice(0, -5);
    for (let index = 2; occupied.has(gdtfSpecKey(name)); index++) name = `${stem.slice(0, 244)}-${index}.gdtf`;
    bundleAssetStore.checkPotentialCapacity(file.size);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const summary = gdtfPlayback.readAttachment(bytes);
    if (!summary.modes.some(mode => mode.name && mode.name.length <= 512)) throw new Error('This GDTF profile has no selectable DMX modes.');
    const asset = await createBundleAsset({
      id: name, role: 'gdtf-profile', name, mime: 'application/zip', required: false,
      provenance: { source: 'attached', importedAt: new Date().toISOString(), originalName: file.name },
    }, bytes, { checkAssetBudget: entries => bundleAssetStore.checkCapacity(entries) });
    if (epoch !== sessionEpochRef.current || bundle !== activeBundleAssets.current || !capabilitiesRef.current.edit) {
      throw new Error('The show changed while reading the GDTF profile. Choose the file again.');
    }
    return { asset, summary, bundle, epoch };
  };
  const gdtfModes = (spec: string) => gdtfPlayback.modes(activeBundleAssets.current, spec);
  const applyGdtfPersonality = (key: string, spec: string, mode: string, attachment?: GdtfAttachment) => {
    if (!capabilitiesRef.current.edit) return;
    const current = activeBundleAssets.current;
    if (!buildDmxPatch(rigRef.current).units.some(unit => fixtureInterchangeKey(unit.scope, unit.groupId, unit.ordinal) === key)) {
      throw new Error('The selected fixture is no longer in the patch.');
    }
    if (attachment && (attachment.bundle !== current || attachment.epoch !== sessionEpochRef.current)) {
      throw new Error('The show changed while selecting the GDTF profile. Choose the file again.');
    }
    const modes = attachment ? attachment.summary.modes.map(candidate => candidate.name) : gdtfModes(spec);
    if (!mode || mode.length > 512 || !modes.includes(mode)) throw new Error('Select a DMX mode defined in the GDTF profile.');
    if (attachment) spec = attachment.asset.entry.name;
    const existing = interchangeRef.current;
    const priorSpecs = existing?.mvr?.fixtureSpecs ?? {};
    if (!Object.hasOwn(priorSpecs, key) && Object.keys(priorSpecs).length >= 4096) throw new Error('This show has reached its GDTF fixture binding limit.');
    const next = normalizeInterchange({ ...existing, mvr: { ...existing?.mvr, fixtureSpecs: { ...priorSpecs, [key]: { spec, mode } } } });
    const reference = attachment && bundleAssetStore.retain([...(current?.readAll() ?? []), attachment.asset]);
    try {
      applyDocumentEdit('GDTF personality changed', () => {
        interchangeRef.current = next;
        if (attachment && reference) {
          installBundleAssets(reference);
          gdtfPlayback.rememberAttachment(activeBundleAssets.current, attachment.asset.entry.sha256, attachment.summary);
        }
      });
    } finally { reference?.release(); }
  };
  const fileCommand = React.useEffectEvent(async (
    command: 'open' | 'openBundle' | 'openMvr' | 'openViewer' | 'newShow' | 'save' | 'export' | FileAction,
    source?: string | Uint8Array,
    meta?: DesktopOpenMetaBridge,
  ) => {
    if (command === 'openViewer') {
      if (source === undefined) return;
      setStartPanelOpen(false);
      if (designerOpenRef.current) {
        window.alert('Apply or cancel the open stage plan before opening a show in the viewer.');
        return;
      }
      try {
        await openViewerPayload(source);
      } catch (error) {
        window.alert(error instanceof Error ? error.message : 'Could not open this show in the pitch viewer.');
      }
      return;
    }
    // Ignore all mutating/saving/exporting desktop menu commands while in pitch viewer mode.
    if (viewerModeRef.current || pendingViewerEntriesRef.current > 0 || !capabilitiesRef.current.edit) {
      ackDesktopOpen(meta?.openToken, false);
      return;
    }
    if (designerOpenRef.current) {
      ackDesktopOpen(meta?.openToken, false);
      window.alert('Apply or cancel the open stage plan before opening or exporting a rig.');
      return;
    }
    if (command === 'newShow') {
      if (handleNewShow()) setStartPanelOpen(false);
      return;
    }
    if (command === 'save') {
      void handleDesktopSave().catch(e => window.alert(e instanceof Error ? e.message : 'Could not save this show.'));
      return;
    }
    if (command !== 'open' && command !== 'openBundle' && command !== 'openMvr') {
      void saveDocument(command === 'export' ? 'rig' : command).catch(e => window.alert(e.message));
      return;
    }
    if (source === undefined) {
      ackDesktopOpen(meta?.openToken, false);
      return;
    }
    if (captureRecordingActiveRef.current || timelineRef.current.isRecording()) {
      ackDesktopOpen(meta?.openToken, false);
      window.alert('Stop recording before opening a file.');
      return;
    }
    // Recheck after IPC delivery, before taking discard consent for this exact desk revision.
    if (meta && meta.documentRevision !== desktopDocumentRevisionRef.current) {
      ackDesktopOpen(meta.openToken, false);
      showToast('File open cancelled because the current show changed while opening.');
      return;
    }
    const consent = startReplacement('desktop-open', {
      label: meta?.displayName,
      preconfirmed: meta?.discardConfirmed,
    });
    if (!consent) {
      ackDesktopOpen(meta?.openToken, false);
      return;
    }
    setStartPanelOpen(false);
    const request = consent.request;
    beginApcDocumentRequest(request);
    setPendingMvr(null);
    setPendingLooseShow(null);
    try {
      if (command === 'openMvr' && typeof source !== 'string') {
        setFilesOpen(false);
        const outcome = await openMvrBytes(source, consent, meta?.displayName || 'MVR scene', meta?.openToken);
        if (outcome === 'cancelled') ackDesktopOpen(meta?.openToken, false);
      } else if (command === 'openBundle' && typeof source !== 'string') {
        const bundleOutcome = await openBundleBytes(source, consent, Boolean(meta?.openToken));
        ackDesktopOpen(
          meta?.openToken,
          Boolean(bundleOutcome),
          bundleOutcome ? rigRef.current.name : undefined,
          bundleOutcome === 'template',
        );
      } else if (typeof source === 'string') {
        const outcome = await openLooseOrDocument(source, consent, meta?.openToken);
        if (outcome === 'show') ackDesktopOpen(meta?.openToken, true, rigRef.current.name);
        else if (outcome === 'loose') ackDesktopOpen(meta?.openToken, true, rigRef.current.name, false, 'loose-show');
        else if (outcome === 'rig') ackDesktopOpen(meta?.openToken, true, rigRef.current.name, true);
        else if (outcome === 'cancelled') ackDesktopOpen(meta?.openToken, false);
      } else {
        ackDesktopOpen(meta?.openToken, false);
      }
    } catch (error) {
      ackDesktopOpen(meta?.openToken, false);
      if (request === openRequestRef.current) {
        window.alert(error instanceof Error ? error.message : 'Could not open this StageForge rig.');
      }
    } finally {
      finishApcDocumentRequest(request);
    }
  });
  useEffect(() => window.stageforgeDesktop?.onRigCommand(fileCommand), []);

  // DL15: Subscribe to desktop Recent Files (opaque IDs only) and auto-close StartPanel when an OS file open is queued.
  useEffect(() => {
    const bridge = window.stageforgeDesktop;
    if (!bridge || viewerMode) return;
    let active = true;
    const unsub = bridge.onRecentFiles?.((list) => {
      if (active) setDesktopRecentFiles(list);
    });
    void bridge.documentAction?.({ type: 'getState' })?.then((state) => {
      if (!active) return;
      if (Array.isArray(state.recent)) setDesktopRecentFiles(state.recent);
      if (state.hasPendingOpen || state.hasFile) setStartPanelOpen(false);
    })?.catch(() => {});
    return () => {
      active = false;
      unsub?.();
    };
  }, [viewerMode]);

  // DL17 / EL13: Push sanitized renderer graphics/timer/Cinematic diagnostics to desktop main process for Help -> Copy Diagnostics Report.
  const flushDesktopDiagnosticsSnapshot = useCallback(async () => {
    const bridge = window.stageforgeDesktop;
    if (!bridge?.desktopDiagnostics) return;
    const diag = getDisplayDiagnostics();
    const cin = diag?.cinematic ?? null;
    await bridge.desktopDiagnostics({
      type: 'updateRendererSnapshot',
      snapshot: {
        qualityPreset: qualityStateRef.current.preset,
        effectiveQualityPreset: resolvedQualityRef.current.effectivePreset,
        renderTier,
        gpuTimerStatus: diag?.gpuTimerStatus ?? 'unavailable',
        gpuMs: typeof diag?.lastGpuMs === 'number' && Number.isFinite(diag.lastGpuMs) ? diag.lastGpuMs : null,
        cinematic: cin ? {
          active: cin.active,
          depthFxActive: cin.depthFxActive,
          contactAoActive: cin.contactAoActive,
          heroShadowsActive: cin.heroShadowsActive,
          fxObjectCount: cin.fxObjectCount,
          estimatedRtBytes: cin.estimatedRtBytes,
          passTimingsMs: cin.passTimingsMs,
        } : null,
      },
    }).catch(() => {});
  }, [getDisplayDiagnostics, renderTier]);

  useEffect(() => {
    if (!window.stageforgeDesktop?.desktopDiagnostics) return;
    void flushDesktopDiagnosticsSnapshot();
    const timer = window.setInterval(() => {
      if (!document.hidden) void flushDesktopDiagnosticsSnapshot();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [flushDesktopDiagnosticsSnapshot, qualityState.preset, resolvedQuality.effectivePreset, resolvedQuality.cinematic]);

  // DL14: Safe Editor window drag-and-drop for `.sfshow`, `.stageforge.zip`, `.stageforge.*json`, and `.mvr`.
  const openDroppedFile = React.useEffectEvent(async (file: File) => {
    if (viewerModeRef.current || !capabilitiesRef.current.edit) return;
    if (designerOpenRef.current || captureRecordingActiveRef.current || timelineRef.current.isRecording()) return;
    if (filesOpen || captureOpen || pendingMvrRef.current || pendingLooseShowRef.current) return;
    const lower = file.name.toLowerCase();
    const isStageForgeDrop =
      lower.endsWith('.sfshow')
      || lower.endsWith('.stageforge.template.zip')
      || lower.endsWith('.stageforge.zip')
      || lower.endsWith('.stageforge.show.json')
      || lower.endsWith('.stageforge.loose.json')
      || lower.endsWith('.stageforge.json')
      || lower.endsWith('.mvr');
    if (!isStageForgeDrop) return;
    const consent = startReplacement('drop-file', { label: file.name });
    if (!consent) return;
    setStartPanelOpen(false);
    try {
      await openFile(file, file.name, consent);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not open the dropped file.');
    }
  });
  const dropAudioFile = React.useEffectEvent((file: File) => {
    if (viewerModeRef.current || !capabilitiesRef.current.edit) return;
    if (designerOpenRef.current || captureRecordingActiveRef.current || timelineRef.current.isRecording()) return;
    if (filesOpen || captureOpen || pendingMvrRef.current || pendingLooseShowRef.current) return;
    setStartPanelOpen(false);
    void handleUploadAudio(file);
  });
  useEffect(() => {
    if (viewerMode) return;
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      if (designerOpenRef.current || captureRecordingActiveRef.current) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (e: DragEvent) => {
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const lower = file.name.toLowerCase();
      if (/\.(mp3|m4a|ogg|wav|aac|flac)$/.test(lower)) {
        e.preventDefault();
        dropAudioFile(file);
        return;
      }
      if (
        lower.endsWith('.sfshow')
        || lower.endsWith('.stageforge.template.zip')
        || lower.endsWith('.stageforge.zip')
        || lower.endsWith('.stageforge.show.json')
        || lower.endsWith('.stageforge.loose.json')
        || lower.endsWith('.stageforge.json')
        || lower.endsWith('.mvr')
      ) {
        e.preventDefault();
        void openDroppedFile(file);
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [viewerMode]);

  const apcRig = useMemo(() => resolveApcRig(resolveStudioGeometry(rig, studioStage?.layout).rig), [rig, studioStage?.layout]);
  const apcSessionEpoch = sessionEpochRef.current;
  const apcLookEpoch = apcDocumentEpoch.current;
  // Dialogs that can change the show pause the desk. Read-only Help and Cinema mode keep kill authority live.
  apcModalRef.current = !!designerRig || filesOpen || !!pendingMvr || !!pendingLooseShow || viewingMvrReport || cueEditor || costModalOpen || patchEditorOpen;
  const apcScope = (epoch: number) => epoch === apcEpoch.current && apcLookEpoch === apcDocumentEpoch.current &&
    apcSessionEpoch === sessionEpochRef.current &&
    apcOpenRef.current && capabilitiesRef.current.edit && capabilitiesRef.current.controllers && !viewerModeRef.current &&
    window.top === window.self && !pendingViewerEntriesRef.current && apcDocumentRequest.current === null && !apcModalRef.current &&
    !designerOpenRef.current && rigRef.current === rig && apcRig.eligible &&
    !isWebXrPageInterlocked() && webXrPhaseRef.current !== 'warning' && !webXrBlocksPhysicalOutput(webXrPhaseRef.current) &&
    !engineRef.current?.isWebXrPhysicalOutputInterlocked() && !liveDmxRef.current.hasOutputActivity();
  const apcReason = (action: ApcAction, state = showStateRef.current) => {
    const suspensionReason = clockModeRef.current === 'chase' ? 'The desk is chasing an external clock'
      : replaying.current ? 'A recorded take is playing'
      : timeline.isPlaying() ? 'The show timeline is playing' : undefined;
    return apcRefusalReason(action, apcRig, state, cuesRef.current, {
      suspended: suspensionReason !== undefined, suspensionReason,
      motorDrop: liveBumpRef.current.motorDrop, laserClip: !!ildaClip,
      demoTrackActive: audioEngineRef.current?.isDemoTrackActive(),
    });
  };
  const apcAvailable = (action: ApcAction, state = showStateRef.current) => apcReason(action, state) === null;
  const lastApcRefusal = useRef(-Infinity);
  const showApcRefusal = (reason: string) => {
    const now = performance.now();
    if (now - lastApcRefusal.current < 1000) return;
    lastApcRefusal.current = now;
    showToast(reason);
  };
  const [apcTakeoverRevision, setApcTakeoverRevision] = useState(0);
  useLayoutEffect(() => {
    const pending = pendingApcTakeover.current;
    pendingApcTakeover.current = [];
    const accepted = pending.filter(write => write.current());
    if (!accepted.length) return;
    if (accepted.some(write => write.manual)) cancelDemoTrackLoad();
    previewRig();
    if (accepted.some(write => write.persistDirty)) {
      setCueModified(true);
      markSessionDirtyRef.current();
    }
    if (accepted.some(write => write.release)) {
      engineRef.current?.releaseDirector(true);
      showToast('Desk took over from Auto-LD');
    }
    cancelCuePreviewRef.current(true);
  }, [apcTakeoverRevision, cancelDemoTrackLoad, previewRig, showToast]);

  // MIDI can deliver several messages before React renders the first change.
  const apcWriteLook = (
    next: ShowState,
    update: (state: ShowState) => ShowState,
    epoch?: number,
    manual = true,
    persistDirty?: boolean,
  ) => {
    if (epoch === undefined) {
      if (showStateRef.current === next) return;
      showStateRef.current = next;
      setShowState(update);
      return;
    }
    const current = () => apcScope(epoch);
    const opening = live.audio.get().demo;
    const release = manual && showStateRef.current.autoDirector;
    const changed = persistDirty ?? (release || JSON.stringify(showStateRef.current) !== JSON.stringify(next));
    pendingApcTakeover.current.push({ current, manual, release, persistDirty: changed });
    // Schedule a commit even if the look is unchanged. The scope check runs during rendering.
    setApcTakeoverRevision(revision => revision + 1);
    showStateRef.current = next;
    setShowStateRaw(state => current() ? update(manual ? manualDirectorLook(state, opening) : state) : state);
  };
  // Replay only the held controls against React's latest look. Release yields
  // to a queued edit when its value differs from the one applied by the hold.
  const apcLevelUpdate = (before: ShowState, after: ShowState, releasing: boolean) => {
    const changes = APC_FADERS.flatMap(([fader]) => {
      const previous = apcFaderValue(before, fader, apcRig);
      const value = apcFaderValue(after, fader, apcRig);
      return previous === value ? [] : [{ fader, previous, value }];
    });
    return (state: ShowState) => changes.reduce((look, { fader, previous, value }) =>
      releasing && apcFaderValue(look, fader, apcRig) !== previous
        ? look : applyApcLook(look, { kind: 'fader', fader, value }, { rig: apcRig }), state);
  };
  const apcSyncHeld = () => setApcHeld(new Set(apcHoldsRef.current.keys()));
  // A hold ends when the last thing holding it lets go: the controller button, the on-screen button, or both.
  const apcHoldUp = (id: ApcHoldId, source: 'midi' | 'screen') => {
    const held = apcHoldsRef.current.get(id);
    if (!held || !held.sources.delete(source) || held.sources.size) return;
    apcHoldsRef.current.delete(id);
    if (id.startsWith('bump:')) setSourceBump('apc', 'local', id.slice(5) as keyof BumpState, false);
    else if (apcSessionEpoch === sessionEpochRef.current && rigRef.current === rig) {
      const state = showStateRef.current;
      const next = held.undo ? held.undo(state) : apcLevelHolds.current.end(id, state, apcRig);
      const update = held.undo ?? apcLevelUpdate(state, next, true);
      apcWriteLook(next, current =>
        apcSessionEpoch === sessionEpochRef.current && apcLookEpoch === apcDocumentEpoch.current
          ? update(current) : current);
      if (fileDirtyRef.current) {
        scheduleSessionCheckpoint();
      }
    }
    apcSyncHeld();
  };
  const apcHoldDown = (id: ApcHoldId, source: 'midi' | 'screen', epoch: number) => {
    const held = apcHoldsRef.current.get(id);
    if (held) { held.sources.add(source); return; }
    if (id.startsWith('bump:')) {
      apcHoldsRef.current.set(id, { sources: new Set([source]) });
      setSourceBump('apc', 'local', id.slice(5) as keyof BumpState, true);
    } else {
      const wasAutoDirector = showStateRef.current.autoDirector;
      const state = manualDirectorLook(showStateRef.current, live.audio.get().demo);
      const levels = apcLevelHolds.current.start(id, state, apcRig, fader => apcAvailable({ kind: 'fader', fader, value: 0 }, state));
      const effect = levels ? null : apcHoldEffect(id, state);
      const next = levels ?? effect?.apply(state);
      if (!next) return;
      apcHoldsRef.current.set(id, { sources: new Set([source]), undo: effect?.undo });
      const update = effect?.apply ?? apcLevelUpdate(state, next, false);
      // Momentary holds restore their pre-hold levels on release; only mark dirty if releasing Auto-LD (Sonnet QA M1).
      apcWriteLook(next, update, epoch, true, wasAutoDirector);
    }
    apcSyncHeld();
  };
  const apcDropHolds = (source: 'midi' | 'screen') => {
    for (const id of [...apcHoldsRef.current.keys()]) apcHoldUp(id, source);
  };
  const showcaseOpeningBlack = () => {
    const demo = live.audio.get().demo;
    return autoDirRef.current && isSignalTower(rigRef.current) && isDemoOpeningBlack(demo);
  };

  apcResetRig.current = (resetDesk, replaceLook) => {
    if (replaceLook) {
      apcDocumentEpoch.current++;
      apcHoldsRef.current.clear();
      clearSourceBumps('apc');
      apcSyncHeld();
    } else {
      apcDropHolds('midi');
      apcDropHolds('screen');
    }
    apcLevelHolds.current.clear();
    if (resetDesk) {
      apcHeadsRef.current = 'all';
      setApcHeads('all');
      apcStopsRef.current = {};
      setApcStops({});
      setApcCleared(null);
    }
  };
  const dispatchApc = (action: ApcAction, epoch: number, source: 'midi' | 'screen' = 'midi') => {
    // Letting go is never refused: whatever a button was holding is always put back.
    if (action.kind === 'hold' && !action.down) { apcHoldUp(action.id, source); return true; }
    if (!apcScope(epoch)) return false;
    const reason = apcReason(action);
    if (reason) {
      showApcRefusal(reason);
      return false;
    }
    if (action.kind === 'wall') stopLiveWallRef.current();
    if (action.kind === 'blackout') {
      // One button, on and off: the blackout is ended from where it was started.
      applyOperatorBlackout();
    } else if (action.kind === 'hold') {
      apcHoldDown(action.id, source, epoch);
    } else if (action.kind === 'heads') {
      apcHeadsRef.current = action.heads;
      setApcHeads(action.heads);
    } else if (action.kind === 'command') {
      switch (action.command) {
        case 'play':
          if (!live.audio.get().playing && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
            showToast('Click Play once to enable browser audio.');
          } else handleTogglePlay();
          break;
        case 'prevCue': case 'nextCue': case 'firstCue': {
          // Worked out from the live cue list when the button is pressed, so two quick presses step twice.
          const list = cuesRef.current;
          const index = list.findIndex(cue => cue.id === activeCueIdRef.current);
          const cue = action.command === 'firstCue' ? list[0]
            : action.command === 'nextCue' ? list[index >= 0 && index + 1 < list.length ? index + 1 : 0]
            : list[index > 0 ? index - 1 : list.length - 1];
          if (!cue) return false;
          triggerCue(cue);
          break;
        }
        case 'prevCamera': case 'nextCamera': {
          const index = CAMERAS.findIndex(camera => camera.id === activeCamera);
          handleCamera(CAMERAS[(index + (action.command === 'nextCamera' ? 1 : -1) + CAMERAS.length) % CAMERAS.length].id);
          break;
        }
        case 'tapTempo': handleTapTempo(() => apcScope(epoch)); break;
        case 'nudgeEarlier': case 'nudgeLater': {
          const earlier = action.command === 'nudgeEarlier';
          const deltaMs = earlier ? -10 : 10;
          const audio = audioEngineRef.current;
          if (audio?.getBeatGrid() && (showStateRef.current.audioReactive || !audio.getStatus().playing)) {
            handleNudgeGrid(deltaMs);
          } else {
            engineRef.current?.nudgeLightClock(deltaMs);
          }
          showToast(earlier ? 'Beat 10 ms earlier' : 'Beat 10 ms later');
          break;
        }
        case 'autoLd': toggleDirector(); break;
        case 'clear': {
          // Commit the zero levels and blackout ownership together before another MIDI message can edit the look.
          flushSync(() => {
            apcDropHolds('midi');
            apcDropHolds('screen');
            apcStopsRef.current = {};
            setApcStops({});
            const usable = (fader: ApcFader, state = showStateRef.current) =>
              apcAvailable({ kind: 'fader', fader, value: 0 }, state);
            apcWriteLook(apcClearLook(manualDirectorLook(showStateRef.current, live.audio.get().demo), usable),
              state => apcClearLook(state, fader => usable(fader, state)), epoch);
            // Blackout covers set dressing too. A pre-existing operator blackout retains its ownership.
            const wasBlackout = operatorBlackoutRef.current;
            const cleared = apcClearDials(usable);
            setApcCleared(previous => wasBlackout && previous === null ? null : cleared);
            applyOperatorBlackout(true);
          });
          break;
        }
      }
    } else if (action.kind === 'stop') {
      const level = apcFaderValue(showStateRef.current, action.fader, apcRig);
      const held = apcStopsRef.current[action.fader];
      const resume = held !== undefined && level === 0;
      // A channel that is already out, and was not stopped from here, has nothing to stop.
      if (!resume && level === 0) return true;
      const move = { kind: 'fader', fader: action.fader, value: resume ? held : 0 } as const;
      const next = { ...apcStopsRef.current };
      if (resume) delete next[action.fader];
      else next[action.fader] = level;
      apcStopsRef.current = next;
      setApcStops(next);
      apcLevelHolds.current.commit(action.fader);
      apcWriteLook(applyApcLook(manualDirectorLook(showStateRef.current, live.audio.get().demo), move, { rig: apcRig, wake: resume }),
        state => apcAvailable(move, state) ? applyApcLook(state, move, { rig: apcRig, wake: resume }) : state, epoch);
    } else if (action.kind === 'cue') {
      const cue = apcCue(action.id, apcRig, cuesRef.current);
      if (!cue) return false;
      triggerCue(cue);
    } else if (action.kind === 'fader' && action.fader === 'tempo') {
      // Tempo also retimes the audio engine and the beat grid, so it goes through the desk's own tempo control.
      applyDeskBpm(apcTempoBpm(action.value), () => apcScope(epoch));
    } else {
      const keepDirector = action.kind === 'fader' && action.fader === 'masterDimmer' && !showcaseOpeningBlack();
      if (action.kind === 'fader') {
        const level = APC_FADERS.find(([fader]) => fader === action.fader);
        if (level) apcLevelHolds.current.commit(level[0]);
      }
      const heads = apcHeadsRef.current;
      const podTargets = action.kind === 'truss' ? captureManualTrims(action.mode) : undefined;
      const update = (state: ShowState) => applyApcLook(state, action, { heads, rig: apcRig, wake: true, podTargets });
      apcWriteLook(update(keepDirector ? showStateRef.current : manualDirectorLook(showStateRef.current, live.audio.get().demo)),
        state => apcAvailable(action, state) ? update(state) : state, epoch, !keepDirector);
    }
    return true;
  };
  const captureManualTrims = (mode: ShowState['motors']['mode'] | undefined) => {
    if (mode !== 'manual' || showStateRef.current.motors.mode === 'manual') return undefined;
    const trims = engineRef.current?.trussPositions();
    return trims && Object.fromEntries(trims.filter(trim => trim.range > 0).map(trim => [
      trim.id, { height: Math.max(0, Math.min(1, (trim.y - trim.minY) / trim.range)), tilt: trim.roll / 0.28 },
    ]));
  };
  const apcRenderEpoch = apcEpoch.current;
  const apcEligible = apcScope(apcRenderEpoch);
  const apcStopped = (fader: ApcFader) => apcStops[fader] !== undefined && apcFaderValue(showState, fader, apcRig) === 0;
  // A stop ends when its channel comes back by any other route: a cue, a fader, the on-screen slider.
  useEffect(() => {
    const ended = (Object.keys(apcStops) as ApcFader[]).filter(fader => apcFaderValue(showState, fader, apcRig) !== 0);
    if (!ended.length) return;
    const next = { ...apcStops };
    for (const fader of ended) delete next[fader];
    apcStopsRef.current = next;
    setApcStops(next);
  }, [apcStops, showState, apcRig]);
  // A viewer session change resets the desk. Rig replacements reset it in applyRig.
  useEffect(() => {
    if (apcHoldsRef.current.size) {
      apcHoldsRef.current.clear();
      setApcHeld(new Set());
      clearSourceBumps('apc');
    }
    apcHeadsRef.current = 'all';
    setApcHeads('all');
    setApcCleared(null);
    apcLevelHolds.current.clear();
    if (!Object.keys(apcStopsRef.current).length) return;
    apcStopsRef.current = {};
    setApcStops({});
  }, [apcSessionEpoch, clearSourceBumps]);
  useEffect(() => {
    // A release can update the hold ledger from a child layout effect before its look commits.
    if (apcLookEpoch === apcDocumentEpoch.current && operatorBlackout && operatorBlackoutRef.current && apcCleared?.some(fader =>
      apcLevelHolds.current.lastingValue(showStateRef.current, fader, apcRig) > 0)) {
      applyOperatorBlackout(false);
    }
  }, [apcLookEpoch, operatorBlackout, apcCleared, showState, apcRig, applyOperatorBlackout]);
  const apcIsDark = apcDark(showState, apcRig, fader => apcActionAvailable(
    { kind: 'fader', fader, value: 0 }, apcRig, showState, cues, { suspended: false, motorDrop: false, laserClip: !!ildaClip },
  ));
  const apcCueId = apcRig.showcase ? APC_CUE_IDS[cues.findIndex(cue => cue.id === activeCueId)] ?? null : activeCueId;
  const apcDesk = useMemo<ApcDeskState>(() => ({ cueId: apcCueId, heads: apcHeads, held: apcHeld,
    playing: audioDiscrete.playing, hasMotorizedPods: apcRig.hasMotorizedPods, dark: apcIsDark }),
    [apcCueId, apcHeads, apcHeld, audioDiscrete.playing, apcRig.hasMotorizedPods, apcIsDark]);
  const apcFeedback = useMemo(() => apcRig.recognized ? [
    ...APC_PADS.map(pad => apcPadSelected(pad.action, showState, apcCueId, apcHeads) ? pad.selectedLed : pad.led),
    // The five scene buttons stay red for as long as the blackout is on: Stop All Clips beside them has no light to show it.
    ...APC_SCENES.map(pad => operatorBlackout ? 5 : apcPadSelected(pad.action, showState, apcCueId) ? pad.selectedLed : pad.led),
    // The eight Clip Stop lights: lit while that column's fader is held at zero by its button.
    ...APC_FADERS.slice(0, 8).map(([fader]) => apcStops[fader] !== undefined && apcFaderValue(showState, fader, apcRig) === 0 ? 1 : 0),
    // Every other button, in desk order.
    ...APC_BUTTONS.map(button => apcLampValue(button, apcButtonLit(button.action, showState, apcDesk))),
  ] : [], [apcRig, showState, apcCueId, apcStops, apcHeads, apcDesk, operatorBlackout]);
  // The sixteen knobs with a light ring on the controller: the row above the faders, then the eight on the right.
  const apcRings = useMemo(() => apcRig.recognized
    ? APC_KNOBS.slice(0, 16).map(([knob]) => Math.round(apcFaderValue(showState, knob, apcRig) * 127)) : [],
  [apcRig, showState]);
  const apcMidi = useApc40({
    open: apcOpen, eligible: apcEligible, epoch: apcRenderEpoch, feedback: apcFeedback, rings: apcRings, current: apcScope,
    read: fader => apcScope(apcEpoch.current) && apcAvailable({ kind: 'fader', fader, value: 0 })
      ? apcFaderValue(showStateRef.current, fader, apcRig) : null,
    unavailable: (fader, epoch) => {
      if (!apcScope(epoch)) return;
      const reason = apcReason({ kind: 'fader', fader, value: 0 });
      if (reason) showApcRefusal(reason);
    },
    send: dispatchApc,
  });
  apcInvalidate.current = apcMidi.invalidate;
  apcRearm.current = apcMidi.rearm;
  // A controller that goes away lets go of everything it was holding down.
  const apcDropHoldsRef = useRef(apcDropHolds);
  apcDropHoldsRef.current = apcDropHolds;
  useEffect(() => { if (!apcMidi.connected) apcDropHoldsRef.current('midi'); }, [apcMidi.connected]);
  useEffect(() => { apcRearm.current(); }, [activeCueId, showControl.clockMode, timeline.mode]);

  const controller = useShowGamepad({
    enabled: capabilities.controllers && !apcModalRef.current && !helpOpen && !ldiSplashOpen && !startPanelOpen && timeline.mode !== 'playing',
    command: action => {
      if (!capabilitiesRef.current.controllers) return;
      switch (action) {
        case 'play':
          if (!live.audio.get().playing && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
            showToast('Click Play once to enable browser audio.');
          } else handleTogglePlay();
          break;
        case 'prevCue':
        case 'nextCue': {
          const cue = action === 'nextCue' ? nextCue : previousCue;
          if (!cue) break;
          const wasDirected = autoDirRef.current;
          triggerCue(cue);
          if (!wasDirected) showToast(cue.name);
          break;
        }
        case 'prevCamera':
        case 'nextCamera': {
          const index = CAMERAS.findIndex(c => c.id === activeCamera);
          const next = (index + (action === 'nextCamera' ? 1 : -1) + CAMERAS.length) % CAMERAS.length;
          handleCamera(CAMERAS[next].id);
          break;
        }
        case 'masterUp':
        case 'masterDown': {
          if (!capabilitiesRef.current.edit) break;
          const nextMaster = Math.max(
            0,
            Math.min(1, showStateRef.current.masterDimmer + (action === 'masterUp' ? 0.05 : -0.05)),
          );
          const changed = Math.abs(showStateRef.current.masterDimmer - nextMaster) > 1e-6;
          if (showcaseOpeningBlack()) takeDesk();
          else { previewRig(); setCueModified(true); }
          editDeskLook(s => ({ ...s, masterDimmer: nextMaster }), changed);
          break;
        }
        case 'auto': toggleDirector(); break;
        case 'cinema': setCinemaMode(v => !v); break;
        case 'audioReactive': {
          if (!capabilitiesRef.current.edit) break;
          const nextReactive = !showStateRef.current.audioReactive;
          previewRig();
          setCueModified(true);
          editDeskLook(s => (s.audioReactive === nextReactive ? s : { ...s, audioReactive: nextReactive }));
          showToast(nextReactive ? 'Beat sync on' : 'Beat sync off');
          break;
        }
      }
    },
    hold: (key, active) => {
      if (!capabilitiesRef.current.controllers) return;
      setSourceBump('gamepad', 'gamepad', key, active);
    },
    orbit: (x, y) => {
      if (!capabilitiesRef.current.controllers) return;
      engineRef.current?.orbitBy(x, y);
    },
  });

  const demoOpeningBlack = showState.autoDirector && audioDiscrete.openingBlack;
  useEffect(() => {
    if (!viewerMode && (cinemaMode || designerRig || costModalOpen || helpOpen || ldiSplashOpen || startPanelOpen || captureOpen)) clearAllBumps();
  }, [cinemaMode, designerRig, costModalOpen, helpOpen, ldiSplashOpen, startPanelOpen, captureOpen, viewerMode, clearAllBumps]);
  // Every cue the take fires; the console draws them all as scrubber markers.
  const takeCues = useMemo(() => (timeline.timeline?.events ?? [])
    .filter((e): e is TimelineEvent & { cueId: string } => typeof e.cueId === 'string')
    .map(e => ({ atMs: e.atMs, cueId: e.cueId, name: cues.find(c => c.id === e.cueId)?.name ?? e.cueId })),
  [timeline.timeline, cues]);

  const takeDurationMs = Math.max(timeline.timeline?.durationMs ?? 0, studioStage?.screenEvents.at(-1)?.atMs ?? 0);
  const hasTake = !!timeline.timeline && (timeline.timeline.events.length > 0 || timeline.timeline.durationMs > 0);
  const canStepHistory = !deskSnapshotRef.current && timeline.mode !== 'recording';
  const undoHandler = canStepHistory && documentHistory.undoCount ? () => stepDocumentHistory('undo') : undefined;
  const redoHandler = canStepHistory && documentHistory.redoCount ? () => stepDocumentHistory('redo') : undefined;

  const playTake = () => {
    if (!allows(clockModeRef.current, 'internal', 'take_play')) {
      showToast(`Replay is disabled in ${clockModeRef.current} mode.`);
      return;
    }
    if (!hasTake || timeline.mode !== 'idle') return;
    setPlaybackTarget('take');
    if (missing.length) showToast(viewerModeRef.current
      ? `Playing with missing media (${missing.join(', ')}) · use Relink.`
      : `Playing with missing media. Relink ${missing.join(', ')} in Files.`);
    cancelCuePreview(false);
    cancelDemoLoads();
    const endMs = Math.max(timeline.timeline?.durationMs ?? 0, nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0);
    setFollow(null); replaying.current = true; replayLook.current = showState; replayScreen.current = NO_SCREEN; replayMusicClock.current = 0;
    engineRef.current?.releaseDirector(false); previewRig(); timeline.play(false);
    wallClock.set(0, true, endMs);
  };
  const resumeTake = () => {
    if (!allows(clockModeRef.current, 'internal', 'take_play')) {
      showToast(`Replay is disabled in ${clockModeRef.current} mode.`);
      return;
    }
    if (!hasTake || timeline.mode !== 'idle') return;
    setPlaybackTarget('take');
    cancelCuePreview(false);
    cancelDemoLoads();
    if (missing.length) showToast(viewerModeRef.current
      ? `Playing with missing media (${missing.join(', ')}) · use Relink.`
      : `Playing with missing media. Relink ${missing.join(', ')} in Files.`);
    const endMs = Math.max(timeline.timeline?.durationMs ?? 0, nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0);
    setFollow(null); replaying.current = true; replayLook.current = showState; replayMusicClock.current = 0;
    engineRef.current?.releaseDirector(false); previewRig(); timeline.play(true);
    wallClock.set(timeline.playhead(), true, endMs);
  };
  const pauseTake = () => {
    if (timeline.mode === 'playing') cancelDemoLoads();
    cancelCuePreview(false);
    timeline.pause();
    replaying.current = false;
    const endMs = Math.max(timeline.timeline?.durationMs ?? 0, nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0);
    wallClock.set(timeline.playhead(), false, endMs);
  };
  const seekTake = (ms: number) => {
    if (hasTake && timeline.mode !== 'recording') {
      cancelDemoLoads();
      setPlaybackTarget('take');
    }
    const endMs = Math.max(timeline.timeline?.durationMs ?? 0, nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0);
    const clamped = Math.max(0, Math.min(endMs, Math.round(ms)));
    const keepPlaying = timeline.mode === 'playing' && clamped < endMs;
    cancelCuePreview(false);
    setFollow(null); replaying.current = keepPlaying;
    engineRef.current?.releaseDirector(false); previewRig();
    timeline.seek(clamped);
    wallClock.set(clamped, keepPlaying, endMs);
    if (cameraDirectorRef.current?.isEnabled()) {
      cameraDirectorRef.current.scrubToTimeline(
        getDirectorBindings(),
        { cameraShots: cameraShotsRef.current, timeline: timelineRef.current.read(), cues: cuesRef.current },
        clamped,
      );
    }
  };
  const stopTakeTransport = () => {
    const take = timelineRef.current;
    if (take.isRecording() && capabilitiesRef.current.edit) {
      const hadPrior = replacedPriorTakeRef.current;
      replacedPriorTakeRef.current = false;
      window.clearTimeout(recoveryTimerRef.current);
      takeSavePendingRef.current = { requested: false, nonDraftRequested: false };
      recoveryEpochRef.current += 1;
      const recorded = applyDocumentEdit('Take recorded', () => take.stop(), { takeOnly: true });
      const expectedRev = historyEditRevisionRef.current;
      setPlaybackTarget('take');
      setRecoverableTake(null);
      void saveTakeRecoveryNow(false);
      if (hadPrior) {
        if (recorded) {
          showToast('Take replaced', {
            label: 'Undo',
            onClick: () => {
              clearToasts();
              if (historyEditRevisionRef.current === expectedRev) {
                stepDocumentHistory('undo');
              }
            },
          }, 6000);
        } else {
          showToast('Take replaced (too large for Undo — save Show Bundle)', undefined, 6000);
        }
      }
    } else take.stop();
  };
  const cancelTakeRecording = () => {
    if (!timelineRef.current.isRecording()) return;
    replacedPriorTakeRef.current = false;
    window.clearTimeout(recoveryTimerRef.current);
    takeSavePendingRef.current = { requested: false, nonDraftRequested: false };
    recoveryEpochRef.current += 1;
    cancelDemoLoads();
    cancelCuePreview(false);
    timelineRef.current.cancelRecording();
    replaying.current = false;
    const restored = timelineRef.current.read();
    const endMs = Math.max(restored?.durationMs ?? 0, nativeStage.current?.screenEvents.at(-1)?.atMs ?? 0);
    wallClock.set(timelineRef.current.playhead(), false, endMs || Infinity);
    // Discard any 1s draft saved during the cancelled recording (scoped to this tab & document) so reload restores the prior take.
    void defaultTakeRecoveryStore.discardDraft({
      ownerTabId: sessionTabIdRef.current,
      documentId: sessionDocIdRef.current,
    }).then(() => {
      if (restored && (restored.events.length > 0 || restored.durationMs > 0)) {
        return saveTakeRecoveryNow(false);
      }
      return undefined;
    }).catch(() => {});
    showToast('Recording cancelled — previous take restored.');
  };
  const handleTrimTake = (startMs: number, endMs: number) => {
    if (!capabilitiesRef.current.edit || timelineRef.current.mode !== 'idle') return;
    const snap = timelineRef.current.readTakeSnapshot();
    if (!snap.timeline || (snap.timeline.events.length === 0 && snap.timeline.durationMs <= 0)) return;
    const snapTimeline = snap.timeline;
    const snapStage = nativeStage.current;
    const snapCues = cuesRef.current;
    const snapPrograms = fxRef.current.spectacle?.programs;
    const fallbackBase: TransportFrame = snap.base ?? {
      look: showStateRef.current,
      cueId: activeCueIdRef.current,
      camera: activeCamera,
      volume,
      bump: EMPTY_BUMP,
      music: readMusic(),
      screen: readScreen(),
    };
    const startHistoryRev = historyEditRevisionRef.current;
    const startDirtyRev = sessionDirtyMutationRevRef.current;
    const startEpoch = sessionEpochRef.current;
    const startOpenReq = openRequestRef.current;
    const startDocEpoch = desktopDocEpochRef.current;
    void (async () => {
      let trimmed: ReturnType<(typeof import('./data/takeEdit'))['trimShowTake']>;
      try {
        const { trimShowTake } = await import('./data/takeEdit');
        trimmed = trimShowTake(snapTimeline, snapStage, startMs, endMs, fallbackBase, snapCues, snapPrograms);
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not trim take.');
        return;
      }
      const needed = deskShowFileVersions(rigRef.current, cuesRef.current, showStateRef.current, activeCueIdRef.current, trimmed.timeline, undefined, trimmed.stage);
      withShowSchemas(needed, () => {
        if (startEpoch !== sessionEpochRef.current || startOpenReq !== openRequestRef.current || startDocEpoch !== desktopDocEpochRef.current || !capabilitiesRef.current.edit || viewerModeRef.current || designerOpenRef.current) return;
        if (startHistoryRev !== historyEditRevisionRef.current || startDirtyRev !== sessionDirtyMutationRevRef.current || timelineRef.current.mode !== 'idle') {
          showToast('The take changed while loading; trim again.');
          return;
        }
        try {
          const candidateShow = deskShowFile(rigRef.current, cuesRef.current, showStateRef.current, activeCueIdRef.current, trimmed.timeline, undefined, trimmed.stage);
          parseShowFile(JSON.stringify(candidateShow));
        } catch (error) {
          showToast(error instanceof Error ? error.message : 'Could not trim take.');
          return;
        }
        const stageChanged = trimmed.stage !== nativeStage.current;
        window.clearTimeout(recoveryTimerRef.current);
        takeSavePendingRef.current = { requested: false, nonDraftRequested: false };
        recoveryEpochRef.current += 1;
        const recorded = applyDocumentEdit('Take trimmed', () => {
          if (stageChanged) {
            installStage(trimmed.stage);
            queueDesign(rigRef.current);
          }
          timelineRef.current.replaceTakeSnapshot({ timeline: trimmed.timeline, base: trimmed.base });
          showControlRef.current.syncFromShowTimeline(trimmed.timeline);
          const nextEnd = Math.max(trimmed.timeline.durationMs, trimmed.stage?.screenEvents.at(-1)?.atMs ?? 0);
          wallClock.set(0, false, nextEnd || Infinity);
        }, { takeOnly: !stageChanged });
        const expectedRev = historyEditRevisionRef.current;
        setPlaybackTarget('take');
        setRecoverableTake(null);
        void saveTakeRecoveryNow(false);
        if (recorded) {
          showToast('Take trimmed', {
            label: 'Undo',
            onClick: () => {
              clearToasts();
              if (historyEditRevisionRef.current === expectedRev) {
                stepDocumentHistory('undo');
              }
            },
          }, 6000);
        } else {
          showToast('Take trimmed.');
        }
      }, (error) => {
        showToast(error instanceof Error ? error.message : 'Could not trim take.');
      });
    })();
  };
  const stopTake = () => {
    if (timeline.mode !== 'idle') cancelDemoLoads();
    cancelCuePreview(false);
    stopTakeTransport();
    replaying.current = false;
    wallClock.set(timeline.playhead(), false);
  };

  // Always-fresh desk refs for AI bridge tool execution and transactional proposal snapshots.
  const aiDeskRefs = useRef({
    rig,
    studioStage,
    cues,
    showState,
    activeCueId,
    activeCamera,
    volume,
    audioDiscrete,
    playTake,
    pauseTake,
    seekTake,
    stopTake,
    resumeTake,
  });
  aiDeskRefs.current = {
    rig,
    studioStage,
    cues,
    showState,
    activeCueId,
    activeCamera,
    volume,
    audioDiscrete,
    playTake,
    pauseTake,
    seekTake,
    stopTake,
    resumeTake,
  };

  const applyAiCandidate = useCallback((candidate: AiProposalCandidate): boolean => {
    if (!capabilitiesRef.current.edit) return false;
    if (candidate.kind === 'propose_show' && candidate.show) {
      const file = candidate.show;
      const nextRig = normalizeDesign(file.rig);
      applyDocumentEdit('Applied an AI show', () => {
        stopLiveWallRef.current();
        cancelDemoLoads();
        const wall = file.media?.screen ?? NO_SCREEN;
        // Preserve existing asset blob URLs so Revert AI changes can restore media intact.
        const look = wallLook(file.look, wall);
        timelineRef.current.replace(file.timeline, {
          look: file.look,
          cueId: file.activeCueId,
          camera: file.controls?.camera ?? 'foh',
          volume: file.controls?.volume ?? 0.72,
          bump: EMPTY_BUMP,
          screen: wall,
          music: file.media?.music ?? NO_MUSIC,
        });
        installStage(file.stage);
        installCrowd(file.crowd);
        const reference = retainRigReplacementAssets(file.stage, undefined, file);
        try { installInterchange(file.interchange, reference); }
        finally { reference?.release(); }
        takeMetaExplicitRef.current = file.timeline?.frameRate !== undefined || file.timeline?.timecodeOffsetMs !== undefined;
        showControlRef.current.syncFromShowTimeline(file.timeline);
        wallClock.set(0, false);
        setFollow(null);
        followInitiatedByAiRef.current = false;
        directorArmed.current = false;
        replaying.current = false;
        audioEngineRef.current?.stopAll();
        clearAllBumps();
        expectedMusic.current = file.media?.music ?? NO_MUSIC;
        applyRig(nextRig, false, 'transient');
        activeCueIdRef.current = file.activeCueId;
        installCues(file.cues);
        installDocLayers(file);
        setActiveCueId(file.activeCueId);
        setCueModified(differsFromCue(look, file.cues.find((c) => c.id === file.activeCueId), wall));
        showStateRef.current = look;
        setShowState(look);
        autoDirRef.current = look.autoDirector;
        setScreen(wall);
        setVolume(file.controls?.volume ?? 0.72);
        setActiveCamera(file.controls?.camera ?? 'foh');
        audioEngineRef.current?.setBpm(look.bpm);
        audioEngineRef.current?.setVolume(file.controls?.volume ?? 0.72);
        engineRef.current?.releaseDirector(false);
        engineRef.current?.setShowState(look);
        engineRef.current?.setCameraPreset(file.controls?.camera ?? 'foh');
        previewRig();
        aiDeskRefs.current = {
          ...aiDeskRefs.current,
          rig: nextRig,
          studioStage: file.stage,
          cues: file.cues,
          showState: look,
          activeCueId: file.activeCueId,
          activeCamera: file.controls?.camera ?? 'foh',
          volume: file.controls?.volume ?? 0.72,
        };
        advanceInputDocument();
      }, { mode: 'switch' });
      openRequestRef.current += 1;
      markSessionDirtyRef.current();
      return true;
    }
    if ((candidate.kind === 'propose_look' || candidate.kind === 'propose_audio_mapping') && candidate.look) {
      const next = structuredClone(candidate.look);
      if (next.led.visualMode !== showStateRef.current.led.visualMode ||
          next.led.customMediaUrl !== showStateRef.current.led.customMediaUrl) stopLiveWallRef.current();
      takeDesk();
      apcLevelHolds.current.clear();
      editDeskLook(() => next);
      autoDirRef.current = next.autoDirector;
      engineRef.current?.setShowState(next);
      audioEngineRef.current?.setBpm(next.bpm);
      aiDeskRefs.current = { ...aiDeskRefs.current, showState: next };
      return true;
    }
    if (candidate.kind === 'propose_cue' && candidate.cues) {
      const nextCues = structuredClone(candidate.cues);
      applyDocumentEdit('Cue list changed', () => {
        const prevOrder = cuesRef.current.map((c) => c.id).join('\0');
        const nextOrder = nextCues.map((c) => c.id).join('\0');
        const nextActiveId = resolveAcceptedCueActiveId(activeCueIdRef.current, nextCues);
        if (nextActiveId !== activeCueIdRef.current || prevOrder !== nextOrder) {
          setFollow(null);
          followInitiatedByAiRef.current = false;
        }
        installCues(nextCues);
        activeCueIdRef.current = nextActiveId;
        setActiveCueId(nextActiveId);
        aiDeskRefs.current = {
          ...aiDeskRefs.current,
          cues: nextCues,
          activeCueId: nextActiveId,
        };
      });
      return true;
    }
    if (candidate.kind === 'propose_take' && candidate.timeline) {
      applyDocumentEdit('Take changed', () => {
        cancelDemoLoads();
        const nextTake = structuredClone(candidate.timeline);
        const cur = aiDeskRefs.current;
        timelineRef.current.replace(nextTake, {
          look: cur.showState,
          cueId: cur.activeCueId,
          camera: cur.activeCamera,
          volume: cur.volume,
          bump: EMPTY_BUMP,
          screen: readScreen(),
          music: readMusic(),
        });
        showControlRef.current.syncFromShowTimeline(nextTake);
      });
      return true;
    }
    if (candidate.kind === 'propose_wall_cue' && candidate.stage) {
      const nextStage = structuredClone(candidate.stage);
      applyDocumentEdit('Wall cues changed', () => {
        installStage(nextStage);
        const nextEvents = nextStage.screenEvents ?? [];
        if (candidate.timeline) {
          cancelDemoLoads();
          const cur = aiDeskRefs.current;
          timelineRef.current.replace(structuredClone(candidate.timeline), {
            look: cur.showState,
            cueId: cur.activeCueId,
            camera: cur.activeCamera,
            volume: cur.volume,
            bump: EMPTY_BUMP,
            screen: readScreen(),
            music: readMusic(),
          });
        } else {
          timelineRef.current.syncWallDuration(nextEvents.at(-1)?.atMs ?? 0, nextEvents.length > 0, true);
        }
        aiDeskRefs.current = { ...aiDeskRefs.current, studioStage: nextStage };
        previewRig();
      });
      return true;
    }
    return false;
  }, [advanceInputDocument, applyRig, cancelDemoLoads, clearAllBumps, installInterchange, installStage, previewRig, takeDesk, wallClock, applyDocumentEdit]);

  const restoreAiRevertSnapshot = useCallback((snap: AiRevertSnapshot, reason: 'revert' | 'rollback' = 'revert') => {
    if (!capabilitiesRef.current.edit) return;
    const nextRig = normalizeDesign(snap.rig);
    cancelDemoLoads();
    const nextScreen = snap.screen ? structuredClone(snap.screen) : NO_SCREEN;
    const nextMusic = snap.music ? structuredClone(snap.music) : NO_MUSIC;
    const nextExpectedMusic = snap.expectedMusic ? structuredClone(snap.expectedMusic) : nextMusic;
    const nextLook = wallLook(structuredClone(snap.look), nextScreen);
    const nextCues = snap.cues.map(cue => ({ ...cue, state: stripLegacyLiveWall(cue.state) }));
    const nextTimeline = snap.timeline && {
      ...snap.timeline,
      events: snap.timeline.events.map(event => event.look?.led?.customMediaUrl === LIVE_WALL_URL
        ? { ...event, look: stripLegacyLiveWall(event.look) }
        : event),
    };
    applyDocumentEdit('Reverted AI changes', () => {
      stopLiveWallRef.current();
      timelineRef.current.stop();
      replaying.current = false;
      setFollow(null);
      followInitiatedByAiRef.current = false;
      wallClock.set(0, false);
      audioEngineRef.current?.stopAll();
      engineRef.current?.restoreScreenTransport(false);
      clearAllBumps();
      installStage(snap.stage);
      installCrowd(snap.crowd);
      installInterchange(snap.interchange, snap.bundleAssets);
      takeMetaExplicitRef.current = Boolean(snap.takeMetaExplicit);
      expectedMusic.current = nextExpectedMusic;
      timelineRef.current.replace(nextTimeline, {
        look: nextLook,
        cueId: snap.activeCueId,
        camera: snap.camera,
        volume: snap.volume,
        bump: EMPTY_BUMP,
        screen: { ...nextScreen, playing: false },
        music: { ...nextMusic, playing: false },
      });
      showControlRef.current.syncFromShowTimeline(nextTimeline);
      applyRig(nextRig, false, 'transient');
      cuesRef.current = nextCues;
      activeCueIdRef.current = snap.activeCueId;
      setCues(nextCues);
      installDocLayers(snap);
      setActiveCueId(snap.activeCueId);
      setCueModified(false);
      showStateRef.current = nextLook;
      setShowState(nextLook);
      autoDirRef.current = nextLook.autoDirector;
      setScreen({ ...nextScreen, playing: false });
      setActiveCamera(snap.camera);
      setVolume(snap.volume);
      audioEngineRef.current?.setBpm(nextLook.bpm);
      audioEngineRef.current?.setVolume(snap.volume);
      engineRef.current?.releaseDirector(false);
      engineRef.current?.setShowState(nextLook);
      engineRef.current?.setCameraPreset(snap.camera);
      previewRig();
      aiDeskRefs.current = {
        ...aiDeskRefs.current,
        rig: nextRig,
        studioStage: snap.stage,
        cues: nextCues,
        showState: nextLook,
        activeCueId: snap.activeCueId,
        activeCamera: snap.camera,
        volume: snap.volume,
      };
    }, { mode: reason === 'rollback' ? 'restore' : 'edit', replaceLook: true });
  }, [applyRig, cancelDemoLoads, clearAllBumps, installInterchange, installStage, previewRig, wallClock, applyDocumentEdit]);

  const getAiDeskSnapshot = () => {
    const cur = aiDeskRefs.current;
    return {
      rig: cur.rig,
      stage: cur.studioStage,
      crowd: crowdRef.current,
      interchange: interchangeRef.current,
      bundleAssets: activeBundleAssets.current,
      cues: cur.cues,
      cameraShots: cameraShotsRef.current,
      ...fxRef.current,
      cableBook: cableBookRef.current,
      look: cur.showState,
      operatorBlackout: capabilitiesRef.current.edit && operatorBlackoutRef.current,
      activeCueId: cur.activeCueId,
      timeline: timelineRef.current.timeline,
      camera: cur.activeCamera,
      volume: cur.volume,
      screen: readScreen(),
      music: readMusic(),
      expectedMusic: expectedMusic.current,
      takeMetaExplicit: takeMetaExplicitRef.current,
      clockMode: clockModeRef.current,
      audioStatus: {
        playing: cur.audioDiscrete.playing,
        source: cur.audioDiscrete.source,
        trackName: live.audio.get().trackName,
        bpm: cur.showState.bpm,
      },
    };
  };
  if (import.meta.env.DEV) aiSnapshotProbeRef.current = {
    capture: () => {
      const { bundleAssets, ...snapshot } = createAiRevertSnapshot(getAiDeskSnapshot());
      capturedAiProbe.current?.reference.release();
      capturedAiProbe.current = bundleAssets && { capturedAt: snapshot.capturedAt, reference: bundleAssets };
      return snapshot;
    },
    restore: snapshot => {
      const captured = capturedAiProbe.current;
      if (captured?.capturedAt !== snapshot.capturedAt) return restoreAiRevertSnapshot(snapshot);
      try { restoreAiRevertSnapshot({ ...snapshot, bundleAssets: captured.reference }); }
      finally { captured.reference.release(); capturedAiProbe.current = undefined; }
    },
  };

  const aiBridge = useAiBridge(
    {
      getDeskSnapshot: getAiDeskSnapshot,
      deskSuspended: () => Boolean(deskSnapshotRef.current),
      getSafetyReport: () => preflightRef.current?.() ?? null,
      getAudioLevels: () => live.audio.get(),
      captureFrame: async (maxWidth?: number) => {
        const engine = engineRef.current;
        if (!engine) throw new Error('StageEngine is not ready.');
        return engine.captureJpeg({ maxWidth: maxWidth ?? 1280, quality: 0.8 });
      },
      applyCandidate: applyAiCandidate,
      restoreSnapshot: restoreAiRevertSnapshot,
      prepareLocalDesignChange: prepareAiLocalDesignChange,
      captureLocalDesignUndo: captureAiLocalDesignUndo,
      onGo: () => {
        // Single authoritative lookup + follow-chain audienceScan check (H1 + M4).
        const list = aiDeskRefs.current.cues;
        if (!list.length) return { ok: false, activeCueId: aiDeskRefs.current.activeCueId, message: 'No cues exist.' };
        const idx = list.findIndex((c) => c.id === aiDeskRefs.current.activeCueId);
        const targetIdx = idx >= 0 ? (idx + 1) % list.length : 0;
        if (cueOrFollowChainEnablesAudienceScan(list, targetIdx)) {
          return { isError: true, message: AUDIENCE_SCAN_ERROR };
        }
        const target = list[targetIdx];
        cuesRef.current = list;
        triggerCue(target, false, 'ai');
        aiDeskRefs.current = { ...aiDeskRefs.current, activeCueId: target.id };
        return { ok: true, activeCueId: target.id };
      },
      onBack: () => {
        const list = aiDeskRefs.current.cues;
        if (!list.length) return { ok: false, activeCueId: aiDeskRefs.current.activeCueId, message: 'No cues exist.' };
        const idx = list.findIndex((c) => c.id === aiDeskRefs.current.activeCueId);
        const targetIdx = idx > 0 ? idx - 1 : list.length - 1;
        if (cueOrFollowChainEnablesAudienceScan(list, targetIdx)) {
          return { isError: true, message: AUDIENCE_SCAN_ERROR };
        }
        const target = list[targetIdx];
        cuesRef.current = list;
        triggerCue(target, false, 'ai');
        aiDeskRefs.current = { ...aiDeskRefs.current, activeCueId: target.id };
        return { ok: true, activeCueId: target.id };
      },
      onStop: () => {
        stopDeskPlayback();
      },
      onResume: () => {
        // Guard take resume against audienceScan events (M3).
        if (timelineRef.current.canResume) {
          if (timelineEnablesAudienceScan(timelineRef.current.timeline)) {
            return { isError: true, message: AUDIENCE_SCAN_ERROR };
          }
          aiDeskRefs.current.resumeTake();
          return { ok: true };
        }
        if (!audioEngineRef.current?.getStatus().playing) {
          audioEngineRef.current?.togglePlayPause();
        }
        return { ok: true };
      },
      onTriggerCue: ({ cueId, index }) => {
        const list = aiDeskRefs.current.cues;
        const targetIdx = cueId
          ? list.findIndex((c) => c.id === cueId)
          : index !== undefined && index >= 1 && index <= list.length
            ? index - 1
            : -1;
        if (targetIdx < 0) return { isError: true, message: 'Requested cue was not found.' };
        if (cueOrFollowChainEnablesAudienceScan(list, targetIdx)) {
          return { isError: true, message: AUDIENCE_SCAN_ERROR };
        }
        const target = list[targetIdx];
        cuesRef.current = list;
        triggerCue(target, false, 'ai');
        aiDeskRefs.current = { ...aiDeskRefs.current, activeCueId: target.id };
        return { ok: true, activeCueId: target.id };
      },
      onPlayTake: () => {
        const tl = timelineRef.current.timeline;
        if (!tl || (tl.events.length === 0 && tl.durationMs <= 0)) {
          return { ok: false, message: 'No playable take timeline is loaded.' };
        }
        aiDeskRefs.current.playTake();
        return { ok: true };
      },
      onPauseTake: () => {
        aiDeskRefs.current.pauseTake();
        return { ok: true };
      },
      onSeekTake: (positionMs: number) => {
        const tl = timelineRef.current.timeline;
        if (!tl || (tl.events.length === 0 && tl.durationMs <= 0)) {
          return { ok: false, message: 'No playable take timeline is loaded.' };
        }
        aiDeskRefs.current.seekTake(positionMs);
        return { ok: true };
      },
      onSetBlackout: applyOperatorBlackout,
      onSetMaster: (value: number) => {
        const clamped = Math.max(0, Math.min(1, value));
        const changed = Math.abs(showStateRef.current.masterDimmer - clamped) > 1e-6;
        const next = { ...aiDeskRefs.current.showState, masterDimmer: clamped };
        previewRig();
        setCueModified(true);
        aiDeskRefs.current = { ...aiDeskRefs.current, showState: next };
        engineRef.current?.setShowState(next);
        editDeskLook((s) => ({ ...s, masterDimmer: clamped }), changed);
        return clamped;
      },
      onSetBpm: (bpm: number) => {
        if (audioEngineRef.current?.isDemoTrackActive()) {
          return { ok: false, bpm: bpmRef.current, message: 'Tempo is locked to the demo track map.' };
        }
        applyDeskBpm(bpm);
        const clamped = Math.round(Math.max(70, Math.min(180, bpm)) * 10) / 10;
        return { ok: true, bpm: clamped };
      },
      onToast: showToast,
    },
    {
      capabilityAllowed: capabilities.edit && !viewerMode,
      outputBlocking: liveDmx.armed || liveDmx.isLive,
    },
  );
  aiBridgeRef.current = aiBridge;
  const aiBridgeBlocking = aiBridge.enabled || aiBridge.pendingProposals.length > 0;
  useEffect(() => {
    setAiBridgeSuspendOutbound(aiBridge.enabled);
  }, [aiBridge.enabled]);

  const handlePrimaryTogglePlay = () => {
    const mode = timelineRef.current.mode;
    if (mode === 'playing') {
      pauseTake();
      return;
    }
    if (mode === 'recording') {
      handleTogglePlay();
      timelineRef.current.sampleNow();
      return;
    }
    if (hasTake && takeDurationMs > 0 && playbackTargetRef.current === 'take' && clockModeRef.current === 'master' && timeline.canResume) {
      resumeTake();
      return;
    }
    handleTogglePlay();
  };

  const handleTopBarSeekTrack = (seconds: number) => {
    const mode = timelineRef.current.mode;
    if (mode === 'playing' || (mode === 'idle' && timeline.canResume && playbackTargetRef.current === 'take' && hasTake && takeDurationMs > 0)) {
      const currentMusic = readMusic();
      const baseSec = currentMusic.kind === 'file' ? (currentMusic.offsetSeconds ?? 0) : 0;
      const deltaMs = Math.round((seconds - baseSec) * 1000);
      seekTake(timelineRef.current.playhead() + deltaMs);
      return;
    }
    handleSeekTrack(seconds);
    if (mode === 'recording') {
      timelineRef.current.sampleNow();
    }
  };
  const replaceSongParts = (next: import('./data/demoTrack').DemoTrackMap | null, expected?: import('./data/demoTrack').DemoTrackMap) => {
    if (!capabilitiesRef.current.edit) return false;
    if (timelineRef.current.mode !== 'idle') {
      showToast('Stop the take first.');
      return false;
    }
    if (liveDmxRef.current.hasOutputActivity()) {
      showToast('Live output is on. Turn it off in Pro to let the lights follow the music.');
      return false;
    }
    const ae = audioEngineRef.current;
    const cur = ae?.getSongMap();
    if (!ae || !cur || concertActIndexRef.current !== null || (expected && cur !== expected)) return false;
    if (!(next ? ae.replaceSongMap(next) : ae.resetSongMap())) return false;
    const active = ae.getSongMap();
    if (!active) return false;
    handleSeekTrack(ae.getPlaybackMs() / 1000);
    setSongSections((prev) =>
      prev.state === 'found'
        ? (next ? { state: 'found', name: prev.name, parts: active.sections.length, fromCues: true } : { state: 'found', name: prev.name, parts: active.sections.length })
        : prev,
    );
    return true;
  };
  const setSongPartMood = (index: number, role?: import('./data/demoShow').DemoSectionId) => {
    const ae = audioEngineRef.current;
    const map = ae?.getSongMap();
    if (!ae || !map) return;
    const targetRole = role ?? ae.originalPartRole(index);
    if (!targetRole) return;
    void import('./audio/songSections')
      .then(({ withSectionRole }) => {
        if (ae.getSongMap() !== map) return;
        const next = withSectionRole(map, index, targetRole);
        if (next && ae.replaceSongMap(next)) handleSeekTrack(ae.getPlaybackMs() / 1000);
      })
      .catch(() => showToast('Could not update song part mood.'));
  };

  const handleViewerTogglePlayback = () => {
    const mode = timelineRef.current.mode;
    if (mode === 'playing') {
      pauseTake();
      return;
    }
    if (mode === 'recording') {
      handleTogglePlay();
      timelineRef.current.sampleNow();
      return;
    }
    if (hasTake && takeDurationMs > 0 && (viewerModeRef.current || (playbackTargetRef.current === 'take' && clockModeRef.current === 'master'))) {
      if (timeline.canResume) resumeTake();
      else playTake();
      return;
    }
    handleTogglePlay();
  };

  hotkeyHandlerRef.current = {
    toggleViewerPlay: handleViewerTogglePlayback,
    go: () => { if (timeline.mode !== 'playing' && nextCue) triggerCue(nextCue); },
    back: () => { if (timeline.mode !== 'playing' && previousCue) triggerCue(previousCue); },
    camera: handleCamera,
    toggleGizmo: handleToggleGizmoMode,
    fitStage: () => frameLinkedView(),
    toggleShortcuts: () => setShortcutsOpen(v => !v),
  };

  const showApc = capabilities.controllers && !cinemaMode && apcRig.recognized;
  const apcDeskOpen = showApc && apcOpen && apcPanel;

  const helpOutputActive = liveDmx.armed || liveDmx.isLive || liveDmx.busy || liveDmx.hasOutputActivity();
  const ltc = showControl.runtime.ltc;
  const proAllowed = isProAllowed(
    phone,
    helpOutputActive ||
      isShowControlBusy(showControl) ||
      aiBridge.enabled ||
      Boolean(ltc?.busy || ltc?.enabled || (ltc?.phase && ltc.phase !== 'off')) ||
      psnBusy ||
      mvrBusy,
  );
  const canClipPreview = audioDiscrete.source === 'file' && timeline.mode === 'idle' && !(timeline.canResume && playbackTarget === 'take');
  proAllowedRef.current = proAllowed;
  const shownDensity = shownUiDensity(uiDensity, proAllowed);
  uiDensityRef.current = shownDensity;
  const guardPro = () => {
    if (proAllowedRef.current) return false;
    showToast(PRO_ON_PHONE_NOTICE);
    return true;
  };
  const helpApcAvailable = capabilities.controllers && apcRig.recognized;
  const helpDraftBlockingReason = designerRig
    ? 'Close Stage Designer before jumping to another tool.'
    : patchEditorOpen
      ? 'Close the Graphical Patch Editor before jumping to another tool.'
      : cueEditor
      ? 'Close Cue List Editor before jumping to another tool.'
      : pendingMvr || pendingLooseShow
        ? 'Finish or cancel the pending MVR import before switching tools.'
        : viewingMvrReport
          ? 'Close the MVR import report before switching tools.'
          : costModalOpen
            ? 'Close Gear & Production before opening another tool.'
            : filesOpen
              ? 'Close Show files before opening another tool.'
              : preflightOpen
                ? 'Close Pre-Flight before opening another tool.'
                : null;
  const helpDemoEligible = Boolean(
    capabilities.edit
    && availableDemoTrack
    && isSignalTower(rig)
    && !hasPreviewedRig
    && timeline.mode === 'idle'
    && allows(showControl.clockMode, 'autoLD', 'auto_ld')
    && audioDiscrete.source === 'none'
    && expectedMusic.current.kind === 'none'
    && !demoTrackLoading
    && !demoPlayRef.current
    && !effectiveBlackout
    && !helpOutputActive
    && webXrPhase !== 'active'
    && !helpDraftBlockingReason,
  );
  const helpDmxMonitorVisible = !cinemaMode && dmxDrawerOpen;
  const helpContext: HelpLiveContext = {
    rigName: rig.name,
    fixtureCount: counts.fixtures,
    laserCount: counts.lasers,
    cueCount: cues.length,
    audioPlaying: audioDiscrete.playing,
    cinemaMode,
    apcAvailable: helpApcAvailable,
    desktopDmxAvailable: artNetInput.available,
    demoEligible: helpDemoEligible,
    cueListAvailable: capabilities.edit && timeline.mode === 'idle',
    outputActive: helpOutputActive,
    outputLive: liveDmx.isLive,
    outputArmed: liveDmx.armed,
    dmxMonitorVisible: helpDmxMonitorVisible,
    draftBlockingReason: helpDraftBlockingReason,
    proAllowed,
  };
  const helpLiveRef = useRef({
    draftBlockingReason: helpDraftBlockingReason,
    dmxMonitorVisible: helpDmxMonitorVisible,
    apcAvailable: helpApcAvailable,
    demoEligible: helpDemoEligible,
    cueListAvailable: capabilities.edit && timeline.mode === 'idle',
    apcPanel,
    phone,
  });
  helpLiveRef.current = {
    draftBlockingReason: helpDraftBlockingReason,
    dmxMonitorVisible: helpDmxMonitorVisible,
    apcAvailable: helpApcAvailable,
    demoEligible: helpDemoEligible,
    cueListAvailable: capabilities.edit && timeline.mode === 'idle',
    apcPanel,
    phone,
  };

  const stopOrDisarmPhysicalOutput = () => {
    clearAllBumps();
    if (liveDmxRef.current.isLive) {
      void liveDmxRef.current.disable();
    } else {
      liveDmxRef.current.disarm();
    }
  };

  const dismissLdiSplash = () => {
    setLdiSplashOpen(false);
    try {
      window.sessionStorage.setItem(LDI_SPLASH_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors in private browsing.
    }
  };

  const dismissStartPanel = () => {
    setStartPanelOpen(false);
    try {
      window.sessionStorage.setItem(START_PANEL_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors in private browsing.
    }
  };

  const handleChangeStartPanelDontShow = (dontShow: boolean) => {
    setStartPanelDontShow(dontShow);
    try {
      if (dontShow) window.localStorage.setItem(START_PANEL_DISMISSED_KEY, '1');
      else window.localStorage.removeItem(START_PANEL_DISMISSED_KEY);
    } catch {
      // Ignore storage errors in private browsing.
    }
  };

  const dismissHelp = () => {
    helpLaunchEpochRef.current += 1;
    setHelpOpen(false);
    requestAnimationFrame(() => {
      const trigger = helpTriggerRef.current;
      if (trigger && trigger.isConnected && trigger.getClientRects().length > 0) {
        trigger.focus();
        return;
      }
      document.querySelector<HTMLElement>('[data-help-trigger]')?.focus();
    });
  };

  const toggleHelp = (trigger?: HTMLButtonElement | null) => {
    if (helpOpenRef.current) {
      dismissHelp();
      return;
    }
    helpTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLButtonElement ? document.activeElement : null);
    helpLaunchEpochRef.current += 1;
    setStartPanelOpen(false);
    setLdiSplashOpen(false);
    setHelpOpen(true);
  };

  const evaluateHelpLaunchBlock = (target: HelpLaunchTarget): string | null => {
    const liveState = helpLiveRef.current;
    if (liveDmxRef.current.hasOutputActivity()) {
      if (target === 'dmxMonitor' && liveState.dmxMonitorVisible) return null;
      return 'Physical DMX output is active or arming — stop output above before switching tools.';
    }
    if (!proAllowedRef.current && helpTargetNeedsPro(target)) return PRO_ON_PHONE_NOTICE;
    if (liveState.draftBlockingReason) return liveState.draftBlockingReason;
    if (target === 'cueList' && !liveState.cueListAvailable) {
      return 'Stop or pause take playback/recording before editing the cue list.';
    }
    if (target === 'apcDesk' && !liveState.apcAvailable) {
      return 'The APC40 performance desk is available on recognized concert rigs.';
    }
    if (target === 'playDemo' && !liveState.demoEligible) {
      return 'Play demo starts on an untouched idle Signal Tower session.';
    }
    return null;
  };

  const handleHelpLaunch = (target: HelpLaunchTarget): Promise<HelpLaunchResult> | HelpLaunchResult => {
    const initialBlock = evaluateHelpLaunchBlock(target);
    if (initialBlock) return { ok: false, reason: initialBlock };

    // Demo launch must invoke startDemoTrack synchronously in the user click gesture for audio playback.
    if (target === 'playDemo') {
      helpLaunchEpochRef.current += 1;
      setHelpOpen(false);
      setStartPanelOpen(false);
      setLdiSplashOpen(false);
      void startDemoTrack(false, true);
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('[data-help-play="true"]')?.focus();
      });
      return { ok: true };
    }

    const preloader: (() => Promise<unknown>) | null =
      target === 'stageDesigner' ? StageDesigner.preload
        : target === 'rigBuilder' ? RigBuilderDrawer.preload
          : target === 'showFiles' || target === 'importMvr' ? ShowFiles.preload
            : target === 'cueList' ? CueListEditor.preload
              : target === 'dmxMonitor' ? DmxMonitorDrawer.preload
                : target === 'showControl' ? ShowControlDrawer.preload
                  : target === 'preflight' ? PreflightPanel.preload
                    : target === 'paperwork' ? preloadCostEstimatorModal
                      : null;

    const commitLaunch = (): HelpLaunchResult => {
      const recheckBlock = evaluateHelpLaunchBlock(target);
      if (recheckBlock) return { ok: false, reason: recheckBlock };

      const liveState = helpLiveRef.current;
      const outputActiveNow = liveDmxRef.current.hasOutputActivity();
      const narrow = liveState.phone || window.matchMedia('(max-width: 779px)').matches;
      const clearPhoneCompetitors = (keep?: 'rig' | 'dmx' | 'showControl' | 'apc') => {
        if (outputActiveNow || !narrow) return;
        if (keep !== 'rig') setRigDrawer('closed');
        if (keep !== 'dmx') setDmxDrawerOpen(false);
        if (keep !== 'showControl') setShowControlOpen(false);
        if (keep !== 'apc' && liveState.apcPanel) {
          spotlightRevoke.current();
          setApcPanel(false);
        }
      };

      helpLaunchEpochRef.current += 1;
      setHelpOpen(false);
      setStartPanelOpen(false);
      setLdiSplashOpen(false);

      if (target === 'enterCinema') {
        setCinemaMode(true);
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('[data-help-cinema-desk="true"]')?.focus();
        });
        return { ok: true };
      }

      if (target === 'openDesk') {
        setCinemaMode(false);
        requestAnimationFrame(() => {
          if (liveState.phone && liveState.apcPanel && liveState.apcAvailable) {
            document.querySelector<HTMLElement>('.apc-performance button')?.focus();
            return;
          }
          document.querySelector<HTMLElement>('.stage-dock .desk-tab')?.focus();
        });
        return { ok: true };
      }

      // Focus an already-mounted DMX monitor in place without disturbing output state.
      if (target === 'dmxMonitor' && outputActiveNow && liveState.dmxMonitorVisible) {
        setDmxFocusRequest((n) => n + 1);
        return { ok: true };
      }

      setCinemaMode(false);

      switch (target) {
        case 'easyBuild':
          clearPhoneCompetitors();
          setDesignerRig(null);
          openEasyBuild();
          return { ok: true };
        case 'stageDesigner':
          clearPhoneCompetitors();
          setDesignerRig(rigRef.current);
          return { ok: true };
        case 'rigBuilder':
          clearPhoneCompetitors('rig');
          setRigDrawer('rig');
          return { ok: true };
        case 'showFiles':
        case 'importMvr':
          clearPhoneCompetitors();
          setShowFilesFocusAction('open');
          setFilesOpen(true);
          return { ok: true };
        case 'audioSettings':
          clearPhoneCompetitors();
          setAudioOpenRequest((n) => n + 1);
          return { ok: true };
        case 'cueList':
          clearPhoneCompetitors();
          setCueEditor(true);
          return { ok: true };
        case 'apcDesk':
          clearPhoneCompetitors('apc');
          apcOpenRef.current = true;
          setApcOpen(true);
          setApcPanel(true);
          setApcFocusRequest((n) => n + 1);
          return { ok: true };
        case 'showControl':
          setDmxDrawerOpen(false);
          clearPhoneCompetitors('showControl');
          setShowControlOpen(true);
          setShowControlFocusRequest((n) => n + 1);
          return { ok: true };
        case 'dmxMonitor':
          setShowControlOpen(false);
          clearPhoneCompetitors('dmx');
          setDmxDrawerOpen(true);
          setDmxFocusRequest((n) => n + 1);
          return { ok: true };
        case 'preflight':
          clearPhoneCompetitors();
          setPreflightOpen(true);
          setPreflightFocusRequest((n) => n + 1);
          return { ok: true };
        case 'paperwork':
          clearPhoneCompetitors();
          setCostInitialTab('paperwork');
          setCostModalOpen(true);
          return { ok: true };
      }
    };

    if (!preloader) return commitLaunch();

    const launchToken = ++helpLaunchEpochRef.current;
    const startSession = sessionEpochRef.current;
    const startDocEpoch = apcDocumentEpoch.current;
    return preloader().then(
      () => {
        if (launchToken !== helpLaunchEpochRef.current
          || startSession !== sessionEpochRef.current
          || startDocEpoch !== apcDocumentEpoch.current
          || !helpOpenRef.current) {
          return { ok: false };
        }
        return commitLaunch();
      },
      () => {
        if (launchToken !== helpLaunchEpochRef.current || !helpOpenRef.current) {
          return { ok: false };
        }
        return { ok: false, reason: 'Could not load that panel right now. Try again.' };
      },
    );
  };

  const outputBadge = (
    <LiveDmxBadge
      banner={liveDmx.banner}
      busy={liveDmx.busy}
      hasCatalogFixtures={hasCatalogFixtures(rig)}
      hasSimulationOnly={summarizePhysicalDrive(rig, fixtureSpecs).hasSimulationOnly}
      preflightLabel={preflightReport?.badgeLabel}
      preflightStatus={preflightReport?.overallStatus}
      liveViolationMessage={liveSafetyViolation}
      onOpenPreflight={() => {
        if (guardPro()) return;
        if (helpOpenRef.current) {
          helpLaunchEpochRef.current += 1;
          setHelpOpen(false);
        }
        setStartPanelOpen(false);
        setLdiSplashOpen(false);
        if (rigSheetStatus) setRigDrawer('closed');
        setCinemaMode(false);
        setPreflightOpen(true);
        setPreflightFocusRequest((n) => n + 1);
      }}
      onStop={() => {
        clearAllBumps();
        void liveDmx.disable();
      }}
      onDismissNotice={liveDmx.dismissStoppedNotice}
      onOpenOutput={() => {
        if (guardPro()) return;
        if (helpOpenRef.current) {
          helpLaunchEpochRef.current += 1;
          setHelpOpen(false);
        }
        setStartPanelOpen(false);
        setLdiSplashOpen(false);
        if (rigSheetStatus) setRigDrawer('closed');
        setCinemaMode(false);
        setDmxPane('dmx');
        setDmxDrawerOpen(true);
        setDmxFocusRequest((n) => n + 1);
      }}
    />
  );
  const showSessionProblemBanner = !viewerMode && (sessionStatus === 'conflict' || sessionStatus === 'failed');
  const toastStatus = (toasts.length > 0 || recoverableTake || recoverableSession || showSessionProblemBanner) && (
    <div className="stage-top-center z-[39] flex flex-col items-center gap-1.5 pointer-events-none">
      {toasts.length > 0 && (
        <div role="status" aria-live="polite" data-testid="toast-queue" className="flex flex-col items-center gap-1">
          {toasts.map(item => (
            <div
              key={item.id}
              data-testid="toast-item"
              className={`glass-panel px-4 py-1.5 rounded-full text-xs font-mono-tech text-cyan-200 border-cyan-400/50 shadow-lg flex items-center gap-2 ${item.action ? 'pointer-events-auto' : 'pointer-events-none'}`}
            >
              <span>{item.message}</span>
              {item.action && (
                <button
                  type="button"
                  onClick={item.action.onClick}
                  className="px-2 py-0.5 rounded bg-cyan-500/25 border border-cyan-300/60 text-cyan-100 hover:bg-cyan-500/40 cursor-pointer"
                >
                  {item.action.label}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {showSessionProblemBanner && (
        <div
          role="alert"
          data-testid="session-recovery-alert"
          className="glass-panel px-3.5 py-1.5 rounded-full text-xs font-mono-tech text-rose-100 border-rose-400/50 shadow-lg flex items-center gap-2 pointer-events-auto"
        >
          <span>{sessionStatusMsg ?? (sessionStatus === 'conflict' ? 'Another tab updated local session recovery.' : 'Local session recovery failed.')}</span>
          <button
            type="button"
            onClick={() => { void saveSessionCheckpointNow(sessionStatus === 'conflict'); }}
            className="px-2 py-0.5 rounded bg-rose-500/25 border border-rose-300/60 text-rose-100 hover:bg-rose-500/40 cursor-pointer"
          >
            {sessionStatus === 'conflict' ? 'Overwrite checkpoint' : 'Retry'}
          </button>
          <button
            type="button"
            onClick={() => setFilesOpen(true)}
            className="px-2 py-0.5 rounded bg-white/10 border border-white/25 text-zinc-100 hover:bg-white/20 cursor-pointer"
          >
            Save file
          </button>
          <button
            type="button"
            onClick={() => { setSessionStatus('idle'); setSessionStatusMsg(null); }}
            className="px-2 py-0.5 rounded bg-white/5 border border-white/20 text-zinc-300 hover:bg-white/15 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {recoverableSession && !viewerMode && timeline.mode === 'idle' && (
        <div
          role="region"
          aria-label="Recovered session available"
          data-testid="session-recovery-banner"
          className="glass-panel px-3.5 py-1.5 rounded-full text-xs font-mono-tech text-cyan-100 border-cyan-400/50 shadow-lg flex items-center gap-2 pointer-events-auto"
        >
          <span>
            Recovered unsaved session ({recoverableSession.rigName} · {recoverableSession.cueCount} cues)
          </span>
          <button
            type="button"
            onClick={handleRestoreRecoveredSession}
            className="px-2 py-0.5 rounded bg-cyan-500/25 border border-cyan-300/60 text-cyan-100 hover:bg-cyan-500/40 cursor-pointer"
          >
            Restore session
          </button>
          <button
            type="button"
            onClick={handleDismissRecoveredSession}
            className="px-2 py-0.5 rounded bg-white/5 border border-white/20 text-zinc-300 hover:bg-white/15 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {recoverableTake && !viewerMode && timeline.mode === 'idle' && (
        <div
          role="region"
          aria-label="Recovered take available"
          data-testid="take-recovery-banner"
          className="glass-panel px-3.5 py-1.5 rounded-full text-xs font-mono-tech text-amber-100 border-amber-400/50 shadow-lg flex items-center gap-2 pointer-events-auto"
        >
          <span>{recoverableTake.isDraft ? 'Recovered unsaved recording draft' : 'Recovered unsaved take'}</span>
          <button
            type="button"
            onClick={() => { void handleRestoreRecoveredTake(); }}
            className="px-2 py-0.5 rounded bg-amber-500/25 border border-amber-300/60 text-amber-100 hover:bg-amber-500/40 cursor-pointer"
          >
            Restore take
          </button>
          <button
            type="button"
            onClick={handleDismissRecoveredTake}
            className="px-2 py-0.5 rounded bg-white/5 border border-white/20 text-zinc-300 hover:bg-white/15 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
  const frameLinkedView = () => {
    if (workspaceLayout === 'plan') flushSync(() => setNarrowPane('stage'));
    const engine = engineRef.current;
    if (engine && !engine.frameSelection()) engine.frameStage();
  };
  const layerViewportMenu = (studioStage?.organization || shownDensity === 'full' || viewerMode || overlayMode !== 'off') && (
    <LayerViewportMenu active={overlayMode !== 'off'}>
      <ErrorBoundary label="Colour overlay" onReset={() => (viewerMode ? setViewerOverlayMode : setDeskOverlayMode)('off')}>
        <ViewportStageOverlay rig={rig} stage={studioStage} view={layerView} engineRef={engineRef}
          onView={setLocalLayerView} readOnly={viewerMode}
          showMarkers={workspaceLayout !== 'plan'}
          mode={overlayMode} onMode={viewerMode ? setViewerOverlayMode : setDeskOverlayMode} />
      </ErrorBoundary>
    </LayerViewportMenu>
  );
  const changeRigFromBuilder = (
    next: RigConfig,
    replacing?: boolean,
    modelChange?: { podId?: string; groupId: string },
    gesture?: symbol,
    clearShowcase = false,
    onReplacedLook?: () => void,
  ): boolean => {
    if (!capabilitiesRef.current.edit) return false;
    if (replacing && (!confirmDiscardStage(deskSnapshotRef.current) || !restoreStageFromConcert())) return false;
    const current = rigRef.current;
    if (!replacing && !checkLayerEdit(next, nativeStage.current)) return false;
    const crowdError = !replacing && crowdLayoutResizeError(current, next, crowdRef.current);
    if (crowdError) {
      showToast(crowdError);
      return false;
    }
    applyDocumentEdit('Rig or patch changed', () => {
      if (modelChange) {
        interchangeRef.current = pruneInterchangeFixtureSpecs(interchangeRef.current, modelChange.podId, modelChange.groupId);
      }
      if (replacing) {
        updatePresetCues(current, next);
        const stock = isPristinePreset(next);
        const showcase = stock && isSignalTower(next);
        installStage(showcase ? structuredClone(SIGNAL_TOWER_STAGE) : undefined, next);
        if (showcase) {
          takeDesk();
          activeCueIdRef.current = null;
          setActiveCueId(null);
          setFollow(null);
          const look = presetLook(next);
          look.bpm = audioEngineRef.current?.getActiveDemoTrackMap()?.bpm ?? look.bpm;
          editDeskLook(() => look);
          setScreen(NO_SCREEN);
        } else if ((stock || clearShowcase) && isSignalTower(current)) {
          clearShowcaseLookDefaults();
        }
        installCrowd();
        installCableBook(undefined);
        clearRigInterchange();
      }
      applyRig(next, replacing && !isPristinePreset(next), replacing ? (isPristinePreset(next) ? 'preset' : 'replace') : 'edit');
      if (onReplacedLook) {
        const previousScope = replacementWakeScope.current;
        if (replacing && rigRef.current !== current && engineRef.current?.getControlLoopHealth().standby) {
          // The replacement look can request a preview before the passive rig rebuild.
          replacementWakeScope.current = current;
        }
        try {
          onReplacedLook();
        } finally {
          replacementWakeScope.current = previousScope;
        }
      }
    }, { replaceLook: replacing || Boolean(onReplacedLook), gesture });
    return true;
  };
  const patchDeskState = (patch: Partial<ShowState>, opts?: { keepDirector?: boolean }) => {
    if (!capabilitiesRef.current.edit) return;
    if (patch.beamIntensity !== undefined) apcLevelHolds.current.commit('beamIntensity');
    if (patch.washIntensity !== undefined) apcLevelHolds.current.commit('washIntensity');
    if (patch.movementSpeed !== undefined) apcLevelHolds.current.commit('movementSpeed');
    if (patch.beamZoom !== undefined) apcLevelHolds.current.commit('beamZoom');
    if (opts?.keepDirector && autoDirRef.current && isEasyStageRig(rigRef.current)) {
      editDeskLook((s) => applyDeskPatch(s, patch));
      return;
    }
    if (showcaseOpeningBlack() || Object.keys(patch).some(key => key !== 'masterDimmer' && key !== 'bloomStrength')) takeDesk();
    else { previewRig(); setCueModified(true); }
    editDeskLook((s) => applyDeskPatch(s, patch));
  };
  const patchDeskAtmo = (patch: Partial<ShowState['atmo']>, opts?: { keepDirector?: boolean }) => {
    if (!capabilitiesRef.current.edit) return;
    if (patch.hazeLevel !== undefined) apcLevelHolds.current.commit('haze');
    if (opts?.keepDirector && autoDirRef.current && isEasyStageRig(rigRef.current)) {
      editDeskLook((s) => ({ ...s, atmo: { ...s.atmo, ...patch } }));
      return;
    }
    takeDesk();
    editDeskLook((s) => ({ ...s, atmo: { ...s.atmo, ...patch } }));
  };
  const openEasyBuild = () => {
    setEasyBuildStartInPicker(buildLabelRef.current === 'Change stage');
    updateBuildLabel('Build');
    setCinemaMode(false);
    setViewMode('perspective');
    setEasyBuildOpen(true);
  };
  const openEasyBuildFromStart = () => {
    dismissStartPanel();
    openEasyBuild();
  };
  const makeMyVersionBusyRef = useRef(false);
  const makeMyVersion = (index: number) => {
    const act = DETROIT_CONCERT_ACTS[index];
    if (!act || makeMyVersionBusyRef.current) return;
    makeMyVersionBusyRef.current = true;
    void import('./data/actRecipes')
      .then(({ buildActVersion }) => {
        const v = buildActVersion(act.id);
        if (!v) return;
        const ok = changeRigFromBuilder(v.rig, true, undefined, undefined, true, () => {
          patchDeskState(v.look);
          patchDeskAtmo({ hazeLevel: v.haze });
          patchDeskLed(v.led, { keepDirector: true });
        });
        if (!ok) return;
        setCinemaMode(false);
        setViewMode('perspective');
        setEasyBuildOpen(true);
        showToast(`Your version of Act ${act.actNumber}. Change anything you like.`);
      })
      .catch(() => showToast('Could not load the act template.'))
      .finally(() => {
        makeMyVersionBusyRef.current = false;
      });
  };
  const applyEasyLook = (patches: EasyLookPatches): boolean => {
    if (!capabilitiesRef.current.edit || deskSnapshotRef.current) return false;
    const before = readAuthoredDocument(undefined, true);
    patchDeskState(patches.state);
    patchDeskAtmo(patches.atmo);
    if (Object.keys(patches.led).length > 0 && !liveWallStream.current) patchDeskLed(patches.led);
    engineRef.current?.setShowState(showStateRef.current);
    recordDirectDocumentHistory(before, readAuthoredDocument(undefined, true));
    return true;
  };
  const patchDeskLed = (patch: Partial<ShowState['led']>, opts?: { keepDirector?: boolean }) => {
    if (!capabilitiesRef.current.edit) return;
    if (patch.brightness !== undefined) apcLevelHolds.current.commit('wall');
    if (!opts?.keepDirector) takeDesk();
    else if (!autoDirRef.current) setCueModified(true);
    if (patch.visualMode !== undefined) stopLiveWallRef.current();
    editDeskLook(s => ({
      ...s,
      led: { ...s.led, ...patch,
        ...(patch.enabled && patch.brightness === undefined && s.led.brightness < 0.05 ? { brightness: 0.63 } : {}),
      },
    }));
  };
  const applySharedBuild = React.useEffectEvent((shared: { rig: RigConfig; look: Partial<ShowState>; haze: number; led: Partial<ShowState['led']> | null }, openedMsg: string) => {
    if (
      !appMountedRef.current
      || viewerModeRef.current
      || !capabilitiesRef.current.edit
      || deskSnapshotRef.current
      || concertActIndexRef.current !== null
    ) {
      return;
    }
    const ok = changeRigFromBuilder(shared.rig, true, undefined, undefined, true, () => {
      patchDeskState(shared.look);
      patchDeskAtmo({ hazeLevel: shared.haze });
      if (shared.led) patchDeskLed(shared.led);
    });
    if (!ok) return;
    closeEasyBuild();
    setDesignerRig(null);
    setStartPanelOpen(false);
    setCinemaMode(true);
    updateBuildLabel('Remix');
    showToast(openedMsg);
  });
  const openSharedBuild = React.useEffectEvent(async (raw: string) => {
    try {
      const m = await import('./data/easyShare');
      const shared = m.prepareSharedBuild(raw);
      if (
        !appMountedRef.current
        || viewerModeRef.current
        || !capabilitiesRef.current.edit
        || deskSnapshotRef.current
        || concertActIndexRef.current !== null
      ) {
        return;
      }
      if (isPristinePreset(rigRef.current)) {
        applySharedBuild(shared, m.SHARED_OPENED_MSG);
      } else {
        showToast(
          m.SHARED_CONFIRM_MSG,
          { label: m.SHARED_CONFIRM_LABEL, onClick: () => applySharedBuild(shared, m.SHARED_OPENED_MSG) },
          60000,
        );
      }
    } catch (error) {
      if (appMountedRef.current) showToast(error instanceof Error ? error.message : 'Could not open link.');
    }
  });
  useEffect(() => {
    const s = window.location.search;
    const params = new URLSearchParams(s);
    if (!params.has('build')) return;
    const raw = params.get('build') ?? '';
    stripUrlParams('build');
    if (viewerModeRef.current || !capabilitiesRef.current.edit || parseConcertUrlParams(s).showId === DETROIT_CONCERT_ID) return;
    void openSharedBuild(raw);
  }, []);
  return (
    <CapabilitiesProvider value={capabilities}>
    <main data-phone={phone} data-apc-desk={apcDeskOpen} data-cinema={cinemaMode} data-viewer={viewerMode} data-demo-blackout={demoOpeningBlack} data-file-dirty={fileDirty} data-session-recovery={sessionStatus} className="stage-workstation relative w-screen h-screen bg-black overflow-hidden">
      <div className="linked-workspace" data-layout={workspaceLayout}>
        {linkedWorkspaceActive && linkedViewportWidth < LINKED_SPLIT_MIN_WIDTH && (
          <div className="linked-pane-switch" role="group" aria-label="Linked workspace pane">
            <button type="button" className="transport-btn" aria-pressed={narrowPane === 'stage'} onClick={() => setNarrowPane('stage')}>3D Stage</button>
            <button type="button" className="transport-btn" aria-pressed={narrowPane === 'plan'} onClick={() => setNarrowPane('plan')}>2D Plan</button>
          </div>
        )}
        <div className="linked-workspace-views">
          <div ref={viewportRef} hidden={workspaceLayout === 'plan'} className="stage-viewport w-full h-full cursor-grab active:cursor-grabbing"
            onPointerDownCapture={event => {
              const engine = engineRef.current;
              if (engine?.isGizmoPointerActive()) {
                viewportPress.current = null;
                return;
              }
              if (
                linkedWorkspaceActive && moveFixture3D && capabilitiesRef.current.edit &&
                linkedSelection?.fixture && !linkedSelection.locked &&
                event.isPrimary && event.button === 0 && engine
              ) {
                const hit = engine.pickLinkedSelection(event.clientX, event.clientY, 'fixtures');
                if (hit && linkedSelectionKey(hit) === linkedKey) {
                  if (engine.beginFixtureDrag3D(linkedSelection.fixture.unitId, linkedSelection.fixture.position.y)) {
                    fixtureDrag3DRef.current = {
                      pointerId: event.pointerId,
                      startX: event.clientX,
                      startY: event.clientY,
                      moved: false,
                      unit: linkedSelection.fixture,
                      lastPose: null,
                    };
                    viewportPress.current = null;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    event.stopPropagation();
                    return;
                  }
                }
              }
              viewportPress.current = (linkedWorkspaceActive || luxActive) && event.isPrimary && event.button === 0
                ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY } : null;
            }}
            onPointerMoveCapture={event => {
              const activeDrag = fixtureDrag3DRef.current;
              if (activeDrag && activeDrag.pointerId === event.pointerId) {
                event.stopPropagation();
                if (!activeDrag.moved && Math.hypot(event.clientX - activeDrag.startX, event.clientY - activeDrag.startY) <= 5) {
                  return;
                }
                activeDrag.moved = true;
                const pose = engineRef.current?.previewFixtureDrag3D(
                  event.clientX,
                  event.clientY,
                  rigRef.current,
                  activeDrag.unit,
                  0.1,
                );
                if (pose) activeDrag.lastPose = pose;
                return;
              }
              const press = viewportPress.current;
              if (press?.pointerId === event.pointerId && Math.hypot(press.x - event.clientX, press.y - event.clientY) > 5) viewportPress.current = null;
            }}
            onPointerCancelCapture={event => {
              viewportPress.current = null;
              engineRef.current?.cancelTransformGizmo(false);
              if (fixtureDrag3DRef.current?.pointerId === event.pointerId) {
                fixtureDrag3DRef.current = null;
                engineRef.current?.endFixtureDrag3D(true);
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onLostPointerCapture={event => {
              if (fixtureDrag3DRef.current?.pointerId === event.pointerId) {
                fixtureDrag3DRef.current = null;
                engineRef.current?.endFixtureDrag3D(true);
              }
            }}
            onPointerUpCapture={event => {
              if (engineRef.current?.isGizmoPointerActive()) {
                viewportPress.current = null;
                return;
              }
              const activeDrag = fixtureDrag3DRef.current;
              if (activeDrag && activeDrag.pointerId === event.pointerId) {
                fixtureDrag3DRef.current = null;
                event.stopPropagation();
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                const commitPose = activeDrag.moved ? activeDrag.lastPose : null;
                if (commitPose && capabilitiesRef.current.edit) {
                  try {
                    const selKey = fixtureSelectionKey(activeDrag.unit);
                    const nextRig = commitDraggedFixturePose(
                      rigRef.current,
                      activeDrag.unit,
                      commitPose,
                      interchangeRef.current?.mvr?.uuids?.[selKey],
                    );
                    const movedUnit = findFixtureBySelectionKey(placeFixtures(nextRig), selKey);
                    engineRef.current?.endFixtureDrag3D(false);
                    applyDocumentEdit('Fixture position changed', () => {
                      applyRig(nextRig, true, localDesignMode.current === 'preset' ? 'replace' : 'edit', true);
                      previewRig();
                    });
                    if (movedUnit) setLinkedTarget(linkedFixtureTarget(movedUnit));
                  } catch (error) {
                    engineRef.current?.endFixtureDrag3D(true);
                    showToast(error instanceof Error ? error.message : 'Could not move fixture to that position.');
                  }
                } else {
                  engineRef.current?.endFixtureDrag3D(true);
                }
                return;
              }
              const press = viewportPress.current;
              viewportPress.current = null;
              if (press?.pointerId !== event.pointerId || Math.hypot(press.x - event.clientX, press.y - event.clientY) > 5) return;
              const engine = engineRef.current;
              if (linkedWorkspaceActive) setLinkedTarget(engine?.pickLinkedSelection(event.clientX, event.clientY, selectionFilter) ?? null);
              if (luxActive) setLuxCell(engine?.pickLuxCell(event.clientX, event.clientY) ?? null);
            }}>
            {luxActive && (
              <ErrorBoundary label="Lux overlay" onReset={() => setLuxEnabled(false)} {...recoveryExports}>
                <LuxOverlayLegend store={live.lux} phone={luxPhone} cell={luxCell} />
              </ErrorBoundary>
            )}
            {!viewerMode && !designerRig && (studioStage?.av?.projectors?.length || studioStage?.av?.videoMappings?.length) ? (
              <button type="button" className="av-out-btn" data-testid="studio-av-output-preview-btn"
                onClick={(e) => { e.stopPropagation(); setAvOutputPreview({ stage: studioStage }); }}>
                Mapped Output Preview
              </button>
            ) : null}
            {!viewerMode && !designerRig && (studioStage?.av?.pixelMaps?.length ?? 0) > 0 ? (
              <button type="button" className="av-out-btn" data-testid="studio-av-pixel-map-preview-btn"
                style={{ bottom: (studioStage?.av?.projectors?.length || studioStage?.av?.videoMappings?.length) ? '50px' : undefined }}
                onClick={(e) => { e.stopPropagation(); setAvPixelMapPreview({}); }}>
                Pixel-Map Preview
              </button>
            ) : null}
            {!viewerMode && (studioStage?.av?.videoMappings?.length ?? 0) > 0 ? (
              <ErrorBoundary
                label="AV live capture"
                fallback={null}
                onError={() => showToast('Live capture module could not load.')}
              >
                <AvLiveCaptureDock
                  stage={studioStage}
                  mainWallEnabled={rig.ledWall.enabled}
                  canEdit={() => capabilitiesRef.current.edit && !viewerModeRef.current}
                  ensureAvHost={() => engineRef.current ? engineRef.current.ensureAvHost() : Promise.resolve(null)}
                  onClaimMainWall={() => { stopLiveWallRef.current(); }}
                  onStatus={showToast}
                  onRegisterManager={registerAvLiveManager}
                  onActiveCountChange={setAvLiveActiveCount}
                  hidden={Boolean(designerRig)}
                />
              </ErrorBoundary>
            ) : null}
            {!viewerMode && !captureRecordingActive && cameraPipShotId && (() => {
              const pipShot = cameraShots.find((s) => s.id === cameraPipShotId);
              if (!pipShot) return null;
              return (
                <div className="av-pip-hud" data-testid="camera-pip-hud">
                  <span>PiP · {pipShot.name} ({pipShot.focalLengthMm ? `${pipShot.focalLengthMm}mm · ` : ''}{pipShot.fov.toFixed(1)}°)</span>
                  <button type="button" aria-label="Close PiP preview" onClick={() => setCameraPipShotId(null)}>×</button>
                </div>
              );
            })()}
          </div>
          {workspaceLayout !== 'stage' && <div className="linked-workspace-plan">
            <ErrorBoundary label="Linked plan pane" onReset={() => setLinkedEnabled(false)} {...recoveryExports}>
              <LinkedPlanPane
                objects={linkedObjects}
                rig={rig} stage={studioStage}
                overlayMode={overlayMode}
                selected={linkedSelection?.target ?? null}
                filter={selectionFilter}
                onFilterChange={setSelectionFilter}
                onSelect={setLinkedTarget}
                cameraShots={cameraShots}
                showCameraFrustums={!viewerMode && cameraFrustumsVisible}
                activeCameraShotId={cameraPipShotId ?? directorStatus.activeShotId}
              />
            </ErrorBoundary>
          </div>}
        </div>
        {linkedWorkspaceActive && <div className="linked-workspace-inspector">
          <ErrorBoundary label="Linked selection inspector" onReset={() => setLinkedEnabled(false)} {...recoveryExports}>
            <LinkedSelectionInspector
              selection={linkedSelection}
              selectionFilter={selectionFilter}
              onFilterChange={setSelectionFilter}
              showFilterBar={workspaceLayout === 'stage'}
              moveFixtureActive={moveFixture3D}
              onToggleMoveFixture={() => {
                setGizmoMode(null);
                setMoveFixture3D(prev => !prev);
              }}
              gizmoMode={gizmoMode}
              gizmoCaps={gizmoBlocked
                ? {
                  supported: false,
                  translate: false,
                  rotate: false,
                  axes: { x: false, y: false, z: false },
                  reason: '3D transform gizmo is disabled while live output, VR, timeline, or Stage Designer is active.',
                }
                : selectedGizmoCaps}
              onSelectGizmoMode={(next) => {
                if (next) setMoveFixture3D(false);
                setGizmoMode(next);
              }}
              onEdit={target => {
                if (guardPro()) return;
                setDesignerLinkedTarget(target);
                setDesignerRig(rig);
              }}
            />
          </ErrorBoundary>
        </div>}
      </div>
      {!hasPreviewedRig && linkedDesk && !linkedEnabled && !luxActive && viewMode === 'perspective' && !section.enabled && isSignalTower(rig) &&
        audioDiscrete.source === 'none' && expectedMusic.current.kind === 'none' && !demoTrackLoading && (
          <p className="showcase-ready">Signal Tower is ready. Select <strong>Play demo</strong> to start.</p>
        )}
      <ShowOverlay
        audioStore={live.audio}
        controller={controller}
        cinema={cinemaMode}
        showControllerGuide={capabilities.controllers && !easyBuildOpen}
        navHint={!viewerMode && !navHintDismissed && !phone && !easyBuildOpen && !isMeasureOverlayActive(measureOptions) ? {
          onFitStage: frameLinkedView,
          onOpenShortcuts: () => setShortcutsOpen(true),
          onDismiss: dismissNavHint,
        } : undefined}
        concertNav={concertActIndex !== null && !viewerMode ? {
          activeActIndex: concertActIndex,
          loading: demoTrackLoading,
          canLeave: capabilities.edit,
          leaveDisabled: timeline.mode !== 'idle' || Boolean(designerRig),
          vrBaseUrl: import.meta.env.BASE_URL,
          onSelectAct: (index) => void startConcertAct(index, false, true),
          onLeaveConcert: exitConcert,
          onMakeMyVersion: makeMyVersion,
        } : undefined}
      />
      {cinemaMode && !viewerMode && (
        <ErrorBoundary label="Watch view" fallback={null}>
          <WatchView playing={audioDiscrete.playing} />
        </ErrorBoundary>
      )}
      {showApc && <ApcPerformance open={apcDeskOpen} phone={phone} hideIdleLink={easyBuildOpen}
        showName={isSignalTower(rig) ? 'Signal Tower' : 'Deep House'}
        look={showState} rig={apcRig} cues={cues} cueId={apcCueId} midi={apcMidi} stopped={apcStopped} desk={apcDesk}
        blackout={operatorBlackout}
        focusRequest={apcFocusRequest}
        spotlight={<PreviewSpotlight engineRef={engineRef} stageRef={viewportRef} revokeRef={spotlightRevoke}
          rig={rig} allowed={apcEligible && !webglContextLost} current={() => apcScope(apcRenderEpoch)} />}
        available={action => apcEligible && apcAvailable(action)}
        send={action => { if (dispatchApc(action, apcRenderEpoch, 'screen')) apcMidi.rearm(); }}
        toggle={() => {
          // The first press brings the desk into use. After that the button only shows or hides its panel.
          if (!apcOpenRef.current) { apcOpenRef.current = true; setApcOpen(true); setApcPanel(true); return; }
          if (apcPanel) spotlightRevoke.current();
          setApcPanel(!apcPanel);
        }} />}

      {viewerMode ? (
        <PitchViewer
          showName={rig.name}
          fixtureCount={counts.fixtures}
          laserCount={counts.lasers}
          fpsStore={live.fps}
          audioStore={live.audio}
          blackout={showState.blackout}
          activeCamera={activeCamera}
          cinemaMode={cinemaMode}
          cues={cues}
          activeCueId={activeCueId}
          follow={follow}
          stage={studioStage}
          layerMenu={layerViewportMenu}
          mainScreen={media.screen}
          missingMedia={missing}
          take={{
            mode: timeline.mode,
            timeMs: timeline.timeMs,
            durationMs: takeDurationMs,
            hasTake,
            canResume: timeline.canResume,
            cues: takeCues,
            play: playTake,
            resume: resumeTake,
            pause: pauseTake,
            seek: seekTake,
            stop: stopTake,
          }}
          onSelectCamera={handleCamera}
          onToggleCinemaMode={toggleCinemaMode}
          onTogglePlayback={handleViewerTogglePlayback}
          onGo={() => { if (timeline.mode !== 'playing' && nextCue) triggerCue(nextCue); }}
          onBack={() => { if (timeline.mode !== 'playing' && previousCue) triggerCue(previousCue); }}
          onTriggerCue={(cue) => {
            if (timeline.mode === 'playing') return;
            triggerCue(cue);
            showToast(`Cue: ${cue.name}`);
          }}
          onHoldFollow={() => setFollow('held')}
          onOpenShow={(f) => openViewerPayload(f).then(() => {})}
          onRelinkMedia={onRelink}
          onError={showToast}
          onExitViewer={exitViewer}
          displaySettings={{
            settings: renderSettings,
            detailedHumanDisplay,
            onChangeSettings: updateRenderSettings,
            fullRateOptIn: fullRateStrobeOptIn,
            effectiveFullRate: effectiveFullRateStrobe,
            prefersReducedMotion,
            viewerMode: true,
            showWebXrSetting: false,
            effectiveReducedEffects: effectiveLookOutput.reducedEffects,
            reducedEffectsReason: effectiveLookOutput.reducedReason,
            onSetFullRateOptIn: setFullRateStrobeOptIn,
            crowdCastMode,
            onChangeCrowdCastMode: handleChangeCrowdCastMode,
            qualityPreset: qualityState.preset,
            effectiveQualityPreset: resolvedQuality.effectivePreset,
            cinematicFlags: resolvedQuality.cinematic,
            renderTier,
            showBalancedOffer: false,
            onSelectQualityPreset: (preset) => handleSelectQualityPreset(preset, false),
            getDisplayDiagnostics,
            onFlushDesktopDiagnostics: flushDesktopDiagnosticsSnapshot,
          }}
        />
      ) : (
      <>
      {/* Top Transport, Audio, Cameras & Tools Bar */}
      <TopBar
        onUndo={undoHandler}
        onRedo={redoHandler}
        fpsStore={live.fps}
        fixtureCount={counts.fixtures}
        laserCount={counts.lasers}
        audioStore={live.audio}
        getLinkedMusic={readMusic}
        getTrackDuration={() => audioEngineRef.current?.trackDuration() ?? 0}
        onSeekTrack={handleTopBarSeekTrack}
        getSongTimeline={() => audioEngineRef.current?.getSongTimeline() ?? null}
        onSetPartMood={setSongPartMood}
        volume={volume}
        bpm={showState.bpm}
        tempo={tempoProps}
        showcase={isSignalTower(rig)}
        openingBar={demoOpeningBlack ? audioDiscrete.openingBar : undefined}
        openingTotalBars={demoOpeningBlack ? audioDiscrete.openingTotalBars : undefined}
        openingBeforeDownbeat={demoOpeningBlack ? audioDiscrete.openingBeforeDownbeat : undefined}
        blackout={effectiveBlackout}
        operatorBlackout={operatorBlackout}
        onOperatorBlackout={capabilities.edit ? () => applyOperatorBlackout() : undefined}
        autoDirector={showState.autoDirector}
        audioReactive={showState.audioReactive}
        activeCamera={activeCamera}
        rigDrawerOpen={rigDrawerOpen}
        dmxDrawerOpen={dmxDrawerOpen}
        psnPanelOpen={dmxDrawerOpen && dmxPane === 'psn'}
        showControlOpen={showControlOpen}
        clockMode={showControl.clockMode}
        costModalOpen={costModalOpen}
        oneNightCostLabel={oneNightCostLabel}
        cinemaMode={cinemaMode}
        measureEnabled={isMeasureOverlayActive(measureOptions)}
        preflightLabel={preflightReport?.badgeLabel}
        preflightStatus={preflightReport?.overallStatus}
        availableDemoTrackTitle={availableDemoTrack?.map.title ?? null}
        demoTrackSectionCount={
          concertActIndex !== null
            ? getConcertAct(concertActIndex).sections.length
            : availableDemoTrack?.map.sections.length ?? 0
        }
        demoTrackLoading={demoTrackLoading}
        demoTrackProgress={demoTrackProgress}
        concert={capabilities.edit ? {
          activeActIndex: concertActIndex,
          autoAdvance: concertAutoAdvance,
          loading: demoTrackLoading,
          onStartAct: (index) => void startConcertAct(index),
          onToggleAutoAdvance: () => setConcertAutoAdvance(v => !v),
          onExitConcert: exitConcert,
        } : undefined}
        recordedTake={hasTake && takeDurationMs > 0 ? {
          durationMs: takeDurationMs,
          eventCount: timeline.timeline?.events.length ?? 0,
          playing: timeline.mode === 'playing',
          recording: timeline.mode === 'recording',
          canPlay: showControl.clockMode === 'master',
          onPlay: () => {
            if (timeline.mode === 'playing') pauseTake();
            else if (timeline.canResume) resumeTake();
            else playTake();
          },
          onPlayInVr: () => { void handleWalkInVr({ preferRecordedTake: true }); },
        } : undefined}
        onNavigateVrLink={handleNavigateVrLink}
        takeTransport={{
          targeted: playbackTarget === 'take' && hasTake && takeDurationMs > 0 && showControl.clockMode === 'master' && (timeline.mode === 'playing' || timeline.canResume),
          playing: timeline.mode === 'playing',
          canResume: timeline.canResume,
        }}
        onTogglePlay={handlePrimaryTogglePlay}
        onStartDemo={startDemo}
        onStartDemoTrack={() => void startDemoTrack(false)}
        onJumpDemoSection={handleJumpDemoSection}
        layerMenu={layerViewportMenu}
        linkedViews={linkedDesk && (proAllowed || linkedEnabled || luxEnabled || viewMode !== 'perspective' || section.enabled) && <LinkedViewsBar mode={viewMode} section={section} sectionRange={sectionRange} linked={linkedEnabled} luxEnabled={luxEnabled}
          onMode={mode => {
        if (mode !== 'perspective') cameraDirectorRef.current?.onManualOrbit();
        setViewMode(mode);
        setNarrowPane('stage');
      }}
          onSection={next => setSections(value => ({ ...value, [viewMode]: next }))}
          onToggleLinked={() => {
            if (linkedEnabled) setLinkedTarget(null);
            setLinkedEnabled(!linkedEnabled);
            setNarrowPane('stage');
          }}
          onToggleLux={() => {
            if (luxEnabled) engineRef.current?.setLuxOverlayEnabled(false);
            else setNarrowPane('stage');
            setLuxEnabled(!luxEnabled);
          }}
          onFrame={frameLinkedView} />}
        onDesignStage={() => setDesignerRig(rig)}
        onShowFiles={() => { setShowFilesFocusAction(undefined); setFilesOpen(true); }}
        onUploadAudio={handleUploadAudio}
        onToggleMic={handleToggleMic}
        onToggleSystemAudio={() => { void handleToggleSystemAudio(); }}
        onVolumeChange={(v) => {
          const clamped = Math.max(0, Math.min(1, v));
          const changed = Math.abs(volumeRef.current - clamped) > 1e-6;
          volumeRef.current = clamped;
          setVolume(clamped);
          audioEngineRef.current?.setVolume(clamped);
          if (changed) markSessionDirtyRef.current();
        }}
        onBpmChange={(nextBpm) => applyDeskBpm(nextBpm)}
        onToggleAutoDirector={toggleDirector}
        onToggleAudioReactive={() => {
          if (!capabilitiesRef.current.edit) return;
          const next = !showStateRef.current.audioReactive;
          setCueModified(true);
          editDeskLook((s) => (s.audioReactive === next ? s : { ...s, audioReactive: next }));
        }}
        onSelectCamera={handleCamera}
        onToggleRigDrawer={() => {
          if (phone || window.matchMedia('(max-width: 779px)').matches) {
            setDmxDrawerOpen(false);
            setShowControlOpen(false);
          }
          setRigDrawer(current => current === 'closed' ? 'rig' : 'closed');
        }}
        onToggleDmxDrawer={() => {
          setShowControlOpen(false);
          if (phone || window.matchMedia('(max-width: 779px)').matches) {
            setRigDrawer('closed');
          }
          setDmxPane('dmx');
          setDmxDrawerOpen(dmxPane === 'psn' || !dmxDrawerOpen);
        }}
        onTogglePsnPanel={psnInput.available ? () => {
          if (dmxDrawerOpen && dmxPane === 'psn') {
            setDmxDrawerOpen(false);
            return;
          }
          setShowControlOpen(false);
          if (phone || window.matchMedia('(max-width: 779px)').matches) setRigDrawer('closed');
          setCinemaMode(false);
          setDmxPane('psn');
          setDmxDrawerOpen(true);
        } : undefined}
        onToggleShowControl={() => {
          setDmxDrawerOpen(false);
          if (phone || window.matchMedia('(max-width: 779px)').matches) {
            setRigDrawer('closed');
          }
          setShowControlOpen((v) => !v);
        }}
        onToggleCostModal={() => { setCostInitialTab(undefined); setCostModalOpen((v) => !v); }}
        onToggleCinemaMode={toggleCinemaMode}
        onToggleMeasure={toggleMeasureOverlay}
        onOpenPreflight={() => setPreflightOpen(true)}
        helpOpen={helpOpen}
        onToggleHelp={toggleHelp}
        captureOpen={captureOpen}
        captureRecording={captureRecordingActive}
        onToggleCapture={() => {
          setCaptureStart(null);
          setCaptureOpen((v) => !v);
        }}
        audioOpenRequest={audioOpenRequest}
        uiDensity={shownDensity}
        proAllowed={proAllowed}
        onChangeUiDensity={handleChangeUiDensity}
        easyBuildOpen={easyBuildOpen}
        studioMode={easyBuildOpen || designerRig || linkedEnabled || rigDrawerOpen ? 'build' : 'light'}
        buildLabel={buildLabel}
        onOpenEasyBuild={openEasyBuild}
        onSelectLightMode={() => {
          setEasyBuildOpen(false);
          setDesignerRig(null);
          setCinemaMode(false);
          if (phone || window.matchMedia('(max-width: 779px)').matches) {
            setRigDrawer('closed');
            setDmxDrawerOpen(false);
            setShowControlOpen(false);
          }
          requestAnimationFrame(() => {
            document.querySelector<HTMLElement>('.stage-dock .desk-tab')?.focus();
          });
        }}
        onWalkInVr={() => { void handleWalkInVr(); }}
        displaySettings={{
          settings: renderSettings,
          detailedHumanDisplay,
          onChangeSettings: updateRenderSettings,
          fullRateOptIn: fullRateStrobeOptIn,
          effectiveFullRate: effectiveFullRateStrobe,
          prefersReducedMotion,
          viewerMode: false,
          showWebXrSetting: !window.stageforgeDesktop,
          effectiveReducedEffects: effectiveLookOutput.reducedEffects,
          reducedEffectsReason: effectiveLookOutput.reducedReason,
          calmLights,
          onChangeCalmLights: setCalmLights,
          onSetFullRateOptIn: (enabled: boolean) => {
            if (captureInterlockRef.current) return;
            setFullRateStrobeOptIn(enabled);
          },
          uiDensity: proAllowed ? uiDensity : undefined,
          onChangeUiDensity: proAllowed ? handleChangeUiDensity : undefined,
          crowdCastMode,
          onChangeCrowdCastMode: handleChangeCrowdCastMode,
          qualityPreset: qualityState.preset,
          effectiveQualityPreset: resolvedQuality.effectivePreset,
          cinematicFlags: resolvedQuality.cinematic,
          renderTier,
          showBalancedOffer,
          onSelectQualityPreset: (preset) => handleSelectQualityPreset(preset, true),
          onDismissBalancedOffer: handleDismissBalancedOffer,
          getDisplayDiagnostics,
          onFlushDesktopDiagnostics: flushDesktopDiagnosticsSnapshot,
          concertOptics: {
            state: concertOpticsState,
            onChange: handleChangeConcertOptics,
          },
        }}
      />

      {/* Live Status Toast & Blackout Pill */}
      {missing.length > 0 && <button type="button" className="media-relink-alert" onClick={() => setFilesOpen(true)}>
        {missing.length} missing media {missing.length === 1 ? 'file' : 'files'} · Relink
      </button>}
      {filesOpen && <ErrorBoundary label="Show files" onReset={closeShowFilesModal} {...recoveryExports}><ShowFiles name={rig.name} rigExportIssue={rigExportIssue} localDesign={localDesignControls} media={media} stage={studioStage} timeline={timeline.timeline} missing={missing} bundleAssets={activeBundleAssets.current} trajectoryAssets={fxRef.current.spectacle?.assets} onReplaceAsset={replaceAttachedAsset} cueNames={new Map(cues.map(c => [c.id, c.name]))}
        gdtf={proAllowed ? { rig, bindings: gdtfBindings, modes: gdtfModes, prepare: prepareGdtfAttachment, apply: applyGdtfPersonality } : undefined}
        lastMvrSummary={lastMvrReport ? {
          fileName: lastMvrReport.fileName,
          warnings: lastMvrReport.report.findings.filter(f => f.severity === 'warn').length,
          blocks: lastMvrReport.report.findings.filter(f => f.severity === 'block').length,
        } : undefined}
        onViewMvrReport={() => setViewingMvrReport(true)}
        onOpenMvrXchange={proAllowed && mvrXchange.available && deskExchangeAllowed() ? () => { closeShowFilesModal(); setMvrXchangeOpen(!remoteMvrRef.current); } : undefined}
        focusAction={showFilesFocusAction}
        recentFiles={window.stageforgeDesktop?.documentAction ? desktopRecentFiles : undefined}
        onOpenRecent={window.stageforgeDesktop?.documentAction ? async (recentId) => {
          const res = await window.stageforgeDesktop?.documentAction?.({ type: 'openRecent', recentId }) as { ok?: boolean; error?: string } | undefined;
          if (res && res.ok === false && res.error) throw new Error(res.error);
          return Boolean(res?.ok);
        } : undefined}
        onOpen={(input, label) => openFile(input, label)} onOpenInViewer={(source) => openViewerPayload(source)} onWalkInVr={handleWalkInVr} onExample={(name) => openExample(name)} onSave={saveDocument} onRelink={onRelink} onError={showToast} onClose={closeShowFilesModal}/></ErrorBoundary>}
      {mvrXchange.available && mvrXchangeOpen && !remoteMvr && <ErrorBoundary label="MVR-xchange" onReset={() => setMvrXchangeOpen(false)} {...recoveryExports}>
        <MvrXchangePanel exchange={mvrXchange} showId={mvrShowId} onOffer={offerRemoteMvr} onClose={() => setMvrXchangeOpen(false)} />
      </ErrorBoundary>}
      {mvrXchange.available && remoteMvr && <ErrorBoundary label="MVR-xchange Review" onReset={clearRemoteMvr} {...recoveryExports}>
        <MvrXchangeReviewHost key={remoteMvr.proposal.proposalId} proposal={remoteMvr.proposal} exchange={mvrXchange}
          stale={remoteMvr.proposal.showId !== mvrShowId || remoteMvr.proposal.localDocumentRevision !== mvrRevision.current}
          busy={timeline.mode !== 'idle'}
          onAccept={acceptRemoteMvr} onReject={() => { clearRemoteMvr(); setMvrXchangeOpen(true); }}
          onStop={() => { mvrXchange.stop(); setMvrXchangeOpen(true); }}
          onRefresh={async () => {
            clearRemoteMvr();
            setMvrXchangeOpen(true);
            await mvrXchange.request(remoteMvr.proposal);
          }} />
      </ErrorBoundary>}
      {pendingMvr && !filesOpen && <ErrorBoundary label="MVR import preflight" onReset={() => setPendingMvr(null)} {...recoveryExports}><MvrImportReportDialog
        key={pendingMvr.request}
        mode="preflight"
        fileName={pendingMvr.fileName}
        rigName={pendingMvr.result.rig.name}
        report={pendingMvr.result.report}
        onImport={() => { try { commitMvr(pendingMvr); } catch (error) { showToast(error instanceof Error ? error.message : 'Could not import this MVR.'); } }}
        onCancel={() => setPendingMvr(null)}/></ErrorBoundary>}
      {pendingLooseShow && !filesOpen && <ErrorBoundary label="Relink show assets" onReset={() => setPendingLooseShow(null)} {...recoveryExports}><LooseAssetRelink
        key={pendingLooseShow.request} name={pendingLooseShow.show.rig.name} entries={pendingLooseShow.entries}
        onOpen={files => finishLooseRelink(pendingLooseShow, files)}
        onCancel={() => { openRequestRef.current++; setPendingLooseShow(null); }}/></ErrorBoundary>}
      {viewingMvrReport && lastMvrReport && !pendingMvr && !filesOpen && <ErrorBoundary label="MVR import report" onReset={() => setViewingMvrReport(false)} {...recoveryExports}><MvrImportReportDialog
        mode="view"
        fileName={lastMvrReport.fileName}
        rigName={lastMvrReport.rigName}
        report={lastMvrReport.report}
        importedAt={lastMvrReport.importedAt}
        onClose={() => setViewingMvrReport(false)}/></ErrorBoundary>}
      {cueEditor && <ErrorBoundary label="Cue list editor" onReset={() => setCueEditor(false)} {...recoveryExports}><CueListEditor cues={cues} capture={() => ({ id: crypto.randomUUID(), name: 'New look',
        tag: 'USER', accent: showState.primaryColor, state: structuredClone(showState), screen: cueScreen() })}
        onApply={next => {
          if (!capabilitiesRef.current.edit) return;
          applyDocumentEdit('Cue list changed', () => {
            const index = next.findIndex(c => c.id === activeCueId);
            if (index < 0) { setActiveCueId(null); setCueModified(false); }
            if (index < 0 || !next[index + 1] || next[index].followSeconds !== cues[currentIndex]?.followSeconds) setFollow(null);
            installCues(next);
          });
        }}
        onClose={() => setCueEditor(false)}/></ErrorBoundary>}
      {/* Always-visible safety badge whenever live DMX output is enabled or stopped on heartbeat loss (including cinema mode) */}
      <div className="stage-status-stack">
        {!rigSheetStatus && outputBadge}

        {!cinemaMode && detailedHumanDisplay.warning && !detailedHumanDisplay.suppression && (
          <div role="status" data-testid="detailed-humans-warning" className="px-3 py-1 text-xs text-amber-200 bg-zinc-950">
            Some detailed human assets are unavailable. Affected audience members use procedural figures.
          </div>
        )}
        {!cinemaMode && studioCrowd?.placements.some(person => person.pose === 'seated' && person.customPerson) && (
          <div role="status" className="px-3 py-1 text-xs text-amber-200 bg-zinc-950">
            Custom audience GLBs require standing positions. Seated audience members use their built-in figures.
          </div>
        )}

        {artNetInput.available && (cinemaMode || !dmxDrawerOpen || dmxPane !== 'artnet') &&
          <LevelSourceControl input={artNetInput} />}

        {webXrPhase === 'ready' && (
          <button
            type="button"
            data-testid="webxr-enter"
            onClick={handleWebXrEntry}
            disabled={liveDmx.armed || liveDmx.isLive || webXrPageInterlocked}
            title={liveDmx.armed || liveDmx.isLive
              ? 'Exit or disarm physical output before VR'
              : webXrPageInterlocked
                ? 'A previous VR session is still ending; physical output remains blocked'
                : 'Enter immersive VR audience preview'}
            className="webxr-entry rounded-lg border border-cyan-400/70 bg-cyan-950/90 px-3 py-2 font-mono-tech text-xs font-bold text-cyan-100 shadow-2xl disabled:cursor-not-allowed disabled:opacity-45"
          >
            Enter VR
          </button>
        )}
        {webXrPhase === 'requesting' && (
          <button
            type="button"
            data-testid="webxr-cancel-request"
            onClick={cancelWebXrRequest}
            className="rounded-lg border border-amber-400/70 bg-amber-950/90 px-3 py-2 font-mono-tech text-xs font-bold text-amber-100 shadow-2xl"
          >
            Cancel VR request
          </button>
        )}
        {webXrPhase === 'active' && (
          <button
            type="button"
            data-testid="webxr-exit"
            onClick={exitWebXr}
            className="rounded-lg border border-cyan-400/70 bg-cyan-950/90 px-3 py-2 font-mono-tech text-xs font-bold text-cyan-100 shadow-2xl"
          >
            Exit VR
          </button>
        )}
        {webXrPhase === 'exiting' && (
          <span data-testid="webxr-exiting" className="rounded-lg border border-white/20 bg-black/85 px-3 py-2 font-mono-tech text-xs text-zinc-300 shadow-2xl">
            Exiting VR…
          </span>
        )}
        {/* Clock ownership remains visible alongside any live output, including in cinema mode. */}
        <ClockBadge
          clockMode={showControl.clockMode}
          lockState={showControl.lockState}
          tcStore={showControl.tcStore}
          onReturnToMaster={() => showControl.setClockMode('master')}
          onOpenShowControl={() => {
            setCinemaMode(false);
            setShowControlOpen(true);
          }}
        />
      </div>

      {webXrPhase === 'warning' && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="webxr-warning-title"
          aria-describedby="webxr-warning-description"
          data-testid="webxr-warning"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4"
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl border border-amber-400/70 bg-zinc-950 p-5 shadow-2xl">
            <h2 id="webxr-warning-title" className="text-base font-bold text-amber-200">Before entering immersive VR</h2>
            <div id="webxr-warning-description" className="space-y-2 text-xs leading-relaxed text-zinc-200">
              <p>Immersive motion, bright concert lighting, haze, strobes, and rapid colour changes may cause motion sickness, disorientation, or photosensitive reactions. Stop immediately if you feel unwell.</p>
              <p>The preview flash limiter will be forced on for VR. Keep the play area clear and follow your headset’s guardian and safety guidance.</p>
              <p>{LASER_SAFETY_DISCLAIMER} {LASER_LSO_NOTICE}</p>
              <p className="text-amber-200">VR is a simulated visualization only. It does not prove laser safety, visibility, performance, comfort, or regulatory compliance.</p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                data-testid="webxr-warning-cancel"
                onClick={() => {
                  webXrPhaseRef.current = 'ready';
                  setWebXrPhase('ready');
                }}
                className="rounded border border-white/20 bg-white/10 px-3 py-1.5 text-xs text-zinc-100"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="webxr-warning-confirm"
                onClick={() => beginWebXrRequest(webXrModuleRef.current!)}
                className="rounded border border-cyan-400/60 bg-cyan-500/20 px-3 py-1.5 text-xs font-bold text-cyan-100"
              >
                I understand — enter VR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Always-visible Full-Rate Strobe Preview warning badge (even in cinema mode) */}
      {effectiveFullRateStrobe && (
        <div
          role="status"
          aria-live="polite"
          data-testid="full-rate-strobe-badge"
          className="fixed bottom-3 right-3 z-50 flex items-center gap-2 rounded-lg border border-amber-400/80 bg-amber-950/95 px-2.5 py-1.5 shadow-2xl font-mono-tech text-[11px] text-amber-100"
        >
          <span className="font-bold tracking-wider">FULL-RATE STROBE</span>
          <button
            type="button"
            data-testid="full-rate-strobe-disable-badge"
            onClick={() => setFullRateStrobeOptIn(false)}
            className="rounded border border-amber-300/60 bg-amber-500/25 hover:bg-amber-500/40 px-2 py-0.5 text-[10px] font-bold text-amber-50 cursor-pointer"
          >
            Limit ≤ 3/s
          </button>
        </div>
      )}

      {/* WebGL context-loss notice */}
      {webglContextLost && (
        <div
          role="alert"
          data-testid="webgl-context-lost-banner"
          className="stage-top-center pointer-events-none z-[75] rounded-lg border border-rose-400/80 bg-rose-950/95 px-3 py-2 shadow-2xl font-mono-tech text-xs text-rose-100"
        >
          Graphics context lost — rendering paused while the browser recovers.
        </div>
      )}

      {/* Lazy Measure & Safety Zones HUD (mounted only while Measure or a zone toggle is active) */}
      {!cinemaMode && isMeasureOverlayActive(measureOptions) && (
        <ErrorBoundary label="Measure overlay" onReset={() => setMeasureOptions(DEFAULT_MEASURE_OVERLAY_OPTIONS)} {...recoveryExports}>
          <MeasureOverlayHud
            options={measureOptions}
            measureStore={live.measure}
            laserZones={laserZonesForHud}
            loads={preflightLoads}
            rig={rig}
            stage={studioStage}
            onSightlineData={handleSightlineData}
            onChangeOptions={(patch) => {
              setMeasureOptions((prev) => ({ ...prev, ...patch }));
            }}
            onClose={() => setMeasureOptions(DEFAULT_MEASURE_OVERLAY_OPTIONS)}
          />
        </ErrorBoundary>
      )}

      {/* Visible Pre-flight Safety Gate Panel */}
      {preflightOpen && (
        <ErrorBoundary label="Pre-flight check" onReset={() => setPreflightOpen(false)} {...recoveryExports}>
          <PreflightPanel
            open={preflightOpen}
            report={readPreflightReport()}
            acks={preflightAcks}
            liveViolationMessage={liveSafetyViolation}
            onRunCheck={handleRunPreflightCheck}
            onToggleRowAck={handleToggleRowAck}
            onToggleLaserAck={handleToggleLaserAck}
            onToggleLaserInhibit={handleToggleLaserInhibit}
            focusRequest={preflightFocusRequest}
            onClose={() => setPreflightOpen(false)}
          />
        </ErrorBoundary>
      )}

      {/* Slide-Over Rig Builder */}
      {!cinemaMode && rigDrawerOpen && (
        <ErrorBoundary label="Rig Builder" onReset={() => setRigDrawer('closed')} {...recoveryExports}>
          <RigBuilderDrawer
            layerView={layerView}
            open={rigDrawerOpen}
            phone={phone}
            phoneStatusRef={setRigSheetStatus}
            rig={rig}
            stage={stageWithExportedIds(studioStage)}
            legacyFixtureUuids={interchangeRef.current?.mvr?.uuids}
            reservedWallIds={cableBookWallIds}
            shopStock={shopStock}
            onChangeShopStock={updateShopStock}
            onOpenInventory={() => {
              if (phone) setRigDrawer('closed');
              setCostModalOpen(true);
            }}
            onOpen={previewRig}
            onClose={() => setRigDrawer('closed')}
            onDesignStage={() => {
              if (guardPro()) return;
              if (phone) setRigDrawer('closed');
              setDesignerRig(rig);
            }}
            onOpenSavedDesign={savedDesign.status === 'ready' ? () => {
              if (guardPro()) return;
              if (phone) setRigDrawer('closed');
              const draft = savedDesign.record.current;
              setDesignerSavedDraft(draft);
              setDesignerRig(draft.rig);
            } : undefined}
            onNotify={showToast}
            patchEditorOpen={patchEditorOpen}
            outputLive={liveDmx.isLive || Boolean(liveDmx.desktopStatus?.enabled)}
            outputArmed={liveDmx.armed}
            onStopOutput={stopOrDisarmPhysicalOutput}
            onOpenPatchEditor={() => setRigDrawer('patch')}
            onClosePatchEditor={() => setRigDrawer('rig')}
            onApplyPatch={(base, next) => {
              if (!capabilitiesRef.current.edit) return 'The current show is read-only.';
              if (rigRef.current !== base) return 'The active rig changed. Reopen the patch editor to continue.';
              if (protectedOrganizationObjectChanged(base, nativeStage.current, next, nativeStage.current, currentLayerView.current)) {
                return 'Show and unlock the affected fixtures before editing their patch.';
              }
              applyDocumentEdit('Fixture patch changed', () => applyRig(next));
            }}
            onChangeRig={changeRigFromBuilder}
            onChangeStage={(next) => {
              if (!capabilitiesRef.current.edit || !checkLayerEdit(rigRef.current, next)) return;
              next = pruneOrganization(rigRef.current, next);
              applyDocumentEdit('Stage layout changed', () => {
                const hadEvents = (nativeStage.current?.screenEvents.length ?? 0) > 0;
                installStage(next);
                queueDesign(rigRef.current);
                const nextEvents = next?.screenEvents ?? [];
                if (hadEvents || nextEvents.length) timeline.syncWallDuration(nextEvents.at(-1)?.atMs ?? 0, nextEvents.length > 0, true);
                previewRig();
              });
            }}
          />
        </ErrorBoundary>
      )}

      {/* Slide-Over DMX512 Live Monitor */}
      {!cinemaMode && dmxDrawerOpen && (
        <ErrorBoundary label="DMX Monitor" onReset={() => setDmxDrawerOpen(false)} {...recoveryExports}>
          <DmxMonitorDrawer
            open={dmxDrawerOpen}
            rig={rig}
            fixtureSpecs={fixtureSpecs}
            gdtfBindings={gdtfBindings}
            onOpenShowFiles={() => { setDmxDrawerOpen(false); setFilesOpen(true); }}
            dmxStore={live.dmx}
            liveOutput={liveDmx}
            artNetInput={artNetInput}
            inputView={dmxPane === 'artnet'}
            onToggleInputView={() => setDmxPane(value => value === 'artnet' ? 'dmx' : 'artnet')}
            psnInput={psnInput}
            psnView={dmxPane === 'psn'}
            onTogglePsnView={() => setDmxPane(value => value === 'psn' ? 'dmx' : 'psn')}
            scenicProps={psnScenicProps}
            readPsnTransforms={readPsnTransforms}
            preflight={readPreflightReport()}
            liveViolationMessage={liveSafetyViolation}
            aiBridgeBlocking={aiBridgeBlocking}
            webXrBlocking={webXrOutputBlocked}
            onOpenPreflight={() => setPreflightOpen(true)}
            focusRequest={dmxFocusRequest}
            onClose={() => setDmxDrawerOpen(false)}
          />
        </ErrorBoundary>
      )}

      {/* Slide-Over Show Control & Sync Drawer */}
      {!cinemaMode && showControlOpen && (
        <ErrorBoundary label="Show Control" onReset={() => setShowControlOpen(false)} {...recoveryExports}>
          <ShowControlDrawer
            open={showControlOpen}
            control={showControl}
            aiBridge={aiBridge}
            audioLtc={fxRef.current.audioLtc}
            audioGraph={() => audioEngineRef.current?.getOfflineAudioInfo().ltcGraph ?? null}
            focusRequest={showControlFocusRequest}
            onClose={() => setShowControlOpen(false)}
          />
        </ErrorBoundary>
      )}

      {/* Floating AI Proposal Review Banner */}
      {!viewerMode && <AiProposalBanner bridge={aiBridge} />}

      {/* Real-World Production Cost & Crew Labor Estimator Modal */}
      {designerRig && (
        <ErrorBoundary label="Stage Designer" onReset={closeDesigner} {...recoveryExports}>
          <StageDesigner layerView={layerView} onLayerView={setLocalLayerView} rig={designerRig} stage={designerSavedDraft ? designerSavedDraft.stage : stageWithExportedIds(studioStage)}
            overlayMode={deskOverlayMode} onOverlayMode={setDeskOverlayMode}
            initialLinkedTarget={designerLinkedTarget} linkedSourceStage={studioStage}
            legacyFixtureUuids={designerSavedDraft ? undefined : interchangeRef.current?.mvr?.uuids}
            availableAssetDigests={activeBundleAssets.current?.availableDigests}
            retainedAssetBytes={bundleAssetStore.diagnostics().retainedBytes}
            resolveAssetBytes={digest => activeBundleAssets.current?.readByDigest('venue-prop-glb', digest)}
            modelLoadErrors={modelLoadErrors}
            reservedWallIds={cableBookWallIds}
            availableMedia={[...assets.current].flatMap<{ kind: 'video' | 'image'; name: string }>(([k, v]) => k.startsWith('video:') ? [{ kind: 'video', name: v.file.name }] : k.startsWith('image:') ? [{ kind: 'image', name: v.file.name }] : [])}
            onRegisterMediaFile={() => { /* picks stay in the designer overlay; Apply links them inside the document edit */ }}
            onOpenAvOutputPreview={(draftStage, projectorId, mappingId) => setAvOutputPreview({ stage: draftStage, projectorId, mappingId })}
            onOpenAvPixelMapPreview={(draftStage, pixelMapId) => setAvPixelMapPreview({ stage: draftStage, pixelMapId })}
            getAvLiveSampleSource={(id) => engineRef.current?.getAvHost()?.getLiveSampleSource(id) ?? null}
            getAvMasterLevel={() => showStateRef.current.masterDimmer}
            getAvBlackout={() => Boolean(showStateRef.current.blackout || operatorBlackoutRef.current)}
            avLiveActiveCount={avLiveActiveCount}
            onStopAvLiveCapture={() => { avLiveManagerRef.current?.stopAll('Live capture stopped.'); }}
            crowd={designerSavedDraft ? designerSavedDraft.crowd : studioCrowd} laserState={showState.laser} ildaClip={ildaClip} onClose={closeDesigner} onChange={(next, stage, crowd, replacing, stagedAssets, avMediaFiles) => {
            if (!capabilitiesRef.current.edit || !designerOpenRef.current) return false;
            const mountedAt = designerMountEpochRef.current;
            if (mountedAt.session !== sessionEpochRef.current || mountedAt.openReq !== openRequestRef.current || mountedAt.docEpoch !== desktopDocEpochRef.current) {
              showToast('The active show changed while Stage Designer was open; close and reopen Stage Designer.');
              return false;
            }
            // A new blank design replaces the authored overlay and its wall cues, even if the user then
            // drew new screens or hangs; ask first, and keep the designer open if they decline.
            const replacingDesign = replacing || Boolean(designerSavedDraft);
            if (replacingDesign && !confirmDiscardStage()) return false;
            const activeModelDigests = addCrowdAssetDigests(new Set(stage?.layout?.models?.map(m => m.assetSha256)), crowd);
            const existingAssets = activeBundleAssets.current?.readAll() ?? [];
            const keptAssets = existingAssets.filter(
              item => (!replacingDesign || isShowAttachment(item.entry)) &&
                (item.entry.role !== 'venue-prop-glb' || activeModelDigests.has(item.entry.sha256)),
            );
            const prunedModelAssets = keptAssets.length !== existingAssets.length;
            const addedAssets = (stagedAssets ?? []).filter(
              item => item.entry.role !== 'venue-prop-glb' || activeModelDigests.has(item.entry.sha256),
            );
            let nextAssets: AssetBundleReference | undefined;
            let updateBundleAssets = false;
            if (prunedModelAssets || addedAssets.length > 0) {
              updateBundleAssets = true;
              const key = ({ entry }: BundleAssetInput) => `${entry.role}:${entry.id}`;
              const mergedByKey = new Map(keptAssets.map(item => [key(item), item]));
              for (const item of addedAssets) {
                const previous = mergedByKey.get(key(item));
                if (!previous || !hasBundleAssetData(previous)) mergedByKey.set(key(item), item);
              }
              const merged = [...mergedByKey.values()];
              if (merged.length > 0) {
                try {
                  nextAssets = bundleAssetStore.retain(merged);
                } catch (error) {
                  showToast(error instanceof Error ? error.message : 'Asset bundle memory limit exceeded.');
                  return false;
                }
              }
            }
            try {
              // A picked clip may replace the main wall's file of the same name: history tracks that slot so
              // Undo/Redo restore its bytes along with the stage.
              const wallSlot = screenRef.current;
              const wallMedia = wallSlot.kind === 'video' || wallSlot.kind === 'image'
                ? { kind: wallSlot.kind, name: wallSlot.name } : undefined;
              applyDocumentEdit('Stage layout changed', () => {
                for (const { kind, file } of avMediaFiles ?? []) registerAsset(kind, file);
                if (replacingDesign) {
                  interchangeRef.current = undefined;
                  installCableBook(undefined);
                }
                if (updateBundleAssets) installBundleAssets(nextAssets);
                // The designer edits walls, hangs and layout alongside the rig; its stage keeps existing wall cues.
                const hadEvents = (nativeStage.current?.screenEvents.length ?? 0) > 0;
                installStage(stage, next);
                installCrowd(crowd);
                const nextEvents = stage?.screenEvents ?? [];
                if (hadEvents || nextEvents.length) timeline.syncWallDuration(nextEvents.at(-1)?.atMs ?? 0, nextEvents.length > 0, true);
                applyRig(next, true, replacingDesign || localDesignMode.current === 'preset' ? 'replace' : 'edit', !replacingDesign);
                previewRig();
              }, { wallMedia });
            } finally {
              nextAssets?.release();
            }
          }} />
        </ErrorBoundary>
      )}
      {costModalOpen && (
        <ErrorBoundary
          label="Gear & Production"
          onReset={() => {
            setCostModalRetry((n) => n + 1);
            setCostModalOpen(false);
          }}
          {...recoveryExports}
        >
          <Suspense fallback={null}>
            <CostEstimatorModal
              rig={rig}
              stage={studioStage}
              cableBook={cableBook}
              legacyFixtureUuids={interchangeRef.current?.mvr?.uuids}
              cues={cues}
              timeline={timeline.timeline}
              preflight={readPreflightReport()}
              preflightAcks={preflightAcks}
              shopStock={shopStock}
              initialTab={costInitialTab}
              readOnly={!capabilities.edit}
              onChangeShopStock={updateShopStock}
              onChangeRig={(next) => {
                if (!capabilitiesRef.current.edit || !checkLayerEdit(next, nativeStage.current)) return;
                applyDocumentEdit('Rig or patch changed', () => {
                  previewRig();
                  applyRig(next);
                });
              }}
              onCommitCableBook={({ cableBook: nextBook, rig: nextRig, stage: nextStage }) => {
                const targetRig = nextRig ?? rigRef.current;
                const targetStage = nextStage ?? nativeStage.current;
                if (!capabilitiesRef.current.edit || !checkLayerEdit(targetRig, targetStage)) return;
                applyDocumentEdit('Cable book changed', () => {
                  if (nextStage !== undefined && nextStage !== nativeStage.current) {
                    installStage(nextStage, targetRig);
                  }
                  if (nextRig !== undefined && nextRig !== rigRef.current) {
                    previewRig();
                    applyRig(nextRig);
                  }
                  installCableBook(nextBook);
                });
              }}
              onClose={() => { setCostInitialTab(undefined); setCostModalOpen(false); }}
              onDeployRig={() => showToast('Virtual Crew Load-In Approved ($0.00) — Show Live!')}
              onNotify={showToast}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {avOutputPreview && !viewerMode && (
        <ErrorBoundary label="Mapped output preview" onReset={() => setAvOutputPreview(null)} {...recoveryExports}>
          <AvOutputPreviewModal
            stage={avOutputPreview.stage ?? studioStage}
            initialProjectorId={avOutputPreview.projectorId}
            initialMappingId={avOutputPreview.mappingId}
            getPreviewSource={(id) => engineRef.current?.getAvHost()?.getPreviewSource(id) ?? null}
            getMasterLevel={() => (showStateRef.current.blackout || operatorBlackoutRef.current) ? 0 : (engineRef.current?.getAvHost()?.getMasterLevel() ?? 1)}
            onToggleBlackout={() => applyOperatorBlackout()}
            blackoutKey={resolveSpaceAction(shownDensity, helpOutputActive) === 'playPause' ? 'K' : 'SPACE'}
            onClose={() => setAvOutputPreview(null)}
          />
        </ErrorBoundary>
      )}
      {avPixelMapPreview && !viewerMode && (
        <ErrorBoundary label="Pixel-map preview" onReset={() => setAvPixelMapPreview(null)} {...recoveryExports}>
          <AvPixelMapPreviewModal
            rig={rig}
            stage={avPixelMapPreview.stage ?? studioStage}
            initialPixelMapId={avPixelMapPreview.pixelMapId}
            getLiveSampleSource={(id) => engineRef.current?.getAvHost()?.getLiveSampleSource(id) ?? null}
            getMasterLevel={() => showStateRef.current.masterDimmer}
            getBlackout={() => Boolean(showStateRef.current.blackout || operatorBlackoutRef.current)}
            onClose={() => setAvPixelMapPreview(null)}
          />
        </ErrorBoundary>
      )}
      {helpOpen && (
        <ErrorBoundary
          label="Help and tutorial"
          onReset={dismissHelp}
          {...recoveryExports}
        >
          <HelpTutorialModal
            context={helpContext}
            onLaunch={handleHelpLaunch}
            onStopOutput={stopOrDisarmPhysicalOutput}
            onOpenVegasBoard={() => {
              helpLaunchEpochRef.current += 1;
              setHelpOpen(false);
              setLdiSplashOpen(true);
            }}
            onDismiss={dismissHelp}
          />
        </ErrorBoundary>
      )}
      {!viewerMode && easyBuildOpen && !cinemaMode && (
        <ErrorBoundary
          label="Easy Build"
          onReset={closeEasyBuild}
          {...recoveryExports}
        >
          <EasyBuildPanel
            rig={rig}
            look={showState}
            phone={phone}
            onUndo={undoHandler}
            onRedo={redoHandler}
            onApplyRig={(next, replace, gesture, onLook) => changeRigFromBuilder(next, replace, undefined, gesture, replace, onLook)}
            onPatchState={(p) => patchDeskState(p, { keepDirector: true })}
            onPatchAtmo={(p) => patchDeskAtmo(p, { keepDirector: true })}
            onPatchLed={(p) => patchDeskLed(p, { keepDirector: true })}
            onApplyLook={applyEasyLook}
            onChangeOptics={(next) => commitAuthoredConcertOpticsRef.current(next, true, true)}
            effects={(() => {
              const sp = fxRef.current.spectacle;
              const easy = isEasySky(sp);
              return {
                kinds: easy && sp.programs ? sp.programs.map((p) => p.id.slice(9)) : [],
                locked: Boolean(sp && !easy),
              };
            })()}
            onToggleEffect={(k) => { void toggleEasySky(k); }}
            captureThumb={(o) => (isBlackout() ? null : engineRef.current?.captureJpeg(o) ?? null)}
            getPosterHost={(): StillCaptureHost | 'rec' | 'dark' | 'none' => {
              if (captureRecordingActiveRef.current) return 'rec';
              if (isBlackout() || showStateRef.current.masterDimmer <= 0) return 'dark';
              const h = engineRef.current?.getCaptureBindings()?.stillHost;
              if (!h) return 'none';
              if (!h.getCaptureBlockedReason?.()) previewRig();
              return h;
            }}
            autoLights={showState.autoDirector}
            onResumeAutoLights={resumeAutoLights}
            songStatus={songSections}
            readSongMap={() => audioEngineRef.current?.getSongMap() ?? null}
            onReplaceSongParts={replaceSongParts}
            startInPicker={easyBuildStartInPicker}
            onUseMySong={(f) => { void handleUploadAudio(f); }}
            coach={guidedShow}
            playing={audioDiscrete.playing}
            onCoachDone={() => {
              setGuidedShow(false);
              void import('./data/guideProgress').then((m) => m.clearGuideFlags()).catch(() => {});
              if (!viewerMode && !/[?&]probe(?:=|&|$)/.test(location.search)) {
                try { markGuidedShowDone(localStorage); } catch {}
              }
            }}
            onSelectCamera={handleCamera}
            onOpenProDesigner={() => {
              if (guardPro()) return;
              closeEasyBuild();
              setDesignerRig(rig);
            }}
            onMakeClip={() => {
              if (captureRecordingActiveRef.current) {
                showToast('Finish the recording first.');
                return;
              }
              closeEasyBuild();
              const info = audioEngineRef.current?.getOfflineAudioInfo();
              const map = info?.demoTrackMap;
              const dropSec = map?.timeline.sections.find((s) => s.role === 'drop')
                ?? map?.timeline.sections.find((s) => s.role === 'finale');
              const takeEvents = timelineRef.current.read()?.events;
              const takeHasTimelineState = Boolean(takeEvents?.some((e) => e.music !== undefined || e.look !== undefined));
              const dropMs = !takeHasTimelineState && map && dropSec ? demoTrackMsForStep(map, dropSec.startStep) : null;
              const songMs = info?.durationSec && Number.isFinite(info.durationSec)
                ? Math.round(info.durationSec * 1000)
                : map ? demoTrackMsForStep(map, map.timeline.totalSteps) : null;
              setCaptureStart({ tab: 'offline', resolution: 'vertical', easyClip: { dropMs, songMs } });
              setCaptureOpen(true);
            }}
            onSaveShow={() => {
              saveDocument('sfshow').catch((e) => showToast(e instanceof Error ? e.message : 'Could not save the show.'));
            }}
            onPlay={() => {
              ownShowShotRef.current = null;
              demoCameraManual.current = false;
              closeEasyBuild();
              if (!audioDiscrete.playing) handlePrimaryTogglePlay();
            }}
            onClose={closeEasyBuild}
            projectPoint={viewMode === 'perspective' ? (x, y, z) => engineRef.current?.projectPreviewSpotlightPoint(x, y, z) ?? null : undefined}
            getStageCameraPose={() => engineRef.current?.getCameraPose() ?? null}
            getAudienceViewContext={viewMode === 'perspective' && workspaceLayout !== 'plan' && !webXrOutputBlocked && !webglContextLost
              ? (source) => engineRef.current?.getAudienceViewContext(source) : undefined}
            audienceDocumentRevision={gizmoDocRevision}
            audienceLayerView={layerView}
            onFrameStage={(p, t, audience) => {
              const engine = engineRef.current;
              if (audience && (!engine || rigRef.current !== rig || engine.isOrthoOrXrActive())) return false;
              takeManualCamera();
              if (audience) {
                previewRig();
                engine?.frameAudienceCamera(p, t, activeCameraRef.current);
              } else engine?.frameCameraOn(p, t);
              return true;
            }}
          />
        </ErrorBoundary>
      )}
      {startPanelOpen && !ldiSplashOpen && !helpOpen && !helpOutputActive && !viewerMode && (
        <ErrorBoundary
          label="Start StageForge"
          onReset={dismissStartPanel}
          {...recoveryExports}
        >
          <StartPanel
            fixtureCount={counts.fixtures}
            laserCount={counts.lasers}
            canPlayDemo={helpDemoEligible}
            canPlayDetroit={capabilities.edit && timeline.mode === 'idle'}
            isDesktop={Boolean(window.stageforgeDesktop)}
            recentFiles={desktopRecentFiles}
            initialDontShowOnStartup={startPanelDontShow}
            onChangeDontShowOnStartup={handleChangeStartPanelDontShow}
            onWatchDetroit={() => {
              dismissStartPanel();
              if (capabilities.edit && timeline.mode === 'idle') {
                setConcertAutoAdvance(true);
                concertAutoAdvanceRef.current = true;
                setCinemaMode(true);
                void startConcertAct(0, false, true);
                requestAnimationFrame(() => {
                  document.querySelector<HTMLElement>('[data-help-play="true"]')?.focus();
                });
              }
            }}
            onPlaySignalTower={() => {
              dismissStartPanel();
              if (helpDemoEligible) {
                void startDemoTrack(false, true);
                requestAnimationFrame(() => {
                  document.querySelector<HTMLElement>('[data-help-play="true"]')?.focus();
                });
              }
            }}
            onBuildStage={openEasyBuildFromStart}
            onUseMySong={(file, starter) => {
              const canAutoClub =
                starter
                && capabilitiesRef.current.edit
                && timelineRef.current.mode === 'idle'
                && !timelineRef.current.isRecording()
                && !liveDmxRef.current.hasOutputActivity()
                && starter.checkUntouched(
                  isPristinePreset(rigRef.current),
                  fileDirtyRef.current,
                  concertEditedRef.current,
                  concertActIndexRef.current,
                  Boolean(deskSnapshotRef.current),
                  localDesignMode.current,
                  Boolean(crowdRef.current),
                  Boolean(cableBookRef.current),
                );
              if (canAutoClub) {
                const club = starter.buildClub();
                const kd = { keepDirector: true };
                if (changeRigFromBuilder(club.rig, true, undefined, undefined, true, () => {
                  patchDeskState(club.look, kd);
                  patchDeskAtmo({ hazeLevel: club.haze }, kd);
                  patchDeskLed(club.led, kd);
                })) {
                  dismissStartPanel();
                  setCinemaMode(true);
                  updateBuildLabel('Change stage');
                  void handleUploadAudio(file, { announce: true }).then((res) => {
                    if (res === false) openEasyBuild();
                  });
                  return;
                }
              }
              if (capabilitiesRef.current.edit && timelineRef.current.mode !== 'playing') {
                openEasyBuildFromStart();
              }
              void handleUploadAudio(file);
            }}
            onEmptyStage={(emptyRig, look, haze) => {
              const ok = changeRigFromBuilder(emptyRig, true, undefined, undefined, true, () => {
                patchDeskState(look);
                patchDeskAtmo({ hazeLevel: haze });
              });
              if (ok) openEasyBuildFromStart();
            }}
            onNewShow={() => {
              if (handleNewShow()) dismissStartPanel();
            }}
            onOpenShow={async (file) => {
              if (file) {
                if (await openFile(file)) dismissStartPanel();
              } else if (window.stageforgeDesktop?.documentAction) {
                await window.stageforgeDesktop.documentAction({ type: 'openDialog' });
              }
            }}
            onImportMvr={async (file) => {
              if (file) {
                if (await openFile(file)) dismissStartPanel();
              } else if (window.stageforgeDesktop?.documentAction) {
                await window.stageforgeDesktop.documentAction({ type: 'openMvrDialog' });
              }
            }}
            onOpenRecent={async (recentId) => {
              if (!window.stageforgeDesktop?.documentAction) return;
              const res = await window.stageforgeDesktop.documentAction({ type: 'openRecent', recentId }) as { ok?: boolean; error?: string } | undefined;
              if (res && res.ok === false && res.error) throw new Error(res.error);
              if (res?.ok) dismissStartPanel();
            }}
            onClearRecent={async () => {
              await window.stageforgeDesktop?.documentAction?.({ type: 'clearRecent' });
            }}
            onOpenHelp={() => {
              dismissStartPanel();
              helpLaunchEpochRef.current += 1;
              setHelpOpen(true);
            }}
            onOpenLdiBoard={() => {
              dismissStartPanel();
              setLdiSplashOpen(true);
            }}
            onEnterStage={() => {
              dismissStartPanel();
              requestAnimationFrame(() => {
                document.querySelector<HTMLElement>('[data-help-play="true"], [data-help-trigger]')?.focus();
              });
            }}
          />
        </ErrorBoundary>
      )}
      {ldiSplashOpen && !helpOpen && !helpOutputActive && !viewerMode && (
        <ErrorBoundary
          label="LDI Vegas Sprint Board"
          onReset={dismissLdiSplash}
          {...recoveryExports}
        >
          <LdiVegasSplash
            fixtureCount={counts.fixtures}
            laserCount={counts.lasers}
            canPlayDemo={helpDemoEligible}
            canPlayDetroit={capabilities.edit && timeline.mode === 'idle'}
            onPlayDemo={() => {
              dismissLdiSplash();
              if (helpDemoEligible) {
                void startDemoTrack(false, true);
                requestAnimationFrame(() => {
                  document.querySelector<HTMLElement>('[data-help-play="true"]')?.focus();
                });
              }
            }}
            onPlayDetroitAutoShow={() => {
              dismissLdiSplash();
              if (capabilities.edit && timeline.mode === 'idle') {
                setConcertAutoAdvance(true);
                concertAutoAdvanceRef.current = true;
                setCinemaMode(true);
                void startConcertAct(0, false, true);
                requestAnimationFrame(() => {
                  document.querySelector<HTMLElement>('[data-help-play="true"]')?.focus();
                });
              }
            }}
            onOpenHelp={() => {
              dismissLdiSplash();
              helpLaunchEpochRef.current += 1;
              setHelpOpen(true);
            }}
            onEnterStage={() => {
              dismissLdiSplash();
              requestAnimationFrame(() => {
                document.querySelector<HTMLElement>('[data-help-play="true"], [data-help-trigger]')?.focus();
              });
            }}
          />
        </ErrorBoundary>
      )}

      {/* Bottom FOH DMX Console & Laser Visuals Deck */}
      {!cinemaMode && !easyBuildOpen && (
        <BottomConsole
          phone={phone}
          hidden={phone && apcDeskOpen}
          state={showState}
          bloomDisabledReason={effectiveLookOutput.bloomScaleCap === 0 ? 'True colour bypasses bloom.'
            : renderSettings.bloom === 'off' ? 'Bloom is off in Display settings.' : undefined}
          bump={liveBump}
          operatorBlackout={operatorBlackout}
          blackoutKey={resolveSpaceAction(shownDensity, helpOutputActive) === 'playPause' ? 'K' : 'SPACE'}
          onOperatorBlackout={() => applyOperatorBlackout()}
          rig={rig}
          cues={cues}
          activeCueId={activeCueId}
          cueModified={cueModified}
          onPatchState={patchDeskState}
          onPatchLaser={(patch) => {
            if (!capabilitiesRef.current.edit) return;
            if (patch.intensity !== undefined) apcLevelHolds.current.commit('laser');
            takeDesk();
            editDeskLook(s => {
              const arm = patch.enabled === true;
              return {
                ...s,
                laser: {
                  ...s.laser,
                  ...patch,
                  ...(arm && patch.intensity === undefined && s.laser.intensity < 0.05 ? { intensity: 0.48 } : {}),
                },
              };
            });
          }}
          onPatchMotors={(patch) => {
            if (!capabilitiesRef.current.edit) return;
            takeDesk();
            const podTargets = captureManualTrims(patch.mode);
            editDeskLook(s => ({
              ...s, motors: { ...s.motors, ...(podTargets ? { podTargets } : {}), ...patch },
            }));
          }}
          onPatchAtmo={patchDeskAtmo}
          onPatchLed={patchDeskLed}
          onSetPodMotor={(podId, height, tilt) => {
            if (!capabilitiesRef.current.edit) return;
            if (podId === apcRig.lift?.id) apcLevelHolds.current.commit('lift');
            takeDesk();
            editDeskLook((s) => ({
              ...s,
              motors: {
                ...s.motors,
                mode: 'manual',
                podTargets: {
                  ...s.motors.podTargets,
                  [podId]: { height, tilt },
                },
              },
            }));
          }}
          onTriggerCue={(cue) => {
            const wasDirected = autoDirRef.current;
            triggerCue(cue);
            if (!wasDirected) showToast(`Cue Triggered: ${cue.name}`);
          }}
          onSaveCue={handleSaveCue}
          onStoreNextCue={handleStoreNextCue}
          onUploadScreen={file => {
            if (!capabilitiesRef.current.edit) return;
            const kind = file.type.startsWith('video/') || (!file.type && VIDEO_EXT.test(file.name)) ? 'video' : 'image';
            stopLiveWallRef.current();
            const asset = registerAsset(kind, file);
            takeDesk(); setCaptureVideoPosition(false); setScreen({ target: 'main-led', kind, name: file.name, playing: kind === 'video', offsetSeconds: 0 });
            editDeskLook(s => ({ ...s, led: { ...s.led, brightness: s.led.brightness <= 0.05 ? 1 : s.led.brightness,
              customMediaUrl: asset.url!, customMediaType: kind, visualMode: 'custom', enabled: true } }));
          }}
          liveVideo={liveWall} liveVideoOpening={liveWallOpening} onLiveVideo={source => { void handleLiveWall(source); }}
          liveCameras={liveCameras} liveCameraId={liveCameraId} onLiveCamera={handleLiveCamera}
          screenName={liveWall ? 'Live video' : media.screen.name} videoPlaying={screenPlaying}
          captureVideoPosition={captureVideoPosition} onCaptureVideoPosition={setCaptureVideoPosition}
          onToggleVideo={() => {
            if (!capabilitiesRef.current.edit) return;
            if (missing.includes(screen.name)) { setFilesOpen(true); return; }
            takeDesk();
            const current = readScreen();
            const next = { ...current, playing: !current.playing };
            setScreen(next);
            if (next.playing) editDeskLook(s => ({ ...s, led: { ...s.led, enabled: true, visualMode: 'custom' } }), false);
            markSessionDirtyRef.current();
          }}
          onEditCues={() => setCueEditor(true)}
          onBack={() => { if (previousCue) triggerCue(previousCue); }}
          onGo={() => { if (nextCue) triggerCue(nextCue); }}
          onResetCue={() => { if (cues[0]) triggerCue(cues[0]); }}
          onHold={() => setFollow('held')}
          follow={follow}
          stage={studioStage}
          mainScreen={media.screen}
          missingMedia={missing}
          onApplyWallCue={(event: SecondaryScreenEvent, file?: File) => {
            if (!capabilitiesRef.current.edit) return;
            const clampedAtMs = Math.max(0, Math.min(MAX_WALL_CUE_MS, Math.round(event.atMs)));
            const nextStage = upsertSecondaryScreenEvent(rig, nativeStage.current, event);
            // upsert rejects unknown walls and unnamed media; leave the desk untouched then.
            if (!nextStage.screenEvents.some(e => e.target === event.target && e.atMs === clampedAtMs)) return;
            applyDocumentEdit('Wall cues changed', () => {
              if (file && event.kind !== 'none') registerAsset(event.kind, file);
              installStage(nextStage);
              queueDesign(rigRef.current);
              const lastWallMs = nextStage.screenEvents.at(-1)?.atMs ?? 0;
              timeline.syncWallDuration(lastWallMs, nextStage.screenEvents.length > 0);
              previewRig();
              const endMs = Math.max(timeline.timeline?.durationMs ?? 0, lastWallMs);
              // While a take records or replays, keep the walls on the shared clock;
              // when idle, preview the edited cue at its own time.
              if (timeline.mode === 'idle') wallClock.set(clampedAtMs, false, endMs);
              else wallClock.set(wallClock.position(), true, timeline.mode === 'recording' ? Infinity : endMs);
            }, { wallMedia: file && event.kind !== 'none' ? { kind: event.kind, name: file.name } : undefined });
          }}
          onRemoveWallCue={(target, atMs) => {
            if (!capabilitiesRef.current.edit) return;
            const nextStage = removeSecondaryScreenEvent(rig, nativeStage.current, target, atMs);
            applyDocumentEdit('Wall cues changed', () => {
              installStage(nextStage);
              queueDesign(rigRef.current);
              const nextEvents = nextStage?.screenEvents ?? [];
              timeline.syncWallDuration(nextEvents.at(-1)?.atMs ?? 0, nextEvents.length > 0, true);
              wallClock.refresh();
            });
          }}
          take={{
            mode: timeline.mode,
            timeMs: timeline.timeMs,
            durationMs: takeDurationMs,
            hasTake,
            canResume: timeline.canResume,
            cues: takeCues,
            playhead: () => timeline.playhead(),
            record: () => {
              if (!capabilitiesRef.current.edit) return;
              if (deskSnapshotRef.current) {
                showToast('Exit Detroit Concert before recording a take.');
                return;
              }
              replacedPriorTakeRef.current = Boolean(timeline.timeline && (timeline.timeline.events.length > 0 || timeline.timeline.durationMs > 0));
              cancelDemoLoads();
              cancelCuePreview(false);
              const stampMeta = takeMetaExplicitRef.current || showControl.clockMode === 'chase';
              timeline.record(stampMeta ? {
                frameRate: showControl.settings.frameRate,
                timecodeOffsetMs: showControl.settings.timecodeOffsetMs,
              } : undefined);
              sessionDirtyMutationRevRef.current++;
              publishDesktopDocument(fileDirtyRef.current, true);
              wallClock.set(0, true);
            },
            cancel: cancelTakeRecording,
            trim: handleTrimTake,
            play: playTake,
            resume: resumeTake,
            pause: pauseTake,
            seek: seekTake,
            stop: stopTake,
          }}
          clockMode={showControl.clockMode}
          tempo={tempoProps}
          audioStore={live.audio}
          audioModStore={live.audioMod}
          onToggleAudioReactive={() => {
            if (!capabilitiesRef.current.edit) return;
            const next = !showStateRef.current.audioReactive;
            previewRig();
            setCueModified(true);
            editDeskLook((s) => (s.audioReactive === next ? s : { ...s, audioReactive: next }));
          }}
          onChangeAudioMap={(next?: AudioMapConfig) => {
            if (!capabilitiesRef.current.edit) return;
            takeDesk();
            editDeskLook((s) => {
              const copy = { ...s };
              if (next && next.mappings.length > 0) {
                copy.audioMap = next;
              } else {
                delete copy.audioMap;
              }
              return copy;
            }, false);
          }}
          onUploadAudio={(file) => { void handleUploadAudio(file); }}
          onToggleMic={() => { void handleToggleMic(); }}
          ilda={{
            clip: ildaClip,
            mode: ildaMode,
            fps: ildaFps,
            onLoadDemo: handleLoadDemoIlda,
            onUploadFile: (file) => { void handleUploadIlda(file); },
            onClear: handleClearIlda,
            onChangeMode: setIldaMode,
            onChangeFps: setIldaFps,
          }}
          onSetBump={(key, active) => {
            if (!capabilitiesRef.current.edit) return;
            setSourceBump('ui', 'local', key, active);
          }}
          measureEnabled={isMeasureOverlayActive(measureOptions)}
          onToggleMeasure={toggleMeasureOverlay}
          cameraTrack={capabilities.edit ? ({
            shots: cameraShots,
            cues,
            activeCueId,
            timeline: timeline.timeline,
            takeTimeMs: timeline.timeMs,
            hasTake,
            director: directorStatus,
            onToggleDirector: handleToggleDirectorView,
            onResumeDirector: handleResumeDirectorView,
            onCaptureShot: handleCaptureShowCameraShot,
            onJumpShot: handleJumpShowCameraShot,
            onUpdateShot: handleUpdateShowCameraShot,
            onDeleteShot: handleDeleteShowCameraShot,
            onBindCueShot: handleBindCueCameraShot,
            onSetTimelineShot: handleSetTimelineCameraShot,
            onSeekTake: seekTake,
            frustumsVisible: cameraFrustumsVisible,
            pipShotId: cameraPipShotId,
            onToggleFrustums: setCameraFrustumsVisible,
            onSelectPipShot: setCameraPipShotId,
          } satisfies CameraTrackPanelProps) : undefined}
          spectacle={capabilities.edit ? {
            fx: fxRef.current, cues, engine: engineRef, take: timelineRef, gizmo: spectacleGizmoRef, apply: applyDocumentEdit, setFx: installFx, setCues: installCues, addAssets: mergeBundleAssets, readBundleAssets: () => activeBundleAssets.current, openShowFile: (input) => openFile(input).then(() => {}), seekTake,
          } : undefined}
        />
      )}
      </>
      )}

      {rigSheetStatus ? createPortal(<>{outputBadge}{toastStatus}</>, rigSheetStatus) : toastStatus}

      {shortcutsOpen && (
        <ErrorBoundary label="Keyboard shortcuts" onReset={() => setShortcutsOpen(false)} {...recoveryExports}>
          <ShortcutOverlay
            viewerMode={viewerMode}
            onClose={() => setShortcutsOpen(false)}
          />
        </ErrorBoundary>
      )}

      {!viewerMode && (captureOpen || captureRecordingActive) && (
        <CaptureExportModal
          documentId={concertActIndex !== null ? `detroit:${getConcertAct(concertActIndex).id}` : shotDocumentId}
          showTitle={concertActIndex !== null ? getConcertAct(concertActIndex).title : (rig.name || 'StageForge Show')}
          minimized={!captureOpen && captureRecordingActive}
          onMinimize={() => setCaptureOpen(false)}
          onExpand={() => setCaptureOpen(true)}
          onClose={() => {
            setCaptureStart(null);
            setCaptureOpen(false);
          }}
          initialCaptureTab={captureStart?.tab}
          initialOfflineResolution={captureStart?.resolution}
          easyClip={captureStart?.easyClip}
          outputsLive={helpOutputActive || isShowControlBusy(showControl)}
          stageDark={effectiveBlackout || showState.masterDimmer <= 0}
          proAllowed={proAllowed}
          onPreviewSeek={canClipPreview ? (ms) => { handleSeekTrackRef.current(ms / 1000); } : undefined}
          onPreviewPlay={canClipPreview ? (w) => { const a = audioEngineRef.current; const s = a?.getStatus(); if (a && s?.source === 'file' && s.playing !== w) { const next = a.togglePlayPause(); setAudioDiscrete((p) => (p.playing === next ? p : { ...p, playing: next })); } } : undefined}
          getSongState={canClipPreview ? () => { const a = audioEngineRef.current; return { ms: a?.getPlaybackMs() ?? 0, playing: a?.getStatus().playing ?? false, file: a?.getOfflineAudioInfo().file ?? null }; } : undefined}
          onRecordingActiveChange={(active) => {
            if (active && !captureRecordingActiveRef.current) {
              sessionDirtyMutationRevRef.current++;
              publishDesktopDocument(fileDirtyRef.current || concertEditedRef.current, true);
            }
            captureRecordingActiveRef.current = active;
            setCaptureRecordingActive(active);
          }}
          onToast={showToast}
          getEngineBindings={() => {
            const b = engineRef.current?.getCaptureBindings();
            if (!b) return null;
            return {
              ...b,
              setViewMode: (mode) => {
                setViewMode(mode);
                b.setViewMode(mode);
              },
            };
          }}
          wakeStageForCapture={previewRig}
          setFrameObserver={(observer) => engineRef.current?.setCaptureFrameObserver(observer)}
          getProgramAudioTap={() => audioEngineRef.current?.getProgramAudioTap() ?? null}
          interlock={createCaptureInterlock()}
          loadCaptureSession={() => (
            studioRuntimeRef.current?.loadCaptureSession
              ? studioRuntimeRef.current.loadCaptureSession()
              : loadCaptureSession()
          )}
          onPromoteShotToShow={handlePromoteLocalShotToShow}
          defaultOfflineDurationSec={(() => {
            const takeMs = timelineRef.current.read()?.durationMs;
            if (takeMs && takeMs >= 500) return Math.round(takeMs / 1000);
            const audioDur = audioEngineRef.current?.getOfflineAudioInfo().durationSec;
            if (audioDur && audioDur >= 1) return Math.min(600, Math.round(audioDur));
            return 10;
          })()}
          hasShowCameraTrack={hasAuthoredCameraTrack({
            cameraShots: cameraShotsRef.current,
            cues: cuesRef.current,
            timeline: timelineRef.current.read(),
          })}
          offlineAudioSummary={(() => {
            const info = audioEngineRef.current?.getOfflineAudioInfo();
            if (info?.source === 'mic') return 'Live input active (blocked)';
            if (info?.source === 'file' && info.file) return info.trackName;
            if (info?.source === 'synth' || showStateRef.current.autoDirector) return 'Arena Anthem synth';
            return 'Silent (no audio loaded)';
          })()}
          offlineAudioSelectionKey={JSON.stringify([
            linkedVersion, expectedMusic.current.kind, expectedMusic.current.name,
            expectedMusic.current.playing, showStateRef.current.autoDirector,
          ])}
          offlineExportHost={createOfflineExportHost()}
        />
      )}

      {!viewerMode && !cinemaMode && fileDirty && (recoverableSession || sessionStatus === 'saving' || sessionStatus === 'saved') && (
        <div
          aria-live="off"
          data-testid="session-recovery-status"
          className="fixed bottom-12 right-3 z-[15] pointer-events-none px-2 py-0.5 rounded-full bg-black/65 border border-white/15 font-mono-tech text-[10px] text-zinc-300"
        >
          {recoverableSession
            ? 'Unsaved · Checkpoint paused (decide recovery above)'
            : sessionStatus === 'saving'
              ? 'Saving local checkpoint…'
              : 'Unsaved · Recoverable locally'}
        </div>
      )}

      {effectiveBlackout && (!demoOpeningBlack || (!viewerMode && operatorBlackout)) && (
        <div role="alert" className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 pointer-events-none px-5 py-2 rounded-xl bg-rose-950/80 border border-rose-500/70 font-mono-tech text-sm tracking-widest text-rose-200 shadow-[0_0_30px_rgba(244,63,94,0.45)]">
          {viewerMode ? 'STAGE BLACKOUT' : !operatorBlackout ? 'STAGE BLACKOUT · CUE BLACKOUT' :
            showState.blackout ? 'STAGE BLACKOUT · OPERATOR HOLD · CUE BLACKOUT' : 'STAGE BLACKOUT · OPERATOR HOLD'}
        </div>
      )}
    </main>
    </CapabilitiesProvider>
  );
};
export default App;
