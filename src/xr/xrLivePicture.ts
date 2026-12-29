import type * as THREE from 'three';
import type { XrPacing, XrPacingDiagnostics } from '../engine/xrPacing';
import type { XrShowPicture } from './audienceExperience';

/** Picture sizes to choose from, as a share of the headset's full size. */
const SIZES: readonly number[] = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1];
// Starting values. Tune them with reports from a real headset.
const LATE = 1.35;
const ON_TIME = 1.15;
const LATE_OF_LAST_12 = 3;
const GOOD_FRAMES = 216;
const SETTLE_MS = 500;
const CALM_AFTER_DROP_MS = 10_000;
const RETRY_MS = 60_000;
const RETRY_MAX_MS = 480_000;
const CHECK_FRAMES = 10;
const WORK_SHARE = 0.95;

/** Where the picture stands on a list of steps, worst first. */
export interface PaceState {
  step: number;
  readonly top: number;
  /** Highest step worth trying now. A step that was too slow is not tried again for a while. */
  ceiling: number;
  lateBits: number;
  good: number;
  changeAfter: number;
  raiseAfter: number;
  retryAt: number;
  retryMs: number;
}

export function createPaceState(step: number, top: number): PaceState {
  return { step, top, ceiling: top, lateBits: 0, good: 0, changeAfter: 0, raiseAfter: 0, retryAt: Infinity, retryMs: RETRY_MS };
}

/** A new seat or venue costs something else to draw, so a step that was too slow before may work now. */
export function freshenPace(state: PaceState, nowMs: number): void {
  state.ceiling = state.top;
  state.lateBits = 0;
  state.good = 0;
  state.changeAfter = nowMs + SETTLE_MS;
  state.retryAt = Infinity;
  state.retryMs = RETRY_MS;
}

function bits(value: number): number {
  let count = 0;
  for (let rest = value; rest; rest &= rest - 1) count++;
  return count;
}

/** One visible frame. Goes down `drop` steps as soon as frames come late, and up one step after a calm while. */
export function stepPace(state: PaceState, gapMs: number, targetMs: number, nowMs: number, drop: number): boolean {
  const late = gapMs > targetMs * LATE;
  state.lateBits = ((state.lateBits << 1) | (late ? 1 : 0)) & 0xfff;
  if (late) state.good = 0;
  else if (gapMs <= targetMs * ON_TIME) state.good++;
  if (nowMs < state.changeAfter) return false;
  if (bits(state.lateBits) >= LATE_OF_LAST_12) {
    const next = Math.max(0, state.step - drop);
    const changed = next !== state.step;
    state.ceiling = Math.max(0, state.step - 1);
    state.retryAt = nowMs + state.retryMs;
    state.retryMs = Math.min(RETRY_MAX_MS, state.retryMs * 2);
    state.raiseAfter = nowMs + CALM_AFTER_DROP_MS;
    state.changeAfter = nowMs + SETTLE_MS;
    state.step = next;
    state.lateBits = 0;
    state.good = 0;
    return changed;
  }
  if (nowMs >= state.retryAt) {
    state.ceiling = Math.min(state.top, state.ceiling + 1);
    state.retryAt = state.ceiling < state.top ? nowMs + state.retryMs : Infinity;
  }
  if (state.good < GOOD_FRAMES || nowMs < state.raiseAfter || state.step >= state.ceiling) return false;
  state.step++;
  state.good = 0;
  state.changeAfter = nowMs + SETTLE_MS;
  return true;
}

function nearestStep(list: readonly number[], value: number): number {
  let best = 0;
  for (let i = 1; i < list.length; i++) if (Math.abs(list[i] - value) < Math.abs(list[best] - value)) best = i;
  return best;
}

/**
 * Keeps the show smooth in the headset: a smaller picture when frames come late, a sharper one when there is time.
 * Where the browser can't resize the picture during a visit, it softens the edges of the view instead.
 */
