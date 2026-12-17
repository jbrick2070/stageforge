import type { RenderTier } from './hardwareMaterials';
import {
  DEFAULT_RENDER_SETTINGS,
  RENDER_SETTINGS_STORAGE_KEY,
  parseRenderSettings,
  resolveEffectiveLookOutput,
  type AaMode,
  type BloomMode,
  type RenderSettings,
} from './renderSettings';
import type { GpuTimerStatus } from './renderProbe';

export const QUALITY_PRESET_STORAGE_KEY = 'stageforge.quality.v1';

export type QualityPreset = 'auto' | 'performance' | 'balanced' | 'cinematic' | 'custom';
export type ConcreteQualityPreset = 'performance' | 'balanced' | 'cinematic' | 'custom';
export type QualityPresentationBase = 'performance' | 'balanced';

/**
 * Presentation-layer extras gated by Balanced / Cinematic desktop quality presets (Wave D3).
 * Stored/derived exclusively on the device-local quality layer; never serialized into show files.
 */
export interface QualityPresentationExtras {
  fixtureProxies: boolean;
  showCoupledFill: boolean;
  ledHdrGain: boolean;
  contactGrounding: boolean;
}

/**
 * Wave E Cinematic depth & shadow flags (EL2).
 * Parsed, defaulted, and persisted exclusively inside `stageforge.quality.v1` (0 B in XR startup).
 * Never serialized into show files.
 */
export interface CinematicDepthFlags {
  depthFx: boolean;
  contactAo: boolean;
  heroShadows: boolean;
}

export const DEFAULT_CINEMATIC_DEPTH_FLAGS: Readonly<CinematicDepthFlags> = Object.freeze({
  depthFx: false,
  contactAo: false,
  heroShadows: false,
});

export interface PersistedQualityRecord {
  version: 1;
  preset: QualityPreset;
  migratedFromLegacy?: boolean;
  dismissedBalancedOffer: boolean;
  presentationBase: QualityPresentationBase;
  cinematicFlags?: CinematicDepthFlags;
}

export interface QualityPolicyState {
  preset: QualityPreset;
  migratedFromLegacy: boolean;
  dismissedBalancedOffer: boolean;
  presentationBase: QualityPresentationBase;
  baseSettings: RenderSettings;
  cinematicFlags?: CinematicDepthFlags;
  /** Runtime-only level the Auto governor reached; never saved. */
  autoLevel?: 'cinematic';
}

export interface EffectiveQualityResolution {
  preset: QualityPreset;
  effectivePreset: ConcreteQualityPreset;
  effectiveSettings: RenderSettings;
  presentation: QualityPresentationExtras;
  cinematic: CinematicDepthFlags;
  tier: RenderTier;
  xrSurface: boolean;
}

export type QualityPresetManagedKey =
  | 'bloom'
  | 'aa'
  | 'deckSheen'
  | 'ledAngularResponse'
  | 'crowdLighting'
  | 'prismPools'
  | 'litPuffs'
  | 'ildaScanEnergy'
  | 'fallingCo2'
  | 'depthFx'
  | 'contactAo'
  | 'heroShadows';

export const QUALITY_PRESET_MANAGED_KEYS: readonly QualityPresetManagedKey[] = Object.freeze([
  'bloom',
  'aa',
  'deckSheen',
  'ledAngularResponse',
  'crowdLighting',
  'prismPools',
  'litPuffs',
  'ildaScanEnergy',
  'fallingCo2',
  'depthFx',
  'contactAo',
  'heroShadows',
]);

const MANAGED_KEY_SET: ReadonlySet<string> = new Set(QUALITY_PRESET_MANAGED_KEYS);
const VALID_PRESETS: ReadonlySet<string> = new Set<QualityPreset>([
  'auto',
  'performance',
  'balanced',
  'cinematic',
  'custom',
]);

interface PresetSettingsPatch {
  bloom: BloomMode;
  aa: AaMode;
  deckSheen: boolean;
  ledAngularResponse: boolean;
  crowdLighting: boolean;
  prismPools: boolean;
  litPuffs: boolean;
  ildaScanEnergy: boolean;
  /** Left out of Performance, so a phone keeps its own saved choice. */
  fallingCo2?: boolean;
}

