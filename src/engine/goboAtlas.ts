import * as THREE from 'three';

/**
 * Procedural 16-pattern generic gobo library (stable IDs 0..15).
 * Generic visual fallbacks — never marketed as manufacturer wheel artwork.
 *
 * Engine-owned lazy singleton: zero GPU textures are allocated until gobos are enabled.
 * Prefers WebGL2 128x128x16 R8 DataArrayTexture (per-layer mipmaps prevent neighbor bleed)
 * with an automatic 512x512 R8 4x4 padded-gutter fallback (128px tile, 112px disc, 8px gutter).
 */

export const GOBO_PATTERN_COUNT = 16;
export const GOBO_LAYER_SIZE = 128;
export const GOBO_PACKED_GRID = 4;
export const GOBO_PACKED_TILE_SIZE = 128;
export const GOBO_PACKED_GUTTER_PX = 8;
export const GOBO_PACKED_ACTIVE_DIAMETER_PX = GOBO_PACKED_TILE_SIZE - 2 * GOBO_PACKED_GUTTER_PX; // 112
export const GOBO_PACKED_ATLAS_SIZE = GOBO_PACKED_GRID * GOBO_PACKED_TILE_SIZE; // 512

export interface GoboPatternMeta {
  readonly id: number;
  readonly key: string;
  readonly label: string;
  readonly averageTransmission: number;
}

export const GOBO_PATTERNS: readonly GoboPatternMeta[] = Object.freeze([
  Object.freeze({ id: 0, key: 'open', label: 'Open', averageTransmission: 1.0 }),
  Object.freeze({ id: 1, key: 'foliage', label: 'Foliage breakup', averageTransmission: 0.44 }),
  Object.freeze({ id: 2, key: 'dot-ring', label: 'Radial dot ring', averageTransmission: 0.24 }),
  Object.freeze({ id: 3, key: 'five-bar-blinds', label: 'Five-bar blinds', averageTransmission: 0.48 }),
  Object.freeze({ id: 4, key: 'window-grid', label: 'Architectural window grid', averageTransmission: 0.56 }),
  Object.freeze({ id: 5, key: 'eight-point-star', label: 'Eight-point star', averageTransmission: 0.34 }),
  Object.freeze({ id: 6, key: 'glass-shards', label: 'Triangular glass shards', averageTransmission: 0.42 }),
  Object.freeze({ id: 7, key: 'concentric-rings', label: 'Concentric rings', averageTransmission: 0.46 }),
  Object.freeze({ id: 8, key: 'cloud-nebula', label: 'Cloud / nebula breakup', averageTransmission: 0.52 }),
  Object.freeze({ id: 9, key: 'diagonal-louvers', label: 'Diagonal louvers', averageTransmission: 0.47 }),
  Object.freeze({ id: 10, key: 'honeycomb', label: 'Honeycomb', averageTransmission: 0.58 }),
  Object.freeze({ id: 11, key: 'spiral-vortex', label: 'Spiral vortex', averageTransmission: 0.46 }),
  Object.freeze({ id: 12, key: 'radial-sunburst', label: 'Radial sunburst', averageTransmission: 0.45 }),
  Object.freeze({ id: 13, key: 'water-ripples', label: 'Water ripples', averageTransmission: 0.50 }),
  Object.freeze({ id: 14, key: 'vertical-forest-bars', label: 'Vertical forest bars', averageTransmission: 0.42 }),
  Object.freeze({ id: 15, key: 'heavy-frost', label: 'Heavy frost', averageTransmission: 0.78 }),
]);

export function sanitizeGoboSlot(slot: number): number {
  if (!Number.isFinite(slot)) return 0;
  const rounded = Math.round(slot);
  if (rounded < 0 || rounded >= GOBO_PATTERN_COUNT) return 0;
  return rounded;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const wx = fx * fx * (3 - 2 * fx);
  const wy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * wx) + ((c + (d - c) * wx) - (a + (b - a) * wx)) * wy;
}

