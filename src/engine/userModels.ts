import * as THREE from 'three';
import type { StageLayoutModel } from '../data/showFile';
import { modelScaledDimensions, modelWorldY, stageModelTemplateKey } from '../data/stageModelsCore';
import { withExportRole } from './exportRole';
import {
  MAX_TOTAL_USER_GLB_TEXTURE_BYTES,
  MAX_TOTAL_USER_GLB_TRIANGLES,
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
import type { CachedTemplate } from './userGlbTemplate';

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
  loadErrors?: Readonly<Record<string, string>>;
}

interface ActiveModelEntry {
  id: string;
  spec: StageLayoutModel;
  root: THREE.Group;
  key: string;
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

const PLACEHOLDER_LOCAL_POS = new THREE.Vector3();
const PLACEHOLDER_LOCAL_SCALE = new THREE.Vector3();
const PLACEHOLDER_IDENTITY_QUAT = new THREE.Quaternion();
const PLACEHOLDER_LOCAL_MAT = new THREE.Matrix4();
const PLACEHOLDER_WORLD_MAT = new THREE.Matrix4();

function setPlaceholderVectors(model: StageLayoutModel, pos: THREE.Vector3, scale: THREE.Vector3): void {
  const dims = modelScaledDimensions(model);
  pos.set(
    ((model.bounds.min[0] + model.bounds.max[0]) / 2) * model.scale,
    model.autoGround ? dims.height / 2 : ((model.bounds.min[1] + model.bounds.max[1]) / 2) * model.scale,
    ((model.bounds.min[2] + model.bounds.max[2]) / 2) * model.scale,
  );
  scale.set(Math.max(0.05, dims.width), Math.max(0.05, dims.height), Math.max(0.05, dims.depth));
}

function computePlaceholderMatrix(root: THREE.Group, model: StageLayoutModel, out: THREE.Matrix4): THREE.Matrix4 {
  setPlaceholderVectors(model, PLACEHOLDER_LOCAL_POS, PLACEHOLDER_LOCAL_SCALE);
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
  private readonly inflightTemplates = new Map<string, { promise: Promise<CachedTemplate | null>; controller: AbortController }>();
  private readonly pendingWaiters = new Map<string, number>();
  private loadErrors: Record<string, string> = {};
  private syncGeneration = 0;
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

  constructor(onChanged?: () => void, private readonly renderer?: THREE.WebGLRenderer) {
    this.group.name = 'Custom 3D models';
    this.onChanged = onChanged;
  }

  public setDeferMountForXrAdmission(defer: boolean): void {
    this.deferMountForXrAdmission = defer;
  }

  public syncPlaceholderVisibility(): void {
    this.rebuildPlaceholderBatch();
  }

  private applyPlaceholderProxyPose(proxy: THREE.Mesh, model: StageLayoutModel): void {
    proxy.name = `Missing model placeholder proxy (${model.name})`;
    setPlaceholderVectors(model, proxy.position, proxy.scale);
  }

  private syncPlaceholderProxy(root: THREE.Group, model: StageLayoutModel): void {
    const existing = root.children[0];
    if (existing instanceof THREE.Mesh && existing.userData.placeholder) {
      this.applyPlaceholderProxyPose(existing, model);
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
    const proxy = new THREE.Mesh(this.placeholderGeo, this.placeholderProxyMat);
    proxy.userData.placeholder = true;
    this.applyPlaceholderProxyPose(proxy, model);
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
      if (!entry || entry.spec.role === 'performer') continue;
      const tpl = this.templates.get(entry.key);
      const available = Boolean(tpl && !tpl.disposed && !entry.failed);
      candidates.push({
        id: entry.id,
        name: entry.spec.name,
        digest: entry.spec.assetSha256,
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
      if (!entry || entry.spec.role === 'performer') continue;
      const shouldAdmit = decision.entryAllowed && decision.admittedIds.has(id);
      const tpl = this.templates.get(entry.key);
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
      const tpl = this.templates.get(entry.key);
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
      loadErrors: { ...this.loadErrors },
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
    this.invalidateModelLoads();
    this.emitStatus();
    return this.getLoadStatus();
  }

  private invalidateModelLoads(): void {
    for (const { controller } of this.inflightTemplates.values()) controller.abort();
    this.inflightTemplates.clear();
    for (const entry of this.entries.values()) {
      if (entry.loading) {
        entry.loadToken = ++this.nextLoadToken;
        entry.loading = false;
        entry.failed = true;
      }
    }
  }

  public getRoots(): ReadonlyMap<string, THREE.Group> {
    const out = new Map<string, THREE.Group>();
    for (const [id, entry] of this.entries) out.set(id, entry.root);
    return out;
  }

  public hasXrCandidates(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.spec.role !== 'performer') return true;
    }
    return false;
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
    this.syncGeneration++;
    const resolverChanged = resolveBytes !== this.lastResolver;
    this.lastResolver = resolveBytes;
    if (resolverChanged) this.invalidateModelLoads();
    const keepKeys = new Map(models.map(m => [m.id, stageModelTemplateKey(m)]));
    const keys = new Set(keepKeys.values());
    for (const [key, request] of this.inflightTemplates) {
      if (keys.has(key)) continue;
      this.inflightTemplates.delete(key);
      request.controller.abort();
    }
    for (const key of Object.keys(this.loadErrors)) {
      if (!keys.has(key)) delete this.loadErrors[key];
    }
    this.orderedIds = models.map(m => m.id);

    // 1. Remove deleted models and release template refcounts.
    let removedAny = false;
    for (const [id, entry] of [...this.entries]) {
      if (keepKeys.get(id) !== entry.key) {
        this.detachEntry(entry);
        this.entries.delete(id);
        removedAny = true;
      }
    }

    // 2. Update existing or mount placeholders/cached templates for new models.
    let attachedAny = false;
    for (const model of models) {
      const key = stageModelTemplateKey(model);
      const existing = this.entries.get(model.id);
      if (existing) {
        existing.spec = model;
        applyModelTransform(existing.root, rig, model);
        if (!existing.placeholder) {
          const inner = existing.root.children[0] as THREE.Group | undefined;
          if (inner) applyInnerMeshPlacement(inner, model);
        } else {
          // Retry placeholders when a cached template now fits budget or when the bytes resolver changed.
          const cached = this.templates.get(key);
          const allowedNow = !this.deferMountForXrAdmission
            && (this.xrAdmittedIds === null || this.xrAdmittedIds.has(model.id));
          if (allowedNow && cached && !cached.disposed && this.canFitSceneBudget(cached)) {
            delete existing.root.userData.budgetExceeded;
            this.attachTemplateClone(existing, cached, model);
            attachedAny = true;
          } else {
            this.syncPlaceholderProxy(existing.root, model);
            if (!cached && !existing.loading && (resolverChanged || removedAny)) {
              void this.loadModelAsync(existing, resolveBytes);
            }
          }
        }
        continue;
      }

      const root = new THREE.Group();
      if (model.role) withExportRole(root, model.role);
      root.name = `${model.role === 'performer' ? 'Performer' : 'Custom model'} · ${model.name}`;
      root.userData.modelId = model.id;
      applyModelTransform(root, rig, model);
      this.group.add(root);

      const cached = this.templates.get(key);
      const allowedNow = !this.deferMountForXrAdmission
        && (this.xrAdmittedIds === null || this.xrAdmittedIds.has(model.id));
      if (allowedNow && cached && !cached.disposed && this.canFitSceneBudget(cached)) {
        const entry: ActiveModelEntry = {
          id: model.id,
          spec: model,
          root,
          key,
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
          key,
          placeholder: true,
          loading: false,
          failed: Boolean(cached && allowedNow),
          loadToken: 0,
          ownedGeometries: [],
          ownedMaterials: [],
        };
        this.entries.set(model.id, entry);
        if (!cached) {
          void this.loadModelAsync(entry, resolveBytes);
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
    for (const entry of this.entries.values()) {
      if (!entry.placeholder && entry.template) totalTriangles += entry.template.triangles;
    }
    return totalTriangles <= MAX_TOTAL_USER_GLB_TRIANGLES;
  }

  private maybeReleaseTemplate(template: CachedTemplate) {
    if (template.disposed || template.refCount > 0) return;
    if ((this.pendingWaiters.get(template.key) ?? 0) > 0) return;
    // Keep cached templates alive only while XR admission is pending or during temporary Editor-VR downgrades.
    if (this.deferMountForXrAdmission || this.xrAdmissionMode === 'editor-vr') {
      for (const entry of this.entries.values()) {
        if (entry.key === template.key) return;
      }
    }
    if (this.templates.get(template.key) === template) {
      this.templates.delete(template.key);
    }
    template.dispose();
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
    resolveBytes: ModelBytesResolver,
  ): Promise<void> {
    if (entry.loading) return;
    const token = ++this.nextLoadToken;
    entry.loadToken = token;
    entry.loading = true;
    entry.failed = false;
    const { key, spec } = entry;
    this.pendingWaiters.set(key, (this.pendingWaiters.get(key) ?? 0) + 1);
    let template: CachedTemplate | null = null;
    try {
      template = await this.loadTemplate(key, spec, resolveBytes);
      if (this.disposed || entry.loadToken !== token) return;
      const current = this.entries.get(entry.id);
      if (!current || current !== entry || !current.placeholder) {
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
      const remaining = (this.pendingWaiters.get(key) ?? 1) - 1;
      if (remaining > 0) this.pendingWaiters.set(key, remaining);
      else this.pendingWaiters.delete(key);
      if (template) this.maybeReleaseTemplate(template);
      this.emitStatus();
    }
  }

  private async loadTemplate(
    key: string,
    spec: StageLayoutModel,
    resolveBytes: ModelBytesResolver,
  ): Promise<CachedTemplate | null> {
    const existing = this.templates.get(key);
    if (existing) return existing;
    const inflight = this.inflightTemplates.get(key);
    if (inflight) return inflight.promise;
    const controller = new AbortController();

    const priority = () => this.orderedIds.findIndex(id => {
      const entry = this.entries.get(id);
      return entry?.key === key && entry.loading;
    });
    const isCurrent = () => !controller.signal.aborted && priority() >= 0;
    const remainingTextureBytes = () => {
      let remaining = MAX_TOTAL_USER_GLB_TEXTURE_BYTES;
      for (const template of this.templates.values()) remaining -= template.decodedTextureBytes;
      return remaining;
    };
    const promise: Promise<CachedTemplate | null> = import('../data/userGlbLoader').then(loader =>
      loader.queueUserGlbLoad(this, priority, async () => {
        if (!isCurrent()) return null;
        delete this.loadErrors[key];
        try {
          const template = await loader.loadUserGlbTemplate(
            spec.assetSha256, resolveBytes, controller.signal, remainingTextureBytes, this.renderer, spec.role,
          );
          if (!template) return null;
          if (!isCurrent()) {
            template.dispose();
            return null;
          }
          // A desktop template that cannot mount should free its texture allowance
          // before the next queued model checks available memory.
          if (!this.deferMountForXrAdmission && this.xrAdmissionMode === null && !this.canFitSceneBudget(template)) {
            for (const entry of this.entries.values()) {
              if (entry.key === key) entry.root.userData.budgetExceeded = true;
            }
            template.dispose();
            return null;
          }
          this.templates.set(key, template);
          return template;
        } catch (err) {
          if (isCurrent()) this.loadErrors[key] = (err as Error)?.message || 'Load failed';
          return null;
        }
      }),
    ).catch(err => {
      if (isCurrent()) this.loadErrors[key] = (err as Error)?.message || 'Load failed';
      return null;
    }).finally(() => {
      if (this.inflightTemplates.get(key)?.promise === promise) this.inflightTemplates.delete(key);
    });

    this.inflightTemplates.set(key, { promise, controller });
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
      template.dispose();
    }
    this.templates.clear();
    this.invalidateModelLoads();
    this.loadErrors = {};
    this.group.clear();
  }
}
