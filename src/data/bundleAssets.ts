export const MAX_RETAINED_BUNDLE_ASSET_BYTES = 256 * 1024 * 1024;
export const MAX_BUNDLE_ENTRIES = 8192;

const ASSET_ROLES = ['mvr-resource', 'gdtf-profile', 'equipment-pack', 'reference-dxf', 'venue-prop-glb', 'paperwork-template', 'media', 'drone-trajectory'] as const;
export type BundleAssetRole = typeof ASSET_ROLES[number];

export type BundleAssetProvenance = Readonly<{
  source: string;
  importedAt: string;
  originalName: string;
  originNote?: string;
}>;

export type BundleAssetManifestEntry = Readonly<{
  id: string;
  role: BundleAssetRole;
  name: string;
  path: string;
  mime: string;
  bytes: number;
  sha256: string;
  required: boolean;
  provenance: BundleAssetProvenance;
}>;

export type BundleAssetInput = Readonly<{
  entry: BundleAssetManifestEntry;
  /** A caller-owned copy. An optional placeholder has no data. */
  data?: Uint8Array<ArrayBuffer>;
  corrupt?: true;
}>;

export interface AssetBundleReference {
  readonly entries: readonly BundleAssetManifestEntry[];
  readonly availableDigests: readonly string[];
  readonly corruptDigests: readonly string[];
  retain(): AssetBundleReference;
  release(): void;
  read(role: BundleAssetRole, id: string): Uint8Array<ArrayBuffer> | undefined;
  readByDigest(role: BundleAssetRole, digest: string): Uint8Array<ArrayBuffer> | undefined;
  readAll(): readonly BundleAssetInput[];
}

export interface BundleAssetBudgetOptions {
  checkAssetBudget?: (entries: readonly BundleAssetManifestEntry[]) => void;
}

type AssetMetadata = Omit<BundleAssetManifestEntry, 'bytes' | 'path' | 'sha256'>;
type StoredDigest = { data: Uint8Array<ArrayBuffer>; refs: number };
type AssetLookup = { available: ReadonlySet<string>; index?: Map<string, BundleAssetManifestEntry>; byDigest?: Set<string> };

const verified = new WeakMap<BundleAssetInput, () => Uint8Array<ArrayBuffer> | undefined>();
const CONTROL = /[\x00-\x1f\x7f]/u;
const DIGEST = /^[a-f0-9]{64}$/;
const boundedText = (text: unknown, max: number): text is string =>
  typeof text === 'string' && text.length <= max && !CONTROL.test(text) && !!text.trim();
const plainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const portableBundleName = (name: string) => !!name.trim() && name !== '.' && name !== '..' && !/[\\/:\x00-\x1f\x7f]/u.test(name);
export const isBundleDigest = (value: unknown): value is string => typeof value === 'string' && value.length === 64 && DIGEST.test(value);
export const bundleAssetKey = (role: BundleAssetRole, id: string) => `${role}:${id}`;
export const bundleAssetPath = (digest: string) => `assets/${digest}`;
export const gdtfSpecKey = (spec: string) => spec.trim().split(/[\\/]/u).at(-1)!.toLowerCase().replace(/\.gdtf$/u, '');
export const isGdtfBundleAsset = (entry: BundleAssetManifestEntry) =>
  (entry.role === 'gdtf-profile' || entry.role === 'mvr-resource') && /\.gdtf$/iu.test(entry.name);
const assetLabel = (entry: BundleAssetManifestEntry) => `"${entry.name}" (${bundleAssetKey(entry.role, entry.id)})`;
export const requiredBundleAssetError = (entry: BundleAssetManifestEntry) => new Error(`Missing required bundle asset ${assetLabel(entry)}.`);
export const corruptBundleAssetError = (entry: BundleAssetManifestEntry) => new Error(`Bundle asset integrity check failed for ${assetLabel(entry)} (size or SHA-256 mismatch).`);
export const optionalBundleAssetWarning = (entry: BundleAssetManifestEntry) => `Optional bundle asset ${assetLabel(entry)} is missing. A placeholder will be used.`;

export async function sha256(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Show bundles need a secure context (https, localhost or the desktop app).');
  const source = bytes.buffer instanceof ArrayBuffer ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', source);
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
}

