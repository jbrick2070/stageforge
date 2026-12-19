import { inflateSync, strFromU8, strToU8, zipSync } from 'fflate';
import {
  bundleAssetPath, checkBundleAssetBudget, corruptBundleAssetError, gdtfSpecKey, hasBundleAssetData, isBundleDigest, isGdtfBundleAsset, MAX_BUNDLE_ENTRIES,
  optionalBundleAssetWarning, parseBundleAssetEntries, portableBundleName, requiredBundleAssetError, sha256,
  verifyBundleAssetInputs, type AssetBundleReference, type BundleAssetBudgetOptions, type BundleAssetInput, type BundleAssetManifestEntry, type BundleAssetStore,
} from './bundleAssets';
import {
  avMappingMediaNames, AV_MAPPING_MEDIA_KINDS, MAX_SHOW_JSON_BYTES, parseShowFileAsync, parseShowValue, referencedFiles, resolveAvMappingMedia,
  showSchemaVersionOf, ensureShowSchemas, type StageForgeShowFile,
} from './showFile';
import { parseRigJson } from './rigImport';
import { readJsonSource } from './jsonSource';
import { getCachedAsset, putCachedAsset } from './assetCache';
import type { SpectacleDocument, SpectacleTrajectoryAsset } from '../types/spectacleTypes';
import type { ShowSaveArchiveFormat } from './documentReplacement';

export { relinkBundleAssets, type BundleAssetManifestEntry } from './bundleAssets';

type AssetKind = 'file' | 'image' | 'video';
export type MediaEntry = { kind: AssetKind; name: string; path: string; mime: string; bytes: number; sha256: string; durationSec: number | null };
export type BundleFormat = 'stageforge-bundle' | 'stageforge-template';
type ManifestBody = { format: BundleFormat; show: { bytes: number; sha256: string }; media: MediaEntry[] };
type Manifest = ManifestBody & ({ version: 1 } | { version: 2; assets: readonly BundleAssetManifestEntry[] });
export type BundleAsset = { kind: AssetKind; file: File };

let venuePropCacheQueue = Promise.resolve();

export function cacheOpenedVenueProps(assets: readonly BundleAssetInput[]): Promise<void> {
  venuePropCacheQueue = venuePropCacheQueue.then(async () => {
    const seen = new Set<string>();
    for (const asset of assets) {
      const { entry } = asset;
      if (entry.role !== 'venue-prop-glb' || seen.has(entry.sha256) || !hasBundleAssetData(asset)) continue;
      seen.add(entry.sha256);
      try { await putCachedAsset(entry.sha256, asset.data!, entry); }
      catch { /* The opened bundle still owns its bytes even when local caching fails. */ }
    }
  });
  return venuePropCacheQueue;
}

const IMPORT_MESSAGES = { tooLarge: 'This JSON file exceeds the 32 MiB limit.', invalid: 'Choose a valid StageForge JSON file.' };
const LOOSE_MESSAGES = { tooLarge: 'This show JSON file exceeds the 32 MiB limit.', invalid: 'Choose a valid StageForge show JSON file.' };

export type ParsedDocumentJson =
  | { kind: 'show'; show: StageForgeShowFile }
  | { kind: 'rig'; rig: ReturnType<typeof parseRigJson> }
  | { kind: 'loose'; show: StageForgeShowFile; entries: readonly BundleAssetManifestEntry[] };

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

function looseFromValue(raw: unknown, decode: (show: unknown) => StageForgeShowFile) {
  if (!isObject(raw) || !('format' in raw) || raw.format !== LOOSE_FORMAT) return;
  const { version, show, assets } = raw;
  if (version !== 2 || !show) throw new Error('Unsupported StageForge loose bundle manifest.');
  return { show: decode(show), entries: parseBundleAssetEntries(assets) };
}

/**
 * Classify and decode a plain document JSON string (show, loose bundle or rig) with ONE JSON.parse.
 * Schemas for the document version are loaded from the parsed object before decoding.
 */
export async function parseDocumentJsonAsync(source: string): Promise<ParsedDocumentJson> {
  const { text, value } = readJsonSource(source, MAX_META, IMPORT_MESSAGES);
  if (isObject(value) && 'format' in value) {
    const version = showSchemaVersionOf(value);
    if (version) await ensureShowSchemas([version]);
    const loose = looseFromValue(value, show => parseShowValue(show));
    if (loose) return { kind: 'loose', ...loose };
    return { kind: 'show', show: parseShowValue(value) };
  }
  return { kind: 'rig', rig: parseRigJson(text) };
}

