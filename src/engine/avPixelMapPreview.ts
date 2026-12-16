/**
 * Wave O (Sprint 65 / Card A4): Bounded <= 15 Hz offscreen Canvas2D pixel-map preview sampler
 * and 2D grid renderer.
 *
 * - Samples ONLY the currently selected, visible pixel map at up to `PIXEL_MAP_MAX_PREVIEW_HZ` (15 Hz).
 * - Uses a tiny offscreen `<= 64×64` Canvas2D with `{ willReadFrequently: true }`.
 * - ZERO WebGL `readPixels`, ZERO WebGL render targets, ZERO imports to/from `src/dmx/*`.
 * - Missing, unlinked, unloaded, disabled, blackout, or tainted sources render strictly dark `(0, 0, 0)`.
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 */

import type { AvPixelMap } from '../types/avTypes';
import {
  AV_PIXEL_MAP_SENTINEL,
  createAsymmetricPixelTestRgba,
  PIXEL_MAP_MAX_PREVIEW_HZ,
  PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS,
  resolvePixelMapAddresses,
  samplePixelMapFromRgba,
  type PixelMapAddressLayout,
  type PixelMapSampleFrame,
  type PixelMapSourceStatus,
} from '../data/avPixelMap';

export const AV_PIXEL_MAP_PREVIEW_SENTINEL = AV_PIXEL_MAP_SENTINEL;

export interface PixelMapLiveSource {
  readonly source: CanvasImageSource;
  readonly kind: 'video' | 'image' | 'live';
}

export interface PixelMapSampleRequest {
  readonly map: AvPixelMap;
  /** Returns true if `mappingId` still exists in `stage.av.videoMappings`. */
  readonly hasMapping?: (mappingId: string) => boolean;
  /** Returns strictly real decoded `video` / `image` / `live` source, or `null` for missing/slate/test-card. */
  readonly getLiveSampleSource?: (mappingId: string) => PixelMapLiveSource | null;
  readonly masterLevel: number;
  readonly blackout: boolean;
  readonly nowMs?: number;
  /** Bypass the 15 Hz throttle once (e.g. immediately after user edits map config or toggles blackout). */
  readonly force?: boolean;
}

export interface PixelMapSamplerStats {
  readonly sampleCount: number;
  readonly lastSampleAtMs: number;
  readonly maxHz: number;
  readonly minIntervalMs: number;
}

function getSourceDimensions(source: CanvasImageSource): { width: number; height: number } {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    if (!source.complete) return { width: 0, height: 0 };
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return { width: source.width, height: source.height };
  }
  const anySrc = source as { videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
  const w = anySrc.videoWidth ?? anySrc.naturalWidth ?? anySrc.width ?? 0;
  const h = anySrc.videoHeight ?? anySrc.naturalHeight ?? anySrc.height ?? 0;
  return { width: Number.isFinite(w) ? w : 0, height: Number.isFinite(h) ? h : 0 };
}

function layoutCacheKey(map: AvPixelMap): string {
  return [
    map.cols,
    map.rows,
    map.colorOrder,
    map.orientation,
    map.serpentine ? 1 : 0,
    map.fixtureFootprint.channels,
    map.fixtureFootprint.colorOffset,
    map.fixtureFootprint.dimmerOffset ?? 'none',
    map.startUniverse,
    map.startChannel,
    map.universeBoundaryRule,
  ].join('|');
}

export class AvPixelMapPreviewSampler {
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;
  private cachedTestRgba: Uint8ClampedArray | null = null;
  private cachedLayoutKey = '';
  private cachedLayout: PixelMapAddressLayout | null = null;
  private lastSampleAtMs = -Infinity;
  private lastFrame: PixelMapSampleFrame | null = null;
  private sampleCount = 0;

  private ensureLayout(map: AvPixelMap): PixelMapAddressLayout {
    const key = layoutCacheKey(map);
    if (this.cachedLayout && this.cachedLayoutKey === key) {
      return this.cachedLayout;
    }
    this.cachedLayoutKey = key;
    this.cachedLayout = resolvePixelMapAddresses(map);
    return this.cachedLayout;
  }

  private ensureTestRgba(): Uint8ClampedArray {
    if (!this.cachedTestRgba) {
      this.cachedTestRgba = createAsymmetricPixelTestRgba(64, 64);
    }
    return this.cachedTestRgba;
  }

