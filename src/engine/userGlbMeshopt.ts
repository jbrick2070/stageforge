import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { ValidatedUserGlb } from '../data/userGlb';

export async function decodeMeshoptViews(bytes: Uint8Array, views: ValidatedUserGlb['meshoptViews']) {
  if (!MeshoptDecoder.supported) throw new Error('Meshopt GLB decoding requires WebAssembly.');
  await MeshoptDecoder.ready;
  const decoded = new Map<number, Uint8Array<ArrayBuffer>>();
  for (const view of views) {
    const input = bytes.subarray(view.start, view.start + view.length);
    const output = new Uint8Array(view.count * view.stride);
    try {
      MeshoptDecoder.decodeGltfBuffer(output, view.count, view.stride, input, view.mode, view.filter);
    } catch {
      throw new Error(`This GLB has unreadable EXT_meshopt_compression data in bufferView ${view.index}.`);
    }
    decoded.set(view.index, output);
  }
  return decoded;
}