export function parseBundleAssetEntries(value: unknown): readonly BundleAssetManifestEntry[] {
  if (!Array.isArray(value) || value.length > MAX_BUNDLE_ENTRIES - 2) throw new Error('Invalid bundle asset index or too many entries.');
  const ids = new Set<string>();
  const sizes = new Map<string, number>();
  return Object.freeze(value.map(raw => {
    if (!plainObject(raw)) throw new Error('Invalid bundle asset entry.');
    const { id, name, role, path, mime, bytes, sha256: digest, required, provenance } = raw;
    if (!boundedText(id, 512) || !boundedText(name, 255) || !portableBundleName(name) ||
        !ASSET_ROLES.includes(role as BundleAssetRole) || !isBundleDigest(digest) || path !== bundleAssetPath(digest) ||
        typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 ||
        typeof mime !== 'string' || (mime !== '' && (mime.length > 127 || CONTROL.test(mime) || !/^[\w.+-]+\/[\w.+-]+$/i.test(mime))) ||
        typeof required !== 'boolean' || !plainObject(provenance)) throw new Error('Invalid bundle asset entry or path.');
    if (bytes > MAX_RETAINED_BUNDLE_ASSET_BYTES) throw new Error('Retained bundle assets exceed the 256 MiB binary limit.');
    const { source, importedAt, originalName, originNote } = provenance;
    if (!boundedText(source, 128) || !boundedText(importedAt, 40) || !/^\d{4}-\d{2}-\d{2}T/.test(importedAt) || !Number.isFinite(Date.parse(importedAt)) ||
        !boundedText(originalName, 512) || (originNote !== undefined && !boundedText(originNote, 1024))) {
      throw new Error('Invalid bundle asset provenance.');
    }
    const key = bundleAssetKey(role as BundleAssetRole, id);
    if (ids.has(key)) throw new Error(`Repeated bundle asset reference "${name}" (${key}).`);
    if (sizes.has(digest) && sizes.get(digest) !== bytes) throw new Error(`Conflicting sizes for bundle asset digest ${digest}.`);
    ids.add(key);
    sizes.set(digest, bytes);
    return Object.freeze({ id, role: role as BundleAssetRole, name, path, mime, bytes, sha256: digest, required,
      provenance: Object.freeze({ source, importedAt, originalName, ...(originNote === undefined ? {} : { originNote }) }) });
  }));
}

export function checkBundleAssetBudget(entries: readonly BundleAssetManifestEntry[], limit = MAX_RETAINED_BUNDLE_ASSET_BYTES): void {
  const seen = new Set<string>();
  let bytes = 0;
  for (const entry of entries) {
    if (seen.has(entry.sha256)) continue;
    seen.add(entry.sha256);
    bytes += entry.bytes;
    if (bytes > limit) throw new Error('Retained bundle assets exceed the 256 MiB binary limit.');
  }
}

function verifiedInput(entry: BundleAssetManifestEntry, data?: Uint8Array<ArrayBuffer>, corrupt = false): BundleAssetInput {
  return verifiedView(entry, () => data, corrupt);
}

function verifiedView(entry: BundleAssetManifestEntry, read: () => Uint8Array<ArrayBuffer> | undefined, corrupt = false): BundleAssetInput {
  const input = Object.freeze({ entry, get data() { return read()?.slice(); }, ...(corrupt ? { corrupt: true as const } : {}) });
  verified.set(input, read);
  return input;
}

function verifiedBytes(input: BundleAssetInput): Uint8Array<ArrayBuffer> | undefined {
  const read = verified.get(input);
  if (!read) throw new Error('Bundle asset bytes must be verified before use.');
  return read();
}

export const hasBundleAssetData = (input: BundleAssetInput): boolean => verifiedBytes(input) !== undefined;

