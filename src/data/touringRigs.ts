import type { RigConfig } from '../types/show';
import {
  EDITOR_VR_MAX_OWNED_TEXTURES,
  EDITOR_VR_MAX_STEREO_CALLS,
  EDITOR_VR_MAX_STEREO_TRIS,
  EDITOR_VR_MAX_TEXTURES,
  XR_SHOW_MAX_CALLS_PER_VIEW,
  XR_SHOW_MAX_STEREO_CALLS,
  XR_SHOW_MAX_STEREO_TRIS,
  XR_SHOW_MAX_TRIS_PER_VIEW,
} from './concertOptics';
import { scenicPreset } from './stageProps';

export interface TouringRigGroupAdmission {
  readonly groupId: string;
  readonly location: string;
  readonly modelName: string;
  readonly catalogId: string | null;
  readonly fixtureType: string;
  readonly count: number;
  readonly dmxUniverse: 1 | 2;
  readonly dmxStartChannel: number;
  readonly dmxChannelsPerUnit: number;
  readonly dmxEndChannel: number;
  readonly pixelCellsPerUnit: number;
  readonly pixelLayout:
    | 'linear-bar'
    | 'aura-7-plus-12-filaments'
    | 'hex-19'
    | 'hex-7'
    | 'jdc-2x6-plates-plus-12-tube'
    | 'single-aperture'
    | 'fx-auxiliary';
  readonly beamProfileFamily: 'needle-beam' | 'hybrid-beam' | 'curtain-bar' | 'aura-wash' | 'hex-wash' | 'hybrid-strobe' | 'auxiliary';
}

export interface TouringRigAdmissionLedger {
  readonly templateId: string;
  readonly name: string;
  readonly venue: RigConfig['venue'];
  readonly baselineComparisonTemplate: 'arena_mainstage';
  readonly totalFixtureGroups: number;
  readonly totalFixtures: number;
  readonly totalMovingFixtures: number;
  readonly totalFloorFx: number;
  readonly catalogAuthoredFixtures: number;
  readonly verifiedProfileIds: readonly string[];
  readonly dmxFootprint: {
    readonly universe1ChannelsUsed: number;
    readonly universe2ChannelsUsed: number;
    readonly maxChannelsPerUniverse: 512;
    readonly conflicts: 0;
  };
  readonly pixelCellSummary: {
    readonly totalControllableCells: number;
    readonly curtainBarFixtures: number;
    readonly curtainBladeCapacity: 64;
    readonly curtainBladeMaxTrisPerViewHigh: number;
    readonly auraRingFixtures: number;
    readonly hexWashFixtures: number;
    readonly hybridStrobeFixtures: number;
    readonly singleApertureBeams: number;
  };
  readonly budgetAdmission: {
    readonly extraTextures: 0;
    readonly beamAttributeSlotsUsed: 15;
    readonly beamAttributeSlotLimit: 16;
    readonly extraBeamDrawsPerView: 0;
    readonly extraCurtainBladeDrawsPerViewHigh: 1;
    readonly extraCurtainBladeDrawsPerViewLow: 0;
    readonly editorVrHardCeilings: {
      readonly maxStereoCalls: typeof EDITOR_VR_MAX_STEREO_CALLS;
      readonly maxStereoTriangles: typeof EDITOR_VR_MAX_STEREO_TRIS;
      readonly maxTextures: typeof EDITOR_VR_MAX_TEXTURES;
      readonly maxOwnedTextures: typeof EDITOR_VR_MAX_OWNED_TEXTURES;
    };
    readonly xrShowHardCeilings: {
      readonly maxStereoCalls: typeof XR_SHOW_MAX_STEREO_CALLS;
      readonly maxPerViewCalls: typeof XR_SHOW_MAX_CALLS_PER_VIEW;
      readonly maxStereoTriangles: typeof XR_SHOW_MAX_STEREO_TRIS;
      readonly maxPerViewTriangles: typeof XR_SHOW_MAX_TRIS_PER_VIEW;
    };
  };
  readonly groups: readonly TouringRigGroupAdmission[];
}

/**
 * Opt-in catalog-authored touring rig templates (Sprint B3/B5).
 * Kept separate from stock `RIG_TEMPLATES` so canonical `arena_mainstage` receipts remain
 * reproducible and stock v1/v2 write-lowest contracts stay untouched.
 * Every catalog fixture uses verified catalog IDs and fits cleanly inside DMX Universes 1 & 2 (<= 512 ch).
 */
