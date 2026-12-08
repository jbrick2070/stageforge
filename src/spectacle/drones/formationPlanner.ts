import type { DroneFormationShape, SpectacleDroneGroup, SpectacleFormationKey } from '../../types/spectacleTypes';
import { hash01 } from '../core/spectacleMath';
import { analyzeClearance, CLEARANCE_DEFAULT_M, type ClearanceCurves, type ClearancePair, type ClearanceQaReport } from './clearanceQa';
import {
  buildSfTrajectory,
  linearToSrgbByte,
  SFTJ_LIGHT_QUANTUM_MS,
  SFTJ_MAX_DURATION_MS,
  type SfTrajectory,
  type SfTrajectoryDroneInput,
  type SfTrajectorySegmentInput,
} from './sfTrajectory';

/**
 * Wave F4 procedural formation planner `'sf-formations-1'` (lazy chunk; pure and deterministic — no clocks, no
 * randomness: every variation comes from `formation.seed`).
 *
 *  1. Each formation key becomes `count` slots: `grid`, `ring`, `sphere`, `heart`, `star`, `arch` or `text`
 *     (`^[A-Z0-9 ]{1,24}$`, built-in 4 × 6 stroke glyphs), drawn in the key's vertical plane (local XY, facing +Z),
 *     rotated by `yawDeg` about +Y and centred on `centerM`. Slots closer than the clearance are spread apart by scaling
 *     the shape about its centre (reported); outline shapes are first filled with concentric inset layers.
 *  2. Consecutive slot sets are matched by a deterministic displacement-minimizing assignment (row-ordered seed match
 *     + k-nearest 2-opt swaps on the sum of squared displacements, which also removes most crossings).
 *  3. Each move is two C¹-continuous cubic Béziers (`degree = 3`) through an apex (raised only by repair lanes), with
 *     zero velocity at both ends and ONE shared time profile, so every pair's relative motion is a straight segment. The curve SHAPE is independent of its duration, so
 *     the duration that honours `<= 8 m/s` horizontal, `<= 4 m/s` vertical and `<= 4 m/s²` is solved exactly from the
 *     unit-time maxima; a too-tight `transitionMs` is extended (and reported).
 *  4. A built-in continuous clearance guard (`clearanceQa`) checks every move; a crossing pair (`(sᵢ − sⱼ)·(tᵢ − tⱼ) < 0`)
 *     swaps targets, any other close pair is bumped to a higher altitude lane; re-checked up to 6 rounds, the rest is
 *     reported.
 *
 * Coordinates: the compiled trajectory is in the group frame (`world − originM` at yaw 0 / scale 1); the swarm renderer
 * applies the group's `originM`, `yawDeg` and `scale`. Light keys carry each key's linear `rgb` as sRGB bytes.
 * VIRTUAL PREVIEW ONLY — never a flight plan.
 */

export const FORMATION_ALGORITHM = 'sf-formations-1';
export const DRONE_FLIGHT_LIMITS = Object.freeze({ horizontalMps: 8, verticalMps: 4, accelMps2: 4 });
export const FORMATION_TAIL_MS = 4000;
export const FORMATION_REPAIR_ROUNDS = 16;
/** Slots and pads are kept `>= 1.5 × clearance` apart: with straight-line relative motion and a pairwise-optimal
 * assignment no pair ever closes below `spacing / √2 >= 1.06 × clearance` (CAPT bound). */
export const FORMATION_SLOT_SPACING = 1.5;
/** Text glyph grid: 4 units wide, 6 tall, 5-unit advance. */
export const GLYPH_W = 4;
export const GLYPH_H = 6;
const GLYPH_ADVANCE = 5;

/**
 * Compact stroke glyphs: polylines separated by `|`, each a run of `xy` digit pairs on the 4 × 6 grid (y up).
 */
export const FORMATION_GLYPHS: Readonly<Record<string, string>> = Object.freeze({
  A: '0004264440|0343', B: '00063645443303|3342413000', C: '461605010140', D: '00062644422000', E: '46060040|0333',
  F: '460600|0333', G: '45361605011030414323', H: '0006|4046|0343', I: '1636|2620|1030', J: '4641301001',
  K: '0006|4602|1340', L: '060040', M: '0006234640', N: '00064046', O: '100105163645413010',
  P: '00063645443303', Q: '100105163645413010|2240', R: '00063645443303|2340', S: '453616050413334241301001',
  T: '0646|2620', U: '060110304146', V: '062046', W: '0610233046', X: '0640|4600', Y: '062346|2320', Z: '06460040',
  0: '100105163645413010', 1: '152620|1030', 2: '05163645440040', 3: '0516364544334241301001|1333', 4: '30360242',
  5: '4606033342413000', 6: '36160501103041423303', 7: '064610', 8: '13040516364544331302011030414233',
  9: '43130405163645413010', ' ': '',
});

export interface FormationCompileOptions {
  /** Override the group's clearance (0.5..10 m). */
  minClearanceM?: number;
  /** Run the clearance guard + lane repair (default true). */
  repair?: boolean;
  /** `'identity'` maps slot i → slot i (test / diagnostics: a naive morph the guard must repair). */
  assignment?: 'optimal' | 'identity';
}

export interface FormationTransitionReport {
  key: number;
  requestedMs: number;
  usedMs: number;
  startMs: number;
  arriveMs: number;
  /** How much later than `atMs` the formation completes (0 when on time). */
  lateMs: number;
  laneBumps: number;
  remainingViolations: number;
  worstClearanceM: number;
}

export interface FormationCompileReport {
  algorithm: typeof FORMATION_ALGORITHM;
  droneCount: number;
  durationMs: number;
  minClearanceM: number;
  transitions: FormationTransitionReport[];
  repairs: string[];
  warnings: string[];
  /** Drone pairs still closer than the clearance after repair (0 = clean). */
  remainingViolations: number;
  qa: ClearanceQaReport[];
}

export interface CompiledFormation {
  trajectory: SfTrajectory;
  report: FormationCompileReport;
}

type Polyline = { pts: number[]; closed: boolean };

