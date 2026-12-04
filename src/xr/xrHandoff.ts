import {
  deleteXrHandoff,
  getCachedAsset,
  getXrHandoff,
  pruneXrHandoffs,
  putCachedAsset,
  putXrHandoff,
  type XrHandoffRecord,
} from '../data/assetCache';
import { isBundleDigest, sha256 } from '../data/bundleAssets';
import { clampXrShowState } from '../data/demoLooks';
import { INITIAL_SHOW_STATE, SHOW_CUES } from '../data/presets';
import { parseShowFile, type NativeStage, type StageForgeShowFile } from '../data/showFile';
import { SIGNAL_TOWER, SIGNAL_TOWER_STAGE } from '../data/signalTower';
import type { CrowdLayout } from '../data/crowdPlacement';
import type { RigConfig, ShowCue, ShowState } from '../types/show';

export const XR_WALK_PARAM = 'walk';
export const MAX_XR_HANDOFF_SHOW_BYTES = 4 * 1024 * 1024;
export const XR_HANDOFF_TTL_MS = 24 * 60 * 60 * 1000;
const WALK_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

export interface ResolvedXrWalk {
  isCustom: boolean;
  title: string;
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  showState: ShowState;
  cues: ShowCue[];
  assetDigests: string[];
  cachedModels: Map<string, Uint8Array>;
  fallbackNotice?: string;
}

export interface SaveXrWalkInput {
  showFile: StageForgeShowFile;
  resolveModelBytes?: (digest: string) => Uint8Array | undefined;
}

export interface SaveXrWalkResult {
  ok: boolean;
  id?: string;
  reason?: string;
}

function generateWalkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `walk-${Date.now().toString(36)}-${rand}`;
}

export function defaultSignalTowerWalk(fallbackNotice?: string): ResolvedXrWalk {
  return {
    isCustom: false,
    title: 'Signal Tower',
    rig: SIGNAL_TOWER,
    stage: SIGNAL_TOWER_STAGE,
    crowd: undefined,
    showState: INITIAL_SHOW_STATE,
    cues: SHOW_CUES,
    assetDigests: [],
    cachedModels: new Map(),
    fallbackNotice,
  };
}

/**
 * Serialize a verified StageForge show + ensure any custom 3D GLB models are persisted
 * in same-origin IndexedDB, then write an `xrHandoff` record for `xr-show.html?walk=<id>`.
 */
export async function saveCustomStageForXrWalk({
  showFile,
  resolveModelBytes,
}: SaveXrWalkInput): Promise<SaveXrWalkResult> {
  const showJson = JSON.stringify(showFile);
  const jsonBytes = new TextEncoder().encode(showJson);
  if (jsonBytes.byteLength > MAX_XR_HANDOFF_SHOW_BYTES) {
    return { ok: false, reason: 'This show file exceeds the 4 MiB VR walkthrough handoff limit.' };
  }

  const models = showFile.stage?.layout?.models ?? [];
  const assetDigests: string[] = [];
  const seen = new Set<string>();
  for (const model of models) {
    if (!isBundleDigest(model.assetSha256) || seen.has(model.assetSha256)) continue;
    seen.add(model.assetSha256);
    assetDigests.push(model.assetSha256);
    const liveBytes = resolveModelBytes?.(model.assetSha256);
    if (liveBytes) {
      try {
        await putCachedAsset(model.assetSha256, liveBytes, {
          mime: 'model/gltf-binary',
          name: `${model.name}.glb`,
        });
      } catch {
        // Keep walking even if local cache write fails; UserModelManager shows placeholder bounds.
      }
    }
  }

  const showSha256 = await sha256(jsonBytes);
  const id = generateWalkId();
  const record: XrHandoffRecord = {
    id,
    showJson,
    showSha256,
    assetDigests,
    createdAt: Date.now(),
  };

  void pruneXrHandoffs(XR_HANDOFF_TTL_MS);
  const stored = await putXrHandoff(record);
  if (!stored) {
    return { ok: false, reason: 'Browser storage is unavailable for custom-stage VR handoff.' };
  }
  return { ok: true, id };
}

