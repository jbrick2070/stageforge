/**
 * Wave F4 `.sf-trajectory` v1 binary codec + exact CPU evaluator (lazy chunk; `0 B` in the startup closures).
 *
 * Little-endian layout (all offsets in bytes):
 *  - header (32): magic "SFTJ" (4) · version u16 = 1 · flags u16 · droneCount u32 (1..2048) · durationMs u32
 *    (<= 3,600,000) · segmentCount u32 · ctrlPointCount u32 · lightKeyCount u32 · reserved u32 (= 0);
 *  - drone directory (32 / drone): id u32 · originM f32×3 · segStart u32 · segCount u32 · lightStart u32 · lightCount u32;
 *  - segments (16): t0Ms u32 · durMs u32 · degree u8 ∈ {0, 1, 3, 7} · ctrlCount u8 · pad u16 (= 0) · ctrlStart u32.
 *    A drone's FIRST segment stores P0 + `degree` points (`degree + 1`); every later segment shares P0 with the
 *    previous segment's final point and stores only `degree` points (0 for a hover);
 *  - control points (6): i16×3 at a 1 cm quantum relative to the drone origin (±327.67 m);
 *  - light keys (8): tMs u32 (multiple of 20 ms) · r, g, b u8 (sRGB) · mode u8 (0 = step, 1 = linear).
 *
 * Every count and the exact byte length are checked with overflow-safe arithmetic BEFORE any typed array is allocated.
 * VIRTUAL PREVIEW ONLY: a trajectory drives the Studio swarm preview and is never exported as a flight file.
 */

export const SFTJ_MAGIC = 'SFTJ';
export const SFTJ_VERSION = 1;
export const SFTJ_HEADER_BYTES = 32;
export const SFTJ_DRONE_BYTES = 32;
export const SFTJ_SEGMENT_BYTES = 16;
export const SFTJ_CTRL_BYTES = 6;
export const SFTJ_LIGHT_BYTES = 8;
/** Desktop default and absolute maximum (`sfTrajectoryAsset.bytes` schema cap). */
export const SFTJ_MAX_BYTES_DESKTOP = 25_165_824;
/** XR option (Quest memory budget). */
export const SFTJ_MAX_BYTES_XR = 16_777_216;
export const SFTJ_MAX_DRONES = 2048;
export const SFTJ_MAX_DURATION_MS = 3_600_000;
export const SFTJ_LIGHT_QUANTUM_MS = 20;
export const SFTJ_CTRL_QUANTUM_M = 0.01;
export const SFTJ_DEGREES: readonly number[] = Object.freeze([0, 1, 3, 7]);
/** Origins farther than this from the group pivot are rejected (non-finite / absurd values). */
export const SFTJ_MAX_ORIGIN_M = 10_000;

const MAGIC_BYTES = [0x53, 0x46, 0x54, 0x4a];

export type SfTrajectoryErrorCode = 'type' | 'size' | 'magic' | 'version' | 'range' | 'order' | 'degree' | 'bounds' | 'value';

export class SfTrajectoryError extends Error {
  constructor(message: string, readonly code: SfTrajectoryErrorCode) {
    super(message);
    this.name = 'SfTrajectoryError';
  }
}

/** Decoded (or built) trajectory: struct-of-arrays mirroring the file, plus derived control-point indices. */
export interface SfTrajectory {
  readonly version: 1;
  readonly flags: number;
  readonly droneCount: number;
  readonly durationMs: number;
  readonly ids: Uint32Array;
  /** Drone origins `[x, y, z]` (metres, f32). */
  readonly origins: Float32Array;
  readonly segStart: Uint32Array;
  readonly segCount: Uint32Array;
  readonly lightStart: Uint32Array;
  readonly lightCount: Uint32Array;
  readonly segT0: Uint32Array;
  readonly segDur: Uint32Array;
  readonly segDegree: Uint8Array;
  readonly segCtrlCount: Uint8Array;
  readonly segCtrlStart: Uint32Array;
  /** Control points `[x, y, z]` in centimetres relative to the owning drone origin. */
  readonly ctrl: Int16Array;
  readonly lightT: Uint32Array;
  /** sRGB `[r, g, b]` per key. */
  readonly lightRgb: Uint8Array;
  readonly lightMode: Uint8Array;
  /** Derived: control-point index of each segment's P0 (shared with the previous segment's last point). */
  readonly segP0: Uint32Array;
  /** Derived: control-point index of each segment's P1 (first stored point after P0). */
  readonly segRest: Uint32Array;
  /** Derived: owning drone of each segment. */
  readonly segDrone: Uint32Array;
}

