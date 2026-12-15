import type { CrowdModelId } from './crowdModels';

export const DETAILED_NEAR_DISTANCE_M = 18;
export const DETAILED_FAR_DISTANCE_M = 22;
export const DETAILED_HYSTERESIS_ADVANTAGE_M = 2;
export const DETAILED_EVAL_INTERVAL_MS = 250;
export const MAX_DETAILED_TRIANGLES = 1_200_000;
export const MAX_DETAILED_DRAW_CALLS = 96;
export const MAX_DETAILED_TEXTURE_BYTES = 384 * 1024 * 1024;
export const MAX_HUMAN_MANIFEST_ENTRIES = 256;
export const MAX_HUMAN_MANIFEST_BYTES = 224 * 1024;
export const MAX_HUMAN_GLB_BYTES = 3 * 1024 * 1024;
export const MAX_HUMAN_DIRECTORY_BYTES = 100 * 1024 * 1024;
export const DETAILED_SWAY_M = 0.025;
export const MIN_HUMAN_HEIGHT_M = 1.48;
export const MAX_HUMAN_HEIGHT_M = 2.6;
export const MAX_NEAR_HUMAN_TRIANGLES = 3500;
export const MAX_NEAR_HUMAN_TEXTURE_SIZE = 1024;
export const MAX_FAR_HUMAN_TRIANGLES = 700;
export const MAX_FAR_HUMAN_TEXTURE_SIZE = 256;

export type HumanLod = 'near' | 'far';
export type HumanAssetState = 'unrequested' | 'loading' | 'ready' | 'missing' | 'invalid';
export type HumanFallback = 'tier' | 'xr' | 'seated' | 'nonhuman' | 'phone' | 'pose' |
  'asset-missing' | 'asset-invalid' | 'clearance' | 'budget' | 'loading';
export type HumanDiagnosticFallback = HumanFallback | 'pending-frame';
export type Point = readonly [number, number, number];

export interface HumanGeometry {
  id: string;
  characterId: string;
  poseId: string;
  lod: HumanLod;
  sha256: string;
  byteLength: number;
  triangles: number;
  vertices: number;
  baseColorSize: [number, number];
  aabb: { min: Point; max: Point };
  maxXzRadiusM: number;
}

export interface HumanAsset extends HumanGeometry {
  license: 'CC0-1.0';
  file: string;
  materialCount: 1;
  primitiveCount: 1;
  alphaMode: 'OPAQUE';
  baseColorSize: [256 | 1024, 256 | 1024];
  normalSize: null;
}

const name = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const digest = /^[a-f0-9]{64}$/;
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const point = (value: unknown): value is Point => Array.isArray(value) && value.length === 3 &&
  value.every((number, axis) => typeof number === 'number' && Number.isFinite(number) &&
    number >= -2 && number <= (axis === 1 ? MAX_HUMAN_HEIGHT_M : 2));

export function humanAssetIdentity(value: unknown) {
  if (!record(value)) return null;
  const { id, characterId, poseId, lod } = value;
  if (typeof id !== 'string' || typeof characterId !== 'string' || typeof poseId !== 'string' ||
    id.length > 96 || !name.test(characterId) || !name.test(poseId) || (lod !== 'near' && lod !== 'far') ||
    id !== `${characterId}-${poseId}-${lod}`) return null;
  return { id, key: `${characterId}-${poseId}`, lod };
}

export function parseHumanAsset(value: unknown): HumanAsset | null {
  const identity = humanAssetIdentity(value);
  if (!identity || !record(value)) return null;
  const { file, sha256, byteLength, triangles, vertices, license, materialCount, primitiveCount,
    alphaMode, baseColorSize, normalSize, aabb, maxXzRadiusM } = value;
  const near = identity.lod === 'near';
  if (file !== identity.id + '.glb' || typeof sha256 !== 'string' || !digest.test(sha256) ||
    !integer(byteLength, 32, MAX_HUMAN_GLB_BYTES) || !integer(triangles, near ? 1500 : 300, near ? MAX_NEAR_HUMAN_TRIANGLES : MAX_FAR_HUMAN_TRIANGLES) ||
    !integer(vertices, 3, triangles * 3) || license !== 'CC0-1.0' || materialCount !== 1 ||
    primitiveCount !== 1 || alphaMode !== 'OPAQUE' || normalSize !== null ||
    !Array.isArray(baseColorSize) || baseColorSize.length !== 2 || baseColorSize[0] !== baseColorSize[1] ||
    baseColorSize[0] !== (near ? MAX_NEAR_HUMAN_TEXTURE_SIZE : MAX_FAR_HUMAN_TEXTURE_SIZE) ||
    // Far decimation can shift the lowest vertex by a few millimetres.
    !record(aabb) || !point(aabb.min) || !point(aabb.max) || Math.abs(aabb.min[1]) > (near ? 1e-4 : 0.01) ||
    aabb.max[1] - aabb.min[1] < MIN_HUMAN_HEIGHT_M || aabb.max[1] - aabb.min[1] > MAX_HUMAN_HEIGHT_M ||
    aabb.min.some((min, axis) => min >= (aabb.max as Point)[axis]) ||
    typeof maxXzRadiusM !== 'number' || !Number.isFinite(maxXzRadiusM) || maxXzRadiusM < 0.12 ||
    maxXzRadiusM > 1) return null;
  return value as unknown as HumanAsset;
}

