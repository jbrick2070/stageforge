/**
 * Wave N (Sprint 63 / Card A2 Slice 2): Lazy bounded Picture-in-Picture (`PiP`) camera preview.
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 * Hard invariants (Opus Wave N review):
 * - RenderTarget dimensions strictly fit inside `320×180` matching the shot's sensor aspect ratio.
 * - Disposed before WebXR session request and refused while `webXrLease`, `xrShowLighting`, `viewerMode`,
 *   `offlineSession`, still capture, or real-time recording is active.
 * - Context-loss safe: drops render target on `webglcontextlost`, recreates lazily after restore.
 * - Blackout immediately clears PiP to pure `#000000` (never showing a stale throttled lit frame).
 * - Full renderer state + `renderer.info.render` counters restored unconditionally in `finally`.
 * - Zero `readPixels`; tone-mapped + sRGB-encoded screen-space corner blit.
 */

import * as THREE from 'three';
import type { ShowCameraShot } from '../data/cameraShotTypes';
import { DJ_BOOTH_Z } from '../data/stageEquipment';

export const AV_PIP_SENTINEL = 'stageforge.av.pip.v1';
export const MAX_PIP_WIDTH = 320;
export const MAX_PIP_HEIGHT = 180;
export const PIP_THROTTLE_MS = 50; // <= 20 Hz scene render while lit; 0 ms immediate bypass on blackout

const DEFAULT_ASPECT = 16 / 9;

export interface BoundedPipSize {
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
}

/**
 * Fit the camera shot's sensor aspect ratio inside `maxWidth × maxHeight` (`320×180` default),
 * rounded to even pixel counts >= 32 so texture sampling and aspect match the sensor cleanly.
 */
export function computeBoundedPipSize(
  sensorWidthMm?: number,
  sensorHeightMm?: number,
  maxWidth = MAX_PIP_WIDTH,
  maxHeight = MAX_PIP_HEIGHT,
): BoundedPipSize {
  const rawAspect = sensorWidthMm && sensorHeightMm && sensorWidthMm > 0 && sensorHeightMm > 0
    ? sensorWidthMm / sensorHeightMm
    : DEFAULT_ASPECT;
  const aspect = Math.max(0.4, Math.min(4, rawAspect));
  const boxAspect = maxWidth / maxHeight;
  let w: number;
  let h: number;
  if (aspect >= boxAspect) {
    w = maxWidth;
    h = maxWidth / aspect;
  } else {
    h = maxHeight;
    w = maxHeight * aspect;
  }
  const even = (n: number, cap: number) => Math.max(32, Math.min(cap, Math.round(n / 2) * 2));
  const width = even(w, maxWidth);
  const height = even(h, maxHeight);
  return { width, height, aspect: width / height };
}

function clampPoseFov(fov: number): number {
  if (!Number.isFinite(fov)) return 52;
  if (fov >= 15) return Math.min(110, Math.round(fov * 10) / 10);
  return Math.max(0.5, fov);
}

