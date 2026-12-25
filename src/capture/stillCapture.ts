import type * as THREE from 'three';
import type { RenderTier } from '../engine/hardwareMaterials';
import type { EnginePostPipelineLike } from '../engine/engineRuntime';
import type { RenderSettings } from '../engine/renderSettings';

export type StillResolutionPreset = 'current' | '1080p' | '4k';

/** Hard DL12 extra GPU render-target ceiling for high-res single-frame still export (256 MiB). */
export const STILL_MAX_EXTRA_RT_BYTES = 256 * 1024 * 1024;

export const STILL_PRESET_DIMENSIONS: Readonly<Record<'1080p' | '4k', { readonly width: number; readonly height: number }>> = Object.freeze({
  '1080p': Object.freeze({ width: 1920, height: 1080 }),
  '4k': Object.freeze({ width: 3840, height: 2160 }),
});

export interface StillCapabilityInput {
  readonly width: number;
  readonly height: number;
  readonly bloomActive: boolean;
  readonly maxTextureSize: number;
  readonly maxRenderbufferSize: number;
  readonly maxExtraRtBytes?: number;
}

export interface StillCapabilityReport {
  readonly allowed: boolean;
  readonly width: number;
  readonly height: number;
  readonly estimatedRtBytes: number;
  readonly bloomMode: 'off' | 'half';
  readonly reason?: string;
}

/**
 * Pure DL12 single-frame still memory & hardware-limit estimator.
 * Uses FXAA (`samples = 0`) and at most half-resolution bloom (`scale = 0.5`),
 * checking both WebGL `MAX_TEXTURE_SIZE`/`MAX_RENDERBUFFER_SIZE` and the 256 MiB RT cap.
 */
export function evaluateStillResolutionCapability(input: StillCapabilityInput): StillCapabilityReport {
  const width = Math.max(2, Math.round(input.width));
  const height = Math.max(2, Math.round(input.height));
  const cap = input.maxExtraRtBytes ?? STILL_MAX_EXTRA_RT_BYTES;

  if (width > input.maxTextureSize || height > input.maxTextureSize) {
    return {
      allowed: false,
      width,
      height,
      estimatedRtBytes: 0,
      bloomMode: 'off',
      reason: `Exceeds GPU MAX_TEXTURE_SIZE (${input.maxTextureSize}px).`,
    };
  }
  if (width > input.maxRenderbufferSize || height > input.maxRenderbufferSize) {
    return {
      allowed: false,
      width,
      height,
      estimatedRtBytes: 0,
      bloomMode: 'off',
      reason: `Exceeds GPU MAX_RENDERBUFFER_SIZE (${input.maxRenderbufferSize}px).`,
    };
  }

  // Composer ping-pong targets (2 * RGBA16F color 8 B/px + 2 * depth/stencil 4 B/px = 24 B/px),
  // plus the resized default canvas framebuffer (RGBA8 color 4 B/px + depth/stencil 4 B/px = 8 B/px),
  // samples = 0 (FXAA, no MSAA renderbuffer). Total base = 32 B/px (~63 MiB at 1080p, ~253 MiB at 4K).
  const composerColorAndDepthBytes = 2 * width * height * 12;
  const defaultCanvasBytes = width * height * 8;
  const baseRtBytes = composerColorAndDepthBytes + defaultCanvasBytes;
  // Half-resolution UnrealBloomPass mip pyramid (5 separable H+V levels + bright target ~= 2.67 * halfW * halfH * 8).
  const halfW = Math.max(2, Math.ceil(width * 0.5));
  const halfH = Math.max(2, Math.ceil(height * 0.5));
  const halfBloomBytes = input.bloomActive ? Math.ceil(2.67 * halfW * halfH * 8) : 0;

  if (baseRtBytes + halfBloomBytes <= cap) {
    return {
      allowed: true,
      width,
      height,
      estimatedRtBytes: baseRtBytes + halfBloomBytes,
      bloomMode: input.bloomActive ? 'half' : 'off',
    };
  }
  if (input.bloomActive && baseRtBytes <= cap) {
    return {
      allowed: true,
      width,
      height,
      estimatedRtBytes: baseRtBytes,
      bloomMode: 'off',
    };
  }
  return {
    allowed: false,
    width,
    height,
    estimatedRtBytes: baseRtBytes + halfBloomBytes,
    bloomMode: 'off',
    reason: `Exceeds the ${Math.round(cap / (1024 * 1024))} MiB render-target memory limit.`,
  };
}

