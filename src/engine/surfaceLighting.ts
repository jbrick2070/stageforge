import type { RenderTier } from './hardwareMaterials';
import type { BeamDeckUniforms } from './beamDecks';
import type { QualityPresentationExtras } from './qualityPolicy';

export const DESKTOP_LED_HDR_EMISSIVE_GAIN = 1.25;
export const DEFAULT_LED_EMISSIVE_GAIN = 1.0;
export const LEGACY_HOUSE_AMBIENT_INTENSITY = 0.36;
export const LEGACY_ENVIRONMENT_INTENSITY = 0.55;

export const LEGACY_SIDE_FILL_COLOR = 0xffdad0;
export const LEGACY_SIDE_FILL_DISTANCE = 27;
export const LEGACY_SIDE_FILL_ANGLE = 0.68;
export const LEGACY_SIDE_FILL_PENUMBRA = 0.85;
export const LEGACY_SIDE_FILL_DECAY = 1.55;

export const DEFAULT_QUALITY_PRESENTATION: Readonly<QualityPresentationExtras> = Object.freeze({
  fixtureProxies: false,
  showCoupledFill: false,
  ledHdrGain: false,
  contactGrounding: false,
});

interface FixtureProxyCandidate {
  readonly lastPreviewIntensity: number;
  readonly lastWorldX: number;
  readonly lastWorldY: number;
  readonly lastWorldZ: number;
  readonly lastAimX: number;
  readonly lastAimY: number;
  readonly lastAimZ: number;
  readonly lensOffsetY: number;
  readonly optics: { readonly fluxRatio: number; readonly length: number };
}

export interface FixtureProxyFrameSample {
  readonly visible: boolean;
  readonly type: 'beam' | 'wash';
  readonly worldX: number;
  readonly worldY: number;
  readonly worldZ: number;
  readonly aimX: number;
  readonly aimY: number;
  readonly aimZ: number;
  readonly lensOffsetY: number;
  readonly opticsLength: number;
  readonly opticsFarRadius: number;
  readonly fluxRatio: number;
  readonly zoomScale: number;
  readonly previewR: number;
  readonly previewG: number;
  readonly previewB: number;
  readonly previewIntensity: number;
  readonly previewMaster: number;
  readonly previewBlinder: number;
  readonly roomGain: number;
  readonly blackout: boolean;
}

export interface MutableFixtureProxySpotParams {
  posX: number;
  posY: number;
  posZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  r: number;
  g: number;
  b: number;
  angle: number;
  penumbra: number;
  distance: number;
  decay: number;
  intensity: number;
}

