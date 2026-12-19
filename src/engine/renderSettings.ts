import type { RenderTier } from './hardwareMaterials';
import type { CrowdDanceMode, CrowdWaveRate } from '../data/crowdDance';

export type { CrowdDanceMode, CrowdWaveRate };
export type BloomMode = 'auto' | 'full' | 'half' | 'off';
export type AaMode = 'auto' | 'msaa' | 'fxaa' | 'none';
export type PhoneFrameRate = 'auto' | 'full';

/**
 * Device-local renderer preferences (Sprint 15).
 * Stored exclusively in localStorage (`stageforge.render.v1`); never serialized into show files or bundles.
 * Experimental geometry/material features default off; the measured Sprint 23A output foundation is promoted.
 */
export interface RenderSettings {
  detailedHumans: boolean;
  bloom: BloomMode;
  aa: AaMode;
  phoneFrameRate: PhoneFrameRate;
  /** Sprint 23A development gate for the promoted colour/output foundation. */
  lookOutput: boolean;
  /** Sprint 23B development gate for one renderer-only neon architecture batch. */
  lookNeonFrame: boolean;
  /** Sprint 23C construction-time gate for the single neutral-strip PMREM and zero-texture deck breakup. */
  lookWetDeck: boolean;
  /** Sprint 23D gate for the dark, slow, fixture-palette global FogExp2 colour. */
  lookAtmosphere: boolean;
  /** Device-local accessibility view: bypass cosmetic look effects and bloom. */
  trueColour: boolean;
  /** Device-local accessibility view: reduce optional effects without changing authored show data. */
  reducedEffects: boolean;
  /** Flag-gated falling dense-vapour CO2 plume approximation (default off). */
  fallingCo2: boolean;
  /** Conditional sRGB EOTF decode sub-gate for HTMLVideoElement textures in LED_WALL_FRAG. */
  videoSrgbDecode: boolean;
  /** Flag-gated 8-facet prism floor projections in BeamPools (Sprint 16, default off). */
  prismPools: boolean;
  /** Flag-gated bounded viewing-angle emissivity response on LED walls (Sprint 17, default off). */
  ledAngularResponse: boolean;
  /** Flag-gated stage-deck PBR roughness & weak normal response (Sprint 18, default off). */
  deckSheen: boolean;
  /** Flag-gated restrained directional & rim show-light response on instanced crowd (Sprint 19, default off). */
  crowdLighting: boolean;
  /** Flag-gated locally beam-lit smoke & CO2 puffs with intra-batch depth sorting (Sprint 20, default off). */
  litPuffs: boolean;
  /** Flag-gated bounded ILDA scan-energy ribbons with legacy line fallback (Sprint 21, default off). */
  ildaScanEnergy: boolean;
  /** Sprint 22 browser-only immersive audience preview. Device-local, experimental, and default off. */
  webxrAudience: boolean;
  /** Device-local crowd dance choreography mode (Auto / H-M-L Organic / L->R Wave / Circular Ripple / Sync). */
  crowdDanceMode: CrowdDanceMode;
  /** Preset spatial wave frequency for L->R Wave and Circular Ripple crowd dance modes. */
  crowdWaveRate: CrowdWaveRate;
  /** Wave E Cinematic depth flags (type-level passthrough only; parsed & persisted in `qualityPolicy.ts`, 0 B XR). */
  depthFx?: boolean;
  contactAo?: boolean;
  heroShadows?: boolean;
}

export const RENDER_SETTINGS_STORAGE_KEY = 'stageforge.render.v1';

