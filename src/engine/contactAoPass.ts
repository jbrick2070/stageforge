import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { ContactAoStageLike } from './cinematicPipeline';

/** Sentinel checked by `scripts/check-bundle.mjs` to enforce 100% lazy loading (0 B in startup closures). */
export const CONTACT_AO_SENTINEL = 'stageforge.contactAo.v1';

/** Locked EL6 Contact AO tuning parameters. */
export const CONTACT_AO_RADIUS_M = 1.10;
export const CONTACT_AO_MAX_STRENGTH = 0.60;
export const CONTACT_AO_DEFAULT_STRENGTH = 0.55;
export const CONTACT_AO_BIAS = 0.025;
export const CONTACT_AO_MAX_DISTANCE_M = 60.0;
export const CONTACT_AO_TAPS = 8;

/**
 * Screen-space Interleaved Gradient Noise expression matching `IGN_DITHER_TAIL_GLSL` in `shaders.ts`
 * (kept decoupled to prevent Rolldown chunk splitting into `xr-show.html`; asserted equal in unit tests).
 */
export const CONTACT_AO_IGN_EXPR =
  'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))';

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const CONTACT_AO_FRAG = /* glsl */ `
  uniform sampler2D tLinDepth;
  uniform vec2 uInvRes;
  // x = tanHalfFovX (persp) or orthoHalfW, y = tanHalfFovY (persp) or orthoHalfH, z = isOrtho (0/1), w = unused
  uniform vec4 uProjInfo;
  // x = near, y = far, z = radiusM, w = strength (<= 0.45)
  uniform vec4 uAoParams;
  // x = bias, y = maxDistM
  uniform vec2 uAoLimits;
  varying vec2 vUv;

  vec3 reconstructViewPos(vec2 uv, float z) {
    vec2 ndc = uv * 2.0 - 1.0;
    if (uProjInfo.z > 0.5) {
      return vec3(ndc.x * uProjInfo.x, ndc.y * uProjInfo.y, -z);
    }
    return vec3(ndc.x * uProjInfo.x * z, ndc.y * uProjInfo.y * z, -z);
  }

  void main() {
    float centerZ = texture2D(tLinDepth, vUv).r;
    // Sky / background / near-clipped void: strictly unoccluded (1.0).
    if (centerZ >= uAoParams.y * 0.985 || centerZ <= uAoParams.x * 1.001 || centerZ > uAoLimits.y) {
      gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
      return;
    }

    vec3 centerPos = reconstructViewPos(vUv, centerZ);

    // Min-delta neighbor selection avoids dark silhouette halos across depth discontinuities.
    vec2 uvL = vec2(max(0.0, vUv.x - uInvRes.x), vUv.y);
    vec2 uvR = vec2(min(1.0, vUv.x + uInvRes.x), vUv.y);
    vec2 uvD = vec2(vUv.x, max(0.0, vUv.y - uInvRes.y));
    vec2 uvU = vec2(vUv.x, min(1.0, vUv.y + uInvRes.y));

    float zL = texture2D(tLinDepth, uvL).r;
    float zR = texture2D(tLinDepth, uvR).r;
    float zD = texture2D(tLinDepth, uvD).r;
    float zU = texture2D(tLinDepth, uvU).r;

    vec3 dPdx = abs(zR - centerZ) < abs(centerZ - zL)
      ? (reconstructViewPos(uvR, zR) - centerPos)
      : (centerPos - reconstructViewPos(uvL, zL));
    vec3 dPdy = abs(zU - centerZ) < abs(centerZ - zD)
      ? (reconstructViewPos(uvU, zU) - centerPos)
      : (centerPos - reconstructViewPos(uvD, zD));

    vec3 rawN = cross(dPdx, dPdy);
    float nLen2 = dot(rawN, rawN);
    vec3 normal = nLen2 > 1e-10 ? (rawN * inversesqrt(nLen2)) : vec3(0.0, 0.0, 1.0);

    float ign = ${CONTACT_AO_IGN_EXPR};
    float baseAngle = ign * 6.28318530718;

    float radius = uAoParams.z;
    vec2 radiusUv;
    if (uProjInfo.z > 0.5) {
      radiusUv = vec2(
        radius / max(0.25, uProjInfo.x),
        radius / max(0.25, uProjInfo.y)
      ) * 0.5;
    } else {
      radiusUv = vec2(
        radius / max(0.25, centerZ * uProjInfo.x),
        radius / max(0.25, centerZ * uProjInfo.y)
      ) * 0.5;
    }
    radiusUv = clamp(radiusUv, uInvRes * 1.5, vec2(0.11));

    float occ = 0.0;
    float validTaps = 0.0;
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float angle = baseAngle + fi * 0.78539816339;
      float radialFrac = (fi + 0.5 + 0.35 * (ign - 0.5)) / 8.0;
      vec2 sampleUv = vUv + vec2(cos(angle), sin(angle)) * radiusUv * radialFrac;
      if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) continue;

      float sampleZ = texture2D(tLinDepth, sampleUv).r;
      if (sampleZ >= uAoParams.y * 0.985 || sampleZ <= uAoParams.x * 1.001) continue;

      vec3 samplePos = reconstructViewPos(sampleUv, sampleZ);
      vec3 diff = samplePos - centerPos;
      float dist2 = dot(diff, diff);
      if (dist2 < 1e-6) continue;

      float dist = sqrt(dist2);
      float ndotv = dot(normal, diff) / dist;
      float rangeCheck = smoothstep(radius * 1.35, radius * 0.25, dist);
      occ += max(0.0, ndotv - uAoLimits.x) * rangeCheck;
      validTaps += 1.0;
    }

    float normOcc = validTaps > 0.5 ? (occ / validTaps) : 0.0;
    float distFade = smoothstep(uAoLimits.y, uAoLimits.y * 0.65, centerZ);
    float strength = min(uAoParams.w, ${CONTACT_AO_MAX_STRENGTH.toFixed(2)});
    float ao = clamp(1.0 - normOcc * (strength * 2.2) * distFade, 1.0 - strength, 1.0);
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }
`;

