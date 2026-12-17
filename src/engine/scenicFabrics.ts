import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { GOBO_PROJECTION_GLSL } from './goboProjection';
import { registerShaderHook, replaceAnchorOnce, type ShaderHookDescriptor } from './shaderHookRegistry';

/**
 * Theatrical Scrims, Silver Projection Gauze, Pleated Velvet Drapes & Matte Cyclorama Washes.
 *
 * - Scrims & projection gauze implement fixed transmission + contrast reveal (`Lout = Lfabric + T * Lbehind`),
 *   coverage-aware premultiplied composition (separate desktop linear vs XR display-space), anisotropic metric
 *   weave frequencies, up to 4 captured hero beams (reusing Sprint 3 gobo projection) + 2 laser planes,
 *   finite scrim-plane intersection tests (never global half-space!), and top-pinned 2-wave cloth sway (`uv.y = 1` top).
 * - Velvet drapes use 32-48 pleats, MeshPhysicalMaterial (`sheen: 0.85, sheenRoughness: 0.55, roughness: 0.92, transmission: 0`),
 *   and ONE lazy engine-owned 256x256 RG8 weave/roughness map (174,762 B with mips; 0 bytes when unused).
 * - Cyclorama uses roughness 0.95, metalness 0, and `mix(bottomColor/(1+3.8*v^2), topColor/(1+3.8*(1-v)^2), v)` in linear space.
 */

export type ScrimMaterialKind = 'white-sharkstooth' | 'black-sharkstooth' | 'silver-gauze';

export interface ScrimMaterialSpec {
  readonly kind: ScrimMaterialKind;
  readonly label: string;
  /** Fixed optical transmission T in (0, 1). */
  readonly transmission: number;
  /** Linear diffuse albedo preset. */
  readonly albedo: number;
  /** Artistic directional gain (1.0 for cotton/poly sharkstooth; 2.2 candidate for silver projection gauze). */
  readonly directionalGain: number;
  /** Anisotropic metric weave frequencies in threads per metre (horizontal, vertical). */
  readonly weaveFreqPerM: readonly [number, number];
  readonly provenanceNote: string;
}

export const SCRIM_MATERIAL_SPECS: Readonly<Record<ScrimMaterialKind, ScrimMaterialSpec>> = Object.freeze({
  'white-sharkstooth': Object.freeze({
    kind: 'white-sharkstooth',
    label: 'White sharkstooth scrim',
    transmission: 0.55,
    albedo: 0.78,
    directionalGain: 1.0,
    weaveFreqPerM: [240, 380] as const, // Anisotropic pitch informed by 1.25x2.5 mm GobelinTulle opening ratio
    provenanceNote: 'Transmission informed by ShowTex GobelinTulle 52-55% open-area range; albedo is a visual preset.',
  }),
  'black-sharkstooth': Object.freeze({
    kind: 'black-sharkstooth',
    label: 'Black sharkstooth scrim',
    transmission: 0.58,
    albedo: 0.09,
    directionalGain: 1.0,
    weaveFreqPerM: [240, 380] as const,
    provenanceNote: 'Generic visual preset for black theatrical sharkstooth scrim.',
  }),
  'silver-gauze': Object.freeze({
    kind: 'silver-gauze',
    label: 'Silver projection gauze',
    transmission: 0.80,
    albedo: 0.72,
    directionalGain: 2.2,
    weaveFreqPerM: [310, 310] as const,
    provenanceNote: 'Artistic approximation; manufacturer Hologauze sheet states 91% polyamide/9% silver 17 g/m^2 without measured T or gain.',
  }),
});

export interface FiniteScrimPlane {
  readonly center: THREE.Vector3;
  readonly right: THREE.Vector3;
  readonly up: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly transmission: number;
}

/**
 * Exact finite scrim-plane segment intersection test (NEVER a global half-space!).
 * Returns transmission multiplier `T` if the segment `p0 -> p1` pierces the finite scrim rectangle,
 * or `1.0` if the ray passes beside, in front of, behind, or parallel to the scrim.
 */
