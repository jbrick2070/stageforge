import {
  deleteXrHandoff,
  getXrHandoff,
  pruneXrHandoffs,
  putCachedAsset,
  putXrHandoff,
  type XrHandoffRecord,
} from '../data/assetCache';
import { isBundleDigest, sha256 } from '../data/bundleAssets';
import { INITIAL_SHOW_STATE, SHOW_CUES } from '../data/presets';
import type { NativeStage, StageForgeShowFile } from '../data/showFile';
import { SIGNAL_TOWER, SIGNAL_TOWER_STAGE } from '../data/signalTower';
import type { CrowdLayout } from '../data/crowdPlacement';
import type { RigConfig, ShowCue, ShowState } from '../types/show';

export { XR_TAKE_PLAYBACK_ENABLED } from './xrTakeFlag';
export const XR_WALK_PARAM = 'walk';
export const MAX_XR_HANDOFF_SHOW_BYTES = 4 * 1024 * 1024;
export const XR_HANDOFF_TTL_MS = 24 * 60 * 60 * 1000;
export const XR_HANDOFF_MAX_FUTURE_SKEW_MS = 60 * 1000;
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

export type XrHandoffEnvelopeResult =
  | { ok: true; assetDigests: string[] }
  | { ok: false; expired?: boolean; reason: string };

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
 * Lightweight pre-parser envelope validation (no `showFile` or schema imports).
 * Rejects missing payloads, expired or future-dated records, oversized payloads,
 * missing/mismatched SHA-256 digests, and invalid asset digest strings BEFORE
 * dynamically loading `xrHandoffVerify.ts` / `showFile.ts`.
 */
export async function verifyXrHandoffEnvelope(
  record: XrHandoffRecord,
  nowMs = Date.now(),
): Promise<XrHandoffEnvelopeResult> {
  if (!record || typeof record.showJson !== 'string' || !record.showJson.length) {
    return { ok: false, reason: 'Missing show payload.' };
  }
  if (typeof record.createdAt !== 'number' || !Number.isFinite(record.createdAt)) {
    return { ok: false, expired: true, reason: 'VR handoff timestamp is invalid.' };
  }
  if (nowMs - record.createdAt > XR_HANDOFF_TTL_MS) {
    return { ok: false, expired: true, reason: 'VR handoff record has expired.' };
  }
  if (record.createdAt > nowMs + XR_HANDOFF_MAX_FUTURE_SKEW_MS) {
    return { ok: false, reason: 'VR handoff timestamp is in the future.' };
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
  return { ok: true, assetDigests };
}

/**
 * Resolve `?walk=<id>` from the XR show URL.
 * Always falls back cleanly to Signal Tower with a clear user notice on missing/invalid/corrupt handoff records.
 * Keeps `showFile` and all 21 JSON schemas off the default Signal Tower startup path by dynamically
 * importing `./xrHandoffVerify` only after the handoff envelope passes verification.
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

  const envelope = await verifyXrHandoffEnvelope(record);
  if (!envelope.ok) {
    void deleteXrHandoff(walkId);
    return defaultSignalTowerWalk(
      envelope.expired
        ? 'That custom stage walkthrough was not found or expired. Loaded Signal Tower instead.'
        : 'The custom stage walkthrough could not be verified. Loaded Signal Tower instead.',
    );
  }

  try {
    const { resolveVerifiedCustomWalk } = await import('./xrHandoffVerify');
    return await resolveVerifiedCustomWalk(walkId, record, envelope.assetDigests);
  } catch {
    return defaultSignalTowerWalk('The custom stage walkthrough could not be verified. Loaded Signal Tower instead.');
  }
}
