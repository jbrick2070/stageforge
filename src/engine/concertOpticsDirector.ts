import * as THREE from 'three';
import type { RigConfig } from '../types/show';
import {
  cloneConcertOptics,
  concertOpticsEqual,
  DEFAULT_CONCERT_OPTICS,
  normalizeConcertOptics,
  toOpticalSceneryPresetId,
  type ConcertOptics,
  type ConcertOpticsPixelFx,
} from '../data/concertOptics';
import type { VerifiedFixtureProfile } from '../data/verifiedFixtureCatalog';
import type { BeamProfileQuery, MutableBeamProfileOutput, ResolvedBeamProfile } from './beamProfileResolver';
import type { CurtainBladeBatch } from './curtainBladeBatch';
import type { PixelFxEngine, PixelFxEvalInput, PixelFxEvalOutput } from './pixelFxEngine';
import type { GoboTextureHandle } from './goboAtlas';
import type { OpticalSceneryPresetId, OpticalScenerySystem } from './opticalScenerySystem';
import type { ArchTrimTexturePair, ContactShadowSystem } from './venueGrounding';
import type { BalladPhoneSystem, CrowdWristbandSystem } from './concertCrowdArchetypes';
import type { ConfettiSystem } from './confettiSystem';
import type { VenueReflectionSystem } from './venueReflectionSystem';
import type { MergedSurfaces } from './renderBatcher';
import type { ResolvedConfettiBurst } from '../data/showClock';
import { attachHeightHazeHook, createHeightHazeUniforms, detachHeightHazeHook } from './heightHaze';
import type { RenderTier } from './hardwareMaterials';
import type { SharedMaterials } from './geometryBuilders';

export interface OpticsMovingFixtureLike {
  readonly root: THREE.Object3D;
  readonly head: THREE.Object3D;
  readonly type: 'beam' | 'wash';
  readonly isFloor: boolean;
  readonly unitId: string;
  readonly lastWorldX: number;
  readonly lastWorldY: number;
  readonly lastWorldZ: number;
  readonly lastAimX: number;
  readonly lastAimY: number;
  readonly lastAimZ: number;
  readonly lensOffsetY: number;
  readonly lastPreviewR: number;
  readonly lastPreviewG: number;
  readonly lastPreviewB: number;
  readonly lastPreviewIntensity: number;
  readonly lastZoomScale: number;
  readonly optics: {
    readonly nearRadius: number;
    readonly farRadius: number;
    readonly length: number;
    readonly fluxRatio: number;
  };
  readonly frustum?: {
    readonly nearRadius: number;
    readonly slope: number;
  };
  readonly beamMat: THREE.ShaderMaterial;
}

export interface OpticsLaserUnitLike {
  readonly root: THREE.Object3D;
  readonly sheetMat: THREE.ShaderMaterial;
}

export interface OpticsCrowdAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw?: number;
  readonly scale?: number;
  readonly concertTemplate?: true;
  readonly legacyPhoneEligible?: true;
  readonly embeddedPhone?: true;
  readonly packedNonPhone?: true;
  readonly scaleY?: number;
  readonly pose?: 'standing' | 'seated';
  readonly phase?: number;
}

export interface ConcertOpticsHost {
  readonly scene: THREE.Scene;
  readonly renderer: THREE.WebGLRenderer;
  readonly fog: THREE.FogExp2;
  readonly renderTier: RenderTier;
  readonly mats: SharedMaterials;
  readonly isDisposed: () => boolean;
  readonly isContextLost?: () => boolean;
  readonly getCurrentRig: () => RigConfig | undefined;
  readonly getRoofY: () => number;
  readonly getCrowdBaseTransforms: () => readonly OpticsCrowdAnchor[];
  readonly isMainAppWebXrActive: () => boolean;
  readonly hasWebXrLease: () => boolean;
  readonly useLegacyContactLayout?: () => boolean;
  readonly getMovingFixtures: () => readonly OpticsMovingFixtureLike[];
  readonly rebuildRigBatcher: () => void;
  readonly rebuildBeamPools: () => void;
  readonly onPixelFxSystemsLoaded?: () => void;
  readonly getReflectionCaptureBaseExclusions: () => THREE.Object3D[];
  readonly getVenueRoot?: () => THREE.Object3D | undefined;
  /** True for the standalone headset show engine, where wristbands stay on in the headset. */
  readonly isXrShowEngine?: () => boolean;
  /** The merged walls and gear, so the headset show can light them without splitting them up. */
  readonly getMergedSurfaces?: () => MergedSurfaces | null;
}

export interface DetroitArmLiftCurve {
  readonly id: string;
  readonly base: number;
  readonly energyGain: number;
  readonly bassGain: number;
  readonly dropBoost: number;
  readonly waveBase: number;
  readonly waveEnergyGain: number;
}

const PIXEL_FX_OFF: Readonly<ConcertOpticsPixelFx> = Object.freeze({ ...DEFAULT_CONCERT_OPTICS.pixelFx, effect: 'off' });

export interface DetroitSectionEffects {
  readonly mirrorBall?: boolean;
  readonly phones?: boolean;
  readonly pixelFx?: boolean;
  /** Crowd wristband mode for the section (read by the wristband system from Sprint 101). */
  readonly wristbands?: 'role' | 'wave' | 'stars';
  /** Live DJ close-ups on the side screens. */
  readonly sideCameras?: boolean;
}

// Sprint 102: signature moments. Each combination is frozen and shared by the act tables below.
const SFX_NOTHING: Readonly<DetroitSectionEffects> = Object.freeze({});
const SFX_X: Readonly<DetroitSectionEffects> = Object.freeze({ pixelFx: true });
const SFX_XW: Readonly<DetroitSectionEffects> = Object.freeze({ pixelFx: true, wristbands: 'role' as const });
const SFX_XC: Readonly<DetroitSectionEffects> = Object.freeze({ pixelFx: true, sideCameras: true });
const SFX_XWC: Readonly<DetroitSectionEffects> = Object.freeze({ pixelFx: true, wristbands: 'role' as const, sideCameras: true });
const SFX_V: Readonly<DetroitSectionEffects> = Object.freeze({ wristbands: 'wave' as const });
const SFX_M: Readonly<DetroitSectionEffects> = Object.freeze({ mirrorBall: true });
const SFX_MXW: Readonly<DetroitSectionEffects> = Object.freeze({ mirrorBall: true, pixelFx: true, wristbands: 'role' as const });
const SFX_P: Readonly<DetroitSectionEffects> = Object.freeze({ phones: true });
// The phones alone are a dozen dots from the back of an arena, so the wristbands join in as a steady sea of small lights.
const SFX_PS: Readonly<DetroitSectionEffects> = Object.freeze({ phones: true, wristbands: 'stars' as const });
const SFX_PXWC: Readonly<DetroitSectionEffects> = Object.freeze({ phones: true, pixelFx: true, wristbands: 'role' as const, sideCameras: true });

/** Wristband mix by section role (starting values). Order: wave, wash, sparkle, base. */
export const WRISTBAND_ROLE_MIX: Readonly<Record<string, readonly [number, number, number, number]>> = Object.freeze({
  intro: Object.freeze([0, 0, 0.35, 0.05] as const),
  groove: Object.freeze([0, 0.45, 0.2, 0.1] as const),
  build: Object.freeze([0.45, 0.35, 0.15, 0.12] as const),
  rebuild: Object.freeze([0.45, 0.35, 0.15, 0.12] as const),
  drop: Object.freeze([0.85, 0.55, 0.45, 0.18] as const),
  finale: Object.freeze([0.85, 0.55, 0.45, 0.18] as const),
  breakdown: Object.freeze([0, 0, 0.55, 0.04] as const),
  outro: Object.freeze([0, 0.25, 0.1, 0.06] as const),
});

export interface DetroitActOpticsProgram {
  readonly actId: string;
  readonly gobo: { readonly slot: number; readonly focus: number };
  readonly mirrorBall: boolean;
  readonly mirrorBallRpm: number;
  readonly balladPhones: boolean;
  readonly wristbands: boolean;
  readonly pixelFx: Readonly<ConcertOpticsPixelFx>;
  readonly confetti: boolean;
  readonly confettiSectionRoles: readonly string[];
  readonly armLiftCurve: DetroitArmLiftCurve;
  /** Keyed by section label. A listed section switches off every effect it does not name. */
  readonly sectionEffects?: Readonly<Record<string, DetroitSectionEffects>>;
}

/**
 * Runtime-only seven-act Detroit touring optics programs (Sprint B5).
 * Never written into `ShowState.concertOptics`, undo history, or saved local-design state.
 */
