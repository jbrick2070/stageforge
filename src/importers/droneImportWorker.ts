import type { DroneImportOptions, DroneImportResult } from './droneImportCommon';
import { importDroneFiles } from './skybrush/skybrushImport';

/**
 * Wave F4 dedicated module Web Worker for drone show imports (spawned only by `droneImportRunner.ts` as a literal
 * local `new Worker(new URL('./droneImportWorker.ts', import.meta.url), { type: 'module' })`). It receives the
 * selected files' BYTES, runs the bounded Skybrush / CSV importers off the main thread and answers with the import
 * result. No network, no device, no eval, no clocks — preview data only.
 */

export interface DroneImportWorkerRequest {
  files: Array<{ name: string; bytes: Uint8Array }>;
  options?: Omit<DroneImportOptions, 'signal'>;
}

export type DroneImportWorkerResponse = { ok: true; result: DroneImportResult } | { ok: false; error: string; code?: string };

export async function handleDroneImportRequest(data: DroneImportWorkerRequest): Promise<DroneImportWorkerResponse> {
  try {
    const files = (data?.files ?? []).map((f) => ({ name: String(f.name ?? ''), bytes: f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes as ArrayBuffer) }));
    return { ok: true, result: await importDroneFiles(files, data?.options ?? {}) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      code: (error as { code?: unknown } | null)?.code !== undefined ? String((error as { code?: unknown }).code) : undefined,
    };
  }
}

interface WorkerScope {
  onmessage: ((event: { data: DroneImportWorkerRequest }) => void) | null;
  postMessage(message: DroneImportWorkerResponse | { type: 'ready' }): void;
}

const scope = globalThis as unknown as Partial<WorkerScope>;
// Only install the handler inside a worker realm (the module is also imported by Node tests).
if (typeof (globalThis as { importScripts?: unknown }).importScripts === 'function' || (typeof scope.postMessage === 'function' && !('document' in globalThis))) {
  scope.onmessage = (event) => { void handleDroneImportRequest(event.data).then((res) => scope.postMessage!(res)); };
  // `L1` handshake: the runner only falls back in-thread for workers that never got this far.
  scope.postMessage!({ type: 'ready' });
}