export const DEFAULT_RENDER_SETTINGS: Readonly<RenderSettings> = Object.freeze({
  detailedHumans: true,
  bloom: 'auto',
  aa: 'auto',
  phoneFrameRate: 'auto',
  // Promoted by Sprint 23A after localized visual, lifecycle and measured-budget evidence.
  lookOutput: true,
  // Sprint 83 makes the Sprint 23B framing opt-in.
  lookNeonFrame: false,
  // Promoted by Sprint 23C after localized visual, lifecycle and measured-budget evidence.
  lookWetDeck: true,
  // Promoted by Sprint 23D after localized visual, lifecycle and measured-budget evidence.
  lookAtmosphere: true,
  trueColour: false,
  reducedEffects: false,
  fallingCo2: false,
  // Sub-feature gate retained for probe isolation; lookOutput is the outer development gate.
  videoSrgbDecode: true,
  prismPools: false,
  ledAngularResponse: false,
  deckSheen: false,
  crowdLighting: false,
  litPuffs: false,
  ildaScanEnergy: false,
  webxrAudience: false,
  crowdDanceMode: 'auto',
  crowdWaveRate: 'medium',
});

const VALID_BLOOM_MODES: ReadonlySet<string> = new Set<BloomMode>(['auto', 'full', 'half', 'off']);
const VALID_AA_MODES: ReadonlySet<string> = new Set<AaMode>(['auto', 'msaa', 'fxaa', 'none']);
const VALID_CROWD_MODES: ReadonlySet<string> = new Set<CrowdDanceMode>(['auto', 'organic', 'wave-lr', 'ripple', 'sync']);
const VALID_CROWD_WAVE_RATES: ReadonlySet<string> = new Set<CrowdWaveRate>(['slow', 'medium', 'fast']);

