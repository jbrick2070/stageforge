import * as THREE from 'three';

/** Reserved Three.js layer for Wave E Cinematic FX pass (Pass D). */
export const FX_LAYER = 30;
export const FX_LAYER_MASK = (1 << FX_LAYER) >>> 0;
export const OPAQUE_LAYER_MASK = 1;
/** Must match `BATCH_HIDDEN_LAYER` (`31`) in `renderBatcher.ts` (asserted in unit tests; kept decoupled to avoid chunk splits). */
export const FX_BATCH_HIDDEN_LAYER = 31;
export const BATCH_HIDDEN_MASK = (1 << FX_BATCH_HIDDEN_LAYER) >>> 0;
/** Must match `VOLUMETRIC_BEAM_VARIANT` in `beamProxy.ts` (asserted in unit tests). */
export const FX_VOLUMETRIC_BEAM_VARIANT = 'volumetricBeam';

const REFRESH_THROTTLE_MS = 500;

export function belongsToScene(object: THREE.Object3D, scene: THREE.Scene): boolean {
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (parent === scene) return true;
  }
  return false;
}

/**
 * Returns `true` when `material` belongs in the Cinematic FX pass (Pass D) rather than the
 * opaque depth-writing pass (Pass A). Covers transparent meshes, additive non-depth-writing
 * meshes, and volumetric beam ShaderMaterials.
 */
export function isFxMaterial(material: THREE.Material | THREE.Material[] | null | undefined): boolean {
  if (!material) return false;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      if (isFxMaterial(material[i])) return true;
    }
    return false;
  }
  if (material.transparent) return true;
  if (material.blending === THREE.AdditiveBlending && !material.depthWrite) return true;
  const shader = material as THREE.ShaderMaterial;
  if (shader.isShaderMaterial && shader.userData?.instancedVariant === FX_VOLUMETRIC_BEAM_VARIANT) {
    return true;
  }
  return false;
}

function isRenderableObject(node: THREE.Object3D): node is THREE.Object3D & { material: THREE.Material | THREE.Material[] } {
  const anyNode = node as THREE.Mesh;
  return Boolean(
    (anyNode.isMesh || (node as THREE.Line).isLine || (node as THREE.Points).isPoints || (node as THREE.Sprite).isSprite)
    && anyNode.material,
  );
}

/**
 * Collect every active FX renderable and scene light in `scene` and `batchGroup` for Pass D (EL4 / M1).
 *
 * Critical RenderBatcher invariant (T3):
 * - Includes non-batched transparent / additive-no-depthWrite / `noBatch` meshes.
 * - Explicitly includes FX proxy `InstancedMesh`es under `batchGroup`.
 * - Includes scene `THREE.Light`s so lit transparent meshes (e.g. `speakerFabric`, glass, translucent
 *   props) receive full scene lighting during Pass D (M1).
 * - NEVER includes or mutates any object whose `layers.mask === BATCH_HIDDEN_MASK`
 *   (so `RenderBatcher.sync()` never sees a layer mismatch and never releases batched originals).
 */
export function collectFxObjects(
  scene: THREE.Scene,
  batchGroup: THREE.Group | null,
  outFx: THREE.Object3D[] = [],
  outLights: THREE.Light[] = [],
): THREE.Object3D[] {
  outFx.length = 0;
  outLights.length = 0;
  const seenFx = new Set<THREE.Object3D>();
  const seenLights = new Set<THREE.Light>();

  const visit = (node: THREE.Object3D, allowBatchGroup: boolean): void => {
    if (!allowBatchGroup && batchGroup && node === batchGroup) return;
    const mask = node.layers.mask >>> 0;
    if (mask !== BATCH_HIDDEN_MASK) {
      if ((node as THREE.Light).isLight) {
        const light = node as THREE.Light;
        if (!seenLights.has(light)) {
          seenLights.add(light);
          outLights.push(light);
        }
      } else if (isRenderableObject(node) && isFxMaterial(node.material) && !seenFx.has(node)) {
        seenFx.add(node);
        outFx.push(node);
      }
    }
    const children = node.children;
    for (let i = 0; i < children.length; i++) {
      visit(children[i], allowBatchGroup);
    }
  };

  visit(scene, false);
  if (batchGroup) {
    visit(batchGroup, true);
  }
  return outFx;
}

/** Cheap 2-level structural fingerprint to catch nested rig/prop/vapor additions immediately (L5). */
function computeShallowSceneHash(scene: THREE.Scene, batchGroup: THREE.Group | null): number {
  let h = scene.children.length * 31 + (batchGroup ? batchGroup.children.length * 131 : 0);
  const top = scene.children;
  for (let i = 0; i < top.length; i++) {
    const c = top[i].children;
    h = (h * 33 + c.length) | 0;
  }
  return h;
}

