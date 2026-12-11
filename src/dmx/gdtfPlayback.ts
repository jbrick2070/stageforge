import {
  gdtfSpecKey, isGdtfBundleAsset, sha256, type AssetBundleReference, type BundleAssetInput, type BundleAssetManifestEntry,
} from '../data/bundleAssets';
import type { MvrInterchange } from '../data/showFile';
import { readGdtfPlayback, type GdtfPlaybackSummary, type GdtfReadBudget } from '../interchange/mvr/gdtf';
import { MAX_XML_BYTES } from '../interchange/mvr/xml';
import { bundledGdtfProfileArchive, compileGdtfSummaryMode, type CompiledGdtfMode } from './gdtfPersonality';

export type GdtfPersonalityBinding = Pick<CompiledGdtfMode, 'status' | 'supportedAttributes' | 'omittedFeatures' | 'reason'> & {
  spec: string;
  mode: string;
  digest?: string;
  compiled?: CompiledGdtfMode;
};

export type GdtfProfileRead = { status: 'ok'; summary: GdtfPlaybackSummary } | { status: 'corrupt' | 'capped' };
export type GdtfAttachment = {
  asset: BundleAssetInput;
  summary: GdtfPlaybackSummary;
  bundle?: AssetBundleReference;
  epoch: number;
};

type Profile = { read: GdtfProfileRead; modes: Map<string, CompiledGdtfMode> };

export const GDTF_PLAYBACK_LIMITS = {
  files: 64,
  xmlBytes: 128 * 1024 * 1024,
  ops: 1_000_000,
} as const;

/** The compiled cache contains parsed metadata only. Verified bytes stay owned by the active lease. */
export class GdtfPlayback {
  parseCount = 0;
  private bundle?: AssetBundleReference;
  private assets = new Map<string, BundleAssetManifestEntry[]>();
  private available = new Set<string>();
  private corrupt = new Set<string>();
  private profiles = new Map<string, Profile>();
  private bundled = new Map<string, Profile & { digest?: string }>();
  private budget: { remaining: number; opsRemaining: number } = { remaining: GDTF_PLAYBACK_LIMITS.xmlBytes, opsRemaining: GDTF_PLAYBACK_LIMITS.ops };

  private setBundle(bundle?: AssetBundleReference) {
    if (bundle === this.bundle) return;
    this.bundle = bundle;
    this.available = new Set(bundle?.availableDigests);
    this.corrupt = new Set(bundle?.corruptDigests);
    this.assets.clear();
    for (const entry of bundle?.entries ?? []) {
      if (!isGdtfBundleAsset(entry)) continue;
      const key = gdtfSpecKey(entry.name);
      const matches = this.assets.get(key) ?? [];
      matches.push(entry);
      this.assets.set(key, matches);
    }
    const retained = new Map<string, Profile>();
    for (const [digest, profile] of this.profiles) {
      if (this.available.has(digest) && profile.read.status !== 'capped') retained.set(digest, profile);
    }
    // Keep the cumulative parse budget while retaining any previous file metadata.
    if (!retained.size) this.budget = { remaining: GDTF_PLAYBACK_LIMITS.xmlBytes, opsRemaining: GDTF_PLAYBACK_LIMITS.ops };
    this.profiles = retained;
  }

  seed(bundle: AssetBundleReference | undefined, reads: ReadonlyMap<string, GdtfProfileRead>,
    budget: { remaining: number; opsRemaining: number }, parseCount: number) {
    this.setBundle(bundle);
    this.profiles.clear();
    this.budget = { ...budget };
    this.parseCount += parseCount;
    for (const entry of bundle?.entries ?? []) {
      const read = reads.get(entry.name.toLowerCase());
      if (read) this.remember(entry.sha256, read);
    }
  }

  private remember(digest: string, read: GdtfProfileRead) {
    if (!this.profiles.has(digest) && this.profiles.size < GDTF_PLAYBACK_LIMITS.files) {
      this.profiles.set(digest, { read, modes: new Map() });
    }
  }

  rememberAttachment(bundle: AssetBundleReference | undefined, digest: string, summary: GdtfPlaybackSummary) {
    this.setBundle(bundle);
    this.remember(digest, { status: 'ok', summary });
  }

  readAttachment(bytes: Uint8Array): GdtfPlaybackSummary {
    return this.readDescription(bytes, { remaining: MAX_XML_BYTES });
  }

  private readDescription(bytes: Uint8Array, budget: GdtfReadBudget): GdtfPlaybackSummary {
    const before = budget.xmlParseCount ?? 0;
    budget.xmlParseCount = before;
    try {
      return readGdtfPlayback(bytes, budget);
    } finally {
      this.parseCount += budget.xmlParseCount - before;
    }
  }

