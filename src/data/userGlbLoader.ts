/** Dedicated dynamic-import facade so offline XR PWA precaches userGlb validation and parser without pulling them into startup. */
import { getCachedAsset } from './assetCache';
import { validateUserGlb, type ModelSourceUnit } from './userGlb';
import { collectAndCalibrateTemplate, type CachedTemplate } from '../engine/userGlbTemplate';
import { parseUserGlbScene } from '../engine/userGlbParse';
import type { ModelBytesResolver } from '../engine/userModels';
export { validateUserGlb };

type TemplateLoad = {
  priority: () => number;
  run: () => Promise<CachedTemplate | null>;
  resolve: (template: CachedTemplate | null) => void;
  reject: (error: unknown) => void;
};
const templateQueues = new WeakMap<object, TemplateLoad[]>();

/** Keep the reservation for a decode until it really finishes, even after the caller aborts. */
export function queueUserGlbLoad(owner: object, priority: TemplateLoad['priority'], run: TemplateLoad['run']) {
  let queue = templateQueues.get(owner);
  if (!queue) {
    const pending: TemplateLoad[] = [];
    queue = pending;
    templateQueues.set(owner, pending);
    queueMicrotask(async () => {
      while (pending.length) {
        pending.sort((a, b) => a.priority() - b.priority());
        const job = pending.shift()!;
        try { job.resolve(await job.run()); }
        catch (err) { job.reject(err); }
      }
      templateQueues.delete(owner);
    });
  }
  return new Promise<CachedTemplate | null>((resolve, reject) => queue.push({ priority, run, resolve, reject }));
}

async function readTemplateBytes(
  digest: string,
  resolveBytes: ModelBytesResolver,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  if (signal.aborted) return undefined;
  let cancelRead = () => {};
  const cancelled = new Promise<undefined>(resolve => { cancelRead = () => resolve(undefined); });
  signal.addEventListener('abort', cancelRead, { once: true });
  try {
    const read = async () => {
      const bytes = await resolveBytes(digest);
      if (signal.aborted) return undefined;
      return bytes ?? (await getCachedAsset(digest))?.bytes;
    };
    return await Promise.race([read(), cancelled]);
  } finally {
    signal.removeEventListener('abort', cancelRead);
  }
}

export async function loadUserGlbTemplate(
  digest: string,
  resolveBytes: ModelBytesResolver,
  signal: AbortSignal,
  remainingTextureBytes: () => number,
): Promise<CachedTemplate | null> {
  const bytes = await readTemplateBytes(digest, resolveBytes, signal);
  if (!bytes || signal.aborted) return null;
  const stats = validateUserGlb(bytes, 'm');
  // This serial job reserves its decoded bytes until the template is retained or disposed.
  if (stats.decodedTextureBytes > remainingTextureBytes()) {
    throw new Error('Custom 3D models exceed the 64 MiB decoded texture memory budget.');
  }
  const scene = await parseUserGlbScene(bytes, stats);
  return collectAndCalibrateTemplate(digest, scene, stats.triangles, stats.decodedTextureBytes, stats.fallbackMaterialIndices.length);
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
    const observed = new Map<string, { fallback: boolean; invalid: boolean } | null>();
    for (const m of models) {
      if (loadErrors?.[m.assetSha256]) {
        placeholderNames.push(`${m.name} (${loadErrors[m.assetSha256]})`);
        continue;
      }
      const digest = m.assetSha256;
      if (!observed.has(digest)) {
        const bytes = resolveBytes?.(digest) ?? (await getCachedAsset(digest))?.bytes;
        let verdict = bytes ? validatedDigestHealthCache.get(digest) : undefined;
        if (bytes && !verdict) {
          try {
            const stats = validateUserGlb(bytes, 'm');
            verdict = { fallback: stats.fallbackMaterialIndices.length > 0, invalid: false };
          } catch {
            verdict = { fallback: false, invalid: true };
          }
          if (validatedDigestHealthCache.size >= 128) {
            const oldest = validatedDigestHealthCache.keys().next().value;
            if (oldest !== undefined) validatedDigestHealthCache.delete(oldest);
          }
          validatedDigestHealthCache.set(digest, verdict);
        }
        observed.set(digest, verdict ?? null);
      }
      const verdict = observed.get(digest);
      if (!verdict) {
        placeholderNames.push(`${m.name} (not cached)`);
      } else if (verdict.invalid) {
        placeholderNames.push(`${m.name} (exceeds current GLB limits)`);
      } else if (verdict.fallback) {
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
