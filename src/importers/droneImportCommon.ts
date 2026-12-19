import type { SpectacleDroneGroup, SpectacleProgram, SpectacleTrajectoryAsset } from '../types/spectacleTypes';
import {
  buildSfTrajectory,
  encodeSfTrajectory,
  SFTJ_LIGHT_QUANTUM_MS,
  SFTJ_MAX_BYTES_DESKTOP,
  SFTJ_MAX_DRONES,
  SFTJ_MAX_DURATION_MS,
  SfTrajectoryError,
  type SfTrajectory,
  type SfTrajectoryDroneInput,
  type SfTrajectorySegmentInput,
} from '../spectacle/drones/sfTrajectory';

/**
 * Wave F4 shared drone-import tail (lazy importer chunk): every dialect (Skybrush `.skyc` / `.skyb`, Skybrush
 * per-drone CSV ZIP, generic CSV) produces absolute StageForge-frame (Y-up, metres) Bézier segments + light keys per
 * drone; this module normalizes them (integer-ms timing, 20 ms light grid, per-drone quantization origins), builds
 * and encodes ONE validated `.sf-trajectory`, hashes it and returns the atomic spectacle patch. Pure data — no
 * network, no device, no flight-file export, no clocks.
 */

export class DroneImportError extends Error {
  constructor(message: string, readonly code: 'format' | 'size' | 'limit' | 'crc' | 'value' | 'zip' | 'aborted') {
    super(message);
    this.name = 'DroneImportError';
  }
}

export const DRONE_IMPORT_MAX_LIGHT_KEYS = 1_000_000;
/** Show-wide trajectory segment budget (every drone of one import together). */
export const DRONE_IMPORT_MAX_SEGMENTS = 4_000_000;
/** `M-R2-3`: show-wide CPU step budget for ledctrl bytecode execution across all drones. */
export const DRONE_IMPORT_MAX_LEDCTRL_STEPS = 8_000_000;
/** `M-R2-3`: show-wide walked trajectory-point budget (catches equal-timestamp `$ref` amplification). */
export const DRONE_IMPORT_MAX_POINTS = 4_000_000;
/** `M-R2-3`: show-wide cap on `.skyb` light-program blocks across all files in one import. */
export const DRONE_IMPORT_MAX_LIGHT_BLOCKS = 16_384;

/**
 * `H1` / `M-R2-3`: ONE mutable show-wide budget threaded through every parser of an import (`compileLedctrl`, `.skyc`
 * lights / trajectories, `.skyb`). Every pushed light key, segment, bytecode step, walked point and light block
 * decrements it and fails with `'limit'` immediately — preventing both memory and CPU amplification via shared `$ref`s.
 */
export interface DroneImportBudget {
  keysLeft: number;
  segmentsLeft: number;
  ledctrlStepsLeft: number;
  pointsLeft: number;
  lightBlocksLeft: number;
}

export function createDroneImportBudget(): DroneImportBudget {
  return {
    keysLeft: DRONE_IMPORT_MAX_LIGHT_KEYS,
    segmentsLeft: DRONE_IMPORT_MAX_SEGMENTS,
    ledctrlStepsLeft: DRONE_IMPORT_MAX_LEDCTRL_STEPS,
    pointsLeft: DRONE_IMPORT_MAX_POINTS,
    lightBlocksLeft: DRONE_IMPORT_MAX_LIGHT_BLOCKS,
  };
}

export function spendLightKey(budget: DroneImportBudget | undefined): void {
  if (!budget) return;
  if (--budget.keysLeft < 0) throw new DroneImportError(`The show produces more than ${DRONE_IMPORT_MAX_LIGHT_KEYS} light keys in total.`, 'limit');
}

export function spendSegment(budget: DroneImportBudget | undefined): void {
  if (!budget) return;
  if (--budget.segmentsLeft < 0) throw new DroneImportError(`The show has more than ${DRONE_IMPORT_MAX_SEGMENTS} trajectory segments in total.`, 'limit');
}

export function spendLedctrlStep(budget: DroneImportBudget | undefined): void {
  if (!budget) return;
  if (--budget.ledctrlStepsLeft < 0) throw new DroneImportError(`The show exceeds the ${DRONE_IMPORT_MAX_LEDCTRL_STEPS} light-program instruction budget.`, 'limit');
}

export function spendPoint(budget: DroneImportBudget | undefined): void {
  if (!budget) return;
  if (--budget.pointsLeft < 0) throw new DroneImportError(`The show walks more than ${DRONE_IMPORT_MAX_POINTS} trajectory points in total.`, 'limit');
}

