export type ModelSourceUnit = 'm' | 'cm' | 'mm' | 'in' | 'ft';

export const MODEL_SOURCE_UNITS: readonly ModelSourceUnit[] = ['m', 'cm', 'mm', 'in', 'ft'];

export const MODEL_UNIT_SCALE: Readonly<Record<ModelSourceUnit, number>> = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  in: 0.0254,
  ft: 0.3048,
};

export interface ModelBounds {
  min: [number, number, number];
  max: [number, number, number];
}

export const MAX_USER_GLB_BYTES = 15 * 1024 * 1024; // 15 MiB per model
export const MAX_USER_GLB_TRIANGLES = 150_000;
export const MAX_TOTAL_USER_GLB_TRIANGLES = 400_000;
export const MAX_TOTAL_USER_GLB_TEXTURE_BYTES = 64 * 1024 * 1024; // 64 MiB decoded RGBA across scene
export const MAX_USER_GLB_TEXTURE_DIM = 2048;
export const MAX_USER_GLB_MESHES = 256;
export const MAX_USER_GLB_PRIMITIVES = 512;
export const MAX_USER_GLB_MATERIALS = 128;
export const MAX_USER_GLB_NODES = 1024;
export const MAX_USER_GLB_JSON_BYTES = 4 * 1024 * 1024;

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const ALLOWED_GLTF_EXTENSIONS = new Set<string>([
  'KHR_materials_unlit',
  'KHR_texture_transform',
  'EXT_texture_webp',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_clearcoat',
  'KHR_materials_sheen',
  'KHR_materials_pbrSpecularGlossiness',
]);

const COMPONENT_BYTES: Readonly<Record<number, number>> = {
  5120: 1, // BYTE
  5121: 1, // UNSIGNED_BYTE
  5122: 2, // SHORT
  5123: 2, // UNSIGNED_SHORT
  5125: 4, // UNSIGNED_INT
  5126: 4, // FLOAT
};

const TYPE_COMPONENTS: Readonly<Record<string, number>> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

export interface ValidatedUserGlb {
  bytes: number;
  triangles: number;
  meshes: number;
  primitives: number;
  materials: number;
  nodes: number;
  textureCount: number;
  decodedTextureBytes: number;
  /** Axis-aligned bounds in source units (unscaled by sourceUnit). */
  rawBounds: ModelBounds;
  /** Axis-aligned bounds in metres after applying `sourceUnit`. */
  bounds: ModelBounds;
}

