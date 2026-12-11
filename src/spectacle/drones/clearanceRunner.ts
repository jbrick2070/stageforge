import { analyzeTrajectoryClearance, type ClearanceQaReport } from './clearanceQa';
import type { ClearanceWorkerResponse } from './clearanceWorker';
import { decodeSfTrajectory, encodeSfTrajectory, type SfTrajectory } from './sfTrajectory';

/**
 * Wave F4 off-main-thread clearance QA runner (lazy). Browsers get a dedicated module worker spawned from the literal
 * local URL `./clearanceWorker.ts` (the only worker form the `FL1` no-TX gate admits) with a 10 s hard timeout and
 * `AbortSignal` support; Node tests (no `Worker` global) and hosts whose CSP refuses workers run the identical pure
 * analysis in-thread. `L1`: only a worker that fails BEFORE posting `{ type: 'ready' }` falls back in-thread; a loaded
 * worker that crashes rejects. Preview QA only — not flight certification.
 */

export const CLEARANCE_WORKER_TIMEOUT_MS = 10_000;

export interface ClearanceRunOptions {
  minClearanceM?: number;
  scale?: number;
  maxPairs?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function abortError(message = 'Clearance QA was cancelled.'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function runInline(input: SfTrajectory | Uint8Array, options: ClearanceRunOptions): ClearanceQaReport {
  if (options.signal?.aborted) throw abortError();
  const traj = input instanceof Uint8Array ? decodeSfTrajectory(input) : input;
  return analyzeTrajectoryClearance(traj, { minClearanceM: options.minClearanceM, scale: options.scale, maxPairs: options.maxPairs });
}

/** Run continuous clearance QA on a trajectory (object or `.sf-trajectory` bytes). */
export async function runClearanceQaAsync(input: SfTrajectory | Uint8Array, options: ClearanceRunOptions = {}): Promise<ClearanceQaReport> {
  if (typeof Worker === 'undefined') return runInline(input, options);
  if (options.signal?.aborted) throw abortError();
  const bytes = input instanceof Uint8Array ? input.slice() : encodeSfTrajectory(input);
  let worker: Worker;
  try {
    worker = new Worker(new URL('./clearanceWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return runInline(bytes, options);
  }
  const timeoutMs = Math.max(1, Math.min(CLEARANCE_WORKER_TIMEOUT_MS, options.timeoutMs ?? CLEARANCE_WORKER_TIMEOUT_MS));
  return new Promise<ClearanceQaReport>((resolve, reject) => {
    let done = false;
    let ready = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      fn();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const timer = setTimeout(() => finish(() => reject(new Error(`Clearance QA timed out after ${timeoutMs / 1000} s.`))), timeoutMs);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<ClearanceWorkerResponse | { type: 'ready' }>) => {
      const data = event.data;
      if (data && 'type' in data && data.type === 'ready') { ready = true; return; }
      const res = data as ClearanceWorkerResponse;
      finish(() => (res && res.ok ? resolve(res.report) : reject(new Error(res && !res.ok ? res.error : 'Clearance QA failed.'))));
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      // Only a worker that never loaded (CSP / file:// origin) falls back to the identical in-thread analysis.
      finish(() => {
        if (ready) { reject(new Error('The clearance QA worker crashed.')); return; }
        try { resolve(runInline(bytes, options)); } catch (error) { reject(error); }
      });
    };
    // Structured-cloned (not transferred) so the in-thread fallback can still read the bytes.
    worker.postMessage({ trajectoryBytes: bytes, minClearanceM: options.minClearanceM, scale: options.scale, maxPairs: options.maxPairs });
  });
}
