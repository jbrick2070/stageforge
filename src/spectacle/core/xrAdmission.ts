import type { SpectacleCost, SpectacleXrLevel } from './spectacleTypes';

/**
 * Wave F `FL3`: XR-lite admission for spectacle content in VR.
 *
 * Exact L0..L4 cost table checked against the Quest budget (165 draw calls / 420,000 triangles) BEFORE drawing,
 * plus a runtime hysteresis guard: 3 consecutive frames over budget step down one level; 120 consecutive frames
 * under budget with headroom for the next richer level step up one level.
 */

export const XR_SPECTACLE_BUDGET: Readonly<SpectacleCost> = Object.freeze({ drawCalls: 165, triangles: 420_000 });

export const XR_LITE_LEVEL_COSTS: readonly Readonly<SpectacleCost>[] = Object.freeze([
  Object.freeze({ drawCalls: 4, triangles: 1920 }),
  Object.freeze({ drawCalls: 4, triangles: 1792 }),
  Object.freeze({ drawCalls: 4, triangles: 1280 }),
  Object.freeze({ drawCalls: 4, triangles: 1216 }),
  Object.freeze({ drawCalls: 4, triangles: 960 }),
]);

export const XR_STEP_DOWN_FRAMES = 3;
export const XR_STEP_UP_FRAMES = 120;

export function xrLevelCost(level: SpectacleXrLevel): SpectacleCost {
  return level === 'suppressed' ? { drawCalls: 0, triangles: 0 } : XR_LITE_LEVEL_COSTS[level];
}

function fits(calls: number, tris: number, budget: SpectacleCost) {
  return calls <= budget.drawCalls && tris <= budget.triangles;
}

/** Richest level whose cost fits on top of the base scene, or `'suppressed'`. */
export function admitXrLevel(baseCalls: number, baseTris: number, budget: SpectacleCost = XR_SPECTACLE_BUDGET): SpectacleXrLevel {
  if (!Number.isFinite(baseCalls) || !Number.isFinite(baseTris)) return 'suppressed';
  for (let level = 0; level < XR_LITE_LEVEL_COSTS.length; level++) {
    const cost = XR_LITE_LEVEL_COSTS[level];
    if (fits(baseCalls + cost.drawCalls, baseTris + cost.triangles, budget)) return level as SpectacleXrLevel;
  }
  return 'suppressed';
}

function leaner(level: SpectacleXrLevel): SpectacleXrLevel {
  if (level === 'suppressed') return 'suppressed';
  return level === 4 ? 'suppressed' : ((level + 1) as SpectacleXrLevel);
}

function richer(level: SpectacleXrLevel): SpectacleXrLevel {
  if (level === 'suppressed') return 4;
  return level === 0 ? 0 : ((level - 1) as SpectacleXrLevel);
}

export class XrAdmissionGuard {
  private overFrames = 0;
  private underFrames = 0;

  constructor(public level: SpectacleXrLevel = 0, private readonly budget: SpectacleCost = XR_SPECTACLE_BUDGET) {}

  /** Pre-draw admission from the measured base scene (excluding spectacle). */
  admit(baseCalls: number, baseTris: number): SpectacleXrLevel {
    this.level = admitXrLevel(baseCalls, baseTris, this.budget);
    this.overFrames = 0;
    this.underFrames = 0;
    return this.level;
  }

  /**
   * Feed the measured TOTAL frame cost (base scene + spectacle at the current level). Returns the level to use for
   * the next frame.
   */
  update(frameCalls: number, frameTris: number): SpectacleXrLevel {
    if (!fits(frameCalls, frameTris, this.budget)) {
      this.underFrames = 0;
      if (++this.overFrames >= XR_STEP_DOWN_FRAMES) {
        this.overFrames = 0;
        this.level = leaner(this.level);
      }
      return this.level;
    }
    this.overFrames = 0;
    const next = richer(this.level);
    if (next === this.level) {
      this.underFrames = 0;
      return this.level;
    }
    const current = xrLevelCost(this.level);
    const candidate = xrLevelCost(next);
    const headroom = fits(
      frameCalls - current.drawCalls + candidate.drawCalls,
      frameTris - current.triangles + candidate.triangles,
      this.budget,
    );
    if (!headroom) {
      this.underFrames = 0;
      return this.level;
    }
    if (++this.underFrames >= XR_STEP_UP_FRAMES) {
      this.underFrames = 0;
      this.level = next;
    }
    return this.level;
  }

  reset(level: SpectacleXrLevel = 0): void {
    this.level = level;
    this.overFrames = 0;
    this.underFrames = 0;
  }
}

/** Deterministic XR drone subset: every `ceil(N / cap)`-th drone, never more than `cap`. */
export function selectXrDroneIndices(totalCount: number, cap: number): Uint32Array {
  const n = Math.max(0, Math.floor(totalCount));
  const limit = Math.max(0, Math.floor(cap));
  if (n === 0 || limit === 0) return new Uint32Array(0);
  const stride = Math.ceil(n / limit);
  const count = Math.min(limit, Math.ceil(n / stride));
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) out[i] = i * stride;
  return out;
}