function fbm2(x: number, y: number): number {
  let acc = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    acc += amp * valueNoise2(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return acc;
}

/**
 * Evaluate pattern transmission in [0, 1] at normalized disc coordinates (x, y) in [-1, 1]^2.
 * Aperture edge smoothly masks outside r > 0.94 so both array layers and packed gutter tiles stay clean.
 */
export function evaluateGoboPatternCpu(patternId: number, x: number, y: number): number {
  const id = sanitizeGoboSlot(patternId);
  const r = Math.hypot(x, y);
  const aperture = 1 - smoothstep(0.92, 0.99, r);
  if (aperture <= 0) return 0;

  let value = 1;
  const angle = Math.atan2(y, x);

  switch (id) {
    case 0: // open
      value = 1.0;
      break;
    case 1: { // foliage breakup
      const n1 = fbm2(x * 4.2 + 3.1, y * 4.2 - 1.7);
      const n2 = fbm2(x * 8.5 - 5.4, y * 8.5 + 2.9);
      const leaf = n1 * 0.68 + n2 * 0.32;
      value = smoothstep(0.46, 0.62, leaf);
      break;
    }
    case 2: { // radial dot ring
      let best = 0;
      // Central dot + 8 inner ring + 12 outer ring
      best = Math.max(best, 1 - smoothstep(0.10, 0.14, r));
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const d = Math.hypot(x - Math.cos(a) * 0.42, y - Math.sin(a) * 0.42);
        best = Math.max(best, 1 - smoothstep(0.08, 0.115, d));
      }
      for (let i = 0; i < 12; i++) {
        const a = ((i + 0.5) / 12) * Math.PI * 2;
        const d = Math.hypot(x - Math.cos(a) * 0.74, y - Math.sin(a) * 0.74);
        best = Math.max(best, 1 - smoothstep(0.075, 0.11, d));
      }
      value = best;
      break;
    }
    case 3: { // five-bar blinds
      const wave = Math.cos(y * Math.PI * 5.0);
      value = smoothstep(-0.08, 0.18, wave);
      break;
    }
    case 4: { // architectural window grid
      const gx = Math.abs(((x * 1.5 + 3.5) % 1) - 0.5);
      const gy = Math.abs(((y * 1.5 + 3.5) % 1) - 0.5);
      const barX = smoothstep(0.07, 0.11, gx);
      const barY = smoothstep(0.07, 0.11, gy);
      const frame = 1 - smoothstep(0.76, 0.82, Math.max(Math.abs(x), Math.abs(y)));
      value = barX * barY * frame;
      break;
    }
    case 5: { // eight-point star
      const starRadius = 0.34 + 0.54 * Math.pow(Math.abs(Math.cos(angle * 4.0)), 2.2);
      value = 1 - smoothstep(starRadius - 0.04, starRadius + 0.03, r);
      break;
    }
    case 6: { // triangular glass shards
      const s1 = Math.sin(x * 7.5 + y * 4.2 + 0.5);
      const s2 = Math.sin(-x * 5.1 + y * 8.3 - 1.1);
      const s3 = Math.sin(x * 3.2 - y * 6.7 + 2.2);
      const shard = s1 * s2 + 0.5 * s3;
      value = smoothstep(0.05, 0.28, shard);
      break;
    }
    case 7: { // concentric rings
      const rings = Math.cos(r * Math.PI * 8.0);
      value = smoothstep(-0.06, 0.16, rings);
      break;
    }
    case 8: { // cloud / nebula breakup
      const c1 = fbm2(x * 2.8 + 1.4, y * 2.8 + 4.2);
      const c2 = fbm2(x * 5.6 - 2.3, y * 5.6 + 0.9);
      value = smoothstep(0.32, 0.78, c1 * 0.65 + c2 * 0.35);
      break;
    }
    case 9: { // diagonal louvers
      const u = (x + y) * 0.70710678;
      value = smoothstep(-0.08, 0.16, Math.cos(u * Math.PI * 6.5));
      break;
    }
    case 10: { // honeycomb
      const scale = 3.8;
      const hx = x * scale;
      const hy = y * scale;
      const rx = 1.0;
      const ry = 1.7320508;
      const ax = (((hx % rx) + rx) % rx) - rx * 0.5;
      const ay = (((hy % ry) + ry) % ry) - ry * 0.5;
      const bx = ((((hx + rx * 0.5) % rx) + rx) % rx) - rx * 0.5;
      const by = ((((hy + ry * 0.5) % ry) + ry) % ry) - ry * 0.5;
      const da = Math.hypot(ax, ay);
      const db = Math.hypot(bx, by);
      const dist = Math.min(da, db);
      value = 1 - smoothstep(0.37, 0.44, dist);
      break;
    }
    case 11: { // spiral vortex
      const spiral = Math.sin(angle * 3.0 + r * 14.0);
      value = smoothstep(-0.12, 0.18, spiral);
      break;
    }
    case 12: { // radial sunburst
      const rays = Math.cos(angle * 12.0);
      const center = 1 - smoothstep(0.14, 0.22, r);
      value = Math.max(center, smoothstep(-0.05, 0.22, rays) * smoothstep(0.10, 0.24, r));
      break;
    }
    case 13: { // water ripples
      const w1 = Math.sin(r * 19.0 + Math.sin(angle * 3.0) * 1.1);
      const w2 = Math.sin((x * 9.5 + y * 5.2) + Math.cos(y * 7.0) * 0.8);
      value = smoothstep(-0.25, 0.45, 0.65 * w1 + 0.35 * w2);
      break;
    }
    case 14: { // vertical forest bars
      const warp = 0.08 * Math.sin(y * 5.5 + x * 2.1);
      const bars = Math.cos((x + warp) * Math.PI * 6.0);
      const breakGap = smoothstep(0.28, 0.62, fbm2(x * 3.4, y * 2.6 + 6.1));
      value = smoothstep(-0.05, 0.22, bars) * (0.45 + 0.55 * breakGap);
      break;
    }
    case 15: { // heavy frost
      const softCore = Math.exp(-1.25 * r * r);
      const micro = 0.90 + 0.10 * fbm2(x * 9.0, y * 9.0);
      value = clamp01(softCore * micro);
      break;
    }
  }

  return clamp01(value * aperture);
}

