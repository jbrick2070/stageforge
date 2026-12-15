import type { PlanPoint, RigConfig } from '../types/show';
import { createBundleAsset, type BundleAssetInput } from './bundleAssets';
import type { NativeStage, StageLayoutModel } from './showFile';
import { stageSurfaceHeight } from './stageDesign';
import { ensureNativeStage, hasLayoutContent, widthAxis } from './studioGeometry';
import { MODEL_UNIT_SCALE, scaleBoundsByUnit, type ModelBounds, type ModelSourceUnit } from './userGlbConstants';

export const MAX_STAGE_MODELS = 64;

export function stageModelTemplateKey(model: Pick<StageLayoutModel, 'assetSha256' | 'role'>): string {
  return model.role === 'performer' ? `performer:${model.assetSha256}` : model.assetSha256;
}

const round3 = (n: number) => Number(n.toFixed(3));
const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min);
const coord = (n: number) => round3(clamp(n, -10000, 10000));
const deg = (n: number) => round3(clamp(n, -360, 360));
const safeScale = (n: number) => round3(clamp(n, 0.001, 1000));

function sanitizeModelName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
  return cleaned || 'Custom 3D model';
}

export function sanitizeStageModel(model: StageLayoutModel): StageLayoutModel {
  const cleanVec = (v: readonly [number, number, number]): [number, number, number] => [
    coord(v[0]),
    coord(v[1]),
    coord(v[2]),
  ];
  const min = cleanVec(model.bounds.min);
  const max = cleanVec(model.bounds.max);
  return {
    id: model.id,
    name: sanitizeModelName(model.name),
    assetSha256: model.assetSha256.toLowerCase(),
    ...(model.role === 'performer' ? { role: model.role } : {}),
    x: coord(model.x),
    y: coord(model.y),
    z: coord(model.z),
    yaw: deg(model.yaw),
    pitch: deg(model.pitch),
    roll: deg(model.roll),
    scale: safeScale(model.scale),
    sourceUnit: model.sourceUnit,
    autoGround: Boolean(model.autoGround),
    bounds: {
      min: [Math.min(min[0], max[0]), Math.min(min[1], max[1]), Math.min(min[2], max[2])],
      max: [Math.max(min[0], max[0]), Math.max(min[1], max[1]), Math.max(min[2], max[2])],
    },
  };
}

/**
 * Recompute stored `bounds` (in metres) when the user switches `sourceUnit` on an already-placed model.
 */
export function convertModelBoundsUnit(
  bounds: ModelBounds,
  fromUnit: ModelSourceUnit,
  toUnit: ModelSourceUnit,
): ModelBounds {
  if (fromUnit === toUnit) return bounds;
  const ratio = MODEL_UNIT_SCALE[toUnit] / MODEL_UNIT_SCALE[fromUnit];
  const raw: ModelBounds = {
    min: [bounds.min[0] * ratio, bounds.min[1] * ratio, bounds.min[2] * ratio],
    max: [bounds.max[0] * ratio, bounds.max[1] * ratio, bounds.max[2] * ratio],
  };
  return scaleBoundsByUnit(raw, 'm');
}

/**
 * Displayed W × D × H dimensions in metres after applying `scale` (before rotation).
 */
export function modelScaledDimensions(model: Pick<StageLayoutModel, 'bounds' | 'scale'>): {
  width: number;
  depth: number;
  height: number;
} {
  const s = safeScale(model.scale);
  return {
    width: round3(Math.max(0.01, (model.bounds.max[0] - model.bounds.min[0]) * s)),
    depth: round3(Math.max(0.01, (model.bounds.max[2] - model.bounds.min[2]) * s)),
    height: round3(Math.max(0.01, (model.bounds.max[1] - model.bounds.min[1]) * s)),
  };
}

/**
 * World Y coordinate of the model's base (bottom of bounding box when auto-grounded, or origin when manual).
 */
export function modelWorldY(rig: RigConfig, model: Pick<StageLayoutModel, 'x' | 'y' | 'z' | 'autoGround'>): number {
  return model.autoGround ? round3(stageSurfaceHeight(rig, model.x, model.z) + model.y) : round3(model.y);
}

/**
 * 2D plan footprint polygon (4 world XZ corners) derived from stored `bounds`, `scale`, and `yaw`.
 * Works in Node and browser without needing to re-parse the GLB.
 */