export const DETROIT_ACT_PROGRAMS: Readonly<Record<string, DetroitActOpticsProgram>> = Object.freeze({
  'detroit-act-1': Object.freeze({
    actId: 'detroit-act-1',
    gobo: Object.freeze({ slot: 1, focus: 0.35 }),
    mirrorBall: true,
    mirrorBallRpm: 1.2,
    balladPhones: true,
    wristbands: true,
    sectionEffects: Object.freeze({
      'Arp Overture': {}, 'First Pulse': {}, 'Moving Patterns': {}, Marquee: {}, 'Horizon Swell': {}, 'Held Breath': {},
      'Mirror Ball': { mirrorBall: true },
      'Phone Stars': { phones: true }, Breath: { phones: true }, 'Fade to Dark': { phones: true },
      Sparkle: { pixelFx: true }, 'Layer Up': { pixelFx: true }, 'Second Wave': { pixelFx: true, wristbands: 'role' as const },
      'Soaring Lead': { mirrorBall: true, pixelFx: true, wristbands: 'role' as const },
      'Curtain Rise': { mirrorBall: true, phones: true, pixelFx: true, wristbands: 'role' as const },
    }),
    pixelFx: Object.freeze({
      effect: 'sparkle' as const,
      direction: 'radial' as const,
      speedHz: 0.65,
      width: 0.35,
      colorMode: 'accent' as const,
      target: 'auras' as const,
    }),
    confetti: false,
    confettiSectionRoles: Object.freeze([]),
    armLiftCurve: Object.freeze({
      id: 'theatre-sway',
      base: 0.14,
      energyGain: 0.32,
      bassGain: 0.14,
      dropBoost: 0.18,
      waveBase: 0.28,
      waveEnergyGain: 0.42,
    }),
  }),
  'detroit-act-2': Object.freeze({
    actId: 'detroit-act-2',
    gobo: Object.freeze({ slot: 4, focus: 0.15 }),
    mirrorBall: false,
    mirrorBallRpm: 1.5,
    balladPhones: false,
    wristbands: true,
    sectionEffects: Object.freeze({
      'Steel Floor': SFX_NOTHING, 'Sub Pocket': SFX_NOTHING, 'Laser Tunnel': SFX_NOTHING, 'Reset Pull': SFX_NOTHING, 'Flash Cut': SFX_NOTHING, Blackout: SFX_NOTHING,
      'Pressure Rise': SFX_XW, 'Warehouse Drop': SFX_XW, 'Machine Pulse': SFX_XW, 'Second Impact': SFX_XW, 'Concrete Drive': SFX_XW, 'Final Climb': SFX_XW, 'Detroit Peak': SFX_XW,
    }),
    pixelFx: Object.freeze({
      effect: 'chase' as const,
      direction: 'forward' as const,
      speedHz: 1.5,
      width: 0.25,
      colorMode: 'accent' as const,
      target: 'jdc' as const,
    }),
    confetti: false,
    confettiSectionRoles: Object.freeze([]),
    armLiftCurve: Object.freeze({
      id: 'warehouse-pump',
      base: 0.24,
      energyGain: 0.48,
      bassGain: 0.34,
      dropBoost: 0.28,
      waveBase: 0.42,
      waveEnergyGain: 0.56,
    }),
  }),
  'detroit-act-3': Object.freeze({
    actId: 'detroit-act-3',
    gobo: Object.freeze({ slot: 2, focus: 0.20 }),
    mirrorBall: true,
    mirrorBallRpm: 1.8,
    balladPhones: false,
    wristbands: true,
    sectionEffects: Object.freeze({
      'Count-In': SFX_NOTHING, 'Guitar Break': SFX_NOTHING,
      'Mall Floor': SFX_X,
      'Neon Chorus': SFX_XW, 'Second Chorus': SFX_XW, 'Crowd Climb': SFX_XW,
      'Bridge Lift': SFX_M,
      'Club Rush': SFX_MXW, 'Last Call': SFX_MXW,
    }),
    pixelFx: Object.freeze({
      effect: 'center-out' as const,
      direction: 'radial' as const,
      speedHz: 1.35,
      width: 0.32,
      colorMode: 'rainbow' as const,
      target: 'hex' as const,
    }),
    confetti: false,
    confettiSectionRoles: Object.freeze([]),
    armLiftCurve: Object.freeze({
      id: 'club-bounce',
      base: 0.28,
      energyGain: 0.46,
      bassGain: 0.26,
      dropBoost: 0.24,
      waveBase: 0.48,
      waveEnergyGain: 0.50,
    }),
  }),
  'detroit-act-4': Object.freeze({
    actId: 'detroit-act-4',
    gobo: Object.freeze({ slot: 7, focus: 0.20 }),
    mirrorBall: false,
    mirrorBallRpm: 1.5,
    balladPhones: false,
    wristbands: true,
    sectionEffects: Object.freeze({
      'Signal Open': SFX_NOTHING, Starlight: SFX_NOTHING, 'Midnight Laser': SFX_NOTHING,
      'Chasing Light': SFX_X, 'Real Time': SFX_X, 'Final Lift': SFX_X,
      'First Horizon': SFX_XW, Videoland: SFX_XW, 'Tower Peak': SFX_XWC, Afterglow: SFX_XWC, 'Signal Climax': SFX_XWC,
    }),
    pixelFx: Object.freeze({
      effect: 'audio-meter' as const,
      direction: 'bounce' as const,
      speedHz: 1.6,
      width: 0.28,
      colorMode: 'accent' as const,
      target: 'pixel-bars' as const,
    }),
    confetti: false,
    confettiSectionRoles: Object.freeze([]),
    armLiftCurve: Object.freeze({
      id: 'tower-anthem',
      base: 0.22,
      energyGain: 0.52,
      bassGain: 0.30,
      dropBoost: 0.26,
      waveBase: 0.40,
      waveEnergyGain: 0.58,
    }),
  }),
  'detroit-act-5': Object.freeze({
    actId: 'detroit-act-5',
    gobo: Object.freeze({ slot: 5, focus: 0.25 }),
    mirrorBall: false,
    mirrorBallRpm: 1.5,
    balladPhones: false,
    wristbands: true,
    sectionEffects: Object.freeze({
      'Arp Ignition': SFX_NOTHING, 'Skyline Breath': SFX_NOTHING, 'Dark Horizon': SFX_NOTHING, 'Night Air': SFX_NOTHING,
      'Hart Plaza': SFX_X, 'Second Surge': SFX_X, 'Festival Climb': SFX_X, 'Final Lift': SFX_X, 'Mainstage Drive': SFX_XC,
      'Laser Sweep': SFX_V,
      'Movement Peak': SFX_XWC, Overdrive: SFX_XWC, 'Mega Climax': SFX_XWC,
    }),
    pixelFx: Object.freeze({
      effect: 'wave' as const,
      direction: 'forward' as const,
      speedHz: 1.4,
      width: 0.38,
      colorMode: 'fixture' as const,
      target: 'all' as const,
    }),
    confetti: false,
    confettiSectionRoles: Object.freeze([]),
    armLiftCurve: Object.freeze({
      id: 'festival-surge',
      base: 0.30,
      energyGain: 0.50,
      bassGain: 0.32,
      dropBoost: 0.30,
      waveBase: 0.50,
      waveEnergyGain: 0.50,
    }),
  }),
  'detroit-act-6': Object.freeze({
    actId: 'detroit-act-6',
    gobo: Object.freeze({ slot: 8, focus: 0.40 }),
    mirrorBall: false,
    mirrorBallRpm: 1.5,
    balladPhones: true,
    wristbands: true,
    sectionEffects: Object.freeze({
      'Solo Beam': SFX_NOTHING, 'Final Breath': SFX_NOTHING,
      'Smoky Brass': SFX_X, 'Slow Burn': SFX_X, 'Velvet Pocket': SFX_X,
      'Midnight Blues': SFX_PS, 'Warm Resolve': SFX_PS,
      'Deep Ride': SFX_XW, 'Hits the Floor': SFX_XWC, 'Arena Groove': SFX_XWC, 'Soul Surge': SFX_XWC,
      'Arena Finale': SFX_PXWC,
    }),
    pixelFx: Object.freeze({
      effect: 'wave' as const,
      direction: 'bounce' as const,
      speedHz: 0.45,
      width: 0.55,
      colorMode: 'fixture' as const,
      target: 'auras' as const,
    }),
    confetti: false,
    confettiSectionRoles: Object.freeze([]),
    armLiftCurve: Object.freeze({
      id: 'ballad-sway',
      base: 0.16,
      energyGain: 0.26,
      bassGain: 0.12,
      dropBoost: 0.12,
      waveBase: 0.34,
      waveEnergyGain: 0.34,
    }),
  }),
  'detroit-act-7': Object.freeze({
    actId: 'detroit-act-7',
    gobo: Object.freeze({ slot: 12, focus: 0.20 }),
    mirrorBall: false,
    mirrorBallRpm: 1.5,
    balladPhones: true,
    wristbands: true,
    sectionEffects: Object.freeze({
      'Dub Laser Solo': SFX_NOTHING,
      'Echo Climb': SFX_X,
      'Encore Rise': SFX_XW, 'Final Ascent': SFX_XW, 'The Trail': SFX_XWC, 'Cathedral Wave': SFX_XWC, 'Encore Surge': SFX_XWC,
      'Operatic Veil': SFX_P, 'Dub Space': SFX_P, 'Curtain Call': SFX_P,
      'Grand Encore': SFX_PXWC,
    }),
    pixelFx: Object.freeze({
      effect: 'rainbow' as const,
      direction: 'radial' as const,
      speedHz: 1.75,
      width: 0.35,
      colorMode: 'rainbow' as const,
      target: 'all' as const,
    }),
    confetti: true,
    confettiSectionRoles: Object.freeze(['drop', 'finale']),
    armLiftCurve: Object.freeze({
      id: 'encore-climax',
      base: 0.36,
      energyGain: 0.48,
      bassGain: 0.30,
      dropBoost: 0.34,
      waveBase: 0.56,
      waveEnergyGain: 0.44,
    }),
  }),
});

export interface DetroitOpticsSummary {
  goboSlot: number;
  scenery: OpticalSceneryPresetId;
  mirrorBall: boolean;
  mirrorBallRpm?: number;
  heightHaze: boolean;
  venueGrounding: boolean;
  balladPhones: boolean;
  pixelFx: ConcertOpticsPixelFx;
  confetti: boolean;
  armLiftCurveId: string | null;
}

export interface OpticalSceneryFrameInput {
  timeSec: number;
  ledMode: number;
  ledBrightness: number;
  ledSpeed: number;
  ledPhaseOffset: number;
  primaryColor: THREE.Color;
  accentColor: THREE.Color;
  bass: number;
  mid: number;
  high: number;
  beatPulse: number;
  previewMaster: number;
  blackout: boolean;
  backdropGain?: number;
  beams: readonly OpticsMovingFixtureLike[];
  lasers: readonly OpticsLaserUnitLike[];
  customMediaSource: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | null;
}

export interface EnvironmentEmittersFrameInput {
  dt: number;
  timeSec: number;
  effHaze: number;
  previewMaster: number;
  blackout: boolean;
  beams: readonly OpticsMovingFixtureLike[];
  stagePower?: number;
  primaryR?: number;
  primaryG?: number;
  primaryB?: number;
  accentR?: number;
  accentG?: number;
  accentB?: number;
  ambientGain?: number;
  reducedMotion?: boolean;
  /** Music position in beats; the wristbands fall back to `timeSec * 2`. */
  beat?: number;
}

/**
 * Owns concert optics subsystems (gobos, verified fixture catalog preload, optical scenery,
 * venue grounding, height haze, ballad phones, mirror ball + reflections) behind a narrow
 * host seam extracted cleanly from StageEngine.
 */
export type XrBudgetFallbackFeature =
  | 'wristbands'
  | 'legacyBalladPhones'
  | 'mirrorSparkleFan'
  | 'mirrorBall'
  | 'glare'
  | 'confetti'
  | 'curtainBlades';

/**
 * Fixed 7-step XR budget withdrawal order (Sol Delta 17 / fallback ladder):
 * 1. Crowd wristbands (small, so they go first and come back last)
 * 2. Separate legacy ballad-phone batch
 * 3. Mirror sparkle fan
 * 4. Mirror sphere and room dots
 * 5. Glare
 * 6. Confetti
 * 7. Curtain blades
 */
export const XR_BUDGET_FALLBACK_ORDER: readonly XrBudgetFallbackFeature[] = [
  'wristbands',
  'legacyBalladPhones',
  'mirrorSparkleFan',
  'mirrorBall',
  'glare',
  'confetti',
  'curtainBlades',
];

export const XR_BUDGET_OVERLOAD_HYSTERESIS = 3;
export const XR_BUDGET_SETTLE_FRAMES = 2;
export const XR_BUDGET_RECOVERY_FRAMES = 600;
export const XR_BUDGET_RECOVERY_THRESHOLD = 0.80;
export const XR_BUDGET_RECOVERY_COOLDOWN_FRAMES = 1800;
export const XR_BUDGET_ANTI_OSCILLATION_WINDOW_FRAMES = 300;

const XR_FEATURE_RESTORE_ESTIMATES: Readonly<Record<XrBudgetFallbackFeature, { calls: number; triangles: number }>> = {
  wristbands: { calls: 1, triangles: 1400 },
  legacyBalladPhones: { calls: 1, triangles: 1500 },
  mirrorSparkleFan: { calls: 1, triangles: 2000 },
  mirrorBall: { calls: 2, triangles: 2500 },
  glare: { calls: 1, triangles: 400 },
  confetti: { calls: 1, triangles: 4000 },
  curtainBlades: { calls: 2, triangles: 800 },
};

export function isXrBudgetFeatureAllowed(
  fallbackStep: number,
  feature: XrBudgetFallbackFeature,
): boolean {
  const idx = XR_BUDGET_FALLBACK_ORDER.indexOf(feature);
  if (idx < 0) return true;
  return fallbackStep <= idx;
}

export class ConcertOpticsDirector {
  private readonly host: ConcertOpticsHost;

  private goboTextures: GoboTextureHandle | null = null;
  private goboAtlasModule: typeof import('./goboAtlas') | null = null;
  private verifiedCatalogModule: typeof import('../data/verifiedFixtureCatalog') | null = null;
  private beamProfileModule: typeof import('./beamProfileResolver') | null = null;
  private goboEnabled = false;
  private defaultGoboSlot = 0;
  private defaultGoboFocusLod = 0.25;

  private opticalSceneryModule: typeof import('./opticalScenerySystem') | null = null;
  private opticalScenery: OpticalScenerySystem | null = null;
  private opticalSceneryPreset: OpticalSceneryPresetId = 'none';
  private detroitOpticsGen = 0;

  public readonly beamScrimCenter = new THREE.Vector3(0, 0, 0);
  public readonly beamScrimNormalT = new THREE.Vector4(0, 0, 1, 0);
  public readonly beamScrimRightHW = new THREE.Vector4(1, 0, 0, 0);
  public readonly beamScrimUpHH = new THREE.Vector4(0, 1, 0, 0);

  private readonly sceneryBeamScratch = Array.from({ length: 4 }, () => ({
    origin: new THREE.Vector3(),
    axis: new THREE.Vector3(0, -1, 0),
    basisX: new THREE.Vector3(1, 0, 0),
    basisY: new THREE.Vector3(0, 0, 1),
    r: 0, g: 0, b: 0, intensity: 0, lensRadius: 0.08, slope: 0.1, goboSlot: 0, goboRotRad: 0,
  }));
  private readonly sceneryLaserScratch = Array.from({ length: 2 }, () => ({
    origin: new THREE.Vector3(),
    normal: new THREE.Vector3(0, 1, 0),
    r: 0, g: 0, b: 0, intensity: 0,
  }));

  private venueGroundingModule: typeof import('./venueGrounding') | null = null;
  private contactShadows: ContactShadowSystem | null = null;
  private archTrimPair: ArchTrimTexturePair | null = null;
  private authoredVenueGroundingEnabled = false;
  private desktopPresetContactGrounding = false;
  private venueTrimSheetsEnabled = false;

  private readonly heightHazeUniforms = createHeightHazeUniforms();
  private heightHazeEnabled = false;

  private crowdArchetypesModule: typeof import('./concertCrowdArchetypes') | null;
  private balladPhones: BalladPhoneSystem | null = null;
  private balladPhonesEnabled = false;
  private wristbands: CrowdWristbandSystem | null = null;
  private wristbandsEnabled = false;
  private wbLoading = false;
  private wristbandGen = 0;
  private lastArmLift = 0;
  private readonly concertPhoneGlowUniform = { value: 0 };
  private phoneOwnerMode: 'none' | 'embedded' | 'legacy' | 'hybrid' = 'none';
  private embeddedPhoneCount = 0;
  private phoneReconcileGen = 0;

  private reflectionModule: typeof import('./venueReflectionSystem') | null = null;
  private reflectionSystem: VenueReflectionSystem | null = null;
  private mirrorBallEnabled = false;
  private mirrorBallRpm = 1.5;
  private mirrorBallSparkleFan = false;
  private mirrorBallStaticProbe = false;