/** Generate one 128x128 single-channel R8 gobo pattern layer. */
export function generateGoboLayerPixels(patternId: number, size = GOBO_LAYER_SIZE): Uint8Array {
  const s = Math.max(8, Math.floor(size));
  const out = new Uint8Array(s * s);
  const id = sanitizeGoboSlot(patternId);
  for (let py = 0; py < s; py++) {
    const y = ((py + 0.5) / s) * 2 - 1;
    for (let px = 0; px < s; px++) {
      const x = ((px + 0.5) / s) * 2 - 1;
      out[py * s + px] = Math.round(evaluateGoboPatternCpu(id, x, y) * 255);
    }
  }
  return out;
}

/** Generate contiguous 128x128x16 R8 payload (262,144 B) for WebGL2 DataArrayTexture. */
export function generateGoboArrayPixels(size = GOBO_LAYER_SIZE): Uint8Array {
  const s = Math.max(8, Math.floor(size));
  const layerBytes = s * s;
  const out = new Uint8Array(layerBytes * GOBO_PATTERN_COUNT);
  for (let layer = 0; layer < GOBO_PATTERN_COUNT; layer++) {
    out.set(generateGoboLayerPixels(layer, s), layer * layerBytes);
  }
  return out;
}

/**
 * Generate 512x512 R8 4x4 packed compatibility atlas:
 * 128px tiles, 112px active disc, 8px black gutters on every side to eliminate bleed at mip LOD <= 4.
 */
export function generateGoboPackedAtlasPixels(
  tileSize = GOBO_PACKED_TILE_SIZE,
  gutterPx = GOBO_PACKED_GUTTER_PX,
): Uint8Array {
  const tSize = Math.max(16, Math.floor(tileSize));
  const gutter = Math.max(1, Math.min(Math.floor(tSize / 4), Math.floor(gutterPx)));
  const activeSpan = tSize - 2 * gutter;
  const atlasSize = tSize * GOBO_PACKED_GRID;
  const out = new Uint8Array(atlasSize * atlasSize);

  for (let id = 0; id < GOBO_PATTERN_COUNT; id++) {
    const col = id % GOBO_PACKED_GRID;
    const row = Math.floor(id / GOBO_PACKED_GRID);
    const ox = col * tSize;
    const oy = row * tSize;

    for (let ty = gutter; ty < tSize - gutter; ty++) {
      const y = ((ty - gutter + 0.5) / activeSpan) * 2 - 1;
      for (let tx = gutter; tx < tSize - gutter; tx++) {
        const x = ((tx - gutter + 0.5) / activeSpan) * 2 - 1;
        out[(oy + ty) * atlasSize + (ox + tx)] = Math.round(evaluateGoboPatternCpu(id, x, y) * 255);
      }
    }
  }
  return out;
}