export function parseRenderSettings(raw: unknown, fromStorage = false): RenderSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_RENDER_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const bloom = Object.hasOwn(obj, 'bloom') && typeof obj.bloom === 'string' && VALID_BLOOM_MODES.has(obj.bloom)
    ? (obj.bloom as BloomMode)
    : DEFAULT_RENDER_SETTINGS.bloom;
  const aa = Object.hasOwn(obj, 'aa') && typeof obj.aa === 'string' && VALID_AA_MODES.has(obj.aa)
    ? (obj.aa as AaMode)
    : DEFAULT_RENDER_SETTINGS.aa;
  const lookOutput = Object.hasOwn(obj, 'lookOutput') && typeof obj.lookOutput === 'boolean'
    ? obj.lookOutput
    : DEFAULT_RENDER_SETTINGS.lookOutput;
  // Pre-revision Custom profiles saved the former default even without a deliberate edit.
  const lookNeonFrame = (!fromStorage || Object.hasOwn(obj, 'lookRevision'))
    && Object.hasOwn(obj, 'lookNeonFrame') && typeof obj.lookNeonFrame === 'boolean'
    ? obj.lookNeonFrame
    : DEFAULT_RENDER_SETTINGS.lookNeonFrame;
  const lookWetDeck = Object.hasOwn(obj, 'lookWetDeck') && typeof obj.lookWetDeck === 'boolean'
    ? obj.lookWetDeck
    : DEFAULT_RENDER_SETTINGS.lookWetDeck;
  const lookAtmosphere = Object.hasOwn(obj, 'lookAtmosphere') && typeof obj.lookAtmosphere === 'boolean'
    ? obj.lookAtmosphere
    : DEFAULT_RENDER_SETTINGS.lookAtmosphere;
  const trueColour = Object.hasOwn(obj, 'trueColour') && typeof obj.trueColour === 'boolean'
    ? obj.trueColour
    : DEFAULT_RENDER_SETTINGS.trueColour;
  const reducedEffects = Object.hasOwn(obj, 'reducedEffects') && typeof obj.reducedEffects === 'boolean'
    ? obj.reducedEffects
    : DEFAULT_RENDER_SETTINGS.reducedEffects;
  const fallingCo2 = Object.hasOwn(obj, 'fallingCo2') && typeof obj.fallingCo2 === 'boolean'
    ? obj.fallingCo2
    : DEFAULT_RENDER_SETTINGS.fallingCo2;
  // Pre-Sprint-23 persisted objects contain videoSrgbDecode:false as the old experimental default but
  // no lookOutput key. Migrate those objects to the promoted correctness path; explicit Sprint-23 probe
  // objects can still isolate the sub-feature once they carry lookOutput.
  const legacyBeforeLookOutput = !Object.hasOwn(obj, 'lookOutput');
  const videoSrgbDecode = !legacyBeforeLookOutput && Object.hasOwn(obj, 'videoSrgbDecode') && typeof obj.videoSrgbDecode === 'boolean'
    ? obj.videoSrgbDecode
    : DEFAULT_RENDER_SETTINGS.videoSrgbDecode;
  const prismPools = Object.hasOwn(obj, 'prismPools') && typeof obj.prismPools === 'boolean'
    ? obj.prismPools
    : DEFAULT_RENDER_SETTINGS.prismPools;
  const ledAngularResponse = Object.hasOwn(obj, 'ledAngularResponse') && typeof obj.ledAngularResponse === 'boolean'
    ? obj.ledAngularResponse
    : DEFAULT_RENDER_SETTINGS.ledAngularResponse;
  const deckSheen = Object.hasOwn(obj, 'deckSheen') && typeof obj.deckSheen === 'boolean'
    ? obj.deckSheen
    : DEFAULT_RENDER_SETTINGS.deckSheen;
  const crowdLighting = Object.hasOwn(obj, 'crowdLighting') && typeof obj.crowdLighting === 'boolean'
    ? obj.crowdLighting
    : DEFAULT_RENDER_SETTINGS.crowdLighting;
  const litPuffs = Object.hasOwn(obj, 'litPuffs') && typeof obj.litPuffs === 'boolean'
    ? obj.litPuffs
    : DEFAULT_RENDER_SETTINGS.litPuffs;
  const ildaScanEnergy = Object.hasOwn(obj, 'ildaScanEnergy') && typeof obj.ildaScanEnergy === 'boolean'
    ? obj.ildaScanEnergy
    : DEFAULT_RENDER_SETTINGS.ildaScanEnergy;
  const webxrAudience = Object.hasOwn(obj, 'webxrAudience') && typeof obj.webxrAudience === 'boolean'
    ? obj.webxrAudience
    : DEFAULT_RENDER_SETTINGS.webxrAudience;
  const crowdDanceMode = Object.hasOwn(obj, 'crowdDanceMode') && typeof obj.crowdDanceMode === 'string' && VALID_CROWD_MODES.has(obj.crowdDanceMode)
    ? (obj.crowdDanceMode as CrowdDanceMode)
    : DEFAULT_RENDER_SETTINGS.crowdDanceMode;
  const crowdWaveRate = Object.hasOwn(obj, 'crowdWaveRate') && typeof obj.crowdWaveRate === 'string' && VALID_CROWD_WAVE_RATES.has(obj.crowdWaveRate)
    ? (obj.crowdWaveRate as CrowdWaveRate)
    : DEFAULT_RENDER_SETTINGS.crowdWaveRate;
  return {
    detailedHumans: Object.hasOwn(obj, 'detailedHumans') && typeof obj.detailedHumans === 'boolean'
      ? obj.detailedHumans : DEFAULT_RENDER_SETTINGS.detailedHumans,
    bloom,
    aa,
    phoneFrameRate: Object.hasOwn(obj, 'phoneFrameRate') && obj.phoneFrameRate === 'full' ? 'full' : 'auto',
    lookOutput,
    lookNeonFrame,
    lookWetDeck,
    lookAtmosphere,
    trueColour,
    reducedEffects,
    fallingCo2,
    videoSrgbDecode,
    prismPools,
    ledAngularResponse,
    deckSheen,
    crowdLighting,
    litPuffs,
    ildaScanEnergy,
    webxrAudience,
    crowdDanceMode,
    crowdWaveRate,
  };
}

export function resolveEffectiveAtmosphere(
  settings: RenderSettings,
  tier: RenderTier,
  prefersReducedMotion: boolean,
): import('./atmosphereLook').AtmospherePolicy {
  const look = resolveEffectiveLookOutput(settings, tier, prefersReducedMotion);
  const requested = settings.lookAtmosphere;
  if (!requested) return { requested, active: false, suppressedReason: 'disabled' };
  if (!look.enabled) return { requested, active: false, suppressedReason: 'disabled' };
  if (look.trueColour) return { requested, active: false, suppressedReason: 'true-colour' };
  if (look.reducedEffects) return { requested, active: false, suppressedReason: 'reduced-effects' };
  return { requested, active: true, suppressedReason: null };
}

