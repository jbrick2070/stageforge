import type { SpectacleDroneGroup } from '../../types/spectacleTypes';
import { compileFormationGroup, type CompiledFormation } from './formationPlanner';
import type { FormationWorkerResponse } from './formationWorker';

/**
 * Wave F4 off-main-thread procedural formation compiler (`M5`, `M-R2-2`, lazy). Browsers get ONE persistent dedicated
 * module worker spawned from the literal local URL `./formationWorker.ts` (the only worker form the `FL1` no-TX gate
 * admits), so the planner's per-transition cache lives across edits. Jobs dispatch ONE at a time from a runner queue:
 * queued jobs aborted before dispatch never reach the worker, each job's 10 s timer starts ONLY when dispatched, and an
 * abort/timeout/crash of the active job restarts the worker cleanly without failing other queued groups. `L1`: only a
 * worker that fails BEFORE posting `{ type: 'ready' }` falls back in-thread; a loaded worker that crashes rejects.
 * Node tests (no `Worker` global) compile in-thread. Preview only — never a flight plan.
 */

export const FORMATION_WORKER_TIMEOUT_MS = 10_000;

export interface FormationRunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Transient worker failures (timeout, abort, crash) must NOT be permanently cached by `droneSwarm` (`M-R2-2`). */
export class FormationTransientError extends Error {
  readonly transient = true;
  constructor(message: string, name = 'FormationTransientError') {
    super(message);
    this.name = name;
  }
}

export function isTransientFormationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { transient?: unknown }).transient === true || (error as { name?: unknown }).name === 'AbortError';
}

interface QueuedJob {
  id: number;
  group: SpectacleDroneGroup;
  signal?: AbortSignal;
  timeoutMs: number;
  resolve(value: CompiledFormation): void;
  reject(error: unknown): void;
  onAbort(): void;
  timer: ReturnType<typeof setTimeout> | null;
}

interface WorkerSlot {
  ready: boolean;
  send(message: { id: number; group: SpectacleDroneGroup }): void;
  terminate(): void;
}

let slot: WorkerSlot | null = null;
let active: QueuedJob | null = null;
const queue: QueuedJob[] = [];
/** Set once a worker failed to load: every later compile runs in-thread. */
let inlineOnly = false;
let nextId = 1;

function abortError(): Error {
  return new FormationTransientError('Formation compile was cancelled.', 'AbortError');
}

function runInline(group: SpectacleDroneGroup, signal?: AbortSignal): CompiledFormation {
  if (signal?.aborted) throw abortError();
  return compileFormationGroup(group);
}

function cleanupJob(job: QueuedJob): void {
  if (job.timer !== null) {
    clearTimeout(job.timer);
    job.timer = null;
  }
  job.signal?.removeEventListener('abort', job.onAbort);
}

function failActiveAndRestart(s: WorkerSlot | null, error: Error): void {
  if (s) {
    s.terminate();
    if (slot === s) slot = null;
  }
  const job = active;
  active = null;
  if (job) {
    cleanupJob(job);
    job.reject(error);
  }
  pump();
}

function spawn(): WorkerSlot {
  const worker = new Worker(new URL('./formationWorker.ts', import.meta.url), { type: 'module' });
  const s: WorkerSlot = {
    ready: false,
    send: (message) => worker.postMessage(message),
    terminate: () => worker.terminate(),
  };
  worker.onmessage = (event: MessageEvent<FormationWorkerResponse | { type: 'ready' }>) => {
    const data = event.data;
    if (data && 'type' in data && data.type === 'ready') {
      s.ready = true;
      return;
    }
    const res = data as FormationWorkerResponse;
    if (!active || active.id !== res?.id) return;
    const job = active;
    active = null;
    cleanupJob(job);
    if (res.ok) job.resolve({ trajectory: res.trajectory, report: res.report });
    else job.reject(new Error(res.error));
    pump();
  };
  worker.onerror = (event) => {
    event.preventDefault?.();
    if (s.ready) {
      failActiveAndRestart(s, new FormationTransientError('The formation compile worker crashed.'));
      return;
    }
    // Never loaded (CSP / file:// origin): run the identical compile in-thread from now on.
    inlineOnly = true;
    s.terminate();
    if (slot === s) slot = null;
    const all = active ? [active, ...queue.splice(0)] : queue.splice(0);
    active = null;
    for (const job of all) {
      cleanupJob(job);
      try { job.resolve(runInline(job.group, job.signal)); } catch (error) { job.reject(error); }
    }
  };
  return s;
}

function pump(): void {
  while (!active && queue.length > 0) {
    const job = queue.shift()!;
    if (job.signal?.aborted) {
      cleanupJob(job);
      job.reject(abortError());
      continue;
    }
    if (inlineOnly) {
      cleanupJob(job);
      try { job.resolve(runInline(job.group, job.signal)); } catch (error) { job.reject(error); }
      continue;
    }
    if (!slot) {
      try {
        slot = spawn();
      } catch {
        inlineOnly = true;
        cleanupJob(job);
        try { job.resolve(runInline(job.group, job.signal)); } catch (error) { job.reject(error); }
        continue;
      }
    }
    const s = slot;
    active = job;
    // `M-R2-2`: timer starts ONLY when the worker picks this job up (never while waiting in queue).
    job.timer = setTimeout(() => {
      if (active === job) {
        failActiveAndRestart(s, new FormationTransientError(`Formation compile timed out after ${job.timeoutMs / 1000} s.`));
      }
    }, job.timeoutMs);
    s.send({ id: job.id, group: job.group });
  }
}

/** Test seam: tear down any persistent worker so test fakes start clean. */
export function resetFormationWorkerForTests(): void {
  if (slot) {
    slot.terminate();
    slot = null;
  }
  active = null;
  queue.length = 0;
  inlineOnly = false;
}

/** Compile a procedural drone group off the main thread when possible (identical result to `compileFormationGroup`). */
export async function compileFormationAsync(group: SpectacleDroneGroup, options: FormationRunOptions = {}): Promise<CompiledFormation> {
  if (options.signal?.aborted) throw abortError();
  if (typeof Worker === 'undefined' || inlineOnly) return runInline(group, options.signal);
  const id = nextId++;
  const timeoutMs = Math.max(1, Math.min(FORMATION_WORKER_TIMEOUT_MS, options.timeoutMs ?? FORMATION_WORKER_TIMEOUT_MS));
  return new Promise<CompiledFormation>((resolve, reject) => {
    const job: QueuedJob = {
      id, group, signal: options.signal, timeoutMs, resolve, reject, timer: null,
      onAbort: () => {
        const idx = queue.indexOf(job);
        if (idx >= 0) {
          queue.splice(idx, 1);
          cleanupJob(job);
          reject(abortError());
          return;
        }
        if (active === job) failActiveAndRestart(slot, abortError());
      },
    };
    options.signal?.addEventListener('abort', job.onAbort, { once: true });
    queue.push(job);
    pump();
  });
}
