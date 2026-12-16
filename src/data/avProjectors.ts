/**
 * Wave N (Sprint 62 / Card A2 Slice 1): Pure projector optics, surface-hit footprints,
 * two-projector blend overlap polygons, and exact 3x3 projective homography math.
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 */

import type { RigConfig } from '../types/show';
import type { NativeStage } from './showFile';
import { planWalls, resolveWallBasis, type WallBasis, type WallBasisVec3, type WallFrame } from './studioGeometryCore';
import type { AvProjector, AvUvCrop, AvUvPoint, AvUvQuad } from '../types/avTypes';
import { validateConvexUvQuad } from './avStageValidate';

export const AV_PROJECTORS_SENTINEL = 'stageforge.av.projectors.v1';

const EPS = 1e-7;
const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_PREVIEW_THROW_M = 8;

/** Row-major 3x3 homography matrix `[m00, m01, m02, m10, m11, m12, m20, m21, m22]`. */
export type Mat3RowMajor = [number, number, number, number, number, number, number, number, number];

export const IDENTITY_MAT3: Mat3RowMajor = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const UNIT_UV_QUAD: AvUvQuad = [[0, 0], [1, 0], [1, 1], [0, 1]];

export interface ProjectorOptics {
  readonly basis: WallBasis;
  readonly hFovDeg: number;
  readonly vFovDeg: number;
  readonly widthAt1m: number;
  readonly heightAt1m: number;
  /** Unit rays for the 4 frustum corners in world space (BL, BR, TR, TL). */
  readonly cornerRays: readonly [WallBasisVec3, WallBasisVec3, WallBasisVec3, WallBasisVec3];
  /** Center optical ray (incorporating lens shift) in world space. */
  readonly shiftedCenterRay: WallBasisVec3;
}

export interface ResolvedProjectorFootprint {
  readonly projectorId: string;
  readonly label: string;
  readonly valid: boolean;
  readonly invalidReason?: string;
  readonly hitWallId: string | null;
  readonly hitWallLabel: string | null;
  readonly hitWallFrame: WallFrame | null;
  readonly optics: ProjectorOptics;
  /** Center ray distance to hit surface (or nominal preview distance when no wall is hit). */
  readonly throwDistanceM: number;
  /** Nominal image width/height at `throwDistanceM` perpendicular to the lens axis. */
  readonly imageWidthM: number;
  readonly imageHeightM: number;
  readonly hFovDeg: number;
  readonly vFovDeg: number;
  /** 3D world corners of the projected rectangle/quad on the hit plane (BL, BR, TR, TL). */
  readonly worldCorners: readonly [WallBasisVec3, WallBasisVec3, WallBasisVec3, WallBasisVec3];
  /** Projected 4 corners in the hit wall's normalized UV space (may extend outside [0,1]). */
  readonly wallUvCorners: AvUvQuad | null;
  /** Convex polygon of the projected footprint clipped to the target wall `[0,1]^2`. */
  readonly clippedWallUvPoly: readonly AvUvPoint[];
  /** Fraction of target wall area covered (`0..100`), or `0` if no wall hit. */
  readonly coveragePct: number;
  /** True if any projected corner falls outside the target wall `[0,1]^2`. */
  readonly overshoot: boolean;
  /** Nominal on-axis illuminance (`lumens / (imageWidthM * imageHeightM)`), or `null` if lumens omitted. */
  readonly illuminanceLux: number | null;
}

export interface ProjectorBlendOverlap {
  readonly projectorAId: string;
  readonly projectorALabel: string;
  readonly projectorBId: string;
  readonly projectorBLabel: string;
  readonly wallId: string;
  readonly wallLabel: string;
  readonly overlapUvPoly: readonly AvUvPoint[];
  readonly overlapWorldPoly: readonly WallBasisVec3[];
  readonly overlapAreaM2: number;
  readonly overlapWidthM: number;
  readonly overlapHeightM: number;
  readonly overlapPctOfA: number;
  readonly overlapPctOfB: number;
  readonly recommendedBlendFraction: number;
}

