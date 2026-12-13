import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { mulberry32 } from './prng';
import type { RigConfig, StagePlatform } from '../types/show';
import { floorFixturePose } from '../data/fixturePlacement';
import { SPEAKER_PROFILES } from '../data/speakerProfiles';
import { getPlatforms, stageSurfaceHeight } from '../data/stageDesign';
import { DJ_BOOTH_Z, monitorPositions, subwooferPositions } from '../data/stageEquipment';
import {
  hasShaderHook,
  registerShaderHook,
  replaceAnchorOnce,
  unregisterShaderHook,
} from './shaderHookRegistry';

/**
 * Sprint 5 Architectural Grounding:
 *  - Analytical corner/floor/ceiling vertex-color occlusion (0.32-1.0, 1.4 m cove transition).
 *  - Engine-owned lazy 256x256 RGBA8 architectural trim sheet pair (699,048 B full mip payload):
 *      Sheet A (SRGBColorSpace): RGB = albedo, A = roughness
 *      Sheet B (NoColorSpace):   RG = signed tangent normal XY (Z reconstructed), B = cavity AO, A = 255
 *      4 tile-aware horizontal bands with gutters: concrete, acoustic baffles, steel grating, brushed seating.
 *  - 64-128 instanced analytic contact-shadow ellipses (`exp(-4.5 * r^2)`, polygonOffset -1/-2, placed on
 *    actual supporting floor/deck/riser planes, `withExportRole('preview')`).
 *
 * Registered in `scripts/xr-lazy-modules.mjs`; allocates 0 textures/draws until enabled.
 */

export const ARCH_TRIM_SIZE = 256;
export const ARCH_TRIM_BAND_COUNT = 4;
export const ARCH_TRIM_PAIR_MIP_BYTES = 699_048; // 2 * ((4 * 256^2 - 1) / 3) * 4
export const ARCH_TRIM_SEED = 0x4a7b2c91;

export const CONTACT_SHADOW_MAX_INSTANCES = 128;

export const enum ArchTrimBand {
  BoardFormedConcrete = 0,
  AcousticBaffles = 1,
  SteelGrating = 2,
  BrushedSeating = 3,
}

/**
 * Analytical corner/floor/ceiling procedural occlusion in [0.32, 1.0] with 1.4 m floor-cove transition.
 * Writes linear AO into vertex `color` attribute during static geometry preparation.
 */
export function evaluateArchitecturalAo(
  x: number,
  y: number,
  z: number,
  bounds: { minX: number; maxX: number; floorY: number; ceilingY: number; minZ: number; maxZ: number },
): number {
  const coveM = 1.4;
  const dFloor = Math.max(0, y - bounds.floorY);
  const dCeil = Math.max(0, bounds.ceilingY - y);
  const dWallX = Math.max(0, Math.min(x - bounds.minX, bounds.maxX - x));
  const dWallZ = Math.max(0, Math.min(z - bounds.minZ, bounds.maxZ - z));

  const smooth = (d: number) => {
    const t = Math.max(0, Math.min(1, d / coveM));
    return t * t * (3 - 2 * t);
  };
  const floorFactor = 0.56 + 0.44 * smooth(dFloor);
  const ceilFactor = 0.68 + 0.32 * smooth(dCeil);
  const cornerX = 0.70 + 0.30 * smooth(dWallX);
  const cornerZ = 0.70 + 0.30 * smooth(dWallZ);
  return Math.max(0.32, Math.min(1.0, floorFactor * ceilFactor * Math.min(cornerX, cornerZ)));
}

