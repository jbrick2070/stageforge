/**
 * Wave N (Sprint 62 / Card A2 Slice 1): Lazy multi-surface shared-clock `VideoTexture` mapping,
 * mode-7 inverse-homography LED shader patcher, and full-screen mapped projector output renderer.
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 */

import * as THREE from 'three';
import type { AvBlendEdge, AvProjector, AvUvQuad, AvVideoMapping } from '../types/avTypes';
import type { NativeStage } from '../data/showFile';
import { secondaryScreensAt } from '../data/showClock';
import {
  applyHomography,
  composeReceiverWarp,
  computeQuadHomography,
  invertMat3,
  UNIT_UV_QUAD,
  type Mat3RowMajor,
} from '../data/avProjectors';
import { createMissingMediaSlate } from './StageScreens';

export const AV_MAPPING_SENTINEL = 'stageforge.av.mapping.v1';

export const AV_UNIFORM_ANCHOR = 'uniform float uCustomTexDecode;';
export const AV_SHADER_ANCHOR = 'vec2 imageUV = mediaUV(uv, size.x / size.y);';
export const AV_INFRAME_ANCHOR = 'col = sampled * inFrame(imageUV) * (1.05 + uBeatPulse * 0.25);';

// Tolerates whitespace compaction performed by `compactSharedShaderSources()` in production builds.
const AV_UNIFORM_ANCHOR_RE = /uniform\s+float\s+uCustomTexDecode\s*;/;
const AV_SHADER_ANCHOR_RE = /vec2\s+imageUV\s*=\s*mediaUV\s*\(\s*uv\s*,\s*size\.x\s*\/\s*size\.y\s*\)\s*;/;
const AV_INFRAME_ANCHOR_RE = /col\s*=\s*sampled\s*\*\s*inFrame\s*\(\s*imageUV\s*\)\s*\*\s*\(\s*1\.05\s*\+\s*uBeatPulse\s*\*\s*0\.25\s*\)\s*;/;

const AV_UNIFORM_INJECT = `${AV_UNIFORM_ANCHOR}
  uniform mat3 uAvInvHomography;
  uniform vec4 uAvCropRect;`;

const AV_WARP_INJECT = `vec3 avQ = uAvInvHomography * vec3(uv, 1.0);
        float avValid = step(1e-5, avQ.z);
        vec2 avLocal = avQ.xy / max(avQ.z, 1e-5);
        float avInQuad = avValid * inFrame(avLocal);
        vec2 imageUV = uAvCropRect.xy + avLocal * uAvCropRect.zw;`;

const AV_INFRAME_INJECT = 'col = sampled * avInQuad * inFrame(imageUV) * (1.05 + uBeatPulse * 0.25);';

/**
 * Patch a single mapped LED wall's fragment shader in-place for mode-7 inverse-homography sampling.
 * Throws loudly if any expected `LED_WALL_FRAG` anchor text is missing (unit-tested for both raw and compacted GLSL).
 */
export function patchLedMaterialForAvMapping(
  material: THREE.ShaderMaterial,
  invHomography: Mat3RowMajor,
  cropRect: [number, number, number, number],
): void {
  if (!material.userData._avPatched) {
    const baseFrag = material.fragmentShader;
    if (!AV_UNIFORM_ANCHOR_RE.test(baseFrag)) {
      throw new Error(`AV mapping shader patch failed: missing uniform anchor "${AV_UNIFORM_ANCHOR}".`);
    }
    if (!AV_SHADER_ANCHOR_RE.test(baseFrag)) {
      throw new Error(`AV mapping shader patch failed: missing mode-7 anchor "${AV_SHADER_ANCHOR}".`);
    }
    if (!AV_INFRAME_ANCHOR_RE.test(baseFrag)) {
      throw new Error(`AV mapping shader patch failed: missing mode-7 inFrame anchor "${AV_INFRAME_ANCHOR}".`);
    }
    material.userData._avBaseFrag = baseFrag;
    material.fragmentShader = baseFrag
      .replace(AV_UNIFORM_ANCHOR_RE, AV_UNIFORM_INJECT)
      .replace(AV_SHADER_ANCHOR_RE, AV_WARP_INJECT)
      .replace(AV_INFRAME_ANCHOR_RE, AV_INFRAME_INJECT);
    material.uniforms.uAvInvHomography = { value: new THREE.Matrix3() };
    material.uniforms.uAvCropRect = { value: new THREE.Vector4(0, 0, 1, 1) };
    material.userData._avPatched = true;
    material.needsUpdate = true;
  }

  const mat3 = material.uniforms.uAvInvHomography.value as THREE.Matrix3;
  // THREE.Matrix3.set takes row-major arguments and stores column-major internally for GLSL mat3 * vec3.
  mat3.set(
    invHomography[0], invHomography[1], invHomography[2],
    invHomography[3], invHomography[4], invHomography[5],
    invHomography[6], invHomography[7], invHomography[8],
  );
  const rect = material.uniforms.uAvCropRect.value as THREE.Vector4;
  rect.set(cropRect[0], cropRect[1], cropRect[2], cropRect[3]);
}

/** Restore an LED wall's original unmodified `LED_WALL_FRAG` shader when unmapped. */
export function unpatchLedMaterialForAvMapping(material: THREE.ShaderMaterial): void {
  if (!material.userData._avPatched) return;
  if (typeof material.userData._avBaseFrag === 'string') {
    material.fragmentShader = material.userData._avBaseFrag;
  }
  delete material.userData._avBaseFrag;
  delete material.userData._avPatched;
  delete material.uniforms.uAvInvHomography;
  delete material.uniforms.uAvCropRect;
  material.needsUpdate = true;
}

