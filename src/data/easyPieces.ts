import type { RigConfig, StagePlatform, StageProp, StagePropKind } from '../types/show';
import { stageSurfaceHeight } from './stageDesign';
import { DJ_BOOTH_DEPTH, DJ_BOOTH_WIDTH, DJ_BOOTH_Z } from './stageEquipment';
import { createStageProp, PROP_CATALOG } from './stageProps';

export type EasyDeckPieceKind = 'b' | 'w' | 'c' | 'r';
export type EasySceneryPieceKind = 'm' | 'a' | 's' | 't';
export type EasyPieceKind = EasyDeckPieceKind | EasySceneryPieceKind;

/**
 * Compact stage piece tuple: [id, kind, xCm, zCm, a, b, upCm].
 * Deck pieces: a = width (cm), b = depth (cm), upCm = height above main deck (cm).
 * Scenery pieces: a = size (%), b = turn (deg), upCm = 0.
 */
export type EasyPieceTuple = [number, EasyPieceKind, number, number, number, number, number];

export interface EasyDeckPieceSpec {
  readonly kind: EasyDeckPieceKind;
  readonly category: 'deck';
  readonly label: string;
  readonly width: number;
  readonly depth: number;
  readonly up: number;
}

export interface EasySceneryPieceSpec {
  readonly kind: EasySceneryPieceKind;
  readonly category: 'scenery';
  readonly label: string;
  readonly propKind: 'marquee' | 'arch' | 'star' | 'tentacle';
  readonly height: number;
}

export type EasyPieceSpec = EasyDeckPieceSpec | EasySceneryPieceSpec;

export const EASY_PIECE_MAX = 12;
export const EASY_SCENERY_MAX = 6;

export const EASY_PIECE_KINDS: readonly EasyPieceSpec[] = [
  { kind: 'b', category: 'deck', label: 'Floor block', width: 2, depth: 2, up: 0 },
  { kind: 'w', category: 'deck', label: 'Wing', width: 4, depth: 2, up: 0 },
  { kind: 'c', category: 'deck', label: 'Catwalk', width: 2, depth: 4, up: 0 },
  { kind: 'r', category: 'deck', label: 'DJ riser', width: 6, depth: 3, up: 0.4 },
  { kind: 'm', category: 'scenery', label: 'Marquee', propKind: 'marquee', height: 4.4 },
  { kind: 'a', category: 'scenery', label: 'Arch', propKind: 'arch', height: 5.5 },
  { kind: 's', category: 'scenery', label: 'Star', propKind: 'star', height: 5.6 },
  { kind: 't', category: 'scenery', label: 'Tentacle', propKind: 'tentacle', height: 6.0 },
];

export interface PieceSpace {
  W: number;
  D: number;
  stageHeight: number;
  heightM: number;
  halfWidth: number;
  base: StagePlatform[];
}

export interface SceneryFoot {
  cx: number;
  cz: number;
  corners: Array<{ x: number; z: number }>;
}

interface Pt {
  x: number;
  z: number;
}

interface FootSpec {
  ox: number;
  oz: number;
  w: number;
  d: number;
}

const EPS = 0.001;
const TOUCH = 0.01;
const PIECE_ID_RE = /^easy-piece-([1-9]\d?)$/;

const SPEC_BY_KIND = new Map<string, EasyPieceSpec>(EASY_PIECE_KINDS.map((s) => [s.kind, s]));
const DECK_BY_LABEL = new Map<string, EasyDeckPieceSpec>();
const SCENERY_BY_PROP_KIND = new Map<string, EasySceneryPieceSpec>();
for (const spec of EASY_PIECE_KINDS) {
  if (spec.category === 'deck') DECK_BY_LABEL.set(spec.label, spec);
  else SCENERY_BY_PROP_KIND.set(spec.propKind, spec);
}

const LOCAL_FEET: Record<EasySceneryPieceKind, readonly FootSpec[]> = {
  a: [
    { ox: -3.5, oz: 0, w: 1.3, d: 1.3 },
    { ox: 3.5, oz: 0, w: 1.3, d: 1.3 },
  ],
  s: [
    { ox: -1.12, oz: 0, w: 0.48, d: 0.36 },
    { ox: 1.12, oz: 0, w: 0.48, d: 0.36 },
  ],
  t: [{ ox: 0, oz: 0, w: 1.85, d: 1.85 }],
  m: [{ ox: 0, oz: 0, w: 1.45, d: 1.05 }],
};

function normZero(n: number): number {
  return n === 0 ? 0 : n;
}

function isDeckKind(kind: EasyPieceKind): kind is EasyDeckPieceKind {
  return SPEC_BY_KIND.get(kind)?.category === 'deck';
}

function maxUpCmForSpace(space: Pick<PieceSpace, 'heightM' | 'stageHeight'>): number {
  const maxSteps = Math.max(0, Math.floor((Math.min(3, space.heightM - space.stageHeight - 2.2) + 1e-6) / 0.2));
  return maxSteps * 20;
}

function rectCorners(cx: number, cz: number, w: number, d: number): Pt[] {
  const hw = w / 2;
  const hd = d / 2;
  return [
    { x: cx - hw, z: cz - hd },
    { x: cx + hw, z: cz - hd },
    { x: cx + hw, z: cz + hd },
    { x: cx - hw, z: cz + hd },
  ];
}

function projectPoly(poly: readonly Pt[], nx: number, nz: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const v = p.x * nx + p.z * nz;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

function satOverlap(a: readonly Pt[], b: readonly Pt[], margin: number): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i];
      const p1 = poly[(i + 1) % poly.length];
      const ex = p1.x - p0.x;
      const ez = p1.z - p0.z;
      const len = Math.hypot(ex, ez);
      if (len < 1e-9) continue;
      const nx = -ez / len;
      const nz = ex / len;
      const [minA, maxA] = projectPoly(a, nx, nz);
      const [minB, maxB] = projectPoly(b, nx, nz);
      if (Math.min(maxA, maxB) - Math.max(minA, minB) <= margin) return false;
    }
  }
  return true;
}

function pointToSegDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-12) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const cx = ax + t * dx;
  const cz = az + t * dz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

function polysTouchOrOverlap(a: readonly Pt[], b: readonly Pt[], eps = EPS): boolean {
  if (satOverlap(a, b, 0)) return true;
  const epsSq = eps * eps;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const b1 = b[(j + 1) % b.length];
      if (pointToSegDistSq(a[i].x, a[i].z, b[j].x, b[j].z, b1.x, b1.z) <= epsSq) return true;
    }
  }
  for (let i = 0; i < b.length; i++) {
    for (let j = 0; j < a.length; j++) {
      const a1 = a[(j + 1) % a.length];
      if (pointToSegDistSq(b[i].x, b[i].z, a[j].x, a[j].z, a1.x, a1.z) <= epsSq) return true;
    }
  }
  return false;
}

function pointInConvexQuad(px: number, pz: number, poly: readonly Pt[], eps = 0): boolean {
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b.x - a.x) * (pz - a.z) - (b.z - a.z) * (px - a.x);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const dist = len > 1e-9 ? cross / len : cross;
    if (dist > eps) pos++;
    else if (dist < -eps) neg++;
  }
  return pos === 0 || neg === 0;
}

function clipSegToConvexQuad(ax: number, az: number, bx: number, bz: number, poly: readonly Pt[]): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  // Determine winding sign so inward is positive.
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    area2 += p.x * q.z - q.x * p.z;
  }
  const sign = area2 >= 0 ? 1 : -1;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const ex = q.x - p.x;
    const ez = q.z - p.z;
    const nx = -ez * sign;
    const nz = ex * sign;
    const num = (p.x - ax) * nx + (p.z - az) * nz;
    const den = dx * nx + dz * nz;
    if (Math.abs(den) < 1e-12) {
      if (num > 0) return null;
    } else {
      const t = num / den;
      if (den > 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return null;
    }
  }
  return [t0, t1];
}

function toSceneryKind(kind: EasySceneryPieceKind | StagePropKind): EasySceneryPieceKind | null {
  if (kind === 'm' || kind === 'a' || kind === 's' || kind === 't') return kind;
  return SCENERY_BY_PROP_KIND.get(kind)?.kind ?? null;
}

export function sceneryFeet(
  kind: EasySceneryPieceKind | StagePropKind,
  x: number,
  z: number,
  size: number,
  turnDeg: number,
): SceneryFoot[] {
  const sk = toSceneryKind(kind);
  if (!sk) return [];
  const t = (turnDeg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const rot = (lx: number, lz: number): Pt => ({
    x: x + lx * c + lz * s,
    z: z - lx * s + lz * c,
  });
  return LOCAL_FEET[sk].map((f) => {
    const ox = f.ox * size;
    const oz = f.oz * size;
    const hw = (f.w * size) / 2;
    const hd = (f.d * size) / 2;
    const center = rot(ox, oz);
    return {
      cx: center.x,
      cz: center.z,
      corners: [
        rot(ox - hw, oz - hd),
        rot(ox + hw, oz - hd),
        rot(ox + hw, oz + hd),
        rot(ox - hw, oz + hd),
      ],
    };
  });
}

export function parsePieceTuples(raw: unknown): EasyPieceTuple[] {
  if (!Array.isArray(raw) || raw.length > 64) {
    throw new Error('Easy Build pieces are not valid.');
  }
  const used = new Set<number>();
  const out: EasyPieceTuple[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 7) {
      throw new Error('Easy Build pieces are not valid.');
    }
    const [rawId, kind, rawX, rawZ, rawA, rawB, rawUp] = entry;
    if (typeof kind !== 'string' || !SPEC_BY_KIND.has(kind)) {
      throw new Error('Easy Build pieces are not valid.');
    }
    const nums = [rawId, rawX, rawZ, rawA, rawB, rawUp];
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw new Error('Easy Build pieces are not valid.');
    }
    let id = Math.round(rawId as number);
    if (id < 1 || id > 99 || used.has(id)) {
      id = 1;
      while (used.has(id)) id++;
    }
    used.add(id);
    out.push([
      id,
      kind as EasyPieceKind,
      normZero(Math.round(rawX as number)),
      normZero(Math.round(rawZ as number)),
      normZero(Math.round(rawA as number)),
      normZero(Math.round(rawB as number)),
      normZero(Math.round(rawUp as number)),
    ]);
  }
  return out;
}

function rectsOverlap(
  ax: number,
  az: number,
  aw: number,
  ad: number,
  bx: number,
  bz: number,
  bw: number,
  bd: number,
  tol: number,
): boolean {
  return Math.abs(ax - bx) < (aw + bw) / 2 - tol && Math.abs(az - bz) < (ad + bd) / 2 - tol;
}