export interface SfTrajectoryDecodeOptions {
  /** Byte cap (default and maximum 24 MiB; pass `SFTJ_MAX_BYTES_XR` for XR). */
  maxBytes?: number;
}

const fail = (message: string, code: SfTrajectoryErrorCode): never => {
  throw new SfTrajectoryError(message, code);
};

/** Overflow-safe exact byte length (all inputs are u32, so the float64 sum is exact below 2^53). */
export function sfTrajectoryByteLength(droneCount: number, segmentCount: number, ctrlPointCount: number, lightKeyCount: number): number {
  return SFTJ_HEADER_BYTES + SFTJ_DRONE_BYTES * droneCount + SFTJ_SEGMENT_BYTES * segmentCount
    + SFTJ_CTRL_BYTES * ctrlPointCount + SFTJ_LIGHT_BYTES * lightKeyCount;
}

function clampMaxBytes(maxBytes: number | undefined): number {
  if (maxBytes === undefined || !Number.isFinite(maxBytes)) return SFTJ_MAX_BYTES_DESKTOP;
  return Math.max(SFTJ_HEADER_BYTES, Math.min(SFTJ_MAX_BYTES_DESKTOP, Math.floor(maxBytes)));
}

/**
 * Validate every cross-array rule (shared by the decoder and the builder/encoder) and derive `segP0` / `segRest` /
 * `segDrone`. Throws `SfTrajectoryError`.
 */
function finalize(t: Omit<SfTrajectory, 'segP0' | 'segRest' | 'segDrone'>): SfTrajectory {
  const N = t.droneCount;
  const S = t.segT0.length;
  const C = t.ctrl.length / 3;
  const K = t.lightT.length;
  if (!Number.isInteger(N) || N < 1 || N > SFTJ_MAX_DRONES) fail(`droneCount ${N} is outside 1..${SFTJ_MAX_DRONES}.`, 'range');
  if (!Number.isInteger(t.durationMs) || t.durationMs < 0 || t.durationMs > SFTJ_MAX_DURATION_MS) {
    fail(`durationMs ${t.durationMs} is outside 0..${SFTJ_MAX_DURATION_MS}.`, 'range');
  }
  const segP0 = new Uint32Array(S);
  const segRest = new Uint32Array(S);
  const segDrone = new Uint32Array(S);
  const owned = new Uint8Array(S);
  const ids = new Set<number>();
  for (let d = 0; d < N; d++) {
    if (ids.has(t.ids[d])) fail(`drone id ${t.ids[d]} is duplicated.`, 'value');
    ids.add(t.ids[d]);
    for (let a = 0; a < 3; a++) {
      const o = t.origins[d * 3 + a];
      if (!Number.isFinite(o) || Math.abs(o) > SFTJ_MAX_ORIGIN_M) fail(`drone ${d} origin is not finite / within ±${SFTJ_MAX_ORIGIN_M} m.`, 'value');
    }
    const s0 = t.segStart[d];
    const sc = t.segCount[d];
    if (sc < 1) fail(`drone ${d} has no segments.`, 'bounds');
    if (s0 + sc > S) fail(`drone ${d} segment range exceeds segmentCount.`, 'bounds');
    const l0 = t.lightStart[d];
    const lc = t.lightCount[d];
    if (l0 + lc > K) fail(`drone ${d} light range exceeds lightKeyCount.`, 'bounds');
    let prevEnd = 0;
    let prevLast = 0;
    for (let s = s0; s < s0 + sc; s++) {
      if (owned[s]) fail(`segment ${s} is shared by two drones.`, 'bounds');
      owned[s] = 1;
      segDrone[s] = d;
      const deg = t.segDegree[s];
      if (deg !== 0 && deg !== 1 && deg !== 3 && deg !== 7) fail(`segment ${s} has invalid degree ${deg}.`, 'degree');
      const dur = t.segDur[s];
      const t0 = t.segT0[s];
      if (dur < 1) fail(`segment ${s} has zero duration.`, 'order');
      if (t0 + dur > t.durationMs) fail(`segment ${s} ends after durationMs.`, 'range');
      const first = s === s0;
      if (!first && t0 < prevEnd) fail(`segment ${s} overlaps or precedes the previous segment.`, 'order');
      const want = first ? deg + 1 : deg;
      if (t.segCtrlCount[s] !== want) fail(`segment ${s} ctrlCount ${t.segCtrlCount[s]} != ${want}.`, 'bounds');
      const cs = t.segCtrlStart[s];
      if (cs + want > C) fail(`segment ${s} control points exceed ctrlPointCount.`, 'bounds');
      if (first) {
        segP0[s] = cs;
        segRest[s] = cs + 1;
      } else {
        segP0[s] = prevLast;
        segRest[s] = cs;
      }
      prevLast = deg === 0 ? segP0[s] : segRest[s] + deg - 1;
      prevEnd = t0 + dur;
    }
    let prevT = -1;
    for (let k = l0; k < l0 + lc; k++) {
      const tk = t.lightT[k];
      if (tk % SFTJ_LIGHT_QUANTUM_MS !== 0) fail(`light key ${k} time ${tk} is not a multiple of ${SFTJ_LIGHT_QUANTUM_MS} ms.`, 'value');
      if (tk > t.durationMs) fail(`light key ${k} is after durationMs.`, 'range');
      if (tk <= prevT) fail(`light keys of drone ${d} are not strictly increasing.`, 'order');
      if (t.lightMode[k] > 1) fail(`light key ${k} has invalid mode ${t.lightMode[k]}.`, 'value');
      prevT = tk;
    }
  }
  return { ...t, segP0, segRest, segDrone } as SfTrajectory;
}

