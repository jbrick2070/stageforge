import {
  type DroneImportOptions,
  type DroneImportReport,
  type DroneImportResult,
  DroneImportError,
  finishDroneImport,
  type InlineYieldCounter,
  type RawDrone,
  type RawDroneLightKey,
  type RawDroneSegment,
  ReportLog,
  throwIfAborted,
  yieldIfInline,
} from '../droneImportCommon';
import { SFTJ_MAX_DURATION_MS } from '../../spectacle/drones/sfTrajectory';
import { type BoundedZip, openBoundedZipAsync } from '../skybrush/boundedZip';
import { SKYBRUSH_AXIS_CONVENTION, skybrushToStageforge } from '../skybrush/skybrushSpec';

/**
 * Wave F4 drone CSV importers (lazy importer chunk). Pure parsing — no network, no device, no flight export.
 *
 *  - Generic CSV (`<= 32 MiB`, `<= 1,000,000` rows, `<= 2,048` drones): `time_ms` or `time_s`, `id`, `x`, `y`, `z`
 *    (StageForge axes: Y up, metres) and optional `r`, `g`, `b` (`0..255`). Rows may come in any order.
 *  - Skybrush per-drone CSV ZIP (one `*.csv` per drone, `<= 2,048` entries): `Time [msec]` (or `Time` in seconds),
 *    `x [m]`, `y [m]`, `z [m]`, `Red`, `Green`, `Blue` — Skybrush Z-up converted with
 *    `(x, y, z) → (x, z, −y)`; any other column is listed in `report.discarded`.
 * Samples become linear segments; runs that stay within 1 cm of a straight constant-speed line are merged.
 */
export const DRONE_CSV_IMPORT_SENTINEL = 'stageforge.import.droneCsv.v1';

export const DRONE_CSV_MAX_BYTES = 32 * 1024 * 1024;
export const DRONE_CSV_MAX_ROWS = 1_000_000;
export const DRONE_CSV_MAX_DRONES = 2048;
export const DRONE_CSV_MERGE_TOLERANCE_M = 0.01;
/** Longest run one merged segment may absorb (bounds the merge cost on long static stretches). */
const MERGE_WINDOW = 512;

interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
  rgb: [number, number, number] | null;
}

/** Split CSV text into rows of fields (RFC 4180 quotes, `,` or `;` delimiter), bounded by `maxRows`. */
export function parseCsvRows(text: string, maxRows = DRONE_CSV_MAX_ROWS + 1): string[][] {
  const firstLine = text.slice(0, text.indexOf('\n') >= 0 ? text.indexOf('\n') : text.length);
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const end = text.length;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.length > 1 || row[0].trim() !== '') {
      if (rows.length >= maxRows) throw new DroneImportError(`CSV has more than ${maxRows - 1} data rows.`, 'limit');
      rows.push(row);
    }
    row = [];
  };
  for (; i < end; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) endRow();
  return rows;
}

const num = (s: string | undefined) => {
  if (s === undefined) return NaN;
  const t = s.trim();
  return t === '' ? NaN : Number(t);
};

/**
 * Shared merge core for `samplesToSegments` (sync) and its cooperative twin. A generator so both paths run the very
 * same code; it yields every `CHECKPOINT_OPS` units of work and the async driver decides whether to hand over the turn.
 * Stationary stretches are scanned once (`runEnd`), so a long hold costs O(n) instead of O(n x window).
 */
const CHECKPOINT_OPS = 1024;

