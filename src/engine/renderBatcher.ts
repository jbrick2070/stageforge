import { withExportRole } from './exportRole';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  applyAtomicShaderPatch, copyShaderHooks, getShaderHookSignature, hasAnyShaderHooks, listShaderHooks, registerShaderHook,
} from './shaderHookRegistry';
import type { VenuePbrPresetKey } from './venuePbrTextures';

interface VenuePbrTag {
  readonly p: VenuePbrPresetKey;
  readonly k: string;
  readonly c?: number;
  readonly r?: number;
  readonly l?: boolean;
}

const venuePbrTagOf = (m: THREE.MeshStandardMaterial, stage: boolean): VenuePbrTag | null =>
  !stage && m.userData?.venuePbr?.k ? (m.userData.venuePbr as VenuePbrTag) : null;

const eqSurface4 = (a: Float32Array, o: number, sm: THREE.MeshStandardMaterial) =>
  Math.fround(sm.color.r) === a[o] && Math.fround(sm.color.g) === a[o + 1] &&
  Math.fround(sm.color.b) === a[o + 2] && Math.fround(sm.roughness) === a[o + 3];

const isSharedTex = (t: THREE.Texture | null) => t === null || Boolean(t.userData?.sharedVenueTexture);

/**
 * Draws repeated opaque parts (moving-head yokes and housings, truss clamps, chain hoists, subwoofers,
 * lamp lenses…) as one InstancedMesh per part type instead of one draw call per part.
 *
 * Proxy instancing: every original mesh stays in the scene graph, so animation code, GLB export,
 * FOH framing and bounding boxes keep working unchanged. Originals move to a layer the camera never
 * renders, and once per frame, after three.js updates world matrices and before it culls objects and
 * uploads attributes (Scene.onBeforeRender), each batch copies its originals' world matrices and
 * refreshes the bounding sphere three uses to cull the batch.
 *
 * Grouping:
 * - Geometry is matched by content, so builders that make a fresh copy of the same shape per unit
 *   (hoists, subwoofers, wedges) still share a batch. Equal hashes are confirmed byte for byte, and
 *   only geometries that could share a batch are hashed.
 * - Lit materials are matched by identity (they are shared across units).
 * - MeshBasicMaterial lamps (lenses, strobe plates, blinder cells, laser apertures) usually have one
 *   material per unit whose colour the engine drives every frame. Lamps with identical settings share
 *   a white copy of the material and each instance takes its unit's colour through instanceColor.
 *
 * A hidden or detached original gets a zero-scale instance. An original whose geometry, material,
 * layers, draw order, lamp settings or handedness change is handed back to normal rendering. If
 * batching fails for any reason the rig simply renders unbatched.
 */

/** Layer for batched originals; cameras render layer 0 only. */
export const BATCH_HIDDEN_LAYER = 31;

export interface ShaderProxyAttribute {
  /** Attribute name bound in the instanced GLSL vertex shader. */
  name: string;
  itemSize: 1 | 2 | 3 | 4;
  /** Copy per-instance values from an original mesh's material into `out[offset..offset+itemSize)`. */
  write(material: THREE.Material, out: Float32Array, offset: number): void;
}

export interface ShaderProxy {
  readonly name: string;
  match(material: THREE.Material, mesh: THREE.Mesh): boolean;
  /** State key that must match across a batch; re-checked per frame to release restyled sources. */
  key(material: THREE.Material, mesh: THREE.Mesh): string;
  /** Create the instanced material owned and disposed by the batcher. */
  createMaterial(source: THREE.Material): THREE.Material;
  readonly attributes: readonly ShaderProxyAttribute[];
  /** Uniform names copied each frame from the first shown source onto the batch material. */
  readonly sharedUniforms?: readonly string[];
}

const PROXY_SCRATCH = new Float32Array(4);

const LIT_MATERIALS = new Set([
  'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshLambertMaterial', 'MeshPhongMaterial',
  'MeshToonMaterial', 'MeshMatcapMaterial',
]);
const DEFAULT_LAYER_MASK = new THREE.Layers().mask;
/** three.js stores masks unsigned, so take the hidden layer's mask from three itself (1 << 31 is negative in JS). */
const HIDDEN_MASK = (() => { const layers = new THREE.Layers(); layers.set(BATCH_HIDDEN_LAYER); return layers.mask; })();
const ZERO_SCALE = new THREE.Matrix4().makeScale(0, 0, 0).elements;

/** Every lamp setting that changes how a MeshBasicMaterial draws; colour alone varies per instance. */
const LAMP_KEYS = [
  'map', 'alphaMap', 'aoMap', 'aoMapIntensity', 'envMap', 'envMapRotation', 'lightMap', 'lightMapIntensity', 'specularMap',
  'opacity', 'side', 'shadowSide', 'blending', 'blendSrc', 'blendDst', 'blendEquation', 'blendSrcAlpha', 'blendDstAlpha',
  'blendEquationAlpha', 'blendColor', 'blendAlpha', 'premultipliedAlpha', 'depthFunc', 'depthTest', 'depthWrite',
  'colorWrite', 'stencilWrite', 'stencilFunc', 'stencilRef', 'stencilFuncMask', 'stencilWriteMask', 'stencilFail',
  'stencilZFail', 'stencilZPass', 'toneMapped', 'fog', 'wireframe', 'vertexColors', 'alphaTest', 'alphaHash',
  'alphaToCoverage', 'dithering', 'combine', 'reflectivity', 'refractionRatio', 'clippingPlanes', 'clipIntersection',
  'clipShadows', 'forceSinglePass', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits',
  'onBeforeCompile', 'customProgramCacheKey',
] as const;

type LampSettings = Record<(typeof LAMP_KEYS)[number], unknown>;

interface ProxyBatchState {
  proxy: ShaderProxy;
  key: string;
  ownedGeometry: THREE.BufferGeometry;
  attributes: THREE.InstancedBufferAttribute[];
  dirty: boolean[];
}

interface Batch {
  mesh: THREE.InstancedMesh;
  sources: THREE.Mesh[];
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  /** Optional sibling mesh hidden alongside each source when instancing a compound geometry (e.g. base + mount). */
  compoundPeers: (THREE.Mesh | null)[] | null;
  compoundPeerGeometries: (THREE.BufferGeometry | null)[] | null;
  released: boolean[];
  /** Lamp batches own a white copy of the material, take colour per instance, and check settings per frame. */
  lampSettings: LampSettings | null;
  /** Shader-proxy batches own a cloned geometry (for per-instance attributes) and an instanced material copy. */
  proxyState: ProxyBatchState | null;
  /** Bounding sphere of the shared geometry, in its own space. */
  localSphere: THREE.Sphere;
}

export interface MergedSurfaces {
  readonly made: readonly THREE.MeshStandardMaterial[];
  readonly replaced: ReadonlySet<THREE.Material>;
}

