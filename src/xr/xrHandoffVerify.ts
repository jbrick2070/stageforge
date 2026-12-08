import {
  deleteXrHandoff,
  getCachedAsset,
  type XrHandoffAudioAsset,
  type XrHandoffRecord,
} from '../data/assetCache';
import { isBundleDigest, sha256 } from '../data/bundleAssets';
import { clampXrShowState } from '../data/demoLooks';
import { LIVE_WALL_URL } from '../data/liveWall';
import { defaultMediaPool, type MediaPool } from '../data/mediaPool';
import { parseShowFile, type StageForgeShowFile } from '../data/showFile';
import { hasMeaningfulSpectacle } from '../data/spectacleSemantics';
import {
  defaultSignalTowerWalk,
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

const SAFE_AUDIO_MIME_RE = /^audio\/[\w.+-]+$/i;

function isPlayableTimeline(timeline: StageForgeShowFile['timeline']): boolean {
  return Boolean(timeline && (timeline.events.length > 0 || timeline.durationMs > 0));
}

function collectUnsupportedNotices(
  parsed: StageForgeShowFile,
  hydratedAudio: ReadonlyMap<string, HydratedXrAudioAsset>,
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
  if (hasMeaningfulSpectacle(parsed.spectacle)) notices.push(XR_SPECTACLE_NOTICE);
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
  | { ok: true; parsed: ReturnType<typeof parseShowFile>; assetDigests: string[]; audioAssets: XrHandoffAudioAsset[] }
  | { ok: false; expired?: boolean; reason: string }
> {
  const envelope = await verifyXrHandoffEnvelope(record, nowMs);
  if (!envelope.ok) return envelope;
  try {
    const parsed = parseShowFile(record.showJson);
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
): Promise<ResolvedXrWalk> {
  let parsed: ReturnType<typeof parseShowFile>;
  try {
    parsed = parseShowFile(record.showJson);
  } catch {
    void deleteXrHandoff(walkId);
    if (audioAssetRefs.length > 0) {
      void mediaPool.replacePins(xrHandoffPinId(walkId), new Set()).catch(() => {});
    }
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

  const missingNotice = missingModelCount > 0
    ? `${missingModelCount} custom 3D ${missingModelCount === 1 ? 'model was' : 'models were'} not in local cache and ${missingModelCount === 1 ? 'is' : 'are'} shown as bounding placeholders.`
    : undefined;
  const takeNotices = collectUnsupportedNotices(parsed, audioAssets);
  const combinedNotices = [missingNotice, ...takeNotices].filter((msg): msg is string => Boolean(msg));

  return {
    isCustom: true,
    title: parsed.rig.name?.trim() || 'Custom Stage',
    rig: parsed.rig,
    stage: parsed.stage,
    crowd: parsed.crowd,
    showState: safeShowState,
    cues: parsed.cues,
    timeline: parsed.timeline,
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
