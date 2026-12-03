const WINDOW_MS = 3_000;
const CHECK_INTERVAL_MS = 250;
const SWITCH_INTERVAL_MS = 20_000;
const SLOW_MEDIAN_MS = 1_000 / 50;
const DRAW_INTERVAL_MS = 1_000 / 30;
const DRAW_TOLERANCE_MS = 1;
const STEADY_CPU_LIMIT_MS = 0.4 * 33;
const LONG_DRAW_MS = DRAW_INTERVAL_MS * 1.2;
const DISPLAY_HITCH_FACTOR = 1.5;

export type FramePacingBypass = 'always-full-rate' | 'physical-output' | 'recording' | 'replay' | 'preflight' | 'inactive';
type SwitchReason = FramePacingBypass | 'render-tier' | 'slow-display' | 'uneven-display' | 'headroom';
type Pacing = 'full' | 'steady30';

export class FramePacing {
  private pacing: Pacing = 'full';
  private pacingReason: SwitchReason | null = null;
  private pacingSwitchedAtMs: number | null = null;
  private lastDisplayAt: number | null = null;
  private nextCheckAt = 0;
  private intervals: { end: number; duration: number }[] = [];
  private nominalDisplayMs = DRAW_INTERVAL_MS / 2;
  private lastDrawAt: number | null = null;
  private nextDrawAt = 0;
  private skippedCpuMs = 0;
  private lastCycleCpuMs = 0;
  private headroomSince: number | null = null;
  private headroomPeakCpuMs = 0;
  private previousRecovery: { displayMs: number; peakCpuMs: number } | null = null;

  get diagnostics() {
    return { pacing: this.pacing, pacingReason: this.pacingReason, pacingSwitchedAtMs: this.pacingSwitchedAtMs };
  }

  private resetHeadroom() {
    this.headroomSince = null;
    this.headroomPeakCpuMs = 0;
  }

  private resetSamples() {
    this.lastDisplayAt = null;
    this.intervals.length = 0;
    this.nominalDisplayMs = DRAW_INTERVAL_MS / 2;
    this.lastDrawAt = null;
    this.nextDrawAt = 0;
    this.skippedCpuMs = 0;
    this.lastCycleCpuMs = 0;
    this.resetHeadroom();
  }

  private switchTo(pacing: Pacing, reason: SwitchReason, now: number) {
    this.pacing = pacing;
    this.pacingReason = reason;
    this.pacingSwitchedAtMs = now;
  }

  forceFull(now: number, reason: SwitchReason) {
    if (this.pacing === 'steady30') this.switchTo('full', reason, now);
    if (this.lastDisplayAt !== null) this.resetSamples();
    this.previousRecovery = null;
  }

  beginFrame(now: number, tier: 'low' | 'medium' | 'high', bypass?: FramePacingBypass, prioritizeDraw = false): boolean {
    if (tier !== 'low' || bypass) {
      this.forceFull(now, bypass ?? 'render-tier');
      return true;
    }

    let interval = this.lastDisplayAt === null ? 0 : now - this.lastDisplayAt;
    if (interval >= WINDOW_MS) {
      this.resetSamples();
      interval = 0;
    }
    if (this.lastDisplayAt === null) this.nextCheckAt = now + WINDOW_MS;
    this.lastDisplayAt = now;

    const canSwitch = this.pacingSwitchedAtMs === null || now - this.pacingSwitchedAtMs >= SWITCH_INTERVAL_MS;
    if (interval > 0) this.intervals.push({ end: now, duration: interval });
    if (now >= this.nextCheckAt) {
      const first = this.intervals.findIndex(sample => sample.end > now - WINDOW_MS);
      this.intervals.splice(0, first === -1 ? this.intervals.length : first);
      this.nextCheckAt = now + CHECK_INTERVAL_MS;
      const sorted = this.intervals.map(sample => sample.duration).sort((a, b) => a - b);
      if (sorted.length) {
        // Use the faster callbacks to estimate refresh on a hitching display.
        this.nominalDisplayMs = Math.min(DRAW_INTERVAL_MS / 2, sorted[Math.floor(sorted.length * 0.1)]);
        if (this.pacing === 'full' && canSwitch) {
          const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
          const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
          if (median > SLOW_MEDIAN_MS) this.switchTo('steady30', 'slow-display', now);
          else if (p95 > 2 * median) this.switchTo('steady30', 'uneven-display', now);
        }
      }
    }
    if (this.pacing === 'full') return true;

    if (interval > DISPLAY_HITCH_FACTOR * this.nominalDisplayMs) this.resetHeadroom();
    if (!prioritizeDraw && now + DRAW_TOLERANCE_MS < this.nextDrawAt) return false;

    // If full rate slowed down again, require new evidence of headroom before retrying.
    const previous = this.previousRecovery;
    const improved = !previous || this.nominalDisplayMs <= previous.displayMs * 0.9 ||
      this.lastCycleCpuMs < previous.peakCpuMs * 0.8;
    if (this.lastDrawAt !== null && interval <= DISPLAY_HITCH_FACTOR * this.nominalDisplayMs &&
        now - this.lastDrawAt <= LONG_DRAW_MS && this.lastCycleCpuMs < STEADY_CPU_LIMIT_MS && improved) {
      this.headroomSince ??= now;
      this.headroomPeakCpuMs = Math.max(this.headroomPeakCpuMs, this.lastCycleCpuMs);
      if (canSwitch && now - this.headroomSince >= SWITCH_INTERVAL_MS) {
        this.previousRecovery = { displayMs: this.nominalDisplayMs, peakCpuMs: this.headroomPeakCpuMs };
        this.switchTo('full', 'headroom', now);
        this.resetSamples();
        this.lastDisplayAt = now;
        this.nextCheckAt = now + WINDOW_MS;
        return true;
      }
    } else {
      this.resetHeadroom();
    }

    this.lastDrawAt = now;
    // Keep phase on faster displays, and avoid a catch-up burst after a late callback.
    const nextWithPhase = this.nextDrawAt + DRAW_INTERVAL_MS;
    this.nextDrawAt = !prioritizeDraw && nextWithPhase >= now + DRAW_INTERVAL_MS / 2
      ? nextWithPhase : now + DRAW_INTERVAL_MS;
    return true;
  }

  endFrame(cpuMs: number, draw: boolean): number {
    if (this.pacing !== 'steady30') return cpuMs;
    if (!draw) {
      this.skippedCpuMs += cpuMs;
      return cpuMs;
    }
    this.lastCycleCpuMs = this.skippedCpuMs + cpuMs;
    this.skippedCpuMs = 0;
    return this.lastCycleCpuMs;
  }
}
