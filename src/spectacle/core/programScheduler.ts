import type { ShowTimeline } from '../../data/showFile';
import type { ShowCue } from '../../types/show';
import type { SpectacleBinding, SpectacleProgram } from '../../types/spectacleTypes';

/**
 * Wave F pure program scheduler (lazy core, ready for F2 flames/fountains, F3 fireworks and F4 drones).
 *
 * Resolves which spectacle programs are running at an AUTHORITATIVE show time (`frame.showMs`) from the take's
 * timeline-event bindings and the bindings of the cues those events fire. Deterministic and stateless: the same
 * `(showMs, timeline, cues, programs)` always yields the same answer, so live seek/loop/trim and offline export agree.
 *
 * Semantics: events are applied in take order up to and including `showMs`. At each event the fired cue's binding
 * (`event.cueId` → `cue.spectacle`) applies first, then the event's own binding; within a binding `stops` apply before
 * `starts`. A start's `offsetMs` is the seek-in position inside the program, so a program started at `atMs` is at
 * program time `showMs - atMs + offsetMs`. With `programs` supplied, a program ends after its `durationMs` and
 * unknown program ids are ignored; without it, a started program runs until stopped.
 */

export interface ActiveSpectacleProgram {
  programId: string;
  /** Take time the (latest) start was applied. */
  startedAtMs: number;
  /** Current position inside the program (`>= 0`, `< durationMs` when durations are known). */
  programMs: number;
}

export function resolveActivePrograms(
  showMs: number,
  timeline: ShowTimeline | undefined,
  cues: readonly ShowCue[] = [],
  programs?: readonly Pick<SpectacleProgram, 'id' | 'durationMs'>[],
): ActiveSpectacleProgram[] {
  if (!timeline || !Number.isFinite(showMs)) return [];
  const cueBindings = new Map<string, SpectacleBinding>();
  for (const cue of cues) if (cue.spectacle) cueBindings.set(cue.id, cue.spectacle);
  const running = new Map<string, { startedAtMs: number; originMs: number }>();
  const apply = (binding: SpectacleBinding | undefined, atMs: number) => {
    if (!binding) return;
    for (const id of binding.stops ?? []) running.delete(id);
    for (const start of binding.starts ?? []) {
      running.delete(start.programId);
      running.set(start.programId, { startedAtMs: atMs, originMs: atMs - start.offsetMs });
    }
  };
  for (const event of timeline.events) {
    if (event.atMs > showMs) break;
    if (event.cueId) apply(cueBindings.get(event.cueId), event.atMs);
    apply(event.spectacle, event.atMs);
  }
  const durations = programs && new Map(programs.map((program) => [program.id, program.durationMs]));
  const out: ActiveSpectacleProgram[] = [];
  for (const [programId, { startedAtMs, originMs }] of running) {
    const durationMs = durations ? durations.get(programId) : Infinity;
    const programMs = showMs - originMs;
    if (durationMs === undefined || programMs < 0 || programMs >= durationMs) continue;
    out.push({ programId, startedAtMs, programMs });
  }
  return out;
}