/** Built-in calibration test-card canvas with asymmetric quadrants, alignment crosshairs, and corner labels. */
export function createMappingTestCardCanvas(label = 'AV MAPPING', width = 1024, height = 576): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Quadrant background colors (distinct corners verify split, crop, mirror, and keystone visually)
  const hw = width / 2;
  const hh = height / 2;
  ctx.fillStyle = '#0ea5e9'; // Top-Left: Cyan
  ctx.fillRect(0, 0, hw, hh);
  ctx.fillStyle = '#f59e0b'; // Top-Right: Amber
  ctx.fillRect(hw, 0, hw, hh);
  ctx.fillStyle = '#10b981'; // Bottom-Left: Emerald
  ctx.fillRect(0, hh, hw, hh);
  ctx.fillStyle = '#ec4899'; // Bottom-Right: Magenta
  ctx.fillRect(hw, hh, hw, hh);

  // Dark inner grid
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
  ctx.lineWidth = 2;
  const cols = 16;
  const rows = 9;
  for (let c = 1; c < cols; c++) {
    const x = (c / cols) * width;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
  }
  for (let r = 1; r < rows; r++) {
    const y = (r / rows) * height;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
  }

  // Outer registration border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, width - 10, height - 10);

  // Center calibration circle & crosshair
  ctx.beginPath();
  ctx.arc(hw, hh, Math.min(hw, hh) * 0.42, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.stroke();

  // Corner labels (canvas Y is top-down: TL = top-left, BL = bottom-left)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(hw - 220, hh - 40, 440, 80);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.slice(0, 22), hw, hh);

  ctx.font = 'bold 28px monospace';
  ctx.fillText('TL (0,1)', 96, 42);
  ctx.fillText('TR (1,1)', width - 96, 42);
  ctx.fillText('BL (0,0)', 96, height - 42);
  ctx.fillText('BR (1,0)', width - 96, height - 42);
  return canvas;
}

/** Distinct dark slate shown for an authored relinkable live-capture placeholder with no recorded fallback. */
export function createLiveUnlinkedSlateCanvas(label = 'Live input', width = 1024, height = 576): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 6;
  ctx.strokeRect(18, 18, width - 36, height - 36);

  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 34px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LIVE INPUT NOT CONNECTED', width / 2, height / 2 - 28);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '26px monospace';
  ctx.fillText(label.slice(0, 40), width / 2, height / 2 + 28);
  return canvas;
}

export interface AvMappingMediaResolution {
  readonly kind: 'video' | 'image' | 'test-card' | 'missing' | 'live-unlinked';
  readonly url?: string;
  readonly name: string;
}

export interface AvMappingHost {
  getLedMaterialForWall(wallId: string): THREE.ShaderMaterial | undefined;
  setWallBorrowedTexture(wallId: string, texture: THREE.Texture | null, isVideo: boolean): void;
  resolveMediaByName?(mediaName: string): { kind: 'video' | 'image'; url: string } | null;
  onError?(message: string): void;
  onLiveCaptureActive?(): void;
  onStopLiveCapture?(): void;
}

export interface AvMappingTransportState {
  readonly playing: boolean;
  readonly offsetSeconds: number;
  /** Monotonic wall-clock timestamp (`performance.now()`) when `offsetSeconds` was observed. */
  readonly anchoredAtMs?: number;
}

export interface AvMappingRuntimeEntry {
  mapping: AvVideoMapping;
  sourceKind: 'video' | 'image' | 'test-card' | 'missing' | 'live' | 'live-unlinked';
  readonly sourceUrl: string | null;
  readonly videoEl: HTMLVideoElement | null;
  imageEl: HTMLImageElement | HTMLCanvasElement | null;
  pendingImageEl?: HTMLImageElement | null;
  texture: THREE.Texture;
  readonly receiverWallIds: string[];
  readonly generation: number;
  playing: boolean;
  offsetSeconds: number;
  anchoredAtMs: number;
  hasTransport: boolean;
}

export interface AvMappingDiagnostic {
  readonly id: string;
  readonly label: string;
  readonly sourceKind: AvMappingRuntimeEntry['sourceKind'];
  readonly mediaName: string | null;
  readonly receiverWallIds: readonly string[];
  readonly playing: boolean;
  readonly currentTime: number;
  readonly sharedTextureUuid: string;
  readonly blackedOut: boolean;
}

/**
 * Single shared-clock controller for all `stage.av.videoMappings`.
 * Owns exactly ONE `HTMLVideoElement` + ONE `THREE.VideoTexture` (or image/canvas texture)
 * per mapping and borrows it across all receiver walls simultaneously so `WallPlayer` never
 * duplicates or disposes shared textures.
 */
export class AvVideoMappingController {
  private readonly entries = new Map<string, AvMappingRuntimeEntry>();
  private readonly patchedMaterials = new Set<THREE.ShaderMaterial>();
  private readonly claimedWalls = new Set<string>();
  private readonly liveStreams = new Map<string, { stream: MediaStream; video: HTMLVideoElement; texture: THREE.VideoTexture; onError?: () => void }>();
  private maskBlackTex: THREE.DataTexture | null = null;
  private liveCaptureMasked = false;
  private masterLevel = 1;
  private generation = 0;

  constructor(private readonly host: AvMappingHost) {}

