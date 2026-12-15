import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ALLOWED_GLTF_EXTENSIONS, UserGlbDecoderUnavailable, type ValidatedUserGlb } from '../data/userGlb';
import { collectAndCalibrateTemplate } from './userGlbTemplate';

export const USER_GLB_FALLBACK_COLOR = 0xf59e0b;
export const USER_GLB_FALLBACK_EMISSIVE = 0x78350f;
export const USER_GLB_FALLBACK_EMISSIVE_INTENSITY = 0.6;

interface GltfParserLike {
  json: {
    extensionsUsed?: string[];
    extensionsRequired?: string[];
    materials?: Array<{ name?: string; doubleSided?: boolean }>;
  };
}

function createVisibleFallbackMaterial(doubleSided: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    name: 'StageForge unsupported-material fallback',
    color: USER_GLB_FALLBACK_COLOR,
    emissive: USER_GLB_FALLBACK_EMISSIVE,
    emissiveIntensity: USER_GLB_FALLBACK_EMISSIVE_INTENSITY,
    roughness: 0.55,
    metalness: 0.1,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  mat.userData = { fallbackMaterial: true };
  return mat;
}

/**
 * Parse an already-validated user GLB into a Three.js `Group` without mutating the caller's `bytes`.
 * Uses a fresh per-parse `GLTFLoader` instance with a `loadMaterial` plugin hook so any material
 * flagged in `stats.fallbackMaterialIndices` resolves directly to a clearly visible diagnostic
 * fallback material before Three's built-in material extensions (e.g. transmission passes) can run,
 * and strips non-allowlisted material extension names from the parsed JSON in memory so `GLTFLoader`
 * never logs unknown-extension `console.warn` noise.
 */
export async function parseUserGlbScene(
  bytes: Uint8Array,
  stats: Pick<ValidatedUserGlb, 'fallbackMaterialIndices' | 'unsupportedMaterialExtensions' | 'usesBasisTextures'>,
  decodedViews?: ReadonlyMap<number, Uint8Array<ArrayBuffer>>,
  renderer?: THREE.WebGLRenderer,
  signal?: AbortSignal,
): Promise<THREE.Group | null> {
  // Defense-in-depth sandboxed LoadingManager: refuse every non-blob: URL even if GLTFLoader ever tried to fetch.
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url: string) => {
    if (!url.startsWith('blob:')) {
      throw new Error('External or data URLs are blocked in custom GLB models.');
    }
    return url;
  });
  const loader = new GLTFLoader(manager);
  if (decodedViews) {
    // Give Three the exact bytes already checked for index and POSITION bounds.
    // Using the built-in plugin name replaces its second decode of these views.
    loader.register(() => ({
      name: 'EXT_meshopt_compression',
      loadBufferView: (index: number) => {
        const data = decodedViews.get(index);
        return data ? Promise.resolve(data.buffer) : null;
      },
    }));
  }
  const fallbackSet = new Set<number>(stats.fallbackMaterialIndices);
  const hasFallbacks = fallbackSet.size > 0 || stats.unsupportedMaterialExtensions.length > 0;

  if (hasFallbacks) {
    let frontFallback: THREE.MeshStandardMaterial | null = null;
    let doubleFallback: THREE.MeshStandardMaterial | null = null;

    loader.register((rawParser: unknown) => {
      const parser = rawParser as GltfParserLike;
      if (Array.isArray(parser.json.extensionsUsed)) {
        parser.json.extensionsUsed = parser.json.extensionsUsed.filter(ext => ALLOWED_GLTF_EXTENSIONS.has(ext));
      }
      if (Array.isArray(parser.json.extensionsRequired)) {
        parser.json.extensionsRequired = parser.json.extensionsRequired.filter(ext => ALLOWED_GLTF_EXTENSIONS.has(ext));
      }
      return {
        name: 'SF_material_fallback',
        loadMaterial(materialIndex: number): Promise<THREE.Material> | null {
          if (!fallbackSet.has(materialIndex)) return null;
          const matDef = parser.json.materials?.[materialIndex];
          const isDouble = matDef?.doubleSided === true;
          if (isDouble) {
            if (!doubleFallback) doubleFallback = createVisibleFallbackMaterial(true);
            return Promise.resolve(doubleFallback);
          }
          if (!frontFallback) frontFallback = createVisibleFallbackMaterial(false);
          return Promise.resolve(frontFallback);
        },
      };
    });
  }

  let basis: ReturnType<typeof import('./userGlbBasis').createUserGlbBasisLoader> | undefined;
  if (stats.usesBasisTextures) {
    if (!renderer) throw new Error('KTX2 GLB decoding requires an active WebGL renderer.');
    const { createUserGlbBasisLoader } = await import('./userGlbBasis').catch(cause => {
      throw new UserGlbDecoderUnavailable('The local Basis Universal decoder could not load.', { cause });
    });
    if (signal?.aborted) return null;
    basis = createUserGlbBasisLoader(renderer, signal);
    loader.setKTX2Loader(basis.loader);
  }
  try {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const { scene } = await loader.parseAsync(buffer, '');
    if (!scene) throw new Error('This GLB produced no renderable scene.');
    const basisFailure = basis?.failure();
    if (signal?.aborted || basisFailure) {
      collectAndCalibrateTemplate('', scene, 0, 0).dispose();
      if (signal?.aborted) return null;
      throw basisFailure;
    }
    if (decodedViews) {
      // GLTFLoader seeds culling bounds from authored accessor metadata.
      const geometries = new Set<THREE.BufferGeometry>();
      scene.traverse(node => {
        const geometry = (node as THREE.Mesh).geometry;
        if (geometry?.hasAttribute('position')) geometries.add(geometry);
      });
      for (const geometry of geometries) {
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
      }
    }
    return scene;
  } finally {
    if (basis) await basis.dispose();
  }
}
