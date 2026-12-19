import { clampCameraPoseFov } from '../data/cameraShotTypes';
import {
  captureStillPng,
  resolveStillPresetCapability,
  type CapturedStillResult,
  type StillCaptureHost,
  type StillCapabilityReport,
  type StillResolutionPreset,
} from './stillCapture';
import {
  probeRecordingCapabilities,
  type RecordingCapabilityResult,
} from './recordingCapabilities';
import {
  startRealtimeRecording,
  type ActiveRealtimeRecorder,
  type RealtimeRecorderHost,
  type RealtimeRecordingProgress,
  type RealtimeRecordingResult,
} from './realtimeRecorder';

import type {
  OfflineExportHost,
  OfflineExportOptions,
  OfflineExportResult,
} from './offlineExport';

export type CaptureSessionMode = 'idle' | 'still' | 'video' | 'offline';

export interface CaptureInterlockController {
  /**
   * Disarm and disable any live DMX/network output, block re-arming until `releaseCaptureInterlock`,
   * and force the `<= 3 Hz` preview flash governor on.
   */
  readonly acquireCaptureInterlock: () => Promise<void>;
  /**
   * Release the capture output lock (NEVER auto-rearms DMX or full-rate strobe).
   */
  readonly releaseCaptureInterlock: () => void;
}

/**
 * DL13: Exclusive simulation capture coordinator.
 * Ensures at most one still export or Real-Time Recording runs at a time, acquires the DMX &
 * <= 3 Hz flash-governor interlock before capture begins, and always releases the lock in `finally`
 * without auto-rearming physical outputs.
 */
export class CaptureSessionCoordinator {
  private mode: CaptureSessionMode = 'idle';
  private activeRecorder: ActiveRealtimeRecorder | null = null;
  private activeOfflineAbort: AbortController | null = null;
  private cachedCapability: RecordingCapabilityResult | null = null;

  constructor(private readonly interlock: CaptureInterlockController) {}

  public getMode(): CaptureSessionMode {
    return this.mode;
  }

  public isBusy(): boolean {
    return this.mode !== 'idle';
  }

  public inspectStillCapability(
    host: StillCaptureHost,
    preset: StillResolutionPreset,
  ): StillCapabilityReport {
    return resolveStillPresetCapability(host, preset);
  }

  public async probeVideoCapability(force = false): Promise<RecordingCapabilityResult> {
    if (!force && this.cachedCapability?.available) return this.cachedCapability;
    const result = await probeRecordingCapabilities(undefined, force);
    if (result.available) {
      this.cachedCapability = result;
    } else {
      this.cachedCapability = null;
    }
    return result;
  }

  private async acquireInterlockBounded(timeoutMs = 6_000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        this.interlock.acquireCaptureInterlock(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Timed out locking live outputs before capture.')), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  public async runStillCapture(
    host: StillCaptureHost,
    preset: StillResolutionPreset,
  ): Promise<CapturedStillResult> {
    if (this.mode !== 'idle') {
      throw new Error('Another capture or recording is already active.');
    }
    this.mode = 'still';
    try {
      await this.acquireInterlockBounded();
      return await captureStillPng(host, preset);
    } finally {
      this.mode = 'idle';
      this.interlock.releaseCaptureInterlock();
    }
  }

  public async beginRealtimeRecording(
    host: RealtimeRecorderHost,
    options?: {
      readonly onProgress?: (progress: RealtimeRecordingProgress) => void;
      readonly maxDurationMs?: number;
      readonly maxBytes?: number;
    },
  ): Promise<ActiveRealtimeRecorder> {
    if (this.mode !== 'idle') {
      throw new Error('Another capture or recording is already active.');
    }
    // Claim exclusive mode BEFORE awaiting capability probe to close async race windows (L4).
    this.mode = 'video';
    let acquireAttempted = false;
    try {
      const capability = await this.probeVideoCapability();
      if (!capability.available) {
        throw new Error(capability.reason ?? 'Real-Time Recording is unavailable in this runtime.');
      }
      acquireAttempted = true;
      await this.acquireInterlockBounded();
      const recorder = startRealtimeRecording(host, capability, options);
      this.activeRecorder = recorder;
      const wrappedFinished: Promise<RealtimeRecordingResult> = recorder.finished.finally(() => {
        if (this.activeRecorder === recorder) {
          this.activeRecorder = null;
        }
        this.mode = 'idle';
        this.interlock.releaseCaptureInterlock();
      });
      return {
        ...recorder,
        finished: wrappedFinished,
      };
    } catch (err) {
      this.activeRecorder = null;
      this.mode = 'idle';
      // Always release if acquire was entered (even on timeout) so live outputs never stay stuck locked.
      if (acquireAttempted) {
        this.interlock.releaseCaptureInterlock();
      }
      throw err;
    }
  }

  public stopActiveRecording(): void {
    this.activeRecorder?.stop();
  }

  public cancelActiveRecording(): void {
    this.activeRecorder?.cancel();
  }

  /**
   * Wave E4b (`EL10`): Exclusive deterministic offline video export under the real capture interlock.
   * Dynamically imports `offlineExport.ts` so WebCodecs & vendored MIT muxers stay strictly lazy.
   */
  public async runOfflineExport(
    host: OfflineExportHost,
    options: OfflineExportOptions,
  ): Promise<OfflineExportResult> {
    if (this.mode !== 'idle') {
      if (options.webWritableStream) {
        await options.webWritableStream.abort().catch(() => {});
      }
      throw new Error('Another capture or recording is already active.');
    }
    // Refuse active live inputs before acquiring the interlock so a blocked click never disarms live DMX (`L1`).
    const liveBlock = host.getLiveInputBlockingReason();
    if (liveBlock) {
      if (options.webWritableStream) {
        await options.webWritableStream.abort().catch(() => {});
      }
      throw new Error(liveBlock);
    }
    this.mode = 'offline';
    const abort = new AbortController();
    this.activeOfflineAbort = abort;
    const onExternalAbort = () => abort.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });
    let acquireAttempted = false;
    let delegated = false;
    try {
      acquireAttempted = true;
      await this.acquireInterlockBounded();
      const { runOfflineExport } = await import('./offlineExport');
      delegated = true;
      return await runOfflineExport(host, { ...options, signal: abort.signal });
    } catch (err) {
      if (!delegated && options.webWritableStream) {
        await options.webWritableStream.abort().catch(() => {});
      }
      throw err;
    } finally {
      options.signal?.removeEventListener('abort', onExternalAbort);
      if (this.activeOfflineAbort === abort) {
        this.activeOfflineAbort = null;
      }
      this.mode = 'idle';
      if (acquireAttempted) {
        this.interlock.releaseCaptureInterlock();
      }
    }
  }

  public cancelActiveOfflineExport(): void {
    this.activeOfflineAbort?.abort();
  }
}

