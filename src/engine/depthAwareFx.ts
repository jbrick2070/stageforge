import * as THREE from 'three';
import {
  applyAtomicShaderPatch,
  hasShaderHook,
  registerShaderHook,
  type ShaderHookDescriptor,
} from './shaderHookRegistry';
import { BATCH_HIDDEN_MASK } from './fxLayerSplit';

export const DEPTH_FX_HOOK_ID = 'sf.depthfx';
export const DEPTH_FX_CACHE_KEY = '|sf-dfx2';
export const DEPTH_FX_HOOK_ORDER = 50;

export const DEPTH_FX_BEAM_SOFT_RANGE_M = 0.35;
export const DEPTH_FX_VAPOR_SOFT_RANGE_M = 0.60;

/** Verified fragment anchors (unit-tested against shaders.ts & litPuffs.ts). */
export const DEPTH_FX_DECL_ANCHOR = '#include <clipping_planes_pars_fragment>';
export const DEPTH_FX_BEAM_FADE_ANCHOR = 'float clipFade = beamClipFade(vWorld);';
export const DEPTH_FX_VAPOR_FADE_ANCHOR = 'float alpha = density * cloud.a;';

export type DepthFxMaterialKind = 'beam' | 'vapor' | 'emitter';

/**
 * Wave F (`FL15`) third depth-FX kind for spectacle emitters (flame sheets, water mist, firework stars).
 * A subsystem registers ONE descriptor; a material opts in only with `userData.sfDepthFxKind === 'emitter'`
 * AND a fragment shader containing both `DEPTH_FX_DECL_ANCHOR` and the descriptor's `fadeAnchor`.
 */
export interface DepthFxEmitterDescriptor {
  fadeAnchor: string;
  softRangeM: number;
  hook: ShaderHookDescriptor;
}

let emitterDescriptor: DepthFxEmitterDescriptor | null = null;

export function registerDepthFxEmitterKind(descriptor: DepthFxEmitterDescriptor | null): void {
  if (descriptor && (!descriptor.fadeAnchor || !descriptor.hook || !(descriptor.softRangeM > 0))) {
    throw new Error('Depth FX emitter descriptor needs a fade anchor, a shader hook and a positive soft range.');
  }
  emitterDescriptor = descriptor ? Object.freeze({ ...descriptor }) : null;
  nonTargetMaterials = new WeakSet<THREE.Material>();
}

export function getDepthFxEmitterKind(): DepthFxEmitterDescriptor | null {
  return emitterDescriptor;
}

export interface DepthFxSharedUniforms {
  uSfDepthFxOn: THREE.IUniform<number>;
  uSfLinDepth: THREE.IUniform<THREE.Texture | null>;
  uSfDepthInvRes: THREE.IUniform<THREE.Vector2>;
  uSfDepthCamParams: THREE.IUniform<THREE.Vector3>;
  uSfBeamSoftRange: THREE.IUniform<number>;
  uSfVaporSoftRange: THREE.IUniform<number>;
}

/**
 * Shared singleton uniform objects bound into every hooked beam and vapor ShaderMaterial (EL5 / T5).
 * Updating `.value` gates soft depth intersections per frame with 0 allocations and 0 shader recompiles.
 */
export const DEPTH_FX_SHARED_UNIFORMS: DepthFxSharedUniforms = {
  uSfDepthFxOn: { value: 0 },
  uSfLinDepth: { value: null },
  uSfDepthInvRes: { value: new THREE.Vector2(1, 1) },
  uSfDepthCamParams: { value: new THREE.Vector3(0.18, 220, 0) },
  uSfBeamSoftRange: { value: DEPTH_FX_BEAM_SOFT_RANGE_M },
  uSfVaporSoftRange: { value: DEPTH_FX_VAPOR_SOFT_RANGE_M },
};

const DEPTH_FX_UNIFORM_RECORD: Record<string, THREE.IUniform> = {
  uSfDepthFxOn: DEPTH_FX_SHARED_UNIFORMS.uSfDepthFxOn,
  uSfLinDepth: DEPTH_FX_SHARED_UNIFORMS.uSfLinDepth,
  uSfDepthInvRes: DEPTH_FX_SHARED_UNIFORMS.uSfDepthInvRes,
  uSfDepthCamParams: DEPTH_FX_SHARED_UNIFORMS.uSfDepthCamParams,
  uSfBeamSoftRange: DEPTH_FX_SHARED_UNIFORMS.uSfBeamSoftRange,
  uSfVaporSoftRange: DEPTH_FX_SHARED_UNIFORMS.uSfVaporSoftRange,
};

