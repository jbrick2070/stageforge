import * as THREE from 'three';

/**
 * Lazy-loaded Detroit Venue PBR texture sets authored with Comfy Tatami (Apache-2.0)
 * and packed as 512x512 WebP triplets (`albedo`, OpenGL `+Y` `normal`, and `orm` where
 * R = AO, G = calibrated roughness, B = 255).
 *
 * Registered in `scripts/xr-lazy-modules.mjs` so 0 B enter static startup closures.
 * Across all 13 materials (39 WebP files, ~1.63 MB total), `xr2-pwa.mjs` precaches the
 * 13 albedo maps (~550 KB) for Quest 3S offline XR (albedo-only budget) and the remaining
 * 26 normal/ORM maps (~1.08 MB) in the Desktop Studio offline precache.
 */

export type VenuePbrMaterialId =
  | 'fox-plaster'
  | 'fox-velvet'
  | 'fox-carpet'
  | 'russell-brick'
  | 'industrial-concrete'
  | 'club-wood'
  | 'stage-marley'
  | 'fox-gold-trim'
  | 'acoustic-panel'
  | 'stage-muslin'
  | 'speaker-tolex'
  | 'lagoon-stone'
  | 'bar-slate';

export interface VenuePbrSpec {
  readonly id: VenuePbrMaterialId;
  readonly tileMeters: number;
  readonly albedoFile: string;
  readonly normalFile: string;
  readonly ormFile: string;
}

export const VENUE_PBR_SPECS: Readonly<Record<VenuePbrMaterialId, VenuePbrSpec>> = Object.freeze({
  'fox-plaster': Object.freeze({
    id: 'fox-plaster',
    tileMeters: 3.2,
    albedoFile: 'fox-plaster-albedo.webp',
    normalFile: 'fox-plaster-normal.webp',
    ormFile: 'fox-plaster-orm.webp',
  }),
  'fox-velvet': Object.freeze({
    id: 'fox-velvet',
    tileMeters: 1.4,
    albedoFile: 'fox-velvet-albedo.webp',
    normalFile: 'fox-velvet-normal.webp',
    ormFile: 'fox-velvet-orm.webp',
  }),
  'fox-carpet': Object.freeze({
    id: 'fox-carpet',
    tileMeters: 2.4,
    albedoFile: 'fox-carpet-albedo.webp',
    normalFile: 'fox-carpet-normal.webp',
    ormFile: 'fox-carpet-orm.webp',
  }),
  'russell-brick': Object.freeze({
    id: 'russell-brick',
    tileMeters: 2.6,
    albedoFile: 'russell-brick-albedo.webp',
    normalFile: 'russell-brick-normal.webp',
    ormFile: 'russell-brick-orm.webp',
  }),
  'industrial-concrete': Object.freeze({
    id: 'industrial-concrete',
    tileMeters: 4.0,
    albedoFile: 'industrial-concrete-albedo.webp',
    normalFile: 'industrial-concrete-normal.webp',
    ormFile: 'industrial-concrete-orm.webp',
  }),
  'club-wood': Object.freeze({
    id: 'club-wood',
    tileMeters: 2.4,
    albedoFile: 'club-wood-albedo.webp',
    normalFile: 'club-wood-normal.webp',
    ormFile: 'club-wood-orm.webp',
  }),
  'stage-marley': Object.freeze({
    id: 'stage-marley',
    tileMeters: 3.0,
    albedoFile: 'stage-marley-albedo.webp',
    normalFile: 'stage-marley-normal.webp',
    ormFile: 'stage-marley-orm.webp',
  }),
  'fox-gold-trim': Object.freeze({
    id: 'fox-gold-trim',
    tileMeters: 1.2,
    albedoFile: 'fox-gold-trim-albedo.webp',
    normalFile: 'fox-gold-trim-normal.webp',
    ormFile: 'fox-gold-trim-orm.webp',
  }),
  'acoustic-panel': Object.freeze({
    id: 'acoustic-panel',
    tileMeters: 2.0,
    albedoFile: 'acoustic-panel-albedo.webp',
    normalFile: 'acoustic-panel-normal.webp',
    ormFile: 'acoustic-panel-orm.webp',
  }),
  'stage-muslin': Object.freeze({
    id: 'stage-muslin',
    tileMeters: 2.0,
    albedoFile: 'stage-muslin-albedo.webp',
    normalFile: 'stage-muslin-normal.webp',
    ormFile: 'stage-muslin-orm.webp',
  }),
  'speaker-tolex': Object.freeze({
    id: 'speaker-tolex',
    tileMeters: 0.9,
    albedoFile: 'speaker-tolex-albedo.webp',
    normalFile: 'speaker-tolex-normal.webp',
    ormFile: 'speaker-tolex-orm.webp',
  }),
  'lagoon-stone': Object.freeze({
    id: 'lagoon-stone',
    tileMeters: 3.5,
    albedoFile: 'lagoon-stone-albedo.webp',
    normalFile: 'lagoon-stone-normal.webp',
    ormFile: 'lagoon-stone-orm.webp',
  }),
  'bar-slate': Object.freeze({
    id: 'bar-slate',
    tileMeters: 1.6,
    albedoFile: 'bar-slate-albedo.webp',
    normalFile: 'bar-slate-normal.webp',
    ormFile: 'bar-slate-orm.webp',
  }),
});

