/**
 * Wave O (Sprint 64 / Card A3): Single session owner for browser live camera & window capture
 * feeding Sprint 62 multi-surface `AvVideoMapping` slots (including secondary and pitched A1 LED walls).
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 * Privacy & safety invariants:
 * - Pitch Viewer (`!canEdit()`) is strictly denied before and after any async permission promise.
 * - Never writes `deviceId`, `groupId`, OS window titles, frame pixels, or stream IDs into show state.
 * - Reuses `openLiveCamera` (`src/data/liveWall.ts`) and `playLiveScreen`-equivalent playback commit semantics:
 *   waits for live video playback readiness -> commits into `AvRuntimeHost` -> stops previous stream.
 * - Tears down all tracks cleanly on Stop, cancel, deny, track `ended`, device unplug/change, `pagehide`,
 *   mapping/wall removal, show replacement, offline export start, WebXR entry, and engine disposal.
 */

import * as THREE from 'three';
import type { AvLiveCaptureKind, AvVideoMapping } from '../types/avTypes';
import {
  listedCameras,
  loadCameraChoice,
  openLiveCamera,
  saveCameraChoice,
  type LiveCamera,
} from '../data/liveWall';
import type { AvRuntimeHost } from './avRuntimeHost';

export const AV_LIVE_CAPTURE_SENTINEL = 'stageforge.av.liveCapture.v1';

const LIVE_VIDEO_READY_TIMEOUT_MS = 4500;

export interface AvLiveCaptureSessionInfo {
  readonly mappingId: string;
  readonly kind: AvLiveCaptureKind;
  readonly trackReadyState: MediaStreamTrackState;
  readonly receiverWallIds: readonly string[];
}

export interface AvLiveCaptureSnapshot {
  readonly activeCount: number;
  readonly openingMappingId: string | null;
  readonly sessions: readonly AvLiveCaptureSessionInfo[];
}

export interface AvLiveCaptureStartOptions {
  readonly canEdit: () => boolean;
  readonly isDesktop?: boolean;
  readonly mediaDevices?: Pick<MediaDevices, 'getDisplayMedia' | 'getUserMedia' | 'enumerateDevices'> & {
    addEventListener?: MediaDevices['addEventListener'];
    removeEventListener?: MediaDevices['removeEventListener'];
  };
  readonly ensureAvHost: () => Promise<AvRuntimeHost | null>;
  readonly getMapping: (mappingId: string) => AvVideoMapping | undefined;
  readonly pickedCamera?: LiveCamera;
  readonly onClaimMainWall?: () => void;
  readonly onStatus?: (message: string) => void;
  readonly onCamerasUpdated?: (cameras: readonly LiveCamera[]) => void;
  readonly onSessionsChanged?: (snapshot: AvLiveCaptureSnapshot) => void;
}

interface ActiveLiveSession {
  readonly mappingId: string;
  readonly kind: AvLiveCaptureKind;
  readonly stream: MediaStream;
  readonly track: MediaStreamTrack;
  readonly camera: LiveCamera | null;
  readonly onTrackEnded: () => void;
}

function stopStreamTracks(stream: MediaStream | undefined | null): void {
  if (!stream) return;
  try {
    for (const track of stream.getTracks()) {
      try { track.stop(); } catch { /* ignore already-stopped tracks */ }
    }
  } catch { /* ignore */ }
}

/**
 * Wait until a live `MediaStream` plays on a detached `<video>` element (exact `playLiveScreen`
 * readiness/abort/error contract), rejecting cleanly if aborted, ended, or playback fails.
 */
async function prepareLiveVideoElement(
  stream: MediaStream,
  track: MediaStreamTrack,
  signal: AbortSignal,
): Promise<{ video: HTMLVideoElement; texture: THREE.VideoTexture }> {
  if (typeof document === 'undefined') {
    throw new DOMException('Live video playback requires a browser document', 'NotSupportedError');
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        track.removeEventListener('ended', onFail);
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('playing', onReady);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('error', onFail);
        fn();
      };
      const onReady = () => done(resolve);
      const onAbort = () => done(() => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')));
      const onFail = () => done(() => reject(new DOMException('Live video could not play', 'OperationError')));
      const timer = setTimeout(() => {
        if (track.readyState === 'live' && video.readyState >= 1 && !video.error) {
          onReady();
        } else {
          onFail();
        }
      }, LIVE_VIDEO_READY_TIMEOUT_MS);

      if (signal.aborted) {
        onAbort();
        return;
      }
      if (track.readyState !== 'live') {
        onFail();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      track.addEventListener('ended', onFail, { once: true });
      video.addEventListener('loadeddata', onReady, { once: true });
      video.addEventListener('playing', onReady, { once: true });
      video.addEventListener('canplay', onReady, { once: true });
      video.addEventListener('error', onFail, { once: true });

      try {
        const p = video.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (video.readyState >= 2) onReady();
          }).catch(onFail);
        } else if (video.readyState >= 2) {
          onReady();
        }
      } catch {
        onFail();
      }
    });

    signal.throwIfAborted();
    if (video.error || track.readyState !== 'live') {
      throw new DOMException('Live video could not play', 'OperationError');
    }
  } catch (err) {
    video.pause();
    video.srcObject = null;
    throw err;
  }

  const texture = new THREE.VideoTexture(video);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return { video, texture };
}

