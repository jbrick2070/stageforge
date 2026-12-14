import * as THREE from 'three';
import { CIRCULAR_PRISM, encodePrismMix, SIX_FACET_LINEAR_PRISM } from './prismPattern';
import type { ShaderProxy } from './renderBatcher';
import { VOLUMETRIC_BEAM_FRAG, VOLUMETRIC_BEAM_VERT } from './shaders';
import {
  BEAM_VOLUME_HOOK_ID,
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
const BEAM_FIELD_PROFILE_CACHE_KEY = '|stageforge-beam-profile-v2';

/**
 * Attach atomic projected-envelope beam/field profile & governed macro-zone/pixel-cell shader hook
 * (`beam-field-profile-v1`, order 35).
 * Works identically on both instanced (`INSTANCED_BEAM` via `instOptic`, `instZones`, `instCells0`, `instCells1`
 * at exact 15/16 WebGL2 vertex attribute locations, 0 extra textures) and unbatched (`uOptic`, `uZones`, `uCells0`,
 * `uCells1`) volumetric beam materials while preserving prism, gobo, HG haze scatter, clipping, and near-eye fade.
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
  attribute vec4 instZones;
  attribute highp vec4 instCells0;
  attribute highp vec4 instCells1;
  flat varying vec4 vInstOptic;
  flat varying vec4 vInstZones;
  flat varying highp vec4 vInstCells0;
  flat varying highp vec4 vInstCells1;
#endif`,
          },
          {
            label: 'vassign',
            anchor: 'vInstGobo = instGobo;',
            replacement: `vInstGobo = instGobo;
    vInstOptic = instOptic;
    vInstZones = instZones;
    vInstCells0 = instCells0;
    vInstCells1 = instCells1;`,
          },
        ],
        fragment: [
          {
            label: 'fdecl',
            anchor: '#include <clipping_planes_pars_fragment>',
            replacement: `#include <clipping_planes_pars_fragment>
#ifdef INSTANCED_BEAM
  flat varying vec4 vInstOptic;
  flat varying vec4 vInstZones;
  flat varying highp vec4 vInstCells0;
  flat varying highp vec4 vInstCells1;
  #define uOptic vInstOptic
  #define uZones vInstZones
  #define uCells0 vInstCells0
  #define uCells1 vInstCells1
#else
  uniform vec4 uOptic;
  uniform vec4 uZones;
  uniform highp vec4 uCells0;
  uniform highp vec4 uCells1;
#endif
float sfUnpackBeamCellByte(highp float p, int lane) {
  highp float divisor = lane == 0 ? 1.0 : (lane == 1 ? 256.0 : 65536.0);
  return mod(floor(p / divisor), 256.0) / 255.0;
}
float sfSampleBeamPackedCell(highp vec4 c0, highp vec4 c1, int idx) {
  int s = idx / 3;
  int lane = idx - s * 3;
  highp float packed = 0.0;
  if (s == 0) packed = c0.x;
  else if (s == 1) packed = c0.y;
  else if (s == 2) packed = c0.z;
  else if (s == 3) packed = c0.w;
  else if (s == 4) packed = c1.x;
  else if (s == 5) packed = c1.y;
  else if (s == 6) packed = c1.z;
  return sfUnpackBeamCellByte(packed, lane);
}`,
          },
          {
            label: 'fprofile',
            anchor: 'float profile = mix(beamCore, washProfile, wash);',
            replacement: `float profile = mix(beamCore, washProfile, wash);
    if (uOptic.w > 0.5) {
      float rNorm = fieldRadius;
      float pShape = exp(-0.69314718056 * pow(rNorm / max(uOptic.x, 1e-6), uOptic.z));
      pShape *= 1.0 - smoothstep(max(0.92, uOptic.y + 0.01), 1.0, rNorm);
      profile = pShape;
    }
    if (uCells1.w > 0.5) {
      float uAcross = clamp(across * 0.5 + 0.5, 0.0, 0.9999);
      if (uCells1.w > 4.5) {
        int cIdx = int(floor(uAcross * min(uCells1.w, 20.0)));
        profile *= mix(0.22, 1.0, sfSampleBeamPackedCell(uCells0, uCells1, cIdx));
      } else {
        int zIdx = int(floor(uAcross * 4.0));
        float zVal = zIdx == 0 ? uZones.x : (zIdx == 1 ? uZones.y : (zIdx == 2 ? uZones.z : uZones.w));
        profile *= mix(0.22, 1.0, zVal);
      }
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
    const hookSig = getShaderHookSignature(m, BEAM_VOLUME_HOOK_ID);
    return `${mesh.renderOrder}|${m.transparent ? 1 : 0}|${m.blendSrc}|${m.blendDst}|${m.blendEquation}|${m.blendSrcAlpha ?? ''}|${m.blendDstAlpha ?? ''}|${m.blendEquationAlpha ?? ''}|${m.premultipliedAlpha ? 1 : 0}|${m.side}|${m.depthTest ? 1 : 0}|${m.depthFunc}|${m.colorWrite ? 1 : 0}|${m.toneMapped ? 1 : 0}|${m.fog ? 1 : 0}|${m.dithering ? 1 : 0}|${lensOffset}|${goboMode}|${goboLow}|${hookSig}|${m.userData.roundBeamVolume ? 1 : 0}`;
  },
  createMaterial(source) {
    const src = source as THREE.ShaderMaterial;
    const uniforms: Record<string, THREE.IUniform> = {
      uLensOffset: { value: Number(src.uniforms.uLensOffset?.value ?? 0) },
      uHaze: { value: Number(src.uniforms.uHaze?.value ?? 0.78) },
      uTime: { value: Number(src.uniforms.uTime?.value ?? 0) },
      uFloorY: { value: Number(src.uniforms.uFloorY?.value ?? 0) },
      uDeckRects: { value: src.uniforms.uDeckRects?.value },
      uDeckHeights: { value: src.uniforms.uDeckHeights?.value },
      uDeckTop: { value: src.uniforms.uDeckTop?.value },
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
    proxyMat.userData.roundBeamVolume = src.userData.roundBeamVolume;
    copyShaderHooks(src, proxyMat);
    // The Cinematic pipeline owns the interval hook and its matching shell.
    unregisterShaderHook(proxyMat, BEAM_VOLUME_HOOK_ID);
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
    {
      name: 'instZones',
      itemSize: 4,
      write(material, out, offset) {
        const z = (material as THREE.ShaderMaterial).uniforms.uZones?.value as THREE.Vector4 | undefined;
        if (z) {
          out[offset] = z.x;
          out[offset + 1] = z.y;
          out[offset + 2] = z.z;
          out[offset + 3] = z.w;
        } else {
          out[offset] = 1;
          out[offset + 1] = 1;
          out[offset + 2] = 1;
          out[offset + 3] = 1;
        }
      },
    },
    {
      name: 'instCells0',
      itemSize: 4,
      write(material, out, offset) {
        const c = (material as THREE.ShaderMaterial).uniforms.uCells0?.value as THREE.Vector4 | undefined;
        if (c) {
          out[offset] = c.x;
          out[offset + 1] = c.y;
          out[offset + 2] = c.z;
          out[offset + 3] = c.w;
        } else {
          out[offset] = 0;
          out[offset + 1] = 0;
          out[offset + 2] = 0;
          out[offset + 3] = 0;
        }
      },
    },
    {
      name: 'instCells1',
      itemSize: 4,
      write(material, out, offset) {
        const c = (material as THREE.ShaderMaterial).uniforms.uCells1?.value as THREE.Vector4 | undefined;
        if (c) {
          out[offset] = c.x;
          out[offset + 1] = c.y;
          out[offset + 2] = c.z;
          out[offset + 3] = c.w;
        } else {
          out[offset] = 0;
          out[offset + 1] = 0;
          out[offset + 2] = 0;
          out[offset + 3] = 0;
        }
      },
    },
  ],
  sharedUniforms: [
    'uHaze', 'uTime', 'uFloorY', 'uDeckRects', 'uDeckHeights', 'uDeckTop', 'uBackWallPlane',
    'uScrimCenter', 'uScrimNormalT', 'uScrimRightHW', 'uScrimUpHH',
    'uGoboArray', 'uGoboAtlas', 'uGoboAverages',
  ],
};
