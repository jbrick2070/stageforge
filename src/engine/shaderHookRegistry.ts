import * as THREE from 'three';

export interface ShaderHookDescriptor {
  /** Stable unique identifier for this shader patch (used for dedupe & removal). */
  readonly id: string;
  /**
   * Deterministic program cache-key fragment appended to the material's base cache key.
   * Must encode compile-time code/version variants only (never per-frame runtime values).
   */
  readonly cacheKey: string;
  /** Ascending application order: e.g. 10 roughness/surface, 20 LED spill, 30 haze, 40 crowd. */
  readonly order: number;
  /** Mutates the Three.js shader source and/or binds uniforms on compile. */
  readonly patch: (
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ) => void;
}

interface MaterialHookRecord {
  readonly baseBeforeCompile: THREE.Material['onBeforeCompile'];
  readonly baseCacheKey: THREE.Material['customProgramCacheKey'];
  readonly hooks: ShaderHookDescriptor[];
}

const materialRecords = new WeakMap<THREE.Material, MaterialHookRecord>();

/**
 * Memoize compiled `onBeforeCompile` wrappers by `(baseBeforeCompile, composedHookKey)` so
 * sibling materials sharing the exact same hook stack keep function-reference identity
 * (required by `RenderBatcher`'s `LAMP_KEYS` comparison on `onBeforeCompile`).
 */
const wrapperCache = new WeakMap<
  THREE.Material['onBeforeCompile'],
  Map<string, THREE.Material['onBeforeCompile']>
>();

const cacheKeyWrapperCache = new WeakMap<
  THREE.Material['customProgramCacheKey'],
  Map<string, THREE.Material['customProgramCacheKey']>
>();

function getComposedBeforeCompile(
  baseBeforeCompile: THREE.Material['onBeforeCompile'],
  orderedHooks: readonly ShaderHookDescriptor[],
): THREE.Material['onBeforeCompile'] {
  const key = orderedHooks.map((h) => `${h.order}:${h.id}:${h.cacheKey}`).join('\0');
  let byKey = wrapperCache.get(baseBeforeCompile);
  if (!byKey) {
    byKey = new Map();
    wrapperCache.set(baseBeforeCompile, byKey);
  }
  const existing = byKey.get(key);
  if (existing) return existing;

  const composed: THREE.Material['onBeforeCompile'] = function composedBeforeCompile(
    this: THREE.Material,
    shader,
    renderer,
  ) {
    baseBeforeCompile.call(this, shader, renderer);
    // Look up this material's live hook instances so sibling materials sharing a memoized
    // wrapper (for RenderBatcher LAMP_KEYS identity) still bind their own per-material closures
    // without retaining any first-material closure in the module-level wrapper cache.
    const activeHooks = materialRecords.get(this)?.hooks;
    if (!activeHooks) return;
    for (let i = 0; i < activeHooks.length; i++) {
      activeHooks[i].patch(shader, renderer);
    }
  };
  byKey.set(key, composed);
  return composed;
}

function getComposedCacheKey(
  baseBeforeCompile: THREE.Material['onBeforeCompile'],
  baseCacheKey: THREE.Material['customProgramCacheKey'],
  cacheSuffix: string,
): THREE.Material['customProgramCacheKey'] {
  const isDefaultCacheKey = baseCacheKey === THREE.Material.prototype.customProgramCacheKey;
  const isDefaultBeforeCompile = baseBeforeCompile === THREE.Material.prototype.onBeforeCompile;
  const key = isDefaultCacheKey
    ? `default:${isDefaultBeforeCompile ? 'empty' : baseBeforeCompile.toString()}:${cacheSuffix}`
    : `custom:${cacheSuffix}`;
  let bySuffix = cacheKeyWrapperCache.get(baseCacheKey);
  if (!bySuffix) {
    bySuffix = new Map();
    cacheKeyWrapperCache.set(baseCacheKey, bySuffix);
  }
  const existing = bySuffix.get(key);
  if (existing) return existing;

  const basePrefix = isDefaultCacheKey
    ? (isDefaultBeforeCompile ? '' : baseBeforeCompile.toString())
    : null;
  const composed: THREE.Material['customProgramCacheKey'] = function composedCacheKey(
    this: THREE.Material,
  ) {
    const prefix = basePrefix !== null ? basePrefix : baseCacheKey.call(this);
    return `${prefix}${cacheSuffix}`;
  };
  bySuffix.set(key, composed);
  return composed;
}

