import {
  clampCameraShotMoveMs,
  cloneCameraShotBinding,
  cloneShowCameraShot,
  createCameraPoseScratch,
  isCameraShotEase,
  promoteLocalShotToShowShot,
  type CameraShotBinding,
  type CameraShotEase,
  type ResolvedCameraPose,
  type ShowCameraShot,
} from './cameraShotTypes';
import type { ShowTimeline, TimelineEvent } from './showFile';
import type { ShowCue } from '../types/show';

export { createCameraPoseScratch } from './cameraShotTypes';

export interface CameraTrackEventLike {
  readonly atMs: number;
  readonly cueId?: string | null;
  readonly shot?: CameraShotBinding;
}

export interface CameraTrackCueLike {
  readonly id: string;
  readonly shot?: CameraShotBinding;
}

export interface CameraTrackShowLike {
  readonly cameraShots?: readonly ShowCameraShot[];
  readonly timeline?: { readonly events: readonly CameraTrackEventLike[] };
  readonly cues?: readonly CameraTrackCueLike[];
}

export interface CameraTrackFallbackPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
}

/**
 * Pure easing curve for v23 camera transitions (`cut` | `linear` | `smooth`).
 * `smooth` uses C1-continuous cubic Hermite smoothstep `3t^2 - 2t^3`.
 */
export function easeCameraShotT(rawT: number, ease: CameraShotEase): number {
  if (ease === 'cut') return 1;
  const t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
  if (ease === 'linear') return t;
  return t * t * (3 - 2 * t);
}

function findShotById(shots: readonly ShowCameraShot[], id: string): ShowCameraShot | null {
  for (let i = 0; i < shots.length; i++) {
    if (shots[i].id === id) return shots[i];
  }
  return null;
}

function findCueShotById(cues: readonly CameraTrackCueLike[] | undefined, cueId: string): CameraShotBinding | null {
  if (!cues) return null;
  for (let i = 0; i < cues.length; i++) {
    if (cues[i].id === cueId) return cues[i].shot ?? null;
  }
  return null;
}

function cameraTrackTime(timeMs: number): number {
  return Number.isFinite(timeMs) ? Math.max(0, timeMs) : 0;
}

// Keep the current transition endpoints so forward frames only process newly crossed events.
function createCameraPoseReader() {
  let eventIndex = 0;
  let hasPose = false;
  let fromPosX = 0;
  let fromPosY = 0;
  let fromPosZ = 0;
  let fromTgtX = 0;
  let fromTgtY = 0;
  let fromTgtZ = -1;
  let fromFov = 52;

  let toPosX = 0;
  let toPosY = 0;
  let toPosZ = 0;
  let toTgtX = 0;
  let toTgtY = 0;
  let toTgtZ = -1;
  let toFov = 52;

  let moveStartMs = 0;
  let moveDurationMs = 0;
  let moveEase: CameraShotEase = 'cut';
  let activeShotId: string | null = null;
  let fromShotId: string | null = null;

  return (
    tNow: number, show: CameraTrackShowLike, out: ResolvedCameraPose,
    fallbackPose: CameraTrackFallbackPose | undefined, restart: boolean,
  ): ResolvedCameraPose => {
    if (restart) {
      eventIndex = 0;
      hasPose = false;
    }
    const shots = show.cameraShots;
    const events = show.timeline?.events;
    while (shots?.length && events && eventIndex < events.length) {
      const ev = events[eventIndex];
      if (ev.atMs > tNow) break;
      eventIndex += 1;

      const binding: CameraShotBinding | null = ev.shot
        ?? (typeof ev.cueId === 'string' ? findCueShotById(show.cues, ev.cueId) : null);
      if (!binding) continue;

      const targetShot = findShotById(shots, binding.id);
      if (!targetShot) continue;

      // Evaluate the current pose at `ev.atMs` so overlapping transitions begin seamlessly without snapping.
      if (hasPose) {
        const k = moveDurationMs <= 0 || moveEase === 'cut'
          ? 1
          : easeCameraShotT((ev.atMs - moveStartMs) / moveDurationMs, moveEase);
        fromPosX = fromPosX + (toPosX - fromPosX) * k;
        fromPosY = fromPosY + (toPosY - fromPosY) * k;
        fromPosZ = fromPosZ + (toPosZ - fromPosZ) * k;
        fromTgtX = fromTgtX + (toTgtX - fromTgtX) * k;
        fromTgtY = fromTgtY + (toTgtY - fromTgtY) * k;
        fromTgtZ = fromTgtZ + (toTgtZ - fromTgtZ) * k;
        fromFov = fromFov + (toFov - fromFov) * k;
        fromShotId = activeShotId;
      } else if (fallbackPose && binding.ease !== 'cut' && binding.moveMs > 0) {
        fromPosX = fallbackPose.position[0];
        fromPosY = fallbackPose.position[1];
        fromPosZ = fallbackPose.position[2];
        fromTgtX = fallbackPose.target[0];
        fromTgtY = fallbackPose.target[1];
        fromTgtZ = fallbackPose.target[2];
        fromFov = fallbackPose.fov;
        fromShotId = null;
        hasPose = true;
      } else {
        // First shot with no prior pose cuts directly to the target shot.
        fromPosX = targetShot.position[0];
        fromPosY = targetShot.position[1];
        fromPosZ = targetShot.position[2];
        fromTgtX = targetShot.target[0];
        fromTgtY = targetShot.target[1];
        fromTgtZ = targetShot.target[2];
        fromFov = targetShot.fov;
        fromShotId = targetShot.id;
        hasPose = true;
      }

      toPosX = targetShot.position[0];
      toPosY = targetShot.position[1];
      toPosZ = targetShot.position[2];
      toTgtX = targetShot.target[0];
      toTgtY = targetShot.target[1];
      toTgtZ = targetShot.target[2];
      toFov = targetShot.fov;

      moveStartMs = ev.atMs;
      moveDurationMs = binding.ease === 'cut' ? 0 : clampCameraShotMoveMs(binding.moveMs);
      moveEase = isCameraShotEase(binding.ease) ? binding.ease : 'smooth';
      activeShotId = targetShot.id;
    }

    if (!hasPose || activeShotId === null) {
      out.hasPose = false;
      out.activeShotId = null;
      out.fromShotId = null;
      out.transitionT = 1;
      return out;
    }

    const rawT = moveDurationMs <= 0 || moveEase === 'cut'
      ? 1
      : Math.max(0, Math.min(1, (tNow - moveStartMs) / moveDurationMs));
    const k = easeCameraShotT(rawT, moveEase);

    out.position[0] = fromPosX + (toPosX - fromPosX) * k;
    out.position[1] = fromPosY + (toPosY - fromPosY) * k;
    out.position[2] = fromPosZ + (toPosZ - fromPosZ) * k;
    out.target[0] = fromTgtX + (toTgtX - fromTgtX) * k;
    out.target[1] = fromTgtY + (toTgtY - fromTgtY) * k;
    out.target[2] = fromTgtZ + (toTgtZ - fromTgtZ) * k;
    out.fov = fromFov + (toFov - fromFov) * k;
    out.activeShotId = activeShotId;
    out.fromShotId = rawT >= 1 ? activeShotId : fromShotId;
    out.transitionT = rawT;
    out.hasPose = true;
    return out;
  };
}

