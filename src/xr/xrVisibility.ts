export type XrVisibilityBlockReason = 'document' | 'xr';
export type XrVisibilityAction = 'pause' | 'resume' | 'none';

/**
 * Pure state machine tracking blocking visibility reasons (`document` hidden or WebXR
 * `visibilityState !== 'visible'`). Pauses playback on the first blocking reason, remembers
 * whether playback was active prior to interruption, and auto-resumes ONLY when all reasons
 * clear AND playback was not explicitly cancelled (user pause, take/track end, look/act/show
 * switch, or exit).
 */
export class XrVisibilityPauseController {
  private readonly reasons = new Set<XrVisibilityBlockReason>();
  private resumeWhenClear = false;

  public isBlocked(): boolean {
    return this.reasons.size > 0;
  }

  public willAutoResume(): boolean {
    return this.resumeWhenClear;
  }

  public activeReasons(): readonly XrVisibilityBlockReason[] {
    return Array.from(this.reasons);
  }

  public setBlocked(
    reason: XrVisibilityBlockReason,
    blocked: boolean,
    currentlyPlaying: boolean,
  ): XrVisibilityAction {
    if (blocked) {
      const wasBlocked = this.reasons.size > 0;
      this.reasons.add(reason);
      if (!wasBlocked) {
        this.resumeWhenClear = currentlyPlaying;
        return currentlyPlaying ? 'pause' : 'none';
      }
      return 'none';
    }

    if (!this.reasons.delete(reason)) return 'none';
    if (this.reasons.size > 0) return 'none';
    if (!this.resumeWhenClear) return 'none';
    this.resumeWhenClear = false;
    return 'resume';
  }

  /** Arm auto-resume if playback becomes pending (e.g. act swap finishes) while already blocked. */
  public armAutoResume(): void {
    if (this.reasons.size > 0) {
      this.resumeWhenClear = true;
    }
  }

  /** Called on user pause, track/take end, look/act/show switch, or exit. */
  public cancelAutoResume(): void {
    this.resumeWhenClear = false;
  }

  /** Clear all state when returning to landing or disposing. */
  public reset(): void {
    this.reasons.clear();
    this.resumeWhenClear = false;
  }
}
