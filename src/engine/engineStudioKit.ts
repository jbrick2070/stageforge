import type * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MAX_DETAILED_TEXTURE_BYTES, humanSuppression, readHumanRenderer } from '../data/detailedCrowdModels';
import { DetailedHumans } from './detailedHumans';
import { createEnginePostPipeline } from './enginePost';
import { BakedIldaClip } from './ildaRenderer';
import { ildaScanEnergyBudget } from './ildaScanEnergy';
import { computeFrameLuminanceGrid } from './renderProbe';
import { surfaceLightingRuntime } from './surfaceLighting';
import type { EnginePostPipelineLike, StageEngineRuntime, ViewControlsLike } from './engineRuntime';
import type { FixtureGearPreview } from './fixtureModels';
import type { GearModels } from './gearModels';
import { exportRoleOf, requiresExportRole } from './exportRole';
import type { RenderBatcher } from './renderBatcher';
import type { LaserUnitInstance } from './StageEngine';
import { resetDeckSheenMaterial } from './deckSheen';

export function collectLinkedMeshes(
  objects: ReadonlyMap<string, unknown>,
  organizationRoots: ReadonlyMap<THREE.Object3D, string>,
  linkedLegacyRoots: ReadonlyMap<THREE.Object3D, string>,
  scenicPieces: ReadonlyMap<string, { root: THREE.Object3D }>,
  modelRoots: ReadonlyMap<string, THREE.Object3D> | undefined,
  deckAssembly: THREE.Group | undefined,
  overheadDeck: THREE.Object3D | undefined,
  platformDeck: THREE.Group | undefined,
) {
  const keys = new Map<THREE.Mesh, string>();
  const collect = (root: THREE.Object3D, key: string) => {
    const add = (node: THREE.Object3D) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh && exportRoleOf(mesh) === 'stage') keys.set(mesh, key);
    };
    if (root === platformDeck) root.traverse(add);
    else root.traverseVisible(add);
  };
  for (const [root, key] of organizationRoots) {
    if (!root.visible || linkedLegacyRoots.has(root) || !objects.has(key)) continue;
    collect(root, key);
    // The authored box provides deck hits when the visible stairs and panelled top replace it.
    if (root === deckAssembly && overheadDeck && !overheadDeck.parent?.visible) collect(overheadDeck, key);
  }
  for (const [root, key] of linkedLegacyRoots) {
    if (objects.has(key)) collect(root, key);
  }
  for (const [id, piece] of scenicPieces) {
    if (objects.has('scenery:' + id)) collect(piece.root, 'scenery:' + id);
  }
  for (const [id, root] of modelRoots ?? []) {
    const key = 'model:' + id;
    if (!objects.has(key)) continue;
    root.traverseVisible(node => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) keys.set(mesh, key);
    });
  }
  // The live platform mesh merges neighbouring surfaces. The hit point resolves to a module.
  if (platformDeck) collect(platformDeck, 'platforms');
  const byObject = new Map<string, THREE.Mesh[]>();
  for (const [mesh, key] of keys) {
    const meshes = byObject.get(key);
    if (meshes) meshes.push(mesh);
    else byObject.set(key, [mesh]);
  }
  return { keys, objects: byObject };
}

export function showProceduralStage(material: THREE.MeshStandardMaterial,
  detail: typeof import('./stageDetail') | null | undefined, assembly: THREE.Group | undefined,
  rig: THREE.Group, batcher: RenderBatcher | undefined) {
  const restoreTrusses = detail?.showProceduralTrusses(rig, () => batcher?.rebuild(rig));
  const restoreDetail = detail?.showProceduralDeck(assembly, material);
  const restoreSky = detail?.hideFestivalHorizon(rig);
  const { roughnessMap, normalMap, roughness } = material;
  const normalScale = roughnessMap || normalMap ? material.normalScale.clone() : null;
  if (!normalScale && !restoreTrusses && !restoreSky) return restoreDetail;
  if (normalScale) resetDeckSheenMaterial(material);
  return () => {
    try {
      if (normalScale) {
        material.roughnessMap = roughnessMap;
        material.normalMap = normalMap;
        material.roughness = roughness;
        material.normalScale.copy(normalScale);
        material.needsUpdate = true;
      }
      restoreDetail?.();
    } finally {
      restoreSky?.();
      restoreTrusses?.();
    }
  };
}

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
        model = GearModels.studio(batcher, engine);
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
    showProcedural() { return model?.showProcedural(); },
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
    collectLinkedMeshes,
    showProceduralStage,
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
    computeFrameLuminanceGrid,
    surfaceLighting: surfaceLightingRuntime,
    ilda: { BakedIldaClip, ildaScanEnergyBudget },
    loadCaptureSession: () => import('../capture/captureSession'),
  };
}