const DEPTH_FX_PARS_GLSL = /* glsl */ `
${DEPTH_FX_DECL_ANCHOR}
uniform float uSfDepthFxOn;
uniform sampler2D uSfLinDepth;
uniform vec2 uSfDepthInvRes;
uniform vec3 uSfDepthCamParams;
uniform float uSfBeamSoftRange;
uniform float uSfVaporSoftRange;
float sfLinearizeFragDepth(float zBuf, vec3 cam) {
  if (cam.z > 0.5) return mix(cam.x, cam.y, zBuf);
  float zNdc = zBuf * 2.0 - 1.0;
  return (2.0 * cam.x * cam.y) / max(1e-5, cam.y + cam.x - zNdc * (cam.y - cam.x));
}
`;

// The opaque depth pass writes positive view Z to a separate half-resolution
// target. Fetch one texel so silhouettes never interpolate foreground with sky.
export const BEAM_OPAQUE_DEPTH_GLSL = /* glsl */ `
float sfBeamOpaqueViewZ() {
  ivec2 size = textureSize(uSfLinDepth, 0);
  ivec2 pixel = ivec2(gl_FragCoord.xy * uSfDepthInvRes * vec2(size));
  return texelFetch(uSfLinDepth, clamp(pixel, ivec2(0), size - 1), 0).r;
}

float sfBeamWindowDepth(float viewZ) {
  vec2 range = uSfDepthCamParams.xy;
  float depth = isOrthographic ? viewZ - range.x : (1.0 - range.x / viewZ) * range.y;
  return clamp(depth / (range.y - range.x), 0.0, 1.0);
}
`;

const BEAM_HOOK_DESCRIPTOR: ShaderHookDescriptor = Object.freeze({
  id: DEPTH_FX_HOOK_ID,
  cacheKey: DEPTH_FX_CACHE_KEY,
  order: DEPTH_FX_HOOK_ORDER,
  patch(shader: THREE.WebGLProgramParametersWithUniforms) {
    applyAtomicShaderPatch(shader, `${DEPTH_FX_HOOK_ID}:beam`, {
      fragment: [
        {
          label: 'fdecl',
          anchor: DEPTH_FX_DECL_ANCHOR,
          replacement: DEPTH_FX_PARS_GLSL,
        },
        {
          label: 'ffade',
          anchor: DEPTH_FX_BEAM_FADE_ANCHOR,
          replacement: `${DEPTH_FX_BEAM_FADE_ANCHOR}
    #ifdef SF_BEAM_INTERVAL
    if (!sfIntervalActive)
    #endif
    if (uSfDepthFxOn > 0.5) {
      vec2 sfDepthUv = clamp(gl_FragCoord.xy * uSfDepthInvRes, vec2(0.0), vec2(1.0));
      float sfSceneZ = texture2D(uSfLinDepth, sfDepthUv).r;
      if (sfSceneZ > 0.001) {
        float sfFragZ = sfLinearizeFragDepth(gl_FragCoord.z, uSfDepthCamParams);
        clipFade *= smoothstep(0.0, max(0.02, uSfBeamSoftRange), sfSceneZ - sfFragZ);
      }
    }`,
        },
      ],
      uniforms: DEPTH_FX_UNIFORM_RECORD,
    });
  },
});

