import type { FloorFxUnit, MountedFixtureGroup, RigConfig, ShowState, TrussPodConfig } from '../types/show';
import type { NativeStage } from './showFile';
import { catalogDisplayName, getCatalogEntry } from './equipmentCatalog';

function fixture(id: string, type: MountedFixtureGroup['type'], catalogId: string, count: number,
  dmxUniverse: 1 | 2, dmxStartChannel: number, dmxChannels: number, dmxMode: string): MountedFixtureGroup {
  return { id, type, catalogId, modelName: catalogDisplayName(getCatalogEntry(catalogId)!), count,
    dmxUniverse, dmxStartChannel, dmxChannels, dmxMode };
}

const beam = (id: string, count: number, universe: 1 | 2, channel: number) =>
  fixture(id, 'beam', 'claypaky-sharpy', count, universe, channel, 16, 'Standard');
const wash = (id: string, count: number, universe: 1 | 2, channel: number) =>
  fixture(id, 'wash', 'martin-mac-aura-xb', count, universe, channel, 14, 'Standard');
const strobe = (id: string, universe: 1 | 2, channel: number) =>
  fixture(id, 'strobe', 'martin-atomic-3000-led', 4, universe, channel, 4, '4-Ch (Classic)');

function pod(id: string, name: string, shape: TrussPodConfig['shape'], width: number,
  [x, baseY, z, rotationY]: [number, number, number, number], [motorMinY, motorMaxY]: [number, number],
  fixtures: MountedFixtureGroup[]): TrussPodConfig {
  return { id, name, shape, width, x, baseY, z, rotationY, motorMinY, motorMaxY, motorized: true, fixtures,
    trussProfileId: shape === 'box' ? 'tomcat-20-5x20-5' : shape === 'path' ? 'prolyte-h40v' : 'prolyte-h30v',
    hoistId: shape === 'box' ? 'chainmaster-d8plus-1000' : 'chainmaster-d8plus-500',
    ...(shape === 'box' ? { hoistCount: 4 } : {}) };
}

function floor(id: string, type: FloorFxUnit['type'], catalogId: string, count: number,
  z: number, spread: number, dmxStartChannel: number, dmxChannels: number, dmxMode: string): FloorFxUnit {
  return { id, type, catalogId, modelName: catalogDisplayName(getCatalogEntry(catalogId)!), count,
    x: 0, z, spread, dmxUniverse: 2, dmxStartChannel, dmxChannels, dmxMode };
}

const spinePath = [{ x: -9, z: 0.7 }, { x: -4.5, z: -0.7 }, { x: 0, z: 0.5 }, { x: 4.5, z: -0.7 }, { x: 9, z: 0.7 }];
const spineLength = 2 * (Math.hypot(4.5, 1.4) + Math.hypot(4.5, 1.2));