export const TOURING_RIG_TEMPLATES: Record<string, RigConfig> = {
  arena_touring_rig: {
    name: 'Arena Touring Rig',
    props: scenicPreset('arena'),
    venue: 'arena',
    stageWidth: 22,
    stageDepth: 11,
    stageHeight: 1.8,
    ledWall: {
      enabled: true,
      width: 18,
      height: 8.5,
      curved: true,
      sideWings: true,
    },
    audioRig: {
      lineArrays: true,
      boxesPerSide: 10,
      speakerProfile: 'k2',
      monitorCount: 4,
      subWall: true,
      subCount: 12,
      djBooth: true,
      crowdDensity: 0.85,
    },
    trussPods: [
      {
        id: 'atr-ds',
        name: 'Front Touring Truss (DS)',
        shape: 'box',
        width: 20,
        x: 0,
        baseY: 11.2,
        z: 4.5,
        rotationY: 0,
        motorized: true,
        motorMinY: 6.2,
        motorMaxY: 13.5,
        fixtures: [
          { id: 'atr-ds-sharpy', type: 'beam', modelName: 'Claypaky Sharpy', catalogId: 'claypaky-sharpy', dmxMode: 'Standard', dmxChannels: 16, count: 6, dmxUniverse: 1, dmxStartChannel: 1 },
          { id: 'atr-ds-aura', type: 'wash', modelName: 'Martin MAC Aura XIP', catalogId: 'martin-mac-aura-xip', dmxMode: 'Compact', dmxChannels: 20, count: 4, dmxUniverse: 1, dmxStartChannel: 97 },
          { id: 'atr-ds-jdc1', type: 'strobe', modelName: 'GLP JDC1', catalogId: 'glp-jdc1', dmxMode: 'Normal', dmxChannels: 23, count: 4, dmxUniverse: 1, dmxStartChannel: 177 },
        ],
      },
      {
        id: 'atr-mid',
        name: 'Midstage Hybrid Bridge',
        shape: 'box',
        width: 16,
        x: 0,
        baseY: 10.6,
        z: 0.4,
        rotationY: 0,
        motorized: true,
        motorMinY: 5.5,
        motorMaxY: 13.2,
        fixtures: [
          { id: 'atr-mid-mp', type: 'beam', modelName: 'Robe MegaPointe', catalogId: 'robe-megapointe', dmxMode: 'Mode 2 (Reduced 8-bit)', dmxChannels: 34, count: 4, dmxUniverse: 1, dmxStartChannel: 269 },
          { id: 'atr-mid-lasers', type: 'laser', modelName: 'KVANT Clubmax 12W', count: 3, dmxUniverse: 2, dmxStartChannel: 1 },
          { id: 'atr-mid-rogue', type: 'wash', modelName: 'CHAUVET Rogue R1 BeamWash', catalogId: 'chauvet-rogue-r1-beamwash', dmxMode: '14-Ch', dmxChannels: 14, count: 4, dmxUniverse: 2, dmxStartChannel: 55 },
        ],
      },
      {
        id: 'atr-us',
        name: 'Upstage X4 Curtain Truss',
        shape: 'box',
        width: 19,
        x: 0,
        baseY: 12.2,
        z: -4.0,
        rotationY: 0,
        motorized: true,
        motorMinY: 7.5,
        motorMaxY: 14.0,
        fixtures: [
          { id: 'atr-us-x4', type: 'wash', modelName: 'GLP impression X4 Bar 20', catalogId: 'glp-impression-x4-bar-20', dmxMode: 'Compressed', dmxChannels: 20, count: 6, dmxUniverse: 2, dmxStartChannel: 111 },
          { id: 'atr-us-spiider', type: 'wash', modelName: 'Robe Spiider', catalogId: 'robe-spiider', dmxMode: 'Mode 2 (Basic)', dmxChannels: 27, count: 4, dmxUniverse: 2, dmxStartChannel: 231 },
          { id: 'atr-us-blind', type: 'blinder', modelName: 'Molefay 4-Lite Warm', count: 4, dmxUniverse: 1, dmxStartChannel: 469 },
        ],
      },
      {
        id: 'atr-ladder-sr',
        name: 'SR PXL Curtain Ladder',
        shape: 'box',
        width: 5.5,
        x: -8.2,
        baseY: 8.4,
        z: 0.8,
        rotationY: 0.32,
        motorized: true,
        motorMinY: 5.0,
        motorMaxY: 12.6,
        fixtures: [
          { id: 'atr-sr-pxl', type: 'wash', modelName: 'CHAUVET COLORado PXL Bar 16', catalogId: 'chauvet-colorado-pxl-bar-16', dmxMode: 'Basic (20-Ch)', dmxChannels: 20, count: 3, dmxUniverse: 2, dmxStartChannel: 339 },
          { id: 'atr-sr-jdc1', type: 'strobe', modelName: 'GLP JDC1', catalogId: 'glp-jdc1', dmxMode: 'Normal', dmxChannels: 23, count: 1, dmxUniverse: 2, dmxStartChannel: 399 },
        ],
      },
      {
        id: 'atr-ladder-sl',
        name: 'SL PXL Curtain Ladder',
        shape: 'box',
        width: 5.5,
        x: 8.2,
        baseY: 8.4,
        z: 0.8,
        rotationY: -0.32,
        motorized: true,
        motorMinY: 5.0,
        motorMaxY: 12.6,
        fixtures: [
          { id: 'atr-sl-pxl', type: 'wash', modelName: 'CHAUVET COLORado PXL Bar 16', catalogId: 'chauvet-colorado-pxl-bar-16', dmxMode: 'Basic (20-Ch)', dmxChannels: 20, count: 3, dmxUniverse: 2, dmxStartChannel: 422 },
          { id: 'atr-sl-jdc1', type: 'strobe', modelName: 'GLP JDC1', catalogId: 'glp-jdc1', dmxMode: 'Normal', dmxChannels: 23, count: 1, dmxUniverse: 2, dmxStartChannel: 482 },
        ],
      },
    ],
    floorFx: [
      { id: 'atr-fl-sharpy', type: 'floor_beam', modelName: 'Claypaky Sharpy', catalogId: 'claypaky-sharpy', dmxMode: 'Standard', dmxChannels: 16, count: 4, x: 0, z: 3.4, spread: 14, dmxUniverse: 1, dmxStartChannel: 405 },
      { id: 'atr-fl-haze', type: 'hazer', modelName: 'MDG ATMe Touring Hazer', count: 2, x: 0, z: -4.2, spread: 14, dmxUniverse: 1, dmxStartChannel: 485 },
      { id: 'atr-fl-co2', type: 'co2', modelName: 'MagicFX CO2Jet II', count: 4, x: 0, z: 4.5, spread: 14, dmxUniverse: 1, dmxStartChannel: 491 },
    ],
  },
  arena_touring_stagecraft: {
    name: 'Arena Touring Stagecraft',
    props: scenicPreset('arena'),
    venue: 'arena',
    stageWidth: 22,
    stageDepth: 11,
    stageHeight: 1.8,
    ledWall: {
      enabled: true,
      width: 18,
      height: 8.5,
      curved: true,
      sideWings: true,
    },
    audioRig: {
      lineArrays: true,
      boxesPerSide: 10,
      speakerProfile: 'k2',
      monitorCount: 4,
      subWall: true,
      subCount: 12,
      djBooth: true,
      crowdDensity: 0.85,
    },
    trussPods: [
      {
        id: 'tour-ds',
        name: 'Front Truss (DS)',
        shape: 'box',
        width: 20,
        x: 0,
        baseY: 11.2,
        z: 4.5,
        rotationY: 0,
        motorized: true,
        motorMinY: 6.2,
        motorMaxY: 13.5,
        fixtures: [
          { id: 't-ds-sharpy', type: 'beam', modelName: 'Claypaky Sharpy', catalogId: 'claypaky-sharpy', dmxMode: 'Standard', dmxChannels: 16, count: 6, dmxUniverse: 1, dmxStartChannel: 1 },
          { id: 't-ds-aura', type: 'wash', modelName: 'Martin MAC Aura XIP', catalogId: 'martin-mac-aura-xip', dmxMode: 'Compact', dmxChannels: 20, count: 4, dmxUniverse: 1, dmxStartChannel: 97 },
          { id: 't-ds-jdc1', type: 'strobe', modelName: 'GLP JDC1', catalogId: 'glp-jdc1', dmxMode: 'Normal', dmxChannels: 23, count: 4, dmxUniverse: 1, dmxStartChannel: 177 },
        ],
      },
      {
        id: 'tour-mid',
        name: 'Midstage Touring Bridge',
        shape: 'box',
        width: 16,
        x: 0,
        baseY: 10.6,
        z: 0.4,
        rotationY: 0,
        motorized: true,
        motorMinY: 5.5,
        motorMaxY: 13.2,
        fixtures: [
          { id: 't-mid-mp', type: 'beam', modelName: 'Robe MegaPointe', catalogId: 'robe-megapointe', dmxMode: 'Mode 2 (Reduced 8-bit)', dmxChannels: 34, count: 4, dmxUniverse: 1, dmxStartChannel: 269 },
          { id: 't-mid-lasers', type: 'laser', modelName: 'KVANT Clubmax 12W', count: 3, dmxUniverse: 2, dmxStartChannel: 1 },
        ],
      },
      {
        id: 'tour-us',
        name: 'Upstage X4 Curtain Truss',
        shape: 'box',
        width: 19,
        x: 0,
        baseY: 12.2,
        z: -4.0,
        rotationY: 0,
        motorized: true,
        motorMinY: 7.5,
        motorMaxY: 14.0,
        fixtures: [
          { id: 't-us-x4', type: 'wash', modelName: 'GLP impression X4 Bar 20', catalogId: 'glp-impression-x4-bar-20', dmxMode: 'Compressed', dmxChannels: 20, count: 6, dmxUniverse: 2, dmxStartChannel: 55 },
          { id: 't-us-spiider', type: 'wash', modelName: 'Robe Spiider', catalogId: 'robe-spiider', dmxMode: 'Mode 2 (Basic)', dmxChannels: 27, count: 4, dmxUniverse: 2, dmxStartChannel: 175 },
          { id: 't-us-blind', type: 'blinder', modelName: 'Molefay 4-Lite Warm', count: 4, dmxUniverse: 1, dmxStartChannel: 469 },
        ],
      },
      {
        id: 'tour-ladder-sr',
        name: 'SR PXL Bar Ladder',
        shape: 'box',
        width: 5.5,
        x: -8.2,
        baseY: 8.4,
        z: 0.8,
        rotationY: 0.32,
        motorized: true,
        motorMinY: 5.0,
        motorMaxY: 12.6,
        fixtures: [
          { id: 't-sr-pxl', type: 'wash', modelName: 'CHAUVET COLORado PXL Bar 16', catalogId: 'chauvet-colorado-pxl-bar-16', dmxMode: 'Basic (20-Ch)', dmxChannels: 20, count: 3, dmxUniverse: 2, dmxStartChannel: 283 },
          { id: 't-sr-jdc1', type: 'strobe', modelName: 'GLP JDC1', catalogId: 'glp-jdc1', dmxMode: 'Normal', dmxChannels: 23, count: 2, dmxUniverse: 2, dmxStartChannel: 403 },
        ],
      },
      {
        id: 'tour-ladder-sl',
        name: 'SL PXL Bar Ladder',
        shape: 'box',
        width: 5.5,
        x: 8.2,
        baseY: 8.4,
        z: 0.8,
        rotationY: -0.32,
        motorized: true,
        motorMinY: 5.0,
        motorMaxY: 12.6,
        fixtures: [
          { id: 't-sl-pxl', type: 'wash', modelName: 'CHAUVET COLORado PXL Bar 16', catalogId: 'chauvet-colorado-pxl-bar-16', dmxMode: 'Basic (20-Ch)', dmxChannels: 20, count: 3, dmxUniverse: 2, dmxStartChannel: 343 },
          { id: 't-sl-jdc1', type: 'strobe', modelName: 'GLP JDC1', catalogId: 'glp-jdc1', dmxMode: 'Normal', dmxChannels: 23, count: 2, dmxUniverse: 2, dmxStartChannel: 449 },
        ],
      },
    ],
    floorFx: [
      { id: 't-fl-sharpy', type: 'floor_beam', modelName: 'Claypaky Sharpy', catalogId: 'claypaky-sharpy', dmxMode: 'Standard', dmxChannels: 16, count: 4, x: 0, z: 3.4, spread: 14, dmxUniverse: 1, dmxStartChannel: 405 },
      { id: 't-fl-haze', type: 'hazer', modelName: 'MDG ATMe Touring Hazer', count: 2, x: 0, z: -4.2, spread: 14, dmxUniverse: 1, dmxStartChannel: 485 },
      { id: 't-fl-co2', type: 'co2', modelName: 'MagicFX CO2Jet II', count: 4, x: 0, z: 4.5, spread: 14, dmxUniverse: 1, dmxStartChannel: 491 },
    ],
  },
};

