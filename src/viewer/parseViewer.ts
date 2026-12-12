import { normalizeDesign } from '../data/stageDesign';
import { parseRigJson } from '../data/rigImport';
import { MAX_SHOW_JSON_BYTES, parseShowFile, preloadShowSchemaForDocumentJson } from '../data/showFile';
import type { BundleAsset } from '../data/showBundle';
import type { BundleAssetBudgetOptions, BundleAssetInput } from '../data/bundleAssets';
import type { RigConfig } from '../types/show';

export type ParsedViewerDocument =
  | { kind: 'show'; file: ReturnType<typeof parseShowFile>; nextRig: RigConfig; bundledMedia: BundleAsset[];
    bundledAssets?: readonly BundleAssetInput[]; warnings?: string[] }
  | { kind: 'rig'; rig: RigConfig };

/**
 * Pure parser for versioned StageForge show JSON or rig-only JSON opened in pitch viewer mode.
 * Never mutates desk state or localStorage.
 */
export function parseViewerJson(rawJson: string, bundledMedia: BundleAsset[] = []): ParsedViewerDocument {
  const json = rawJson.charCodeAt(0) === 0xfeff ? rawJson.slice(1) : rawJson;
  if (json.length > MAX_SHOW_JSON_BYTES || new TextEncoder().encode(json).length > MAX_SHOW_JSON_BYTES) {
    throw new Error('This JSON file exceeds the 32 MiB limit.');
  }
  let object: unknown;
  try {
    object = JSON.parse(json);
  } catch {
    throw new Error('Choose a valid StageForge show or rig JSON file.');
  }
  if (!object || typeof object !== 'object' || !('format' in object)) {
    return { kind: 'rig', rig: normalizeDesign(parseRigJson(json)) };
  }
  const file = parseShowFile(json);
  return { kind: 'show', file, nextRig: normalizeDesign(file.rig), bundledMedia };
}

/**
 * Pure async verifier & parser for any viewer input (File, JSON string, or bundle Uint8Array).
 * Bundles run full manifest + SHA-256 verification before returning.
 */
export async function parseViewerSource(source: File | string | Uint8Array, options?: BundleAssetBudgetOptions): Promise<ParsedViewerDocument> {
  const isZipBundleFile = typeof source !== 'string' && !(source instanceof Uint8Array)
    && (source.name.toLowerCase().endsWith('.zip') || source.name.toLowerCase().endsWith('.sfshow'));
  if (source instanceof Uint8Array || isZipBundleFile) {
    const { MAX_BUNDLE_BYTES, openShowBundle } = await import('../data/showBundle');
    if ((source instanceof Uint8Array ? source.byteLength : source.size) > MAX_BUNDLE_BYTES) {
      throw new Error('This show exceeds the 512 MiB in-memory bundle limit.');
    }
    const bytes = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer());
    const bundle = await openShowBundle(bytes, options);
    return { kind: 'show', file: bundle.show, nextRig: normalizeDesign(bundle.show.rig), bundledMedia: bundle.files,
      bundledAssets: bundle.assets, warnings: bundle.warnings };
  }
  if (typeof source !== 'string') {
    const lower = source.name.toLowerCase();
    if (!lower.endsWith('.json')) {
      const mvr = lower.endsWith('.mvr') ? ' Exit viewer to import MVR files.' : '';
      const glb = lower.endsWith('.glb')
        ? ' Pitch viewer is read-only — exit viewer and use Stage Designer → Import GLB 3D model to add 3D props.'
        : '';
      throw new Error('Pitch viewer opens StageForge shows (.sfshow, .stageforge.show.json) and bundles (.stageforge.zip).' + mvr + glb);
    }
    if (source.size > MAX_SHOW_JSON_BYTES) throw new Error('This JSON file exceeds the 32 MiB limit.');
  }
  const text = typeof source === 'string' ? source : await source.text();
  await preloadShowSchemaForDocumentJson(text);
  const { parseLooseShow, relinkBundleAssets } = await import('../data/showBundle');
  const loose = parseLooseShow(text);
  if (!loose) return parseViewerJson(text);
  if (loose.entries.some(entry => entry.required)) {
    throw new Error('Open this show on the desk to relink required assets, then save a show bundle for Pitch Viewer.');
  }
  const linked = await relinkBundleAssets(loose.entries, [], options);
  return { kind: 'show', file: loose.show, nextRig: normalizeDesign(loose.show.rig), bundledMedia: [],
    bundledAssets: linked.assets, warnings: linked.warnings };
}