export interface VenuePbrTextureSet {
  readonly id: VenuePbrMaterialId;
  readonly albedo: THREE.Texture;
  readonly normal: THREE.Texture;
  readonly orm: THREE.Texture;
}

export interface ApplyVenuePbrOptions {
  readonly colorHex?: number;
  readonly roughness?: number;
  readonly normalScale?: number;
  readonly aoMapIntensity?: number;
  /** Apply albedo map only (e.g. stageDeck or Quest 3S XR budget). */
  readonly albedoOnly?: boolean;
  /** Apply normal + ORM maps only, leaving base color/vertexColors untouched (e.g. user-colored drapes). */
  readonly detailOnly?: boolean;
  /** Optional explicit UV repeat override (creates a lightweight repeat-only texture view sharing GPU image). */
  readonly repeat?: readonly [number, number];
  /** Override texture name on the assigned albedo map. */
  readonly albedoName?: string;
  readonly anisotropy?: number;
}

export interface VenuePbrTestHooks {
  readonly loader?: (url: string) => Promise<THREE.Texture | null>;
  readonly timeoutMs?: number;
  readonly negativeTtlMs?: number;
  readonly bypassBrowserCheck?: boolean;
}

export const VENUE_PBR_LOAD_TIMEOUT_MS = 20_000;
export const VENUE_PBR_NEGATIVE_CACHE_TTL_MS = 30_000;

let testHooks: VenuePbrTestHooks | null = null;
let sharedLoader: THREE.TextureLoader | null = null;

/** Test-only override for deterministic timeout, offline negative-cache, and Lagoon prepare tests in Node. */
export function setVenuePbrTestHooks(hooks: VenuePbrTestHooks | null): void {
  testHooks = hooks;
}

export function resolveVenuePbrUrl(
  fileName: string,
  baseUrl?: string,
  pageHref?: string,
): string {
  const cleanFile = fileName.replace(/^\/+/, '');
  const rawBase = baseUrl ?? (import.meta.env?.BASE_URL ?? './');
  const normBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const href = pageHref
    ?? (typeof window !== 'undefined' && window.location?.href ? window.location.href : undefined)
    ?? (typeof document !== 'undefined' && document.baseURI ? document.baseURI : undefined);
  if (!href) return `${normBase}textures/venue/${cleanFile}`;
  try {
    const root = new URL(normBase, href);
    return new URL(`textures/venue/${cleanFile}`, root).href;
  } catch {
    return `${normBase}textures/venue/${cleanFile}`;
  }
}

const loadedCache = new Map<VenuePbrMaterialId, Promise<VenuePbrTextureSet | null>>();
const resolvedSets = new Map<VenuePbrMaterialId, VenuePbrTextureSet>();
const albedoOnlyCache = new Map<VenuePbrMaterialId, Promise<THREE.Texture | null>>();
const resolvedAlbedoOnly = new Map<VenuePbrMaterialId, THREE.Texture>();
const detailOnlyCache = new Map<VenuePbrMaterialId, Promise<{ normal: THREE.Texture; orm: THREE.Texture } | null>>();
const resolvedDetailOnly = new Map<VenuePbrMaterialId, { normal: THREE.Texture; orm: THREE.Texture }>();
const repeatViews = new Map<string, THREE.Texture>();
const failedUntil = new Map<string, number>();
let cacheGeneration = 0;