export interface StillCaptureHost {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly post: EnginePostPipelineLike | null;
  readonly container: HTMLElement;
  readonly getRenderSettings: () => RenderSettings;
  readonly getRenderTier: () => RenderTier;
  readonly getPrefersReducedMotion: () => boolean;
  readonly getBloomStrength: () => number;
  readonly isViewportInStandby: () => boolean;
  readonly isContextLost: () => boolean;
  readonly getCaptureBlockedReason?: () => string | null;
  readonly getLinkedHighlight: () => THREE.Object3D | null;
  readonly getAvOverlayGroup?: () => THREE.Object3D | null;
  readonly getAvOverlayGroups?: () => readonly (THREE.Object3D | null | undefined)[];
  readonly setViewportHeight: (height: number) => void;
  readonly renderCurrentFrame: () => void;
  readonly restoreViewport: () => void;
}

export interface CapturedStillResult {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly estimatedRtBytes: number;
  readonly preset: StillResolutionPreset;
}

export function readStillHardwareLimits(host: StillCaptureHost): {
  readonly maxTextureSize: number;
  readonly maxRenderbufferSize: number;
  readonly currentWidth: number;
  readonly currentHeight: number;
  readonly bloomActive: boolean;
} {
  const gl = host.renderer.getContext();
  const maxTextureSize = Number(gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? 4096);
  const maxRenderbufferSize = Number(gl?.getParameter(gl.MAX_RENDERBUFFER_SIZE) ?? 4096);
  const currentWidth = Math.max(2, host.renderer.domElement.width || host.container.clientWidth || 1280);
  const currentHeight = Math.max(2, host.renderer.domElement.height || host.container.clientHeight || 720);
  const settings = host.getRenderSettings();
  const bloomActive = settings.bloom !== 'off' && host.getBloomStrength() > 0.001;
  return {
    maxTextureSize: Number.isFinite(maxTextureSize) && maxTextureSize > 0 ? maxTextureSize : 4096,
    maxRenderbufferSize: Number.isFinite(maxRenderbufferSize) && maxRenderbufferSize > 0 ? maxRenderbufferSize : 4096,
    currentWidth,
    currentHeight,
    bloomActive,
  };
}

export function resolveStillPresetCapability(
  host: StillCaptureHost,
  preset: StillResolutionPreset,
): StillCapabilityReport {
  const limits = readStillHardwareLimits(host);
  if (preset === 'current') {
    return {
      allowed: true,
      width: limits.currentWidth,
      height: limits.currentHeight,
      estimatedRtBytes: 0,
      bloomMode: limits.bloomActive ? 'half' : 'off',
    };
  }
  const dims = STILL_PRESET_DIMENSIONS[preset];
  return evaluateStillResolutionCapability({
    width: dims.width,
    height: dims.height,
    bloomActive: limits.bloomActive,
    maxTextureSize: limits.maxTextureSize,
    maxRenderbufferSize: limits.maxRenderbufferSize,
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob && blob.size > 0) resolve(blob);
        else reject(new Error('PNG encoding returned an empty image.'));
      }, 'image/png');
      return;
    }
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const bin = atob(dataUrl.split(',')[1] ?? '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      resolve(new Blob([bytes], { type: 'image/png' }));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('PNG encoding failed.'));
    }
  });
}

