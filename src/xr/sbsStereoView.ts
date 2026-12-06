import * as THREE from 'three';

export type SbsStereoMode = 'off' | 'half' | 'full';

export const SBS_DEFAULT_IPD_M = 0.063;
export const SBS_MIN_IPD_M = 0.055;
export const SBS_MAX_IPD_M = 0.072;
export const SBS_MIN_FOCUS_M = 2;
export const SBS_MAX_FOCUS_M = 60;
export const SBS_DEFAULT_FOCUS_M = 18;
export const SBS_OPTICAL_ASPECT = 16 / 9;
export const SBS_HIDDEN_BATCH_LAYER = 31;
export const SBS_MAX_CALLS_PER_VIEW = 165;
export const SBS_MAX_TRIS_PER_VIEW = 420_000;

export interface SbsDimensions {
  readonly width: number;
  readonly height: number;
  readonly eyeWidth: number;
  readonly eyeHeight: number;
  readonly opticalAspect: number;
}

export interface SbsPoint3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SbsFrameStats {
  readonly mode: SbsStereoMode;
  readonly width: number;
  readonly height: number;
  readonly eyeWidth: number;
  readonly eyeHeight: number;
  readonly opticalAspect: number;
  readonly pixelRatio: number;
  readonly ipdM: number;
  readonly focusM: number;
  readonly leftCalls: number;
  readonly rightCalls: number;
  readonly leftTriangles: number;
  readonly rightTriangles: number;
  readonly totalCalls: number;
  readonly totalTriangles: number;
  readonly frames: number;
  readonly clearFrames: number;
  readonly layerMaskL: number;
  readonly layerMaskR: number;
  readonly withinBudget: boolean;
}

export function clampSbsIpd(ipdM: number): number {
  if (!Number.isFinite(ipdM)) return SBS_DEFAULT_IPD_M;
  if (ipdM < SBS_MIN_IPD_M) return SBS_MIN_IPD_M;
  if (ipdM > SBS_MAX_IPD_M) return SBS_MAX_IPD_M;
  return ipdM;
}

export function clampSbsFocus(focusM: number): number {
  if (!Number.isFinite(focusM)) return SBS_DEFAULT_FOCUS_M;
  if (focusM < SBS_MIN_FOCUS_M) return SBS_MIN_FOCUS_M;
  if (focusM > SBS_MAX_FOCUS_M) return SBS_MAX_FOCUS_M;
  return focusM;
}

export function getSbsDimensions(mode: Exclude<SbsStereoMode, 'off'>): SbsDimensions {
  if (mode === 'full') {
    return {
      width: 3840,
      height: 1080,
      eyeWidth: 1920,
      eyeHeight: 1080,
      opticalAspect: SBS_OPTICAL_ASPECT,
    };
  }
  return {
    width: 1920,
    height: 1080,
    eyeWidth: 960,
    eyeHeight: 1080,
    opticalAspect: SBS_OPTICAL_ASPECT,
  };
}

/**
 * Compute convergence focus distance from the centre camera along its world forward axis (-Z)
 * to `stageTarget`, clamped to [2, 60] m. Falls back to bounded `camera.focus` when looking away.
 */
export function computeSbsConvergenceFocus(
  camera: THREE.PerspectiveCamera,
  stageTarget?: SbsPoint3 | null,
): number {
  if (!stageTarget) return clampSbsFocus(camera.focus || SBS_DEFAULT_FOCUS_M);
  const e = camera.matrixWorld.elements;
  const fx = -e[8];
  const fy = -e[9];
  const fz = -e[10];
  const fl = Math.hypot(fx, fy, fz);
  if (!(fl > 1e-6)) return clampSbsFocus(camera.focus || SBS_DEFAULT_FOCUS_M);
  // Use world translation from matrixWorld so parented cameras compute exact world-space distance.
  const dx = stageTarget.x - e[12];
  const dy = stageTarget.y - e[13];
  const dz = stageTarget.z - e[14];
  const proj = (dx * fx + dy * fy + dz * fz) / fl;
  if (!Number.isFinite(proj) || proj <= 0) {
    return clampSbsFocus(camera.focus || SBS_DEFAULT_FOCUS_M);
  }
  return clampSbsFocus(proj);
}

