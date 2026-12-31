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
/** The importer checkpoints often (abort stays prompt); the inline fallback hands the event loop a turn every Nth one. */
const INLINE_YIELD_EVERY = 4;

export interface DroneImportRunOptions extends DroneImportOptions {
  timeoutMs?: number;
}

const aborted = () => new DroneImportError('Drone import was cancelled.', 'aborted');
const timedOutErr = (timeoutMs: number) => new DroneImportError(`Drone import timed out after ${timeoutMs / 1000} s.`, 'limit');

/**
 * R7-M8: Single shared deadline context covering BOTH worker startup AND any pre-ready inline fallback, so FL9's
 * hard `<= 10 s` cap is never reset or doubled when a worker fails before `{ type: 'ready' }`.
 */
interface SharedImportDeadline {
  readonly timeoutMs: number;
  readonly ctl: AbortController;
  readonly timeoutPromise: Promise<never>;
  readonly isTimedOut: () => boolean;
  readonly dispose: () => void;
}

function createSharedImportDeadline(options: DroneImportRunOptions): SharedImportDeadline {
  const timeoutMs = Math.max(1, Math.min(DRONE_IMPORT_TIMEOUT_MS, options.timeoutMs ?? DRONE_IMPORT_TIMEOUT_MS));
  const ctl = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onOuterAbort = () => ctl.abort();
  options.signal?.addEventListener('abort', onOuterAbort, { once: true });
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
      reject(timedOutErr(timeoutMs));
    }, timeoutMs);
  });
  // Attach no-op handler so pre-race settlement during async transitions never triggers unhandledRejection.
  timeoutPromise.catch(() => {});
  return {
    timeoutMs,
    ctl,
    timeoutPromise,
    isTimedOut: () => timedOut,
    dispose: () => {
      if (timer !== undefined) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onOuterAbort);
    },
  };
}

async function runInlineWithDeadline(
  files: ReadonlyArray<{ name: string; bytes: Uint8Array }>,
  options: DroneImportRunOptions,
  deadline: SharedImportDeadline,
  workerFallback = false,
): Promise<DroneImportResult> {
  const checkDeadline = () => {
    if (deadline.isTimedOut()) throw timedOutErr(deadline.timeoutMs);
    if (deadline.ctl.signal.aborted) throw aborted();
  };
  checkDeadline();
  const callerYield = options.yieldTurn;
  // Count-based slicing (scheduling only; it never influences the imported bytes and reads no clock).
  let checkpoints = 0;
  const yieldTurn = async () => {
    const checkpoint = ++checkpoints;
    if (workerFallback && checkpoint === 1) {
      // The handoff timer may have run just before the shared deadline became due.
      checkDeadline();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      checkDeadline();
    }
    if (checkpoint % INLINE_YIELD_EVERY !== 0) return;
    if (callerYield) await callerYield();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  };
  try {
    return await Promise.race([
      import('./skybrush/skybrushImport').then(async ({ importDroneFiles }) => {
        checkDeadline();
        if (workerFallback) {
          // Let the original timer fire if worker startup consumed the remaining budget.
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          checkDeadline();
        }
        return importDroneFiles(files, { ...options, signal: deadline.ctl.signal, yieldTurn });
      }),
      deadline.timeoutPromise,
    ]);
  } catch (err) {
    if (deadline.isTimedOut() && err instanceof DroneImportError && err.code === 'aborted') {
      throw timedOutErr(deadline.timeoutMs);
    }
    throw err;
  }
}

/** Import the selected drone show file(s) (`.skyc`, `.skyb`, `.csv`, `.zip`) off the main thread when possible. */
export async function runDroneImportAsync(
  files: ReadonlyArray<{ name: string; bytes: Uint8Array }>, options: DroneImportRunOptions = {},
): Promise<DroneImportResult> {
  if (options.signal?.aborted) throw aborted();
  const deadline = createSharedImportDeadline(options);
  try {
    if (typeof Worker === 'undefined') {
      return await runInlineWithDeadline(files, options, deadline);
    }
    let worker: Worker;
    try {
      worker = new Worker(new URL('./droneImportWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      return await runInlineWithDeadline(files, options, deadline, true);
    }
    // R8-L2: Strip non-cloneable callback/control fields (`signal`, `timeoutMs`, `yieldTurn`) before `postMessage`,
    // and guard `postMessage` so any synchronous error still runs `finish()` and terminates the worker.
    const { signal: _signal, timeoutMs: _timeout, yieldTurn: _yieldTurn, ...plain } = options;
    const workerOutcome = await Promise.race([
      new Promise<{ kind: 'result'; value: DroneImportResult } | { kind: 'fallback' }>((resolve, reject) => {
        let done = false;
        let ready = false;
        const finish = (fn: () => void) => {
          if (done) return;
          done = true;
          deadline.ctl.signal.removeEventListener('abort', onAbort);
          worker.terminate();
          fn();
        };
        const onAbort = () => finish(() => reject(deadline.isTimedOut() ? timedOutErr(deadline.timeoutMs) : aborted()));
        deadline.ctl.signal.addEventListener('abort', onAbort, { once: true });
        worker.onmessage = (event: MessageEvent<DroneImportWorkerResponse | { type: 'ready' }>) => {
          const data = event.data;
          if (data && 'type' in data && data.type === 'ready') { ready = true; return; }
          const res = data as DroneImportWorkerResponse;
          finish(() => {
            if (res && res.ok) resolve({ kind: 'result', value: res.result });
            else reject(new DroneImportError(res && !res.ok ? res.error : 'Drone import failed.', ((res && !res.ok && res.code) || 'format') as DroneImportError['code']));
          });
        };
        worker.onerror = (event) => {
          event.preventDefault?.();
          // Only a worker that never loaded (CSP / file:// origin) falls back in-thread on the SAME remaining deadline.
          finish(() => {
            if (!ready) resolve({ kind: 'fallback' });
            else reject(new DroneImportError('The drone import worker crashed on this file.', 'format'));
          });
        };
        // Structured-cloned (not transferred) so the in-thread fallback can still read the bytes.
        try {
          worker.postMessage({ files: files.map((f) => ({ name: f.name, bytes: f.bytes })), options: plain });
        } catch (err) {
          finish(() => reject(err));
        }
      }),
      deadline.timeoutPromise,
    ]);
    if (workerOutcome.kind === 'result') return workerOutcome.value;
    // Reuse the EXACT same shared deadline (never restarts a fresh 10 s timer!).
    return await runInlineWithDeadline(files, options, deadline, true);
  } finally {
    deadline.dispose();
  }
}
