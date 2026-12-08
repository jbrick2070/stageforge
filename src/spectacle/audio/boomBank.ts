import type { FireworkFamily } from '../../types/spectacleTypes';

/**
 * Wave F3 procedural firework boom bank (lazy chunk, pure, deterministic).
 *
 * `<= 16` stereo grains, each `<= 1.5 s` at 48 kHz float32 (`16 × 72,000 × 2 × 4 B = 9,216,000 B`): a deep sub-bass
 * thump (closed-form exponential pitch drop), a filtered crackle burst (seeded `mulberry32` noise through one-pole
 * filters) and a natural decay envelope, varied by caliber (small / medium / large) plus crossette cracks.
 *
 * Acoustics (`FL13`): `delayMs = min(4400, distanceM / c · 1000)` with `c` clamped to `330..350 m/s` (default 343),
 * gain `1 / max(1, d / 50)`. The delay shifts AUDIO ONLY — the visual break time is never altered.
 */
export const ACOUSTICS_SENTINEL = 'stageforge.spectacle.acoustics.v1';

export const BOOM_SAMPLE_RATE = 48_000;
export const BOOM_GRAIN_COUNT = 16;
export const BOOM_GRAIN_SECONDS = 1.5;
export const BOOM_GRAIN_FRAMES = BOOM_SAMPLE_RATE * BOOM_GRAIN_SECONDS;
export const BOOM_BANK_BYTES = BOOM_GRAIN_COUNT * BOOM_GRAIN_FRAMES * 2 * 4;
export const SPEED_OF_SOUND_DEFAULT_MPS = 343;
export const SPEED_OF_SOUND_MIN_MPS = 330;
export const SPEED_OF_SOUND_MAX_MPS = 350;
export const ACOUSTIC_MAX_DELAY_MS = 4400;
export const ACOUSTIC_GAIN_REF_M = 50;
export const DEFAULT_LISTENING_POSITION_M: readonly [number, number, number] = Object.freeze([0, 2, 25]) as readonly [number, number, number];
export const BOOM_BANK_SEED = 0x5eed_b00;

export type BoomGrainKind = 'small' | 'medium' | 'large' | 'crackle';

/** Grain index ranges per kind. */
export const BOOM_GRAIN_RANGES: Readonly<Record<BoomGrainKind, readonly [number, number]>> = Object.freeze({
  small: [0, 5],
  medium: [5, 10],
  large: [10, 14],
  crackle: [14, 16],
});

export function clampSpeedOfSound(c: number | undefined): number {
  return typeof c === 'number' && Number.isFinite(c)
    ? Math.min(SPEED_OF_SOUND_MAX_MPS, Math.max(SPEED_OF_SOUND_MIN_MPS, c))
    : SPEED_OF_SOUND_DEFAULT_MPS;
}

/** Pure acoustic delay (ms) — audio only. */
export function acousticDelayMs(distanceM: number, speedOfSoundMps: number = SPEED_OF_SOUND_DEFAULT_MPS): number {
  const d = Number.isFinite(distanceM) ? Math.max(0, distanceM) : 0;
  return Math.min(ACOUSTIC_MAX_DELAY_MS, (d / clampSpeedOfSound(speedOfSoundMps)) * 1000);
}

/** Distance attenuation `1 / max(1, d / 50)`. */
export function acousticGain(distanceM: number): number {
  const d = Number.isFinite(distanceM) ? Math.max(0, distanceM) : 0;
  return 1 / Math.max(1, d / ACOUSTIC_GAIN_REF_M);
}

/** Seeded mulberry32 PRNG (`[0, 1)`). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable 32-bit hash of `(showSeed, id)` (FNV-1a over the id, mixed with the seed). */
export function hash32(showSeed: number, id: string): number {
  let h = (2166136261 ^ (showSeed >>> 0)) >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  return h >>> 0;
}

export interface BoomGrain {
  kind: BoomGrainKind;
  left: Float32Array;
  right: Float32Array;
}

export interface BoomBank {
  sampleRate: number;
  grains: BoomGrain[];
  byteLength: number;
}

const KIND_PARAMS: Record<BoomGrainKind, { f0: number; f1: number; decay: number; thump: number; crackle: number; crackleDecay: number; clicks: number }> = {
  small: { f0: 90, f1: 48, decay: 0.22, thump: 0.75, crackle: 0.35, crackleDecay: 0.12, clicks: 10 },
  medium: { f0: 72, f1: 38, decay: 0.42, thump: 0.9, crackle: 0.45, crackleDecay: 0.2, clicks: 18 },
  large: { f0: 58, f1: 29, decay: 0.75, thump: 1, crackle: 0.5, crackleDecay: 0.32, clicks: 26 },
  crackle: { f0: 110, f1: 70, decay: 0.08, thump: 0.25, crackle: 0.9, crackleDecay: 0.45, clicks: 160 },
};