export function spendLightBlock(budget: DroneImportBudget | undefined): void {
  if (!budget) return;
  if (--budget.lightBlocksLeft < 0) throw new DroneImportError(`The show contains more than ${DRONE_IMPORT_MAX_LIGHT_BLOCKS} light-program blocks.`, 'limit');
}

export type DroneImportDialect = 'skyc' | 'skyb' | 'skybrush-csv' | 'csv';

export interface DroneImportReport {
  dialect: DroneImportDialect;
  droneCount: number;
  durationMs: number;
  /** Lossy-but-intentional conversions (axis convention, degree elevation, timing quantization…). */
  approximations: string[];
  /** Source features StageForge does not preview (pyro, yaw, RTH, events, extra columns…). */
  discarded: string[];
  warnings: string[];
}

export interface DroneImportResult {
  spectaclePatch: {
    droneGroups: SpectacleDroneGroup[];
    assets: SpectacleTrajectoryAsset[];
    programs: SpectacleProgram[];
  };
  /** Encoded `.sf-trajectory` bytes by asset id (the bundle entries for `assets`). */
  assetBytes: Map<string, Uint8Array<ArrayBuffer>>;
  trajectory: SfTrajectory;
  report: DroneImportReport;
}

export interface DroneImportOptions {
  /** Group origin in the venue (default `[0, 0, 0]`: imported coordinates are venue coordinates). */
  originM?: readonly [number, number, number];
  groupId?: string;
  label?: string;
  minClearanceM?: number;
  signal?: AbortSignal;
  /** Optional cooperative event-loop yield hook used in inline fallback so FL9 timeout timers fire & abort (`R6-M10`/`R12-L5`). Pass `false` to disable yielding explicitly. */
  yieldTurn?: (() => Promise<void>) | false;
}

/** One imported segment in ABSOLUTE StageForge metres (`points` = `(degree + 1) × 3`, P0 first). */
export interface RawDroneSegment {
  t0Ms: number;
  t1Ms: number;
  degree: 0 | 1 | 3 | 7;
  points: number[];
}

export interface RawDroneLightKey {
  tMs: number;
  rgb: [number, number, number];
  mode: 0 | 1;
}

export interface RawDrone {
  id: number;
  name?: string;
  /** Position held before the first segment (and the whole show when there are none). */
  startM: [number, number, number];
  segments: RawDroneSegment[];
  lights: RawDroneLightKey[];
}

