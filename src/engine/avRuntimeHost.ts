/**
 * Wave N (Sprints 62–63): Single lazy runtime host owned by `StageEngine` for all AV runtime subsystems:
 * - Sprint 62: Multi-surface shared-clock `AvVideoMappingController` + 3D `AvProjectorOverlay3D`
 * - Sprint 63: Camera frustums + bounded PiP preview (added here with zero extra static bytes in `StageEngine`)
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 */

import * as THREE from 'three';
import type { RigConfig } from '../types/show';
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

export const AV_RUNTIME_HOST_SENTINEL = 'stageforge.av.runtime.v1';

export class AvRuntimeHost {
  private readonly mappings: AvVideoMappingController;
  private readonly projectorOverlay: AvProjectorOverlay3D;
  private readonly transportStates = new Map<string, { playing: boolean; offsetSeconds: number }>();
  private overlayVisible = true;
  private lastStage?: NativeStage;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly mappingHost: AvMappingHost,
  ) {
    this.mappings = new AvVideoMappingController(mappingHost);
    this.projectorOverlay = new AvProjectorOverlay3D();
    this.scene.add(this.projectorOverlay.group);
  }

  sync(rig: RigConfig | undefined, stage: NativeStage | undefined, allowOverlay: boolean): void {
    this.lastStage = stage;
    const list = stage?.av?.videoMappings ?? [];
    try {
      this.mappings.sync(list);
      for (const [id, transport] of this.transportStates) {
        this.mappings.applyTransport(id, transport);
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

  setOverlayVisible(visible: boolean, rig: RigConfig | undefined, stage: NativeStage | undefined, allowOverlay: boolean): void {
    this.overlayVisible = visible;
    this.sync(rig, stage, allowOverlay);
  }

  hideOverlay(): void {
    this.projectorOverlay.group.visible = false;
  }

  getOverlayGroup(): THREE.Group {
    return this.projectorOverlay.group;
  }

  beginOfflineSuspend(): boolean {
    const wasVisible = this.projectorOverlay.group.visible;
    this.projectorOverlay.group.visible = false;
    return wasVisible;
  }

  endOfflineSuspend(wasVisible: boolean): void {
    this.projectorOverlay.group.visible = wasVisible && this.projectorOverlay.getSnapshot().projectorCount > 0;
    this.mappings.resumeVideosAfterExport();
  }

  resumeVideosAfterExport(): void {
    this.mappings.resumeVideosAfterExport();
  }

  syncSecondaryStates(states: Readonly<Record<string, SecondaryScreenState>>): void {
    const mappings = this.lastStage?.av?.videoMappings;
    if (!mappings?.length) return;
    for (const m of mappings) {
      if (Object.hasOwn(states, m.id)) {
        const st = states[m.id];
        const transport = { playing: st.playing, offsetSeconds: st.offsetSeconds ?? 0 };
        this.transportStates.set(m.id, transport);
        this.mappings.applyTransport(m.id, transport);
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

  getOfflineExportVideos(showSeconds: number): Array<{ video: HTMLVideoElement; targetSeconds: number; texture: THREE.Texture }> {
    return this.mappings.getOfflineExportVideos(showSeconds);
  }

  bindLiveStream(mappingId: string, stream: MediaStream | null): void {
    this.mappings.bindLiveStream(mappingId, stream);
  }

  dispose(): void {
    this.mappings.dispose();
    this.transportStates.clear();
    this.scene.remove(this.projectorOverlay.group);
    this.projectorOverlay.dispose();
  }
}