const PIP_BLIT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const PIP_BLIT_FRAG = /* glsl */ `
uniform sampler2D uPipTex;
uniform float uBlackout;
uniform vec2 uPipSize;
uniform vec3 uBorderColor;
varying vec2 vUv;
void main() {
  vec2 px = vUv * uPipSize;
  float edge = step(px.x, 2.0) + step(uPipSize.x - 2.0, px.x) + step(px.y, 2.0) + step(uPipSize.y - 2.0, px.y);
  if (edge > 0.5) {
    gl_FragColor = vec4(uBorderColor, 1.0);
    return;
  }
  if (uBlackout > 0.5) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec4 sampled = texture2D(uPipTex, vUv);
  gl_FragColor = vec4(sampled.rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface AvCameraPipRenderParams {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly shot: ShowCameraShot;
  readonly blackout: boolean;
  readonly nowMs: number;
  readonly hideObjects?: readonly (THREE.Object3D | null | undefined)[];
  readonly forceSceneRender?: boolean;
}

export interface AvCameraPipDiagnostics {
  readonly active: boolean;
  readonly shotId: string | null;
  readonly shotName: string | null;
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly fov: number | null;
  readonly blackedOut: boolean;
  readonly hasRenderTarget: boolean;
  readonly renderedFrames: number;
  readonly blitFrames: number;
  readonly contextLostCount: number;
}

export class AvCameraPipRenderer {
  private target: THREE.WebGLRenderTarget | null = null;
  private targetSize: BoundedPipSize = { width: 0, height: 0, aspect: DEFAULT_ASPECT };
  private readonly pipCamera = new THREE.PerspectiveCamera(52, DEFAULT_ASPECT, 0.25, 400);
  private blitScene: THREE.Scene | null = null;
  private blitCamera: THREE.OrthographicCamera | null = null;
  private blitGeo: THREE.PlaneGeometry | null = null;
  private blitMat: THREE.ShaderMaterial | null = null;
  private readonly savedViewport = new THREE.Vector4();
  private readonly savedScissor = new THREE.Vector4();
  private readonly savedClearColor = new THREE.Color();

  private activeShotId: string | null = null;
  private activeShotName: string | null = null;
  private activeFov: number | null = null;
  private lastRenderAtMs = -Infinity;
  private lastShotKey = '';
  private lastFrameBlack = false;
  private renderedFrames = 0;
  private blitFrames = 0;
  private contextLostCount = 0;

  private ensureTarget(size: BoundedPipSize): THREE.WebGLRenderTarget {
    if (this.target && this.targetSize.width === size.width && this.targetSize.height === size.height) {
      return this.target;
    }
    this.target?.dispose();
    this.target = new THREE.WebGLRenderTarget(size.width, size.height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
    });
    this.target.texture.name = 'av-camera-pip-rt';
    this.targetSize = size;
    this.lastRenderAtMs = -Infinity;
    return this.target;
  }

  private ensureBlitResources(): { scene: THREE.Scene; camera: THREE.OrthographicCamera; mat: THREE.ShaderMaterial } {
    if (this.blitScene && this.blitCamera && this.blitMat) {
      return { scene: this.blitScene, camera: this.blitCamera, mat: this.blitMat };
    }
    this.blitGeo = new THREE.PlaneGeometry(2, 2);
    this.blitMat = new THREE.ShaderMaterial({
      name: 'av-camera-pip-blit',
      vertexShader: PIP_BLIT_VERT,
      fragmentShader: PIP_BLIT_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
      uniforms: {
        uPipTex: { value: null },
        uBlackout: { value: 0 },
        uPipSize: { value: new THREE.Vector2(MAX_PIP_WIDTH, MAX_PIP_HEIGHT) },
        uBorderColor: { value: new THREE.Color(0x38bdf8) },
      },
    });
    const quad = new THREE.Mesh(this.blitGeo, this.blitMat);
    quad.frustumCulled = false;
    this.blitScene = new THREE.Scene();
    this.blitScene.add(quad);
    this.blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    return { scene: this.blitScene, camera: this.blitCamera, mat: this.blitMat };
  }

  /**
   * Render (throttled when lit, immediate clear on blackout) and blit the bounded PiP camera inset
   * onto the active viewport canvas without allocating per-frame objects or calling `readPixels`.
   * Unconditionally restores ALL renderer state & `renderer.info.render` stats in `finally`.
   */
  render(params: AvCameraPipRenderParams): void {
    const { renderer, scene, shot, blackout, nowMs, hideObjects, forceSceneRender } = params;
    const size = computeBoundedPipSize(shot.sensorWidthMm, shot.sensorHeightMm);
    const target = this.ensureTarget(size);
    const blit = this.ensureBlitResources();

    const fov = clampPoseFov(shot.fov);
    this.activeShotId = shot.id;
    this.activeShotName = shot.name;
    this.activeFov = fov;

    // Snapshot every renderer property & info counter BEFORE touching WebGL state.
    const prevTarget = renderer.getRenderTarget();
    renderer.getViewport(this.savedViewport);
    renderer.getScissor(this.savedScissor);
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;
    const prevToneMapping = renderer.toneMapping;
    const prevOutputColorSpace = renderer.outputColorSpace;
    renderer.getClearColor(this.savedClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    const prevInfoAutoReset = renderer.info.autoReset;
    const savedFrame = renderer.info.render.frame;
    const savedCalls = renderer.info.render.calls;
    const savedTriangles = renderer.info.render.triangles;
    const savedPoints = renderer.info.render.points;
    const savedLines = renderer.info.render.lines;

    const savedVis: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    if (hideObjects) {
      for (const obj of hideObjects) {
        if (obj) {
          savedVis.push({ obj, vis: obj.visible });
          obj.visible = false;
        }
      }
    }

    try {
      renderer.info.autoReset = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = true;

      const shotKey = `${shot.id}:${shot.position.join(',')}:${shot.target.join(',')}:${fov}:${size.width}x${size.height}`;
      const shotChanged = shotKey !== this.lastShotKey;

      if (blackout) {
        // Immediately clear render target on blackout (bypassing throttle so no stale lit frame persists).
        renderer.setRenderTarget(target);
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, size.width, size.height);
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, true, true);
        this.lastFrameBlack = true;
        this.lastRenderAtMs = nowMs;
        this.lastShotKey = shotKey;
      } else if (forceSceneRender || shotChanged || this.lastFrameBlack || nowMs - this.lastRenderAtMs >= PIP_THROTTLE_MS) {
        // Render scene from selected camera shot into linear RT; never use overlay nearM/farM on render camera.
        this.pipCamera.fov = fov;
        this.pipCamera.aspect = size.aspect;
        this.pipCamera.near = 0.25;
        this.pipCamera.far = 400;
        this.pipCamera.position.set(shot.position[0], shot.position[1], shot.position[2]);
        this.pipCamera.lookAt(shot.target[0], shot.target[1], shot.target[2]);
        this.pipCamera.updateProjectionMatrix();
        this.pipCamera.updateMatrixWorld(true);

        renderer.setRenderTarget(target);
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, size.width, size.height);
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, true, true);
        renderer.render(scene, this.pipCamera);
        this.lastFrameBlack = false;
        this.lastRenderAtMs = nowMs;
        this.lastShotKey = shotKey;
        this.renderedFrames++;
      }

      // Screen-space corner blit onto main canvas with main renderer's exact tone mapping & sRGB output space.
      const drawW = this.savedViewport.z;
      const drawH = this.savedViewport.w;
      if (drawW >= 64 && drawH >= 64) {
        const margin = 14;
        const maxInsetW = Math.min(size.width, Math.max(64, Math.floor(drawW * 0.36)));
        const maxInsetH = Math.min(size.height, Math.max(48, Math.floor(drawH * 0.36)));
        const inset = computeBoundedPipSize(size.width, size.height, maxInsetW, maxInsetH);
        const ix = margin;
        const iy = margin;

        renderer.setRenderTarget(prevTarget);
        renderer.toneMapping = prevToneMapping;
        renderer.outputColorSpace = prevOutputColorSpace;
        renderer.autoClear = false;
        renderer.setViewport(ix, iy, inset.width, inset.height);
        renderer.setScissor(ix, iy, inset.width, inset.height);
        renderer.setScissorTest(true);

        blit.mat.uniforms.uPipTex.value = target.texture;
        blit.mat.uniforms.uBlackout.value = blackout ? 1.0 : 0.0;
        (blit.mat.uniforms.uPipSize.value as THREE.Vector2).set(inset.width, inset.height);
        (blit.mat.uniforms.uBorderColor.value as THREE.Color).setHex(blackout ? 0xef4444 : 0x38bdf8);

        renderer.render(blit.scene, blit.camera);
        this.blitFrames++;
      }
    } finally {
      for (const { obj, vis } of savedVis) obj.visible = vis;
      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(this.savedViewport);
      renderer.setScissor(this.savedScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
      renderer.toneMapping = prevToneMapping;
      renderer.outputColorSpace = prevOutputColorSpace;
      renderer.setClearColor(this.savedClearColor, prevClearAlpha);
      renderer.info.render.frame = savedFrame;
      renderer.info.render.calls = savedCalls;
      renderer.info.render.triangles = savedTriangles;
      renderer.info.render.points = savedPoints;
      renderer.info.render.lines = savedLines;
      renderer.info.autoReset = prevInfoAutoReset;
    }
  }

  /** Drop WebGL target & blit resources on `webglcontextlost`; recreated lazily on next allowed render. */
  onContextLost(): void {
    this.contextLostCount++;
    this.releaseGpuResources();
  }

  private releaseGpuResources(): void {
    this.target?.dispose();
    this.target = null;
    this.targetSize = { width: 0, height: 0, aspect: DEFAULT_ASPECT };
    this.blitGeo?.dispose();
    this.blitGeo = null;
    this.blitMat?.dispose();
    this.blitMat = null;
    this.blitScene = null;
    this.blitCamera = null;
    this.lastRenderAtMs = -Infinity;
    this.lastShotKey = '';
  }

  dispose(): void {
    this.releaseGpuResources();
    this.activeShotId = null;
    this.activeShotName = null;
    this.activeFov = null;
    this.lastFrameBlack = false;
  }

  diagnostics(): AvCameraPipDiagnostics {
    return {
      active: this.activeShotId !== null && this.target !== null,
      shotId: this.activeShotId,
      shotName: this.activeShotName,
      width: this.targetSize.width,
      height: this.targetSize.height,
      aspect: this.targetSize.aspect,
      fov: this.activeFov,
      blackedOut: this.lastFrameBlack,
      hasRenderTarget: this.target !== null,
      renderedFrames: this.renderedFrames,
      blitFrames: this.blitFrames,
      contextLostCount: this.contextLostCount,
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Sprint 100: live DJ close-ups on the two side screens (Detroit Acts 4 to 7, drops and finales).
// ---------------------------------------------------------------------------------------------

export const SIDE_CAM_ACTS: readonly string[] = Object.freeze([
  'detroit-act-4', 'detroit-act-5', 'detroit-act-6', 'detroit-act-7',
]);
export const SIDE_CAM_MAX_PIXELS = 57_600;
export const MAIN_CAM_MAX_PIXELS = 230_400;
export const MAIN_CAM_MAX_SIDE = 640;
export const SIDE_CAM_THROTTLE_MS = 67; // about 15 Hz
export const SIDE_CAM_MIN_DWELL_MS = 1500;

export interface SideCameraSize {
  readonly width: number;
  readonly height: number;
}

/** Largest even width and height with the screen's shape: at most `maxPixels` pixels, 64 to `maxSide` per side. */
export function sideCameraSize(
  aspect: number,
  maxPixels = SIDE_CAM_MAX_PIXELS,
  maxSide = 320,
): SideCameraSize {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  let w = Math.sqrt(maxPixels * a);
  let h = w / a;
  if (w > maxSide) { w = maxSide; h = w / a; }
  if (h > maxSide) { h = maxSide; w = h * a; }
  const evenFloor = (n: number) => Math.floor(n / 2) * 2;
  const width = Math.max(64, Math.min(maxSide, evenFloor(w)));
  const height = Math.max(64, Math.min(maxSide, evenFloor(width / a)));
  return { width, height };
}

/** Subset of `DemoPosition` that the burst rule reads. */
export interface SideCameraPosition {
  readonly sectionId: string;
  readonly sectionIndex: number;
  readonly barInSection: number;
  readonly sectionBars: number;
  readonly beforeDownbeat?: boolean;
  readonly finished?: boolean;
  readonly lightingProfileId?: string;
}

/** Shot 0, shot 1, or -1 (graphics). Bars 4 to 7 of each 16 bars of a drop or finale in Acts 4 to 7 (or Easy stages when `ownStage`). */
export function sideCameraBurst(pos: SideCameraPosition | null | undefined, ownStage = false): number {
  if (!pos || pos.beforeDownbeat || pos.finished) return -1;
  if (ownStage) {
    if (pos.lightingProfileId) return -1;
  } else if (!pos.lightingProfileId || !SIDE_CAM_ACTS.includes(pos.lightingProfileId)) {
    return -1;
  }
  if (pos.sectionId !== 'drop' && pos.sectionId !== 'finale') return -1;
  if (pos.sectionBars < 8) return -1;
  const bar = pos.barInSection % 16;
  if (bar < 4 || bar >= 8) return -1;
  if (pos.barInSection - bar + 8 > pos.sectionBars) return -1;
  return (pos.sectionIndex + Math.floor(pos.barInSection / 16)) % 2;
}

export interface SideCameraShot {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
}

export function sideCameraShots(baseY: number, boothZ: number): readonly [SideCameraShot, SideCameraShot] {
  return [
    { position: [0, baseY + 1.70, boothZ + 3.4], target: [0, baseY + 1.52, boothZ - 0.45], fov: 21 },
    { position: [-2.4, baseY + 1.75, boothZ + 2.2], target: [0.05, baseY + 1.52, boothZ - 0.45], fov: 23 },
  ];
}

interface SideWingUniforms {
  readonly uniforms: Record<string, { value: unknown } | undefined>;
}

export interface SideCameraTickParams {
  readonly pos: SideCameraPosition | null | undefined;
  readonly wing: SideWingUniforms;
  readonly baseY: number;
  readonly nowMs: number;
  readonly brightness: number;
  readonly graphicsMode: number;
  readonly ownStage?: boolean;
}

export interface SideCameraRenderParams {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly wing: SideWingUniforms;
  readonly blackout: boolean;
  readonly nowMs: number;
  readonly hide?: ReadonlyArray<THREE.Object3D | null | undefined>;
  readonly large?: boolean;
}

export interface SideCameraDiagnostics {
  readonly active: boolean;
  readonly shot: number;
  readonly live: boolean;
  readonly width: number;
  readonly height: number;
  readonly blackedOut: boolean;
  readonly hasRenderTarget: boolean;
  readonly renderedFrames: number;
  readonly contextLostCount: number;
  readonly frameMsAverage: number;
}

const LED_CUSTOM_MODE = 7; // LED_MODE_INDEX.custom (kept literal so this file imports nothing from the engine)

export class AvSideScreenCamera {
  /** 0, 1 or -1 (off). Only `tick` sets it. */
  shot = -1;
  /** True once `render` has drawn a picture in this burst. `tick` clears it whenever `shot` is -1. */
  live = false;

  private target: THREE.WebGLRenderTarget | null = null;
  private targetSize = { width: 0, height: 0 };
  private readonly camera = new THREE.PerspectiveCamera(21, 1, 0.25, 80);
  private readonly savedViewport = new THREE.Vector4();
  private readonly savedScissor = new THREE.Vector4();
  private readonly savedClearColor = new THREE.Color();
  private lastTickMs = Number.NaN;
  private frameAvg = 0;
  private slow = false;
  private lastChangeMs = -Infinity;
  private lastRenderMs = -Infinity;
  private graphicsMode = 0;
  private brightness = 1;
  private lastBlack = false;
  private renderedFrames = 0;
  private contextLostCount = 0;
  private baseY = 0;

  /** Decides the shot for this frame and returns `live`. Call once per frame, after the LED loop. */
  tick(p: SideCameraTickParams): boolean {
    const { nowMs } = p;
    if (Number.isFinite(this.lastTickMs)) {
      const gap = Math.max(0, nowMs - this.lastTickMs);
      this.frameAvg = 0.9 * this.frameAvg + 0.1 * Math.min(gap, 100);
      if (this.frameAvg > 28) this.slow = true;
      else if (this.frameAvg < 22) this.slow = false;
    }
    this.lastTickMs = nowMs;
    this.baseY = p.baseY;
    this.graphicsMode = p.graphicsMode;
    this.brightness = p.brightness;

    const wanted = this.slow ? -1 : sideCameraBurst(p.pos, Boolean(p.ownStage));
    if (wanted !== this.shot && nowMs - this.lastChangeMs >= SIDE_CAM_MIN_DWELL_MS) {
      this.shot = wanted;
      this.lastChangeMs = nowMs;
      this.live = false; // the first picture of a new shot must be drawn before the screens show it
    }
    if (this.shot < 0) this.live = false;

    if (this.live && this.target) {
      const u = p.wing.uniforms;
      if (u.uCustomTex) u.uCustomTex.value = this.target.texture;
      if (u.uHasCustom) u.uHasCustom.value = 1;
      if (u.uCustomTexDecode) u.uCustomTexDecode.value = 0;
      if (u.uMode) u.uMode.value = LED_CUSTOM_MODE;
      if (u.uBrightness) u.uBrightness.value = p.brightness;
    }
    return this.live;
  }

  render(p: SideCameraRenderParams): void {
    if (this.shot < 0) return;
    const { renderer, scene, wing, blackout, nowMs } = p;
    if (this.live && nowMs - this.lastRenderMs < SIDE_CAM_THROTTLE_MS && blackout === this.lastBlack) return;

    const u = wing.uniforms;
    const aspect = Number(u.uAspect?.value);
    const size = p.large
      ? sideCameraSize(aspect, MAIN_CAM_MAX_PIXELS, MAIN_CAM_MAX_SIDE)
      : sideCameraSize(aspect);
    const target = this.ensureTarget(size);

    const prevTarget = renderer.getRenderTarget();
    renderer.getViewport(this.savedViewport);
    renderer.getScissor(this.savedScissor);
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;
    const prevToneMapping = renderer.toneMapping;
    renderer.getClearColor(this.savedClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    const prevInfoAutoReset = renderer.info.autoReset;
    // `info.render.frame` is left alone: three.js uses it to upload each buffer once per frame.
    const savedCalls = renderer.info.render.calls;
    const savedTriangles = renderer.info.render.triangles;
    const savedPoints = renderer.info.render.points;
    const savedLines = renderer.info.render.lines;

    // The side screens must never sample the picture while it is being drawn (WebGL feedback loop).
    const prevHas = u.uHasCustom?.value;
    const prevMode = u.uMode?.value;
    const prevBright = u.uBrightness?.value;
    const prevTex = u.uCustomTex?.value;
    const prevDecode = u.uCustomTexDecode?.value;
    const savedVis: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    for (const obj of p.hide ?? []) {
      if (obj) {
        savedVis.push({ obj, vis: obj.visible });
        obj.visible = false;
      }
    }

    try {
      if (u.uHasCustom) u.uHasCustom.value = 0;
      if (u.uCustomTex) u.uCustomTex.value = null; // unbinds the target from the sampler as well
      if (u.uMode) u.uMode.value = this.graphicsMode;
      if (u.uBrightness) u.uBrightness.value = this.brightness;
      renderer.info.autoReset = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.autoClear = true;
      renderer.setRenderTarget(target);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, size.width, size.height);
      renderer.setClearColor(0x000000, 1);
      if (blackout) {
        renderer.clear(true, true, true);
      } else {
        const shot = sideCameraShots(this.baseY, DJ_BOOTH_Z)[this.shot === 1 ? 1 : 0];
        this.camera.fov = shot.fov;
        this.camera.aspect = size.width / size.height;
        this.camera.near = 0.25;
        this.camera.far = 80;
        this.camera.position.set(shot.position[0], shot.position[1], shot.position[2]);
        this.camera.lookAt(shot.target[0], shot.target[1], shot.target[2]);
        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld(true);
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.clear(true, true, true);
        renderer.render(scene, this.camera);
        this.renderedFrames++;
      }
      this.lastBlack = blackout;
      this.lastRenderMs = nowMs;
      this.live = true;
    } finally {
      // Last to first, so an object listed twice still gets its first state back.
      for (let i = savedVis.length - 1; i >= 0; i--) savedVis[i].obj.visible = savedVis[i].vis;
      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(this.savedViewport);
      renderer.setScissor(this.savedScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
      renderer.toneMapping = prevToneMapping;
      renderer.setClearColor(this.savedClearColor, prevClearAlpha);
      renderer.info.render.calls = savedCalls;
      renderer.info.render.triangles = savedTriangles;
      renderer.info.render.points = savedPoints;
      renderer.info.render.lines = savedLines;
      renderer.info.autoReset = prevInfoAutoReset;
      if (u.uHasCustom) u.uHasCustom.value = prevHas;
      if (u.uMode) u.uMode.value = prevMode;
      if (u.uBrightness) u.uBrightness.value = prevBright;
      if (u.uCustomTex) u.uCustomTex.value = prevTex;
      if (u.uCustomTexDecode) u.uCustomTexDecode.value = prevDecode;
    }
  }

  private ensureTarget(size: SideCameraSize): THREE.WebGLRenderTarget {
    if (this.target && this.targetSize.width === size.width && this.targetSize.height === size.height) return this.target;
    this.target?.dispose();
    this.target = new THREE.WebGLRenderTarget(size.width, size.height, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
    });
    this.target.texture.name = 'side-screen-camera-rt';
    this.targetSize = { width: size.width, height: size.height };
    this.lastRenderMs = -Infinity;
    this.live = false;
    return this.target;
  }

  onContextLost(): void {
    this.contextLostCount++;
    this.target?.dispose();
    this.target = null;
    this.targetSize = { width: 0, height: 0 };
    this.lastRenderMs = -Infinity;
    this.live = false;
  }

  dispose(): void {
    this.target?.dispose();
    this.target = null;
    this.targetSize = { width: 0, height: 0 };
    this.shot = -1;
    this.live = false;
    this.lastBlack = false;
  }

  diagnostics(): SideCameraDiagnostics {
    return {
      active: this.live && this.shot >= 0,
      shot: this.shot,
      live: this.live,
      width: this.targetSize.width,
      height: this.targetSize.height,
      blackedOut: this.lastBlack,
      hasRenderTarget: this.target !== null,
      renderedFrames: this.renderedFrames,
      contextLostCount: this.contextLostCount,
      frameMsAverage: Math.round(this.frameAvg * 10) / 10,
    };
  }
}