export function createXrLivePicture(
  renderer: Pick<THREE.WebGLRenderer, 'xr'>,
  session: XRSession,
  picture: XrShowPicture,
  isSteady: () => boolean,
): XrPacing & { pause(): void } {
  // Softest edges first, so that the first step is the fastest, as in SIZES.
  const edges: readonly number[] = [0.35, 0.2, 0].map(extra => Math.min(1, picture.foveation + extra));
  const resizes = picture.adapts === 'size';
  let live: XrPacingDiagnostics['liveScale'] = resizes ? 'checking' : 'off';
  let pace = resizes
    ? createPaceState(nearestStep(SIZES, picture.start), nearestStep(SIZES, picture.top))
    : createPaceState(edges.length - 1, edges.length - 1);
  let foveation = picture.foveation;
  let scale = picture.framebufferScale;
  let wanted = picture.start;
  let lowest = picture.start;
  let full = 0;
  let checkFrames = 0;
  let lastTime = NaN;
  let steady = false;
  let targetMs = 1000 / 72;
  let frames = 0;
  let late = 0;
  let lateByWork = 0;
  let worst = 0;
  let work = 0;

  const softenEdges = (step: number) => {
    foveation = edges[step];
    renderer.xr.setFoveation(foveation);
  };
  const fallBackToEdges = (reason: 'ignored' | 'missing' | 'error', views?: ArrayLike<XRView>, resetCount = 0) => {
    if (live === 'unsupported') return;
    const wasOn = live === 'on';
    // The browser ignored, lacked, or rejected viewport scaling, so switch to edge softening.
    live = 'unsupported';
    checkFrames = 0;
    if (reason === 'ignored' || reason === 'missing') {
      scale = lowest = wanted = 1;
    } else {
      let resetOk = true;
      const limit = views ? (wasOn ? views.length : Math.min(resetCount, views.length)) : 0;
      for (let i = 0; i < limit; i++) {
        const view = views![i];
        if (typeof view.requestViewportScale === 'function') {
          try {
            view.requestViewportScale(1);
          } catch {
            resetOk = false;
          }
        }
      }
      if (!wasOn) {
        if (resetCount > 0 && !resetOk) {
          scale = wanted;
          lowest = Math.min(lowest, wanted);
        } else {
          scale = lowest = wanted = 1;
        }
      } else if (resetOk) {
        scale = wanted = 1;
      } else {
        wanted = scale;
      }
    }
    pace = createPaceState(picture.start < 1 ? 0 : edges.length - 1, edges.length - 1);
    softenEdges(pace.step);
  };
  const askForSize = (views: ArrayLike<XRView> | undefined): boolean => {
    if (!views || views.length === 0) return false;
    for (let i = 0; i < views.length; i++) {
      if (typeof views[i].requestViewportScale !== 'function') {
        fallBackToEdges('missing', views, 0);
        return false;
      }
    }
    let applied = 0;
    try {
      for (let i = 0; i < views.length; i++) {
        views[i].requestViewportScale!(wanted);
        applied = i + 1;
      }
    } catch {
      fallBackToEdges('error', views, applied);
      return false;
    }
    return true;
  };
  const followSize = (views: ArrayLike<XRView> | undefined, width: number) => {
    if (!width) return;
    if (!full) full = width;
    if (wanted !== scale) {
      // The browser uses the new size from the next frame on.
      if (!askForSize(views)) return;
      scale = wanted;
      if (scale < lowest) lowest = scale;
      checkFrames = live === 'checking' && scale < 1 ? CHECK_FRAMES : 0;
    } else if (checkFrames && views && views.length > 0) {
      if (width <= full * (scale + 0.04)) {
        live = 'on';
        checkFrames = 0;
      } else if (--checkFrames === 0) {
        // The browser ignored the request, so every pixel is being drawn. Soften the edges to win some time back.
        fallBackToEdges('ignored');
      }
    }
  };

  return {
    begin(timeMs, frame, camera) {
      targetMs = 1000 / (session.frameRate || 72);
      const space = frame ? renderer.xr.getReferenceSpace() : null;
      let pose: XRViewerPose | null = null;
      if (frame && space) {
        try {
          pose = frame.getViewerPose(space) ?? null;
        } catch {
          pose = null;
        }
      }
      const hasPose = Boolean(pose && (!('transform' in pose) || pose.transform));
      if (frame && space && !hasPose) {
        // First pose-less frame after a tracking drop must not count as a stall or expire checkFrames.
        lastTime = NaN;
        return;
      }
      const gap = timeMs - lastTime;
      lastTime = timeMs;
      const isLate = gap > targetMs * LATE;
      const busy = work >= targetMs * WORK_SHARE;
      if (gap > 0) {
        frames++;
        if (gap > worst) worst = gap;
        if (isLate) {
          late++;
          if (busy) lateByWork++;
        }
      }
      if (frame && (live === 'checking' || live === 'on')) followSize(pose?.views, camera.cameras[0]?.viewport?.width ?? 0);
      const wasSteady = steady;
      steady = isSteady();
      if (steady && !wasSteady) freshenPace(pace, timeMs);
      // Changing the picture can't help while the page's own work takes the whole frame.
      if (picture.adapts === 'nothing' || !steady || !(gap > 0) || (isLate && busy)) return;
      const resizing = live === 'checking' || live === 'on';
      if (!stepPace(pace, gap, targetMs, timeMs, resizing ? 2 : 1)) return;
      if (resizing) {
        wanted = SIZES[pace.step];
      } else {
        softenEdges(pace.step);
      }
    },
    end(workMs) {
      work += (workMs - work) * 0.1;
    },
    /** The headset was taken off or shows its own menu. That time is not a slow frame. */
    pause() {
      lastTime = NaN;
    },
    diagnostics: () => ({
      targetHz: Math.round(1000 / targetMs), frames, late, lateByWork, worstMs: worst, workMs: work,
      scale, lowestScale: lowest, liveScale: live, foveation,
    }),
  };
}
