import type {
  FireworkFamily,
  SpectacleFireworkEvent,
  SpectacleProgram,
  SpectacleQuaternion,
  SpectacleRack,
  SpectacleRgb,
  SpectacleVec3,
} from '../../types/spectacleTypes';
import { CsvFormatError, parseCsvStream, parseFiniteNumber, type CsvByteSource } from '../csvReader';
import { clampCaliberMm, FIREWORK_FAMILIES, sizeFromCaliberMm, solveLiftTimeMs } from '../../spectacle/fireworks/effectLibrary';
import { multiplyQuaternions, normalizeQuaternion, rotateByQuaternion } from '../../spectacle/fireworks/shellCompiler';

/**
 * Wave F3 firework CSV importer (lazy chunk): StageForge Simple CSV and Finale 3D Generic CSV script exports, built on
 * the hardened F1 `csvReader` (8 MiB cap, UTF-8 BOM strip / UTF-16LE detection, NUL rejection, formula-prefix
 * stripping, strict finite numbers, `Map` headers) with a 20,000-row / 4,000-event cap and a 10 s abort timeout.
 *
 * The importer is ATOMIC (it never touches show state — `applyFinale3dImport` merges the result in one validated,
 * undoable edit) and PREVIEW-ONLY (`FL1`): every firing-system field (pins, modules, rails, channels, addresses,
 * e-match, cue / slate routing) is stripped and listed in `report.discarded`; nothing can be exported back to a
 * firing system. Finale DMX-CSV and unknown proprietary layouts are rejected with an actionable message.
 */
export const FINALE3D_IMPORT_SENTINEL = 'stageforge.import.finale3d.v1';

export const FIREWORK_IMPORT_LIMITS = Object.freeze({
  maxBytes: 8 * 1024 * 1024,
  maxRows: 20_000,
  maxEvents: 4000,
  maxRacks: 64,
  timeoutMs: 10_000,
  /** Program duration cap (ms) — the v24 program limit. */
  maxProgramMs: 3_600_000,
  /** Tail kept after the last break so long-life stars finish inside the program. */
  tailMs: 8000,
  /** Effect-time vs ignition + delay + prefire tolerance (ms). */
  crossCheckMs: 1,
});

export type FireworkCsvDialect = 'stageforge-simple' | 'finale-generic';
export type FireworkCsvTiming = 'burst' | 'launch' | 'ignition' | 'effect';

export interface FireworkImportReport {
  dialect: FireworkCsvDialect;
  timing: FireworkCsvTiming;
  approximations: string[];
  discarded: string[];
  warnings: string[];
  rows: number;
}

export interface FireworkImportResult {
  spectaclePatch: { fireworkRacks: SpectacleRack[]; programs: SpectacleProgram[] };
  racks: SpectacleRack[];
  events: SpectacleFireworkEvent[];
  report: FireworkImportReport;
}

export interface FireworkImportOptions {
  signal?: AbortSignal;
  programId?: string;
  programLabel?: string;
  /** Racks still free in the target show (default 64). */
  maxRacks?: number;
  timeoutMs?: number;
}

export class FireworkImportError extends Error {
  constructor(message: string, readonly code: 'format' | 'dmx' | 'unknown' | 'limit' | 'value' | 'aborted') {
    super(message);
    this.name = 'FireworkImportError';
  }
}

const FAMILY_SET = new Set<string>(FIREWORK_FAMILIES);
const DEG = Math.PI / 180;
const MAX_DETAILED_WARNINGS = 20;

/** Lower-case, unit-stripped, single-spaced header key (`"Ignition Time (s)"` → `ignition time`, unit `s`). */
export function normalizeHeader(raw: string): { key: string; unit: string | null } {
  let s = raw.trim().toLowerCase();
  let unit: string | null = null;
  const m = /\(([^)]*)\)\s*$/.exec(s) ?? /\[([^\]]*)\]\s*$/.exec(s);
  if (m) {
    unit = m[1].trim();
    s = s.slice(0, m.index);
  }
  s = s.replace(/[\s_\-.:/]+/g, ' ').trim();
  const tail = /^(.*) (ms|s|sec|m|mm|deg)$/.exec(s);
  if (tail && !unit && !['x', 'y', 'z'].includes(tail[1])) {
    unit = tail[2];
    s = tail[1];
  }
  return { key: s, unit };
}

/** Firing-system routing columns (always stripped, `FL1`). */
const FIRING_RE = /\b(pins?|modules?|addr(?:ess(?:es)?)?|rails?|channels?|e ?matche?s?|ematch(?:es)?|igniters?|cues?|slates?|firing(?: system)?|ports?|zones?|boards?|universe|dmx)\b/;
const DMX_RE = /\bdmx\b/;

interface Col {
  index: number;
  unit: string | null;
  raw: string;
}

class Columns {
  readonly byKey = new Map<string, Col>();
  readonly discarded: string[] = [];
  readonly used = new Set<number>();
  constructor(readonly headers: readonly string[]) {
    headers.forEach((raw, index) => {
      const { key, unit } = normalizeHeader(raw);
      if (key && !this.byKey.has(key)) this.byKey.set(key, { index, unit, raw: raw.trim() });
    });
  }
  find(...aliases: string[]): Col | undefined {
    for (const a of aliases) {
      const c = this.byKey.get(a);
      if (c) {
        this.used.add(c.index);
        return c;
      }
    }
    return undefined;
  }
  has(...aliases: string[]): boolean {
    return aliases.some((a) => this.byKey.has(a));
  }
}