  sync(mappings: readonly AvVideoMapping[]): void {
    const nextIds = new Set(mappings.map((m) => m.id));
    // Remove deleted mappings first so walls can be cleanly reclaimed (dropping any live binding so Undo never revives it).
    for (const [id] of this.entries) {
      if (!nextIds.has(id)) this.releaseEntry(id, true);
    }

    // Unpatch currently claimed walls so removed receivers restore exact unmodified shaders.
    this.detachAllReceivers();

    for (const mapping of mappings) {
      const existing = this.entries.get(mapping.id);
      const desired = this.resolveSource(mapping);
      const live = this.liveStreams.get(mapping.id);
      const needsRebuild =
        !existing ||
        (live ? (existing.sourceKind !== 'live' || existing.videoEl !== live.video) : (
          existing.sourceKind !== desired.kind ||
          existing.sourceUrl !== (desired.url ?? null)
        ));

      let entry: AvMappingRuntimeEntry;
      if (needsRebuild) {
        if (existing) this.releaseEntry(mapping.id);
        entry = this.createEntry(mapping, desired, live);
        this.entries.set(mapping.id, entry);
      } else {
        // Mutate retained entry in-place so in-flight onload/onloadedmetadata callbacks remain valid.
        existing.mapping = mapping;
        existing.receiverWallIds.length = 0;
        entry = existing;
      }

      this.attachReceivers(entry);
    }
  }

  private resolveSource(mapping: AvVideoMapping): AvMappingMediaResolution {
    const mediaName = mapping.source?.mediaName?.trim();
    if (mediaName) {
      const resolved = this.host.resolveMediaByName?.(mediaName);
      if (resolved?.url) {
        return { kind: resolved.kind, url: resolved.url, name: mediaName };
      }
      return { kind: 'missing', name: mediaName };
    }
    if (mapping.livePlaceholder) {
      const fallbackLabel = mapping.livePlaceholder.label?.trim() ||
        (mapping.livePlaceholder.kind === 'camera' ? 'Live camera' : 'Live window');
      return { kind: 'live-unlinked', name: fallbackLabel };
    }
    return { kind: 'test-card', name: mapping.label };
  }

  private createEntry(
    mapping: AvVideoMapping,
    desired: AvMappingMediaResolution,
    live?: { stream: MediaStream; video: HTMLVideoElement; texture: THREE.VideoTexture },
  ): AvMappingRuntimeEntry {
    const gen = ++this.generation;
    const nowMs = performance.now();
    if (live) {
      return {
        mapping,
        sourceKind: 'live',
        sourceUrl: null,
        videoEl: live.video,
        imageEl: null,
        texture: live.texture,
        receiverWallIds: [],
        generation: gen,
        playing: true,
        offsetSeconds: 0,
        anchoredAtMs: nowMs,
        hasTransport: false,
      };
    }

    if (desired.kind === 'video' && desired.url && typeof document !== 'undefined') {
      const video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = desired.url;
      const texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      const entry: AvMappingRuntimeEntry = {
        mapping,
        sourceKind: 'video',
        sourceUrl: desired.url,
        videoEl: video,
        imageEl: null,
        texture,
        receiverWallIds: [],
        generation: gen,
        playing: true,
        offsetSeconds: 0,
        anchoredAtMs: nowMs,
        hasTransport: false,
      };
      video.onloadedmetadata = () => {
        if (this.entries.get(mapping.id) !== entry || entry.generation !== gen) return;
        this.applyVideoTransport(entry);
      };
      video.onerror = () => {
        if (this.entries.get(mapping.id) !== entry || entry.generation !== gen) return;
        this.host.onError?.(`Could not open mapped video "${desired.name}".`);
      };
      return entry;
    }

    if (desired.kind === 'image' && desired.url && typeof Image !== 'undefined') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      const entry: AvMappingRuntimeEntry = {
        mapping,
        sourceKind: 'image',
        sourceUrl: desired.url,
        videoEl: null,
        imageEl: null,
        pendingImageEl: img,
        texture,
        receiverWallIds: [],
        generation: gen,
        playing: false,
        offsetSeconds: 0,
        anchoredAtMs: nowMs,
        hasTransport: false,
      };
      img.onload = () => {
        if (this.entries.get(mapping.id) !== entry || entry.generation !== gen) return;
        const imgTex = new THREE.Texture(img);
        imgTex.colorSpace = THREE.SRGBColorSpace;
        imgTex.needsUpdate = true;
        entry.texture.dispose();
        entry.imageEl = img;
        entry.pendingImageEl = null;
        entry.texture = imgTex;
        this.attachReceivers(entry);
      };
      img.onerror = () => {
        if (this.entries.get(mapping.id) !== entry || entry.generation !== gen) return;
        const failTex = typeof document !== 'undefined'
          ? createMissingMediaSlate(desired.name)
          : new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
        failTex.colorSpace = THREE.SRGBColorSpace;
        failTex.needsUpdate = true;
        entry.texture.dispose();
        entry.sourceKind = 'missing';
        entry.pendingImageEl = null;
        entry.imageEl = typeof document !== 'undefined' ? (failTex.image as HTMLCanvasElement) : null;
        entry.texture = failTex;
        this.attachReceivers(entry);
        this.host.onError?.(`Could not open mapped image "${desired.name}".`);
      };
      img.src = desired.url;
      return entry;
    }

    if (desired.kind === 'missing' && typeof document !== 'undefined') {
      const slateTex = createMissingMediaSlate(desired.name);
      return {
        mapping,
        sourceKind: 'missing',
        sourceUrl: null,
        videoEl: null,
        imageEl: slateTex.image as HTMLCanvasElement,
        texture: slateTex,
        receiverWallIds: [],
        generation: gen,
        playing: false,
        offsetSeconds: 0,
        anchoredAtMs: nowMs,
        hasTransport: false,
      };
    }

