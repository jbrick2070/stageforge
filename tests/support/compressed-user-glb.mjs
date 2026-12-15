import { MeshoptEncoder } from 'meshoptimizer/encoder';

// An original, solid RGB(222, 90, 55) 8×8 PNG encoded by basisu -ktx2 -mipmap.
// The UASTC variant also uses -uastc (with the encoder's default Zstandard).
const ETC1S = 'q0tUWCAyMLsNChoKAAAAAAEAAAAIAAAACAAAAAAAAAAAAAAAAQAAAAQAAAABAAAAsAAAACwAAADcAAAAJAAAAAABAAAAAAAAwQAAAAAAAADEAQAAAAAAAAEAAAAAAAAAAAAAAAAAAADDAQAAAAAAAAEAAAAAAAAAAAAAAAAAAADCAQAAAAAAAAEAAAAAAAAAAAAAAAAAAADBAQAAAAAAAAEAAAAAAAAAAAAAAAAAAAAsAAAAAAAAAAIAKACjAQIAAwMAAAAAAAAAAAAAAAA/AAAAAAAAAAAA/////x8AAABLVFh3cml0ZXIAQmFzaXMgVW5pdmVyc2FsIDEuMTYAAAEAAQArAAAABQAAAC0AAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAABwAQAAAAAAABiA5gSAAAAAACCugMMBAATAAAAAAAAiABgAgAAAAAAAEEG/P///wcAwUQAAAAAAAAS4b9VADABAAAAAACAEAImBAgAAAAAkEwjAEwACAAAAAAgAgEBAQEE';
const UASTC = 'q0tUWCAyMLsNChoKAAAAAAEAAAAIAAAACAAAAAAAAAAAAAAAAQAAAAQAAAACAAAAsAAAACwAAADcAAAAJAAAAAAAAAAAAAAAAAAAAAAAAABLAQAAAAAAABoAAAAAAAAAQAAAAAAAAAAyAQAAAAAAABkAAAAAAAAAEAAAAAAAAAAZAQAAAAAAABkAAAAAAAAAEAAAAAAAAAAAAQAAAAAAABkAAAAAAAAAEAAAAAAAAAAsAAAAAAAAAAIAKACmAQIAAwMAAAAAAAAAAAAAAAB/AAAAAAAAAAAA/////x8AAABLVFh3cml0ZXIAQmFzaXMgVW5pdmVyc2FsIDEuMTYAACi1L/0gEIEAANdb6+Y/6y0BAAAAAAAAAAAotS/9IBCBAADXW+vmP+stAQAAAAAAAAAAKLUv/SAQgQAA11vr5j/rLQEAAAAAAAAAACi1L/0gQI0AAEjXW+vmP+stAQACAM2MIANH';

export async function buildCompressedUserGlb({
  uastc = false,
  invalidIndex = false,
  mutate = () => {},
} = {}) {
  await MeshoptEncoder.ready;
  const positions = new Float32Array([-1, 0, -0.5, 1, 0, -0.5, 0, 2, 0.5]);
  const indices = new Uint16Array([0, 1, invalidIndex ? 3 : 2]);
  const uvs = new Float32Array([0, 0, 1, 0, 0.5, 1]);
  const positionBytes = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(positions.buffer), 3, 12, 'ATTRIBUTES', 0);
  const indexBytes = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(indices.buffer), 3, 2, 'TRIANGLES');
  const uvBytes = Buffer.from(uvs.buffer);
  const textureBytes = Buffer.from(uastc ? UASTC : ETC1S, 'base64');
  const align4 = length => Math.ceil(length / 4) * 4;
  const indexOffset = align4(positionBytes.length);
  const uvOffset = align4(indexOffset + indexBytes.length);
  const textureOffset = uvOffset + uvBytes.length;
  const bin = Buffer.alloc(align4(textureOffset + textureBytes.length));
  bin.set(positionBytes);
  bin.set(indexBytes, indexOffset);
  bin.set(uvBytes, uvOffset);
  bin.set(textureBytes, textureOffset);
  const compressedView = (byteOffset, offset, byteLength, byteStride, mode) => ({
    buffer: 1, byteOffset, byteLength: 3 * byteStride,
    extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: offset, byteLength, byteStride, count: 3, mode } },
  });
  const extensions = ['EXT_meshopt_compression', 'KHR_texture_basisu'];
  const doc = {
    asset: { version: '2.0' },
    extensionsUsed: extensions,
    extensionsRequired: extensions,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }],
    images: [{ bufferView: 3, mimeType: 'image/ktx2' }],
    accessors: [
      // CHUNK contents, rather than accessor metadata, must drive preview bounds.
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0, 0, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    bufferViews: [
      compressedView(0, 0, positionBytes.length, 12, 'ATTRIBUTES'),
      compressedView(36, indexOffset, indexBytes.length, 2, 'TRIANGLES'),
      { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes.length },
      { buffer: 0, byteOffset: textureOffset, byteLength: textureBytes.length },
    ],
    buffers: [{ byteLength: bin.length }, { byteLength: 42, extensions: { EXT_meshopt_compression: { fallback: true } } }],
  };
  mutate(doc, bin);
  const json = Buffer.from(JSON.stringify(doc));
  const jsonLength = align4(json.length);
  const bytes = Buffer.alloc(28 + jsonLength + bin.length, 0x20);
  bytes.writeUInt32LE(0x46546c67, 0);
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(jsonLength, 12);
  bytes.writeUInt32LE(0x4e4f534a, 16);
  bytes.set(json, 20);
  bytes.writeUInt32LE(bin.length, 20 + jsonLength);
  bytes.writeUInt32LE(0x004e4942, 24 + jsonLength);
  bytes.set(bin, 28 + jsonLength);
  return bytes;
}

// Evaluated in the renderer. Observe a successful real Basis worker reply.
export function observeBasisWorker({ holdFirst = false, shortenTimeout = false } = {}) {
  window.basisWorkerResults = [];
  window.basisWorkerEvents = [];
  let held;
  const terminate = Worker.prototype.terminate;
  Worker.prototype.terminate = function () {
    terminate.call(this);
    if (this === held) window.basisWorkerEvents.push('terminated held transcode');
  };
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (data, ...args) {
    if (data.type === 'transcode') {
      if (holdFirst && !held) {
        held = this;
        window.basisWorkerEvents.push('held transcode');
        return;
      }
      window.basisWorkerEvents.push('posted transcode');
      this.addEventListener('message', ({ data: result }) => {
        if (result.type === 'transcode') {
          const { width, height, faces } = result.data;
          window.basisWorkerResults.push([width, height, faces[0].mipmaps.length]);
        }
      }, { once: true });
    }
    return post.call(this, data, ...args);
  };
  if (shortenTimeout) {
    const schedule = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) =>
      schedule(callback, held && delay === 30_000 ? 100 : delay, ...args);
  }
}