/**
 * Direct-canvas Side-by-Side (SBS) 3D Stereo renderer (lazy-loaded outside XR startup closure).
 *
 * Locked contract (B4 Delta 20):
 * - Full SBS: 3840x1080 (two 1920x1080 viewports); Half SBS: 1920x1080 (two squeezed 960x1080 viewports).
 * - Optical aspect is strictly 16:9 in BOTH modes, pixelRatio = 1, IPD in [0.055, 0.072] m, focus in [2, 60] m.
 * - Direct `renderer.render(scene, cameraL/R)` only (never `composer.render()`).
 * - Copies centre camera layer mask and explicitly excludes hidden batch layer 31.
 * - Actual per-eye `renderer.info.render.calls` and `triangles` accounting around each eye.
 * - Restores renderTarget, viewport, scissor, scissorTest, autoClear, autoReset, XR enabled, camera aspect/focus/projection
 *   strictly in `finally`, and restores renderer size & pixelRatio on exception or mode exit.
 */
export class SbsStereoView {
  readonly stereo = new THREE.StereoCamera();

  private mode: SbsStereoMode = 'off';
  private ipdM = SBS_DEFAULT_IPD_M;
  private focusM = SBS_DEFAULT_FOCUS_M;
  private frames = 0;
  private clearFrames = 0;
  private leftCalls = 0;
  private rightCalls = 0;
  private leftTriangles = 0;
  private rightTriangles = 0;

  private savedPixelRatio: number | null = null;
  private savedWidth = 0;
  private savedHeight = 0;

  // Pre-allocated scratch buffers so steady-state stereo frames allocate zero heap objects.
  private readonly prevViewport = new THREE.Vector4();
  private readonly prevScissor = new THREE.Vector4();
  private readonly curSize = new THREE.Vector2();
  private readonly prevCameraProj = new THREE.Matrix4();
  private readonly prevCameraProjInv = new THREE.Matrix4();

  constructor(mode: SbsStereoMode = 'off', ipdM = SBS_DEFAULT_IPD_M) {
    this.mode = mode;
    this.ipdM = clampSbsIpd(ipdM);
    this.stereo.aspect = 1;
    this.stereo.eyeSep = this.ipdM;
  }

  public getMode(): SbsStereoMode {
    return this.mode;
  }

  public getIpd(): number {
    return this.ipdM;
  }

  public setIpd(ipdM: number): number {
    this.ipdM = clampSbsIpd(ipdM);
    this.stereo.eyeSep = this.ipdM;
    return this.ipdM;
  }

  public setMode(mode: SbsStereoMode, renderer?: THREE.WebGLRenderer): void {
    if (mode === this.mode) return;
    if (mode === 'off') {
      this.mode = 'off';
      if (renderer) this.restoreRenderer(renderer);
      return;
    }
    if (this.mode === 'off' && renderer && this.savedPixelRatio === null) {
      this.captureRendererBaseline(renderer);
    }
    this.mode = mode;
  }

  public updateSavedSize(width: number, height: number): void {
    if (width > 0 && height > 0) {
      this.savedWidth = width;
      this.savedHeight = height;
    }
  }

  private captureRendererBaseline(renderer: THREE.WebGLRenderer): void {
    this.savedPixelRatio = renderer.getPixelRatio();
    renderer.getSize(this.curSize);
    this.savedWidth = Math.max(1, Math.round(this.curSize.x));
    this.savedHeight = Math.max(1, Math.round(this.curSize.y));
  }

  public restoreRenderer(renderer: THREE.WebGLRenderer): void {
    if (this.savedPixelRatio === null) return;
    const pr = this.savedPixelRatio;
    const w = this.savedWidth;
    const h = this.savedHeight;
    this.savedPixelRatio = null;
    renderer.setPixelRatio(pr);
    if (w > 0 && h > 0) {
      renderer.setSize(w, h, false);
    }
  }

  private syncBackingBuffer(renderer: THREE.WebGLRenderer, width: number, height: number): void {
    if (this.savedPixelRatio === null) {
      this.captureRendererBaseline(renderer);
    }
    if (renderer.getPixelRatio() !== 1) {
      renderer.setPixelRatio(1);
    }
    renderer.getSize(this.curSize);
    if (Math.round(this.curSize.x) !== width || Math.round(this.curSize.y) !== height) {
      renderer.setSize(width, height, false);
    }
  }

