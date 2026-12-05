import * as THREE from 'three';
import { getCachedAsset } from '../data/assetCache';
import type { StageLayoutModel } from '../data/showFile';
import { modelScaledDimensions, modelWorldY } from '../data/stageModels';
import {
  MAX_TOTAL_USER_GLB_TEXTURE_BYTES,
  MAX_TOTAL_USER_GLB_TRIANGLES,
  MAX_USER_GLB_TEXTURE_DIM,
  MODEL_UNIT_SCALE,
  validateUserGlb,
} from '../data/userGlb';
import type { RigConfig } from '../types/show';

export type ModelBytesResolver = (digest: string) => Uint8Array | undefined | Promise<Uint8Array | undefined>;

export interface UserModelLoadStatus {
  generation: number;
  total: number;
  loading: number;
  loaded: number;
  placeholder: number;
  failed: number;
  settled: boolean;
}

interface CachedTemplate {
  digest: string;
  scene: THREE.Group;
  triangles: number;
  decodedTextureBytes: number;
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

type GltfLoaderCtor = typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;
let cachedLoaderPromise: Promise<InstanceType<GltfLoaderCtor>> | null = null;

async function getGltfLoader() {
  if (!cachedLoaderPromise) {
    cachedLoaderPromise = import('three/examples/jsm/loaders/GLTFLoader.js').then(mod => new mod.GLTFLoader());
  }
  return cachedLoaderPromise;
}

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
    if (renderable.material) {
      const mats = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
      for (const mat of mats) {
        if (!mat) continue;
        materials.add(mat);
        // Calibrate PBR materials so models read cleanly under theatrical stage lighting without an HDR env map.
        if (mat instanceof THREE.MeshStandardMaterial) {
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

  return { digest, scene: root, triangles, decodedTextureBytes, geometries, materials, textures, refCount: 0, disposed: false };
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

function buildPlaceholderVisual(model: StageLayoutModel): {
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
} {
  const dims = modelScaledDimensions(model);
  const group = new THREE.Group();
  group.name = `Missing model placeholder (${model.name})`;
  group.userData.placeholder = true;

  const boxGeo = new THREE.BoxGeometry(dims.width, dims.height, dims.depth);
  const fillMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.45,
    roughness: 0.7,
    metalness: 0.1,
    transparent: true,
    opacity: 0.28,
  });
  const fillMesh = new THREE.Mesh(boxGeo, fillMat);
  const centerX = ((model.bounds.min[0] + model.bounds.max[0]) / 2) * model.scale;
  const centerZ = ((model.bounds.min[2] + model.bounds.max[2]) / 2) * model.scale;
  const centerY = model.autoGround
    ? dims.height / 2
    : ((model.bounds.min[1] + model.bounds.max[1]) / 2) * model.scale;
  fillMesh.position.set(centerX, centerY, centerZ);
  group.add(fillMesh);

  const edgeGeo = new THREE.EdgesGeometry(boxGeo);
  const edgeMat = new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.85 });
  const edges = new THREE.LineSegments(edgeGeo, edgeMat);
  edges.position.copy(fillMesh.position);
  group.add(edges);

  return { group, geometries: [boxGeo, edgeGeo], materials: [fillMat, edgeMat] };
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
  private readonly templates = new Map<string, CachedTemplate>();
  private readonly inflightTemplates = new Map<string, Promise<CachedTemplate | null>>();
  private readonly pendingWaiters = new Map<string, number>();
  private syncGeneration = 0;
  private minAcceptedGeneration = 0;
  private nextLoadToken = 0;
  private disposed = false;
  private onChanged?: () => void;
  private readonly statusListeners = new Set<(status: UserModelLoadStatus) => void>();

  constructor(onChanged?: () => void) {
    this.group.name = 'Custom 3D models';
    this.onChanged = onChanged;
  }