const VAPOR_HOOK_DESCRIPTOR: ShaderHookDescriptor = Object.freeze({
  id: DEPTH_FX_HOOK_ID,
  cacheKey: DEPTH_FX_CACHE_KEY,
  order: DEPTH_FX_HOOK_ORDER,
  patch(shader: THREE.WebGLProgramParametersWithUniforms) {
    applyAtomicShaderPatch(shader, `${DEPTH_FX_HOOK_ID}:vapor`, {
      fragment: [
        {
          label: 'fdecl',
          anchor: DEPTH_FX_DECL_ANCHOR,
          replacement: DEPTH_FX_PARS_GLSL,
        },
        {
          label: 'ffade',
          anchor: DEPTH_FX_VAPOR_FADE_ANCHOR,
          replacement: `${DEPTH_FX_VAPOR_FADE_ANCHOR}
    if (uSfDepthFxOn > 0.5) {
      vec2 sfDepthUv = clamp(gl_FragCoord.xy * uSfDepthInvRes, vec2(0.0), vec2(1.0));
      float sfSceneZ = texture2D(uSfLinDepth, sfDepthUv).r;
      if (sfSceneZ > 0.001) {
        float sfFragZ = sfLinearizeFragDepth(gl_FragCoord.z, uSfDepthCamParams);
        alpha *= smoothstep(0.0, max(0.02, uSfVaporSoftRange), sfSceneZ - sfFragZ);
      }
    }`,
        },
      ],
      uniforms: DEPTH_FX_UNIFORM_RECORD,
    });
  },
});

/**
 * Classify whether a material is a target for soft scene-depth intersection patching.
 * Matches via exact fragment anchors + uniform/blending signatures so `depthAwareFx.ts`
 * never forces Vite/Rolldown to split `shaders.ts` or `litPuffs.ts` out of `register`.
 */
export function classifyDepthFxMaterial(material: THREE.Material | null | undefined): DepthFxMaterialKind | null {
  if (!material) return null;
  const shader = material as THREE.ShaderMaterial;
  if (!shader.isShaderMaterial || typeof shader.fragmentShader !== 'string') return null;
  const frag = shader.fragmentShader;
  if (!frag.includes(DEPTH_FX_DECL_ANCHOR)) return null;
  if (shader.userData?.sfDepthFxKind === 'emitter') {
    return emitterDescriptor && frag.includes(emitterDescriptor.fadeAnchor) ? 'emitter' : null;
  }
  if (
    shader.blending === THREE.AdditiveBlending
    && !shader.depthWrite
    && frag.includes(DEPTH_FX_BEAM_FADE_ANCHOR)
  ) {
    return 'beam';
  }
  if (
    frag.includes(DEPTH_FX_VAPOR_FADE_ANCHOR)
    && Boolean(shader.uniforms?.vapor && shader.uniforms?.tint)
  ) {
    return 'vapor';
  }
  return null;
}

/**
 * Install the `sf.depthfx` shader hook ONCE on a rendered beam or vapor `ShaderMaterial` (EL5 / T5).
 * Directly binds the shared singleton uniforms onto `material.uniforms` so sibling materials
 * hitting Three.js's `programCache` still share the exact live `{ value }` uniform references.
 * Never uninstalls on preset toggle or XR entry — per-frame gating uses `uSfDepthFxOn`.
 */
export function attachDepthFxHook(material: THREE.Material): boolean {
  const kind = classifyDepthFxMaterial(material);
  if (!kind) return false;
  const shaderMat = material as THREE.ShaderMaterial;
  // Bind shared singleton uniforms directly on the material before registering the hook.
  Object.assign(shaderMat.uniforms, DEPTH_FX_UNIFORM_RECORD);
  if (hasShaderHook(shaderMat, DEPTH_FX_HOOK_ID)) return false;
  const descriptor = kind === 'emitter' ? emitterDescriptor?.hook : kind === 'beam' ? BEAM_HOOK_DESCRIPTOR : VAPOR_HOOK_DESCRIPTOR;
  return descriptor ? registerShaderHook(shaderMat, descriptor) : false;
}

/**
 * O(1) WeakSet cache for non-target materials so steady-state frames avoid scanning GLSL strings (L4). Replaced
 * whenever the emitter kind (re)registers, and never caches opted-in emitter materials (`M4`), so a material seen
 * before its subsystem registered the descriptor is still hooked later.
 */
let nonTargetMaterials = new WeakSet<THREE.Material>();

/**
 * Ensure all active rendered FX objects (never `BATCH_HIDDEN_MASK` originals!) have `sf.depthfx`
 * installed. Returns counts for diagnostics and one-shot `compileAsync` precompilation.
 */