function* segmentCore(samples: readonly Sample[], tolerance: number): Generator<void, RawDroneSegment[]> {
  const segs: RawDroneSegment[] = [];
  const tol2 = tolerance * tolerance;
  const n = samples.length;
  if (n === 1 && samples[0].t > 0) {
    // A lone sample is a stationary hold from t = 0 through its own timestamp (never silently a 20 ms show).
    const A = samples[0];
    return [{ t0Ms: 0, t1Ms: A.t, degree: 0, points: [A.x, A.y, A.z] }];
  }
  const same = (p: Sample, q: Sample) => p.x === q.x && p.y === q.y && p.z === q.z;
  let ops = 0;
  // Last index of the constant-position run containing `runFrom`; recomputed only when `a` leaves the cached run.
  let runFrom = -1;
  let runEnd = -1;
  let a = 0;
  while (a < n - 1) {
    if (a > runEnd || runFrom < 0) {
      runFrom = a;
      runEnd = a;
      while (runEnd + 1 < n && same(samples[runEnd + 1], samples[a])) {
        runEnd++;
        if (++ops >= CHECKPOINT_OPS) { ops = 0; yield; }
      }
    }
    let b = a + 1;
    const A = samples[a];
    const limit = Math.min(n - 1, a + MERGE_WINDOW);
    for (let c = a + 2; c <= limit; c++) {
      const C = samples[c];
      const span = C.t - A.t;
      let ok = span > 0;
      if (ok && c <= runEnd) {
        // Every sample a..c holds one position: all intermediate distances are exactly 0.
      } else {
        for (let k = a + 1; k < c && ok; k++) {
          const f = (samples[k].t - A.t) / span;
          const dx = A.x + (C.x - A.x) * f - samples[k].x;
          const dy = A.y + (C.y - A.y) * f - samples[k].y;
          const dz = A.z + (C.z - A.z) * f - samples[k].z;
          ok = dx * dx + dy * dy + dz * dz <= tol2;
          if (++ops >= CHECKPOINT_OPS) { ops = 0; yield; }
        }
      }
      if (!ok) break;
      b = c;
      if (++ops >= CHECKPOINT_OPS) { ops = 0; yield; }
    }
    const B = samples[b];
    segs.push(same(A, B)
      ? { t0Ms: A.t, t1Ms: B.t, degree: 0, points: [A.x, A.y, A.z] }
      : { t0Ms: A.t, t1Ms: B.t, degree: 1, points: [A.x, A.y, A.z, B.x, B.y, B.z] });
    a = b;
    if (++ops >= CHECKPOINT_OPS) { ops = 0; yield; }
  }
  return segs;
}

/** Merge time-ordered samples into linear segments (1 cm tolerance) — absolute StageForge metres. */
export function samplesToSegments(samples: readonly Sample[], tolerance = DRONE_CSV_MERGE_TOLERANCE_M): RawDroneSegment[] {
  const run = segmentCore(samples, tolerance);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
  }
}

/** Cooperative variant for the inline fallback: same core, turn handed back on the shared time budget (`R8-M9`/`R10-M8`). */
async function samplesToSegmentsAsync(
  samples: readonly Sample[],
  options: DroneImportOptions,
  tolerance = DRONE_CSV_MERGE_TOLERANCE_M,
): Promise<RawDroneSegment[]> {
  if (!options.yieldTurn) return samplesToSegments(samples, tolerance);
  const run = segmentCore(samples, tolerance);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
    await yieldIfInline(options);
  }
}

/** Light keys from colour samples: constant runs keep only their first and last sample; keys fade linearly. */
async function samplesToLightsAsync(samples: readonly Sample[], options: DroneImportOptions, yieldCounter: InlineYieldCounter): Promise<RawDroneLightKey[]> {
  const keys: RawDroneLightKey[] = [];
  const same = (p: [number, number, number] | null, q: [number, number, number] | null) =>
    !!p && !!q && p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
  for (let i = 0; i < samples.length; i++) {
    if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
    const s = samples[i];
    if (!s.rgb) continue;
    if (i > 0 && i < samples.length - 1 && same(samples[i - 1].rgb, s.rgb) && same(samples[i + 1].rgb, s.rgb)) continue;
    keys.push({ tMs: s.t, rgb: s.rgb, mode: keys.length ? 1 : 0 });
  }
  return keys;
}

/**
 * Cooperative stable bottom-up merge sort by `Sample.t` (`R9-M6`/`R10-M8`) using shared `yieldCounter`
 * so multi-drone and single-drone CSVs always yield at least once every 4,096 ops (zero `Date.now`/`performance.now`).
 */
