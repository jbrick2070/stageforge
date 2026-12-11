/**
 * Eager, schema-free data model, defaults, bounds, and pure normalizers for `ShowState.concertOptics` (Show v22).
 *
 * Strictly zero JSON Schema or Three.js imports so `xr-show.html` can import defaults and helpers
 * without pulling any schema definitions into the static startup closure.
 * Note: `glare` remains a session-local display preference and is intentionally excluded here.
 */

/**
 * Shared XR draw/triangle/texture budget ceilings used by both `StageEngine` runtime enforcement
 * and `TOURING_RIG_ADMISSION_LEDGER` so admission docs and runtime enforcement never diverge.
 */
export const EDITOR_VR_MAX_STEREO_CALLS = 270 as const;
export const EDITOR_VR_MAX_STEREO_TRIS = 760_000 as const;
export const EDITOR_VR_MAX_TEXTURES = 26 as const;
export const EDITOR_VR_MAX_OWNED_TEXTURES = 1 as const;
export const XR_SHOW_MAX_CALLS_PER_VIEW = 165 as const;
export const XR_SHOW_MAX_TRIS_PER_VIEW = 420_000 as const;
export const XR_SHOW_MAX_STEREO_CALLS = 330 as const;
export const XR_SHOW_MAX_STEREO_TRIS = 840_000 as const;

export type ConcertSceneryPresetId =
  | 'none'
  | 'theatre-drapes'
  | 'warehouse-scrim'
  | 'club-drapes'
  | 'festival-mesh'
  | 'tower-led'
  | 'integrated-cutaway';

export type LegacyOpticalSceneryPresetId =
  | 'none'
  | 'fox-theatre'
  | 'russell-warehouse'
  | 'standrews-club'
  | 'hart-plaza'
  | 'signal-tower'
  | 'integrated-cutaway';

export type PixelFxEffect =
  | 'off'
  | 'chase'
  | 'wave'
  | 'center-out'
  | 'rainbow'
  | 'sparkle'
  | 'audio-meter';

export type PixelFxDirection = 'forward' | 'reverse' | 'bounce' | 'radial';

export type PixelFxColorMode = 'fixture' | 'rainbow' | 'accent';

export type PixelFxTarget = 'all' | 'pixel-bars' | 'auras' | 'hex' | 'jdc';

export interface ConcertOpticsGobo {
  slot: number;
  focus: number;
}

export interface ConcertOpticsVenueGrounding {
  enabled: boolean;
  trimSheets: boolean;
}

export interface ConcertOpticsMirrorBall {
  enabled: boolean;
  rpm: number;
}

export interface ConcertOpticsPixelFx {
  effect: PixelFxEffect;
  direction: PixelFxDirection;
  speedHz: number;
  width: number;
  colorMode: PixelFxColorMode;
  target: PixelFxTarget;
}

export interface ConcertOpticsConfetti {
  enabled: boolean;
}

export interface ConcertOptics {
  scenery: ConcertSceneryPresetId;
  gobo: ConcertOpticsGobo;
  heightHaze: boolean;
  venueGrounding: ConcertOpticsVenueGrounding;
  mirrorBall: ConcertOpticsMirrorBall;
  balladPhones: boolean;
  pixelFx: ConcertOpticsPixelFx;
  confetti: ConcertOpticsConfetti;
}

export const CONCERT_SCENERY_PRESETS: readonly ConcertSceneryPresetId[] = Object.freeze([
  'none',
  'theatre-drapes',
  'warehouse-scrim',
  'club-drapes',
  'festival-mesh',
  'tower-led',
  'integrated-cutaway',
]);

export const PIXEL_FX_EFFECTS: readonly PixelFxEffect[] = Object.freeze([
  'off',
  'chase',
  'wave',
  'center-out',
  'rainbow',
  'sparkle',
  'audio-meter',
]);

export const PIXEL_FX_DIRECTIONS: readonly PixelFxDirection[] = Object.freeze([
  'forward',
  'reverse',
  'bounce',
  'radial',
]);

export const PIXEL_FX_COLOR_MODES: readonly PixelFxColorMode[] = Object.freeze([
  'fixture',
  'rainbow',
  'accent',
]);

export const PIXEL_FX_TARGETS: readonly PixelFxTarget[] = Object.freeze([
  'all',
  'pixel-bars',
  'auras',
  'hex',
  'jdc',
]);

export const CONCERT_OPTICS_BOUNDS = Object.freeze({
  goboSlotMin: 0,
  goboSlotMax: 15,
  goboFocusMin: 0,
  goboFocusMax: 3.8,
  mirrorBallRpmMin: 0,
  mirrorBallRpmMax: 6,
  pixelSpeedHzMin: 0.05,
  pixelSpeedHzMax: 3.0,
  pixelWidthMin: 0.05,
  pixelWidthMax: 1.0,
});

