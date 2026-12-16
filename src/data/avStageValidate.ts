/**
 * Pure lazy `stage.av` semantic validation, convex UV quad checks, and dangling-wall warnings.
 * Kept free of `cameraShotTypes` so `avProjectors` / `AvProjectorMappingEditor` never force
 * `cameraShotTypes` out of the deferred `showFile` chunk.
 */

import type { SchemaInvalidFn } from './cableBookValidate';
import {
  MAX_AV_PIXEL_FOOTPRINT_CHANNELS,
  MAX_AV_PIXEL_MAP_GRID_DIM,
  MAX_AV_PIXEL_MAP_PIXELS,
  MAX_AV_PIXEL_MAPS,
  type AvPixelColorOrder,
  type AvPixelMap,
  type AvUvQuad,
  type StageAvConfig,
} from '../types/avTypes';

export const AV_STAGE_VALIDATE_SENTINEL = 'stageforge.av.validate.v1';

const QUAD_CROSS_EPS = 1e-6;
const QUAD_MIN_AREA = 1e-4;
const CROP_MIN_SPAN = 1e-4;
const LIVE_LABEL_SCHEME_RE = /^\s*[a-zA-Z][a-zA-Z0-9+.-]*:/;
const LIVE_LABEL_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const LIVE_LABEL_HEX_RUN_RE = /[0-9a-fA-F]{32,}/;

/** Number of color channels required by a pixel-map `colorOrder`. */
export function pixelColorOrderWidth(order: AvPixelColorOrder): 3 | 4 {
  return order === 'RGBW' || order === 'GRBW' ? 4 : 3;
}

/** Validate an authored relinkable live-capture placeholder label (never stores device IDs, OS handles, or URLs). */
export function validateLivePlaceholderLabel(label: unknown): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof label !== 'string') return { ok: false, reason: 'must be a string' };
  const trimmed = label.trim();
  if (!trimmed || label.length > 80) {
    return { ok: false, reason: 'must be 1–80 non-blank characters' };
  }
  if (LIVE_LABEL_CONTROL_RE.test(label)) {
    return { ok: false, reason: 'must not contain control characters' };
  }
  if (LIVE_LABEL_SCHEME_RE.test(label)) {
    return { ok: false, reason: 'must not look like a URL or OS handle scheme' };
  }
  if (LIVE_LABEL_HEX_RUN_RE.test(label)) {
    return { ok: false, reason: 'must not contain a 32+ character hex device identifier' };
  }
  return { ok: true, value: trimmed };
}

export interface PixelMapExtentResult {
  readonly ok: boolean;
  readonly pixelCount: number;
  readonly startUniverse: number;
  readonly startChannel: number;
  readonly endUniverse: number;
  readonly endChannel: number;
  readonly reason?: string;
}

/**
 * Pure DMX addressing extent computation for a pixel map under P2 logical universes (`U1..U16`, `512 ch/U`).
 * - `no-split-pixel`: keeps the entire fixture footprint (`channels`) inside one universe.
 * - `pack-contiguous`: packs fixture channels contiguously across universe boundaries.
 * - `new-universe-per-row`: each wiring line (`rows` for `*-row`, `cols` for `*-col`) begins on channel 1
 *   of the next unused universe (line 0 starts at `startChannel`), with `no-split-pixel` within each line.
 */