export interface EffectiveLookOutputPolicy {
  enabled: boolean;
  trueColour: boolean;
  reducedEffects: boolean;
  reducedReason: 'preference' | 'low-tier' | 'reduced-motion' | null;
  videoSrgbDecode: boolean;
  bloomScaleCap: 1 | 0.5 | 0;
  bloomStrengthScale: number;
  bloomRadius: number;
  bloomThreshold: number;
}

const LOOK_BLOOM_STRENGTH_SCALE = 0.50;
const LOOK_BLOOM_THRESHOLD = 0.90;

/**
 * Resolve device/accessibility overrides without mutating requested preferences or authored show state.
 * `lookOutput=false` is the exact pre-Sprint-23A output path used for visual and performance A/B evidence.
 */
export function resolveEffectiveLookOutput(
  settings: RenderSettings,
  tier: RenderTier,
  prefersReducedMotion: boolean,
): EffectiveLookOutputPolicy {
  // The policy depends only on these four flags plus tier and reduced motion, so steady-state callers
  // (per show-state update, media bind, probe) reuse one frozen object instead of allocating each time.
  const key = (settings.lookOutput ? 1 : 0) | (settings.trueColour ? 2 : 0) | (settings.reducedEffects ? 4 : 0) |
    (settings.videoSrgbDecode ? 8 : 0) | (prefersReducedMotion ? 16 : 0) | (tier === 'low' ? 32 : 0);
  let policy = lookOutputPolicyCache.get(key);
  if (!policy) {
    policy = Object.freeze(computeEffectiveLookOutput(settings, tier, prefersReducedMotion));
    lookOutputPolicyCache.set(key, policy);
  }
  return policy;
}

const lookOutputPolicyCache = new Map<number, Readonly<EffectiveLookOutputPolicy>>();

function computeEffectiveLookOutput(
  settings: RenderSettings,
  tier: RenderTier,
  prefersReducedMotion: boolean,
): EffectiveLookOutputPolicy {
  if (!settings.lookOutput) {
    return {
      enabled: false,
      trueColour: false,
      reducedEffects: false,
      reducedReason: null,
      videoSrgbDecode: false,
      bloomScaleCap: 1,
      bloomStrengthScale: 1,
      bloomRadius: 0.38,
      bloomThreshold: 0.66,
    };
  }

  const reducedReason = prefersReducedMotion
    ? 'reduced-motion'
    : tier === 'low'
      ? 'low-tier'
      : settings.reducedEffects
        ? 'preference'
        : null;
  const reducedEffects = reducedReason !== null;
  const trueColour = settings.trueColour;

  return {
    enabled: true,
    trueColour,
    reducedEffects,
    reducedReason,
    // Colour-correct media decoding is not cosmetic and remains active in True colour.
    videoSrgbDecode: settings.videoSrgbDecode,
    bloomScaleCap: trueColour ? 0 : reducedEffects ? 0.5 : 1,
    bloomStrengthScale: trueColour ? 0 : reducedEffects ? 0.36 : LOOK_BLOOM_STRENGTH_SCALE,
    bloomRadius: reducedEffects ? 0.18 : 0.26,
    bloomThreshold: reducedEffects ? 0.80 : LOOK_BLOOM_THRESHOLD,
  };
}

export function resolveEffectiveBloomScale(
  settings: RenderSettings,
  tier: RenderTier,
  prefersReducedMotion: boolean,
): 1 | 0.5 | 0 {
  const requested = resolveBloomScale(settings.bloom, tier);
  const cap = resolveEffectiveLookOutput(settings, tier, prefersReducedMotion).bloomScaleCap;
  return Math.min(requested, cap) as 1 | 0.5 | 0;
}

export function loadRenderSettings(): RenderSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_RENDER_SETTINGS };
    const text = localStorage.getItem(RENDER_SETTINGS_STORAGE_KEY);
    if (!text || text.length > 4096) return { ...DEFAULT_RENDER_SETTINGS };
    return parseRenderSettings(JSON.parse(text), true);
  } catch {
    return { ...DEFAULT_RENDER_SETTINGS };
  }
}