function hasBrowserDom(): boolean {
  return Boolean(testHooks?.bypassBrowserCheck) || (typeof window !== 'undefined' && typeof document !== 'undefined');
}

function isNegativelyCached(cacheKey: string): boolean {
  const until = failedUntil.get(cacheKey);
  if (until === undefined) return false;
  if (Date.now() < until) return true;
  failedUntil.delete(cacheKey);
  return false;
}

function markNegativeCache(cacheKey: string): void {
  const ttl = testHooks?.negativeTtlMs ?? VENUE_PBR_NEGATIVE_CACHE_TTL_MS;
  if (ttl > 0) failedUntil.set(cacheKey, Date.now() + ttl);
}

function configurePbrTexture(
  tex: THREE.Texture,
  name: string,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
): THREE.Texture {
  tex.name = name;
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.max(1, Math.min(4, anisotropy));
  tex.channel = 0;
  tex.userData.sharedVenueTexture = true;
  tex.needsUpdate = true;
  return tex;
}

function loadSingleTexture(url: string): Promise<THREE.Texture | null> {
  const timeoutMs = testHooks?.timeoutMs ?? VENUE_PBR_LOAD_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (tex: THREE.Texture | null) => {
      if (settled) {
        if (tex && !tex.userData?.sharedVenueTexture) tex.dispose();
        return;
      }
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve(tex);
    };
    const timer: ReturnType<typeof setTimeout> | null = timeoutMs > 0
      ? setTimeout(() => finish(null), timeoutMs)
      : null;

    if (testHooks?.loader) {
      Promise.resolve(testHooks.loader(url)).then(finish, () => finish(null));
      return;
    }

    try {
      if (!sharedLoader) {
        sharedLoader = new THREE.TextureLoader();
        sharedLoader.setCrossOrigin('anonymous');
      }
      sharedLoader.load(
        url,
        (tex) => finish(tex),
        undefined,
        () => finish(null),
      );
    } catch {
      finish(null);
    }
  });
}

function loadVenueAlbedoOnly(
  id: VenuePbrMaterialId,
  anisotropy = 2,
): Promise<THREE.Texture | null> {
  if (!hasBrowserDom()) return Promise.resolve(null);
  const full = resolvedSets.get(id);
  if (full) return Promise.resolve(full.albedo);
  const cached = resolvedAlbedoOnly.get(id);
  if (cached) return Promise.resolve(cached);
  const negKey = `albedo:${id}`;
  if (isNegativelyCached(negKey)) return Promise.resolve(null);
  const existing = albedoOnlyCache.get(id);
  if (existing) return existing;

  const gen = cacheGeneration;
  const spec = VENUE_PBR_SPECS[id];
  const promise = loadSingleTexture(resolveVenuePbrUrl(spec.albedoFile)).then((albedo) => {
    if (gen !== cacheGeneration) {
      albedo?.dispose();
      return null;
    }
    if (!albedo) {
      albedoOnlyCache.delete(id);
      markNegativeCache(negKey);
      return null;
    }
    configurePbrTexture(albedo, `venue-pbr-${id}-albedo`, THREE.SRGBColorSpace, anisotropy);
    resolvedAlbedoOnly.set(id, albedo);
    return albedo;
  });
  albedoOnlyCache.set(id, promise);
  return promise;
}

function loadVenueDetailOnly(
  id: VenuePbrMaterialId,
  anisotropy = 4,
): Promise<{ normal: THREE.Texture; orm: THREE.Texture } | null> {
  if (!hasBrowserDom()) return Promise.resolve(null);
  const full = resolvedSets.get(id);
  if (full) return Promise.resolve({ normal: full.normal, orm: full.orm });
  const cached = resolvedDetailOnly.get(id);
  if (cached) return Promise.resolve(cached);
  const negKey = `detail:${id}`;
  if (isNegativelyCached(negKey)) return Promise.resolve(null);
  const existing = detailOnlyCache.get(id);
  if (existing) return existing;

  const gen = cacheGeneration;
  const spec = VENUE_PBR_SPECS[id];
  const promise = Promise.all([
    loadSingleTexture(resolveVenuePbrUrl(spec.normalFile)),
    loadSingleTexture(resolveVenuePbrUrl(spec.ormFile)),
  ]).then(([normal, orm]) => {
    if (gen !== cacheGeneration) {
      normal?.dispose();
      orm?.dispose();
      return null;
    }
    if (!normal || !orm) {
      normal?.dispose();
      orm?.dispose();
      detailOnlyCache.delete(id);
      markNegativeCache(negKey);
      return null;
    }
    configurePbrTexture(normal, `venue-pbr-${id}-normal`, THREE.NoColorSpace, anisotropy);
    configurePbrTexture(orm, `venue-pbr-${id}-orm`, THREE.NoColorSpace, anisotropy);
    const pair = { normal, orm };
    resolvedDetailOnly.set(id, pair);
    return pair;
  });
  detailOnlyCache.set(id, promise);
  return promise;
}