function normVec3(v: WallBasisVec3): WallBasisVec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= EPS) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function dot3(a: WallBasisVec3, b: WallBasisVec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function addScaled3(base: WallBasisVec3, dir: WallBasisVec3, t: number): WallBasisVec3 {
  return { x: base.x + dir.x * t, y: base.y + dir.y * t, z: base.z + dir.z * t };
}

/**
 * Compute exact projector frustum optics from throw ratio, aspect ratio, and off-axis lens shift.
 * Uses the shared YXZ basis (`normal` = lens optical axis, `right` = image +X, `up` = image +Y).
 */
export function resolveProjectorOptics(projector: AvProjector): ProjectorOptics {
  const basis = resolveWallBasis(projector.yaw, projector.pitch, projector.roll ?? 0);
  const throwRatio = Math.max(0.3, Math.min(6, projector.throwRatio));
  const aspectRatio = Math.max(0.5, Math.min(4, projector.aspectRatio));
  const shiftH = projector.lensShiftH ?? 0;
  const shiftV = projector.lensShiftV ?? 0;

  const widthAt1m = 1 / throwRatio;
  const heightAt1m = widthAt1m / aspectRatio;
  const hFovDeg = 2 * Math.atan(widthAt1m * 0.5) * RAD_TO_DEG;
  const vFovDeg = 2 * Math.atan(heightAt1m * 0.5) * RAD_TO_DEG;

  const xMin = (-0.5 + shiftH) * widthAt1m;
  const xMax = (0.5 + shiftH) * widthAt1m;
  const yMin = (-0.5 + shiftV) * heightAt1m;
  const yMax = (0.5 + shiftV) * heightAt1m;

  const rayAt = (lx: number, ly: number): WallBasisVec3 =>
    normVec3({
      x: basis.normal.x + basis.right.x * lx + basis.up.x * ly,
      y: basis.normal.y + basis.right.y * lx + basis.up.y * ly,
      z: basis.normal.z + basis.right.z * lx + basis.up.z * ly,
    });

  const bl = rayAt(xMin, yMin);
  const br = rayAt(xMax, yMin);
  const tr = rayAt(xMax, yMax);
  const tl = rayAt(xMin, yMax);
  const shiftedCenterRay = rayAt(shiftH * widthAt1m, shiftV * heightAt1m);

  return {
    basis,
    hFovDeg,
    vFovDeg,
    widthAt1m,
    heightAt1m,
    cornerRays: [bl, br, tr, tl],
    shiftedCenterRay,
  };
}

function intersectRayPlane(
  origin: WallBasisVec3,
  dir: WallBasisVec3,
  planePoint: WallBasisVec3,
  planeNormal: WallBasisVec3,
): number | null {
  const denom = dot3(dir, planeNormal);
  if (Math.abs(denom) < EPS) return null;
  const t = ((planePoint.x - origin.x) * planeNormal.x +
    (planePoint.y - origin.y) * planeNormal.y +
    (planePoint.z - origin.z) * planeNormal.z) / denom;
  return t > EPS ? t : null;
}

function worldPointToWallUv(pt: WallBasisVec3, frame: WallFrame, basis: WallBasis): AvUvPoint {
  const rx = pt.x - frame.x;
  const ry = pt.y - frame.y;
  const rz = pt.z - frame.z;
  const localU = rx * basis.right.x + ry * basis.right.y + rz * basis.right.z;
  const localV = rx * basis.up.x + ry * basis.up.y + rz * basis.up.z;
  return [localU / frame.width + 0.5, localV / frame.height + 0.5];
}

export function wallUvToWorldPoint(uv: AvUvPoint, frame: WallFrame, basis: WallBasis): WallBasisVec3 {
  const lx = (uv[0] - 0.5) * frame.width;
  const ly = (uv[1] - 0.5) * frame.height;
  return {
    x: frame.x + basis.right.x * lx + basis.up.x * ly,
    y: frame.y + basis.right.y * lx + basis.up.y * ly,
    z: frame.z + basis.right.z * lx + basis.up.z * ly,
  };
}

/** Signed area of a 2D polygon (positive for CCW). */
export function polygonSignedArea2D(poly: readonly AvUvPoint[]): number {
  if (poly.length < 3) return 0;
  let twice = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return twice * 0.5;
}

/** Ensure a convex polygon is oriented counter-clockwise for Sutherland-Hodgman clipping. */
function ensureCcw(poly: readonly AvUvPoint[]): AvUvPoint[] {
  const copy: AvUvPoint[] = poly.map(([x, y]) => [x, y]);
  if (polygonSignedArea2D(copy) < 0) copy.reverse();
  return copy;
}

/**
 * Exact 2D Sutherland-Hodgman convex polygon intersection (`subject ∩ clip`).
 * Both input polygons are normalized to CCW automatically.
 */
export function intersectConvexPolygons2D(
  subjectRaw: readonly AvUvPoint[],
  clipRaw: readonly AvUvPoint[],
): AvUvPoint[] {
  if (subjectRaw.length < 3 || clipRaw.length < 3) return [];
  let output = ensureCcw(subjectRaw);
  const clip = ensureCcw(clipRaw);

  for (let i = 0; i < clip.length; i++) {
    const cp1 = clip[i];
    const cp2 = clip[(i + 1) % clip.length];
    const ex = cp2[0] - cp1[0];
    const ey = cp2[1] - cp1[1];
    const input = output;
    output = [];
    if (input.length === 0) break;

    const inside = (p: AvUvPoint) => ex * (p[1] - cp1[1]) - ey * (p[0] - cp1[0]) >= -1e-9;
    const intersect = (s: AvUvPoint, e: AvUvPoint): AvUvPoint => {
      const dx = e[0] - s[0];
      const dy = e[1] - s[1];
      const denom = ex * dy - ey * dx;
      if (Math.abs(denom) < 1e-12) return [e[0], e[1]];
      const t = (ex * (cp1[1] - s[1]) - ey * (cp1[0] - s[0])) / denom;
      return [s[0] + t * dx, s[1] + t * dy];
    };

    let s = input[input.length - 1];
    for (const e of input) {
      const eIn = inside(e);
      const sIn = inside(s);
      if (eIn) {
        if (!sIn) output.push(intersect(s, e));
        output.push(e);
      } else if (sIn) {
        output.push(intersect(s, e));
      }
      s = e;
    }
  }

  // Deduplicate near-identical consecutive vertices
  const deduped: AvUvPoint[] = [];
  for (const pt of output) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-7) {
      deduped.push(pt);
    }
  }
  if (deduped.length > 1) {
    const first = deduped[0];
    const last = deduped[deduped.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-7) deduped.pop();
  }
  return deduped.length >= 3 && Math.abs(polygonSignedArea2D(deduped)) > 1e-9 ? deduped : [];
}

