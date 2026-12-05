/**
 * Initial primary-source-evidenced touring fixture catalog (9 profiles).
 *
 * Rules:
 *  - Every numeric field keeps its exact measurement condition & provenance.
 *  - Unverified or mode-dependent quantities stay `null` rather than invented guesses.
 *  - Physical emitter count, independently controllable cells, and simplified render geometry
 *    are strictly separate fields (e.g. MAC Aura XB has zero individual pixel control, whereas
 *    MAC Aura XIP has 7 beam emitters + 12 aura filaments with mode-dependent pixel control).
 *  - Lazy-loaded outside `xr-show.html` static startup closure and registered in `scripts/xr-lazy-modules.mjs`.
 */

export type FixtureSourceType = 'led-rgbw' | 'led-hybrid-strobe' | 'discharge';
export type PhotometricKind =
  | 'fixture-output-lm'
  | 'integrating-sphere-lm'
  | 'goniophotometer-lm'
  | 'product-rating-lm'
  | 'unverified-pending';

export interface AngleSpec {
  readonly narrowDeg: number | null;
  readonly wideDeg: number | null;
  readonly kind: 'beam-50pct' | 'field-10pct' | 'cutoff' | 'marketed-zoom';
  /** Mathematical minimum renderable half/full cone angle when manufacturer markets 0 deg. */
  readonly safeMathMinDeg?: number;
  readonly notes?: string;
}

export interface FluxProvenance {
  readonly lumens: number | null;
  readonly kind: PhotometricKind;
  readonly condition: string;
  readonly peakCandela?: number | null;
  readonly illuminanceLux?: number | null;
  readonly illuminanceDistanceM?: number | null;
  readonly illuminanceBeamDeg?: number | null;
}

export interface FixtureCellArchitecture {
  /** Total physical LEDs / emitters inside the hardware. */
  readonly physicalEmitterDescription: string;
  /** Independently controllable DMX pixel/section cells (`0` when no individual pixel control exists). */
  readonly controllableCells: number;
  readonly hasIndividualPixelControl: boolean;
  readonly cellLayout:
    | 'single-aperture'
    | 'linear-bar'
    | 'hex-7'
    | 'hex-19'
    | 'aura-7-plus-12-filaments'
    | 'aura-cluster-no-pixel'
    | 'jdc-2x6-plates-plus-12-tube';
  /** Simplified low-tier aerial output model so face-cell color stays crisp without per-cell cones. */
  readonly lowTierAerialModel: 'single-cone' | 'curtain-blade' | 'two-macro-zones' | 'broad-wash-plus-tube-glare';
}

export interface VerifiedFixtureProfile {
  readonly id: string;
  readonly manufacturer: string;
  readonly model: string;
  readonly revision: string;
  readonly sourceType: FixtureSourceType;
  readonly sourceUrls: readonly string[];
  readonly accessedDate: string;
  readonly weightKg: number | null;
  readonly dimensionsMm: readonly [number, number, number] | null;
  readonly ipRating: string | null;
  readonly panRangeDeg: number | null;
  readonly tiltRangeDeg: number | null;
  readonly cctKelvin: number | null;
  readonly cri: number | null;
  readonly angles: {
    readonly beam: AngleSpec | null;
    readonly field: AngleSpec | null;
    readonly cutoff: AngleSpec | null;
    readonly marketedZoom?: AngleSpec | null;
    readonly perCellBeam?: AngleSpec | null;
    readonly perCellField?: AngleSpec | null;
    readonly spotModeZoom?: AngleSpec | null;
  };
  readonly photometry: readonly FluxProvenance[];
  readonly cells: FixtureCellArchitecture;
  readonly wheelFeatures: readonly string[];
  readonly visualPresetNotes: readonly string[];
  readonly pendingVerification: readonly string[];
}

