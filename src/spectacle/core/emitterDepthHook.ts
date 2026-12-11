import * as THREE from 'three';
import {
  DEPTH_FX_DECL_ANCHOR,
  DEPTH_FX_HOOK_ID,
  DEPTH_FX_SHARED_UNIFORMS,
  getDepthFxEmitterKind,
  registerDepthFxEmitterKind,
} from '../../engine/depthAwareFx';
import { applyAtomicShaderPatch, type ShaderHookDescriptor } from '../../engine/shaderHookRegistry';

/**
 * Wave F2 shared lazy emitter depth-FX hook (`FL15`) + shared spectacle noise atlas.
 *
 * Flame plumes and fountain mist opt into the third depth-FX kind (`userData.sfDepthFxKind = 'emitter'`). With the
 * Cinematic pipeline's Pass A linear depth available (`uSfDepthFxOn = 1`) the hook fades every emitter fragment
 * within `EMITTER_SOFT_RANGE_M` of the scene behind it (floor, water plane, scenery) on `FX_LAYER = 30` / Pass D.
 * When depth FX is off (4K downgrade, XR, Balanced) the base shader falls back to hardware depth testing plus an
 * analytic floor / water-plane fade (`uSfEmitterPlaneY`). Lazy chunk only; `0 B` in the startup closures.
 */

export const EMITTER_DEPTH_FADE_ANCHOR = '/*sf-emitter-depth-fade*/ float sfEmitterSoft = 1.0;';
export const EMITTER_SOFT_RANGE_M = 0.25;
export const EMITTER_DEPTH_CACHE_KEY = '|sf-dfx-emitter1';
export const EMITTER_DEPTH_HOOK_ORDER = 52;

/** Live soft-range uniform shared by every hooked emitter program (0 recompiles when tuned). */
export const EMITTER_SOFT_RANGE_UNIFORM: THREE.IUniform<number> = { value: EMITTER_SOFT_RANGE_M };

const EMITTER_PARS_GLSL = /* glsl */ `
${DEPTH_FX_DECL_ANCHOR}
uniform sampler2D uSfLinDepth;
uniform vec2 uSfDepthInvRes;
uniform vec3 uSfDepthCamParams;
uniform float uSfEmitterSoftRange;
float sfEmitterLinearize(float zBuf, vec3 cam) {
  if (cam.z > 0.5) return mix(cam.x, cam.y, zBuf);
  float zNdc = zBuf * 2.0 - 1.0;
  return (2.0 * cam.x * cam.y) / max(1e-5, cam.y + cam.x - zNdc * (cam.y - cam.x));
}
`;

const EMITTER_FADE_GLSL = /* glsl */ `${EMITTER_DEPTH_FADE_ANCHOR}
  if (uSfDepthFxOn > 0.5) {
    vec2 sfEmUv = clamp(gl_FragCoord.xy * uSfDepthInvRes, vec2(0.0), vec2(1.0));
    float sfEmScene = texture2D(uSfLinDepth, sfEmUv).r;
    if (sfEmScene > 0.001) {
      float sfEmFrag = sfEmitterLinearize(gl_FragCoord.z, uSfDepthCamParams);
      sfEmitterSoft = smoothstep(0.0, max(0.02, uSfEmitterSoftRange), sfEmScene - sfEmFrag);
    }
  }`;

const EMITTER_UNIFORMS: Record<string, THREE.IUniform> = {
  uSfDepthFxOn: DEPTH_FX_SHARED_UNIFORMS.uSfDepthFxOn,
  uSfLinDepth: DEPTH_FX_SHARED_UNIFORMS.uSfLinDepth,
  uSfDepthInvRes: DEPTH_FX_SHARED_UNIFORMS.uSfDepthInvRes,
  uSfDepthCamParams: DEPTH_FX_SHARED_UNIFORMS.uSfDepthCamParams,
  uSfEmitterSoftRange: EMITTER_SOFT_RANGE_UNIFORM,
};