export const SIGNAL_TOWER: RigConfig = {
  schemaVersion: 1,
  name: 'Signal Tower Broadcast Rig',
  venue: 'arena',
  stageWidth: 26, stageDepth: 12, stageHeight: 2.85,
  platforms: [
    { id: 'p-main', name: 'Main Broadcast Deck', x: 0, z: -0.6, width: 26, depth: 10.8, height: 1.8 },
    { id: 'p-upstage', name: 'Upstage Media Terrace', x: 0, z: -4.2, width: 22, depth: 3.6, height: 2.85 },
    { id: 'p-console', name: 'Center Console Island', x: 0, z: 0.4, width: 7.6, depth: 4, height: 2.25 },
    { id: 'p-tower-sr', name: 'SR Broadcast Plinth', x: -11.2, z: 3, width: 3.6, depth: 6, height: 2.85 },
    { id: 'p-tower-sl', name: 'SL Broadcast Plinth', x: 11.2, z: 3, width: 3.6, depth: 6, height: 2.85 },
    { id: 'p-apron', name: 'Downstage Thrust Apron', x: 0, z: 5.4, width: 12, depth: 1.2, height: 1.5 },
  ],
  trussPods: [
    pod('pod-proscenium', 'Downstage Bridge', 'box', 22, [0, 12.6, 4.8, 0], [9.2, 14.4], [
      beam('f-ds-beams', 6, 1, 1),
      fixture('f-ds-blinders', 'blinder', 'chauvet-strike-4', 6, 1, 97, 4, '4-Ch'),
      strobe('f-ds-strobes', 1, 121), wash('f-ds-wash', 4, 1, 137),
    ]),
    pod('pod-halo', 'Broadcast Halo', 'circle', 6.2, [0, 11.4, 1.1, 0], [5.6, 13.8], [
      beam('f-halo-beams', 8, 1, 193), strobe('f-halo-strobes', 1, 321),
    ]),
    pod('pod-wing-sr', 'SR Satellite Chevron', 'chevron', 5.4, [-8.2, 10.2, 2, 0.28], [7.2, 13.6], [
      beam('f-wsr-beams', 4, 1, 337), wash('f-wsr-wash', 2, 1, 401),
    ]),
    {
      ...pod('pod-spine', 'Broadcast M-Arch', 'path', spineLength, [0, 11.8, -3.3, 0], [7.8, 14.2], [
        fixture('f-sp-wash', 'wash', 'glp-impression-x4-bar-20', 4, 1, 429, 20, 'Compressed'),
        strobe('f-sp-strobes', 2, 1),
      ]),
      path: spinePath,
    },
    pod('pod-wing-sl', 'SL Satellite Chevron', 'chevron', 5.4, [8.2, 10.2, 2, -0.28], [7.2, 13.6], [
      beam('f-wsl-beams', 4, 2, 17), wash('f-wsl-wash', 2, 2, 81),
    ]),
    pod('pod-skyline', 'Upstage Skyline', 'box', 20, [0, 13.4, -4.6, 0], [12.2, 14.6], [
      beam('f-us-beams', 8, 2, 109),
      fixture('f-us-lasers', 'laser', 'kvant-clubmax', 4, 2, 237, 16, 'FB4 16-Ch (FB3 Profile)'),
    ]),
  ],
  floorFx: [
    floor('fx-co2', 'co2', 'magicfx-co2jet-ii', 6, 5.5, 10.4, 301, 1, '1-Ch (External DMX Switchpack)'),
    floor('fx-smoke', 'smoke', 'martin-jem-zr45', 4, 3.4, 14.4, 307, 1, '1-Ch'),
    floor('fx-hazer', 'hazer', 'mdg-atme', 2, -1.6, 21, 311, 3, '3-Ch DMX/RDM'),
    floor('fx-flaser', 'floor_laser', 'kvant-clubmax', 3, -3, 12, 317, 16, 'FB4 16-Ch (FB3 Profile)'),
    floor('fx-fbeam', 'floor_beam', 'robe-megapointe', 4, -3.8, 15.6, 374, 34, 'Mode 2 (Reduced 8-bit)'),
  ],
  ledWall: { enabled: true, width: 20, height: 10, curved: false, sideWings: true,
    cabinets: { cabinetId: 'panel-mesh-01', columns: 20, rows: 10, widthMm: 1000, heightMm: 1000, pixelsWide: 112, pixelsHigh: 112 } },
  props: [
    { id: 'tower-sr-front', kind: 'marquee', x: -12.3, z: 5, scale: 0.92, rotation: 18, color: '#ffae45' },
    { id: 'tower-sl-front', kind: 'marquee', x: 12.3, z: 5, scale: 0.92, rotation: -18, color: '#ffae45' },
    { id: 'tower-sr-rear', kind: 'marquee', x: -11.35, z: -4.2, scale: 1.35, rotation: 10, color: '#38d9ff' },
    { id: 'tower-sl-rear', kind: 'marquee', x: 11.35, z: -4.2, scale: 1.35, rotation: -10, color: '#38d9ff' },
  ],
  audioRig: { lineArrays: true, speakerProfile: 'k2', boxesPerSide: 10, monitorCount: 6,
    subWall: true, subCount: 12, djBooth: true, crowdDensity: 0.9 },
  power: { system: 'us_208_3p', feederA: 1200 },
};

export const SIGNAL_TOWER_STAGE: NativeStage = {
  format: 'stageforge-native-stage', version: 1,
  walls: [
    { id: 'main-led' },
    { id: 'wall-ticker-top', label: 'Broadcast Header Ribbon', x: 0, y: 14.35, z: -5.25, width: 22, height: 1.5, yaw: 0 },
    { id: 'wall-totem-sr', label: 'SR Broadcast Totem', x: -12, y: 6.9, z: -2.4, width: 2, height: 7.4, yaw: 24 },
    { id: 'wall-totem-sl', label: 'SL Broadcast Totem', x: 12, y: 6.9, z: -2.4, width: 2, height: 7.4, yaw: -24 },
    { id: 'wall-cube-sr', label: 'SR Upper Studio Cube', x: -10.2, y: 11.4, z: -0.5, width: 3.4, height: 2.2, yaw: 22 },
    { id: 'wall-cube-sl', label: 'SL Upper Studio Cube', x: 10.2, y: 11.4, z: -0.5, width: 3.4, height: 2.2, yaw: -22 },
    { id: 'wall-deck-sr', label: 'SR Deck Monitor Stack', x: -11.2, y: 4.25, z: 2.8, width: 2.8, height: 2.6, yaw: 34 },
    { id: 'wall-deck-sl', label: 'SL Deck Monitor Stack', x: 11.2, y: 4.25, z: 2.8, width: 2.8, height: 2.6, yaw: -34 },
  ],
  screenEvents: [],
};

export function isSignalTower(rig: RigConfig) {
  return rig.trussPods.some(pod => pod.id === 'pod-halo') ||
    rig.platforms?.some(platform => platform.id === 'p-tower-sr' || platform.id === 'p-tower-sl') === true;
}

type ShowcaseLaserAim = 'tilt' | 'spreadX' | 'spreadY' | 'rotation' | 'audienceScan';

export function signalTowerLaser<T extends Partial<ShowState['laser']>>(look: T):
  Omit<T, ShowcaseLaserAim> & Pick<ShowState['laser'], ShowcaseLaserAim> {
  const matrix = look.pattern === 'matrix';
  return {
    ...look, tilt: 0.66, audienceScan: false,
    spreadX: matrix ? 0.36 : look.spreadX ?? 0.76,
    spreadY: Math.min(look.spreadY ?? 0.35, 0.38),
    rotation: matrix ? 0.2 : look.rotation ?? 0.25,
  };
}
