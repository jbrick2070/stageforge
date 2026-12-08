import { elevateBezier, restrictBezier, type SfTrajectory, trajectorySegmentPoints } from './sfTrajectory';

/**
 * Wave F4 continuous Bézier clearance QA (`FL8`, lazy chunk; pure — no clocks, no randomness, no I/O).
 *
 * Broad phase (time windows + sweep-and-prune): time is cut into fixed windows (default 500 ms). Inside each window
 * every drone's path is split at its segment breakpoints into window-restricted Bézier pieces (built once per drone per
 * window); the AABB of their control polygons is the drone's swept box for that window. The boxes are sorted along
 * the axis of widest overall spread (the order is kept between windows and repaired by insertion sort, near-linear
 * because drones barely move between windows) and swept: a drone is only compared with later drones whose box starts
 * within its own box end `+ minClearanceM`, and a pair becomes a candidate when the boxes, each grown by
 * `minClearanceM / 2`, overlap on all three axes. Focused re-checks (`focus`) only sweep pairs touching a flagged
 * drone. There is no spatial grid — the sweep alone bounds the candidate set.
 *
 * Narrow phase: for each candidate pair the two piece lists are merged; on every common sub-interval both curves are
 * elevated to a common degree and SUBTRACTED, giving the exact relative curve `r(t) = pA(t) − pB(t)` (itself a
 * Bézier). Its control-polygon hull bounds `r`, so whenever the hull AABB's distance from the origin exceeds
 * `minClearanceM` (or the best distance found so far) the interval is pruned after measuring `|r|` at its start.
 * Otherwise it is split by de Casteljau until `<= 5 ms`; there the exact closed-form minimum of the chords
 * `r(t₀) → r(t½) → r(t₁)` is taken (exact for linear relative motion, which formation moves are). Every reported
 * distance — including `worstClearanceM` — is a MEASURED separation, never a hull lower bound. Unlike fixed-rate
 * sampling this catches a fast crossing between two 100 ms ticks.
 *
 * PREVIEW QA ONLY — NOT FLIGHT CERTIFICATION. It never exports, transmits or flies anything.
 */

export const CLEARANCE_DISCLAIMER = 'Preview QA only — not flight certification';
export const CLEARANCE_DEFAULT_M = 1.5;
export const CLEARANCE_MIN_M = 0.5;
export const CLEARANCE_MAX_M = 10;
export const CLEARANCE_LEAF_MS = 5;
export const CLEARANCE_WINDOW_MS = 500;
export const CLEARANCE_MAX_CELL_M = 10;

export interface ClearancePair {
  droneA: number;
  droneB: number;
  atMs: number;
  distanceM: number;
}

export interface ClearanceQaReport {
  disclaimer: typeof CLEARANCE_DISCLAIMER;
  minClearanceM: number;
  passed: boolean;
  /** Smallest MEASURED separation over all candidate pairs (`Infinity` when no pair came within the broad phase). */
  worstClearanceM: number;
  /** Distinct drone pairs closer than `minClearanceM`. */
  violationCount: number;
  worstPairs: ClearancePair[];
  /** Narrow-phase pair × window checks performed. */
  checkedPairs: number;
}

/**
 * Curve source the QA walks. `SfTrajectory` satisfies it via `trajectoryCurves`; the formation planner provides its
 * own float64 move curves. Before a drone's first segment it holds P0; between / after segments it holds the previous
 * end point. Segments of one drone must be sorted and non-overlapping.
 */
export interface ClearanceCurves {
  readonly droneCount: number;
  readonly segStart: ArrayLike<number>;
  readonly segCount: ArrayLike<number>;
  readonly segT0: ArrayLike<number>;
  readonly segDur: ArrayLike<number>;
  readonly segDegree: ArrayLike<number>;
  /** Write `(degree + 1) × 3` control points (metres) of absolute segment `seg`; returns the degree. */
  points(seg: number, out: Float64Array): number;
  /** Optional reported drone ids (defaults to the drone index). */
  readonly ids?: ArrayLike<number>;
}