export function applyArchitecturalVertexAo(
  geometry: THREE.BufferGeometry,
  bounds: { minX: number; maxX: number; floorY: number; ceilingY: number; minZ: number; maxZ: number },
): void {
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ao = evaluateArchitecturalAo(pos.getX(i), pos.getY(i), pos.getZ(i), bounds);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export interface GeneratedArchTrimPixels {
  readonly size: number;
  /** RGBA8: RGB = sRGB albedo, A = scalar roughness (0..255). */
  readonly albedoRoughness: Uint8Array;
  /** RGBA8 linear data: R = tangent normal X, G = tangent normal Y, B = cavity AO, A = 255. */
  readonly normalCavity: Uint8Array;
}

/**
 * Deterministic generator for the 4-band 256x256 RGBA8 architectural trim pair with band gutters.
 */
export function generateArchitecturalTrimPixels(
  size = ARCH_TRIM_SIZE,
  seed = ARCH_TRIM_SEED,
): GeneratedArchTrimPixels {
  const s = Math.max(32, Math.floor(size));
  const rand = mulberry32(seed);
  const albedoRoughness = new Uint8Array(s * s * 4);
  const normalCavity = new Uint8Array(s * s * 4);
  const bandH = s / ARCH_TRIM_BAND_COUNT;

  for (let y = 0; y < s; y++) {
    const band = Math.min(ARCH_TRIM_BAND_COUNT - 1, Math.floor(y / bandH));
    // Clamp interior band coordinates inside a 4-pixel gutter so high mip levels do not cross bands.
    const localY = (y - band * bandH) / bandH;
    const clampedV = Math.max(0.0625, Math.min(0.9375, localY));

    for (let x = 0; x < s; x++) {
      const u = x / s;
      const n = rand() - 0.5;
      let r = 42, g = 45, b = 52;
      let rough = 0.82;
      let nx = 0, ny = 0;
      let cavity = 0.92;

      switch (band) {
        case ArchTrimBand.BoardFormedConcrete: {
          // Horizontal formwork plank seams + tie-rod dimples + mineral grain
          const plank = (clampedV * 4) % 1;
          const seam = plank < 0.06 || plank > 0.94 ? 1 : 0;
          const grain = n * 16 + Math.sin(u * 90 + clampedV * 24) * 4;
          const base = seam ? 32 : 66 + grain;
          r = base; g = base + 2; b = base + 5;
          rough = seam ? 0.95 : 0.84 + n * 0.08;
          ny = seam ? (plank < 0.06 ? -0.45 : 0.45) : n * 0.14;
          nx = n * 0.14;
          cavity = seam ? 0.52 : 0.94;
          break;
        }
        case ArchTrimBand.AcousticBaffles: {
          // Ribbed matte acoustic slat baffles with perforated dark backing
          const ribPhase = (u * 16) % 1;
          const slat = ribPhase < 0.62;
          const base = slat ? 34 + n * 6 : 14 + n * 4;
          r = base; g = base + 1; b = base + 3;
          rough = slat ? 0.88 : 0.96;
          nx = Math.abs(ribPhase - 0.62) < 0.06 ? 0.55 : ribPhase < 0.06 ? -0.55 : 0;
          cavity = slat ? 0.92 : 0.42;
          break;
        }
        case ArchTrimBand.SteelGrating: {
          // Industrial diamond/bar steel catwalk grating
          const gx = Math.abs(((u * 24) % 1) - 0.5);
          const gy = Math.abs(((clampedV * 12) % 1) - 0.5);
          const bar = gx < 0.14 || gy < 0.14;
          const base = bar ? 76 + n * 10 : 20 + n * 4;
          r = base; g = base + 3; b = base + 8;
          rough = bar ? 0.42 : 0.90;
          nx = gx < 0.14 ? (gx < 0.07 ? -0.35 : 0.35) : 0;
          ny = gy < 0.14 ? (gy < 0.07 ? -0.35 : 0.35) : 0;
          cavity = bar ? 0.96 : 0.36;
          break;
        }
        case ArchTrimBand.BrushedSeating: {
          // Brushed dark stadium/bleacher riser treads
          const streak = Math.sin(u * 40) * 3 + n * 8;
          const tread = Math.abs(clampedV - 0.5) > 0.42;
          const base = (tread ? 58 : 38) + streak;
          r = base; g = base + 2; b = base + 5;
          rough = tread ? 0.54 : 0.74;
          ny = tread ? 0.28 : 0;
          cavity = tread ? 0.90 : 0.82;
          break;
        }
      }

      const idx = (y * s + x) * 4;
      albedoRoughness[idx] = Math.max(0, Math.min(255, Math.round(r)));
      albedoRoughness[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      albedoRoughness[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      albedoRoughness[idx + 3] = Math.max(0, Math.min(255, Math.round(rough * 255)));

      normalCavity[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      normalCavity[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      normalCavity[idx + 2] = Math.max(0, Math.min(255, Math.round(cavity * 255)));
      normalCavity[idx + 3] = 255;
    }
  }
  return { size: s, albedoRoughness, normalCavity };
}

export interface ArchTrimTexturePair {
  readonly albedoRoughnessTex: THREE.DataTexture;
  readonly normalCavityTex: THREE.DataTexture;
  readonly byteLength: number;
  dispose(): void;
}

export function createArchitecturalTrimSheets(size = ARCH_TRIM_SIZE): ArchTrimTexturePair {
  const px = generateArchitecturalTrimPixels(size, ARCH_TRIM_SEED);

  const albedoRoughnessTex = new THREE.DataTexture(px.albedoRoughness, px.size, px.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  albedoRoughnessTex.name = 'stageforge-arch-trim-albedo-rough';
  albedoRoughnessTex.colorSpace = THREE.SRGBColorSpace;
  albedoRoughnessTex.wrapS = THREE.RepeatWrapping;
  albedoRoughnessTex.wrapT = THREE.ClampToEdgeWrapping;
  albedoRoughnessTex.generateMipmaps = true;
  albedoRoughnessTex.minFilter = THREE.LinearMipmapLinearFilter;
  albedoRoughnessTex.magFilter = THREE.LinearFilter;
  albedoRoughnessTex.needsUpdate = true;

  const normalCavityTex = new THREE.DataTexture(px.normalCavity, px.size, px.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  normalCavityTex.name = 'stageforge-arch-trim-normal-cavity';
  normalCavityTex.colorSpace = THREE.NoColorSpace;
  normalCavityTex.wrapS = THREE.RepeatWrapping;
  normalCavityTex.wrapT = THREE.ClampToEdgeWrapping;
  normalCavityTex.generateMipmaps = true;
  normalCavityTex.minFilter = THREE.LinearMipmapLinearFilter;
  normalCavityTex.magFilter = THREE.LinearFilter;
  normalCavityTex.needsUpdate = true;

  return {
    albedoRoughnessTex,
    normalCavityTex,
    byteLength: ARCH_TRIM_PAIR_MIP_BYTES,
    dispose: () => {
      albedoRoughnessTex.dispose();
      normalCavityTex.dispose();
    },
  };
}

const ARCH_TRIM_HOOK_ID = 'venue-arch-trim';
const ARCH_TRIM_CACHE_KEY = '|stageforge-venue-arch-trim-v1';

/**
 * Register explicit channel-decoding shader hook on a venue MeshStandardMaterial:
 * Sheet A RGB -> sRGB albedo modulation, Sheet A alpha -> scalar roughness,
 * Sheet B B -> cavity AO (and tangent normal XY decode).
 */
export function attachArchitecturalTrimHook(
  material: THREE.MeshStandardMaterial,
  pair: ArchTrimTexturePair,
  band: ArchTrimBand = ArchTrimBand.BoardFormedConcrete,
): void {
  if (hasShaderHook(material, ARCH_TRIM_HOOK_ID)) return;
  const vMin = (band + 0.08) / ARCH_TRIM_BAND_COUNT;
  const vMax = (band + 0.92) / ARCH_TRIM_BAND_COUNT;
  registerShaderHook(material, {
    id: ARCH_TRIM_HOOK_ID,
    cacheKey: `${ARCH_TRIM_CACHE_KEY}|b${band}`,
    order: 14,
    patch(shader) {
      shader.uniforms.uArchAlbedoRough = { value: pair.albedoRoughnessTex };
      shader.uniforms.uArchNormalCavity = { value: pair.normalCavityTex };
      shader.uniforms.uArchBandRange = { value: new THREE.Vector2(vMin, vMax) };

      const vp = replaceAnchorOnce(shader.vertexShader, '#include <common>', `#include <common>\nvarying vec3 vArchWorld;`, `${ARCH_TRIM_HOOK_ID}:vp`);
      if (vp.applied) shader.vertexShader = vp.source;
      const vpos = replaceAnchorOnce(
        shader.vertexShader,
        '#include <project_vertex>',
        `vec4 archWp = modelMatrix * vec4( transformed, 1.0 );\nvArchWorld = archWp.xyz;\n#include <project_vertex>`,
        `${ARCH_TRIM_HOOK_ID}:vpos`,
      );
      if (vpos.applied) shader.vertexShader = vpos.source;
      const fp = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <common>',
        `#include <common>\nuniform sampler2D uArchAlbedoRough;\nuniform sampler2D uArchNormalCavity;\nuniform vec2 uArchBandRange;\nvarying vec3 vArchWorld;`,
        `${ARCH_TRIM_HOOK_ID}:fp`,
      );
      if (fp.applied) shader.fragmentShader = fp.source;
      const fr = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  vec2 archUv = vec2(fract((vArchWorld.x + vArchWorld.z) * 0.25), mix(uArchBandRange.x, uArchBandRange.y, fract(vArchWorld.y * 0.35)));
  vec4 arSample = texture2D(uArchAlbedoRough, archUv);
  vec4 ncSample = texture2D(uArchNormalCavity, archUv);
  diffuseColor.rgb *= mix(vec3(0.75), vec3(1.12), arSample.rgb) * mix(0.68, 1.0, ncSample.b);
  roughnessFactor = clamp(mix(roughnessFactor, arSample.a, 0.45), 0.14, 0.98);
}`,
        `${ARCH_TRIM_HOOK_ID}:fr`,
      );
      if (fr.applied) shader.fragmentShader = fr.source;
    },
  });
}

export function detachArchitecturalTrimHook(material: THREE.MeshStandardMaterial): void {
  unregisterShaderHook(material, ARCH_TRIM_HOOK_ID);
}

const CONTACT_SHADOW_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec3 shadowCenter;
  attribute vec3 shadowScaleOpacity; // halfWidthX, halfDepthZ, opacity
  varying vec2 vLocal;
  varying float vOpacity;
  void main() {
    vLocal = position.xz * 2.0; // [-1, 1]^2
    vOpacity = shadowScaleOpacity.z;
    vec3 wp = shadowCenter + vec3(position.x * 2.0 * shadowScaleOpacity.x, 0.0, position.z * 2.0 * shadowScaleOpacity.y);
    vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const CONTACT_SHADOW_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uHeroShadowDim;
  varying vec2 vLocal;
  varying float vOpacity;
  void main() {
    #include <clipping_planes_fragment>
    float r2 = dot(vLocal, vLocal);
    if (r2 >= 1.0) discard;
    float falloff = exp(-4.5 * r2) * (1.0 - smoothstep(0.68, 1.0, sqrt(r2)));
    gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(falloff * vOpacity * uHeroShadowDim, 0.0, 0.85));
  }
`;

export interface ContactShadowPlacement {
  readonly x: number;
  readonly supportY: number;
  readonly z: number;
  readonly halfWidthX: number;
  readonly halfDepthZ: number;
  readonly opacity: number;
}

// Preserve the geometry and clipping budget of shows that already enabled contact grounding in XR.
function legacyContactShadowPlacements(rig: RigConfig, capacity: number): ContactShadowPlacement[] {
  const placements: ContactShadowPlacement[] = [];
  const sw = rig.stageWidth;
  const sd = rig.stageDepth;
  const sh = rig.stageHeight;
  const floorY = 0.004;
  const deckY = sh + 0.004;

  const push = (x: number, supportY: number, z: number, halfWidthX: number, halfDepthZ: number, opacity: number) => {
    if (placements.length >= capacity) return;
    placements.push({ x, supportY, z, halfWidthX, halfDepthZ, opacity });
  };

  // Main stage perimeter grounding along audience floor
  const skirtCount = Math.max(4, Math.min(12, Math.round(sw / 2.2)));
  for (let i = 0; i < skirtCount; i++) {
    const x = -sw * 0.45 + (i / Math.max(1, skirtCount - 1)) * sw * 0.90;
    push(x, floorY, sd * 0.5 + 0.35, 1.35, 0.75, 0.56);
  }

  // Front subwoofer wall on audience floor
  if (rig.audioRig.subWall) {
    const subs = Math.min(16, Math.max(2, rig.audioRig.subCount));
    for (let i = 0; i < subs; i++) {
      const x = ((i + 0.5) / subs - 0.5) * (sw - 1.2);
      push(x, floorY, sd * 0.5 + 0.65, 0.68, 0.55, 0.64);
    }
  }

  // Monitor wedges & DJ booth on stage deck
  if (rig.audioRig.djBooth) {
    push(0, deckY, 0.6, 1.35, 0.72, 0.60);
  }
  const wedgeCount = Math.max(4, Math.min(8, Math.round(sw / 3)));
  for (let i = 0; i < wedgeCount; i++) {
    const x = ((i + 0.5) / wedgeCount - 0.5) * (sw - 2.4);
    push(x, deckY, sd * 0.5 - 0.85, 0.48, 0.36, 0.50);
  }

  // Floor FX / upstage towers & truss base plates
  for (const side of [-1, 1]) {
    push(side * (sw * 0.5 + 1.35), floorY, sd * 0.5 - 0.4, 0.95, 0.95, 0.54);
    push(side * (sw * 0.5 + 0.72), floorY, sd * 0.5 - 1.8, 0.85, 1.15, 0.48);
  }

  // Upstage riser / floor beam bases on stage deck
  const upstageCount = Math.min(12, Math.max(4, Math.round(sw / 1.8)));
  for (let i = 0; i < upstageCount; i++) {
    const x = ((i + 0.5) / upstageCount - 0.5) * (sw - 2.0);
    push(x, deckY, -sd * 0.35, 0.52, 0.48, 0.46);
  }
  return placements;
}

function fitContactPad(
  decks: readonly StagePlatform[], x: number, y: number, z: number, halfWidth: number, halfDepth: number,
): number {
  const rectangles: { left: number; right: number; back: number; front: number }[] = [];
  let scale = 0;
  for (const deck of decks) {
    if (deck.height !== y) continue;
    const halfX = deck.width / 2, halfZ = deck.depth / 2;
    const roomX = halfX - Math.abs(x - deck.x), roomZ = halfZ - Math.abs(z - deck.z);
    scale = Math.max(scale, Math.min(1, roomX / halfWidth, roomZ / halfDepth));
    if (roomX > -halfWidth && roomZ > -halfDepth) {
      rectangles.push({ left: deck.x - halfX, right: deck.x + halfX, back: deck.z - halfZ, front: deck.z + halfZ });
    }
  }
  if (scale === 1 || rectangles.length < 2) return scale;

  // Between consecutive X edges, the union is constant. Scan Z intervals in each
  // strip to allow continuous seams while keeping the pad clear of gaps.
  rectangles.sort((a, b) => a.back - b.back);
  const covers = (factor: number) => {
    const left = x - factor * halfWidth, right = x + factor * halfWidth;
    const back = z - factor * halfDepth, front = z + factor * halfDepth;
    const edges = [left, right];
    for (const rect of rectangles) {
      if (rect.left > left && rect.left < right) edges.push(rect.left);
      if (rect.right > left && rect.right < right) edges.push(rect.right);
    }
    edges.sort((a, b) => a - b);
    for (let i = 1; i < edges.length; i++) {
      if (edges[i] - edges[i - 1] < 1e-6) continue;
      const midX = (edges[i - 1] + edges[i]) / 2;
      let endZ = back;
      for (const rect of rectangles) {
        if (rect.back > endZ + 1e-6) break;
        if (midX >= rect.left && midX <= rect.right) endZ = Math.max(endZ, rect.front);
        if (endZ >= front - 1e-6) break;
      }
      if (endZ < front - 1e-6) return false;
    }
    return true;
  };
  if (covers(1)) return 1;
  let upper = 1;
  for (let i = 0; i < 8; i++) {
    const mid = (scale + upper) / 2;
    if (covers(mid)) scale = mid;
    else upper = mid;
  }
  return scale;
}

export function contactShadowPlacements(rig: RigConfig, capacity = CONTACT_SHADOW_MAX_INSTANCES): ContactShadowPlacement[] {
  const placements: ContactShadowPlacement[] = [];
  const decks = getPlatforms(rig);
  const { sub, monitor } = SPEAKER_PROFILES[rig.audioRig.speakerProfile ?? 'touring'];

  const push = (x: number, y: number, z: number, halfWidthX: number, halfDepthZ: number, opacity: number) => {
    if (placements.length >= capacity) return;
    if (y > 0) {
      const scale = fitContactPad(decks, x, y, z, halfWidthX, halfDepthZ);
      if (scale <= 0) return;
      halfWidthX *= scale;
      halfDepthZ *= scale;
    }
    placements.push({ x, supportY: y + 0.004, z, halfWidthX, halfDepthZ, opacity });
  };

  if (rig.audioRig.djBooth) {
    push(0, stageSurfaceHeight(rig, 0, DJ_BOOTH_Z), DJ_BOOTH_Z, 2.15, 1.0, 0.60);
  }
  for (const { x, y, z, rotationY } of monitorPositions(rig)) {
    const c = Math.abs(Math.cos(rotationY)), s = Math.abs(Math.sin(rotationY));
    push(x, y, z, (c * monitor.width + s * monitor.depth) * 0.65,
      (s * monitor.width + c * monitor.depth) * 0.65, 0.55);
  }
  for (const { x, supportY, z, level } of subwooferPositions(rig)) {
    if (level === 0) push(x, supportY, z, sub.width * 0.68, sub.depth * 0.68, 0.64);
  }
  for (const fx of rig.floorFx) {
    for (let i = 0; i < fx.count && placements.length < capacity; i++) {
      const { x, y, z } = floorFixturePose(rig, fx, i);
      const supportY = stageSurfaceHeight(rig, x, z);
      if (Math.abs(y - supportY) <= 0.025) push(x, supportY, z, 0.52, 0.48, 0.48);
    }
  }

  // Ground platform skirts on the floor or the lower deck immediately outside each side.
  for (const deck of decks) {
    if (deck.height <= 0.05) continue;
    for (const front of [true, false]) {
      const span = front ? deck.width : deck.depth;
      const count = Math.ceil(span / 2.5);
      for (const sign of [1, -1]) {
        for (let i = 0; i < count && placements.length < capacity; i++) {
          const along = ((i + 0.5) / count - 0.5) * span;
          const x = deck.x + (front ? along : sign * (deck.width / 2 + 0.24));
          const z = deck.z + (front ? sign * (deck.depth / 2 + 0.24) : along);
          const supportY = stageSurfaceHeight(rig, x, z);
          if (supportY < deck.height) {
            push(x, supportY, z, front ? 1.45 : 0.62, front ? 0.62 : 1.45, 0.50);
          }
        }
      }
    }
  }
  return placements;
}

/**
 * 64-128 instanced analytic contact-shadow ellipses placed on actual floor/deck/riser support planes.
 * Grounding decals (`exp(-4.5 * r^2)`, NormalBlending, depthWrite off, polygonOffset -1/-2, `exportRole='preview'`).
 */
export class ContactShadowSystem {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly capacity: number;
  private readonly centerAttr: THREE.InstancedBufferAttribute;
  private readonly scaleOpacityAttr: THREE.InstancedBufferAttribute;
  private count = 0;

  constructor(scene: THREE.Scene, capacity = CONTACT_SHADOW_MAX_INSTANCES) {
    this.capacity = Math.max(1, Math.min(CONTACT_SHADOW_MAX_INSTANCES, Math.floor(capacity)));
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, 0, -0.5,
         0.5, 0, -0.5,
         0.5, 0,  0.5,
        -0.5, 0,  0.5,
      ], 3),
    );
    geo.setIndex([0, 2, 1, 0, 3, 2]);
    geo.instanceCount = 0;

    this.centerAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
    this.scaleOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
    geo.setAttribute('shadowCenter', this.centerAttr);
    geo.setAttribute('shadowScaleOpacity', this.scaleOpacityAttr);

    const mat = new THREE.ShaderMaterial({
      clipping: true,
      uniforms: {
        uHeroShadowDim: { value: 1.0 },
      },
      vertexShader: CONTACT_SHADOW_VERT,
      fragmentShader: CONTACT_SHADOW_FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });

    this.mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    this.mesh.name = 'Analytic contact shadows';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -3;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Build deterministic contact shadows anchored to the rig's real stage deck, subs, wedges, towers, and props. */
  rebuildFromRig(rig: RigConfig, enabled: boolean, legacy = false): number {
    if (!enabled) {
      this.count = 0;
      this.mesh.geometry.instanceCount = 0;
      this.mesh.visible = false;
      return 0;
    }

    this.setPlacements(legacy
      ? legacyContactShadowPlacements(rig, this.capacity)
      : contactShadowPlacements(rig, this.capacity));
    return this.count;
  }

  setPlacements(placements: readonly ContactShadowPlacement[]): void {
    const n = Math.min(this.capacity, placements.length);
    this.count = n;
    for (let i = 0; i < n; i++) {
      const p = placements[i];
      this.centerAttr.setXYZ(i, p.x, p.supportY, p.z);
      this.scaleOpacityAttr.setXYZ(i, p.halfWidthX, p.halfDepthZ, p.opacity);
    }
    this.centerAttr.needsUpdate = true;
    this.scaleOpacityAttr.needsUpdate = true;
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
  }

  getActiveCount(): number {
    return this.count;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