export function parseImportedShowJson(rawJson: string) {
  const { text, value } = readJsonSource(rawJson, MAX_META, IMPORT_MESSAGES);
  return isObject(value) && 'format' in value
    ? { kind: 'show' as const, show: parseShowValue(value) }
    : { kind: 'rig' as const, rig: parseRigJson(text) };
}

export async function serializeShowSave(
  format: ShowSaveArchiveFormat,
  show: StageForgeShowFile,
  media: ReadonlyMap<string, { file: File }>,
  entries: readonly BundleAssetManifestEntry[],
  reference?: AssetBundleReference,
) {
  if (format === 'sfshow' || format === 'bundle') {
    return { blob: await createShowBundle(show, media, reference) };
  }
  return { text: format === 'loose-show' ? serializeLooseShow(show, entries) : serializeShowJson(show) };
}

export async function fetchShowExample(name: string) {
  const folder = import.meta.env.BASE_URL + 'examples/';
  const mediaName = name === 'amber-walk-on' || name === 'split-rig' ? 'amber-clouds.mp4' : undefined;
  const [show, video] = await Promise.all([
    fetch(folder + name + '.stageforge.show.json'),
    mediaName ? fetch(folder + mediaName) : undefined,
  ]);
  if (!show.ok || (video && !video.ok)) throw new Error('The example files could not be opened.');
  const [json, blob] = await Promise.all([show.text(), video?.blob()]);
  const media: BundleAsset[] = blob && mediaName
    ? [{ kind: 'video', file: new File([blob], mediaName, { type: 'video/mp4' }) }]
    : [];
  const parsed = await parseDocumentJsonAsync(json);
  return { document: (parsed.kind === 'rig' ? parsed : { kind: 'show' as const, show: parsed.show }), media };
}

// The browser implementation holds the archive in memory during import/export.
export const MAX_BUNDLE_BYTES = 512 * 1024 * 1024;
const MAX_META = MAX_SHOW_JSON_BYTES;

function encodeBoundedJson(value: unknown, label: string) {
  const encoder = new TextEncoder();
  let text = JSON.stringify(value, null, 2) + '\n';
  let bytes = text.length <= MAX_META ? encoder.encode(text) : undefined;
  if (!bytes || bytes.length > MAX_META) {
    text = JSON.stringify(value);
    bytes = text.length <= MAX_META ? encoder.encode(text) : undefined;
  }
  if (!bytes || bytes.length > MAX_META) throw new Error(`${label} exceeds the 32 MiB JSON limit.`);
  return { text, bytes };
}

export function serializeShowJson(show: StageForgeShowFile): string {
  return encodeBoundedJson(show, 'This show').text;
}
const DIGEST_STUB = '0'.repeat(64);
const LOOSE_FORMAT = 'stageforge-loose-bundle';

export interface BundleLimitsPolicy {
  readonly maxArchiveBytes?: number;
  readonly maxInflatedBytes?: number;
  readonly maxAudioFileBytes?: number;
  readonly maxMetaBytes?: number;
  /** Optional per-asset cap for `drone-trajectory` entries (M8: skips inflating oversized trajectories pre-extraction). */
  readonly maxTrajectoryBytes?: number;
}

export interface OpenShowBundleOptions extends BundleAssetBudgetOptions {
  readonly limits?: BundleLimitsPolicy;
  /** Only the desk editor opts into opening production templates; Pitch Viewer & XR fail closed. */
  readonly allowTemplate?: boolean;
}

/** Strict XR standalone `.stageforge.zip` limits enforced during ZIP directory indexing before extraction. */
export const XR_BUNDLE_LIMITS: Readonly<Required<BundleLimitsPolicy>> = Object.freeze({
  maxArchiveBytes: 64 * 1024 * 1024,
  maxInflatedBytes: 64 * 1024 * 1024,
  maxAudioFileBytes: 16 * 1024 * 1024,
  maxMetaBytes: 4 * 1024 * 1024,
  maxTrajectoryBytes: 16 * 1024 * 1024,
});

function formatLimitMiB(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return Number.isInteger(mib) ? `${mib} MiB` : `${mib.toFixed(1)} MiB`;
}

const sizeError = (limitBytes = MAX_BUNDLE_BYTES) =>
  new Error(`This show exceeds the ${formatLimitMiB(limitBytes)} in-memory bundle limit.`);

