import type { ShowCameraShot } from '../../../data/cameraShotTypes';
import type { ShowTimeline, StageForgeShowFile, TimelineEvent } from '../../../data/showFile';
import type { RigConfig, ShowCue, ShowState } from '../../../types/show';
import type {
  FireworkFamily,
  SpectacleDocument,
  SpectacleDroneGroup,
  SpectacleEnvironment,
  SpectacleFireworkEvent,
  SpectacleFlame,
  SpectacleFlameTrack,
  SpectacleFountain,
  SpectacleFountainPattern,
  SpectacleFountainTrack,
  SpectacleLevelKey,
  SpectacleProgram,
  SpectacleRack,
  SpectacleRgb,
  SpectacleRgbw,
  SpectacleWaterLight,
  SpectacleWaterLightTrack,
} from '../../../types/spectacleTypes';
import { hash01 } from '../../core/spectacleMath';

/**
 * Wave F6 lazy flagship show & outdoor waterfront sandbox (`0 B` in `index.html` / `xr-show.html` static closures).
 *
 * Exports BOTH:
 *  - `buildBlankLagoonCanvas()` — Planet Coaster / Planet Zoo-style empty Lagoon waterfront park ready for users
 *    to design their own fountains, flames, fireworks, drones, lights, lasers, and whole-show timeline from scratch.
 *  - `buildLagoonNocturneShow()` — Complete 360 s / 5-act flagship spectacular ("Lagoon Nocturne", 21,600 frames @ 60 fps)
 *    authored 100% out of editable v24 fixtures, programs, cues, camera shots, and unified Show Timeline bindings.
 *
 * Pure & deterministic (`FL6`: zero wall clocks, zero `Math.random`, zero `+= dt`; `FL1`: strictly virtual preview).
 */
export const LAGOON_SHOW_SENTINEL = 'stageforge.spectacle.show.v1';

export const LAGOON_SHOW_DURATION_MS = 360_000;
export const LAGOON_SHOW_BLACKOUT_START_MS = 358_000;
export const LAGOON_SHOW_SEED = 20260601;
export const LAGOON_SHOW_SHELL_COUNT = 600;
export const LAGOON_SHOW_DRONE_COUNT = 1000;
export const LAGOON_SHOW_SCHEMA_URL = 'https://jbrick2070.github.io/stageforge/schemas/show-v24.schema.json';

export interface LagoonActDescriptor {
  readonly index: number;
  readonly id: string;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly programId: string;
  readonly cueId: string;
  readonly summary: string;
}

export const LAGOON_NOCTURNE_ACTS: readonly LagoonActDescriptor[] = Object.freeze([
  Object.freeze({
    index: 1,
    id: 'act-1',
    title: 'Act 1 · Awakening',
    startMs: 0,
    endMs: 60_000,
    programId: 'prog-act1-awakening',
    cueId: 'cue-act1-awakening',
    summary: 'Lagoon shimmer, restrained underwater RGBW, opening jets, castle reveal & overhead lasers',
  }),
  Object.freeze({
    index: 2,
    id: 'act-2',
    title: 'Act 2 · Water Ballet',
    startMs: 60_000,
    endMs: 130_000,
    programId: 'prog-act2-water-ballet',
    cueId: 'cue-act2-water-ballet',
    summary: '64 dancing fountain jets (wave / chase / pulse / fan sweeps) + moving-head interplay',
  }),
  Object.freeze({
    index: 3,
    id: 'act-3',
    title: 'Act 3 · Fire Line',
    startMs: 130_000,
    endMs: 200_000,
    programId: 'prog-act3-fire-line',
    cueId: 'cue-act3-fire-line',
    summary: '48 stage & pontoon flame nozzles on downbeats, warm uniform rig spill & fountain counterpoint',
  }),
  Object.freeze({
    index: 4,
    id: 'act-4',
    title: 'Act 4 · Constellations',
    startMs: 200_000,
    endMs: 280_000,
    programId: 'prog-act4-constellations',
    cueId: 'cue-act4-constellations',
    summary: '1,000 light drones: grid -> heart -> star -> "LAGOON" -> arch above the castle spires',
  }),
  Object.freeze({
    index: 5,
    id: 'act-5',
    title: 'Act 5 · Grand Finale',
    startMs: 280_000,
    endMs: 360_000,
    programId: 'prog-act5-grand-finale',
    cueId: 'cue-act5-grand-finale',
    summary: '600 firework shells across all 9 families + full ensemble + fade to exact black (358–360 s)',
  }),
]);

const ALL_FIREWORK_FAMILIES: readonly FireworkFamily[] = [
  'peony',
  'chrysanthemum',
  'willow',
  'brocade',
  'crossette',
  'mine',
  'comet',
  'ring',
  'palm',
];

const FINALE_PALETTE: readonly SpectacleRgb[] = [
  [1.0, 0.78, 0.25], // Gold
  [0.24, 0.78, 1.0], // Lagoon Cyan
  [1.0, 0.28, 0.42], // Rose Crimson
  [0.95, 0.96, 1.0], // Silver White
  [0.45, 0.35, 1.0], // Royal Indigo
  [0.22, 0.95, 0.62], // Emerald Mint
  [1.0, 0.52, 0.16], // Warm Amber
];

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function createDefaultLagoonEnvironment(seed = LAGOON_SHOW_SEED): SpectacleEnvironment {
  return {
    kind: 'lagoon-night',
    seed,
    widthM: 180,
    depthM: 120,
    waterLevelM: -0.2,
    listeningPositionM: [0, 2, 26],
    farClipM: 690, // 600 m bounds * 1.15 = 690 m (in [220, 1500])
  };
}

/**
 * Floating barge stage rig on `venue: 'festival'` (`48` moving heads, `6` overhead lasers, `2` LED wall surfaces,
 * zero DMX address collisions, lean XR base geometry).
 */
