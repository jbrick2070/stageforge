import * as THREE from 'three';
import { CIRCULAR_PRISM, encodePrismMix, SIX_FACET_LINEAR_PRISM } from './prismPattern';
import type { ShaderProxy } from './renderBatcher';
import { VOLUMETRIC_BEAM_FRAG, VOLUMETRIC_BEAM_VERT } from './shaders';
import {
  applyAtomicShaderPatch,
  copyShaderHooks,
  getShaderHookSignature,
  hasShaderHook,
  registerShaderHook,
  unregisterShaderHook,
} from './shaderHookRegistry';

/** Marker set on moving-head beam ShaderMaterials so RenderBatcher instances them. */
export const VOLUMETRIC_BEAM_VARIANT = 'volumetricBeam';

export const BEAM_FIELD_PROFILE_HOOK_ID = 'beam-field-profile-v1';
const BEAM_FIELD_PROFILE_CACHE_KEY = '|stageforge-beam-profile-v1';

/**
 * Attach atomic projected-envelope beam/field profile shader hook (`beam-field-profile-v1`, order 35).
 * Works identically on both instanced (`INSTANCED_BEAM` via `instOptic`) and unbatched (`uOptic`)
 * volumetric beam materials while preserving prism, gobo, HG haze scatter, clipping, and near-eye fade.
 * When `uOptic.w <= 0.5` (low tier or disabled), falls back cleanly to the dual-zone chord profile.
 */
export function attachBeamFieldProfileHook(material: THREE.ShaderMaterial): void {
  if (hasShaderHook(material, BEAM_FIELD_PROFILE_HOOK_ID)) return;
  registerShaderHook(material, {
    id: BEAM_FIELD_PROFILE_HOOK_ID,
    cacheKey: BEAM_FIELD_PROFILE_CACHE_KEY,
    order: 35,
    patch(shader) {
      applyAtomicShaderPatch(shader, BEAM_FIELD_PROFILE_HOOK_ID, {
        vertex: [
          {
            label: 'vdecl',
            anchor: '#include <clipping_planes_pars_vertex>',
            replacement: `#include <clipping_planes_pars_vertex>
#ifdef INSTANCED_BEAM
  attribute vec4 instOptic;
  flat varying vec4 vInstOptic;
#endif`,
          },
          {
            label: 'vassign',
            anchor: 'vInstGobo = instGobo;',
            replacement: 'vInstGobo = instGobo;\n    vInstOptic = instOptic;',
          },
        ],
        fragment: [
          {
            label: 'fdecl',
            anchor: '#include <clipping_planes_pars_fragment>',
            replacement: `#include <clipping_planes_pars_fragment>
#ifdef INSTANCED_BEAM
  flat varying vec4 vInstOptic;
  #define uOptic vInstOptic
#else
  uniform vec4 uOptic;
#endif`,
          },
          {
            label: 'fprofile',
            anchor: 'float profile = mix(beamCore, washProfile, wash);',
            replacement: `float profile = mix(beamCore, washProfile, wash);
    if (uOptic.w > 0.5) {
      float rNorm = abs(across);
      float pShape = exp(-0.69314718056 * pow(rNorm / max(uOptic.x, 1e-6), uOptic.z));
      pShape *= 1.0 - smoothstep(max(0.92, uOptic.y + 0.01), 1.0, rNorm);
      profile = pShape;
    }`,
          },
        ],
      });
    },
  });
}

export function detachBeamFieldProfileHook(material: THREE.ShaderMaterial): void {
  unregisterShaderHook(material, BEAM_FIELD_PROFILE_HOOK_ID);
}

function isVolumetricBeamMaterial(material: THREE.Material): material is THREE.ShaderMaterial {
  const m = material as THREE.ShaderMaterial;
  if (!m.isShaderMaterial) return false;
  if (m.userData?.instancedVariant !== VOLUMETRIC_BEAM_VARIANT) return false;
  // Require the exact beam GLSL and order-independent additive blending (depthWrite=false),
  // because an instanced batch sorts as one object rather than per-beam.
  if (m.vertexShader !== VOLUMETRIC_BEAM_VERT || m.fragmentShader !== VOLUMETRIC_BEAM_FRAG) return false;
  if (m.blending !== THREE.AdditiveBlending || m.depthWrite) return false;
  const u = m.uniforms;
  return !!(u && u.uLensOffset && u.uColor && u.uIntensity && u.uPrism && u.uSoftness && u.uSeed && u.uHaze && u.uTime);
}