function syncMaterialHooks(material: THREE.Material, record: MaterialHookRecord): void {
  if (record.hooks.length === 0) {
    material.onBeforeCompile = record.baseBeforeCompile;
    material.customProgramCacheKey = record.baseCacheKey;
    materialRecords.delete(material);
    material.needsUpdate = true;
    return;
  }

  record.hooks.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const cacheSuffix = record.hooks.map((h) => h.cacheKey).join('');
  material.onBeforeCompile = getComposedBeforeCompile(record.baseBeforeCompile, record.hooks);
  material.customProgramCacheKey = getComposedCacheKey(
    record.baseBeforeCompile,
    record.baseCacheKey,
    cacheSuffix,
  );
  material.needsUpdate = true;
}

/**
 * Register or update a composable shader hook on `material` without touching `material.userData`.
 * Returns `true` if the hook stack changed and triggered `needsUpdate`.
 */
export function registerShaderHook(material: THREE.Material, hook: ShaderHookDescriptor): boolean {
  let record = materialRecords.get(material);
  if (!record) {
    record = {
      baseBeforeCompile: material.onBeforeCompile,
      baseCacheKey: material.customProgramCacheKey,
      hooks: [],
    };
    materialRecords.set(material, record);
  }
  const idx = record.hooks.findIndex((h) => h.id === hook.id);
  if (idx >= 0) {
    const prev = record.hooks[idx];
    if (prev === hook || (prev.cacheKey === hook.cacheKey && prev.order === hook.order && prev.patch === hook.patch)) {
      return false;
    }
    record.hooks[idx] = hook;
  } else {
    record.hooks.push(hook);
  }
  syncMaterialHooks(material, record);
  return true;
}

/**
 * Remove a registered shader hook by `hookId`. Restores the exact original `onBeforeCompile`
 * and `customProgramCacheKey` references when the last registered hook is removed.
 */
export function unregisterShaderHook(material: THREE.Material, hookId: string): boolean {
  const record = materialRecords.get(material);
  if (!record) return false;
  const idx = record.hooks.findIndex((h) => h.id === hookId);
  if (idx < 0) return false;
  record.hooks.splice(idx, 1);
  syncMaterialHooks(material, record);
  return true;
}

export function hasShaderHook(material: THREE.Material, hookId: string): boolean {
  const record = materialRecords.get(material);
  return record ? record.hooks.some((h) => h.id === hookId) : false;
}

const EMPTY_HOOK_IDS: readonly string[] = Object.freeze([]);

export function hasAnyShaderHooks(material: THREE.Material): boolean {
  const record = materialRecords.get(material);
  return record !== undefined && record.hooks.length > 0;
}

export function listShaderHooks(material: THREE.Material): readonly string[] {
  const record = materialRecords.get(material);
  return record && record.hooks.length > 0 ? record.hooks.map((h) => h.id) : EMPTY_HOOK_IDS;
}

export const BEAM_VOLUME_HOOK_ID = 'sf.beamInterval';

/** Stable signature of registered hook ordering + cache keys (empty string when none registered). */
export function getShaderHookSignature(material: THREE.Material, excludeId?: string): string {
  const record = materialRecords.get(material);
  if (!record || record.hooks.length === 0) return '';
  const hooks = excludeId && record.hooks.some(hook => hook.id === excludeId)
    ? record.hooks.filter(hook => hook.id !== excludeId)
    : record.hooks;
  return hooks.map((h) => `${h.order}:${h.id}:${h.cacheKey}`).join('|');
}

/**
 * Copy all registered ShaderHookRegistry hooks from `source` onto `target` without cloning uniforms.
 * Used by shader proxies (e.g. `volumetricBeamProxy`) that construct a fresh proxy material with
 * owned uniform storage while preserving every source hook in ascending order.
 */
export function copyShaderHooks(source: THREE.Material, target: THREE.Material): void {
  const record = materialRecords.get(source);
  if (!record) return;
  for (const hook of record.hooks) {
    registerShaderHook(target, hook);
  }
}

/**
 * Clone a Three.js material while re-applying any hooks registered in the `ShaderHookRegistry`
 * (`THREE.Material.prototype.clone()` drops `onBeforeCompile` / `customProgramCacheKey`).
 */