/** Compute exact mean active-disc transmission for each of the 16 gobo layers (used for far-LOD blend). */
export function computeGoboLayerAverages(size = GOBO_LAYER_SIZE): Float32Array {
  const averages = new Float32Array(GOBO_PATTERN_COUNT);
  const s = Math.max(8, Math.floor(size));
  for (let id = 0; id < GOBO_PATTERN_COUNT; id++) {
    const pixels = generateGoboLayerPixels(id, s);
    let sum = 0;
    let count = 0;
    for (let py = 0; py < s; py++) {
      const y = ((py + 0.5) / s) * 2 - 1;
      for (let px = 0; px < s; px++) {
        const x = ((px + 0.5) / s) * 2 - 1;
        if (x * x + y * y <= 0.92 * 0.92) {
          sum += pixels[py * s + px] / 255;
          count++;
        }
      }
    }
    averages[id] = count > 0 ? sum / count : 1.0;
  }
  return averages;
}

export interface GoboTextureHandle {
  readonly mode: 'array' | 'packed';
  readonly texture: THREE.DataArrayTexture | THREE.DataTexture;
  readonly layerAverages: Float32Array;
  readonly byteLength: number;
  dispose(): void;
}

export interface CreateGoboTextureOptions {
  /** Force the 512x512 R8 4x4 padded-gutter fallback (for tests or non-array paths). */
  forcePackedFallback?: boolean;
  /** Optional WebGL context for WebGL2 DataArrayTexture capability checks. */
  gl?: WebGLRenderingContext | WebGL2RenderingContext | null;
}

/** Check whether the supplied WebGL context cleanly supports 128x128x16 R8 DataArrayTexture mipmaps. */
export function supportsGoboDataArrayTexture(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return typeof WebGL2RenderingContext !== 'undefined';
  const isWebGL2 =
    (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext)
    || typeof (gl as WebGL2RenderingContext).texStorage3D === 'function';
  if (!isWebGL2) return false;
  const gl2 = gl as WebGL2RenderingContext;
  try {
    const maxLayers = Number(gl2.getParameter(gl2.MAX_ARRAY_TEXTURE_LAYERS));
    const max3d = Number(gl2.getParameter(gl2.MAX_3D_TEXTURE_SIZE));
    return Number.isFinite(maxLayers) && maxLayers >= GOBO_PATTERN_COUNT
      && Number.isFinite(max3d) && max3d >= GOBO_LAYER_SIZE;
  } catch {
    return false;
  }
}

/**
 * Create the engine-owned gobo texture singleton (called lazily only when gobos are enabled).
 * Caller owns disposal on engine teardown.
 */
export function createGoboTextures(options?: CreateGoboTextureOptions): GoboTextureHandle {
  const useArray = !options?.forcePackedFallback && supportsGoboDataArrayTexture(options?.gl);
  const layerAverages = computeGoboLayerAverages(GOBO_LAYER_SIZE);

  if (useArray) {
    const data = generateGoboArrayPixels(GOBO_LAYER_SIZE);
    const texture = new THREE.DataArrayTexture(data, GOBO_LAYER_SIZE, GOBO_LAYER_SIZE, GOBO_PATTERN_COUNT);
    texture.name = 'stageforge-gobo-array-r8';
    texture.format = THREE.RedFormat;
    texture.internalFormat = 'R8';
    texture.type = THREE.UnsignedByteType;
    texture.colorSpace = THREE.NoColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    return {
      mode: 'array',
      texture,
      layerAverages,
      byteLength: data.byteLength,
      dispose: () => texture.dispose(),
    };
  }

  const data = generateGoboPackedAtlasPixels(GOBO_PACKED_TILE_SIZE, GOBO_PACKED_GUTTER_PX);
  const texture = new THREE.DataTexture(
    data,
    GOBO_PACKED_ATLAS_SIZE,
    GOBO_PACKED_ATLAS_SIZE,
    THREE.RedFormat,
    THREE.UnsignedByteType,
  );
  texture.name = 'stageforge-gobo-packed-r8';
  texture.internalFormat = 'R8';
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return {
    mode: 'packed',
    texture,
    layerAverages,
    byteLength: data.byteLength,
    dispose: () => texture.dispose(),
  };
}
