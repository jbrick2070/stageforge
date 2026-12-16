import type { PlanPoint, RigConfig } from '../types/show';
import type { StageLayoutModel } from './showFile';
import { stageSurfaceHeight } from './stageDesign';
import { widthAxis } from './studioGeometryCore';

const round3 = (n: number) => Number(n.toFixed(3));
const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min);
const safeScale = (n: number) => round3(clamp(n, 0.001, 1000));

export function stageModelTemplateKey(model: Pick<StageLayoutModel, 'assetSha256' | 'role'>): string {
  return model.role === 'performer' ? `performer:${model.assetSha256}` : model.assetSha256;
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
