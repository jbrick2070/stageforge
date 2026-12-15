import {
  MODEL_SOURCE_UNITS,
  MODEL_UNIT_SCALE,
  MAX_USER_GLB_BYTES,
  MAX_USER_GLB_TRIANGLES,
  MAX_TOTAL_USER_GLB_TRIANGLES,
  MAX_TOTAL_USER_GLB_TEXTURE_BYTES,
  MAX_USER_GLB_TEXTURE_DIM,
  MAX_USER_GLB_MESHES,
  MAX_USER_GLB_PRIMITIVES,
  MAX_USER_GLB_MATERIALS,
  MAX_USER_GLB_NODES,
  MAX_USER_GLB_JSON_BYTES,
  scaleBoundsByUnit,
  type ModelSourceUnit,
  type ModelBounds,
} from './userGlbConstants';
import { inspectBasisTexture } from './userGlbKtx2';
export {
  MODEL_SOURCE_UNITS,
  MODEL_UNIT_SCALE,
  MAX_USER_GLB_BYTES,
  MAX_USER_GLB_TRIANGLES,
  MAX_TOTAL_USER_GLB_TRIANGLES,
  MAX_TOTAL_USER_GLB_TEXTURE_BYTES,
  MAX_USER_GLB_TEXTURE_DIM,
  MAX_USER_GLB_MESHES,
  MAX_USER_GLB_PRIMITIVES,
  MAX_USER_GLB_MATERIALS,
  MAX_USER_GLB_NODES,
  MAX_USER_GLB_JSON_BYTES,
  scaleBoundsByUnit,
  type ModelSourceUnit,
  type ModelBounds,
};

export const MAX_USER_GLB_IMAGES = 64;
export const MAX_USER_GLB_TEXTURES = 128;
export const MAX_USER_GLB_SAMPLERS = 128;
export const MAX_USER_GLB_PRIMITIVE_ATTRIBUTES = 16;
export const MAX_USER_GLB_SCENE_NODE_VISITS = 8192;
export const MAX_USER_GLB_ACCESSOR_BYTES = MAX_USER_GLB_BYTES * 2; // 30 MiB decoded geometry buffer budget
export const MAX_USER_GLB_JSON_DEPTH = 32;

export class UserGlbDecoderUnavailable extends Error {}

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

/**
 * Extensions supported natively by Three.js 0.187.0 GLTFLoader without extra full-scene render passes,
 * external decoders, lights, or GPU instancing. Note `KHR_materials_pbrSpecularGlossiness` was removed
 * from Three.js GLTFLoader and is intentionally omitted here so spec-gloss materials trigger a visible
 * fallback + diagnostic warning rather than an uncalibrated blank white default material.
 */
export const ALLOWED_GLTF_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  'KHR_materials_unlit',
  'KHR_texture_transform',
  'EXT_texture_webp',
  'KHR_texture_basisu',
  'EXT_meshopt_compression',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_clearcoat',
  'KHR_materials_sheen',
]);

/**
 * Structural, compression, texture-codec, lighting, and instancing extensions that must ALWAYS hard-fail
 * validation even if nested inside a material object.
 */