  private ensureScratchCanvas(width: number, height: number): CanvasRenderingContext2D | null {
    if (typeof document === 'undefined') return null;
    const w = Math.max(1, Math.min(64, width));
    const h = Math.max(1, Math.min(64, height));
    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
      this.scratchCanvas.width = w;
      this.scratchCanvas.height = h;
      this.scratchCtx = this.scratchCanvas.getContext('2d', { willReadFrequently: true });
    } else if (this.scratchCanvas.width !== w || this.scratchCanvas.height !== h) {
      this.scratchCanvas.width = w;
      this.scratchCanvas.height = h;
    }
    return this.scratchCtx;
  }

  /** Returns true when enough time has elapsed under the `<= 15 Hz` preview budget. */
  shouldSample(nowMs: number): boolean {
    return nowMs - this.lastSampleAtMs >= PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS;
  }

  /**
   * Sample the selected pixel map into strictly private DMX preview buffers.
   * Respects the `<= 15 Hz` preview budget unless `force: true` is passed.
   */
  sample(req: PixelMapSampleRequest): PixelMapSampleFrame {
    const nowMs = req.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (!req.force && this.lastFrame && !this.shouldSample(nowMs)) {
      return this.lastFrame;
    }

    this.lastSampleAtMs = nowMs;
    this.sampleCount += 1;

    const { map, masterLevel, blackout } = req;
    const layout = this.ensureLayout(map);

    if (map.enabled === false) {
      const frame = samplePixelMapFromRgba(map, null, 0, 0, {
        layout,
        masterLevel,
        blackout: false,
        sourceStatus: 'disabled',
      });
      this.lastFrame = frame;
      return frame;
    }

    if (blackout) {
      const frame = samplePixelMapFromRgba(map, null, 0, 0, {
        layout,
        masterLevel: 0,
        blackout: true,
        sourceStatus: 'blackout',
      });
      this.lastFrame = frame;
      return frame;
    }

    if (map.source.kind === 'test-pattern') {
      const testRgba = this.ensureTestRgba();
      const frame = samplePixelMapFromRgba(map, testRgba, 64, 64, {
        layout,
        masterLevel,
        blackout: false,
        sourceStatus: 'test-pattern',
      });
      this.lastFrame = frame;
      return frame;
    }

    // `source.kind === 'mapping'`
    const mappingId = map.source.mappingId;
    if (!mappingId || (req.hasMapping && !req.hasMapping(mappingId))) {
      const frame = samplePixelMapFromRgba(map, null, 0, 0, {
        layout,
        masterLevel,
        blackout: false,
        sourceStatus: 'missing-mapping',
      });
      this.lastFrame = frame;
      return frame;
    }

    const liveSource = req.getLiveSampleSource?.(mappingId) ?? null;
    if (!liveSource) {
      const frame = samplePixelMapFromRgba(map, null, 0, 0, {
        layout,
        masterLevel,
        blackout: false,
        sourceStatus: 'missing-media',
      });
      this.lastFrame = frame;
      return frame;
    }

    const { width: natW, height: natH } = getSourceDimensions(liveSource.source);
    if (natW <= 0 || natH <= 0) {
      const frame = samplePixelMapFromRgba(map, null, 0, 0, {
        layout,
        masterLevel,
        blackout: false,
        sourceStatus: 'missing-media',
      });
      this.lastFrame = frame;
      return frame;
    }

    const ctx = this.ensureScratchCanvas(map.cols, map.rows);
    if (!ctx) {
      const frame = samplePixelMapFromRgba(map, null, 0, 0, {
        layout,
        masterLevel,
        blackout: false,
        sourceStatus: 'missing-media',
      });
      this.lastFrame = frame;
      return frame;
    }

    const crop = map.crop;
    const sx = crop ? crop.u0 * natW : 0;
    // StageForge UV origin is bottom-left (`v=1` top, `v=0` bottom).
    const sy = crop ? (1 - crop.v1) * natH : 0;
    const sw = crop ? Math.max(1e-4, (crop.u1 - crop.u0) * natW) : natW;
    const sh = crop ? Math.max(1e-4, (crop.v1 - crop.v0) * natH) : natH;

    let rgba: Uint8ClampedArray | null = null;
    let status: PixelMapSourceStatus =
      liveSource.kind === 'live'
        ? 'mapping-live'
        : liveSource.kind === 'video'
          ? 'mapping-video'
          : 'mapping-image';

    try {
      ctx.clearRect(0, 0, map.cols, map.rows);
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(liveSource.source, sx, sy, sw, sh, 0, 0, map.cols, map.rows);
      rgba = ctx.getImageData(0, 0, map.cols, map.rows).data;
    } catch {
      // Cross-origin tainted canvas or detached media source -> render strictly dark (0,0,0).
      rgba = null;
      status = 'tainted';
    }

    const frame = samplePixelMapFromRgba(map, rgba, map.cols, map.rows, {
      layout,
      masterLevel,
      blackout: false,
      skipCrop: true,
      sourceStatus: status,
    });
    this.lastFrame = frame;
    return frame;
  }

  getStats(): PixelMapSamplerStats {
    return {
      sampleCount: this.sampleCount,
      lastSampleAtMs: this.lastSampleAtMs,
      maxHz: PIXEL_MAP_MAX_PREVIEW_HZ,
      minIntervalMs: PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS,
    };
  }

  resetBudget(): void {
    this.lastSampleAtMs = -Infinity;
    this.lastFrame = null;
  }

  dispose(): void {
    if (this.scratchCanvas) {
      this.scratchCanvas.width = 0;
      this.scratchCanvas.height = 0;
      this.scratchCanvas = null;
    }
    this.scratchCtx = null;
    this.cachedTestRgba = null;
    this.cachedLayout = null;
    this.cachedLayoutKey = '';
    this.lastFrame = null;
    this.lastSampleAtMs = -Infinity;
  }
}