export function createMutableFixtureProxySpotParams(): MutableFixtureProxySpotParams {
  return {
    posX: 0,
    posY: 8,
    posZ: 0,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    r: 1,
    g: 1,
    b: 1,
    angle: LEGACY_SIDE_FILL_ANGLE,
    penumbra: LEGACY_SIDE_FILL_PENUMBRA,
    distance: LEGACY_SIDE_FILL_DISTANCE,
    decay: LEGACY_SIDE_FILL_DECAY,
    intensity: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Retain grounded, lit incumbents until a challenger has a 20% brightness advantage. */
export function selectFixtureProxies<T extends FixtureProxyCandidate>(
  candidates: readonly T[],
  selected: [T | null, T | null],
  decks: BeamDeckUniforms,
): void {
  let first: T | null = null;
  let second: T | null = null;
  let firstScore = 0;
  let secondScore = 0;
  for (const fx of candidates) {
    if (fx.lastPreviewIntensity <= 0.001 || fx.lastAimY >= -1e-4) continue;
    const incumbent = fx === selected[0] || fx === selected[1];
    const score = fx.lastPreviewIntensity * fx.optics.fluxRatio * (incumbent ? 1.2 : 1);
    if (score <= secondScore || !Number.isFinite(landingDistance(
      fx.lastWorldX + fx.lastAimX * fx.lensOffsetY,
      fx.lastWorldY + fx.lastAimY * fx.lensOffsetY,
      fx.lastWorldZ + fx.lastAimZ * fx.lensOffsetY,
      fx.lastAimX, fx.lastAimY, fx.lastAimZ, fx.optics.length, decks,
    ))) continue;
    if (score > firstScore) {
      second = first;
      secondScore = firstScore;
      first = fx;
      firstScore = score;
    } else {
      second = fx;
      secondScore = score;
    }
  }

  // Keep the same spotlight slot when the two retained fixtures trade rank.
  if ((first && first === selected[1]) || (second && second === selected[0])) {
    selected[0] = second;
    selected[1] = first;
  } else {
    selected[0] = first;
    selected[1] = second;
  }
}

function landingDistance(
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  maxDistance: number, decks: BeamDeckUniforms,
): number {
  if (dy >= -1e-4) return Infinity;
  const floor = -oy / dy;
  let nearest = floor > 0 && floor <= maxDistance ? floor : Infinity;
  const rects = decks.uDeckRects.value;
  for (let i = 0; i < rects.length; i++) {
    const t = (decks.uDeckHeights.value[i] - oy) / dy;
    if (t <= 0 || t > maxDistance || t >= nearest) continue;
    const x = ox + dx * t;
    const z = oz + dz * t;
    const { x: minX, y: minZ, z: maxX, w: maxZ } = rects[i];
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) nearest = t;
  }
  return nearest;
}

/**
 * DL2: Pure zero-allocation per-frame SpotLight proxy update from a bound fixture's committed lens pose,
 * aim axis, color, zoom, and governed preview intensity.
 */
export function computeFixtureProxySpotParams(
  sample: FixtureProxyFrameSample,
  out: MutableFixtureProxySpotParams,
  decks: BeamDeckUniforms,
): void {
  const lensX = sample.worldX + sample.aimX * sample.lensOffsetY;
  const lensY = sample.worldY + sample.aimY * sample.lensOffsetY;
  const lensZ = sample.worldZ + sample.aimZ * sample.lensOffsetY;

  const reach = Math.min(sample.opticsLength, landingDistance(lensX, lensY, lensZ,
    sample.aimX, sample.aimY, sample.aimZ, sample.opticsLength, decks));

  out.posX = lensX;
  out.posY = lensY;
  out.posZ = lensZ;
  out.targetX = lensX + sample.aimX * reach;
  out.targetY = lensY + sample.aimY * reach;
  out.targetZ = lensZ + sample.aimZ * reach;

  const farR = Math.max(0.4, sample.opticsFarRadius * Math.max(0.25, sample.zoomScale));
  const halfAngle = Math.atan2(farR, Math.max(1, sample.opticsLength));
  out.angle = clamp(halfAngle + 0.08, 0.18, 0.92);
  out.penumbra = sample.type === 'wash' ? 0.84 : 0.55;
  out.distance = clamp(sample.opticsLength * 1.45, 24, 48);
  out.decay = LEGACY_SIDE_FILL_DECAY;

  const dark = sample.blackout || sample.previewMaster <= 0.001;
  if (dark) {
    out.r = 1;
    out.g = 1;
    out.b = 1;
    out.intensity = 0;
    return;
  }

  const fixtureLit = sample.visible && sample.previewIntensity > 0.001;
  if (!fixtureLit) {
    out.r = 1;
    out.g = 1;
    out.b = 1;
    out.intensity = 0;
    return;
  }

  const hasRgb = Math.max(sample.previewR, sample.previewG, sample.previewB) > 1e-4;
  out.r = hasRgb ? sample.previewR : 1;
  out.g = hasRgb ? sample.previewG : 1;
  out.b = hasRgb ? sample.previewB : 1;

  const fluxWeight = clamp(sample.fluxRatio, 0.6, 1.5);
  const clampedPreview = Math.min(1.6, Math.max(0, sample.previewIntensity));
  out.intensity = (clampedPreview * 145 * fluxWeight + Math.max(0, sample.previewBlinder) * 45) * Math.max(0, sample.roomGain);
}

/**
 * The neutral front light on desktop and in the headset show. It has no distance falloff, so these are light levels
 * on the stage itself. `floorScale` turns the old fixed lamp's lowest level into the same light at the stage.
 */
export const STAGE_KEY = Object.freeze({ gain: 16, max: 8, blinder: 1, workLight: 4, penumbra: 0.6, floorScale: 0.0115 });

export interface StageKeyPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly angle: number;
}

/** Out in front of the stage and above it, with a cone just wide enough for the deck. */
export function resolveStageKeyPose(width: number, depth: number, height: number): StageKeyPose {
  const position = [-width * 0.12, height + 11, depth / 2 + 14] as const;
  const target = [0, height + 1.2, -depth * 0.2] as const;
  const reach = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]);
  return { position, target, angle: Math.atan(((width / 2 + 1) * 1.1) / reach) };
}

export interface ShowCoupledFillStepInput {
  readonly dt: number;
  readonly enabled: boolean;
  readonly blackout: boolean;
  readonly previewMaster: number;
  readonly activeLightPower: number;
  readonly previewLedBright: number;
  readonly previewBlinder: number;
  readonly previewStrobeBarBright: number;
  readonly roomGain: number;
  readonly ambientGain: number;
  readonly hasCustomAmbience: boolean;
}

export interface MutableShowCoupledFillOutput {
  ambientIntensity: number;
  environmentIntensity: number;
  envelope: number;
  active: boolean;
}

export function createMutableShowCoupledFillOutput(): MutableShowCoupledFillOutput {
  return {
    ambientIntensity: LEGACY_HOUSE_AMBIENT_INTENSITY,
    environmentIntensity: LEGACY_ENVIRONMENT_INTENSITY,
    envelope: 1,
    active: false,
  };
}

/**
 * DL19: Bounded envelope scaling `houseAmbient` and `scene.environmentIntensity` from governed
 * show illumination. Guarantees instant darkening (exact 0, no 0.06 floor) on blackout/master 0
 * and governed rise during active show rendering with zero per-frame PMREM regeneration.
 */