const HARD_BLOCKED_EXTENSIONS = new Set<string>([
  'KHR_draco_mesh_compression',
  'KHR_meshopt_compression',
  'KHR_mesh_quantization',
  'EXT_mesh_gpu_instancing',
  'KHR_lights_punctual',
  'EXT_texture_avif',
  'MSFT_texture_dds',
  'KHR_materials_variants',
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

const VALID_MAG_FILTERS = new Set<number>([9728, 9729]);
const VALID_MIN_FILTERS = new Set<number>([9728, 9729, 9984, 9985, 9986, 9987]);
const VALID_WRAPPINGS = new Set<number>([33071, 33648, 10497]);

/** Texture slots that Three.js GLTFLoader assigns `SRGBColorSpace` (all others remain linear). */
const SRGB_TEXTURE_SLOTS = new Set<string>([
  'baseColorTexture',
  'emissiveTexture',
  'sheenColorTexture',
  'specularColorTexture',
]);

export interface ValidatedUserGlb {
  bytes: number;
  triangles: number;
  meshes: number;
  primitives: number;
  materials: number;
  nodes: number;
  textureCount: number;
  decodedTextureBytes: number;
  usesBasisTextures: boolean;
  meshoptViews: MeshoptView[];
  /** Axis-aligned bounds in source units (unscaled by sourceUnit). */
  rawBounds: ModelBounds;
  /** Axis-aligned bounds in metres after applying `sourceUnit`. */
  bounds: ModelBounds;
  /** True when bounds were measured from real float32 mesh vertices in the active scene. */
  boundsKnown: boolean;
  /** 0-based glTF material indices that use unsupported material extensions and fall back visibly. */
  fallbackMaterialIndices: number[];
  /** Sorted unique unsupported material extension names encountered on `materials[*]`. */
  unsupportedMaterialExtensions: string[];
  /** Non-blocking user-facing warnings (e.g. unsupported material fallback, unmeasured scene bounds). */
  warnings: string[];
  /** Per-view draw calls matching Three.js GLTFLoader + UserModelManager runtime calibration (`>= 1`). */
  drawCallsPerView: number;
  /** Per-view rendered triangles matching UserModelManager runtime calibration (includes 2× double-sided BLEND passes). */
  trianglesPerView: number;
  /** Maximum distinct material slots (`prim.material ?? default`) on any active-scene mesh (`0` if scene visits no meshes). */
  maxMaterialsPerMesh: number;
  /** Number of distinct active-scene meshes that reference more than 1 material slot. */
  multiMaterialMeshCount: number;
  /** Sanitized name and material count of the worst multi-material active-scene mesh, or `null` when all active meshes use `<= 1` material. */
  worstMaterialMesh: { name: string; materials: number } | null;
  /** Number of distinct active-scene meshes split into `> 1` primitives that all share 1 material (`gltf-transform join` candidate). */
  splitSameMaterialMeshCount: number;
  /** Largest width or height (px) among textures actually loaded by active-scene non-fallback materials (`0` when untextured). */
  maxTextureDim: number;
  /** Number of embedded images not referenced by any active-scene non-fallback material texture (`gltf-transform prune` candidate). */
  unusedImageCount: number;
  /** Number of active-scene non-fallback materials using `alphaMode: "BLEND"` with `doubleSided: true` (2 passes per view). */
  doubleSidedBlendMaterialCount: number;
}

interface GltfBuffer { byteLength?: number; uri?: unknown; extensions?: Record<string, unknown> }
interface GltfBufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength?: number;
  byteStride?: number;
  extensions?: Record<string, unknown>;
}
interface MeshoptView {
  index: number;
  start: number;
  length: number;
  count: number;
  stride: number;
  mode: string;
  filter: string;
}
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
interface GltfSampler { magFilter?: unknown; minFilter?: unknown; wrapS?: unknown; wrapT?: unknown }
interface GltfTexture {
  sampler?: unknown;
  source?: unknown;
  extensions?: Record<string, unknown>;
}
interface GltfPrimitive {
  attributes?: Record<string, number>;
  indices?: number;
  material?: unknown;
  mode?: number;
  targets?: unknown;
  extensions?: Record<string, unknown>;
}
interface GltfMesh { name?: unknown; primitives?: GltfPrimitive[]; weights?: unknown }
interface GltfNode {
  name?: unknown;
  mesh?: number;
  children?: number[];
  skin?: unknown;
  extensions?: Record<string, unknown>;
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface GltfScene { name?: unknown; nodes?: number[] }
interface GltfDocument {
  asset?: { version?: unknown };
  extensions?: Record<string, unknown>;
  extensionsRequired?: unknown;
  extensionsUsed?: unknown;
  buffers?: GltfBuffer[];
  bufferViews?: GltfBufferView[];
  accessors?: GltfAccessor[];
  images?: GltfImage[];
  samplers?: GltfSampler[];
  textures?: GltfTexture[];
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

function isPlainObject(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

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

function sanitizeMeshLabel(raw: unknown, fallbackIndex: number): string {
  if (typeof raw === 'string') {
    const cleaned = raw
      .replace(/(?:[\p{Cc}]|(?!\u200d)\p{Cf})+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length > 0) {
      const chars = Array.from(cleaned);
      return chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : cleaned;
    }
  }
  return `Mesh ${fallbackIndex}`;
}

const ALLOWED_IMAGE_MIMES = new Set<string>(['image/png', 'image/jpeg', 'image/webp', 'image/ktx2']);

/** Inspect PNG / JPEG / WebP binary header dimensions and format to verify MIME & decoded RGBA size. */
function inspectImageHeader(slice: Uint8Array): { mime: 'image/png' | 'image/jpeg' | 'image/webp'; width: number; height: number } | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR at offset 16 (4-byte BE width, 4-byte BE height)
  if (slice.byteLength >= 24 && slice[0] === 0x89 && slice[1] === 0x50 && slice[2] === 0x4e && slice[3] === 0x47
    && slice[4] === 0x0d && slice[5] === 0x0a && slice[6] === 0x1a && slice[7] === 0x0a) {
    const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    return { mime: 'image/png', width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  // JPEG (ITU T.81 §B.1.1.2): FF D8 ... segments preceded by one or more 0xFF fill bytes.
  if (slice.byteLength >= 4 && slice[0] === 0xff && slice[1] === 0xd8) {
    let offset = 2;
    while (offset < slice.byteLength) {
      if (slice[offset] !== 0xff) return null;
      while (offset < slice.byteLength && slice[offset] === 0xff) offset++;
      if (offset >= slice.byteLength) return null;
      const marker = slice[offset++];
      // 0x00 byte-stuffing outside entropy data, EOI (0xD9), or SOS (0xDA) before SOF means unreadable header.
      if (marker === 0x00 || marker === 0xd9 || marker === 0xda) return null;
      // Standalone markers without length payloads (TEM 0x01, RST0..RST7 0xD0..0xD7, SOI 0xD8).
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (offset + 2 > slice.byteLength) return null;
      const len = (slice[offset] << 8) | slice[offset + 1];
      if (len < 2 || offset + len > slice.byteLength) return null;
      const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
        || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (len < 7) return null;
        const height = (slice[offset + 3] << 8) | slice[offset + 4];
        const width = (slice[offset + 5] << 8) | slice[offset + 6];
        return { mime: 'image/jpeg', width, height };
      }
      offset += len;
    }
    return null;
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
  bv: GltfBufferView,
  data: Uint8Array,
): ModelBounds {
  const stride = bv.byteStride ?? 12;
  const start = accessor.byteOffset ?? 0;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < accessor.count!; i++) {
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

/** Normalize sampler parameters to match Three.js `GLTFLoader` + `WebGLTextures` cache-key defaults. */
function samplerCacheKey(sampler: GltfSampler | undefined): string {
  const mag = typeof sampler?.magFilter === 'number' && VALID_MAG_FILTERS.has(sampler.magFilter) ? sampler.magFilter : 9729;
  const min = typeof sampler?.minFilter === 'number' && VALID_MIN_FILTERS.has(sampler.minFilter) ? sampler.minFilter : 9987;
  const ws = typeof sampler?.wrapS === 'number' && VALID_WRAPPINGS.has(sampler.wrapS) ? sampler.wrapS : 10497;
  const wt = typeof sampler?.wrapT === 'number' && VALID_WRAPPINGS.has(sampler.wrapT) ? sampler.wrapT : 10497;
  return `${mag}:${min}:${ws}:${wt}`;
}

/**
 * Inspect and validate an untrusted GLB binary BEFORE passing bytes to `GLTFLoader.parse`.
 * Throws a clear user-facing Error on malformed headers, unsupported non-material extensions,
 * external/data URIs, node cycles, morph targets, sparse accessors, skins, or geometry/texture/size budgets.
 * Unsupported material-only extensions are recorded in `fallbackMaterialIndices` and `warnings` so
 * `parseUserGlbScene` renders those materials with a visible diagnostic fallback without mutating stored bytes.
 */
export function validateUserGlb(
  input: Uint8Array | ArrayBuffer,
  sourceUnit: ModelSourceUnit = 'm',
  decodedViews?: ReadonlyMap<number, Uint8Array>,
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
    throw new Error(
      jsonLen > MAX_USER_GLB_JSON_BYTES
        ? `This GLB JSON chunk exceeds the ${MAX_USER_GLB_JSON_BYTES / (1024 * 1024)} MiB metadata limit.`
        : 'This GLB has an invalid or truncated JSON chunk.',
    );
  }

  let doc: GltfDocument;
  try {
    const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLen));
    doc = JSON.parse(jsonText) as GltfDocument;
  } catch {
    throw new Error('This GLB contains unreadable JSON metadata.');
  }
  if (!isPlainObject(doc)) {
    throw new Error('This GLB metadata root must be a JSON object.');
  }
  if (typeof doc.asset?.version !== 'string' || !doc.asset.version.startsWith('2.')) {
    throw new Error('Only glTF 2.0 (.glb) models are supported.');
  }

  // Walk remaining chunks strictly per glTF 2.0 §4.4: Chunk 0 is JSON; Chunk 1 (if BIN) must immediately follow
  // Chunk 0; duplicate JSON or BIN chunks (or BIN after an unknown chunk) are rejected; well-formed unknown
  // trailing vendor chunks are ignored just as GLTFLoader (§4.4) ignores them.
  let offset = 20 + jsonLen;
  let binBytes: Uint8Array | null = null;
  let sawUnknownChunk = false;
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
    if (chunkType === CHUNK_JSON) {
      throw new Error('This GLB contains multiple JSON chunks.');
    }
    if (chunkType === CHUNK_BIN) {
      if (binBytes) {
        throw new Error('This GLB contains multiple BIN chunks.');
      }
      if (sawUnknownChunk) {
        throw new Error('This GLB BIN chunk must immediately follow the JSON chunk.');
      }
      binBytes = bytes.subarray(dataStart, dataEnd);
    } else {
      sawUnknownChunk = true;
    }
    offset = dataEnd;
  }

  // Check material array structure and cap early so material-only extension fallbacks are bounded.
  if (doc.materials !== undefined && !Array.isArray(doc.materials)) {
    throw new Error('This GLB has an invalid materials array.');
  }
  const materials = Array.isArray(doc.materials) ? doc.materials : [];
  if (materials.length > MAX_USER_GLB_MATERIALS) {
    throw new Error(`This GLB has ${materials.length} materials (maximum is ${MAX_USER_GLB_MATERIALS}).`);
  }

  const fallbackMaterialSet = new Set<number>();
  const materialFallbackExtSet = new Set<string>();

  const inspectMaterialExtensions = (value: unknown, matIdx: number, path: string, depth: number): void => {
    if (depth > MAX_USER_GLB_JSON_DEPTH) {
      throw new Error('This GLB exceeds the maximum JSON nesting depth.');
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        inspectMaterialExtensions(value[i], matIdx, `${path}[${i}]`, depth + 1);
      }
      return;
    }
    const record = asRecord(value);
    if (record.extensions !== undefined) {
      if (!isPlainObject(record.extensions)) {
        throw new Error(`This GLB has an invalid extensions object at ${path}.`);
      }
      const extObj = asRecord(record.extensions);
      for (const ext of Object.keys(extObj)) {
        if (HARD_BLOCKED_EXTENSIONS.has(ext) || ext === 'KHR_texture_basisu' || ext === 'EXT_meshopt_compression') {
          throw new Error(`Unsupported glTF extension "${ext}" at ${path}. Export an uncompressed standard glTF 2.0 (.glb).`);
        }
        if (!ALLOWED_GLTF_EXTENSIONS.has(ext)) {
          fallbackMaterialSet.add(matIdx);
          materialFallbackExtSet.add(ext);
        } else {
          inspectMaterialExtensions(extObj[ext], matIdx, `${path}.extensions.${ext}`, depth + 1);
        }
      }
    }
    for (const [k, v] of Object.entries(record)) {
      if (k === 'extras' || k === 'extensions') continue;
      if (v && typeof v === 'object') {
        inspectMaterialExtensions(v, matIdx, `${path}.${k}`, depth + 1);
      }
    }
  };

  for (let mi = 0; mi < materials.length; mi++) {
    const mat = materials[mi];
    if (!isPlainObject(mat)) {
      throw new Error(`This GLB has an invalid material entry (${mi}).`);
    }
    if (asRecord(mat).name !== undefined && typeof asRecord(mat).name !== 'string') {
      throw new Error(`This GLB material (${mi}) has a non-string name.`);
    }
    inspectMaterialExtensions(mat, mi, `root.materials[${mi}]`, 1);
  }

  // Strictly allowlist extensions everywhere outside `doc.materials` (root, primitives, nodes, textures, etc.).
  if (doc.extensions !== undefined) {
    if (!isPlainObject(doc.extensions)) {
      throw new Error('This GLB has an invalid root extensions object.');
    }
    for (const ext of Object.keys(doc.extensions)) {
      if (!ALLOWED_GLTF_EXTENSIONS.has(ext)) {
        throw new Error(`Unsupported glTF root extension "${ext}". Export a static uncompressed glTF 2.0 (.glb).`);
      }
    }
  }

  const validateNonMaterialExtensionsDeep = (value: unknown, path: string, depth: number, collection?: string): void => {
    if (depth > MAX_USER_GLB_JSON_DEPTH) {
      throw new Error('This GLB exceeds the maximum JSON nesting depth.');
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        validateNonMaterialExtensionsDeep(value[i], `${path}[${i}]`, depth + 1, collection);
      }
      return;
    }
    const record = asRecord(value);
    if (record.extensions !== undefined) {
      if (!isPlainObject(record.extensions)) {
        throw new Error(`This GLB has an invalid extensions object at ${path}.`);
      }
      const extObj = asRecord(record.extensions);
      for (const ext of Object.keys(extObj)) {
        const invalidCodecScope = (ext === 'KHR_texture_basisu' && collection !== 'textures')
          || (ext === 'EXT_meshopt_compression' && collection !== 'buffers' && collection !== 'bufferViews');
        if (!ALLOWED_GLTF_EXTENSIONS.has(ext) || invalidCodecScope) {
          throw new Error(`Unsupported glTF extension "${ext}" at ${path}. Export a static standard PBR glTF 2.0 (.glb).`);
        }
        validateNonMaterialExtensionsDeep(extObj[ext], `${path}.extensions.${ext}`, depth + 1);
      }
    }
    for (const [k, v] of Object.entries(record)) {
      if (k === 'extras' || k === 'extensions') continue;
      if (depth === 0 && k === 'materials') continue;
      if (v && typeof v === 'object') {
        validateNonMaterialExtensionsDeep(v, `${path}.${k}`, depth + 1, depth === 0 ? k : undefined);
      }
    }
  };
  validateNonMaterialExtensionsDeep(doc, 'root', 0);

  // `extensionsRequired` and `extensionsUsed` accept allowlisted extensions plus extensions that appear
  // exclusively on `doc.materials[*]` (which are replaced by the load-time fallback material).
  if (doc.extensionsRequired !== undefined) {
    if (!Array.isArray(doc.extensionsRequired)) {
      throw new Error('This GLB has an invalid extensionsRequired field.');
    }
    for (const ext of doc.extensionsRequired) {
      if (typeof ext !== 'string' || (!ALLOWED_GLTF_EXTENSIONS.has(ext) && !materialFallbackExtSet.has(ext))) {
        throw new Error(`Unsupported glTF extension "${String(ext)}". Export a static standard PBR glTF 2.0 (.glb).`);
      }
    }
  }
  if (doc.extensionsUsed !== undefined) {
    if (!Array.isArray(doc.extensionsUsed)) {
      throw new Error('This GLB has an invalid extensionsUsed field.');
    }
    for (const ext of doc.extensionsUsed) {
      if (typeof ext !== 'string' || (!ALLOWED_GLTF_EXTENSIONS.has(ext) && !materialFallbackExtSet.has(ext))) {
        throw new Error(`Unsupported glTF extension "${String(ext)}". Export a static standard PBR glTF 2.0 (.glb).`);
      }
    }
  }

  // Reject skins, animations, and multi-scene documents (static stage prop models only).
  if (Array.isArray(doc.skins) && doc.skins.length > 0) {
    throw new Error('Skinned/rigged glTF models are not supported. Export a static mesh GLB.');
  }
  if (Array.isArray(doc.animations) && doc.animations.length > 0) {
    throw new Error('Animated glTF models are not supported. Export a static mesh GLB.');
  }
  if (!Array.isArray(doc.scenes) || doc.scenes.length === 0) {
    throw new Error('This GLB contains no active scene.');
  }
  if (doc.scenes.length > 1) {
    throw new Error('Multi-scene glTF models are not supported. Export a single-scene GLB.');
  }
  if (doc.scene !== undefined && (!Number.isSafeInteger(doc.scene) || doc.scene < 0 || doc.scene >= doc.scenes.length)) {
    throw new Error('This GLB references an out-of-range active scene index.');
  }

  // Reject external AND data: URIs (Electron CSP blocks external & data: fetches).
  if (doc.buffers !== undefined && !Array.isArray(doc.buffers)) {
    throw new Error('This GLB has an invalid buffers array.');
  }
  const buffers = Array.isArray(doc.buffers) ? doc.buffers : [];
  const meshoptRequired = Array.isArray(doc.extensionsRequired) && doc.extensionsRequired.includes('EXT_meshopt_compression');
  if (buffers.length > 1 && !meshoptRequired) {
    throw new Error('Only single-buffer self-contained GLB files are supported.');
  }
  for (const [i, buf] of buffers.entries()) {
    if (!isPlainObject(buf)) {
      throw new Error('This GLB contains an invalid buffer entry.');
    }
    if (buf.uri !== undefined) {
      throw new Error('GLB files with external or data: buffer URIs are not allowed. Embed binary data in the GLB BIN chunk.');
    }
    const declaredBin = buf.byteLength ?? 0;
    const fallback = buf.extensions?.EXT_meshopt_compression;
    if (fallback !== undefined && (i === 0 || !isPlainObject(fallback) || asRecord(fallback).fallback !== true)) {
      throw new Error('This GLB has an invalid EXT_meshopt_compression fallback buffer.');
    }
    const limit = i === 0 ? (binBytes?.byteLength ?? 0) : MAX_USER_GLB_ACCESSOR_BYTES;
    if (!Number.isSafeInteger(declaredBin) || declaredBin < 0 || declaredBin > limit) {
      throw new Error('This GLB buffer length exceeds the embedded BIN chunk.');
    }
  }
  const binLength = buffers[0]?.byteLength ?? 0;

  // Validate bufferViews bounds and byteStride strictly.
  if (doc.bufferViews !== undefined && !Array.isArray(doc.bufferViews)) {
    throw new Error('This GLB has an invalid bufferViews array.');
  }
  const bufferViews = Array.isArray(doc.bufferViews) ? doc.bufferViews : [];
  const meshoptViews: MeshoptView[] = [];
  const compressedViews = new Set<number>();
  let decodedViewBytes = 0;
  for (let i = 0; i < bufferViews.length; i++) {
    const bv = bufferViews[i];
    if (!isPlainObject(bv)) {
      throw new Error(`This GLB has an invalid bufferView entry (${i}).`);
    }
    const bufIdx = bv.buffer;
    const bvOff = bv.byteOffset ?? 0;
    const bvLen = bv.byteLength ?? -1;
    const compressed = bv.extensions?.EXT_meshopt_compression;
    if (!isSafeInt(bufIdx) || bufIdx < 0 || bufIdx >= buffers.length || (bufIdx !== 0 && compressed === undefined)
      || !isSafeInt(bvOff) || !isSafeInt(bvLen) || bvOff < 0 || bvLen < 0
      || bvLen > (buffers[bufIdx].byteLength ?? 0) - bvOff) {
      throw new Error(`This GLB has an out-of-range bufferView (${i}).`);
    }
    if (bv.byteStride !== undefined) {
      if (typeof bv.byteStride !== 'number' || !Number.isSafeInteger(bv.byteStride)
        || bv.byteStride < 4 || bv.byteStride > 252 || bv.byteStride % 4 !== 0) {
        throw new Error(`This GLB has an invalid bufferView byteStride (${i}).`);
      }
    }
    if (compressed === undefined) continue;
    if (!isPlainObject(compressed)) throw new Error(`This GLB has an invalid EXT_meshopt_compression view (${i}).`);
    const meshopt = asRecord(compressed);
    const { byteLength: length, byteStride: stride, count, mode, filter = 'NONE', byteOffset: start = 0 } = meshopt;
    if (meshopt.buffer !== 0 || !binBytes
      || !isSafeInt(start) || start < 0 || !isSafeInt(length) || length <= 0 || length > binLength - start
      || !isSafeInt(stride) || stride <= 0 || stride > 256 || !isSafeInt(count) || count <= 0
      || count > Math.floor(MAX_USER_GLB_ACCESSOR_BYTES / stride) || count * stride !== bvLen
      || (bv.byteStride !== undefined && bv.byteStride !== stride)) {
      throw new Error(`This GLB has an invalid EXT_meshopt_compression range or decoded length (${i}).`);
    }
    const attributeFilter = filter === 'NONE' || filter === 'EXPONENTIAL'
      || (filter === 'OCTAHEDRAL' && (stride === 4 || stride === 8))
      || (filter === 'QUATERNION' && stride === 8);
    const validMode = mode === 'ATTRIBUTES'
      ? stride % 4 === 0 && attributeFilter
      : (mode === 'INDICES' || (mode === 'TRIANGLES' && count % 3 === 0))
        && (stride === 2 || stride === 4) && filter === 'NONE';
    if (!validMode || typeof mode !== 'string' || typeof filter !== 'string') {
      throw new Error(`This GLB has an invalid EXT_meshopt_compression mode, filter, or stride (${i}).`);
    }
    decodedViewBytes += bvLen;
    if (decodedViewBytes > MAX_USER_GLB_ACCESSOR_BYTES) {
      throw new Error('This GLB exceeds the maximum decoded geometry buffer budget.');
    }
    meshoptViews.push({ index: i, start: binBytes.byteOffset - bytes.byteOffset + start, length, count, stride, mode, filter });
    compressedViews.add(i);
  }
  const getViewBytes = (i: number): Uint8Array | undefined => {
    if (compressedViews.has(i)) return decodedViews?.get(i);
    const bv = bufferViews[i];
    const start = bv.byteOffset ?? 0;
    return binBytes?.subarray(start, start + bv.byteLength!);
  };

  // Validate accessors: reject sparse, bufferView-less allocation bombs, and out-of-range views.
  if (doc.accessors !== undefined && !Array.isArray(doc.accessors)) {
    throw new Error('This GLB has an invalid accessors array.');
  }
  const accessors = Array.isArray(doc.accessors) ? doc.accessors : [];
  let totalAccessorBytes = 0;
  let expandedGeometryBytes = decodedViewBytes;
  for (let i = 0; i < accessors.length; i++) {
    const acc = accessors[i];
    if (!isPlainObject(acc)) {
      throw new Error(`This GLB has an invalid accessor (${i}).`);
    }
    if (acc.sparse !== undefined) {
      throw new Error('Sparse glTF accessors are not supported.');
    }
    const compSize = typeof acc.componentType === 'number' && Object.hasOwn(COMPONENT_BYTES, acc.componentType)
      ? COMPONENT_BYTES[acc.componentType]
      : undefined;
    const elemCount = typeof acc.type === 'string' && Object.hasOwn(TYPE_COMPONENTS, acc.type)
      ? TYPE_COMPONENTS[acc.type]
      : undefined;
    const count = acc.count;
    if (!compSize || !elemCount || !Number.isSafeInteger(count) || count! <= 0) {
      throw new Error(`This GLB has an invalid accessor (${i}).`);
    }
    if (acc.bufferView === undefined || !Number.isSafeInteger(acc.bufferView)
      || acc.bufferView < 0 || acc.bufferView >= bufferViews.length) {
      throw new Error(`This GLB accessor (${i}) must reference a valid embedded bufferView.`);
    }
    const bv = bufferViews[acc.bufferView];
    const accOff = acc.byteOffset ?? 0;
    const bvOff = bv.byteOffset ?? 0;
    const elemBytes = compSize * elemCount;
    const stride = bv.byteStride ?? elemBytes;
    if (!Number.isSafeInteger(accOff) || accOff < 0 || stride < elemBytes
      || accOff + (count! - 1) * stride + elemBytes > (bv.byteLength ?? 0)) {
      throw new Error(`This GLB accessor (${i}) exceeds its bufferView.`);
    }
    if (accOff % compSize !== 0 || (bvOff + accOff) % compSize !== 0 || stride % compSize !== 0) {
      throw new Error(`This GLB accessor (${i}) byteOffset is not aligned to its ${compSize}-byte component type.`);
    }
    totalAccessorBytes += count! * elemBytes;
    if (!compressedViews.has(acc.bufferView)) expandedGeometryBytes += count! * elemBytes;
    if (totalAccessorBytes > MAX_USER_GLB_ACCESSOR_BYTES || expandedGeometryBytes > MAX_USER_GLB_ACCESSOR_BYTES) {
      throw new Error('This GLB exceeds the maximum decoded geometry buffer budget.');
    }
  }

  // Enforce image, sampler, and texture count caps BEFORE decoding image headers.
  if (doc.images !== undefined && !Array.isArray(doc.images)) {
    throw new Error('This GLB has an invalid images array.');
  }
  if (doc.samplers !== undefined && !Array.isArray(doc.samplers)) {
    throw new Error('This GLB has an invalid samplers array.');
  }
  if (doc.textures !== undefined && !Array.isArray(doc.textures)) {
    throw new Error('This GLB has an invalid textures array.');
  }
  const images = Array.isArray(doc.images) ? doc.images : [];
  const samplers = Array.isArray(doc.samplers) ? doc.samplers : [];
  const textures = Array.isArray(doc.textures) ? doc.textures : [];

  if (images.length > MAX_USER_GLB_IMAGES) {
    throw new Error(`This GLB has ${images.length} images (maximum is ${MAX_USER_GLB_IMAGES}).`);
  }
  if (samplers.length > MAX_USER_GLB_SAMPLERS) {
    throw new Error(`This GLB has ${samplers.length} samplers (maximum is ${MAX_USER_GLB_SAMPLERS}).`);
  }
  if (textures.length > MAX_USER_GLB_TEXTURES) {
    throw new Error(`This GLB has ${textures.length} textures (maximum is ${MAX_USER_GLB_TEXTURES}).`);
  }

  for (let i = 0; i < samplers.length; i++) {
    if (!isPlainObject(samplers[i])) {
      throw new Error(`This GLB has an invalid sampler entry (${i}).`);
    }
  }

  // Inspect embedded image headers and reject oversized textures before allocating a decoder.
  const imageDecodedBytes = new Array<number>(images.length).fill(0);
  const imageMaxDims = new Array<number>(images.length).fill(0);
  let baseImagesBytes = 0;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (!isPlainObject(img)) {
      throw new Error(`This GLB has an invalid image entry (${i}).`);
    }
    if (img.uri !== undefined) {
      throw new Error('GLB files with external or data: image URIs are not allowed. Embed textures in the GLB binary chunk.');
    }
    if (img.mimeType !== undefined && (typeof img.mimeType !== 'string' || !ALLOWED_IMAGE_MIMES.has(img.mimeType))) {
      throw new Error(`Unsupported GLB texture format "${String(img.mimeType)}". Use embedded PNG, JPEG, WebP, or Basis KTX2 textures.`);
    }
    if (img.bufferView === undefined || !Number.isSafeInteger(img.bufferView)
      || img.bufferView < 0 || img.bufferView >= bufferViews.length) {
      throw new Error(`This GLB image (${i}) has an invalid bufferView.`);
    }
    if (compressedViews.has(img.bufferView)) {
      throw new Error(`This GLB image (${i}) must reference a directly embedded bufferView.`);
    }
    const slice = getViewBytes(img.bufferView);
    if (!slice) throw new Error(`This GLB image (${i}) references missing binary data.`);
    const header = img.mimeType === 'image/ktx2'
      ? { mime: img.mimeType, ...inspectBasisTexture(slice, MAX_USER_GLB_TEXTURE_DIM) }
      : inspectImageHeader(slice);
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
    const mipEstimate = Math.ceil(header.width * header.height * 4 * 1.34);
    const imgBytes = 'decodedBytes' in header ? Math.max(mipEstimate, header.decodedBytes) : mipEstimate;
    imageDecodedBytes[i] = imgBytes;
    imageMaxDims[i] = Math.max(header.width, header.height);
    baseImagesBytes += imgBytes;
    if (baseImagesBytes > MAX_TOTAL_USER_GLB_TEXTURE_BYTES) {
      throw new Error(`This GLB exceeds the ${MAX_TOTAL_USER_GLB_TEXTURE_BYTES / (1024 * 1024)} MiB decoded texture memory budget.`);
    }
  }

  // Validate both the selected image and any fallback sources.
  const resolvedTextureImage = new Array<number>(textures.length).fill(0);
  const resolvedTextureSamplerKey = new Array<string>(textures.length).fill('');
  const resolvedTextureMaxDim = new Array<number>(textures.length).fill(0);
  const textureStdSource = new Array<number>(textures.length).fill(-1);
  const textureWebpSource = new Array<number>(textures.length).fill(-1);
  const textureBasisSource = new Array<number>(textures.length).fill(-1);
  let usesBasisTextures = false;
  for (let i = 0; i < textures.length; i++) {
    const tex = textures[i];
    if (!isPlainObject(tex)) {
      throw new Error(`This GLB has an invalid texture entry (${i}).`);
    }
    if (tex.sampler !== undefined) {
      if (!Number.isSafeInteger(tex.sampler) || (tex.sampler as number) < 0 || (tex.sampler as number) >= samplers.length) {
        throw new Error(`This GLB texture (${i}) references an out-of-range sampler.`);
      }
    }
    let stdSource: number | undefined;
    if (tex.source !== undefined) {
      if (!Number.isSafeInteger(tex.source) || (tex.source as number) < 0 || (tex.source as number) >= images.length) {
        throw new Error(`This GLB texture (${i}) references an out-of-range image source.`);
      }
      stdSource = tex.source as number;
      if (images[stdSource].mimeType === 'image/ktx2') {
        throw new Error(`This GLB texture (${i}) must use KHR_texture_basisu for its KTX2 image.`);
      }
    }
    let webpSource: number | undefined;
    const extObj = tex.extensions?.EXT_texture_webp;
    if (extObj !== undefined) {
      if (!isPlainObject(extObj) || !isSafeInt(asRecord(extObj).source)
        || (asRecord(extObj).source as number) < 0 || (asRecord(extObj).source as number) >= images.length) {
        throw new Error(`This GLB texture (${i}) has an invalid EXT_texture_webp image source.`);
      }
      webpSource = asRecord(extObj).source as number;
      if (images[webpSource].mimeType === 'image/ktx2') {
        throw new Error(`This GLB texture (${i}) has an invalid EXT_texture_webp image source.`);
      }
    }
    const basis = tex.extensions?.KHR_texture_basisu;
    let basisSource: number | undefined;
    if (basis !== undefined) {
      const source = isPlainObject(basis) ? asRecord(basis).source : undefined;
      if (!isSafeInt(source) || source < 0 || source >= images.length || images[source].mimeType !== 'image/ktx2') {
        throw new Error(`This GLB texture (${i}) has an invalid KHR_texture_basisu image source.`);
      }
      basisSource = source;
      usesBasisTextures = true;
    }
    if (stdSource === undefined && webpSource === undefined && basisSource === undefined) {
      throw new Error(`This GLB texture (${i}) is missing a valid image source.`);
    }
    // Charge against whichever source variant decodes larger on this texture entry.
    if (basisSource !== undefined) {
      resolvedTextureImage[i] = basisSource;
    } else if (stdSource !== undefined && webpSource !== undefined) {
      resolvedTextureImage[i] = imageDecodedBytes[webpSource] >= imageDecodedBytes[stdSource] ? webpSource : stdSource;
    } else {
      resolvedTextureImage[i] = (webpSource ?? stdSource)!;
    }
    textureStdSource[i] = stdSource ?? -1;
    textureWebpSource[i] = webpSource ?? -1;
    textureBasisSource[i] = basisSource ?? -1;
    // GLTFLoader tries Basis before WebP and the core source.
    resolvedTextureMaxDim[i] = imageMaxDims[(basisSource ?? webpSource ?? stdSource)!];
    const samplerDef = tex.sampler !== undefined ? samplers[tex.sampler as number] : undefined;
    resolvedTextureSamplerKey[i] = samplerCacheKey(samplerDef);
  }

  // Validate material textureInfo indices and compute exact GPU texture memory matching Three.js 0.187.0
  // GLTFLoader (`textureCache[bufferView:sampler]` + `assignTexture` clones for `texCoord > 0` / `KHR_texture_transform`)
  // and `WebGLTextures.getTextureCacheKey` (one GPU WebGLTexture per unique Source + samplerParams + colorSpace).
  const gpuVariantsByImage: Array<Set<string>> = Array.from({ length: images.length }, () => new Set<string>());
  const unclonedLoaderTextures = new Map<string, { imgIdx: number; samplerKey: string; colorSpace: 'srgb' | 'linear' }>();
  const materialLoadedTextures: Array<number[]> = Array.from({ length: materials.length }, () => []);
  const materialPassMult = new Uint8Array(materials.length).fill(1);
  const checkTextureInfoSlot = (
    slotObj: unknown,
    slotName: string,
    matIdx: number,
    chargeGpu: boolean,
    loadedByRuntime = chargeGpu,
  ): void => {
    if (slotObj === undefined) return;
    const slotRec = isPlainObject(slotObj) ? asRecord(slotObj) : null;
    if (!slotRec || !isSafeInt(slotRec.index) || slotRec.index < 0 || slotRec.index >= textures.length) {
      throw new Error(`This GLB material (${matIdx}) "${slotName}" references an invalid texture index.`);
    }
    if (slotRec.texCoord !== undefined && (!isSafeInt(slotRec.texCoord) || slotRec.texCoord < 0 || slotRec.texCoord > 3)) {
      throw new Error(`This GLB material (${matIdx}) "${slotName}" has an invalid texCoord channel.`);
    }
    if (loadedByRuntime) {
      materialLoadedTextures[matIdx].push(slotRec.index);
    }
    if (chargeGpu) {
      const texIdx = slotRec.index;
      const texDef = textures[texIdx];
      const imgIdx = resolvedTextureImage[texIdx];
      const samplerKey = resolvedTextureSamplerKey[texIdx];
      const isSrgb = SRGB_TEXTURE_SLOTS.has(slotName);
      const hasTransform = isPlainObject(slotRec.extensions) && asRecord(slotRec.extensions).KHR_texture_transform !== undefined;
      const hasAltTexCoord = typeof slotRec.texCoord === 'number' && slotRec.texCoord > 0;
      if (hasTransform || hasAltTexCoord) {
        // GLTFLoader.assignTexture clones the THREE.Texture wrapper before assigning colorSpace.
        gpuVariantsByImage[imgIdx].add(`${samplerKey}:${isSrgb ? 'srgb' : 'linear'}`);
      } else {
        // Uncloned slots share GLTFLoader's cached THREE.Texture object keyed by (imageSource, textureDef.sampler);
        // sRGB slots mutate `texture.colorSpace = SRGBColorSpace`, while linear slots leave `colorSpace` untouched.
        const loaderObjKey = `${imgIdx}:${String(texDef.sampler)}`;
        const existing = unclonedLoaderTextures.get(loaderObjKey);
        if (!existing) {
          unclonedLoaderTextures.set(loaderObjKey, { imgIdx, samplerKey, colorSpace: isSrgb ? 'srgb' : 'linear' });
        } else if (isSrgb) {
          existing.colorSpace = 'srgb';
        }
      }
    }
  };

  for (let mi = 0; mi < materials.length; mi++) {
    if (fallbackMaterialSet.has(mi)) {
      // Fallback materials are replaced before GLTFParser.loadMaterial runs, so their texture slots are never loaded.
      continue;
    }
    const mat = asRecord(materials[mi]);
    if (mat.alphaMode === 'BLEND' && mat.doubleSided === true) {
      materialPassMult[mi] = 2;
    }
    const isUnlit = isPlainObject(mat.extensions) && asRecord(mat.extensions).KHR_materials_unlit !== undefined;
    if (mat.pbrMetallicRoughness !== undefined) {
      if (!isPlainObject(mat.pbrMetallicRoughness)) {
        throw new Error(`This GLB material (${mi}) has an invalid pbrMetallicRoughness object.`);
      }
      const pbr = asRecord(mat.pbrMetallicRoughness);
      checkTextureInfoSlot(pbr.baseColorTexture, 'baseColorTexture', mi, true, true);
      checkTextureInfoSlot(pbr.metallicRoughnessTexture, 'metallicRoughnessTexture', mi, true, !isUnlit);
    }
    checkTextureInfoSlot(mat.normalTexture, 'normalTexture', mi, true, !isUnlit);
    checkTextureInfoSlot(mat.occlusionTexture, 'occlusionTexture', mi, true, !isUnlit);
    checkTextureInfoSlot(mat.emissiveTexture, 'emissiveTexture', mi, true, !isUnlit);
    if (isPlainObject(mat.extensions)) {
      const matExts = asRecord(mat.extensions);
      const clearcoat = matExts.KHR_materials_clearcoat;
      if (clearcoat !== undefined) {
        if (!isPlainObject(clearcoat)) throw new Error(`This GLB material (${mi}) has an invalid KHR_materials_clearcoat object.`);
        const cc = asRecord(clearcoat);
        checkTextureInfoSlot(cc.clearcoatTexture, 'clearcoatTexture', mi, true, !isUnlit);
        checkTextureInfoSlot(cc.clearcoatRoughnessTexture, 'clearcoatRoughnessTexture', mi, true, !isUnlit);
        checkTextureInfoSlot(cc.clearcoatNormalTexture, 'clearcoatNormalTexture', mi, true, !isUnlit);
      }
      const sheen = matExts.KHR_materials_sheen;
      if (sheen !== undefined) {
        if (!isPlainObject(sheen)) throw new Error(`This GLB material (${mi}) has an invalid KHR_materials_sheen object.`);
        const sh = asRecord(sheen);
        checkTextureInfoSlot(sh.sheenColorTexture, 'sheenColorTexture', mi, true, !isUnlit);
        checkTextureInfoSlot(sh.sheenRoughnessTexture, 'sheenRoughnessTexture', mi, true, !isUnlit);
      }
      const specular = matExts.KHR_materials_specular;
      if (specular !== undefined) {
        if (!isPlainObject(specular)) throw new Error(`This GLB material (${mi}) has an invalid KHR_materials_specular object.`);
        const sp = asRecord(specular);
        checkTextureInfoSlot(sp.specularTexture, 'specularTexture', mi, true, !isUnlit);
        checkTextureInfoSlot(sp.specularColorTexture, 'specularColorTexture', mi, true, !isUnlit);
      }
    }
  }

  for (const obj of unclonedLoaderTextures.values()) {
    gpuVariantsByImage[obj.imgIdx].add(`${obj.samplerKey}:${obj.colorSpace}`);
  }

  let decodedTextureBytes = 0;
  for (let i = 0; i < images.length; i++) {
    const copies = Math.max(1, gpuVariantsByImage[i].size);
    decodedTextureBytes += copies * imageDecodedBytes[i];
    if (decodedTextureBytes > MAX_TOTAL_USER_GLB_TEXTURE_BYTES) {
      throw new Error(`This GLB exceeds the ${MAX_TOTAL_USER_GLB_TEXTURE_BYTES / (1024 * 1024)} MiB decoded texture memory budget.`);
    }
  }

  // Check mesh, primitive, and node count caps.
  if (doc.meshes !== undefined && !Array.isArray(doc.meshes)) {
    throw new Error('This GLB has an invalid meshes array.');
  }
  if (doc.nodes !== undefined && !Array.isArray(doc.nodes)) {
    throw new Error('This GLB has an invalid nodes array.');
  }
  const meshes = Array.isArray(doc.meshes) ? doc.meshes : [];
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  if (meshes.length === 0) {
    throw new Error('This GLB contains no meshes.');
  }
  if (meshes.length > MAX_USER_GLB_MESHES) {
    throw new Error(`This GLB has ${meshes.length} meshes (maximum is ${MAX_USER_GLB_MESHES}).`);
  }
  if (nodes.length > MAX_USER_GLB_NODES) {
    throw new Error(`This GLB has ${nodes.length} nodes (maximum is ${MAX_USER_GLB_NODES}).`);
  }

  let totalPrimitives = 0;
  const meshTriangles = new Array<number>(meshes.length).fill(0);
  const meshDrawCalls = new Array<number>(meshes.length).fill(0);
  const meshTrianglesPerView = new Array<number>(meshes.length).fill(0);
  const meshDistinctMaterialCount = new Array<number>(meshes.length).fill(0);
  const meshPrimitiveCount = new Array<number>(meshes.length).fill(0);
  const meshActiveMaterials: Array<number[]> = Array.from({ length: meshes.length }, () => []);
  const meshBounds: Array<ModelBounds | null> = new Array(meshes.length).fill(null);

  const positionBoundsCache = new Map<number, ModelBounds>();
  const maxIndexValueCache = new Map<number, number>();
  for (let mi = 0; mi < meshes.length; mi++) {
    const mesh = meshes[mi];
    if (!isPlainObject(mesh)) {
      throw new Error(`This GLB contains an invalid mesh entry (${mi}).`);
    }
    if (mesh.name !== undefined && typeof mesh.name !== 'string') {
      throw new Error(`This GLB mesh (${mi}) has a non-string name.`);
    }
    if (mesh.weights !== undefined) {
      throw new Error('Morph target weights are not supported. Export a static mesh GLB.');
    }
    if (!Array.isArray(mesh.primitives) || mesh.primitives.length === 0) {
      throw new Error(`This GLB mesh (${mi}) contains no primitives.`);
    }
    const prims = mesh.primitives as GltfPrimitive[];
    totalPrimitives += prims.length;
    if (totalPrimitives > MAX_USER_GLB_PRIMITIVES) {
      throw new Error(`This GLB exceeds the ${MAX_USER_GLB_PRIMITIVES} mesh-primitive cap.`);
    }
    let mMinX = Infinity, mMinY = Infinity, mMinZ = Infinity;
    let mMaxX = -Infinity, mMaxY = -Infinity, mMaxZ = -Infinity;
    const meshMaterialSlots = new Set<number>();
    meshPrimitiveCount[mi] = prims.length;
    for (const prim of prims) {
      if (!isPlainObject(prim)) {
        throw new Error('This GLB mesh contains an invalid primitive entry.');
      }
      if (prim.targets !== undefined) {
        throw new Error('Morph targets are not supported. Export a static mesh GLB.');
      }
      if (prim.material !== undefined) {
        if (!Number.isSafeInteger(prim.material) || (prim.material as number) < 0 || (prim.material as number) >= materials.length) {
          throw new Error('This GLB primitive references an invalid material index.');
        }
      }
      if (!isPlainObject(prim.attributes)) {
        throw new Error('This GLB primitive is missing a valid attributes dictionary.');
      }
      const attrs = asRecord(prim.attributes);
      const attrEntries = Object.entries(attrs);
      if (attrEntries.length > MAX_USER_GLB_PRIMITIVE_ATTRIBUTES) {
        throw new Error(
          `This GLB primitive has ${attrEntries.length} vertex attributes (maximum is ${MAX_USER_GLB_PRIMITIVE_ATTRIBUTES}).`,
        );
      }
      if (prim.indices !== undefined) {
        if (!Number.isSafeInteger(prim.indices) || prim.indices < 0 || prim.indices >= accessors.length) {
          throw new Error('This GLB primitive references an invalid index accessor.');
        }
        const idxAcc = accessors[prim.indices];
        if (idxAcc.type !== 'SCALAR' || (idxAcc.componentType !== 5121 && idxAcc.componentType !== 5123 && idxAcc.componentType !== 5125)) {
          throw new Error('This GLB primitive index accessor must be an unsigned integer SCALAR.');
        }
      }
      const posIdx = attrs.POSITION;
      if (!Number.isSafeInteger(posIdx) || (posIdx as number) < 0 || (posIdx as number) >= accessors.length) {
        throw new Error('This GLB primitive references an invalid or missing POSITION accessor.');
      }
      const posAccessor = accessors[posIdx as number];
      if (posAccessor.componentType !== 5126 || posAccessor.type !== 'VEC3') {
        throw new Error('This GLB primitive POSITION attribute must be 32-bit float VEC3.');
      }
      const posCount = posAccessor.count!;
      if (prim.indices !== undefined) {
        const idxAcc = accessors[prim.indices];
        const idxBv = bufferViews[idxAcc.bufferView!];
        if (idxBv.byteStride !== undefined) {
          throw new Error('This GLB index bufferView must not define byteStride.');
        }
        const idxData = getViewBytes(idxAcc.bufferView!);
        let maxIndex = maxIndexValueCache.get(prim.indices);
        if (maxIndex === undefined && idxData) {
          const idxElemBytes = COMPONENT_BYTES[idxAcc.componentType!];
          const idxBase = idxAcc.byteOffset ?? 0;
          const idxView = new DataView(idxData.buffer, idxData.byteOffset, idxData.byteLength);
          const idxCount = idxAcc.count!;
          const restartSentinel = idxAcc.componentType === 5121 ? 0xff : idxAcc.componentType === 5123 ? 0xffff : 0xffffffff;
          maxIndex = 0;
          for (let ii = 0; ii < idxCount; ii++) {
            const off = idxBase + ii * idxElemBytes;
            const v = idxAcc.componentType === 5121
              ? idxView.getUint8(off)
              : idxAcc.componentType === 5123
                ? idxView.getUint16(off, true)
                : idxView.getUint32(off, true);
            if (v === restartSentinel) {
              throw new Error('This GLB primitive index buffer references an out-of-range vertex.');
            }
            if (v > maxIndex) maxIndex = v;
          }
          maxIndexValueCache.set(prim.indices, maxIndex);
        }
        if (maxIndex !== undefined && maxIndex >= posCount) {
          throw new Error('This GLB primitive index buffer references an out-of-range vertex.');
        }
      }
      let b = positionBoundsCache.get(posIdx as number);
      if (b === undefined) {
        const positionData = getViewBytes(posAccessor.bufferView!);
        if (positionData) {
          b = readPositionBounds(posAccessor, bufferViews[posAccessor.bufferView!], positionData);
          positionBoundsCache.set(posIdx as number, b);
        }
      }
      if (b) {
        if (b.min[0] < mMinX) mMinX = b.min[0]; if (b.max[0] > mMaxX) mMaxX = b.max[0];
        if (b.min[1] < mMinY) mMinY = b.min[1]; if (b.max[1] > mMaxY) mMaxY = b.max[1];
        if (b.min[2] < mMinZ) mMinZ = b.min[2]; if (b.max[2] > mMaxZ) mMaxZ = b.max[2];
      }

      for (const [attrName, attrIdx] of attrEntries) {
        if (!Number.isSafeInteger(attrIdx) || (attrIdx as number) < 0 || (attrIdx as number) >= accessors.length) {
          throw new Error(`This GLB primitive attribute "${attrName}" references an invalid accessor.`);
        }
        if (posCount !== undefined && accessors[attrIdx as number].count !== posCount) {
          throw new Error(`This GLB primitive attribute "${attrName}" count does not match POSITION count.`);
        }
      }
      const primTris = primitiveTriangles(prim as GltfPrimitive, accessors);
      const matSlot = typeof prim.material === 'number' ? prim.material : -1;
      meshMaterialSlots.add(matSlot);
      const passMult = matSlot >= 0 ? materialPassMult[matSlot] : 1;
      meshTriangles[mi] += primTris;
      meshDrawCalls[mi] += passMult;
      meshTrianglesPerView[mi] += primTris * passMult;
    }
    meshDistinctMaterialCount[mi] = meshMaterialSlots.size;
    for (const matSlot of meshMaterialSlots) {
      if (matSlot >= 0 && !fallbackMaterialSet.has(matSlot)) {
        meshActiveMaterials[mi].push(matSlot);
      }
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
    if (!isPlainObject(node)) {
      throw new Error(`This GLB contains an invalid node entry (${idx}).`);
    }
    if (node.name !== undefined && typeof node.name !== 'string') {
      throw new Error(`This GLB node (${idx}) has a non-string name.`);
    }
    if (node.skin !== undefined) {
      throw new Error('Skinned/rigged glTF nodes are not supported.');
    }
    if (node.mesh !== undefined && (!Number.isSafeInteger(node.mesh) || (node.mesh as number) < 0 || (node.mesh as number) >= meshes.length)) {
      throw new Error(`This GLB node (${idx}) references an invalid mesh.`);
    }
    if (node.children !== undefined && !Array.isArray(node.children)) {
      throw new Error(`This GLB node (${idx}) has an invalid children array.`);
    }
    for (const childIdx of (node.children as number[] | undefined) ?? []) {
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
  let rawDrawCalls = 0;
  let rawTrianglesPerView = 0;
  const activeMeshVisited = new Uint8Array(meshes.length);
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
  if (
    activeScene !== undefined &&
    (!isPlainObject(activeScene)
      || (activeScene.nodes !== undefined && !Array.isArray(activeScene.nodes))
      || (activeScene.name !== undefined && typeof activeScene.name !== 'string'))
  ) {
    throw new Error('This GLB has an invalid scene definition.');
  }
  const rootNodes = Array.isArray(activeScene?.nodes) ? activeScene!.nodes! : [];

  if (rootNodes.length > 0) {
    let visitedNodes = 0;
    const walk = (nodeIdx: number, parentMat: Mat4) => {
      if (++visitedNodes > MAX_USER_GLB_SCENE_NODE_VISITS) {
        throw new Error(`This GLB exceeds the ${MAX_USER_GLB_SCENE_NODE_VISITS} scene node instance limit.`);
      }
      if (!Number.isSafeInteger(nodeIdx) || nodeIdx < 0 || nodeIdx >= nodes.length) {
        throw new Error('This GLB scene references an invalid root node.');
      }
      const node = nodes[nodeIdx];
      const worldMat = mulMat4(parentMat, trsMat4(node));
      if (node.mesh !== undefined) {
        activeMeshVisited[node.mesh] = 1;
        triangles += meshTriangles[node.mesh];
        rawDrawCalls += meshDrawCalls[node.mesh];
        rawTrianglesPerView += meshTrianglesPerView[node.mesh];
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
    // Fallback when no scene roots are declared: GLTFLoader.loadScene builds an empty Group (0 rendered meshes,
    // clamped to 1 draw call by UserModelManager), while we keep the conservative mesh-sum for triangle cap & bounds.
    for (let mi = 0; mi < meshes.length; mi++) {
      triangles += meshTriangles[mi];
      const b = meshBounds[mi];
      if (b) expandBox(b, identityMat4());
    }
  }

  if (triangles > MAX_USER_GLB_TRIANGLES) {
    throw new Error(`This GLB has ${triangles.toLocaleString()} triangles (maximum is ${MAX_USER_GLB_TRIANGLES.toLocaleString()} per model).`);
  }

  let maxMaterialsPerMesh = 0;
  let multiMaterialMeshCount = 0;
  let worstMaterialMesh: { name: string; materials: number } | null = null;
  let splitSameMaterialMeshCount = 0;
  const activeMaterialSet = new Set<number>();
  for (let mi = 0; mi < meshes.length; mi++) {
    if (!activeMeshVisited[mi]) continue;
    const matCount = meshDistinctMaterialCount[mi];
    if (matCount > maxMaterialsPerMesh) {
      maxMaterialsPerMesh = matCount;
    }
    if (matCount > 1) {
      multiMaterialMeshCount++;
      if (!worstMaterialMesh || matCount > worstMaterialMesh.materials) {
        worstMaterialMesh = {
          name: sanitizeMeshLabel(meshes[mi].name, mi),
          materials: matCount,
        };
      }
    } else if (meshPrimitiveCount[mi] > 1) {
      splitSameMaterialMeshCount++;
    }
    for (const matSlot of meshActiveMaterials[mi]) {
      activeMaterialSet.add(matSlot);
    }
  }

  let doubleSidedBlendMaterialCount = 0;
  let maxTextureDim = 0;
  const activeUsedImages = new Uint8Array(images.length);
  for (const matIdx of activeMaterialSet) {
    if (materialPassMult[matIdx] === 2) {
      doubleSidedBlendMaterialCount++;
    }
    for (const texIdx of materialLoadedTextures[matIdx]) {
      if (resolvedTextureMaxDim[texIdx] > maxTextureDim) {
        maxTextureDim = resolvedTextureMaxDim[texIdx];
      }
      if (textureStdSource[texIdx] >= 0) activeUsedImages[textureStdSource[texIdx]] = 1;
      if (textureWebpSource[texIdx] >= 0) activeUsedImages[textureWebpSource[texIdx]] = 1;
      if (textureBasisSource[texIdx] >= 0) activeUsedImages[textureBasisSource[texIdx]] = 1;
    }
  }
  let unusedImageCount = 0;
  for (let i = 0; i < images.length; i++) {
    if (!activeUsedImages[i]) unusedImageCount++;
  }

  const drawCallsPerView = Math.max(1, rawDrawCalls);
  const trianglesPerView = Math.max(triangles, rawTrianglesPerView);

  const boundsKnown = Number.isFinite(minX);
  const rawBounds: ModelBounds = boundsKnown
    ? { min: [round4(minX), round4(minY), round4(minZ)], max: [round4(maxX), round4(maxY), round4(maxZ)] }
    : { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };

  const fallbackMaterialIndices = [...fallbackMaterialSet].sort((a, b) => a - b);
  const unsupportedMaterialExtensions = [...materialFallbackExtSet].sort();
  const warnings: string[] = [];
  if (fallbackMaterialIndices.length > 0) {
    const matCount = fallbackMaterialIndices.length;
    warnings.push(
      `${matCount} ${matCount === 1 ? 'material uses' : 'materials use'} unsupported glTF material ${unsupportedMaterialExtensions.length === 1 ? 'extension' : 'extensions'} (${unsupportedMaterialExtensions.join(', ')}) and will render with a visible amber fallback material.`,
    );
  }
  if (!boundsKnown) {
    warnings.push('Active scene contains no positioned mesh vertices — using a 1 × 1 × 1 m fallback bounding box.');
  }

  return {
    bytes: bytes.byteLength,
    triangles,
    meshes: meshes.length,
    primitives: totalPrimitives,
    materials: materials.length,
    nodes: nodes.length,
    textureCount: images.length,
    decodedTextureBytes,
    usesBasisTextures,
    meshoptViews,
    rawBounds,
    bounds: scaleBoundsByUnit(rawBounds, sourceUnit),
    boundsKnown,
    fallbackMaterialIndices,
    unsupportedMaterialExtensions,
    warnings,
    drawCallsPerView,
    trianglesPerView,
    maxMaterialsPerMesh,
    multiMaterialMeshCount,
    worstMaterialMesh,
    splitSameMaterialMeshCount,
    maxTextureDim,
    unusedImageCount,
    doubleSidedBlendMaterialCount,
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