/** The single `sf.depthfx` emitter hook (same id as beam/vapor so `syncDepthFxMaterials` counts it as hooked). */
export const EMITTER_DEPTH_HOOK: ShaderHookDescriptor = Object.freeze({
  id: DEPTH_FX_HOOK_ID,
  cacheKey: EMITTER_DEPTH_CACHE_KEY,
  order: EMITTER_DEPTH_HOOK_ORDER,
  patch(shader: THREE.WebGLProgramParametersWithUniforms) {
    applyAtomicShaderPatch(shader, `${DEPTH_FX_HOOK_ID}:emitter`, {
      fragment: [
        { label: 'edecl', anchor: DEPTH_FX_DECL_ANCHOR, replacement: EMITTER_PARS_GLSL },
        { label: 'efade', anchor: EMITTER_DEPTH_FADE_ANCHOR, replacement: EMITTER_FADE_GLSL },
      ],
      uniforms: EMITTER_UNIFORMS,
    });
  },
});

/** Register the shared emitter depth-FX kind once (idempotent; flames + fountains share ONE descriptor). */
export function ensureEmitterDepthFxRegistered(): boolean {
  const current = getDepthFxEmitterKind();
  if (current && current.fadeAnchor === EMITTER_DEPTH_FADE_ANCHOR && current.hook === EMITTER_DEPTH_HOOK) return false;
  registerDepthFxEmitterKind({ fadeAnchor: EMITTER_DEPTH_FADE_ANCHOR, softRangeM: EMITTER_SOFT_RANGE_M, hook: EMITTER_DEPTH_HOOK });
  return true;
}

/**
 * Base-shader uniforms every emitter material binds: the LIVE shared `uSfDepthFxOn` (so the analytic plane fallback
 * switches with the Cinematic pipeline at 0 recompiles) and the analytic floor / water plane height.
 */
export function createEmitterBaseUniforms(planeY = 0): { uSfDepthFxOn: THREE.IUniform<number>; uSfEmitterPlaneY: THREE.IUniform<number> } {
  return { uSfDepthFxOn: DEPTH_FX_SHARED_UNIFORMS.uSfDepthFxOn, uSfEmitterPlaneY: { value: planeY } };
}

/** GLSL the emitter fragment shaders declare (the decl anchor MUST precede it for the hook). */
export const EMITTER_BASE_PARS_GLSL = /* glsl */ `${DEPTH_FX_DECL_ANCHOR}
uniform float uSfDepthFxOn;
uniform float uSfEmitterPlaneY;
`;

/**
 * GLSL statement block: anchor + analytic fallback (`uSfDepthFxOn < 0.5`), expects a `float sfPlaneDist` in scope
 * (fragment height above the floor / water plane, metres).
 */
export const EMITTER_FADE_BLOCK_GLSL = /* glsl */ `${EMITTER_DEPTH_FADE_ANCHOR}
  if (uSfDepthFxOn < 0.5) sfEmitterSoft = smoothstep(0.0, ${EMITTER_SOFT_RANGE_M.toFixed(2)}, sfPlaneDist);`;

// ---------- deterministic noise atlas ----------

export const NOISE_ATLAS_SIZE = 512;
export const NOISE_ATLAS_BYTES = NOISE_ATLAS_SIZE * NOISE_ATLAS_SIZE * 4;