    if (desired.kind === 'live-unlinked') {
      if (typeof document !== 'undefined') {
        const canvas = createLiveUnlinkedSlateCanvas(desired.name);
        const slateTex = new THREE.CanvasTexture(canvas);
        slateTex.colorSpace = THREE.SRGBColorSpace;
        return {
          mapping,
          sourceKind: 'live-unlinked',
          sourceUrl: null,
          videoEl: null,
          imageEl: canvas,
          texture: slateTex,
          receiverWallIds: [],
          generation: gen,
          playing: false,
          offsetSeconds: 0,
          anchoredAtMs: nowMs,
          hasTransport: false,
        };
      }
      const darkTex = new THREE.DataTexture(new Uint8Array([12, 16, 24, 255]), 1, 1);
      darkTex.colorSpace = THREE.SRGBColorSpace;
      darkTex.needsUpdate = true;
      return {
        mapping,
        sourceKind: 'live-unlinked',
        sourceUrl: null,
        videoEl: null,
        imageEl: null,
        texture: darkTex,
        receiverWallIds: [],
        generation: gen,
        playing: false,
        offsetSeconds: 0,
        anchoredAtMs: nowMs,
        hasTransport: false,
      };
    }

    // Default test-card (unbound slot or headless Node tests)
    if (typeof document !== 'undefined') {
      const canvas = createMappingTestCardCanvas(mapping.label);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      return {
        mapping,
        sourceKind: 'test-card',
        sourceUrl: null,
        videoEl: null,
        imageEl: canvas,
        texture: tex,
        receiverWallIds: [],
        generation: gen,
        playing: false,
        offsetSeconds: 0,
        anchoredAtMs: nowMs,
        hasTransport: false,
      };
    }
    const fallbackTex = new THREE.DataTexture(new Uint8Array([32, 160, 220, 255]), 1, 1);
    fallbackTex.colorSpace = THREE.SRGBColorSpace;
    fallbackTex.needsUpdate = true;
    return {
      mapping,
      sourceKind: desired.kind,
      sourceUrl: desired.url ?? null,
      videoEl: null,
      imageEl: null,
      texture: fallbackTex,
      receiverWallIds: [],
      generation: gen,
      playing: false,
      offsetSeconds: 0,
      anchoredAtMs: nowMs,
      hasTransport: false,
    };
  }

  private detachAllReceivers(): void {
    for (const wallId of this.claimedWalls) {
      const mat = this.host.getLedMaterialForWall(wallId);
      if (mat) unpatchLedMaterialForAvMapping(mat);
      this.host.setWallBorrowedTexture(wallId, null, false);
    }
    this.claimedWalls.clear();
    for (const mat of this.patchedMaterials) {
      unpatchLedMaterialForAvMapping(mat);
    }
    this.patchedMaterials.clear();
  }

  private getMaskBlackTex(): THREE.DataTexture {
    if (!this.maskBlackTex) {
      this.maskBlackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
      this.maskBlackTex.colorSpace = THREE.SRGBColorSpace;
      this.maskBlackTex.needsUpdate = true;
    }
    return this.maskBlackTex;
  }

  private attachReceivers(entry: AvMappingRuntimeEntry): void {
    entry.receiverWallIds.length = 0;
    const maskedLive = this.liveCaptureMasked && entry.sourceKind === 'live';
    const tex = maskedLive ? this.getMaskBlackTex() : entry.texture;
    const isVideo = !maskedLive && (entry.sourceKind === 'video' || entry.sourceKind === 'live');
    for (const receiver of entry.mapping.receivers) {
      const mat = this.host.getLedMaterialForWall(receiver.wallId);
      if (!mat) continue;
      const { invHomography, cropRect } = composeReceiverWarp(receiver.crop, receiver.corners);
      patchLedMaterialForAvMapping(mat, invHomography, cropRect);
      this.patchedMaterials.add(mat);
      this.claimedWalls.add(receiver.wallId);
      this.host.setWallBorrowedTexture(receiver.wallId, tex, isVideo);
      if (this.masterLevel <= 0) {
        mat.uniforms.uBrightness.value = 0;
      }
      entry.receiverWallIds.push(receiver.wallId);
    }
  }

  /** Apply shared-clock play/pause/seek transport for a mapping (driven by `screenEvents` or UI). */
  applyTransport(mappingId: string, transport: AvMappingTransportState, nowMs: number = performance.now()): void {
    const entry = this.entries.get(mappingId);
    if (!entry) return;
    entry.playing = transport.playing;
    entry.offsetSeconds = Math.max(0, transport.offsetSeconds);
    entry.anchoredAtMs = transport.anchoredAtMs ?? nowMs;
    entry.hasTransport = true;
    this.applyVideoTransport(entry, nowMs);
  }

  private effectiveOffsetSeconds(entry: AvMappingRuntimeEntry, nowMs: number): number {
    if (!entry.playing) return entry.offsetSeconds;
    return entry.offsetSeconds + Math.max(0, (nowMs - entry.anchoredAtMs) / 1000);
  }

  private applyVideoTransport(entry: AvMappingRuntimeEntry, nowMs: number = performance.now()): void {
    const video = entry.videoEl;
    if (!video || entry.sourceKind !== 'video' || video.readyState < 1) return;
    const rawTarget = this.effectiveOffsetSeconds(entry, nowMs);
    const target = Number.isFinite(video.duration) && video.duration > 0
      ? rawTarget % video.duration
      : rawTarget;
    if (Math.abs(video.currentTime - target) > 0.05) {
      video.currentTime = target;
      entry.texture.needsUpdate = true;
    }
    if (!entry.playing) {
      if (!video.paused) video.pause();
    } else if (video.paused) {
      void video.play().catch(() => { /* autoplay guard; user gesture or offline seek resumes */ });
    }
  }

  /** Set global blackout/master level (`0` = immediate blackout across all mapped walls & previews). */
  setMasterLevel(level: number): void {
    this.masterLevel = Math.max(0, Math.min(1, level));
    if (this.masterLevel <= 0) {
      for (const wallId of this.claimedWalls) {
        const mat = this.host.getLedMaterialForWall(wallId);
        if (mat) mat.uniforms.uBrightness.value = 0;
      }
    }
  }

  getMasterLevel(): number {
    return this.masterLevel;
  }

  /** Seek all active recorded mapping videos once per offline export frame using authored `screenEvents`. */
  getOfflineExportVideos(
    showSeconds: number,
    stage?: NativeStage,
  ): Array<{ video: HTMLVideoElement; targetSeconds: number; texture: THREE.Texture }> {
    const clampedSec = Math.max(0, showSeconds);
    const events = stage?.screenEvents;
    const cued = stage && events?.length ? secondaryScreensAt(stage, clampedSec * 1000, true, () => undefined) : null;
    const cuedTargets = events?.length ? new Set(events.map((e) => e.target)) : null;
    const list: Array<{ video: HTMLVideoElement; targetSeconds: number; texture: THREE.Texture }> = [];
    for (const entry of this.entries.values()) {
      if (entry.sourceKind === 'video' && entry.videoEl && entry.receiverWallIds.length > 0) {
        let targetSeconds: number;
        if (cued && Object.hasOwn(cued, entry.mapping.id)) {
          targetSeconds = Math.max(0, cued[entry.mapping.id].offsetSeconds ?? 0);
        } else if (cuedTargets?.has(entry.mapping.id)) {
          targetSeconds = 0;
        } else if (!stage && entry.hasTransport) {
          targetSeconds = entry.playing ? entry.offsetSeconds + clampedSec : entry.offsetSeconds;
        } else {
          targetSeconds = clampedSec;
        }
        list.push({ video: entry.videoEl, targetSeconds, texture: entry.texture });
      }
    }
    return list;
  }

  /** Resume playing mapping videos cleanly after an offline export finishes seeking. */
  resumeVideosAfterExport(): void {
    for (const entry of this.entries.values()) {
      if (entry.sourceKind === 'video' && entry.videoEl) {
        this.applyVideoTransport(entry);
      }
    }
  }

  /** Return active HTML video/image/canvas source element for mapped output preview compositing. */
  getPreviewSource(mappingId: string): CanvasImageSource | null {
    const entry = this.entries.get(mappingId);
    if (!entry) return null;
    if (entry.videoEl && entry.videoEl.readyState >= 2) return entry.videoEl;
    if (entry.imageEl) return entry.imageEl;
    return null;
  }

  /**
   * Return strictly real media/live source for pixel-map sampling (Sprint 65).
   * Missing-media slates, unlinked live slates, and calibration test cards return `null` so missing maps render dark.
   */
  getLiveSampleSource(mappingId: string): { source: CanvasImageSource; kind: 'video' | 'image' | 'live' } | null {
    const entry = this.entries.get(mappingId);
    if (!entry) return null;
    if (entry.sourceKind === 'live' && this.liveCaptureMasked) return null;
    if ((entry.sourceKind === 'video' || entry.sourceKind === 'live') && entry.videoEl && entry.videoEl.readyState >= 2) {
      return { source: entry.videoEl, kind: entry.sourceKind };
    }
    if (entry.sourceKind === 'image' && entry.imageEl) {
      const img = entry.imageEl as HTMLImageElement;
      if (typeof img.complete === 'boolean' && (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0)) {
        return null;
      }
      return { source: entry.imageEl, kind: 'image' };
    }
    return null;
  }

  /** Synchronously swap all active live-capture wall textures to opaque black during AI JPEG capture, then restore. */
  setLiveCaptureMasked(masked: boolean): void {
    if (this.liveCaptureMasked === masked) return;
    this.liveCaptureMasked = masked;
    const black = masked ? this.getMaskBlackTex() : null;
    for (const entry of this.entries.values()) {
      if (entry.sourceKind !== 'live') continue;
      for (const wallId of entry.receiverWallIds) {
        this.host.setWallBorrowedTexture(wallId, masked ? black : entry.texture, !masked);
      }
    }
  }

  hasActiveLiveCapture(): boolean {
    return this.liveStreams.size > 0;
  }

  getMappingReceiverWallIds(mappingId: string): readonly string[] {
    return this.entries.get(mappingId)?.receiverWallIds ?? [];
  }

  /** Wait briefly for recorded fallback media to load after stopping live capture (before offline export frame 0). */
  async waitForRecordedFallbacksReady(timeoutMs = 2000, signal?: AbortSignal): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const entry of this.entries.values()) {
      if (entry.sourceKind === 'video' && entry.videoEl && entry.videoEl.readyState < 2) {
        const video = entry.videoEl;
        pending.push(new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', finish);
            video.removeEventListener('loadeddata', finish);
            video.removeEventListener('canplay', finish);
            video.removeEventListener('error', finish);
            resolve();
          };
          const timer = setTimeout(finish, timeoutMs);
          signal?.addEventListener('abort', finish, { once: true });
          video.addEventListener('loadeddata', finish, { once: true });
          video.addEventListener('canplay', finish, { once: true });
          video.addEventListener('error', finish, { once: true });
        }));
      } else if (entry.sourceKind === 'image' && !entry.imageEl && entry.pendingImageEl) {
        const img = entry.pendingImageEl;
        if (img.complete) continue;
        pending.push(new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', finish);
            img.removeEventListener?.('load', finish);
            img.removeEventListener?.('error', finish);
            resolve();
          };
          const timer = setTimeout(finish, timeoutMs);
          signal?.addEventListener('abort', finish, { once: true });
          if (typeof img.addEventListener === 'function') {
            img.addEventListener('load', finish, { once: true });
            img.addEventListener('error', finish, { once: true });
          } else {
            const origLoad = img.onload;
            const origErr = img.onerror;
            img.onload = (ev) => { origLoad?.call(img, ev); finish(); };
            img.onerror = (ev) => { origErr?.call(img, ev); finish(); };
          }
        }));
      }
    }
    if (pending.length) await Promise.all(pending);
  }

  /** Commit a playback-ready live `MediaStream` + video + texture onto an existing mapping slot. */
  commitLiveStream(
    mappingId: string,
    stream: MediaStream,
    video: HTMLVideoElement,
    texture: THREE.VideoTexture,
    onVideoError?: () => void,
  ): void {
    const prev = this.liveStreams.get(mappingId);
    const errorHandler = onVideoError
      ? () => {
          if (this.liveStreams.get(mappingId)?.texture === texture) onVideoError();
        }
      : undefined;
    if (errorHandler) {
      video.addEventListener('error', errorHandler, { once: true });
    }
    this.liveStreams.set(mappingId, { stream, video, texture, onError: errorHandler });
    const current = [...this.entries.values()].map((e) => e.mapping);
    try {
      if (current.length) this.sync(current);
    } catch (err) {
      if (errorHandler) video.removeEventListener('error', errorHandler);
      if (prev) this.liveStreams.set(mappingId, prev);
      else this.liveStreams.delete(mappingId);
      try { if (current.length) this.sync(current); } catch { /* rollback best effort */ }
      throw err;
    }
    if (prev) {
      if (prev.onError) prev.video.removeEventListener('error', prev.onError);
      prev.video.pause();
      prev.video.srcObject = null;
      prev.texture.dispose();
    }
    this.host.onLiveCaptureActive?.();
  }

  /** Clear a mapping's live stream, dispose its video/texture, and re-sync back to its recorded/unlinked fallback. */
  clearLiveStream(mappingId: string): boolean {
    const prev = this.liveStreams.get(mappingId);
    if (!prev) return false;
    this.liveStreams.delete(mappingId);
    if (prev.onError) prev.video.removeEventListener('error', prev.onError);
    prev.video.pause();
    prev.video.srcObject = null;
    prev.texture.dispose();
    const current = [...this.entries.values()].map((e) => e.mapping);
    if (current.length) this.sync(current);
    return true;
  }

  clearAllLiveStreams(): boolean {
    if (this.liveStreams.size === 0) return false;
    for (const [id, prev] of [...this.liveStreams]) {
      this.liveStreams.delete(id);
      if (prev.onError) prev.video.removeEventListener('error', prev.onError);
      prev.video.pause();
      prev.video.srcObject = null;
      prev.texture.dispose();
    }
    const current = [...this.entries.values()].map((e) => e.mapping);
    if (current.length) this.sync(current);
    return true;
  }

  /** Bind a live `MediaStream` directly (helper kept for lightweight tests and non-gesture bindings). */
  bindLiveStream(mappingId: string, stream: MediaStream | null): void {
    if (!stream) {
      this.clearLiveStream(mappingId);
      return;
    }
    if (typeof document !== 'undefined') {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      void video.play().catch(() => {});
      const texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      this.commitLiveStream(mappingId, stream, video, texture);
    }
  }

  diagnostics(): AvMappingDiagnostic[] {
    return [...this.entries.values()].map((e) => ({
      id: e.mapping.id,
      label: e.mapping.label,
      sourceKind: e.sourceKind,
      mediaName: e.mapping.source?.mediaName ?? null,
      receiverWallIds: [...e.receiverWallIds],
      playing: e.videoEl ? !e.videoEl.paused : e.playing,
      currentTime: e.videoEl?.currentTime ?? e.offsetSeconds,
      sharedTextureUuid: e.texture.uuid,
      blackedOut: this.masterLevel <= 0,
    }));
  }

  private releaseEntry(mappingId: string, dropLive = false): void {
    const entry = this.entries.get(mappingId);
    if (!entry) return;
    this.entries.delete(mappingId);
    if (dropLive) {
      const live = this.liveStreams.get(mappingId);
      if (live) {
        // Remove live binding on deleted mapping so Undo can never silently resurrect a live stream.
        this.liveStreams.delete(mappingId);
        if (live.onError) live.video.removeEventListener('error', live.onError);
        live.video.pause();
        live.video.srcObject = null;
        live.texture.dispose();
      }
    }
    if (entry.sourceKind !== 'live') {
      if (entry.videoEl) {
        entry.videoEl.onloadedmetadata = entry.videoEl.onerror = null;
        entry.videoEl.pause();
        entry.videoEl.removeAttribute('src');
        entry.videoEl.load();
      }
      entry.texture.dispose();
    }
  }

  dispose(): void {
    this.detachAllReceivers();
    for (const id of [...this.entries.keys()]) {
      this.releaseEntry(id);
    }
    for (const [, live] of this.liveStreams) {
      if (live.onError) live.video.removeEventListener('error', live.onError);
      live.video.pause();
      live.video.srcObject = null;
      live.texture.dispose();
    }
    this.liveStreams.clear();
    this.maskBlackTex?.dispose();
    this.maskBlackTex = null;
    this.liveCaptureMasked = false;
  }
}