export function buildLagoonBargeRig(name = 'Lagoon Nocturne Barge Rig'): RigConfig {
  return {
    name,
    venue: 'festival',
    stageWidth: 28,
    stageDepth: 13,
    stageHeight: 2.2,
    ledWall: {
      enabled: true,
      width: 20,
      height: 8.5,
      curved: false,
      sideWings: true,
    },
    audioRig: {
      lineArrays: true,
      speakerProfile: 'k2',
      boxesPerSide: 8,
      monitorCount: 4,
      subWall: true,
      subCount: 8,
      djBooth: false,
      crowdDensity: 0.45,
    },
    trussPods: [
      {
        id: 'pod-front',
        name: 'Barge Downstage Truss',
        shape: 'box',
        width: 24,
        x: 0,
        baseY: 12.6,
        z: 5.2,
        rotationY: 0,
        motorized: true,
        motorMinY: 8.5,
        motorMaxY: 14.2,
        fixtures: [
          { id: 'lg-ds-beam', type: 'beam', modelName: 'Sharpy X-Beam 350', count: 16, dmxUniverse: 1, dmxStartChannel: 1 },
          { id: 'lg-ds-blinder', type: 'blinder', modelName: 'Molefay 4-Lite Warm', count: 4, dmxUniverse: 1, dmxStartChannel: 257 },
          { id: 'lg-ds-laser', type: 'laser', modelName: 'KVANT Clubmax 12W', count: 2, dmxUniverse: 2, dmxStartChannel: 1 },
        ],
      },
      {
        id: 'pod-mid',
        name: 'Barge Mid Wash Bridge',
        shape: 'box',
        width: 22,
        x: 0,
        baseY: 12.0,
        z: 0.2,
        rotationY: 0,
        motorized: true,
        motorMinY: 8.5,
        motorMaxY: 14.0,
        fixtures: [
          { id: 'lg-mid-wash', type: 'wash', modelName: 'MAC Aura XB', count: 16, dmxUniverse: 1, dmxStartChannel: 273 },
        ],
      },
      {
        id: 'pod-back',
        name: 'Barge Upstage Skyline Bar',
        shape: 'box',
        width: 24,
        x: 0,
        baseY: 13.4,
        z: -4.8,
        rotationY: 0,
        motorized: true,
        motorMinY: 9.2,
        motorMaxY: 14.6,
        fixtures: [
          { id: 'lg-us-beam', type: 'beam', modelName: 'Sharpy X-Beam 350', count: 8, dmxUniverse: 2, dmxStartChannel: 37 },
          { id: 'lg-us-laser', type: 'laser', modelName: 'KVANT Clubmax 12W', count: 4, dmxUniverse: 2, dmxStartChannel: 165 },
        ],
      },
    ],
    floorFx: [
      { id: 'lg-fbeam', type: 'floor_beam', modelName: 'MegaPointe Floor Beam', count: 8, x: 0, z: -3.2, spread: 21, dmxUniverse: 2, dmxStartChannel: 237 },
      { id: 'lg-hazer', type: 'hazer', modelName: 'MDG ATMe Touring Hazer', count: 2, x: 0, z: -2.0, spread: 18, dmxUniverse: 2, dmxStartChannel: 365 },
    ],
  };
}

function makeBaseLook(overrides: Partial<ShowState> = {}): ShowState {
  const base: ShowState = {
    masterDimmer: 1,
    blackout: false,
    autoDirector: false,
    audioReactive: false,
    bpm: 120,
    beamIntensity: 0.52,
    washIntensity: 0.45,
    beamZoom: 0.26,
    goboPrism: false,
    primaryColor: '#38bdf8',
    accentColor: '#fbbf24',
    colorSplitMode: 'solid',
    movementMode: 'fan',
    movementSpeed: 0.18,
    movementSpread: 0.48,
    manualPan: 0,
    manualTilt: 0.25,
    strobeRate: 0,
    blinderLevel: 0,
    laser: {
      enabled: true,
      intensity: 0.42,
      pattern: 'fan',
      beamCount: 8,
      colorMode: 'dual',
      spreadX: 0.65,
      spreadY: 0.35,
      speed: 0.22,
      tilt: 0.32,
      rotation: 0,
      strobe: 0,
      audienceScan: false,
    },
    motors: {
      mode: 'breathe',
      speed: 0.16,
      podTargets: {},
    },
    atmo: {
      hazeLevel: 0.34,
      smokeOutput: 0,
      co2Active: false,
      co2AutoOnDrop: false,
    },
    led: {
      enabled: true,
      brightness: 0.55,
      visualMode: 'cybergrid',
      speed: 0.25,
      tourText: 'LAGOON NOCTURNE',
      customMediaUrl: null,
      customMediaType: null,
    },
    bloomStrength: 0.55,
  };
  return {
    ...base,
    ...overrides,
    laser: { ...base.laser, ...(overrides.laser ?? {}) },
    motors: { ...base.motors, ...(overrides.motors ?? {}) },
    atmo: { ...base.atmo, ...(overrides.atmo ?? {}) },
    led: { ...base.led, ...(overrides.led ?? {}) },
  };
}

function buildLagoonCameraShots(): ShowCameraShot[] {
  return [
    { id: 'shot-foh-wide', name: 'FOH Waterfront Wide', position: [0, 8.5, 34], target: [0, 14, -36], fov: 56 },
    { id: 'shot-water-low', name: 'Low Lagoon Promenade', position: [-8, 6.2, 32], target: [0, 12, -26], fov: 54 },
    { id: 'shot-fire-barge', name: 'Barge Flame Line', position: [12, 4.6, 20], target: [0, 6.5, -6], fov: 50 },
    { id: 'shot-sky-drones', name: 'Castle & Drone Sky', position: [0, 10, 40], target: [0, 52, -52], fov: 62 },
    { id: 'shot-finale-panorama', name: 'Grand Finale Panorama', position: [0, 14, 46], target: [0, 44, -56], fov: 64 },
  ];
}

/**
 * Planet Coaster / Planet Zoo-style empty Lagoon Waterfront sandbox (`v24` `ShowFile`):
 * ready for users to place fountains, flames, fireworks, drones, trusses, lights & lasers and sequence their own show.
 */