/** Decode `.sf-trajectory` bytes with pre-allocation validation (magic, version, counts, exact length, caps). */
export function decodeSfTrajectory(bytes: Uint8Array, options: SfTrajectoryDecodeOptions = {}): SfTrajectory {
  if (!(bytes instanceof Uint8Array)) fail('Trajectory input must be a Uint8Array.', 'type');
  const maxBytes = clampMaxBytes(options.maxBytes);
  const len = bytes.byteLength;
  if (len > maxBytes) fail(`Trajectory is ${len} bytes; the limit is ${maxBytes} bytes.`, 'size');
  if (len < SFTJ_HEADER_BYTES) fail('Trajectory is truncated (no header).', 'size');
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC_BYTES[i]) fail('Not an .sf-trajectory file (bad magic).', 'magic');
  const view = new DataView(bytes.buffer, bytes.byteOffset, len);
  const version = view.getUint16(4, true);
  if (version !== SFTJ_VERSION) fail(`Unsupported .sf-trajectory version ${version}.`, 'version');
  const flags = view.getUint16(6, true);
  const N = view.getUint32(8, true);
  const durationMs = view.getUint32(12, true);
  const S = view.getUint32(16, true);
  const C = view.getUint32(20, true);
  const K = view.getUint32(24, true);
  const reserved = view.getUint32(28, true);
  if (reserved !== 0) fail('Reserved header field must be 0.', 'value');
  if (N < 1 || N > SFTJ_MAX_DRONES) fail(`droneCount ${N} is outside 1..${SFTJ_MAX_DRONES}.`, 'range');
  if (durationMs > SFTJ_MAX_DURATION_MS) fail(`durationMs ${durationMs} exceeds ${SFTJ_MAX_DURATION_MS}.`, 'range');
  if (S < N) fail('segmentCount is smaller than droneCount.', 'range');
  const expected = sfTrajectoryByteLength(N, S, C, K);
  if (expected > maxBytes) fail(`Declared counts need ${expected} bytes (limit ${maxBytes}).`, 'size');
  if (expected !== len) fail(`Byte length ${len} does not match the declared counts (${expected}).`, 'size');

  // Only now (exact length verified, so every count is bounded by the input size) allocate.
  const ids = new Uint32Array(N);
  const origins = new Float32Array(N * 3);
  const segStart = new Uint32Array(N);
  const segCount = new Uint32Array(N);
  const lightStart = new Uint32Array(N);
  const lightCount = new Uint32Array(N);
  let o = SFTJ_HEADER_BYTES;
  for (let d = 0; d < N; d++, o += SFTJ_DRONE_BYTES) {
    ids[d] = view.getUint32(o, true);
    origins[d * 3] = view.getFloat32(o + 4, true);
    origins[d * 3 + 1] = view.getFloat32(o + 8, true);
    origins[d * 3 + 2] = view.getFloat32(o + 12, true);
    segStart[d] = view.getUint32(o + 16, true);
    segCount[d] = view.getUint32(o + 20, true);
    lightStart[d] = view.getUint32(o + 24, true);
    lightCount[d] = view.getUint32(o + 28, true);
  }
  const segT0 = new Uint32Array(S);
  const segDur = new Uint32Array(S);
  const segDegree = new Uint8Array(S);
  const segCtrlCount = new Uint8Array(S);
  const segCtrlStart = new Uint32Array(S);
  for (let s = 0; s < S; s++, o += SFTJ_SEGMENT_BYTES) {
    segT0[s] = view.getUint32(o, true);
    segDur[s] = view.getUint32(o + 4, true);
    segDegree[s] = view.getUint8(o + 8);
    segCtrlCount[s] = view.getUint8(o + 9);
    if (view.getUint16(o + 10, true) !== 0) fail(`segment ${s} padding must be 0.`, 'value');
    segCtrlStart[s] = view.getUint32(o + 12, true);
  }
  const ctrl = new Int16Array(C * 3);
  for (let i = 0; i < C * 3; i++, o += 2) ctrl[i] = view.getInt16(o, true);
  const lightT = new Uint32Array(K);
  const lightRgb = new Uint8Array(K * 3);
  const lightMode = new Uint8Array(K);
  for (let k = 0; k < K; k++, o += SFTJ_LIGHT_BYTES) {
    lightT[k] = view.getUint32(o, true);
    lightRgb[k * 3] = bytes[o + 4];
    lightRgb[k * 3 + 1] = bytes[o + 5];
    lightRgb[k * 3 + 2] = bytes[o + 6];
    lightMode[k] = bytes[o + 7];
  }
  return finalize({
    version: 1, flags, droneCount: N, durationMs, ids, origins, segStart, segCount, lightStart, lightCount,
    segT0, segDur, segDegree, segCtrlCount, segCtrlStart, ctrl, lightT, lightRgb, lightMode,
  });
}