export function modelPlanFootprint(model: Pick<StageLayoutModel, 'x' | 'z' | 'yaw' | 'scale' | 'bounds'>): PlanPoint[] {
  const s = safeScale(model.scale);
  const minX = model.bounds.min[0] * s;
  const maxX = model.bounds.max[0] * s;
  const minZ = model.bounds.min[2] * s;
  const maxZ = model.bounds.max[2] * s;
  const halfW = Math.max(0.15, (maxX - minX) / 2);
  const halfD = Math.max(0.15, (maxZ - minZ) / 2);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const axis = widthAxis(model.yaw);
  const corners: Array<[number, number]> = [
    [cx - halfW, cz - halfD],
    [cx + halfW, cz - halfD],
    [cx + halfW, cz + halfD],
    [cx - halfW, cz + halfD],
  ];
  return corners.map(([lx, lz]) => ({
    x: round3(model.x + lx * axis.x - lz * axis.z),
    z: round3(model.z + lx * axis.z + lz * axis.x),
  }));
}

export function createStageModel(params: {
  name: string;
  assetSha256: string;
  bounds: ModelBounds;
  role?: StageLayoutModel['role'];
  x?: number;
  y?: number;
  z?: number;
  sourceUnit?: ModelSourceUnit;
  scale?: number;
  autoGround?: boolean;
}): StageLayoutModel {
  return sanitizeStageModel({
    id: crypto.randomUUID().toUpperCase(),
    name: params.name.replace(/\.glb$/i, ''),
    assetSha256: params.assetSha256,
    role: params.role,
    x: params.x ?? 0,
    y: params.y ?? 0,
    z: params.z ?? 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    scale: params.scale ?? 1,
    sourceUnit: params.sourceUnit ?? 'm',
    autoGround: params.autoGround ?? true,
    bounds: params.bounds,
  });
}

export function setLayoutModels(
  rig: RigConfig,
  stage: NativeStage | undefined,
  models: StageLayoutModel[],
): NativeStage {
  const next = ensureNativeStage(rig, stage);
  const layout = { ...next.layout };
  const cleaned = models.slice(0, MAX_STAGE_MODELS).map(sanitizeStageModel);
  if (cleaned.length > 0) layout.models = cleaned;
  else delete layout.models;
  if (hasLayoutContent(layout)) next.layout = layout;
  else delete next.layout;
  return next;
}

export function upsertStageModel(
  rig: RigConfig,
  stage: NativeStage | undefined,
  model: StageLayoutModel,
): NativeStage {
  const existing = stage?.layout?.models ?? [];
  const index = existing.findIndex(m => m.id === model.id);
  const nextList = index >= 0
    ? existing.map((m, i) => (i === index ? model : m))
    : [...existing, model];
  return setLayoutModels(rig, stage, nextList);
}

export function removeStageModel(
  rig: RigConfig,
  stage: NativeStage | undefined,
  id: string,
): NativeStage {
  const existing = stage?.layout?.models ?? [];
  const next = setLayoutModels(rig, stage, existing.filter(m => m.id !== id));
  if (next.organization) {
    const key = `model:${id}`;
    next.organization = {
      ...next.organization,
      members: next.organization.members.filter(member => member.object !== key),
    };
  }
  return next;
}

/**
 * Create a verified `BundleAssetInput` via `createBundleAsset` following Fable's `venue-prop-glb`
 * convention: `id === sha256`, `required: false`.
 */
export async function createModelGlbBundleAsset(
  fileName: string,
  bytes: Uint8Array,
  digest: string,
): Promise<BundleAssetInput> {
  const safeBase = fileName.split(/[\\/]/).pop()?.replace(/[^\w.-]/g, '_') || `${digest.slice(0, 12)}.glb`;
  const cleanName = safeBase.toLowerCase().endsWith('.glb') ? safeBase : `${safeBase}.glb`;
  return createBundleAsset({
    id: digest,
    role: 'venue-prop-glb',
    name: cleanName,
    mime: 'model/gltf-binary',
    required: false,
    provenance: {
      source: 'stage-designer-glb',
      importedAt: new Date().toISOString(),
      originalName: fileName.split(/[\\/]/).pop() || cleanName,
    },
  }, bytes);
}
