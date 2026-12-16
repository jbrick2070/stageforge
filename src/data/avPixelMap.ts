/**
 * Wave O (Sprint 65 / Card A4): Pure lazy pixel-map addressing, RGBA sampling,
 * asymmetric two-color test-pattern generator, and DMX patch overlap diagnostics.
 *
 * Strictly preview-only: writes ONLY to private 512-byte preview `Uint8Array` buffers
 * and NEVER imports or touches `src/dmx/*` physical output modules. Physical DMX wire
 * transmission remains gated on P7 and verified personality approval.
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 */

import type { RigConfig } from '../types/show';
import type {
  AvPixelColorOrder,
  AvPixelMap,
  AvPixelOrientation,
  AvPixelUniverseBoundaryRule,
} from '../types/avTypes';
import { buildDmxPatch } from './dmxPatch';
import { computePixelMapExtent, pixelColorOrderWidth } from './avStageValidate';

export const AV_PIXEL_MAP_SENTINEL = 'stageforge.av.pixelMap.v1';

/** Bounded pixel-map preview update rate (Opus Wave O §3 budget). */
export const PIXEL_MAP_MAX_PREVIEW_HZ = 15;
export const PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS = Math.ceil(1000 / PIXEL_MAP_MAX_PREVIEW_HZ);

export const PIXEL_MAP_WIRE_GATE_NOTICE =
  'Preview only — physical DMX wire transmission remains gated on P7 and verified personality approval.';

/**
 * Asymmetric two-color verification palette.
 * Both colors have three distinct channel intensities (R ≠ G ≠ B, min = 20) so every color order
 * (`RGB`, `GRB`, `BGR`, `RGBW`, `GRBW`) produces unmistakably distinct DMX bytes.
 */
export const ASYMMETRIC_TEST_COLOR_A: readonly [number, number, number] = [240, 60, 20];
export const ASYMMETRIC_TEST_COLOR_B: readonly [number, number, number] = [20, 180, 255];

export type PixelChannelRole = 'R' | 'G' | 'B' | 'W' | 'D' | 'unused';

export interface PixelChannelSlot {
  readonly universe: number;
  readonly channel: number;
  readonly offset: number;
  readonly role: PixelChannelRole;
}

export interface PixelMapCellAddress {
  readonly index: number;
  readonly col: number;
  readonly row: number;
  readonly line: number;
  readonly step: number;
  readonly startUniverse: number;
  readonly startChannel: number;
  readonly endUniverse: number;
  readonly endChannel: number;
  readonly slots: readonly PixelChannelSlot[];
}

export interface PixelMapAddressLayout {
  readonly ok: boolean;
  readonly pixelCount: number;
  readonly cols: number;
  readonly rows: number;
  readonly universes: readonly number[];
  readonly startUniverse: number;
  readonly startChannel: number;
  readonly endUniverse: number;
  readonly endChannel: number;
  readonly pixels: readonly PixelMapCellAddress[];
  readonly reason?: string;
}

export type PixelMapSourceStatus =
  | 'test-pattern'
  | 'mapping-live'
  | 'mapping-video'
  | 'mapping-image'
  | 'missing-mapping'
  | 'missing-media'
  | 'tainted'
  | 'disabled'
  | 'blackout';

export interface SampledPixelChannelValue {
  readonly universe: number;
  readonly channel: number;
  readonly role: PixelChannelRole;
  readonly value: number;
}

export interface SampledPixelInfo {
  readonly index: number;
  readonly col: number;
  readonly row: number;
  readonly rgb: readonly [number, number, number];
  readonly values: readonly SampledPixelChannelValue[];
}

export interface PixelMapSampleFrame {
  readonly layout: PixelMapAddressLayout;
  /** Strictly private 512-byte preview buffers keyed by 1-based P2 logical universe (`1..16`). */
  readonly universes: ReadonlyMap<number, Uint8Array>;
  /** Audience-view `cols × rows × 3` RGB preview bytes (`(row * cols + col) * 3`), zeroed when dark/blackout. */
  readonly previewRgb: Uint8ClampedArray;
  readonly pixelBytes: readonly SampledPixelInfo[];
  readonly isDark: boolean;
  readonly sourceStatus: PixelMapSourceStatus;
  readonly blackout: boolean;
  readonly masterLevel: number;
}