export function evaluateFiniteScrimTransmission(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  scrims: readonly FiniteScrimPlane[],
): number {
  let transmission = 1.0;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;

  for (let i = 0; i < scrims.length; i++) {
    const s = scrims[i];
    const denom = dx * s.normal.x + dy * s.normal.y + dz * s.normal.z;
    if (Math.abs(denom) <= 1e-6) continue;
    const ox = s.center.x - p0.x;
    const oy = s.center.y - p0.y;
    const oz = s.center.z - p0.z;
    const t = (ox * s.normal.x + oy * s.normal.y + oz * s.normal.z) / denom;
    if (t <= 1e-4 || t >= 1 - 1e-4) continue;

    const hx = p0.x + dx * t - s.center.x;
    const hy = p0.y + dy * t - s.center.y;
    const hz = p0.z + dz * t - s.center.z;
    const u = hx * s.right.x + hy * s.right.y + hz * s.right.z;
    const v = hx * s.up.x + hy * s.up.y + hz * s.up.z;
    if (Math.abs(u) <= s.halfWidth && Math.abs(v) <= s.halfHeight) {
      transmission *= Math.max(0, Math.min(1, s.transmission));
    }
  }
  return transmission;
}

/**
 * Evaluate top-pinned 2-wave cloth sway displacement (`uv.y = 1` at top batten -> 0 displacement).
 */
export function evaluateClothSwayOffset(worldX: number, uvY: number, timeSec: number): number {
  const pin = Math.max(0, 1 - Math.max(0, Math.min(1, uvY)));
  if (pin <= 0) return 0;
  const pinSq = pin * pin;
  return (0.04 * Math.sin(0.9 * worldX + 0.75 * timeSec) + 0.015 * Math.sin(2.1 * worldX - 1.15 * timeSec)) * pinSq;
}

export const SCRIM_MAX_HERO_BEAMS = 4;
export const SCRIM_MAX_LASER_PLANES = 2;