export function grainKind(index: number): BoomGrainKind {
  for (const kind of Object.keys(BOOM_GRAIN_RANGES) as BoomGrainKind[]) {
    const [a, b] = BOOM_GRAIN_RANGES[kind];
    if (index >= a && index < b) return kind;
  }
  return 'medium';
}

function synthesizeGrain(index: number, seed: number): BoomGrain {
  const kind = grainKind(index);
  const p = KIND_PARAMS[kind];
  const sr = BOOM_SAMPLE_RATE;
  const n = BOOM_GRAIN_FRAMES;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const rngL = mulberry32(seed ^ Math.imul(index + 1, 0x9e3779b1));
  const rngR = mulberry32((seed + 0x51ed27) ^ Math.imul(index + 7, 0x85ebca6b));
  const rngC = mulberry32((seed + 0x2545f491) ^ Math.imul(index + 3, 0xc2b2ae35));
  const variant = (index % 5) / 5;
  const f0 = p.f0 * (1 + 0.12 * (variant - 0.4));
  const f1 = p.f1 * (1 + 0.1 * (variant - 0.4));
  const decay = p.decay * (1 + 0.25 * variant);
  const sweep = 0.08;
  // Sparse crackle impulse times (s), denser early, deterministic per grain.
  const clicks: number[] = [];
  for (let c = 0; c < p.clicks; c++) clicks.push(0.02 + Math.pow(rngC(), 1.8) * (kind === 'crackle' ? 1.2 : 0.7));
  clicks.sort((a, b) => a - b);
  const clickSamples = clicks.map((t) => Math.round(t * sr));
  let lpL = 0;
  let lpR = 0;
  let hpL = 0;
  let hpR = 0;
  let prevL = 0;
  let prevR = 0;
  const lpA = kind === 'crackle' ? 0.55 : 0.35;
  let ci = 0;
  let clickEnvL = 0;
  let clickEnvR = 0;
  const clickDecay = Math.exp(-1 / (0.0025 * sr));
  const fadeFrom = n - Math.round(0.05 * sr);
  let peak = 1e-9;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // Closed-form phase of f(t) = f1 + (f0 − f1)·e^(−t / sweep).
    const phase = f1 * t + (f0 - f1) * sweep * (1 - Math.exp(-t / sweep));
    const thumpEnv = (1 - Math.exp(-t / 0.004)) * Math.exp(-t / decay);
    const thump = Math.sin(2 * Math.PI * phase) * thumpEnv * p.thump;
    // Filtered noise burst (band-limited by a one-pole low-pass + DC-blocking high-pass).
    const xL = rngL() * 2 - 1;
    const xR = rngR() * 2 - 1;
    lpL += lpA * (xL - lpL);
    lpR += lpA * (xR - lpR);
    hpL = 0.97 * (hpL + lpL - prevL);
    hpR = 0.97 * (hpR + lpR - prevR);
    prevL = lpL;
    prevR = lpR;
    const burstEnv = (1 - Math.exp(-t / 0.002)) * Math.exp(-t / p.crackleDecay) * p.crackle;
    while (ci < clickSamples.length && clickSamples[ci] <= i) {
      const amp = 0.6 + 0.4 * rngC();
      if (ci % 2 === 0) clickEnvL = Math.max(clickEnvL, amp);
      else clickEnvR = Math.max(clickEnvR, amp);
      ci++;
    }
    clickEnvL *= clickDecay;
    clickEnvR *= clickDecay;
    const tail = Math.exp(-t / 1.1);
    let l = thump + hpL * (burstEnv + clickEnvL * p.crackle * tail);
    let r = thump + hpR * (burstEnv + clickEnvR * p.crackle * tail);
    if (i >= fadeFrom) {
      const f = (n - i) / (n - fadeFrom);
      l *= f;
      r *= f;
    }
    left[i] = l;
    right[i] = r;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
  }
  const norm = 0.9 / peak;
  for (let i = 0; i < n; i++) {
    left[i] *= norm;
    right[i] *= norm;
  }
  return { kind, left, right };
}

/** Deterministic 16-grain bank (identical bytes for the same seed). */
export function synthesizeBoomBank(seed: number = BOOM_BANK_SEED): BoomBank {
  const grains: BoomGrain[] = [];
  for (let i = 0; i < BOOM_GRAIN_COUNT; i++) grains.push(synthesizeGrain(i, seed >>> 0));
  return { sampleRate: BOOM_SAMPLE_RATE, grains, byteLength: BOOM_BANK_BYTES };
}

/** Deterministic grain for a break: caliber class by `sizeM` (crossettes crack), variant from `hash`. */
export function grainIndexFor(family: FireworkFamily, sizeM: number, hash: number): number {
  const kind: BoomGrainKind = family === 'crossette' ? 'crackle' : sizeM < 40 ? 'small' : sizeM < 100 ? 'medium' : 'large';
  const [a, b] = BOOM_GRAIN_RANGES[kind];
  return a + ((hash >>> 0) % (b - a));
}
