import type {
  FixtureType,
  FixtureUnitOverride,
  FloorFxType,
  FloorFxUnit,
  MountedFixtureGroup,
  RigConfig,
  ShowState,
  StagePlatform,
  TrussPodConfig,
  TrussShape,
} from '../types/show';
import { allocateDmx } from './dmxPatch';
import {
  parsePieceTuples,
  piecePlatforms,
  pieceProps,
  readPieces,
  settlePieces,
  type EasyPieceTuple,
  type PieceSpace,
} from './easyPieces';
import { describeTrussCurve } from './fixtureAutoPlace';
import { podMountY } from './fixtureDrag';
import { FIXTURE_CATALOG, FLOOR_FX_CATALOG, RIG_TEMPLATES } from './presets';
import { COLOR_PALETTES, INITIAL_SHOW_STATE } from './showSeed';
import { createBlankDesign, podWorldPoint, stageSurfaceHeight, withPlatforms } from './stageDesign';
import { GRID_HEIGHT } from './stageEquipment';
import { computeVenueBounds } from './venueBounds';

export type EasyRoom = 'club' | 'warehouse' | 'arena' | 'festival';
export type EasyTruss = 'straight' | 'v' | 'ring';
export type EasyStage = 'plain' | 'runway' | 'thrust';

export interface EasyRecipe {
  v: 1 | 2;
  room: EasyRoom;
  truss: EasyTruss;
  stage: EasyStage;
  heightM: number;
  widthM: number;
  rows: string[];
  floor: string;
  crowd: number;
  mood: number;
  haze: number;
  name: string;
  pieces?: EasyPieceTuple[];
  sides?: true;
}

export type EasySlotRef =
  | { kind: 'row'; row: number; slot: number }
  | { kind: 'floor'; slot: number };

export type EasyHungLetter = 'b' | 'w' | 'l' | 's';
export type EasyFloorLetter = 'f' | 'k' | 'h' | 'p';
export type EasyPartLetter = EasyHungLetter | EasyFloorLetter;

export const EASY_HUNG_PARTS: ReadonlyArray<{
  letter: EasyHungLetter;
  type: FixtureType;
  label: string;
}> = [
  { letter: 'b', type: 'beam', label: 'Moving light' },
  { letter: 'w', type: 'wash', label: 'Wash light' },
  { letter: 'l', type: 'laser', label: 'Laser' },
  { letter: 's', type: 'strobe', label: 'Strobe' },
];

export const EASY_FLOOR_PARTS: ReadonlyArray<{
  letter: EasyFloorLetter;
  type: FloorFxType;
  label: string;
}> = [
  { letter: 'f', type: 'floor_laser', label: 'Floor laser' },
  { letter: 'k', type: 'smoke', label: 'Smoke jets' },
  { letter: 'h', type: 'hazer', label: 'Hazer' },
  { letter: 'p', type: 'floor_beam', label: 'Floor beam' },
];

export interface EasyRoomLimit {
  minWidth: number;
  maxWidth: number;
  minHeight: number;
  maxHeight: number;
  stageHeight: number;
}

export const EASY_ROOM_LIMITS: Record<EasyRoom, EasyRoomLimit> = {
  club: {
    minWidth: 6,
    maxWidth: 10,
    minHeight: 3.5,
    maxHeight: Number(Math.min(12, GRID_HEIGHT.club - 0.8).toFixed(2)),
    stageHeight: 0.6,
  },
  warehouse: {
    minWidth: 8,
    maxWidth: 16,
    minHeight: 3.5,
    maxHeight: Number(Math.min(12, GRID_HEIGHT.warehouse - 0.8).toFixed(2)),
    stageHeight: 1.2,
  },
  arena: {
    minWidth: 10,
    maxWidth: 22,
    minHeight: 3.5,
    maxHeight: Number(Math.min(12, GRID_HEIGHT.arena - 0.8).toFixed(2)),
    stageHeight: 1.6,
  },
  festival: {
    minWidth: 14,
    maxWidth: 26,
    minHeight: 3.5,
    maxHeight: Number(Math.min(12, GRID_HEIGHT.festival - 0.8).toFixed(2)),
    stageHeight: 2.2,
  },
};

export const EASY_SLOT_COUNT: Record<EasyTruss, number> = {
  straight: 9,
  v: 9,
  ring: 12,
};

export const EASY_FLOOR_SLOTS = 9;

const EASY_ROOMS: readonly EasyRoom[] = ['club', 'warehouse', 'arena', 'festival'];
const EASY_TRUSSES: readonly EasyTruss[] = ['straight', 'v', 'ring'];
const EASY_STAGES: readonly EasyStage[] = ['plain', 'runway', 'thrust'];
const HUNG_LETTER_SET = new Set<string>(['.', 'b', 'w', 'l', 's']);
const FLOOR_LETTER_SET = new Set<string>(['.', 'f', 'k', 'h', 'p']);
const HUNG_LETTER_TO_TYPE: Record<EasyHungLetter, FixtureType> = {
  b: 'beam',
  w: 'wash',
  l: 'laser',
  s: 'strobe',
};
const TYPE_TO_HUNG_LETTER: Partial<Record<FixtureType, EasyHungLetter>> = {
  beam: 'b',
  wash: 'w',
  laser: 'l',
  strobe: 's',
};
const FLOOR_LETTER_TO_TYPE: Record<EasyFloorLetter, FloorFxType> = {
  f: 'floor_laser',
  k: 'smoke',
  h: 'hazer',
  p: 'floor_beam',
};
const TYPE_TO_FLOOR_LETTER: Partial<Record<FloorFxType, EasyFloorLetter>> = {
  floor_laser: 'f',
  smoke: 'k',
  hazer: 'h',
  floor_beam: 'p',
};
const TRUSS_TO_SHAPE: Record<EasyTruss, TrussShape> = {
  straight: 'box',
  v: 'chevron',
  ring: 'circle',
};
const SHAPE_TO_TRUSS: Partial<Record<TrussShape, EasyTruss>> = {
  box: 'straight',
  chevron: 'v',
  circle: 'ring',
};