export function computePixelMapExtent(map: Pick<
  AvPixelMap,
  'cols' | 'rows' | 'orientation' | 'fixtureFootprint' | 'startUniverse' | 'startChannel' | 'universeBoundaryRule'
>): PixelMapExtentResult {
  const { cols, rows, orientation, fixtureFootprint, startUniverse, startChannel, universeBoundaryRule } = map;
  const footprint = fixtureFootprint.channels;
  const pixelCount = cols * rows;
  const isColMajor = orientation.endsWith('-col');
  const lineCount = isColMajor ? cols : rows;
  const pixelsPerLine = isColMajor ? rows : cols;

  let u = startUniverse;
  let ch = startChannel;
  let maxU = startUniverse;
  let lastEndU = startUniverse;
  let lastEndCh = startChannel;

  if (universeBoundaryRule === 'pack-contiguous') {
    const startAbs = (startUniverse - 1) * 512 + (startChannel - 1);
    const totalChannels = pixelCount * footprint;
    const endAbs = startAbs + totalChannels - 1;
    lastEndU = Math.floor(endAbs / 512) + 1;
    lastEndCh = (endAbs % 512) + 1;
    maxU = lastEndU;
  } else if (universeBoundaryRule === 'no-split-pixel') {
    for (let i = 0; i < pixelCount; i++) {
      if (ch + footprint - 1 > 512) {
        u += 1;
        ch = 1;
      }
      lastEndU = u;
      lastEndCh = ch + footprint - 1;
      if (u > maxU) maxU = u;
      ch += footprint;
      if (ch > 512 && i + 1 < pixelCount) {
        u += 1;
        ch = 1;
      }
    }
  } else {
    // new-universe-per-row: each wiring line uses fresh universe(s); no-split-pixel within each line
    for (let line = 0; line < lineCount; line++) {
      if (line > 0) {
        u = maxU + 1;
        ch = 1;
      }
      for (let step = 0; step < pixelsPerLine; step++) {
        if (ch + footprint - 1 > 512) {
          u += 1;
          ch = 1;
        }
        lastEndU = u;
        lastEndCh = ch + footprint - 1;
        if (u > maxU) maxU = u;
        ch += footprint;
        if (ch > 512 && step + 1 < pixelsPerLine) {
          u += 1;
          ch = 1;
        }
      }
    }
  }

  if (maxU > 16 || (maxU === 16 && lastEndCh > 512)) {
    return {
      ok: false,
      pixelCount,
      startUniverse,
      startChannel,
      endUniverse: lastEndU,
      endChannel: lastEndCh,
      reason: `exceeds P2 16-universe limit (ends at U${lastEndU}:${lastEndCh})`,
    };
  }
  return {
    ok: true,
    pixelCount,
    startUniverse,
    startChannel,
    endUniverse: lastEndU,
    endChannel: lastEndCh,
  };
}

/**
 * Verify a 4-corner normalized UV quad (BL, BR, TR, TL) is strictly convex,
 * has consistent non-zero winding (either CCW or CW, rejecting bowties/collinear edges),
 * and spans at least `QUAD_MIN_AREA` in `[0, 1]^2`.
 */
export function validateConvexUvQuad(quad: AvUvQuad): { ok: true; area: number; winding: 1 | -1 } | { ok: false; reason: string } {
  if (!Array.isArray(quad) || quad.length !== 4) {
    return { ok: false, reason: 'must have exactly 4 corner points' };
  }
  for (let i = 0; i < 4; i++) {
    const pt = quad[i];
    if (!Array.isArray(pt) || pt.length !== 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      return { ok: false, reason: `corner ${i} must be a finite [u, v] pair` };
    }
    if (pt[0] < 0 || pt[0] > 1 || pt[1] < 0 || pt[1] > 1) {
      return { ok: false, reason: `corner ${i} must stay within [0, 1]` };
    }
  }
  let sign: 1 | -1 | 0 = 0;
  let twiceArea = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const e1x = b[0] - a[0];
    const e1y = b[1] - a[1];
    const e2x = c[0] - b[0];
    const e2y = c[1] - b[1];
    const cross = e1x * e2y - e1y * e2x;
    if (Math.abs(cross) <= QUAD_CROSS_EPS) {
      return { ok: false, reason: 'must be strictly convex with non-collinear corners' };
    }
    const curSign: 1 | -1 = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) {
      return { ok: false, reason: 'must be strictly convex without self-intersection or concave corners' };
    }
    twiceArea += a[0] * b[1] - b[0] * a[1];
  }
  const area = Math.abs(twiceArea) * 0.5;
  if (area < QUAD_MIN_AREA) {
    return { ok: false, reason: `must cover at least ${QUAD_MIN_AREA} normalized area` };
  }
  return { ok: true, area, winding: sign as 1 | -1 };
}