export interface ClearanceQaOptions {
  minClearanceM?: number;
  /** Group world scale (`0.1..10`, default `1`): positions are checked as scaled by `scale` and distances reported in world metres (`M-R2-1`). */
  scale?: number;
  /** Worst pairs to list (default 16, max 4096). */
  maxPairs?: number;
  /** Analyzed time range (default: the whole trajectory). */
  startMs?: number;
  endMs?: number;
  windowMs?: number;
  /** Only check pairs with at least one flagged drone (incremental re-checks after a repair). */
  focus?: ArrayLike<number>;
}

export function trajectoryCurves(traj: SfTrajectory): ClearanceCurves {
  return {
    droneCount: traj.droneCount,
    segStart: traj.segStart,
    segCount: traj.segCount,
    segT0: traj.segT0,
    segDur: traj.segDur,
    segDegree: traj.segDegree,
    ids: traj.ids,
    points: (seg, out) => trajectorySegmentPoints(traj, seg, out),
  };
}

const clampClearance = (v: number | undefined) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(CLEARANCE_MAX_M, Math.max(CLEARANCE_MIN_M, v)) : CLEARANCE_DEFAULT_M;
const clampScale = (v: number | undefined) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(10, Math.max(0.1, v)) : 1;

/** Last segment index of drone `d` with `t0 <= t` (or its first segment). */
function segmentAt(c: ClearanceCurves, d: number, t: number): number {
  const lo = c.segStart[d];
  let a = lo;
  let b = lo + c.segCount[d] - 1;
  if (c.segT0[lo] > t) return lo;
  while (a < b) {
    const mid = (a + b + 1) >> 1;
    if (c.segT0[mid] <= t) a = mid;
    else b = mid - 1;
  }
  return a;
}

// ---------- per-window piece cache ----------

/** Growable flat store of window-restricted pieces: `[t0, t1)`, degree and 8 × 3 control points each. */
class PieceStore {
  t0 = new Float64Array(1024);
  t1 = new Float64Array(1024);
  deg = new Uint8Array(1024);
  pts = new Float64Array(1024 * 24);
  size = 0;

  reset(): void {
    this.size = 0;
  }

  push(t0: number, t1: number): number {
    if (this.size === this.t0.length) {
      const cap = this.size * 2;
      const grow = <T extends Float64Array | Uint8Array>(a: T, n: number): T => {
        const next = new (a.constructor as new (n: number) => T)(n);
        next.set(a);
        return next;
      };
      this.t0 = grow(this.t0, cap);
      this.t1 = grow(this.t1, cap);
      this.deg = grow(this.deg, cap);
      this.pts = grow(this.pts, cap * 24);
    }
    const i = this.size++;
    this.t0[i] = t0;
    this.t1[i] = t1;
    return i;
  }
}

const segPts = new Float64Array(24);
const restrictOut = new Float64Array(24);
const holdPt = new Float64Array(3);

