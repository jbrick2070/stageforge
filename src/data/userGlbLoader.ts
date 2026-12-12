/** Dedicated dynamic-import facade so offline XR PWA precaches userGlb validation and parser without pulling them into startup. */
import { getCachedAsset } from './assetCache';
import { validateUserGlb, type ModelSourceUnit } from './userGlb';
import { parseUserGlbScene } from '../engine/userGlbParse';
export { validateUserGlb };

export async function loadValidatedUserGlb(bytes: Uint8Array) {
  const stats = validateUserGlb(bytes, 'm');
  const scene = await parseUserGlbScene(bytes, stats);
  return { stats, scene };
}

export async function summarizeStageModelsHealth(
  models: ReadonlyArray<{ name: string; assetSha256: string; sourceUnit?: ModelSourceUnit }>,
  resolveBytes?: (digest: string) => Uint8Array | undefined,
  loadErrors?: Readonly<Record<string, string>>,
): Promise<string | null> {
  try {
    if (!models.length) return null;
    const placeholderNames: string[] = [];
    const fallbackNames: string[] = [];
    for (const m of models) {
      if (loadErrors?.[m.assetSha256]) {
        placeholderNames.push(`${m.name} (${loadErrors[m.assetSha256]})`);
        continue;
      }
      let bytes = resolveBytes?.(m.assetSha256);
      if (!bytes) {
        const cached = await getCachedAsset(m.assetSha256);
        bytes = cached?.bytes;
      }
      if (!bytes) {
        placeholderNames.push(`${m.name} (not cached)`);
        continue;
      }
      try {
        const stats = validateUserGlb(bytes, m.sourceUnit ?? 'm');
        if (stats.fallbackMaterialIndices.length > 0) {
          fallbackNames.push(m.name);
        }
      } catch {
        placeholderNames.push(`${m.name} (exceeds current GLB limits)`);
      }
    }
    const parts: string[] = [];
    if (placeholderNames.length > 0) {
      parts.push(`Placeholder 3D models: ${placeholderNames.join(', ')}.`);
    }
    if (fallbackNames.length > 0) {
      parts.push(`Amber fallback material on: ${fallbackNames.join(', ')}.`);
    }
    return parts.length > 0 ? parts.join(' ') : null;
  } catch {
    return null;
  }
}