/** Encode a (validated) trajectory to its exact `.sf-trajectory` byte image. */
export function encodeSfTrajectory(traj: SfTrajectory): Uint8Array<ArrayBuffer> {
  const t = finalize(traj);
  const N = t.droneCount;
  const S = t.segT0.length;
  const C = t.ctrl.length / 3;
  const K = t.lightT.length;
  const len = sfTrajectoryByteLength(N, S, C, K);
  if (len > SFTJ_MAX_BYTES_DESKTOP) fail(`Trajectory would be ${len} bytes (limit ${SFTJ_MAX_BYTES_DESKTOP}).`, 'size');
  const out = new Uint8Array(len);
  const view = new DataView(out.buffer);
  out.set(MAGIC_BYTES, 0);
  view.setUint16(4, SFTJ_VERSION, true);
  view.setUint16(6, t.flags & 0xffff, true);
  view.setUint32(8, N, true);
  view.setUint32(12, t.durationMs, true);
  view.setUint32(16, S, true);
  view.setUint32(20, C, true);
  view.setUint32(24, K, true);
  view.setUint32(28, 0, true);
  let o = SFTJ_HEADER_BYTES;
  for (let d = 0; d < N; d++, o += SFTJ_DRONE_BYTES) {
    view.setUint32(o, t.ids[d], true);
    view.setFloat32(o + 4, t.origins[d * 3], true);
    view.setFloat32(o + 8, t.origins[d * 3 + 1], true);
    view.setFloat32(o + 12, t.origins[d * 3 + 2], true);
    view.setUint32(o + 16, t.segStart[d], true);
    view.setUint32(o + 20, t.segCount[d], true);
    view.setUint32(o + 24, t.lightStart[d], true);
    view.setUint32(o + 28, t.lightCount[d], true);
  }
  for (let s = 0; s < S; s++, o += SFTJ_SEGMENT_BYTES) {
    view.setUint32(o, t.segT0[s], true);
    view.setUint32(o + 4, t.segDur[s], true);
    out[o + 8] = t.segDegree[s];
    out[o + 9] = t.segCtrlCount[s];
    view.setUint16(o + 10, 0, true);
    view.setUint32(o + 12, t.segCtrlStart[s], true);
  }
  for (let i = 0; i < C * 3; i++, o += 2) view.setInt16(o, t.ctrl[i], true);
  for (let k = 0; k < K; k++, o += SFTJ_LIGHT_BYTES) {
    view.setUint32(o, t.lightT[k], true);
    out[o + 4] = t.lightRgb[k * 3];
    out[o + 5] = t.lightRgb[k * 3 + 1];
    out[o + 6] = t.lightRgb[k * 3 + 2];
    out[o + 7] = t.lightMode[k];
  }
  return out;
}

