import type { SpectacleDroneGroup } from '../../types/spectacleTypes';
import { compileFormationGroup, type FormationCompileReport } from './formationPlanner';
import type { SfTrajectory } from './sfTrajectory';

/**
 * Wave F4 dedicated module Web Worker for procedural formation compiles (`M5`; spawned only by `formationRunner.ts` as
 * a literal local `new Worker(new URL('./formationWorker.ts', import.meta.url), { type: 'module' })`). It is
 * PERSISTENT, so `formationPlanner`'s per-transition cache survives between edits; requests are answered in order and
 * matched by `id`. Receives a drone group, answers with the compiled trajectory (structured-cloned typed arrays) and
 * its compile report. No network, no device, no clocks — preview only, never a flight plan.
 */

export interface FormationWorkerRequest {
  id: number;
  group: SpectacleDroneGroup;
}

export type FormationWorkerResponse =
  | { id: number; ok: true; trajectory: SfTrajectory; report: FormationCompileReport }
  | { id: number; ok: false; error: string };

export function handleFormationRequest(data: FormationWorkerRequest): FormationWorkerResponse {
  const id = Number(data?.id) || 0;
  try {
    const { trajectory, report } = compileFormationGroup(data.group);
    return { id, ok: true, trajectory, report };
  } catch (error) {
    return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

interface WorkerScope {
  onmessage: ((event: { data: FormationWorkerRequest }) => void) | null;
  postMessage(message: FormationWorkerResponse | { type: 'ready' }): void;
}

const scope = globalThis as unknown as Partial<WorkerScope>;
// Only install the handler inside a worker realm (the module is also imported by Node tests).
if (typeof (globalThis as { importScripts?: unknown }).importScripts === 'function' || (typeof scope.postMessage === 'function' && !('document' in globalThis))) {
  scope.onmessage = (event) => scope.postMessage!(handleFormationRequest(event.data));
  // `L1` handshake: the runner only falls back in-thread for workers that never got this far.
  scope.postMessage!({ type: 'ready' });
}