/** Collect-once message lists (report strings stay unique and bounded). */
export class ReportLog {
  private readonly seen = new Set<string>();
  constructor(readonly list: string[], private readonly cap = 64) {}
  add(message: string): void {
    if (this.seen.has(message)) return;
    this.seen.add(message);
    if (this.list.length < this.cap) this.list.push(message);
    else if (this.list.length === this.cap) this.list.push('… further messages omitted.');
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DroneImportError('Drone import was cancelled.', 'aborted');
}

export interface InlineYieldCounter {
  ops: number;
}

/**
 * Cooperative checkpoint for inline imports: honours abort, then offers the turn to `options.yieldTurn`. The runner's
 * `yieldTurn` applies the elapsed-time budget, so calling this often is cheap.
 */
export async function yieldIfInline(options: DroneImportOptions): Promise<void> {
  if (options.yieldTurn) await options.yieldTurn();
  throwIfAborted(options.signal);
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new DroneImportError('Hashing the trajectory needs a secure context (https, localhost or the desktop app).', 'value');
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
}

const finite = (v: number) => Number.isFinite(v);

/**
 * Normalize raw drones into a validated trajectory + spectacle patch. Segment times are rounded to integer ms (segments
 * collapsing to zero length are dropped — the next segment starts from the previous end point), light keys snap to
 * the 20 ms grid (later keys win on collisions) and every drone gets its bounding-box centre as quantization origin.
 */
export async function finishDroneImport(drones: RawDrone[], report: DroneImportReport, options: DroneImportOptions = {}): Promise<DroneImportResult> {
  throwIfAborted(options.signal);
  if (!drones.length) throw new DroneImportError('The file contains no drones.', 'format');
  if (drones.length > SFTJ_MAX_DRONES) throw new DroneImportError(`The file contains ${drones.length} drones (limit ${SFTJ_MAX_DRONES}).`, 'limit');
  const approx = new ReportLog(report.approximations);
  const sorted = [...drones].sort((a, b) => a.id - b.id);
  const ids = new Set<number>();
  for (const d of sorted) {
    if (!Number.isInteger(d.id) || d.id < 0 || d.id > 0xffffffff) throw new DroneImportError(`Drone id ${d.id} is not a valid 32-bit index.`, 'value');
    if (ids.has(d.id)) throw new DroneImportError(`Drone id ${d.id} appears twice.`, 'value');
    ids.add(d.id);
  }
  let durationMs = 0;
  let lightTotal = 0;
  const cleaned: Array<{ d: RawDrone; segs: SfTrajectorySegmentInput[]; lights: RawDroneLightKey[] }> = [];
  let normOps = 0;
  for (let di = 0; di < sorted.length; di++) {
    if (options.yieldTurn && di > 0 && (di & 31) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const d = sorted[di];
    const segs: SfTrajectorySegmentInput[] = [];
    let dropped = 0;
    let lastEnd = -1;
    for (let si = 0; si < d.segments.length; si++) {
      if (options.yieldTurn && (++normOps & 4095) === 0) await yieldIfInline(options);
      const s = d.segments[si];
      if (!finite(s.t0Ms) || !finite(s.t1Ms) || s.points.some((v) => !finite(v))) throw new DroneImportError(`Drone ${d.id} has a non-finite trajectory value.`, 'value');
      const t0 = Math.max(0, Math.round(s.t0Ms));
      const t1 = Math.round(s.t1Ms);
      if (t1 <= t0 || t0 < lastEnd) { dropped++; continue; }
      segs.push({ t0Ms: t0, durMs: t1 - t0, degree: s.degree, points: s.points });
      lastEnd = t1;
    }
    if (dropped) approx.add('Trajectory segments shorter than 1 ms (or overlapping after ms rounding) were merged into their neighbours.');
    if (!segs.length) segs.push({ t0Ms: 0, durMs: 1, degree: 0, points: [...d.startM] });
    else if (segs[0].t0Ms > 0) {
      // Hold the start position before the first segment (explicit, so the start point is exactly the source's).
      segs.unshift({ t0Ms: 0, durMs: segs[0].t0Ms, degree: 0, points: [...d.startM] });
    }
    const end = segs[segs.length - 1].t0Ms + segs[segs.length - 1].durMs;
    durationMs = Math.max(durationMs, end);
    const keys = new Map<number, RawDroneLightKey>();
    let snapped = false;
    for (let ki = 0; ki < d.lights.length; ki++) {
      if (options.yieldTurn && (++normOps & 4095) === 0) await yieldIfInline(options);
      const k = d.lights[ki];
      if (!finite(k.tMs) || k.rgb.some((v) => !finite(v))) throw new DroneImportError(`Drone ${d.id} has a non-finite light key.`, 'value');
      const t = Math.max(0, Math.round(k.tMs / SFTJ_LIGHT_QUANTUM_MS) * SFTJ_LIGHT_QUANTUM_MS);
      if (t !== k.tMs) snapped = true;
      keys.set(t, { tMs: t, rgb: k.rgb.map((v) => Math.max(0, Math.min(255, Math.round(v)))) as [number, number, number], mode: k.mode });
    }
    if (snapped) approx.add('Light keys were snapped to the 20 ms .sf-trajectory light grid.');
    const lights = [...keys.values()].sort((a, b) => a.tMs - b.tMs);
    lightTotal += lights.length;
    if (lightTotal > DRONE_IMPORT_MAX_LIGHT_KEYS) throw new DroneImportError(`More than ${DRONE_IMPORT_MAX_LIGHT_KEYS} light keys.`, 'limit');
    if (lights.length) durationMs = Math.max(durationMs, lights[lights.length - 1].tMs);
    cleaned.push({ d, segs, lights });
  }
  durationMs = Math.max(SFTJ_LIGHT_QUANTUM_MS, durationMs);
  if (durationMs > SFTJ_MAX_DURATION_MS) throw new DroneImportError(`The show runs ${durationMs} ms (limit ${SFTJ_MAX_DURATION_MS} ms = 1 h).`, 'limit');
  if (options.yieldTurn) await yieldIfInline(options);
  else throwIfAborted(options.signal);
  const inputs: SfTrajectoryDroneInput[] = [];
  let boxOps = 0;
  for (let ci = 0; ci < cleaned.length; ci++) {
    if (options.yieldTurn && ci > 0 && (ci & 31) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const { d, segs, lights } = cleaned[ci];
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let si = 0; si < segs.length; si++) {
      if (options.yieldTurn && (++boxOps & 4095) === 0) await yieldIfInline(options);
      const s = segs[si];
      for (let p = 0; p <= s.degree; p++) {
        const x = s.points[p * 3], y = s.points[p * 3 + 1], z = s.points[p * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    const mid = (lo: number, hi: number) => Math.round(((lo + hi) / 2) * 100) / 100;
    inputs.push({ id: d.id, originM: [mid(minX, maxX), mid(minY, maxY), mid(minZ, maxZ)], segments: segs, lights });
  }
  if (options.yieldTurn) await yieldIfInline(options);
  else throwIfAborted(options.signal);
  let trajectory: SfTrajectory;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    trajectory = buildSfTrajectory(inputs, durationMs);
    if (options.yieldTurn) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    bytes = encodeSfTrajectory(trajectory);
  } catch (error) {
    if (error instanceof SfTrajectoryError) {
      throw new DroneImportError(`Trajectory cannot be stored: ${error.message}`, error.code === 'size' ? 'size' : 'value');
    }
    throw error;
  }
  if (bytes.byteLength > SFTJ_MAX_BYTES_DESKTOP) throw new DroneImportError(`Trajectory is ${bytes.byteLength} bytes (limit ${SFTJ_MAX_BYTES_DESKTOP}).`, 'size');
  throwIfAborted(options.signal);
  const sha256 = await sha256Hex(bytes);
  const assetId = `traj-${sha256.slice(0, 12)}`;
  const asset: SpectacleTrajectoryAsset = {
    id: assetId, role: 'drone-trajectory', sha256, bytes: bytes.byteLength, format: 'sf-trajectory', version: 1,
    droneCount: trajectory.droneCount, durationMs,
  };
  const clearance = typeof options.minClearanceM === 'number' && finite(options.minClearanceM) ? Math.min(10, Math.max(0.5, options.minClearanceM)) : 1.5;
  const origin = options.originM ?? [0, 0, 0];
  const group: SpectacleDroneGroup = {
    id: options.groupId ?? 'drones-import',
    label: (options.label ?? `Imported ${report.dialect.toUpperCase()} Swarm`).slice(0, 128),
    count: trajectory.droneCount,
    source: 'asset',
    assetId,
    originM: [origin[0], origin[1], origin[2]],
    yawDeg: 0,
    scale: 1,
    minClearanceM: clearance,
    startMs: 0,
  };
  report.droneCount = trajectory.droneCount;
  report.durationMs = durationMs;
  return {
    spectaclePatch: { droneGroups: [group], assets: [asset], programs: [] },
    assetBytes: new Map([[assetId, bytes]]),
    trajectory,
    report,
  };
}

/** Exact degree promotion of one axis' Bézier coefficients to the next supported `.sf-trajectory` degree (0/1/3/7). */
export function promoteAxis(values: readonly number[]): { degree: 0 | 1 | 3 | 7; values: number[] } {
  const deg = values.length - 1;
  const target: 0 | 1 | 3 | 7 = deg <= 0 ? 0 : deg === 1 ? 1 : deg <= 3 ? 3 : 7;
  let v = [...values];
  for (let d = deg; d < target; d++) {
    // Degree elevation d → d + 1: Q_i = (i / (d + 1)) P_{i−1} + (1 − i / (d + 1)) P_i.
    const next: number[] = [];
    for (let i = 0; i <= d + 1; i++) {
      const a = i / (d + 1);
      next.push((i > 0 ? a * v[i - 1] : 0) + (i <= d ? (1 - a) * v[i] : 0));
    }
    v = next;
  }
  return { degree: target, values: v };
}

/** Elevate per-axis coefficient lists (any degrees 0..7) to one common supported degree; returns interleaved xyz. */
export function combineAxes(x: readonly number[], y: readonly number[], z: readonly number[]): { degree: 0 | 1 | 3 | 7; points: number[] } {
  const want = Math.max(x.length, y.length, z.length) - 1;
  const target: 0 | 1 | 3 | 7 = want <= 0 ? 0 : want === 1 ? 1 : want <= 3 ? 3 : 7;
  const lift = (v: readonly number[]) => {
    let out = [...v];
    while (out.length - 1 < target) {
      const d = out.length - 1;
      if (d === 0) { out = [out[0], out[0]]; continue; }
      const next: number[] = [];
      for (let i = 0; i <= d + 1; i++) {
        const a = i / (d + 1);
        next.push((i > 0 ? a * out[i - 1] : 0) + (i <= d ? (1 - a) * out[i] : 0));
      }
      out = next;
    }
    return out;
  };
  const lx = lift(x), ly = lift(y), lz = lift(z);
  const points: number[] = [];
  for (let i = 0; i <= target; i++) points.push(lx[i], ly[i], lz[i]);
  return { degree: target, points };
}
