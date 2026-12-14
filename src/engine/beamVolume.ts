import * as THREE from 'three';
import { BEAM_INTERVAL_GLSL } from './beamIntervalGlsl';
import { DEPTH_FX_HOOK_ID } from './depthAwareFx';
import { BATCH_HIDDEN_MASK, belongsToScene } from './fxLayerSplit';
import { applyAtomicShaderPatch, BEAM_VOLUME_HOOK_ID, cloneMaterialWithHooks, hasShaderHook, registerShaderHook, type ShaderHookDescriptor } from './shaderHookRegistry';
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

// Feather only beyond the existing soft-depth margin. Interpolate coverage,
// not depth: a blocked nearest texel contributes at least one quarter and
// keeps this pixel on the legacy path. Sprint 92 can clip to resolved depth.
float sfBeamDepthConfidence(float endViewZ) {
  ivec2 size = textureSize(uSfLinDepth, 0);
  vec2 pixel = gl_FragCoord.xy * uSfDepthInvRes * vec2(size) - 0.5;
  ivec2 lo = ivec2(floor(pixel));
  vec2 fraction = fract(pixel);
  float confidence = 0.0;
  float margin = endViewZ + uSfBeamSoftRange;
  for (int y = 0; y <= 1; y++) {
    for (int x = 0; x <= 1; x++) {
      ivec2 texel = clamp(lo + ivec2(x, y), ivec2(0), size - 1);
      vec2 weight = mix(1.0 - fraction, fraction, vec2(x, y));
      confidence += weight.x * weight.y * smoothstep(margin, margin + 0.7, texelFetch(uSfLinDepth, texel, 0).r);
    }
  }
  return smoothstep(0.75, 1.0, confidence);
}

// xy are visible ray distances in metres, z blends legacy and integrated
// shading, and w is the integrated contribution's face ownership.
vec4 sfFindBeamInterval(vec3 eyeDir, float worldDistance) {
  if (uSfBeamShape.w == 0.0 || sfBeamFarRadius.y == 0.0 || uSfDepthFxOn < 0.5 || uHaze <= 0.0) return vec4(0.0);
  // A finite scrim projects a transmission boundary from the lens. Keep
  // its original per-face fade until interval clipping can account for it.
  if (uScrimNormalT.w > 0.001) return vec4(0.0);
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
  float confidence = proxyRange.y > proxyRange.x ? sfBeamDepthConfidence(proxyRange.y * viewRate) : 1.0;
  if (confidence <= 0.0 || interval.y <= interval.x) return vec4(0.0, 0.0, confidence, 0.0);
  bool entryClipped = sfBeamProxyContains(sfBeamEye + ray * cameraRange.x, shape);
  return vec4(interval, confidence, gl_FrontFacing != entryClipped ? 1.0 : 0.0);
}
`;

const VERTEX_POSITION = 'vec4 world = m * vec4(local, 1.0);';
const VERTEX_DECL = '#include <clipping_planes_pars_vertex>';
const FRAGMENT_MAIN = 'float attenuation = beamAttenuation(reach, wash);';
const FRAGMENT_OUTPUT = 'gl_FragColor = vec4(uColor, clamp((body + lens) * uIntensity * nearEyeFade, 0.0, 1.0));';

const INTERVAL_HOOK: ShaderHookDescriptor = {
  id: BEAM_VOLUME_HOOK_ID,
  cacheKey: '|sf.beamInterval3',
  order: 60,
  patch(shader) {
    applyAtomicShaderPatch(shader, BEAM_VOLUME_HOOK_ID, {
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
    vec4 sfInterval = vec4(0.0);
    bool sfCap = vUv.x > 1.5;
#if !defined(TONE_MAPPING)
    if (!isOrthographic) sfInterval = sfFindBeamInterval(eye, length(cameraPosition - vWorld));
#endif
    if (sfCap && (sfInterval.z <= 0.0 || sfInterval.w == 0.0)) discard;`,
        },
        {
          anchor: FRAGMENT_OUTPUT,
          replacement: `${FRAGMENT_OUTPUT}
    if (sfInterval.z > 0.0) {
      float air = 0.0;
      if (sfInterval.w > 0.5) {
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
        float halfLength = (sfInterval.y - sfInterval.x) * 0.5;
        float axialSpan = (sfBeamLocal.y - sfBeamEye.y) * halfLength / (worldDistance * uSfBeamShape.z);
        float radiusSpan = (sfBeamFarRadius.x - uSfBeamShape.x) * axialSpan * (radius / footprint);
        vec4 goboSpan = vec4(-eye * halfLength, radiusSpan);
        float shape = beamProfile(signedAcross, fieldRadius, axial, wash, point, vRadial, worldRadius, true, goboSpan);
        float density = uHaze * airDensityVariation(point, uTime);
        float integrated = sfUniformBeamScatter(density, sfInterval.y - sfInterval.x);
        air = mix(0.25, 0.13, wash) * integrated * beamAttenuation(axial, wash) * shape * scatter
          * beamClipFade(point) * smoothstep(BEAM_NEAR_FADE_START_M, BEAM_NEAR_FADE_END_M, t);
      }
      float lensAlpha = sfCap ? 0.0 : lens * nearEyeFade;
      float legacyAir = sfCap ? 0.0 : body * nearEyeFade;
      gl_FragColor.a = clamp((mix(legacyAir, air, sfInterval.z) + lensAlpha) * uIntensity, 0.0, 1.0);
    }`,
        },
      ],
      uniforms: { uSfBeamShape: shader.uniforms.uSfBeamShape ?? { value: new THREE.Vector4(0, 0, 0, 0) } },
    });
  },
};