const clampNum = (v: number, lo: number, hi: number, fallback: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

const textChars = (text: string) => [...text.toUpperCase()].filter((ch) => FORMATION_GLYPHS[ch] !== undefined).slice(0, 24);
const textPolylinesWidthUnits = (text: string) => Math.max(1, textChars(text).length * GLYPH_ADVANCE - (GLYPH_ADVANCE - GLYPH_W));

/** Glyph strokes of `text` normalized to width 2 (x ∈ [-1, 1]), vertically centred. */
export function textPolylines(text: string): Polyline[] {
  const chars = textChars(text);
  if (!chars.length) return [];
  const widthUnits = chars.length * GLYPH_ADVANCE - (GLYPH_ADVANCE - GLYPH_W);
  const k = 2 / widthUnits;
  const out: Polyline[] = [];
  chars.forEach((ch, ci) => {
    const def = FORMATION_GLYPHS[ch];
    if (!def) return;
    for (const run of def.split('|')) {
      const pts: number[] = [];
      for (let i = 0; i + 1 < run.length; i += 2) {
        const gx = Number(run[i]) + ci * GLYPH_ADVANCE;
        const gy = Number(run[i + 1]);
        pts.push(gx * k - 1, (gy - GLYPH_H / 2) * k);
      }
      if (pts.length >= 4) out.push({ pts, closed: false });
    }
  });
  return out;
}

function shapePolylines(shape: DroneFormationShape, text: string | undefined): Polyline[] {
  switch (shape) {
    case 'heart': {
      const pts: number[] = [];
      for (let i = 0; i < 256; i++) {
        const t = (i / 256) * Math.PI * 2;
        const x = 16 * Math.sin(t) ** 3;
        const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        pts.push(x / 16, (y + 2.5) / 16);
      }
      return [{ pts, closed: true }];
    }
    case 'star': {
      const pts: number[] = [];
      for (let k = 0; k < 10; k++) {
        const a = Math.PI / 2 + (k * Math.PI) / 5;
        const r = k % 2 === 0 ? 1 : 0.42;
        pts.push(Math.cos(a) * r, Math.sin(a) * r);
      }
      return [{ pts, closed: true }];
    }
    case 'arch': {
      const pts: number[] = [];
      for (let i = 0; i <= 128; i++) {
        const a = Math.PI - (i / 128) * Math.PI;
        pts.push(Math.cos(a), Math.sin(a) - 0.5);
      }
      return [{ pts, closed: false }];
    }
    case 'ring': {
      const pts: number[] = [];
      for (let i = 0; i < 256; i++) {
        const a = (i / 256) * Math.PI * 2;
        pts.push(Math.cos(a), Math.sin(a));
      }
      return [{ pts, closed: true }];
    }
    case 'text':
      return textPolylines(text ?? '');
    default:
      return [];
  }
}

/** Pivot (unit frame) about which outline shapes are inset into concentric layers. */
const INSET_PIVOT: Partial<Record<DroneFormationShape, readonly [number, number]>> = {
  ring: [0, 0],
  heart: [0, 0],
  star: [0, 0],
  arch: [0, -0.5],
};
const INSET_MIN_SCALE = 0.12;
/** Interior angle (radians) below which a polyline vertex is treated as a sharp corner by the sampler. */
const SHARP_CORNER = (135 * Math.PI) / 180;

const polylineLength = (l: Polyline) => {
  let len = 0;
  const m = l.pts.length / 2;
  const segs = l.closed ? m : m - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % m;
    len += Math.hypot(l.pts[j * 2] - l.pts[i * 2], l.pts[j * 2 + 1] - l.pts[i * 2 + 1]);
  }
  return len;
};

/**
 * Outline shapes whose perimeter cannot hold `n` drones `want` metres apart are filled with concentric copies scaled
 * about the shape pivot, layers `want` metres apart at the shape's tightest point (instead of an oversized spread).
 */
function insetLayers(shape: DroneFormationShape, lines: Polyline[], n: number, half: number, want: number): Polyline[] {
  const pivot = INSET_PIVOT[shape];
  if (!pivot || !lines.length) return lines;
  const [px, py] = pivot;
  const unitLen = lines.reduce((a, l) => a + polylineLength(l), 0);
  // Scaling about the pivot moves an edge along its normal by (1 − s) × (distance of its supporting line from the
  // pivot), so the tightest gap between layers is set by the smallest such distance (clamped against degenerate edges).
  let hMin = Infinity;
  for (const l of lines) {
    const m = l.pts.length / 2;
    for (let i = 0; i < (l.closed ? m : m - 1); i++) {
      const j = (i + 1) % m;
      const ax = l.pts[i * 2] - px, ay = l.pts[i * 2 + 1] - py;
      const ex = l.pts[j * 2] - l.pts[i * 2], ey = l.pts[j * 2 + 1] - l.pts[i * 2 + 1];
      const len = Math.hypot(ex, ey);
      if (len > 1e-9) hMin = Math.min(hMin, Math.abs(ax * ey - ay * ex) / len);
    }
  }
  const step = want / (half * Math.max(0.2, hMin));
  let layers = 1;
  let capacity = (unitLen * half) / want;
  while (capacity < n) {
    const sc = 1 - layers * step;
    if (sc < INSET_MIN_SCALE) break;
    capacity += (unitLen * sc * half) / want;
    layers++;
  }
  const out: Polyline[] = [];
  for (let j = 0; j < layers; j++) {
    const sc = 1 - j * step;
    for (const l of lines) {
      out.push({ pts: l.pts.map((v, q) => (q % 2 === 0 ? px + (v - px) * sc : py + (v - py) * sc)), closed: l.closed });
    }
  }
  return out;
}

/** Squared distance from `(x, y)` to the nearest polyline segment (metres; strokes pre-scaled). */
function strokeDistance2(lines: Polyline[], x: number, y: number): number {
  let best = Infinity;
  for (const l of lines) {
    const m = l.pts.length / 2;
    const segs = l.closed ? m : m - 1;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % m;
      const ax = l.pts[i * 2], ay = l.pts[i * 2 + 1];
      const ex = l.pts[j * 2] - ax, ey = l.pts[j * 2 + 1] - ay;
      const len2 = ex * ex + ey * ey;
      let u = len2 > 0 ? ((x - ax) * ex + (y - ay) * ey) / len2 : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const dx = ax + ex * u - x, dy = ay + ey * u - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) best = d2;
    }
  }
  return best;
}

/**
 * Thick-stroke fill for outlines that cannot hold `n` drones on one line: the `n` points of a hexagonal lattice
 * (spacing `want`, so neighbours are exactly `want` apart) nearest the strokes. Strokes may thicken to
 * `maxThickness`; beyond that the whole shape is scaled up (×1.15 steps, max ×8). Returns unit-frame points.
 */
function latticeFill(lines: Polyline[], n: number, half: number, want: number, maxThickness: number): { xy: Float64Array; scale: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of lines) for (let i = 0; i < l.pts.length; i += 2) {
    minX = Math.min(minX, l.pts[i]); maxX = Math.max(maxX, l.pts[i]);
    minY = Math.min(minY, l.pts[i + 1]); maxY = Math.max(maxY, l.pts[i + 1]);
  }
  const rowH = want * Math.sqrt(3) / 2;
  for (let scale = 1; ; scale = Math.min(8, scale * 1.15)) {
    const k = half * scale;
    const scaled = lines.map((l) => ({ pts: l.pts.map((v) => v * k), closed: l.closed }));
    const r = maxThickness * k;
    const x0 = minX * k - r, x1 = maxX * k + r, y0 = minY * k - r, y1 = maxY * k + r;
    const cand: Array<{ x: number; y: number; d: number }> = [];
    const r2 = r * r;
    for (let row = Math.floor(y0 / rowH); row * rowH <= y1; row++) {
      const y = row * rowH;
      const off = (row & 1) * want * 0.5;
      for (let col = Math.floor((x0 - off) / want); col * want + off <= x1; col++) {
        const x = col * want + off;
        const d = strokeDistance2(scaled, x, y);
        if (d <= r2) cand.push({ x, y, d });
      }
    }
    if (cand.length >= n || scale >= 8) {
      cand.sort((p, q) => p.d - q.d || q.y - p.y || p.x - q.x);
      const xy = new Float64Array(n * 2);
      const take = Math.min(n, cand.length);
      for (let i = 0; i < take; i++) { xy[i * 2] = cand[i].x / half; xy[i * 2 + 1] = cand[i].y / half; }
      // Pathological overflow (even ×8 cannot hold n): stack the rest on an outer lattice ring so nothing coincides.
      for (let i = take; i < n; i++) { xy[i * 2] = (x1 + want * (1 + (i - take))) / half; xy[i * 2 + 1] = 0; }
      return { xy, scale };
    }
  }
}

interface SampleRun {
  /** Open polyline (closed loops without corners keep `closed`). */
  pts: number[];
  closed: boolean;
  len: number;
  /** Keep-out distance from the run's start / end (corner margins). */
  m0: number;
  m1: number;
  /** Seeded phase for closed loops; open runs place points from m0 to len − m1. */
  phase: number;
}