const SCRIM_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec2 aMetricUv;
  uniform float uTime;
  uniform float uSwayScale;
  varying vec2 vUv;
  varying vec2 vMetricUv;
  varying vec3 vWorld;
  varying vec3 vNormalWorld;

  void main() {
    vUv = uv;
    vMetricUv = aMetricUv;
    // Top-pinned 2-wave cloth sway (uv.y = 1 is top truss/batten).
    float pin = 1.0 - clamp(uv.y, 0.0, 1.0);
    float pinSq = pin * pin * uSwayScale;
    vec4 baseWorld = modelMatrix * vec4(position, 1.0);
    float wx = baseWorld.x;
    float sway = (0.04 * sin(0.9 * wx + 0.75 * uTime) + 0.015 * sin(2.1 * wx - 1.15 * uTime)) * pinSq;
    float dSwayDx = (0.04 * 0.9 * cos(0.9 * wx + 0.75 * uTime) + 0.015 * 2.1 * cos(2.1 * wx - 1.15 * uTime)) * pinSq;
    vec3 displaced = position + normal * sway;
    vec3 perturbedLocalN = normalize(normal - vec3(dSwayDx, 0.0, 0.0));
    vec4 wp = modelMatrix * vec4(displaced, 1.0);
    vWorld = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * perturbedLocalN);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const SCRIM_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uTransmission;
  uniform float uAlbedo;
  uniform float uDirectionalGain;
  uniform float uVeilBoost;
  uniform vec2 uWeaveFreq;
  uniform vec3 uFrontWashColor;
  uniform float uFrontWashIntensity;
  uniform float uMasterGate;

  // Up to 4 captured hero beams (sharing Sprint 3 optical projection basis).
  uniform int uHeroBeamCount;
  uniform vec3 uBeamOrigin[4];
  uniform vec3 uBeamAxis[4];
  uniform vec3 uBeamBasisX[4];
  uniform vec3 uBeamBasisY[4];
  uniform vec4 uBeamColorPower[4];  // linear RGB, intensity
  uniform vec4 uBeamOptics[4];      // lensRadius, slope, goboSlot, goboRotRad

  // Up to 2 captured laser sheet planes.
  uniform int uLaserCount;
  uniform vec3 uLaserOrigin[2];
  uniform vec3 uLaserNormal[2];
  uniform vec4 uLaserColorPower[2]; // linear RGB, intensity

  varying vec2 vUv;
  varying vec2 vMetricUv;
  varying vec3 vWorld;
  varying vec3 vNormalWorld;

  ${GOBO_PROJECTION_GLSL}

  void main() {
    // Evaluate ALL screen-space derivatives BEFORE any discard or branch (GLSL ES 3.0).
    vec3 dWx = dFdx(vWorld);
    vec3 dWy = dFdy(vWorld);
    vec2 weaveCoord = vMetricUv * uWeaveFreq;
    vec2 fw = max(fwidth(weaveCoord), vec2(1e-4));
    vec2 cell = abs(fract(weaveCoord) - 0.5);
    // Ordered clamp bounds even when derivative width exceeds 0.5 (fully minified limit).
    float gx = fw.x >= 0.5 ? 0.45 : (1.0 - smoothstep(max(0.0, 0.22 - fw.x * 0.5), min(0.5, 0.22 + fw.x * 0.5), cell.x));
    float gy = fw.y >= 0.5 ? 0.45 : (1.0 - smoothstep(max(0.0, 0.22 - fw.y * 0.5), min(0.5, 0.22 + fw.y * 0.5), cell.y));
    float threadCoverage = clamp(gx + gy - gx * gy, 0.0, 1.0);
    #include <clipping_planes_fragment>

    // Fixed optical transmission T = (1 - c) + c * tThread anchored around uTransmission.
    float effTransmission = clamp(uTransmission * (1.0 - uVeilBoost * 0.5), 0.05, 0.95);
    float opacity = clamp(1.0 - effTransmission, 0.05, 0.95);
    float weaveMod = mix(0.86, 1.14, threadCoverage);

    vec3 n = gl_FrontFacing ? normalize(vNormalWorld) : -normalize(vNormalWorld);
    vec3 viewDir = normalize(cameraPosition - vWorld);

    // Linear fabric radiance (already coverage-weighted once; zero under hard blackout).
    vec3 lFabric = vec3(0.0);
    if (uMasterGate > 0.001) {
      // Front lighting reveal wash (approximately 45 deg front key by default).
      float frontSide = gl_FrontFacing ? 1.0 : 0.28;
      lFabric += uFrontWashColor * (uFrontWashIntensity * uAlbedo * opacity * weaveMod * frontSide);

      // Captured hero beams (reusing shared (O, D, X, Y) gobo projection contract).
      for (int i = 0; i < 4; i++) {
        if (i >= uHeroBeamCount) break;
        vec4 cp = uBeamColorPower[i];
        if (cp.w <= 0.001) continue;
        vec3 delta = vWorld - uBeamOrigin[i];
        float z = dot(delta, uBeamAxis[i]);
        if (z <= 0.05) continue;
        vec4 opt = uBeamOptics[i];
        float coneR = max(0.02, opt.x + z * opt.y);
        vec3 radial = delta - z * uBeamAxis[i];
        float rNorm = length(radial) / coneR;
        if (rNorm >= 1.15) continue;
        float support = 1.0 - smoothstep(0.92, 1.15, rNorm);
        float spotProfile = exp(-1.8 * rNorm * rNorm) * support;

        float goboMask = 1.0;
        #if defined(USE_GOBO_ARRAY) || defined(USE_GOBO_PACKED)
        if (opt.z >= 0.5) {
          vec2 q = vec2(dot(radial, uBeamBasisX[i]), dot(radial, uBeamBasisY[i])) / coneR;
          vec2 rotQ = goboRotateUv(q, opt.w);
          float analyticLod = log2(max(1.0, (length(cameraPosition - vWorld) * 0.0022) / max(coneR / 64.0, 1e-4)));
          goboMask = sampleGoboPattern(0.5 + 0.5 * rotQ, opt.z, analyticLod, 0.15);
        }
        #endif

        vec3 toLight = normalize(-delta);
        float ndl = abs(dot(n, toLight));
        // Directional gain favors forward/projective scatter on silver projection gauze.
        float dirBoost = mix(1.0, uDirectionalGain, smoothstep(0.2, 0.95, abs(dot(viewDir, -uBeamAxis[i]))));
        float atten = 1.0 / (1.0 + 0.022 * z * z);
        lFabric += cp.rgb * (cp.w * spotProfile * goboMask * ndl * dirBoost * atten * uAlbedo * opacity * weaveMod);
      }

      // Captured laser sheets intersecting the scrim plane.
      for (int j = 0; j < 2; j++) {
        if (j >= uLaserCount) break;
        vec4 lp = uLaserColorPower[j];
        if (lp.w <= 0.001) continue;
        float planeDist = abs(dot(vWorld - uLaserOrigin[j], uLaserNormal[j]));
        float derivDist = abs(dot(dWx, uLaserNormal[j])) + abs(dot(dWy, uLaserNormal[j]));
        float bandWidth = max(0.035, derivDist * 1.5);
        float line = 1.0 - smoothstep(0.0, bandWidth, planeDist);
        lFabric += lp.rgb * (lp.w * line * uAlbedo * opacity * uDirectionalGain * 1.35);
      }
      lFabric *= uMasterGate;
    }

    float nearEye = smoothstep(0.30, 0.90, length(cameraPosition - vWorld));
    lFabric *= nearEye;

    // Premultiplied-over output contract:
    //  - Desktop HDR (!TONE_MAPPING): linear radiance Lfabric with structural alpha (1 - T).
    //  - Direct XR (TONE_MAPPING): tone-map + sRGB-encode uncovered fabric response, then apply coverage once.
    #if defined( TONE_MAPPING )
      vec3 uncovered = lFabric / max(opacity, 0.05);
      gl_FragColor = vec4(uncovered, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor = vec4(gl_FragColor.rgb * opacity, opacity);
    #else
      gl_FragColor = vec4(lFabric, opacity);
    #endif
  }
`;

export interface TheatricalScrimHandle {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly spec: ScrimMaterialSpec;
  readonly plane: FiniteScrimPlane;
  readonly width: number;
  readonly height: number;
  dispose(): void;
}

/** Build a theatrical scrim / silver projection gauze plane with separate media & metric UVs. */
export function createTheatricalScrim(
  kind: ScrimMaterialKind,
  width: number,
  height: number,
  position: THREE.Vector3,
  yawRad = 0,
): TheatricalScrimHandle {
  const spec = SCRIM_MATERIAL_SPECS[kind];
  const segX = Math.max(8, Math.min(24, Math.round(width * 1.4)));
  const segY = Math.max(6, Math.min(16, Math.round(height * 1.4)));
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const uv = geo.attributes.uv;
  const metricUvs = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    metricUvs[i * 2] = uv.getX(i) * width;
    metricUvs[i * 2 + 1] = uv.getY(i) * height;
  }
  geo.setAttribute('aMetricUv', new THREE.BufferAttribute(metricUvs, 2));
  // Expand bounds conservatively for subtle 2-wave sway (+-0.06 m).
  geo.computeBoundingBox();
  geo.boundingBox!.expandByScalar(0.10);
  geo.computeBoundingSphere();

  const emptyVec3 = () => new THREE.Vector3(0, 0, 0);
  const emptyVec4 = () => new THREE.Vector4(0, 0, 0, 0);
  const mat = new THREE.ShaderMaterial({
    clipping: true,
    vertexShader: SCRIM_VERT,
    fragmentShader: SCRIM_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uSwayScale: { value: 1.0 },
      uTransmission: { value: spec.transmission },
      uAlbedo: { value: spec.albedo },
      uDirectionalGain: { value: spec.directionalGain },
      uVeilBoost: { value: 0 },
      uWeaveFreq: { value: new THREE.Vector2(spec.weaveFreqPerM[0], spec.weaveFreqPerM[1]) },
      uFrontWashColor: { value: new THREE.Color(0xffffff) },
      uFrontWashIntensity: { value: 0 },
      uMasterGate: { value: 1 },
      uHeroBeamCount: { value: 0 },
      uBeamOrigin: { value: [emptyVec3(), emptyVec3(), emptyVec3(), emptyVec3()] },
      uBeamAxis: { value: [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, -1, 0)] },
      uBeamBasisX: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] },
      uBeamBasisY: { value: [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)] },
      uBeamColorPower: { value: [emptyVec4(), emptyVec4(), emptyVec4(), emptyVec4()] },
      uBeamOptics: { value: [emptyVec4(), emptyVec4(), emptyVec4(), emptyVec4()] },
      uLaserCount: { value: 0 },
      uLaserOrigin: { value: [emptyVec3(), emptyVec3()] },
      uLaserNormal: { value: [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0)] },
      uLaserColorPower: { value: [emptyVec4(), emptyVec4()] },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquation: THREE.AddEquation,
    side: THREE.DoubleSide,
    toneMapped: true,
  });

  const mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
  mesh.name = spec.label;
  mesh.position.copy(position);
  mesh.rotation.y = yawRad;
  mesh.renderOrder = 20;

  const right = new THREE.Vector3(Math.cos(yawRad), 0, -Math.sin(yawRad));
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3(Math.sin(yawRad), 0, Math.cos(yawRad));
  const plane: FiniteScrimPlane = {
    center: position.clone(),
    right,
    up,
    normal,
    halfWidth: width * 0.5,
    halfHeight: height * 0.5,
    transmission: spec.transmission,
  };

  return {
    mesh,
    spec,
    plane,
    width,
    height,
    dispose: () => {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Generate a deterministic 256x256 RG8 fabric weave/roughness texture (174,762 B with mips).
 * R = subtle weave ambient occlusion in [0.78, 1.0], G = micro-roughness in [0.84, 0.98].
 * Allocated lazily ONLY when pleated velvet drapes are active (0 GPU bytes when unused).
 */
export const VELVET_WEAVE_TEX_SIZE = 256;
export const VELVET_WEAVE_MIP_BYTES = 174_762;

export function generateVelvetWeaveRg8Pixels(size = VELVET_WEAVE_TEX_SIZE): Uint8Array {
  const s = Math.max(16, Math.floor(size));
  const data = new Uint8Array(s * s * 2);
  for (let y = 0; y < s; y++) {
    const v = (y / s) * Math.PI * 2;
    for (let x = 0; x < s; x++) {
      const u = (x / s) * Math.PI * 2;
      const warp = 0.5 + 0.5 * Math.sin(u * 24 + Math.sin(v * 6) * 0.4);
      const weft = 0.5 + 0.5 * Math.sin(v * 32 + Math.cos(u * 8) * 0.3);
      const nap = 0.5 + 0.5 * Math.sin(u * 3.0 + v * 5.0);
      const ao = 0.80 + 0.14 * (warp * 0.55 + weft * 0.45) + 0.06 * nap;
      const rough = 0.85 + 0.12 * (1 - warp * weft * 0.6);
      const idx = (y * s + x) * 2;
      data[idx] = Math.round(Math.min(1, Math.max(0, ao)) * 255);
      data[idx + 1] = Math.round(Math.min(1, Math.max(0, rough)) * 255);
    }
  }
  return data;
}

export function createVelvetWeaveTexture(): THREE.DataTexture {
  const pixels = generateVelvetWeaveRg8Pixels(VELVET_WEAVE_TEX_SIZE);
  const tex = new THREE.DataTexture(pixels, VELVET_WEAVE_TEX_SIZE, VELVET_WEAVE_TEX_SIZE, THREE.RGFormat, THREE.UnsignedByteType);
  tex.name = 'stageforge-velvet-weave-rg8';
  tex.internalFormat = 'RG8';
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 4);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

let sharedVelvetWeaveTex: THREE.DataTexture | null = null;

/** Single module-owned 256×256 RG8 velvet weave texture shared across authored drapes (175 KB once, 0 B when unused). */
export function getSharedVelvetWeaveTexture(): THREE.DataTexture {
  if (!sharedVelvetWeaveTex) {
    sharedVelvetWeaveTex = createVelvetWeaveTexture();
    sharedVelvetWeaveTex.userData.sharedVenueTexture = true;
  }
  return sharedVelvetWeaveTex;
}

const VELVET_WEAVE_HOOK_ID = 'velvet-weave-rg8';
const VELVET_WEAVE_CACHE_KEY = '|stageforge-velvet-weave-rg8-v1';

/**
 * Create a pleated velvet curtain material using Three.js MeshPhysicalMaterial Charlie/Neubelt sheen
 * and explicit RG8 channel decode via `ShaderHookRegistry` (R = weave AO, G = roughness).
 */
export function createPleatedVelvetMaterial(
  colorHex: number,
  sheenHex: number,
  weaveTex?: THREE.DataTexture,
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'pleatedVelvet',
    color: colorHex,
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.85,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color(sheenHex),
    transmission: 0,
    side: THREE.DoubleSide,
  });

  if (!weaveTex) return mat;
  const hook: ShaderHookDescriptor = {
    id: VELVET_WEAVE_HOOK_ID,
    cacheKey: VELVET_WEAVE_CACHE_KEY,
    order: 12,
    patch(shader) {
      shader.uniforms.uVelvetWeaveMap = { value: weaveTex };
      const vPars = replaceAnchorOnce(
        shader.vertexShader,
        '#include <common>',
        `#include <common>\nvarying vec2 vVelvetUv;`,
        `${VELVET_WEAVE_HOOK_ID}:vpars`,
      );
      if (vPars.applied) shader.vertexShader = vPars.source;

      const vPos = replaceAnchorOnce(
        shader.vertexShader,
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvVelvetUv = uv * vec2(6.0, 4.0);`,
        `${VELVET_WEAVE_HOOK_ID}:vpos`,
      );
      if (vPos.applied) shader.vertexShader = vPos.source;

      const fPars = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <common>',
        `#include <common>\nuniform sampler2D uVelvetWeaveMap;\nvarying vec2 vVelvetUv;`,
        `${VELVET_WEAVE_HOOK_ID}:fpars`,
      );
      if (fPars.applied) shader.fragmentShader = fPars.source;

      const fRough = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