const DESKTOP_SAVE_SLICE_BYTES = 4 * 1024 * 1024;

export type CaptureSaveOutcome =
  | { readonly status: 'saved'; readonly displayName: string; readonly totalBytes: number }
  | { readonly status: 'canceled' }
  /** Browser anchor download: initiation only, the browser gives no completion signal. */
  | { readonly status: 'download-started' };

interface DesktopSaveBridge {
  readonly exportStream?: NonNullable<Window['stageforgeDesktop']>['exportStream'];
  /** Single-shot editor save route for small files (PNG stills, controller presets). */
  readonly saveEditorFile?: (command: {
    readonly kind: 'png' | 'controller-preset';
    readonly suggestedName: string;
    readonly bytes: Uint8Array;
  }) => Promise<{ readonly canceled: true } | { readonly canceled: false; readonly displayName: string; readonly totalBytes: number }>;
}

function desktopBridge(): DesktopSaveBridge | null {
  return typeof window === 'undefined'
    ? null
    : ((window.stageforgeDesktop ?? null) as unknown as DesktopSaveBridge | null);
}

/**
 * Save a captured file. In Electron, MP4/WebM go through the audited stream writer in bounded
 * slices (with finish/abort) and PNG/controller presets use the editor save route, so success is
 * reported only after confirmed completion. In a plain browser it falls back to an anchor download.
 */
export async function saveCaptureBlob(blob: Blob, filename: string): Promise<CaptureSaveOutcome> {
  const bridge = desktopBridge();
  const lower = filename.toLowerCase();
  const videoExt = lower.endsWith('.mp4') ? 'mp4' : lower.endsWith('.webm') ? 'webm' : null;
  if (bridge?.exportStream && videoExt) {
    const stream = bridge.exportStream;
    const opened = await stream({
      type: 'open',
      extension: videoExt,
      suggestedName: filename,
      title: 'Save Real-Time Recording',
    });
    if (opened.canceled) return { status: 'canceled' };
    const handleId = opened.handleId;
    let writtenBytes = 0;
    try {
      for (let offset = 0; offset < blob.size; offset += DESKTOP_SAVE_SLICE_BYTES) {
        const slice = new Uint8Array(await blob.slice(offset, Math.min(blob.size, offset + DESKTOP_SAVE_SLICE_BYTES)).arrayBuffer());
        await stream({ type: 'writeAt', handleId, offset, chunk: slice });
        writtenBytes += slice.byteLength;
      }
      // Verify BEFORE finalize: once finalize commits the file it can no longer be aborted.
      if (writtenBytes !== blob.size) {
        throw new Error(`Wrote ${writtenBytes} bytes but the recording is ${blob.size} bytes.`);
      }
    } catch (err) {
      await stream({ type: 'abort', handleId }).catch(() => {});
      throw err;
    }
    const done = await stream({ type: 'finalize', handleId });
    if (done.totalBytes !== blob.size) {
      // The file is already committed: never report failure or abort; surface a warning instead.
      console.warn(`Capture saved but the reported size ${done.totalBytes} differs from the recording (${blob.size} bytes).`);
    }
    return { status: 'saved', displayName: done.displayName || opened.displayName, totalBytes: done.totalBytes };
  }
  const editorKind = lower.endsWith('.png') ? 'png' : lower.endsWith('.stageforge-controller.json') ? 'controller-preset' : null;
  if (bridge?.saveEditorFile && editorKind) {
    const res = await bridge.saveEditorFile({
      kind: editorKind,
      suggestedName: filename,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    });
    return res.canceled
      ? { status: 'canceled' }
      : { status: 'saved', displayName: res.displayName, totalBytes: res.totalBytes };
  }
  triggerBlobDownload(blob, filename);
  return { status: 'download-started' };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

export function sanitizeCaptureFilenameBase(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'stageforge-show';
}

export type EngineShotViewMode = 'perspective' | 'ortho-top' | 'ortho-front' | 'ortho-side';

export interface EngineCaptureBindingsLike {
  readonly stillHost: StillCaptureHost;
  readonly perspectiveCamera: { position: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => unknown }; fov: number; zoom: number; updateProjectionMatrix: () => void };
  readonly perspectiveControls: { target: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => unknown }; enableDamping: boolean; update: () => unknown };
  readonly getOrthoView: () => {
    readonly camera: { position: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => unknown }; zoom: number; updateProjectionMatrix: () => void; updateMatrixWorld: (force?: boolean) => void };
    readonly controls: { target: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => unknown }; update: () => unknown };
  } | undefined;
  readonly getViewMode: () => EngineShotViewMode;
  readonly setViewMode: (mode: EngineShotViewMode) => void;
  readonly setPose: (pos: [number, number, number], target: [number, number, number]) => void;
  readonly isLocked: () => boolean;
}

