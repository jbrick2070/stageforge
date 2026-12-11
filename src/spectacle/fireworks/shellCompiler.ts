import type { ShowTimeline } from '../../data/showFile';
import type { ShowCue } from '../../types/show';
import type {
  FireworkFamily,
  SpectacleBinding,
  SpectacleDocument,
  SpectacleFireworkEvent,
  SpectacleProgram,
  SpectacleRack,
} from '../../types/spectacleTypes';
import { hashString } from '../core/spectacleMath';
import {
  caliberFromSizeM,
  CROSSETTE_SPLIT_S,
  dragPosition,
  familyColor,
  familyStarCount,
  familyTrailCount,
  normalizeStarCount,
  FIREWORK_FAMILY_PROFILES,
  FIREWORK_GRAVITY_MPS2,
  shellDragK,
  SKY_FLASH_WINDOW_S,
  tierStarCap,
  type Vec3,
} from './effectLibrary';

/**
 * Wave F3 shell compiler (lazy chunk, pure). Compiles authored `fireworkEvents` + rack world transforms
 * (`positionM`, `quaternion`) into immutable compiled shells with deterministic star / trail / head / shell-table pool
 * assignments:
 *  - a `100 ms` concurrency sweep proportionally scales per-shell star (and trail) counts so the peak live count
 *    never exceeds the `24,576`-star (`4,096`-trail) pools — launch / burst times are NEVER changed;
 *  - interval-graph first-fit gives every shell a fixed contiguous range in each pool (and a head / shell-table slot).
 * The output depends only on the document, so a linear playthrough and a direct seek see identical shells.
 */

export const FIREWORK_POOLS = Object.freeze({
  heads: 128,
  trails: 4096,
  stars: 24_576,
  /** Shell parameter table rows (RGBA32F × 4 texels per row). */
  shellSlots: 1024,
  /** XR-lite shared pool (quads) at L0–L1 and L2–L4. */
  xrQuadsL0: 512,
  xrQuadsL2: 256,
});
export const FIREWORK_SWEEP_BUCKET_MS = 100;
/** Head pool hold after the break: rising head → sky-flash halo (`SKY_FLASH_WINDOW_S`). */
const HALO_MS = SKY_FLASH_WINDOW_S * 1000;
/** Comet tail fade after the head burns out (s). */
const COMET_TAIL_S = 0.6;

export interface CompiledShell {
  /** Stable shell key (`programId:eventId`, or a preview key). */
  key: string;
  /** 24-bit key hash (exact in float32) validating GPU instance ownership. */
  keyHash: number;
  eventId: string;
  rackId: string;
  family: FireworkFamily;
  familyCode: number;
  seed: number;
  /** Program-relative times (ms). `emitMs` = break time (mines emit at launch from the rack). */
  launchMs: number;
  burstMs: number;
  emitMs: number;
  endMs: number;
  caliberMm: number;
  sizeM: number;
  originM: Vec3;
  /** Unit event direction in world space (rack quaternion applied). */
  axis: Vec3;
  launchV0: Vec3;
  kShell: number;
  burstM: Vec3;
  rgb: Vec3;
  kStar: number;
  /** Max star life after the break (s), including jitter. */
  lifeS: number;
  /** Nominal family life (s) the shader scales by the per-star life multiplier. */
  nominalLifeS: number;
  starsRequested: number;
  stars: number;
  trailsRequested: number;
  trails: number;
  /** Compiled pool placements (`-1` = none). */
  starOffset: number;
  trailOffset: number;
  headSlot: number;
  slot: number;
  /** Peak sky-flash luminance `L` (linear, before the 0.5 room weight). */
  flashL: number;
  /** Whether a rising head is drawn between launch and the break. */
  hasHead: boolean;
}

export interface CompiledFireworkProgram {
  programId: string;
  durationMs: number;
  /** Sorted by `launchMs`, then key. */
  shells: CompiledShell[];
  maxSpanMs: number;
  peakStars: number;
  peakStarsRequested: number;
  peakTrails: number;
  warnings: string[];
}