export interface PixelMapOverlapWarning {
  readonly kind: 'pixel-map-overlap' | 'fixture-patch-overlap';
  readonly mapId: string;
  readonly mapLabel: string;
  readonly otherId: string;
  readonly otherLabel: string;
  readonly universe: number;
  readonly startChannel: number;
  readonly endChannel: number;
  readonly channelCount: number;
  readonly message: string;
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(255, Math.round(v)));
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function buildFootprintRoles(
  colorOrder: AvPixelColorOrder,
  channels: number,
  colorOffset: number,
  dimmerOffset?: number,
): PixelChannelRole[] {
  const roles: PixelChannelRole[] = new Array<PixelChannelRole>(channels).fill('unused');
  const chars = colorOrder.split('') as PixelChannelRole[];
  for (let i = 0; i < chars.length; i++) {
    const idx = colorOffset + i;
    if (idx >= 0 && idx < channels) {
      roles[idx] = chars[i];
    }
  }
  if (dimmerOffset !== undefined && dimmerOffset >= 0 && dimmerOffset < channels) {
    roles[dimmerOffset] = 'D';
  }
  return roles;
}

/**
 * Resolve exact per-pixel audience coordinates `(col, row)` and per-channel DMX slots
 * across P2 logical universes (`U1..U16`, `512 ch/U`), matching `computePixelMapExtent`.
 */
export function resolvePixelMapAddresses(
  map: Pick<
    AvPixelMap,
    | 'cols'
    | 'rows'
    | 'colorOrder'
    | 'orientation'
    | 'serpentine'
    | 'fixtureFootprint'
    | 'startUniverse'
    | 'startChannel'
    | 'universeBoundaryRule'
  >,
): PixelMapAddressLayout {
  const {
    cols,
    rows,
    colorOrder,
    orientation,
    serpentine,
    fixtureFootprint,
    startUniverse,
    startChannel,
    universeBoundaryRule,
  } = map;
  const footprint = fixtureFootprint.channels;
  const colorWidth = pixelColorOrderWidth(colorOrder);
  const pixelCount = cols * rows;

  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 1 ||
    rows < 1 ||
    !Number.isInteger(footprint) ||
    footprint < colorWidth ||
    !Number.isInteger(startUniverse) ||
    startUniverse < 1 ||
    startUniverse > 16 ||
    !Number.isInteger(startChannel) ||
    startChannel < 1 ||
    startChannel > 512
  ) {
    return {
      ok: false,
      pixelCount: Math.max(0, pixelCount),
      cols,
      rows,
      universes: [],
      startUniverse,
      startChannel,
      endUniverse: startUniverse,
      endChannel: startChannel,
      pixels: [],
      reason: 'invalid pixel-map grid, footprint, or start address',
    };
  }

  const extent = computePixelMapExtent(map);
  const roles = buildFootprintRoles(
    colorOrder,
    footprint,
    fixtureFootprint.colorOffset,
    fixtureFootprint.dimmerOffset,
  );

  const isColMajor = orientation.endsWith('-col');
  const startsRight = orientation.startsWith('tr') || orientation.startsWith('br');
  const startsBottom = orientation.startsWith('bl') || orientation.startsWith('br');
  const lineCount = isColMajor ? cols : rows;
  const pixelsPerLine = isColMajor ? rows : cols;

  const pixels: PixelMapCellAddress[] = [];
  const touchedUniverses = new Set<number>();

  let u = startUniverse;
  let ch = startChannel;
  let maxU = startUniverse;
  let index = 0;

  for (let line = 0; line < lineCount; line++) {
    if (universeBoundaryRule === 'new-universe-per-row' && line > 0) {
      u = maxU + 1;
      ch = 1;
    }
    const reverseStep = Boolean(serpentine) && line % 2 === 1;

    for (let step = 0; step < pixelsPerLine; step++) {
      let col: number;
      let row: number;
      if (!isColMajor) {
        row = startsBottom ? rows - 1 - line : line;
        const colBase = startsRight ? cols - 1 - step : step;
        col = reverseStep ? cols - 1 - colBase : colBase;
      } else {
        col = startsRight ? cols - 1 - line : line;
        const rowBase = startsBottom ? rows - 1 - step : step;
        row = reverseStep ? rows - 1 - rowBase : rowBase;
      }

      const slots: PixelChannelSlot[] = [];

      if (universeBoundaryRule === 'pack-contiguous') {
        const baseAbs = (startUniverse - 1) * 512 + (startChannel - 1) + index * footprint;
        for (let offset = 0; offset < footprint; offset++) {
          const abs = baseAbs + offset;
          const slotU = Math.floor(abs / 512) + 1;
          const slotCh = (abs % 512) + 1;
          slots.push({ universe: slotU, channel: slotCh, offset, role: roles[offset] });
          if (slotU >= 1 && slotU <= 16) touchedUniverses.add(slotU);
          if (slotU > maxU) maxU = slotU;
        }
      } else {
        // `no-split-pixel` and within-line addressing of `new-universe-per-row`
        if (ch + footprint - 1 > 512) {
          u += 1;
          ch = 1;
        }
        for (let offset = 0; offset < footprint; offset++) {
          slots.push({ universe: u, channel: ch + offset, offset, role: roles[offset] });
        }
        if (u >= 1 && u <= 16) touchedUniverses.add(u);
        if (u > maxU) maxU = u;
        ch += footprint;
        const moreInScope =
          universeBoundaryRule === 'no-split-pixel'
            ? index + 1 < pixelCount
            : step + 1 < pixelsPerLine;
        if (ch > 512 && moreInScope) {
          u += 1;
          ch = 1;
        }
      }

      const firstSlot = slots[0];
      const lastSlot = slots[slots.length - 1];
      pixels.push({
        index,
        col,
        row,
        line,
        step,
        startUniverse: firstSlot.universe,
        startChannel: firstSlot.channel,
        endUniverse: lastSlot.universe,
        endChannel: lastSlot.channel,
        slots,
      });
      index += 1;
    }
  }

  return {
    ok: extent.ok,
    pixelCount,
    cols,
    rows,
    universes: [...touchedUniverses].sort((a, b) => a - b),
    startUniverse: extent.startUniverse,
    startChannel: extent.startChannel,
    endUniverse: extent.endUniverse,
    endChannel: extent.endChannel,
    pixels,
    ...(extent.reason ? { reason: extent.reason } : {}),
  };
}

