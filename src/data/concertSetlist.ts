import {
  DEMO_TRACK_FORMAT,
  DEMO_TRACK_VERSION,
  fetchDemoTrackAudio,
  parseDemoTrackMap,
  resolveDemoTrackAudioUrl,
  type AvailableDemoTrack,
  type DemoTrackMap,
} from './demoTrack';
import type { DemoSection } from './demoShow';
import { getCatalogEntry } from './equipmentCatalog';
import { groupFootprint } from './dmxPatch';
import { RIG_TEMPLATES } from './presets';
import type { NativeStage } from './showFile';
import { SIGNAL_TOWER_STAGE } from './signalTower';
import type { RigConfig } from '../types/show';

export type ConcertShowId = 'signal-tower' | 'detroit-concert';

export type ConcertRigKey =
  | 'small_theatre'
  | 'warehouse_rave'
  | 'club_stage'
  | 'signal_tower'
  | 'festival_mega'
  | 'arena_mainstage';

export interface ConcertActSpec {
  readonly id: string;
  readonly actNumber: number;
  readonly title: string;
  readonly venueLabel: string;
  readonly rigKey: ConcertRigKey;
  readonly file: string;
  readonly durationSeconds: number;
  readonly bpm: number;
  readonly firstDownbeatMs: number;
  readonly tourText: string;
  readonly sections: readonly DemoSection[];
}

export interface ConcertStageBundle {
  readonly rig: RigConfig;
  readonly stage?: NativeStage;
}

export interface ParsedConcertParams {
  readonly showId: ConcertShowId;
  readonly actIndex: number;
}

export const DETROIT_CONCERT_ID: ConcertShowId = 'detroit-concert';
export const DETROIT_CONCERT_TITLE = 'Detroit';
export const DETROIT_CONCERT_SUBTITLE = '7-Act VR Concert';
export const DETROIT_CONCERT_AUDIO_DIR = 'demo/detroit/';