export function buildBlankLagoonCanvas(): StageForgeShowFile {
  const rig = buildLagoonBargeRig('Blank Lagoon Canvas');
  const look = makeBaseLook({
    beamIntensity: 0.38,
    washIntensity: 0.42,
    laser: {
      enabled: false,
      intensity: 0,
      pattern: 'fan',
      beamCount: 8,
      colorMode: 'primary',
      spreadX: 0.5,
      spreadY: 0.3,
      speed: 0.2,
      tilt: 0.35,
      rotation: 0,
      strobe: 0,
      audienceScan: false,
    },
    led: {
      enabled: true,
      brightness: 0.4,
      visualMode: 'tour_text',
      speed: 0.2,
      tourText: 'LAGOON SANDBOX',
      customMediaUrl: null,
      customMediaType: null,
    },
  });
  const cues: ShowCue[] = [
    {
      id: 'cue-lagoon-open',
      name: 'Lagoon Night Base',
      tag: 'BASE',
      accent: '#38bdf8',
      shot: { id: 'shot-foh-wide', moveMs: 0, ease: 'smooth' },
      state: look,
    },
  ];
  const spectacle: SpectacleDocument = {
    mode: 'preview-only',
    version: 1,
    seed: LAGOON_SHOW_SEED,
    environment: createDefaultLagoonEnvironment(LAGOON_SHOW_SEED),
  };
  return {
    $schema: LAGOON_SHOW_SCHEMA_URL,
    format: 'stageforge-show',
    version: 24,
    rig,
    cameraShots: buildLagoonCameraShots(),
    spectacle,
    cues,
    activeCueId: cues[0].id,
    look,
    controls: { camera: 'foh', volume: 0.72 },
    media: {
      music: { kind: 'none', name: '', playing: false },
      screen: { target: 'main-led', kind: 'none', name: '', playing: false },
    },
  };
}

function buildFlames(): SpectacleFlame[] {
  const flames: SpectacleFlame[] = [];
  // 16 single-nozzle flame projectors spanning the downstage barge rim (x = -12.5..+12.5 m)
  for (let i = 0; i < 16; i++) {
    const t = i / 15;
    const x = round3(-12.5 + t * 25.0);
    const id = `flame-proj-${String(i + 1).padStart(2, '0')}`;
    flames.push({
      id,
      label: `Barge Flame ${i + 1}`,
      kind: 'projector',
      positionM: [x, 2.25, 6.2],
      yawDeg: 0,
      pitchDeg: 0,
      nozzleCount: 1,
      lengthM: 0.4,
      maxHeightM: 6.5,
      radiusM: 0.32,
      palette: i % 4 === 0 ? 'warm' : 'natural',
      kelvin: i % 4 === 0 ? 1650 : 1850,
    });
  }
  // 4 x 8-nozzle flame bars (32 nozzles) on left/right floating pontoons & stage wings => 16 + 32 = 48 nozzles total!
  const barSpecs: ReadonlyArray<{ id: string; label: string; x: number; z: number; yawDeg: number; palette: SpectacleFlame['palette'] }> = [
    { id: 'flame-bar-far-l', label: 'Port Pontoon Flame Bar', x: -26, z: -4, yawDeg: 10, palette: 'natural' },
    { id: 'flame-bar-mid-l', label: 'Port Wing Flame Bar', x: -17.5, z: 1.5, yawDeg: 5, palette: 'warm' },
    { id: 'flame-bar-mid-r', label: 'Starboard Wing Flame Bar', x: 17.5, z: 1.5, yawDeg: -5, palette: 'warm' },
    { id: 'flame-bar-far-r', label: 'Starboard Pontoon Flame Bar', x: 26, z: -4, yawDeg: -10, palette: 'natural' },
  ];
  for (const b of barSpecs) {
    flames.push({
      id: b.id,
      label: b.label,
      kind: 'bar',
      positionM: [b.x, 0.7, b.z],
      yawDeg: b.yawDeg,
      pitchDeg: 0,
      nozzleCount: 8,
      lengthM: 5.4,
      maxHeightM: 5.5,
      radiusM: 0.24,
      palette: b.palette,
      kelvin: b.palette === 'warm' ? 1600 : 1850,
    });
  }
  return flames;
}

function buildWaterLights(): SpectacleWaterLight[] {
  const lights: SpectacleWaterLight[] = [];
  for (let i = 0; i < 32; i++) {
    const t = i / 31;
    const x = round3(-40 + t * 80);
    lights.push({
      id: `wl-${String(i + 1).padStart(2, '0')}`,
      label: `Lagoon Light ${i + 1}`,
      positionM: [x, -0.32, -18],
      yawDeg: 0,
      pitchDeg: 85,
      coneHalfAngleDeg: 34,
      rgbw: [0.12, 0.55, 0.95, 0.18],
      intensity: 0.72,
    });
  }
  return lights;
}

function buildFountains(waterLights: readonly SpectacleWaterLight[]): SpectacleFountain[] {
  const fountains: SpectacleFountain[] = [];
  const nearestLight = (x: number): string[] => {
    const idx = Math.max(0, Math.min(waterLights.length - 1, Math.round(((x + 40) / 80) * (waterLights.length - 1))));
    return [waterLights[idx].id];
  };

  // 48 single nozzles across the lagoon manifold (24 arc, 16 shooter, 8 mist)
  for (let i = 0; i < 48; i++) {
    const t = i / 47;
    const x = round3(-41 + t * 82);
    const kind: SpectacleFountain['kind'] = i % 6 === 0 ? 'mist' : i % 3 === 1 ? 'shooter' : 'arc';
    const id = `fnt-${String(i + 1).padStart(2, '0')}`;
    fountains.push({
      id,
      label: `Lagoon Jet ${i + 1}`,
      kind,
      positionM: [x, -0.2, -18],
      yawDeg: kind === 'arc' ? (x < 0 ? 18 : -18) : 0,
      pitchDeg: kind === 'arc' ? 68 : 88,
      maxHeightM: kind === 'shooter' ? 24 : kind === 'arc' ? 16 : 9,
      valveLagMs: 140,
      waterLightIds: nearestLight(x),
    });
  }
  // 2 hero center fan nozzles (fanCount = 8 each -> 16 jets) => 48 + 16 = EXACTLY 64 expanded fountain jets!
  for (const [id, label, x] of [
    ['fnt-fan-l', 'Center Port Fan (8-jet)', -6.5],
    ['fnt-fan-r', 'Center Starboard Fan (8-jet)', 6.5],
  ] as const) {
    fountains.push({
      id,
      label,
      kind: 'fan',
      positionM: [x, -0.2, -16],
      yawDeg: 0,
      pitchDeg: 78,
      maxHeightM: 22,
      fanCount: 8,
      valveLagMs: 160,
      waterLightIds: nearestLight(x),
    });
  }
  return fountains;
}