/** Cumulative arc lengths of a polyline's vertices (closed loops get a final wrap entry). */
function cumulative(l: Polyline): Float64Array {
  const m = l.pts.length / 2;
  const segs = l.closed ? m : m - 1;
  const cum = new Float64Array(segs + 1);
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % m;
    cum[i + 1] = cum[i] + Math.hypot(l.pts[j * 2] - l.pts[i * 2], l.pts[j * 2 + 1] - l.pts[i * 2 + 1]);
  }
  return cum;
}

const arcScratch = new Float64Array(2);

/** Point at arc length `s` (wrapped on closed loops, clamped on open lines) into `arcScratch`. */
function pointAtArc(l: Polyline, cum: Float64Array, s: number): Float64Array {
  const m = l.pts.length / 2;
  const len = cum[cum.length - 1];
  const t = l.closed ? ((s % len) + len) % len : Math.max(0, Math.min(len, s));
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  const j = (lo + 1) % m;
  const sl = cum[lo + 1] - cum[lo];
  const f = sl > 0 ? (t - cum[lo]) / sl : 0;
  arcScratch[0] = l.pts[lo * 2] + (l.pts[j * 2] - l.pts[lo * 2]) * f;
  arcScratch[1] = l.pts[lo * 2 + 1] + (l.pts[j * 2 + 1] - l.pts[lo * 2 + 1]) * f;
  return arcScratch;
}

/**
 * Sharp corners of a polyline measured at arc distance ±spacing/2 (robust to tiny edges near cusps), merged within one
 * spacing, each with the walked keep-out margin at which the two branches are at least one spacing apart.
 */
function sharpCorners(l: Polyline, spacing: number): Array<{ v: number; margin: number }> {
  const m = l.pts.length / 2;
  const cum = cumulative(l);
  const len = cum[cum.length - 1];
  const h = spacing / 2;
  const found: Array<{ v: number; theta: number }> = [];
  for (let v = 0; v < m; v++) {
    const sv = cum[v];
    if (!l.closed && (sv < h || sv > len - h)) continue;
    const vx = l.pts[v * 2], vy = l.pts[v * 2 + 1];
    const p = pointAtArc(l, cum, sv - h);
    const ax = p[0] - vx, ay = p[1] - vy;
    const q = pointAtArc(l, cum, sv + h);
    const bx = q[0] - vx, by = q[1] - vy;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-12 || lb < 1e-12) continue;
    const theta = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
    if (theta < SHARP_CORNER) found.push({ v, theta });
  }
  // Merge runs of neighbouring sharp vertices: keep the sharpest of each cluster.
  const merged: Array<{ v: number; theta: number }> = [];
  for (const c of found) {
    const last = merged[merged.length - 1];
    if (last && cum[c.v] - cum[last.v] < spacing) {
      if (c.theta < last.theta) merged[merged.length - 1] = c;
    } else merged.push(c);
  }
  if (l.closed && merged.length > 1 && len - cum[merged[merged.length - 1].v] + cum[merged[0].v] < spacing) {
    const tail = merged.pop()!;
    if (tail.theta < merged[0].theta) merged[0] = tail;
  }
  return merged.map(({ v }) => {
    const sv = cum[v];
    let margin = spacing;
    const vx = l.pts[v * 2], vy = l.pts[v * 2 + 1];
    for (let d = spacing; d < len / 2; d += spacing * 0.25) {
      const p = pointAtArc(l, cum, sv - d);
      const px = p[0], py = p[1];
      const q = pointAtArc(l, cum, sv + d);
      if (Math.hypot(q[0] - px, q[1] - py) >= spacing && Math.hypot(px - vx, py - vy) >= spacing && Math.hypot(q[0] - vx, q[1] - vy) >= spacing) {
        margin = d;
        break;
      }
      margin = d;
    }
    return { v, margin };
  });
}

/** Point at arc length `s` of a run (clamped) into `xy[o..o+1]`. */
function runPoint(run: SampleRun, s: number, xy: Float64Array, o: number): void {
  const pts = run.pts;
  const m = pts.length / 2;
  const segs = run.closed ? m : m - 1;
  let left = run.closed ? ((s % run.len) + run.len) % run.len : Math.max(0, Math.min(run.len, s));
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % m;
    const sl = Math.hypot(pts[j * 2] - pts[i * 2], pts[j * 2 + 1] - pts[i * 2 + 1]);
    if (left <= sl || i === segs - 1) {
      const f = sl > 0 ? Math.min(1, left / sl) : 0;
      xy[o] = pts[i * 2] + (pts[j * 2] - pts[i * 2]) * f;
      xy[o + 1] = pts[i * 2 + 1] + (pts[j * 2 + 1] - pts[i * 2 + 1]) * f;
      return;
    }
    left -= sl;
  }
}

/**
 * Evenly distribute `n` points along polylines. Sharp corners (interior angle < 135°) get one point exactly on the
 * corner and walked keep-out margins along both branches, so tips and cusps never squeeze two drones together;
 * smooth loops get a seeded phase. Counts are split by usable length (largest remainder).
 */
function samplePolylines(lines: Polyline[], n: number, seed: number): { xy: Float64Array; spacing: number } {
  const total = lines.reduce((a, l) => a + polylineLength(l), 0);
  const spacing = total / Math.max(1, n);
  const runs: SampleRun[] = [];
  const corners: number[] = [];
  lines.forEach((l, li) => {
    const m = l.pts.length / 2;
    const sharp = sharpCorners(l, spacing);
    const len = polylineLength(l);
    // Corner handling only pays when the line holds clearly more points than corners.
    if (!sharp.length || (len / spacing) < sharp.length * 3) {
      runs.push({ pts: l.pts, closed: l.closed, len, m0: 0, m1: 0, phase: l.closed ? hash01(seed, li) : 0.5 });
      return;
    }
    const cut = (from: number, to: number) => {
      const pts: number[] = [];
      for (let v = from; ; v = (v + 1) % m) {
        pts.push(l.pts[v * 2], l.pts[v * 2 + 1]);
        if (v === to) break;
      }
      return pts;
    };
    for (const c of sharp) corners.push(l.pts[c.v * 2], l.pts[c.v * 2 + 1]);
    const push = (pts: number[], m0: number, m1: number) => {
      const run: SampleRun = { pts, closed: false, len: 0, m0, m1, phase: 0 };
      run.len = polylineLength(run);
      runs.push(run);
    };
    if (l.closed) {
      for (let k = 0; k < sharp.length; k++) {
        const a = sharp[k];
        const b = sharp[(k + 1) % sharp.length];
        push(cut(a.v, b.v), a.margin, b.margin);
      }
    } else {
      push(cut(0, sharp[0].v), spacing * 0.5, sharp[0].margin);
      for (let k = 0; k + 1 < sharp.length; k++) push(cut(sharp[k].v, sharp[k + 1].v), sharp[k].margin, sharp[k + 1].margin);
      push(cut(sharp[sharp.length - 1].v, m - 1), sharp[sharp.length - 1].margin, spacing * 0.5);
    }
  });
  const cornerCount = Math.min(n, corners.length / 2);
  const left0 = n - cornerCount;
  const usable = runs.map((r) => (r.closed ? r.len : Math.max(0, r.len - r.m0 - r.m1)));
  const usableTotal = usable.reduce((a, b) => a + b, 0) || 1;
  // Open runs hold c points across usable + one spacing (points at both margins), closed loops c across len.
  const counts = usable.map((u) => Math.floor((left0 * u) / usableTotal));
  let left = left0 - counts.reduce((a, b) => a + b, 0);
  const order = usable.map((u, i) => ({ i, r: (left0 * u) / usableTotal - counts[i] })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) counts[order[k].i]++;
  const xy = new Float64Array(n * 2);
  let o = 0;
  for (let c = 0; c < cornerCount; c++, o++) { xy[o * 2] = corners[c * 2]; xy[o * 2 + 1] = corners[c * 2 + 1]; }
  runs.forEach((run, ri) => {
    const c = counts[ri];
    for (let i = 0; i < c; i++, o++) {
      let sArc: number;
      if (run.closed) sArc = ((i + run.phase) / c) * run.len;
      else if (c === 1) sArc = run.m0 + usable[ri] / 2;
      else sArc = run.m0 + (usable[ri] * (i + 0.5)) / c;
      runPoint(run, sArc, xy, o * 2);
    }
  });
  return { xy, spacing };
}

