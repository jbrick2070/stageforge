import {
  MAX_HUMAN_GLB_BYTES, MAX_HUMAN_HEIGHT_M, MAX_NEAR_HUMAN_TEXTURE_SIZE, MAX_FAR_HUMAN_TEXTURE_SIZE,
  MAX_NEAR_HUMAN_TRIANGLES, MAX_FAR_HUMAN_TRIANGLES, MIN_HUMAN_HEIGHT_M, type HumanGeometry, type HumanLod,
} from './detailedCrowdModels.ts';

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Detailed human GLB violates the asset contract');
}

export async function humanSha256(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function inspectHumanGlb(bytes: Uint8Array, entry?: HumanGeometry, lod: HumanLod = 'near') {
  check(bytes.byteLength >= 32 && bytes.byteLength <= MAX_HUMAN_GLB_BYTES &&
    (!entry || bytes.byteLength === entry.byteLength));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (offset: number) => view.getUint32(offset, true);
  check(u32(0) === 0x46546c67 && u32(4) === 2 && u32(8) === bytes.byteLength);
  const jsonLength = u32(12);
  const header = 20 + jsonLength;
  check(u32(16) === JSON_CHUNK && jsonLength > 0 && jsonLength % 4 === 0 && header + 8 <= bytes.byteLength);
  check(u32(header + 4) === BIN_CHUNK && u32(header) === bytes.byteLength - header - 8);
  const binary = header + 8;
  const doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, header)));
  const keys = (object: object, allowed: string) =>
    object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).every(key => allowed.split(' ').includes(key));
  const one = (items: unknown) => Array.isArray(items) && items.length === 1;
  const safe = (number: unknown): number is number => typeof number === 'number' && Number.isSafeInteger(number) && number >= 0;
  check(keys(doc, 'asset scene scenes nodes meshes materials textures images samplers accessors bufferViews buffers'));
  check(keys(doc.asset, 'version generator copyright') && doc.asset.version === '2.0' && doc.scene === 0 && one(doc.scenes) && one(doc.nodes) && one(doc.meshes) &&
    one(doc.materials) && one(doc.images) && one(doc.textures) && one(doc.samplers) && one(doc.buffers));
  const [scene] = doc.scenes;
  const [node] = doc.nodes;
  const [mesh] = doc.meshes;
  const [material] = doc.materials;
  const [image] = doc.images;
  const [texture] = doc.textures;
  const [sampler] = doc.samplers;
  const [buffer] = doc.buffers;
  check(keys(scene, 'name nodes') && one(scene.nodes) && scene.nodes[0] === 0 &&
    keys(node, 'name mesh') && node.mesh === 0 && keys(mesh, 'name primitives') && one(mesh.primitives));
  const [primitive] = mesh.primitives;
  check(keys(primitive, 'attributes indices material mode') && (primitive.mode ?? 4) === 4 &&
    primitive.material === 0 && keys(primitive.attributes, 'POSITION NORMAL TEXCOORD_0'));
  check(keys(material, 'name pbrMetallicRoughness doubleSided alphaMode') && (material.alphaMode ?? 'OPAQUE') === 'OPAQUE');
  const pbr = material.pbrMetallicRoughness;
  check(keys(pbr, 'baseColorTexture roughnessFactor metallicFactor') && pbr.metallicFactor === 0 &&
    typeof pbr.roughnessFactor === 'number' && pbr.roughnessFactor >= 0.82 && pbr.roughnessFactor <= 0.90 &&
    keys(pbr.baseColorTexture, 'index') && pbr.baseColorTexture.index === 0);
  check(keys(image, 'name bufferView mimeType') && image.mimeType === 'image/png' &&
    keys(texture, 'source sampler name') && texture.source === 0 && texture.sampler === 0 &&
    keys(sampler, 'name magFilter minFilter wrapS wrapT') && keys(buffer, 'byteLength') &&
    safe(buffer.byteLength) && buffer.byteLength <= u32(header) && u32(header) - buffer.byteLength <= 3);
  check(Array.isArray(doc.accessors) && doc.accessors.length === 4 &&
    Array.isArray(doc.bufferViews) && doc.bufferViews.length === 5);
  const usedViews = new Set<number>();
  const ranges: Array<[number, number]> = [];
  function readView(index: number) {
    check(safe(index) && !usedViews.has(index));
    const item = doc.bufferViews[index];
    check(keys(item, 'buffer byteOffset byteLength target') && item.buffer === 0 &&
      safe(item.byteOffset ?? 0) && safe(item.byteLength) && item.byteLength > 0);
    const start = item.byteOffset ?? 0;
    const end = start + item.byteLength;
    check(end <= buffer.byteLength && ranges.every(([a, b]) => end <= a || start >= b));
    ranges.push([start, end]);
    usedViews.add(index);
    return { start: binary + start, end: binary + end };
  }
  function accessor(index: number, type: string, count: number, components: number, indices = false) {
    check(safe(index));
    const item = doc.accessors[index];
    check(keys(item, 'bufferView componentType count type min max byteOffset') &&
      item.type === type && item.count === count && (item.byteOffset ?? 0) === 0 &&
      (indices ? item.componentType === 5123 || item.componentType === 5125 : item.componentType === 5126));
    const range = readView(item.bufferView);
    const size = item.componentType === 5123 ? 2 : 4;
    check(range.end - range.start === size * count * components);
    return { ...range, size };
  }
  const declared = doc.accessors[primitive.attributes.POSITION];
  const vertices = declared?.count;
  const indexCount = doc.accessors[primitive.indices]?.count;
  check(safe(vertices) && safe(indexCount) && indexCount % 3 === 0 &&
    indexCount >= 3 && indexCount <= (lod === 'far' ? MAX_FAR_HUMAN_TRIANGLES : MAX_NEAR_HUMAN_TRIANGLES) * 3 &&
    vertices >= 3 && vertices <= indexCount &&
    (!entry || (vertices === entry.vertices && indexCount === entry.triangles * 3)));
  const position = accessor(primitive.attributes.POSITION, 'VEC3', vertices, 3);
  const normals = accessor(primitive.attributes.NORMAL, 'VEC3', vertices, 3);
  const uv = accessor(primitive.attributes.TEXCOORD_0, 'VEC2', vertices, 2);
  const indices = accessor(primitive.indices, 'SCALAR', indexCount, 1, true);
  for (let offset = indices.start; offset < indices.end; offset += indices.size) {
    check((indices.size === 2 ? view.getUint16(offset, true) : u32(offset)) < vertices);
  }
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let maxRadius = 0;
  for (let offset = position.start; offset < position.end; offset += 12) {
    const values = [0, 4, 8].map(delta => view.getFloat32(offset + delta, true));
    check(values.every(Number.isFinite));
    values.forEach((value, axis) => {
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    });
    maxRadius = Math.max(maxRadius, Math.hypot(values[0], values[2]));
  }
  for (const { start, end } of [uv, normals]) {
    for (let offset = start; offset < end; offset += 4) check(Number.isFinite(view.getFloat32(offset, true)));
  }
  for (const [bound, measured] of [['min', min], ['max', max]] as const) {
    const values = declared[bound];
    check(Array.isArray(values) && values.length === 3 &&
      values.every((value, axis) => typeof value === 'number' && Math.abs(value - measured[axis]) <= 1e-5) &&
      (!entry || measured.every((value, axis) => Math.abs(value - entry.aabb[bound][axis]) <= 1e-5) &&
        values.every((value, axis) => Math.abs(value - entry.aabb[bound][axis]) <= 1e-5)));
  }
  check(entry ? Math.abs(maxRadius - entry.maxXzRadiusM) <= 1e-5
    : maxRadius >= 0.12 && maxRadius <= 1 && Math.abs(min[1]) <= 0.01 &&
      max[1] - min[1] >= MIN_HUMAN_HEIGHT_M && max[1] <= MAX_HUMAN_HEIGHT_M &&
      max[1] - min[1] <= MAX_HUMAN_HEIGHT_M && min.every((value, axis) => value < max[axis]));
  const imageRange = readView(image.bufferView);
  const imageBytes = bytes.subarray(imageRange.start, imageRange.end);
  check(imageBytes.length >= 45 &&
    view.getUint32(imageRange.start) === 0x89504e47 && view.getUint32(imageRange.start + 4) === 0x0d0a1a0a &&
    view.getUint32(imageRange.start + 8) === 13 && view.getUint32(imageRange.start + 12) === 0x49484452);
  const width = view.getUint32(imageRange.start + 16);
  const height = view.getUint32(imageRange.start + 20);
  check(entry ? width === entry.baseColorSize[0] && height === entry.baseColorSize[1]
    : width > 0 && height === width && width <= (lod === 'far' ? MAX_FAR_HUMAN_TEXTURE_SIZE : MAX_NEAR_HUMAN_TEXTURE_SIZE));
  const geometry: Pick<HumanGeometry, 'byteLength' | 'triangles' | 'vertices' | 'baseColorSize' | 'aabb' | 'maxXzRadiusM'> = {
    byteLength: bytes.byteLength, triangles: indexCount / 3, vertices,
    baseColorSize: [width, height], aabb: { min, max }, maxXzRadiusM: maxRadius,
  };
  return { imageBytes, geometry };
}