interface VenueMergeBatch {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** True when `material` is a batcher-owned cross-material surface proxy that must be disposed on clear(). */
  ownedMaterial: boolean;
  sources: THREE.Mesh[];
  sourceMaterials: THREE.Material[];
  /** Baked linear color, roughness, metalness and vertex-color flag per source. */
  sourceSurfaceSnapshots: Float32Array | null;
  /** Expected post-PBR linear color + roughness per source so async PBR arrival never triggers false invalidation. */
  pbrTargets?: Float32Array | null;
  /** Snapshot of each source's world matrix at merge time; any live transform releases the batch. */
  matrices: Float32Array[];
  ownerGroup: THREE.Object3D;
  /** Headset show: each stage part's hook key, to merge again when an effect adds or drops a shader hook. */
  stageHooks?: (() => string)[];
  released: boolean;
}

const VENUE_SURFACE_HOOK_ID = 'venue-surface-v1';
/** Hooks that only read world position and normal, so a merged copy looks the same. */
const WORLD_SPACE_HOOKS: ReadonlySet<string> = new Set(['height-haze']);
const VENUE_SURFACE_CACHE_KEY = '|stageforge-venue-surface-v1';

function isIdentityMatrix(m: THREE.Matrix4): boolean {
  const e = m.elements;
  return (
    e[0] === 1 && e[1] === 0 && e[2] === 0 && e[3] === 0 &&
    e[4] === 0 && e[5] === 1 && e[6] === 0 && e[7] === 0 &&
    e[8] === 0 && e[9] === 0 && e[10] === 1 && e[11] === 0 &&
    e[12] === 0 && e[13] === 0 && e[14] === 0 && e[15] === 1
  );
}

interface CompoundBatchSpec {
  peer: THREE.Mesh;
  geometry: THREE.BufferGeometry;
}

/**
 * Out-of-band registry mapping a primary mesh (e.g. fixture base housing) to its sibling mount mesh
 * and shared compound geometry. Stored in a WeakMap instead of `mesh.userData` so `Object3D.clone()`
 * and `GLTFExporter.serializeUserData()` never encounter circular references.
 */
const compoundBatches = new WeakMap<THREE.Mesh, CompoundBatchSpec>();

export function registerCompoundBatch(
  owner: THREE.Mesh,
  peer: THREE.Mesh,
  geometry: THREE.BufferGeometry,
): void {
  compoundBatches.set(owner, { peer, geometry });
}

function getValidCompoundSpec(mesh: THREE.Mesh): CompoundBatchSpec | null {
  const raw = compoundBatches.get(mesh);
  if (!raw || !raw.peer || !raw.geometry) return null;
  const peer = raw.peer;
  if (!isBatchable(peer)) return null;
  if (peer.parent !== mesh.parent || peer.material !== mesh.material) return null;
  if (peer.layers.mask !== DEFAULT_LAYER_MASK || !peer.visible) return null;
  if (!isIdentityMatrix(mesh.matrix) || !isIdentityMatrix(peer.matrix)) return null;
  if (!raw.geometry.getAttribute('position')) return null;
  return raw;
}

function isSafeVenueSurfaceMaterial(material: THREE.Material, stage = false): material is THREE.MeshStandardMaterial {
  if (material.type !== 'MeshStandardMaterial') return false;
  const m = material as THREE.MeshStandardMaterial;
  if (!stage && m.userData?.sharedRigMaterial) return false;
  if (stage && m.userData?.venuePbr) return false;
  const pbrTag = venuePbrTagOf(m, stage);
  if (
    m.metalnessMap || m.emissiveMap || m.alphaMap || m.bumpMap || m.displacementMap || m.lightMap || m.envMap ||
    (pbrTag
      ? !isSharedTex(m.map) || !isSharedTex(m.normalMap) || !isSharedTex(m.roughnessMap) || !isSharedTex(m.aoMap)
      : m.map || m.normalMap || m.roughnessMap || m.aoMap)
  ) {
    return false;
  }
  if (
    m.transparent || m.opacity !== 1 || m.alphaTest !== 0 ||
    (m.vertexColors && m.userData.staticVenueColors !== true) ||
    m.side !== THREE.FrontSide || m.wireframe || m.flatShading || !m.visible ||
    !m.depthWrite || !m.depthTest || m.depthFunc !== THREE.LessEqualDepth ||
    !m.colorWrite || m.blending !== THREE.NormalBlending ||
    m.polygonOffset || m.stencilWrite || m.alphaToCoverage || m.alphaHash ||
    (m.clippingPlanes !== null && m.clippingPlanes.length > 0)
  ) {
    return false;
  }
  if (m.emissiveIntensity !== 0 && (m.emissive.r !== 0 || m.emissive.g !== 0 || m.emissive.b !== 0)) {
    return false;
  }
  // The stage merge copies its materials' hooks, as long as they work in world space.
  if (stage && hasAnyShaderHooks(m)) return listShaderHooks(m).every(id => WORLD_SPACE_HOOKS.has(id));
  if (
    hasAnyShaderHooks(m) ||
    m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ||
    m.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
  ) {
    return false;
  }
  return true;
}

/** True once a source material holds real (non-placeholder) venue PBR maps for the slots its preset uses. */
function hasResolvedVenueMaps(m: THREE.MeshStandardMaterial, albedoOnly: boolean): boolean {
  const real = (t: THREE.Texture | null) => Boolean(t && ((t.image as { width?: number } | null)?.width ?? 0) > 1);
  if (!real(m.map)) return false;
  if (albedoOnly || (globalThis as { __sfWebXrActive?: number }).__sfWebXrActive) return true;
  return real(m.normalMap) && real(m.roughnessMap) && real(m.aoMap);
}

function createVenueSurfaceMaterial(template: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    name: 'VenueConsolidatedSurface',
    color: 0xffffff,
    roughness: 1.0,
    metalness: 1.0,
    vertexColors: true,
    side: THREE.FrontSide,
    fog: template.fog,
    envMapIntensity: template.envMapIntensity,
    toneMapped: template.toneMapped,
    dithering: template.dithering,
  });
  registerShaderHook(mat, {
    id: VENUE_SURFACE_HOOK_ID,
    cacheKey: VENUE_SURFACE_CACHE_KEY,
    order: 10,
    patch(shader) {
      applyAtomicShaderPatch(shader, VENUE_SURFACE_HOOK_ID, {
        vertex: [
          {
            label: 'vdecl',
            anchor: '#include <common>',
            replacement: '#include <common>\nattribute vec2 aVenueSurface;\nvarying vec2 vVenueSurface;',
          },
          {
            label: 'vassign',
            anchor: '#include <begin_vertex>',
            replacement: '#include <begin_vertex>\nvVenueSurface = aVenueSurface;',
          },
        ],
        fragment: [
          {
            label: 'fdecl',
            anchor: '#include <common>',
            replacement: '#include <common>\nvarying vec2 vVenueSurface;',
          },
          {
            label: 'frough',
            anchor: '#include <roughnessmap_fragment>',
            replacement: '#include <roughnessmap_fragment>\nroughnessFactor *= vVenueSurface.x;',
          },
          {
            label: 'fmetal',
            anchor: '#include <metalnessmap_fragment>',
            replacement: '#include <metalnessmap_fragment>\nmetalnessFactor *= vVenueSurface.y;',
          },
        ],
      });
    },
  });
  return mat;
}

