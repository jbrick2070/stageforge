import {
  combineAxes, DRONE_IMPORT_MAX_LIGHT_KEYS, type DroneImportBudget, type DroneImportOptions, DroneImportError,
  type InlineYieldCounter, type RawDroneLightKey, type RawDroneSegment, ReportLog,
  spendLedctrlStep, spendLightBlock, spendLightKey, spendPoint, spendSegment, yieldIfInline,
} from '../droneImportCommon';

/**
 * Wave F4 Skybrush format pins (lazy importer chunk). Everything StageForge reads from Skybrush files is defined here
 * so the conversions are explicit, tested and reported:
 *
 *  - AXES: Skybrush is right-handed Z-up (x east, y north, z up); StageForge is Y-up with −Z downstage, so
 *    `(x, y, z)_skybrush → (x, z, −y)_stageforge` (a rotation: exact, applied to every control point);
 *  - `.skyb` v1: `'skyb'` + version `1` (5-byte header); v2: `'skyb'` + `2` + flags `u8` + CRC-32 (IEEE, little
 *    endian) of every byte after offset 10 (10-byte header; a CRC mismatch is rejected — strict). Then typed blocks
 *    `[type u8][length u16 LE][payload]`:
 *      `0x01` trajectory: flags `u8` (`flags & 0x7f` = millimetres per unit, `0` rejected; `0x80` = yaw present),
 *             start `x0 y0 z0` `i16` (+ `yaw0`), then segments `[header u8][durMs u16][points…]` where the header holds
 *             2-bit formats for X, Y, Z, Yaw (bits 0–1, 2–3, 4–5, 6–7): `0` constant, `1` linear (1 point),
 *             `2` cubic Bézier (3 points), `3` 7th-order Bézier (7 points); points are `i16` units, X then Y then Z then
 *             Yaw. Axes are promoted to one common degree by exact degree elevation; yaw is discarded (reported);
 *      `0x02` light program (`ledctrl` bytecode, below); `0x03` comment (UTF-8, ignored);
 *      `0x04` return-to-home, `0x05` yaw control, `0x06` events — discarded and reported;
 *      `0x07` metadata TLV `[tag u8][len u8][value]`: `0x00` show id (UTF-8), `0x01` drone index (`u16 LE`);
 *      unknown block types are skipped (reported);
 *  - `ledctrl` bytecode (one 20 ms frame per duration unit, durations / timestamps are LEB128 varuints of at most 5
 *    bytes): `0x00` END, `0x01` NOP, `0x02` SLEEP d, `0x03` WAIT_UNTIL t, `0x04` SET_COLOR r g b d,
 *    `0x05` SET_GRAY v d, `0x06` SET_BLACK d, `0x07` SET_WHITE d, `0x08` FADE_TO_COLOR r g b d, `0x09` FADE_TO_GRAY v d,
 *    `0x0a` FADE_TO_BLACK d, `0x0b` FADE_TO_WHITE d, `0x0c` LOOP_BEGIN n (`u8`, `0` = infinite — bounded by the show
 *    duration), `0x0d` LOOP_END, `0x0e` RESET_TIMER (re-bases WAIT_UNTIL); `0x0f` SET_COLOR_FROM_CHANNELS c c c d and
 *    `0x10` FADE_TO_COLOR_FROM_CHANNELS c c c d need live show channels and are discarded (reported). Loops nest at
 *    most 4 deep; at most 1,000,000 keys and a hard instruction-step cap keep hostile programs bounded;
 *  - TIME BASES (`L5`, matching official Skybrush Studio `.skyc` semantics): `.skyc` `lights` (`ledctrl` bytecode or
 *    `keys`) are SHOW-relative — `t = 0` is the show start — whereas `trajectory.points` times are TAKEOFF-relative and
 *    land at `takeoffTime + t` on the show clock. `.skyb` light programs likewise start at show time 0;
 *  - BUDGET (`H1`): every parser here takes the import's ONE shared `DroneImportBudget` (1,000,000 light keys and
 *    4,000,000 segments show-wide), so many drones referencing one hostile program fail fast with `'limit'`.
 */