export interface FireworkCompileOptions {
  tier?: string;
  /** Document seed (`doc.seed`) mixed into every unseeded event seed. */
  seed?: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

/** Normalized quaternion `[x, y, z, w]`; throws on a (near) zero quaternion. */
export function normalizeQuaternion(q: readonly number[]): [number, number, number, number] {
  const len = Math.hypot(q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[3] ?? 0);
  if (!(len > 1e-6) || !Number.isFinite(len)) throw new Error('Rack quaternion must be non-zero.');
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/** Rotate `v` by unit quaternion `q` (`v' = q v q*`). */
export function rotateByQuaternion(q: readonly number[], v: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  out[0] = v[0] + qw * tx + (qy * tz - qz * ty);
  out[1] = v[1] + qw * ty + (qz * tx - qx * tz);
  out[2] = v[2] + qw * tz + (qx * ty - qy * tx);
  return out;
}

/** Hamilton product `a ⊗ b` (apply `b` first, then `a`). */
export function multiplyQuaternions(a: readonly number[], b: readonly number[]): [number, number, number, number] {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** Minimum launch elevation (sin ≈ 10°) so a mis-authored horizontal direction still climbs. */
const MIN_ELEVATION_Y = 0.17;

/** World launch axis: rack quaternion × event direction, clamped above the horizon. */
export function worldShellAxis(rack: Pick<SpectacleRack, 'quaternion'>, direction: readonly number[]): Vec3 {
  const q = normalizeQuaternion(rack.quaternion);
  const dl = Math.hypot(direction[0], direction[1], direction[2]);
  const d: Vec3 = dl > 1e-6 ? [direction[0] / dl, direction[1] / dl, direction[2] / dl] : [0, 1, 0];
  const w = rotateByQuaternion(q, d);
  if (w[1] < MIN_ELEVATION_Y) {
    const h = Math.hypot(w[0], w[2]);
    const s = h > 1e-6 ? Math.sqrt(1 - MIN_ELEVATION_Y * MIN_ELEVATION_Y) / h : 0;
    return h > 1e-6 ? [w[0] * s, MIN_ELEVATION_Y, w[2] * s] : [0, 1, 0];
  }
  return w;
}

export function shellKeyHash(key: string): number {
  return (hashString(key) & 0xffffff) >>> 0;
}

/** Compile one event against its rack (pool placements left at `-1`; counts unscaled). */
export function compileShell(
  event: SpectacleFireworkEvent, rack: SpectacleRack, key: string, options: FireworkCompileOptions = {},
): CompiledShell {
  const family = event.family;
  const profile = FIREWORK_FAMILY_PROFILES[family] ?? FIREWORK_FAMILY_PROFILES.peony;
  const caliberMm = caliberFromSizeM(event.sizeM);
  const sizeM = clamp(event.sizeM, 1, 200);
  const height = clamp(event.burstHeightM, 5, 400);
  const launchMs = Math.max(0, Math.round(event.launchMs));
  const burstMs = Math.max(launchMs, Math.round(event.burstMs));
  const emitMs = family === 'mine' ? launchMs : burstMs;
  const originM: Vec3 = [rack.positionM[0], rack.positionM[1], rack.positionM[2]];
  const axis = worldShellAxis(rack, event.direction);
  const kShell = shellDragK(caliberMm);
  const T = (burstMs - launchMs) / 1000;
  let launchV0: Vec3 = [0, 0, 0];
  let burstM: Vec3;
  let hasHead = false;
  if (family === 'mine') {
    burstM = [...originM];
  } else if (T < 0.05) {
    const r = height / axis[1];
    burstM = [originM[0] + axis[0] * r, originM[1] + height, originM[2] + axis[2] * r];
  } else {
    // Closed-form muzzle speed so the drag trajectory along `axis` reaches `height` exactly at `T`.
    const e = 1 - Math.exp(-kShell * T);
    const speed = clamp(((height + FIREWORK_GRAVITY_MPS2 * (T / kShell - e / (kShell * kShell))) * kShell) / (axis[1] * e), 0, 1200);
    launchV0 = [axis[0] * speed, axis[1] * speed, axis[2] * speed];
    burstM = dragPosition(originM, launchV0, kShell, T);
    hasHead = true;
  }
  const seed = event.seed !== undefined ? event.seed >>> 0 : (hashString(`${options.seed ?? 0}:${key}`) >>> 0);
  const starsRequested = familyStarCount(family, caliberMm, tierStarCap(options.tier));
  const nominalLifeS = profile.lifeS;
  const lifeS = family === 'comet' ? COMET_TAIL_S : nominalLifeS * (1 + profile.lifeJitter);
  const trailsRequested = familyTrailCount(family, starsRequested);
  const starEndMs = emitMs + Math.ceil(lifeS * 1000);
  const trailEndMs = family === 'comet' ? emitMs + Math.ceil(COMET_TAIL_S * 1000) : starEndMs + Math.ceil(profile.trailStretchS * 1000);
  const endMs = Math.max(starEndMs, trailEndMs, emitMs + HALO_MS);
  const flashL = 0.35 * profile.flash * clamp(sizeM / 60, 0.25, 2.5);
  return {
    key, keyHash: shellKeyHash(key), eventId: event.id, rackId: event.rackId, family, familyCode: profile.code, seed,
    launchMs, burstMs, emitMs, endMs, caliberMm, sizeM, originM, axis, launchV0, kShell, burstM,
    rgb: familyColor(family, event.rgb), kStar: profile.k, lifeS, nominalLifeS,
    starsRequested, stars: starsRequested, trailsRequested, trails: trailsRequested,
    starOffset: -1, trailOffset: -1, headSlot: -1, slot: -1, flashL, hasHead,
  };
}

/** Star / trail interval of a shell (program ms, end exclusive). */
export const starInterval = (s: CompiledShell): [number, number] => [s.emitMs, s.emitMs + Math.ceil(s.lifeS * 1000)];
export const trailInterval = (s: CompiledShell): [number, number] =>
  s.family === 'comet' ? [s.launchMs, s.endMs] : [s.emitMs, s.endMs];
export const headInterval = (s: CompiledShell): [number, number] => [s.hasHead ? s.launchMs : s.emitMs, s.emitMs + HALO_MS];

export interface SweepItem {
  startMs: number;
  endMs: number;
  count: number;
}

export interface SweepResult {
  /** Scaled counts (same order as the input). */
  counts: number[];
  peakRequested: number;
  peak: number;
  /** Start of the densest requested bucket (ms). */
  peakAtMs: number;
  scaled: boolean;
}

/**
 * `100 ms` concurrency sweep: bucket `b` holds every item whose `[start, end)` touches `[100b, 100b + 100)`. When a
 * bucket's requested total exceeds `cap`, every item touching it is scaled by `cap / total`; each item takes the
 * minimum factor over its buckets (floor), so every bucket ends `<= cap`. Times are never changed.
 */
export function sweepConcurrency(items: readonly SweepItem[], cap: number, bucketMs = FIREWORK_SWEEP_BUCKET_MS): SweepResult {
  if (items.length === 0) return { counts: [], peakRequested: 0, peak: 0, peakAtMs: 0, scaled: false };
  let minB = Infinity;
  let maxB = -Infinity;
  const spans = items.map((it) => {
    const a = Math.floor(it.startMs / bucketMs);
    const b = Math.max(a, Math.floor((Math.max(it.startMs + 1, it.endMs) - 1) / bucketMs));
    minB = Math.min(minB, a);
    maxB = Math.max(maxB, b);
    return [a, b] as const;
  });
  const sums = new Float64Array(maxB - minB + 1);
  items.forEach((it, i) => { for (let b = spans[i][0]; b <= spans[i][1]; b++) sums[b - minB] += it.count; });
  let peakRequested = 0;
  let peakAt = 0;
  for (let b = 0; b < sums.length; b++) if (sums[b] > peakRequested) { peakRequested = sums[b]; peakAt = (b + minB) * bucketMs; }
  let scaled = false;
  const counts = items.map((it, i) => {
    let f = 1;
    for (let b = spans[i][0]; b <= spans[i][1]; b++) if (sums[b - minB] > cap) f = Math.min(f, cap / sums[b - minB]);
    if (f < 1) scaled = true;
    return f < 1 ? Math.floor(it.count * f) : it.count;
  });
  const after = new Float64Array(sums.length);
  counts.forEach((c, i) => { for (let b = spans[i][0]; b <= spans[i][1]; b++) after[b - minB] += c; });
  let peak = 0;
  for (const v of after) peak = Math.max(peak, v);
  return { counts, peakRequested, peak, peakAtMs: peakAt, scaled };
}

interface Allocation {
  off: number;
  count: number;
  end: number;
}

/**
 * Interval-graph first-fit of contiguous ranges in a pool of `capacity`. Items are processed in start order; ranges
 * of items that ended (`end <= start`) are released first. When no gap fits, the largest free gap is used (count is
 * reduced). Returns `[offset, count]` per item (`[-1, 0]` = nothing free).
 */
export function firstFitIntervals(items: readonly SweepItem[], capacity: number): Array<[number, number]> {
  const order = items.map((_, i) => i).sort((a, b) => items[a].startMs - items[b].startMs || a - b);
  const live: Allocation[] = [];
  const out: Array<[number, number]> = items.map(() => [-1, 0]);
  for (const i of order) {
    const it = items[i];
    for (let j = live.length - 1; j >= 0; j--) if (live[j].end <= it.startMs) live.splice(j, 1);
    if (it.count <= 0) continue;
    live.sort((a, b) => a.off - b.off);
    let cursor = 0;
    let best = -1;
    let bestSize = 0;
    let fit = -1;
    for (let j = 0; j <= live.length; j++) {
      const gapEnd = j < live.length ? live[j].off : capacity;
      const size = gapEnd - cursor;
      if (size >= it.count) { fit = cursor; break; }
      if (size > bestSize) { bestSize = size; best = cursor; }
      if (j < live.length) cursor = Math.max(cursor, live[j].off + live[j].count);
    }
    const off = fit >= 0 ? fit : best;
    const count = fit >= 0 ? it.count : bestSize;
    if (off < 0 || count <= 0) continue;
    live.push({ off, count, end: it.endMs });
    out[i] = [off, count];
  }
  return out;
}

const fmtS = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Compile one program's firework events into shells with sweep-scaled counts and first-fit pool placements. */
export function compileFireworkProgram(
  program: Pick<SpectacleProgram, 'id' | 'durationMs' | 'fireworkEvents'>,
  racks: ReadonlyMap<string, SpectacleRack>,
  options: FireworkCompileOptions = {},
): CompiledFireworkProgram {
  const warnings: string[] = [];
  const shells: CompiledShell[] = [];
  for (const event of program.fireworkEvents ?? []) {
    const rack = racks.get(event.rackId);
    if (!rack) continue;
    shells.push(compileShell(event, rack, `${program.id}:${event.id}`, options));
  }
  shells.sort((a, b) => a.launchMs - b.launchMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const starItems = shells.map((s) => { const [a, b] = starInterval(s); return { startMs: a, endMs: b, count: s.starsRequested }; });
  const starSweep = sweepConcurrency(starItems, FIREWORK_POOLS.stars);
  shells.forEach((s, i) => { s.stars = normalizeStarCount(s.family, starSweep.counts[i]); });
  if (starSweep.scaled) {
    warnings.push(`Dense barrage: ${Math.round(starSweep.peakRequested)} live stars near ${fmtS(starSweep.peakAtMs)} exceed the ${FIREWORK_POOLS.stars.toLocaleString('en-US')}-star pool; star counts were scaled down (launch / burst times unchanged).`);
  }
  // Trails follow the scaled star count, then get their own 4,096-quad sweep.
  shells.forEach((s) => { s.trails = s.family === 'comet' ? s.trailsRequested : Math.min(s.trailsRequested, s.stars); });
  const trailItems = shells.map((s) => { const [a, b] = trailInterval(s); return { startMs: a, endMs: b, count: s.trails }; });
  const trailSweep = sweepConcurrency(trailItems, FIREWORK_POOLS.trails);
  shells.forEach((s, i) => { s.trails = trailSweep.counts[i]; });
  if (trailSweep.scaled) warnings.push(`Dense barrage: trail streaks scaled to fit the ${FIREWORK_POOLS.trails.toLocaleString('en-US')}-quad trail pool.`);

  const starFit = firstFitIntervals(shells.map((s, i) => ({ ...starItems[i], count: s.stars })), FIREWORK_POOLS.stars);
  const trailFit = firstFitIntervals(shells.map((s, i) => ({ ...trailItems[i], count: s.trails })), FIREWORK_POOLS.trails);
  const headFit = firstFitIntervals(shells.map((s) => { const [a, b] = headInterval(s); return { startMs: a, endMs: b, count: 1 }; }), FIREWORK_POOLS.heads);
  const slotFit = firstFitIntervals(shells.map((s) => ({ startMs: s.launchMs, endMs: s.endMs, count: 1 })), FIREWORK_POOLS.shellSlots);
  let fragmented = 0;
  let headless = 0;
  let dropped = 0;
  shells.forEach((s, i) => {
    const wanted = s.stars;
    [s.starOffset, s.stars] = starFit[i][1] > 0 ? [starFit[i][0], normalizeStarCount(s.family, starFit[i][1])] : [-1, 0];
    if (s.stars === 0) s.starOffset = -1;
    if (s.stars < wanted) fragmented++;
    [s.trailOffset, s.trails] = trailFit[i][1] > 0 ? trailFit[i] : [-1, 0];
    s.headSlot = headFit[i][0];
    if (s.headSlot < 0) headless++;
    s.slot = slotFit[i][0];
    if (s.slot < 0) { dropped++; s.stars = 0; s.trails = 0; s.starOffset = -1; s.trailOffset = -1; }
  });
  if (fragmented) warnings.push(`${fragmented} shell(s) were trimmed to the largest free star range (pool fragmentation).`);
  if (headless) warnings.push(`${headless} shell(s) rise without a head / halo: more than ${FIREWORK_POOLS.heads} shells in the air at once.`);
  if (dropped) warnings.push(`${dropped} shell(s) were skipped: more than ${FIREWORK_POOLS.shellSlots} shells live at once.`);

  let maxSpanMs = 0;
  for (const s of shells) maxSpanMs = Math.max(maxSpanMs, s.endMs - s.launchMs);
  const after = sweepConcurrency(shells.map((s, i) => ({ ...starItems[i], count: s.stars })), Infinity);
  const trailsAfter = sweepConcurrency(shells.map((s, i) => ({ ...trailItems[i], count: s.trails })), Infinity);
  return {
    programId: program.id, durationMs: program.durationMs, shells, maxSpanMs,
    peakStars: after.peak, peakStarsRequested: starSweep.peakRequested, peakTrails: trailsAfter.peak, warnings,
  };
}

/** Compile every program of a document (programs without firework events are omitted). */
export function compileFireworkDocument(doc: SpectacleDocument | null | undefined, options: FireworkCompileOptions = {}): Map<string, CompiledFireworkProgram> {
  const out = new Map<string, CompiledFireworkProgram>();
  if (!doc) return out;
  const racks = new Map((doc.fireworkRacks ?? []).map((r) => [r.id, r]));
  const opts = { ...options, seed: options.seed ?? doc.seed };
  for (const program of doc.programs ?? []) {
    if (program.fireworkEvents?.length) out.set(program.id, compileFireworkProgram(program, racks, opts));
  }
  return out;
}

/** Live shells of a compiled program at program time `t` (ascending compile order; pure). */
export function liveShellsAt(program: CompiledFireworkProgram, t: number, out: CompiledShell[] = []): CompiledShell[] {
  out.length = 0;
  const shells = program.shells;
  if (!shells.length || !Number.isFinite(t)) return out;
  let lo = 0;
  let hi = shells.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (shells[mid].launchMs <= t) lo = mid + 1;
    else hi = mid;
  }
  let first = lo;
  const floor = t - program.maxSpanMs;
  while (first > 0 && shells[first - 1].launchMs >= floor) first--;
  for (let i = first; i < lo; i++) if (shells[i].endMs > t) out.push(shells[i]);
  return out;
}

// ---------- show-level burst schedule (acoustic booms) ----------

export interface ProgramSegment {
  programId: string;
  /** Take time where program time 0 lies. */
  originMs: number;
  /** Active take-time window `[fromMs, toMs)`. */
  fromMs: number;
  toMs: number;
}

/**
 * Every running window of every program on the take, with exactly `resolveActivePrograms` semantics (events in order;
 * the fired cue's binding first, then the event's; `stops` before `starts`; a program ends after `durationMs`).
 */
export function resolveProgramSegments(
  timeline: ShowTimeline | undefined,
  cues: readonly ShowCue[] = [],
  programs: readonly Pick<SpectacleProgram, 'id' | 'durationMs'>[] = [],
): ProgramSegment[] {
  if (!timeline) return [];
  const durations = new Map(programs.map((p) => [p.id, p.durationMs]));
  const cueBindings = new Map<string, SpectacleBinding>();
  for (const cue of cues) if (cue.spectacle) cueBindings.set(cue.id, cue.spectacle);
  const running = new Map<string, { originMs: number; fromMs: number }>();
  const out: ProgramSegment[] = [];
  const close = (programId: string, atMs: number) => {
    const r = running.get(programId);
    if (!r) return;
    running.delete(programId);
    const duration = durations.get(programId);
    if (duration === undefined) return;
    const from = Math.max(r.fromMs, r.originMs);
    const to = Math.min(atMs, r.originMs + duration);
    if (to > from) out.push({ programId, originMs: r.originMs, fromMs: from, toMs: to });
  };
  const apply = (binding: SpectacleBinding | undefined, atMs: number) => {
    if (!binding) return;
    for (const id of binding.stops ?? []) close(id, atMs);
    for (const start of binding.starts ?? []) {
      close(start.programId, atMs);
      running.set(start.programId, { originMs: atMs - start.offsetMs, fromMs: atMs });
    }
  };
  for (const event of timeline.events) {
    if (event.cueId) apply(cueBindings.get(event.cueId), event.atMs);
    apply(event.spectacle, event.atMs);
  }
  for (const id of [...running.keys()]) close(id, Infinity);
  return out.sort((a, b) => a.fromMs - b.fromMs || (a.programId < b.programId ? -1 : 1));
}

export interface ShowBurst {
  /** Take time of the break (visual; never shifted by acoustics). */
  showMs: number;
  programId: string;
  eventId: string;
  family: FireworkFamily;
  sizeM: number;
  burstM: Vec3;
  key: string;
}

/** Every break heard on the take (sorted by `showMs`, then key). */
export function listShowBursts(
  compiled: ReadonlyMap<string, CompiledFireworkProgram>,
  timeline: ShowTimeline | undefined,
  cues: readonly ShowCue[] = [],
  programs: readonly Pick<SpectacleProgram, 'id' | 'durationMs'>[] = [],
): ShowBurst[] {
  const out: ShowBurst[] = [];
  for (const seg of resolveProgramSegments(timeline, cues, programs)) {
    const prog = compiled.get(seg.programId);
    if (!prog) continue;
    for (const s of prog.shells) {
      const t = seg.originMs + s.emitMs;
      if (t >= seg.fromMs && t < seg.toMs) {
        out.push({ showMs: t, programId: seg.programId, eventId: s.eventId, family: s.family, sizeM: s.sizeM, burstM: s.burstM, key: s.key });
      }
    }
  }
  return out.sort((a, b) => a.showMs - b.showMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Crossette split age re-exported for the shader / system. */
export { CROSSETTE_SPLIT_S };