export function loadVenuePbrSet(
  id: VenuePbrMaterialId,
  anisotropy = 4,
): Promise<VenuePbrTextureSet | null> {
  if (!hasBrowserDom()) return Promise.resolve(null);
  const resolved = resolvedSets.get(id);
  if (resolved) return Promise.resolve(resolved);
  const negKey = `full:${id}`;
  if (isNegativelyCached(negKey)) return Promise.resolve(null);
  const existing = loadedCache.get(id);
  if (existing) return existing;

  const gen = cacheGeneration;
  const spec = VENUE_PBR_SPECS[id];
  const cachedAlbedo = resolvedAlbedoOnly.get(id);
  const cachedDetail = resolvedDetailOnly.get(id);
  const promise = Promise.all([
    cachedAlbedo ? Promise.resolve(cachedAlbedo) : loadSingleTexture(resolveVenuePbrUrl(spec.albedoFile)),
    cachedDetail ? Promise.resolve(cachedDetail.normal) : loadSingleTexture(resolveVenuePbrUrl(spec.normalFile)),
    cachedDetail ? Promise.resolve(cachedDetail.orm) : loadSingleTexture(resolveVenuePbrUrl(spec.ormFile)),
  ]).then(([albedo, normal, orm]) => {
    if (gen !== cacheGeneration) {
      if (albedo && albedo !== cachedAlbedo) albedo.dispose();
      if (normal && normal !== cachedDetail?.normal) normal.dispose();
      if (orm && orm !== cachedDetail?.orm) orm.dispose();
      return null;
    }
    if (!albedo || !normal || !orm) {
      if (albedo && albedo !== cachedAlbedo) albedo.dispose();
      if (normal && normal !== cachedDetail?.normal) normal.dispose();
      if (orm && orm !== cachedDetail?.orm) orm.dispose();
      loadedCache.delete(id);
      markNegativeCache(negKey);
      return null;
    }
    if (albedo !== cachedAlbedo) {
      configurePbrTexture(albedo, `venue-pbr-${id}-albedo`, THREE.SRGBColorSpace, anisotropy);
    }
    if (normal !== cachedDetail?.normal) {
      configurePbrTexture(normal, `venue-pbr-${id}-normal`, THREE.NoColorSpace, anisotropy);
    }
    if (orm !== cachedDetail?.orm) {
      configurePbrTexture(orm, `venue-pbr-${id}-orm`, THREE.NoColorSpace, anisotropy);
    }
    const set: VenuePbrTextureSet = { id, albedo, normal, orm };
    resolvedSets.set(id, set);
    resolvedAlbedoOnly.set(id, albedo);
    resolvedDetailOnly.set(id, { normal, orm });
    return set;
  });

  loadedCache.set(id, promise);
  return promise;
}

function withOptionalRepeat(
  tex: THREE.Texture,
  repeat: readonly [number, number] | undefined,
  nameOverride?: string,
): THREE.Texture {
  if (!repeat && !nameOverride) return tex;
  const key = `${tex.uuid}|${repeat ? `${repeat[0]}x${repeat[1]}` : '1x1'}|${nameOverride ?? ''}`;
  const existing = repeatViews.get(key);
  if (existing) return existing;
  const view = tex.clone();
  view.source = tex.source;
  if (repeat) view.repeat.set(repeat[0], repeat[1]);
  if (nameOverride) view.name = nameOverride;
  view.userData.sharedVenueTexture = true;
  view.needsUpdate = true;
  repeatViews.set(key, view);
  return view;
}