function keyParts(key: string) {
  const split = key.indexOf(':');
  const kind = key.slice(0, split) as AssetKind;
  const name = key.slice(split + 1);
  if (!['file','image','video'].includes(kind) || !portableBundleName(name))
    throw new Error(`"${name}" cannot be stored in a bundle. Rename it without slashes, colons or control characters and relink it.`);
  return { kind, name, path: 'media/' + kind + '/' + name };
}

function readDuration(kind: AssetKind, file: File): Promise<number | null> {
  if (kind === 'image' || typeof document === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    const el = document.createElement(kind === 'video' ? 'video' : 'audio');
    const url = URL.createObjectURL(file);
    const finish = (time: number | null) => {
      clearTimeout(timeout);
      el.onloadedmetadata = null;
      el.onerror = null;
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(time);
    };
    const timeout = setTimeout(() => finish(null), 2000);
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) ? el.duration : null);
    el.onerror = () => finish(null);
    el.preload = 'metadata';
    el.src = url;
  });
}

export async function createShowBundle(
  show: StageForgeShowFile,
  assets: ReadonlyMap<string, { file: File }>,
  typed?: AssetBundleReference | readonly BundleAssetInput[],
  format: BundleFormat = 'stageforge-bundle',
): Promise<Blob> {
  if (typed && 'readAll' in typed) {
    const reference = typed.retain();
    try { return await writeShowBundle(show, assets, reference.readAll(), format); }
    finally { reference.release(); }
  }
  return writeShowBundle(show, assets, typed ?? [], format);
}

function referencedDroneTrajectories(doc: SpectacleDocument | undefined): Set<string> {
  const ids = new Set<string>();
  for (const group of doc?.droneGroups ?? []) {
    if (group.assetId) ids.add(group.assetId);
  }
  for (const program of doc?.programs ?? []) {
    for (const track of program.droneTracks ?? []) {
      if (track.trajectoryAssetId) ids.add(track.trajectoryAssetId);
    }
  }
  return ids;
}

/** Referenced trajectories bind the asset role, ID and content independently of manifest flags. */
function verifyDocumentAssets(
  show: StageForgeShowFile, entries: readonly BundleAssetManifestEntry[], hasData?: (path: string) => boolean,
  phase: 'open' | 'save' = 'save',
): void {
  const spectacle = show.spectacle;
  if (!spectacle?.assets?.length) return;
  const referenced = referencedDroneTrajectories(spectacle);
  const byId = new Map(entries.filter(entry => entry.role === 'drone-trajectory').map(entry => [entry.id, entry]));
  for (const asset of spectacle.assets) {
    const entry = byId.get(asset.id);
    const required = referenced.has(asset.id);
    if (!entry && !required) continue;
    if (!entry || entry.sha256 !== asset.sha256 || entry.bytes !== asset.bytes || (required && hasData && !hasData(entry.path))) {
      throw new Error(phase === 'open'
        ? `This bundle's drone trajectory asset "${asset.id}" is missing or does not match the show's recorded digest.`
        : `Missing required drone trajectory asset "${asset.id}". Relink the original in Show files before saving a bundle.`);
    }
  }
}

export function trajectoryAttachment(asset: SpectacleTrajectoryAsset): BundleAssetManifestEntry {
  const name = `${asset.id}.sf-trajectory`;
  return {
    id: asset.id, role: asset.role, sha256: asset.sha256, bytes: asset.bytes,
    path: bundleAssetPath(asset.sha256), name, mime: 'application/octet-stream', required: true,
    provenance: { source: 'show', importedAt: '1970-01-01T00:00:00.000Z', originalName: name },
  };
}

const trajectoryCheckpoints = new WeakMap<AssetBundleReference, Promise<void>>();

export function cacheCheckpointTrajectories(reference: AssetBundleReference, lease: AssetBundleReference): Promise<void> {
  const pending = trajectoryCheckpoints.get(reference);
  if (pending) return pending;
  const saving = (async () => {
    const seen = new Set<string>();
    for (const entry of lease.entries) {
      if (entry.role !== 'drone-trajectory' || seen.has(entry.sha256)) continue;
      const data = lease.read(entry.role, entry.id);
      if (!data) continue;
      seen.add(entry.sha256);
      if (!await putCachedAsset(entry.sha256, data, entry)) trajectoryCheckpoints.delete(reference);
    }
  })().catch(() => { trajectoryCheckpoints.delete(reference); });
  trajectoryCheckpoints.set(reference, saving);
  return saving;
}

