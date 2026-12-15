import { LoadingManager, type WebGLRenderer } from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { UserGlbDecoderUnavailable } from '../data/userGlb';
import basisSource from './vendor/basis/basis_transcoder.js?raw';
import basisBinary from './vendor/basis/basis_transcoder.wasm?url&inline';

export function createUserGlbBasisLoader(renderer: WebGLRenderer, signal?: AbortSignal) {
  const manager = new LoadingManager();
  // Serve Three's two fixed bootstrap resources from memory. All other URLs
  // come from GLTFLoader's embedded-image object URLs.
  const loader = new KTX2Loader(manager).setWorkerLimit(1).detectSupport(renderer);
  const jsUrl = URL.createObjectURL(new Blob([basisSource], { type: 'text/javascript' }));
  const wasm = Uint8Array.from(atob(basisBinary.slice(basisBinary.indexOf(',') + 1)), c => c.charCodeAt(0));
  const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
  loader.setTranscoderPath('stageforge-basis:');
  manager.setURLModifier(url => {
    if (url === 'stageforge-basis:basis_transcoder.js') return jsUrl;
    if (url === 'stageforge-basis:basis_transcoder.wasm') return wasmUrl;
    if (url.startsWith('blob:')) return url;
    throw new Error('External or data URLs are blocked in custom GLB models.');
  });

  let stopReason: Error | undefined;
  let resolveStopped!: (reason: Error) => void;
  const stopped = new Promise<Error>(resolve => { resolveStopped = resolve; });
  const stop = (reason: Error) => {
    if (stopReason) return;
    stopReason = reason;
    // WorkerPool.dispose terminates workers and drops queued messages without
    // settling their promises. Wake our callers only after terminating the pool.
    loader.workerPool.dispose();
    resolveStopped(reason);
  };
  const abort = () => stop(new DOMException('Basis Universal decoding was cancelled.', 'AbortError'));
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();

  const init = loader.init.bind(loader);
  loader.init = async () => {
    try { await init(); }
    catch (cause) {
      throw new UserGlbDecoderUnavailable('The local Basis Universal decoder could not start.', { cause });
    }
  };

  // A failed WASM bootstrap may never reply. Stop every job in this pool on timeout.
  const post = loader.workerPool.postMessage.bind(loader.workerPool);
  loader.workerPool.postMessage = async (message, transfer) => {
    if (stopReason) throw stopReason;
    const reply = post(message, transfer).catch(cause => {
      throw new UserGlbDecoderUnavailable('The local Basis Universal decoder could not start.', { cause });
    });
    const timer = setTimeout(() => {
      stop(new UserGlbDecoderUnavailable('The Basis Universal worker did not finish transcoding.'));
    }, 30_000);
    try {
      return await Promise.race([
        reply,
        stopped.then(reason => { throw reason; }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  const parse = loader.parse.bind(loader);
  const pending = new Set<Promise<void>>();
  let failure: Error | undefined;
  let closing = false;
  loader.parse = (buffer, onLoad, onError) => {
    if (closing || stopReason) {
      onError?.(stopReason ?? new Error('The Basis Universal loader has closed.'));
      return;
    }
    let resolveJob!: () => void;
    const job = new Promise<void>(resolve => { resolveJob = resolve; });
    pending.add(job);
    const finish = () => {
      pending.delete(job);
      resolveJob();
    };
    const reject = (error: unknown) => {
      if (!failure || error instanceof UserGlbDecoderUnavailable) {
        failure = error instanceof UserGlbDecoderUnavailable ? error :
          new Error('This GLB has unreadable Basis Universal KTX2 texture data.', { cause: error });
      }
      finish();
      onError?.(error);
    };
    try {
      // GLTFLoader calls parse directly for images embedded in a GLB bufferView.
      parse(buffer, texture => {
        finish();
        onLoad?.(texture);
      }, reject);
    } catch (error) {
      reject(error);
    }
  };
  return {
    loader,
    failure: () => failure,
    async dispose() {
      closing = true;
      await Promise.all(pending);
      signal?.removeEventListener('abort', abort);
      if (loader.transcoderPending) loader.dispose();
      URL.revokeObjectURL(jsUrl);
      URL.revokeObjectURL(wasmUrl);
    },
  };
}