/**
 * Convert a single sampled RGB triple into per-role DMX bytes following Opus Wave O §1:
 * - `RGBW`/`GRBW`: `W = min(R, G, B)`, subtracted from `R, G, B`.
 * - With `dimmerOffset`: `D = round(255 * master)` with color channels unscaled.
 * - Without `dimmerOffset`: color channels scaled by `master`.
 * - Blackout sets EVERY byte (color + dimmer + unused) strictly to `0`.
 */
export function rgbToPixelChannelValues(
  r: number,
  g: number,
  b: number,
  colorOrder: AvPixelColorOrder,
  hasDimmer: boolean,
  masterLevel: number,
  blackout: boolean,
): Record<PixelChannelRole, number> {
  if (blackout) {
    return { R: 0, G: 0, B: 0, W: 0, D: 0, unused: 0 };
  }
  const m = clamp01(masterLevel);
  const rr = clampByte(r);
  const gg = clampByte(g);
  const bb = clampByte(b);

  let cr = rr;
  let cg = gg;
  let cb = bb;
  let cw = 0;
  if (colorOrder === 'RGBW' || colorOrder === 'GRBW') {
    cw = Math.min(rr, gg, bb);
    cr = rr - cw;
    cg = gg - cw;
    cb = bb - cw;
  }

  if (hasDimmer) {
    return {
      R: cr,
      G: cg,
      B: cb,
      W: cw,
      D: clampByte(255 * m),
      unused: 0,
    };
  }
  return {
    R: clampByte(cr * m),
    G: clampByte(cg * m),
    B: clampByte(cb * m),
    W: clampByte(cw * m),
    D: 0,
    unused: 0,
  };
}

/**
 * Deterministic asymmetric two-color RGBA test image.
 * Region A (`ASYMMETRIC_TEST_COLOR_A`) covers `(ny <= 0.5 && nx < 0.55) || (ny > 0.5 && nx < 0.30)`;
 * Region B (`ASYMMETRIC_TEST_COLOR_B`) covers the rest. Asymmetric across H-flip, V-flip, 180°,
 * and transpose so all 8 orientations, serpentine, and all 5 color orders are uniquely verifiable.
 */
