import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { MAX_USER_GLB_TEXTURE_DIM } from '../data/userGlbConstants';

export interface CachedTemplate {
  key: string;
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
  dispose(): void;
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

export function collectAndCalibrateTemplate(
  key: string,
  root: THREE.Group,
  triangles: number,
  decodedTextureBytes: number,
  fallbackMaterials = 0,
  role?: 'performer',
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
      if (role) withExportRole(obj, role);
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
        if (mat instanceof THREE.MeshStandardMaterial && !isFallback && !role) {
          if (mat.metalness > 0.75) mat.metalness = 0.75;
          if (mat.roughness < 0.25) mat.roughness = 0.25;
          if (!mat.emissiveMap && mat.emissive.getHex() === 0x000000) {
            mat.emissive.setHex(0x141a24);
            mat.emissiveIntensity = 0.35;
          }
        }
        // Walk EVERY enumerable Texture property (covers clearcoat, sheen, transmission, lightMap, displacementMap, etc.).
        for (const value of Object.values(mat)) {
          const texture = value as THREE.Texture | null;
          if (texture?.isTexture && typeof texture.dispose === 'function') {
            clampTextureDimension(texture);
            textures.add(texture);
          }
        }
      }
    }
  });
  for (const node of stripNodes) node.removeFromParent();

  const template: CachedTemplate = {
    key,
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
    dispose() { disposeTemplate(this); },
  };
  if (role === 'performer' && textures.size !== 1) {
    template.dispose();
    throw new Error('The performer’s embedded color atlas could not be decoded.');
  }
  return template;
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