  private activePixelFx: ConcertOpticsPixelFx = cloneConcertOptics(DEFAULT_CONCERT_OPTICS).pixelFx;
  private confettiEnabled = false;
  private lastAuthoredOptics: ConcertOptics = cloneConcertOptics(DEFAULT_CONCERT_OPTICS);
  private lastAuthoredRef: Readonly<ConcertOptics> | undefined = undefined;
  private forceAuthoredReapply = false;
  private activeDetroitActId: string | null = null;
  private applyGen = 0;
  private xrBudgetFallbackStep = 0;
  private xrBudgetOverloadStreak = 0;
  private xrBudgetSettleCooldown = 0;
  private xrBudgetVisibleFrames = 0;
  private xrBudgetRecoveryStreak = 0;
  private xrBudgetLastStepUpFrame = -XR_BUDGET_RECOVERY_COOLDOWN_FRAMES;
  private xrBudgetLastStepUpTarget: XrBudgetFallbackFeature | 'confettiScale' | null = null;
  private readonly xrBudgetLatchedDownFeatures = new Set<XrBudgetFallbackFeature>();
  private xrConfettiCapacityScale = 1.0;
  private xrConfettiLatchedMaxScale = 1.0;
  private xrConfettiTriangleDisabled = false;

  private pixelFxModule: typeof import('./pixelFxEngine') | null = null;
  private pixelFxEngine: PixelFxEngine | null = null;
  private pixelFxOut: PixelFxEvalOutput | null = null;
  private pixelFxAnyLimited = false;
  private curtainBladeModule: typeof import('./curtainBladeBatch') | null = null;
  private curtainBladeBatch: CurtainBladeBatch | null = null;

  private confettiModule: typeof import('./confettiSystem') | null = null;
  private confettiSystem: ConfettiSystem | null = null;
  private confettiGen = 0;
  private lastFrameTimeSec = 0;
  private liveConfettiStartSec: number | null = null;
  private liveConfettiNeedsStart = false;
  private detroitConfettiSectionAge: number | null = null;
  private ownStageSectionAge: number | null = null;
  private sectionEffects: DetroitSectionEffects | null = null;
  private timelineConfettiBurst: { active: boolean; ageSeconds: number; capturedAtTimeSec: number; running: boolean } | null = null;
  private readonly confettiFrameScratch = {
    ageSeconds: -1,
    enabled: false,
    blackout: true,
    allowedInCurrentXrMode: true,
    stagePower: 0,
    primaryR: 1,
    primaryG: 1,
    primaryB: 1,
    accentR: 1,
    accentG: 1,
    accentB: 1,
    ambientGain: 0,
    activeTier: 'high' as 'high' | 'low' | 'xr',
    maxInstances: undefined as number | undefined,
  };

  private readonly mirrorBallCenter = new THREE.Vector3();
  private readonly mirrorBeamPool = Array.from({ length: 64 }, () => ({
    id: '',
    originX: 0, originY: 0, originZ: 0,
    axisX: 0, axisY: -1, axisZ: 0,
    lensRadius: 0.08, slope: 0.1, beamAngleDeg: 8, intensity: 0, r: 1, g: 1, b: 1,
  }));
  private readonly mirrorBeamView: Array<{
    id: string;
    originX: number; originY: number; originZ: number;
    axisX: number; axisY: number; axisZ: number;
    lensRadius: number; slope: number; beamAngleDeg: number; intensity: number; r: number; g: number; b: number;
  }> = [];

  constructor(host: ConcertOpticsHost, crowdModule: typeof import('./concertCrowdArchetypes') | null = null) {
    this.crowdArchetypesModule = crowdModule;
    this.host = host;
  }

  public isGoboActive(): boolean {
    return this.goboEnabled && Boolean(this.goboTextures);
  }

  public getGoboTextures(): GoboTextureHandle | null {
    return this.goboEnabled ? this.goboTextures : null;
  }

  public getDefaultGoboSlot(): number {
    return this.defaultGoboSlot;
  }

  public getDefaultGoboFocusLod(): number {
    return this.defaultGoboFocusLod;
  }

  public isMirrorBallEnabled(): boolean {
    return this.mirrorBallEnabled;
  }

  public isHeightHazeEnabled(): boolean {
    return this.heightHazeEnabled;
  }

  public getActivePixelFx(): Readonly<ConcertOpticsPixelFx> {
    if (this.sectionEffects && !this.sectionEffects.pixelFx) return PIXEL_FX_OFF;
    return this.activePixelFx;
  }

  public isConfettiEnabled(): boolean {
    return this.confettiEnabled;
  }

  public isDetroitActActive(): boolean {
    return this.activeDetroitActId !== null;
  }

  public getXrBudgetFallbackStep(): number {
    return this.xrBudgetFallbackStep;
  }

  private isFeatureAllowedInXr(feature: XrBudgetFallbackFeature): boolean {
    if (feature === 'mirrorSparkleFan') return false;
    return isXrBudgetFeatureAllowed(this.xrBudgetFallbackStep, feature)
      && !this.xrBudgetLatchedDownFeatures.has(feature);
  }

  public isGlareAllowedInCurrentMode(): boolean {
    const inXr = this.host.hasWebXrLease() || this.host.renderer.xr.isPresenting;
    return !inXr || this.isFeatureAllowedInXr('glare');
  }

  public isCurtainBladesAllowedInCurrentMode(): boolean {
    const inXr = this.host.hasWebXrLease() || this.host.renderer.xr.isPresenting;
    return !inXr || this.isFeatureAllowedInXr('curtainBlades');
  }

  public getXrConfettiCapacityScale(): number {
    return this.xrConfettiTriangleDisabled ? 0 : this.xrConfettiCapacityScale;
  }

  public getXrBudgetRecoveryDiagnostics(): {
    fallbackStep: number;
    visibleFrames: number;
    recoveryStreak: number;
    lastStepUpFrame: number;
    latchedDownFeatures: XrBudgetFallbackFeature[];
    confettiCapacityScale: number;
    confettiLatchedMaxScale: number;
    confettiTriangleDisabled: boolean;
  } {
    return {
      fallbackStep: this.xrBudgetFallbackStep,
      visibleFrames: this.xrBudgetVisibleFrames,
      recoveryStreak: this.xrBudgetRecoveryStreak,
      lastStepUpFrame: this.xrBudgetLastStepUpFrame,
      latchedDownFeatures: Array.from(this.xrBudgetLatchedDownFeatures),
      confettiCapacityScale: this.xrConfettiCapacityScale,
      confettiLatchedMaxScale: this.xrConfettiLatchedMaxScale,
      confettiTriangleDisabled: this.xrConfettiTriangleDisabled,
    };
  }

  private resetXrBudgetLadder(): void {
    this.xrBudgetFallbackStep = 0;
    this.xrBudgetOverloadStreak = 0;
    this.xrBudgetSettleCooldown = 0;
    this.xrBudgetVisibleFrames = 0;
    this.xrBudgetRecoveryStreak = 0;
    this.xrBudgetLastStepUpFrame = -XR_BUDGET_RECOVERY_COOLDOWN_FRAMES;
    this.xrBudgetLastStepUpTarget = null;
    this.xrBudgetLatchedDownFeatures.clear();
    this.xrConfettiCapacityScale = 1.0;
    this.xrConfettiLatchedMaxScale = 1.0;
    this.xrConfettiTriangleDisabled = false;
  }

  private maybeLatchOscillatingStepUp(): void {
    if (
      this.xrBudgetLastStepUpTarget !== null &&
      this.xrBudgetVisibleFrames - this.xrBudgetLastStepUpFrame <= XR_BUDGET_ANTI_OSCILLATION_WINDOW_FRAMES
    ) {
      if (this.xrBudgetLastStepUpTarget === 'confettiScale') {
        const clampedMax = this.xrConfettiTriangleDisabled
          ? 0
          : this.xrConfettiCapacityScale;
        this.xrConfettiLatchedMaxScale = Math.min(this.xrConfettiLatchedMaxScale, clampedMax);
      } else {
        this.xrBudgetLatchedDownFeatures.add(this.xrBudgetLastStepUpTarget);
      }
      this.xrBudgetLastStepUpTarget = null;
    }
  }

  private tryStepUpXrBudget(calls: number, triangles: number, maxCalls: number, maxTriangles: number): boolean {
    // 1. Restore confetti capacity one step at a time (0 -> 0.25 -> 0.5 -> 1.0) if below latched max.
    if (
      this.isFeatureAllowedInXr('confetti') &&
      (this.xrConfettiTriangleDisabled || this.xrConfettiCapacityScale < this.xrConfettiLatchedMaxScale)
    ) {
      const nextScale = this.xrConfettiTriangleDisabled
        ? 0.25
        : Math.min(1.0, this.xrConfettiCapacityScale * 2);
      if (nextScale <= this.xrConfettiLatchedMaxScale) {
        const est = XR_FEATURE_RESTORE_ESTIMATES.confetti;
        if (calls + est.calls <= maxCalls * 0.90 && triangles + est.triangles <= maxTriangles * 0.90) {
          this.xrConfettiTriangleDisabled = false;
          this.xrConfettiCapacityScale = nextScale;
          this.xrBudgetLastStepUpFrame = this.xrBudgetVisibleFrames;
          this.xrBudgetLastStepUpTarget = 'confettiScale';
          this.xrBudgetRecoveryStreak = 0;
          this.xrBudgetSettleCooldown = XR_BUDGET_SETTLE_FRAMES;
          return true;
        }
      }
    }

    // 2. Step up ONE feature in reverse withdrawal order, skipping prohibited XR sparkle fan and latched-down features.
    if (this.xrBudgetFallbackStep <= 0) return false;
    let candidateStep = this.xrBudgetFallbackStep;
    while (candidateStep > 0) {
      const feature = XR_BUDGET_FALLBACK_ORDER[candidateStep - 1];
      if (feature === 'mirrorSparkleFan' || this.xrBudgetLatchedDownFeatures.has(feature)) {
        candidateStep--;
        continue;
      }
      const est = XR_FEATURE_RESTORE_ESTIMATES[feature];
      if (calls + est.calls <= maxCalls * 0.90 && triangles + est.triangles <= maxTriangles * 0.90) {
        this.xrBudgetFallbackStep = candidateStep - 1;
        this.xrBudgetLastStepUpFrame = this.xrBudgetVisibleFrames;
        this.xrBudgetLastStepUpTarget = feature;
        this.xrBudgetRecoveryStreak = 0;
        this.xrBudgetSettleCooldown = XR_BUDGET_SETTLE_FRAMES;
        return true;
      }
      return false;
    }
    return false;
  }

  /**
   * Record measured per-frame XR draw/triangle counts with hysteresis (`XR_BUDGET_OVERLOAD_HYSTERESIS`
   * consecutive over-budget frames), settling cooldown (`XR_BUDGET_SETTLE_FRAMES`), and Wave C5
   * hysteretic step-up (`600` visible frames `<= 80%`, `1,800`-frame cooldown, `300`-frame
   * anti-oscillation session latch). Ignores hidden/blurred frames (`visible === false`).
   */
  public recordXrBudgetFrame(
    calls: number,
    triangles: number,
    maxCalls: number,
    maxTriangles: number,
    visible = true,
  ): number {
    if (!visible) return this.xrBudgetFallbackStep;
    this.xrBudgetVisibleFrames++;
    if (this.xrBudgetSettleCooldown > 0) {
      this.xrBudgetSettleCooldown--;
      this.xrBudgetOverloadStreak = 0;
      this.xrBudgetRecoveryStreak = 0;
      return this.xrBudgetFallbackStep;
    }
    const drawOver = calls > maxCalls;
    const triOver = triangles > maxTriangles;
    const confettiActive =
      (this.confettiEnabled || Boolean(this.timelineConfettiBurst?.active)) &&
      this.isFeatureAllowedInXr('confetti') &&
      !this.xrConfettiTriangleDisabled;

    if (drawOver || triOver) {
      this.xrBudgetRecoveryStreak = 0;
      this.xrBudgetOverloadStreak++;
      if (this.xrBudgetOverloadStreak >= XR_BUDGET_OVERLOAD_HYSTERESIS) {
        this.xrBudgetOverloadStreak = 0;
        this.xrBudgetSettleCooldown = XR_BUDGET_SETTLE_FRAMES;
        if (!drawOver && confettiActive && this.xrConfettiCapacityScale > 0.25) {
          this.xrConfettiCapacityScale = Math.max(0.25, this.xrConfettiCapacityScale * 0.5);
        } else if (!drawOver && confettiActive && triangles > maxTriangles + 20_000) {
          this.xrConfettiTriangleDisabled = true;
        } else {
          this.maybeLatchOscillatingStepUp();
          return this.escalateXrBudgetFallback();
        }
        this.maybeLatchOscillatingStepUp();
      }
    } else {
      this.xrBudgetOverloadStreak = 0;
      const underRecoveryCap =
        calls <= maxCalls * XR_BUDGET_RECOVERY_THRESHOLD &&
        triangles <= maxTriangles * XR_BUDGET_RECOVERY_THRESHOLD;
      const canRecoverSomething =
        this.xrBudgetFallbackStep > 0 ||
        this.xrConfettiTriangleDisabled ||
        this.xrConfettiCapacityScale < this.xrConfettiLatchedMaxScale;
      if (underRecoveryCap && canRecoverSomething) {
        this.xrBudgetRecoveryStreak++;
        const cooldownElapsed =
          this.xrBudgetVisibleFrames - this.xrBudgetLastStepUpFrame >= XR_BUDGET_RECOVERY_COOLDOWN_FRAMES;
        if (this.xrBudgetRecoveryStreak >= XR_BUDGET_RECOVERY_FRAMES && cooldownElapsed) {
          this.tryStepUpXrBudget(calls, triangles, maxCalls, maxTriangles);
        }
      } else {
        this.xrBudgetRecoveryStreak = 0;
      }
    }
    return this.xrBudgetFallbackStep;
  }