/**
 * Evaluate soft-edge projector blend gain `[0, 1]` at normalized raster UV `(u, v)`.
 */
export function evaluateBlendEdgeGain(u: number, v: number, blend?: AvBlendEdge): number {
  if (!blend) return 1;
  const gamma = blend.gamma ?? 2.2;
  const ramp = (t: number, width: number) => {
    if (width <= 1e-6 || t >= width) return 1;
    if (t <= 0) return 0;
    const x = t / width;
    // Smooth cosine feather raised to 1/gamma for perceptually linear projector blending
    const s = 0.5 - 0.5 * Math.cos(Math.PI * x);
    return Math.pow(Math.max(0, Math.min(1, s)), 1 / gamma);
  };
  let gain = 1;
  if (blend.left) gain *= ramp(u, blend.left);
  if (blend.right) gain *= ramp(1 - u, blend.right);
  if (blend.bottom) gain *= ramp(v, blend.bottom);
  if (blend.top) gain *= ramp(1 - v, blend.top);
  return gain;
}

const WARP_GRID_STEPS = 8;
const MAX_WARP_PLANS = 16;

interface WarpPlan {
  polyPx: Array<[number, number]>;
  forward: ReturnType<typeof computeQuadHomography>;
  inverse: ReturnType<typeof invertMat3>;
  /** Per triangle: affine a,b,c,d,e,f followed by destination x0,y0,x1,y1,x2,y2. */
  triangles: Float64Array;
  triangleCount: number;
}

