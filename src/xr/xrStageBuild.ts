import * as THREE from 'three';
import { easyPieceSpace, type EasyRecipe } from '../data/easyBuild';
import { proposeMirrorWing } from '../data/easyMirrorWing';
import {
  copyPiece,
  copyPieceFailureCode,
  EASY_PIECE_KINDS,
  EASY_PIECE_MAX,
  newPiece,
  PIECE_PLACEMENT_REASON,
  proposePiecePlacement,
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
const DRAG_START_M = 0.15;
const ERROR_MS = 2000;
const AIM_HINT = 'Aim at the stage';

export type XrStageBuildOutcome = 'placed' | 'invalid' | 'select' | 'hold' | 'none';

function fmtMeters(cm: number): string {
  const m = Math.round(cm) / 100;
  return Number.isInteger(m) ? String(m) : m.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function isDeckKind(kind: EasyPieceKind): boolean {
  const spec = EASY_PIECE_KINDS.find((k) => k.kind === kind);
  return !spec || spec.category === 'deck';
}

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
  readonly errorActive: boolean;
  readonly canUndo: boolean;
  readonly canTurn: boolean;
  readonly canLower: boolean;
  readonly canHigher: boolean;
  readonly canSmaller: boolean;
  readonly canBigger: boolean;
  readonly canCopy: boolean;
  readonly canMirrorWing: boolean;
  readonly canDelete: boolean;
  readonly revision: number;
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
  public lastOutcome: XrStageBuildOutcome = 'none';
  private pieces: EasyPieceTuple[];
  private selectedId: number | null = null;
  private armedKind: EasyPieceKind | null = null;
  private armedTurn = 0;
  private armedUpCm = 0;
  private holding = false;
  private holdRevision = 0;
  private dragId: number | null = null;
  private dragStartX = 0;
  private dragStartZ = 0;
  private dragPlaneY = 0;
  private dragOffsetX = 0;
  private dragOffsetZ = 0;
  private dragMoved = false;
  private dragEdited = false;
  private dragOffPlane = false;
  private moveToSurface = false;
  private dragTuple: EasyPieceTuple | null = null;
  private previewTuple: EasyPieceTuple | null = null;
  private previewPieces: EasyPieceTuple[] | null = null;
  private previewOk = false;
  private previewReason: string | { clearance: string } | null = null;
  private refusal: { reason: string; untilMs: number; limit: boolean } | null = null;
  private mirroredWing: { id: number; revision: number; untilMs: number } | null = null;
  private history: EasyPieceTuple[][] = [];
  private editRev = 0;
  private headX = 0;
  private headZ = 0;
  private hasHead = false;
  private visualHeadX = 0;
  private visualHeadZ = 0;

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
    const firstHead = !this.hasHead;
    this.headX = x;
    this.headZ = z;
    this.hasHead = true;
    const dx = x - this.visualHeadX;
    const dz = z - this.visualHeadZ;
    // Placement uses the exact center. Only the idle visual refresh is distance-throttled.
    if (firstHead || dx * dx + dz * dz > 0.01 ** 2) this.syncVisuals();
  }

  public invalidateHeadPosition() {
    this.hasHead = false;
  }

  public arm(kind: EasyPieceKind | null) {
    this.clearDragState();
    this.refusal = null;
    this.holding = false;
    this.armedTurn = 0;
    this.armedUpCm = 0;
    this.previewTuple = null;
    this.previewPieces = null;
    this.previewOk = false;
    this.armedKind = this.armedKind === kind ? null : kind;
    this.syncVisuals();
  }

  public disarm() {
    this.clearDragState();
    this.refusal = null;
    this.holding = false;
    this.armedTurn = 0;
    this.armedUpCm = 0;
    this.previewTuple = null;
    this.previewPieces = null;
    this.previewOk = false;
    this.armedKind = null;
    this.syncVisuals();
  }

  private clearDragState() {
    this.dragId = null;
    this.dragMoved = false;
    this.dragEdited = false;
    this.dragOffPlane = false;
    this.moveToSurface = false;
    this.dragTuple = null;
    this.previewPieces = null;
    this.previewReason = null;
  }

  private showError(reason = PIECE_PLACEMENT_REASON['does-not-fit'], limit = false) {
    this.refusal = { reason, untilMs: performance.now() + ERROR_MS, limit };
  }

  private previewReasonText(): string | undefined {
    const reason = this.previewReason;
    return typeof reason === 'string' ? reason : reason?.clearance;
  }

  private clearPlacementRefusal() {
    if (!this.refusal?.limit) this.refusal = null;
  }

  private normalizeDir(direction: XrPoint3): XrPoint3 | null {
    const len = Math.hypot(direction.x, direction.y, direction.z);
    if (!Number.isFinite(len) || len < EPS) return null;
    return { x: direction.x / len, y: direction.y / len, z: direction.z / len };
  }

  private rayHitPiece(origin: XrPoint3, dir: XrPoint3): { id: number; t: number; point: XrPoint3 } | null {
    let bestT = MAX_RAY_DIST_M + EPS;
    let bestId: number | null = null;
    for (const p of this.pieces) {
      const t = rayHitsBox(origin, dir, tupleBounds(p, this.pieces, this.space));
      if (t !== null && t < bestT) {
        bestT = t;
        bestId = p[0];
      }
    }
    if (bestId === null) return null;
    return {
      id: bestId,
      t: bestT,
      point: { x: origin.x + dir.x * bestT, y: origin.y + dir.y * bestT, z: origin.z + dir.z * bestT },
    };
  }

  public hover(origin: XrPoint3, direction: XrPoint3): number | null {
    if (this.holding || this.armedKind) return null;
    const dir = this.normalizeDir(direction);
    if (!dir) return null;
    return this.rayHitPiece(origin, dir)?.id ?? null;
  }

  private applyArmedOverrides(raw: EasyPieceTuple): EasyPieceTuple {
    const out = [...raw] as EasyPieceTuple;
    if (isDeckKind(out[1])) {
      if (Math.abs(this.armedTurn) % 2 === 1) {
        const w = out[4];
        out[4] = out[5];
        out[5] = w;
      }
      if (this.armedUpCm !== 0) out[6] = Math.max(0, out[6] + this.armedUpCm);
    } else if (this.armedTurn !== 0) {
      out[5] = ((out[5] + this.armedTurn * 45) % 360 + 360) % 360;
    }
    return out;
  }

  private headClearanceReason(
    pieces: readonly EasyPieceTuple[],
    changed: readonly EasyPieceTuple[],
    primaryId: number,
  ): string | null {
    const blocksViewer = (tuple: EasyPieceTuple) => this.headInside(tupleBounds(tuple, pieces, this.space), 0.3);
    const primary = changed.find((tuple) => tuple[0] === primaryId && blocksViewer(tuple));
    const blocker = primary ?? changed.find((tuple) => tuple[0] !== primaryId && blocksViewer(tuple));
    if (!blocker) return null;
    const label = EASY_PIECE_KINDS.find((k) => k.kind === blocker[1])?.label.toLowerCase() ?? 'piece';
    return `Step clear of the ${label}`;
  }

  private validateCandidate(
    tuple: EasyPieceTuple,
    excludeId: number | null,
  ): EasyPieceTuple[] | null {
    const proposal = proposePiecePlacement(this.pieces, this.space, excludeId === null
      ? { type: 'add', primaryId: tuple[0], changed: [tuple] }
      : { type: 'edit', primaryId: excludeId, candidate: tuple, mirror: false });
    if (!proposal.ok) {
      this.previewReason = PIECE_PLACEMENT_REASON[proposal.code];
      return null;
    }
    const changed = proposal.changed.filter((piece) => {
      const original = this.pieces.find((current) => current[0] === piece[0]);
      return !original || original.some((value, index) => value !== piece[index]);
    });
    const clearance = this.headClearanceReason(proposal.pieces, changed, tuple[0]);
    this.previewReason = clearance ? { clearance } : null;
    if (clearance) return null;
    this.clearPlacementRefusal();
    return proposal.pieces;
  }

  private rayToPlaneY(origin: XrPoint3, direction: XrPoint3, planeY: number): { x: number; z: number } | null {
    const dir = this.normalizeDir(direction);
    if (!dir || Math.abs(dir.y) < EPS) return null;
    const t = (planeY - origin.y) / dir.y;
    if (t < 0.05 || t > MAX_RAY_DIST_M) return null;
    return { x: origin.x + dir.x * t, z: origin.z + dir.z * t };
  }

  private rayToSurface(origin: XrPoint3, direction: XrPoint3, excludeId: number | null = null): { x: number; z: number } | null {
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
      if (excludeId !== null && p[0] === excludeId) continue;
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

  public suspendAim(nowMs?: number) {
    if (this.holding && this.holdRevision !== this.editRev) {
      this.cancelHold();
      return;
    }
    if (!this.holding && !this.armedKind) return;
    // An idle ray can draw a rejected preview again after a completed invalid release.
    const keepRefusal = !this.holding && !this.previewOk && this.lastOutcome === 'invalid'
      && this.refusal && !this.refusal.limit && (nowMs ?? performance.now()) < this.refusal.untilMs;
    if (!keepRefusal) this.refusal = null;
    if (this.dragId !== null) this.dragOffPlane = true;
    const reason = keepRefusal ? null : AIM_HINT;
    if (this.previewReason === reason && !this.previewTuple && !this.previewPieces && !this.previewOk) return;
    this.previewReason = reason;
    this.previewTuple = null;
    this.previewPieces = null;
    this.previewOk = false;
    this.syncVisuals();
  }

  public aim(origin: XrPoint3, direction: XrPoint3): boolean {
    this.previewPieces = null;
    if (this.holding && this.holdRevision !== this.editRev) {
      this.cancelHold();
      return false;
    }
    if (this.holding && this.dragId !== null && this.dragTuple) {
      const planeHit = this.moveToSurface
        ? this.rayToSurface(origin, direction, this.dragId)
        : this.rayToPlaneY(origin, direction, this.dragPlaneY);
      if (!planeHit) {
        this.dragOffPlane = true;
        this.previewReason = AIM_HINT;
        this.previewTuple = null;
        this.previewPieces = null;
        this.previewOk = false;
        this.syncVisuals();
        return false;
      }
      const wasOffPlane = this.dragOffPlane;
      this.dragOffPlane = false;
      const dist = Math.hypot(planeHit.x - this.dragStartX, planeHit.z - this.dragStartZ);
      if (!this.dragMoved && dist < DRAG_START_M) {
        if (this.dragEdited) {
          this.previewTuple = this.dragTuple;
          const nextPieces = this.validateCandidate(this.dragTuple, this.dragId);
          this.previewPieces = nextPieces;
          this.previewOk = nextPieces !== null;
          this.syncVisuals();
        } else {
          this.previewReason = null;
          this.clearPlacementRefusal();
          if (wasOffPlane) {
            this.previewOk = true;
            this.syncVisuals();
          }
        }
        return this.previewOk;
      }
      this.dragMoved = true;
      const targetX = planeHit.x + this.dragOffsetX;
      const targetZ = planeHit.z + this.dragOffsetZ;
      const movedRaw: EasyPieceTuple = [
        this.dragTuple[0],
        this.dragTuple[1],
        Math.round(targetX * 100),
        Math.round(targetZ * 100),
        this.dragTuple[4],
        this.dragTuple[5],
        this.dragTuple[6],
      ];
      const others = this.pieces.filter((p) => p[0] !== this.dragId);
      const snapped = snapPiece(movedRaw, others, this.space, true);
      const nextPieces = this.validateCandidate(snapped, this.dragId);
      this.dragTuple = snapped;
      this.previewTuple = snapped;
      this.previewPieces = nextPieces;
      this.previewOk = nextPieces !== null;
      this.syncVisuals();
      return this.previewOk;
    }
    if (!this.armedKind) {
      this.previewReason = null;
      if (this.previewTuple) {
        this.previewTuple = null;
        this.previewPieces = null;
        this.previewOk = false;
        this.syncVisuals();
      }
      return false;
    }
    const hit = this.rayToSurface(origin, direction);
    if (!hit) {
      this.previewReason = AIM_HINT;
      this.previewTuple = null;
      this.previewPieces = null;
      this.previewOk = false;
      this.syncVisuals();
      return false;
    }
    const raw = this.applyArmedOverrides(newPiece(this.pieces, this.armedKind, hit.x, hit.z, this.space));
    const snapped = snapPiece(raw, this.pieces, this.space, true);
    const nextPieces = this.validateCandidate(snapped, null);
    this.previewTuple = snapped;
    this.previewPieces = nextPieces;
    this.previewOk = nextPieces !== null;
    this.syncVisuals();
    return this.previewOk;
  }

  public press(origin?: XrPoint3, direction?: XrPoint3): boolean {
    if (this.armedKind) {
      this.clearDragState();
      this.holding = true;
      this.holdRevision = this.editRev;
      this.lastOutcome = 'hold';
      if (origin && direction) this.aim(origin, direction);
      this.syncVisuals();
      return true;
    }
    if (!origin || !direction) {
      this.lastOutcome = 'none';
      return false;
    }
    const dir = this.normalizeDir(direction);
    if (!dir) {
      this.lastOutcome = 'none';
      return false;
    }
    const hit = this.rayHitPiece(origin, dir);
    if (hit) {
      const piece = this.pieces.find((p) => p[0] === hit.id);
      this.selectedId = hit.id;
      if (piece) {
        this.holding = true;
        this.holdRevision = this.editRev;
        this.dragId = hit.id;
        this.dragStartX = hit.point.x;
        this.dragStartZ = hit.point.z;
        this.dragPlaneY = hit.point.y;
        this.dragOffsetX = piece[2] / 100 - hit.point.x;
        this.dragOffsetZ = piece[3] / 100 - hit.point.z;
        this.dragMoved = false;
        this.dragEdited = false;
        this.dragOffPlane = false;
        this.moveToSurface = false;
        this.dragTuple = [...piece] as EasyPieceTuple;
        this.previewReason = null;
        this.previewTuple = null;
        this.previewOk = true;
        this.lastOutcome = 'select';
      }
      this.syncVisuals();
      return true;
    }
    // Second press on a free spot starts a previewed move-hold and commits only on release().
    if (this.selectedId !== null) {
      const sel = this.pieces.find((p) => p[0] === this.selectedId);
      const surface = this.rayToSurface(origin, direction, sel?.[0] ?? null);
      if (sel && surface) {
        this.holding = true;
        this.holdRevision = this.editRev;
        this.dragId = sel[0];
        this.dragStartX = surface.x;
        this.dragStartZ = surface.z;
        this.dragPlaneY = this.space.stageHeight;
        this.dragOffsetX = 0;
        this.dragOffsetZ = 0;
        this.dragMoved = true;
        this.dragEdited = false;
        this.dragOffPlane = false;
        this.moveToSurface = true;
        this.dragTuple = [...sel] as EasyPieceTuple;
        this.previewTuple = null;
        this.previewOk = false;
        this.lastOutcome = 'hold';
        this.aim(origin, direction);
        this.syncVisuals();
        return true;
      }
    }
    this.lastOutcome = 'none';
    return false;
  }

  public release(origin?: XrPoint3, direction?: XrPoint3): boolean {
    if (!this.holding) {
      this.lastOutcome = 'none';
      return false;
    }
    if (
      this.holdRevision !== this.editRev ||
      (this.dragId === null && !this.armedKind) ||
      Boolean(origin) !== Boolean(direction)
    ) {
      this.cancelHold();
      return false;
    }
    if (origin && direction) this.aim(origin, direction);
    const id = this.dragId;
    const moved = this.dragMoved || this.dragEdited;
    const tuple = this.previewTuple;
    const next = origin && direction
      ? this.previewPieces
      : tuple && !this.dragOffPlane
        ? this.validateCandidate(tuple, id)
        : null;
    const reason = this.previewReasonText();
    this.holding = false;
    this.clearDragState();
    this.previewTuple = null;
    this.previewOk = false;
    if (id !== null && !moved) {
      this.lastOutcome = 'select';
      this.syncVisuals();
      return false;
    }
    if (!tuple || !next) {
      this.showError(reason ?? (tuple ? PIECE_PLACEMENT_REASON['does-not-fit'] : AIM_HINT));
      this.lastOutcome = 'invalid';
      this.syncVisuals();
      return false;
    }
    const prevPiece = this.pieces.find((p) => p[0] === id);
    if (prevPiece && prevPiece.every((value, index) => value === tuple[index])) {
      this.selectedId = id;
      this.lastOutcome = 'select';
      this.syncVisuals();
      return false;
    }
    this.pushUndo();
    this.pieces = next;
    this.selectedId = tuple[0];
    if (id === null) {
      this.armedKind = null;
      this.armedTurn = 0;
      this.armedUpCm = 0;
    }
    this.refusal = null;
    this.lastOutcome = 'placed';
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public cancelHold() {
    this.refusal = null;
    if (!this.holding && !this.previewTuple && this.dragId === null && !this.previewReason) return;
    this.holding = false;
    this.clearDragState();
    this.previewTuple = null;
    this.previewPieces = null;
    this.previewOk = false;
    this.lastOutcome = 'none';
    this.syncVisuals();
  }

  /** Stick left/right turns and up/down lifts while holding an armed or dragged piece. */
  public nudgeHeld(turn: -1 | 0 | 1, lift: -1 | 0 | 1): boolean {
    if (!this.holding || (turn === 0 && lift === 0)) return true;
    if (this.dragId !== null && this.dragTuple) {
      const next = [...this.dragTuple] as EasyPieceTuple;
      const deck = isDeckKind(next[1]);
      if (turn !== 0) {
        if (deck) {
          const w = next[4];
          next[4] = next[5];
          next[5] = w;
        } else {
          next[5] = ((next[5] + turn * 45) % 360 + 360) % 360;
        }
      }
      if (lift !== 0) {
        if (!deck) {
          if (turn === 0) return true;
        } else {
          const up = next[6] + lift * 20;
          if (up < 0) {
            this.showError(PIECE_PLACEMENT_REASON['height-clamp'], true);
            return false;
          }
          next[6] = up;
        }
      }
      this.dragEdited = true;
      this.dragTuple = next;
      if (this.dragOffPlane) {
        this.previewTuple = null;
        this.previewPieces = null;
        this.previewOk = false;
        this.showError(AIM_HINT);
        this.syncVisuals();
        return false;
      }
      this.previewTuple = next;
      const nextPieces = this.validateCandidate(next, this.dragId);
      this.previewPieces = nextPieces;
      this.previewOk = nextPieces !== null;
      if (this.previewOk) this.refusal = null;
      else this.showError(this.previewReasonText());
      this.syncVisuals();
      return this.previewOk;
    }
    if (this.armedKind && this.previewTuple) {
      const deck = isDeckKind(this.armedKind);
      const next = [...this.previewTuple] as EasyPieceTuple;
      if (turn !== 0) {
        if (deck) {
          const w = next[4];
          next[4] = next[5];
          next[5] = w;
        } else {
          next[5] = ((next[5] + turn * 45) % 360 + 360) % 360;
        }
      }
      if (lift !== 0) {
        if (!deck) {
          if (turn === 0) return true;
        } else {
          const up = next[6] + lift * 20;
          if (up < 0) {
            this.showError(PIECE_PLACEMENT_REASON['height-clamp'], true);
            return false;
          }
          next[6] = up;
        }
      }
      if (turn !== 0) this.armedTurn += turn;
      if (deck && lift !== 0) this.armedUpCm += lift * 20;
      this.previewTuple = next;
      const nextPieces = this.validateCandidate(next, null);
      this.previewPieces = nextPieces;
      this.previewOk = nextPieces !== null;
      if (this.previewOk) this.refusal = null;
      else this.showError(this.previewReasonText());
      this.syncVisuals();
      return this.previewOk;
    }
    return true;
  }

  private clearArmedPreview() {
    if (!this.armedKind) return;
    this.armedKind = null;
    this.previewTuple = null;
    this.previewPieces = null;
    this.previewReason = null;
    this.previewOk = false;
  }

  private applySelectedEdit(nextTuple: EasyPieceTuple): boolean {
    if (this.selectedId === null) return false;
    this.clearArmedPreview();
    const nextPieces = this.validateCandidate(nextTuple, this.selectedId);
    if (!nextPieces) {
      this.showError(this.previewReasonText());
      this.previewReason = null;
      this.lastOutcome = 'invalid';
      this.syncVisuals();
      return false;
    }
    this.pushUndo();
    this.pieces = nextPieces;
    this.refusal = null;
    this.lastOutcome = 'placed';
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public turn(): boolean {
    const sel = this.pieces.find((p) => p[0] === this.selectedId);
    if (!sel) return false;
    const deck = isDeckKind(sel[1]);
    const next: EasyPieceTuple = deck
      ? [sel[0], sel[1], sel[2], sel[3], sel[5], sel[4], sel[6]]
      : [sel[0], sel[1], sel[2], sel[3], sel[4], (sel[5] + 45) % 360, 0];
    return this.applySelectedEdit(next);
  }

  public lower(): boolean {
    const sel = this.pieces.find((p) => p[0] === this.selectedId);
    if (!sel || !isDeckKind(sel[1])) return false;
    const up = sel[6] - 20;
    if (up < 0) {
      this.showError(PIECE_PLACEMENT_REASON['height-clamp'], true);
      return false;
    }
    return this.applySelectedEdit([sel[0], sel[1], sel[2], sel[3], sel[4], sel[5], up]);
  }

  public higher(): boolean {
    const sel = this.pieces.find((p) => p[0] === this.selectedId);
    if (!sel || !isDeckKind(sel[1])) return false;
    return this.applySelectedEdit([sel[0], sel[1], sel[2], sel[3], sel[4], sel[5], sel[6] + 20]);
  }

  private resizeSelected(dir: -1 | 1): boolean {
    const sel = this.pieces.find((p) => p[0] === this.selectedId);
    if (!sel) return false;
    if (isDeckKind(sel[1])) {
      const nw = sel[4] + dir * 50;
      const nd = sel[5] + dir * 50;
      if (nw < 100 || nw > 800 || nd < 100 || nd > 800) {
        this.showError(PIECE_PLACEMENT_REASON['size-limit'], true);
        return false;
      }
      return this.applySelectedEdit([sel[0], sel[1], sel[2], sel[3], nw, nd, sel[6]]);
    }
    const ns = sel[4] + dir * 10;
    if (ns < 35 || ns > 200) {
      this.showError(PIECE_PLACEMENT_REASON['size-limit'], true);
      return false;
    }
    return this.applySelectedEdit([sel[0], sel[1], sel[2], sel[3], ns, sel[5], 0]);
  }

  public smaller(): boolean {
    return this.resizeSelected(-1);
  }

  public bigger(): boolean {
    return this.resizeSelected(1);
  }

  public copy(): boolean {
    if (this.selectedId === null) return false;
    this.clearArmedPreview();
    const copied = copyPiece(this.pieces, this.selectedId, this.space);
    this.previewReason = null;
    const reason = copied
      ? this.headClearanceReason(copied.pieces, copied.pieces.filter((tuple) => tuple[0] === copied.id), copied.id)
      : PIECE_PLACEMENT_REASON[copyPieceFailureCode(this.pieces, this.selectedId)];
    if (!copied || reason) {
      this.showError(reason ?? undefined);
      this.lastOutcome = 'invalid';
      this.syncVisuals();
      return false;
    }
    this.pushUndo();
    this.pieces = copied.pieces;
    this.selectedId = copied.id;
    this.refusal = null;
    this.lastOutcome = 'placed';
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public mirrorWing(): boolean {
    if (this.holding || this.selectedId === null || !this.pieces.some((p) => p[0] === this.selectedId && p[1] === 'w')) {
      return false;
    }
    this.clearArmedPreview();
    this.previewReason = null;
    const proposal = proposeMirrorWing(this.pieces, this.selectedId, this.space);
    const reason = proposal.ok
      ? this.headClearanceReason(proposal.pieces, proposal.changed, proposal.primaryId)
      : proposal.reason;
    if (!proposal.ok || reason) {
      this.showError(reason ?? undefined);
      this.lastOutcome = 'invalid';
      this.syncVisuals();
      return false;
    }
    this.pushUndo();
    this.pieces = proposal.pieces;
    this.selectedId = proposal.primaryId;
    this.refusal = null;
    this.mirroredWing = { id: proposal.primaryId, revision: this.editRev, untilMs: performance.now() + ERROR_MS };
    this.lastOutcome = 'placed';
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public remove(): boolean {
    if (this.selectedId === null) return false;
    const next = removePiece(this.pieces, this.selectedId, this.space);
    if (!next) {
      const selected = this.pieces.find((tuple) => tuple[0] === this.selectedId);
      const reason = selected && isDeckKind(selected[1]) ? 'Move the scenery off this deck first' : undefined;
      this.showError(reason, true);
      this.lastOutcome = 'invalid';
      this.syncVisuals();
      return false;
    }
    this.pushUndo();
    this.pieces = next;
    this.selectedId = null;
    this.previewReason = null;
    this.refusal = null;
    this.syncVisuals();
    this.onChanged(this.result());
    return true;
  }

  public undo(): boolean {
    const prev = this.history.pop();
    if (!prev) return false;
    this.editRev++;
    this.pieces = prev;
    if (this.selectedId !== null && !this.pieces.some((p) => p[0] === this.selectedId)) {
      this.selectedId = null;
    }
    this.previewTuple = null;
    this.previewPieces = null;
    this.previewOk = false;
    this.holding = false;
    this.clearDragState();
    this.refusal = null;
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

  public status(nowMs = performance.now()): XrStageBuildStatus {
    const sel = this.selectedId !== null ? this.pieces.find((p) => p[0] === this.selectedId) ?? null : null;
    const selDeck = sel ? isDeckKind(sel[1]) : false;
    const refusal = this.refusal;
    const errorActive = refusal !== null && nowMs < refusal.untilMs;
    let hint = 'Choose a piece, or point at one to select';
    const previewReason = this.previewReason;
    if (previewReason && typeof previewReason !== 'string') {
      hint = previewReason.clearance;
    } else if (errorActive && refusal.limit) {
      hint = refusal.reason;
    } else if (previewReason) {
      hint = previewReason;
    } else if (errorActive) {
      hint = refusal.reason;
    } else if (this.armedKind) {
      const label = EASY_PIECE_KINDS.find((k) => k.kind === this.armedKind)?.label ?? 'Piece';
      hint = `${label}: point and pull the trigger`;
    } else if (!this.holding && this.mirroredWing && this.mirroredWing.id === sel?.[0]
      && this.mirroredWing.revision === this.editRev && nowMs < this.mirroredWing.untilMs) {
      hint = 'Wing mirrored';
    } else if (sel) {
      const hintTuple = this.holding && this.previewTuple && this.dragId !== null ? this.previewTuple : sel;
      const label = EASY_PIECE_KINDS.find((k) => k.kind === hintTuple[1])?.label ?? 'Piece';
      if (selDeck) {
        const up = hintTuple[6] > 0 ? ` · ${fmtMeters(hintTuple[6])} m up` : '';
        hint = `${label} · ${fmtMeters(hintTuple[4])} × ${fmtMeters(hintTuple[5])} m${up}`;
      } else {
        hint = `${label} · ${hintTuple[4]}%`;
      }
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
      errorActive,
      canUndo: this.history.length > 0,
      canTurn: sel !== null,
      canLower: selDeck && sel !== null && sel[6] >= 20,
      canHigher: selDeck,
      canSmaller: sel !== null && (selDeck ? sel[4] >= 150 && sel[5] >= 150 : sel[4] >= 45),
      canBigger: sel !== null && (selDeck ? sel[4] <= 750 && sel[5] <= 750 : sel[4] <= 190),
      canCopy: sel !== null && this.pieces.length < EASY_PIECE_MAX,
      canMirrorWing: sel?.[1] === 'w' && !this.holding,
      canDelete: sel !== null,
      revision: this.editRev,
    };
  }

  private pushUndo() {
    this.editRev++;
    this.history.push(this.pieces.map((p) => [...p] as EasyPieceTuple));
    if (this.history.length > UNDO_CAP) this.history.shift();
  }

  private writeBoxMatrix(index: number, b: BoxBounds): boolean {
    this.boxObj.position.set(b.cx, b.cy, b.cz);
    this.boxObj.scale.set(b.sx, b.sy, b.sz);
    this.boxObj.updateMatrix();
    const matrix = this.boxObj.matrix;
    const array = this.boxes.instanceMatrix.array;
    const offset = index * 16;
    for (let i = 0; i < 16; i++) {
      if (array[offset + i] !== Math.fround(matrix.elements[i])) {
        this.boxes.setMatrixAt(index, matrix);
        return true;
      }
    }
    return false;
  }

  private writeBoxColor(index: number, colorHex: number): boolean {
    const array = this.boxes.instanceColor?.array;
    const offset = index * 3;
    const color = this.tmpColor.setHex(colorHex);
    if (array && array[offset] === Math.fround(color.r)
        && array[offset + 1] === Math.fround(color.g)
        && array[offset + 2] === Math.fround(color.b)) return false;
    this.boxes.setColorAt(index, color);
    return true;
  }

  private writeOutline(b: BoxBounds, colorHex: number) {
    let changed = false;
    let offset = 0;
    const write = (value: number) => {
      const component = Math.fround(value);
      if (this.outlinePos[offset] !== component) {
        this.outlinePos[offset] = component;
        changed = true;
      }
      offset++;
    };
    for (const [x1, y1, z1, x2, y2, z2] of EDGES_LOCAL) {
      write(b.cx + x1 * (b.sx + 0.03));
      write(b.cy + y1 * (b.sy + 0.03));
      write(b.cz + z1 * (b.sz + 0.03));
      write(b.cx + x2 * (b.sx + 0.03));
      write(b.cy + y2 * (b.sy + 0.03));
      write(b.cz + z2 * (b.sz + 0.03));
    }
    if (changed) this.outlineGeo.getAttribute('position').needsUpdate = true;
    this.outlineMat.color.setHex(colorHex);
    this.outline.visible = true;
  }

  private syncVisuals() {
    this.visualHeadX = this.headX;
    this.visualHeadZ = this.headZ;
    let count = 0;
    let matrixChanged = false;
    let colorChanged = false;
    let selectedBounds: BoxBounds | null = null;
    const hideDragId = this.dragId !== null && (this.dragMoved || this.dragEdited) && this.previewTuple !== null ? this.dragId : null;
    const sourcePieces = hideDragId !== null && this.previewPieces ? this.previewPieces : this.pieces;
    for (const p of sourcePieces) {
      if (p[0] === hideDragId) continue;
      if (count >= MAX_BOXES) break;
      const b = tupleBounds(p, sourcePieces, this.space);
      if (this.headInside(b, 0)) continue;
      if (this.writeBoxMatrix(count, b)) matrixChanged = true;
      if (this.writeBoxColor(count, pieceColorHex(p[1]))) colorChanged = true;
      if (p[0] === this.selectedId) selectedBounds = b;
      count++;
    }

    let previewBounds: BoxBounds | null = null;
    if (this.previewTuple && count < MAX_BOXES) {
      const boundsCtx = hideDragId !== null && this.previewPieces
        ? this.previewPieces
        : [...(hideDragId === null ? this.pieces : this.pieces.filter((p) => p[0] !== hideDragId)), this.previewTuple];
      const b = tupleBounds(this.previewTuple, boundsCtx, this.space);
      if (this.writeBoxMatrix(count, b)) matrixChanged = true;
      if (this.writeBoxColor(count, this.previewOk ? VALID_COLOR : INVALID_COLOR)) colorChanged = true;
      previewBounds = b;
      count++;
    }

    this.boxes.count = count;
    if (matrixChanged) this.boxes.instanceMatrix.needsUpdate = true;
    if (colorChanged && this.boxes.instanceColor) this.boxes.instanceColor.needsUpdate = true;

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

export interface XrBuildFinishResult {
  readonly saved: boolean;
  readonly saveFailed: boolean;
  readonly preserveDraft: boolean;
  readonly restorePreviousUrl: boolean;
  readonly notice: string;
  readonly banner: string;
}

/**
 * Commit a finished VR Build edit while keeping the live stage safe and preserving
 * the visitor's edited recipe as a recoverable draft if rebuilding the new stage throws.
 */
export function commitXrBuildFinish(
  save: boolean,
  changed: boolean,
  applyTarget: () => void,
  restorePrevious: () => void,
): XrBuildFinishResult {
  try {
    applyTarget();
    return { saved: save, saveFailed: false, preserveDraft: save && changed, restorePreviousUrl: false, notice: '', banner: 'Ready' };
  } catch {
    try {
      restorePrevious();
    } catch { /* keep watchdog reveal */ }
    if (save && changed) {
      return {
        saved: false,
        saveFailed: true,
        preserveDraft: true,
        restorePreviousUrl: true,
        notice: 'Your new stage couldn\u2019t load in VR. Your previous stage is still shown, and your draft is saved below.',
        banner: 'Restored',
      };
    }
    return { saved: false, saveFailed: save, preserveDraft: false, restorePreviousUrl: save, notice: '', banner: 'Ready' };
  }
}