  /**
   * Escalate one step along the fixed 7-step XR budget fallback ladder when a rendered XR frame
   * sustains overload. Skips inactive features (including mirror sparkle fan in XR, which is
   * already suppressed at step 0) so each escalation sheds a real draw/triangle contributor.
   */
  public escalateXrBudgetFallback(): number {
    const inXr = this.host.hasWebXrLease() || this.host.renderer.xr.isPresenting;
    while (this.xrBudgetFallbackStep < XR_BUDGET_FALLBACK_ORDER.length) {
      const feature = XR_BUDGET_FALLBACK_ORDER[this.xrBudgetFallbackStep];
      this.xrBudgetFallbackStep++;
      if (this.xrBudgetLatchedDownFeatures.has(feature)) continue;
      const featureWasActive =
        (feature === 'wristbands' && this.wristbands?.mesh.visible === true) ||
        (feature === 'legacyBalladPhones' && this.balladPhonesEnabled && (this.phoneOwnerMode === 'legacy' || this.phoneOwnerMode === 'hybrid')) ||
        (feature === 'mirrorSparkleFan' && !inXr && this.mirrorBallEnabled && this.mirrorBallSparkleFan) ||
        (feature === 'mirrorBall' && this.mirrorBallEnabled) ||
        feature === 'glare' ||
        (feature === 'confetti' && !this.xrConfettiTriangleDisabled &&
          (this.confettiEnabled || Boolean(this.timelineConfettiBurst?.active))) ||
        (feature === 'curtainBlades' && this.curtainBladeBatch !== null);
      if (featureWasActive) break;
    }
    return this.xrBudgetFallbackStep;
  }

  /**
   * Explicit WebXR lease-entry policy: immediately release any desktop 128x128 static reflection
   * probe BEFORE the first XR frame (including during a pending lease) and reset the fallback ladder.
   */
  public onWebXrEnter(): void {
    this.resetXrBudgetLadder();
    this.reflectionSystem?.releaseStaticProbe();
    if (this.reflectionSystem && this.mirrorBallEnabled && !this.host.isDisposed() && !this.host.isContextLost?.()) {
      this.configureMirrorBallForCurrentRig();
    }
    this.refreshContactShadows();
  }

  /**
   * Explicit WebXR exit policy: reset the fallback ladder and cleanly restore the desktop static
   * reflection probe if mirror ball + static probe were active, without leaking geometries or textures.
   */
  public onWebXrExit(): void {
    this.resetXrBudgetLadder();
    // An act that started inside the headset never created its wristbands.
    if (this.wristbandsEnabled && !this.host.isDisposed()) void this.setWristbandsEnabled(true);
    if (!this.host.isDisposed() && !this.host.hasWebXrLease()) {
      if (this.contactShadows) this.refreshContactShadows();
      else if (this.isEffectiveVenueGroundingEnabled()) void this.syncVenueGrounding();
    }
    if (
      !this.mirrorBallEnabled ||
      this.host.isDisposed() ||
      this.host.isContextLost?.() ||
      this.host.hasWebXrLease() ||
      this.host.renderer.xr.isPresenting
    ) {
      return;
    }
    if (this.reflectionSystem) {
      // Always set it up again: a stage rebuilt inside the headset only lights the deck and steel.
      this.configureMirrorBallForCurrentRig();
    }
  }

  /** Drops the current section's effect switches. A pause keeps them. */
  public clearDetroitSectionEffects(): void {
    this.sectionEffects = null;
    this.wristbands?.setTargetMix(0, 0, 0, 0);
  }

  /** A listed section shows the side cameras only if its entry names them. */
  public sideCamerasAllowed(): boolean {
    return !this.sectionEffects || this.sectionEffects.sideCameras === true;
  }

  /**
   * Clear runtime Detroit act ownership (used when user takes manual optics control or undoes/redoes).
   * When `reapplyAuthored` is true (default), immediately reconciles subsystems to `lastAuthoredOptics`;
   * when false (caller will synchronously invoke `applyAuthoredFromShowState` right after), arms a
   * one-shot reapply flag so unchanged authored values still restore all Detroit-owned subsystems.
   */
  public releaseDetroitOpticsOverride(reapplyAuthored = true): void {
    if (this.activeDetroitActId === null) return;
    this.detroitOpticsGen++;
    this.activeDetroitActId = null;
    this.detroitConfettiSectionAge = null;
    this.sectionEffects = null;
    void this.setWristbandsEnabled(false);
    this.lastAuthoredRef = undefined;
    if (reapplyAuthored) {
      this.forceAuthoredReapply = false;
      void this.apply(this.lastAuthoredOptics);
    } else {
      this.forceAuthoredReapply = true;
    }
  }

  /**
   * Single-owner application of a complete `ConcertOptics` snapshot onto all optical subsystems.
   * Only invokes setters for fields that changed vs live director state; guarded by a monotonic generation.
   */
  public async apply(optics: Readonly<ConcertOptics>): Promise<void> {
    const gen = ++this.applyGen;
    const normalized = normalizeConcertOptics(optics);
    const isHigh = this.host.renderTier === 'high';

    this.activePixelFx = { ...normalized.pixelFx };
    const prevConfetti = this.confettiEnabled;
    this.confettiEnabled = normalized.confetti.enabled;
    this.handleConfettiTransition(prevConfetti, this.confettiEnabled);
    if (this.activePixelFx.effect !== 'off') {
      void this.preloadPixelFxSystems();
    }

    const wantGobo = normalized.gobo.slot > 0;
    const goboChanged =
      wantGobo !== this.goboEnabled ||
      normalized.gobo.slot !== this.defaultGoboSlot ||
      Math.abs(normalized.gobo.focus - this.defaultGoboFocusLod) > 1e-4;

    const targetScenery = toOpticalSceneryPresetId(normalized.scenery);
    const sceneryChanged = targetScenery !== this.opticalSceneryPreset;

    const wantTrim = normalized.venueGrounding.enabled && normalized.venueGrounding.trimSheets && isHigh;
    const groundingChanged =
      normalized.venueGrounding.enabled !== this.authoredVenueGroundingEnabled ||
      wantTrim !== this.venueTrimSheetsEnabled;

    const wantSparkle = normalized.mirrorBall.enabled && isHigh;
    const wantProbe = normalized.mirrorBall.enabled && isHigh;
    const mirrorChanged =
      normalized.mirrorBall.enabled !== this.mirrorBallEnabled ||
      Math.abs(normalized.mirrorBall.rpm - this.mirrorBallRpm) > 1e-4 ||
      wantSparkle !== this.mirrorBallSparkleFan ||
      wantProbe !== this.mirrorBallStaticProbe;

    const phonesChanged = normalized.balladPhones !== this.balladPhonesEnabled;

    if (normalized.heightHaze !== this.heightHazeEnabled) {
      this.setHeightHazeEnabled(normalized.heightHaze);
    }

    const tasks: Promise<void>[] = [];
    if (goboChanged) tasks.push(this.setGoboProjection(wantGobo, normalized.gobo.slot, normalized.gobo.focus));
    if (sceneryChanged) tasks.push(this.setOpticalSceneryPreset(targetScenery));
    if (groundingChanged) tasks.push(this.setVenueGroundingEnabled(normalized.venueGrounding.enabled, wantTrim));
    if (phonesChanged) tasks.push(this.setBalladPhonesEnabled(normalized.balladPhones));
    if (mirrorChanged) {
      tasks.push(this.setMirrorBallEnabled(normalized.mirrorBall.enabled, {
        rpm: normalized.mirrorBall.rpm,
        aerialSparkleFan: wantSparkle,
        staticProbe: wantProbe,
      }));
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
      if (this.host.isDisposed() || gen !== this.applyGen) return;
    }
  }

  /**
   * Synchronize authored `ShowState.concertOptics` without clobbering active Detroit Concert runtime
   * acts or untouched imperative probe overrides. Zero-allocation fast path when unchanged.
   */
  public applyAuthoredFromShowState(authored: Readonly<ConcertOptics> | undefined): void {
    if (!this.forceAuthoredReapply && authored === this.lastAuthoredRef) return;
    const candidate = authored ?? DEFAULT_CONCERT_OPTICS;
    if (!this.forceAuthoredReapply && concertOpticsEqual(candidate, this.lastAuthoredOptics)) {
      this.lastAuthoredRef = authored;
      return;
    }
    this.forceAuthoredReapply = false;
    const next = authored ? normalizeConcertOptics(authored) : cloneConcertOptics(DEFAULT_CONCERT_OPTICS);
    this.lastAuthoredRef = authored;
    this.lastAuthoredOptics = next;
    if (!this.activeDetroitActId) {
      void this.apply(this.lastAuthoredOptics);
    }
  }

  public getActiveLedZones(blackout: boolean, previewMaster: number): readonly THREE.Vector3[] | null {
    return (this.opticalScenery && this.opticalSceneryPreset !== 'none' && !blackout && previewMaster > 0.001)
      ? this.opticalScenery.spillRecord.zonesVec3
      : null;
  }

  public async preloadGoboAtlas(): Promise<void> {
    if (!this.goboAtlasModule) {
      this.goboAtlasModule = await import('./goboAtlas');
    }
  }

  public async preloadVerifiedFixtureCatalog(): Promise<readonly VerifiedFixtureProfile[]> {
    if (!this.verifiedCatalogModule) {
      this.verifiedCatalogModule = await import('../data/verifiedFixtureCatalog');
    }
    return this.verifiedCatalogModule.VERIFIED_FIXTURE_CATALOG;
  }

  public getVerifiedFixtureProfileSync(catalogId: string | undefined): VerifiedFixtureProfile | null {
    return this.verifiedCatalogModule?.getVerifiedFixtureProfile(catalogId) ?? null;
  }

  public async preloadBeamProfileResolver(): Promise<void> {
    if (!this.beamProfileModule) {
      this.beamProfileModule = await import('./beamProfileResolver');
    }
  }

  public async preloadPixelFxSystems(): Promise<void> {
    const [pxMod, bladeMod] = await Promise.all([
      this.pixelFxModule ? Promise.resolve(this.pixelFxModule) : import('./pixelFxEngine'),
      this.curtainBladeModule ? Promise.resolve(this.curtainBladeModule) : import('./curtainBladeBatch'),
    ]);
    if (this.host.isDisposed()) return;
    if (!this.pixelFxModule) {
      this.pixelFxModule = pxMod;
      this.pixelFxEngine = new pxMod.PixelFxEngine();
      this.pixelFxOut = pxMod.createPixelFxEvalOutput();
    }
    if (!this.curtainBladeModule) {
      this.curtainBladeModule = bladeMod;
      if (this.host.renderTier === 'high' && !this.curtainBladeBatch) {
        this.curtainBladeBatch = new bladeMod.CurtainBladeBatch();
        this.host.scene.add(this.curtainBladeBatch.mesh);
        this.host.onPixelFxSystemsLoaded?.();
      }
    }
  }

  public isPixelFxLoaded(): boolean {
    return this.pixelFxEngine !== null && this.pixelFxOut !== null;
  }

  public getCurtainBladeBatch(): CurtainBladeBatch | null {
    return this.curtainBladeBatch;
  }

  public resolvePixelCellLayoutSync(catalogId: string | undefined) {
    return this.pixelFxModule?.resolvePixelCellLayout(catalogId) ?? 'single';
  }

  public evaluatePixelFxSync(input: PixelFxEvalInput): PixelFxEvalOutput | null {
    if (!this.pixelFxEngine || !this.pixelFxOut) return null;
    const res = this.pixelFxEngine.evaluateFixture(input, this.pixelFxOut);
    if (res.limited) this.pixelFxAnyLimited = true;
    return res;
  }

  public beginPixelFxFrame(): void {
    this.pixelFxAnyLimited = false;
    this.curtainBladeBatch?.beginFrame();
  }

  public commitCurtainBlades(blackout: boolean): void {
    this.curtainBladeBatch?.commit(blackout);
  }

