import {
  getVerifiedFixtureProfile,
  resolveVerifiedBeamFieldDeg,
  type VerifiedFixtureProfile,
} from '../data/verifiedFixtureCatalog';
import { computeBeamFieldProfile, type BeamFieldProfileParams } from './fixtureOpticsModel';

export type ResolvedBeamProfileProvenance =
  | 'authored-override'
  | 'datasheet'
  | 'visual-preset'
  | 'estimated-legacy';

export interface ResolvedBeamProfile {
  readonly beamRatio: number;
  readonly fieldRatio: number;
  readonly exponent: number;
  readonly cutoffSlope: number;
  readonly beamDeg: number;
  readonly fieldDeg: number;
  readonly cutoffDeg: number;
  readonly provenance: ResolvedBeamProfileProvenance;
  readonly profileParams: BeamFieldProfileParams;
}

export interface BeamProfileQuery {
  readonly catalogId?: string;
  readonly fixtureType: 'beam' | 'wash';
  readonly zoom01: number;
  /** Authoritative authored beam angle override (from GDTF/unit/calibrated optics) takes strict precedence. */
  readonly authoredBeamDeg?: number;
  readonly authoredFieldDeg?: number;
  readonly authoredCutoffDeg?: number;
  /** Legacy estimated base beam angle when no catalogId or authored override exists. */
  readonly legacyBeamDeg?: number;
}

export interface MutableBeamProfileOutput {
  beamRatio: number;
  fieldRatio: number;
  exponent: number;
  cutoffSlope: number;
}

const LN10_OVER_LN2 = Math.log(Math.log(10) / Math.LN2);
const DEG2RAD = Math.PI / 180;

/**
 * Zero-allocation hot-loop beam/field profile writer used per moving fixture inside StageEngine.
 * Uses identical precedence and exact math as `resolveTouringBeamProfile`.
 */
export function resolveTouringBeamProfileInto(
  catalogId: string | undefined,
  fixtureType: 'beam' | 'wash',
  zoom01: number,
  authoredBeamDeg: number | undefined,
  legacyBeamDeg: number | undefined,
  out: MutableBeamProfileOutput,
): void {
  const z = Number.isFinite(zoom01) ? Math.max(0, Math.min(1, zoom01)) : 0.5;
  let rawBeamDeg: number;
  let rawFieldDeg: number | undefined;
  let rawCutoffDeg: number | undefined;

  if (authoredBeamDeg !== undefined && Number.isFinite(authoredBeamDeg) && authoredBeamDeg > 0.1 && authoredBeamDeg < 170) {
    rawBeamDeg = authoredBeamDeg;
    rawFieldDeg = Math.min(172, authoredBeamDeg * (fixtureType === 'wash' ? 1.55 : 1.28));
  } else {
    const profile = getVerifiedFixtureProfile(catalogId);
    if (profile) {
      const bSpec = profile.angles.beam;
      const fSpec = profile.angles.field;
      const cSpec = profile.angles.cutoff;
      if (bSpec && bSpec.narrowDeg !== null && bSpec.wideDeg !== null && fSpec && fSpec.narrowDeg !== null && fSpec.wideDeg !== null) {
        const minSafe = bSpec.safeMathMinDeg ?? 0.4;
        rawBeamDeg = Math.max(minSafe, bSpec.narrowDeg + (bSpec.wideDeg - bSpec.narrowDeg) * z);
        rawFieldDeg = Math.max(rawBeamDeg + 0.5, fSpec.narrowDeg + (fSpec.wideDeg - fSpec.narrowDeg) * z);
        rawCutoffDeg = cSpec && cSpec.narrowDeg !== null && cSpec.wideDeg !== null
          ? Math.max(rawFieldDeg + 0.5, cSpec.narrowDeg + (cSpec.wideDeg - cSpec.narrowDeg) * z)
          : Math.min(170, rawFieldDeg * 1.15);
      } else if (bSpec && bSpec.narrowDeg !== null && bSpec.wideDeg !== null) {
        const minSafe = bSpec.safeMathMinDeg ?? 0.4;
        rawBeamDeg = Math.max(minSafe, bSpec.narrowDeg + (bSpec.wideDeg - bSpec.narrowDeg) * z);
        const fRatio = profile.id === 'claypaky-sharpy' ? (1 / 0.85) : 1.3;
        rawFieldDeg = Math.min(165, Math.max(rawBeamDeg + 0.5, rawBeamDeg * fRatio));
        rawCutoffDeg = Math.min(172, rawFieldDeg * 1.12);
      } else {
        rawBeamDeg = 18;
        rawFieldDeg = 28;
        rawCutoffDeg = 34;
      }
    } else {
      const base = legacyBeamDeg !== undefined && Number.isFinite(legacyBeamDeg) && legacyBeamDeg > 0.2
        ? legacyBeamDeg
        : (fixtureType === 'wash' ? 14 + z * 34 : 2.5 + z * 11);
      rawBeamDeg = Math.max(0.4, Math.min(160, base));
      rawFieldDeg = Math.min(174, rawBeamDeg * (fixtureType === 'wash' ? 1.62 : 1.28));
    }
  }

  // Mirror computeBeamFieldProfile guards identically with zero allocations.
  const validBeam = Number.isFinite(rawBeamDeg) && rawBeamDeg > 0.1 && rawBeamDeg < 170;
  const beamDeg = validBeam ? rawBeamDeg : 10;
  const hasDistinctField =
    rawFieldDeg !== undefined &&
    Number.isFinite(rawFieldDeg) &&
    rawFieldDeg > beamDeg + 0.15 &&
    rawFieldDeg < 176;
  const fieldDeg = hasDistinctField ? rawFieldDeg! : Math.min(175, beamDeg * 1.35);
  const validCutoff =
    rawCutoffDeg !== undefined &&
    Number.isFinite(rawCutoffDeg) &&
    rawCutoffDeg > fieldDeg + 0.1 &&
    rawCutoffDeg < 178;
  const cutoffDeg = validCutoff ? rawCutoffDeg! : Math.min(178, fieldDeg * 1.15);

  const tanHalfBeam = Math.tan(beamDeg * 0.5 * DEG2RAD);
  const tanHalfField = Math.tan(fieldDeg * 0.5 * DEG2RAD);
  const tanHalfCutoff = Math.tan(cutoffDeg * 0.5 * DEG2RAD);
  const ratio = tanHalfField / Math.max(1e-6, tanHalfBeam);
  const rawP = ratio > 1.001 ? LN10_OVER_LN2 / Math.log(ratio) : 2.0;
  const exponent = Number.isFinite(rawP) ? Math.min(24, Math.max(0.5, rawP)) : 2.0;
  const denom = Math.max(1e-6, tanHalfCutoff);
  out.beamRatio = Math.min(0.92, Math.max(0.05, tanHalfBeam / denom));
  out.fieldRatio = Math.min(0.96, Math.max(0.08, tanHalfField / denom));
  out.exponent = exponent;
  out.cutoffSlope = tanHalfCutoff;
}