export function saveRenderSettings(settings: RenderSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const clean = parseRenderSettings(settings);
    localStorage.setItem(RENDER_SETTINGS_STORAGE_KEY, JSON.stringify({ ...clean, lookRevision: 1 }));
  } catch {
    // Ignore storage quota / private-browsing failures.
  }
}

export function resolveBloomScale(mode: BloomMode, _tier: RenderTier): 1 | 0.5 | 0 {
  if (mode === 'off') return 0;
  if (mode === 'half') return 0.5;
  // 'auto' preserves existing full-resolution bloom until measured A/B evidence justifies promotion.
  return 1;
}

export function shouldRunBloom(mode: BloomMode, strength: number, tier: RenderTier): boolean {
  if (!Number.isFinite(strength) || strength <= 0.001) return false;
  return resolveBloomScale(mode, tier) > 0;
}

export function resolveEffectiveAa(mode: AaMode): 'msaa' | 'fxaa' | 'none' {
  if (mode === 'fxaa') return 'fxaa';
  if (mode === 'none') return 'none';
  // 'auto' preserves existing 2x composer MSAA without stacking FXAA.
  return 'msaa';
}

export interface FullRateStrobePolicyInput {
  userOptIn: boolean;
  prefersReducedMotion: boolean;
  xrPresenting: boolean;
  viewerMode: boolean;
}

/**
 * Preview-only full-rate strobe opt-in policy.
 * Always disables the desktop opt-in under prefers-reduced-motion, WebXR sessions, or read-only
 * pitch viewer mode. WebXR's explicit in-world, warning-acknowledged override is scoped separately.
 * Never persisted across page reloads and never affects physical DMX output.
 */
export function resolveEffectiveFullRateStrobe(input: FullRateStrobePolicyInput): boolean {
  return Boolean(
    input.userOptIn &&
    !input.prefersReducedMotion &&
    !input.xrPresenting &&
    !input.viewerMode
  );
}

/**
 * Deterministic estimate of offscreen render-target GPU memory in bytes:
 * - EffectComposer RT1 + RT2: RGBA16F (8 B/px) × 2 targets; with MSAA samples > 0 WebGL2 allocates
 *   both the multisampled renderbuffer (8 B/px × samples) and the single-sample resolved texture (8 B/px),
 *   plus a 32-bit depth/stencil renderbuffer (4 B/px × max(1, samples)).
 * - UnrealBloomPass (when active): bright RT at (w*scale/2, h*scale/2) + 5 horizontal/vertical RGBA16F mip pairs.
 */
export function estimateRenderTargetBytes(params: {
  drawingWidth: number;
  drawingHeight: number;
  samples: number;
  bloomScale: 1 | 0.5 | 0;
  bloomAllocated: boolean;
}): number {
  const w = Math.max(1, Math.round(params.drawingWidth));
  const h = Math.max(1, Math.round(params.drawingHeight));
  const samples = Math.max(0, Math.round(params.samples));

  // Two composer targets (renderTarget1 + renderTarget2).
  const colorPerPixel = samples > 0 ? 8 * (samples + 1) : 8;
  const depthPerPixel = 4 * Math.max(1, samples);
  let bytes = 2 * w * h * (colorPerPixel + depthPerPixel);

  if (params.bloomAllocated && params.bloomScale > 0) {
    let rx = Math.max(1, Math.round((w * params.bloomScale) / 2));
    let ry = Math.max(1, Math.round((h * params.bloomScale) / 2));
    // Bright pass RT (RGBA16F, no depth).
    bytes += rx * ry * 8;
    for (let i = 0; i < 5; i++) {
      // Horizontal + vertical blur RTs (RGBA16F, no depth).
      bytes += 2 * rx * ry * 8;
      rx = Math.max(1, Math.round(rx / 2));
      ry = Math.max(1, Math.round(ry / 2));
    }
  }
  return bytes;
}
