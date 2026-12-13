import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { validateUserGlb } from '../data/userGlb';
import { withExportRole } from './exportRole';
import { countTriangles, type FixtureGearTarget } from './fixtureModels';
import { detachHeightHazeHook, HEIGHT_HAZE_HOOK_ID } from './heightHaze';
import { BATCH_HIDDEN_LAYER, registerCompoundBatch } from './renderBatcher';
import { copyShaderHooks, hasShaderHook, registerShaderHook } from './shaderHookRegistry';

const limits = {
  'fx-head-bmfl': 1400,
  'fx-head-macultra': 1400,
  'fx-head-megapointe': 1400,
  'fx-head-perseo': 1400,
  'fx-head-sharpy': 1400,
  'fx-head-t1': 1400,
  'fx-head-wash19': 2200,
  'fx-head-wash7': 1600,
  'fx-yoke-round': 600,
  'fx-yoke-slim': 300,
  'fx-yoke-straight': 600,
  'fx-base-small': 600,
  head: 1500,
  'head-base': 900,
} as const;

type AssetId = keyof typeof limits;
type Part = 'base' | 'yoke' | 'head';
type Housing = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

const headIds: Readonly<Record<string, AssetId>> = {
  'robe-bmfl-spot': 'fx-head-bmfl',
  'robe-bmfl-followspot': 'fx-head-bmfl',
  'martin-mac-ultra-performance': 'fx-head-macultra',
  'robe-megapointe': 'fx-head-megapointe',
  'ayrton-perseo-profile': 'fx-head-perseo',
  'claypaky-sharpy': 'fx-head-sharpy',
  'robe-t1-profile': 'fx-head-t1',
  'robe-spiider': 'fx-head-wash19',
  'martin-mac-aura-xb': 'fx-head-wash7',
  'martin-mac-aura-xip': 'fx-head-wash7',
  'legacy:beam': 'fx-head-sharpy',
  'legacy:floor_beam': 'fx-head-sharpy',
  'legacy:wash': 'fx-head-wash7',
};

function selectAssets(target: FixtureGearTarget): Record<Part, AssetId> | undefined {
  const spec = target.parts.spec;
  if (spec.motion !== 'pan-tilt' || !spec.yoke) return;
  return {
    base: spec.base.w <= 0.4 ? 'fx-base-small' : 'head-base',
    yoke: spec.yoke.armW < 0.06 ? 'fx-yoke-slim' : spec.family === 'moving-wash' ? 'fx-yoke-round' : 'fx-yoke-straight',
    head: headIds[spec.id] ?? 'head',
  };
}

export function validateGearGlb(bytes: ArrayBuffer | Uint8Array, id: AssetId) {
  const stats = validateUserGlb(bytes);
  if (stats.meshes !== 1 || stats.primitives !== 1 || stats.materials !== 1 || stats.nodes !== 1 ||
      stats.textureCount !== 1 || stats.decodedTextureBytes > 2 * 1024 * 1024 ||
      stats.drawCallsPerView !== 1 || stats.triangles < 1 || stats.trianglesPerView > limits[id] ||
      !stats.boundsKnown || stats.fallbackMaterialIndices.length) {
    throw new Error('Invalid gear housing mesh, material, texture or triangle count.');
  }
  return stats;
}

function releaseHousing(housing: Housing) {
  housing.geometry.dispose();
  const texture = housing.material.map;
  texture?.dispose();
  if (typeof ImageBitmap !== 'undefined' && texture?.image instanceof ImageBitmap) texture.image.close();
  housing.material.dispose();
}

async function loadHousing(id: AssetId, signal: AbortSignal): Promise<Housing> {
  // Web gear files load on demand. A disconnected PWA can draw the procedural rig
  // immediately, while the packaged Desktop can still read its local app protocol.
  if (!navigator.onLine && /^https?:$/.test(location.protocol)) throw new Error('Gear assets are unavailable offline.');
  const response = await fetch(new URL('models/gear/prop-' + id + '.glb',
    new URL(import.meta.env.BASE_URL, document.baseURI)), { signal, redirect: 'error' });
  if (!response.ok) throw new Error('Gear housing request failed.');
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  validateGearGlb(bytes, id);
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(() => { throw new Error('Gear textures must be embedded in their GLB.'); });
  const loader = new GLTFLoader(manager);
  let texture: THREE.Texture | undefined;
  loader.register(parser => ({
    name: 'StageForgeGearTexture',
    async loadTexture(index) {
      const image = parser.json.images[parser.json.textures[index].source];
      const buffer: ArrayBuffer = await parser.getDependency('bufferView', image.bufferView);
      signal.throwIfAborted();
      const bitmap = await createImageBitmap(new Blob([buffer], { type: image.mimeType }), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      });
      if (signal.aborted) {
        bitmap.close();
        signal.throwIfAborted();
      }
      texture = new THREE.Texture(bitmap);
      texture.flipY = false;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.needsUpdate = true;
      return texture;
    },
  }));
  let mesh: Housing | undefined;
  try {
    const { scene } = await loader.parseAsync(bytes, '');
    mesh = scene.children[0] as Housing | undefined;
    signal.throwIfAborted();
    if (!mesh?.isMesh || !mesh.material.isMeshStandardMaterial || !texture || mesh.material.map !== texture ||
        !mesh.geometry.hasAttribute('normal') || !mesh.geometry.hasAttribute('uv') ||
        countTriangles(mesh.geometry) > limits[id]) throw new Error('Gear housing decode failed.');
    mesh.updateMatrix();
    mesh.geometry.applyMatrix4(mesh.matrix);
    return mesh;
  } catch (error) {
    if (mesh?.isMesh) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    texture?.dispose();
    const bitmap = texture?.image;
    if (bitmap instanceof ImageBitmap) bitmap.close();
    throw error;
  }
}

