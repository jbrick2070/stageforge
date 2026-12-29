import {
  deleteXrHandoff,
  getCachedAsset,
  getXrHandoff,
  pruneXrHandoffs,
  putCachedAsset,
  putXrHandoff,
  type XrHandoffAudioAsset,
  type XrHandoffRecord,
} from '../data/assetCache';
import { isBundleDigest, sha256, type AssetBundleReference } from '../data/bundleAssets';
import type { MediaPool } from '../data/mediaPool';
import { INITIAL_SHOW_STATE, SHOW_CUES } from '../data/showSeed';
import type { NativeStage, ShowControls, ShowMedia, ShowTimeline, StageForgeShowFile } from '../data/showFile';
import { SIGNAL_TOWER, SIGNAL_TOWER_STAGE } from '../data/signalTower';
import type { CrowdLayout } from '../data/crowdPlacement';
import type { RigConfig, ShowCue, ShowState } from '../types/show';
import type { SpectacleDocument } from '../types/spectacleTypes';
import type { XrLookEntry } from './xrShowLooks';

export { XR_TAKE_PLAYBACK_ENABLED } from './xrTakeFlag';
export const XR_WALK_PARAM = 'walk';
export const MAX_XR_HANDOFF_SHOW_BYTES = 4 * 1024 * 1024;
export const MAX_XR_HANDOFF_AUDIO_BYTES = 16 * 1024 * 1024;
export const MAX_XR_HANDOFF_TRAJECTORY_BYTES = 16 * 1024 * 1024;
export const MAX_XR_HANDOFF_AUDIO_ASSETS = 64;
export const XR_HANDOFF_TTL_MS = 24 * 60 * 60 * 1000;
export const XR_HANDOFF_MAX_FUTURE_SKEW_MS = 60 * 1000;
export const XR_HANDOFF_PIN_PREFIX = 'xr-handoff:';
const WALK_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

export function xrHandoffPinId(walkId: string): string {
  return `${XR_HANDOFF_PIN_PREFIX}${walkId}`;
}

export interface HydratedXrAudioAsset {
  readonly name: string;
  readonly blob: Blob;
  readonly sha256: string;
  readonly mime: string;
  readonly bytes: number;
}

export interface ResolvedXrWalk {
  isCustom: boolean;
  isEasyBuild?: boolean;
  title: string;
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  showState: ShowState;
  cues: ShowCue[];
  extraLooks?: readonly XrLookEntry[];
  timeline?: ShowTimeline;
  spectacle?: SpectacleDocument;
  spectacleAssets?: AssetBundleReference;
  media?: ShowMedia;
  controls?: ShowControls;
  activeCueId?: string | null;
  assetDigests: string[];
  cachedModels: Map<string, Uint8Array>;
  audioAssets: Map<string, HydratedXrAudioAsset>;
  takeNotices: string[];
  fallbackNotice?: string;
}

export interface SaveXrWalkInput {
  showFile: StageForgeShowFile;
  resolveModelBytes?: (digest: string) => Uint8Array | undefined;
  resolveTrajectoryBytes?: (id: string, sha256: string) => Uint8Array | undefined;
  resolveAudioFile?: (name: string) => File | Blob | undefined;
  mediaPool?: MediaPool;
}

export interface SaveXrWalkResult {
  ok: boolean;
  id?: string;
  reason?: string;
  warnings?: string[];
}

export type XrHandoffEnvelopeResult =
  | { ok: true; assetDigests: string[]; audioAssets: XrHandoffAudioAsset[] }
  | { ok: false; expired?: boolean; reason: string };

function generateWalkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `walk-${Date.now().toString(36)}-${rand}`;
}

function collectReferencedAudioNames(showFile: StageForgeShowFile): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const add = (name: string | undefined) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    names.push(name);
  };
  if (showFile.media?.music?.kind === 'file') add(showFile.media.music.name);
  for (const event of showFile.timeline?.events ?? []) {
    if (event.music?.kind === 'file') add(event.music.name);
  }
  return names;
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
    audioAssets: new Map(),
    takeNotices: [],
    fallbackNotice,
  };
}

