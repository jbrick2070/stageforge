import * as THREE from 'three';
import { easyPieceSpace, type EasyRecipe } from '../data/easyBuild';
import {
  EASY_PIECE_KINDS,
  EASY_PIECE_MAX,
  newPiece,
  placePiece,
  removePiece,
  sceneryFeet,
  snapPiece,
  type EasyPieceKind,
  type EasyPieceTuple,
  type PieceSpace,
} from '../data/easyPieces';
import { stageSurfaceHeight } from '../data/stageDesign';
import { PROP_CATALOG } from '../data/stageProps';
import { withExportRole } from '../engine/exportRole';
import type { RigConfig } from '../types/show';
import type { XrPoint3 } from './audienceExperience';

const MAX_BOXES = EASY_PIECE_MAX + 1;
const MAX_RAY_DIST_M = 40;
const EPS = 1e-6;
const UNDO_CAP = 50;

const DECK_COLORS: Record<string, number> = {
  b: 0x6f8fb0,
  w: 0x5fa3a8,
  c: 0x8a7fc0,
  r: 0xc09060,
};

const VALID_COLOR = 0x36e68a;
const INVALID_COLOR = 0xff5a5a;
const SELECT_OUTLINE_COLOR = 0x63ecff;

interface BoxBounds {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface XrStageBuildStatus {
  readonly count: number;
  readonly selected: number | null;
  readonly armed: EasyPieceKind | null;
  readonly ok: boolean;
  readonly holding: boolean;
  readonly hint: string;
}

function makeShadedBoxGeometry(): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const normals = geo.getAttribute('normal');
  const colors = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    const ny = normals.getY(i);
    const nz = normals.getZ(i);
    const shade = ny > 0.5 ? 1.0 : Math.abs(nz) > 0.5 ? 0.72 : 0.55;
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

const EDGES_LOCAL: readonly [number, number, number, number, number, number][] = [
  [-0.5, -0.5, -0.5, 0.5, -0.5, -0.5],
  [0.5, -0.5, -0.5, 0.5, -0.5, 0.5],
  [0.5, -0.5, 0.5, -0.5, -0.5, 0.5],
  [-0.5, -0.5, 0.5, -0.5, -0.5, -0.5],
  [-0.5, 0.5, -0.5, 0.5, 0.5, -0.5],
  [0.5, 0.5, -0.5, 0.5, 0.5, 0.5],
  [0.5, 0.5, 0.5, -0.5, 0.5, 0.5],
  [-0.5, 0.5, 0.5, -0.5, 0.5, -0.5],
  [-0.5, -0.5, -0.5, -0.5, 0.5, -0.5],
  [0.5, -0.5, -0.5, 0.5, 0.5, -0.5],
  [0.5, -0.5, 0.5, 0.5, 0.5, 0.5],
  [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5],
];

function pieceColorHex(kind: EasyPieceKind): number {
  const spec = EASY_PIECE_KINDS.find((k) => k.kind === kind);
  if (!spec || spec.category === 'deck') return DECK_COLORS[kind] ?? 0x6f8fb0;
  const hex = PROP_CATALOG[spec.propKind]?.color ?? '#cccccc';
  return Number.parseInt(hex.slice(1), 16);
}

function tupleBounds(tuple: EasyPieceTuple, allPieces: readonly EasyPieceTuple[], space: PieceSpace): BoxBounds {
  const spec = EASY_PIECE_KINDS.find((k) => k.kind === tuple[1]);
  if (!spec || spec.category === 'deck') {
    const x = tuple[2] / 100;
    const z = tuple[3] / 100;
    const sx = Math.max(0.1, tuple[4] / 100);
    const sz = Math.max(0.1, tuple[5] / 100);
    const sy = Math.max(0.1, space.stageHeight + tuple[6] / 100);
    return {
      cx: x, cy: sy / 2, cz: z, sx, sy, sz,
      minX: x - sx / 2, maxX: x + sx / 2,
      minY: 0, maxY: sy,
      minZ: z - sz / 2, maxZ: z + sz / 2,
    };
  }
  const x = tuple[2] / 100;
  const z = tuple[3] / 100;
  const size = tuple[4] / 100;
  const turn = tuple[5];
  const feet = sceneryFeet(spec.kind, x, z, size, turn);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const foot of feet) {
    for (const pt of foot.corners) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.z < minZ) minZ = pt.z;
      if (pt.z > maxZ) maxZ = pt.z;
    }
  }
  if (!Number.isFinite(minX)) {
    minX = x - 0.5; maxX = x + 0.5; minZ = z - 0.5; maxZ = z + 0.5;
  }
  const deckPlats = allPieces
    .filter((p) => {
      const ps = EASY_PIECE_KINDS.find((k) => k.kind === p[1]);
      return ps?.category === 'deck' && p[0] !== tuple[0];
    })
    .map((p) => ({
      id: `easy-piece-${p[0]}`, name: '',
      x: p[2] / 100, z: p[3] / 100, width: p[4] / 100, depth: p[5] / 100,
      height: space.stageHeight + p[6] / 100,
    }));
  const surface = stageSurfaceHeight({ platforms: [...space.base, ...deckPlats] } as RigConfig, x, z);
  const sy = Math.max(0.2, spec.height * size);
  const sx = Math.max(0.2, maxX - minX);
  const sz = Math.max(0.2, maxZ - minZ);
  return {
    cx: (minX + maxX) / 2,
    cy: surface + sy / 2,
    cz: (minZ + maxZ) / 2,
    sx, sy, sz,
    minX, maxX,
    minY: surface, maxY: surface + sy,
    minZ, maxZ,
  };
}

