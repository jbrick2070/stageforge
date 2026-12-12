import * as THREE from 'three';
import { getCachedAsset } from '../data/assetCache';
import type { StageLayoutModel } from '../data/showFile';
import { modelScaledDimensions, modelWorldY } from '../data/stageModels';
import {
  MAX_TOTAL_USER_GLB_TEXTURE_BYTES,
  MAX_TOTAL_USER_GLB_TRIANGLES,
  MAX_USER_GLB_TEXTURE_DIM,
  MODEL_UNIT_SCALE,
} from '../data/userGlbConstants';
import {
  admitXrCustomModels,
  type XrAdmissionDecision,
  type XrAdmissionMode,
  type XrBaseVenueCost,
  type XrModelCandidate,
} from '../xr/xrAssetAdmission';
import type { RigConfig } from '../types/show';

export type ModelBytesResolver = (digest: string) => Uint8Array | undefined | Promise<Uint8Array | undefined>;

export interface UserModelLoadStatus {
  generation: number;
  total: number;
  loading: number;
  loaded: number;
  placeholder: number;
  failed: number;
  fallbackMaterials: number;
  settled: boolean;
  worldBoxes?: ReadonlyArray<readonly [number, number, number, number, number, number]>;
}

interface CachedTemplate {
  digest: string;
  scene: THREE.Group;
  drawCalls: number;
  triangles: number;
  renderedTriangles: number;
  decodedTextureBytes: number;
  fallbackMaterials: number;
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
  textures: Set<THREE.Texture>;
  refCount: number;
  disposed: boolean;
}

interface ActiveModelEntry {
  id: string;
  spec: StageLayoutModel;
  root: THREE.Group;
  digest: string;
  template?: CachedTemplate;
  placeholder: boolean;
  loading: boolean;
  failed: boolean;
  loadToken: number;
  /** Disposable resources owned exclusively by this instance (placeholder or cloned material wrappers). */
  ownedGeometries: THREE.BufferGeometry[];
  ownedMaterials: THREE.Material[];
}

const DEG_TO_RAD = Math.PI / 180;
const STATUS_BOX = new THREE.Box3();

function clampTextureDimension(texture: THREE.Texture): THREE.Texture {
  const image = texture.image as { width?: number; height?: number } | undefined;
  if (!image || typeof document === 'undefined') return texture;
  const w = image.width ?? 0;
  const h = image.height ?? 0;
  if (w <= MAX_USER_GLB_TEXTURE_DIM && h <= MAX_USER_GLB_TEXTURE_DIM) return texture;
  if (w <= 0 || h <= 0) return texture;
  const ratio = Math.min(MAX_USER_GLB_TEXTURE_DIM / w, MAX_USER_GLB_TEXTURE_DIM / h);
  const nw = Math.max(1, Math.round(w * ratio));
  const nh = Math.max(1, Math.round(h * ratio));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = nw;
    canvas.height = nh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return texture;
    ctx.drawImage(image as CanvasImageSource, 0, 0, nw, nh);
    texture.image = canvas;
    texture.needsUpdate = true;
  } catch {
    // Keep original if canvas draw fails.
  }
  return texture;
}