export const DEFAULT_CONCERT_OPTICS: Readonly<ConcertOptics> = Object.freeze({
  scenery: 'none',
  gobo: Object.freeze({ slot: 0, focus: 0.25 }),
  heightHaze: false,
  venueGrounding: Object.freeze({ enabled: false, trimSheets: false }),
  mirrorBall: Object.freeze({ enabled: false, rpm: 1.5 }),
  balladPhones: false,
  pixelFx: Object.freeze({
    effect: 'off',
    direction: 'forward',
    speedHz: 1,
    width: 0.25,
    colorMode: 'fixture',
    target: 'all',
  }),
  confetti: Object.freeze({ enabled: false }),
});

const SCENERY_SET = new Set<string>(CONCERT_SCENERY_PRESETS);
const LEGACY_TO_CANONICAL_SCENERY: Record<LegacyOpticalSceneryPresetId, ConcertSceneryPresetId> = {
  'none': 'none',
  'fox-theatre': 'theatre-drapes',
  'russell-warehouse': 'warehouse-scrim',
  'standrews-club': 'club-drapes',
  'hart-plaza': 'festival-mesh',
  'signal-tower': 'tower-led',
  'integrated-cutaway': 'integrated-cutaway',
};
const CANONICAL_TO_LEGACY_SCENERY: Record<ConcertSceneryPresetId, LegacyOpticalSceneryPresetId> = {
  'none': 'none',
  'theatre-drapes': 'fox-theatre',
  'warehouse-scrim': 'russell-warehouse',
  'club-drapes': 'standrews-club',
  'festival-mesh': 'hart-plaza',
  'tower-led': 'signal-tower',
  'integrated-cutaway': 'integrated-cutaway',
};

const EFFECT_SET = new Set<string>(PIXEL_FX_EFFECTS);
const DIRECTION_SET = new Set<string>(PIXEL_FX_DIRECTIONS);
const COLOR_MODE_SET = new Set<string>(PIXEL_FX_COLOR_MODES);
const TARGET_SET = new Set<string>(PIXEL_FX_TARGETS);

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * Normalize canonical v22 scenery IDs and accept legacy venue-named aliases explicitly.
 * Unknown or non-string inputs safely return `'none'`.
 */
export function normalizeConcertSceneryPreset(raw: unknown): ConcertSceneryPresetId {
  if (typeof raw !== 'string') return 'none';
  if (SCENERY_SET.has(raw)) return raw as ConcertSceneryPresetId;
  if (Object.prototype.hasOwnProperty.call(LEGACY_TO_CANONICAL_SCENERY, raw)) {
    return LEGACY_TO_CANONICAL_SCENERY[raw as LegacyOpticalSceneryPresetId];
  }
  return 'none';
}

/** Map canonical v22 scenery preset ID to the optical scenery engine preset ID. */
export function toOpticalSceneryPresetId(scenery: ConcertSceneryPresetId | LegacyOpticalSceneryPresetId): LegacyOpticalSceneryPresetId {
  const canonical = normalizeConcertSceneryPreset(scenery);
  return CANONICAL_TO_LEGACY_SCENERY[canonical];
}

/** Map an optical scenery engine preset ID back to canonical v22 scenery preset ID. */
export function fromOpticalSceneryPresetId(preset: LegacyOpticalSceneryPresetId | ConcertSceneryPresetId): ConcertSceneryPresetId {
  return normalizeConcertSceneryPreset(preset);
}

export function cloneConcertOptics(src: Readonly<ConcertOptics> = DEFAULT_CONCERT_OPTICS): ConcertOptics {
  return {
    scenery: src.scenery,
    gobo: { slot: src.gobo.slot, focus: src.gobo.focus },
    heightHaze: src.heightHaze,
    venueGrounding: { enabled: src.venueGrounding.enabled, trimSheets: src.venueGrounding.trimSheets },
    mirrorBall: { enabled: src.mirrorBall.enabled, rpm: src.mirrorBall.rpm },
    balladPhones: src.balladPhones,
    pixelFx: {
      effect: src.pixelFx.effect,
      direction: src.pixelFx.direction,
      speedHz: src.pixelFx.speedHz,
      width: src.pixelFx.width,
      colorMode: src.pixelFx.colorMode,
      target: src.pixelFx.target,
    },
    confetti: { enabled: src.confetti.enabled },
  };
}

/**
 * Normalize any untrusted or partial input into a complete, strictly bounded `ConcertOptics` object.
 * Does NOT strip schema validation responsibility — `showFile.ts` validates strict `additionalProperties: false`.
 */