  public renderPair(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    stageTarget?: SbsPoint3 | null,
  ): SbsFrameStats {
    if (this.mode === 'off') {
      throw new Error('SbsStereoView.renderPair called while mode is off.');
    }
    const dims = getSbsDimensions(this.mode);
    const prevDprBeforeCall = renderer.getPixelRatio();
    renderer.getSize(this.curSize);
    const prevWBeforeCall = Math.max(1, Math.round(this.curSize.x));
    const prevHBeforeCall = Math.max(1, Math.round(this.curSize.y));

    const prevTarget = renderer.getRenderTarget();
    renderer.getViewport(this.prevViewport);
    renderer.getScissor(this.prevScissor);
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    const prevAutoReset = renderer.info.autoReset;
    const prevXrEnabled = renderer.xr.enabled;

    const prevAspect = camera.aspect;
    const prevFocus = camera.focus;
    this.prevCameraProj.copy(camera.projectionMatrix);
    this.prevCameraProjInv.copy(camera.projectionMatrixInverse);

    let threw = false;
    try {
      this.syncBackingBuffer(renderer, dims.width, dims.height);

      renderer.xr.enabled = false;
      renderer.setRenderTarget(null);
      renderer.autoClear = false;
      renderer.info.autoReset = false;

      camera.updateMatrixWorld(true);
      const focusM = computeSbsConvergenceFocus(camera, stageTarget);
      this.focusM = focusM;

      camera.aspect = dims.opticalAspect;
      camera.focus = focusM;
      camera.updateProjectionMatrix();

      this.stereo.aspect = 1;
      this.stereo.eyeSep = this.ipdM;
      this.stereo.update(camera);

      const camL = this.stereo.cameraL;
      const camR = this.stereo.cameraR;

      camL.near = camera.near;
      camL.far = camera.far;
      camL.fov = camera.fov;
      camL.zoom = camera.zoom;
      camL.aspect = dims.opticalAspect;
      camL.focus = focusM;
      camL.projectionMatrixInverse.copy(camL.projectionMatrix).invert();
      camL.layers.mask = camera.layers.mask;
      camL.layers.disable(SBS_HIDDEN_BATCH_LAYER);
      camL.updateMatrixWorld(true);

      camR.near = camera.near;
      camR.far = camera.far;
      camR.fov = camera.fov;
      camR.zoom = camera.zoom;
      camR.aspect = dims.opticalAspect;
      camR.focus = focusM;
      camR.projectionMatrixInverse.copy(camR.projectionMatrix).invert();
      camR.layers.mask = camera.layers.mask;
      camR.layers.disable(SBS_HIDDEN_BATCH_LAYER);
      camR.updateMatrixWorld(true);

      renderer.setScissorTest(true);

      // Left eye pass
      renderer.setViewport(0, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.setScissor(0, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.clear(true, true, true);
      const callsBeforeL = renderer.info.render.calls;
      const trisBeforeL = renderer.info.render.triangles;
      renderer.render(scene, camL);
      const leftCalls = Math.max(0, renderer.info.render.calls - callsBeforeL);
      const leftTriangles = Math.max(0, renderer.info.render.triangles - trisBeforeL);

      // Right eye pass
      renderer.setViewport(dims.eyeWidth, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.setScissor(dims.eyeWidth, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.clear(true, true, true);
      const callsBeforeR = renderer.info.render.calls;
      const trisBeforeR = renderer.info.render.triangles;
      renderer.render(scene, camR);
      const rightCalls = Math.max(0, renderer.info.render.calls - callsBeforeR);
      const rightTriangles = Math.max(0, renderer.info.render.triangles - trisBeforeR);

      this.leftCalls = leftCalls;
      this.rightCalls = rightCalls;
      this.leftTriangles = leftTriangles;
      this.rightTriangles = rightTriangles;
      this.frames++;
      return this.getStats();
    } catch (error) {
      threw = true;
      throw error;
    } finally {
      camera.aspect = prevAspect;
      camera.focus = prevFocus;
      camera.projectionMatrix.copy(this.prevCameraProj);
      camera.projectionMatrixInverse.copy(this.prevCameraProjInv);

      if (threw) {
        if (this.savedPixelRatio !== null) {
          this.restoreRenderer(renderer);
        } else {
          renderer.setPixelRatio(prevDprBeforeCall);
          renderer.setSize(prevWBeforeCall, prevHBeforeCall, false);
        }
      }

      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(this.prevViewport);
      renderer.setScissor(this.prevScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      renderer.info.autoReset = prevAutoReset;
      renderer.xr.enabled = prevXrEnabled;
    }
  }

  /** Clear both eye viewports inside a single blackout/standby control tick. */
  public clearPair(renderer: THREE.WebGLRenderer): SbsFrameStats {
    if (this.mode === 'off') {
      return this.getStats();
    }
    const dims = getSbsDimensions(this.mode);
    const prevDprBeforeCall = renderer.getPixelRatio();
    renderer.getSize(this.curSize);
    const prevWBeforeCall = Math.max(1, Math.round(this.curSize.x));
    const prevHBeforeCall = Math.max(1, Math.round(this.curSize.y));

    const prevTarget = renderer.getRenderTarget();
    renderer.getViewport(this.prevViewport);
    renderer.getScissor(this.prevScissor);
    const prevScissorTest = renderer.getScissorTest();
    const prevAutoClear = renderer.autoClear;
    const prevXrEnabled = renderer.xr.enabled;

    let threw = false;
    try {
      this.syncBackingBuffer(renderer, dims.width, dims.height);
      renderer.xr.enabled = false;
      renderer.setRenderTarget(null);
      renderer.autoClear = false;
      renderer.setScissorTest(true);

      renderer.setViewport(0, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.setScissor(0, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.clear(true, true, true);

      renderer.setViewport(dims.eyeWidth, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.setScissor(dims.eyeWidth, 0, dims.eyeWidth, dims.eyeHeight);
      renderer.clear(true, true, true);

      this.leftCalls = 0;
      this.rightCalls = 0;
      this.leftTriangles = 0;
      this.rightTriangles = 0;
      this.clearFrames++;
      return this.getStats();
    } catch (error) {
      threw = true;
      throw error;
    } finally {
      if (threw) {
        if (this.savedPixelRatio !== null) {
          this.restoreRenderer(renderer);
        } else {
          renderer.setPixelRatio(prevDprBeforeCall);
          renderer.setSize(prevWBeforeCall, prevHBeforeCall, false);
        }
      }
      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(this.prevViewport);
      renderer.setScissor(this.prevScissor);
      renderer.setScissorTest(prevScissorTest);
      renderer.autoClear = prevAutoClear;
      renderer.xr.enabled = prevXrEnabled;
    }
  }

  public getStats(): SbsFrameStats {
    const dims = this.mode === 'off'
      ? { width: 0, height: 0, eyeWidth: 0, eyeHeight: 0, opticalAspect: SBS_OPTICAL_ASPECT }
      : getSbsDimensions(this.mode);
    return {
      mode: this.mode,
      width: dims.width,
      height: dims.height,
      eyeWidth: dims.eyeWidth,
      eyeHeight: dims.eyeHeight,
      opticalAspect: dims.opticalAspect,
      pixelRatio: this.mode === 'off' ? 0 : 1,
      ipdM: this.ipdM,
      focusM: this.focusM,
      leftCalls: this.leftCalls,
      rightCalls: this.rightCalls,
      leftTriangles: this.leftTriangles,
      rightTriangles: this.rightTriangles,
      totalCalls: this.leftCalls + this.rightCalls,
      totalTriangles: this.leftTriangles + this.rightTriangles,
      frames: this.frames,
      clearFrames: this.clearFrames,
      layerMaskL: this.stereo.cameraL.layers.mask,
      layerMaskR: this.stereo.cameraR.layers.mask,
      withinBudget:
        this.leftCalls <= SBS_MAX_CALLS_PER_VIEW &&
        this.rightCalls <= SBS_MAX_CALLS_PER_VIEW &&
        this.leftTriangles <= SBS_MAX_TRIS_PER_VIEW &&
        this.rightTriangles <= SBS_MAX_TRIS_PER_VIEW,
    };
  }

  public dispose(renderer?: THREE.WebGLRenderer): void {
    this.mode = 'off';
    if (renderer) this.restoreRenderer(renderer);
  }
}