export interface RenderStillOptions {
  readonly width: number;
  readonly height: number;
  readonly resize: boolean;
  readonly bloomMode: 'off' | 'half';
  readonly fov?: number;
}

/**
 * Shared single-frame offscreen render helper. Restores renderer size/pixelRatio,
 * camera aspect/bounds/fov, post-pipeline settings, and overlay visibility in `finally`.
 */
export function renderStillToCanvas(
  host: StillCaptureHost,
  options: RenderStillOptions,
): HTMLCanvasElement {
  const { width, height, resize, bloomMode, fov } = options;
  const { renderer, camera, post } = host;
  const srcCanvas = renderer.domElement;
  const origSettings = host.getRenderSettings();
  const tier = host.getRenderTier();
  const reducedMotion = host.getPrefersReducedMotion();
  const bloomStrength = host.getBloomStrength();

  const origPixelRatio = renderer.getPixelRatio();
  const origCssWidth = Math.max(1, host.container.clientWidth || Math.round(srcCanvas.width / Math.max(0.5, origPixelRatio)));
  const origCssHeight = Math.max(1, host.container.clientHeight || Math.round(srcCanvas.height / Math.max(0.5, origPixelRatio)));
  const isOrtho = 'isOrthographicCamera' in camera && Boolean(camera.isOrthographicCamera);
  const origAspect = !isOrtho ? (camera as THREE.PerspectiveCamera).aspect : 1;
  const origPerspFov = !isOrtho ? (camera as THREE.PerspectiveCamera).fov : null;
  const origOrthoLeft = isOrtho ? (camera as THREE.OrthographicCamera).left : -1;
  const origOrthoRight = isOrtho ? (camera as THREE.OrthographicCamera).right : 1;
  const origPostCamera = post?.camera;
  const highlight = host.getLinkedHighlight();
  const origHighlightVisible = highlight?.visible;
  const avOverlays = host.getAvOverlayGroups
    ? host.getAvOverlayGroups().filter((o): o is THREE.Object3D => Boolean(o))
    : (() => {
        const one = host.getAvOverlayGroup?.() ?? null;
        return one ? [one] : [];
      })();
  const origAvVis = avOverlays.map((o) => o.visible);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not allocate 2D canvas for still frame copy.');
  }

  try {
    if (highlight) highlight.visible = false;
    for (const o of avOverlays) o.visible = false;
    if (post) post.camera = camera;

    if (resize) {
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      host.setViewportHeight(height);
      const nextAspect = width / height;
      if (isOrtho) {
        const ortho = camera as THREE.OrthographicCamera;
        ortho.left = -ortho.top * nextAspect;
        ortho.right = -ortho.left;
        ortho.updateProjectionMatrix();
      } else {
        const persp = camera as THREE.PerspectiveCamera;
        persp.aspect = nextAspect;
        if (fov !== undefined && Number.isFinite(fov)) {
          persp.fov = fov;
        }
        persp.updateProjectionMatrix();
      }
      if (post) {
        // Apply FXAA (samples = 0) and half/off bloom BEFORE resizing composer targets
        // so peak render-target allocation never briefly spikes with 4K MSAA or full-res bloom.
        post.applySettings(
          width,
          height,
          1,
          { ...origSettings, aa: 'fxaa', bloom: bloomMode },
          tier,
          reducedMotion,
          bloomStrength,
        );
        post.setSize(width, height, 1);
      }
    }

    // Render ONE committed frame synchronously and copy immediately (no preserveDrawingBuffer needed).
    renderer.info.reset();
    host.renderCurrentFrame();
    ctx.drawImage(srcCanvas, 0, 0, srcCanvas.width, srcCanvas.height, 0, 0, width, height);
    return outCanvas;
  } finally {
    // Guaranteed unconditional restoration of renderer, composer, camera, and highlight state.
    if (post && origPostCamera) post.camera = origPostCamera;
    if (highlight && origHighlightVisible !== undefined) highlight.visible = origHighlightVisible;
    for (let i = 0; i < avOverlays.length; i++) avOverlays[i].visible = origAvVis[i];
    if (resize) {
      if (isOrtho) {
        const ortho = camera as THREE.OrthographicCamera;
        ortho.left = origOrthoLeft;
        ortho.right = origOrthoRight;
        ortho.updateProjectionMatrix();
      } else {
        const persp = camera as THREE.PerspectiveCamera;
        persp.aspect = origAspect;
        if (origPerspFov !== null) {
          persp.fov = origPerspFov;
        }
        persp.updateProjectionMatrix();
      }
      renderer.setPixelRatio(origPixelRatio);
      renderer.setSize(origCssWidth, origCssHeight, false);
      if (post) {
        // Shrink targets BEFORE restoring MSAA / full bloom so memory never spikes.
        post.setSize(origCssWidth, origCssHeight, origPixelRatio);
        post.applySettings(
          origCssWidth,
          origCssHeight,
          origPixelRatio,
          origSettings,
          tier,
          reducedMotion,
          bloomStrength,
        );
      }
    }
    host.restoreViewport();
    if (!host.isContextLost() && !host.isViewportInStandby()) {
      try {
        host.renderCurrentFrame();
      } catch {
        // Ignore transient render failure during teardown.
      }
    }
  }
}