  public getLoadStatus(): UserModelLoadStatus {
    let loading = 0;
    let loaded = 0;
    let placeholder = 0;
    let failed = 0;
    for (const entry of this.entries.values()) {
      if (entry.loading) loading++;
      if (entry.placeholder) placeholder++;
      else loaded++;
      if (entry.failed) failed++;
    }
    return {
      generation: this.syncGeneration,
      total: this.entries.size,
      loading,
      loaded,
      placeholder,
      failed,
      settled: loading === 0,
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

    // 1. Remove deleted models and release template refcounts.
    let removedAny = false;
    for (const [id, entry] of [...this.entries]) {
      if (!keepIds.has(id)) {
        this.detachEntry(entry);
        this.entries.delete(id);
        removedAny = true;
      }
    }

    const boundsEqual = (a: StageLayoutModel['bounds'], b: StageLayoutModel['bounds']) =>
      a.min[0] === b.min[0] && a.min[1] === b.min[1] && a.min[2] === b.min[2] &&
      a.max[0] === b.max[0] && a.max[1] === b.max[1] && a.max[2] === b.max[2];

    // 2. Update existing or mount placeholders/cached templates for new models.
    let attachedAny = false;
    for (const model of models) {
      const existing = this.entries.get(model.id);
      if (existing && existing.digest === model.assetSha256) {
        const prev = existing.spec;
        existing.spec = model;
        applyModelTransform(existing.root, rig, model);
        if (!existing.placeholder) {
          const inner = existing.root.children[0] as THREE.Group | undefined;
          if (inner) applyInnerMeshPlacement(inner, model);
        } else {
          // Retry placeholders when a cached template now fits budget or when the bytes resolver changed.
          const cached = this.templates.get(model.assetSha256);
          if (cached && !cached.disposed && this.canFitSceneBudget(cached)) {
            delete existing.root.userData.budgetExceeded;
            this.attachTemplateClone(existing, cached, model);
            attachedAny = true;
          } else {
            if (prev.scale !== model.scale || prev.autoGround !== model.autoGround || !boundsEqual(prev.bounds, model.bounds)) {
              this.rebuildPlaceholder(existing, model);
            }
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
      if (cached && !cached.disposed && this.canFitSceneBudget(cached)) {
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
        const placeholder = buildPlaceholderVisual(model);
        root.add(placeholder.group);
        const entry: ActiveModelEntry = {
          id: model.id,
          spec: model,
          root,
          digest: model.assetSha256,
          placeholder: true,
          loading: false,
          failed: Boolean(cached),
          loadToken: 0,
          ownedGeometries: placeholder.geometries,
          ownedMaterials: placeholder.materials,
        };
        this.entries.set(model.id, entry);
        if (!cached) {
          void this.loadModelAsync(entry, generation, resolveBytes);
        } else {
          // Template is loaded, but adding another full-mesh instance would exceed aggregate scene budgets.
          entry.root.userData.budgetExceeded = true;
        }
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
    if (this.templates.get(template.digest) === template) {
      this.templates.delete(template.digest);
    }
    disposeTemplate(template);
  }

  private rebuildPlaceholder(entry: ActiveModelEntry, model: StageLayoutModel) {
    this.disposeEntryOwned(entry);
    entry.root.clear();
    const placeholder = buildPlaceholderVisual(model);
    entry.root.add(placeholder.group);
    entry.ownedGeometries = placeholder.geometries;
    entry.ownedMaterials = placeholder.materials;
  }

  private attachTemplateClone(entry: ActiveModelEntry, template: CachedTemplate, model: StageLayoutModel) {
    this.disposeEntryOwned(entry);
    entry.root.clear();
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
      if (!this.canFitSceneBudget(template)) {
        current.root.userData.budgetExceeded = true;
        current.failed = true;
        return;
      }
      delete current.root.userData.budgetExceeded;
      this.attachTemplateClone(current, template, current.spec);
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

        // Re-validate untrusted GLB bytes before handing to Three.js GLTFLoader.
        const stats = validateUserGlb(bytes, 'm');

        const loader = await getGltfLoader();
        if (this.disposed) return null;

        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          loader.parse(buffer, '', resolve as (gltf: unknown) => void, reject);
        });
        if (this.disposed) {
          const temp = collectAndCalibrateTemplate(digest, gltf.scene, stats.triangles, stats.decodedTextureBytes);
          disposeTemplate(temp);
          return null;
        }
        const template = collectAndCalibrateTemplate(digest, gltf.scene, stats.triangles, stats.decodedTextureBytes);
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
    this.syncGeneration++;
    for (const entry of this.entries.values()) {
      entry.loading = false;
      this.detachEntry(entry);
    }
    this.entries.clear();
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
