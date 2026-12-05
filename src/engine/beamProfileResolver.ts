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
    const mode = query.fixtureType === 'wash' ? 'beam' : 'beam';
    const resolved = resolveVerifiedBeamFieldDeg(catalogProfile, z, mode);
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
