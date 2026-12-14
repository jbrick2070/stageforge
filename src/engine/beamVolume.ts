import * as THREE from 'three';
import { BEAM_INTERVAL_GLSL } from './beamIntervalGlsl';
import { DEPTH_FX_HOOK_ID } from './depthAwareFx';
import { BATCH_HIDDEN_MASK } from './fxLayerSplit';
import { applyAtomicShaderPatch, hasShaderHook, registerShaderHook, unregisterShaderHook, type ShaderHookDescriptor } from './shaderHookRegistry';

const HOOK_ID = 'sf.beamInterval';
const RING_SIZE = 20;

const RAY_VARYINGS = /* glsl */ `
uniform vec4 uSfBeamShape;
varying vec3 sfBeamLocal;
flat varying vec3 sfBeamEye;
flat varying vec2 sfBeamFarRadius;
`;

const VOLUME_FRAGMENT = /* glsl */ `
${RAY_VARYINGS}
${BEAM_INTERVAL_GLSL}

// The analytic circular section fits inside the original 20-sided proxy.
// Test the actual polygon at the near plane to select the surviving face.
bool sfBeamProxyContains(vec3 p, vec3 shape) {
  if (p.y < 0.0 || p.y > shape.z) return false;
  if (dot(p.xz, p.xz) == 0.0) return true;
  const float step = 0.31415926536;
  float angle = (floor(atan(p.x, p.z) / step) + 0.5) * step;
  return dot(p.xz, vec2(sin(angle), cos(angle))) <= mix(shape.x, shape.y, p.y / shape.z);
}

// The existing half-resolution depth may identify a possible blocker, but
// cannot locate its edge at full resolution. Keep the old shading in those
// pixels. Sprint 92 can supply a resolved distance to sfClipBeamInterval.
bool sfBeamDepthClear(float endViewZ) {
  ivec2 size = textureSize(uSfLinDepth, 0);
  vec2 uv = gl_FragCoord.xy * uSfDepthInvRes;
  ivec2 lo = ivec2(floor(uv * vec2(size) - 0.5));
  for (int y = 0; y <= 1; y++) {
    for (int x = 0; x <= 1; x++) {
      ivec2 texel = clamp(lo + ivec2(x, y), ivec2(0), size - 1);
      if (texelFetch(uSfLinDepth, texel, 0).r <= endViewZ + uSfBeamSoftRange) return false;
    }
  }
  return true;
}

// x/y are visible ray distances in metres. z is zero for legacy, one
// for no contribution and two for the owner of a nonempty interval.
vec3 sfFindBeamInterval(vec3 eyeDir, float worldDistance) {
  if (uSfBeamShape.w == 0.0 || sfBeamFarRadius.y == 0.0 || uSfDepthFxOn < 0.5 || uHaze <= 0.0) return vec3(0.0);
  float viewRate = (viewMatrix * vec4(eyeDir, 0.0)).z;
  vec2 cameraRange = uSfDepthCamParams.xy / viewRate;
  vec3 ray = (sfBeamLocal - sfBeamEye) / worldDistance;
  vec3 shape = vec3(uSfBeamShape.x, sfBeamFarRadius.x, uSfBeamShape.z);
  shape.xy *= 0.9876883406;
  vec2 interval = sfTaperedBeamInterval(sfBeamEye, ray, shape, cameraRange);
  // Routing is identical on both proxy faces, including at silhouettes.
  // Test the full original proxy radius so that even a legacy rim keeps
  // its original shading where opaque depth could intersect it.
  vec3 expanded = vec3(uSfBeamShape.x, sfBeamFarRadius.x, shape.z);
  vec2 proxyRange = sfTaperedBeamInterval(sfBeamEye, ray, expanded, cameraRange);
  if (proxyRange.y > proxyRange.x && !sfBeamDepthClear(proxyRange.y * viewRate)) return vec3(0.0);
  if (interval.y <= interval.x) return vec3(0.0, 0.0, 1.0);
  bool entryClipped = sfBeamProxyContains(sfBeamEye + ray * cameraRange.x, shape);
  return vec3(interval, gl_FrontFacing != entryClipped ? 2.0 : 1.0);
}
`;

const VERTEX_POSITION = 'vec4 world = m * vec4(local, 1.0);';
const VERTEX_DECL = '#include <clipping_planes_pars_vertex>';
const FRAGMENT_MAIN = 'float attenuation = beamAttenuation(reach, wash);';
const FRAGMENT_OUTPUT = 'gl_FragColor = vec4(uColor, clamp((body + lens) * uIntensity * nearEyeFade, 0.0, 1.0));';