export function humanAssetUrl(base: string, location: string, file: string) {
  if (file !== 'manifest.json' && !/^[a-z0-9]+(?:-[a-z0-9]+)*\.glb$/.test(file)) {
    throw new Error('Invalid detailed human asset filename');
  }
  const page = new URL(location);
  const directory = new URL('models/humans/', new URL(base.endsWith('/') ? base : base + '/', page));
  if (directory.protocol !== page.protocol || directory.host !== page.host || directory.username || directory.password) {
    throw new Error('Detailed human assets must use the app origin');
  }
  return new URL(file, directory).href;
}

export function readHumanRenderer(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    if (typeof renderer === 'string' && renderer.trim()) return renderer;
  } catch {
    // Browsers can restrict access to unmasked renderer information.
  }
  try {
    const renderer = gl.getParameter(gl.RENDERER);
    return typeof renderer === 'string' ? renderer.trim() : '';
  } catch {
    return '';
  }
}

export function isSoftwareHumanRenderer(renderer: string) {
  return !renderer || /swiftshader|llvmpipe|softpipe|software|swrast|lavapipe|warp|basic render/i.test(renderer);
}

export function humanSuppression(tier: string, renderer: string, xr: boolean, testOverride = false) {
  if (tier !== 'high' || (!testOverride && isSoftwareHumanRenderer(renderer))) return 'tier';
  return xr ? 'xr' : null;
}