/**
 * Upright 270×480 phone-clip first-frame preview with the same widened perspective lens
 * used by offline 9:16 exports (`Math.max(fov, Math.min(75, fov * 1.3))`) and bloom disabled.
 */
export function captureUprightPreview(host: StillCaptureHost): HTMLCanvasElement {
  const blocked = host.getCaptureBlockedReason?.();
  if (blocked) {
    throw new Error(blocked);
  }
  if (host.isContextLost()) {
    throw new Error('Cannot preview while the WebGL graphics context is lost.');
  }
  if (host.isViewportInStandby()) {
    throw new Error('Start or preview the stage before rendering a clip preview.');
  }
  const camera = host.camera;
  const isOrtho = 'isOrthographicCamera' in camera && Boolean(camera.isOrthographicCamera);
  let fov: number | undefined;
  if (!isOrtho) {
    const origFov = (camera as THREE.PerspectiveCamera).fov;
    if (Number.isFinite(origFov)) {
      fov = Math.max(origFov, Math.min(75, origFov * 1.3));
    }
  }
  return renderStillToCanvas(host, {
    width: 270,
    height: 480,
    resize: true,
    bloomMode: 'off',
    fov,
  });
}

/**
 * DL12: Bounded single-frame PNG still export (no temporal jitter accumulation).
 * Forces FXAA + at most half-res bloom during offscreen sizing and restores EVERY temporary
 * dimension, camera aspect, post-pipeline setting, and highlight visibility in `finally`.
 */
export async function captureStillPng(
  host: StillCaptureHost,
  preset: StillResolutionPreset,
): Promise<CapturedStillResult> {
  const blocked = host.getCaptureBlockedReason?.();
  if (blocked) {
    throw new Error(blocked);
  }
  if (host.isContextLost()) {
    throw new Error('Cannot capture PNG while the WebGL graphics context is lost.');
  }
  if (host.isViewportInStandby()) {
    throw new Error('Start or preview the stage before exporting a PNG still.');
  }

  const cap = resolveStillPresetCapability(host, preset);
  if (!cap.allowed) {
    throw new Error(cap.reason ?? `Cannot capture ${preset} PNG still on this GPU.`);
  }

  const outCanvas = renderStillToCanvas(host, {
    width: cap.width,
    height: cap.height,
    resize: preset !== 'current',
    bloomMode: cap.bloomMode,
  });

  const blob = await canvasToPngBlob(outCanvas);
  return {
    blob,
    width: cap.width,
    height: cap.height,
    byteLength: blob.size,
    estimatedRtBytes: cap.estimatedRtBytes,
    preset,
  };
}