export function createAsymmetricPixelTestRgba(width = 64, height = 64): Uint8ClampedArray {
  const w = Math.max(1, Math.min(256, Math.round(width)));
  const h = Math.max(1, Math.min(256, Math.round(height)));
  const out = new Uint8ClampedArray(w * h * 4);
  const [ar, ag, ab] = ASYMMETRIC_TEST_COLOR_A;
  const [br, bg, bb] = ASYMMETRIC_TEST_COLOR_B;
  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const isA = (ny <= 0.5 && nx < 0.55) || (ny > 0.5 && nx < 0.3);
      const off = (y * w + x) * 4;
      out[off] = isA ? ar : br;
      out[off + 1] = isA ? ag : bg;
      out[off + 2] = isA ? ab : bb;
      out[off + 3] = 255;
    }
  }
  return out;
}

/** Render the deterministic asymmetric two-color test pattern into a small 2D canvas for UI display. */
export function createAsymmetricPixelTestCanvas(width = 160, height = 96): HTMLCanvasElement {
  const w = Math.max(16, Math.min(512, Math.round(width)));
  const h = Math.max(16, Math.min(512, Math.round(height)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const [ar, ag, ab] = ASYMMETRIC_TEST_COLOR_A;
  const [br, bg, bb] = ASYMMETRIC_TEST_COLOR_B;
  ctx.fillStyle = `rgb(${br}, ${bg}, ${bb})`;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = `rgb(${ar}, ${ag}, ${ab})`;
  const halfH = Math.round(h * 0.5);
  ctx.fillRect(0, 0, Math.round(w * 0.55), halfH);
  ctx.fillRect(0, halfH, Math.round(w * 0.3), h - halfH);
  return canvas;
}

export interface SamplePixelMapOptions {
  masterLevel?: number;
  blackout?: boolean;
  layout?: PixelMapAddressLayout;
  /** Set true when the caller already cropped the RGBA buffer to `map.crop` (e.g. via Canvas2D `drawImage`). */
  skipCrop?: boolean;
  sourceStatus?: PixelMapSourceStatus;
}

/**
 * Pure deterministic RGBA -> private DMX universe sampler.
 * - Accepts raw top-down RGBA (`Uint8ClampedArray`) or `null` (renders strictly dark `0`).
 * - Applies `map.crop` in StageForge bottom-left UV coordinates (`v=1` top, `v=0` bottom) unless `skipCrop` is true.
 * - Writes ONLY into newly allocated private 512-byte preview buffers; never touches physical DMX output.
 */
export function samplePixelMapFromRgba(
  map: AvPixelMap,
  rgba: Uint8ClampedArray | null,
  srcWidth: number,
  srcHeight: number,
  options: SamplePixelMapOptions = {},
): PixelMapSampleFrame {
  const layout = options.layout ?? resolvePixelMapAddresses(map);
  const blackout = Boolean(options.blackout);
  const masterLevel = clamp01(options.masterLevel ?? 1);
  const enabled = map.enabled !== false;

  const universes = new Map<number, Uint8Array>();
  for (const u of layout.universes) {
    universes.set(u, new Uint8Array(512));
  }
  const previewRgb = new Uint8ClampedArray(Math.max(0, map.cols * map.rows * 3));

  const validSource =
    rgba !== null &&
    srcWidth > 0 &&
    srcHeight > 0 &&
    rgba.length >= srcWidth * srcHeight * 4;

  const isDark = !enabled || blackout || !validSource || !layout.ok;
  let sourceStatus: PixelMapSourceStatus;
  if (!enabled) {
    sourceStatus = 'disabled';
  } else if (blackout) {
    sourceStatus = 'blackout';
  } else if (options.sourceStatus) {
    sourceStatus = options.sourceStatus;
  } else if (!validSource) {
    sourceStatus = 'missing-media';
  } else {
    sourceStatus = map.source.kind === 'test-pattern' ? 'test-pattern' : 'mapping-image';
  }

  const hasDimmer = map.fixtureFootprint.dimmerOffset !== undefined;
  const crop = !options.skipCrop && map.crop ? map.crop : null;
  const u0 = crop ? crop.u0 : 0;
  const v0 = crop ? crop.v0 : 0;
  const du = crop ? crop.u1 - crop.u0 : 1;
  const dv = crop ? crop.v1 - crop.v0 : 1;

  const pixelBytes: SampledPixelInfo[] = [];

  for (const px of layout.pixels) {
    let r = 0;
    let g = 0;
    let b = 0;
    if (!isDark && rgba) {
      const gu = (px.col + 0.5) / map.cols;
      const gv = 1 - (px.row + 0.5) / map.rows; // v=1 top, v=0 bottom
      const srcU = u0 + gu * du;
      const srcV = v0 + gv * dv;
      const sx = Math.min(srcWidth - 1, Math.max(0, Math.floor(srcU * srcWidth)));
      const sy = Math.min(srcHeight - 1, Math.max(0, Math.floor((1 - srcV) * srcHeight)));
      const off = (sy * srcWidth + sx) * 4;
      r = rgba[off];
      g = rgba[off + 1];
      b = rgba[off + 2];
    }

    const chVals = isDark
      ? ({ R: 0, G: 0, B: 0, W: 0, D: 0, unused: 0 } as Record<PixelChannelRole, number>)
      : rgbToPixelChannelValues(r, g, b, map.colorOrder, hasDimmer, masterLevel, false);

    const previewScale = isDark ? 0 : masterLevel;
    const pOff = (px.row * map.cols + px.col) * 3;
    previewRgb[pOff] = clampByte(r * previewScale);
    previewRgb[pOff + 1] = clampByte(g * previewScale);
    previewRgb[pOff + 2] = clampByte(b * previewScale);

    const values: SampledPixelChannelValue[] = [];
    for (const slot of px.slots) {
      const val = chVals[slot.role];
      values.push({
        universe: slot.universe,
        channel: slot.channel,
        role: slot.role,
        value: val,
      });
      if (slot.universe >= 1 && slot.universe <= 16 && slot.channel >= 1 && slot.channel <= 512) {
        const buf = universes.get(slot.universe);
        if (buf) buf[slot.channel - 1] = val;
      }
    }

    pixelBytes.push({
      index: px.index,
      col: px.col,
      row: px.row,
      rgb: [previewRgb[pOff], previewRgb[pOff + 1], previewRgb[pOff + 2]],
      values,
    });
  }

  return {
    layout,
    universes,
    previewRgb,
    pixelBytes,
    isDark,
    sourceStatus,
    blackout,
    masterLevel,
  };
}

/**
 * Non-fatal overlap diagnostics comparing pixel maps against sibling pixel maps
 * and against the rig's patched DMX fixtures (`buildDmxPatch`).
 */
export function detectPixelMapOverlaps(
  pixelMaps: readonly AvPixelMap[] | undefined,
  rig?: RigConfig,
): PixelMapOverlapWarning[] {
  if (!pixelMaps?.length) return [];

  // Map universe -> channel (1..512) occupancy bitsets/sets per pixel map
  const mapChannels = pixelMaps.map((pm) => {
    const layout = resolvePixelMapAddresses(pm);
    const byUniverse = new Map<number, Set<number>>();
    if (pm.enabled !== false && layout.ok) {
      for (const px of layout.pixels) {
        for (const slot of px.slots) {
          if (slot.universe < 1 || slot.universe > 16) continue;
          let set = byUniverse.get(slot.universe);
          if (!set) {
            set = new Set<number>();
            byUniverse.set(slot.universe, set);
          }
          set.add(slot.channel);
        }
      }
    }
    return { pm, byUniverse };
  });

  const warnings: PixelMapOverlapWarning[] = [];

  // 1. Pairwise pixel-map overlaps
  for (let i = 0; i < mapChannels.length; i++) {
    for (let j = i + 1; j < mapChannels.length; j++) {
      const a = mapChannels[i];
      const b = mapChannels[j];
      for (const [u, aSet] of a.byUniverse) {
        const bSet = b.byUniverse.get(u);
        if (!bSet) continue;
        let minCh = 513;
        let maxCh = 0;
        let count = 0;
        for (const ch of aSet) {
          if (bSet.has(ch)) {
            if (ch < minCh) minCh = ch;
            if (ch > maxCh) maxCh = ch;
            count += 1;
          }
        }
        if (count > 0) {
          warnings.push({
            kind: 'pixel-map-overlap',
            mapId: a.pm.id,
            mapLabel: a.pm.label,
            otherId: b.pm.id,
            otherLabel: b.pm.label,
            universe: u,
            startChannel: minCh,
            endChannel: maxCh,
            channelCount: count,
            message: `Pixel map "${a.pm.label}" overlaps "${b.pm.label}" on U${u}:${minCh}–${maxCh} (${count} ch).`,
          });
        }
      }
    }
  }

  // 2. Fixture patch overlaps
  if (rig) {
    const patch = buildDmxPatch(rig);
    for (const entry of mapChannels) {
      if (entry.byUniverse.size === 0) continue;
      for (const unit of patch.units) {
        if (unit.overflow) continue;
        const set = entry.byUniverse.get(unit.universe);
        if (!set) continue;
        let minCh = 513;
        let maxCh = 0;
        let count = 0;
        for (let ch = unit.start; ch <= unit.end; ch++) {
          if (set.has(ch)) {
            if (ch < minCh) minCh = ch;
            if (ch > maxCh) maxCh = ch;
            count += 1;
          }
        }
        if (count > 0) {
          const otherLabel = unit.label || unit.fixtureId || `${unit.groupId} #${unit.ordinal + 1}`;
          warnings.push({
            kind: 'fixture-patch-overlap',
            mapId: entry.pm.id,
            mapLabel: entry.pm.label,
            otherId: unit.unitId,
            otherLabel,
            universe: unit.universe,
            startChannel: minCh,
            endChannel: maxCh,
            channelCount: count,
            message: `Pixel map "${entry.pm.label}" overlaps patched fixture "${otherLabel}" on U${unit.universe}:${minCh}–${maxCh} (${count} ch).`,
          });
        }
      }
    }
  }

  return warnings;
}

export function createDefaultPixelMap(
  id: string,
  existingCount: number,
  preset: 'default' | 'u2-u3-test' = 'default',
): AvPixelMap {
  if (preset === 'u2-u3-test') {
    return {
      id,
      label: `U2/U3 Test Map ${existingCount + 1}`,
      source: { kind: 'test-pattern' },
      cols: 4,
      rows: 2,
      colorOrder: 'RGB',
      orientation: 'tl-row',
      serpentine: false,
      fixtureFootprint: { channels: 3, colorOffset: 0 },
      startUniverse: 2,
      startChannel: 505,
      universeBoundaryRule: 'no-split-pixel',
      enabled: true,
    };
  }
  return {
    id,
    label: `Pixel Map ${existingCount + 1}`,
    source: { kind: 'test-pattern' },
    cols: 8,
    rows: 4,
    colorOrder: 'RGB',
    orientation: 'tl-row',
    serpentine: true,
    fixtureFootprint: { channels: 3, colorOffset: 0 },
    startUniverse: 3,
    startChannel: 1,
    universeBoundaryRule: 'no-split-pixel',
    enabled: true,
  };
}

export const PIXEL_COLOR_ORDER_OPTIONS: readonly AvPixelColorOrder[] = [
  'RGB',
  'GRB',
  'BGR',
  'RGBW',
  'GRBW',
];

export const PIXEL_ORIENTATION_OPTIONS: readonly { value: AvPixelOrientation; label: string }[] = [
  { value: 'tl-row', label: 'Top-Left · Row major' },
  { value: 'tr-row', label: 'Top-Right · Row major' },
  { value: 'bl-row', label: 'Bottom-Left · Row major' },
  { value: 'br-row', label: 'Bottom-Right · Row major' },
  { value: 'tl-col', label: 'Top-Left · Column major' },
  { value: 'tr-col', label: 'Top-Right · Column major' },
  { value: 'bl-col', label: 'Bottom-Left · Column major' },
  { value: 'br-col', label: 'Bottom-Right · Column major' },
];

export const PIXEL_BOUNDARY_RULE_OPTIONS: readonly { value: AvPixelUniverseBoundaryRule; label: string }[] = [
  { value: 'no-split-pixel', label: 'No split pixel (advance whole fixture to next U:1)' },
  { value: 'pack-contiguous', label: 'Pack contiguous (allow split across U boundary)' },
  { value: 'new-universe-per-row', label: 'New universe per wiring line' },
];