function rayHitsBox(origin: XrPoint3, dir: XrPoint3, b: BoxBounds): number | null {
  let tMin = 0.05;
  let tMax = MAX_RAY_DIST_M;
  for (const [o, d, lo, hi] of [
    [origin.x, dir.x, b.minX, b.maxX],
    [origin.y, dir.y, b.minY, b.maxY],
    [origin.z, dir.z, b.minZ, b.maxZ],
  ] as const) {
    if (Math.abs(d) < EPS) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }
  return tMin <= MAX_RAY_DIST_M ? tMin : null;
}

export class XrStageBuild {
  public readonly root = withExportRole(new THREE.Group(), 'preview');
  private readonly baseRecipe: EasyRecipe;
  private readonly space: PieceSpace;
  private readonly onChanged: (next: EasyRecipe) => void;
  private pieces: EasyPieceTuple[];
  private selectedId: number | null = null;
  private armedKind: EasyPieceKind | null = null;
  private holding = false;
  private previewTuple: EasyPieceTuple | null = null;
  private previewOk = false;
  private history: EasyPieceTuple[][] = [];
  private headX = 0;
  private headZ = 0;
  private hasHead = false;

  private readonly boxGeo: THREE.BoxGeometry;
  private readonly boxMat: THREE.MeshBasicMaterial;
  private readonly boxes: THREE.InstancedMesh;
  private readonly outlineGeo: THREE.BufferGeometry;
  private readonly outlineMat: THREE.LineBasicMaterial;
  private readonly outline: THREE.LineSegments;
  private readonly boxObj = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly outlinePos = new Float32Array(EDGES_LOCAL.length * 6);