export interface BatcherStats {
  batches: number;
  instances: number;
  released: number;
  proxied: number;
}

export interface VenueMergeStats {
  batches: number;
  sources: number;
  drawsSaved: number;
}

const isLamp = (material: THREE.Material): material is THREE.MeshBasicMaterial => material.type === 'MeshBasicMaterial';
const read = (material: THREE.Material, key: string) => (material as unknown as Record<string, unknown>)[key];
const isValueObject = (value: unknown): value is { clone(): unknown; equals(other: unknown): boolean } =>
  !!value && typeof value === 'object' && !(value as { isTexture?: boolean }).isTexture
  && typeof (value as { clone?: unknown }).clone === 'function' && typeof (value as { equals?: unknown }).equals === 'function';

/** Built-in, opaque, single-material, unskinned, unmorphed meshes on the default layer. */
export function isBatchable(node: THREE.Object3D): node is THREE.Mesh {
  const mesh = node as THREE.Mesh;
  if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return false;
  if (mesh.userData.noBatch || mesh.renderOrder !== 0 || mesh.layers.mask !== DEFAULT_LAYER_MASK) return false;
  const material = mesh.material;
  if (!material || Array.isArray(material)) return false;
  if (!(LIT_MATERIALS.has(material.type) || isLamp(material)) || material.transparent || !material.visible) return false;
  const geometry = mesh.geometry;
  if (!geometry || !geometry.getAttribute('position') || Object.keys(geometry.morphAttributes ?? {}).length) return false;
  return true;
}

/** A snapshot of a lamp's settings: colours and rotations are copied, textures and hooks kept by identity. */
function snapshotLamp(material: THREE.Material): LampSettings {
  const settings = {} as LampSettings;
  for (const key of LAMP_KEYS) {
    const value = read(material, key);
    settings[key] = isValueObject(value) ? value.clone() : Array.isArray(value) ? value.slice() : value;
  }
  return settings;
}

function settingEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (isValueObject(a)) return a.equals(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]);
  return false;
}

function lampMatches(material: THREE.Material, settings: LampSettings): boolean {
  for (const key of LAMP_KEYS) if (!settingEqual(settings[key], read(material, key))) return false;
  return true;
}

/** A grouping key for lamp settings (build time only). Objects without a uuid get a stable per-run id. */
function lampKey(settings: LampSettings, ids: WeakMap<object, number>): string {
  return LAMP_KEYS.map((key) => {
    const value = settings[key];
    if (value === null || value === undefined || (typeof value !== 'object' && typeof value !== 'function')) return String(value);
    if (isValueObject(value) && typeof (value as { toArray?: unknown }).toArray === 'function') {
      return (value as unknown as { toArray(): unknown[] }).toArray().join(',');
    }
    if (Array.isArray(value)) return value.map((item) => (item && typeof item === 'object' ? objectId(item, ids) : String(item))).join(',');
    return (value as { uuid?: string }).uuid ?? `#${objectId(value as object, ids)}`;
  }).join('|');
}

let objectIds = 0;
function objectId(value: object, ids: WeakMap<object, number>): number {
  let found = ids.get(value);
  if (found === undefined) {
    found = ++objectIds;
    ids.set(value, found);
  }
  return found;
}

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function attributeBytes(attribute: Attribute): Uint8Array {
  const array = (attribute as THREE.BufferAttribute).array as ArrayLike<number> & ArrayBufferView;
  return new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
}