const INTERVAL_HOOK: ShaderHookDescriptor = {
  id: HOOK_ID,
  cacheKey: '|sf.beamInterval1',
  order: 60,
  patch(shader) {
    applyAtomicShaderPatch(shader, HOOK_ID, {
      vertex: [
        { anchor: VERTEX_DECL, replacement: `${VERTEX_DECL}\n${RAY_VARYINGS}` },
        {
          anchor: VERTEX_POSITION,
          replacement: `${VERTEX_POSITION}
    float sfSign = uSfBeamShape.w;
    sfBeamFarRadius = vec2(uSfBeamShape.y - endRadiusDelta, 0.0);
    sfBeamLocal = vec3(local.x, sfSign * local.y - uLensOffset, local.z);
    sfBeamEye = vec3(0.0);
    if (sfSign != 0.0 && sfBeamFarRadius.x > 0.0) {
      mat3 sfTransform = mat3(m);
      if (abs(determinant(sfTransform)) > 1e-12) {
        vec3 p = inverse(sfTransform) * (cameraPosition - m[3].xyz);
        sfBeamEye = vec3(p.x, p.y * sfSign - uLensOffset, p.z);
        sfBeamFarRadius.y = 1.0;
      }
    }`,
        },
      ],
      fragment: [
        { anchor: 'float beamProfile(', replacement: `${VOLUME_FRAGMENT}\nfloat beamProfile(` },
        {
          anchor: FRAGMENT_MAIN,
          replacement: `${FRAGMENT_MAIN}
    vec3 sfInterval = vec3(0.0);
    bool sfCap = vUv.x > 1.5;
#if !defined(TONE_MAPPING)
    if (!isOrthographic) sfInterval = sfFindBeamInterval(eye, length(cameraPosition - vWorld));
#endif
    if (sfCap && sfInterval.z < 2.0) discard;`,
        },
        {
          anchor: FRAGMENT_OUTPUT,
          replacement: `${FRAGMENT_OUTPUT}
    if (sfInterval.z > 0.0) {
      float air = 0.0;
      if (sfInterval.z > 1.5) {
        float t = (sfInterval.x + sfInterval.y) * 0.5;
        float worldDistance = length(cameraPosition - vWorld);
        vec3 point = cameraPosition - eye * t;
        vec3 localPoint = mix(sfBeamEye, sfBeamLocal, t / worldDistance);
        float axial = clamp(localPoint.y / uSfBeamShape.z, 0.0, 1.0);
        float coneR = mix(uSfBeamShape.x, sfBeamFarRadius.x, axial);
        float fieldRadius = clamp(length(localPoint.xz) / (coneR * 0.9876883406), 0.0, 1.0);
        float footprint = mix(uSfBeamShape.x, sfBeamFarRadius.x, reach);
        float worldRadius = radius * (coneR / footprint);
        float angle = vCrossAndAzimuth.w;
        vec2 projectionAxis = vec2(cos(angle), sin(angle));
        float signedAcross = clamp(dot(localPoint.xz, projectionAxis) / coneR, -1.0, 1.0)
          * min(1.0, length(vCrossAndAzimuth.xyz));
        float shape = beamProfile(signedAcross, fieldRadius, axial, wash, point, vRadial, worldRadius, true);
        float density = uHaze * airDensityVariation(point, uTime);
        float integrated = sfUniformBeamScatter(density, sfInterval.y - sfInterval.x);
        air = mix(0.25, 0.13, wash) * integrated * beamAttenuation(axial, wash) * shape * scatter
          * beamClipFade(point) * smoothstep(BEAM_NEAR_FADE_START_M, BEAM_NEAR_FADE_END_M, t);
      }
      float lensAlpha = sfCap ? 0.0 : lens * nearEyeFade;
      gl_FragColor.a = clamp((air + lensAlpha) * uIntensity, 0.0, 1.0);
    }`,
        },
      ],
      uniforms: { uSfBeamShape: shader.uniforms.uSfBeamShape ?? { value: new THREE.Vector4() } },
    });
  },
};

type Coverage = {
  geometry: THREE.BufferGeometry;
  shape: THREE.Vector4;
  release: () => void;
};