  private readProfile(entry: BundleAssetManifestEntry): Profile | undefined {
    const cached = this.profiles.get(entry.sha256);
    if (cached) return cached;
    if (this.profiles.size >= GDTF_PLAYBACK_LIMITS.files || this.budget.remaining <= 0 || this.budget.opsRemaining <= 0) return;
    try {
      const bytes = this.bundle?.read(entry.role, entry.id);
      if (!bytes) return;
      this.remember(entry.sha256, { status: 'ok', summary: this.readDescription(bytes, this.budget) });
    } catch {
      const exhausted = this.budget.remaining <= 0 || this.budget.opsRemaining <= 0;
      this.remember(entry.sha256, { status: exhausted ? 'capped' : 'corrupt' });
    }
    return this.profiles.get(entry.sha256);
  }

  private resolve(spec: string) {
    const candidates = this.assets.get(gdtfSpecKey(spec));
    const entry = candidates?.[0];
    const ambiguous = Boolean(entry && candidates?.some(other => other.sha256 !== entry.sha256));
    return { entry, ambiguous };
  }

  private bundledProfile(spec: string) {
    const key = gdtfSpecKey(spec);
    const cached = this.bundled.get(key);
    if (cached) return cached;
    const bytes = bundledGdtfProfileArchive(`${key}.gdtf`);
    if (!bytes) return;
    const profile: Profile & { digest?: string } = {
      read: { status: 'ok', summary: this.readAttachment(bytes) },
      modes: new Map(),
    };
    this.bundled.set(key, profile);
    void sha256(bytes).then(digest => { profile.digest = digest; }, () => {});
    return profile;
  }

  digest(spec: string): string | undefined {
    const { entry, ambiguous } = this.resolve(spec);
    if (ambiguous) return;
    return entry?.sha256 ?? this.bundled.get(gdtfSpecKey(spec))?.digest;
  }

  modes(bundle: AssetBundleReference | undefined, spec: string): readonly string[] {
    this.setBundle(bundle);
    const { entry, ambiguous } = this.resolve(spec);
    const profile = ambiguous ? undefined : entry ? this.readProfile(entry) : this.bundledProfile(spec);
    return profile && profile.read.status === 'ok' ? profile.read.summary.modes.map(mode => mode.name).filter(Boolean) : [];
  }

  reconcile(specs: MvrInterchange['fixtureSpecs'], bundle?: AssetBundleReference): ReadonlyMap<string, GdtfPersonalityBinding> {
    this.setBundle(bundle);
    const bindings = new Map<string, GdtfPersonalityBinding>();
    for (const [key, { spec, mode }] of Object.entries(specs ?? {})) {
      const { entry, ambiguous } = this.resolve(spec);
      const digest = ambiguous ? undefined : entry?.sha256;
      const unavailable = (status: GdtfPersonalityBinding['status'], reason: string): GdtfPersonalityBinding =>
        ({ spec, mode, digest, status, reason, supportedAttributes: [], omittedFeatures: [] });
      if (ambiguous) {
        bindings.set(key, unavailable('fallback', 'Multiple GDTF assets have this filename. Select a unique profile in Show files.'));
        continue;
      }
      if (entry && !this.available.has(entry.sha256)) {
        const corrupt = this.corrupt.has(entry.sha256);
        bindings.set(key, unavailable(corrupt ? 'corrupt' : 'missing', corrupt
          ? 'GDTF profile failed SHA-256 or size verification. Relink the original profile.'
          : 'GDTF profile bytes are missing. Relink the original profile.'));
        continue;
      }
      const profile = entry ? this.readProfile(entry) : this.bundledProfile(spec);
      let compiled: CompiledGdtfMode | undefined;
      if (profile?.read.status === 'ok') {
        compiled = profile.modes.get(mode);
        if (!compiled) {
          compiled = compileGdtfSummaryMode(profile.read.summary, mode);
          profile.modes.set(mode, compiled);
        }
      }
      if (!compiled) {
        const status = entry ? profile?.read.status === 'corrupt' ? 'corrupt' : 'fallback' : 'missing';
        const reason = status === 'corrupt' ? 'GDTF archive or fixture description cannot be read. Choose a valid profile.'
          : status === 'fallback' ? 'GDTF playback reached its profile parsing limits.'
          : 'GDTF profile is missing. Attach it in Show files.';
        bindings.set(key, unavailable(status, reason));
        continue;
      }
      const { status, reason, supportedAttributes, omittedFeatures } = compiled;
      bindings.set(key, { spec, mode: compiled.modeName || mode, digest, status, reason, supportedAttributes, omittedFeatures, compiled });
    }
    return bindings;
  }
}