function buildFireworkRacks(): SpectacleRack[] {
  const xs = [-48, -24, 0, 24, 48];
  return xs.map((x, idx) => ({
    id: `rack-${idx + 1}`,
    label: `Shore Mortar Rack ${idx + 1}`,
    positionM: [x, 0.8, -74],
    quaternion: [0, 0, 0, 1],
  }));
}

function buildDroneGroups(): SpectacleDroneGroup[] {
  return [
    {
      id: 'drones-lagoon',
      label: 'Lagoon Nocturne 1,000-Drone Swarm',
      count: LAGOON_SHOW_DRONE_COUNT,
      source: 'procedural',
      originM: [0, 0, -52],
      yawDeg: 0,
      scale: 1,
      minClearanceM: 1.5,
      startMs: 200_000,
      formation: {
        algorithm: 'sf-formations-1',
        seed: LAGOON_SHOW_SEED + 4,
        keys: [
          {
            atMs: 0,
            shape: 'grid',
            centerM: [0, 56, 0],
            sizeM: 76,
            yawDeg: 0,
            transitionMs: 6000,
            rgb: [0.22, 0.72, 1.0],
          },
          {
            atMs: 22_000,
            shape: 'heart',
            centerM: [0, 64, 0],
            sizeM: 120,
            yawDeg: -16,
            transitionMs: 16_000,
            rgb: [1.0, 0.28, 0.48],
          },
          {
            atMs: 44_000,
            shape: 'star',
            centerM: [0, 68, 0],
            sizeM: 124,
            yawDeg: 38,
            transitionMs: 16_000,
            rgb: [1.0, 0.82, 0.25],
          },
          {
            atMs: 74_000,
            shape: 'text',
            text: 'LAGOON',
            centerM: [0, 72, 0],
            sizeM: 256,
            yawDeg: 0,
            transitionMs: 24_000,
            rgb: [0.35, 0.92, 1.0],
          },
          {
            atMs: 152_000,
            shape: 'arch',
            centerM: [0, 62, 0],
            sizeM: 152,
            yawDeg: -14,
            transitionMs: 22_000,
            rgb: [1.0, 0.65, 0.22],
          },
        ],
      },
    },
  ];
}

function makeWaterLightProgramTracks(
  waterLights: readonly SpectacleWaterLight[],
  keyframes: ReadonlyArray<{ atMs: number; rgbw: SpectacleRgbw; intensity: number }>,
): SpectacleWaterLightTrack[] {
  return waterLights.map((wl, i) => ({
    waterLightId: wl.id,
    keys: keyframes.map((k) => {
      // Subtle deterministic phase offset across the lagoon width while keeping strictly monotonic times.
      const shift = k.atMs === 0 ? 0 : Math.min(200, (i % 4) * 40);
      return {
        atMs: Math.min(keyframes[keyframes.length - 1].atMs, k.atMs + shift),
        rgbw: [...k.rgbw] as SpectacleRgbw,
        intensity: k.intensity,
      };
    }).filter((item, idx, arr) => idx === 0 || item.atMs > arr[idx - 1].atMs),
  }));
}

function buildAct3FlameTracks(flames: readonly SpectacleFlame[]): SpectacleFlameTrack[] {
  // 70 s fire choreography: rhythmic musical downbeat pulses, center-out cascades, and warm crescendo wall.
  return flames.map((flame, idx) => {
    const keys: SpectacleLevelKey[] = [];
    const pushPulse = (atMs: number, durMs: number, peak: number) => {
      if (atMs < 0 || atMs + durMs + 220 > 69_500) return;
      if (keys.length && atMs <= keys[keys.length - 1].atMs + 100) return;
      keys.push({ atMs, level: 0 });
      keys.push({ atMs: atMs + 120, level: round3(peak) });
      keys.push({ atMs: atMs + durMs, level: round3(peak * 0.85) });
      keys.push({ atMs: atMs + durMs + 200, level: 0 });
    };
    const isBar = flame.kind === 'bar';
    const cascadeDelay = (idx % 16) * 140;
    // Phrase 1 (2–22 s): alternating projector pulses on 4-beat downbeats
    for (let beat = 0; beat < 5; beat++) {
      if (!isBar && (idx + beat) % 2 === 0) {
        pushPulse(2000 + beat * 4000, 900, 0.72);
      }
    }
    // Phrase 2 (24–46 s): sweeping wave cascades across all projectors & pontoon bars
    pushPulse(24_000 + cascadeDelay, 1100, isBar ? 0.85 : 0.82);
    pushPulse(34_000 + (15 - (idx % 16)) * 140, 1200, isBar ? 0.90 : 0.88);
    // Phrase 3 (48–66 s): full synchronized fire-line finale hits on 4-second bars
    pushPulse(48_000, 1400, 0.92);
    pushPulse(54_000, 1600, 0.96);
    pushPulse(60_000, 2200, 1.0);
    if (keys.length === 0) {
      keys.push({ atMs: 0, level: 0 }, { atMs: 69_000, level: 0 });
    }
    return { flameId: flame.id, keys };
  });
}