/**
 * Validate a raw `XrHandoffRecord` purely (verifying TTL, size, required SHA-256 digest,
 * `parseShowFile`, and asset digest syntax) — exported for direct unit testing.
 */
export async function verifyXrHandoffRecord(
  record: XrHandoffRecord,
  nowMs = Date.now(),
): Promise<{ ok: true; parsed: ReturnType<typeof parseShowFile>; assetDigests: string[] } | { ok: false; expired?: boolean; reason: string }> {
  if (!record || typeof record.showJson !== 'string' || !record.showJson.length) {
    return { ok: false, reason: 'Missing show payload.' };
  }
  if (typeof record.createdAt !== 'number' || !Number.isFinite(record.createdAt) || nowMs - record.createdAt > XR_HANDOFF_TTL_MS) {
    return { ok: false, expired: true, reason: 'VR handoff record has expired.' };
  }
  const jsonBytes = new TextEncoder().encode(record.showJson);
  if (jsonBytes.byteLength > MAX_XR_HANDOFF_SHOW_BYTES) {
    return { ok: false, reason: 'Show payload exceeds size cap.' };
  }
  if (typeof record.showSha256 !== 'string' || !isBundleDigest(record.showSha256)) {
    return { ok: false, reason: 'Missing or invalid show SHA-256 digest.' };
  }
  const actual = await sha256(jsonBytes);
  if (actual !== record.showSha256) {
    return { ok: false, reason: 'Show digest mismatch.' };
  }
  const rawDigests = Array.isArray(record.assetDigests) ? record.assetDigests : [];
  const assetDigests: string[] = [];
  for (const d of rawDigests) {
    if (typeof d !== 'string' || !isBundleDigest(d)) {
      return { ok: false, reason: 'Invalid asset digest in VR handoff.' };
    }
    assetDigests.push(d);
  }
  try {
    const parsed = parseShowFile(record.showJson);
    return { ok: true, parsed, assetDigests };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Invalid show file.' };
  }
}

/**
 * Resolve `?walk=<id>` from the XR show URL.
 * Always falls back cleanly to Signal Tower with a clear user notice on missing/invalid/corrupt handoff records.
 */
export async function loadCustomStageForXrWalk(search: string): Promise<ResolvedXrWalk> {
  const params = new URLSearchParams(search);
  const walkId = params.get(XR_WALK_PARAM);
  if (!walkId) return defaultSignalTowerWalk();
  if (!WALK_ID_RE.test(walkId)) {
    return defaultSignalTowerWalk('The requested VR stage link was invalid. Loaded Signal Tower instead.');
  }

  const record = await getXrHandoff(walkId);
  if (!record) {
    return defaultSignalTowerWalk('That custom stage walkthrough was not found or expired. Loaded Signal Tower instead.');
  }

  const verified = await verifyXrHandoffRecord(record);
  if (!verified.ok) {
    void deleteXrHandoff(walkId);
    return defaultSignalTowerWalk(
      verified.expired
        ? 'That custom stage walkthrough was not found or expired. Loaded Signal Tower instead.'
        : 'The custom stage walkthrough could not be verified. Loaded Signal Tower instead.',
    );
  }

  const { parsed, assetDigests } = verified;
  const cachedModels = new Map<string, Uint8Array>();
  const modelDigests = new Set<string>([
    ...assetDigests,
    ...(parsed.stage?.layout?.models ?? []).map(m => m.assetSha256),
  ]);
  let missingModelCount = 0;
  for (const digest of modelDigests) {
    if (!isBundleDigest(digest)) continue;
    const cached = await getCachedAsset(digest);
    if (cached) {
      cachedModels.set(digest, cached.bytes);
    } else if ((parsed.stage?.layout?.models ?? []).some(m => m.assetSha256 === digest)) {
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
