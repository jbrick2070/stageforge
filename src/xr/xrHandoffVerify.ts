import {
  deleteXrHandoff,
  getCachedAsset,
  type XrHandoffRecord,
} from '../data/assetCache';
import { isBundleDigest } from '../data/bundleAssets';
import { clampXrShowState } from '../data/demoLooks';
import { parseShowFile } from '../data/showFile';
import {
  defaultSignalTowerWalk,
  verifyXrHandoffEnvelope,
  type ResolvedXrWalk,
} from './xrHandoff';

/**
 * Validate a raw `XrHandoffRecord` end-to-end: envelope checks (shape, TTL, future-date skew,
 * size cap, required SHA-256 digest, asset digest syntax) followed by full canonical
 * `parseShowFile` validation. Lives in a dynamically imported module so default Signal Tower
 * XR startup never parses the 21 show schemas.
 */
export async function verifyXrHandoffRecord(
  record: XrHandoffRecord,
  nowMs = Date.now(),
): Promise<
  | { ok: true; parsed: ReturnType<typeof parseShowFile>; assetDigests: string[] }
  | { ok: false; expired?: boolean; reason: string }
> {
  const envelope = await verifyXrHandoffEnvelope(record, nowMs);
  if (!envelope.ok) return envelope;
  try {
    const parsed = parseShowFile(record.showJson);
    return { ok: true, parsed, assetDigests: envelope.assetDigests };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Invalid show file.' };
  }
}

/**
 * Parse an envelope-verified `XrHandoffRecord` using the full canonical `parseShowFile`,
 * hydrate any cached custom GLB bytes from IndexedDB, and enforce `clampXrShowState`.
 */
export async function resolveVerifiedCustomWalk(
  walkId: string,
  record: XrHandoffRecord,
  assetDigests: string[],
): Promise<ResolvedXrWalk> {
  let parsed: ReturnType<typeof parseShowFile>;
  try {
    parsed = parseShowFile(record.showJson);
  } catch {
    void deleteXrHandoff(walkId);
    return defaultSignalTowerWalk('The custom stage walkthrough could not be verified. Loaded Signal Tower instead.');
  }

  const cachedModels = new Map<string, Uint8Array>();
  const modelDigests = new Set<string>([
    ...assetDigests,
    ...(parsed.stage?.layout?.models ?? []).map((m) => m.assetSha256),
  ]);
  let missingModelCount = 0;
  for (const digest of modelDigests) {
    if (!isBundleDigest(digest)) continue;
    const cached = await getCachedAsset(digest);
    if (cached) {
      cachedModels.set(digest, cached.bytes);
    } else if ((parsed.stage?.layout?.models ?? []).some((m) => m.assetSha256 === digest)) {
      missingModelCount++;
    }
  }

  const safeShowState = clampXrShowState({
    ...parsed.look,
    led: {
      ...parsed.look.led,
      customMediaUrl: null,
      customMediaType: null,
    },
  });

  const missingNotice = missingModelCount > 0
    ? `${missingModelCount} custom 3D ${missingModelCount === 1 ? 'model was' : 'models were'} not in local cache and ${missingModelCount === 1 ? 'is' : 'are'} shown as bounding placeholders.`
    : undefined;

  return {
    isCustom: true,
    title: parsed.rig.name?.trim() || 'Custom Stage',
    rig: parsed.rig,
    stage: parsed.stage,
    crowd: parsed.crowd,
    showState: safeShowState,
    cues: parsed.cues,
    assetDigests,
    cachedModels,
    fallbackNotice: missingNotice,
  };
}