export function validateStageAvSchema(
  stage: { walls?: ReadonlyArray<{ id: string }>; av?: StageAvConfig } | undefined,
  invalid: SchemaInvalidFn,
): void {
  const av = stage?.av;
  if (!av) return;

  const wallIds = new Set<string>(['main-led']);
  for (const w of stage?.walls ?? []) {
    if (typeof w?.id === 'string') wallIds.add(w.id);
  }

  const mappingIds = new Set<string>();
  const receiverIds = new Set<string>();
  const claimedWallIds = new Set<string>();

  for (let i = 0; i < (av.videoMappings?.length ?? 0); i++) {
    const m = av.videoMappings![i];
    const mPath = `show.stage.av.videoMappings[${i}]`;
    if (typeof m.label !== 'string' || !m.label.trim()) {
      invalid(`${mPath}.label`, 'must be a non-empty string');
    }
    if (wallIds.has(m.id)) {
      invalid(`${mPath}.id`, 'must not collide with a stage wall ID');
    }
    if (mappingIds.has(m.id)) {
      invalid(`${mPath}.id`, 'duplicates another video mapping ID');
    }
    mappingIds.add(m.id);

    if (m.livePlaceholder !== undefined) {
      const lp = m.livePlaceholder;
      if (lp.kind !== 'camera' && lp.kind !== 'window') {
        invalid(`${mPath}.livePlaceholder.kind`, 'must be "camera" or "window"');
      }
      if (lp.label !== undefined) {
        const res = validateLivePlaceholderLabel(lp.label);
        if (!res.ok) invalid(`${mPath}.livePlaceholder.label`, res.reason);
      }
    }

    for (let j = 0; j < m.receivers.length; j++) {
      const r = m.receivers[j];
      const rPath = `${mPath}.receivers[${j}]`;
      if (receiverIds.has(r.id)) {
        invalid(`${rPath}.id`, 'duplicates another video receiver ID');
      }
      receiverIds.add(r.id);

      if (claimedWallIds.has(r.wallId)) {
        invalid(`${rPath}.wallId`, `wall "${r.wallId}" already has a video receiver (max 1 receiver per wall)`);
      }
      claimedWallIds.add(r.wallId);

      if (r.crop) {
        if (r.crop.u1 - r.crop.u0 < CROP_MIN_SPAN) {
          invalid(`${rPath}.crop`, 'must have u0 < u1 with non-zero width');
        }
        if (r.crop.v1 - r.crop.v0 < CROP_MIN_SPAN) {
          invalid(`${rPath}.crop`, 'must have v0 < v1 with non-zero height');
        }
      }

      if (r.corners) {
        const res = validateConvexUvQuad(r.corners);
        if (!res.ok) invalid(`${rPath}.corners`, res.reason);
      }
    }
  }

  const projectorIds = new Set<string>();
  for (let i = 0; i < (av.projectors?.length ?? 0); i++) {
    const p = av.projectors![i];
    const pPath = `show.stage.av.projectors[${i}]`;
    if (typeof p.label !== 'string' || !p.label.trim()) {
      invalid(`${pPath}.label`, 'must be a non-empty string');
    }
    if (projectorIds.has(p.id)) {
      invalid(`${pPath}.id`, 'duplicates another projector ID');
    }
    if (mappingIds.has(p.id) || wallIds.has(p.id)) {
      invalid(`${pPath}.id`, 'must not collide with a wall or video mapping ID');
    }
    projectorIds.add(p.id);

    if (p.mappingId !== undefined && !mappingIds.has(p.mappingId)) {
      invalid(`${pPath}.mappingId`, `references unknown video mapping "${p.mappingId}"`);
    }

    if (!Number.isFinite(p.throwRatio) || p.throwRatio < 0.3 || p.throwRatio > 6) {
      invalid(`${pPath}.throwRatio`, 'must be between 0.3 and 6');
    }
    if (!Number.isFinite(p.aspectRatio) || p.aspectRatio < 0.5 || p.aspectRatio > 4) {
      invalid(`${pPath}.aspectRatio`, 'must be between 0.5 and 4');
    }
    if (p.lensShiftH !== undefined && (!Number.isFinite(p.lensShiftH) || p.lensShiftH < -0.6 || p.lensShiftH > 0.6)) {
      invalid(`${pPath}.lensShiftH`, 'must be between -0.6 and 0.6');
    }
    if (p.lensShiftV !== undefined && (!Number.isFinite(p.lensShiftV) || p.lensShiftV < -0.6 || p.lensShiftV > 0.6)) {
      invalid(`${pPath}.lensShiftV`, 'must be between -0.6 and 0.6');
    }
    if (p.lumens !== undefined && (!Number.isFinite(p.lumens) || p.lumens < 500 || p.lumens > 100000)) {
      invalid(`${pPath}.lumens`, 'must be between 500 and 100000');
    }

    if (p.blendEdge) {
      const lr = (p.blendEdge.left ?? 0) + (p.blendEdge.right ?? 0);
      const tb = (p.blendEdge.top ?? 0) + (p.blendEdge.bottom ?? 0);
      if (lr > 1 + 1e-9) invalid(`${pPath}.blendEdge`, 'left + right blend cannot exceed 1.0');
      if (tb > 1 + 1e-9) invalid(`${pPath}.blendEdge`, 'top + bottom blend cannot exceed 1.0');
      if (p.blendEdge.gamma !== undefined && (!Number.isFinite(p.blendEdge.gamma) || p.blendEdge.gamma < 1 || p.blendEdge.gamma > 3)) {
        invalid(`${pPath}.blendEdge.gamma`, 'must be between 1 and 3');
      }
    }

    if (p.outputCorners) {
      const res = validateConvexUvQuad(p.outputCorners);
      if (!res.ok) invalid(`${pPath}.outputCorners`, res.reason);
    }
  }

  const pixelMaps = av.pixelMaps ?? [];
  if (pixelMaps.length > MAX_AV_PIXEL_MAPS) {
    invalid('show.stage.av.pixelMaps', `supports at most ${MAX_AV_PIXEL_MAPS} pixel maps`);
  }
  const pixelMapIds = new Set<string>();
  for (let i = 0; i < pixelMaps.length; i++) {
    const pm = pixelMaps[i];
    const pmPath = `show.stage.av.pixelMaps[${i}]`;
    if (typeof pm.label !== 'string' || !pm.label.trim()) {
      invalid(`${pmPath}.label`, 'must be a non-empty string');
    }
    if (pixelMapIds.has(pm.id)) {
      invalid(`${pmPath}.id`, 'duplicates another pixel map ID');
    }
    if (wallIds.has(pm.id) || mappingIds.has(pm.id) || projectorIds.has(pm.id)) {
      invalid(`${pmPath}.id`, 'must not collide with a wall, mapping, or projector ID');
    }
    pixelMapIds.add(pm.id);

    if (pm.source.kind === 'test-pattern' && pm.source.mappingId !== undefined) {
      invalid(`${pmPath}.source.mappingId`, 'must be omitted when source.kind is "test-pattern"');
    }

    if (!Number.isInteger(pm.cols) || pm.cols < 1 || pm.cols > MAX_AV_PIXEL_MAP_GRID_DIM) {
      invalid(`${pmPath}.cols`, `must be an integer in 1..${MAX_AV_PIXEL_MAP_GRID_DIM}`);
    }
    if (!Number.isInteger(pm.rows) || pm.rows < 1 || pm.rows > MAX_AV_PIXEL_MAP_GRID_DIM) {
      invalid(`${pmPath}.rows`, `must be an integer in 1..${MAX_AV_PIXEL_MAP_GRID_DIM}`);
    }
    if (pm.cols * pm.rows > MAX_AV_PIXEL_MAP_PIXELS) {
      invalid(`${pmPath}`, `grid size ${pm.cols}×${pm.rows} exceeds ${MAX_AV_PIXEL_MAP_PIXELS} pixels`);
    }

    const colorWidth = pixelColorOrderWidth(pm.colorOrder);
    const fp = pm.fixtureFootprint;
    if (!Number.isInteger(fp.channels) || fp.channels < colorWidth || fp.channels > MAX_AV_PIXEL_FOOTPRINT_CHANNELS) {
      invalid(`${pmPath}.fixtureFootprint.channels`, `must be an integer in ${colorWidth}..${MAX_AV_PIXEL_FOOTPRINT_CHANNELS} for ${pm.colorOrder}`);
    }
    if (!Number.isInteger(fp.colorOffset) || fp.colorOffset < 0 || fp.colorOffset + colorWidth > fp.channels) {
      invalid(`${pmPath}.fixtureFootprint.colorOffset`, `color channels [${fp.colorOffset}..${fp.colorOffset + colorWidth - 1}] exceed footprint width ${fp.channels}`);
    }
    if (fp.dimmerOffset !== undefined) {
      if (!Number.isInteger(fp.dimmerOffset) || fp.dimmerOffset < 0 || fp.dimmerOffset >= fp.channels) {
        invalid(`${pmPath}.fixtureFootprint.dimmerOffset`, `must be within 0..${fp.channels - 1}`);
      }
      if (fp.dimmerOffset >= fp.colorOffset && fp.dimmerOffset < fp.colorOffset + colorWidth) {
        invalid(`${pmPath}.fixtureFootprint.dimmerOffset`, 'must not overlap color channels');
      }
    }

    if (!Number.isInteger(pm.startUniverse) || pm.startUniverse < 1 || pm.startUniverse > 16) {
      invalid(`${pmPath}.startUniverse`, 'must be an integer in 1..16');
    }
    if (!Number.isInteger(pm.startChannel) || pm.startChannel < 1 || pm.startChannel > 512) {
      invalid(`${pmPath}.startChannel`, 'must be an integer in 1..512');
    }
    if (pm.crop) {
      if (pm.crop.u1 - pm.crop.u0 < CROP_MIN_SPAN) {
        invalid(`${pmPath}.crop`, 'must have u0 < u1 with non-zero width');
      }
      if (pm.crop.v1 - pm.crop.v0 < CROP_MIN_SPAN) {
        invalid(`${pmPath}.crop`, 'must have v0 < v1 with non-zero height');
      }
    }
    const extent = computePixelMapExtent(pm);
    if (!extent.ok) {
      invalid(`${pmPath}`, extent.reason ?? 'exceeds P2 16-universe limit');
    }
  }
}