const warpPlans = new Map<string, WarpPlan>();

function isUnitQuad(corners: AvUvQuad): boolean {
  for (let i = 0; i < 4; i++) {
    if (Math.abs(corners[i][0] - UNIT_UV_QUAD[i][0]) > 1e-9 || Math.abs(corners[i][1] - UNIT_UV_QUAD[i][1]) > 1e-9) return false;
  }
  return true;
}

/** Warp coefficients depend only on corners and canvas/source dimensions, so frames reuse them. */
function getWarpPlan(corners: AvUvQuad, width: number, height: number, srcW: number, srcH: number): WarpPlan {
  const key = `${corners.map((c) => `${c[0]},${c[1]}`).join('|')}#${width}x${height}#${srcW}x${srcH}`;
  const cached = warpPlans.get(key);
  if (cached) return cached;
  const forward = computeQuadHomography(UNIT_UV_QUAD, corners, true);
  const inverse = invertMat3(forward);
  const toPx = (u: number, v: number): [number, number] => [u * width, (1 - v) * height];
  const polyPx = corners.map(([u, v]) => toPx(u, v));
  const triangles = new Float64Array(WARP_GRID_STEPS * WARP_GRID_STEPS * 2 * 12);
  let triangleCount = 0;
  const push = (s0: [number, number], s1: [number, number], s2: [number, number],
    d0: [number, number], d1: [number, number], d2: [number, number]) => {
    const affine = triangleAffine(s0, s1, s2, d0, d1, d2);
    if (!affine) return;
    const base = triangleCount++ * 12;
    triangles.set(affine, base);
    triangles.set([d0[0], d0[1], d1[0], d1[1], d2[0], d2[1]], base + 6);
  };
  for (let iy = 0; iy < WARP_GRID_STEPS; iy++) {
    const v0 = iy / WARP_GRID_STEPS;
    const v1 = (iy + 1) / WARP_GRID_STEPS;
    for (let ix = 0; ix < WARP_GRID_STEPS; ix++) {
      const u0 = ix / WARP_GRID_STEPS;
      const u1 = (ix + 1) / WARP_GRID_STEPS;
      const p00 = applyHomography(forward, u0, v0);
      const p10 = applyHomography(forward, u1, v0);
      const p11 = applyHomography(forward, u1, v1);
      const p01 = applyHomography(forward, u0, v1);
      if (!p00 || !p10 || !p11 || !p01) continue;
      const d00 = toPx(p00[0], p00[1]);
      const d10 = toPx(p10[0], p10[1]);
      const d11 = toPx(p11[0], p11[1]);
      const d01 = toPx(p01[0], p01[1]);
      // Source canvas coords (top-down: v=1 is y=0, v=0 is y=srcH)
      const s00: [number, number] = [u0 * srcW, (1 - v0) * srcH];
      const s10: [number, number] = [u1 * srcW, (1 - v0) * srcH];
      const s11: [number, number] = [u1 * srcW, (1 - v1) * srcH];
      const s01: [number, number] = [u0 * srcW, (1 - v1) * srcH];
      push(s00, s10, s11, d00, d10, d11);
      push(s00, s11, s01, d00, d11, d01);
    }
  }
  const plan: WarpPlan = { polyPx, forward, inverse, triangles, triangleCount };
  if (warpPlans.size >= MAX_WARP_PLANS) warpPlans.clear();
  warpPlans.set(key, plan);
  return plan;
}