export function normalizeConcertOptics(raw: unknown): ConcertOptics {
  if (!raw || typeof raw !== 'object') return cloneConcertOptics(DEFAULT_CONCERT_OPTICS);
  const obj = raw as Record<string, unknown>;
  const gobo = obj.gobo && typeof obj.gobo === 'object' ? (obj.gobo as Record<string, unknown>) : {};
  const vg = obj.venueGrounding && typeof obj.venueGrounding === 'object' ? (obj.venueGrounding as Record<string, unknown>) : {};
  const mb = obj.mirrorBall && typeof obj.mirrorBall === 'object' ? (obj.mirrorBall as Record<string, unknown>) : {};
  const px = obj.pixelFx && typeof obj.pixelFx === 'object' ? (obj.pixelFx as Record<string, unknown>) : {};
  const cf = obj.confetti && typeof obj.confetti === 'object' ? (obj.confetti as Record<string, unknown>) : {};

  return {
    scenery: normalizeConcertSceneryPreset(obj.scenery),
    gobo: {
      slot: clampInt(gobo.slot, CONCERT_OPTICS_BOUNDS.goboSlotMin, CONCERT_OPTICS_BOUNDS.goboSlotMax, DEFAULT_CONCERT_OPTICS.gobo.slot),
      focus: clampFinite(gobo.focus, CONCERT_OPTICS_BOUNDS.goboFocusMin, CONCERT_OPTICS_BOUNDS.goboFocusMax, DEFAULT_CONCERT_OPTICS.gobo.focus),
    },
    heightHaze: Boolean(obj.heightHaze),
    venueGrounding: {
      enabled: Boolean(vg.enabled),
      trimSheets: Boolean(vg.trimSheets),
    },
    mirrorBall: {
      enabled: Boolean(mb.enabled),
      rpm: clampFinite(mb.rpm, CONCERT_OPTICS_BOUNDS.mirrorBallRpmMin, CONCERT_OPTICS_BOUNDS.mirrorBallRpmMax, DEFAULT_CONCERT_OPTICS.mirrorBall.rpm),
    },
    balladPhones: Boolean(obj.balladPhones),
    pixelFx: {
      effect: typeof px.effect === 'string' && EFFECT_SET.has(px.effect) ? (px.effect as PixelFxEffect) : DEFAULT_CONCERT_OPTICS.pixelFx.effect,
      direction: typeof px.direction === 'string' && DIRECTION_SET.has(px.direction) ? (px.direction as PixelFxDirection) : DEFAULT_CONCERT_OPTICS.pixelFx.direction,
      speedHz: clampFinite(px.speedHz, CONCERT_OPTICS_BOUNDS.pixelSpeedHzMin, CONCERT_OPTICS_BOUNDS.pixelSpeedHzMax, DEFAULT_CONCERT_OPTICS.pixelFx.speedHz),
      width: clampFinite(px.width, CONCERT_OPTICS_BOUNDS.pixelWidthMin, CONCERT_OPTICS_BOUNDS.pixelWidthMax, DEFAULT_CONCERT_OPTICS.pixelFx.width),
      colorMode: typeof px.colorMode === 'string' && COLOR_MODE_SET.has(px.colorMode) ? (px.colorMode as PixelFxColorMode) : DEFAULT_CONCERT_OPTICS.pixelFx.colorMode,
      target: typeof px.target === 'string' && TARGET_SET.has(px.target) ? (px.target as PixelFxTarget) : DEFAULT_CONCERT_OPTICS.pixelFx.target,
    },
    confetti: {
      enabled: Boolean(cf.enabled),
    },
  };
}

export function concertOpticsEqual(a: Readonly<ConcertOptics> | undefined, b: Readonly<ConcertOptics> | undefined): boolean {
  const oa = a ?? DEFAULT_CONCERT_OPTICS;
  const ob = b ?? DEFAULT_CONCERT_OPTICS;
  return (
    oa.scenery === ob.scenery &&
    oa.gobo.slot === ob.gobo.slot &&
    oa.gobo.focus === ob.gobo.focus &&
    oa.heightHaze === ob.heightHaze &&
    oa.venueGrounding.enabled === ob.venueGrounding.enabled &&
    oa.venueGrounding.trimSheets === ob.venueGrounding.trimSheets &&
    oa.mirrorBall.enabled === ob.mirrorBall.enabled &&
    oa.mirrorBall.rpm === ob.mirrorBall.rpm &&
    oa.balladPhones === ob.balladPhones &&
    oa.pixelFx.effect === ob.pixelFx.effect &&
    oa.pixelFx.direction === ob.pixelFx.direction &&
    oa.pixelFx.speedHz === ob.pixelFx.speedHz &&
    oa.pixelFx.width === ob.pixelFx.width &&
    oa.pixelFx.colorMode === ob.pixelFx.colorMode &&
    oa.pixelFx.target === ob.pixelFx.target &&
    oa.confetti.enabled === ob.confetti.enabled
  );
}

export function isDefaultConcertOptics(optics: Readonly<ConcertOptics> | undefined): boolean {
  return optics === undefined || concertOpticsEqual(optics, DEFAULT_CONCERT_OPTICS);
}

/** Resolve effective complete optics from optional `ShowState.concertOptics`. */
export function resolveConcertOptics(optics: Readonly<ConcertOptics> | undefined): ConcertOptics {
  return optics ? normalizeConcertOptics(optics) : cloneConcertOptics(DEFAULT_CONCERT_OPTICS);
}