  constructor(recipe: EasyRecipe, changed: (next: EasyRecipe) => void) {
    this.baseRecipe = structuredClone(recipe);
    this.space = easyPieceSpace(this.baseRecipe);
    this.pieces = (this.baseRecipe.pieces ?? []).map((p) => [...p] as EasyPieceTuple);
    this.onChanged = changed;

    this.root.name = 'XR Stage Build Blocks';
    this.boxGeo = makeShadedBoxGeometry();
    this.boxMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.boxes = new THREE.InstancedMesh(this.boxGeo, this.boxMat, MAX_BOXES);
    this.boxes.frustumCulled = false;
    this.boxes.renderOrder = 10;
    this.boxes.count = 0;

    this.outlineGeo = new THREE.BufferGeometry();
    this.outlineGeo.setAttribute('position', new THREE.BufferAttribute(this.outlinePos, 3));
    this.outlineMat = new THREE.LineBasicMaterial({ color: SELECT_OUTLINE_COLOR, toneMapped: false });
    this.outline = new THREE.LineSegments(this.outlineGeo, this.outlineMat);
    this.outline.frustumCulled = false;
    this.outline.renderOrder = 11;
    this.outline.visible = false;

    this.root.add(this.boxes, this.outline);
    this.syncVisuals();
  }

  public setHeadPosition(x: number, z: number) {
    this.headX = x;
    this.headZ = z;
    this.hasHead = true;
    this.syncVisuals();
  }

  public arm(kind: EasyPieceKind | null) {
    this.holding = false;
    this.previewTuple = null;
    this.previewOk = false;
    this.armedKind = this.armedKind === kind ? null : kind;
    this.syncVisuals();
  }

  public disarm() {
    this.holding = false;
    this.previewTuple = null;
    this.previewOk = false;
    this.armedKind = null;
    this.syncVisuals();
  }

  private rayToSurface(origin: XrPoint3, direction: XrPoint3): { x: number; z: number } | null {
    const len = Math.hypot(direction.x, direction.y, direction.z);
    if (!Number.isFinite(len) || len < EPS) return null;
    const dx = direction.x / len;
    const dy = direction.y / len;
    const dz = direction.z / len;
    if (dy >= -EPS) return null;

    let bestT = MAX_RAY_DIST_M + EPS;
    let best: { x: number; z: number } | null = null;

    // Deck piece tops
    for (const p of this.pieces) {
      const spec = EASY_PIECE_KINDS.find((k) => k.kind === p[1]);
      if (!spec || spec.category !== 'deck') continue;
      const b = tupleBounds(p, this.pieces, this.space);
      if (origin.y <= b.maxY - EPS) continue;
      const t = (b.maxY - origin.y) / dy;
      if (t < 0.05 || t > bestT) continue;
      const hx = origin.x + dx * t;
      const hz = origin.z + dz * t;
      if (hx >= b.minX - EPS && hx <= b.maxX + EPS && hz >= b.minZ - EPS && hz <= b.maxZ + EPS) {
        bestT = t;
        best = { x: hx, z: hz };
      }
    }

    // Main deck plane extends past deck edges so wings can sit beside it
    if (origin.y > this.space.stageHeight - EPS) {
      const t = (this.space.stageHeight - origin.y) / dy;
      if (t >= 0.05 && t <= bestT) {
        bestT = t;
        best = { x: origin.x + dx * t, z: origin.z + dz * t };
      }
    }
    return best;
  }

  private headInside(b: BoxBounds, pad: number): boolean {
    if (!this.hasHead) return false;
    return (
      this.headX >= b.minX - pad
      && this.headX <= b.maxX + pad
      && this.headZ >= b.minZ - pad
      && this.headZ <= b.maxZ + pad
    );
  }

  public aim(origin: XrPoint3, direction: XrPoint3): boolean {
    if (!this.armedKind) {
      if (this.previewTuple) {
        this.previewTuple = null;
        this.previewOk = false;
        this.syncVisuals();
      }
      return false;
    }
    const hit = this.rayToSurface(origin, direction);
    if (!hit) {
      this.previewTuple = null;
      this.previewOk = false;
      this.syncVisuals();
      return false;
    }
    const raw = newPiece(this.pieces, this.armedKind, hit.x, hit.z, this.space);
    const snapped = snapPiece(raw, this.pieces, this.space, true);
    const placed = placePiece(this.pieces, [snapped], this.space);
    let ok = placed !== null && this.pieces.length < EASY_PIECE_MAX;
    if (ok) {
      const b = tupleBounds(snapped, [...this.pieces, snapped], this.space);
      if (this.headInside(b, 0.3)) ok = false;
    }
    this.previewTuple = snapped;
    this.previewOk = ok;
    this.syncVisuals();
    return ok;
  }