// ---------- builder ----------

export interface SfTrajectorySegmentInput {
  t0Ms: number;
  durMs: number;
  degree: 0 | 1 | 3 | 7;
  /** `(degree + 1) × 3` LOCAL metres (P0 first). P0 of every later segment is replaced by the previous end point. */
  points: ArrayLike<number>;
}

export interface SfTrajectoryLightInput {
  tMs: number;
  rgb: readonly [number, number, number] | ArrayLike<number>;
  mode: 0 | 1;
}

export interface SfTrajectoryDroneInput {
  id: number;
  /** Drone origin (metres); control points are quantized to 1 cm relative to it. */
  originM: ArrayLike<number>;
  segments: readonly SfTrajectorySegmentInput[];
  lights?: readonly SfTrajectoryLightInput[];
}

const quantize = (v: number, label: string): number => {
  const q = Math.round(v / SFTJ_CTRL_QUANTUM_M);
  if (!Number.isFinite(q) || q < -32767 || q > 32767) fail(`${label} is farther than ±327.67 m from its drone origin.`, 'range');
  return q;
};

/**
 * Build a validated `SfTrajectory` from per-drone segment lists (points are LOCAL metres, i.e. already relative to
 * the trajectory frame; `originM` is the drone's quantization origin within that frame).
 */
export function buildSfTrajectory(drones: readonly SfTrajectoryDroneInput[], durationMs: number, flags = 0): SfTrajectory {
  const N = drones.length;
  if (N < 1 || N > SFTJ_MAX_DRONES) fail(`droneCount ${N} is outside 1..${SFTJ_MAX_DRONES}.`, 'range');
  let S = 0;
  let C = 0;
  let K = 0;
  for (const d of drones) {
    S += d.segments.length;
    d.segments.forEach((s, i) => { C += i === 0 ? s.degree + 1 : s.degree; });
    K += d.lights?.length ?? 0;
  }
  const len = sfTrajectoryByteLength(N, S, C, K);
  if (len > SFTJ_MAX_BYTES_DESKTOP) fail(`Trajectory would be ${len} bytes (limit ${SFTJ_MAX_BYTES_DESKTOP}).`, 'size');
  const ids = new Uint32Array(N);
  const origins = new Float32Array(N * 3);
  const segStart = new Uint32Array(N);
  const segCount = new Uint32Array(N);
  const lightStart = new Uint32Array(N);
  const lightCount = new Uint32Array(N);
  const segT0 = new Uint32Array(S);
  const segDur = new Uint32Array(S);
  const segDegree = new Uint8Array(S);
  const segCtrlCount = new Uint8Array(S);
  const segCtrlStart = new Uint32Array(S);
  const ctrl = new Int16Array(C * 3);
  const lightT = new Uint32Array(K);
  const lightRgb = new Uint8Array(K * 3);
  const lightMode = new Uint8Array(K);
  let s = 0;
  let c = 0;
  let k = 0;
  drones.forEach((d, di) => {
    ids[di] = d.id >>> 0;
    for (let a = 0; a < 3; a++) origins[di * 3 + a] = Number(d.originM[a]);
    const ox = origins[di * 3];
    const oy = origins[di * 3 + 1];
    const oz = origins[di * 3 + 2];
    segStart[di] = s;
    segCount[di] = d.segments.length;
    d.segments.forEach((seg, i) => {
      const deg = seg.degree;
      segT0[s] = Math.round(seg.t0Ms);
      segDur[s] = Math.round(seg.durMs);
      segDegree[s] = deg;
      const from = i === 0 ? 0 : 1;
      segCtrlCount[s] = deg + 1 - from;
      segCtrlStart[s] = c;
      for (let p = from; p <= deg; p++) {
        ctrl[c * 3] = quantize(seg.points[p * 3] - ox, `drone ${d.id} x`);
        ctrl[c * 3 + 1] = quantize(seg.points[p * 3 + 1] - oy, `drone ${d.id} y`);
        ctrl[c * 3 + 2] = quantize(seg.points[p * 3 + 2] - oz, `drone ${d.id} z`);
        c++;
      }
      s++;
    });
    lightStart[di] = k;
    lightCount[di] = d.lights?.length ?? 0;
    for (const key of d.lights ?? []) {
      lightT[k] = key.tMs;
      for (let a = 0; a < 3; a++) lightRgb[k * 3 + a] = Math.max(0, Math.min(255, Math.round(Number(key.rgb[a]) || 0)));
      lightMode[k] = key.mode;
      k++;
    }
  });
  return finalize({
    version: 1, flags: flags & 0xffff, droneCount: N, durationMs: Math.round(durationMs), ids, origins, segStart, segCount,
    lightStart, lightCount, segT0, segDur, segDegree, segCtrlCount, segCtrlStart, ctrl, lightT, lightRgb, lightMode,
  });
}

