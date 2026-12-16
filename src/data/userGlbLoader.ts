/** Dedicated dynamic-import facade so offline XR PWA precaches userGlb validation and parser without pulling them into startup. */
import { getCachedAsset } from './assetCache';
import { inspectHumanGlb } from './detailedHumanGlb';
import type { StageLayoutModel } from './showFile';
import { stageModelTemplateKey } from './stageModelsCore';
import { UserGlbDecoderUnavailable, validateUserGlb, type ModelSourceUnit, type ValidatedUserGlb } from './userGlb';
import { collectAndCalibrateTemplate, type CachedTemplate } from '../engine/userGlbTemplate';
import { parseUserGlbScene } from '../engine/userGlbParse';
import type { WebGLRenderer } from 'three';
import type { ModelBytesResolver } from '../engine/userModels';
export { validateUserGlb };

async function decodeCompressedGeometry(bytes: Uint8Array, views: ValidatedUserGlb['meshoptViews']) {
  const { decodeMeshoptViews } = await import('../engine/userGlbMeshopt').catch(cause => {
    throw new UserGlbDecoderUnavailable('The local Meshopt decoder could not load.', { cause });
  });
  return decodeMeshoptViews(bytes, views);
}

export async function inspectUserGlb(bytes: Uint8Array, unit: ModelSourceUnit = 'm', role?: StageLayoutModel['role']) {
  if (role === 'performer') validatePerformer(bytes);
  const stats = validateUserGlb(bytes, unit);
  if (!stats.meshoptViews.length) return stats;
  const decodedViews = await decodeCompressedGeometry(bytes, stats.meshoptViews);
  return validateUserGlb(bytes, unit, decodedViews);
}

function validatePerformer(bytes: Uint8Array) {
  try {
    inspectHumanGlb(bytes);
  } catch (cause) {
    throw new Error('Performer GLB must be a grounded, metre-scale figure with one opaque textured mesh, up to 3 MiB, 3,500 triangles, and a 1024 px square PNG atlas.', { cause });
  }
}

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
  renderer?: WebGLRenderer,
  role?: StageLayoutModel['role'],
): Promise<CachedTemplate | null> {
  const bytes = await readTemplateBytes(digest, resolveBytes, signal);
  if (!bytes || signal.aborted) return null;
  if (role === 'performer') validatePerformer(bytes);
  let stats = validateUserGlb(bytes);
  // This serial job reserves its decoded bytes until the template is retained or disposed.
  if (stats.decodedTextureBytes > remainingTextureBytes()) {
    throw new Error('Custom 3D models exceed the 64 MiB decoded texture memory budget.');
  }
  let decodedViews: ReadonlyMap<number, Uint8Array<ArrayBuffer>> | undefined;
  if (stats.meshoptViews.length) {
    decodedViews = await decodeCompressedGeometry(bytes, stats.meshoptViews);
    stats = validateUserGlb(bytes, 'm', decodedViews);
  }
  if (signal.aborted) return null;
  const scene = await parseUserGlbScene(bytes, stats, decodedViews, renderer, signal);
  if (!scene) return null;
  return collectAndCalibrateTemplate(
    stageModelTemplateKey({ assetSha256: digest, role }), scene, stats.triangles, stats.decodedTextureBytes,
    stats.fallbackMaterialIndices.length, role,
  );
}

type ModelHealth = { fallback: boolean; error?: string };
const validatedDigestHealthCache = new Map<string, ModelHealth>();

export async function summarizeStageModelsHealth(
  models: ReadonlyArray<Pick<StageLayoutModel, 'name' | 'assetSha256' | 'role'>>,
  resolveBytes?: (digest: string) => Uint8Array | undefined,
  loadErrors?: Readonly<Record<string, string>>,
): Promise<string | null> {
  try {
    if (!models.length) return null;
    const placeholderNames: string[] = [];
    const fallbackNames: string[] = [];
    const observed = new Map<string, ModelHealth | null>();
    for (const m of models) {
      const key = stageModelTemplateKey(m);
      if (loadErrors?.[key]) {
        placeholderNames.push(`${m.name} (${loadErrors[key]})`);
        continue;
      }
      const digest = m.assetSha256;
      if (!observed.has(key)) {
        const bytes = resolveBytes?.(digest) ?? (await getCachedAsset(digest))?.bytes;
        let verdict = bytes ? validatedDigestHealthCache.get(key) : undefined;
        if (bytes && !verdict) {
          let retryable = false;
          try {
            const stats = await inspectUserGlb(bytes, 'm', m.role);
            verdict = { fallback: stats.fallbackMaterialIndices.length > 0 };
          } catch (error) {
            retryable = error instanceof UserGlbDecoderUnavailable;
            verdict = {
              fallback: false,
              error: error instanceof UserGlbDecoderUnavailable ? error.message : 'exceeds current GLB limits',
            };
          }
          if (!retryable) {
            if (validatedDigestHealthCache.size >= 128) {
              const oldest = validatedDigestHealthCache.keys().next().value;
              if (oldest !== undefined) validatedDigestHealthCache.delete(oldest);
            }
            validatedDigestHealthCache.set(key, verdict);
          }
        }
        observed.set(key, verdict ?? null);
      }
      const verdict = observed.get(key);
      if (!verdict) {
        placeholderNames.push(`${m.name} (not cached)`);
      } else if (verdict.error) {
        placeholderNames.push(`${m.name} (${verdict.error})`);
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