function footStandsLevel(
  foot: SceneryFoot,
  midH: number,
  allPlatforms: readonly StagePlatform[],
  surfaceHeight: (x: number, z: number) => number,
): boolean {
  if (Math.abs(surfaceHeight(foot.cx, foot.cz) - midH) > EPS) return false;
  for (const corner of foot.corners) {
    if (Math.abs(surfaceHeight(corner.x, corner.z) - midH) > EPS) return false;
  }
  // Check edge midpoints too.
  for (let i = 0; i < foot.corners.length; i++) {
    const a = foot.corners[i];
    const b = foot.corners[(i + 1) % foot.corners.length];
    if (Math.abs(surfaceHeight((a.x + b.x) / 2, (a.z + b.z) / 2) - midH) > EPS) return false;
  }
  // No platform with a higher height may cross into the foot interior.
  for (const p of allPlatforms) {
    if (p.height > midH + EPS) {
      if (satOverlap(foot.corners, rectCorners(p.x, p.z, p.width, p.depth), EPS)) return false;
    }
  }
  if (midH <= EPS) return true;
  // If a single platform at midH contains all four corners, the entire foot is cleanly supported.
  for (const p of allPlatforms) {
    if (Math.abs(p.height - midH) > EPS) continue;
    const hw = p.width / 2 + EPS;
    const hd = p.depth / 2 + EPS;
    if (foot.corners.every((pt) => Math.abs(pt.x - p.x) <= hw && Math.abs(pt.z - p.z) <= hd)) {
      return true;
    }
  }
  // Foot spans multiple platforms: verify no edge of any same-height platform borders a different height inside the foot.
  for (const p of allPlatforms) {
    if (Math.abs(p.height - midH) > EPS) continue;
    const hw = p.width / 2;
    const hd = p.depth / 2;
    const edges: Array<[number, number, number, number, number, number]> = [
      [p.x - hw, p.z - hd, p.x + hw, p.z - hd, 0, -0.005],
      [p.x + hw, p.z - hd, p.x + hw, p.z + hd, 0.005, 0],
      [p.x + hw, p.z + hd, p.x - hw, p.z + hd, 0, 0.005],
      [p.x - hw, p.z + hd, p.x - hw, p.z - hd, -0.005, 0],
    ];
    for (const [ax, az, bx, bz, ox, oz] of edges) {
      const clipped = clipSegToConvexQuad(ax, az, bx, bz, foot.corners);
      if (!clipped) continue;
      const [t0, t1] = clipped;
      for (const f of [0.25, 0.5, 0.75]) {
        const t = t0 + (t1 - t0) * f;
        const sx = ax + (bx - ax) * t + ox;
        const sz = az + (bz - az) * t + oz;
        if (pointInConvexQuad(sx, sz, foot.corners, 0) && Math.abs(surfaceHeight(sx, sz) - midH) > EPS) {
          return false;
        }
      }
    }
  }
  return true;
}

export type PlacementFailureCode =
  | 'invalid-intent'
  | 'missing-piece'
  | 'piece-cap'
  | 'scenery-cap'
  | 'out-of-bounds'
  | 'deck-overlap'
  | 'base-overlap'
  | 'booth-overlap'
  | 'scenery-overlap'
  | 'nonlevel-feet'
  | 'height-clamp'
  | 'size-limit'
  | 'normalization'
  | 'does-not-fit';

const PLACEMENT_FALLBACK = "It doesn't fit there";

export const PIECE_PLACEMENT_REASON: Readonly<Record<PlacementFailureCode, string>> = {
  'invalid-intent': PLACEMENT_FALLBACK,
  'missing-piece': PLACEMENT_FALLBACK,
  'piece-cap': 'Piece limit reached',
  'scenery-cap': 'Scenery limit reached',
  'out-of-bounds': 'Keep it inside the build area',
  'deck-overlap': 'Clear the other deck',
  'base-overlap': 'Clear the main stage',
  'booth-overlap': 'Clear the booth',
  'scenery-overlap': 'Clear the other scenery',
  'nonlevel-feet': 'Give the feet level support',
  'height-clamp': 'Deck height limit reached',
  'size-limit': 'Piece size limit reached',
  'normalization': PLACEMENT_FALLBACK,
  'does-not-fit': PLACEMENT_FALLBACK,
};

type PlacementFailure = { ok: false; code: PlacementFailureCode; id?: number };
type PlacementDiagnostic = (code: PlacementFailureCode, id: number) => void;

export function settlePieces(pieces: readonly EasyPieceTuple[], space: PieceSpace): EasyPieceTuple[] {
  return settlePlacement(pieces, space);
}