/** Minimum nearest-neighbour distance of `n` 3D points (exact, via the grid k-nearest search). */
export function minNeighbourDistance(points: Float64Array, n: number): number {
  if (n < 2) return Infinity;
  const nn = knn(points, n, 1);
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const j = nn[i];
    if (j < 0) continue;
    const d = Math.hypot(points[i * 3] - points[j * 3], points[i * 3 + 1] - points[j * 3 + 1], points[i * 3 + 2] - points[j * 3 + 2]);
    if (d < best) best = d;
  }
  return best;
}

export interface FormationSlots {
  /** `count × 3` group-frame metres. */
  points: Float64Array;
  /** Scale applied to keep slots >= the clearance apart (1 = none). */
  scale: number;
  warnings: string[];
}

/**
 * Slots of one formation key (group frame: `centerM − originM`). Deterministic in `(key, count, seed)`.
 */
export function formationSlots(
  key: SpectacleFormationKey, count: number, seed: number, minClearanceM = CLEARANCE_DEFAULT_M, originM: readonly number[] = [0, 0, 0], worldScale = 1,
): FormationSlots {
  const n = Math.max(1, Math.min(2048, Math.floor(count)));
  const warnings: string[] = [];
  const half = clampNum(key.sizeM, 1, 500, 40) / 2;
  const unit = new Float64Array(n * 3);
  let shape = key.shape;
  const lines = shape === 'grid' || shape === 'sphere' ? [] : shapePolylines(shape, key.text);
  if (shape === 'text' && !lines.length) {
    warnings.push(`Text "${key.text ?? ''}" has no drawable glyphs; a grid is used.`);
    shape = 'grid';
  }
  const want = minClearanceM * FORMATION_SLOT_SPACING;
  let latticeScale = 1;
  if (shape === 'grid') {
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    const step = 2 / Math.max(1, Math.max(cols, rows) - 1);
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols);
      const inRow = r === rows - 1 ? n - r * cols : cols;
      const c = i - r * cols;
      unit[i * 3] = (c - (inRow - 1) / 2) * step;
      unit[i * 3 + 1] = ((rows - 1) / 2 - r) * step;
    }
  } else if (shape === 'sphere') {
    const golden = Math.PI * (3 - Math.sqrt(5));
    const phase = hash01(seed, 2) * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const y = n === 1 ? 0 : 1 - (2 * (i + 0.5)) / n;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = i * golden + phase;
      unit[i * 3] = Math.cos(a) * r;
      unit[i * 3 + 1] = y;
      unit[i * 3 + 2] = Math.sin(a) * r;
    }
  } else {
    let xy: Float64Array;
    const outlineCapacity = (lines.reduce((acc, l) => acc + polylineLength(l), 0) * half) / want;
    if (shape === 'ring' || shape === 'arch') {
      const layered = insetLayers(shape, lines, n, half, want);
      if (layered.length > lines.length) warnings.push(`Formation ${shape} filled with ${layered.length / lines.length} concentric layers.`);
      xy = samplePolylines(layered, n, seed).xy;
    } else if (n <= outlineCapacity) {
      xy = samplePolylines(lines, n, seed).xy;
    } else {
      // Glyph strokes sit one grid unit apart, outline shapes are about 2 units wide: cap the thickening accordingly.
      const maxThickness = shape === 'text' ? (2 / (textPolylinesWidthUnits(key.text ?? ''))) * 0.36 : 0.12;
      const fill = latticeFill(lines, n, half, want, maxThickness);
      xy = fill.xy;
      latticeScale = fill.scale;
      warnings.push(`Formation ${shape} drawn with thick lattice strokes (${n} drones).`);
    }
    for (let i = 0; i < n; i++) {
      unit[i * 3] = xy[i * 2];
      unit[i * 3 + 1] = xy[i * 2 + 1];
    }
  }
  // Clearance-driven spread: scale about the centre so neighbours are >= 1.5 × clearance apart (capped at ×8).
  let scale = latticeScale;
  const nn = minNeighbourDistance(unit, n) * half;
  if (n > 1 && nn < want * 0.999) {
    scale = Math.min(8, want / Math.max(nn, 1e-6));
    if (latticeScale > 1) scale = Math.max(scale, latticeScale);
    if (nn * scale < want * 0.999) warnings.push(`Formation slots are only ${(nn * scale * worldScale).toFixed(2)} m apart even after a ×8 spread.`);
  }
  const yaw = (clampNum(key.yawDeg, -180, 180, 0) * Math.PI) / 180;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const cx = key.centerM[0] - (originM[0] ?? 0);
  const cy = key.centerM[1] - (originM[1] ?? 0);
  const cz = key.centerM[2] - (originM[2] ?? 0);
  const out = new Float64Array(n * 3);
  // Lattice fills are already laid out at their scale in metres.
  const k = half * (latticeScale > 1 && scale === latticeScale ? 1 : scale);
  for (let i = 0; i < n; i++) {
    const x = unit[i * 3] * k;
    const y = unit[i * 3 + 1] * k;
    const z = unit[i * 3 + 2] * k;
    // `M-R4-2`: quantize slots to the exact 1 cm `.sf-trajectory` grid so stored control points match planned motion.
    out[i * 3] = Math.round((cx + x * c + z * s) * 100) / 100;
    out[i * 3 + 1] = Math.round((cy + y) * 100) / 100;
    out[i * 3 + 2] = Math.round((cz - x * s + z * c) * 100) / 100;
  }
  return { points: out, scale, warnings };
}

/** Launch pads: a square grid on the group origin plane (y = 0), `>= 1.5 × clearance` apart. */
export function padSlots(count: number, minClearanceM: number): Float64Array {
  const n = Math.max(1, Math.floor(count));
  const cols = Math.ceil(Math.sqrt(n));
  const step = Math.max(2, minClearanceM * FORMATION_SLOT_SPACING);
  const out = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    out[i * 3] = Math.round(((c - (cols - 1) / 2) * step) * 100) / 100;
    out[i * 3 + 2] = Math.round(((r - (Math.ceil(n / cols) - 1) / 2) * step) * 100) / 100;
  }
  return out;
}

// ---------- assignment ----------