// ---------- Bézier helpers ----------

/**
 * Write segment `seg`'s `(degree + 1)` control points (metres, trajectory frame incl. drone origin) into `out` as
 * `[x, y, z, …]`; returns the degree.
 */
export function trajectorySegmentPoints(traj: SfTrajectory, seg: number, out: Float64Array): number {
  const deg = traj.segDegree[seg];
  const d = traj.segDrone[seg];
  const ox = traj.origins[d * 3];
  const oy = traj.origins[d * 3 + 1];
  const oz = traj.origins[d * 3 + 2];
  const ctrl = traj.ctrl;
  let i = traj.segP0[seg] * 3;
  out[0] = ox + ctrl[i] * SFTJ_CTRL_QUANTUM_M;
  out[1] = oy + ctrl[i + 1] * SFTJ_CTRL_QUANTUM_M;
  out[2] = oz + ctrl[i + 2] * SFTJ_CTRL_QUANTUM_M;
  i = traj.segRest[seg] * 3;
  for (let p = 1; p <= deg; p++, i += 3) {
    out[p * 3] = ox + ctrl[i] * SFTJ_CTRL_QUANTUM_M;
    out[p * 3 + 1] = oy + ctrl[i + 1] * SFTJ_CTRL_QUANTUM_M;
    out[p * 3 + 2] = oz + ctrl[i + 2] * SFTJ_CTRL_QUANTUM_M;
  }
  return deg;
}

const deCasteljauScratch = new Float64Array(24);

/** Exact de Casteljau evaluation of a 3D Bézier (`pts` = `(degree + 1) × 3`) at `u` into `out[o..o+2]`. */
export function bezierPoint(pts: ArrayLike<number>, degree: number, u: number, out: Float64Array | Float32Array, o = 0): void {
  if (degree === 0) {
    out[o] = pts[0];
    out[o + 1] = pts[1];
    out[o + 2] = pts[2];
    return;
  }
  const w = deCasteljauScratch;
  const n = (degree + 1) * 3;
  for (let i = 0; i < n; i++) w[i] = pts[i];
  for (let r = degree; r > 0; r--) {
    for (let i = 0; i < r; i++) {
      const a = i * 3;
      w[a] += (w[a + 3] - w[a]) * u;
      w[a + 1] += (w[a + 4] - w[a + 1]) * u;
      w[a + 2] += (w[a + 5] - w[a + 2]) * u;
    }
  }
  out[o] = w[0];
  out[o + 1] = w[1];
  out[o + 2] = w[2];
}

const splitScratch = new Float64Array(24);

/**
 * Split a 3D Bézier at `u`: `left` receives the `[0, u]` part and `right` the `[u, 1]` part (either may be `null`).
 */
export function splitBezier(
  pts: ArrayLike<number>, degree: number, u: number, left: Float64Array | null, right: Float64Array | null,
): void {
  const n = degree + 1;
  const w = splitScratch;
  for (let i = 0; i < n * 3; i++) w[i] = pts[i];
  for (let r = 0; r < n; r++) {
    const m = n - 1 - r;
    if (left) {
      left[r * 3] = w[0];
      left[r * 3 + 1] = w[1];
      left[r * 3 + 2] = w[2];
    }
    if (right) {
      right[m * 3] = w[m * 3];
      right[m * 3 + 1] = w[m * 3 + 1];
      right[m * 3 + 2] = w[m * 3 + 2];
    }
    for (let i = 0; i < m; i++) {
      const a = i * 3;
      w[a] += (w[a + 3] - w[a]) * u;
      w[a + 1] += (w[a + 4] - w[a + 1]) * u;
      w[a + 2] += (w[a + 5] - w[a + 2]) * u;
    }
  }
}