// Retain only numeric transition state for callers that already reuse an output scratch.
const cameraPoseReaders = new WeakMap<ResolvedCameraPose, ReturnType<typeof createCameraPoseReader>>();

export function resolveCameraPose(
  timeMs: number,
  show: CameraTrackShowLike,
  out: ResolvedCameraPose = createCameraPoseScratch(),
  fallbackPose?: CameraTrackFallbackPose,
): ResolvedCameraPose {
  let read = cameraPoseReaders.get(out);
  if (!read) {
    read = createCameraPoseReader();
    cameraPoseReaders.set(out, read);
  }
  return read(cameraTrackTime(timeMs), show, out, fallbackPose, true);
}

export function createCameraPoseCursor(show: CameraTrackShowLike, fallbackPose?: CameraTrackFallbackPose) {
  const read = createCameraPoseReader();
  let previousMs = 0;
  const out = createCameraPoseScratch();
  return (timeMs: number): ResolvedCameraPose => {
    const atMs = cameraTrackTime(timeMs);
    const pose = read(atMs, show, out, fallbackPose, atMs < previousMs);
    previousMs = atMs;
    return pose;
  };
}

/** True when the show's timeline actually references at least one valid camera shot (direct or via a cue). */
export function hasAuthoredCameraTrack(show: CameraTrackShowLike): boolean {
  const shots = show.cameraShots;
  const events = show.timeline?.events;
  if (!shots || shots.length === 0 || !events || events.length === 0) return false;
  const cues = show.cues;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.shot && findShotById(shots, ev.shot.id)) return true;
    if (ev.cueId && cues) {
      const cueShot = findCueShotById(cues, ev.cueId);
      if (cueShot && findShotById(shots, cueShot.id)) return true;
    }
  }
  return false;
}

/** Add a perspective shot to the show's `cameraShots[]` (<= 32 cap). */
export function addShowCameraShot(
  shots: readonly ShowCameraShot[],
  input: {
    readonly name?: string;
    readonly position: readonly [number, number, number];
    readonly target: readonly [number, number, number];
    readonly fov: number;
    readonly zoom?: number;
    readonly projection?: 'perspective' | 'orthographic';
  },
) {
  return promoteLocalShotToShowShot(shots, input);
}