  public isPixelFxLimited(): boolean {
    return this.pixelFxAnyLimited;
  }

  public isBeamProfileResolverLoaded(): boolean {
    return this.beamProfileModule !== null;
  }

  public resolveBeamProfileIntoSync(
    catalogId: string | undefined,
    fixtureType: 'beam' | 'wash',
    zoom01: number,
    authoredBeamDeg: number | undefined,
    legacyBeamDeg: number | undefined,
    out: MutableBeamProfileOutput,
  ): boolean {
    if (!this.beamProfileModule) return false;
    this.beamProfileModule.resolveTouringBeamProfileInto(
      catalogId,
      fixtureType,
      zoom01,
      authoredBeamDeg,
      legacyBeamDeg,
      out,
    );
    return true;
  }

  public resolveBeamProfileSync(query: BeamProfileQuery): ResolvedBeamProfile | null {
    return this.beamProfileModule?.resolveTouringBeamProfile(query) ?? null;
  }

  public resolveWidestAerialCutoffSlopeSync(
    catalogId: string | undefined,
    fixtureType: 'beam' | 'wash',
    authoredWideBeamDeg?: number,
  ): number | null {
    return this.beamProfileModule?.resolveWidestAerialCutoffSlope(catalogId, fixtureType, authoredWideBeamDeg) ?? null;
  }

  public async setGoboProjection(enabled: boolean, slot = 1, focusLod = 0.25): Promise<void> {
    const prevEnabled = this.goboEnabled;
    const prevTextures = this.goboTextures;
    this.goboEnabled = Boolean(enabled);
    this.defaultGoboSlot = Number.isFinite(slot) ? Math.max(0, Math.min(15, Math.round(slot))) : 0;
    this.defaultGoboFocusLod = Number.isFinite(focusLod) ? Math.max(0, Math.min(3.8, focusLod)) : 0.25;
    if (this.goboEnabled) {
      await this.preloadGoboAtlas();
      if (this.host.isDisposed() || !this.goboEnabled) return;
      if (!this.goboTextures && this.goboAtlasModule) {
        this.goboTextures = this.goboAtlasModule.createGoboTextures({ gl: this.host.renderer.getContext() });
      }
    } else if (this.goboTextures) {
      this.goboTextures.dispose();
      this.goboTextures = null;
    }
    if (this.goboEnabled !== prevEnabled || this.goboTextures !== prevTextures) {
      this.syncBeamGoboUniforms();
      this.opticalScenery?.bindGoboTextures(this.goboEnabled ? this.goboTextures : null);
      if (this.host.getCurrentRig()) this.host.rebuildBeamPools();
    }
  }

  public async preloadOpticalScenery(): Promise<void> {
    if (!this.opticalSceneryModule) {
      this.opticalSceneryModule = await import('./opticalScenerySystem');
    }
  }

  public async setOpticalSceneryPreset(presetId: OpticalSceneryPresetId): Promise<void> {
    this.opticalSceneryPreset = presetId;
    const rig = this.host.getCurrentRig();
    const mats = this.host.mats;
    if (presetId === 'none') {
      if (this.opticalScenery && rig) {
        this.opticalScenery.rebuild(rig, 'none', mats.stageDeck);
      }
      this.syncScrimBlockerUniforms();
      return;
    }
    await this.preloadOpticalScenery();
    if (this.host.isDisposed() || this.opticalSceneryPreset !== presetId) return;
    if (!this.opticalScenery && this.opticalSceneryModule) {
      this.opticalScenery = new this.opticalSceneryModule.OpticalScenerySystem(this.host.scene, this.host.renderTier);
      this.opticalScenery.bindGoboTextures(this.goboEnabled ? this.goboTextures : null);
    }
    const latestRig = this.host.getCurrentRig();
    if (this.opticalScenery && latestRig) {
      this.opticalScenery.rebuild(latestRig, presetId, this.host.mats.stageDeck);
    }
    this.syncScrimBlockerUniforms();
  }

  public async setDetroitActOpticalScenery(actId: string | null | undefined): Promise<DetroitOpticsSummary | null> {
    const gen = ++this.detroitOpticsGen;
    this.forceAuthoredReapply = false;
    this.detroitConfettiSectionAge = null;
    this.sectionEffects = null;
    if (!actId) {
      this.activeDetroitActId = null;
      void this.setWristbandsEnabled(false);
      await this.apply(this.lastAuthoredOptics);
      if (this.host.isDisposed() || gen !== this.detroitOpticsGen) return null;
      return {
        goboSlot: this.lastAuthoredOptics.gobo.slot,
        scenery: toOpticalSceneryPresetId(this.lastAuthoredOptics.scenery),
        mirrorBall: this.lastAuthoredOptics.mirrorBall.enabled,
        mirrorBallRpm: this.lastAuthoredOptics.mirrorBall.rpm,
        heightHaze: this.lastAuthoredOptics.heightHaze,
        venueGrounding: this.lastAuthoredOptics.venueGrounding.enabled,
        balladPhones: this.lastAuthoredOptics.balladPhones,
        pixelFx: { ...this.lastAuthoredOptics.pixelFx },
        confetti: this.lastAuthoredOptics.confetti.enabled,
        armLiftCurveId: null,
      };
    }
    this.applyGen++;
    this.activeDetroitActId = actId;

    const program = DETROIT_ACT_PROGRAMS[actId];
    const goboSpec = program?.gobo ?? { slot: 0, focus: 0.25 };
    const wantsMirrorBall = program?.mirrorBall ?? false;
    const mirrorBallRpm = program?.mirrorBallRpm ?? 1.5;
    const wantsPhones = program?.balladPhones ?? false;
    const wantsWristbands = program?.wristbands ?? false;
    const targetPixelFx: ConcertOpticsPixelFx = program
      ? { ...program.pixelFx }
      : { ...DEFAULT_CONCERT_OPTICS.pixelFx };
    const wantsConfetti = program?.confetti ?? false;

    // Apply runtime-only pixelFx and explicit confetti enable/disable transition immediately.
    this.activePixelFx = targetPixelFx;
    const prevConfetti = this.confettiEnabled;
    this.confettiEnabled = wantsConfetti;
    this.handleConfettiTransition(prevConfetti, wantsConfetti);
    await Promise.all([
      this.preloadOpticalScenery(),
      this.activePixelFx.effect !== 'off' ? this.preloadPixelFxSystems() : undefined,
    ]);
    if (this.host.isDisposed() || gen !== this.detroitOpticsGen || !this.opticalSceneryModule) return null;

    const preset = this.opticalSceneryModule.resolveDetroitOpticalSceneryPreset(actId);
    const isHigh = this.host.renderTier === 'high';

    await this.setGoboProjection(goboSpec.slot > 0, goboSpec.slot, goboSpec.focus);
    if (this.host.isDisposed() || gen !== this.detroitOpticsGen) return null;
    await this.setOpticalSceneryPreset(preset);
    if (this.host.isDisposed() || gen !== this.detroitOpticsGen) return null;
    await this.setVenueGroundingEnabled(true, isHigh);
    if (this.host.isDisposed() || gen !== this.detroitOpticsGen) return null;
    this.setHeightHazeEnabled(true);
    await this.setBalladPhonesEnabled(wantsPhones);
    if (this.host.isDisposed() || gen !== this.detroitOpticsGen) return null;
    await this.setWristbandsEnabled(wantsWristbands);
    if (this.host.isDisposed() || gen !== this.detroitOpticsGen) return null;
    await this.setMirrorBallEnabled(wantsMirrorBall, {
      rpm: mirrorBallRpm,
      aerialSparkleFan: wantsMirrorBall && isHigh,
      staticProbe: wantsMirrorBall && isHigh,
    });
    if (this.host.isDisposed() || gen !== this.detroitOpticsGen) return null;
    return {
      goboSlot: goboSpec.slot,
      scenery: preset,
      mirrorBall: wantsMirrorBall,
      mirrorBallRpm,
      heightHaze: true,
      venueGrounding: true,
      balladPhones: wantsPhones,
      pixelFx: { ...targetPixelFx },
      confetti: wantsConfetti,
      armLiftCurveId: program?.armLiftCurve.id ?? null,
    };
  }

  /**
   * Zero-allocation per-frame Detroit section controller:
   * drives explicit confetti enable/disable transitions across Act 7 drops/finale vs quiet
   * sections (`intro`/`breakdown`/`outro`) using deterministic section elapsed time so
   * forward/backward seeks reproduce exact burst state. Strictly runtime-only.
   */
  public updateDetroitSectionDynamics(sectionId: string | undefined, sectionElapsedSec?: number, sectionLabel?: string): void {
    if (!this.activeDetroitActId || !sectionId) return;
    const program = DETROIT_ACT_PROGRAMS[this.activeDetroitActId];
    if (!program) return;
    this.sectionEffects = (sectionLabel ? program.sectionEffects?.[sectionLabel] : undefined) ?? null;
    this.applyWristbandTargetMix(sectionId);
    const wantConfetti = program.confetti && program.confettiSectionRoles.includes(sectionId);
    if (wantConfetti !== this.confettiEnabled) {
      const prev = this.confettiEnabled;
      this.confettiEnabled = wantConfetti;
      this.handleConfettiTransition(prev, wantConfetti);
    }
    if (wantConfetti && sectionElapsedSec !== undefined && Number.isFinite(sectionElapsedSec)) {
      this.detroitConfettiSectionAge = Math.max(0.016, sectionElapsedSec);
    } else if (!wantConfetti) {
      this.detroitConfettiSectionAge = null;
    }
  }

  /** Runs every frame: the wristbands load late, so a change-only update would leave the first section dark. */
  private applyWristbandTargetMix(role: string): void {
    const wb = this.wristbands;
    if (!wb) return;
    const fx = this.sectionEffects;
    if (fx) {
      if (fx.wristbands === 'wave') wb.setTargetMix(0.9, 0, 0, 0.04);
      else if (fx.wristbands === 'stars') wb.setTargetMix(0, 0, 0.5, 0.4);
      else if (fx.wristbands === 'role') this.setWristbandRoleMix(wb, role);
      else wb.setTargetMix(0, 0, 0, 0);
    } else {
      this.setWristbandRoleMix(wb, role);
    }
  }

  private setWristbandRoleMix(wb: CrowdWristbandSystem, role: string): void {
    const m = WRISTBAND_ROLE_MIX[role] ?? WRISTBAND_ROLE_MIX.groove;
    wb.setTargetMix(m[0], m[1], m[2], m[3]);
  }

  /**
   * Zero-allocation per-frame Detroit crowd arm lift & wave curve evaluator.
   * Returns `false` when no Detroit act is active so non-Detroit shows keep default motion.
   */
  public evaluateDetroitArmMotion(
    audioPlaying: boolean,
    energy: number,
    bass: number,
    drop: boolean,
    sectionId: string | undefined,
    out: { lift: number; wave: number },
  ): boolean {
    if (!this.activeDetroitActId) return false;
    const program = DETROIT_ACT_PROGRAMS[this.activeDetroitActId];
    if (!program) return false;
    const curve = program.armLiftCurve;
    if (!audioPlaying) {
      out.lift = Math.max(0, Math.min(1, curve.base * 0.5));
      out.wave = Math.max(0, Math.min(1, curve.waveBase * 0.6));
      this.lastArmLift = out.lift;
      return true;
    }
    let scale = 1.0;
    let bonus = 0;
    if (sectionId === 'intro' || sectionId === 'outro') {
      scale = 0.55;
    } else if (sectionId === 'breakdown') {
      scale = 0.62;
    } else if (sectionId === 'build' || sectionId === 'rebuild') {
      scale = 0.85;
    } else if (sectionId === 'groove') {
      scale = 0.92;
    } else if (sectionId === 'finale') {
      bonus = curve.dropBoost * 1.15;
    } else if (sectionId === 'drop' || drop) {
      bonus = curve.dropBoost;
    }
    const rawLift = (curve.base + energy * curve.energyGain + bass * curve.bassGain) * scale + bonus;
    const rawWave = (curve.waveBase + energy * curve.waveEnergyGain) * (sectionId === 'intro' || sectionId === 'outro' ? 0.65 : 1.0) + (drop || sectionId === 'finale' ? 0.14 : 0);
    out.lift = Math.max(0, Math.min(1, rawLift));
    out.wave = Math.max(0, Math.min(1, rawWave));
    this.lastArmLift = out.lift;
    return true;
  }

  public getActiveDetroitActId(): string | null {
    return this.activeDetroitActId;
  }

  public async preloadConcertCrowd(): Promise<typeof import('./concertCrowdArchetypes') | null> {
    if (!this.crowdArchetypesModule) {
      const mod = await import('./concertCrowdArchetypes');
      if (this.host.isDisposed()) return null;
      this.crowdArchetypesModule = mod;
    }
    return this.crowdArchetypesModule;
  }

  public getConcertCrowdModuleSync(): typeof import('./concertCrowdArchetypes') | null {
    return this.crowdArchetypesModule;
  }