export class ShowCoupledFillEnvelope {
  private value = 0;

  public reset(): void {
    this.value = 0;
  }

  public getValue(): number {
    return this.value;
  }

  public step(input: ShowCoupledFillStepInput, out: MutableShowCoupledFillOutput): void {
    const safeRoom = Math.max(0, input.roomGain);
    const safeAmbient = Math.max(0, input.ambientGain);
    const isDark = input.blackout || input.previewMaster <= 0.001;

    if (!input.enabled || input.hasCustomAmbience) {
      if (isDark && !input.hasCustomAmbience) {
        this.value = 0;
        out.ambientIntensity = 0;
        out.environmentIntensity = 0;
      } else {
        this.value = 1;
        out.ambientIntensity = LEGACY_HOUSE_AMBIENT_INTENSITY * safeRoom * safeAmbient;
        out.environmentIntensity = LEGACY_ENVIRONMENT_INTENSITY * safeRoom * safeAmbient;
      }
      out.envelope = this.value;
      out.active = false;
      return;
    }

    if (isDark) {
      this.value = 0;
      out.ambientIntensity = 0;
      out.environmentIntensity = 0;
      out.envelope = 0;
      out.active = true;
      return;
    }

    const strobeContrib = Math.min(1, Math.max(0, input.previewStrobeBarBright) / 3.8);
    const target = clamp(
      Math.max(0, input.activeLightPower) * 0.85 +
      Math.max(0, input.previewLedBright) * 0.55 +
      Math.max(0, input.previewBlinder) * 0.65 +
      strobeContrib * 0.35,
      0,
      1,
    );

    const dt = Number.isFinite(input.dt) ? Math.max(0, Math.min(0.25, input.dt)) : 0;
    if (target <= 0.001) {
      // Instant darkening when all governed emitters are off (no lingering grey floor).
      this.value = 0;
    } else if (target < this.value) {
      const fallAlpha = dt > 0 ? 1 - Math.exp(-dt * 14) : 1;
      this.value += (target - this.value) * fallAlpha;
    } else if (target > this.value) {
      const riseAlpha = dt > 0 ? 1 - Math.exp(-dt * 4.5) : 1;
      this.value += (target - this.value) * riseAlpha;
    }
    this.value = clamp(this.value, 0, 1);

    const curve = this.value <= 1e-4 ? 0 : Math.pow(this.value, 0.72);
    out.ambientIntensity = LEGACY_HOUSE_AMBIENT_INTENSITY * 0.9 * curve * safeRoom * safeAmbient;
    out.environmentIntensity = LEGACY_ENVIRONMENT_INTENSITY * 0.9 * curve * safeRoom * safeAmbient;
    out.envelope = this.value;
    out.active = true;
  }
}

/**
 * DL20: Independently reversible desktop-high LED emissive gain (1.6 on Balanced/Cinematic desktop-high;
 * 1.0 on low tier, XR, trueColour, reducedEffects, prefersReducedMotion, or Performance/compatibility path).
 */
export function resolveLedEmissiveGain(input: {
  readonly ledHdrGain: boolean;
  readonly tier: RenderTier;
  readonly xrActive: boolean;
  readonly trueColour: boolean;
  readonly reducedEffects: boolean;
  readonly prefersReducedMotion: boolean;
}): number {
  if (
    input.ledHdrGain &&
    input.tier === 'high' &&
    !input.xrActive &&
    !input.trueColour &&
    !input.reducedEffects &&
    !input.prefersReducedMotion
  ) {
    return DESKTOP_LED_HDR_EMISSIVE_GAIN;
  }
  return DEFAULT_LED_EMISSIVE_GAIN;
}

export interface SurfaceLightingRuntime {
  readonly selectFixtureProxies: typeof selectFixtureProxies;
  readonly computeFixtureProxySpotParams: typeof computeFixtureProxySpotParams;
  readonly createMutableFixtureProxySpotParams: typeof createMutableFixtureProxySpotParams;
  readonly createShowCoupledFillEnvelope: () => ShowCoupledFillEnvelope;
  readonly createMutableShowCoupledFillOutput: typeof createMutableShowCoupledFillOutput;
  readonly resolveLedEmissiveGain: typeof resolveLedEmissiveGain;
  readonly stageKey: typeof STAGE_KEY;
  readonly resolveStageKeyPose: typeof resolveStageKeyPose;
}

export const surfaceLightingRuntime: SurfaceLightingRuntime = Object.freeze({
  selectFixtureProxies,
  computeFixtureProxySpotParams,
  createMutableFixtureProxySpotParams,
  createShowCoupledFillEnvelope: () => new ShowCoupledFillEnvelope(),
  createMutableShowCoupledFillOutput,
  resolveLedEmissiveGain,
  stageKey: STAGE_KEY,
  resolveStageKeyPose,
});