const ALIASES = {
  ignition: ['ignition time', 'ignition', 'launch time', 'fire time', 'firing time'],
  effect: ['effect time', 'event time', 'burst time', 'effect'],
  delay: ['device delay', 'delay', 'ignition delay'],
  prefire: ['prefire', 'prefire time', 'pre fire', 'lift time', 'lift'],
  position: ['position', 'position name', 'pos', 'location', 'rack', 'rack name', 'rack id'],
  x: ['x', 'position x', 'pos x', 'x position'],
  y: ['y', 'position y', 'pos y', 'y position'],
  z: ['z', 'position z', 'pos z', 'z position'],
  angle: ['angle', 'tilt', 'elevation tilt'],
  pan: ['pan', 'rotation', 'heading', 'azimuth'],
  rackAngle: ['rack angle', 'rack tilt'],
  rackPan: ['rack pan', 'rack rotation', 'rack heading'],
  qx: ['qx', 'rack qx', 'quaternion x'],
  qy: ['qy', 'rack qy', 'quaternion y'],
  qz: ['qz', 'rack qz', 'quaternion z'],
  qw: ['qw', 'rack qw', 'quaternion w'],
  product: ['effect description', 'description', 'part name', 'part number', 'product', 'product name', 'effect name', 'item', 'name'],
  size: ['size', 'caliber', 'calibre', 'shell size'],
  color: ['color', 'colour'],
  height: ['height', 'burst height', 'effect height'],
  rowType: ['row type', 'record type', 'type'],
};

/** Parse a time cell to ms (`hh:mm:ss.fff`, `mm:ss.fff`, `hh:mm:ss:ff` @30 fps, or a number in `unit` / seconds). */
export function parseTimeMs(cell: string | undefined, unit: string | null, defaultUnit: 's' | 'ms' = 's'): number | null {
  if (cell === undefined) return null;
  const text = cell.trim();
  if (!text) return null;
  if (text.includes(':')) {
    const parts = text.split(':');
    if (parts.length < 2 || parts.length > 4 || parts.some((p) => parseFiniteNumber(p) === null)) return null;
    const nums = parts.map((p) => parseFiniteNumber(p)!);
    if (nums.some((n) => n < 0)) return null;
    let ms: number;
    if (nums.length === 4) ms = ((nums[0] * 60 + nums[1]) * 60 + nums[2]) * 1000 + (nums[3] / 30) * 1000;
    else if (nums.length === 3) ms = ((nums[0] * 60 + nums[1]) * 60 + nums[2]) * 1000;
    else ms = (nums[0] * 60 + nums[1]) * 1000;
    return Math.round(ms);
  }
  const v = parseFiniteNumber(text);
  if (v === null) return null;
  const u = (unit ?? defaultUnit).toLowerCase();
  return Math.round(u === 'ms' || u === 'msec' ? v : v * 1000);
}