/**
 * Restrict a 3D Bézier to the parameter range `[u0, u1]` (`0 <= u0 <= u1 <= 1`), writing `(degree + 1) × 3` points.
 */
export function restrictBezier(pts: ArrayLike<number>, degree: number, u0: number, u1: number, out: Float64Array): void {
  const tmp = restrictScratch;
  if (u0 <= 0) {
    if (u1 >= 1) {
      for (let i = 0; i < (degree + 1) * 3; i++) out[i] = pts[i];
      return;
    }
    splitBezier(pts, degree, u1, out, null);
    return;
  }
  splitBezier(pts, degree, u0, null, tmp);
  if (u1 >= 1) {
    for (let i = 0; i < (degree + 1) * 3; i++) out[i] = tmp[i];
    return;
  }
  splitBezier(tmp, degree, (u1 - u0) / (1 - u0), out, null);
}
const restrictScratch = new Float64Array(24);

/**
 * Exact degree elevation of a 3D Bézier from `from` to `to` (`to >= from`), writing `(to + 1) × 3` points to `out`.
 * A degree-0 curve is replicated.
 */
export function elevateBezier(pts: ArrayLike<number>, from: number, to: number, out: Float64Array): void {
  if (from === 0) {
    for (let p = 0; p <= to; p++) {
      out[p * 3] = pts[0];
      out[p * 3 + 1] = pts[1];
      out[p * 3 + 2] = pts[2];
    }
    return;
  }
  const work = elevateScratch;
  for (let i = 0; i < (from + 1) * 3; i++) work[i] = pts[i];
  for (let n = from; n < to; n++) {
    // Q_i = (i / (n + 1)) P_{i-1} + (1 - i / (n + 1)) P_i, i = 0..n+1 (computed back to front in place).
    for (let a = 0; a < 3; a++) work[(n + 1) * 3 + a] = work[n * 3 + a];
    for (let i = n; i >= 1; i--) {
      const f = i / (n + 1);
      for (let a = 0; a < 3; a++) work[i * 3 + a] = f * work[(i - 1) * 3 + a] + (1 - f) * work[i * 3 + a];
    }
  }
  for (let i = 0; i < (to + 1) * 3; i++) out[i] = work[i];
}
const elevateScratch = new Float64Array(24);

/** Exact 1D degree elevation (importers promote mixed per-axis degrees). */
export function elevate1d(values: readonly number[], to: number): number[] {
  const from = values.length - 1;
  if (from === to) return [...values];
  if (from === 0) return new Array<number>(to + 1).fill(values[0]);
  let work = [...values];
  for (let n = from; n < to; n++) {
    const next = new Array<number>(n + 2);
    next[0] = work[0];
    next[n + 1] = work[n];
    for (let i = 1; i <= n; i++) {
      const f = i / (n + 1);
      next[i] = f * work[i - 1] + (1 - f) * work[i];
    }
    work = next;
  }
  return work;
}

// ---------- evaluator ----------

export interface SfTrajectoryEvalOptions {
  /** Evaluate only these drone indices (output slot `i` ← drone `indices[i]`). */
  indices?: ArrayLike<number>;
  /** Contiguous drone range `[first, first + count)` (ignored when `indices` is set). */
  first?: number;
  count?: number;
  /** Instance offset added to every output slot. */
  outOffset?: number;
}

/** Per-drone cursor caches (`segCursors` / `lightCursors` hold absolute indices; any content is valid). */
export function createTrajectoryCursors(traj: SfTrajectory): { seg: Uint32Array; light: Uint32Array } {
  return { seg: new Uint32Array(traj.droneCount), light: new Uint32Array(traj.droneCount) };
}

/** Last index `i` in `[lo, hi)` with `times[i] <= t`, or `lo` when none (binary search). */
function lastAtOrBefore(times: Uint32Array, lo: number, hi: number, t: number): number {
  let a = lo;
  let b = hi - 1;
  if (times[lo] > t) return lo;
  while (a < b) {
    const mid = (a + b + 1) >> 1;
    if (times[mid] <= t) a = mid;
    else b = mid - 1;
  }
  return a;
}