/**
 * Locked Wave D DL5 preset matrix.
 * `DEFAULT_RENDER_SETTINGS` in `renderSettings.ts` stays untouched for Sprint 15-21 contracts.
 */
export const QUALITY_PRESET_MATRIX: Readonly<Record<'performance' | 'balanced' | 'cinematic', Readonly<PresetSettingsPatch>>> = Object.freeze({
  performance: Object.freeze({
    bloom: 'half',
    aa: 'fxaa',
    deckSheen: false,
    ledAngularResponse: false,
    crowdLighting: false,
    prismPools: false,
    litPuffs: false,
    ildaScanEnergy: false,
  }),
  balanced: Object.freeze({
    bloom: 'auto',
    aa: 'auto',
    deckSheen: true,
    ledAngularResponse: true,
    crowdLighting: true,
    prismPools: true,
    litPuffs: true,
    ildaScanEnergy: true,
    fallingCo2: true,
  }),
  cinematic: Object.freeze({
    bloom: 'auto',
    aa: 'auto',
    deckSheen: true,
    ledAngularResponse: true,
    crowdLighting: true,
    prismPools: true,
    litPuffs: true,
    ildaScanEnergy: true,
    fallingCo2: true,
  }),
});

export const QUALITY_PRESET_CINEMATIC_MATRIX: Readonly<Record<'performance' | 'balanced' | 'cinematic', Readonly<CinematicDepthFlags>>> = Object.freeze({
  performance: Object.freeze({ depthFx: false, contactAo: false, heroShadows: false }),
  balanced: Object.freeze({ depthFx: false, contactAo: false, heroShadows: false }),
  cinematic: Object.freeze({ depthFx: true, contactAo: true, heroShadows: true }),
});

export function parseCinematicDepthFlags(raw: unknown): CinematicDepthFlags {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_CINEMATIC_DEPTH_FLAGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    depthFx: Object.hasOwn(obj, 'depthFx') && typeof obj.depthFx === 'boolean' ? obj.depthFx : false,
    contactAo: Object.hasOwn(obj, 'contactAo') && typeof obj.contactAo === 'boolean' ? obj.contactAo : false,
    heroShadows: Object.hasOwn(obj, 'heroShadows') && typeof obj.heroShadows === 'boolean' ? obj.heroShadows : false,
  };
}

export function resolveAutoQualityPreset(tier: RenderTier): 'performance' | 'balanced' {
  // DL5: Auto resolves to Balanced on high tier and Performance on low tier (never auto-Cinematic).
  return tier === 'high' ? 'balanced' : 'performance';
}

export function resolveConcretePreset(preset: QualityPreset, tier: RenderTier, autoLevel?: 'cinematic'): ConcreteQualityPreset {
  if (preset === 'auto') return tier === 'high' && autoLevel === 'cinematic' ? 'cinematic' : resolveAutoQualityPreset(tier);
  return preset;
}

/** Toasts the Auto governor hides once Auto has stepped up (memory and cinematic-prep notices). */
export function isAutoQuietNotice(m: string): boolean {
  return /VRAM cap\)|^Preparing cinematic/.test(m);
}

export function shouldRunAutoStepUp(input: {
  preset: QualityPreset;
  tier: RenderTier;
  coarsePointer: boolean;
  automated: boolean;
  optIn: boolean;
}): boolean {
  return input.preset === 'auto' && input.tier === 'high' && !input.coarsePointer && (input.optIn || !input.automated);
}

export function isPresetManagedRenderPatch(patch: Partial<RenderSettings>): boolean {
  for (const key of Object.keys(patch)) {
    if (MANAGED_KEY_SET.has(key) && patch[key as keyof RenderSettings] !== undefined) {
      return true;
    }
  }
  return false;
}

