/**
 * Sprint 97: Auto reaches for the best picture.
 * Lazy file. Steps Auto from Balanced up to Cinematic once on a capable desktop, and back to
 * Balanced (once, for good) if the machine cannot keep up. Decisions use frame timing only,
 * never the GPU timer.
 */
export const AUTO_QUALITY_SENTINEL = 'stageforge.autoQuality.v1';
if ((globalThis as { __sfAutoQualityNever?: boolean }).__sfAutoQualityNever) {
  throw new Error(AUTO_QUALITY_SENTINEL);
}

export interface AutoWindow {
  p50: number;
  p95: number;
  cpuP95: number;
  max: number;
}

export interface AutoGovernorEngine {
  measureFrames(options?: { warmupFrames?: number; sampleFrames?: number; gpu?: boolean }): Promise<{
    frameIntervalMs: { p50: number; p95: number; max: number };
    cpuTotalMs: { p50: number; p95: number; max: number };
  }>;
}

const BLOCK_KEY = 'stageforge.autoQuality.blockedUntil';
const DAY_MS = 24 * 3600 * 1000;
const pageStorage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
  removeItem: (key: string) => window.localStorage.removeItem(key),
};

/**
 * Remembers that Cinematic is on trial. If the tab crashes meanwhile, the note stays behind and Auto stays on
 * Balanced for a week. A lost graphics context blocks it too: a week during the trial, a day after it, because
 * by then something else is the likelier cause. Hiding or closing the page takes the note away.
 */
export function createAutoQualityGuard(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = pageStorage,
  now: () => number = Date.now,
) {
  const owner = `${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let pending = false;
  let locked = false;
  const write = (days: number, tag: string) => {
    try {
      if (tag !== 'lost') {
        const existing = storage.getItem(BLOCK_KEY);
        if (existing?.endsWith(':lost')) {
          const until = Number(existing.split(':')[0]);
          if (Number.isFinite(until) && now() < until) return;
        }
      }
      storage.setItem(BLOCK_KEY, `${now() + days * DAY_MS}:${tag}`);
    } catch { /* storage blocked */ }
  };
  const clear = () => {
    if (locked) return;
    try {
      const current = storage.getItem(BLOCK_KEY);
      if (current && current.endsWith(`:${owner}`)) storage.removeItem(BLOCK_KEY);
    } catch { /* storage blocked */ }
  };
  const pause = () => { if (pending) clear(); };
  const resume = () => { if (pending) write(7, owner); };
  const onVisibility = () => { if (document.visibilityState === 'hidden') pause(); else resume(); };
  return {
    blocked: (): boolean => {
      try {
        const raw = storage.getItem(BLOCK_KEY);
        if (!raw) return false;
        const until = Number(raw.split(':')[0]);
        return Number.isFinite(until) && now() < until;
      } catch { return false; }
    },
    trying: () => { pending = true; write(7, owner); },
    settled: () => { if (pending) clear(); pending = false; },
    lost: () => { write(pending ? 7 : 1, 'lost'); pending = false; locked = true; },
    pause,
    resume,
    /** Follows the page being hidden, closed and brought back. Returns the clean-up. */
    watch: () => {
      window.addEventListener('pagehide', pause);
      window.addEventListener('pageshow', resume);
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        window.removeEventListener('pagehide', pause);
        window.removeEventListener('pageshow', resume);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    },
  };
}

export interface AutoGovernorOptions {
  engine: AutoGovernorEngine;
  gpuName: string;
  eligible: () => boolean;
  isPlaying: () => boolean;
  cinematicReady: () => boolean;
  applyLevel: (level: 'cinematic' | 'balanced') => void;
  /** Called just before the step up, and once the new level has got through a show check or been dropped. */
  onTrying?: () => void;
  onSettled?: () => void;
  /** Test hook: replaces setTimeout-based waiting. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export function isWeakGpu(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|swrast|lavapipe|warp|basic render|intel.*\b(?:uhd|hd|iris)\b|radeon\(tm\) graphics/i.test(name);
}

export function fastEnough(w: AutoWindow): boolean {
  return w.p50 <= 17.5 && w.p95 <= 24 && w.cpuP95 <= 6;
}

export function tooSlow(w: AutoWindow): boolean {
  return w.p50 > 18.5 || w.p95 > 28 || w.cpuP95 > 10;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

export function startAutoQualityGovernor(opts: AutoGovernorOptions): () => void {
  let stopped = false;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? (() => performance.now());
  const stop = () => { stopped = true; };

  /** Returns a window, 'slow' after five over-long frames in a row, or null if stopped. */
  const measure = async (warmupFrames: number, sampleFrames: number): Promise<AutoWindow | 'slow' | null> => {
    let long = 0;
    while (!stopped) {
      if (!opts.eligible()) { await sleep(2000); continue; }
      let report: Awaited<ReturnType<AutoGovernorEngine['measureFrames']>> | null = null;
      try {
        report = await opts.engine.measureFrames({ warmupFrames, sampleFrames, gpu: false });
      } catch {
        report = null;
      }
      if (stopped) return null;
      if (report && opts.eligible()) {
        const w: AutoWindow = {
          p50: report.frameIntervalMs.p50,
          p95: report.frameIntervalMs.p95,
          cpuP95: report.cpuTotalMs.p95,
          max: report.frameIntervalMs.max,
        };
        if (w.max <= 250) return w;
        long++;
        if (long >= 5) return 'slow';
      }
      await sleep(2000);
    }
    return null;
  };

  const run = async () => {
    if (isWeakGpu(opts.gpuName)) return;
    while (!stopped && !opts.eligible()) await sleep(500);
    if (stopped) return;

    // Before stepping up: up to four readings, 4 s apart.
    let ready = false;
    for (let attempt = 0; attempt < 4 && !stopped; attempt++) {
      if (attempt > 0) await sleep(4000);
      const w = await measure(30, 90);
      if (w === null) return;
      if (w !== 'slow' && fastEnough(w)) { ready = true; break; }
    }
    if (!ready || stopped) return;
    while (!stopped && !opts.eligible()) await sleep(2000);
    if (stopped) return;

    opts.onTrying?.();
    opts.applyLevel('cinematic');
    // Eight seconds to get ready. Time spent hidden, recording or in a headset doesn't count.
    let waited = 0;
    while (!stopped && !opts.cinematicReady()) {
      await sleep(250);
      if (opts.eligible() && (waited += 250) > 8000) { opts.applyLevel('balanced'); opts.onSettled?.(); return; }
    }
    if (stopped) return;

    const settled = await measure(120, 240);
    if (settled === null) return;
    if (settled === 'slow' || tooSlow(settled)) { opts.applyLevel('balanced'); opts.onSettled?.(); return; }

    // Show checks, at most three, 60 s apart.
    for (let check = 0; check < 3 && !stopped; check++) {
      if (check > 0) await sleep(60000);
      let playingSince: number | null = null;
      while (!stopped) {
        if (opts.eligible() && opts.isPlaying()) {
          playingSince ??= now();
          if (now() - playingSince >= 8000) break;
        } else {
          playingSince = null;
        }
        await sleep(250);
      }
      if (stopped) return;
      const w = await measure(30, 240);
      if (w === null) return;
      if (w === 'slow' || tooSlow(w)) { opts.applyLevel('balanced'); opts.onSettled?.(); return; }
      opts.onSettled?.();
    }
  };

  void run().catch(() => { /* never surface governor errors */ });
  return stop;
}