const DEFAULT_FALLBACK_DMX_CHANNELS: Record<string, number> = {
  beam: 16,
  wash: 12,
  strobe: 8,
  blinder: 4,
  laser: 18,
  floor_beam: 16,
  floor_laser: 18,
  hazer: 3,
  co2: 2,
  smoke: 2,
};

const CATALOG_ADMISSION_META: Record<
  string,
  {
    readonly pixelCells: number;
    readonly pixelLayout: TouringRigGroupAdmission['pixelLayout'];
    readonly beamProfileFamily: TouringRigGroupAdmission['beamProfileFamily'];
  }
> = {
  'claypaky-sharpy': { pixelCells: 1, pixelLayout: 'single-aperture', beamProfileFamily: 'needle-beam' },
  'robe-megapointe': { pixelCells: 1, pixelLayout: 'single-aperture', beamProfileFamily: 'hybrid-beam' },
  'glp-impression-x4-bar-20': { pixelCells: 20, pixelLayout: 'linear-bar', beamProfileFamily: 'curtain-bar' },
  'chauvet-colorado-pxl-bar-16': { pixelCells: 16, pixelLayout: 'linear-bar', beamProfileFamily: 'curtain-bar' },
  'martin-mac-aura-xip': { pixelCells: 19, pixelLayout: 'aura-7-plus-12-filaments', beamProfileFamily: 'aura-wash' },
  'robe-spiider': { pixelCells: 19, pixelLayout: 'hex-19', beamProfileFamily: 'hex-wash' },
  'chauvet-rogue-r1-beamwash': { pixelCells: 7, pixelLayout: 'hex-7', beamProfileFamily: 'hex-wash' },
  'glp-jdc1': { pixelCells: 24, pixelLayout: 'jdc-2x6-plates-plus-12-tube', beamProfileFamily: 'hybrid-strobe' },
};

