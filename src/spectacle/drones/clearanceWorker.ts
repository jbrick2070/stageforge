import { analyzeTrajectoryClearance, type ClearanceQaReport } from './clearanceQa';
import { decodeSfTrajectory } from './sfTrajectory';

/**
 * Wave F4 dedicated module Web Worker for continuous clearance QA (spawned only by `clearanceRunner.ts` as a literal
 * local `new Worker(new URL('./clearanceWorker.ts', import.meta.url), { type: 'module' })`). It receives trajectory
 * BYTES, decodes them with the bounded `.sf-trajectory` codec and answers with a `ClearanceQaReport`. No network, no
 * device, no clocks — preview QA only, never flight certification.
 */

export interface ClearanceWorkerRequest {
  trajectoryBytes: ArrayBuffer | Uint8Array;
  minClearanceM?: number;
  scale?: number;
  maxPairs?: number;
}

export type ClearanceWorkerResponse = { ok: true; report: ClearanceQaReport } | { ok: false; error: string };

export function handleClearanceRequest(data: ClearanceWorkerRequest): ClearanceWorkerResponse {
  try {
    const raw = data?.trajectoryBytes;
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer);
    const traj = decodeSfTrajectory(bytes);
    return { ok: true, report: analyzeTrajectoryClearance(traj, { minClearanceM: data.minClearanceM, scale: data.scale, maxPairs: data.maxPairs }) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

interface WorkerScope {
  onmessage: ((event: { data: ClearanceWorkerRequest }) => void) | null;
  postMessage(message: ClearanceWorkerResponse | { type: 'ready' }): void;
}

const scope = globalThis as unknown as Partial<WorkerScope>;
// Only install the handler inside a worker realm (the module is also imported by Node tests).
if (typeof (globalThis as { importScripts?: unknown }).importScripts === 'function' || (typeof scope.postMessage === 'function' && !('document' in globalThis))) {
  scope.onmessage = (event) => scope.postMessage!(handleClearanceRequest(event.data));
  // `L1` handshake: the runner only falls back in-thread for workers that never got this far.
  scope.postMessage!({ type: 'ready' });
}
