import { useEffect, useRef, useState } from 'react';
import { StageEngine } from '../engine/StageEngine';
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
  parseConcertUrlParams,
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
import { loadXrQualityProfile, snapYaw, viewpointHeadPose, type XrEyeMode } from './audienceExperience';
import { requestAudienceSession, WEBXR_REFERENCE_SPACE, webXrErrorMessage, xrSessionQuality } from './webXrAudience';
import { XrShowAudio, type PreparedTrack } from './xrShowAudio';
import type { XrTakePlayer } from './xrTakePlayer';
import { XrVisibilityPauseController, type XrVisibilityBlockReason } from './xrVisibility';
import {
  deriveXrCustomAmbience,
  deriveXrShowViewpoints,
  ensureClearXrViewpoints,
  nextClearXrViewpoint,
  type XrShowViewpoint,
} from './xrShowChoreography';
import { isSignalTower, SIGNAL_TOWER, SIGNAL_TOWER_STAGE } from '../data/signalTower';
import { createXrLookDeckState, evaluateXrLookDeck, stepXrLookDeck, type XrLookDeckState } from './xrShowLooks';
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
  const downloadDetroitOffline = useRef<() => void>(() => {});
  const cancelDetroitOffline = useRef<() => void>(() => {});
  const removeDetroitOffline = useRef<() => void>(() => {});
  const bundleInputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState({
    mode: 'landing' as ShowMode, phase: 'loading' as ShowPhase, immersive: false, notice: '',
    isCustom: false, hasTake: false, title: 'Signal Tower',
    lookLabel: 'Auto Show', lookMode: 'auto' as 'take' | 'auto' | 'static', lookIndex: 0, lookCount: 1,
    takeDurationSeconds: 0, bundleLoading: false,
    detroitOfflineSupported: false, detroitOfflineDownloading: false,
    detroitOfflineCount: 0, detroitOfflineTotal: DETROIT_CONCERT_ACTS.length,
    detroitOfflineReady: false, detroitOfflineLabel: '', detroitOfflineError: '',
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
    const urlConcert = parseConcertUrlParams(location.search);
    let engine: StageEngine | undefined;
    let audio: XrShowAudio | undefined;
    let takePlayer: XrTakePlayer | null = null;
    let lastTakeAppliedLook: ShowState | null = null;
    let settledStaticLookIndex: number | null = null;
    let takeAutoElapsedSec = 0;
    let hasTake = false;
    let bundleLoading = false;
    let detroitOfflineSupported = false;
    let detroitOfflineDownloading = false;
    let detroitOfflineCount = 0;
    const detroitOfflineTotal = DETROIT_CONCERT_ACTS.length;
    let detroitOfflineReady = false;
    let detroitOfflineLabel = '';
    let detroitOfflineError = '';
    let detroitOfflineAbort: AbortController | null = null;
    let detroitOfflineGen = 0;
    const visibilityPause = new XrVisibilityPauseController();
    let scene: WebXrShowScene | null = null;
    let viewpoints: XrShowViewpoint[] = [];
    let currentViewpoint: XrShowViewpoint | undefined;
    let activeRig: RigConfig = SIGNAL_TOWER;
    let activeStage: NativeStage | undefined = SIGNAL_TOWER_STAGE;
    let isCustom = false;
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
    let transitionGen = 0;
    let autoAdvancedActIndex = -1;
    let mode: ShowMode = 'landing';
    let phase: ShowPhase = 'loading';
    let immersive = false;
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
        audio.attachOutputExtension(graph);
        spatialGraph = graph;
        if (engine && mode !== 'xr') {
          engine.getCameraPoseForAudio(audioPosScratch, audioFwdScratch, audioUpScratch);
          graph.updateListenerPose(audioPosScratch, audioFwdScratch, audioUpScratch, performance.now());
        }
        publish();
        return true;
      } catch {
        if (gen === spatialAudioGen && !abort.signal.aborted) {
          detachSpatialAudio();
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

    function applyConcertVenue(act: ConcertActSpec, preserveSeat: boolean, preferredOverride?: string): XrShowViewpoint | undefined {
      if (!engine) return currentViewpoint;
      const bundle = resolveConcertActStage(act);
      activeRig = bundle.rig;
      activeStage = bundle.stage;
      const ambience = isSignalTower(bundle.rig) ? undefined : deriveXrCustomAmbience(bundle.rig, true);
      engine.setXrCustomAmbience(ambience);
      engine.rebuildRig(bundle.rig, bundle.stage);
      void engine.setDetroitActOpticalScenery(act.id);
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

    async function refreshDetroitOfflineStatus() {
      if (unmounted) return;
      const gen = ++detroitOfflineGen;
      try {
        const mod = await import('../pwa/concertMediaCache');
        const snap = await mod.inspectDetroitOfflineCache(import.meta.env.BASE_URL, location.href);
        if (unmounted || gen !== detroitOfflineGen) return;
        detroitOfflineSupported = snap.supported;
        detroitOfflineCount = snap.cachedCount;
        detroitOfflineReady = snap.ready;
        publish();
      } catch {
        if (!unmounted && gen === detroitOfflineGen) {
          detroitOfflineSupported = false;
          publish();
        }
      }
    }

    downloadDetroitOffline.current = () => {
      if (detroitOfflineDownloading || unmounted) return;
      detroitOfflineAbort?.abort();
      const ctrl = new AbortController();
      const gen = ++detroitOfflineGen;
      detroitOfflineAbort = ctrl;
      detroitOfflineDownloading = true;
      detroitOfflineError = '';
      detroitOfflineLabel = `Downloading 0/${detroitOfflineTotal}…`;
      publish();
      void (async () => {
        try {
          const mod = await import('../pwa/concertMediaCache');
          const res = await mod.downloadDetroitOfflineCache(import.meta.env.BASE_URL, location.href, {
            signal: ctrl.signal,
            onProgress: (p) => {
              if (unmounted || ctrl.signal.aborted || gen !== detroitOfflineGen) return;
              detroitOfflineCount = p.cachedCount;
              detroitOfflineLabel = `Downloading ${p.cachedCount}/${p.totalCount} · ${p.currentActTitle}…`;
              publish();
            },
          });
          if (unmounted || gen !== detroitOfflineGen) return;
          detroitOfflineSupported = res.supported;
          detroitOfflineCount = res.cachedCount;
          detroitOfflineReady = res.ready;
          detroitOfflineDownloading = false;
          detroitOfflineLabel = '';
          detroitOfflineError = res.status === 'error' ? (res.message ?? 'Offline download failed.') : '';
          publish();
        } catch {
          if (unmounted || gen !== detroitOfflineGen) return;
          detroitOfflineDownloading = false;
          detroitOfflineLabel = '';
          detroitOfflineError = 'Offline download failed.';
          publish();
        } finally {
          if (detroitOfflineAbort === ctrl) detroitOfflineAbort = null;
        }
      })();
    };

    cancelDetroitOffline.current = () => {
      detroitOfflineGen++;
      detroitOfflineAbort?.abort();
      detroitOfflineAbort = null;
      if (detroitOfflineDownloading) {
        detroitOfflineDownloading = false;
        detroitOfflineLabel = '';
        publish();
      }
    };

    removeDetroitOffline.current = () => {
      const gen = ++detroitOfflineGen;
      detroitOfflineAbort?.abort();
      detroitOfflineAbort = null;
      detroitOfflineDownloading = false;
      detroitOfflineLabel = '';
      detroitOfflineError = '';
      void (async () => {
        try {
          const mod = await import('../pwa/concertMediaCache');
          await mod.removeDetroitOfflineCache();
        } catch {
          // Ignore delete errors.
        }
        if (unmounted || gen !== detroitOfflineGen) return;
        detroitOfflineCount = 0;
        detroitOfflineReady = false;
        publish();
      })();
    };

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
      return hudStatus;
    }

    function publish() {
      if (unmounted) return;
      if (phase === 'orienting' && audio?.orientationFadeComplete) phase = 'running';
      const nextView = nextClearXrViewpoint(viewpoints, currentViewpoint?.id);
      const activeLookEntry = lookDeck?.looks[lookDeck.index];
      const takeDurationSeconds = takePlayer ? takePlayer.getStatus().durationMs / 1000 : 0;
      setView({
        mode, phase, immersive, notice, isCustom, hasTake, title,
        lookMode: activeLookEntry?.mode ?? 'auto',
        takeDurationSeconds,
        bundleLoading,
        detroitOfflineSupported,
        detroitOfflineDownloading,
        detroitOfflineCount,
        detroitOfflineTotal,
        detroitOfflineReady,
        detroitOfflineLabel,
        detroitOfflineError,
        showId, actIndex, actLoading,
        intermissionKicker: intermission?.kicker ?? '',
        intermissionTitle: intermission?.title ?? '',
        intermissionSubtitle: intermission?.subtitle ?? '',
        lookCount: lookDeck?.looks.length ?? 1,
        modelsLoading, modelsTotal, canContinueWithPlaceholders,
        ...status(),
        viewpoint: currentViewpoint?.id ?? '', viewpointLabel: currentViewpoint?.label ?? '',
        nextViewpointLabel: nextView?.label ?? '',
        destinationLabel: blink?.destinationLabel ?? '',
        crowdDanceMode,
        eyeMode, vignette, hudOpen,
        spatialAudioEnabled, crowdBedEnabled, spatialHintDismissed,
        sbsMode,
      });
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
        await engine!.enterWebXrSession(session, {
          referenceSpaceType: WEBXR_REFERENCE_SPACE,
          ...xrSessionQuality(loadXrQualityProfile(navigator.userAgent)),
          onXrVisibility(state) {
            if (unmounted) return;
            applyVisibilityBlock('xr', state !== 'visible');
          },
          createScene(renderer, stage, xrSession, referenceSpace) {
            // Preload lazy optics/catalog/scenery/reflection chunks at show load (never cue time); 0 GPU textures while unused.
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
        engine.setXrCustomAmbience(undefined);
        void engine.setDetroitActOpticalScenery(null, { skipCrowdRebuild: true });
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
      void refreshDetroitOfflineStatus();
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
      if (phase !== 'ready' || actLoading || bundleLoading || !audio || !engine || engine.isContextLost()) return;
      notice = '';
      mode = requested;
      phase = 'entering';
      currentViewpoint = pickPreservedViewpoint(viewpoints, 'foh');
      yaw = 0;
      eyeMode = 'standing';
      vignette = false;
      hudOpen = true;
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
      if (mode === 'landing' || !audio) return;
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
      try {
        const { loadCustomStageForXrWalk } = await import('./xrHandoff');
        if (abort.signal.aborted) return;
        const walk = await loadCustomStageForXrWalk(location.search);
        if (abort.signal.aborted) return;
        isCustom = walk.isCustom;
        hasTake = Boolean(walk.isCustom && walk.timeline && (walk.timeline.events.length > 0 || walk.timeline.durationMs > 0));
        const bootDetroit = !walk.isCustom && urlConcert.showId === DETROIT_CONCERT_ID;
        showId = bootDetroit ? DETROIT_CONCERT_ID : 'signal-tower';
        actIndex = bootDetroit ? urlConcert.actIndex : 0;
        if (bootDetroit) {
          void refreshDetroitOfflineStatus();
        }
        const initialAct = bootDetroit ? getConcertAct(actIndex) : null;
        const initialStageBundle = initialAct ? resolveConcertActStage(initialAct) : null;
        activeRig = initialStageBundle ? initialStageBundle.rig : walk.rig;
        const initialStage = initialStageBundle ? initialStageBundle.stage : walk.stage;
        activeStage = initialStage;
        title = bootDetroit ? DETROIT_CONCERT_TITLE : walk.title;
        if (walk.fallbackNotice) notice = walk.fallbackNotice;
        lookDeck = createXrLookDeckState(walk.isCustom, walk.showState, walk.cues, hasTake);
        publish();
        const activeDeck = lookDeck;

        const audioReady = hasTake
          ? (async () => {
            const takeMod = await import('./xrTakePlayer');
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
              try {
                const prepared = await fetchConcertActAudio(import.meta.env.BASE_URL, location.href, initialAct, abort.signal);
                abort.signal.throwIfAborted();
                putActCache(initialAct.id, prepared);
                return new XrShowAudio(prepared);
              } catch (error) {
                if (abort.signal.aborted) throw error;
                notice = `Audio unavailable for Act ${initialAct.actNumber} — playing visual lighting score.`;
                return new XrShowAudio(null);
              }
            })()
            : (async () => {
              const track = await probeDemoTrack(import.meta.env.BASE_URL, location.href, abort.signal);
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

        let markRendered!: () => void;
        const rendered = new Promise<void>((resolve) => { markRendered = resolve; });
        const customAmbience = !isSignalTower(activeRig)
          ? deriveXrCustomAmbience(activeRig, true)
          : undefined;
        const xrAntialias = await vrReady;
        if (abort.signal.aborted) return;
        const xrProfile = loadXrQualityProfile(navigator.userAgent);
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
            xrAntialias,
            // Use the built-in crowd so every viewpoint works with the offline shell.
            // Wave C5 (L20): zero-draw LED angular response + non-standalone crowd lighting.
            renderSettings: {
              detailedHumans: false,
              ledAngularResponse: true,
              crowdLighting: xrProfile !== 'standalone-low',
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
            onFrameRendered: () => { markRendered(); onFrame(); },
          });
        engine.setCrowdCastMode(loadCrowdCastMode());
        if (walk.cachedModels.size > 0) {
          engine.setUserModelBytesResolver(digest => walk.cachedModels.get(digest));
        }
        if (bootDetroit && initialAct) {
          void engine.setDetroitActOpticalScenery(initialAct.id);
        }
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

        let supported = false;
        try {
          [, supported] = await Promise.all([audioReady, vrReady, rendered, modelsReady]);
        } finally {
          if (escapeTimer !== null) window.clearTimeout(escapeTimer);
          unsubscribeModelStatus?.();
          continueWithPlaceholders.current = () => {};
          canContinueWithPlaceholders = false;
        }
        if (abort.signal.aborted) return;
        const settledModelStatus = engine.userModelLoadStatus();
        modelsLoading = settledModelStatus.loading;
        modelsTotal = settledModelStatus.total;
        let xrAdmissionAllowed = true;
        if (modelsTotal > 0) {
          const decision = engine.applyXrModelBudgetAdmission('xr-show');
          xrAdmissionDecision = {
            entryAllowed: decision.entryAllowed,
            admittedCount: decision.admittedIds.size,
            placeholderCount: decision.placeholderIds.size,
            budgetDowngradedCount: decision.budgetDowngradedCount,
            projectedCalls: decision.projectedCalls,
            projectedTriangles: decision.projectedTriangles,
            maxCalls: decision.maxCalls,
            maxTriangles: decision.maxTriangles,
            notice: decision.notice,
          };
          xrAdmissionAllowed = decision.entryAllowed;
          if (decision.notice) {
            notice = notice ? `${notice} ${decision.notice}` : decision.notice;
          }
        }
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
        immersive = supported && xrAdmissionAllowed;
        ready = true;
        phase = 'ready';
        publish();
      } catch {
        if (unmounted) return;
        abort.abort();
        takePlayer?.dispose();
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
          intermissionActive: intermission !== null,
          intermissionPhase: hud?.intermission ?? intermission?.phase ?? null,
          intermissionTitle: intermission?.title ?? null,
          lookCount: lookDeck?.looks.length ?? 1,
          lookMode: lookDeck?.looks[lookDeck.index]?.mode ?? 'auto',
          take: takePlayer ? takePlayer.getStatus() : null,
          ...status(),
          pwaStatus: stageForgePwaStatus.get(),
          sectionIndex: audio?.position.sectionIndex ?? 0,
          viewpoint: hud?.currentViewpoint ?? currentViewpoint?.id ?? null,
          viewpointIds: viewpoints.filter((v) => !v.blocked).map((v) => v.id),
          viewpointLabel: currentViewpoint?.label ?? null,
          nextViewpointLabel: nextClearXrViewpoint(viewpoints, currentViewpoint?.id)?.label ?? null,
          destinationLabel: hud?.destinationLabel ?? blink?.destinationLabel ?? null,
          safetyLimiterLocked: engine?.getFullRateStrobePreview() === false,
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
          detroitOffline: {
            supported: detroitOfflineSupported,
            downloading: detroitOfflineDownloading,
            cachedCount: detroitOfflineCount,
            totalCount: detroitOfflineTotal,
            ready: detroitOfflineReady,
          },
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
      selectViewpoint: (id: string) => selectViewpoint(id),
      opticsDiagnostics: () => engine?.getRenderDiagnostics() ?? null,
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
      detroitOfflineAbort?.abort();
      detroitOfflineAbort = null;
      abortActFetches();
      disposeCinemaLook();
      detachSpatialAudio();
      cancelAnimationFrame(animationFrame);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onDocumentVisibilityChange);
      if (document.fullscreenElement === container) void document.exitFullscreen().catch(() => {});
      takePlayer?.dispose();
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
            {view.hudOpen && !view.spatialAudioEnabled && !view.spatialHintDismissed && !view.audioRetryNeeded && (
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
                  ? 'Watch your recorded lighting take and synced audio in 360° VR or fullscreen cinema, or step through Auto Show and saved cues.'
                  : 'Walk your custom stage in 360° VR or fullscreen cinema. Switch viewpoints and cycle looks at your own pace.'
                : concertActive
                  ? 'Seven original tracks across iconic Detroit venues — Grand Fox Theatre, Russell Industrial Warehouse, St. Andrew’s Club, Signal Tower, Hart Plaza Waterfront, and Detroit Ballpark Field. Autoplays with blackout intermissions, or jump to any Act.'
                  : 'A synchronized 360° lighting and laser simulation. Choose a viewpoint and experience the arena at your own pace.'}
            </p>
            {concertActive && view.phase === 'ready' && (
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
            {concertActive && view.phase === 'ready' && view.detroitOfflineSupported && (
              <div className="xr-offline-concert" data-testid="xr-detroit-offline">
                <div className="xr-offline-concert-row">
                  {view.detroitOfflineDownloading ? (
                    <>
                      <span className="xr-offline-concert-status" role="status">
                        {view.detroitOfflineLabel || `Downloading ${view.detroitOfflineCount}/${view.detroitOfflineTotal}…`}
                      </span>
                      <button
                        type="button"
                        className="xr-offline-btn"
                        data-testid="xr-detroit-offline-cancel"
                        onClick={() => cancelDetroitOffline.current()}
                      >
                        Cancel
                      </button>
                    </>
                  ) : view.detroitOfflineReady ? (
                    <>
                      <span className="xr-offline-concert-status is-ready" role="status">
                        Offline Detroit Ready ({view.detroitOfflineCount}/{view.detroitOfflineTotal})
                      </span>
                      <button
                        type="button"
                        className="xr-offline-btn"
                        data-testid="xr-detroit-offline-remove"
                        onClick={() => removeDetroitOffline.current()}
                      >
                        Remove offline
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="xr-offline-btn is-primary"
                        data-testid="xr-detroit-offline-download"
                        onClick={() => downloadDetroitOffline.current()}
                      >
                        {view.detroitOfflineCount > 0
                          ? `Resume offline audio (${view.detroitOfflineCount}/${view.detroitOfflineTotal})`
                          : `Download offline audio (${view.detroitOfflineTotal} acts)`}
                      </button>
                      {view.detroitOfflineCount > 0 && (
                        <button
                          type="button"
                          className="xr-offline-btn"
                          data-testid="xr-detroit-offline-remove"
                          onClick={() => removeDetroitOffline.current()}
                        >
                          Remove
                        </button>
                      )}
                    </>
                  )}
                </div>
                {view.detroitOfflineError && (
                  <p className="xr-offline-concert-error" role="status">{view.detroitOfflineError}</p>
                )}
              </div>
            )}
            <p className="xr-safety">{XR_SHOW_SAFETY_LABEL}</p>
            {(pwaStatus === 'ready' || pwaStatus === 'offline-cached') && (
              <p className="xr-offline-ready" role="status">
                {concertActive
                  ? (view.detroitOfflineReady ? 'Offline Detroit Ready' : 'App shell cached')
                  : view.isCustom
                    ? 'App shell cached'
                    : 'Offline Show Ready'}
              </p>
            )}
            {view.phase === 'ready' && (
              <>
                <p className="xr-device">
                  {view.immersive ? 'WebXR Immersive VR Ready' : '360° Fullscreen Cinema Ready'}
                  {concertActive && !view.actLoading && (
                    <small>All 7 tracks &amp; transforming venues · Auto-Advance · Act {activeAct.actNumber}/7 · {activeAct.title} ({activeAct.venueLabel})</small>
                  )}
                  {!concertActive && !view.immersive && (
                    <small>OLED display glasses · XREAL / VITURE / RayNeo · desktop / phone</small>
                  )}
                </p>
                <button
                  type="button"
                  className="xr-primary"
                  disabled={view.actLoading || view.bundleLoading}
                  onClick={() => enter.current(view.immersive ? 'xr' : 'cinema')}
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
                  aria-label="Open .sfshow or .stageforge.zip bundle"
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
                  {view.bundleLoading ? 'Opening bundle…' : 'Open .stageforge.zip'}
                </button>
              </div>
            )}
            <a
              className="xr-back-link"
              href={concertActive ? `${import.meta.env.BASE_URL}?concert=detroit&act=${view.actIndex + 1}` : `${import.meta.env.BASE_URL}`}
            >
              {concertActive ? `← Back to StageForge Studio · Detroit Act ${activeAct.actNumber}` : '← Back to StageForge Studio'}
            </a>
          </div>
        </section>
      )}
      {view.mode === 'xr' && view.phase === 'entering' && (
        <div className="xr-entry-status" role="status">Connecting to immersive VR…</div>
      )}
    </main>
  );
}