function settlePlacement(
  pieces: readonly EasyPieceTuple[],
  space: PieceSpace,
  diagnose?: PlacementDiagnostic,
): EasyPieceTuple[] {
  const decks: EasyPieceTuple[] = [];
  const scenery: EasyPieceTuple[] = [];
  for (const p of pieces) {
    if (isDeckKind(p[1])) decks.push(p);
    else scenery.push(p);
  }

  const maxSide = Math.min(space.W / 2 + 4, space.halfWidth - 0.5);
  const minRear = -space.D / 2 + 0.5;
  const maxFrontDeck = space.D / 2 + 6;
  const maxUpCm = maxUpCmForSpace(space);

  const kept: EasyPieceTuple[] = [];
  const keptDeckPlatforms: StagePlatform[] = [];

  for (const raw of decks) {
    if (kept.length >= EASY_PIECE_MAX) {
      diagnose?.('piece-cap', raw[0]);
      break;
    }
    const [id, kind, xCm, zCm, rawA, rawB, rawUp] = raw;
    const a = normZero(Math.max(100, Math.min(800, Math.round(rawA / 50) * 50)));
    const b = normZero(Math.max(100, Math.min(800, Math.round(rawB / 50) * 50)));
    const roundedUp = Math.round(rawUp / 20) * 20;
    const upCm = normZero(Math.max(0, Math.min(maxUpCm, roundedUp)));
    const x = xCm / 100;
    const z = zCm / 100;
    const w = a / 100;
    const d = b / 100;

    if (z - d / 2 < minRear - EPS || z + d / 2 > maxFrontDeck + EPS || Math.abs(x) + w / 2 > maxSide + EPS) {
      diagnose?.('out-of-bounds', id);
      continue;
    }

    let overlapDeck = false;
    for (const o of keptDeckPlatforms) {
      if (rectsOverlap(x, z, w, d, o.x, o.z, o.width, o.depth, TOUCH)) {
        overlapDeck = true;
        break;
      }
    }
    if (overlapDeck) {
      diagnose?.('deck-overlap', id);
      continue;
    }

    let overlapBase = false;
    for (const o of space.base) {
      if (rectsOverlap(x, z, w, d, o.x, o.z, o.width, o.depth, TOUCH)) {
        overlapBase = true;
        break;
      }
    }
    if (overlapBase && upCm < 20) {
      diagnose?.('base-overlap', id);
      continue;
    }

    if (rectsOverlap(x, z, w, d, 0, DJ_BOOTH_Z, DJ_BOOTH_WIDTH, DJ_BOOTH_DEPTH, -EPS)) {
      const containsDj =
        x - w / 2 <= -DJ_BOOTH_WIDTH / 2 + EPS &&
        x + w / 2 >= DJ_BOOTH_WIDTH / 2 - EPS &&
        z - d / 2 <= DJ_BOOTH_Z - DJ_BOOTH_DEPTH / 2 + EPS &&
        z + d / 2 >= DJ_BOOTH_Z + DJ_BOOTH_DEPTH / 2 - EPS;
      if (!containsDj) {
        diagnose?.('booth-overlap', id);
        continue;
      }
    }

    const spec = SPEC_BY_KIND.get(kind) as EasyDeckPieceSpec;
    if (roundedUp > maxUpCm) diagnose?.('height-clamp', id);
    else if (a !== rawA || b !== rawB || upCm !== rawUp) diagnose?.('normalization', id);
    kept.push([id, kind, xCm, zCm, a, b, upCm]);
    keptDeckPlatforms.push({
      id: `easy-piece-${id}`,
      name: spec.label,
      x,
      z,
      width: w,
      depth: d,
      height: Number((space.stageHeight + upCm / 100).toFixed(4)),
    });
  }

  const allPlatforms = [...space.base, ...keptDeckPlatforms];
  const dummyRig = { platforms: allPlatforms } as RigConfig;
  const surfaceHeight = (px: number, pz: number) => stageSurfaceHeight(dummyRig, px, pz);
  const djCorners = rectCorners(0, DJ_BOOTH_Z, DJ_BOOTH_WIDTH, DJ_BOOTH_DEPTH);
  const keptFeet: SceneryFoot[] = [];
  let keptScenery = 0;

  for (const raw of scenery) {
    if (kept.length >= EASY_PIECE_MAX || keptScenery >= EASY_SCENERY_MAX) {
      diagnose?.(kept.length >= EASY_PIECE_MAX ? 'piece-cap' : 'scenery-cap', raw[0]);
      break;
    }
    const [id, kind, xCm, zCm, rawA, rawB] = raw;
    const spec = SPEC_BY_KIND.get(kind) as EasySceneryPieceSpec;
    const turnDeg = normZero(((Math.round(rawB / 45) * 45) % 360 + 360) % 360);
    const x = xCm / 100;
    const z = zCm / 100;
    const midH = surfaceHeight(x, z);
    const maxPct = Math.floor(((space.heightM - 0.2 - midH) / spec.height) * 100 + 1e-6);
    const sizePct = Math.min(Math.max(35, Math.min(200, Math.round(rawA))), maxPct);
    if (sizePct < 35) {
      diagnose?.('height-clamp', id);
      continue;
    }

    if (z < minRear - EPS) {
      diagnose?.('out-of-bounds', id);
      continue;
    }
    const feet = sceneryFeet(kind as EasySceneryPieceKind, x, z, sizePct / 100, turnDeg);
    let ok = feet.length > 0;
    if (!ok) diagnose?.('does-not-fit', id);
    for (const foot of feet) {
      if (!ok) break;
      for (const c of foot.corners) {
        if (c.z < minRear - EPS || Math.abs(c.x) > maxSide + EPS) {
          diagnose?.('out-of-bounds', id);
          ok = false;
          break;
        }
        if (midH <= EPS && c.z > space.D / 2 + EPS) {
          diagnose?.('out-of-bounds', id);
          ok = false;
          break;
        }
      }
      if (!ok) break;
      if (!footStandsLevel(foot, midH, allPlatforms, surfaceHeight)) {
        diagnose?.('nonlevel-feet', id);
        ok = false;
        break;
      }
      if (polysTouchOrOverlap(foot.corners, djCorners)) {
        diagnose?.('booth-overlap', id);
        ok = false;
        break;
      }
      for (const other of keptFeet) {
        if (polysTouchOrOverlap(foot.corners, other.corners)) {
          diagnose?.('scenery-overlap', id);
          ok = false;
          break;
        }
      }
    }
    if (!ok) continue;

    if (sizePct !== rawA && maxPct < Math.max(35, Math.min(200, Math.round(rawA)))) {
      diagnose?.('height-clamp', id);
    } else if (sizePct !== rawA || turnDeg !== rawB || raw[6] !== 0) {
      diagnose?.('normalization', id);
    }
    kept.push([id, kind, xCm, zCm, sizePct, turnDeg, 0]);
    keptScenery++;
    keptFeet.push(...feet);
  }

  return kept;
}

export function piecePlatforms(
  pieces: readonly EasyPieceTuple[],
  space: Pick<PieceSpace, 'stageHeight'>,
): StagePlatform[] {
  const out: StagePlatform[] = [];
  for (const [id, kind, xCm, zCm, a, b, upCm] of pieces) {
    const spec = SPEC_BY_KIND.get(kind);
    if (!spec || spec.category !== 'deck') continue;
    out.push({
      id: `easy-piece-${id}`,
      name: spec.label,
      x: xCm / 100,
      z: zCm / 100,
      width: a / 100,
      depth: b / 100,
      height: Number((space.stageHeight + upCm / 100).toFixed(4)),
    });
  }
  return out;
}

export function pieceProps(pieces: readonly EasyPieceTuple[]): StageProp[] {
  const out: StageProp[] = [];
  for (const [id, kind, xCm, zCm, sizePct, turnDeg] of pieces) {
    const spec = SPEC_BY_KIND.get(kind);
    if (!spec || spec.category !== 'scenery') continue;
    out.push({
      ...createStageProp(spec.propKind, `easy-piece-${id}`, xCm / 100, zCm / 100),
      scale: sizePct / 100,
      rotation: turnDeg,
    });
  }
  return out;
}

function strictInt(v: number): number | null {
  if (!Number.isFinite(v)) return null;
  const r = Math.round(v);
  if (Math.abs(v - r) > 0.05) return null;
  return normZero(r);
}