/**
 * Lazy-loaded photometric beam/field profile resolver (B1).
 *
 * Precedence order (strictly non-destructive):
 *  1. Authored fixture optics override (unit/GDTF calibration) -> `'authored-override'`
 *  2. Verified touring catalog profile (`verifiedFixtureCatalog.ts`) -> `'datasheet'` or `'visual-preset'`
 *  3. Legacy fixtures without catalog IDs (e.g. legacy Arena rig) -> `'estimated-legacy'`
 */
export function resolveTouringBeamProfile(query: BeamProfileQuery): ResolvedBeamProfile {
  const z = Number.isFinite(query.zoom01) ? Math.max(0, Math.min(1, query.zoom01)) : 0.5;

  if (
    query.authoredBeamDeg !== undefined &&
    Number.isFinite(query.authoredBeamDeg) &&
    query.authoredBeamDeg > 0.1 &&
    query.authoredBeamDeg < 170
  ) {
    const fieldDeg =
      query.authoredFieldDeg !== undefined &&
      Number.isFinite(query.authoredFieldDeg) &&
      query.authoredFieldDeg > query.authoredBeamDeg + 0.15
        ? query.authoredFieldDeg
        : Math.min(172, query.authoredBeamDeg * (query.fixtureType === 'wash' ? 1.55 : 1.28));
    const params = computeBeamFieldProfile(query.authoredBeamDeg, fieldDeg, query.authoredCutoffDeg);
    return packResolved(params, 'authored-override');
  }

  const catalogProfile: VerifiedFixtureProfile | null = getVerifiedFixtureProfile(query.catalogId);
  if (catalogProfile) {
    const resolved = resolveVerifiedBeamFieldDeg(catalogProfile, z, 'beam');
    const params = computeBeamFieldProfile(resolved.beamDeg, resolved.fieldDeg, resolved.cutoffDeg);
    return packResolved(params, resolved.provenance);
  }

  // Explicit estimated fallback for legacy fixtures lacking catalog IDs (e.g. Arena World Tour Rig).
  const fallbackBase =
    query.legacyBeamDeg !== undefined && Number.isFinite(query.legacyBeamDeg) && query.legacyBeamDeg > 0.2
      ? query.legacyBeamDeg
      : query.fixtureType === 'wash'
        ? 14 + z * 34
        : 2.5 + z * 11;
  const clampedBeam = Math.max(0.4, Math.min(160, fallbackBase));
  const fieldSpread = query.fixtureType === 'wash' ? 1.62 : 1.28;
  const params = computeBeamFieldProfile(clampedBeam, Math.min(174, clampedBeam * fieldSpread));
  return packResolved(params, 'estimated-legacy');
}

/**
 * Compute widest-cutoff render-only aerial support slope (`tan(cutoffMax / 2)`) for a fixture,
 * keeping `aerialSupport` strictly separate from `fx.frustum` (lux / beam pools).
 */
export function resolveWidestAerialCutoffSlope(
  catalogId: string | undefined,
  fixtureType: 'beam' | 'wash',
  authoredWideBeamDeg?: number,
): number {
  const wide = resolveTouringBeamProfile({
    catalogId,
    fixtureType,
    zoom01: 1,
    authoredBeamDeg: authoredWideBeamDeg,
  });
  return wide.cutoffSlope;
}

function packResolved(
  params: BeamFieldProfileParams,
  provenance: ResolvedBeamProfileProvenance,
): ResolvedBeamProfile {
  const denom = Math.max(1e-6, params.tanHalfCutoff);
  return {
    beamRatio: Math.min(0.92, Math.max(0.05, params.tanHalfBeam / denom)),
    fieldRatio: Math.min(0.96, Math.max(0.08, params.tanHalfField / denom)),
    exponent: params.exponent,
    cutoffSlope: params.tanHalfCutoff,
    beamDeg: params.beamDeg,
    fieldDeg: params.fieldDeg,
    cutoffDeg: params.cutoffDeg,
    provenance,
    profileParams: params,
  };
}