/** Cursor-cached `lastAtOrBefore`: amortized O(1) forward stepping, binary search on backward / distant seeks. */
function seek(times: Uint32Array, lo: number, hi: number, t: number, cursor: number): number {
  let c = cursor >= lo && cursor < hi ? cursor : lo;
  if (times[c] > t) return c === lo ? lo : lastAtOrBefore(times, lo, c, t);
  for (let step = 0; step < 4; step++) {
    if (c + 1 >= hi || times[c + 1] > t) return c;
    c++;
  }
  return c + 1 >= hi || times[c + 1] > t ? c : lastAtOrBefore(times, c + 1, hi, t);
}

const evalPts = new Float64Array(24);
const evalOut = new Float64Array(3);

/**
 * Evaluate drone positions (trajectory frame, metres) and sRGB light colours at trajectory time `showMs`.
 * `outPosF32` receives `[x, y, z]` per output slot, `outRgbU8` receives `[r, g, b, 255]` (stride 4). Zero allocations;
 * the result is a pure function of `showMs` (cursors are caches only), so seeks equal linear playback bit for bit.
 * Returns the number of slots written.
 */
export function evaluateTrajectory(
  traj: SfTrajectory, showMs: number, outPosF32: Float32Array, outRgbU8: Uint8Array,
  segCursors: Uint32Array, lightCursors: Uint32Array, options?: SfTrajectoryEvalOptions,
): number {
  const t = Number.isFinite(showMs) ? showMs : 0;
  const indices = options?.indices;
  const first = indices ? 0 : Math.max(0, Math.floor(options?.first ?? 0));
  const total = indices ? indices.length : Math.max(0, Math.min(traj.droneCount - first, Math.floor(options?.count ?? traj.droneCount - first)));
  const outOffset = options?.outOffset ?? 0;
  const { segStart, segCount, segT0, segDur, lightStart, lightCount, lightT, lightRgb, lightMode } = traj;
  for (let i = 0; i < total; i++) {
    const d = indices ? indices[i] : first + i;
    const slot = outOffset + i;
    // --- position ---
    const s0 = segStart[d];
    const s = seek(segT0, s0, s0 + segCount[d], t, segCursors[d]);
    segCursors[d] = s;
    const deg = trajectorySegmentPoints(traj, s, evalPts);
    const t0 = segT0[s];
    let u = (t - t0) / segDur[s];
    if (!(u > 0)) u = 0;
    else if (u > 1) u = 1;
    bezierPoint(evalPts, deg, u, evalOut, 0);
    outPosF32[slot * 3] = evalOut[0];
    outPosF32[slot * 3 + 1] = evalOut[1];
    outPosF32[slot * 3 + 2] = evalOut[2];
    // --- light ---
    const lc = lightCount[d];
    const o = slot * 4;
    if (lc === 0) {
      outRgbU8[o] = 0;
      outRgbU8[o + 1] = 0;
      outRgbU8[o + 2] = 0;
    } else {
      const l0 = lightStart[d];
      const k = seek(lightT, l0, l0 + lc, t, lightCursors[d]);
      lightCursors[d] = k;
      const kn = k + 1;
      if (t > lightT[k] && kn < l0 + lc && lightMode[kn] === 1) {
        const f = (t - lightT[k]) / (lightT[kn] - lightT[k]);
        for (let a = 0; a < 3; a++) {
          const ca = lightRgb[k * 3 + a];
          outRgbU8[o + a] = Math.round(ca + (lightRgb[kn * 3 + a] - ca) * f);
        }
      } else {
        outRgbU8[o] = lightRgb[k * 3];
        outRgbU8[o + 1] = lightRgb[k * 3 + 1];
        outRgbU8[o + 2] = lightRgb[k * 3 + 2];
      }
    }
    outRgbU8[o + 3] = 255;
  }
  return total;
}

// ---------- colour ----------

/** sRGB u8 → linear (StageForge colour engine formula: `ledZoneSpill.srgbChannelToLinear`). */
export function srgbByteToLinear(v: number): number {
  const c = Math.min(1, Math.max(0, v / 255));
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear `[0, 1]` → sRGB u8 (exact inverse transfer, rounded). */
export function linearToSrgbByte(v: number): number {
  const c = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

let linearLut: Float32Array | null = null;

/** 256-entry sRGB byte → linear lookup table (shared). */
export function srgbLinearLut(): Float32Array {
  if (!linearLut) {
    linearLut = new Float32Array(256);
    for (let i = 0; i < 256; i++) linearLut[i] = srgbByteToLinear(i);
  }
  return linearLut;
}