export async function recoverCheckpointTrajectories(
  show: StageForgeShowFile, store: BundleAssetStore,
): Promise<AssetBundleReference | undefined> {
  const entries = (show.spectacle?.assets ?? []).map(trajectoryAttachment);
  if (!entries.length) return;
  const found = new Map<string, Uint8Array>();
  const available: BundleAssetManifestEntry[] = [];
  const attempted = new Set<string>();
  for (const entry of entries) {
    if (attempted.has(entry.sha256)) continue;
    attempted.add(entry.sha256);
    try { store.checkCapacity([...available, entry]); }
    catch { continue; } // The user can relink the original after freeing space.
    const record = await getCachedAsset(entry.sha256, true);
    if (record?.bytes.byteLength !== entry.bytes) continue;
    found.set(entry.sha256, record.bytes);
    available.push(entry);
  }
  const matched = entries.filter(entry => found.get(entry.sha256)?.byteLength === entry.bytes);
  if (!matched.length) return;
  const assets = await verifyBundleAssetInputs(matched, entry => found.get(entry.sha256), new Set(found.keys()));
  const usable = assets.filter(hasBundleAssetData);
  if (!usable.length) return;
  try { return store.retain(usable); }
  catch { return undefined; } // A concurrent document may have reserved the remaining capacity.
}

/** Digests of the clips AV mappings recorded for `name`, if any mapping pinned one. */
function mappingDigests(stage: StageForgeShowFile['stage'], name: string): string[] {
  return (stage?.av?.videoMappings ?? []).flatMap(m => m.source?.mediaName === name && m.source.sha256 ? [m.source.sha256] : []);
}

/** Files to embed: explicit references plus mapping-only clips, picking by digest when a name is ambiguous. */
async function writerReferencedKeys(show: StageForgeShowFile, assets: ReadonlyMap<string, { file: File }>) {
  const keys = referencedFiles(show.media, show.cues, show.timeline, show.stage);
  const { resolved, missing, ambiguous } = resolveAvMappingMedia(show.stage, key => assets.has(key));
  for (const name of ambiguous) {
    const digests = mappingDigests(show.stage, name);
    if (!digests.length) continue;
    for (const kind of AV_MAPPING_MEDIA_KINDS) {
      const key = kind + ':' + name;
      if (digests.includes(await sha256(new Uint8Array(await assets.get(key)!.file.arrayBuffer())))) { resolved.set(name, key); break; }
    }
  }
  for (const key of resolved.values()) keys.add(key);
  for (const name of missing) keys.add('video:' + name);
  return keys;
}