export const CONTACT_AO_BLUR_FRAG = /* glsl */ `
  uniform sampler2D tAo;
  uniform sampler2D tLinDepth;
  uniform vec2 uTexelStep;
  varying vec2 vUv;

  void main() {
    float centerDepth = texture2D(tLinDepth, vUv).r;
    float centerAo = texture2D(tAo, vUv).r;
    float depthSigma = max(0.08, centerDepth * 0.04);

    float sum = centerAo * 0.28;
    float weightSum = 0.28;

    for (int i = -2; i <= 2; i++) {
      if (i == 0) continue;
      float fi = float(i);
      vec2 uv = clamp(vUv + uTexelStep * fi, vec2(0.0), vec2(1.0));
      float d = texture2D(tLinDepth, uv).r;
      float a = texture2D(tAo, uv).r;
      float spatial = abs(i) == 1 ? 0.24 : 0.12;
      float bilateral = exp(-abs(d - centerDepth) / depthSigma);
      float w = spatial * bilateral;
      sum += a * w;
      weightSum += w;
    }

    float blurred = clamp(sum / max(1e-4, weightSum), ${(1 - CONTACT_AO_MAX_STRENGTH).toFixed(2)}, 1.0);
    gl_FragColor = vec4(blurred, blurred, blurred, 1.0);
  }
`;

