import {
  deleteXrHandoff,
  getCachedAsset,
  type XrHandoffAudioAsset,
  type XrHandoffRecord,
} from '../data/assetCache';
import {
  BundleAssetStore,
  bundleAssetPath,
  isBundleDigest,
  parseBundleAssetEntries,
  sha256,
  verifyBundleAssetInputs,
  type AssetBundleReference,
  type BundleAssetManifestEntry,
} from '../data/bundleAssets';
import { clampXrShowState } from '../data/demoLooks';
import { isEasySky } from '../data/easySkyId';
import { LIVE_WALL_URL } from '../data/liveWall';
import { defaultMediaPool, type MediaPool } from '../data/mediaPool';
import { isShowSchemaLoadingError, parseShowFileAsync, type StageForgeShowFile } from '../data/showFile';
import { hasMeaningfulSpectacle } from '../data/spectacleSemantics';
import { decodeSfTrajectory } from '../spectacle/drones/sfTrajectory';
import {
  defaultSignalTowerWalk,
  MAX_XR_HANDOFF_TRAJECTORY_BYTES,
  verifyXrHandoffEnvelope,
  xrHandoffPinId,
  type HydratedXrAudioAsset,
  type ResolvedXrWalk,
} from './xrHandoff';

export const XR_MISSING_AUDIO_NOTICE = 'Recorded audio unavailable; playing the lighting take silently.';
export const XR_LIVE_AUDIO_NOTICE = 'Live audio is disabled in VR; playing silently.';
export const XR_CUSTOM_WALL_NOTICE = 'Image, video, and live LED walls play as procedural spectrum in VR.';
export const XR_AUDIO_LTC_NOTICE = 'Audio LTC chase is Studio/Desktop only and inactive in VR.';
export const XR_SPECTACLE_NOTICE = 'Spectacle effects use XR-lite preview caps in VR.';
export const XR_EASY_SKY_NOTICE = 'Sky effects stay in the Studio for now.';

const SAFE_AUDIO_MIME_RE = /^audio\/[\w.+-]+$/i;

function isPlayableTimeline(timeline: StageForgeShowFile['timeline']): boolean {
  return Boolean(timeline && (timeline.events.length > 0 || timeline.durationMs > 0));
}

function collectUnsupportedNotices(
  parsed: StageForgeShowFile,
  hydratedAudio: ReadonlyMap<string, HydratedXrAudioAsset>,
  droppedEasySky = false,
): string[] {
  const notices: string[] = [];
  const hasTake = isPlayableTimeline(parsed.timeline);

  let hasMissingTakeAudio = false;
  let hasLiveAudio = false;
  let hasCustomWall = false;

  const inspectMusic = (music: { kind?: string; name?: string } | undefined) => {
    if (!music) return;
    if (music.kind === 'live') hasLiveAudio = true;
    else if (music.kind === 'file' && music.name && !hydratedAudio.has(music.name)) {
      hasMissingTakeAudio = true;
    }
  };
  const inspectScreen = (screen: { kind?: string } | undefined) => {
    if (screen && (screen.kind === 'image' || screen.kind === 'video')) {
      hasCustomWall = true;
    }
  };
  const inspectLed = (led: { visualMode?: string; customMediaUrl?: string | null; customMediaType?: string | null } | undefined) => {
    if (!led) return;
    if (
      led.visualMode === 'custom'
      || led.customMediaUrl === LIVE_WALL_URL
      || Boolean(led.customMediaUrl)
      || led.customMediaType === 'image'
      || led.customMediaType === 'video'
    ) {
      hasCustomWall = true;
    }
  };

  if (hasTake) {
    inspectMusic(parsed.media?.music);
    for (const event of parsed.timeline?.events ?? []) {
      inspectMusic(event.music);
      inspectScreen(event.screen);
      inspectLed(event.look?.led);
    }
  }
  inspectScreen(parsed.media?.screen);
  inspectLed(parsed.look.led);
  for (const cue of parsed.cues) {
    inspectScreen(cue.screen);
    inspectLed(cue.state.led);
  }
  for (const se of parsed.stage?.screenEvents ?? []) {
    inspectScreen(se);
  }

  if (hasMissingTakeAudio) notices.push(XR_MISSING_AUDIO_NOTICE);
  if (hasLiveAudio) notices.push(XR_LIVE_AUDIO_NOTICE);
  if (hasCustomWall) notices.push(XR_CUSTOM_WALL_NOTICE);
  if (parsed.audioLtc) notices.push(XR_AUDIO_LTC_NOTICE);
  if (droppedEasySky) notices.push(XR_EASY_SKY_NOTICE);
  else if (hasMeaningfulSpectacle(parsed.spectacle)) notices.push(XR_SPECTACLE_NOTICE);
  return notices;
}