/**
 * Evaluate a single projector's 3D footprint, wall hit UV quad, clipped coverage, and lux estimate.
 */
export function evaluateProjectorFootprint(
  projector: AvProjector,
  rig: RigConfig,
  stage?: NativeStage,
): ResolvedProjectorFootprint {
  const optics = resolveProjectorOptics(projector);
  const origin = projector.position;
  const walls = planWalls(rig, stage);

  // Choose target wall: explicit targetWallId if present and found, else nearest wall hit along center optical ray.
  let chosenWall: { frame: WallFrame; label: string; basis: WallBasis } | null = null;
  if (projector.targetWallId) {
    const match = walls.find((w) => w.wall.id === projector.targetWallId);
    if (match) {
      chosenWall = {
        frame: match.frame,
        label: match.wall.label ?? (match.primary ? 'Main LED wall' : match.wall.id),
        basis: resolveWallBasis(match.frame.yaw, match.frame.pitch ?? 0, match.frame.roll ?? 0),
      };
    }
  } else {
    let bestT = Infinity;
    for (const w of walls) {
      const wb = resolveWallBasis(w.frame.yaw, w.frame.pitch ?? 0, w.frame.roll ?? 0);
      const t = intersectRayPlane(origin, optics.shiftedCenterRay, w.frame, wb.normal);
      if (t !== null && t < bestT) {
        const hit = addScaled3(origin, optics.shiftedCenterRay, t);
        const uv = worldPointToWallUv(hit, w.frame, wb);
        if (uv[0] >= -0.5 && uv[0] <= 1.5 && uv[1] >= -0.5 && uv[1] <= 1.5) {
          bestT = t;
          chosenWall = {
            frame: w.frame,
            label: w.wall.label ?? (w.primary ? 'Main LED wall' : w.wall.id),
            basis: wb,
          };
        }
      }
    }
  }

  // Fallback nominal preview plane perpendicular to optical axis at DEFAULT_PREVIEW_THROW_M.
  const nominalCorners = (dist: number): [WallBasisVec3, WallBasisVec3, WallBasisVec3, WallBasisVec3] => {
    const planePoint = addScaled3(origin, optics.basis.normal, dist);
    return optics.cornerRays.map((ray) => {
      const t = intersectRayPlane(origin, ray, planePoint, optics.basis.normal) ?? dist;
      return addScaled3(origin, ray, t);
    }) as [WallBasisVec3, WallBasisVec3, WallBasisVec3, WallBasisVec3];
  };

  if (!chosenWall) {
    const d = DEFAULT_PREVIEW_THROW_M;
    const imageWidthM = d * optics.widthAt1m;
    const imageHeightM = d * optics.heightAt1m;
    return {
      projectorId: projector.id,
      label: projector.label,
      valid: true,
      hitWallId: null,
      hitWallLabel: null,
      hitWallFrame: null,
      optics,
      throwDistanceM: d,
      imageWidthM,
      imageHeightM,
      hFovDeg: optics.hFovDeg,
      vFovDeg: optics.vFovDeg,
      worldCorners: nominalCorners(d),
      wallUvCorners: null,
      clippedWallUvPoly: [],
      coveragePct: 0,
      overshoot: false,
      illuminanceLux: projector.lumens !== undefined ? projector.lumens / (imageWidthM * imageHeightM) : null,
    };
  }

  const centerT = intersectRayPlane(origin, optics.basis.normal, chosenWall.frame, chosenWall.basis.normal);
  const cornerTs = optics.cornerRays.map((ray) => intersectRayPlane(origin, ray, chosenWall!.frame, chosenWall!.basis.normal));
  if (centerT === null || cornerTs.some((t) => t === null || t > 500)) {
    const d = DEFAULT_PREVIEW_THROW_M;
    const imageWidthM = d * optics.widthAt1m;
    const imageHeightM = d * optics.heightAt1m;
    return {
      projectorId: projector.id,
      label: projector.label,
      valid: false,
      invalidReason: 'Projector is aimed away from or parallel to its target surface.',
      hitWallId: chosenWall.frame.id,
      hitWallLabel: chosenWall.label,
      hitWallFrame: chosenWall.frame,
      optics,
      throwDistanceM: d,
      imageWidthM,
      imageHeightM,
      hFovDeg: optics.hFovDeg,
      vFovDeg: optics.vFovDeg,
      worldCorners: nominalCorners(d),
      wallUvCorners: null,
      clippedWallUvPoly: [],
      coveragePct: 0,
      overshoot: true,
      illuminanceLux: null,
    };
  }

  const worldCorners = optics.cornerRays.map((ray, i) => addScaled3(origin, ray, cornerTs[i]!)) as [
    WallBasisVec3,
    WallBasisVec3,
    WallBasisVec3,
    WallBasisVec3,
  ];
  const wallUvCorners = worldCorners.map((pt) => worldPointToWallUv(pt, chosenWall!.frame, chosenWall!.basis)) as AvUvQuad;
  const clippedWallUvPoly = intersectConvexPolygons2D(wallUvCorners, UNIT_UV_QUAD);
  const clippedAreaUv = Math.abs(polygonSignedArea2D(clippedWallUvPoly));
  const coveragePct = Math.min(100, Math.max(0, clippedAreaUv * 100));
  const overshoot = wallUvCorners.some(([u, v]) => u < -1e-4 || u > 1 + 1e-4 || v < -1e-4 || v > 1 + 1e-4);

  // Perpendicular throw distance along optical axis to wall plane.
  const imageWidthM = centerT * optics.widthAt1m;
  const imageHeightM = centerT * optics.heightAt1m;
  const projectedAreaM2 = Math.abs(polygonSignedArea2D(wallUvCorners)) * chosenWall.frame.width * chosenWall.frame.height;
  const effectiveArea = projectedAreaM2 > EPS ? projectedAreaM2 : imageWidthM * imageHeightM;

  return {
    projectorId: projector.id,
    label: projector.label,
    valid: true,
    hitWallId: chosenWall.frame.id,
    hitWallLabel: chosenWall.label,
    hitWallFrame: chosenWall.frame,
    optics,
    throwDistanceM: centerT,
    imageWidthM,
    imageHeightM,
    hFovDeg: optics.hFovDeg,
    vFovDeg: optics.vFovDeg,
    worldCorners,
    wallUvCorners,
    clippedWallUvPoly,
    coveragePct,
    overshoot,
    illuminanceLux: projector.lumens !== undefined ? projector.lumens / effectiveArea : null,
  };
}