export function readPieces(
  platforms: readonly StagePlatform[],
  props: readonly StageProp[],
  stageHeight: number,
): EasyPieceTuple[] | null {
  const usedIds = new Set<number>();
  const parseId = (id: string): number | null => {
    const m = PIECE_ID_RE.exec(id);
    if (!m) return null;
    const n = Number(m[1]);
    if (n < 1 || n > 99 || usedIds.has(n)) return null;
    usedIds.add(n);
    return n;
  };

  const out: EasyPieceTuple[] = [];
  for (const p of platforms) {
    const id = parseId(p.id);
    const spec = DECK_BY_LABEL.get(p.name);
    if (id === null || !spec) return null;
    const xCm = strictInt(p.x * 100);
    const zCm = strictInt(p.z * 100);
    const wCm = strictInt(p.width * 100);
    const dCm = strictInt(p.depth * 100);
    const upCm = strictInt((p.height - stageHeight) * 100);
    if (xCm === null || zCm === null || wCm === null || dCm === null || upCm === null) return null;
    out.push([id, spec.kind, xCm, zCm, wCm, dCm, upCm]);
  }

  for (const prop of props) {
    const id = parseId(prop.id);
    const spec = SCENERY_BY_PROP_KIND.get(prop.kind);
    if (id === null || !spec) return null;
    if (
      typeof prop.color !== 'string' ||
      prop.color.toLowerCase() !== PROP_CATALOG[spec.propKind].color.toLowerCase()
    ) {
      return null;
    }
    const xCm = strictInt(prop.x * 100);
    const zCm = strictInt(prop.z * 100);
    const sizePct = strictInt(prop.scale * 100);
    const turnDeg = strictInt(prop.rotation);
    if (xCm === null || zCm === null || sizePct === null || turnDeg === null) return null;
    out.push([id, spec.kind, xCm, zCm, sizePct, turnDeg, 0]);
  }

  return out;
}