interface GltfBuffer { byteLength?: number; uri?: unknown }
interface GltfBufferView { buffer?: number; byteOffset?: number; byteLength?: number; byteStride?: number }
interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType?: number;
  count?: number;
  type?: string;
  min?: unknown;
  max?: unknown;
  sparse?: unknown;
}
interface GltfImage { uri?: unknown; bufferView?: number; mimeType?: string }
interface GltfPrimitive { attributes?: Record<string, number>; indices?: number; mode?: number; extensions?: Record<string, unknown> }
interface GltfMesh { primitives?: GltfPrimitive[] }
interface GltfNode {
  mesh?: number;
  children?: number[];
  skin?: unknown;
  extensions?: Record<string, unknown>;
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface GltfScene { nodes?: number[] }
interface GltfDocument {
  asset?: { version?: unknown };
  extensions?: Record<string, unknown>;
  extensionsRequired?: unknown;
  extensionsUsed?: unknown;
  buffers?: GltfBuffer[];
  bufferViews?: GltfBufferView[];
  accessors?: GltfAccessor[];
  images?: GltfImage[];
  materials?: unknown[];
  meshes?: GltfMesh[];
  nodes?: GltfNode[];
  scenes?: GltfScene[];
  scene?: number;
  skins?: unknown[];
  animations?: unknown[];
}

type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

function identityMat4(): Mat4 {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
}

function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16) as Mat4;
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function trsMat4(node: GltfNode): Mat4 {
  if (Array.isArray(node.matrix) && node.matrix.length === 16 && node.matrix.every(Number.isFinite)) {
    return node.matrix as Mat4;
  }
  const t = Array.isArray(node.translation) && node.translation.length === 3 ? node.translation : [0, 0, 0];
  const r = Array.isArray(node.rotation) && node.rotation.length === 4 ? node.rotation : [0, 0, 0, 1];
  const s = Array.isArray(node.scale) && node.scale.length === 3 ? node.scale : [1, 1, 1];
  const [tx, ty, tz] = t.map(v => (Number.isFinite(v) ? v : 0));
  const [qx, qy, qz, qw] = r.map((v, i) => (Number.isFinite(v) ? v : i === 3 ? 1 : 0));
  const [sx, sy, sz] = s.map(v => (Number.isFinite(v) ? v : 1));
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function transformPoint(m: Mat4, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

/** Scale raw GLB bounds by `sourceUnit` into metres. */
export function scaleBoundsByUnit(raw: ModelBounds, unit: ModelSourceUnit): ModelBounds {
  const factor = MODEL_UNIT_SCALE[unit];
  return {
    min: [round4(raw.min[0] * factor), round4(raw.min[1] * factor), round4(raw.min[2] * factor)],
    max: [round4(raw.max[0] * factor), round4(raw.max[1] * factor), round4(raw.max[2] * factor)],
  };
}

const ALLOWED_IMAGE_MIMES = new Set<string>(['image/png', 'image/jpeg', 'image/webp']);

/** Inspect PNG / JPEG / WebP binary header dimensions and format to verify MIME & decoded RGBA size. */
function inspectImageHeader(slice: Uint8Array): { mime: 'image/png' | 'image/jpeg' | 'image/webp'; width: number; height: number } | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR at offset 16 (4-byte BE width, 4-byte BE height)
  if (slice.byteLength >= 24 && slice[0] === 0x89 && slice[1] === 0x50 && slice[2] === 0x4e && slice[3] === 0x47
    && slice[4] === 0x0d && slice[5] === 0x0a && slice[6] === 0x1a && slice[7] === 0x0a) {
    const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    return { mime: 'image/png', width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  // JPEG: FF D8 ... SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (slice.byteLength >= 4 && slice[0] === 0xff && slice[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < slice.byteLength) {
      if (slice[offset] !== 0xff) break;
      const marker = slice[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break;
      const len = (slice[offset] << 8) | slice[offset + 1];
      if (len < 2 || offset + len > slice.byteLength) break;
      const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
        || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isSof && len >= 7) {
        const height = (slice[offset + 3] << 8) | slice[offset + 4];
        const width = (slice[offset + 5] << 8) | slice[offset + 6];
        return { mime: 'image/jpeg', width, height };
      }
      offset += len;
    }
  }
  // WebP: RIFF....WEBP
  if (slice.byteLength >= 30 && slice[0] === 0x52 && slice[1] === 0x49 && slice[2] === 0x46 && slice[3] === 0x46
    && slice[8] === 0x57 && slice[9] === 0x45 && slice[10] === 0x42 && slice[11] === 0x50) {
    const chunk = String.fromCharCode(slice[12], slice[13], slice[14], slice[15]);
    const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    if (chunk === 'VP8X' && slice.byteLength >= 30) {
      const w = 1 + (slice[24] | (slice[25] << 8) | (slice[26] << 16));
      const h = 1 + (slice[27] | (slice[28] << 8) | (slice[29] << 16));
      return { mime: 'image/webp', width: w, height: h };
    }
    if (chunk === 'VP8 ' && slice.byteLength >= 30) {
      return { mime: 'image/webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (chunk === 'VP8L' && slice.byteLength >= 25) {
      const bits = view.getUint32(21, true);
      return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

function readPositionBounds(
  accessor: GltfAccessor,
  bufferViews: readonly GltfBufferView[],
  binBytes: Uint8Array | null,
): ModelBounds | null {
  // Prefer scanning validated binary float32 VEC3 vertices over untrusted declared accessor min/max.
  if (binBytes && accessor.bufferView !== undefined && accessor.componentType === 5126 && accessor.type === 'VEC3') {
    const bv = bufferViews[accessor.bufferView];
    if (!bv) return null;
    const bvOffset = bv.byteOffset ?? 0;
    const bvLen = bv.byteLength ?? 0;
    const accOffset = accessor.byteOffset ?? 0;
    const stride = bv.byteStride ?? 12;
    const start = bvOffset + accOffset;
    const count = accessor.count ?? 0;
    const lastVertexEndInView = count > 0 ? accOffset + (count - 1) * stride + 12 : 0;
    if (count <= 0 || stride < 12 || lastVertexEndInView > bvLen || start + (count - 1) * stride + 12 > binBytes.byteLength) {
      // Do not fall back to author-controlled accessor min/max when the float32 binary range is invalid.
      return null;
    }
    const view = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
      const off = start + i * stride;
      const x = view.getFloat32(off, true);
      const y = view.getFloat32(off + 4, true);
      const z = view.getFloat32(off + 8, true);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        throw new Error('This GLB contains non-finite vertex coordinates.');
      }
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  }
  // Fallback to declared accessor min/max only when binary float32 vertex positions are unavailable.
  if (Array.isArray(accessor.min) && accessor.min.length === 3 && accessor.min.every(Number.isFinite)
    && Array.isArray(accessor.max) && accessor.max.length === 3 && accessor.max.every(Number.isFinite)
    && accessor.min[0] <= accessor.max[0] && accessor.min[1] <= accessor.max[1] && accessor.min[2] <= accessor.max[2]) {
    return {
      min: [accessor.min[0] as number, accessor.min[1] as number, accessor.min[2] as number],
      max: [accessor.max[0] as number, accessor.max[1] as number, accessor.max[2] as number],
    };
  }
  return null;
}

function primitiveTriangles(prim: GltfPrimitive, accessors: readonly GltfAccessor[]): number {
  const mode = prim.mode ?? 4;
  if (mode < 4 || mode > 6) return 0; // Points / lines have 0 triangles.
  let vertexCount = 0;
  if (prim.indices !== undefined) {
    vertexCount = accessors[prim.indices]?.count ?? 0;
  } else if (prim.attributes && typeof prim.attributes.POSITION === 'number') {
    vertexCount = accessors[prim.attributes.POSITION]?.count ?? 0;
  }
  if (mode === 4) return Math.floor(vertexCount / 3);
  return Math.max(0, vertexCount - 2);
}

/**
 * Inspect and validate an untrusted GLB binary BEFORE passing bytes to `GLTFLoader.parse`.
 * Throws a clear user-facing Error on malformed headers, unsupported extensions, external/data URIs,
 * node cycles, sparse accessors, skins, or geometry/texture/size budgets.
 */
export function validateUserGlb(
  input: Uint8Array | ArrayBuffer,
  sourceUnit: ModelSourceUnit = 'm',
): ValidatedUserGlb {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 20) {
    throw new Error('This file is not a valid binary glTF (.glb) model.');
  }
  if (bytes.byteLength > MAX_USER_GLB_BYTES) {
    throw new Error(`This GLB exceeds the ${MAX_USER_GLB_BYTES / (1024 * 1024)} MiB per-model limit.`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  if (magic !== GLB_MAGIC || version !== GLB_VERSION) {
    throw new Error('Choose a valid glTF 2.0 binary (.glb) file.');
  }
  if (declaredLength !== bytes.byteLength) {
    throw new Error('This GLB header length does not match the file size (truncated or corrupt file).');
  }

  // Chunk 0 must be JSON.
  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== CHUNK_JSON || jsonLen === 0 || jsonLen > MAX_USER_GLB_JSON_BYTES || 20 + jsonLen > bytes.byteLength) {
    throw new Error('This GLB has an invalid or truncated JSON chunk.');
  }

  let doc: GltfDocument;
  try {
    const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLen));
    doc = JSON.parse(jsonText) as GltfDocument;
  } catch {
    throw new Error('This GLB contains unreadable JSON metadata.');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('This GLB metadata root must be a JSON object.');
  }
  if (typeof doc.asset?.version !== 'string' || !doc.asset.version.startsWith('2.')) {
    throw new Error('Only glTF 2.0 (.glb) models are supported.');
  }

  // Walk remaining chunks cleanly to locate the optional BIN chunk and verify chunk framing.
  let offset = 20 + jsonLen;
  let binBytes: Uint8Array | null = null;
  while (offset < bytes.byteLength) {
    if (offset + 8 > bytes.byteLength) {
      throw new Error('This GLB contains a truncated trailing chunk header.');
    }
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd > bytes.byteLength) {
      throw new Error('This GLB contains a truncated binary chunk.');
    }
    if (chunkType === CHUNK_BIN) {
      if (binBytes) throw new Error('This GLB contains multiple BIN chunks.');
      binBytes = bytes.subarray(dataStart, dataEnd);
    }
    offset = dataEnd;
  }

  // Strictly allowlist extensions everywhere GLTFLoader can activate a plugin (root, required, used, primitive, node).
  // This blocks compression codecs (Draco/KTX2/meshopt), EXT_mesh_gpu_instancing (triangle budget bypass),
  // KHR_lights_punctual, transmission render targets, and any unreviewed plugin.
  if (doc.extensionsRequired !== undefined) {
    if (!Array.isArray(doc.extensionsRequired)) {
      throw new Error('This GLB has an invalid extensionsRequired field.');
    }
    for (const ext of doc.extensionsRequired) {
      if (typeof ext !== 'string' || !ALLOWED_GLTF_EXTENSIONS.has(ext)) {
        throw new Error(`Unsupported glTF extension "${String(ext)}". Export an uncompressed standard glTF 2.0 (.glb) without Draco, KTX2, meshopt, or GPU instancing.`);
      }
    }
  }
  if (doc.extensionsUsed !== undefined) {
    if (!Array.isArray(doc.extensionsUsed)) {
      throw new Error('This GLB has an invalid extensionsUsed field.');
    }
    for (const ext of doc.extensionsUsed) {
      if (typeof ext !== 'string' || !ALLOWED_GLTF_EXTENSIONS.has(ext)) {
        throw new Error(`Unsupported glTF extension "${String(ext)}". Export an uncompressed standard glTF 2.0 (.glb) without Draco, KTX2, meshopt, lights, or GPU instancing.`);
      }
    }
  }
  if (doc.extensions && typeof doc.extensions === 'object') {
    for (const ext of Object.keys(doc.extensions)) {
      if (!ALLOWED_GLTF_EXTENSIONS.has(ext)) {
        throw new Error(`Unsupported glTF root extension "${ext}". Export a static uncompressed glTF 2.0 (.glb).`);
      }
    }
  }
  // Recursively allowlist-check EVERY `.extensions` dictionary across the entire glTF JSON tree
  // (materials, textures, textureInfo, primitives, nodes, meshes, images, samplers, buffers, etc.),
  // skipping user `extras`, because GLTFLoader reads material/texture extensions directly even when
  // omitted from `extensionsUsed`.
  const validateExtensionsDeep = (value: unknown, path: string, depth: number): void => {
    if (depth > 32 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        validateExtensionsDeep(value[i], `${path}[${i}]`, depth + 1);
      }
      return;
    }
    const record = value as Record<string, unknown>;
    if (record.extensions !== undefined) {
      if (!record.extensions || typeof record.extensions !== 'object' || Array.isArray(record.extensions)) {
        throw new Error(`This GLB has an invalid extensions object at ${path}.`);
      }
      for (const ext of Object.keys(record.extensions as Record<string, unknown>)) {
        if (!ALLOWED_GLTF_EXTENSIONS.has(ext)) {
          throw new Error(`Unsupported glTF extension "${ext}" at ${path}. Export a static standard PBR glTF 2.0 (.glb).`);
        }
      }
    }
    for (const [k, v] of Object.entries(record)) {
      if (k === 'extras' || k === 'extensions') continue;
      if (v && typeof v === 'object') {
        validateExtensionsDeep(v, path ? `${path}.${k}` : k, depth + 1);
      }
    }
  };
  validateExtensionsDeep(doc, 'root', 0);

  // Reject skins and animations (static stage prop models only).
  if (Array.isArray(doc.skins) && doc.skins.length > 0) {
    throw new Error('Skinned/rigged glTF models are not supported. Export a static mesh GLB.');
  }
  if (Array.isArray(doc.animations) && doc.animations.length > 0) {
    throw new Error('Animated glTF models are not supported. Export a static mesh GLB.');
  }
  if (Array.isArray(doc.scenes) && doc.scenes.length > 1) {
    throw new Error('Multi-scene glTF models are not supported. Export a single-scene GLB.');
  }

  // Reject external AND data: URIs (Electron CSP blocks external & data: fetches).
  const buffers = Array.isArray(doc.buffers) ? doc.buffers : [];
  if (buffers.length > 1) {
    throw new Error('Only single-buffer self-contained GLB files are supported.');
  }
  for (const buf of buffers) {
    if (buf?.uri !== undefined) {
      throw new Error('GLB files with external or data: buffer URIs are not allowed. Embed binary data in the GLB BIN chunk.');
    }
    const declaredBin = buf?.byteLength ?? 0;
    if (!Number.isSafeInteger(declaredBin) || declaredBin < 0 || (binBytes && declaredBin > binBytes.byteLength) || (!binBytes && declaredBin > 0)) {
      throw new Error('This GLB buffer length exceeds the embedded BIN chunk.');
    }
  }
  const binLength = binBytes?.byteLength ?? 0;

  // Validate bufferViews bounds and byteStride strictly.
  const bufferViews = Array.isArray(doc.bufferViews) ? doc.bufferViews : [];
  for (let i = 0; i < bufferViews.length; i++) {
    const bv = bufferViews[i];
    const bufIdx = bv?.buffer;
    const bvOff = bv?.byteOffset ?? 0;
    const bvLen = bv?.byteLength ?? -1;
    if (bufIdx !== 0 || !Number.isSafeInteger(bvOff) || !Number.isSafeInteger(bvLen)
      || bvOff < 0 || bvLen < 0 || bvOff + bvLen > binLength) {
      throw new Error(`This GLB has an out-of-range bufferView (${i}).`);
    }
    if (bv.byteStride !== undefined) {
      if (typeof bv.byteStride !== 'number' || !Number.isSafeInteger(bv.byteStride)
        || bv.byteStride < 4 || bv.byteStride > 252 || bv.byteStride % 4 !== 0) {
        throw new Error(`This GLB has an invalid bufferView byteStride (${i}).`);
      }
    }
  }

  // Validate accessors: reject sparse, bufferView-less allocation bombs, and out-of-range views.
  const accessors = Array.isArray(doc.accessors) ? doc.accessors : [];
  let totalAccessorBytes = 0;
  for (let i = 0; i < accessors.length; i++) {
    const acc = accessors[i];
    if (acc?.sparse !== undefined) {
      throw new Error('Sparse glTF accessors are not supported.');
    }
    const compSize = acc?.componentType !== undefined ? COMPONENT_BYTES[acc.componentType] : undefined;
    const elemCount = acc?.type !== undefined ? TYPE_COMPONENTS[acc.type] : undefined;
    const count = acc?.count;
    if (!compSize || !elemCount || !Number.isSafeInteger(count) || count! <= 0) {
      throw new Error(`This GLB has an invalid accessor (${i}).`);
    }
    if (acc.bufferView === undefined || !Number.isSafeInteger(acc.bufferView)
      || acc.bufferView < 0 || acc.bufferView >= bufferViews.length) {
      throw new Error(`This GLB accessor (${i}) must reference a valid embedded bufferView.`);
    }
    const bv = bufferViews[acc.bufferView];
    const accOff = acc.byteOffset ?? 0;
    const elemBytes = compSize * elemCount;
    const stride = bv.byteStride ?? elemBytes;
    if (!Number.isSafeInteger(accOff) || accOff < 0 || stride < elemBytes
      || accOff + (count! - 1) * stride + elemBytes > (bv.byteLength ?? 0)) {
      throw new Error(`This GLB accessor (${i}) exceeds its bufferView.`);
    }
    totalAccessorBytes += count! * elemBytes;
    if (totalAccessorBytes > MAX_USER_GLB_BYTES * 2) {
      throw new Error('This GLB exceeds the maximum decoded geometry buffer budget.');
    }
  }

  // Validate images: reject ALL URIs (external or data:), allowlist PNG/JPEG/WebP, reject oversize texture bombs.
  const images = Array.isArray(doc.images) ? doc.images : [];
  let decodedTextureBytes = 0;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (!img || typeof img !== 'object') {
      throw new Error(`This GLB has an invalid image entry (${i}).`);
    }
    if (img.uri !== undefined) {
      throw new Error('GLB files with external or data: image URIs are not allowed. Embed textures in the GLB binary chunk.');
    }
    if (img.mimeType !== undefined && (typeof img.mimeType !== 'string' || !ALLOWED_IMAGE_MIMES.has(img.mimeType))) {
      throw new Error(`Unsupported GLB texture format "${String(img.mimeType)}". Use embedded PNG, JPEG, or WebP textures.`);
    }
    if (img.bufferView === undefined || !Number.isSafeInteger(img.bufferView)
      || img.bufferView < 0 || img.bufferView >= bufferViews.length) {
      throw new Error(`This GLB image (${i}) has an invalid bufferView.`);
    }
    if (!binBytes) {
      throw new Error(`This GLB image (${i}) references missing binary data.`);
    }
    const bv = bufferViews[img.bufferView];
    const slice = binBytes.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + (bv.byteLength ?? 0));
    const header = inspectImageHeader(slice);
    if (!header || header.width <= 0 || header.height <= 0) {
      throw new Error(`This GLB image (${i}) is not a readable PNG, JPEG, or WebP texture.`);
    }
    if (img.mimeType !== undefined && img.mimeType !== header.mime) {
      throw new Error(`This GLB image (${i}) MIME type (${img.mimeType}) does not match its embedded ${header.mime} data.`);
    }
    if (header.width > MAX_USER_GLB_TEXTURE_DIM || header.height > MAX_USER_GLB_TEXTURE_DIM) {
      throw new Error(
        `This GLB image (${i}) is ${header.width}×${header.height}px (maximum texture dimension is ${MAX_USER_GLB_TEXTURE_DIM}×${MAX_USER_GLB_TEXTURE_DIM}px).`,
      );
    }
    // Include ~34% mipmap overhead in decoded GPU texture memory budget.
    decodedTextureBytes += Math.ceil(header.width * header.height * 4 * 1.34);
    if (decodedTextureBytes > MAX_TOTAL_USER_GLB_TEXTURE_BYTES) {
      throw new Error(`This GLB exceeds the ${MAX_TOTAL_USER_GLB_TEXTURE_BYTES / (1024 * 1024)} MiB decoded texture memory budget.`);
    }
  }

  // Check mesh, material, primitive and node count caps.
  const meshes = Array.isArray(doc.meshes) ? doc.meshes : [];
  const materials = Array.isArray(doc.materials) ? doc.materials : [];
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  if (meshes.length === 0) {
    throw new Error('This GLB contains no meshes.');
  }
  if (meshes.length > MAX_USER_GLB_MESHES) {
    throw new Error(`This GLB has ${meshes.length} meshes (maximum is ${MAX_USER_GLB_MESHES}).`);
  }
  if (materials.length > MAX_USER_GLB_MATERIALS) {
    throw new Error(`This GLB has ${materials.length} materials (maximum is ${MAX_USER_GLB_MATERIALS}).`);
  }
  if (nodes.length > MAX_USER_GLB_NODES) {
    throw new Error(`This GLB has ${nodes.length} nodes (maximum is ${MAX_USER_GLB_NODES}).`);
  }

  let totalPrimitives = 0;
  const meshTriangles = new Array<number>(meshes.length).fill(0);
  const meshBounds: Array<ModelBounds | null> = new Array(meshes.length).fill(null);

  const positionBoundsCache = new Map<number, ModelBounds | null>();
  for (let mi = 0; mi < meshes.length; mi++) {
    const prims = Array.isArray(meshes[mi]?.primitives) ? meshes[mi].primitives! : [];
    totalPrimitives += prims.length;
    if (totalPrimitives > MAX_USER_GLB_PRIMITIVES) {
      throw new Error(`This GLB exceeds the ${MAX_USER_GLB_PRIMITIVES} mesh-primitive cap.`);
    }
    let mMinX = Infinity, mMinY = Infinity, mMinZ = Infinity;
    let mMaxX = -Infinity, mMaxY = -Infinity, mMaxZ = -Infinity;
    for (const prim of prims) {
      if (!prim || typeof prim !== 'object') {
        throw new Error('This GLB mesh contains an invalid primitive entry.');
      }
      if (prim.extensions && typeof prim.extensions === 'object') {
        for (const ext of Object.keys(prim.extensions)) {
          if (!ALLOWED_GLTF_EXTENSIONS.has(ext)) {
            throw new Error(`Unsupported primitive extension "${ext}" in GLB.`);
          }
        }
      }
      if (prim.indices !== undefined && (!Number.isSafeInteger(prim.indices) || prim.indices < 0 || prim.indices >= accessors.length)) {
        throw new Error('This GLB primitive references an invalid index accessor.');
      }
      const posIdx = prim.attributes?.POSITION;
      let posCount: number | undefined;
      if (posIdx !== undefined) {
        if (!Number.isSafeInteger(posIdx) || posIdx < 0 || posIdx >= accessors.length) {
          throw new Error('This GLB primitive references an invalid POSITION accessor.');
        }
        posCount = accessors[posIdx].count;
        let b = positionBoundsCache.get(posIdx);
        if (b === undefined) {
          b = readPositionBounds(accessors[posIdx], bufferViews, binBytes);
          positionBoundsCache.set(posIdx, b);
        }
        if (b) {
          if (b.min[0] < mMinX) mMinX = b.min[0]; if (b.max[0] > mMaxX) mMaxX = b.max[0];
          if (b.min[1] < mMinY) mMinY = b.min[1]; if (b.max[1] > mMaxY) mMaxY = b.max[1];
          if (b.min[2] < mMinZ) mMinZ = b.min[2]; if (b.max[2] > mMaxZ) mMaxZ = b.max[2];
        }
      }
      if (prim.attributes && typeof prim.attributes === 'object') {
        for (const [attrName, attrIdx] of Object.entries(prim.attributes)) {
          if (!Number.isSafeInteger(attrIdx) || attrIdx < 0 || attrIdx >= accessors.length) {
            throw new Error(`This GLB primitive attribute "${attrName}" references an invalid accessor.`);
          }
          if (posCount !== undefined && accessors[attrIdx].count !== posCount) {
            throw new Error(`This GLB primitive attribute "${attrName}" count does not match POSITION count.`);
          }
        }
      }
      meshTriangles[mi] += primitiveTriangles(prim, accessors);
    }
    if (Number.isFinite(mMinX)) {
      meshBounds[mi] = { min: [mMinX, mMinY, mMinZ], max: [mMaxX, mMaxY, mMaxZ] };
    }
  }

  // Validate node hierarchy (skin refs, child indices, and DFS cycle detection).
  const visitState = new Uint8Array(nodes.length); // 0=unvisited, 1=visiting, 2=done
  const checkNodeCycle = (idx: number) => {
    if (visitState[idx] === 1) throw new Error('This GLB contains a circular node hierarchy.');
    if (visitState[idx] === 2) return;
    visitState[idx] = 1;
    const node = nodes[idx];
    if (node?.skin !== undefined) {
      throw new Error('Skinned/rigged glTF nodes are not supported.');
    }
    if (node?.extensions && typeof node.extensions === 'object') {
      for (const ext of Object.keys(node.extensions)) {
        if (!ALLOWED_GLTF_EXTENSIONS.has(ext)) {
          throw new Error(`Unsupported glTF node extension "${ext}" (node ${idx}).`);
        }
      }
    }
    if (node?.mesh !== undefined && (!Number.isSafeInteger(node.mesh) || node.mesh < 0 || node.mesh >= meshes.length)) {
      throw new Error(`This GLB node (${idx}) references an invalid mesh.`);
    }
    for (const childIdx of node?.children ?? []) {
      if (!Number.isSafeInteger(childIdx) || childIdx < 0 || childIdx >= nodes.length) {
        throw new Error(`This GLB node (${idx}) references an invalid child node.`);
      }
      checkNodeCycle(childIdx);
    }
    visitState[idx] = 2;
  };
  for (let i = 0; i < nodes.length; i++) checkNodeCycle(i);

  // Walk active scene graph to accumulate exact instanced triangle count & world-space raw bounds.
  let triangles = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const expandBox = (b: ModelBounds, m: Mat4) => {
    const xs = [b.min[0], b.max[0]];
    const ys = [b.min[1], b.max[1]];
    const zs = [b.min[2], b.max[2]];
    for (const x of xs) for (const y of ys) for (const z of zs) {
      const [px, py, pz] = transformPoint(m, x, y, z);
      if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
      if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
    }
  };

  const sceneIdx = typeof doc.scene === 'number' ? doc.scene : 0;
  const activeScene = Array.isArray(doc.scenes) ? doc.scenes[sceneIdx] : undefined;
  const rootNodes = Array.isArray(activeScene?.nodes) ? activeScene!.nodes! : [];

  if (rootNodes.length > 0) {
    let visitedNodes = 0;
    const MAX_SCENE_NODE_VISITS = 8192;
    const walk = (nodeIdx: number, parentMat: Mat4) => {
      if (++visitedNodes > MAX_SCENE_NODE_VISITS) {
        throw new Error(`This GLB exceeds the ${MAX_SCENE_NODE_VISITS} scene node instance limit.`);
      }
      if (!Number.isSafeInteger(nodeIdx) || nodeIdx < 0 || nodeIdx >= nodes.length) {
        throw new Error('This GLB scene references an invalid root node.');
      }
      const node = nodes[nodeIdx];
      const worldMat = mulMat4(parentMat, trsMat4(node));
      if (node.mesh !== undefined) {
        triangles += meshTriangles[node.mesh];
        if (triangles > MAX_USER_GLB_TRIANGLES) {
          throw new Error(`This GLB has over ${MAX_USER_GLB_TRIANGLES.toLocaleString()} triangles (maximum is ${MAX_USER_GLB_TRIANGLES.toLocaleString()} per model).`);
        }
        const b = meshBounds[node.mesh];
        if (b) expandBox(b, worldMat);
      }
      for (const childIdx of node.children ?? []) walk(childIdx, worldMat);
    };
    const rootIdentity = identityMat4();
    for (const r of rootNodes) walk(r, rootIdentity);
  } else {
    // Fallback when no scene roots are declared: sum all meshes directly.
    for (let mi = 0; mi < meshes.length; mi++) {
      triangles += meshTriangles[mi];
      const b = meshBounds[mi];
      if (b) expandBox(b, identityMat4());
    }
  }

  if (triangles > MAX_USER_GLB_TRIANGLES) {
    throw new Error(`This GLB has ${triangles.toLocaleString()} triangles (maximum is ${MAX_USER_GLB_TRIANGLES.toLocaleString()} per model).`);
  }

  const rawBounds: ModelBounds = Number.isFinite(minX)
    ? { min: [round4(minX), round4(minY), round4(minZ)], max: [round4(maxX), round4(maxY), round4(maxZ)] }
    : { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };

  return {
    bytes: bytes.byteLength,
    triangles,
    meshes: meshes.length,
    primitives: totalPrimitives,
    materials: materials.length,
    nodes: nodes.length,
    textureCount: images.length,
    decodedTextureBytes,
    rawBounds,
    bounds: scaleBoundsByUnit(rawBounds, sourceUnit),
  };
}