/**
 * Evaluate all pairwise two-projector blend overlaps on shared target surfaces.
 */
export function evaluateProjectorBlendOverlaps(
  footprints: readonly ResolvedProjectorFootprint[],
): ProjectorBlendOverlap[] {
  const overlaps: ProjectorBlendOverlap[] = [];
  for (let i = 0; i < footprints.length; i++) {
    const a = footprints[i];
    if (!a.valid || !a.hitWallId || !a.hitWallFrame || a.clippedWallUvPoly.length < 3) continue;
    const wallBasis = resolveWallBasis(a.hitWallFrame.yaw, a.hitWallFrame.pitch ?? 0, a.hitWallFrame.roll ?? 0);
    const areaA = Math.abs(polygonSignedArea2D(a.clippedWallUvPoly));
    for (let j = i + 1; j < footprints.length; j++) {
      const b = footprints[j];
      if (!b.valid || b.hitWallId !== a.hitWallId || b.clippedWallUvPoly.length < 3) continue;
      const poly = intersectConvexPolygons2D(a.clippedWallUvPoly, b.clippedWallUvPoly);
      if (poly.length < 3) continue;
      const overlapAreaUv = Math.abs(polygonSignedArea2D(poly));
      if (overlapAreaUv < 1e-6) continue;

      const areaB = Math.abs(polygonSignedArea2D(b.clippedWallUvPoly));
      const frame = a.hitWallFrame;
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const [u, v] of poly) {
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      const overlapWidthM = (maxU - minU) * frame.width;
      const overlapHeightM = (maxV - minV) * frame.height;
      const overlapAreaM2 = overlapAreaUv * frame.width * frame.height;
      const overlapPctOfA = areaA > EPS ? Math.min(100, (overlapAreaUv / areaA) * 100) : 0;
      const overlapPctOfB = areaB > EPS ? Math.min(100, (overlapAreaUv / areaB) * 100) : 0;
      const recommendedBlendFraction = Math.min(0.5, Math.max(0.02, Math.min(overlapPctOfA, overlapPctOfB) / 100));
      const overlapWorldPoly = poly.map((uv) => wallUvToWorldPoint(uv, frame, wallBasis));

      overlaps.push({
        projectorAId: a.projectorId,
        projectorALabel: a.label,
        projectorBId: b.projectorId,
        projectorBLabel: b.label,
        wallId: a.hitWallId,
        wallLabel: a.hitWallLabel ?? a.hitWallId,
        overlapUvPoly: poly,
        overlapWorldPoly,
        overlapAreaM2,
        overlapWidthM,
        overlapHeightM,
        overlapPctOfA,
        overlapPctOfB,
        recommendedBlendFraction,
      });
    }
  }
  return overlaps;
}

