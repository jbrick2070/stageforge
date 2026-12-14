import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CatalogBodyFamily, HardwareType } from '../data/equipmentCatalog';
import type { SpectacleDocument } from '../types/spectacleTypes';
import { validateUserGlb } from '../data/userGlb';
import { exportRoleOf, withExportRole } from './exportRole';
import { countTriangles, resolveModelSpec, type FixtureGearPreview, type FixtureGearTarget, type ModelSpec } from './fixtureModels';
import { detachHeightHazeHook, HEIGHT_HAZE_HOOK_ID } from './heightHaze';
import type { LocalCellDescriptor } from './multiCellFaces';
import { BATCH_HIDDEN_LAYER, registerCompoundBatch, type RenderBatcher } from './renderBatcher';
import { copyShaderHooks, hasShaderHook, registerShaderHook } from './shaderHookRegistry';
import { assemblyLimits, createAssemblyModel, discoverGearAssemblies, type AssemblyContext, type GearAssembly } from './gearAssemblies';

const limits = {
  ...assemblyLimits,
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
  'fx-atme': 900,
  'fx-atomic': 900,
  'fx-bar-base': 500,
  'fx-bar-head': 1200,
  'fx-co2': 900,
  'fx-jdc1': 1400,
  'fx-laser-big': 1400,
  'fx-laser-club': 1200,
  'fx-molefay': 1400,
  'fx-par-can': 1200,
  'fx-par-source': 900,
  'fx-strike4': 5000,
  'fx-theone': 2500,
  'fx-unique': 900,
  'fx-viper': 1000,
  'fx-zr45': 1000,
  blinder: 1500,
  par: 1200,
  strobe: 900,
  laser: 1200,
  'co2-jet': 900,
  fogger: 900,
  hazer: 1000,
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
  'martin-mac-aura-xb': 'fx-head-wash19',
  'martin-mac-aura-xip': 'fx-head-wash7',
  'robe-ledbeam-150': 'fx-head-wash7',
  'chauvet-rogue-r1-beamwash': 'fx-head-wash7',
  'legacy:beam': 'fx-head-sharpy',
  'legacy:floor_beam': 'fx-head-sharpy',
  'legacy:wash': 'fx-head-wash19',
};

interface FamilyHousings {
  bodyName?: string;
  fallback: AssetId;
  models: Readonly<Record<string, AssetId>>;
}

const familyHousings: Partial<Record<CatalogBodyFamily, FamilyHousings>> = {
  'led-par': { fallback: 'par', models: {
    'chauvet-colorado-1-quad-zoom': 'fx-par-can',
    'etc-colorsource-par': 'fx-par-source',
  } },
  'led-batten': { fallback: 'fx-bar-head', models: {
    'chauvet-colorado-pxl-bar-16': 'fx-bar-head',
    'glp-impression-x4-bar-20': 'fx-bar-head',
  } },
  'strobe-panel': { bodyName: 'Strobe housing', fallback: 'strobe', models: {
    'glp-jdc1': 'fx-jdc1',
    'martin-atomic-3000-led': 'fx-atomic',
  } },
  'blinder-4lite': { bodyName: 'Blinder housing', fallback: 'blinder', models: {
    'mole-richardson-molefay-4lite': 'fx-molefay',
    'chauvet-strike-4': 'fx-strike4',
  } },
  'hazer-box': { bodyName: 'Hazer chassis', fallback: 'hazer', models: {
    'mdg-atme': 'fx-atme',
    'mdg-theone': 'fx-theone',
    'look-solutions-unique-21': 'fx-unique',
  } },
  'fogger-box': { bodyName: 'Fogger chassis', fallback: 'fogger', models: {
    'martin-jem-zr45': 'fx-zr45',
    'look-solutions-viper-nt': 'fx-viper',
  } },
  'co2-jet': { bodyName: 'CO2 jet body', fallback: 'co2-jet', models: {
    'magicfx-co2jet-ii': 'fx-co2',
  } },
  'laser-head': { bodyName: 'Laser chassis', fallback: 'laser', models: {
    'laserworld-cs-500g': 'fx-laser-club',
    'unity-raw-1-7': 'fx-laser-club',
    'laserworld-ds-3000rgb': 'fx-laser-club',
    'kvant-clubmax': 'fx-laser-club',
    'laserworld-pl-10000rgb': 'fx-laser-big',
    'kvant-spectrum': 'fx-laser-big',
  } },
};