/**
 * Serialize a verified StageForge show + ensure any custom 3D GLB models are persisted
 * in same-origin IndexedDB and any referenced audio files (`<= 16 MiB` each) are pinned
 * in the shared `stageforge-media-cache` pool, then write an `xrHandoff` record for
 * `xr-show.html?walk=<id>`.
 */
export async function saveCustomStageForXrWalk({
  showFile,
  resolveModelBytes,
  resolveTrajectoryBytes,
  resolveAudioFile,
  mediaPool,
}: SaveXrWalkInput): Promise<SaveXrWalkResult> {
  const showJson = JSON.stringify(showFile);
  const jsonBytes = new TextEncoder().encode(showJson);
  if (jsonBytes.byteLength > MAX_XR_HANDOFF_SHOW_BYTES) {
    return { ok: false, reason: 'This show file exceeds the 4 MiB VR walkthrough handoff limit.' };
  }

  const models = showFile.stage?.layout?.models?.filter(model => model.role !== 'performer') ?? [];
  const assetDigests: string[] = [];
  const assetDigestSet = new Set<string>();
  const pushDigest = (sha: string) => {
    if (assetDigestSet.has(sha)) return;
    assetDigestSet.add(sha);
    assetDigests.push(sha);
  };
  const seenModels = new Set<string>();
  const warnings: string[] = [];
  for (const model of models) {
    if (!isBundleDigest(model.assetSha256) || seenModels.has(model.assetSha256)) continue;
    seenModels.add(model.assetSha256);
    pushDigest(model.assetSha256);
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

  // M1 / M8 / R6-M8 / R8-M8 / R9-M7: validate SFTJ binary + metadata AND SHA-256 BEFORE staging into IndexedDB
  // or charging the 64 MiB XR budget, so invalid binaries never displace valid later live trajectories.
  const MAX_XR_TRAJECTORY_AGGREGATE_BYTES = 64 * 1024 * 1024;
  let aggregateTrajBytes = 0;
  const trajWarn = (id: string, msg: string) => warnings.push(`Drone trajectory “${id}” ${msg}`);
  const admitTraj = (sha: string, len: number) => {
    aggregateTrajBytes += len;
    pushDigest(sha);
  };
  const trajAssets = (showFile.spectacle?.assets ?? []).filter((a) => a.role === 'drone-trajectory');
  if (trajAssets.length > 0) {
    const { decodeSfTrajectory } = await import('../spectacle/drones/sfTrajectory');
    const droneGroups = showFile.spectacle?.droneGroups ?? [];
    const validatedMeta = new Map<string, { readonly bytes: number; readonly droneCount: number; readonly durationMs: number }>();
    const validateTrajMeta = (traj: (typeof trajAssets)[number], meta: { readonly bytes: number; readonly droneCount: number; readonly durationMs: number }): boolean => {
      if (meta.bytes > MAX_XR_HANDOFF_TRAJECTORY_BYTES || meta.bytes !== traj.bytes) return false;
      if (meta.droneCount !== traj.droneCount || meta.durationMs !== traj.durationMs) return false;
      if (droneGroups.some((g) => g.source === 'asset' && g.assetId === traj.id && g.count > meta.droneCount)) {
        return false;
      }
      return true;
    };
    const validateTrajBinary = (traj: (typeof trajAssets)[number], bytes: Uint8Array): { readonly bytes: number; readonly droneCount: number; readonly durationMs: number } | null => {
      if (bytes.byteLength > MAX_XR_HANDOFF_TRAJECTORY_BYTES || bytes.byteLength !== traj.bytes) return null;
      let decoded: { droneCount: number; durationMs: number };
      try {
        decoded = decodeSfTrajectory(bytes, { maxBytes: MAX_XR_HANDOFF_TRAJECTORY_BYTES });
      } catch {
        return null;
      }
      const meta = { bytes: bytes.byteLength, droneCount: decoded.droneCount, durationMs: decoded.durationMs };
      return validateTrajMeta(traj, meta) ? meta : null;
    };
    for (const traj of trajAssets) {
      if (!isBundleDigest(traj.sha256)) continue;
      // R10-L3 / R11-M8: Skip trajectory re-resolution ONLY when validated trajectory metadata already exists for this
      // digest (never because a model happened to share the same digest), and still validate alias metadata.
      const stagedMeta = validatedMeta.get(traj.sha256);
      if (stagedMeta) {
        if (!validateTrajMeta(traj, stagedMeta)) {
          trajWarn(traj.id, 'failed VR binary/metadata verification.');
        }
        continue;
      }
      if (traj.bytes > MAX_XR_HANDOFF_TRAJECTORY_BYTES || aggregateTrajBytes + traj.bytes > MAX_XR_TRAJECTORY_AGGREGATE_BYTES) {
        trajWarn(traj.id, 'exceeds the 16/64 MiB VR limit.');
        continue;
      }
      const liveBytes = resolveTrajectoryBytes?.(traj.id, traj.sha256);
      if (liveBytes) {
        if (liveBytes.byteLength > MAX_XR_HANDOFF_TRAJECTORY_BYTES || aggregateTrajBytes + liveBytes.byteLength > MAX_XR_TRAJECTORY_AGGREGATE_BYTES) {
          trajWarn(traj.id, 'exceeds the 16/64 MiB VR limit.');
          continue;
        }
        const meta = validateTrajBinary(traj, liveBytes);
        if (!meta) {
          trajWarn(traj.id, 'failed VR binary/metadata verification.');
          continue;
        }
        let storedOk = false;
        try {
          storedOk = await putCachedAsset(traj.sha256, liveBytes, {
            mime: 'application/octet-stream',
            name: `${traj.id}.sf-trajectory`,
          });
        } catch { storedOk = false; }
        if (!storedOk) { trajWarn(traj.id, 'could not be staged for VR.'); continue; }
        validatedMeta.set(traj.sha256, meta);
        admitTraj(traj.sha256, liveBytes.byteLength);
      } else {
        const hit = await getCachedAsset(traj.sha256);
        if (!hit) { trajWarn(traj.id, 'is unavailable in local cache.'); continue; }
        if (hit.bytes.byteLength > MAX_XR_HANDOFF_TRAJECTORY_BYTES || aggregateTrajBytes + hit.bytes.byteLength > MAX_XR_TRAJECTORY_AGGREGATE_BYTES) {
          trajWarn(traj.id, 'exceeds the 16/64 MiB VR limit.');
          continue;
        }
        const meta = validateTrajBinary(traj, hit.bytes);
        if (!meta) {
          trajWarn(traj.id, 'failed VR binary/metadata verification.');
          continue;
        }
        validatedMeta.set(traj.sha256, meta);
        admitTraj(traj.sha256, hit.bytes.byteLength);
      }
    }
  }

  const id = generateWalkId();
  const pinId = xrHandoffPinId(id);
  const audioNames = collectReferencedAudioNames(showFile);
  const audioAssets: XrHandoffAudioAsset[] = [];
  const expiredIds = await pruneXrHandoffs(XR_HANDOFF_TTL_MS);

  let pool: MediaPool | null = mediaPool ?? null;
  if (!pool && (expiredIds.length > 0 || (audioNames.length > 0 && resolveAudioFile))) {
    try {
      const mod = await import('../data/mediaPool');
      pool = mod.defaultMediaPool;
    } catch {
      pool = null;
    }
  }

  if (pool && expiredIds.length > 0) {
    const empty = new Set<string>();
    for (const expiredId of expiredIds) {
      await pool.replacePins(xrHandoffPinId(expiredId), empty).catch(() => {});
    }
  }

  const releaseOtherHandoffPins = async (keepPinId: string) => {
    if (!pool) return;
    try {
      const allMeta = await pool.listMeta();
      const stalePins = new Set<string>();
      for (const meta of allMeta) {
        for (const p of meta.pins) {
          if (p.startsWith(XR_HANDOFF_PIN_PREFIX) && p !== keepPinId) stalePins.add(p);
        }
      }
      const empty = new Set<string>();
      for (const stalePin of stalePins) {
        await pool.replacePins(stalePin, empty).catch(() => {});
      }
    } catch {
      // Non-fatal if IndexedDB metadata listing fails.
    }
  };

  if (audioNames.length > 0 && resolveAudioFile) {
    for (const name of audioNames) {
      if (audioAssets.length >= MAX_XR_HANDOFF_AUDIO_ASSETS) break;
      const file = resolveAudioFile(name);
      if (!file) continue;
      if (file.size > MAX_XR_HANDOFF_AUDIO_BYTES) {
        warnings.push(`“${name}” exceeds the 16 MiB VR audio limit; the lighting take will play silently.`);
        continue;
      }
      if (!pool) {
        warnings.push('Local media cache is unavailable; the lighting take will play silently.');
        break;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const mime = file.type && /^audio\/[\w.+-]+$/i.test(file.type) ? file.type : 'audio/mpeg';
        let stored = await pool.put({
          bytes,
          name,
          mime,
          pin: pinId,
          maxFileBytes: MAX_XR_HANDOFF_AUDIO_BYTES,
        });
        // If older XR handoff pins occupy the shared 48 MiB pool, release them and retry once
        // so consecutive VR walks never starve Studio take recovery or newer walks.
        if (!stored.ok && stored.reason === 'quota') {
          await releaseOtherHandoffPins(pinId);
          stored = await pool.put({
            bytes,
            name,
            mime,
            pin: pinId,
            maxFileBytes: MAX_XR_HANDOFF_AUDIO_BYTES,
          });
        }
        if (stored.ok) {
          audioAssets.push({
            name,
            sha256: stored.meta.sha256,
            bytes: stored.meta.bytes,
            mime: stored.meta.mime,
          });
        } else {
          warnings.push(stored.message);
        }
      } catch {
        warnings.push(`Could not stage audio file “${name}” for VR; the lighting take will play silently.`);
      }
    }
  }

  const showSha256 = await sha256(jsonBytes);
  const record: XrHandoffRecord = {
    id,
    showJson,
    showSha256,
    assetDigests,
    ...(audioAssets.length > 0 ? { audioAssets } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    createdAt: Date.now(),
  };

  const stored = await putXrHandoff(record);
  if (!stored) {
    if (pool && audioAssets.length > 0) {
      await pool.replacePins(pinId, new Set()).catch(() => {});
    }
    return { ok: false, reason: 'Browser storage is unavailable for custom-stage VR handoff.' };
  }
  // Keep only the latest committed XR handoff pinned in the shared 48 MiB pool so older walks
  // stay available as unpinned LRU entries without starving Studio take recovery.
  if (pool) {
    await releaseOtherHandoffPins(pinId);
  }
  return { ok: true, id, ...(warnings.length > 0 ? { warnings } : {}) };
}

/**
 * Lightweight pre-parser envelope validation (no `showFile` or schema imports).
 * Rejects missing payloads, expired or future-dated records, oversized payloads,
 * missing/mismatched SHA-256 digests, and invalid asset/audio digest metadata BEFORE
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
  const audioAssets: XrHandoffAudioAsset[] = [];
  if (record.audioAssets !== undefined) {
    if (!Array.isArray(record.audioAssets) || record.audioAssets.length > MAX_XR_HANDOFF_AUDIO_ASSETS) {
      return { ok: false, reason: 'Invalid audio asset list in VR handoff.' };
    }
    const seenNames = new Set<string>();
    for (const entry of record.audioAssets) {
      if (
        !entry
        || typeof entry !== 'object'
        || typeof entry.name !== 'string'
        || !entry.name.length
        || entry.name.length > 255
        || seenNames.has(entry.name)
        || typeof entry.sha256 !== 'string'
        || !isBundleDigest(entry.sha256)
        || typeof entry.bytes !== 'number'
        || !Number.isSafeInteger(entry.bytes)
        || entry.bytes < 0
        || entry.bytes > MAX_XR_HANDOFF_AUDIO_BYTES
        || typeof entry.mime !== 'string'
        || entry.mime.length > 128
      ) {
        return { ok: false, reason: 'Invalid audio asset metadata in VR handoff.' };
      }
      seenNames.add(entry.name);
      audioAssets.push({
        name: entry.name,
        sha256: entry.sha256,
        bytes: entry.bytes,
        mime: entry.mime,
      });
    }
  }
  return { ok: true, assetDigests, audioAssets };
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
  // Best-effort opportunistic pruning of expired handoff records & pins on XR startup.
  void pruneXrHandoffs(XR_HANDOFF_TTL_MS).then((expiredIds) => {
    if (!expiredIds.length) return;
    void import('../data/mediaPool').then(async (mod) => {
      const empty = new Set<string>();
      for (const expiredId of expiredIds) {
        await mod.defaultMediaPool.replacePins(xrHandoffPinId(expiredId), empty).catch(() => {});
      }
    }).catch(() => {});
  }).catch(() => {});
  if (!walkId) {
    if (!params.has('build')) return defaultSignalTowerWalk();
    let prepareSharedBuild: (typeof import('../data/easyShare'))['prepareSharedBuild'];
    try {
      ({ prepareSharedBuild } = await import('../data/easyShare'));
    } catch {
      return defaultSignalTowerWalk('Your stage could not load. Loaded Signal Tower instead.');
    }
    try {
      const prepared = prepareSharedBuild(params.get('build') ?? '');
      const title = prepared.recipe.name
        ? prepared.recipe.name.replace(/ \/\/ /g, ' ')
        : 'Your stage';
      const showState: ShowState = {
        ...INITIAL_SHOW_STATE,
        ...prepared.look,
        atmo: { ...INITIAL_SHOW_STATE.atmo, hazeLevel: prepared.haze },
        led: { ...INITIAL_SHOW_STATE.led, ...prepared.led },
      };
      let extraLooks: readonly XrLookEntry[] | undefined;
      try {
        const { buildEasyXrLookEntries } = await import('./xrEasyLooks');
        extraLooks = buildEasyXrLookEntries(showState);
      } catch {
        // Keep the existing two-entry deck if the optional Easy looks chunk fails offline.
      }
      return {
        ...defaultSignalTowerWalk(),
        isCustom: true,
        isEasyBuild: true,
        title,
        rig: prepared.rig,
        stage: undefined,
        cues: [],
        extraLooks,
        showState,
      };
    } catch {
      return defaultSignalTowerWalk('That stage link did not work. Loaded Signal Tower instead.');
    }
  }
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
    if (Array.isArray(record.audioAssets) && record.audioAssets.length > 0) {
      void import('../data/mediaPool')
        .then(mod => mod.defaultMediaPool.replacePins(xrHandoffPinId(walkId), new Set()))
        .catch(() => {});
    }
    return defaultSignalTowerWalk(
      envelope.expired
        ? 'That custom stage walkthrough was not found or expired. Loaded Signal Tower instead.'
        : 'The custom stage walkthrough could not be verified. Loaded Signal Tower instead.',
    );
  }

  try {
    const { resolveVerifiedCustomWalk } = await import('./xrHandoffVerify');
    return await resolveVerifiedCustomWalk(walkId, record, envelope.assetDigests, envelope.audioAssets);
  } catch {
    return defaultSignalTowerWalk('The custom stage walkthrough could not be verified. Loaded Signal Tower instead.');
  }
}

export function attachWalkSpectacle(
  engine: {
    spectacleCues?: unknown;
    spectacleShowClock?: unknown;
    setSpectacleDocument: (doc: ResolvedXrWalk['spectacle'], assets?: AssetBundleReference | null) => Promise<void>;
  },
  walk: ResolvedXrWalk,
  getPlayheadMs: () => number,
  onUnavailable: () => void,
): Promise<void> {
  if (!walk.spectacle) return Promise.resolve();
  engine.spectacleCues = { current: walk.cues };
  engine.spectacleShowClock = { current: { playhead: getPlayheadMs, timeline: walk.timeline } };
  return engine.setSpectacleDocument(walk.spectacle, walk.spectacleAssets ?? null).catch(onUnavailable);
}
