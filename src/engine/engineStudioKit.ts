import type * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MAX_DETAILED_TEXTURE_BYTES, humanSuppression, readHumanRenderer } from '../data/detailedCrowdModels';
import { DetailedHumans } from './detailedHumans';
import { createEnginePostPipeline } from './enginePost';
import { exportStageGlb } from './stageGlb';
import { computeFrameLuminanceGrid } from './renderProbe';
import { surfaceLightingRuntime } from './surfaceLighting';
import type { EnginePostPipelineLike, StageEngineRuntime, ViewControlsLike } from './engineRuntime';
import type { FixtureGearPreview } from './fixtureModels';
import type { GearModels } from './gearModels';
import { exportRoleOf, requiresExportRole } from './exportRole';
import type { RenderBatcher } from './renderBatcher';
import type { LaserUnitInstance } from './StageEngine';

export function laserPreviewColors(units: readonly LaserUnitInstance[]) {
  return units.map(unit => ({
    color: unit.sheetMat.uniforms.uColorA.value.toArray() as number[],
    intensity: Number(unit.sheetMat.uniforms.uIntensity.value),
    beamCount: Number(unit.sheetMat.uniforms.uBeamCount.value),
    pitch: unit.root.rotation.x,
    visible: unit.sheetMesh.visible || unit.coneMesh.visible,
  }));
}

export function hangDiagnostics(root: THREE.Object3D) {
  const out: Array<{ name: string; position: [number, number, number]; cabinets: number; yaw: number; tilt: number; splay: number }> = [];
  root.traverse(object => {
    if (object.userData.kind !== 'lineArray') return;
    out.push({
      name: object.name,
      position: object.position.toArray(),
      cabinets: Number(object.userData.cabinets ?? 0),
      yaw: Number(object.userData.yaw ?? 0),
      tilt: Number(object.userData.tilt ?? 0),
      splay: Number(object.userData.splay ?? 0),
    });
  });
  return out;
}

export function missingExportRoles(root: THREE.Object3D) {
  const missing: string[] = [];
  root.traverse(object => {
    if (requiresExportRole(object) && !exportRoleOf(object)) missing.push(object.name || object.type);
  });
  return missing;
}

export function createGearPreview(
  batcher: RenderBatcher, engine: object,
): FixtureGearPreview {
  const { rigGroup: root } = engine as { rigGroup: THREE.Group };
  const updateBatches = (change: () => void) => {
    batcher.clear();
    change();
    batcher.rebuild(root);
  };
  let loading = false;
  let offline = false;
  let model: GearModels | undefined;
  let targets: Parameters<FixtureGearPreview['setTargets']>[0] | undefined;
  const sync = () => {
    if (offline || !targets) return;
    if (model) model.setFixtures(targets);
    else if (!loading) {
      loading = true;
      import('./gearModels').then(({ GearModels }) => {
        if (offline || !targets) return;
        model = GearModels.studio(updateBatches, engine);
        model.setFixtures(targets);
      }).catch(() => {
        // Keep the procedural housing if the optional chunk is unavailable.
      }).finally(() => { loading = false; });
    }
  };
  const release = (restoreBatches: boolean) => {
    model?.dispose(restoreBatches);
    model = undefined;
  };
  return {
    get housingCount() { return model?.housingCount ?? 0; },
    setTargets(fixtures) {
      targets = fixtures;
      sync();
    },
    clearTargets() {
      targets = undefined;
      model?.clearTargets();
    },
    suspend() {
      targets = undefined;
      release(true);
    },
    beginOfflineSuspend() {
      offline = true;
      release(true);
    },
    endOfflineSuspend() {
      offline = false;
      sync();
    },
    dispose() {
      targets = undefined;
      release(false);
    },
  };
}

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
    createGearPreview,
    hangDiagnostics,
    missingExportRoles,
    laserPreviewColors,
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