export function parseQualityRecord(raw: unknown): PersistedQualityRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Object.hasOwn(obj, 'preset') || typeof obj.preset !== 'string' || !VALID_PRESETS.has(obj.preset)) {
    return null;
  }
  const preset = obj.preset as QualityPreset;
  const migratedFromLegacy = Object.hasOwn(obj, 'migratedFromLegacy') && typeof obj.migratedFromLegacy === 'boolean'
    ? obj.migratedFromLegacy
    : false;
  const dismissedBalancedOffer = Object.hasOwn(obj, 'dismissedBalancedOffer') && typeof obj.dismissedBalancedOffer === 'boolean'
    ? obj.dismissedBalancedOffer
    : false;
  const presentationBase: QualityPresentationBase =
    Object.hasOwn(obj, 'presentationBase') && obj.presentationBase === 'balanced'
      ? 'balanced'
      : Object.hasOwn(obj, 'presentationBase') && obj.presentationBase === 'performance'
        ? 'performance'
        : preset === 'balanced' || preset === 'cinematic' || preset === 'auto'
          ? 'balanced'
          : 'performance';
  const cinematicFlags = Object.hasOwn(obj, 'cinematicFlags')
    ? parseCinematicDepthFlags(obj.cinematicFlags)
    : { ...DEFAULT_CINEMATIC_DEPTH_FLAGS };
  return {
    version: 1,
    preset,
    migratedFromLegacy,
    dismissedBalancedOffer,
    presentationBase,
    cinematicFlags,
  };
}

/**
 * Pure DL4 startup migration loader.
 * - Neither `stageforge.quality.v1` nor `stageforge.render.v1` exists -> `'auto'`
 * - Existing `stageforge.render.v1` with no `stageforge.quality.v1` -> `'custom'` (zero silent overrides)
 *   with `migratedFromLegacy: true` so the dismissible "Try Balanced graphics" CTA can be shown.
 * - Existing `stageforge.quality.v1` -> restores stored preset alongside parsed `render.v1`.
 */
export function loadInitialQualityState(
  storage?: Pick<Storage, 'getItem'> | null,
): QualityPolicyState {
  const store = storage === undefined
    ? (typeof localStorage !== 'undefined' ? localStorage : null)
    : storage;

  let rawQualityText: string | null = null;
  let rawRenderText: string | null = null;
  try {
    if (store) {
      rawQualityText = store.getItem(QUALITY_PRESET_STORAGE_KEY);
      rawRenderText = store.getItem(RENDER_SETTINGS_STORAGE_KEY);
    }
  } catch {
    return {
      preset: 'auto',
      migratedFromLegacy: false,
      dismissedBalancedOffer: false,
      presentationBase: 'balanced',
      baseSettings: { ...DEFAULT_RENDER_SETTINGS },
    };
  }

  let parsedRender: RenderSettings | null = null;
  let hasValidLegacyRender = false;
  if (rawRenderText && rawRenderText.length <= 4096) {
    try {
      const json = JSON.parse(rawRenderText);
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        parsedRender = parseRenderSettings(json, true);
        hasValidLegacyRender = true;
      }
    } catch {
      parsedRender = null;
    }
  }
  const baseSettings = parsedRender ?? { ...DEFAULT_RENDER_SETTINGS };

  let parsedQuality: PersistedQualityRecord | null = null;
  if (rawQualityText && rawQualityText.length <= 1024) {
    try {
      parsedQuality = parseQualityRecord(JSON.parse(rawQualityText));
    } catch {
      parsedQuality = null;
    }
  }

  if (parsedQuality) {
    return {
      preset: parsedQuality.preset,
      migratedFromLegacy: Boolean(parsedQuality.migratedFromLegacy) && parsedQuality.preset === 'custom',
      dismissedBalancedOffer: parsedQuality.dismissedBalancedOffer,
      presentationBase: parsedQuality.presentationBase,
      baseSettings,
      cinematicFlags: parseCinematicDepthFlags(parsedQuality.cinematicFlags),
    };
  }

  if (hasValidLegacyRender) {
    return {
      preset: 'custom',
      migratedFromLegacy: true,
      dismissedBalancedOffer: false,
      presentationBase: 'performance',
      baseSettings,
      cinematicFlags: { ...DEFAULT_CINEMATIC_DEPTH_FLAGS },
    };
  }

  return {
    preset: 'auto',
    migratedFromLegacy: false,
    dismissedBalancedOffer: false,
    presentationBase: 'balanced',
    baseSettings,
    cinematicFlags: { ...DEFAULT_CINEMATIC_DEPTH_FLAGS },
  };
}