function collectAndCalibrateTemplate(
  digest: string,
  root: THREE.Group,
  triangles: number,
  decodedTextureBytes: number,
): CachedTemplate {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  let drawCalls = 0;
  let renderedTriangles = 0;

  // Strip embedded lights and cameras so untrusted GLBs (e.g. KHR_lights_punctual) never alter stage lighting.
  const stripNodes: THREE.Object3D[] = [];
  root.traverse(obj => {
    if ((obj as THREE.Light).isLight || (obj as THREE.Camera).isCamera) {
      stripNodes.push(obj);
      return;
    }
    const renderable = obj as THREE.Object3D & {
      geometry?: unknown;
      material?: THREE.Material | THREE.Material[];
    };
    if (renderable.geometry instanceof THREE.BufferGeometry) {
      if (renderable.geometry.getAttribute('position')) {
        renderable.geometry.computeBoundingBox();
        renderable.geometry.computeBoundingSphere();
      }
      geometries.add(renderable.geometry);
    }
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
    }
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      const mats = renderable.material
        ? (Array.isArray(renderable.material) ? renderable.material : [renderable.material])
        : [];
      const groupCount = renderable.geometry instanceof THREE.BufferGeometry && renderable.geometry.groups.length > 0
        ? renderable.geometry.groups.length
        : 1;
      let passMult = 1;
      for (const m of mats) {
        if (m && m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) {
          passMult = 2;
          break;
        }
      }
      drawCalls += groupCount * passMult;
      if (obj instanceof THREE.Mesh && renderable.geometry instanceof THREE.BufferGeometry) {
        const indexCount = renderable.geometry.index?.count ?? renderable.geometry.getAttribute('position')?.count ?? 0;
        renderedTriangles += Math.floor(indexCount / 3) * passMult;
      }
    }
    if (renderable.material) {
      const mats = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
      for (const mat of mats) {
        if (!mat) continue;
        materials.add(mat);
        // Calibrate PBR materials so models read cleanly under theatrical stage lighting without an HDR env map.
        // Skip calibration on StageForge diagnostic fallback materials so their high-contrast amber appearance stays exact.
        const isFallback = Boolean((mat.userData as { fallbackMaterial?: boolean } | undefined)?.fallbackMaterial);
        if (mat instanceof THREE.MeshStandardMaterial && !isFallback) {
          if (mat.metalness > 0.75) mat.metalness = 0.75;
          if (mat.roughness < 0.25) mat.roughness = 0.25;
          if (!mat.emissiveMap && mat.emissive.getHex() === 0x000000) {
            mat.emissive.setHex(0x141a24);
            mat.emissiveIntensity = 0.35;
          }
        }
        // Walk EVERY enumerable Texture property (covers clearcoat, sheen, transmission, lightMap, displacementMap, etc.).
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture) {
            clampTextureDimension(value);
            textures.add(value);
          }
        }
      }
    }
  });
  for (const node of stripNodes) node.removeFromParent();

  let fallbackMaterials = 0;
  for (const mat of materials) {
    if ((mat.userData as { fallbackMaterial?: boolean } | undefined)?.fallbackMaterial) {
      fallbackMaterials++;
    }
  }

  return {
    digest,
    scene: root,
    drawCalls: Math.max(1, drawCalls),
    triangles,
    renderedTriangles: Math.max(triangles, renderedTriangles),
    decodedTextureBytes,
    fallbackMaterials,
    geometries,
    materials,
    textures,
    refCount: 0,
    disposed: false,
  };
}

function disposeTemplate(template: CachedTemplate) {
  if (template.disposed) return;
  template.disposed = true;
  for (const tex of template.textures) {
    const img = tex.image as { close?: () => void } | undefined;
    if (img && typeof img.close === 'function') {
      try { img.close(); } catch { /* ignore already-closed ImageBitmap */ }
    }
    tex.dispose();
  }
  for (const mat of template.materials) mat.dispose();
  for (const geo of template.geometries) geo.dispose();
  template.textures.clear();
  template.materials.clear();
  template.geometries.clear();
}

const PLACEHOLDER_LOCAL_POS = new THREE.Vector3();
const PLACEHOLDER_LOCAL_SCALE = new THREE.Vector3();
const PLACEHOLDER_IDENTITY_QUAT = new THREE.Quaternion();
const PLACEHOLDER_LOCAL_MAT = new THREE.Matrix4();
const PLACEHOLDER_WORLD_MAT = new THREE.Matrix4();

function computePlaceholderMatrix(root: THREE.Group, model: StageLayoutModel, out: THREE.Matrix4): THREE.Matrix4 {
  const dims = modelScaledDimensions(model);
  const centerX = ((model.bounds.min[0] + model.bounds.max[0]) / 2) * model.scale;
  const centerZ = ((model.bounds.min[2] + model.bounds.max[2]) / 2) * model.scale;
  const centerY = model.autoGround
    ? dims.height / 2
    : ((model.bounds.min[1] + model.bounds.max[1]) / 2) * model.scale;
  PLACEHOLDER_LOCAL_POS.set(centerX, centerY, centerZ);
  PLACEHOLDER_LOCAL_SCALE.set(
    Math.max(0.05, dims.width),
    Math.max(0.05, dims.height),
    Math.max(0.05, dims.depth),
  );
  PLACEHOLDER_LOCAL_MAT.compose(PLACEHOLDER_LOCAL_POS, PLACEHOLDER_IDENTITY_QUAT, PLACEHOLDER_LOCAL_SCALE);
  root.updateMatrix();
  return out.multiplyMatrices(root.matrix, PLACEHOLDER_LOCAL_MAT);
}