function buildAct5FinaleFireworks(racks: readonly SpectacleRack[]): SpectacleFireworkEvent[] {
  // EXACTLY 600 shells across ALL 9 families inside Act 5 (program duration 80,000 ms, all bursts <= 76,500 ms so
  // sky flashes & stars finish cleanly before the 358–360 s exact blackout!).
  const events: SpectacleFireworkEvent[] = [];
  const seedBase = LAGOON_SHOW_SEED + 500;
  for (let i = 0; i < LAGOON_SHOW_SHELL_COUNT; i++) {
    const progress = i / (LAGOON_SHOW_SHELL_COUNT - 1);
    // Smooth musical cadence across the 73.2 s Act 5 finale (keeps all 600 shells <= 3 Hz in every 8x8 cell).
    const eased = Math.pow(progress, 0.96);
    const burstMs = Math.round(2800 + eased * 73_200); // 2,800..76,000 ms (show 282.8..356.0 s)
    // Guarantee every single family appears evenly (66-67 shells per family across all 9 families!).
    const family = ALL_FIREWORK_FAMILIES[i % ALL_FIREWORK_FAMILIES.length];
    const rack = racks[i % racks.length];
    const h0 = hash01(seedBase, i * 3);
    const h1 = hash01(seedBase, i * 3 + 1);
    const h2 = hash01(seedBase, i * 3 + 2);

    const isGroundEffect = family === 'mine';
    const burstHeightM = isGroundEffect ? round3(18 + h0 * 14) : round3(58 + h0 * 56 + progress * 16);
    const liftMs = isGroundEffect ? 250 : Math.round(1450 + (burstHeightM / 120) * 1400);
    const launchMs = Math.max(0, burstMs - liftMs);
    const sizeM = isGroundEffect ? round3(11 + h1 * 7) : round3(18 + h1 * 18 + progress * 4);

    // Subtle fan spread per rack while angling outer racks gently inward inside the panorama frame.
    const inwardBias = -rack.positionM[0] * 0.0025;
    const dx = round3(inwardBias + (h1 - 0.5) * 0.20);
    const dz = round3((h2 - 0.5) * 0.14);
    const dy = 1.0;
    const len = Math.hypot(dx, dy, dz);
    const paletteColor = FINALE_PALETTE[(i + Math.floor(progress * 5)) % FINALE_PALETTE.length];

    events.push({
      id: `shell-${String(i + 1).padStart(3, '0')}`,
      rackId: rack.id,
      family,
      launchMs,
      burstMs,
      direction: [round3(dx / len), round3(dy / len), round3(dz / len)],
      burstHeightM,
      sizeM,
      rgb: [...paletteColor] as SpectacleRgb,
      seed: ((seedBase + i * 2654435761) >>> 0),
    });
  }
  return events;
}