export interface AvDanglingRefWarning {
  readonly kind: 'receiver-wall' | 'projector-target-wall' | 'pixel-map-source-mapping';
  readonly ownerId: string;
  readonly ownerLabel: string;
  readonly missingWallId: string;
  readonly message: string;
}

/**
 * Non-fatal dangling-wall diagnostics for `stage.av` (matches Cable Book & Venue V5 policy:
 * files referencing a deleted wall load cleanly and surface visible warnings instead of failing).
 */
export function collectAvDanglingRefWarnings(
  stage?: { walls?: ReadonlyArray<{ id: string }>; av?: StageAvConfig },
): AvDanglingRefWarning[] {
  const av = stage?.av;
  if (!av) return [];
  const wallIds = new Set<string>(['main-led']);
  for (const w of stage?.walls ?? []) wallIds.add(w.id);
  const warnings: AvDanglingRefWarning[] = [];
  for (const m of av.videoMappings ?? []) {
    for (const r of m.receivers) {
      if (!wallIds.has(r.wallId)) {
        warnings.push({
          kind: 'receiver-wall',
          ownerId: m.id,
          ownerLabel: m.label,
          missingWallId: r.wallId,
          message: `Video mapping "${m.label}" references missing wall "${r.wallId}".`,
        });
      }
    }
  }
  for (const p of av.projectors ?? []) {
    if (p.targetWallId && !wallIds.has(p.targetWallId)) {
      warnings.push({
        kind: 'projector-target-wall',
        ownerId: p.id,
        ownerLabel: p.label,
        missingWallId: p.targetWallId,
        message: `Projector "${p.label}" targets missing wall "${p.targetWallId}".`,
      });
    }
  }
  const mappingIds = new Set<string>((av.videoMappings ?? []).map((m) => m.id));
  for (const pm of av.pixelMaps ?? []) {
    if (pm.source.kind === 'mapping' && pm.source.mappingId && !mappingIds.has(pm.source.mappingId)) {
      warnings.push({
        kind: 'pixel-map-source-mapping',
        ownerId: pm.id,
        ownerLabel: pm.label,
        missingWallId: pm.source.mappingId,
        message: `Pixel map "${pm.label}" references missing video mapping "${pm.source.mappingId}".`,
      });
    }
  }
  return warnings;
}