  public getConcertPhoneGlowUniform(): { value: number } {
    return this.concertPhoneGlowUniform;
  }

  private handleConfettiTransition(prevEnabled: boolean, nextEnabled: boolean): void {
    if (!nextEnabled) {
      this.confettiGen++;
      this.liveConfettiStartSec = null;
      this.liveConfettiNeedsStart = false;
      this.timelineConfettiBurst = null;
      this.confettiSystem?.suppress();
      return;
    }
    if (!prevEnabled && nextEnabled) {
      this.timelineConfettiBurst = null;
      this.liveConfettiStartSec = null;
      this.liveConfettiNeedsStart = true;
    }
    void this.ensureConfettiLoaded();
  }

  public async preloadConfettiSystem(): Promise<void> {
    if (!this.confettiModule) {
      const mod = await import('./confettiSystem');
      if (this.host.isDisposed()) return;
      this.confettiModule = mod;
    }
  }

  private async ensureConfettiLoaded(): Promise<void> {
    const gen = ++this.confettiGen;
    if (!this.confettiModule) {
      const mod = await import('./confettiSystem');
      if (this.host.isDisposed() || gen !== this.confettiGen) return;
      this.confettiModule = mod;
    }
    if (this.host.isDisposed() || gen !== this.confettiGen) return;
    const wantActive = this.confettiEnabled || Boolean(this.timelineConfettiBurst?.active);
    if (!wantActive) {
      this.confettiSystem?.suppress();
      return;
    }
    if (!this.confettiSystem && this.confettiModule) {
      this.confettiSystem = new this.confettiModule.ConfettiSystem(this.host.scene, this.host.renderTier);
      const rig = this.host.getCurrentRig();
      if (rig) {
        this.confettiSystem.rebuildForLayout({
          stageWidth: rig.stageWidth,
          stageDepth: rig.stageDepth,
          stageHeight: rig.stageHeight,
          roofY: this.host.getRoofY(),
        });
      }
    }
  }

  /**
   * Bind deterministic timeline burst metadata reconstructed by `resolveTakeFrame`.
   * Pass `undefined` when leaving timeline replay to restore live toggle activation.
   */
  public setTimelineConfettiBurst(burst: ResolvedConfettiBurst | undefined, running = false): void {
    if (!burst || !burst.active) {
      this.timelineConfettiBurst = null;
      if (!this.confettiEnabled) {
        this.confettiGen++;
        this.confettiSystem?.suppress();
      }
      return;
    }
    this.timelineConfettiBurst = {
      active: true,
      ageSeconds: burst.ageSeconds,
      capturedAtTimeSec: this.lastFrameTimeSec,
      running,
    };
    void this.ensureConfettiLoaded();
  }

  public async preloadSprint5Systems(): Promise<void> {
    const [vg, ca, vr, cf] = await Promise.all([
      this.venueGroundingModule ? Promise.resolve(this.venueGroundingModule) : import('./venueGrounding'),
      this.crowdArchetypesModule ? Promise.resolve(this.crowdArchetypesModule) : import('./concertCrowdArchetypes'),
      this.reflectionModule ? Promise.resolve(this.reflectionModule) : import('./venueReflectionSystem'),
      this.confettiModule ? Promise.resolve(this.confettiModule) : import('./confettiSystem'),
    ]);
    if (this.host.isDisposed()) return;
    this.venueGroundingModule = vg;
    this.crowdArchetypesModule = ca;
    this.reflectionModule = vr;
    this.confettiModule = cf;
  }

  private isEffectiveVenueGroundingEnabled(): boolean {
    return this.authoredVenueGroundingEnabled || (this.desktopPresetContactGrounding && !this.host.hasWebXrLease());
  }

  private refreshContactShadows(rig = this.host.getCurrentRig()): void {
    if (rig) {
      this.contactShadows?.rebuildFromRig(rig, this.isEffectiveVenueGroundingEnabled(), this.host.useLegacyContactLayout?.());
    }
  }

  /**
   * Wave D DL3: Device-local desktop preset contact grounding (single contact-shadow batch only,
   * 0 trim-sheet textures, suppressed during WebXR). Never mutates authored `ShowState.concertOptics`.
   */
  public setDesktopPresetContactGrounding(enabled: boolean): Promise<void> {
    const next = Boolean(enabled);
    if (next === this.desktopPresetContactGrounding) return Promise.resolve();
    this.desktopPresetContactGrounding = next;
    return this.syncVenueGrounding();
  }

  public async setVenueGroundingEnabled(enabled: boolean, withTrimSheets = false): Promise<void> {
    this.authoredVenueGroundingEnabled = Boolean(enabled);
    this.venueTrimSheetsEnabled = Boolean(enabled && withTrimSheets);
    return this.syncVenueGrounding();
  }

  private async syncVenueGrounding(): Promise<void> {
    const effective = this.isEffectiveVenueGroundingEnabled();
    const mats = this.host.mats;
    if (!effective) {
      this.contactShadows?.setPlacements([]);
      if (this.archTrimPair && this.venueGroundingModule) {
        this.venueGroundingModule.detachArchitecturalTrimHook(mats.darkSteel);
        this.archTrimPair.dispose();
        this.archTrimPair = null;
      }
      return;
    }
    if (!this.venueGroundingModule) {
      this.venueGroundingModule = await import('./venueGrounding');
    }
    if (this.host.isDisposed() || !this.isEffectiveVenueGroundingEnabled() || !this.venueGroundingModule) return;
    if (!this.contactShadows) {
      this.contactShadows = new this.venueGroundingModule.ContactShadowSystem(this.host.scene);
    }
    this.refreshContactShadows();
    const latestMats = this.host.mats;
    const latestTrim = this.authoredVenueGroundingEnabled && this.venueTrimSheetsEnabled;
    if (latestTrim) {
      if (!this.archTrimPair) {
        this.archTrimPair = this.venueGroundingModule.createArchitecturalTrimSheets();
      }
      this.venueGroundingModule.attachArchitecturalTrimHook(latestMats.darkSteel, this.archTrimPair);
    } else if (this.archTrimPair) {
      this.venueGroundingModule.detachArchitecturalTrimHook(latestMats.darkSteel);
      this.archTrimPair.dispose();
      this.archTrimPair = null;
    }
  }

  /**
   * Walls, ceiling, curtains and floor catch the dots on a desktop and in the headset show. Phones and Studio VR keep
   * the deck and steel. The headset show lights the merged surfaces: a hook on a merged part would split them up again.
   */
  private getMirrorBallReceivers(inXr: boolean): THREE.MeshStandardMaterial[] {
    const { stageDeck, darkSteel } = this.host.mats;
    const headsetShow = this.host.isXrShowEngine?.() === true && this.host.renderTier === 'high';
    const merged = headsetShow ? this.host.getMergedSurfaces?.() : null;
    // Until the stage is merged there is only the deck. The batcher asks again when it is done.
    if (headsetShow && !merged) return [stageDeck];
    const found = new Set<THREE.MeshStandardMaterial>(merged ? [stageDeck, ...merged.made] : [stageDeck, darkSteel]);
    if (this.host.renderTier === 'high' && (!inXr || merged)) {
      this.host.getVenueRoot?.()?.traverse((obj) => {
        const own = (obj as THREE.Mesh).material;
        for (const mat of Array.isArray(own) ? own : [own]) {
          if (!(mat instanceof THREE.MeshStandardMaterial) || mat.transparent) continue;
          if (merged && (merged.replaced.has(mat) || mat.userData.sharedRigMaterial)) continue;
          found.add(mat);
        }
      });
    }
    return [...found];
  }

  /** The headset show's merged surfaces changed, so light the new ones. */
  public syncMirrorBallReceivers(): void {
    if (this.mirrorBallEnabled) this.reflectionSystem?.setReceivers(this.getMirrorBallReceivers(true));
  }

  private getHeightHazeReceivers(): THREE.MeshStandardMaterial[] {
    const mats = this.host.mats;
    return [
      mats.stageDeck,
      mats.darkSteel,
      mats.aluminumTruss,
      mats.fixtureBody,
      mats.hardwareBody,
      mats.speakerCabinet,
      mats.speakerGrille,
      mats.chrome,
    ];
  }

  public setHeightHazeEnabled(enabled: boolean): void {
    this.heightHazeEnabled = Boolean(enabled);
    this.heightHazeUniforms.uHeightHazeEnabled.value = this.heightHazeEnabled ? 1.0 : 0.0;
    const hazeReceivers = this.getHeightHazeReceivers();
    if (this.heightHazeEnabled) {
      this.host.scene.fog = null;
      for (const mat of hazeReceivers) attachHeightHazeHook(mat, this.heightHazeUniforms);
    } else {
      for (const mat of hazeReceivers) detachHeightHazeHook(mat);
      this.host.scene.fog = this.host.fog;
    }
  }

  /**
   * Reconcile exclusive phone screen ownership between the concert template's embedded OLED screens
   * (`uCrowdPhoneGlow`, zero accessory draw) and legacy `BalladPhoneSystem`.
   * Always disables the outgoing owner BEFORE enabling the incoming owner, and filters mixed authored
   * hybrids so concert-template occupants never receive a duplicate emitter.
   */
  public async reconcileBalladPhoneOwnership(): Promise<void> {
    const gen = ++this.phoneReconcileGen;
    if (!this.balladPhonesEnabled) {
      this.concertPhoneGlowUniform.value = 0;
      this.balladPhones?.setEnabled(false);
      this.phoneOwnerMode = 'none';
      this.embeddedPhoneCount = 0;
      return;
    }
    const transforms = this.host.getCrowdBaseTransforms();
    let hasConcertTemplate = false;
    let embeddedCount = 0;
    const legacyAnchors: OpticsCrowdAnchor[] = [];
    const nonPackedLegacyAnchors: OpticsCrowdAnchor[] = [];
    for (let i = 0; i < transforms.length; i++) {
      const t = transforms[i];
      if (t.concertTemplate && !t.legacyPhoneEligible) {
        hasConcertTemplate = true;
        if (t.embeddedPhone) embeddedCount++;
      } else {
        legacyAnchors.push(t);
        if (!t.packedNonPhone) nonPackedLegacyAnchors.push(t);
      }
    }
    this.embeddedPhoneCount = embeddedCount;

    const activeLegacyAnchors = hasConcertTemplate ? nonPackedLegacyAnchors : legacyAnchors;
    if (hasConcertTemplate && activeLegacyAnchors.length === 0) {
      // Concert template owns all phone emitters (packed character figures like Steamboat Willie do not hold smartphones):
      // disable legacy accessory batch FIRST (0 accessory draws), then enable embedded screens.
      this.balladPhones?.setEnabled(false);
      this.phoneOwnerMode = 'embedded';
      return;
    }

    if (!hasConcertTemplate) {
      // Pure legacy/library presentation: zero embedded screens FIRST, then enable legacy batch.
      this.concertPhoneGlowUniform.value = 0;
      this.phoneOwnerMode = 'legacy';
    } else {
      // Mixed authored hybrid: concert template owns its occupants; legacy batch receives ONLY eligible non-concert anchors.
      this.phoneOwnerMode = 'hybrid';
    }

    if (!this.crowdArchetypesModule) {
      this.crowdArchetypesModule = await import('./concertCrowdArchetypes');
    }
    if (this.host.isDisposed() || gen !== this.phoneReconcileGen || !this.balladPhonesEnabled || !this.crowdArchetypesModule) return;
    if (this.phoneOwnerMode !== 'legacy' && this.phoneOwnerMode !== 'hybrid') return;
    if (!this.balladPhones) {
      this.balladPhones = new this.crowdArchetypesModule.BalladPhoneSystem(this.host.scene);
    }
    this.balladPhones.setEnabled(true);
    this.balladPhones.rebuildFromCrowd(activeLegacyAnchors);
  }

  public async setBalladPhonesEnabled(enabled: boolean): Promise<void> {
    this.balladPhonesEnabled = Boolean(enabled);
    await this.reconcileBalladPhoneOwnership();
  }

  /**
   * Crowd wristbands: high tier, on the desktop and in the headset show page, never in the Studio's headset preview.
   * Created lazily after the crowd module loads, then anchored to every person in `getCrowdBaseTransforms()`.
   */
  public async setWristbandsEnabled(enabled: boolean): Promise<void> {
    const gen = ++this.wristbandGen;
    this.wristbandsEnabled = Boolean(enabled);
    if (!this.wristbandsEnabled) {
      this.wbLoading = false;
      this.wristbands?.setEnabled(false);
      return;
    }
    if (!this.wristbandsAllowed()) return;
    this.wbLoading = true;
    const mod = await this.preloadConcertCrowd();
    if (mod && gen === this.wristbandGen) this.wbLoading = false;
    if (!mod || this.host.isDisposed() || gen !== this.wristbandGen || !this.wristbandsEnabled || !this.wristbandsAllowed()) return;
    if (!this.wristbands) this.wristbands = new mod.CrowdWristbandSystem(this.host.scene);
    this.wristbands.setEnabled(true);
    this.wristbands.rebuildFromCrowd(this.host.getCrowdBaseTransforms());
  }