function makeCoverage(source: THREE.CylinderGeometry): Omit<Coverage, 'release'> | null {
  const { radiusTop, radiusBottom, height, radialSegments, heightSegments, openEnded } = source.parameters;
  if (!openEnded || radialSegments !== RING_SIZE || heightSegments !== 1 || !source.index) return null;
  const count = source.attributes.position.count;
  if (count !== 2 * (RING_SIZE + 1)) return null;
  const uv = source.attributes.uv;
  const floor = uv.getY(0) === 0;
  const geometry = new THREE.BufferGeometry();
  const indices = Array.from(source.index.array);
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (attribute instanceof THREE.InstancedBufferAttribute) {
      geometry.setAttribute(name, attribute);
      continue;
    }
    const size = attribute.itemSize;
    const values = new Float32Array((count + 2 * RING_SIZE) * size);
    values.set(attribute.array);
    for (let end = 0; end < 2; end++) {
      for (let i = 0; i < RING_SIZE; i++) {
        const from = (end * (RING_SIZE + 1) + i) * size;
        const to = (count + end * RING_SIZE + i) * size;
        values.set(attribute.array.subarray(from, from + size), to);
        if (name === 'uv') values[to] = 2;
      }
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(values, size));
  }
  for (let i = 1; i < RING_SIZE - 1; i++) {
    indices.push(count, count + i, count + i + 1);
    const bottom = count + RING_SIZE;
    indices.push(bottom, bottom + i + 1, bottom + i);
  }
  geometry.setIndex(indices);
  geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
  return { geometry, shape: new THREE.Vector4(floor ? radiusBottom : radiusTop, floor ? radiusTop : radiusBottom, height, floor ? 1 : -1) };
}

/** Supply the closed shell only during the existing Cinematic FX draw. */
export class BeamVolumeCoverage {
  private readonly covers = new Map<THREE.CylinderGeometry, Coverage>();
  private readonly releaseHooks = new Map<THREE.ShaderMaterial, () => void>();
  private readonly active: { mesh: THREE.Mesh; source: THREE.CylinderGeometry; uniform: THREE.IUniform<THREE.Vector4> }[] = [];
  private readonly disabledShape = new THREE.Vector4();

  public render(objects: readonly THREE.Object3D[], renderFx: () => void): void {
    try {
      for (const object of objects) {
        const mesh = object as THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
        const material = mesh.material;
        if (!mesh.isMesh || !mesh.visible || (mesh.layers.mask >>> 0) === BATCH_HIDDEN_MASK ||
            !(material instanceof THREE.ShaderMaterial) || !material.userData.roundBeamVolume) continue;
        const source = mesh.geometry;
        if (!(source instanceof THREE.CylinderGeometry) || !hasShaderHook(material, DEPTH_FX_HOOK_ID) ||
            !(material.uniforms.uHaze?.value > 0)) continue;
        let cover = this.covers.get(source);
        if (!cover) {
          const shell = makeCoverage(source);
          if (!shell) continue;
          const release = () => {
            source.removeEventListener('dispose', release);
            // Leave the instance attributes owned by RenderBatcher.
            for (const [name, attribute] of Object.entries(shell.geometry.attributes)) {
              if (attribute instanceof THREE.InstancedBufferAttribute) shell.geometry.deleteAttribute(name);
            }
            shell.geometry.dispose();
            this.covers.delete(source);
          };
          source.addEventListener('dispose', release);
          cover = { ...shell, release };
          this.covers.set(source, cover);
        }
        if (!this.releaseHooks.has(material)) {
          registerShaderHook(material, INTERVAL_HOOK);
          const release = () => {
            material.removeEventListener('dispose', release);
            unregisterShaderHook(material, HOOK_ID);
            delete material.uniforms.uSfBeamShape;
            this.releaseHooks.delete(material);
          };
          material.addEventListener('dispose', release);
          this.releaseHooks.set(material, release);
        }
        const uniform = material.uniforms.uSfBeamShape ??= { value: this.disabledShape };
        this.active.push({ mesh, source, uniform });
        uniform.value = cover.shape;
        mesh.geometry = cover.geometry as THREE.CylinderGeometry;
      }
      renderFx();
    } finally {
      for (const { mesh, source, uniform } of this.active) {
        uniform.value = this.disabledShape;
        mesh.geometry = source;
      }
      this.active.length = 0;
    }
  }

  public dispose(): void {
    for (const cover of this.covers.values()) cover.release();
    for (const release of this.releaseHooks.values()) release();
  }
}
