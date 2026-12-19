/**
 * Wave N (Sprints 62–63): Single lazy runtime host owned by `StageEngine` for all AV runtime subsystems:
 * - Sprint 62: Multi-surface shared-clock `AvVideoMappingController` + 3D `AvProjectorOverlay3D`
 * - Sprint 63: Camera frustums + bounded PiP preview (added here with zero extra static bytes in `StageEngine`)
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 */

import * as THREE from 'three';
import type { RigConfig } from '../types/show';
import type { ShowCameraShot } from '../data/cameraShotTypes';
import type { NativeStage } from '../data/showFile';
import type { SecondaryScreenState } from './StageScreens';
import {
  AvVideoMappingController,
  type AvMappingDiagnostic,
  type AvMappingHost,
} from './avVideoMapping';
import {
  AvProjectorOverlay3D,
  type AvProjectorOverlaySnapshot,
} from './avProjectorOverlay3D';
import {
  AvCameraFrustumOverlay3D,
  type AvCameraFrustumSnapshot,
} from './avCameraFrustums';
import {
  AvCameraPipRenderer,
  type AvCameraPipDiagnostics,
} from './avCameraPip';

export const AV_RUNTIME_HOST_SENTINEL = 'stageforge.av.runtime.v1';

export class AvRuntimeHost {
  private readonly mappings: AvVideoMappingController;
  private readonly projectorOverlay: AvProjectorOverlay3D;
  private readonly cameraFrustums: AvCameraFrustumOverlay3D;
  private readonly cameraPip: AvCameraPipRenderer;
  private readonly transportStates = new Map<string, { playing: boolean; offsetSeconds: number; anchoredAtMs: number }>();
  /** Mapping ids that have at least one authored screen cue; before their first cue they hold at offset 0. */
  private readonly cuedTargets = new Set<string>();
  private overlayVisible = true;
  private lastStage?: NativeStage;
  private pipShot: ShowCameraShot | null = null;
  private pipAllowed = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly mappingHost: AvMappingHost,
  ) {
    this.mappings = new AvVideoMappingController(mappingHost);
    this.projectorOverlay = new AvProjectorOverlay3D();
    this.cameraFrustums = new AvCameraFrustumOverlay3D();
    this.cameraPip = new AvCameraPipRenderer();
    this.scene.add(this.projectorOverlay.group);
    this.scene.add(this.cameraFrustums.group);
  }

  sync(rig: RigConfig | undefined, stage: NativeStage | undefined, allowOverlay: boolean): void {
    this.lastStage = stage;
    const list = stage?.av?.videoMappings ?? [];
    try {
      this.refreshCuedTargets(stage, list);
      this.mappings.sync(list);
      for (const [id, transport] of this.transportStates) {
        this.mappings.applyTransport(id, transport);
      }
      // Cued mappings that have not reached a cue yet must hold at zero, never free-run.
      for (const id of this.cuedTargets) {
        if (!this.transportStates.has(id)) this.holdUntilCued(id);
      }
    } catch (err) {
      this.mappingHost.onError?.(err instanceof Error ? err.message : 'Could not sync AV video mappings.');
    }
    const projectors = stage?.av?.projectors ?? [];
    if (!rig || projectors.length === 0 || !allowOverlay || !this.overlayVisible) {
      if (rig && projectors.length === 0) {
        this.projectorOverlay.update(rig, stage, false);
      } else {
        this.projectorOverlay.group.visible = false;
      }
      return;
    }
    this.projectorOverlay.update(rig, stage, true);
  }

  private refreshCuedTargets(stage: NativeStage | undefined, list: readonly { id: string }[]): void {
    const live = new Set(list.map((m) => m.id));
    this.cuedTargets.clear();
    for (const event of stage?.screenEvents ?? []) {
      if (live.has(event.target)) this.cuedTargets.add(event.target);
    }
    for (const id of [...this.transportStates.keys()]) {
      if (!live.has(id)) this.transportStates.delete(id);
    }
  }

  private holdUntilCued(id: string): void {
    const current = this.transportStates.get(id);
    if (current && !current.playing && current.offsetSeconds === 0) {
      this.mappings.applyTransport(id, current);
      return;
    }
    const held = { playing: false, offsetSeconds: 0, anchoredAtMs: performance.now() };
    this.transportStates.set(id, held);
    this.mappings.applyTransport(id, held);
  }

  setOverlayVisible(visible: boolean, rig: RigConfig | undefined, stage: NativeStage | undefined, allowOverlay: boolean): void {
    this.overlayVisible = visible;
    this.sync(rig, stage, allowOverlay);
  }

  hideOverlay(): void {
    this.projectorOverlay.group.visible = false;
    this.cameraFrustums.group.visible = false;
  }

  getOverlayGroup(): THREE.Group {
    return this.projectorOverlay.group;
  }

  getPlanningOverlayGroups(): readonly THREE.Group[] {
    return [this.projectorOverlay.group, this.cameraFrustums.group];
  }

  syncCameraTools(
    shots: readonly ShowCameraShot[],
    frustumsEnabled: boolean,
    pipShotId: string | null,
    allowed: boolean,
  ): void {
    this.cameraFrustums.update(shots, frustumsEnabled, allowed && this.overlayVisible, pipShotId);
    const nextPip = allowed && pipShotId ? shots.find((s) => s.id === pipShotId) ?? null : null;
    this.pipShot = nextPip;
    this.pipAllowed = allowed && nextPip !== null;
    if (!this.pipAllowed) {
      this.cameraPip.dispose();
    }
  }

  renderPipIfActive(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    blackout: boolean,
    nowMs: number,
    extraHideObjects?: readonly (THREE.Object3D | null | undefined)[],
  ): void {
    if (!this.pipAllowed || !this.pipShot) return;
    const hideObjects: Array<THREE.Object3D | null | undefined> = [
      this.projectorOverlay.group,
      this.cameraFrustums.group,
      ...(extraHideObjects ?? []),
    ];
    this.cameraPip.render({
      renderer,
      scene,
      shot: this.pipShot,
      blackout,
      nowMs,
      hideObjects,
    });
  }

  disposePip(): void {
    this.pipAllowed = false;
    this.cameraPip.dispose();
  }

  onContextLost(): void {
    this.cameraPip.onContextLost();
  }

  frustumSnapshot(): AvCameraFrustumSnapshot {
    return this.cameraFrustums.getSnapshot();
  }

  pipDiagnostics(): AvCameraPipDiagnostics {
    return this.cameraPip.diagnostics();
  }

  beginOfflineSuspend(): { proj: boolean; frustum: boolean } {
    const state = {
      proj: this.projectorOverlay.group.visible,
      frustum: this.cameraFrustums.group.visible,
    };
    this.projectorOverlay.group.visible = false;
    this.cameraFrustums.group.visible = false;
    this.cameraPip.dispose();
    this.mappingHost.onStopLiveCapture?.();
    this.clearAllLiveStreams();
    return state;
  }

  endOfflineSuspend(wasVisible: boolean | { proj: boolean; frustum: boolean }): void {
    const projVis = typeof wasVisible === 'boolean' ? wasVisible : wasVisible.proj;
    const frustumVis = typeof wasVisible === 'boolean' ? false : wasVisible.frustum;
    this.projectorOverlay.group.visible = projVis && this.projectorOverlay.getSnapshot().projectorCount > 0;
    this.cameraFrustums.group.visible = frustumVis && this.cameraFrustums.getSnapshot().frustumCount > 0;
    this.mappings.resumeVideosAfterExport();
  }

  resumeVideosAfterExport(): void {
    this.mappings.resumeVideosAfterExport();
  }

  syncSecondaryStates(states: Readonly<Record<string, SecondaryScreenState>>, anchoredAtMs: number = performance.now()): void {
    const mappings = this.lastStage?.av?.videoMappings;
    if (!mappings?.length) return;
    for (const m of mappings) {
      if (Object.hasOwn(states, m.id)) {
        const st = states[m.id];
        const transport = { playing: st.playing, offsetSeconds: st.offsetSeconds ?? 0, anchoredAtMs };
        this.transportStates.set(m.id, transport);
        this.mappings.applyTransport(m.id, transport);
      } else if (this.cuedTargets.has(m.id)) {
        // Before the first cue (including after a backward seek) a cued mapping is paused at zero; uncued ones keep looping.
        this.holdUntilCued(m.id);
      }
    }
  }

  setMasterLevel(level: number): void {
    this.mappings.setMasterLevel(level);
  }

  getMasterLevel(): number {
    return this.mappings.getMasterLevel();
  }

  diagnostics(): AvMappingDiagnostic[] {
    return this.mappings.diagnostics();
  }

  projectorSnapshot(): AvProjectorOverlaySnapshot {
    return this.projectorOverlay.getSnapshot();
  }

  getPreviewSource(mappingId: string): CanvasImageSource | null {
    return this.mappings.getPreviewSource(mappingId);
  }

  getLiveSampleSource(mappingId: string): { source: CanvasImageSource; kind: 'video' | 'image' | 'live' } | null {
    return this.mappings.getLiveSampleSource(mappingId);
  }

  getOfflineExportVideos(showSeconds: number): Array<{ video: HTMLVideoElement; targetSeconds: number; texture: THREE.Texture }> {
    return this.mappings.getOfflineExportVideos(showSeconds, this.lastStage);
  }

  commitLiveStream(
    mappingId: string,
    stream: MediaStream,
    video: HTMLVideoElement,
    texture: THREE.VideoTexture,
    onVideoError?: () => void,
  ): void {
    this.mappings.commitLiveStream(mappingId, stream, video, texture, onVideoError);
  }

  clearLiveStream(mappingId: string): boolean {
    const cleared = this.mappings.clearLiveStream(mappingId);
    if (cleared) {
      const transport = this.transportStates.get(mappingId);
      if (transport) this.mappings.applyTransport(mappingId, transport);
    }
    return cleared;
  }

  clearAllLiveStreams(): boolean {
    const cleared = this.mappings.clearAllLiveStreams();
    if (cleared) {
      for (const [id, transport] of this.transportStates) {
        this.mappings.applyTransport(id, transport);
      }
    }
    return cleared;
  }

  setLiveCaptureMasked(masked: boolean): void {
    this.mappings.setLiveCaptureMasked(masked);
  }

  hasActiveLiveCapture(): boolean {
    return this.mappings.hasActiveLiveCapture();
  }

  getMappingReceiverWallIds(mappingId: string): readonly string[] {
    return this.mappings.getMappingReceiverWallIds(mappingId);
  }

  waitForRecordedFallbacksReady(timeoutMs = 2000, signal?: AbortSignal): Promise<void> {
    return this.mappings.waitForRecordedFallbacksReady(timeoutMs, signal);
  }

  bindLiveStream(mappingId: string, stream: MediaStream | null): void {
    this.mappings.bindLiveStream(mappingId, stream);
  }

  dispose(): void {
    this.mappingHost.onStopLiveCapture?.();
    this.mappings.dispose();
    this.transportStates.clear();
    this.cameraPip.dispose();
    this.pipShot = null;
    this.pipAllowed = false;
    this.scene.remove(this.projectorOverlay.group);
    this.projectorOverlay.dispose();
    this.scene.remove(this.cameraFrustums.group);
    this.cameraFrustums.dispose();
  }
}