export function applyVenuePbrSetToMaterial(
  material: THREE.MeshStandardMaterial,
  set: VenuePbrTextureSet,
  options: ApplyVenuePbrOptions = {},
): boolean {
  if (material.userData?.__venuePbrDisposed) return false;
  const xrActive = Boolean((globalThis as { __sfWebXrActive?: number }).__sfWebXrActive);
  const effectiveAlbedoOnly = Boolean(options.albedoOnly || xrActive);
  // Only an explicit albedo-only + detail-only request is contradictory. A detail-only preset resolving
  // during XR must still reach the deferred branch below so its real maps survive until exit.
  if (options.albedoOnly && options.detailOnly) return false;

  // Record canonical pre-PBR fallback once so GLB export stays deterministic across load timing & tiers.
  if (!material.userData.__venuePbrBase) {
    material.userData.__venuePbrBase = {
      c: material.color.getHex(),
      r: material.roughness,
    };
  }

  const hadMap = Boolean(material.map);
  const hadNormal = Boolean(material.normalMap);
  const hadRough = Boolean(material.roughnessMap);
  const hadAo = Boolean(material.aoMap);

  if (!options.detailOnly) {
    const prevMap = material.map;
    material.map = withOptionalRepeat(set.albedo, options.repeat, options.albedoName);
    if (options.colorHex !== undefined && !material.userData?.staticVenueColors) {
      material.color.setHex(options.colorHex);
    }
    if (prevMap && prevMap !== material.map && !prevMap.userData?.sharedVenueTexture) {
      prevMap.dispose();
    }
  }

  if (!effectiveAlbedoOnly) {
    const normalScale = options.normalScale ?? 0.65;
    material.normalMap = withOptionalRepeat(set.normal, options.repeat);
    material.normalScale.set(normalScale, normalScale);
    const ormView = withOptionalRepeat(set.orm, options.repeat);
    material.roughnessMap = ormView;
    material.roughness = options.roughness ?? 1.0;
    material.aoMap = ormView;
    material.aoMapIntensity = options.aoMapIntensity ?? 0.55;
    if (material.userData.__venuePbrXrDetail) delete material.userData.__venuePbrXrDetail;
  } else if (xrActive && !options.albedoOnly) {
    // Desktop load resolved mid-WebXR: stay albedo-only during stereo XR, and stash real maps for exit restore.
    const ormView = withOptionalRepeat(set.orm, options.repeat);
    material.userData.__venuePbrXrDetail = {
      normalMap: withOptionalRepeat(set.normal, options.repeat),
      normalScale: options.normalScale ?? 0.65,
      roughnessMap: ormView,
      roughness: options.roughness ?? 1.0,
      aoMap: ormView,
      aoMapIntensity: options.aoMapIntensity ?? 0.55,
    };
  }

  // Only flag program recompile if a map slot transitioned between null and non-null.
  // When 1x1 neutral stubs were pre-bound synchronously, swapping textures triggers 0 shader compiles.
  if (
    hadMap !== Boolean(material.map) ||
    hadNormal !== Boolean(material.normalMap) ||
    hadRough !== Boolean(material.roughnessMap) ||
    hadAo !== Boolean(material.aoMap)
  ) {
    material.needsUpdate = true;
  }
  return true;
}

