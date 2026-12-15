import { LoadingManager, type WebGLRenderer } from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import basisSource from './vendor/basis/basis_transcoder.js?raw';
import basisBinary from './vendor/basis/basis_transcoder.wasm?url&inline';

export function createUserGlbBasisLoader(renderer: WebGLRenderer) {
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

  // Three's WorkerPool handles replies, but a failed WASM bootstrap may never
  // send one. Release the import's reservation if the worker stops responding.
  const post = loader.workerPool.postMessage.bind(loader.workerPool);
  loader.workerPool.postMessage = async (message, transfer) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        post(message, transfer),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('The Basis Universal worker did not finish transcoding.')), 30_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  const parse = loader.parse.bind(loader);
  const pending = new Set<Promise<void>>();
  let failed = false;
  let closing = false;
  loader.parse = (buffer, onLoad, onError) => {
    if (closing) {
      onError?.(new Error('The Basis Universal loader has closed.'));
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
      failed = true;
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
    failed: () => failed,
    async dispose() {
      closing = true;
      await Promise.all(pending);
      if (loader.transcoderPending) loader.dispose();
      URL.revokeObjectURL(jsUrl);
      URL.revokeObjectURL(wasmUrl);
    },
  };
}