/** `k` nearest neighbours of every point (counting-sort grid, self excluded) as a flat `n × k` index array (-1 padded). */
function knn(points: Float64Array, n: number, k: number): Int32Array {
  const out = new Int32Array(n * k).fill(-1);
  if (n < 2 || k < 1) return out;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
  const cell = Math.max(1e-3, extent / Math.max(1, Math.ceil(Math.sqrt(n))));
  const gx = Math.floor((maxX - minX) / cell) + 1;
  const gy = Math.floor((maxY - minY) / cell) + 1;
  const gz = Math.floor((maxZ - minZ) / cell) + 1;
  const cellOf = new Int32Array(n);
  const cx = new Int32Array(n), cy = new Int32Array(n), cz = new Int32Array(n);
  const counts = new Int32Array(gx * gy * gz + 1);
  for (let i = 0; i < n; i++) {
    cx[i] = Math.min(gx - 1, Math.floor((points[i * 3] - minX) / cell));
    cy[i] = Math.min(gy - 1, Math.floor((points[i * 3 + 1] - minY) / cell));
    cz[i] = Math.min(gz - 1, Math.floor((points[i * 3 + 2] - minZ) / cell));
    cellOf[i] = (cx[i] * gy + cy[i]) * gz + cz[i];
    counts[cellOf[i] + 1]++;
  }
  for (let c = 1; c < counts.length; c++) counts[c] += counts[c - 1];
  const items = new Int32Array(n);
  const fill = counts.slice(0, counts.length - 1);
  for (let i = 0; i < n; i++) items[fill[cellOf[i]]++] = i;
  const bestD = new Float64Array(k);
  const bestJ = new Int32Array(k);
  const maxRing = Math.max(gx, gy, gz);
  for (let i = 0; i < n; i++) {
    let found = 0;
    const px = points[i * 3], py = points[i * 3 + 1], pz = points[i * 3 + 2];
    for (let ring = 0; ring <= maxRing; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const x = cx[i] + dx;
        if (x < 0 || x >= gx) continue;
        for (let dy = -ring; dy <= ring; dy++) {
          const y = cy[i] + dy;
          if (y < 0 || y >= gy) continue;
          const edge = Math.abs(dx) === ring || Math.abs(dy) === ring;
          for (let dz = -ring; dz <= ring; dz += edge || ring === 0 ? 1 : 2 * ring) {
            const z = cz[i] + dz;
            if (z < 0 || z >= gz) continue;
            const c = (x * gy + y) * gz + z;
            for (let q = counts[c]; q < counts[c + 1]; q++) {
              const j = items[q];
              if (j === i) continue;
              const ddx = points[j * 3] - px, ddy = points[j * 3 + 1] - py, ddz = points[j * 3 + 2] - pz;
              const d = ddx * ddx + ddy * ddy + ddz * ddz;
              if (found === k && (d > bestD[k - 1] || (d === bestD[k - 1] && j > bestJ[k - 1]))) continue;
              // Insertion into the sorted top-k (ties broken by index for determinism).
              let pos = found < k ? found++ : k - 1;
              while (pos > 0 && (bestD[pos - 1] > d || (bestD[pos - 1] === d && bestJ[pos - 1] > j))) {
                bestD[pos] = bestD[pos - 1];
                bestJ[pos] = bestJ[pos - 1];
                pos--;
              }
              bestD[pos] = d;
              bestJ[pos] = j;
            }
          }
        }
      }
      // Every point within `ring × cell` has been scanned.
      if (found === k && bestD[k - 1] <= ring * cell * (ring * cell)) break;
    }
    for (let r = 0; r < found; r++) out[i * k + r] = bestJ[r];
  }
  return out;
}

/**
 * Deterministic displacement-minimizing assignment: `perm[i]` = target slot of drone `i` (currently at `from[i]`).
 */
export function assignSlots(from: Float64Array, to: Float64Array, n: number): Int32Array {
  const order = (pts: Float64Array) => Array.from({ length: n }, (_, i) => i).sort((a, b) =>
    pts[b * 3 + 1] - pts[a * 3 + 1] || pts[a * 3] - pts[b * 3] || pts[a * 3 + 2] - pts[b * 3 + 2] || a - b);
  const src = order(from);
  const dst = order(to);
  const perm = new Int32Array(n);
  const owner = new Int32Array(n);
  for (let r = 0; r < n; r++) { perm[src[r]] = dst[r]; owner[dst[r]] = src[r]; }
  const K = Math.min(10, n - 1);
  if (K <= 0) return perm;
  const nearT = knn(to, n, K);
  const nearS = knn(from, n, K);
  const gain = (i: number, j: number) => {
    const ti = perm[i], tj = perm[j];
    let dot = 0;
    for (let a = 0; a < 3; a++) dot += (from[i * 3 + a] - from[j * 3 + a]) * (to[ti * 3 + a] - to[tj * 3 + a]);
    return dot;
  };
  for (let pass = 0; pass < 24; pass++) {
    let swaps = 0;
    for (let i = 0; i < n; i++) {
      for (let q = 0; q < 2 * K; q++) {
        const j = q < K ? owner[nearT[perm[i] * K + q]] : nearS[i * K + (q - K)];
        if (j < 0 || j === i || (q < K && nearT[perm[i] * K + q] < 0)) continue;
        // Swapping lowers Σ|Δ|² exactly when (s_i − s_j)·(t_i − t_j) < 0.
        if (gain(i, j) < -1e-9) {
          const ti = perm[i];
          perm[i] = perm[j];
          perm[j] = ti;
          owner[perm[i]] = i;
          owner[perm[j]] = j;
          swaps++;
        }
      }
    }
    if (!swaps) break;
  }
  return perm;
}

// ---------- transitions ----------

const UNIT_SAMPLES = 33;

/**
 * Two cubic Béziers from `p0` to `p3` through the lane apex `M = (p0 + p3) / 2 + (0, lane, 0)`; C¹ at `M` (velocity
 * `1.5 (p3 − p0) / D`), zero velocity at both ends. Writes 8 points (`out[0..11]` = segment A, `out[12..23]` = B).
 */
export function transitionControlPoints(p0: ArrayLike<number>, p3: ArrayLike<number>, lane: number, out: Float64Array): void {
  for (let a = 0; a < 3; a++) {
    const d = p3[a] - p0[a];
    const m = (p0[a] + p3[a]) / 2 + (a === 1 ? lane : 0);
    // v·(D/2)/3 = 1.5 d / D · D / 6 = d / 4: the control polygon does not depend on D.
    out[a] = p0[a];
    out[3 + a] = p0[a];
    out[6 + a] = m - d / 4;
    out[9 + a] = m;
    out[12 + a] = m;
    out[15 + a] = m + d / 4;
    out[18 + a] = p3[a];
    out[21 + a] = p3[a];
  }
}

/** Unit-duration (`D = 1 s`) maxima of horizontal speed, vertical speed and acceleration for one move. */
export function unitMoveMaxima(cp: Float64Array): { horizontal: number; vertical: number; accel: number } {
  let hv = 0;
  let vv = 0;
  let acc = 0;
  const T = 0.5;
  for (let seg = 0; seg < 2; seg++) {
    const o = seg * 12;
    for (let k = 0; k < UNIT_SAMPLES; k++) {
      const u = k / (UNIT_SAMPLES - 1);
      const b0 = (1 - u) * (1 - u), b1 = 2 * (1 - u) * u, b2 = u * u;
      const v = [0, 0, 0];
      for (let a = 0; a < 3; a++) {
        v[a] = (3 / T) * (b0 * (cp[o + 3 + a] - cp[o + a]) + b1 * (cp[o + 6 + a] - cp[o + 3 + a]) + b2 * (cp[o + 9 + a] - cp[o + 6 + a]));
      }
      hv = Math.max(hv, Math.hypot(v[0], v[2]));
      vv = Math.max(vv, Math.abs(v[1]));
    }
    // Acceleration is linear in u, so its norm peaks at an endpoint (exact).
    for (const u of [0, 1]) {
      let s2 = 0;
      for (let a = 0; a < 3; a++) {
        const a0 = cp[o + 6 + a] - 2 * cp[o + 3 + a] + cp[o + a];
        const a1 = cp[o + 9 + a] - 2 * cp[o + 6 + a] + cp[o + 3 + a];
        const x = (6 / (T * T)) * ((1 - u) * a0 + u * a1);
        s2 += x * x;
      }
      acc = Math.max(acc, Math.sqrt(s2));
    }
  }
  return { horizontal: hv * 1.02, vertical: vv * 1.02, accel: acc * 1.02 };
}