function selectBody(family: FamilyHousings, catalogId?: string) {
  return catalogId && Object.hasOwn(family.models, catalogId) ? family.models[catalogId] : family.fallback;
}

function selectAssets(target: FixtureGearTarget, catalogId?: string): Partial<Record<Part, AssetId>> {
  const spec = target.parts.spec;
  // Keep the original PAR base and yoke between the mount and the tilt pivot.
  if (spec.family === 'led-par') return { head: selectBody(familyHousings['led-par']!, catalogId) };
  if (spec.family === 'led-batten') return {
    base: 'fx-bar-base', head: selectBody(familyHousings['led-batten']!, catalogId),
  };
  if (spec.motion !== 'pan-tilt' || !spec.yoke) return {};
  return {
    base: spec.base.w <= 0.4 ? 'fx-base-small' : 'head-base',
    yoke: spec.yoke.armW < 0.06 ? 'fx-yoke-slim' : spec.family === 'moving-wash' ? 'fx-yoke-round' : 'fx-yoke-straight',
    head: headIds[spec.id] ?? 'head',
  };
}

// Width, height and depth in millimetres from assets-src/gear/fixtures-real.json.
// CS-500G and Spectrum dimensions are unconfirmed, so they use the authored envelope.
const dimensions: Readonly<Partial<Record<string, readonly [number, number, number]>>> = {
  'chauvet-colorado-1-quad-zoom': [236, 357, 190],
  'etc-colorsource-par': [203, 310, 240],
  'chauvet-colorado-pxl-bar-16': [1000, 273, 139],
  'glp-impression-x4-bar-20': [1000, 240, 100],
  'glp-jdc1': [390, 251, 150],
  'martin-atomic-3000-led': [425, 240, 245],
  'mole-richardson-molefay-4lite': [356, 279, 111],
  'chauvet-strike-4': [362, 362, 163],
  'mdg-atme': [180, 300, 685],
  // The model includes the touring cradle described in the dimensions record.
  'mdg-theone': [760, 1060, 610],
  'look-solutions-unique-21': [250, 250, 470],
  'martin-jem-zr45': [395, 306, 602],
  'look-solutions-viper-nt': [230, 240, 470],
  'magicfx-co2jet-ii': [290, 200, 290],
  'unity-raw-1-7': [192, 126, 238],
  'laserworld-ds-3000rgb': [215, 142, 210],
  'kvant-clubmax': [255, 168, 359],
  'laserworld-pl-10000rgb': [240, 207, 345],
};

function realEnvelope(spec: ModelSpec) {
  const mm = dimensions[spec.id];
  return mm ? { w: mm[0] / 1000, h: mm[1] / 1000, d: mm[2] / 1000 } : spec.envelope;
}

interface StaticTarget {
  body: Housing;
  spec: ModelSpec;
  id: AssetId;
  onDeck: boolean;
  mountY: number;
}

function staticTargets(root: THREE.Group | undefined) {
  const targets: StaticTarget[] = [];
  root?.traverse(node => {
    const body = node as Housing;
    const fixture = body.parent;
    if (!body.isMesh || !fixture?.userData.unitId || exportRoleOf(body) !== 'stage') return;
    const { catalogId, kind } = fixture.userData as { catalogId?: string; kind: HardwareType };
    const onDeck = kind === 'co2' || kind === 'smoke' || kind === 'hazer';
    if (!onDeck && kind !== 'laser' && kind !== 'floor_laser' && kind !== 'strobe' && kind !== 'blinder') return;
    const spec = resolveModelSpec(kind, catalogId);
    const family = familyHousings[spec.family];
    if (family?.bodyName === body.name) {
      targets.push({ body, spec, id: selectBody(family, catalogId), onDeck, mountY: fixture.userData.mountOffsetY || 0 });
    }
  });
  return targets;
}