// Control characters (C0 + C1) and Unicode bidirectional formatting controls.
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function stepRoundClamp(value: unknown, label: string, step: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Easy Build recipe has an invalid ${label}.`);
  }
  const maxStep = Number((Math.floor((max + 1e-9) / step) * step).toFixed(2));
  const minStep = Number(min.toFixed(2));
  const rounded = Number((Math.round(value / step) * step).toFixed(2));
  return Number(Math.max(minStep, Math.min(maxStep, rounded)).toFixed(2));
}

export function maxSliderHeightForRoom(room: EasyRoom): number {
  return Number((Math.floor((EASY_ROOM_LIMITS[room].maxHeight + 1e-9) / 0.5) * 0.5).toFixed(2));
}

export function sanitizeEasyName(raw: string): string {
  return raw.replace(CONTROL_AND_BIDI_RE, '').trim().slice(0, 40);
}

export function easyNamePatch(name: string): Partial<ShowState['led']> {
  const cleaned = sanitizeEasyName(name);
  if (cleaned) {
    return { enabled: true, visualMode: 'tour_text', tourText: cleaned };
  }
  return {
    visualMode: INITIAL_SHOW_STATE.led.visualMode,
    tourText: INITIAL_SHOW_STATE.led.tourText,
  };
}

export function parseEasyRecipe(raw: unknown): EasyRecipe {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Easy Build recipe must be an object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.v !== 1 && obj.v !== 2) {
    throw new Error('Unsupported Easy Build recipe version.');
  }
  if (typeof obj.room !== 'string' || !EASY_ROOMS.includes(obj.room as EasyRoom)) {
    throw new Error('Easy Build recipe has an unknown room.');
  }
  if (typeof obj.truss !== 'string' || !EASY_TRUSSES.includes(obj.truss as EasyTruss)) {
    throw new Error('Easy Build recipe has an unknown truss shape.');
  }
  if (typeof obj.stage !== 'string' || !EASY_STAGES.includes(obj.stage as EasyStage)) {
    throw new Error('Easy Build recipe has an unknown stage shape.');
  }
  const room = obj.room as EasyRoom;
  const truss = obj.truss as EasyTruss;
  const stage = obj.stage as EasyStage;
  const limits = EASY_ROOM_LIMITS[room];
  const slotCount = EASY_SLOT_COUNT[truss];

  if (!Array.isArray(obj.rows) || obj.rows.length < 1 || obj.rows.length > 3) {
    throw new Error('Easy Build recipe must have 1 to 3 truss rows.');
  }
  if (truss === 'ring' && obj.rows.length > 1) {
    throw new Error('A ring truss can only have 1 row.');
  }
  const rows: string[] = [];
  for (const r of obj.rows) {
    if (typeof r !== 'string' || r.length !== slotCount) {
      throw new Error(`Each ${truss} truss row must have ${slotCount} slots.`);
    }
    for (let i = 0; i < r.length; i++) {
      if (!HUNG_LETTER_SET.has(r[i])) {
        throw new Error(`Easy Build truss row contains an unknown part "${r[i]}".`);
      }
    }
    rows.push(r);
  }

  if (typeof obj.floor !== 'string' || obj.floor.length !== EASY_FLOOR_SLOTS) {
    throw new Error(`Easy Build floor must have ${EASY_FLOOR_SLOTS} slots.`);
  }
  for (let i = 0; i < obj.floor.length; i++) {
    if (!FLOOR_LETTER_SET.has(obj.floor[i])) {
      throw new Error(`Easy Build floor contains an unknown part "${obj.floor[i]}".`);
    }
  }

  const heightM = stepRoundClamp(obj.heightM, 'truss height', 0.5, limits.minHeight, limits.maxHeight);
  const widthM = stepRoundClamp(obj.widthM, 'stage width', 1, limits.minWidth, limits.maxWidth);
  const crowd = stepRoundClamp(obj.crowd, 'crowd level', 0.05, 0, 1);
  const haze = stepRoundClamp(obj.haze, 'haze level', 0.05, 0, 1);

  if (typeof obj.mood !== 'number' || !Number.isFinite(obj.mood)) {
    throw new Error('Easy Build recipe has an invalid mood.');
  }
  const mood = Math.max(-1, Math.min(7, Math.round(obj.mood)));

  if (obj.name !== undefined && typeof obj.name !== 'string') {
    throw new Error('Easy Build recipe name must be text.');
  }
  const name = typeof obj.name === 'string' ? sanitizeEasyName(obj.name) : '';

  if (obj.sides !== undefined && typeof obj.sides !== 'boolean') {
    throw new Error('Easy Build side screens flag must be true or false.');
  }
  const sides = obj.sides === true && (room === 'arena' || room === 'festival') ? true : undefined;

  let pieces: EasyPieceTuple[] = [];
  if (obj.pieces !== undefined) {
    const parsedTuples = parsePieceTuples(obj.pieces);
    pieces = settlePieces(parsedTuples, easyPieceSpace({ room, stage, widthM, heightM }));
  }

  if (pieces.length === 0 && !sides) {
    return {
      v: 1,
      room,
      truss,
      stage,
      heightM,
      widthM,
      rows,
      floor: obj.floor,
      crowd,
      mood,
      haze,
      name,
    };
  }

  const out: EasyRecipe = {
    v: 2,
    room,
    truss,
    stage,
    heightM,
    widthM,
    rows,
    floor: obj.floor,
    crowd,
    mood,
    haze,
    name,
  };
  if (pieces.length > 0) out.pieces = pieces;
  if (sides) out.sides = true;
  return out;
}

export function easyPiecesLost(raw: EasyRecipe): number {
  const before = Array.isArray(raw.pieces) ? raw.pieces.length : 0;
  if (before === 0) return 0;
  const after = parseEasyRecipe(raw).pieces?.length ?? 0;
  return Math.max(0, before - after);
}

export const EASY_KITS: Record<'club' | 'festival' | 'laser-dome' | 'empty', EasyRecipe> = {
  club: {
    v: 1,
    room: 'club',
    truss: 'straight',
    stage: 'plain',
    heightM: 4,
    widthM: 8,
    rows: ['w.b.w.b.w'],
    floor: 'k...h...k',
    crowd: 0.7,
    mood: 2,
    haze: 0.45,
    name: '',
  },
  festival: {
    v: 1,
    room: 'festival',
    truss: 'straight',
    stage: 'runway',
    heightM: 11,
    widthM: 20,
    rows: ['b.b.b.b.b', 'w.l.w.l.w', 'w.w.w.w.w'],
    floor: 'f.k.p.k.f',
    crowd: 0.9,
    mood: 4,
    haze: 0.6,
    name: '',
  },
  'laser-dome': {
    v: 1,
    room: 'warehouse',
    truss: 'ring',
    stage: 'thrust',
    heightM: 8,
    widthM: 14,
    rows: ['l.l.l.l.l.l.'],
    floor: 'f.h...h.f',
    crowd: 0.8,
    mood: 1,
    haze: 0.7,
    name: '',
  },
  empty: {
    v: 1,
    room: 'arena',
    truss: 'straight',
    stage: 'plain',
    heightM: 8,
    widthM: 14,
    rows: ['.........'],
    floor: '.........',
    crowd: 0.6,
    mood: 0,
    haze: 0.4,
    name: '',
  },
};

function deckDepthForWidth(widthM: number): number {
  return Math.min(12, Math.max(4.8, widthM / 2));
}

function rowZOffsets(rowCount: number, depth: number): number[] {
  if (rowCount === 1) return [0];
  if (rowCount === 2) return [-depth / 4, depth / 4];
  return [-depth / 3, 0, depth / 3];
}

function podSlotPoses(pod: TrussPodConfig, truss: EasyTruss): Array<{ x: number; y: number; z: number; yaw: number }> {
  const curve = describeTrussCurve(pod);
  const total = curve.totalLength;
  const mountY = podMountY(pod);
  const slotCount = EASY_SLOT_COUNT[truss];
  const out: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  for (let i = 0; i < slotCount; i++) {
    const s = truss === 'ring' ? (i * total) / 12 : 0.4 + (i * (total - 0.8)) / 8;
    const sample = curve.sample(s);
    out.push({ x: sample.x, y: mountY, z: sample.z, yaw: 0 });
  }
  return out;
}

function floorSlotX(widthM: number, slot: number): number {
  return -(widthM / 2 - 0.6) + (slot * (widthM - 1.2)) / 8;
}

function makeEmptyPods(recipe: EasyRecipe, W: number, D: number): TrussPodConfig[] {
  const shape = TRUSS_TO_SHAPE[recipe.truss];
  const podWidth = recipe.truss === 'ring' ? Math.min(W - 2, 10) : W - 1;
  const zs = rowZOffsets(recipe.rows.length, D);
  return recipe.rows.map((_, i) => ({
    id: `easy-row-${i}`,
    name: `Truss ${i + 1}`,
    shape,
    width: podWidth,
    x: 0,
    baseY: recipe.heightM,
    z: zs[i],
    rotationY: 0,
    motorized: false,
    motorMinY: recipe.heightM,
    motorMaxY: recipe.heightM,
    fixtures: [],
  }));
}

export function easySlotUnitId(ref: EasySlotRef): string {
  if (ref.kind === 'row') {
    return `ea51b11d-0000-4000-8000-${ref.row.toString(16).padStart(4, '0')}${ref.slot.toString(16).padStart(8, '0')}`;
  }
  return `ea51b11d-f100-4000-8000-0000${ref.slot.toString(16).padStart(8, '0')}`;
}

function baseEasyPlatforms(recipe: Pick<EasyRecipe, 'room' | 'stage' | 'widthM'>): StagePlatform[] {
  const limits = EASY_ROOM_LIMITS[recipe.room];
  const W = recipe.widthM;
  const D = deckDepthForWidth(W);
  const stageHeight = limits.stageHeight;
  const platforms: StagePlatform[] = [
    { id: 'easy-deck', name: 'Main deck', x: 0, z: 0, width: W, depth: D, height: stageHeight },
  ];
  if (recipe.stage === 'runway') {
    platforms.push({
      id: 'easy-runway',
      name: 'Runway',
      x: 0,
      z: D / 2 + 3,
      width: 2.4,
      depth: 6,
      height: stageHeight,
    });
  } else if (recipe.stage === 'thrust') {
    platforms.push({
      id: 'easy-thrust',
      name: 'Thrust',
      x: 0,
      z: D / 2 + 1.5,
      width: Math.min(8, W / 2),
      depth: 3,
      height: stageHeight,
    });
  }
  return platforms;
}

export function easyPieceSpace(recipe: Pick<EasyRecipe, 'room' | 'stage' | 'widthM' | 'heightM'>): PieceSpace {
  const limits = EASY_ROOM_LIMITS[recipe.room];
  const W = recipe.widthM;
  const D = deckDepthForWidth(W);
  const stageHeight = limits.stageHeight;
  const base = baseEasyPlatforms(recipe);
  const stageWidth = Math.max(...base.map((p) => 2 * Math.abs(p.x) + p.width));
  const stageDepth = Math.max(...base.map((p) => 2 * Math.abs(p.z) + p.depth));
  const halfWidth = computeVenueBounds({ venue: recipe.room, stageWidth, stageDepth }).halfWidth;
  return { W, D, stageHeight, heightM: recipe.heightM, halfWidth, base };
}

export function easyPlatforms(recipe: EasyRecipe): StagePlatform[] {
  const space = easyPieceSpace(recipe);
  return [...space.base, ...piecePlatforms(recipe.pieces ?? [], space)];
}

export function buildRigFromRecipe(rawRecipe: EasyRecipe): RigConfig {
  const recipe = parseEasyRecipe(rawRecipe);
  const base = createBlankDesign(RIG_TEMPLATES.blank_stage);
  const limits = EASY_ROOM_LIMITS[recipe.room];
  const W = recipe.widthM;
  const D = deckDepthForWidth(W);
  const platforms = easyPlatforms(recipe);
  const sceneryProps = recipe.pieces?.length ? pieceProps(recipe.pieces) : [];

  let rigSoFar: RigConfig = withPlatforms(
    {
      ...base,
      name: 'Easy Build stage',
      venue: recipe.room,
      props: sceneryProps.length ? sceneryProps : base.props,
      ledWall: {
        ...base.ledWall,
        enabled: true,
        width: Math.min(16, W - 2),
        height: Math.min(7.5, limits.maxHeight - 1),
        ...(recipe.sides ? { sideWings: true } : {}),
      },
      audioRig: {
        ...base.audioRig,
        djBooth: true,
        crowdDensity: recipe.crowd,
      },
      trussPods: makeEmptyPods(recipe, W, D),
      floorFx: [],
    },
    platforms,
  );

  for (let rowIdx = 0; rowIdx < recipe.rows.length; rowIdx++) {
    const rowStr = recipe.rows[rowIdx];
    const pod = rigSoFar.trussPods[rowIdx];
    const slotPoses = podSlotPoses(pod, recipe.truss);
    for (const letter of ['b', 'w', 'l', 's'] as const) {
      const slots: number[] = [];
      for (let s = 0; s < rowStr.length; s++) {
        if (rowStr[s] === letter) slots.push(s);
      }
      if (!slots.length) continue;
      const type = HUNG_LETTER_TO_TYPE[letter];
      const count = slots.length;
      const patch = allocateDmx(rigSoFar, type, count, 1);
      if (!patch) {
        throw new Error('Easy Build ran out of light addresses.');
      }
      const unitOverrides: FixtureUnitOverride[] = slots.map((slotIndex, index) => ({
        index,
        unitId: easySlotUnitId({ kind: 'row', row: rowIdx, slot: slotIndex }),
        pose: slotPoses[slotIndex],
      }));
      const group: MountedFixtureGroup = {
        id: `easy-r${rowIdx}-${type}`,
        type,
        modelName: FIXTURE_CATALOG[type].modelName,
        count,
        unitOverrides,
        dmxUniverse: patch.dmxUniverse,
        dmxStartChannel: patch.dmxStartChannel,
      };
      rigSoFar = {
        ...rigSoFar,
        trussPods: rigSoFar.trussPods.map((p, idx) =>
          idx === rowIdx ? { ...p, fixtures: [...p.fixtures, group] } : p,
        ),
      };
    }
  }

  const floorZ = D / 2 - 0.5;
  for (const letter of ['f', 'k', 'h', 'p'] as const) {
    const slots: number[] = [];
    for (let s = 0; s < recipe.floor.length; s++) {
      if (recipe.floor[s] === letter) slots.push(s);
    }
    if (!slots.length) continue;
    const type = FLOOR_LETTER_TO_TYPE[letter];
    const count = slots.length;
    const patch = allocateDmx(rigSoFar, type, count, 1);
    if (!patch) {
      throw new Error('Easy Build ran out of light addresses.');
    }
    const unitOverrides: FixtureUnitOverride[] = slots.map((slotIndex, index) => {
      const slotX = floorSlotX(W, slotIndex);
      return {
        index,
        unitId: easySlotUnitId({ kind: 'floor', slot: slotIndex }),
        pose: {
          x: slotX,
          y: stageSurfaceHeight(rigSoFar, slotX, floorZ),
          z: 0,
          yaw: 0,
        },
      };
    });
    const group: FloorFxUnit = {
      id: `easy-floor-${type}`,
      type,
      modelName: FLOOR_FX_CATALOG[type].modelName,
      count,
      unitOverrides,
      x: 0,
      z: floorZ,
      spread: 0,
      dmxUniverse: patch.dmxUniverse,
      dmxStartChannel: patch.dmxStartChannel,
    };
    rigSoFar = {
      ...rigSoFar,
      floorFx: [...rigSoFar.floorFx, group],
    };
  }

  return rigSoFar;
}

function looseEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 0.02;
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) {
    if (!looseEqual(ao[k], bo[k])) return false;
  }
  return true;
}

export function recipeFromRig(rig: RigConfig, look: ShowState): EasyRecipe | null {
  if (!rig || !look) return null;
  if (!EASY_ROOMS.includes(rig.venue as EasyRoom)) return null;
  const room = rig.venue as EasyRoom;
  const limits = EASY_ROOM_LIMITS[room];

  if (rig.name !== 'Easy Build stage') return null;
  if (rig.power !== undefined) return null;
  if (!Array.isArray(rig.platforms) || rig.platforms.length < 1 || rig.platforms.length > 14) return null;

  const deck = rig.platforms[0];
  if (!deck || deck.id !== 'easy-deck' || Math.abs(deck.x) > 0.02 || Math.abs(deck.z) > 0.02) return null;
  const W = deck.width;
  if (W < limits.minWidth - 0.02 || W > limits.maxWidth + 0.02 || Math.abs(W - Math.round(W)) > 0.02) {
    return null;
  }
  const roundedW = Math.round(W);
  const D = deckDepthForWidth(roundedW);
  if (Math.abs(deck.depth - D) > 0.02 || Math.abs(deck.height - limits.stageHeight) > 0.02) {
    return null;
  }
  const hasSides = rig.ledWall?.sideWings === true;
  if (hasSides && room !== 'arena' && room !== 'festival') return null;
  const sides = hasSides ? (true as const) : undefined;
  if (
    !rig.ledWall ||
    rig.ledWall.enabled !== true ||
    rig.ledWall.curved ||
    rig.ledWall.cabinets !== undefined ||
    Math.abs(rig.ledWall.width - Math.min(16, roundedW - 2)) > 0.02 ||
    Math.abs(rig.ledWall.height - Math.min(7.5, limits.maxHeight - 1)) > 0.02
  ) {
    return null;
  }
  if (
    !rig.audioRig ||
    rig.audioRig.djBooth !== true ||
    rig.audioRig.lineArrays ||
    rig.audioRig.subWall ||
    (rig.audioRig.monitorCount ?? 0) !== 0
  ) {
    return null;
  }

  let stage: EasyStage = 'plain';
  let pieceStart = 1;
  if (rig.platforms.length >= 2) {
    const ext = rig.platforms[1];
    if (ext && (ext.id === 'easy-runway' || ext.id === 'easy-thrust')) {
      if (Math.abs(ext.x) > 0.02 || Math.abs(ext.height - limits.stageHeight) > 0.02) return null;
      if (ext.id === 'easy-runway') {
        if (
          Math.abs(ext.z - (D / 2 + 3)) > 0.02 ||
          Math.abs(ext.width - 2.4) > 0.02 ||
          Math.abs(ext.depth - 6) > 0.02
        ) {
          return null;
        }
        stage = 'runway';
      } else {
        if (
          Math.abs(ext.z - (D / 2 + 1.5)) > 0.02 ||
          Math.abs(ext.width - Math.min(8, Math.round(W) / 2)) > 0.02 ||
          Math.abs(ext.depth - 3) > 0.02
        ) {
          return null;
        }
        stage = 'thrust';
      }
      pieceStart = 2;
    }
  }
  const rawPieces = readPieces(rig.platforms.slice(pieceStart), rig.props ?? [], limits.stageHeight);
  if (rawPieces === null) return null;

  if (!Array.isArray(rig.trussPods) || rig.trussPods.length < 1 || rig.trussPods.length > 3) return null;
  const truss = SHAPE_TO_TRUSS[rig.trussPods[0].shape];
  if (!truss) return null;
  if (truss === 'ring' && rig.trussPods.length > 1) return null;

  const heightM = rig.trussPods[0].baseY;
  const maxStepHeight = maxSliderHeightForRoom(room);
  if (
    heightM < limits.minHeight - 0.02 ||
    heightM > maxStepHeight + 0.02 ||
    Math.abs(heightM * 2 - Math.round(heightM * 2)) > 0.04
  ) {
    return null;
  }

  const expectedPodWidth = truss === 'ring' ? Math.min(Math.round(W) - 2, 10) : Math.round(W) - 1;
  const expectedZs = rowZOffsets(rig.trussPods.length, D);
  const slotCount = EASY_SLOT_COUNT[truss];
  const rows: string[] = [];

  for (let rowIdx = 0; rowIdx < rig.trussPods.length; rowIdx++) {
    const pod = rig.trussPods[rowIdx];
    if (
      pod.id !== `easy-row-${rowIdx}` ||
      SHAPE_TO_TRUSS[pod.shape] !== truss ||
      pod.path !== undefined ||
      pod.motorized ||
      pod.trussProfileId !== undefined ||
      pod.hoistId !== undefined ||
      pod.hoistCount !== undefined ||
      Math.abs(pod.x) > 0.02 ||
      Math.abs(pod.rotationY) > 0.02 ||
      Math.abs(pod.baseY - heightM) > 0.02 ||
      Math.abs(pod.width - expectedPodWidth) > 0.02 ||
      Math.abs(pod.z - expectedZs[rowIdx]) > 0.02
    ) {
      return null;
    }
    const slotPoses = podSlotPoses(pod, truss);
    const mountY = podMountY(pod);
    const chars = Array<string>(slotCount).fill('.');
    const seenTypes = new Set<string>();
    for (const group of pod.fixtures) {
      const letter = TYPE_TO_HUNG_LETTER[group.type];
      if (!letter || group.id !== `easy-r${rowIdx}-${group.type}` || seenTypes.has(group.type)) {
        return null;
      }
      if (
        group.modelName !== FIXTURE_CATALOG[group.type].modelName ||
        group.catalogId !== undefined ||
        group.dmxMode !== undefined ||
        group.dmxChannels !== undefined ||
        group.optics !== undefined ||
        group.circuitGroup !== undefined ||
        group.phase !== undefined
      ) {
        return null;
      }
      seenTypes.add(group.type);
      if (!group.unitOverrides || group.unitOverrides.length !== group.count || group.count < 1) {
        return null;
      }
      for (let uIdx = 0; uIdx < group.unitOverrides.length; uIdx++) {
        const u = group.unitOverrides[uIdx];
        if (
          u.index !== uIdx ||
          !u.pose ||
          u.fixtureId !== undefined ||
          u.label !== undefined ||
          u.dmxUniverse !== undefined ||
          u.dmxStartChannel !== undefined ||
          u.focusMarkId !== undefined
        ) {
          return null;
        }
        if (Math.abs(u.pose.y - mountY) > 0.02 || Math.abs(u.pose.yaw) > 0.02) return null;
        let matched = -1;
        for (let s = 0; s < slotPoses.length; s++) {
          if (Math.hypot(u.pose.x - slotPoses[s].x, u.pose.z - slotPoses[s].z) <= 0.02) {
            matched = s;
            break;
          }
        }
        if (matched < 0 || chars[matched] !== '.') return null;
        if (
          u.unitId !== undefined &&
          u.unitId.toLowerCase() !== easySlotUnitId({ kind: 'row', row: rowIdx, slot: matched })
        ) {
          return null;
        }
        chars[matched] = letter;
      }
    }
    rows.push(chars.join(''));
  }

  const floorChars = Array<string>(EASY_FLOOR_SLOTS).fill('.');
  const floorZ = D / 2 - 0.5;
  const seenFloorTypes = new Set<string>();
  for (const group of rig.floorFx) {
    const letter = TYPE_TO_FLOOR_LETTER[group.type];
    if (!letter || group.id !== `easy-floor-${group.type}` || seenFloorTypes.has(group.type)) {
      return null;
    }
    if (
      group.modelName !== FLOOR_FX_CATALOG[group.type].modelName ||
      group.catalogId !== undefined ||
      group.dmxMode !== undefined ||
      group.dmxChannels !== undefined ||
      group.optics !== undefined ||
      group.circuitGroup !== undefined ||
      group.phase !== undefined
    ) {
      return null;
    }
    seenFloorTypes.add(group.type);
    if (
      Math.abs(group.x) > 0.02 ||
      Math.abs(group.z - floorZ) > 0.02 ||
      Math.abs(group.spread) > 0.02 ||
      !group.unitOverrides ||
      group.unitOverrides.length !== group.count ||
      group.count < 1
    ) {
      return null;
    }
    for (let uIdx = 0; uIdx < group.unitOverrides.length; uIdx++) {
      const u = group.unitOverrides[uIdx];
      if (
        u.index !== uIdx ||
        !u.pose ||
        u.fixtureId !== undefined ||
        u.label !== undefined ||
        u.dmxUniverse !== undefined ||
        u.dmxStartChannel !== undefined ||
        u.focusMarkId !== undefined
      ) {
        return null;
      }
      if (Math.abs(u.pose.z) > 0.02 || Math.abs(u.pose.yaw) > 0.02) return null;
      const expectedY = stageSurfaceHeight(rig, u.pose.x, floorZ);
      if (Math.abs(u.pose.y - expectedY) > 0.02) return null;
      let matched = -1;
      for (let s = 0; s < EASY_FLOOR_SLOTS; s++) {
        if (Math.abs(u.pose.x - floorSlotX(Math.round(W), s)) <= 0.02) {
          matched = s;
          break;
        }
      }
      if (matched < 0 || floorChars[matched] !== '.') return null;
      if (
        u.unitId !== undefined &&
        u.unitId.toLowerCase() !== easySlotUnitId({ kind: 'floor', slot: matched })
      ) {
        return null;
      }
      floorChars[matched] = letter;
    }
  }

  const primaryLower = (look.primaryColor ?? '').toLowerCase();
  const accentLower = (look.accentColor ?? '').toLowerCase();
  const mood = COLOR_PALETTES.findIndex(
    (p) => p.primary.toLowerCase() === primaryLower && p.accent.toLowerCase() === accentLower,
  );

  const name =
    look.led?.visualMode === 'tour_text' &&
    typeof look.led.tourText === 'string' &&
    look.led.tourText !== INITIAL_SHOW_STATE.led.tourText
      ? look.led.tourText
      : '';

  try {
    const parsed = parseEasyRecipe({
      v: rawPieces.length > 0 || sides ? 2 : 1,
      room,
      truss,
      stage,
      heightM,
      widthM: Math.round(W),
      rows,
      floor: floorChars.join(''),
      crowd: rig.audioRig?.crowdDensity ?? 0,
      mood,
      haze: look.atmo?.hazeLevel ?? 0,
      name,
      ...(rawPieces.length > 0 ? { pieces: rawPieces } : {}),
      ...(sides ? { sides: true } : {}),
    });
    const parsedPieces = parsed.pieces ?? [];
    if (parsedPieces.length !== rawPieces.length) return null;
    for (let i = 0; i < rawPieces.length; i++) {
      for (let j = 0; j < 7; j++) {
        if (parsedPieces[i][j] !== rawPieces[i][j]) return null;
      }
    }
    const rebuilt = buildRigFromRecipe(parsed);
    // Fields a recipe cannot represent (names, speaker profile overrides, motor
    // limits, ...) must match the canonical rebuild or the rig is customised.
    if (!looseEqual(rebuilt.platforms, rig.platforms)) return null;
    if (!looseEqual(rebuilt.props ?? [], rig.props ?? [])) return null;
    if (!looseEqual(rebuilt.audioRig, rig.audioRig)) return null;
    for (let r = 0; r < rebuilt.trussPods.length && r < rig.trussPods.length; r++) {
      const { fixtures: _rf, ...rebuiltPod } = rebuilt.trussPods[r];
      const { fixtures: _af, ...actualPod } = rig.trussPods[r];
      if (!looseEqual(rebuiltPod, actualPod)) return null;
    }
    if (rebuilt.trussPods.length !== rig.trussPods.length || rebuilt.floorFx.length !== rig.floorFx.length) {
      return null;
    }
    for (let r = 0; r < rebuilt.trussPods.length; r++) {
      const rp = rebuilt.trussPods[r];
      const ap = rig.trussPods[r];
      if (rp.fixtures.length !== ap.fixtures.length) return null;
      for (let g = 0; g < rp.fixtures.length; g++) {
        const rg = rp.fixtures[g];
        const ag = ap.fixtures[g];
        if (
          rg.id !== ag.id ||
          rg.dmxUniverse !== ag.dmxUniverse ||
          rg.dmxStartChannel !== ag.dmxStartChannel
        ) {
          return null;
        }
      }
    }
    for (let g = 0; g < rebuilt.floorFx.length; g++) {
      const rg = rebuilt.floorFx[g];
      const ag = rig.floorFx[g];
      if (
        rg.id !== ag.id ||
        rg.dmxUniverse !== ag.dmxUniverse ||
        rg.dmxStartChannel !== ag.dmxStartChannel
      ) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface EasySlotPoint {
  ref: EasySlotRef;
  x: number;
  y: number;
  z: number;
  centre: boolean;
}

export function easySlotPoints(rawRecipe: EasyRecipe): EasySlotPoint[] {
  const recipe = parseEasyRecipe(rawRecipe);
  const W = recipe.widthM;
  const D = deckDepthForWidth(W);
  const platforms = easyPlatforms(recipe);
  const dummyRig = withPlatforms(createBlankDesign(RIG_TEMPLATES.blank_stage), platforms);
  const pods = makeEmptyPods(recipe, W, D);
  const out: EasySlotPoint[] = [];

  for (let row = 0; row < pods.length; row++) {
    const pod = pods[row];
    const poses = podSlotPoses(pod, recipe.truss);
    for (let slot = 0; slot < poses.length; slot++) {
      const world = podWorldPoint(pod, poses[slot]);
      out.push({
        ref: { kind: 'row', row, slot },
        x: world.x,
        y: pod.baseY + podMountY(pod),
        z: world.z,
        centre: recipe.truss === 'ring' ? slot === 3 : slot === 4,
      });
    }
  }

  const floorZ = D / 2 - 0.5;
  for (let slot = 0; slot < EASY_FLOOR_SLOTS; slot++) {
    const x = floorSlotX(W, slot);
    out.push({
      ref: { kind: 'floor', slot },
      x,
      y: stageSurfaceHeight(dummyRig, x, floorZ),
      z: floorZ,
      centre: slot === 4,
    });
  }

  return out;
}

export function mirrorSlot(recipe: Pick<EasyRecipe, 'truss'>, ref: EasySlotRef): EasySlotRef {
  if (ref.kind === 'floor') {
    return { kind: 'floor', slot: 8 - ref.slot };
  }
  if (recipe.truss === 'ring') {
    return { kind: 'row', row: ref.row, slot: (6 - ref.slot + 12) % 12 };
  }
  return { kind: 'row', row: ref.row, slot: 8 - ref.slot };
}

function setCharAt(str: string, index: number, ch: string): string {
  if (index < 0 || index >= str.length) return str;
  return str.slice(0, index) + ch + str.slice(index + 1);
}

export function isFloorLetter(letter: string): letter is EasyFloorLetter {
  return letter === 'f' || letter === 'k' || letter === 'h' || letter === 'p';
}

export function isHungLetter(letter: string): letter is EasyHungLetter {
  return letter === 'b' || letter === 'w' || letter === 'l' || letter === 's';
}

export function placePart(
  recipe: EasyRecipe,
  ref: EasySlotRef,
  letter: string,
  mirror: boolean,
): EasyRecipe {
  const targets = mirror ? [ref, mirrorSlot(recipe, ref)] : [ref];
  if (ref.kind === 'floor') {
    if (!isFloorLetter(letter)) {
      throw new Error(`Part "${letter}" cannot be placed on the floor.`);
    }
    let floor = recipe.floor;
    for (const t of targets) {
      if (t.kind === 'floor') floor = setCharAt(floor, t.slot, letter);
    }
    return { ...recipe, floor };
  }
  if (!isHungLetter(letter)) {
    throw new Error(`Part "${letter}" cannot be hung on a truss.`);
  }
  if (ref.row < 0 || ref.row >= recipe.rows.length) return recipe;
  const rows = [...recipe.rows];
  for (const t of targets) {
    if (t.kind === 'row' && t.row >= 0 && t.row < rows.length) {
      rows[t.row] = setCharAt(rows[t.row], t.slot, letter);
    }
  }
  return { ...recipe, rows };
}

export function removePart(recipe: EasyRecipe, ref: EasySlotRef, mirror: boolean): EasyRecipe {
  if (ref.kind === 'floor') {
    const ch = recipe.floor[ref.slot];
    if (!ch || ch === '.') return recipe;
    let floor = setCharAt(recipe.floor, ref.slot, '.');
    if (mirror) {
      const twin = mirrorSlot(recipe, ref);
      if (twin.kind === 'floor' && recipe.floor[twin.slot] === ch) {
        floor = setCharAt(floor, twin.slot, '.');
      }
    }
    return { ...recipe, floor };
  }
  if (ref.row < 0 || ref.row >= recipe.rows.length) return recipe;
  const ch = recipe.rows[ref.row][ref.slot];
  if (!ch || ch === '.') return recipe;
  const rows = [...recipe.rows];
  rows[ref.row] = setCharAt(rows[ref.row], ref.slot, '.');
  if (mirror) {
    const twin = mirrorSlot(recipe, ref);
    if (twin.kind === 'row' && twin.row >= 0 && twin.row < rows.length && recipe.rows[twin.row][twin.slot] === ch) {
      rows[twin.row] = setCharAt(rows[twin.row], twin.slot, '.');
    }
  }
  return { ...recipe, rows };
}

const LINEAR_MIRROR_GROUPS: ReadonlyArray<readonly number[]> = [[4], [3, 5], [2, 6], [1, 7], [0, 8]];
const LINEAR_SINGLE_ORDER: readonly number[] = [4, 3, 5, 2, 6, 1, 7, 0, 8];
const RING_MIRROR_GROUPS: ReadonlyArray<readonly number[]> = [[3], [2, 4], [1, 5], [0, 6], [11, 7], [10, 8], [9]];
const RING_SINGLE_ORDER: readonly number[] = [3, 2, 4, 1, 5, 0, 6, 11, 7, 10, 8, 9];

export function nextFreeSlots(
  recipe: EasyRecipe,
  letter: string,
  mirror: boolean,
): EasySlotRef[] | null {
  if (isFloorLetter(letter)) {
    if (mirror) {
      for (const group of LINEAR_MIRROR_GROUPS) {
        if (group.every((s) => recipe.floor[s] === '.')) {
          return group.map((slot) => ({ kind: 'floor', slot }));
        }
      }
    }
    for (const slot of LINEAR_SINGLE_ORDER) {
      if (recipe.floor[slot] === '.') {
        return [{ kind: 'floor', slot }];
      }
    }
    return null;
  }

  if (!isHungLetter(letter)) return null;
  const groups = recipe.truss === 'ring' ? RING_MIRROR_GROUPS : LINEAR_MIRROR_GROUPS;
  const singles = recipe.truss === 'ring' ? RING_SINGLE_ORDER : LINEAR_SINGLE_ORDER;

  if (mirror) {
    for (let row = 0; row < recipe.rows.length; row++) {
      const rowStr = recipe.rows[row];
      for (const group of groups) {
        if (group.every((s) => rowStr[s] === '.')) {
          return group.map((slot) => ({ kind: 'row', row, slot }));
        }
      }
    }
  }
  for (let row = 0; row < recipe.rows.length; row++) {
    const rowStr = recipe.rows[row];
    for (const slot of singles) {
      if (rowStr[slot] === '.') {
        return [{ kind: 'row', row, slot }];
      }
    }
  }
  return null;
}

export function removeOutermostPart(recipe: EasyRecipe, letter: string, mirror: boolean): EasyRecipe {
  if (isFloorLetter(letter)) {
    let targetSlot = -1;
    for (const slot of LINEAR_SINGLE_ORDER) {
      if (recipe.floor[slot] === letter) targetSlot = slot;
    }
    if (targetSlot < 0) return recipe;
    return removePart(recipe, { kind: 'floor', slot: targetSlot }, mirror);
  }
  if (!isHungLetter(letter)) return recipe;
  const singles = recipe.truss === 'ring' ? RING_SINGLE_ORDER : LINEAR_SINGLE_ORDER;
  for (let row = recipe.rows.length - 1; row >= 0; row--) {
    let targetSlot = -1;
    for (const slot of singles) {
      if (recipe.rows[row][slot] === letter) targetSlot = slot;
    }
    if (targetSlot >= 0) {
      return removePart(recipe, { kind: 'row', row, slot: targetSlot }, mirror);
    }
  }
  return recipe;
}

function layoutRowEvenly(chars: readonly string[], slotCount: number, centreIndex: number): string {
  const parts = chars.filter((c) => c !== '.').slice(0, slotCount);
  const out = Array<string>(slotCount).fill('.');
  const k = parts.length;
  if (k === 0) return out.join('');
  if (k === 1) {
    out[centreIndex] = parts[0];
    return out.join('');
  }
  for (let j = 0; j < k; j++) {
    const idx = Math.round((j * (slotCount - 1)) / (k - 1));
    out[idx] = parts[j];
  }
  return out.join('');
}

export function spaceEvenly(
  recipe: EasyRecipe,
  target: { kind: 'row'; row: number } | { kind: 'floor' },
): EasyRecipe {
  if (target.kind === 'floor') {
    return {
      ...recipe,
      floor: layoutRowEvenly([...recipe.floor], EASY_FLOOR_SLOTS, 4),
    };
  }
  if (target.row < 0 || target.row >= recipe.rows.length) return recipe;
  const slotCount = EASY_SLOT_COUNT[recipe.truss];
  const centreIndex = recipe.truss === 'ring' ? 3 : 4;
  const rows = recipe.rows.map((r, idx) =>
    idx === target.row ? layoutRowEvenly([...r], slotCount, centreIndex) : r,
  );
  return { ...recipe, rows };
}

export function changeTruss(recipe: EasyRecipe, truss: EasyTruss): EasyRecipe {
  if (recipe.truss === truss) return recipe;
  const oldCount = EASY_SLOT_COUNT[recipe.truss];
  const newCount = EASY_SLOT_COUNT[truss];
  const centreIndex = truss === 'ring' ? 3 : 4;
  let rows = truss === 'ring' ? [recipe.rows[0]] : [...recipe.rows];
  if (oldCount !== newCount) {
    rows = rows.map((r, idx) =>
      idx === 0 ? layoutRowEvenly([...r], newCount, centreIndex) : '.'.repeat(newCount),
    );
  }
  return { ...recipe, truss, rows };
}

export function easyPartCount(recipe: Pick<EasyRecipe, 'rows'>): number {
  let count = 0;
  for (const row of recipe.rows) {
    for (const ch of row) {
      if (ch !== '.') count += 1;
    }
  }
  return count;
}

export function trussChangeLoss(recipe: EasyRecipe, truss: EasyTruss): number {
  return Math.max(0, easyPartCount(recipe) - easyPartCount(changeTruss(recipe, truss)));
}

export function setRowCount(recipe: EasyRecipe, n: number): EasyRecipe {
  const count = recipe.truss === 'ring' ? 1 : Math.max(1, Math.min(3, Math.round(n)));
  const slotCount = EASY_SLOT_COUNT[recipe.truss];
  if (count === recipe.rows.length) return recipe;
  if (count < recipe.rows.length) {
    return { ...recipe, rows: recipe.rows.slice(0, count) };
  }
  const rows = [...recipe.rows];
  while (rows.length < count) {
    rows.push('.'.repeat(slotCount));
  }
  return { ...recipe, rows };
}

export function easyLookPatch(recipe: Pick<EasyRecipe, 'mood'>): Partial<ShowState> {
  if (recipe.mood >= 0 && recipe.mood < COLOR_PALETTES.length) {
    const palette = COLOR_PALETTES[recipe.mood];
    return {
      primaryColor: palette.primary,
      accentColor: palette.accent,
    };
  }
  return {};
}

export function easyTotals(recipe: Pick<EasyRecipe, 'rows' | 'floor'>): {
  lights: number;
  lasers: number;
  floor: number;
  size: 'Club' | 'Arena' | 'Stadium';
  phoneFriendly: boolean;
} {
  let lights = 0;
  let hungLasers = 0;
  let trussParts = 0;
  for (const row of recipe.rows) {
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch === '.') continue;
      trussParts++;
      if (ch === 'l') hungLasers++;
      else lights++;
    }
  }
  let floorLasers = 0;
  let floorNonLaser = 0;
  let floorTotal = 0;
  for (let i = 0; i < recipe.floor.length; i++) {
    const ch = recipe.floor[i];
    if (ch === '.') continue;
    floorTotal++;
    if (ch === 'f') floorLasers++;
    else if (ch === 'p') lights++;
    else floorNonLaser++;
  }
  const lasers = hungLasers + floorLasers;
  const allParts = trussParts + floorTotal;
  const size: 'Club' | 'Arena' | 'Stadium' =
    allParts <= 12 ? 'Club' : allParts <= 24 ? 'Arena' : 'Stadium';
  // Count eligibility only. Use easyPhoneReady for a playback recommendation.
  const phoneFriendly = trussParts <= 8 && lasers <= 2 && floorTotal <= 0;
  void floorNonLaser;
  return {
    lights,
    lasers,
    floor: floorTotal,
    size,
    phoneFriendly,
  };
}

/** Conservative phone playback recommendation for a complete Easy Build recipe. */
export function easyPhoneReady(recipe: EasyRecipe): boolean {
  if (!easyTotals(recipe).phoneFriendly || recipe.pieces?.length || recipe.sides) return false;
  const hung = recipe.rows.join('').replaceAll('.', '');
  if (!hung) return true;
  if (recipe.crowd !== 0 || recipe.room === 'festival' || recipe.rows.length > 2) return false;
  return !/[^bwl]/.test(hung) || /^s+$/.test(hung);
}

export function sameSlotRef(a: EasySlotRef | null | undefined, b: EasySlotRef | null | undefined): boolean {
  if (!a || !b || a.kind !== b.kind || a.slot !== b.slot) return false;
  return a.kind === 'floor' || a.row === (b as { kind: 'row'; row: number; slot: number }).row;
}

export function slotOccupiedLetter(recipe: EasyRecipe, ref: EasySlotRef): string {
  if (ref.kind === 'floor') {
    const ch = recipe.floor[ref.slot];
    return ch && ch !== '.' ? ch : '';
  }
  const ch = recipe.rows[ref.row]?.[ref.slot];
  return ch && ch !== '.' ? ch : '';
}

export function slotDepth(
  pose: { position: [number, number, number]; target: [number, number, number] },
  point: { x: number; y: number; z: number },
): number {
  const fx = pose.target[0] - pose.position[0];
  const fy = pose.target[1] - pose.position[1];
  const fz = pose.target[2] - pose.position[2];
  const len = Math.hypot(fx, fy, fz);
  if (len <= 1e-9) return 0;
  const dx = point.x - pose.position[0];
  const dy = point.y - pose.position[1];
  const dz = point.z - pose.position[2];
  return (dx * fx + dy * fy + dz * fz) / len;
}

export function nearestSlot(
  candidates: ReadonlyArray<{ ref: EasySlotRef; sx: number; sy: number; depth: number }>,
  x: number,
  y: number,
  radiusPx = 48,
): EasySlotRef | null {
  const valid: Array<{ ref: EasySlotRef; dist: number; depth: number }> = [];
  for (const c of candidates) {
    if (!Number.isFinite(c.depth) || c.depth < 0.5) continue;
    if (!Number.isFinite(c.sx) || !Number.isFinite(c.sy)) continue;
    const dist = Math.hypot(c.sx - x, c.sy - y);
    if (dist > radiusPx) continue;
    valid.push({ ref: c.ref, dist, depth: c.depth });
  }
  if (!valid.length) return null;
  let minDist = Infinity;
  for (const v of valid) {
    if (v.dist < minDist) minDist = v.dist;
  }
  let best = valid[0];
  let haveBest = false;
  for (const v of valid) {
    if (v.dist - minDist > 4) continue;
    if (!haveBest || v.depth < best.depth || (v.depth === best.depth && v.dist < best.dist)) {
      best = v;
      haveBest = true;
    }
  }
  return best.ref;
}

export function easySlotsFor(recipe: EasyRecipe, letter: string): EasySlotRef[] {
  if (isFloorLetter(letter)) {
    return Array.from({ length: EASY_FLOOR_SLOTS }, (_, slot) => ({ kind: 'floor' as const, slot }));
  }
  if (isHungLetter(letter)) {
    const slotCount = EASY_SLOT_COUNT[recipe.truss];
    const out: EasySlotRef[] = [];
    for (let row = 0; row < recipe.rows.length; row++) {
      for (let slot = 0; slot < slotCount; slot++) {
        out.push({ kind: 'row', row, slot });
      }
    }
    return out;
  }
  return [];
}

export function sameEasyRecipe(a: EasyRecipe, b: EasyRecipe): boolean {
  const ap = a.pieces ?? [];
  const bp = b.pieces ?? [];
  if (
    a.v !== b.v
    || a.room !== b.room
    || a.truss !== b.truss
    || a.stage !== b.stage
    || a.heightM !== b.heightM
    || a.widthM !== b.widthM
    || a.floor !== b.floor
    || a.crowd !== b.crowd
    || a.mood !== b.mood
    || a.haze !== b.haze
    || a.name !== b.name
    || Boolean(a.sides) !== Boolean(b.sides)
    || a.rows.length !== b.rows.length
    || ap.length !== bp.length
  ) {
    return false;
  }
  for (let i = 0; i < a.rows.length; i++) {
    if (a.rows[i] !== b.rows[i]) return false;
  }
  for (let i = 0; i < ap.length; i++) {
    for (let j = 0; j < 7; j++) {
      if (ap[i][j] !== bp[i][j]) return false;
    }
  }
  return true;
}

export function movePart(recipe: EasyRecipe, from: EasySlotRef, to: EasySlotRef): EasyRecipe {
  if (from.kind !== to.kind) {
    throw new Error('Cannot move a truss part to the floor or a floor part to a truss.');
  }
  if (from.kind === 'floor' && to.kind === 'floor') {
    if (
      from.slot < 0 ||
      from.slot >= EASY_FLOOR_SLOTS ||
      to.slot < 0 ||
      to.slot >= EASY_FLOOR_SLOTS
    ) {
      throw new Error('Floor slot is out of range.');
    }
    if (from.slot === to.slot) return recipe;
    const a = recipe.floor[from.slot];
    const b = recipe.floor[to.slot];
    if (a === '.') return recipe;
    let floor = setCharAt(recipe.floor, from.slot, b);
    floor = setCharAt(floor, to.slot, a);
    return { ...recipe, floor };
  }
  if (from.kind === 'row' && to.kind === 'row') {
    const slotCount = EASY_SLOT_COUNT[recipe.truss];
    if (
      from.row < 0 ||
      from.row >= recipe.rows.length ||
      to.row < 0 ||
      to.row >= recipe.rows.length ||
      from.slot < 0 ||
      from.slot >= slotCount ||
      to.slot < 0 ||
      to.slot >= slotCount
    ) {
      throw new Error('Truss slot is out of range.');
    }
    if (from.row === to.row && from.slot === to.slot) return recipe;
    const a = recipe.rows[from.row][from.slot];
    const b = recipe.rows[to.row][to.slot];
    if (a === '.') return recipe;
    const rows = [...recipe.rows];
    rows[from.row] = setCharAt(rows[from.row], from.slot, b);
    rows[to.row] = setCharAt(rows[to.row], to.slot, a);
    return { ...recipe, rows };
  }
  return recipe;
}

export interface UntouchedVisitFacts {
  pristinePreset: boolean;
  fileDirty: boolean;
  concertEdited: boolean;
  concertActIndex: number | null;
  hasDeskSnapshot: boolean;
  localDesignMode: 'attached' | 'document' | 'preset';
  hasCrowd: boolean;
  hasCableBook: boolean;
}

export function isUntouchedVisit(facts: UntouchedVisitFacts): boolean {
  return (
    facts.pristinePreset
    && !facts.fileDirty
    && !facts.concertEdited
    && facts.concertActIndex === null
    && !facts.hasDeskSnapshot
    && facts.localDesignMode === 'preset'
    && !facts.hasCrowd
    && !facts.hasCableBook
  );
}

const LIGHT_STAGE_TARGETS: Record<EasyRoom, { rows: readonly [readonly string[], readonly string[], readonly string[]]; ring: string; floor: string }> = {
  club: {
    rows: [
      ['..w.b.w..'],
      ['..w.b.w..', '..b...b..'],
      ['..w.b.w..', '..b...b..', '....w....'],
    ],
    ring: 'b..w..b..w..',
    floor: '....h....',
  },
  warehouse: {
    rows: [
      ['w.b.b.b.w'],
      ['w.b.w.b.w', '..l...l..'],
      ['w.b.w.b.w', '..l...l..', '..w...w..'],
    ],
    ring: 'b.w.w.b.w.w.',
    floor: 'k...h...k',
  },
  arena: {
    rows: [
      ['w.b.w.b.w'],
      ['b.w.b.w.b', 'w.l.w.l.w'],
      ['b.w.b.w.b', 'w.l.w.l.w', 'w...w...w'],
    ],
    ring: 'b.w.w.b.w.w.',
    floor: 'f.k...k.f',
  },
  festival: {
    rows: [
      ['b.w.b.w.b'],
      ['b.w.b.w.b', 'w.l.w.l.w'],
      ['b.b.b.b.b', 'w.l.w.l.w', 'w.w.w.w.w'],
    ],
    ring: 'bwbwbwbwbwbw',
    floor: 'f.k.p.k.f',
  },
};

function fillLine(recipe: Pick<EasyRecipe, 'truss'>, orig: string, tgt: string, kind: 'row' | 'floor', row: number): string {
  let out = '';
  for (let i = 0; i < orig.length; i++) {
    if (orig[i] !== '.') {
      out += orig[i];
      continue;
    }
    const mirror = mirrorSlot(recipe, kind === 'floor' ? { kind: 'floor', slot: i } : { kind: 'row', row, slot: i });
    const mirrored = orig[mirror.slot];
    if (mirrored && mirrored !== '.') {
      out += mirrored;
    } else {
      out += tgt[i] ?? '.';
    }
  }
  return out;
}

export function lightStage(recipe: EasyRecipe, phone: boolean): EasyRecipe {
  const target = LIGHT_STAGE_TARGETS[phone ? 'club' : recipe.room];
  const targetRows = recipe.truss === 'ring'
    ? [target.ring]
    : target.rows[Math.max(0, Math.min(2, recipe.rows.length - 1))];
  const rows = recipe.rows.map((orig, r) => fillLine(recipe, orig, targetRows[r] ?? '', 'row', r));
  const floor = phone ? recipe.floor : fillLine(recipe, recipe.floor, target.floor, 'floor', 0);
  return { ...recipe, rows, floor };
}
