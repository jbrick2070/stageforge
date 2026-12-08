import { type DroneImportOptions, type DroneImportResult, DroneImportError } from './droneImportCommon';
import type { DroneImportWorkerResponse } from './droneImportWorker';

/**
 * Wave F4 off-main-thread drone import runner (lazy). Browsers get a dedicated module worker spawned from the literal
 * local URL `./droneImportWorker.ts` (the only worker form the `FL1` no-TX gate admits) with a 10 s hard timeout and
 * `AbortSignal` support; Node tests (no `Worker` global) and hosts whose CSP refuses workers run the identical pure
 * importer in-thread. `L1`: the worker posts `{ type: 'ready' }` once loaded; only a worker that fails BEFORE that
 * handshake (CSP / unsupported origin) falls back in-thread — a loaded worker that crashes on hostile input rejects,
 * so hostile bytes are never re-run on the main thread without a timeout. Preview data only — nothing is uploaded,
 * armed or flown.
 */

export const DRONE_IMPORT_TIMEOUT_MS = 10_000;

export interface DroneImportRunOptions extends DroneImportOptions {
  timeoutMs?: number;
}

const aborted = () => new DroneImportError('Drone import was cancelled.', 'aborted');

async function runInline(files: ReadonlyArray<{ name: string; bytes: Uint8Array }>, options: DroneImportRunOptions): Promise<DroneImportResult> {
  if (options.signal?.aborted) throw aborted();
  const { importDroneFiles } = await import('./skybrush/skybrushImport');
  return importDroneFiles(files, options);
}

/** Import the selected drone show file(s) (`.skyc`, `.skyb`, `.csv`, `.zip`) off the main thread when possible. */
export async function runDroneImportAsync(
  files: ReadonlyArray<{ name: string; bytes: Uint8Array }>, options: DroneImportRunOptions = {},
): Promise<DroneImportResult> {
  if (typeof Worker === 'undefined') return runInline(files, options);
  if (options.signal?.aborted) throw aborted();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./droneImportWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return runInline(files, options);
  }
  const timeoutMs = Math.max(1, Math.min(DRONE_IMPORT_TIMEOUT_MS, options.timeoutMs ?? DRONE_IMPORT_TIMEOUT_MS));
  const { signal: _signal, timeoutMs: _timeout, ...plain } = options;
  return new Promise<DroneImportResult>((resolve, reject) => {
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
    const onAbort = () => finish(() => reject(aborted()));
    const timer = setTimeout(() => finish(() => reject(new DroneImportError(`Drone import timed out after ${timeoutMs / 1000} s.`, 'limit'))), timeoutMs);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<DroneImportWorkerResponse | { type: 'ready' }>) => {
      const data = event.data;
      if (data && 'type' in data && data.type === 'ready') { ready = true; return; }
      const res = data as DroneImportWorkerResponse;
      finish(() => {
        if (res && res.ok) resolve(res.result);
        else reject(new DroneImportError(res && !res.ok ? res.error : 'Drone import failed.', ((res && !res.ok && res.code) || 'format') as DroneImportError['code']));
      });
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      // Only a worker that never loaded (CSP / file:// origin) falls back to the identical in-thread import.
      finish(() => {
        if (!ready) runInline(files, options).then(resolve, reject);
        else reject(new DroneImportError('The drone import worker crashed on this file.', 'format'));
      });
    };
    // Structured-cloned (not transferred) so the in-thread fallback can still read the bytes.
    worker.postMessage({ files: files.map((f) => ({ name: f.name, bytes: f.bytes })), options: plain });
  });
}