/**
 * Render the full-screen mapped projector output onto a 2D `<canvas>` using the shared homography
 * solver, projector `outputCorners` keystone, `blendEdge` soft-edge ramp, and immediate blackout.
 * Uses zero extra WebGL render targets (safe alongside XR and low-memory GPUs).
 *
 * Every `save()` is paired with a `restore()` in `finally`. If a draw throws, the whole canvas is
 * painted black from a clean state before the error propagates, so a failed frame never leaves a
 * half-clipped image or leaks canvas state into the next frame.
 */
export function renderMappedProjectorOutput(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: {
    source: CanvasImageSource | null;
    projector?: AvProjector;
    mapping?: AvVideoMapping;
    masterLevel: number;
    showGrid?: boolean;
  },
): void {
  ctx.save();
  try {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    if (options.masterLevel <= 0) return;

    const corners: AvUvQuad = options.projector?.outputCorners ?? UNIT_UV_QUAD;
    const src = options.source ?? createMappingTestCardCanvas(options.mapping?.label ?? options.projector?.label ?? 'OUTPUT');
    const srcW = (src as HTMLVideoElement).videoWidth || (src as HTMLImageElement).naturalWidth || (src as HTMLCanvasElement).width || 1024;
    const srcH = (src as HTMLVideoElement).videoHeight || (src as HTMLImageElement).naturalHeight || (src as HTMLCanvasElement).height || 576;
    const alpha = Math.max(0, Math.min(1, options.masterLevel));
    const identity = isUnitQuad(corners);
    const plan = identity ? null : getWarpPlan(corners, width, height, srcW, srcH);

    ctx.save();
    try {
      ctx.globalAlpha = alpha;
      if (!plan) {
        // Identity keystone: one scaled blit instead of 128 triangle draws.
        ctx.drawImage(src, 0, 0, width, height);
      } else {
        ctx.beginPath();
        ctx.moveTo(plan.polyPx[0][0], plan.polyPx[0][1]);
        ctx.lineTo(plan.polyPx[1][0], plan.polyPx[1][1]);
        ctx.lineTo(plan.polyPx[2][0], plan.polyPx[2][1]);
        ctx.lineTo(plan.polyPx[3][0], plan.polyPx[3][1]);
        ctx.closePath();
        ctx.clip();
        for (let i = 0; i < plan.triangleCount; i++) drawWarpedTriangle(ctx, src, plan.triangles, i * 12);
      }
    } finally {
      ctx.restore();
    }

    // Apply soft-edge blend masks (destination-in alpha ramps on left/right/top/bottom)
    const blend = options.projector?.blendEdge;
    if (blend && (blend.left || blend.right || blend.top || blend.bottom)) {
      const drawEdgeShade = (x0: number, y0: number, x1: number, y1: number, rx: number, ry: number, rw: number, rh: number) => {
        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        const stops = 8;
        for (let i = 0; i <= stops; i++) {
          const f = i / stops;
          const g = evaluateBlendEdgeGain(f, 0.5, { left: 1, gamma: blend.gamma });
          grad.addColorStop(f, `rgba(0, 0, 0, ${(1 - g).toFixed(4)})`);
        }
        ctx.fillStyle = grad;
        ctx.fillRect(rx, ry, rw, rh);
      };
      if (blend.left) drawEdgeShade(0, 0, blend.left * width, 0, 0, 0, blend.left * width, height);
      if (blend.right) drawEdgeShade(width, 0, (1 - blend.right) * width, 0, (1 - blend.right) * width, 0, blend.right * width, height);
      if (blend.top) drawEdgeShade(0, 0, 0, blend.top * height, 0, 0, width, blend.top * height);
      if (blend.bottom) drawEdgeShade(0, height, 0, (1 - blend.bottom) * height, 0, (1 - blend.bottom) * height, width, blend.bottom * height);
    }

    // Optional calibration keystone outline + inverse-homography verification crosshair
    if (options.showGrid) {
      const { polyPx, forward, inverse } = plan ?? getWarpPlan(corners, width, height, srcW, srcH);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(polyPx[0][0], polyPx[0][1]);
      ctx.lineTo(polyPx[1][0], polyPx[1][1]);
      ctx.lineTo(polyPx[2][0], polyPx[2][1]);
      ctx.lineTo(polyPx[3][0], polyPx[3][1]);
      ctx.closePath();
      ctx.stroke();

      // Verify center point round-trips cleanly through inverse homography
      const center = applyHomography(forward, 0.5, 0.5);
      if (center && applyHomography(inverse, center[0], center[1])) {
        const cx = center[0] * width;
        const cy = (1 - center[1]) * height;
        ctx.strokeStyle = '#facc15';
        ctx.beginPath();
        ctx.moveTo(cx - 14, cy); ctx.lineTo(cx + 14, cy);
        ctx.moveTo(cx, cy - 14); ctx.lineTo(cx, cy + 14);
        ctx.stroke();
      }
    }
  } catch (error) {
    // Inner scopes are already unwound, so this fill covers the full canvas with no inherited clip or transform.
    try {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
    } catch { /* the original error is the one worth reporting */ }
    throw error;
  } finally {
    ctx.restore();
  }
}

