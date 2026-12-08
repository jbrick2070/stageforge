import type { NativeStage, ShowTimeline, TimelineEvent } from './showFile';
import { resolveTakeFrame, type TransportFrame } from './showClock';
import { makeCueFadeDescriptor } from './cueFade';
import { cloneConcertOptics, DEFAULT_CONCERT_OPTICS } from './concertOptics';
import type { ShowCue, ShowState } from '../types/show';
import { carrySpectacleStartsAcrossTrim } from './spectacleSemantics';

export const MIN_TRIMMED_TAKE_MS = 250;

export interface TrimTakeResult {
  timeline: ShowTimeline;
  base: TransportFrame;
}

export interface TrimShowTakeResult extends TrimTakeResult {
  stage?: NativeStage;
}

function disableConfettiOnLook<T extends Partial<ShowState>>(look: T): T {
  const optics = look.concertOptics;
  if (!optics?.confetti?.enabled) return look;
  const nextOptics = cloneConcertOptics(optics);
  nextOptics.confetti.enabled = false;
  return { ...look, concertOptics: nextOptics };
}

function sanitizeSerializableLook(look: ShowState): ShowState {
  if (look.led.customMediaUrl && look.led.customMediaUrl.startsWith('blob:')) {
    return { ...look, led: { ...look.led, customMediaUrl: null } };
  }
  return look;
}

/**
 * Non-destructively trim a recorded take to `[startMs, endMs]`, rebasing to `t = 0`.
 * Synthesizes a complete serializable Event 0 from `resolveTakeFrame(..., running = true)`,
 * splits straddling cue fades cleanly, and omits any confetti burst that started before `startMs`.
 */
export function trimTake(
  timeline: ShowTimeline,
  requestedStartMs: number,
  requestedEndMs: number,
  base: TransportFrame,
  cues?: readonly ShowCue[],
  /** Spectacle programs (id + duration) so still-running starts carry across the cut (`M8`). */
  programs?: readonly { id: string; durationMs: number }[],
): TrimTakeResult {
  if (!Number.isFinite(requestedStartMs) || !Number.isFinite(requestedEndMs)) {
    throw new Error('Trim boundaries must be finite numbers.');
  }
  const duration = Math.max(0, Math.round(timeline.durationMs));
  const startMs = Math.max(0, Math.min(duration, Math.round(requestedStartMs)));
  const endMs = Math.max(0, Math.min(duration, Math.round(requestedEndMs)));
  if (startMs >= endMs) {
    throw new Error('Trim start must be before trim end.');
  }
  const nextDuration = endMs - startMs;
  if (nextDuration < MIN_TRIMMED_TAKE_MS) {
    throw new Error(`Trimmed take must be at least ${MIN_TRIMMED_TAKE_MS} ms long.`);
  }

  const nextMeta = {
    ...(timeline.frameRate !== undefined ? { frameRate: timeline.frameRate } : {}),
    ...(timeline.timecodeOffsetMs !== undefined ? { timecodeOffsetMs: timeline.timecodeOffsetMs + startMs } : {}),
  };

  if (timeline.events.length === 0) {
    return {
      timeline: { durationMs: nextDuration, events: [], ...nextMeta },
      base,
    };
  }

  const resolved = resolveTakeFrame(timeline, startMs, base, true);
  const straddlingConfetti = Boolean(
    resolved.resolvedConfettiBurst?.active && resolved.resolvedConfettiBurst.activatedAtMs < startMs,
  );

  let startLook = sanitizeSerializableLook(structuredClone(resolved.look as ShowState));
  if (straddlingConfetti) {
    startLook = disableConfettiOnLook(startLook);
  }

  const splitFade = resolved.resolvedCuePreview && resolved.resolvedCuePreview.remainingMs > 0
    ? makeCueFadeDescriptor(
        resolved.resolvedCuePreview.levels,
        resolved.resolvedCuePreview.target,
        resolved.resolvedCuePreview.remainingMs,
      )
    : undefined;

  // Match `resolveCameraPose` precedence (`ev.shot ?? cue.shot`) so cue-bound shots at `<= startMs`
  // are never shadowed by an earlier direct shot or turned into an unwanted sweep at `t = 0` (M1/L3).
  let cueShotById: Map<string, NonNullable<TimelineEvent['shot']>> | undefined;
  if (cues && cues.length > 0) {
    for (const cue of cues) {
      if (cue.shot) {
        if (!cueShotById) cueShotById = new Map();
        cueShotById.set(cue.id, cue.shot);
      }
    }
  }
  let latestShot: { binding: NonNullable<TimelineEvent['shot']>; atMs: number } | undefined;
  // Show v24 (`M8`/`N1`): carry still-running programs (including cue-started ones) onto Event 0 and suppress
  // Event 0 cue re-starts for programs that already stopped or ended before the cut.
  const settledSpectacle = carrySpectacleStartsAcrossTrim(timeline.events, startMs, programs, cues, resolved.cueId);
  for (const raw of timeline.events) {
    if (raw.atMs > startMs) break;
    const binding = raw.shot ?? (raw.cueId ? cueShotById?.get(raw.cueId) : undefined);
    if (binding) {
      latestShot = { binding, atMs: raw.atMs };
    }
  }
  const settledShot: TimelineEvent['shot'] = latestShot
    ? (latestShot.atMs === startMs
        ? { id: latestShot.binding.id, moveMs: latestShot.binding.moveMs, ease: latestShot.binding.ease }
        : { id: latestShot.binding.id, moveMs: 0, ease: 'cut' })
    : undefined;

  const event0: TimelineEvent = {
    atMs: 0,
    look: startLook,
    cueId: resolved.cueId ?? null,
    camera: resolved.camera ?? base.camera,
    volume: resolved.volume ?? base.volume,
    bump: structuredClone(resolved.bump),
    music: structuredClone(resolved.music ?? base.music),
    screen: structuredClone(resolved.screen ?? base.screen),
    ...(splitFade ? { cueFade: splitFade } : {}),
    ...(settledShot ? { shot: settledShot } : {}),
    ...(settledSpectacle ? { spectacle: settledSpectacle } : {}),
  };

  const nextBase: TransportFrame = {
    look: structuredClone(startLook),
    cueId: event0.cueId ?? null,
    camera: event0.camera ?? base.camera,
    volume: event0.volume ?? base.volume,
    bump: structuredClone(resolved.bump),
    music: structuredClone(event0.music ?? base.music),
    screen: structuredClone(event0.screen ?? base.screen),
  };

  const events: TimelineEvent[] = [event0];
  let suppressingPreCutConfetti = straddlingConfetti;

  for (const raw of timeline.events) {
    if (raw.atMs <= startMs) continue;
    if (raw.atMs > endMs) break;
    const copy: TimelineEvent = structuredClone(raw);
    copy.atMs = raw.atMs - startMs;

    if (copy.look) {
      if (copy.look.led?.customMediaUrl && copy.look.led.customMediaUrl.startsWith('blob:')) {
        copy.look = { ...copy.look, led: { ...copy.look.led, customMediaUrl: null } };
      }
      if (suppressingPreCutConfetti && copy.look.concertOptics !== undefined) {
        const enabled = Boolean(copy.look.concertOptics.confetti?.enabled);
        if (!enabled) {
          // Original pre-cut burst ended here; future rising edges are allowed.
          suppressingPreCutConfetti = false;
        } else {
          // Hold pre-cut burst disabled until its original falling edge arrives.
          const optics = cloneConcertOptics(copy.look.concertOptics ?? DEFAULT_CONCERT_OPTICS);
          optics.confetti.enabled = false;
          copy.look = { ...copy.look, concertOptics: optics };
        }
      }
    }

    events.push(copy);
  }

  return {
    timeline: {
      durationMs: nextDuration,
      events,
      ...nextMeta,
    },
    base: nextBase,
  };
}

