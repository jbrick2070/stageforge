import type { RigConfig } from '../types/show';
import { scenicPreset } from './stageProps';

/**
 * Opt-in catalog-authored touring rig templates (Sprint B3/B5).
 * Kept separate from stock `RIG_TEMPLATES` so canonical `arena_mainstage` receipts remain
 * reproducible and stock v1/v2 write-lowest contracts stay untouched.
 * Every fixture uses verified catalog IDs and fits cleanly inside DMX Universes 1 & 2 (<= 512 ch).
 */
export const TOURING_RIG_TEMPLATES: Record<string, RigConfig> = {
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