vec2 velvetRg = texture2D(uVelvetWeaveMap, vVelvetUv).rg;
diffuseColor.rgb *= mix(0.75, 1.0, velvetRg.r);
roughnessFactor = clamp(roughnessFactor * mix(0.88, 1.06, velvetRg.g), 0.72, 1.0);`,
        `${VELVET_WEAVE_HOOK_ID}:frough`,
      );
      if (fRough.applied) shader.fragmentShader = fRough.source;
    },
  };
  registerShaderHook(mat, hook);
  return mat;
}

/** Build pleated curtain geometry (32-48 sinusoidal folds across width, clean normals & UVs). */
export function buildPleatedVelvetGeometry(
  width: number,
  height: number,
  folds = 36,
  foldDepth = 0.085,
): THREE.BufferGeometry {
  const clampedFolds = Math.max(16, Math.min(48, Math.round(folds)));
  const segX = clampedFolds * 2;
  const segY = 4;
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const u = (x / Math.max(0.01, width)) + 0.5;
    const z = Math.sin(u * Math.PI * 2 * clampedFolds) * foldDepth * 0.5;
    pos.setZ(i, z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export interface CycloramaHandle {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  readonly uniforms: {
    uCycTopColor: { value: THREE.Color };
    uCycBottomColor: { value: THREE.Color };
    uCycIntensity: { value: number };
  };
  dispose(): void;
}

const CYC_WASH_HOOK_ID = 'cyclorama-wash';
const CYC_WASH_CACHE_KEY = '|stageforge-cyclorama-wash-v1';

/**
 * Create a matte curved cyclorama (roughness 0.95, metalness 0) with top/bottom linear wash
 * `mix(bottomColor / (1 + 3.8 * v^2), topColor / (1 + 3.8 * (1 - v)^2), v)` integrated via `ShaderHookRegistry`.
 */
export function createMatteCyclorama(
  width: number,
  height: number,
  curveRadius: number,
  position: THREE.Vector3,
): CycloramaHandle {
  const segX = 32;
  const segY = 8;
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  const arcSpan = Math.min(Math.PI * 0.45, width / Math.max(4, curveRadius));
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / Math.max(0.01, width); // -0.5 .. 0.5
    const theta = u * arcSpan;
    const cx = Math.sin(theta) * curveRadius;
    const cz = (1 - Math.cos(theta)) * curveRadius;
    pos.setX(i, cx);
    pos.setZ(i, cz);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const uniforms = {
    uCycTopColor: { value: new THREE.Color(0x0b1a48) },
    uCycBottomColor: { value: new THREE.Color(0x3a1840) },
    uCycIntensity: { value: 0 },
  };
  const mat = new THREE.MeshStandardMaterial({
    name: 'matteCyclorama',
    color: 0x1e222b,
    roughness: 0.95,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.innerWidth > 640 && !(globalThis as { __sfWebXrActive?: number }).__sfWebXrActive && !window.location?.pathname?.includes('xr-show')) {
    void import('./venuePbrTextures').then((m) => m.applyVenuePbrPreset(mat, 'mc', false, {
      repeat: [Math.max(1, Math.round(width / 2)), Math.max(1, Math.round(height / 2))],
    })).catch(() => {});
  }

  registerShaderHook(mat, {
    id: CYC_WASH_HOOK_ID,
    cacheKey: CYC_WASH_CACHE_KEY,
    order: 15,
    patch(shader) {
      shader.uniforms.uCycTopColor = uniforms.uCycTopColor;
      shader.uniforms.uCycBottomColor = uniforms.uCycBottomColor;
      shader.uniforms.uCycIntensity = uniforms.uCycIntensity;

      const vp = replaceAnchorOnce(shader.vertexShader, '#include <common>', `#include <common>\nvarying float vCycV;`, `${CYC_WASH_HOOK_ID}:vp`);
      if (vp.applied) shader.vertexShader = vp.source;
      const vb = replaceAnchorOnce(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>\nvCycV = uv.y;`, `${CYC_WASH_HOOK_ID}:vb`);
      if (vb.applied) shader.vertexShader = vb.source;
      const fp = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <common>',
        `#include <common>\nuniform vec3 uCycTopColor;\nuniform vec3 uCycBottomColor;\nuniform float uCycIntensity;\nvarying float vCycV;`,
        `${CYC_WASH_HOOK_ID}:fp`,
      );
      if (fp.applied) shader.fragmentShader = fp.source;
      const fo = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <opaque_fragment>',
        `if (uCycIntensity > 0.001) {
  float cv = clamp(vCycV, 0.0, 1.0);
  vec3 cycWash = mix(uCycBottomColor / (1.0 + 3.8 * cv * cv), uCycTopColor / (1.0 + 3.8 * (1.0 - cv) * (1.0 - cv)), cv);
  outgoingLight += cycWash * uCycIntensity;
}
#include <opaque_fragment>`,
        `${CYC_WASH_HOOK_ID}:fo`,
      );
      if (fo.applied) shader.fragmentShader = fo.source;
    },
  });

  const mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
  mesh.name = 'Curved matte cyclorama';
  mesh.position.copy(position);

  return {
    mesh,
    uniforms,
    dispose: () => {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}