/** Validate and take a private copy of a newly attached or replaced file. */
export async function createBundleAsset(metadata: AssetMetadata, bytes: Uint8Array, options?: BundleAssetBudgetOptions): Promise<BundleAssetInput> {
  const byteLength = bytes.byteLength;
  if (byteLength > MAX_RETAINED_BUNDLE_ASSET_BYTES) throw new Error('Retained bundle assets exceed the 256 MiB binary limit.');
  const copy = options?.checkAssetBudget ? undefined : new Uint8Array(bytes);
  const digest = await sha256(copy ?? bytes);
  const [entry] = parseBundleAssetEntries([{ ...metadata, path: bundleAssetPath(digest), bytes: byteLength, sha256: digest }]);
  if (copy) return verifiedInput(entry, copy);
  options?.checkAssetBudget?.([entry]);
  const owned = new Uint8Array(bytes);
  if (await sha256(owned) !== digest) throw corruptBundleAssetError(entry);
  return verifiedInput(entry, owned);
}

/** Make verified input records and reuse the same private byte array for aliases of a digest. */
export async function verifyBundleAssetInputs(
  entries: readonly BundleAssetManifestEntry[],
  read: (entry: BundleAssetManifestEntry) => Uint8Array | undefined,
  recoverableDigests?: ReadonlySet<string>,
): Promise<readonly BundleAssetInput[]> {
  const snapshot = parseBundleAssetEntries(entries);
  const content = new Map<string, Uint8Array<ArrayBuffer> | undefined>();
  const corrupt = new Set<string>();
  const assets: BundleAssetInput[] = [];
  for (const entry of snapshot) {
    if (!content.has(entry.sha256)) {
      let source: Uint8Array | undefined;
      try { source = read(entry); }
      catch (error) {
        if (!recoverableDigests?.has(entry.sha256)) throw error;
        corrupt.add(entry.sha256);
      }
      let owned = source && new Uint8Array(source);
      if (owned && (owned.byteLength !== entry.bytes || await sha256(owned) !== entry.sha256)) {
        if (!recoverableDigests?.has(entry.sha256)) throw corruptBundleAssetError(entry);
        corrupt.add(entry.sha256);
        owned = undefined;
      }
      content.set(entry.sha256, owned);
    }
    const data = content.get(entry.sha256);
    if (!data && entry.required && !recoverableDigests?.has(entry.sha256)) throw requiredBundleAssetError(entry);
    const retained = !data && entry.required ? Object.freeze({ ...entry, required: false }) : entry;
    assets.push(verifiedInput(retained, data, corrupt.has(entry.sha256)));
  }
  return Object.freeze(assets);
}

/** An immutable byte store. The sole owner of bytes after the caller drops its verified inputs. */
export class BundleAssetStore {
  private readonly content = new Map<string, StoredDigest>();
  private retainedBytes = 0;
  private references = 0;

  constructor(private readonly maxBytes = MAX_RETAINED_BUNDLE_ASSET_BYTES) {}

  diagnostics() {
    return { retainedBytes: this.retainedBytes, digests: this.content.size, references: this.references };
  }

  /** Preflight a selected file before reading it, when only its size is known. */
  checkPotentialCapacity(bytes: number) {
    if (Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= this.maxBytes) {
      if (this.retainedBytes + bytes <= this.maxBytes) return;
      for (const existing of this.content.values()) if (existing.data.byteLength === bytes) return;
    }
    throw new Error('Retained bundle assets exceed the 256 MiB binary limit.');
  }

  checkCapacity(entries: readonly BundleAssetManifestEntry[]) {
    let bytes = this.retainedBytes;
    const seen = new Set<string>();
    for (const entry of entries) {
      const existing = this.content.get(entry.sha256);
      if (existing && existing.data.byteLength !== entry.bytes) throw corruptBundleAssetError(entry);
      if (existing || seen.has(entry.sha256)) continue;
      seen.add(entry.sha256);
      bytes += entry.bytes;
      if (bytes > this.maxBytes) throw new Error('Retained bundle assets exceed the 256 MiB binary limit.');
    }
  }

  retain(inputs: readonly BundleAssetInput[]): AssetBundleReference {
    const entries = parseBundleAssetEntries(inputs.map(input => input.entry));
    const available = new Map<string, Uint8Array<ArrayBuffer>>();
    const corrupt = new Set<string>();
    inputs.forEach((input, index) => {
      const data = verifiedBytes(input);
      if (data) available.set(entries[index].sha256, data);
      else if (input.corrupt) corrupt.add(entries[index].sha256);
    });
    this.checkCapacity(entries.filter(entry => available.has(entry.sha256)));
    for (const entry of entries) if (entry.required && !available.has(entry.sha256)) throw requiredBundleAssetError(entry);
    for (const [digest, data] of available) {
      if (this.content.has(digest)) continue;
      this.content.set(digest, { data, refs: 0 });
      this.retainedBytes += data.byteLength;
    }
    return this.lease(entries, Object.freeze([...available.keys()]), Object.freeze([...corrupt].filter(digest => !available.has(digest))));
  }

