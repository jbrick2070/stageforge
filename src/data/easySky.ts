import { DEFAULT_DEMO_TIMELINE } from './demoShow';
import { demoTrackMsForStep, type DemoTrackMap } from './demoTrack';
import { easySkySeed } from './easySkyId';
import type { ShowTimeline, TimelineEvent } from './showFile';
import type { RigConfig } from '../types/show';
import type {
  FireworkFamily,
  SpectacleDocument,
  SpectacleDroneGroup,
  SpectacleFireworkEvent,
  SpectacleFlame,
  SpectacleLevelKey,
  SpectacleProgram,
  SpectacleRack,
  SpectacleRgb,
} from '../types/spectacleTypes';

export type EasySkyKind = 'flames' | 'fireworks' | 'drones';

const ALL_KINDS: readonly EasySkyKind[] = ['flames', 'fireworks', 'drones'];
const MIN_DROP_GAP_MS = 12_000;
const CLOCK_DURATION_MS = 3_600_000;

export function easySkyAllowed(rig: RigConfig): EasySkyKind[] {
  if (rig?.name !== 'Easy Build stage') return [];
  if (rig.venue === 'festival') return ['flames', 'fireworks', 'drones'];
  if (rig.venue === 'arena') return ['flames'];
  return [];
}

export function toggleEasySkyDoc(
  rig: RigConfig,
  cur: SpectacleDocument | undefined,
  kind: EasySkyKind,
): SpectacleDocument | undefined {
  const kinds = easySkyKinds(cur);
  const nextKinds = kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind];
  return buildEasySky(rig, nextKinds);
}

export interface EasySkyHostHooks {
  readonly getRig: () => RigConfig;
  readonly getSpec: () => SpectacleDocument | undefined;
  readonly setSpec: (next: SpectacleDocument | undefined) => void;
  readonly sync: () => unknown;
  readonly clear: () => void;
  readonly setClock: (clock: EasySkyClock) => void;
  readonly readClockState: () => EasySkyClockState;
}

export function syncLoadedEasySky(spec: SpectacleDocument, host: EasySkyHostHooks): void {
  const rebuilt = buildEasySky(host.getRig(), easySkyKinds(spec));
  if (!rebuilt) {
    host.clear();
    return;
  }
  if (rebuilt.seed !== spec.seed) {
    host.setSpec(rebuilt);
    void host.sync();
  }
  const cur = host.getSpec();
  if (cur !== rebuilt && cur !== spec) return;
  host.setClock(createEasySkyClock(host.readClockState));
}

export function rebuildEasySkyOnRigChange(
  prevSpec: SpectacleDocument | undefined,
  newRig: RigConfig,
): { changed: boolean; next: SpectacleDocument | undefined } {
  if (!prevSpec) return { changed: false, next: undefined };
  const next = buildEasySky(newRig, easySkyKinds(prevSpec));
  return { changed: next?.seed !== prevSpec.seed, next };
}

export function easySkyKinds(doc: SpectacleDocument | null | undefined): EasySkyKind[] {
  if (!doc?.programs?.length) return [];
  const ids = new Set(doc.programs.map((p) => p.id));
  return ALL_KINDS.filter((k) => ids.has(`easy-sky-${k}`));
}

