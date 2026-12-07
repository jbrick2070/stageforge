import type * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MAX_DETAILED_TEXTURE_BYTES, humanSuppression, readHumanRenderer } from '../data/detailedCrowdModels';
import { DetailedHumans } from './detailedHumans';
import { createEnginePostPipeline } from './enginePost';
import { exportStageGlb } from './stageGlb';
import { computeFrameLuminanceGrid } from './renderProbe';
import { surfaceLightingRuntime } from './surfaceLighting';
import type { EnginePostPipelineLike, StageEngineRuntime, ViewControlsLike } from './engineRuntime';

export interface StudioEngineRuntimeOptions {
  readonly onPostPipelineCreated?: (pipeline: EnginePostPipelineLike) => void;
}

/**
 * Synchronous runtime kit for Studio and Pitch Viewer.
 * Keeps desktop controls, HDR bloom/FXAA post-processing, detailed human crowd upgrades,
 * synchronous GLB snapshots, and luminance probe helpers immediately available on frame 0
 * while keeping them completely out of `xr-show.html`'s static startup graph.
 */
export function createStudioEngineRuntime(options?: StudioEngineRuntimeOptions): StageEngineRuntime {
  return {
    createPostPipeline: (renderer, scene, camera, dpr, postOptions) => {
      const pipeline = createEnginePostPipeline(renderer, scene, camera, dpr, postOptions);
      options?.onPostPipelineCreated?.(pipeline);
      return pipeline;
    },
    createOrbitControls: (camera: THREE.Camera, domElement?: HTMLElement): ViewControlsLike =>
      new OrbitControls(camera, domElement) as unknown as ViewControlsLike,
    readHumanRenderer,
    humanSuppression,
    createDetailedHumans: (onDisplay, onRestoreProcedural, onBindLighting, crowdDance) =>
      new DetailedHumans(onDisplay, onRestoreProcedural, onBindLighting, MAX_DETAILED_TEXTURE_BYTES, crowdDance),
    exportStageGlb,
    computeFrameLuminanceGrid,
    surfaceLighting: surfaceLightingRuntime,
    loadCaptureSession: () => import('../capture/captureSession'),
  };
}