async function writeShowBundle(
  show: StageForgeShowFile,
  assets: ReadonlyMap<string, { file: File }>,
  typedInputs: readonly BundleAssetInput[],
  format: BundleFormat = 'stageforge-bundle',
): Promise<Blob> {
  const refs = [...await writerReferencedKeys(show, assets)];
  if (format === 'stageforge-template' && refs.length) {
    throw new Error('Production templates cannot embed show media references.');
  }
  const missing = refs.filter(key => !assets.has(key));
  if (missing.length) throw new Error('Relink these files before saving the bundle: ' + missing.map(key => keyParts(key).name).join(', '));
  const typedEntries = parseBundleAssetEntries(typedInputs.map(input => input.entry));
  if (refs.length + typedEntries.length + 2 > MAX_BUNDLE_ENTRIES) {
    throw new Error('Too many show entries for this bundle.');
  }
  const blobs = new Map<string, BundleAssetInput>();
  const present: BundleAssetManifestEntry[] = [];
  const version = format === 'stageforge-template' || typedEntries.length > 0 ? 2 : 1;
  if (version === 2) {
    typedInputs.forEach((input, index) => {
      if (!hasBundleAssetData(input)) return;
      blobs.set(typedEntries[index].path, input);
      present.push(typedEntries[index]);
    });
    for (const entry of typedEntries) if (entry.required && !blobs.has(entry.path)) throw requiredBundleAssetError(entry);
    checkBundleAssetBudget(present);
  }
  verifyDocumentAssets(show, typedEntries, path => blobs.has(path));
  const { bytes: showBytes } = encodeBoundedJson(show, 'Bundle show.json');
  const media = refs.map(key => ({ ref: keyParts(key), file: assets.get(key)!.file }));
  const sizes = new Map<string, number>([['show.json', showBytes.length], ['manifest.json', 0]]);
  for (const { ref, file } of media) sizes.set(ref.path, file.size);
  for (const entry of present) sizes.set(entry.path, entry.bytes);
  // STORE archive size is known before zipSync allocates it (two headers and names per file).
  const archiveSize = () => [...sizes].reduce((size, [path, bytes]) => size + 76 + 2 * strToU8(path).length + bytes, 22);
  if (archiveSize() > MAX_BUNDLE_BYTES) throw sizeError();
  const showEntry = { bytes: showBytes.length, sha256: DIGEST_STUB };
  const manifest: Manifest = version === 2
    ? { format, version, show: showEntry, media: [], assets: typedEntries }
    : { format, version, show: showEntry, media: [] };
  for (const { ref, file } of media) {
    const durationSec = await readDuration(ref.kind, file);
    manifest.media.push({ ...ref, mime: file.type, durationSec, bytes: file.size, sha256: DIGEST_STUB });
  }
  const manifestBytes = encodeBoundedJson(manifest, 'Bundle manifest.json').bytes.length;
  sizes.set('manifest.json', manifestBytes);
  if (archiveSize() > MAX_BUNDLE_BYTES) throw sizeError();
  showEntry.sha256 = await sha256(showBytes);
  const files: Record<string, Uint8Array> = { 'show.json': showBytes };
  for (const [i, { ref, file }] of media.entries()) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength !== file.size) throw new Error(`Could not read media file "${ref.name}".`);
    files[ref.path] = bytes;
    manifest.media[i].sha256 = await sha256(bytes);
  }
  for (const name of avMappingMediaNames(show.stage)) {
    const digests = mappingDigests(show.stage, name);
    const candidates = manifest.media.filter(entry => entry.name === name && entry.kind !== 'file');
    if (digests.length && !candidates.some(entry => digests.includes(entry.sha256))) {
      throw new Error(`The linked clip "${name}" does not match the file recorded in its AV mapping. Relink the original before saving a bundle.`);
    }
  }
  for (const [path, input] of blobs) files[path] = input.data!;
  files['manifest.json'] = encodeBoundedJson(manifest, 'Bundle manifest.json').bytes;
  // A fixed timestamp keeps bundles of identical shows byte-identical.
  let zip: Uint8Array;
  try {
    zip = zipSync(files, { level: 0, mtime: '2000-01-01T00:00:00Z' });
  } catch (error) {
    if (error instanceof RangeError) throw sizeError();
    throw new Error('Could not package this StageForge bundle.');
  }
  if (zip.length > MAX_BUNDLE_BYTES) throw sizeError();
  return new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

// Only types the desk can decode for each kind survive; anything else becomes untyped bytes.
const MIME_FOR: Record<AssetKind, RegExp> = { file: /^audio\/[\w.+-]+$/i, image: /^image\/[\w.+-]+$/i, video: /^video\/[\w.+-]+$/i };
const DIRECTORIES = new Set(['media/', 'media/file/', 'media/image/', 'media/video/', 'assets/']);
type ZipEntry = { bytes: number; compression: number; start: number; end: number };
const badZip = () => new Error('Cannot read this StageForge bundle archive.');