/**
 * Remove a show camera shot and prune every dangling cue/timeline reference so the show
 * remains schema-valid under `show-v23` (and drops back to `v1..v22` once empty!).
 */
export function removeShowCameraShot(
  shots: readonly ShowCameraShot[],
  cues: readonly ShowCue[],
  timeline: ShowTimeline | undefined,
  shotId: string,
): {
  readonly shots: ShowCameraShot[];
  readonly cues: ShowCue[];
  readonly timeline: ShowTimeline | undefined;
} {
  const nextShots = shots.filter((s) => s.id !== shotId).map(cloneShowCameraShot);
  const nextCues = cues.map((cue) => {
    if (cue.shot?.id !== shotId) return cue;
    const copy = { ...cue };
    delete copy.shot;
    return copy;
  });
  let nextTimeline = timeline;
  if (timeline && timeline.events.some((ev) => ev.shot?.id === shotId)) {
    const nextEvents: TimelineEvent[] = [];
    for (let i = 0; i < timeline.events.length; i++) {
      const ev = timeline.events[i];
      if (ev.shot?.id !== shotId) {
        nextEvents.push(ev);
        continue;
      }
      const copy = { ...ev };
      delete copy.shot;
      // Preserve schema `minProperties: 2` on non-initial timeline delta events (drop shot-only markers).
      if (i === 0 || Object.keys(copy).length >= 2) {
        nextEvents.push(copy);
      }
    }
    nextTimeline = { ...timeline, events: nextEvents };
  }
  return { shots: nextShots, cues: nextCues, timeline: nextTimeline };
}

/** Bind or unbind a show camera shot on a specific cue without mutating the input array. */
export function bindCueCameraShot(
  cues: readonly ShowCue[],
  cueId: string,
  binding: CameraShotBinding | null,
): ShowCue[] {
  return cues.map((cue) => {
    if (cue.id !== cueId) return cue;
    if (!binding) {
      if (cue.shot === undefined) return cue;
      const copy = { ...cue };
      delete copy.shot;
      return copy;
    }
    return { ...cue, shot: cloneCameraShotBinding(binding) };
  });
}

/**
 * Insert, update, or remove a camera-shot marker at `atMs` in an existing recorded `ShowTimeline`.
 * Preserves nondecreasing `atMs` ordering and `minProperties: 2` on non-initial events.
 */
export function setTimelineCameraShotAt(
  timeline: ShowTimeline,
  atMs: number,
  binding: CameraShotBinding | null,
): ShowTimeline {
  const clampedAt = Math.max(0, Math.min(Math.round(timeline.durationMs), Math.round(atMs)));
  const cleanBinding = binding ? cloneCameraShotBinding(binding) : null;

  // First clear any existing shot markers at `clampedAt` across ALL simultaneous events at that
  // timestamp (M4), dropping non-initial events that become shot-only (`minProperties: 2`).
  const events: TimelineEvent[] = [];
  for (let i = 0; i < timeline.events.length; i++) {
    const ev = timeline.events[i];
    if (ev.atMs !== clampedAt) {
      events.push({ ...ev });
      continue;
    }
    const copy = { ...ev };
    delete copy.shot;
    if (i === 0 || Object.keys(copy).length >= 2) {
      events.push(copy);
    }
  }

  if (!cleanBinding) return { ...timeline, events };
  // A valid timeline requires an initialEvent at index 0; never synthesize an invalid delta at index 0.
  if (events.length === 0) return timeline;

  // Attach to the LAST remaining event at `clampedAt` so no later simultaneous event shadows it.
  let lastAtTimestamp = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].atMs === clampedAt) {
      lastAtTimestamp = i;
      break;
    }
  }
  if (lastAtTimestamp >= 0) {
    events[lastAtTimestamp] = { ...events[lastAtTimestamp], shot: cleanBinding };
    return { ...timeline, events };
  }

  // Insert in chronological order (never preceding initialEvent at index 0).
  const inserted: TimelineEvent = { atMs: clampedAt, shot: cleanBinding };
  let insertAt = events.length;
  for (let i = 1; i < events.length; i++) {
    if (events[i].atMs > clampedAt) {
      insertAt = i;
      break;
    }
  }
  events.splice(insertAt, 0, inserted);
  return { ...timeline, events };
}

/** List all explicit timeline camera-shot markers with their index and timestamp. */
export function listTimelineCameraShots(
  timeline: ShowTimeline | undefined,
): Array<{ readonly eventIndex: number; readonly atMs: number; readonly shot: CameraShotBinding }> {
  if (!timeline) return [];
  const result: Array<{ readonly eventIndex: number; readonly atMs: number; readonly shot: CameraShotBinding }> = [];
  for (let i = 0; i < timeline.events.length; i++) {
    const ev = timeline.events[i];
    if (ev.shot) {
      result.push({ eventIndex: i, atMs: ev.atMs, shot: ev.shot });
    }
  }
  return result;
}