export const VERIFIED_FIXTURE_CATALOG: readonly VerifiedFixtureProfile[] = Object.freeze([
  {
    id: 'glp-jdc1',
    manufacturer: 'GLP',
    model: 'JDC1',
    revision: 'manufacturer-product-sheet',
    sourceType: 'led-hybrid-strobe',
    sourceUrls: ['https://www.germanlightproducts.com/products/jdc1/'],
    accessedDate: '2026-12-05',
    weightKg: null,
    dimensionsMm: null,
    ipRating: null,
    panRangeDeg: null,
    tiltRangeDeg: 185,
    cctKelvin: null,
    cri: null,
    angles: {
      beam: null,
      field: null,
      cutoff: null,
    },
    photometry: [
      {
        lumens: null,
        kind: 'unverified-pending',
        condition: 'Proposed 74,330 lm all-on requires traceable manufacturer photometric document before calibration use.',
      },
    ],
    cells: {
      physicalEmitterDescription: '1,320 RGB LEDs + 216 white strobe LEDs',
      controllableCells: 24,
      hasIndividualPixelControl: true,
      cellLayout: 'jdc-2x6-plates-plus-12-tube',
      lowTierAerialModel: 'broad-wash-plus-tube-glare',
    },
    wheelFeatures: ['12 RGB plate sections (2x6)', '12 white strobe tube sections'],
    visualPresetNotes: ['24 visible section regions, broad wash representation + central tube anamorphic glare.'],
    pendingVerification: ['Traceable photometric document for all-on luminous flux.'],
  },
  {
    id: 'glp-impression-x4-bar-20',
    manufacturer: 'GLP',
    model: 'impression X4 Bar 20',
    revision: 'official-product-material',
    sourceType: 'led-rgbw',
    sourceUrls: ['https://www.germanlightproducts.com/products/impression-x4-bar-20/'],
    accessedDate: '2026-12-05',
    weightKg: null,
    dimensionsMm: null,
    ipRating: null,
    panRangeDeg: null,
    tiltRangeDeg: 210,
    cctKelvin: null,
    cri: null,
    angles: {
      beam: { narrowDeg: 7.0, wideDeg: 50.0, kind: 'marketed-zoom', notes: 'Official product zoom range 7-50 deg; imported 3.5 deg input kept attributed separately.' },
      field: null,
      cutoff: null,
    },
    photometry: [
      {
        lumens: null,
        kind: 'unverified-pending',
        condition: '5,760 lm at 6500 K remains pending manufacturer datasheet verification.',
      },
    ],
    cells: {
      physicalEmitterDescription: '20 x 15 W RGBW emitters (~1 m format)',
      controllableCells: 20,
      hasIndividualPixelControl: true,
      cellLayout: 'linear-bar',
      lowTierAerialModel: 'curtain-blade',
    },
    wheelFeatures: ['Motorized zoom 7-50 deg', '20 individual RGBW cells'],
    visualPresetNotes: ['20 face cells; single curtain blade or two broad aerial zones on low tier.'],
    pendingVerification: ['5,760 lm @ 6500 K confirmation', 'Angle definition of imported 3.5 deg mode'],
  },
  {
    id: 'chauvet-colorado-pxl-bar-16',
    manufacturer: 'CHAUVET Professional',
    model: 'COLORado PXL Bar 16',
    revision: 'manufacturer-datasheet',
    sourceType: 'led-rgbw',
    sourceUrls: ['https://www.chauvetprofessional.com/products/colorado-pxl-bar-16/'],
    accessedDate: '2026-12-05',
    weightKg: 20.7,
    dimensionsMm: [1000, 139, 273],
    ipRating: 'IP65',
    panRangeDeg: null,
    tiltRangeDeg: 200,
    cctKelvin: null,
    cri: null,
    angles: {
      beam: { narrowDeg: 5.8, wideDeg: 30.4, kind: 'beam-50pct', notes: 'Whole-fixture beam angle.' },
      field: { narrowDeg: 8.9, wideDeg: 42.2, kind: 'field-10pct', notes: 'Whole-fixture field angle.' },
      cutoff: { narrowDeg: 10.0, wideDeg: 47.9, kind: 'cutoff', notes: 'Whole-fixture cutoff angle.' },
      perCellBeam: { narrowDeg: 4.0, wideDeg: 29.9, kind: 'beam-50pct', notes: 'Per-cell beam angle kept separate from whole-fixture data.' },
      perCellField: { narrowDeg: 5.4, wideDeg: 42.3, kind: 'field-10pct', notes: 'Per-cell field angle kept separate from whole-fixture data.' },
    },
    photometry: [
      {
        lumens: 8959,
        kind: 'fixture-output-lm',
        condition: 'Fixture output at 43.3 deg',
        illuminanceLux: 27415,
        illuminanceDistanceM: 5,
        illuminanceBeamDeg: 5.7,
      },
    ],
    cells: {
      physicalEmitterDescription: '16 x 45 W RGBW emitters with 2 independent zoom sections',
      controllableCells: 16,
      hasIndividualPixelControl: true,
      cellLayout: 'linear-bar',
      lowTierAerialModel: 'two-macro-zones',
    },
    wheelFeatures: ['2 independent motorized zoom sections', '16 RGBW pixel cells'],
    visualPresetNotes: ['16 emissive face cells + two macro zoom blades/cones on low tier.'],
    pendingVerification: [],
  },
  {
    id: 'martin-mac-aura-xb',
    manufacturer: 'Martin',
    model: 'MAC Aura XB',
    revision: 'manufacturer-family-comparison',
    sourceType: 'led-rgbw',
    sourceUrls: ['https://www.martin.com/en/products/mac-aura-xb'],
    accessedDate: '2026-12-05',
    weightKg: null,
    dimensionsMm: null,
    ipRating: null,
    panRangeDeg: null,
    tiltRangeDeg: null,
    cctKelvin: null,
    cri: null,
    angles: {
      beam: null,
      field: null,
      cutoff: null,
    },
    photometry: [
      {
        lumens: 6000,
        kind: 'product-rating-lm',
        condition: 'Manufacturer product rating (6,000 lm / 220,000 cd)',
        peakCandela: 220000,
      },
    ],
    cells: {
      physicalEmitterDescription: '19 x 15 W RGBW beam emitters + 30 x 0.3 W RGB aura backlight emitters',
      controllableCells: 0,
      hasIndividualPixelControl: false,
      cellLayout: 'aura-cluster-no-pixel',
      lowTierAerialModel: 'single-cone',
    },
    wheelFeatures: ['Separate beam color + aura backlight color (NO individual pixel control)'],
    visualPresetNotes: ['Beam cluster + separate aura ring only; do not invent pixel DMX channels.'],
    pendingVerification: ['Datasheet verification of 9-41.7 deg beam / 10.3-59.1 deg field angles.'],
  },
  {
    id: 'martin-mac-aura-xip',
    manufacturer: 'Martin',
    model: 'MAC Aura XIP',
    revision: 'manufacturer-datasheet',
    sourceType: 'led-rgbw',
    sourceUrls: ['https://www.martin.com/en/products/mac-aura-xip'],
    accessedDate: '2026-12-05',
    weightKg: null,
    dimensionsMm: null,
    ipRating: 'IP54',
    panRangeDeg: null,
    tiltRangeDeg: null,
    cctKelvin: 6500,
    cri: null,
    angles: {
      beam: { narrowDeg: 6.3, wideDeg: 35.3, kind: 'beam-50pct' },
      field: { narrowDeg: 8.8, wideDeg: 50.4, kind: 'field-10pct' },
      cutoff: null,
    },
    photometry: [
      {
        lumens: 6000,
        kind: 'fixture-output-lm',
        condition: 'Wide zoom at 6500 K under manufacturer stated stabilization and ambient conditions',
        peakCandela: 360000,
      },
      {
        lumens: 4500,
        kind: 'fixture-output-lm',
        condition: 'Narrow zoom at 6500 K under manufacturer stated stabilization and ambient conditions',
        peakCandela: 360000,
      },
    ],
    cells: {
      physicalEmitterDescription: '7 x 60 W RGBW beam emitters + 12 x 4 W RGBW aura filaments',
      controllableCells: 19,
      hasIndividualPixelControl: true,
      cellLayout: 'aura-7-plus-12-filaments',
      lowTierAerialModel: 'single-cone',
    },
    wheelFeatures: ['7 individually controllable beam lenses (mode-dependent)', '12 aura filaments (mode-dependent)'],
    visualPresetNotes: ['Distinct from MAC Aura XB: 7 lens faces + 12 filament regions.'],
    pendingVerification: [],
  },
  {
    id: 'robe-spiider',
    manufacturer: 'Robe',
    model: 'Spiider',
    revision: 'manufacturer-datasheet',
    sourceType: 'led-rgbw',
    sourceUrls: ['https://www.robe.cz/spiider'],
    accessedDate: '2026-12-05',
    weightKg: null,
    dimensionsMm: null,
    ipRating: null,
    panRangeDeg: null,
    tiltRangeDeg: null,
    cctKelvin: null,
    cri: null,
    angles: {
      beam: { narrowDeg: 4.0, wideDeg: 50.0, kind: 'marketed-zoom' },
      field: null,
      cutoff: null,
    },
    photometry: [
      {
        lumens: 13700,
        kind: 'integrating-sphere-lm',
        condition: 'Integrating-sphere specification (not goniophotometer fixture output)',
      },
    ],
    cells: {
      physicalEmitterDescription: '1 x 60 W center + 18 x 40 W outer RGBW emitters',
      controllableCells: 19,
      hasIndividualPixelControl: true,
      cellLayout: 'hex-19',
      lowTierAerialModel: 'single-cone',
    },
    wheelFeatures: ['MCFE (Multi-Coloured Flower Effect — not an interchangeable gobo wheel)'],
    visualPresetNotes: ['19 hex-layout face cells + optional rotating flower visual approximation.'],
    pendingVerification: ['Verify 540 deg pan / 220 deg tilt motion limits and mode-specific controls.'],
  },
  {
    id: 'robe-megapointe',
    manufacturer: 'Robe',
    model: 'MegaPointe',
    revision: 'manufacturer-leaflet-and-photometrics',
    sourceType: 'discharge',
    sourceUrls: ['https://www.robe.cz/megapointe'],
    accessedDate: '2026-12-05',
    weightKg: 22,
    dimensionsMm: null,
    ipRating: null,
    panRangeDeg: null,
    tiltRangeDeg: null,
    cctKelvin: null,
    cri: null,
    angles: {
      beam: { narrowDeg: 1.8, wideDeg: 21.0, kind: 'marketed-zoom', notes: 'Beam mode 1.8-21 deg.' },
      field: null,
      cutoff: null,
      spotModeZoom: { narrowDeg: 3.0, wideDeg: 42.0, kind: 'marketed-zoom', notes: 'Spot mode 3-42 deg.' },
    },
    photometry: [
      {
        lumens: 13447,
        kind: 'integrating-sphere-lm',
        condition: '1.8 deg beam mode integrating-sphere measurement',
        peakCandela: 55000000,
        illuminanceLux: 2200000,
        illuminanceDistanceM: 5,
        illuminanceBeamDeg: 1.8,
      },
      {
        lumens: 12807,
        kind: 'goniophotometer-lm',
        condition: '1.8 deg beam mode goniophotometer measurement (137,500 lx @ 20 m)',
        peakCandela: 55000000,
        illuminanceLux: 137500,
        illuminanceDistanceM: 20,
        illuminanceBeamDeg: 1.8,
      },
      {
        lumens: 20375,
        kind: 'fixture-output-lm',
        condition: 'Manufacturer leaflet fixture output (separate from 1.8 deg narrow-beam mode)',
      },
    ],
    cells: {
      physicalEmitterDescription: '470 W discharge lamp',
      controllableCells: 1,
      hasIndividualPixelControl: false,
      cellLayout: 'single-aperture',
      lowTierAerialModel: 'single-cone',
    },
    wheelFeatures: ['Static & rotating gobo wheels', 'Circular & 6-facet linear prisms', 'Beam vs Spot zoom modes'],
    visualPresetNotes: ['Single aperture with real wheel/prism identities; never conflate 20,375 lm leaflet flux with 1.8 deg beam flux.'],
    pendingVerification: [],
  },
  {
    id: 'claypaky-sharpy',
    manufacturer: 'Claypaky',
    model: 'Sharpy',
    revision: 'official-legacy-page',
    sourceType: 'discharge',
    sourceUrls: ['https://www.claypaky.it/en/products/sharpy'],
    accessedDate: '2026-12-05',
    weightKg: null,
    dimensionsMm: null,
    ipRating: null,
    panRangeDeg: null,
    tiltRangeDeg: null,
    cctKelvin: 8000,
    cri: null,
    angles: {
      beam: {
        narrowDeg: 0.0,
        wideDeg: 3.8,
        kind: 'marketed-zoom',
        safeMathMinDeg: 0.4,
        notes: '0 deg is a marketing endpoint, never a valid zero-width mathematical cone; safe render min 0.4 deg.',
      },
      field: null,
      cutoff: null,
    },
    photometry: [
      {
        lumens: 7950,
        kind: 'product-rating-lm',
        condition: '189 W class (OSRAM Sirius HRI 190 W+ standard / Philips MSD Platinum 5R optional), 8000 K, 59,760 lx at 20 m',
        illuminanceLux: 59760,
        illuminanceDistanceM: 20,
        illuminanceBeamDeg: null,
      },
    ],
    cells: {
      physicalEmitterDescription: '189 W class discharge (OSRAM Sirius HRI 190 W+ standard / Philips MSD Platinum 5R optional)',
      controllableCells: 1,
      hasIndividualPixelControl: false,
      cellLayout: 'single-aperture',
      lowTierAerialModel: 'single-cone',
    },
    wheelFeatures: ['Static gobo wheel', '8-facet rotating prism', 'Frost filter'],
    visualPresetNotes: ['Narrow aperture + bounded on-axis glare; 0.85 beam/field ratio is a visual preset, not datasheet photometry.'],
    pendingVerification: [],
  },
  {
    id: 'chauvet-rogue-r1-beamwash',
    manufacturer: 'CHAUVET Professional',
    model: 'Rogue R1 BeamWash',
    revision: 'manufacturer-datasheet',
    sourceType: 'led-rgbw',
    sourceUrls: ['https://www.chauvetprofessional.com/products/rogue-r1-beamwash/'],
    accessedDate: '2026-12-05',
    weightKg: 5.35,
    dimensionsMm: null,
    ipRating: null,
    panRangeDeg: 540,
    tiltRangeDeg: 230,
    cctKelvin: null,
    cri: null,
    angles: {
      beam: { narrowDeg: 4.0, wideDeg: 37.8, kind: 'beam-50pct' },
      field: { narrowDeg: 5.0, wideDeg: 58.2, kind: 'field-10pct' },
      cutoff: { narrowDeg: 5.5, wideDeg: 67.7, kind: 'cutoff' },
      marketedZoom: { narrowDeg: 3.4, wideDeg: 67.7, kind: 'marketed-zoom', notes: 'Marketed zoom range kept separate from 50%/10%/cutoff bounds.' },
    },
    photometry: [
      {
        lumens: 3967,
        kind: 'fixture-output-lm',
        condition: 'Wide zoom output; 13,939 lx at 5 m / 5 deg (narrow 1,420 lm pending confirmation)',
        illuminanceLux: 13939,
        illuminanceDistanceM: 5,
        illuminanceBeamDeg: 5.0,
      },
    ],
    cells: {
      physicalEmitterDescription: '7 x 40 W RGBW emitters',
      controllableCells: 7,
      hasIndividualPixelControl: true,
      cellLayout: 'hex-7',
      lowTierAerialModel: 'single-cone',
    },
    wheelFeatures: ['7-cell hex array (personality-specific pixel control pending mode confirmation)', 'Dual-threshold beam/field zoom'],
    visualPresetNotes: ['7 hex faces + dual-threshold zoom profile.'],
    pendingVerification: ['Narrow 1,420 lm output value', 'Personality-specific pixel control modes'],
  },
]);