export function validateGearGlb(bytes: ArrayBuffer | Uint8Array, id: AssetId) {
  const stats = validateUserGlb(bytes);
  const textureLimit = id === 'dj-booth' || id === 'barricade' ? Math.ceil(2048 ** 2 * 4 * 1.34)
    : id === 'castle' ? Math.ceil(1024 ** 2 * 4 * 1.34) : 2 * 1024 * 1024;
  if (stats.meshes !== 1 || stats.primitives !== 1 || stats.materials !== 1 || stats.nodes !== 1 ||
      stats.textureCount !== 1 || stats.decodedTextureBytes > textureLimit ||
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
        ...(id === 'dj-booth' || id === 'barricade' ? { resizeWidth: 1024, resizeHeight: 1024 } : {}),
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
  const size = centerHousing(geometry);

  if (part === 'head') {
    const par = spec.family === 'led-par' ? realEnvelope(spec) : undefined;
    const length = par?.d ?? spec.head.len;
    geometry.scale((par?.w ?? spec.head.width ?? spec.head.dia) / size.x, length / size.y, (par?.h ?? spec.head.dia) / size.z);
    // PAR GLBs include the bracket below the aperture in the stock face plane.
    const bracketOffset = par ? direction * par.h * 0.15 : 0;
    geometry.translate(0, direction * (parts.lensOffsetY - 0.008 - length / 2), bracketOffset);
  } else if (part === 'base') {
    const bar = spec.family === 'led-batten' ? realEnvelope(spec) : undefined;
    const w = bar?.w ?? spec.base.w;
    const h = bar ? spec.pivotY : spec.base.h;
    const d = bar?.d ?? spec.base.d;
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

function centerHousing(geometry: THREE.BufferGeometry) {
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const size = bounds.getSize(new THREE.Vector3());
  if ([size.x, size.y, size.z].some(value => !Number.isFinite(value) || value <= 0)) {
    geometry.dispose();
    throw new Error('Gear housing has a degenerate envelope.');
  }
  const center = bounds.getCenter(new THREE.Vector3());
  geometry.translate(-center.x, -center.y, -center.z);
  return size;
}

function fitStaticGearGeometry(source: THREE.BufferGeometry, { body, spec, onDeck, id, mountY }: StaticTarget) {
  const geometry = source.clone();
  const panel = spec.family === 'strobe-panel' || spec.family === 'blinder-4lite';
  if (panel) geometry.rotateZ(Math.PI);
  const size = centerHousing(geometry);
  const envelope = id.startsWith('fx-') ? realEnvelope(spec) : spec.envelope;
  let width = envelope.w;
  // Fit the installed CO₂ nozzle extension up to the existing plume origin.
  const height = spec.family === 'co2-jet' ? spec.envelope.h : envelope.h;
  const depth = envelope.d;
  let bottom = 0;
  let top = height;
  let front = depth / 2;
  if (!onDeck) {
    const optics = new THREE.Box3();
    const bounds = new THREE.Box3();
    for (const sibling of body.parent!.children) {
      const face = sibling as THREE.Mesh;
      if (face === body || !face.isMesh || exportRoleOf(face) !== 'stage') continue;
      if (face.matrixAutoUpdate) face.updateMatrix();
      if (!face.geometry.boundingBox) face.geometry.computeBoundingBox();
      optics.union(bounds.copy(face.geometry.boundingBox!).applyMatrix4(face.matrix));
    }
    front = panel ? spec.head.dia / 2 : spec.base.d / 2;
    width = Math.max(width, 2 * Math.max(-optics.min.x, optics.max.x) + 0.004);
    if (mountY) {
      top = mountY;
      bottom = Math.min(top - height, optics.min.y - 0.004);
    } else {
      // The laser root sits half a chassis above the deck, including foot clearance.
      bottom = -spec.base.h / 2 - 0.02;
      top = Math.max(bottom + height, optics.max.y + 0.004);
    }
  }
  geometry.scale(width / size.x, (top - bottom) / size.y, depth / size.z);
  geometry.translate(0, (top + bottom) / 2, front - depth / 2);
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

/** Physical lens centres in the same face axes as the live pixel overlays. */
export function fixtureLensCells(spec: ModelSpec, faceRadius: number, localCells: readonly LocalCellDescriptor[] = []) {
  const count = spec.head.kind === 'stub-cells' ? spec.head.cells?.[0] : undefined;
  const rings = count === 19 ? 2 : count === 7 ? 1 : 0;
  if (!rings) return [];
  const beamCells = localCells.filter(cell => cell.group === 'beam');
  if (beamCells.length) {
    return beamCells.map(cell => ({ x: cell.localX, y: cell.localY, radius: cell.halfWidth }));
  }
  const pitch = faceRadius / (rings + 0.5);
  const cells = [{ x: 0, y: 0, radius: pitch * 0.44 }];
  for (let ring = 1; ring <= rings; ring++) {
    for (let side = 0; side < 6; side++) {
      const angle = side * Math.PI / 3;
      for (let step = 0; step < ring; step++) {
        cells.push({
          x: pitch * ((ring - step) * Math.cos(angle) + step * Math.cos(angle + Math.PI / 3)),
          y: pitch * ((ring - step) * Math.sin(angle) + step * Math.sin(angle + Math.PI / 3)),
          radius: pitch * 0.44,
        });
      }
    }
  }
  return cells;
}

interface Swap {
  original: THREE.Mesh;
  preview?: THREE.Mesh;
  layerMask: number;
}

export class GearModels {
  private readonly controller = new AbortController();
  private readonly source = new Map<AssetId, Promise<Housing | undefined>>();
  private readonly loaded = new Set<Housing>();
  private readonly fitted = new Map<string, FittedHousing | null>();
  private readonly cellFaces = new Map<string, THREE.BufferGeometry>();
  private readonly swaps: Swap[] = [];
  private readonly assemblyModels = new Map<GearAssembly['id'], Housing | null>();
  private readonly assemblies: {
    parent: THREE.Object3D;
    preview: THREE.Object3D;
    originals: { mesh: THREE.Mesh; mask: number }[];
    dispose?: () => void;
  }[] = [];
  private targets: readonly FixtureGearTarget[] = [];
  private scene: THREE.Object3D | null = null;
  private engine?: Omit<AssemblyContext, 'rig'> & {
    rigGroup: THREE.Group;
    currentRig?: AssemblyContext['rig'];
    spectacleInput?: readonly [SpectacleDocument | null | undefined, unknown];
  };
  private reconcile?: () => void;
  private queued = false;

  constructor(
    private readonly updateBatches: (change: () => void) => void,
    private readonly load = loadHousing,
    engine?: object,
  ) {
    this.engine = engine as GearModels['engine'];
    this.scene = this.engine?.rigGroup.parent ?? null;
    this.scene?.addEventListener('childadded', this.sceneryChanged);
    this.scene?.addEventListener('childremoved', this.sceneryChanged);
  }

  static studio(batcher: RenderBatcher, engine: object) {
    return new GearModels(change => {
      batcher.clear();
      change();
      batcher.rebuild((engine as { rigGroup: THREE.Group }).rigGroup);
    }, loadHousing, engine);
  }

  get housingCount() {
    return this.assemblies.length +
      this.swaps.filter(({ preview }) => preview?.material instanceof THREE.MeshStandardMaterial).length;
  }

  private sceneryChanged = ({ child }: { child: THREE.Object3D }) => {
    if (!child.userData.scenicProp) return;
    if (!child.parent) this.removeAssembly(child);
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.reconcile?.();
    });
  };

  setFixtures(fixtures: Parameters<FixtureGearPreview['setTargets']>[0], root = this.engine?.rigGroup) {
    this.reconcile = () => this.setFixtures(fixtures, root);
    const layouts = new Map(fixtures.map(({ gear, localCells }) => [gear, localCells]));
    const context = this.engine && { rig: this.engine.currentRig, mats: this.engine.mats, roofY: this.engine.roofY,
      spectacle: this.engine.spectacleInput?.[0] };
    this.setTargets(fixtures.map(fixture => fixture.gear), root, layouts, context);
  }

  setTargets(
    targets: readonly FixtureGearTarget[], root?: THREE.Group,
    layouts?: ReadonlyMap<FixtureGearTarget, readonly LocalCellDescriptor[]>,
    context?: AssemblyContext,
  ) {
    this.targets = targets;
    const bodies = staticTargets(root);
    const assemblies = root && context ? discoverGearAssemblies(root, context) : [];
    if (!targets.length && !bodies.length && !assemblies.length && !this.swaps.length && !this.assemblies.length) return;
    const moving = Promise.all(targets.map(async target => ({
      target,
      parts: await Promise.all(Object.entries(selectAssets(target, target.base.parent?.userData.catalogId)).map(async ([part, id]) => ({
        part: part as Part, id, source: await this.getSource(id),
      }))),
    })));
    const fixed = Promise.all(bodies.map(async target => ({
      target, source: await this.getSource(target.id),
    })));
    const scenery = Promise.all(assemblies.map(async target => ({ target, source: await this.getSource(target.id) })));
    void Promise.all([moving, fixed, scenery]).then(([rows, bodies, scenery]) => {
      if (this.controller.signal.aborted || this.targets !== targets) return;
      this.updateBatches(() => {
        this.clearSwaps();
        for (const { target, parts } of rows) {
          this.swapLensFace(target, layouts?.get(target));
          for (const { part, id, source } of parts) {
            if (source) this.swap(target, part, id, source);
          }
        }
        for (const { target, source } of bodies) {
          if (source) this.swapStatic(target, source);
        }
        if (context) {
          const models = new Map(scenery.map(({ target, source }) =>
            [target.id, source && this.getAssemblyModel(target, source, context.mats.hardwareBody)]));
          for (const { target } of scenery) {
            const model = models.get(target.id);
            if (model && (!target.requires || models.get(target.requires))) {
              this.swapAssembly(target, model, context.mats.hardwareBody);
            }
          }
        }
      });
    });
  }

  private getAssemblyModel(target: GearAssembly, source: Housing, hazeSource: THREE.MeshStandardMaterial) {
    let model = this.assemblyModels.get(target.id);
    if (model === undefined) {
      model = createAssemblyModel(source);
      if (model) followHardwareHaze(hazeSource, model.material);
      this.assemblyModels.set(target.id, model);
    }
    return model;
  }

  private swapAssembly(target: GearAssembly, model: Housing, hazeSource: THREE.MeshStandardMaterial) {
    const { mesh: preview, dispose, material } = target.place(model);
    if (material) followHardwareHaze(hazeSource, material);
    preview.traverse(node => { node.raycast = () => {}; });
    const originals = target.originals.map(mesh => ({ mesh, mask: mesh.layers.mask }));
    for (const { mesh } of originals) mesh.layers.set(BATCH_HIDDEN_LAYER);
    target.parent.add(preview);
    this.assemblies.push({ parent: target.parent, originals, preview, dispose });
  }

  private removeAssembly(root: THREE.Object3D) {
    for (let index = this.assemblies.length - 1; index >= 0; index--) {
      const entry = this.assemblies[index];
      if (entry.parent === root || entry.parent.parent === root) {
        this.releaseAssembly(entry);
        this.assemblies.splice(index, 1);
      }
    }
  }

  private releaseAssembly({ originals, preview, dispose }: GearModels['assemblies'][number]) {
    preview.removeFromParent();
    for (const { mesh, mask } of originals) mesh.layers.mask = mask;
    dispose?.();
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

  private swap(target: FixtureGearTarget, part: Part, id: AssetId, source: Housing) {
    const key = target.parts.spec.id + '|' + Number(target.isFloor) + '|' + part + '|' + id;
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
    if (part === 'base' && id === 'fx-bar-base') this.hide(target.yoke);
  }

  private swapStatic(target: StaticTarget, source: Housing) {
    const key = target.spec.id + '|' + target.id + '|' + target.mountY + '|static';
    let fitted = this.fitted.get(key);
    if (fitted === undefined) {
      try {
        fitted = { geometry: fitStaticGearGeometry(source.geometry, target), material: source.material };
        followHardwareHaze(target.body.material, fitted.material);
      } catch {
        fitted = null;
      }
      this.fitted.set(key, fitted);
    }
    if (fitted) this.replace(target.body, fitted.geometry, fitted.material);
  }

  private swapLensFace(target: FixtureGearTarget, localCells: readonly LocalCellDescriptor[] | undefined) {
    const { spec, lensShape } = target.parts;
    if (lensShape.kind !== 'circle') return;
    const key = spec.id + '|' + Number(target.isFloor);
    let geometry = this.cellFaces.get(key);
    if (!geometry) {
      // Floor lens meshes rotate local +Y toward head -Z, while pixel cells use head +Z.
      const parts = fixtureLensCells(spec, lensShape.radius, localCells).map(({ x, y, radius }) =>
        new THREE.CircleGeometry(radius, 8).translate(x, target.isFloor ? -y : y, 0));
      if (!parts.length) return;
      geometry = mergeGeometries(parts);
      for (const part of parts) part.dispose();
      this.cellFaces.set(key, geometry);
    }
    const lens = target.head.parent?.getObjectByName('Optical lens') as THREE.Mesh | undefined;
    if (lens?.isMesh) this.replace(lens, geometry, lens.material);
  }

  private replace(original: THREE.Mesh, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[]) {
    const preview = withExportRole(new THREE.Mesh(geometry, material), 'preview');
    // Match the procedural names so Hero Shadows preserves the original caster policy.
    preview.name = original.name;
    preview.matrixAutoUpdate = false;
    if (original.matrixAutoUpdate) original.updateMatrix();
    preview.matrix.copy(original.matrix);
    this.hide(original, preview);
    original.parent!.add(preview);
    return preview;
  }

  private hide(original: THREE.Mesh, preview?: THREE.Mesh) {
    this.swaps.push({ original, preview, layerMask: original.layers.mask });
    // The editor's raycaster still picks procedural fixture parts on this layer.
    original.layers.set(BATCH_HIDDEN_LAYER);
  }

  /** Swap layers and batches for a synchronous render probe, keeping loaded assets and targets. */
  showProcedural() {
    if (!this.swaps.length && !this.assemblies.length) return;
    const savedLayers = new Map<THREE.Object3D, number>();
    const setMask = (node: THREE.Object3D, mask: number) => {
      if (!savedLayers.has(node)) savedLayers.set(node, node.layers.mask);
      node.layers.mask = mask;
    };
    const restore = () => this.updateBatches(() => {
      for (const [node, mask] of savedLayers) node.layers.mask = mask;
    });
    try {
      this.updateBatches(() => {
        for (const { original, preview, layerMask } of this.swaps) {
          setMask(original, layerMask);
          if (preview) setMask(preview, 0);
        }
        for (const { preview, originals: parts } of this.assemblies) {
          preview.traverse(node => setMask(node, 0));
          for (const { mesh, mask } of parts) setMask(mesh, mask);
        }
      });
    } catch (error) {
      restore();
      throw error;
    }
    return restore;
  }

  clearTargets() {
    this.targets = [];
    this.reconcile = undefined;
    this.clearSwaps();
  }

  private clearSwaps() {
    this.assemblies.forEach(entry => this.releaseAssembly(entry));
    this.assemblies.length = 0;
    for (const { original, preview, layerMask } of this.swaps) {
      preview?.removeFromParent();
      original.layers.mask = layerMask;
    }
    this.swaps.length = 0;
  }

  dispose(restoreBatches: boolean) {
    this.controller.abort();
    this.scene?.removeEventListener('childadded', this.sceneryChanged);
    this.scene?.removeEventListener('childremoved', this.sceneryChanged);
    if (restoreBatches && (this.swaps.length || this.assemblies.length)) this.updateBatches(() => this.clearTargets());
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
    this.assemblyModels.forEach(model => model?.geometry.dispose());
    this.assemblyModels.clear();
    this.cellFaces.forEach(geometry => geometry.dispose());
    this.cellFaces.clear();
    this.fitted.clear();
    this.loaded.clear();
    this.source.clear();
  }
}