export function saveQualityRecord(
  state: Pick<QualityPolicyState, 'preset' | 'migratedFromLegacy' | 'dismissedBalancedOffer' | 'presentationBase' | 'cinematicFlags'>,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const store = storage === undefined
    ? (typeof localStorage !== 'undefined' ? localStorage : null)
    : storage;
  if (!store) return;
  try {
    const safePreset: QualityPreset = VALID_PRESETS.has(state.preset) ? state.preset : 'auto';
    const cin = parseCinematicDepthFlags(state.cinematicFlags);
    const hasCustomCinematic = safePreset === 'custom' && (cin.depthFx || cin.contactAo || cin.heroShadows);
    const payload: PersistedQualityRecord = {
      version: 1,
      preset: safePreset,
      ...(state.migratedFromLegacy && safePreset === 'custom' ? { migratedFromLegacy: true } : {}),
      dismissedBalancedOffer: Boolean(state.dismissedBalancedOffer),
      presentationBase: state.presentationBase === 'balanced' ? 'balanced' : 'performance',
      ...(hasCustomCinematic ? { cinematicFlags: cin } : {}),
    };
    store.setItem(QUALITY_PRESET_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota / private browsing errors.
  }
}

export function shouldOfferBalancedUpgrade(
  state: Pick<QualityPolicyState, 'preset' | 'migratedFromLegacy' | 'dismissedBalancedOffer'>,
  tier: RenderTier,
): boolean {
  return tier === 'high'
    && state.preset === 'custom'
    && state.migratedFromLegacy
    && !state.dismissedBalancedOffer;
}

/**
 * Pure DL5 resolver: resolves preset -> base settings -> accessibility & XR surface restrictions.
 * Accessibility (`trueColour`, `reducedEffects`, `prefersReducedMotion`) and `xrSurface` always
 * resolve AFTER preset selection so safety and VR resource ceilings remain authoritative.
 */
export function resolveEffectiveQuality(input: {
  preset: QualityPreset;
  baseSettings: RenderSettings;
  tier: RenderTier;
  prefersReducedMotion: boolean;
  xrSurface?: boolean;
  presentationBase?: QualityPresentationBase;
  cinematicFlags?: CinematicDepthFlags;
  autoLevel?: 'cinematic';
}): EffectiveQualityResolution {
  const { preset, baseSettings, tier, prefersReducedMotion, xrSurface = false } = input;
  const effectivePreset = resolveConcretePreset(preset, tier, input.autoLevel);

  const presetMerged: RenderSettings = effectivePreset === 'custom'
    ? parseRenderSettings(baseSettings)
    : parseRenderSettings({
        ...baseSettings,
        ...QUALITY_PRESET_MATRIX[effectivePreset],
      });

  // XR surface restriction: deckSheen allocates 2 GPU textures (roughness + normal) which must stay
  // suppressed on XR surfaces so stereo texture ceilings (<= 26) remain strictly bounded.
  const effectiveSettings: RenderSettings = xrSurface && presetMerged.deckSheen
    ? { ...presetMerged, deckSheen: false }
    : presetMerged;

  const lookOutput = resolveEffectiveLookOutput(effectiveSettings, tier, prefersReducedMotion);

  const presetWantsPresentation =
    effectivePreset === 'balanced'
    || effectivePreset === 'cinematic'
    || (effectivePreset === 'custom' && input.presentationBase === 'balanced');

  const allowDesktopExtras = presetWantsPresentation && tier === 'high' && !xrSurface && !lookOutput.trueColour;
  const allowLedHdr = allowDesktopExtras && !lookOutput.reducedEffects;

  const presentation: QualityPresentationExtras = {
    fixtureProxies: allowDesktopExtras,
    showCoupledFill: allowDesktopExtras,
    ledHdrGain: allowLedHdr,
    contactGrounding: allowDesktopExtras,
  };

  // EL2 / DL5: Wave E Cinematic depth features resolve strictly AFTER accessibility & XR gates.
  const rawCinematic = effectivePreset === 'custom'
    ? parseCinematicDepthFlags(input.cinematicFlags)
    : QUALITY_PRESET_CINEMATIC_MATRIX[effectivePreset];
  const allowCinematic = tier === 'high' && !xrSurface && !lookOutput.trueColour && !lookOutput.reducedEffects;
  const cinematic: CinematicDepthFlags = {
    depthFx: allowCinematic && rawCinematic.depthFx,
    contactAo: allowCinematic && rawCinematic.contactAo,
    heroShadows: allowCinematic && rawCinematic.heroShadows,
  };

  return {
    preset,
    effectivePreset,
    effectiveSettings,
    presentation,
    cinematic,
    tier,
    xrSurface,
  };
}

function mergeCinematicPatch(
  base: CinematicDepthFlags | undefined,
  patch: Partial<RenderSettings>,
): CinematicDepthFlags {
  const cur = parseCinematicDepthFlags(base);
  return {
    depthFx: typeof patch.depthFx === 'boolean' ? patch.depthFx : cur.depthFx,
    contactAo: typeof patch.contactAo === 'boolean' ? patch.contactAo : cur.contactAo,
    heroShadows: typeof patch.heroShadows === 'boolean' ? patch.heroShadows : cur.heroShadows,
  };
}

/**
 * Pure DL4 edit transition:
 * - Editing any preset-managed flag while on a preset materializes the current effective settings
 *   into `'custom'` and applies the edit on top.
 * - Editing non-preset flags (e.g. `trueColour`, `reducedEffects`, `crowdDanceMode`) keeps the
 *   active preset intact.
 */
export function applyQualityRenderEdit(
  state: QualityPolicyState,
  patch: Partial<RenderSettings>,
  tier: RenderTier,
): QualityPolicyState {
  const touchesManaged = isPresetManagedRenderPatch(patch);
  if (touchesManaged && state.preset !== 'custom') {
    const resolved = resolveEffectiveQuality({
      preset: state.preset,
      baseSettings: state.baseSettings,
      tier,
      prefersReducedMotion: false,
      xrSurface: false,
      presentationBase: state.presentationBase,
      cinematicFlags: state.cinematicFlags,
      autoLevel: state.autoLevel,
    });
    const nextBase = parseRenderSettings({
      ...resolved.effectiveSettings,
      ...patch,
    });
    const nextCinematic = mergeCinematicPatch(resolved.cinematic, patch);
    return {
      preset: 'custom',
      migratedFromLegacy: false,
      dismissedBalancedOffer: true,
      presentationBase: resolved.effectivePreset === 'performance' ? 'performance' : 'balanced',
      baseSettings: nextBase,
      cinematicFlags: nextCinematic,
    };
  }
  const nextBase = parseRenderSettings({
    ...state.baseSettings,
    ...patch,
  });
  const nextCinematic = mergeCinematicPatch(state.cinematicFlags, patch);
  return {
    ...state,
    baseSettings: nextBase,
    cinematicFlags: nextCinematic,
  };
}

export function selectQualityPreset(
  state: QualityPolicyState,
  nextPreset: QualityPreset,
  tier: RenderTier,
): QualityPolicyState {
  const safePreset: QualityPreset = VALID_PRESETS.has(nextPreset) ? nextPreset : 'auto';
  if (safePreset === 'custom') {
    const resolved = resolveEffectiveQuality({
      preset: state.preset,
      baseSettings: state.baseSettings,
      tier,
      prefersReducedMotion: false,
      xrSurface: false,
      presentationBase: state.presentationBase,
      cinematicFlags: state.cinematicFlags,
      autoLevel: state.autoLevel,
    });
    return {
      preset: 'custom',
      migratedFromLegacy: false,
      dismissedBalancedOffer: true,
      presentationBase: resolved.effectivePreset === 'performance' ? 'performance' : 'balanced',
      baseSettings: resolved.effectiveSettings,
      cinematicFlags: { ...resolved.cinematic },
    };
  }
  return {
    preset: safePreset,
    migratedFromLegacy: false,
    dismissedBalancedOffer: true,
    presentationBase: safePreset === 'performance' ? 'performance' : 'balanced',
    baseSettings: state.baseSettings,
    cinematicFlags: state.cinematicFlags ? { ...state.cinematicFlags } : { ...DEFAULT_CINEMATIC_DEPTH_FLAGS },
  };
}

export function dismissBalancedUpgradeOffer(state: QualityPolicyState): QualityPolicyState {
  return {
    ...state,
    dismissedBalancedOffer: true,
  };
}

export function formatQualityPresetLabel(preset: QualityPreset | ConcreteQualityPreset): string {
  switch (preset) {
    case 'auto': return 'Auto';
    case 'performance': return 'Performance';
    case 'balanced': return 'Balanced';
    case 'cinematic': return 'Cinematic';
    case 'custom': return 'Custom';
  }
}

export function formatQualityReadout(input: {
  preset: QualityPreset;
  effectivePreset: ConcreteQualityPreset;
  tier: RenderTier;
}): string {
  const tierLabel = input.tier === 'high' ? 'High tier' : 'Low tier';
  if (input.preset === 'auto') {
    return `Auto → ${formatQualityPresetLabel(input.effectivePreset)} · ${tierLabel}`;
  }
  return `${formatQualityPresetLabel(input.preset)} · ${tierLabel}`;
}

/**
 * Pure DL6 GPU timer status readout helper.
 * Never treats `'unsupported'` or `'disjoint'` as 0 ms and never triggers adaptive downgrades.
 */
export function formatGpuDiagnosticsBadge(input: {
  status: GpuTimerStatus;
  lastGpuMs: number | null;
  disjoint?: boolean;
}): string {
  if (input.status === 'unsupported') return 'GPU timer unavailable';
  if (input.status === 'lost') return 'GPU timer lost';
  if (input.disjoint) return 'GPU timer disjoint';
  if (typeof input.lastGpuMs === 'number' && Number.isFinite(input.lastGpuMs) && input.lastGpuMs > 0) {
    return input.lastGpuMs < 0.05 ? 'GPU <0.1 ms' : `GPU ${input.lastGpuMs.toFixed(1)} ms`;
  }
  return 'GPU timer ready';
}

export interface CinematicDiagnosticsReportInput {
  readonly active: boolean;
  readonly depthFxActive: boolean;
  readonly contactAoActive: boolean;
  readonly heroShadowsActive: boolean;
  readonly fxObjectCount: number;
  readonly estimatedRtBytes: number;
  readonly passTimingsMs?: {
    readonly opaqueMs: number | null;
    readonly depthAoMs: number | null;
    readonly fxMs: number | null;
    readonly shadowsMs: number | null;
    readonly postMs: number | null;
    readonly source: 'gpu' | 'cpu' | 'none';
  } | null;
}

function fmtPassMs(ms: number | null | undefined): string {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? `${ms.toFixed(2)} ms` : 'n/a';
}

/** Pure EL13 formatter for Cinematic depth diagnostics appended to Copy Diagnostics Report. */
export function formatCinematicDiagnosticsLines(
  cinematic: CinematicDiagnosticsReportInput | null | undefined,
): string[] {
  if (!cinematic || !cinematic.active) {
    return ['Cinematic Depth: off'];
  }
  const rtMib = (Math.max(0, cinematic.estimatedRtBytes) / (1024 * 1024)).toFixed(1);
  const lines = [
    `Cinematic Depth: active (depthFx=${cinematic.depthFxActive ? 'on' : 'off'}, contactAo=${cinematic.contactAoActive ? 'on' : 'off'}, heroShadows=${cinematic.heroShadowsActive ? 'on' : 'off'}) · RT Ledger: ${rtMib} MiB · FX Split: ${Math.max(0, Math.round(cinematic.fxObjectCount))} meshes`,
  ];
  const t = cinematic.passTimingsMs;
  if (t && t.source !== 'none') {
    lines.push(
      `Cinematic Passes (${t.source}): opaque=${fmtPassMs(t.opaqueMs)}, depth/AO=${fmtPassMs(t.depthAoMs)}, fx=${fmtPassMs(t.fxMs)}, shadows=${fmtPassMs(t.shadowsMs)}, post=${fmtPassMs(t.postMs)}`,
    );
  }
  return lines;
}