export const DETROIT_CONCERT_ACTS: readonly ConcertActSpec[] = Object.freeze([
  Object.freeze({
    id: 'detroit-act-1',
    actNumber: 1,
    title: 'Intro',
    venueLabel: 'Grand Fox Theatre',
    rigKey: 'small_theatre' as const,
    file: '01-intro.mp3',
    durationSeconds: 274.8,
    bpm: 114.5,
    firstDownbeatMs: 341,
    tourText: 'DETROIT // ACT I — INTRO',
    sections: Object.freeze([
      Object.freeze({ role: 'intro', label: 'Arp Overture', bars: 4 }),
      Object.freeze({ role: 'intro', label: 'Mirror Ball', bars: 4 }),
      Object.freeze({ role: 'groove', label: 'First Pulse', bars: 4 }),
      Object.freeze({ role: 'groove', label: 'Moving Patterns', bars: 4 }),
      Object.freeze({ role: 'groove', label: 'Marquee', bars: 4 }),
      Object.freeze({ role: 'breakdown', label: 'Phone Stars', bars: 4 }),
      Object.freeze({ role: 'build', label: 'Horizon Swell', bars: 8 }),
      Object.freeze({ role: 'build', label: 'Sparkle', bars: 4 }),
      Object.freeze({ role: 'build', label: 'Layer Up', bars: 8 }),
      Object.freeze({ role: 'breakdown', label: 'Held Breath', bars: 4 }),
      Object.freeze({ role: 'drop', label: 'Soaring Lead', bars: 36 }),
      Object.freeze({ role: 'breakdown', label: 'Breath', bars: 4 }),
      Object.freeze({ role: 'rebuild', label: 'Second Wave', bars: 16 }),
      Object.freeze({ role: 'finale', label: 'Curtain Rise', bars: 12 }),
      Object.freeze({ role: 'outro', label: 'Fade to Dark', bars: 14 }),
    ]),
  }),
  Object.freeze({
    id: 'detroit-act-2',
    actNumber: 2,
    title: 'Detroit',
    venueLabel: 'Russell Industrial Warehouse',
    rigKey: 'warehouse_rave' as const,
    file: '02-detroit.mp3',
    durationSeconds: 291.96,
    bpm: 120,
    firstDownbeatMs: 0,
    tourText: 'DETROIT // ACT II — WAREHOUSE',
    sections: Object.freeze([
      Object.freeze({ role: 'intro', label: 'Steel Floor', bars: 12 }),
      Object.freeze({ role: 'build', label: 'Pressure Rise', bars: 12 }),
      Object.freeze({ role: 'drop', label: 'Warehouse Drop', bars: 20 }),
      Object.freeze({ role: 'groove', label: 'Sub Pocket', bars: 4 }),
      Object.freeze({ role: 'drop', label: 'Machine Pulse', bars: 16 }),
      Object.freeze({ role: 'breakdown', label: 'Laser Tunnel', bars: 12 }),
      Object.freeze({ role: 'drop', label: 'Second Impact', bars: 12 }),
      Object.freeze({ role: 'rebuild', label: 'Reset Pull', bars: 4 }),
      Object.freeze({ role: 'drop', label: 'Concrete Drive', bars: 20 }),
      Object.freeze({ role: 'breakdown', label: 'Flash Cut', bars: 4 }),
      Object.freeze({ role: 'rebuild', label: 'Final Climb', bars: 12 }),
      Object.freeze({ role: 'finale', label: 'Detroit Peak', bars: 16 }),
      Object.freeze({ role: 'outro', label: 'Blackout', bars: 1 }),
    ]),
  }),
  Object.freeze({
    id: 'detroit-act-3',
    actNumber: 3,
    title: 'Love for Sale (Jeffrey Mix)',
    venueLabel: "St. Andrew's Club",
    rigKey: 'club_stage' as const,
    file: '03-love-for-sale.mp3',
    durationSeconds: 230.68,
    bpm: 141.25,
    firstDownbeatMs: 382,
    tourText: 'DETROIT // ACT III — LOVE FOR SALE',
    sections: Object.freeze([
      Object.freeze({ role: 'intro', label: 'Count-In', bars: 4 }),
      Object.freeze({ role: 'groove', label: 'Mall Floor', bars: 20 }),
      Object.freeze({ role: 'drop', label: 'Neon Chorus', bars: 28 }),
      Object.freeze({ role: 'build', label: 'Bridge Lift', bars: 4 }),
      Object.freeze({ role: 'drop', label: 'Second Chorus', bars: 28 }),
      Object.freeze({ role: 'breakdown', label: 'Guitar Break', bars: 8 }),
      Object.freeze({ role: 'rebuild', label: 'Crowd Climb', bars: 16 }),
      Object.freeze({ role: 'drop', label: 'Club Rush', bars: 20 }),
      Object.freeze({ role: 'finale', label: 'Last Call', bars: 7 }),
    ]),
  }),
  Object.freeze({
    id: 'detroit-act-4',
    actNumber: 4,
    title: 'Videoland Theme',
    venueLabel: 'Videoland · Signal Tower',
    rigKey: 'signal_tower' as const,
    file: '04-videoland-theme.mp3',
    durationSeconds: 288.16,
    bpm: 107.25,
    firstDownbeatMs: 42,
    tourText: 'DETROIT // ACT IV — VIDEOLAND',
    sections: Object.freeze([
      Object.freeze({ role: 'intro', label: 'Signal Open', bars: 8 }),
      Object.freeze({ role: 'groove', label: 'Chasing Light', bars: 8 }),
      Object.freeze({ role: 'drop', label: 'First Horizon', bars: 8 }),
      Object.freeze({ role: 'build', label: 'Real Time', bars: 8 }),
      Object.freeze({ role: 'drop', label: 'Videoland', bars: 24 }),
      Object.freeze({ role: 'groove', label: 'Starlight', bars: 8 }),
      Object.freeze({ role: 'drop', label: 'Tower Peak', bars: 24 }),
      Object.freeze({ role: 'breakdown', label: 'Midnight Laser', bars: 8 }),
      Object.freeze({ role: 'drop', label: 'Afterglow', bars: 16 }),
      Object.freeze({ role: 'rebuild', label: 'Final Lift', bars: 8 }),
      Object.freeze({ role: 'finale', label: 'Signal Climax', bars: 8 }),
    ]),
  }),
  Object.freeze({
    id: 'detroit-act-5',
    actNumber: 5,
    title: 'Movement',
    venueLabel: 'Hart Plaza Waterfront',
    rigKey: 'festival_mega' as const,
    file: '05-movement.mp3',
    durationSeconds: 324.96,
    bpm: 128.75,
    firstDownbeatMs: 303,
    tourText: 'DETROIT // ACT V — MOVEMENT',
    sections: Object.freeze([
      Object.freeze({ role: 'intro', label: 'Arp Ignition', bars: 8 }),
      Object.freeze({ role: 'groove', label: 'Hart Plaza', bars: 24 }),
      Object.freeze({ role: 'drop', label: 'Mainstage Drive', bars: 24 }),
      Object.freeze({ role: 'breakdown', label: 'Skyline Breath', bars: 4 }),
      Object.freeze({ role: 'build', label: 'Second Surge', bars: 12 }),
      Object.freeze({ role: 'breakdown', label: 'Laser Sweep', bars: 4 }),
      Object.freeze({ role: 'drop', label: 'Movement Peak', bars: 36 }),
      Object.freeze({ role: 'breakdown', label: 'Dark Horizon', bars: 4 }),
      Object.freeze({ role: 'rebuild', label: 'Festival Climb', bars: 16 }),
      Object.freeze({ role: 'drop', label: 'Overdrive', bars: 24 }),
      Object.freeze({ role: 'rebuild', label: 'Final Lift', bars: 4 }),
      Object.freeze({ role: 'finale', label: 'Mega Climax', bars: 8 }),
      Object.freeze({ role: 'outro', label: 'Night Air', bars: 6 }),
    ]),
  }),
  Object.freeze({
    id: 'detroit-act-6',
    actNumber: 6,
    title: 'When Love Hits the Floor (Blues Mix)',
    venueLabel: 'Detroit Ballpark Field',
    rigKey: 'arena_mainstage' as const,
    file: '06-when-love-hits-the-floor.mp3',
    durationSeconds: 358,
    bpm: 123,
    firstDownbeatMs: 476,
    tourText: 'DETROIT // ACT VI — ARENA BLUES',
    sections: Object.freeze([
      Object.freeze({ role: 'intro', label: 'Smoky Brass', bars: 16 }),
      Object.freeze({ role: 'build', label: 'Slow Burn', bars: 16 }),
      Object.freeze({ role: 'drop', label: 'Hits the Floor', bars: 12 }),
      Object.freeze({ role: 'groove', label: 'Velvet Pocket', bars: 4 }),
      Object.freeze({ role: 'drop', label: 'Arena Groove', bars: 40 }),
      Object.freeze({ role: 'breakdown', label: 'Midnight Blues', bars: 8 }),
      Object.freeze({ role: 'drop', label: 'Soul Surge', bars: 16 }),
      Object.freeze({ role: 'breakdown', label: 'Solo Beam', bars: 8 }),
      Object.freeze({ role: 'rebuild', label: 'Deep Ride', bars: 40 }),
      Object.freeze({ role: 'breakdown', label: 'Final Breath', bars: 8 }),
      Object.freeze({ role: 'finale', label: 'Arena Finale', bars: 8 }),
      Object.freeze({ role: 'outro', label: 'Warm Resolve', bars: 7 }),
    ]),
  }),
  Object.freeze({
    id: 'detroit-act-7',
    actNumber: 7,
    title: 'The Trail (Dub Mix)',
    venueLabel: 'Signal Tower Encore',
    rigKey: 'signal_tower' as const,
    file: '07-the-trail.mp3',
    durationSeconds: 274.68,
    bpm: 125,
    firstDownbeatMs: 36,
    tourText: 'DETROIT // ACT VII — THE TRAIL',
    sections: Object.freeze([
      Object.freeze({ role: 'intro', label: 'Operatic Veil', bars: 16 }),
      Object.freeze({ role: 'build', label: 'Echo Climb', bars: 8 }),
      Object.freeze({ role: 'drop', label: 'The Trail', bars: 24 }),
      Object.freeze({ role: 'groove', label: 'Dub Space', bars: 8 }),
      Object.freeze({ role: 'drop', label: 'Cathedral Wave', bars: 32 }),
      Object.freeze({ role: 'breakdown', label: 'Dub Laser Solo', bars: 12 }),
      Object.freeze({ role: 'rebuild', label: 'Encore Rise', bars: 4 }),
      Object.freeze({ role: 'drop', label: 'Encore Surge', bars: 16 }),
      Object.freeze({ role: 'rebuild', label: 'Final Ascent', bars: 8 }),
      Object.freeze({ role: 'finale', label: 'Grand Encore', bars: 12 }),
      Object.freeze({ role: 'outro', label: 'Curtain Call', bars: 3 }),
    ]),
  }),
]);

