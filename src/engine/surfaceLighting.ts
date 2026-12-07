import type { RenderTier } from './hardwareMaterials';
import type { FixtureMotion } from './fixtureModels';
import type { QualityPresentationExtras } from './qualityPolicy';

export const DESKTOP_LED_HDR_EMISSIVE_GAIN = 1.6;
export const DEFAULT_LED_EMISSIVE_GAIN = 1.0;
export const FIXTURE_PROXY_COUNT = 2;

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

export interface FixtureProxyCandidate {
  readonly unitId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly isFloor: boolean;
  readonly type: 'beam' | 'wash';
  readonly motion: FixtureMotion;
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

function compareProxyOrder(a: FixtureProxyCandidate, b: FixtureProxyCandidate): number {
  if (Math.abs(a.x - b.x) > 1e-4) return a.x - b.x;
  if (Math.abs(a.z - b.z) > 1e-4) return a.z - b.z;
  return a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0;
}

/**
 * DL2: Rig-stable fixture proxy binding computed ONLY on structural rig commit.
 * Chooses up to 2 eligible, spatially separated moving-head units with deterministic tie-breaking,
 * avoiding per-frame brightness re-ranking flicker and adding zero new lights.
 */
export function selectStableFixtureProxies(
  candidates: readonly FixtureProxyCandidate[],
): string[] {
  if (candidates.length === 0) return [];

  const overheadMoving = candidates.filter((c) => !c.isFloor && c.motion !== 'fixed');
  const overhead = overheadMoving.length >= FIXTURE_PROXY_COUNT
    ? overheadMoving
    : candidates.filter((c) => !c.isFloor);
  const moving = overhead.length >= FIXTURE_PROXY_COUNT
    ? overhead
    : candidates.filter((c) => c.motion !== 'fixed');
  const pool = moving.length >= FIXTURE_PROXY_COUNT ? moving : candidates;

  if (pool.length === 1) return [pool[0].unitId];

  let bestScore = -Infinity;
  let bestFirst: FixtureProxyCandidate | null = null;
  let bestSecond: FixtureProxyCandidate | null = null;

  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const orderedFirst = compareProxyOrder(pool[i], pool[j]) <= 0 ? pool[i] : pool[j];
      const orderedSecond = orderedFirst === pool[i] ? pool[j] : pool[i];

      const sepX = Math.abs(orderedSecond.x - orderedFirst.x);
      const sepXZ = Math.hypot(orderedSecond.x - orderedFirst.x, orderedSecond.z - orderedFirst.z);
      const oppositeSides = orderedFirst.x < -0.25 && orderedSecond.x > 0.25 ? 1 : 0;
      const washBonus = (orderedFirst.type === 'wash' ? 0.5 : 0) + (orderedSecond.type === 'wash' ? 0.5 : 0);
      const symmetryPenalty = Math.abs((orderedFirst.x + orderedSecond.x) * 0.5) * 0.35;
      const score = Math.min(sepX, 20) + Math.min(sepXZ, 24) * 0.25 + oppositeSides * 4.5 + washBonus - symmetryPenalty;
      const qScore = Math.round(score * 1e4);

      const better = qScore > bestScore || (
        qScore === bestScore &&
        bestFirst !== null &&
        bestSecond !== null &&
        (
          orderedFirst.unitId < bestFirst.unitId ||
          (orderedFirst.unitId === bestFirst.unitId && orderedSecond.unitId < bestSecond.unitId)
        )
      );
      if (bestFirst === null || better) {
        bestScore = qScore;
        bestFirst = orderedFirst;
        bestSecond = orderedSecond;
      }
    }
  }

  return bestFirst && bestSecond ? [bestFirst.unitId, bestSecond.unitId] : [];
}

/**
 * DL2: Pure zero-allocation per-frame SpotLight proxy update from a bound fixture's committed lens pose,
 * aim axis, color, zoom, and governed preview intensity.
 */
export function computeFixtureProxySpotParams(
  sample: FixtureProxyFrameSample,
  out: MutableFixtureProxySpotParams,
): void {
  const reach = clamp(sample.opticsLength, 6, 32);
  const lensX = sample.worldX + sample.aimX * sample.lensOffsetY;
  const lensY = sample.worldY + sample.aimY * sample.lensOffsetY;
  const lensZ = sample.worldZ + sample.aimZ * sample.lensOffsetY;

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
    out.ambientIntensity = LEGACY_HOUSE_AMBIENT_INTENSITY * curve * safeRoom * safeAmbient;
    out.environmentIntensity = LEGACY_ENVIRONMENT_INTENSITY * curve * safeRoom * safeAmbient;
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
  readonly selectStableFixtureProxies: typeof selectStableFixtureProxies;
  readonly computeFixtureProxySpotParams: typeof computeFixtureProxySpotParams;
  readonly createMutableFixtureProxySpotParams: typeof createMutableFixtureProxySpotParams;
  readonly createShowCoupledFillEnvelope: () => ShowCoupledFillEnvelope;
  readonly createMutableShowCoupledFillOutput: typeof createMutableShowCoupledFillOutput;
  readonly resolveLedEmissiveGain: typeof resolveLedEmissiveGain;
}

export const surfaceLightingRuntime: SurfaceLightingRuntime = Object.freeze({
  selectStableFixtureProxies,
  computeFixtureProxySpotParams,
  createMutableFixtureProxySpotParams,
  createShowCoupledFillEnvelope: () => new ShowCoupledFillEnvelope(),
  createMutableShowCoupledFillOutput,
  resolveLedEmissiveGain,
});

