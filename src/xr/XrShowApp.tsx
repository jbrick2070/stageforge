import { useEffect, useRef, useState } from 'react';
import { StageEngine } from '../engine/StageEngine';
import {
  CROWD_DANCE_MODE_LABELS,
  nextCrowdDanceMode,
  type CrowdDanceMode,
} from '../data/crowdDance';
import { getDemoPosition } from '../data/demoShow';
import { stageForgePwaStatus } from '../pwa/register';
import { useLive } from '../state/liveTelemetry';
import type { AudioMetrics } from '../types/show';
import { defaultXrQualityProfile, snapYaw, viewpointHeadPose, type XrEyeMode } from './audienceExperience';
import { requestAudienceSession, WEBXR_REFERENCE_SPACE, webXrErrorMessage, xrSessionQuality } from './webXrAudience';
import { loadCustomStageForXrWalk } from './xrHandoff';
import { prepareXrShowAudio, type XrShowAudio } from './xrShowAudio';
import {
  deriveXrCustomAmbience,
  deriveXrShowViewpoints,
  ensureClearXrViewpoints,
  nextClearXrViewpoint,
  type XrShowViewpoint,
} from './xrShowChoreography';
import { isSignalTower } from '../data/signalTower';
import { createXrLookDeckState, evaluateXrLookDeck, stepXrLookDeck, type XrLookDeckState } from './xrShowLooks';
import {
  createXrShowGamepadState,
  pollXrShowGamepads,
  xrShowKeyboardAction,
  XR_SHOW_CONTROL_ROWS,
  XR_SHOW_RETRY_CONTROL,
  XR_SHOW_SAFETY_LABEL,
  XR_SHOW_SNAP_FADE_MS,
  XR_SHOW_SHOW_HUD_CONTROL,
  type XrShowActionId,
} from './xrShowInput';
import { WebXrShowScene } from './xrShowScene';

const OPENING = getDemoPosition(0);
const XR_MODEL_LOAD_ESCAPE_MS = 15_000;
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