  private wristbandsAllowed(): boolean {
    if (this.host.renderTier !== 'high') return false;
    // The headset show page has them, in the flat view and in the headset. The Studio's headset preview does not.
    if (this.host.isXrShowEngine?.()) return true;
    return !(this.host.hasWebXrLease() || this.host.renderer.xr.isPresenting);
  }

  private reflectionCaptureExclusions(): THREE.Object3D[] {
    const out = this.host.getReflectionCaptureBaseExclusions();
    if (this.opticalScenery) out.push(this.opticalScenery.group);
    if (this.balladPhones) out.push(this.balladPhones.mesh);
    if (this.wristbands) out.push(this.wristbands.mesh);
    if (this.curtainBladeBatch) out.push(this.curtainBladeBatch.mesh);
    if (this.confettiSystem) out.push(this.confettiSystem.mesh);
    return out;
  }

  public async setMirrorBallEnabled(
    enabled: boolean,
    options?: { rpm?: number; aerialSparkleFan?: boolean; staticProbe?: boolean },
  ): Promise<void> {
    this.mirrorBallEnabled = Boolean(enabled);
    if (options?.rpm !== undefined) this.mirrorBallRpm = options.rpm;
    if (options?.aerialSparkleFan !== undefined) this.mirrorBallSparkleFan = options.aerialSparkleFan;
    if (options?.staticProbe !== undefined) this.mirrorBallStaticProbe = options.staticProbe;

    if (!this.mirrorBallEnabled) {
      this.reflectionSystem?.configure(false);
      return;
    }
    if (!this.reflectionModule) {
      this.reflectionModule = await import('./venueReflectionSystem');
    }
    if (this.host.isDisposed() || !this.mirrorBallEnabled || !this.reflectionModule) return;
    if (!this.reflectionSystem) {
      this.reflectionSystem = new this.reflectionModule.VenueReflectionSystem(this.host.scene);
    }
    this.configureMirrorBallForCurrentRig();
  }

  public configureMirrorBallForCurrentRig(): void {
    if (!this.reflectionSystem || !this.mirrorBallEnabled) return;
    const inXr = this.host.hasWebXrLease() || this.host.renderer.xr.isPresenting;
    if (inXr) {
      this.reflectionSystem.releaseStaticProbe();
    }
    const rig = this.host.getCurrentRig();
    const ceiling = Math.min(this.host.getRoofY() - 1.4, (rig?.stageHeight ?? 1.5) + 6.4);
    const ballPos = new THREE.Vector3(0, Math.max(4.4, ceiling), (rig?.stageDepth ?? 10) * 0.25);
    this.mirrorBallCenter.copy(ballPos);
    this.reflectionSystem.configure(true, {
      position: ballPos,
      radiusM: 0.40,
      tileSizeM: 0.02,
      rpm: this.mirrorBallRpm,
      isXrStandalone: this.host.renderTier === 'low',
      aerialSparkleFan: this.mirrorBallSparkleFan,
      receivers: this.getMirrorBallReceivers(inXr),
    });
    if (this.mirrorBallStaticProbe && !inXr && !this.host.isContextLost?.()) {
      this.reflectionSystem.captureStaticProbe(this.host.renderer, this.reflectionCaptureExclusions());
    }
  }

  public syncScrimBlockerUniforms(): void {
    const scrims = this.opticalScenery?.getActiveScrimPlanes() ?? [];
    const primary = scrims[0];
    if (primary) {
      this.beamScrimCenter.copy(primary.center);
      this.beamScrimNormalT.set(primary.normal.x, primary.normal.y, primary.normal.z, primary.transmission);
      this.beamScrimRightHW.set(primary.right.x, primary.right.y, primary.right.z, primary.halfWidth);
      this.beamScrimUpHH.set(primary.up.x, primary.up.y, primary.up.z, primary.halfHeight);
    } else {
      this.beamScrimCenter.set(0, 0, 0);
      this.beamScrimNormalT.set(0, 0, 1, 0);
      this.beamScrimRightHW.set(1, 0, 0, 0);
      this.beamScrimUpHH.set(0, 1, 0, 0);
    }
  }

  public applyGoboDefinesToBeamMaterial(beamMat: THREE.ShaderMaterial): void {
    const nextDefines: Record<string, string | number> = { DECK_COUNT: Number(beamMat.defines.DECK_COUNT ?? 0) };
    if (this.goboEnabled && this.goboTextures) {
      if (this.goboTextures.mode === 'array') {
        nextDefines.USE_GOBO_ARRAY = 1;
        beamMat.uniforms.uGoboArray = { value: this.goboTextures.texture };
        delete beamMat.uniforms.uGoboAtlas;
      } else {
        nextDefines.USE_GOBO_PACKED = 1;
        beamMat.uniforms.uGoboAtlas = { value: this.goboTextures.texture };
        delete beamMat.uniforms.uGoboArray;
      }
      if (this.host.renderTier === 'low') nextDefines.GOBO_LOW_TIER = 1;
      beamMat.uniforms.uGoboAverages = { value: this.goboTextures.layerAverages };
    } else {
      delete beamMat.uniforms.uGoboArray;
      delete beamMat.uniforms.uGoboAtlas;
      delete beamMat.uniforms.uGoboAverages;
    }
    beamMat.defines = nextDefines;
    beamMat.needsUpdate = true;
  }

  public syncBeamGoboUniforms(): void {
    for (const fx of this.host.getMovingFixtures()) {
      this.applyGoboDefinesToBeamMaterial(fx.beamMat);
    }
    this.host.rebuildRigBatcher();
  }

  public onRigRebuilt(rig: RigConfig, roofY: number): void {
    // Switching venues/rigs starts fresh on the XR budget ladder so one heavy act never poisons later acts.
    this.resetXrBudgetLadder();
    const mats = this.host.mats;
    if (this.opticalScenery) {
      this.opticalScenery.rebuild(rig, this.opticalSceneryPreset, mats.stageDeck);
    }
    this.syncScrimBlockerUniforms();
    this.refreshContactShadows(rig);
    if (this.balladPhonesEnabled || this.balladPhones) {
      void this.reconcileBalladPhoneOwnership();
    }
    if (this.wristbands && this.wristbandsEnabled) {
      this.wristbands.rebuildFromCrowd(this.host.getCrowdBaseTransforms());
    }
    this.heightHazeUniforms.uHeightHazeCeilY.value = Math.max(8, roofY);
    if (this.reflectionSystem && this.mirrorBallEnabled) {
      this.configureMirrorBallForCurrentRig();
    }
    this.pixelFxEngine?.reset();
    this.curtainBladeBatch?.commit(true);
    this.confettiSystem?.rebuildForLayout({
      stageWidth: rig.stageWidth,
      stageDepth: rig.stageDepth,
      stageHeight: rig.stageHeight,
      roofY,
    });
  }

  public onContextRestored(): void {
    this.opticalScenery?.onContextRestored();
    if (this.archTrimPair) {
      this.archTrimPair.albedoRoughnessTex.needsUpdate = true;
      this.archTrimPair.normalCavityTex.needsUpdate = true;
    }
    if (
      this.mirrorBallEnabled &&
      this.mirrorBallStaticProbe &&
      this.reflectionSystem &&
      !this.host.hasWebXrLease() &&
      !this.host.renderer.xr.isPresenting
    ) {
      this.reflectionSystem.captureStaticProbe(this.host.renderer, this.reflectionCaptureExclusions());
    }
    if (this.goboEnabled && this.goboAtlasModule) {
      this.goboTextures?.dispose();
      this.goboTextures = this.goboAtlasModule.createGoboTextures({ gl: this.host.renderer.getContext() });
      this.syncBeamGoboUniforms();
      this.opticalScenery?.bindGoboTextures(this.goboTextures);
    }
  }

  public updateStandby(lastPoolTime: number, whiteColor: THREE.Color): void {
    if (this.opticalScenery && this.opticalSceneryPreset !== 'none') {
      this.opticalScenery.update({
        timeSec: lastPoolTime,
        ledMode: 0,
        ledBrightness: 0,
        ledSpeed: 0,
        ledPhaseOffset: 0,
        primaryColor: whiteColor,
        accentColor: whiteColor,
        bass: 0, mid: 0, high: 0, beatPulse: 0,
        previewMaster: 0,
        blackout: true,
      });
    }
    this.concertPhoneGlowUniform.value = 0;
    this.balladPhones?.update(lastPoolTime, 0, true, false);
    this.reflectionSystem?.update(0, [], 0, true, this.host.hasWebXrLease(), 0, false);
    this.curtainBladeBatch?.commit(true);
    this.confettiSystem?.suppress();
  }

  public updateOpticalScenery(input: OpticalSceneryFrameInput): void {
    if (!this.opticalScenery || this.opticalSceneryPreset === 'none') return;
    let heroCount = 0;
    const goboTexActive = this.goboEnabled && Boolean(this.goboTextures);
    for (let i = 0; i < input.beams.length && heroCount < 4; i++) {
      const fx = input.beams[i];
      if (!fx.root.visible || fx.type !== 'beam' || fx.lastPreviewIntensity <= 0.05) continue;
      const dst = this.sceneryBeamScratch[heroCount++];
      const sign = fx.isFloor ? 1 : -1;
      const he = fx.head.matrixWorld.elements;
      dst.origin.set(
        fx.lastWorldX + fx.lastAimX * fx.lensOffsetY,
        fx.lastWorldY + fx.lastAimY * fx.lensOffsetY,
        fx.lastWorldZ + fx.lastAimZ * fx.lensOffsetY,
      );
      dst.axis.set(fx.lastAimX, fx.lastAimY, fx.lastAimZ);
      dst.basisX.set(he[0], he[1], he[2]).normalize();
      dst.basisY.set(he[8] * sign, he[9] * sign, he[10] * sign).normalize();
      dst.r = fx.lastPreviewR;
      dst.g = fx.lastPreviewG;
      dst.b = fx.lastPreviewB;
      dst.intensity = fx.lastPreviewIntensity * fx.optics.fluxRatio;
      dst.lensRadius = fx.frustum?.nearRadius ?? fx.optics.nearRadius * fx.lastZoomScale;
      dst.slope = fx.frustum?.slope ?? ((fx.optics.farRadius - fx.optics.nearRadius) * fx.lastZoomScale) / Math.max(1, fx.optics.length);
      const gv = fx.beamMat.uniforms.uGobo.value as THREE.Vector4;
      dst.goboSlot = goboTexActive ? gv.x : 0;
      dst.goboRotRad = gv.y;
    }
    let laserCount = 0;
    for (let i = 0; i < input.lasers.length && laserCount < 2; i++) {
      const lu = input.lasers[i];
      const lInt = Number(lu.sheetMat.uniforms.uIntensity.value);
      if (!lu.root.visible || lInt <= 0.05) continue;
      const dst = this.sceneryLaserScratch[laserCount++];
      const le = lu.root.matrixWorld.elements;
      dst.origin.set(le[12], le[13], le[14]);
      dst.normal.set(le[4], le[5], le[6]).normalize();
      const lc = lu.sheetMat.uniforms.uColorA.value as THREE.Color;
      dst.r = lc.r;
      dst.g = lc.g;
      dst.b = lc.b;
      dst.intensity = lInt;
    }
    this.opticalScenery.update({
      timeSec: input.timeSec,
      ledMode: input.ledMode,
      ledBrightness: input.ledBrightness,
      ledSpeed: input.ledSpeed,
      ledPhaseOffset: input.ledPhaseOffset,
      primaryColor: input.primaryColor,
      accentColor: input.accentColor,
      bass: input.bass,
      mid: input.mid,
      high: input.high,
      beatPulse: input.beatPulse,
      previewMaster: input.previewMaster,
      blackout: input.blackout,
      backdropGain: input.backdropGain,
      heroBeams: heroCount > 0 ? this.sceneryBeamScratch.slice(0, heroCount) : undefined,
      laserPlanes: laserCount > 0 ? this.sceneryLaserScratch.slice(0, laserCount) : undefined,
      customMediaSource: input.customMediaSource,
    });
  }

  public setOwnStageSection(ageSec: number | null): void {
    this.ownStageSectionAge = ageSec;
  }