function sameTuple(a: EasyPieceTuple, b: EasyPieceTuple): boolean {
  for (let i = 0; i < 7; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function lowestFreeId(pieces: readonly EasyPieceTuple[]): number {
  const used = new Set(pieces.map((p) => p[0]));
  let id = 1;
  while (used.has(id)) id++;
  return id;
}

export function placePiece(
  pieces: readonly EasyPieceTuple[],
  changed: readonly EasyPieceTuple[],
  space: PieceSpace,
): EasyPieceTuple[] | null {
  return settleWithChanges(pieces, changed, space);
}

function settleWithChanges(
  pieces: readonly EasyPieceTuple[],
  changed: readonly EasyPieceTuple[],
  space: PieceSpace,
  diagnose?: PlacementDiagnostic,
): EasyPieceTuple[] | null {
  const candidate: EasyPieceTuple[] = pieces.map((p) => [...p] as EasyPieceTuple);
  for (const raw of changed) {
    const next: EasyPieceTuple = [...raw] as EasyPieceTuple;
    const idx = candidate.findIndex((p) => p[0] === next[0]);
    if (idx >= 0) candidate[idx] = next;
    else candidate.push(next);
  }
  const settled = settlePlacement(candidate, space, diagnose && ((code, id) => {
    if (code === 'piece-cap' || code === 'scenery-cap') {
      const capped = code === 'piece-cap' ? candidate : candidate.filter((tuple) => !isDeckKind(tuple[1]));
      const limit = code === 'piece-cap' ? EASY_PIECE_MAX : EASY_SCENERY_MAX;
      if (new Set(capped.map((tuple) => tuple[0])).size <= limit) {
        diagnose('does-not-fit', id);
        return;
      }
    }
    diagnose(code, id);
  }));
  if (settled.length !== candidate.length) return null;
  const byId = new Map(settled.map((p) => [p[0], p]));
  for (const expected of candidate) {
    const actual = byId.get(expected[0]);
    if (!actual || !sameTuple(expected, actual)) return null;
  }
  return settled;
}

export function newPiece(
  pieces: readonly EasyPieceTuple[],
  kind: EasyPieceKind,
  x: number,
  z: number,
  space: PieceSpace,
): EasyPieceTuple {
  const spec = SPEC_BY_KIND.get(kind);
  if (!spec) throw new Error('Easy Build pieces are not valid.');
  const id = lowestFreeId(pieces);
  const xCm = normZero(Math.round(x * 100));
  const zCm = normZero(Math.round(z * 100));
  if (spec.category === 'deck') {
    const wCm = Math.round(spec.width * 100);
    const dCm = Math.round(spec.depth * 100);
    const upCm = spec.kind === 'r' ? Math.min(Math.round(spec.up * 100), maxUpCmForSpace(space)) : 0;
    return [id, spec.kind, xCm, zCm, wCm, dCm, normZero(upCm)];
  }
  const allPlatforms = [...space.base, ...piecePlatforms(pieces, space)];
  const surface = stageSurfaceHeight({ platforms: allPlatforms } as RigConfig, xCm / 100, zCm / 100);
  const maxPct = Math.floor(((space.heightM - 0.2 - surface) / spec.height) * 100 + 1e-6);
  const sizePct = Math.min(100, Math.max(35, maxPct));
  return [id, spec.kind, xCm, zCm, sizePct, 0, 0];
}

function frontEdgeAt(base: readonly StagePlatform[], defaultFront: number, cx: number, pw: number): number {
  let front = defaultFront;
  for (const p of base) {
    if (Math.abs(cx - p.x) < (pw + p.width) / 2 - TOUCH) {
      front = Math.max(front, p.z + p.depth / 2);
    }
  }
  return front;
}

export function addPiece(
  pieces: readonly EasyPieceTuple[],
  kind: EasyPieceKind,
  space: PieceSpace,
): { pieces: EasyPieceTuple[]; id: number } | null {
  const spec = SPEC_BY_KIND.get(kind);
  if (!spec || pieces.length >= EASY_PIECE_MAX) return null;
  if (spec.category === 'scenery') {
    let sceneryCount = 0;
    for (const p of pieces) {
      if (!isDeckKind(p[1])) sceneryCount++;
    }
    if (sceneryCount >= EASY_SCENERY_MAX) return null;
  }
  const candidates: Array<[number, number]> = [];
  if (spec.category === 'deck') {
    if (spec.kind === 'r') {
      candidates.push([0, DJ_BOOTH_Z]);
    } else {
      const pw = spec.width;
      const pd = spec.depth;
      candidates.push(
        [space.W / 2 + pw / 2, 0],
        [-(space.W / 2 + pw / 2), 0],
        [0, frontEdgeAt(space.base, space.D / 2, 0, pw) + pd / 2],
        [space.W / 4, frontEdgeAt(space.base, space.D / 2, space.W / 4, pw) + pd / 2],
        [-space.W / 4, frontEdgeAt(space.base, space.D / 2, -space.W / 4, pw) + pd / 2],
      );
    }
  } else {
    candidates.push(
      [space.W / 2 - 1.5, 0],
      [-(space.W / 2 - 1.5), 0],
      [space.W / 2 - 1.5, -1],
      [-(space.W / 2 - 1.5), -1],
      [space.W / 4, 0],
      [-space.W / 4, 0],
    );
  }

  for (const [cx, cz] of candidates) {
    const tuple = newPiece(pieces, kind, cx, cz, space);
    const placed = placePiece(pieces, [tuple], space);
    if (placed) return { pieces: placed, id: tuple[0] };
  }

  const maxSide = Math.min(space.W / 2 + 4, space.halfWidth - 0.5);
  const minRear = -space.D / 2 + 0.5;
  const maxFront = spec.category === 'deck' ? space.D / 2 + 6 : space.D / 2;
  const grid: Array<[number, number, number]> = [];
  for (let gx = -Math.floor(maxSide * 2) / 2; gx <= maxSide + 1e-6; gx += 0.5) {
    for (let gz = Math.ceil(minRear * 2) / 2; gz <= maxFront + 1e-6; gz += 0.5) {
      grid.push([gx, gz, Math.hypot(gx, gz - space.D / 2)]);
    }
  }
  grid.sort((a, b) => a[2] - b[2] || Math.abs(a[0]) - Math.abs(b[0]) || (b[0] >= 0 ? 1 : 0) - (a[0] >= 0 ? 1 : 0));
  for (const [gx, gz] of grid) {
    const tuple = newPiece(pieces, kind, gx, gz, space);
    const placed = placePiece(pieces, [tuple], space);
    if (placed) return { pieces: placed, id: tuple[0] };
  }
  return null;
}

export function removePiece(
  pieces: readonly EasyPieceTuple[],
  id: number,
  space: PieceSpace,
): EasyPieceTuple[] | null {
  const remaining = pieces.filter((p) => p[0] !== id);
  if (remaining.length === pieces.length) return null;
  const settled = settlePieces(remaining, space);
  if (settled.length !== remaining.length) return null;
  const byId = new Map(settled.map((p) => [p[0], p]));
  for (const expected of remaining) {
    const actual = byId.get(expected[0]);
    if (!actual || !sameTuple(expected, actual)) return null;
  }
  return settled;
}

export function twinPiece(
  pieces: readonly EasyPieceTuple[],
  id: number,
  space: PieceSpace,
): { pieces: EasyPieceTuple[]; id: number } | null {
  const src = pieces.find((p) => p[0] === id);
  if (!src || Math.abs(src[2]) <= 25) return null;
  const spec = SPEC_BY_KIND.get(src[1]);
  if (!spec) return null;
  const newId = lowestFreeId(pieces);
  const twin: EasyPieceTuple =
    spec.category === 'deck'
      ? [newId, src[1], normZero(-src[2]), src[3], src[4], src[5], src[6]]
      : [newId, src[1], normZero(-src[2]), src[3], src[4], normZero(((360 - src[5]) % 360 + 360) % 360), 0];
  const placed = placePiece(pieces, [twin], space);
  return placed ? { pieces: placed, id: newId } : null;
}

export function snapPiece(
  tuple: EasyPieceTuple,
  pieces: readonly EasyPieceTuple[],
  space: PieceSpace,
  snap = true,
): EasyPieceTuple {
  const [id, kind, rawXCm, rawZCm, a, b, upCm] = tuple;
  if (!snap) {
    return [
      id,
      kind,
      normZero(Math.round(rawXCm / 10) * 10),
      normZero(Math.round(rawZCm / 10) * 10),
      a,
      b,
      upCm,
    ];
  }
  if (!isDeckKind(kind)) {
    return [
      id,
      kind,
      normZero(Math.round(rawXCm / 50) * 50),
      normZero(Math.round(rawZCm / 50) * 50),
      a,
      b,
      upCm,
    ];
  }

  const x = rawXCm / 100;
  const z = rawZCm / 100;
  const w = a / 100;
  const d = b / 100;
  const others: Array<{ p: StagePlatform; isMain: boolean }> = [
    ...space.base.map((p) => ({ p, isMain: p.id === 'easy-deck' })),
    ...piecePlatforms(pieces.filter((o) => o[0] !== id), space).map((p) => ({ p, isMain: false })),
  ];

  const SNAP_RADIUS = 0.35 + 1e-6;
  let bestDx: number | null = null;
  let bestDxAbs = Infinity;
  let bestDxMain = false;

  let bestDz: number | null = null;
  let bestDzAbs = Infinity;
  let bestDzMain = false;

  for (const { p: o, isMain } of others) {
    const zOverlap = Math.min(z + d / 2, o.z + o.depth / 2) - Math.max(z - d / 2, o.z - o.depth / 2);
    if (zOverlap > TOUCH) {
      for (const delta of [
        o.x - o.width / 2 - (x + w / 2),
        o.x + o.width / 2 - (x - w / 2),
      ]) {
        const abs = Math.abs(delta);
        if (abs <= SNAP_RADIUS) {
          const better =
            abs < bestDxAbs - 1e-6 || (Math.abs(abs - bestDxAbs) <= 1e-6 && isMain && !bestDxMain);
          if (better) {
            bestDx = delta;
            bestDxAbs = abs;
            bestDxMain = isMain;
          }
        }
      }
    }

    const xOverlap = Math.min(x + w / 2, o.x + o.width / 2) - Math.max(x - w / 2, o.x - o.width / 2);
    if (xOverlap > TOUCH) {
      for (const delta of [
        o.z - o.depth / 2 - (z + d / 2),
        o.z + o.depth / 2 - (z - d / 2),
      ]) {
        const abs = Math.abs(delta);
        if (abs <= SNAP_RADIUS) {
          const better =
            abs < bestDzAbs - 1e-6 || (Math.abs(abs - bestDzAbs) <= 1e-6 && isMain && !bestDzMain);
          if (better) {
            bestDz = delta;
            bestDzAbs = abs;
            bestDzMain = isMain;
          }
        }
      }
    }
  }

  const snappedXCm =
    bestDx !== null ? Math.round((x + bestDx) * 100) : Math.round(rawXCm / 50) * 50;
  const snappedZCm =
    bestDz !== null ? Math.round((z + bestDz) * 100) : Math.round(rawZCm / 50) * 50;
  return [id, kind, normZero(snappedXCm), normZero(snappedZCm), a, b, upCm];
}

export function carryPiece(
  pieces: readonly EasyPieceTuple[],
  id: number,
  x: number,
  z: number,
): EasyPieceTuple[] {
  const src = pieces.find((p) => p[0] === id);
  if (!src) return [];
  const txCm = normZero(Math.round(x * 100));
  const tzCm = normZero(Math.round(z * 100));
  const dxCm = txCm - src[2];
  const dzCm = tzCm - src[3];
  const movedPrimary: EasyPieceTuple = [src[0], src[1], txCm, tzCm, src[4], src[5], src[6]];
  if (!isDeckKind(src[1])) return [movedPrimary];

  const srcX = src[2] / 100;
  const srcZ = src[3] / 100;
  const hw = src[4] / 200;
  const hd = src[5] / 200;
  const carried: EasyPieceTuple[] = [movedPrimary];
  for (const s of pieces) {
    if (s[0] === id || isDeckKind(s[1])) continue;
    const sx = s[2] / 100;
    const sz = s[3] / 100;
    if (Math.abs(sx - srcX) <= hw + EPS && Math.abs(sz - srcZ) <= hd + EPS) {
      carried.push([s[0], s[1], normZero(s[2] + dxCm), normZero(s[3] + dzCm), s[4], s[5], s[6]]);
    }
  }
  return carried;
}

export function findMirrorTwin(
  pieces: readonly EasyPieceTuple[],
  id: number,
): EasyPieceTuple | null {
  const src = pieces.find((p) => p[0] === id);
  if (!src) return null;
  const deck = isDeckKind(src[1]);
  for (const q of pieces) {
    if (q[0] === src[0] || q[1] !== src[1]) continue;
    if (Math.abs(q[2] + src[2]) > 5 || Math.abs(q[3] - src[3]) > 5) continue;
    if (deck) {
      if (q[4] === src[4] && q[5] === src[5] && q[6] === src[6]) return q;
    } else if (q[4] === src[4]) {
      return q;
    }
  }
  return null;
}

export function copyPieceFailureCode(pieces: readonly EasyPieceTuple[], id: number): PlacementFailureCode {
  if (pieces.length >= EASY_PIECE_MAX) return 'piece-cap';
  const src = pieces.find((tuple) => tuple[0] === id);
  if (src && !isDeckKind(src[1]) && pieces.filter((tuple) => !isDeckKind(tuple[1])).length >= EASY_SCENERY_MAX) {
    return 'scenery-cap';
  }
  return 'does-not-fit';
}

export function copyPiece(
  pieces: readonly EasyPieceTuple[],
  id: number,
  space: PieceSpace,
): { pieces: EasyPieceTuple[]; id: number } | null {
  const tw = twinPiece(pieces, id, space);
  if (tw) return tw;
  const src = pieces.find((p) => p[0] === id);
  if (!src) return null;
  const spec = SPEC_BY_KIND.get(src[1]);
  if (!spec) return null;

  let dxCm = 250;
  let dzCm = 250;
  if (spec.category === 'deck') {
    dxCm = src[4];
    dzCm = src[5];
  } else {
    const feet = sceneryFeet(src[1] as EasySceneryPieceKind, src[2] / 100, src[3] / 100, src[4] / 100, src[5]);
    if (feet.length) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const f of feet) {
        for (const c of f.corners) {
          if (c.x < minX) minX = c.x;
          if (c.x > maxX) maxX = c.x;
          if (c.z < minZ) minZ = c.z;
          if (c.z > maxZ) maxZ = c.z;
        }
      }
      dxCm = Math.round((maxX - minX + 0.5) * 100);
      dzCm = Math.round((maxZ - minZ + 0.5) * 100);
    }
  }

  const newId = lowestFreeId(pieces);
  const offsets: Array<[number, number]> = [
    [dxCm, 0],
    [-dxCm, 0],
    [0, dzCm],
    [0, -dzCm],
  ];
  for (const [ox, oz] of offsets) {
    const candidate: EasyPieceTuple = [
      newId,
      src[1],
      normZero(src[2] + ox),
      normZero(src[3] + oz),
      src[4],
      src[5],
      src[6],
    ];
    const placed = placePiece(pieces, [candidate], space);
    if (placed) return { pieces: placed, id: newId };
  }
  return null;
}