/** Append drone `d`'s pieces covering `[ta, tb]` to `store`; returns the AABB in `box[o..o+5]`. */
function buildPieces(c: ClearanceCurves, d: number, ta: number, tb: number, store: PieceStore, box: Float64Array, o: number): void {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const hi = c.segStart[d] + c.segCount[d];
  let s = segmentAt(c, d, ta);
  let cursor = ta;
  const emit = (t0: number, t1: number, deg: number, src: Float64Array) => {
    const i = store.push(t0, t1);
    store.deg[i] = deg;
    const off = i * 24;
    for (let k = 0; k <= deg; k++) {
      const x = src[k * 3], y = src[k * 3 + 1], z = src[k * 3 + 2];
      store.pts[off + k * 3] = x;
      store.pts[off + k * 3 + 1] = y;
      store.pts[off + k * 3 + 2] = z;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  };
  let deg = c.points(s, segPts);
  if (cursor < c.segT0[s]) {
    // Hold P0 before the drone's first segment.
    const end = Math.min(tb, c.segT0[s]);
    emit(cursor, end, 0, segPts);
    cursor = end;
  }
  while (cursor < tb) {
    const t0 = c.segT0[s];
    const t1 = t0 + c.segDur[s];
    if (cursor < t1) {
      const end = Math.min(tb, t1);
      if (deg === 0) emit(cursor, end, 0, segPts);
      else {
        restrictBezier(segPts, deg, Math.max(0, (cursor - t0) / (t1 - t0)), Math.min(1, (end - t0) / (t1 - t0)), restrictOut);
        emit(cursor, end, deg, restrictOut);
      }
      cursor = end;
      if (cursor >= tb) break;
    }
    const nextT0 = s + 1 < hi ? c.segT0[s + 1] : Infinity;
    if (cursor < nextT0) {
      // Gap or tail: hold this segment's end point.
      const e = deg * 3;
      holdPt[0] = segPts[e]; holdPt[1] = segPts[e + 1]; holdPt[2] = segPts[e + 2];
      const end = Math.min(tb, nextT0);
      emit(cursor, end, 0, holdPt);
      cursor = end;
      if (cursor >= tb) break;
    }
    s++;
    deg = c.points(s, segPts);
  }
  box[o] = minX; box[o + 1] = minY; box[o + 2] = minZ; box[o + 3] = maxX; box[o + 4] = maxY; box[o + 5] = maxZ;
}

/** Conservative AABB of drone `d` over `[ta, tb]`: the unrestricted control points of every overlapping segment. */
function rawBox(c: ClearanceCurves, d: number, ta: number, tb: number, box: Float64Array, o: number): void {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const hi = c.segStart[d] + c.segCount[d];
  for (let s = segmentAt(c, d, ta); s < hi; s++) {
    if (s > c.segStart[d] && c.segT0[s] > tb) break;
    const deg = c.points(s, segPts);
    for (let k = 0; k <= deg; k++) {
      const x = segPts[k * 3], y = segPts[k * 3 + 1], z = segPts[k * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  box[o] = minX; box[o + 1] = minY; box[o + 2] = minZ; box[o + 3] = maxX; box[o + 4] = maxY; box[o + 5] = maxZ;
}

// ---------- narrow phase ----------

const MAX_DEPTH = 40;
/** Per-depth relative-curve buffers (zero allocation in the recursion). */
const depthBuffers: Float64Array[] = Array.from({ length: MAX_DEPTH + 2 }, () => new Float64Array(24));
const work = new Float64Array(24);

interface PairState {
  minC: number;
  best: number;
  bestT: number;
}

const segMinOut = new Float64Array(2);

/** Exact minimum distance from the origin to the segment `a → b` (`out = [distance, parameter]`). */
function segmentMin(ax: number, ay: number, az: number, bx: number, by: number, bz: number, out: Float64Array): void {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len2 = dx * dx + dy * dy + dz * dz;
  let u = len2 > 0 ? -(ax * dx + ay * dy + az * dz) / len2 : 0;
  if (u < 0) u = 0; else if (u > 1) u = 1;
  const x = ax + dx * u, y = ay + dy * u, z = az + dz * u;
  out[0] = Math.sqrt(x * x + y * y + z * z);
  out[1] = u;
}

/** Recursive hull-pruned subdivision of the relative curve `r` (degree `deg`) over `[ta, tb]`. */
function narrow(r: Float64Array, deg: number, ta: number, tb: number, depth: number, st: PairState): void {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let p = 0; p <= deg; p++) {
    const x = r[p * 3], y = r[p * 3 + 1], z = r[p * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const gx = minX > 0 ? minX : maxX < 0 ? -maxX : 0;
  const gy = minY > 0 ? minY : maxY < 0 ? -maxY : 0;
  const gz = minZ > 0 ? minZ : maxZ < 0 ? -maxZ : 0;
  const hullDist = Math.sqrt(gx * gx + gy * gy + gz * gz);
  if (hullDist > st.minC || hullDist >= st.best) {
    // Pruned: still record the MEASURED separation at the interval start (keeps `worstClearanceM` a real distance).
    const d0 = Math.hypot(r[0], r[1], r[2]);
    if (d0 < st.best) { st.best = d0; st.bestT = ta; }
    return;
  }
  if (deg <= 1) {
    const e = deg * 3;
    segmentMin(r[0], r[1], r[2], r[e], r[e + 1], r[e + 2], segMinOut);
    if (segMinOut[0] < st.best) { st.best = segMinOut[0]; st.bestT = ta + (tb - ta) * segMinOut[1]; }
    return;
  }
  // `M-R3-1`: upper bound on the curve's deviation from its chord `P0 → P_deg` (convex-hull flatness theorem).
  // A wild high-curvature piece (e.g. a 4 ms cubic crossing the origin) keeps subdividing past 5 ms until flat!
  const e = deg * 3;
  const x0 = r[0], y0 = r[1], z0 = r[2];
  const dx = r[e] - x0, dy = r[e + 1] - y0, dz = r[e + 2] - z0;
  let maxDev = 0;
  for (let p = 1; p < deg; p++) {
    const frac = p / deg;
    const dev = Math.hypot(r[p * 3] - (x0 + dx * frac), r[p * 3 + 1] - (y0 + dy * frac), r[p * 3 + 2] - (z0 + dz * frac));
    if (dev > maxDev) maxDev = dev;
  }
  if ((tb - ta <= CLEARANCE_LEAF_MS && maxDev <= 1e-3) || depth >= MAX_DEPTH) {
    // Leaf (`<= 5 ms` AND chord-flat within 1 mm, or max depth): exact minimum of the two chords through r(t½).
    const w = work;
    for (let i = 0; i < (deg + 1) * 3; i++) w[i] = r[i];
    for (let k = deg; k > 0; k--) for (let i = 0; i < k * 3; i++) w[i] += (w[i + 3] - w[i]) * 0.5;
    const mx = w[0], my = w[1], mz = w[2];
    const mid = (ta + tb) / 2;
    segmentMin(x0, y0, z0, mx, my, mz, segMinOut);
    if (segMinOut[0] < st.best) { st.best = segMinOut[0]; st.bestT = ta + (mid - ta) * segMinOut[1]; }
    segmentMin(mx, my, mz, r[e], r[e + 1], r[e + 2], segMinOut);
    if (segMinOut[0] < st.best) { st.best = segMinOut[0]; st.bestT = mid + (tb - mid) * segMinOut[1]; }
    return;
  }
  // Split at 0.5: left half into the next depth buffer, right half in place. The left recursion only touches deeper
  // buffers, so the right half in `r` survives it.
  const left = depthBuffers[depth + 1];
  const n = deg + 1;
  const w = work;
  for (let i = 0; i < n * 3; i++) w[i] = r[i];
  for (let k = 0; k < n; k++) {
    const m = n - 1 - k;
    left[k * 3] = w[0]; left[k * 3 + 1] = w[1]; left[k * 3 + 2] = w[2];
    r[m * 3] = w[m * 3]; r[m * 3 + 1] = w[m * 3 + 1]; r[m * 3 + 2] = w[m * 3 + 2];
    for (let i = 0; i < m * 3; i++) w[i] += (w[i + 3] - w[i]) * 0.5;
  }
  const mid = (ta + tb) / 2;
  narrow(left, deg, ta, mid, depth + 1, st);
  narrow(r, deg, mid, tb, depth + 1, st);
}

const pa = new Float64Array(24);
const pb = new Float64Array(24);
const ea = new Float64Array(24);
const eb = new Float64Array(24);

/** Piece `i` of `store` restricted to `[x, y]` into `out`; returns its degree. */
function pieceOn(store: PieceStore, i: number, x: number, y: number, out: Float64Array): number {
  const deg = store.deg[i];
  const t0 = store.t0[i];
  const t1 = store.t1[i];
  const src = store.pts.subarray(i * 24, i * 24 + 24);
  if (deg === 0 || (x <= t0 && y >= t1) || t1 <= t0) {
    for (let k = 0; k < (deg + 1) * 3; k++) out[k] = src[k];
    return deg;
  }
  restrictBezier(src, deg, (x - t0) / (t1 - t0), (y - t0) / (t1 - t0), out);
  return deg;
}

/** Narrow-phase one pair over its cached window pieces; updates `st`. */
function checkPair(store: PieceStore, a0: number, a1: number, b0: number, b1: number, st: PairState): void {
  let i = a0;
  let j = b0;
  let prev = Math.max(store.t0[a0], store.t0[b0]);
  const r = depthBuffers[0];
  while (i < a1 && j < b1) {
    const next = Math.min(store.t1[i], store.t1[j]);
    if (next > prev) {
      const degA = pieceOn(store, i, prev, next, pa);
      const degB = pieceOn(store, j, prev, next, pb);
      const deg = degA > degB ? degA : degB;
      const A = degA === deg ? pa : (elevateBezier(pa, degA, deg, ea), ea);
      const B = degB === deg ? pb : (elevateBezier(pb, degB, deg, eb), eb);
      for (let k = 0; k < (deg + 1) * 3; k++) r[k] = A[k] - B[k];
      narrow(r, deg, prev, next, 0, st);
    }
    prev = next;
    if (store.t1[i] <= next) i++;
    if (store.t1[j] <= next) j++;
  }
}

const NOT_BUILT = 0xffffffff;
const scratchBox = new Float64Array(6);

/** Continuous clearance QA over any curve set (see module doc). */
export function analyzeClearance(curves: ClearanceCurves, durationMs: number, options: ClearanceQaOptions = {}): ClearanceQaReport {
  const scale = clampScale(options.scale);
  const reportedMinC = clampClearance(options.minClearanceM);
  // Check in trajectory-frame units so `|pA − pB| · scale < reportedMinC` ⇔ `|pA − pB| < reportedMinC / scale` (`M-R2-1`).
  const minC = reportedMinC / scale;
  const maxPairs = Math.max(1, Math.min(4096, Math.floor(options.maxPairs ?? 16)));
  const N = curves.droneCount;
  const start = Math.max(0, Number.isFinite(options.startMs) ? options.startMs! : 0);
  const endRaw = Number.isFinite(options.endMs) ? options.endMs! : durationMs;
  const end = Math.max(start, endRaw);
  const windowMs = Math.max(20, Number.isFinite(options.windowMs) ? options.windowMs! : CLEARANCE_WINDOW_MS);
  const ids = curves.ids;
  const focus = options.focus;
  const worst = new Map<number, ClearancePair>();
  let worstClearance = Infinity;
  let checked = 0;
  const boxes = new Float64Array(N * 6);
  const pieceStart = new Uint32Array(N);
  const pieceEnd = new Uint32Array(N);
  const store = new PieceStore();
  const order = new Uint32Array(N);
  const rank = new Uint32Array(N);
  const keys = new Float64Array(N);
  let axis = -1;
  let curTa = start;
  let ensurePieces = (_d: number) => {};
  const st: PairState = { minC, best: Infinity, bestT: 0 };
  const half = minC / 2;
  const windows = end > start ? Math.ceil((end - start) / windowMs) : 1;
  for (let w = 0; w < windows; w++) {
    const ta = start + w * windowMs;
    const tb = end > start ? Math.min(end, ta + windowMs) : start;
    store.reset();
    curTa = ta;
    ensurePieces = (d: number) => {
      pieceStart[d] = store.size;
      buildPieces(curves, d, ta, tb, store, scratchBox, 0);
      pieceEnd[d] = store.size;
    };
    let spanX = 0, spanY = 0, spanZ = 0;
    let gMinX = Infinity, gMaxX = -Infinity, gMinY = Infinity, gMaxY = -Infinity, gMinZ = Infinity, gMaxZ = -Infinity;
    for (let d = 0; d < N; d++) {
      if (focus && !focus[d]) {
        // Unflagged drones only need a conservative box; their exact pieces are built on demand.
        rawBox(curves, d, ta, tb, boxes, d * 6);
        pieceStart[d] = NOT_BUILT;
      } else {
        pieceStart[d] = store.size;
        buildPieces(curves, d, ta, tb, store, boxes, d * 6);
        pieceEnd[d] = store.size;
      }
      const o = d * 6;
      gMinX = Math.min(gMinX, boxes[o]); gMaxX = Math.max(gMaxX, boxes[o + 3]);
      gMinY = Math.min(gMinY, boxes[o + 1]); gMaxY = Math.max(gMaxY, boxes[o + 4]);
      gMinZ = Math.min(gMinZ, boxes[o + 2]); gMaxZ = Math.max(gMaxZ, boxes[o + 5]);
    }
    spanX = gMaxX - gMinX; spanY = gMaxY - gMinY; spanZ = gMaxZ - gMinZ;
    // Sweep-and-prune along the widest axis (each pair is visited once; no hash set needed). The order is kept across
    // windows and repaired by insertion sort, which is near-linear because drones barely move between windows.
    const nextAxis = spanX >= spanY && spanX >= spanZ ? 0 : spanY >= spanZ ? 1 : 2;
    if (nextAxis !== axis) {
      axis = nextAxis;
      for (let d = 0; d < N; d++) order[d] = d;
    }
    for (let d = 0; d < N; d++) keys[d] = boxes[d * 6 + axis];
    let maxExtent = 0;
    for (let d = 0; d < N; d++) maxExtent = Math.max(maxExtent, boxes[d * 6 + 3 + axis] - boxes[d * 6 + axis]);
    for (let i = 1; i < N; i++) {
      const v = order[i];
      const kv = keys[v];
      let j = i - 1;
      while (j >= 0 && (keys[order[j]] > kv || (keys[order[j]] === kv && order[j] > v))) {
        order[j + 1] = order[j];
        j--;
      }
      order[j + 1] = v;
    }
    const visit = (a: number, b: number) => {
      const oa = a * 6;
      const ob = b * 6;
      // Expanded-box overlap test (each box grown by minC / 2).
      if (boxes[oa] - half > boxes[ob + 3] + half || boxes[ob] - half > boxes[oa + 3] + half) return;
      if (boxes[oa + 1] - half > boxes[ob + 4] + half || boxes[ob + 1] - half > boxes[oa + 4] + half) return;
      if (boxes[oa + 2] - half > boxes[ob + 5] + half || boxes[ob + 2] - half > boxes[oa + 5] + half) return;
      narrowPair(a, b);
    };
    if (!focus) {
      for (let oi = 0; oi < N; oi++) {
        const a = order[oi];
        const reach = boxes[a * 6 + 3 + axis] + minC;
        for (let oj = oi + 1; oj < N; oj++) {
          const b = order[oj];
          if (boxes[b * 6 + axis] > reach) break;
          visit(a, b);
        }
      }
    } else {
      for (let oi = 0; oi < N; oi++) rank[order[oi]] = oi;
      for (let f = 0; f < N; f++) {
        if (!focus[f]) continue;
        const pos = rank[f];
        const reach = boxes[f * 6 + 3 + axis] + minC;
        for (let oj = pos + 1; oj < N; oj++) {
          const b = order[oj];
          if (boxes[b * 6 + axis] > reach) break;
          visit(f, b);
        }
        // Earlier drones: their max can reach us only if their min is within maxExtent + minC (focused ones scan forward).
        const floor = boxes[f * 6 + axis] - maxExtent - minC;
        for (let oj = pos - 1; oj >= 0; oj--) {
          const b = order[oj];
          if (boxes[b * 6 + axis] < floor) break;
          if (focus[b]) continue;
          if (boxes[b * 6 + 3 + axis] + minC < boxes[f * 6 + axis]) continue;
          visit(b, f);
        }
      }
    }
  }
  function narrowPair(a: number, b: number): void {
    checked++;
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    if (pieceStart[lo] === NOT_BUILT) ensurePieces(lo);
    if (pieceStart[hi] === NOT_BUILT) ensurePieces(hi);
    st.best = Infinity;
    st.bestT = curTa;
    checkPair(store, pieceStart[lo], pieceEnd[lo], pieceStart[hi], pieceEnd[hi], st);
    if (st.best < worstClearance) worstClearance = st.best;
    if (st.best < minC) {
      const key = lo * 4096 + hi;
      const distWorld = st.best * scale;
      const prev = worst.get(key);
      if (!prev || distWorld < prev.distanceM) {
        worst.set(key, {
          droneA: ids ? ids[lo] : lo, droneB: ids ? ids[hi] : hi,
          atMs: Math.round(st.bestT * 1000) / 1000, distanceM: Math.round(distWorld * 10000) / 10000,
        });
      }
    }
  }
  const pairs = [...worst.values()].sort((x, y) => x.distanceM - y.distanceM || x.atMs - y.atMs || x.droneA - y.droneA || x.droneB - y.droneB);
  return {
    disclaimer: CLEARANCE_DISCLAIMER,
    minClearanceM: reportedMinC,
    passed: pairs.length === 0,
    worstClearanceM: Number.isFinite(worstClearance) ? Math.round(worstClearance * scale * 10000) / 10000 : Infinity,
    violationCount: pairs.length,
    worstPairs: pairs.slice(0, maxPairs),
    checkedPairs: checked,
  };
}

/** Continuous clearance QA of a decoded `.sf-trajectory` (positions in the trajectory frame). */
export function analyzeTrajectoryClearance(traj: SfTrajectory, options: ClearanceQaOptions = {}): ClearanceQaReport {
  return analyzeClearance(trajectoryCurves(traj), traj.durationMs, options);
}