/** Shortest legal duration (ms, 20 ms grid) of a move with the given unit-time maxima at world `scale` (`M-R3-3`). */
export function minimumMoveMs(m: { horizontal: number; vertical: number; accel: number }, scale = 1): number {
  const L = DRONE_FLIGHT_LIMITS;
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const sec = Math.max((m.horizontal * s) / L.horizontalMps, (m.vertical * s) / L.verticalMps, Math.sqrt((m.accel * s) / L.accelMps2));
  return Math.ceil((sec * 1000) / SFTJ_LIGHT_QUANTUM_MS) * SFTJ_LIGHT_QUANTUM_MS;
}

interface MovePlan {
  moving: Uint8Array;
  lanes: Int32Array;
  cps: Float64Array; // n × 24
  minMs: Int32Array;
}

function planMoves(from: Float64Array, to: Float64Array, perm: Int32Array, n: number, scale = 1): MovePlan {
  const moving = new Uint8Array(n);
  const lanes = new Int32Array(n);
  const cps = new Float64Array(n * 24);
  const minMs = new Int32Array(n);
  const p3 = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    const t = perm[i];
    for (let q = 0; q < 3; q++) p3[q] = to[t * 3 + q];
    moving[i] = Math.hypot(p3[0] - from[i * 3], p3[1] - from[i * 3 + 1], p3[2] - from[i * 3 + 2]) > 0.005 ? 1 : 0;
    writeMove(from, p3, i, 0, cps, minMs, moving[i], scale);
  }
  return { moving, lanes, cps, minMs };
}

const cpScratch = new Float64Array(24);

function writeMove(from: Float64Array, p3: ArrayLike<number>, i: number, lane: number, cps: Float64Array, minMs: Int32Array, moving: number, scale = 1): void {
  const p0 = from.subarray(i * 3, i * 3 + 3);
  const cm = (v: number) => Math.round(v * 100) / 100;
  // `M-R4-2` / `M-R5-1`: quantize endpoints, shared midpoint `mq` and shared tangent `tq` together on the 1 cm grid so
  // `A3 − A2 === B1 − B0 === tq` identically (exact C¹ velocity continuity across every midpoint join; zero drift in
  // `.sf-trajectory` encoding). `A0 === A1` and `B2 === B3` keep zero velocity at both ends for C¹ hover joins.
  const l = moving ? lane : 0;
  for (let a = 0; a < 3; a++) {
    const s0 = cm(p0[a]);
    const s3 = cm(p3[a]);
    const mq = cm((s0 + s3) / 2 + (a === 1 ? l : 0));
    const tq = cm((s3 - s0) / 4);
    cpScratch[a] = s0;
    cpScratch[3 + a] = s0;
    cpScratch[6 + a] = cm(mq - tq);
    cpScratch[9 + a] = mq;
    cpScratch[12 + a] = mq;
    cpScratch[15 + a] = cm(mq + tq);
    cpScratch[18 + a] = s3;
    cpScratch[21 + a] = s3;
  }
  cps.set(cpScratch, i * 24);
  minMs[i] = moving ? minimumMoveMs(unitMoveMaxima(cpScratch), scale) : 0;
}

/** Static hover curves for analyzing an opening/single-key formation (`M-R3-2`). */
function staticCurves(points: Float64Array, n: number): ClearanceCurves {
  const segStart = new Uint32Array(n);
  const segCount = new Uint32Array(n);
  const segT0 = new Float64Array(n);
  const segDur = new Float64Array(n);
  const segDegree = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    segStart[i] = i;
    segCount[i] = 1;
    segDur[i] = 1;
  }
  return {
    droneCount: n, segStart, segCount, segT0, segDur, segDegree,
    points: (seg, out) => {
      const o = seg * 3;
      out[0] = points[o]; out[1] = points[o + 1]; out[2] = points[o + 2];
      return 0;
    },
  };
}

/** Clearance curves of one move window (each drone: segment A then B, or one hover). */
function moveCurves(plan: MovePlan, n: number, startMs: number, durMs: number): ClearanceCurves {
  const segStart = new Uint32Array(n);
  const segCount = new Uint32Array(n);
  const segT0 = new Float64Array(n * 2);
  const segDur = new Float64Array(n * 2);
  const segDegree = new Uint8Array(n * 2);
  const half = durMs / 2;
  for (let i = 0; i < n; i++) {
    segStart[i] = i * 2;
    segCount[i] = 2;
    segT0[i * 2] = startMs;
    segT0[i * 2 + 1] = startMs + half;
    segDur[i * 2] = half;
    segDur[i * 2 + 1] = durMs - half;
    segDegree[i * 2] = plan.moving[i] ? 3 : 0;
    segDegree[i * 2 + 1] = plan.moving[i] ? 3 : 0;
  }
  return {
    droneCount: n, segStart, segCount, segT0, segDur, segDegree,
    points: (seg, out) => {
      const i = seg >> 1;
      const o = i * 24 + (seg & 1) * 12;
      const deg = segDegree[seg];
      for (let k = 0; k < (deg + 1) * 3; k++) out[k] = plan.cps[o + k];
      return deg;
    },
  };
}

const round20 = (ms: number) => Math.round(ms / SFTJ_LIGHT_QUANTUM_MS) * SFTJ_LIGHT_QUANTUM_MS;

/** One planned move between two formation keys (everything `compileFormationGroup` emits for it except colours). */
interface PlannedTransition {
  warnings: string[];
  repairs: string[];
  qa: ClearanceQaReport | null;
  transition: FormationTransitionReport;
  moving: Uint8Array;
  /** `n × 24` control points (segment A then B per drone). */
  cps: Float64Array;
  /** Slot positions after the move (`n × 3`, drone order). */
  next: Float64Array;
  bytes: number;
}

/** `M5` transition cache budget (LRU; a 2,048-drone transition holds ~0.45 MB). */
export const FORMATION_TRANSITION_CACHE_MAX_BYTES = 64 * 1024 * 1024;
export const FORMATION_TRANSITION_CACHE_MAX_ENTRIES = 512;
const transitionCache = new Map<string, PlannedTransition>();
let transitionCacheBytes = 0;
const transitionCacheStats = { hits: 0, misses: 0 };

/** Diagnostics / tests: cache size and hit counters since the last `clearFormationTransitionCache()`. */
export function formationTransitionCacheStats(): { entries: number; bytes: number; hits: number; misses: number } {
  return { entries: transitionCache.size, bytes: transitionCacheBytes, ...transitionCacheStats };
}

export function clearFormationTransitionCache(): void {
  transitionCache.clear();
  transitionCacheBytes = 0;
  transitionCacheStats.hits = 0;
  transitionCacheStats.misses = 0;
}

function transitionCacheGet(key: string): PlannedTransition | undefined {
  const hit = transitionCache.get(key);
  if (!hit) {
    transitionCacheStats.misses++;
    return undefined;
  }
  transitionCacheStats.hits++;
  // LRU: re-insert as the newest entry.
  transitionCache.delete(key);
  transitionCache.set(key, hit);
  return hit;
}

function transitionCacheSet(key: string, value: PlannedTransition): void {
  if (value.bytes > FORMATION_TRANSITION_CACHE_MAX_BYTES) return;
  transitionCache.set(key, value);
  transitionCacheBytes += value.bytes;
  for (const [k, v] of transitionCache) {
    if (transitionCacheBytes <= FORMATION_TRANSITION_CACHE_MAX_BYTES && transitionCache.size <= FORMATION_TRANSITION_CACHE_MAX_ENTRIES) break;
    transitionCache.delete(k);
    transitionCacheBytes -= v.bytes;
  }
}