export function applyVenuePbrMaterial(
  material: THREE.MeshStandardMaterial,
  id: VenuePbrMaterialId,
  options: ApplyVenuePbrOptions = {},
): Promise<boolean> {
  if (!hasBrowserDom()) return Promise.resolve(false);
  if (options.albedoOnly && options.detailOnly) return Promise.resolve(false);
  if (material.userData?.__venuePbrDisposed) return Promise.resolve(false);

  if (options.albedoOnly) {
    const cachedAlbedo = resolvedSets.get(id)?.albedo ?? resolvedAlbedoOnly.get(id);
    if (cachedAlbedo) {
      return Promise.resolve(applyVenuePbrSetToMaterial(material, {
        id,
        albedo: cachedAlbedo,
        normal: cachedAlbedo,
        orm: cachedAlbedo,
      }, options));
    }
  } else if (options.detailOnly) {
    const cachedDetail = resolvedDetailOnly.get(id) ?? (resolvedSets.get(id) ? { normal: resolvedSets.get(id)!.normal, orm: resolvedSets.get(id)!.orm } : undefined);
    if (cachedDetail) {
      return Promise.resolve(applyVenuePbrSetToMaterial(material, {
        id,
        albedo: cachedDetail.normal,
        normal: cachedDetail.normal,
        orm: cachedDetail.orm,
      }, options));
    }
  } else {
    const cached = resolvedSets.get(id);
    if (cached) {
      return Promise.resolve(applyVenuePbrSetToMaterial(material, cached, options));
    }
  }

  // Scoped per-call dispose listener (cleaned up on settle so reused materials are never permanently locked out).
  let disposedDuringLoad = false;
  const onDispose = () => {
    disposedDuringLoad = true;
  };
  material.addEventListener('dispose', onDispose);

  const pending = options.albedoOnly
    ? loadVenueAlbedoOnly(id, options.anisotropy ?? 2).then((albedo) => {
      if (!albedo || disposedDuringLoad || material.userData?.__venuePbrDisposed) return false;
      return applyVenuePbrSetToMaterial(material, {
        id,
        albedo,
        normal: albedo,
        orm: albedo,
      }, options);
    })
    : options.detailOnly
      ? loadVenueDetailOnly(id, options.anisotropy ?? 4).then((detail) => {
        if (!detail || disposedDuringLoad || material.userData?.__venuePbrDisposed) return false;
        return applyVenuePbrSetToMaterial(material, {
          id,
          albedo: detail.normal,
          normal: detail.normal,
          orm: detail.orm,
        }, options);
      })
      : loadVenuePbrSet(id, options.anisotropy ?? 4).then((set) => {
        if (!set || disposedDuringLoad || material.userData?.__venuePbrDisposed) return false;
        return applyVenuePbrSetToMaterial(material, set, options);
      });

  return pending.finally(() => {
    material.removeEventListener('dispose', onDispose);
  });
}

export type VenuePbrPresetKey =
  | 'dk' | 'sp' | 'fp' | 'fg' | 'fr' | 'fd' | 'fs' | 'fc' | 'ft' | 'cm'
  | 'cb' | 'cv' | 'cf' | 'cw' | 'cs' | 'xf' | 'xw' | 'af' | 'ac' | 'aw' | 'wb' | 'ad' | 'mc' | 'sf';

interface VenuePbrPresetEntry {
  readonly id: VenuePbrMaterialId;
  readonly options: ApplyVenuePbrOptions;
}