function applyModelTransform(root: THREE.Group, rig: RigConfig, model: StageLayoutModel) {
  root.position.set(model.x, modelWorldY(rig, model), model.z);
  root.rotation.order = 'YXZ';
  root.rotation.set(model.pitch * DEG_TO_RAD, model.yaw * DEG_TO_RAD, model.roll * DEG_TO_RAD);
  root.updateMatrixWorld(true);
}

function applyInnerMeshPlacement(inner: THREE.Group, model: StageLayoutModel) {
  const factor = MODEL_UNIT_SCALE[model.sourceUnit] * model.scale;
  inner.scale.setScalar(factor);
  if (model.autoGround) {
    // bounds.min[1] is already in metres after sourceUnit, so shift by -minY * scale.
    inner.position.set(0, -model.bounds.min[1] * model.scale, 0);
  } else {
    inner.position.set(0, 0, 0);
  }
}

/**
 * Manages user-imported custom GLB models outside `rigGroup`, diff-synced by model UUID,
 * with per-digest template caching, generation-guarded async loading, and full GPU disposal.
 */
export class UserModelManager {
  public readonly group = new THREE.Group();
  private readonly entries = new Map<string, ActiveModelEntry>();
  private orderedIds: string[] = [];
  private readonly templates = new Map<string, CachedTemplate>();
  private readonly inflightTemplates = new Map<string, Promise<CachedTemplate | null>>();
  private readonly pendingWaiters = new Map<string, number>();
  private syncGeneration = 0;
  private minAcceptedGeneration = 0;
  private nextLoadToken = 0;
  private disposed = false;
  private deferMountForXrAdmission = false;
  private xrAdmissionMode: XrAdmissionMode | null = null;
  private xrAdmittedIds: Set<string> | null = null;
  private placeholderBatch: THREE.InstancedMesh | null = null;
  private placeholderBatchCapacity = 0;
  private placeholderGeo: THREE.BoxGeometry | null = null;
  private placeholderMat: THREE.MeshStandardMaterial | null = null;
  private placeholderProxyMat: THREE.MeshBasicMaterial | null = null;
  private onChanged?: () => void;
  private readonly statusListeners = new Set<(status: UserModelLoadStatus) => void>();

  constructor(onChanged?: () => void) {
    this.group.name = 'Custom 3D models';
    this.onChanged = onChanged;
  }

  public setDeferMountForXrAdmission(defer: boolean): void {
    this.deferMountForXrAdmission = defer;
  }

  public syncPlaceholderVisibility(): void {
    this.rebuildPlaceholderBatch();
  }

  private syncPlaceholderProxy(root: THREE.Group, model: StageLayoutModel): void {
    const dims = modelScaledDimensions(model);
    const centerX = ((model.bounds.min[0] + model.bounds.max[0]) / 2) * model.scale;
    const centerZ = ((model.bounds.min[2] + model.bounds.max[2]) / 2) * model.scale;
    const centerY = model.autoGround
      ? dims.height / 2
      : ((model.bounds.min[1] + model.bounds.max[1]) / 2) * model.scale;
    const existing = root.children[0];
    if (existing instanceof THREE.Mesh && existing.userData.placeholder) {
      existing.name = `Missing model placeholder proxy (${model.name})`;
      existing.position.set(centerX, centerY, centerZ);
      existing.scale.set(
        Math.max(0.05, dims.width),
        Math.max(0.05, dims.height),
        Math.max(0.05, dims.depth),
      );
      return;
    }
    root.clear();
    this.attachPlaceholderProxy(root, model);
  }