const CATALOG_BY_ID = new Map<string, VerifiedFixtureProfile>(
  VERIFIED_FIXTURE_CATALOG.map((profile) => [profile.id, profile]),
);

export function getVerifiedFixtureProfile(catalogId: string | undefined): VerifiedFixtureProfile | null {
  if (!catalogId) return null;
  return CATALOG_BY_ID.get(catalogId) ?? null;
}

/**
 * Resolve a safe non-zero mathematical beam/field pair from a verified profile (with explicit provenance).
 * Never substitutes fabricated photometry into missing datasheet fields.
 */
export function resolveVerifiedBeamFieldDeg(
  profile: VerifiedFixtureProfile,
  zoom01: number,
  mode: 'beam' | 'spot' = 'beam',
): { beamDeg: number; fieldDeg: number; cutoffDeg: number; provenance: 'datasheet' | 'visual-preset' } {
  const z = Number.isFinite(zoom01) ? Math.max(0, Math.min(1, zoom01)) : 0.5;
  const beamSpec = mode === 'spot' && profile.angles.spotModeZoom
    ? profile.angles.spotModeZoom
    : profile.angles.beam;
  const fieldSpec = profile.angles.field;
  const cutoffSpec = profile.angles.cutoff;

  if (
    beamSpec && beamSpec.narrowDeg !== null && beamSpec.wideDeg !== null
    && fieldSpec && fieldSpec.narrowDeg !== null && fieldSpec.wideDeg !== null
  ) {
    const minSafe = beamSpec.safeMathMinDeg ?? 0.4;
    const beamDeg = Math.max(minSafe, beamSpec.narrowDeg + (beamSpec.wideDeg - beamSpec.narrowDeg) * z);
    const fieldDeg = Math.max(beamDeg + 0.5, fieldSpec.narrowDeg + (fieldSpec.wideDeg - fieldSpec.narrowDeg) * z);
    const cutoffDeg = cutoffSpec && cutoffSpec.narrowDeg !== null && cutoffSpec.wideDeg !== null
      ? Math.max(fieldDeg + 0.5, cutoffSpec.narrowDeg + (cutoffSpec.wideDeg - cutoffSpec.narrowDeg) * z)
      : Math.min(170, fieldDeg * 1.15);
    return { beamDeg, fieldDeg, cutoffDeg, provenance: 'datasheet' };
  }

  if (beamSpec && beamSpec.narrowDeg !== null && beamSpec.wideDeg !== null) {
    const minSafe = beamSpec.safeMathMinDeg ?? 0.4;
    const rawBeam = beamSpec.narrowDeg + (beamSpec.wideDeg - beamSpec.narrowDeg) * z;
    const beamDeg = Math.max(minSafe, rawBeam);
    // Sharpy uses visual preset 0.85 ratio; other zoom-only profiles use 1.30 visual spread.
    const fieldRatio = profile.id === 'claypaky-sharpy' ? (1 / 0.85) : 1.3;
    const fieldDeg = Math.min(165, Math.max(beamDeg + 0.5, beamDeg * fieldRatio));
    const cutoffDeg = Math.min(172, fieldDeg * 1.12);
    return { beamDeg, fieldDeg, cutoffDeg, provenance: 'visual-preset' };
  }

  return { beamDeg: 18, fieldDeg: 28, cutoffDeg: 34, provenance: 'visual-preset' };
}
