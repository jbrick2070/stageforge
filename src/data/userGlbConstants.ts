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