export function readEngineCameraShotPose(bindings: EngineCaptureBindingsLike): {
  readonly position: [number, number, number];
  readonly target: [number, number, number];
  readonly fov: number;
  readonly projection: 'perspective' | 'orthographic';
  readonly viewMode: EngineShotViewMode;
  readonly zoom: number;
} {
  const viewMode = bindings.getViewMode();
  const ortho = bindings.getOrthoView();
  const cam = ortho?.camera ?? bindings.perspectiveCamera;
  const target = (ortho?.controls ?? bindings.perspectiveControls).target;
  return {
    position: [cam.position.x, cam.position.y, cam.position.z],
    target: [target.x, target.y, target.z],
    fov: bindings.perspectiveCamera.fov,
    projection: ortho ? 'orthographic' : 'perspective',
    viewMode: ortho ? viewMode : 'perspective',
    zoom: cam.zoom,
  };
}

export function applyEngineCameraShotPose(
  bindings: EngineCaptureBindingsLike,
  pose: {
    readonly position: readonly [number, number, number];
    readonly target: readonly [number, number, number];
    readonly fov: number;
    readonly projection: 'perspective' | 'orthographic';
    readonly viewMode?: EngineShotViewMode;
    readonly zoom?: number;
  },
): boolean {
  if (bindings.isLocked()) return false;
  const targetMode: EngineShotViewMode = pose.viewMode
    ?? (pose.projection === 'orthographic' ? 'ortho-top' : 'perspective');
  if (bindings.getViewMode() !== targetMode) {
    bindings.setViewMode(targetMode);
  }
  const safeZoom = typeof pose.zoom === 'number' && Number.isFinite(pose.zoom) && pose.zoom > 0
    ? Math.max(0.05, Math.min(20, pose.zoom))
    : 1;
  const ortho = bindings.getOrthoView();
  if (ortho) {
    ortho.camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    ortho.camera.zoom = safeZoom;
    ortho.camera.updateProjectionMatrix();
    ortho.controls.target.set(pose.target[0], pose.target[1], pose.target[2]);
    ortho.controls.update();
    ortho.camera.updateMatrixWorld(true);
    return true;
  }
  bindings.perspectiveCamera.fov = clampCameraPoseFov(pose.fov);
  bindings.perspectiveCamera.zoom = safeZoom;
  bindings.perspectiveCamera.updateProjectionMatrix();
  const prevDamping = bindings.perspectiveControls.enableDamping;
  if (prevDamping) bindings.perspectiveControls.enableDamping = false;
  try {
    bindings.setPose(
      [pose.position[0], pose.position[1], pose.position[2]],
      [pose.target[0], pose.target[1], pose.target[2]],
    );
  } finally {
    if (prevDamping) bindings.perspectiveControls.enableDamping = true;
  }
  return true;
}

export function acquireProgramAudioTapStream(
  tapSource: { readonly ctx: AudioContext; readonly gain: GainNode } | null,
): { readonly stream: MediaStream; readonly release: () => void } | null {
  if (!tapSource || tapSource.ctx.state !== 'running') return null;
  if (typeof tapSource.ctx.createMediaStreamDestination !== 'function') return null;
  try {
    const dest = tapSource.ctx.createMediaStreamDestination();
    tapSource.gain.connect(dest);
    let released = false;
    return {
      stream: dest.stream,
      release: () => {
        if (released) return;
        released = true;
        try { tapSource.gain.disconnect(dest); } catch { /* ignore */ }
        for (const track of dest.stream.getTracks()) {
          try { track.stop(); } catch { /* ignore */ }
        }
      },
    };
  } catch {
    return null;
  }
}