export function XrShowApp() {
  const pwaStatus = useLive(stageForgePwaStatus);
  const shell = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const fade = useRef<HTMLDivElement>(null);
  const enter = useRef<(requested: Exclude<ShowMode, 'landing'>) => void>(() => {});
  const activate = useRef<ShowAction>(() => {});
  const continueWithPlaceholders = useRef<() => void>(() => {});
  const [view, setView] = useState({
    mode: 'landing' as ShowMode, phase: 'loading' as ShowPhase, immersive: false, notice: '',
    isCustom: false, title: 'Signal Tower', lookLabel: 'Auto Show', lookIndex: 0, lookCount: 1,
    modelsLoading: 0, modelsTotal: 0, canContinueWithPlaceholders: false,
    sectionLabel: OPENING.label, bar: 1, totalBars: OPENING.totalBars, timeSeconds: 0, sectionProgress: 0,
    audioState: 'ready' as XrShowAudio['state'], audioRetryNeeded: false, muted: false,
    viewpoint: '', viewpointLabel: '', nextViewpointLabel: '', destinationLabel: '',
    crowdDanceMode: 'auto' as CrowdDanceMode, eyeMode: 'standing' as XrEyeMode, vignette: false, hudOpen: true,
  });

  useEffect(() => {
    const container = shell.current!;
    const canvasHost = viewport.current!;
    const curtain = fade.current!;
    const abort = new AbortController();
    const gamepads = createXrShowGamepadState();
    let engine: StageEngine | undefined;
    let audio: XrShowAudio | undefined;
    let scene: WebXrShowScene | null = null;
    let viewpoints: XrShowViewpoint[] = [];
    let currentViewpoint: XrShowViewpoint | undefined;
    let isCustom = false;
    let title = 'Signal Tower';
    let lookDeck: XrLookDeckState | null = null;
    let mode: ShowMode = 'landing';
    let phase: ShowPhase = 'loading';
    let immersive = false;
    let ready = false;
    let notice = '';
    let modelsLoading = 0;
    let modelsTotal = 0;
    let canContinueWithPlaceholders = false;
    let eyeMode: XrEyeMode = 'standing';
    let crowdDanceMode: CrowdDanceMode = 'auto';
    let vignette = false;
    let hudOpen = true;
    let fullscreenEntered = false;
    let yaw = 0;
    let blink: { start: number; apply: (() => void) | null; destinationLabel: string | null } | null = null;
    let lastUpdate = 0;
    let updateQueued = false;
    let animationFrame = 0;
    const hudStatus = {
      sectionLabel: OPENING.label, lookLabel: 'Auto Show', lookIndex: 0, crowdDanceLabel: CROWD_DANCE_MODE_LABELS.auto,
      bar: 1, totalBars: OPENING.totalBars, timeSeconds: 0, sectionProgress: 0,
      audioState: 'ready' as XrShowAudio['state'], audioRetryNeeded: false, playing: false, muted: false,
      orientationFadeProgress: 0, orientationFadeComplete: false,
    };

    function status() {
      const position = audio?.position ?? OPENING;
      hudStatus.sectionLabel = position.label;
      hudStatus.lookIndex = lookDeck?.index ?? 0;
      hudStatus.lookLabel = lookDeck?.looks[lookDeck.index]?.label ?? 'Auto Show';
      hudStatus.crowdDanceLabel = CROWD_DANCE_MODE_LABELS[crowdDanceMode];
      hudStatus.bar = position.bar + 1;
      hudStatus.totalBars = position.totalBars;
      hudStatus.timeSeconds = audio?.playbackSeconds ?? 0;
      hudStatus.sectionProgress = position.sectionProgress;
      hudStatus.audioState = audio?.state ?? 'ready';
      hudStatus.audioRetryNeeded = audio?.audioRetryNeeded ?? false;
      hudStatus.playing = hudStatus.audioState === 'playing';
      hudStatus.muted = audio?.muted ?? false;
      hudStatus.orientationFadeProgress = audio?.orientationFadeProgress ?? 0;
      hudStatus.orientationFadeComplete = audio?.orientationFadeComplete ?? false;
      return hudStatus;
    }

    function publish() {
      if (abort.signal.aborted) return;
      if (phase === 'orienting' && audio?.orientationFadeComplete) phase = 'running';
      const nextView = nextClearXrViewpoint(viewpoints, currentViewpoint?.id);
      setView({
        mode, phase, immersive, notice, isCustom, title,
        lookCount: lookDeck?.looks.length ?? 1,
        modelsLoading, modelsTotal, canContinueWithPlaceholders,
        ...status(),
        viewpoint: currentViewpoint?.id ?? '', viewpointLabel: currentViewpoint?.label ?? '',
        nextViewpointLabel: nextView?.label ?? '',
        destinationLabel: blink?.destinationLabel ?? '',
        crowdDanceMode,
        eyeMode, vignette, hudOpen,
      });
    }

    function setCinemaPose() {
      if (currentViewpoint) {
        engine?.setXrShowCinemaView(viewpointHeadPose(currentViewpoint, eyeMode, yaw), currentViewpoint.pitchRad);
      }
    }

    function resetLanding(message = '') {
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
      const previousPhase = phase;
      phase = 'exiting';
      publish();
      if (mode === 'xr') {
        if (audio?.state === 'playing') audio.togglePlayback();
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
      try {
        session = await request;
        if (abort.signal.aborted || engine?.isContextLost()) {
          audio?.reset();
          await endUnattachedSession(session);
          if (!abort.signal.aborted) resetLanding('The 3D renderer is restoring. Try again when it is ready.');
          return;
        }
        await engine!.enterWebXrSession(session, {
          referenceSpaceType: WEBXR_REFERENCE_SPACE,
          ...xrSessionQuality(defaultXrQualityProfile(navigator.userAgent)),
          createScene(renderer, stage, xrSession, referenceSpace) {
            scene = new WebXrShowScene(renderer, stage, xrSession, referenceSpace, {
              viewpoints,
              eyeMode,
              actions: {
                getStatus: status,
                playPause: () => audio?.togglePlayback(),
                nextSection: () => audio?.nextSection(),
                prevLook: () => { if (lookDeck) { stepXrLookDeck(lookDeck, -1, performance.now()); publish(); } },
                nextLook: () => { if (lookDeck) { stepXrLookDeck(lookDeck, 1, performance.now()); publish(); } },
                cycleCrowdDance: () => {
                  crowdDanceMode = nextCrowdDanceMode(crowdDanceMode);
                  engine?.setCrowdDanceChoreography(crowdDanceMode);
                  publish();
                },
                restart: () => audio?.restart(),
                mute: () => audio?.toggleMute(),
                retryAudio: () => audio?.retry(),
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
        // StageEngine ends sessions it has leased. A loss before attachment still needs an end.
        if (session && !scene && engine?.isContextLost()) await endUnattachedSession(session);
        resetLanding(webXrErrorMessage(error));
      }
    }

    enter.current = (requested) => {
      if (phase !== 'ready' || !audio || !engine || engine.isContextLost()) return;
      notice = '';
      mode = requested;
      phase = 'entering';
      currentViewpoint = viewpoints.find((item) => item.id === 'foh' && !item.blocked)
        ?? viewpoints.find((item) => !item.blocked);
      yaw = 0;
      eyeMode = 'standing';
      vignette = false;
      hudOpen = true;
      fullscreenEntered = false;
      audio.unlock();
      if (requested === 'xr') {
        try {
          void attachSession(requestAudienceSession());
        } catch (error) {
          resetLanding(webXrErrorMessage(error));
          return;
        }
      } else {
        fullscreen();
        curtain.style.opacity = '1';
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
        setCinemaPose();
      }, next.label);
    }

    activate.current = (id) => {
      if (mode !== 'cinema' || phase === 'exiting') return;
      if (id === 'exit') { void exit(); return; }
      if (id === 'retry-audio') { audio?.retry(); publish(); return; }
      if (id === 'fullscreen') { fullscreen(); return; }
      if (id === 'hide-hud' || id === 'show-hud' || id === 'hud:toggle') {
        hudOpen = id === 'hud:toggle' ? !hudOpen : id === 'show-hud';
        publish();
        return;
      }
      if (!audio?.orientationFadeComplete) return;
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
        case 'play-pause': audio.togglePlayback(); break;
        case 'next-section': audio.nextSection(); break;
        case 'prev-look': if (lookDeck) stepXrLookDeck(lookDeck, -1, performance.now()); break;
        case 'next-look': if (lookDeck) stepXrLookDeck(lookDeck, 1, performance.now()); break;
        case 'crowd-dance':
          crowdDanceMode = nextCrowdDanceMode(crowdDanceMode);
          engine?.setCrowdDanceChoreography(crowdDanceMode);
          break;
        case 'restart': audio.restart(); break;
        case 'mute': audio.toggleMute(); break;
      }
      publish();
    };

    function onKey(event: KeyboardEvent) {
      if (mode !== 'cinema' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === ' ' && event.target instanceof HTMLButtonElement &&
          event.target.matches(':focus-visible')) return;
      const id = xrShowKeyboardAction(event.key);
      if (!id) return;
      event.preventDefault();
      activate.current(id);
    }

    function onFrame() {
      if (mode === 'landing' || !audio) return;
      if (mode === 'xr') {
        if (phase === 'orienting' && audio.orientationFadeComplete) publish();
        return;
      }
      const now = performance.now();
      let opacity = 1 - audio.orientationFadeProgress;
      if (blink) {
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
      if (mode === 'cinema' && navigator.getGamepads) pollXrShowGamepads(gamepads, navigator.getGamepads(), activate.current);
      animationFrame = requestAnimationFrame(pollHostInput);
    }

    async function prepare() {
      const audioReady = prepareXrShowAudio(import.meta.env.BASE_URL, location.href, abort.signal);
      const vrReady = supportsImmersiveVr();
      // Observe the audio result even if synchronous renderer construction fails.
      void audioReady.then((prepared) => {
        if (abort.signal.aborted) prepared.dispose();
        else audio = prepared;
      }, () => {});
      try {
        const walk = await loadCustomStageForXrWalk(location.search);
        if (abort.signal.aborted) return;
        isCustom = walk.isCustom;
        title = walk.title;
        if (walk.fallbackNotice) notice = walk.fallbackNotice;
        lookDeck = createXrLookDeckState(walk.isCustom, walk.showState, walk.cues);
        publish();
        const activeDeck = lookDeck;

        let markRendered!: () => void;
        const rendered = new Promise<void>((resolve) => { markRendered = resolve; });
        const customAmbience = walk.isCustom && !isSignalTower(walk.rig)
          ? deriveXrCustomAmbience(walk.rig, true)
          : undefined;
        engine = new StageEngine(canvasHost, walk.rig, walk.showState,
          (dt) => audio?.getMetrics(dt) ?? SILENT, undefined, undefined, {
            stage: walk.stage,
            crowd: walk.crowd,
            // Use the built-in crowd so every viewpoint works with the offline shell.
            renderSettings: { detailedHumans: false },
            xrShowLighting: (state, pos, signalTower) => evaluateXrLookDeck(
              activeDeck,
              state,
              pos,
              signalTower ? true : walk.rig,
              performance.now(),
            ),
            xrCustomAmbience: customAmbience,
            prefersReducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
            onFrameRendered: () => { markRendered(); onFrame(); },
          });
        if (walk.cachedModels.size > 0) {
          engine.setUserModelBytesResolver(digest => walk.cachedModels.get(digest));
        }
        engine.previewRig();
        const { foh, obstacles } = engine.getWebXrViewpointContext();
        viewpoints = ensureClearXrViewpoints(deriveXrShowViewpoints(walk.rig, foh, obstacles), walk.rig, foh);
        currentViewpoint = viewpoints.find((point) => point.id === 'foh' && !point.blocked)
          ?? viewpoints.find((point) => !point.blocked);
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
        if (settledModelStatus.loaded > 0) {
          engine.previewRig();
        }
        immersive = supported;
        ready = true;
        phase = 'ready';
        publish();
      } catch {
        if (abort.signal.aborted) return;
        abort.abort();
        engine?.dispose();
        audio?.dispose();
        setView((current) => ({ ...current, phase: 'unavailable', notice: `${title} could not load in this browser.` }));
      }
    }

    const probe = Object.freeze({
      get pwaStatus() { return stageForgePwaStatus.get(); },
      read: () => {
        const xr = engine?.webXrDiagnostics() ?? null;
        const hud = scene?.diagnostics();
        return {
          ready, mode, phase, isCustom, title, notice,
          lookCount: lookDeck?.looks.length ?? 1,
          ...status(),
          pwaStatus: stageForgePwaStatus.get(),
          sectionIndex: audio?.position.sectionIndex ?? 0,
          viewpoint: hud?.currentViewpoint ?? currentViewpoint?.id ?? null,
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
          userModels: engine?.userModelDiagnostics() ?? null,
          userModelStatus: engine?.userModelLoadStatus() ?? null,
          xr,
        };
      },
      gaze: (...args: Parameters<WebXrShowScene['gazeForTest']>) => scene?.gazeForTest(...args),
      transientPointer: (...args: Parameters<WebXrShowScene['transientPointerForTest']>) => scene?.transientPointerForTest(...args),
      jumpToSection: (index: number) => audio?.jumpToSection(index),
    });
    if (new URLSearchParams(location.search).has('probe')) {
      Object.defineProperty(window, 'stageforgeXrShowProbe', { value: probe, configurable: true });
    }
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    animationFrame = requestAnimationFrame(pollHostInput);
    void prepare();

    return () => {
      abort.abort();
      cancelAnimationFrame(animationFrame);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement === container) void document.exitFullscreen().catch(() => {});
      engine?.dispose();
      audio?.dispose();
      Reflect.deleteProperty(window, 'stageforgeXrShowProbe');
    };
  }, []);

  const active = view.mode !== 'landing';
  const cinema = view.mode === 'cinema';
  const time = Math.floor(view.timeSeconds);
  const clock = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
  return (
    <main ref={shell} className="xr-show" aria-label="StageForge XR Show">
      <div ref={viewport} className="xr-viewport" aria-hidden="true" />
      {cinema && view.vignette && <div className="xr-vignette" aria-hidden="true" />}
      <div ref={fade} className="xr-fade" aria-hidden="true" />
      <div className={`xr-blink-destination${cinema && view.destinationLabel ? ' is-visible' : ''}`} role="status" aria-live="polite" data-testid="xr-blink-destination">
        {cinema && view.destinationLabel ? `Moving to ${view.destinationLabel}` : ''}
      </div>
      {!active && (
        <section className="xr-landing" aria-labelledby="xr-title">
          <div className="xr-panel">
            <p className="xr-kicker">{view.isCustom ? 'STAGEFORGE 3D · CUSTOM STAGE VR' : 'STAGEFORGE 3D · LDI HEADLINER'}</p>
            <h1 id="xr-title">{view.isCustom ? view.title : <>Signal<br />Tower</>}</h1>
            <p className="xr-description">
              {view.isCustom
                ? 'Walk your custom stage in 360° VR or fullscreen cinema. Switch viewpoints and cycle looks at your own pace.'
                : 'A synchronized 360° lighting and laser simulation. Choose a viewpoint and experience the arena at your own pace.'}
            </p>
            <p className="xr-safety">{XR_SHOW_SAFETY_LABEL}</p>
            {(pwaStatus === 'ready' || pwaStatus === 'offline-cached') && (
              <p className="xr-offline-ready" role="status">Offline Show Ready</p>
            )}
            {view.phase === 'ready' && (
              <>
                <p className="xr-device">
                  {view.immersive ? 'WebXR Immersive VR Ready' : '360° Fullscreen Cinema Ready'}
                  {!view.immersive && <small>OLED display glasses · XREAL / VITURE / RayNeo · desktop / phone</small>}
                </p>
                <button type="button" className="xr-primary" onClick={() => enter.current(view.immersive ? 'xr' : 'cinema')}>
                  {view.immersive ? 'Enter XR Show' : 'Enter 360° Cinema Show'}
                </button>
                {view.immersive && (
                  <button type="button" className="xr-secondary" onClick={() => enter.current('cinema')}>360° Cinema Mode</button>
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
            <a className="xr-back-link" href={`${import.meta.env.BASE_URL}`}>← Back to StageForge Studio</a>
          </div>
        </section>
      )}
      {view.mode === 'xr' && view.phase === 'entering' && (
        <div className="xr-entry-status" role="status">Connecting to immersive VR…</div>
      )}
      {cinema && (
        <div className="xr-cinema">
          {view.audioRetryNeeded && (
            <button type="button" className="xr-retry" onClick={(event) => {
              if (event.detail > 0) event.currentTarget.blur();
              activate.current(XR_SHOW_RETRY_CONTROL.id);
            }}>
              {XR_SHOW_RETRY_CONTROL.label}
            </button>
          )}
          {view.hudOpen ? (
            <section className="xr-hud" aria-label="Show controls">
              <header>
                <div>
                  <h2>{view.lookIndex > 0 ? view.lookLabel : view.sectionLabel}</h2>
                  <p>
                    {view.lookIndex > 0 ? `Look ${view.lookIndex}/${view.lookCount - 1}` : `Bar ${view.bar}/${view.totalBars}`}
                    {' · '}{clock}{' · '}{view.destinationLabel ? `Moving to ${view.destinationLabel}` : view.viewpointLabel}
                    {!view.destinationLabel && view.nextViewpointLabel ? ` · Next: ${view.nextViewpointLabel}` : ''}
                  </p>
                </div>
                <div>
                  <p className="xr-safety">{XR_SHOW_SAFETY_LABEL}</p>
                  <p>{AUDIO_LABELS[view.audioState]}{view.muted ? ' · Muted' : ''}</p>
                </div>
              </header>
              <progress value={view.sectionProgress} aria-label="Section progress" />
              {XR_SHOW_CONTROL_ROWS.map((row) => (
                <div className="xr-controls" key={row[0].id}>
                  {row.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={
                        id.startsWith('seat:') ? id === `seat:${view.viewpoint}` :
                        id.startsWith('eye:') ? id === `eye:${view.eyeMode}` :
                        id === 'vignette' ? view.vignette : id === 'mute' ? view.muted : undefined
                      }
                      onClick={(event) => {
                        if (event.detail > 0) event.currentTarget.blur();
                        activate.current(id);
                      }}
                    >
                      {id === 'play-pause' ? view.audioState === 'playing' ? 'PAUSE' : 'PLAY' :
                        id === 'mute' && view.muted ? 'UNMUTE' :
                        id === 'crowd-dance' ? `CROWD: ${CROWD_DANCE_MODE_LABELS[view.crowdDanceMode].toUpperCase()}` : label}
                    </button>
                  ))}
                </div>
              ))}
            </section>
          ) : (
            <button type="button" className="xr-show-tab" onClick={(event) => {
              if (event.detail > 0) event.currentTarget.blur();
              activate.current(XR_SHOW_SHOW_HUD_CONTROL.id);
            }}>
              {XR_SHOW_SHOW_HUD_CONTROL.label}
            </button>
          )}
        </div>
      )}
    </main>
  );
}