export function humanRandom(seed: number, domain: 'variant' | 'yaw' | 'scale', id: string) {
  let hash = seed ^ 0x811c9dc5;
  for (const char of `${domain}\0${id}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x1_0000_0000;
}

export function humanMipBytes(width: number, height: number) {
  let bytes = 0;
  while (true) {
    bytes += width * height * 4;
    if (width === 1 && height === 1) return bytes;
    width = Math.max(1, width >> 1);
    height = Math.max(1, height >> 1);
  }
}

export interface HumanCandidate {
  id: string;
  x: number;
  y: number;
  z: number;
  proceduralRadius: number;
  seated: boolean;
  human: boolean;
  modelId?: CrowdModelId;
  phone: boolean;
  standing: boolean;
  detailedVariant?: string;
  customVariant?: string;
}

export function isCostumeVariant(key: string) {
  return key.startsWith('costume-');
}

export function detailedVariant(person: HumanCandidate, variants: readonly string[], seed: number) {
  if (person.customVariant) return person.customVariant;
  if (person.detailedVariant) return person.detailedVariant;
  if (person.human) return variants[Math.floor(humanRandom(seed, 'variant', person.id) * variants.length)];
  return person.modelId ? `costume-${person.modelId}-relaxed` : undefined;
}

export interface HumanRect { minX: number; maxX: number; minZ: number; maxZ: number }
export interface HumanClearance extends HumanRect {
  ceiling: number;
  exclusions: readonly HumanRect[];
}

interface Version {
  state: HumanAssetState;
  asset: HumanGeometry | null;
  atlasKey?: string;
}
export interface HumanPromotion {
  asset: HumanGeometry;
  scale: number;
  horizontalScale: number;
  yaw: number;
  radius: number;
}

const rectDistance = (x: number, z: number, rect: HumanRect) =>
  Math.hypot(x - Math.max(rect.minX, Math.min(x, rect.maxX)), z - Math.max(rect.minZ, Math.min(z, rect.maxZ)));

export function selectDetailedHumans(params: {
  candidates: readonly HumanCandidate[];
  camera: { x: number; y: number; z: number };
  current: ReadonlyMap<string, HumanPromotion>;
  variants: readonly string[];
  sharedPoses?: ReadonlyMap<string, string>;
  versions: ReadonlyMap<string, Version>;
  manifest: HumanAssetState;
  seed: number;
  clearance: HumanClearance;
  standingSlotRadius: number;
  suppression: 'tier' | 'xr' | null;
  triangleLimit?: number;
  drawLimit?: number;
  residentAtlasBytes?: ReadonlyMap<string, number>;
  textureLimit?: number;
}) {
  const { candidates, camera, current, variants, versions, manifest, seed, clearance, standingSlotRadius, suppression } = params;
  const promotions = new Map<string, HumanPromotion>();
  const reasons = new Map<string, HumanFallback>();
  const fallback: Partial<Record<HumanFallback, number>> = {};
  const batches: Record<string, number> = {};
  let triangles = 0;
  let draws = 0;
  const atlasBytes = new Map(params.residentAtlasBytes);
  const atlasKeys = new Set(atlasBytes.keys());
  const textureLimit = params.textureLimit ?? MAX_DETAILED_TEXTURE_BYTES;
  let textureBytes = [...atlasBytes.values()].reduce((total, bytes) => total + bytes, 0);
  const triangleLimit = params.triangleLimit ?? MAX_DETAILED_TRIANGLES;
  const drawLimit = params.drawLimit ?? MAX_DETAILED_DRAW_CALLS;
  const clearsVenue = (person: HumanCandidate, radius: number, height: number) => {
    const { x, y, z } = person;
    return Math.abs(y) <= 1e-4 && x - radius >= clearance.minX && x + radius <= clearance.maxX &&
      z - radius >= clearance.minZ && z + radius <= clearance.maxZ && y + height <= clearance.ceiling &&
      clearance.exclusions.every(rect => rectDistance(x, z, rect) >= radius);
  };
  const reservableSlots = new Set<string>();
  const clearsNeighbors = (person: HumanCandidate, radius: number) => {
    const reserveSlots = radius >= standingSlotRadius;
    return candidates.every(other => {
      if (other === person) return true;
      const dx = person.x - other.x;
      const dz = person.z - other.z;
      const reserved = reserveSlots && reservableSlots.has(other.id)
        ? Math.max(standingSlotRadius, other.proceduralRadius)
        : other.proceduralRadius;
      const spacing = radius + (promotions.get(other.id)?.radius ?? reserved);
      return Math.abs(dx) >= spacing || Math.abs(dz) >= spacing || dx * dx + dz * dz >= spacing * spacing;
    });
  };
  const admit = (id: string, promotion: HumanPromotion, atlasKey: string | undefined, ready: boolean, maxDraws: number) => {
    const asset = promotion.asset;
    const old = promotions.get(id)?.asset;
    const losesDraw = old && batches[old.id] === 1 ? 1 : 0;
    const gainsDraw = batches[asset.id] ? 0 : 1;
    const nextTriangles = triangles + asset.triangles - (old?.triangles ?? 0);
    const nextDraws = draws + gainsDraw - losesDraw;
    const addedBytes = atlasKey !== undefined && !atlasKeys.has(atlasKey)
      ? humanMipBytes(...asset.baseColorSize) : 0;
    if (nextTriangles > triangleLimit || nextDraws > maxDraws || textureBytes + addedBytes > textureLimit) return 'budget';
    if (!ready) return 'loading';
    if (atlasKey !== undefined) atlasKeys.add(atlasKey);
    textureBytes += addedBytes;
    if (old && --batches[old.id] === 0) delete batches[old.id];
    batches[asset.id] = (batches[asset.id] ?? 0) + 1;
    promotions.set(id, promotion);
    triangles = nextTriangles;
    draws = nextDraws;
    return null;
  };
  const ranked = candidates.map(person => {
    const distance = Math.hypot(person.x - camera.x, person.y + 1 - camera.y, person.z - camera.z);
    const score = distance - (current.has(person.id) ? DETAILED_HYSTERESIS_ADVANTAGE_M : 0);
    return { person, distance, score };
  }).sort((a, b) => a.score - b.score || (a.person.id < b.person.id ? -1 : 1));

  const eligible = [];
  const countFallback = (id: string, reason: HumanFallback) => {
    reasons.set(id, reason);
    fallback[reason] = (fallback[reason] ?? 0) + 1;
  };
  for (const { person, distance } of ranked) {
    const variant = params.sharedPoses?.get(person.id) ?? detailedVariant(person, variants, seed) ?? '';
    const nearVersion = versions.get(`${variant}-near`);
    const farVersion = versions.get(`${variant}-far`);
    const hasCostume = variant && (manifest !== 'ready' || nearVersion || farVersion);
    const reason = suppression ?? (person.seated ? 'seated' : !person.human && !hasCostume ? 'nonhuman' :
      person.phone ? 'phone' : !person.standing ? 'pose' : null);
    if (reason) {
      countFallback(person.id, reason);
      continue;
    }
    const { id } = person;
    if ([nearVersion, farVersion].some(version => version?.asset &&
      version.state !== 'missing' && version.state !== 'invalid')) reservableSlots.add(id);
    const incumbentNear = current.get(id)?.asset.lod === 'near';
    const preferNear = incumbentNear ? distance < DETAILED_FAR_DISTANCE_M : distance <= DETAILED_NEAR_DISTANCE_M;
    const scale = person.human && !person.customVariant ? 0.96 + 0.08 * humanRandom(seed, 'scale', id) : 1;
    const yaw = person.customVariant ? 0 : 0.28 * (humanRandom(seed, 'yaw', id) - 0.5);
    const tryLod = (lod: HumanLod, maxDraws = drawLimit): HumanFallback | null => {
      const version = lod === 'near' ? nearVersion : farVersion;
      const state = person.customVariant || manifest === 'ready' ? version?.state ?? 'missing' : manifest;
      if (state === 'missing') return 'asset-missing';
      if (state === 'invalid') return 'asset-invalid';
      const asset = version?.asset;
      let horizontalScale = scale;
      let radius = asset ? asset.maxXzRadiusM * scale + DETAILED_SWAY_M : person.proceduralRadius;
      if (!clearsVenue(person, radius, (asset?.aabb.max[1] ?? 1.98) * scale)) return 'clearance';
      if (!clearsNeighbors(person, radius)) {
        // Keep wide costumed silhouettes at full size where there is room. In packed rows,
        // fit the model's measured horizontal radius to one standing slot at the same height.
        if (!asset || radius <= standingSlotRadius || !clearsNeighbors(person, standingSlotRadius)) return 'clearance';
        horizontalScale = (standingSlotRadius - DETAILED_SWAY_M) / asset.maxXzRadiusM;
        radius = standingSlotRadius;
      }
      return asset ? admit(id, { asset, scale, horizontalScale, yaw, radius }, version?.atlasKey,
        state === 'ready', maxDraws) : 'loading';
    };
    eligible.push({ person, variant, preferNear, tryLod });
  }

  // Reserve far coverage across the crowd before spending capacity on near detail.
  for (const { person, preferNear, tryLod } of eligible) {
    const reason = tryLod('far');
    if (!preferNear && reason) countFallback(person.id, reason);
  }
  const attemptedSwaps = new Set<string>();
  for (const { person, variant, preferNear, tryLod } of eligible) {
    if (!preferNear || promotions.get(person.id)?.asset.lod === 'near') continue;
    let reason = tryLod('near');
    const farId = `${variant}-far`;
    const nearId = `${variant}-near`;
    // At the draw cap, replace a whole far batch when all its members can use near.
    if (reason === 'budget' && draws === drawLimit && !batches[nearId] &&
        batches[farId] > 1 && !attemptedSwaps.has(variant)) {
      attemptedSwaps.add(variant);
      const members = eligible.filter(item => promotions.get(item.person.id)?.asset.id === farId);
      if (members.every(item => item.preferNear)) {
        const previous = members.map(item => promotions.get(item.person.id)!);
        const previousTriangles = triangles;
        const previousTextureBytes = textureBytes;
        const previousAtlases = new Set(atlasKeys);
        if (members.some(item => item.tryLod('near', drawLimit + 1))) {
          members.forEach((item, index) => promotions.set(item.person.id, previous[index]));
          batches[farId] = members.length;
          delete batches[nearId];
          triangles = previousTriangles;
          textureBytes = previousTextureBytes;
          draws = drawLimit;
          for (const key of atlasKeys) if (!previousAtlases.has(key)) atlasKeys.delete(key);
        } else if (!promotions.has(person.id)) {
          reason = tryLod('near');
        }
      }
    }
    if (reason && !promotions.has(person.id)) countFallback(person.id, reason);
  }
  return { promotions, fallback, reasons, batches, triangles, draws, atlasKeys };
}