async function mergeSortSamplesAsync(samples: Sample[], options: DroneImportOptions, yieldCounter: InlineYieldCounter): Promise<Sample[]> {
  const n = samples.length;
  let src = samples.slice();
  let dst = new Array<Sample>(n);
  for (let width = 1; width < n; width <<= 1) {
    for (let left = 0; left < n; left += width << 1) {
      const mid = Math.min(left + width, n);
      const right = Math.min(left + (width << 1), n);
      let i = left;
      let j = mid;
      let k = left;
      while (i < mid && j < right) {
        // `<=` preserves original order (stable sort: duplicate timestamps keep their relative input order).
        if (src[i].t <= src[j].t) dst[k++] = src[i++];
        else dst[k++] = src[j++];
        if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
      }
      while (i < mid) {
        dst[k++] = src[i++];
        if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
      }
      while (j < right) {
        dst[k++] = src[j++];
        if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
      }
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  return src;
}

async function sortSamplesAsync(samples: Sample[], options: DroneImportOptions, yieldCounter: InlineYieldCounter): Promise<Sample[]> {
  // Stable by time; duplicate timestamps keep the LAST row.
  let ordered: Sample[];
  let monotonic = true;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].t < samples[i - 1].t) { monotonic = false; break; }
  }
  if (monotonic) {
    ordered = samples; // already time-ordered (equal times keep input order): no sort, no copies
  } else if (options.yieldTurn && samples.length > 1024) {
    ordered = await mergeSortSamplesAsync(samples, options, yieldCounter);
  } else {
    ordered = samples.map((s, i) => ({ s, i })).sort((p, q) => p.s.t - q.s.t || p.i - q.i).map((e) => e.s);
  }
  const out: Sample[] = [];
  for (let i = 0; i < ordered.length; i++) {
    if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
    const s = ordered[i];
    if (out.length && out[out.length - 1].t === s.t) out[out.length - 1] = s;
    else out.push(s);
  }
  return out;
}

async function toDroneAsync(id: number, name: string, samples: Sample[], options: DroneImportOptions, yieldCounter: InlineYieldCounter): Promise<RawDrone> {
  const sorted = await sortSamplesAsync(samples, options, yieldCounter);
  const first = sorted[0];
  const segments = await samplesToSegmentsAsync(sorted, options);
  const lights = await samplesToLightsAsync(sorted, options, yieldCounter);
  return {
    id, name, startM: [first.x, first.y, first.z],
    segments,
    lights,
  };
}

const rgbOf = (r: number, g: number, b: number): [number, number, number] | null =>
  Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)
    ? [Math.max(0, Math.min(255, r)), Math.max(0, Math.min(255, g)), Math.max(0, Math.min(255, b))]
    : null;

function decodeText(bytes: Uint8Array, label: string): string {
  if (bytes.length > DRONE_CSV_MAX_BYTES) throw new DroneImportError(`${label} is ${bytes.length} bytes (limit ${DRONE_CSV_MAX_BYTES}).`, 'size');
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/** Cooperative async CSV row splitter used when `options.yieldTurn` is active so inline tokenization honors FL9 timeout (`R7-M8`). */
async function parseCsvRowsAsync(text: string, maxRows: number, options: DroneImportOptions): Promise<string[][]> {
  if (!options.yieldTurn) return parseCsvRows(text, maxRows);
  const checkpointChars = 16_384;
  let nextCheckpoint = checkpointChars;
  let semicolons = 0;
  let commas = 0;
  // Match the synchronous first-line heuristic, including separators inside quotes.
  for (let n = 0; n < text.length; n++) {
    const c = text.charCodeAt(n);
    if (c === 10) break;
    if (c === 59) semicolons++;
    else if (c === 44) commas++;
    if (n + 1 >= nextCheckpoint) {
      nextCheckpoint = n + 1 + checkpointChars;
      await yieldIfInline(options);
    }
  }
  const delim = semicolons > commas ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const earlyEnd = i + 4 * checkpointChars;
  nextCheckpoint = i + checkpointChars;
  let nextFieldCheck = nextCheckpoint;
  const end = text.length;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.length > 1 || row[0].trim() !== '') {
      if (rows.length >= maxRows) throw new DroneImportError(`CSV has more than ${maxRows - 1} data rows.`, 'limit');
      rows.push(row);
    }
    row = [];
  };
  for (; i < end; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
    // Check for long fields every short chunk. Ordinary rows use wider chunks
    // after the first four checkpoints. Escaped quotes can cross either boundary.
    const consumed = i + 1;
    if (consumed >= nextFieldCheck) {
      nextFieldCheck = consumed + checkpointChars;
      const longField = field.length >= checkpointChars;
      if (consumed >= nextCheckpoint || longField) {
        nextCheckpoint = consumed + (consumed < earlyEnd || longField ? checkpointChars : 4 * checkpointChars);
        await yieldIfInline(options);
      }
    }
  }
  if (field !== '' || row.length) endRow();
  await yieldIfInline(options);
  return rows;
}