/** FNV-1a over a geometry's layout and bytes; equal geometries always hash equal. */
export function geometryHash(geometry: THREE.BufferGeometry): string {
  let h = 0x811c9dc5;
  const mixBytes = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  };
  const names = Object.keys(geometry.attributes).sort();
  let layout = `${names.join(',')}|${geometry.index?.count ?? -1}|${geometry.drawRange.start}:${geometry.drawRange.count}|`;
  layout += geometry.groups.map((g) => `${g.start}:${g.count}:${g.materialIndex}`).join(',');
  for (const name of names) {
    const attribute = geometry.attributes[name] as Attribute;
    if ((attribute as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return `uuid:${geometry.uuid}`;
    layout += `|${name}:${attribute.itemSize}:${attribute.count}:${attribute.normalized}:${(attribute as THREE.BufferAttribute).array.constructor.name}`;
    mixBytes(attributeBytes(attribute));
  }
  if (geometry.index) {
    layout += `|index:${geometry.index.array.constructor.name}`;
    mixBytes(attributeBytes(geometry.index));
  }
  return `${layout}#${h.toString(16)}`;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Byte-for-byte equality of two geometries' attributes, index, draw range and groups. */
export function sameGeometry(a: THREE.BufferGeometry, b: THREE.BufferGeometry): boolean {
  if (a === b) return true;
  const names = Object.keys(a.attributes);
  if (names.length !== Object.keys(b.attributes).length) return false;
  for (const name of names) {
    const x = a.attributes[name] as THREE.BufferAttribute, y = b.attributes[name] as THREE.BufferAttribute | undefined;
    if (!y || (x as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
      || (y as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return false;
    if (x.itemSize !== y.itemSize || x.count !== y.count || x.normalized !== y.normalized
      || x.array.constructor !== y.array.constructor || !bytesEqual(attributeBytes(x), attributeBytes(y))) return false;
  }
  if (!!a.index !== !!b.index) return false;
  if (a.index && b.index && (a.index.array.constructor !== b.index.array.constructor
    || !bytesEqual(attributeBytes(a.index), attributeBytes(b.index)))) return false;
  return a.drawRange.start === b.drawRange.start && a.drawRange.count === b.drawRange.count
    && JSON.stringify(a.groups) === JSON.stringify(b.groups);
}

/** Cheap shape key: geometries that differ here can never be byte-identical. */
const roughShape = (geometry: THREE.BufferGeometry) =>
  `${geometry.getAttribute('position').count}|${geometry.index?.count ?? -1}|${Object.keys(geometry.attributes).length}`;

export class RenderBatcher {
  /** Batches live here, outside the rig, so exports and framing never see them. */
  readonly group = new THREE.Group();
  private batches: Batch[] = [];
  private venueMerges: VenueMergeBatch[] = [];
  private proxies: ShaderProxy[] = [];
  private root: THREE.Object3D | null = null;
  private enabled = true;
  private proxiesEnabled = true;
  private previousHook: THREE.Scene['onBeforeRender'];
  private syncObserver: ((ms: number, uploadBytes: number) => void) | null = null;
  private lastSyncUploadBytes = 0;
  /** Headset show only: draw the unmoving stage gear as one mesh instead of one instanced draw per part. */
  mergeStage = false;
  /** Called after each build, and when a merged surface goes back to its own parts. */
  onMerge: (() => void) | null = null;
  private built = false;

  constructor(private scene: THREE.Scene, private minGroup = 2) {
    this.group.name = 'Render batches';
    this.group.matrixAutoUpdate = false;
    this.group.userData.renderBatches = true;
    scene.add(this.group);
    this.previousHook = scene.onBeforeRender;
    scene.onBeforeRender = (...args) => {
      this.previousHook.apply(scene, args);
      const obs = this.syncObserver;
      if (obs) {
        const t0 = performance.now();
        this.sync();
        obs(performance.now() - t0, this.lastSyncUploadBytes);
      } else {
        this.sync();
      }
    };
  }

  /** Optional probe hook: zero overhead when null. */
  setSyncObserver(observer: ((ms: number, uploadBytes: number) => void) | null) {
    this.syncObserver = observer;
  }

  /** Register an instanced shader proxy (e.g. volumetric beam cones). Rebuilds if a root is active. */
  registerShaderProxy(proxy: ShaderProxy) {
    if (!this.proxies.includes(proxy)) this.proxies.push(proxy);
    if (this.root && this.enabled && this.proxiesEnabled) this.rebuild(this.root);
  }

  /** Toggle shader-proxy batching independently of opaque/lamp batching. */
  setProxiesEnabled(enabled: boolean) {
    this.setMode(this.enabled, enabled);
  }

  /** Set batching and shader-proxy flags together without rebuilding twice. */
  setMode(enabled: boolean, proxies = this.proxiesEnabled) {
    if (enabled === this.enabled && proxies === this.proxiesEnabled) return;
    this.enabled = enabled;
    this.proxiesEnabled = proxies;
    if (!enabled) this.clear();
    else if (this.root) this.rebuild(this.root);
  }

  /** Batch every eligible repeated part under `root` (call after the rig is built). Never throws. */
  rebuild(root: THREE.Object3D) {
    this.clear();
    this.root = root;
    if (!this.enabled) return;
    try {
      this.build(root);
    } catch (error) {
      // Batching is only an optimisation: draw the rig part by part rather than fail the rebuild.
      this.clear();
      console.warn('[StageForge] Render batching skipped:', error);
    }
    this.built = true;
    this.onMerge?.();
  }

  /** The materials made for merged surfaces, and the ones they stand in for. Null until the stage is built. */
  mergedSurfaces(): MergedSurfaces | null {
    if (!this.built) return null;
    const merges = this.venueMerges.filter(merge => merge.ownedMaterial && !merge.released);
    return {
      made: merges.map(merge => merge.material as THREE.MeshStandardMaterial),
      replaced: new Set(merges.flatMap(merge => merge.sourceMaterials)),
    };
  }

  private proxyFor(node: THREE.Object3D): { proxy: ShaderProxy; index: number } | null {
    if (!this.proxiesEnabled || this.proxies.length === 0) return null;
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return null;
    if (mesh.userData.noBatch || mesh.layers.mask !== DEFAULT_LAYER_MASK) return null;
    const material = mesh.material;
    if (!material || Array.isArray(material) || !material.visible) return null;
    const geometry = mesh.geometry;
    if (!geometry || !geometry.getAttribute('position') || Object.keys(geometry.morphAttributes ?? {}).length) return null;
    for (let index = 0; index < this.proxies.length; index++) {
      const proxy = this.proxies[index];
      if (proxy.match(material, mesh)) return { proxy, index };
    }
    return null;
  }

  private build(root: THREE.Object3D) {
    root.updateWorldMatrix(true, true);
    const ids = new WeakMap<object, number>();
    const gear = this.mergeStage ? root.getObjectByName('Stage and PA') : undefined;
    if (gear) this.mergeSurfaces(gear, true);

    // Collect candidates for instancing first so repeated fixture/truss/hoist parts stay instanced
    // (preserving > 300 instances in render-budget.spec). Then merge remaining un-instanced static
    // opaque lit meshes inside non-animated Venue / Stage and PA subtrees by material + vertex layout.
    const candidates: Array<{
      mesh: THREE.Mesh;
      batchGeo: THREE.BufferGeometry;
      compoundPeer: THREE.Mesh | null;
      materialKey: string;
      lamp: LampSettings | null;
      proxy: ShaderProxy | null;
      proxyKey: string | null;
    }> = [];
    const claimedCompoundPeers = new Set<THREE.Mesh>();
    root.traverse((node) => {
      if (this.proxyFor(node)) return;
      if (!isBatchable(node) || node.matrixWorld.determinant() < 0) return;
      if (isLamp(node.material as THREE.Material)) return;
      const spec = getValidCompoundSpec(node);
      if (spec) claimedCompoundPeers.add(spec.peer);
    });
    root.traverse((node) => {
      const matchedProxy = this.proxyFor(node);
      if (matchedProxy) {
        const mesh = node as THREE.Mesh;
        if (mesh.matrixWorld.determinant() < 0) return;
        const material = mesh.material as THREE.Material;
        const proxyKey = matchedProxy.proxy.key(material, mesh);
        candidates.push({
          mesh,
          batchGeo: mesh.geometry,
          compoundPeer: null,
          lamp: null,
          proxy: matchedProxy.proxy,
          proxyKey,
          materialKey: `proxy:${matchedProxy.index}:${proxyKey}`,
        });
        return;
      }
      if (!isBatchable(node) || node.matrixWorld.determinant() < 0) return;
      if (claimedCompoundPeers.has(node)) return;
      const material = node.material as THREE.Material;
      const lamp = isLamp(material) ? snapshotLamp(material) : null;
      const compound = !lamp ? getValidCompoundSpec(node) : null;
      candidates.push({
        mesh: node,
        batchGeo: compound ? compound.geometry : node.geometry,
        compoundPeer: compound ? compound.peer : null,
        lamp,
        proxy: null,
        proxyKey: null,
        materialKey: lamp ? `lamp:${lampKey(lamp, ids)}` : material.uuid,
      });
    });

    // Only geometries that could share a batch (same material key and rough shape) are hashed.
    const roughCounts = new Map<string, number>();
    for (const c of candidates) {
      const key = `${c.materialKey}|${roughShape(c.batchGeo)}`;
      roughCounts.set(key, (roughCounts.get(key) ?? 0) + 1);
    }
    const byHash = new Map<string, THREE.BufferGeometry[]>();
    const canonical = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
    const canonicalOf = (geometry: THREE.BufferGeometry) => {
      let found = canonical.get(geometry);
      if (found) return found;
      const hash = geometryHash(geometry);
      const list = byHash.get(hash) ?? [];
      found = list.find((candidate) => sameGeometry(candidate, geometry));
      if (!found) {
        found = geometry;
        list.push(geometry);
        byHash.set(hash, list);
      }
      canonical.set(geometry, found);
      return found;
    };

    const groups = new Map<string, {
      geometry: THREE.BufferGeometry;
      sources: THREE.Mesh[];
      compoundPeers: (THREE.Mesh | null)[];
      lamp: LampSettings | null;
      proxy: ShaderProxy | null;
      proxyKey: string | null;
    }>();
    for (const { mesh, batchGeo, compoundPeer, materialKey, lamp, proxy, proxyKey } of candidates) {
      if ((roughCounts.get(`${materialKey}|${roughShape(batchGeo)}`) ?? 0) < this.minGroup) continue;
      const geometry = canonicalOf(batchGeo);
      const key = `${geometry.uuid}|${materialKey}`;
      const entry = groups.get(key);
      if (entry) {
        entry.sources.push(mesh);
        entry.compoundPeers.push(compoundPeer);
      } else {
        groups.set(key, { geometry, sources: [mesh], compoundPeers: [compoundPeer], lamp, proxy, proxyKey });
      }
    }

    for (const { geometry, sources, compoundPeers, lamp, proxy, proxyKey } of groups.values()) {
      if (sources.length < this.minGroup) continue;
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();

      let material = sources[0].material as THREE.Material;
      let batchGeometry = geometry;
      let proxyState: ProxyBatchState | null = null;
      let ownedMaterial: THREE.Material | null = null;
      let ownedGeometry: THREE.BufferGeometry | null = null;

      let mesh: THREE.InstancedMesh;
      try {
        if (proxy) {
          // Create the material before cloning geometry so an exception in createMaterial leaks nothing.
          material = proxy.createMaterial(sources[0].material as THREE.Material);
          ownedMaterial = material;
          ownedGeometry = geometry.clone();
          const attributes: THREE.InstancedBufferAttribute[] = [];
          for (const spec of proxy.attributes) {
            const instAttr = new THREE.InstancedBufferAttribute(new Float32Array(sources.length * spec.itemSize), spec.itemSize);
            instAttr.setUsage(THREE.DynamicDrawUsage);
            ownedGeometry.setAttribute(spec.name, instAttr);
            attributes.push(instAttr);
          }
          batchGeometry = ownedGeometry;
          proxyState = {
            proxy,
            key: proxyKey!,
            ownedGeometry,
            attributes,
            dirty: attributes.map(() => false),
          };
        } else if (lamp) {
          material = material.clone();
          ownedMaterial = material;
          (material as THREE.MeshBasicMaterial).color.setRGB(1, 1, 1);
        }

        mesh = withExportRole(new THREE.InstancedMesh(batchGeometry, material, sources.length), 'preview');
      } catch (error) {
        ownedGeometry?.dispose();
        ownedMaterial?.dispose();
        throw error;
      }
      mesh.name = proxy ? `Batch: ${proxy.name}` : `Batch: ${sources[0].name || sources[0].geometry.type}`;
      mesh.renderOrder = sources[0].renderOrder;
      mesh.userData.renderBatch = true;
      mesh.matrixAutoUpdate = false;
      mesh.boundingSphere = new THREE.Sphere();
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (lamp) {
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(sources.length * 3), 3);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      }
      const hasCompoundPeers = compoundPeers.some(Boolean);
      for (let i = 0; i < sources.length; i++) {
        sources[i].layers.set(BATCH_HIDDEN_LAYER);
        const peer = compoundPeers[i];
        if (peer) peer.layers.set(BATCH_HIDDEN_LAYER);
      }
      this.batches.push({
        mesh, sources, lampSettings: lamp, proxyState,
        localSphere: geometry.boundingSphere!.clone(),
        geometries: sources.map((source) => source.geometry),
        materials: sources.map((source) => source.material as THREE.Material),
        compoundPeers: hasCompoundPeers ? compoundPeers : null,
        compoundPeerGeometries: hasCompoundPeers ? compoundPeers.map((p) => p?.geometry ?? null) : null,
        released: sources.map(() => false),
      });
      this.group.add(mesh);
    }

    // Second pass: merge remaining un-instanced static opaque lit meshes inside non-animated
    // 'Venue' and 'Stage and PA' subtrees by shared material + vertex layout. Originals stay
    // untouched in the scene graph for GLB exports, framing, and unbatched parity (`setMode(false)`).
    for (const ownerName of ['Venue', 'Stage and PA']) {
      const ownerGroup = root.getObjectByName(ownerName);
      if (!ownerGroup) continue;
      const buckets = new Map<string, { material: THREE.Material; sources: THREE.Mesh[]; hasIndexed: boolean; hasNonIndexed: boolean }>();
      ownerGroup.traverse((node) => {
        if (!isBatchable(node)) return;
        const mesh = node as THREE.Mesh;
        if (mesh.layers.mask !== DEFAULT_LAYER_MASK) return;
        if (mesh.matrixWorld.determinant() <= 0) return;
        const mat = mesh.material as THREE.Material;
        if (!LIT_MATERIALS.has(mat.type)) return;
        const geo = mesh.geometry;
        if (geo.drawRange.start !== 0 || (geo.drawRange.count !== Infinity && geo.drawRange.count < (geo.index ? geo.index.count : geo.getAttribute('position').count))) {
          return;
        }
        const pos = geo.getAttribute('position');
        const norm = geo.getAttribute('normal');
        if (!pos || !norm) return;
        const attrNames = Object.keys(geo.attributes).sort();
        let interleaved = false;
        let layoutKey = `${mat.uuid}|`;
        for (const name of attrNames) {
          const a = geo.attributes[name] as Attribute;
          if ((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
            interleaved = true;
            break;
          }
          const ba = a as THREE.BufferAttribute;
          layoutKey += `${name}:${ba.itemSize}:${ba.normalized}:${ba.array.constructor.name},`;
        }
        if (interleaved) return;
        let bucket = buckets.get(layoutKey);
        if (!bucket) {
          bucket = { material: mat, sources: [], hasIndexed: false, hasNonIndexed: false };
          buckets.set(layoutKey, bucket);
        }
        bucket.sources.push(mesh);
        if (geo.index) bucket.hasIndexed = true;
        else bucket.hasNonIndexed = true;
      });

      for (const bucket of buckets.values()) {
        if (bucket.sources.length < 2) continue;
        const forceNonIndexed = bucket.hasIndexed && bucket.hasNonIndexed;
        const baked: THREE.BufferGeometry[] = [];
        try {
          for (const source of bucket.sources) {
            let clone = source.geometry.clone();
            if (forceNonIndexed && clone.index) {
              const expanded = clone.toNonIndexed();
              clone.dispose();
              clone = expanded;
            }
            clone.clearGroups();
            clone.applyMatrix4(source.matrixWorld);
            baked.push(clone);
          }
          const merged = mergeGeometries(baked, false);
          if (!merged) continue;
          merged.computeBoundingSphere();
          const mergedMesh = withExportRole(new THREE.Mesh(merged, bucket.material), 'preview');
          mergedMesh.name = `Batch: ${ownerName} ${bucket.material.name || bucket.material.type}`;
          mergedMesh.renderOrder = 0;
          mergedMesh.userData.renderBatch = true;
          mergedMesh.matrixAutoUpdate = false;
          const matrices = bucket.sources.map((s) => new Float32Array(s.matrixWorld.elements));
          for (const source of bucket.sources) source.layers.set(BATCH_HIDDEN_LAYER);
          this.venueMerges.push({
            mesh: mergedMesh,
            geometry: merged,
            material: bucket.material,
            ownedMaterial: false,
            sources: bucket.sources,
            sourceMaterials: bucket.sources.map(() => bucket.material),
            sourceSurfaceSnapshots: null,
            matrices,
            ownerGroup,
            released: false,
          });
          this.group.add(mergedMesh);
        } finally {
          for (const g of baked) g.dispose();
        }
      }

      if (ownerName === 'Venue') this.mergeSurfaces(ownerGroup);
    }

    this.sync();
  }

  /**
   * Cross-material surface merge: bake linear albedo + (roughness, metalness) per vertex for compatible
   * unmapped Standard surfaces, so a whole group draws once. `stage` also takes the shared rig materials.
   */
  private mergeSurfaces(ownerGroup: THREE.Object3D, stage = false) {
    const surfaceBuckets = new Map<string, {
      template: THREE.MeshStandardMaterial;
      pbrTag: VenuePbrTag | null;
      sources: THREE.Mesh[];
      matSet: Set<THREE.Material>;
    }>();
    ownerGroup.traverse((node) => {
      if (!isBatchable(node)) return;
      const mesh = node as THREE.Mesh;
      if (mesh.layers.mask !== DEFAULT_LAYER_MASK) return;
      if (mesh.matrixWorld.determinant() <= 0) return;
      const mat = mesh.material as THREE.Material;
      if (!isSafeVenueSurfaceMaterial(mat, stage)) return;
      const pbrTag = venuePbrTagOf(mat, stage);
      const geo = mesh.geometry;
      const pos = geo.getAttribute('position');
      const norm = geo.getAttribute('normal');
      if (!pos || !norm) return;
      if (
        (pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ||
        (norm as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
      ) {
        return;
      }
      const uv = pbrTag ? geo.getAttribute('uv') : undefined;
      if (pbrTag && (!uv || uv.itemSize !== 2 || uv.count !== pos.count || (uv as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute)) return;
      const colors = geo.getAttribute('color');
      if (mat.vertexColors && (colors?.itemSize !== 3 || colors.count !== pos.count)) return;
      if (geo.drawRange.start !== 0 || (geo.drawRange.count !== Infinity && geo.drawRange.count < (geo.index ? geo.index.count : pos.count))) return;
      const compatKey = `${mat.fog ? 1 : 0}|${mat.envMapIntensity}|${mat.toneMapped ? 1 : 0}|${mat.dithering ? 1 : 0}|${getShaderHookSignature(mat)}|${pbrTag ? `${pbrTag.k}:${pbrTag.l ? 1 : 0}` : ''}`;
      let bucket = surfaceBuckets.get(compatKey);
      if (!bucket) {
        bucket = { template: mat, pbrTag, sources: [], matSet: new Set() };
        surfaceBuckets.set(compatKey, bucket);
      }
      bucket.sources.push(mesh);
      bucket.matSet.add(mat);
    });

    const scratchColor = new THREE.Color();
    for (const bucket of surfaceBuckets.values()) {
      if (bucket.sources.length < 2 || (!stage && bucket.matSet.size < 2)) continue;
      const hasIndexed = bucket.sources.some((s) => Boolean(s.geometry.index));
      const hasNonIndexed = bucket.sources.some((s) => !s.geometry.index);
      const forceNonIndexed = hasIndexed && hasNonIndexed;
      const baked: THREE.BufferGeometry[] = [];
      const pbrTag = bucket.pbrTag;
      try {
        for (const source of bucket.sources) {
          const smat = source.material as THREE.MeshStandardMaterial;
          const srcPbr = venuePbrTagOf(smat, stage);
          let clone = source.geometry.clone();
          if (forceNonIndexed && clone.index) {
            const expanded = clone.toNonIndexed();
            clone.dispose();
            clone = expanded;
          }
          clone.clearGroups();
          // Strip extraneous attributes so every venue surface shares the exact minimal layout (keep uv for PBR buckets).
          for (const attrName of Object.keys(clone.attributes)) {
            if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'color' && !(pbrTag && attrName === 'uv')) {
              clone.deleteAttribute(attrName);
            }
          }
          clone.applyMatrix4(source.matrixWorld);
          const vCount = clone.getAttribute('position').count;
          const colors = new Float32Array(vCount * 3);
          const tint = smat.vertexColors ? clone.getAttribute('color') : undefined;
          const surface = new Float32Array(vCount * 2);
          const targetColor = srcPbr?.c !== undefined ? scratchColor.setHex(srcPbr.c) : smat.color;
          const cr = targetColor.r, cg = targetColor.g, cb = targetColor.b;
          const rough = srcPbr && !srcPbr.l && srcPbr.r !== undefined ? srcPbr.r : smat.roughness;
          const metal = smat.metalness;
          for (let v = 0; v < vCount; v++) {
            colors[v * 3] = cr * (tint ? tint.getX(v) : 1);
            colors[v * 3 + 1] = cg * (tint ? tint.getY(v) : 1);
            colors[v * 3 + 2] = cb * (tint ? tint.getZ(v) : 1);
            surface[v * 2] = rough;
            surface[v * 2 + 1] = metal;
          }
          clone.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          clone.setAttribute('aVenueSurface', new THREE.BufferAttribute(surface, 2));
          baked.push(clone);
        }
        const merged = mergeGeometries(baked, false);
        if (!merged) continue;
        merged.computeBoundingSphere();
        const mergedMat = createVenueSurfaceMaterial(bucket.template);
        copyShaderHooks(bucket.template, mergedMat);
        if (pbrTag && typeof window !== 'undefined' && typeof document !== 'undefined') {
          const t = bucket.template;
          Object.assign(mergedMat, { map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, aoMap: t.aoMap });
          mergedMat.userData.venuePbr = pbrTag;
          if (hasResolvedVenueMaps(t, Boolean(pbrTag.l))) {
            // The sources already carry their real PBR maps, so the async preset below would only re-assert this exact
            // state. Start from it (white multiplier over the baked tint, the sources' detail scales) so the first
            // frame after a rebuild matches the unbatched image instead of a dark placeholder.
            mergedMat.color.setHex(0xffffff);
            mergedMat.normalScale.copy(t.normalScale);
            mergedMat.aoMapIntensity = t.aoMapIntensity;
          } else {
            // Truly unloaded textures: keep the dark fallback until the preset resolves.
            mergedMat.color.setHex(0x38383c);
          }
          void import('./venuePbrTextures')
            .then((m) => {
              if (mergedMat.userData.__venuePbrDisposed) return true;
              return m.applyVenuePbrPreset(mergedMat, pbrTag.p, Boolean(pbrTag.l), { colorHex: 0xffffff, roughness: 1 });
            })
            .then((ok) => { if (!ok && !mergedMat.userData.__venuePbrDisposed) mergedMat.userData.__pbrFailed = true; })
            .catch(() => { if (!mergedMat.userData.__venuePbrDisposed) mergedMat.userData.__pbrFailed = true; });
        }
        const mergedMesh = withExportRole(new THREE.Mesh(merged, mergedMat), 'preview');
        mergedMesh.name = `Batch: ${stage ? 'Stage' : 'Venue'} ConsolidatedSurface`;
        mergedMesh.renderOrder = 0;
        mergedMesh.userData.renderBatch = true;
        mergedMesh.matrixAutoUpdate = false;
        const matrices = bucket.sources.map((s) => new Float32Array(s.matrixWorld.elements));
        const sourceMaterials = bucket.sources.map((s) => s.material as THREE.Material);
        const sourceSurfaceSnapshots = new Float32Array(bucket.sources.length * 6);
        const pbrTargets = pbrTag ? new Float32Array(bucket.sources.length * 4) : null;
        for (let si = 0; si < bucket.sources.length; si++) {
          const sm = sourceMaterials[si] as THREE.MeshStandardMaterial;
          const offset = si * 6;
          sourceSurfaceSnapshots.set([sm.color.r, sm.color.g, sm.color.b,
            sm.roughness, sm.metalness, Number(sm.vertexColors)], offset);
          if (pbrTargets) {
            const sp = venuePbrTagOf(sm, stage);
            const tc = sp?.c !== undefined ? scratchColor.setHex(sp.c) : sm.color;
            const tr = sp && !sp.l && sp.r !== undefined ? sp.r : sm.roughness;
            pbrTargets.set([tc.r, tc.g, tc.b, tr], si * 4);
          }
        }
        for (const source of bucket.sources) source.layers.set(BATCH_HIDDEN_LAYER);
        this.venueMerges.push({
          mesh: mergedMesh,
          geometry: merged,
          material: mergedMat,
          ownedMaterial: true,
          sources: bucket.sources,
          sourceMaterials,
          sourceSurfaceSnapshots,
          pbrTargets,
          matrices,
          ownerGroup,
          stageHooks: stage ? sourceMaterials.map(m => m.customProgramCacheKey) : undefined,
          released: false,
        });
        this.group.add(mergedMesh);
      } finally {
        for (const g of baked) g.dispose();
      }
    }
  }

  /**
   * Copy each original's world matrix (zero scale while hidden or detached), lamp colour or
   * shader-proxy attributes, and fit the batch's culling sphere around the instances that are shown.
   */
  sync() {
    this.lastSyncUploadBytes = 0;
    const root = this.root;
    for (const batch of this.batches) {
      const { mesh, sources, released, geometries, materials, compoundPeers, compoundPeerGeometries, lampSettings, proxyState, localSphere } = batch;
      const matrices = mesh.instanceMatrix.array as Float32Array;
      const colors = mesh.instanceColor?.array as Float32Array | undefined;
      const { x: cx, y: cy, z: cz } = localSphere.center;
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity, reach = 0;
      let matricesChanged = false, colorsChanged = false, anyShown = false;
      let firstShown: THREE.Material | null = null;
      for (let i = 0; i < sources.length; i++) {
        const source = sources[i];
        const material = source.material as THREE.Material;
        const peer = compoundPeers ? compoundPeers[i] : null;
        if (!released[i]) {
          let invalid = proxyState
            ? (source.geometry !== geometries[i] || material !== materials[i]
              || source.layers.mask !== HIDDEN_MASK
              || source.matrixWorld.determinant() < 0
              || !proxyState.proxy.match(material, source)
              || proxyState.proxy.key(material, source) !== proxyState.key)
            : (source.geometry !== geometries[i] || material !== materials[i]
              || source.layers.mask !== HIDDEN_MASK || source.renderOrder !== 0 || material.transparent
              || source.matrixWorld.determinant() < 0
              || (lampSettings !== null && !lampMatches(material, lampSettings)));
          if (!invalid && peer) {
            invalid = (
              peer.geometry !== compoundPeerGeometries![i] ||
              peer.material !== material ||
              peer.layers.mask !== HIDDEN_MASK ||
              peer.parent !== source.parent ||
              peer.visible !== source.visible ||
              !isIdentityMatrix(source.matrix) ||
              !isIdentityMatrix(peer.matrix)
            );
          }
          if (invalid) {
            // Something restyled, reordered or mirrored this part: draw it normally from now on.
            released[i] = true;
            if (source.layers.mask === HIDDEN_MASK) source.layers.set(0);
            if (peer && peer.layers.mask === HIDDEN_MASK) peer.layers.set(0);
          }
        }
        let shown = !released[i] && material.visible;
        let node: THREE.Object3D | null = source;
        while (shown && node && node !== root) {
          if (!node.visible) shown = false;
          node = node.parent;
        }
        if (node !== root) shown = false;
        const e = shown ? source.matrixWorld.elements : ZERO_SCALE;
        // Instance buffers are float32: compare rounded values so an unchanged part never re-uploads.
        const offset = i * 16;
        for (let k = 0; k < 16; k++) {
          const value = Math.fround(e[k]);
          if (matrices[offset + k] !== value) {
            matrices[offset + k] = value;
            matricesChanged = true;
          }
        }
        if (!shown) continue;
        anyShown = true;
        if (!firstShown) firstShown = material;
        const x = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
        const y = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
        const z = e[2] * cx + e[6] * cy + e[10] * cz + e[14];
        const scale = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6],
          e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
        reach = Math.max(reach, localSphere.radius * scale);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
        if (colors) {
          const color = (material as THREE.MeshBasicMaterial).color;
          const c = i * 3;
          const red = Math.fround(color.r), green = Math.fround(color.g), blue = Math.fround(color.b);
          if (colors[c] !== red || colors[c + 1] !== green || colors[c + 2] !== blue) {
            colors[c] = red; colors[c + 1] = green; colors[c + 2] = blue;
            colorsChanged = true;
          }
        }
        if (proxyState) {
          const specs = proxyState.proxy.attributes;
          for (let a = 0; a < specs.length; a++) {
            const spec = specs[a];
            const buf = proxyState.attributes[a].array as Float32Array;
            spec.write(material, PROXY_SCRATCH, 0);
            const base = i * spec.itemSize;
            for (let k = 0; k < spec.itemSize; k++) {
              const value = Math.fround(PROXY_SCRATCH[k]);
              if (buf[base + k] !== value) {
                buf[base + k] = value;
                proxyState.dirty[a] = true;
              }
            }
          }
        }
      }
      // Cull the batch as a whole: skip it when nothing is shown, else bound every shown instance.
      mesh.visible = anyShown;
      if (anyShown && mesh.boundingSphere) {
        mesh.boundingSphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        mesh.boundingSphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + reach;
      }
      if (anyShown && firstShown && proxyState?.proxy.sharedUniforms?.length) {
        const srcUniforms = (firstShown as THREE.ShaderMaterial).uniforms;
        const dstUniforms = (mesh.material as THREE.ShaderMaterial).uniforms;
        if (srcUniforms && dstUniforms) {
          for (const name of proxyState.proxy.sharedUniforms) {
            const srcVal = srcUniforms[name]?.value;
            const dstUniform = dstUniforms[name];
            if (!dstUniform || srcVal === undefined) continue;
            if (dstUniform.value && typeof dstUniform.value === 'object'
              && typeof (dstUniform.value as { copy?: unknown }).copy === 'function') {
              (dstUniform.value as { copy(v: unknown): void }).copy(srcVal);
            } else {
              dstUniform.value = srcVal;
            }
          }
        }
      }
      if (matricesChanged) {
        mesh.instanceMatrix.needsUpdate = true;
        this.lastSyncUploadBytes += (mesh.instanceMatrix.array as Float32Array).byteLength;
      }
      if (colorsChanged && mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
        this.lastSyncUploadBytes += (mesh.instanceColor.array as Float32Array).byteLength;
      }
      if (proxyState) {
        for (let a = 0; a < proxyState.attributes.length; a++) {
          if (proxyState.dirty[a]) {
            proxyState.attributes[a].needsUpdate = true;
            this.lastSyncUploadBytes += (proxyState.attributes[a].array as Float32Array).byteLength;
            proxyState.dirty[a] = false;
          }
        }
      }
    }

    // Keep merged static Venue / Stage-and-PA proxies in sync with visibility and source transforms.
    for (const merge of this.venueMerges) {
      if (merge.released) {
        merge.mesh.visible = false;
        continue;
      }
      let groupShown = merge.material.visible;
      let ancestor: THREE.Object3D | null = merge.ownerGroup;
      while (groupShown && ancestor && ancestor !== root) {
        if (!ancestor.visible) groupShown = false;
        ancestor = ancestor.parent;
      }
      if (ancestor !== root) groupShown = false;
      let invalidated = Boolean(merge.material.userData?.__pbrFailed);
      let rehooked = false;
      for (let i = 0; !invalidated && i < merge.sources.length; i++) {
        const s = merge.sources[i];
        const expectedMat = merge.sourceMaterials[i];
        if (
          s.layers.mask !== HIDDEN_MASK ||
          s.material !== expectedMat ||
          !expectedMat.visible ||
          !s.visible ||
          (merge.ownedMaterial && !merge.stageHooks && !isSafeVenueSurfaceMaterial(expectedMat))
        ) {
          invalidated = true;
          break;
        }
        if (merge.sourceSurfaceSnapshots) {
          const sm = expectedMat as THREE.MeshStandardMaterial;
          const off = i * 6;
          const snap = merge.sourceSurfaceSnapshots;
          const pt = merge.pbrTargets;
          if ((!eqSurface4(snap, off, sm) && (!pt || !eqSurface4(pt, i * 4, sm))) ||
              Math.fround(sm.metalness) !== snap[off + 4] || Number(sm.vertexColors) !== snap[off + 5]) {
            invalidated = true;
            break;
          }
        }
        if (merge.stageHooks && merge.stageHooks[i] !== expectedMat.customProgramCacheKey) rehooked = true;
        const cur = s.matrixWorld.elements;
        const snap = merge.matrices[i];
        for (let k = 0; k < 16; k++) {
          if (Math.fround(cur[k]) !== snap[k]) {
            invalidated = true;
            break;
          }
        }
        if (invalidated) break;
        let parent: THREE.Object3D | null = s.parent;
        while (parent && parent !== merge.ownerGroup) {
          if (!parent.visible) {
            invalidated = true;
            break;
          }
          parent = parent.parent;
        }
        if (invalidated || parent !== merge.ownerGroup) {
          invalidated = true;
          break;
        }
      }
      if (merge.stageHooks && (invalidated || rehooked) && root) {
        // A moved or hidden part: go back to one instanced draw per part. A new hook: merge again with it.
        if (invalidated) this.mergeStage = false;
        this.rebuild(root);
        return;
      }
      if (invalidated) {
        merge.released = true;
        merge.mesh.visible = false;
        for (const s of merge.sources) {
          if (s.layers.mask === HIDDEN_MASK) s.layers.set(0);
        }
        this.onMerge?.();
      } else {
        merge.mesh.visible = groupShown;
      }
    }
  }

  /** Return every original to normal rendering and free instance buffers, proxy geometries and material copies. */
  clear() {
    this.built = false;
    for (const { mesh, sources, compoundPeers, released, lampSettings, proxyState } of this.batches) {
      sources.forEach((source, i) => {
        if (!released[i] && source.layers.mask === HIDDEN_MASK) source.layers.set(0);
        const peer = compoundPeers ? compoundPeers[i] : null;
        if (!released[i] && peer && peer.layers.mask === HIDDEN_MASK) peer.layers.set(0);
      });
      mesh.removeFromParent();
      mesh.dispose();
      if (proxyState) {
        proxyState.ownedGeometry.dispose();
        (mesh.material as THREE.Material).dispose();
      } else if (lampSettings) {
        (mesh.material as THREE.Material).dispose();
      }
    }
    this.batches = [];
    for (const merge of this.venueMerges) {
      if (!merge.released) {
        for (const source of merge.sources) {
          if (source.layers.mask === HIDDEN_MASK) source.layers.set(0);
        }
      }
      merge.mesh.removeFromParent();
      merge.geometry.dispose();
      if (merge.ownedMaterial) {
        // Late PBR callbacks for this batch must not touch (or flag) a material the renderer has released.
        merge.material.userData.__venuePbrDisposed = true;
        merge.material.dispose();
      }
    }
    this.venueMerges = [];
  }

  /** Turn batching off (originals render one by one) or back on for the last root. */
  setEnabled(enabled: boolean) {
    this.setMode(enabled, this.proxiesEnabled);
  }

  stats(): BatcherStats {
    let instances = 0, released = 0, proxied = 0;
    for (const batch of this.batches) {
      const batchReleased = batch.released.filter(Boolean).length;
      instances += batch.sources.length;
      released += batchReleased;
      if (batch.proxyState) proxied += batch.sources.length - batchReleased;
    }
    return { batches: this.batches.length, instances, released, proxied };
  }

  venueMergeStats(): VenueMergeStats {
    let batches = 0;
    let sources = 0;
    for (const merge of this.venueMerges) {
      if (!merge.released) {
        batches += 1;
        sources += merge.sources.length;
      }
    }
    return { batches, sources, drawsSaved: Math.max(0, sources - batches) };
  }

  dispose() {
    this.clear();
    this.root = null;
    this.scene.onBeforeRender = this.previousHook;
    this.group.removeFromParent();
  }
}
