import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { StageEngine } from '../engine/StageEngine';
import { surfaceLightingRuntime } from '../engine/surfaceLighting';
import { houseLightLevel } from './houseLights';
import { fetchFrontDoorAudioResponse, hasHouseLights, isDetroitAct1Saved, needsOfflineFallback, OFFLINE_SIGNAL_TOWER_NOTICE, resolveFrontDoor, UNREACHABLE_SIGNAL_TOWER_NOTICE, type FrontDoorAudioFetch } from './xrFrontDoor';
import {
  clampConcertActIndex,
  DETROIT_CONCERT_ACTS,
  DETROIT_CONCERT_ID,
  DETROIT_CONCERT_SUBTITLE,
  DETROIT_CONCERT_TITLE,
  fetchConcertActAudio,
  formatConcertActBadge,
  formatConcertDuration,
  getConcertAct,
  pickPreservedViewpoint,
  resolveConcertActStage,
  type ConcertActSpec,
  type ConcertShowId,
} from '../data/concertSetlist';
import {
  CROWD_DANCE_MODE_LABELS,
  nextCrowdDanceMode,
  type CrowdDanceMode,
} from '../data/crowdDance';
import { loadCrowdCastMode } from '../data/crowdPlacement';
import { getDemoPosition } from '../data/demoShow';
import { fetchDemoTrackAudio, probeDemoTrack } from '../data/demoTrack';
import { stageForgePwaStatus } from '../pwa/register';
import { useLive } from '../state/liveTelemetry';
import type { NativeStage } from '../data/showFile';
import type { AudioMetrics, RigConfig, ShowState } from '../types/show';
import { computeVenueBounds } from '../data/venueBounds';
import type { CinemaLookInput, CinemaWalkOffset } from './cinemaLookInput';
import type { SbsStereoMode } from './sbsStereoView';
import type { SpatialPaGraph } from './spatialPaGraph';
import {
  canResizeXrPicture, defaultXrQualityProfile, loadXrQualityProfile, snapYaw, viewpointHeadPose, xrShowPicture, type XrEyeMode,
} from './audienceExperience';
import { requestAudienceSession, WEBXR_REFERENCE_SPACE, webXrErrorMessage } from './webXrAudience';
import { parseXrLinkSettings, requestXrFrameRate } from './xrLinkSettings';
import type { VisitData, VisitRecorder } from './xrVisitReport';
import type { PreparedTrack, XrShowAudio } from './xrShowAudio';
import type { AssetBundleReference } from '../data/bundleAssets';
import type { XrTakePlayer } from './xrTakePlayer';
import { XrVisibilityPauseController, type XrVisibilityBlockReason } from './xrVisibility';
import {
  deriveXrCustomAmbience,
  deriveXrShowViewpoints,
  ensureClearXrViewpoints,
  nextClearXrViewpoint,
  type XrShowViewpoint,
} from './xrShowChoreography';
import { isEasyStageRig } from '../data/concertLighting';
import { isSignalTower, SIGNAL_TOWER, SIGNAL_TOWER_STAGE } from '../data/signalTower';
import { createXrLookDeckState, evaluateXrLookDeck, stepXrLookDeck, type XrLookDeckState } from './xrShowLooks';
import type { XrStageBuild } from './xrStageBuild';
import type { EasyRecipe } from '../data/easyBuild';
import {
  clampCinemaPitch,
  createXrShowGamepadState,
  pollXrShowGamepads,
  shouldHandleXrShowKey,
  XR_SHOW_CONTROL_ROWS,
  XR_SHOW_INTERMISSION_FADE_MS,
  XR_SHOW_INTERMISSION_HOLD_MS,
  XR_SHOW_INTERMISSION_WATCHDOG_MS,
  XR_SHOW_RETRY_CONTROL,
  XR_SHOW_SAFETY_LABEL,
  XR_SHOW_SNAP_FADE_MS,
  XR_SHOW_SHOW_HUD_CONTROL,
  XR_SHOW_SPATIAL_HINT_LABEL,
  type XrShowActionId,
} from './xrShowInput';
import type { WebXrShowScene } from './xrShowScene';

const XR_LINK = parseXrLinkSettings(typeof location === 'undefined' ? '' : location.search);
const loadVisitReport = () => import('./VisitReport');
const VisitReportBlock = lazy(() => loadVisitReport().then((m) => ({ default: m.VisitReport })));
const DetroitOfflineAudio = lazy(() => import('./DetroitOfflineAudio').catch((error) => {
  console.warn('Could not load Detroit offline audio controls', error);
  return { default: () => <p className="xr-notice">Offline audio controls unavailable.</p> };
}));
const OpenOnQuest = lazy(() => import('./OpenOnQuest').catch(() => ({ default: () => null })));
const OPENING = getDemoPosition(0);
const XR_MODEL_LOAD_ESCAPE_MS = 15_000;
const SPATIAL_HINT_STORAGE_KEY = 'stageforge.xr.spatialHintDismissed';