  private attachPlaceholderProxy(root: THREE.Group, model: StageLayoutModel): void {
    if (!this.placeholderGeo) {
      this.placeholderGeo = new THREE.BoxGeometry(1, 1, 1);
    }
    if (!this.placeholderProxyMat) {
      // Three.js skips rendering materials with visible === false (0 draw calls / 0 GPU upload),
      // while preserving exact Raycaster picking, Box3 bounds, and Studio transform gizmo previews.
      this.placeholderProxyMat = new THREE.MeshBasicMaterial({ visible: false });
    }
    const dims = modelScaledDimensions(model);
    const centerX = ((model.bounds.min[0] + model.bounds.max[0]) / 2) * model.scale;
    const centerZ = ((model.bounds.min[2] + model.bounds.max[2]) / 2) * model.scale;
    const centerY = model.autoGround
      ? dims.height / 2
      : ((model.bounds.min[1] + model.bounds.max[1]) / 2) * model.scale;
    const proxy = new THREE.Mesh(this.placeholderGeo, this.placeholderProxyMat);
    proxy.name = `Missing model placeholder proxy (${model.name})`;
    proxy.userData.placeholder = true;
    proxy.position.set(centerX, centerY, centerZ);
    proxy.scale.set(
      Math.max(0.05, dims.width),
      Math.max(0.05, dims.height),
      Math.max(0.05, dims.depth),
    );
    proxy.castShadow = false;
    proxy.receiveShadow = false;
    root.add(proxy);
  }