function buildFlames(rig: RigConfig): { flames: SpectacleFlame[]; program: SpectacleProgram } {
  const deck = rig.platforms?.find((p) => p.id === 'easy-deck') ?? {
    x: 0,
    z: 0,
    width: rig.stageWidth,
    depth: rig.stageDepth,
    height: rig.stageHeight,
  };
  const W = deck.width;
  const D = deck.depth;
  const H = deck.height;
  const z = deck.z + D / 2 - 0.5;
  const y = H;
  const innerSpan = W - 1.2;
  const xOuter = W / 2 - 0.6 - innerSpan / 16;
  const xInner = W / 2 - 0.6 - (3 * innerSpan) / 16;
  const xs = [-xOuter, -xInner, xInner, xOuter];

  const flames: SpectacleFlame[] = xs.map((x, idx) => ({
    id: `easy-flame-${idx + 1}`,
    kind: 'projector',
    positionM: [Number(x.toFixed(4)), y, Number(z.toFixed(4))],
    yawDeg: 0,
    pitchDeg: 0,
    nozzleCount: 1,
    lengthM: 0.6,
    maxHeightM: 3.5,
    radiusM: 0.15,
    palette: 'natural',
  }));

  const keys: SpectacleLevelKey[] = [];
  for (const start of [0, 2000, 4000, 6000]) {
    keys.push(
      { atMs: start, level: 0 },
      { atMs: start + 120, level: 1 },
      { atMs: start + 700, level: 1 },
      { atMs: start + 900, level: 0 },
    );
  }

  const program: SpectacleProgram = {
    id: 'easy-sky-flames',
    durationMs: 9000,
    flameTracks: flames.map((f) => ({
      flameId: f.id,
      keys: keys.map((k) => ({ ...k })),
    })),
  };

  return { flames, program };
}

function buildFireworks(): { racks: SpectacleRack[]; program: SpectacleProgram } {
  const racks: SpectacleRack[] = [
    { id: 'easy-rack-1', positionM: [-12, 0.8, -70], quaternion: [0, 0, 0, 1] },
    { id: 'easy-rack-2', positionM: [0, 0.8, -70], quaternion: [0, 0, 0, 1] },
    { id: 'easy-rack-3', positionM: [12, 0.8, -70], quaternion: [0, 0, 0, 1] },
  ];
  const burstTimes = [1600, 2400, 3200, 4000, 4800, 5600, 6400];
  const rackOrder = [2, 1, 3, 2, 1, 3, 2];
  const palette: readonly SpectacleRgb[] = [
    [1, 0.75, 0.3],
    [0.4, 0.7, 1],
    [1, 0.35, 0.5],
  ];

  const fireworkEvents: SpectacleFireworkEvent[] = burstTimes.map((burstMs, i) => {
    const rackNum = rackOrder[i];
    const family: FireworkFamily = i === burstTimes.length - 1 ? 'willow' : 'peony';
    const rgb = palette[i % palette.length];
    return {
      id: `easy-shell-${i + 1}`,
      rackId: `easy-rack-${rackNum}`,
      family,
      launchMs: burstMs - 1500,
      burstMs,
      direction: [0, 1, 0],
      burstHeightM: rackNum === 2 ? 40 : 35,
      sizeM: 12,
      rgb: [rgb[0], rgb[1], rgb[2]],
    };
  });

  const program: SpectacleProgram = {
    id: 'easy-sky-fireworks',
    durationMs: 12_000,
    fireworkEvents,
  };

  return { racks, program };
}

function buildDrones(): { groups: SpectacleDroneGroup[]; program: SpectacleProgram } {
  const groups: SpectacleDroneGroup[] = [
    {
      id: 'easy-drones',
      count: 80,
      source: 'procedural',
      originM: [0, 0, -60],
      yawDeg: 0,
      scale: 1,
      minClearanceM: 0.5,
      startMs: 0,
      formation: {
        algorithm: 'sf-formations-1',
        seed: 182,
        keys: [
          {
            atMs: 0,
            shape: 'star',
            centerM: [0, 42, -60],
            sizeM: 14,
            yawDeg: 0,
            transitionMs: 2000,
            rgb: [0.35, 0.92, 1],
          },
        ],
      },
    },
  ];

  const program: SpectacleProgram = {
    id: 'easy-sky-drones',
    durationMs: 12_000,
    droneTracks: [
      {
        droneGroupId: 'easy-drones',
        startIndex: 0,
        count: 80,
        keys: [
          { atMs: 0, brightness: 0 },
          { atMs: 1500, brightness: 1 },
          { atMs: 10_500, brightness: 1 },
          { atMs: 12_000, brightness: 0 },
        ],
      },
    ],
  };

  return { groups, program };
}