/** Seeded 32-bit PRNG (`FL7`: all spectacle variation comes from seeded generators). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lattice(rng: () => number, cells: number): Float32Array {
  const out = new Float32Array(cells * cells);
  for (let i = 0; i < out.length; i++) out[i] = rng();
  return out;
}

/** Tileable smooth value noise of a `cells × cells` lattice at normalized `(u, v)`. */
function valueNoise(grid: Float32Array, cells: number, u: number, v: number): number {
  const x = u * cells;
  const y = v * cells;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ix0 = ((x0 % cells) + cells) % cells;
  const iy0 = ((y0 % cells) + cells) % cells;
  const ix1 = (ix0 + 1) % cells;
  const iy1 = (iy0 + 1) % cells;
  const a = grid[iy0 * cells + ix0];
  const b = grid[iy0 * cells + ix1];
  const c = grid[iy1 * cells + ix0];
  const d = grid[iy1 * cells + ix1];
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

/**
 * Fill the exact `512 × 512 × 4 = 1,048,576 B` atlas: R value noise, G 4-octave fBM, B flame tongue mask,
 * A droplet dot field. Pure function of `seed`.
 */
export function fillSpectacleNoiseAtlas(seed = 0x5f2c0de): Uint8Array {
  const size = NOISE_ATLAS_SIZE;
  const rng = mulberry32(seed);
  const base = lattice(rng, 32);
  const octaves = [8, 16, 32, 64].map((cells) => ({ cells, grid: lattice(rng, cells) }));
  const mask = lattice(rng, 16);
  const dots = new Float32Array(64 * 3);
  for (let i = 0; i < dots.length; i++) dots[i] = rng();
  const data = new Uint8Array(NOISE_ATLAS_BYTES);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const r = valueNoise(base, 32, u, v);
      let g = 0;
      let amp = 0.5;
      let norm = 0;
      for (const o of octaves) {
        g += valueNoise(o.grid, o.cells, u, v) * amp;
        norm += amp;
        amp *= 0.5;
      }
      g /= norm;
      // Flame tongues: vertical teardrop columns modulated by low-frequency noise (tileable in u).
      const cu = (u * 4) % 1;
      const wob = valueNoise(mask, 16, u, v) - 0.5;
      const width = 0.42 * (1 - v * 0.75) + 0.05;
      const dx = Math.abs(cu - 0.5 + wob * 0.25) / width;
      const b = Math.max(0, 1 - dx * dx) * (1 - v * v);
      // Droplet dots: one soft dot per 64-px cell with a seeded sub-cell offset.
      const cx = Math.floor(u * 8);
      const cy = Math.floor(v * 8);
      const k = (cy * 8 + cx) * 3;
      const ox = (cx + 0.25 + dots[k] * 0.5) / 8;
      const oy = (cy + 0.25 + dots[k + 1] * 0.5) / 8;
      const rad = (0.18 + dots[k + 2] * 0.22) / 8;
      const dd = Math.hypot(u - ox, v - oy) / rad;
      const a = Math.max(0, 1 - dd * dd);
      const i = (y * size + x) * 4;
      data[i] = Math.round(r * 255);
      data[i + 1] = Math.round(g * 255);
      data[i + 2] = Math.round(b * 255);
      data[i + 3] = Math.round(a * 255);
    }
  }
  return data;
}

/** Deterministic seeded 512² RGBA8 `DataTexture` shared by flames and fountains. */
export function createSharedSpectacleNoiseAtlas(seed?: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(fillSpectacleNoiseAtlas(seed), NOISE_ATLAS_SIZE, NOISE_ATLAS_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.name = 'stageforge-spectacle-noise-atlas';
  texture.needsUpdate = true;
  return texture;
}

let sharedAtlas: THREE.DataTexture | null = null;
let sharedAtlasRefs = 0;

/** Ref-counted shared atlas: flames + fountains hold ONE texture; the last release (runtime dispose) frees it. */
export function acquireSharedNoiseAtlas(): THREE.DataTexture {
  if (!sharedAtlas) sharedAtlas = createSharedSpectacleNoiseAtlas();
  sharedAtlasRefs++;
  return sharedAtlas;
}

export function releaseSharedNoiseAtlas(): void {
  if (sharedAtlasRefs > 0) sharedAtlasRefs--;
  if (sharedAtlasRefs === 0 && sharedAtlas) {
    sharedAtlas.dispose();
    sharedAtlas = null;
  }
}

export function sharedNoiseAtlasRefCount(): number {
  return sharedAtlasRefs;
}