function readSpatialHintDismissed(): boolean {
  try {
    return window.localStorage.getItem(SPATIAL_HINT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSpatialHintDismissed(): void {
  try {
    window.localStorage.setItem(SPATIAL_HINT_STORAGE_KEY, '1');
  } catch {
    // Ignore restricted/private storage errors.
  }
}
const SILENT: AudioMetrics = {
  source: 'none', trackName: '', playing: false, energy: 0, bass: 0, mid: 0, high: 0,
  beat: false, beatPulse: 0, drop: false, spectrum: new Float32Array(32), demo: OPENING,
};

type ShowMode = 'landing' | 'xr' | 'cinema';
type ShowPhase = 'loading' | 'ready' | 'entering' | 'orienting' | 'running' | 'exiting' | 'unavailable';
type ShowAction = (id: XrShowActionId) => void;

const AUDIO_LABELS: Record<XrShowAudio['state'], string> = {
  ready: 'Audio ready', orienting: 'Starting audio', playing: 'Playing', paused: 'Paused',
  'retry-needed': 'Audio needs a tap', ended: 'Show complete',
};

async function supportsImmersiveVr(): Promise<boolean> {
  try {
    return await navigator.xr?.isSessionSupported('immersive-vr') ?? false;
  } catch {
    return false;
  }
}

function XrEyeIcon({ hidden }: { hidden: boolean }) {
  return hidden ? (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c6.4 0 10 8 10 8a18.5 18.5 0 0 1-2.2 3.2" />
      <path d="M6.6 6.6A13.5 13.5 0 0 0 2 12s3.6 8 10 8a9.7 9.7 0 0 0 5.4-1.6" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}

export function XrShowApp() {
  const pwaStatus = useLive(stageForgePwaStatus);
  const shell = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const fade = useRef<HTMLDivElement>(null);
  const enter = useRef<(requested: Exclude<ShowMode, 'landing'>) => void>(() => {});
  const activate = useRef<ShowAction>(() => {});
  const selectShow = useRef<(nextShowId: ConcertShowId, nextActIndex?: number) => void>(() => {});
  const jumpToAct = useRef<(targetIndex: number) => void>(() => {});
  const cycleSbsMode = useRef<() => void>(() => {});
  const continueWithPlaceholders = useRef<() => void>(() => {});
  const openBundleFile = useRef<(file: File | null) => void>(() => {});
  const bundleInputRef = useRef<HTMLInputElement>(null);
  const [visit, setVisit] = useState<VisitData | null>(null);
  const [keepCopied, setKeepCopied] = useState(false);
  const [keepManual, setKeepManual] = useState(false);
  const keepCopyTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(keepCopyTimer.current), []);
  const [view, setView] = useState({
    mode: 'landing' as ShowMode, phase: 'loading' as ShowPhase, immersive: false, xrCapable: false, notice: '',
    isCustom: false, isEasyBuild: false, hasTake: false, title: 'Signal Tower',
    builtRecipe: null as EasyRecipe | null,
    builtEncoded: '',
    builtPublicUrl: '',
    urlWriteFailed: false,
    initialBuildEncoded: '',
    lookLabel: 'Auto Show', lookMode: 'auto' as 'take' | 'auto' | 'static', lookIndex: 0, lookCount: 1,
    takeDurationSeconds: 0, bundleLoading: false,
    showId: 'signal-tower' as ConcertShowId, actIndex: 0, actLoading: false,
    actNumber: 1, actCount: DETROIT_CONCERT_ACTS.length,
    actTitle: DETROIT_CONCERT_ACTS[0].title, venueLabel: DETROIT_CONCERT_ACTS[0].venueLabel,
    intermissionKicker: '', intermissionTitle: '', intermissionSubtitle: '',
    modelsLoading: 0, modelsTotal: 0, canContinueWithPlaceholders: false,
    sectionLabel: OPENING.label, bar: 1, totalBars: OPENING.totalBars, timeSeconds: 0, sectionProgress: 0,
    audioState: 'ready' as XrShowAudio['state'], audioRetryNeeded: false, muted: false,
    viewpoint: '', viewpointLabel: '', nextViewpointLabel: '', destinationLabel: '',
    crowdDanceMode: 'auto' as CrowdDanceMode, eyeMode: 'standing' as XrEyeMode, vignette: false, hudOpen: true,
    spatialAudioEnabled: false, crowdBedEnabled: false, spatialHintDismissed: readSpatialHintDismissed(),
    spatialAudioNotice: '',
    sbsMode: 'off' as SbsStereoMode,
  });

  useEffect(() => {
    const container = shell.current!;
    const canvasHost = viewport.current!;
    const curtain = fade.current!;
    const abort = new AbortController();
    let unmounted = false;
    const gamepads = createXrShowGamepadState();
    const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let engine: StageEngine | undefined;
    let walkSpectacleAssets: AssetBundleReference | null = null;
    const releaseSpectacle = () => { walkSpectacleAssets?.release(); walkSpectacleAssets = null; };
    let audio: XrShowAudio | undefined;
    let takePlayer: XrTakePlayer | null = null;
    let lastTakeAppliedLook: ShowState | null = null;
    let settledStaticLookIndex: number | null = null;
    let takeAutoElapsedSec = 0;
    let hasTake = false;
    let bundleLoading = false;
    const visibilityPause = new XrVisibilityPauseController();
    let scene: WebXrShowScene | null = null;
    let resizeIgnored = false;
    let viewpoints: XrShowViewpoint[] = [];
    let currentViewpoint: XrShowViewpoint | undefined;
    let lastCrowdSeatKey = '';
    let lastCrowdSeatEngine: StageEngine | null = null;
    let activeRig: RigConfig = SIGNAL_TOWER;
    let activeStage: NativeStage | undefined = SIGNAL_TOWER_STAGE;
    let isCustom = false;
    let isEasyBuild = false;
    let canBuild = false;
    let easyBuildMod: typeof import('../data/easyBuild') | null = null;
    let easyShareMod: typeof import('../data/easyShare') | null = null;
    let buildShowState: ShowState | null = null;
    let stageBuildModPromise: Promise<typeof import('./xrStageBuild')> | null = null;
    let xrSessionGen = 0;
    let pendingBuildRig: RigConfig | null = null;
    const initialSearch = new URLSearchParams(location.search);
    const initialBuildEncoded = initialSearch.get('build') ?? '';
    type BuiltStageRef = { recipe: EasyRecipe; encoded: string; publicUrl: string };
    let builtStage: BuiltStageRef | null = null;
    let buildSaveNotice = '';
    let urlWriteFailed = false;
    type XrBuildState = {
      phase: 'loading' | 'on' | 'leaving';
      before: EasyRecipe;
      draft: EasyRecipe;
      tool: XrStageBuild | null;
      commitFinish: typeof import('./xrStageBuild').commitXrBuildFinish | null;
      sessionGen: number;
      urlBeforeBuild: string;
      builtBefore: BuiltStageRef | null;
      urlWriteFailedBefore: boolean;
      changed: boolean;
    };
    let buildState: XrBuildState | null = null;

    function buildKeepSearch(encoded: string): string {
      const nextUrl = new URL(location.href);
      const preserveProbe = nextUrl.searchParams.has('probe');
      const preserveNoSw = nextUrl.searchParams.has('no-sw');
      nextUrl.search = '';
      nextUrl.searchParams.set('build', encoded);
      if (preserveProbe) nextUrl.searchParams.set('probe', '');
      if (preserveNoSw) nextUrl.searchParams.set('no-sw', '');
      return `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
    }

    function commitDraftToUrl(recipe: EasyRecipe, writeHistory = true) {
      if (!easyShareMod) {
        builtStage = { recipe, encoded: '', publicUrl: '' };
        urlWriteFailed = true;
        return;
      }
      try {
        const encoded = easyShareMod.encodeEasyRecipe(recipe);
        const publicUrl = easyShareMod.easyShareUrl(recipe, location);
        builtStage = { recipe, encoded, publicUrl };
        if (!writeHistory) {
          urlWriteFailed = true;
          return;
        }
        try {
          history.replaceState(null, '', buildKeepSearch(encoded));
          urlWriteFailed = false;
        } catch {
          urlWriteFailed = true;
        }
      } catch {
        builtStage = { recipe, encoded: '', publicUrl: '' };
        urlWriteFailed = true;
      }
    }
    let showId: ConcertShowId = 'signal-tower';
    let actIndex = 0;
    let actLoading = false;
    let title = 'Signal Tower';
    let lookDeck: XrLookDeckState | null = null;
    let signalTowerPrepared: PreparedTrack | null = null;
    let signalTowerLoaded = false;
    const actCache = new Map<string, PreparedTrack>();
    const prefetchFailedAt = new Map<string, number>();
    const PREFETCH_RETRY_COOLDOWN_MS = 15_000;
    let actFetchAbort: AbortController | null = null;
    let prefetchAbort: AbortController | null = null;
    let prefetchActId: string | null = null;
    let pendingScenery: Promise<unknown> | null = null;
    let transitionGen = 0;
    let autoAdvancedActIndex = -1;
    let mode: ShowMode = 'landing';
    let phase: ShowPhase = 'loading';
    let xrSupported = false;
    let ready = false;
    let notice = '';
    let modelsLoading = 0;
    let modelsTotal = 0;
    let canContinueWithPlaceholders = false;
    let xrAdmissionDecision: {
      entryAllowed: boolean;
      admittedCount: number;
      placeholderCount: number;
      budgetDowngradedCount: number;
      projectedCalls: number;
      projectedTriangles: number;
      maxCalls: number;
      maxTriangles: number;
      notice: string | null;
    } | null = null;
    const canEnterXr = () => xrSupported && xrAdmissionDecision?.entryAllowed === true;
    let eyeMode: XrEyeMode = 'standing';
    let crowdDanceMode: CrowdDanceMode = 'auto';
    let vignette = false;
    let hudOpen = true;
    let fullscreenEntered = false;
    let yaw = 0;
    let lookYaw = 0;
    let lookPitch = 0;
    let walkOffset: CinemaWalkOffset = { x: 0, y: 0, z: 0 };
    let spatialAudioEnabled = false;
    let crowdBedEnabled = false;
    let sbsMode: SbsStereoMode = 'off';
    let desiredSbsMode: SbsStereoMode = 'off';
    let sbsReqGen = 0;
    let spatialHintDismissed = readSpatialHintDismissed();
    let spatialAudioGen = 0;
    let spatialGraph: SpatialPaGraph | null = null;
    let spatialAudioNotice = '';
    let cinemaLookGen = 0;
    let cinemaLook: CinemaLookInput | null = null;
    let lastGamepadPollMs = performance.now();
    const audioPosScratch = { x: 0, y: 0, z: 0 };
    const audioFwdScratch = { x: 0, y: 0, z: -1 };
    const audioUpScratch = { x: 0, y: 1, z: 0 };
    let blink: { start: number; apply: (() => void) | null; destinationLabel: string | null } | null = null;
    let intermission: {
      phase: 'out' | 'hold' | 'in';
      start: number;
      kicker: string;
      title: string;
      subtitle: string;
      readyToReveal: boolean;
      onBlackout: (() => void) | null;
    } | null = null;
    let actTrackSwapPending = false;
    let visitRec: VisitRecorder | null = null;
    let visitEntryGen = 0;
    let lastUpdate = 0;
    let updateQueued = false;
    let animationFrame = 0;
    const hudStatus = {
      sectionLabel: OPENING.label, lookLabel: 'Auto Show', lookIndex: 0, crowdDanceLabel: CROWD_DANCE_MODE_LABELS.auto,
      bar: 1, totalBars: OPENING.totalBars, timeSeconds: 0, sectionProgress: 0,
      audioState: 'ready' as XrShowAudio['state'], audioRetryNeeded: false, playing: false, muted: false,
      orientationFadeProgress: 0, orientationFadeComplete: false,
      concertActive: false, actNumber: 1, actCount: DETROIT_CONCERT_ACTS.length,
      actTitle: DETROIT_CONCERT_ACTS[0].title, venueLabel: DETROIT_CONCERT_ACTS[0].venueLabel,
      spatialAudioEnabled: false, crowdBedEnabled: false, spatialHintDismissed,
      spatialAudioNotice: '',
    };

    function dismissSpatialHint() {
      if (spatialHintDismissed) return;
      spatialHintDismissed = true;
      writeSpatialHintDismissed();
      publish();
    }

    function detachSpatialAudio() {
      spatialAudioGen++;
      spatialAudioEnabled = false;
      crowdBedEnabled = false;
      spatialAudioNotice = '';
      if (audio) {
        audio.attachOutputExtension(null);
      } else {
        spatialGraph?.dispose();
      }
      spatialGraph = null;
    }

    async function setSpatialAudioEnabled(enabled: boolean): Promise<boolean> {
      const want = Boolean(enabled);
      if (!want) {
        detachSpatialAudio();
        publish();
        return false;
      }
      if (!spatialHintDismissed) {
        spatialHintDismissed = true;
        writeSpatialHintDismissed();
      }
      if (!audio) return false;
      // Preserve user activation stack: resume suspended AudioContext synchronously before lazy import.
      const existingCtx = audio.getAudioContext();
      if (existingCtx.state === 'suspended') {
        void existingCtx.resume().catch(() => {});
      }
      const gen = ++spatialAudioGen;
      spatialAudioEnabled = true;
      spatialAudioNotice = '';
      publish();

      try {
        const mod = await import('./spatialPaGraph');
        if (abort.signal.aborted || gen !== spatialAudioGen || !spatialAudioEnabled || !audio) return false;
        const ctx = audio.getAudioContext();
        if (abort.signal.aborted || gen !== spatialAudioGen || !spatialAudioEnabled) {
          spatialAudioEnabled = false;
          publish();
          return false;
        }
        const graph = new mod.SpatialPaGraph(ctx, activeRig, {
          isXr: mode === 'xr',
          authoredHangs: activeStage?.layout?.hangs,
          crowdBed: crowdBedEnabled,
        });
        spatialGraph = graph;
        audio.attachOutputExtension(graph, (ok) => {
          if (!ok && !abort.signal.aborted && gen === spatialAudioGen && spatialGraph === graph) {
            detachSpatialAudio();
            spatialAudioNotice = 'Spatial audio unavailable — using direct stereo sound.';
            publish();
          }
        });
        if (spatialGraph !== graph) return false;
        if (engine && mode !== 'xr') {
          engine.getCameraPoseForAudio(audioPosScratch, audioFwdScratch, audioUpScratch);
          graph.updateListenerPose(audioPosScratch, audioFwdScratch, audioUpScratch, performance.now());
        }
        publish();
        return true;
      } catch {
        if (gen === spatialAudioGen && !abort.signal.aborted) {
          detachSpatialAudio();
          spatialAudioNotice = 'Spatial audio unavailable — using direct stereo sound.';
          publish();
        }
        return false;
      }
    }

    function setCrowdBedEnabled(enabled: boolean) {
      crowdBedEnabled = Boolean(enabled) && spatialAudioEnabled;
      spatialGraph?.setCrowdBedEnabled(crowdBedEnabled);
      publish();
    }

    async function setSbsMode(next: SbsStereoMode): Promise<SbsStereoMode> {
      const gen = ++sbsReqGen;
      desiredSbsMode = next;
      if (!engine || mode !== 'cinema') {
        desiredSbsMode = 'off';
        sbsMode = 'off';
        if (engine && engine.getSbsMode() !== 'off') {
          await engine.setSbsMode('off').catch(() => {});
        }
        publish();
        return 'off';
      }
      try {
        const applied = await engine.setSbsMode(next);
        if (abort.signal.aborted) return 'off';
        sbsMode = applied;
        if (gen === sbsReqGen) {
          desiredSbsMode = applied;
        }
        publish();
        return applied;
      } catch {
        if (abort.signal.aborted) return 'off';
        const current = engine.getSbsMode();
        sbsMode = current;
        if (gen === sbsReqGen) {
          desiredSbsMode = current;
        }
        publish();
        return current;
      }
    }

    cycleSbsMode.current = () => {
      const next: SbsStereoMode = desiredSbsMode === 'off' ? 'half' : desiredSbsMode === 'half' ? 'full' : 'off';
      desiredSbsMode = next;
      void setSbsMode(next).catch(() => {});
    };

    function disposeCinemaLook() {
      cinemaLookGen++;
      cinemaLook?.dispose();
      cinemaLook = null;
      lookYaw = 0;
      lookPitch = 0;
      walkOffset = { x: 0, y: 0, z: 0 };
    }

    function clampCinemaWalkOffset(next: CinemaWalkOffset): CinemaWalkOffset {
      if (!currentViewpoint) return { x: 0, y: 0, z: 0 };
      const base = viewpointHeadPose(currentViewpoint, eyeMode, yaw + lookYaw).position;
      const bounds = computeVenueBounds(activeRig);
      const maxX = Math.max(12, bounds.halfWidth - 1.0);
      const minZ = -Math.max(12, activeRig.stageDepth * 0.5 + 8);
      const maxZ = Math.max(24, bounds.rearZ - 1.0);
      const maxY = bounds.ceilingY !== null ? Math.max(8, bounds.ceilingY - 1.2) : 28;
      const worldX = Math.max(-maxX, Math.min(maxX, base.x + next.x));
      const worldY = Math.max(0.65, Math.min(maxY, base.y + next.y));
      const worldZ = Math.max(minZ, Math.min(maxZ, base.z + next.z));
      return {
        x: worldX - base.x,
        y: worldY - base.y,
        z: worldZ - base.z,
      };
    }

    function mountCinemaLook() {
      disposeCinemaLook();
      const gen = ++cinemaLookGen;
      void import('./cinemaLookInput').then((mod) => {
        if (abort.signal.aborted || gen !== cinemaLookGen || mode !== 'cinema') return;
        cinemaLook = new mod.CinemaLookInput({
          target: container,
          isActive: () => mode === 'cinema' && phase !== 'exiting' && !intermission,
          isXrActive: () => mode === 'xr' || Boolean(engine?.isWebXrSessionActive()),
          basePitchRad: () => currentViewpoint?.pitchRad ?? 0,
          getYawRad: () => (currentViewpoint?.yawRad ?? 0) + yaw + lookYaw,
          clampOffset: clampCinemaWalkOffset,
          onLookChange: (nextLookYaw, nextLookPitch) => {
            lookYaw = nextLookYaw;
            lookPitch = nextLookPitch;
            setCinemaPose();
          },
          onMoveChange: (nextMove) => {
            walkOffset = nextMove;
            setCinemaPose();
          },
          onResetView: () => activate.current('reset'),
        });
      }).catch(() => {
        // Keep Cinema usable even if optional look input fails to load.
      });
    }

    function putActCache(actId: string, track: PreparedTrack, keepAlsoId?: string) {
      actCache.set(actId, track);
      if (actCache.size > 2) {
        for (const key of actCache.keys()) {
          if (key !== actId && key !== keepAlsoId) {
            actCache.delete(key);
            if (actCache.size <= 2) break;
          }
        }
      }
    }

    function abortActFetches() {
      actFetchAbort?.abort();
      actFetchAbort = null;
      prefetchAbort?.abort();
      prefetchAbort = null;
      prefetchActId = null;
    }

    function prepareConcertScenery(actId: string | null) {
      const pending = engine!.setDetroitActOpticalScenery(actId, { skipCrowdRebuild: actId === null });
      pendingScenery = pending;
      const settled = () => {
        if (pendingScenery === pending) pendingScenery = null;
      };
      return pending.then(settled, settled);
    }

    function applyConcertVenue(act: ConcertActSpec, preserveSeat: boolean, preferredOverride?: string): XrShowViewpoint | undefined {
      if (!engine) return currentViewpoint;
      const bundle = resolveConcertActStage(act);
      activeRig = bundle.rig;
      activeStage = bundle.stage;
      xrAdmissionDecision = null;
      const ambience = isSignalTower(bundle.rig) ? undefined : deriveXrCustomAmbience(bundle.rig, true);
      engine.setXrCustomAmbience(ambience);
      engine.rebuildRig(bundle.rig, bundle.stage);
      void prepareConcertScenery(act.id);
      engine.previewRig();
      spatialGraph?.configureVenue(bundle.rig, { isXr: mode === 'xr', authoredHangs: bundle.stage?.layout?.hangs });
      const { foh, obstacles } = engine.getWebXrViewpointContext();
      viewpoints = ensureClearXrViewpoints(deriveXrShowViewpoints(bundle.rig, foh, obstacles), bundle.rig, foh);
      const preferredId = preserveSeat ? (preferredOverride ?? currentViewpoint?.id) : 'foh';
      currentViewpoint = pickPreservedViewpoint(viewpoints, preferredId);
      yaw = 0;
      lookYaw = 0;
      lookPitch = 0;
      walkOffset = { x: 0, y: 0, z: 0 };
      cinemaLook?.reset(false);
      if (mode !== 'xr') setCinemaPose();
      return currentViewpoint;
    }

    function applyOwnStage(rig: RigConfig, preserveSeat = true, preferredOverride?: string): XrShowViewpoint | undefined {
      if (!engine) return currentViewpoint;
      activeRig = rig;
      activeStage = undefined;
      xrAdmissionDecision = null;
      engine.setXrCustomAmbience(deriveXrCustomAmbience(rig, true));
      engine.rebuildRig(rig, undefined);
      engine.previewRig();
      spatialGraph?.configureVenue(rig, { isXr: mode === 'xr' });
      const { foh, obstacles } = engine.getWebXrViewpointContext();
      viewpoints = ensureClearXrViewpoints(deriveXrShowViewpoints(rig, foh, obstacles), rig, foh);
      const preferredId = preserveSeat ? (preferredOverride ?? currentViewpoint?.id) : 'foh';
      currentViewpoint = pickPreservedViewpoint(viewpoints, preferredId);
      yaw = 0;
      lookYaw = 0;
      lookPitch = 0;
      walkOffset = { x: 0, y: 0, z: 0 };
      cinemaLook?.reset(false);
      if (mode !== 'xr') setCinemaPose();
      return currentViewpoint;
    }

    function startBuild() {
      if (!scene || !engine || !easyBuildMod || !buildShowState || !canBuild || buildState !== null || mode !== 'xr') return;
      const before = easyBuildMod.recipeFromRig(activeRig, buildShowState);
      if (!before) {
        scene.setBuildUnavailable();
        return;
      }
      const sessionGen = xrSessionGen;
      const state: XrBuildState = {
        phase: 'loading',
        before,
        draft: structuredClone(before),
        tool: null,
        commitFinish: null,
        sessionGen,
        urlBeforeBuild: location.href,
        builtBefore: builtStage,
        urlWriteFailedBefore: urlWriteFailed,
        changed: false,
      };
      buildState = state;
      const shareReady = easyShareMod
        ? Promise.resolve(easyShareMod)
        : import('../data/easyShare').then((m) => {
          easyShareMod = m;
          return m;
        }).catch(() => null);
      const modPromise = stageBuildModPromise ?? (stageBuildModPromise = import('./xrStageBuild'));
      void Promise.all([modPromise, shareReady])
        .then(([buildMod]) => {
          const BuildTool = buildMod.XrStageBuild;
          state.commitFinish = buildMod.commitXrBuildFinish;
          if (buildState !== state || state.sessionGen !== xrSessionGen || !scene || !engine || !easyBuildMod) return;
          const activeScene = scene;
          const mod = easyBuildMod;
          activeScene.beginIntermission('YOUR STAGE', 'Build', 'Point and pull the trigger', () => {
            if (buildState !== state || state.sessionGen !== xrSessionGen || !engine || scene !== activeScene) {
              return;
            }
            try {
              const bareRecipe: EasyRecipe = { ...state.before, crowd: 0, pieces: [] };
              delete bareRecipe.pieces;
              const bareRig = mod.buildRigFromRecipe(bareRecipe);
              applyOwnStage(bareRig, true, 'on-stage');
              const tool = new BuildTool(state.before, (nextRecipe) => {
                if (buildState === state && state.phase === 'on') {
                  state.draft = nextRecipe;
                  state.changed = true;
                  commitDraftToUrl(nextRecipe);
                }
              });
              state.tool = tool;
              state.phase = 'on';
              activeScene.setBuildTool(tool);
              currentViewpoint = activeScene.finishIntermission(viewpoints, 'Ready', 'on-stage');
            } catch {
              try {
                applyOwnStage(mod.buildRigFromRecipe(state.before), true, 'foh');
              } catch { /* fallback handled by watchdog */ }
              state.tool?.dispose();
              buildState = null;
              activeScene.setBuildTool(null);
              currentViewpoint = activeScene.finishIntermission(viewpoints, 'Ready');
            }
          });
        })
        .catch(() => {
          if (stageBuildModPromise === modPromise) stageBuildModPromise = null;
          if (buildState === state) buildState = null;
          if (state.sessionGen === xrSessionGen && scene) {
            scene.setBuildUnavailable();
          }
        });
    }

    function restoreBuildSnapshot(state: XrBuildState, preserveBuilt = false) {
      if (!preserveBuilt) {
        builtStage = state.builtBefore;
        urlWriteFailed = state.urlWriteFailedBefore;
      } else {
        urlWriteFailed = true;
      }
      try {
        history.replaceState(null, '', state.urlBeforeBuild);
      } catch {
        urlWriteFailed = true;
      }
    }

    function finishBuild(save: boolean) {
      if (!scene || !engine || !easyBuildMod || !buildState || buildState.phase !== 'on' || mode !== 'xr') return;
      const state = buildState;
      const mod = easyBuildMod;
      state.phase = 'leaving';
      if (!save) {
        state.draft = state.before;
        state.changed = false;
        buildSaveNotice = '';
        restoreBuildSnapshot(state);
      } else if (state.tool) {
        state.draft = state.tool.result();
        if (state.changed) commitDraftToUrl(state.draft);
      }
      const targetRecipe = save ? state.draft : state.before;
      const activeScene = scene;
      activeScene.beginIntermission('YOUR STAGE', 'Building', 'Setting up your stage…', () => {
        if (buildState !== state || state.sessionGen !== xrSessionGen || !engine || scene !== activeScene) {
          return;
        }
        let banner = 'Ready';
        const prevNotice = buildSaveNotice;
        try {
          if (state.commitFinish) {
            const result = state.commitFinish(
              save,
              state.changed,
              () => applyOwnStage(mod.buildRigFromRecipe(targetRecipe), true),
              () => applyOwnStage(mod.buildRigFromRecipe(state.before), true),
            );
            banner = result.banner;
            buildSaveNotice = result.notice;
            if (result.restorePreviousUrl) {
              restoreBuildSnapshot(state, result.preserveDraft);
              if (result.preserveDraft && !builtStage) commitDraftToUrl(state.draft, false);
              else if (!result.preserveDraft) {
                state.draft = state.before;
                state.changed = false;
              }
            }
          } else {
            try {
              applyOwnStage(mod.buildRigFromRecipe(targetRecipe), true);
              buildSaveNotice = '';
            } catch {
              try {
                applyOwnStage(mod.buildRigFromRecipe(state.before), true);
              } catch { /* keep watchdog reveal */ }
              if (save && state.changed) {
                restoreBuildSnapshot(state, true);
                if (!builtStage) commitDraftToUrl(state.draft, false);
                buildSaveNotice = 'Your new stage couldn\u2019t load in VR. Your previous stage is still shown, and your draft is saved below.';
                banner = 'Restored';
              }
            }
          }
        } finally {
          activeScene.setBuildTool(null);
          state.tool?.dispose();
          state.tool = null;
          buildState = null;
          currentViewpoint = activeScene.finishIntermission(viewpoints, banner);
          if (buildSaveNotice || prevNotice !== buildSaveNotice) publish();
        }
      });
    }

    function checkXrAdmission() {
      if (!engine || engine.isContextLost()) {
        xrAdmissionDecision = null;
        return;
      }
      const decision = engine.applyXrModelBudgetAdmission('xr-show');
      const loadErrors = new Set(Object.values(engine.userModelLoadStatus().loadErrors ?? {}));
      xrAdmissionDecision = {
        entryAllowed: decision.entryAllowed,
        admittedCount: decision.admittedIds.size,
        placeholderCount: decision.placeholderIds.size,
        budgetDowngradedCount: decision.budgetDowngradedCount,
        projectedCalls: decision.projectedCalls,
        projectedTriangles: decision.projectedTriangles,
        maxCalls: decision.maxCalls,
        maxTriangles: decision.maxTriangles,
        notice: [decision.notice, ...loadErrors].filter(Boolean).join(' ') || null,
      };
    }

    function startPrefetchAct(nextAct: ConcertActSpec) {
      if (abort.signal.aborted || actCache.has(nextAct.id) || prefetchActId === nextAct.id) return;
      const lastFail = prefetchFailedAt.get(nextAct.id);
      if (lastFail !== undefined && performance.now() - lastFail < PREFETCH_RETRY_COOLDOWN_MS) return;
      prefetchAbort?.abort();
      const controller = new AbortController();
      prefetchAbort = controller;
      prefetchActId = nextAct.id;
      const currentActId = getConcertAct(actIndex).id;
      void fetchConcertActAudio(import.meta.env.BASE_URL, location.href, nextAct, controller.signal)
        .then((prepared) => {
          if (controller.signal.aborted || abort.signal.aborted) return;
          prefetchFailedAt.delete(nextAct.id);
          putActCache(nextAct.id, prepared, currentActId);
        })
        .catch(() => {
          if (!controller.signal.aborted && !abort.signal.aborted) {
            prefetchFailedAt.set(nextAct.id, performance.now());
          }
        })
        .finally(() => {
          if (prefetchAbort === controller) {
            prefetchAbort = null;
            prefetchActId = null;
          }
        });
    }

    function isTakeModeActive(): boolean {
      return Boolean(takePlayer && lookDeck && lookDeck.looks[lookDeck.index]?.mode === 'take');
    }

    function isPlaybackRunning(): boolean {
      if (mode === 'landing' || phase === 'exiting') return false;
      if (intermission !== null) return true;
      if (isTakeModeActive() && takePlayer) {
        return takePlayer.getStatus().playing || Boolean(audio && !audio.orientationFadeComplete);
      }
      return audio?.state === 'playing' || audio?.state === 'orienting';
    }

    function applyVisibilityBlock(reason: XrVisibilityBlockReason, blocked: boolean) {
      if (mode === 'landing') return;
      const action = visibilityPause.setBlocked(reason, blocked, isPlaybackRunning());
      audio?.setVisibilityBlocked(visibilityPause.isBlocked());
      if (phase === 'exiting') return;
      if (action === 'pause') {
        if (isTakeModeActive() && takePlayer) {
          takePlayer.pause();
        } else {
          audio?.pauseForIntermission();
        }
        publish();
      } else if (action === 'resume') {
        if (actTrackSwapPending) {
          publish();
          return;
        }
        if (isTakeModeActive() && takePlayer) {
          if (audio && !audio.orientationFadeComplete) {
            audio.resumeFromVisibility();
          } else {
            takePlayer.play(true);
          }
        } else {
          audio?.resumeFromVisibility();
        }
        publish();
      }
    }

    function handleStepLook(delta: -1 | 1) {
      if (!lookDeck) return;
      visibilityPause.cancelAutoResume();
      const now = performance.now();
      const prevMode = lookDeck.looks[lookDeck.index]?.mode;
      if (prevMode === 'take' && takePlayer) {
        const liveTakeLook = takePlayer.currentLook(now);
        lookDeck.lastLevels = {
          beamIntensity: liveTakeLook.beamIntensity,
          washIntensity: liveTakeLook.washIntensity,
        };
      }
      const nextEntry = stepXrLookDeck(lookDeck, delta, now);
      settledStaticLookIndex = null;
      if (takePlayer) {
        if (prevMode === 'take' && nextEntry.mode !== 'take') {
          takePlayer.deactivate(now);
          lastTakeAppliedLook = null;
        } else if (prevMode !== 'take' && nextEntry.mode === 'take') {
          lastTakeAppliedLook = null;
          takePlayer.activate(now);
        }
      }
      publish();
    }

    function handlePlayPause() {
      visibilityPause.cancelAutoResume();
      if (isTakeModeActive() && takePlayer) {
        takePlayer.togglePlayback();
      } else {
        audio?.togglePlayback();
      }
    }

    function handlePrevSection() {
      if (isTakeModeActive() && takePlayer) {
        takePlayer.prevMarkerOrStep();
      } else {
        audio?.prevSection();
      }
    }

    function handleNextSection() {
      if (isTakeModeActive() && takePlayer) {
        takePlayer.nextMarkerOrStep();
      } else {
        audio?.nextSection();
      }
    }

    function handleSeekBySeconds(deltaSeconds: number) {
      if (isTakeModeActive() && takePlayer) {
        takePlayer.seekBySeconds(deltaSeconds);
      } else {
        audio?.seekBySeconds(deltaSeconds);
      }
    }

    function handleRestart() {
      visibilityPause.cancelAutoResume();
      if (isTakeModeActive() && takePlayer) {
        takePlayer.restart();
      } else {
        audio?.restart();
      }
    }

    function status() {
      const position = audio?.position ?? OPENING;
      const concertActive = !isCustom && showId === DETROIT_CONCERT_ID;
      const act = getConcertAct(actIndex);
      const takeActive = isTakeModeActive() && takePlayer !== null;
      const takeSnap = takeActive ? takePlayer!.getStatus() : null;
      hudStatus.sectionLabel = takeSnap ? takeSnap.label : position.label;
      hudStatus.lookIndex = lookDeck?.index ?? 0;
      hudStatus.lookLabel = lookDeck?.looks[lookDeck.index]?.label ?? 'Auto Show';
      hudStatus.crowdDanceLabel = CROWD_DANCE_MODE_LABELS[crowdDanceMode];
      hudStatus.bar = takeSnap ? 1 : position.bar + 1;
      hudStatus.totalBars = takeSnap ? 1 : position.totalBars;
      hudStatus.timeSeconds = takeSnap ? takeSnap.timeMs / 1000 : (audio?.playbackSeconds ?? 0);
      hudStatus.sectionProgress = takeSnap ? takeSnap.progress : position.sectionProgress;
      hudStatus.audioState = takeSnap ? takeSnap.state : (audio?.state ?? 'ready');
      hudStatus.audioRetryNeeded = audio?.audioRetryNeeded ?? false;
      hudStatus.playing = takeSnap ? takeSnap.playing : hudStatus.audioState === 'playing';
      hudStatus.muted = audio?.muted ?? false;
      hudStatus.orientationFadeProgress = audio?.orientationFadeProgress ?? 0;
      hudStatus.orientationFadeComplete = audio?.orientationFadeComplete ?? false;
      hudStatus.concertActive = concertActive;
      hudStatus.actNumber = act.actNumber;
      hudStatus.actCount = DETROIT_CONCERT_ACTS.length;
      hudStatus.actTitle = act.title;
      hudStatus.venueLabel = act.venueLabel;
      hudStatus.spatialAudioEnabled = spatialAudioEnabled;
      hudStatus.crowdBedEnabled = crowdBedEnabled;
      hudStatus.spatialHintDismissed = spatialHintDismissed;
      hudStatus.spatialAudioNotice = spatialAudioNotice;
      return hudStatus;
    }

    function publish() {
      if (unmounted) return;
      if (phase === 'orienting' && audio?.orientationFadeComplete) phase = 'running';
      const seat = mode === 'xr' ? (scene?.currentSeat ?? currentViewpoint) : currentViewpoint;
      const nextView = nextClearXrViewpoint(viewpoints, seat?.id);
      const activeLookEntry = lookDeck?.looks[lookDeck.index];
      const takeDurationSeconds = takePlayer ? takePlayer.getStatus().durationMs / 1000 : 0;
      setView({
        mode, phase, immersive: canEnterXr(), xrCapable: xrSupported,
        notice: [notice, buildSaveNotice, spatialAudioNotice, xrAdmissionDecision?.notice].filter(Boolean).join(' '),
        isCustom, isEasyBuild, hasTake, title,
        builtRecipe: builtStage?.recipe ?? null,
        builtEncoded: builtStage?.encoded ?? '',
        builtPublicUrl: builtStage?.publicUrl ?? '',
        urlWriteFailed,
        initialBuildEncoded: isEasyBuild ? initialBuildEncoded : '',
        lookMode: activeLookEntry?.mode ?? 'auto',
        takeDurationSeconds,
        bundleLoading,
        showId, actIndex, actLoading: actLoading || (ready && xrAdmissionDecision === null),
        intermissionKicker: intermission?.kicker ?? '',
        intermissionTitle: intermission?.title ?? '',
        intermissionSubtitle: intermission?.subtitle ?? '',
        lookCount: lookDeck?.looks.length ?? 1,
        modelsLoading, modelsTotal, canContinueWithPlaceholders,
        ...status(),
        viewpoint: seat?.id ?? '', viewpointLabel: seat?.label ?? '',
        nextViewpointLabel: nextView?.label ?? '',
        destinationLabel: blink?.destinationLabel ?? '',
        crowdDanceMode,
        eyeMode, vignette, hudOpen,
        spatialAudioEnabled, crowdBedEnabled, spatialHintDismissed,
        spatialAudioNotice,
        sbsMode,
      });
    }

    /** Four times a second while the headset draws. `publish` hardly runs in a headset, so it can't feed the report. */
    function recordVisit() {
      const now = performance.now();
      if (!visitRec || !engine || now - lastUpdate < 250) return;
      lastUpdate = now;
      const { concertActive, actNumber, sectionLabel, audioRetryNeeded, muted } = status();
      const activeLookEntry = lookDeck?.looks[lookDeck.index];
      const ownStageLabel = activeLookEntry?.builtIn === true ? activeLookEntry.label : '';
      const audioSource = audio?.source;
      visitRec.sample(
        engine.webXrDiagnostics(),
        engine.xrFallbackStep(),
        concertActive ? `Act ${actNumber}` : isCustom ? 'own stage' : 'Signal Tower',
        isCustom ? ownStageLabel : sectionLabel,
        audioSource === 'silent' ? 'silent' : audioRetryNeeded ? 'needs a tap' : muted ? 'muted' : 'on',
        undefined,
        {
          audioSource,
          inputTier: scene?.diagnostics().inputTier ?? null,
          seatId: scene?.currentSeat?.id ?? null,
        },
      );
    }

    function setCinemaPose() {
      if (currentViewpoint) {
        const pitch = lookPitch === 0
          ? currentViewpoint.pitchRad
          : clampCinemaPitch(currentViewpoint.pitchRad + lookPitch);
        const base = viewpointHeadPose(currentViewpoint, eyeMode, yaw + lookYaw);
        const offset = (walkOffset.x !== 0 || walkOffset.y !== 0 || walkOffset.z !== 0)
          ? clampCinemaWalkOffset(walkOffset)
          : walkOffset;
        const pose = offset.x === 0 && offset.y === 0 && offset.z === 0
          ? base
          : {
              position: {
                x: base.position.x + offset.x,
                y: base.position.y + offset.y,
                z: base.position.z + offset.z,
              },
              orientation: base.orientation,
            };
        engine?.setXrShowCinemaView(pose, pitch);
      }
    }

    function resetLanding(message = '') {
      visitEntryGen++;
      const finished = visitRec?.finish() ?? null;
      visitRec = null;
      if (finished) setVisit(finished);
      transitionGen++;
      abortActFetches();
      prefetchFailedAt.clear();
      disposeCinemaLook();
      detachSpatialAudio();
      desiredSbsMode = 'off';
      sbsReqGen++;
      if (sbsMode !== 'off' || engine?.getSbsMode() !== 'off') {
        sbsMode = 'off';
        void engine?.setSbsMode('off').catch(() => {});
      }
      scene?.cancelIntermission();
      if (buildState) {
        const draft = buildState.draft;
        const changed = buildState.changed;
        buildState.tool?.dispose();
        buildState.tool = null;
        buildState = null;
        if (changed) commitDraftToUrl(draft);
        if (easyBuildMod && engine) {
          try {
            const rebuilt = easyBuildMod.buildRigFromRecipe(draft);
            if (engine.isContextLost()) {
              activeRig = rebuilt;
              pendingBuildRig = rebuilt;
              xrAdmissionDecision = null;
            } else {
              applyOwnStage(rebuilt, true);
              pendingBuildRig = null;
            }
          } catch { /* keep current rig if rebuild fails */ }
        }
      }
      xrSessionGen++;
      intermission = null;
      actTrackSwapPending = false;
      autoAdvancedActIndex = -1;
      visibilityPause.reset();
      if (takePlayer) {
        if (lookDeck) {
          lookDeck.index = 0;
          lookDeck.fade = null;
        }
        takePlayer.reset();
        lastTakeAppliedLook = null;
        settledStaticLookIndex = null;
        takeAutoElapsedSec = 0;
      }
      audio?.reset();
      // This browser drew every pixel of the reserved size. The next visit reserves only what it needs.
      if (scene?.pacing.diagnostics().liveScale === 'unsupported') resizeIgnored = true;
      scene = null;
      mode = 'landing';
      phase = ready ? 'ready' : 'unavailable';
      notice = message;
      blink = null;
      curtain.style.opacity = '0';
      setCinemaPose();
      publish();
    }

    function beginOrientation() {
      if (phase !== 'entering' || abort.signal.aborted) return;
      phase = 'orienting';
      audio?.attach();
      publish();
    }

    async function exit() {
      if (mode === 'landing' || phase === 'exiting') return;
      visibilityPause.cancelAutoResume();
      const previousPhase = phase;
      phase = 'exiting';
      publish();
      if (mode === 'xr') {
        if (isTakeModeActive() && takePlayer) takePlayer.pause();
        else if (audio?.state === 'playing') audio.togglePlayback();
        await engine?.exitWebXrSession();
        if (engine?.isWebXrSessionActive()) {
          // Keep the lease if the platform has yet to confirm that the session ended.
          phase = previousPhase;
          publish();
        }
      } else {
        if (document.fullscreenElement === container) await document.exitFullscreen().catch(() => {});
        resetLanding();
      }
    }

    function fullscreen() {
      if (document.fullscreenElement !== container) {
        try {
          void container.requestFullscreen?.().catch(() => {});
        } catch {
          // Keep cinema available inside the browser viewport.
        }
      }
    }

    function onFullscreenChange() {
      if (mode !== 'cinema') return;
      if (document.fullscreenElement === container) fullscreenEntered = true;
      else if (fullscreenEntered && phase !== 'exiting') void exit();
    }

    async function endUnattachedSession(session: XRSession) {
      if (abort.signal.aborted) {
        await session.end().catch(() => {});
        return;
      }
      await new Promise<void>((resolve) => {
        const ended = () => {
          session.removeEventListener('end', ended);
          abort.signal.removeEventListener('abort', ended);
          resolve();
        };
        session.addEventListener('end', ended);
        abort.signal.addEventListener('abort', ended, { once: true });
        // A rejected end leaves the chooser closed to further entries until the provider ends it.
        void session.end().then(ended, () => {});
      });
    }

    async function attachSession(request: Promise<XRSession>) {
      let session: XRSession | undefined;
      let sessionEnded = false;
      const onSessionEnd = () => { sessionEnded = true; };
      const sceneModPromise = import('./xrShowScene');
      // Prevent unhandled rejection if `request` fails before `sceneModPromise` is awaited.
      sceneModPromise.catch(() => {});
      try {
        session = await request;
        session.addEventListener('end', onSessionEnd, { once: true });
        const { WebXrShowScene } = await sceneModPromise;
        if (abort.signal.aborted || engine?.isContextLost()) {
          audio?.reset();
          if (!sessionEnded) await endUnattachedSession(session);
          if (!abort.signal.aborted) resetLanding('The 3D renderer is restoring. Try again when it is ready.');
          return;
        }
        const picture = xrShowPicture(
          loadXrQualityProfile(navigator.userAgent),
          !resizeIgnored && canResizeXrPicture(navigator.userAgent),
          XR_LINK.pictureScale,
        );
        await engine!.enterWebXrSession(session, {
          referenceSpaceType: WEBXR_REFERENCE_SPACE,
          framebufferScale: picture.framebufferScale,
          foveation: picture.foveation,
          onXrVisibility(state) {
            if (unmounted) return;
            applyVisibilityBlock('xr', state !== 'visible');
          },
          createScene(renderer, stage, xrSession, referenceSpace) {
            // Preload lazy optics/catalog/scenery/reflection chunks at show load (never cue time); 0 GPU textures while unused.
            xrSessionGen++;
            if (canBuild && !stageBuildModPromise) {
              const p = import('./xrStageBuild');
              p.catch(() => {
                if (stageBuildModPromise === p) stageBuildModPromise = null;
              });
              stageBuildModPromise = p;
            }
            void engine?.preloadGoboAtlas();
            void engine?.preloadVerifiedFixtureCatalog();
            void engine?.preloadBeamProfileResolver();
            void engine?.preloadPixelFxSystems();
            void engine?.preloadOpticalScenery();
            void engine?.preloadSprint5Systems();
            scene = new WebXrShowScene(renderer, stage, xrSession, referenceSpace, {
              viewpoints,
              eyeMode,
              concertMode: !isCustom && showId === DETROIT_CONCERT_ID,
              picture,
              ownStage: isCustom,
              canBuild,
              spots: isEasyStageRig(activeRig) && engine
                ? () => ({
                  rig: activeRig,
                  obstacles: engine!.getWebXrViewpointContext().obstacles,
                  blocks: buildState?.tool ? (x: number, z: number) => buildState!.tool!.blocks(x, z) : undefined,
                })
                : undefined,
              actions: {
                getStatus: status,
                playPause: handlePlayPause,
                prevSection: handlePrevSection,
                nextSection: handleNextSection,
                seekBySeconds: handleSeekBySeconds,
                prevLook: () => handleStepLook(-1),
                nextLook: () => handleStepLook(1),
                cycleCrowdDance: () => {
                  crowdDanceMode = nextCrowdDanceMode(crowdDanceMode);
                  engine?.setCrowdDanceChoreography(crowdDanceMode);
                  publish();
                },
                prevAct: () => { if (showId === DETROIT_CONCERT_ID && actIndex > 0) void transitionToAct(actIndex - 1, true); },
                nextAct: () => { if (showId === DETROIT_CONCERT_ID && actIndex + 1 < DETROIT_CONCERT_ACTS.length) void transitionToAct(actIndex + 1, true); },
                jumpToAct: (idx) => { if (showId === DETROIT_CONCERT_ID) void transitionToAct(idx, true); },
                restart: handleRestart,
                mute: () => audio?.toggleMute(),
                retryAudio: () => audio?.retry(),
                toggleSpatialAudio: () => { void setSpatialAudioEnabled(!spatialAudioEnabled); },
                toggleCrowdBed: () => { setCrowdBedEnabled(!crowdBedEnabled); },
                dismissSpatialHint,
                onBuildStart: startBuild,
                onBuildDone: () => finishBuild(true),
                onBuildCancel: () => finishBuild(false),
                onHeadPose: (pos, forward, up, timeSeconds) => {
                  spatialGraph?.updateListenerPose(pos, forward, up, timeSeconds * 1000);
                },
                requestExit: () => void exit(),
                onOrientationStart: beginOrientation,
              },
            });
            return scene;
          },
          onEnded(reason) {
            if (abort.signal.aborted) return;
            resetLanding(reason === 'context-loss' ? 'The 3D renderer is restoring.' : '');
          },
        });
        if (XR_LINK.frameRate) requestXrFrameRate(session, XR_LINK.frameRate);
      } catch (error) {
        if (abort.signal.aborted) return;
        if (engine?.isWebXrSessionActive()) {
          audio?.reset();
          return;
        }
        // Any failure before StageEngine owns and ends the session must still close the granted XRSession.
        if (session && !sessionEnded) await endUnattachedSession(session);
        resetLanding(webXrErrorMessage(error));
      } finally {
        session?.removeEventListener('end', onSessionEnd);
      }
    }

    async function transitionToAct(targetIndex: number, autoplay = true) {
      if (isCustom || showId !== DETROIT_CONCERT_ID || !engine || !audio || mode === 'landing' || phase === 'exiting') return;
      visibilityPause.cancelAutoResume();
      const clamped = clampConcertActIndex(targetIndex);
      const gen = ++transitionGen;
      abortActFetches();
      const fetchAbort = new AbortController();
      actFetchAbort = fetchAbort;
      const targetAct = getConcertAct(clamped);
      const kicker = formatConcertActBadge(targetAct);
      const holdMs = prefersReducedMotion ? 200 : XR_SHOW_INTERMISSION_HOLD_MS;

      audio.pauseForIntermission();
      actTrackSwapPending = true;
      blink = null;
      autoAdvancedActIndex = -1;
      const isLandingOrExiting = () => mode === 'landing' || phase === 'exiting';

      const revealIntermission = (seatNote: string) => {
        if (gen !== transitionGen || abort.signal.aborted || isLandingOrExiting()) return;
        if (mode === 'xr' && scene) {
          currentViewpoint = scene.finishIntermission(viewpoints, seatNote);
        } else if (intermission) {
          intermission.subtitle = seatNote;
          intermission.readyToReveal = true;
        }
        publish();
      };

      const performBlackoutSwap = () => {
        if (gen !== transitionGen || abort.signal.aborted || isLandingOrExiting()) return;
        const swapStartedAt = performance.now();
        let seatNote = 'Facing Stage';
        try {
          const preferredSeatId = mode === 'xr'
            ? (scene?.diagnostics().currentViewpoint ?? currentViewpoint?.id)
            : currentViewpoint?.id;
          actIndex = clamped;
          const nextView = applyConcertVenue(targetAct, true, preferredSeatId);
          seatNote = nextView
            ? (preferredSeatId && nextView.id !== preferredSeatId
                ? `${nextView.label} (clear seat) · Facing Stage`
                : `${nextView.label} · Facing Stage`)
            : 'Facing Stage';
          if (intermission) {
            intermission.subtitle = seatNote;
            publish();
          }
        } catch {
          notice = `Could not transform venue for Act ${targetAct.actNumber}.`;
          autoAdvancedActIndex = -1;
          if (gen === transitionGen) actTrackSwapPending = false;
          revealIntermission(seatNote);
          return;
        }

        void (async () => {
          let prepared: PreparedTrack | null = actCache.get(targetAct.id) ?? null;
          let loadError = false;
          try {
            if (!prepared) {
              try {
                prepared = await fetchConcertActAudio(import.meta.env.BASE_URL, location.href, targetAct, fetchAbort.signal);
                if (gen !== transitionGen || abort.signal.aborted) return;
                prefetchFailedAt.delete(targetAct.id);
                putActCache(targetAct.id, prepared);
              } catch (error) {
                if (gen !== transitionGen || abort.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
                prefetchFailedAt.set(targetAct.id, performance.now());
                loadError = true;
              }
            }
            const remaining = Math.max(0, holdMs - (performance.now() - swapStartedAt));
            if (remaining > 0) {
              await new Promise<void>((resolve) => {
                const finish = () => {
                  window.clearTimeout(timer);
                  fetchAbort.signal.removeEventListener('abort', finish);
                  abort.signal.removeEventListener('abort', finish);
                  resolve();
                };
                const timer = window.setTimeout(finish, remaining);
                fetchAbort.signal.addEventListener('abort', finish, { once: true });
                abort.signal.addEventListener('abort', finish, { once: true });
              });
            }
            if (gen !== transitionGen || abort.signal.aborted || isLandingOrExiting()) return;
            notice = loadError ? `Audio unavailable for Act ${targetAct.actNumber} — playing visual lighting score.` : '';
            const blockedNow = visibilityPause.isBlocked();
            if (autoplay && blockedNow) {
              visibilityPause.armAutoResume();
            }
            try {
              audio!.loadPreparedTrack(prepared, autoplay && !blockedNow);
            } catch {
              notice = `Audio unavailable for Act ${targetAct.actNumber} — playing visual lighting score.`;
            }
          } catch {
            if (gen === transitionGen && !abort.signal.aborted) {
              notice = `Could not finish loading Act ${targetAct.actNumber} — continuing show.`;
            }
          } finally {
            if (gen === transitionGen) actTrackSwapPending = false;
            revealIntermission(seatNote);
          }
        })();
      };

      const initialSubtitle = 'Transforming stage & loading audio…';
      if (mode === 'xr' && scene) {
        intermission = {
          phase: 'out',
          start: performance.now(),
          kicker,
          title: targetAct.title,
          subtitle: initialSubtitle,
          readyToReveal: false,
          onBlackout: null,
        };
        scene.beginIntermission(kicker, targetAct.title, initialSubtitle, performBlackoutSwap);
      } else {
        intermission = {
          phase: 'out',
          start: performance.now(),
          kicker,
          title: targetAct.title,
          subtitle: initialSubtitle,
          readyToReveal: false,
          onBlackout: performBlackoutSwap,
        };
      }
      publish();
    }

    selectShow.current = (nextShowId, nextActIndex = 0) => {
      if (mode !== 'landing' || isCustom || !ready || bundleLoading || !engine || !audio) return;
      const clampedAct = clampConcertActIndex(nextActIndex);
      if (nextShowId === showId && (nextShowId === 'signal-tower' || clampedAct === actIndex) && !actLoading) return;
      const gen = ++transitionGen;
      abortActFetches();
      const fetchAbort = new AbortController();
      actFetchAbort = fetchAbort;
      showId = nextShowId;
      actIndex = clampedAct;
      notice = '';

      if (nextShowId === 'signal-tower') {
        title = 'Signal Tower';
        activeRig = SIGNAL_TOWER;
        activeStage = SIGNAL_TOWER_STAGE;
        xrAdmissionDecision = null;
        engine.setXrCustomAmbience(undefined);
        void prepareConcertScenery(null);
        engine.rebuildRig(SIGNAL_TOWER, SIGNAL_TOWER_STAGE);
        engine.previewRig();
        spatialGraph?.configureVenue(SIGNAL_TOWER, { isXr: false, authoredHangs: SIGNAL_TOWER_STAGE?.layout?.hangs });
        const { foh, obstacles } = engine.getWebXrViewpointContext();
        viewpoints = ensureClearXrViewpoints(deriveXrShowViewpoints(SIGNAL_TOWER, foh, obstacles), SIGNAL_TOWER, foh);
        currentViewpoint = pickPreservedViewpoint(viewpoints, 'foh');
        yaw = 0;
        lookYaw = 0;
        lookPitch = 0;
        cinemaLook?.reset(false);
        setCinemaPose();
        if (signalTowerLoaded) {
          actLoading = false;
          audio.loadPreparedTrack(signalTowerPrepared, false);
          publish();
          return;
        }
        actLoading = true;
        publish();
        void (async () => {
          try {
            const track = await probeDemoTrack(import.meta.env.BASE_URL, location.href, fetchAbort.signal);
            const file = track && await fetchDemoTrackAudio(track, fetchAbort.signal).catch(() => null);
            if (gen !== transitionGen || abort.signal.aborted) return;
            signalTowerPrepared = track && file ? { map: track.map, file } : null;
            signalTowerLoaded = true;
            audio!.loadPreparedTrack(signalTowerPrepared, false);
          } catch {
            if (gen !== transitionGen || abort.signal.aborted) return;
            audio!.loadPreparedTrack(null, false);
          } finally {
            if (gen === transitionGen && !abort.signal.aborted) {
              actLoading = false;
              publish();
            }
          }
        })();
        return;
      }

      const act = getConcertAct(clampedAct);
      title = DETROIT_CONCERT_TITLE;
      applyConcertVenue(act, false);
      const cached = actCache.get(act.id);
      if (cached) {
        actLoading = false;
        audio.loadPreparedTrack(cached, false);
        publish();
        return;
      }
      actLoading = true;
      publish();
      void (async () => {
        try {
          const prepared = await fetchConcertActAudio(import.meta.env.BASE_URL, location.href, act, fetchAbort.signal);
          if (gen !== transitionGen || abort.signal.aborted) return;
          putActCache(act.id, prepared);
          audio!.loadPreparedTrack(prepared, false);
        } catch (error) {
          if (gen !== transitionGen || abort.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
          notice = `Audio unavailable for Act ${act.actNumber} — playing visual lighting score.`;
          audio!.loadPreparedTrack(null, false);
        } finally {
          if (gen === transitionGen && !abort.signal.aborted) {
            actLoading = false;
            publish();
          }
        }
      })();
    };

    jumpToAct.current = (targetIndex) => {
      if (mode === 'landing') {
        selectShow.current(DETROIT_CONCERT_ID, targetIndex);
      } else {
        void transitionToAct(targetIndex, true);
      }
    };

    enter.current = (requested) => {
      if (phase !== 'ready' || actLoading || bundleLoading || !xrAdmissionDecision || !audio || !engine || engine.isContextLost() ||
        (requested === 'xr' && !canEnterXr())) return;
      notice = '';
      mode = requested;
      phase = 'entering';
      currentViewpoint = pickPreservedViewpoint(viewpoints, 'foh');
      yaw = 0;
      eyeMode = 'standing';
      vignette = false;
      hudOpen = requested !== 'xr';
      fullscreenEntered = false;
      autoAdvancedActIndex = -1;
      visibilityPause.reset();
      if (document.hidden) {
        visibilityPause.setBlocked('document', true, true);
      }
      audio.unlock();
      audio.setVisibilityBlocked(visibilityPause.isBlocked());
      if (requested === 'xr') {
        disposeCinemaLook();
        desiredSbsMode = 'off';
        sbsReqGen++;
        if (sbsMode !== 'off' || engine.getSbsMode() !== 'off') {
          sbsMode = 'off';
          void engine.setSbsMode('off').catch(() => {});
        }
        const entryGen = ++visitEntryGen;
        void loadVisitReport()
          .then((m) => {
            if (!unmounted && mode === 'xr' && visitEntryGen === entryGen && !visitRec) {
              visitRec = m.createVisitRecorder(navigator.userAgent, XR_LINK.label);
            }
          })
          .catch(() => {});
        try {
          void attachSession(requestAudienceSession());
        } catch (error) {
          resetLanding(webXrErrorMessage(error));
          return;
        }
      } else {
        fullscreen();
        curtain.style.opacity = '1';
        mountCinemaLook();
        setCinemaPose();
        beginOrientation();
      }
      publish();
    };

    function manualSnap(apply: () => void, destinationLabel: string | null = null) {
      if (!blink) {
        blink = { start: performance.now(), apply, destinationLabel };
        if (destinationLabel) publish();
      }
    }

    function selectViewpoint(id: string) {
      const next = viewpoints.find((point) => point.id === id && !point.blocked);
      if (!next || next === currentViewpoint) return;
      manualSnap(() => {
        currentViewpoint = next;
        yaw = 0;
        lookYaw = 0;
        lookPitch = 0;
        walkOffset = { x: 0, y: 0, z: 0 };
        cinemaLook?.reset(false);
        setCinemaPose();
      }, next.label);
    }

    activate.current = (id) => {
      if (mode !== 'cinema' || phase === 'exiting') return;
      if (id === 'exit') { void exit(); return; }
      if (id === 'retry-audio') { audio?.retry(); publish(); return; }
      if (id === 'spatial-audio') { void setSpatialAudioEnabled(!spatialAudioEnabled); return; }
      if (id === 'crowd-bed') { setCrowdBedEnabled(!crowdBedEnabled); return; }
      if (id === 'dismiss-spatial-hint') { dismissSpatialHint(); return; }
      if (id === 'fullscreen') { fullscreen(); return; }
      if (id === 'hide-hud' || id === 'show-hud' || id === 'hud:toggle') {
        hudOpen = id === 'hud:toggle' ? !hudOpen : id === 'show-hud';
        publish();
        return;
      }
      if (!audio?.orientationFadeComplete || intermission) return;
      if (id.startsWith('seat:')) selectViewpoint(id.slice(5));
      switch (id) {
        case 'viewpoint:previous':
        case 'viewpoint:next': {
          const index = currentViewpoint ? viewpoints.indexOf(currentViewpoint) : 0;
          const step = id === 'viewpoint:next' ? 1 : -1;
          for (let offset = 1; offset < viewpoints.length; offset++) {
            const next = viewpoints[(index + offset * step + viewpoints.length) % viewpoints.length];
            if (!next.blocked) { selectViewpoint(next.id); break; }
          }
          break;
        }
        case 'snap:left':
        case 'snap:right':
        case 'reset':
          manualSnap(() => {
            yaw = id === 'reset' ? 0 : snapYaw(yaw, id === 'snap:right' ? 1 : -1);
            lookYaw = 0;
            lookPitch = 0;
            if (id === 'reset') {
              walkOffset = { x: 0, y: 0, z: 0 };
              cinemaLook?.reset(false);
            } else {
              cinemaLook?.setOffsets(0, 0, false);
            }
            setCinemaPose();
          });
          break;
        case 'eye:seated':
        case 'eye:standing': {
          const next = id === 'eye:seated' ? 'seated' : 'standing';
          if (next !== eyeMode) manualSnap(() => { eyeMode = next; setCinemaPose(); });
          break;
        }
        case 'vignette': vignette = !vignette; break;
        case 'prev-section': handlePrevSection(); break;
        case 'play-pause': handlePlayPause(); break;
        case 'next-section': handleNextSection(); break;
        case 'seek:-15': handleSeekBySeconds(-15); break;
        case 'seek:+15': handleSeekBySeconds(15); break;
        case 'prev-act':
          if (!isCustom && showId === DETROIT_CONCERT_ID && actIndex > 0) void transitionToAct(actIndex - 1, true);
          break;
        case 'next-act':
          if (!isCustom && showId === DETROIT_CONCERT_ID && actIndex + 1 < DETROIT_CONCERT_ACTS.length) void transitionToAct(actIndex + 1, true);
          break;
        case 'prev-look': handleStepLook(-1); return;
        case 'next-look': handleStepLook(1); return;
        case 'crowd-dance':
          crowdDanceMode = nextCrowdDanceMode(crowdDanceMode);
          engine?.setCrowdDanceChoreography(crowdDanceMode);
          break;
        case 'restart': handleRestart(); break;
        case 'mute': audio.toggleMute(); break;
      }
      publish();
    };

    function onKey(event: KeyboardEvent) {
      if (event.key === ' ' && event.target instanceof HTMLButtonElement &&
          event.target.matches(':focus-visible')) return;
      const id = shouldHandleXrShowKey(event, mode);
      if (!id) return;
      event.preventDefault();
      activate.current(id);
    }

    function onFrame() {
      engine?.setHouseLights(hasHouseLights(isCustom, showId, actIndex) ? houseLightLevel(audio?.playbackSeconds ?? 0) : 0);
      if (mode === 'landing') {
        if (lastCrowdSeatKey) { lastCrowdSeatKey = ''; engine?.setCrowdSeat(null); }
        if (pendingBuildRig && engine && !engine.isContextLost()) {
          const rigToRestore = pendingBuildRig;
          pendingBuildRig = null;
          applyOwnStage(rigToRestore, true);
        }
        // Measure after the new venue has rendered with the selected track's opening look.
        if (ready && !actLoading && !pendingScenery && !xrAdmissionDecision) {
          checkXrAdmission();
          publish();
        }
        return;
      }
      if (engine) {
        const seat = mode === 'xr' ? (scene?.currentSeat ?? currentViewpoint) : currentViewpoint;
        const key = seat ? `${seat.id}:${seat.x.toFixed(3)}:${seat.z.toFixed(3)}` : '';
        if (engine !== lastCrowdSeatEngine || key !== lastCrowdSeatKey) {
          lastCrowdSeatEngine = engine;
          lastCrowdSeatKey = key;
          engine.setCrowdSeat(seat?.id === 'crowd' ? { x: seat.x, z: seat.z } : null);
        }
      }
      if (!audio) return;
      if (!isCustom && showId === DETROIT_CONCERT_ID && !intermission && audio.orientationFadeComplete) {
        const pos = audio.position;
        const nextIdx = actIndex + 1;
        if (nextIdx < DETROIT_CONCERT_ACTS.length) {
          const nextAct = DETROIT_CONCERT_ACTS[nextIdx];
          const nearEnd = pos.sectionId === 'finale' || pos.sectionId === 'outro'
            || pos.bar >= Math.max(0, pos.totalBars - 12);
          if (nearEnd && !actCache.has(nextAct.id) && prefetchActId !== nextAct.id) {
            startPrefetchAct(nextAct);
          }
          if (pos.finished && autoAdvancedActIndex !== actIndex) {
            autoAdvancedActIndex = actIndex;
            void transitionToAct(nextIdx, true);
          }
        }
      }
      if (mode === 'xr') {
        if (intermission && scene?.diagnostics().intermission === null) {
          intermission = null;
          publish();
        }
        if (phase === 'orienting' && audio.orientationFadeComplete) publish();
        recordVisit();
        return;
      }
      const now = performance.now();
      if (spatialGraph && engine) {
        engine.getCameraPoseForAudio(audioPosScratch, audioFwdScratch, audioUpScratch);
        spatialGraph.updateListenerPose(audioPosScratch, audioFwdScratch, audioUpScratch, now);
      }
      let opacity = 1 - audio.orientationFadeProgress;
      if (intermission) {
        const elapsed = now - intermission.start;
        if (intermission.phase === 'out') {
          opacity = Math.min(1, elapsed / XR_SHOW_INTERMISSION_FADE_MS);
          if (elapsed >= XR_SHOW_INTERMISSION_FADE_MS) {
            intermission.phase = 'hold';
            intermission.start = now;
            opacity = 1;
            const cb = intermission.onBlackout;
            intermission.onBlackout = null;
            cb?.();
          }
        } else if (intermission.phase === 'hold') {
          opacity = 1;
          if (intermission.readyToReveal || elapsed >= XR_SHOW_INTERMISSION_WATCHDOG_MS) {
            intermission.phase = 'in';
            intermission.start = now;
            publish();
          }
        } else {
          opacity = Math.max(0, 1 - elapsed / XR_SHOW_INTERMISSION_FADE_MS);
          if (elapsed >= XR_SHOW_INTERMISSION_FADE_MS) {
            intermission = null;
            opacity = 0;
            publish();
          }
        }
      } else if (blink) {
        const elapsed = now - blink.start;
        if (blink.apply && elapsed >= XR_SHOW_SNAP_FADE_MS) {
          blink.apply();
          blink.apply = null;
          blink.start = now;
          publish();
          opacity = 1;
        } else if (blink.apply) {
          opacity = elapsed / XR_SHOW_SNAP_FADE_MS;
        } else if (elapsed >= XR_SHOW_SNAP_FADE_MS) {
          const hadDestination = Boolean(blink.destinationLabel);
          blink = null;
          opacity = 0;
          if (hadDestination) publish();
        } else {
          opacity = 1 - elapsed / XR_SHOW_SNAP_FADE_MS;
        }
      }
      curtain.style.opacity = String(opacity);
      if (now - lastUpdate >= 250 && !updateQueued) {
        lastUpdate = now;
        updateQueued = true;
        queueMicrotask(() => { updateQueued = false; publish(); });
      }
    }

    function pollHostInput() {
      const now = performance.now();
      const dtSec = Math.min(0.1, Math.max(0, (now - lastGamepadPollMs) / 1000));
      lastGamepadPollMs = now;
      if (mode === 'cinema') {
        cinemaLook?.stepWalk(dtSec);
        if (navigator.getGamepads) {
          const pads = navigator.getGamepads();
          pollXrShowGamepads(gamepads, pads, activate.current);
          cinemaLook?.pollGamepads(pads, dtSec);
        }
      }
      animationFrame = requestAnimationFrame(pollHostInput);
    }

    openBundleFile.current = (file) => {
      if (!file || mode !== 'landing' || bundleLoading) return;
      bundleLoading = true;
      notice = '';
      publish();
      void (async () => {
        try {
          const { openXrShowBundleFile } = await import('./xrOpenBundle');
          const result = await openXrShowBundleFile(file);
          if (unmounted) return;
          // Never interrupt a show if the user somehow left landing while staging was in flight.
          if (mode !== 'landing') {
            bundleLoading = false;
            publish();
            return;
          }
          if (!result.ok) {
            bundleLoading = false;
            notice = result.error;
            publish();
            return;
          }
          const nextUrl = new URL(location.href);
          const preserveProbe = nextUrl.searchParams.has('probe');
          const preserveNoSw = nextUrl.searchParams.has('no-sw');
          nextUrl.search = '';
          nextUrl.searchParams.set('walk', result.walkId);
          if (preserveProbe) nextUrl.searchParams.set('probe', '');
          if (preserveNoSw) nextUrl.searchParams.set('no-sw', '');
          location.replace(nextUrl.toString());
        } catch (error) {
          if (unmounted) return;
          bundleLoading = false;
          notice = error instanceof Error ? error.message : 'Could not open this StageForge bundle.';
          publish();
        }
      })();
    };

    async function prepare() {
      const vrReady = supportsImmersiveVr();
      let frontDoorAudio: FrontDoorAudioFetch | null = null;
      const disposeFrontDoorAudio = (cancelBody: boolean) => {
        if (!frontDoorAudio) return;
        const handle = frontDoorAudio;
        frontDoorAudio = null;
        if (cancelBody) void handle.response.body?.cancel().catch(() => {});
        handle.release();
      };
      try {
        const { attachWalkSpectacle, loadCustomStageForXrWalk } = await import('./xrHandoff');
        if (abort.signal.aborted) return;
        const walk = await loadCustomStageForXrWalk(location.search);
        if (abort.signal.aborted) {
          walk.spectacleAssets?.release();
          return;
        }
        walkSpectacleAssets = walk.spectacleAssets ?? null;
        isCustom = walk.isCustom;
        isEasyBuild = Boolean(walk.isEasyBuild);
        hasTake = Boolean(walk.isCustom && walk.timeline && (walk.timeline.events.length > 0 || walk.timeline.durationMs > 0));
        const door = resolveFrontDoor(location.search, walk.isCustom);
        const actSaved = door.plain ? await isDetroitAct1Saved(import.meta.env.BASE_URL, location.href, door.actIndex) : false;
        let offlineFallback = needsOfflineFallback(door.plain, navigator.onLine, actSaved);
        let unreachableFallback = false;
        if (door.plain && !offlineFallback && !actSaved) {
          const fetched = await fetchFrontDoorAudioResponse(import.meta.env.BASE_URL, location.href, door.actIndex, abort.signal);
          if (abort.signal.aborted) {
            if (fetched) {
              void fetched.response.body?.cancel().catch(() => {});
              fetched.release();
            }
            return;
          }
          if (fetched) frontDoorAudio = fetched;
          else unreachableFallback = true;
        }
        if (abort.signal.aborted) {
          disposeFrontDoorAudio(true);
          return;
        }
        const bootDetroit = !walk.isCustom && door.showId === DETROIT_CONCERT_ID && !offlineFallback && !unreachableFallback;
        if (!bootDetroit) disposeFrontDoorAudio(true);
        showId = bootDetroit ? DETROIT_CONCERT_ID : 'signal-tower';
        actIndex = bootDetroit ? door.actIndex : 0;
        const initialAct = bootDetroit ? getConcertAct(actIndex) : null;
        const initialStageBundle = initialAct ? resolveConcertActStage(initialAct) : null;
        activeRig = initialStageBundle ? initialStageBundle.rig : walk.rig;
        const initialStage = initialStageBundle ? initialStageBundle.stage : walk.stage;
        activeStage = initialStage;
        title = bootDetroit ? DETROIT_CONCERT_TITLE : walk.title;
        if (walk.fallbackNotice) notice = walk.fallbackNotice;
        else if (offlineFallback) notice = OFFLINE_SIGNAL_TOWER_NOTICE;
        else if (unreachableFallback) notice = UNREACHABLE_SIGNAL_TOWER_NOTICE;
        lookDeck = createXrLookDeckState(walk.isCustom, walk.showState, walk.cues, hasTake, walk.extraLooks);
        publish();
        const activeDeck = lookDeck;

        const audioReady = hasTake
          ? (async () => {
            const [{ XrShowAudio }, takeMod] = await Promise.all([
              import('./xrShowAudio'),
              import('./xrTakePlayer'),
            ]);
            abort.signal.throwIfAborted();
            let demoTrack: PreparedTrack | null = null;
            if (takeMod.takeExplicitlyUsesDemoMusic(walk.timeline, walk.media)) {
              try {
                const track = await probeDemoTrack(import.meta.env.BASE_URL, location.href, abort.signal);
                const file = track && await fetchDemoTrackAudio(track, abort.signal).catch(() => null);
                abort.signal.throwIfAborted();
                demoTrack = track && file ? { map: track.map, file } : null;
              } catch (error) {
                if (abort.signal.aborted) throw error;
                demoTrack = null;
              }
            }
            const initialAudio = takeMod.resolveInitialTakeAudio(
              walk.timeline!,
              walk.media,
              walk.showState,
              walk.audioAssets,
            );
            const prepared = new XrShowAudio(initialAudio);
            if (!abort.signal.aborted) {
              takePlayer = new takeMod.XrTakePlayer({
                timeline: walk.timeline!,
                baseLook: walk.showState,
                baseMedia: walk.media,
                baseVolume: walk.controls?.volume,
                baseCueId: walk.activeCueId,
                cues: walk.cues,
                audioAssets: walk.audioAssets,
                audio: prepared,
                demoTrack,
                onApplyBump: (bump) => engine?.setBumpState(bump),
                onStatusChange: () => publish(),
                onNotice: (msg) => {
                  if (!notice.includes(msg)) {
                    notice = notice ? `${notice} ${msg}` : msg;
                    publish();
                  }
                },
              });
            }
            return prepared;
          })()
          : bootDetroit && initialAct
            ? (async () => {
              const audioModPromise = import('./xrShowAudio');
              void audioModPromise.catch(() => {});
              try {
                const prefetched = frontDoorAudio;
                frontDoorAudio = null;
                try {
                  const [{ XrShowAudio }, prepared] = await Promise.all([
                    audioModPromise,
                    fetchConcertActAudio(
                      import.meta.env.BASE_URL, location.href, initialAct, abort.signal, undefined, prefetched?.response,
                    ),
                  ]);
                  abort.signal.throwIfAborted();
                  putActCache(initialAct.id, prepared);
                  return new XrShowAudio(prepared);
                } finally {
                  prefetched?.release();
                }
              } catch (error) {
                if (abort.signal.aborted) throw error;
                const { XrShowAudio } = await audioModPromise;
                abort.signal.throwIfAborted();
                notice = `Audio unavailable for Act ${initialAct.actNumber} — playing visual lighting score.`;
                return new XrShowAudio(null);
              }
            })()
            : (async () => {
              const [{ XrShowAudio }, track] = await Promise.all([
                import('./xrShowAudio'),
                probeDemoTrack(import.meta.env.BASE_URL, location.href, abort.signal),
              ]);
              const file = track && await fetchDemoTrackAudio(track, abort.signal).catch(() => null);
              abort.signal.throwIfAborted();
              signalTowerPrepared = track && file ? { map: track.map, file } : null;
              signalTowerLoaded = true;
              return new XrShowAudio(signalTowerPrepared);
            })();
        // Observe the audio result even if synchronous renderer construction fails.
        void audioReady.then((prepared) => {
          if (abort.signal.aborted) {
            takePlayer?.dispose();
            releaseSpectacle();
            takePlayer = null;
            prepared.dispose();
          } else {
            prepared.setOnTrackEnded(() => {
              visibilityPause.cancelAutoResume();
              if (mode === 'landing' || phase === 'exiting' || isCustom || showId !== DETROIT_CONCERT_ID) return;
              if (intermission || !prepared.orientationFadeComplete) return;
              const nextIdx = actIndex + 1;
              if (nextIdx < DETROIT_CONCERT_ACTS.length && autoAdvancedActIndex !== actIndex) {
                autoAdvancedActIndex = actIndex;
                void transitionToAct(nextIdx, true);
              }
            });
            audio = prepared;
          }
        }, () => {});

        let markRendered: (() => void) | undefined;
        const customAmbience = !isSignalTower(activeRig)
          ? deriveXrCustomAmbience(activeRig, true)
          : undefined;
        let crowdTimeout = 0;
        const [xrAntialias, concertCrowd] = await Promise.all([
          vrReady,
          !bootDetroit && !walk.crowd && activeRig.venue !== 'theatre'
            ? Promise.race([
              import('../engine/concertCrowdArchetypes').catch(() => null),
              new Promise<null>(resolve => { crowdTimeout = window.setTimeout(resolve, 3000, null); }),
            ]).finally(() => window.clearTimeout(crowdTimeout))
            : null,
        ]);
        if (abort.signal.aborted) return;
        engine = new StageEngine(canvasHost, activeRig, walk.showState,
          (dt) => {
            const metrics = audio?.getMetrics(dt) ?? SILENT;
            if (!takePlayer || !lookDeck) return metrics;
            const activeLook = lookDeck.looks[lookDeck.index] ?? lookDeck.looks[0];
            const now = performance.now();
            if (activeLook.mode === 'take') {
              settledStaticLookIndex = null;
              if (mode !== 'landing' && phase !== 'exiting' && !intermission && !visibilityPause.isBlocked()) {
                takePlayer.tick(now);
              }
              const nextLook = takePlayer.currentLook(now);
              if (engine && nextLook !== lastTakeAppliedLook) {
                lastTakeAppliedLook = nextLook;
                engine.setShowState(nextLook);
              }
              return metrics.demo ? { ...metrics, demo: undefined } : metrics;
            }
            if (activeLook.mode === 'auto') {
              settledStaticLookIndex = null;
              takeAutoElapsedSec += Math.max(0, dt);
              const bpm = walk.showState.bpm || 122;
              return { ...metrics, demo: getDemoPosition((takeAutoElapsedSec * bpm) / 15) };
            }
            if (lookDeck.fade !== null || settledStaticLookIndex !== lookDeck.index) {
              const staticLook = evaluateXrLookDeck(lookDeck, walk.showState, OPENING, activeRig, now);
              if (engine) {
                lastTakeAppliedLook = staticLook;
                engine.setShowState(staticLook);
              }
              if (lookDeck.fade === null) {
                settledStaticLookIndex = lookDeck.index;
              }
            }
            return metrics.demo ? { ...metrics, demo: undefined } : metrics;
          }, undefined, undefined, {
            stage: initialStage,
            crowd: walk.crowd,
            concertCrowd,
            xrAntialias,
            // A headset's browser looks like a small phone to the engine. It gets the full look all the same.
            renderTier: XR_LINK.renderTier ?? (defaultXrQualityProfile(navigator.userAgent) === 'standalone-low' ? 'high' : undefined),
            // The front key light and the two side lights that follow the beams. The headset keeps its own room light.
            runtime: { surfaceLighting: surfaceLightingRuntime },
            qualityPresentation: { fixtureProxies: true, showCoupledFill: false, ledHdrGain: false, contactGrounding: false },
            // Use the built-in crowd so every viewpoint works with the offline shell.
            // Wave C5 (L20): zero-draw LED angular response and crowd lighting.
            renderSettings: {
              detailedHumans: false,
              ledAngularResponse: true,
              crowdLighting: true,
              prismPools: true,
            },
            xrShowLighting: (state, pos, signalTower) => evaluateXrLookDeck(
              activeDeck,
              takePlayer ? walk.showState : state,
              pos,
              signalTower ? true : activeRig,
              performance.now(),
              takePlayer?.currentLook(),
            ),
            xrCustomAmbience: customAmbience,
            prefersReducedMotion,
            onFrameRendered: () => { markRendered?.(); onFrame(); },
          });
        engine.setCrowdCastMode(loadCrowdCastMode());
        if (walk.cachedModels.size > 0) {
          engine.setUserModelBytesResolver(digest => walk.cachedModels.get(digest));
        }
        const spectacleReady = attachWalkSpectacle(
          engine,
          walk,
          () => takePlayer?.getStatus().timeMs ?? 0,
          () => {
            if (!abort.signal.aborted) notice = `${notice ? `${notice} ` : ''}Spectacle effects unavailable offline.`;
          },
        );
        const sceneryReady = bootDetroit && initialAct ? prepareConcertScenery(initialAct.id) : undefined;
        const deckDetailReady = isEasyStageRig(activeRig) ? engine.loadDeckDetail() : undefined;
        const canBuildReady = (isCustom && !hasTake && !walk.stage && !walk.crowd && !walk.spectacle && isEasyStageRig(activeRig))
          ? import('../data/easyBuild').then((mod) => {
            easyBuildMod = mod;
            buildShowState = walk.showState;
            const rec = mod.recipeFromRig(activeRig, walk.showState);
            if (!rec) return false;
            const bareRecipe: EasyRecipe = { ...rec, crowd: 0, pieces: [] };
            delete bareRecipe.pieces;
            const bareRig = mod.buildRigFromRecipe(bareRecipe);
            const onStage = deriveXrShowViewpoints(bareRig).find((v) => v.id === 'on-stage');
            return Boolean(onStage && !onStage.blocked);
          }).catch(() => false)
          : undefined;
        engine.previewRig();
        const { foh, obstacles } = engine.getWebXrViewpointContext();
        viewpoints = ensureClearXrViewpoints(deriveXrShowViewpoints(activeRig, foh, obstacles), activeRig, foh);
        currentViewpoint = pickPreservedViewpoint(viewpoints, 'foh');
        setCinemaPose();

        const initialModelStatus = engine.userModelLoadStatus();
        modelsLoading = initialModelStatus.loading;
        modelsTotal = initialModelStatus.total;
        let escapeTimer: number | null = null;
        let unsubscribeModelStatus: (() => void) | null = null;
        const modelsReady = initialModelStatus.settled
          ? Promise.resolve(initialModelStatus)
          : (() => {
            publish();
            unsubscribeModelStatus = engine.onUserModelStatusChange((nextStatus) => {
              modelsLoading = nextStatus.loading;
              modelsTotal = nextStatus.total;
              if (nextStatus.settled) canContinueWithPlaceholders = false;
              publish();
            });
            continueWithPlaceholders.current = () => {
              if (abort.signal.aborted || !engine) return;
              canContinueWithPlaceholders = false;
              engine.abortPendingUserModels();
              if (!notice) {
                notice = 'Continued with 3D model placeholders.';
              }
              publish();
            };
            escapeTimer = window.setTimeout(() => {
              if (abort.signal.aborted || engine?.userModelLoadStatus().settled) return;
              canContinueWithPlaceholders = true;
              publish();
            }, XR_MODEL_LOAD_ESCAPE_MS);
            return engine.waitForUserModelsSettled(abort.signal);
          })();

        try {
          [, xrSupported, , , , , canBuild] = await Promise.all([audioReady, vrReady, modelsReady, spectacleReady, sceneryReady, deckDetailReady, canBuildReady]).then((res) => [res[0], res[1], res[2], res[3], res[4], res[5], Boolean(res[6])] as const);
        } finally {
          if (escapeTimer !== null) window.clearTimeout(escapeTimer);
          unsubscribeModelStatus?.();
          continueWithPlaceholders.current = () => {};
          canContinueWithPlaceholders = false;
        }
        if (abort.signal.aborted) return;
        await new Promise<void>(resolve => { markRendered = resolve; });
        markRendered = undefined;
        if (abort.signal.aborted) return;
        const settledModelStatus = engine.userModelLoadStatus();
        modelsLoading = settledModelStatus.loading;
        modelsTotal = settledModelStatus.total;
        checkXrAdmission();
        const postAdmissionStatus = engine.userModelLoadStatus();
        if (takePlayer) {
          const openingLook = takePlayer.currentLook();
          lastTakeAppliedLook = openingLook;
          engine.setShowState(openingLook);
          engine.setBumpState(takePlayer.currentBump());
          engine.previewRig();
        } else if (postAdmissionStatus.loaded > 0) {
          engine.previewRig();
        }
        ready = true;
        phase = 'ready';
        publish();
      } catch {
        disposeFrontDoorAudio(true);
        if (unmounted) return;
        abort.abort();
        takePlayer?.dispose();
        releaseSpectacle();
        takePlayer = null;
        engine?.dispose();
        audio?.dispose();
        phase = 'unavailable';
        notice = `${title} could not load in this browser.`;
        publish();
      }
    }

    const probe = Object.freeze({
      get pwaStatus() { return stageForgePwaStatus.get(); },
      read: () => {
        const xr = engine?.webXrDiagnostics() ?? null;
        const hud = scene?.diagnostics();
        return {
          ready, mode, phase, isCustom, hasTake, title, notice,
          showId, actIndex, actLoading,
          rigVenue: activeRig.venue,
          rigName: activeRig.name,
          rebuilds: engine?.gizmoDiagnostics().rigRebuildCount ?? 0,
          pieces: buildShowState ? (easyBuildMod?.recipeFromRig(activeRig, buildShowState)?.pieces ?? []) : [],
          build: buildState ? {
            phase: buildState.phase,
            count: buildState.tool?.status().count ?? buildState.draft.pieces?.length ?? 0,
            selected: buildState.tool?.status().selected ?? null,
            armed: buildState.tool?.status().armed ?? null,
            ok: buildState.tool?.status().ok ?? false,
          } : null,
          intermissionActive: intermission !== null,
          intermissionPhase: hud?.intermission ?? intermission?.phase ?? null,
          intermissionTitle: intermission?.title ?? null,
          lookCount: lookDeck?.looks.length ?? 1,
          lookMode: lookDeck?.looks[lookDeck.index]?.mode ?? 'auto',
          take: takePlayer ? takePlayer.getStatus() : null,
          ...status(),
          pwaStatus: stageForgePwaStatus.get(),
          sectionIndex: audio?.position.sectionIndex ?? 0,
          viewpoint: (mode === 'xr' ? scene?.currentSeat?.id : undefined) ?? hud?.currentViewpoint ?? currentViewpoint?.id ?? null,
          viewpointIds: viewpoints.filter((v) => !v.blocked).map((v) => v.id),
          viewpointLabel: (mode === 'xr' ? scene?.currentSeat?.label : undefined) ?? currentViewpoint?.label ?? null,
          nextViewpointLabel: nextClearXrViewpoint(viewpoints, (mode === 'xr' ? scene?.currentSeat?.id : undefined) ?? currentViewpoint?.id)?.label ?? null,
          destinationLabel: hud?.destinationLabel ?? blink?.destinationLabel ?? null,
          safetyLimiterLocked: engine?.getFullRateStrobePreview() === false,
          houseLights: engine?.getHouseLightsApplied() ?? 0,
          physicalOutputInterlocked: engine?.isWebXrPhysicalOutputInterlocked() ?? false,
          inputTier: mode === 'cinema' ? 'host' : hud?.inputTier ?? null,
          gazeDwellProgress: hud?.gazeDwellProgress ?? 0,
          audioSource: audio?.source ?? null,
          trackBytes: audio?.trackBytes ?? 0,
          hudOpen: hud?.menuOpen ?? hudOpen,
          renderStats: engine?.renderStats() ?? null,
          crowdDanceMode,
          crowdDance: engine?.crowdDanceForTest() ?? null,
          spatialAudioEnabled,
          crowdBedEnabled,
          spatialHintDismissed,
          spatialAudioNotice,
          spatialAudio: spatialGraph?.getStats() ?? null,
          audioExtensionActive: audio?.hasOutputExtension() ?? false,
          sbsMode,
          sbsStats: engine?.getSbsStereoStats() ?? null,
          controlLoopSeq: engine?.getControlLoopSeq() ?? 0,
          cinemaLook: { yawRad: lookYaw, pitchOffsetRad: lookPitch, walkOffset: { ...walkOffset }, loaded: cinemaLook !== null },
          userModels: engine?.userModelDiagnostics() ?? null,
          userModelStatus: engine?.userModelLoadStatus() ?? null,
          xrAdmission: xrAdmissionDecision,
          visibilityBlocked: visibilityPause.isBlocked(),
          visibilityReasons: visibilityPause.activeReasons(),
          spectacle: engine?.spectacle?.getStats() ?? null,
          xr,
        };
      },
      gaze: (...args: Parameters<WebXrShowScene['gazeForTest']>) => scene?.gazeForTest(...args),
      transientPointer: (...args: Parameters<WebXrShowScene['transientPointerForTest']>) => scene?.transientPointerForTest(...args),
      jumpToSection: (index: number) => audio?.jumpToSection(index),
      selectShow: (nextShowId: ConcertShowId, nextActIndex?: number) => selectShow.current(nextShowId, nextActIndex),
      jumpToAct: (index: number) => jumpToAct.current(index),
      seekToSeconds: (seconds: number) => {
        if (isTakeModeActive() && takePlayer) takePlayer.seekMs(seconds * 1000);
        else audio?.seekToSeconds(seconds);
      },
      setBlackoutForTest: (on: boolean) => engine?.setOperatorBlackout(on),
      selectViewpoint: (id: string) => selectViewpoint(id),
      opticsDiagnostics: () => engine?.getRenderDiagnostics() ?? null,
      crowdNeighbourCount: () => engine?.crowdNeighbourCount() ?? 0,
      xrBudgetPeak: () => engine?.webXrDiagnostics().budgetPeak ?? null,
      resetXrBudgetPeak: () => engine?.resetWebXrBudgetPeak(),
      setSpatialAudio: (enabled: boolean) => setSpatialAudioEnabled(enabled),
      setCrowdBed: (enabled: boolean) => setCrowdBedEnabled(enabled),
      dismissSpatialHint,
      setSbsMode: (next: SbsStereoMode) => setSbsMode(next),
      setSbsIpd: (ipdM: number) => engine?.setSbsIpd(ipdM) ?? 0.063,
      sbsStats: () => engine?.getSbsStereoStats() ?? null,
      controlLoopSeq: () => engine?.getControlLoopSeq() ?? 0,
      loadSpatialPaModule: () => import('./spatialPaGraph'),
      preloadLazyOptics: async () => {
        if (!engine) return false;
        await Promise.all([
          engine.preloadGoboAtlas(),
          engine.preloadVerifiedFixtureCatalog(),
          engine.preloadBeamProfileResolver(),
          engine.preloadPixelFxSystems(),
          engine.preloadOpticalScenery(),
          engine.preloadSprint5Systems(),
          import('./spatialPaGraph'),
          import('./cinemaLookInput'),
          import('./sbsStereoView'),
          import('./xrShowScene'),
        ]);
        return true;
      },
    });
    if (new URLSearchParams(location.search).has('probe')) {
      Object.defineProperty(window, 'stageforgeXrShowProbe', { value: probe, configurable: true });
    }
    const onDocumentVisibilityChange = () => {
      if (unmounted) return;
      applyVisibilityBlock('document', document.hidden);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onDocumentVisibilityChange);
    animationFrame = requestAnimationFrame(pollHostInput);
    void prepare();

    return () => {
      unmounted = true;
      abort.abort();
      abortActFetches();
      disposeCinemaLook();
      detachSpatialAudio();
      cancelAnimationFrame(animationFrame);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onDocumentVisibilityChange);
      if (document.fullscreenElement === container) void document.exitFullscreen().catch(() => {});
      buildState?.tool?.dispose();
      buildState = null;
      takePlayer?.dispose();
      releaseSpectacle();
      takePlayer = null;
      engine?.dispose();
      audio?.dispose();
      Reflect.deleteProperty(window, 'stageforgeXrShowProbe');
    };
  }, []);

  const active = view.mode !== 'landing';
  const cinema = view.mode === 'cinema';
  const sbsActive = cinema && view.sbsMode !== 'off';
  const concertActive = !view.isCustom && view.showId === DETROIT_CONCERT_ID;
  const activeAct = getConcertAct(view.actIndex);
  const time = Math.floor(view.timeSeconds);
  const clock = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
  const takeTotal = Math.floor(view.takeDurationSeconds);
  const takeTotalClock = `${Math.floor(takeTotal / 60)}:${String(takeTotal % 60).padStart(2, '0')}`;
  const sbsLabel = view.sbsMode === 'full' ? '3D SBS: FULL (3840×1080)' : view.sbsMode === 'half' ? '3D SBS: HALF (1920×1080)' : '3D SBS: OFF';

  const renderCinemaOverlays = (eyeSuffix: '' | 'l' | 'r') => {
    const idFor = (base: string) => (eyeSuffix ? `${base}-sbs-${eyeSuffix}` : undefined);
    const tidFor = (base: string) => (eyeSuffix ? `${base}-sbs-${eyeSuffix}` : base);
    const isMirrorEye = eyeSuffix === 'r';
    // Keep right-eye mirror non-focusable so keyboard Tab never enters an aria-hidden subtree.
    const btnTabIndex = isMirrorEye ? -1 : undefined;
    return (
      <>
        {cinema && view.vignette && (
          <div id={idFor('xr-vignette')} className="xr-vignette" aria-hidden="true" />
        )}
        <div
          id={idFor('xr-blink-destination')}
          className={`xr-blink-destination${cinema && !view.intermissionTitle && view.destinationLabel ? ' is-visible' : ''}`}
          role={isMirrorEye ? undefined : 'status'}
          aria-live={isMirrorEye ? undefined : 'polite'}
          data-testid={tidFor('xr-blink-destination')}
        >
          {cinema && !view.intermissionTitle && view.destinationLabel ? `Moving to ${view.destinationLabel}` : ''}
        </div>
        <div
          id={idFor('xr-intermission-card')}
          className={`xr-intermission-card${cinema && view.intermissionTitle ? ' is-visible' : ''}`}
          role={isMirrorEye ? undefined : 'status'}
          aria-live={isMirrorEye ? undefined : 'polite'}
          data-testid={tidFor('xr-intermission-card')}
        >
          {cinema && view.intermissionTitle && (
            <div className="xr-intermission-inner">
              <p className="xr-intermission-kicker">{view.intermissionKicker}</p>
              <p className="xr-intermission-title">{view.intermissionTitle}</p>
              <p className="xr-intermission-subtitle">{view.intermissionSubtitle}</p>
            </div>
          )}
        </div>
        {cinema && (
          <div className="xr-cinema">
            <button
              id={idFor(view.hudOpen ? 'xr-hud-eye' : 'xr-show-tab')}
              type="button"
              tabIndex={btnTabIndex}
              className={`xr-hud-eye${view.hudOpen ? '' : ' is-collapsed'}`}
              data-xr-hud="true"
              data-hud-toggle="true"
              data-hud-state={view.hudOpen ? 'visible' : 'hidden'}
              data-testid={tidFor(view.hudOpen ? 'xr-hud-eye' : 'xr-show-tab')}
              aria-label={view.hudOpen ? 'Hide HUD' : XR_SHOW_SHOW_HUD_CONTROL.label}
              title={view.hudOpen ? 'Hide HUD (H)' : 'Show HUD (H)'}
              onClick={(event) => {
                if (event.detail > 0) event.currentTarget.blur();
                activate.current(view.hudOpen ? 'hide-hud' : XR_SHOW_SHOW_HUD_CONTROL.id);
              }}
            >
              <XrEyeIcon hidden={!view.hudOpen} />
              {view.hudOpen && <span className="xr-hud-eye-label">Hide HUD</span>}
            </button>
            {view.audioRetryNeeded && (
              <button id={idFor('xr-retry')} type="button" tabIndex={btnTabIndex} className="xr-retry" data-xr-hud="true" onClick={(event) => {
                if (event.detail > 0) event.currentTarget.blur();
                activate.current(XR_SHOW_RETRY_CONTROL.id);
              }}>
                {XR_SHOW_RETRY_CONTROL.label}
              </button>
            )}
            {view.hudOpen && (
              <section id={idFor('xr-hud')} className="xr-hud" aria-label={isMirrorEye ? undefined : 'Show controls'} data-xr-hud="true" data-testid={tidFor('xr-hud')}>
                <header>
                  <div>
                    <h2>
                      {view.lookMode === 'take'
                        ? view.sectionLabel
                        : view.lookIndex > 0
                          ? view.lookLabel
                          : concertActive
                            ? `Act ${activeAct.actNumber}/7 · ${activeAct.title}`
                            : view.sectionLabel}
                    </h2>
                    <p>
                      {concertActive ? `${activeAct.venueLabel} · ${view.sectionLabel} · ` : ''}
                      {view.lookMode === 'take'
                        ? `Take ${clock}/${takeTotalClock}`
                        : view.lookIndex > 0
                          ? `Look ${view.lookIndex}/${view.lookCount - 1} · ${clock}`
                          : `Bar ${view.bar}/${view.totalBars} · ${clock}`}
                      {' · '}{view.destinationLabel ? `Moving to ${view.destinationLabel}` : view.viewpointLabel}
                      {!view.destinationLabel && view.nextViewpointLabel ? ` · Next: ${view.nextViewpointLabel}` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="xr-safety">{XR_SHOW_SAFETY_LABEL}</p>
                    <p>{AUDIO_LABELS[view.audioState]}{view.muted ? ' · Muted' : ''}</p>
                  </div>
                </header>
                <progress value={view.sectionProgress} aria-label="Section progress" />
                {concertActive && (
                  <div className="xr-concert-bar" role="group" aria-label="Concert act navigation">
                    <button
                      id={idFor('xr-prev-act')}
                      type="button"
                      tabIndex={btnTabIndex}
                      disabled={view.actIndex <= 0 || Boolean(view.intermissionTitle)}
                      onClick={(event) => {
                        if (event.detail > 0) event.currentTarget.blur();
                        activate.current('prev-act');
                      }}
                    >
                      PREV ACT
                    </button>
                    <div className="xr-concert-acts">
                      {DETROIT_CONCERT_ACTS.map((act, idx) => (
                        <button
                          key={act.id}
                          id={idFor(`xr-act-${act.actNumber}`)}
                          type="button"
                          tabIndex={btnTabIndex}
                          aria-pressed={view.actIndex === idx}
                          title={`Act ${act.actNumber}: ${act.title} (${act.venueLabel})`}
                          disabled={Boolean(view.intermissionTitle)}
                          onClick={(event) => {
                            if (event.detail > 0) event.currentTarget.blur();
                            jumpToAct.current(idx);
                          }}
                        >
                          {act.actNumber}
                        </button>
                      ))}
                    </div>
                    <button
                      id={idFor('xr-next-act')}
                      type="button"
                      tabIndex={btnTabIndex}
                      disabled={view.actIndex >= DETROIT_CONCERT_ACTS.length - 1 || Boolean(view.intermissionTitle)}
                      onClick={(event) => {
                        if (event.detail > 0) event.currentTarget.blur();
                        activate.current('next-act');
                      }}
                    >
                      NEXT ACT
                    </button>
                  </div>
                )}
                {XR_SHOW_CONTROL_ROWS.map((row) => (
                  <div className="xr-controls" key={row[0].id}>
                    {row.map(({ id, label }) => (
                      <button
                        key={id}
                        id={idFor(`xr-ctl-${id}`)}
                        type="button"
                        tabIndex={btnTabIndex}
                        aria-pressed={
                          id.startsWith('seat:') ? id === `seat:${view.viewpoint}` :
                          id.startsWith('eye:') ? id === `eye:${view.eyeMode}` :
                          id === 'spatial-audio' ? view.spatialAudioEnabled :
                          id === 'vignette' ? view.vignette : id === 'mute' ? view.muted : undefined
                        }
                        onClick={(event) => {
                          if (event.detail > 0) event.currentTarget.blur();
                          activate.current(id);
                        }}
                      >
                        {id === 'play-pause' ? view.audioState === 'playing' ? 'PAUSE' : 'PLAY' :
                          id === 'mute' && view.muted ? 'UNMUTE' :
                          id === 'spatial-audio' ? (view.spatialAudioEnabled ? 'SPATIAL: ON' : 'SPATIAL: OFF') :
                          id === 'crowd-dance' ? `CROWD: ${CROWD_DANCE_MODE_LABELS[view.crowdDanceMode].toUpperCase()}` : label}
                      </button>
                    ))}
                  </div>
                ))}
                {!view.spatialAudioEnabled && !view.spatialHintDismissed && !view.audioRetryNeeded && (
                  <div
                    id={idFor('xr-spatial-hint')}
                    className="xr-spatial-hint"
                    role={isMirrorEye ? undefined : 'status'}
                    data-xr-hud="true"
                    data-testid={tidFor('xr-spatial-hint')}
                  >
                    <span>{XR_SHOW_SPATIAL_HINT_LABEL}</span>
                    <div className="xr-spatial-hint-actions">
                      <button
                        id={idFor('xr-spatial-hint-enable')}
                        type="button"
                        tabIndex={btnTabIndex}
                        data-primary="true"
                        data-testid={tidFor('xr-spatial-hint-enable')}
                        onClick={(event) => {
                          if (event.detail > 0) event.currentTarget.blur();
                          activate.current('spatial-audio');
                        }}
                      >
                        Turn On
                      </button>
                      <button
                        id={idFor('xr-spatial-hint-dismiss')}
                        type="button"
                        tabIndex={btnTabIndex}
                        data-testid={tidFor('xr-spatial-hint-dismiss')}
                        onClick={(event) => {
                          if (event.detail > 0) event.currentTarget.blur();
                          activate.current('dismiss-spatial-hint');
                        }}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
                {!view.spatialAudioEnabled && view.spatialAudioNotice && !view.audioRetryNeeded && (
                  <p
                    id={idFor('xr-spatial-notice')}
                    className="xr-notice"
                    role={isMirrorEye ? undefined : 'status'}
                    data-xr-hud="true"
                    data-testid={tidFor('xr-spatial-notice')}
                  >
                    {view.spatialAudioNotice}
                  </p>
                )}
                <div className="xr-audio-extras" role="group" aria-label="Cinema 3D and spatial audio options">
                  <button
                    id={idFor('xr-sbs-toggle')}
                    type="button"
                    tabIndex={btnTabIndex}
                    data-testid={tidFor('xr-sbs-toggle')}
                    aria-pressed={view.sbsMode !== 'off'}
                    onClick={(event) => {
                      if (event.detail > 0) event.currentTarget.blur();
                      cycleSbsMode.current();
                    }}
                  >
                    {sbsLabel}
                  </button>
                  {view.spatialAudioEnabled && (
                    <button
                      id={idFor('xr-crowd-bed-toggle')}
                      type="button"
                      tabIndex={btnTabIndex}
                      data-testid={tidFor('xr-crowd-bed-toggle')}
                      aria-pressed={view.crowdBedEnabled}
                      onClick={(event) => {
                        if (event.detail > 0) event.currentTarget.blur();
                        activate.current('crowd-bed');
                      }}
                    >
                      {view.crowdBedEnabled ? 'CROWD BED: ON (≤−14 dB)' : 'CROWD BED: OFF'}
                    </button>
                  )}
                </div>
                <p className="xr-nav-hint">Drag look · WASD / Scroll / Pinch walk · Right-drag pan · Q/E height · R reset · H hide HUD</p>
              </section>
            )}
          </div>
        )}
      </>
    );
  };

  const shareableBuildEncoded = view.builtEncoded || (view.isEasyBuild ? view.initialBuildEncoded : '');
  const cleanShareableBuild = /^[A-Za-z0-9_-]+$/.test(shareableBuildEncoded) ? shareableBuildEncoded : '';

  return (
    <main ref={shell} className={`xr-show${cinema ? ' is-cinema' : ''}`} aria-label="StageForge XR Show">
      <div ref={viewport} className="xr-viewport" aria-hidden="true" />
      <div ref={fade} className="xr-fade" aria-hidden="true" />
      {sbsActive ? (
        <div className={`xr-sbs-overlays xr-sbs-${view.sbsMode}`} data-testid="xr-sbs-overlays">
          <div className="xr-sbs-eye" data-sbs-eye="left">{renderCinemaOverlays('l')}</div>
          <div className="xr-sbs-eye" data-sbs-eye="right" aria-hidden="true">{renderCinemaOverlays('r')}</div>
        </div>
      ) : (
        renderCinemaOverlays('')
      )}
      {!active && (
        <section className="xr-landing" aria-labelledby="xr-title">
          <div className="xr-panel">
            {!view.isCustom && view.phase === 'ready' && (
              <div className="xr-show-picker" role="group" aria-label="Choose VR show">
                <button
                  type="button"
                  aria-pressed={!concertActive}
                  disabled={view.bundleLoading}
                  onClick={() => selectShow.current('signal-tower')}
                >
                  Signal Tower
                </button>
                <button
                  type="button"
                  aria-pressed={concertActive}
                  disabled={view.bundleLoading}
                  onClick={() => selectShow.current(DETROIT_CONCERT_ID, view.actIndex)}
                >
                  {DETROIT_CONCERT_TITLE} · {DETROIT_CONCERT_SUBTITLE}
                </button>
              </div>
            )}
            <p className="xr-kicker">
              {view.isCustom
                ? view.hasTake
                  ? 'STAGEFORGE 3D · RECORDED TAKE VR'
                  : 'STAGEFORGE 3D · CUSTOM STAGE VR'
                : concertActive
                  ? 'STAGEFORGE 3D · 7-ACT VR CONCERT'
                  : 'STAGEFORGE 3D · LDI HEADLINER'}
            </p>
            <h1 id="xr-title">
              {view.isCustom ? view.title : concertActive ? DETROIT_CONCERT_TITLE : <>Signal<br />Tower</>}
            </h1>
            <p className="xr-description">
              {view.isCustom
                ? view.hasTake
                  ? 'Watch your recorded lights and sound in VR or on this screen, or step through your saved cues.'
                  : 'Walk your own stage in VR or on this screen. Change seats and looks at your own pace.'
                : concertActive
                  ? 'Seven original tracks in famous Detroit venues. The lights go dark between acts. Pick any act below.'
                  : 'A lighting and laser show in a big arena. Look around from any seat.'}
            </p>
            <p className="xr-safety">{XR_SHOW_SAFETY_LABEL}</p>
            {(pwaStatus === 'ready' || pwaStatus === 'offline-cached') && (
              <p className="xr-offline-ready" role="status">
                {concertActive ? 'This page works offline. The concert music is saved separately.' : view.isCustom ? 'This page works offline.' : 'Saved for offline use'}
              </p>
            )}
            {view.phase === 'ready' && (
              <>
                <p className="xr-device">
                  {view.immersive ? 'Ready for VR' : 'Ready to watch on this screen'}
                  {concertActive && !view.actLoading && (
                    <small>Act {activeAct.actNumber} of 7: {activeAct.title}, {activeAct.venueLabel}. The acts play one after another.</small>
                  )}
                  {!concertActive && !view.immersive && (
                    <small>Works on computers, phones and display glasses.</small>
                  )}
                </p>
                {view.immersive && (
                  <aside className="xr-entry-warning" aria-labelledby="xr-entry-warning-title">
                    <h2 id="xr-entry-warning-title">Before entering immersive VR</h2>
                    <div id="xr-entry-warning">
                      <p>Flashing lights, strobes and rapid colour changes may trigger photosensitive reactions. Immersive motion may cause motion sickness or disorientation. Stop if you feel unwell.</p>
                      <p>The flash limiter stays on and lasers are simulated. Keep your play area clear and follow your headset’s safety guidance.</p>
                      <p>Select Enter XR Show to acknowledge this warning and start immersive VR.</p>
                    </div>
                  </aside>
                )}
                <button
                  type="button"
                  className="xr-primary"
                  aria-describedby={view.immersive ? 'xr-entry-warning' : undefined}
                  disabled={view.actLoading || view.bundleLoading}
                  onClick={(event) => {
                    if (view.immersive && !event.isTrusted) return;
                    enter.current(view.immersive ? 'xr' : 'cinema');
                  }}
                >
                  {view.actLoading
                    ? `Loading Act ${activeAct.actNumber}: ${activeAct.title}…`
                    : view.immersive ? 'Enter XR Show' : 'Enter 360° Cinema Show'}
                </button>
                {view.immersive && (
                  <button
                    type="button"
                    className="xr-secondary"
                    disabled={view.actLoading || view.bundleLoading}
                    onClick={() => enter.current('cinema')}
                  >
                    360° Cinema Mode
                  </button>
                )}
                {visit && (
                  <Suspense fallback={null}><VisitReportBlock data={visit} /></Suspense>
                )}
                {!view.xrCapable && (!view.isCustom || Boolean(cleanShareableBuild)) && (
                  <Suspense fallback={null}>
                    <OpenOnQuest showId={view.showId} actIndex={view.actIndex} buildEncoded={cleanShareableBuild || null} />
                  </Suspense>
                )}
                {concertActive && (
                  <div className="xr-act-list" role="group" aria-label="Detroit concert acts">
                    {DETROIT_CONCERT_ACTS.map((act, idx) => (
                      <button
                        key={act.id}
                        type="button"
                        className="xr-act-pill"
                        aria-pressed={view.actIndex === idx}
                        onClick={() => selectShow.current(DETROIT_CONCERT_ID, idx)}
                      >
                        <strong>{act.actNumber}. {act.title}</strong>
                        <span>{act.venueLabel} · {formatConcertDuration(act.durationSeconds)}</span>
                      </button>
                    ))}
                  </div>
                )}
                {concertActive && (pwaStatus === 'ready' || pwaStatus === 'offline-cached') && (
                  <Suspense fallback={null}><DetroitOfflineAudio /></Suspense>
                )}
              </>
            )}
            {view.phase === 'loading' && (
              <>
                <p role="status" className="xr-device">
                  Preparing {view.title}…
                  {view.modelsLoading > 0 && ` (loading ${view.modelsLoading} of ${view.modelsTotal} 3D ${view.modelsTotal === 1 ? 'model' : 'models'})`}
                </p>
                {view.canContinueWithPlaceholders && (
                  <button
                    type="button"
                    className="xr-secondary"
                    data-testid="xr-continue-placeholders"
                    onClick={() => continueWithPlaceholders.current()}
                  >
                    Continue with placeholders
                  </button>
                )}
              </>
            )}
            {view.notice && <p role="status" className="xr-notice">{view.notice}</p>}
            {(view.phase === 'ready' || view.phase === 'unavailable') && (
              <div className="xr-bundle-open">
                <input
                  ref={bundleInputRef}
                  type="file"
                  accept=".sfshow,.zip,.stageforge.zip,application/zip"
                  className="xr-visually-hidden"
                  aria-label="Open a show file"
                  data-testid="xr-open-bundle-input"
                  disabled={view.bundleLoading}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0] ?? null;
                    event.currentTarget.value = '';
                    openBundleFile.current(file);
                  }}
                />
                <button
                  type="button"
                  className="xr-secondary xr-bundle-btn"
                  data-testid="xr-open-bundle-button"
                  disabled={view.bundleLoading}
                  onClick={() => bundleInputRef.current?.click()}
                >
                  {view.bundleLoading ? 'Opening…' : 'Open a show file'}
                </button>
              </div>
            )}
            {!view.builtRecipe && view.urlWriteFailed && (
              <p className="xr-keep-warn" role="status" data-testid="xr-url-warn">
                This browser couldn&apos;t restore the address bar. Don&apos;t share this page&apos;s address; open it fresh from your saved link.
              </p>
            )}
            {view.builtRecipe && (() => {
              const count = view.builtRecipe.pieces?.length ?? 0;
              const pieceLine = count === 0
                ? 'Open it in StageForge to go on, share it or add lights.'
                : `It has ${count} ${count === 1 ? 'piece' : 'pieces'}. Open it in StageForge to go on, share it or add lights.`;
              return (
                <section className="xr-keep-stage" data-testid="xr-keep-stage" aria-labelledby="xr-keep-title">
                  <h2 id="xr-keep-title">Your stage is ready to keep</h2>
                  <p>{pieceLine}</p>
                  {view.urlWriteFailed && (
                    <p className="xr-keep-warn" role="status">
                      This browser couldn&apos;t put your stage in the address. Keep it before you close this page.
                    </p>
                  )}
                  <div className="xr-keep-actions">
                    {view.builtEncoded && (
                      <a
                        className="xr-enter"
                        data-testid="xr-keep-open"
                        href={`${import.meta.env.BASE_URL}?build=${view.builtEncoded}`}
                      >
                        Keep this stage
                      </a>
                    )}
                    {view.builtPublicUrl && (
                      <button
                        type="button"
                        className="xr-secondary"
                        data-testid="xr-keep-copy"
                        aria-live="polite"
                        onClick={() => {
                          if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
                            setKeepManual(true);
                            return;
                          }
                          try {
                            void navigator.clipboard.writeText(view.builtPublicUrl).then(() => {
                              setKeepManual(false);
                              setKeepCopied(true);
                              window.clearTimeout(keepCopyTimer.current);
                              keepCopyTimer.current = window.setTimeout(() => setKeepCopied(false), 2000);
                            }).catch(() => setKeepManual(true));
                          } catch {
                            setKeepManual(true);
                          }
                        }}
                      >
                        {keepCopied ? 'Copied' : 'Copy the link'}
                      </button>
                    )}
                  </div>
                  {keepManual && view.builtPublicUrl && (
                    <input
                      type="text"
                      readOnly
                      className="xr-keep-manual"
                      aria-label="Shareable stage link"
                      value={view.builtPublicUrl}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  )}
                </section>
              );
            })()}
            <a
              className="xr-back-link"
              href={
                cleanShareableBuild
                  ? `${import.meta.env.BASE_URL}?build=${cleanShareableBuild}`
                  : concertActive
                    ? `${import.meta.env.BASE_URL}?concert=detroit&act=${view.actIndex + 1}`
                    : `${import.meta.env.BASE_URL}`
              }
            >
              {concertActive ? `← Back to StageForge Studio · Detroit Act ${activeAct.actNumber}` : '← Back to StageForge Studio'}
            </a>
          </div>
        </section>
      )}
      {view.mode === 'xr' && view.phase === 'entering' && (
        <div className="xr-entry-status" role="status">Starting VR…</div>
      )}
    </main>
  );
}