const compiledMapCache = new Map<string, DemoTrackMap>();

export function clampConcertActIndex(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(DETROIT_CONCERT_ACTS.length - 1, Math.trunc(index)));
}

export function getConcertAct(index: number): ConcertActSpec {
  return DETROIT_CONCERT_ACTS[clampConcertActIndex(index)];
}

export function buildConcertActTrackMap(act: ConcertActSpec): DemoTrackMap {
  const cached = compiledMapCache.get(act.id);
  if (cached) return cached;
  const parsed = parseDemoTrackMap({
    format: DEMO_TRACK_FORMAT,
    version: DEMO_TRACK_VERSION,
    title: `Act ${act.actNumber}: ${act.title}`,
    file: act.file,
    bpm: act.bpm,
    firstDownbeatMs: act.firstDownbeatMs,
    sections: act.sections.map((section) => ({
      role: section.role,
      label: section.label,
      bars: section.bars,
    })),
  });
  const map: DemoTrackMap = Object.freeze({ ...parsed, lightingProfileId: act.id });
  compiledMapCache.set(act.id, map);
  return map;
}

export function resolveConcertActDescriptor(
  baseUrl: string,
  baseHref: string,
  act: ConcertActSpec,
): AvailableDemoTrack {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const mapUrl = new URL(`${normalizedBase}${DETROIT_CONCERT_AUDIO_DIR}setlist.json`, baseHref);
  const map = buildConcertActTrackMap(act);
  const audioUrl = resolveDemoTrackAudioUrl(mapUrl, map.file);
  return Object.freeze({
    map,
    mapUrl: mapUrl.href,
    audioUrl: audioUrl.href,
  });
}