/**
 * Trim and rebase secondary-wall `stage.screenEvents` atomically alongside a take trim.
 * Prevents `showFile` validation failures when wall cues fall outside the new duration.
 */
export function trimStageScreenEvents(
  stage: NativeStage | undefined,
  startMs: number,
  endMs: number,
): NativeStage | undefined {
  if (!stage || stage.screenEvents.length === 0) return stage;

  const byTarget = new Map<string, NativeStage['screenEvents'][number][]>();
  for (const event of stage.screenEvents) {
    const list = byTarget.get(event.target);
    if (list) list.push(event);
    else byTarget.set(event.target, [event]);
  }

  const trimmed: { event: NativeStage['screenEvents'][number]; order: number }[] = [];
  let seq = 0;

  for (const list of byTarget.values()) {
    const sorted = [...list].sort((a, b) => a.atMs - b.atMs);
    let beforeOrAtStart: NativeStage['screenEvents'][number] | undefined;
    for (const event of sorted) {
      if (event.atMs <= startMs) {
        beforeOrAtStart = event;
      } else {
        break;
      }
    }
    if (beforeOrAtStart) {
      const next = structuredClone(beforeOrAtStart);
      next.atMs = 0;
      if (next.kind === 'video' && next.playing) {
        next.offsetSeconds = Number(((next.offsetSeconds ?? 0) + (startMs - beforeOrAtStart.atMs) / 1000).toFixed(3));
      }
      trimmed.push({ event: next, order: seq++ });
    }
    for (const event of sorted) {
      if (event.atMs <= startMs) continue;
      if (event.atMs > endMs) break;
      const next = structuredClone(event);
      next.atMs = event.atMs - startMs;
      trimmed.push({ event: next, order: seq++ });
    }
  }

  trimmed.sort((a, b) => (a.event.atMs - b.event.atMs) || (a.order - b.order));
  return {
    ...stage,
    screenEvents: trimmed.map(item => item.event),
  };
}

export function trimShowTake(
  timeline: ShowTimeline,
  stage: NativeStage | undefined,
  requestedStartMs: number,
  requestedEndMs: number,
  base: TransportFrame,
  cues?: readonly ShowCue[],
  programs?: readonly { id: string; durationMs: number }[],
): TrimShowTakeResult {
  const duration = Math.max(0, Math.round(timeline.durationMs));
  const startMs = Math.max(0, Math.min(duration, Math.round(requestedStartMs)));
  const endMs = Math.max(0, Math.min(duration, Math.round(requestedEndMs)));
  const result = trimTake(timeline, startMs, endMs, base, cues, programs);
  const nextStage = trimStageScreenEvents(stage, startMs, endMs);
  return {
    ...result,
    ...(nextStage !== undefined ? { stage: nextStage } : {}),
  };
}