export function syncDepthFxMaterials(fxObjects: readonly THREE.Object3D[]): {
  newlyHooked: number;
  totalHooked: number;
} {
  let newlyHooked = 0;
  let totalHooked = 0;
  const seen = new Set<THREE.Material>();

  for (let i = 0; i < fxObjects.length; i++) {
    const obj = fxObjects[i];
    if ((obj.layers.mask >>> 0) === BATCH_HIDDEN_MASK) continue;
    const rawMat = (obj as THREE.Mesh).material;
    if (!rawMat) continue;
    const mats = Array.isArray(rawMat) ? rawMat : [rawMat];
    for (let j = 0; j < mats.length; j++) {
      const mat = mats[j];
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      if (hasShaderHook(mat, DEPTH_FX_HOOK_ID)) {
        totalHooked += 1;
        continue;
      }
      if (nonTargetMaterials.has(mat)) continue;
      if (!classifyDepthFxMaterial(mat)) {
        if (mat.userData?.sfDepthFxKind !== 'emitter') nonTargetMaterials.add(mat);
        continue;
      }
      if (attachDepthFxHook(mat)) {
        newlyHooked += 1;
      }
      if (hasShaderHook(mat, DEPTH_FX_HOOK_ID)) {
        totalHooked += 1;
      }
    }
  }
  return { newlyHooked, totalHooked };
}

export function updateDepthFxUniforms(params: {
  enabled: boolean;
  linDepthTexture: THREE.Texture | null;
  drawWidth: number;
  drawHeight: number;
  camera: THREE.Camera;
  beamSoftRangeM?: number;
  vaporSoftRangeM?: number;
}): void {
  const isOrtho = 'isOrthographicCamera' in params.camera && Boolean((params.camera as THREE.OrthographicCamera).isOrthographicCamera);
  const cam = params.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
  const near = Number.isFinite(cam.near) && (cam.near > 0 || (isOrtho && cam.near === 0)) ? cam.near : 0.18;
  const far = Number.isFinite(cam.far) && cam.far > near ? cam.far : 220;

  DEPTH_FX_SHARED_UNIFORMS.uSfDepthFxOn.value = params.enabled && params.linDepthTexture !== null ? 1 : 0;
  DEPTH_FX_SHARED_UNIFORMS.uSfLinDepth.value = params.linDepthTexture;
  DEPTH_FX_SHARED_UNIFORMS.uSfDepthInvRes.value.set(
    1 / Math.max(1, params.drawWidth),
    1 / Math.max(1, params.drawHeight),
  );
  DEPTH_FX_SHARED_UNIFORMS.uSfDepthCamParams.value.set(near, far, isOrtho ? 1 : 0);
  if (typeof params.beamSoftRangeM === 'number' && Number.isFinite(params.beamSoftRangeM)) {
    DEPTH_FX_SHARED_UNIFORMS.uSfBeamSoftRange.value = Math.max(0.02, params.beamSoftRangeM);
  }
  if (typeof params.vaporSoftRangeM === 'number' && Number.isFinite(params.vaporSoftRangeM)) {
    DEPTH_FX_SHARED_UNIFORMS.uSfVaporSoftRange.value = Math.max(0.02, params.vaporSoftRangeM);
  }
}

export function disableDepthFxUniforms(): void {
  DEPTH_FX_SHARED_UNIFORMS.uSfDepthFxOn.value = 0;
  DEPTH_FX_SHARED_UNIFORMS.uSfLinDepth.value = null;
}

/** Exported for unit-test verification of exact anchor patching against raw shader strings. */
export function testApplyDepthFxPatch(kind: DepthFxMaterialKind, fragmentShader: string): {
  applied: boolean;
  fragmentShader: string;
} {
  const mockShader = {
    vertexShader: '',
    fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform>,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  if (kind === 'emitter') {
    const emitter = emitterDescriptor;
    if (!emitter || !fragmentShader.includes(DEPTH_FX_DECL_ANCHOR) || !fragmentShader.includes(emitter.fadeAnchor)) {
      return { applied: false, fragmentShader };
    }
    emitter.hook.patch(mockShader, {} as THREE.WebGLRenderer);
    return { applied: mockShader.fragmentShader !== fragmentShader, fragmentShader: mockShader.fragmentShader };
  }
  const descriptor = kind === 'beam' ? BEAM_HOOK_DESCRIPTOR : VAPOR_HOOK_DESCRIPTOR;
  descriptor.patch(mockShader, {} as THREE.WebGLRenderer);
  const applied = mockShader.fragmentShader !== fragmentShader;
  return { applied, fragmentShader: mockShader.fragmentShader };
}