/**
 * Kit-owned, per-frame reversible FX layer splitter (EL4 / M1).
 * Shifts collected FX objects onto Layer 30 and enables Layer 30 on scene lights for Passes A & D,
 * unconditionally restoring every object's, light's, and camera's original `layers.mask` in `finally`.
 */
export class FxLayerSplitter {
  private readonly fxObjects: THREE.Object3D[] = [];
  private readonly sceneLights: THREE.Light[] = [];
  private savedMasks: number[] = [];
  private savedLightMasks: number[] = [];
  private dirty = true;
  private lastRefreshMs = -Infinity;
  private lastStructureHash = 0;

  public get objects(): readonly THREE.Object3D[] {
    return this.fxObjects;
  }

  public get lights(): readonly THREE.Light[] {
    return this.sceneLights;
  }

  public get count(): number {
    return this.fxObjects.length;
  }

  public markDirty(): void {
    this.dirty = true;
  }

  public pruneDetachedObjects(scene: THREE.Scene): void {
    const objects = this.fxObjects;
    let live = 0;
    for (const object of objects) {
      if (belongsToScene(object, scene)) objects[live++] = object;
    }
    if (live === objects.length) return;
    objects.length = live;
    this.markDirty();
  }

  public refreshIfNeeded(scene: THREE.Scene, batchGroup: THREE.Group | null, nowMs: number): boolean {
    const hash = computeShallowSceneHash(scene, batchGroup);
    const structuralEdge = this.dirty || hash !== this.lastStructureHash;
    if (!structuralEdge && nowMs - this.lastRefreshMs < REFRESH_THROTTLE_MS) {
      return false;
    }
    this.dirty = false;
    this.lastRefreshMs = nowMs;
    this.lastStructureHash = hash;
    collectFxObjects(scene, batchGroup, this.fxObjects, this.sceneLights);
    if (this.savedMasks.length < this.fxObjects.length) {
      this.savedMasks = new Array<number>(this.fxObjects.length);
    }
    if (this.savedLightMasks.length < this.sceneLights.length) {
      this.savedLightMasks = new Array<number>(this.sceneLights.length);
    }
    return true;
  }

  /**
   * Execute `renderOpaque` (camera Layer 0 only) followed by `renderFx` (camera Layer 30 only),
   * keeping scene lights active in BOTH passes and unconditionally restoring every shifted
   * object's mask, light mask, and camera mask in `finally`.
   */
  public withSplitLayers(
    camera: THREE.Camera,
    renderOpaque: () => void,
    renderFx: () => void,
  ): void {
    const origCameraMask = camera.layers.mask;
    const list = this.fxObjects;
    const masks = this.savedMasks;
    const n = list.length;

    const lights = this.sceneLights;
    const lightMasks = this.savedLightMasks;
    const nl = lights.length;

    // Save masks and shift eligible FX objects onto Layer 30. Double-guard against BATCH_HIDDEN_MASK
    // in case RenderBatcher hid an original between refreshes.
    for (let i = 0; i < n; i++) {
      const obj = list[i];
      const mask = obj.layers.mask >>> 0;
      masks[i] = mask;
      if (mask !== BATCH_HIDDEN_MASK) {
        obj.layers.mask = FX_LAYER_MASK;
      }
    }

    // M1 / R2-L2: Enable Layer 30 ONLY on scene lights that are already active on Layer 0 so Pass D
    // lit transparents remain identically lit to Pass A without accidentally activating hidden lights.
    for (let i = 0; i < nl; i++) {
      const light = lights[i];
      const mask = light.layers.mask >>> 0;
      lightMasks[i] = mask;
      if (mask !== BATCH_HIDDEN_MASK && (mask & OPAQUE_LAYER_MASK) !== 0) {
        light.layers.mask = (mask | FX_LAYER_MASK) >>> 0;
      }
    }

    try {
      camera.layers.mask = OPAQUE_LAYER_MASK;
      renderOpaque();
      camera.layers.mask = FX_LAYER_MASK;
      renderFx();
    } finally {
      camera.layers.mask = origCameraMask;
      for (let i = 0; i < n; i++) {
        const saved = masks[i];
        if (saved !== BATCH_HIDDEN_MASK) {
          list[i].layers.mask = saved;
        }
      }
      for (let i = 0; i < nl; i++) {
        const saved = lightMasks[i];
        if (saved !== BATCH_HIDDEN_MASK && (saved & OPAQUE_LAYER_MASK) !== 0) {
          lights[i].layers.mask = saved;
        }
      }
    }
  }

  public clear(): void {
    this.fxObjects.length = 0;
    this.sceneLights.length = 0;
    this.dirty = true;
    this.lastStructureHash = 0;
  }
}