export const CONTACT_AO_COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tAo;
  uniform sampler2D tLinDepth;
  uniform vec2 uHalfRes;
  uniform vec2 uHalfInvRes;
  uniform float uMinAo;
  varying vec2 vUv;

  void main() {
    // EL6: Depth-aware 2x2 bilateral upsample using half-res linDepthRT (never sceneRT.depthTexture -> 0 feedback loop).
    vec2 f = vUv * uHalfRes - 0.5;
    vec2 base = floor(f);
    vec2 frac = clamp(f - base, vec2(0.0), vec2(1.0));

    vec2 uv00 = clamp((base + vec2(0.5, 0.5)) * uHalfInvRes, uHalfInvRes * 0.5, vec2(1.0) - uHalfInvRes * 0.5);
    vec2 uv10 = clamp((base + vec2(1.5, 0.5)) * uHalfInvRes, uHalfInvRes * 0.5, vec2(1.0) - uHalfInvRes * 0.5);
    vec2 uv01 = clamp((base + vec2(0.5, 1.5)) * uHalfInvRes, uHalfInvRes * 0.5, vec2(1.0) - uHalfInvRes * 0.5);
    vec2 uv11 = clamp((base + vec2(1.5, 1.5)) * uHalfInvRes, uHalfInvRes * 0.5, vec2(1.0) - uHalfInvRes * 0.5);

    float d00 = texture2D(tLinDepth, uv00).r;
    float d10 = texture2D(tLinDepth, uv10).r;
    float d01 = texture2D(tLinDepth, uv01).r;
    float d11 = texture2D(tLinDepth, uv11).r;

    float a00 = texture2D(tAo, uv00).r;
    float a10 = texture2D(tAo, uv10).r;
    float a01 = texture2D(tAo, uv01).r;
    float a11 = texture2D(tAo, uv11).r;

    // Nearest half-res texel depth anchors the bilateral edge weight to avoid dark fringes across depth edges.
    float refD = frac.x < 0.5
      ? (frac.y < 0.5 ? d00 : d01)
      : (frac.y < 0.5 ? d10 : d11);
    float depthSigma = max(0.08, refD * 0.04);

    float w00 = (1.0 - frac.x) * (1.0 - frac.y) * exp(-abs(d00 - refD) / depthSigma);
    float w10 = frac.x * (1.0 - frac.y) * exp(-abs(d10 - refD) / depthSigma);
    float w01 = (1.0 - frac.x) * frac.y * exp(-abs(d01 - refD) / depthSigma);
    float w11 = frac.x * frac.y * exp(-abs(d11 - refD) / depthSigma);

    float wSum = w00 + w10 + w01 + w11;
    float ao = wSum > 1e-4
      ? (a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11) / wSum
      : a00;
    ao = clamp(ao, uMinAo, 1.0);
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }
`;

/**
 * Depth-only half-resolution Contact AO stage (EL6).
 * - Allocates strictly 2 half-res R8 render targets (`0.5 B/px` total, matching `cinematicTargetBytes`).
 * - Reconstructs view-space normals purely from `linDepthRT` (0 normal prepass, 0 extra scene draws,
 *   inherently accurate for GPU vertex-animated dancing crowds and instanced geometry).
 * - Runs a separable 5x5 depth-aware bilateral blur using only the 2 R8 targets (`raw -> blur -> raw`).
 * - Composites multiplicatively (`DstColor * SrcColor`, preserving alpha & depth) onto the single-sample
 *   opaque target BEFORE Pass D so Contact AO never darkens volumetric beams and preserves `0 * AO = 0` blackout.
 */
export class ContactAoPass implements ContactAoStageLike {
  public readonly sentinel = CONTACT_AO_SENTINEL;
  private halfWidth: number;
  private halfHeight: number;
  private aoRawRT: THREE.WebGLRenderTarget;
  private aoBlurRT: THREE.WebGLRenderTarget;
  private needsTargetRebuild = false;
  private disposed = false;

  private readonly aoMaterial: THREE.ShaderMaterial;
  private readonly aoQuad: FullScreenQuad;
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly blurQuad: FullScreenQuad;
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly compositeQuad: FullScreenQuad;

  constructor(drawWidth: number, drawHeight: number) {
    this.halfWidth = Math.max(2, Math.ceil(drawWidth * 0.5));
    this.halfHeight = Math.max(2, Math.ceil(drawHeight * 0.5));
    this.aoRawRT = this.createAoRT(this.halfWidth, this.halfHeight);
    this.aoBlurRT = this.createAoRT(this.halfWidth, this.halfHeight);

    this.aoMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tLinDepth: { value: null as THREE.Texture | null },
        uInvRes: { value: new THREE.Vector2(1 / this.halfWidth, 1 / this.halfHeight) },
        uProjInfo: { value: new THREE.Vector4(1, 1, 0, 0) },
        uAoParams: {
          value: new THREE.Vector4(0.18, 220, CONTACT_AO_RADIUS_M, CONTACT_AO_DEFAULT_STRENGTH),
        },
        uAoLimits: {
          value: new THREE.Vector2(CONTACT_AO_BIAS, CONTACT_AO_MAX_DISTANCE_M),
        },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CONTACT_AO_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.aoQuad = new FullScreenQuad(this.aoMaterial);

    this.blurMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tAo: { value: null as THREE.Texture | null },
        tLinDepth: { value: null as THREE.Texture | null },
        uTexelStep: { value: new THREE.Vector2(1 / this.halfWidth, 0) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CONTACT_AO_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.blurQuad = new FullScreenQuad(this.blurMaterial);

    // Strictly multiplicative blend: outRGB = ao * dstRGB (0 * AO = 0 under blackout), outA = dstA.
    this.compositeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tAo: { value: this.aoRawRT.texture },
        tLinDepth: { value: null as THREE.Texture | null },
        uHalfRes: { value: new THREE.Vector2(this.halfWidth, this.halfHeight) },
        uHalfInvRes: { value: new THREE.Vector2(1 / this.halfWidth, 1 / this.halfHeight) },
        uMinAo: { value: 1 - CONTACT_AO_MAX_STRENGTH },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CONTACT_AO_COMPOSITE_FRAG,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.ZeroFactor,
      blendEquationAlpha: THREE.AddEquation,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
    });
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
  }

  private createAoRT(halfW: number, halfH: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(halfW, halfH, {
      format: THREE.RedFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  private rebuildTargets(halfW: number, halfH: number): void {
    const oldRaw = this.aoRawRT;
    const oldBlur = this.aoBlurRT;
    this.halfWidth = halfW;
    this.halfHeight = halfH;
    this.aoRawRT = this.createAoRT(halfW, halfH);
    this.aoBlurRT = this.createAoRT(halfW, halfH);
    (this.aoMaterial.uniforms.uInvRes.value as THREE.Vector2).set(1 / halfW, 1 / halfH);
    (this.compositeMaterial.uniforms.uHalfRes.value as THREE.Vector2).set(halfW, halfH);
    (this.compositeMaterial.uniforms.uHalfInvRes.value as THREE.Vector2).set(1 / halfW, 1 / halfH);
    this.compositeMaterial.uniforms.tAo.value = this.aoRawRT.texture;
    oldRaw.dispose();
    oldBlur.dispose();
  }

  public setSize(drawWidth: number, drawHeight: number): void {
    if (this.disposed) return;
    const nextW = Math.max(2, Math.ceil(drawWidth * 0.5));
    const nextH = Math.max(2, Math.ceil(drawHeight * 0.5));
    if (this.needsTargetRebuild || nextW !== this.halfWidth || nextH !== this.halfHeight) {
      this.needsTargetRebuild = false;
      this.rebuildTargets(nextW, nextH);
    }
  }

  public renderAndApply(
    renderer: THREE.WebGLRenderer,
    linDepthTexture: THREE.Texture,
    camera: THREE.Camera,
    targetRT: THREE.WebGLRenderTarget,
  ): void {
    if (this.disposed) return;
    if (this.needsTargetRebuild) {
      this.needsTargetRebuild = false;
      this.rebuildTargets(this.halfWidth, this.halfHeight);
    }

    const isOrtho = 'isOrthographicCamera' in camera && Boolean((camera as THREE.OrthographicCamera).isOrthographicCamera);
    const typedCam = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const near = Number.isFinite(typedCam.near) && typedCam.near > 0 ? typedCam.near : 0.18;
    const far = Number.isFinite(typedCam.far) && typedCam.far > near ? typedCam.far : 220;

    // Extract view-space half-extents directly from projectionMatrix (handles fov, aspect, zoom, and ortho bounds).
    const e = camera.projectionMatrix.elements;
    const invP0 = Math.abs(e[0]) > 1e-5 ? 1 / Math.abs(e[0]) : 1;
    const invP5 = Math.abs(e[5]) > 1e-5 ? 1 / Math.abs(e[5]) : 1;

    this.aoMaterial.uniforms.tLinDepth.value = linDepthTexture;
    (this.aoMaterial.uniforms.uProjInfo.value as THREE.Vector4).set(invP0, invP5, isOrtho ? 1 : 0, 0);
    (this.aoMaterial.uniforms.uAoParams.value as THREE.Vector4).set(
      near,
      far,
      CONTACT_AO_RADIUS_M,
      CONTACT_AO_DEFAULT_STRENGTH,
    );

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    try {
      // C1: Half-res depth-only Contact AO -> aoRawRT
      renderer.autoClear = true;
      renderer.setRenderTarget(this.aoRawRT);
      this.aoQuad.render(renderer);

      // C2a: Horizontal 5-tap depth-aware bilateral blur (aoRawRT -> aoBlurRT)
      this.blurMaterial.uniforms.tAo.value = this.aoRawRT.texture;
      this.blurMaterial.uniforms.tLinDepth.value = linDepthTexture;
      (this.blurMaterial.uniforms.uTexelStep.value as THREE.Vector2).set(1 / this.halfWidth, 0);
      renderer.setRenderTarget(this.aoBlurRT);
      this.blurQuad.render(renderer);

      // C2b: Vertical 5-tap depth-aware bilateral blur (aoBlurRT -> aoRawRT)
      this.blurMaterial.uniforms.tAo.value = this.aoBlurRT.texture;
      (this.blurMaterial.uniforms.uTexelStep.value as THREE.Vector2).set(0, 1 / this.halfHeight);
      renderer.setRenderTarget(this.aoRawRT);
      this.blurQuad.render(renderer);

      // C3: Depth-aware bilateral multiplicative upsample onto opaque single-sample targetRT BEFORE Pass D
      this.compositeMaterial.uniforms.tAo.value = this.aoRawRT.texture;
      this.compositeMaterial.uniforms.tLinDepth.value = linDepthTexture;
      renderer.autoClear = false;
      renderer.setRenderTarget(targetRT);
      this.compositeQuad.render(renderer);
    } finally {
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
  }

  public releaseLostContextBindings(): void {
    this.needsTargetRebuild = true;
    this.aoRawRT.dispose();
    this.aoBlurRT.dispose();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.aoRawRT.dispose();
    this.aoBlurRT.dispose();
    this.aoMaterial.dispose();
    this.aoQuad.dispose();
    this.blurMaterial.dispose();
    this.blurQuad.dispose();
    this.compositeMaterial.dispose();
    this.compositeQuad.dispose();
  }
}