export const SKYBRUSH_AXIS_CONVENTION = '(x, y, z)_skybrush → (x, z, −y)_stageforge';
export const SKYB_MAGIC = 'skyb';
export const SKYB_V1_HEADER_BYTES = 5;
export const SKYB_V2_HEADER_BYTES = 10;
export const LEDCTRL_FRAME_MS = 20;
export const LEDCTRL_MAX_LOOP_DEPTH = 4;
export const LEDCTRL_MAX_STEPS = 4_000_000;
export const LEB128_MAX_BYTES = 5;

/** Convert one Skybrush point to StageForge axes (exact rotation). */
export function skybrushToStageforge(x: number, y: number, z: number): [number, number, number] {
  return [x, z, y === 0 ? 0 : -y];
}

// ---------- CRC-32 (IEEE 802.3, reflected 0xEDB88320) ----------

let crcTable: Uint32Array | null = null;

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Cooperative async CRC-32 for large `.skyb` v2 files on the inline fallback path (`R9-M6`). */
export async function crc32Async(
  bytes: Uint8Array,
  start = 0,
  end = bytes.length,
  options: DroneImportOptions = {},
): Promise<number> {
  if (!options.yieldTurn) return crc32(bytes, start, end);
  if (!crcTable) crc32(new Uint8Array(0));
  const table = crcTable!;
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    if (((i - start) & 65535) === 0 && i > start) await yieldIfInline(options);
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------- LEB128 ----------

/** Read an unsigned LEB128 varuint (`<= 5` bytes, `<= 2^32 − 1`); returns `[value, nextOffset]`. */
export function readVarUint(bytes: Uint8Array, offset: number, end = bytes.length): [number, number] {
  let value = 0;
  let shift = 0;
  for (let i = 0; i < LEB128_MAX_BYTES; i++) {
    if (offset + i >= end) throw new DroneImportError('Light program ends inside a varint.', 'format');
    const b = bytes[offset + i];
    value += (b & 0x7f) * 2 ** shift;
    shift += 7;
    if (!(b & 0x80)) {
      if (value > 0xffffffff) throw new DroneImportError('Light program varint exceeds 32 bits.', 'format');
      return [value, offset + i + 1];
    }
  }
  throw new DroneImportError(`Light program varint is longer than ${LEB128_MAX_BYTES} bytes.`, 'format');
}

// ---------- ledctrl ----------

export interface LedctrlOptions {
  /** Time the program starts (ms, default 0). */
  startMs?: number;
  /** Show duration bounding infinite loops (default 1 h). */
  durationMs?: number;
  maxKeys?: number;
  discarded?: ReportLog;
  /** Show-wide import budget (`H1`); every emitted key spends one. */
  budget?: DroneImportBudget;
  /** Cooperative inline yield/abort options (`R9-M6`). */
  importOptions?: DroneImportOptions;
  /** R10-M8: Shared monotonic op counter across multiple light programs in one import. */
  yieldCounter?: InlineYieldCounter;
}

/**
 * Compile `ledctrl` bytecode into sRGB light keys (`mode 0` = step at the key, `1` = linear fade INTO the key).
 * Deterministic, bounded: loop depth `<= 4`, keys `<= 1,000,000`, `LEDCTRL_MAX_STEPS` executed instructions, and
 * every infinite loop stops at the show duration.
 */
export function compileLedctrl(bytes: Uint8Array, options: LedctrlOptions = {}): RawDroneLightKey[] {
  const limitMs = Math.max(0, options.durationMs ?? 3_600_000);
  const maxKeys = Math.min(DRONE_IMPORT_MAX_LIGHT_KEYS, options.maxKeys ?? DRONE_IMPORT_MAX_LIGHT_KEYS);
  const keys: RawDroneLightKey[] = [];
  let t = Math.max(0, options.startMs ?? 0);
  let base = t;
  let cur: [number, number, number] = [0, 0, 0];
  const loops: Array<{ pc: number; left: number; startT: number }> = [];
  let pc = 0;
  let steps = 0;
  const push = (tMs: number, rgb: [number, number, number], mode: 0 | 1) => {
    const last = keys[keys.length - 1];
    if (last && last.tMs === tMs) { last.rgb = rgb; last.mode = mode; return; }
    if (last && tMs < last.tMs) return;
    if (keys.length >= maxKeys) throw new DroneImportError(`Light program produces more than ${maxKeys} keys.`, 'limit');
    spendLightKey(options.budget);
    keys.push({ tMs, rgb, mode });
  };
  const frames = (n: number) => n * LEDCTRL_FRAME_MS;
  const need = (n: number) => {
    if (pc + n > bytes.length) throw new DroneImportError('Light program ends inside an instruction.', 'format');
  };
  const set = (rgb: [number, number, number], d: number) => {
    push(t, rgb, 0);
    cur = rgb;
    t += frames(d);
  };
  const fade = (rgb: [number, number, number], d: number) => {
    push(t, cur, 0);
    t += frames(d);
    push(t, rgb, d > 0 ? 1 : 0);
    cur = rgb;
  };
  while (pc < bytes.length) {
    if (++steps > LEDCTRL_MAX_STEPS) throw new DroneImportError('Light program exceeds the instruction step limit.', 'limit');
    spendLedctrlStep(options.budget);
    if (t > limitMs) break;
    const op = bytes[pc++];
    let d: number;
    switch (op) {
      case 0x00: pc = bytes.length; break;
      case 0x01: break;
      case 0x02: [d, pc] = readVarUint(bytes, pc); t += frames(d); break;
      case 0x03: { let ts: number; [ts, pc] = readVarUint(bytes, pc); t = Math.max(t, base + frames(ts)); break; }
      case 0x04: { need(3); const rgb: [number, number, number] = [bytes[pc], bytes[pc + 1], bytes[pc + 2]]; pc += 3; [d, pc] = readVarUint(bytes, pc); set(rgb, d); break; }
      case 0x05: { need(1); const v = bytes[pc++]; [d, pc] = readVarUint(bytes, pc); set([v, v, v], d); break; }
      case 0x06: [d, pc] = readVarUint(bytes, pc); set([0, 0, 0], d); break;
      case 0x07: [d, pc] = readVarUint(bytes, pc); set([255, 255, 255], d); break;
      case 0x08: { need(3); const rgb: [number, number, number] = [bytes[pc], bytes[pc + 1], bytes[pc + 2]]; pc += 3; [d, pc] = readVarUint(bytes, pc); fade(rgb, d); break; }
      case 0x09: { need(1); const v = bytes[pc++]; [d, pc] = readVarUint(bytes, pc); fade([v, v, v], d); break; }
      case 0x0a: [d, pc] = readVarUint(bytes, pc); fade([0, 0, 0], d); break;
      case 0x0b: [d, pc] = readVarUint(bytes, pc); fade([255, 255, 255], d); break;
      case 0x0c: {
        need(1);
        const n = bytes[pc++];
        if (loops.length >= LEDCTRL_MAX_LOOP_DEPTH) throw new DroneImportError(`Light program loops nest deeper than ${LEDCTRL_MAX_LOOP_DEPTH}.`, 'limit');
        loops.push({ pc, left: n === 0 ? Infinity : n, startT: t });
        break;
      }
      case 0x0d: {
        const loop = loops[loops.length - 1];
        if (!loop) throw new DroneImportError('Light program has LOOP_END without LOOP_BEGIN.', 'format');
        loop.left--;
        // An iteration that does not advance time can never reach the show end: stop the infinite loop here.
        const stalled = loop.left === Infinity && t <= loop.startT;
        if (loop.left > 0 && !stalled && t <= limitMs) {
          loop.startT = t;
          pc = loop.pc;
        } else loops.pop();
        break;
      }
      case 0x0e: base = t; break;
      case 0x0f:
      case 0x10:
        need(3);
        pc += 3;
        [d, pc] = readVarUint(bytes, pc);
        options.discarded?.add('Light instructions that read live show channels (SET/FADE_TO_COLOR_FROM_CHANNELS) were skipped.');
        t += frames(d);
        break;
      default:
        throw new DroneImportError(`Unknown light program opcode 0x${op.toString(16).padStart(2, '0')} at byte ${pc - 1}.`, 'format');
    }
  }
  return keys;
}

/**
 * Cooperative async `ledctrl` bytecode compiler (`R9-M6`) yielding every 4,096 executed instructions when
 * `options.importOptions?.yieldTurn` is active so hostile/large binary light programs honor FL9 inline timeout.
 */
export async function compileLedctrlAsync(bytes: Uint8Array, options: LedctrlOptions = {}): Promise<RawDroneLightKey[]> {
  const imp = options.importOptions;
  if (!imp?.yieldTurn) return compileLedctrl(bytes, options);
  const limitMs = Math.max(0, options.durationMs ?? 3_600_000);
  const maxKeys = Math.min(DRONE_IMPORT_MAX_LIGHT_KEYS, options.maxKeys ?? DRONE_IMPORT_MAX_LIGHT_KEYS);
  const keys: RawDroneLightKey[] = [];
  let t = Math.max(0, options.startMs ?? 0);
  let base = t;
  let cur: [number, number, number] = [0, 0, 0];
  const loops: Array<{ pc: number; left: number; startT: number }> = [];
  let pc = 0;
  let steps = 0;
  const push = (tMs: number, rgb: [number, number, number], mode: 0 | 1) => {
    const last = keys[keys.length - 1];
    if (last && last.tMs === tMs) { last.rgb = rgb; last.mode = mode; return; }
    if (last && tMs < last.tMs) return;
    if (keys.length >= maxKeys) throw new DroneImportError(`Light program produces more than ${maxKeys} keys.`, 'limit');
    spendLightKey(options.budget);
    keys.push({ tMs, rgb, mode });
  };
  const frames = (n: number) => n * LEDCTRL_FRAME_MS;
  const need = (n: number) => {
    if (pc + n > bytes.length) throw new DroneImportError('Light program ends inside an instruction.', 'format');
  };
  const set = (rgb: [number, number, number], d: number) => {
    push(t, rgb, 0);
    cur = rgb;
    t += frames(d);
  };
  const fade = (rgb: [number, number, number], d: number) => {
    push(t, cur, 0);
    t += frames(d);
    push(t, rgb, d > 0 ? 1 : 0);
    cur = rgb;
  };
  const counter = options.yieldCounter ?? { ops: 0 };
  while (pc < bytes.length) {
    if (++steps > LEDCTRL_MAX_STEPS) throw new DroneImportError('Light program exceeds the instruction step limit.', 'limit');
    if (++counter.ops >= 4096) { counter.ops = 0; await yieldIfInline(imp); }
    spendLedctrlStep(options.budget);
    if (t > limitMs) break;
    const op = bytes[pc++];
    let d: number;
    switch (op) {
      case 0x00: pc = bytes.length; break;
      case 0x01: break;
      case 0x02: [d, pc] = readVarUint(bytes, pc); t += frames(d); break;
      case 0x03: { let ts: number; [ts, pc] = readVarUint(bytes, pc); t = Math.max(t, base + frames(ts)); break; }
      case 0x04: { need(3); const rgb: [number, number, number] = [bytes[pc], bytes[pc + 1], bytes[pc + 2]]; pc += 3; [d, pc] = readVarUint(bytes, pc); set(rgb, d); break; }
      case 0x05: { need(1); const v = bytes[pc++]; [d, pc] = readVarUint(bytes, pc); set([v, v, v], d); break; }
      case 0x06: [d, pc] = readVarUint(bytes, pc); set([0, 0, 0], d); break;
      case 0x07: [d, pc] = readVarUint(bytes, pc); set([255, 255, 255], d); break;
      case 0x08: { need(3); const rgb: [number, number, number] = [bytes[pc], bytes[pc + 1], bytes[pc + 2]]; pc += 3; [d, pc] = readVarUint(bytes, pc); fade(rgb, d); break; }
      case 0x09: { need(1); const v = bytes[pc++]; [d, pc] = readVarUint(bytes, pc); fade([v, v, v], d); break; }
      case 0x0a: [d, pc] = readVarUint(bytes, pc); fade([0, 0, 0], d); break;
      case 0x0b: [d, pc] = readVarUint(bytes, pc); fade([255, 255, 255], d); break;
      case 0x0c: {
        need(1);
        const n = bytes[pc++];
        if (loops.length >= LEDCTRL_MAX_LOOP_DEPTH) throw new DroneImportError(`Light program loops nest deeper than ${LEDCTRL_MAX_LOOP_DEPTH}.`, 'limit');
        loops.push({ pc, left: n === 0 ? Infinity : n, startT: t });
        break;
      }
      case 0x0d: {
        const loop = loops[loops.length - 1];
        if (!loop) throw new DroneImportError('Light program has LOOP_END without LOOP_BEGIN.', 'format');
        loop.left--;
        const stalled = loop.left === Infinity && t <= loop.startT;
        if (loop.left > 0 && !stalled && t <= limitMs) {
          loop.startT = t;
          pc = loop.pc;
        } else loops.pop();
        break;
      }
      case 0x0e: base = t; break;
      case 0x0f:
      case 0x10:
        need(3);
        pc += 3;
        [d, pc] = readVarUint(bytes, pc);
        options.discarded?.add('Light instructions that read live show channels (SET/FADE_TO_COLOR_FROM_CHANNELS) were skipped.');
        t += frames(d);
        break;
      default:
        throw new DroneImportError(`Unknown light program opcode 0x${op.toString(16).padStart(2, '0')} at byte ${pc - 1}.`, 'format');
    }
  }
  return keys;
}

// ---------- .skyb ----------

export interface SkybParseResult {
  version: 1 | 2;
  showId?: string;
  droneIndex?: number;
  startM: [number, number, number];
  segments: RawDroneSegment[];
  /** Raw ledctrl bytecode blocks (compiled once the show duration is known). */
  lightPrograms: Uint8Array[];
}

const POINTS_PER_FORMAT = [0, 1, 3, 7] as const;

function parseTrajectoryBlock(
  view: DataView, start: number, end: number, out: SkybParseResult, discarded: ReportLog, approx: ReportLog, budget?: DroneImportBudget,
): void {
  if (end - start < 7) throw new DroneImportError('.skyb trajectory block is truncated.', 'format');
  const flags = view.getUint8(start);
  const scaleMm = flags & 0x7f;
  const hasYaw = (flags & 0x80) !== 0;
  if (scaleMm === 0) throw new DroneImportError('.skyb trajectory scale is 0.', 'format');
  const k = scaleMm / 1000;
  let o = start + 1;
  const i16 = () => {
    if (o + 2 > end) throw new DroneImportError('.skyb trajectory block is truncated.', 'format');
    const v = view.getInt16(o, true);
    o += 2;
    return v;
  };
  let x = i16() * k, y = i16() * k, z = i16() * k;
  if (hasYaw) { i16(); discarded.add('Drone yaw (heading) is not previewed and was discarded.'); }
  out.startM = skybrushToStageforge(x, y, z);
  let t = out.segments.length ? out.segments[out.segments.length - 1].t1Ms : 0;
  let elevated = false;
  while (o < end) {
    if (o + 3 > end) throw new DroneImportError('.skyb trajectory segment header is truncated.', 'format');
    spendPoint(budget);
    const header = view.getUint8(o);
    const dur = view.getUint16(o + 1, true);
    o += 3;
    const fx = header & 3, fy = (header >> 2) & 3, fz = (header >> 4) & 3, fw = (header >> 6) & 3;
    const axis = (fmt: number, p0: number) => {
      const vals = [p0];
      for (let i = 0; i < POINTS_PER_FORMAT[fmt]; i++) vals.push(i16() * k);
      return vals;
    };
    const ax = axis(fx, x), ay = axis(fy, y), az = axis(fz, z);
    if (fw) {
      for (let i = 0; i < POINTS_PER_FORMAT[fw]; i++) i16();
      discarded.add('Drone yaw (heading) is not previewed and was discarded.');
    }
    // Axis rotation is linear, so rotating control points is exact: (x, y, z) → (x, z, −y).
    const { degree, points } = combineAxes(ax, az, ay.map((v) => (v === 0 ? 0 : -v)));
    if (new Set([fx, fy, fz].filter((f) => f > 0)).size > 1 || (degree > 1 && [fx, fy, fz].includes(1))) elevated = true;
    x = ax[ax.length - 1];
    y = ay[ay.length - 1];
    z = az[az.length - 1];
    if (dur > 0) {
      spendSegment(budget);
      out.segments.push({ t0Ms: t, t1Ms: t + dur, degree, points });
    }
    else if (degree > 0) approx.add('Zero-duration .skyb segments jump instantly; they were folded into the next segment.');
    t += dur;
  }
  if (elevated) approx.add('Per-axis Bézier degrees were unified by exact degree elevation.');
}

/** Parse one `.skyb` drone file (bounded, strict CRC for v2). */
export function parseSkyb(bytes: Uint8Array, discarded: ReportLog, approx: ReportLog, budget?: DroneImportBudget): SkybParseResult {
  if (bytes.length < SKYB_V1_HEADER_BYTES) throw new DroneImportError('.skyb file is too short.', 'format');
  for (let i = 0; i < 4; i++) if (bytes[i] !== SKYB_MAGIC.charCodeAt(i)) throw new DroneImportError('Not a Skybrush .skyb file (bad magic).', 'format');
  const version = bytes[4];
  let o: number;
  if (version === 1) o = SKYB_V1_HEADER_BYTES;
  else if (version === 2) {
    if (bytes.length < SKYB_V2_HEADER_BYTES) throw new DroneImportError('.skyb v2 header is truncated.', 'format');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stored = view.getUint32(6, true);
    const actual = crc32(bytes, SKYB_V2_HEADER_BYTES);
    if (stored !== actual) throw new DroneImportError(`.skyb CRC-32 mismatch (stored 0x${stored.toString(16)}, actual 0x${actual.toString(16)}).`, 'crc');
    o = SKYB_V2_HEADER_BYTES;
  } else throw new DroneImportError(`Unsupported .skyb version ${version}.`, 'format');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: SkybParseResult = { version: version as 1 | 2, startM: [0, 0, 0], segments: [], lightPrograms: [] };
  let sawTrajectory = false;
  while (o < bytes.length) {
    if (o + 3 > bytes.length) throw new DroneImportError('.skyb block header is truncated.', 'format');
    const type = bytes[o];
    const len = view.getUint16(o + 1, true);
    const start = o + 3;
    const end = start + len;
    if (end > bytes.length) throw new DroneImportError(`.skyb block 0x${type.toString(16)} runs past the end of the file.`, 'format');
    switch (type) {
      case 0x01: parseTrajectoryBlock(view, start, end, out, discarded, approx, budget); sawTrajectory = true; break;
      case 0x02: spendLightBlock(budget); out.lightPrograms.push(bytes.subarray(start, end)); break;
      case 0x03: break;
      case 0x04: discarded.add('Return-to-home blocks are flight-only and were discarded.'); break;
      case 0x05: discarded.add('Yaw control blocks are not previewed and were discarded.'); break;
      case 0x06: discarded.add('Event blocks (pyro / triggers) are never armed by StageForge and were discarded.'); break;
      case 0x07: {
        let p = start;
        while (p < end) {
          if (p + 2 > end) throw new DroneImportError('.skyb metadata TLV is truncated.', 'format');
          const tag = bytes[p];
          const n = bytes[p + 1];
          if (p + 2 + n > end) throw new DroneImportError('.skyb metadata TLV runs past its block.', 'format');
          const value = bytes.subarray(p + 2, p + 2 + n);
          if (tag === 0x00) out.showId = new TextDecoder('utf-8', { fatal: false }).decode(value).slice(0, 128);
          else if (tag === 0x01 && n === 2) out.droneIndex = value[0] | (value[1] << 8);
          p += 2 + n;
        }
        break;
      }
      default: discarded.add(`Unknown .skyb block type 0x${type.toString(16).padStart(2, '0')} was skipped.`);
    }
    o = end;
  }
  if (!sawTrajectory) throw new DroneImportError('.skyb file has no trajectory block.', 'format');
  return out;
}

async function parseTrajectoryBlockAsync(
  view: DataView,
  start: number,
  end: number,
  out: SkybParseResult,
  discarded: ReportLog,
  approx: ReportLog,
  budget: DroneImportBudget | undefined,
  options: DroneImportOptions,
  yieldCounter: InlineYieldCounter,
): Promise<void> {
  if (end - start < 7) throw new DroneImportError('.skyb trajectory block is truncated.', 'format');
  const flags = view.getUint8(start);
  const scaleMm = flags & 0x7f;
  const hasYaw = (flags & 0x80) !== 0;
  if (scaleMm === 0) throw new DroneImportError('.skyb trajectory scale is 0.', 'format');
  const k = scaleMm / 1000;
  let o = start + 1;
  const i16 = () => {
    if (o + 2 > end) throw new DroneImportError('.skyb trajectory block is truncated.', 'format');
    const v = view.getInt16(o, true);
    o += 2;
    return v;
  };
  let x = i16() * k, y = i16() * k, z = i16() * k;
  if (hasYaw) { i16(); discarded.add('Drone yaw (heading) is not previewed and was discarded.'); }
  out.startM = skybrushToStageforge(x, y, z);
  let t = out.segments.length ? out.segments[out.segments.length - 1].t1Ms : 0;
  let elevated = false;
  while (o < end) {
    if (options.yieldTurn && ++yieldCounter.ops >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
    if (o + 3 > end) throw new DroneImportError('.skyb trajectory segment header is truncated.', 'format');
    spendPoint(budget);
    const header = view.getUint8(o);
    const dur = view.getUint16(o + 1, true);
    o += 3;
    const fx = header & 3, fy = (header >> 2) & 3, fz = (header >> 4) & 3, fw = (header >> 6) & 3;
    const axis = (fmt: number, p0: number) => {
      const vals = [p0];
      for (let i = 0; i < POINTS_PER_FORMAT[fmt]; i++) vals.push(i16() * k);
      return vals;
    };
    const ax = axis(fx, x), ay = axis(fy, y), az = axis(fz, z);
    if (fw) {
      for (let i = 0; i < POINTS_PER_FORMAT[fw]; i++) i16();
      discarded.add('Drone yaw (heading) is not previewed and was discarded.');
    }
    const { degree, points } = combineAxes(ax, az, ay.map((v) => (v === 0 ? 0 : -v)));
    if (new Set([fx, fy, fz].filter((f) => f > 0)).size > 1 || (degree > 1 && [fx, fy, fz].includes(1))) elevated = true;
    x = ax[ax.length - 1];
    y = ay[ay.length - 1];
    z = az[az.length - 1];
    if (dur > 0) {
      spendSegment(budget);
      out.segments.push({ t0Ms: t, t1Ms: t + dur, degree, points });
    } else if (degree > 0) approx.add('Zero-duration .skyb segments jump instantly; they were folded into the next segment.');
    t += dur;
  }
  if (elevated) approx.add('Per-axis Bézier degrees were unified by exact degree elevation.');
}

/** Cooperative async `.skyb` parser (`R9-M6`) yielding across CRC-32, block parsing, and trajectory-point loops inline. */
export async function parseSkybAsync(
  bytes: Uint8Array,
  discarded: ReportLog,
  approx: ReportLog,
  budget?: DroneImportBudget,
  options: DroneImportOptions = {},
  yieldCounter: InlineYieldCounter = { ops: 0 },
): Promise<SkybParseResult> {
  if (!options.yieldTurn) return parseSkyb(bytes, discarded, approx, budget);
  if (bytes.length < SKYB_V1_HEADER_BYTES) throw new DroneImportError('.skyb file is too short.', 'format');
  for (let i = 0; i < 4; i++) if (bytes[i] !== SKYB_MAGIC.charCodeAt(i)) throw new DroneImportError('Not a Skybrush .skyb file (bad magic).', 'format');
  const version = bytes[4];
  let o: number;
  if (version === 1) o = SKYB_V1_HEADER_BYTES;
  else if (version === 2) {
    if (bytes.length < SKYB_V2_HEADER_BYTES) throw new DroneImportError('.skyb v2 header is truncated.', 'format');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stored = view.getUint32(6, true);
    const actual = await crc32Async(bytes, SKYB_V2_HEADER_BYTES, bytes.length, options);
    if (stored !== actual) throw new DroneImportError(`.skyb CRC-32 mismatch (stored 0x${stored.toString(16)}, actual 0x${actual.toString(16)}).`, 'crc');
    o = SKYB_V2_HEADER_BYTES;
  } else throw new DroneImportError(`Unsupported .skyb version ${version}.`, 'format');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: SkybParseResult = { version: version as 1 | 2, startM: [0, 0, 0], segments: [], lightPrograms: [] };
  let sawTrajectory = false;
  while (o < bytes.length) {
    if ((yieldCounter.ops += 16) >= 4096) { yieldCounter.ops = 0; await yieldIfInline(options); }
    if (o + 3 > bytes.length) throw new DroneImportError('.skyb block header is truncated.', 'format');
    const type = bytes[o];
    const len = view.getUint16(o + 1, true);
    const start = o + 3;
    const end = start + len;
    if (end > bytes.length) throw new DroneImportError(`.skyb block 0x${type.toString(16)} runs past the end of the file.`, 'format');
    switch (type) {
      case 0x01: await parseTrajectoryBlockAsync(view, start, end, out, discarded, approx, budget, options, yieldCounter); sawTrajectory = true; break;
      case 0x02: spendLightBlock(budget); out.lightPrograms.push(bytes.subarray(start, end)); break;
      case 0x03: break;
      case 0x04: discarded.add('Return-to-home blocks are flight-only and were discarded.'); break;
      case 0x05: discarded.add('Yaw control blocks are not previewed and were discarded.'); break;
      case 0x06: discarded.add('Event blocks (pyro / triggers) are never armed by StageForge and were discarded.'); break;
      case 0x07: {
        let p = start;
        while (p < end) {
          if (p + 2 > end) throw new DroneImportError('.skyb metadata TLV is truncated.', 'format');
          const tag = bytes[p];
          const n = bytes[p + 1];
          if (p + 2 + n > end) throw new DroneImportError('.skyb metadata TLV runs past its block.', 'format');
          const value = bytes.subarray(p + 2, p + 2 + n);
          if (tag === 0x00) out.showId = new TextDecoder('utf-8', { fatal: false }).decode(value).slice(0, 128);
          else if (tag === 0x01 && n === 2) out.droneIndex = value[0] | (value[1] << 8);
          p += 2 + n;
        }
        break;
      }
      default: discarded.add(`Unknown .skyb block type 0x${type.toString(16).padStart(2, '0')} was skipped.`);
    }
    o = end;
  }
  if (!sawTrajectory) throw new DroneImportError('.skyb file has no trajectory block.', 'format');
  return out;
}
