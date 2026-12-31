import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Download,
  Film,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Pencil,
  ShieldAlert,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  addSavedShot,
  deleteSavedShot,
  loadSavedShots,
  MAX_SAVED_SHOTS,
  renameSavedShot,
  persistSavedShots,
  type SavedShot,
  type ShotViewMode,
} from '../data/savedShots';
import { setGuideFlag } from '../data/guideProgress';
import {
  triggerBlobDownload,
  type CaptureInterlockController,
  type CaptureSessionCoordinator,
  type EngineCaptureBindingsLike,
} from '../capture/captureSession';
import type { RecordingCapabilityResult } from '../capture/recordingCapabilities';
import type {
  ActiveRealtimeRecorder,
  RealtimeRecordingProgress,
} from '../capture/realtimeRecorder';
import type {
  StillCapabilityReport,
  StillResolutionPreset,
} from '../capture/stillCapture';
import type { OfflineFpsPresetId } from '../capture/offlineClock';
import type {
  OfflineCodecProbeRequest,
  OfflineCodecProbeResult,
  OfflineResolutionPreset,
} from '../capture/codecProbe';
import type {
  OfflineExportHost,
  OfflineExportProgress,
  OfflineResolutionLedgerCheck,
} from '../capture/offlineExport';
import {
  AAC_TIMING_NOTICE,
  EasyClipPanel,
  EasyClipShareButton,
  clampStart,
  type EasyClipPanelHandle,
  type EasyClipSongState,
} from './EasyClipPanel';

export interface CaptureExportModalProps {
  readonly documentId: string;
  readonly showTitle: string;
  readonly minimized: boolean;
  readonly onMinimize: () => void;
  readonly onExpand: () => void;
  readonly onClose: () => void;
  readonly onRecordingActiveChange: (active: boolean) => void;
  readonly onToast: (msg: string) => void;
  readonly getEngineBindings: () => EngineCaptureBindingsLike | null;
  readonly wakeStageForCapture: () => void;
  readonly setFrameObserver: (observer: ((canvas: HTMLCanvasElement) => void) | null) => void;
  readonly getProgramAudioTap: () => { readonly ctx: AudioContext; readonly gain: GainNode } | null;
  readonly interlock: CaptureInterlockController;
  readonly loadCaptureSession: () => Promise<typeof import('../capture/captureSession')>;
  readonly onPromoteShotToShow?: (shot: SavedShot) => { readonly ok: boolean; readonly error?: string; readonly name?: string };
  readonly offlineExportHost?: OfflineExportHost;
  readonly offlineAudioSelectionKey?: string;
  readonly defaultOfflineDurationSec?: number;
  readonly hasShowCameraTrack?: boolean;
  readonly offlineAudioSummary?: string;
  readonly initialCaptureTab?: 'capture' | 'offline';
  readonly initialOfflineResolution?: OfflineResolutionPreset;
  readonly easyClip?: { readonly dropMs: number | null; readonly songMs: number | null };
  readonly outputsLive?: boolean;
  readonly stageDark?: boolean;
  readonly proAllowed?: boolean;
  readonly onPreviewSeek?: (ms: number) => void;
  readonly onPreviewPlay?: (want: boolean) => void;
  readonly getSongState?: () => EasyClipSongState;
}

function formatDurationClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${Math.max(0, Math.round(bytes))} B`;
}

function formatShotViewSummary(shot: SavedShot): string {
  if (shot.viewMode === 'ortho-top') return `Ortho Top · ${shot.zoom.toFixed(1)}×`;
  if (shot.viewMode === 'ortho-front') return `Ortho Front · ${shot.zoom.toFixed(1)}×`;
  if (shot.viewMode === 'ortho-side') return `Ortho Side · ${shot.zoom.toFixed(1)}×`;
  return `FOV ${shot.fov}°`;
}

const STILL_PRESETS: readonly { readonly id: StillResolutionPreset; readonly label: string }[] = [
  { id: 'current', label: 'Current viewport' },
  { id: '1080p', label: '1080p (1920×1080)' },
  { id: '4k', label: '4K (3840×2160)' },
];

const OFFLINE_RESOLUTION_OPTIONS: readonly { readonly id: OfflineResolutionPreset; readonly label: string }[] = [
  { id: '720p', label: '720p (1280×720)' },
  { id: '1080p', label: '1080p (1920×1080)' },
  { id: '4k', label: '4K (3840×2160)' },
  { id: 'vertical', label: '9:16 phone (1080×1920)' },
];

const OFFLINE_FPS_OPTIONS: readonly { readonly id: OfflineFpsPresetId; readonly label: string }[] = [
  { id: '24', label: '24 fps (24/1)' },
  { id: '29.97', label: '29.97 fps (NTSC)' },
  { id: '30', label: '30 fps (30/1)' },
  { id: '60', label: '60 fps (60/1)' },
];

export const CaptureExportModal: React.FC<CaptureExportModalProps> = ({
  documentId,
  showTitle,
  minimized,
  onMinimize,
  onExpand,
  onClose,
  onRecordingActiveChange,
  onToast,
  getEngineBindings,
  wakeStageForCapture,
  setFrameObserver,
  getProgramAudioTap,
  interlock,
  loadCaptureSession,
  onPromoteShotToShow,
  offlineExportHost,
  offlineAudioSelectionKey,
  defaultOfflineDurationSec = 10,
  hasShowCameraTrack = false,
  offlineAudioSummary = 'Program audio (auto)',
  initialCaptureTab,
  initialOfflineResolution,
  easyClip,
  outputsLive,
  stageDark,
  proAllowed,
  onPreviewSeek,
  onPreviewPlay,
  getSongState,
}) => {
  // Saved camera shots (bound to current documentId, up to 12 local poses).
  const [shots, setShots] = useState<SavedShot[]>(() => loadSavedShots(documentId));
  const [newShotName, setNewShotName] = useState('');
  const [editingShotId, setEditingShotId] = useState<string | null>(null);
  const [editingShotName, setEditingShotName] = useState('');
  const [shotError, setShotError] = useState<string | null>(null);

  // Lazy capture session module & coordinator.
  const captureModRef = useRef<typeof import('../capture/captureSession') | null>(null);
  const coordinatorRef = useRef<CaptureSessionCoordinator | null>(null);
  const activeRecorderRef = useRef<ActiveRealtimeRecorder | null>(null);
  const mountedRef = useRef(true);
  const stillBusyRef = useRef(false);
  const startingRecordingRef = useRef(false);

  // Accessible focus management refs (M6).
  const dialogRef = useRef<HTMLElement | null>(null);
  const pillStopBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [stillPreset, setStillPreset] = useState<StillResolutionPreset>('1080p');
  const [stillCaps, setStillCaps] = useState<Partial<Record<StillResolutionPreset, StillCapabilityReport>>>({});
  const [stillBusy, setStillBusy] = useState(false);
  const [stillResult, setStillResult] = useState<string | null>(null);
  const [stillError, setStillError] = useState<string | null>(null);

  const [captureBlockedReason, setCaptureBlockedReason] = useState<string | null>(null);
  const [videoCap, setVideoCap] = useState<RecordingCapabilityResult | null>(null);
  const [probingVideo, setProbingVideo] = useState(true);
  const [startingRecording, setStartingRecording] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingProgress, setRecordingProgress] = useState<RealtimeRecordingProgress | null>(null);
  const [videoResult, setVideoResult] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  // Wave E4b (EL10): Offline Export tab state (WebCodecs probed lazily on tab entry).
  const [activeTab, setActiveTab] = useState<'capture' | 'offline'>(initialCaptureTab ?? 'capture');
  const [offlineResolution, setOfflineResolution] = useState<OfflineResolutionPreset>(initialOfflineResolution ?? '1080p');
  const [offlineFps, setOfflineFps] = useState<OfflineFpsPresetId>('30');
  const [offlineDurationSec, setOfflineDurationSec] = useState<string>(() =>
    String(Math.max(1, Math.min(3600, Math.round(defaultOfflineDurationSec)))),
  );
  const [offlineStartMs, setOfflineStartMs] = useState<number>(0);
  const [easyView, setEasyView] = useState<boolean>(Boolean(easyClip));
  const [filmLook, setFilmLook] = useState<boolean>(false);
  const [easyLengthSec, setEasyLengthSec] = useState<number>(15);
  const easySongMs = easyClip?.songMs ?? null;
  const easyDropMs = easyClip?.dropMs ?? null;
  const [easyStartMs, setEasyStartMs] = useState<number>(() =>
    clampStart(easyDropMs ?? 0, easySongMs, 15 * 1000),
  );
  const easyInitKeyRef = useRef<string | null>(easyClip ? `${easyDropMs ?? 'n'}:${easySongMs ?? 'n'}` : null);
  useEffect(() => {
    const nextView = Boolean(easyClip);
    setEasyView(nextView);
    const nextKey = easyClip ? `${easyDropMs ?? 'n'}:${easySongMs ?? 'n'}` : null;
    if (nextKey !== easyInitKeyRef.current) {
      easyInitKeyRef.current = nextKey;
      setFilmLook(false);
      setEasyStartMs(clampStart(easyDropMs ?? 0, easySongMs, easyLengthSec * 1000));
    }
  }, [easyClip, easyDropMs, easySongMs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setEasyStartMs((s) => clampStart(s, easySongMs, easyLengthSec * 1000));
  }, [easySongMs, easyLengthSec]);
  const [exportedClip, setExportedClip] = useState<{
    readonly blob: Blob | null;
    readonly filename: string;
    readonly mimeType: string;
    readonly wav?: { readonly blob: Blob; readonly filename: string };
    readonly shareable: boolean;
  } | null>(null);
  const easyClipRef = useRef<EasyClipPanelHandle | null>(null);
  const easyExportedRef = useRef(false);
  const getEasyStillHost = useCallback(() => getEngineBindingsRef.current()?.stillHost ?? null, []);
  const handleCloseModal = useCallback(() => {
    easyClipRef.current?.stopListen(true);
    easyClipRef.current?.restoreOnClose(!easyExportedRef.current);
    setExportedClip(null);
    onClose();
  }, [onClose]);
  const [offlineIncludeAudio, setOfflineIncludeAudio] = useState(true);
  const [offlineUseCameraTrack, setOfflineUseCameraTrack] = useState(hasShowCameraTrack);
  const [offlineModules, setOfflineModules] = useState<{
    readonly codec: typeof import('../capture/codecProbe');
    readonly exporter: typeof import('../capture/offlineExport');
  } | null>(null);
  const [offlineLoadError, setOfflineLoadError] = useState<string | null>(null);
  const [offlineProbe, setOfflineProbe] = useState<{
    readonly key: string;
    readonly capability: OfflineCodecProbeResult | null;
    readonly error?: string;
  } | null>(null);
  const lastOfflineProbe = useRef(offlineProbe);
  lastOfflineProbe.current = offlineProbe;
  const pendingOfflineProbes = useRef(new Map<string, Promise<OfflineCodecProbeResult>>());
  const [offlineLedger, setOfflineLedger] = useState<OfflineResolutionLedgerCheck | null>(null);
  const [offlineExporting, setOfflineExporting] = useState(false);
  const [offlineProgress, setOfflineProgress] = useState<OfflineExportProgress | null>(null);
  const [offlineResult, setOfflineResult] = useState<string | null>(null);
  const [offlineNotices, setOfflineNotices] = useState<readonly string[]>([]);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const offlineBusyRef = useRef(false);
  const offlineHostRef = useRef(offlineExportHost);
  offlineHostRef.current = offlineExportHost;

  // Keep latest callbacks accessible without ever re-running mount probe or cancelling an active recording.
  const interlockRef = useRef(interlock);
  interlockRef.current = interlock;
  const loadCaptureSessionRef = useRef(loadCaptureSession);
  loadCaptureSessionRef.current = loadCaptureSession;
  const getEngineBindingsRef = useRef(getEngineBindings);
  getEngineBindingsRef.current = getEngineBindings;
  const wakeStageRef = useRef(wakeStageForCapture);
  wakeStageRef.current = wakeStageForCapture;
  const setFrameObserverRef = useRef(setFrameObserver);
  setFrameObserverRef.current = setFrameObserver;
  const getProgramAudioTapRef = useRef(getProgramAudioTap);
  getProgramAudioTapRef.current = getProgramAudioTap;
  const onRecordingActiveChangeRef = useRef(onRecordingActiveChange);
  onRecordingActiveChangeRef.current = onRecordingActiveChange;

  const ensureSession = useCallback(async () => {
    let mod = captureModRef.current;
    if (!mod) {
      mod = await loadCaptureSessionRef.current();
      captureModRef.current = mod;
    }
    if (!coordinatorRef.current) {
      coordinatorRef.current = new mod.CaptureSessionCoordinator({
        acquireCaptureInterlock: () => interlockRef.current.acquireCaptureInterlock(),
        releaseCaptureInterlock: () => interlockRef.current.releaseCaptureInterlock(),
      });
    }
    return { mod, coordinator: coordinatorRef.current };
  }, []);

  // Reload Saved Camera Shots whenever the active show document changes.
  useEffect(() => {
    setShots(loadSavedShots(documentId));
    setEditingShotId(null);
    setShotError(null);
  }, [documentId]);

  // Capture trigger focus on mount, restore focus on unmount, and cancel any active recording safely.
  useEffect(() => {
    mountedRef.current = true;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      mountedRef.current = false;
      activeRecorderRef.current?.cancel();
      activeRecorderRef.current = null;
      coordinatorRef.current?.cancelActiveRecording();
      coordinatorRef.current?.cancelActiveOfflineExport();
      onRecordingActiveChangeRef.current(false);
      const returnTarget = previousFocusRef.current?.isConnected
        ? previousFocusRef.current
        : document.querySelector<HTMLElement>('[data-testid="topbar-capture-toggle"]');
      returnTarget?.focus();
    };
  }, []);

  // Move focus cleanly into dialog on open/expand, or to REC pill on minimize (M6).
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (minimized && recording) {
        pillStopBtnRef.current?.focus();
        return;
      }
      if (!minimized && dialogRef.current) {
        const first = dialogRef.current.querySelector<HTMLElement>(
          'input:not(:disabled), button:not(:disabled)',
        );
        first?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [minimized, recording]);

  // Inspect still capabilities + probe Real-Time Recording capability lazily once on open.
  useEffect(() => {
    let cancelled = false;
    setProbingVideo(true);
    void ensureSession()
      .then(async ({ coordinator }) => {
        if (cancelled) return;
        const bindings = getEngineBindingsRef.current();
        const stillHost = bindings?.stillHost ?? null;
        if (stillHost) {
          setCaptureBlockedReason(stillHost.getCaptureBlockedReason?.() ?? null);
          const caps: Partial<Record<StillResolutionPreset, StillCapabilityReport>> = {
            current: coordinator.inspectStillCapability(stillHost, 'current'),
            '1080p': coordinator.inspectStillCapability(stillHost, '1080p'),
            '4k': coordinator.inspectStillCapability(stillHost, '4k'),
          };
          setStillCaps(caps);
          if (caps['1080p'] && !caps['1080p'].allowed) {
            setStillPreset('current');
          }
        }
        const cap = await coordinator.probeVideoCapability();
        if (!cancelled) {
          setVideoCap(cap);
          setProbingVideo(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setProbingVideo(false);
          setVideoCap({
            available: false,
            tier: 'unavailable',
            mimeType: '',
            extension: '',
            label: 'Unavailable',
            reason: err instanceof Error ? err.message : 'Capability probe failed. PNG stills remain available.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ensureSession]);

  // Load only when Offline Export opens. Range edits do not reload modules or calibrate AAC.
  useEffect(() => {
    if (activeTab !== 'offline' || offlineModules) return;
    let cancelled = false;
    setOfflineLoadError(null);
    void Promise.all([
      import('../capture/codecProbe'),
      import('../capture/offlineExport'),
    ]).then(([codec, exporter]) => {
      if (!cancelled) setOfflineModules({ codec, exporter });
    }).catch((err) => {
      if (!cancelled) setOfflineLoadError(err instanceof Error ? err.message : 'Failed to load offline export.');
    });
    return () => { cancelled = true; };
  }, [activeTab, offlineModules]);

  const hasOfflineHost = Boolean(offlineExportHost);
  const offlineSessionHost = activeTab === 'offline' ? offlineExportHost?.getOfflineSessionHost() : null;
  const offlineTimeline = activeTab === 'offline' ? offlineExportHost?.getCameraTrack?.()?.timeline : undefined;
  const offlineLtcConfig = activeTab === 'offline' ? offlineExportHost?.getOfflineLtc?.()?.config : undefined;
  const spectacle = offlineSessionHost?.spectacle;
  const offlineHasSpectacle = Boolean(spectacle && (spectacle.isActive?.() ?? true));
  useEffect(() => {
    if (activeTab !== 'offline' || !offlineModules) return;
    const stillHost = offlineHostRef.current?.getStillHost() ?? getEngineBindingsRef.current()?.stillHost ?? null;
    setOfflineLedger(stillHost ? offlineModules.exporter.evaluateOfflineResolutionLedger(stillHost, offlineResolution) : null);
  }, [activeTab, offlineModules, offlineResolution, hasOfflineHost, offlineSessionHost]);

  const offlineRequest = useMemo(() => {
    if (activeTab !== 'offline' || !offlineModules) return null;
    try {
      const { width, height } = offlineModules.codec.OFFLINE_RESOLUTION_DIMENSIONS[offlineResolution];
      const startMs = Math.max(0, Math.round(easyView ? easyStartMs : offlineStartMs));
      const seconds = easyView ? easyLengthSec : Number(offlineDurationSec);
      const durationMs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
      const host = offlineHostRef.current;
      const audio = host && offlineIncludeAudio
        ? offlineModules.exporter.resolveOfflineExportAudio(host, startMs, durationMs, true, offlineHasSpectacle).codecAudio
        : { includeAudio: offlineIncludeAudio, sampleRate: 48_000, strictSampleRate: false, numberOfChannels: 2 };
      const request: OfflineCodecProbeRequest = audio.includeAudio
        ? { width, height, fpsPreset: offlineFps, ...audio }
        : { width, height, fpsPreset: offlineFps, includeAudio: false };
      return { key: JSON.stringify(request) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Failed to check offline audio selection.' };
    }
  }, [activeTab, offlineModules, offlineResolution, hasOfflineHost, offlineTimeline, offlineLtcConfig, offlineHasSpectacle,
    offlineAudioSummary, offlineAudioSelectionKey, offlineStartMs, easyStartMs, easyView, easyLengthSec,
    offlineDurationSec, offlineFps, offlineIncludeAudio]);

  const offlineRequestKey = offlineRequest?.key;
  useEffect(() => {
    if (!offlineRequestKey || !offlineModules) return;
    if (lastOfflineProbe.current?.key === offlineRequestKey && lastOfflineProbe.current.capability?.available) return;
    let cancelled = false;
    const pending = pendingOfflineProbes.current;
    let probe = pending.get(offlineRequestKey);
    if (!probe) {
      const request = JSON.parse(offlineRequestKey) as OfflineCodecProbeRequest;
      probe = offlineModules.codec.probeOfflineExportCodecs(request);
      pending.set(offlineRequestKey, probe);
      const release = () => { pending.delete(offlineRequestKey); };
      void probe.then(release, release);
    }
    void probe.then((capability) => {
      if (!cancelled) {
        setOfflineProbe({ key: offlineRequestKey, capability });
        if (!offlineBusyRef.current) setOfflineError(null);
      }
    }).catch((err) => {
      if (!cancelled) {
        setOfflineProbe({
          key: offlineRequestKey, capability: null,
          error: err instanceof Error ? err.message : 'Failed to probe offline export codecs.',
        });
      }
    });
    return () => { cancelled = true; };
  }, [offlineModules, offlineRequestKey]);
  const currentProbe = offlineProbe?.key === offlineRequestKey ? offlineProbe : null;
  const offlineCodecCap = currentProbe?.capability ?? null;
  const offlinePreflightError = offlineLoadError ?? offlineRequest?.error ?? currentProbe?.error;
  const offlineProbing = activeTab === 'offline' && !offlinePreflightError && !currentProbe;

  // Escape closes when idle, minimizes when recording, and is blocked while starting/exporting (H1).
  // Subscribe before a deferred dialog can be observed or receive input.
  useLayoutEffect(() => {
    if (minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingShotId) {
        e.preventDefault();
        setEditingShotId(null);
        return;
      }
      e.preventDefault();
      if (stillBusy || startingRecording || offlineExporting) return;
      if (recording) onMinimize();
      else handleCloseModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [minimized, editingShotId, recording, stillBusy, startingRecording, offlineExporting, onMinimize, handleCloseModal]);

  const handleDialogKeyDown = useCallback((e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const focusables = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }, []);

  /**
   * One result-aware persistence path for add, rename and delete. A failed read blocks the change
   * (storage may hold other shows' shots); a failed write keeps the change for this session only and says so.
   */
  const commitShots = useCallback((next: SavedShot[]): { applied: boolean; persisted: boolean; error: string } => {
    const result = persistSavedShots(documentId, next);
    if (!result.ok && result.reason === 'unreadable') {
      setShotError(result.error);
      return { applied: false, persisted: false, error: result.error };
    }
    setShots(next);
    setShotError(null);
    return result.ok
      ? { applied: true, persisted: true, error: '' }
      : { applied: true, persisted: false, error: result.error };
  }, [documentId]);

  const handleSaveCurrentShot = useCallback(() => {
    setShotError(null);
    const bindings = getEngineBindingsRef.current();
    const mod = captureModRef.current;
    if (!bindings) {
      setShotError('Camera view is not ready yet.');
      return;
    }
    const pose = mod
      ? mod.readEngineCameraShotPose(bindings)
      : (() => {
          const viewMode = bindings.getViewMode() as ShotViewMode;
          const ortho = bindings.getOrthoView();
          const cam = ortho?.camera ?? bindings.perspectiveCamera;
          const target = (ortho?.controls ?? bindings.perspectiveControls).target;
          return {
            position: [cam.position.x, cam.position.y, cam.position.z] as [number, number, number],
            target: [target.x, target.y, target.z] as [number, number, number],
            fov: bindings.perspectiveCamera.fov,
            projection: (ortho ? 'orthographic' : 'perspective') as 'perspective' | 'orthographic',
            viewMode: (ortho ? viewMode : 'perspective') as ShotViewMode,
            zoom: cam.zoom,
          };
        })();
    const res = addSavedShot(shots, {
      name: newShotName || undefined,
      position: pose.position,
      target: pose.target,
      fov: pose.fov,
      projection: pose.projection,
      viewMode: pose.viewMode,
      zoom: pose.zoom,
    });
    if (!res.ok) {
      setShotError(res.error);
      return;
    }
    const outcome = commitShots(res.shots);
    if (!outcome.applied) return;
    setNewShotName('');
    onToast(outcome.persisted ? `Saved shot "${res.added.name}"` : `Saved shot "${res.added.name}" (this session only: ${outcome.error})`);
  }, [shots, newShotName, documentId, onToast, commitShots]);

  const handleJumpShot = useCallback((shot: SavedShot) => {
    const bindings = getEngineBindingsRef.current();
    if (!bindings) return;
    wakeStageRef.current();
    void ensureSession().then(({ mod }) => {
      const applied = mod.applyEngineCameraShotPose(bindings, {
        position: shot.position,
        target: shot.target,
        fov: shot.fov,
        projection: shot.projection,
        viewMode: shot.viewMode,
        zoom: shot.zoom,
      });
      if (applied) {
        onToast(`Jumped to shot "${shot.name}"`);
      } else {
        onToast('Camera jump is unavailable while VR is active.');
      }
    });
  }, [ensureSession, onToast]);

  const handleCommitRename = useCallback(() => {
    if (!editingShotId) return;
    const next = renameSavedShot(shots, editingShotId, editingShotName);
    const outcome = commitShots(next);
    if (!outcome.applied) return;
    setEditingShotId(null);
    setEditingShotName('');
    if (!outcome.persisted) onToast(`Renamed for this session only: ${outcome.error}`);
  }, [editingShotId, editingShotName, shots, commitShots, onToast]);

  const handleDeleteShot = useCallback((shot: SavedShot) => {
    const next = deleteSavedShot(shots, shot.id);
    const outcome = commitShots(next);
    if (!outcome.applied) return;
    if (editingShotId === shot.id) setEditingShotId(null);
    onToast(outcome.persisted
      ? `Deleted shot "${shot.name}"`
      : `Deleted shot "${shot.name}" for this session only: ${outcome.error}`);
  }, [shots, editingShotId, onToast, commitShots]);

  const handlePromoteShot = useCallback((shot: SavedShot) => {
    if (!onPromoteShotToShow) return;
    const res = onPromoteShotToShow(shot);
    if (!res.ok) {
      setShotError(res.error ?? 'Could not add shot to show camera track.');
      return;
    }
    setShotError(null);
    onToast(`Added "${res.name ?? shot.name}" to show camera track (v23)`);
  }, [onPromoteShotToShow, onToast]);

  const handleExportStill = useCallback(async () => {
    if (stillBusyRef.current || stillBusy || recording || startingRecordingRef.current) return;
    setStillError(null);
    setStillResult(null);
    const bindings = getEngineBindingsRef.current();
    const host = bindings?.stillHost ?? null;
    if (!host) {
      setStillError('Stage renderer is unavailable.');
      return;
    }
    const blocked = host.getCaptureBlockedReason?.() ?? null;
    setCaptureBlockedReason(blocked);
    if (blocked) {
      setStillError(blocked);
      return;
    }
    stillBusyRef.current = true;
    setStillBusy(true);
    try {
      wakeStageRef.current();
      const { mod, coordinator } = await ensureSession();
      const cap = coordinator.inspectStillCapability(host, stillPreset);
      setStillCaps((prev) => ({ ...prev, [stillPreset]: cap }));
      if (!cap.allowed) {
        setStillError(cap.reason ?? 'Selected still resolution exceeds this GPU limit.');
        return;
      }
      const res = await coordinator.runStillCapture(host, stillPreset);
      const base = mod.sanitizeCaptureFilenameBase(showTitle);
      const filename = `${base}-${res.width}x${res.height}.png`;
      const stillOutcome = await mod.saveCaptureBlob(res.blob, filename);
      if (stillOutcome.status === 'canceled') {
        setStillResult('Save canceled (still not saved).');
        return;
      }
      const stillDetail = `${res.width}×${res.height} PNG · ${formatByteSize(res.byteLength)}`;
      const summary = stillOutcome.status === 'saved'
        ? `Saved ${stillOutcome.displayName} · ${stillDetail}`
        : `Download started: ${filename} · ${stillDetail}`;
      if (mountedRef.current) setStillResult(summary);
      onToast(summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PNG still export failed.';
      if (mountedRef.current) setStillError(msg);
      onToast(msg);
    } finally {
      stillBusyRef.current = false;
      if (mountedRef.current) setStillBusy(false);
    }
  }, [stillBusy, recording, ensureSession, stillPreset, showTitle, onToast]);

  const handleStartRecording = useCallback(async () => {
    if (recording || stillBusy || startingRecordingRef.current) return;
    setVideoError(null);
    setVideoResult(null);
    const bindings = getEngineBindingsRef.current();
    if (!bindings) {
      setVideoError('Stage viewport is not ready for recording.');
      return;
    }
    const blocked = bindings.stillHost.getCaptureBlockedReason?.() ?? null;
    setCaptureBlockedReason(blocked);
    if (blocked) {
      setVideoError(blocked);
      return;
    }
    startingRecordingRef.current = true;
    setStartingRecording(true);
    try {
      wakeStageRef.current();
      const { mod, coordinator } = await ensureSession();
      const rec = await coordinator.beginRealtimeRecording(
        {
          getSourceCanvas: () => bindings.stillHost.renderer.domElement,
          setFrameObserver: (observer) => setFrameObserverRef.current(observer),
          acquireProgramAudioStream: () => mod.acquireProgramAudioTapStream(getProgramAudioTapRef.current()),
          redrawOnce: () => bindings.stillHost.renderCurrentFrame(),
          getCaptureBlockedReason: () => bindings.stillHost.getCaptureBlockedReason?.() ?? null,
          getLinkedHighlight: () => bindings.stillHost.getLinkedHighlight(),
        },
        {
          onProgress: (progress) => {
            if (mountedRef.current) setRecordingProgress(progress);
          },
        },
      );
      // H1: If modal unmounted while start was awaiting interlock, cancel cleanly immediately.
      if (!mountedRef.current) {
        rec.cancel();
        onRecordingActiveChangeRef.current(false);
        return;
      }
      activeRecorderRef.current = rec;
      setRecording(true);
      onRecordingActiveChangeRef.current(true);
      setRecordingProgress({
        elapsedMs: 0,
        encodedBytes: 0,
        width: rec.width,
        height: rec.height,
        hasAudio: rec.hasAudio,
      });
      onToast(`Real-Time Recording started (${rec.width}×${rec.height} · live DMX locked)`);

      void rec.finished.then((result) => {
        if (activeRecorderRef.current === rec) activeRecorderRef.current = null;
        // H1: Always clear parent recording flag even if modal was unmounted before finish.
        onRecordingActiveChangeRef.current(false);
        if (!mountedRef.current) return;
        setRecording(false);
        setRecordingProgress(null);
        if (result.cancelled || !result.blob || result.byteLength <= 0) {
          if (result.reason === 'error') {
            setVideoError(result.error ?? 'Real-Time Recording stopped due to an encoder error.');
            onToast('Real-Time Recording failed.');
          } else {
            setVideoResult('Recording cancelled (nothing saved).');
            onToast('Real-Time Recording cancelled.');
          }
          return;
        }
        const base = mod.sanitizeCaptureFilenameBase(showTitle);
        const filename = `${base}-realtime-${result.width}x${result.height}.${result.extension}`;
        const capReason = result.reason === 'max-duration'
          ? ' · 2 min cap reached'
          : result.reason === 'max-bytes'
            ? ' · 256 MiB cap reached'
            : '';
        const describe = (name: string) => `${name} · ${result.width}×${result.height} ${result.extension.toUpperCase()} · ${formatByteSize(result.byteLength)} (${(result.durationMs / 1000).toFixed(1)} s)${capReason}`;
        void mod.saveCaptureBlob(result.blob, filename).then((outcome) => {
          if (!mountedRef.current) return;
          if (outcome.status === 'canceled') {
            setVideoResult('Save canceled (recording not saved).');
            onToast('Recording not saved.');
            return;
          }
          const summary = outcome.status === 'saved'
            ? `Saved ${describe(outcome.displayName)}`
            : `Download started: ${describe(filename)}`;
          setVideoResult(summary);
          onToast(summary);
        }, (err) => {
          const msg = `Recording could not be saved: ${err instanceof Error ? err.message : String(err)}`;
          if (mountedRef.current) setVideoError(msg);
          onToast(msg);
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start Real-Time Recording.';
      if (mountedRef.current) {
        setVideoError(msg);
        setRecording(false);
      }
      onRecordingActiveChangeRef.current(false);
      onToast(msg);
    } finally {
      startingRecordingRef.current = false;
      if (mountedRef.current) setStartingRecording(false);
    }
  }, [recording, stillBusy, ensureSession, showTitle, onToast]);

  const handleStopRecording = useCallback(() => {
    activeRecorderRef.current?.stop();
  }, []);

  const handleCancelRecording = useCallback(() => {
    activeRecorderRef.current?.cancel();
  }, []);

  const handleStartOfflineExport = useCallback(async (override?: { durationSec?: number; startMs?: number }) => {
    const exportedFromEasy = easyView;
    const host = offlineHostRef.current;
    if (!host || !offlineCodecCap?.available || offlineBusyRef.current || stillBusyRef.current || startingRecordingRef.current || recording) return;
    const parsedSec = override?.durationSec ?? Number(offlineDurationSec);
    const effectiveStartMs = override?.startMs ?? offlineStartMs;
    if (!Number.isFinite(parsedSec) || parsedSec < 0.5 || parsedSec > 3600) {
      setOfflineError('Duration must be between 0.5 and 3600 seconds.');
      return;
    }
    const liveBlock = host.getLiveInputBlockingReason();
    if (liveBlock) {
      setOfflineError(liveBlock);
      return;
    }

    offlineBusyRef.current = true;
    setOfflineExporting(true);
    setOfflineError(null);
    setOfflineResult(null);
    setExportedClip(null);
    setOfflineNotices([]);
    setOfflineProgress(null);
    onRecordingActiveChangeRef.current(true);

    let webWritableStream: FileSystemWritableFileStream | null = null;
    let webDisplayName: string | undefined;
    let webExpectedContainer: 'mp4' | 'webm' | undefined;
    let handedToExport = false;
    try {
      // On Web (when Desktop IPC is absent and showSaveFilePicker exists), prompt for writable stream synchronously
      // inside the click gesture using the pre-loaded module (`L9`) and verify container match (`M3`).
      const hasDesktopStream = Boolean(window.stageforgeDesktop?.exportStream);
      if (!hasDesktopStream && offlineCodecCap?.container && offlineModules) {
        const picked = await offlineModules.exporter.promptWebExportWritableStream(
          `${showTitle || 'stageforge-show'}-${offlineResolution}-${offlineFps}fps`,
          offlineCodecCap.container,
        );
        if (picked && 'canceled' in picked) {
          return;
        }
        if (picked && 'error' in picked) {
          onToast(picked.error);
        } else if (picked && 'stream' in picked) {
          webWritableStream = picked.stream;
          webDisplayName = picked.displayName;
          webExpectedContainer = offlineCodecCap.container;
        }
      }

      const { coordinator } = await ensureSession();
      handedToExport = true;
      const result = await coordinator.runOfflineExport(host, {
        resolution: offlineResolution,
        fpsPreset: offlineFps,
        durationMs: Math.round(parsedSec * 1000),
        startMs: effectiveStartMs,
        showTitle,
        includeAudio: offlineIncludeAudio,
        useShowCameraTrack: offlineUseCameraTrack,
        filmLook: exportedFromEasy && filmLook,
        webWritableStream,
        webDisplayName,
        webExpectedContainer,
        onProgress: (prog) => {
          if (mountedRef.current) setOfflineProgress(prog);
        },
      });
      if (!result.canceled && exportedFromEasy) {
        easyExportedRef.current = true;
        setGuideFlag('clip');
      }
      if (!mountedRef.current) return;
      setOfflineNotices(result.notices);
      if (result.canceled) {
        setOfflineResult('Offline export canceled.');
        onToast('Offline export canceled.');
      } else {
        const sidecar = result.wavSidecarDisplayName;
        const hasAudio = result.audioMode === 'aac' || result.audioMode === 'opus';
        const files = sidecar ? `${result.displayName} + ${sidecar}` : result.displayName;
        const audioLabel = hasAudio
          ? ''
          : sidecar
            ? ' · audio in separate WAV'
            : offlineIncludeAudio
              ? ' · VIDEO ONLY (no audio saved)'
              : ' · video only';
        const summary = `Exported ${files} · ${result.width}×${result.height} · ${result.frameCount} frames · ${formatByteSize(result.totalBytes)}${audioLabel}`;
        setOfflineResult(summary);
        const wav = sidecar && result.wavSidecarBlob ? { blob: result.wavSidecarBlob, filename: sidecar } : undefined;
        setExportedClip(result.blob || wav ? {
          blob: result.blob ?? null,
          filename: result.displayName,
          mimeType: result.mimeType,
          wav,
          shareable: result.audioMode !== 'wav-sidecar' || Boolean(wav),
        } : null);
        onToast(result.notices.length > 0 ? `${summary} (see notices)` : summary);
      }
    } catch (err) {
      if (webWritableStream && !handedToExport) {
        await webWritableStream.abort().catch(() => {});
      }
      const msg = err instanceof Error ? err.message : 'Offline export failed.';
      if (mountedRef.current) setOfflineError(msg);
      onToast(msg);
    } finally {
      offlineBusyRef.current = false;
      onRecordingActiveChangeRef.current(false);
      if (mountedRef.current) {
        setOfflineExporting(false);
      }
    }
  }, [
    recording,
    offlineDurationSec,
    offlineStartMs,
    offlineCodecCap,
    offlineModules,
    offlineResolution,
    offlineFps,
    offlineIncludeAudio,
    offlineUseCameraTrack,
    showTitle,
    easyView,
    filmLook,
    ensureSession,
    onToast,
  ]);

  const handleCancelOfflineExport = useCallback(() => {
    coordinatorRef.current?.cancelActiveOfflineExport();
  }, []);

  if (minimized && recording) {
    return (
      <div
        role="region"
        aria-label="Active Real-Time Recording"
        data-testid="capture-rec-pill"
        className="fixed top-16 right-4 z-[60] flex items-center gap-2 px-3 py-1.5 rounded-full bg-zinc-950/92 border border-rose-500/60 shadow-[0_6px_28px_rgba(0,0,0,0.65)] text-xs font-mono-tech text-zinc-100"
      >
        <span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
        <span className="font-semibold text-rose-200">
          REC {formatDurationClock(recordingProgress?.elapsedMs ?? 0)}
        </span>
        <span className="text-zinc-400">
          {formatByteSize(recordingProgress?.encodedBytes ?? 0)}
        </span>
        <button
          ref={pillStopBtnRef}
          type="button"
          data-testid="capture-pill-stop"
          className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
          onClick={handleStopRecording}
        >
          Stop &amp; Save
        </button>
        <button
          type="button"
          data-testid="capture-pill-cancel"
          className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer"
          onClick={handleCancelRecording}
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="capture-expand-pill"
          aria-label="Expand capture window"
          className="p-1 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer"
          onClick={onExpand}
        >
          <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  const selectedStillCap = stillCaps[stillPreset];
  const transitionLocked = stillBusy || startingRecording || offlineExporting;
  const offlineLiveBlock = activeTab === 'offline' ? (offlineExportHost?.getLiveInputBlockingReason() ?? null) : null;

  return (
    <div
      className="fixed inset-0 z-[58] flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !transitionLocked) {
          if (recording) onMinimize();
          else handleCloseModal();
        }
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={easyView ? 'Make a phone clip' : 'Capture and saved shots'}
        data-testid="capture-export-modal"
        onKeyDown={handleDialogKeyDown}
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl bg-zinc-950/96 border border-white/15 shadow-2xl text-zinc-100 p-5 space-y-5"
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight flex items-center gap-2">
              <Camera className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              {easyView ? 'Make a phone clip' : 'Capture & Saved Camera Shots'}
            </h2>
            {!easyView && (
              <p className="text-xs text-zinc-400 mt-0.5">
                Save up to {MAX_SAVED_SHOTS} local camera poses for this show, export single-frame PNG stills, or capture a Real-Time Recording.
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {recording && (
              <button
                type="button"
                data-testid="capture-minimize-recording"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-zinc-200 cursor-pointer"
                onClick={onMinimize}
              >
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                Minimize to REC bar
              </button>
            )}
            <button
              type="button"
              data-testid="capture-close"
              aria-label={recording ? 'Minimize capture window to recording bar' : 'Close capture window'}
              disabled={transitionLocked}
              className="inline-flex items-center justify-center p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-zinc-200 cursor-pointer"
              style={{ minWidth: 44, minHeight: 44 }}
              onClick={() => (recording ? onMinimize() : handleCloseModal())}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {captureBlockedReason && (
          <div
            role="alert"
            data-testid="capture-blocked-banner"
            className="flex items-center gap-2 rounded-lg bg-rose-950/60 border border-rose-500/40 px-3 py-2 text-xs text-rose-200"
          >
            <ShieldAlert className="w-4 h-4 shrink-0 text-rose-300" aria-hidden="true" />
            <span>{captureBlockedReason}</span>
          </div>
        )}

        {!easyView && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-[11px] text-amber-200/95">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" aria-hidden="true" />
            <span>
              Safety interlock: exporting a PNG still, Real-Time Recording, or Offline Video disarms live DMX, Art-Net/MIDI timecode, and OSC outputs (and keeps them disarmed afterward), and forces the ≤ 3 Hz preview flash governor on.
            </span>
          </div>
        )}

        {!easyView && offlineExportHost && (
          <div className="flex items-center gap-1.5 border-b border-white/10 pb-2" role="tablist" aria-label="Capture mode">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'capture'}
              data-testid="capture-tab-live"
              disabled={offlineExporting}
              onClick={() => setActiveTab('capture')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-45 ${
                activeTab === 'capture'
                  ? 'bg-cyan-500/25 border border-cyan-400/60 text-cyan-100'
                  : 'bg-white/5 border border-white/10 text-zinc-300 hover:bg-white/10'
              }`}
            >
              Shots, Stills &amp; Live REC
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'offline'}
              data-testid="capture-tab-offline"
              disabled={recording || stillBusy || startingRecording}
              onClick={() => setActiveTab('offline')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-45 ${
                activeTab === 'offline'
                  ? 'bg-emerald-500/25 border border-emerald-400/60 text-emerald-100'
                  : 'bg-white/5 border border-white/10 text-zinc-300 hover:bg-white/10'
              }`}
            >
              Offline Video Export
            </button>
          </div>
        )}

        {activeTab === 'offline' && offlineExportHost ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-4" data-testid="offline-export-panel">
            {!easyView && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    Deterministic Offline Export (WebCodecs)
                  </h3>
                  <span className="text-[11px] font-mono-tech text-zinc-300" data-testid="offline-codec-capability">
                    {offlinePreflightError ? 'Check failed' : offlineProbing ? 'Probing WebCodecs…' : offlineCodecCap?.label ?? 'Checking…'}
                  </span>
                </div>

                <p className="text-xs text-zinc-400">
                  Renders frame-accurately at exact rational timestamps with deterministic offline audio FFT, ≤ 3 Hz flash governor locked to media time, and bounded disk streaming.
                </p>
              </>
            )}

            {offlineLiveBlock && (
              <div role="alert" data-testid="offline-live-input-block" className="rounded-lg bg-rose-950/55 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
                {offlineLiveBlock}
              </div>
            )}

            {easyView ? (
              <EasyClipPanel
                ref={easyClipRef}
                easyClip={easyClip}
                lengthSec={easyLengthSec}
                onLengthSecChange={setEasyLengthSec}
                startMs={easyStartMs}
                onStartMsChange={setEasyStartMs}
                offlineAudioSummary={offlineIncludeAudio ? offlineAudioSummary : 'Off'}
                offlineExporting={offlineExporting}
                offlineProbing={offlineProbing}
                preflightFailed={Boolean(offlinePreflightError)}
                codecAvailable={Boolean(offlineCodecCap?.available)}
                codecAudioMode={offlineIncludeAudio ? offlineCodecCap?.audioMode : undefined}
                codecAudioNotice={offlineIncludeAudio ? offlineCodecCap?.audioNotice : undefined}
                ledgerBlocked={Boolean(offlineLedger && !offlineLedger.allowed)}
                captureBlocked={Boolean(captureBlockedReason)}
                liveInputBlocked={Boolean(offlineLiveBlock)}
                outputsLive={Boolean(outputsLive)}
                stageDark={Boolean(stageDark)}
                proAllowed={proAllowed ?? true}
                filmLook={filmLook}
                onFilmLookChange={setFilmLook}
                getStillHost={getEasyStillHost}
                onMoreSettings={() => {
                  easyClipRef.current?.stopListen(true);
                  easyClipRef.current?.restoreOnClose(!easyExportedRef.current);
                  setOfflineStartMs(0);
                  setEasyView(false);
                }}
                onExport={(startMs) => {
                  void handleStartOfflineExport({ durationSec: easyLengthSec, startMs });
                }}
                onPreviewSeek={onPreviewSeek}
                onPreviewPlay={onPreviewPlay}
                getSongState={getSongState}
              />
            ) : (
            <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="text-[11px] font-medium text-zinc-300">Resolution</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="radiogroup" aria-label="Offline export resolution">
                  {OFFLINE_RESOLUTION_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={offlineResolution === opt.id}
                      disabled={offlineExporting}
                      data-testid={`offline-res-${opt.id}`}
                      onClick={() => setOfflineResolution(opt.id)}
                      className={`rounded-lg border px-2 py-1.5 text-xs transition cursor-pointer disabled:opacity-45 ${
                        offlineResolution === opt.id
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-100'
                          : 'border-white/10 bg-black/40 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.id === 'vertical' ? '9:16' : opt.id.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-medium text-zinc-300">Frame rate</span>
                <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Offline export frame rate">
                  {OFFLINE_FPS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={offlineFps === opt.id}
                      disabled={offlineExporting}
                      data-testid={`offline-fps-${opt.id}`}
                      onClick={() => setOfflineFps(opt.id)}
                      className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-mono-tech transition cursor-pointer disabled:opacity-45 ${
                        offlineFps === opt.id
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-100'
                          : 'border-white/10 bg-black/40 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {opt.id}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <label className="flex flex-col gap-1 text-xs text-zinc-300">
                <span>Duration (seconds)</span>
                <input
                  type="number"
                  min={0.5}
                  max={3600}
                  step={0.5}
                  disabled={offlineExporting}
                  data-testid="offline-duration-input"
                  value={offlineDurationSec}
                  onChange={(e) => setOfflineDurationSec(e.target.value)}
                  className="rounded-lg bg-black/50 border border-white/15 px-3 py-1.5 text-xs font-mono-tech text-zinc-100 focus:outline-none focus:border-emerald-400"
                />
              </label>

              <div className="space-y-2 text-xs text-zinc-300 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={offlineIncludeAudio}
                    disabled={offlineExporting}
                    data-testid="offline-include-audio"
                    onChange={(e) => setOfflineIncludeAudio(e.target.checked)}
                  />
                  <span>Include audio ({offlineAudioSummary})</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={offlineUseCameraTrack}
                    disabled={offlineExporting || !hasShowCameraTrack}
                    data-testid="offline-use-camera-track"
                    onChange={(e) => setOfflineUseCameraTrack(e.target.checked)}
                  />
                  <span className={!hasShowCameraTrack ? 'text-zinc-500' : ''}>
                    Follow show camera track {hasShowCameraTrack ? '(v23)' : '(no authored shots)'}
                  </span>
                </label>
              </div>
            </div>

            </>
            )}

            {offlineLedger && !offlineLedger.allowed && offlineLedger.reason && (
              <p className="text-xs text-amber-300">{offlineLedger.reason}</p>
            )}
            {offlineLedger && offlineLedger.notices.length > 0 && (
              <ul className="text-[11px] text-amber-200/90 space-y-0.5 list-disc pl-4" data-testid="offline-ledger-notices">
                {offlineLedger.notices.map((n) => <li key={n}>{n}</li>)}
              </ul>
            )}
            {!easyView && !offlineProbing && offlineIncludeAudio && offlineCodecCap?.audioMode === 'wav-sidecar' && (
              <p className="text-[11px] text-amber-200/85">
                If this export has audio, it will be saved as a separate WAV.
              </p>
            )}
            {!easyView && !offlineProbing && offlineIncludeAudio && offlineCodecCap?.audioMode === 'aac' && (
              <p className="text-[11px] text-amber-200/85" data-testid="offline-aac-timing-notice">{AAC_TIMING_NOTICE}</p>
            )}
            {!easyView && !offlineProbing && offlineIncludeAudio && offlineCodecCap?.audioMode === 'opus' && offlineCodecCap.audioNotice && (
              <p className="text-[11px] text-amber-200/90" data-testid="offline-audio-notice">
                {offlineCodecCap.audioNotice}
              </p>
            )}

            {!easyView && !offlineProbing && offlineCodecCap && !offlineCodecCap.available && (
              <div className="rounded-lg bg-amber-950/50 border border-amber-500/40 px-3 py-2 text-xs text-amber-200 space-y-2" data-testid="offline-unavailable">
                <p>{offlineCodecCap.reason}</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('capture')}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-zinc-100 text-xs cursor-pointer"
                >
                  Switch to Real-Time Recording
                </button>
              </div>
            )}

            {offlineExporting ? (
              <div className="rounded-lg bg-emerald-950/45 border border-emerald-500/40 p-3 space-y-2" data-testid="offline-export-progress">
                <div className="flex items-center justify-between text-xs font-mono-tech text-emerald-100">
                  <span>
                    {offlineProgress?.phase === 'preparing'
                      ? (offlineProgress.detail ?? 'Preparing audio…')
                      : offlineProgress?.phase === 'encoding-audio'
                        ? 'Encoding audio…'
                        : offlineProgress?.phase === 'finalizing'
                          ? 'Finalizing file…'
                          : offlineProgress?.phase === 'committing'
                            ? 'Saving file…'
                          : `Frame ${offlineProgress?.frameIndex ?? 0} / ${offlineProgress?.totalFrames ?? '…'} (${offlineProgress?.percent ?? 0}%)`}
                  </span>
                  <span>{formatByteSize(offlineProgress?.writtenBytes ?? 0)}</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-black/50 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-150"
                    style={{ width: `${offlineProgress?.percent ?? 0}%` }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    data-testid="offline-export-cancel"
                    onClick={handleCancelOfflineExport}
                    disabled={offlineProgress?.phase === 'committing'}
                    className="px-3 py-1 rounded-lg bg-white/10 hover:bg-rose-500/35 text-xs text-zinc-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Cancel export
                  </button>
                </div>
              </div>
            ) : !easyView ? (
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  data-testid="offline-export-start"
                  disabled={
                    offlineProbing
                    || Boolean(captureBlockedReason)
                    || Boolean(offlineLiveBlock)
                    || !offlineCodecCap?.available
                    || Boolean(offlineLedger && !offlineLedger.allowed)
                  }
                  onClick={() => { void handleStartOfflineExport(); }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export Offline Video
                </button>
              </div>
            ) : null}

            {(offlineError || offlinePreflightError) && (
              <p className="text-xs text-rose-300" role="alert" data-testid="offline-export-error">
                {offlineError || offlinePreflightError}
              </p>
            )}
            {offlineResult && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-emerald-300 font-mono-tech" data-testid="offline-export-result">
                  {offlineResult}
                </p>
                {easyView && exportedClip?.shareable && (
                  <EasyClipShareButton
                    blob={exportedClip.blob}
                    filename={exportedClip.filename}
                    mimeType={exportedClip.mimeType}
                    wav={exportedClip.wav}
                  />
                )}
              </div>
            )}
            {exportedClip?.wav && (
              <div className="flex flex-wrap gap-2">
                {exportedClip.blob && (
                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(exportedClip.blob!, exportedClip.filename)}
                    className="rounded-lg border border-white/20 px-3 py-2 text-xs text-zinc-100"
                    style={{ minHeight: 44 }}
                  >
                    Save video
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(exportedClip.wav!.blob, exportedClip.wav!.filename)}
                  className="rounded-lg border border-white/20 px-3 py-2 text-xs text-zinc-100"
                  style={{ minHeight: 44 }}
                >
                  Save WAV audio
                </button>
              </div>
            )}
            {offlineNotices.length > 0 && (
              <ul className="text-[11px] text-amber-200/90 space-y-0.5 list-disc pl-4" role="status" data-testid="offline-export-notices">
                {offlineNotices.map((n) => <li key={n}>{n}</li>)}
              </ul>
            )}
          </div>
        ) : (
        <>

        {/* Section 1: Saved Camera Shots */}
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              Saved Camera Shots
            </h3>
            <span className="text-[11px] font-mono-tech text-zinc-400" data-testid="capture-shot-count">
              {shots.length} / {MAX_SAVED_SHOTS}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="New camera shot name"
              data-testid="capture-shot-name-input"
              maxLength={48}
              placeholder={`Shot ${shots.length + 1} (e.g. FOH Wide, Stage Left)`}
              value={newShotName}
              onChange={(e) => setNewShotName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSaveCurrentShot();
                }
              }}
              className="flex-1 min-w-[180px] rounded-lg bg-black/50 border border-white/15 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="button"
              data-testid="capture-save-shot"
              disabled={shots.length >= MAX_SAVED_SHOTS}
              onClick={handleSaveCurrentShot}
              className="px-3 py-1.5 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/50 disabled:opacity-40 text-xs font-medium text-cyan-100 cursor-pointer"
            >
              Save current view
            </button>
          </div>

          {shotError && (
            <p className="text-xs text-amber-300" role="alert">
              {shotError}
            </p>
          )}

          {shots.length === 0 ? (
            <p className="text-xs text-zinc-400">
              No saved camera shots for this show yet. Frame a view and click <strong>Save current view</strong>.
            </p>
          ) : (
            <ul className="space-y-1.5 max-h-44 overflow-y-auto pr-1" data-testid="capture-shot-list">
              {shots.map((shot) => {
                const isEditing = editingShotId === shot.id;
                return (
                  <li
                    key={shot.id}
                    data-testid="capture-shot-item"
                    className="flex items-center justify-between gap-2 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-xs"
                  >
                    {isEditing ? (
                      <div className="flex-1 flex items-center gap-1.5">
                        <input
                          type="text"
                          aria-label="Rename camera shot"
                          data-testid="capture-shot-rename-input"
                          maxLength={48}
                          value={editingShotName}
                          autoFocus
                          onChange={(e) => setEditingShotName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleCommitRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              setEditingShotId(null);
                            }
                          }}
                          className="flex-1 rounded bg-zinc-900 border border-cyan-400/60 px-2 py-0.5 text-xs text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          data-testid="capture-shot-rename-confirm"
                          aria-label="Confirm rename"
                          className="p-1 rounded bg-cyan-500/25 hover:bg-cyan-500/40 text-cyan-100 cursor-pointer"
                          onClick={handleCommitRename}
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-zinc-100 truncate">{shot.name}</div>
                        <div className="text-[10px] font-mono-tech text-zinc-400">
                          {formatShotViewSummary(shot)} · ({shot.position[0].toFixed(1)}, {shot.position[1].toFixed(1)}, {shot.position[2].toFixed(1)})
                        </div>
                      </div>
                    )}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid="capture-shot-jump"
                        className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-zinc-100 cursor-pointer"
                        onClick={() => handleJumpShot(shot)}
                      >
                        Jump
                      </button>
                      {!isEditing && onPromoteShotToShow && (
                        <button
                          type="button"
                          data-testid="capture-shot-promote"
                          aria-label={`Add ${shot.name} to show camera track`}
                          title={
                            shot.projection === 'orthographic'
                              ? 'Show camera tracks support perspective shots only'
                              : 'Add this local shot to the show file camera track (v23)'
                          }
                          className={`px-2 py-1 rounded border cursor-pointer ${
                            shot.projection === 'orthographic'
                              ? 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10'
                              : 'border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/30 text-cyan-100'
                          }`}
                          onClick={() => handlePromoteShot(shot)}
                        >
                          Add to show
                        </button>
                      )}
                      {!isEditing && (
                        <>
                          <button
                            type="button"
                            data-testid="capture-shot-rename"
                            aria-label={`Rename ${shot.name}`}
                            className="p-1 rounded bg-white/10 hover:bg-white/20 text-zinc-300 cursor-pointer"
                            onClick={() => {
                              setEditingShotId(shot.id);
                              setEditingShotName(shot.name);
                            }}
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            data-testid="capture-shot-delete"
                            aria-label={`Delete ${shot.name}`}
                            className="p-1 rounded bg-white/10 hover:bg-rose-500/30 text-zinc-300 hover:text-rose-200 cursor-pointer"
                            onClick={() => handleDeleteShot(shot)}
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Section 2: Single-Frame PNG Still Export */}
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
              PNG Still Export
            </h3>
            <span className="text-[11px] font-mono-tech text-zinc-400">
              Single committed frame · ≤ 256 MiB RT cap
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="PNG still resolution">
            {STILL_PRESETS.map((opt) => {
              const cap = stillCaps[opt.id];
              const disabled = Boolean(cap && !cap.allowed);
              const selected = stillPreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled || transitionLocked || recording || Boolean(captureBlockedReason)}
                  data-testid={`capture-still-preset-${opt.id}`}
                  onClick={() => setStillPreset(opt.id)}
                  className={`rounded-lg border px-2.5 py-2 text-left text-xs transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    selected
                      ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100'
                      : 'border-white/10 bg-black/40 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <div className="font-medium">{opt.label}</div>
                  <div className="text-[10px] font-mono-tech text-zinc-400 mt-0.5">
                    {cap
                      ? cap.allowed
                        ? opt.id === 'current'
                          ? `${cap.width}×${cap.height} · live buffers`
                          : `${cap.width}×${cap.height} · ~${Math.max(1, Math.round(cap.estimatedRtBytes / (1024 * 1024)))} MiB`
                        : 'Unsupported on GPU'
                      : 'Checking GPU…'}
                  </div>
                </button>
              );
            })}
          </div>

          {selectedStillCap && !selectedStillCap.allowed && selectedStillCap.reason && (
            <p className="text-xs text-amber-300">{selectedStillCap.reason}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-zinc-400">
              {stillPreset === 'current'
                ? 'Captures one committed frame at the active viewport resolution and display pipeline.'
                : `Single committed frame using FXAA (samples = 0)${selectedStillCap?.bloomMode === 'half' ? ' + half-resolution bloom' : ' (bloom off to stay within 256 MiB)'} with automatic viewport restoration.`}
            </p>
            <button
              type="button"
              data-testid="capture-export-still"
              disabled={transitionLocked || recording || Boolean(captureBlockedReason) || Boolean(selectedStillCap && !selectedStillCap.allowed)}
              onClick={() => { void handleExportStill(); }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/50 disabled:opacity-40 text-xs font-medium text-cyan-100 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {stillBusy ? 'Exporting PNG…' : 'Export PNG still'}
            </button>
          </div>

          {stillError && (
            <p className="text-xs text-rose-300" role="alert" data-testid="capture-still-error">
              {stillError}
            </p>
          )}
          {stillResult && (
            <p className="text-xs text-emerald-300 font-mono-tech" data-testid="capture-still-result">
              {stillResult}
            </p>
          )}
        </div>

        {/* Section 3: Honest Real-Time Recording */}
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5" aria-hidden="true" />
              Real-Time Recording
            </h3>
            <span
              data-testid="capture-video-capability"
              className="text-[11px] font-mono-tech text-zinc-300"
            >
              {probingVideo ? 'Probing encoder…' : videoCap?.label ?? 'Unavailable'}
            </span>
          </div>

          <p className="text-xs text-zinc-400">
            Records live playback in real time (not offline/frame-accurate): up to <strong>1080p · 30 fps · 2 min / 256 MiB</strong>, capturing the StageForge canvas and program audio mix only (microphone and system audio are excluded; program audio follows deck volume).
          </p>

          {!probingVideo && videoCap && !videoCap.available && (
            <p className="text-xs text-amber-300" data-testid="capture-video-unavailable">
              {videoCap.reason ?? 'Real-Time Recording is unavailable in this runtime. PNG stills remain available.'}
            </p>
          )}

          {recording ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-950/50 border border-rose-500/40 px-3 py-2">
              <div
                className="flex items-center gap-2 text-xs font-mono-tech text-rose-100"
                data-testid="capture-recording-status"
              >
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
                <span>
                  REC {formatDurationClock(recordingProgress?.elapsedMs ?? 0)} / 02:00 ·{' '}
                  {formatByteSize(recordingProgress?.encodedBytes ?? 0)} ·{' '}
                  {recordingProgress ? `${recordingProgress.width}×${recordingProgress.height}` : '1080p max'}
                  {recordingProgress?.hasAudio ? ' · Program audio' : ' · Video only'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="capture-stop-recording"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                  Stop &amp; Save
                </button>
                <button
                  type="button"
                  data-testid="capture-cancel-recording"
                  onClick={handleCancelRecording}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end">
              <button
                type="button"
                data-testid="capture-start-recording"
                disabled={probingVideo || transitionLocked || Boolean(captureBlockedReason) || !videoCap?.available}
                onClick={() => { void handleStartRecording(); }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600/85 hover:bg-rose-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
              >
                <Film className="w-3.5 h-3.5" aria-hidden="true" />
                {startingRecording ? 'Starting…' : 'Start Real-Time Recording'}
              </button>
            </div>
          )}

          {videoError && (
            <p className="text-xs text-rose-300" role="alert" data-testid="capture-video-error">
              {videoError}
            </p>
          )}
          {videoResult && (
            <p className="text-xs text-emerald-300 font-mono-tech" data-testid="capture-video-result">
              {videoResult}
            </p>
          )}
        </div>
        </>
        )}
      </section>
    </div>
  );
};
