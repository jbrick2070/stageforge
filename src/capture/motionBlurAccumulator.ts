import * as THREE from 'three';
import { STILL_MAX_EXTRA_RT_BYTES } from './stillCapture';

/** Sub-frame time fractions summing to 1 (shutter open for the second half of the frame). */
export const FILM_STEPS: readonly number[] = Object.freeze([5 / 8, 1 / 8, 1 / 8, 1 / 8]);

/** Extra bytes/pixel budgeted for the FramebufferTexture (4 B) + RGBA16F accumulation target (8 B). */
const FILM_EXTRA_BYTES_PER_PIXEL = 12;

export function filmLookFits(estimatedRtBytes: number, width: number, height: number): boolean {
  if (!Number.isFinite(estimatedRtBytes) || !Number.isFinite(width) || !Number.isFinite(height)) return false;
  if (width <= 0 || height <= 0) return false;
  return estimatedRtBytes + width * height * FILM_EXTRA_BYTES_PER_PIXEL <= STILL_MAX_EXTRA_RT_BYTES;
}

export interface MotionBlurAccumulator {
  begin(): void;
  add(weight: number): void;
  resolve(): void;
  dispose(): void;
}

const FULLSCREEN_VERT = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const ADD_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSource;
uniform float uWeight;
in vec2 vUv;
out vec4 fragColor;

vec3 srgbToLinear(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  vec3 lo = safe / 12.92;
  vec3 hi = pow((safe + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, lessThanEqual(safe, vec3(0.04045)));
}

void main() {
  vec3 lin = srgbToLinear(texture(uSource, vUv).rgb);
  fragColor = vec4(lin * uWeight, 1.0);
}
`;

const RESOLVE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uAccum;
in vec2 vUv;
out vec4 fragColor;

vec3 linearToSrgb(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  vec3 lo = safe * 12.92;
  vec3 hi = 1.055 * pow(safe, vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(hi, lo, lessThanEqual(safe, vec3(0.0031308))), 0.0, 1.0);
}

void main() {
  vec3 srgb = linearToSrgb(texture(uAccum, vUv).rgb);
  fragColor = vec4(srgb, 1.0);
}
`;

/**
 * Strictly lazy linear-light sub-frame motion-blur accumulator for offline video export.
 * Copies each rendered sub-frame straight from the drawing buffer into a `FramebufferTexture`
 * (zero changes to the scene's own render path), accumulates weighted linear light into a
 * `HalfFloatType` target, and resolves exact sRGB back onto the canvas.
 */
export function createMotionBlurAccumulator(
  renderer: THREE.WebGLRenderer,
  width: number,
  height: number,
): MotionBlurAccumulator {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));

  let fbTex: THREE.FramebufferTexture | null = null;
  let accumRt: THREE.WebGLRenderTarget | null = null;
  let geometry: THREE.BufferGeometry | null = null;
  let addMat: THREE.RawShaderMaterial | null = null;
  let resolveMat: THREE.RawShaderMaterial | null = null;
  let disposed = false;

  const disposeAll = () => {
    if (disposed) return;
    disposed = true;
    try { fbTex?.dispose(); } catch { /* ignore */ }
    try { accumRt?.dispose(); } catch { /* ignore */ }
    try { geometry?.dispose(); } catch { /* ignore */ }
    try { addMat?.dispose(); } catch { /* ignore */ }
    try { resolveMat?.dispose(); } catch { /* ignore */ }
    fbTex = null;
    accumRt = null;
    geometry = null;
    addMat = null;
    resolveMat = null;
  };

  try {
    fbTex = new THREE.FramebufferTexture(w, h);
    fbTex.colorSpace = THREE.NoColorSpace;
    fbTex.minFilter = THREE.NearestFilter;
    fbTex.magFilter = THREE.NearestFilter;
    fbTex.generateMipmaps = false;

    accumRt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
    });
    accumRt.texture.colorSpace = THREE.NoColorSpace;

    geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );

    addMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ADD_FRAG,
      uniforms: {
        uSource: { value: fbTex },
        uWeight: { value: 0.25 },
      },
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      transparent: true,
    });

    resolveMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: RESOLVE_FRAG,
      uniforms: {
        uAccum: { value: accumRt.texture },
      },
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
  } catch (err) {
    disposeAll();
    throw err;
  }

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(geometry, addMat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);

  const savedClearColor = new THREE.Color();
  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();

  function withSavedState(fn: () => void): void {
    if (disposed || !accumRt || !fbTex || !addMat || !resolveMat) {
      throw new Error('MotionBlurAccumulator has been disposed.');
    }
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(savedClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);
    const prevScissorTest = renderer.getScissorTest();
    const prevInfoAutoReset = renderer.info.autoReset;
    try {
      fn();
    } finally {
      renderer.info.autoReset = prevInfoAutoReset;
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(savedClearColor, prevClearAlpha);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
    }
  }

  return {
    begin(): void {
      withSavedState(() => {
        renderer.info.autoReset = false;
        renderer.autoClear = false;
        renderer.setScissorTest(false);
        renderer.setRenderTarget(accumRt!);
        renderer.setViewport(0, 0, w, h);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
      });
    },
    add(weight: number): void {
      withSavedState(() => {
        renderer.info.autoReset = false;
        renderer.autoClear = false;
        renderer.setScissorTest(false);
        renderer.setRenderTarget(null);
        renderer.copyFramebufferToTexture(fbTex!);
        renderer.setRenderTarget(accumRt!);
        renderer.setViewport(0, 0, w, h);
        addMat!.uniforms.uWeight.value = weight;
        quad.material = addMat!;
        renderer.render(scene, camera);
      });
    },
    resolve(): void {
      withSavedState(() => {
        renderer.info.autoReset = false;
        renderer.autoClear = false;
        renderer.setScissorTest(false);
        renderer.setRenderTarget(null);
        renderer.setViewport(0, 0, w, h);
        quad.material = resolveMat!;
        renderer.render(scene, camera);
      });
    },
    dispose(): void {
      disposeAll();
    },
  };
}