/** Inspect the entire central directory before allocating any uncompressed buffers. */
function indexBundleArchive(archive: Uint8Array, limits?: BundleLimitsPolicy): Map<string, ZipEntry> {
  const maxArchiveBytes = limits?.maxArchiveBytes ?? MAX_BUNDLE_BYTES;
  const maxInflatedBytes = limits?.maxInflatedBytes ?? MAX_BUNDLE_BYTES;
  const maxMetaBytes = limits?.maxMetaBytes ?? MAX_META;
  const maxAudioFileBytes = limits?.maxAudioFileBytes;
  if (archive.length > maxArchiveBytes) throw sizeError(maxArchiveBytes);
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const u64 = (offset: number) => {
    const value = Number(view.getBigUint64(offset, true));
    if (!Number.isSafeInteger(value)) throw sizeError(maxInflatedBytes);
    return value;
  };
  let footer = archive.length - 22;
  const minFooter = Math.max(0, footer - 65535);
  while (footer >= minFooter && (u32(footer) !== 0x06054b50 || footer + 22 + u16(footer + 20) !== archive.length)) footer--;
  if (footer < minFooter || u16(footer + 4) || u16(footer + 6) || u16(footer + 8) !== u16(footer + 10)) throw badZip();
  let count = u16(footer + 10);
  let directory = u32(footer + 16);
  let directorySize = u32(footer + 12);
  if (footer >= 20 && u32(footer - 20) === 0x07064b50) {
    const zip64 = u64(footer - 12);
    if (u32(footer - 16) || u32(footer - 4) !== 1 || zip64 + 56 > footer - 20 ||
        u32(zip64) !== 0x06064b50 || u32(zip64 + 16) || u32(zip64 + 20) || u64(zip64 + 24) !== u64(zip64 + 32)) throw badZip();
    count = u64(zip64 + 32);
    directorySize = u64(zip64 + 40);
    directory = u64(zip64 + 48);
    footer = zip64;
  }
  const directoryEnd = directory + directorySize;
  if (directoryEnd > footer) throw badZip();
  if (count > MAX_BUNDLE_ENTRIES) throw new Error('Too many entries in this StageForge bundle.');
  const entries = new Map<string, ZipEntry>();
  const seen = new Set<string>();
  const ranges: { start: number; end: number }[] = [];
  let total = 0;
  let cursor = directory;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > directoryEnd || u32(cursor) !== 0x02014b50 || u16(cursor + 34)) throw badZip();
    const flags = u16(cursor + 8);
    const compression = u16(cursor + 10);
    const nameEnd = cursor + 46 + u16(cursor + 28);
    const extraEnd = nameEnd + u16(cursor + 30);
    const next = extraEnd + u16(cursor + 32);
    if (next > directoryEnd || (flags & 0x41) || (compression !== 0 && compression !== 8)) throw badZip();
    const name = strFromU8(archive.subarray(cursor + 46, nameEnd), !(flags & 0x800));
    let [bytes, compressed, local] = [u32(cursor + 24), u32(cursor + 20), u32(cursor + 42)];
    if ([bytes, compressed, local].includes(0xffffffff)) {
      let extra = nameEnd;
      while (extra + 4 <= extraEnd && u16(extra) !== 1) extra += 4 + u16(extra + 2);
      if (extra + 4 > extraEnd) throw badZip();
      const size = u16(extra + 2);
      extra += 4;
      const limit = extra + size;
      if (limit > extraEnd) throw badZip();
      const read64 = (value: number) => {
        if (value !== 0xffffffff) return value;
        if (extra + 8 > limit) throw badZip();
        const result = u64(extra);
        extra += 8;
        return result;
      };
      [bytes, compressed, local] = [read64(bytes), read64(compressed), read64(local)];
    }
    cursor = next;
    if (seen.has(name)) throw new Error(`Duplicate bundle entry: ${name}`);
    seen.add(name);
    const meta = name === 'manifest.json' || name === 'show.json';
    const folder = DIRECTORIES.has(name) && bytes === 0;
    const elements = name.split('/');
    const media = elements.length === 3 && elements[0] === 'media' && Object.hasOwn(MIME_FOR, elements[1]) && portableBundleName(elements[2]);
    const typed = elements.length === 2 && elements[0] === 'assets' && isBundleDigest(elements[1]);
    if (!meta && !folder && !media && !typed) throw new Error(`Unexpected path in bundle: ${name}`);
    total += bytes;
    if (total > maxInflatedBytes) throw sizeError(maxInflatedBytes);
    if (meta && bytes > maxMetaBytes) {
      throw new Error(`Bundle metadata exceeds the ${formatLimitMiB(maxMetaBytes)} limit.`);
    }
    if (maxAudioFileBytes !== undefined && media && elements[1] === 'file' && bytes > maxAudioFileBytes) {
      throw new Error(`Audio file "${elements[2]}" exceeds the ${formatLimitMiB(maxAudioFileBytes)} limit.`);
    }
    if (compression === 0 && compressed !== bytes) throw new Error(`Corrupt bundle entry size: ${name}`);
    if (local + 30 > directory || u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== compression) throw badZip();
    const localNameEnd = local + 30 + u16(local + 26);
    const start = localNameEnd + u16(local + 28);
    const end = start + compressed;
    if (end > directory || strFromU8(archive.subarray(local + 30, localNameEnd), !(flags & 0x800)) !== name) throw badZip();
    ranges.push({ start: local, end });
    // Re-zipping extracted bundles can add zero-length folder entries.
    if (!folder) entries.set(name, { bytes, compression, start, end });
  }
  if (cursor !== directoryEnd && !(cursor + 6 <= directoryEnd && u32(cursor) === 0x05054b50 && cursor + 6 + u16(cursor + 4) === directoryEnd)) throw badZip();
  ranges.sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].start < ranges[i - 1].end) throw new Error('Overlapping bundle entries.');
  }
  return entries;
}

function isIntegrityEntry(value: unknown): value is { bytes: number; sha256: string } {
  if (!value || typeof value !== 'object' || !('bytes' in value) || !('sha256' in value)) return false;
  return typeof value.bytes === 'number' && Number.isSafeInteger(value.bytes) && value.bytes >= 0 && isBundleDigest(value.sha256);
}