export function applyPieceEdit(
  pieces: readonly EasyPieceTuple[],
  id: number,
  nextTuple: EasyPieceTuple,
  space: PieceSpace,
  mirror: boolean,
): { pieces: EasyPieceTuple[]; changed: EasyPieceTuple[] } | null {
  return editPlacement(pieces, id, nextTuple, space, mirror);
}

function editPlacement(
  pieces: readonly EasyPieceTuple[],
  id: number,
  nextTuple: EasyPieceTuple,
  space: PieceSpace,
  mirror: boolean,
  diagnose?: PlacementDiagnostic,
): { pieces: EasyPieceTuple[]; changed: EasyPieceTuple[] } | null {
  const src = pieces.find((p) => p[0] === id);
  if (!src) return null;
  const deck = isDeckKind(src[1]);
  const moved = nextTuple[2] !== src[2] || nextTuple[3] !== src[3];
  const isPureMove =
    deck && moved && nextTuple[4] === src[4] && nextTuple[5] === src[5] && nextTuple[6] === src[6];

  const primaryChanged: EasyPieceTuple[] = isPureMove
    ? carryPiece(pieces, id, nextTuple[2] / 100, nextTuple[3] / 100).map((t) =>
        t[0] === id ? ([...nextTuple] as EasyPieceTuple) : t,
      )
    : [[...nextTuple] as EasyPieceTuple];

  const changed: EasyPieceTuple[] = [...primaryChanged];

  if (mirror) {
    const twin = findMirrorTwin(pieces, id);
    if (twin) {
      const twinNext: EasyPieceTuple = deck
        ? [twin[0], twin[1], normZero(-nextTuple[2]), nextTuple[3], nextTuple[4], nextTuple[5], nextTuple[6]]
        : [
            twin[0],
            twin[1],
            normZero(-nextTuple[2]),
            nextTuple[3],
            nextTuple[4],
            normZero(((360 - nextTuple[5]) % 360 + 360) % 360),
            0,
          ];
      const twinChanged: EasyPieceTuple[] = isPureMove
        ? carryPiece(pieces, twin[0], twinNext[2] / 100, twinNext[3] / 100).map((t) =>
            t[0] === twin[0] ? twinNext : t,
          )
        : [twinNext];
      for (const tc of twinChanged) {
        if (!changed.some((c) => c[0] === tc[0])) changed.push(tc);
      }
    }
  }

  const placed = settleWithChanges(pieces, changed, space, diagnose);
  return placed ? { pieces: placed, changed } : null;
}