/**
 * Remove a video mapping cleanly from a stage: deletes the mapping, clears any
 * `projector.mappingId` or `pixelMap.source.mappingId` pointing to it, and strips
 * `screenEvents` targeting the mapping so saved show files remain schema-valid.
 */
export function removeAvVideoMappingFromStage<T extends {
  av?: StageAvConfig;
  screenEvents: Array<{ target: string }>;
}>(stage: T, mappingId: string): { nextStage: T; removedCueCount: number } {
  const prevMappings = stage.av?.videoMappings ?? [];
  const nextMappings = prevMappings.filter((m) => m.id !== mappingId);
  const nextProjectors = (stage.av?.projectors ?? []).map((p) => {
    if (p.mappingId !== mappingId) return p;
    const copy = { ...p };
    delete copy.mappingId;
    return copy;
  });
  const nextPixelMaps = (stage.av?.pixelMaps ?? []).map((pm) => {
    if (pm.source.kind !== 'mapping' || pm.source.mappingId !== mappingId) return pm;
    return { ...pm, source: { kind: 'mapping' as const } };
  });
  const nextEvents = stage.screenEvents.filter((e) => e.target !== mappingId);
  const removedCueCount = stage.screenEvents.length - nextEvents.length;
  const nextAv: StageAvConfig | undefined =
    nextProjectors.length || nextMappings.length || nextPixelMaps.length
      ? {
          ...(nextProjectors.length ? { projectors: nextProjectors } : {}),
          ...(nextMappings.length ? { videoMappings: nextMappings } : {}),
          ...(nextPixelMaps.length ? { pixelMaps: nextPixelMaps } : {}),
        }
      : undefined;
  const nextStage: T = {
    ...stage,
    screenEvents: nextEvents,
    ...(nextAv ? { av: nextAv } : {}),
  };
  if (!nextAv) delete nextStage.av;
  return { nextStage, removedCueCount };
}