type Coverage = {
  geometry: THREE.BufferGeometry;
  shape: THREE.Vector4;
  release: (sourceDisposed?: boolean) => void;
};

type BeamMesh = THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
type BeamVariant = {
  sourceMaterial: THREE.ShaderMaterial;
  sourceGeometry: THREE.CylinderGeometry;
  version: number;
  material: THREE.ShaderMaterial;
  ready: boolean;
  release: () => void;
};

function isRoundBeam(object: THREE.Object3D): object is BeamMesh {
  const mesh = object as BeamMesh;
  const material = mesh.material;
  return mesh.isMesh && mesh.visible && (mesh.layers.mask >>> 0) !== BATCH_HIDDEN_MASK &&
    material instanceof THREE.ShaderMaterial && material.userData.roundBeamVolume &&
    mesh.geometry instanceof THREE.CylinderGeometry && hasShaderHook(material, DEPTH_FX_HOOK_ID);
}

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
  private readonly variants = new Map<BeamMesh, BeamVariant>();
  private readonly active: { mesh: BeamMesh; variant: BeamVariant }[] = [];
  private readonly disabledShape = new THREE.Vector4(0, 0, 0, 0);
  private pending: Promise<void> | undefined;

  public prepare(
    scene: THREE.Scene,
    objects: readonly THREE.Object3D[],
    compile: (group: THREE.Group) => Promise<unknown>,
  ): Promise<void> | undefined {
    for (const [mesh, variant] of this.variants) {
      if (!belongsToScene(mesh, scene) || mesh.material !== variant.sourceMaterial ||
          mesh.geometry !== variant.sourceGeometry || mesh.material.version !== variant.version) variant.release();
    }
    if (this.pending) return this.pending;

    let compileGroup: THREE.Group | undefined;
    const prepared: BeamVariant[] = [];
    for (const mesh of objects) {
      if (!isRoundBeam(mesh) || !belongsToScene(mesh, scene) || this.variants.has(mesh)) continue;
      const sourceMaterial = mesh.material;
      const sourceGeometry = mesh.geometry;
      const material = cloneMaterialWithHooks(sourceMaterial);
      // Only the shape belongs to the variant. Runtime optics still update the original uniforms.
      material.uniforms = { ...sourceMaterial.uniforms, uSfBeamShape: { value: this.disabledShape } };
      registerShaderHook(material, INTERVAL_HOOK);
      const release = () => {
        sourceGeometry.removeEventListener('dispose', release);
        sourceMaterial.removeEventListener('dispose', release);
        this.variants.delete(mesh);
        material.dispose();
      };
      sourceGeometry.addEventListener('dispose', release);
      sourceMaterial.addEventListener('dispose', release);
      const variant = { sourceMaterial, sourceGeometry, version: sourceMaterial.version, material, ready: false, release };
      this.variants.set(mesh, variant);
      prepared.push(variant);
      // Three's compileAsync polls the material's current program. Keep pending variants
      // off the live meshes so a legacy/direct draw cannot change the program it polls.
      (compileGroup ??= new THREE.Group()).add(mesh instanceof THREE.InstancedMesh
        ? new THREE.InstancedMesh(sourceGeometry, material, 0)
        : new THREE.Mesh(sourceGeometry, material));
    }
    if (!compileGroup) return;

    const pending = compile(compileGroup).then(() => {
      for (const variant of prepared) variant.ready = true;
    }).catch(() => {
      // Keep the legacy path on compile failure. Disposal or a new source can try again.
    }).finally(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    this.pending = pending;
    return pending;
  }

  public render(scene: THREE.Scene, objects: readonly THREE.Object3D[], renderFx: () => void): void {
    try {
      for (const object of objects) {
        if (!isRoundBeam(object) || !belongsToScene(object, scene)) continue;
        const mesh = object;
        const variant = this.variants.get(mesh);
        const material = mesh.material;
        const source = mesh.geometry;
        if (!variant?.ready || variant.sourceMaterial !== material || variant.sourceGeometry !== source || variant.version !== material.version ||
            !(material.uniforms.uHaze?.value > 0) || material.uniforms.uScrimNormalT?.value.w > 0.001) continue;
        let cover = this.covers.get(source);
        if (!cover) {
          const shell = makeCoverage(source);
          if (!shell) continue;
          const onSourceDispose = () => release(true);
          const release = (sourceDisposed = false) => {
            source.removeEventListener('dispose', onSourceDispose);
            // A live source owns shared instance buffers. If it is being
            // disposed, the drawn shell must free them even if the source
            // was never drawn and has no renderer disposal listener.
            if (!sourceDisposed) {
              for (const [name, attribute] of Object.entries(shell.geometry.attributes)) {
                if (attribute instanceof THREE.InstancedBufferAttribute) shell.geometry.deleteAttribute(name);
              }
            }
            shell.geometry.dispose();
            this.covers.delete(source);
          };
          source.addEventListener('dispose', onSourceDispose);
          cover = { ...shell, release };
          this.covers.set(source, cover);
        }
        this.active.push({ mesh, variant });
        variant.material.uniforms.uSfBeamShape.value = cover.shape;
        mesh.material = variant.material;
        mesh.geometry = cover.geometry as THREE.CylinderGeometry;
      }
      renderFx();
    } finally {
      for (const { mesh, variant } of this.active) {
        variant.material.uniforms.uSfBeamShape.value = this.disabledShape;
        mesh.geometry = variant.sourceGeometry;
        mesh.material = variant.sourceMaterial;
      }
      this.active.length = 0;
    }
  }

  public dispose(): void {
    this.pending = undefined;
    for (const cover of this.covers.values()) cover.release();
    for (const variant of this.variants.values()) variant.release();
  }
}