/** Shell caliber (mm) from a size cell / description: `75mm`, `3"`, `3 in`, bare numbers (< 20 = inches). */
export function parseCaliberMm(text: string | undefined): number | null {
  if (!text) return null;
  const t = text.toLowerCase();
  const mm = /(\d+(?:\.\d+)?)\s*mm\b/.exec(t);
  if (mm) return Number(mm[1]);
  const inch = /(\d+(?:\.\d+)?)\s*(?:"|''|in\b|inch(?:es)?\b)/.exec(t);
  if (inch) return Number(inch[1]) * 25.4;
  const bare = parseFiniteNumber(t);
  if (bare !== null && bare > 0) return bare < 20 ? bare * 25.4 : bare;
  return null;
}

const COLOR_WORDS: ReadonlyArray<[RegExp, SpectacleRgb]> = [
  [/\bred\b/, [1, 0.05, 0.03]],
  [/\bgreen\b/, [0.05, 1, 0.1]],
  [/\bblue\b/, [0.1, 0.25, 1]],
  [/\b(?:purple|violet|magenta)\b/, [0.6, 0.1, 1]],
  [/\bpink\b/, [1, 0.4, 0.7]],
  [/\b(?:aqua|cyan|teal|turquoise)\b/, [0.1, 0.9, 0.9]],
  [/\b(?:gold|golden|glitter)\b/, [1, 0.62, 0.18]],
  [/\b(?:yellow|lemon)\b/, [1, 0.85, 0.1]],
  [/\borange\b/, [1, 0.45, 0.05]],
  [/\b(?:white|silver|strobe)\b/, [1, 1, 1]],
];

/** Product-name keyword → family (first match wins; anything else falls back to `peony`). */
const FAMILY_WORDS: ReadonlyArray<[RegExp, FireworkFamily]> = [
  [/crossette|\bcross\b|split/, 'crossette'],
  [/willow|kamuro/, 'willow'],
  [/brocade/, 'brocade'],
  [/chrysanth|\bchrys\b|\bmum\b/, 'chrysanthemum'],
  [/\bpalm\b|coconut/, 'palm'],
  [/\bring\b|\bhalo\b|saturn/, 'ring'],
  [/comet|candle|tail|rising/, 'comet'],
  [/\bmines?\b|gerb|fountain/, 'mine'],
  [/peon(?:y|ies)|dahlia|pistil/, 'peony'],
];

export interface ProductClass {
  family: FireworkFamily;
  rgb: SpectacleRgb | null;
  caliberMm: number | null;
  keyword: string | null;
}

/** Classify an effect description / part name into a family, colour and caliber. */
export function classifyProduct(name: string): ProductClass {
  const t = name.toLowerCase();
  let family: FireworkFamily = 'peony';
  let keyword: string | null = null;
  for (const [re, f] of FAMILY_WORDS) {
    const m = re.exec(t);
    if (m) {
      family = f;
      keyword = m[0];
      break;
    }
  }
  let rgb: SpectacleRgb | null = null;
  for (const [re, c] of COLOR_WORDS) if (re.test(t)) { rgb = [...c] as SpectacleRgb; break; }
  return { family, rgb, caliberMm: parseCaliberMm(t), keyword };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Yaw (about +Y) ⊗ tilt (about local +X) quaternion, normalized — same convention as `yawPitchToQuaternion`. */
export function yawTiltQuaternion(yawDeg: number, tiltDeg: number): [number, number, number, number] {
  const hy = (yawDeg * DEG) / 2;
  const hx = (tiltDeg * DEG) / 2;
  return normalizeQuaternion(multiplyQuaternions([0, Math.sin(hy), 0, Math.cos(hy)], [Math.sin(hx), 0, 0, Math.cos(hx)]));
}

function sanitizeId(raw: string, prefix: string, taken: Set<string>): string {
  const slug = raw.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  const base = slug ? `${prefix}-${slug}` : prefix;
  let id = base.slice(0, 64);
  for (let n = 2; taken.has(id); n++) id = `${base.slice(0, 58)}-${n}`;
  taken.add(id);
  return id;
}

function abortError(): FireworkImportError {
  return new FireworkImportError('Firework CSV import was cancelled or timed out (10 s limit).', 'aborted');
}

async function* chunked(bytes: Uint8Array, signal: AbortSignal | undefined): AsyncGenerator<Uint8Array> {
  const size = 256 * 1024;
  for (let i = 0; i < bytes.length; i += size) {
    // Yield to the macrotask queue so the timeout / caller abort can fire between chunks.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (signal?.aborted) throw abortError();
    yield bytes.subarray(i, Math.min(bytes.length, i + size));
  }
}

function toBytes(input: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof input === 'string') return new TextEncoder().encode(input);
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function combinedSignal(options: FireworkImportOptions): { signal: AbortSignal | undefined; cancel(): void } {
  const timeoutMs = clamp(options.timeoutMs ?? FIREWORK_IMPORT_LIMITS.timeoutMs, 1, FIREWORK_IMPORT_LIMITS.timeoutMs);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const outer = options.signal;
  const onAbort = () => ctl.abort();
  if (outer?.aborted) ctl.abort();
  else outer?.addEventListener('abort', onAbort, { once: true });
  return {
    signal: ctl.signal,
    cancel: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    },
  };
}

async function readRecords(input: string | Uint8Array | ArrayBuffer | CsvByteSource, signal: AbortSignal | undefined): Promise<string[][]> {
  const opts = { header: false, maxRows: FIREWORK_IMPORT_LIMITS.maxRows + 1, maxBytes: FIREWORK_IMPORT_LIMITS.maxBytes, signal };
  const run = async (delimiter: ',' | ';' | '\t', bytes: Uint8Array | null) => {
    const source: CsvByteSource = bytes ? chunked(bytes, signal) : (input as CsvByteSource);
    return (await parseCsvStream(source, { ...opts, delimiter })).rows;
  };
  const bytes = typeof input === 'string' || input instanceof Uint8Array || input instanceof ArrayBuffer ? toBytes(input) : null;
  if (bytes && bytes.byteLength > FIREWORK_IMPORT_LIMITS.maxBytes) {
    throw new FireworkImportError(`CSV is ${bytes.byteLength} bytes; the limit is ${FIREWORK_IMPORT_LIMITS.maxBytes} bytes (8 MiB).`, 'limit');
  }
  let rows = await run(',', bytes);
  const head = rows.find((r) => r.some((c) => c.trim()));
  if (bytes && head && head.length === 1) {
    for (const d of [';', '\t'] as const) {
      if (head[0].includes(d)) {
        rows = await run(d, bytes);
        break;
      }
    }
  }
  return rows;
}

const MARKERS = new Map<string, 'header' | 'rack-header' | 'rack' | 'event'>([
  ['header', 'header'], ['event header', 'header'], ['rack header', 'rack-header'], ['rack', 'rack'], ['event', 'event'],
]);
const marker = (cell: string | undefined) => MARKERS.get(normalizeHeader((cell ?? '').replace(/^\s*#\s*/, '')).key);
const HEADER_MARKERS = new Set(['header', 'rack-header']);
const isRowTypeHeader = (cell: string | undefined) => ALIASES.rowType.includes(normalizeHeader(cell ?? '').key);

interface Layout {
  events: { cols: Columns; rows: Array<{ cells: string[]; line: number }> };
  racks: { cols: Columns; rows: Array<{ cells: string[]; line: number }> } | null;
}

/**
 * Split records into header / event / rack sections. `L10`: row-type markers are recognized ONLY when
 *  - the first record's column 0 is a structural header marker (`HEADER` / `EVENT HEADER` / `RACK HEADER`) — then
 *    column 0 of every record is a marker (`RACK` / `EVENT` / header rows), or
 *  - the first record is a plain header whose column 0 is a row-type column (`Row Type` / `Type` / `Record Type`) —
 *    then rows typed `Rack` are rack rows and every other row is an event row.
 * Otherwise the file is a plain first-row-header CSV, so a position literally named "Rack" / "Event" / "Header" in
 * column 0 is data, never a marker.
 */
function layout(records: string[][]): Layout {
  const nonBlank = records.map((cells, i) => ({ cells, line: i + 1 })).filter((r) => r.cells.some((c) => c.trim() !== ''));
  if (nonBlank.length === 0) throw new FireworkImportError('CSV is empty.', 'format');
  const first = marker(nonBlank[0].cells[0]);
  const markerMode = first !== undefined && HEADER_MARKERS.has(first);
  if (!markerMode) {
    const [head, ...body] = nonBlank;
    if (isRowTypeHeader(head.cells[0])) {
      const cols = new Columns(head.cells.slice(1));
      const eventRows: Array<{ cells: string[]; line: number }> = [];
      const rackRows: Array<{ cells: string[]; line: number }> = [];
      for (const r of body) (marker(r.cells[0]) === 'rack' ? rackRows : eventRows).push({ cells: r.cells.slice(1), line: r.line });
      return { events: { cols, rows: eventRows }, racks: rackRows.length ? { cols, rows: rackRows } : null };
    }
    return { events: { cols: new Columns(head.cells), rows: body }, racks: null };
  }
  let eventCols: Columns | null = null;
  let rackCols: Columns | null = null;
  const eventRows: Array<{ cells: string[]; line: number }> = [];
  const rackRows: Array<{ cells: string[]; line: number }> = [];
  for (const r of nonBlank) {
    const kind = marker(r.cells[0]);
    const rest = r.cells.slice(1);
    if (kind === 'header') eventCols = new Columns(rest);
    else if (kind === 'rack-header') rackCols = new Columns(rest);
    else if (kind === 'rack') rackRows.push({ cells: rest, line: r.line });
    else if (kind === 'event') eventRows.push({ cells: rest, line: r.line });
  }
  if (!eventCols) throw new FireworkImportError('Row-type CSV has no HEADER row describing the EVENT columns.', 'format');
  return {
    events: { cols: eventCols, rows: eventRows },
    racks: rackRows.length ? { cols: rackCols ?? eventCols, rows: rackRows } : null,
  };
}

function rejectDmx(cols: Columns): void {
  const keys = [...cols.byKey.keys()];
  const dmx = keys.some((k) => DMX_RE.test(k)) || (cols.has('universe') && keys.some((k) => /\b(channel|address)\b/.test(k)) && keys.some((k) => /\b(value|level|intensity)\b/.test(k)));
  if (dmx) {
    throw new FireworkImportError(
      'This looks like a Finale DMX-CSV export (DMX universes / channels). StageForge previews firework SCRIPTS only: export the show from Finale 3D as a Generic CSV script (Ignition / Effect Time, Position, Effect Description), or use the StageForge Simple CSV columns.',
      'dmx',
    );
  }
}

function discardFiring(cols: Columns, report: FireworkImportReport): void {
  for (const [key, col] of cols.byKey) {
    if (FIRING_RE.test(key) && !report.discarded.includes(col.raw)) report.discarded.push(col.raw);
  }
}

interface RackDraft {
  name: string;
  positionM: SpectacleVec3;
  quaternion: [number, number, number, number];
  explicit: boolean;
}

interface EventDraft {
  rackKey: string;
  family: FireworkFamily;
  launchMs: number;
  burstMs: number;
  direction: SpectacleVec3;
  heightM: number;
  sizeM: number;
  rgb: SpectacleRgb;
}

class Builder {
  readonly racks = new Map<string, RackDraft>();
  readonly events: EventDraft[] = [];
  private detailed = 0;
  private suppressed = 0;
  constructor(readonly report: FireworkImportReport) {}

  warn(message: string): void {
    if (this.detailed < MAX_DETAILED_WARNINGS) {
      this.report.warnings.push(message);
      this.detailed++;
    } else this.suppressed++;
  }

  note(message: string): void {
    if (!this.report.approximations.includes(message)) this.report.approximations.push(message);
  }

  finish(): void {
    if (this.suppressed) this.report.warnings.push(`… ${this.suppressed} more warning(s) not shown.`);
  }

  rack(key: string, name: string, positionM: SpectacleVec3, quaternion?: [number, number, number, number]): void {
    const existing = this.racks.get(key);
    if (!existing) {
      this.racks.set(key, { name, positionM, quaternion: quaternion ?? [0, 0, 0, 1], explicit: Boolean(quaternion) });
    } else if (quaternion && !existing.explicit) {
      existing.quaternion = quaternion;
      existing.explicit = true;
    }
  }

  push(line: number, draft: EventDraft): void {
    if (this.events.length >= FIREWORK_IMPORT_LIMITS.maxEvents) {
      this.events.push(draft);
      return;
    }
    if (draft.launchMs < 0) {
      this.warn(`Line ${line}: launch time ${draft.launchMs} ms is before 0 — clamped to 0 (break stays at ${Math.max(0, draft.burstMs)} ms).`);
      draft.launchMs = 0;
    }
    if (draft.burstMs < draft.launchMs) draft.burstMs = draft.launchMs;
    if (draft.burstMs > FIREWORK_IMPORT_LIMITS.maxProgramMs) {
      throw new FireworkImportError(`Line ${line}: break time ${draft.burstMs} ms exceeds the 1 hour program limit.`, 'value');
    }
    this.events.push(draft);
  }
}

function requireNumber(cell: string | undefined, line: number, name: string): number {
  const v = parseFiniteNumber(cell);
  if (v === null) throw new FireworkImportError(`Line ${line}: ${name} must be a finite number (got "${(cell ?? '').slice(0, 40)}").`, 'value');
  return v;
}

function optionalNumber(cell: string | undefined, line: number, name: string): number | null {
  if (cell === undefined || cell.trim() === '') return null;
  return requireNumber(cell, line, name);
}

function readRgb(cells: string[], cols: { r?: Col; g?: Col; b?: Col }, line: number): SpectacleRgb {
  const vals = [cols.r, cols.g, cols.b].map((c, i) => requireNumber(c ? cells[c.index] : undefined, line, 'rgb'[i]));
  const scale = vals.some((v) => v > 1) ? 255 : 1;
  return vals.map((v) => round3(clamp(v / scale, 0, 1))) as SpectacleRgb;
}

function liftFor(family: FireworkFamily, heightM: number, caliberMm: number): number {
  return family === 'mine' ? 0 : solveLiftTimeMs(heightM, caliberMm);
}

// ---------- StageForge Simple CSV ----------

function importSimple(cols: Columns, rows: Array<{ cells: string[]; line: number }>, b: Builder): FireworkCsvTiming {
  const c = {
    t: cols.find('time ms', 'time'), is: cols.find('time is'), x: cols.find('x'), y: cols.find('y'), z: cols.find('z'),
    family: cols.find('family'), r: cols.find('r', 'red'), g: cols.find('g', 'green'), b: cols.find('b', 'blue'),
    height: cols.find('height m', 'height'), caliber: cols.find('caliber mm', 'caliber'), rack: cols.find('rack id', 'rack'),
    life: cols.find('lifetime ms', 'lifetime'),
  };
  const missing = (['t', 'is', 'x', 'y', 'z', 'family', 'r', 'g', 'b', 'height', 'caliber'] as const).filter((k) => !c[k]);
  if (missing.length) {
    throw new FireworkImportError(`StageForge Simple CSV is missing required column(s): ${missing.map((k) => ({ t: 'time_ms', is: 'time_is', height: 'height_m', caliber: 'caliber_mm' } as Record<string, string>)[k] ?? k).join(', ')}.`, 'format');
  }
  let timing: FireworkCsvTiming | null = null;
  for (const { cells, line } of rows) {
    const cell = (col: Col | undefined) => (col ? cells[col.index] : undefined);
    const t = Math.round(requireNumber(cell(c.t), line, 'time_ms'));
    const mode = (cell(c.is) ?? '').trim().toLowerCase();
    if (mode !== 'burst' && mode !== 'launch') throw new FireworkImportError(`Line ${line}: time_is must be "burst" or "launch".`, 'value');
    timing ??= mode;
    const pos: SpectacleVec3 = [requireNumber(cell(c.x), line, 'x'), requireNumber(cell(c.y), line, 'y'), requireNumber(cell(c.z), line, 'z')];
    if (pos.some((v) => Math.abs(v) > 2000)) throw new FireworkImportError(`Line ${line}: coordinates must be within ±2000 m.`, 'value');
    const rawFamily = (cell(c.family) ?? '').trim().toLowerCase();
    let family = rawFamily as FireworkFamily;
    if (!FAMILY_SET.has(rawFamily)) {
      family = 'peony';
      b.note(`Unknown family "${rawFamily || '(blank)'}" → peony`);
    }
    const heightRaw = requireNumber(cell(c.height), line, 'height_m');
    const caliberRaw = requireNumber(cell(c.caliber), line, 'caliber_mm');
    const heightM = clamp(heightRaw, 5, 400);
    const caliberMm = clampCaliberMm(caliberRaw);
    if (heightM !== heightRaw) b.note(`height_m clamped to the 5–400 m preview range`);
    if (caliberMm !== caliberRaw) b.note(`caliber_mm clamped to the 25–300 mm preview range`);
    if (optionalNumber(cell(c.life), line, 'lifetime_ms') !== null) b.note('lifetime_ms is approximated by each family\'s natural star life');
    const rgb = readRgb(cells, c, line);
    const lift = liftFor(family, heightM, caliberMm);
    const launchMs = mode === 'burst' ? t - lift : t;
    const burstMs = mode === 'burst' ? t : t + lift;
    const rackName = (cell(c.rack) ?? '').trim();
    const key = rackName ? `id:${rackName}` : `xyz:${pos.map((v) => v.toFixed(2)).join(',')}`;
    const prior = b.racks.get(key);
    if (prior && rackName && prior.positionM.some((v, i) => Math.abs(v - pos[i]) > 0.01)) {
      b.warn(`Line ${line}: rack "${rackName}" already placed at (${prior.positionM.join(', ')}); this row's x/y/z are ignored.`);
    }
    b.rack(key, rackName || `Rack ${b.racks.size + 1}`, pos.map(round3) as SpectacleVec3);
    b.push(line, { rackKey: key, family, launchMs, burstMs, direction: [0, 1, 0], heightM, sizeM: sizeFromCaliberMm(caliberMm), rgb });
  }
  return timing ?? 'burst';
}

// ---------- Finale Generic CSV ----------

function quaternionFrom(cells: string[], cols: Columns, line: number): [number, number, number, number] | undefined {
  const q = [cols.find(...ALIASES.qx), cols.find(...ALIASES.qy), cols.find(...ALIASES.qz), cols.find(...ALIASES.qw)];
  if (q.every((c) => !c)) return undefined;
  const vals = q.map((c, i) => optionalNumber(c ? cells[c.index] : undefined, line, ['qx', 'qy', 'qz', 'qw'][i]));
  if (vals.every((v) => v === null)) return undefined;
  const v = vals.map((x) => x ?? 0);
  if (!(Math.hypot(v[0], v[1], v[2], v[3]) > 1e-6)) {
    throw new FireworkImportError(`Line ${line}: rack quaternion (${v.join(', ')}) is zero — every rack orientation must be a non-zero quaternion.`, 'value');
  }
  return finaleQuaternionToYUp(normalizeQuaternion(v));
}

const SQRT_HALF = Math.SQRT1_2;
/** Basis change Finale Z-up → StageForge Y-up: `-90°` about X, i.e. `(x, y, z) → (x, z, −y)`. */
const FINALE_BASIS: [number, number, number, number] = [-SQRT_HALF, 0, 0, SQRT_HALF];
const FINALE_BASIS_INV: [number, number, number, number] = [SQRT_HALF, 0, 0, SQRT_HALF];

/**
 * `M4`: re-express a Finale (Z-up) orientation quaternion in StageForge (Y-up) axes by exact basis conjugation
 * `q' = B ⊗ q ⊗ B⁻¹` (the same change of basis the positions get), so a Finale pan about +Z becomes a yaw about +Y.
 */
export function finaleQuaternionToYUp(q: readonly number[]): [number, number, number, number] {
  return normalizeQuaternion(multiplyQuaternions(multiplyQuaternions(FINALE_BASIS, q), FINALE_BASIS_INV));
}

/** `L3`: Finale coordinates are validated against the same ±2000 m bound as Simple CSV (rejected, never clamped). */
function checkCoordinates(xyz: readonly number[], line: number): void {
  if (xyz.some((v) => Math.abs(v) > 2000)) throw new FireworkImportError(`Line ${line}: coordinates must be within ±2000 m.`, 'value');
}

function rackOrientation(cells: string[], cols: Columns, line: number, panAliases: string[], angleAliases: string[]): [number, number, number, number] | undefined {
  const explicit = quaternionFrom(cells, cols, line);
  const panCol = cols.find(...panAliases);
  const angleCol = cols.find(...angleAliases);
  const pan = optionalNumber(panCol ? cells[panCol.index] : undefined, line, 'pan');
  const tilt = optionalNumber(angleCol ? cells[angleCol.index] : undefined, line, 'angle');
  if (pan === null && tilt === null) return explicit;
  const angles = yawTiltQuaternion(pan ?? 0, tilt ?? 0);
  return normalizeQuaternion(explicit ? multiplyQuaternions(angles, explicit) : angles);
}

/** Finale Z-up metres → StageForge Y-up (`[x, z, −y]`). */
const finaleToYUp = (x: number, y: number, z: number): SpectacleVec3 => [round3(x), round3(z), round3(-y)];

function importFinale(layoutIn: Layout, b: Builder): FireworkCsvTiming {
  const { cols, rows } = layoutIn.events;
  const c = {
    ign: cols.find(...ALIASES.ignition), eff: cols.find(...ALIASES.effect), delay: cols.find(...ALIASES.delay),
    pre: cols.find(...ALIASES.prefire), pos: cols.find(...ALIASES.position), x: cols.find(...ALIASES.x),
    y: cols.find(...ALIASES.y), z: cols.find(...ALIASES.z), angle: cols.find(...ALIASES.angle), pan: cols.find(...ALIASES.pan),
    product: cols.find(...ALIASES.product), size: cols.find(...ALIASES.size), color: cols.find(...ALIASES.color),
    height: cols.find(...ALIASES.height),
  };
  const timing: FireworkCsvTiming = c.ign ? 'ignition' : 'effect';
  if (c.x || c.y || c.z) b.note('Finale Z-up coordinates converted to StageForge Y-up (x, z, −y)');
  // Rack rows (row-type markers): position, coordinates and orientation per rack.
  if (layoutIn.racks) {
    const rc = layoutIn.racks.cols;
    discardFiring(rc, b.report);
    const r = { pos: rc.find(...ALIASES.position, 'id'), x: rc.find(...ALIASES.x), y: rc.find(...ALIASES.y), z: rc.find(...ALIASES.z) };
    for (const { cells, line } of layoutIn.racks.rows) {
      const name = (r.pos ? cells[r.pos.index] : '')?.trim() || `Rack ${b.racks.size + 1}`;
      const xyz = [r.x, r.y, r.z].map((col, i) => optionalNumber(col ? cells[col.index] : undefined, line, 'xyz'[i]) ?? 0);
      checkCoordinates(xyz, line);
      const q = rackOrientation(cells, rc, line, [...ALIASES.rackPan, ...ALIASES.pan], [...ALIASES.rackAngle, ...ALIASES.angle]) ?? [0, 0, 0, 1];
      b.rack(`name:${name}`, name, finaleToYUp(xyz[0], xyz[1], xyz[2]), q);
    }
  }
  let ungridded = 0;
  for (const { cells, line } of rows) {
    const cell = (col: Col | undefined) => (col ? cells[col.index] : undefined);
    const ign = c.ign ? parseTimeMs(cell(c.ign), c.ign.unit) : null;
    const eff = c.eff ? parseTimeMs(cell(c.eff), c.eff.unit) : null;
    if (c.ign && ign === null && cell(c.ign)?.trim()) throw new FireworkImportError(`Line ${line}: ignition time "${cell(c.ign)}" is not a valid time.`, 'value');
    if (c.eff && eff === null && cell(c.eff)?.trim()) throw new FireworkImportError(`Line ${line}: effect time "${cell(c.eff)}" is not a valid time.`, 'value');
    if (ign === null && eff === null) throw new FireworkImportError(`Line ${line}: needs an ignition time or an effect time.`, 'value');
    const delay = c.delay ? parseTimeMs(cell(c.delay), c.delay.unit) ?? 0 : 0;
    const pre = c.pre ? parseTimeMs(cell(c.pre), c.pre.unit) : null;
    const product = (cell(c.product) ?? '').trim();
    const cls = classifyProduct(product);
    b.note(product
      ? `"${product.slice(0, 80)}" → ${cls.family}${cls.keyword ? ` (matched "${cls.keyword}")` : ' (unknown product — fallback)'}`
      : `(no product name) → peony (fallback)`);
    const sizeCaliber = parseCaliberMm(cell(c.size));
    let caliberMm = sizeCaliber ?? cls.caliberMm ?? null;
    if (caliberMm === null) {
      caliberMm = 75;
      b.note('Missing shell size → 75 mm');
    }
    caliberMm = clampCaliberMm(caliberMm);
    const colorCell = (cell(c.color) ?? '').trim();
    let rgb = colorCell ? classifyProduct(colorCell).rgb : cls.rgb;
    if (!rgb) {
      rgb = [1, 1, 1];
      b.note('No recognizable colour → white');
    }
    const heightCell = optionalNumber(cell(c.height), line, 'height');
    let heightM: number;
    if (heightCell !== null) heightM = clamp(heightCell, 5, 400);
    else {
      heightM = clamp(Math.round(caliberMm * (cls.family === 'mine' ? 0.4 : 1.2)), 5, 400);
      b.note('Burst heights derived from shell size (≈ 1.2 m per mm; mines 0.4)');
    }
    let launchMs: number;
    let burstMs: number;
    if (ign !== null) {
      launchMs = ign + delay;
      if (pre !== null) burstMs = launchMs + pre;
      else if (eff !== null) burstMs = eff;
      else {
        burstMs = launchMs + liftFor(cls.family, heightM, caliberMm);
        b.note('Missing prefire → lift time solved from height and shell size');
      }
      if (eff !== null && pre !== null && Math.abs(eff - (ign + delay + pre)) > FIREWORK_IMPORT_LIMITS.crossCheckMs) {
        b.warn(`Line ${line}: effect time ${eff} ms ≠ ignition ${ign} + delay ${delay} + prefire ${pre} = ${ign + delay + pre} ms (Δ ${eff - (ign + delay + pre)} ms); ignition timing used.`);
      }
    } else {
      burstMs = eff!;
      const lift = pre ?? liftFor(cls.family, heightM, caliberMm);
      if (pre === null) b.note('Missing prefire → lift time solved from height and shell size');
      launchMs = burstMs - lift;
    }
    if (cls.family === 'mine' && burstMs !== launchMs) {
      // `L10`: a mine breaks AT the rack — its effect starts at launch whatever prefire the script carries.
      b.warn(`Line ${line}: mine "${product.slice(0, 60) || '(no name)'}" has a ${burstMs - launchMs} ms prefire; mines break at launch, so the break is set to the launch time.`);
      if (ign !== null) burstMs = launchMs;
      else launchMs = burstMs;
    }
    // Rack (position name and / or coordinates) + per-event angle in the rack frame.
    const name = (cell(c.pos) ?? '').trim();
    const xs = [c.x, c.y, c.z].map((col, i) => optionalNumber(cell(col), line, 'xyz'[i]));
    const hasXyz = xs.some((v) => v !== null);
    if (hasXyz) checkCoordinates(xs.map((v) => v ?? 0), line);
    const key = name ? `name:${name}` : hasXyz ? `xyz:${xs.map((v) => (v ?? 0).toFixed(2)).join(',')}` : 'default';
    if (!b.racks.has(key)) {
      let pos: SpectacleVec3;
      if (hasXyz) pos = finaleToYUp(xs[0] ?? 0, xs[1] ?? 0, xs[2] ?? 0);
      else {
        pos = [round3((ungridded % 16) * 4 - 30), 0, round3(-30 - Math.floor(ungridded / 16) * 4)];
        ungridded++;
        b.note('Positions without coordinates laid out on a 4 m grid');
      }
      b.rack(key, name || 'Finale Position', pos, quaternionFrom(cells, cols, line));
    }
    const pan = optionalNumber(cell(c.pan), line, 'pan') ?? 0;
    const tilt = optionalNumber(cell(c.angle), line, 'angle') ?? 0;
    const dir = rotateByQuaternion(yawTiltQuaternion(pan, tilt), [0, 1, 0]).map((v) => round3(clamp(v, -1, 1))) as SpectacleVec3;
    b.push(line, { rackKey: key, family: cls.family, launchMs, burstMs, direction: dir, heightM, sizeM: sizeFromCaliberMm(caliberMm), rgb: rgb as SpectacleRgb });
  }
  return timing;
}

/** Merge rack drafts beyond `maxRacks` into the nearest kept rack (deterministic, file order). */
function limitRacks(b: Builder, maxRacks: number): Map<string, string> {
  const keys = [...b.racks.keys()];
  const kept = keys.slice(0, Math.max(0, maxRacks));
  const map = new Map<string, string>(kept.map((k) => [k, k]));
  if (keys.length <= maxRacks) return map;
  if (kept.length === 0) throw new FireworkImportError('The show has no free firework rack slots (limit 64).', 'limit');
  for (const k of keys.slice(maxRacks)) {
    const p = b.racks.get(k)!.positionM;
    let best = kept[0];
    let bestD = Infinity;
    for (const q of kept) {
      const r = b.racks.get(q)!.positionM;
      const d = Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]);
      if (d < bestD) { bestD = d; best = q; }
    }
    map.set(k, best);
  }
  b.note(`${keys.length - kept.length} position(s) merged into the nearest rack (${maxRacks}-rack limit)`);
  return map;
}

/**
 * Import a StageForge Simple CSV or Finale 3D Generic CSV firework script. Atomic: throws `FireworkImportError` /
 * `CsvFormatError` without side effects; the result is merged into a show by `applyFinale3dImport`.
 */
export async function importFireworkCsv(
  input: string | Uint8Array | ArrayBuffer | CsvByteSource, options: FireworkImportOptions = {},
): Promise<FireworkImportResult> {
  const { signal, cancel } = combinedSignal(options);
  try {
    let records: string[][];
    try {
      records = await readRecords(input, signal);
    } catch (error) {
      if (error instanceof FireworkImportError) throw error;
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw abortError();
      if (error instanceof CsvFormatError) throw new FireworkImportError(error.message, /rows/.test(error.message) ? 'limit' : 'format');
      throw error;
    }
    const lay = layout(records);
    const dataRows = lay.events.rows.length + (lay.racks?.rows.length ?? 0);
    if (dataRows > FIREWORK_IMPORT_LIMITS.maxRows || records.length > FIREWORK_IMPORT_LIMITS.maxRows + 1) {
      throw new FireworkImportError(`CSV has more than ${FIREWORK_IMPORT_LIMITS.maxRows.toLocaleString('en-US')} data rows.`, 'limit');
    }
    const cols = lay.events.cols;
    rejectDmx(cols);
    if (lay.racks) rejectDmx(lay.racks.cols);
    const simple = cols.has('time ms', 'time') && cols.has('time is');
    const finale = cols.has(...ALIASES.ignition, ...ALIASES.effect);
    if (!simple && !finale) {
      throw new FireworkImportError(
        'Unrecognized firework CSV. Expected StageForge Simple CSV (time_ms, time_is, x, y, z, family, r, g, b, height_m, caliber_mm) or a Finale 3D Generic CSV script (Ignition Time / Effect Time, Position, Effect Description, Size, Color).',
        'unknown',
      );
    }
    const report: FireworkImportReport = {
      dialect: simple ? 'stageforge-simple' : 'finale-generic', timing: 'burst', approximations: [], discarded: [], warnings: [],
      rows: lay.events.rows.length,
    };
    discardFiring(cols, report);
    const b = new Builder(report);
    report.timing = simple ? importSimple(cols, lay.events.rows, b) : importFinale(lay, b);
    if (signal?.aborted) throw abortError();
    if (b.events.length > FIREWORK_IMPORT_LIMITS.maxEvents) {
      throw new FireworkImportError(`CSV contains ${b.events.length} firework events; the limit is ${FIREWORK_IMPORT_LIMITS.maxEvents.toLocaleString('en-US')} per show.`, 'limit');
    }
    if (b.events.length === 0) throw new FireworkImportError('CSV has no firework events.', 'format');
    const ignored = cols.headers.filter((h, i) => h.trim() && !cols.used.has(i) && !report.discarded.includes(h.trim()) && !normalizeHeader(h).key.match(/^(row type|record type|type)$/));
    if (ignored.length) b.warn(`Ignored column(s): ${ignored.map((h) => h.trim()).join(', ')}.`);
    b.finish();

    const rackMap = limitRacks(b, clamp(Math.floor(options.maxRacks ?? FIREWORK_IMPORT_LIMITS.maxRacks), 0, FIREWORK_IMPORT_LIMITS.maxRacks));
    const taken = new Set<string>();
    const rackIds = new Map<string, string>();
    const racks: SpectacleRack[] = [];
    for (const [key, draft] of b.racks) {
      if (rackMap.get(key) !== key) continue;
      const id = sanitizeId(draft.name, 'imp', taken);
      rackIds.set(key, id);
      racks.push({ id, label: draft.name.slice(0, 128) || id, positionM: draft.positionM, quaternion: draft.quaternion.map((v) => Math.round(v * 1e6) / 1e6) as SpectacleQuaternion });
    }
    let maxBurst = 0;
    const events: SpectacleFireworkEvent[] = b.events.map((e, i) => {
      maxBurst = Math.max(maxBurst, e.burstMs);
      return {
        id: `fw-${i + 1}`,
        rackId: rackIds.get(rackMap.get(e.rackKey)!)!,
        family: e.family,
        launchMs: Math.round(e.launchMs),
        burstMs: Math.round(e.burstMs),
        direction: e.direction,
        burstHeightM: e.heightM,
        sizeM: e.sizeM,
        rgb: e.rgb,
      };
    });
    const programId = options.programId && /^[A-Za-z0-9_-]{1,64}$/.test(options.programId) ? options.programId : 'finale-import';
    const program: SpectacleProgram = {
      id: programId,
      label: (options.programLabel ?? (simple ? 'StageForge CSV Import' : 'Finale3D Import')).slice(0, 128),
      durationMs: Math.min(FIREWORK_IMPORT_LIMITS.maxProgramMs, maxBurst + FIREWORK_IMPORT_LIMITS.tailMs),
      fireworkEvents: events,
    };
    return { spectaclePatch: { fireworkRacks: racks, programs: [program] }, racks, events, report };
  } finally {
    cancel();
  }
}

/** Finale Generic CSV sample (row-type markers) used by the Spectacle tab's "Load sample" button and the E2E. */
export const FINALE_GENERIC_SAMPLE_CSV = [
  'RACK HEADER,Position,X,Y,Z,Rack Pan,Rack Angle,Module,Pin',
  'RACK,Left Barge,-30,40,0,0,10,M01,1',
  'RACK,Right Barge,30,40,0,0,-10,M02,1',
  'HEADER,Ignition Time,Device Delay,Prefire,Effect Time,Position,Effect Description,Size,Color,Module,Pin,Rail,E-Match',
  'EVENT,00:00:01.000,0.040,2.6,00:00:03.640,Left Barge,Red Peony 100mm,100mm,Red,M01,1,A,EM-1',
  'EVENT,00:00:01.500,0.040,3.1,00:00:04.640,Right Barge,Gold Kamuro Willow 125mm,125mm,Gold,M02,2,A,EM-2',
  'EVENT,00:00:02.000,0.040,2.6,00:00:04.640,Left Barge,Blue Crossette 100mm,100mm,Blue,M01,3,B,EM-3',
  'EVENT,00:00:02.500,0.040,2.2,00:00:04.740,Right Barge,Mystery Shell 75mm,75mm,Green,M02,4,B,EM-4',
].join('\n');
