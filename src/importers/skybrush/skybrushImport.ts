import { importDroneCsv, importSkybrushCsvZip } from '../droneCsv/droneCsvImport';
import {
  combineAxes,
  createDroneImportBudget,
  type DroneImportBudget,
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
  spendLightKey,
  spendPoint,
  spendSegment,
  throwIfAborted,
  yieldIfInline,
} from '../droneImportCommon';
import { looksLikeZip, openBoundedZipAsync, type BoundedZip, ZIP_MAX_ENTRY_BYTES, zipNameProblem } from './boundedZip';
import { compileLedctrlAsync, parseSkybAsync, SKYBRUSH_AXIS_CONVENTION, skybrushToStageforge } from './skybrushSpec';

/**
 * Wave F4 Skybrush show importer (lazy importer chunk; runs inside `droneImportWorker.ts` when workers exist).
 * VIRTUAL PREVIEW ONLY — it reads choreography for the 3D preview; nothing is ever uploaded, armed or flown.
 *
 * `.skyc` (a ZIP holding `show.json`, or the raw `show.json` itself): `version: 1`, `swarm.drones[]` with
 * `settings.trajectory = { version: 1, takeoffTime, points: [[tSec, [x, y, z], [[cx, cy, cz], …]], …] }` (times are
 * relative to `takeoffTime`; each point's control list holds the INTERIOR Bézier points from the previous point, so
 * 0 → linear … 6 → 7th order) and `settings.lights = { version: 1, data: <base64 ledctrl> }` or
 * `{ version: 1, keys: [[tSec, [r, g, b], "step" | "linear"], …] }`. Either may be `{ "$ref": "path/in/archive.json" }`
 * (path-validated, never outside the archive; each referenced file is parsed ONCE per import and shared). Every drone
 * still spends the import's ONE show-wide `DroneImportBudget` (`H1`) when it is expanded. Drones hold their first point before takeoff. JSON nests at most 32
 * deep and `__proto__` / `constructor` / `prototype` keys are dropped. Pyro, RTH, yaw control, events, radio and
 * mission sections are discarded and reported. Coordinates use `skybrushSpec`'s pinned axis convention.
 */
export const SKYBRUSH_IMPORT_SENTINEL = 'stageforge.import.skybrush.v1';

export const SKYC_MAX_JSON_DEPTH = 32;
export const SKYC_MAX_DRONES = 2048;
const BANNED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DISCARDED_SECTIONS: Readonly<Record<string, string>> = Object.freeze({
  pyro: 'Pyro payload cues are never armed by StageForge and were discarded.',
  rth: 'Return-to-home plans are flight-only and were discarded.',
  yawControl: 'Drone yaw (heading) control is not previewed and was discarded.',
  events: 'Show events / triggers were discarded.',
  radio: 'Radio / link settings were discarded.',
  mission: 'Mission (flight-controller) settings were discarded.',
});

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Max bracket depth outside strings (checked BEFORE `JSON.parse`, so hostile nesting never reaches the parser). */
export function jsonDepth(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x7b || c === 0x5b) { if (++depth > max) max = depth; }
    else if (c === 0x7d || c === 0x5d) depth--;
  }
  return max;
}

/** Bounded, prototype-safe JSON parse. */
export function parseSafeJson(bytes: Uint8Array, label: string): Json {
  if (bytes.length > ZIP_MAX_ENTRY_BYTES) throw new DroneImportError(`${label} is ${bytes.length} bytes (limit ${ZIP_MAX_ENTRY_BYTES}).`, 'size');
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (jsonDepth(text) > SKYC_MAX_JSON_DEPTH) throw new DroneImportError(`${label} nests deeper than ${SKYC_MAX_JSON_DEPTH} levels.`, 'limit');
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, (key, value) => (BANNED_KEYS.has(key) ? undefined : value)) as Json;
  } catch {
    throw new DroneImportError(`${label} is not valid JSON.`, 'format');
  }
}