  retainEntries(entries: readonly BundleAssetManifestEntry[], availableDigests: readonly string[], corruptDigests: readonly string[] = []): AssetBundleReference {
    const snapshot = parseBundleAssetEntries(entries);
    const available = new Set(availableDigests);
    const indexed = new Set(snapshot.map(entry => entry.sha256));
    for (const digest of available) {
      if (!indexed.has(digest) || !this.content.has(digest)) throw new Error('A referenced bundle asset is no longer retained.');
    }
    for (const entry of snapshot) {
      if (entry.required && !available.has(entry.sha256)) throw requiredBundleAssetError(entry);
      if (available.has(entry.sha256) && this.content.get(entry.sha256)!.data.byteLength !== entry.bytes) throw corruptBundleAssetError(entry);
    }
    return this.lease(snapshot, Object.freeze([...available]), Object.freeze([...new Set(corruptDigests)].filter(digest => indexed.has(digest) && !available.has(digest))));
  }

  private lease(entries: readonly BundleAssetManifestEntry[], availableDigests: readonly string[], corruptDigests: readonly string[],
    lookup: AssetLookup = { available: new Set(availableDigests) },
  ): AssetBundleReference {
    this.references++;
    for (const digest of availableDigests) this.content.get(digest)!.refs++;
    let released = false;
    const read = (entry: BundleAssetManifestEntry) => lookup.available.has(entry.sha256) ? this.content.get(entry.sha256)?.data : undefined;
    const corrupt = new Set(corruptDigests);
    const checkLease = () => {
      if (released) throw new Error('This bundle asset reference was released.');
    };
    return Object.freeze({
      entries,
      availableDigests,
      corruptDigests,
      retain: () => {
        checkLease();
        return this.lease(entries, availableDigests, corruptDigests, lookup);
      },
      release: () => {
        if (released) return;
        released = true;
        this.references--;
        for (const digest of availableDigests) {
          const stored = this.content.get(digest)!;
          if (--stored.refs !== 0) continue;
          this.retainedBytes -= stored.data.byteLength;
          this.content.delete(digest);
        }
      },
      read: (role: BundleAssetRole, id: string) => {
        checkLease();
        lookup.index ??= new Map(entries.map(entry => [bundleAssetKey(entry.role, entry.id), entry]));
        const entry = lookup.index.get(bundleAssetKey(role, id));
        return entry && read(entry)?.slice();
      },
      readByDigest: (role: BundleAssetRole, digest: string) => {
        checkLease();
        if (!lookup.available.has(digest)) return;
        lookup.byDigest ??= new Set(entries.map(entry => bundleAssetKey(entry.role, entry.sha256)));
        if (lookup.byDigest.has(bundleAssetKey(role, digest))) return this.content.get(digest)?.data.slice();
      },
      readAll: () => {
        checkLease();
        return Object.freeze(entries.map(entry => verifiedView(entry, () => {
          checkLease();
          return read(entry);
        }, corrupt.has(entry.sha256))));
      },
    });
  }
}