export async function fetchConcertActAudio(
  baseUrl: string,
  baseHref: string,
  act: ConcertActSpec,
  signal?: AbortSignal,
  onProgress?: (loaded: number, total: number | null) => void,
  prefetchedResponse?: Response,
): Promise<{ readonly map: DemoTrackMap; readonly file: File }> {
  const descriptor = resolveConcertActDescriptor(baseUrl, baseHref, act);
  const file = await fetchDemoTrackAudio(descriptor, signal, onProgress, prefetchedResponse);
  return { map: descriptor.map, file };
}

function nativeWallsStage(walls: NativeStage['walls']): NativeStage {
  return { format: 'stageforge-native-stage', version: 1, walls, screenEvents: [] };
}

/**
 * Tag cloned Detroit concert fixture groups with verified touring `catalogId`s plus their
 * compact `dmxMode`/`dmxChannels`, then sequentially pack DMX addresses across universes so
 * all 7 acts pass `parseRigJson`, `makeShowFile`, and JSON Schema validation with 0 DMX
 * conflicts/overflows and 0 catalog channel drift. Never mutates `RIG_TEMPLATES`.
 */
const DETROIT_FESTIVAL_TAGS: Readonly<Record<string, string>> = {
  beam: 'claypaky-sharpy',
  floor_beam: 'claypaky-sharpy',
  strobe: 'glp-jdc1',
  laser: 'kvant-clubmax',
  floor_laser: 'kvant-clubmax',
};