  public press(origin?: XrPoint3, direction?: XrPoint3): boolean {
    if (this.armedKind) {
      this.holding = true;
      if (origin && direction) this.aim(origin, direction);
      this.syncVisuals();
      return true;
    }
    if (!origin || !direction) return false;
    const len = Math.hypot(direction.x, direction.y, direction.z);
    if (!Number.isFinite(len) || len < EPS) return false;
    const dir = { x: direction.x / len, y: direction.y / len, z: direction.z / len };
    let bestT = MAX_RAY_DIST_M + EPS;
    let bestId: number | null = null;
    for (const p of this.pieces) {
      const t = rayHitsBox(origin, dir, tupleBounds(p, this.pieces, this.space));
      if (t !== null && t < bestT) {
        bestT = t;
        bestId = p[0];
      }
    }
    if (bestId !== null) {
      this.selectedId = bestId;
      this.syncVisuals();
      return true;
    }
    return false;
  }

  public release(): boolean {
    if (!this.holding) return false;
    this.holding = false;
    const tuple = this.previewTuple;
    const ok = this.previewOk;
    if (!this.armedKind || !tuple || !ok) {
      this.previewTuple = null;
      this.previewOk = false;
      this.syncVisuals();
      return false;
    }
    const next = placePiece(this.pieces, [tuple], this.space);
    if (!next) {
      this.previewOk = false;
      this.syncVisuals();
      return false;
    }
    this.pushUndo();
    this.pieces = next;
    this.selectedId = tuple[0];
    this.armedKind = null;
    this.previewTuple = null;
    this.previewOk = false;
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public cancelHold() {
    if (!this.holding && !this.previewTuple) return;
    this.holding = false;
    this.previewTuple = null;
    this.previewOk = false;
    this.syncVisuals();
  }

  public remove(): boolean {
    if (this.selectedId === null) return false;
    const next = removePiece(this.pieces, this.selectedId, this.space);
    if (!next) return false;
    this.pushUndo();
    this.pieces = next;
    this.selectedId = null;
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public undo(): boolean {
    const prev = this.history.pop();
    if (!prev) return false;
    this.pieces = prev;
    if (this.selectedId !== null && !this.pieces.some((p) => p[0] === this.selectedId)) {
      this.selectedId = null;
    }
    this.previewTuple = null;
    this.previewOk = false;
    this.holding = false;
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public blocks(x: number, z: number): boolean {
    for (const p of this.pieces) {
      const b = tupleBounds(p, this.pieces, this.space);
      if (x >= b.minX - 0.4 && x <= b.maxX + 0.4 && z >= b.minZ - 0.4 && z <= b.maxZ + 0.4) {
        return true;
      }
    }
    return false;
  }

  public result(): EasyRecipe {
    const next: EasyRecipe = {
      ...this.baseRecipe,
      v: this.pieces.length > 0 || this.baseRecipe.sides ? 2 : this.baseRecipe.v,
    };
    if (this.pieces.length > 0) {
      next.pieces = this.pieces.map((p) => [...p] as EasyPieceTuple);
    } else {
      delete next.pieces;
    }
    return next;
  }

  public status(): XrStageBuildStatus {
    let hint = 'Choose a piece, or point at one to select';
    if (this.armedKind) {
      const label = EASY_PIECE_KINDS.find((k) => k.kind === this.armedKind)?.label ?? 'Piece';
      hint = this.previewTuple && !this.previewOk
        ? `${label}: doesn't fit there`
        : `${label}: point and pull the trigger`;
    } else if (this.selectedId !== null) {
      const sel = this.pieces.find((p) => p[0] === this.selectedId);
      const label = sel ? EASY_PIECE_KINDS.find((k) => k.kind === sel[1])?.label ?? 'Piece' : 'Piece';
      hint = `${label} selected · ${this.pieces.length}/${EASY_PIECE_MAX}`;
    } else if (this.pieces.length > 0) {
      hint = `${this.pieces.length}/${EASY_PIECE_MAX} pieces · Choose one or tap a block`;
    }
    return {
      count: this.pieces.length,
      selected: this.selectedId,
      armed: this.armedKind,
      ok: this.previewOk,
      holding: this.holding,
      hint,
    };
  }

  private pushUndo() {
    this.history.push(this.pieces.map((p) => [...p] as EasyPieceTuple));
    if (this.history.length > UNDO_CAP) this.history.shift();
  }

  private writeOutline(b: BoxBounds, colorHex: number) {
    let o = 0;
    for (const [x1, y1, z1, x2, y2, z2] of EDGES_LOCAL) {
      this.outlinePos[o++] = b.cx + x1 * (b.sx + 0.03);
      this.outlinePos[o++] = b.cy + y1 * (b.sy + 0.03);
      this.outlinePos[o++] = b.cz + z1 * (b.sz + 0.03);
      this.outlinePos[o++] = b.cx + x2 * (b.sx + 0.03);
      this.outlinePos[o++] = b.cy + y2 * (b.sy + 0.03);
      this.outlinePos[o++] = b.cz + z2 * (b.sz + 0.03);
    }
    (this.outlineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.outlineMat.color.setHex(colorHex);
    this.outline.visible = true;
  }

  private syncVisuals() {
    let count = 0;
    let selectedBounds: BoxBounds | null = null;
    for (const p of this.pieces) {
      if (count >= MAX_BOXES) break;
      const b = tupleBounds(p, this.pieces, this.space);
      if (this.headInside(b, 0)) continue;
      this.boxObj.position.set(b.cx, b.cy, b.cz);
      this.boxObj.rotation.set(0, 0, 0);
      this.boxObj.scale.set(b.sx, b.sy, b.sz);
      this.boxObj.updateMatrix();
      this.boxes.setMatrixAt(count, this.boxObj.matrix);
      this.tmpColor.setHex(pieceColorHex(p[1]));
      this.boxes.setColorAt(count, this.tmpColor);
      if (p[0] === this.selectedId) selectedBounds = b;
      count++;
    }

    let previewBounds: BoxBounds | null = null;
    if (this.previewTuple && count < MAX_BOXES) {
      const b = tupleBounds(this.previewTuple, [...this.pieces, this.previewTuple], this.space);
      this.boxObj.position.set(b.cx, b.cy, b.cz);
      this.boxObj.rotation.set(0, 0, 0);
      this.boxObj.scale.set(b.sx, b.sy, b.sz);
      this.boxObj.updateMatrix();
      this.boxes.setMatrixAt(count, this.boxObj.matrix);
      this.tmpColor.setHex(this.previewOk ? VALID_COLOR : INVALID_COLOR);
      this.boxes.setColorAt(count, this.tmpColor);
      previewBounds = b;
      count++;
    }

    this.boxes.count = count;
    this.boxes.instanceMatrix.needsUpdate = true;
    if (this.boxes.instanceColor) this.boxes.instanceColor.needsUpdate = true;

    if (previewBounds) {
      this.writeOutline(previewBounds, this.previewOk ? VALID_COLOR : INVALID_COLOR);
    } else if (selectedBounds) {
      this.writeOutline(selectedBounds, SELECT_OUTLINE_COLOR);
    } else {
      this.outline.visible = false;
    }
  }

  public dispose() {
    this.root.removeFromParent();
    this.boxes.dispose();
    this.boxGeo.dispose();
    this.boxMat.dispose();
    this.outlineGeo.dispose();
    this.outlineMat.dispose();
  }
}