export async function relinkBundleAssets(
  entries: readonly BundleAssetManifestEntry[], files: ArrayLike<File>, options?: BundleAssetBudgetOptions,
): Promise<{ assets: readonly BundleAssetInput[]; warnings: string[] }> {
  const snapshot = parseBundleAssetEntries(entries);
  if (files.length > MAX_BUNDLE_ENTRIES) throw new Error('Too many files selected for bundle asset relinking.');
  const byName = new Map<string, BundleAssetManifestEntry[]>();
  for (const entry of snapshot) {
    const original = entry.provenance.originalName.split(/[\\/]/u).at(-1)!;
    for (const name of new Set([entry.name, original, entry.sha256])) {
      const named = byName.get(name) ?? [];
      named.push(entry);
      byName.set(name, named);
    }
  }
  const selected = Array.from(files);
  const rejected = new Set<string>();
  const matches = new Map<string, BundleAssetManifestEntry>();
  for (const file of selected) {
    const named = byName.get(file.name) ?? [];
    const sized = named.filter(entry => file.size === entry.bytes);
    if (!sized.length) for (const entry of named) rejected.add(entry.sha256);
    for (const entry of sized) matches.set(entry.sha256, entry);
  }
  for (const entry of snapshot) {
    if (matches.has(entry.sha256)) continue;
    if (rejected.has(entry.sha256)) throw corruptBundleAssetError(entry);
    if (entry.required) throw requiredBundleAssetError(entry);
  }
  const present = [...matches.values()];
  checkBundleAssetBudget(present);
  options?.checkAssetBudget?.(present);
  const content = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const file of selected) {
    const named = byName.get(file.name) ?? [];
    if (!named.some(entry => file.size === entry.bytes && !content.has(entry.sha256))) continue;
    const data = new Uint8Array(await file.arrayBuffer());
    const digest = await sha256(data);
    if (named.some(entry => entry.sha256 === digest && entry.bytes === data.byteLength)) content.set(digest, data);
    else for (const entry of named) rejected.add(entry.sha256);
  }
  const warnings: string[] = [];
  const assets = snapshot.map(entry => {
    const data = content.get(entry.sha256);
    if (!data && rejected.has(entry.sha256)) throw corruptBundleAssetError(entry);
    if (!data && entry.required) throw requiredBundleAssetError(entry);
    if (!data) warnings.push(optionalBundleAssetWarning(entry));
    return verifiedInput(entry, data);
  });
  return { assets: Object.freeze(assets), warnings };
}

const MVR_MIME: Readonly<Record<string, string>> = {
  gdtf: 'application/zip', glb: 'model/gltf-binary', gltf: 'model/gltf+json', '3ds': 'application/octet-stream',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp', gif: 'image/gif', webp: 'image/webp',
};

export async function mvrBundleAssets(
  resources: ReadonlyMap<string, Uint8Array> | undefined, fileName: string, importedAt = new Date().toISOString(), options?: BundleAssetBudgetOptions,
): Promise<readonly BundleAssetInput[]> {
  if (!resources?.size) return [];
  if (resources.size > MAX_BUNDLE_ENTRIES - 2) throw new Error('Too many MVR resources for this bundle.');
  const content = new Map<string, Uint8Array>();
  const entries: BundleAssetManifestEntry[] = [];
  const originNote = fileName.replace(/[\x00-\x1f\x7f]/gu, '').trim().slice(0, 1024) || undefined;
  for (const [name, bytes] of resources) {
    if (bytes.byteLength > MAX_RETAINED_BUNDLE_ASSET_BYTES) throw new Error('Retained bundle assets exceed the 256 MiB binary limit.');
    const digest = await sha256(bytes);
    if (!content.has(digest)) content.set(digest, bytes);
    entries.push({
      id: name, role: 'mvr-resource', name, path: bundleAssetPath(digest), bytes: bytes.byteLength, sha256: digest, required: true,
      mime: MVR_MIME[name.split('.').at(-1)!.toLowerCase()] ?? 'application/octet-stream',
      provenance: { source: 'mvr', importedAt, originalName: name, originNote },
    });
  }
  checkBundleAssetBudget(entries);
  options?.checkAssetBudget?.(entries);
  return verifyBundleAssetInputs(entries, entry => content.get(entry.sha256));
}

export function bundleMvrResources(bundle?: AssetBundleReference): ReadonlyMap<string, Uint8Array> | undefined {
  if (!bundle) return;
  const resources = new Map<string, Uint8Array>();
  const byDigest = new Map<string, Uint8Array | undefined>();
  for (const entry of bundle.entries) {
    if (entry.role !== 'mvr-resource' && !isGdtfBundleAsset(entry)) continue;
    if (!byDigest.has(entry.sha256)) byDigest.set(entry.sha256, bundle.read(entry.role, entry.id));
    const data = byDigest.get(entry.sha256);
    if (data) resources.set(entry.name, data);
  }
  return resources.size ? resources : undefined;
}
