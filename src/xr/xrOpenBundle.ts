import { hasBundleAssetData } from '../data/bundleAssets';
import type { MediaPool } from '../data/mediaPool';
import { openShowBundle, XR_BUNDLE_LIMITS } from '../data/showBundle';
import { saveCustomStageForXrWalk } from './xrHandoff';

export type OpenXrBundleResult =
  | { ok: true; walkId: string; title: string; warnings: string[] }
  | { ok: false; error: string };

/**
 * Lazy-loaded standalone `.stageforge.zip` importer for the `xr-show.html` landing card.
 * Enforces `XR_BUNDLE_LIMITS` (64 MiB compressed, 64 MiB inflated, 16 MiB/audio, 4 MiB JSON)
 * pre-extraction, verifies canonical SHA-256 digests and show schema, and stages all GLB props
 * + audio files into IndexedDB BEFORE returning a `walkId` so errors never disrupt the active show.
 */
export async function openXrShowBundleFile(
  file: File,
  options?: { mediaPool?: MediaPool },
): Promise<OpenXrBundleResult> {
  if (!file) {
    return { ok: false, error: 'Choose a StageForge show (.sfshow) or bundle (.stageforge.zip) file.' };
  }
  if (file.size > XR_BUNDLE_LIMITS.maxArchiveBytes) {
    return {
      ok: false,
      error: `“${file.name}” exceeds the 64 MiB standalone VR bundle limit.`,
    };
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const bundle = await openShowBundle(bytes, { limits: XR_BUNDLE_LIMITS });

    const modelByDigest = new Map<string, Uint8Array>();
    const trajectoryByDigest = new Map<string, Uint8Array>();
    for (const asset of bundle.assets) {
      if (!hasBundleAssetData(asset)) continue;
      if (asset.entry.role === 'venue-prop-glb') {
        if (!modelByDigest.has(asset.entry.sha256)) {
          const data = asset.data;
          if (data) modelByDigest.set(asset.entry.sha256, data);
        }
      } else if (asset.entry.role === 'drone-trajectory') {
        // R4-M6: Deduplicate copying `asset.data` getter by SHA-256 digest so aliases never multiply RAM.
        if (!trajectoryByDigest.has(asset.entry.sha256)) {
          const data = asset.data;
          if (data) trajectoryByDigest.set(asset.entry.sha256, data);
        }
      }
    }

    const audioByName = new Map<string, File>();
    for (const item of bundle.files) {
      if (item.kind === 'file') {
        audioByName.set(item.file.name, item.file);
      }
    }

    const saved = await saveCustomStageForXrWalk({
      showFile: bundle.show,
      resolveModelBytes: (digest) => modelByDigest.get(digest),
      resolveTrajectoryBytes: (_id, digest) => trajectoryByDigest.get(digest),
      resolveAudioFile: (name) => audioByName.get(name),
      mediaPool: options?.mediaPool,
    });
    if (!saved.ok || !saved.id) {
      return {
        ok: false,
        error: saved.reason ?? 'Could not stage this StageForge bundle for VR playback.',
      };
    }

    const warnings = [...bundle.warnings, ...(saved.warnings ?? [])];
    return {
      ok: true,
      walkId: saved.id,
      title: bundle.show.rig.name?.trim() || 'Custom Stage',
      warnings,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not open this StageForge bundle.',
    };
  }
}