export function cloneMaterialWithHooks<T extends THREE.Material>(material: T): T {
  const cloned = material.clone() as T;
  if (material.defines) {
    cloned.defines = { ...(cloned.defines ?? {}), ...material.defines };
  }
  const record = materialRecords.get(material);
  if (record) {
    if (record.baseBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      cloned.onBeforeCompile = record.baseBeforeCompile;
    }
    if (record.baseCacheKey !== THREE.Material.prototype.customProgramCacheKey) {
      cloned.customProgramCacheKey = record.baseCacheKey;
    }
    for (const hook of record.hooks) {
      registerShaderHook(cloned, hook);
    }
  } else {
    if (material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
      cloned.onBeforeCompile = material.onBeforeCompile;
    }
    if (material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey) {
      cloned.customProgramCacheKey = material.customProgramCacheKey;
    }
  }
  return cloned;
}

/**
 * Replace an exact shader anchor once, verifying anchor cardinality === 1.
 * Prevents silent double-injection or silent no-ops when Three.js shader chunks evolve.
 */
export function replaceAnchorOnce(
  source: string,
  anchor: string,
  replacement: string,
  hookId: string,
  strict = false,
): { source: string; applied: boolean; count: number } {
  if (!anchor) {
    if (strict) throw new Error(`[ShaderHookRegistry:${hookId}] Anchor must be non-empty.`);
    return { source, applied: false, count: 0 };
  }
  let count = 0;
  let idx = source.indexOf(anchor);
  let firstIdx = -1;
  while (idx !== -1) {
    if (firstIdx < 0) firstIdx = idx;
    count += 1;
    idx = source.indexOf(anchor, idx + anchor.length);
  }
  if (count !== 1) {
    const msg = `[ShaderHookRegistry:${hookId}] Expected anchor "${anchor}" exactly once, found ${count}.`;
    if (strict) throw new Error(msg);
    return { source, applied: false, count };
  }
  const next = source.slice(0, firstIdx) + replacement + source.slice(firstIdx + anchor.length);
  return { source: next, applied: true, count: 1 };
}

export interface AtomicShaderAnchorPatch {
  readonly anchor: string;
  readonly replacement: string;
  readonly label?: string;
}

export interface AtomicShaderPatchSpec {
  readonly vertex?: readonly AtomicShaderAnchorPatch[];
  readonly fragment?: readonly AtomicShaderAnchorPatch[];
  readonly uniforms?: Record<string, THREE.IUniform>;
}

const warnedAtomicHooks = new Set<string>();

/** Reset deduplicated atomic-patch warning set (for deterministic unit tests). */
export function resetAtomicShaderPatchWarnings(): void {
  warnedAtomicHooks.clear();
}

/**
 * Apply multi-anchor vertex + fragment replacements and uniform bindings atomically.
 * Stages every replacement on local copies first; if ANY anchor misses or duplicates,
 * leaves `shader.vertexShader`, `shader.fragmentShader`, and `shader.uniforms` untouched
 * and logs a single warning per hook ID.
 */
export function applyAtomicShaderPatch(
  shader: THREE.WebGLProgramParametersWithUniforms,
  hookId: string,
  spec: AtomicShaderPatchSpec,
): boolean {
  let nextVert = shader.vertexShader;
  if (spec.vertex) {
    for (let i = 0; i < spec.vertex.length; i++) {
      const p = spec.vertex[i];
      const tag = p.label ? `${hookId}:${p.label}` : `${hookId}:v${i}`;
      const res = replaceAnchorOnce(nextVert, p.anchor, p.replacement, tag);
      if (!res.applied) {
        if (!warnedAtomicHooks.has(hookId)) {
          warnedAtomicHooks.add(hookId);
          console.warn(`[ShaderHookRegistry:${hookId}] Atomic patch aborted at ${tag} (anchor "${p.anchor}" found ${res.count} times).`);
        }
        return false;
      }
      nextVert = res.source;
    }
  }
  let nextFrag = shader.fragmentShader;
  if (spec.fragment) {
    for (let i = 0; i < spec.fragment.length; i++) {
      const p = spec.fragment[i];
      const tag = p.label ? `${hookId}:${p.label}` : `${hookId}:f${i}`;
      const res = replaceAnchorOnce(nextFrag, p.anchor, p.replacement, tag);
      if (!res.applied) {
        if (!warnedAtomicHooks.has(hookId)) {
          warnedAtomicHooks.add(hookId);
          console.warn(`[ShaderHookRegistry:${hookId}] Atomic patch aborted at ${tag} (anchor "${p.anchor}" found ${res.count} times).`);
        }
        return false;
      }
      nextFrag = res.source;
    }
  }
  shader.vertexShader = nextVert;
  shader.fragmentShader = nextFrag;
  if (spec.uniforms) {
    Object.assign(shader.uniforms, spec.uniforms);
  }
  return true;
}