/** Two independent 32-bit hashes over the exact float64 bits of a slot set (the previous formation's positions). */
function hashSlots(points: Float64Array): string {
  const words = new Uint32Array(points.buffer, points.byteOffset, points.length * 2);
  let h1 = 0x811c9dc5;
  let h2 = 0x9747b28c;
  for (let i = 0; i < words.length; i++) {
    const v = words[i];
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ ((v >>> 16) | (v << 16)), 0x5bd1e995) ^ (h2 >>> 13);
  }
  return `${points.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

/**
 * Cache key of one transition: `(previousSlotsHash, nextKey, count, seed, minClearanceM)` plus everything else the
 * move reads — the key index (report text), group origin, the clock the move may start from and the compile options.
 * The key's colour is NOT part of it (colours are applied outside the cached move).
 */
function transitionCacheKey(
  prev: Float64Array, key: SpectacleFormationKey, k: number, n: number, keySeed: number, minC: number, scale: number, origin: readonly number[],
  clock: number, repair: boolean, assignment: FormationCompileOptions['assignment'],
): string {
  const geometry = [key.atMs, key.shape, key.text ?? null, key.centerM, key.sizeM, key.yawDeg, key.transitionMs];
  return JSON.stringify([hashSlots(prev), geometry, k, n, keySeed, minC, scale, origin, clock, repair, assignment ?? 'optimal']);
}

const spreadRepair = (k: number, key: SpectacleFormationKey, spread: number, minC: number) =>
  `Key ${k + 1} (${key.shape}) spread ×${spread.toFixed(2)} to keep slots >= ${(minC * FORMATION_SLOT_SPACING).toFixed(2)} m apart.`;

/** Plan (assign, time, clearance-guard and repair) the move from `current` into key `k`'s formation. */
function planTransition(
  current: Float64Array, key: SpectacleFormationKey, k: number, n: number, keySeed: number, reportedMinC: number, scale: number, origin: readonly number[],
  clock: number, repair: boolean, laneStep: number, assignment: FormationCompileOptions['assignment'],
): PlannedTransition {
  const effMinC = reportedMinC / scale;
  const warnings: string[] = [];
  const repairs: string[] = [];
  const slots = formationSlots(key, n, keySeed, effMinC, origin, scale);
  warnings.push(...slots.warnings);
  if (slots.scale > 1) repairs.push(spreadRepair(k, key, slots.scale, reportedMinC));
  const perm = assignment === 'identity' ? Int32Array.from({ length: n }, (_, i) => i) : assignSlots(current, slots.points, n);
  const plan = planMoves(current, slots.points, perm, n, scale);
  const requested = clampNum(key.transitionMs, 500, 60000, 2000);
  const solve = () => {
    let need = 0;
    for (let i = 0; i < n; i++) need = Math.max(need, plan.minMs[i]);
    return Math.max(round20(requested), need);
  };
  let used = solve();
  let arrive = Math.max(key.atMs, clock + used);
  let start = arrive - used;
  let bumps = 0;
  let swaps = 0;
  let qa: ClearanceQaReport | null = null;
  // Move geometry does not depend on the duration, so after a repair only pairs touching a changed drone can change:
  // later rounds re-check just those (`focus`) and merge with the untouched violations; a final full pass reports.
  const qaOptions = { minClearanceM: reportedMinC, scale, startMs: start, endMs: arrive, maxPairs: 4096 };
  qa = analyzeClearance(moveCurves(plan, n, start, used), arrive, qaOptions);
  let open: ClearancePair[] = qa.worstPairs;
  const dirty = new Uint8Array(n);
  let repaired = false;
  for (let round = 0; round < FORMATION_REPAIR_ROUNDS && open.length && repair; round++) {
    repaired = true;
    dirty.fill(0);
    const touched = new Set<number>();
    const rewrite = (i: number) => {
      touched.add(i);
      const p3 = slots.points.subarray(perm[i] * 3, perm[i] * 3 + 3);
      const d = Math.hypot(p3[0] - current[i * 3], p3[1] - current[i * 3 + 1], p3[2] - current[i * 3 + 2]);
      plan.moving[i] = d > 0.005 || plan.lanes[i] > 0 ? 1 : 0;
      writeMove(current, p3, i, plan.lanes[i] * laneStep, plan.cps, plan.minMs, plan.moving[i], scale);
    };
    const crossing = (a: number, b: number) => {
      let dot = 0;
      for (let q = 0; q < 3; q++) dot += (current[a * 3 + q] - current[b * 3 + q]) * (slots.points[perm[a] * 3 + q] - slots.points[perm[b] * 3 + q]);
      return dot < -1e-9 && plan.lanes[a] === plan.lanes[b];
    };
    // Crossing pairs swap targets (each swap strictly lowers Σ|Δ|², so chains terminate); a drone may swap several
    // times per round. Non-crossing close pairs (only possible when slots sit closer than 1.5 × clearance) climb a lane.
    for (let sweep = 0; sweep < 4; sweep++) {
      let changed = false;
      for (const pair of open) {
        const a = pair.droneA;
        const b = pair.droneB;
        if (!crossing(a, b)) continue;
        const t = perm[a];
        perm[a] = perm[b];
        perm[b] = t;
        rewrite(a);
        rewrite(b);
        touched.add(a);
        touched.add(b);
        swaps++;
        changed = true;
      }
      if (!changed) break;
    }
    for (const pair of open) {
      const a = pair.droneA;
      const b = pair.droneB;
      if (touched.has(a) || touched.has(b)) continue;
      touched.add(a);
      touched.add(b);
      const victim = Math.max(a, b);
      plan.lanes[victim] += 1;
      rewrite(victim);
      bumps++;
    }
    for (const d of touched) dirty[d] = 1;
    const focused = analyzeClearance(moveCurves(plan, n, 0, used), used, { minClearanceM: reportedMinC, scale, startMs: 0, endMs: used, maxPairs: 4096, focus: dirty });
    open = open.filter((pr) => !dirty[pr.droneA] && !dirty[pr.droneB]).concat(focused.worstPairs);
  }
  used = solve();
  arrive = Math.max(key.atMs, clock + used);
  start = arrive - used;
  if (repaired) qa = analyzeClearance(moveCurves(plan, n, start, used), arrive, { ...qaOptions, startMs: start, endMs: arrive });
  if (swaps) repairs.push(`Key ${k + 1}: ${swaps} crossing pair(s) swapped targets.`);
  if (bumps) repairs.push(`Key ${k + 1}: ${bumps} drone(s) moved to higher altitude lanes to clear crossing paths.`);
  if (used > requested) warnings.push(`Key ${k + 1}: transition extended from ${requested} ms to ${used} ms to respect 8 m/s horizontal / 4 m/s vertical / 4 m/s².`);
  if (arrive > key.atMs) warnings.push(`Key ${k + 1}: formation completes ${arrive - key.atMs} ms after its ${key.atMs} ms key.`);
  const remaining = qa?.violationCount ?? 0;
  if (remaining) warnings.push(`Key ${k + 1}: ${remaining} drone pair(s) still closer than ${reportedMinC} m after repair (worst ${qa!.worstClearanceM} m).`);
  const transition: FormationTransitionReport = {
    key: k, requestedMs: requested, usedMs: used, startMs: start, arriveMs: arrive, lateMs: Math.max(0, arrive - key.atMs),
    laneBumps: bumps, remainingViolations: remaining, worstClearanceM: qa?.worstClearanceM ?? Infinity,
  };
  const next = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) next[i * 3 + a] = slots.points[perm[i] * 3 + a];
  return {
    warnings, repairs, qa, transition, moving: plan.moving, cps: plan.cps, next,
    bytes: plan.cps.byteLength + next.byteLength + plan.moving.byteLength + 1024,
  };
}

/**
 * Compile a procedural (`'sf-formations-1'`) drone group into a validated `SfTrajectory` + compile report.
 * Deterministic: identical inputs always give a bit-identical trajectory.
 */
export function compileFormationGroup(group: SpectacleDroneGroup, options: FormationCompileOptions = {}): CompiledFormation {
  const n = Math.max(1, Math.min(2048, Math.floor(group.count)));
  const scale = clampNum(group.scale, 0.1, 10, 1);
  const minC = clampNum(options.minClearanceM ?? group.minClearanceM, 0.5, 10, CLEARANCE_DEFAULT_M);
  // `M-R2-1`: plan in trajectory-frame units using `minC / scale` so world-scaled distances honour `minC`.
  const effMinC = minC / scale;
  const formation = group.formation;
  const keys = [...(formation?.keys ?? [])].sort((a, b) => a.atMs - b.atMs);
  const seed = (formation?.seed ?? 1) >>> 0;
  const origin = group.originM;
  const repair = options.repair !== false;
  const laneStep = effMinC * 1.25 + 0.5 / scale;
  const report: FormationCompileReport = {
    algorithm: FORMATION_ALGORITHM, droneCount: n, durationMs: 0, minClearanceM: minC, transitions: [], repairs: [], warnings: [],
    remainingViolations: 0, qa: [],
  };
  if (formation && formation.algorithm !== FORMATION_ALGORITHM) report.warnings.push(`Unknown formation algorithm "${String(formation.algorithm)}"; using ${FORMATION_ALGORITHM}.`);
  const segments: SfTrajectorySegmentInput[][] = Array.from({ length: n }, () => []);
  const colors: Array<{ atMs: number; rgb: [number, number, number] }> = [];
  let current = padSlots(n, effMinC);
  let clock = 0;
  const hold = (untilMs: number) => {
    if (untilMs <= clock) return;
    for (let i = 0; i < n; i++) {
      segments[i].push({ t0Ms: clock, durMs: untilMs - clock, degree: 0, points: [current[i * 3], current[i * 3 + 1], current[i * 3 + 2]] });
    }
    clock = untilMs;
  };
  keys.forEach((key, k) => {
    const keySeed = (seed + Math.imul(k + 1, 0x9e3779b1)) >>> 0;
    const rgb = key.rgb.map((c) => linearToSrgbByte(c)) as [number, number, number];
    if (k === 0 && key.atMs <= 0) {
      const slots = formationSlots(key, n, keySeed, effMinC, origin, scale);
      report.warnings.push(...slots.warnings);
      if (slots.scale > 1) report.repairs.push(spreadRepair(k, key, slots.scale, minC));
      // `M-R3-2`: analyze the opening / static formation too so single-key sequences never hide clearance violations.
      const openQa = analyzeClearance(staticCurves(slots.points, n), 1, { minClearanceM: minC, scale, startMs: 0, endMs: 1, maxPairs: 4096 });
      report.qa.push(openQa);
      report.remainingViolations += openQa.violationCount;
      if (openQa.violationCount > 0) {
        report.warnings.push(`Key 1: ${openQa.violationCount} drone pair(s) still closer than ${minC} m in opening formation (worst ${openQa.worstClearanceM} m).`);
      }
      // The show opens already in formation 1.
      current = slots.points;
      colors.push({ atMs: 0, rgb });
      return;
    }
    // `M5`: per-transition cache — editing one key (or appending one) only re-plans the transitions it changes.
    const cacheKey = transitionCacheKey(current, key, k, n, keySeed, minC, scale, origin, clock, repair, options.assignment);
    let tr = transitionCacheGet(cacheKey);
    if (!tr) {
      tr = planTransition(current, key, k, n, keySeed, minC, scale, origin, clock, repair, laneStep, options.assignment);
      transitionCacheSet(cacheKey, tr);
    }
    report.warnings.push(...tr.warnings);
    report.repairs.push(...tr.repairs);
    report.remainingViolations += tr.transition.remainingViolations;
    if (tr.qa) report.qa.push(tr.qa);
    report.transitions.push({ ...tr.transition });
    const start = tr.transition.startMs;
    const used = tr.transition.usedMs;
    const arrive = tr.transition.arriveMs;
    hold(start);
    const half = Math.floor(used / 2);
    for (let i = 0; i < n; i++) {
      const o = i * 24;
      if (tr.moving[i]) {
        segments[i].push({ t0Ms: start, durMs: half, degree: 3, points: tr.cps.subarray(o, o + 12) });
        segments[i].push({ t0Ms: start + half, durMs: used - half, degree: 3, points: tr.cps.subarray(o + 12, o + 24) });
      } else {
        segments[i].push({ t0Ms: start, durMs: used, degree: 0, points: [current[i * 3], current[i * 3 + 1], current[i * 3 + 2]] });
      }
    }
    clock = arrive;
    current = tr.next;
    if (!colors.length) colors.push({ atMs: 0, rgb });
    else colors.push({ atMs: start, rgb: colors[colors.length - 1].rgb }, { atMs: arrive, rgb });
  });
  if (!colors.length) colors.push({ atMs: 0, rgb: [255, 255, 255] });
  hold(Math.max(clock + FORMATION_TAIL_MS, 1000));
  const durationMs = clock;
  if (durationMs > SFTJ_MAX_DURATION_MS) throw new Error(`The formation sequence runs ${durationMs} ms (limit ${SFTJ_MAX_DURATION_MS} ms).`);
  report.durationMs = durationMs;

  // Light keys (shared by every drone): step-hold the previous colour to the move start, then fade to the new one.
  const lights: Array<{ tMs: number; rgb: [number, number, number]; mode: 0 | 1 }> = [];
  colors.forEach((c, i) => {
    const t = Math.min(durationMs - (durationMs % SFTJ_LIGHT_QUANTUM_MS), round20(c.atMs));
    const mode: 0 | 1 = i > 0 && i % 2 === 0 ? 1 : 0;
    const last = lights[lights.length - 1];
    if (last && t <= last.tMs) {
      last.rgb = c.rgb;
      return;
    }
    lights.push({ tMs: t, rgb: c.rgb, mode });
  });

  const drones: SfTrajectoryDroneInput[] = segments.map((segs, i) => {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const s of segs) {
      for (let p = 0; p <= s.degree; p++) {
        const x = s.points[p * 3], y = s.points[p * 3 + 1], z = s.points[p * 3 + 2];
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
    }
    if (Math.max(maxX - minX, maxY - minY, maxZ - minZ) > 654) {
      throw new Error(`Drone ${i + 1} spans more than 654 m across the formation sequence (.sf-trajectory range ±327 m).`);
    }
    const c = (lo: number, hi: number) => Math.round(((lo + hi) / 2) * 100) / 100;
    return { id: i + 1, originM: [c(minX, maxX), c(minY, maxY), c(minZ, maxZ)], segments: segs, lights };
  });
  return { trajectory: buildSfTrajectory(drones, durationMs), report };
}

/** Stable cache key of everything `compileFormationGroup` reads from a group. */
export function formationCacheKey(group: SpectacleDroneGroup): string {
  return JSON.stringify([group.count, group.minClearanceM, group.scale, group.originM, group.formation ?? null]);
}