const isObject = (v: Json | undefined): v is { [key: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: Json | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

function vec3(v: Json | undefined, label: string): [number, number, number] {
  if (!Array.isArray(v) || v.length < 3 || !isNum(v[0]) || !isNum(v[1]) || !isNum(v[2])) throw new DroneImportError(`${label} must be [x, y, z] numbers.`, 'value');
  return [v[0], v[1], v[2]];
}

interface RefContext {
  zip: BoundedZip | null;
  /** `H1`: parsed `$ref` JSON per normalized archive path (a shared file is parsed once per import). */
  cache: Map<string, Json>;
}

/** Resolve `{ "$ref": "path" }` against the archive (path-validated); plain values pass through. */
function deref(value: Json | undefined, ctx: RefContext, label: string): Json | undefined {
  if (!isObject(value) || typeof value.$ref !== 'string') return value;
  const path = value.$ref.replace(/^\.\//, '');
  const problem = zipNameProblem(path);
  if (problem) throw new DroneImportError(`${label} $ref "${path.slice(0, 80)}" ${problem}.`, 'value');
  if (!ctx.zip) throw new DroneImportError(`${label} $ref needs a .skyc archive.`, 'format');
  if (!ctx.zip.has(path)) throw new DroneImportError(`${label} $ref "${path.slice(0, 80)}" is not in the archive.`, 'value');
  let resolved = ctx.cache.get(path);
  if (resolved === undefined) {
    resolved = parseSafeJson(ctx.zip.read(path), path);
    ctx.cache.set(path, resolved);
  }
  if (isObject(resolved) && typeof resolved.$ref === 'string') throw new DroneImportError(`${label} $ref chains are not allowed.`, 'value');
  return resolved;
}

async function parseTrajectoryAsync(
  value: Json | undefined,
  label: string,
  approx: ReportLog,
  budget: DroneImportBudget,
  options: DroneImportOptions,
  yieldCounter: InlineYieldCounter,
): Promise<{ startM: [number, number, number]; segments: RawDroneSegment[] }> {
  if (!isObject(value)) throw new DroneImportError(`${label} has no trajectory.`, 'format');
  if (value.version !== undefined && value.version !== 1) throw new DroneImportError(`${label} trajectory version ${String(value.version)} is not supported.`, 'format');
  const takeoff = isNum(value.takeoffTime) ? value.takeoffTime : 0;
  const points = value.points;
  if (!Array.isArray(points) || !points.length) throw new DroneImportError(`${label} trajectory has no points.`, 'format');
  const conv = (p: [number, number, number]) => skybrushToStageforge(p[0], p[1], p[2]);
  let prevT = -Infinity;
  let prev: [number, number, number] = [0, 0, 0];
  let startM: [number, number, number] = [0, 0, 0];
  const segments: RawDroneSegment[] = [];
  let elevated = false;
  for (let i = 0; i < points.length; i++) {
    if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
    const entry = points[i];
    spendPoint(budget);
    if (!Array.isArray(entry) || entry.length < 2 || !isNum(entry[0])) throw new DroneImportError(`${label} point ${i} must be [t, [x, y, z], controls].`, 'value');
    const t = (takeoff + entry[0]) * 1000;
    if (t < prevT) throw new DroneImportError(`${label} point ${i} goes back in time.`, 'value');
    const pos = conv(vec3(entry[1], `${label} point ${i}`));
    if (i === 0) {
      startM = pos;
    } else if (t > prevT) {
      const ctrlRaw = entry[2] ?? [];
      if (!Array.isArray(ctrlRaw) || ctrlRaw.length > 6) throw new DroneImportError(`${label} point ${i} has more than 6 control points.`, 'value');
      const ctrl = ctrlRaw.map((c, k) => conv(vec3(c, `${label} point ${i} control ${k}`)));
      const all = [prev, ...ctrl, pos];
      const { degree, points: pts } = combineAxes(all.map((p) => p[0]), all.map((p) => p[1]), all.map((p) => p[2]));
      if (degree !== all.length - 1) elevated = true;
      spendSegment(budget);
      segments.push({ t0Ms: prevT, t1Ms: t, degree, points: pts });
    }
    prevT = t;
    prev = pos;
  }
  if (elevated) approx.add('Quadratic / 4th–6th order Bézier segments were promoted by exact degree elevation.');
  return { startM, segments };
}

async function decodeBase64Async(text: string, label: string, options: DroneImportOptions): Promise<Uint8Array> {
  const clean = text.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new DroneImportError(`${label} light data is not base64.`, 'format');
  if (clean.length > ZIP_MAX_ENTRY_BYTES * 2) throw new DroneImportError(`${label} light data is too large.`, 'size');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    if (options.yieldTurn && (i & 65535) === 0 && i > 0) await yieldIfInline(options);
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function parseLightsAsync(
  value: Json | undefined,
  label: string,
  durationMs: number,
  discarded: ReportLog,
  budget: DroneImportBudget,
  options: DroneImportOptions,
  yieldCounter: InlineYieldCounter,
): Promise<RawDroneLightKey[]> {
  if (value === undefined || value === null) return [];
  if (!isObject(value)) throw new DroneImportError(`${label} lights must be an object.`, 'format');
  if (value.version !== undefined && value.version !== 1) throw new DroneImportError(`${label} lights version ${String(value.version)} is not supported.`, 'format');
  if (typeof value.data === 'string') {
    const raw = await decodeBase64Async(value.data, label, options);
    return compileLedctrlAsync(raw, { durationMs, discarded, budget, importOptions: options, yieldCounter });
  }
  if (Array.isArray(value.keys)) {
    const keys = value.keys;
    const scale255 = keys.some((k) => Array.isArray(k) && Array.isArray(k[1]) && k[1].some((c) => isNum(c) && c > 1));
    const out: RawDroneLightKey[] = [];
    for (let i = 0; i < keys.length; i++) {
      if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
      const k = keys[i];
      if (!Array.isArray(k) || !isNum(k[0])) throw new DroneImportError(`${label} light key ${i} must be [t, [r, g, b], mode].`, 'value');
      spendLightKey(budget);
      const rgb = vec3(k[1], `${label} light key ${i}`).map((c) => (scale255 ? c : c * 255)) as [number, number, number];
      out.push({ tMs: k[0] * 1000, rgb, mode: k[2] === 'linear' ? 1 : 0 });
    }
    return out.sort((a, b) => a.tMs - b.tMs);
  }
  throw new DroneImportError(`${label} lights need "data" (base64 ledctrl) or "keys".`, 'format');
}

function reportSections(obj: Json | undefined, discarded: ReportLog): void {
  if (!isObject(obj)) return;
  for (const key of Object.keys(obj)) if (DISCARDED_SECTIONS[key]) discarded.add(DISCARDED_SECTIONS[key]);
}

/** Import a Skybrush `.skyc` show (ZIP or raw `show.json`). */
export async function importSkyc(bytes: Uint8Array, options: DroneImportOptions = {}, opened: BoundedZip | null = null): Promise<DroneImportResult> {
  const report: DroneImportReport = { dialect: 'skyc', droneCount: 0, durationMs: 0, approximations: [], discarded: [], warnings: [] };
  const approx = new ReportLog(report.approximations);
  const discarded = new ReportLog(report.discarded);
  approx.add(`Axis convention ${SKYBRUSH_AXIS_CONVENTION}.`);
  // `L6` / `R7-M8`: every entry is inflated streamed with early abort & cooperative inline yield up front.
  const zip = opened ?? (looksLikeZip(bytes) ? await openBoundedZipAsync(bytes, options) : null);
  let showBytes: Uint8Array;
  if (zip) {
    const name = zip.has('show.json') ? 'show.json' : null;
    if (!name) throw new DroneImportError('.skyc archive has no show.json.', 'format');
    showBytes = zip.read(name);
  } else showBytes = bytes;
  const show = parseSafeJson(showBytes, 'show.json');
  if (!isObject(show)) throw new DroneImportError('show.json must be a JSON object.', 'format');
  if (show.version !== 1) throw new DroneImportError(`Unsupported .skyc version ${String(show.version)}.`, 'format');
  reportSections(show, discarded);
  const swarm = show.swarm;
  const list = isObject(swarm) ? swarm.drones : undefined;
  if (!Array.isArray(list) || !list.length) throw new DroneImportError('show.json has no swarm.drones.', 'format');
  if (list.length > SKYC_MAX_DRONES) throw new DroneImportError(`show.json has ${list.length} drones (limit ${SKYC_MAX_DRONES}).`, 'limit');
  const ctx: RefContext = { zip, cache: new Map() };
  const budget = createDroneImportBudget();
  const yieldCounter: InlineYieldCounter = { ops: 0 };
  const parsed: Array<{ i: number; label: string; settings: { [key: string]: Json }; traj: { startM: [number, number, number]; segments: RawDroneSegment[] }; name: string | undefined }> = [];
  for (let i = 0; i < list.length; i++) {
    if (options.yieldTurn && i > 0 && (i & 31) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const drone = list[i];
    const label = `Drone ${i + 1}`;
    if (!isObject(drone)) throw new DroneImportError(`${label} must be an object.`, 'format');
    const settings = isObject(drone.settings) ? drone.settings : drone;
    reportSections(drone, discarded);
    if (settings !== drone) reportSections(settings, discarded);
    const traj = await parseTrajectoryAsync(deref(settings.trajectory, ctx, label), label, approx, budget, options, yieldCounter);
    parsed.push({ i, label, settings, traj, name: typeof settings.name === 'string' ? settings.name.slice(0, 64) : undefined });
  }
  const showEnd = Math.max(1000, ...parsed.map((p) => (p.traj.segments.length ? p.traj.segments[p.traj.segments.length - 1].t1Ms : 0)));
  const drones: RawDrone[] = [];
  for (let i = 0; i < parsed.length; i++) {
    if (options.yieldTurn && i > 0 && (i & 31) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const p = parsed[i];
    drones.push({
      id: p.i + 1, name: p.name, startM: p.traj.startM, segments: p.traj.segments,
      lights: await parseLightsAsync(deref(p.settings.lights, ctx, p.label), p.label, showEnd, discarded, budget, options, yieldCounter),
    });
  }
  return finishDroneImport(drones, report, options);
}

/** Import one or more Skybrush `.skyb` drone files as one swarm (drone index from metadata, else file order). */
export async function importSkyb(files: ReadonlyArray<{ name: string; bytes: Uint8Array }>, options: DroneImportOptions = {}): Promise<DroneImportResult> {
  const report: DroneImportReport = { dialect: 'skyb', droneCount: 0, durationMs: 0, approximations: [], discarded: [], warnings: [] };
  const approx = new ReportLog(report.approximations);
  const discarded = new ReportLog(report.discarded);
  approx.add(`Axis convention ${SKYBRUSH_AXIS_CONVENTION}.`);
  if (!files.length) throw new DroneImportError('No .skyb files were given.', 'format');
  if (files.length > SKYC_MAX_DRONES) throw new DroneImportError(`${files.length} .skyb files (limit ${SKYC_MAX_DRONES}).`, 'limit');
  const budget = createDroneImportBudget();
  const yieldCounter: InlineYieldCounter = { ops: 0 };
  const parsed: Array<{ name: string; skyb: Awaited<ReturnType<typeof parseSkybAsync>> }> = [];
  for (let i = 0; i < files.length; i++) {
    if (options.yieldTurn && i > 0 && (i & 31) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const f = files[i];
    if (f.bytes.length > ZIP_MAX_ENTRY_BYTES) throw new DroneImportError(`${f.name} is ${f.bytes.length} bytes (limit ${ZIP_MAX_ENTRY_BYTES}).`, 'size');
    parsed.push({ name: f.name, skyb: await parseSkybAsync(f.bytes, discarded, approx, budget, options, yieldCounter) });
  }
  const showIds = new Set(parsed.map((p) => p.skyb.showId).filter((s): s is string => Boolean(s)));
  if (showIds.size > 1) report.warnings.push(`The .skyb files come from ${showIds.size} different shows.`);
  const usedIdx = new Set<number>();
  const showEnd = Math.max(1000, ...parsed.map((p) => (p.skyb.segments.length ? p.skyb.segments[p.skyb.segments.length - 1].t1Ms : 0)));
  const drones: RawDrone[] = [];
  for (let order = 0; order < parsed.length; order++) {
    if (options.yieldTurn && order > 0 && (order & 31) === 0) await yieldIfInline(options);
    else throwIfAborted(options.signal);
    const p = parsed[order];
    let id = p.skyb.droneIndex !== undefined ? p.skyb.droneIndex + 1 : order + 1;
    if (usedIdx.has(id)) {
      report.warnings.push(`${p.name}: drone index ${id - 1} is used twice; the file order was used instead.`);
      id = order + 1;
      while (usedIdx.has(id)) id += files.length;
    }
    usedIdx.add(id);
    const lights: RawDroneLightKey[] = [];
    for (const prog of p.skyb.lightPrograms) {
      // `M-R3-4` / `R9-M6` / `R10-M8`: compile cooperatively with shared monotonic yield counter across all blocks.
      const compiled = await compileLedctrlAsync(prog, { durationMs: showEnd, discarded, budget, importOptions: options, yieldCounter });
      for (const k of compiled) lights.push(k);
    }
    drones.push({ id, name: p.name, startM: p.skyb.startM, segments: p.skyb.segments, lights });
  }
  return finishDroneImport(drones, report, options);
}

/**
 * Import one drone show file by name / content: `.skyc`, `.skyb`, `.csv`, or `.zip` (holding `show.json` → `.skyc`,
 * per-drone `*.csv` → Skybrush CSV, or `*.skyb` files).
 */
export async function importDroneFile(fileName: string, bytes: Uint8Array, options: DroneImportOptions = {}): Promise<DroneImportResult> {
  throwIfAborted(options.signal);
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.skyb')) return importSkyb([{ name: fileName, bytes }], options);
  if (lower.endsWith('.skyc')) return importSkyc(bytes, options);
  if (lower.endsWith('.csv') && !looksLikeZip(bytes)) return importDroneCsv(bytes, options);
  if (looksLikeZip(bytes)) {
    const zip = await openBoundedZipAsync(bytes, options);
    if (zip.has('show.json')) return importSkyc(bytes, options, zip);
    const skybs = zip.entries.filter((e) => /\.skyb$/i.test(e.name)).map((e) => e.name).sort();
    if (skybs.length) return importSkyb(skybs.map((name) => ({ name, bytes: zip.read(name) })), options);
    return importSkybrushCsvZip(bytes, options, zip);
  }
  throw new DroneImportError(`"${fileName.slice(0, 80)}" is not a .skyc, .skyb, .csv or .zip drone show.`, 'format');
}

/** Import several selected files: many `.skyb` files form one swarm; otherwise exactly one file is expected. */
export async function importDroneFiles(files: ReadonlyArray<{ name: string; bytes: Uint8Array }>, options: DroneImportOptions = {}): Promise<DroneImportResult> {
  if (files.length > 1 && files.every((f) => f.name.toLowerCase().endsWith('.skyb'))) return importSkyb(files, options);
  if (files.length !== 1) throw new DroneImportError('Select one show file (or several .skyb drone files).', 'format');
  return importDroneFile(files[0].name, files[0].bytes, options);
}