/**
 * Draw the sampled 2D fixture pixel grid (audience view: left-to-right, top-to-bottom)
 * onto a visible Canvas2D, annotating pixel index & universe when cells are large enough.
 */
export function renderPixelMapGridCanvas(
  canvas: HTMLCanvasElement,
  frame: PixelMapSampleFrame,
  showLabels = true,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { cols, rows } = frame.layout;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, w, h);

  if (cols <= 0 || rows <= 0) return;

  const pad = 4;
  const availW = Math.max(1, w - pad * 2);
  const availH = Math.max(1, h - pad * 2);
  const cellW = availW / cols;
  const cellH = availH / rows;
  const gap = Math.min(2, Math.max(0, Math.min(cellW, cellH) * 0.08));

  // Build quick lookup from `(row * cols + col)` -> pixel metadata for labels
  const byCell = showLabels && cellW >= 26 && cellH >= 18
    ? new Map<number, { index: number; startU: number; endU: number }>()
    : null;
  if (byCell) {
    for (const px of frame.layout.pixels) {
      byCell.set(px.row * cols + px.col, {
        index: px.index,
        startU: px.startUniverse,
        endU: px.endUniverse,
      });
    }
  }

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const off = (row * cols + col) * 3;
      const r = frame.previewRgb[off] ?? 0;
      const g = frame.previewRgb[off + 1] ?? 0;
      const b = frame.previewRgb[off + 2] ?? 0;
      const x = pad + col * cellW + gap * 0.5;
      const y = pad + row * cellH + gap * 0.5;
      const cw = Math.max(1, cellW - gap);
      const ch = Math.max(1, cellH - gap);

      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(x, y, cw, ch);

      if (cw >= 6 && ch >= 6) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, cw - 1), Math.max(0, ch - 1));
      }

      if (byCell) {
        const meta = byCell.get(row * cols + col);
        if (meta) {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          ctx.fillStyle = lum > 135 ? '#0b0e14' : '#f8fafc';
          ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const uLabel = meta.startU === meta.endU ? `U${meta.startU}` : `U${meta.startU}/${meta.endU}`;
          if (ch >= 28) {
            ctx.fillText(`p${meta.index}`, x + cw * 0.5, y + ch * 0.36);
            ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillText(uLabel, x + cw * 0.5, y + ch * 0.72);
          } else {
            ctx.fillText(`p${meta.index}`, x + cw * 0.5, y + ch * 0.52);
          }
        }
      }
    }
  }
}