export type PiecePlacementIntent =
  | { type: 'add'; primaryId: number; changed: readonly EasyPieceTuple[] }
  | { type: 'edit'; primaryId: number; candidate: EasyPieceTuple; mirror: boolean };

export type PiecePlacementProposal =
  | { ok: true; pieces: EasyPieceTuple[]; changed: EasyPieceTuple[] }
  | PlacementFailure;

function isPlacementTuple(tuple: EasyPieceTuple): boolean {
  return Array.isArray(tuple) && tuple.length === 7 && SPEC_BY_KIND.has(tuple[1]) &&
    tuple[0] >= 1 && tuple[0] <= 99 &&
    [tuple[0], tuple[2], tuple[3], tuple[4], tuple[5], tuple[6]].every(Number.isSafeInteger);
}

export function proposePiecePlacement(
  pieces: readonly EasyPieceTuple[],
  space: PieceSpace,
  intent: PiecePlacementIntent,
): PiecePlacementProposal {
  if (!intent || typeof intent !== 'object') return { ok: false, code: 'invalid-intent' };
  const { primaryId } = intent;
  if (!Number.isSafeInteger(primaryId) || primaryId < 1 || primaryId > 99) {
    return { ok: false, code: 'invalid-intent' };
  }
  let failure: PlacementFailure | undefined;
  const diagnose: PlacementDiagnostic = (code, id) => {
    failure ??= { ok: false, code, id };
  };
  if (intent.type === 'add') {
    const used = new Set(pieces.map((tuple) => tuple[0]));
    const added = new Set<number>();
    if (!Array.isArray(intent.changed)) return { ok: false, code: 'invalid-intent', id: primaryId };
    for (const tuple of intent.changed) {
      if (!isPlacementTuple(tuple)) {
        return Number.isSafeInteger(tuple?.[0])
          ? { ok: false, code: 'invalid-intent', id: tuple[0] }
          : { ok: false, code: 'invalid-intent' };
      }
      const id = tuple[0];
      if (used.has(id) || added.has(id)) return { ok: false, code: 'invalid-intent', id };
      added.add(id);
    }
    if (!added.has(primaryId)) return { ok: false, code: 'invalid-intent', id: primaryId };
    const placed = settleWithChanges(pieces, intent.changed, space, diagnose);
    if (placed) {
      return { ok: true, pieces: placed, changed: placed.filter((tuple) => added.has(tuple[0])) };
    }
  } else if (intent.type === 'edit') {
    const { candidate, mirror } = intent;
    if (!isPlacementTuple(candidate) || candidate[0] !== primaryId || typeof mirror !== 'boolean') {
      return { ok: false, code: 'invalid-intent', id: primaryId };
    }
    const source = pieces.find((tuple) => tuple[0] === primaryId);
    if (!source) return { ok: false, code: 'missing-piece', id: primaryId };
    if (source[1] !== candidate[1]) return { ok: false, code: 'invalid-intent', id: primaryId };
    const edited = editPlacement(pieces, primaryId, candidate, space, mirror, diagnose);
    if (edited) return { ok: true, ...edited };
  } else {
    return { ok: false, code: 'invalid-intent', id: primaryId };
  }
  return failure ?? { ok: false, code: 'does-not-fit' };
}

export function removePieceMirrored(
  pieces: readonly EasyPieceTuple[],
  id: number,
  space: PieceSpace,
  mirror: boolean,
): EasyPieceTuple[] | null {
  if (!mirror) return removePiece(pieces, id, space);
  const twin = findMirrorTwin(pieces, id);
  if (!twin) return removePiece(pieces, id, space);
  const remaining = pieces.filter((p) => p[0] !== id && p[0] !== twin[0]);
  if (remaining.length === pieces.length) return null;
  const settled = settlePieces(remaining, space);
  if (settled.length !== remaining.length) return null;
  const byId = new Map(settled.map((p) => [p[0], p]));
  for (const expected of remaining) {
    const actual = byId.get(expected[0]);
    if (!actual || !sameTuple(expected, actual)) return null;
  }
  return settled;
}