function buildPrograms(
  flames: readonly SpectacleFlame[],
  fountains: readonly SpectacleFountain[],
  waterLights: readonly SpectacleWaterLight[],
  racks: readonly SpectacleRack[],
): SpectacleProgram[] {
  const allFountainIds = fountains.map((f) => f.id);
  const mistAndInnerIds = fountains.filter((f, idx) => f.kind === 'mist' || (idx >= 16 && idx < 32)).map((f) => f.id);
  const outerArcIds = fountains.filter((f) => f.kind === 'arc').map((f) => f.id);
  const shooterIds = fountains.filter((f) => f.kind === 'shooter').map((f) => f.id);
  const fanIds = fountains.filter((f) => f.kind === 'fan').map((f) => f.id);

  // Act 1 — Awakening (0–60 s)
  const act1: SpectacleProgram = {
    id: 'prog-act1-awakening',
    label: 'Act 1 · Awakening',
    durationMs: 60_000,
    fountainPatterns: [
      { id: 'a1-mist-breathe', label: 'Opening Mist Swell', pattern: 'pulse', fountainIds: mistAndInnerIds, startMs: 4000, durationMs: 52_000, periodMs: 6500, level: 0.42 },
      { id: 'a1-arc-wave', label: 'Lagoon Ripple Wave', pattern: 'wave', fountainIds: outerArcIds, startMs: 18_000, durationMs: 40_000, periodMs: 5000, level: 0.56 },
    ],
    waterLightTracks: makeWaterLightProgramTracks(waterLights, [
      { atMs: 0, rgbw: [0.05, 0.28, 0.72, 0.08], intensity: 0.22 },
      { atMs: 20_000, rgbw: [0.12, 0.52, 0.92, 0.16], intensity: 0.55 },
      { atMs: 45_000, rgbw: [0.22, 0.68, 1.0, 0.25], intensity: 0.72 },
      { atMs: 59_500, rgbw: [0.18, 0.58, 0.95, 0.20], intensity: 0.68 },
    ]),
    // Keep the 1,000-drone swarm dark until Act 4 · Constellations rises at 200 s.
    droneTracks: [
      { droneGroupId: 'drones-lagoon', startIndex: 0, count: LAGOON_SHOW_DRONE_COUNT, keys: [{ atMs: 0, brightness: 0 }, { atMs: 59_500, brightness: 0 }] },
    ],
  };

  // Act 2 — Water Ballet (60–130 s, duration 70 s)
  const act2Patterns: SpectacleFountainPattern[] = [
    { id: 'a2-wave-sweep', label: 'Full Lagoon Wave', pattern: 'wave', fountainIds: allFountainIds, startMs: 0, durationMs: 26_000, periodMs: 4400, level: 0.78 },
    { id: 'a2-chase-arcs', label: 'Counter-Chase Arcs', pattern: 'chase', fountainIds: outerArcIds, startMs: 26_000, durationMs: 22_000, periodMs: 4200, level: 0.78 },
    { id: 'a2-shooter-pulse', label: 'High Shooter Accents', pattern: 'pulse', fountainIds: shooterIds, startMs: 28_000, durationMs: 40_000, periodMs: 4600, level: 0.82 },
    { id: 'a2-unison-crescendo', label: 'Unison Water Curtain', pattern: 'unison', fountainIds: allFountainIds, startMs: 50_000, durationMs: 19_000, periodMs: 4800, level: 0.88 },
  ];
  const act2FanTracks: SpectacleFountainTrack[] = fanIds.map((fid, i) => ({
    fountainId: fid,
    keys: [
      { atMs: 0, level: 0.2 },
      { atMs: 12_000 + i * 1000, level: 0.85 },
      { atMs: 30_000, level: 0.45 },
      { atMs: 46_000 + i * 1000, level: 0.98 },
      { atMs: 66_000, level: 0.72 },
      { atMs: 69_500, level: 0.25 },
    ],
  }));
  const act2: SpectacleProgram = {
    id: 'prog-act2-water-ballet',
    label: 'Act 2 · Water Ballet',
    durationMs: 70_000,
    fountainPatterns: act2Patterns,
    fountainTracks: act2FanTracks,
    waterLightTracks: makeWaterLightProgramTracks(waterLights, [
      { atMs: 0, rgbw: [0.10, 0.65, 1.0, 0.22], intensity: 0.78 },
      { atMs: 24_000, rgbw: [0.18, 0.92, 0.82, 0.28], intensity: 0.88 },
      { atMs: 48_000, rgbw: [0.45, 0.52, 1.0, 0.35], intensity: 0.94 },
      { atMs: 69_500, rgbw: [0.85, 0.48, 0.16, 0.22], intensity: 0.76 },
    ]),
    droneTracks: [
      { droneGroupId: 'drones-lagoon', startIndex: 0, count: LAGOON_SHOW_DRONE_COUNT, keys: [{ atMs: 0, brightness: 0 }, { atMs: 69_500, brightness: 0 }] },
    ],
  };

  // Act 3 — Fire Line (130–200 s, duration 70 s)
  const act3: SpectacleProgram = {
    id: 'prog-act3-fire-line',
    label: 'Act 3 · Fire Line',
    durationMs: 70_000,
    flameTracks: buildAct3FlameTracks(flames),
    fountainPatterns: [
      { id: 'a3-counter-pulse', label: 'Fire Counterpoint Jets', pattern: 'pulse', fountainIds: shooterIds, startMs: 4000, durationMs: 62_000, periodMs: 4000, level: 0.68 },
    ],
    waterLightTracks: makeWaterLightProgramTracks(waterLights, [
      { atMs: 0, rgbw: [0.95, 0.42, 0.10, 0.15], intensity: 0.74 },
      { atMs: 32_000, rgbw: [1.0, 0.22, 0.08, 0.12], intensity: 0.86 },
      { atMs: 62_000, rgbw: [1.0, 0.58, 0.16, 0.24], intensity: 0.90 },
      { atMs: 69_500, rgbw: [0.18, 0.30, 0.82, 0.10], intensity: 0.36 },
    ]),
    droneTracks: [
      { droneGroupId: 'drones-lagoon', startIndex: 0, count: LAGOON_SHOW_DRONE_COUNT, keys: [{ atMs: 0, brightness: 0 }, { atMs: 69_500, brightness: 0 }] },
    ],
  };

  // Act 4 — Constellations (200–280 s, duration 80 s)
  const act4: SpectacleProgram = {
    id: 'prog-act4-constellations',
    label: 'Act 4 · Constellations',
    durationMs: 80_000,
    fountainPatterns: [
      { id: 'a4-mist-mirror', label: 'Constellation Mist Mirror', pattern: 'wave', fountainIds: mistAndInnerIds, startMs: 2000, durationMs: 76_000, periodMs: 7000, level: 0.34 },
    ],
    waterLightTracks: makeWaterLightProgramTracks(waterLights, [
      { atMs: 0, rgbw: [0.14, 0.26, 0.88, 0.08], intensity: 0.38 },
      { atMs: 36_000, rgbw: [0.36, 0.24, 0.96, 0.14], intensity: 0.46 },
      { atMs: 79_500, rgbw: [0.24, 0.62, 1.0, 0.22], intensity: 0.65 },
    ]),
    droneTracks: [
      {
        droneGroupId: 'drones-lagoon',
        startIndex: 0,
        count: LAGOON_SHOW_DRONE_COUNT,
        keys: [
          { atMs: 0, brightness: 0 },
          { atMs: 3600, brightness: 0 },
          { atMs: 7500, brightness: 0.88 },
          { atMs: 50_000, brightness: 0.95 },
          { atMs: 79_500, brightness: 0.90 },
        ],
      },
    ],
  };

  // Act 5 — Grand Finale (280–360 s, duration 80 s, deliberate fade to 0 at 77.5–78 s => 358–360 s exact blackout!)
  const finaleFlameTracks: SpectacleFlameTrack[] = flames.map((flame, idx) => ({
    flameId: flame.id,
    keys: [
      { atMs: 0, level: 0 },
      { atMs: 12_000 + (idx % 8) * 180, level: 0.78 },
      { atMs: 14_200 + (idx % 8) * 180, level: 0 },
      { atMs: 36_000, level: 0.88 },
      { atMs: 38_500, level: 0 },
      { atMs: 56_000, level: 0.95 },
      { atMs: 60_000, level: 0 },
      { atMs: 68_000, level: 1.0 },
      { atMs: 75_500, level: 0.92 },
      { atMs: 77_200, level: 0 },
    ],
  }));

  const act5: SpectacleProgram = {
    id: 'prog-act5-grand-finale',
    label: 'Act 5 · Grand Finale',
    durationMs: 80_000,
    flameTracks: finaleFlameTracks,
    fountainPatterns: [
      { id: 'a5-finale-wave', label: 'Grand Finale Wave', pattern: 'wave', fountainIds: allFountainIds, startMs: 0, durationMs: 42_000, periodMs: 4500, level: 0.82 },
      { id: 'a5-finale-unison', label: 'Grand Finale Full Curtain', pattern: 'unison', fountainIds: allFountainIds, startMs: 42_000, durationMs: 35_000, periodMs: 5000, level: 0.86 },
    ],
    waterLightTracks: makeWaterLightProgramTracks(waterLights, [
      { atMs: 0, rgbw: [0.35, 0.76, 1.0, 0.30], intensity: 0.85 },
      { atMs: 28_000, rgbw: [1.0, 0.68, 0.18, 0.42], intensity: 0.96 },
      { atMs: 56_000, rgbw: [1.0, 0.38, 0.56, 0.48], intensity: 1.0 },
      { atMs: 76_000, rgbw: [1.0, 0.82, 0.35, 0.50], intensity: 0.85 },
      { atMs: 77_800, rgbw: [0, 0, 0, 0], intensity: 0 },
    ]),
    fireworkEvents: buildAct5FinaleFireworks(racks),
    droneTracks: [
      {
        droneGroupId: 'drones-lagoon',
        startIndex: 0,
        count: LAGOON_SHOW_DRONE_COUNT,
        keys: [
          { atMs: 0, brightness: 0.90 },
          { atMs: 68_000, brightness: 0.84 },
          { atMs: 76_500, brightness: 0.42 },
          { atMs: 77_800, brightness: 0 },
        ],
      },
    ],
  };

  return [act1, act2, act3, act4, act5];
}

