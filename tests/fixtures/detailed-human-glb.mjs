// SPDX-License-Identifier: MIT
// Minimal indexed geometry and PNG header used to exercise the binary contract.
export function humanFixture(revise = () => {}, triangles = 300, atlasSize = triangles < 1500 ? 256 : 1024) {
  const vertices = 3;
  const aabb = { min: [-0.25, 0, -0.125], max: [0.25, 1.75, 0.125] };
  const indexBytes = triangles * 6;
  const png = 96 + indexBytes;
  const buffer = Buffer.alloc(png + 48);
  const coordinates = [-0.25, 0, -0.125, 0.25, 0, -0.125, 0, 1.75, 0.125];
  coordinates.forEach((value, i) => buffer.writeFloatLE(value, i * 4));
  for (let i = 0; i < triangles * 3; i++) buffer.writeUInt16LE(i % 3, 96 + i * 2);
  buffer.writeUInt32BE(0x89504e47, png);
  buffer.writeUInt32BE(0x0d0a1a0a, png + 4);
  buffer.writeUInt32BE(13, png + 8);
  buffer.write('IHDR', png + 12);
  buffer.writeUInt32BE(atlasSize, png + 16);
  buffer.writeUInt32BE(atlasSize, png + 20);
  const gltf = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, roughnessFactor: 0.86, metallicFactor: 0 } }],
    textures: [{ source: 0, sampler: 0 }], samplers: [{}], images: [{ bufferView: 4, mimeType: 'image/png' }],
    buffers: [{ byteLength: buffer.length }],
    bufferViews: [[0, 36], [36, 36], [72, 24], [96, indexBytes], [png, 48]]
      .map(([byteOffset, byteLength]) => ({ buffer: 0, byteOffset, byteLength })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3', ...aabb },
      { bufferView: 1, componentType: 5126, count: vertices, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vertices, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: triangles * 3, type: 'SCALAR' },
    ],
  };
  revise(gltf, buffer, png);
  const json = JSON.stringify(gltf);
  const payload = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4, ' '));
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + payload.length + buffer.length, 8);
  header.writeUInt32LE(payload.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(buffer.length, 0);
  bin.writeUInt32LE(0x004e4942, 4);
  return {
    bytes: Buffer.concat([header, payload, bin, buffer]),
    measured: { triangles, vertices, aabb, maxXzRadiusM: Math.hypot(0.25, 0.125), byteLength: header.readUInt32LE(8) },
  };
}