  public updateEnvironmentAndEmitters(input: EnvironmentEmittersFrameInput): void {
    this.lastFrameTimeSec = input.timeSec;
    const inXr = this.host.hasWebXrLease() || this.host.renderer.xr.isPresenting;
    const legacyPhonesAllowedByBudget = !inXr || this.isFeatureAllowedInXr('legacyBalladPhones');
    const mirrorBallAllowed = !inXr || this.isFeatureAllowedInXr('mirrorBall');
    // Keep mirror sparkle fan off in XR so XR mirror ball spends at most 1 draw/view and 1,472 tris/view.
    const sparkleFanAllowed = !inXr && isXrBudgetFeatureAllowed(this.xrBudgetFallbackStep, 'mirrorSparkleFan');
    const confettiAllowed = !inXr || (this.isFeatureAllowedInXr('confetti') && !this.xrConfettiTriangleDisabled);
    if (this.heightHazeEnabled) {
      this.heightHazeUniforms.uHeightHazeTime.value = input.timeSec;
      this.heightHazeUniforms.uHeightHazeRho0.value = input.blackout ? 0.012 : (0.010 + input.effHaze * 0.024);
      this.heightHazeUniforms.uHeightHazeColor.value.copy(this.host.fog.color);
      const z = this.getActiveLedZones(input.blackout, input.previewMaster);
      if (z) {
        this.heightHazeUniforms.uHeightHazeLedTint.value.setRGB(
          (z[0].x + z[1].x + z[2].x + z[3].x) * 0.25,
          (z[0].y + z[1].y + z[2].y + z[3].y) * 0.25,
          (z[0].z + z[1].z + z[2].z + z[3].z) * 0.25,
        );
      } else {
        this.heightHazeUniforms.uHeightHazeLedTint.value.setRGB(0, 0, 0);
      }
    }
    const phonesOn = !this.sectionEffects || this.sectionEffects.phones === true;
    const embeddedActive =
      phonesOn &&
      this.balladPhonesEnabled &&
      (this.phoneOwnerMode === 'embedded' || this.phoneOwnerMode === 'hybrid') &&
      !input.blackout &&
      input.previewMaster > 0.001;
    this.concertPhoneGlowUniform.value = embeddedActive ? input.previewMaster * 0.48 : 0;
    const legacyPhonesAllowed =
      phonesOn && legacyPhonesAllowedByBudget && (this.phoneOwnerMode === 'legacy' || this.phoneOwnerMode === 'hybrid');
    this.balladPhones?.update(input.timeSec, input.previewMaster, input.blackout, legacyPhonesAllowed);
    const wbOk = this.wristbandsAllowed();
    if (wbOk && this.wristbandsEnabled && !this.wristbands && !this.wbLoading) {
      void this.setWristbandsEnabled(true);
    }
    this.wristbands?.update({
      timeSec: input.timeSec,
      dt: input.dt,
      previewMaster: input.previewMaster,
      blackout: input.blackout,
      allowed: wbOk && (!inXr || this.isFeatureAllowedInXr('wristbands')),
      beat: input.beat ?? input.timeSec * 2,
      armLift: this.lastArmLift,
      primaryR: input.primaryR ?? 1,
      primaryG: input.primaryG ?? 1,
      primaryB: input.primaryB ?? 1,
      accentR: input.accentR ?? 1,
      accentG: input.accentG ?? 1,
      accentB: input.accentB ?? 1,
      frontZ: (this.host.getCurrentRig()?.stageDepth ?? 10) / 2,
      reducedMotion: input.reducedMotion,
    });
    if (this.reflectionSystem && this.mirrorBallEnabled) {
      this.mirrorBeamView.length = 0;
      const ballOn = !this.sectionEffects || this.sectionEffects.mirrorBall === true;
      const limit = ballOn ? Math.min(input.beams.length, this.mirrorBeamPool.length) : 0;
      let anyLight = false;
      for (let i = 0; i < limit; i++) {
        const fx = input.beams[i];
        if (fx.root.visible && fx.lastPreviewIntensity > 0.05) anyLight = true;
        if (!fx.root.visible || fx.type !== 'beam' || fx.lastPreviewIntensity <= 0.05) continue;
        const slope = fx.frustum?.slope ?? ((fx.optics.farRadius - fx.optics.nearRadius) * fx.lastZoomScale) / Math.max(1, fx.optics.length);
        const beamDeg = 2 * THREE.MathUtils.radToDeg(Math.atan(Math.max(0.005, slope)));
        const slot = this.mirrorBeamPool[this.mirrorBeamView.length];
        slot.id = fx.unitId;
        slot.originX = fx.lastWorldX + fx.lastAimX * fx.lensOffsetY;
        slot.originY = fx.lastWorldY + fx.lastAimY * fx.lensOffsetY;
        slot.originZ = fx.lastWorldZ + fx.lastAimZ * fx.lensOffsetY;
        slot.axisX = fx.lastAimX;
        slot.axisY = fx.lastAimY;
        slot.axisZ = fx.lastAimZ;
        slot.lensRadius = fx.frustum?.nearRadius ?? fx.optics.nearRadius * fx.lastZoomScale;
        slot.slope = slope;
        slot.beamAngleDeg = beamDeg;
        slot.intensity = fx.lastPreviewIntensity * fx.optics.fluxRatio;
        slot.r = fx.lastPreviewR;
        slot.g = fx.lastPreviewG;
        slot.b = fx.lastPreviewB;
        this.mirrorBeamView.push(slot);
      }
      // The ball hangs above every rigged head, so it gets a small spotlight of its own.
      const pin = this.mirrorBeamPool[this.mirrorBeamView.length];
      if (anyLight && pin && (!inXr || this.host.isXrShowEngine?.()) && this.host.renderTier === 'high') {
        pin.id = 'mirror-ball-spot';
        pin.originX = this.mirrorBallCenter.x + 3.2;
        pin.originY = this.mirrorBallCenter.y - 0.6;
        pin.originZ = this.mirrorBallCenter.z + 3;
        pin.axisX = -0.723;
        pin.axisY = 0.136;
        pin.axisZ = -0.678;
        pin.lensRadius = 0.05;
        pin.slope = 0.03;
        pin.beamAngleDeg = 4;
        pin.intensity = 0.5;
        pin.r = 1;
        pin.g = 0.93;
        pin.b = 0.82;
        this.mirrorBeamView.push(pin);
      }
      this.reflectionSystem.update(
        input.reducedMotion ? 0 : input.dt,
        this.mirrorBeamView,
        input.previewMaster,
        input.blackout,
        inXr,
        input.effHaze,
        mirrorBallAllowed,
        sparkleFanAllowed,
      );
    }

    if (this.confettiSystem) {
      let ageSeconds = -1;
      let enabled = false;
      if (this.timelineConfettiBurst && this.timelineConfettiBurst.active) {
        enabled = true;
        ageSeconds = this.timelineConfettiBurst.running
          ? this.timelineConfettiBurst.ageSeconds + Math.max(0, input.timeSec - this.timelineConfettiBurst.capturedAtTimeSec)
          : this.timelineConfettiBurst.ageSeconds;
      } else if (this.confettiEnabled) {
        enabled = true;
        if (this.activeDetroitActId !== null && this.detroitConfettiSectionAge !== null) {
          ageSeconds = Math.max(0.016, this.detroitConfettiSectionAge);
        } else if (this.ownStageSectionAge !== null) {
          ageSeconds = Math.max(0.016, this.ownStageSectionAge);
        } else {
          if (this.liveConfettiNeedsStart || this.liveConfettiStartSec === null) {
            this.liveConfettiStartSec = input.timeSec;
            this.liveConfettiNeedsStart = false;
          }
          ageSeconds = Math.max(0.016, input.timeSec - this.liveConfettiStartSec);
        }
      }
      const cf = this.confettiFrameScratch;
      cf.ageSeconds = ageSeconds;
      cf.enabled = enabled;
      cf.blackout = input.blackout;
      cf.allowedInCurrentXrMode = confettiAllowed;
      cf.stagePower = input.stagePower ?? input.previewMaster;
      cf.primaryR = input.primaryR ?? 1;
      cf.primaryG = input.primaryG ?? 1;
      cf.primaryB = input.primaryB ?? 1;
      cf.accentR = input.accentR ?? 1;
      cf.accentG = input.accentG ?? 1;
      cf.accentB = input.accentB ?? 1;
      cf.ambientGain = input.ambientGain ?? input.previewMaster;
      cf.activeTier = inXr ? 'xr' : this.host.renderTier;
      cf.maxInstances = inXr && this.xrConfettiCapacityScale < 1
        ? Math.max(100, Math.round(800 * this.xrConfettiCapacityScale))
        : undefined;
      this.confettiSystem.update(cf);
    }
  }

  public getDiagnostics() {
    return {
      gobos: {
        enabled: this.goboEnabled,
        allocated: this.goboTextures !== null,
        mode: this.goboTextures?.mode ?? null,
        slot: this.defaultGoboSlot,
        byteLength: this.goboTextures?.byteLength ?? 0,
      },
      opticalScenery: this.opticalScenery?.getStats() ?? {
        presetId: this.opticalSceneryPreset,
        active: false,
        ledSurfaceCount: 0,
        scrimCount: 0,
        velvetCount: 0,
        hasCyclorama: false,
        hasPerimeterSkirt: false,
        velvetTextureAllocated: false,
        spillSource: 'blackout' as const,
        spillGain: 0,
      },
      venueGrounding: {
        enabled: this.isEffectiveVenueGroundingEnabled(),
        authoredEnabled: this.authoredVenueGroundingEnabled,
        presetRequested: this.desktopPresetContactGrounding,
        contactShadows: this.contactShadows?.getActiveCount() ?? 0,
        trimSheetsAllocated: this.archTrimPair !== null,
      },
      heightHaze: {
        enabled: this.heightHazeEnabled,
        singleHazeOwner: this.heightHazeEnabled ? this.host.scene.fog === null : this.host.scene.fog === this.host.fog,
      },
      balladPhones: {
        enabled: this.balladPhonesEnabled,
        owner: this.phoneOwnerMode,
        activeCount: this.balladPhones?.getActiveCount() ?? 0,
        embeddedCount: this.concertPhoneGlowUniform.value > 0.001 ? this.embeddedPhoneCount : 0,
      },
      wristbands: {
        enabled: this.wristbandsEnabled,
        activeCount: this.wristbands?.getActiveCount() ?? 0,
        mix: { ...(this.wristbands?.getMix() ?? { wave: 0, wash: 0, sparkle: 0, base: 0 }) },
      },
      mirrorBall: this.reflectionSystem?.getStats() ?? {
        active: false,
        facetCount: 0,
        sphereTriangles: 0,
        activeBeamCount: 0,
        effectiveRpm: 0,
        hasStaticCubemap: false,
        hasAerialSparkleFan: false,
      },
      pixelFx: {
        loaded: this.pixelFxEngine !== null,
        effect: this.activePixelFx.effect,
        speedHz: this.activePixelFx.speedHz,
        target: this.activePixelFx.target,
        limited: this.pixelFxAnyLimited,
      },
      curtainBlades: this.curtainBladeBatch?.getStats() ?? {
        capacity: 64,
        activeBars: 0,
        trianglesPerBar: 40,
        submittedTriangles: 0,
      },
      confetti: this.confettiSystem?.getStats() ?? {
        tier: this.host.hasWebXrLease() ? 'xr' : this.host.renderTier,
        capacity: this.host.hasWebXrLease() ? 800 : this.host.renderTier === 'low' ? 1200 : 4000,
        activeInstances: 0,
        submittedTriangles: 0,
        textures: 0 as const,
        emissive: 0 as const,
        ageSeconds: 0,
      },
      xrBudgetFallbackStep: this.xrBudgetFallbackStep,
      detroitActId: this.activeDetroitActId,
      detroitArmLiftCurveId: this.activeDetroitActId
        ? (DETROIT_ACT_PROGRAMS[this.activeDetroitActId]?.armLiftCurve.id ?? null)
        : null,
    };
  }

  public dispose(): void {
    this.opticalScenery?.dispose();
    this.opticalScenery = null;
    this.contactShadows?.dispose();
    this.contactShadows = null;
    const mats = this.host.mats;
    if (this.archTrimPair && this.venueGroundingModule) {
      if (mats) this.venueGroundingModule.detachArchitecturalTrimHook(mats.darkSteel);
      this.archTrimPair.dispose();
      this.archTrimPair = null;
    }
    if (this.heightHazeEnabled) {
      if (mats) {
        for (const mat of this.getHeightHazeReceivers()) detachHeightHazeHook(mat);
      }
      this.heightHazeEnabled = false;
    }
    this.balladPhones?.dispose();
    this.balladPhones = null;
    this.wristbandGen++;
    this.wbLoading = false;
    this.wristbands?.dispose();
    this.wristbands = null;
    this.phoneReconcileGen++;
    this.reflectionSystem?.dispose();
    this.reflectionSystem = null;
    this.goboTextures?.dispose();
    this.goboTextures = null;
    if (this.curtainBladeBatch) {
      this.host.scene.remove(this.curtainBladeBatch.mesh);
      this.curtainBladeBatch.dispose();
      this.curtainBladeBatch = null;
    }
    this.pixelFxEngine?.reset();
    this.pixelFxEngine = null;
    this.pixelFxOut = null;
    this.confettiGen++;
    this.confettiSystem?.dispose();
    this.confettiSystem = null;
  }
}