export function fitGearGeometry(source: THREE.BufferGeometry, part: Part, target: FixtureGearTarget) {
  const { parts, isFloor } = target;
  const { spec } = parts;
  const geometry = source.clone();
  const direction = isFloor ? 1 : -1;
  if (part === 'head') geometry.rotateX(-direction * Math.PI / 2);
  else if (!isFloor) geometry.rotateZ(Math.PI);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const size = bounds.getSize(new THREE.Vector3());
  if ([size.x, size.y, size.z].some(value => !Number.isFinite(value) || value <= 0)) {
    geometry.dispose();
    throw new Error('Gear housing has a degenerate envelope.');
  }
  const center = bounds.getCenter(new THREE.Vector3());
  geometry.translate(-center.x, -center.y, -center.z);

  if (part === 'head') {
    const length = spec.head.len;
    geometry.scale((spec.head.width ?? spec.head.dia) / size.x, length / size.y, spec.head.dia / size.z);
    geometry.translate(0, direction * (parts.lensOffsetY - 0.008 - length / 2), 0);
  } else if (part === 'base') {
    const { w, h, d } = spec.base;
    geometry.scale(w / size.x, h / size.y, d / size.z);
    geometry.translate(0, direction * (h / 2 + (isFloor ? 0.018 : 0)), 0);
  } else {
    const yoke = spec.yoke!;
    const height = Math.max(parts.headY + 0.02, yoke.armH);
    geometry.scale((yoke.gap + 2 * yoke.armW) / size.x, height / size.y, yoke.armD / size.z);
    geometry.translate(0, direction * height / 2, 0);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

interface FittedHousing {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  mount?: THREE.BufferGeometry;
  compound?: THREE.BufferGeometry;
}

function followHardwareHaze(hardware: THREE.MeshStandardMaterial, material: THREE.MeshStandardMaterial) {
  let version = -1;
  const sync = () => {
    if (hardware.version === version) return;
    version = hardware.version;
    if (hasShaderHook(hardware, HEIGHT_HAZE_HOOK_ID)) copyShaderHooks(hardware, material);
    else detachHeightHazeHook(material);
  };
  sync();
  material.onBeforeRender = sync;
}

function fitHousing(source: Housing, part: Part, target: FixtureGearTarget): FittedHousing {
  const geometry = fitGearGeometry(source.geometry, part, target);
  if (part !== 'base') return { geometry, material: source.material };

  // The base and clamp still use one instanced draw. Offset the clamp UVs into a
  // separate range so its hardware atlas can be sampled without modifying either texture.
  const hardware = target.mount.material;
  const material = source.material.clone();
  registerShaderHook(material, {
    id: 'gear-base-mount',
    cacheKey: '|gear-base-mount',
    order: 10,
    patch(shader) {
      shader.uniforms.gearMountMap = { value: hardware.map };
      shader.uniforms.gearMountColor = { value: hardware.color };
      shader.uniforms.gearMountTextured = { value: hardware.map !== null };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform sampler2D gearMountMap;\nuniform vec3 gearMountColor;\nuniform bool gearMountTextured;')
        .replace('#include <map_fragment>', [
          'if (vMapUv.x > 1.5) {',
          '  vec2 mountUv = vMapUv - vec2(2.0, 0.0);',
          '  diffuseColor.rgb = gearMountColor * (gearMountTextured ? texture2D(gearMountMap, mountUv).rgb : vec3(1.0));',
          '} else {',
          '#include <map_fragment>',
          '}',
        ].join('\n'));
    },
  });

  const mount = target.mount.geometry.clone();
  const uv = mount.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + 2);
  const baseTriangles = geometry.index ? geometry.toNonIndexed() : geometry;
  const mountTriangles = mount.index ? mount.toNonIndexed() : mount;
  const compound = mergeGeometries([baseTriangles, mountTriangles]);
  if (baseTriangles !== geometry) baseTriangles.dispose();
  if (mountTriangles !== mount) mountTriangles.dispose();
  if (!compound) {
    material.dispose();
    geometry.dispose();
    mount.dispose();
    throw new Error('Gear base and clamp have incompatible geometry.');
  }
  return { geometry, material, mount, compound };
}

interface Swap {
  original: THREE.Mesh;
  preview: THREE.Mesh;
  layerMask: number;
}

export class GearModels {
  private readonly controller = new AbortController();
  private readonly source = new Map<AssetId, Promise<Housing | undefined>>();
  private readonly loaded = new Set<Housing>();
  private readonly fitted = new Map<string, FittedHousing | null>();
  private readonly swaps: Swap[] = [];
  private targets: readonly FixtureGearTarget[] = [];

  constructor(
    private readonly updateBatches: (change: () => void) => void,
    private readonly load = loadHousing,
  ) {}

  get housingCount() {
    return this.swaps.length;
  }

  setTargets(targets: readonly FixtureGearTarget[]) {
    this.targets = targets;
    const desired = targets.map(target => ({ target, assets: selectAssets(target) }))
      .filter(item => item.assets !== undefined);
    if (!desired.length) return;
    const ready = Promise.all(desired.map(async ({ target, assets }) => ({
      target,
      parts: await Promise.all(Object.entries(assets!).map(async ([part, id]) => ({
        part: part as Part, source: await this.getSource(id),
      }))),
    })));
    void ready.then(rows => {
      if (this.controller.signal.aborted || this.targets !== targets ||
          !rows.some(row => row.parts.some(part => part.source))) return;
      this.updateBatches(() => {
        this.clearSwaps();
        for (const { target, parts } of rows) for (const { part, source } of parts) {
          if (source) this.swap(target, part, source);
        }
      });
    });
  }

  private getSource(id: AssetId) {
    let pending = this.source.get(id);
    if (!pending) {
      pending = this.load(id, this.controller.signal).then(housing => {
        if (this.controller.signal.aborted) {
          releaseHousing(housing);
          return undefined;
        }
        this.loaded.add(housing);
        return housing;
      }, () => {
        this.source.delete(id);
        return undefined;
      });
      this.source.set(id, pending);
    }
    return pending;
  }

  private swap(target: FixtureGearTarget, part: Part, source: Housing) {
    const key = target.parts.spec.id + '|' + Number(target.isFloor) + '|' + part;
    let fitted = this.fitted.get(key);
    if (fitted === undefined) {
      try {
        fitted = fitHousing(source, part, target);
        followHardwareHaze(target[part].material, fitted.material);
      }
      catch { fitted = null; }
      this.fitted.set(key, fitted);
    }
    if (!fitted) return;
    const preview = this.replace(target[part], fitted.geometry, fitted.material);
    if (fitted.mount && fitted.compound) {
      const mount = this.replace(target.mount, fitted.mount, fitted.material);
      registerCompoundBatch(preview, mount, fitted.compound);
    }
  }

  private replace(original: Housing, geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial) {
    const preview = withExportRole(new THREE.Mesh(geometry, material), 'preview');
    // Match the procedural names so Hero Shadows preserves the original caster policy.
    preview.name = original.name;
    preview.matrixAutoUpdate = false;
    this.swaps.push({ original, preview, layerMask: original.layers.mask });
    // The editor's raycaster still picks procedural fixture parts on this layer.
    original.layers.set(BATCH_HIDDEN_LAYER);
    original.parent!.add(preview);
    return preview;
  }

  clearTargets() {
    this.targets = [];
    this.clearSwaps();
  }

  private clearSwaps() {
    for (const { original, preview, layerMask } of this.swaps) {
      preview.removeFromParent();
      original.layers.mask = layerMask;
    }
    this.swaps.length = 0;
  }

  dispose(restoreBatches: boolean) {
    this.controller.abort();
    if (restoreBatches && this.swaps.length) this.updateBatches(() => this.clearTargets());
    else this.clearTargets();
    for (const fitted of this.fitted.values()) {
      if (!fitted) continue;
      fitted.geometry.dispose();
      fitted.mount?.dispose();
      if (fitted.compound) {
        fitted.compound.dispose();
        fitted.material.dispose();
      }
    }
    this.loaded.forEach(releaseHousing);
    this.fitted.clear();
    this.loaded.clear();
    this.source.clear();
  }
}