function buildCuesAndTimeline(rig: RigConfig): {
  cues: ShowCue[];
  timeline: ShowTimeline;
  openingLook: ShowState;
} {
  const act1Look = makeBaseLook({
    beamIntensity: 0.44,
    washIntensity: 0.42,
    beamZoom: 0.22,
    primaryColor: '#38bdf8',
    accentColor: '#93c5fd',
    colorSplitMode: 'solid',
    movementMode: 'fan',
    movementSpeed: 0.12,
    movementSpread: 0.42,
    laser: {
      enabled: true,
      intensity: 0.38,
      pattern: 'fan',
      beamCount: 8,
      colorMode: 'primary',
      spreadX: 0.62,
      spreadY: 0.28,
      speed: 0.14,
      tilt: 0.36,
      rotation: 0,
      strobe: 0,
      audienceScan: false,
    },
    led: { enabled: true, brightness: 0.48, visualMode: 'cybergrid', speed: 0.2, tourText: 'ACT I · AWAKENING', customMediaUrl: null, customMediaType: null },
  });

  const act2Look = makeBaseLook({
    beamIntensity: 0.68,
    washIntensity: 0.66,
    beamZoom: 0.34,
    primaryColor: '#22d3ee',
    accentColor: '#3b82f6',
    colorSplitMode: 'alternate',
    movementMode: 'sweep',
    movementSpeed: 0.24,
    movementSpread: 0.65,
    laser: {
      enabled: true,
      intensity: 0.56,
      pattern: 'wave',
      beamCount: 12,
      colorMode: 'cyan_magenta',
      spreadX: 0.78,
      spreadY: 0.40,
      speed: 0.26,
      tilt: 0.28,
      rotation: 0,
      strobe: 0,
      audienceScan: false,
    },
    led: { enabled: true, brightness: 0.68, visualMode: 'plasma', speed: 0.3, tourText: 'ACT II · WATER BALLET', customMediaUrl: null, customMediaType: null },
  });

  const act3Look = makeBaseLook({
    beamIntensity: 0.78,
    washIntensity: 0.72,
    beamZoom: 0.28,
    primaryColor: '#ff7a1a',
    accentColor: '#f59e0b',
    colorSplitMode: 'gradient',
    movementMode: 'circle',
    movementSpeed: 0.24,
    movementSpread: 0.58,
    blinderLevel: 0.22,
    laser: {
      enabled: true,
      intensity: 0.58,
      pattern: 'horizon',
      beamCount: 12,
      colorMode: 'dual',
      spreadX: 0.82,
      spreadY: 0.34,
      speed: 0.22,
      tilt: 0.30,
      rotation: 0,
      strobe: 0,
      audienceScan: false,
    },
    led: { enabled: true, brightness: 0.74, visualMode: 'spectrum', speed: 0.32, tourText: 'ACT III · FIRE LINE', customMediaUrl: null, customMediaType: null },
  });

  const act4Look = makeBaseLook({
    beamIntensity: 0.24,
    washIntensity: 0.30,
    beamZoom: 0.45,
    primaryColor: '#6366f1',
    accentColor: '#38bdf8',
    colorSplitMode: 'solid',
    movementMode: 'fan',
    movementSpeed: 0.08,
    movementSpread: 0.36,
    laser: {
      enabled: false,
      intensity: 0,
      pattern: 'fan',
      beamCount: 8,
      colorMode: 'primary',
      spreadX: 0.5,
      spreadY: 0.3,
      speed: 0.1,
      tilt: 0.4,
      rotation: 0,
      strobe: 0,
      audienceScan: false,
    },
    led: { enabled: true, brightness: 0.32, visualMode: 'mandala', speed: 0.16, tourText: 'ACT IV · CONSTELLATIONS', customMediaUrl: null, customMediaType: null },
  });

  const act5Look = makeBaseLook({
    beamIntensity: 0.90,
    washIntensity: 0.84,
    beamZoom: 0.30,
    goboPrism: true,
    primaryColor: '#fbbf24',
    accentColor: '#38bdf8',
    colorSplitMode: 'alternate',
    movementMode: 'figure8',
    movementSpeed: 0.26,
    movementSpread: 0.72,
    blinderLevel: 0.32,
    laser: {
      enabled: true,
      intensity: 0.74,
      pattern: 'starburst',
      beamCount: 16,
      colorMode: 'emerald_gold',
      spreadX: 0.88,
      spreadY: 0.48,
      speed: 0.32,
      tilt: 0.34,
      rotation: 0.12,
      strobe: 0,
      audienceScan: false,
    },
    led: { enabled: true, brightness: 0.84, visualMode: 'tunnel', speed: 0.34, tourText: 'LAGOON NOCTURNE', customMediaUrl: null, customMediaType: null },
  });

  const blackoutLook = makeBaseLook({
    masterDimmer: 0,
    blackout: true,
    beamIntensity: 0,
    washIntensity: 0,
    blinderLevel: 0,
    laser: {
      enabled: false,
      intensity: 0,
      pattern: 'fan',
      beamCount: 8,
      colorMode: 'primary',
      spreadX: 0.5,
      spreadY: 0.3,
      speed: 0,
      tilt: 0.3,
      rotation: 0,
      strobe: 0,
      audienceScan: false,
    },
    atmo: { hazeLevel: 0, smokeOutput: 0, co2Active: false, co2AutoOnDrop: false },
    led: { enabled: false, brightness: 0, visualMode: 'cybergrid', speed: 0, tourText: '', customMediaUrl: null, customMediaType: null },
  });

  // M5: Each act's spectacle program starts/stops are authored ONCE on the unified Show Timeline events below
  // (never duplicated onto cues) so removing or editing a row in the Timeline Sequencer cleanly controls playback.
  const cues: ShowCue[] = [
    {
      id: 'cue-act1-awakening',
      name: 'Act 1 · Awakening',
      tag: 'ACT 1',
      accent: '#38bdf8',
      fadeSeconds: 2,
      shot: { id: 'shot-foh-wide', moveMs: 0, ease: 'smooth' },
      state: act1Look,
    },
    {
      id: 'cue-act2-water-ballet',
      name: 'Act 2 · Water Ballet',
      tag: 'ACT 2',
      accent: '#22d3ee',
      fadeSeconds: 2,
      shot: { id: 'shot-water-low', moveMs: 3000, ease: 'smooth' },
      state: act2Look,
    },
    {
      id: 'cue-act3-fire-line',
      name: 'Act 3 · Fire Line',
      tag: 'ACT 3',
      accent: '#ff7a1a',
      fadeSeconds: 1.5,
      shot: { id: 'shot-fire-barge', moveMs: 2500, ease: 'smooth' },
      state: act3Look,
    },
    {
      id: 'cue-act4-constellations',
      name: 'Act 4 · Constellations',
      tag: 'ACT 4',
      accent: '#818cf8',
      fadeSeconds: 2.5,
      shot: { id: 'shot-sky-drones', moveMs: 3500, ease: 'smooth' },
      state: act4Look,
    },
    {
      id: 'cue-act5-grand-finale',
      name: 'Act 5 · Grand Finale',
      tag: 'ACT 5',
      accent: '#fbbf24',
      fadeSeconds: 1.5,
      shot: { id: 'shot-finale-panorama', moveMs: 3000, ease: 'smooth' },
      state: act5Look,
    },
    {
      id: 'cue-final-blackout',
      name: 'Final Blackout',
      tag: 'OUTRO',
      accent: '#64748b',
      fadeSeconds: 0,
      state: blackoutLook,
    },
  ];

  // Unified 360-second Show Timeline driving lighting cues, cameras, music synth, and all 5 spectacle programs.
  const events: TimelineEvent[] = [
    {
      atMs: 0,
      cueId: 'cue-act1-awakening',
      look: act1Look,
      camera: 'foh',
      shot: { id: 'shot-foh-wide', moveMs: 0, ease: 'smooth' },
      volume: 0.72,
      bump: { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false },
      music: { kind: 'demo', name: 'Lagoon Nocturne Score', playing: true, offsetSeconds: 0 },
      screen: { target: 'main-led', kind: 'none', name: '', playing: false },
      spectacle: { starts: [{ programId: 'prog-act1-awakening', offsetMs: 0 }] },
    },
    {
      atMs: 60_000,
      cueId: 'cue-act2-water-ballet',
      look: act2Look,
      shot: { id: 'shot-water-low', moveMs: 3000, ease: 'smooth' },
      spectacle: {
        stops: ['prog-act1-awakening'],
        starts: [{ programId: 'prog-act2-water-ballet', offsetMs: 0 }],
      },
    },
    {
      atMs: 130_000,
      cueId: 'cue-act3-fire-line',
      look: act3Look,
      shot: { id: 'shot-fire-barge', moveMs: 2500, ease: 'smooth' },
      music: { kind: 'demo', name: 'Lagoon Nocturne Score', playing: true, offsetSeconds: 0 },
      spectacle: {
        stops: ['prog-act2-water-ballet'],
        starts: [{ programId: 'prog-act3-fire-line', offsetMs: 0 }],
      },
    },
    {
      atMs: 200_000,
      cueId: 'cue-act4-constellations',
      look: act4Look,
      shot: { id: 'shot-sky-drones', moveMs: 3500, ease: 'smooth' },
      spectacle: {
        stops: ['prog-act3-fire-line'],
        starts: [{ programId: 'prog-act4-constellations', offsetMs: 0 }],
      },
    },
    {
      atMs: 280_000,
      cueId: 'cue-act5-grand-finale',
      look: act5Look,
      shot: { id: 'shot-finale-panorama', moveMs: 3000, ease: 'smooth' },
      music: { kind: 'demo', name: 'Lagoon Nocturne Score', playing: true, offsetSeconds: 0 },
      spectacle: {
        stops: ['prog-act4-constellations'],
        starts: [{ programId: 'prog-act5-grand-finale', offsetMs: 0 }],
      },
    },
    {
      // Deliberate fade to exact black over 358–360 s (`FL4` authoritative blackout).
      atMs: LAGOON_SHOW_BLACKOUT_START_MS,
      cueId: 'cue-final-blackout',
      look: blackoutLook,
      music: { kind: 'none', name: '', playing: false },
      spectacle: {
        stops: [
          'prog-act1-awakening',
          'prog-act2-water-ballet',
          'prog-act3-fire-line',
          'prog-act4-constellations',
          'prog-act5-grand-finale',
        ],
      },
    },
  ];

  // Keep reference to rig parameter so future callers can inspect rig-specific overrides if extended.
  void rig;

  return {
    cues,
    openingLook: act1Look,
    timeline: {
      durationMs: LAGOON_SHOW_DURATION_MS,
      frameRate: 30,
      timecodeOffsetMs: 0,
      events,
    },
  };
}