export async function openShowBundle(archive: Uint8Array, options?: OpenShowBundleOptions) {
  const entries = indexBundleArchive(archive, options?.limits);
  if (!entries.has('manifest.json') || !entries.has('show.json')) throw new Error('Choose a StageForge bundle containing manifest.json and show.json.');
  const extract = (path: string): Uint8Array | undefined => {
    const entry = entries.get(path);
    if (!entry) return;
    const data = archive.subarray(entry.start, entry.end);
    if (entry.compression === 0) return data;
    try {
      // An extra byte distinguishes a complete entry from output clipped by a forged size.
      const bytes = inflateSync(data, { out: new Uint8Array(entry.bytes + 1) });
      if (bytes.length === entry.bytes) return bytes;
    } catch {
      // Report the same readable error for malformed and truncated streams.
    }
    throw new Error(`Cannot read bundle entry "${path}" (corrupt size or compression).`);
  };
  let manifest: Manifest;
  const manifestData = extract('manifest.json')!;
  try { manifest = JSON.parse(strFromU8(manifestData)); } catch { throw new Error('The StageForge bundle manifest is not valid JSON.'); }
  const isTemplate = manifest?.format === 'stageforge-template';
  if (isTemplate && !options?.allowTemplate) {
    throw new Error('Production templates must be opened on the StageForge desk to create a new show.');
  }
  if ((manifest?.format !== 'stageforge-bundle' && !isTemplate) ||
      (manifest.version !== 1 && manifest.version !== 2) ||
      (isTemplate && (manifest.version !== 2 || !Array.isArray(manifest.media) || manifest.media.length > 0)) ||
      !Array.isArray(manifest.media))
    throw new Error('Unsupported StageForge bundle manifest.');
  const typed = manifest.version === 2 ? parseBundleAssetEntries(manifest.assets) : [];
  if (manifest.media.length + typed.length + 2 > MAX_BUNDLE_ENTRIES) throw new Error('Too many entries in the StageForge bundle manifest.');
  const expected = new Set(['manifest.json', 'show.json']);
  const integrityError = (name: string) => new Error(`Bundle integrity check failed for ${name}.`);
  const checkEntry = (path: string, info: { bytes: number; sha256: string }, name: string) => {
    if (!isIntegrityEntry(info) || entries.get(path)?.bytes !== info.bytes) throw integrityError(name);
  };
  checkEntry('show.json', manifest.show, 'show.json');
  for (const entry of manifest.media) {
    if (!entry || typeof entry.name !== 'string' || typeof entry.mime !== 'string' || typeof entry.kind !== 'string' ||
        !(entry.durationSec === null || Number.isFinite(entry.durationSec) && entry.durationSec >= 0))
      throw new Error('Invalid media entry in the StageForge manifest.');
    const key = entry.kind + ':' + entry.name;
    if (keyParts(key).path !== entry.path || expected.has(entry.path)) throw new Error('Unexpected or repeated media reference: ' + entry.name);
    checkEntry(entry.path, entry, entry.name);
    expected.add(entry.path);
  }
  const showBytes = new Uint8Array(extract('show.json')!);
  if (await sha256(showBytes) !== manifest.show.sha256) throw integrityError('show.json');
  const show = await parseShowFileAsync(strFromU8(showBytes));
  const selectedProfiles = new Set(Object.values(show.interchange?.mvr?.fixtureSpecs ?? {}).map(({ spec }) => gdtfSpecKey(spec)));
  const recoverable = new Set<string>();
  const strict = new Set<string>();
  for (const entry of typed) {
    (isGdtfBundleAsset(entry) && selectedProfiles.has(gdtfSpecKey(entry.name)) ? recoverable : strict).add(entry.sha256);
  }
  for (const digest of strict) recoverable.delete(digest);
  const present: BundleAssetManifestEntry[] = [];
  for (const entry of typed) {
    const asset = entries.get(entry.path);
    if (!asset) {
      if (entry.required && !recoverable.has(entry.sha256)) throw requiredBundleAssetError(entry);
      continue;
    }
    expected.add(entry.path);
    if (asset.bytes !== entry.bytes) {
      if (!recoverable.has(entry.sha256)) throw corruptBundleAssetError(entry);
      continue;
    }
    present.push(entry);
  }
  if (entries.size !== expected.size) throw new Error('The bundle contains files not referenced by its manifest.');
  checkBundleAssetBudget(present);
  options?.checkAssetBudget?.(present);
  const needed = referencedFiles(show.media, show.cues, show.timeline, show.stage);
  const mappingNames = avMappingMediaNames(show.stage);
  const seenMedia = new Set<string>();
  for (const entry of manifest.media) {
    const mediaKey = entry.kind + ':' + entry.name;
    if (seenMedia.has(mediaKey)) throw new Error('Unexpected or repeated media reference: ' + entry.name);
    seenMedia.add(mediaKey);
    if (needed.delete(mediaKey)) continue;
    // Clips referenced only by AV mappings; mapping sources carry no kind, so either image or video is accepted.
    if (entry.kind === 'file' || !mappingNames.has(entry.name)) throw new Error('Unexpected or repeated media reference: ' + entry.name);
  }
  if (needed.size) throw new Error('The bundle does not match all media referenced by its show.');
  const mappingWarnings: string[] = [];
  const bundled = (name: string) => manifest.media.filter(entry => entry.name === name && entry.kind !== 'file');
  for (const name of mappingNames) {
    const candidates = bundled(name);
    const digests = mappingDigests(show.stage, name);
    if (!candidates.length) mappingWarnings.push(`AV mapping clip "${name}" is not included in this bundle. Relink it in Show files.`);
    else if (digests.length && !candidates.some(entry => digests.includes(entry.sha256))) {
      throw new Error(`AV mapping clip "${name}" does not match the file recorded in the show.`);
    } else if (candidates.length > 1) mappingWarnings.push(`AV mapping clip "${name}" exists as both a video and an image; the video is used.`);
  }
  verifyDocumentAssets(show, typed, undefined, 'open');
  const maxTrajBytes = options?.limits?.maxTrajectoryBytes;
  const skippedTrajWarnings: string[] = [];
  const typedToExtract: BundleAssetManifestEntry[] = [];
  for (const entry of typed) {
    if (maxTrajBytes !== undefined && entry.role === 'drone-trajectory' && entry.bytes > maxTrajBytes) {
      skippedTrajWarnings.push(`Drone trajectory “${entry.id}” exceeds the ${formatLimitMiB(maxTrajBytes)} limit and was skipped.`);
      continue;
    }
    typedToExtract.push(entry);
  }
  const assets = await verifyBundleAssetInputs(typedToExtract, entry => {
    const asset = entries.get(entry.path);
    if (asset && asset.bytes !== entry.bytes) throw corruptBundleAssetError(entry);
    return extract(entry.path);
  }, recoverable);
  const warnings = [
    ...mappingWarnings,
    ...skippedTrajWarnings,
    ...assets.flatMap(asset => asset.corrupt
      ? [`${corruptBundleAssetError(asset.entry).message} Relink the GDTF profile to resume preview.`]
      : hasBundleAssetData(asset) ? [] : [optionalBundleAssetWarning(asset.entry)]),
  ];
  const files: BundleAsset[] = [];
  for (const entry of manifest.media) {
    const bytes = new Uint8Array(extract(entry.path)!);
    if (await sha256(bytes) !== entry.sha256) throw integrityError(entry.name);
    files.push({ kind: entry.kind, file: new File([bytes], entry.name, { type: MIME_FOR[entry.kind].test(entry.mime) ? entry.mime : '' }) });
  }
  return { show, files, assets, manifestVersion: manifest.version, manifestFormat: manifest.format, warnings };
}

/** The loose bundle envelope keeps the canonical Show JSON independently usable. */
export function serializeLooseShow(show: StageForgeShowFile, entries: readonly BundleAssetManifestEntry[]): string {
  const snapshot = parseBundleAssetEntries(entries);
  verifyDocumentAssets(show, snapshot);
  if (!snapshot.length) return serializeShowJson(show);
  return encodeBoundedJson({ format: LOOSE_FORMAT, version: 2, show, assets: snapshot }, 'This loose show').text;
}

export function parseLooseShow(source: string): { show: StageForgeShowFile; entries: readonly BundleAssetManifestEntry[] } | undefined {
  return looseFromValue(readJsonSource(source, MAX_META, LOOSE_MESSAGES).value, show => parseShowValue(show));
}

export async function parseLooseShowAsync(source: string): Promise<{ show: StageForgeShowFile; entries: readonly BundleAssetManifestEntry[] } | undefined> {
  const { value } = readJsonSource(source, MAX_META, LOOSE_MESSAGES);
  const version = showSchemaVersionOf(value);
  if (version) await ensureShowSchemas([version]);
  return looseFromValue(value, show => parseShowValue(show));
}