/**
 * Validate a raw `XrHandoffRecord` end-to-end: envelope checks (shape, TTL, future-date skew,
 * size cap, required SHA-256 digest, asset/audio digest syntax) followed by full canonical
 * `parseShowFile` validation. Lives in a dynamically imported module so default Signal Tower
 * XR startup never parses the frozen show schemas.
 */
export async function verifyXrHandoffRecord(
  record: XrHandoffRecord,
  nowMs = Date.now(),
): Promise<
  | { ok: true; parsed: StageForgeShowFile; assetDigests: string[]; audioAssets: XrHandoffAudioAsset[] }
  | { ok: false; expired?: boolean; reason: string }
> {
  const envelope = await verifyXrHandoffEnvelope(record, nowMs);
  if (!envelope.ok) return envelope;
  try {
    const parsed = await parseShowFileAsync(record.showJson);
    return {
      ok: true,
      parsed,
      assetDigests: envelope.assetDigests,
      audioAssets: envelope.audioAssets,
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Invalid show file.' };
  }
}

/**
 * Parse an envelope-verified `XrHandoffRecord` using the full canonical `parseShowFile`,
 * hydrate cached custom GLB bytes + authored audio assets from IndexedDB, collect concise
 * unsupported-media notices, and enforce `clampXrShowState`.
 */
export async function resolveVerifiedCustomWalk(
  walkId: string,
  record: XrHandoffRecord,
  assetDigests: string[],
  audioAssetRefs: readonly XrHandoffAudioAsset[] = record.audioAssets ?? [],
  mediaPool: MediaPool = defaultMediaPool,
  readCachedAsset: (digest: string) => Promise<{ bytes: Uint8Array } | null> = getCachedAsset,
): Promise<ResolvedXrWalk> {
  let parsed: StageForgeShowFile;
  try {
    parsed = await parseShowFileAsync(record.showJson);
  } catch (err) {
    if (isShowSchemaLoadingError(err)) {
      return defaultSignalTowerWalk(err.message);
    }
    void deleteXrHandoff(walkId);
    if (audioAssetRefs.length > 0) {
      void mediaPool.replacePins(xrHandoffPinId(walkId), new Set()).catch(() => {});
    }
    return defaultSignalTowerWalk('The custom stage walkthrough could not be verified. Loaded Signal Tower instead.');
  }

  const droppedEasySky = isEasySky(parsed.spectacle);
  const effectiveSpectacle = droppedEasySky ? undefined : parsed.spectacle;
  const trajSpecs = (effectiveSpectacle?.assets ?? []).filter((a) => a.role === 'drone-trajectory');
  const trajDigests = new Set<string>(trajSpecs.map((t) => t.sha256));
  const models = parsed.stage?.layout?.models ?? [];
  const stageModelDigests = new Set(models.filter(model => model.role !== 'performer').map(model => model.assetSha256));
  const performerDigests = new Set(models.filter(model => model.role === 'performer').map(model => model.assetSha256));
  const cachedModels = new Map<string, Uint8Array>();
  // M8: exclude drone-trajectory digests from model preloading so each trajectory is fetched at most once.
  const modelDigests = new Set<string>([
    ...assetDigests.filter(d => stageModelDigests.has(d) || (!trajDigests.has(d) && !performerDigests.has(d))),
    ...stageModelDigests,
  ]);
  let missingModelCount = 0;
  const hasGlbMagic = (bytes: Uint8Array): boolean => (
    bytes.byteLength >= 4
    && bytes[0] === 0x67
    && bytes[1] === 0x6c
    && bytes[2] === 0x54
    && bytes[3] === 0x46
  );
  const safeReadCachedAsset = async (
    digest: string,
    skipVerify: boolean,
  ): Promise<{ bytes: Uint8Array } | null> => {
    try {
      return readCachedAsset === getCachedAsset
        ? await getCachedAsset(digest, skipVerify)
        : await readCachedAsset(digest);
    } catch {
      return null;
    }
  };
  const safeSha256Matches = async (bytes: Uint8Array, digest: string): Promise<boolean> => {
    try {
      return await sha256(bytes) === digest;
    } catch {
      return false;
    }
  };
  // R15-M5 / R15-L1: Load model-only digests now; defer digests shared with `trajDigests` into the bounded 64 MiB
  // trajectory loop so shared non-GLB binaries are NEVER buffered outside the 64 MiB store (0 extra retention),
  // read at most ONCE, and any shared GLB is ALWAYS SHA-256 verified once (even with an injected cache reader!).
  const sharedModelDigests = new Set<string>();
  const resolvedSharedModels = new Set<string>();
  for (const digest of modelDigests) {
    if (!isBundleDigest(digest)) continue;
    if (trajDigests.has(digest)) {
      sharedModelDigests.add(digest);
      continue;
    }
    const cached = await safeReadCachedAsset(digest, false);
    if (cached && hasGlbMagic(cached.bytes) && (readCachedAsset === getCachedAsset || await safeSha256Matches(cached.bytes, digest))) {
      cachedModels.set(digest, cached.bytes);
    } else if (stageModelDigests.has(digest)) {
      missingModelCount++;
    }
  }

  const audioAssets = new Map<string, HydratedXrAudioAsset>();
  for (const ref of audioAssetRefs) {
    if (!isBundleDigest(ref.sha256)) continue;
    try {
      const entry = await mediaPool.get(ref.sha256);
      if (!entry) continue;
      if (await sha256(entry.bytes) !== ref.sha256) continue;
      const mime = SAFE_AUDIO_MIME_RE.test(ref.mime)
        ? ref.mime
        : SAFE_AUDIO_MIME_RE.test(entry.meta.mime)
          ? entry.meta.mime
          : 'audio/mpeg';
      const blob = new Blob([entry.bytes as Uint8Array<ArrayBuffer>], { type: mime });
      audioAssets.set(ref.name, {
        name: ref.name,
        blob,
        sha256: ref.sha256,
        mime,
        bytes: entry.bytes.byteLength,
      });
    } catch {
      // Missing/unreadable cached audio gracefully degrades to silent lighting take playback.
    }
  }

  const safeShowState = clampXrShowState({
    ...parsed.look,
    led: {
      ...parsed.look.led,
      visualMode: parsed.look.led.visualMode === 'custom' ? 'spectrum' : parsed.look.led.visualMode,
      customMediaUrl: null,
      customMediaType: null,
    },
  });

  // M1 / M8 / M9: hydrate & verify referenced drone-trajectory assets under the 16 MiB per-asset & 64 MiB aggregate XR caps,
  // deduplicating cache fetches and aggregate byte accounting by SHA-256 digest, validating decoded SFTJ droneCount & durationMs
  // against asset metadata (allowing valid subset drone groups `g.count <= decoded.droneCount`), and preserving the walk on omissions.
  const MAX_XR_TRAJECTORY_STORE_BYTES = 64 * 1024 * 1024;
  let spectacleAssets: AssetBundleReference | undefined;
  let missingTrajCount = 0;
  let oversizedTrajCount = 0;
  let invalidTrajCount = 0;
  if (trajSpecs.length > 0) {
    const admittedEntries: BundleAssetManifestEntry[] = [];
    const seenTrajIds = new Set<string>();
    // R6-M9 / R7-M7: Verify SHA-256 and metadata BEFORE charging the 64 MiB admission budget or retaining bytes
    // in `BundleAssetStore`, so corrupt-digest binaries NEVER consume admission budget or displace valid trajectories.
    // `fetchedByDigest` retains ONLY scalar metadata (0 Uint8Array / 0 decoded SfTrajectory buffers).
    const fetchedByDigest = new Map<
      string,
      { readonly bytes: number; readonly droneCount: number; readonly durationMs: number } | 'missing' | 'invalid' | 'oversized'
    >();
    const chargedDigests = new Set<string>();
    const droneGroups = effectiveSpectacle?.droneGroups ?? [];
    let aggregateTrajBytes = 0;
    let store: BundleAssetStore | null = null;
    const tempLeases: AssetBundleReference[] = [];
    const aliasMatchesMeta = (
      spec: (typeof trajSpecs)[number],
      actualBytes: number,
      actualDroneCount: number,
      actualDurationMs: number,
    ): boolean => {
      if (spec.bytes !== actualBytes || spec.droneCount !== actualDroneCount || spec.durationMs !== actualDurationMs) {
        return false;
      }
      // M9: Show semantics allow a drone group to address a subset of the trajectory (`g.count <= actualDroneCount`).
      return !droneGroups.some((g) => g.source === 'asset' && g.assetId === spec.id && g.count > actualDroneCount);
    };
    try {
      for (let idx = 0; idx < trajSpecs.length; idx++) {
        const traj = trajSpecs[idx];
        if (seenTrajIds.has(traj.id)) continue;
        seenTrajIds.add(traj.id);
        if (!isBundleDigest(traj.sha256) || traj.bytes > MAX_XR_HANDOFF_TRAJECTORY_BYTES) {
          oversizedTrajCount++;
          continue;
        }
        const alreadyCharged = chargedDigests.has(traj.sha256);
        if (!alreadyCharged && aggregateTrajBytes + traj.bytes > MAX_XR_TRAJECTORY_STORE_BYTES) {
          oversizedTrajCount++;
          continue;
        }
        const cachedState = fetchedByDigest.get(traj.sha256);
        if (cachedState === 'missing') {
          missingTrajCount++;
          continue;
        }
        if (cachedState === 'oversized') {
          oversizedTrajCount++;
          continue;
        }
        if (cachedState === 'invalid') {
          invalidTrajCount++;
          continue;
        }
        const manifestEntry: BundleAssetManifestEntry = {
          id: traj.id,
          role: 'drone-trajectory',
          name: `${traj.id}.sf-trajectory`,
          path: bundleAssetPath(traj.sha256),
          mime: 'application/octet-stream',
          bytes: traj.bytes,
          sha256: traj.sha256,
          required: false,
          provenance: {
            source: 'xr-handoff',
            importedAt: new Date(record.createdAt).toISOString(),
            originalName: `${traj.id}.sf-trajectory`,
          },
        };
        // Validate every alias manifest BEFORE the cached-digest fast path or any cache read,
        // so one non-portable / overlong id cannot escape into `store.retainEntries` or poison a valid sibling.
        try {
          parseBundleAssetEntries([manifestEntry]);
        } catch {
          invalidTrajCount++;
          continue;
        }
        if (cachedState !== undefined) {
          if (!aliasMatchesMeta(traj, cachedState.bytes, cachedState.droneCount, cachedState.durationMs)) {
            invalidTrajCount++;
            continue;
          }
          admittedEntries.push(manifestEntry);
          continue;
        }
        // R5-M6 / R13-L2 / R15-M5 / R15-L1: Fetch directly inside the bounded 64 MiB loop (never buffering shared
        // entries ahead of time!). If this digest is also referenced as a stage model, inspect GLB magic & verify
        // SHA-256 ONCE here (including injected cache readers) before admitting to `cachedModels` or falling through.
        const cached = await safeReadCachedAsset(traj.sha256, true);
        const isSharedModel = sharedModelDigests.has(traj.sha256);
        if (isSharedModel && !resolvedSharedModels.has(traj.sha256)) {
          resolvedSharedModels.add(traj.sha256);
          if (cached && hasGlbMagic(cached.bytes)) {
            const validGlb = await safeSha256Matches(cached.bytes, traj.sha256);
            if (validGlb) {
              cachedModels.set(traj.sha256, cached.bytes);
            } else if (stageModelDigests.has(traj.sha256)) {
              missingModelCount++;
            }
            // Binary GLB (`glTF`) cannot be a valid `SFTJ` trajectory; reject without a second read or SHA-256!
            fetchedByDigest.set(traj.sha256, 'invalid');
            invalidTrajCount++;
            continue;
          }
          if (stageModelDigests.has(traj.sha256)) missingModelCount++;
        }
        if (!cached) {
          fetchedByDigest.set(traj.sha256, 'missing');
          missingTrajCount++;
          continue;
        }
        if (cached.bytes.byteLength > MAX_XR_HANDOFF_TRAJECTORY_BYTES) {
          fetchedByDigest.set(traj.sha256, 'oversized');
          oversizedTrajCount++;
          continue;
        }
        if (aggregateTrajBytes + cached.bytes.byteLength > MAX_XR_TRAJECTORY_STORE_BYTES) {
          fetchedByDigest.set(traj.sha256, 'oversized');
          oversizedTrajCount++;
          continue;
        }
        // R8-L1: If the first alias's declared byte length mismatches, check if any later alias matches before skipping verification.
        if (cached.bytes.byteLength !== traj.bytes) {
          const hasLaterBytesMatch = trajSpecs.slice(idx + 1).some(
            (other) => other.sha256 === traj.sha256 && !seenTrajIds.has(other.id) && other.bytes === cached.bytes.byteLength,
          );
          if (!hasLaterBytesMatch) {
            fetchedByDigest.set(traj.sha256, 'invalid');
            invalidTrajCount++;
            continue;
          }
        }
        // R7-M7: Perform the ONE authoritative SHA-256 BEFORE charging aggregate budget or retaining in store!
        const verifyEntry: BundleAssetManifestEntry = cached.bytes.byteLength === traj.bytes
          ? manifestEntry
          : { ...manifestEntry, bytes: cached.bytes.byteLength };
        let verifiedInput: Awaited<ReturnType<typeof verifyBundleAssetInputs>>[number] | undefined;
        try {
          [verifiedInput] = await verifyBundleAssetInputs(
            [verifyEntry],
            () => cached.bytes,
            new Set([traj.sha256]),
          );
        } catch {
          // Digest-level failure (e.g. unavailable crypto.subtle): memoize so siblings do not re-read/re-hash.
          fetchedByDigest.set(traj.sha256, 'invalid');
          invalidTrajCount++;
          continue;
        }
        if (!verifiedInput || verifiedInput.corrupt) {
          fetchedByDigest.set(traj.sha256, 'invalid');
          invalidTrajCount++;
          continue;
        }
        let decodedCount: number;
        let decodedDuration: number;
        try {
          const decoded = decodeSfTrajectory(cached.bytes, { maxBytes: MAX_XR_HANDOFF_TRAJECTORY_BYTES });
          decodedCount = decoded.droneCount;
          decodedDuration = decoded.durationMs;
        } catch {
          fetchedByDigest.set(traj.sha256, 'invalid');
          invalidTrajCount++;
          continue;
        }
        const currentMatches = aliasMatchesMeta(traj, cached.bytes.byteLength, decodedCount, decodedDuration);
        const hasValidAlias = currentMatches || trajSpecs.slice(idx + 1).some(
          (other) => other.sha256 === traj.sha256 && !seenTrajIds.has(other.id)
            && aliasMatchesMeta(other, cached.bytes.byteLength, decodedCount, decodedDuration),
        );
        // R8-L1: Only retain & memoize if at least one alias matches the verified binary metadata; never re-fetch/re-hash
        // valid bytes when an earlier alias had stale metadata while a later alias is valid!
        if (!hasValidAlias) {
          fetchedByDigest.set(traj.sha256, 'invalid');
          invalidTrajCount++;
          continue;
        }
        try {
          if (!store) store = new BundleAssetStore(MAX_XR_TRAJECTORY_STORE_BYTES);
          tempLeases.push(store.retain([verifiedInput]));
        } catch {
          oversizedTrajCount++;
          continue;
        }
        chargedDigests.add(traj.sha256);
        aggregateTrajBytes += cached.bytes.byteLength;
        fetchedByDigest.set(traj.sha256, {
          bytes: cached.bytes.byteLength,
          droneCount: decodedCount,
          durationMs: decodedDuration,
        });
        if (currentMatches) {
          admittedEntries.push(manifestEntry);
        } else {
          invalidTrajCount++;
        }
      }
      if (store && admittedEntries.length > 0) {
        try {
          spectacleAssets = store.retainEntries(admittedEntries, [...chargedDigests]);
        } catch {
          oversizedTrajCount += admittedEntries.length;
        }
      }
    } finally {
      for (const lease of tempLeases) lease.release();
    }
  }
  // Resolve any shared model digests whose trajectory entries were skipped before reading (e.g. declared > 16 MiB or > 64 MiB).
  for (const digest of sharedModelDigests) {
    if (resolvedSharedModels.has(digest)) continue;
    resolvedSharedModels.add(digest);
    const cached = await safeReadCachedAsset(digest, true);
    if (cached && hasGlbMagic(cached.bytes) && await safeSha256Matches(cached.bytes, digest)) {
      cachedModels.set(digest, cached.bytes);
    } else if (stageModelDigests.has(digest)) {
      missingModelCount++;
    }
  }

  const missingNotice = missingModelCount > 0
    ? `${missingModelCount} custom 3D ${missingModelCount === 1 ? 'model was' : 'models were'} not in local cache and ${missingModelCount === 1 ? 'is' : 'are'} shown as bounding placeholders.`
    : undefined;
  const trajNotice = missingTrajCount > 0 || oversizedTrajCount > 0 || invalidTrajCount > 0
    ? [
        oversizedTrajCount > 0 ? `${oversizedTrajCount} drone trajectory ${oversizedTrajCount === 1 ? 'asset exceeds' : 'assets exceed'} the 16 MiB per-asset / 64 MiB aggregate VR limit.` : '',
        invalidTrajCount > 0 ? `${invalidTrajCount} drone trajectory ${invalidTrajCount === 1 ? 'asset failed' : 'assets failed'} VR binary/metadata verification.` : '',
        missingTrajCount > 0 ? `${missingTrajCount} drone trajectory ${missingTrajCount === 1 ? 'asset was' : 'assets were'} unavailable in local cache.` : '',
      ].filter(Boolean).join(' ')
    : undefined;
  const rawHandoffWarnings = Array.isArray(record.warnings)
    ? record.warnings
        .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
        .map((w) => w.trim().slice(0, 240))
    : [];
  // R7-L2: Preserve up to 16 warnings verbatim and append an explicit omitted-warning summary if > 16 exist.
  const handoffWarnings = rawHandoffWarnings.length > 16
    ? [
        ...rawHandoffWarnings.slice(0, 16),
        `… and ${rawHandoffWarnings.length - 16} more handoff ${rawHandoffWarnings.length - 16 === 1 ? 'warning' : 'warnings'} omitted.`,
      ]
    : rawHandoffWarnings;
  const takeNotices = [...handoffWarnings, ...collectUnsupportedNotices(parsed, audioAssets, droppedEasySky)];
  const combinedNotices = [missingNotice, trajNotice, ...takeNotices].filter((msg): msg is string => Boolean(msg));

  return {
    isCustom: true,
    title: parsed.rig.name?.trim() || 'Custom Stage',
    rig: parsed.rig,
    stage: parsed.stage,
    crowd: parsed.crowd,
    showState: safeShowState,
    cues: parsed.cues,
    timeline: parsed.timeline,
    spectacle: effectiveSpectacle,
    spectacleAssets: droppedEasySky ? undefined : spectacleAssets,
    media: parsed.media,
    controls: parsed.controls,
    activeCueId: parsed.activeCueId,
    assetDigests,
    cachedModels,
    audioAssets,
    takeNotices,
    fallbackNotice: combinedNotices.length > 0 ? combinedNotices.join(' ') : undefined,
  };
}