function tagDetroitRigProfiles(
  rig: RigConfig,
  overrides: Readonly<Record<string, string>>,
): void {
  const groups = [...rig.trussPods.flatMap((p) => p.fixtures), ...rig.floorFx];
  let repatched = false;
  for (const fx of groups) {
    const id = !fx.catalogId ? overrides[fx.type] : undefined;
    const mode = id && getCatalogEntry(id)?.modes.reduce((a, b) => (b.channels < a.channels ? b : a));
    if (!mode) continue;
    fx.catalogId = id;
    fx.dmxMode = mode.name;
    fx.dmxChannels = mode.channels;
    repatched = true;
  }
  if (!repatched) return;
  const spanOf = (fx: (typeof groups)[number]) => groupFootprint(fx) * fx.count;
  const used = [0];
  for (const fx of [...groups].sort((a, b) => spanOf(b) - spanOf(a))) {
    const span = spanOf(fx);
    let ui = used.findIndex((c) => c + span <= 512);
    if (ui < 0) ui = used.push(0) - 1;
    fx.dmxUniverse = (ui + 1) as typeof fx.dmxUniverse;
    fx.dmxStartChannel = used[ui] + 1;
    used[ui] += span;
  }
}

export function resolveConcertActStage(act: ConcertActSpec): ConcertStageBundle {
  const template = RIG_TEMPLATES[act.rigKey];
  if (!template) {
    throw new Error(`Unknown concert rig template: ${act.rigKey}`);
  }
  const rig = structuredClone(template);

  // Sculpt each Detroit concert Act into an iconic Detroit landmark stage using native
  // StageForge platforms, scenic props, and multi-screen LED walls (100% schema/XR/MVR safe).
  switch (act.id) {
    case 'detroit-act-1':
      rig.name = 'Grand Fox Theatre Rig';
      rig.audioRig = { ...rig.audioRig, djBooth: true };
      tagDetroitRigProfiles(rig, { beam: 'robe-megapointe', wash: 'martin-mac-aura-xip' });
      rig.platforms = [
        { id: 'fox-main', name: 'Fox Main Stage Deck', x: 0, z: 0, width: 12, depth: 9, height: 1.0 },
        { id: 'fox-terrace', name: 'Orchestra Choir Terrace', x: 0, z: -3.2, width: 10.8, depth: 2.4, height: 1.55 },
        { id: 'fox-apron', name: 'Woodward Proscenium Apron', x: 0, z: 5.0, width: 6.4, depth: 1.0, height: 0.75 },
      ];
      rig.props = [
        { id: 'fox-col-sr', kind: 'marquee', x: -5.2, z: 3.4, scale: 0.88, rotation: 16, color: '#d8a64c' },
        { id: 'fox-col-sl', kind: 'marquee', x: 5.2, z: 3.4, scale: 0.88, rotation: -16, color: '#d8a64c' },
        { id: 'fox-arch', kind: 'arch', x: 0, z: -3.6, scale: 1.02, rotation: 0, color: '#cfa048' },
      ];
      return { rig };

    case 'detroit-act-2':
      rig.name = 'Russell Industrial Warehouse Rig';
      tagDetroitRigProfiles(rig, { beam: 'claypaky-sharpy', strobe: 'glp-jdc1' });
      rig.platforms = [
        { id: 'russell-main', name: 'Concrete Loading Deck', x: 0, z: 0, width: 16, depth: 9, height: 1.2 },
        { id: 'russell-gantry', name: 'Steel Upstage Boiler Riser', x: 0, z: -3.0, width: 11.4, depth: 2.6, height: 1.85 },
      ];
      rig.props = [
        { id: 'russell-sr', kind: 'marquee', x: -6.8, z: 2.2, scale: 1.04, rotation: 14, color: '#ff6a1a' },
        { id: 'russell-sl', kind: 'marquee', x: 6.8, z: 2.2, scale: 1.04, rotation: -14, color: '#ff6a1a' },
      ];
      return {
        rig,
        stage: nativeWallsStage([
          { id: 'main-led' },
          { id: 'russell-header', label: 'Steel Gantry Header', x: 0, y: 7.4, z: -4.2, width: 13.5, height: 1.1, yaw: 0 },
          { id: 'russell-wall-sr', label: 'SR Concrete Stack', x: -7.6, y: 3.8, z: -1.6, width: 1.6, height: 4.4, yaw: 24 },
          { id: 'russell-wall-sl', label: 'SL Concrete Stack', x: 7.6, y: 3.8, z: -1.6, width: 1.6, height: 4.4, yaw: -24 },
        ]),
      };

    case 'detroit-act-3':
      rig.name = "St. Andrew's Club Stage Rig";
      tagDetroitRigProfiles(rig, { beam: 'claypaky-sharpy', wash: 'robe-spiider', strobe: 'glp-jdc1' });
      rig.props = [
        { id: 'standrews-riser', kind: 'riser', x: 0, z: -1.7, scale: 0.72, rotation: 0, color: '#ff2e88' },
      ];
      return { rig };

    case 'detroit-act-5':
      rig.name = 'Hart Plaza Waterfront Festival Rig';
      tagDetroitRigProfiles(rig, DETROIT_FESTIVAL_TAGS);
      rig.platforms = [
        { id: 'hart-main', name: 'Riverfront Amphitheater Deck', x: 0, z: -0.4, width: 28, depth: 12.2, height: 2.2 },
        { id: 'hart-fountain', name: 'Plaza Center Monolith Terrace', x: 0, z: -4.4, width: 14, depth: 3.6, height: 3.2 },
        { id: 'hart-plinth-sr', name: 'SR Concrete Waterfront Plinth', x: -11.6, z: 3.0, width: 4.4, depth: 5.0, height: 2.75 },
        { id: 'hart-plinth-sl', name: 'SL Concrete Waterfront Plinth', x: 11.6, z: 3.0, width: 4.4, depth: 5.0, height: 2.75 },
        { id: 'hart-apron', name: 'Riverfront Thrust Apron', x: 0, z: 6.3, width: 12, depth: 1.4, height: 1.8 },
      ];
      rig.props = [
        { id: 'hart-arch', kind: 'arch', x: 0, z: -4.5, scale: 1.32, rotation: 0, color: '#10ff88' },
        { id: 'hart-star-sr', kind: 'star', x: -11.6, z: 2.9, scale: 1.22, rotation: 16, color: '#3b8cff' },
        { id: 'hart-star-sl', kind: 'star', x: 11.6, z: 2.9, scale: 1.22, rotation: -16, color: '#3b8cff' },
        { id: 'hart-pylon-sr', kind: 'marquee', x: -12.6, z: -2.2, scale: 1.28, rotation: 18, color: '#8de4c8' },
        { id: 'hart-pylon-sl', kind: 'marquee', x: 12.6, z: -2.2, scale: 1.28, rotation: -18, color: '#8de4c8' },
      ];
      return {
        rig,
        stage: nativeWallsStage([
          { id: 'main-led' },
          { id: 'hart-crown', label: 'Hart Plaza Riverfront Crown', x: 0, y: 14.4, z: -6.1, width: 26, height: 1.8, yaw: 0 },
          { id: 'hart-totem-sr', label: 'SR Riverfront Monolith', x: -13.2, y: 7.4, z: -2.8, width: 2.4, height: 8.0, yaw: 26 },
          { id: 'hart-totem-sl', label: 'SL Riverfront Monolith', x: 13.2, y: 7.4, z: -2.8, width: 2.4, height: 8.0, yaw: -26 },
        ]),
      };

    case 'detroit-act-6':
      rig.name = 'Detroit Ballpark Outfield Stage Rig';
      tagDetroitRigProfiles(rig, { ...DETROIT_FESTIVAL_TAGS, wash: 'martin-mac-aura-xip' });
      rig.platforms = [
        { id: 'ballpark-main', name: 'Outfield Main Turf Deck', x: 0, z: -0.4, width: 22, depth: 10.2, height: 1.8 },
        { id: 'ballpark-scoreboard', name: 'Center-Field Scoreboard Terrace', x: 0, z: -3.9, width: 17, depth: 2.8, height: 2.6 },
        { id: 'ballpark-diamond', name: 'Home-Plate Diamond Runway', x: 0, z: 5.8, width: 6.2, depth: 2.4, height: 1.45 },
        { id: 'ballpark-lf', name: 'Left-Field Dugout Wing', x: -9.5, z: 2.4, width: 3.0, depth: 4.6, height: 2.2 },
        { id: 'ballpark-rf', name: 'Right-Field Dugout Wing', x: 9.5, z: 2.4, width: 3.0, depth: 4.6, height: 2.2 },
      ];
      rig.props = [
        { id: 'ballpark-tower-lf', kind: 'marquee', x: -9.6, z: 3.2, scale: 1.24, rotation: 18, color: '#f59e0b' },
        { id: 'ballpark-tower-rf', kind: 'marquee', x: 9.6, z: 3.2, scale: 1.24, rotation: -18, color: '#f59e0b' },
        { id: 'ballpark-arch', kind: 'arch', x: 0, z: -3.9, scale: 1.16, rotation: 0, color: '#e6a532' },
      ];
      return {
        rig,
        stage: nativeWallsStage([
          { id: 'main-led' },
          { id: 'ballpark-crown', label: 'Center-Field Scoreboard Header', x: 0, y: 12.2, z: -5.1, width: 19.5, height: 1.6, yaw: 0 },
          { id: 'ballpark-lf-board', label: 'Left-Field Inning Board', x: -10.4, y: 6.3, z: -2.1, width: 3.2, height: 5.2, yaw: 24 },
          { id: 'ballpark-rf-board', label: 'Right-Field Inning Board', x: 10.4, y: 6.3, z: -2.1, width: 3.2, height: 5.2, yaw: -24 },
        ]),
      };

    default:
      return {
        rig,
        stage: act.rigKey === 'signal_tower' ? structuredClone(SIGNAL_TOWER_STAGE) : undefined,
      };
  }
}