/** Generic single-file drone CSV (StageForge axes). */
export async function importDroneCsv(bytes: Uint8Array, options: DroneImportOptions = {}): Promise<DroneImportResult> {
  const report: DroneImportReport = { dialect: 'csv', droneCount: 0, durationMs: 0, approximations: [], discarded: [], warnings: [] };
  const rows = await parseCsvRowsAsync(decodeText(bytes, 'CSV'), DRONE_CSV_MAX_ROWS + 1, options);
  if (rows.length < 2) throw new DroneImportError('CSV needs a header row and at least one sample.', 'format');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const tMs = col('time_ms', 't_ms', 'ms');
  const tS = col('time_s', 't_s', 'seconds', 'time');
  const cId = col('id', 'drone', 'drone_id');
  const cx = col('x'), cy = col('y'), cz = col('z');
  const cr = col('r', 'red'), cg = col('g', 'green'), cb = col('b', 'blue');
  if ((tMs < 0 && tS < 0) || cId < 0 || cx < 0 || cy < 0 || cz < 0) {
    throw new DroneImportError('CSV header needs time_ms (or time_s), id, x, y, z (optional r, g, b).', 'format');
  }
  const used = new Set([tMs, tS, cId, cx, cy, cz, cr, cg, cb].filter((c) => c >= 0));
  const extra = header.filter((_, i) => !used.has(i));
  if (extra.length) new ReportLog(report.discarded).add(`Unused CSV columns: ${extra.slice(0, 12).join(', ')}.`);
  const byId = new Map<string, Sample[]>();
  for (let r = 1; r < rows.length; r++) {
    if (options.yieldTurn && (r & 4095) === 0) await yieldIfInline(options);
    const row = rows[r];
    const t = tMs >= 0 ? num(row[tMs]) : num(row[tS]) * 1000;
    const x = num(row[cx]), y = num(row[cy]), z = num(row[cz]);
    const id = (row[cId] ?? '').trim();
    if (!id || ![t, x, y, z].every(Number.isFinite)) throw new DroneImportError(`CSV row ${r + 1} has a missing or non-numeric value.`, 'value');
    if (t < 0) throw new DroneImportError(`CSV row ${r + 1} has a negative time.`, 'value');
    if (t > SFTJ_MAX_DURATION_MS) throw new DroneImportError(`CSV row ${r + 1} has time ${t} ms (limit ${SFTJ_MAX_DURATION_MS} ms = 1 h).`, 'limit');
    let list = byId.get(id);
    if (!list) {
      if (byId.size >= DRONE_CSV_MAX_DRONES) throw new DroneImportError(`CSV has more than ${DRONE_CSV_MAX_DRONES} drones.`, 'limit');
      list = [];
      byId.set(id, list);
    }
    list.push({ t, x, y, z, rgb: cr >= 0 && cg >= 0 && cb >= 0 ? rgbOf(num(row[cr]), num(row[cg]), num(row[cb])) : null });
  }
  const keys = [...byId.keys()];
  const numeric = keys.every((k) => /^\d{1,9}$/.test(k));
  const yieldCounter: InlineYieldCounter = { ops: 0 };
  const drones: RawDrone[] = [];
  for (let i = 0; i < keys.length; i++) {
    if (options.yieldTurn && i > 0 && (i & 15) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const k = keys[i];
    drones.push(await toDroneAsync(numeric ? Number(k) : i + 1, k, byId.get(k)!, options, yieldCounter));
  }
  report.approximations.push(`Samples are joined by straight constant-speed segments; runs within ${DRONE_CSV_MERGE_TOLERANCE_M * 100} cm of a straight line were merged.`);
  return finishDroneImport(drones, report, options);
}

/** Skybrush per-drone CSV columns of one file → samples (StageForge axes), cooperatively yielding inline (`R8-M9`/`R10-M8`). */
async function skybrushCsvSamplesAsync(
  text: string,
  label: string,
  discarded: ReportLog,
  rowBudget: { left: number },
  options: DroneImportOptions,
  yieldCounter: InlineYieldCounter,
): Promise<Sample[]> {
  const rows = await parseCsvRowsAsync(text, rowBudget.left + 1, options);
  if (rows.length < 2) throw new DroneImportError(`${label}: needs a header row and at least one sample.`, 'format');
  rowBudget.left -= rows.length - 1;
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const tMs = col('time [msec]', 'time [ms]');
  const tS = col('time', 'time [s]', 'time [sec]');
  const cx = col('x [m]'), cy = col('y [m]'), cz = col('z [m]');
  const cr = col('red'), cg = col('green'), cb = col('blue');
  if ((tMs < 0 && tS < 0) || cx < 0 || cy < 0 || cz < 0) {
    throw new DroneImportError(`${label}: Skybrush CSV needs "Time [msec]", "x [m]", "y [m]", "z [m]".`, 'format');
  }
  const used = new Set([tMs, tS, cx, cy, cz, cr, cg, cb].filter((c) => c >= 0));
  for (let i = 0; i < header.length; i++) if (!used.has(i)) discarded.add(`Skybrush CSV column "${rows[0][i].trim()}" is not previewed.`);
  const out: Sample[] = [];
  for (let r = 1; r < rows.length; r++) {
    if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
    const row = rows[r];
    const t = tMs >= 0 ? num(row[tMs]) : num(row[tS]) * 1000;
    const sx = num(row[cx]), sy = num(row[cy]), sz = num(row[cz]);
    if (![t, sx, sy, sz].every(Number.isFinite)) throw new DroneImportError(`${label}: row ${r + 1} has a missing or non-numeric value.`, 'value');
    if (t < 0) throw new DroneImportError(`${label}: row ${r + 1} has a negative time.`, 'value');
    if (t > SFTJ_MAX_DURATION_MS) throw new DroneImportError(`${label}: row ${r + 1} has time ${t} ms (limit ${SFTJ_MAX_DURATION_MS} ms = 1 h).`, 'limit');
    const [x, y, z] = skybrushToStageforge(sx, sy, sz);
    out.push({ t, x, y, z, rgb: cr >= 0 && cg >= 0 && cb >= 0 ? rgbOf(num(row[cr]), num(row[cg]), num(row[cb])) : null });
  }
  return out;
}

/** Skybrush "export to CSV" ZIP: one CSV per drone (sorted by entry name for deterministic ids). */
export async function importSkybrushCsvZip(
  bytes: Uint8Array, options: DroneImportOptions = {}, opened: BoundedZip | null = null,
): Promise<DroneImportResult> {
  const report: DroneImportReport = { dialect: 'skybrush-csv', droneCount: 0, durationMs: 0, approximations: [], discarded: [], warnings: [] };
  // `L6`: entries are inflated streamed with early abort (`openBoundedZipAsync`); `read` then serves the cache.
  const zip = opened ?? await openBoundedZipAsync(bytes, options);
  const files = zip.entries.filter((e) => /\.csv$/i.test(e.name) && !e.name.split('/').some((s) => s.startsWith('__MACOSX') || s.startsWith('.')))
    .map((e) => e.name).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (!files.length) throw new DroneImportError('ZIP contains no .csv files.', 'format');
  if (files.length > DRONE_CSV_MAX_DRONES) throw new DroneImportError(`ZIP contains ${files.length} drone CSVs (limit ${DRONE_CSV_MAX_DRONES}).`, 'limit');
  const discarded = new ReportLog(report.discarded);
  const budget = { left: DRONE_CSV_MAX_ROWS };
  const yieldCounter: InlineYieldCounter = { ops: 0 };
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const drones: RawDrone[] = [];
  for (let i = 0; i < files.length; i++) {
    if (options.yieldTurn && i > 0 && (i & 15) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const name = files[i];
    const text = decoder.decode(zip.read(name));
    const samples = await skybrushCsvSamplesAsync(text, name, discarded, budget, options, yieldCounter);
    drones.push(await toDroneAsync(i + 1, name.replace(/^.*\//, '').replace(/\.csv$/i, ''), samples, options, yieldCounter));
  }
  report.approximations.push(`Axis convention ${SKYBRUSH_AXIS_CONVENTION}.`);
  report.approximations.push(`Samples are joined by straight constant-speed segments; runs within ${DRONE_CSV_MERGE_TOLERANCE_M * 100} cm of a straight line were merged.`);
  return finishDroneImport(drones, report, options);
}