export const VENUE_PBR_PRESETS: Readonly<Record<VenuePbrPresetKey, VenuePbrPresetEntry>> = Object.freeze({
  dk: { id: 'stage-marley', options: { albedoOnly: true, colorHex: 0xffffff, repeat: [6, 3], albedoName: 'stage-deck-marley' } },
  sp: { id: 'speaker-tolex', options: { colorHex: 0xc8ccd4, normalScale: 0.55, aoMapIntensity: 0.50, roughness: 1.0, repeat: [2, 2] } },
  fp: { id: 'fox-plaster', options: { colorHex: 0xd8cec2, normalScale: 0.72, aoMapIntensity: 0.60, roughness: 1.0 } },
  fg: { id: 'fox-gold-trim', options: { colorHex: 0xb09464, normalScale: 0.78, aoMapIntensity: 0.65, roughness: 1.0 } },
  fr: { id: 'fox-velvet', options: { colorHex: 0xf0dce0, normalScale: 0.42, aoMapIntensity: 0.48, roughness: 1.0 } },
  fd: { id: 'fox-velvet', options: { colorHex: 0x2c2228, normalScale: 0.42, aoMapIntensity: 0.48, roughness: 1.0 } },
  fs: { id: 'fox-velvet', options: { detailOnly: true, normalScale: 0.38, aoMapIntensity: 0.45, roughness: 1.0 } },
  fc: { id: 'fox-carpet', options: { colorHex: 0xe0d2d6, normalScale: 0.40, aoMapIntensity: 0.55, roughness: 1.0 } },
  ft: { id: 'fox-carpet', options: { colorHex: 0xc8b8be, normalScale: 0.40, aoMapIntensity: 0.55, roughness: 1.0 } },
  cm: { id: 'stage-muslin', options: { colorHex: 0xe6e8ee, normalScale: 0.30, aoMapIntensity: 0.35, roughness: 1.0 } },
  cb: { id: 'russell-brick', options: { colorHex: 0x484b54, normalScale: 0.75, aoMapIntensity: 0.62, roughness: 1.0 } },
  cv: { id: 'fox-velvet', options: { colorHex: 0x28222a, normalScale: 0.42, aoMapIntensity: 0.48, roughness: 1.0 } },
  cf: { id: 'club-wood', options: { colorHex: 0xc8bfb8, normalScale: 0.50, aoMapIntensity: 0.50, roughness: 0.82 } },
  cw: { id: 'club-wood', options: { colorHex: 0xd4c2b2, normalScale: 0.50, aoMapIntensity: 0.50, roughness: 1.0 } },
  cs: { id: 'bar-slate', options: { colorHex: 0x70747c, normalScale: 0.45, aoMapIntensity: 0.45, roughness: 1.0 } },
  xf: { id: 'industrial-concrete', options: { colorHex: 0x9c9e92, normalScale: 0.58, aoMapIntensity: 0.55, roughness: 1.0 } },
  xw: { id: 'industrial-concrete', options: { colorHex: 0xb0b6be, normalScale: 0.58, aoMapIntensity: 0.55, roughness: 0.85 } },
  af: { id: 'industrial-concrete', options: { colorHex: 0xc2c8d2, normalScale: 0.58, aoMapIntensity: 0.55, roughness: 0.95 } },
  ac: { id: 'industrial-concrete', options: { colorHex: 0x848b98, normalScale: 0.58, aoMapIntensity: 0.55, roughness: 1.0 } },
  aw: { id: 'industrial-concrete', options: { colorHex: 0x9ea6b4, normalScale: 0.58, aoMapIntensity: 0.55, roughness: 1.0 } },
  wb: { id: 'russell-brick', options: { colorHex: 0x8c8d92, normalScale: 0.75, aoMapIntensity: 0.62, roughness: 1.0 } },
  ad: { id: 'fox-velvet', options: { detailOnly: true, normalScale: 0.42, aoMapIntensity: 0.48, roughness: 1.0 } },
  mc: { id: 'stage-muslin', options: { detailOnly: true, normalScale: 0.25, aoMapIntensity: 0.30, roughness: 1.0 } },
  sf: { id: 'stage-muslin', options: { detailOnly: true, normalScale: 0.28, aoMapIntensity: 0.28, roughness: 0.52, repeat: [4, 4] } },
});

export function applyVenuePbrPreset(
  material: THREE.MeshStandardMaterial,
  preset: VenuePbrPresetKey,
  albedoOnly = false,
  overrides?: Partial<ApplyVenuePbrOptions>,
): Promise<boolean> {
  const entry = VENUE_PBR_PRESETS[preset];
  const merged: ApplyVenuePbrOptions = {
    ...entry.options,
    ...overrides,
    albedoOnly: overrides?.albedoOnly ?? (entry.options.albedoOnly || albedoOnly),
    anisotropy: overrides?.anisotropy ?? (albedoOnly ? 1 : 4),
  };
  return applyVenuePbrMaterial(material, entry.id, merged);
}

export function disposeVenuePbrCache(): void {
  cacheGeneration++;
  for (const view of repeatViews.values()) view.dispose();
  repeatViews.clear();
  const disposed = new Set<THREE.Texture>();
  for (const set of resolvedSets.values()) {
    for (const tex of [set.albedo, set.normal, set.orm]) {
      if (!disposed.has(tex)) {
        tex.dispose();
        disposed.add(tex);
      }
    }
  }
  for (const albedo of resolvedAlbedoOnly.values()) {
    if (!disposed.has(albedo)) {
      albedo.dispose();
      disposed.add(albedo);
    }
  }
  for (const detail of resolvedDetailOnly.values()) {
    for (const tex of [detail.normal, detail.orm]) {
      if (!disposed.has(tex)) {
        tex.dispose();
        disposed.add(tex);
      }
    }
  }
  resolvedSets.clear();
  loadedCache.clear();
  resolvedAlbedoOnly.clear();
  albedoOnlyCache.clear();
  resolvedDetailOnly.clear();
  detailOnlyCache.clear();
  failedUntil.clear();
}