  private ensurePlaceholderBatch(required: number): THREE.InstancedMesh {
    if (this.placeholderBatch && this.placeholderBatchCapacity >= required) {
      return this.placeholderBatch;
    }
    if (this.placeholderBatch) {
      this.group.remove(this.placeholderBatch);
      this.placeholderBatch.dispose();
      this.placeholderBatch = null;
    }
    if (!this.placeholderGeo) {
      this.placeholderGeo = new THREE.BoxGeometry(1, 1, 1);
    }
    if (!this.placeholderMat) {
      this.placeholderMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.45,
        roughness: 0.7,
        metalness: 0.1,
        transparent: true,
        opacity: 0.32,
      });
    }
    const capacity = Math.max(4, required);
    const mesh = new THREE.InstancedMesh(this.placeholderGeo, this.placeholderMat, capacity);
    mesh.name = 'Custom model placeholders (instanced batch)';
    mesh.userData.placeholder = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.group.add(mesh);
    this.placeholderBatch = mesh;
    this.placeholderBatchCapacity = capacity;
    return mesh;
  }

  private rebuildPlaceholderBatch(): void {
    const visiblePlaceholders: ActiveModelEntry[] = [];
    for (const id of this.orderedIds) {
      const entry = this.entries.get(id);
      if (entry && entry.placeholder && entry.root.visible) {
        visiblePlaceholders.push(entry);
      }
    }
    if (visiblePlaceholders.length === 0) {
      if (this.placeholderBatch) {
        this.placeholderBatch.count = 0;
        this.placeholderBatch.visible = false;
      }
      return;
    }
    const mesh = this.ensurePlaceholderBatch(visiblePlaceholders.length);
    mesh.visible = true;
    mesh.count = visiblePlaceholders.length;
    for (let i = 0; i < visiblePlaceholders.length; i++) {
      const entry = visiblePlaceholders[i];
      computePlaceholderMatrix(entry.root, entry.spec, PLACEHOLDER_WORLD_MAT);
      mesh.setMatrixAt(i, PLACEHOLDER_WORLD_MAT);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Deterministically evaluate custom models in `stage.models` order against VR frame budgets.
   * Admitted models mount full GLB meshes; rejected/unavailable models share the 1-draw placeholder batch.
   */
  public applyXrAdmission(mode: XrAdmissionMode, base: XrBaseVenueCost): XrAdmissionDecision {
    const candidates: XrModelCandidate[] = [];
    for (const id of this.orderedIds) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      const tpl = this.templates.get(entry.digest);
      const available = Boolean(tpl && !tpl.disposed && !entry.failed);
      candidates.push({
        id: entry.id,
        name: entry.spec.name,
        digest: entry.digest,
        calls: available ? tpl!.drawCalls : 0,
        triangles: available ? tpl!.renderedTriangles : 0,
        available,
      });
    }
    const decision = admitXrCustomModels(mode, base, candidates);
    this.deferMountForXrAdmission = false;
    this.xrAdmissionMode = mode;
    this.xrAdmittedIds = decision.admittedIds;

    let changed = false;
    for (const id of this.orderedIds) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      const shouldAdmit = decision.entryAllowed && decision.admittedIds.has(id);
      const tpl = this.templates.get(entry.digest);
      if (shouldAdmit && tpl && !tpl.disposed) {
        delete entry.root.userData.budgetExceeded;
        if (entry.placeholder || entry.template !== tpl) {
          this.detachTemplateOnly(entry);
          this.attachTemplateClone(entry, tpl, entry.spec);
          changed = true;
        }
      } else {
        const wasFull = !entry.placeholder;
        this.downgradeEntryToPlaceholder(entry, Boolean(tpl && !tpl.disposed));
        if (wasFull) changed = true;
      }
    }
    this.rebuildPlaceholderBatch();
    for (const tpl of [...this.templates.values()]) {
      this.maybeReleaseTemplate(tpl);
    }
    if (changed) this.onChanged?.();
    this.emitStatus();
    return decision;
  }

  /** Release any XR admission downgrades (e.g. when returning from Editor-VR to desktop Studio). */
  public clearXrAdmission(): void {
    if (this.xrAdmittedIds === null && this.xrAdmissionMode === null) return;
    this.xrAdmissionMode = null;
    this.xrAdmittedIds = null;
    let changed = false;
    for (const id of this.orderedIds) {
      const entry = this.entries.get(id);
      if (!entry || !entry.placeholder) continue;
      const tpl = this.templates.get(entry.digest);
      if (tpl && !tpl.disposed && this.canFitSceneBudget(tpl)) {
        delete entry.root.userData.budgetExceeded;
        this.attachTemplateClone(entry, tpl, entry.spec);
        changed = true;
      }
    }
    this.rebuildPlaceholderBatch();
    for (const tpl of [...this.templates.values()]) {
      this.maybeReleaseTemplate(tpl);
    }
    if (changed) this.onChanged?.();
    this.emitStatus();
  }

  public getLoadStatus(): UserModelLoadStatus {
    let loading = 0;
    let loaded = 0;
    let placeholder = 0;
    let failed = 0;
    let fallbackMaterials = 0;
    const worldBoxes: Array<[number, number, number, number, number, number]> = [];
    for (const entry of this.entries.values()) {
      if (entry.loading) loading++;
      if (entry.placeholder) placeholder++;
      else {
        loaded++;
        fallbackMaterials += entry.template?.fallbackMaterials ?? 0;
        entry.root.updateMatrixWorld(true);
        STATUS_BOX.setFromObject(entry.root);
        if (!STATUS_BOX.isEmpty()) {
          worldBoxes.push([
            STATUS_BOX.min.x, STATUS_BOX.min.y, STATUS_BOX.min.z,
            STATUS_BOX.max.x, STATUS_BOX.max.y, STATUS_BOX.max.z,
          ]);
        }
      }
      if (entry.failed) failed++;
    }
    return {
      generation: this.syncGeneration,
      total: this.entries.size,
      loading,
      loaded,
      placeholder,
      failed,
      fallbackMaterials,
      settled: loading === 0,
      worldBoxes,
    };
  }

  public onStatusChange(listener: (status: UserModelLoadStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(): void {
    if (this.statusListeners.size === 0) return;
    const snapshot = this.getLoadStatus();
    for (const listener of [...this.statusListeners]) {
      listener(snapshot);
    }
  }

  public waitForModelsSettled(signal?: AbortSignal): Promise<UserModelLoadStatus> {
    const initial = this.getLoadStatus();
    if (this.disposed || initial.settled || signal?.aborted) {
      return Promise.resolve(initial);
    }
    return new Promise((resolve) => {
      const cleanup = () => {
        unsubscribe();
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        resolve(this.getLoadStatus());
      };
      const unsubscribe = this.onStatusChange((status) => {
        if (this.disposed || status.settled) {
          cleanup();
          resolve(status);
        }
      });
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Cancel/invalidate any currently in-flight model loads for the current generation,
   * leaving those entries on their bounding placeholders so late decodes cannot mutate the scene.
   */
  public abortPendingLoads(): UserModelLoadStatus {
    this.minAcceptedGeneration = this.syncGeneration + 1;
    for (const entry of this.entries.values()) {
      if (entry.loading) {
        entry.loadToken = ++this.nextLoadToken;
        entry.loading = false;
        entry.failed = true;
      }
    }
    this.emitStatus();
    return this.getLoadStatus();
  }

  public getRoots(): ReadonlyMap<string, THREE.Group> {
    const out = new Map<string, THREE.Group>();
    for (const [id, entry] of this.entries) out.set(id, entry.root);
    return out;
  }

  public getEntryCount(): number {
    return this.entries.size;
  }

  public getCachedTemplateCount(): number {
    return this.templates.size;
  }

  private lastResolver?: ModelBytesResolver;

  /**
   * Diff-sync the placed `stage.layout.models` array against live Three.js children.
   * Existing models with the same digest update transforms synchronously without re-parsing!
   */
  public sync(
    rig: RigConfig,
    models: readonly StageLayoutModel[],
    resolveBytes: ModelBytesResolver,
  ): void {
    if (this.disposed) return;
    const generation = ++this.syncGeneration;
    const resolverChanged = resolveBytes !== this.lastResolver;
    this.lastResolver = resolveBytes;
    const keepIds = new Set(models.map(m => m.id));
    this.orderedIds = models.map(m => m.id);

    // 1. Remove deleted models and release template refcounts.
    let removedAny = false;
    for (const [id, entry] of [...this.entries]) {
      if (!keepIds.has(id)) {
        this.detachEntry(entry);
        this.entries.delete(id);
        removedAny = true;
      }
    }

    // 2. Update existing or mount placeholders/cached templates for new models.
    let attachedAny = false;
    for (const model of models) {
      const existing = this.entries.get(model.id);
      if (existing && existing.digest === model.assetSha256) {
        existing.spec = model;
        applyModelTransform(existing.root, rig, model);
        if (!existing.placeholder) {
          const inner = existing.root.children[0] as THREE.Group | undefined;
          if (inner) applyInnerMeshPlacement(inner, model);
        } else {
          // Retry placeholders when a cached template now fits budget or when the bytes resolver changed.
          const cached = this.templates.get(model.assetSha256);
          const allowedNow = !this.deferMountForXrAdmission
            && (this.xrAdmittedIds === null || this.xrAdmittedIds.has(model.id));
          if (allowedNow && cached && !cached.disposed && this.canFitSceneBudget(cached)) {
            delete existing.root.userData.budgetExceeded;
            this.attachTemplateClone(existing, cached, model);
            attachedAny = true;
          } else {
            this.syncPlaceholderProxy(existing.root, model);
            if (!cached && !existing.loading && (resolverChanged || removedAny)) {
              void this.loadModelAsync(existing, generation, resolveBytes);
            }
          }
        }
        continue;
      }

      if (existing) {
        this.detachEntry(existing);
        this.entries.delete(model.id);
      }

      const root = new THREE.Group();
      root.name = `Custom model · ${model.name}`;
      root.userData.modelId = model.id;
      applyModelTransform(root, rig, model);
      this.group.add(root);

      const cached = this.templates.get(model.assetSha256);
      const allowedNow = !this.deferMountForXrAdmission
        && (this.xrAdmittedIds === null || this.xrAdmittedIds.has(model.id));
      if (allowedNow && cached && !cached.disposed && this.canFitSceneBudget(cached)) {
        const entry: ActiveModelEntry = {
          id: model.id,
          spec: model,
          root,
          digest: model.assetSha256,
          template: cached,
          placeholder: false,
          loading: false,
          failed: false,
          loadToken: 0,
          ownedGeometries: [],
          ownedMaterials: [],
        };
        this.attachTemplateClone(entry, cached, model);
        this.entries.set(model.id, entry);
      } else {
        root.userData.placeholder = true;
        this.attachPlaceholderProxy(root, model);
        const entry: ActiveModelEntry = {
          id: model.id,
          spec: model,
          root,
          digest: model.assetSha256,
          placeholder: true,
          loading: false,
          failed: Boolean(cached && allowedNow),
          loadToken: 0,
          ownedGeometries: [],
          ownedMaterials: [],
        };
        this.entries.set(model.id, entry);
        if (!cached) {
          void this.loadModelAsync(entry, generation, resolveBytes);
        } else if (allowedNow) {
          // Template is loaded, but adding another full-mesh instance would exceed aggregate scene budgets.
          entry.root.userData.budgetExceeded = true;
        }
      }
    }

    this.rebuildPlaceholderBatch();
    if (removedAny) {
      for (const tpl of [...this.templates.values()]) {
        this.maybeReleaseTemplate(tpl);
      }
    }
    if (removedAny || attachedAny) this.onChanged?.();
    this.emitStatus();
  }

  private canFitSceneBudget(candidate: CachedTemplate): boolean {
    let totalTriangles = candidate.triangles;
    const activeDigests = new Set<string>();
    let totalTextureBytes = 0;
    for (const entry of this.entries.values()) {
      if (entry.placeholder || !entry.template) continue;
      totalTriangles += entry.template.triangles;
      if (!activeDigests.has(entry.template.digest)) {
        activeDigests.add(entry.template.digest);
        totalTextureBytes += entry.template.decodedTextureBytes;
      }
    }
    if (!activeDigests.has(candidate.digest)) {
      totalTextureBytes += candidate.decodedTextureBytes;
    }
    return totalTriangles <= MAX_TOTAL_USER_GLB_TRIANGLES && totalTextureBytes <= MAX_TOTAL_USER_GLB_TEXTURE_BYTES;
  }

  private maybeReleaseTemplate(template: CachedTemplate) {
    if (template.disposed || template.refCount > 0) return;
    if ((this.pendingWaiters.get(template.digest) ?? 0) > 0) return;
    // Keep cached templates alive only while XR admission is pending or during temporary Editor-VR downgrades.
    if (this.deferMountForXrAdmission || this.xrAdmissionMode === 'editor-vr') {
      for (const entry of this.entries.values()) {
        if (entry.digest === template.digest) return;
      }
    }
    if (this.templates.get(template.digest) === template) {
      this.templates.delete(template.digest);
    }
    disposeTemplate(template);
  }

  private detachTemplateOnly(entry: ActiveModelEntry) {
    this.disposeEntryOwned(entry);
    entry.root.clear();
    if (entry.template) {
      const tpl = entry.template;
      entry.template = undefined;
      tpl.refCount = Math.max(0, tpl.refCount - 1);
      this.maybeReleaseTemplate(tpl);
    }
  }

  private downgradeEntryToPlaceholder(entry: ActiveModelEntry, budgetExceeded: boolean) {
    this.detachTemplateOnly(entry);
    entry.placeholder = true;
    entry.root.userData.placeholder = true;
    this.attachPlaceholderProxy(entry.root, entry.spec);
    if (budgetExceeded) entry.root.userData.budgetExceeded = true;
    else delete entry.root.userData.budgetExceeded;
  }

  private attachTemplateClone(entry: ActiveModelEntry, template: CachedTemplate, model: StageLayoutModel) {
    this.disposeEntryOwned(entry);
    entry.root.clear();
    delete entry.root.userData.placeholder;
    const inner = template.scene.clone(true);
    applyInnerMeshPlacement(inner, model);
    entry.root.add(inner);
    entry.template = template;
    entry.placeholder = false;
    entry.failed = false;
    template.refCount++;
  }

  private async loadModelAsync(
    entry: ActiveModelEntry,
    generation: number,
    resolveBytes: ModelBytesResolver,
  ): Promise<void> {
    if (entry.loading) return;
    const token = ++this.nextLoadToken;
    entry.loadToken = token;
    entry.loading = true;
    entry.failed = false;
    const digest = entry.digest;
    this.pendingWaiters.set(digest, (this.pendingWaiters.get(digest) ?? 0) + 1);
    let template: CachedTemplate | null = null;
    try {
      template = await this.loadTemplate(digest, resolveBytes);
      if (this.disposed || entry.loadToken !== token) return;
      const current = this.entries.get(entry.id);
      if (!current || current !== entry || !current.placeholder || current.digest !== digest) {
        return;
      }
      if (generation < this.minAcceptedGeneration) {
        current.failed = true;
        return;
      }
      if (!template || template.disposed) {
        current.failed = true;
        return;
      }
      if (this.deferMountForXrAdmission) {
        // Hold loaded template in cache until deterministic stage.models-order XR admission runs.
        current.failed = false;
        return;
      }
      if (this.xrAdmittedIds !== null && !this.xrAdmittedIds.has(current.id)) {
        current.root.userData.budgetExceeded = true;
        return;
      }
      if (!this.canFitSceneBudget(template)) {
        current.root.userData.budgetExceeded = true;
        current.failed = true;
        return;
      }
      delete current.root.userData.budgetExceeded;
      this.attachTemplateClone(current, template, current.spec);
      this.rebuildPlaceholderBatch();
      this.onChanged?.();
    } finally {
      if (entry.loadToken === token) {
        entry.loading = false;
      }
      const remaining = (this.pendingWaiters.get(digest) ?? 1) - 1;
      if (remaining > 0) this.pendingWaiters.set(digest, remaining);
      else this.pendingWaiters.delete(digest);
      if (template) this.maybeReleaseTemplate(template);
      this.emitStatus();
    }
  }

  private async loadTemplate(
    digest: string,
    resolveBytes: ModelBytesResolver,
  ): Promise<CachedTemplate | null> {
    const existing = this.templates.get(digest);
    if (existing) return existing;
    const inflight = this.inflightTemplates.get(digest);
    if (inflight) return inflight;

    const promise = (async (): Promise<CachedTemplate | null> => {
      try {
        let bytes = await resolveBytes(digest);
        if (!bytes) {
          const cached = await getCachedAsset(digest);
          bytes = cached?.bytes;
        }
        if (!bytes || this.disposed) return null;

        const { loadValidatedUserGlb } = await import('../data/userGlbLoader');
        if (this.disposed) return null;
        const { stats, scene } = await loadValidatedUserGlb(bytes);
        if (this.disposed) {
          disposeTemplate(collectAndCalibrateTemplate(digest, scene, stats.triangles, stats.decodedTextureBytes));
          return null;
        }
        const template = collectAndCalibrateTemplate(digest, scene, stats.triangles, stats.decodedTextureBytes);
        this.templates.set(digest, template);
        return template;
      } catch {
        return null;
      } finally {
        this.inflightTemplates.delete(digest);
      }
    })();

    this.inflightTemplates.set(digest, promise);
    return promise;
  }

  private disposeEntryOwned(entry: ActiveModelEntry) {
    for (const mat of entry.ownedMaterials) mat.dispose();
    for (const geo of entry.ownedGeometries) geo.dispose();
    entry.ownedMaterials = [];
    entry.ownedGeometries = [];
  }

  private detachEntry(entry: ActiveModelEntry) {
    this.disposeEntryOwned(entry);
    entry.root.clear();
    entry.root.removeFromParent();
    if (entry.template) {
      const tpl = entry.template;
      entry.template = undefined;
      tpl.refCount = Math.max(0, tpl.refCount - 1);
      this.maybeReleaseTemplate(tpl);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.deferMountForXrAdmission = false;
    this.xrAdmissionMode = null;
    this.xrAdmittedIds = null;
    this.syncGeneration++;
    for (const entry of this.entries.values()) {
      entry.loading = false;
      this.detachEntry(entry);
    }
    this.entries.clear();
    this.orderedIds = [];
    if (this.placeholderBatch) {
      this.group.remove(this.placeholderBatch);
      this.placeholderBatch.dispose();
      this.placeholderBatch = null;
      this.placeholderBatchCapacity = 0;
    }
    this.placeholderGeo?.dispose();
    this.placeholderGeo = null;
    this.placeholderMat?.dispose();
    this.placeholderMat = null;
    this.placeholderProxyMat?.dispose();
    this.placeholderProxyMat = null;
    this.emitStatus();
    this.statusListeners.clear();
    for (const template of this.templates.values()) {
      disposeTemplate(template);
    }
    this.templates.clear();
    this.inflightTemplates.clear();
    this.group.clear();
  }
}