export function parseConcertUrlParams(search: string): ParsedConcertParams {
  const params = new URLSearchParams(search);
  const rawConcert = (params.get('concert') ?? params.get('show') ?? '').trim().toLowerCase();
  if (rawConcert !== 'detroit' && rawConcert !== DETROIT_CONCERT_ID) {
    return { showId: 'signal-tower', actIndex: 0 };
  }
  const rawAct = Number(params.get('act'));
  const actIndex = Number.isInteger(rawAct) && rawAct >= 1
    ? clampConcertActIndex(rawAct - 1)
    : 0;
  return { showId: DETROIT_CONCERT_ID, actIndex };
}

/**
 * Pick the viewer's landing spot after an intermission venue swap:
 * preserve their chosen seat slot whenever clear in the new venue,
 * otherwise fall back cleanly to FOH (or the first clear seat).
 */
export function pickPreservedViewpoint<T extends { readonly id: string; readonly blocked?: boolean }>(
  nextViewpoints: readonly T[],
  preferredId: string | undefined,
): T | undefined {
  if (preferredId) {
    const preserved = nextViewpoints.find((view) => view.id === preferredId && !view.blocked);
    if (preserved) return preserved;
  }
  return nextViewpoints.find((view) => view.id === 'foh' && !view.blocked)
    ?? nextViewpoints.find((view) => !view.blocked);
}

export function formatConcertActBadge(act: ConcertActSpec, total = DETROIT_CONCERT_ACTS.length): string {
  return `ACT ${act.actNumber}/${total} · ${act.venueLabel.toUpperCase()}`;
}

export function formatConcertDuration(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
