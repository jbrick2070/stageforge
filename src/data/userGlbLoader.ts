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

const validatedDigestHealthCache = new Map<string, { fallback: boolean; invalid: boolean }>();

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
      const unit = m.sourceUnit ?? 'm';
      const cacheKey = `${m.assetSha256}:${unit}`;
      let cachedVerdict = validatedDigestHealthCache.get(cacheKey);
      if (!cachedVerdict) {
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
          const stats = validateUserGlb(bytes, unit);
          cachedVerdict = { fallback: stats.fallbackMaterialIndices.length > 0, invalid: false };
        } catch {
          cachedVerdict = { fallback: false, invalid: true };
        }
        if (validatedDigestHealthCache.size >= 128) {
          const oldest = validatedDigestHealthCache.keys().next().value;
          if (oldest !== undefined) validatedDigestHealthCache.delete(oldest);
        }
        validatedDigestHealthCache.set(cacheKey, cachedVerdict);
      }
      if (cachedVerdict.invalid) {
        placeholderNames.push(`${m.name} (exceeds current GLB limits)`);
      } else if (cachedVerdict.fallback) {
        fallbackNames.push(m.name);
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