/**
 * Redraw gate for the static output preview: video and other moving sources always redraw, while a
 * static source (test card, still image) redraws only when one of its inputs changed.
 */
export function createPreviewRedrawGate(): (isStatic: boolean, ...inputs: readonly unknown[]) => boolean {
  let last: readonly unknown[] | null = null;
  return (isStatic, ...inputs) => {
    if (!isStatic) {
      last = null;
      return true;
    }
    if (last && last.length === inputs.length && inputs.every((value, i) => Object.is(value, last![i]))) return false;
    last = inputs;
    return true;
  };
}

/** Affine matrix mapping source triangle `s` onto destination triangle `d`, or null for a degenerate source. */
function triangleAffine(
  s0: [number, number], s1: [number, number], s2: [number, number],
  d0: [number, number], d1: [number, number], d2: [number, number],
): [number, number, number, number, number, number] | null {
  const denom = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(denom) < 1e-6) return null;
  const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / denom;
  const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / denom;
  const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / denom;
  const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / denom;
  const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / denom;
  const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / denom;
  return [a, b, c, d, e, f];
}

function drawWarpedTriangle(ctx: CanvasRenderingContext2D, img: CanvasImageSource, t: Float64Array, o: number): void {
  ctx.save();
  try {
    ctx.beginPath();
    ctx.moveTo(t[o + 6], t[o + 7]);
    ctx.lineTo(t[o + 8], t[o + 9]);
    ctx.lineTo(t[o + 10], t[o + 11]);
    ctx.closePath();
    ctx.clip();
    ctx.transform(t[o], t[o + 1], t[o + 2], t[o + 3], t[o + 4], t[o + 5]);
    ctx.drawImage(img, 0, 0);
  } finally {
    ctx.restore();
  }
}