/**
 * Single session owner for all active AV mapping live streams.
 * Keyed strictly by `mappingId`; never persists device IDs, pixels, or OS handles.
 */
export class AvLiveCaptureManager {
  private readonly sessions = new Map<string, ActiveLiveSession>();
  private readonly pending = new Map<string, AbortController>();
  private avHost: AvRuntimeHost | null = null;
  private lastOnSessionsChanged?: (snapshot: AvLiveCaptureSnapshot) => void;
  private lastOnStatus?: (message: string) => void;
  private lastOnCamerasUpdated?: (cameras: readonly LiveCamera[]) => void;
  private lastMediaDevices?: AvLiveCaptureStartOptions['mediaDevices'];
  private pagehideInstalled = false;
  private deviceChangeInstalled = false;
  private deviceRefreshSeq = 0;

  private readonly onPageHide = () => {
    this.stopAll();
  };

  private readonly onDeviceChange = () => {
    const media = this.lastMediaDevices;
    if (!media?.enumerateDevices) return;
    const seq = ++this.deviceRefreshSeq;
    void media.enumerateDevices().then((devices) => {
      if (seq !== this.deviceRefreshSeq) return;
      const list = listedCameras(devices);
      if (list.length > 0 || !devices.some((d) => d.kind === 'videoinput' && !d.label)) {
        this.lastOnCamerasUpdated?.(list);
      }
      // If an active camera's device disappeared (unplugged), stop its session cleanly.
      const presentIds = new Set(devices.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId));
      for (const [mappingId, session] of [...this.sessions]) {
        if (session.kind !== 'camera') continue;
        const activeId = session.camera?.id ?? session.track.getSettings?.().deviceId;
        if (activeId && presentIds.size > 0 && !presentIds.has(activeId)) {
          this.stop(mappingId, 'Live camera unplugged; restored fallback surface.');
        }
      }
    }).catch(() => {});
  };

  private ensureListeners(media: AvLiveCaptureStartOptions['mediaDevices']): void {
    if (!this.pagehideInstalled && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', this.onPageHide);
      this.pagehideInstalled = true;
    }
    if (media && media !== this.lastMediaDevices) {
      if (this.deviceChangeInstalled && this.lastMediaDevices?.removeEventListener) {
        this.lastMediaDevices.removeEventListener('devicechange', this.onDeviceChange);
        this.deviceChangeInstalled = false;
      }
      this.lastMediaDevices = media;
      if (media.addEventListener) {
        media.addEventListener('devicechange', this.onDeviceChange);
        this.deviceChangeInstalled = true;
      }
    }
  }

  private emitSnapshot(): void {
    this.lastOnSessionsChanged?.(this.getSnapshot());
  }

  getSnapshot(): AvLiveCaptureSnapshot {
    const firstPending = this.pending.keys().next();
    return {
      activeCount: this.sessions.size,
      openingMappingId: firstPending.done ? null : firstPending.value,
      sessions: [...this.sessions.values()].map((s) => ({
        mappingId: s.mappingId,
        kind: s.kind,
        trackReadyState: s.track.readyState,
        receiverWallIds: this.avHost?.getMappingReceiverWallIds(s.mappingId) ?? [],
      })),
    };
  }

  hasActiveStreams(): boolean {
    return this.sessions.size > 0;
  }

  isMappingLive(mappingId: string): boolean {
    return this.sessions.has(mappingId);
  }

  async start(
    mappingId: string,
    kind: AvLiveCaptureKind,
    opts: AvLiveCaptureStartOptions,
  ): Promise<boolean> {
    this.lastOnSessionsChanged = opts.onSessionsChanged ?? this.lastOnSessionsChanged;
    this.lastOnStatus = opts.onStatus ?? this.lastOnStatus;
    this.lastOnCamerasUpdated = opts.onCamerasUpdated ?? this.lastOnCamerasUpdated;

    // 1. Strict editor-only access check BEFORE requesting browser permissions.
    if (!opts.canEdit()) {
      opts.onStatus?.('Live capture is disabled in read-only mode.');
      return false;
    }

    // 2. Desktop capture permissions land in Sprint 82; keep early guard for both kinds in Wave O.
    const isDesktop = opts.isDesktop ?? (typeof window !== 'undefined' && Boolean((window as unknown as { stageforgeDesktop?: unknown }).stageforgeDesktop));
    if (isDesktop) {
      opts.onStatus?.(
        kind === 'window'
          ? 'Desktop window capture is not yet available (lands in Sprint 82).'
          : 'Desktop camera capture for AV mappings is not yet available (lands in Sprint 82).',
      );
      return false;
    }

    const mapping = opts.getMapping(mappingId);
    if (!mapping) {
      opts.onStatus?.('Select a video mapping before starting live capture.');
      return false;
    }

    const media = opts.mediaDevices ?? (typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined);
    if (!media || (kind === 'window' ? !media.getDisplayMedia : !media.getUserMedia)) {
      opts.onStatus?.(
        kind === 'window'
          ? 'Live window sharing is unavailable in this browser.'
          : 'Live camera capture is unavailable in this browser.',
      );
      return false;
    }

    this.ensureListeners(media);

    // Cancel any in-flight request for the same mapping slot before starting a fresh gesture.
    const prevPending = this.pending.get(mappingId);
    if (prevPending) {
      this.pending.delete(mappingId);
      prevPending.abort();
    }

    const controller = new AbortController();
    this.pending.set(mappingId, controller);
    this.emitSnapshot();

    let stream: MediaStream | undefined;
    let preparedVideo: HTMLVideoElement | undefined;
    let preparedTexture: THREE.VideoTexture | undefined;

    try {
      let camera: LiveCamera | null = null;
      let cameras: LiveCamera[] | undefined;

      // IMPORTANT: Acquire media synchronously inside the user's click gesture before any lazy imports.
      if (kind === 'window') {
        stream = await media.getDisplayMedia({ video: true, audio: false });
      } else {
        const opened = await openLiveCamera(
          {
            getUserMedia: (constraints) => media.getUserMedia(constraints),
            enumerateDevices: () => media.enumerateDevices(),
          },
          opts.pickedCamera?.id ?? null,
          loadCameraChoice(),
          { signal: controller.signal, switchTo: opts.pickedCamera },
        );
        stream = opened.stream;
        camera = opened.camera;
        cameras = opened.cameras;
      }

      // Re-check editor permissions & abort state AFTER permission resolves (stop late grants immediately!).
      controller.signal.throwIfAborted();
      if (!opts.canEdit()) {
        stopStreamTracks(stream);
        stream = undefined;
        return false;
      }

      const track = stream.getVideoTracks().find((t) => t.readyState === 'live');
      if (!track) {
        throw new DOMException('No live video track', 'NotFoundError');
      }

      // Wait for real playback readiness BEFORE touching any existing active stream.
      const prepared = await prepareLiveVideoElement(stream, track, controller.signal);
      preparedVideo = prepared.video;
      preparedTexture = prepared.texture;

      controller.signal.throwIfAborted();
      if (!opts.canEdit()) return false;

      // Ensure lazy AvRuntimeHost exists (even immediately after authoring a brand-new mapping).
      const host = await opts.ensureAvHost();
      controller.signal.throwIfAborted();
      if (!host || !opts.canEdit()) return false;
      this.avHost = host;

      const latestMapping = opts.getMapping(mappingId);
      if (!latestMapping) return false;

      // L1: Re-check live track state after async ensureAvHost() so a mid-load unplug never commits a dead track.
      if (track.readyState !== 'live') {
        throw new DOMException('Live video track ended before commit', 'OperationError');
      }

      // Exclusivity: if this mapping claims `main-led`, release any legacy main-wall live capture first.
      if (latestMapping.receivers.some((r) => r.wallId === 'main-led')) {
        opts.onClaimMainWall?.();
      }

      const adoptedStream = stream;
      const adoptedVideo = preparedVideo;
      const adoptedTexture = preparedTexture;

      const previous = this.sessions.get(mappingId);

      const onTrackEnded = () => {
        const cur = this.sessions.get(mappingId);
        if (cur?.stream === adoptedStream) {
          this.stop(mappingId, 'Live capture ended; restored fallback surface.');
        }
      };

      const onVideoError = () => {
        const cur = this.sessions.get(mappingId);
        if (cur?.stream === adoptedStream) {
          this.stop(mappingId, 'Live video stopped because the surface could not play the feed.');
        }
      };

      // L2: Keep ownership in local cleanup variables until commitLiveStream & sessions.set both succeed!
      host.commitLiveStream(mappingId, adoptedStream, adoptedVideo, adoptedTexture, onVideoError);
      this.sessions.set(mappingId, {
        mappingId,
        kind,
        stream: adoptedStream,
        track,
        camera,
        onTrackEnded,
      });
      stream = undefined;
      preparedVideo = undefined;
      preparedTexture = undefined;
      if (previous) {
        previous.track.removeEventListener('ended', previous.onTrackEnded);
      }
      track.addEventListener('ended', onTrackEnded, { once: true });

      if (previous && previous.stream !== adoptedStream) {
        stopStreamTracks(previous.stream);
      }

      if (cameras?.length) {
        opts.onCamerasUpdated?.(cameras);
      }
      if (camera) {
        saveCameraChoice(camera.label);
      }

      opts.onStatus?.(
        kind === 'window'
          ? `Live window connected to "${latestMapping.label}" (nothing is recorded or saved).`
          : `Live camera connected to "${latestMapping.label}" (nothing is recorded or saved).`,
      );
      this.emitSnapshot();
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      const name = (error as { name?: string } | null)?.name;
      opts.onStatus?.(
        name === 'OperationError'
          ? 'Could not play the live feed; fallback surface kept.'
          : kind === 'window'
            ? 'Nothing was shared, so mapped surfaces are unchanged.'
            : name === 'NotAllowedError' || name === 'SecurityError'
              ? 'Camera permission was refused.'
              : name === 'NotFoundError' || name === 'OverconstrainedError'
                ? 'The requested camera was not found.'
                : name === 'NotReadableError' || name === 'TrackStartError'
                  ? 'The camera is busy or could not be read.'
                  : 'No live camera could be opened.',
      );
      return false;
    } finally {
      if (preparedVideo) {
        preparedVideo.pause();
        preparedVideo.srcObject = null;
      }
      preparedTexture?.dispose();
      stopStreamTracks(stream);
      if (this.pending.get(mappingId) === controller) {
        this.pending.delete(mappingId);
      }
      this.emitSnapshot();
    }
  }

  stop(mappingId: string, statusMessage?: string): boolean {
    const pending = this.pending.get(mappingId);
    if (pending) {
      this.pending.delete(mappingId);
      pending.abort();
    }
    const session = this.sessions.get(mappingId);
    if (!session) {
      if (pending) this.emitSnapshot();
      return Boolean(pending);
    }
    this.sessions.delete(mappingId);
    session.track.removeEventListener('ended', session.onTrackEnded);
    stopStreamTracks(session.stream);
    this.avHost?.clearLiveStream(mappingId);
    if (statusMessage) this.lastOnStatus?.(statusMessage);
    this.emitSnapshot();
    return true;
  }

  stopAll(statusMessage?: string): boolean {
    const hadAny = this.sessions.size > 0 || this.pending.size > 0;
    for (const [id, controller] of [...this.pending]) {
      this.pending.delete(id);
      controller.abort();
    }
    for (const [id, session] of [...this.sessions]) {
      this.sessions.delete(id);
      session.track.removeEventListener('ended', session.onTrackEnded);
      stopStreamTracks(session.stream);
      this.avHost?.clearLiveStream(id);
    }
    if (hadAny) {
      if (statusMessage) this.lastOnStatus?.(statusMessage);
      this.emitSnapshot();
    }
    return hadAny;
  }

  /**
   * Stop any active live session targeting `main-led` (called when legacy main-wall live capture claims `main-led`).
   */
  stopSessionsClaimingWall(wallId: string, mappings: readonly AvVideoMapping[]): boolean {
    let stopped = false;
    for (const m of mappings) {
      if (this.sessions.has(m.id) && m.receivers.some((r) => r.wallId === wallId)) {
        if (this.stop(m.id)) stopped = true;
      }
    }
    return stopped;
  }

  /**
   * Reconcile active live sessions against the current stage: stops any stream whose mapping
   * was deleted or whose last attached wall was removed so Undo can never revive a live feed.
   */
  reconcileMappings(mappings: readonly AvVideoMapping[], validWallIds?: ReadonlySet<string>): void {
    const byId = new Map(mappings.map((m) => [m.id, m]));
    for (const mappingId of [...this.sessions.keys()]) {
      const m = byId.get(mappingId);
      if (!m) {
        this.stop(mappingId);
        continue;
      }
      const liveReceivers = validWallIds
        ? m.receivers.filter((r) => validWallIds.has(r.wallId))
        : m.receivers;
      if (liveReceivers.length === 0) {
        this.stop(mappingId, `Live capture stopped because "${m.label}" has no attached wall.`);
      }
    }
  }

  dispose(): void {
    this.stopAll();
    if (this.pagehideInstalled && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', this.onPageHide);
      this.pagehideInstalled = false;
    }
    if (this.deviceChangeInstalled && this.lastMediaDevices?.removeEventListener) {
      this.lastMediaDevices.removeEventListener('devicechange', this.onDeviceChange);
      this.deviceChangeInstalled = false;
    }
    this.lastMediaDevices = undefined;
    this.avHost = null;
  }
}