/**
 * Instanced shader proxy for moving-head volumetric beam cones.
 * Shares the same GLSL strings as the per-unit material (`INSTANCED_BEAM` define) so
 * look and shading stay identical while drawing all matching cones in one call per shape.
 * Safe to merge into one draw because volumetric beams use additive blending with depthWrite=false.
 */
export const volumetricBeamProxy: ShaderProxy = {
  name: 'Volumetric beams',
  match(material) {
    return isVolumetricBeamMaterial(material);
  },
  key(material, mesh) {
    const m = material as THREE.ShaderMaterial;
    const lensOffset = Number(m.uniforms.uLensOffset?.value ?? 0);
    const goboMode = m.defines?.USE_GOBO_ARRAY ? 2 : m.defines?.USE_GOBO_PACKED ? 1 : 0;
    const goboLow = m.defines?.GOBO_LOW_TIER ? 1 : 0;
    const hookSig = getShaderHookSignature(m);
    return `${mesh.renderOrder}|${m.transparent ? 1 : 0}|${m.blendSrc}|${m.blendDst}|${m.blendEquation}|${m.blendSrcAlpha ?? ''}|${m.blendDstAlpha ?? ''}|${m.blendEquationAlpha ?? ''}|${m.premultipliedAlpha ? 1 : 0}|${m.side}|${m.depthTest ? 1 : 0}|${m.depthFunc}|${m.colorWrite ? 1 : 0}|${m.toneMapped ? 1 : 0}|${m.fog ? 1 : 0}|${m.dithering ? 1 : 0}|${lensOffset}|${goboMode}|${goboLow}|${hookSig}`;
  },
  createMaterial(source) {
    const src = source as THREE.ShaderMaterial;
    const uniforms: Record<string, THREE.IUniform> = {
      uLensOffset: { value: Number(src.uniforms.uLensOffset?.value ?? 0) },
      uHaze: { value: Number(src.uniforms.uHaze?.value ?? 0.78) },
      uTime: { value: Number(src.uniforms.uTime?.value ?? 0) },
      uFloorY: { value: Number(src.uniforms.uFloorY?.value ?? 0) },
      uStageDeckBounds: {
        value: (src.uniforms.uStageDeckBounds?.value instanceof THREE.Vector4
          ? src.uniforms.uStageDeckBounds.value.clone()
          : new THREE.Vector4(-11, 11, -5.5, 5.5)),
      },
      uStageDeckY: { value: Number(src.uniforms.uStageDeckY?.value ?? -999) },
      uBackWallPlane: {
        value: (src.uniforms.uBackWallPlane?.value instanceof THREE.Vector4
          ? src.uniforms.uBackWallPlane.value.clone()
          : new THREE.Vector4(0, 0, 1, 200)),
      },
      uScrimCenter: {
        value: (src.uniforms.uScrimCenter?.value instanceof THREE.Vector3
          ? src.uniforms.uScrimCenter.value.clone()
          : new THREE.Vector3(0, 0, 0)),
      },
      uScrimNormalT: {
        value: (src.uniforms.uScrimNormalT?.value instanceof THREE.Vector4
          ? src.uniforms.uScrimNormalT.value.clone()
          : new THREE.Vector4(0, 0, 1, 0)),
      },
      uScrimRightHW: {
        value: (src.uniforms.uScrimRightHW?.value instanceof THREE.Vector4
          ? src.uniforms.uScrimRightHW.value.clone()
          : new THREE.Vector4(1, 0, 0, 0)),
      },
      uScrimUpHH: {
        value: (src.uniforms.uScrimUpHH?.value instanceof THREE.Vector4
          ? src.uniforms.uScrimUpHH.value.clone()
          : new THREE.Vector4(0, 1, 0, 0)),
      },
    };
    if (src.defines?.USE_GOBO_ARRAY) {
      uniforms.uGoboArray = { value: src.uniforms.uGoboArray?.value ?? null };
      uniforms.uGoboAverages = { value: src.uniforms.uGoboAverages?.value ?? new Float32Array(16).fill(1) };
    } else if (src.defines?.USE_GOBO_PACKED) {
      uniforms.uGoboAtlas = { value: src.uniforms.uGoboAtlas?.value ?? null };
      uniforms.uGoboAverages = { value: src.uniforms.uGoboAverages?.value ?? new Float32Array(16).fill(1) };
    }
    const proxyMat = new THREE.ShaderMaterial({
      clipping: src.clipping,
      vertexShader: VOLUMETRIC_BEAM_VERT,
      fragmentShader: VOLUMETRIC_BEAM_FRAG,
      defines: { ...(src.defines ?? {}), INSTANCED_BEAM: '' },
      transparent: src.transparent,
      blending: src.blending,
      blendSrc: src.blendSrc,
      blendDst: src.blendDst,
      blendEquation: src.blendEquation,
      blendSrcAlpha: src.blendSrcAlpha,
      blendDstAlpha: src.blendDstAlpha,
      blendEquationAlpha: src.blendEquationAlpha,
      premultipliedAlpha: src.premultipliedAlpha,
      side: src.side,
      depthWrite: src.depthWrite,
      depthTest: src.depthTest,
      depthFunc: src.depthFunc,
      colorWrite: src.colorWrite,
      toneMapped: src.toneMapped,
      fog: src.fog,
      dithering: src.dithering,
      uniforms,
    });
    copyShaderHooks(src, proxyMat);
    return proxyMat;
  },
  attributes: [
    {
      name: 'instEndRadiusDelta',
      itemSize: 1,
      write(material, out, offset) {
        out[offset] = Number((material as THREE.ShaderMaterial).uniforms.uEndRadiusDelta?.value ?? 0);
      },
    },
    {
      name: 'instColor',
      itemSize: 3,
      write(material, out, offset) {
        const color = (material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color;
        out[offset] = color.r;
        out[offset + 1] = color.g;
        out[offset + 2] = color.b;
      },
    },
    {
      name: 'instParams',
      itemSize: 4,
      write(material, out, offset) {
        const u = (material as THREE.ShaderMaterial).uniforms;
        out[offset] = Number(u.uIntensity.value);
        const topology = u.uPrismTopology?.value === SIX_FACET_LINEAR_PRISM ? SIX_FACET_LINEAR_PRISM : CIRCULAR_PRISM;
        out[offset + 1] = encodePrismMix(Number(u.uPrism.value), topology);
        out[offset + 2] = Number(u.uSoftness.value);
        out[offset + 3] = Number(u.uSeed.value);
      },
    },
    {
      name: 'instGobo',
      itemSize: 4,
      write(material, out, offset) {
        const g = (material as THREE.ShaderMaterial).uniforms.uGobo?.value as THREE.Vector4 | undefined;
        if (g) {
          out[offset] = g.x;
          out[offset + 1] = g.y;
          out[offset + 2] = g.z;
          out[offset + 3] = g.w;
        } else {
          out[offset] = 0;
          out[offset + 1] = 0;
          out[offset + 2] = 0;
          out[offset + 3] = 0;
        }
      },
    },
    {
      name: 'instOptic',
      itemSize: 4,
      write(material, out, offset) {
        const opt = (material as THREE.ShaderMaterial).uniforms.uOptic?.value as THREE.Vector4 | undefined;
        if (opt) {
          out[offset] = opt.x;
          out[offset + 1] = opt.y;
          out[offset + 2] = opt.z;
          out[offset + 3] = opt.w;
        } else {
          out[offset] = 0;
          out[offset + 1] = 0;
          out[offset + 2] = 2;
          out[offset + 3] = 0;
        }
      },
    },
  ],
  sharedUniforms: [
    'uHaze', 'uTime', 'uFloorY', 'uStageDeckBounds', 'uStageDeckY', 'uBackWallPlane',
    'uScrimCenter', 'uScrimNormalT', 'uScrimRightHW', 'uScrimUpHH',
    'uGoboArray', 'uGoboAtlas', 'uGoboAverages',
  ],
};