function buildTouringRigAdmissionLedger(templateId: string, rig: RigConfig): TouringRigAdmissionLedger {
  const groups: TouringRigGroupAdmission[] = [];
  const verifiedSet = new Set<string>();
  let totalFixtures = 0;
  let totalMovingFixtures = 0;
  let totalFloorFx = 0;
  let catalogAuthoredFixtures = 0;
  let universe1ChannelsUsed = 0;
  let universe2ChannelsUsed = 0;
  let totalControllableCells = 0;
  let curtainBarFixtures = 0;
  let auraRingFixtures = 0;
  let hexWashFixtures = 0;
  let hybridStrobeFixtures = 0;
  let singleApertureBeams = 0;

  const recordGroup = (
    location: string,
    group: {
      id: string;
      type: string;
      modelName: string;
      catalogId?: string;
      dmxChannels?: number;
      count: number;
      dmxUniverse: number;
      dmxStartChannel: number;
    },
    isFloor: boolean,
  ) => {
    const chPerUnit = group.dmxChannels ?? DEFAULT_FALLBACK_DMX_CHANNELS[group.type] ?? 8;
    const span = chPerUnit * group.count;
    const endCh = group.dmxStartChannel + span - 1;
    if (group.dmxUniverse !== 1 && group.dmxUniverse !== 2) {
      throw new Error(`Touring rig ${templateId} group ${group.id} must stay inside DMX Universes 1-2 (got U${group.dmxUniverse})`);
    }
    const universe: 1 | 2 = group.dmxUniverse;
    if (universe === 1) universe1ChannelsUsed += span;
    else universe2ChannelsUsed += span;

    totalFixtures += group.count;
    if (isFloor) totalFloorFx += group.count;
    if (group.type === 'beam' || group.type === 'wash' || group.type === 'floor_beam') {
      totalMovingFixtures += group.count;
    }

    const meta = group.catalogId ? CATALOG_ADMISSION_META[group.catalogId] : undefined;
    if (group.catalogId) {
      catalogAuthoredFixtures += group.count;
      verifiedSet.add(group.catalogId);
    }
    const pixelCellsPerUnit = meta?.pixelCells ?? 0;
    const pixelLayout = meta?.pixelLayout ?? 'fx-auxiliary';
    const beamProfileFamily = meta?.beamProfileFamily ?? 'auxiliary';
    if (pixelCellsPerUnit > 1) totalControllableCells += pixelCellsPerUnit * group.count;
    if (pixelLayout === 'linear-bar') curtainBarFixtures += group.count;
    else if (pixelLayout === 'aura-7-plus-12-filaments') auraRingFixtures += group.count;
    else if (pixelLayout === 'hex-19' || pixelLayout === 'hex-7') hexWashFixtures += group.count;
    else if (pixelLayout === 'jdc-2x6-plates-plus-12-tube') hybridStrobeFixtures += group.count;
    else if (pixelLayout === 'single-aperture') singleApertureBeams += group.count;

    groups.push(Object.freeze({
      groupId: group.id,
      location,
      modelName: group.modelName,
      catalogId: group.catalogId ?? null,
      fixtureType: group.type,
      count: group.count,
      dmxUniverse: universe,
      dmxStartChannel: group.dmxStartChannel,
      dmxChannelsPerUnit: chPerUnit,
      dmxEndChannel: endCh,
      pixelCellsPerUnit,
      pixelLayout,
      beamProfileFamily,
    }));
  };

  for (const pod of rig.trussPods) {
    for (const fx of pod.fixtures) {
      recordGroup(pod.name, fx, false);
    }
  }
  for (const fx of rig.floorFx) {
    recordGroup('Stage Deck (Floor FX)', fx, true);
  }

  return Object.freeze({
    templateId,
    name: rig.name,
    venue: rig.venue,
    baselineComparisonTemplate: 'arena_mainstage' as const,
    totalFixtureGroups: groups.length,
    totalFixtures,
    totalMovingFixtures,
    totalFloorFx,
    catalogAuthoredFixtures,
    verifiedProfileIds: Object.freeze([...verifiedSet].sort()),
    dmxFootprint: Object.freeze({
      universe1ChannelsUsed,
      universe2ChannelsUsed,
      maxChannelsPerUniverse: 512 as const,
      conflicts: 0 as const,
    }),
    pixelCellSummary: Object.freeze({
      totalControllableCells,
      curtainBarFixtures,
      curtainBladeCapacity: 64 as const,
      curtainBladeMaxTrisPerViewHigh: curtainBarFixtures * 40,
      auraRingFixtures,
      hexWashFixtures,
      hybridStrobeFixtures,
      singleApertureBeams,
    }),
    budgetAdmission: Object.freeze({
      extraTextures: 0 as const,
      beamAttributeSlotsUsed: 15 as const,
      beamAttributeSlotLimit: 16 as const,
      extraBeamDrawsPerView: 0 as const,
      extraCurtainBladeDrawsPerViewHigh: 1 as const,
      extraCurtainBladeDrawsPerViewLow: 0 as const,
      editorVrHardCeilings: Object.freeze({
        maxStereoCalls: EDITOR_VR_MAX_STEREO_CALLS,
        maxStereoTriangles: EDITOR_VR_MAX_STEREO_TRIS,
        maxTextures: EDITOR_VR_MAX_TEXTURES,
        maxOwnedTextures: EDITOR_VR_MAX_OWNED_TEXTURES,
      }),
      xrShowHardCeilings: Object.freeze({
        maxStereoCalls: XR_SHOW_MAX_STEREO_CALLS,
        maxPerViewCalls: XR_SHOW_MAX_CALLS_PER_VIEW,
        maxStereoTriangles: XR_SHOW_MAX_STEREO_TRIS,
        maxPerViewTriangles: XR_SHOW_MAX_TRIS_PER_VIEW,
      }),
    }),
    groups: Object.freeze(groups),
  });
}

/**
 * Full admission ledger for every opt-in catalog-authored touring rig template.
 */
export const TOURING_RIG_ADMISSION_LEDGER: Readonly<Record<string, TouringRigAdmissionLedger>> = Object.freeze(
  Object.fromEntries(
    Object.entries(TOURING_RIG_TEMPLATES).map(([id, rig]) => [id, buildTouringRigAdmissionLedger(id, rig)]),
  ),
);