/** Build a sealed Easy Build sky effects document, or `undefined` when no allowed kinds remain. */
export function buildEasySky(rig: RigConfig, kinds: readonly EasySkyKind[]): SpectacleDocument | undefined {
  const allowed = new Set(easySkyAllowed(rig));
  const selected = ALL_KINDS.filter((k) => allowed.has(k) && kinds.includes(k));
  if (selected.length === 0) return undefined;

  const doc: SpectacleDocument = {
    mode: 'preview-only',
    version: 1,
    seed: 0,
  };
  const programs: SpectacleProgram[] = [];

  if (selected.includes('flames')) {
    const { flames, program } = buildFlames(rig);
    doc.flames = flames;
    programs.push(program);
  }
  if (selected.includes('fireworks')) {
    const { racks, program } = buildFireworks();
    doc.fireworkRacks = racks;
    programs.push(program);
  }
  if (selected.includes('drones')) {
    const { groups, program } = buildDrones();
    doc.droneGroups = groups;
    programs.push(program);
  }

  doc.programs = programs;
  doc.seed = easySkySeed(doc);
  return doc;
}

export interface EasySkyClockState {
  readonly map: DemoTrackMap | null;
  readonly demoStep: number | null | undefined;
  readonly bpm: number;
  readonly playbackMs: number;
  readonly liveInput: boolean;
  readonly hasTake: boolean;
  readonly doc: SpectacleDocument | undefined;
}

export interface EasySkyClock {
  playhead(): number;
  readonly timeline: ShowTimeline;
}

/** Authoritative clock feeding Easy sky programs from the song map (or built-in demo timeline). */
export function createEasySkyClock(read: () => EasySkyClockState): EasySkyClock {
  let cachedMap: DemoTrackMap | null = null;
  let cachedBpm = -1;
  let cachedLive = false;
  let cachedTake = false;
  let cachedDoc: SpectacleDocument | undefined;
  let cachedTimeline: ShowTimeline | null = null;

  return {
    playhead(): number {
      const s = read();
      if (s.map) return Math.max(0, Number.isFinite(s.playbackMs) ? s.playbackMs : 0);
      if (s.demoStep !== null && s.demoStep !== undefined && Number.isFinite(s.demoStep)) {
        const bpm = s.bpm > 0 && Number.isFinite(s.bpm) ? s.bpm : 128;
        return Math.max(0, (s.demoStep * 15_000) / bpm);
      }
      return 0;
    },
    get timeline(): ShowTimeline {
      const s = read();
      const bpm = s.bpm > 0 && Number.isFinite(s.bpm) ? s.bpm : 128;
      if (
        cachedTimeline &&
        cachedMap === s.map &&
        cachedBpm === bpm &&
        cachedLive === s.liveInput &&
        cachedTake === s.hasTake &&
        cachedDoc === s.doc
      ) {
        return cachedTimeline;
      }

      const programIds = (s.doc?.programs ?? []).map((p) => p.id);
      const events: TimelineEvent[] = [];
      if (!s.hasTake && !s.liveInput && !s.map?.lightingProfileId && programIds.length > 0) {
        const sections = s.map ? s.map.timeline.sections : DEFAULT_DEMO_TIMELINE.sections;
        let lastAtMs: number | null = null;
        for (const sec of sections) {
          if (sec.role !== 'drop' && sec.role !== 'finale') continue;
          const rawMs = s.map
            ? demoTrackMsForStep(s.map, sec.startStep)
            : (sec.startStep * 15_000) / bpm;
          const atMs = Math.max(0, rawMs);
          if (lastAtMs !== null && atMs - lastAtMs < MIN_DROP_GAP_MS) continue;
          lastAtMs = atMs;
          events.push({
            atMs,
            spectacle: {
              stops: [...programIds],
              starts: programIds.map((programId) => ({ programId, offsetMs: 0 })),
            },
          });
        }
      }

      cachedMap = s.map;
      cachedBpm = bpm;
      cachedLive = s.liveInput;
      cachedTake = s.hasTake;
      cachedDoc = s.doc;
      cachedTimeline = { durationMs: CLOCK_DURATION_MS, events };
      return cachedTimeline;
    },
  };
}