/**
 * Check aggregate triangle and texture memory budgets across all placed custom models in a stage.
 */
export function checkSceneModelBudgets(
  placedDigests: readonly string[],
  statsByDigest: ReadonlyMap<string, Pick<ValidatedUserGlb, 'triangles' | 'decodedTextureBytes'>>,
): { totalTriangles: number; totalTextureBytes: number; error?: string } {
  let totalTriangles = 0;
  const uniqueTextureDigests = new Set<string>();
  let totalTextureBytes = 0;
  for (const digest of placedDigests) {
    const stats = statsByDigest.get(digest);
    if (!stats) continue;
    totalTriangles += stats.triangles;
    if (!uniqueTextureDigests.has(digest)) {
      uniqueTextureDigests.add(digest);
      totalTextureBytes += stats.decodedTextureBytes;
    }
  }
  if (totalTriangles > MAX_TOTAL_USER_GLB_TRIANGLES) {
    return {
      totalTriangles,
      totalTextureBytes,
      error: `Custom 3D models exceed the ${MAX_TOTAL_USER_GLB_TRIANGLES.toLocaleString()} total triangle budget (${totalTriangles.toLocaleString()}).`,
    };
  }
  if (totalTextureBytes > MAX_TOTAL_USER_GLB_TEXTURE_BYTES) {
    return {
      totalTriangles,
      totalTextureBytes,
      error: `Custom 3D models exceed the ${MAX_TOTAL_USER_GLB_TEXTURE_BYTES / (1024 * 1024)} MiB decoded texture memory budget.`,
    };
  }
  return { totalTriangles, totalTextureBytes };
}