/** Solve `A * x = b` via Gaussian elimination with partial pivoting (`n <= 8`). */
function solveSmallLinearSystem(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, r) => [...row, rhs[r]]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(a[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(a[r][col]);
      if (v > pivotAbs) {
        pivotAbs = v;
        pivotRow = r;
      }
    }
    if (pivotAbs < 1e-12) {
      throw new Error('Singular homography system (collinear or degenerate quad corners).');
    }
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }
    const diag = a[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = a[r][col] / diag;
      for (let c = col; c <= n; c++) a[r][c] -= factor * a[col][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = a[r][n];
    for (let c = r + 1; c < n; c++) sum -= a[r][c] * x[c];
    x[r] = sum / a[r][r];
  }
  return x;
}

/**
 * Compute exact 3x3 projective homography `H` mapping `src` quad -> `dst` quad (each 4 points BL, BR, TR, TL).
 * Validates both quads via `validateConvexUvQuad` when `validateUnitBounds` is true.
 */
export function computeQuadHomography(
  src: AvUvQuad,
  dst: AvUvQuad,
  validateUnitBounds = true,
): Mat3RowMajor {
  if (validateUnitBounds) {
    const sOk = validateConvexUvQuad(src);
    if (!sOk.ok) throw new Error(`Invalid source quad: ${sOk.reason}`);
    const dOk = validateConvexUvQuad(dst);
    if (!dOk.ok) throw new Error(`Invalid destination quad: ${dOk.reason}`);
  }
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveSmallLinearSystem(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/** Exact analytical inverse of a row-major 3x3 matrix. Throws if singular. */
export function invertMat3(m: Mat3RowMajor): Mat3RowMajor {
  const [a, b, c, d, e, f, g, h, i] = m;
  const c00 = e * i - f * h;
  const c01 = -(d * i - f * g);
  const c02 = d * h - e * g;
  const c10 = -(b * i - c * h);
  const c11 = a * i - c * g;
  const c12 = -(a * h - b * g);
  const c20 = b * f - c * e;
  const c21 = -(a * f - c * d);
  const c22 = a * e - b * d;
  const det = a * c00 + b * c01 + c * c02;
  if (Math.abs(det) < 1e-12) throw new Error('Singular 3x3 homography matrix.');
  const inv = 1 / det;
  return [
    c00 * inv, c10 * inv, c20 * inv,
    c01 * inv, c11 * inv, c21 * inv,
    c02 * inv, c12 * inv, c22 * inv,
  ];
}

/** Multiply two row-major 3x3 matrices (`A * B`). */
export function multiplyMat3(a: Mat3RowMajor, b: Mat3RowMajor): Mat3RowMajor {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        a[r * 3 + 0] * b[0 * 3 + c] +
        a[r * 3 + 1] * b[1 * 3 + c] +
        a[r * 3 + 2] * b[2 * 3 + c];
    }
  }
  return out as Mat3RowMajor;
}

/** Apply a row-major 3x3 homography to a 2D UV coordinate. Returns `null` if projective `w <= 1e-6`. */
export function applyHomography(m: Mat3RowMajor, u: number, v: number): AvUvPoint | null {
  const w = m[6] * u + m[7] * v + m[8];
  if (w <= 1e-6) return null;
  return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w];
}

/**
 * Compute per-receiver inverse homography (`wall UV -> crop-local [0,1]^2`) and crop rect `[u0, v0, du, dv]`
 * for fragment-shader mode 7 warping and mapped output preview compositing.
 */
export function composeReceiverWarp(
  crop?: AvUvCrop,
  corners?: AvUvQuad,
): { invHomography: Mat3RowMajor; cropRect: [number, number, number, number] } {
  const cropRect: [number, number, number, number] = crop
    ? [crop.u0, crop.v0, crop.u1 - crop.u0, crop.v1 - crop.v0]
    : [0, 0, 1, 1];
  if (!corners) {
    return { invHomography: [...IDENTITY_MAT3] as Mat3RowMajor, cropRect };
  }
  const forward = computeQuadHomography(UNIT_UV_QUAD, corners, true);
  return { invHomography: invertMat3(forward), cropRect };
}