/**
 * Build the complete, deterministic 360 s / 5-act "Lagoon Nocturne" flagship `v24` `ShowFile`.
 * Every fixture, program, cue, and timeline event is 100% editable in StageForge Studio.
 */
export function buildLagoonNocturneShow(): StageForgeShowFile {
  const rig = buildLagoonBargeRig('Lagoon Nocturne');
  const flames = buildFlames();
  const waterLights = buildWaterLights();
  const fountains = buildFountains(waterLights);
  const fireworkRacks = buildFireworkRacks();
  const droneGroups = buildDroneGroups();
  const programs = buildPrograms(flames, fountains, waterLights, fireworkRacks);
  const { cues, timeline, openingLook } = buildCuesAndTimeline(rig);

  const spectacle: SpectacleDocument = {
    mode: 'preview-only',
    version: 1,
    seed: LAGOON_SHOW_SEED,
    environment: createDefaultLagoonEnvironment(LAGOON_SHOW_SEED),
    flames,
    fountains,
    waterLights,
    fireworkRacks,
    droneGroups,
    programs,
    acoustics: {
      enabled: true,
      speedOfSoundMps: 343,
    },
  };

  return {
    $schema: LAGOON_SHOW_SCHEMA_URL,
    format: 'stageforge-show',
    version: 24,
    rig,
    cameraShots: buildLagoonCameraShots(),
    spectacle,
    cues,
    activeCueId: cues[0].id,
    look: openingLook,
    controls: { camera: 'foh', volume: 0.72 },
    timeline,
    media: {
      music: { kind: 'demo', name: 'Lagoon Nocturne Score', playing: false },
      screen: { target: 'main-led', kind: 'none', name: '', playing: false },
    },
  };
}

/** Serialize either Lagoon show into a standard `.stageforge.show.json` File for zero-startup-cost loading via `openFile`. */
export function createLagoonShowFile(kind: 'lagoon-nocturne' | 'blank-lagoon'): File {
  const show = kind === 'lagoon-nocturne' ? buildLagoonNocturneShow() : buildBlankLagoonCanvas();
  const fileName = kind === 'lagoon-nocturne'
    ? 'lagoon-nocturne.stageforge.show.json'
    : 'blank-lagoon-canvas.stageforge.show.json';
  return new File([JSON.stringify(show)], fileName, { type: 'application/json' });
}
