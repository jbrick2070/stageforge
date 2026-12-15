import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { UserGlbDecoderUnavailable, type ValidatedUserGlb } from '../data/userGlb';

export async function decodeMeshoptViews(bytes: Uint8Array, views: ValidatedUserGlb['meshoptViews']) {
  if (!MeshoptDecoder.supported) throw new UserGlbDecoderUnavailable('Meshopt GLB decoding requires WebAssembly.');
  try {
    await MeshoptDecoder.ready;
  } catch (cause) {
    throw new UserGlbDecoderUnavailable('The Meshopt decoder could not start.', { cause });
  }
  const decoded = new Map<number, Uint8Array<ArrayBuffer>>();
  for (const view of views) {
    const input = bytes.subarray(view.start, view.start + view.length);
    try {
      const output = new Uint8Array(view.count * view.stride);
      MeshoptDecoder.decodeGltfBuffer(output, view.count, view.stride, input, view.mode, view.filter);
      decoded.set(view.index, output);
    } catch (cause) {
      if (cause instanceof Error && cause.message.startsWith('Malformed buffer data:')) {
        throw new Error(`This GLB has unreadable EXT_meshopt_compression data in bufferView ${view.index}.`, { cause });
      }
      throw new UserGlbDecoderUnavailable('The Meshopt decoder could not finish decoding the GLB.', { cause });
    }
  }
  return decoded;
}
